"""
Backend API client for ARCANOS daemon.
"""

from __future__ import annotations

import json
import hashlib
import ssl
import time
from dataclasses import dataclass
from typing import Any, Callable, Mapping, Optional, Sequence
from urllib.parse import urlsplit
from uuid import UUID

import requests
from urllib3.exceptions import ConnectTimeoutError, NewConnectionError, ProxyError, SSLError

from .continuation_transport import get_response as _get_continuation_response
from .continuation_transport import MAX_RESPONSE_BYTES as MAX_CONTINUATION_RESPONSE_BYTES

from ..backend_auth_client import normalize_backend_url
from .chat import request_ask_with_domain as _request_ask_with_domain
from .chat import request_chat_completion as _request_chat_completion
from .chat import request_chat_job_result as _request_chat_job_result
from .chat import request_core_conversation as _request_core_conversation
from .chat import read_chat_continuation
from .chat import request_gpt_job_result as _request_gpt_job_result
from .chat import request_gpt_job_status as _request_gpt_job_status
from .chat import request_job_result as _request_job_result
from .chat import request_job_status as _request_job_status
from .chat import request_query as _request_query
from .chat import request_query_and_wait as _request_query_and_wait
from .chat import request_system_state as _request_system_state
from .chat import JOB_READ_TOKEN_HEADER_NAME
from .daemon import request_confirm_daemon_actions as _request_confirm_daemon_actions
from .plans import fetch_plan as _fetch_plan
from .plans import approve_plan as _approve_plan
from .plans import submit_execution_result as _submit_execution_result
from .plans import block_plan as _block_plan
from .registry import request_registry as _request_registry
from .transcribe import request_transcription as _request_transcription
from .updates import submit_update_event as _submit_update_event
from .vision import request_vision_analysis as _request_vision_analysis
from ..backend_client_models import (
    BackendChatResult,
    BackendChatContinuation,
    BackendGptAsyncBridgeResult,
    BackendRequestError,
    BackendResponse,
    BackendTranscriptionResult,
    BackendVisionResult,
)
from ..config import Config, is_valid_control_plane_access_token, is_valid_daemon_access_token
from ..utils.text import sanitize_utf8_text
from arcanos.debug import log_audit_event

DAEMON_ACCESS_TOKEN_HEADER_NAME = "x-arcanos-daemon-token"
_DEFAULT_REQUEST_SENDER = requests.request
SENSITIVE_CAPABILITY_HEADER_NAMES = frozenset(
    {
        "authorization",
        "cookie",
        "x-gpt-id",
        DAEMON_ACCESS_TOKEN_HEADER_NAME,
        JOB_READ_TOKEN_HEADER_NAME,
    }
)


@dataclass(frozen=True)
class BackendRequestContext:
    """
    Purpose: Carry resolved outbound request data plus auth diagnostics.
    Inputs/Outputs: stores the normalized URL, headers, payload, and auth state for one request.
    Edge cases: cookie auth stays false because the daemon transport is header-based only.
    """

    original_path: str
    resolved_path: str
    url: str
    headers: dict[str, str]
    payload: Optional[Mapping[str, Any]]
    request_gpt_id: Optional[str]
    effective_gpt_id: Optional[str]
    has_authorization: bool
    has_x_gpt_id: bool
    has_daemon_access_token: bool = False
    has_cookie: bool = False

    @property
    def auth_mode(self) -> str:
        if self.has_daemon_access_token:
            return "daemon-token"
        if self.has_authorization:
            return "bearer"
        if self.has_x_gpt_id:
            return "gpt-id"
        return "anonymous"

    @property
    def authenticated(self) -> bool:
        return (
            self.has_daemon_access_token
            or self.has_authorization
            or self.has_x_gpt_id
        )

    @property
    def has_sensitive_capability_header(self) -> bool:
        return any(
            name.lower() in SENSITIVE_CAPABILITY_HEADER_NAMES
            for name in self.headers
        )

    @property
    def has_job_read_token(self) -> bool:
        return any(
            name.lower() == JOB_READ_TOKEN_HEADER_NAME
            for name in self.headers
        )

    @property
    def is_system_state(self) -> bool:
        return urlsplit(self.resolved_path).path.lower().rstrip("/") == "/system-state"

    @property
    def audit_url(self) -> str:
        # Read requests carry session identity in the query, never in telemetry.
        return self.url.split("?", 1)[0] if self.is_system_state else self.url


def _never_sent(exc: requests.RequestException) -> bool:
    """Tell a request that was never sent from one whose reply was lost.

    Two causes prove it: the connection never opened, or the server's certificate was refused, which
    happens before any content is sent. Another TLS or proxy error can also follow a request that the
    backend has read, and it looks the same, so anything else counts as possibly accepted.
    """
    if isinstance(exc, requests.ConnectTimeout):
        return True
    cause = getattr(exc.args[0], "reason", None) if exc.args else None
    while isinstance(cause, (ProxyError, SSLError)) and cause.args:
        cause = cause.args[-1]  # Both only wrap the error that ended the connection.
    return isinstance(cause, (NewConnectionError, ConnectTimeoutError, ssl.SSLCertVerificationError))


class BackendApiClient:
    """
    Purpose: Provide typed access to ARCANOS backend endpoints.
    Inputs/Outputs: Uses token provider and request sender to call backend APIs.
    Edge cases: Missing base URL or token returns structured auth/config errors.
    """

    def __init__(
        self,
        base_url: str,
        token_provider: Callable[[], Optional[str]],
        timeout_seconds: int = 15,
        request_sender: Callable[..., requests.Response] = requests.request,
        daemon_access_token_provider: Optional[Callable[[], Optional[str]]] = None,
    ) -> None:
        """
        Purpose: Initialize backend API client.
        Inputs/Outputs: base_url, token_provider, timeout_seconds, request_sender; stores config.
        Edge cases: Empty base_url disables requests and returns config errors.
        """
        self._base_url = normalize_backend_url(base_url, allow_http_dev=Config.BACKEND_ALLOW_HTTP)
        self._token_provider = token_provider
        self._daemon_access_token_provider = (
            daemon_access_token_provider
            if daemon_access_token_provider is not None
            else lambda: getattr(Config, "DAEMON_ACCESS_TOKEN", None)
        )
        self._timeout_seconds = timeout_seconds
        self._request_sender = request_sender
        self._continuation_cancelled: Optional[Callable[[], bool]] = None

    def continuation_identity(self) -> str:
        """Bind recovery to this normalized backend and its configured writing credential."""
        credential = self._token_provider()
        if not isinstance(credential, str) or not credential.strip():
            raise BackendRequestError(kind="auth", message="Authenticated backend recovery is unavailable.")
        return hashlib.sha256(
            ("arcanos-conversation-recovery-v1\0" + self._base_url + "\0" + credential).encode("utf-8")
        ).hexdigest()

    def continuation_reader(self, cancelled: Optional[Callable[[], bool]] = None) -> "BackendApiClient":
        """Reuse the existing transport with a bounded read timeout and no credential refresh."""
        reader = BackendApiClient(
            self._base_url, self._token_provider, min(self._timeout_seconds, 2),
            self._request_sender, self._daemon_access_token_provider,
        )
        reader._continuation_cancelled = cancelled or (lambda: False)
        return reader

    def _read_continuation_response(self, method: str, url: str, options: dict[str, Any]) -> requests.Response:
        """Cancel/reap production GETs; preserve explicit injected transport contracts."""
        if self._request_sender is _DEFAULT_REQUEST_SENDER:
            return _get_continuation_response(
                url, options["headers"], self._timeout_seconds, self._continuation_cancelled or (lambda: False),
            )
        cancelled = self._continuation_cancelled
        started = time.monotonic()

        def check_budget() -> None:
            if (cancelled is not None and cancelled()) or time.monotonic() - started >= self._timeout_seconds:
                raise requests.Timeout("Conversation recovery read stopped or exceeded its body budget.")

        check_budget()
        response = self._request_sender(method, url, **{
            **options, "stream": True,
        })
        # Injectable transports may already return materialized JSON responses.
        # Real Requests responses always take the bounded streaming path below.
        if not isinstance(response, requests.Response):
            return response
        closed = False
        try:
            if response.status_code in (401, 403):
                # Authorization failure is authoritative without reading an
                # untrusted/slow body. Close it before hydrating an empty cache.
                response.close()
                closed = True
                response._content = b""
                response._content_consumed = True
                return response
            check_budget()
            length = response.headers.get("Content-Length", "").lstrip("0") or "0"
            if length.isdecimal() and (len(length) > len(str(MAX_CONTINUATION_RESPONSE_BYTES))
                                       or int(length) > MAX_CONTINUATION_RESPONSE_BYTES):
                raise requests.RequestException("Conversation recovery result exceeds its byte limit.")
            body = bytearray()
            for chunk in response.iter_content(chunk_size=1):
                check_budget()
                if len(body) + len(chunk) > MAX_CONTINUATION_RESPONSE_BYTES:
                    raise requests.RequestException("Conversation recovery result exceeds its byte limit.")
                body.extend(chunk)
            check_budget()
            # Hydrate Requests' normal body cache only after complete bounded
            # consumption. Existing JSON/status parsing remains authoritative.
            response._content = bytes(body)
            response._content_consumed = True
            return response
        finally:
            if not closed:
                response.close()

    @staticmethod
    def _normalize_metadata(metadata: Optional[Mapping[str, Any]]) -> Optional[dict[str, Any]]:
        """
        Purpose: Normalize optional metadata mapping into a dict.
        Inputs/Outputs: metadata mapping or None; returns dict or None.
        Edge cases: returns None when metadata is falsy.
        """
        if not metadata:
            return None
        return dict(metadata)

    @staticmethod
    def _extract_tokens_used(response_json: Mapping[str, Any]) -> int:
        """
        Purpose: Extract token usage count from backend response payload.
        Inputs/Outputs: response JSON mapping; returns token count integer.
        Edge cases: defaults to zero when tokens cannot be determined.
        """
        tokens = response_json.get("tokens")
        if isinstance(tokens, int):
            return tokens

        meta = response_json.get("meta", {})
        if isinstance(meta, dict):
            tokens_obj = meta.get("tokens", {})
            if isinstance(tokens_obj, dict):
                tokens = tokens_obj.get("total_tokens", 0)

        if not isinstance(tokens, int):
            return 0

        return tokens

    @staticmethod
    def _normalize_request_path(path: str) -> str:
        """
        Purpose: Normalize caller-provided request paths into canonical absolute route strings.
        Inputs/Outputs: raw path string; returns leading-slash path.
        Edge cases: blank paths remain blank so downstream validation can fail deterministically.
        """
        normalized_path = path.strip()
        if normalized_path and not normalized_path.startswith("/"):
            return f"/{normalized_path}"
        return normalized_path

    @classmethod
    def _extract_request_gpt_id(
        cls,
        path: str,
        payload: Optional[Mapping[str, Any]],
    ) -> Optional[str]:
        """
        Purpose: Resolve the GPT identity implied by a backend request path or payload.
        Inputs/Outputs: HTTP path plus optional JSON payload; returns normalized GPT id or None.
        Edge cases: ignores blank ids and prefers `/gpt/:gptId` path binding over payload metadata to avoid route/header drift.
        """
        normalized_path = cls._normalize_request_path(path)
        gpt_path_prefix = "/gpt/"
        if normalized_path.startswith(gpt_path_prefix):
            route_gpt_id = normalized_path[len(gpt_path_prefix):].strip().strip("/")
            if route_gpt_id:
                return route_gpt_id

        payload_gpt_id = payload.get("gptId") if isinstance(payload, Mapping) else None
        if isinstance(payload_gpt_id, str):
            normalized_gpt_id = payload_gpt_id.strip()
            if normalized_gpt_id:
                return normalized_gpt_id

        return None

    @classmethod
    def _resolve_outbound_path(
        cls,
        path: str,
    ) -> str:
        """
        Purpose: Resolve the final outbound path for chat-style backend requests.
        Inputs/Outputs: caller path; returns normalized outbound path.
        Edge cases: callers must already provide canonical routes when targeting GPT endpoints.
        """
        return cls._normalize_request_path(path)

    @classmethod
    def _is_daemon_plane_path(cls, path: str) -> bool:
        """
        Purpose: Classify only the exact daemon HTTP namespace.
        Inputs/Outputs: normalized or raw request path; returns a segment-bounded decision.
        Edge cases: Query strings are ignored; lookalikes such as /api/daemon-tools are excluded.
        """
        normalized_path = cls._normalize_request_path(path)
        route_path = urlsplit(normalized_path).path
        return route_path == "/api/daemon" or route_path.startswith("/api/daemon/")

    @classmethod
    def _prepare_outbound_payload(
        cls,
        resolved_path: str,
        payload: Optional[Mapping[str, Any]],
    ) -> Optional[Mapping[str, Any]]:
        """
        Purpose: Remove transport-only routing fields from payloads before send.
        Inputs/Outputs: resolved path and original payload; returns payload mapping safe for outbound transport.
        Edge cases: GPT-routed requests drop body `gptId` to keep path-based routing authoritative.
        """
        if payload is None:
            return None
        if not isinstance(payload, Mapping):
            return payload

        if resolved_path.startswith("/gpt/") and "gptId" in payload:
            sanitized_payload = dict(payload)
            sanitized_payload.pop("gptId", None)
            return sanitized_payload
        return payload

    @staticmethod
    def _extract_response_module(response_json: Any) -> Optional[str]:
        """
        Purpose: Extract the backend module identifier from a response envelope for routing diagnostics.
        Inputs/Outputs: parsed backend response payload; returns module/model name when available.
        Edge cases: falls back across `_route.module`, `model`, and nested result metadata to support both legacy and canonical response envelopes.
        """
        if not isinstance(response_json, Mapping):
            return None

        route_meta = response_json.get("_route")
        if isinstance(route_meta, Mapping):
            route_module = route_meta.get("module")
            if isinstance(route_module, str) and route_module.strip():
                return route_module.strip()

        for field_name in ("model", "activeModel", "module"):
            value = response_json.get(field_name)
            if isinstance(value, str) and value.strip():
                return value.strip()

        result_payload = response_json.get("result")
        if isinstance(result_payload, Mapping):
            result_module = result_payload.get("module")
            if isinstance(result_module, str) and result_module.strip():
                return result_module.strip()

        return None

    def _build_request_context(
        self,
        method: str,
        path: str,
        payload: Optional[Mapping[str, Any]],
        job_read_token: Optional[str] = None,
        request_id: Optional[str] = None,
    ) -> BackendRequestContext:
        """
        Purpose: Resolve routing, auth headers, and diagnostics for one backend request.
        Inputs/Outputs: method/path/payload plus optional job capability -> immutable request context used by raw and JSON helpers.
        Edge cases: GPT-id auth is allowed when configured and either the request or daemon config provides the GPT identity.
        """
        if not self._base_url:
            raise BackendRequestError(kind="configuration", message="Backend URL is not configured")

        normalized_path = self._normalize_request_path(path)
        resolved_path = self._resolve_outbound_path(normalized_path)
        outbound_payload = self._prepare_outbound_payload(resolved_path, payload)

        if urlsplit(resolved_path).path.lower().rstrip("/") == "/system-state":
            control_token = getattr(Config, "CONTROL_PLANE_ACCESS_TOKEN", None)
            if not is_valid_control_plane_access_token(control_token):
                raise BackendRequestError(
                    kind="control_plane_auth",
                    message="ARCANOS_CONTROL_PLANE_ACCESS_TOKEN is missing or invalid",
                )
            return BackendRequestContext(
                original_path=normalized_path.split("?", 1)[0],
                resolved_path=resolved_path.split("?", 1)[0],
                url=f"{self._base_url}{resolved_path}",
                headers={
                    "Content-Type": "application/json",
                    "Authorization": f"Bearer {control_token}",
                },
                payload=outbound_payload,
                request_gpt_id=None,
                effective_gpt_id=None,
                has_authorization=True,
                has_x_gpt_id=False,
            )

        if self._is_daemon_plane_path(resolved_path):
            daemon_access_token = self._daemon_access_token_provider()
            if not is_valid_daemon_access_token(daemon_access_token):
                log_audit_event(
                    "auth_failure",
                    source="backend_client",
                    reason="daemon_token_missing_or_invalid",
                    path=normalized_path,
                    method=method,
                    has_daemon_access_token=False,
                )
                raise BackendRequestError(
                    kind="daemon_auth",
                    message="Daemon access token is missing or invalid",
                )

            return BackendRequestContext(
                original_path=normalized_path,
                resolved_path=resolved_path,
                url=f"{self._base_url}{resolved_path}",
                headers={
                    "Content-Type": "application/json",
                    DAEMON_ACCESS_TOKEN_HEADER_NAME: daemon_access_token,
                },
                payload=outbound_payload,
                request_gpt_id=None,
                effective_gpt_id=None,
                has_authorization=False,
                has_x_gpt_id=False,
                has_daemon_access_token=True,
            )

        request_gpt_id = self._extract_request_gpt_id(normalized_path, payload)
        auth_value = self._token_provider()
        backend_gpt_id = (getattr(Config, "BACKEND_GPT_ID", "") or "").strip() or None
        allow_gpt_id_auth = bool(getattr(Config, "BACKEND_ALLOW_GPT_ID_AUTH", False))
        effective_gpt_id = request_gpt_id or backend_gpt_id

        if not auth_value and not (allow_gpt_id_auth and effective_gpt_id):
            log_audit_event(
                "auth_failure",
                source="backend_client",
                reason="token_missing",
                path=normalized_path,
                method=method,
                gpt_id=request_gpt_id,
                effective_gpt_id=effective_gpt_id,
                gpt_id_auth_enabled=allow_gpt_id_auth,
                has_backend_gpt_id=bool(backend_gpt_id),
            )
            raise BackendRequestError(kind="auth", message="Backend token is missing")

        headers = {"Content-Type": "application/json"}

        if auth_value:
            headers["Authorization"] = f"Bearer {auth_value}"
        if allow_gpt_id_auth and effective_gpt_id:
            headers["x-gpt-id"] = effective_gpt_id
        if job_read_token is not None:
            headers[JOB_READ_TOKEN_HEADER_NAME] = job_read_token
        if request_id is not None:
            # The backend keeps this id in its logs, so a lost reply can still be traced.
            headers["x-request-id"] = request_id

        return BackendRequestContext(
            original_path=normalized_path,
            resolved_path=resolved_path,
            url=f"{self._base_url}{resolved_path}",
            headers=headers,
            payload=outbound_payload,
            request_gpt_id=request_gpt_id,
            effective_gpt_id=effective_gpt_id,
            has_authorization=bool(auth_value),
            has_x_gpt_id="x-gpt-id" in headers,
        )

    def _log_backend_route_request(
        self,
        *,
        method: str,
        url: str,
        resolved_endpoint: str,
        gpt_id: Optional[str],
    ) -> None:
        """
        Purpose: Emit deterministic routing telemetry before a backend request is sent.
        Inputs/Outputs: request method, full URL, resolved endpoint, and normalized GPT id; writes audit logs only.
        Edge cases: `gpt_id` may be None when callers omitted routing hints and the configured daemon GPT id was used.
        """
        log_audit_event(
            "backend_route_request",
            method=method,
            full_request_url=url,
            resolved_endpoint=resolved_endpoint,
            gpt_id=gpt_id,
        )

    def _log_backend_route_response(
        self,
        *,
        method: str,
        url: str,
        resolved_endpoint: str,
        gpt_id: Optional[str],
        status_code: int,
        response_json: Optional[Mapping[str, Any]] = None,
        error_kind: Optional[str] = None,
    ) -> None:
        """
        Purpose: Emit deterministic routing telemetry after a backend response is received or classified.
        Inputs/Outputs: request metadata plus status/result details; writes audit logs only.
        Edge cases: non-JSON responses log a null response module so callers can still correlate failures with the request path.
        """
        log_audit_event(
            "backend_route_response",
            method=method,
            full_request_url=url,
            resolved_endpoint=resolved_endpoint,
            gpt_id=gpt_id,
            status_code=status_code,
            response_module=self._extract_response_module(response_json),
            error_kind=error_kind,
        )

    def _log_outbound_request(self, method: str, context: BackendRequestContext) -> None:
        """
        Purpose: Emit a request audit event that makes auth state and final URL visible.
        Inputs/Outputs: method plus request context; writes one structured audit event.
        Edge cases: logs auth booleans instead of secret values.
        """
        log_audit_event(
            "backend_request_outbound",
            source="backend_client",
            method=method,
            original_path=context.original_path,
            resolved_path=context.resolved_path,
            url=context.audit_url,
            gpt_id=context.request_gpt_id,
            effective_gpt_id=context.effective_gpt_id,
            auth_mode=context.auth_mode,
            authenticated=context.authenticated,
            has_authorization=context.has_authorization,
            has_cookie=context.has_cookie,
            has_daemon_access_token=context.has_daemon_access_token,
            has_x_gpt_id=context.has_x_gpt_id,
        )
        self._log_backend_route_request(
            method=method,
            url=context.audit_url,
            resolved_endpoint=context.resolved_path,
            gpt_id=context.request_gpt_id,
        )

    def _log_request_response(
        self,
        method: str,
        context: BackendRequestContext,
        status_code: int,
        error_kind: Optional[str] = None,
        response_json: Optional[Mapping[str, Any]] = None,
    ) -> None:
        """
        Purpose: Emit a response audit event for success and failure paths.
        Inputs/Outputs: method/context/status/error kind; writes one structured audit event.
        Edge cases: status code zero denotes timeout or network failures before an HTTP response arrived.
        """
        log_audit_event(
            "backend_request_response",
            source="backend_client",
            method=method,
            original_path=context.original_path,
            resolved_path=context.resolved_path,
            url=context.audit_url,
            gpt_id=context.request_gpt_id,
            effective_gpt_id=context.effective_gpt_id,
            status_code=status_code,
            error_kind=error_kind,
            auth_mode=context.auth_mode,
            authenticated=context.authenticated,
            has_authorization=context.has_authorization,
            has_cookie=context.has_cookie,
            has_daemon_access_token=context.has_daemon_access_token,
            has_x_gpt_id=context.has_x_gpt_id,
        )
        self._log_backend_route_response(
            method=method,
            url=context.audit_url,
            resolved_endpoint=context.resolved_path,
            gpt_id=context.request_gpt_id,
            status_code=status_code,
            response_json=None if context.is_system_state else response_json,
            error_kind=error_kind,
        )

    def _build_logged_error_response(
        self,
        method: str,
        context: BackendRequestContext,
        error: BackendRequestError,
        status_code: int = 0,
        error_kind: Optional[str] = None,
        response_json: Optional[Mapping[str, Any]] = None,
    ) -> BackendResponse[dict[str, Any]]:
        """
        Purpose: Centralize JSON error response creation for backend request failures.
        Inputs/Outputs: request context plus BackendRequestError -> BackendResponse error payload.
        Edge cases: defaults to status 0 for transport failures that never produced an HTTP response.
        """
        self._log_request_response(
            method,
            context,
            status_code=status_code,
            error_kind=error_kind or error.kind,
            response_json=response_json,
        )
        return BackendResponse(ok=False, error=error)


    def _make_request(
            self,
            method: str,
            path: str,
            json: Optional[Mapping[str, Any]] = None
        ) -> requests.Response:
            """
            Purpose: Perform a raw backend request and return the Response.
            Inputs/Outputs: method, path, optional json payload; returns requests.Response.
            Edge cases: Raises BackendRequestError for missing config, auth, or network failures.
            """
            context = self._build_request_context(method, path, json)
            self._log_outbound_request(method, context)

            try:
                request_options: dict[str, Any] = {
                    "headers": context.headers,
                    "json": context.payload,
                    "timeout": self._timeout_seconds,
                }
                if context.has_sensitive_capability_header:
                    request_options["allow_redirects"] = False
                response = self._request_sender(
                    method,
                    context.url,
                    **request_options,
                )
                self._log_request_response(method, context, status_code=response.status_code)
                return response
            except requests.Timeout as exc:
                self._log_request_response(method, context, status_code=0, error_kind="timeout")
                raise BackendRequestError(kind="timeout", message="Backend request timed out", details=None if context.is_system_state else str(exc))
            except requests.RequestException as exc:
                self._log_request_response(method, context, status_code=0, error_kind="network")
                raise BackendRequestError(kind="network", message="Backend request failed", details=None if context.is_system_state else str(exc))

    def make_raw_request(self, method: str, path: str, json: Optional[Mapping[str, Any]] = None) -> requests.Response:
        """
        Purpose: Public wrapper to perform a raw backend request and return the underlying requests.Response.
        Inputs/Outputs: method, path, optional json payload; returns requests.Response or raises BackendRequestError.
        Edge cases: Mirrors behavior of _make_request but exposes a sanctioned public API to avoid private access.
        """
        return self._make_request(method, path, json)

    def request_ask_with_domain(
        self,
        message: str,
        domain: Optional[str] = None,
        metadata: Optional[Mapping[str, Any]] = None,
        gpt_id: Optional[str] = None,
    ) -> BackendResponse[BackendChatResult]:
        return _request_ask_with_domain(self, message, domain, metadata, gpt_id)

    def request_chat_completion(
        self,
        messages: Sequence[Mapping[str, str]],
        temperature: Optional[float] = None,
        model: Optional[str] = None,
        stream: bool = False,
        metadata: Optional[Mapping[str, Any]] = None,
        gpt_id: Optional[str] = None,
    ) -> BackendResponse[BackendChatResult]:
        return _request_chat_completion(self, messages, temperature, model, stream, metadata, gpt_id)

    def request_core_conversation(
        self,
        messages: Sequence[Mapping[str, str]],
        metadata: Optional[Mapping[str, Any]] = None,
        *,
        job_backed: bool = False,
        inline: bool = False,
    ) -> BackendResponse[BackendChatResult]:
        """Send one conversation turn to ARCANOS Core and accept only a complete answer."""
        return _request_core_conversation(self, messages, metadata, job_backed=job_backed, inline=inline)

    def request_system_state(
        self,
        metadata: Optional[Mapping[str, Any]] = None,
        expected_version: Optional[int] = None,
        patch: Optional[Mapping[str, Any]] = None,
        gpt_id: Optional[str] = None,
    ) -> BackendResponse[dict[str, Any]]:
        """
        Purpose: Request backend system state through the direct `/system-state` endpoint.
        Inputs/Outputs: optional metadata and optimistic-lock patch fields; returns raw state payload.
        Edge cases: returns structured validation errors for partial update payloads.
        """
        return _request_system_state(self, metadata, expected_version, patch, gpt_id)

    def request_query(
        self,
        prompt: str,
        metadata: Optional[Mapping[str, Any]] = None,
        gpt_id: Optional[str] = None,
    ) -> BackendResponse[BackendGptAsyncBridgeResult]:
        """
        Purpose: Create one async GPT writing job through the canonical `query` bridge action.
        Inputs/Outputs: prompt plus optional metadata/gpt_id; returns typed async bridge metadata.
        Edge cases: blank prompts fail fast as validation errors.
        """
        return _request_query(self, prompt, metadata, gpt_id)

    def request_query_and_wait(
        self,
        prompt: str,
        timeout_ms: Optional[int] = None,
        poll_interval_ms: Optional[int] = None,
        metadata: Optional[Mapping[str, Any]] = None,
        gpt_id: Optional[str] = None,
    ) -> BackendResponse[BackendGptAsyncBridgeResult]:
        """
        Purpose: Create one async GPT writing job and wait briefly through the canonical `query_and_wait` bridge action.
        Inputs/Outputs: prompt plus optional wait controls/metadata/gpt_id; returns typed async bridge metadata.
        Edge cases: blank prompts fail fast as validation errors.
        """
        return _request_query_and_wait(
            self,
            prompt,
            timeout_ms,
            poll_interval_ms,
            metadata,
            gpt_id,
        )

    def request_gpt_job_status(
        self,
        job_id: str,
        gpt_id: Optional[str] = None,
        job_read_token: Optional[str] = None,
    ) -> BackendResponse[BackendGptAsyncBridgeResult]:
        """
        Purpose: Read async job status through the canonical jobs API without enqueueing new work.
        Inputs/Outputs: required job_id, optional gpt_id, and job-read capability; returns typed async bridge status metadata.
        Edge cases: blank ids or invalid capabilities fail fast as validation errors.
        """
        return _request_gpt_job_status(self, job_id, gpt_id, job_read_token)

    def request_gpt_job_result(
        self,
        job_id: str,
        gpt_id: Optional[str] = None,
        job_read_token: Optional[str] = None,
    ) -> BackendResponse[BackendGptAsyncBridgeResult]:
        """
        Purpose: Read async job results through the canonical jobs API without enqueueing new work.
        Inputs/Outputs: required job_id, optional gpt_id, and job-read capability; returns typed async bridge result metadata.
        Edge cases: blank ids or invalid capabilities fail fast as validation errors.
        """
        return _request_gpt_job_result(self, job_id, gpt_id, job_read_token)

    def request_job_result(
        self,
        job_id: str,
        gpt_id: Optional[str] = None,
        job_read_token: Optional[str] = None,
    ) -> BackendResponse[dict[str, Any]]:
        """
        Purpose: Fetch one stored async GPT job result through the canonical jobs API.
        Inputs/Outputs: required job_id and job-read capability; returns raw job-result payload.
        Edge cases: blank ids or invalid capabilities fail fast as validation errors.
        """
        return _request_job_result(self, job_id, gpt_id, job_read_token)

    def request_chat_job_result(
        self,
        continuation: BackendChatContinuation,
    ) -> BackendResponse[BackendChatResult]:
        """Read one accepted chat job once without another generation request."""
        return _request_chat_job_result(self, continuation)

    def request_job_status(
        self,
        job_id: str,
        job_read_token: Optional[str] = None,
    ) -> BackendResponse[dict[str, Any]]:
        """
        Purpose: Fetch async GPT job status through the canonical jobs API.
        Inputs/Outputs: required job_id and job-read capability; returns raw job-status payload.
        Edge cases: blank ids or invalid capabilities fail fast as validation errors.
        """
        return _request_job_status(self, job_id, job_read_token)

    def request_vision_analysis(
        self,
        image_base64: Optional[str] = None,
        imageBase64: Optional[str] = None,
        prompt: Optional[str] = None,
        temperature: Optional[float] = None,
        model: Optional[str] = None,
        max_tokens: Optional[int] = None,
        metadata: Optional[Mapping[str, Any]] = None
    ) -> BackendResponse[BackendVisionResult]:
        """
        Purpose: Call backend /api/vision with base64 image data.
        Inputs/Outputs: image_base64 (snake) or imageBase64 (camel), optional prompt/temperature/model/max_tokens; returns BackendVisionResult.
        Edge cases: Returns validation error when both image_base64 and imageBase64 are missing.
        """
        resolved_image = image_base64 or imageBase64
        if not resolved_image:
            return BackendResponse(
                ok=False,
                error=BackendRequestError(kind="validation", message="imageBase64 is required")
            )
        return _request_vision_analysis(self, resolved_image, prompt, temperature, model, max_tokens, metadata)

    def request_transcription(
        self,
        audio_base64: Optional[str] = None,
        audioBase64: Optional[str] = None,
        filename: Optional[str] = None,
        model: Optional[str] = None,
        language: Optional[str] = None,
        metadata: Optional[Mapping[str, Any]] = None
    ) -> BackendResponse[BackendTranscriptionResult]:
        """
        Purpose: Call backend /api/transcribe with base64 audio data.
        Inputs/Outputs: audio_base64 (snake) or audioBase64 (camel), optional filename/model/language; returns BackendTranscriptionResult.
        Edge cases: Returns validation error when both audio_base64 and audioBase64 are missing.
        """
        resolved_audio = audio_base64 or audioBase64
        if not resolved_audio:
            return BackendResponse(
                ok=False,
                error=BackendRequestError(kind="validation", message="audioBase64 is required")
            )
        return _request_transcription(self, resolved_audio, filename, model, language, metadata)

    def submit_update_event(
        self,
        update_type: Optional[str] = None,
        data: Optional[Mapping[str, Any]] = None,
        updateType: Optional[str] = None,
        metadata: Optional[Mapping[str, Any]] = None
    ) -> BackendResponse[bool]:
        """
        Purpose: Call backend /api/update to record update event.
        Inputs/Outputs: update_type (snake) or updateType (camel), data mapping; returns bool from 'success' response field.
        Edge cases: Returns validation error when update type or data is missing.
        """
        resolved_update_type = update_type or updateType
        if not resolved_update_type or data is None:
            return BackendResponse(
                ok=False,
                error=BackendRequestError(kind="validation", message="updateType and data are required")
            )
        return _submit_update_event(self, resolved_update_type, data, metadata)

    @staticmethod
    def _system_state_http_error(method: str, response: requests.Response) -> BackendRequestError:
        """Classify control failures without returning untrusted response text."""
        try:
            parsed = response.json()
        except ValueError:
            parsed = None
        body = parsed if isinstance(parsed, dict) else {}
        error = body.get("error")
        code = error.get("code") if isinstance(error, dict) else body.get("code")
        status = response.status_code
        if status == 429:
            message = "Rate limit exceeded. Try again later."
            retry_after = body.get("retryAfter")
            # The largest current system-state limiter window is 15 minutes.
            if type(retry_after) is int and 1 <= retry_after <= 15 * 60:
                unit = "second" if retry_after == 1 else "seconds"
                message = f"Rate limit exceeded. Try again in {retry_after} {unit}."
            return BackendRequestError(
                kind="rate_limit",
                message=message,
                status_code=status,
            )
        if method.lower() == "post" and status == 403 and code == "CONFIRMATION_REQUIRED":
            challenge = body.get("confirmationChallenge")
            challenge_id = challenge.get("id") if isinstance(challenge, dict) else None
            try:
                valid_challenge = isinstance(challenge_id, str) and str(UUID(challenge_id)) == challenge_id
            except ValueError:
                valid_challenge = False
            if valid_challenge:
                return BackendRequestError(
                    kind="confirmation",
                    message="Backend confirmation required",
                    status_code=status,
                    confirmation_challenge_id=challenge_id,
                    pending_actions=[],
                )
        classifications = {
            (503, "CONTROL_PLANE_AUTH_UNAVAILABLE"): (
                "configuration", "Control-plane authentication is unavailable on the backend."
            ),
            (401, "CONTROL_PLANE_AUTH_REQUIRED"): (
                "control_plane_auth", "Control-plane bearer authentication failed."
            ),
            (403, "CONTROL_PLANE_SCOPE_DENIED"): (
                "control_plane_auth", "Control-plane scope is insufficient."
            ),
            (403, "CONTROL_PLANE_FORBIDDEN"): (
                "control_plane_auth", "Control-plane operation is not permitted."
            ),
            (400, "BAD_REQUEST"): ("http", "System-state request is invalid."),
            (409, "SYSTEM_STATE_CONFLICT"): ("http", "System-state update conflict."),
        }
        if isinstance(code, str) and (status, code) in classifications:
            kind, message = classifications[(status, code)]
            details = json.dumps({"error": {"code": code}})
        else:
            kind = "control_plane_auth" if status in (401, 403) else "http"
            message = (
                "Control-plane authorization failed"
                if kind == "control_plane_auth"
                else "Backend system-state request returned error"
            )
            details = None
        return BackendRequestError(kind=kind, message=message, status_code=status, details=details)

    def _request_json(
        self,
        method: str,
        path: str,
        payload: Optional[Mapping[str, Any]],
        *,
        job_read_token: Optional[str] = None,
        require_completed_chat: bool = False,
        request_id: Optional[str] = None,
        reply_timeout_seconds: Optional[int] = None,
    ) -> BackendResponse[dict[str, Any]]:
        """Send purpose-bound JSON requests and optionally require a completed chat response.

        `reply_timeout_seconds` extends only the wait for a reply; connecting keeps the
        configured timeout, so an unreachable backend is still reported promptly.
        """
        try:
            context = self._build_request_context(
                method,
                path,
                payload,
                job_read_token=job_read_token,
                request_id=request_id,
            )
        except BackendRequestError as error:
            return BackendResponse(ok=False, error=error)

        self._log_outbound_request(method, context)

        try:
            request_options: dict[str, Any] = {
                "headers": context.headers,
                "json": context.payload,
                "timeout": self._timeout_seconds if reply_timeout_seconds is None else (
                    self._timeout_seconds, max(self._timeout_seconds, reply_timeout_seconds),
                ),
            }
            if context.has_sensitive_capability_header:
                request_options["allow_redirects"] = False
            if self._continuation_cancelled is not None and context.has_job_read_token and method.lower() == "get":
                response = self._read_continuation_response(method, context.url, request_options)
            else:
                response = self._request_sender(method, context.url, **request_options)
        except requests.Timeout as exc:
            return self._build_logged_error_response(
                method,
                context,
                BackendRequestError(kind="timeout", message="Backend request timed out", details=None if context.is_system_state else str(exc),
                                    reason="not_sent" if _never_sent(exc) else None),
                error_kind="timeout",
            )
        except requests.RequestException as exc:
            return self._build_logged_error_response(
                method,
                context,
                BackendRequestError(kind="network", message="Backend request failed", details=None if context.is_system_state else str(exc),
                                    reason="not_sent" if _never_sent(exc) else None),
                error_kind="network",
            )

        if context.is_system_state and response.status_code >= 300:
            return self._build_logged_error_response(
                method,
                context,
                self._system_state_http_error(method, response),
                status_code=response.status_code,
            )

        if context.has_sensitive_capability_header and 300 <= response.status_code < 400:
            return self._build_logged_error_response(
                method,
                context,
                BackendRequestError(
                    kind="http",
                    message=(
                        "Backend job-read request returned redirect"
                        if context.has_job_read_token
                        else "Authenticated backend request returned redirect"
                    ),
                    status_code=response.status_code,
                    details=response.text,
                ),
                status_code=response.status_code,
                error_kind="http",
            )

        if response.status_code == 401:
            auth_error_kind = (
                "daemon_auth"
                if context.has_daemon_access_token
                else "auth"
            )
            self._log_request_response(
                method,
                context,
                status_code=response.status_code,
                error_kind=auth_error_kind,
            )
            log_audit_event(
                "auth_failure",
                source="backend_client",
                reason=(
                    "401_daemon_unauthorized"
                    if context.has_daemon_access_token
                    else "401_unauthorized"
                ),
                path=context.original_path,
                method=method,
                status_code=response.status_code,
                has_daemon_access_token=context.has_daemon_access_token,
            )
            return BackendResponse(
                ok=False,
                error=BackendRequestError(
                    kind=auth_error_kind,
                    message=(
                        "Daemon authorization failed"
                        if context.has_daemon_access_token
                        else "Backend authorization failed"
                    ),
                    status_code=response.status_code,
                    details=response.text
                )
            )

        if response.status_code == 403:
            parsed: Any = None
            try:
                parsed = response.json()
            except ValueError:
                parsed = None

            if isinstance(parsed, dict):
                code = parsed.get("code")
                challenge = parsed.get("confirmationChallenge")
                pending = parsed.get("pending_actions")
                if (
                    code == "CONFIRMATION_REQUIRED"
                    and isinstance(challenge, dict)
                    and isinstance(challenge.get("id"), str)
                    and isinstance(pending, list)
                ):
                    return self._build_logged_error_response(
                        method,
                        context,
                        BackendRequestError(
                            kind="confirmation",
                            message="Backend confirmation required",
                            status_code=response.status_code,
                            confirmation_challenge_id=challenge["id"],
                            pending_actions=pending
                        ),
                        status_code=response.status_code,
                        error_kind="confirmation",
                        response_json=parsed,
                    )

            self._log_request_response(
                method,
                context,
                status_code=response.status_code,
                error_kind="auth",
                response_json=parsed if isinstance(parsed, dict) else None,
            )
            log_audit_event(
                "auth_failure",
                source="backend_client",
                reason="403_forbidden_not_confirmation",
                path=context.original_path,
                method=method,
                status_code=response.status_code
            )
            return BackendResponse(
                ok=False,
                error=BackendRequestError(
                    kind="auth",
                    message="Backend authorization failed",
                    status_code=response.status_code,
                    details=response.text
                )
            )

        if response.status_code == 429:
            parsed_429: Any = None
            retry_after_sec: Optional[int] = None
            try:
                parsed_429 = response.json()
                if isinstance(parsed_429, dict):
                    ra = parsed_429.get("retryAfter")
                    if isinstance(ra, (int, float)) and ra >= 0:
                        retry_after_sec = int(ra)
            except ValueError:
                pass
            if retry_after_sec is None and response.headers.get("Retry-After"):
                try:
                    retry_after_sec = int(response.headers["Retry-After"])
                except (ValueError, TypeError):
                    pass
            if retry_after_sec is not None:
                mins = (retry_after_sec + 59) // 60
                msg = f"Rate limit exceeded. Try again in {mins} {'minute' if mins == 1 else 'minutes'}."
            else:
                msg = "Rate limit exceeded. Try again later."
            return self._build_logged_error_response(
                method,
                context,
                BackendRequestError(
                    kind="rate_limit",
                    message=msg,
                    status_code=429,
                    details=response.text
                ),
                status_code=response.status_code,
                error_kind="rate_limit",
                response_json=parsed_429 if isinstance(parsed_429, dict) else None,
            )

        if response.status_code >= 400:
            parsed_error: Any = None
            try:
                parsed_error = response.json()
            except ValueError:
                parsed_error = None
            return self._build_logged_error_response(
                method,
                context,
                BackendRequestError(
                    kind="http",
                    message="Backend request returned error",
                    status_code=response.status_code,
                    details=response.text
                ),
                status_code=response.status_code,
                error_kind="http",
                response_json=parsed_error if isinstance(parsed_error, dict) else None,
            )

        if require_completed_chat and response.status_code == 202:
            try:
                accepted = response.json()
            except ValueError:
                accepted = None
            return self._build_logged_error_response(
                method,
                context,
                BackendRequestError(
                    kind="pending", message="Backend request is pending; no completed answer is available.",
                    status_code=202,
                    continuation=read_chat_continuation(
                        accepted, writing_token=context.headers.get("Authorization", "").removeprefix("Bearer "),
                    ),
                ),
                status_code=202,
                error_kind="pending",
            )

        try:
            parsed = response.json()
        except ValueError as exc:
            return self._build_logged_error_response(
                method,
                context,
                BackendRequestError(
                    kind="parse",
                    message="Backend response is not valid JSON",
                    status_code=response.status_code,
                    details=None if context.is_system_state else str(exc)
                ),
                status_code=response.status_code,
                error_kind="parse",
            )

        if not isinstance(parsed, dict):
            return self._build_logged_error_response(
                method,
                context,
                BackendRequestError(
                    kind="parse",
                    message="Backend response is not a JSON object",
                    status_code=response.status_code
                ),
                status_code=response.status_code,
                error_kind="parse",
            )

        self._log_request_response(
            method,
            context,
            status_code=response.status_code,
            response_json=parsed,
        )
        reply_headers = getattr(response, "headers", None) or {}
        return BackendResponse(ok=True, value=parsed, degraded=require_completed_chat and any(
            isinstance(reply_headers.get(name), str) for name in ("x-ai-degraded-reason", "x-ai-timeout-kind")
        ), job_planned=reply_headers.get("x-gpt-queue-bypassed") == "false")

    def request_confirm_daemon_actions(
        self,
        confirmation_token: str,
        instance_id: str
    ) -> BackendResponse[dict[str, Any]]:
        return _request_confirm_daemon_actions(self, confirmation_token, instance_id)

    def request_registry(self) -> BackendResponse[dict[str, Any]]:
        return _request_registry(self)

    def fetch_plan(self, plan_id: str) -> BackendResponse[dict[str, Any]]:
        return _fetch_plan(self, plan_id)

    def approve_plan(self, plan_id: str) -> BackendResponse[dict[str, Any]]:
        return _approve_plan(self, plan_id)

    def submit_execution_result(
        self, plan_id: str, result_data: dict[str, Any]
    ) -> BackendResponse[dict[str, Any]]:
        return _submit_execution_result(self, plan_id, result_data)

    def block_plan(self, plan_id: str) -> BackendResponse[dict[str, Any]]:
        return _block_plan(self, plan_id)

    def _parse_chat_response(self, response_json: Mapping[str, Any]) -> BackendResponse[BackendChatResult]:
        metadata = dict(response_json)
        result = response_json.get("result")
        if (response_json.get("ok") is True and isinstance(response_json.get("_route"), Mapping)
                and isinstance(result, Mapping)):
            # Immediate job completion retains the dispatcher envelope. Read its
            # execution metadata as for result GETs; never promote presentation
            # or recursively inspect answer content for usage.
            for key in ("tokens", "cost", "meta", "model", "activeModel"):
                if key not in metadata and key in result:
                    metadata[key] = result[key]
        if response_json.get("ok") is True and "result" in response_json:
            response_text = self._extract_chat_text(response_json.get("result"))
            route_meta = response_json.get("_route")
            route_module = route_meta.get("module") if isinstance(route_meta, dict) else None
            model_hint = metadata.get("model") or metadata.get("activeModel") or route_module
        else:
            # Support both "result" (production backend) and "response" (legacy) field names
            response_text = self._extract_chat_text(response_json.get("result") or response_json.get("response"))
            model_hint = response_json.get("model") or response_json.get("activeModel")

        tokens = self._extract_tokens_used(metadata)
        cost = metadata.get("cost")
        model = model_hint

        if not isinstance(response_text, str):
            return BackendResponse(
                ok=False,
                error=BackendRequestError(kind="parse", message="Chat response missing text")
            )
        if not isinstance(cost, (int, float)):
            cost = 0.0
        if not isinstance(model, str):
            model = "unknown"

        return BackendResponse(
            ok=True,
            value=BackendChatResult(
                # The size limit can cut a character in half, and a strict terminal fails on the half that is left.
                response_text=sanitize_utf8_text(response_text),
                tokens_used=tokens,
                cost_usd=float(cost),
                model=model,
                presentation=(
                    "public-answer-v1"
                    if response_json.get("presentation") == "public-answer-v1"
                    else None
                ),
            )
        )

    @staticmethod
    def _extract_chat_text(response_payload: Any) -> Optional[str]:
        """
        Purpose: Normalize chat text from both legacy compatibility responses and `/gpt/:gptId` envelopes.
        Inputs/Outputs: arbitrary response payload; returns best-effort text string or None.
        Edge cases: Nonempty structured module responses are serialized to deterministic JSON; empty objects have no answer.
        """
        if isinstance(response_payload, str):
            return response_payload

        if isinstance(response_payload, Mapping):
            if not response_payload:
                return None
            for key in (
                "response",
                "result",
                "arcanos_tutor",
                "gaming_response",
                "storyline",
                "match",
                "text",
            ):
                value = response_payload.get(key)
                if isinstance(value, str) and value.strip():
                    return value

            try:
                return json.dumps(dict(response_payload), ensure_ascii=True, sort_keys=True)
            except (TypeError, ValueError):
                return None

        return None

    def _parse_vision_response(self, response_json: Mapping[str, Any]) -> BackendResponse[BackendVisionResult]:
        response_text = response_json.get("response")
        tokens = response_json.get("tokens")
        cost = response_json.get("cost")
        model = response_json.get("model")

        if not isinstance(response_text, str):
            return BackendResponse(
                ok=False,
                error=BackendRequestError(kind="parse", message="Vision response missing text")
            )
        if not isinstance(tokens, int):
            tokens = 0
        if not isinstance(cost, (int, float)):
            cost = 0.0
        if not isinstance(model, str):
            model = "unknown"

        return BackendResponse(
            ok=True,
            value=BackendVisionResult(
                response_text=response_text,
                tokens_used=tokens,
                cost_usd=float(cost),
                model=model,
                presentation=(
                    "public-answer-v1"
                    if response_json.get("presentation") == "public-answer-v1"
                    else None
                ),
            )
        )

    def _parse_transcription_response(
        self,
        response_json: Mapping[str, Any]
    ) -> BackendResponse[BackendTranscriptionResult]:
        text = response_json.get("text")
        model = response_json.get("model")

        if not isinstance(text, str):
            return BackendResponse(
                ok=False,
                error=BackendRequestError(kind="parse", message="Transcription response missing text")
            )
        if not isinstance(model, str):
            model = "unknown"

        return BackendResponse(
            ok=True,
            value=BackendTranscriptionResult(text=text, model=model)
        )
