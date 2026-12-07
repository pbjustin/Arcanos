"""Fail-closed input and receipt checks for the Windows validation driver."""

from contextlib import closing
import hashlib
import io
import json
from pathlib import Path
import sqlite3
import sys
from types import SimpleNamespace

import pytest


@pytest.fixture
def driver(monkeypatch):
    monkeypatch.syspath_prepend(str(Path(__file__).resolve().parents[1] / "scripts"))
    import run_windows_daemon_live_validation

    return run_windows_daemon_live_validation


@pytest.fixture
def launch_record():
    return {
        "origin": "http://127.0.0.1:12345",
        "writingToken": "test-fixture-jwt-header.test-fixture-jwt-body.test-fixture-jwt-signature",
        "daemonToken": "test-fixture-daemon-credential-value",
        "controlPlaneToken": "test-fixture-control-credential-value",
        "prompts": ["What is a counted item?", "Summarize the counted items."],
    }


def _encoded(value: dict) -> bytes:
    return json.dumps(value, separators=(",", ":")).encode("utf-8") + b"\n"


def _long_answer(marker):
    body = "The lens can not collect more light. " * 13
    answer = "\n\n".join(f"## Section {number}\n\n{body.strip()}" for number in range(1, 6))
    return answer + "\n\n" + marker


def _console_output(answer, columns):
    rendered = "\n".join(
        "\n".join(line[start:start + columns].rstrip() for start in range(0, len(line), columns))
        for line in answer.split("\n")
    )
    return SimpleNamespace(returncode=None, transcript=rendered, columns=columns, rows=160)


def test_restart_fingerprint_preserves_word_boundaries_despite_console_wrapping(driver):
    prompt = "Explain exposure."
    answer = _long_answer(driver._LONG_MARKER)
    fingerprints = []
    for durable_answer in (answer, answer.replace("can not", "cannot", 1)):
        console = _console_output(durable_answer, columns=7)
        assert "The len\ns can" in console.transcript
        receipt = driver._fresh_receipt()
        rows = [("delivery-fixture", prompt, durable_answer, 1, 100, 0.001)]
        assert driver._verify_restart_delivery(console, rows, prompt, receipt)
        assert receipt["fullAnswerDisplayed"] is True
        fingerprints.append(receipt["answerFingerprint"])

    assert fingerprints[0] != fingerprints[1]
    assert fingerprints[0] == hashlib.sha256(answer.encode("utf-8")).hexdigest()


def test_restart_rejects_display_corruption_even_when_durable_answer_matches(driver, monkeypatch):
    def require_display(_console, observation, _seconds):
        if not observation():
            raise TimeoutError

    monkeypatch.setattr(driver, "_wait_for", require_display)
    answer = _long_answer(driver._LONG_MARKER)
    rows = [("delivery-fixture", "Exposure", answer, 1, 100, 0.001)]
    for altered in (answer.replace("can not", "cannot", 1), answer[:1800],
                    answer[:200] + answer[400:]):
        console = _console_output(altered, columns=240)
        receipt = driver._fresh_receipt()
        assert not driver._verify_restart_delivery(console, rows, "Exposure", receipt)
        assert receipt["failureCode"] == "RESTART_FULL_TERMINAL_TEXT_MISSING"
        assert receipt["answerFingerprint"] == hashlib.sha256(answer.encode("utf-8")).hexdigest()
        assert "terminalRenderFingerprint" not in receipt


def test_restart_preserves_backend_approved_answer_even_if_fixture_marker_is_missing(driver):
    answer = "An approved response with no fixture marker."
    console = _console_output(answer, columns=240)
    receipt = driver._fresh_receipt()
    rows = [("delivery-fixture", "Exposure", answer, 1, 100, 0.001)]
    assert driver._verify_restart_delivery(console, rows, "Exposure", receipt)
    assert receipt["fullAnswerDisplayed"] is True
    assert receipt["finalMarkerVerified"] is False


def test_retrieval_receipt_hashes_validated_result_without_normalizing_or_exposing_text(driver):
    answer = "  Aperture controls the light.\n\n  f/2  "
    job = "fixture-original-job"
    frame = SimpleNamespace(f_locals={"continuation": SimpleNamespace(job_id=job)})
    response = SimpleNamespace(ok=True, value=SimpleNamespace(response_text=answer, tokens_used=17, cost_usd=0.001))

    assert driver._retrieval_receipt(frame, response) == {
        "status": "completed", "jobFingerprint": hashlib.sha256(job.encode()).hexdigest(),
        "answerFingerprint": hashlib.sha256(answer.encode()).hexdigest(), "tokens": 17, "costMicroUsd": 1_000,
    }


def test_failure_retrieval_receipt_has_no_answer_and_does_not_count_pending(driver):
    frame = SimpleNamespace(f_locals={"continuation": SimpleNamespace(job_id="fixture-original-job")})
    pending = SimpleNamespace(ok=False, error=SimpleNamespace(kind="pending"))
    failure = SimpleNamespace(ok=False, error=SimpleNamespace(kind="failed"))

    assert driver._retrieval_receipt(frame, pending) is None
    assert set(driver._retrieval_receipt(frame, failure)) == {"status", "jobFingerprint"}


def test_driver_accepts_one_bounded_local_record(driver, launch_record):
    assert driver.read_driver_input(io.BytesIO(_encoded(launch_record))) == launch_record


@pytest.mark.parametrize(("key", "value"), [
    ("origin", "https://127.0.0.1:12345"),
    ("origin", "http://localhost:12345"),
    ("origin", "http://127.0.0.1:65536"),
    ("origin", "http://127.0.0.1:12345/"),
    ("origin", "http://127.0.0.1:12345@fixture.test"),
    ("writingToken", "test-fixture-invalid-jwt-credential"),
    ("daemonToken", "test-fixture-control-credential-value"),
    ("controlPlaneToken", " test-fixture-control-credential-value"),
    ("prompts", ["/run", "What is a counted item?"]),
    ("prompts", ["What is a counted item?", "Multiline\ninput"]),
    ("prompts", ["One question only"]),
    ("operatorField", "test-fixture-unapproved-value"),
])
def test_driver_rejects_unscoped_inputs(driver, launch_record, key, value):
    launch_record[key] = value
    with pytest.raises(ValueError):
        driver.read_driver_input(io.BytesIO(_encoded(launch_record)))


@pytest.mark.parametrize("mutation", [
    lambda line: line + line,
    lambda line: line[:-1],
    lambda line: b" " * 16384 + line,
    lambda line: b'{"origin":"http://127.0.0.1:12345",' + line[1:],
])
def test_driver_rejects_open_or_ambiguous_frames(driver, launch_record, mutation):
    with pytest.raises(ValueError):
        driver.read_driver_input(io.BytesIO(mutation(_encoded(launch_record))))


def test_history_observation_retries_partial_json(driver, tmp_path, monkeypatch):
    memory = tmp_path / "memory.json"
    memory.write_text('{"conversations":', encoding="utf-8")
    turns = [{"user": "Fixture question", "ai": "Fixture answer"}]
    monkeypatch.setattr(driver, "time", SimpleNamespace(
        monotonic=lambda: 0,
        sleep=lambda _: memory.write_text(json.dumps({"conversations": turns}), encoding="utf-8"),
    ))

    assert driver._observe_history(driver._direct_turns, memory) == turns


def test_history_observation_retries_locked_sqlite(driver, tmp_path, monkeypatch):
    history = tmp_path / "history.db"
    turn = ("fixture-id", "Fixture question", "Fixture answer", 1, 27, 0.0)
    with closing(sqlite3.connect(history, isolation_level=None)) as writer:
        writer.execute(
            "CREATE TABLE conversation_deliveries "
            "(delivery_id, user_text, answer_text, displayed, tokens, cost)"
        )
        writer.execute("INSERT INTO conversation_deliveries VALUES (?,?,?,?,?,?)", turn)
        writer.execute("BEGIN EXCLUSIVE")
        monkeypatch.setattr(driver, "time", SimpleNamespace(
            monotonic=lambda: 0,
            sleep=lambda _: writer.execute("COMMIT"),
        ))

        assert driver._observe_history(driver._recovered_turns, history) == [turn]


@pytest.mark.parametrize("history_type", ["json", "sqlite"])
def test_history_observation_fails_closed_when_file_stays_unreadable(driver, tmp_path, monkeypatch, history_type):
    history = tmp_path / "history"
    history.write_bytes(b'{"conversations":')
    read = driver._direct_turns if history_type == "json" else driver._recovered_turns
    now = 0.0
    waits = []

    def advance(seconds):
        nonlocal now
        waits.append(seconds)
        now += seconds

    monkeypatch.setattr(driver, "time", SimpleNamespace(monotonic=lambda: now, sleep=advance))
    with pytest.raises(driver.HistoryObservationUnavailable):
        driver._observe_history(read, history)
    assert len(waits) > 1
    assert now == driver._HISTORY_OBSERVATION_SECONDS


def test_history_observation_accepts_readable_empty_history(driver, tmp_path):
    memory = tmp_path / "memory.json"
    history = tmp_path / "history.db"
    assert driver._observe_history(driver._direct_turns, memory) == []
    assert driver._observe_history(driver._recovered_turns, history) == []
    memory.write_text('{"conversations":[]}', encoding="utf-8")
    with closing(sqlite3.connect(history)) as db:
        db.execute(
            "CREATE TABLE conversation_deliveries "
            "(delivery_id, user_text, answer_text, displayed, tokens, cost)"
        )
    assert driver._observe_history(driver._direct_turns, memory) == []
    assert driver._observe_history(driver._recovered_turns, history) == []


def test_terminal_failure_fails_if_any_completed_turn_exists(driver, tmp_path):
    memory = tmp_path / "memory.json"
    history = tmp_path / "history.db"
    with closing(sqlite3.connect(history, isolation_level=None)) as db:
        db.execute("CREATE TABLE conversation_deliveries (delivery_id, user_text, answer_text, displayed, tokens, cost)")
        assert driver._verify_failed_history(history, memory, driver._fresh_receipt())
        db.execute("INSERT INTO conversation_deliveries VALUES (?,?,?,?,?,?)", ("id", "question", "answer", 0, 1, 0))
        receipt = driver._fresh_receipt()
        assert not driver._verify_failed_history(history, memory, receipt)
        assert receipt["recoveredTurns"] == 1
        db.execute("DELETE FROM conversation_deliveries")
        memory.write_text('{"conversations":[{"user":"question","ai":"answer"}]}', encoding="utf-8")
        assert not driver._verify_failed_history(history, memory, receipt)
        assert receipt["directTurns"] == 1


@pytest.mark.skipif(sys.platform != "win32", reason="Driver admission requires native Windows")
def test_driver_reports_one_redacted_receipt_for_excessive_json_nesting(driver, launch_record, monkeypatch, capsys):
    prompt = json.dumps(launch_record["prompts"][0]).encode("utf-8")
    record = _encoded(launch_record).replace(prompt, b"[" * 2000 + prompt + b"]" * 2000, 1)
    assert len(record) <= driver._MAX_INPUT_BYTES
    monkeypatch.setattr(sys, "stdin", io.TextIOWrapper(io.BytesIO(record), encoding="utf-8"))
    monkeypatch.setattr(driver, "run_driver", lambda *_: pytest.fail("Invalid input reached the driver"))

    assert driver.main() == 1
    output = capsys.readouterr()
    assert output.err == ""
    assert output.out.count("\n") == 1
    receipt = json.loads(output.out)
    assert receipt["passed"] is False
    assert receipt["failureCode"] == "DRIVER_INPUT_INVALID"
    assert launch_record["writingToken"] not in output.out
    assert launch_record["prompts"][0] not in output.out


@pytest.mark.skipif(sys.platform != "win32", reason="Driver admission requires native Windows")
def test_driver_never_reports_sensitive_failure_content(driver, launch_record, monkeypatch, capsys):
    def raise_fixture_failure(settings, receipt):
        receipt["failureCode"] = "DIRECT_DELIVERY_FAILED"
        raise RuntimeError(settings["writingToken"] + settings["prompts"][0])

    monkeypatch.setattr(driver, "run_driver", raise_fixture_failure)
    monkeypatch.setattr(sys, "stdin", io.TextIOWrapper(io.BytesIO(_encoded(launch_record)), encoding="utf-8"))
    assert driver.main() == 1
    output = capsys.readouterr()
    assert output.err == ""
    assert output.out.count("\n") == 1
    receipt = json.loads(output.out)
    assert receipt["passed"] is False
    assert receipt["failureCode"] == "DIRECT_DELIVERY_FAILED"
    assert launch_record["writingToken"] not in output.out
    assert launch_record["prompts"][0] not in output.out
