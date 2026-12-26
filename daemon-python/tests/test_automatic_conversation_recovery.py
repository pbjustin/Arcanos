"""Actual protected recovery controller, HTTP client and idempotent history boundaries."""

import io
import gc
import json
import os
from pathlib import Path
import re
import sqlite3
import subprocess
import sys
import threading
import time
from types import SimpleNamespace
from unittest.mock import MagicMock, Mock
from urllib.parse import urlsplit

import pytest
import requests
from rich.console import Console

from arcanos.backend_client import BackendApiClient
from arcanos.cli import cli as cli_module, state
from arcanos.cli.conversation_recovery import ConversationRecovery
from arcanos.cli_session import SessionContext
from arcanos.config import Config
from arcanos.continuation_store import ContinuationStorageError
from arcanos.rate_limiter import RateLimiter
from arcanos.schema import Memory
from tests.test_cli_diagnostic_audit import _execution_events

pytestmark = pytest.mark.skipif(os.name != "nt", reason="Actual Windows user-bound protected storage required")
JOB = "4a858089-b030-4596-abd2-aa0115df0001"
OTHER_JOB = "4a858089-b030-4596-abd2-aa0115df0002"
CAPABILITY = "v1." + "R" * 43
WRITING_TOKEN = "synthetic-recovery-writing-auth-1234567890"
CONTROL_TOKEN = "synthetic-recovery-control-auth-1234567890"
DAEMON_TOKEN = "synthetic-recovery-daemon-auth-1234567890"
ANSWER = "Original **complete answer**.\n\n### Audit Summary\nRequested public report — café 雪."


def _response(status, value):
    """Represent one actual client transport response without opening an external socket."""
    return SimpleNamespace(status_code=status, headers={}, text=json.dumps(value), json=lambda: value)


@pytest.mark.parametrize("boundary", ["cache", "ownership"])
def test_failed_startup_does_not_leave_restored_legacy_context_or_owner(recovery_profile, monkeypatch, boundary):
    """A failed controller cannot retain native claims or expose restored work to legacy resume."""
    make_cli, _ = recovery_profile
    original = make_cli(instance="shared-installation")
    original.handle_ask("what can u do?")
    original._conversation_recovery.stop()
    reopened = make_cli(instance="shared-installation", recovery=False)
    stores = []
    from arcanos.cli import conversation_recovery as module
    real_store = module.ContinuationStore

    def captured(*args, **kwargs):
        store = real_store(*args, **kwargs)
        stores.append(store)
        return store

    monkeypatch.setattr(module, "ContinuationStore", captured)
    monkeypatch.setattr(ConversationRecovery, "_sync_usage", lambda self: (_ for _ in ()).throw(RuntimeError("unavailable history")))
    try:
        reopened._start_conversation_recovery()
        assert reopened._conversation_recovery is None
        if boundary == "cache":
            assert JOB not in reopened._pending_backend_conversations
        else:
            contender = real_store(Config.DATA_DIR, reopened.backend_client.continuation_identity())
            stores.append(contender)
            assert contender.acquire_ownership(JOB)
    finally:
        for store in stores:
            store.release_ownerships()


def _completed(job_id=JOB, answer=ANSWER):
    """Use the existing jobs result envelope with server-owned presentation provenance."""
    return {"jobId": job_id, "status": "completed", "jobStatus": "completed", "lifecycleStatus": "completed",
            "result": {"ok": True, "presentation": "public-answer-v1", "_route": {"gptId": "arcanos-daemon"},
                       "result": {"result": answer, "tokens": 17, "cost": 0.0123, "model": "controlled-provider"}}}


def _wait_for(predicate, seconds=5):
    """Bound real worker waiting while preserving native process clocks."""
    deadline = time.monotonic() + seconds
    while not predicate() and time.monotonic() < deadline:
        time.sleep(0.02)
    assert predicate()


def test_real_sqlite_writer_contention_cannot_commit_after_worker_shutdown(recovery_profile, monkeypatch):
    """A real held WAL writer cannot outlive stop and later persist in the exited foreground."""
    make_cli, wire = recovery_profile
    cli = make_cli(monitor_clock=time.monotonic)
    cli.handle_ask("original question")
    wire["states"][JOB] = ["completed"]
    database = cli.memory._recovery_history(create=True)
    entered_write = threading.Event()
    original_connection = database._conn

    def observed_connection():
        """Observe the real BEGIN before SQLite waits for the other writer's lock."""
        connection = original_connection()
        connection.set_trace_callback(
            lambda sql: entered_write.set() if sql == "BEGIN IMMEDIATE" else None
        )
        return connection

    monkeypatch.setattr(database, "_conn", observed_connection)
    blocker = sqlite3.connect(str(Config.HISTORY_DB_PATH))
    blocker.execute("BEGIN IMMEDIATE")
    controller = cli._conversation_recovery
    controller.start()
    try:
        assert entered_write.wait(5), "The worker never reached the actual SQLite writer contention"
        started = time.monotonic()
        controller.stop()
        stop_seconds = time.monotonic() - started
        stopped_at_return = not controller.thread.is_alive()
        assert cli.memory.get_statistics()["total_requests"] == 0
    finally:
        blocker.rollback()
        blocker.close()
        controller.thread.join(6)

    assert stopped_at_return, f"Recovery worker remained alive after stop returned ({stop_seconds:.3f}s)"
    assert stop_seconds < 3
    assert cli.memory.get_statistics()["total_requests"] == 0
    assert cli.rate_limiter.tokens_today == 0
    assert ANSWER not in cli.console.file.getvalue()
    assert len(controller.store.load()) == 1
    assert wire["posts"] == wire["providers"] == wire["gets"] == 1

    # Once contention ends, a fresh foreground may recover only this accepted job.
    restarted = make_cli(instance="fresh-after-contention")
    restarted._conversation_recovery.tick()
    _assert_saved_once(restarted)
    assert wire["posts"] == wire["providers"] == 1
    assert wire["gets"] == 2


def test_real_sqlite_exclusive_reader_contention_cannot_outlive_shutdown(recovery_profile, monkeypatch):
    """The lazy read-only schema probe uses the same bounded recovery busy wait."""
    from arcanos import schema
    from arcanos.agentic.history_db import HistoryDB

    make_cli, wire = recovery_profile
    cli = make_cli(monitor_clock=time.monotonic)
    cli.handle_ask("original question")
    wire["states"][JOB] = ["completed"]
    HistoryDB(Config.HISTORY_DB_PATH)
    gc.collect()
    assert cli.memory._recovery_db is None
    blocker = sqlite3.connect(str(Config.HISTORY_DB_PATH))
    blocker.execute("PRAGMA locking_mode=EXCLUSIVE")
    blocker.execute("BEGIN EXCLUSIVE")
    entered_read = threading.Event()
    original_connect = sqlite3.connect

    class ObservedReadConnection(sqlite3.Connection):
        """Signal immediately before the real schema prepare/read can wait on the exclusive owner."""

        def execute(self, sql, parameters=()):
            if "FROM sqlite_master" in sql:
                entered_read.set()
            return super().execute(sql, parameters)

    def observed_connection(*args, **kwargs):
        """Observe only the actual read-only schema SELECT, retaining the real connection."""
        if kwargs.get("uri"):
            kwargs["factory"] = ObservedReadConnection
        return original_connect(*args, **kwargs)

    monkeypatch.setattr(schema.sqlite3, "connect", observed_connection)
    controller = cli._conversation_recovery
    controller.start()
    try:
        assert entered_read.wait(5), "The worker never attempted the actual read-only schema probe"
        started = time.monotonic()
        controller.stop()
        stop_seconds = time.monotonic() - started
        stopped_at_return = not controller.thread.is_alive()
    finally:
        blocker.rollback()
        blocker.close()
        controller.thread.join(6)
    assert stopped_at_return, f"Recovery reader remained alive after stop returned ({stop_seconds:.3f}s)"
    assert stop_seconds < 3
    assert cli.memory.get_statistics()["total_requests"] == 0
    assert wire["posts"] == wire["providers"] == 1
    assert wire["gets"] == 0
    assert len(controller.store.load()) == 1
    restarted = make_cli(instance="fresh-after-reader-contention")
    restarted._conversation_recovery.tick()
    _assert_saved_once(restarted)
    assert wire["posts"] == wire["providers"] == wire["gets"] == 1


@pytest.fixture(params=["hybrid", "core"])
def recovery_profile(tmp_path, monkeypatch, request):
    """Isolate actual history/protection paths and all provider/action-adjacent configuration.

    Every recovery guarantee holds for the Core client as well as the earlier modes.
    """
    chat_path = "/gpt/arcanos-core" if request.param == "core" else "/gpt/arcanos-daemon"
    for name, value in {
        "BACKEND_ROUTING_MODE": request.param,
        "DATA_DIR": tmp_path, "MEMORY_FILE": tmp_path / "memory.json", "HISTORY_DB_PATH": tmp_path / "history.db",
        "DEBUG_LOG_PATH": tmp_path / "debug.log", "LOG_DIR": tmp_path / "logs",
        "CONTROL_PLANE_ACCESS_TOKEN": CONTROL_TOKEN, "DAEMON_ACCESS_TOKEN": DAEMON_TOKEN,
        "BACKEND_ALLOW_GPT_ID_AUTH": False, "BACKEND_FALLBACK_TO_LOCAL": True,
        "AGENTIC_ENABLED": False, "STREAM_RESPONSES": False, "SPEAK_RESPONSES": False,
        "BACKEND_SEND_UPDATES": False, "REPO_INDEX_ENABLED": False, "SHOW_STATS": False,
        "CONVERSATION_RECOVERY_ENABLED": True,
    }.items():
        monkeypatch.setattr(Config, name, value)
    monkeypatch.setattr(cli_module.memory_ops, "update_short_term_summary", lambda *_: None)
    monkeypatch.setattr(cli_module.local_ops, "perform_local_conversation", lambda *_: pytest.fail("Recovery must not invoke fallback inference"))
    wire = {"posts": 0, "providers": 0, "gets": 0, "requests": [], "states": {}, "jobs": {}, "fault": None,
            "clock": [0.0], "response_answer": ANSWER, "immediate": False, "maximum_read_timeout": 2}
    request_lock = threading.Lock()
    controllers = []

    def sender(method, url, **options):
        """Count every generation/result operation and enforce fixed-header capabilities."""
        path = urlsplit(url).path
        with request_lock:
            wire["requests"].append((method, path))
            if path == "/system-state":
                assert options["headers"].get("Authorization") == "Bearer " + CONTROL_TOKEN
                return _response(200, {"mode": "system_state", "intent": {"intentId": None},
                                       "routing": {"preferred": "backend"},
                                       "backend": {"connected": True, "registryAvailable": True},
                                       "stateFreshness": {"intent": "unknown", "backend": "fresh"},
                                       "generatedAt": "2026-11-05T00:00:00Z"})
            if path == "/api/daemon/registry":
                assert options["headers"].get("x-arcanos-daemon-token") == DAEMON_TOKEN
                return _response(200, {"version": 1, "updatedAt": "2026-11-05T00:00:00Z", "endpoints": [],
                                       "modules": [], "daemonTools": [], "core": []})
            if path == chat_path:
                assert method == "post"
                wire["posts"] += 1
                wire["providers"] += 1
                if wire["immediate"]:
                    envelope = {
                        "ok": True, "gptId": "arcanos-core", "action": "query", "result": ANSWER,
                        "activeModel": "fixture-model", "_route": {"gptId": "arcanos-core", "module": "ARCANOS:CORE"},
                    } if request.param == "core" else {"response": ANSWER}
                    return _response(200, {**envelope, "presentation": "public-answer-v1", "tokens": 17, "cost": 0.0123})
                job_id = JOB if wire["posts"] == 1 else OTHER_JOB
                wire["jobs"][job_id] = options["json"]["prompt"]
                wire["states"].setdefault(job_id, ["pending", "completed"])
                return _response(202, {"ok": True, "status": "queued", "jobId": job_id, "result": {},
                                       "poll": f"/jobs/{job_id}/result", "jobReadToken": CAPABILITY,
                                       "jobReadTokenHeader": "x-arcanos-job-read-token"})
            if path.startswith("/jobs/"):
                assert method == "get" and options["json"] is None
                timeouts = options["timeout"] if isinstance(options["timeout"], tuple) else (options["timeout"],)
                assert all(0 < value <= wire["maximum_read_timeout"] for value in timeouts)
                if "stream" in options:
                    assert options["stream"] is True
                assert options["headers"].get("x-arcanos-job-read-token") == CAPABILITY
                assert not options["headers"].get("x-arcanos-daemon-token")
                assert CAPABILITY not in url
                wire["gets"] += 1
                if wire["fault"] == "offline":
                    raise requests.ConnectionError("synthetic offline " + CAPABILITY)
                if wire["fault"] == "slow":
                    raise requests.ReadTimeout("synthetic slow backend")
                if wire["fault"] in (401, 403, 503):
                    return _response(wire["fault"], {"error": CAPABILITY})
                job_id = path.split("/")[2]
                states = wire["states"].setdefault(job_id, ["completed"])
                status = states.pop(0) if len(states) > 1 else states[0]
                if status == "empty":
                    return _response(200, {})
                if status in ("completed", "completed_incomplete", "completed_reduced"):
                    result = _completed(job_id, wire["response_answer"])
                    if status == "completed_incomplete":
                        result["result"]["result"]["finish_reason"] = "length"
                    if status == "completed_reduced":
                        result["result"]["result"].update(
                            timeoutKind="pipeline_timeout", degradedModeReason="arcanos_core_pipeline_timeout_direct_answer",
                        )
                    return _response(200, result)
                if status == "completed_oversized":
                    return _response(200, {**_completed(job_id), "result": '{"ok":true,"result":"Orig', "truncated": True})
                if status == "unreadable":
                    return _response(200, {"result": "", "truncated": True})
                if status == "lost":
                    return _response(200, {"jobId": job_id, "status": "failed", "jobStatus": "completed",
                                           "error": {"code": "JOB_RESULT_UNAVAILABLE"}, "result": None})
                return _response(200, {"jobId": job_id, "status": "failed" if status == "cancelled" else status,
                                       "jobStatus": "cancelled" if status == "cancelled" else status,
                                       "result": None})
        raise AssertionError("Unexpected operation outside the recovery fixture")

    def make_cli(instance="first-process", base_url="https://recovery.example.invalid", credential=WRITING_TOKEN,
                 *, monitor_clock=None, recovery=True):
        """Construct actual CLI services without installed profiles, devices or daemon threads."""
        cli = cli_module.ArcanosCLI.__new__(cli_module.ArcanosCLI)
        cli.console = Console(file=io.StringIO(), width=220, color_system=None, force_terminal=False)
        cli.backend_client = BackendApiClient(base_url, lambda: credential, timeout_seconds=5,
                                             request_sender=sender, daemon_access_token_provider=lambda: DAEMON_TOKEN)
        state.initialize_runtime_state(cli)
        cli.instance_id, cli.client_id = instance, "automatic-recovery-fixture"
        cli.session = SessionContext(session_id=instance)
        cli.memory = Memory(Config.MEMORY_FILE)
        cli.rate_limiter = RateLimiter()
        cli.audio = MagicMock()
        cli._append_activity = MagicMock()
        cli._last_response = None
        cli._conversation_recovery = None
        cli.system_prompt = state.build_system_prompt(cli)
        if recovery:
            controller = ConversationRecovery(cli, clock=monitor_clock or (lambda: wire["clock"][0]))
            cli._conversation_recovery = controller
            controllers.append(controller)
        return cli

    yield make_cli, wire
    for controller in controllers:
        controller.stop()


def _assert_saved_once(cli, question="original question", answer=ANSWER):
    """Check visible history, durable accounting and local quota hydration agree exactly once."""
    rows = cli.memory.get_recent_conversations()
    assert len(rows) == 1 and rows[0]["user"] == question and rows[0]["ai"] == answer
    assert cli.memory.get_statistics()["total_requests"] == 1
    assert cli.memory.get_statistics()["total_tokens"] == 17
    assert cli.memory.get_statistics()["total_cost"] == pytest.approx(0.0123)
    assert cli.rate_limiter.tokens_today == 17
    assert cli.rate_limiter.cost_today == pytest.approx(0.0123)


def test_default_worker_automatically_delivers_original_answer_without_resume(recovery_profile):
    """The background controller observes pending then completion without any manual command."""
    make_cli, wire = recovery_profile
    cli = make_cli(monitor_clock=time.monotonic)
    cli._conversation_recovery.start()
    cli.handle_ask("original question")
    _wait_for(lambda: cli.memory.get_statistics()["total_requests"] == 1 and not cli._conversation_recovery.store.load())
    cli._conversation_recovery.stop()
    assert wire["posts"] == wire["providers"] == 1
    assert wire["gets"] == 2
    _assert_saved_once(cli)
    assert ANSWER in cli.console.file.getvalue()
    cli.audio.speak.assert_not_called()


def test_immediate_http200_keeps_existing_delivery_behavior(recovery_profile):
    """Synchronous answers display once without creating a protected pending record."""
    make_cli, wire = recovery_profile
    cli = make_cli()
    wire["immediate"] = True
    cli.handle_ask("ordinary immediate question")
    assert wire["posts"] == wire["providers"] == 1 and wire["gets"] == 0
    assert cli._conversation_recovery.store.load() == []
    assert cli.memory.get_recent_conversations()[0]["user"] == "ordinary immediate question"
    assert ANSWER in cli.console.file.getvalue()


def test_fresh_cli_identity_restores_original_conversation_and_delivers_once(recovery_profile):
    """Restart recovery anchors to user/backend identity rather than the previous process ID."""
    make_cli, wire = recovery_profile
    first = make_cli()
    first.handle_ask("original question")
    first._conversation_recovery.tick()
    assert wire["gets"] == 1
    first._conversation_recovery.stop()
    restarted = make_cli(instance="fresh-process-after-restart", monitor_clock=time.monotonic)
    restarted._conversation_recovery.start()
    _wait_for(lambda: restarted.memory.get_statistics()["total_requests"] == 1 and not restarted._conversation_recovery.store.load())
    restarted._conversation_recovery.stop()
    _assert_saved_once(restarted)
    record = restarted.memory.get_recovered_conversation(restarted._conversation_recovery._delivery_id(JOB))
    assert record["session_id"] == "first-process"
    again = make_cli(instance="another-new-process")
    again._conversation_recovery.tick()
    _assert_saved_once(again)
    assert wire["posts"] == wire["providers"] == 1 and wire["gets"] == 2


@pytest.mark.parametrize("fault", ["offline", 503])
def test_offline_and_503_reads_back_off_without_fallback_or_new_generation(recovery_profile, fault):
    """Transient failures retain protected work and cap automatic polling at sixty seconds."""
    make_cli, wire = recovery_profile
    cli = make_cli()
    cli.handle_ask("original question")
    controller = cli._conversation_recovery
    wire["fault"] = fault
    for expected in range(1, 10):
        controller.tick()
        assert wire["gets"] == expected
        for _ in range(5):
            controller.tick()
        assert wire["gets"] == expected
        due, _ = controller.schedule[JOB]
        assert 0 < due - wire["clock"][0] <= 60
        wire["clock"][0] = due
    assert len(controller.store.load()) == 1
    wire["fault"] = None
    wire["states"][JOB] = ["completed"]
    controller.tick()
    _assert_saved_once(cli)
    assert wire["posts"] == wire["providers"] == 1
    assert CAPABILITY not in cli.console.file.getvalue()


def test_empty_http200_result_retains_original_job_for_later_completion(recovery_profile):
    """A malformed empty response is retryable, rather than authoritative job absence."""
    make_cli, wire = recovery_profile
    cli = make_cli()
    cli.handle_ask("original question")
    wire["states"][JOB] = ["empty", "completed"]
    controller = cli._conversation_recovery
    controller.tick()
    assert len(controller.store.load()) == 1
    assert cli.memory.get_recent_conversations() == []
    assert cli.memory.get_statistics()["total_requests"] == 0
    assert wire["posts"] == wire["providers"] == wire["gets"] == 1
    wire["clock"][0] = controller.schedule[JOB][0]
    controller.tick()
    _assert_saved_once(cli)
    assert controller.store.load() == []
    assert wire["posts"] == wire["providers"] == 1
    assert wire["gets"] == 2
    assert ANSWER in cli.console.file.getvalue()


@pytest.mark.parametrize("terminal,word", [("expired", "expired"), ("cancelled", "cancelled"),
                                         ("failed", "failed"), ("not_found", "unavailable"),
                                         ("lost", "no retained output"),
                                         ("completed_incomplete", "no valid complete answer")])
def test_authoritative_terminal_results_retire_without_invented_answer(recovery_profile, terminal, word, capsys):
    """Expired, denied, failed and genuinely lost output remain truthful terminal outcomes."""
    make_cli, wire = recovery_profile
    cli = make_cli()
    cli.handle_ask("original question")
    wire["states"][JOB] = [terminal]
    capsys.readouterr()
    cli._conversation_recovery.tick()
    assert word in cli.console.file.getvalue().lower()
    assert cli._conversation_recovery.store.load() == []
    assert cli.memory.get_recent_conversations() == []
    assert cli.memory.get_statistics()["total_requests"] == 0
    assert '"event": "execute_success"' not in capsys.readouterr().out
    assert wire["posts"] == wire["providers"] == wire["gets"] == 1


@pytest.mark.parametrize("status", [401, 403])
def test_authorization_failure_never_refreshes_or_retries_generation(recovery_profile, status):
    """Denied job access is terminal without borrowing another credential or refreshing auth."""
    make_cli, wire = recovery_profile
    cli = make_cli()
    cli.handle_ask("original question")
    wire["fault"] = status
    cli._conversation_recovery.tick()
    assert cli._conversation_recovery.store.load() == []
    assert cli.memory.get_recent_conversations() == []
    assert wire["posts"] == wire["providers"] == wire["gets"] == 1
    assert CAPABILITY not in cli.console.file.getvalue()


def test_duplicate_controllers_cannot_read_a_live_owners_job(recovery_profile):
    """Two CLI controllers cannot both poll the same accepted job."""
    make_cli, wire = recovery_profile
    first = make_cli()
    first.handle_ask("original question")
    wire["states"][JOB] = ["pending"]
    second = make_cli(instance="second-live-process")
    first._conversation_recovery.start()
    second._conversation_recovery.start()
    _wait_for(lambda: wire["gets"] == 1)
    time.sleep(0.1)
    second._conversation_recovery.stop()
    first._conversation_recovery.stop()
    assert wire["gets"] == 1
    assert wire["posts"] == wire["providers"] == 1
    assert first.memory.get_recent_conversations() == []


def test_unwritable_recovery_store_retains_process_private_manual_fallback(recovery_profile, monkeypatch):
    """A failed protected write keeps the original in-memory handle usable without generation."""
    make_cli, wire = recovery_profile
    cli = make_cli()

    def unavailable(*_args, **_kwargs):
        """Fail persistence without placing the capability in an exception message."""
        raise ContinuationStorageError("Protected continuation storage is unavailable.")

    monkeypatch.setattr(cli._conversation_recovery.store, "add", unavailable)
    cli.handle_ask("original question")
    assert "manual /resume recovery" in cli.console.file.getvalue()
    assert cli._conversation_recovery.store.load() == []
    wire["states"][JOB] = ["completed"]
    wire["maximum_read_timeout"] = 5  # Existing explicit manual read uses the original client's bound.
    cli.handle_resume(JOB)
    _assert_saved_once(cli)
    assert wire["posts"] == wire["providers"] == wire["gets"] == 1
    assert CAPABILITY not in cli.console.file.getvalue()


def test_post_commit_unlock_fault_cannot_duplicate_history_after_process_restart(recovery_profile, monkeypatch):
    """An ambiguously returned DPAPI commit must still use the durable delivery ledger."""
    import msvcrt
    from arcanos import continuation_store as storage
    make_cli, wire = recovery_profile
    cli = make_cli()
    controller = cli._conversation_recovery
    replace, native_locking = storage._atomic_replace, msvcrt.locking
    fault = {"armed": False, "triggered": False, "fd": None}

    def committed(source, destination):
        """Commit real protected bytes before arming the one-off native unlock failure."""
        replace(source, destination)
        fault["armed"] = True

    def locking(fd, mode, size):
        """Simulate a cleanup error after successful acceptance persistence, once only."""
        if mode == msvcrt.LK_UNLCK and fault["armed"] and not fault["triggered"]:
            fault.update(triggered=True, fd=fd)
            raise OSError("Synthetic post-commit unlock failure")
        return native_locking(fd, mode, size)

    monkeypatch.setattr(storage, "_atomic_replace", committed)
    monkeypatch.setattr(msvcrt, "locking", locking)
    try:
        cli.handle_ask("original question")
        assert fault["triggered"]
        wire["states"][JOB] = ["completed"]
        wire["maximum_read_timeout"] = 5  # The legacy fallback has the original client's bound.
        cli.handle_resume(JOB)
        _assert_saved_once(cli)
        assert wire["posts"] == wire["providers"] == wire["gets"] == 1
    finally:
        # Simulate the process-exit release even on the unfixed implementation;
        # the restarted child must observe exactly the durable on-disk evidence.
        local = storage._THREAD_LOCKS[(str(controller.store.lock_path).casefold(), 0)]
        if local.locked():
            os.close(fault["fd"])
            local.release()
    command = r'''
import io,json,os,sys
from contextlib import redirect_stdout
from pathlib import Path
import re
with redirect_stdout(io.StringIO()):
    profile=Path(sys.argv[2])
    os.environ.update(DATA_DIR=str(profile),MEMORY_FILE=str(profile/'memory.json'),LOG_DIR=str(profile/'logs'),HISTORY_DB_PATH=str(profile/'history.db'))
    sys.path.insert(0,sys.argv[1])
    import arcanos.env as runtime_env
    runtime_env._BOOTSTRAPPED=True
    runtime_env._BASE_DIR=profile
    from types import SimpleNamespace
    from pytest import MonkeyPatch
    from tests.test_automatic_conversation_recovery import recovery_profile
    patch=MonkeyPatch()
    fixture=recovery_profile.__wrapped__(profile,patch,SimpleNamespace(param=sys.argv[3]))
    make_cli,wire=next(fixture)
    cli=make_cli(instance='actual-fresh-process-after-unlock-fault')
    cli._conversation_recovery.tick()
    receipt={'pid':os.getpid(),'gets':wire['gets'],'posts':wire['posts'],'providers':wire['providers'],
             'history_count':len(cli.memory.get_recent_conversations()),'statistics':cli.memory.get_statistics(),
             'quota_tokens':cli.rate_limiter.tokens_today,'quota_cost':cli.rate_limiter.cost_today}
    try:
        next(fixture)
    except StopIteration:
        pass
    patch.undo()
print(json.dumps(receipt))
'''
    child = subprocess.run([sys.executable, "-B", "-c", command, str(Path(__file__).resolve().parents[1]), str(Config.DATA_DIR), Config.BACKEND_ROUTING_MODE],
                           capture_output=True, text=True, timeout=20, creationflags=subprocess.CREATE_NO_WINDOW)
    assert child.returncode == 0 and child.stderr == ""
    result = json.loads(child.stdout)
    assert result["pid"] != os.getpid()
    assert result["gets"] == result["posts"] == result["providers"] == 0
    assert result["history_count"] == result["statistics"]["total_requests"] == 1
    assert result["statistics"]["total_tokens"] == result["quota_tokens"] == 17
    assert result["statistics"]["total_cost"] == result["quota_cost"] == pytest.approx(0.0123)
    assert CAPABILITY not in child.stdout + child.stderr + cli.console.file.getvalue()


def test_owned_ambiguous_commit_cannot_fall_back_when_snapshot_read_fails(recovery_profile, monkeypatch):
    """A protected native claim remains authoritative during a subsequent snapshot outage."""
    import msvcrt
    from arcanos import continuation_store as storage
    make_cli, wire = recovery_profile
    cli = make_cli()
    controller = cli._conversation_recovery
    replace, native_locking = storage._atomic_replace, msvcrt.locking
    fault = {"armed": False, "triggered": False}

    def committed(source, destination):
        """Arm only after a real DPAPI snapshot has been durably replaced."""
        replace(source, destination)
        fault["armed"] = True

    def locking(fd, mode, size):
        """Make acceptance return ambiguously without undoing its protected owner."""
        if mode == msvcrt.LK_UNLCK and fault["armed"] and not fault["triggered"]:
            fault["triggered"] = True
            raise OSError("Synthetic post-commit unlock failure")
        return native_locking(fd, mode, size)

    monkeypatch.setattr(storage, "_atomic_replace", committed)
    monkeypatch.setattr(msvcrt, "locking", locking)
    cli.handle_ask("original question")
    assert fault["triggered"] and controller.store.owns(JOB)
    assert JOB not in controller._protected_jobs
    wire["states"][JOB] = ["completed"]
    wire["maximum_read_timeout"] = 5  # Expose an erroneous legacy read as a history violation.

    def unavailable():
        """Reject one phase of protected reads without disclosing its private coordinates."""
        raise ContinuationStorageError("Protected continuation storage is unavailable.")

    with monkeypatch.context() as failure:
        failure.setattr(controller.store, "load", unavailable)
        cli.handle_resume(JOB)
    controller.tick()
    assert cli.memory.data["conversations"] == []
    _assert_saved_once(cli)
    assert wire["posts"] == wire["providers"] == wire["gets"] == 1


@pytest.mark.parametrize("fault", ["before_commit", "after_commit", "partial_render"])
def test_restart_after_history_or_terminal_failure_keeps_one_turn_and_one_charge(recovery_profile, monkeypatch, fault):
    """Crashes can repeat display but cannot duplicate committed history, audit or accounting."""
    make_cli, wire = recovery_profile
    first = make_cli()
    first.handle_ask("original question")
    wire["states"][JOB] = ["completed"]
    original_record = first.memory.record_recovered_conversation

    def failed_record(*args, **kwargs):
        """Simulate process loss on either side of the atomic completion-history commit."""
        if fault == "after_commit":
            original_record(*args, **kwargs)
        raise RuntimeError("synthetic history process loss")

    def partial_render(*args, **kwargs):
        """Fail after real terminal output begins; restart may repeat these initial bytes."""
        first.console.print(ANSWER[:20], markup=False)
        raise RuntimeError("synthetic interrupted terminal output")

    with monkeypatch.context() as patch:
        if fault == "partial_render":
            patch.setattr(cli_module.ui_ops, "speak_to_user", partial_render)
        else:
            patch.setattr(first.memory, "record_recovered_conversation", failed_record)
        first._conversation_recovery.tick()
    assert len(first._conversation_recovery.store.load()) == 1
    # Ending the original foreground releases its OS ownership claim. A second
    # live controller is not a process restart until that boundary is crossed.
    first._conversation_recovery.stop()
    restarted = make_cli(instance="fresh-process-after-crash")
    restarted._conversation_recovery.tick()
    restarted._conversation_recovery.tick()
    _assert_saved_once(restarted)
    assert wire["posts"] == wire["providers"] == 1
    assert wire["gets"] == (2 if fault == "before_commit" else 1)
    with sqlite3.connect(Config.HISTORY_DB_PATH) as connection:
        assert connection.execute("SELECT COUNT(*) FROM conversation_deliveries").fetchone()[0] == 1
        assert connection.execute("SELECT COUNT(*) FROM policy_events WHERE event='conversation.completed'").fetchone()[0] == 1
        rows = connection.execute("SELECT session_id,user_text,answer_text FROM conversation_deliveries").fetchall()
        assert all(CAPABILITY not in str(row) for row in rows)


def test_sql_transaction_rolls_back_history_and_usage_together(recovery_profile, monkeypatch):
    """A crash during the durable completion transaction leaves no partial history or usage."""
    make_cli, wire = recovery_profile
    cli = make_cli()
    cli.handle_ask("original question")
    wire["states"][JOB] = ["completed"]
    db = cli.memory._recovery_history(create=True)

    class InterruptedConnection(sqlite3.Connection):
        """Inject failure after turn/totals writes but before the durable audit insert."""

        def execute(self, statement, parameters=()):
            """Force the existing SQLite transaction context to roll all earlier writes back."""
            if "INSERT INTO policy_events" in statement:
                raise sqlite3.OperationalError("synthetic interrupted transaction " + CAPABILITY)
            return super().execute(statement, parameters)

    def interrupted_connection():
        """Keep actual SQLite semantics while substituting the one failure-injection connection."""
        return sqlite3.connect(str(Config.HISTORY_DB_PATH), factory=InterruptedConnection)

    with monkeypatch.context() as patch:
        patch.setattr(db, "_conn", interrupted_connection)
        cli._conversation_recovery.tick()
    assert cli.memory.get_statistics()["total_requests"] == 0
    assert cli.memory.get_recent_conversations() == []
    wire["clock"][0] = cli._conversation_recovery.schedule[JOB][0]
    cli._conversation_recovery.tick()
    _assert_saved_once(cli)
    assert wire["gets"] == 2 and wire["posts"] == wire["providers"] == 1
    assert CAPABILITY not in cli.console.file.getvalue()


@pytest.mark.parametrize("change", ["backend", "credential", "tamper"])
def test_restart_rejects_foreign_backend_or_tampered_coordinates_without_job_reads(recovery_profile, change):
    """Only matching authenticated backend coordinates can trigger automatic result reads."""
    make_cli, wire = recovery_profile
    first = make_cli()
    first.handle_ask("original question")
    if change == "tamper":
        ciphertext = bytearray(first._conversation_recovery.store.path.read_bytes())
        ciphertext[-20] ^= 0x40
        first._conversation_recovery.store.path.write_bytes(ciphertext)
        with pytest.raises(ContinuationStorageError):
            make_cli(instance="new-process-with-corrupt-store")
    else:
        kwargs = {"base_url": "https://another-backend.example.invalid"} if change == "backend" else {"credential": "synthetic-different-writing-auth-1234567890"}
        other = make_cli(instance="new-process-with-different-authority", **kwargs)
        other._conversation_recovery.tick()
        assert other._conversation_recovery.store.load() == []
    assert wire["gets"] == 0
    assert wire["posts"] == wire["providers"] == 1


def test_two_pending_questions_remain_isolated_and_secrets_stay_out_of_history(recovery_profile):
    """Resolve multiple original requests independently without leaking encrypted coordinates."""
    make_cli, wire = recovery_profile
    cli = make_cli()
    cli.handle_ask("first question")
    cli.handle_ask("second question")
    wire["states"][JOB] = ["completed"]
    wire["states"][OTHER_JOB] = ["completed"]
    wire["response_answer"] = ANSWER + "\nSynthetic sensitive capability " + CAPABILITY
    cli._conversation_recovery.tick()
    cli._conversation_recovery.tick()
    assert wire["posts"] == wire["providers"] == wire["gets"] == 2
    assert [row["user"] for row in cli.memory.get_recent_conversations()] == ["first question", "second question"]
    assert cli.memory.get_statistics()["total_requests"] == 2
    assert cli.rate_limiter.tokens_today == 34
    for path in Config.DATA_DIR.rglob("*"):
        if path.is_file():
            assert CAPABILITY.encode() not in path.read_bytes()
    assert CAPABILITY not in cli.console.file.getvalue()


def test_a_restored_job_matching_a_credential_is_not_printed_audited_or_read(recovery_profile, monkeypatch, capsys):
    make_cli, wire = recovery_profile
    cli = make_cli()
    cli.handle_ask("original question")
    assert cli._conversation_recovery.contains(JOB)
    # An older client may already have retained these coordinates.
    monkeypatch.setattr(Config, "CONTROL_PLANE_ACCESS_TOKEN", JOB)
    cli.console.file.seek(0)
    cli.console.file.truncate(0)
    capsys.readouterr()
    cli.handle_resume()
    cli._conversation_recovery.resume("")
    cli.handle_resume(JOB)
    assert JOB not in cli.console.file.getvalue() + capsys.readouterr().out
    assert wire["gets"] == 0 and wire["posts"] == wire["providers"] == 1


@pytest.mark.parametrize("paused", ["identity", "stopped"])
def test_manual_resume_reports_paused_recovery_without_reading(recovery_profile, paused):
    """A diagnostic command must explain a denied read without revealing credentials."""
    make_cli, wire = recovery_profile
    cli = make_cli()
    cli.handle_ask("original question")
    if paused == "identity":
        cli.backend_client._token_provider = lambda: "synthetic-changed-writing-authority-1234567890"
    else:
        cli._conversation_recovery.stop()
    cli.console.file.seek(0)
    cli.console.file.truncate(0)
    cli.handle_resume(JOB)
    assert "paused" in cli.console.file.getvalue().lower()
    assert CAPABILITY not in cli.console.file.getvalue()
    assert wire["gets"] == 0 and wire["posts"] == wire["providers"] == 1
    assert len(cli._conversation_recovery.store.load()) == 1


def test_manual_resume_reports_busy_job_without_duplicate_read(recovery_profile):
    """An already claimed original job gives feedback without launching another read."""
    make_cli, wire = recovery_profile
    cli = make_cli()
    cli.handle_ask("original question")
    cli.console.file.seek(0)
    cli.console.file.truncate(0)
    with cli._conversation_recovery.store.claim(JOB) as claimed:
        assert claimed
        cli.handle_resume(JOB)
    assert "already being recovered" in cli.console.file.getvalue()
    assert wire["gets"] == 0 and wire["posts"] == wire["providers"] == 1
    assert cli.memory.get_recent_conversations() == []


def test_manual_resume_reports_record_that_disappears_after_claim(recovery_profile, monkeypatch):
    """A retired record is not silently represented as pending or completed work."""
    make_cli, wire = recovery_profile
    cli = make_cli()
    cli.handle_ask("original question")
    monkeypatch.setattr(cli._conversation_recovery.store, "load", lambda: [])
    cli.console.file.seek(0)
    cli.console.file.truncate(0)
    cli.handle_resume(JOB)
    assert "no longer retained" in cli.console.file.getvalue()
    assert wire["gets"] == 0 and wire["posts"] == wire["providers"] == 1
    assert cli.memory.get_recent_conversations() == []


def test_every_manual_resume_reports_still_pending_result(recovery_profile):
    """Only automatic monitoring deduplicates notices; each explicit read gets a status."""
    make_cli, wire = recovery_profile
    cli = make_cli()
    cli.handle_ask("original question")
    wire["states"][JOB] = ["pending"]
    for expected_reads in (1, 2):
        cli.console.file.seek(0)
        cli.console.file.truncate(0)
        cli.handle_resume(JOB)
        assert "still pending" in cli.console.file.getvalue()
        assert wire["gets"] == expected_reads
        assert cli.memory.get_recent_conversations() == []
    assert wire["posts"] == wire["providers"] == 1


def test_a_question_accepted_during_a_snapshot_read_stays_with_its_console(recovery_profile, monkeypatch):
    """A stale snapshot cannot retire newer work and hand its answer to another console."""
    make_cli, wire = recovery_profile
    cli = make_cli()
    controller = cli._conversation_recovery
    _accept_during_snapshot_read(cli, monkeypatch)
    assert controller.restore() == []
    assert controller.store.owns(JOB)
    assert JOB in cli._pending_backend_conversations
    wire["states"][JOB] = ["completed"]
    # A console that is not the recovery leader delivers only work that it still owns.
    controller.tick(adopt=False)
    _assert_saved_once(cli)
    assert wire["posts"] == wire["gets"] == 1


def test_that_question_is_still_retired_when_another_console_finishes_it(recovery_profile, monkeypatch):
    """Surviving the race must not leave a pending entry that nothing can remove."""
    make_cli, _ = recovery_profile
    cli = make_cli()
    controller = cli._conversation_recovery
    _accept_during_snapshot_read(cli, monkeypatch)
    controller.restore()
    controller.store.remove(JOB)
    controller.restore()
    assert cli._pending_backend_conversations == {}


def _accept_during_snapshot_read(cli, monkeypatch):
    """Reproduce the foreground accepting a job between the worker's read and its lock."""
    controller = cli._conversation_recovery
    read_snapshot = controller.store.load

    def accept_after_reading():
        records = read_snapshot()
        monkeypatch.setattr(controller.store, "load", read_snapshot)
        cli.handle_ask("original question")
        return records

    monkeypatch.setattr(controller.store, "load", accept_after_reading)


@pytest.mark.parametrize(("outcome", "state", "report"), [
    ("failed", "generation_failed", "Generation failed: The backend accepted the question, but its job failed without an answer.\n"),
    ("cancelled", "generation_failed", "Generation failed: The backend accepted the question, but its job was cancelled without an answer.\n"),
    ("expired", "result_unavailable", "Result unavailable: This question has expired on the backend, which may never have produced an answer.\n"),
    ("not_found", "result_unavailable", "Result unavailable: The backend no longer offers this answer to this client.\n"),
    ("lost", "result_unavailable", "Result unavailable: The backend replied, but its reply contained no readable answer.\n"),
    ("completed_oversized", "result_unavailable", "Result unavailable: The backend finished this question, but its size limit cut the reply. What is left does not show who wrote it, so it is not shown.\n"
     "A shorter or simpler question may fit. The backend's operator can raise the limit with CLIENT_RESPONSE_MAX_BYTES.\n"),
    ("unreadable", "result_unavailable", "Result unavailable: The backend's record of this question is too large to read back, so its outcome is unknown.\n"),
    ("completed_incomplete", "response_incomplete", "Response incomplete: The answer was cut off before it was complete, so none of it is shown.\n"
     "The backend does not say whether a length limit or a content filter stopped it. "),
    (401, "authentication_rejected", "Authentication rejected: The backend rejected this client's credential.\n"),
])
def test_an_answer_that_cannot_arrive_names_its_state_question_and_job(recovery_profile, capsys, outcome, state, report):
    """The user may have typed several questions since, so a bare failure would be ambiguous."""
    make_cli, wire = recovery_profile
    cli = make_cli()
    cli.handle_ask("original question")
    if isinstance(outcome, int):
        wire["fault"] = outcome
    else:
        wire["states"][JOB] = [outcome]
    cli._conversation_recovery.tick()
    screen = cli.console.file.getvalue()
    assert f"No answer for: original question\n{report}" in screen
    assert re.search(rf"\nReference: (HTTP 401, )?job {JOB}\n", screen)
    event = _execution_events(capsys.readouterr().out)[-1]
    assert (event["event"], event["reason"], event["job_id"]) == ("execute_failed", state, JOB)
    assert CAPABILITY not in screen


@pytest.mark.parametrize(("fault", "cause"), [
    ("offline", "the backend cannot be reached"), ("slow", "the backend did not reply in time"),
    (503, "the backend answered with HTTP 503"),
])
def test_paused_recovery_names_its_cause_once_and_reports_when_it_resumes(recovery_profile, fault, cause):
    """A pause is visible and distinct from a failure. The original job is only read again."""
    make_cli, wire = recovery_profile
    cli = make_cli()
    cli.handle_ask("original question")
    controller = cli._conversation_recovery
    wire["fault"], wire["states"][JOB] = fault, ["pending"]
    for _ in range(3):
        controller.tick()
        wire["clock"][0] = controller.schedule[JOB][0]
    assert cli.console.file.getvalue().count("Recovery paused: ") == 1
    assert f"Recovery paused: {cause}." in cli.console.file.getvalue()
    wire["fault"] = None
    for _ in range(2):
        controller.tick()
        wire["clock"][0] = controller.schedule[JOB][0]
    assert cli.console.file.getvalue().count("Recovery resumed.") == 1
    assert len(controller.store.load()) == 1
    assert wire["posts"] == 1


@pytest.mark.parametrize("manual", [False, True])
def test_a_withheld_recovered_answer_names_its_question_and_state_once(recovery_profile, capsys, manual):
    """The user may have asked several questions since. The text stays out of every sink, and nothing is asked again."""
    make_cli, wire = recovery_profile
    cli = make_cli()
    cli.handle_ask("original question")
    wire["response_answer"], wire["states"][JOB] = '<vbl severity="4" />\nprivate draft', ["completed"]
    cli.handle_resume(JOB) if manual else cli._conversation_recovery.tick()
    cli._conversation_recovery.tick()
    screen, core = cli.console.file.getvalue(), Config.is_core_client()
    notice = "No answer for: original question\nResponse withheld: output validation blocked this answer." if core else (
        "The completed answer was withheld by output validation.")
    assert screen.count(notice) == 1 and "No displayable response" not in screen
    event = _execution_events(capsys.readouterr().out)[-1]
    assert (event["event"], event.get("reason")) == ("execute_failed", "response_withheld" if core else None)
    export = Config.DATA_DIR / "export.json"
    cli.memory._recovery_history().export_audit(export)
    exported = json.loads(export.read_text(encoding="utf-8"))
    assert [row[2:] for row in exported["messages"]] == [["user", "original question"], ["assistant", ""]]
    assert [row[3] for row in exported["policyEvents"]] == ["conversation.withheld"]
    assert "private draft" not in screen + export.read_text(encoding="utf-8") + repr(cli.memory.get_recent_conversations())
    assert cli._last_response is None and cli._conversation_recovery.store.load() == []
    assert wire["posts"] == wire["gets"] == 1


@pytest.mark.parametrize("crash", [None, "before_state_change", "before_display"])
def test_a_reduced_answer_is_marked_incomplete_even_after_a_crash(recovery_profile, monkeypatch, capsys, crash):
    """The backend's marker is stored with the job, so a restart cannot present it as a full answer."""
    make_cli, wire = recovery_profile
    cli = make_cli()
    cli.handle_ask("original question")
    wire["states"][JOB] = ["completed_reduced"]
    if crash:
        controller = cli._conversation_recovery
        update = controller.store.update

        def interrupted(job_id, **fields):
            """Stop after history is saved but before the job is marked as recorded."""
            if fields.get("state") == "recorded":
                raise RuntimeError("synthetic crash")
            return update(job_id, **fields)

        if crash == "before_state_change":
            monkeypatch.setattr(controller.store, "update", interrupted)
        else:
            monkeypatch.setattr(controller, "_deliver", Mock(side_effect=RuntimeError("synthetic crash")))
        controller.tick()
        assert ANSWER not in cli.console.file.getvalue()
        controller.stop()
        cli = make_cli(instance="after-crash")
    cli._conversation_recovery.tick()
    screen = cli.console.file.getvalue()
    marked = Config.is_core_client()  # The other modes deliver this answer as they did before.
    assert ANSWER in screen and screen.count("Response incomplete:") == int(marked)
    assert cli._last_response == ("Response incomplete: " if marked else "") + ANSWER  # `/speak` replays this.
    _assert_saved_once(cli)
    event = _execution_events(capsys.readouterr().out)[-1]
    assert (event["event"], event.get("reason")) == (
        ("execute_unconfirmed", "response_incomplete") if marked else ("execute_success", None)
    )
    with sqlite3.connect(Config.HISTORY_DB_PATH) as history:  # An export must not call it complete either.
        assert history.execute("SELECT event FROM policy_events").fetchall() == [
            ("conversation.incomplete" if marked else "conversation.completed",)
        ]
    assert cli._conversation_recovery.store.load() == []
    assert wire["posts"] == wire["gets"] == 1
