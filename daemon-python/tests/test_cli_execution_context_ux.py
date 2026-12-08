from __future__ import annotations

import json
import logging
import sys
import time
from types import SimpleNamespace
from unittest.mock import Mock

import pytest
from arcanos.cli import cli as cli_module
from arcanos.cli import ui_ops
from arcanos.config import Config


def test_execution_context_summary_warns_for_railway_runtime(monkeypatch, tmp_path) -> None:
    monkeypatch.setenv("RAILWAY_ENVIRONMENT_ID", "env-test")
    monkeypatch.setenv("ARCANOS_CLI_SANDBOX_ROOT", str(tmp_path))
    monkeypatch.setattr(Config, "BACKEND_URL", "https://example.invalid")
    monkeypatch.setattr(Config, "CONFIRM_SENSITIVE_ACTIONS", True)
    monkeypatch.setattr(Config, "RUN_ELEVATED", False)
    cli = SimpleNamespace(_daemon_running=True)

    summary = ui_ops.build_execution_context_summary(cli)

    assert summary["mode"] == "Production Runtime"
    assert summary["daemon"] == "Configured, registry unverified"
    assert summary["sandbox"] == str(tmp_path.resolve())
    assert summary["execution"] == "Confirmation required"
    assert summary["canAccessPersonalDesktop"] is False
    assert "your personal desktop" in summary["cannotAccess"]
    assert "Railway production runtime" in summary["environmentWarning"]


def test_execution_context_reports_bridge_configuration_without_asserting_access(monkeypatch, tmp_path) -> None:
    monkeypatch.delenv("RAILWAY_ENVIRONMENT_ID", raising=False)
    monkeypatch.setenv("ARCANOS_CLI_BRIDGE_TOKEN", "test-token")
    monkeypatch.setenv("ARCANOS_CLI_BRIDGE_ENABLED", "true")
    monkeypatch.setenv("ARCANOS_CLI_SANDBOX_ROOT", str(tmp_path))
    monkeypatch.setattr(Config, "BACKEND_URL", None)
    monkeypatch.setattr(Config, "CONFIRM_SENSITIVE_ACTIONS", True)
    cli = SimpleNamespace(_daemon_running=True)

    summary = ui_ops.build_execution_context_summary(cli)

    assert summary["mode"] == "Local Desktop Bridge Configured"
    assert summary["canAccessPersonalDesktop"] is False
    assert summary["localDesktopDaemonReady"] is False
    assert summary["environmentWarning"] == "Local desktop bridge is configured. Its readiness is unverified."
    assert "raw secrets or environment variables" in summary["cannotAccess"]


def test_execution_context_does_not_infer_desktop_access_from_token_only(monkeypatch, tmp_path) -> None:
    monkeypatch.delenv("RAILWAY_ENVIRONMENT_ID", raising=False)
    monkeypatch.setenv("ARCANOS_CLI_BRIDGE_TOKEN", "test-token")
    monkeypatch.delenv("ARCANOS_CLI_BRIDGE_ENABLED", raising=False)
    monkeypatch.setenv("ARCANOS_CLI_SANDBOX_ROOT", str(tmp_path))
    monkeypatch.setattr(Config, "BACKEND_URL", None)
    cli = SimpleNamespace(_daemon_running=False)

    summary = ui_ops.build_execution_context_summary(cli)

    assert summary["mode"] == "Disabled"
    assert summary["canAccessPersonalDesktop"] is False
    assert summary["localDesktopDaemonReady"] is False


def test_execution_context_uses_local_runtime_label_for_local_daemon(monkeypatch, tmp_path) -> None:
    monkeypatch.delenv("RAILWAY_ENVIRONMENT_ID", raising=False)
    monkeypatch.delenv("ARCANOS_CLI_BRIDGE_ENABLED", raising=False)
    monkeypatch.delenv("ARCANOS_CLI_BRIDGE_TOKEN", raising=False)
    monkeypatch.setenv("ARCANOS_CLI_SANDBOX_ROOT", str(tmp_path))
    monkeypatch.setattr(Config, "BACKEND_URL", "http://127.0.0.1:3000")
    cli = SimpleNamespace(_daemon_running=True)

    summary = ui_ops.build_execution_context_summary(cli)

    assert summary["mode"] == "Local CLI Runtime"
    assert summary["daemon"] == "Configured, registry unverified"
    assert "local CLI runtime" in summary["canAccess"]
    assert "deployed runtime" not in summary["canAccess"]


@pytest.mark.parametrize(("age_seconds", "expected"), [
    (1, "Registry authenticated (fresh)"),
    (61, "Configured, registry unverified"),
])
def test_execution_context_uses_authenticated_registry_freshness(monkeypatch, age_seconds, expected) -> None:
    monkeypatch.setattr(Config, "BACKEND_URL", "http://127.0.0.1:3000")
    cli = SimpleNamespace(
        backend_client=object(),
        _daemon_running=True,
        _registry_cache={"version": 1},
        _registry_cache_updated_at=time.time() - age_seconds,
        _registry_cache_updated_monotonic_at=time.monotonic() - age_seconds,
        _registry_cache_ttl_seconds=60,
    )

    assert ui_ops.build_execution_context_summary(cli)["daemon"] == expected


@pytest.mark.parametrize(("generic_workers", "other_workers", "expected"), [
    (True, False, "Started daemon heartbeat and command polling. Heartbeat acceptance is unverified."),
    (False, True, "Started background execution workers."),
    (False, False, "Daemon heartbeat and command polling are inactive in this console."),
])
def test_cli_startup_reports_only_launched_workers(monkeypatch, generic_workers, other_workers, expected) -> None:
    console = Mock()
    monkeypatch.setattr(Config, "BACKEND_URL", "http://127.0.0.1:3000")
    monkeypatch.setattr(cli_module, "Console", Mock(return_value=console))
    for dependency in ("Memory", "GPTClient", "VisionSystem", "AudioSystem", "TerminalController", "BackendApiClient"):
        monkeypatch.setattr(cli_module, dependency, Mock())
    monkeypatch.setattr(cli_module, "PTT_AVAILABLE", False)
    monkeypatch.setattr(cli_module, "get_or_create_instance_id", Mock(return_value="fixture-instance"))
    for operation in ("ensure_startup_sequence", "start_update_checker", "start_debug_server_if_enabled"):
        monkeypatch.setattr(cli_module.bootstrap, operation, Mock())
    monkeypatch.setattr(cli_module.backend_ops, "refresh_registry_cache", Mock())
    monkeypatch.setattr(cli_module.backend_ops, "request_backend_system_state_payload", Mock(return_value=None))

    def start_workers(cli):
        cli._daemon_running = generic_workers or other_workers
        if generic_workers:
            cli._heartbeat_thread = object()
            cli._command_poll_thread = object()

    monkeypatch.setattr(cli_module.ArcanosCLI, "_start_daemon_threads", start_workers)
    cli_module.ArcanosCLI()

    startup_output = "\n".join(call.args[0] for call in console.print.call_args_list)
    assert expected in startup_output
    assert "Backend connection active" not in startup_output


def test_execution_context_detects_broad_git_allow_prefix() -> None:
    labels = ui_ops._capability_labels(["git"])

    assert "read-only git inspection" in labels


def test_execution_context_logs_policy_resolution_failure(monkeypatch, caplog) -> None:
    def _raise_policy_error() -> dict:
        raise RuntimeError("broken policy")

    monkeypatch.setattr(ui_ops, "load_cli_policy", _raise_policy_error)
    monkeypatch.setattr(Config, "BACKEND_URL", None)
    cli = SimpleNamespace(_daemon_running=False)

    with caplog.at_level(logging.WARNING, logger="arcanos"):
        summary = ui_ops.build_execution_context_summary(cli)

    assert summary["sandbox"] == "unknown"
    assert "Execution context policy resolution failed" in caplog.text


def test_context_json_does_not_start_full_cli(monkeypatch, capsys) -> None:
    def _raise_if_started() -> None:
        raise AssertionError("context --json must not start the full CLI runtime")

    monkeypatch.setattr(sys, "argv", ["arcanos", "context", "--json"])
    monkeypatch.setattr(cli_module, "ArcanosCLI", _raise_if_started)
    monkeypatch.setattr(Config, "BACKEND_URL", None)
    monkeypatch.setattr(Config, "CONFIRM_SENSITIVE_ACTIONS", True)
    monkeypatch.delenv("RAILWAY_ENVIRONMENT_ID", raising=False)
    monkeypatch.delenv("ARCANOS_CLI_BRIDGE_TOKEN", raising=False)

    cli_module.main()

    captured = capsys.readouterr()
    payload = json.loads(captured.out)
    assert captured.err == ""
    assert payload["mode"] == "Disabled"
