"""
Backend API response models for the ARCANOS daemon.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any, Generic, Mapping, Optional, TypeVar

T = TypeVar("T")


@dataclass(frozen=True)
class BackendChatContinuation:
    """Private coordinates for reading one accepted chat job, never resubmitting it."""

    job_id: str
    job_read_token: str = field(repr=False)
    expires_at: Optional[float] = None


@dataclass(frozen=True)
class BackendRequestError(RuntimeError):
    """
    Purpose: Structured error for backend request failures.
    Inputs/Outputs: kind, message, optional status code/details, optional confirmation fields.
    Edge cases: details may be None for network or parsing errors; confirmation fields optional.
    """

    kind: str
    message: str
    status_code: Optional[int] = None
    details: Optional[str] = None
    confirmation_challenge_id: Optional[str] = None
    pending_actions: Optional[list[Mapping[str, Any]]] = None
    continuation: Optional[BackendChatContinuation] = field(default=None, repr=False, compare=False)
    # Why finished work is not an answer: incomplete, withheld, oversized, unreadable, session_limit,
    # timed_out, placeholder, diverted or missing. `not_sent` means that no connection was made.
    reason: Optional[str] = None
    request_id: Optional[str] = field(default=None, compare=False)

    def __post_init__(self) -> None:
        # //audit assumption: exception message should be initialized; risk: missing error context; invariant: message stored; strategy: init base class.
        super().__init__(self.message)


@dataclass(frozen=True)
class BackendResponse(Generic[T]):
    """
    Purpose: Wrapper for backend responses with structured errors.
    Inputs/Outputs: ok flag, optional value, optional error.
    Edge cases: value is None when ok is False.
    """

    ok: bool
    value: Optional[T] = None
    error: Optional[BackendRequestError] = None
    # The backend's headers say it answered on a reduced path after running short of time.
    degraded: bool = False
    # They also say when it chose a durable job for the request, whoever asked for one.
    job_planned: bool = False


@dataclass(frozen=True)
class BackendChatResult:
    """
    Purpose: Parsed chat response from backend ask endpoint.
    Inputs/Outputs: response text, tokens, cost, and model.
    Edge cases: tokens and cost may be zero if backend omits usage.
    """

    response_text: str
    tokens_used: int
    cost_usd: float
    model: str
    presentation: Optional[str] = None
    continuation_expires_at: Optional[float] = None
    # Approved text that the backend itself marked as shortened or reduced.
    incomplete: bool = False


@dataclass(frozen=True)
class BackendVisionResult:
    """
    Purpose: Parsed vision response from backend vision endpoint.
    Inputs/Outputs: response text, tokens, cost, and model.
    Edge cases: tokens and cost may be zero if backend omits usage.
    """

    response_text: str
    tokens_used: int
    cost_usd: float
    model: str
    presentation: Optional[str] = None


@dataclass(frozen=True)
class BackendTranscriptionResult:
    """
    Purpose: Parsed transcription response from backend transcribe endpoint.
    Inputs/Outputs: transcription text and model name.
    Edge cases: text may be empty if backend returns no transcription.
    """

    text: str
    model: str


@dataclass(frozen=True)
class BackendGptAsyncBridgeResult:
    """
    Purpose: Typed async GPT bridge payload shared across query, wait, status, and result helpers.
    Inputs/Outputs: canonical action/status/job metadata plus optional result/error payloads.
    Edge cases: `result` remains arbitrary JSON for completed jobs, while `raw` preserves the backend envelope for callers that need compatibility details.
    """

    action: str
    job_id: Optional[str]
    status: Optional[str]
    result: Any = None
    lifecycle_status: Optional[str] = None
    job_status: Optional[str] = None
    poll: Optional[str] = None
    stream: Optional[str] = None
    error: Optional[Mapping[str, Any]] = None
    raw: Optional[Mapping[str, Any]] = None
    job_read_token: Optional[str] = None
    job_read_token_header: Optional[str] = None
