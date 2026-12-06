from __future__ import annotations

import json
import threading
from types import SimpleNamespace
from typing import Any
from unittest.mock import MagicMock
from urllib.parse import urlsplit

import pytest

import arcanos.backend_client as backend_client_module
from arcanos.backend_client.chat import (
    resolve_backend_chat_route,
    request_ask_with_domain,
    request_chat_completion,
    request_gpt_job_result,
    request_gpt_job_status,
    request_job_result,
    request_job_status,
    request_query,
    request_query_and_wait,
    request_system_state,
)
from arcanos.backend_client import BackendApiClient
from arcanos.backend_client_models import BackendChatContinuation, BackendResponse
from arcanos.cli import backend_ops, cli as cli_module
from arcanos.cli.context import ConversationResult
from arcanos.config import Config

from .test_cli_diagnostic_audit import GPT_TOKEN, _execution_events, diagnostic_cli


JOB_READ_TOKEN = f"v1.{'A' * 43}"
JOB_READ_TOKEN_HEADER = "x-arcanos-job-read-token"
CHAT_JOB_ID = "54ad12e7-31ca-42e4-8fe4-2ae32b801c17"


def _accepted_chat_payload():
    """Use the existing real async route contract, including its empty pending result."""
    return {
        "ok": True, "action": "query", "status": "running", "jobId": CHAT_JOB_ID,
        "result": {}, "poll": f"/jobs/{CHAT_JOB_ID}/result", "jobReadToken": JOB_READ_TOKEN,
        "jobReadTokenHeader": JOB_READ_TOKEN_HEADER,
        "_route": {"gptId": "arcanos-daemon", "route": "async"},
    }


def _completed_chat_lookup():
    """Stored output is the dispatcher envelope returned by the real jobs result API."""
    return {
        "jobId": CHAT_JOB_ID, "status": "completed", "jobStatus": "completed",
        "result": {"ok": True, "result": {
            "result": "## Capabilities\n\nI can help with code and explanations. café 雪",
            "activeModel": "fixture-completed-model", "meta": {"tokens": {"total_tokens": 29}},
            "cost": 0.002,
        }, "_route": {"gptId": "arcanos-daemon", "module": "ARCANOS:CORE"}},
    }


@pytest.mark.parametrize("method", ["completion", "domain"])
def test_completed_http200_preserves_authoritative_dispatcher_usage(method):
    """The real immediate-return envelope carries CORE usage inside its result."""
    payload = _completed_chat_lookup()["result"]
    payload["status"] = "completed"
    client, sender = _chat_wire_client(200, payload)
    response = _request_sync_chat(client, method)
    assert response.ok
    assert response.value.tokens_used == 29
    assert response.value.cost_usd == 0.002
    assert response.value.model == "fixture-completed-model"
    assert response.value.response_text == payload["result"]["result"]
    assert response.value.presentation is None
    assert sender.call_count == 1 and sender.call_args.args[0] == "post"


def test_immediate_dispatcher_usage_preserves_outer_precedence_and_presentation():
    """Nested execution metrics cannot replace explicit outer values or assert presentation."""
    payload = _completed_chat_lookup()["result"]
    payload.update(tokens=7, cost=0.5, model="outer-model")
    payload["result"]["presentation"] = "public-answer-v1"
    client, _ = _chat_wire_client(200, payload)
    response = _request_sync_chat(client, "completion")
    assert response.ok
    assert (response.value.tokens_used, response.value.cost_usd, response.value.model) == (7, 0.5, "outer-model")
    assert response.value.presentation is None


@pytest.mark.parametrize("payload", [
    {"ok": True, "result": {"text": "Structured answer", "tokens": 900, "cost": 10, "model": "nested"}},
    {"ok": True, "_route": {"gptId": "arcanos-daemon"},
     "result": {"result": {"text": "Structured answer", "tokens": 900, "cost": 10, "model": "nested"}}},
])
def test_immediate_usage_does_not_walk_unmarked_or_deep_answer_content(payload):
    """Only the server dispatcher's immediate execution metadata supplies missing metrics."""
    client, _ = _chat_wire_client(200, payload)
    response = _request_sync_chat(client, "completion")
    assert response.ok
    assert (response.value.tokens_used, response.value.cost_usd, response.value.model) == (0, 0.0, "unknown")


@pytest.mark.parametrize("method", ["completion", "domain"])
def test_accepted_chat_retains_private_continuation_without_polling(method, monkeypatch):
    """The response stays pending while retaining only bounded, validated coordinates."""
    events = []
    monkeypatch.setattr(backend_client_module, "log_audit_event", lambda event, **fields: events.append((event, fields)))
    payload = _accepted_chat_payload()
    payload["untrustedExtra"] = "Do not persist the response body"
    client, sender = _chat_wire_client(202, payload)

    response = _request_sync_chat(client, method)

    assert not response.ok and response.error.kind == "pending"
    handle = response.error.continuation
    assert handle == BackendChatContinuation(CHAT_JOB_ID, JOB_READ_TOKEN)
    assert response.error.details is None and response.error.args == (response.error.message,)
    for rendered in (str(response.error), repr(response.error), repr(response), repr(events), repr(handle)):
        assert JOB_READ_TOKEN not in rendered
        assert "Do not persist" not in rendered
    assert CHAT_JOB_ID not in repr(response)
    sender.assert_called_once()


@pytest.mark.parametrize("override", [
    {"ok": False}, {"jobId": None}, {"jobId": "other-job"}, {"jobId": CHAT_JOB_ID.upper()},
    {"jobReadToken": None}, {"jobReadToken": "invalid"}, {"jobReadToken": JOB_READ_TOKEN + "x"},
    {"jobReadTokenHeader": "Authorization"}, {"poll": "https://other.invalid/result"},
    {"poll": f"/jobs/{CHAT_JOB_ID}/result?token={JOB_READ_TOKEN}"}, {"poll": "/jobs/another/result"},
    {"status": "completed"}, {"status": "failed"}, {"status": None},
])
def test_accepted_chat_without_valid_coordinates_fails_closed(override):
    """Malformed coordinates cannot become a same-job retrieval or an answer."""
    client, sender = _chat_wire_client(202, {**_accepted_chat_payload(), **override})
    response = _request_sync_chat(client, "completion")
    assert not response.ok and response.error.kind == "pending"
    assert response.error.continuation is None and response.error.details is None
    assert JOB_READ_TOKEN not in repr(response)
    sender.assert_called_once()


def test_accepted_chat_malformed_json_stays_unconfirmed_without_body_reflection():
    """Malformed acceptance JSON cannot expose raw bodies or create a continuation."""
    client, sender = _chat_wire_client(202, {})
    sender.return_value.json = MagicMock(side_effect=ValueError(JOB_READ_TOKEN))
    response = _request_sync_chat(client, "completion")
    assert not response.ok and response.error.kind == "pending"
    assert response.error.continuation is None
    assert JOB_READ_TOKEN not in repr(response)
    sender.assert_called_once()


def test_chat_continuation_uses_one_existing_job_get_and_preserves_complete_answer():
    """Accepted generation is never resubmitted, even on repeated explicit reads."""
    client, sender = _chat_wire_client(202, _accepted_chat_payload())
    pending = _request_sync_chat(client, "completion")
    handle = pending.error.continuation
    sender.return_value = SimpleNamespace(status_code=200, json=_completed_chat_lookup, text="{}", headers={})

    completed = client.request_chat_job_result(handle)
    repeated = client.request_chat_job_result(handle)

    assert completed.ok and repeated.value == completed.value
    assert completed.value.response_text == _completed_chat_lookup()["result"]["result"]["result"]
    assert completed.value.tokens_used == 29 and completed.value.cost_usd == 0.002
    assert completed.value.model == "fixture-completed-model"
    assert completed.value.presentation is None
    assert [call.args[0] for call in sender.call_args_list] == ["post", "get", "get"]
    for call in sender.call_args_list[1:]:
        assert call.args[1].endswith(f"/jobs/{CHAT_JOB_ID}/result")
        assert JOB_READ_TOKEN not in call.args[1]
        assert call.kwargs["headers"][JOB_READ_TOKEN_HEADER] == JOB_READ_TOKEN
        assert call.kwargs["allow_redirects"] is False and call.kwargs["json"] is None


@pytest.mark.parametrize("structured", [
    {"count": 0, "ready": False, "items": [], "summary": "No changes requested."},
    {"loadout": {"slots": ["primary", "secondary"]}},
    {"result": {"match": {"winner": "Fixture competitor"}}},
    {"result": 0}, {"result": False}, {"result": []},
    {"result": {}, "summary": "No matching entries."},
    {"items": []},
])
def test_chat_continuation_preserves_complete_structured_answers_like_direct_chat(structured):
    """One existing-job read must preserve legitimate structured module JSON verbatim."""
    lookup = _completed_chat_lookup()
    lookup["result"]["result"] = structured
    client, sender = _chat_wire_client(200, lookup)

    resumed = client.request_chat_job_result(BackendChatContinuation(CHAT_JOB_ID, JOB_READ_TOKEN))
    direct = client._parse_chat_response(lookup["result"])

    assert resumed.ok and resumed.value is not None
    assert resumed.value.response_text == direct.value.response_text
    assert json.loads(resumed.value.response_text) == structured
    sender.assert_called_once()
    assert sender.call_args.args[0] == "get"
    assert sender.call_args.args[1].endswith(f"/jobs/{CHAT_JOB_ID}/result")
    assert sender.call_args.kwargs["headers"][JOB_READ_TOKEN_HEADER] == JOB_READ_TOKEN


@pytest.mark.parametrize("state", [
    {"status": "pending"}, {"status": "incomplete"}, {"ok": False},
    {"error": {"code": "MODULE_ERROR"}}, {"truncated": True},
    {"meta": {"incomplete": True}}, {"provider_metadata": {"finish_reason": "length"}},
])
def test_chat_continuation_rejects_incomplete_structured_answers(state):
    """Structured-answer compatibility must not bypass the existing completion gates."""
    lookup = _completed_chat_lookup()
    lookup["result"]["result"] = {"count": 0, "items": [], **state}
    client, sender = _chat_wire_client(200, lookup)

    resumed = client.request_chat_job_result(BackendChatContinuation(CHAT_JOB_ID, JOB_READ_TOKEN))

    assert not resumed.ok and resumed.value is None and resumed.error.kind == "failed"
    sender.assert_called_once()
    assert sender.call_args.args[0] == "get"


@pytest.mark.parametrize("status,job_status,kind", [
    ("pending", "running", "pending"), ("failed", "failed", "failed"),
    ("failed", "cancelled", "cancelled"), ("expired", "expired", "expired"),
    ("not_found", None, "unavailable"), ("unknown", None, "parse"),
])
def test_chat_continuation_distinguishes_pending_and_terminal_outcomes(status, job_status, kind):
    """Map each authoritative job state without promoting its retained output to an answer."""
    lookup = _completed_chat_lookup()
    lookup.update(status=status, jobStatus=job_status, error={"message": JOB_READ_TOKEN})
    client, sender = _chat_wire_client(200, lookup)
    handle = BackendChatContinuation(CHAT_JOB_ID, JOB_READ_TOKEN)
    response = client.request_chat_job_result(handle)
    assert not response.ok and response.value is None and response.error.kind == kind
    assert (response.error.continuation == handle) is (kind == "pending")
    assert JOB_READ_TOKEN not in repr(response)
    sender.assert_called_once()
    assert sender.call_args.args[0] == "get"


@pytest.mark.parametrize("status", [401, 403, 503, 302])
def test_chat_continuation_transport_failure_never_refreshes_or_retries(status):
    """An HTTP read error must not disclose its body or start a refresh or retry."""
    client, sender = _chat_wire_client(status, {"error": JOB_READ_TOKEN})
    response = client.request_chat_job_result(BackendChatContinuation(CHAT_JOB_ID, JOB_READ_TOKEN))
    assert not response.ok and response.error.status_code == status
    assert response.error.details is None and JOB_READ_TOKEN not in repr(response)
    sender.assert_called_once()
    assert sender.call_args.kwargs["allow_redirects"] is False


@pytest.mark.parametrize("failure", [backend_client_module.requests.Timeout, backend_client_module.requests.ConnectionError])
def test_chat_continuation_network_failure_is_one_bounded_read(failure):
    """Network failures remain one timeout-bounded read without exposing credentials."""
    client, sender = _chat_wire_client(200, _completed_chat_lookup())
    sender.side_effect = failure(JOB_READ_TOKEN)
    response = client.request_chat_job_result(BackendChatContinuation(CHAT_JOB_ID, JOB_READ_TOKEN))
    assert not response.ok and response.error.kind in ("timeout", "network")
    assert response.error.details is None and JOB_READ_TOKEN not in repr(response)
    sender.assert_called_once()
    assert sender.call_args.kwargs["timeout"] == 15


@pytest.mark.parametrize("handle", [None, "not-a-handle", BackendChatContinuation("invalid", JOB_READ_TOKEN),
    BackendChatContinuation(CHAT_JOB_ID, ""), BackendChatContinuation(CHAT_JOB_ID, "invalid")])
def test_chat_continuation_invalid_handle_never_sends_http(handle):
    """Reject malformed private coordinates before any transport or generation request."""
    client, sender = _chat_wire_client(200, _completed_chat_lookup())
    response = client.request_chat_job_result(handle)
    assert not response.ok and response.error.kind == "validation"
    sender.assert_not_called()


@pytest.mark.parametrize("envelope", [
    {}, {"ok": True, "result": {}}, {"ok": True, "result": {"result": {}}},
    {"ok": False, "result": "Partial answer"}, {"ok": True, "result": ""},
    {"ok": True, "result": "Partial answer", "status": "incomplete"},
    {"ok": True, "result": "Partial answer", "truncated": True},
    {"ok": True, "result": "Partial answer", "finish_reason": "length"},
    {"ok": True, "result": {"result": "Partial answer", "meta": {"incomplete": True}}},
    {"ok": True, "result": {"result": "Partial answer", "provider_metadata": {"finish_reason": "content_filter"}}},
])
def test_chat_continuation_rejects_empty_and_incomplete_completed_outputs(envelope):
    """A completed row cannot turn an empty or explicitly partial payload into an answer."""
    lookup = _completed_chat_lookup()
    lookup["result"] = {"_route": {"gptId": "arcanos-daemon"}, **envelope}
    client, sender = _chat_wire_client(200, lookup)
    response = client.request_chat_job_result(BackendChatContinuation(CHAT_JOB_ID, JOB_READ_TOKEN))
    assert not response.ok and response.error.kind == "failed"
    sender.assert_called_once()


@pytest.mark.parametrize("answer", [
    {"result": {}, "tokens": 17, "cost": 0.0123},
    {"result": {"result": {}, "model": "fixture"}, "tokens": 17},
    {"result": "   ", "model": "fixture", "meta": {"tokens": {"total_tokens": 17}}},
    {"tokens": 17, "cost": 0.0123, "model": "fixture"},
    {"result": {"result": "Partial answer", "status": "incomplete"}, "tokens": 17},
    {"result": {"result": "Partial answer", "provider_metadata": {"finish_reason": "length"}}, "cost": 0.0123},
], ids=["empty-with-usage", "nested-empty-with-model", "blank-with-metadata", "metadata-only",
        "nested-incomplete", "nested-provider-truncation"])
def test_chat_continuation_rejects_answerless_or_incomplete_wrappers_with_metadata(answer):
    """Usage metadata cannot turn empty or incomplete nested output into a completed answer."""
    lookup = _completed_chat_lookup()
    lookup["result"]["result"] = answer
    client, sender = _chat_wire_client(200, lookup)

    response = client.request_chat_job_result(BackendChatContinuation(CHAT_JOB_ID, JOB_READ_TOKEN))

    assert not response.ok and response.value is None and response.error.kind == "failed"
    sender.assert_called_once()
    assert sender.call_args.args[0] == "get"


def test_chat_continuation_does_not_promote_nested_presentation():
    """Only the outer producer envelope may authorize public-answer presentation."""
    lookup = _completed_chat_lookup()
    lookup["result"]["result"]["presentation"] = "public-answer-v1"
    client, _ = _chat_wire_client(200, lookup)
    response = client.request_chat_job_result(BackendChatContinuation(CHAT_JOB_ID, JOB_READ_TOKEN))
    assert response.ok and response.value.presentation is None


@pytest.mark.parametrize("contradiction", [
    {"jobStatus": "running"}, {"jobStatus": "failed"}, {"lifecycleStatus": "expired"},
    {"error": {"code": "JOB_FAILED", "message": JOB_READ_TOKEN}},
])
def test_chat_continuation_rejects_contradictory_completed_state(contradiction):
    """Completion must agree with the job lifecycle and contain no terminal error."""
    client, sender = _chat_wire_client(200, {**_completed_chat_lookup(), **contradiction})
    response = client.request_chat_job_result(BackendChatContinuation(CHAT_JOB_ID, JOB_READ_TOKEN))
    assert not response.ok and response.error.kind == "parse"
    assert JOB_READ_TOKEN not in repr(response)
    sender.assert_called_once()


def test_chat_continuation_rejects_another_jobs_output():
    """A response for another accepted job must not be delivered through this handle."""
    lookup = _completed_chat_lookup()
    lookup["jobId"] = "c42ab568-a993-4a85-a909-bdbfa801fa92"
    client, sender = _chat_wire_client(200, lookup)
    response = client.request_chat_job_result(BackendChatContinuation(CHAT_JOB_ID, JOB_READ_TOKEN))
    assert not response.ok and response.error.kind == "parse"
    sender.assert_called_once()


def _chat_wire_client(status: int, payload: dict[str, Any]):
    """Build a real client with one deterministic HTTP response and no external transport."""
    sender = MagicMock(return_value=SimpleNamespace(
        status_code=status, json=lambda: payload, text=json.dumps(payload), headers={},
    ))
    client = BackendApiClient("https://chat-integrity.example.invalid", lambda: "synthetic-chat-token",
                              request_sender=sender)
    return client, sender


def _request_sync_chat(client: BackendApiClient, method: str):
    """Exercise either synchronous public chat API through its real transport and parser."""
    if method == "completion":
        return client.request_chat_completion([{"role": "user", "content": "Hello"}])
    return client.request_ask_with_domain("Hello", domain="general")


@pytest.mark.parametrize("method", ["completion", "domain"])
@pytest.mark.parametrize("payload", [
    {"ok": True, "result": {"status": "pending", "jobId": "synthetic-job"}},
    {"ok": True, "result": "Accepted for background processing."},
])
def test_synchronous_chat_rejects_http_202_without_polling_or_body_reflection(method, payload):
    """An accepted background response is not a completed conversational answer."""
    client, sender = _chat_wire_client(202, payload)

    response = _request_sync_chat(client, method)

    assert response.ok is False and response.value is None
    assert response.error is not None and response.error.kind == "pending"
    assert response.error.status_code == 202 and response.error.details is None
    assert "synthetic-job" not in repr(response)
    sender.assert_called_once()


@pytest.mark.parametrize("method", ["completion", "domain"])
@pytest.mark.parametrize("payload", [{"ok": True, "result": {}}, {"response": {}}])
def test_synchronous_chat_rejects_empty_nested_answer_objects(method, payload):
    """An empty result or legacy response object cannot become the visible answer '{}'."""
    client, sender = _chat_wire_client(200, payload)

    response = _request_sync_chat(client, method)

    assert response.ok is False and response.value is None
    assert response.error is not None and response.error.kind == "parse"
    sender.assert_called_once()


@pytest.mark.parametrize("method", ["completion", "domain"])
def test_synchronous_chat_keeps_outer_empty_object_rejected(method):
    """Preserve rejection of an entirely empty HTTP object without inventing response text."""
    client, sender = _chat_wire_client(200, {})

    response = _request_sync_chat(client, method)

    assert response.ok is False and response.value is None
    sender.assert_called_once()


@pytest.mark.parametrize("method", ["completion", "domain"])
def test_synchronous_chat_preserves_nonempty_structured_module_answers(method):
    """Retain legitimate structured content, including its false, zero, and empty-list values."""
    structured = {"count": 0, "ready": False, "items": [], "summary": "No changes requested."}
    client, sender = _chat_wire_client(200, {"ok": True, "result": structured})

    response = _request_sync_chat(client, method)

    assert response.ok is True and response.value is not None
    assert json.loads(response.value.response_text) == structured
    sender.assert_called_once()


def test_typed_query_keeps_http_202_pending_job_contract():
    """The async query API retains its typed pending response rather than chat completion rules."""
    payload = {"ok": True, "action": "query", "jobId": "synthetic-job", "status": "pending",
               "result": {"status": "pending", "jobId": "synthetic-job"}}
    client, sender = _chat_wire_client(202, payload)

    response = client.request_query("Generate the requested background work")

    assert response.ok is True and response.value is not None
    assert response.value.status == "pending" and response.value.job_id == "synthetic-job"
    sender.assert_called_once()


@pytest.fixture
def pending_chat_cli(diagnostic_cli, monkeypatch):
    """Keep real ask/client behavior while serving deterministic pending and later error responses."""
    cli, _, requests, clock = diagnostic_cli
    elapsed = [clock[0]]
    monkeypatch.setattr(cli_module.state.time, "monotonic", lambda: elapsed[0])
    previous_sender = cli.backend_client._request_sender
    scenario = {"status": 202, "payload": {"ok": True, "result": {
        "status": "pending", "jobId": "synthetic-job",
    }}}

    def sender(method, url, **kwargs):
        """Preserve real control reads and replace only the synthetic chat response."""
        if urlsplit(url).path == "/gpt/arcanos-daemon":
            assert kwargs["headers"]["Authorization"] == f"Bearer {GPT_TOKEN}"
            requests.append((method, "/gpt/arcanos-daemon"))
            if scenario.get("expire_registry"):
                elapsed[0] += cli._registry_cache_ttl_seconds + 1
            return SimpleNamespace(status_code=scenario["status"], json=lambda: scenario["payload"],
                                   text=json.dumps(scenario["payload"]), headers={})
        return previous_sender(method, url, **kwargs)

    monkeypatch.setattr(cli.backend_client, "_request_sender", sender)
    monkeypatch.setattr(Config, "BACKEND_ROUTING_MODE", "backend")
    monkeypatch.setattr(Config, "BACKEND_FALLBACK_TO_LOCAL", True)
    local = MagicMock(return_value=ConversationResult("Synthetic local fallback result.", 0, 0.0, "fixture", "local"))
    monkeypatch.setattr(cli_module.local_ops, "perform_local_conversation", local)
    monkeypatch.setattr(backend_ops, "refresh_backend_credentials", MagicMock(return_value=False))
    return cli, scenario, requests, local


def test_pending_chat_does_not_generate_fallback_or_complete_history(pending_chat_cli, capsys):
    """A pending backend job remains unconfirmed without another provider, history, or speech."""
    cli, _, requests, local = pending_chat_cli
    capsys.readouterr()

    result = cli.handle_ask("Generate the requested background work", return_result=True)

    assert result is None
    local.assert_not_called()
    assert requests == [("get", "/system-state"), ("post", "/gpt/arcanos-daemon")]
    cli_module.memory_ops.update_short_term_summary.assert_not_called()
    cli.memory.add_conversation.assert_not_called()
    cli_module.memory_ops.record_conversation_turn.assert_not_called()
    cli.audio.speak.assert_not_called()
    captured = capsys.readouterr()
    events = _execution_events(captured.out)
    assert [(event["event"], event["command"]) for event in events] == [
        ("execute_attempt", "ask"), ("execute_unconfirmed", "ask"),
    ]
    assert events[-1]["reason"] == "backend_pending"
    assert events[-1]["source"] == "backend" and events[-1]["trust"] == "FULL"
    assert "no completed answer is available" in cli.console.file.getvalue()
    assert "synthetic-job" not in captured.out + captured.err + cli.console.file.getvalue()


def test_pending_chat_outcome_recomputes_expired_trust_without_renewing_registry(pending_chat_cli, capsys):
    """A blocking pending response cannot retain FULL in its terminal audit after TTL expiry."""
    cli, scenario, requests, local = pending_chat_cli
    anchors = (cli._registry_cache_updated_at, cli._registry_cache_updated_monotonic_at)
    scenario["expire_registry"] = True
    capsys.readouterr()

    assert cli.handle_ask("Generate background work", return_result=True) is None

    events = _execution_events(capsys.readouterr().out)
    assert [(event["event"], event["trust"]) for event in events] == [
        ("execute_attempt", "FULL"), ("execute_unconfirmed", "DEGRADED"),
    ]
    assert cli._trust_state.name == "DEGRADED"
    assert cli_module.state.time.time() == anchors[0]
    assert (cli._registry_cache_updated_at, cli._registry_cache_updated_monotonic_at) == anchors
    assert requests == [("get", "/system-state"), ("post", "/gpt/arcanos-daemon")]
    local.assert_not_called()
    cli.memory.add_conversation.assert_not_called()
    cli.audio.speak.assert_not_called()


@pytest.mark.parametrize("next_outcome", ["unauthorized", "empty_answer", "offline"])
def test_pending_state_does_not_suppress_later_authorized_fallback(pending_chat_cli, next_outcome):
    """Reset pending state before later auth, parse, or offline failures use existing local fallback."""
    cli, scenario, _, local = pending_chat_cli
    assert cli.handle_ask("Generate background work", return_result=True) is None
    local.assert_not_called()
    if next_outcome == "offline":
        cli.backend_client = None
    else:
        scenario["status"] = 401 if next_outcome == "unauthorized" else 200
        scenario["payload"] = {"error": "Synthetic authorization failure"} if next_outcome == "unauthorized" else {"ok": True, "result": {}}

    result = cli.handle_ask("Hello again", return_result=True)

    assert result is not None and result.source == "local"
    local.assert_called_once()
    cli_module.memory_ops.record_conversation_turn.assert_called_once()


@pytest.mark.parametrize("denial_kind", ["pending", "confirmation"])
@pytest.mark.parametrize("denied_first", [True, False], ids=["denied-first", "completed-first"])
def test_concurrent_asks_keep_noncompletion_outcomes_separate(
    pending_chat_cli, monkeypatch, capsys, denial_kind, denied_first,
):
    """Interleave two real asks without generation after noncompletion or loss of the completed answer."""
    cli, _, observed, local = pending_chat_cli
    previous_sender = cli.backend_client._request_sender
    denied_prompt, completed_prompt = f"Concurrent {denial_kind} request", "Concurrent completed request"
    first_prompt, second_prompt = ((denied_prompt, completed_prompt) if denied_first
                                   else (completed_prompt, denied_prompt))
    first_ready, release_first = threading.Barrier(2), threading.Barrier(2)
    first = {}

    def sender(method, url, **kwargs):
        """Serve prompt-bound results or a real confirmation error through the actual parser."""
        if urlsplit(url).path != "/gpt/arcanos-daemon":
            return previous_sender(method, url, **kwargs)
        assert kwargs["headers"]["Authorization"] == f"Bearer {GPT_TOKEN}"
        observed.append((method, "/gpt/arcanos-daemon"))
        denied = kwargs["json"]["prompt"] == denied_prompt
        if denied and denial_kind == "confirmation":
            status, payload = 403, {"code": "CONFIRMATION_REQUIRED",
                                   "confirmationChallenge": {"id": "082ce8db-8ebe-45ec-b31e-3a7c5e828f5f"},
                                   "pending_actions": [{"summary": "Synthetic non-executing action"}]}
        else:
            status = 202 if denied else 200
            payload = {"ok": True, "result": {"status": "pending", "jobId": "synthetic-job"}
                       if denied else "Completed concurrent answer."}
        return SimpleNamespace(status_code=status, json=lambda: payload,
                               text=json.dumps(payload), headers={})

    original = backend_ops.perform_backend_conversation

    def pause_after_real_return(*args, **kwargs):
        """Pause only scheduling after the real helper returns and before its caller observes the outcome."""
        result = original(*args, **kwargs)
        if args[1] == first_prompt:
            first_ready.wait(timeout=5)
            release_first.wait(timeout=5)
        return result

    def ask_first():
        """Retain the first real handler's result and any exception for the test thread."""
        try:
            first["result"] = cli.handle_ask(first_prompt, return_result=True, from_debug=True)
        except BaseException as error:
            first["error"] = error

    monkeypatch.setattr(cli.backend_client, "_request_sender", sender)
    monkeypatch.setattr(backend_ops, "perform_backend_conversation", pause_after_real_return)
    capsys.readouterr()
    thread = threading.Thread(target=ask_first, daemon=True)
    thread.start()
    try:
        first_ready.wait(timeout=5)
        second_result = cli.handle_ask(second_prompt, return_result=True, from_debug=True)
    finally:
        release_first.wait(timeout=5)
        thread.join(timeout=5)
    assert not thread.is_alive() and "error" not in first
    denied_result, completed_result = ((first["result"], second_result) if denied_first
                                        else (second_result, first["result"]))
    assert denied_result is None
    assert completed_result is not None and completed_result.source == "backend"
    assert completed_result.response_text == "Completed concurrent answer."
    local.assert_not_called()
    assert sum(path == "/gpt/arcanos-daemon" for _, path in observed) == 2
    terminal = [event for event in _execution_events(capsys.readouterr().out) if event["event"] != "execute_attempt"]
    expected_terminal = [("execute_success", "backend")]
    if denial_kind == "pending":
        expected_terminal.append(("execute_unconfirmed", "backend"))
    assert sorted((event["event"], event["source"]) for event in terminal) == expected_terminal
    cli_module.memory_ops.record_conversation_turn.assert_called_once()
    cli.audio.speak.assert_not_called()


def test_request_chat_completion_uses_daemon_gpt_route_without_body_gpt_id() -> None:
    client = SimpleNamespace()
    client._normalize_metadata = MagicMock(return_value={"instanceId": "cli-123"})
    client._request_json = MagicMock(
        return_value=BackendResponse(ok=True, value={"response": "ok"})
    )
    parsed_response = BackendResponse(ok=True, value=SimpleNamespace(response_text="ok"))
    client._parse_chat_response = MagicMock(return_value=parsed_response)

    messages: list[dict[str, str]] = [
        {"role": "system", "content": "system"},
        {"role": "user", "content": "ping backend"},
    ]

    response = request_chat_completion(
        client,
        messages=messages,
        temperature=0.3,
        model="gpt-test",
        stream=True,
        metadata={"instanceId": "cli-123"},
    )

    assert response is parsed_response
    client._request_json.assert_called_once()
    _, path, payload = client._request_json.call_args.args
    assert path == "/gpt/arcanos-daemon"
    assert "gptId" not in payload
    assert payload["prompt"] == "ping backend"
    assert payload["messages"] == messages
    assert payload["stream"] is True
    assert payload["temperature"] == 0.3
    assert payload["model"] == "gpt-test"
    assert payload["metadata"] == {"instanceId": "cli-123"}
    assert payload["sessionId"] == "cli-123"


def test_resolve_backend_chat_route_uses_gpt_gateway_for_explicit_gpt_id() -> None:
    route = resolve_backend_chat_route(" arcanos-gaming ")

    assert route.endpoint == "/gpt/arcanos-gaming"
    assert route.gpt_id == "arcanos-gaming"


def test_resolve_backend_chat_route_falls_back_to_daemon_gpt_without_explicit_id() -> None:
    route = resolve_backend_chat_route("   ")

    assert route.endpoint == "/gpt/arcanos-daemon"
    assert route.gpt_id == "arcanos-daemon"


def test_request_ask_with_domain_honors_explicit_gpt_id_override() -> None:
    client = SimpleNamespace()
    client._normalize_metadata = MagicMock(return_value=None)
    client._request_json = MagicMock(
        return_value=BackendResponse(ok=True, value={"response": "ok"})
    )
    parsed_response = BackendResponse(ok=True, value=SimpleNamespace(response_text="ok"))
    client._parse_chat_response = MagicMock(return_value=parsed_response)

    response = request_ask_with_domain(
        client,
        message="gaming ping",
        domain="gaming",
        gpt_id="arcanos-gaming",
    )

    assert response is parsed_response
    _, path, payload = client._request_json.call_args.args
    assert path == "/gpt/arcanos-gaming"
    assert "gptId" not in payload
    assert payload["prompt"] == "gaming ping"
    assert payload["domain"] == "gaming"


def test_request_chat_completion_routes_explicit_gpt_ids_to_gpt_endpoint() -> None:
    client = SimpleNamespace()
    client._normalize_metadata = MagicMock(return_value=None)
    client._request_json = MagicMock(
        return_value=BackendResponse(ok=True, value={"ok": True, "result": {"gaming_response": "ok"}})
    )
    client._parse_chat_response = MagicMock(return_value=BackendResponse(ok=True, value=SimpleNamespace(response_text="ok")))

    request_chat_completion(
        client,
        messages=[{"role": "user", "content": "ping gaming"}],
        gpt_id="arcanos-gaming",
    )

    _, path, payload = client._request_json.call_args.args
    assert path == "/gpt/arcanos-gaming"
    assert "gptId" not in payload
    assert payload["prompt"] == "ping gaming"


def test_request_system_state_uses_direct_system_state_route_with_update_fields() -> None:
    client = SimpleNamespace()
    client._normalize_metadata = MagicMock(return_value={"instanceId": "cli-123"})
    client._request_json = MagicMock(
        return_value=BackendResponse(ok=True, value={"state": {"ok": True}})
    )

    response = request_system_state(
        client,
        metadata={"instanceId": "cli-123"},
        expected_version=4,
        patch={"status": "ready"},
    )

    assert response.ok is True
    assert response.value == {"state": {"ok": True}}
    client._request_json.assert_called_once()
    method, path, payload = client._request_json.call_args.args
    assert path == "/system-state"
    assert method == "post"
    assert "gptId" not in payload
    assert "mode" not in payload
    assert payload["metadata"] == {"instanceId": "cli-123"}
    assert payload["sessionId"] == "cli-123"
    assert payload["expectedVersion"] == 4
    assert payload["patch"] == {"status": "ready"}


def test_request_system_state_ignores_explicit_gpt_id_on_direct_route() -> None:
    client = SimpleNamespace()
    client._normalize_metadata = MagicMock(return_value=None)
    client._request_json = MagicMock(
        return_value=BackendResponse(ok=True, value={
            "mode": "system_state", "intent": {"intentId": None}, "routing": {"preferred": "backend"},
            "backend": {"connected": True, "registryAvailable": True},
            "stateFreshness": {"intent": "stale", "backend": "fresh"},
            "generatedAt": "2026-11-04T19:30:26.000Z",
        })
    )

    response = request_system_state(client, gpt_id="arcanos-gaming")

    assert response.ok is True
    method, path, payload = client._request_json.call_args.args
    assert path == "/system-state"
    assert method == "get"
    assert payload is None


def test_request_query_uses_canonical_gpt_bridge_action_and_normalizes_response() -> None:
    client = SimpleNamespace()
    client._normalize_metadata = MagicMock(return_value={"instanceId": "cli-123", "repoIndex": "repo-7"})
    client._request_json = MagicMock(
        return_value=BackendResponse(
            ok=True,
            value={
                "ok": True,
                "jobId": "job-query-1",
                "status": "pending",
                "jobReadToken": JOB_READ_TOKEN,
                "jobReadTokenHeader": JOB_READ_TOKEN_HEADER,
            },
        )
    )

    response = request_query(
        client,
        prompt="Draft the next promo",
        metadata={"instanceId": "cli-123", "repoIndex": "repo-7"},
    )

    assert response.ok is True
    assert response.value is not None
    _, path, payload = client._request_json.call_args.args
    assert path == "/gpt/arcanos-daemon"
    assert payload["action"] == "query"
    assert payload["prompt"] == "Draft the next promo"
    assert payload["metadata"] == {"instanceId": "cli-123", "repoIndex": "repo-7"}
    assert payload["sessionId"] == "cli-123"
    assert payload["context"] == {"repoIndex": "repo-7"}
    assert response.value.action == "query"
    assert response.value.job_id == "job-query-1"
    assert response.value.status == "pending"
    assert response.value.job_read_token == JOB_READ_TOKEN
    assert response.value.job_read_token_header == JOB_READ_TOKEN_HEADER


def test_request_query_and_wait_uses_bridge_wait_controls_and_normalizes_response() -> None:
    client = SimpleNamespace()
    client._normalize_metadata = MagicMock(return_value=None)
    client._request_json = MagicMock(
        return_value=BackendResponse(
            ok=True,
            value={
                "ok": True,
                "action": "query_and_wait",
                "jobId": "job-query-and-wait-1",
                "status": "completed",
                "result": {"text": "Generated Seth Rollins prompt"},
            },
        )
    )

    response = request_query_and_wait(
        client,
        prompt="Generate a Seth Rollins promo prompt",
        timeout_ms=25000,
        poll_interval_ms=500,
        gpt_id="arcanos-core",
    )

    assert response.ok is True
    assert response.value is not None
    _, path, payload = client._request_json.call_args.args
    assert path == "/gpt/arcanos-core"
    assert payload == {
        "action": "query_and_wait",
        "prompt": "Generate a Seth Rollins promo prompt",
        "timeoutMs": 25000,
        "pollIntervalMs": 500,
    }
    assert response.value.action == "query_and_wait"
    assert response.value.job_id == "job-query-and-wait-1"
    assert response.value.status == "completed"
    assert response.value.result == {"text": "Generated Seth Rollins prompt"}


def test_request_gpt_job_status_uses_canonical_jobs_route() -> None:
    client = SimpleNamespace()
    client._request_json = MagicMock(
        return_value=BackendResponse(
            ok=True,
            value={
                "ok": True,
                "action": "get_status",
                "jobId": "job-123",
                "status": "running",
                "lifecycleStatus": "running",
                "result": {"id": "job-123", "status": "running", "lifecycle_status": "running"},
            },
        )
    )

    response = request_gpt_job_status(
        client,
        "job-123",
        gpt_id="backstage-booker",
        job_read_token=JOB_READ_TOKEN,
    )

    assert response.ok is True
    assert response.value is not None
    _, path, payload = client._request_json.call_args.args
    assert path == "/jobs/job-123"
    assert payload is None
    assert client._request_json.call_args.kwargs == {
        "job_read_token": JOB_READ_TOKEN,
    }
    assert response.value.action == "get_status"
    assert response.value.job_id == "job-123"
    assert response.value.status == "running"
    assert response.value.lifecycle_status == "running"
    assert response.value.result == {"id": "job-123", "status": "running", "lifecycle_status": "running"}


def test_request_gpt_job_result_uses_canonical_jobs_route() -> None:
    client = SimpleNamespace()
    client._request_json = MagicMock(
        return_value=BackendResponse(
            ok=True,
            value={
                "ok": True,
                "action": "get_result",
                "jobId": "job-123",
                "status": "completed",
                "jobStatus": "completed",
                "lifecycleStatus": "completed",
                "poll": "/jobs/job-123",
                "stream": "/jobs/job-123/stream",
                "output": {"text": "final output"},
                "result": {
                    "jobId": "job-123",
                    "status": "completed",
                    "result": {"text": "final output"},
                },
            },
        )
    )

    response = request_gpt_job_result(
        client,
        "job-123",
        gpt_id="backstage-booker",
        job_read_token=JOB_READ_TOKEN,
    )

    assert response.ok is True
    assert response.value is not None
    _, path, payload = client._request_json.call_args.args
    assert path == "/jobs/job-123/result"
    assert payload is None
    assert client._request_json.call_args.kwargs == {
        "job_read_token": JOB_READ_TOKEN,
    }
    assert response.value.action == "get_result"
    assert response.value.job_id == "job-123"
    assert response.value.status == "completed"
    assert response.value.job_status == "completed"
    assert response.value.lifecycle_status == "completed"
    assert response.value.poll == "/jobs/job-123"
    assert response.value.stream == "/jobs/job-123/stream"
    assert response.value.result == {"text": "final output"}
    assert response.value.raw["result"] == {
        "jobId": "job-123",
        "status": "completed",
        "result": {"text": "final output"},
    }


@pytest.mark.parametrize(
    "stored_output",
    [{"status": "user-value", "answer": 42}, "scalar", None],
)
def test_gpt_job_status_preserves_exact_flat_payloads(stored_output: Any) -> None:
    payload = {
        "id": "job-flat-status",
        "status": "completed",
        "lifecycle_status": "completed",
        "result": stored_output,
    }
    client = SimpleNamespace(
        _request_json=MagicMock(return_value=BackendResponse(ok=True, value=payload))
    )

    response = request_gpt_job_status(
        client,
        "job-flat-status",
        job_read_token=JOB_READ_TOKEN,
    )

    assert response.ok is True
    assert response.value is not None
    assert response.value.result == payload
    assert response.value.lifecycle_status == "completed"
    assert response.value.raw == payload


@pytest.mark.parametrize(
    "stored_output",
    [
        {
            "jobId": "user-value",
            "status": "user-value",
            "lifecycleStatus": "user-value",
            "poll": "user-value",
            "answer": 42,
        },
        "scalar",
        None,
    ],
)
def test_gpt_job_result_preserves_exact_flat_results(stored_output: Any) -> None:
    payload = {
        "jobId": "job-flat-result",
        "status": "completed",
        "jobStatus": "completed",
        "lifecycleStatus": "completed",
        "poll": "/jobs/job-flat-result",
        "result": stored_output,
    }
    client = SimpleNamespace(
        _request_json=MagicMock(return_value=BackendResponse(ok=True, value=payload))
    )

    response = request_gpt_job_result(
        client,
        "job-flat-result",
        job_read_token=JOB_READ_TOKEN,
    )

    assert response.ok is True
    assert response.value is not None
    assert response.value.result == stored_output
    assert response.value.raw == payload


def test_gpt_job_result_unwraps_a_discriminated_compatibility_envelope() -> None:
    payload = {
        "ok": True,
        "action": "get_result",
        "result": {
            "jobId": "job-compatibility-result",
            "status": "completed",
            "lifecycleStatus": "completed",
            "result": {"nested": "output"},
        },
    }
    client = SimpleNamespace(
        _request_json=MagicMock(return_value=BackendResponse(ok=True, value=payload))
    )

    response = request_gpt_job_result(
        client,
        "job-compatibility-result",
        job_read_token=JOB_READ_TOKEN,
    )

    assert response.ok is True
    assert response.value is not None
    assert response.value.result == {"nested": "output"}
    assert response.value.raw == payload


def test_request_job_result_uses_canonical_jobs_result_route() -> None:
    client = SimpleNamespace()
    client._request_json = MagicMock(
        return_value=BackendResponse(ok=True, value={"ok": True, "result": {"status": "complete"}})
    )

    response = request_job_result(
        client,
        "job-123",
        job_read_token=JOB_READ_TOKEN,
    )

    assert response.ok is True
    _, path, payload = client._request_json.call_args.args
    assert path == "/jobs/job-123/result"
    assert payload is None
    assert client._request_json.call_args.kwargs == {
        "job_read_token": JOB_READ_TOKEN,
    }


def test_request_job_result_rejects_blank_job_ids() -> None:
    client = SimpleNamespace()
    client._request_json = MagicMock()

    response = request_job_result(client, "   ")

    assert response.ok is False
    assert response.error is not None
    assert response.error.kind == "validation"
    client._request_json.assert_not_called()


def test_request_job_status_uses_canonical_jobs_status_route() -> None:
    client = SimpleNamespace()
    client._request_json = MagicMock(
        return_value=BackendResponse(ok=True, value={"id": "job-123", "status": "running"})
    )

    response = request_job_status(
        client,
        "job-123",
        job_read_token=JOB_READ_TOKEN,
    )

    assert response.ok is True
    _, path, payload = client._request_json.call_args.args
    assert path == "/jobs/job-123"
    assert payload is None
    assert client._request_json.call_args.kwargs == {
        "job_read_token": JOB_READ_TOKEN,
    }


def test_request_job_status_rejects_missing_or_malformed_capabilities(
    monkeypatch,
) -> None:
    client = SimpleNamespace()
    client._request_json = MagicMock()
    monkeypatch.setattr(
        "arcanos.backend_client.chat.Config.ARCANOS_JOB_READ_TOKEN",
        None,
    )

    missing_response = request_job_status(client, "job-123")
    malformed_response = request_job_status(
        client,
        "job-123",
        job_read_token="v1.invalid",
    )

    assert missing_response.ok is False
    assert missing_response.error is not None
    assert missing_response.error.kind == "validation"
    assert "ARCANOS_JOB_READ_TOKEN" in missing_response.error.message
    assert malformed_response.ok is False
    assert malformed_response.error is not None
    assert malformed_response.error.kind == "validation"
    assert "valid v1 job-read capability" in malformed_response.error.message
    client._request_json.assert_not_called()


def test_request_job_status_uses_configured_capability_fallback(monkeypatch) -> None:
    client = SimpleNamespace()
    client._request_json = MagicMock(
        return_value=BackendResponse(
            ok=True,
            value={"id": "job-123", "status": "running"},
        )
    )
    monkeypatch.setattr(
        "arcanos.backend_client.chat.Config.ARCANOS_JOB_READ_TOKEN",
        JOB_READ_TOKEN,
    )

    response = request_job_status(client, "job-123")

    assert response.ok is True
    assert client._request_json.call_args.kwargs == {
        "job_read_token": JOB_READ_TOKEN,
    }


def test_backend_api_client_sends_job_read_capability_in_fixed_header() -> None:
    captured_request: dict[str, Any] = {}

    def _request_sender(method: str, url: str, **kwargs: Any) -> Any:
        captured_request["method"] = method
        captured_request["url"] = url
        captured_request["headers"] = dict(kwargs.get("headers", {}))
        captured_request["allow_redirects"] = kwargs.get("allow_redirects")
        return SimpleNamespace(
            status_code=200,
            json=lambda: {"id": "job-123", "status": "running"},
            text='{"id": "job-123", "status": "running"}',
            headers={},
        )

    client = BackendApiClient(
        "https://backend.example.com",
        lambda: "backend-token",
        request_sender=_request_sender,
    )

    response = client.request_job_status(
        "job-123",
        job_read_token=JOB_READ_TOKEN,
    )

    assert response.ok is True
    assert captured_request["method"] == "get"
    assert captured_request["url"] == "https://backend.example.com/jobs/job-123"
    assert captured_request["headers"]["Authorization"] == "Bearer backend-token"
    assert captured_request["headers"][JOB_READ_TOKEN_HEADER] == JOB_READ_TOKEN
    assert captured_request["allow_redirects"] is False


def test_backend_api_client_does_not_forward_job_read_capability_through_redirects() -> None:
    requested_urls: list[str] = []
    redirect_target_headers: list[dict[str, str]] = []
    redirect_target = "https://redirect.example.com/jobs/job-123"

    def _request_sender(method: str, url: str, **kwargs: Any) -> Any:
        requested_urls.append(url)
        headers = dict(kwargs.get("headers", {}))
        if url == redirect_target:
            redirect_target_headers.append(headers)
            return SimpleNamespace(
                status_code=200,
                json=lambda: {"id": "job-123", "status": "running"},
                text='{"id": "job-123", "status": "running"}',
                headers={},
            )

        if kwargs.get("allow_redirects", True):
            return _request_sender(
                method,
                redirect_target,
                headers=headers,
                json=kwargs.get("json"),
                timeout=kwargs.get("timeout"),
            )

        return SimpleNamespace(
            status_code=302,
            json=lambda: {},
            text="redirect refused",
            headers={"Location": redirect_target},
        )

    client = BackendApiClient(
        "https://backend.example.com",
        lambda: "backend-token",
        request_sender=_request_sender,
    )

    response = client.request_job_status(
        "job-123",
        job_read_token=JOB_READ_TOKEN,
    )

    assert response.ok is False
    assert response.error is not None
    assert response.error.kind == "http"
    assert response.error.status_code == 302
    assert response.error.message == "Backend job-read request returned redirect"
    assert requested_urls == ["https://backend.example.com/jobs/job-123"]
    assert redirect_target_headers == []


def test_request_job_status_rejects_blank_job_ids() -> None:
    client = SimpleNamespace()
    client._request_json = MagicMock()

    response = request_job_status(client, "   ")

    assert response.ok is False
    assert response.error is not None
    assert response.error.kind == "validation"
    client._request_json.assert_not_called()


def test_backend_api_client_parses_gpt_envelope_chat_response() -> None:
    client = BackendApiClient("https://backend.example.com", lambda: "token")

    response = client._parse_chat_response(
        {
            "ok": True,
            "result": {"gaming_response": "Gaming pipeline ready", "hrc": {"verdict": "ok"}},
            "_route": {"module": "ARCANOS:GAMING", "route": "gaming"},
        }
    )

    assert response.ok is True
    assert response.value is not None
    assert response.value.response_text == "Gaming pipeline ready"
    assert response.value.model == "ARCANOS:GAMING"


@pytest.mark.parametrize("kind", ["chat", "vision"])
@pytest.mark.parametrize(
    "presentation", [None, "unknown", True, {}, ["public-answer-v1"], "public-answer-v1"]
)
def test_only_recognized_outer_producer_presentation_is_retained(kind, presentation):
    client = BackendApiClient("https://backend.example.com", lambda: "token")
    answer = "## Audit Summary\nThe operation failed.\n\nNo task was completed."
    payload = {"response": answer}
    if presentation is not None:
        payload["presentation"] = presentation
    parser = client._parse_chat_response if kind == "chat" else client._parse_vision_response

    response = parser(payload)

    assert response.ok and response.value is not None
    assert response.value.response_text == answer
    assert response.value.presentation == (
        "public-answer-v1" if presentation == "public-answer-v1" else None
    )


def test_nested_module_content_cannot_supply_producer_presentation():
    client = BackendApiClient("https://backend.example.com", lambda: "token")
    answer = "### Audit Summary\nprivate legacy tail"
    response = client._parse_chat_response(
        {"ok": True, "result": {"text": answer, "presentation": "public-answer-v1"}}
    )

    assert response.ok and response.value is not None
    assert response.value.response_text == answer
    assert response.value.presentation is None


def test_backend_api_client_request_json_prefers_route_gpt_id_for_header_and_logs(monkeypatch) -> None:
    logged_events: list[dict[str, Any]] = []

    def _request_sender(
        method: str,
        url: str,
        headers: dict[str, str],
        json: dict[str, Any],
        timeout: int,
        allow_redirects: bool,
    ):
        assert method == "post"
        assert url == "https://backend.example.com/gpt/arcanos-gaming"
        assert headers["Authorization"] == "Bearer token"
        assert headers["x-gpt-id"] == "arcanos-gaming"
        assert json == {"prompt": "Ping gaming"}
        assert timeout == 15
        assert allow_redirects is False
        return SimpleNamespace(
            status_code=200,
            json=lambda: {
                "ok": True,
                "result": {"gaming_response": "ready"},
                "_route": {"module": "ARCANOS:GAMING"},
            },
            text='{"ok": true}',
            headers={},
        )

    monkeypatch.setattr(
        "arcanos.backend_client.log_audit_event",
        lambda event_type, **kwargs: logged_events.append(
            {"event_type": event_type, **kwargs}
        ),
    )
    monkeypatch.setattr("arcanos.backend_client.Config.BACKEND_ALLOW_GPT_ID_AUTH", True, raising=False)
    monkeypatch.setattr("arcanos.backend_client.Config.BACKEND_GPT_ID", "arcanos-daemon", raising=False)

    client = BackendApiClient(
        "https://backend.example.com",
        lambda: "token",
        request_sender=_request_sender,
    )

    response = client._request_json("post", "/gpt/arcanos-gaming", {"prompt": "Ping gaming"})

    assert response.ok is True
    route_request_log = next(event for event in logged_events if event["event_type"] == "backend_route_request")
    assert route_request_log["full_request_url"] == "https://backend.example.com/gpt/arcanos-gaming"
    assert route_request_log["gpt_id"] == "arcanos-gaming"
    assert route_request_log["resolved_endpoint"] == "/gpt/arcanos-gaming"

    route_response_log = next(event for event in logged_events if event["event_type"] == "backend_route_response")
    assert route_response_log["response_module"] == "ARCANOS:GAMING"
    assert route_response_log["gpt_id"] == "arcanos-gaming"


def test_backend_api_client_request_json_uses_canonical_gpt_route_for_gpt_payloads(monkeypatch) -> None:
    captured_request: dict[str, Any] = {}

    def _request_sender(method: str, url: str, **kwargs: Any) -> Any:
        captured_request["method"] = method
        captured_request["url"] = url
        captured_request["kwargs"] = kwargs
        return SimpleNamespace(
            status_code=200,
            json=lambda: {
                "ok": True,
                "result": {"gaming_response": "Routed correctly"},
                "_route": {"module": "ARCANOS:GAMING"},
            },
            text='{"ok": true}',
            headers={},
        )

    captured_logs: list[tuple[tuple[Any, ...], dict[str, Any]]] = []
    monkeypatch.setattr(
        backend_client_module,
        "log_audit_event",
        lambda *args, **kwargs: captured_logs.append((args, kwargs)),
    )

    client = BackendApiClient(
        "https://backend.example.com",
        lambda: "token",
        request_sender=_request_sender,
    )

    response = client._request_json(
        "post",
        "/gpt/arcanos-gaming",
        {"gptId": "arcanos-gaming", "prompt": "Ping the gaming backend"},
    )

    assert response.ok is True
    assert captured_request["url"] == "https://backend.example.com/gpt/arcanos-gaming"
    assert captured_request["kwargs"]["headers"]["Authorization"] == "Bearer token"
    assert captured_request["kwargs"]["json"] == {"prompt": "Ping the gaming backend"}
    assert any(
        args and args[0] == "backend_request_outbound"
        and kwargs.get("resolved_path") == "/gpt/arcanos-gaming"
        and kwargs.get("url") == "https://backend.example.com/gpt/arcanos-gaming"
        and kwargs.get("authenticated") is True
        and kwargs.get("has_authorization") is True
        for args, kwargs in captured_logs
    )
    assert any(
        args and args[0] == "backend_request_response"
        and kwargs.get("resolved_path") == "/gpt/arcanos-gaming"
        and kwargs.get("status_code") == 200
        and kwargs.get("error_kind") is None
        for args, kwargs in captured_logs
    )
    assert any(
        args and args[0] == "backend_route_request"
        and kwargs.get("resolved_endpoint") == "/gpt/arcanos-gaming"
        and kwargs.get("full_request_url") == "https://backend.example.com/gpt/arcanos-gaming"
        and kwargs.get("gpt_id") == "arcanos-gaming"
        for args, kwargs in captured_logs
    )
    assert any(
        args and args[0] == "backend_route_response"
        and kwargs.get("resolved_endpoint") == "/gpt/arcanos-gaming"
        and kwargs.get("response_module") == "ARCANOS:GAMING"
        and kwargs.get("gpt_id") == "arcanos-gaming"
        for args, kwargs in captured_logs
    )


def test_backend_api_client_request_json_uses_canonical_daemon_route(monkeypatch) -> None:
    captured_request: dict[str, Any] = {}

    def _request_sender(method: str, url: str, **kwargs: Any) -> Any:
        captured_request["method"] = method
        captured_request["url"] = url
        captured_request["kwargs"] = kwargs
        return SimpleNamespace(
            status_code=200,
            json=lambda: {"response": "ok"},
            text='{"response": "ok"}',
            headers={},
        )

    monkeypatch.setattr(backend_client_module, "log_audit_event", lambda *args, **kwargs: None)

    client = BackendApiClient(
        "https://backend.example.com",
        lambda: "token",
        request_sender=_request_sender,
    )

    response = client._request_json(
        "post",
        "/gpt/arcanos-daemon",
        {"prompt": "Explain the routing flow"},
    )

    assert response.ok is True
    assert captured_request["url"] == "https://backend.example.com/gpt/arcanos-daemon"
    assert captured_request["kwargs"]["headers"]["Authorization"] == "Bearer token"
    assert captured_request["kwargs"]["json"] == {"prompt": "Explain the routing flow"}


def test_backend_api_client_end_user_login_flow_preserves_auth_on_gpt_request(monkeypatch) -> None:
    captured_requests: list[dict[str, Any]] = []
    captured_logs: list[tuple[tuple[Any, ...], dict[str, Any]]] = []
    auth_state = {"token": None}

    def _request_sender(method: str, url: str, **kwargs: Any) -> Any:
        captured_requests.append(
            {
                "method": method,
                "url": url,
                "headers": dict(kwargs.get("headers", {})),
                "json": kwargs.get("json"),
            }
        )
        return SimpleNamespace(
            status_code=200,
            json=lambda: {"ok": True, "result": {"gaming_response": "Authenticated route ok"}},
            text='{"ok": true}',
            headers={},
        )

    monkeypatch.setattr(
        backend_client_module,
        "log_audit_event",
        lambda *args, **kwargs: captured_logs.append((args, kwargs)),
    )

    client = BackendApiClient(
        "https://backend.example.com",
        lambda: auth_state["token"],
        request_sender=_request_sender,
    )

    anonymous_response = client._request_json(
        "post",
        "/gpt/arcanos-gaming",
        {"prompt": "Ping before login"},
    )
    assert anonymous_response.ok is False
    assert anonymous_response.error is not None
    assert anonymous_response.error.kind == "auth"
    assert captured_requests == []

    auth_state["token"] = "tok"

    authenticated_response = client._request_json(
        "post",
        "/gpt/arcanos-gaming",
        {"prompt": "Ping after login"},
    )

    assert authenticated_response.ok is True
    assert captured_requests == [
        {
            "method": "post",
            "url": "https://backend.example.com/gpt/arcanos-gaming",
            "headers": {
                "Authorization": "Bearer tok",
                "Content-Type": "application/json",
            },
            "json": {"prompt": "Ping after login"},
        }
    ]
    assert any(
        args and args[0] == "backend_request_outbound"
        and kwargs.get("resolved_path") == "/gpt/arcanos-gaming"
        and kwargs.get("authenticated") is True
        and kwargs.get("auth_mode") == "bearer"
        for args, kwargs in captured_logs
    )


def test_backend_api_client_request_json_supports_gpt_id_auth_without_bearer_token(monkeypatch) -> None:
    captured_request: dict[str, Any] = {}
    captured_logs: list[tuple[tuple[Any, ...], dict[str, Any]]] = []

    def _request_sender(method: str, url: str, **kwargs: Any) -> Any:
        captured_request["method"] = method
        captured_request["url"] = url
        captured_request["kwargs"] = kwargs
        return SimpleNamespace(
            status_code=200,
            json=lambda: {"ok": True, "result": {"gaming_response": "gpt-id auth ok"}},
            text='{"ok": true}',
            headers={},
        )

    monkeypatch.setattr(
        backend_client_module,
        "log_audit_event",
        lambda *args, **kwargs: captured_logs.append((args, kwargs)),
    )
    monkeypatch.setattr(backend_client_module.Config, "BACKEND_ALLOW_GPT_ID_AUTH", True)
    monkeypatch.setattr(backend_client_module.Config, "BACKEND_GPT_ID", "arcanos-daemon")

    client = BackendApiClient(
        "https://backend.example.com",
        lambda: None,
        request_sender=_request_sender,
    )

    response = client._request_json(
        "post",
        "/gpt/arcanos-gaming",
        {"prompt": "Ping with GPT auth"},
    )

    assert response.ok is True
    assert captured_request["url"] == "https://backend.example.com/gpt/arcanos-gaming"
    assert captured_request["kwargs"]["headers"] == {
        "Content-Type": "application/json",
        "x-gpt-id": "arcanos-gaming",
    }
    assert captured_request["kwargs"]["allow_redirects"] is False
    assert any(
        args and args[0] == "backend_request_outbound"
        and kwargs.get("auth_mode") == "gpt-id"
        and kwargs.get("has_x_gpt_id") is True
        and kwargs.get("effective_gpt_id") == "arcanos-gaming"
        for args, kwargs in captured_logs
    )
