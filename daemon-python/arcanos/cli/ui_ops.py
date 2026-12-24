"""
User-interface rendering and speech operations for the CLI.
"""

from __future__ import annotations

import os
from datetime import datetime
from typing import Any, Mapping, Optional, TYPE_CHECKING

from rich.table import Table
from rich.segment import Segment, Segments
from rich.text import Text

from ..cli_ui import build_help_panel, build_stats_table
from ..config import Config
from ..error_handler import logger as error_logger
from ..cli_midlayer import translate
from ..voice_boundary import Persona
from ..cli_intents import truncate_for_tts
from .context import _UNSET_FILTER
from .conversation_failures import WITHHELD_ANSWER_NOTICE
from .trust_state import TrustState
from .cli_policy import load_cli_policy, resolve_workspace_root
from . import state

if TYPE_CHECKING:
    from .cli import ArcanosCLI


def speak_to_user(
    cli: "ArcanosCLI",
    raw_text: str,
    *,
    persona: Persona,
    user_text: str,
    memory: Any,
    debug_voice: bool = False,
    filtered_text: Any = _UNSET_FILTER,
    presentation: str | None = None,
) -> Optional[str]:
    """
    Purpose: Apply presentation safety and render the complete approved text literally.
    Inputs/Outputs: raw response text plus persona/user context; returns filtered response or None.
    Edge cases: Reports withheld/blank output once and returns None without speaking it.
    """
    filtered = filtered_text
    if filtered is _UNSET_FILTER:
        filtered, should_show = translate(
            user_text,
            raw_text,
            source="backend",
            debug=debug_voice,
            presentation=presentation,
        )
        if not should_show:
            filtered = None

    if isinstance(filtered, str) and filtered.strip():
        cli.console.print()
        cli.console.print(Segments([Segment(filtered)]), soft_wrap=True)
        cli.console.print()
    else:
        report_undisplayed_answer(cli, withheld=isinstance(raw_text, str) and bool(raw_text.strip()))
        return None

    return filtered


def report_undisplayed_answer(cli: "ArcanosCLI", *, withheld: bool) -> None:
    """Print the only notice for an answer that is not shown. The other modes keep their neutral sentence."""
    if withheld and Config.is_core_client():
        cli.console.print(WITHHELD_ANSWER_NOTICE, style="red", markup=False)
    else:
        cli.console.print("No displayable response was returned.")


def _reported_boolean(value: Any) -> str:
    """Only backend JSON booleans can report a known boolean measurement."""
    return str(value).lower() if type(value) is bool else "unknown"


def build_system_status_evidence(
    cli: "ArcanosCLI", state_payload: Optional[Mapping[str, Any]], *, trust: TrustState, registry_status: str,
) -> str:
    """Render captured local trust/freshness, backend reports, and unmeasured health."""
    lines = [
        f"Daemon trust (local): {trust.name}",
        f"Daemon registry evidence (local): {registry_status}",
        # Keep the evidence limits before metadata, with complete sentences so
        # bounded speech cannot drop them at a timestamp's decimal point.
        "Backend dependency health: unknown (system-state is not a dependency health probe).",
        "Memory availability: unknown (not measured by system-state).",
        "Memory consistency: unknown (no consistency check performed).",
        "Audit-safe mode: unknown (not measured by system-state).",
        "Intent tracking correctness: unknown (no correctness check performed).",
        "Overall stability and risk: unknown (no comprehensive health or risk assessment performed).",
    ]
    if state_payload:
        backend = state_payload.get("backend")
        backend = backend if isinstance(backend, Mapping) else {}
        freshness = state_payload.get("stateFreshness")
        freshness = freshness if isinstance(freshness, Mapping) else {}
        backend_freshness = freshness.get("backend")
        backend_freshness = backend_freshness if backend_freshness in ("fresh", "stale") else "unknown"
        intent_freshness = freshness.get("intent")
        intent_freshness = intent_freshness if intent_freshness in ("fresh", "stale") else "unknown"
        generated_at = state_payload.get("generatedAt")
        generated_at = state.redact_status_text(generated_at) if isinstance(generated_at, str) else generated_at
        try:
            generated_at = datetime.fromisoformat(generated_at.replace("Z", "+00:00"))
            generated_at = generated_at.isoformat() if generated_at.tzinfo else "unknown"
        except (AttributeError, TypeError, ValueError):
            generated_at = "unknown"
        lines.extend([
            "Backend status read (observed): authenticated GET /system-state succeeded",
            f"Backend-reported connection: {_reported_boolean(backend.get('connected'))}",
            f"Backend-reported registry availability: {_reported_boolean(backend.get('registryAvailable'))} (does not verify daemon registry authentication)",
            f"Backend-reported freshness: {backend_freshness}; generated at: {generated_at}",
            f"Intent freshness (reported): {intent_freshness}",
        ])
    else:
        lines.extend([
            "Backend status read: unavailable (not configured, inaccessible, or invalid response)",
            "Backend-reported freshness: unknown",
            "Intent freshness (reported): unknown",
        ])
    return "\n".join(lines)


def render_system_state_table(cli: "ArcanosCLI", state_payload: Mapping[str, Any]) -> None:
    """
    Purpose: Render backend system state in deterministic table-only format.
    Inputs/Outputs: state payload mapping; prints rich table.
    Edge cases: Missing fields render as safe placeholders.
    """
    intent_payload = state_payload.get("intent") if isinstance(state_payload.get("intent"), Mapping) else {}
    routing_payload = state_payload.get("routing") if isinstance(state_payload.get("routing"), Mapping) else {}
    backend_payload = state_payload.get("backend") if isinstance(state_payload.get("backend"), Mapping) else {}
    freshness_payload = (
        state_payload.get("stateFreshness") if isinstance(state_payload.get("stateFreshness"), Mapping) else {}
    )

    table = Table(title="ARCANOS Reported System State")
    table.add_column("Field", style="cyan", no_wrap=True)
    table.add_column("Value", style="green")

    def add_row(field: str, value: str) -> None:
        """Render one complete, redacted backend value as literal text."""
        table.add_row(field, Text(state.redact_status_text(value)))

    add_row("mode", str(state_payload.get("mode", "unknown")))
    add_row("intent.intentId", str(intent_payload.get("intentId", "null")))
    add_row("intent.label", str(intent_payload.get("label", "null")))
    add_row("intent.status", str(intent_payload.get("status", "null")))
    add_row("intent.phase", str(intent_payload.get("phase", "null")))
    confidence = intent_payload.get("confidence")
    version = intent_payload.get("version")
    add_row("intent.confidence", str(confidence) if confidence is not None else "unknown")
    add_row("intent.version", str(version) if version is not None else "unknown")
    add_row("intent.lastTouchedAt", str(intent_payload.get("lastTouchedAt", "null")))
    add_row("routing.preferred", str(routing_payload.get("preferred", "unknown")))
    add_row("routing.lastUsed", str(routing_payload.get("lastUsed", "unknown")))
    add_row("routing.confidenceGate", str(routing_payload.get("confidenceGate", "unknown")))
    add_row("reported.backend.connected", _reported_boolean(backend_payload.get("connected")))
    add_row("reported.backend.registryAvailable", _reported_boolean(backend_payload.get("registryAvailable")))
    add_row("reported.backend.lastHeartbeatAt", str(backend_payload.get("lastHeartbeatAt", "unknown")))
    add_row("freshness.intent", str(freshness_payload.get("intent", "unknown")))
    add_row("freshness.backend", str(freshness_payload.get("backend", "unknown")))
    add_row("generatedAt", str(state_payload.get("generatedAt", "unknown")))

    cli.console.print(table)


def build_execution_context_summary(cli: "ArcanosCLI") -> dict[str, Any]:
    """
    Purpose: Build a user-facing daemon execution context without exposing secrets.
    Inputs/Outputs: CLI instance; returns deterministic summary fields for rendering or JSON.
    Edge cases: Policy loading failures degrade to unknown sandbox/capabilities.
    """
    try:
        policy = load_cli_policy()
        sandbox_root = resolve_workspace_root(policy)
        allow_prefixes = [
            str(prefix)
            for prefix in policy.get("commandPolicy", {}).get("allowPrefixes") or []
            if str(prefix).strip()
        ]
    except Exception as exc:
        error_logger.warning("Execution context policy resolution failed: %s", type(exc).__name__)
        sandbox_root = "unknown"
        allow_prefixes = []

    backend_configured = bool(Config.BACKEND_URL)
    daemon_workers_started = bool(getattr(cli, "_daemon_running", False))
    registry_fresh = bool(getattr(cli, "backend_client", None)) and state.registry_cache_is_valid(cli)
    railway_runtime = _is_railway_runtime()
    bridge_token_configured = bool((os.environ.get("ARCANOS_CLI_BRIDGE_TOKEN") or "").strip())
    local_bridge_enabled = os.environ.get("ARCANOS_CLI_BRIDGE_ENABLED", "").strip().lower() == "true"
    local_bridge_configured = local_bridge_enabled and bridge_token_configured

    if railway_runtime:
        mode = "Production Runtime"
    elif backend_configured and daemon_workers_started:
        mode = "Local CLI Runtime"
    elif local_bridge_configured:
        mode = "Local Desktop Bridge Configured"
    elif not backend_configured:
        mode = "Disabled"
    else:
        mode = "Unavailable"

    if registry_fresh:
        daemon_state = "Registry authenticated (fresh)"
    elif backend_configured:
        daemon_state = "Configured, registry unverified"
    else:
        daemon_state = "Not configured"

    environment_warning = None
    if railway_runtime:
        environment_warning = "Railway production runtime: this can operate only inside the deployed container sandbox."
    elif local_bridge_configured:
        environment_warning = "Local desktop bridge is configured. Its readiness is unverified."
    elif local_bridge_enabled:
        environment_warning = "Local desktop bridge is enabled. A bridge credential is required."

    execution_mode = "Confirmation required" if Config.CONFIRM_SENSITIVE_ACTIONS else "Policy gated"
    if not allow_prefixes:
        execution_mode = "Read-only"

    if railway_runtime:
        runtime_label = "deployed runtime"
    elif mode == "Local CLI Runtime":
        runtime_label = "local CLI runtime"
    else:
        runtime_label = None

    can_access = [runtime_label] if runtime_label else []
    if sandbox_root != "unknown":
        can_access.append(f"{sandbox_root} workspace")
    can_access.extend(_capability_labels(allow_prefixes))

    cannot_access = [
        "your personal desktop" if railway_runtime else "your personal desktop through the local desktop bridge",
        "unrestricted shell",
        "raw secrets or environment variables",
        "patches touching secret files",
    ]
    if not Config.RUN_ELEVATED:
        cannot_access.append("elevated shell")

    return {
        "mode": mode,
        "daemon": daemon_state,
        "sandbox": sandbox_root,
        "execution": execution_mode,
        "canAccess": can_access,
        "cannotAccess": cannot_access,
        "environmentWarning": environment_warning,
        # The desktop bridge runs independently of this CLI. Configuration alone cannot establish its readiness.
        "canAccessPersonalDesktop": False,
        "localDesktopDaemonReady": False,
    }


def render_execution_context_summary(cli: "ArcanosCLI", summary: Mapping[str, Any] | None = None) -> None:
    """
    Purpose: Render execution context in a compact, human-readable form.
    Inputs/Outputs: CLI instance and optional summary; prints text to console.
    Edge cases: Missing fields render as unknown/empty without secret-bearing fallbacks.
    """
    context = dict(summary or build_execution_context_summary(cli))
    lines = [
        "Execution Context",
        "-----------------",
        f"Mode: {context.get('mode', 'Unknown')}",
        f"Daemon: {context.get('daemon', 'Unknown')}",
        f"Sandbox: {context.get('sandbox', 'unknown')}",
        f"Execution: {context.get('execution', 'Unknown')}",
    ]
    warning = context.get("environmentWarning")
    if isinstance(warning, str) and warning:
        lines.append(f"Warning: {warning}")

    desktop_access = "Yes" if context.get("canAccessPersonalDesktop") else "No"
    lines.append(f"Verified personal desktop access through the bridge: {desktop_access}")
    lines.append("Can access:")
    for item in context.get("canAccess") or []:
        lines.append(f"+ {item}")
    lines.append("Cannot access:")
    for item in context.get("cannotAccess") or []:
        lines.append(f"- {item}")

    cli.console.print("\n".join(lines))


def _is_railway_runtime() -> bool:
    railway_markers = (
        "RAILWAY_ENVIRONMENT",
        "RAILWAY_ENVIRONMENT_ID",
        "RAILWAY_PROJECT_ID",
        "RAILWAY_SERVICE_ID",
        "RAILWAY_DEPLOYMENT_ID",
    )
    return any(bool(os.environ.get(marker)) for marker in railway_markers)


def _capability_labels(allow_prefixes: list[str]) -> list[str]:
    labels: list[str] = []
    normalized = {prefix.lower() for prefix in allow_prefixes}
    git_inspection_commands = ("git status", "git diff", "git log", "git show")
    if any(
        any(prefix.startswith(command) or command.startswith(prefix) for command in git_inspection_commands)
        for prefix in normalized
    ):
        labels.append("read-only git inspection")
    if any(prefix.startswith("npm run") or prefix.startswith("python ") for prefix in normalized):
        labels.append("approved validation commands")
    if allow_prefixes:
        labels.append("allowlisted command proposals")
    labels.append("redacted audit/history summaries")
    return labels


def handle_speak(cli: "ArcanosCLI") -> None:
    """
    Purpose: Replay last user-visible response through TTS.
    Inputs/Outputs: CLI instance; speaks response if available.
    Edge cases: Warns when no prior or no speakable response is available.
    """
    if not cli._last_response:
        # //audit assumption: no response captured yet; risk: confusing no-op; invariant: user receives explicit warning; strategy: print warning.
        cli.console.print("[yellow]Nothing to speak yet.[/yellow]")
        return

    truncated = truncate_for_tts(cli._last_response)
    if not truncated:
        # //audit assumption: truncated text can be empty after filtering; risk: silent speak call; invariant: no empty speak requests; strategy: warn and return.
        cli.console.print("[yellow]Nothing to speak yet.[/yellow]")
        return

    cli.audio.speak(truncated, wait=True)


def handle_stats(cli: "ArcanosCLI") -> None:
    """
    Purpose: Display usage statistics for current session.
    Inputs/Outputs: CLI instance; prints stats table.
    Edge cases: None.
    """
    stats = cli.memory.get_statistics()
    rate_stats = cli.rate_limiter.get_usage_stats()
    table = build_stats_table(
        stats=stats,
        rate_stats=rate_stats,
        max_requests_per_hour=Config.MAX_REQUESTS_PER_HOUR,
        max_tokens_per_day=Config.MAX_TOKENS_PER_DAY,
        max_cost_per_day=Config.MAX_COST_PER_DAY,
    )
    cli.console.print(table)


def handle_context(cli: "ArcanosCLI") -> None:
    """
    Purpose: Display the current daemon execution context and safety boundaries.
    Inputs/Outputs: CLI instance; prints summary.
    Edge cases: Summary builder degrades missing policy fields safely.
    """
    render_execution_context_summary(cli)


def handle_help(cli: "ArcanosCLI") -> None:
    """
    Purpose: Display CLI help text panel.
    Inputs/Outputs: CLI instance; prints help panel.
    Edge cases: None.
    """
    cli.console.print(build_help_panel())


def handle_clear(cli: "ArcanosCLI") -> None:
    """
    Purpose: Clear conversation text from saved history, exports, replay and later requests.
    Inputs/Outputs: CLI instance; clears saved and in-memory conversation and prints confirmation.
    Edge cases: A storage failure is raised before anything else is cleared. Audit records of actions stay.
    """
    saved = cli.memory.clear_conversations()
    cli._last_response = None
    if hasattr(cli, "session"):
        cli.session.short_term_summary = None
    if hasattr(cli, "_activity"):
        state.clear_question_text(cli)
    if hasattr(getattr(cli, "gpt_client", None), "clear_cache"):
        cli.gpt_client.clear_cache()  # A local model's recent answers would be replayed for the same question.
    if saved is False:
        cli.console.print(
            "Conversation history is cleared for now, but the memory file could not be written, so its text returns after a restart.",
            style="red", markup=False,
        )
        return
    cli.console.print("[green]? Conversation history cleared[/green]")


def handle_reset(cli: "ArcanosCLI") -> None:
    """
    Purpose: Reset stored statistics after explicit user confirmation.
    Inputs/Outputs: CLI instance; mutates statistics state on affirmative input.
    Edge cases: No changes applied when user declines.
    """
    confirm = input("Reset all statistics? (y/n): ").lower().strip()
    if confirm == "y":
        # //audit assumption: destructive reset requires explicit yes; risk: accidental reset; invariant: reset only on affirmative confirmation; strategy: gate on 'y'.
        cli.memory.reset_statistics()
        cli.console.print("[green]? Statistics reset[/green]")


__all__ = [
    "build_system_status_evidence",
    "build_execution_context_summary",
    "handle_clear",
    "handle_context",
    "handle_help",
    "handle_reset",
    "handle_speak",
    "handle_stats",
    "render_execution_context_summary",
    "render_system_state_table",
    "report_undisplayed_answer",
    "speak_to_user",
]
