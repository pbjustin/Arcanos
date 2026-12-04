# TypeScript Arcanos CLI Overview

## What the Arcanos CLI is

Arcanos includes a TypeScript CLI package (`@arcanos/cli`) that provides a stable command-line surface for talking to the Arcanos backend and protocol runtime. It ships two executable names:

- `arcanos`
- `arcanos-protocol`

Both binaries point at the same entrypoint and command parser. The standard command mode is optimized for day-to-day operator workflows (`ask`, `plan`, `status`, etc.), while the `protocol` subcommand mode gives direct access to protocol-level requests for automation/integration use cases. 

The Python daemon package in `daemon-python/` can also install a binary named `arcanos`. Which executable runs depends on the active environment and `PATH`. When both packages are installed, use an unambiguous invocation:

```bash
# TypeScript CLI, after npm run build:packages
arcanos-protocol --help
node packages/cli/dist/index.js --help

# Python daemon CLI
python -m arcanos.cli
```

The Python interactive-agent behavior is documented in the [daemon guide](../daemon-python/README.md).

## Backend connection and credentials

Set `--base-url` or `ARCANOS_BACKEND_URL` when the backend is outside the
default `http://127.0.0.1:3000`. Use a trusted HTTPS origin for a remote backend.
The TypeScript CLI reads the following credentials from its process environment.

| Command | Credential |
| --- | --- |
| `diagnostics`, with or without `--root` | `ARCANOS_GPT_ACCESS_TOKEN` with `diagnostics.read` |
| `logs --recent` | `ARCANOS_GPT_ACCESS_TOKEN` with `logs.read_sanitized` |
| `inspect self-heal` | `ARCANOS_CONTROL_PLANE_ACCESS_TOKEN` with `arcanos:read` |
| `job-status`, `job-result` | `ARCANOS_JOB_READ_TOKEN` set to the capability issued for that job |

Writing commands use the configured `/gpt/:gptId` route. The CLI's writing
commands send no environment-sourced bearer; use an approved authenticated
client if the target write route requires one. `status` and `workers` use
public aggregate endpoints. See the [API guide](API.md) for route requirements.

---

## What it can do

### 1) Submit prompt tasks to Arcanos (`ask`)

```bash
arcanos ask "Draft a contributor welcome message"
```

- Builds a `task.create` protocol request and adapts it to a writing call at
  `/gpt/{gptId}`. The CLI prints backend text when available.

### Submit or wait for a writing job

```bash
arcanos query --gpt arcanos-core --prompt "Draft a contributor welcome message"
arcanos query-and-wait --gpt arcanos-core --prompt "Draft a contributor welcome message"
arcanos generate-and-wait --gpt arcanos-core --prompt "Draft a contributor welcome message"
```

- `query` sends the `query` action. Capture the original response with `--json`
  when you need a job-read capability for a later invocation.
- `query-and-wait` sends the `query_and_wait` action. Core runs it inline.
  Non-Core routes can return a pending job after a bounded server wait.
- `generate-and-wait` requests asynchronous execution with a bounded server
  wait. Continue any accepted generic job using its original ID and read capability.

### Fast prompt generation (`generate`)

```bash
arcanos generate --gpt arcanos-core --prompt "Generate a prompt for a launch email" --mode fast
arcanos generate --gpt arcanos-core --prompt "Generate a large prompt pack" --mode orchestrated
arcanos generate --gpt arcanos-core --prompt "Generate a prompt for a launch email" --mode fast --json
```

- `--mode fast` sends `executionMode: "fast"` and requests an inline response.
  The backend determines eligibility and can route through orchestration.
- `--mode orchestrated` sends `executionMode: "async"` and preserves queue/orchestration behavior.
- Output includes local latency and route-decision details; JSON mode places them under `diagnostics`.
- Keep queued response output private. The response envelope can contain the
  capability required for a later job read.

### 2) Generate implementation plans (`plan`)

```bash
arcanos plan "Add a runtime metrics endpoint"
```

- Sends a protocol `plan.generate` request.
- The prompt is wrapped with plan-focused instructions before being sent to backend GPT.

<a id="3-queue-execution-work-exec"></a>

### 3) Create an execution scaffold (`exec`)

```bash
arcanos exec "Apply the approved patch"
```

- Sends `exec.start` with a deterministic task id.
- Prints execution id and status (for example, `Execution queued: exec-... (queued)`).
- This is an in-memory protocol state scaffold, not a durable backend job or
  evidence that a command or patch executed. Both
  `packages/cli/src/dispatcher.ts:handleExecStart` and Python
  `protocol_runtime/handlers.py:_handle_exec_start` record queued state without
  invoking an executor. Separate CLI invocations do not retain that process-local
  state. Use the [Local Agent capability bridge](LOCAL_AGENT_CAPABILITY_BRIDGE.md)
  for implemented, authorized repository execution.

### 4) Inspect runtime status (`status`)

```bash
arcanos status
```

- Sends `context.inspect` and `daemon.capabilities` protocol requests.
- Also reads backend `/status` + `/health` snapshots.
- Returns a compact summary with health, cwd, and supported command count.

### 5) Inspect worker fleet health (`workers`)

```bash
arcanos workers
```

- Calls the aggregate, `no-store` backend worker-health projections
  (`/workers/status` and `/worker-helper/health`).
- Useful for quick operational checks.

### 6) Inspect GPT diagnostics (`diagnostics`)

```bash
arcanos diagnostics --gpt arcanos-core
arcanos diagnostics --gpt arcanos-core --root --json
```

- Both forms call `POST /gpt-access/diagnostics/deep`. `--root` changes the
  report focus; both forms require the scoped GPT Access bearer.

### 7) Read async job state (`job-status`, `job-result`)

```bash
arcanos job-status <job-id>
arcanos job-result <job-id>
```

- Reads `GET /jobs/:id` and `GET /jobs/:id/result` directly.
- These commands do not route job lookups through `/gpt/{gptId}`.
- Independent lookups require the matching `jobReadToken` returned when the
  job was created. Set it transiently as `ARCANOS_JOB_READ_TOKEN`; the client
  validates it and sends it only as `x-arcanos-job-read-token`.
- The higher-level query client preserves the returned token automatically
  while it polls the same job. Do not put a token in the job URL, command
  history, logs, or a shared backend environment.
- Generic reads are `no-store` and cover eligible `gpt` and `ask` jobs. A missing
  or invalid token is deliberately indistinguishable from a missing job. Private
  Core MCP jobs use the [owned Core result tool](ARCANOS_MCP_SERVER.md).

### 8) Read recent self-heal/runtime events (`logs --recent`)

```bash
arcanos logs --recent
```

- Sends `POST /gpt-access/logs/query` and reports the recent runtime event count.
- Currently supports only `--recent` form.

### 9) Inspect self-heal state (`inspect self-heal`)

```bash
arcanos inspect self-heal
```

- Calls `/status/safety/self-heal` and summarizes status.
- Reads the exact `ARCANOS_CONTROL_PLANE_ACCESS_TOKEN` from the CLI process
  environment and sends it as a bearer credential. It does not fall back to GPT
  Access, generic backend, or automation credentials.
- Sends that credential only to an explicit HTTPS origin or to exact HTTP
  loopback (`localhost`, `127.0.0.1`, or `::1`) and rejects redirects so the
  bearer cannot be forwarded to a different origin.
- Currently supports only the `self-heal` subject.

### 10) Run implementation doctor check (`doctor implementation`)

```bash
arcanos doctor implementation
```

- Dispatches protocol `tool.invoke` with tool id `doctor.implementation`.
- Returns doctor status summary.
- Requires the default `python` transport.

### 11) Dispatch raw protocol commands (`protocol`)

```bash
arcanos protocol exec.status --payload-json '{"executionId":"exec-123"}'
```

- Validates command id against the protocol command registry.
- Builds/validates a full protocol request envelope.
- Dispatches over configured transport and emits deterministic JSON.

---

## Global CLI options

Most commands support these global flags:

- `--json` → deterministic JSON output envelope
- `--base-url <url>` → backend base URL (default: `ARCANOS_BACKEND_URL` or `http://127.0.0.1:3000`)
- `--session-id <id>`
- `--project-id <id>`
- `--environment <workspace|sandbox|host|remote>`
- `--cwd <path>`
- `--shell <name>`
- `--python-bin <path>`
- `--transport <python|local>`

---

## Transport model

Arcanos CLI supports two protocol transport strategies:

- `python` (default): spawns `python -m arcanos.protocol_runtime` in `daemon-python`
- `local`: dispatches to the local in-process TypeScript protocol dispatcher

The Python subprocess transport has a 30-second default deadline and a 2 MiB
combined stdout/stderr limit. Programmatic callers may configure positive
integer bounds up to hard ceilings of 120 seconds and 8 MiB. Deadline or output
overflow rejects immediately with a fixed error that excludes captured child
output, then requests bounded process-tree cleanup. POSIX uses the detached
process group; Windows asynchronously invokes fixed `taskkill.exe /T /F` and
falls back to direct-child termination if tree-wide cleanup cannot be
confirmed. That Windows fallback is explicitly best-effort for descendants.

`--transport local` selects the in-process protocol dispatcher; it is not an
offline switch for every command. `ask`, `plan`, generation, status, and other
HTTP commands can still call the configured backend through
`packages/cli/src/client/backend.ts`. A direct `protocol context.inspect`
invocation with local transport is an offline example.

The local dispatcher intentionally omits Python-only schema introspection and repository tool execution. These operations require `--transport python`:

- `doctor implementation`
- protocol command `tool.describe`
- protocol command `tool.invoke`

The CLI fails fast with an explicit transport error if one of these is requested with `--transport local`.

---

## Output model and exit codes

- Human mode: prints concise human-readable text.
- JSON mode (`--json`): prints deterministic, key-sorted JSON.
- Exit code `0`: command succeeded (`response.ok === true`).
- Exit code `1`: protocol/runtime failure, validation error, or CLI parsing error.

---

## Command surface (quick reference)

```text
arcanos ask <prompt> [--json]
arcanos generate --gpt <gpt-id> --prompt <prompt> [--mode fast|orchestrated] [--json]
arcanos query --gpt <gpt-id> --prompt <prompt> [--json]
arcanos query-and-wait --gpt <gpt-id> --prompt <prompt> [--timeout-ms <ms>] [--poll-interval-ms <ms>] [--json]
arcanos diagnostics --gpt <gpt-id> [--root] [--json]
arcanos generate-and-wait --gpt <gpt-id> --prompt <prompt> [--timeout-ms <ms>] [--poll-interval-ms <ms>] [--json]
arcanos job-status <job-id> [--json]
arcanos job-result <job-id> [--json]
arcanos plan <prompt> [--json]
arcanos exec [<prompt>] [--json]
arcanos status [--json]
arcanos workers [--json]
arcanos logs --recent [--json]
arcanos inspect self-heal [--json]
arcanos doctor implementation [--json]
arcanos protocol <command> --payload-json '{}'
```

---

## Typical workflows

### Operator: fast status + logs check

```bash
arcanos status
arcanos workers
arcanos logs --recent
```

### Prompt-first development loop

```bash
arcanos ask "Propose safe refactor for command router"
arcanos generate --gpt arcanos-core --prompt "Generate a prompt for a migration checklist" --mode fast
arcanos plan "Implement the approved refactor"
```

These commands request generated text. They do not apply the resulting plan.
Worker health and other operational observations use the structured commands
above, not `ask` prompts.

### Automation/integration

```bash
arcanos protocol context.inspect --payload-json '{"includeProject":true,"includeAvailableEnvironments":true}' --transport local
```

Use `--json` for machine parsing in scripts/CI.

---

## Scope and current constraints

- `logs` currently supports only `--recent`.
- `inspect` currently supports only `self-heal`.
- `doctor` currently supports only `implementation`.
- `doctor implementation`, `tool.describe`, and `tool.invoke` require the Python transport.
- Unknown commands or invalid flags fail fast with explicit CLI errors.

## References

- [Python daemon](../daemon-python/README.md)
- [Workspace packages](WORKSPACE_PACKAGES.md)
- [Protocol and schemas](SCHEMA_PROTOCOL_GUIDE.md)

