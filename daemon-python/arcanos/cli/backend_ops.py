"""
Backend I/O operations for the ARCANOS CLI.
"""

from __future__ import annotations

import base64
import json
import re
import sqlite3
import time
import uuid
from dataclasses import dataclass
from typing import Any, Callable, Mapping, Optional, TYPE_CHECKING

from rich.segment import Segment, Segments

from .audit import record as audit_record
from .trust_state import TrustState

from ..backend_client import BackendRequestError, BackendResponse
from ..cli_config import (
    DEFAULT_CAMERA_VISION_PROMPT,
    DEFAULT_QUEUED_ACTIONS_COUNT,
    DEFAULT_SCREEN_VISION_PROMPT,
    SINGLE_ACTION_COUNT,
    ZERO_COST_USD,
    ZERO_TOKENS_USED,
)
from ..config import Config
from ..conversation_routing import build_conversation_messages
from ..credential_bootstrap import CredentialBootstrapError, bootstrap_credentials
from ..error_handler import logger as error_logger
from ..cli_midlayer import translate
from .context import ConversationResult
from .conversation_failures import describe_failure, report_failure, safe_job_reference, safe_reference
from . import state
from arcanos.debug import log_audit_event

if TYPE_CHECKING:
    from .cli import ArcanosCLI


def _translate_backend_error_text(text: str) -> tuple[str, bool]:
    """Inspect decoded JSON fields before displaying an untrusted error body.

    Keep safe JSON verbatim. Withhold bodies with private or additionally
    filtered fields rather than displaying their original escaped payloads.
    """
    def starts_json_container(value: str) -> bool:
        # Plain bracketed warning labels are prose; malformed JSON bodies fail closed.
        return value.lstrip().startswith("{") or bool(
            re.match(r'^\s*\[\s*(?:["{\[\]\d-]|true\b|false\b|null\b|$)', value)
        )

    safe_text, show = translate("", text, source="backend")
    if not show:
        return "", False
    try:
        parsed = json.loads(safe_text)
    except (ValueError, RecursionError):
        return ("", False) if starts_json_container(safe_text) else (safe_text, True)

    pending = [(parsed, True)]
    while pending:
        field, document = pending.pop()
        if document:
            # Decoded keys and their values must retain their assignment context.
            try:
                canonical = json.dumps(field, ensure_ascii=False)
            except RecursionError:
                return "", False
            filtered, allowed = translate("", canonical, source="backend")
            if not allowed or filtered != canonical:
                return "", False
        if isinstance(field, dict):
            for key in field:
                if not translate("", f"{key}:", source="backend")[1]:
                    return "", False
            pending.extend((value, False) for value in field.values())
        elif isinstance(field, list):
            pending.extend((value, False) for value in field)
        elif isinstance(field, str) and field.strip():
            filtered, allowed = translate("", field, source="backend")
            if not allowed or filtered != field:
                return "", False
            # Nested encoded error bodies must not hide disclosure labels.
            if field.lstrip().startswith(("{", "[", '"')):
                try:
                    pending.append((json.loads(field), True))
                except ValueError:
                    if starts_json_container(field):
                        return "", False
                except RecursionError:
                    return "", False
    return safe_text, True


def report_backend_error(
    cli: "ArcanosCLI",
    action_label: str,
    error: Optional[BackendRequestError],
) -> None:
    """
    Purpose: Print a user-friendly backend error summary.
    Inputs/Outputs: action label and optional BackendRequestError; prints status to console.
    Edge cases: Falls back to generic message when no structured error is available.
    """
    if not error:
        # //audit assumption: error details may be missing; risk: silent failure; invariant: generic message shown; strategy: print fallback.
        cli.console.print(f"[red]Backend {action_label} failed.[/red]")
        return

    status_info = f" [{error.status_code}]" if error.status_code else ""
    safe_message, show_message = _translate_backend_error_text(error.message)
    safe_details, show_details = _translate_backend_error_text(error.details or "")
    message = f"Backend {action_label} failed{status_info}"
    if show_message:
        message += f": {safe_message}"
    if show_details:
        message += f" ({safe_details})"
    if not show_message or (error.details and not show_details):
        message += "; internal diagnostic details were withheld."
    cli.console.print(Segments([Segment(message)]), style="red", soft_wrap=True)

    # //audit assumption: network and timeout errors are operator-actionable; risk: unresolved connectivity issue; invariant: remediation hint shown; strategy: print endpoint guidance.
    if error.kind == "network" or error.kind == "timeout":
        cli.console.print("[yellow]Check BACKEND_URL and ensure the backend server is running and reachable.[/yellow]")


def refresh_backend_credentials(cli: "ArcanosCLI") -> bool:
    """
    Purpose: Re-authenticate backend credentials after auth failures.
    Inputs/Outputs: CLI instance; returns True when refresh succeeds.
    Edge cases: Prints explicit failure reason and returns False on bootstrap errors.
    """
    try:
        bootstrap_credentials()
        return True
    except CredentialBootstrapError as exc:
        # //audit assumption: credential refresh can fail; risk: backend blocked; invariant: error surfaced; strategy: print explicit auth failure.
        cli.console.print(f"[red]Backend login failed: {exc}[/red]")
        return False


def request_with_auth_retry(
    cli: "ArcanosCLI",
    request_func: Callable[[], BackendResponse[Any]],
    action_label: str,
    report_errors: bool = True,
) -> BackendResponse[Any]:
    """
    Purpose: Execute a backend request with one auth-refresh retry.
    Inputs/Outputs: request function, action label, and report flag; returns BackendResponse.
    Edge cases: Confirmation responses are returned without retries beyond auth refresh.
    """
    response = request_func()
    if response.ok:
        # //audit assumption: successful response requires no additional handling; risk: none; invariant: return response unchanged; strategy: short-circuit.
        return response

    if response.error and response.error.kind == "auth":
        # //audit assumption: auth errors are recoverable via credential bootstrap; risk: stale token; invariant: one refresh retry attempted; strategy: refresh and retry once.
        if refresh_backend_credentials(cli):
            response = request_func()

    if response.error and response.error.kind == "confirmation":
        # //audit assumption: confirmation path needs caller mediation; risk: auto-execution; invariant: no implicit fallback; strategy: return as-is.
        return response

    if not response.ok and report_errors:
        # //audit assumption: unresolved backend failure should be surfaced to operator; risk: hidden failure; invariant: user-visible error; strategy: report.
        report_backend_error(cli, action_label, response.error)

    return response


def build_backend_metadata(cli: "ArcanosCLI") -> dict[str, Any]:
    """
    Purpose: Build shared metadata for backend requests and update events.
    Inputs/Outputs: CLI instance; returns metadata dictionary.
    Edge cases: Repo indexing failures are non-fatal (best-effort).
    """
    meta: dict[str, Any] = {
        "source": "daemon",
        "client": cli.client_id,
        "instanceId": cli.instance_id,
    }

    # The index lists local paths and serves the coding loop, so a Core conversation never sends it.
    if Config.REPO_INDEX_ENABLED and not Config.is_core_client():
        try:
            from ..agentic.repo_indexer import build_repo_index, to_context_payload
            meta["repoIndex"] = to_context_payload(build_repo_index())
        except Exception as exc:
            meta["repoIndexError"] = str(exc)

    return meta


def request_backend_system_state_payload(cli: "ArcanosCLI") -> Optional[dict[str, Any]]:
    """
    Purpose: Fetch backend-owned system state via authenticated GET /system-state.
    Inputs/Outputs: CLI instance; returns parsed state payload or None.
    Edge cases: Returns None when backend is not configured or request fails.
    """
    if not cli.backend_client:
        # //audit assumption: backend client may be missing; risk: attempted state call without backend; invariant: no request attempted; strategy: return None.
        return None

    metadata = {
        "source": "daemon",
        "client": cli.client_id,
        "instanceId": cli.instance_id,
    }
    response = request_with_auth_retry(
        cli,
        lambda: cli.backend_client.request_system_state(metadata=metadata),
        "system state",
    )

    if not response.ok or not response.value:
        # //audit assumption: failed state calls should not hydrate local session; risk: stale/partial state; invariant: None on failure; strategy: return None.
        return None

    return response.value


def refresh_registry_cache(cli: "ArcanosCLI") -> None:
    """
    Purpose: Fetch backend registry and refresh local cache state.
    Inputs/Outputs: CLI instance; mutates registry cache and timestamp on success.
    Edge cases: Leaves existing cache unchanged on backend failures.
    """
    if not cli.backend_client:
        # //audit assumption: backend client required for registry fetch; risk: null dereference; invariant: no request without client; strategy: return early.
        state.recompute_trust_state(cli)
        return

    response = cli.backend_client.request_registry()
    if response.ok and response.value:
        # //audit assumption: registry payload valid on ok response; risk: stale model registry; invariant: cache refreshed with timestamp; strategy: update state cache.
        state.apply_registry_cache(cli, response.value)
        state.recompute_trust_state(cli)
        return

    state.recompute_trust_state(cli)
    if Config.is_core_client() and not cli._registry_cache:
        # Daemon actions are optional in the Core client. Their registry says nothing about conversation.
        if Config.DAEMON_ACCESS_TOKEN and not cli._registry_cache_warning_logged:
            cli.console.print(
                "Daemon registry unavailable, so actions that need confirmation stay blocked. Core still answers.",
                style="yellow", markup=False,
            )
            cli._registry_cache_warning_logged = True
        return
    if not cli._registry_cache and not cli._registry_cache_warning_logged:
        # //audit assumption: first registry failure should be visible; risk: silent downgrade to fallback prompt; invariant: warn once; strategy: one-time console warning.
        cli.console.print("[yellow]Backend registry unavailable; using built-in backend prompt.[/yellow]")
        cli._registry_cache_warning_logged = True


def refresh_registry_cache_if_stale(cli: "ArcanosCLI") -> None:
    """
    Purpose: Refresh stale registry evidence and rebuild the prompt with the result.
    Inputs/Outputs: CLI instance; may mutate prompt and trust state.
    Edge cases: Fresh evidence avoids a fetch; failed refreshes use the fallback prompt.
    """
    if not cli.backend_client:
        # //audit assumption: backend client required; risk: unnecessary branch work; invariant: no refresh without backend; strategy: return.
        return
    if state.registry_cache_is_valid(cli):
        # //audit assumption: fresh cache needs no refetch; risk: excess network load; invariant: no redundant fetch; strategy: return.
        return

    refresh_registry_cache(cli)
    # Refresh failure must also remove any earlier fresh-registry assertion.
    cli.system_prompt = state.build_system_prompt(cli)


def confirm_pending_actions(cli: "ArcanosCLI", confirmation_token: str) -> Optional[ConversationResult]:
    """
    Purpose: Confirm pending daemon actions with the backend.
    Inputs/Outputs: confirmation token string; returns ConversationResult or None.
    Edge cases: Rechecks cached trust before each submission, without refreshing registry authority.
    """
    def request_confirmation() -> BackendResponse[Any]:
        """Require current FULL trust immediately before each confirmation request."""
        state.recompute_trust_state(cli)
        if cli._trust_state != TrustState.FULL or not cli.backend_client:
            state.set_trust_state(cli, TrustState.UNSAFE)
            audit_record(
                "governance_denial", command="backend_confirm",
                reason="confirmation requires FULL trust; registry stale",
                trust=cli._trust_state.name,
            )
            return BackendResponse(
                ok=False,
                error=BackendRequestError(kind="governance", message="Confirmation requires fresh FULL trust."),
            )
        return cli.backend_client.request_confirm_daemon_actions(confirmation_token, cli.instance_id)

    response = request_with_auth_retry(
        cli,
        request_confirmation,
        "confirm actions",
    )
    if not response.ok or not response.value:
        # //audit assumption: confirmation failure should not queue actions; risk: accidental execution; invariant: stop on failure; strategy: return None.
        return None

    queued_value = response.value.get("queued")
    queued_count = DEFAULT_QUEUED_ACTIONS_COUNT
    if isinstance(queued_value, int):
        # //audit assumption: queued count may be provided as int; risk: malformed types; invariant: int count used when valid; strategy: type-guard.
        queued_count = queued_value

    if queued_count == SINGLE_ACTION_COUNT:
        plural = "action"
    else:
        plural = "actions"

    response_text = f"Queued {queued_count} {plural}."
    return ConversationResult(
        response_text=response_text,
        tokens_used=ZERO_TOKENS_USED,
        cost_usd=ZERO_COST_USD,
        model=Config.BACKEND_CHAT_MODEL or "backend",
        source="backend",
    )


_ERROR_CODE_RE = re.compile(r'"code"\s*:\s*"([^"]+)"', re.IGNORECASE)
_JOB_ROUTE_LOOKUP_RE = re.compile(
    r"/jobs/(?P<job_id>[^/\s?#]+)(?:/(?P<route_kind>result))?",
    re.IGNORECASE,
)
_JOB_TEXT_ID_RE = re.compile(
    r"\bjob(?:\s+id)?\s*(?::|#|=|\bis\b)?\s*(?P<job_id>[A-Za-z0-9][A-Za-z0-9._:-]{2,})\b",
    re.IGNORECASE,
)
_JOB_LOOKUP_VERB_RE = re.compile(
    r"\b(check|fetch|get|inspect|lookup|poll|pull|read|retrieve|show)\b",
    re.IGNORECASE,
)
_JOB_RESULT_CUE_RE = re.compile(
    r"\b(answer|completion|output|response|result)\b",
    re.IGNORECASE,
)
_JOB_STATUS_CUE_RE = re.compile(
    r"\b(poll|progress|state|status)\b",
    re.IGNORECASE,
)
_JOB_CUE_RE = re.compile(r"\bjobs?\b|/jobs/", re.IGNORECASE)
_RESERVED_JOB_ID_TOKENS = {
    "a",
    "an",
    "answer",
    "for",
    "it",
    "job",
    "jobs",
    "of",
    "output",
    "please",
    "poll",
    "progress",
    "response",
    "result",
    "state",
    "status",
    "that",
    "the",
    "this",
    "to",
}

_DOMAIN_TO_GPT_ID: dict[str, str] = {
    "gaming": "arcanos-gaming",
    "arcanos:gaming": "arcanos-gaming",
    "tutor": "arcanos-tutor",
    "arcanos:tutor": "arcanos-tutor",
    "sim": "arcanos-sim",
    "arcanos:sim": "arcanos-sim",
    "backstage": "backstage-booker",
    "backstage-booker": "backstage-booker",
    "backstage:booker": "backstage-booker",
    "hrc": "hrc",
}


@dataclass(frozen=True)
class BackendJobLookupIntent:
    """
    Purpose: Carry a deterministic backend jobs lookup inferred from user text.
    Inputs/Outputs: lookup kind, optional job id, and source hint.
    Edge cases: missing job ids are preserved so callers can fail clearly instead of falling back to chat.
    """

    kind: str
    job_id: Optional[str]
    source: str


def _extract_backend_error_code(error: Optional[BackendRequestError]) -> Optional[str]:
    """
    Purpose: Extract machine-readable backend error code from structured error details.
    Inputs/Outputs: BackendRequestError (optional) -> error code string or None.
    Edge cases: Gracefully handles non-JSON details by using regex fallback.
    """
    if error is None or not error.details:
        return None

    raw_details = error.details.strip()
    if not raw_details:
        return None

    parsed_details: Any = None
    try:
        parsed_details = json.loads(raw_details)
    except ValueError:
        # //audit assumption: backend may wrap JSON with surrounding text; risk: parser failure hides code; invariant: best-effort extraction still occurs; handling strategy: parse JSON substring when present.
        start_index = raw_details.find("{")
        end_index = raw_details.rfind("}")
        if start_index != -1 and end_index > start_index:
            candidate_json = raw_details[start_index : end_index + 1]
            try:
                parsed_details = json.loads(candidate_json)
            except ValueError:
                parsed_details = None

    if isinstance(parsed_details, dict):
        # //audit assumption: backend code may appear at top-level or nested under error object; risk: missing code field; invariant: check both locations before fallback; handling strategy: layered key lookup.
        top_level_code = parsed_details.get("code")
        if isinstance(top_level_code, str) and top_level_code.strip():
            return top_level_code.strip()
        nested_error = parsed_details.get("error")
        if isinstance(nested_error, dict):
            nested_code = nested_error.get("code")
            if isinstance(nested_code, str) and nested_code.strip():
                return nested_code.strip()

    regex_match = _ERROR_CODE_RE.search(raw_details)
    if regex_match:
        return regex_match.group(1).strip()

    return None


def _build_payload_mode_label(*, route: str, domain: Optional[str], includes_metadata: bool) -> str:
    """
    Purpose: Build canonical payload mode label for backend telemetry dimensions.
    Inputs/Outputs: route/domain/metadata flags -> normalized payload mode string.
    Edge cases: Empty domain is normalized to no_domain label.
    """
    domain_label = "domain" if bool(domain) else "no_domain"
    metadata_label = "metadata" if includes_metadata else "minimal"
    return f"{route}:{domain_label}:{metadata_label}"


def _resolve_backend_gpt_id(domain: Optional[str]) -> Optional[str]:
    """
    Purpose: Resolve a module-specific backend GPT identity from a detected domain.
    Inputs/Outputs: optional domain label; returns explicit gpt id or None for daemon default routing.
    Edge cases: unknown/blank domains fall back to None so the configured daemon GPT route is used.
    """
    normalized_domain = (domain or "").strip().lower()
    if not normalized_domain:
        return None
    return _DOMAIN_TO_GPT_ID.get(normalized_domain)


def _resolve_backend_job_lookup_kind(message: str, route_kind: Optional[str] = None) -> str:
    """
    Purpose: Resolve whether a job lookup targets status or result.
    Inputs/Outputs: raw message and optional route suffix; returns `status` or `result`.
    Edge cases: explicit `/result` route suffix wins over textual cues.
    """
    if route_kind and route_kind.strip().lower() == "result":
        return "result"

    if _JOB_RESULT_CUE_RE.search(message):
        return "result"

    return "status"


def _normalize_backend_job_lookup_id(raw_job_id: Optional[str]) -> Optional[str]:
    """
    Purpose: Normalize and validate a job identifier extracted from natural language.
    Inputs/Outputs: raw candidate string; returns a usable job id or None.
    Edge cases: reserved cue words are rejected so `job status` is not misread as a real id.
    """
    if not raw_job_id:
        return None

    normalized_job_id = raw_job_id.strip().rstrip(".,:;)]}>\"'")
    if not normalized_job_id:
        return None

    if normalized_job_id.lower() in _RESERVED_JOB_ID_TOKENS:
        return None

    return normalized_job_id


def _parse_backend_job_lookup_intent(message: str) -> Optional[BackendJobLookupIntent]:
    """
    Purpose: Detect explicit job status/result retrieval requests inside CLI conversation text.
    Inputs/Outputs: raw user message; returns lookup intent when the message is clearly a jobs API request.
    Edge cases: general discussion about jobs returns None so regular chat routing remains unchanged.
    """
    normalized_message = message.strip()
    if not normalized_message:
        return None

    route_match = _JOB_ROUTE_LOOKUP_RE.search(normalized_message)
    if route_match:
        return BackendJobLookupIntent(
            kind=_resolve_backend_job_lookup_kind(
                normalized_message,
                route_kind=route_match.group("route_kind"),
            ),
            job_id=_normalize_backend_job_lookup_id(route_match.group("job_id")),
            source="jobs_route",
        )

    has_job_cue = _JOB_CUE_RE.search(normalized_message) is not None
    has_lookup_verb = _JOB_LOOKUP_VERB_RE.search(normalized_message) is not None
    has_result_cue = _JOB_RESULT_CUE_RE.search(normalized_message) is not None
    has_status_cue = _JOB_STATUS_CUE_RE.search(normalized_message) is not None
    explicit_lookup_request = has_job_cue and (has_lookup_verb or normalized_message.lower().startswith("job ")) and (has_result_cue or has_status_cue)

    if not explicit_lookup_request:
        return None

    text_match = _JOB_TEXT_ID_RE.search(normalized_message)
    return BackendJobLookupIntent(
        kind="result" if has_result_cue else "status",
        job_id=_normalize_backend_job_lookup_id(text_match.group("job_id") if text_match else None),
        source="natural_language",
    )


def _serialize_backend_job_lookup_payload(payload: Mapping[str, Any]) -> str:
    """
    Purpose: Serialize job lookup output as deterministic JSON for CLI display.
    Inputs/Outputs: payload mapping; returns ASCII-safe stable JSON string.
    Edge cases: sort_keys keeps repeated responses diff-friendly for operators and tests.
    """
    return json.dumps(dict(payload), ensure_ascii=True, sort_keys=True)


def _build_backend_job_lookup_result(
    *,
    kind: str,
    job_id: Optional[str],
    ok: bool,
    payload: Mapping[str, Any],
) -> ConversationResult:
    """
    Purpose: Build a stable ConversationResult for job status/result retrieval.
    Inputs/Outputs: lookup kind, job id, success flag, payload mapping; returns ConversationResult.
    Edge cases: missing job ids are serialized as null so callers can surface validation failures without fallback.
    """
    lookup_type = "job_result" if kind == "result" else "job_status"
    return ConversationResult(
        response_text=_serialize_backend_job_lookup_payload(
            {
                "data": dict(payload),
                "jobId": job_id,
                "lookupType": lookup_type,
                "ok": ok,
            }
        ),
        tokens_used=ZERO_TOKENS_USED,
        cost_usd=ZERO_COST_USD,
        model="backend-jobs",
        source="backend",
    )


def _extract_backend_request_error_details(error: BackendRequestError) -> Any:
    """
    Purpose: Parse structured backend error details when available.
    Inputs/Outputs: BackendRequestError; returns parsed details object or raw string/None.
    Edge cases: non-JSON details remain strings so the operator still sees backend context.
    """
    raw_details = (error.details or "").strip()
    if not raw_details:
        return None

    try:
        return json.loads(raw_details)
    except ValueError:
        return raw_details


def _build_backend_job_lookup_error_payload(
    *,
    kind: str,
    job_id: Optional[str],
    code: str,
    message: str,
    backend_error: Optional[BackendRequestError] = None,
) -> ConversationResult:
    """
    Purpose: Build a stable job lookup error payload that prevents fallback to chat generation.
    Inputs/Outputs: lookup kind, optional job id, error code/message, optional backend error; returns ConversationResult.
    Edge cases: backend 404s are normalized to `JOB_NOT_FOUND` while preserving backend diagnostics under `details`.
    """
    error_payload: dict[str, Any] = {
        "code": code,
        "message": message,
    }
    if backend_error is not None:
        error_payload["backend"] = {
            "details": _extract_backend_request_error_details(backend_error),
            "kind": backend_error.kind,
            "statusCode": backend_error.status_code,
        }

    return _build_backend_job_lookup_result(
        kind=kind,
        job_id=job_id,
        ok=False,
        payload={"error": error_payload},
    )


def _perform_backend_job_lookup(
    cli: "ArcanosCLI",
    intent: BackendJobLookupIntent,
) -> ConversationResult:
    """
    Purpose: Execute an explicit jobs API lookup without falling back to prompt-driven GPT routing.
    Inputs/Outputs: CLI instance plus parsed lookup intent; returns deterministic ConversationResult.
    Edge cases: missing ids fail locally and backend 404s are surfaced as stable error payloads.
    """
    if not intent.job_id:
        return _build_backend_job_lookup_error_payload(
            kind=intent.kind,
            job_id=None,
            code="JOB_ID_REQUIRED",
            message="Job retrieval requests must include a concrete job ID.",
        )

    action_label = "job result" if intent.kind == "result" else "job status"
    request_func: Callable[[], BackendResponse[dict[str, Any]]]
    if intent.kind == "result":
        request_func = lambda: cli.backend_client.request_job_result(
            intent.job_id,
            job_read_token=Config.ARCANOS_JOB_READ_TOKEN,
        )
    else:
        request_func = lambda: cli.backend_client.request_job_status(
            intent.job_id,
            job_read_token=Config.ARCANOS_JOB_READ_TOKEN,
        )

    response = request_with_auth_retry(
        cli,
        request_func,
        action_label,
        report_errors=False,
    )
    if response.ok and response.value is not None:
        return _build_backend_job_lookup_result(
            kind=intent.kind,
            job_id=intent.job_id,
            ok=True,
            payload=response.value,
        )

    error = response.error
    if error is not None and error.status_code == 404:
        return _build_backend_job_lookup_error_payload(
            kind=intent.kind,
            job_id=intent.job_id,
            code="JOB_NOT_FOUND",
            message="Async GPT job was not found.",
            backend_error=error,
        )

    return _build_backend_job_lookup_error_payload(
        kind=intent.kind,
        job_id=intent.job_id,
        code="BACKEND_JOB_LOOKUP_FAILED",
        message=f"Backend {action_label} request failed.",
        backend_error=error,
    )


def _emit_backend_failure_telemetry(
    cli: "ArcanosCLI",
    *,
    attempt_id: str,
    user_message: str,
    primary_payload_mode: str,
    retry_payload_mode: Optional[str],
    retry_outcome: str,
    primary_error: Optional[BackendRequestError],
    final_error: Optional[BackendRequestError],
) -> None:
    """
    Purpose: Emit structured backend failure telemetry for regression isolation.
    Inputs/Outputs: failure context fields; writes one structured telemetry event.
    Edge cases: Handles missing primary/final errors without raising.
    """
    primary_error_code = safe_reference(_extract_backend_error_code(primary_error))
    final_error_code = safe_reference(_extract_backend_error_code(final_error))

    # //audit assumption: telemetry must remain stable and queryable across releases; risk: schema drift breaks dashboards; invariant: explicit schema version and fixed field names; handling strategy: emit versioned structured envelope.
    log_audit_event(
        "backend_chat_failure_telemetry",
        source="cli.backend_ops",
        telemetry_schema_version=1,
        attempt_id=attempt_id,
        instance_id=cli.instance_id,
        message_length=len(user_message),
        primary_payload_mode=primary_payload_mode,
        retry_payload_mode=retry_payload_mode,
        retry_outcome=retry_outcome,
        primary_error_kind=getattr(primary_error, "kind", None),
        primary_error_status_code=getattr(primary_error, "status_code", None),
        primary_error_code=primary_error_code,
        primary_error_message=getattr(primary_error, "message", None),
        final_error_kind=getattr(final_error, "kind", None),
        final_error_status_code=getattr(final_error, "status_code", None),
        final_error_code=final_error_code,
        final_error_message=getattr(final_error, "message", None),
    )


def perform_backend_conversation(
    cli: "ArcanosCLI",
    message: str,
    domain: Optional[str] = None,
    from_debug: bool = False,
    *,
    outcome: Optional[dict[str, Any]] = None,
    quota_reservation_id: Optional[str] = None,
    needs_inline_answer: bool = False,
) -> Optional[ConversationResult]:
    """Reserve bounded continuation capacity before accepting more backend work."""
    if not Config.is_core_client() and _parse_backend_job_lookup_intent(message) is not None:
        return _perform_backend_conversation(cli, message, domain, from_debug, outcome=outcome,
                                             quota_reservation_id=quota_reservation_id)
    reserve = getattr(cli, "_reserve_backend_conversation", None)
    if reserve is not None and not reserve():
        if outcome is not None:
            outcome["capacity_denied"] = True
        cli.console.print("Pending conversation limit reached. Use /resume <jobId> before submitting more questions.", markup=False)
        return None
    try:
        return _perform_backend_conversation(cli, message, domain, from_debug, outcome=outcome,
                                             quota_reservation_id=quota_reservation_id,
                                             needs_inline_answer=needs_inline_answer)
    finally:
        if reserve is not None:
            cli._release_backend_conversation()


def _answered_turns(cli: "ArcanosCLI", limit: int) -> list[Mapping[str, Any]]:
    """Read the earlier turns that a Core question carries."""
    try:
        turns = cli.memory.get_recent_conversations(limit=limit)
    except sqlite3.Error:
        # A busy or damaged database holds recovered answers only. It must not stop the conversation.
        turns = cli.memory.data["conversations"][-limit:]
        cli.console.print("The history database cannot be read, so this question is sent without recovered answers.", markup=False)
    # A question whose answer was withheld would look unanswered, and Core could answer it again.
    return [turn for turn in turns if (turn.get("ai") or "").strip()]


def _report_core_failure(
    cli: "ArcanosCLI",
    error: Optional[BackendRequestError],
    outcome: Optional[dict[str, Any]],
) -> None:
    """Report one truthful state for a Core question and hand it to the caller's audit record."""
    failure = describe_failure(error)
    report_failure(cli, failure)
    if outcome is not None:
        outcome["failure"] = failure
        if failure.state == "invalid_configuration" and failure.status_code is None:
            # Nothing left this computer, so the local admission is returned.
            outcome["generation_started"] = False


def _perform_backend_conversation(
    cli: "ArcanosCLI",
    message: str,
    domain: Optional[str] = None,
    from_debug: bool = False,
    *,
    outcome: Optional[dict[str, Any]] = None,
    quota_reservation_id: Optional[str] = None,
    needs_inline_answer: bool = False,
) -> Optional[ConversationResult]:
    """
    Purpose: Execute backend conversation with optional domain routing.
    Inputs/Outputs: message and optional per-call outcome; returns ConversationResult or None.
    Edge cases: Handles confirmation gates and marks pending responses without completing a conversation.
    A caller that needs the answer inline cannot use one that recovery delivers to the console later.
    """
    # In the Core client typed text is always conversation. Only slash commands select anything else.
    core_client = Config.is_core_client()
    if outcome is not None:
        outcome.pop("pending", None)
        outcome.pop("confirmation_handled", None)
        outcome.pop("failure", None)
    if not cli.backend_client:
        if core_client:
            _report_core_failure(cli, BackendRequestError(kind="configuration", message=""), outcome)
            return None
        # //audit assumption: backend client optional; risk: missing backend path; invariant: explicit warning; strategy: print and return None.
        cli.console.print("[yellow]Backend is not configured.[/yellow]")
        return None

    cli._last_confirmation_handled = False
    job_lookup_intent = None if core_client else _parse_backend_job_lookup_intent(message)
    if job_lookup_intent is not None:
        return _perform_backend_job_lookup(cli, job_lookup_intent)

    try:
        refresh_registry_cache_if_stale(cli)
    except KeyboardInterrupt:
        if not core_client:
            raise
        _report_core_failure(cli, BackendRequestError(kind="interrupted", message="", reason="not_sent"), outcome)
        return None

    # //audit assumption: history limit must not be negative; risk: invalid slice behavior; invariant: non-negative history count; strategy: clamp to zero.
    history_limit = max(0, Config.BACKEND_HISTORY_LIMIT)
    if core_client:
        history = _answered_turns(cli, history_limit) if history_limit else []
    else:
        history = cli.memory.get_recent_conversations(limit=history_limit) if history_limit else []
    messages = build_conversation_messages(
        # Core owns its identity, policy and module choice. It receives the conversation only.
        system_prompt=None if core_client else cli.system_prompt,
        conversation_history=history,
        user_message=message,
        max_history=history_limit,
    )

    metadata = build_backend_metadata(cli)
    request_client = cli.backend_client
    request_instance_id = cli.instance_id
    request_session_id = getattr(getattr(cli, "session", None), "session_id", None)
    backend_gpt_id = _resolve_backend_gpt_id(domain)
    telemetry_attempt_id = str(uuid.uuid4())
    primary_error: Optional[BackendRequestError] = None
    retry_payload_mode: Optional[str] = None
    retry_outcome = "not_attempted"

    if outcome is not None:
        outcome["generation_started"] = True
    if core_client:
        primary_payload_mode = _build_payload_mode_label(
            route="core_conversation", domain=None, includes_metadata=True,
        )
        # One question is one generation request. A rejected credential is reported, never replayed.
        response = request_client.request_core_conversation(
            messages, metadata,
            job_backed=getattr(cli, "_conversation_recovery", None) is not None and not needs_inline_answer,
            inline=needs_inline_answer,
        )
    elif domain:
        primary_payload_mode = _build_payload_mode_label(
            route="ask",
            domain=domain,
            includes_metadata=True,
        )
        response = request_with_auth_retry(
            cli,
            lambda: request_client.request_ask_with_domain(
                message=message,
                domain=domain,
                metadata=metadata,
                gpt_id=backend_gpt_id,
            ),
            "chat",
            report_errors=False,
        )
    else:
        primary_payload_mode = _build_payload_mode_label(
            route="chat_completion",
            domain=domain,
            includes_metadata=True,
        )
        response = request_with_auth_retry(
            cli,
            lambda: request_client.request_chat_completion(
                messages=messages,
                temperature=Config.TEMPERATURE,
                model=Config.BACKEND_CHAT_MODEL or None,
                metadata=metadata,
                gpt_id=backend_gpt_id,
            ),
            "chat",
            report_errors=False,
        )

    if not response.ok or not response.value:
        primary_error = response.error

    error_details = (
        f"{getattr(response.error, 'message', '')} {getattr(response.error, 'details', '')}"
        if response and response.error
        else ""
    ).lower()
    should_retry_minimal_request = (
        not core_client
        and (not response.ok or not response.value)
        and "tools[0].name" in error_details
    )
    # //audit assumption: some backend deployments reject enriched metadata on tool-schema errors; risk: avoidable fallback to local even when backend is healthy; invariant: only one bounded retry is attempted and only for known schema failure signatures; handling strategy: retry with minimal ask payload and no metadata.
    if should_retry_minimal_request:
        retry_payload_mode = _build_payload_mode_label(
            route="ask",
            domain=domain,
            includes_metadata=False,
        )
        response = request_with_auth_retry(
            cli,
                lambda: request_client.request_ask_with_domain(
                    message=message,
                    domain=domain,
                    metadata=None,
                    gpt_id=backend_gpt_id,
                ),
                "chat (minimal payload fallback)",
                report_errors=False,
            )
        if response.ok and response.value:
            retry_outcome = "recovered_on_retry"
        else:
            retry_outcome = "retry_failed"

    if response.ok and response.value:
        if primary_error is not None:
            _emit_backend_failure_telemetry(
                cli,
                attempt_id=telemetry_attempt_id,
                user_message=message,
                primary_payload_mode=primary_payload_mode,
                retry_payload_mode=retry_payload_mode,
                retry_outcome=retry_outcome,
                primary_error=primary_error,
                final_error=None,
            )
        # //audit assumption: ok response includes typed value; risk: partial payload; invariant: mapped ConversationResult on success; strategy: project payload fields.
        return ConversationResult(
            response_text=response.value.response_text,
            tokens_used=response.value.tokens_used,
            cost_usd=response.value.cost_usd,
            model=response.value.model,
            source="backend",
            presentation=getattr(response.value, "presentation", None),
            incomplete=core_client and response.value.incomplete,
        )

    if response.error and response.error.kind == "pending":
        state.recompute_trust_state(cli)
        handle = response.error.continuation
        # A reflected credential cannot be offered for /resume, persisted, or used in a URL.
        if handle is not None and safe_job_reference(handle.job_id) is None:
            handle = None
        if outcome is not None:
            outcome["pending"] = True
            outcome["job_id"] = handle.job_id if handle else None
        cli.console.print("Backend request is pending; no completed answer is available.", markup=False)
        if handle is not None and cli._retain_backend_conversation(
            message, handle, request_client, request_instance_id, request_session_id,
            quota_reservation_id=quota_reservation_id,
        ):
            recovery = getattr(cli, "_conversation_recovery", None)
            if recovery is not None and recovery.contains(handle.job_id):
                cli.console.print("The original answer will appear automatically when ready. You can keep typing.", markup=False)
            else:
                cli.console.print(f"Use /resume {handle.job_id} to retrieve this answer once.", markup=False)
            if core_client:
                # Sending an unanswered question again as context could make Core answer it twice.
                cli.console.print("Until then, new questions are sent without this one.", markup=False)
                cli.console.print(f"Reference: job {handle.job_id}", style="dim", markup=False)
        else:
            cli.console.print("A valid continuation handle was not supplied; the answer cannot be retrieved safely.", markup=False)
        return None

    if response.error and response.error.kind == "confirmation":
        cli._last_confirmation_handled = True
        if outcome is not None:
            outcome["confirmation_handled"] = True
        # //audit assumption: backend confirmed reachability when confirmation is returned; risk: stale trust state; invariant: trust recomputed before gating; strategy: recompute.
        state.recompute_trust_state(cli)

        # Governance invariant: confirmation-required actions require FULL trust.
        if cli._trust_state != TrustState.FULL:
            state.set_trust_state(cli, TrustState.UNSAFE)
            audit_record(
                "governance_denial",
                command="backend_confirm",
                reason="confirmation requires FULL trust; registry stale",
                trust=cli._trust_state.name,
            )
            cli.console.print("[red]Action requires FULL trust for confirmation; registry stale.[/red]")
            return None

        from .confirmation import handle_confirmation_required

        if primary_error is not None:
            _emit_backend_failure_telemetry(
                cli,
                attempt_id=telemetry_attempt_id,
                user_message=message,
                primary_payload_mode=primary_payload_mode,
                retry_payload_mode=retry_payload_mode,
                retry_outcome="confirmation_after_failure",
                primary_error=primary_error,
                final_error=response.error,
            )
        return handle_confirmation_required(cli, response.error, from_debug=from_debug)

    if core_client:
        _report_core_failure(cli, response.error, outcome)
    elif response.error:
        report_backend_error(cli, "chat", response.error)

    if primary_error is not None or response.error is not None:
        _emit_backend_failure_telemetry(
            cli,
            attempt_id=telemetry_attempt_id,
            user_message=message,
            primary_payload_mode=primary_payload_mode,
            retry_payload_mode=retry_payload_mode,
            retry_outcome=retry_outcome,
            primary_error=primary_error or response.error,
            final_error=response.error,
        )

    # //audit assumption: backend failed without confirmation path; risk: no response; invariant: caller handles None; strategy: return None.
    return None


def encode_audio_base64(cli: "ArcanosCLI", audio_data: bytes | bytearray) -> Optional[str]:
    """
    Purpose: Extract and base64-encode audio bytes for backend transcription.
    Inputs/Outputs: raw audio bytes; returns base64 string or None.
    Edge cases: Returns None and prints an error when extraction fails.
    """
    try:
        audio_bytes = cli.audio.extract_audio_bytes(audio_data)
    except RuntimeError as exc:
        # //audit assumption: extraction may fail for malformed buffers; risk: invalid upload payload; invariant: explicit failure shown; strategy: print error and abort.
        cli.console.print(f"[red]Audio encoding failed: {exc}[/red]")
        return None

    return base64.b64encode(audio_bytes).decode("ascii")


def perform_backend_transcription(
    cli: "ArcanosCLI",
    audio_data: bytes | bytearray,
) -> Optional[str]:
    """
    Purpose: Request backend transcription for captured audio.
    Inputs/Outputs: audio bytes; returns transcription text or None.
    Edge cases: Returns None on backend unavailability or API failure.
    """
    if not cli.backend_client:
        cli.console.print("[yellow]Backend is not configured.[/yellow]")
        return None

    audio_base64 = encode_audio_base64(cli, audio_data)
    if not audio_base64:
        return None

    metadata = build_backend_metadata(cli)
    response = request_with_auth_retry(
        cli,
        lambda: cli.backend_client.request_transcription(
            audio_base64=audio_base64,
            filename="speech.wav",
            model=Config.BACKEND_TRANSCRIBE_MODEL or None,
            metadata=metadata,
        ),
        "transcription",
    )

    if not response.ok or not response.value:
        return None

    return response.value.text


def perform_backend_vision(cli: "ArcanosCLI", use_camera: bool) -> Optional[ConversationResult]:
    """
    Purpose: Send camera/screen vision requests to backend analysis endpoint.
    Inputs/Outputs: use_camera flag; returns ConversationResult or None.
    Edge cases: Returns None when capture fails or backend call fails.
    """
    if not cli.backend_client:
        cli.console.print("[yellow]Backend is not configured.[/yellow]")
        return None

    if use_camera:
        image_base64 = cli.vision.capture_camera(camera_index=0, save=True)
        default_prompt = DEFAULT_CAMERA_VISION_PROMPT
        mode_label = "camera"
    else:
        image_base64 = cli.vision.capture_screenshot(save=True)
        default_prompt = DEFAULT_SCREEN_VISION_PROMPT
        mode_label = "screen"

    if not image_base64:
        return None

    metadata = build_backend_metadata(cli)
    response = request_with_auth_retry(
        cli,
        lambda: cli.backend_client.request_vision_analysis(
            image_base64=image_base64,
            prompt=default_prompt,
            temperature=Config.TEMPERATURE,
            model=Config.BACKEND_VISION_MODEL or None,
            metadata=metadata,
            max_tokens=Config.MAX_TOKENS,
        ),
        f"vision ({mode_label})",
    )

    if not response.ok or not response.value:
        return None

    return ConversationResult(
        response_text=response.value.response_text,
        tokens_used=response.value.tokens_used,
        cost_usd=response.value.cost_usd,
        model=response.value.model,
        source="backend",
        presentation=getattr(response.value, "presentation", None),
    )


def send_backend_update(
    cli: "ArcanosCLI",
    update_type: str,
    data: Mapping[str, Any],
) -> None:
    """
    Purpose: Send usage/update telemetry events to backend when enabled.
    Inputs/Outputs: update type and payload data; returns None.
    Edge cases: No-op when backend updates are disabled or backend client is absent.
    """
    if not Config.BACKEND_SEND_UPDATES:
        # //audit assumption: operator may disable backend updates; risk: missing telemetry; invariant: no update when disabled; strategy: return.
        return
    if not cli.backend_client:
        # //audit assumption: backend client optional; risk: send attempt without client; invariant: safe no-op; strategy: return.
        return

    metadata = build_backend_metadata(cli)
    core_client = Config.is_core_client()
    try:
        response = request_with_auth_retry(
            cli,
            lambda: cli.backend_client.submit_update_event(
                update_type=update_type,
                data=data,
                metadata=metadata,
            ),
            "update",
            # Optional usage telemetry must not look like a failed answer. The transport audit keeps the failure.
            report_errors=not core_client,
        )
    except KeyboardInterrupt:
        if not core_client:
            raise
        return  # The answer is already on the screen, so giving up on telemetry must not close the console.
    if response.ok:
        return


def request_daemon_heartbeat(cli: "ArcanosCLI", uptime: float):
    """
    Purpose: Send daemon heartbeat payload to backend.
    Inputs/Outputs: uptime seconds; returns raw HTTP response object.
    Edge cases: Raises backend client exceptions exactly as underlying client does.
    """
    if not cli.backend_client:
        raise RuntimeError("Backend client is not configured")

    return cli.backend_client.make_raw_request(
        "POST",
        "/api/daemon/heartbeat",
        json={
            "clientId": cli.client_id,
            "instanceId": cli.instance_id,
            "version": Config.VERSION,
            "uptime": uptime,
            "routingMode": "http",
            "stats": {},
        },
    )


def request_daemon_commands(cli: "ArcanosCLI"):
    """
    Purpose: Poll backend daemon command queue.
    Inputs/Outputs: CLI instance; returns raw HTTP response.
    Edge cases: Raises backend client exceptions exactly as underlying client does.
    """
    if not cli.backend_client:
        raise RuntimeError("Backend client is not configured")

    return cli.backend_client.make_raw_request(
        "GET",
        f"/api/daemon/commands?instance_id={cli.instance_id}",
    )


def acknowledge_daemon_commands(cli: "ArcanosCLI", command_ids: list[str]):
    """
    Purpose: Acknowledge processed daemon commands to backend.
    Inputs/Outputs: list of command IDs; returns raw HTTP response.
    Edge cases: Raises backend client exceptions exactly as underlying client does.
    """
    if not cli.backend_client:
        raise RuntimeError("Backend client is not configured")

    return cli.backend_client.make_raw_request(
        "POST",
        "/api/daemon/commands/ack",
        json={
            "commandIds": command_ids,
            "instanceId": cli.instance_id,
        },
    )


__all__ = [
    "acknowledge_daemon_commands",
    "build_backend_metadata",
    "confirm_pending_actions",
    "encode_audio_base64",
    "perform_backend_conversation",
    "perform_backend_transcription",
    "perform_backend_vision",
    "refresh_backend_credentials",
    "refresh_registry_cache",
    "refresh_registry_cache_if_stale",
    "report_backend_error",
    "request_backend_system_state_payload",
    "request_daemon_commands",
    "request_daemon_heartbeat",
    "request_with_auth_retry",
    "send_backend_update",
]
