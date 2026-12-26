"""
ARCANOS CLI orchestration shell.
"""

from __future__ import annotations

import argparse
import json
import os
import re
import sqlite3
import sys
import threading
import time
import uuid
from dataclasses import dataclass, replace
from types import SimpleNamespace
from typing import Any, Callable, Mapping, Optional

if sys.platform == "win32":
    try:
        import ctypes

        ctypes.windll.kernel32.SetConsoleOutputCP(65001)
        ctypes.windll.kernel32.SetConsoleCP(65001)
    except Exception:
        pass
    for _stream in (sys.stdout, sys.stderr):
        if hasattr(_stream, "reconfigure"):
            try:
                _stream.reconfigure(encoding="utf-8", errors="replace")
            except Exception:
                pass

from rich.table import Table
from rich.console import Console
from rich.text import Text

from .audit import record as audit_record
from .idempotency import IdempotencyGuard
from .trust_state import TrustState

from ..backend_client import BackendApiClient, BackendRequestError, BackendResponse
from ..backend_client.chat import is_valid_system_state_payload
from ..backend_client_models import BackendChatContinuation
from ..cli_config import (
    DOMAIN_KEYWORDS,
    ZERO_COST_USD,
    ZERO_TOKENS_USED,
)
from ..cli_types import DaemonCommand
from ..cli_intents import detect_domain_intent, is_system_health_query, truncate_for_tts
from ..cli_runner import run_debug_mode, run_interactive_mode
from ..config import Config, validate_core_client_config, validate_required_config
from ..credential_bootstrap import CredentialBootstrapError, bootstrap_credentials
from ..error_handler import handle_errors, logger as error_logger
from ..gpt_client import DeferredGPTClient, GPTClient
from ..rate_limiter import RateLimiter
from ..schema import Memory
from ..terminal import TerminalController
from ..protocol_runtime.handlers import ProtocolRuntimeHandler
from ..protocol_runtime.schema_loader import load_protocol_contract
from ..protocol_runtime.state_store import InMemoryProtocolStateStore
from ..vision import VisionSystem
from ..audio import AudioSystem
from ..voice_boundary import Persona
from ..conversation_routing import ConversationRouteDecision, determine_conversation_route
from ..cli_session import SessionContext
from ..cli_ui import build_stats_table
from . import (
    backend_ops,
    bootstrap,
    confirmation,
    daemon_ops,
    local_ops,
    memory_ops,
    run_ops,
    state,
    ui_ops,
)
from .context import ConversationResult, _UNSET_FILTER, get_or_create_instance_id, resolve_persona
from .conversation_failures import (
    INCOMPLETE_ANSWER_NOTICE, INCOMPLETE_SPEECH_PREFIX, describe_failure, pause_cause, report_failure, safe_job_reference,
)
from .local_bridge import DEFAULT_BRIDGE_HOST, DEFAULT_BRIDGE_PORT, run_local_bridge
from ..cli_midlayer import translate

try:
    from ..push_to_talk import AdvancedPushToTalkManager

    PTT_AVAILABLE = True
except ImportError:
    PTT_AVAILABLE = False


_ConversationResult = ConversationResult


@dataclass(frozen=True)
class _PendingConversation:
    """Keep an accepted answer bound to its original process, client and session."""

    message: str
    handle: BackendChatContinuation
    client: BackendApiClient
    instance_id: str
    session_id: str
    reservation_id: Optional[str] = None


MAX_PENDING_CONVERSATIONS = 8

# A message that is nothing but the jobs API route of a real job. The backend refuses it, and some similar
# messages too. Only this exact form is held back, so that no question ever is. The rest goes to Core unchanged.
_JOB_ROUTE = re.compile(r"(?:GET\s+)?/jobs/(?P<job_id>[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})(?:/result)?/?", re.IGNORECASE)


class ArcanosCLI:
    """Main ARCANOS CLI application orchestration shell."""

    def __init__(self):
        """
        Purpose: Initialize CLI services, backend clients, state managers, and background runtime threads.
        Inputs/Outputs: None; mutates runtime object fields and may exit on fatal configuration issues.
        Edge cases: Exits process for invalid startup sequence or missing credentials.
        """
        self.console = Console()
        self.start_time = time.time()
        self._last_error: Optional[str] = None
        self._activity_lock = threading.Lock()
        self._conversation_lock = threading.RLock()
        self._pending_backend_conversations: dict[str, _PendingConversation] = {}
        self._backend_conversations_inflight = 0
        self._conversation_recovery = None

        bootstrap.ensure_startup_sequence(self)

        self.memory = Memory()
        self.rate_limiter = RateLimiter()

        self.instance_id = get_or_create_instance_id(self)
        self.client_id = "arcanos-cli"

        self._heartbeat_thread: Optional[threading.Thread] = None
        self._command_poll_thread: Optional[threading.Thread] = None
        self._action_plan_execution_thread: Optional[threading.Thread] = None
        self._local_agent_execution_thread: Optional[threading.Thread] = None
        self._daemon_running = False
        self._heartbeat_interval = Config.DAEMON_HEARTBEAT_INTERVAL_SECONDS
        self._command_poll_interval = Config.DAEMON_COMMAND_POLL_INTERVAL_SECONDS

        try:
            # Backend-only startup neither needs a provider key nor builds a provider client.
            self.gpt_client = (
                DeferredGPTClient()
                if Config.is_core_client() or not (Config.OPENAI_API_KEY or Config.requires_local_provider())
                else GPTClient()
            )
        except ValueError as exc:
            self.console.print(f"[red]⚠️  Error: {exc}[/red]")
            self.console.print(f"\n[yellow]💡 Add your API key to {Config.ENV_PATH}[/yellow]")
            sys.exit(1)

        self.vision = VisionSystem(self.gpt_client)
        self.audio = AudioSystem(self.gpt_client)
        self.terminal = TerminalController()
        self._last_response: Optional[str] = None
        self._voice_persona = Persona.CALM

        self.backend_client: Optional[BackendApiClient] = None
        if Config.BACKEND_URL:
            try:
                self.backend_client = BackendApiClient(
                    base_url=Config.BACKEND_URL,
                    token_provider=lambda: Config.BACKEND_TOKEN,
                    timeout_seconds=Config.BACKEND_REQUEST_TIMEOUT,
                    daemon_access_token_provider=lambda: Config.DAEMON_ACCESS_TOKEN,
                )
            except Exception:
                raise

        state.initialize_runtime_state(self)

        if self.backend_client:
            backend_ops.refresh_registry_cache(self)

        if Config.BACKEND_URL and self.backend_client:
            self._start_daemon_threads()
            if self._heartbeat_thread is not None and self._command_poll_thread is not None:
                self.console.print(
                    "Started daemon heartbeat and command polling. Heartbeat acceptance is unverified."
                )
            elif self._daemon_running:
                self.console.print("Started background execution workers.")
            else:
                self.console.print(
                    "[yellow]Daemon heartbeat and command polling are inactive in this console.[/yellow]"
                )

        self._ptt_available = PTT_AVAILABLE
        self.ptt_manager = None
        if self._ptt_available:
            self.ptt_manager = AdvancedPushToTalkManager(self.audio, self.handle_ptt_speech)

        self.session = SessionContext(session_id=self.instance_id)

        self._idempotency_guard = IdempotencyGuard()
        self._recompute_trust_state()

        # Backend state feeds only the local system prompt, which Core conversations do not send.
        if self.backend_client and not Config.is_core_client():
            state_payload = backend_ops.request_backend_system_state_payload(self)
            if state_payload:
                state.hydrate_session_from_backend_state(self, state_payload)

        self.system_prompt = state.build_system_prompt(self)

        bootstrap.start_update_checker(self)
        bootstrap.start_debug_server_if_enabled(self)

    def _append_activity(self, kind: str, detail: str):
        return state.append_activity(self, kind, detail)

    def _set_trust_state(self, new_state: TrustState) -> None:
        return state.set_trust_state(self, new_state)

    def _recompute_trust_state(self) -> tuple[TrustState, bool | None]:
        return state.recompute_trust_state(self)

    def speak_to_user(
        self,
        raw_text: str,
        *,
        persona: Persona,
        user_text: str,
        memory: Any,
        debug_voice: bool = False,
        filtered_text: Any = _UNSET_FILTER,
        presentation: str | None = None,
    ) -> Optional[str]:
        return ui_ops.speak_to_user(
            self,
            raw_text,
            persona=persona,
            user_text=user_text,
            memory=memory,
            debug_voice=debug_voice,
            filtered_text=filtered_text,
            presentation=presentation,
        )

    def _get_or_create_instance_id(self) -> str:
        return get_or_create_instance_id(self)

    def _resolve_persona(self) -> Persona:
        return resolve_persona(self)

    def _update_short_term_summary(self) -> None:
        return memory_ops.update_short_term_summary(self)

    def show_welcome(self) -> None:
        return bootstrap.show_welcome(self)

    def first_run_setup(self) -> None:
        return bootstrap.first_run_setup(self)

    def _report_backend_error(self, action_label: str, error: Optional[BackendRequestError]) -> None:
        return backend_ops.report_backend_error(self, action_label, error)

    def _refresh_backend_credentials(self) -> bool:
        return backend_ops.refresh_backend_credentials(self)

    def _request_with_auth_retry(
        self,
        request_func: Callable[[], BackendResponse[Any]],
        action_label: str,
    ) -> BackendResponse[Any]:
        return backend_ops.request_with_auth_retry(self, request_func, action_label)

    def _request_backend_system_state_payload(self) -> Optional[dict[str, Any]]:
        return backend_ops.request_backend_system_state_payload(self)

    def _hydrate_session_from_backend_state(self, state_payload: Mapping[str, Any]) -> None:
        return state.hydrate_session_from_backend_state(self, state_payload)

    def _render_system_state_table(self, state_payload: Mapping[str, Any]) -> None:
        return ui_ops.render_system_state_table(self, state_payload)

    def _render_execution_context_summary(self) -> None:
        return ui_ops.render_execution_context_summary(self)

    def _is_working_context_query(self, message: str) -> bool:
        return state.is_working_context_query(message)

    def _read_diagnostic_state(self) -> tuple[Optional[Mapping[str, Any]], TrustState, str]:
        """Read validated status and capture one local trust/freshness observation afterward."""
        backend_ops.refresh_registry_cache_if_stale(self)
        state_payload = backend_ops.request_backend_system_state_payload(self) if self.backend_client else None
        if not is_valid_system_state_payload(state_payload):
            state_payload = None
        trust, registry_fresh = self._recompute_trust_state()
        if registry_fresh is None:
            registry_fresh = state.registry_cache_is_valid(self)
        registry_status = "valid and fresh" if registry_fresh else (
            "stale or invalid" if self._registry_cache else "unavailable"
        )
        return state_payload, trust, registry_status

    def handle_status(self) -> bool:
        """
        Purpose: Show backend-owned governed status using authenticated GET /system-state.
        Inputs/Outputs: None; renders status table and returns success flag.
        Edge cases: Returns False when backend is not configured or state fetch fails.
        """
        self._recompute_trust_state()
        audit_record(
            "execute_attempt", command="status", trust=self._trust_state.name,
            source="diagnostic", operation="status",
        )
        state_payload, diagnostic_trust, registry_status = self._read_diagnostic_state()
        self.console.print(ui_ops.build_system_status_evidence(
            self, state_payload, trust=diagnostic_trust, registry_status=registry_status,
        ), markup=False)
        if not state_payload:
            # //audit assumption: failed state fetch cannot be substituted locally; risk: fabricated status; invariant: no synthetic state output; strategy: fail closed.
            self.console.print("[red]Failed to fetch backend system state.[/red]")
            audit_record(
                "execute_failed", command="status", trust=diagnostic_trust.name,
                source="diagnostic", operation="status",
            )
            return False

        state.hydrate_session_from_backend_state(self, state_payload)
        ui_ops.render_system_state_table(self, state_payload)
        audit_record(
            "execute_success", command="status", trust=diagnostic_trust.name,
            source="diagnostic", operation="status",
        )
        return True

    def handle_context(self) -> None:
        """
        Purpose: Show local daemon execution context and safety boundaries.
        Inputs/Outputs: None; renders user-facing summary.
        Edge cases: Does not require backend connectivity.
        """
        return ui_ops.handle_context(self)

    def _registry_cache_is_valid(self) -> bool:
        return state.registry_cache_is_valid(self)

    def _refresh_registry_cache(self) -> None:
        return backend_ops.refresh_registry_cache(self)

    def _refresh_registry_cache_if_stale(self) -> None:
        return backend_ops.refresh_registry_cache_if_stale(self)

    def _get_backend_connection_status(self) -> str:
        return state.get_backend_connection_status(self)

    def _get_backend_block(self) -> str:
        return state.get_backend_block(self)

    def _build_system_prompt(self) -> str:
        return state.build_system_prompt(self)

    def _confirm_pending_actions(self, confirmation_token: str) -> Optional[_ConversationResult]:
        return backend_ops.confirm_pending_actions(self, confirmation_token)

    def _handle_confirmation_required(
        self,
        error: BackendRequestError,
        from_debug: bool = False,
    ) -> Optional[_ConversationResult]:
        return confirmation.handle_confirmation_required(self, error, from_debug=from_debug)

    def _start_daemon_threads(self) -> None:
        return daemon_ops.start_daemon_threads(self)

    def _heartbeat_loop(self) -> None:
        return daemon_ops.heartbeat_loop(self)

    def _command_poll_loop(self) -> None:
        return daemon_ops.command_poll_loop(self)

    def _handle_daemon_command(self, command: DaemonCommand):
        return daemon_ops.handle_daemon_command(self, command)

    def _stop_daemon_service(self) -> None:
        return daemon_ops.stop_daemon_service(self)

    def _perform_local_conversation(self, message: str) -> Optional[_ConversationResult]:
        return local_ops.perform_local_conversation(self, message)

    def _perform_local_conversation_streaming(self, message: str) -> Optional[_ConversationResult]:
        return local_ops.perform_local_conversation_streaming(self, message)

    def _perform_backend_conversation(
        self,
        message: str,
        domain: Optional[str] = None,
        from_debug: bool = False,
    ) -> Optional[_ConversationResult]:
        return backend_ops.perform_backend_conversation(self, message, domain=domain, from_debug=from_debug)

    def _encode_audio_base64(self, audio_data: bytes | bytearray) -> Optional[str]:
        return backend_ops.encode_audio_base64(self, audio_data)

    def _perform_backend_transcription(self, audio_data: bytes | bytearray) -> Optional[str]:
        return backend_ops.perform_backend_transcription(self, audio_data)

    def _perform_backend_vision(self, use_camera: bool) -> Optional[_ConversationResult]:
        return backend_ops.perform_backend_vision(self, use_camera)

    def _build_backend_metadata(self) -> dict[str, str]:
        return backend_ops.build_backend_metadata(self)

    def _confirm_action(self, message: str) -> bool:
        """
        Purpose: Prompt the operator for a yes/no confirmation.
        Inputs/Outputs: message text; returns True when confirmed, False otherwise.
        Edge cases: Non-interactive stdin rejects by default.
        """
        # //audit: ensure confirmations require a TTY to avoid accidental approvals; fail closed when non-interactive
        if not sys.stdin.isatty():
            self.console.print("[red]Action rejected.[/red]")
            return False

        response = self.console.input(f"{message} [y/N]: ").strip().lower()
        return response in ("y", "yes")

    def _send_backend_update(self, update_type: str, data: Mapping[str, Any]) -> None:
        return backend_ops.send_backend_update(self, update_type, data)

    def _conversation_state_lock(self):
        """Serialize foreground delivery, including callers using the debug interface."""
        if "_conversation_lock" not in self.__dict__:
            self._conversation_lock = threading.RLock()
            self._pending_backend_conversations = {}
            self._backend_conversations_inflight = 0
        return self._conversation_lock

    def _reserve_backend_conversation(self) -> bool:
        """Bound retained and in-flight contexts without serializing generation requests."""
        with self._conversation_state_lock():
            if len(self._pending_backend_conversations) + self._backend_conversations_inflight >= MAX_PENDING_CONVERSATIONS:
                return False
            self._backend_conversations_inflight += 1
            return True

    def _release_backend_conversation(self) -> None:
        """Release capacity even when the original HTTP request fails."""
        with self._conversation_state_lock():
            self._backend_conversations_inflight -= 1

    def _retain_backend_conversation(
        self, message: str, handle: BackendChatContinuation,
        client: BackendApiClient, instance_id: str, session_id: str,
        *, quota_reservation_id: Optional[str] = None,
    ) -> bool:
        """Retain only private validated coordinates; never replace another question."""
        with self._conversation_state_lock():
            if client is not self.backend_client or instance_id != self.instance_id or session_id != self.session.session_id:
                return False
            recovery = getattr(self, "_conversation_recovery", None)
            reservation_id = (
                recovery._delivery_id(handle.job_id) if recovery is not None
                else f"accepted:{quota_reservation_id}"
            ) if quota_reservation_id else None
            if quota_reservation_id:
                self.rate_limiter.transfer_request(quota_reservation_id, reservation_id)
            if handle.job_id not in self._pending_backend_conversations:
                self._pending_backend_conversations[handle.job_id] = _PendingConversation(
                    message, handle, client, instance_id, session_id, reservation_id,
                )
            if recovery is not None:
                try:
                    recovery.retain(message, handle, session_id)
                except Exception:
                    self.console.print("Restart recovery could not be secured; this process retains manual /resume recovery.", markup=False)
            return True

    def _restore_backend_conversation(self, message: str, handle: BackendChatContinuation, session_id: str) -> None:
        """Restore protected work using current backend authority and original conversation correlation."""
        self._pending_backend_conversations.setdefault(handle.job_id, _PendingConversation(
            message, handle, self.backend_client, self.instance_id, session_id,
        ))

    def _start_conversation_recovery(self) -> None:
        """Enable Windows protected recovery only during the foreground application's lifetime."""
        if (
            sys.platform != "win32"
            or not Config.CONVERSATION_RECOVERY_ENABLED
            or self.backend_client is None
        ):
            return
        from .conversation_recovery import ConversationRecovery
        try:
            previous = getattr(self, "_conversation_recovery", None)
            if previous is not None and previous.thread is not None and previous.thread.is_alive():
                return
            self._conversation_recovery = ConversationRecovery(self)
            self._conversation_recovery.start()
        except Exception:
            self._conversation_recovery = None
            self.console.print("Automatic conversation recovery is unavailable; protected storage and backend authentication are required.", markup=False)

    def _stop_conversation_recovery(self) -> None:
        """Stop accepted-job monitoring without deleting protected restart recovery records."""
        recovery = getattr(self, "_conversation_recovery", None)
        if recovery is not None:
            recovery.stop()

    @handle_errors("resuming a conversation")
    def handle_resume(self, args: str = "") -> None:
        """Read one accepted job once, without generation, auth refresh or action execution."""
        recovery = getattr(self, "_conversation_recovery", None)
        if recovery is not None and args.strip() and recovery.contains(args.strip()):
            recovery.resume(args)
            return
        with self._conversation_state_lock():
            job_id = args.strip()
            if not job_id:
                jobs = ", ".join(safe_job_reference(key) or "[withheld]" for key in self._pending_backend_conversations)
                self.console.print(f"Pending conversations: {jobs or 'none'}. Use /resume <jobId>.", markup=False)
                return
            pending = self._pending_backend_conversations.get(job_id)
            self._recompute_trust_state()
            audit_fields = dict(command="resume", trust=self._trust_state.name, source="backend")
            audit_record("execute_attempt", **audit_fields)
            if (
                pending is None or pending.client is not self.backend_client
                or pending.instance_id != self.instance_id
                or pending.session_id != self.session.session_id
            ):
                self.console.print("No pending conversation belongs to this client and session.", markup=False)
                audit_record("execute_failed", **audit_fields, reason="continuation_unavailable")
                return
            response = pending.client.request_chat_job_result(pending.handle)
            self._recompute_trust_state()
            if (
                pending.client is not self.backend_client or pending.instance_id != self.instance_id
                or pending.session_id != self.session.session_id
            ):
                self.console.print("Conversation ownership changed during retrieval; no answer was delivered.", markup=False)
                audit_record("execute_failed", command="resume", trust=self._trust_state.name,
                             source="backend", reason="continuation_owner_changed")
                return
            audit_fields["trust"] = self._trust_state.name
            audit_fields["job_id"] = safe_job_reference(job_id)
            if not response.ok or response.value is None:
                error = response.error
                if error and error.kind == "pending":
                    self.console.print("Backend request is still pending. Use the same /resume command later.", markup=False)
                    audit_record("execute_unconfirmed", **audit_fields, reason="backend_pending")
                else:
                    if error and error.kind in ("failed", "cancelled", "expired", "unavailable", "validation"):
                        del self._pending_backend_conversations[job_id]
                        if pending.reservation_id:
                            self.rate_limiter.release_request(pending.reservation_id)
                    if Config.is_core_client() and job_id in self._pending_backend_conversations:
                        # The accepted answer can still be read, so the user must not ask for a second one.
                        self.console.print(
                            f"Recovery paused: {pause_cause(error)}. The original job is kept. "
                            f"Use /resume {audit_fields['job_id'] or '<jobId>'} to read it again.", markup=False,
                        )
                    elif Config.is_core_client():
                        report_failure(self, replace(describe_failure(error), job_id=audit_fields["job_id"]))
                    else:
                        backend_ops.report_backend_error(self, "conversation continuation", error)
                    audit_record("execute_failed", **audit_fields, reason="continuation_read_failed")
                return
            # Consume before delivery: replay cannot duplicate history, usage or an answer.
            del self._pending_backend_conversations[job_id]
            value = response.value
            delivery_state: dict[str, bool] = {}
            try:
                self._finish_conversation(
                    pending.message,
                    ConversationResult(value.response_text, value.tokens_used, value.cost_usd,
                                       value.model, "backend", value.presentation, value.incomplete),
                    continuation_job_id=job_id, delivery_state=delivery_state,
                    reservation_id=pending.reservation_id,
                )
            except Exception:
                # Recording can partially account or persist before raising. Only
                # an earlier delivery failure is safe to retry explicitly.
                if not delivery_state.get("recording_started", False):
                    self._pending_backend_conversations[job_id] = pending
                if not delivery_state.get("outcome_recorded", False):
                    audit_record("execute_failed", **audit_fields, reason="continuation_delivery_failed")
                raise

    @handle_errors("processing user input")
    def handle_ask(
        self,
        message: str,
        route_override: Optional[str] = None,
        speak_response: bool = False,
        return_result: bool = False,
        from_debug: bool = False,
        user_text: Optional[str] = None,
    ) -> Optional[_ConversationResult]:
        """
        Purpose: Route and handle a conversation request locally or via backend.
        Inputs/Outputs: message text + routing flags; prints response and updates state. `user_text` is
        what the user wrote when `message` is not, as in the coding loop's reports of its own results.
        Edge cases: The Core client has one destination and no fallback. Other modes fall back to the
        local model when the backend is unavailable and fallback is enabled.
        """
        core_client = Config.is_core_client()
        if core_client and (route := _JOB_ROUTE.fullmatch(message.strip())):
            # Core answers questions. A job is read through its own API, with the capability that `/resume` holds.
            self.console.print(
                "This is a job route, not a question, so it was not sent. "
                f"Use /resume {safe_job_reference(route['job_id'].lower()) or '<jobId>'} to read that job's answer.",
                markup=False, soft_wrap=True,
            )
            return None
        self._append_activity("ask", message)
        self._recompute_trust_state()

        route_decision = determine_conversation_route(
            user_message=message,
            routing_mode=Config.BACKEND_ROUTING_MODE,
            deep_prefixes=Config.BACKEND_DEEP_PREFIXES,
        )
        diagnostic_query = is_system_health_query(
            route_decision.normalized_message, Config.BACKEND_DEEP_PREFIXES, conversation_first=core_client,
        )
        diagnostic_fields = {"source": "diagnostic", "operation": "status"} if diagnostic_query else {}
        audit_record("execute_attempt", command="ask", trust=self._trust_state.name, **diagnostic_fields)

        if diagnostic_query:
            # Operational evidence never falls back to generative self-assessment.
            state_payload, diagnostic_trust, registry_status = self._read_diagnostic_state()
            if state_payload:
                state.hydrate_session_from_backend_state(self, state_payload)
            answer_text = ui_ops.build_system_status_evidence(
                self, state_payload, trust=diagnostic_trust, registry_status=registry_status,
            )
            audit_record(
                "execute_success" if state_payload else "execute_failed",
                command="ask", trust=diagnostic_trust.name, source="diagnostic", operation="status",
            )
            if return_result:
                return ConversationResult(
                    response_text=answer_text, tokens_used=ZERO_TOKENS_USED, cost_usd=ZERO_COST_USD,
                    model="system-state", source="diagnostic",
                )
            self.console.print(answer_text, markup=False)
            if speak_response or Config.SPEAK_RESPONSES:
                self.audio.speak(truncate_for_tts(answer_text), wait=True)
            return None

        can_request, deny_reason = self.rate_limiter.can_make_request()
        if not can_request:
            self.console.print(f"[red]Rate limit: {deny_reason}[/red]")
            return None if return_result else None

        self.session.turn_count += 1

        if self.backend_client and not core_client:
            state_payload = backend_ops.request_backend_system_state_payload(self)
        else:
            state_payload = None

        if not core_client and state.is_working_context_query(message):
            if not state_payload:
                self.console.print("[red]Failed to fetch backend system state.[/red]")
                return None
            state.hydrate_session_from_backend_state(self, state_payload)
            intent_payload = state_payload.get("intent") if isinstance(state_payload.get("intent"), Mapping) else {}
            label = intent_payload.get("label")
            status_value = intent_payload.get("status")
            answer_label = state.redact_status_text(label) if isinstance(label, str) and label.strip() else "No active intent"
            answer_status = state.redact_status_text(status_value) if isinstance(status_value, str) and status_value.strip() else "null"
            answer_text = f"{answer_label} (status: {answer_status})"

            if return_result:
                return ConversationResult(
                    response_text=answer_text,
                    tokens_used=ZERO_TOKENS_USED,
                    cost_usd=ZERO_COST_USD,
                    model=Config.BACKEND_CHAT_MODEL or "backend",
                    source="backend",
                )

            table = Table(title="Current Work Context")
            table.add_column("Field", style="cyan")
            table.add_column("Value", style="green")
            table.add_row("intent", Text(answer_label))
            table.add_row("status", Text(answer_status))
            self.console.print(table)
            return None

        if state_payload:
            state.hydrate_session_from_backend_state(self, state_payload)

        self.system_prompt = state.build_system_prompt(self)

        if core_client:
            # Neither wording, a prefix, backend state nor a caller's override selects another destination.
            route_decision = ConversationRouteDecision(
                route="backend",
                normalized_message=message.strip() or message,
                used_prefix=None,
            )
        elif route_override in {"local", "backend"}:
            route_decision = ConversationRouteDecision(
                route=route_override,
                normalized_message=message.strip() or message,
                used_prefix=None,
            )
        elif self.backend_client and self._backend_routing_preferred == "backend":
            route_decision = ConversationRouteDecision(
                route="backend",
                normalized_message=message.strip() or message,
                used_prefix=None,
            )

        domain = (
            detect_domain_intent(message, DOMAIN_KEYWORDS)
            if route_decision.route == "backend" and not core_client else None
        )

        # The agentic loop admits its individual handle_ask(return_result=True) calls.
        if route_decision.route == "backend" and Config.AGENTIC_ENABLED and not return_result:
            from ..agentic.agent_loop import run_agentic_loop
            run_agentic_loop(self, route_decision.normalized_message, domain=domain, from_debug=from_debug)
            return None

        reservation_id, deny_reason = self.rate_limiter.reserve_request()
        if reservation_id is None:
            self.console.print(f"[red]Rate limit: {deny_reason}[/red]")
            return None
        generation_started = False
        backend_outcome: dict[str, Any] = {}
        try:
            result: Optional[ConversationResult] = None
            use_streaming = Config.STREAM_RESPONSES and route_decision.route == "local" and not return_result

            if use_streaming:
                generation_started = True
                result = local_ops.perform_local_conversation_streaming(self, route_decision.normalized_message)
            else:
                with self.console.status("[dim]Thinking...[/dim]", spinner="dots"):
                    if route_decision.route == "backend":
                        result = backend_ops.perform_backend_conversation(
                            self,
                            route_decision.normalized_message,
                            domain=domain,
                            from_debug=from_debug,
                            outcome=backend_outcome, quota_reservation_id=reservation_id,
                            needs_inline_answer=return_result,
                        )
                        if backend_outcome.get("capacity_denied", False):
                            self._recompute_trust_state()
                            audit_record(
                                "execute_failed", command="ask", trust=self._trust_state.name,
                                source="backend", reason="pending_capacity_reached",
                            )
                            return None
                        if backend_outcome.get("pending", False):
                            job_fields = {"job_id": backend_outcome["job_id"]} if core_client and backend_outcome.get("job_id") else {}
                            audit_record(
                                "execute_unconfirmed", command="ask", trust=self._trust_state.name,
                                source="backend", reason="backend_pending", **job_fields,
                            )
                            return None
                        failure = backend_outcome.get("failure")
                        if failure is not None:
                            audit_record(
                                "execute_unconfirmed" if failure.outcome_unknown else "execute_failed",
                                command="ask", trust=self._trust_state.name,
                                source="backend", reason=failure.state, status_code=failure.status_code,
                                code=failure.code, request_id=failure.request_id, job_id=failure.job_id,
                            )
                            return None
                        if result is None and Config.local_fallback_allowed() and not backend_outcome.get("confirmation_handled", False):
                            try:
                                import json as _json

                                _debug_log_path = Config.DEBUG_LOG_PATH
                                _debug_log_path.parent.mkdir(parents=True, exist_ok=True)
                                with _debug_log_path.open("a", encoding="utf-8") as _lf:
                                    _lf.write(
                                        _json.dumps(
                                            {
                                                "kind": "suspicious",
                                                "location": "cli.py:handle_ask:fallback",
                                                "message": "Backend unavailable; falling back to local",
                                                "data": {"message_length": len(route_decision.normalized_message)},
                                                "timestamp": int(time.time() * 1000),
                                                "sessionId": "debug-session",
                                                "hypothesisId": "FALLBACK",
                                            }
                                        )
                                        + "\n"
                                    )
                            except (OSError, IOError) as write_error:
                                error_logger.debug("Debug log write failed: %s", write_error)
                            self._set_trust_state(TrustState.DEGRADED)
                            self.console.print("[yellow]Backend unavailable; falling back to local model.[/yellow]")
                            generation_started = True
                            result = local_ops.perform_local_conversation(self, route_decision.normalized_message)
                    else:
                        generation_started = True
                        result = local_ops.perform_local_conversation(self, route_decision.normalized_message)
            if not result:
                if not return_result:
                    self.console.print("[red]No response generated.[/red]")
                return None

            with self._conversation_state_lock():
                return self._finish_conversation(
                    route_decision.normalized_message, result, speak_response, return_result, from_debug,
                    reservation_id=reservation_id, user_text=user_text,
                )
        finally:
            self.rate_limiter.release_request(
                reservation_id, refund=not (generation_started or backend_outcome.get("generation_started", False)),
            )

    def _record_audit_history(self, message: str, answer: str, result: ConversationResult, *, incomplete: bool) -> None:
        """Keep the turn and its outcome for `/audit export`, as recovery does for the turns that it delivers."""
        from ..agentic.history_db import HistoryDB

        try:
            HistoryDB().record_direct_conversation(
                self.instance_id, message, answer, result.tokens_used, result.cost_usd, incomplete=incomplete,
            )
        except (OSError, sqlite3.Error) as error:
            # The answer is delivered and saved, so a damaged or busy audit file must not hide that.
            error_logger.warning("Audit history was not updated: %s", type(error).__name__)

    def _finish_conversation(
        self, message: str, result: ConversationResult, speak_response: bool = False,
        return_result: bool = False, from_debug: bool = False, *,
        continuation_job_id: Optional[str] = None,
        delivery_state: Optional[dict[str, bool]] = None,
        reservation_id: Optional[str] = None,
        user_text: Optional[str] = None,
    ) -> Optional[_ConversationResult]:
        """Apply the same presentation, privacy, history and usage rules to completed answers.

        A caller that wants the result itself gets exactly the text that the console would show.
        """
        response_for_user: Optional[str] = None
        # Only the user's own words can ask for text that looks private to be quoted back.
        translated, show = translate(
            user_text or message,
            result.response_text,
            source=result.source,
            debug=from_debug,
            presentation=getattr(result, "presentation", None),
        )
        if not return_result:
            response_for_user = ui_ops.speak_to_user(
                self,
                result.response_text,
                persona=resolve_persona(self),
                user_text=message,
                memory=self.memory,
                debug_voice=from_debug,
                filtered_text=translated if show else None,
            )
        incomplete = show and result.incomplete
        if incomplete and not return_result:
            # Said before anything else can delay or interrupt it, so the answer never looks complete.
            self.console.print(INCOMPLETE_ANSWER_NOTICE, style="yellow", markup=False)

        update_payload = {
            "eventId": str(uuid.uuid4()),
            "source": result.source,
            "tokens": result.tokens_used,
            "cost": result.cost_usd,
            "model": result.model,
            "messageLength": len(message),
        }

        if return_result:
            conversation_response = translated if show else ""
        else:
            conversation_response = response_for_user or ""
        if delivery_state is not None:
            delivery_state["recording_started"] = True
        memory_ops.record_conversation_turn(
            self,
            message,
            conversation_response,
            result.tokens_used,
            result.cost_usd,
            reservation_id=reservation_id,
        )
        # Speech has no notice beside it, so the state is part of what is said.
        spoken = f"{INCOMPLETE_SPEECH_PREFIX}{response_for_user}" if incomplete and response_for_user else response_for_user
        if not return_result:
            memory_ops.remember_last_response(self, spoken)
        if Config.is_core_client():
            self._record_audit_history(message, conversation_response, result, incomplete=incomplete)

        if continuation_job_id is None:
            backend_ops.send_backend_update(self, "conversation_usage", update_payload)
        # The other modes audit a withheld answer as before.
        accepted = show or (continuation_job_id is None and not Config.is_core_client())
        reason = "response_incomplete" if incomplete else "" if accepted or not Config.is_core_client() else "response_withheld"
        audit_record(
            "execute_unconfirmed" if incomplete else "execute_success" if accepted else "execute_failed",
            command="resume" if continuation_job_id else "ask", trust=self._trust_state.name,
            source=result.source, **({"job_id": safe_job_reference(continuation_job_id)} if continuation_job_id else {}),
            **({"reason": reason} if reason else {}),
        )
        if delivery_state is not None:
            delivery_state["outcome_recorded"] = True

        if (
            result.source == "backend" and self.backend_client
            and continuation_job_id is None and not Config.is_core_client()
        ):
            refreshed_state = backend_ops.request_backend_system_state_payload(self)
            if refreshed_state:
                state.hydrate_session_from_backend_state(self, refreshed_state)

        if continuation_job_id is None:
            memory_ops.update_short_term_summary(self)

        if return_result:
            withheld = not show and isinstance(result.response_text, str) and bool(result.response_text.strip())
            return replace(result, response_text=conversation_response, withheld=withheld)

        should_speak = speak_response or Config.SPEAK_RESPONSES
        if should_speak:
            truncated = truncate_for_tts(spoken or "")
            if truncated:
                self.audio.speak(truncated, wait=True)

        if Config.SHOW_STATS:
            stats = self.memory.get_statistics()
            rate_stats = self.rate_limiter.get_usage_stats()
            table = build_stats_table(
                stats=stats,
                rate_stats=rate_stats,
                max_requests_per_hour=Config.MAX_REQUESTS_PER_HOUR,
                max_tokens_per_day=Config.MAX_TOKENS_PER_DAY,
                max_cost_per_day=Config.MAX_COST_PER_DAY,
            )
            self.console.print(table)

        return None

    @handle_errors("vision analysis")
    def handle_see(self, args: list[str], return_result: bool = False) -> Optional[dict]:
        return local_ops.handle_see(self, args, return_result=return_result)

    @handle_errors("voice input")
    def handle_voice(self, args: list[str]) -> None:
        return local_ops.handle_voice(self, args)

    @handle_errors("starting push-to-talk")
    def handle_ptt(self) -> None:
        return local_ops.handle_ptt(self)

    def handle_ptt_speech(self, text: str, has_screenshot: bool) -> None:
        return local_ops.handle_ptt_speech(self, text, has_screenshot)

    @handle_errors("executing terminal command")
    def handle_run(
        self,
        command: str,
        return_result: bool = False,
        *,
        activity_detail: Optional[str] = None,
        audit_payload: Optional[Mapping[str, Any]] = None,
        timeout_seconds: Optional[int] = None,
    ) -> Optional[dict]:
        return run_ops.handle_run(
            self,
            command,
            return_result=return_result,
            activity_detail=activity_detail,
            audit_payload=audit_payload,
            timeout_seconds=timeout_seconds,
        )

    @handle_errors("opening a local file")
    def handle_open(self, args: str) -> None:
        """Read and print a local file (read-only). Usage: /open <path>"""
        from pathlib import Path

        path = Path((args or "").strip())
        if not path.exists() or not path.is_file():
            self.console.print("[red]File not found.[/red]")
            return

        text = path.read_text(encoding="utf-8", errors="replace")
        self.console.print(text)

    @handle_errors("running an automation")
    def handle_auto(self, args: str) -> None:
        """Run a named automation from the automations TOML file (approval-gated per step). Usage: /auto <name>"""
        from pathlib import Path

        name = (args or "").strip()
        if not name:
            self.console.print("[yellow]Usage: /auto <name>[/yellow]")
            return

        automations_file: Path = Config.AUTOMATIONS_FILE
        if not automations_file.exists():
            self.console.print(f"[red]Automations file not found:[/red] {automations_file}")
            self.console.print("[dim]Create one at that path or set AUTOMATIONS_FILE in .env[/dim]")
            return

        try:
            try:
                import tomllib  # py3.11+
            except ImportError:  # pragma: no cover
                import tomli as tomllib  # type: ignore
            data = tomllib.loads(automations_file.read_text(encoding="utf-8"))
        except Exception as exc:
            self.console.print(f"[red]Failed to load automations:[/red] {exc}")
            return

        steps = (((data.get("automations") or {}).get(name) or {}).get("steps")) or []
        if not steps:
            self.console.print("[red]Automation not found or has no steps.[/red]")
            return

        for step in steps:
            cmd = str(step).strip()
            if not cmd:
                continue
            self.console.print(f"\n[bold]Automation step[/bold]: {cmd}")
            ans = input("Run? [y/N] ").strip().lower()
            if ans not in ("y", "yes"):
                self.console.print("[yellow]Cancelled automation.[/yellow]")
                return
            self.handle_run(cmd)

    @handle_errors("showing patch history")
    def handle_history(self) -> None:
        """Show recent patch history (rollback IDs). Usage: /history"""
        from ..agentic.history_db import HistoryDB

        db = HistoryDB()
        rows = db.recent_patches(limit=10)
        self.console.print("[bold]Recent patches:[/bold]")
        if not rows:
            self.console.print("[dim](none)[/dim]")
            return
        for r in rows:
            self.console.print(f"- {r.rollback_id} status={r.status} files={len(r.files)} summary={r.summary}")

    def handle_patchlog(self) -> None:
        """Alias for /history."""
        self.handle_history()

    @handle_errors("rolling back a patch")
    def handle_rollback(self, args: str) -> None:
        """Rollback a previously applied patch. Usage: /rollback <rollback_id>"""
        rollback_id = (args or "").strip()
        if not rollback_id:
            self.console.print("[yellow]Usage: /rollback <rollback_id>[/yellow]")
            return

        from ..agentic.history_db import HistoryDB
        from ..agentic.patch_orchestrator import PatchOrchestrator

        db = HistoryDB()
        from ..agentic.policy_guard import PolicyGuard
        guard = PolicyGuard(db)
        orch = PatchOrchestrator(self.console, db, guard)
        orch.rollback(self.instance_id, rollback_id, dry_run=lambda: self.dry_run)

    @handle_errors("exporting audit history")
    def handle_audit(self, args: str) -> None:
        """
        Purpose: Export audit entries to a JSON file for the current session or all sessions.
        Inputs/Outputs: raw `/audit` argument string; writes audit export file and prints result.
        Edge cases: Invalid syntax returns usage text without writing files.
        """
        parts = (args or "").strip().split()
        # //audit assumption: only explicit export command is supported; risk: silent unsupported subcommands; invariant: reject unknown forms; handling strategy: print usage and return.
        if not parts or parts[0] != "export":
            self.console.print("[yellow]Usage: /audit export <path> [--all][/yellow]")
            return
        # //audit assumption: export requires output path; risk: writing to unintended default path; invariant: explicit path required; handling strategy: print usage and return.
        if len(parts) < 2:
            self.console.print("[yellow]Usage: /audit export <path> [--all][/yellow]")
            return
        out_path = parts[1]
        export_all = "--all" in parts[2:]
        from pathlib import Path
        from ..agentic.history_db import HistoryDB

        db = HistoryDB()
        db.export_audit(Path(out_path), session_id=None if export_all else self.instance_id)
        self.console.print(f"[green]Audit exported to[/green] {out_path}")

    def handle_intents(self) -> None:
        """
        Purpose: Display the most recent detected patch/command intents from the agent loop.
        Inputs/Outputs: no inputs; prints current cached intent summary.
        Edge cases: Prints empty-state notice when no intents exist yet.
        """
        intents = getattr(self, "last_intents", None)
        if not intents:
            self.console.print("[yellow]No intents captured yet.[/yellow]")
            return

        patches = intents.get("patches") or []
        commands = intents.get("commands") or []
        self.console.print("[bold]Last intents[/bold]")
        self.console.print(f"Step: {intents.get('step')}")
        self.console.print(f"Patches: {len(patches)}")
        for i, patch_preview in enumerate(patches[:5], 1):
            self.console.print(f"  {i}. {patch_preview.splitlines()[0][:120]}")
        self.console.print(f"Commands: {len(commands)}")
        for i, command_preview in enumerate(commands[:10], 1):
            self.console.print(f"  {i}. {command_preview}")

    def handle_dryrun(self, args: str) -> None:
        """
        Purpose: Toggle or read dry-run mode for proposal execution.
        Inputs/Outputs: `on|off` argument; mutates `self.dry_run`.
        Edge cases: Empty args show current state; invalid args print usage.
        """
        value = (args or "").strip().lower()
        # //audit assumption: dry-run accepts constrained truthy/falsy values; risk: ambiguous toggles; invariant: invalid values rejected; handling strategy: usage message and return.
        if value not in ("on", "off", "true", "false", "1", "0", ""):
            self.console.print("[yellow]Usage: /dryrun on|off[/yellow]")
            return
        if value == "":
            self.console.print(f"Dry-run is {'ON' if self.dry_run else 'OFF'}")
            return

        self.dry_run = value in ("on", "true", "1")
        self.console.print(f"[green]Dry-run set to[/green] {'ON' if self.dry_run else 'OFF'}")

    @handle_errors("recording feedback")
    def handle_feedback(self, args: str) -> None:
        """
        Purpose: Persist operator feedback for a patch/command execution target.
        Inputs/Outputs: `target_id`, numeric rating, and note text; writes feedback entry.
        Edge cases: Non-integer ratings are rejected with explicit error text.
        """
        parts = (args or "").strip().split()
        # //audit assumption: feedback requires target and rating fields; risk: malformed records; invariant: minimum arg count enforced; handling strategy: print usage and return.
        if len(parts) < 2:
            self.console.print("[yellow]Usage: /feedback <target_id> <rating 1-5> <note...>[/yellow]")
            return

        target_id = parts[0]
        try:
            rating = int(parts[1])
        except ValueError:
            # //audit assumption: rating must be numeric; risk: invalid analytics data; invariant: integer-only rating; handling strategy: reject and return.
            self.console.print("[red]Rating must be an integer 1-5.[/red]")
            return

        rating = max(1, min(5, rating))
        note = " ".join(parts[2:]).strip()
        from ..agentic.history_db import HistoryDB

        db = HistoryDB()
        feedback_id = db.log_feedback(self.instance_id, target_id, rating, note)
        self.console.print(f"[green]Feedback recorded[/green] id={feedback_id}")

    def handle_safemode(self, args: str) -> None:
        """
        Purpose: Toggle safety guard mode that blocks risky patch/command execution.
        Inputs/Outputs: `on|off` argument; updates persisted policy state.
        Edge cases: Unknown value prints current safe mode status.
        """
        value = (args or "").strip().lower()
        from ..agentic.history_db import HistoryDB
        from ..agentic.policy_guard import PolicyGuard

        db = HistoryDB()
        guard = PolicyGuard(db)
        # //audit assumption: safe mode toggles are explicit; risk: accidental disablement; invariant: only explicit off turns off protections; handling strategy: strict branch handling with status fallback.
        if value in ("on", "true", "1"):
            guard.enable_safe_mode(self.instance_id, "user enabled")
            self.console.print("[yellow]Safe mode enabled.[/yellow]")
        elif value in ("off", "false", "0"):
            guard.disable_safe_mode(self.instance_id)
            self.console.print("[green]Safe mode disabled.[/green]")
        else:
            self.console.print(f"Safe mode is {'ON' if guard.is_safe_mode() else 'OFF'}")

    @handle_errors("speaking response")
    def handle_speak(self) -> None:
        return ui_ops.handle_speak(self)

    def handle_stats(self) -> None:
        return ui_ops.handle_stats(self)

    def handle_help(self) -> None:
        return ui_ops.handle_help(self)

    def handle_clear(self) -> None:
        # Recovery and the debug server can be saving a turn at the same moment.
        with self._conversation_state_lock():
            return ui_ops.handle_clear(self)

    def handle_reset(self) -> None:
        return ui_ops.handle_reset(self)

    def handle_update(self) -> None:
        return bootstrap.handle_update(self)

    def run(self, debug_mode: bool = False) -> None:
        """
        Purpose: Run CLI loop in debug or interactive mode.
        Inputs/Outputs: debug_mode flag; blocks until exit.
        Edge cases: Dispatches to debug runner when debug_mode=True.
        """
        if debug_mode:
            run_debug_mode(self)
        else:
            run_interactive_mode(self)


def main() -> None:
    """
    Purpose: Console entry point for ARCANOS CLI runtime.
    Inputs/Outputs: Parses args, bootstraps credentials, and runs CLI.
    Edge cases: Exits with status 1 when credential bootstrap fails.
    """
    parser = argparse.ArgumentParser(
        prog="arcanos",
        description="ARCANOS CLI - Human-like AI assistant with rich terminal UI.",
    )
    parser.add_argument(
        "command",
        nargs="?",
        help="Run a one-shot command such as `status`, `context`, `bridge`, or a protocol command and exit.",
    )
    parser.add_argument(
        "protocol_target",
        nargs="?",
        help="Protocol tool id for tool.describe/tool.invoke.",
    )
    parser.add_argument(
        "--debug-mode",
        action="store_true",
        help="Run in non-interactive debug mode with file-based command input.",
    )
    parser.add_argument(
        "--input-json",
        default="{}",
        help="JSON input object for `tool.invoke`.",
    )
    parser.add_argument(
        "--payload-json",
        default="{}",
        help="JSON payload object for protocol commands that accept a payload.",
    )
    parser.add_argument(
        "--protocol-environment",
        default="workspace",
        help="Protocol environment name for one-shot protocol commands.",
    )
    parser.add_argument(
        "--protocol-cwd",
        help="Protocol cwd for one-shot protocol commands.",
    )
    parser.add_argument(
        "--caller-id",
        default="arcanos-cli",
        help="Caller id attached to one-shot protocol commands.",
    )
    parser.add_argument(
        "--caller-type",
        default="cli",
        help="Caller type attached to one-shot protocol commands.",
    )
    parser.add_argument(
        "--caller-scopes",
        help="Comma-separated caller scopes for one-shot protocol commands.",
    )
    parser.add_argument(
        "--json",
        action="store_true",
        help="Emit deterministic JSON for one-shot diagnostic commands.",
    )
    parser.add_argument(
        "--bridge-host",
        default=DEFAULT_BRIDGE_HOST,
        help="Host for the local daemon bridge.",
    )
    parser.add_argument(
        "--bridge-port",
        type=int,
        default=DEFAULT_BRIDGE_PORT,
        help="Port for the local daemon bridge.",
    )

    try:
        import argcomplete

        argcomplete.autocomplete(parser)
    except ImportError:
        pass

    args = parser.parse_args()

    if _is_protocol_cli_command(args.command):
        raise SystemExit(_run_protocol_cli_command(args))
    if _is_doctor_cli_command(args):
        raise SystemExit(_run_doctor_cli_command(args))
    if args.command == "bridge":
        run_local_bridge(host=args.bridge_host, port=args.bridge_port)
        return
    if args.command == "context":
        # A local policy summary starts neither registry requests nor background workers.
        context = SimpleNamespace(_daemon_running=False)
        if args.json:
            summary = ui_ops.build_execution_context_summary(context)
            sys.stdout.write(json.dumps(summary, sort_keys=True))
            sys.stdout.write("\n")
            return
        context.console = Console()
        ui_ops.handle_context(context)
        raise SystemExit(0)

    # Bootstrap may contact a configured key server. Check a supplied destination first.
    # With no address, bootstrap is local and seeds the first-run template before we stop.
    if Config.BACKEND_URL:
        validate_core_client_config(exit_on_error=True, conversation=args.command != "status")
    try:
        bootstrap_credentials()
    except CredentialBootstrapError as exc:
        print(f"Credential setup failed: {exc}")
        print(f"Crash reports are saved to: {Config.CRASH_REPORTS_DIR}")
        sys.exit(1)

    validate_required_config(exit_on_error=True)
    if not Config.BACKEND_URL:
        validate_core_client_config(exit_on_error=True, conversation=args.command != "status")

    cli = ArcanosCLI()

    if args.command == "status":
        succeeded = cli.handle_status()
        sys.exit(0 if succeeded else 1)
    cli.run(debug_mode=args.debug_mode)


def _is_protocol_cli_command(command: str | None) -> bool:
    return command in {
        "context.inspect",
        "daemon.capabilities",
        "tool.describe",
        "tool.invoke",
        "tool.registry",
    }

def _is_doctor_cli_command(args: argparse.Namespace) -> bool:
    return args.command == "doctor" and args.protocol_target == "implementation"


def _build_cli_context(args: argparse.Namespace, scopes: list[str] | None = None) -> dict[str, Any]:
    resolved_scopes = scopes if scopes is not None else _resolve_protocol_caller_scopes(args)
    return {
        "environment": args.protocol_environment or "workspace",
        "cwd": args.protocol_cwd or os.getcwd(),
        "shell": os.environ.get("ComSpec") or os.environ.get("SHELL") or "unknown",
        "caller": {
            "id": args.caller_id,
            "type": args.caller_type,
            "scopes": resolved_scopes,
        },
    }


def _run_protocol_cli_command(args: argparse.Namespace) -> int:
    try:
        handler = ProtocolRuntimeHandler(load_protocol_contract(), InMemoryProtocolStateStore())
        request_id = f"cli-{uuid.uuid4().hex[:12]}"
        payload = _build_protocol_payload(args)
        response = handler.handle_request(
            {
                "protocol": "arcanos-v1",
                "requestId": request_id,
                "command": args.command,
                "context": _build_cli_context(args),
                "payload": payload,
            }
        )
    except ValueError as error:
        response = {
            "protocol": "arcanos-v1",
            "requestId": "cli-validation-error",
            "ok": False,
            "error": {
                "code": "invalid_request",
                "message": str(error),
                "retryable": False,
            },
            "meta": {
                "version": "0.1.0",
                "executedBy": "python-cli",
                "timingMs": 0,
            },
        }
    sys.stdout.write(json.dumps(response, sort_keys=True))
    sys.stdout.write("\n")
    return 0 if response.get("ok") else 1


def _run_doctor_cli_command(args: argparse.Namespace) -> int:
    handler = ProtocolRuntimeHandler(load_protocol_contract(), InMemoryProtocolStateStore())
    request_id = f"cli-{uuid.uuid4().hex[:12]}"
    response = handler.handle_request(
        {
            "protocol": "arcanos-v1",
            "requestId": request_id,
            "command": "tool.invoke",
            "context": _build_cli_context(args, scopes=["repo:read", "tools:invoke"]),
            "payload": {
                "toolId": "doctor.implementation",
                "input": {},
            },
        }
    )

    if response.get("ok"):
        output = {
            "ok": True,
            "data": response["data"]["result"],
        }
    else:
        output = {
            "ok": False,
            "error": response.get("error"),
        }

    sys.stdout.write(json.dumps(output, sort_keys=True))
    sys.stdout.write("\n")
    return 0 if response.get("ok") else 1


def _build_protocol_payload(args: argparse.Namespace) -> dict[str, Any]:
    if args.command == "tool.invoke":
        if not args.protocol_target:
            raise ValueError("tool.invoke requires a tool id, for example `arcanos tool.invoke repo.listTree`.")
        return {
            "toolId": args.protocol_target,
            "input": _parse_json_argument(args.input_json, "--input-json"),
        }
    if args.command == "tool.describe":
        if not args.protocol_target:
            raise ValueError("tool.describe requires a tool id.")
        return {"toolId": args.protocol_target}
    return _parse_json_argument(args.payload_json, "--payload-json")


def _resolve_protocol_caller_scopes(args: argparse.Namespace) -> list[str]:
    if args.caller_scopes:
        return [scope.strip() for scope in args.caller_scopes.split(",") if scope.strip()]
    scope_map = {
        "tool.invoke": ["repo:read", "tools:invoke"],
        "tool.describe": ["tools:read"],
        "tool.registry": ["tools:read"],
        "context.inspect": ["context:read"],
        "daemon.capabilities": ["runtime:read"],
    }
    return scope_map.get(args.command, [])


def _parse_json_argument(raw_value: str, flag_name: str) -> dict[str, Any]:
    try:
        parsed_value = json.loads(raw_value)
    except json.JSONDecodeError as error:
        raise ValueError(f"{flag_name} must be valid JSON: {error.msg}.") from error
    if not isinstance(parsed_value, dict):
        raise ValueError(f"{flag_name} must decode to a JSON object.")
    return parsed_value


if __name__ == "__main__":
    main()
