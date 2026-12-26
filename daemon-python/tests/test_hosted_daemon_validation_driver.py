"""Closed input, isolation and evidence of the hosted Windows validation driver."""

import io
import json
import os
from pathlib import Path
import re
import socket
import sqlite3
import subprocess
import sys
from types import SimpleNamespace
from uuid import uuid4

import pytest

SCRIPTS = Path(__file__).resolve().parents[1] / "scripts"
TOKEN = "test-client-credential-of-one-run-x"
CONSOLE_PYTHON = "C:/candidate/.venv/Scripts/python.exe"  # Another one than the driver's own.


@pytest.fixture
def driver(monkeypatch):
    monkeypatch.syspath_prepend(str(SCRIPTS))
    import run_hosted_daemon_validation

    return run_hosted_daemon_validation


@pytest.fixture
def record(tmp_path):
    return {
        "origin": "https://validation-ingress-isolated.up.railway.app", "token": TOKEN,
        "units": [{"id": "first", "prompt": "Why is my display flickering?"}, {"id": "last", "prompt": "Explain how tides form."}],
        "restartUnit": "last", "daemonRoot": str(tmp_path / "candidate/daemon-python"), "caseDirectory": str(tmp_path / "case"),
        "consolePython": sys.executable, "certificateAuthority": None, "answerSeconds": 100,
    }


def _read(driver, value) -> dict:
    data = value if isinstance(value, bytes) else json.dumps(value).encode("utf-8") + b"\n"
    return driver.read_input(io.BytesIO(data))


@pytest.mark.parametrize("origin", ["https://validation-ingress-isolated.up.railway.app", "http://127.0.0.1:8080", "https://localhost:8443"])
def test_input_accepts_the_isolated_entrance_and_loopback(driver, record, origin):
    assert _read(driver, {**record, "origin": origin})["origin"] == origin


@pytest.mark.parametrize("change", [
    {"origin": "http://validation-ingress-isolated.up.railway.app"}, {"origin": "https://example.com"}, {"origin": "https://a.up.railway.app.example.com"},
    {"origin": "https://a.up.railway.app/gpt"}, {"origin": "https://user@a.up.railway.app"}, {"origin": "https://a.up.railway.app:8443"}, {"origin": "http://127.0.0.1"},
    {"origin": "http://127.0.0.1:80\n"}, {"origin": None}, {"token": "short"}, {"token": TOKEN + " x"}, {"units": []}, {"units": [{"id": "a", "prompt": "/exit"}]},
    {"units": [{"id": "a", "prompt": "two\nlines"}]}, {"units": [{"id": "a", "prompt": "x" * 1537}]}, {"units": [{"id": "A b", "prompt": "x"}]}, {"units": [{"id": "a", "prompt": "x", "answer": "y"}]},
    {"restartUnit": "first"}, {"daemonRoot": "relative"}, {"certificateAuthority": "missing.pem"}, {"consolePython": "python.exe"}, {"consolePython": str(Path(__file__).with_name("missing.exe"))}, {"answerSeconds": True}, {"answerSeconds": 601}, {"openaiApiKey": "x"},
])
def test_input_rejects_everything_else(driver, record, change):
    with pytest.raises((ValueError, TypeError)):
        _read(driver, {**record, **change})


def test_input_rejects_missing_repeated_and_additional_data(driver, record):
    encoded = json.dumps(record).encode("utf-8")
    missing = {name: value for name, value in record.items() if name != "token"}
    repeated = encoded[:-1] + b', "token": "' + TOKEN.encode() + b'"}\n'
    for data in (encoded, encoded + b"\nmore", repeated, json.dumps(missing).encode() + b"\n", b"x" * 65_537 + b"\n", b"\xff\n"):
        with pytest.raises(ValueError):
            _read(driver, data)


def _environment(driver, record, tmp_path, monkeypatch, **change):
    for name in ("OPENAI_API_KEY", "RAILWAY_TOKEN", "ARCANOS_VALIDATION_CONTROLLER_KEY", "HTTPS_PROXY", "REQUESTS_CA_BUNDLE"):
        monkeypatch.setenv(name, "operator-private-value")
    Path(record["daemonRoot"]).mkdir(parents=True, exist_ok=True)
    root = tmp_path / "profile-case"
    return driver.console_environment({**record, **change}, root), root


def test_the_console_gets_one_destination_one_credential_and_no_provider_key(driver, record, tmp_path, monkeypatch):
    env, root = _environment(driver, record, tmp_path, monkeypatch)
    assert "operator-private-value" not in "\n".join(env.values())
    assert (env["OPENAI_API_KEY"], env["OPENAI_BASE_URL"], env["BACKEND_TOKEN"]) == ("", "", TOKEN)
    assert env["BACKEND_URL"] == env["ARCANOS_BACKEND_URL"] == record["origin"]
    assert (env["BACKEND_ALLOW_HTTP"], env["ACCEPTANCE_ALLOWED_PORTS"]) == ("false", "")
    assert env["ACCEPTANCE_ALLOWED_REMOTE"] == "validation-ingress-isolated.up.railway.app:443"
    assert env["USERPROFILE"].startswith(str(root)) and env["DATA_DIR"].startswith(str(root))
    # The shipped defaults decide about fallback, updates and recovery. The fixture's switches must not hide a defect.
    assert not {"BACKEND_FALLBACK_TO_LOCAL", "BACKEND_SEND_UPDATES", "TELEMETRY_ENABLED", "STREAM_RESPONSES", "CONVERSATION_RECOVERY_ENABLED"} & set(env)


def test_the_console_runs_under_the_controllers_own_network_guard(driver, record, tmp_path, monkeypatch):
    planted = Path(record["daemonRoot"]) / "scripts/local_action_acceptance"
    planted.mkdir(parents=True)
    (planted / "guard.py").write_text("def install(): pass\n", encoding="utf-8")
    env, root = _environment(driver, record, tmp_path, monkeypatch, origin="http://127.0.0.1:8080")
    assert (root / "guard/arcanos_hosted_guard.py").read_bytes() == (SCRIPTS / "local_action_acceptance/guard.py").read_bytes()
    assert env["PYTHONPATH"].split(os.pathsep)[0] == str(root / "guard")
    assert (env["ACCEPTANCE_ALLOWED_PORTS"], "ACCEPTANCE_ALLOWED_REMOTE" in env, env["BACKEND_ALLOW_HTTP"]) == ("8080", False, "true")


def test_operator_settings_in_the_candidate_are_refused(driver, record, tmp_path, monkeypatch):
    Path(record["daemonRoot"]).mkdir(parents=True)
    (Path(record["daemonRoot"]) / ".env").write_text("OPENAI_API_KEY=x", encoding="utf-8")
    with pytest.raises(ValueError):
        driver.console_environment(record, tmp_path / "profile-case")


def test_console_lines_are_recognized_after_a_redraw_and_with_long_questions(driver):
    prompt = "I can visit only two of three suppliers on Friday."
    label = re.compile(driver._label("Answer|No answer", prompt), re.MULTILINE)
    for line in ("Answer for: I can visit only two of three suppliers…", "> Answer for: I can visit only two of three", ">  No answer for: I can visit only two of three suppliers on Friday."):
        assert label.search("noise\n" + line + "\n"), line
    assert not label.search("The Answer for: I can visit only two of three\n") and not label.search("Answer for: Another question\n")


def test_a_named_state_belongs_to_its_question_and_is_never_free_text(driver):
    first, second = "Why is my display flickering?", "Explain how tides form, in three paragraphs."
    named = driver.HostedConsole.named_state
    text = f"No answer for: {first}\nGeneration failed: private words\n> {second}\nBackend unavailable: private words\nReference: daemon-2\n"
    assert (named(text, first), named(text, second)) == ("Generation failed", "Backend unavailable")
    # Words that the console does not define name nothing, whoever wrote them.
    for words in ("Tip: ask again", "Service unavailable: The backend did not answer.", "Reference: daemon-1", "He said Generation failed: twice"):
        assert named(f"> {first}\n{words}\n", first) == "Unnamed", words
    assert named(f"Generation failed: earlier\n> {first}\n", first) == "Unnamed", "an earlier state names another question"
    assert named("Generation failed: x\n", first) == "Unnamed"


class StandInConsole:
    """What the driver can see of the candidate's console: a screen, a history, a pending job and a network log.

    `behaviour` changes single steps of an otherwise correct console. Only the last question is ever interrupted.
    """

    behaviour: dict = {}
    opened: list = []

    def __init__(self, command, cwd, env, columns, rows):
        assert command == [CONSOLE_PYTHON, "-B", "-u", "-m", "arcanos.cli"] and env["BACKEND_TOKEN"] == TOKEN
        self.root, self.number, self.returncode, self.typed = Path(cwd), len(self.opened) + 1, None, ""
        self.pid, self.screen, self.late, self.batches = 4_000_000 + self.number, "ARCANOS\n", "", []
        self.opened.append(self)
        self.log(event="guard_installed", pid=self.pid)
        self.log(event="socket.connect", allowed=True)
        self.pending = self.root / "data/conversation-recovery/pending.dpapi"
        if self.pending.exists():
            question = self.pending.read_bytes().split(b"\n", 2)[2].decode("utf-8")
            self.pending.unlink()
            self.finish(question)
        elif self.number == 4 and self.behaviour.get("delivers_again"):
            self.finish(LAST)
        self.prompt()

    @property
    def transcript(self):
        return self.screen

    @property
    def raw_transcript(self):
        return self.screen

    @classmethod
    def pause(cls, _seconds):
        """While the driver waits, the newest console writes its next batch."""
        console = cls.opened[-1] if cls.opened else None
        if console and console.batches:
            console.screen += console.batches.pop(0)

    @transcript.setter
    def transcript(self, text):
        self.screen = text

    def log(self, **row):
        with (self.root / "logs/network.jsonl").open("a", encoding="utf-8") as log:
            log.write(json.dumps(row) + "\n")

    def prompt(self):
        self.transcript += "> "
        self.log(event="builtins.input")

    def finish(self, question):
        change = self.behaviour.get(question, {})
        if change.get("state") and not change.get("blank"):
            self.transcript += f"No answer for: {question}\n{change['state']}: words\n"
            return
        answer = f"The answer to “{question}” – with Ünicode.\n\nIts second part."
        if change.get("blank"):  # The console's own check blocked the text. The record of the delivery stays, without it.
            self.transcript += f"No answer for: {question}\n{change['state']}: words\n"
        elif change.get("batches"):  # Nothing at first, then the text, and its line end on its own.
            self.transcript += f"Answer for: {question}\n"
            self.batches = ["", answer, "\n"]
        else:
            self.transcript += f"Answer for: {question}\n{answer if not change.get('cut') else answer[:20]}\n"
        # Another thread reads the real screen, so the last lines can arrive after the history has its record.
        self.late = change.get("notice", "") + "\n"
        if not change.get("lost"):
            with sqlite3.connect(self.root / "data/history.db") as history:
                history.execute("CREATE TABLE IF NOT EXISTS conversation_deliveries (delivery_id TEXT PRIMARY KEY, user_text TEXT, answer_text TEXT, displayed INTEGER, tokens INTEGER, cost REAL)")
                for _ in range(change.get("stored", 1)):
                    history.execute("INSERT INTO conversation_deliveries VALUES (?, ?, ?, 1, 90, 0.0001)", (str(uuid4()), question, answer if not change.get("blank") else ""))
            history.close()

    def send(self, text):
        if text != "\r":
            self.typed = text
            if self.batches:  # The input line is drawn over the end of what is still being written.
                self.screen, self.batches = (self.screen + "".join(self.batches)).rstrip("\n")[:-2], []
            self.flush()
            return
        question, self.typed = self.typed, ""
        self.transcript += question + "\n"
        if question == "/exit":
            self.returncode = self.behaviour.get("exit", 0)
            return
        change = self.behaviour.get(question, {})
        if change.get("refused"):
            self.transcript += f"{change['refused']}: words\nReference: daemon-1\n"
            self.prompt()
            return
        self.transcript += f"Backend request is pending.\nReference: job {uuid4()}\n"
        self.log(event="subprocess.Popen")
        if question != LAST or change.get("early"):
            self.finish(question)
        if question == LAST:
            self.pending.parent.mkdir(parents=True, exist_ok=True)
            self.pending.write_bytes(b"ARCANOS-CONTINUATION-DPAPI-1\n" + b"\n" + question.encode("utf-8"))
        if self.behaviour.get("planted_file"):
            (self.root / "data/notes.txt").write_text("credential " + TOKEN, encoding="utf-8")
        if self.behaviour.get("planted_screen"):
            self.transcript += TOKEN[:10] + "\n" + TOKEN[10:] + "\n"  # A narrow window breaks the line.
        if self.behaviour.get("denied"):
            self.log(event="socket.getaddrinfo", allowed=False)
        self.prompt()

    def flush(self):
        self.screen, self.late = self.screen + self.late, ""

    def wait(self, timeout):
        return self.returncode

    def close(self):
        self.flush()
        self.returncode = 1 if self.returncode is None else self.returncode


FIRST, MIDDLE, LAST = "Why is my display flickering?", "Suggest one name for a small bakery.", "Explain how tides form."


@pytest.fixture
def converse(driver, record, monkeypatch):
    """Run the whole conversation against the stand-in, and return the receipt and the private answers."""
    Path(record["daemonRoot"]).mkdir(parents=True)
    wait = driver._wait_for
    monkeypatch.setattr(driver, "ConsoleProcess", StandInConsole)
    monkeypatch.setattr(driver, "time", SimpleNamespace(sleep=StandInConsole.pause))
    monkeypatch.setattr(driver, "_wait_for", lambda console, observation, seconds: wait(console, observation, min(seconds, 0.3)))

    def run(**behaviour):
        stopped = behaviour.pop("stopped", True)
        monkeypatch.setattr(StandInConsole, "behaviour", behaviour)
        monkeypatch.setattr(StandInConsole, "opened", [])
        monkeypatch.setattr(driver, "_fixture_processes_stopped", lambda pids: stopped and len(pids) > 0)
        units = [{"id": "first", "prompt": FIRST}, {"id": "middle", "prompt": MIDDLE}, {"id": "last", "prompt": LAST}]
        receipt = {"completed": False, "failureCode": "DRIVER_FAILED", "units": [], "gracefulExit": False, "restart": None}
        error = None
        try:
            driver.run_driver({**record, "units": units, "restartUnit": "last", "consolePython": CONSOLE_PYTHON}, receipt)
        except Exception as raised:
            error = type(raised).__name__
        private = json.loads((Path(record["caseDirectory"]) / "answers.private.json").read_text(encoding="utf-8"))
        return SimpleNamespace(**{"protectedPendingObserved": None, "network": None, **receipt}, error=error, private=private, consoles=len(StandInConsole.opened),
                               unit={unit["id"]: unit for unit in receipt["units"]}, directory=record["caseDirectory"], left=(Path(record["caseDirectory"]) / "profile-case").exists())

    return run


def test_a_conversation_is_read_back_from_what_the_console_showed_and_stored(converse):
    result = converse()
    assert (result.completed, result.failureCode, result.error, result.gracefulExit, result.left, result.consoles) == (True, None, None, True, False, 4)
    assert result.restart == {"shownBefore": 0, "shownAfter": 1, "shownAgain": 0} and result.protectedPendingObserved is True
    for unit in result.units:
        assert (unit["state"], unit["reduced"], unit["shown"], unit["persisted"], unit["fullTextShown"], unit["tokens"], unit["costMicroUsd"]) == ("answered", False, 1, 1, True, 90, 100)
        assert re.fullmatch(r"[0-9a-f]{64}", unit["jobSha256"]) and re.fullmatch(r"[0-9a-f]{64}", unit["answerSha256"])
    assert len({unit["jobSha256"] for unit in result.units}) == 3 and "Ünicode" in result.private["answers"]["last"]
    assert (result.credentialInFiles, result.credentialOnScreen, result.providerKeyConfigured) == (False, False, False)
    assert result.network == {"observed": 4, "denied": 0, "childProcesses": 3}
    assert "Ünicode" not in json.dumps(result.units, ensure_ascii=False)


@pytest.mark.parametrize(("behaviour", "seen"), [
    ({LAST: {"early": True}}, {"restart": {"shownBefore": 1, "shownAfter": 1, "shownAgain": 0}, "last": {"shown": 2, "persisted": 2}}),
    ({"delivers_again": True}, {"restart": {"shownBefore": 0, "shownAfter": 1, "shownAgain": 1}, "last": {"shown": 2, "persisted": 2}}),
    ({MIDDLE: {"stored": 2}}, {"middle": {"persisted": 2, "shown": 1}}),
    ({MIDDLE: {"cut": True}}, {"middle": {"fullTextShown": False, "persisted": 1}}),
    ({MIDDLE: {"notice": "Response incomplete: the backend marked this\nanswer as shortened or reduced, so parts may be missing."}}, {"middle": {"reduced": True, "state": "answered"}, "first": {"reduced": False}, "last": {"reduced": False}}),
    ({LAST: {"notice": "Response incomplete: the backend marked this answer as shortened or reduced, so parts may be missing."}}, {"last": {"reduced": True}, "middle": {"reduced": False}}),
    ({MIDDLE: {"state": "Response withheld", "blank": True}}, {"middle": {"state": "Response withheld", "shown": 0, "persisted": 0, "answerSha256": None}}),
    ({MIDDLE: {"state": "Response withheld"}}, {"middle": {"state": "Response withheld", "shown": 0, "persisted": 0, "answerSha256": None, "tokens": None}}),
    ({MIDDLE: {"refused": "Backend unavailable"}}, {"middle": {"state": "Backend unavailable", "jobSha256": None, "shown": 0}, "last": {"state": "answered"}}),
    ({LAST: {"state": "Generation failed"}}, {"restart": {"shownBefore": 0, "shownAfter": 0, "shownAgain": 0}, "last": {"state": "Generation failed", "persisted": 0}, "protectedPendingObserved": True}),
    ({LAST: {"refused": "Backend unavailable"}}, {"protectedPendingObserved": False, "last": {"state": "Backend unavailable", "jobSha256": None}}),
    ({"planted_file": True}, {"credentialInFiles": True, "credentialOnScreen": False}),
    ({"planted_screen": True}, {"credentialInFiles": False, "credentialOnScreen": True}),
    ({"denied": True}, {"network": {"observed": 7, "denied": 3, "childProcesses": 3}}),
    ({"exit": 3}, {"gracefulExit": False}),
])
def test_each_defect_of_a_console_reaches_the_receipt(converse, behaviour, seen):
    result = converse(**behaviour)
    assert result.completed is True and result.error is None
    for name, expected in seen.items():
        actual = result.unit[name] if name in result.unit else getattr(result, name)
        assert ({key: actual[key] for key in expected} if name in result.unit else actual) == expected, name


def test_nothing_is_typed_while_the_console_still_writes_an_answer(converse):
    result = converse(**{question: {"batches": True} for question in (FIRST, MIDDLE, LAST)})
    assert result.completed is True
    assert [(unit["state"], unit["fullTextShown"]) for unit in result.units] == [("answered", True)] * 3


def test_an_old_python_is_refused_before_it_reads_anything(driver, monkeypatch, capsys):
    monkeypatch.setattr(driver.sys, "version_info", (3, 9, 18))
    assert driver.main() == 1
    expected = "DRIVER_PYTHON_UNSUPPORTED" if os.name == "nt" else "NATIVE_WINDOWS_REQUIRED"
    assert json.loads(capsys.readouterr().out)["failureCode"] == expected


def test_a_file_that_another_program_holds_costs_no_evidence(converse, driver, monkeypatch):
    remove = driver.shutil.rmtree

    def held(path, ignore_errors=False, **options):
        if not ignore_errors:
            raise PermissionError("held")

    monkeypatch.setattr(driver.shutil, "rmtree", held)
    result = converse()
    assert (result.completed, result.failureCode, result.error, result.left) == (True, None, None, True)
    assert len(result.units) == 3 and result.credentialInFiles is False
    remove(Path(result.directory) / "profile-case")


def test_an_answer_that_was_never_stored_ends_the_conversation_and_keeps_its_transcript(converse):
    result = converse(**{MIDDLE: {"lost": True}})
    assert (result.completed, result.failureCode, result.error, result.units) == (False, "CONVERSATION_FAILED", "TimeoutError", [])
    assert result.private["answers"] == {} and "Answer for: " + MIDDLE in result.private["transcripts"][0]


def test_a_first_console_that_keeps_running_proves_no_recovery(converse):
    result = converse(stopped=False)
    assert (result.completed, result.failureCode, result.restart, result.consoles) == (False, "RESTART_ORIGINAL_PROCESS_STILL_RUNNING", None, 2)


def test_the_receipt_names_both_interpreters_and_the_packages_of_the_console(driver, tmp_path):
    packages = tmp_path / "environment/Lib/site-packages/example-1.2.dist-info"
    packages.mkdir(parents=True)
    (packages / "METADATA").write_text("Metadata-Version: 2.1\nName: Example\nVersion: 1.2\n", encoding="utf-8")
    python = tmp_path / "environment/Scripts/python.exe"
    for text, version in (("home = C:\\Python\nversion = 3.11.7\n", "3.11.7"), ("version_info = 3.12.1.final.0\n", "3.12.1"), ("version = private\n", None)):
        (tmp_path / "environment/pyvenv.cfg").write_text(text, encoding="utf-8")
        runtime = driver.client_runtime(str(python))
        assert (runtime["driverPython"], runtime["consolePython"], runtime["packages"]) == (".".join(map(str, sys.version_info[:3])), version, 1)
    # A plain installation has its packages beside the interpreter.
    plain = driver.client_runtime(str(tmp_path / "environment/python.exe"))
    assert (plain["consolePython"], plain["packages"], plain["packagesSha256"]) == (None, 1, runtime["packagesSha256"])


@pytest.mark.parametrize("stdin", [b"{}\n", b"private text", b""])
def test_the_receipt_names_a_code_and_never_the_input(driver, monkeypatch, capsys, stdin):
    monkeypatch.setattr(sys, "stdin", type("Input", (), {"buffer": io.BytesIO(stdin)})())
    assert driver.main() == 1
    output = capsys.readouterr().out
    receipt = json.loads(output)
    assert receipt["failureCode"] == ("DRIVER_INPUT_INVALID" if os.name == "nt" else "NATIVE_WINDOWS_REQUIRED")
    assert receipt["completed"] is False and "private" not in output


def test_a_failure_reports_its_type_but_not_its_text(driver, record, monkeypatch, capsys):
    if os.name != "nt":
        pytest.skip("The driver runs on Windows only")

    def fail(settings, receipt):
        receipt["failureCode"] = "CONVERSATION_FAILED"
        raise TimeoutError("private question text " + settings["token"])

    monkeypatch.setattr(driver, "run_driver", fail)
    monkeypatch.setattr(sys, "stdin", type("Input", (), {"buffer": io.BytesIO(json.dumps(record).encode() + b"\n")})())
    assert driver.main() == 1
    output = capsys.readouterr().out
    assert (json.loads(output)["failureCode"], json.loads(output)["errorType"]) == ("CONVERSATION_FAILED", "TimeoutError")
    assert "private" not in output and TOKEN not in output


@pytest.mark.parametrize("approved", [True, False])
def test_the_network_guard_opens_exactly_one_more_destination(tmp_path, approved):
    """Without the new setting the guard stays as it was. With it, the name and the port both have to match."""
    script = """
import sys
from local_action_acceptance.guard import install
install()
import json, socket
port, other = int(sys.argv[1]), int(sys.argv[2])
def attempt(work):
    try:
        work()
        return "allowed"
    except PermissionError:
        return "denied"
def connect(host, number):
    with socket.socket() as connection:
        connection.settimeout(5)
        connection.connect((host, number))
result = {"address before its name": attempt(lambda: connect("127.0.0.1", port))}
def by_name():
    address = next(row[4] for row in socket.getaddrinfo("localhost", port, socket.AF_INET, socket.SOCK_STREAM))
    connect(*address)
result["name"] = attempt(by_name)
result["other port"] = attempt(lambda: connect("127.0.0.1", other))
result["other name"] = attempt(lambda: socket.getaddrinfo("example.com", port))
result["listen"] = attempt(lambda: socket.socket().bind(("127.0.0.1", 0)))
print(json.dumps(result))
"""
    log = tmp_path / "network.jsonl"
    with socket.create_server(("127.0.0.1", 0)) as server, socket.create_server(("127.0.0.1", 0)) as second:
        port = server.getsockname()[1]
        env = {name: value for name, value in os.environ.items() if name.upper() in ("PATH", "SYSTEMROOT", "WINDIR")}
        env.update(PYTHONPATH=str(SCRIPTS), ACCEPTANCE_NETWORK_LOG=str(log), ACCEPTANCE_ALLOWED_PORTS="")
        if approved:
            env["ACCEPTANCE_ALLOWED_REMOTE"] = f"localhost:{port}"
        completed = subprocess.run([sys.executable, "-B", "-c", script, str(port), str(second.getsockname()[1])], env=env,
                                   capture_output=True, text=True, encoding="utf-8", timeout=20)
    assert completed.returncode == 0, completed.stderr
    result = json.loads(completed.stdout)
    assert result == {"address before its name": "denied", "name": "allowed" if approved else "denied", "other port": "denied",
                      "other name": "denied", "listen": "denied"}
    purposes = [json.loads(line).get("purpose") for line in log.read_text(encoding="utf-8").splitlines()]
    assert purposes.count("approved_remote") == (1 if approved else 0)
