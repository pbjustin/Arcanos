"""
Daemon heartbeat, polling, and command lifecycle operations.
"""

from __future__ import annotations

import hashlib
import json
import os
import threading
import time
from typing import TYPE_CHECKING, Callable

from ..backend_client import BackendRequestError
from ..cli_types import DaemonCommand
from ..config import Config, is_valid_daemon_access_token
from ..error_handler import logger as error_logger
from . import backend_ops
from .cli_policy import redact_output

if TYPE_CHECKING:
    from .cli import ArcanosCLI


_INITIAL_HEARTBEAT_DELAY_S = 2
_MAX_BACKOFF_S = 120
_MAX_BACKOFF_EXPONENT = 4
_SHUTDOWN_JOIN_TIMEOUT_S = 5.0
_GENERIC_DAEMON_THREADS = (
    "_heartbeat_thread",
    "_command_poll_thread",
)
_DAEMON_THREADS = (
    *_GENERIC_DAEMON_THREADS,
    "_action_plan_execution_thread",
    "_local_agent_execution_thread",
)
_WINDOWS_ERROR_ALREADY_EXISTS = 183


def _claim_windows_daemon_owner(instance_id: str) -> Callable[[], None] | None:
    """Hold one native ownership handle for this persisted daemon identity."""
    import ctypes
    from ctypes import wintypes

    kernel = ctypes.WinDLL("kernel32", use_last_error=True)
    kernel.CreateMutexW.argtypes = [ctypes.c_void_p, wintypes.BOOL, wintypes.LPCWSTR]
    kernel.CreateMutexW.restype = wintypes.HANDLE
    kernel.CloseHandle.argtypes = [wintypes.HANDLE]
    kernel.CloseHandle.restype = wintypes.BOOL
    identity = hashlib.sha256(instance_id.encode("utf-8")).hexdigest()
    # Use the creating process's default Windows ACL. Access denied fails
    # closed, as does finding an already-open handle for this identity.
    name = f"Global\\ARCANOSDaemonTransport-{identity}"
    ctypes.set_last_error(0)
    handle = kernel.CreateMutexW(None, False, name)
    already_exists = ctypes.get_last_error() == _WINDOWS_ERROR_ALREADY_EXISTS
    if not handle:
        raise OSError("Windows daemon ownership is unavailable")
    if already_exists:
        kernel.CloseHandle(handle)
        return None

    def release_owner() -> None:
        kernel.CloseHandle(handle)

    # Keep the object alive by handle lifetime. The kernel releases it even
    # if the owner process exits unexpectedly.
    return release_owner


def _release_daemon_owner(cli: "ArcanosCLI") -> None:
    release_owner = getattr(cli, "_daemon_owner_release", None)
    if release_owner is not None:
        release_owner()
        setattr(cli, "_daemon_owner_release", None)


def start_daemon_threads(cli: "ArcanosCLI") -> None:
    """
    Purpose: Launch daemon background threads for heartbeat and command polling.
    Inputs/Outputs: CLI instance; starts daemon threads when backend/token are valid.
    Edge cases: Returns early when already running, backend missing, or token placeholder.
    """
    if cli._daemon_running:
        return
    if any(
        thread is not None and thread.is_alive()
        for thread in (getattr(cli, name, None) for name in _DAEMON_THREADS)
    ):
        error_logger.warning("[DAEMON] Previous daemon workers are still stopping.")
        return
    _release_daemon_owner(cli)
    for name in _DAEMON_THREADS:
        setattr(cli, name, None)

    generic_ready = bool(
        cli.backend_client
        and is_valid_daemon_access_token(Config.DAEMON_ACCESS_TOKEN)
    )
    execution_ready = bool(Config.ACTION_PLAN_EXECUTION_PROTOCOL_V2_ENABLED)
    local_agent_ready = bool(Config.LOCAL_AGENT_ENABLED)
    if not generic_ready and not execution_ready and not local_agent_ready:
        # //audit assumption: invalid daemon-plane credentials cannot authenticate; risk: repeated auth failures/noise; invariant: skip generic thread startup; strategy: guard and log once.
        error_logger.info(
            "[DAEMON] Skipping daemon threads: ARCANOS_DAEMON_ACCESS_TOKEN is not configured."
        )
        return

    if generic_ready and os.name == "nt":
        try:
            release_owner = _claim_windows_daemon_owner(cli.instance_id)
        except (OSError, ValueError):
            error_logger.warning("[DAEMON] Windows daemon ownership could not be established.")
            release_owner = None
        else:
            if release_owner is None:
                error_logger.info("[DAEMON] Another console owns heartbeat and command polling.")
        generic_ready = release_owner is not None
        if not generic_ready and not execution_ready and not local_agent_ready:
            return
        setattr(cli, "_daemon_owner_release", release_owner)

    setattr(cli, "_daemon_stop_event", threading.Event())
    cli._daemon_running = True

    if generic_ready:
        cli._heartbeat_thread = threading.Thread(target=cli._heartbeat_loop, daemon=True, name="daemon-heartbeat")
        cli._heartbeat_thread.start()

        cli._command_poll_thread = threading.Thread(
            target=cli._command_poll_loop,
            daemon=True,
            name="daemon-command-poll",
        )
        cli._command_poll_thread.start()

    if execution_ready:
        from ..action_plan_execution_runner import action_plan_execution_loop

        cli._action_plan_execution_thread = threading.Thread(
            target=action_plan_execution_loop,
            args=(cli,),
            daemon=True,
            name="action-plan-execution-poll",
        )
        cli._action_plan_execution_thread.start()

    if local_agent_ready:
        from ..local_agent.runner import local_agent_execution_loop

        cli._local_agent_execution_thread = threading.Thread(
            target=local_agent_execution_loop,
            args=(lambda: cli._daemon_running, lambda: bool(getattr(cli, "dry_run", False))),
            daemon=True,
            name="local-agent-execution-poll",
        )
        cli._local_agent_execution_thread.start()


def heartbeat_loop(cli: "ArcanosCLI") -> None:
    """
    Purpose: Background thread that sends periodic heartbeats to backend.
    Inputs/Outputs: CLI instance; runs until daemon service stops.
    Edge cases: Applies exponential backoff for HTTP 429 responses.
    """
    stop_event = getattr(cli, "_daemon_stop_event", None) or threading.Event()
    if stop_event.wait(_INITIAL_HEARTBEAT_DELAY_S):
        return
    last_request_time = time.time()
    consecutive_429_count = 0

    while cli._daemon_running and not stop_event.is_set():
        try:
            if not cli.backend_client:
                break

            uptime = time.time() - cli.start_time
            request_start = time.time()
            _time_since_last = request_start - last_request_time

            response = backend_ops.request_daemon_heartbeat(cli, uptime=uptime)

            _request_duration = time.time() - request_start
            last_request_time = time.time()
            status_code = response.status_code
            retry_after = response.headers.get("Retry-After")

            if status_code == 401:
                consecutive_429_count = 0
                error_logger.warning(
                    "[DAEMON] Authentication failed, stopping heartbeat"
                )
                break
            elif status_code == 429:
                consecutive_429_count += 1
                backoff_time = min(
                    _MAX_BACKOFF_S,
                    cli._heartbeat_interval * (2 ** min(consecutive_429_count, _MAX_BACKOFF_EXPONENT)),
                )
                if retry_after:
                    try:
                        backoff_time = max(backoff_time, int(retry_after))
                    except ValueError:
                        pass
                error_logger.warning(
                    "[DAEMON] Heartbeat rate limited (429); backing off %ds (Retry-After respected)",
                    backoff_time,
                )
                if stop_event.wait(backoff_time):
                    break
                continue
            elif status_code != 200:
                consecutive_429_count = 0
                error_logger.error(f"[DAEMON] Heartbeat failed: {response.status_code}")
            else:
                consecutive_429_count = 0

        except Exception as exc:
            consecutive_429_count = 0
            error_logger.error(f"[DAEMON] Heartbeat error: {exc}")

        if stop_event.wait(cli._heartbeat_interval):
            break


def command_poll_loop(cli: "ArcanosCLI") -> None:
    """
    Purpose: Background thread that polls backend command queue and dispatches commands.
    Inputs/Outputs: CLI instance; runs until stopped or backend auth fails.
    Edge cases: Applies exponential backoff for HTTP 429 responses.
    """
    stop_event = getattr(cli, "_daemon_stop_event", None) or threading.Event()
    last_request_time = time.time()
    consecutive_429_count = 0

    while cli._daemon_running and not stop_event.is_set():
        try:
            if not cli.backend_client:
                break

            request_start = time.time()
            _time_since_last = request_start - last_request_time

            response = backend_ops.request_daemon_commands(cli)
            if stop_event.is_set():
                break

            _request_duration = time.time() - request_start
            last_request_time = time.time()
            status_code = response.status_code
            retry_after = response.headers.get("Retry-After")

            if status_code == 200:
                consecutive_429_count = 0
                data = response.json()
                commands = data.get("commands", [])

                if commands:
                    command_ids = []
                    for cmd_data in commands:
                        if stop_event.is_set():
                            break
                        try:
                            command = DaemonCommand(
                                id=cmd_data["id"],
                                name=cmd_data["name"],
                                payload=cmd_data["payload"],
                                issuedAt=cmd_data["issuedAt"],
                            )
                            handled = cli._handle_daemon_command(command)
                            if handled is not False:
                                command_ids.append(command.id)
                        except Exception as exc:
                            error_logger.error(f"[DAEMON] Error handling command {cmd_data.get('id')}: {exc}")

                    if command_ids:
                        try:
                            ack_response = backend_ops.acknowledge_daemon_commands(cli, command_ids)
                            if ack_response.status_code != 200:
                                error_logger.error(f"[DAEMON] Command ack failed: {ack_response.status_code}")
                        except Exception as exc:
                            error_logger.error(f"[DAEMON] Command ack error: {exc}")

            elif status_code == 401:
                consecutive_429_count = 0
                # //audit assumption: backend auth failure invalidates daemon polling; risk: unauthorized request loop; invariant: polling stops on 401; strategy: break loop.
                error_logger.warning("[DAEMON] Authentication failed, stopping command polling")
                break
            elif status_code == 429:
                consecutive_429_count += 1
                backoff_time = min(
                    _MAX_BACKOFF_S,
                    cli._command_poll_interval * (2 ** min(consecutive_429_count, _MAX_BACKOFF_EXPONENT)),
                )
                if retry_after:
                    try:
                        backoff_time = max(backoff_time, int(retry_after))
                    except ValueError:
                        pass
                error_logger.warning(
                    "[DAEMON] Command poll rate limited (429); backing off %ds (Retry-After respected)",
                    backoff_time,
                )
                if stop_event.wait(backoff_time):
                    break
                continue
            else:
                consecutive_429_count = 0
                error_logger.error(f"[DAEMON] Command poll failed: {response.status_code}")

        except BackendRequestError as exc:
            consecutive_429_count = 0
            error_logger.error(f"[DAEMON] Command poll request error: {exc}")
        except Exception as exc:
            consecutive_429_count = 0
            error_logger.error(f"[DAEMON] Command poll error: {exc}")

        if stop_event.wait(cli._command_poll_interval):
            break


def handle_daemon_command(cli: "ArcanosCLI", command: DaemonCommand) -> bool:
    """
    Purpose: Handle daemon commands delivered from backend polling.
    Inputs/Outputs: typed daemon command; dispatches command side effects.
    Edge cases: Unsupported or malformed payloads emit warnings and no-op safely.
    """
    command_name = command.name
    command_payload = command.payload or {}
    activity_detail = (
        command_name
        if command_name == "action_plan"
        else f"{command_name}: {command_payload}"
    )
    cli._append_activity("command", activity_detail)

    if command_name == "ping":
        pass

    elif command_name == "get_status":
        pass

    elif command_name == "get_stats":
        pass

    elif command_name == "run":
        command_text = command_payload.get("command") if isinstance(command_payload, dict) else None
        proposal_id = command_payload.get("proposalId") if isinstance(command_payload, dict) else None
        if isinstance(command_text, str) and command_text.strip():
            cwd = os.path.realpath(os.getcwd())
            expected_proposal_id = _hash_command_proposal(command_text.strip(), cwd)
            if proposal_id != expected_proposal_id:
                cli.console.print("[yellow]Run command rejected: proposalId mismatch or missing[/yellow]")
                return True
            cli.handle_run(command_text.strip())
        else:
            cli.console.print("[yellow]Run command missing 'command' payload[/yellow]")

    elif command_name == "see":
        use_camera = False
        if isinstance(command_payload, dict):
            use_camera = bool(command_payload.get("use_camera", False))
        cli.handle_see(["camera"] if use_camera else [])

    elif command_name == "notify":
        message = command_payload.get("message") if isinstance(command_payload, dict) else None
        if message and isinstance(message, str):
            cli.console.print(
                f"Backend message: {redact_output(message)}", markup=False, highlight=False
            )
        else:
            cli.console.print("[yellow]Notify command missing message[/yellow]")

    elif command_name == "action_plan":
        if not Config.ACTION_PLAN_LEGACY_CHARACTERIZATION_TEST_SEAM:
            cli.console.print(
                "[yellow]Legacy action_plan command refused: dedicated execution assignment required[/yellow]"
            )
            return False
        if isinstance(command_payload, dict):
            from ..action_plan_handler import handle_action_plan

            handle_action_plan(
                plan_data=command_payload,
                console=cli.console,
                backend_client=cli.backend_client,
                instance_id=cli.instance_id,
                run_handler=cli.handle_run,
                confirm_prompt=lambda msg: cli._confirm_action(msg),
            )
        else:
            cli.console.print("[yellow]action_plan command missing payload[/yellow]")

    else:
        cli.console.print(f"[yellow]Unsupported command: {command_name}[/yellow]")

    return True


def _hash_command_proposal(command_text: str, cwd: str) -> str:
    payload = json.dumps(
        {"kind": "command", "command": command_text, "cwd": cwd},
        separators=(",", ":"),
    )
    return f"cli-{hashlib.sha256(payload.encode('utf-8')).hexdigest()[:16]}"


def stop_daemon_service(cli: "ArcanosCLI") -> None:
    """
    Purpose: Stop background daemon threads safely.
    Inputs/Outputs: CLI instance; joins heartbeat/poll threads with timeout.
    Edge cases: No-op when threads are absent.
    """
    cli._daemon_running = False
    stop_event = getattr(cli, "_daemon_stop_event", None)
    if stop_event is not None:
        stop_event.set()
    for name in _DAEMON_THREADS:
        thread = getattr(cli, name, None)
        if thread is not None:
            thread.join(timeout=_SHUTDOWN_JOIN_TIMEOUT_S)
    # A delayed poll may still hold the transport. Preserve ownership until
    # it drains or the owner process exits so another console cannot overlap.
    if not any(
        thread is not None and thread.is_alive()
        for thread in (getattr(cli, name, None) for name in _GENERIC_DAEMON_THREADS)
    ):
        _release_daemon_owner(cli)


__all__ = [
    "command_poll_loop",
    "handle_daemon_command",
    "heartbeat_loop",
    "start_daemon_threads",
    "stop_daemon_service",
]
