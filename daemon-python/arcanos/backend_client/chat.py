from __future__ import annotations

import json
import re
import signal
import sys
import threading
import uuid
from contextlib import contextmanager
from dataclasses import dataclass, replace
from datetime import datetime
from typing import Any, Mapping, Optional, Sequence, TYPE_CHECKING
from urllib.parse import quote, urlencode
from uuid import UUID

from ..backend_client_models import (
    BackendChatResult,
    BackendChatContinuation,
    BackendGptAsyncBridgeResult,
    BackendRequestError,
    BackendResponse,
)
from ..config import Config

if TYPE_CHECKING:
    from ..backend_client import BackendApiClient


CORE_GPT_ID = "arcanos-core"
CORE_MODULE = "ARCANOS:CORE"
# Markers the backend puts on text that is not an answer or not a full one (docs/API.md).
_TIMEOUT_NOTICE_MODEL = "static-timeout-fallback"
_TIMEOUT_AUDIT_FLAG = "CORE_PIPELINE_TIMEOUT_FALLBACK"
_PLACEHOLDER_MODEL = "MOCK"
_OPERATOR_HANDLER = "gpt-access-dispatch"
# The backend's fixed sentences for an answer that it generated but did not deliver.
_UNDELIVERED_ANSWER = re.compile(
    r"(?:MODULE_ERROR: )?(?:(?P<cut_short>OpenAI completion for \S{1,200} ended before a complete answer was available\.)"
    r"|Trinity structured output rejected: (?P<rejected>[a-z_]+)"
    r"|(?P<failed_checks>Trinity direct-answer output failed integrity validation\.)"
    r"|(?P<session_limit>Session token limit exceeded \(\d+ > \d+\)))"
)
# The backend may hold a conversation request for up to 60 seconds. A shorter read
# timeout would abandon an answer, or an accepted job's handle, that is still coming.
CORE_REPLY_TIMEOUT_SECONDS = 65
JOB_READ_TOKEN_ENV_NAME = "ARCANOS_JOB_READ_TOKEN"
JOB_READ_TOKEN_HEADER_NAME = "x-arcanos-job-read-token"
_JOB_READ_TOKEN_PATTERN = re.compile(r"^v1\.[A-Za-z0-9_-]{43}$")


def read_chat_continuation(payload: Any, *, writing_token: Optional[str] = None) -> Optional[BackendChatContinuation]:
    """Retain only validated same-job coordinates from an accepted chat response.

    Server URLs and arbitrary response fields are never retained or followed.
    A syntactically valid capability still requires verification by the jobs API.
    """
    if not isinstance(payload, Mapping) or payload.get("ok") is not True:
        return None
    if payload.get("status") not in ("queued", "running", "pending", "timeout"):
        return None
    job_id = payload.get("jobId")
    try:
        if not isinstance(job_id, str) or str(UUID(job_id)) != job_id:
            return None
    except ValueError:
        return None
    # A credential can itself be a UUID. It must never become a job URL or a logged
    # path, including when validating coordinates restored from an older client.
    if job_id in (writing_token, Config.BACKEND_TOKEN, Config.CONTROL_PLANE_ACCESS_TOKEN, Config.DAEMON_ACCESS_TOKEN):
        return None
    token = payload.get("jobReadToken")
    if not isinstance(token, str) or _JOB_READ_TOKEN_PATTERN.fullmatch(token) is None:
        return None
    if payload.get("jobReadTokenHeader", JOB_READ_TOKEN_HEADER_NAME) != JOB_READ_TOKEN_HEADER_NAME:
        return None
    if payload.get("poll", f"/jobs/{job_id}/result") != f"/jobs/{job_id}/result":
        return None
    return BackendChatContinuation(job_id=job_id, job_read_token=token, expires_at=_job_expiry(payload))


def _job_expiry(payload: Mapping[str, Any]) -> Optional[float]:
    """Retain server expiry metadata without guessing a recovery deadline from acceptance."""
    for key in ("retentionUntil", "expiresAt"):
        value = payload.get(key)
        if isinstance(value, str):
            try:
                parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
                if parsed.tzinfo is not None:
                    return parsed.timestamp()
            except (ValueError, OverflowError):
                pass
    return None


def _build_backend_payload(**fields: Any) -> dict[str, Any]:
    """
    Purpose: Build a backend payload without transport-level routing fields.
    Inputs/Outputs: arbitrary payload fields; returns compact request payload dict.
    Edge cases: preserves falsey values like `stream=False` while dropping explicit `None` fields.
    """
    return {key: value for key, value in fields.items() if value is not None}


def _copy_backend_context_fields(
    client: "BackendApiClient",
    payload: dict[str, Any],
    metadata: Optional[Mapping[str, Any]],
) -> None:
    """
    Purpose: Attach normalized metadata/session/context fields to one backend payload.
    Inputs/Outputs: mutable payload dict plus optional metadata; mutates payload in place.
    Edge cases: Keeps `sessionId` and `context.repoIndex` in their canonical top-level fields when present.
    """
    normalized_metadata = client._normalize_metadata(metadata)
    if normalized_metadata is not None:
        payload["metadata"] = normalized_metadata

    if isinstance(normalized_metadata, dict):
        if "instanceId" in normalized_metadata and "sessionId" not in payload:
            payload["sessionId"] = str(normalized_metadata.get("instanceId"))
        if "repoIndex" in normalized_metadata:
            payload["context"] = {"repoIndex": normalized_metadata.get("repoIndex")}


def _is_mapping(value: Any) -> bool:
    return isinstance(value, Mapping)


def _read_string(value: Any) -> Optional[str]:
    if isinstance(value, str):
        normalized = value.strip()
        if normalized:
            return normalized
    return None


def _read_nullable_string(value: Any) -> Optional[str]:
    if value is None:
        return None
    return _read_string(value)


def _is_gpt_async_bridge_envelope(payload: Mapping[str, Any], action: str) -> bool:
    return (
        isinstance(payload.get("ok"), bool)
        and _read_string(payload.get("action")) == action
        and _is_mapping(payload.get("result"))
    )


def _read_job_read_capability(
    payload: Mapping[str, Any],
) -> tuple[Optional[str], Optional[str]]:
    """
    Purpose: Retain a valid job-read capability from one async response.
    Inputs/Outputs: raw backend payload; returns validated token plus its fixed header name.
    Edge cases: malformed tokens are left only in `raw` and never promoted into transport metadata.
    """
    token = payload.get("jobReadToken")
    if not isinstance(token, str) or _JOB_READ_TOKEN_PATTERN.fullmatch(token) is None:
        return None, None
    return token, JOB_READ_TOKEN_HEADER_NAME


def _resolve_job_read_token(
    job_read_token: Optional[str],
) -> tuple[Optional[str], Optional[BackendRequestError]]:
    """
    Purpose: Resolve and validate the bearer capability for one generic job read.
    Inputs/Outputs: explicit token or configured fallback; returns token and optional validation error.
    Edge cases: an explicitly supplied invalid token never falls back to environment configuration.
    """
    candidate = (
        job_read_token
        if job_read_token is not None
        else getattr(Config, "ARCANOS_JOB_READ_TOKEN", None)
    )
    if candidate is None or candidate == "":
        return None, BackendRequestError(
            kind="validation",
            message=(
                f"{JOB_READ_TOKEN_ENV_NAME} or an explicit job_read_token "
                "is required for generic job reads"
            ),
        )
    if (
        not isinstance(candidate, str)
        or _JOB_READ_TOKEN_PATTERN.fullmatch(candidate) is None
    ):
        return None, BackendRequestError(
            kind="validation",
            message="job_read_token must be a valid v1 job-read capability",
        )
    return candidate, None


def _request_job_read_json(
    client: "BackendApiClient",
    path: str,
    job_read_token: Optional[str],
) -> BackendResponse[dict[str, Any]]:
    """
    Purpose: Send one generic job read with its capability in the fixed request header.
    Inputs/Outputs: client, canonical route, and optional explicit token; returns raw backend JSON.
    Edge cases: missing or malformed capabilities fail locally before any transport call.
    """
    resolved_token, token_error = _resolve_job_read_token(job_read_token)
    if token_error is not None or resolved_token is None:
        return BackendResponse(ok=False, error=token_error)
    return client._request_json(
        "get",
        path,
        None,
        job_read_token=resolved_token,
    )


def _normalize_gpt_async_bridge_payload(
    payload: Mapping[str, Any],
    action: str,
) -> BackendGptAsyncBridgeResult:
    """
    Purpose: Normalize GPT async bridge responses from `/gpt/:gptId` and `/jobs/*`.
    Inputs/Outputs: raw backend JSON mapping plus canonical action; returns typed bridge result.
    Edge cases: `get_result` preserves backend compatibility envelopes under `raw` while exposing the final result under `result`.
    """
    job_read_token, job_read_token_header = _read_job_read_capability(payload)

    if action == "get_status":
        raw_status = (
            payload.get("result")
            if _is_gpt_async_bridge_envelope(payload, action)
            else payload
        )
        assert isinstance(raw_status, Mapping)
        return BackendGptAsyncBridgeResult(
            action=action,
            job_id=_read_string(payload.get("jobId")) or _read_string(raw_status.get("id")),
            status=_read_string(payload.get("status")) or _read_string(raw_status.get("status")),
            lifecycle_status=_read_string(payload.get("lifecycleStatus")) or _read_string(raw_status.get("lifecycle_status")),
            result=dict(raw_status),
            error=payload.get("error") if _is_mapping(payload.get("error")) else None,
            raw=dict(payload),
            job_read_token=job_read_token,
            job_read_token_header=job_read_token_header,
        )

    if action == "get_result":
        raw_lookup = (
            payload.get("result")
            if _is_gpt_async_bridge_envelope(payload, action)
            else payload
        )
        assert isinstance(raw_lookup, Mapping)
        error_payload = payload.get("error") if _is_mapping(payload.get("error")) else raw_lookup.get("error")
        return BackendGptAsyncBridgeResult(
            action=action,
            job_id=_read_string(payload.get("jobId")) or _read_string(raw_lookup.get("jobId")),
            status=_read_string(payload.get("status")) or _read_string(raw_lookup.get("status")),
            lifecycle_status=_read_string(payload.get("lifecycleStatus")) or _read_string(raw_lookup.get("lifecycleStatus")),
            job_status=_read_nullable_string(payload.get("jobStatus")) or _read_nullable_string(raw_lookup.get("jobStatus")),
            poll=_read_string(payload.get("poll")) or _read_string(raw_lookup.get("poll")),
            stream=_read_string(payload.get("stream")) or _read_string(raw_lookup.get("stream")),
            result=(
                payload.get("output")
                if "output" in payload
                else payload.get("result")
                if raw_lookup is payload
                else raw_lookup.get("result")
            ),
            error=dict(error_payload) if _is_mapping(error_payload) else None,
            raw=dict(payload),
            job_read_token=job_read_token,
            job_read_token_header=job_read_token_header,
        )

    return BackendGptAsyncBridgeResult(
        action=_read_string(payload.get("action")) or action,
        job_id=_read_string(payload.get("jobId")),
        status=_read_string(payload.get("status")),
        lifecycle_status=_read_string(payload.get("lifecycleStatus")),
        job_status=_read_nullable_string(payload.get("jobStatus")),
        poll=_read_string(payload.get("poll")),
        stream=_read_string(payload.get("stream")),
        result=payload.get("result"),
        error=dict(payload.get("error")) if _is_mapping(payload.get("error")) else None,
        raw=dict(payload),
        job_read_token=job_read_token,
        job_read_token_header=job_read_token_header,
    )


def _request_gpt_async_bridge(
    client: "BackendApiClient",
    *,
    action: str,
    route: BackendChatRoute,
    payload: Mapping[str, Any],
) -> BackendResponse[BackendGptAsyncBridgeResult]:
    """
    Purpose: Execute one canonical GPT async bridge request and normalize the backend envelope.
    Inputs/Outputs: resolved route plus payload mapping; returns a typed async bridge result.
    Edge cases: backend JSON errors are returned verbatim through BackendResponse without fallback to chat parsing.
    """
    response = client._request_json("post", route.endpoint, payload)
    if not response.ok or not response.value:
        return BackendResponse(ok=False, error=response.error)

    return BackendResponse(
        ok=True,
        value=_normalize_gpt_async_bridge_payload(response.value, action),
    )


@dataclass(frozen=True)
class BackendChatRoute:
    """
    Purpose: Carry the resolved backend endpoint for one chat-style request.
    Inputs/Outputs: normalized gpt_id input; returns canonical endpoint plus normalized GPT identifier.
    Edge cases: blank GPT ids fall back to the configured daemon GPT so `/gpt/:gptId` remains the only execution path.
    """

    endpoint: str
    gpt_id: Optional[str]


def resolve_backend_chat_route(gpt_id: Optional[str] = None) -> BackendChatRoute:
    """
    Purpose: Choose the canonical backend endpoint for chat-style requests.
    Inputs/Outputs: optional explicit GPT id; returns `/gpt/<id>` using the explicit id or configured daemon GPT id.
    Edge cases: blank overrides fall back to `Config.BACKEND_GPT_ID` so deprecated compatibility routes are never used.
    """
    explicit_gpt_id = (gpt_id or "").strip()
    backend_gpt_id = (getattr(Config, "BACKEND_GPT_ID", None) or "").strip()
    resolved_gpt_id = explicit_gpt_id or backend_gpt_id or "arcanos-daemon"
    return BackendChatRoute(endpoint=f"/gpt/{resolved_gpt_id}", gpt_id=resolved_gpt_id)


def request_ask_with_domain(
    client: "BackendApiClient",
    message: str,
    domain: Optional[str] = None,
    metadata: Optional[Mapping[str, Any]] = None,
    gpt_id: Optional[str] = None,
) -> BackendResponse[BackendChatResult]:
    """
    Purpose: Call backend chat routing with a domain hint through the canonical `/gpt/:gptId` route.
    Inputs/Outputs: message, optional domain, optional metadata; returns BackendChatResult.
    Edge cases: Returns structured error on auth, network, or parsing failures.
    """
    payload = _build_backend_payload(prompt=message)
    if domain:
        # //audit assumption: domain optional; risk: missing routing context; invariant: include when provided; strategy: conditional field.
        payload["domain"] = domain
    normalized_metadata = client._normalize_metadata(metadata)
    if normalized_metadata is not None:
        # //audit assumption: metadata optional; risk: missing context; invariant: include when provided; strategy: conditional field.
        payload["metadata"] = normalized_metadata

    # Prefer top-level sessionId/context if provided in metadata.
    if isinstance(normalized_metadata, dict):
        if "instanceId" in normalized_metadata and "sessionId" not in payload:
            payload["sessionId"] = str(normalized_metadata.get("instanceId"))
        if "repoIndex" in normalized_metadata:
            payload["context"] = {"repoIndex": normalized_metadata.get("repoIndex")}


    route = resolve_backend_chat_route(gpt_id)
    response = client._request_json("post", route.endpoint, payload, require_completed_chat=True)
    if not response.ok or not response.value:
        # //audit assumption: response must be ok; risk: backend failure; invariant: ok response; strategy: return error.
        return BackendResponse(ok=False, error=response.error)

    return client._parse_chat_response(response.value)


def request_chat_completion(
    client: "BackendApiClient",
    messages: Sequence[Mapping[str, str]],
    temperature: Optional[float] = None,
    model: Optional[str] = None,
    stream: bool = False,
    metadata: Optional[Mapping[str, Any]] = None,
    gpt_id: Optional[str] = None,
) -> BackendResponse[BackendChatResult]:
    """
    Purpose: Call backend chat routing with conversation messages through the canonical `/gpt/:gptId` route.
    Inputs/Outputs: messages, optional temperature/model, stream flag; returns BackendChatResult.
    Edge cases: Returns structured error on auth, network, or parsing failures.
    """
    # Extract last user message as the primary prompt so query-capable GPT modules can validate the request.
    msgs_list = list(messages)
    last_user_msg = ""
    for msg in reversed(msgs_list):
        if msg.get("role") == "user":
            last_user_msg = msg.get("content", "")
            break
    payload = _build_backend_payload(
        prompt=last_user_msg,
        messages=msgs_list,
        stream=stream,
    )
    if temperature is not None:
        # //audit assumption: temperature optional; risk: missing value; invariant: include when provided; strategy: conditional field.
        payload["temperature"] = temperature
    if model:
        # //audit assumption: model override optional; risk: invalid model; invariant: include when provided; strategy: conditional field.
        payload["model"] = model
    normalized_metadata = client._normalize_metadata(metadata)
    if normalized_metadata is not None:
        # //audit assumption: metadata optional; risk: missing context; invariant: include when provided; strategy: conditional field.
        payload["metadata"] = normalized_metadata

    # Prefer top-level sessionId/context if provided in metadata.
    if isinstance(normalized_metadata, dict):
        if "instanceId" in normalized_metadata and "sessionId" not in payload:
            payload["sessionId"] = str(normalized_metadata.get("instanceId"))
        if "repoIndex" in normalized_metadata:
            payload["context"] = {"repoIndex": normalized_metadata.get("repoIndex")}


    route = resolve_backend_chat_route(gpt_id)
    response = client._request_json("post", route.endpoint, payload, require_completed_chat=True)
    if not response.ok or not response.value:
        # //audit assumption: response must be ok; risk: backend failure; invariant: ok response; strategy: return error.
        return BackendResponse(ok=False, error=response.error)

    return client._parse_chat_response(response.value)


def request_core_conversation(
    client: "BackendApiClient",
    messages: Sequence[Mapping[str, str]],
    metadata: Optional[Mapping[str, Any]] = None,
    *,
    job_backed: bool = False,
    inline: bool = False,
) -> BackendResponse[BackendChatResult]:
    """
    Purpose: Send one ordinary conversation turn to ARCANOS Core, and nowhere else.
    Inputs/Outputs: earlier turns ending with the current question; returns a complete answer or a structured error.
    Edge cases: model choice, tone and policy stay with the backend, so none are sent. `job_backed` asks
    for a durable job, which a console with automatic recovery can still read after an interruption.
    `inline` asks for the answer in this reply, for a caller that has no use for a later one.
    """
    conversation = list(messages)
    payload = _build_backend_payload(
        # The explicit action keeps the backend from handing the text to another module,
        # a memory command or a repository scan because of its wording.
        action="query",
        # Core uses the earlier turns only when the prompt equals the last user message.
        prompt=conversation[-1]["content"],
        messages=conversation,
        # Without either, the backend's own configuration decides.
        executionMode="async" if job_backed else "sync" if inline else None,
    )
    _copy_backend_context_fields(client, payload, metadata)

    request_id = f"daemon-{uuid.uuid4()}"
    try:
        with _reply_survives_ctrl_c():
            response = client._request_json(
                "post", f"/gpt/{CORE_GPT_ID}", payload, require_completed_chat=True, request_id=request_id,
                reply_timeout_seconds=CORE_REPLY_TIMEOUT_SECONDS,
            )
    except KeyboardInterrupt:
        # The user stopped waiting for this answer, not the client. The backend may have accepted it.
        response = BackendResponse(ok=False, error=BackendRequestError(kind="interrupted", message="Stopped waiting."))
    except (RecursionError, OverflowError):
        # Nesting or numbers that no real reply contains. Report them like any other unreadable reply.
        response = BackendResponse(ok=False, error=BackendRequestError(kind="parse", message="Backend response is not readable"))
    if response.ok and response.value:
        response = _read_core_reply(
            client, response.value, degraded=response.degraded, job_expected=job_backed or response.job_planned,
        )
        if response.ok:
            return response
    error = response.error or BackendRequestError(kind="failed", message="ARCANOS Core returned no answer.", reason="missing")
    return BackendResponse(ok=False, error=replace(error, request_id=request_id))


@contextmanager
def _reply_survives_ctrl_c():
    """Keep the reply that is on its way when the user presses Ctrl+C on Windows.

    A network wait there ends only with the reply or the timeout, so it cannot be cut short. Raising
    afterwards would throw away the answer that just arrived, or the handle of an accepted job.
    """
    previous = signal.getsignal(signal.SIGINT)
    if sys.platform != "win32" or previous is None or threading.current_thread() is not threading.main_thread():
        yield
        return
    signal.signal(signal.SIGINT, lambda *_: None)
    try:
        yield
    finally:
        signal.signal(signal.SIGINT, previous)


def _read_core_reply(
    client: "BackendApiClient", reply: Mapping[str, Any], *, degraded: bool, job_expected: bool,
) -> BackendResponse[BackendChatResult]:
    """Read a finished reply to a Core question, whether or not a job produced it."""
    job_id = reply.get("jobId")
    if job_id is not None and not _is_completed_job(reply):
        answer, reason = None, "missing"
    else:
        answer, reason = _read_answer(client, reply, core=True, degraded=degraded)
    if answer is not None:
        return BackendResponse(ok=True, value=answer)
    if reason == "timed_out" and job_expected and job_id is None:
        # The backend stopped waiting before it had stored the job. It can still store and run it.
        return BackendResponse(ok=False, error=BackendRequestError(
            kind="timeout", message="The backend confirmed no job in time.", status_code=200,
        ))
    return BackendResponse(ok=False, error=BackendRequestError(
        kind="failed", message="ARCANOS Core returned no complete answer.", status_code=200, reason=reason,
        # A job keeps its identity in the report, as it does when its result is read later.
        details=json.dumps({"jobId": job_id}) if isinstance(job_id, str) else None,
    ))


def _read_answer(
    client: "BackendApiClient", envelope: Any, *, core: bool, stored: bool = False, degraded: bool = False,
) -> tuple[Optional[BackendChatResult], Optional[str]]:
    """Return a finished answer, or the reason why the reply is not one.

    Direct replies, jobs that finish in time and stored job outputs all pass through here, so the
    same content gets the same decision however it arrives. The other modes keep their established
    rules (`core=False`).
    """
    cut = core and isinstance(envelope, Mapping) and _is_shortened_reply(envelope) and isinstance(envelope.get("result"), str)
    reason = _unfinished_answer_reason(_without_size_marker(envelope) if cut else envelope, core=core)
    if core and reason is None:
        reason = _core_origin_problem(envelope, cut=cut, stored=stored)
    if reason is None:
        parsed = client._parse_chat_response(envelope)
        if parsed.ok and parsed.value is not None and parsed.value.response_text.strip():
            shortened = _is_shortened_reply(envelope) or degraded or _is_reduced_answer(envelope)
            return replace(parsed.value, incomplete=core and shortened), None
        reason = "missing"
    return None, reason


def _core_origin_problem(reply: Mapping[str, Any], *, cut: bool, stored: bool) -> Optional[str]:
    """Require the backend's own metadata to show that Core generated this text.

    Text is never consulted: an answer may quote an operator notice, and a notice may read like
    an answer. A whole reply names its module and its model. An operator notice, which also
    arrives as HTTP 200 from Core's route, names no model.

    The size limit removes the model name. A direct answer then still has Core's id in `meta`,
    where only a generated result puts it. A job's reply keeps identical fields for an answer and
    for a notice, so its origin stays unknown and none of it is used.
    """
    route, meta = reply.get("_route"), reply.get("meta")
    module = route.get("module") if isinstance(route, Mapping) else None
    if cut and (stored or reply.get("jobId") is not None):
        return "oversized" if module == CORE_MODULE else "diverted"
    if cut:
        generated = isinstance(meta, Mapping) and meta.get("gptId") == CORE_GPT_ID
        return None if generated and module in (None, CORE_MODULE) else "diverted"
    if stored and "gptId" in route:
        # Accepted for another GPT id before a switch to Core mode. The user chose that module then,
        # and some modules never name a model. Only an explicit, well-formed id establishes that.
        gpt_id = route["gptId"]
        if not isinstance(gpt_id, str) or not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9_-]{0,127}", gpt_id):
            return "diverted"
        if gpt_id.lower() != CORE_GPT_ID:
            return None
    if module != CORE_MODULE:
        return "diverted"
    records = [record for record in (reply, reply.get("result")) if isinstance(record, Mapping)]
    return None if any(_read_string(record.get("activeModel")) for record in records) else "diverted"


def undelivered_answer_reason(message: Any) -> Optional[str]:
    """Say why the backend kept an answer back, from its fixed error sentences.

    Any other wording returns None and stays an ordinary generation failure.
    """
    match = _UNDELIVERED_ANSWER.fullmatch(message) if isinstance(message, str) else None
    if match is None:
        return None
    if match["session_limit"]:
        return "session_limit"
    if match["cut_short"] or match["rejected"] in ("provider_incomplete", "empty_output"):
        return "incomplete"
    return "withheld"


def _is_system_state_timestamp(value: Any) -> bool:
    """Accept a timezone-aware server timestamp or an explicitly unknown value."""
    if value is None:
        return True
    if not isinstance(value, str):
        return False
    try:
        return datetime.fromisoformat(value.replace("Z", "+00:00")).tzinfo is not None
    except ValueError:
        return False


def _is_system_state_confidence(value: Any) -> bool:
    """Accept a finite normalized measurement or an explicitly unknown value."""
    return value is None or (
        type(value) in (int, float) and 0 <= value <= 1
    )


def is_valid_system_state_payload(payload: Any) -> bool:
    """Validate essential fields of the existing TypeScript-owned status envelope.

    Unknown measurements may be null; optional and transient fields need not be
    present. Extra server fields do not become diagnostic evidence or authority.
    """
    if not isinstance(payload, Mapping) or payload.get("mode") != "system_state":
        return False
    if any(
        not isinstance(payload.get(key), Mapping)
        for key in ("intent", "routing", "backend", "stateFreshness")
    ):
        return False
    intent, routing = payload["intent"], payload["routing"]
    backend, freshness = payload["backend"], payload["stateFreshness"]
    if "intentId" not in intent or (
        intent["intentId"] is not None and not isinstance(intent["intentId"], str)
    ):
        return False
    if "preferred" not in routing or routing["preferred"] not in ("local", "backend", None):
        return False
    if any(
        key not in backend or (backend[key] is not None and type(backend[key]) is not bool)
        for key in ("connected", "registryAvailable")
    ):
        return False
    if any(
        key not in freshness or freshness[key] not in ("fresh", "stale", "unknown", None)
        for key in ("intent", "backend")
    ):
        return False
    if "generatedAt" not in payload or not _is_system_state_timestamp(payload["generatedAt"]):
        return False
    if intent.get("label") is not None and not isinstance(intent["label"], str):
        return False
    if intent.get("status") not in ("active", "paused", "completed", None):
        return False
    if intent.get("phase") not in ("exploration", "execution", None):
        return False
    if not _is_system_state_confidence(intent.get("confidence")):
        return False
    version = intent.get("version")
    if version is not None and (type(version) is not int or version < 1):
        return False
    if not _is_system_state_timestamp(intent.get("lastTouchedAt")):
        return False
    if routing.get("lastUsed") not in ("local", "backend", None):
        return False
    if not _is_system_state_confidence(routing.get("confidenceGate")):
        return False
    if not _is_system_state_timestamp(backend.get("lastHeartbeatAt")) or not _is_system_state_timestamp(
        freshness.get("lastValidatedAt")
    ):
        return False
    limits = payload.get("limits")
    if limits is not None:
        if not isinstance(limits, Mapping) or (
            limits.get("rateLimited") is not None and type(limits["rateLimited"]) is not bool
        ):
            return False
        remaining = limits.get("remainingRequests")
        if remaining is not None and (type(remaining) is not int or remaining < 0):
            return False
    return _is_system_state_confidence(payload.get("confidence"))


def request_system_state(
    client: "BackendApiClient",
    metadata: Optional[Mapping[str, Any]] = None,
    expected_version: Optional[int] = None,
    patch: Optional[Mapping[str, Any]] = None,
    gpt_id: Optional[str] = None,
) -> BackendResponse[dict[str, Any]]:
    """
    Purpose: Request governed backend system state from the direct `/system-state` endpoint.
    Inputs/Outputs: optional metadata and optimistic-lock update payload; returns raw state JSON.
    Edge cases: GET responses require a valid status envelope; updates require both
    expected_version and patch. gpt_id does not affect direct control-plane routing.
    """
    payload = _build_backend_payload()

    normalized_metadata = client._normalize_metadata(metadata)
    if normalized_metadata is not None:
        # //audit assumption: metadata optional; risk: missing tracing context; invariant: include when provided; strategy: conditional attach.
        payload["metadata"] = normalized_metadata

    # Prefer top-level sessionId/context if provided in metadata.
    if isinstance(normalized_metadata, dict):
        if "instanceId" in normalized_metadata and "sessionId" not in payload:
            payload["sessionId"] = str(normalized_metadata.get("instanceId"))
        if "repoIndex" in normalized_metadata:
            payload["context"] = {"repoIndex": normalized_metadata.get("repoIndex")}


    # //audit assumption: optimistic lock updates require both fields; risk: partial contract write; invariant: both fields must appear together; strategy: reject malformed client payload.
    if (expected_version is None) != (patch is None):
        return BackendResponse(
            ok=False,
            error=BackendRequestError(
                kind="validation",
                message="system_state updates require expected_version and patch together",
            ),
        )

    if expected_version is not None and patch is not None:
        payload["expectedVersion"] = expected_version
        payload["patch"] = dict(patch)

    if expected_version is None:
        query = urlencode({"sessionId": payload["sessionId"]}) if "sessionId" in payload else ""
        path = f"/system-state?{query}" if query else "/system-state"
        response = client._request_json("get", path, None)
    else:
        response = client._request_json("post", "/system-state", payload)
    if not response.ok:
        # //audit assumption: response must be ok; risk: backend failure; invariant: ok response; strategy: return structured error.
        return BackendResponse(ok=False, error=response.error)

    if expected_version is None and not is_valid_system_state_payload(response.value):
        return BackendResponse(
            ok=False,
            error=BackendRequestError(
                kind="parse", message="Backend system-state envelope is malformed or unsupported",
            ),
        )
    if not response.value:
        return BackendResponse(ok=False, error=response.error)

    return BackendResponse(ok=True, value=response.value)


def request_query(
    client: "BackendApiClient",
    prompt: str,
    metadata: Optional[Mapping[str, Any]] = None,
    gpt_id: Optional[str] = None,
) -> BackendResponse[BackendGptAsyncBridgeResult]:
    """
    Purpose: Create one async GPT writing job through the canonical `query` bridge action.
    Inputs/Outputs: prompt, optional metadata, and optional gpt_id; returns typed async bridge metadata.
    Edge cases: blank prompts fail locally so callers never fall back to ambiguous route inference.
    """
    normalized_prompt = prompt.strip()
    if not normalized_prompt:
        return BackendResponse(
            ok=False,
            error=BackendRequestError(
                kind="validation",
                message="prompt is required for query",
            ),
        )

    route = resolve_backend_chat_route(gpt_id)
    payload = _build_backend_payload(action="query", prompt=normalized_prompt)
    _copy_backend_context_fields(client, payload, metadata)
    return _request_gpt_async_bridge(
        client,
        action="query",
        route=route,
        payload=payload,
    )


def request_query_and_wait(
    client: "BackendApiClient",
    prompt: str,
    timeout_ms: Optional[int] = None,
    poll_interval_ms: Optional[int] = None,
    metadata: Optional[Mapping[str, Any]] = None,
    gpt_id: Optional[str] = None,
) -> BackendResponse[BackendGptAsyncBridgeResult]:
    """
    Purpose: Create one async GPT writing job and wait briefly through the canonical `query_and_wait` bridge action.
    Inputs/Outputs: prompt, optional timeout/poll controls, optional metadata, and optional gpt_id; returns typed async bridge result metadata.
    Edge cases: blank prompts fail locally and timeout controls stay structured instead of being encoded into free-form text.
    """
    normalized_prompt = prompt.strip()
    if not normalized_prompt:
        return BackendResponse(
            ok=False,
            error=BackendRequestError(
                kind="validation",
                message="prompt is required for query_and_wait",
            ),
        )

    route = resolve_backend_chat_route(gpt_id)
    payload = _build_backend_payload(
        action="query_and_wait",
        prompt=normalized_prompt,
        timeoutMs=timeout_ms,
        pollIntervalMs=poll_interval_ms,
    )
    _copy_backend_context_fields(client, payload, metadata)
    return _request_gpt_async_bridge(
        client,
        action="query_and_wait",
        route=route,
        payload=payload,
    )


def request_gpt_job_status(
    client: "BackendApiClient",
    job_id: str,
    gpt_id: Optional[str] = None,
    job_read_token: Optional[str] = None,
) -> BackendResponse[BackendGptAsyncBridgeResult]:
    """
    Purpose: Read async job status through the canonical jobs API without enqueueing new work.
    Inputs/Outputs: required job_id, optional gpt_id, and job-read capability; returns typed async bridge status metadata.
    Edge cases: blank ids or invalid capabilities fail locally and the deprecated gpt_id parameter is ignored so control reads never use `/gpt`.
    """
    normalized_job_id = job_id.strip()
    if not normalized_job_id:
        return BackendResponse(
            ok=False,
            error=BackendRequestError(
                kind="validation",
                message="job_id is required for get_status",
            ),
        )

    _ = gpt_id
    response = _request_job_read_json(
        client,
        f"/jobs/{quote(normalized_job_id, safe='')}",
        job_read_token,
    )
    if not response.ok or not response.value:
        return BackendResponse(ok=False, error=response.error)

    return BackendResponse(
        ok=True,
        value=_normalize_gpt_async_bridge_payload(response.value, "get_status"),
    )


def request_gpt_job_result(
    client: "BackendApiClient",
    job_id: str,
    gpt_id: Optional[str] = None,
    job_read_token: Optional[str] = None,
) -> BackendResponse[BackendGptAsyncBridgeResult]:
    """
    Purpose: Read async job results through the canonical jobs API without enqueueing new work.
    Inputs/Outputs: required job_id, optional gpt_id, and job-read capability; returns typed async bridge result metadata.
    Edge cases: blank ids or invalid capabilities fail locally and the deprecated gpt_id parameter is ignored so control reads never use `/gpt`.
    """
    normalized_job_id = job_id.strip()
    if not normalized_job_id:
        return BackendResponse(
            ok=False,
            error=BackendRequestError(
                kind="validation",
                message="job_id is required for get_result",
            ),
        )

    _ = gpt_id
    response = _request_job_read_json(
        client,
        f"/jobs/{quote(normalized_job_id, safe='')}/result",
        job_read_token,
    )
    if not response.ok or not response.value:
        return BackendResponse(ok=False, error=response.error)

    return BackendResponse(
        ok=True,
        value=_normalize_gpt_async_bridge_payload(response.value, "get_result"),
    )


def request_job_result(
    client: "BackendApiClient",
    job_id: str,
    gpt_id: Optional[str] = None,
    job_read_token: Optional[str] = None,
) -> BackendResponse[dict[str, Any]]:
    """
    Purpose: Fetch a stored async GPT job result through the canonical jobs API.
    Inputs/Outputs: required job_id and job-read capability; returns raw job-result JSON from `GET /jobs/:id/result`.
    Edge cases: blank ids or invalid capabilities fail locally so retrieval never degrades into a prompt query.
    """
    normalized_job_id = job_id.strip()
    if not normalized_job_id:
        return BackendResponse(
            ok=False,
            error=BackendRequestError(
                kind="validation",
                message="job_id is required for get_result",
            ),
        )

    # Keep the deprecated gpt_id parameter in the signature for compatibility, but do not
    # use it for routing. Job lookups are path-bound to `/jobs/:id/...` only.
    _ = gpt_id

    response = _request_job_read_json(
        client,
        f"/jobs/{quote(normalized_job_id, safe='')}/result",
        job_read_token,
    )
    if not response.ok or not response.value:
        return BackendResponse(ok=False, error=response.error)

    return BackendResponse(ok=True, value=response.value)


def request_chat_job_result(
    client: "BackendApiClient",
    continuation: BackendChatContinuation,
) -> BackendResponse[BackendChatResult]:
    """Read an accepted conversation once through the existing authenticated jobs API.

    Pending and terminal failures remain nonanswers. This operation cannot enqueue,
    refresh credentials, wait, retry, or follow response-supplied URLs.
    """
    if not isinstance(continuation, BackendChatContinuation) or read_chat_continuation({
        "ok": True, "status": "queued", "jobId": continuation.job_id,
        "jobReadToken": continuation.job_read_token,
    }) is None:
        return BackendResponse(ok=False, error=BackendRequestError(
            kind="validation", message="A valid accepted chat continuation is required.",
        ))
    response = client.request_job_result(
        continuation.job_id, job_read_token=continuation.job_read_token,
    )
    if not response.ok:
        error = response.error
        return BackendResponse(ok=False, error=BackendRequestError(
            kind=error.kind if error else "parse",
            message="The stored conversation answer could not be retrieved.",
            status_code=error.status_code if error else None,
        ))
    payload = response.value
    if isinstance(payload, Mapping) and payload.get("truncated") is True and "jobId" not in payload:
        # When even the metadata exceeds the public size limit, only this marker is left. It does not say
        # how the job ended, and reading it again cannot help.
        return BackendResponse(ok=False, error=BackendRequestError(
            kind="failed", message="The stored conversation result is too large to read.", reason="unreadable",
        ))
    if not isinstance(payload, Mapping) or payload.get("jobId") != continuation.job_id:
        return BackendResponse(ok=False, error=BackendRequestError(
            kind="parse", message="The job result did not match this conversation request.",
        ))
    status = payload.get("status")
    if status != "completed":
        job_status = payload.get("jobStatus")
        failure = payload.get("error") if isinstance(payload.get("error"), Mapping) else {}
        reason = None
        if status == "pending":
            kind, message = "pending", "The original conversation job is still pending."
        elif status == "expired":
            kind, message = "expired", "The original conversation job has expired."
        elif status == "failed" and job_status == "cancelled":
            kind, message = "cancelled", "The original conversation job was cancelled."
        elif status == "failed":
            kind, message = "failed", "The original conversation job failed."
            reason = undelivered_answer_reason(failure.get("message"))
            if failure.get("code") == "JOB_RESULT_UNAVAILABLE":
                message = "The completed job has no retained output. The original answer is unavailable."
                reason = "missing"
        elif status == "not_found":
            kind, message = "unavailable", "The original conversation job is unavailable or inaccessible."
        else:
            kind, message = "parse", "The conversation job returned an unsupported result state."
        return BackendResponse(ok=False, error=BackendRequestError(
            kind=kind, message=message, reason=reason,
            continuation=BackendChatContinuation(
                continuation.job_id, continuation.job_read_token, _job_expiry(payload),
            ) if kind == "pending" else None,
        ))

    if not _is_completed_job(payload) or payload.get("error") or "result" not in payload:
        return BackendResponse(ok=False, error=BackendRequestError(
            kind="parse", message="The conversation job returned an inconsistent completion state.",
        ))

    if _is_shortened_reply(payload):
        # The lookup keeps its completed status but carries only the start of its own JSON text.
        answer, reason = None, "oversized"
    else:
        answer, reason = _read_answer(client, payload["result"], core=Config.is_core_client(), stored=True)
    if answer is not None:
        return BackendResponse(ok=True, value=replace(answer, continuation_expires_at=_job_expiry(payload)))

    # The matching job is terminal. Polling its stored output cannot repair it.
    return BackendResponse(ok=False, error=BackendRequestError(
        kind="failed", message="The completed conversation job has no valid complete answer.", reason=reason,
    ))


def _is_completed_job(payload: Mapping[str, Any]) -> bool:
    """Require every state that a job reply reports to say that the job completed."""
    return all(payload.get(key, "completed") == "completed" for key in ("status", "jobStatus", "lifecycleStatus"))


def _is_shortened_reply(reply: Mapping[str, Any]) -> bool:
    """Detect a reply cut to the backend's public size limit, wherever it puts the marker."""
    return any(
        isinstance(record, Mapping) and record.get("truncated") is True
        for record in (reply, reply.get("_route"), reply.get("meta"))
    )


def _without_size_marker(reply: Mapping[str, Any]) -> dict[str, Any]:
    """Let a cut reply be checked like a whole one. A cut direct answer also loses `ok` and `_route`."""
    rest = {"ok": True, "_route": {}, **reply, "truncated": None}
    for name in ("_route", "meta"):
        if isinstance(rest.get(name), Mapping):
            rest[name] = {**rest[name], "truncated": None}
    return rest


def _is_reduced_answer(envelope: Mapping[str, Any]) -> bool:
    """Apply the documented contract: a fallback or timed-out result is degraded, not successful."""
    for record in (envelope, envelope.get("result")):
        if not isinstance(record, Mapping):
            continue
        audit = record.get("auditSafe")
        flags = audit.get("auditFlags") if isinstance(audit, Mapping) else None
        if (
            record.get("fallbackFlag") is True or record.get("timeoutKind") == "pipeline_timeout"
            or record.get("degradedModeReason")
            or isinstance(flags, list) and _TIMEOUT_AUDIT_FLAG in flags
        ):
            return True
    return False


def _unfinished_answer_reason(envelope: Any, *, core: bool) -> Optional[str]:
    """Say why a finished reply is not an answer, or None when it is one.

    Direct replies and stored job outputs follow the same rule. Only contract
    metadata is read, never the wording of an answer.
    """
    if not isinstance(envelope, Mapping) or envelope.get("ok") is not True:
        return "missing"
    if not isinstance(envelope.get("_route"), Mapping):
        return "missing"
    records = [envelope]
    metadata_fields = {
        "ok", "_route", "presentation", "tokens", "cost", "meta", "model", "activeModel",
        "status", "error", "incomplete", "truncated", "length_truncated", "lengthTruncated",
        "content_filtered", "contentFiltered", "finish_reason", "finishReason",
        "response_status", "responseStatus", "provider_metadata",
    }
    answer = envelope.get("result")
    for _ in range(8):
        if isinstance(answer, str):
            if not answer.strip():
                return "missing"
            break
        if not isinstance(answer, Mapping) or not answer:
            return "missing"
        records.append(answer)
        # Follow only canonical result wrappers with known execution metadata.
        # Other module fields remain structured answer content, including zero,
        # false and empty collections; do not recursively inspect arbitrary data.
        if "result" in answer and answer.keys() <= metadata_fields | {"result"}:
            nested = answer["result"]
            if nested is None:
                return "missing"
            if isinstance(nested, (Mapping, str)):
                answer = nested
                continue
        if answer.keys() <= metadata_fields:
            return "missing"
        break
    else:
        return "missing"
    # Inspect only contract metadata, within a fixed depth; never interpret
    # ordinary answer prose or arbitrary nested user data as completion state.
    for record in list(records):
        for key in ("meta", "provider_metadata"):
            if isinstance(record.get(key), Mapping):
                records.append(record[key])
    for record in records:
        if core:
            # Finished text that is still not an answer from Core. Other modes show it as they did before.
            model = record.get("activeModel")
            if isinstance(model, str) and _TIMEOUT_NOTICE_MODEL in model:
                return "timed_out"
            if model == _PLACEHOLDER_MODEL:
                return "placeholder"
            if record.get("handledBy") == _OPERATOR_HANDLER:
                return "diverted"
        if record.get("ok") is False or record.get("error"):
            return "missing"
        finish_reason = record.get("finish_reason", record.get("finishReason"))
        if finish_reason == "content_filter" or record.get("content_filtered") is True or record.get("contentFiltered") is True:
            return "withheld"
        status = record.get("status")
        if status in ("failed", "cancelled", "expired", "timeout"):
            return "missing"
        if (
            status in ("pending", "queued", "running", "incomplete")
            or finish_reason == "length"
            or any(record.get(key) is True for key in ("incomplete", "truncated", "length_truncated", "lengthTruncated"))
            or record.get("response_status", record.get("responseStatus")) == "incomplete"
        ):
            return "incomplete"
    return None


def request_job_status(
    client: "BackendApiClient",
    job_id: str,
    job_read_token: Optional[str] = None,
) -> BackendResponse[dict[str, Any]]:
    """
    Purpose: Fetch async GPT job status through the canonical jobs API.
    Inputs/Outputs: required job_id and job-read capability; returns raw job-status JSON from `GET /jobs/:id`.
    Edge cases: blank ids or invalid capabilities fail locally so status polling never degrades into a prompt query.
    """
    normalized_job_id = job_id.strip()
    if not normalized_job_id:
        return BackendResponse(
            ok=False,
            error=BackendRequestError(
                kind="validation",
                message="job_id is required for job status",
            ),
        )

    response = _request_job_read_json(
        client,
        f"/jobs/{quote(normalized_job_id, safe='')}",
        job_read_token,
    )
    if not response.ok or not response.value:
        return BackendResponse(ok=False, error=response.error)

    return BackendResponse(ok=True, value=response.value)
