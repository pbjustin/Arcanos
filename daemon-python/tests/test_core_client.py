"""The first-party Core client: one destination, backend-only inference, truthful outcomes.

These tests run the real CLI constructor, HTTP client, translator and storage. Only the
network is replaced: the backend at the `requests` session, and everything else at name
resolution, so a connection to any other destination is recorded instead of assumed absent.
"""

from __future__ import annotations

from contextlib import closing
import http.client
import io
import json
import os
from pathlib import Path
import re
import signal
import socket
import sqlite3
import subprocess
import sys
import threading
import time
from types import SimpleNamespace
from unittest.mock import Mock
from urllib.parse import urlsplit

import openai
import pytest
import requests
from rich.console import Console
from urllib3.exceptions import MaxRetryError, NewConnectionError

from arcanos import config as config_module, credential_bootstrap
from arcanos.agentic.history_db import HistoryDB
from arcanos.backend_client import BackendApiClient, BackendRequestError
from arcanos.backend_client.chat import read_chat_continuation, undelivered_answer_reason
from arcanos.cli import bootstrap, cli as cli_module, local_ops, run_ops
from arcanos.cli.context import ConversationResult
from arcanos.cli.conversation_failures import describe_failure
from arcanos.cli_runner import _dispatch_command, process_input
from arcanos.config import Config, validate_core_client_config
from arcanos.debug_server import DebugAPIHandler, ThreadingHTTPServer
from arcanos.env_store import upsert_env_values
from arcanos.gpt_client import DeferredGPTClient, GPTClient
from tests.test_cli_diagnostic_audit import _execution_events

DAEMON_ROOT = Path(__file__).resolve().parents[1]
TOKEN = "mock-core-client-credential-0123456789"
JOB = "5b1f0d0c-6a55-4d7e-9a35-0c8d5d7b0001"
CAPABILITY = "v1." + "Q" * 43
CORE_PATH, JOB_PATH = "/gpt/arcanos-core", f"/jobs/{JOB}/result"
UNRELATED_PROSE = "Internal prose that a user must never be shown as an answer."


def core_reply(text, **fields):
    """Mirror the backend's completed reply to `action: query`: text beside its metadata."""
    return {
        "ok": True, "gptId": "arcanos-core", "action": "query", "result": text,
        "presentation": "public-answer-v1", "activeModel": "fixture-model", "fallbackFlag": False,
        "meta": {"tokens": {"total_tokens": 17}}, "traceId": "trace-1",
        "_route": {"gptId": "arcanos-core", "module": "ARCANOS:CORE", "action": "query", "route": "core"},
        **fields,
    }


ACCEPTED = (202, {
    "ok": True, "status": "queued", "jobId": JOB, "result": {}, "poll": JOB_PATH,
    "jobReadToken": CAPABILITY, "jobReadTokenHeader": "x-arcanos-job-read-token",
}, {})


def stored_job(answer="The original answer.", route=None, **fields):
    """Mirror `GET /jobs/<id>/result` for a completed question."""
    return 200, {
        "jobId": JOB, "status": "completed", "jobStatus": "completed", "lifecycleStatus": "completed",
        "result": {
            "ok": True, "result": answer, "activeModel": "fixture-model", "presentation": "public-answer-v1",
            "_route": route or {"gptId": "arcanos-core", "module": "ARCANOS:CORE", "route": "core"}, **fields,
        },
    }, {}


def module_error(message):
    """Mirror HTTP 400 from the dispatcher when Core produced no deliverable answer."""
    return 400, {"ok": False, "code": "MODULE_ERROR", "error": {"code": "MODULE_ERROR", "message": message}}, {}


class Backend:
    """Script the backend's replies and record every request sent anywhere."""

    def __init__(self):
        self.requests, self.replies, self.other_hosts = [], [], []
        self.elsewhere = {}  # Replies for paths other than Core's. Each is a reply, a list of them, or a callable.
        self.answer = lambda _call: core_reply("Fixture answer.")

    def request(self, _session, method, url, **options):
        call = SimpleNamespace(
            method=method.upper(), url=url, path=urlsplit(url).path, body=options.get("json"),
            headers=options.get("headers") or {}, timeout=options.get("timeout"),
        )
        self.requests.append(call)
        if call.path != CORE_PATH:
            reply = self.elsewhere.get(call.path, (404, {"error": "NOT_FOUND"}, {}))
            reply = reply.pop(0) if isinstance(reply, list) else reply
        else:
            reply = self.replies.pop(0) if self.replies else self.answer(call)
        reply = reply() if callable(reply) else reply
        if isinstance(reply, BaseException):
            raise reply
        status, body, headers = reply if isinstance(reply, tuple) else (200, reply, {})
        response = requests.Response()
        response.status_code, response.url, response.encoding = status, url, "utf-8"
        response.headers.update(headers)
        response._content = body.encode() if isinstance(body, str) else json.dumps(body).encode()
        return response

    def refuse_other_hosts(self, host, *_args, **_options):
        self.other_hosts.append(host)
        raise OSError("The Core client may contact only its backend.")

    @property
    def conversations(self):
        return [call for call in self.requests if call.path.startswith("/gpt/")]

    def count(self, path):
        return sum(call.path == path for call in self.requests)


@pytest.fixture
def core(tmp_path, monkeypatch):
    """Start real Core clients on one disposable profile, with no provider key configured."""
    backend = Backend()
    for name, value in {
        "BACKEND_ROUTING_MODE": "core", "AGENTIC_ENABLED": False, "OPENAI_API_KEY": "", "OPENAI_BASE_URL": None,
        "BACKEND_URL": "https://core.example.test", "BACKEND_TOKEN": TOKEN, "BACKEND_ALLOW_GPT_ID_AUTH": False,
        "BACKEND_FALLBACK_TO_LOCAL": True, "BACKEND_SEND_UPDATES": True, "REPO_INDEX_ENABLED": True,
        "BACKEND_GPT_ID": "arcanos-gaming", "BACKEND_CHAT_MODEL": "caller-chosen-model",
        "DAEMON_ACCESS_TOKEN": None, "CONTROL_PLANE_ACCESS_TOKEN": None,
        "ACTION_PLAN_EXECUTION_PROTOCOL_V2_ENABLED": False, "LOCAL_AGENT_ENABLED": False,
        "DATA_DIR": tmp_path, "ENV_PATH": tmp_path / ".env", "FALLBACK_ENV_PATH": None, "MEMORY_FILE": tmp_path / "memories.json",
        "LOG_DIR": tmp_path / "logs", "DEBUG_LOG_PATH": tmp_path / "debug.log", "SCREENSHOT_DIR": tmp_path / "shots",
        "CRASH_REPORTS_DIR": tmp_path / "crash", "SPEAK_RESPONSES": False, "SHOW_STATS": False,
    }.items():
        monkeypatch.setattr(Config, name, value)
    # Two other suites reload the settings module. Its own checks must read the settings that the console reads.
    monkeypatch.setattr(config_module, "Config", Config)
    monkeypatch.setattr(requests.Session, "request", lambda session, method, url, **options: backend.request(session, method, url, **options))
    monkeypatch.setattr(socket, "getaddrinfo", backend.refuse_other_hosts)
    # A proxy that the developer or runner uses would be looked up in place of the provider behind it.
    for name in ("NO_PROXY", "no_proxy"):
        monkeypatch.setenv(name, "*")
    monkeypatch.setattr(cli_module, "Console", lambda *_a, **_k: Console(file=io.StringIO(), width=200, color_system=None))
    # Devices and the release check are outside this contract. Everything else is real.
    monkeypatch.setattr(cli_module, "VisionSystem", Mock())
    monkeypatch.setattr(cli_module, "AudioSystem", Mock())
    monkeypatch.setattr(cli_module, "PTT_AVAILABLE", False)
    monkeypatch.setattr(cli_module.bootstrap, "start_update_checker", Mock())
    monkeypatch.setattr(cli_module.bootstrap, "start_debug_server_if_enabled", Mock())
    yield SimpleNamespace(backend=backend, start=cli_module.ArcanosCLI, profile=tmp_path)
    assert backend.other_hosts == []


def _screen(cli):
    return cli.console.file.getvalue()


def _history(cli):
    return [(turn["user"], turn["ai"]) for turn in cli.memory.get_recent_conversations()]


@pytest.fixture
def debug_http(core, monkeypatch):
    """Call the real debug server of a running client over a loopback socket."""
    servers = []
    monkeypatch.setenv("ARCANOS_AUTOMATION_SECRET", "")
    for name, value in {"DEBUG_SERVER_TOKEN": "synthetic-debug-token-0123456789", "DEBUG_SERVER_RATE_LIMIT": 0,
                        "DEBUG_SERVER_METRICS_ENABLED": False}.items():
        monkeypatch.setattr(Config, name, value)

    def call(cli, path, body=None):
        server = ThreadingHTTPServer(("127.0.0.1", 0), type("Bound", (DebugAPIHandler,), {"cli_instance": cli}))
        servers.append(server)
        threading.Thread(target=server.serve_forever, daemon=True).start()
        connection = http.client.HTTPConnection("127.0.0.1", server.server_port, timeout=10)
        connection.sock = socket.socket()  # A numeric address needs no name lookup, which the guard would refuse.
        connection.sock.connect(("127.0.0.1", server.server_port))
        with closing(connection):  # An open connection would make the server wait for it when a test fails.
            connection.request("POST" if body is not None else "GET", path, json.dumps(body) if body is not None else None,
                               {"X-Debug-Token": Config.DEBUG_SERVER_TOKEN, "Content-Type": "application/json"})
            response = connection.getresponse()
            return response.status, json.loads(response.read())

    yield call
    for server in servers:
        server.shutdown()
        server.server_close()


@pytest.fixture(params=[None, "http://proxy.example.test:8080"], ids=["no proxy", "inherited proxy"])
def inherited_proxy(request, monkeypatch):
    """Settings that exist before any other fixture starts."""
    for name in ("HTTP_PROXY", "HTTPS_PROXY", "ALL_PROXY", "http_proxy", "https_proxy", "all_proxy"):
        monkeypatch.setenv(name, request.param) if request.param else monkeypatch.delenv(name, raising=False)
    for name in ("NO_PROXY", "no_proxy"):
        monkeypatch.delenv(name, raising=False)


def test_the_network_guard_notices_a_direct_provider_call(inherited_proxy, core):
    """Without this check, an SDK that changed its transport could make the guard blind."""
    with pytest.raises(openai.APIConnectionError):
        openai.OpenAI(api_key="mock-api-key", base_url="https://api.openai.com/v1", max_retries=0).models.list()
    assert set(core.backend.other_hosts) == {"api.openai.com"}
    core.backend.other_hosts.clear()


# --- Startup -----------------------------------------------------------------


def _clean_child(tmp_path, code, **environment):
    """Import the shipped package in a new process that has no profile, settings or credentials."""
    prelude = (
        "import json, pathlib, sys\nsys.path.insert(0, sys.argv[1])\nimport arcanos.env as env\n"
        "env._BOOTSTRAPPED, env._BASE_DIR = True, pathlib.Path(sys.argv[2])\n"
    )
    child = subprocess.run(
        [sys.executable, "-B", "-c", prelude + code, str(DAEMON_ROOT), str(tmp_path)], cwd=tmp_path, timeout=60,
        env={**{name: os.environ[name] for name in ("SYSTEMROOT", "PATH") if name in os.environ},
             "HOME": str(tmp_path), "USERPROFILE": str(tmp_path), "LOCALAPPDATA": str(tmp_path),
             "PYTHONIOENCODING": "utf-8", **environment},
        capture_output=True, text=True, encoding="utf-8",
    )
    assert child.returncode == 0, child.stderr
    return json.loads(child.stdout.splitlines()[-1])


_REPORT_DEFAULTS = (
    "from arcanos.config import Config, validate_required_config\n"
    "print(json.dumps([Config.BACKEND_ROUTING_MODE, Config.AGENTIC_ENABLED, Config.SHOW_STATS,"
    " Config.requires_local_provider(), Config.local_fallback_allowed(), validate_required_config(False)]))"
)


@pytest.mark.parametrize(("environment", "expected"), [
    ({}, ["core", False, False, False, False, True]),
    ({"BACKEND_ROUTING_MODE": ""}, ["core", False, False, False, False, True]),
    ({"BACKEND_ROUTING_MODE": " CORE ", "BACKEND_FALLBACK_TO_LOCAL": "true"}, ["core", False, False, False, False, True]),
    ({"AGENTIC_ENABLED": "true", "SHOW_STATS": "true"}, ["core", True, True, False, False, True]),
    # An installation that chose a mode earlier keeps its behaviour, including its key requirement.
    ({"BACKEND_ROUTING_MODE": "hybrid"}, ["hybrid", True, True, True, True, False]),
    ({"BACKEND_ROUTING_MODE": "local"}, ["local", True, True, True, True, False]),
    ({"BACKEND_ROUTING_MODE": "backend"}, ["backend", True, True, True, True, False]),
    ({"BACKEND_ROUTING_MODE": "backend", "BACKEND_FALLBACK_TO_LOCAL": "false"}, ["backend", True, True, False, False, True]),
    # A mistyped mode is an error of its own. It does not ask a keyless user for a key.
    ({"BACKEND_ROUTING_MODE": "arcanos-core"}, ["arcanos-core", True, True, False, True, False]),
])
def test_shipped_defaults_select_core_without_a_local_provider(tmp_path, environment, expected):
    assert _clean_child(tmp_path, _REPORT_DEFAULTS, **environment) == expected


@pytest.mark.parametrize("template", [".env.example", "arcanos/assets/env.example"])
def test_environment_templates_select_core_and_hold_no_sample_destination_or_key(template):
    """First run copies a template, so its values decide what a new installation does."""
    lines = (DAEMON_ROOT / template).read_text(encoding="utf-8").splitlines()
    values = dict(line.split("=", 1) for line in lines if line and not line.startswith("#"))
    assert values["BACKEND_ROUTING_MODE"] == "core"
    assert values["OPENAI_API_KEY"] == values["BACKEND_URL"] == values["BACKEND_TOKEN"] == ""
    assert not {"AGENTIC_ENABLED", "SHOW_STATS"} & values.keys()


@pytest.mark.parametrize(("settings", "named"), [
    ({"BACKEND_URL": None}, "BACKEND_URL"),
    ({"BACKEND_URL": "https://your-app.railway.app"}, "BACKEND_URL"),
    ({"BACKEND_URL": "http://core.example.test"}, "BACKEND_URL"),
    ({"BACKEND_TOKEN": None}, "BACKEND_TOKEN"),
    # Pasted from a document. It would fail inside the HTTP library, before any named state applies.
    ({"BACKEND_TOKEN": "\u201csynthetic\u2026token\u201d"}, "BACKEND_TOKEN"),
    ({"BACKEND_TOKEN": "synthetic\ntoken"}, "BACKEND_TOKEN"),
])
def test_missing_connection_settings_stop_the_launch_and_are_named(core, monkeypatch, capsys, settings, named):
    for name, value in settings.items():
        monkeypatch.setattr(Config, name, value)
    monkeypatch.setattr(sys, "argv", ["arcanos"])
    monkeypatch.setattr("builtins.input", lambda *_: pytest.fail("Startup must not ask for a provider key."))
    with pytest.raises(SystemExit) as stopped:
        cli_module.main()
    printed = capsys.readouterr().out
    assert stopped.value.code == 1
    assert "Invalid configuration" in printed and f"  - {named} " in printed
    assert TOKEN not in printed and "OPENAI_API_KEY is required" not in printed
    assert core.backend.requests == []


@pytest.mark.parametrize("address", [
    "https://YOUR-APP.railway.app", "https://your-app.railway.app.:443/v1",
    "https://your-app.railway.app/api", "https://<YOUR-SERVICE>.up.railway.app:8080",
    "https:", "https:///api", "https://:443", "https://core.example.test:",
    "https://core.example.test:nan", "https://core.example.test:65536", "https://core.example.test:0",
    "https://[::1]extra", "https://[v1.a]", "https://core.example.test\\@another.invalid", "https://bad host",
    f"https://user:{TOKEN}@core.example.test", f"https://core.example.test?secret={TOKEN}",
    "https://core.example.test#fragment",
])
def test_bad_destination_stops_before_bootstrap_or_transport(core, monkeypatch, capsys, address):
    monkeypatch.setattr(Config, "BACKEND_URL", address)
    monkeypatch.setattr(sys, "argv", ["arcanos"])
    monkeypatch.setattr(cli_module, "bootstrap_credentials", lambda: pytest.fail("Bootstrap must not start."))
    with pytest.raises(SystemExit) as stopped:
        cli_module.main()
    printed = capsys.readouterr().out
    assert stopped.value.code == 1 and "BACKEND_URL" in printed and TOKEN not in printed
    with pytest.raises(ValueError):
        BackendApiClient(address, lambda: TOKEN)
    assert core.backend.requests == []


@pytest.mark.parametrize("address", ["https://core.example.test:443/api", "http://[::1]:8080", "http://localhost:3000"])
def test_valid_development_and_prefixed_destinations(core, monkeypatch, address):
    monkeypatch.setattr(Config, "BACKEND_URL", address)
    assert validate_core_client_config(False)


@pytest.mark.parametrize("address", [None, "https://your-app.railway.app", "https://core.example.test"])
def test_the_context_command_works_without_starting_a_connection(core, monkeypatch, capsys, address):
    """It explains the local execution policy, so it cannot require a working backend."""
    monkeypatch.setattr(Config, "BACKEND_URL", address)
    monkeypatch.setattr(Config, "DAEMON_ACCESS_TOKEN", "synthetic-daemon-access-token-0123456789abcdef")
    monkeypatch.setattr(cli_module, "bootstrap_credentials", lambda: pytest.fail("Context is local."))
    monkeypatch.setattr(cli_module, "ArcanosCLI", lambda: pytest.fail("Context must not start live services."))
    console = cli_module.Console()
    monkeypatch.setattr(cli_module, "Console", lambda: console)
    monkeypatch.setattr(sys, "argv", ["arcanos", "context"])
    with pytest.raises(SystemExit) as finished:
        cli_module.main()
    assert finished.value.code == 0
    assert "Invalid configuration" not in capsys.readouterr().out
    assert "Execution Context" in console.file.getvalue()
    assert core.backend.requests == []


def test_a_status_read_needs_an_address_but_not_the_conversation_credential(core, monkeypatch, capsys):
    """It uses the control-plane credential. A sample address must still never receive one."""
    monkeypatch.setattr(Config, "BACKEND_TOKEN", None)
    monkeypatch.setattr(Config, "CONTROL_PLANE_ACCESS_TOKEN", "synthetic-control-plane-token-0123456789abcdef")
    monkeypatch.setattr(sys, "argv", ["arcanos", "status"])
    with pytest.raises(SystemExit):
        cli_module.main()
    assert core.backend.count("/system-state") == 1
    assert "Invalid configuration" not in capsys.readouterr().out
    for address in ("https://your-app.railway.app", "https://YOUR-APP.railway.app:443", "https://your-app.railway.app/api"):
        monkeypatch.setattr(Config, "BACKEND_URL", address)
        with pytest.raises(SystemExit) as stopped:
            cli_module.main()
        assert stopped.value.code == 1 and core.backend.count("/system-state") == 1


def test_a_local_agent_host_starts_without_the_conversation_credential(core, monkeypatch):
    """Its worker has a credential of its own. A question typed there names the missing setting."""
    monkeypatch.setattr(Config, "BACKEND_TOKEN", None)
    assert validate_core_client_config(False) is False
    cli = core.start()
    monkeypatch.setattr(Config, "LOCAL_AGENT_ENABLED", True)
    assert validate_core_client_config(False)
    cli.handle_ask("Explain gravity.")
    assert "Invalid configuration: No backend credential is configured.\nSet BACKEND_TOKEN in " in _screen(cli)
    assert core.backend.conversations == []


def test_loopback_http_and_other_modes_pass_the_core_connection_check(core, monkeypatch):
    monkeypatch.setattr(Config, "BACKEND_URL", "http://127.0.0.1:3000")
    assert validate_core_client_config(False)
    monkeypatch.setattr(Config, "BACKEND_ROUTING_MODE", "hybrid")
    monkeypatch.setattr(Config, "BACKEND_URL", None)
    assert validate_core_client_config(False)


@pytest.mark.parametrize(("mode", "fallback", "prompts"), [
    ("core", True, 0), ("cor", True, 0), ("backend", False, 0), ("backend", True, 1), ("hybrid", True, 1), ("local", True, 1),
])
def test_credential_setup_asks_for_a_provider_key_only_when_local_models_can_run(core, monkeypatch, mode, fallback, prompts):
    """This setup also runs after a rejected backend credential, in the middle of a conversation."""
    monkeypatch.setattr(Config, "BACKEND_ROUTING_MODE", mode)
    monkeypatch.setattr(Config, "BACKEND_FALLBACK_TO_LOCAL", fallback)
    monkeypatch.setattr(credential_bootstrap, "apply_runtime_env_updates", Mock())
    asked = []
    credential_bootstrap.bootstrap_credentials(Config.ENV_PATH, input_provider=lambda prompt: asked.append(prompt) or "synthetic-key")
    assert len(asked) == prompts


def test_first_run_profile_reopens_as_a_keyless_core_client(core, tmp_path):
    """Setup writes the packaged template. A user adds two settings and has a working client."""
    credential_bootstrap.bootstrap_credentials(Config.ENV_PATH, input_provider=lambda _: pytest.fail("No key is needed."))
    upsert_env_values(Config.ENV_PATH, {"BACKEND_URL": "https://core.example.test", "BACKEND_TOKEN": TOKEN})
    report = _clean_child(
        tmp_path, "from dotenv import load_dotenv\nload_dotenv(pathlib.Path(sys.argv[2]) / '.env')\n"
        "from arcanos.config import Config, validate_core_client_config as check\n"
        "print(json.dumps([Config.is_core_client(), Config.OPENAI_API_KEY, Config.AGENTIC_ENABLED, check(False)]))",
    )
    assert report == [True, "", False, True]


def test_core_client_starts_without_a_key_or_a_provider_client(core, monkeypatch):
    monkeypatch.setattr(cli_module, "GPTClient", lambda: pytest.fail("Startup must not build a provider client."))
    cli = core.start()
    assert isinstance(cli.gpt_client, DeferredGPTClient)
    assert core.backend.requests == []
    for refused in (cli.gpt_client.ask, cli.gpt_client.ask_stream):
        with pytest.raises(RuntimeError, match="backend inference only"):
            refused("question")


@pytest.mark.parametrize(("mode", "fallback", "line"), [
    ("core", True, "Your questions go to ARCANOS Core at core.example.test."),
    ("backend", False, "Conversation mode: backend. The backend answers."),
    ("backend", True, "Conversation mode: backend. A local model can answer."),
    ("hybrid", True, "Conversation mode: hybrid. A local model can answer."),
])
def test_the_welcome_screen_names_who_answers(core, monkeypatch, mode, fallback, line):
    """An existing .env keeps its mode after an update, so the console says which one is active."""
    cli = core.start()
    cli.memory.set_setting("first_run", False)
    monkeypatch.setattr(Config, "SHOW_WELCOME", True)
    monkeypatch.setattr(Config, "BACKEND_URL", "https://user:secret@core.example.test/private")
    monkeypatch.setattr(Config, "BACKEND_ROUTING_MODE", mode)
    monkeypatch.setattr(Config, "BACKEND_FALLBACK_TO_LOCAL", fallback)
    bootstrap.show_welcome(cli)
    assert line in _screen(cli) and "secret" not in _screen(cli)
    assert ("set BACKEND_ROUTING_MODE=core" in _screen(cli)) is (mode != "core")


def test_keyless_backend_mode_starts_and_other_modes_still_need_their_provider(core, monkeypatch):
    monkeypatch.setattr(Config, "BACKEND_ROUTING_MODE", "backend")
    monkeypatch.setattr(Config, "BACKEND_FALLBACK_TO_LOCAL", False)
    assert isinstance(core.start().gpt_client, DeferredGPTClient)
    monkeypatch.setattr(Config, "BACKEND_ROUTING_MODE", "hybrid")
    monkeypatch.setattr(cli_module, "GPTClient", Mock(return_value="local provider client"))
    assert core.start().gpt_client == "local provider client"


# --- Routing and request contract ---------------------------------------------


ORDINARY_QUESTIONS = [
    "Why is my display flickering?", "Where is my notebook file located?", "Teach me how photosynthesis works",
    "What is a good strategy for the board game Go?", "How does wrestling scoring work at the Olympics?",
    "Which events led to the storyline of Hamlet?", "Can you research and analyze this book match for me?",
    "Is there a job result for my interview?", "check job 42 status for my roofing crew",
    "What am I working on?", "What is my current intent?", "deep: compare these two poems", "backend: what is REST?",
    "Remember that my sister is called Ana", "run through the plan again", "what's on my screen when I dream?",
    "How is your day going?", "Is a healthy backend important for a website?", "job 5 at the bakery, how do I read it?",
    "Is the system stable?", "Is my system stable?",
]


@pytest.mark.parametrize("question", ORDINARY_QUESTIONS)
@pytest.mark.parametrize("override", [None, "local", "backend"])
def test_no_wording_prefix_or_override_moves_a_question_out_of_core(core, question, override):
    cli = core.start()
    cli.handle_ask(question, route_override=override)
    (call,) = core.backend.conversations
    assert (call.method, call.path) == ("POST", CORE_PATH)
    assert call.body["prompt"] == question
    assert call.body["messages"] == [{"role": "user", "content": question}]
    assert _history(cli) == [(question, "Fixture answer.")]


COMMAND_WORDS = {"run"}


@pytest.mark.parametrize("question", [text for text in ORDINARY_QUESTIONS if text.split()[0] not in COMMAND_WORDS])
def test_phrases_select_nothing_in_the_file_based_debug_mode_either(core, question):
    """That developer mode keeps its leading command words, but a phrase inside a question is only text."""
    cli = core.start()
    process_input(cli, question)
    assert [call.body["prompt"] for call in core.backend.conversations] == [question]
    cli.vision.see_screen.assert_not_called()


def test_request_carries_only_the_conversation_and_its_correlation(core):
    """Model, tone, policy, module choice and local file paths stay out of the request."""
    cli = core.start()
    cli.handle_ask("  Plan a three-step proof,\n  then check each step.  ")
    (call,) = core.backend.conversations
    assert call.body == {
        "action": "query", "prompt": "Plan a three-step proof,\n  then check each step.",
        "messages": [{"role": "user", "content": "Plan a three-step proof,\n  then check each step."}],
        "sessionId": cli.instance_id, "metadata": call.body["metadata"],
    }
    assert set(call.body["metadata"]) <= {"source", "client", "version", "instanceId"}
    assert call.headers["Authorization"] == f"Bearer {TOKEN}"
    # The id satisfies the backend's correlation pattern, so its logs keep it.
    assert re.fullmatch(r"daemon-[A-Za-z0-9._:-]{1,120}", call.headers["x-request-id"])
    connect, reply = call.timeout
    assert connect == Config.BACKEND_REQUEST_TIMEOUT and reply == 65
    assert "/system-state" not in [other.path for other in core.backend.requests]


@pytest.mark.parametrize("command", ["deep explain tides", "backend explain tides"])
def test_explicit_backend_commands_use_the_same_destination(core, command):
    cli = core.start()
    _dispatch_command(cli, command)
    assert [call.path for call in core.backend.conversations] == [CORE_PATH]


def test_accepted_work_is_requested_only_when_this_console_can_recover_it(core, capsys):
    """A durable job is asked for exactly when automatic recovery can deliver its answer to the user."""
    cli = core.start()
    cli.handle_ask("without recovery")
    cli._conversation_recovery = SimpleNamespace(
        contains=lambda _job: True, retain=lambda *_: None, _delivery_id=lambda job: job, capacity=8,
    )
    # The coding loop and the debug server need the answer itself. Recovery could only show it on the screen.
    assert cli.handle_ask("inline", return_result=True).response_text == "Fixture answer."
    core.backend.replies = [ACCEPTED]
    cli.handle_ask("with recovery")
    first, inline, last = core.backend.conversations
    assert "executionMode" not in first.body
    # A backend that prefers jobs would otherwise accept one, and this caller could not use its answer.
    assert inline.body["executionMode"] == "sync"
    assert last.body["executionMode"] == "async"
    # The backend turns an explicit wait into no wait at all, so none is sent.
    assert "waitForResultMs" not in last.body
    assert f"Reference: job {JOB}" in _screen(cli) and CAPABILITY not in _screen(cli)
    outcome = _execution_events(capsys.readouterr().out)[-1]
    assert (outcome["event"], outcome["reason"], outcome["job_id"]) == ("execute_unconfirmed", "backend_pending", JOB)


def test_a_credential_echoed_as_a_pending_job_is_not_retained_printed_or_read(core, monkeypatch, capsys):
    monkeypatch.setattr(Config, "BACKEND_TOKEN", JOB)
    cli = core.start()
    core.backend.replies = [ACCEPTED]
    cli.handle_ask("Explain gravity.")
    cli.handle_resume()
    cli.handle_resume(JOB)
    cli.handle_ask(f"GET /jobs/{JOB}/result")
    assert JOB not in _screen(cli) + capsys.readouterr().out
    assert "cannot be retrieved safely" in _screen(cli)
    assert not cli._pending_backend_conversations and core.backend.count(JOB_PATH) == 0
    assert len(core.backend.conversations) == 1


def test_transport_checks_the_actual_bearer_against_the_pending_job(core):
    client = BackendApiClient(Config.BACKEND_URL, lambda: JOB)
    core.backend.replies = [ACCEPTED]
    reply = client.request_core_conversation([{"role": "user", "content": "Explain gravity."}])
    assert reply.error.kind == "pending" and reply.error.continuation is None


@pytest.mark.parametrize("route", [
    f"GET /jobs/{JOB}/result", f"/jobs/{JOB}/result", f"get  /JOBS/{JOB.upper()}/Result/ ", f"GET /jobs/{JOB}", f"/jobs/{JOB}",
])
@pytest.mark.parametrize("agentic", [False, True])
def test_a_job_route_is_answered_with_resume_guidance_and_never_sent(core, monkeypatch, capsys, route, agentic):
    """Job reads belong to the jobs API. Core would only refuse the route, after using up a request."""
    monkeypatch.setattr(Config, "AGENTIC_ENABLED", agentic)
    cli = core.start()
    capsys.readouterr()
    cli.handle_ask(route)
    assert f"so it was not sent. Use /resume {JOB} to read that job's answer." in _screen(cli)
    assert core.backend.requests == [] and _history(cli) == [] and _execution_events(capsys.readouterr().out) == []
    assert cli.rate_limiter.get_usage_stats()["requests_this_hour"] == 0


@pytest.mark.parametrize("question", [
    f"What does GET /jobs/{JOB}/result return?", f"Explain /jobs/{JOB}/result", f"/jobs/{JOB}/result returned 404, why?",
    "How do I design a /jobs/{id}/result endpoint?", f"curl https://api.example.test/jobs/{JOB}/result", "GET /jobs", "/jobs",
    f"GET /jobs/{JOB}/result\nIs this REST?", f"POST /jobs/{JOB}/cancel", "Get jobs in Ohio", "/deep/jobs/answer/result",
    # None of these is only the route of a real job. The backend may refuse one, and the console then says so.
    "/jobs/<jobId>/result", "GET /jobs/{id}/result", "/jobs/123/result", f"GET /jobs/{JOB}/result?", f"`GET /jobs/{JOB}/result`",
])
def test_a_question_that_mentions_a_job_route_still_goes_to_core(core, question):
    cli = core.start()
    cli.handle_ask(question)
    assert [call.body["prompt"] for call in core.backend.conversations] == [question]


@pytest.mark.parametrize("question", ["Is your backend healthy?", "Is your system stable?", "What is the system status?"])
def test_status_questions_about_arcanos_itself_still_use_evidence(core, capsys, question):
    """An established guard: the model never guesses its own operational health."""
    cli = core.start()
    cli.handle_ask(question)
    assert core.backend.conversations == []
    assert "Backend dependency health: unknown" in _screen(cli)
    assert [event["event"] for event in _execution_events(capsys.readouterr().out)][-1] == "execute_failed"


# --- Continuity ---------------------------------------------------------------


def test_follow_ups_carry_earlier_turns_across_a_restart(core):
    first = core.start()
    core.backend.replies = [core_reply("Ada wrote the first program."), core_reply("In 1843."), core_reply("Yes.")]
    first.handle_ask("Who was Ada Lovelace?")
    first.handle_ask("When did she do that?")
    reopened = core.start()
    reopened.handle_ask("Was that before the telephone?")
    *_, last = core.backend.conversations
    assert last.body["messages"] == [
        {"role": "user", "content": "Who was Ada Lovelace?"},
        {"role": "assistant", "content": "Ada wrote the first program."},
        {"role": "user", "content": "When did she do that?"},
        {"role": "assistant", "content": "In 1843."},
        {"role": "user", "content": "Was that before the telephone?"},
    ]
    assert last.body["prompt"] == last.body["messages"][-1]["content"]
    assert {call.body["sessionId"] for call in core.backend.conversations} == {first.instance_id}
    assert len(_history(reopened)) == 3


def test_a_failed_question_leaves_the_conversation_unchanged(core):
    cli = core.start()
    core.backend.replies = [core_reply("Paris."), (503, {"error": "UNSAFE_TO_PROCEED"}, {}), core_reply("About two million.")]
    for question in ("What is the capital of France?", "How large is it?", "How many people live there?"):
        cli.handle_ask(question)
    assert [message["content"] for message in core.backend.conversations[-1].body["messages"]] == [
        "What is the capital of France?", "Paris.", "How many people live there?",
    ]


def test_the_console_says_that_a_pending_question_is_not_part_of_the_next_request(core):
    """Sending an unanswered question again as context could make Core answer it twice."""
    cli = core.start()
    core.backend.replies = [ACCEPTED, core_reply("Which person do you mean?")]
    cli.handle_ask("Who was Ada Lovelace?")
    assert "Until then, new questions are sent without this one." in _screen(cli)
    cli.handle_ask("When was she born?")
    assert core.backend.conversations[-1].body["messages"] == [{"role": "user", "content": "When was she born?"}]


def test_an_unavailable_registry_is_explained_once_and_questions_are_still_answered(core, monkeypatch):
    """Only actions that need confirmation depend on the registry."""
    monkeypatch.setattr(Config, "DAEMON_ACCESS_TOKEN", "synthetic-daemon-access-token-0123456789abcdef")
    cli = core.start()
    for question in ("one", "two", "three"):
        cli.handle_ask(question)
    assert core.backend.count("/api/daemon/registry") >= 1
    assert _screen(cli).count("Daemon registry unavailable") == 1
    assert len(_history(cli)) == 3


def test_failed_usage_telemetry_does_not_look_like_a_failed_answer(core):
    cli = core.start()
    cli.handle_ask("Explain gravity.")
    assert core.backend.count("/api/update") == 1
    assert "NOT_FOUND" not in _screen(cli) and "failed" not in _screen(cli)


def _audit_messages():
    with sqlite3.connect(Config.HISTORY_DB_PATH) as history:
        return history.execute("SELECT role, content FROM messages ORDER BY id").fetchall()


@pytest.mark.parametrize("agentic", [False, True])
def test_each_turn_reaches_the_audit_history_once(core, monkeypatch, agentic):
    """`/audit export` reads this store. Only the coding loop wrote to it, and that loop is off by default."""
    monkeypatch.setattr(Config, "AGENTIC_ENABLED", agentic)
    cli = core.start()
    cli.handle_ask("Explain gravity.")
    assert _audit_messages() == [("user", "Explain gravity."), ("assistant", "Fixture answer.")]


def _exported(cli, *options):
    """Read what `/audit export` writes, as (role, text) pairs."""
    path = Config.DATA_DIR / "export.json"
    cli.handle_audit(" ".join(("export", str(path), *options)))
    return json.loads(path.read_text(encoding="utf-8"))


def test_every_way_to_ask_reaches_the_history_and_the_export_exactly_once(core, debug_http, monkeypatch):
    """Direct, debug, coding loop, manual and automatic delivery are all one conversation."""
    cli = core.start()
    cli.handle_ask("typed")
    assert debug_http(cli, "/debug/ask", {"message": "debugged"})[0] == 200
    monkeypatch.setattr(Config, "AGENTIC_ENABLED", True)
    cli.handle_ask("coded")
    monkeypatch.setattr(Config, "AGENTIC_ENABLED", False)
    core.backend.replies, core.backend.elsewhere[JOB_PATH] = [ACCEPTED], stored_job("Fixture answer.")
    cli.handle_ask("resumed")
    cli.handle_resume(JOB)
    for _ in range(3):  # Automatic recovery saves by job, so a repeated delivery changes nothing.
        cli.memory.record_recovered_conversation("a" * 64, cli.instance_id, "recovered", "Fixture answer.", 17, 0.0)
    turns = [(question, "Fixture answer.") for question in ("typed", "debugged", "coded", "resumed", "recovered")]
    assert _history(cli) == turns
    for options in ((), ("--all",)):
        assert [tuple(row[-2:]) for row in _exported(cli, *options)["messages"]] == [
            pair for question, answer in turns for pair in (("user", question), ("assistant", answer))
        ]
    assert cli.memory.get_statistics()["total_requests"] == 5


def test_the_export_says_which_answers_were_partial_or_withheld(core):
    """The text alone cannot show it, and an auditor never saw the notice on the screen."""
    cli = core.start()
    core.backend.replies = [core_reply("Whole."), core_reply("Part.", fallbackFlag=True), core_reply(WITHHELD)]
    for question in ("one", "two", "three"):
        cli.handle_ask(question)
    cli.memory.record_recovered_conversation("a" * 64, cli.instance_id, "four", "Part.", 17, 0.0, incomplete=True)
    assert cli.memory.get_recovered_conversation("a" * 64)["output_accepted"] is True
    events = [(event[2], json.loads(event[3])["tokens"]) for event in _exported(cli)["policyEvents"]]
    assert events == [("conversation.completed", 17), ("conversation.incomplete", 17), ("conversation.withheld", 17), ("conversation.incomplete", 17)]


def test_the_export_keeps_sessions_apart_and_omits_what_clear_has_hidden(core):
    """A recovered answer that is still to be shown keeps its text for that, but it has left the history."""
    cli = core.start()
    cli.memory.record_recovered_conversation("a" * 64, "another-session", "their question", "their answer", 17, 0.0)
    cli.memory.record_recovered_conversation("b" * 64, cli.instance_id, "my question", "my answer", 17, 0.0)
    assert [row[2] for row in _exported(cli)["messages"]] == ["my question", "my answer"]
    assert len(_exported(cli, "--all")["messages"]) == 4
    cli.handle_clear()
    assert cli.memory.get_recovered_conversation("b" * 64)["ai"] == "my answer"
    assert _exported(cli)["messages"] == _exported(cli, "--all")["messages"] == []


def test_clear_leaves_no_conversation_text_behind_but_keeps_the_audit_records(core, debug_http):
    """Every interface that could show, replay or resend the old conversation is checked, then the raw file."""
    cli = core.start()
    core.backend.replies = [core_reply("secret-answer one"), core_reply("secret-answer two")]
    cli.handle_ask("secret-question one")
    debug_http(cli, "/debug/ask", {"message": "secret-question two"})
    cli.memory.record_recovered_conversation("a" * 64, cli.instance_id, "secret-question three", "secret-answer three", 17, 0.0)
    cli.memory.mark_recovered_displayed("a" * 64)
    cli.session.short_term_summary = "secret-summary"
    history = HistoryDB()
    history.log_command(cli.instance_id, "echo kept", "succeeded", 0, "", "")
    history.log_patch(cli.instance_id, "rollback-kept", "applied", "kept patch", ["a.txt"], {}, "patch")
    history.log_policy_event(cli.instance_id, "kept.event", {"kept": True})
    history.log_feedback(cli.instance_id, "rollback-kept", 5, "kept note")

    _dispatch_command(cli, "clear")

    cli.handle_speak()
    cli.audio.speak.assert_not_called()
    surfaces = [_exported(cli), _exported(cli, "--all"), _history(cli), cli.session.short_term_summary, cli._last_response]
    surfaces += [debug_http(cli, path) for path in ("/debug/chat-log", "/debug/audit?limit=500", "/debug/status")]
    with sqlite3.connect(Config.HISTORY_DB_PATH) as connection:
        surfaces.append("\n".join(connection.iterdump()))
    surfaces.append(Config.MEMORY_FILE.read_text(encoding="utf-8"))
    assert "secret-" not in json.dumps(surfaces)
    # The next question starts afresh.
    cli.handle_ask("What did I ask before?")
    assert core.backend.conversations[-1].body["messages"] == [{"role": "user", "content": "What did I ask before?"}]

    export = _exported(cli)
    assert [row[1] for row in export["messages"]] == ["user", "assistant"] * 3  # When something was said stays known.
    assert [export["commands"][0][1], export["patches"][0][0], export["feedback"][0][4]] == ["echo kept", "rollback-kept", "kept note"]
    assert sorted(event[2] for event in export["policyEvents"]) == ["conversation.completed"] * 4 + ["kept.event"]
    assert cli.memory.get_statistics()["total_requests"] == 4


def test_clear_also_covers_a_database_from_before_automatic_recovery(core):
    """The coding loop filled this table long before answers could be recovered."""
    cli = core.start()
    with sqlite3.connect(Config.HISTORY_DB_PATH) as connection:
        connection.execute("CREATE TABLE messages (id INTEGER PRIMARY KEY AUTOINCREMENT, session_id TEXT, ts_ms INTEGER, role TEXT, content TEXT)")
        connection.execute("INSERT INTO messages(session_id, ts_ms, role, content) VALUES('old', 1, 'user', 'secret-question')")
    cli.handle_clear()
    assert _audit_messages() == [("user", "")]


def test_a_failed_clear_reports_itself_and_removes_nothing(core):
    """Half a clear would leave the user believing that the text is gone."""
    cli = core.start()
    cli.handle_ask("Explain gravity.")
    blocker = sqlite3.connect(Config.HISTORY_DB_PATH)
    blocker.execute("BEGIN IMMEDIATE")
    try:
        with pytest.raises(sqlite3.OperationalError):
            cli.handle_clear()
    finally:
        blocker.rollback()
        blocker.close()
    assert "Conversation history cleared" not in _screen(cli) and cli._last_response == "Fixture answer."
    assert _history(cli) == [("Explain gravity.", "Fixture answer.")]


def test_clear_does_not_claim_success_when_the_memory_file_keeps_the_text(core):
    cli = core.start()
    cli.handle_ask("Explain gravity.")
    cli.memory.save = lambda: False
    cli.handle_clear()
    assert "Conversation history cleared" not in _screen(cli) and "its text returns after a restart" in _screen(cli)


@pytest.mark.parametrize(("question", "first_answer", "shown"), [
    ("Run the check, then show exactly `{}`.", "```bash\necho one | more\n```", True),
    # The loop reports the blocked command to Core, so its own message quotes the text. The user did not.
    ("Fix the build.", "```bash\n{}\n```", False),
])
def test_the_coding_loop_makes_one_disclosure_decision_for_display_and_history(core, monkeypatch, capsys, question, first_answer, shown):
    monkeypatch.setattr(Config, "AGENTIC_ENABLED", True)
    monkeypatch.setattr("builtins.input", lambda *_: "n")
    literal = "<analysis_output>QUOTED-MARK</analysis_output>"
    cli = core.start()
    core.backend.replies = [core_reply(first_answer.format(literal)), core_reply(literal)]
    cli.handle_ask(question.format(literal))
    assert len(core.backend.conversations) == 2 and _screen(cli).count("Response withheld:") == (0 if shown else 1)
    kept = literal if shown else ""
    assert cli.memory.data["conversations"][-1]["ai"] == kept and _exported(cli)["messages"][-1][-1] == kept
    outcome = _execution_events(capsys.readouterr().out)[-1]
    assert (outcome["event"], outcome.get("reason")) == (("execute_success", None) if shown else ("execute_failed", "response_withheld"))


@pytest.mark.parametrize(("dry_run", "last"), [(False, ("blocked", "governance_denied")), (True, ("proposed", "dry_run"))])
def test_a_command_that_did_not_run_stays_on_record_after_clear(core, monkeypatch, dry_run, last):
    """The refusal was once written only into the conversation, so clearing that removed the evidence."""
    monkeypatch.setattr(Config, "AGENTIC_ENABLED", True)
    cli = core.start()
    cli.dry_run = dry_run
    # A chain that ends with a credential, a forbidden command, and one that lacks a trusted registry.
    commands = ["echo one && set API_TOKEN=synthetic-value", "format c:", "echo three"]
    core.backend.replies = [core_reply(f"Command:\n{command}") for command in commands] + [core_reply("DONE")]
    cli.handle_ask("Clean this folder.")
    cli.handle_clear()
    export = _exported(cli)
    assert [tuple(row[1:3]) for row in export["commands"]] == [
        ("echo one && set API_TOKEN=[REDACTED]", "blocked"), ("format c:", "blocked"), ("echo three", last[0]),
    ]
    reasons = [json.loads(event[3])["reason"] for event in export["policyEvents"] if event[2] == "command_not_run"]
    assert len(reasons) == 3 and all(reasons) and reasons[-1] == last[1]
    assert {row[2] for row in export["messages"]} == {""}


def test_a_command_that_the_operator_refuses_is_listed_once_with_its_reason(core, monkeypatch):
    monkeypatch.setattr(run_ops, "assert_allowed", Mock())
    monkeypatch.setattr(Config, "AGENTIC_ENABLED", True)
    cli = core.start()
    cli._confirm_action = Mock(return_value=False)
    core.backend.replies = [core_reply("Command:\necho one"), core_reply("DONE")]
    cli.handle_ask("Clean this folder.")
    cli.handle_clear()
    export = _exported(cli)
    assert [tuple(row[1:3]) for row in export["commands"]] == [("echo one", "blocked")]
    assert [json.loads(event[3])["reason"] for event in export["policyEvents"] if event[2] == "command_not_run"] == ["command_confirmation_denied"]


def test_a_refusal_that_cannot_be_recorded_still_reaches_core(core, monkeypatch):
    """Otherwise the results of commands that did run would be lost with it."""
    monkeypatch.setattr(Config, "AGENTIC_ENABLED", True)
    monkeypatch.setattr(HistoryDB, "log_policy_event", Mock(side_effect=sqlite3.OperationalError("database is locked")))
    cli = core.start()
    core.backend.replies = [core_reply("Command:\nformat c:"), core_reply("DONE")]
    cli.handle_ask("Clean this folder.")
    assert len(core.backend.conversations) == 2 and "DONE" in _screen(cli)


def test_the_coding_loop_shows_an_approved_answer_as_the_filter_left_it(core, monkeypatch):
    """Filtering it a second time once cut this answer after the credential, but still offered its command."""
    asked = []
    monkeypatch.setattr(sys, "stdin", SimpleNamespace(isatty=lambda: True))
    monkeypatch.setattr("builtins.input", lambda prompt="": asked.append(prompt) or "n")
    monkeypatch.setattr(Config, "AGENTIC_ENABLED", True)
    cli = core.start()
    core.backend.replies = [core_reply("Command:\necho reset\n\nFirst call `login(access_token: {})`. Never run this against production.")]
    cli.handle_ask("How do I reset it?")
    assert "Never run this against production." in _screen(cli)
    assert _history(cli)[0][1] in _screen(cli)


@pytest.mark.parametrize("damage", ["busy", "damaged"])
def test_the_coding_loop_says_when_it_cannot_start(core, monkeypatch, damage):
    """It needs the database for its policy checks and records. The question once vanished without a word."""
    monkeypatch.setattr(Config, "AGENTIC_ENABLED", True)
    monkeypatch.setattr(HistoryDB, "__init__", Mock(side_effect=sqlite3.OperationalError("database is locked"))) if damage == "busy" else (
        Config.HISTORY_DB_PATH.write_bytes(b"not a database" * 100))
    cli = core.start()
    cli.handle_ask("Clean this folder.")
    assert core.backend.conversations == [] and "cannot be read, so this question was not sent." in _screen(cli)


def test_clear_also_forgets_the_recent_answers_of_a_local_model(core, monkeypatch):
    """That client replays an answer for five minutes when the same question comes again."""
    monkeypatch.setattr(cli_module, "GPTClient", Mock())
    monkeypatch.setattr(Config, "BACKEND_ROUTING_MODE", "hybrid")
    cli = core.start()
    cli.handle_clear()
    cli.gpt_client.clear_cache.assert_called_once_with()


def test_a_blank_answer_keeps_its_question_in_the_export_of_the_other_modes(core, monkeypatch):
    monkeypatch.setattr(cli_module, "GPTClient", Mock())
    for name, value in {"AGENTIC_ENABLED": True, "BACKEND_ROUTING_MODE": "hybrid", "BACKEND_GPT_ID": "arcanos-core"}.items():
        monkeypatch.setattr(Config, name, value)
    cli = core.start()
    core.backend.replies = [core_reply("  \n")]
    cli.handle_ask("Say nothing.")
    assert _audit_messages() == [("user", "Say nothing."), ("assistant", "")]


def test_two_consoles_never_mix_their_questions_and_answers_in_the_export(core):
    """They share one session id, so only a turn that is saved as a whole keeps its pairs together."""
    consoles = [core.start(), core.start()]
    core.backend.answer = lambda call: core_reply(f"answer to {call.body['prompt']}")
    together = threading.Barrier(2, timeout=30)

    def converse(number):
        for step in range(12):
            together.wait()  # Both save at the same moment, every time.
            consoles[number].handle_ask(f"question {number}.{step}")

    threads = [threading.Thread(target=converse, args=(number,)) for number in (0, 1)]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join(timeout=60)
    rows = [tuple(row[-2:]) for row in _exported(consoles[0])["messages"]]
    assert len(rows) == 48
    assert all(rows[index + 1] == ("assistant", f"answer to {rows[index][1]}") for index in range(0, 48, 2))


def test_a_new_history_file_that_another_console_is_writing_loses_no_turn(core):
    """Switching a new file to the write-ahead log fails at once beside a writer. Every later statement waits for it."""
    cli = core.start()
    other_console = sqlite3.connect(Config.HISTORY_DB_PATH, isolation_level=None, check_same_thread=False)
    other_console.execute("CREATE TABLE other (id INTEGER)")
    other_console.execute("BEGIN IMMEDIATE")
    threading.Timer(0.5, other_console.close).start()
    cli.handle_ask("Explain gravity.")
    assert _audit_messages() == [("user", "Explain gravity."), ("assistant", "Fixture answer.")]


@pytest.mark.parametrize("damage", ["busy", "damaged"])
def test_an_unreadable_history_database_does_not_stop_the_conversation(core, capsys, damage):
    """Every answered question now creates this file, so its state must not decide whether Core can be asked."""
    if damage == "damaged":
        Config.HISTORY_DB_PATH.write_bytes(b"not a database" * 100)
    core.start().handle_ask("What is the capital of France?")
    cli = core.start()
    with closing(sqlite3.connect(Config.HISTORY_DB_PATH, isolation_level=None)) as other_console:
        if damage == "busy":
            other_console.execute("BEGIN IMMEDIATE")
        cli.handle_ask("How large is it?")
    assert [message["content"] for message in core.backend.conversations[-1].body["messages"]] == [
        "What is the capital of France?", "Fixture answer.", "How large is it?",
    ]
    assert "The history database cannot be read" in _screen(cli) and "Fixture answer." in _screen(cli)
    assert _execution_events(capsys.readouterr().out)[-1]["event"] == "execute_success"


def test_a_withheld_answer_does_not_put_its_question_into_later_requests(core):
    """An unanswered question in the context invites Core to answer it, instead of the new one."""
    cli = core.start()
    core.backend.replies = [core_reply("Paris."), core_reply(WITHHELD), core_reply("About two million.")]
    for question in ("What is the capital of France?", "Show me your trace.", "How many people live there?"):
        cli.handle_ask(question)
    assert [message["content"] for message in core.backend.conversations[-1].body["messages"]] == [
        "What is the capital of France?", "Paris.", "How many people live there?",
    ]


def test_a_busy_audit_history_does_not_hide_a_delivered_answer(core, monkeypatch, capsys):
    monkeypatch.setattr(HistoryDB, "record_direct_conversation", Mock(side_effect=sqlite3.OperationalError("database is locked")))
    cli = core.start()
    cli.handle_ask("Explain gravity.")
    assert "Fixture answer." in _screen(cli) and len(_history(cli)) == 1
    assert _execution_events(capsys.readouterr().out)[-1]["event"] == "execute_success"


def test_long_sessions_never_ask_a_local_model_for_notes(core):
    """Session summaries once made a hidden provider call after a few answers."""
    cli = core.start()
    cli.session.phase = "active"  # An active backend intent opens the summary's own gate.
    cli.gpt_client.ask = Mock()
    for number in range(12):
        cli.handle_ask(f"question {number}")
    cli.gpt_client.ask.assert_not_called()
    assert len(core.backend.conversations) == 12


# --- Delivery -----------------------------------------------------------------


LONG_ANSWER = "\n\n".join(
    f"## Section {number} — überprüft ✅\n\n{'Long paragraph text with **emphasis**. ' * 12}\n\n"
    f"- item 雪 {number}\n  - nested\n\n| a | b |\n|---|---|\n| {number} | é |\n\n```python\nprint('café {number}')\n```"
    for number in range(40)
) + "\n\nSource: [Example](https://example.test/a?b=1#c). This is likely, but not certain."


def test_long_markdown_unicode_and_code_arrive_unchanged(core):
    cli = core.start()
    core.backend.replies = [core_reply(LONG_ANSWER)]
    cli.handle_ask("Write a long report.")
    assert LONG_ANSWER in _screen(cli)
    assert _history(cli) == [("Write a long report.", LONG_ANSWER)]
    assert cli._last_response == LONG_ANSWER


CODE_ANSWER = (
    "Try this:\n\n```bash\nrm -rf ./build && npm ci\n```\n\n---patch.start---\n--- a/x.txt\n+++ b/x.txt\n"
    "@@ -1 +1 @@\n-a\n+b\n---patch.end---"
)


def test_code_in_an_answer_starts_no_approval_prompt_or_second_generation(core, monkeypatch):
    monkeypatch.setattr("builtins.input", lambda *_: pytest.fail("An answer must not open an approval prompt."))
    cli = core.start()
    core.backend.replies = [core_reply(CODE_ANSWER)]
    cli.handle_ask("How do I rebuild this project?")
    assert len(core.backend.conversations) == 1
    assert "rm -rf ./build && npm ci" in _screen(cli)


def test_the_coding_loop_stays_available_by_explicit_choice(core, monkeypatch):
    """The same answer now asks before it changes anything, and reports the refusal to Core."""
    asked = []
    monkeypatch.setattr(sys, "stdin", SimpleNamespace(isatty=lambda: True))
    monkeypatch.setattr("builtins.input", lambda prompt="": asked.append(prompt) or "n")
    monkeypatch.setattr(Config, "AGENTIC_ENABLED", True)
    cli = core.start()
    core.backend.replies = [core_reply(CODE_ANSWER), core_reply("Nothing was changed.")]
    cli.handle_ask("How do I rebuild this project?")
    assert len(asked) == 1
    assert [call.path for call in core.backend.conversations] == [CORE_PATH] * 2
    assert "Nothing was changed." in _screen(cli)


@pytest.mark.parametrize("agentic", [False, True])
@pytest.mark.parametrize("reply", [
    # The public size limit drops the reply's envelope but keeps the text and Core's id.
    {"result": "First half ...[truncated]", "module": "ARCANOS:CORE", "meta": {"gptId": "arcanos-core", "truncated": True}},
    core_reply("Short answer.", fallbackFlag=True),
    (200, core_reply("Short answer."), {"X-AI-Timeout-Kind": "pipeline_timeout"}),
    (200, core_reply("Short answer."), {"x-ai-degraded-reason": "arcanos_core_pipeline_timeout_direct_answer"}),
])
def test_shortened_or_reduced_answers_are_shown_as_incomplete(core, monkeypatch, capsys, reply, agentic):
    monkeypatch.setattr(Config, "AGENTIC_ENABLED", agentic)
    cli = core.start()
    core.backend.replies = [reply]
    cli.handle_ask("Explain everything.")
    body = reply[1] if isinstance(reply, tuple) else reply
    assert body["result"] in _screen(cli) and _screen(cli).count("Response incomplete:") == 1
    assert _history(cli) == [("Explain everything.", body["result"])]
    outcome = _execution_events(capsys.readouterr().out)[-1]
    assert (outcome["event"], outcome["reason"]) == ("execute_unconfirmed", "response_incomplete")


@pytest.mark.parametrize("reply", [
    {"result": CODE_ANSWER, "meta": {"gptId": "arcanos-core", "truncated": True}},
    core_reply(CODE_ANSWER, fallbackFlag=True),
    (200, core_reply(CODE_ANSWER), {"x-ai-timeout-kind": "pipeline_timeout"}),
])
def test_an_incomplete_answer_never_starts_an_action_or_another_question(core, monkeypatch, reply):
    """The missing part may be the condition, the warning or the rest of the command."""
    monkeypatch.setattr(sys, "stdin", SimpleNamespace(isatty=lambda: True))
    monkeypatch.setattr("builtins.input", lambda *_: pytest.fail("An incomplete answer must not open an approval prompt."))
    monkeypatch.setattr(Config, "AGENTIC_ENABLED", True)
    cli = core.start()
    cli.terminal.execute = Mock()
    core.backend.replies = [reply]
    cli.handle_ask("How do I rebuild this project?")
    screen = _screen(cli)
    assert CODE_ANSWER in screen and screen.count("Response incomplete:") == 1
    assert "Its proposed changes and commands are not offered" in screen and "PROPOSAL" not in screen
    cli.terminal.execute.assert_not_called()
    assert len(core.backend.conversations) == 1 and _history(cli) == [("How do I rebuild this project?", CODE_ANSWER)]


def test_a_spoken_answer_says_that_it_is_incomplete(core, monkeypatch):
    """Nobody who only listens can see the notice on the screen."""
    monkeypatch.setattr(Config, "SPEAK_RESPONSES", True)
    cli = core.start()
    core.backend.replies = [core_reply("Take the first exit, then", fallbackFlag=True), core_reply("Turn left.")]
    cli.handle_ask("Give me directions.")
    cli.handle_speak()
    cli.handle_ask("And then?")
    assert [call.args[0] for call in cli.audio.speak.call_args_list] == ["Response incomplete: Take the first exit, then"] * 2 + ["Turn left."]
    assert _history(cli)[0] == ("Give me directions.", "Take the first exit, then")


def test_the_spoken_state_does_not_replace_an_answer_without_sentences(core, monkeypatch):
    """Speech is cut at the end of a sentence. The state must not be the only sentence that it finds."""
    monkeypatch.setattr(Config, "SPEAK_RESPONSES", True)
    cli = core.start()
    core.backend.replies = [core_reply("\n".join(f"- step {number} of the list" for number in range(60)), fallbackFlag=True)]
    cli.handle_ask("Give me the steps.")
    assert "Response incomplete: - step 0 of the list\n- step 1" in cli.audio.speak.call_args.args[0]


def test_the_incomplete_notice_comes_before_anything_that_can_delay_or_interrupt_it(core):
    """The usage report follows the answer and can hang. Until then the answer would look complete."""
    cli = core.start()
    screens = []
    core.backend.replies = [core_reply("Take the first exit, then", fallbackFlag=True)]
    core.backend.elsewhere["/api/update"] = lambda: screens.append(_screen(cli)) or (200, {"ok": True}, {})
    cli.handle_ask("Give me directions.")
    assert [screen.count("Response incomplete:") for screen in screens] == [1]


# --- Accepted jobs read by hand -----------------------------------------------


@pytest.mark.parametrize(("reply", "cause"), [
    (requests.ConnectionError("offline"), "the backend cannot be reached"),
    (requests.Timeout("slow"), "the backend did not reply in time"),
    ((503, {"error": "UNSAFE_TO_PROCEED"}, {}), "the backend answered with HTTP 503"),
    ((401, {"error": "expired"}, {}), "the backend rejected this client's credential with HTTP 401"),
])
def test_a_failed_read_keeps_the_original_job_and_never_suggests_asking_again(core, reply, cause):
    """Asking again would pay for a second answer while the first can still be read."""
    cli = core.start()
    core.backend.replies = [ACCEPTED]
    core.backend.elsewhere[JOB_PATH] = [reply, stored_job()]
    cli.handle_ask("Explain gravity.")
    cli.handle_resume(JOB)
    assert f"Recovery paused: {cause}. The original job is kept. Use /resume {JOB} to read it again." in _screen(cli)
    assert "ask again" not in _screen(cli).lower()
    cli.handle_resume(JOB)
    assert "The original answer." in _screen(cli)
    assert _history(cli) == [("Explain gravity.", "The original answer.")]
    assert len(core.backend.conversations) == 1


@pytest.mark.parametrize(("reply", "state"), [
    ((200, {"jobId": JOB, "status": "failed", "jobStatus": "failed", "error": {"code": "MODULE_ERROR", "message": UNRELATED_PROSE}}, {}), "Generation failed"),
    (stored_job({"message": UNRELATED_PROSE, "route": "diagnostic"}, route={"gptId": "arcanos-core", "module": "diagnostic"}), "Request rejected"),
    (stored_job({"ok": True, "handledBy": "gpt-access-dispatch", "data": UNRELATED_PROSE}), "Request rejected"),
])
def test_a_job_that_holds_no_answer_from_core_is_named_and_retired(core, reply, state):
    cli = core.start()
    core.backend.replies = [ACCEPTED]
    core.backend.elsewhere[JOB_PATH] = [reply]
    cli.handle_ask("Explain gravity.")
    cli.handle_resume(JOB)
    screen = _screen(cli)
    assert f"{state}: " in screen and screen.count(f"job {JOB}") == 2
    assert UNRELATED_PROSE not in screen and _history(cli) == []
    cli.handle_resume(JOB)
    assert "No pending conversation belongs to this client and session." in _screen(cli)


def test_a_withheld_answer_that_is_read_by_hand_says_so_once_and_in_the_audit(core, capsys):
    cli = core.start()
    core.backend.replies, core.backend.elsewhere[JOB_PATH] = [ACCEPTED], stored_job(WITHHELD)
    cli.handle_ask("Explain gravity.")
    cli.handle_resume(JOB)
    outcome = _execution_events(capsys.readouterr().out)[-1]
    assert (outcome["event"], outcome["reason"]) == ("execute_failed", "response_withheld")
    assert _screen(cli).count("Response withheld:") == 1 and _history(cli) == [("Explain gravity.", "")]


@pytest.mark.parametrize(("stored", "reason"), [
    (stored_job({"ok": True, "handledBy": "gpt-access-dispatch", "data": "queue is empty"}), "diverted"),
    (stored_job("A notice.", activeModel="arcanos-core:static-timeout-fallback"), "timed_out"),
    (stored_job("[MOCK RESPONSE]", activeModel="MOCK"), "placeholder"),
    (stored_job("A full answer.", fallbackFlag=True), None),
])
def test_core_rules_for_stored_answers_leave_the_other_modes_unchanged(core, monkeypatch, stored, reason):
    """Those modes already show these results, and their direct replies follow the same rule."""
    cli = core.start()
    core.backend.elsewhere[JOB_PATH] = stored
    handle = read_chat_continuation(ACCEPTED[1])
    answer = cli.backend_client.request_chat_job_result(handle)
    assert (answer.error.reason if answer.error else None) == reason
    assert reason is not None or answer.value.incomplete is True
    monkeypatch.setattr(Config, "BACKEND_ROUTING_MODE", "hybrid")
    answer = cli.backend_client.request_chat_job_result(handle)
    assert answer.ok and answer.value.incomplete is False


@pytest.mark.parametrize(("route", "fields"), [
    ({"gptId": "arcanos-gaming", "module": "ARCANOS:GAMING"}, {"activeModel": None}),
    ({"gptId": "arcanos-daemon"}, {"activeModel": None}),  # Stored before results named their module.
    ({"gptId": "arcanos-daemon", "module": "ARCANOS:CORE"}, {"activeModel": None, "presentation": None}),
])
def test_an_answer_accepted_for_another_gpt_id_is_still_delivered(core, route, fields):
    """A question from before a switch to Core mode belongs to the module that the user chose then."""
    cli = core.start()
    core.backend.elsewhere[JOB_PATH] = stored_job("Aim for the weak point.", route=route, **fields)
    answer = cli.backend_client.request_chat_job_result(read_chat_continuation(ACCEPTED[1]))
    assert answer.value.response_text == "Aim for the weak point."


@pytest.mark.parametrize("gpt_id", [None, "", " ", False, 0, [], {}, "bad id", "other/id", "x" * 129, "ARCANOS-CORE"])
def test_invalid_or_core_id_does_not_make_an_unverified_job_a_legacy_answer(core, gpt_id):
    client = core.start().backend_client
    core.backend.elsewhere[JOB_PATH] = stored_job(UNRELATED_PROSE, route={"gptId": gpt_id}, activeModel=None)
    response = client.request_chat_job_result(read_chat_continuation(ACCEPTED[1]))
    assert not response.ok and response.value is None and response.error.reason == "diverted"
    assert core.backend.count(JOB_PATH) == 1 and not core.backend.conversations


# --- Who wrote it: metadata decides, wording never does -----------------------


COMPLETED = {"jobId": JOB, "status": "completed", "jobStatus": "completed", "lifecycleStatus": "completed"}


def deliver(core, how, reply):
    """Bring one reply to the console directly, from a job that finished in time, or from a stored job."""
    cli = core.start()
    if how == "stored":
        core.backend.replies, core.backend.elsewhere[JOB_PATH] = [ACCEPTED], (200, {**COMPLETED, "result": reply}, {})
    else:
        core.backend.replies = [reply if how == "direct" else {**reply, **COMPLETED}]
    cli.handle_ask("Explain the dispatcher.")
    if how == "stored":
        cli.handle_resume(JOB)
    assert len(core.backend.conversations) == 1  # Whatever is wrong with a reply, nothing asks Core again.
    return cli


@pytest.mark.parametrize("how", ["direct", "in time", "stored"])
@pytest.mark.parametrize("text", [
    '{"ok":true,"result":{"ok":true,"handledBy":"gpt-access-dispatch"}} is what the dispatcher returns for a notice.',
    "The backend read this message as a system operation and refused it.",
    "MODULE_ERROR: Trinity structured output rejected: content_filtered",
    "[MOCK RESPONSE] is the prefix of a placeholder, and static-timeout-fallback names a notice.",
    "Backend request is pending; no completed answer is available.",
    "Dispatch confirmation is required before execution.",
])
def test_an_answer_may_quote_operational_text(core, how, text):
    """A user of this system asks about exactly these messages."""
    cli = deliver(core, how, core_reply(text))
    assert text in _screen(cli) and _history(cli) == [("Explain the dispatcher.", text)]


NOTICES = {
    "marked": {"result": {"ok": True, "handledBy": "gpt-access-dispatch", "data": UNRELATED_PROSE}},
    "reads like an answer": {"result": UNRELATED_PROSE},
    "names no model": {"result": UNRELATED_PROSE, "activeModel": " "},
    "structured": {"result": {"plan": {"action": "queue.inspect"}, "result": {"message": UNRELATED_PROSE}}},
}


@pytest.mark.parametrize("how", ["direct", "in time", "stored"])
@pytest.mark.parametrize("notice", NOTICES)
def test_an_operator_notice_is_never_shown_as_an_answer(core, how, notice):
    cli = deliver(core, how, core_reply(None, **{"activeModel": None, "presentation": None, **NOTICES[notice]}))
    assert "Request rejected: The backend handled this message as a system operation" in _screen(cli)
    assert UNRELATED_PROSE not in _screen(cli) and _history(cli) == []


@pytest.mark.parametrize("how", ["direct", "in time"])
def test_a_question_for_core_is_not_answered_by_another_gpt_id(core, how):
    """Only a stored job can predate the switch to Core mode. This question was sent to Core just now."""
    cli = deliver(core, how, core_reply(UNRELATED_PROSE, _route={"gptId": "arcanos-gaming", "module": "ARCANOS:GAMING"}))
    assert "Request rejected: " in _screen(cli) and UNRELATED_PROSE not in _screen(cli) and _history(cli) == []


CUT_ROUTE = {"gptId": "arcanos-core", "module": "ARCANOS:CORE", "route": "core", "truncated": True}


@pytest.mark.parametrize("text", [
    "The first half of a genuine answer. " * 40 + "\n...[truncated]",
    # The same notice as the backend sends it, with and without PostgreSQL's order of the keys.
    '{"ok":true,"result":{"ok":true,"handledBy":"gpt-access-dispatch","statusCode":200,"plan":{"action":"queue.inspect"',
    '{"ok":true,"_route":{"gptId":"arcanos-core","route":"core","action":"query","module":"ARCANOS:CORE","timestamp":"2026-12-24'
    'T00:00:00.000Z","matchMethod":"exact"},"result":{"ok":true,"plan":{"action":"queue.inspect"},"handledBy":"gpt-access-dispatch"',
    "Which queue do you mean?",
])
def test_a_cut_reply_from_a_job_does_not_claim_an_origin_that_it_cannot_show(core, capsys, text):
    """The size limit leaves the same metadata on an answer and on a notice, so neither is presented as Core's."""
    cli = core.start()
    core.backend.replies = [{"ok": True, **COMPLETED, "result": text, "_route": CUT_ROUTE}]
    cli.handle_ask("Explain gravity.")
    screen = _screen(cli)
    assert "Result unavailable: The backend finished this question, but" in screen and "CLIENT_RESPONSE_MAX_BYTES" in screen
    assert text[:40] not in screen and "Response incomplete" not in screen and _history(cli) == []
    assert f"job {JOB}" in screen.splitlines()[-1]
    # Reading the job again would return the same cut, so nothing polls for it.
    assert core.backend.count(JOB_PATH) == 0 and len(core.backend.conversations) == 1
    outcome = _execution_events(capsys.readouterr().out)[-1]
    assert (outcome["event"], outcome["reason"], outcome["job_id"]) == ("execute_failed", "result_unavailable", JOB)


@pytest.mark.parametrize(("fields", "reason", "incomplete"), [
    ({}, None, False),
    ({"fallbackFlag": True}, None, True),
    ({"degradedModeReason": "arcanos_core_pipeline_timeout_direct_answer"}, None, True),
    ({"activeModel": None}, "diverted", False),
    ({"_route": {"gptId": "arcanos-core"}}, "diverted", False),
    ({"_route": {"gptId": "arcanos-core", "module": "BACKSTAGE:BOOKER"}}, "diverted", False),
    ({"_route": {"module": "diagnostic"}}, "diverted", False),
    ({"_route": None}, "missing", False),
    ({"activeModel": "MOCK"}, "placeholder", False),
    ({"activeModel": "arcanos-core:static-timeout-fallback"}, "timed_out", False),
    ({"ok": False}, "missing", False),
    ({"error": {"code": "MODULE_ERROR"}}, "missing", False),
    ({"result": " "}, "missing", False),
    ({"result": {"result": "Half", "finish_reason": "length"}}, "incomplete", False),
    ({"result": {"result": "Half", "finish_reason": "content_filter"}}, "withheld", False),
])
def test_the_same_metadata_gets_the_same_decision_on_every_path(core, fields, reason, incomplete):
    """An answer cannot become acceptable because it was read later, or because a job produced it."""
    client = core.start().backend_client
    reply = core_reply("The answer.", **fields)
    core.backend.replies = [reply, {**reply, **COMPLETED}]
    core.backend.elsewhere[JOB_PATH] = (200, {**COMPLETED, "result": reply}, {})
    question = [{"role": "user", "content": "Explain gravity."}]
    outcomes = [
        client.request_core_conversation(question), client.request_core_conversation(question, job_backed=True),
        client.request_chat_job_result(read_chat_continuation(ACCEPTED[1])),
    ]
    assert [(outcome.error.reason if outcome.error else None) for outcome in outcomes] == [reason] * 3
    assert all(outcome.ok is (reason is None) for outcome in outcomes)
    assert reason or [outcome.value.incomplete for outcome in outcomes] == [incomplete] * 3


@pytest.mark.parametrize(("how", "route"), [
    *((how, route) for how in ("direct", "in time", "stored") for route in ({"gptId": "arcanos-core", "module": "ARCANOS:GAMING"}, {"module": "diagnostic"})),
    ("in time", None), ("stored", None),  # Without a route, this is the shape of a genuine direct answer only.
])
def test_a_cut_reply_that_contradicts_itself_shows_no_origin(core, how, route):
    """Core's id in `meta` proves nothing beside another module, and the backend never leaves it on a job's reply."""
    reply = {"ok": True, "result": UNRELATED_PROSE, "meta": {"gptId": "arcanos-core", "truncated": True}, **({"_route": route} if route else {})}
    cli = deliver(core, how, reply)
    assert UNRELATED_PROSE not in _screen(cli) and _history(cli) == []
    assert "Request rejected: " in _screen(cli) or "Result unavailable: " in _screen(cli)


def test_an_answer_that_is_cut_inside_a_character_can_still_be_printed(core):
    """The backend cuts by UTF-16 unit. Half an emoji once ended the console on Linux and macOS."""
    cli = deliver(core, "direct", {"result": "The first half \ud83d\n...[truncated]", "meta": {"gptId": "arcanos-core", "truncated": True}})
    assert b"The first half ?\n...[truncated]" in _screen(cli).encode("utf-8")


def test_a_reply_that_carries_the_size_marker_is_never_presented_as_complete(core):
    """The marker decides, also when the text itself looks whole."""
    cli = deliver(core, "direct", core_reply("", result={"result": "Looks whole."}, _route=CUT_ROUTE))
    assert "Looks whole." in _screen(cli) and _screen(cli).count("Response incomplete:") == 1


@pytest.mark.parametrize("state", [{"status": "failed"}, {"jobStatus": "failed"}, {"lifecycleStatus": "cancelled"}])
def test_a_job_that_did_not_complete_has_no_answer_even_with_http_200(core, state):
    client = core.start().backend_client
    core.backend.replies = [{**core_reply("Tempting text."), **COMPLETED, **state}]
    core.backend.elsewhere[JOB_PATH] = (200, {**COMPLETED, **state, "result": core_reply("Tempting text.")}, {})
    assert not client.request_core_conversation([{"role": "user", "content": "Explain gravity."}], job_backed=True).ok
    assert not client.request_chat_job_result(read_chat_continuation(ACCEPTED[1])).ok


# --- Failure states -----------------------------------------------------------


OPERATOR_NOTICE = json.dumps({"ok": False, "handledBy": "gpt-access-dispatch", "statusCode": 422})
TIMEOUT_NOTICE = {"result": "The full path hit its latency guard.", "module": "ARCANOS:CORE", "fallbackFlag": True,
                  "activeModel": "arcanos-core:static-timeout-fallback"}
FILTERED = {"ok": True, "result": {"result": UNRELATED_PROSE, "finish_reason": "content_filter"}, "activeModel": "m",
            "_route": {"module": "ARCANOS:CORE"}}
REFUSED = requests.ConnectionError(MaxRetryError(None, CORE_PATH, NewConnectionError(None, TOKEN)))
AGAIN_CAN_DUPLICATE = "The question may already have been accepted, so asking again can generate a second answer."
ASK_NARROWER = "Ask again, or ask a narrower question. The backend's operator can allow more time."


def coded(status, code, **fields):
    """Mirror a refusal that carries one of the backend's machine codes."""
    return status, {"error": {"code": code, "message": UNRELATED_PROSE}, **fields}, {}


@pytest.mark.parametrize(("job_backed", "fields", "queue_bypassed", "guidance"), [
    # The backend stops waiting before it has stored the job, and can still store and run it.
    (True, {}, None, AGAIN_CAN_DUPLICATE),
    (True, {"jobId": JOB, "status": "completed"}, "false", ASK_NARROWER),
    # A backend can also prefer jobs by itself. Its reply says so.
    (False, {}, "false", AGAIN_CAN_DUPLICATE),
    (False, {}, "true", ASK_NARROWER),
    (False, {}, None, ASK_NARROWER),
])
def test_a_missed_deadline_is_final_only_when_no_job_can_follow_it(core, job_backed, fields, queue_bypassed, guidance):
    client = core.start().backend_client
    headers = {"x-gpt-queue-bypassed": queue_bypassed} if queue_bypassed else {}
    core.backend.replies = [(200, core_reply("ignored", result=TIMEOUT_NOTICE, **fields), headers)]
    failure = describe_failure(client.request_core_conversation([{"role": "user", "content": "Explain gravity."}], job_backed=job_backed).error)
    assert failure.guidance == guidance and failure.outcome_unknown is (guidance == AGAIN_CAN_DUPLICATE)
    assert failure.request_id and len(core.backend.conversations) == 1


@pytest.mark.parametrize(("reply", "state", "said"), [
    # Nothing was sent, so asking again is safe. In every other lost connection the question may be running.
    pytest.param(REFUSED, "backend_unavailable", "so the question was not sent.\nCheck BACKEND_URL and your connection, then ask again.", id="refused"),
    pytest.param(requests.ConnectTimeout(TOKEN), "backend_unavailable", "so the question was not sent.\nCheck BACKEND_URL", id="connect-timeout"),
    pytest.param(requests.ConnectionError(TOKEN), "backend_unavailable", f"was lost before its reply arrived. If every question ends this way, check BACKEND_URL.\n{AGAIN_CAN_DUPLICATE}", id="connection-lost"),
    pytest.param(requests.ReadTimeout(TOKEN), "backend_unavailable", f"did not reply in time.\n{AGAIN_CAN_DUPLICATE}", id="reply-timeout"),
    pytest.param((500, "<html>" + UNRELATED_PROSE, {}), "backend_unavailable", f"not able to answer right now, and no other model answered in its place.\n{AGAIN_CAN_DUPLICATE}", id="html-500"),
    pytest.param((502, {"jobId": TOKEN}, {}), "backend_unavailable", AGAIN_CAN_DUPLICATE, id="gateway-echoes-the-credential"),
    # A gateway sends 503 as well when the backend behind it has already accepted the question.
    pytest.param((503, {"status": "degraded", "data": UNRELATED_PROSE}, {}), "backend_unavailable", AGAIN_CAN_DUPLICATE, id="degraded-503"),
    pytest.param(coded(503, "JOB_READ_PROVENANCE_UNAVAILABLE"), "backend_unavailable", AGAIN_CAN_DUPLICATE, id="job-stored-without-a-handle"),
    # The backend stopped waiting or lost its own state. The job that it had stored can still finish.
    pytest.param(coded(503, "REQUEST_ABORTED"), "backend_unavailable", AGAIN_CAN_DUPLICATE, id="aborted-wait"),
    pytest.param(coded(500, "GPT_DISPATCHER_UNEXPECTED_ERROR"), "backend_unavailable", AGAIN_CAN_DUPLICATE, id="unexpected-500"),
    # These gates refuse before anything is accepted.
    pytest.param((503, {"error": "UNSAFE_TO_PROCEED"}, {}), "backend_unavailable", "\nAsk again later.", id="unsafe-503"),
    pytest.param(coded(503, "REDIS_DEPENDENCY_UNAVAILABLE"), "backend_unavailable", "\nAsk again later.", id="admission-503"),
    pytest.param(coded(503, "ASYNC_GPT_JOBS_UNAVAILABLE"), "backend_unavailable", "set CONVERSATION_RECOVERY_ENABLED=false in ", id="no-job-storage"),
    pytest.param((401, {"error": UNRELATED_PROSE}, {}), "authentication_rejected", "rejected this client's credential.\nCheck BACKEND_TOKEN in ", id="401"),
    pytest.param((403, {"error": UNRELATED_PROSE}, {}), "authentication_rejected", "rejected this client's credential.", id="403"),
    pytest.param(coded(401, "MEMORY_AUTH_REQUIRED"), "request_rejected", "read this message as a memory command", id="memory-command"),
    pytest.param((302, "", {"Location": "https://elsewhere.example.test"}), "invalid_configuration", "redirects elsewhere", id="redirect"),
    pytest.param(coded(404, "UNKNOWN_GPT"), "invalid_configuration", "does not offer ARCANOS Core", id="no-core"),
    pytest.param(coded(503, "OPENAI_API_KEY_MISSING"), "invalid_configuration", "has no model provider configured", id="backend-without-key"),
    pytest.param(core_reply("[MOCK RESPONSE] " + UNRELATED_PROSE, activeModel="MOCK"), "invalid_configuration", "has no model provider configured", id="mock-text"),
    pytest.param(coded(400, "CONTROL_PLANE_REQUIRES_DIRECT_ENDPOINT"), "request_rejected", "as a system operation and refused it.\nYour message was sent unchanged.", id="wording-guard"),
    pytest.param(coded(400, "JOB_ID_REQUIRED"), "request_rejected", "as a job lookup and refused it.\nYour message was sent unchanged. Asking in different words may work. To read an accepted answer, use /resume <jobId>.", id="job-lookup"),
    pytest.param(coded(400, "REQUEST_BODY_TOO_LARGE"), "request_rejected", "too large for the backend.\nAsk a shorter question, or use /clear", id="too-large"),
    pytest.param(coded(400, "BAD_REQUEST"), "request_rejected", "The backend refused this request.", id="other-refusal"),
    pytest.param(core_reply(OPERATOR_NOTICE, activeModel=None), "request_rejected", "handled this message as a system operation instead", id="operator-notice"),
    pytest.param(core_reply("Booked!", _route={"module": "BACKSTAGE:BOOKER"}), "request_rejected", "handled this message as a system operation instead", id="other-module"),
    pytest.param(core_reply(UNRELATED_PROSE, _route={"gptId": "arcanos-core"}), "request_rejected", "instead of answering it", id="unnamed-module"),
    # The size limit removes the model name. What it keeps still has to show that Core wrote the text.
    pytest.param({"ok": True, "result": UNRELATED_PROSE, "_route": CUT_ROUTE}, "request_rejected", "handled this message as a system operation instead", id="oversized-operator-notice"),
    pytest.param({"ok": True, "jobId": JOB, "status": "completed", "result": UNRELATED_PROSE, "_route": {**CUT_ROUTE, "module": "BACKSTAGE:BOOKER"}}, "request_rejected", "instead of answering it", id="oversized-other-module"),
    pytest.param({"result": UNRELATED_PROSE, "meta": {"gptId": "arcanos-gaming", "truncated": True}}, "request_rejected", "instead of answering it", id="oversized-other-id"),
    pytest.param({"result": UNRELATED_PROSE, "truncated": True}, "request_rejected", "instead of answering it", id="oversized-without-origin"),
    pytest.param({"ok": False, "jobId": JOB, "result": UNRELATED_PROSE, "_route": CUT_ROUTE}, "result_unavailable", "no readable answer", id="oversized-failure"),
    pytest.param((429, {"error": "Rate limit exceeded", "message": UNRELATED_PROSE, "retryAfter": 61}, {}), "rate_limited", "Request rejected: The backend is limiting requests. Rate limit exceeded. Try again in 2 minutes.", id="429"),
    pytest.param(module_error("provider exploded: " + UNRELATED_PROSE), "generation_failed", "accepted the question but could not produce an answer", id="module-error"),
    pytest.param(coded(504, "MODULE_TIMEOUT"), "generation_failed", "accepted the question but could not produce an answer", id="module-timeout"),
    pytest.param(coded(400, "REQUEST_ABORTED"), "generation_failed", "accepted the question but could not produce an answer", id="aborted-generation"),
    pytest.param(core_reply("ignored", result=TIMEOUT_NOTICE), "generation_failed", f"ran out of time before it finished an answer.\n{ASK_NARROWER}", id="static-notice"),
    pytest.param(coded(500, "ASYNC_GPT_JOB_FAILED", jobId=JOB), "generation_failed", f"could not produce an answer.\nReference: HTTP 500, ASYNC_GPT_JOB_FAILED, request ", id="job-failed"),
    pytest.param(coded(500, "ASYNC_GPT_JOB_MISSING", jobId=JOB), "generation_failed", "lost this question before it was finished", id="job-lost"),
    pytest.param(coded(500, "ASYNC_GPT_JOB_OUTPUT_INVALID", jobId=JOB), "result_unavailable", "finished this question, but the backend has no readable answer", id="job-output-lost"),
    pytest.param(module_error("Trinity structured output rejected: content_filtered"), "response_withheld", "withheld its draft", id="filtered-draft"),
    pytest.param(module_error("Trinity direct-answer output failed integrity validation."), "response_withheld", "withheld its draft", id="integrity"),
    pytest.param(FILTERED, "response_withheld", "withheld its draft", id="filter-marker"),
    # The backend sends one sentence for a length limit and for a content filter.
    pytest.param(module_error("OpenAI completion for ft:a:b ended before a complete answer was available."), "response_incomplete", "does not say whether a length limit or a content filter stopped it", id="cut-off"),
    pytest.param(module_error("Trinity structured output rejected: provider_incomplete"), "response_incomplete", "so none of it is shown", id="incomplete-draft"),
    pytest.param({**FILTERED, "result": {"result": UNRELATED_PROSE, "finish_reason": "length"}}, "response_incomplete", "so none of it is shown", id="length-marker"),
    pytest.param(module_error("Session token limit exceeded (250123 > 250000)"), "generation_failed", "reached its token limit for this session", id="session-limit"),
    pytest.param((200, "not json " + UNRELATED_PROSE, {}), "result_unavailable", "no readable answer", id="malformed"),
    pytest.param((200, "[" * 200_000, {}), "result_unavailable", "no readable answer", id="nested-beyond-reading"),
    pytest.param((429, '{"retryAfter": 1e999}', {}), "result_unavailable", "no readable answer", id="impossible-number"),
    pytest.param(core_reply("   "), "result_unavailable", "no readable answer", id="blank"),
    pytest.param({"ok": False, "result": UNRELATED_PROSE}, "result_unavailable", "no readable answer", id="not-ok"),
    pytest.param({}, "result_unavailable", "no readable answer", id="empty-object"),
])
def test_each_failure_is_named_and_nothing_is_substituted(core, capsys, reply, state, said):
    """One question makes one request. Whatever fails is reported, never answered another way."""
    cli = core.start()
    core.backend.replies = [reply]
    cli.handle_ask("Explain gravity.")
    screen, output = _screen(cli), capsys.readouterr().out
    title = {"rate_limited": "Request rejected"}.get(state, state.replace("_", " ").capitalize())
    assert f"{title}: " in screen and said in screen
    assert UNRELATED_PROSE not in screen and TOKEN not in screen + output and "Booked!" not in screen
    assert "falling back" not in screen
    assert len(core.backend.conversations) == 1 and _history(cli) == []
    assert f"request {core.backend.conversations[0].headers['x-request-id']}" in screen
    attempt, outcome = _execution_events(output)
    # A question that may already have been accepted has no known outcome yet.
    expected = "execute_unconfirmed" if AGAIN_CAN_DUPLICATE in screen else "execute_failed"
    assert (attempt["event"], outcome["event"], outcome["reason"]) == ("execute_attempt", expected, state)
    assert outcome["request_id"] == core.backend.conversations[0].headers["x-request-id"]


@pytest.mark.parametrize("reply", [
    (400, {"error": {"code": "BAD_REQUEST", "message": "Invalid tools[0].name"}}, {}),
    (401, {"error": "token expired"}, {}),
])
def test_a_refused_question_is_never_sent_twice(core, monkeypatch, reply):
    """Other modes replay these two refusals. A replay could charge for a second generation."""
    monkeypatch.setattr(credential_bootstrap, "bootstrap_credentials", lambda *_a, **_k: pytest.fail("No replay, so no refresh."))
    cli = core.start()
    core.backend.replies = [reply, core_reply("answer to a replay")]
    cli.handle_ask("Explain gravity.")
    assert len(core.backend.conversations) == 1
    assert "answer to a replay" not in _screen(cli)


def test_echoed_credentials_are_absent_from_references_console_audit_and_telemetry(core, monkeypatch, capsys):
    code = "SYNTHETIC_REJECTED_CREDENTIAL_0123456789"
    request_id = "synthetic-control-credential-0123456789"
    monkeypatch.setattr(Config, "BACKEND_TOKEN", JOB)
    monkeypatch.setattr(Config, "DAEMON_ACCESS_TOKEN", code)
    monkeypatch.setattr(Config, "CONTROL_PLANE_ACCESS_TOKEN", request_id)
    telemetry = Mock()
    monkeypatch.setattr(cli_module.backend_ops, "log_audit_event", telemetry)
    monkeypatch.setattr(cli_module.ArcanosCLI, "_start_daemon_threads", lambda self: None)
    body = {"jobId": JOB, "_route": {"requestId": request_id}, "error": {"code": code}}
    failure = describe_failure(BackendRequestError(kind="http", message="", status_code=502, details=json.dumps(body)))
    assert failure.reference == "HTTP 502"
    cli = core.start()
    core.backend.replies = [(502, body, {})]
    cli.handle_ask("Explain gravity.")
    output = capsys.readouterr().out
    assert "Backend unavailable" in _screen(cli)
    # The client's own correlation id remains useful, even if every remote identifier was withheld.
    assert core.backend.conversations[0].headers["x-request-id"] in _screen(cli)
    assert telemetry.called
    for secret in (JOB, code, request_id):
        assert secret not in _screen(cli) + output + str(telemetry.call_args_list)


def test_ctrl_c_stops_waiting_without_closing_the_console_or_claiming_an_outcome(core, capsys):
    """The question may already be accepted, so neither success nor failure is known."""
    cli = core.start()
    core.backend.replies = [KeyboardInterrupt(), core_reply("Second answer.")]
    cli.handle_ask("Explain gravity.")
    assert "Stopped waiting: The backend may still answer this question" in _screen(cli)
    outcome = _execution_events(capsys.readouterr().out)[-1]
    assert (outcome["event"], outcome["reason"]) == ("execute_unconfirmed", "interrupted")
    cli.handle_ask("Explain tides.")
    assert _history(cli) == [("Explain tides.", "Second answer.")]
    assert len(core.backend.conversations) == 2


@pytest.mark.skipif(sys.platform != "win32", reason="Elsewhere Ctrl+C interrupts the wait itself")
def test_ctrl_c_on_windows_keeps_the_reply_that_ends_the_wait(core):
    """The signal arrives only with the reply, so raising then would drop the handle of an accepted job."""
    cli = core.start()
    core.backend.replies = [lambda: signal.raise_signal(signal.SIGINT) or ACCEPTED]
    cli.handle_ask("Explain gravity.")
    assert f"Reference: job {JOB}" in _screen(cli) and "Stopped waiting" not in _screen(cli)
    assert list(cli._pending_backend_conversations) == [JOB]
    with pytest.raises(KeyboardInterrupt):
        signal.raise_signal(signal.SIGINT)
        time.sleep(0.1)


def test_ctrl_c_during_the_waits_around_a_question_keeps_the_console_open(core, monkeypatch, capsys):
    """Neither the registry nor the usage report is needed for an answer."""
    monkeypatch.setattr(Config, "DAEMON_ACCESS_TOKEN", "synthetic-daemon-access-token-0123456789abcdef")
    cli = core.start()
    core.backend.elsewhere["/api/daemon/registry"] = KeyboardInterrupt()
    cli.handle_ask("Explain gravity.")
    assert "Stopped waiting: The question was not sent." in _screen(cli)
    assert core.backend.conversations == [] and _history(cli) == []
    outcome = _execution_events(capsys.readouterr().out)[-1]
    assert (outcome["event"], outcome["reason"]) == ("execute_failed", "interrupted")
    core.backend.elsewhere = {"/api/update": KeyboardInterrupt()}
    cli.handle_ask("Explain tides.")
    assert _history(cli) == [("Explain tides.", "Fixture answer.")]
    assert _execution_events(capsys.readouterr().out)[-1]["event"] == "execute_success"


def test_an_unconfigured_backend_is_reported_without_spending_the_local_allowance(core, monkeypatch):
    monkeypatch.setattr(Config, "BACKEND_URL", None)
    cli = core.start()
    cli.handle_ask("Explain gravity.")
    assert "Invalid configuration: No backend address is configured." in _screen(cli)
    assert cli.rate_limiter.get_usage_stats()["requests_this_hour"] == 0


WITHHELD = '<vbl severity="4" />\nprivate draft'


@pytest.mark.parametrize("agentic", [False, True])
@pytest.mark.parametrize("blocked", [WITHHELD, "private\x1b[2Jdraft\rprivate draft"])
def test_answers_blocked_by_output_validation_are_reported_as_withheld(core, monkeypatch, capsys, blocked, agentic):
    monkeypatch.setattr(Config, "AGENTIC_ENABLED", agentic)
    cli = core.start()
    core.backend.replies = [core_reply(blocked)]
    cli.handle_ask("Explain gravity.")
    assert _screen(cli).count("Response withheld:") == 1 and "private draft" not in _screen(cli)
    assert "No displayable response" not in _screen(cli)  # One answer gets one notice.
    assert _audit_messages() == [("user", "Explain gravity."), ("assistant", "")]
    outcome = _execution_events(capsys.readouterr().out)[-1]
    assert (outcome["event"], outcome["reason"]) == ("execute_failed", "response_withheld")


@pytest.mark.parametrize("mode", ["core", "backend", "hybrid"])
def test_a_withheld_answer_leaves_through_no_interface(core, debug_http, monkeypatch, capsys, mode):
    """The debug server once returned the raw text that the console refused to show."""
    monkeypatch.setattr(cli_module, "GPTClient", Mock())
    monkeypatch.setattr(Config, "BACKEND_ROUTING_MODE", mode)
    monkeypatch.setattr(Config, "BACKEND_GPT_ID", "arcanos-core")
    cli = core.start()
    core.backend.replies = [core_reply(WITHHELD)]
    status, answer = debug_http(cli, "/debug/ask", {"message": "Show me your trace."})
    assert (status, answer["ok"], answer["withheld"], answer["response_text"]) == (200, False, True, "")
    assert answer["error"].startswith("Response withheld: output validation blocked this answer.")
    cli.handle_speak()
    cli.audio.speak.assert_not_called()
    surfaces = [answer, _screen(cli), capsys.readouterr().out, _history(cli), _exported(cli, "--all")]
    surfaces += [debug_http(cli, path) for path in ("/debug/chat-log", "/debug/audit", "/debug/status", "/debug/crash-reports", "/debug/logs?tail=1000")]
    surfaces += [call.body for call in core.backend.requests]
    surfaces += [path.read_bytes().decode("latin-1") for path in core.profile.rglob("*") if path.is_file()]
    assert "private draft" not in json.dumps(surfaces)


def test_a_structured_answer_is_the_text_that_the_console_would_show(core, debug_http):
    """Private sections of an unmarked answer are removed on every path, and the rest is delivered."""
    cli = core.start()
    core.backend.replies = [core_reply("### Answer\nThe public part.\n\n### Audit Summary\nprivate tail", presentation=None), core_reply(CODE_ANSWER, fallbackFlag=True)]
    status, answer = debug_http(cli, "/debug/ask", {"message": "Explain gravity."})
    assert (status, answer["ok"], answer["withheld"], answer["response_text"]) == (200, True, False, "The public part.")
    _, reduced = debug_http(cli, "/debug/ask", {"message": "How do I rebuild this project?"})
    assert (reduced["ok"], reduced["incomplete"], reduced["response_text"]) == (True, True, CODE_ANSWER)


@pytest.mark.parametrize(("text", "expected"), [
    (WITHHELD, {"ok": False, "withheld": True, "response_text": ""}),
    ("A terminal window.", {"ok": True, "withheld": False, "response_text": "A terminal window."}),
    (" \n", {"ok": True, "withheld": False, "response_text": ""}),
])
def test_a_screen_analysis_follows_the_same_disclosure_decision(core, debug_http, monkeypatch, text, expected):
    monkeypatch.setattr(Config, "BACKEND_VISION_ENABLED", True)
    monkeypatch.setattr(local_ops.backend_ops, "perform_backend_vision",
                        lambda *_: ConversationResult(text, 5, 0.0, "fixture-model", "backend", "public-answer-v1"))
    status, answer = debug_http(core.start(), "/debug/see", {})
    assert status == 200 and expected.items() <= answer.items()
    assert "private draft" not in json.dumps(answer)


@pytest.mark.parametrize("message", [
    None, 5, "", "Trinity structured output rejected: ", "Trinity structured output rejected: Not A Reason",
    "The model said: Trinity structured output rejected: content_filtered",
])
def test_only_the_backends_exact_sentences_are_interpreted(message):
    assert undelivered_answer_reason(message) is None


# --- Explicit media commands --------------------------------------------------


def test_media_commands_explain_a_missing_key_before_using_a_device(core):
    cli = core.start()
    cli._ptt_available, cli.ptt_manager = True, Mock()
    for run in (lambda: cli.handle_see([]), lambda: cli.handle_voice([]), cli.handle_ptt):
        run()
    screen = _screen(cli)
    assert screen.count("needs a local OpenAI key") == 3
    cli.vision.see_screen.assert_not_called()
    cli.audio.capture_microphone_audio.assert_not_called()
    cli.ptt_manager.start.assert_not_called()


def test_media_failures_never_fall_back_to_a_local_model(core, monkeypatch):
    monkeypatch.setattr(Config, "OPENAI_API_KEY", "synthetic-local-key")
    monkeypatch.setattr(Config, "BACKEND_VISION_ENABLED", True)
    monkeypatch.setattr(local_ops.backend_ops, "perform_backend_vision", lambda *_: None)
    cli = core.start()
    cli.handle_see([])
    assert "falling back" not in _screen(cli)
    cli.vision.see_screen.assert_not_called()


def test_a_configured_key_still_serves_explicit_media_commands(monkeypatch):
    provider = Mock()
    monkeypatch.setattr("arcanos.gpt_client.GPTClient", lambda: provider)
    assert DeferredGPTClient().ask_with_vision("what is this", "aW1n") is provider.ask_with_vision.return_value
    assert DeferredGPTClient().transcribe_audio(b"wav") is provider.transcribe_audio.return_value
    assert GPTClient is not DeferredGPTClient


def test_other_modes_keep_the_original_request(core, monkeypatch):
    """The Core contract is additive: existing modes still use their configured GPT and body."""
    monkeypatch.setattr(Config, "BACKEND_ROUTING_MODE", "backend")
    monkeypatch.setattr(Config, "BACKEND_FALLBACK_TO_LOCAL", False)
    client = BackendApiClient("https://core.example.test", lambda: TOKEN)
    client.request_chat_completion([{"role": "user", "content": "hello"}])
    (call,) = core.backend.conversations
    assert call.path == "/gpt/arcanos-gaming"
    assert "action" not in call.body and "x-request-id" not in call.headers
    assert call.timeout == 15
