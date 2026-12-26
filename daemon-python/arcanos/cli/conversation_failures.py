"""Tell the user which failure happened when a Core conversation has no answer."""

from __future__ import annotations

import json
import re
from dataclasses import asdict, dataclass
from typing import Any, Mapping, Optional, TYPE_CHECKING
from uuid import UUID

from ..backend_client.chat import undelivered_answer_reason
from ..backend_client_models import BackendRequestError
from ..config import Config
from .context import ConversationResult
from .state import redact_status_text

if TYPE_CHECKING:
    from .cli import ArcanosCLI


@dataclass(frozen=True)
class ConversationFailure:
    """One user-visible state, with the identifiers an operator needs to trace it."""

    state: str
    title: str
    explanation: str
    guidance: str = ""
    status_code: Optional[int] = None
    code: Optional[str] = None
    request_id: Optional[str] = None
    job_id: Optional[str] = None
    outcome_unknown: bool = False  # The backend may have accepted the question, and can still answer it.

    @property
    def reference(self) -> str:
        """List only identifiers, never response text."""
        parts = [
            f"HTTP {self.status_code}" if self.status_code else "",
            self.code or "",
            f"request {self.request_id}" if self.request_id else "",
            f"job {self.job_id}" if self.job_id else "",
        ]
        return ", ".join(part for part in parts if part)


_IDENTIFIER = re.compile(r"[A-Za-z0-9][A-Za-z0-9._:-]{0,127}")
_MACHINE_CODE = re.compile(r"[A-Z][A-Z0-9_]{2,63}")

# The backend read the message as an operation instead of conversation.
_SYSTEM_OPERATION_CODES = frozenset({
    "CONTROL_PLANE_REQUIRES_DIRECT_ENDPOINT", "DAG_CONTROL_REQUIRES_DIRECT_ENDPOINT",
    "MCP_CONTROL_REQUIRES_MCP_API", "TRINITY_CONTROL_LEAK", "UNSUPPORTED_GPT_ACTION",
})
_JOB_LOOKUP_CODES = frozenset({"JOB_ID_REQUIRED", "JOB_LOOKUP_REQUIRES_JOBS_API"})
_MEMORY_COMMAND_CODES = frozenset({"MEMORY_AUTH_REQUIRED", "MEMORY_AUTH_UNAVAILABLE"})
# These statuses vary (400, 409, 410, 500, 504), so the code decides that generation failed. With 503,
# REQUEST_ABORTED means only that the backend stopped waiting. The job that it had stored can still finish.
_GENERATION_CODES = frozenset({
    "MODULE_ERROR", "MODULE_TIMEOUT", "REQUEST_ABORTED",
    "ASYNC_GPT_JOB_FAILED", "ASYNC_GPT_JOB_CANCELLED", "ASYNC_GPT_JOB_EXPIRED",
})
_BACKEND_SETUP_CODES = frozenset({"NO_DEFAULT_ACTION", "UNKNOWN_GPT"})
_JOB_STORAGE_CODES = frozenset({
    "ASYNC_GPT_JOBS_UNAVAILABLE", "IDEMPOTENCY_UNAVAILABLE", "JOB_REPOSITORY_UNAVAILABLE",
    "JOB_READ_AUTH_UNAVAILABLE",
})
# Refused before the backend accepts or generates anything, so asking again cannot duplicate an answer.
_NOT_ACCEPTED_CODES = frozenset({"UNSAFE_TO_PROCEED", "REDIS_DEPENDENCY_UNAVAILABLE"})
# The backend refuses some ordinary wording. The client reports that; it never rewrites the question.
_UNCHANGED_QUESTION = "Your message was sent unchanged. Asking in different words may work."
_MAY_BE_ACCEPTED = "The question may already have been accepted, so asking again can generate a second answer."


def _response_body(details: Optional[str]) -> Mapping[str, Any]:
    """Read the structured error body; prose, HTML and malformed JSON carry no identifiers."""
    try:
        body = json.loads(details or "")
    except (ValueError, RecursionError):
        return {}
    return body if isinstance(body, Mapping) else {}


def _machine_code(body: Mapping[str, Any]) -> Optional[str]:
    """Accept the backend's three code positions, and only values shaped like a code."""
    nested = body.get("error")
    for value in (nested.get("code") if isinstance(nested, Mapping) else nested, body.get("code")):
        if isinstance(value, str) and _MACHINE_CODE.fullmatch(value):
            return value
    return None


def safe_reference(value: Any) -> Optional[str]:
    """An echoed credential can look exactly like a request id, machine code or UUID."""
    if not isinstance(value, str) or _IDENTIFIER.fullmatch(value) is None:
        return None
    return value if redact_status_text(value) == value else None


def safe_job_reference(value: Any) -> Optional[str]:
    """Only a canonical, non-secret job id may appear in a diagnostic."""
    try:
        return safe_reference(value) if isinstance(value, str) and str(UUID(value)) == value else None
    except ValueError:
        return None


def describe_failure(error: Optional[BackendRequestError]) -> ConversationFailure:
    """Classify by kind, status, machine code and the backend's fixed error sentences.

    No other response text is interpreted, and none is ever shown.
    """
    if error is None:
        error = BackendRequestError(kind="failed", message="", reason="missing")
    body = _response_body(error.details)
    code = _machine_code(body)
    status = error.status_code
    route = body.get("_route")
    request_id = error.request_id or body.get("requestId") or (
        route.get("requestId") if isinstance(route, Mapping) else None
    )
    nested = body.get("error")
    reason = error.reason or undelivered_answer_reason(nested.get("message") if isinstance(nested, Mapping) else None)

    def failure(
        state: str, title: str, explanation: str, guidance: str = "", *, outcome_unknown: bool = False,
    ) -> ConversationFailure:
        return ConversationFailure(
            state, title, explanation, guidance, status, safe_reference(code),
            safe_reference(request_id), safe_job_reference(body.get("jobId")),
            outcome_unknown or guidance == _MAY_BE_ACCEPTED,
        )

    env_file = Config.ENV_PATH
    if reason == "diverted":
        return failure(
            "request_rejected", "Request rejected",
            "The backend handled this message as a system operation instead of answering it.",
            _UNCHANGED_QUESTION,
        )
    if reason == "incomplete":
        return failure(
            "response_incomplete", "Response incomplete",
            "The answer was cut off before it was complete, so none of it is shown.",
            "The backend does not say whether a length limit or a content filter stopped it. "
            "For a length limit, ask for a shorter answer or for one section at a time.",
        )
    if reason == "withheld":
        return failure(
            "response_withheld", "Response withheld",
            "The backend withheld its draft because it was cut short or did not pass its checks. "
            "Nothing was written in its place.",
        )
    if reason == "oversized":
        return failure(
            "result_unavailable", "Result unavailable",
            "The backend finished this question, but its size limit cut the reply. What is left does not show who "
            "wrote it, so it is not shown.",
            # The limit also counts the metadata that the backend stores with an answer, so length is not the only cause.
            "A shorter or simpler question may fit. The backend's operator can raise the limit with CLIENT_RESPONSE_MAX_BYTES.",
        )
    if reason == "unreadable":
        return failure(
            "result_unavailable", "Result unavailable",
            "The backend's record of this question is too large to read back, so its outcome is unknown.",
        )
    if reason == "session_limit":
        return failure(
            "generation_failed", "Generation failed",
            "The backend reached its token limit for this session and discarded the answer.",
            "Later questions will fail the same way until the backend restarts or its operator raises "
            "TRINITY_SESSION_TOKEN_LIMIT.",
        )
    if reason == "timed_out":
        return failure(
            "generation_failed", "Generation failed",
            "ARCANOS Core ran out of time before it finished an answer.",
            "Ask again, or ask a narrower question. The backend's operator can allow more time.",
        )
    if reason == "placeholder" or code == "OPENAI_API_KEY_MISSING":
        return failure(
            "invalid_configuration", "Invalid configuration",
            "The backend has no model provider configured, so it cannot answer.",
            "This is a backend setting. It does not involve a key on this computer.",
        )
    if error.kind == "interrupted" and reason == "not_sent":
        return failure("interrupted", "Stopped waiting", "The question was not sent.", "Press Ctrl+C at the prompt to exit.")
    if error.kind == "interrupted":
        return failure(
            "interrupted", "Stopped waiting",
            "The backend may still answer this question, but this client can no longer read that answer.",
            "Asking again can generate a second answer. Press Ctrl+C at the prompt to exit.", outcome_unknown=True,
        )
    if error.kind in ("failed", "cancelled") and reason is None:
        ended = "was cancelled" if error.kind == "cancelled" else "failed"
        return failure(
            "generation_failed", "Generation failed",
            f"The backend accepted the question, but its job {ended} without an answer.",
        )
    if error.kind == "expired":
        return failure(
            "result_unavailable", "Result unavailable",
            "This question has expired on the backend, which may never have produced an answer.",
        )
    if error.kind == "unavailable":
        return failure("result_unavailable", "Result unavailable", "The backend no longer offers this answer to this client.")
    if error.kind == "configuration":
        return failure(
            "invalid_configuration", "Invalid configuration", "No backend address is configured.",
            f"Set BACKEND_URL in {env_file}, then restart.",
        )
    if code in _MEMORY_COMMAND_CODES:
        return failure(
            "request_rejected", "Request rejected",
            "The backend read this message as a memory command, which this client may not run.",
            _UNCHANGED_QUESTION,
        )
    if error.kind == "auth" and status is None:
        return failure(
            "invalid_configuration", "Invalid configuration", "No backend credential is configured.",
            f"Set BACKEND_TOKEN in {env_file}, then restart.",
        )
    if error.kind == "auth":
        return failure(
            "authentication_rejected", "Authentication rejected",
            "The backend rejected this client's credential.",
            f"Check BACKEND_TOKEN in {env_file}, then restart.",
        )
    if error.kind == "rate_limit":
        return failure("rate_limited", "Request rejected", f"The backend is limiting requests. {error.message}")
    if code in _SYSTEM_OPERATION_CODES:
        return failure(
            "request_rejected", "Request rejected",
            "The backend read this message as a system operation and refused it.",
            _UNCHANGED_QUESTION,
        )
    if code in _JOB_LOOKUP_CODES:
        return failure(
            "request_rejected", "Request rejected",
            "The backend read this message as a job lookup and refused it.",
            f"{_UNCHANGED_QUESTION} To read an accepted answer, use /resume <jobId>.",
        )
    if code in _JOB_STORAGE_CODES:
        return failure(
            "backend_unavailable", "Backend unavailable",
            "The backend has no working storage for recoverable answers, so it did not accept the question.",
            "If this backend runs without PostgreSQL or a job-read secret, set CONVERSATION_RECOVERY_ENABLED=false "
            f"in {env_file}, then restart. Otherwise ask again later.",
        )
    if code == "ASYNC_GPT_JOB_MISSING":
        return failure("generation_failed", "Generation failed", "The backend lost this question before it was finished.")
    if code == "ASYNC_GPT_JOB_OUTPUT_INVALID":
        return failure(
            "result_unavailable", "Result unavailable",
            "ARCANOS Core finished this question, but the backend has no readable answer.",
        )
    if code in _GENERATION_CODES and status != 503:
        return failure(
            "generation_failed", "Generation failed",
            "ARCANOS Core accepted the question but could not produce an answer.",
        )
    if reason == "not_sent":
        return failure(
            "backend_unavailable", "Backend unavailable",
            "No connection to ARCANOS Core could be made, so the question was not sent.",
            "Check BACKEND_URL and your connection, then ask again. No other model answered in its place.",
        )
    if error.kind == "timeout":
        return failure("backend_unavailable", "Backend unavailable", "ARCANOS Core did not reply in time.", _MAY_BE_ACCEPTED)
    if error.kind == "network":
        return failure(
            "backend_unavailable", "Backend unavailable",
            "The connection to ARCANOS Core was lost before its reply arrived. If every question ends this way, check BACKEND_URL.",
            _MAY_BE_ACCEPTED,
        )
    if status is not None and status >= 500:
        return failure(
            "backend_unavailable", "Backend unavailable",
            "The backend is not able to answer right now, and no other model answered in its place.",
            # The status proves nothing: a gateway also sends 503 for a backend that accepted the question.
            "Ask again later." if code in _NOT_ACCEPTED_CODES else _MAY_BE_ACCEPTED,
        )
    if status is not None and 300 <= status < 400:
        return failure(
            "invalid_configuration", "Invalid configuration",
            "The backend address redirects elsewhere, and credentials are never forwarded.",
            f"Set BACKEND_URL in {env_file} to the final address.",
        )
    if status in (404, 410) or code in _BACKEND_SETUP_CODES:
        return failure(
            "invalid_configuration", "Invalid configuration",
            "This address does not offer ARCANOS Core.", f"Check BACKEND_URL in {env_file}.",
        )
    if status == 413 or code == "REQUEST_BODY_TOO_LARGE":
        return failure(
            "request_rejected", "Request rejected", "This conversation is too large for the backend.",
            "Ask a shorter question, or use /clear to continue without the earlier turns.",
        )
    if error.kind == "http":
        return failure("request_rejected", "Request rejected", "The backend refused this request.")
    return failure(
        "result_unavailable", "Result unavailable", "The backend replied, but its reply contained no readable answer.",
    )


def pause_cause(error: Optional[BackendRequestError]) -> str:
    """Say why an accepted answer cannot be read for now. The original job is kept, never regenerated."""
    if error is None or error.kind == "parse":
        return "the reply did not match the original job"
    if error.kind == "rate_limit":
        return "the backend is limiting requests"
    if error.kind == "auth":
        return f"the backend rejected this client's credential with HTTP {error.status_code}"
    if error.status_code:
        return f"the backend answered with HTTP {error.status_code}"
    if error.kind == "timeout":
        return "the backend did not reply in time"
    return "the backend cannot be reached"


INCOMPLETE_ANSWER_NOTICE = (
    "Response incomplete: the backend marked this answer as shortened or reduced, so parts may be missing. "
    "Ask again, or ask a narrower question, for a full answer."
)
INCOMPLETE_SPEECH_PREFIX = "Response incomplete: "  # Speech is cut at the end of a sentence, so this must not end one.
WITHHELD_ANSWER_NOTICE = "Response withheld: output validation blocked this answer. Nothing was written in its place."


def describe_result(result: ConversationResult) -> dict[str, Any]:
    """Describe an answer to a structured caller, such as the debug server. A withheld one is not a success."""
    fields = {"ok": not result.withheld, **asdict(result)}
    return {**fields, "error": WITHHELD_ANSWER_NOTICE} if result.withheld else fields


def report_failure(cli: "ArcanosCLI", failure: ConversationFailure) -> None:
    """Print the state first, then what to do, then a traceable reference."""
    from rich.segment import Segment, Segments  # Classification itself needs no terminal library.

    cli.console.print(Segments([Segment(f"{failure.title}: {failure.explanation}\n")]), style="red", soft_wrap=True, end="")
    if failure.guidance:
        cli.console.print(Segments([Segment(f"{failure.guidance}\n")]), style="yellow", soft_wrap=True, end="")
    if failure.reference:
        cli.console.print(Segments([Segment(f"Reference: {failure.reference}\n")]), style="dim", soft_wrap=True, end="")


__all__ = [
    "INCOMPLETE_ANSWER_NOTICE", "INCOMPLETE_SPEECH_PREFIX", "WITHHELD_ANSWER_NOTICE", "ConversationFailure",
    "describe_failure", "describe_result", "pause_cause", "report_failure", "safe_job_reference", "safe_reference",
]
