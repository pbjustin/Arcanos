"""Drive the unchanged Windows daemon CLI against one admitted hosted validation run.

The controller starts this file from its own reviewed checkout. Only the `arcanos` package comes from the
candidate, together with the Python environment that the console runs in. This file runs in another Python. The
console gets the temporary credential of the run and no provider key. Standard output carries
one sanitized receipt. Questions, answers and transcripts stay in the private case directory.
"""

from __future__ import annotations

from collections import Counter
from importlib.metadata import distributions
import json
import os
from pathlib import Path
import platform
import re
import shutil
import sys
import time
from urllib.parse import urlsplit

from local_action_acceptance.common import clean_env, read_jsonl
from local_action_acceptance.conpty import ConsoleProcess
from run_windows_daemon_live_validation import (
    _direct_turns, _enter, _fixture_processes_stopped, _guarded_console_pids, _observe_history,
    _protected_snapshot_exists, _recovered_turns, _sha256, _unique_fields, _wait_for,
)

_FIELDS = {"origin", "token", "units", "restartUnit", "daemonRoot", "caseDirectory", "consolePython", "certificateAuthority", "answerSeconds"}
_ORIGIN = re.compile(r"http://127\.0\.0\.1:[1-9][0-9]{0,4}|https://(?:localhost:[1-9][0-9]{0,4}|[a-z0-9-]{1,63}\.up\.railway\.app)", re.ASCII)
_JOB = re.compile(r"^Reference: job ([0-9a-f-]{36})\s*$", re.MULTILINE)
_REFUSED = re.compile(r"^Reference: (?!job )", re.MULTILINE)
# The names that the console defines for a question without an answer. Other words could come from an answer.
_STATE = re.compile(r"^[> ]*(Authentication rejected|Backend unavailable|Generation failed|Invalid configuration|Request rejected"
                    r"|Response incomplete|Response withheld|Result unavailable|Stopped waiting): ", re.MULTILINE)
_REDUCED = "Response incomplete: the backend marked this answer"
_LABEL_CHARACTERS = 25


def _label(kind: str, prompt: str) -> str:
    """Match the line that names a question. The redraw can leave the console's prompt sign or blanks before it."""
    return rf"^[> ]*({kind}) for: {re.escape(prompt[:_LABEL_CHARACTERS])}.*$"


def _unwrapped(text: str) -> str:
    return re.sub(r"\s+", "", text)


def read_input(stream) -> dict:
    """Accept one closed record with an approved origin, absolute paths and bounded questions."""
    line = stream.readline(65_537)
    if len(line) > 65_536 or not line.endswith(b"\n") or stream.read(1):
        raise ValueError("Invalid driver input length")
    value = json.loads(line.decode("utf-8"), object_pairs_hook=_unique_fields)
    if not isinstance(value, dict) or set(value) != _FIELDS:
        raise ValueError("Invalid driver input fields")
    units = value["units"]
    if (not isinstance(value["origin"], str) or not _ORIGIN.fullmatch(value["origin"])
            or not isinstance(value["token"], str) or not re.fullmatch(r"[A-Za-z0-9_-]{32,256}", value["token"])
            or not isinstance(units, list) or not 1 <= len(units) <= 32
            or any(not isinstance(unit, dict) or set(unit) != {"id", "prompt"} or not re.fullmatch(r"[a-z0-9-]{1,64}", unit["id"])
                   or not isinstance(unit["prompt"], str) or not 1 <= len(unit["prompt"]) <= 1536 or unit["prompt"].startswith("/")
                   or not unit["prompt"].isprintable() for unit in units)
            or value["restartUnit"] not in (None, units[-1]["id"])
            or not all(Path(value[name]).is_absolute() for name in ("daemonRoot", "caseDirectory", "consolePython"))
            or not Path(value["consolePython"]).is_file()
            or value["certificateAuthority"] is not None and not Path(value["certificateAuthority"]).is_file()
            or type(value["answerSeconds"]) is not int or not 1 <= value["answerSeconds"] <= 600):
        raise ValueError("Invalid driver input")
    return value


def console_environment(settings: dict, root: Path) -> dict[str, str]:
    """Shipped defaults of the candidate, plus isolation, one destination and one temporary credential."""
    origin = urlsplit(settings["origin"])
    loopback = origin.scheme == "http"
    env = clean_env(root, Path(settings["daemonRoot"]).parent, settings["origin"] if loopback else None)
    # Run the candidate package under the controller's own network guard, never under a copy from the candidate.
    guard = root / "guard"
    shutil.copyfile(Path(__file__).resolve().parent / "local_action_acceptance/guard.py", guard / "arcanos_hosted_guard.py")
    (guard / "sitecustomize.py").write_text("from arcanos_hosted_guard import install\ninstall()\n", encoding="utf-8")
    (root / "profile/pyreadlineconfig.ini").write_text("disable_readline(True)\n", encoding="utf-8")
    env.update({
        "PYTHONPATH": os.pathsep.join((str(guard), settings["daemonRoot"])), "PYTHONDONTWRITEBYTECODE": "1",
        "BACKEND_URL": settings["origin"], "ARCANOS_BACKEND_URL": settings["origin"], "BACKEND_TOKEN": settings["token"],
        "BACKEND_ALLOW_HTTP": str(loopback).lower(), "TERM": "dumb", "NO_COLOR": "1", "SHOW_WELCOME": "false",
        **({} if loopback else {"ACCEPTANCE_ALLOWED_REMOTE": f"{origin.hostname}:{origin.port or 443}"}),
        **({"REQUESTS_CA_BUNDLE": settings["certificateAuthority"]} if settings["certificateAuthority"] else {}),
        # Empty values keep the candidate's defaults and prove that it works without a local provider key.
        "OPENAI_API_KEY": "", "OPENAI_BASE_URL": "", "BACKEND_ROUTING_MODE": "", "FORCE_MOCK": "false",
    })
    # clean_env() switches these off for other fixtures. The shipped defaults must not add traffic or a second answer.
    for name in ("BACKEND_FALLBACK_TO_LOCAL", "BACKEND_SEND_UPDATES", "TELEMETRY_ENABLED", "STREAM_RESPONSES", "CONVERSATION_RECOVERY_ENABLED"):
        env.pop(name, None)
    return env


class HostedConsole:
    """One isolated Windows profile, and every console that is opened on it."""

    def __init__(self, settings: dict):
        self.settings = settings
        self.root = Path(settings["caseDirectory"]).resolve() / "profile-case"
        self.root.mkdir(parents=True)
        self.env = console_environment(settings, self.root)
        self.network = self.root / "logs/network.jsonl"
        self.pending = self.root / "data/conversation-recovery/pending.dpapi"
        self.transcripts: list[str] = []
        self.states: dict[str, str] = {}
        self.reduced: set[str] = set()
        self.jobs: dict[str, str] = {}
        self.shown: list[Counter] = []  # One entry for each console that was opened.

    def inputs(self) -> int:
        try:
            return sum(row.get("event") == "builtins.input" for row in read_jsonl(self.network))
        except json.JSONDecodeError:
            return 0  # A concurrent append. The next read is complete.

    def open(self) -> ConsoleProcess:
        ready = self.inputs() + 1
        console = ConsoleProcess([self.settings["consolePython"], "-B", "-u", "-m", "arcanos.cli"], cwd=self.root, env=self.env, columns=240, rows=160)
        try:
            _wait_for(console, lambda: self.inputs() >= ready, 60)
        except BaseException:
            self.close(console)
            raise
        return console

    def close(self, console: ConsoleProcess) -> None:
        """Close the window. Every process that belongs to it ends with it."""
        console.close()
        self.transcripts.append(console.transcript)
        # An answer can be shown and still be marked as shortened. Then it is not a complete one. The screen is read by
        # another thread and lags behind the history, so only the finished transcript can tell.
        for unit in self.settings["units"]:
            if _unwrapped(_REDUCED) in _unwrapped(self.shown_after(console.transcript, unit["prompt"])):
                self.reduced.add(unit["id"])
        self.shown.append(Counter({
            unit["id"]: len(re.findall(_label("Answer", unit["prompt"]), console.transcript, re.MULTILINE))
            for unit in self.settings["units"]
        }))

    @staticmethod
    def shown_after(text: str, prompt: str) -> str:
        """Return what followed the label of this answer, up to the label of the next question."""
        labels = list(re.finditer(r"^[> ]*(?:Answer|No answer) for: ", text, re.MULTILINE))
        own = re.compile(_label("Answer", prompt), re.MULTILINE)
        ends = [label.start() for label in labels[1:]] + [len(text)]
        return "\n".join(text[label.start():end] for label, end in zip(labels, ends) if own.match(text, label.start()))

    def enter(self, console: ConsoleProcess, text: str) -> None:
        """Type a line once the screen is still. The console writes in batches, up to 0.2 seconds apart, and would draw
        what is typed between two of them over the end of the last answer."""
        size = -1
        for _ in range(20):
            if len(console.raw_transcript) == size:
                break
            size = len(console.raw_transcript)
            time.sleep(0.5)
        _enter(console, text)

    def exit(self, console: ConsoleProcess) -> bool:
        self.enter(console, "/exit")
        return console.wait(timeout=20) == 0

    def ask(self, console: ConsoleProcess, unit: dict) -> bool:
        """Send one question once. Return whether the backend accepted it as a durable job."""
        jobs, refused, inputs = len(_JOB.findall(console.transcript)), len(_REFUSED.findall(console.transcript)), self.inputs()
        self.enter(console, unit["prompt"])
        _wait_for(console, lambda: self.inputs() > inputs and (len(_JOB.findall(console.transcript)) > jobs
                                                               or len(_REFUSED.findall(console.transcript)) > refused), 90)
        accepted = _JOB.findall(console.transcript)[jobs:]
        if accepted:
            self.jobs[unit["id"]] = _sha256(accepted[0])
            return True
        self.states[unit["id"]] = self.named_state(console.transcript, unit["prompt"])
        return False

    @staticmethod
    def named_state(text: str, prompt: str) -> str:
        """Return the state that follows the last echo of this question. An earlier one names another question."""
        echo = text.rfind(prompt[:_LABEL_CHARACTERS])
        match = _STATE.search(text, echo) if echo >= 0 else None
        return match[1] if match else "Unnamed"

    def settle(self, console: ConsoleProcess, unit: dict) -> None:
        """Wait until the console shows the answer of this question, or names why there is none."""
        outcome = re.compile(_label("Answer|No answer", unit["prompt"]), re.MULTILINE)
        match = _wait_for(console, lambda: outcome.search(console.transcript), self.settings["answerSeconds"])
        if match[1] == "Answer":
            self.states[unit["id"]] = "answered"
            row = _wait_for(console, lambda: next((row for row in _recovered_turns(self.root / "data/history.db") or []
                                                   if row[1] == unit["prompt"] and row[3] == 1), None), 15)
            # The record comes before the text is on the screen. A text that never gets there is judged at the end.
            for _ in range(100):
                if _unwrapped(row[2] or "") in _unwrapped(console.transcript):
                    break
                time.sleep(0.1)
            return
        time.sleep(0.5)  # The named state follows the label in the same write.
        self.states[unit["id"]] = self.named_state(console.transcript, unit["prompt"])

    def turns(self) -> list[tuple[str, str, int | None, int | None]]:
        """Read every persisted turn: question, answer, tokens and price in microUSD."""
        recovered = [(row[1], row[2], row[4], None if row[5] is None else round(row[5] * 1_000_000))
                     for row in _observe_history(_recovered_turns, self.root / "data/history.db")]
        direct = [(turn.get("user"), turn.get("ai"), None, None) for turn in _observe_history(_direct_turns, self.root / "data/memory.json")]
        return recovered + [turn for turn in direct if turn[:2] not in {row[:2] for row in recovered}]


def run_driver(settings: dict, receipt: dict) -> None:
    receipt["failureCode"] = "SCRATCH_PROFILE_FAILED"
    case = HostedConsole(settings)
    answers: dict[str, str | None] = {}
    try:
        converse(settings, case, receipt, answers)
    finally:
        # Written for a failure too: without the console's text, nobody could tell why it stopped.
        (case.root.parent / "answers.private.json").write_text(
            json.dumps({"answers": answers, "transcripts": case.transcripts}, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def converse(settings: dict, case: HostedConsole, receipt: dict, answers: dict) -> None:
    """Ask every question once, interrupt the last one, and read back what the client kept."""
    units, restart = settings["units"], settings["restartUnit"]
    receipt["failureCode"] = "CONSOLE_STARTUP_FAILED"
    console = case.open()
    try:
        receipt["failureCode"] = "CONVERSATION_FAILED"
        for unit in units[:-1] if restart else units:
            if case.ask(console, unit):
                case.settle(console, unit)
        receipt["gracefulExit"] = case.exit(console)
    finally:
        case.close(console)
    if restart:
        last = units[-1]
        receipt["failureCode"] = "RESTART_ORIGINAL_ADMISSION_FAILED"
        first = case.open()
        try:
            accepted = case.ask(first, last)
            if accepted:
                _wait_for(first, lambda: _protected_snapshot_exists(case.pending), 30)
        finally:
            case.close(first)
        receipt["protectedPendingObserved"] = accepted
        receipt["failureCode"] = "RESTART_ORIGINAL_PROCESS_STILL_RUNNING"
        if not _fixture_processes_stopped({first.pid} | _guarded_console_pids(read_jsonl(case.network))):
            return
        receipt["failureCode"] = "RESTART_DELIVERY_FAILED"
        second = case.open()
        try:
            if accepted:
                case.settle(second, last)
            receipt["gracefulExit"] = case.exit(second) and receipt["gracefulExit"]
        finally:
            case.close(second)
        third = case.open()
        try:
            time.sleep(3)  # A repeated delivery would start by itself.
            receipt["gracefulExit"] = case.exit(third) and receipt["gracefulExit"]
        finally:
            case.close(third)
        original, reopened, again = case.shown[-3:]
        receipt["restart"] = {"shownBefore": original[last["id"]], "shownAfter": reopened[last["id"]],
                              "shownAgain": again.total() + case.transcripts[-1].count("No answer for: ")}
    receipt["failureCode"] = "HISTORY_OBSERVATION_UNAVAILABLE"
    turns = case.turns()
    shown_text = [_unwrapped(transcript) for transcript in case.transcripts]
    for unit in units:
        # A withheld answer leaves a record without a text. That is no stored answer.
        rows = [turn for turn in turns if turn[0] == unit["prompt"] and turn[1]]
        answer = rows[0][1] if rows else None
        answers[unit["id"]] = answer
        receipt["units"].append({
            "id": unit["id"], "state": case.states.get(unit["id"], "Unnamed"), "reduced": unit["id"] in case.reduced, "jobSha256": case.jobs.get(unit["id"]),
            "shown": sum(counts[unit["id"]] for counts in case.shown), "persisted": len(rows),
            # Every character in order. Line breaks and blanks depend on the width of the window.
            "fullTextShown": any(_unwrapped(answer) in text for text in shown_text) if answer else None,
            "answerSha256": _sha256(answer) if answer else None, "answerCharacters": len(answer) if answer else 0,
            "tokens": rows[0][2] if rows else None, "costMicroUsd": rows[0][3] if rows else None,
        })
    receipt["failureCode"] = "NETWORK_OBSERVATION_UNAVAILABLE"
    rows = read_jsonl(case.network)
    network = [row for row in rows if row.get("event") in {"socket.connect", "socket.getaddrinfo"}]
    receipt["network"] = {"observed": sum(row.get("purpose") != "asyncio_wakeup" for row in network),
                          "denied": sum(row.get("allowed") is False for row in network),
                          # The console reads each job result in a short helper process, and calls a few Windows tools.
                          # This guard cannot see into any of them, so another destination there would stay unnoticed.
                          "childProcesses": sum(row.get("event") == "subprocess.Popen" for row in rows)}
    files = [path for path in case.root.rglob("*") if path.is_file()]
    receipt["credentialInFiles"] = any(settings["token"].encode() in path.read_bytes() for path in files)
    receipt["credentialOnScreen"] = any(settings["token"] in text for text in shown_text)
    receipt["providerKeyConfigured"] = bool(case.env["OPENAI_API_KEY"])
    receipt["failureCode"] = "CONSOLE_PROCESS_STILL_RUNNING"
    if not _fixture_processes_stopped(_guarded_console_pids(read_jsonl(case.network))):
        return
    receipt["failureCode"] = None
    receipt["completed"] = True
    # The evidence is complete, whatever still holds one of these files. The controller repeats this and reports the result.
    shutil.rmtree(case.root, ignore_errors=True)


def client_runtime(console_python: str) -> dict:
    """Name both interpreters and the installed packages of the console, which no commit describes."""
    folder = Path(console_python).parent
    environment = folder.parent if (folder.parent / "pyvenv.cfg").is_file() else folder
    packages = sorted({f"{item.metadata['Name']}=={item.version}".lower() for item in distributions(path=[str(environment / "Lib/site-packages")])})
    try:
        version = re.search(r"^version(?:_info)? *= *(\d+\.\d+\.\d+)", (environment / "pyvenv.cfg").read_text(encoding="utf-8"), re.MULTILINE)
    except OSError:
        version = None  # The console may use a plain installation, which has no such file.
    return {"driverPython": platform.python_version(), "consolePython": version[1] if version else None,
            "packages": len(packages), "packagesSha256": _sha256("\n".join(packages))}


def main() -> int:
    """Emit one receipt without a question, an answer, a credential or an exception text."""
    receipt = {"completed": False, "failureCode": "DRIVER_FAILED", "units": [], "gracefulExit": False, "protectedPendingObserved": False,
               "restart": None, "network": None, "credentialInFiles": None, "credentialOnScreen": None, "providerKeyConfigured": None}
    if os.name != "nt":
        receipt["failureCode"] = "NATIVE_WINDOWS_REQUIRED"
    elif sys.version_info < (3, 10):
        receipt["failureCode"] = "DRIVER_PYTHON_UNSUPPORTED"
    else:
        try:
            settings = read_input(sys.stdin.buffer)
        except (ValueError, OSError, RecursionError, TypeError):
            receipt["failureCode"] = "DRIVER_INPUT_INVALID"
        else:
            try:
                receipt["runtime"] = client_runtime(settings["consolePython"])
                run_driver(settings, receipt)
            except Exception as error:  # The type is safe to report. The text can hold private content.
                receipt["errorType"] = type(error).__name__
    print(json.dumps(receipt, separators=(",", ":")))
    return 0 if receipt["completed"] else 1


if __name__ == "__main__":
    raise SystemExit(main())
