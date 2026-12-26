"""Recover only accepted conversations with bounded reads and protected coordinates."""

from __future__ import annotations

from dataclasses import replace
import hashlib
import threading
import time
from typing import Any, TYPE_CHECKING

from ..backend_client_models import BackendChatContinuation, BackendRequestError
from ..continuation_store import ContinuationStore, ContinuationStorageError
from ..config import Config
from ..cli_midlayer import translate
from . import state, ui_ops
from .audit import record as audit_record
from .cli_policy import redact_output
from .context import resolve_persona
from .conversation_failures import (
    INCOMPLETE_ANSWER_NOTICE, INCOMPLETE_SPEECH_PREFIX, describe_failure, pause_cause, report_failure, safe_job_reference,
)

if TYPE_CHECKING:
    from .cli import ArcanosCLI


# Kept with the protected job until delivery, so a restart still tells the user.
_INCOMPLETE = "incomplete"


def _question_label(record: dict) -> str:
    """Name the original question on one short line."""
    return state.redact_status_text(record["question"]).replace("\n", " ")[:160]


def _pause_notice(error: BackendRequestError | None) -> str:
    """Report a paused read once, with its cause."""
    return (
        f"Recovery paused: {pause_cause(error)}.\n"
        "Conversation recovery is waiting for the original job or backend and will read it again automatically."
    )


class ConversationRecovery:
    """Each foreground reads its owned jobs; one leader adopts abandoned work."""

    def __init__(self, cli: "ArcanosCLI", store: Any = None, *, clock=time.monotonic):
        """Bind protected records and a short-timeout reader to the authenticated backend."""
        self.cli = cli
        self.client = cli.backend_client
        self.identity = self.client.continuation_identity()
        self.stop_event = threading.Event()
        self.reader = self.client.continuation_reader(self.stop_event.is_set)
        self.store = store if store is not None else ContinuationStore(Config.DATA_DIR, self.identity)
        self.clock = clock
        self.wakeup = threading.Event()
        self.thread: threading.Thread | None = None
        self.schedule: dict[str, tuple[float, int]] = {}
        self.notices: dict[str, str] = {}
        self._protected_jobs: set[str] = set()
        with self.cli._conversation_state_lock():
            existing_pending = set(self.cli._pending_backend_conversations)
            try:
                self.restore()
            except BaseException:
                # A dropped controller must not pin orphan claims or let restored
                # protected work escape through the process-only resume path.
                for job_id in set(self.cli._pending_backend_conversations) - existing_pending:
                    self.cli._pending_backend_conversations.pop(job_id, None)
                try:
                    self.store.release_ownerships()
                except Exception:
                    pass  # Preserve the primary startup failure after bounded cleanup.
                raise

    def _identity_matches(self) -> bool:
        """A stored session is correlation data, never authority for a different backend."""
        try:
            return self.cli.backend_client is self.client and self.client.continuation_identity() == self.identity
        except Exception:
            return False

    def _delivery_id(self, job_id: str) -> str:
        """Namespace durable history idempotency by authenticated backend and original job."""
        return hashlib.sha256((self.identity + "\0" + job_id).encode("ascii")).hexdigest()

    def _sync_usage(self) -> None:
        """Hydrate or reconcile already-committed usage without charging a recovered turn twice."""
        for row in self.cli.memory.get_recovered_usage():
            self.cli.rate_limiter.record_recovered_request(
                row["delivery_id"], row["tokens"], row["cost"], row["created_at"],
            )

    def restore(self, *, adopt: bool = True) -> list[dict]:
        """Restore matching protected work across process IDs while retaining its original question."""
        if self.stop_event.is_set():
            return []
        # A question can be accepted while the snapshot is being read. Only a job that was
        # already known before the read can be judged retired by its absence.
        known = set(self._protected_jobs)
        records = self.store.load()
        with self.cli._conversation_state_lock():
            active = {record["job_id"] for record in records}
            for record in records:
                self.cli.rate_limiter.restore_request(self._delivery_id(record["job_id"]), record["created_at"])
            for retired in known - active:
                self.cli._pending_backend_conversations.pop(retired, None)
                self.store.release_ownership(retired)
            owned = []
            for record in records:
                if self.stop_event.is_set():
                    break
                if not self.store.owns(record["job_id"]) and (not adopt or not self.store.acquire_ownership(record["job_id"])):
                    continue
                if self.stop_event.is_set():
                    self.store.release_ownership(record["job_id"])
                    break
                owned.append(record)
                self.cli._restore_backend_conversation(
                    record["question"], BackendChatContinuation(
                        record["job_id"], record["job_read_token"], record.get("expires_at"),
                    ), record["session_id"],
                )
            self._sync_usage()
            self._protected_jobs = active | (self._protected_jobs - known)
        return owned

    def retain(self, question: str, handle: BackendChatContinuation, session_id: str) -> None:
        """Encrypt accepted coordinates before declaring automatic restart recovery available."""
        if not self._identity_matches():
            raise ContinuationStorageError("Authenticated backend recovery is unavailable.")
        if self.contains(handle.job_id):
            return
        self.store.add({
            "job_id": handle.job_id, "job_read_token": handle.job_read_token,
            "question": question, "session_id": session_id, "created_at": time.time(),
            "expires_at": handle.expires_at, "state": "pending",
            "accounted": False, "audit_recorded": False,
        }, claim_owner=not self.stop_event.is_set())
        if self.stop_event.is_set():
            self.store.release_ownership(handle.job_id)
        self._protected_jobs.add(handle.job_id)
        self.wakeup.set()

    def contains(self, job_id: str) -> bool:
        """Report only whether this accepted job has protected restart coordinates."""
        if job_id in self._protected_jobs or self.store.owns(job_id):
            return True
        try:
            return any(row["job_id"] == job_id for row in self.store.load())
        except Exception:
            return False

    def start(self) -> None:
        """Start only the read-only recovery worker; action and daemon polling are separate."""
        if self.thread is None or not self.thread.is_alive():
            self.stop_event.clear()
            self.thread = threading.Thread(target=self._run, name="conversation-recovery", daemon=True)
            self.thread.start()

    def stop(self) -> None:
        """Interrupt backoff and prevent delivery after shutdown without discarding pending work."""
        self.stop_event.set()
        self.wakeup.set()
        if self.thread is not None and self.thread is not threading.current_thread():
            self.thread.join(timeout=3)
        self.store.release_ownerships()

    def _run(self) -> None:
        """Monitor this foreground's work; the OS leader additionally adopts orphan jobs."""
        while not self.stop_event.is_set():
            try:
                with self.store.claim("__monitor__") as leader:
                    if leader:
                        while not self.stop_event.is_set():
                            self.tick()
                            self.wakeup.wait(1)
                            self.wakeup.clear()
                    else:
                        self.tick(adopt=False)
            except Exception:
                self._notice("storage", "Automatic conversation recovery is waiting for protected storage.")
            self.stop_event.wait(1)

    def _notice(self, key: str, text: str) -> None:
        """Report a state change once without reflecting credentials or untrusted error bodies."""
        if self.notices.get(key) != text and not self.stop_event.is_set():
            self.notices[key] = text
            self.cli.console.print(text, markup=False)

    def tick(self, *, adopt: bool = True) -> None:
        """Make sequential bounded reads only for due accepted records; expiry remains server-owned."""
        if not self._identity_matches():
            self._notice("identity", "Conversation recovery paused: the authenticated backend identity changed.")
            return
        records = self.restore(adopt=adopt)
        active = {record["job_id"] for record in records}
        self.schedule = {key: value for key, value in self.schedule.items() if key in active}
        self.notices = {key: value for key, value in self.notices.items() if key in active or key in ("storage", "identity")}
        for record in records:
            if self.stop_event.is_set():
                return
            job_id = record["job_id"]
            if self.clock() >= self.schedule.get(job_id, (0, 0))[0]:
                try:
                    self.recover(job_id)
                except Exception:
                    self._backoff(job_id, transient=True)
                    self._notice(job_id, "Conversation recovery is waiting for safe delivery or storage.")

    def _backoff(self, job_id: str, *, transient: bool) -> None:
        """Bound polling to one worker with per-job exponential waits capped at 30/60 seconds."""
        attempts = min(self.schedule.get(job_id, (0, 0))[1] + 1, 7)
        delay = min(60 if transient else 30, 2 ** (attempts - 1))
        self.schedule[job_id] = (self.clock() + delay, attempts)

    def resume(self, args: str) -> None:
        """Keep manual diagnostics as a single same-job read serialized with automatic delivery."""
        if not args.strip():
            jobs = ", ".join(safe_job_reference(record["job_id"]) or "[withheld]" for record in self.store.load())
            self.cli.console.print(f"Pending conversations: {jobs or 'none'}.", markup=False)
            return
        self.recover(args.strip(), manual=True)

    def recover(self, job_id: str, *, manual: bool = False) -> None:
        """Claim one accepted job before any request or delivery; never treat an arbitrary ID as work."""
        if not self._identity_matches() or self.stop_event.is_set():
            if manual:
                self.cli.console.print("Conversation recovery is paused for the current CLI or backend identity.", markup=False)
            return
        if not self.store.acquire_ownership(job_id):
            if manual:
                self.cli.console.print("This conversation belongs to another active CLI or is no longer retained.", markup=False)
            return
        with self.store.claim(job_id) as claimed:
            if not claimed:
                if manual:
                    self.cli.console.print("This job is already being recovered or is no longer retained. Use /resume to list retained jobs.", markup=False)
                return
            record = next((row for row in self.store.load() if row["job_id"] == job_id), None)
            if record is None:
                if manual:
                    self.cli.console.print("This conversation is no longer retained for recovery.", markup=False)
                return
            delivery_id = self._delivery_id(job_id)
            completed = self.cli.memory.get_recovered_conversation(delivery_id)
            if completed is None:
                response = self.reader.request_chat_job_result(BackendChatContinuation(
                    job_id, record["job_read_token"], record.get("expires_at"),
                ))
                if self.stop_event.is_set() or not self._identity_matches():
                    if manual:
                        self.cli.console.print("Conversation recovery is paused for the current CLI or backend identity.", markup=False)
                    return
                if not response.ok or response.value is None:
                    error = response.error
                    terminal = error and (
                        error.kind in ("failed", "cancelled", "expired", "unavailable", "validation")
                        or error.status_code in (401, 403)
                    )
                    if terminal:
                        self._terminal(record, error)
                    else:
                        if error and error.continuation and error.continuation.expires_at is not None:
                            self.store.update(job_id, expires_at=error.continuation.expires_at)
                        self._backoff(job_id, transient=not error or error.kind != "pending")
                        if manual:
                            message = "The original conversation job is still pending." if error and error.kind == "pending" else "The original job could not be read; its recovery is retained."
                            self.cli.console.print(message, markup=False)
                        elif not error or error.kind != "pending":
                            self._notice(job_id, _pause_notice(error))
                        elif job_id in self.notices:
                            self._notice(job_id, "Recovery resumed. The original job is still running.")
                    return
                value = response.value
                approved, show = translate(
                    record["question"], value.response_text, source="backend", presentation=value.presentation,
                )
                with self.cli._conversation_state_lock():
                    if self.stop_event.is_set() or not self._identity_matches():
                        return
                    if show and value.incomplete:
                        self.store.update(job_id, result=_INCOMPLETE)
                    self.cli.memory.record_recovered_conversation(
                        delivery_id, record["session_id"], record["question"], approved if show else "",
                        value.tokens_used, value.cost_usd, incomplete=value.incomplete,
                    )
                    self._sync_usage()
                record = self.store.update(job_id, state="recorded", accounted=True,
                                           expires_at=value.continuation_expires_at or record.get("expires_at"))
                completed = self.cli.memory.get_recovered_conversation(delivery_id)
            self._deliver(record, delivery_id, completed)

    def _deliver(self, record: dict, delivery_id: str, completed: dict) -> None:
        """Persist before display and acknowledge afterward; a crash in that gap may repeat only display."""
        if self.stop_event.is_set() or not self._identity_matches():
            return
        with self.cli._conversation_state_lock():
            if self.stop_event.is_set() or not self._identity_matches():
                return
            if not completed["displayed"]:
                if completed["ai"]:
                    self.cli.console.print(f"Answer for: {_question_label(record)}", markup=False)
                    ui_ops.speak_to_user(
                        self.cli, completed["ai"], persona=resolve_persona(self.cli),
                        user_text=record["question"], memory=self.cli.memory, filtered_text=completed["ai"],
                    )
                    self.cli._last_response = completed["ai"]
                    if record.get("result") == _INCOMPLETE:
                        self.cli._last_response = INCOMPLETE_SPEECH_PREFIX + completed["ai"]
                        self.cli.console.print(INCOMPLETE_ANSWER_NOTICE, markup=False)
                else:
                    self.cli._last_response = None
                    if Config.is_core_client():
                        self.cli.console.print(f"No answer for: {_question_label(record)}", markup=False)
                        ui_ops.report_undisplayed_answer(self.cli, withheld=True)
                    else:
                        self.cli.console.print("The completed answer was withheld by output validation.", markup=False)
                self.cli.memory.mark_recovered_displayed(delivery_id)
            state.recompute_trust_state(self.cli)
            if self.cli.memory.claim_recovered_audit(delivery_id):
                accepted = completed.get("output_accepted", bool(completed["ai"]))
                incomplete = accepted and record.get("result") == _INCOMPLETE
                reason = "response_incomplete" if incomplete else "" if accepted or not Config.is_core_client() else "response_withheld"
                audit_record("execute_unconfirmed" if incomplete else "execute_success" if accepted else "execute_failed",
                             command="conversation_recovery", source="backend", job_id=safe_job_reference(record["job_id"]),
                             conversation_id=hashlib.sha256(record["session_id"].encode()).hexdigest(),
                             trust=self.cli._trust_state.name,
                             **({"reason": reason} if reason else {}))
            self.store.remove(record["job_id"])
            self.cli._pending_backend_conversations.pop(record["job_id"], None)
            self.cli.rate_limiter.release_request(self._delivery_id(record["job_id"]))
            self.schedule.pop(record["job_id"], None)
            self.notices.pop(record["job_id"], None)

    def _terminal(self, record: dict, error: BackendRequestError) -> None:
        """Retire an authoritative terminal failure without inventing an answer or new generation."""
        with self.cli._conversation_state_lock():
            if self.stop_event.is_set() or not self._identity_matches():
                return
            failure = replace(describe_failure(error), job_id=safe_job_reference(record["job_id"]))
            self.cli.console.print(redact_output(state.redact_status_text(error.message)), markup=False)
            self.cli.console.print(f"No answer for: {_question_label(record)}", markup=False)
            report_failure(self.cli, failure)
            state.recompute_trust_state(self.cli)
            audit_record("execute_failed", command="conversation_recovery", source="backend",
                         job_id=failure.job_id, trust=self.cli._trust_state.name, reason=failure.state)
            self.store.remove(record["job_id"])
            self.cli._pending_backend_conversations.pop(record["job_id"], None)
            self.cli.rate_limiter.release_request(self._delivery_id(record["job_id"]))
