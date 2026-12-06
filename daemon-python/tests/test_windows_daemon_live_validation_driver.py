"""Fail-closed input and receipt checks for the Windows validation driver."""

import io
import json
from pathlib import Path
import sys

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
