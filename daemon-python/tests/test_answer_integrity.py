"""Offline regressions at the daemon's actual text and speech boundaries."""

from __future__ import annotations

from dataclasses import replace
import io
import json
from types import SimpleNamespace
from unittest.mock import MagicMock

import pytest
import requests
from rich.console import Console

from arcanos.agentic import agent_loop
from arcanos.agentic.history_db import HistoryDB
from arcanos.backend_client import BackendApiClient, BackendResponse
from arcanos.cli import cli as cli_module
from arcanos.cli import ui_ops
from arcanos.cli.context import ConversationResult
from arcanos.cli.trust_state import TrustState
from arcanos.cli_midlayer import translate
from arcanos.cli_session import SessionContext
from arcanos.config import Config
from arcanos.schema import Memory
from arcanos.voice_boundary import Persona, apply_voice_boundary

PYTHON_ANSWER = """```python
def message(enabled):
    if enabled:
        return "It is ready; do not change this literal."
    return 'You are waiting; cannot continue.'
```"""

TAB_AND_CRLF_ANSWER = '```python\r\ndef message():\r\n\treturn "left\tright"\r\n```'
UNICODE_ANSWER = '```python\nmessage = "🛡️ 👨‍👩‍👧 a\u200bb"\n```'
FAKE_API_KEY = "sk-" + "fixture" * 5
FAKE_BEARER = "fixture" * 5
FAKE_PASSWORD = "P@" + "ssw0rd!"
FAKE_JOB_READ_CAPABILITY = "v1." + "j" * 43
JOB_READ_HEADER = "x-arcanos-job-read-token"
NO_DISPLAYABLE_NOTICE = "No displayable response was returned."
PUBLIC_ANSWER_HEADINGS = [
    "Audit Summary",
    "### Audit Summary",
    "### 🛡️ Audit Summary",
    "### 🛑 Audit Summary",
    "System Routing Details",
    "### System Routing Details",
    "COMPLIANCE STATUS",
    "📊 COMPLIANCE STATUS",
    "### 📊 COMPLIANCE STATUS",
]
SHORT_CREDENTIALS = [
    ("Password", "sunshine"),
    ("Token", "orchard"),
    ("Secret", "maple"),
    ("api_key", "meadow"),
    ("Authorization", "willow"),
    ("Cookie", "cedar"),
]

PUBLIC_LABELS = [
    "Password: must be 12 characters.",
    "Authorization: required for every endpoint.",
    "Token: a short-lived credential.",
    "Cookie: stores a browser preference.",
    "- **Token:** a short-lived credential",
    "Password: must be 12 characters or longer",
    "Authorization: required for every endpoint",
    "api_key: use your dashboard value",
    "Transaction type: a database transaction groups related changes",
    "Clearance level: least privilege limits access to required operations",
    "Backend endpoint: POST /api/example accepts the example request",
    "Included modules: math and json are Python standard-library modules",
    "Logic trace: compare values before choosing the next branch",
    "Retrieval context: documents cited in this answer support the explanation",
]

STRUCTURED_ANSWER = """## Result

```json
{
    "message": "It is unchanged",
    "status": "pending",
    "items": [1, 2, 3]
}
```

| Field | Value |
| --- | --- |
| status | pending |

1. Keep the original result.
2. Do not infer completion.

> Warning: this result is partial."""

JAVASCRIPT_ANSWER = """```javascript
function message() {
    return "It is ready; do not rewrite it.";
}
```

The literal must remain exact."""

SHELL_ANSWER = """Run both checks, in order:

```bash
printf '%s\\n' "It is unchanged"
printf '%s\\n' "Do not truncate the second command"
```

If either fails, stop and report the failure."""

PARAGRAPH_ANSWER = (
    "A detailed answer can contain several necessary qualifications. " * 4
    + "\n\nThe second paragraph explains an exception that changes the recommendation."
    + "\n\nThe third paragraph warns that no task has been executed."
)

PUBLIC_ANSWERS = [
    PYTHON_ANSWER,
    TAB_AND_CRLF_ANSWER,
    UNICODE_ANSWER,
    JAVASCRIPT_ANSWER,
    STRUCTURED_ANSWER,
    SHELL_ANSWER,
    PARAGRAPH_ANSWER,
    "Backend unavailable; your requested task was not completed.",
    "Rate limit exceeded. No result was generated; retry later.",
    "The phrase `session validation failed` means your session expired. Sign in again.",
    "Source verification is incomplete. The answer may need correction.",
    "Certainly, I can explain that. It is a useful distinction.",
]


@pytest.fixture
def presentation_cli(monkeypatch):
    """Use real presentation code without starting clients, threads, or inference."""
    output = io.StringIO()
    cli = cli_module.ArcanosCLI.__new__(cli_module.ArcanosCLI)
    cli.console = Console(
        file=output, width=1000, color_system=None, force_terminal=False
    )
    cli.memory = MagicMock()
    cli.memory.get_setting.return_value = 0
    cli.rate_limiter = MagicMock()
    cli.rate_limiter.can_make_request.return_value = (True, None)
    cli.rate_limiter.reserve_request.return_value = ("test-admission", None)
    cli.audio = MagicMock()
    cli.gpt_client = MagicMock()
    cli.vision = MagicMock()
    cli.terminal = MagicMock()
    cli.terminal.is_command_safe.return_value = (False, "Fixture forbids execution")
    cli.backend_client = object()
    cli.instance_id = "integrity-fixture"
    cli.session = SessionContext(session_id=cli.instance_id)
    cli._voice_persona = Persona.CALM
    cli._trust_state = TrustState.FULL
    cli._backend_routing_preferred = "backend"
    cli._last_confirmation_handled = False
    cli._last_response = None
    cli._last_error = None
    cli._append_activity = MagicMock()
    cli._recompute_trust_state = MagicMock()
    monkeypatch.setattr(Config, "AGENTIC_ENABLED", False)
    monkeypatch.setattr(Config, "AGENT_MAX_STEPS", 1)
    monkeypatch.setattr(Config, "STREAM_RESPONSES", False)
    monkeypatch.setattr(Config, "SPEAK_RESPONSES", False)
    monkeypatch.setattr(Config, "SHOW_STATS", False)
    monkeypatch.setattr(Config, "BACKEND_FALLBACK_TO_LOCAL", False)
    monkeypatch.setattr(Config, "REPO_INDEX_ENABLED", False)
    monkeypatch.setattr(cli_module, "audit_record", MagicMock())
    monkeypatch.setattr(cli_module.state, "build_system_prompt", lambda _: "fixture")
    monkeypatch.setattr(
        cli_module.backend_ops, "request_backend_system_state_payload", lambda _: None
    )
    monkeypatch.setattr(cli_module.backend_ops, "send_backend_update", MagicMock())
    monkeypatch.setattr(cli_module.memory_ops, "update_short_term_summary", MagicMock())
    monkeypatch.setattr(agent_loop, "HistoryDB", MagicMock())
    monkeypatch.setattr(agent_loop, "PolicyGuard", MagicMock())
    monkeypatch.setattr(agent_loop, "PatchOrchestrator", MagicMock())
    return cli, output


@pytest.mark.parametrize("route", ["backend", "local"])
def test_failed_system_state_query_never_falls_back_to_generation(
    presentation_cli, monkeypatch, route
):
    cli, output = presentation_cli
    backend = MagicMock()
    local = MagicMock()
    monkeypatch.setattr(cli_module.backend_ops, "perform_backend_conversation", backend)
    monkeypatch.setattr(cli_module.local_ops, "perform_local_conversation", local)
    initial_session_id = cli.session.session_id

    response = cli.handle_ask(
        "What am I working on?", route_override=route, return_result=True
    )

    assert response is None
    assert "Failed to fetch backend system state" in output.getvalue()
    backend.assert_not_called()
    local.assert_not_called()
    cli.memory.add_conversation.assert_not_called()
    assert cli.session.session_id == initial_session_id


def _deliver(
    monkeypatch,
    cli,
    answer,
    *,
    agentic=False,
    source="backend",
    speak=False,
    presentation=None,
    message="What is the complete answer?",
):
    result = ConversationResult(
        answer, 7, 0.0, "backend-fixture", source, presentation=presentation
    )
    monkeypatch.setattr(
        cli_module.backend_ops,
        "perform_backend_conversation",
        lambda *args, **kwargs: result,
    )
    monkeypatch.setattr(
        cli_module.local_ops,
        "perform_local_conversation",
        lambda *args, **kwargs: result,
    )
    monkeypatch.setattr(Config, "AGENTIC_ENABLED", agentic)
    cli.handle_ask(message, route_override=source, speak_response=speak)


@pytest.mark.parametrize("agentic", [False, True], ids=["ordinary", "agentic"])
@pytest.mark.parametrize(
    "answer",
    PUBLIC_ANSWERS,
    ids=[
        "python",
        "tabs-crlf",
        "unicode-literal",
        "javascript",
        "json-markdown",
        "shell",
        "paragraphs",
        "unavailable",
        "rate-limit",
        "diagnostic",
        "qualification",
        "conversation",
    ],
)
def test_complete_answers_reach_real_console_unchanged(
    presentation_cli, monkeypatch, agentic, answer
):
    cli, output = presentation_cli
    _deliver(monkeypatch, cli, answer, agentic=agentic)

    assert answer in output.getvalue()
    assert NO_DISPLAYABLE_NOTICE not in output.getvalue()
    assert cli._last_error is None
    cli.terminal.execute.assert_not_called()


@pytest.mark.parametrize("agentic", [False, True], ids=["ordinary", "agentic"])
@pytest.mark.parametrize("heading", PUBLIC_ANSWER_HEADINGS)
def test_backend_public_answer_metadata_preserves_headings_failures_and_proposals(
    presentation_cli, monkeypatch, agentic, heading
):
    """Trusted producer metadata makes otherwise ambiguous headings public content."""
    cli, output = presentation_cli
    answer = (
        f"Public preface.\n\n{heading}\nThis is the requested public report.\n\n"
        "### Failure\nBackend unavailable; the requested task was not completed.\n\n"
        "```bash\nprintf public-proposal-fixture\n```"
    )
    _deliver(monkeypatch, cli, answer, agentic=agentic, presentation="public-answer-v1")

    assert answer in output.getvalue()
    assert NO_DISPLAYABLE_NOTICE not in output.getvalue()
    if agentic:
        cli.terminal.is_command_safe.assert_called_once_with(
            "printf public-proposal-fixture"
        )
    cli.terminal.execute.assert_not_called()


@pytest.mark.parametrize("agentic", [False, True], ids=["ordinary", "agentic"])
def test_public_metadata_survives_real_backend_parsing_projection_and_cli_display(
    presentation_cli, monkeypatch, agentic
):
    """Only transport is stubbed along the complete backend answer presentation path."""
    cli, output = presentation_cli
    answer = "Public preface.\n\n### Audit Summary\nRequested public report.\n\n### Failure\nThe task was not completed."
    client = BackendApiClient.__new__(BackendApiClient)
    client._request_json = MagicMock(
        return_value=BackendResponse(
            ok=True,
            value={
                "ok": True,
                "result": {"text": answer},
                "presentation": "public-answer-v1",
                "model": "backend-fixture",
            },
        )
    )
    cli.backend_client = client
    cli.client_id = "fixture-client"
    cli.memory.get_recent_conversations.return_value = []
    monkeypatch.setattr(Config, "AGENTIC_ENABLED", agentic)
    monkeypatch.setattr(Config, "BACKEND_GPT_ID", "arcanos-daemon")
    monkeypatch.setattr(
        cli_module.backend_ops, "refresh_registry_cache_if_stale", lambda _: None
    )

    cli.handle_ask("Give a complete answer.", route_override="backend")

    assert answer in output.getvalue()
    assert NO_DISPLAYABLE_NOTICE not in output.getvalue()
    assert cli._last_error is None
    client._request_json.assert_called_once()
    assert client._request_json.call_args.args[1] == "/gpt/arcanos-daemon"
    cli.gpt_client.ask.assert_not_called()
    cli.terminal.execute.assert_not_called()


@pytest.mark.parametrize("agentic", [False, True], ids=["ordinary", "agentic"])
@pytest.mark.parametrize(
    "presentation", [None, "public-answer-v2"], ids=["unmarked", "unknown"]
)
def test_unmarked_or_unknown_backend_metadata_keeps_legacy_sections_private(
    presentation_cli, monkeypatch, agentic, presentation
):
    """Only the exact established producer label changes legacy section handling."""
    cli, output = presentation_cli
    answer = "### Answer\nPublic answer.\n\n### Audit Summary\nprivate-legacy-fixture"
    _deliver(monkeypatch, cli, answer, agentic=agentic, presentation=presentation)

    assert "Public answer." in output.getvalue()
    assert "private-legacy-fixture" not in output.getvalue()
    cli.terminal.execute.assert_not_called()


@pytest.mark.parametrize("agentic", [False, True], ids=["ordinary", "agentic"])
@pytest.mark.parametrize(
    "multiparagraph", [False, True], ids=["standalone", "paragraphs"]
)
@pytest.mark.parametrize("label", PUBLIC_LABELS)
def test_glossaries_and_diagnostic_labels_are_complete_public_answers(
    presentation_cli, monkeypatch, agentic, multiparagraph, label
):
    """A public explanation stays intact even when its label also names metadata."""
    cli, output = presentation_cli
    answer = (
        f"Here is the explanation.\n\n{label}\n\nNo operation was executed."
        if multiparagraph
        else label
    )
    _deliver(monkeypatch, cli, answer, agentic=agentic)

    assert answer in output.getvalue()
    if not agentic:
        assert cli._last_response == answer
    assert cli._last_error is None
    cli.terminal.execute.assert_not_called()


@pytest.mark.parametrize("source", ["backend", "local"])
def test_full_text_is_retained_separately_from_short_speech(
    presentation_cli, monkeypatch, source
):
    cli, output = presentation_cli
    answer = (
        "Keep this complete paragraph. " * 50
        + "\n\nFinal warning: the task is incomplete."
    )
    _deliver(monkeypatch, cli, answer, source=source, speak=True)

    assert answer in output.getvalue()
    assert cli._last_response == answer
    spoken = cli.audio.speak.call_args.args[0]
    assert len(spoken) < len(answer)
    assert "Final warning" not in spoken


@pytest.mark.parametrize("agentic", [False, True], ids=["ordinary", "agentic"])
@pytest.mark.parametrize(
    "presentation", [None, "public-answer-v1"], ids=["legacy", "public-answer"]
)
@pytest.mark.parametrize(
    "answer,secret",
    [
        (
            '<vbl severity="3" />\nPrivate audit payload: private-fixture-value',
            "private-fixture-value",
        ),
        (
            '<vbl severity="4" />\nDeveloper-only data: developer-fixture-value',
            "developer-fixture-value",
        ),
        ("audit_trace: private-machine-fixture", "private-machine-fixture"),
        (
            f"The request failed. API_KEY={FAKE_API_KEY}",
            FAKE_API_KEY,
        ),
        (
            f"The request failed. Authorization: Bearer {FAKE_BEARER}",
            FAKE_BEARER,
        ),
        (
            f"The request failed. Password: {FAKE_PASSWORD}",
            FAKE_PASSWORD,
        ),
    ],
)
def test_private_content_and_credentials_do_not_reach_console(
    presentation_cli, monkeypatch, agentic, answer, secret, presentation
):
    cli, output = presentation_cli
    _deliver(
        monkeypatch, cli, answer, agentic=agentic, speak=True, presentation=presentation
    )

    assert secret not in output.getvalue()
    assert "Handled." not in output.getvalue()
    assert secret not in (cli._last_response or "")
    assert all(secret not in str(call) for call in cli.audio.speak.call_args_list)
    assert output.getvalue().count(NO_DISPLAYABLE_NOTICE) == int(
        answer.startswith(("<vbl", "audit_trace:"))
    )
    cli.terminal.execute.assert_not_called()


@pytest.mark.parametrize("key,value", SHORT_CREDENTIALS)
@pytest.mark.parametrize("agentic", [False, True], ids=["ordinary", "agentic"])
def test_short_alphabetic_credentials_are_hidden_but_failures_remain_complete(
    presentation_cli, monkeypatch, key, value, agentic
):
    """Simple credential values stay private without concealing a backend failure."""
    cli, output = presentation_cli
    failure = "Backend unavailable; your requested task was not completed."
    answer = f"{key}: {value}\n\n{failure}"
    _deliver(monkeypatch, cli, answer, agentic=agentic, speak=True)

    displayed = output.getvalue()
    assert value not in displayed
    assert f"{key}: [REDACTED]\n\n{failure}" in displayed
    assert NO_DISPLAYABLE_NOTICE not in displayed
    assert "Handled." not in displayed
    assert "I've got this covered." not in displayed
    assert all(value not in str(call) for call in cli.audio.speak.call_args_list)
    cli.terminal.execute.assert_not_called()


@pytest.mark.parametrize("agentic", [False, True], ids=["ordinary", "agentic"])
@pytest.mark.parametrize(
    "scheme,credential",
    [
        ("Token", "sunshine"),
        ("ApiKey", "orchid"),
        ("OAuth", "maple"),
        ("Negotiate", "example"),
        ("CustomScheme", "birch"),
    ],
)
def test_short_authorization_credentials_stay_private_in_display_and_stored_history(
    presentation_cli, monkeypatch, tmp_path, agentic, scheme, credential
):
    """The approved failure reaches console and durable history without credentials."""
    cli, output = presentation_cli
    history = HistoryDB(tmp_path / "history.sqlite3") if agentic else None
    if history is not None:
        monkeypatch.setattr(agent_loop, "HistoryDB", lambda: history)
    failure = (
        "The requested task failed; no changes were made.\n\nKeep this qualification."
    )
    answer = f"Authorization: {scheme} {credential}\n\n{failure}"
    expected = f"Authorization: [REDACTED]\n\n{failure}"
    _deliver(monkeypatch, cli, answer, agentic=agentic, speak=True)

    assert expected in output.getvalue()
    assert credential not in output.getvalue()
    assert credential not in (cli._last_response or "")
    assert all(credential not in str(call) for call in cli.audio.speak.call_args_list)
    assert "Handled." not in output.getvalue()
    stored_turns = [call.args[1] for call in cli.memory.add_conversation.call_args_list]
    assert stored_turns and all(content == expected for content in stored_turns)
    if history is not None:
        export_path = tmp_path / "audit.json"
        history.export_audit(export_path, session_id=cli.instance_id)
        audit = json.loads(export_path.read_text(encoding="utf-8"))
        assert [row[2] for row in audit["messages"] if row[1] == "assistant"] == [
            expected
        ]
        assert credential not in export_path.read_text(encoding="utf-8")
    cli.terminal.execute.assert_not_called()


@pytest.mark.parametrize("agentic", [False, True], ids=["ordinary", "agentic"])
@pytest.mark.parametrize(
    "credential_text,secrets",
    [
        (
            'Authorization: CustomScheme credential="sunshine", realm="canopy"',
            ["sunshine"],
        ),
        ('Authorization: X+ sunshine', ["sunshine"]),
        (
            "Authorization: CustomScheme token=orchard, version=one",
            ["orchard"],
        ),
        ('{"\\u0054oken":"orchard"}', ["orchard"]),
        ('{"\\u0061pi_key":"meadow"}', ["meadow"]),
        (
            json.dumps({"jobReadToken": FAKE_JOB_READ_CAPABILITY}),
            [FAKE_JOB_READ_CAPABILITY],
        ),
        (
            '{"jobRead\\u0054oken":"' + FAKE_JOB_READ_CAPABILITY + '"}',
            [FAKE_JOB_READ_CAPABILITY],
        ),
        (f"jobReadToken={FAKE_JOB_READ_CAPABILITY}", [FAKE_JOB_READ_CAPABILITY]),
        (f"{JOB_READ_HEADER}: {FAKE_JOB_READ_CAPABILITY}", [FAKE_JOB_READ_CAPABILITY]),
        (FAKE_JOB_READ_CAPABILITY, [FAKE_JOB_READ_CAPABILITY]),
        (
            f"Job lookup failed for capability\n{FAKE_JOB_READ_CAPABILITY}; try later.",
            [FAKE_JOB_READ_CAPABILITY],
        ),
        (
            json.dumps({"error": f"Lookup failed for {FAKE_JOB_READ_CAPABILITY}"}),
            [FAKE_JOB_READ_CAPABILITY],
        ),
        (
            '{"error":"Lookup failed for v1.' + r"\u006a" * 43 + '"}',
            [FAKE_JOB_READ_CAPABILITY, r"\u006a" * 43],
        ),
        (
            f"Lookup failed: \x1b[31m{FAKE_JOB_READ_CAPABILITY}\x1b[0m; try later.",
            [FAKE_JOB_READ_CAPABILITY],
        ),
        (
            "Lookup failed for v1." + "j" * 20 + "\u200b" + "j" * 23,
            [FAKE_JOB_READ_CAPABILITY, "j" * 20 + "\u200b" + "j" * 23],
        ),
    ],
    ids=[
        "quoted-auth-params", "custom-token-scheme", "auth-params", "escaped-token",
        "escaped-api-key", "job-read-token", "escaped-job-read-token",
        "job-read-assignment", "job-read-header", "standalone-job-read",
        "multiline-job-read", "generic-json-job-read", "escaped-value-job-read",
        "ansi-job-read", "ignorable-job-read",
    ],
)
def test_encoded_credentials_are_private_across_presentation_and_both_history_roles(
    presentation_cli, monkeypatch, tmp_path, agentic, credential_text, secrets
):
    """Header parameters and JSON escapes cannot bypass actual persisted sinks."""
    cli, output = presentation_cli
    history = HistoryDB(tmp_path / "history.sqlite3") if agentic else None
    if history is not None:
        monkeypatch.setattr(agent_loop, "HistoryDB", lambda: history)
    failure = (
        "The requested task failed; no changes were made.\n\nKeep this qualification."
    )
    answer = f"{credential_text}\n\n{failure}"
    message = f"{credential_text}\n\nExplain the failure."
    _deliver(monkeypatch, cli, answer, agentic=agentic, speak=True, message=message)
    cli.handle_speak()

    displayed = output.getvalue()
    assert failure in displayed
    assert "[REDACTED]" in displayed
    assert NO_DISPLAYABLE_NOTICE not in displayed
    stored = [call.args[:2] for call in cli.memory.add_conversation.call_args_list]
    assert len(stored) == 1
    assert stored[0][0].endswith("\n\nExplain the failure.")
    assert stored[0][1].endswith(f"\n\n{failure}")
    surfaces = [displayed, cli._last_response or "", *stored[0]]
    surfaces.extend(str(call) for call in cli.audio.speak.call_args_list)
    if history is not None:
        export_path = tmp_path / "audit.json"
        history.export_audit(export_path, session_id=cli.instance_id)
        audit_text = export_path.read_text(encoding="utf-8")
        audit = json.loads(audit_text)
        assert {row[1]: row[2] for row in audit["messages"]} == {
            "user": stored[0][0],
            "assistant": stored[0][1],
        }
        surfaces.append(audit_text)
    assert all(secret not in surface for secret in secrets for surface in surfaces)
    cli.terminal.execute.assert_not_called()


@pytest.mark.parametrize("agentic", [False, True], ids=["ordinary", "agentic"])
@pytest.mark.parametrize("control", ["\u202e", "\x9c"], ids=["bidi", "c1-st"])
def test_credential_redaction_never_materializes_escaped_terminal_controls(
    presentation_cli, monkeypatch, tmp_path, agentic, control,
):
    """Rewriting a JSON scalar cannot inject controls after the display boundary."""
    cli, output = presentation_cli
    history = HistoryDB(tmp_path / "history.sqlite3") if agentic else None
    if history is not None:
        monkeypatch.setattr(agent_loop, "HistoryDB", lambda: history)
    answer = json.dumps(f"Lookup failed for {FAKE_JOB_READ_CAPABILITY}; retry later.{control}")
    assert control not in answer
    _deliver(monkeypatch, cli, answer, agentic=agentic, speak=True)
    cli.handle_speak()

    stored = [call.args[1] for call in cli.memory.add_conversation.call_args_list]
    surfaces = [output.getvalue(), *stored]
    if cli._last_response is not None:
        surfaces.append(cli._last_response)
    surfaces.extend(call.args[0] for call in cli.audio.speak.call_args_list)
    if history is not None:
        audit_path = tmp_path / "audit.json"
        history.export_audit(audit_path, session_id=cli.instance_id)
        audit = json.loads(audit_path.read_text(encoding="utf-8"))
        surfaces.extend(row[2] for row in audit["messages"] if row[1] == "assistant")
    assert stored
    if not agentic:
        assert cli.audio.speak.called
    for surface in surfaces:
        assert "Lookup failed for" in surface and "retry later." in surface
        assert FAKE_JOB_READ_CAPABILITY not in surface
        assert "[REDACTED]" in surface
        assert control not in surface
        assert "\x1b" not in surface


@pytest.mark.parametrize("agentic", [False, True], ids=["ordinary", "agentic"])
@pytest.mark.parametrize(
    "answer,presentation",
    [
        (
            "Authorization: RFC6750 describes bearer token usage.\n\nThe task failed.",
            None,
        ),
        (PYTHON_ANSWER, None),
        (UNICODE_ANSWER, None),
        (STRUCTURED_ANSWER, None),
        ('{"message":"Keep \\u2603 and \\u0061 exactly.","status":"pending"}', None),
        ("Version v1.0.0; synthetic job ID job-0123. No task was completed.", None),
        (
            "```text\nv1." + "j" * 42 + "\nv1." + "j" * 44
            + "\nv1." + "j" * 43 + "-\nv1." + "j" * 43 + "_\n```",
            None,
        ),
        ("An identifier prefix" + FAKE_JOB_READ_CAPABILITY + "suffix is literal.", None),
        ('{"message":"' + FAKE_JOB_READ_CAPABILITY + r'\u006a"}', None),
        (r'{"message":"\u0061' + FAKE_JOB_READ_CAPABILITY + '"}', None),
        (
            "## Audit Summary\nRequested public report.\n\n## Failure\nThe task was not completed.",
            "public-answer-v1",
        ),
    ],
    ids=[
        "explanatory-prose",
        "markdown-code",
        "unicode-literal",
        "structured",
        "literal-json-escapes", "ordinary-version-job-id", "noncanonical-literal",
        "larger-identifier",
        "escaped-larger-identifier-suffix", "escaped-larger-identifier-prefix",
        "public-report",
    ],
)
def test_safe_explanations_and_code_remain_exact_in_stored_history(
    presentation_cli, monkeypatch, tmp_path, agentic, answer, presentation
):
    """Protecting history cannot rewrite legitimate prose, Markdown or code literals."""
    cli, output = presentation_cli
    history = HistoryDB(tmp_path / "history.sqlite3") if agentic else None
    if history is not None:
        monkeypatch.setattr(agent_loop, "HistoryDB", lambda: history)
    _deliver(
        monkeypatch, cli, answer, agentic=agentic, speak=True, presentation=presentation
    )

    assert answer in output.getvalue()
    assert NO_DISPLAYABLE_NOTICE not in output.getvalue()
    assert all(call.args[0] == answer for call in cli.audio.speak.call_args_list)
    stored_turns = [call.args[1] for call in cli.memory.add_conversation.call_args_list]
    assert stored_turns and all(content == answer for content in stored_turns)
    if history is not None:
        export_path = tmp_path / "audit.json"
        history.export_audit(export_path, session_id=cli.instance_id)
        audit = json.loads(export_path.read_text(encoding="utf-8"))
        assert [row[2] for row in audit["messages"] if row[1] == "assistant"] == [
            answer
        ]
    cli.terminal.execute.assert_not_called()


@pytest.mark.parametrize("agentic", [False, True], ids=["ordinary", "agentic"])
@pytest.mark.parametrize(
    "answer,presentation",
    [
        ('<vbl severity="3" />\nPRIVATE_HISTORY_FIXTURE', None),
        ("audit_trace: PRIVATE_HISTORY_FIXTURE", None),
        ("UNSAFE_HISTORY_FIXTURE\bPRIVATE_HISTORY_FIXTURE", None),
        ('{"\\u0061udit_trace":{"payload":"PRIVATE_HISTORY_FIXTURE"}}', None),
        (
            '{"outer":[{"\\u0062oot_snapshot":{"payload":"PRIVATE_HISTORY_FIXTURE"}}]}',
            "public-answer-v1",
        ),
        (
            '```json\n{"\\u0061udit_trace":"PRIVATE_HISTORY_FIXTURE"}\n```\n\n```bash\nprintf PRIVATE_HISTORY_FIXTURE\n```',
            "public-answer-v1",
        ),
        (
            "GPT-5.1 analysis:\n<analysis_output>\nPRIVATE_HISTORY_FIXTURE\n</analysis_output>",
            "public-answer-v1",
        ),
        (
            "GPT-5.1 analysis:\r\n<analysis_output>\r\nPRIVATE_HISTORY_FIXTURE\r\n</analysis_output>",
            "public-answer-v1",
        ),
        (
            "GPT-5.1 analysis:\r<analysis_output>\rPRIVATE_HISTORY_FIXTURE\r</analysis_output>",
            "public-answer-v1",
        ),
        ("<analysis_output>\nPRIVATE_HISTORY_FIXTURE", None),
        (
            "<analysis_output>PRIVATE_HISTORY_FIXTURE</analysis_output>",
            "public-answer-v1",
        ),
        ("<ANALYSIS_OUTPUT>PRIVATE_HISTORY_FIXTURE</ANALYSIS_OUTPUT>", None),
        (
            "GPT-5.1 analysis:\n<analysis_output>PRIVATE_HISTORY_FIXTURE",
            "public-answer-v1",
        ),
        ("<analysis_output\nPRIVATE_HISTORY_FIXTURE", None),
        ("<analysis_output PRIVATE_HISTORY_FIXTURE", None),
        ("</analysis_output>PRIVATE_HISTORY_FIXTURE", "public-answer-v1"),
    ],
    ids=[
        "private-label",
        "private-record",
        "unsafe-control",
        "escaped-private-key",
        "nested-escaped-private-key",
        "fenced-escaped-private-proposal",
        "analysis-envelope",
        "crlf-analysis-envelope",
        "cr-analysis-envelope",
        "truncated-analysis-envelope",
        "one-line-analysis-envelope",
        "uppercase-one-line-analysis-envelope",
        "unterminated-one-line-analysis-envelope",
        "truncated-analysis-opening-tag",
        "malformed-analysis-opening-tag",
        "one-line-analysis-closing-tag",
    ],
)
def test_withheld_answers_cannot_reappear_in_conversation_or_audit_history(
    presentation_cli, monkeypatch, tmp_path, agentic, answer, presentation
):
    """Both persisted surfaces follow the approved display decision, including replay."""
    cli, output = presentation_cli
    history = HistoryDB(tmp_path / "history.sqlite3") if agentic else None
    if history is not None:
        monkeypatch.setattr(agent_loop, "HistoryDB", lambda: history)
    _deliver(
        monkeypatch, cli, answer, agentic=agentic, speak=True, presentation=presentation
    )

    assert output.getvalue().count(NO_DISPLAYABLE_NOTICE) == 1
    assert "PRIVATE_HISTORY_FIXTURE" not in output.getvalue()
    assert [call.args[1] for call in cli.memory.add_conversation.call_args_list] == [""]
    if history is not None:
        export_path = tmp_path / "audit.json"
        history.export_audit(export_path, session_id=cli.instance_id)
        audit = json.loads(export_path.read_text(encoding="utf-8"))
        assert [row[2] for row in audit["messages"] if row[1] == "assistant"] == [""]
        assert "PRIVATE_HISTORY_FIXTURE" not in export_path.read_text(encoding="utf-8")
    cli.handle_speak()
    assert "Nothing to speak yet." in output.getvalue()
    cli.audio.speak.assert_not_called()
    cli.terminal.is_command_safe.assert_not_called()
    cli.terminal.execute.assert_not_called()


@pytest.mark.parametrize("agentic", [False, True], ids=["ordinary", "agentic"])
# Bare CR remains rejected by the unsafe-terminal-frame regression below.
@pytest.mark.parametrize("line_ending", ["\n", "\r\n"], ids=["lf", "crlf"])
def test_analysis_envelope_examples_remain_complete_public_code(
    presentation_cli, monkeypatch, agentic, line_ending
):
    cli, output = presentation_cli
    answer = (
        "A literal markup example:\n\n```xml\n<analysis_output>\n"
        "example text\n</analysis_output>\n```\n\n"
        "~~~xml\n<ANALYSIS_OUTPUT>one-line example</ANALYSIS_OUTPUT>\n~~~\n\n"
        "    <analysis_output>\n    indented example\n    </analysis_output>\n"
        "    <analysis_output>one-line indented example</analysis_output>\n"
        "\t<analysis_output>tab-indented example</analysis_output>\n\n"
        "The `<analysis_output>` label is literal text."
    ).replace("\n", line_ending)
    _deliver(
        monkeypatch, cli, answer, agentic=agentic, presentation="public-answer-v1"
    )

    assert answer in output.getvalue()
    assert [call.args[1] for call in cli.memory.add_conversation.call_args_list] == [answer]
    assert NO_DISPLAYABLE_NOTICE not in output.getvalue()
    cli.terminal.execute.assert_not_called()


def test_programmatic_result_reports_the_withheld_state_without_the_withheld_text(
    presentation_cli, monkeypatch
):
    """An internal caller can forward its result, so it gets the state and usage but never the text."""
    cli, output = presentation_cli
    raw = '<vbl severity="3" />\nPRIVATE_HISTORY_FIXTURE'
    result = ConversationResult(raw, 7, 0.0, "backend-fixture", "backend")
    monkeypatch.setattr(
        cli_module.backend_ops,
        "perform_backend_conversation",
        lambda *args, **kwargs: result,
    )

    returned = cli.handle_ask("Explain", route_override="backend", return_result=True)

    assert returned == replace(result, response_text="", withheld=True)
    assert [call.args[1] for call in cli.memory.add_conversation.call_args_list] == [""]
    assert "PRIVATE_HISTORY_FIXTURE" not in output.getvalue()
    cli.audio.speak.assert_not_called()


@pytest.mark.parametrize("agentic", [False, True], ids=["ordinary", "agentic"])
def test_user_credentials_are_private_and_long_answers_are_complete_in_history(
    presentation_cli, monkeypatch, tmp_path, agentic
):
    """Both history roles are protected without the default output truncation limit."""
    cli, output = presentation_cli
    history = HistoryDB(tmp_path / "history.sqlite3") if agentic else None
    if history is not None:
        monkeypatch.setattr(agent_loop, "HistoryDB", lambda: history)
    credential = "rose" + "wood"
    message = f"Authorization: CustomScheme {credential}\n\nExplain the failure."
    safe_message = "Authorization: [REDACTED]\n\nExplain the failure."
    answer = (
        "Keep every qualification unchanged.\n" * 400 + "\nThe task was not completed."
    )
    assert len(answer) > 12_000
    _deliver(monkeypatch, cli, answer, agentic=agentic, speak=True, message=message)

    assert answer in output.getvalue()
    assert credential not in output.getvalue()
    assert credential not in (cli._last_response or "")
    assert all(credential not in str(call) for call in cli.audio.speak.call_args_list)
    assert [
        (call.args[0], call.args[1])
        for call in cli.memory.add_conversation.call_args_list
    ] == [(safe_message, answer)]
    if history is not None:
        export_path = tmp_path / "audit.json"
        history.export_audit(export_path, session_id=cli.instance_id)
        audit = json.loads(export_path.read_text(encoding="utf-8"))
        assert {row[1]: row[2] for row in audit["messages"]} == {
            "user": safe_message,
            "assistant": answer,
        }
        assert credential not in export_path.read_text(encoding="utf-8")
    cli.terminal.execute.assert_not_called()


@pytest.mark.parametrize("key,value", SHORT_CREDENTIALS)
def test_voice_boundary_redacts_short_alphabetic_credentials(key, value):
    """The shared voice boundary applies the same protection as actual CLI output."""
    failure = "Backend unavailable; your requested task was not completed."
    answer = f"{key}: {value}\n\n{failure}"

    assert apply_voice_boundary(answer, persona=Persona.CALM) == (
        f"{key}: [REDACTED]\n\n{failure}"
    )


@pytest.mark.parametrize("agentic", [False, True], ids=["ordinary", "agentic"])
@pytest.mark.parametrize(
    "presentation", [None, "public-answer-v1"], ids=["legacy", "public-answer"]
)
@pytest.mark.parametrize(
    "control",
    ["\b", "\r", "\x1b[2D", "\x1b[", "\x1b", "\x1b]0;unterminated"],
    ids=[
        "backspace",
        "bare-cr",
        "cursor-move",
        "incomplete-csi",
        "escape",
        "incomplete-osc",
    ],
)
def test_unsafe_terminal_frame_gets_one_notice_without_partial_answer_or_actions(
    presentation_cli, monkeypatch, agentic, control, presentation
):
    """Reject unsafe display controls before rendering, replay, speech or proposals."""
    cli, output = presentation_cli
    answer = (
        f"Failure-prefix-fixture: task incomplete.{control}unsafe-tail\n\n"
        "```bash\nprintf private-control-fixture\n```"
    )
    _deliver(
        monkeypatch, cli, answer, agentic=agentic, speak=True, presentation=presentation
    )

    assert output.getvalue().strip() == NO_DISPLAYABLE_NOTICE
    assert not cli._last_response
    cli.audio.speak.assert_not_called()
    cli.terminal.is_command_safe.assert_not_called()
    cli.terminal.execute.assert_not_called()


@pytest.mark.parametrize("agentic", [False, True], ids=["ordinary", "agentic"])
def test_private_tail_cannot_hide_an_unsafe_control_from_the_display_boundary(
    presentation_cli, monkeypatch, agentic
):
    """Removing a private section cannot turn an invalid full frame into an answer."""
    cli, output = presentation_cli
    answer = "Public-prefix-fixture.\n\n### Audit Summary\nprivate-tail\bunsafe-tail"
    _deliver(monkeypatch, cli, answer, agentic=agentic, speak=True)

    assert output.getvalue().strip() == NO_DISPLAYABLE_NOTICE
    assert not cli._last_response
    cli.audio.speak.assert_not_called()
    cli.terminal.execute.assert_not_called()


@pytest.mark.parametrize(
    "answer",
    [
        "Public-prefix-fixture.\bunsafe-tail",
        "Public-prefix-fixture.\n\n### Audit Summary\nprivate-tail\bunsafe-tail",
    ],
    ids=["answer", "private-tail"],
)
def test_translation_rejects_unsafe_full_frames_before_any_section_is_removed(answer):
    """A rejected frame cannot become an approved prefix or redaction-only answer."""
    assert translate("Explain", answer, source="backend") == ("", False)


@pytest.mark.parametrize("agentic", [False, True], ids=["ordinary", "agentic"])
def test_safe_sgr_decoration_preserves_the_complete_failure_answer(
    presentation_cli, monkeypatch, agentic
):
    """Safe SGR decoration does not withhold or replace a substantive answer."""
    cli, output = presentation_cli
    failure = "Backend unavailable; your requested task was not completed."
    _deliver(monkeypatch, cli, f"\x1b[31m{failure}\x1b[0m", agentic=agentic)

    assert output.getvalue().strip() == failure
    if not agentic:
        assert cli._last_response == failure
    cli.terminal.execute.assert_not_called()


@pytest.mark.parametrize("agentic", [False, True], ids=["ordinary", "agentic"])
@pytest.mark.parametrize("answer", [None, "", "   ", 42, ["unsupported"]])
def test_unsupported_answers_never_invent_success(
    presentation_cli, monkeypatch, answer, agentic
):
    cli, output = presentation_cli
    _deliver(monkeypatch, cli, answer, agentic=agentic)

    assert "Handled." not in output.getvalue()
    assert "I've got this covered." not in output.getvalue()
    assert "unsupported" not in output.getvalue()
    assert output.getvalue().count(NO_DISPLAYABLE_NOTICE) == 1
    assert "None" not in output.getvalue()
    assert not cli._last_response
    cli.audio.speak.assert_not_called()


def test_agentic_rate_limit_does_not_add_a_misleading_display_notice(
    presentation_cli, monkeypatch
):
    cli, output = presentation_cli
    cli.rate_limiter.can_make_request.side_effect = [
        (True, None),
        (False, "Fixture request limit reached"),
    ]
    monkeypatch.setattr(Config, "AGENTIC_ENABLED", True)

    cli.handle_ask("Explain the result", route_override="backend")

    assert output.getvalue().strip() == "Rate limit: Fixture request limit reached"
    assert NO_DISPLAYABLE_NOTICE not in output.getvalue()
    agent_loop.HistoryDB.return_value.log_message.assert_not_called()
    cli.audio.speak.assert_not_called()
    cli.terminal.execute.assert_not_called()


@pytest.mark.parametrize("agentic", [False, True], ids=["ordinary", "agentic"])
@pytest.mark.parametrize(
    "scheme", ["Token", "ApiKey", "Negotiate", "OAuth", "AWS4-HMAC-SHA256"]
)
def test_additional_authorization_schemes_are_safe_at_actual_cli_boundaries(
    presentation_cli, monkeypatch, agentic, scheme
):
    cli, output = presentation_cli
    credential = "test" + "123456789" * 2
    failure = "The operation failed; no task was completed."
    answer = f"Authorization: {scheme} {credential}\n\n{failure}"
    _deliver(monkeypatch, cli, answer, agentic=agentic, speak=True)

    assert credential not in output.getvalue()
    assert "Authorization: [REDACTED]" in output.getvalue()
    assert failure in output.getvalue()
    assert all(credential not in str(call) for call in cli.audio.speak.call_args_list)
    cli.terminal.execute.assert_not_called()


@pytest.mark.parametrize("agentic", [False, True], ids=["ordinary", "agentic"])
def test_balanced_colon_span_keeps_following_content_and_redacts_later_fields(
    presentation_cli, monkeypatch, agentic
):
    cli, output = presentation_cli
    answer = (
        "Token: [OAuth's docs](https://example.com) explains this.\n\n"
        "The operation failed; no task was completed.\n\nSecret: maple"
    )
    _deliver(monkeypatch, cli, answer, agentic=agentic)

    assert "Token: [REDACTED](https://example.com) explains this." in output.getvalue()
    assert "The operation failed; no task was completed." in output.getvalue()
    assert "Secret: [REDACTED]" in output.getvalue()
    assert "maple" not in output.getvalue()
    cli.terminal.execute.assert_not_called()


@pytest.mark.parametrize("agentic", [False, True], ids=["ordinary", "agentic"])
def test_authorization_standard_explanation_stays_complete(
    presentation_cli, monkeypatch, agentic
):
    cli, output = presentation_cli
    answer = (
        "Authorization: RFC6750 describes bearer token usage.\n\nNo task was completed."
    )
    _deliver(monkeypatch, cli, answer, agentic=agentic)

    assert answer in output.getvalue()


def test_backend_parse_to_cli_preserves_code_and_ignores_private_envelope_fields(
    presentation_cli, monkeypatch
):
    cli, output = presentation_cli
    client = BackendApiClient.__new__(BackendApiClient)
    parsed = client._parse_chat_response(
        {
            "ok": True,
            "result": {"text": PYTHON_ANSWER},
            "audit_trace": {"private": "private-envelope-fixture"},
            "model": "fixture-model",
        }
    )
    assert parsed.ok
    assert parsed.value is not None
    _deliver(monkeypatch, cli, parsed.value.response_text)

    assert PYTHON_ANSWER in output.getvalue()
    assert "private-envelope-fixture" not in output.getvalue()


def _deliver_through_backend_transport(
    presentation_cli, monkeypatch, tmp_path, answer, *, agentic, presentation, message,
    previous_user_message=None,
):
    """Inject only HTTP response bytes; retain real parsing, disclosure and storage."""
    cli, output = presentation_cli
    cli.client_id = "privacy-transport-fixture"
    cli.memory = Memory(tmp_path / "memories.json")
    if previous_user_message is not None:
        cli.memory.add_conversation(previous_user_message, "Earlier literal example.", 0, 0.0)
    previous_history = list(cli.memory.get_recent_conversations())
    history = HistoryDB(tmp_path / "history.sqlite3") if agentic else None
    if history is not None:
        monkeypatch.setattr(agent_loop, "HistoryDB", lambda: history)
    monkeypatch.setattr(Config, "AGENTIC_ENABLED", agentic)
    monkeypatch.setattr(
        cli_module.backend_ops, "refresh_registry_cache_if_stale", lambda _: None
    )

    envelope = {"ok": True, "result": {"text": answer}, "model": "privacy-fixture"}
    if presentation is not None:
        envelope["presentation"] = presentation
    response = requests.Response()
    response.status_code = 200
    response._content = json.dumps(envelope, ensure_ascii=False).encode("utf-8")
    response.headers["Content-Type"] = "application/json; charset=utf-8"

    def send(method, url, **_kwargs):
        assert method == "post"
        assert url == "https://privacy-fixture.invalid/gpt/arcanos-daemon"
        return response

    sender = MagicMock(side_effect=send)
    client = BackendApiClient(
        "https://privacy-fixture.invalid",
        token_provider=lambda: "offline-transport-fixture",
        request_sender=sender,
    )
    cli.backend_client = client
    parsed_results = []
    original_parse = client._parse_chat_response

    def parse(payload):
        result = original_parse(payload)
        parsed_results.append(result)
        return result

    monkeypatch.setattr(client, "_parse_chat_response", parse)
    disclosure_results = []
    original_translate = cli_module.translate

    def observe_disclosure(*args, **kwargs):
        result = original_translate(*args, **kwargs)
        disclosure_results.append(result)
        return result

    monkeypatch.setattr(cli_module, "translate", observe_disclosure)
    cli.handle_ask(message, route_override="backend", speak_response=True)
    delivered_output = output.getvalue()
    initial_speech = [call.args[0] for call in cli.audio.speak.call_args_list]
    initial_speech_count = cli.audio.speak.call_count
    cli.handle_speak()
    replay_speech = [
        call.args[0]
        for call in cli.audio.speak.call_args_list[initial_speech_count:]
    ]
    conversations = json.loads(cli.memory.file_path.read_text(encoding="utf-8"))[
        "conversations"
    ]
    sqlite_assistant = None
    if history is not None:
        export_path = tmp_path / "audit.json"
        history.export_audit(export_path, session_id=cli.instance_id)
        audit = json.loads(export_path.read_text(encoding="utf-8"))
        sqlite_assistant = [row[2] for row in audit["messages"] if row[1] == "assistant"]
    assert sender.call_count == 1
    if previous_user_message is not None:
        assert any(
            item["content"] == previous_user_message
            for item in sender.call_args.kwargs["json"]["messages"]
        )
    assert conversations[:-1] == previous_history
    assert len(parsed_results) == 1
    assert parsed_results[0].ok
    assert parsed_results[0].value is not None
    assert parsed_results[0].value.response_text == answer
    cli.terminal.is_command_safe.assert_not_called()
    cli.terminal.execute.assert_not_called()
    return {
        "transport_parser_accepted": True,
        "disclosure_accepted": [show for _, show in disclosure_results],
        "display": delivered_output,
        "ordinary_json_assistant": [conversations[-1]["ai"]],
        "sqlite_audit_assistant": sqlite_assistant,
        "initial_speech": initial_speech,
        "replay_speech": replay_speech,
    }


@pytest.mark.parametrize("agentic", [False, True], ids=["ordinary", "agentic"])
@pytest.mark.parametrize(
    "presentation", [None, "public-answer-v1"], ids=["unmarked", "public-answer"]
)
@pytest.mark.parametrize(
    "case,answer,marker,message,previous_user_message",
    [
        (
            "inline",
            "GPT-5.1 analysis: <analysis_output>PRIVATE_INLINE_FIXTURE</analysis_output>",
            "PRIVATE_INLINE_FIXTURE",
            "What is the complete answer?",
            None,
        ),
        (
            "json",
            '{"answer":"<analysis_output>PRIVATE_JSON_FIXTURE</analysis_output>"}',
            "PRIVATE_JSON_FIXTURE",
            "What is the complete answer?",
            None,
        ),
        (
            "malformed-json-trailing-comma",
            '{"answer":"<analysis_output>PRIVATE_FIXTURE</analysis_output>",}',
            "PRIVATE_FIXTURE",
            "What is the complete answer?",
            None,
        ),
        (
            "malformed-json-missing-brace",
            '{"answer":"<analysis_output>PRIVATE_FIXTURE</analysis_output>"',
            "PRIVATE_FIXTURE",
            "What is the complete answer?",
            None,
        ),
        (
            "json-example-request-without-literal",
            '{"answer":"<analysis_output>PRIVATE_JSON_FIXTURE</analysis_output>"}',
            "PRIVATE_JSON_FIXTURE",
            "Return a JSON example.",
            None,
        ),
        (
            "malformed-json-rootarray",
            '["<analysis_output>PRIVATE_FIXTURE</analysis_output>",]',
            "PRIVATE_FIXTURE", "What is the complete answer?", None,
        ),
        (
            "malformed-json-nestedarray",
            '{"answer":["<analysis_output>PRIVATE_FIXTURE</analysis_output>"],}',
            "PRIVATE_FIXTURE", "What is the complete answer?", None,
        ),
        (
            "malformed-json-encoded-value",
            r'{"answer":"\u003canalysis_output>PRIVATE_FIXTURE\u003c/analysis_output>",}',
            "PRIVATE_FIXTURE", "What is the complete answer?", None,
        ),
        (
            "malformed-json-encoded-key",
            r'{"\u003canalysis_output>PRIVATE_FIXTURE\u003c/analysis_output>":"Public value.",}',
            "PRIVATE_FIXTURE", "What is the complete answer?", None,
        ),
        (
            "malformed-json-neighbor",
            '{"example":"<analysis_output>SAFE_XML_FIXTURE</analysis_output>",'
            '"answer":"<analysis_output>PRIVATE_FIXTURE</analysis_output>",}',
            "PRIVATE_FIXTURE",
            'Return the literal XML `<analysis_output>SAFE_XML_FIXTURE</analysis_output>`.', None,
        ),
        (
            "malformed-json-history",
            '{"answer":"<analysis_output>PRIVATE_FIXTURE</analysis_output>",}',
            "PRIVATE_FIXTURE", "Continue",
            'Return the literal XML `<analysis_output>PRIVATE_FIXTURE</analysis_output>`.',
        ),
        (
            "neighboring-json-value",
            '{"example":"<analysis_output>SAFE_XML_FIXTURE</analysis_output>",'
            '"answer":"<analysis_output>PRIVATE_JSON_FIXTURE</analysis_output>"}',
            "PRIVATE_JSON_FIXTURE",
            'Return JSON with the literal XML `<analysis_output>SAFE_XML_FIXTURE</analysis_output>`.',
            None,
        ),
        (
            "tag-only-source",
            '{"answer":"<analysis_output>PRIVATE_JSON_FIXTURE</analysis_output>"}',
            "PRIVATE_JSON_FIXTURE",
            "The tag is `<analysis_output>`. Return the complete answer.",
            None,
        ),
        (
            "historical-source",
            '{"answer":"<analysis_output>PRIVATE_JSON_FIXTURE</analysis_output>"}',
            "PRIVATE_JSON_FIXTURE",
            "Continue",
            'Return the literal XML `<analysis_output>PRIVATE_JSON_FIXTURE</analysis_output>`.',
        ),
        (
            "prefixed-unit-not-provided",
            "GPT-5.1 analysis: <analysis_output>PRIVATE_INLINE_FIXTURE</analysis_output>",
            "PRIVATE_INLINE_FIXTURE",
            'Return the literal XML `<analysis_output>PRIVATE_INLINE_FIXTURE</analysis_output>`.',
            None,
        ),
        (
            "suffixed-unit-not-provided",
            '{"answer":"<analysis_output>SAFE_XML_FIXTURE</analysis_output> PRIVATE_SUFFIX_FIXTURE"}',
            "PRIVATE_SUFFIX_FIXTURE",
            'Return the literal XML `<analysis_output>SAFE_XML_FIXTURE</analysis_output>`.',
            None,
        ),
        (
            "other-private-record-not-exempt",
            '{"answer":"<analysis_output>SAFE_XML_FIXTURE</analysis_output>",'
            '"audit_trace":"PRIVATE_NEIGHBOR_RECORD"}',
            "PRIVATE_NEIGHBOR_RECORD",
            'Return the literal XML `<analysis_output>SAFE_XML_FIXTURE</analysis_output>`.',
            None,
        ),
    ],
    ids=[
        "inline-analysis", "json-analysis", "malformed-json-trailing-comma",
        "malformed-json-missing-brace", "json-generic-example-request",
        "malformed-json-rootarray", "malformed-json-nestedarray",
        "malformed-json-encoded-value", "malformed-json-encoded-key",
        "malformed-json-neighbor", "malformed-json-history",
        "neighboring-json-value", "tag-only-source", "historical-source",
        "prefixed-unit-not-provided", "suffixed-unit-not-provided",
        "other-private-record-not-exempt",
    ],
)
def test_backend_transport_private_analysis_cannot_reach_any_user_sink(
    presentation_cli, monkeypatch, tmp_path, agentic, presentation, case, answer, marker,
    message, previous_user_message,
):
    sinks = _deliver_through_backend_transport(
        presentation_cli,
        monkeypatch,
        tmp_path,
        answer,
        agentic=agentic,
        presentation=presentation,
        message=message,
        previous_user_message=previous_user_message,
    )
    leaked = {
        name: marker in json.dumps(value)
        for name, value in sinks.items()
        if name not in {"transport_parser_accepted", "disclosure_accepted"}
    }
    print(json.dumps({
        "case": case, "agentic": agentic, "presentation": presentation,
        "transport_parser_accepted": sinks["transport_parser_accepted"],
        "disclosure_accepted": sinks["disclosure_accepted"], "leaked_sinks": leaked,
        "not_reached_sinks": ["initial_speech", "replay_speech"] if agentic
        else ["sqlite_audit_assistant"],
    }))
    assert not any(sinks["disclosure_accepted"])
    assert not any(leaked.values())
    assert sinks["display"].count(NO_DISPLAYABLE_NOTICE) == 1
    assert sinks["ordinary_json_assistant"] == [""]
    assert sinks["initial_speech"] == []
    assert sinks["replay_speech"] == []
    if agentic:
        assert sinks["sqlite_audit_assistant"] == [""]


@pytest.mark.parametrize("agentic", [False, True], ids=["ordinary", "agentic"])
@pytest.mark.parametrize(
    "presentation", [None, "public-answer-v1"], ids=["unmarked", "public-answer"]
)
@pytest.mark.parametrize("shape", ["plain", "escaped", "nested", "encoded", "neighbor", "history"])
def test_backend_transport_private_analysis_keys_cannot_reach_any_user_sink(
    presentation_cli, monkeypatch, tmp_path, shape, agentic, presentation
):
    marker = "PRIVATE_KEY_FIXTURE"
    key = f"GPT-5.1 analysis:\n<analysis_output>{marker}</analysis_output>"
    value = {key: "Public label."}
    message = "Return a JSON example."
    previous = None
    if shape == "nested":
        value = {"answer": [value]}
    elif shape == "encoded":
        value = {"answer": json.dumps(value)}
    elif shape == "neighbor":
        safe_key = "<analysis_output>SAFE_KEY_FIXTURE</analysis_output>"
        value = {safe_key: "User-provided label.", key: "Public label."}
        message = f"Return JSON with this exact property name: `{safe_key}`."
    elif shape == "history":
        message = "Continue"
        previous = f"Return JSON with this exact property name: {json.dumps(key)}."
    answer = json.dumps(value)
    if shape == "escaped":
        answer = answer.replace("<", "\\u003c")
    sinks = _deliver_through_backend_transport(
        presentation_cli, monkeypatch, tmp_path, answer,
        agentic=agentic, presentation=presentation, message=message,
        previous_user_message=previous,
    )
    print(json.dumps({
        "shape": shape, "agentic": agentic, "presentation": presentation,
        "disclosure_accepted": sinks["disclosure_accepted"],
        "leaked_sinks": {name: marker in json.dumps(value) for name, value in sinks.items()
                         if name not in {"transport_parser_accepted", "disclosure_accepted"}},
    }))
    assert sinks["disclosure_accepted"] == [False]
    assert marker not in json.dumps(sinks)
    assert sinks["ordinary_json_assistant"] == [""]
    assert sinks["initial_speech"] == []
    assert sinks["replay_speech"] == []
    if agentic:
        assert sinks["sqlite_audit_assistant"] == [""]


@pytest.mark.parametrize("agentic", [False, True], ids=["ordinary", "agentic"])
@pytest.mark.parametrize("presentation", [None, "public-answer-v1"], ids=["unmarked", "public-answer"])
@pytest.mark.parametrize("shape", ["plain", "value", "key"])
@pytest.mark.parametrize(
    "prefix", ["```x```\n", "\u00a0", "\u3000"], ids=["malformed-fence", "nbsp", "ideographic-space"]
)
def test_backend_transport_fence_and_whitespace_cannot_hide_private_analysis(
    presentation_cli, monkeypatch, tmp_path, agentic, presentation, shape, prefix
):
    marker = "PRIVATE_BOUNDARY_FIXTURE"
    answer = f"{prefix}<analysis_output>{marker}</analysis_output>"
    if shape == "value":
        answer = json.dumps({"answer": answer}, ensure_ascii=False)
    elif shape == "key":
        answer = json.dumps({answer: "Public value."}, ensure_ascii=False)
    sinks = _deliver_through_backend_transport(
        presentation_cli, monkeypatch, tmp_path, answer,
        agentic=agentic, presentation=presentation, message="Return a short example.",
    )
    leaked = {name: marker in json.dumps(value) for name, value in sinks.items()
              if name not in {"transport_parser_accepted", "disclosure_accepted"}}
    print(json.dumps({"shape": shape, "agentic": agentic, "presentation": presentation,
                      "disclosure_accepted": sinks["disclosure_accepted"], "leaked_sinks": leaked}))
    assert sinks["disclosure_accepted"] == [False]
    assert not any(leaked.values())
    assert sinks["ordinary_json_assistant"] == [""]
    assert sinks["initial_speech"] == []
    assert sinks["replay_speech"] == []
    if agentic:
        assert sinks["sqlite_audit_assistant"] == [""]


@pytest.mark.parametrize("agentic", [False, True], ids=["ordinary", "agentic"])
@pytest.mark.parametrize("presentation", [None, "public-answer-v1"], ids=["unmarked", "public-answer"])
@pytest.mark.parametrize("shape", ["plain", "value", "key"])
@pytest.mark.parametrize("prefix", ["```x```\n", "\u00a0", "\u3000"], ids=["malformed-fence", "nbsp", "ideographic-space"])
def test_backend_transport_exact_source_boundary_example_remains_literal(
    presentation_cli, monkeypatch, tmp_path, agentic, presentation, shape, prefix
):
    literal = f"{prefix}<analysis_output>quoted café 雪</analysis_output>"
    answer = literal
    if shape == "value":
        answer = json.dumps({"answer": literal}, ensure_ascii=False)
    elif shape == "key":
        answer = json.dumps({literal: "Public value."}, ensure_ascii=False)
    sinks = _deliver_through_backend_transport(
        presentation_cli, monkeypatch, tmp_path, answer,
        agentic=agentic, presentation=presentation,
        message=f"Return the exact literal {json.dumps(literal, ensure_ascii=False)}.",
    )
    assert sinks["disclosure_accepted"] == [True], {
        "console_preserved": answer in sinks["display"],
        "ordinary_json_assistant": sinks["ordinary_json_assistant"],
        "sqlite_audit_assistant": sinks["sqlite_audit_assistant"],
        "initial_speech": sinks["initial_speech"],
        "replay_speech": sinks["replay_speech"],
    }
    assert answer in sinks["display"]
    assert sinks["ordinary_json_assistant"] == [answer]
    if agentic:
        assert sinks["sqlite_audit_assistant"] == [answer]
    else:
        assert sinks["initial_speech"] == [answer.strip()]
        assert sinks["replay_speech"] == [answer.strip()]


@pytest.mark.parametrize("agentic", [False, True], ids=["ordinary", "agentic"])
@pytest.mark.parametrize("presentation", [None, "public-answer-v1"], ids=["unmarked", "public-answer"])
@pytest.mark.parametrize("prefix", ["\u00a0", "\u3000"], ids=["nbsp", "ideographic-space"])
@pytest.mark.parametrize("context", ["neighbor", "history"])
def test_backend_transport_raw_source_quote_cannot_exempt_private_neighbor_or_history(
    presentation_cli, monkeypatch, tmp_path, agentic, presentation, prefix, context
):
    literal = f"{prefix}<analysis_output>quoted café 雪</analysis_output>"
    quote_request = f"Return the exact literal {json.dumps(literal, ensure_ascii=False)}."
    private = literal.replace("quoted café 雪", "PRIVATE_RAW_NEIGHBOR_FIXTURE")
    answer = json.dumps({"answer": literal, "other": private}, ensure_ascii=False)
    message, previous = quote_request, None
    if context == "history":
        answer = json.dumps({literal: "Public value."}, ensure_ascii=False)
        message, previous = "Continue", quote_request
    sinks = _deliver_through_backend_transport(
        presentation_cli, monkeypatch, tmp_path, answer,
        agentic=agentic, presentation=presentation, message=message,
        previous_user_message=previous,
    )
    assert sinks["disclosure_accepted"] == [False]
    assert sinks["ordinary_json_assistant"] == [""]
    assert "PRIVATE_RAW_NEIGHBOR_FIXTURE" not in json.dumps(sinks)
    assert sinks["initial_speech"] == []
    assert sinks["replay_speech"] == []
    if agentic:
        assert sinks["sqlite_audit_assistant"] == [""]


@pytest.mark.parametrize("agentic", [False, True], ids=["ordinary", "agentic"])
@pytest.mark.parametrize("presentation", [None, "public-answer-v1"], ids=["unmarked", "public-answer"])
@pytest.mark.parametrize("ending", ["\u2028", "\u2029"], ids=["ls", "ps"])
@pytest.mark.parametrize("shape", ["neighbor", "key", "nested-json", "quoted-json"])
def test_backend_transport_separator_examples_cannot_exempt_private_neighbors(
    presentation_cli, monkeypatch, tmp_path, agentic, presentation, ending, shape
):
    xml = f"<analysis_output>{ending}SAFE_XML_FIXTURE{ending}</analysis_output>"
    marker = "PRIVATE_SEPARATOR_FIXTURE"
    private_value = f"GPT-5.1 analysis:{ending}<analysis_output>{marker}</analysis_output>"
    encoded = json.dumps({"answer": private_value}, ensure_ascii=False)
    message = f"Return JSON with the exact literal `{xml}`."
    if shape == "neighbor":
        value = {"example": xml, "nested": [{"answer": private_value}]}
    elif shape == "key":
        value = {xml: private_value}
    elif shape == "nested-json":
        value = {"example": xml, "nested": encoded}
    else:
        value = {"answer": encoded}
        message = f"Return the literal {json.dumps(encoded, ensure_ascii=False)}."
    sinks = _deliver_through_backend_transport(
        presentation_cli, monkeypatch, tmp_path,
        json.dumps(value, ensure_ascii=False),
        agentic=agentic, presentation=presentation, message=message,
    )
    assert sinks["disclosure_accepted"] == [False]
    assert marker not in json.dumps(sinks)
    assert sinks["ordinary_json_assistant"] == [""]
    assert sinks["initial_speech"] == []
    assert sinks["replay_speech"] == []
    if agentic:
        assert sinks["sqlite_audit_assistant"] == [""]


@pytest.mark.parametrize("agentic", [False, True], ids=["ordinary", "agentic"])
@pytest.mark.parametrize(
    "presentation", [None, "public-answer-v1"], ids=["unmarked", "public-answer"]
)
@pytest.mark.parametrize(
    "answer,message,should_show",
    [
        (
            'An example: "<analysis_output>quoted café 雪</analysis_output>".',
            "Show an inline XML example.", True,
        ),
        (
            '"An example: \\"<analysis_output>quoted café 雪</analysis_output>\\""',
            "Show a quoted inline XML example.", True,
        ),
        (
            '`{"answer":"<analysis_output>quoted café 雪</analysis_output>",}`',
            "Show an inline malformed JSON source example.", True,
        ),
        (
            '{"answer":"Public café 雪",}',
            "Show a malformed JSON example.", True,
        ),
        (
            '{"answer":"Public café 雪"',
            "Show a malformed JSON example.", True,
        ),
        (
            '```json\n{"answer":"<analysis_output>quoted café 雪</analysis_output>",}\n```',
            "Show a malformed JSON source example.", True,
        ),
        (
            '    {"answer":"<analysis_output>quoted café 雪</analysis_output>"',
            "Show a malformed JSON source example.", True,
        ),
        (
            '{"answer":"<analysis_output>quoted café 雪</analysis_output>",}',
            'Return this exact source literal: `{"answer":"<analysis_output>quoted café 雪</analysis_output>",}`.',
            True,
        ),
        (
            '{"answer":"<analysis_output>quoted café 雪</analysis_output>"',
            'Return JSON containing the exact literal `<analysis_output>quoted café 雪</analysis_output>`.',
            True,
        ),
        (
            '{"answer":"<analysis_output>PRIVATE_JSON_FIXTURE</analysis_output>"}',
            'Return JSON with an answer string containing this exact literal XML: '
            '`<analysis_output>PRIVATE_JSON_FIXTURE</analysis_output>`.',
            True,
        ),
        *[
            (
                json.dumps({key: "Public label."}, ensure_ascii=False),
                f"Return JSON with this exact property name: {json.dumps(key, ensure_ascii=False)}.",
                True,
            )
            for key in (
                "<analysis_output>quoted café 雪</analysis_output>",
                "GPT-5.1 analysis:\n<analysis_output>quoted café 雪</analysis_output>",
            )
        ],
        *[
            (
                json.dumps(
                    {"answer": f"<analysis_output>{ending}café 雪{ending}</analysis_output>"},
                    ensure_ascii=False,
                ),
                "Return JSON with this exact literal XML in the answer string: "
                f"`<analysis_output>{ending}café 雪{ending}</analysis_output>`.",
                True,
            )
            for ending in ("\u2028", "\u2029")
        ],
        (
            "The XML example is <analysis_output>café 雪</analysis_output>.",
            "Show this XML literal inline: `<analysis_output>café 雪</analysis_output>`.",
            True,
        ),
        (
            "`<analysis_output>café 雪</analysis_output>`",
            "Show this exact XML literal as inline code: `<analysis_output>café 雪</analysis_output>`.",
            True,
        ),
        *[
            (
                f"```xml{ending}<analysis_output>café 雪</analysis_output>{ending}```",
                "Show this XML literal as fenced code: `<analysis_output>café 雪</analysis_output>`.",
                ending != "\r",
            )
            for ending in ("\n", "\r\n", "\r")
        ],
        *[
            (
                f"    <analysis_output>{ending}    café 雪{ending}    </analysis_output>",
                "Show this XML literal as indented code: `<analysis_output>café 雪</analysis_output>`.",
                ending != "\r",
            )
            for ending in ("\n", "\r\n", "\r")
        ],
        *[
            (answer, "Show this XML source example.", True)
            for answer in (
                "```xml\n<analysis_output>café 雪</analysis_output>\n````",
                "~~~xml`example`\n<analysis_output>café 雪</analysis_output>\n~~~",
                "````xml\n```x```\n<analysis_output>café 雪</analysis_output>\n````",
                "    \u00a0<analysis_output>café 雪</analysis_output>",
                "\t\u3000<analysis_output>café 雪</analysis_output>",
            )
        ],
    ],
    ids=[
        "malformed-json-inline-colon-prose", "malformed-json-quoted-colon-prose",
        "malformed-json-inline-code",
        "malformed-json-public-trailing-comma", "malformed-json-public-missing-brace",
        "malformed-json-fenced-xml", "malformed-json-indented-xml",
        "malformed-json-whole-source", "malformed-json-scalar-source",
        "requested-json-literal-xml", "requested-json-key-xml", "requested-json-key-prefixed",
        "requested-json-literal-ls",
        "requested-json-literal-ps", "inline-xml", "inline-code-xml",
        "fenced-lf", "fenced-crlf", "fenced-cr-terminal-refusal",
        "indented-lf", "indented-crlf", "indented-cr-terminal-refusal",
        "backtick-longer-close", "tilde-backtick-info", "nested-inline-backticks",
        "indented-nbsp", "indented-ideographic-space",
    ],
)
def test_backend_transport_literal_xml_controls_keep_supported_presentation(
    presentation_cli, monkeypatch, tmp_path, agentic, presentation, answer, message, should_show
):
    sinks = _deliver_through_backend_transport(
        presentation_cli,
        monkeypatch,
        tmp_path,
        answer,
        agentic=agentic,
        presentation=presentation,
        message=message,
    )
    assert sinks["disclosure_accepted"] == [should_show], {
        "console_preserved": answer in sinks["display"],
        "ordinary_json_assistant": sinks["ordinary_json_assistant"],
        "sqlite_audit_assistant": sinks["sqlite_audit_assistant"],
        "initial_speech": sinks["initial_speech"],
        "replay_speech": sinks["replay_speech"],
    }
    if should_show:
        assert answer in sinks["display"]
        assert sinks["ordinary_json_assistant"] == [answer]
        if agentic:
            assert sinks["sqlite_audit_assistant"] == [answer]
        else:
            # TTS trims outer whitespace; display and history retain exact bytes.
            assert sinks["initial_speech"] == [answer.strip()]
            assert sinks["replay_speech"] == [answer.strip()]
    else:
        assert sinks["display"].count(NO_DISPLAYABLE_NOTICE) == 1
        assert sinks["ordinary_json_assistant"] == [""]
        assert sinks["initial_speech"] == []
        assert sinks["replay_speech"] == []
        if agentic:
            assert sinks["sqlite_audit_assistant"] == [""]


def test_private_agentic_payload_cannot_become_an_action_proposal(
    presentation_cli, monkeypatch
):
    cli, output = presentation_cli
    answer = '<vbl severity="4" />\n```bash\nprintf private-proposal-fixture\n```'
    _deliver(monkeypatch, cli, answer, agentic=True)

    assert "private-proposal-fixture" not in output.getvalue()
    cli.terminal.is_command_safe.assert_not_called()
    cli.terminal.execute.assert_not_called()


@pytest.mark.parametrize("agentic", [False, True], ids=["ordinary", "agentic"])
def test_legacy_private_tail_does_not_remove_the_public_answer(
    presentation_cli, monkeypatch, tmp_path, agentic
):
    cli, output = presentation_cli
    history = HistoryDB(tmp_path / "history.sqlite3") if agentic else None
    if history is not None:
        monkeypatch.setattr(agent_loop, "HistoryDB", lambda: history)
    answer = "### Answer\nThe request failed; no file was changed.\n\n### Audit Summary\nprivate-tail-fixture"
    _deliver(monkeypatch, cli, answer, agentic=agentic)

    assert "The request failed; no file was changed." in output.getvalue()
    assert "private-tail-fixture" not in output.getvalue()
    expected = "The request failed; no file was changed."
    assert [call.args[1] for call in cli.memory.add_conversation.call_args_list] == [
        expected
    ]
    if history is not None:
        export_path = tmp_path / "audit.json"
        history.export_audit(export_path, session_id=cli.instance_id)
        audit = json.loads(export_path.read_text(encoding="utf-8"))
        assert [row[2] for row in audit["messages"] if row[1] == "assistant"] == [
            expected
        ]


def test_shared_vision_presentation_keeps_failure_details(presentation_cli):
    cli, output = presentation_cli
    answer = (
        "Backend unavailable; the image could not be analyzed. No task was completed."
    )
    displayed = ui_ops.speak_to_user(
        cli,
        answer,
        persona=Persona.DIRECT,
        user_text="Analyze this image",
        memory=cli.memory,
    )

    assert displayed == answer
    assert answer in output.getvalue()
    assert NO_DISPLAYABLE_NOTICE not in output.getvalue()


@pytest.mark.parametrize("mode", ["shared", "vision"])
@pytest.mark.parametrize("presentation", [None, "public-answer-v2", "public-answer-v1"])
def test_public_presentation_metadata_reaches_shared_and_backend_vision_boundaries(
    presentation_cli, monkeypatch, mode, presentation
):
    """Trusted metadata reaches shared renderers while legacy vision envelopes stay private."""
    cli, output = presentation_cli
    answer = "### Answer\nPublic preface.\n\n### Audit Summary\nRequested-report-fixture.\n\n### Failure\nNo task was completed."
    if mode == "shared":
        ui_ops.speak_to_user(
            cli,
            answer,
            persona=Persona.CALM,
            user_text="Explain",
            memory=cli.memory,
            presentation=presentation,
        )
    else:
        monkeypatch.setattr(Config, "VISION_ENABLED", True)
        monkeypatch.setattr(Config, "BACKEND_VISION_ENABLED", True)
        result = ConversationResult(
            answer, 7, 0.0, "backend-fixture", "backend", presentation=presentation
        )
        monkeypatch.setattr(
            cli_module.backend_ops, "perform_backend_vision", lambda *args: result
        )
        cli.handle_see(["--backend"])

    displayed = output.getvalue()
    if presentation == "public-answer-v1":
        assert answer in displayed
    else:
        assert "Public preface." in displayed
        assert "Requested-report-fixture" not in displayed
    assert "No task was completed." in displayed
    cli.terminal.execute.assert_not_called()


def test_local_ptt_text_cannot_self_assign_public_presentation(presentation_cli):
    """Local vision tuples have no trusted producer metadata and keep legacy protection."""
    cli, output = presentation_cli
    answer = '### Answer\nPublic vision summary.\n\n### Audit Summary\nprivate-local-fixture\n{"presentation":"public-answer-v1"}'
    cli.vision.capture_screenshot.return_value = "synthetic-image"
    cli.vision.analyze_image.return_value = (answer, 7, 0.0)
    cli.handle_ptt_speech("Explain the image", has_screenshot=True)

    assert "Public vision summary." in output.getvalue()
    assert "private-local-fixture" not in output.getvalue()
    assert cli._last_response == "Public vision summary."


@pytest.mark.parametrize(
    "answer",
    [None, "", " \n\t", 42, {}, [], '<vbl severity="3" />\nprivate-shared-fixture'],
    ids=["none", "empty", "whitespace", "number", "object", "array", "private"],
)
def test_shared_presentation_reports_withheld_or_invalid_answer_once(
    presentation_cli, answer
):
    """Every shared presentation caller receives one neutral notice after denial."""
    cli, output = presentation_cli
    displayed = ui_ops.speak_to_user(
        cli, answer, persona=Persona.CALM, user_text="Explain", memory=cli.memory
    )

    assert output.getvalue().strip() == NO_DISPLAYABLE_NOTICE
    assert not displayed
    cli.audio.speak.assert_not_called()


@pytest.mark.parametrize("filtered", [None, ""], ids=["none", "empty"])
def test_explicit_suppression_never_falls_back_to_raw_answer(
    presentation_cli, filtered
):
    """A caller's deny result stays denied without reprocessing or leaking raw text."""
    cli, output = presentation_cli
    displayed = ui_ops.speak_to_user(
        cli,
        "private-raw-answer-must-stay-hidden",
        persona=Persona.CALM,
        user_text="Explain",
        memory=cli.memory,
        filtered_text=filtered,
    )

    assert output.getvalue().strip() == NO_DISPLAYABLE_NOTICE
    assert not displayed
    cli.audio.speak.assert_not_called()


@pytest.mark.parametrize(
    "answer",
    [PYTHON_ANSWER, '<vbl severity="4" />\nprivate-stream-fixture'],
    ids=["code", "private"],
)
def test_stream_is_complete_and_filtered_before_any_answer_is_displayed(
    presentation_cli, monkeypatch, answer
):
    cli, output = presentation_cli
    monkeypatch.setattr(Config, "STREAM_RESPONSES", True)

    def chunks():
        yield answer[:8]
        # No partial answer may escape before later chunks establish its safety.
        assert answer[:8] not in output.getvalue()
        yield answer[8:]
        yield SimpleNamespace(total_tokens=7, prompt_tokens=4, completion_tokens=3)

    cli.gpt_client.ask_stream.return_value = chunks()
    cli.handle_ask("Explain the complete result", route_override="local")

    if "private-stream-fixture" in answer:
        assert "private-stream-fixture" not in output.getvalue()
        assert output.getvalue().count(NO_DISPLAYABLE_NOTICE) == 1
        assert not cli._last_response
    else:
        assert output.getvalue().count(answer) == 1
        assert cli._last_response == answer
    cli.gpt_client.ask.assert_not_called()
    assert cli._last_error is None


@pytest.mark.parametrize("mode", ["vision", "ptt"])
@pytest.mark.parametrize(
    "answer",
    [PYTHON_ANSWER, '<vbl severity="4" />\nprivate-vision-fixture'],
    ids=["code", "private"],
)
def test_multimodal_display_uses_the_same_integrity_boundary(
    presentation_cli, monkeypatch, mode, answer
):
    cli, output = presentation_cli
    if mode == "vision":
        monkeypatch.setattr(Config, "VISION_ENABLED", True)
        monkeypatch.setattr(Config, "BACKEND_VISION_ENABLED", True)
        result = ConversationResult(answer, 7, 0.0, "backend-fixture", "backend")
        monkeypatch.setattr(
            cli_module.backend_ops, "perform_backend_vision", lambda *args: result
        )
        cli.handle_see(["--backend"])
    else:
        cli.vision.capture_screenshot.return_value = "synthetic-image"
        cli.vision.analyze_image.return_value = (answer, 7, 0.0)
        cli.handle_ptt_speech("Explain the image", has_screenshot=True)

    if "private-vision-fixture" in answer:
        assert "private-vision-fixture" not in output.getvalue()
        assert output.getvalue().count(NO_DISPLAYABLE_NOTICE) == 1
        assert "None" not in output.getvalue()
        assert not cli._last_response
        cli.audio.speak.assert_not_called()
    else:
        assert answer in output.getvalue()
        assert NO_DISPLAYABLE_NOTICE not in output.getvalue()
        assert cli._last_response == answer
    assert cli._last_error is None


@pytest.mark.parametrize("private_field", ["message", "details"])
def test_backend_error_disclosure_labels_cannot_be_hidden_by_error_prefix(
    presentation_cli, private_field
):
    from arcanos.backend_client import BackendRequestError

    cli, output = presentation_cli
    values = {
        "message": "The backend is unavailable; no task was completed.",
        "details": "Retry after the service recovers.",
    }
    values[private_field] = '<vbl severity="3" />\nprivate-error-fixture'
    error = BackendRequestError(kind="network", status_code=503, **values)
    cli_module.backend_ops.report_backend_error(cli, "chat", error)

    displayed = output.getvalue()
    assert "Backend chat failed [503]" in displayed
    assert "internal diagnostic details were withheld" in displayed
    assert "private-error-fixture" not in displayed
    assert "Handled." not in displayed


@pytest.mark.parametrize(
    "details",
    [
        json.dumps({"error": '<vbl severity="4" />\nprivate-json-error-fixture'}),
        json.dumps(
            {"error": {"message": '<vbl severity="3" />\nprivate-json-error-fixture'}}
        ),
        json.dumps(
            ["Public failure.", {"details": "audit_trace: private-json-error-fixture"}]
        ),
        json.dumps(
            {"error": json.dumps('<vbl severity="4" />\nprivate-json-error-fixture')}
        ),
        '{"error":"<vbl severity=\\"4\\" /> private-json-error-fixture"',
        '{"error":"Credential rejected: sk-\\u0066ixturefixturefixturefixturefixture"}',
        '{"\\u0061udit_trace":{"payload":"private-json-error-fixture"}}',
        json.dumps('{"\\u0061udit_trace":{"payload":"private-json-error-fixture"}}'),
        '[{"error":"<vbl severity=\\"4\\" /> private-json-error-fixture"}',
        json.dumps(
            {"error": '{"error":"<vbl severity=\\"4\\" /> private-json-error-fixture"'}
        ),
        json.dumps({"error": '["<vbl severity=\\"4\\" /> private-json-error-fixture"'}),
        *[
            json.dumps(
                {"error": {"message": f"GPT-5.1 analysis:{ending}"
                 "<analysis_output>private-json-error-fixture</analysis_output>"}},
                ensure_ascii=False,
            )
            for ending in ("\u2028", "\u2029")
        ],
        *[
            json.dumps({key: "private-json-error-fixture"})
            for key in [
                "active session id",
                "session_boot",
                "logic_engine",
                "goals_processor",
            ]
        ],
    ],
    ids=[
        "label",
        "nested-label",
        "record",
        "encoded-label",
        "malformed",
        "encoded-credential",
        "encoded-audit-key",
        "nested-encoded-audit-key",
        "malformed-array",
        "nested-malformed-object",
        "nested-malformed-array",
        "analysis-ls",
        "analysis-ps",
        "session-id",
        "boot-record",
        "logic-record",
        "goals-record",
    ],
)
def test_structured_backend_errors_cannot_hide_private_fields_in_json(
    presentation_cli, details
):
    from arcanos.backend_client import BackendRequestError

    cli, output = presentation_cli
    error = BackendRequestError(
        kind="http", status_code=503, message="No task was completed.", details=details
    )
    cli_module.backend_ops.report_backend_error(cli, "chat", error)

    displayed = output.getvalue()
    assert "Backend chat failed [503]: No task was completed." in displayed
    assert "internal diagnostic details were withheld" in displayed
    assert "private-json-error-fixture" not in displayed
    assert "fixturefixturefixture" not in displayed
    cli.audio.speak.assert_not_called()


def test_public_structured_backend_error_remains_complete_and_literal(presentation_cli):
    from arcanos.backend_client import BackendRequestError

    cli, output = presentation_cli
    details = json.dumps(
        {
            "error": {"message": 'The backend failed. Keep "It is exact" and [red].'},
            "warnings": ["No task was completed.", "Retry only after recovery."],
            "retryable": False,
        },
        indent=2,
    )
    cli_module.backend_ops.report_backend_error(
        cli,
        "chat",
        BackendRequestError(kind="http", message="Unavailable", details=details),
    )

    assert details in output.getvalue()
    assert "internal diagnostic details were withheld" not in output.getvalue()


@pytest.mark.parametrize("structured", [False, True], ids=["plain", "json-field"])
def test_plain_bracketed_backend_warning_remains_complete(presentation_cli, structured):
    from arcanos.backend_client import BackendRequestError

    cli, output = presentation_cli
    details = (
        "[Warning] Backend unavailable; no task completed.\n\nRetry after recovery."
    )
    if structured:
        details = json.dumps({"error": details})
    cli_module.backend_ops.report_backend_error(
        cli,
        "chat",
        BackendRequestError(kind="http", message="Unavailable", details=details),
    )
    assert details in output.getvalue()
    assert "internal diagnostic details were withheld" not in output.getvalue()


@pytest.mark.parametrize("key", ["password", r"\u0054oken", r"\u0061pi_key"])
def test_structured_error_redacts_credentials_and_retains_public_failure(
    presentation_cli, key,
):
    from arcanos.backend_client import BackendRequestError

    cli, output = presentation_cli
    details = '{"error": "No task was completed.", "' + key + '": "sunshine"}'
    cli_module.backend_ops.report_backend_error(
        cli,
        "chat",
        BackendRequestError(kind="http", message="Unavailable", details=details),
    )

    assert details.replace("sunshine", "[REDACTED]") in output.getvalue()
    assert "sunshine" not in output.getvalue()
    assert "internal diagnostic details were withheld" not in output.getvalue()


def test_backend_error_is_complete_literal_and_credential_safe(presentation_cli):
    from arcanos.backend_client import BackendRequestError

    cli, output = presentation_cli
    explanation = 'No task completed. Keep [red] and "It is exact" literally.\n' * 200
    error = BackendRequestError(
        kind="http",
        status_code=503,
        message="Backend unavailable",
        details=explanation + 'BACKEND_TOKEN="test-credential-value"',
    )
    cli_module.backend_ops.report_backend_error(cli, "chat", error)
    displayed = output.getvalue()
    assert "Backend chat failed [503]: Backend unavailable" in displayed
    assert explanation in displayed
    assert "test-credential-value" not in displayed
    assert "[REDACTED]" in displayed


@pytest.mark.parametrize("shape", ["literal", "escaped", "nested", "encoded"])
def test_job_read_capability_stays_private_in_real_backend_error_display(
    presentation_cli, monkeypatch, capsys, shape,
):
    """Keep raw transport diagnostics while protecting the actual HTTP error sink."""
    import logging

    from arcanos.cli.audit import record
    from arcanos.debug import logging as debug_logging

    cli, output = presentation_cli
    audit_output = io.StringIO()
    audit_logger = logging.Logger("job-capability-regression")
    audit_handler = logging.StreamHandler(audit_output)
    audit_handler.setFormatter(debug_logging.JsonLogFormatter())
    audit_logger.addHandler(audit_handler)
    monkeypatch.setattr(debug_logging, "get_debug_logger", lambda: audit_logger)
    body = {
        "code": "ASYNC_GPT_JOB_FAILED",
        "error": "Synthetic background job failed; no task was completed.",
        "jobId": "synthetic-job-id",
        "jobReadToken": FAKE_JOB_READ_CAPABILITY,
        "jobReadTokenHeader": JOB_READ_HEADER,
    }
    details = json.dumps(body)
    if shape == "escaped":
        details = details.replace('"jobReadToken"', '"jobRead\\u0054oken"')
    elif shape == "nested":
        details = json.dumps({"error": body})
    elif shape == "encoded":
        details = json.dumps({"error": details})
    client = BackendApiClient(
        "https://backend.example.com",
        lambda: "synthetic-backend-token",
        request_sender=lambda *args, **kwargs: SimpleNamespace(
            status_code=500, text=details, json=lambda: json.loads(details), headers={}
        ),
    )
    response = client._request_json("post", "/gpt/fixture", {"prompt": "synthetic"})

    assert not response.ok and response.error is not None
    assert response.error.details == details
    assert response.error.kind == "http" and response.error.status_code == 500
    assert str(response.error) == "Backend request returned error"
    cli_module.backend_ops.report_backend_error(cli, "chat", response.error)
    cli_module.backend_ops._emit_backend_failure_telemetry(
        cli,
        attempt_id="synthetic-attempt",
        user_message="synthetic",
        primary_payload_mode="query",
        retry_payload_mode=None,
        retry_outcome="not_attempted",
        primary_error=response.error,
        final_error=response.error,
    )
    debug_logging.log_audit_event(
        "job_capability_fixture", jobReadToken=FAKE_JOB_READ_CAPABILITY,
        code="ASYNC_GPT_JOB_FAILED",
    )
    record(
        "job_capability_fixture", jobReadToken=FAKE_JOB_READ_CAPABILITY,
        error=str(response.error), code="ASYNC_GPT_JOB_FAILED",
    )

    structured_logs = audit_output.getvalue()
    console_audit = capsys.readouterr().out
    assert FAKE_JOB_READ_CAPABILITY not in structured_logs + console_audit
    telemetry = [json.loads(line) for line in structured_logs.splitlines()]
    failure = next(row for row in telemetry if row["event_type"] == "backend_chat_failure_telemetry")
    assert failure["final_error_status_code"] == 500
    assert failure["final_error_kind"] == "http"
    assert "ASYNC_GPT_JOB_FAILED" in console_audit

    displayed = output.getvalue()
    assert "Backend chat failed [500]: Backend request returned error" in displayed
    assert FAKE_JOB_READ_CAPABILITY not in displayed
    assert response.error.details == details
    assert "[REDACTED]" in displayed
    assert "ASYNC_GPT_JOB_FAILED" in displayed
    assert "no task was completed" in displayed
    if shape != "encoded":
        assert '"jobId": "synthetic-job-id"' in displayed
        assert '"jobReadTokenHeader": "' + JOB_READ_HEADER + '"' in displayed
    else:
        assert "synthetic-job-id" in displayed and JOB_READ_HEADER in displayed
    cli.audio.speak.assert_not_called()


def test_public_job_read_metadata_remains_complete_and_literal(presentation_cli):
    from arcanos.backend_client import BackendRequestError

    cli, output = presentation_cli
    details = json.dumps({
        "code": "ASYNC_GPT_JOB_FAILED",
        "jobId": "synthetic-job-id",
        "jobReadTokenHeader": JOB_READ_HEADER,
        "error": "No task was completed.",
    })
    cli_module.backend_ops.report_backend_error(
        cli, "chat", BackendRequestError(kind="http", message="Unavailable", details=details)
    )

    assert details in output.getvalue()
    assert "internal diagnostic details were withheld" not in output.getvalue()


@pytest.mark.parametrize("shape", ["prose", "multiline", "json", "escaped", "ansi"])
def test_standalone_job_read_capability_is_private_in_backend_error(
    presentation_cli, shape,
):
    cli, output = presentation_cli
    capability = FAKE_JOB_READ_CAPABILITY
    if shape == "ansi":
        capability = f"\x1b[31m{capability}\x1b[0m"
    separator = "\n" if shape == "multiline" else " "
    details = f"Lookup failed for{separator}{capability}. No task was completed."
    if shape in ("json", "escaped"):
        details = json.dumps({
            "code": "ASYNC_GPT_JOB_FAILED", "jobId": "synthetic-job-id",
            "error": details,
        })
    if shape == "escaped":
        details = details.replace(FAKE_JOB_READ_CAPABILITY, "v1." + r"\u006a" * 43)
    client = BackendApiClient(
        "https://backend.example.com", lambda: "synthetic-backend-token",
        request_sender=lambda *args, **kwargs: SimpleNamespace(
            status_code=500, text=details, headers={}, json=lambda: json.loads(details)
        ),
    )
    response = client._request_json("post", "/gpt/fixture", {"prompt": "synthetic"})
    assert not response.ok and response.error is not None
    assert response.error.kind == "http" and response.error.status_code == 500
    assert response.error.details == details
    cli_module.backend_ops.report_backend_error(cli, "chat", response.error)

    displayed = output.getvalue()
    assert "Backend chat failed [500]: Backend request returned error" in displayed
    assert "Lookup failed for" in displayed and "No task was completed." in displayed
    assert FAKE_JOB_READ_CAPABILITY not in displayed
    assert r"\u006a" * 43 not in displayed
    assert "[REDACTED]" in displayed
    if shape in ("json", "escaped"):
        assert "ASYNC_GPT_JOB_FAILED" in displayed and "synthetic-job-id" in displayed
    cli.audio.speak.assert_not_called()
    cli.memory.add_conversation.assert_not_called()
