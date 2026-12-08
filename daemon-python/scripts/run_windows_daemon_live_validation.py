"""Run the public Windows daemon CLI against the live-validation controller's loopback relay."""

from __future__ import annotations

from contextlib import closing
import hashlib
import json
import os
from pathlib import Path
import re
import sqlite3
import sys
from tempfile import TemporaryDirectory
import threading
import time

from local_action_acceptance.common import clean_env, pid_alive, read_jsonl
from local_action_acceptance.conpty import ConsoleProcess, _plain


_MAX_INPUT_BYTES = 16_384
_LOOPBACK_ORIGIN = re.compile(r"http://127\.0\.0\.1:([1-9][0-9]{0,4})", re.ASCII)
_JWT = re.compile(r"[\w-]+\.[\w-]+\.[\w-]+", re.ASCII)
_TOKEN = re.compile(r"[!-~]{32,4096}", re.ASCII)
_FIELDS = {"origin", "writingToken", "daemonToken", "controlPlaneToken", "prompts"}
_DIRECT_TIMEOUT_SECONDS = 150
_ASYNC_TIMEOUT_SECONDS = 315
_HISTORY_OBSERVATION_SECONDS = 2
_LONG_MARKER = "ARCANOS-DAEMON-END-MARKER-1618"
_TERMINAL_JOB_FAILURE = "The original conversation job failed."
_PENDING_HEADER = b"ARCANOS-CONTINUATION-DPAPI-1\n"


class HistoryObservationUnavailable(TimeoutError):
    """The driver could not establish the durable history state."""


def _unique_fields(pairs) -> dict:
    result = dict(pairs)
    if len(result) != len(pairs):
        raise ValueError("Duplicate driver input field")
    return result


def read_driver_input(stream) -> dict:
    """Accept one closed JSON record over stdin, with no external destinations."""
    line = stream.readline(_MAX_INPUT_BYTES + 1)
    if len(line) > _MAX_INPUT_BYTES or not line.endswith(b"\n") or stream.read(1):
        raise ValueError("Invalid driver input length")
    value = json.loads(line.decode("utf-8"), object_pairs_hook=_unique_fields)
    if not isinstance(value, dict) or set(value) != _FIELDS:
        raise ValueError("Invalid driver input fields")
    origin = value["origin"]
    match = _LOOPBACK_ORIGIN.fullmatch(origin) if isinstance(origin, str) else None
    if match is None or int(match[1]) > 65_535:
        raise ValueError("Invalid driver relay origin")
    tokens = [value[name] for name in ("writingToken", "daemonToken", "controlPlaneToken")]
    if (not all(isinstance(token, str) and _TOKEN.fullmatch(token) for token in tokens)
            or len(set(tokens)) != len(tokens) or not _JWT.fullmatch(tokens[0])):
        raise ValueError("Invalid driver transport credentials")
    prompts = value["prompts"]
    if (not isinstance(prompts, list) or len(prompts) not in (1, 2)
            or not all(isinstance(prompt, str) and prompt.strip() == prompt and prompt
                       and not prompt.startswith("/") and len(prompt.encode("utf-8")) <= 1536
                       and all(character.isprintable() for character in prompt) for prompt in prompts)):
        raise ValueError("Invalid driver conversation prompts")
    if len(prompts) == 1 and _LONG_MARKER not in prompts[0]:
        raise ValueError("Invalid restart scenario")
    return value


def _wait_for(console: ConsoleProcess, observation, seconds: float):
    """Allow bounded Windows/SQLite delivery without resending any input."""
    deadline = time.monotonic() + seconds
    while console.returncode is None and time.monotonic() < deadline:
        value = observation()
        if value:
            return value
        time.sleep(0.1)
    raise TimeoutError("Driver observation deadline elapsed")


def _enter(console: ConsoleProcess, text: str) -> None:
    """Send Enter separately so prompt_toolkit sees a genuine submission."""
    console.send(text)
    time.sleep(0.05)
    console.send("\r")


def _sha256(text: str) -> str:
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


def _retrieval_receipt(frame, response) -> dict | None:
    """Observe the existing CLI's validated read before display policy and SQLite."""
    if response is None or (not response.ok and getattr(response.error, "kind", None) != "failed"):
        return None
    receipt = {
        "jobFingerprint": _sha256(frame.f_locals["continuation"].job_id),
        "status": "completed" if response.ok else "failed",
    }
    if response.ok:
        value = response.value
        receipt.update(answerFingerprint=_sha256(value.response_text), tokens=value.tokens_used,
                       costMicroUsd=round(value.cost_usd * 1_000_000))
    return receipt


def observe_cli_retrieval() -> None:
    """Install a passive observer in the scratch CLI's automatic recovery thread."""
    backend = Path(__file__).resolve().parents[1] / "arcanos/backend_client/chat.py"
    log = Path(os.environ["ACCEPTANCE_CASE_ROOT"]) / "logs/retrieval.jsonl"

    def observe(frame, event, value):
        if event != "return" or frame.f_code.co_name != "request_chat_job_result":
            return
        try:
            if Path(frame.f_code.co_filename).resolve() != backend:
                return
            receipt = _retrieval_receipt(frame, value)
            if receipt:
                with log.open("a", encoding="utf-8") as output:
                    output.write(json.dumps({**receipt, "pid": os.getpid()}) + "\n")
        except (AttributeError, KeyError, OSError, TypeError, ValueError):
            # A missing receipt fails the driver gate without affecting recovery.
            return

    threading.setprofile(observe)


def _direct_turns(memory_file: Path) -> list[dict] | None:
    try:
        memory = json.loads(memory_file.read_text(encoding="utf-8"))
    except FileNotFoundError:
        return []
    except (OSError, ValueError, RecursionError):
        # A concurrent write can leave the fixture temporarily unreadable.
        return None
    turns = memory.get("conversations") if isinstance(memory, dict) else None
    return turns if isinstance(turns, list) and all(isinstance(turn, dict) for turn in turns) else None


def _recovered_turns(history_file: Path) -> list[tuple] | None:
    try:
        history_file.stat()
        uri = history_file.as_uri() + "?mode=ro"
        with closing(sqlite3.connect(uri, uri=True, timeout=0)) as db:
            table = db.execute(
                "SELECT 1 FROM sqlite_master WHERE type='table' AND name='conversation_deliveries'"
            ).fetchone()
            return db.execute(
                "SELECT delivery_id, user_text, answer_text, displayed, tokens, cost FROM conversation_deliveries"
            ).fetchall() if table else []
    except FileNotFoundError:
        return []
    except (OSError, sqlite3.DatabaseError):
        return None


def _displayed_turns(history_file: Path) -> list[tuple] | None:
    rows = _recovered_turns(history_file)
    return rows if rows and any(row[3] for row in rows) else None


def _observe_history(read, history_file: Path):
    """Wait for a readable count, including a confirmed empty history."""
    deadline = time.monotonic() + _HISTORY_OBSERVATION_SECONDS
    while True:
        rows = read(history_file)
        if rows is not None:
            return rows
        remaining = deadline - time.monotonic()
        if remaining <= 0:
            raise HistoryObservationUnavailable
        time.sleep(min(0.1, remaining))


def _rendered_answer(console: ConsoleProcess, text: str) -> str:
    """Project the exact text into visible rows at the native console dimensions."""
    return _plain(text, console.columns, console.rows)


def _answer_displayed(console: ConsoleProcess, rendered: str) -> bool:
    return bool(rendered) and "\n" + rendered + "\n" in "\n" + console.transcript + "\n"


def _fixture_processes_stopped(pids: set[int]) -> bool:
    deadline = time.monotonic() + 3
    while any(pid_alive(pid) for pid in pids):
        remaining = deadline - time.monotonic()
        if remaining <= 0:
            return False
        time.sleep(min(0.05, remaining))
    return True


def _guarded_console_pids(rows: list[dict]) -> set[int]:
    return {row["pid"] for row in rows if row.get("event") == "guard_installed" and type(row.get("pid")) is int}


def _protected_snapshot_exists(path: Path) -> bool:
    try:
        with path.open("rb") as snapshot:
            header = snapshot.read(len(_PENDING_HEADER) + 1)
    except FileNotFoundError:
        return False
    return header.startswith(_PENDING_HEADER) and len(header) > len(_PENDING_HEADER)


def _fresh_receipt() -> dict:
    return {
        "passed": False,
        "directTurns": 0,
        "recoveredTurns": 0,
        "directDisplayed": False,
        "asyncDisplayed": False,
        "protectedPendingObserved": False,
        "pendingCleared": False,
        "gracefulExit": False,
        "unexpectedEgress": 0,
        "failureCode": "DRIVER_FAILED",
    }


def _run_restart(root: Path, env: dict, prompt: str, receipt: dict) -> None:
    """Interrupt the first process after persistence, then observe the same profile's delivery."""
    pending = root / "data/conversation-recovery/pending.dpapi"
    database = root / "data/history.db"
    memory = root / "data/memory.json"
    network_log = root / "logs/network.jsonl"
    retrieval_log = root / "logs/retrieval.jsonl"

    def input_count() -> int:
        try:
            return sum(row.get("event") == "builtins.input" for row in read_jsonl(network_log))
        except json.JSONDecodeError:
            return 0

    def new_console() -> ConsoleProcess:
        return ConsoleProcess(
            [sys.executable, "-B", "-u", "-m", "arcanos.cli"], cwd=root, env=env, columns=240, rows=160
        )

    receipt["failureCode"] = "RESTART_ORIGINAL_ADMISSION_FAILED"
    with new_console() as first:
        _wait_for(first, lambda: input_count() >= 1, 20)
        _enter(first, prompt)
        _wait_for(first, lambda: _protected_snapshot_exists(pending), 30)
        receipt["protectedPendingObserved"] = True
        if (first.returncode is not None or _observe_history(_recovered_turns, database)
                or _observe_history(_direct_turns, memory)):
            return
    receipt["failureCode"] = "RESTART_ORIGINAL_PROCESS_STILL_RUNNING"
    original_pids = _guarded_console_pids(read_jsonl(network_log))
    if len(original_pids) != 1 or not _fixture_processes_stopped({first.pid} | original_pids):
        return
    receipt["failureCode"] = "RESTART_PENDING_STATE_MISSING"
    if (not _protected_snapshot_exists(pending) or _observe_history(_recovered_turns, database)
            or _TERMINAL_JOB_FAILURE in first.transcript):
        return

    receipt["failureCode"] = "RESTART_DELIVERY_FAILED"
    validation_failure = None
    with new_console() as replacement:
        def terminal_observation():
            rows = _displayed_turns(database)
            if rows:
                return False, rows
            if _TERMINAL_JOB_FAILURE in replacement.transcript:
                return True, []
            return None

        failed, rows = _wait_for(replacement, terminal_observation, _ASYNC_TIMEOUT_SECONDS)
        receipt["restartObserved"] = True
        receipt["terminalFailureDisplayed"] = failed
        if not failed:
            receipt["directTurns"] = len(_observe_history(_direct_turns, memory))
            if not _verify_restart_delivery(replacement, rows, prompt, receipt):
                validation_failure = receipt["failureCode"]
        receipt["failureCode"] = "PENDING_STATE_NOT_CLEARED"
        _enter(replacement, "/resume")
        _wait_for(replacement, lambda: "Pending conversations: none." in replacement.transcript, 8)
        receipt["pendingCleared"] = True
        if failed:
            receipt["failureCode"] = "RESTART_FAILED_JOB_PERSISTED_ANSWER"
            if not _verify_failed_history(database, memory, receipt):
                validation_failure = receipt["failureCode"]
        receipt["failureCode"] = "CONSOLE_EXIT_FAILED"
        _enter(replacement, "/exit")
        receipt["gracefulExit"] = replacement.wait(timeout=8) == 0
        if not receipt["gracefulExit"]:
            return
    receipt["failureCode"] = "RESTART_FIXTURE_PROCESS_STILL_RUNNING"
    network_rows = read_jsonl(network_log)
    console_pids = _guarded_console_pids(network_rows)
    if len(console_pids - original_pids) != 1 or not _fixture_processes_stopped({first.pid, replacement.pid} | console_pids):
        return
    receipt["fixtureProcessesStopped"] = True
    receipt["failureCode"] = "RESTART_RETRIEVAL_OBSERVATION_FAILED"
    retrieved = read_jsonl(retrieval_log)
    if (len(retrieved) != 1 or retrieved[0]["pid"] not in console_pids - original_pids
            or retrieved[0]["status"] != ("failed" if failed else "completed")):
        return
    receipt["retrievedJobFingerprint"] = retrieved[0]["jobFingerprint"]
    if not failed:
        receipt.update(retrievedAnswerFingerprint=retrieved[0]["answerFingerprint"],
                       retrievedTokens=retrieved[0]["tokens"], retrievedCostMicroUsd=retrieved[0]["costMicroUsd"])
    receipt["unexpectedEgress"] = sum(
        row.get("event") in {"socket.connect", "socket.getaddrinfo"} and row.get("allowed") is False
        for row in network_rows
    )
    receipt["failureCode"] = "NONFIXTURE_EGRESS_OBSERVED" if receipt["unexpectedEgress"] else validation_failure


def _verify_failed_history(database: Path, memory: Path, receipt: dict) -> bool:
    receipt["recoveredTurns"] = len(_observe_history(_recovered_turns, database))
    receipt["directTurns"] = len(_observe_history(_direct_turns, memory))
    return receipt["recoveredTurns"] == 0 and receipt["directTurns"] == 0


def _verify_restart_delivery(console: ConsoleProcess, rows: list[tuple], prompt: str, receipt: dict) -> bool:
    receipt["recoveredTurns"] = len(rows)
    if len(rows) != 1 or receipt["directTurns"] != 0:
        return False
    delivery, question, answer, displayed, tokens, cost = rows[0]
    if question != prompt or displayed != 1 or not isinstance(answer, str) or not answer:
        return False
    receipt["durableTokens"] = tokens
    receipt["durableCostMicroUsd"] = round(cost * 1_000_000)
    receipt["answerBytes"] = len(answer.encode("utf-8"))
    receipt["sectionCount"] = sum(line.startswith("## ") for line in answer.splitlines())
    receipt["finalMarkerVerified"] = answer.splitlines()[-1] == _LONG_MARKER
    receipt["answerFingerprint"] = _sha256(answer)
    receipt["deliveryFingerprint"] = delivery
    rendered = _rendered_answer(console, answer)
    receipt["failureCode"] = "RESTART_FULL_TERMINAL_TEXT_MISSING"
    try:
        _wait_for(console, lambda: _answer_displayed(console, rendered), 10)
    except TimeoutError:
        return False
    receipt["fullAnswerDisplayed"] = True
    receipt["asyncDisplayed"] = True
    receipt["terminalRenderFingerprint"] = _sha256(rendered)
    return True


def run_driver(settings: dict, receipt: dict) -> None:
    """Drive unchanged CLI input, recovery and history in a disposable Windows profile."""
    source = Path(__file__).resolve().parents[2]
    receipt["failureCode"] = "SCRATCH_PROFILE_FAILED"
    with TemporaryDirectory(prefix="arcanos-daemon-live-validation-") as directory:
        root = Path(directory).resolve()
        env = clean_env(
            root, source, settings["origin"], extra={
                "BACKEND_TOKEN": settings["writingToken"],
                "ARCANOS_DAEMON_ACCESS_TOKEN": settings["daemonToken"],
                "ARCANOS_CONTROL_PLANE_ACCESS_TOKEN": settings["controlPlaneToken"],
                "BACKEND_ALLOW_GPT_ID_AUTH": "false",
                "BACKEND_GPT_ID": "arcanos-daemon",
                "BACKEND_REQUEST_TIMEOUT": str(_DIRECT_TIMEOUT_SECONDS),
                "CONVERSATION_RECOVERY_ENABLED": "true",
                "SHOW_WELCOME": "false",
                "SHOW_STATS": "false",
                "AGENTIC_ENABLED": "false",
                "REPO_INDEX_ENABLED": "false",
            },
        )
        (root / "profile/pyreadlineconfig.ini").write_text("disable_readline(True)\n", encoding="utf-8")
        network_log = root / "logs/network.jsonl"
        memory_file = root / "data/memory.json"
        history_file = root / "data/history.db"
        pending_file = root / "data/conversation-recovery/pending.dpapi"
        if len(settings["prompts"]) == 1:
            with (root / "guard/sitecustomize.py").open("a", encoding="utf-8") as guard:
                guard.write("from run_windows_daemon_live_validation import observe_cli_retrieval\nobserve_cli_retrieval()\n")
            _run_restart(root, env, settings["prompts"][0], receipt)
            if receipt["failureCode"] is None:
                receipt["failureCode"] = "SCRATCH_CLEANUP_FAILED"
            else:
                return
        else:
            _run_two_turns(settings, receipt, root, env, network_log, memory_file, history_file, pending_file)
            if receipt["failureCode"] != "SCRATCH_CLEANUP_FAILED":
                return
    receipt["failureCode"] = None
    receipt["passed"] = True


def _run_two_turns(settings, receipt, root, env, network_log, memory_file, history_file, pending_file) -> None:
    direct_prompt, async_prompt = settings["prompts"]

    receipt["failureCode"] = "CONSOLE_STARTUP_FAILED"
    console = ConsoleProcess(
        [sys.executable, "-B", "-u", "-m", "arcanos.cli"],
        cwd=root, env=env, columns=240, rows=160,
    )
    try:
        def input_count() -> int:
            try:
                return sum(row.get("event") == "builtins.input" for row in read_jsonl(network_log))
            except json.JSONDecodeError:
                # Ignore a concurrent partial append while observing readiness.
                return 0

        _wait_for(console, lambda: input_count() >= 1, 20)

        receipt["failureCode"] = "DIRECT_DELIVERY_FAILED"
        _enter(console, direct_prompt)
        _wait_for(console, lambda: input_count() >= 2, _DIRECT_TIMEOUT_SECONDS + 2)
        direct = _observe_history(_direct_turns, memory_file)
        receipt["directTurns"] = len(direct)
        if len(direct) != 1 or direct[0]["user"] != direct_prompt or not direct[0]["ai"]:
            return
        direct_rendered = _rendered_answer(console, direct[0]["ai"])
        _wait_for(console, lambda: _answer_displayed(console, direct_rendered), 8)
        receipt["directDisplayed"] = True

        receipt["failureCode"] = "ASYNC_DELIVERY_FAILED"
        _enter(console, async_prompt)
        async_deadline = time.monotonic() + _ASYNC_TIMEOUT_SECONDS
        _wait_for(console, pending_file.is_file, 30)
        receipt["protectedPendingObserved"] = True

        recovered = _wait_for(console, lambda: _displayed_turns(history_file), async_deadline - time.monotonic())
        receipt["recoveredTurns"] = len(recovered)
        if len(recovered) != 1 or len(_observe_history(_direct_turns, memory_file)) != 1:
            return
        _, question, answer, displayed, _, _ = recovered[0]
        if question != async_prompt or not answer or displayed != 1:
            return
        recovered_rendered = _rendered_answer(console, answer)
        _wait_for(console, lambda: _answer_displayed(console, recovered_rendered), 8)
        receipt["asyncDisplayed"] = True

        receipt["failureCode"] = "PENDING_STATE_NOT_CLEARED"
        _enter(console, "/resume")
        _wait_for(console, lambda: "Pending conversations: none." in console.transcript, 8)
        receipt["pendingCleared"] = True

        receipt["failureCode"] = "CONSOLE_EXIT_FAILED"
        _enter(console, "/exit")
        receipt["gracefulExit"] = console.wait(timeout=8) == 0
        if not receipt["gracefulExit"]:
            return

    finally:
        console.close()
        try:
            receipt["unexpectedEgress"] = sum(
                row.get("event") in {"socket.connect", "socket.getaddrinfo"} and row.get("allowed") is False
                for row in read_jsonl(network_log)
            )
        except (OSError, ValueError):
            receipt["failureCode"] = "NETWORK_OBSERVATION_UNAVAILABLE"
            raise
    if receipt["unexpectedEgress"]:
        receipt["failureCode"] = "NONFIXTURE_EGRESS_OBSERVED"
        return
    # Cleanup is part of the gate because the profile contains sensitive conversation state.
    receipt["failureCode"] = "SCRATCH_CLEANUP_FAILED"


def main() -> int:
    """Emit a single redacted receipt, including when a fixture preflight fails."""
    receipt = _fresh_receipt()
    if os.name != "nt":
        receipt["failureCode"] = "NATIVE_WINDOWS_REQUIRED"
    else:
        try:
            settings = read_driver_input(sys.stdin.buffer)
        except (ValueError, OSError, RecursionError):
            receipt["failureCode"] = "DRIVER_INPUT_INVALID"
        else:
            try:
                run_driver(settings, receipt)
            except HistoryObservationUnavailable:
                receipt["failureCode"] = "HISTORY_OBSERVATION_UNAVAILABLE"
            except Exception:
                # Raw exception text can contain a prompt, answer or credential.
                pass
    print(json.dumps(receipt, separators=(",", ":")))
    return 0 if receipt["passed"] else 1


if __name__ == "__main__":
    raise SystemExit(main())
