# Arcanos Python CLI (Local Daemon Agent)

## What it is

`daemon-python/` is the local companion to the Arcanos backend. It provides an interactive Python CLI that can:

- hold ordinary conversations with ARCANOS Core on the backend, without a local OpenAI key
- recover an accepted answer after an interruption or restart, on Windows
- when the coding loop is enabled, detect patch and command proposals and ask for approval before local execution
- keep durable SQLite audit/history data and patch backups for rollback
- run an optional loopback-only bridge and debug server for local integrations

The daemon runs on the operator's machine. The TypeScript backend is the component deployed to Railway, Docker, or another service environment.

## Choose the intended `arcanos` executable

Two packages in this repository can install an executable named `arcanos`:

- `packages/cli/` provides the TypeScript `@arcanos/cli` command surface and also installs `arcanos-protocol`.
- `daemon-python/` provides this interactive Python daemon CLI.

Which `arcanos` command runs depends on the active environment and `PATH`. Use an unambiguous invocation when both packages are installed:

```bash
# Python daemon CLI
python -m arcanos.cli

# TypeScript CLI, after npm run build:packages
arcanos-protocol --help
node packages/cli/dist/index.js --help
```

See [CLI overview](../docs/CLI_OVERVIEW.md) for the TypeScript CLI.

## Routing boundary

The daemon preserves the backend writing/control-plane split:

- assistant chat and GPT/module-bound writing traffic use `/gpt/:gptId`
- system-state reads use authenticated `GET /system-state`
- daemon coordination uses purpose-bound `/api/daemon/*` transport
- update checks use `/api/update`
- job, runtime, DAG, and other control-plane reads use their structured direct or `/gpt-access/*` endpoints

The daemon does not use legacy ask-style routes such as `/api/arcanos/ask` or `/query-finetune` for its active chat flow. Do not encode job lookups, runtime diagnostics, DAG inspection, or MCP control calls as prompt text sent to `/gpt/:gptId`.

System-state requests require the dedicated `ARCANOS_CONTROL_PLANE_ACCESS_TOKEN`
in the daemon environment and the identical, distinct credential on the backend
web service. There is no fallback to GPT Access, `BACKEND_TOKEN`, daemon,
automation, Railway, or OpenAI credentials. Configure the server-owned
`ARCANOS_CONTROL_PLANE_PRINCIPAL_ID` and `ARCANOS_CONTROL_PLANE_SCOPES` on the web
service; read-only access needs only `arcanos:read`. The optional session identity
is passed as the GET `sessionId` query parameter without conversation messages or
repository metadata. Do not log URLs containing that query.

`request_system_state(expected_version=..., patch=...)` retains the explicit POST
mutation path. Both arguments are mandatory together; the server additionally
requires `mcp:invoke` and its issued, one-use principal/request-bound confirmation.
The client does not automatically approve or replay a mutation. Authentication,
scope, confirmation, HTTP/backend, and transport failures remain structured
errors and do not enter GPT generation. See the
[production configuration and acceptance procedure](../docs/RAILWAY_DEPLOYMENT.md#daemon-system-state-configuration-and-acceptance).

High-level flow:

```text
You (terminal)
  -> Python CLI shell
  -> backend /gpt/arcanos-core request with earlier turns and the session id
  -> disclosure checks and complete display
```

With `AGENTIC_ENABLED=true`, an answer can continue:

```text
  -> proposal parser
  -> explicit patch/command review
  -> approved local action
  -> summarized tool result returned to the backend for the next loop step
```

## Core conversation

`BACKEND_ROUTING_MODE=core` is the default. Every ordinary question goes to
`/gpt/arcanos-core`. Its wording, a `deep:` prefix, `/deep`, a voice transcript
or a caller's route override cannot select another destination, and no local
model answers in place of the backend. Only push-to-talk with a screenshot, which
needs an OpenAI key, is answered by the local vision model. The
file-based `--debug-mode` still reads a leading command word, such as `run` or
`clear`, as that command.

Each request carries the question unchanged, up to `BACKEND_HISTORY_LIMIT`
earlier turns, the stable session id, and a request id that starts with
`daemon-` and appears in the backend's logs. It carries no system prompt, model,
module or repository listing, because the backend owns those decisions. The
client accepts a reply only when the backend's own metadata names its model and
the `ARCANOS:CORE` module. The wording of a reply never decides, so an answer may
quote an operator notice. The same rule applies to a direct reply, to a job that
finishes in time and to an answer that is read later. An older job accepted
before a switch to Core mode can still use its original rules when its stored
route names a valid, distinct GPT id.

The backend cuts a reply above its public size limit, 32 KiB unless its operator
sets [`CLIENT_RESPONSE_MAX_BYTES`](../docs/CONFIGURATION.md#selected-environment-variable-reference).
The limit also counts the metadata that is stored with an answer, so a short
answer that needed much reasoning can exceed it. The cut removes the model name.
A direct reply keeps Core's id, so the part that arrived is shown with a notice.
A reply from a job keeps nothing that tells an answer from an operator notice, so
none of it is shown. Core also writes at most 1,000 output tokens for one answer.
A request for a long text can therefore end as `Response incomplete`: ask for one
section at a time.

On Windows, a console with [automatic recovery](#async-backend-client-flow) asks
for a durable job, so that a restart can still deliver the answer. The coding
loop and `/debug/ask` need the answer at once and ask for it in the same reply. A
question that is still pending is not part of the next request, because Core
could then answer it twice: name the subject again, or wait for the answer. The
same holds for a question whose answer was withheld. A late answer joins the
history when it arrives. It is shown but not spoken.

A message that is only the jobs API route of a job, `GET /jobs/<uuid>/result` with
or without `GET`, is not a question. It is not sent, and the console names the
`/resume` command for that job instead. A question that mentions a route goes to
Core as usual.

Direct questions about ARCANOS's own health are the one exception. They use
[read-only status evidence](#registry-trust-and-operational-status) in every
mode, so that a model never assesses itself. "Is your system stable?" is such a
question. "Is the system stable?" goes to Core, because it is just as often
about something else.

The backend counts the tokens of each session id for as long as its process
runs, and refuses an id above 250,000. This client uses one id per installation,
so steady use can reach that limit. One test with estimated token counts reached
it after 73 short questions, or 21 that needed several stages. From then on every
answer is generated and discarded, and the console reports the session's token
limit. It ends when the backend restarts, or when its operator raises
`TRINITY_SESSION_TOKEN_LIMIT`.

| Mode | Where an ordinary question goes | Needs `OPENAI_API_KEY` |
| --- | --- | --- |
| `core` (default) | ARCANOS Core. Nothing else answers, also after a failure. | No |
| `backend` | The backend GPT in `BACKEND_GPT_ID`, or a module that a keyword selects. After a failure, the local model answers unless `BACKEND_FALLBACK_TO_LOCAL=false`. | Only while the fallback is on |
| `hybrid`, `local` | As `backend` while `BACKEND_URL` is set, unless the backend's reported state prefers local. The local model without it. | Yes |

`SERVER_URL` and `ARCANOS_BACKEND_URL` have the same effect as `BACKEND_URL`.
Use a complete backend address with an optional path prefix. Keep credentials,
queries and fragments out of the URL. The client rejects example hosts even
with a different port or path. The standalone `context` and `context --json`
commands show local policy without contacting a backend.

An existing `.env` that sets `BACKEND_ROUTING_MODE` keeps that mode after an
update. One that does not set it changes from `hybrid` to `core`, and startup
stops if it has no `BACKEND_URL` or `BACKEND_TOKEN`; set
`BACKEND_ROUTING_MODE=hybrid` to keep the earlier behaviour. The welcome screen
names the active mode. To switch to Core, set `BACKEND_ROUTING_MODE=core` and
restart. Remove `AGENTIC_ENABLED` and `SHOW_STATS` unless you want them, because
both default to off in Core mode. Earlier turns stay in history and are sent as
context.

### What the console reports

A question that is sent and gets no answer ends in one named state. The client
sends each question once: it does not repeat it, refresh a credential for it, or
substitute an answer.

| Message | Meaning |
| --- | --- |
| `Backend unavailable` | The backend could not be reached, did not reply in time, or cannot serve requests now. The message says that the question was not sent only when no connection was opened or the server's certificate was refused. After any other TLS error, a broken connection, a gateway error or a wait that the backend gave up, the question may already have been accepted, so asking again can generate a second answer. |
| `Authentication rejected` | The backend, or a gateway in front of it, refused the credential. Core's GPT route does not check `BACKEND_TOKEN` itself, so an answer does not prove that the token is valid. |
| `Invalid configuration` | An address, credential or backend setting is missing or wrong. |
| `Request rejected` | The backend refused the question, is limiting requests, or handled the question as a system operation. |
| `Generation failed` | Core accepted the question but failed, lost it, ran out of time, or reached its token limit for the session. The backend's time limit is [`GPT_ROUTE_HARD_TIMEOUT_MS`](../docs/CONFIGURATION.md#selected-environment-variable-reference), 6 seconds by default, also for a job that its web process answers. A job that a worker answers has `ARCANOS_CORE_BACKGROUND_PIPELINE_TIMEOUT_MS`, 120 seconds by default. |
| `Response withheld` | The backend rejected its own draft, or the client's output checks blocked the answer. Those checks protect private diagnostics, so they also stop an answer with a line that starts like one, such as `Stack trace:`. |
| `Response incomplete` | A length limit or a content filter cut the answer off, and the unfinished draft is not shown. An answer that the backend released in reduced form, or shortened in a direct reply, is shown with this notice. The coding loop offers no patch or command from it. |
| `Result unavailable` | The question expired, or its answer was not retained, was cut by the backend's size limit, or could not be read. |
| `Backend request is pending` | The backend accepted the question as a job. With [automatic recovery](#async-backend-client-flow) the answer appears in this console when it is ready. Otherwise use the `/resume` command that the message names. |
| `Recovery paused`, `Recovery resumed` | The original job cannot be read for now, with the cause, and later can be again. It is never generated again. |
| `Stopped waiting` | You pressed Ctrl+C. The message says whether the question was sent, and the console stays open. On Windows, Ctrl+C cannot shorten the wait for Core's reply, at most 65 seconds by default. The reply is kept, so an answer or an accepted job is not lost. |
| `Rate limit`, `Pending conversation limit reached` | A limit on this computer, such as `MAX_REQUESTS_PER_HOUR` or `MAX_TOKENS_PER_DAY`. The question was not sent. |

Failure references include the HTTP status and any safe machine code,
request id or job id. The client omits identifiers that echo a configured
backend credential and never uses such a job id for recovery. Backend error
text, prompts and credentials stay out of these references.

The backend still refuses or diverts some ordinary questions because of their
wording, such as ones that mention a queue or a runtime status. The client
reports that refusal and leaves the question unchanged.

## Answer presentation

The CLI displays the complete approved answer as literal text, preserving
Markdown source, code fences, indentation, quoted literals, and failure details.
Ordinary and agentic chat, vision, and push-to-talk use the same disclosure
boundary. Local response streams are buffered until that boundary can inspect
the complete answer. Speech may be shortened separately from the textual answer.

Finalized backend answers may carry the server-owned outer field
`presentation: "public-answer-v1"`. The client preserves headings such as
`Audit Summary` in these answers. Missing, unknown, or nested presentation
metadata retains legacy private audit/routing section protection; local provider
responses without producer metadata retain that protection too. Heading text,
model output, route names, and debug flags cannot confer this state.
For completed jobs, the canonical backend dispatcher records this optional outer
field from its existing finalization marker before storage. Retrieval preserves
that server-owned field; raw model and nested module properties cannot supply
it. Legacy stored results without this field keep the existing protection.

Disclosure labels, private machine records, and credentials remain protected
for every presentation format, including debug display mode. Unsafe terminal
controls withhold the complete answer and show one notice. Safe styling
can be removed; significant code whitespace remains intact. The existing CLI
redaction policy applies without answer-length truncation.
Structured backend errors are also inspected after JSON decoding so escaped
fields cannot hide private diagnostics. Unsafe or ambiguous structured error
bodies are withheld with an explicit notice; the failure summary remains visible.
Job-read capability values are redacted from displayed errors, answer history,
speech/replay, audit logs, and telemetry. This includes standalone `v1.` values
with exactly 43 Base64URL characters, escaped JSON values, and named
`jobReadToken` fields. Surrounding prose, error codes, ordinary version strings,
and non-sensitive job metadata remain available. Job-read authentication is
unchanged; ordinary Windows conversations can now monitor their accepted jobs
automatically as described below.
Proposal extraction does not remove examples from the answer or grant execution
permission; existing confirmation and policy checks still apply.

## Prerequisites

- Python 3.10+
- `git` for patch validation and application
- the address of an ARCANOS backend and a credential for it
- an OpenAI API key only for modes that use a local model, for push-to-talk, and for `/see` and `/voice` on this computer.
  `/see backend` and `/voice backend` let the backend analyze the image or transcribe the speech instead, and
  `BACKEND_VISION_ENABLED=true` and `BACKEND_TRANSCRIBE_ENABLED=true` make that the default. Spoken answers need no key

## Install

### Windows installation and updates

Run these commands in PowerShell from the Git checkout you intend to use.
Windows CI uses Python 3.11. Use the virtual environment's interpreter directly
so the Python daemon starts even if a different `arcanos` executable is on PATH.

```powershell
git rev-parse HEAD
Set-Location daemon-python
py -3.11 -m venv .venv
.\.venv\Scripts\python.exe -m pip install -e .
.\.venv\Scripts\python.exe -m pip check
.\.venv\Scripts\python.exe -m pip show arcanos

if (-not (Test-Path -LiteralPath .env)) {
    Copy-Item -LiteralPath .env.example -Destination .env
}
```

Edit the protected `.env` with the settings below. Start the daemon from
`daemon-python/` with `.\.venv\Scripts\python.exe -m arcanos.cli`. Ask questions
at the prompt and type `/exit` to stop. Use `/status` for backend status and
`/context` for the local execution policy. Use `/run` for explicit command
requests and review the approval prompt before allowing execution.

For updates, exit the old console, switch your source checkout to the reviewed
revision, and rerun the install and `pip check` commands using the same virtual
environment. Retain the same user profile and configured data paths so history
and pending jobs remain available. Compare the editable project location from
`pip show arcanos` and its Git revision when checking an installation. Two
checkouts can report the same package version. A separately managed Windows
shortcut can still point to an older interpreter or checkout. Verify its target
before using it to start an updated daemon.

For daemon development, install `".[dev]"` in place of `.`. On macOS/Linux,
create the environment with `python3 -m venv .venv` and use `.venv/bin/python`
for the equivalent commands.

### Screen capture, camera and push-to-talk

MSS captures the primary display, or the first physical display if the desktop
does not mark a primary one. OpenCV encodes both screenshots and camera frames
as PNGs with a maximum edge of 2,000 pixels. When saving is enabled the file
contains the same PNG bytes returned to the caller. A failed capture ends the
request before analysis. Capture requires desktop or camera permission.
Linux screen capture requires an accessible X11 display.

Push-to-talk starts a Qt tray process that receives only recording and
screenshot status flags over a one-way pipe. Idle is gray, recording is red,
and the yellow outline marks a requested screenshot. Stopping push-to-talk
closes the pipe and removes the indicator. Desktop support for tray icons
and tooltips varies. The tray uses PySide6 Essentials and requires a graphical
desktop with a system tray.

### Installed package first run

Use the editable install above for conversations. A wheel built from this
directory does not contain the shared CLI policy, `config/cli-policy.json`, and
stops at the first question without it.

The installed Python package includes `arcanos/assets/env.example`. On first
normal CLI launch, credential setup seeds a missing user `.env` from that asset
when writable. The usual paths are `%LOCALAPPDATA%\ARCANOS\.env` on Windows
(`APPDATA`, then `USERPROFILE`, are fallbacks),
`~/Library/Application Support/ARCANOS/.env` on macOS, and
`~/.local/share/ARCANOS/.env` on Linux. Source installs use the project template
and copy step above.

The seeded file selects Core mode. Set `BACKEND_URL` and `BACKEND_TOKEN` in it
before the next launch. Startup names whichever is missing and stops. The CLI
asks for an OpenAI key, and saves the supplied value, only in a mode that can use
a local model.
The daemon loads its settings at startup. Process variables take precedence
over the primary and fallback `.env` files. An existing file named by
`ARCANOS_ENV_PATH` loads last and can override them.

## Minimal Core configuration

```env
BACKEND_URL=https://<your-service>.up.railway.app
BACKEND_TOKEN=your-backend-token
```

A Windows console asks the backend to keep each answer until it is delivered. That
needs a backend with PostgreSQL and `ARCANOS_JOB_READ_CAPABILITY_SECRET`. For one
without them, such as a simple local backend, also set
`CONVERSATION_RECOVERY_ENABLED=false`; otherwise it refuses every question. The
backend also needs a running [worker](../docs/RUN_LOCAL.md#run-locally): without
one, a question that arrives while another is answered stays pending.

Daemon actions such as heartbeat, commands and confirmations also need
`ARCANOS_DAEMON_ACCESS_TOKEN`. Conversation does not. Explicit local commands
keep their usual policy and approvals.

Supply a deployment-issued `BACKEND_TOKEN` for generic backend requests,
including GPT chat. The client uses the first nonblank value from
`BACKEND_TOKEN`, `ARCANOS_API_KEY`, and `ADMIN_KEY`, in that order. Credential setup
does not obtain or renew a backend token. `ARCANOS_DAEMON_ACCESS_TOKEN` is
separate and required for registry,
heartbeat, polling, acknowledgements, results, and confirmations under
`/api/daemon/*`; configure the exact same distinct value on the backend. Those
requests send only `x-arcanos-daemon-token`, never `Authorization` or
`x-gpt-id`, and do not fall back to `BACKEND_TOKEN`, `ARCANOS_API_KEY`, or
`ADMIN_KEY`. `BACKEND_ALLOW_GPT_ID_AUTH` defaults to `false`. This compatibility
flag permits a generic client request with caller-supplied `x-gpt-id` metadata;
it does not authenticate current protected backend routes or replace the
dedicated daemon credential.

The daemon access token proves possession of one deployment-wide credential,
not individual daemon identity. Any holder can address known instance IDs. Keep
it out of source control and restart the Python daemon after rotation.

### Registry trust and operational status

`FULL` daemon trust requires a valid registry from authenticated
`GET /api/daemon/registry` and a fresh local cache. Missing or malformed registry
evidence and expired caches retain `DEGRADED`; confirmation-required actions
remain blocked. A successful GPT response or authenticated `/system-state`
read does not establish registry authentication. Registry refresh uses the
existing configured TTL and does not automatically retry failed requests.
Cache lifetime uses monotonic elapsed time, so setting the system clock back
cannot renew expired evidence. Only a valid authenticated registry refresh
resets that lifetime.

Confirmation submission rechecks cached registry trust after the approval prompt
and before every existing authentication retry. Expired authority blocks the
request without refreshing the registry or falling back to local generation.
Backend action summaries use credential redaction and literal console rendering.

The three credentials serve independent purposes:

| Credential | Authorized traffic | Does not establish |
| --- | --- | --- |
| `ARCANOS_DAEMON_ACCESS_TOKEN` | `x-arcanos-daemon-token` on `/api/daemon/*` | Control-plane or GPT access |
| `BACKEND_TOKEN` / configured GPT credential | Generic backend/GPT conversation traffic | Daemon registry trust |
| `ARCANOS_CONTROL_PLANE_ACCESS_TOKEN` | Authenticated `GET /system-state` for status/intent reads and explicit, scope- and confirmation-gated `POST /system-state` | Daemon registry trust or measured dependency health |

Verify each deployment's daemon configuration before relying on registry trust.
An authorized operator must:

1. Provision one valid, distinct daemon-purpose value through protected secret
   configuration on the **ARCANOS V2 web service** and in the installed daemon's
   protected local configuration. Privately verify exact matching and isolation
   from the generic/GPT and control-plane credentials.
2. Arrange any required server deployment or daemon restart under separate
   operational authorization. Keep secrets out of commands, output, logs, and PRs.
3. Perform one authorized registry read and inspect the resulting cache freshness
   and trust. Missing, rejected, malformed, or stale registry evidence must retain
   `DEGRADED`; only authenticated, valid, fresh registry evidence permits `FULL`.
   A GPT response or `/system-state` success cannot replace this verification.

In every mode, direct operational questions such as "Is ARCANOS healthy?" and "What is your
trust state?" use read-only system-state/status evidence instead of GPT
self-assessment. The answer separates local registry freshness and daemon trust
from backend-reported state. `/system-state` is a structured intent/routing
snapshot, not a dependency health probe: its reported connection, registry, and
freshness fields do not prove memory availability or consistency, overall
stability, or low risk. Missing, stale, or inaccessible evidence remains
explicitly unknown. Greetings and ordinary capability discussions remain chat.
Each diagnostic captures local trust and freshness together after the backend
read; its displayed evidence, speech, and terminal audit use that same observation.
This observation does not authorize a later sensitive action.

On Windows, one console at a time owns heartbeat and command polling for a
persisted daemon instance. Other consoles can still chat. Exit the owner and
reopen another console to transfer that role. Startup reports which workers
were started. An accepted heartbeat is separate evidence. `/context` reports
fresh authenticated registry evidence when available and treats the separately
launched desktop bridge's configuration as unverified readiness.

See the [configuration reference](../docs/CONFIGURATION.md) for backend and
daemon routing settings. Both daemon templates select `gpt-4o-mini` for local
conversation and `500` for the local response token setting. Omitting those two
assignments uses the Python defaults `gpt-4.1-mini` and `2048`. These settings
apply to local inference. The selected backend service owns its generation policy.

### Agentic coding features

The coding loop is off in Core mode unless you enable it, so that a code example
in an answer does not open an approval prompt. The repository index is sent only
by the other modes.

```env
AGENTIC_ENABLED=true
AGENT_MAX_STEPS=6

REPO_INDEX_ENABLED=true
REPO_INDEX_MAX_FILES=800
REPO_INDEX_MAX_CHARS=50000

HISTORY_DB_PATH=history.db
PATCH_BACKUP_DIR=patch_backups
AUTOMATIONS_FILE=automations.toml

# Optional patch delimiters understood by the response translator
PATCH_TOKEN_START=---patch.start---
PATCH_TOKEN_END=---patch.end---
```

## Run

From `daemon-python/` with the virtual environment active:

```bash
python -m arcanos.cli
```

Use `arcanos` only when the active environment is known to resolve to the Python package.

## Module ownership

Keep orchestration and side effects in their existing owners:

| Module | Responsibility |
| --- | --- |
| `arcanos/cli/cli.py` | CLI orchestration, command routing, lifecycle wiring, and delegation. |
| `arcanos/cli/context.py` | Shared context models and local context helpers; no backend I/O or governance decisions. |
| `arcanos/cli/bootstrap.py` | Startup guards, first-run setup, update checks, and debug-server startup. |
| `arcanos/cli/state.py` | Trust/registry/session state hydration and prompt assembly; no direct backend I/O. |
| `arcanos/cli/backend_ops.py` | Backend HTTP operations and request metadata propagation. |
| `arcanos/cli/local_ops.py` | Local GPT, vision, voice, and multimodal flows; backend calls delegate to `backend_ops.py`. |
| `arcanos/cli/confirmation.py` | Confirmation prompts and approval/rejection flow. |
| `arcanos/cli/memory_ops.py` | Conversation persistence and summary state. |
| `arcanos/cli/conversation_failures.py` | One named state for each Core question that has no answer. |
| `arcanos/cli/conversation_recovery.py` | Bounded original-job reads and idempotent automatic delivery. |
| `arcanos/continuation_store.py` | User-bound Windows protection and atomic pending recovery records. |
| `arcanos/interactive_input.py` | Interactive prompt redraw while completed answers arrive. |
| `arcanos/cli/daemon_ops.py` | Daemon thread lifecycle, polling, and command dispatch. |
| `arcanos/cli/ui_ops.py` | Rendering, tables/Markdown output, and speech replay. |
| `arcanos/cli/run_ops.py` | Terminal-command orchestration under governance and idempotency controls. |
| `arcanos/agentic/` | Repository indexing, proposal parsing, patch orchestration, history, and the multi-step loop. |
| `arcanos/assistant/translator.py` | Response translation and proposal extraction. |
| `arcanos/backend_client/` | Backend request clients and payload construction. |
| `arcanos/openai/` | Python-local unified client and adapter helpers for chat, streaming, vision, transcription, and embeddings. |

TypeScript owns the public protocol contract. Python consumes that contract behind the backend/protocol boundary and must not define a competing public shape.

The backend/CLI compatibility contract is `../contracts/backend_cli_contract.v1.json`. From the repository root, validate both sides with:

```bash
npm run validate:backend-cli:contract
npm run validate:backend-cli:offline
```

## Patch proposals

The backend can propose a patch in a fenced diff:

````text
```diff
diff --git a/path/to/file.py b/path/to/file.py
...
```
````

It can also use explicit delimiters:

```text
---patch.start---
diff --git a/path/to/file.py b/path/to/file.py
...
---patch.end---
```

Before application, the daemon:

1. validates target paths and patch content against `../config/cli-policy.json`
2. rejects secret-like paths, absolute paths, traversal, symlinks, binary patches, and `.git` targets
3. shows a redacted preview and the patch SHA-256
4. binds approval to the exact proposal
5. creates backups under `PATCH_BACKUP_DIR/<rollback_id>/` and applies with `git apply`

History stores hashes, summaries, approval state, rollback metadata, and a redacted preview; it does not store raw patch text.

Rollback:

```text
/rollback <rollback_id>
```

Rollback requires an interactive confirmation of the exact rollback ID and
respects safe mode and CLI dry-run. New operations retain a recovery manifest
beside the original backups, bound to the repository identity, patch hash,
target paths, and before/after file hashes and modes. Recovery preflights all
targets and backups before writing, restores deleted files, removes files
created by the patch, and records progress if restoration fails partway.
Missing or altered backups, a different repository, and later workspace edits
produce explicit failures. A completed rollback cannot run again. Legacy
records without verified recovery metadata require manual recovery.
If SQLite bookkeeping fails during rollback, the result still reflects verified
restoration or its original failure. A history warning retains the rollback ID
for manual reconciliation; incomplete restoration never becomes success.
Interactive, bridge, and Local Agent patches register their rollback IDs in
the same history before execution; unavailable registration blocks application.
If the final history update fails after application, the observed filesystem
result and recovery manifest remain available. The interactive result warns
with the rollback ID; audit metadata records incomplete history for remote
patches. Use `/history` to locate the registered operation once SQLite is
available. An `applying` history row can be recovered only with a validated
completed manifest and the usual confirmation and conflict checks; incomplete
metadata requires manual reconciliation. Public result envelopes remain unchanged.

## Command proposal safety

The daemon has distinct command surfaces; they do not all use the same policy implementation.

### Policy-bound bridge and patch flow

The local bridge `/commands/run` path and patch orchestration use `../config/cli-policy.json`. The policy controls sandbox roots, allowed command prefixes, deny patterns, timeout caps, output redaction/truncation, and patch safety. Bridge command approval is bound to the exact normalized command, working directory, and `proposalId`; changing any of those values invalidates the proposal. Policy load failure closes these paths.

### Inline agentic command flow

Commands extracted from assistant responses use the terminal safety layer:

- high-risk shell-token rejection
- `COMMAND_WHITELIST` and dangerous-command checks
- the `ALLOW_DANGEROUS_COMMANDS` override when deliberately configured
- a final interactive `Run command? [y/N]` prompt

Approval in one surface does not authorize a changed command or bypass the checks in another surface.

The terminal whitelist rejects unquoted PowerShell grouping and subexpressions
that can execute nested commands. Parentheses inside quoted literal arguments
remain supported.

Direct `/run`, inline agentic commands, and backend-delivered `run` commands
share the existing trust, terminal safety, safe-mode, rate, confirmation, and
short-window duplicate guards. Approval binds the captured command, working
directory, and elevation choice. CLI dry-run returns a proposal without
dispatch; the embedded Local Agent and ActionPlan execution paths also observe
it. Standalone bridges have their own runtime and retain their existing
authorization contracts; persisted safe mode blocks their mutating work.

Command results retain the actual integer exit code. Denial, policy refusal,
dry-run, and malformed or missing execution evidence cannot become success.
Commands report unknown workspace changes after dispatch rather than claiming
that no files changed. Credentials and unsafe terminal controls are redacted
before command output reaches display, audit/history, or agentic feedback.
ActionPlan feedback keeps raw output private, records confirmed zero-exit
completion, and carries nonzero exits in the existing error category; its
public schema is unchanged. Delivery acknowledgement is separate from action
completion. Durable execution journals replay pending results without rerunning
the local operation; ordinary `/run` retains its existing short-window deduplication.

## Local bridge safety

The outbound [Local Agent capability bridge](../docs/LOCAL_AGENT_CAPABILITY_BRIDGE.md)
is a separate opt-in integration under `arcanos/local_agent/`. It uses a
purpose-bound executor credential, server-assigned durable jobs, registered
workspace/device scopes, and exact confirmation for `tests.run` and
`patch.apply`. Its test execution defaults to disabled. The loopback HTTP bridge
described below does not implement that executor authentication protocol.

The optional HTTP bridge:

- binds only to `127.0.0.1`, `localhost`, or `::1`
- requires `ARCANOS_CLI_BRIDGE_TOKEN` for POST requests
- accepts only `application/json`
- enforces request limits, a sandboxed working directory, timeout/output caps, redaction, and deterministic errors
- atomically cancels an expired job only while it is still queued, so a request
  reported as timed out cannot execute later
- never returns raw tracebacks

Rotate the bridge token by replacing it in the daemon and calling-process environments, then restart both processes. Disable bridge execution by stopping the bridge, omitting its token, or setting backend `ARCANOS_CLI_BRIDGE_ENABLED=false`.

## Local debug server

The optional debug HTTP server binds to `127.0.0.1` and is not a Railway service.

```env
DEBUG_SERVER_ENABLED=true
DEBUG_SERVER_PORT=9999
DEBUG_SERVER_TOKEN=your-strong-random-token
```

`IDE_AGENT_DEBUG=true` and `DAEMON_DEBUG_PORT=<port>` remain compatibility toggles. The read-only `/debug/health`, `/debug/ready`, and `/debug/metrics` endpoints are unauthenticated. All other debug endpoints require one of:

- the configured automation-secret header
- a valid single-use `x-arcanos-confirm-token`
- `Authorization: Bearer your-debug-server-token`
- `X-Debug-Token: your-debug-server-token`

Query-string token authentication is disabled by default and should remain disabled. Use `GET /debug/help` for the live endpoint catalog; it includes status, instance/chat/log/audit/crash inspection and the authenticated `/debug/ask`, `/debug/run`, and `/debug/see` operations.

`/debug/ask` and `/debug/see` return only the text that the console would show.
When the output checks block an answer, the reply has `ok: false`,
`withheld: true`, an empty `response_text` and the reason in `error`.
In Core mode, `incomplete: true` marks an answer that the backend shortened or reduced.

Example:

```bash
curl http://127.0.0.1:9999/debug/health
curl -H "X-Debug-Token: $DEBUG_SERVER_TOKEN" http://127.0.0.1:9999/debug/status
```

## Audit, history, and multi-step behavior

Audit events contain sanitized metadata. Command output is redacted and truncated before history storage. Patch history stores redacted previews and hashes rather than raw patch text. The command and patch records in an audit export omit output and raw patches. Its conversation records are complete, so they can repeat both: the coding loop reports its results to the backend as messages.

In Core mode every question that Core answers is in the history and in `/audit export` once,
whether it was typed, sent to `/debug/ask`, asked by the coding loop or recovered
later. A withheld answer is recorded with empty text. The history keeps the last
100 direct turns. A recovered turn can leave the history and the export after
eight days, but its audit event stays.

`/clear` removes the text of questions and answers from the saved history, the
audit database, the activity log, the session summary and spoken replay, and later
requests no longer carry it. It keeps the records of what this computer did:
commands, also ones that did not run, patches, snapshots, policy events, feedback,
usage totals, and when a question or answer was exchanged. If the database is busy
or damaged, `/clear` reports the error and removes nothing. A question that is
still pending joins the history when its answer arrives. `/clear` does not reach
the backend's own record of the session, the input line, which recalls typed lines
until the console closes, or another open console, which keeps its copy and can
save it again.

When a response contains proposals, the agent loop:

1. performs only actions the operator approves
2. summarizes results
3. sends the result back to the backend
4. repeats until no new proposal remains or `AGENT_MAX_STEPS` is reached

## Async backend client flow

Python clients use structured writing and control-plane operations:

- `BackendApiClient.request_core_conversation(...)` for ordinary Core questions
- `BackendApiClient.request_query(...)`
- `BackendApiClient.request_query_and_wait(...)`
- `BackendApiClient.request_gpt_job_status(...)`
- `BackendApiClient.request_gpt_job_result(...)`

The Core and query methods create writing work through the GPT route. A Core
question requests a durable job only when the console can recover its answer. Status and result methods read the job through direct control-plane endpoints. These wrappers normalize fields such as `ok`, `action`, `jobId`, `status`, and `result`/`output` when available. Flat job payloads retain object, scalar, and null outputs exactly; only explicitly identified compatibility envelopes are unwrapped. Requests carrying bearer, GPT-ID, daemon, cookie, or job-read capability headers do not follow redirects.

This flow reads generic jobs issued with a `jobReadToken`. Private Core MCP
requests continue through the [principal-bound Core resource](../docs/ARCANOS_MCP_SERVER.md).

Interactive chat requires a completed answer. HTTP 200 answers follow the normal
presentation path. HTTP 202 remains pending: the CLI records an unconfirmed audit
outcome and does not start fallback inference or save a completed conversation.
When acceptance includes a valid original job ID and job-read capability, the
foreground Windows CLI automatically monitors that same job and displays its
validated answer when available. `/resume [jobId]` remains an optional diagnostic
and one-shot manual read; normal delivery does not require it.

Recovery makes only `GET /jobs/<jobId>/result`, with the capability in the fixed
`x-arcanos-job-read-token` header. It never repeats the generation POST, replaces
the job, invokes a provider, or refreshes credentials. Each foreground process
reads its own accepted jobs sequentially. Each production recovery GET runs in
one short-lived Python helper using the existing Requests transport, with a
two-second elapsed deadline including startup and result acquisition. Cancellation
terminates and reaps that helper, including blocked DNS, TLS, header and body reads.
The helper also has its own hard lifetime in case the foreground crashes. Native
per-job ownership keeps answers in the submitting console, even when two consoles
share a stored session ID. One process leader adopts orphaned work after its owner
exits or dies. The shared protected snapshot retains the eight-context limit.
Per-job backoff starts at one second and reaches 30 seconds while pending or
60 seconds after transient read failures. Shutdown cancels the active helper and
joins the recovery worker. A cancelled or deadline-expired read keeps the original
protected job for a later same-job attempt; it does not commit or display a late
result. Responses are bounded to 512 KiB and the anonymous request pipe to 4 KiB;
oversized input fails closed. Job/writing credentials travel only through that
pipe, never command arguments, environment variables or temporary files. The
helper retains Requests' TLS verification, configured CA and proxy behavior, and
loads only resolved installed transport libraries without daemon startup hooks.
It performs one GET with no redirect or retry, exits after each read, and is not
a persistent service. Ordinary API requests keep their existing transport.
It does not enable daemon command polling, actions, self-healing, or a Windows
service. The terminal editor preserves unfinished input while answers appear;
automatic delivery does not start speech over active input.
If optional editor setup fails, ordinary input and manual recovery remain available
with automatic terminal delivery disabled. A failure after editing begins exits
cleanly for a restart; partial input is never submitted through another reader.

Pending coordinates are stored under `Config.DATA_DIR/conversation-recovery/` in
a current-user Windows DPAPI snapshot with restricted filesystem permissions.
Only ciphertext reaches the replacement file or disk; atomic write-through
replacement protects interrupted updates. The snapshot is bounded to eight
records and 2 MiB, with a 128 KiB question limit. It contains the original question,
session correlation, accepted job/capability, authenticated backend fingerprint,
timestamps, and recovery state. Capabilities never enter URLs, prompts, ordinary
SQLite/JSON history, logs, or memory backups. Corruption, another Windows user,
or a different backend/credential identity fails closed without generating work.

On the next normal launch, including after a Windows restart, the CLI restores
valid protected records and resumes same-job reads. A new process instance ID
does not invalidate legitimate recovery. Stored session IDs identify the original
conversation and do not grant server authentication. Missing protected storage
disables restart recovery; a still-running process retains the existing guarded
manual fallback. `CONVERSATION_RECOVERY_ENABLED=false` turns automatic recovery
off. Core mode then requests no job, so `/resume` normally has nothing to read; the
other modes keep it. No plaintext migration or replacement generation is attempted when
old process-only state or protected data is unavailable.

Before display, approved question/answer text, authoritative available usage,
and one durable completion audit event commit together in the existing SQLite
history database. The originating backend/job hash is the unique delivery key.
Normal history and statistics merge those rows with legacy JSON history without
mirroring or double-counting them. Receipt flags protect display and audit replay;
usage hydration charges each committed receipt once in the current process and
to its recorded day/hour. Withheld output is stored as empty text with a withheld
audit event. Recovery receipts are bounded to 2,048 rows and 64 MiB of logical
payload; displayed receipts remain for at least eight days. Lifetime totals survive
receipt pruning. Capacity or persistence failures retain pending work for a later
safe attempt.

Private recovery SQLite connections and read-only schema probes use a 250 ms
lock wait so database contention releases the recovery worker promptly. Other
history callers retain their existing five-second lock wait. A failed connection
setup closes its native handle before propagating the storage error.

Clearing history removes acknowledged question, answer and session text from the
active SQLite rows, including directly answered turns, while retaining non-content
replay, usage and audit receipts.
Unacknowledged answers are hidden and remain available until display acknowledgement,
then their cleared text is removed. This is logical deletion: SQLite pages, WAL
files, independent backups and prior terminal output can retain earlier bytes.
The legacy JSON-only `Memory.export_backup` helper does not include SQLite turns
or their totals and is not a complete history or recovery backup.

Original generation attempts reserve hourly request capacity before dispatch,
including accepted pending work; pending does not charge tokens, cost or completed
history. Protected pending admissions are restored within their original hour.
Completion consumes the reservation once and charges only authoritative available
usage. Work rejected locally before dispatch refunds its reservation; uncertain
or failed dispatched attempts retain their hourly admission. These remain local
CLI limits rather than a distributed backend admission policy.

Terminal output and SQLite cannot commit atomically. A crash after output starts
but before its display receipt commits can repeat terminal text after restart.
It does not duplicate generation, durable conversation turns, or accounting.
The reverse boundary can lose a queued terminal write after its receipt commits;
the approved answer remains in normal history. Successful display is acknowledged
before protected recovery records are removed.

Pending, failed, cancelled, expired, unavailable, and inaccessible results do not
become completed conversations. A matching completed job with unusable stored
output ends with an explicit error. A malformed transport response or a result
for another job retains recovery of the original job. Missing or malformed
capabilities fail closed.
The backend deliberately uses the same `not_found` response for denied job reads
and missing results, so the CLI cannot distinguish an invalid capability from a
removed or inaccessible job. A completed result must still pass the ordinary
answer-validation and credential-redaction rules. Empty nested result objects
and incomplete provider output are not answers. During normal operation, an
accepted answer is displayed once and saved with its original question; repeated retrieval does not duplicate
generation or conversation turns. Other questions keep separate continuation
contexts. Result reads do not renew FULL trust or authorize actions, and existing
confirmation and action-policy checks remain in force.
Usage and cost come only from the retrieved result's available metadata; missing
provider accounting is not proof of zero billed usage.
Completed usage recorded after midnight resets the previous day's counters
before adding the retrieved usage, without requiring another admission check.
Transient backend/storage failures retain the original job and back off. A
completed backend row whose output was never retained reports an unavailable
answer; recovery cannot reconstruct it. Committed results survive backend process
restart while retained. Default completed GPT retention is 24 hours, failed
retention six hours, and cancelled retention one hour. The existing server worker
may retry a stale execution under its own durable-job policy; read-only recovery
does not change that policy or establish a universal exactly-once provider guarantee.

Typed async query and job-result operations retain their existing pending and
result contracts. Their job-specific bearer capability is an authorization
credential; the local instance binding does not add server-side tenant ownership.
See the [dated continuation investigation](../docs/audits/incidents/2026-11-05/daemon-conversation-continuation/README.md)
for the incident evidence and its limits.

## Built-in CLI commands

- `/open <path>`: print a file
- `/auto <name>`: run an automation with approval per step
- `/history` or `/patchlog`: show recent patches and rollback IDs
- `/rollback <rollback_id>`: restore files from backups
- `/audit export <path> [--all]`: export audit history as JSON
- `/clear`: remove conversation text, but keep audit records of actions
- `/intents`: show the last detected proposals
- `/resume [jobId]`: optionally list retained conversations or read one accepted result once; automatic Windows recovery runs without it
- `/dryrun on|off`: proposal-only mode
- `/safemode on|off`: block patch/command execution until disabled
- `/feedback <rollback_id> <rating 1-5> <note...>`: record patch feedback

## Native Windows local-action acceptance

The opt-in acceptance runner launches real Windows console processes and
loopback HTTP fixtures. Run it from a clean source checkout without operator
`.env` files, using Windows Python 3.11, Git, PowerShell, and the daemon's
installed development dependencies:

```powershell
python daemon-python/scripts/run_windows_local_action_acceptance.py --output C:\Temp\arcanos-local-acceptance-new
```

The output must be a new directory outside the source checkout. All mutation
targets are separate standalone disposable Git repositories. Synthetic profiles,
SQLite databases, backups, logs, and credentials stay under that directory.
The receipt records the tested commit, fixture hashes, native process and HTTP
observations, recovery state, and cleanup. Dirty source snapshots and partial
`--parts` runs cannot produce an aggregate exact-head PASS.

Real CLI entry-point, HTTP, Git, and injected fault-path evidence are labeled
separately. The Python socket observer rejects non-fixture connections; selected
native commands are fixed local workloads, not an operating-system network
sandbox. Linux/container checks and ordinary mocked regressions remain separate
evidence. Elevated/UAC acceptance is not run. No production backend or provider
credential is used.

The native Windows Express acceptance below uses the activated daemon development
environment, the actual public CLI, and real registry, system-state, heartbeat,
and confirmation routes. Run from a clean checkout without operator `.env` files:

```powershell
$env:PYTHON_EXECUTABLE = python -c "import sys; print(sys.executable)"
node scripts/run-jest.mjs --runTestsByPath tests/daemon-registry-python-http.e2e.test.ts tests/system-state-http-boundary.test.ts --coverage=false --runInBand
```

The native group requires Windows; the original direct-client registry matrix
remains cross-platform. Provider dispatch and physical speech are synthetic;
confirmation challenges are seeded through the real pending-action store because
the canonical GPT route does not produce daemon challenges. Authentication,
confirmation consumption, replay checks, queue mutation, and client trust logic
remain real. Queued fixture actions are inert, with background polling disabled.

## Core client acceptance

These cases send questions through the daemon's own transport to the real
router, operator dispatcher, Core and Trinity. On Windows they also drive the
real console, protected storage, SQLite history and restarts. Provider replies
and job rows are synthetic, so they prove routing, contracts and delivery, not
model quality.

```powershell
$env:PYTHON_EXECUTABLE = (Resolve-Path daemon-python\.venv\Scripts\python.exe).Path
node scripts/run-jest.mjs --runTestsByPath tests/daemon-core-client-http.e2e.test.ts --coverage=false --runInBand
```

Linux CI runs the transport cases and skips the Windows console cases.
The [Windows CI job](../docs/CI_CD.md#native-windows-verification-scope)
runs both sets on the exact PR revision and records all nine console results
in `receipts.core.jest`. For a local rerun, use a Windows checkout without
operator `.env` files.

## Isolated Windows daemon validation

The `daemon-windows` validation profile runs the native CLI in a disposable
profile against the existing isolated validation lane. The
[provider-free procedure](../docs/LIVE_VALIDATION.md#windows-daemon-profile-for-pr-1618)
checks direct delivery, conversation history at the CLI boundary, and automatic
same-job recovery after HTTP 202. It verifies the pre-dispatch spend guard
before any separately approved paid run.

On PR #1618 commit 6a2db4150c679a5a49c948a8a154908442efab2d, the
isolated local runtime delivered two real OpenAI answers through the native
Windows CLI. The CLI displayed the direct answer and recovered the original
HTTP 202 job. It saved one turn for each answer and cleared the pending entry.
The run used 5 generation requests, 7,078 input tokens and 549 output tokens.
It took 52 seconds with zero generation retries and an estimated cost of
USD 0.030426. The local relay provided job admission and registry fixtures.

The [local restart and long-delivery procedure](../docs/LIVE_VALIDATION.md#local-windows-restart-and-long-delivery)
checks whether the same isolated CLI profile can recover a long answer after
its process exits. Use the provider-free rehearsal before authorizing the
single live request. Rejected answers produce a terminal job error for the
restarted console. The daemon reports that failure, retires the protected
pending entry, and records no completed answer. Transport failures and misbound
results still follow the existing guarded recovery rules.

The local validation receipt records the rejecting stage, criterion, section
counts, text lengths, and marker flags. It carries no rejected answer text.
The earlier paid long-response receipt retained only the generic adapter code,
so it cannot establish which output check rejected that particular answer.
Production authentication, registration, heartbeat, and generation require
separate checks against the deployed backend.

## Live backend acceptance

Use a separate Windows profile for testing. Record the source revision, the
backend web and worker revisions, and the target environment. Keep credentials
in protected configuration and isolate the memory, pending jobs, audit records,
and logs from the normal profile. Check HTTPS health, the registry with the
daemon credential, and system state with the read-scoped control-plane
credential. Heartbeat registration writes backend state. Use an authorized
instance and record heartbeat acceptance separately from registry access.

For paid chat, agree on the exact target, cases, generation submission limit,
retry policy, and cost ceiling before submitting prompts. Verify that the
target enforces the ceiling before provider dispatch, including downstream
stages and retries. Public HTTP admission counts requests and cannot enforce
a provider spend ceiling. See [the backend admission contract](../docs/ARCHITECTURE.md#dual-lane-routing).

Prepare a fresh session with these cases in order:

| Case | Evidence to capture |
| --- | --- |
| Basic question | Ask for a short explanation of why the Moon has phases. Record whether a complete answer appears. |
| Follow-up | Ask how the preceding explanation accounts for a half-lit Moon. Check that the same conversation supplies the reference. |
| Reasoning | Give a small decision problem with conflicting constraints and ask for a recommendation, trade-offs, and one uncertainty. Check the answer against all constraints and use backend stage evidence when available. |
| Long answer and continuation | Ask for a short, multi-section guide on a benign topic with a final marker. Check the terminal text and the marker. For an accepted job, use a real Windows terminal, not a pipe, with `BACKEND_TOKEN`, usable protected storage, automatic recovery enabled (`CONVERSATION_RECOVERY_ENABLED=true`, the default) and the coding loop disabled (`AGENTIC_ENABLED=false`, the Core default), and a backend with PostgreSQL, `ARCANOS_JOB_READ_CAPABILITY_SECRET` and a running worker. Apart from `BACKEND_TOKEN`, conversation does not need these conditions; they belong to this test. Then HTTP 200 means that the answer was ready in time, and 202 that it follows automatically. Record the actual HTTP status. |
| Restart or interruption | Use an accepted job from the preceding case. Interrupt only the isolated client's result reads, restart it, and verify one delivered answer or an explicit terminal error for the original job. Check there was one generation submission and no local fallback. |

Use the provider-free native suite for actual filesystem changes, sandbox
denials, confirmation, rollback, audit, and process cleanup in disposable
repositories. Keep those results separate from deployed conversation evidence.

## Troubleshooting

- Startup reports `Invalid configuration`: set the named `BACKEND_URL` or `BACKEND_TOKEN`. A mode that can use a local model also requires `OPENAI_API_KEY`.
- A question ends without an answer: see [what the console reports](#what-the-console-reports).
- Daemon registry/heartbeat/command auth failure: verify the same valid
  `ARCANOS_DAEMON_ACCESS_TOKEN` is configured on the backend and daemon. A 401
  does not refresh `BACKEND_TOKEN`; a backend 503 indicates missing, invalid, or
  colliding server configuration.
- Other backend route failure: verify `BACKEND_URL`, backend health,
  `BACKEND_TOKEN`, and the configured GPT ID.
- `410 Gone` from an old ask-style route: move writing calls to `/gpt/<gpt-id>`.
- System-state failure: verify the dedicated token and GET route. Server token/principal
  configuration unavailable returns 503; invalid bearer returns 401; missing read scope
  returns 403; POST confirmation is a separate requirement. A successful GPT response
  does not prove control-plane configuration or authorization.
- Patch application failure: verify the repository is a Git worktree and that patch paths are valid.
- Debug-server `401`: configure one supported authentication method and send the matching header.
- Unexpected `arcanos` behavior: check which executable resolves on `PATH`, then use one of the unambiguous invocations above.

## References

- [Repository overview](../README.md)
- [TypeScript CLI](../docs/CLI_OVERVIEW.md)
- [Configuration](../docs/CONFIGURATION.md)
- [Protocol and schemas](../docs/SCHEMA_PROTOCOL_GUIDE.md)
- [Backend/CLI contract](../contracts/backend_cli_contract.v1.json)
