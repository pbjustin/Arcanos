# Arcanos MCP Server

## Overview

This guide covers the generic operator server and the dedicated private Core
resource. For the other independent ChatGPT resources and their installation
status, see the [integration inventory](chatgpt-migration/INVENTORY.md).

Arcanos exposes Model Context Protocol (MCP) over two transports:

1. HTTP streamable transport: `POST /mcp` in `src/routes/mcp.ts`
2. Local stdio transport: `src/mcp/mcp-stdio.ts`

Current tool registration is split across `src/mcp/server/index.ts`, `jobTools.ts`, `controlPlaneTools.ts`, `dagTools.ts`, and `actionPlanTools.ts`.

Routing boundary:

- `POST /mcp` is the explicit MCP control-plane transport.
- `POST /gpt/:gptId` is the writing plane and never infers an MCP tool call from prompt text.
- `gpt.generate`, `trinity.query`, `arcanos.run`, and `trinity.query_finetune` are MCP tools that intentionally enter writing capabilities.
- `jobs.status` and `jobs.result` read existing GPT job state by `jobId`; they do not enter Trinity or create writing work.

The operator job handlers accept a nonblank `jobId` and read eligible jobs by
ID under the operator transport's credentials. They enforce neither the
public `/jobs/*` read capability nor a per-job requester check. Keep this
catalog within the operator trust boundary. Both tools conceal protected
`local-agent` and private Core jobs with the same `ERR_NOT_FOUND` returned for
an unknown ID. Local Agent continuation uses the authenticated
[`/gpt-access/jobs/result`](gpt-access-gateway.md) flow. Private Core
continuation uses [`getCoreJobResult`](#private-core-resource). See
[job handlers](../src/mcp/server/jobTools.ts) and
[job access tests](../tests/mcp-job-tools.test.ts).

These operator reads can expose lifecycle metadata for other retained jobs.
The generic projection withholds unmaterialized protected Booker output. Use
the [dedicated Booker result tool](chatgpt-migration/booker/README.md#resource-and-tool-contract)
for that OAuth workflow. See the [shared result projection](../src/shared/gpt/gptJobResult.ts).

## HTTP request flow

For `POST /mcp`:

1. The exact HTTP transport pre-parses `application/json` before the broad
   application JSON parser, using the strictest of `JSON_LIMIT`,
   `MCP_HTTP_BODY_LIMIT`, and the hard 1 MiB decoded-body ceiling.
2. Per-client and per-credential rate limits allow 300 requests per 15 minutes.
3. `mcpAuthMiddleware` verifies the bearer token and optional origin allowlist.
4. `buildMcpRequestContext(req)` creates request-local context, including request/trace identifiers, runtime budget, optional session ID, and an optional fixed ActionPlan requester principal.
5. A fresh MCP server and streamable HTTP transport are built for the request.
6. `runWithMcpRequestContext(...)` binds the context with `AsyncLocalStorage`.
7. The MCP SDK handles the JSON-RPC payload.

`MCP_HTTP_BODY_LIMIT` may lower but cannot raise either `JSON_LIMIT` or the
1 MiB maximum. The limit counts the decoded entity, so compressed JSON that
inflates beyond the effective bound is rejected. An oversized body returns HTTP `413` with fixed
`MCP_REQUEST_TOO_LARGE` JSON before safety, authentication, context, server, or
transport work. Malformed and non-JSON media behavior remains unchanged. The
route disables response caching and rejects `GET /mcp` with `405` and
`Allow: POST`.

This cap bounds per-request JSON allocation, including chunked requests without
`Content-Length`. It does not move authentication ahead of parsing or provide a
slow-upload timeout; those are separate admission concerns.

## Stdio flow

The stdio entrypoint:

1. redirects console logging to `stderr` to protect stdout MCP frames
2. builds one stdio MCP context
3. creates the server and connects `StdioServerTransport`
4. accepts an optional session ID from `--sessionId`, `--session-id`, `MCP_SESSION_ID`, or `ARCANOS_SESSION_ID`

Requester-owned ActionPlan tools are HTTP-only and are not advertised by the stdio transport.

## Security and guardrails

### HTTP authentication and origin policy

- `MCP_BEARER_TOKEN` is mandatory for HTTP MCP.
- The request header must be `Authorization: Bearer <token>`.
- Credential comparison is timing-safe.
- If `MCP_ALLOWED_ORIGINS` is configured, a browser `Origin` must match that allowlist.

### Requester-owned ActionPlans

The safe ActionPlan catalog is registered only when all of the following are true:

- transport is authenticated HTTP
- `MCP_BEARER_TOKEN` is valid
- `ACTION_PLAN_MCP_REQUEST_PRINCIPAL_ID` is configured as the fixed requester identity bound to that bearer credential

The principal ID must begin with an alphanumeric character and contain only alphanumerics plus `.`, `_`, `:`, or `-` (maximum 128 characters).

The exposed requester-owned tools are:

- `plans.create`
- `plans.list`
- `plans.get`
- `plans.execute`
- `plans.get_execution`
- `plans.get_execution_result`

Legacy plan lifecycle tools (`plans.approve`, `plans.block`, `plans.expire`, and `plans.results`) and all `agents.*` tools are intentionally filtered from registration. Do not build clients against those hidden names.

### Confirmation nonce flow

When `MCP_REQUIRE_CONFIRMATION=true`, a confirmation-gated call follows this flow:

1. Call the tool without a nonce.
2. Receive `ERR_CONFIRM_REQUIRED` (or `ERR_CONFIRM_INVALID`) and a newly issued nonce.
3. Retry the same tool and payload with `confirmationNonce`.
4. The server verifies that the nonce matches the tool, session key, and argument digest.
5. The nonce is consumed after successful verification and expires after `MCP_CONFIRM_TTL_MS` (default 60 seconds).

Current confirmation-gated tools:

- `dag.run.create`
- `dag.run.cancel`
- `plans.execute`
- `rag.ingest_url`
- `rag.ingest_content`
- `research.run`
- `memory.save`
- `memory.delete`
- `modules.invoke`
- `ops.control_plane` when the requested operation requires approval

### Destructive exposure

`MCP_EXPOSE_DESTRUCTIVE=false` does not remove every registered tool name. Registered handlers enforce the flag when called:

- `memory.delete` returns `ERR_DISABLED`.
- approval-requiring `ops.control_plane` calls return `ERR_DISABLED`.
- `plans.execute` returns top-level `ERR_GATED` with `details.category` set to `ACTION_PLAN_EXECUTION_PROTOCOL_DISABLED`.

Legacy destructive plan handlers are absent entirely because legacy `plans.*` registrations are filtered. `dag.run.cancel` is confirmation-gated but does not use `MCP_EXPOSE_DESTRUCTIVE`.

### `modules.invoke` allowlist

`modules.invoke` is deny-by-default and requires a matching `MCP_ALLOW_MODULE_ACTIONS` entry (`module:action` or `module:*`). The same allowlist gates GPT Access capability runs. Keep entries narrow.

## Current tool catalog

Except for the conditional HTTP-only ActionPlan tools described above, the server registers the following catalog.

### Writing tools

- `gpt.generate`
- `trinity.query`
- `arcanos.run`
- `trinity.query_finetune`

`trinity.query_finetune` retains its compatibility name and description. Its
handler resolves the executing service's selected final authority through
the [shared model policy](CONFIGURATION.md#trinity-and-clear-model-lanes).

### Policy, jobs, and control plane

- `clear.evaluate`
- `jobs.status`
- `jobs.result`
- `control_plane.invoke`
- `ops.health_report`
- `ops.control_plane_capabilities`
- `ops.control_plane`

### DAG orchestration

- `dag.capabilities`
- `dag.run.create`
- `dag.run.latest`
- `dag.run.get`
- `dag.run.wait`
- `dag.run.trace`
- `dag.run.tree`
- `dag.run.node`
- `dag.run.events`
- `dag.run.metrics`
- `dag.run.errors`
- `dag.run.lineage`
- `dag.run.verification`
- `dag.run.cancel`

`dag.run.create` reports process-local admission overload as
`ERR_UNAVAILABLE` with `reasonCode: DAG_RUN_CAPACITY_EXCEEDED` and
`retryAfterSeconds`. `dag.run.cancel` returns the accepted
`cancellation_requested` data directly and is idempotent for repeated or
already-cancelled requests. It maps a confirmed missing run to
`ERR_NOT_FOUND`, complete/failed runs to `ERR_CONFLICT` with
`RUN_NOT_CANCELLABLE`, and remote ownership or unavailable/corrupt control
state to `ERR_UNAVAILABLE` with `DAG_RUN_OWNED_ELSEWHERE` or
`DAG_RUN_CANCELLATION_UNAVAILABLE` plus retry metadata.

### RAG and research

- `rag.ingest_url`
- `rag.ingest_content`
- `rag.query`
- `research.run`

`research.run` uses the shared inclusive research bounds before any research
work begins. The supplied `topic` may have at most 500 JavaScript
`String.length` units. `urls` may contain at most 10 supplied entries, each raw
URL string may have at most 2,048 JavaScript `String.length` units, and all raw
URL strings together may have at most 16,384 such units. Entries are counted
before filtering, so blank, duplicate, and syntactically invalid entries consume
the same entry and aggregate budgets as other entries. Metadata is excluded
from the URL aggregate. Tool-schema failures remain bad requests, and typed
central validation failures from `research.run` or `modules.invoke` map to
`ERR_BAD_REQUEST` with category `RESEARCH_REQUEST_INVALID`. Exact research
validation completes before confirmation nonce issuance or consumption.

MCP is syntactically stricter than the other research ingress paths: its tool
schema rejects invalid URL syntax, while HTTP, SDK, and module callers retain
their existing per-source invalid-URL handling. This syntax difference does not
relax the shared count or length bounds. Accepted research topics map to a
deterministic portable-ASCII storage component made from a readable slug and
the full SHA-256 hexadecimal digest, capped at 97 UTF-8 bytes. New writes do not
promise a dual write to legacy topic paths.

### Memory

- `memory.save`
- `memory.load`
- `memory.list`
- `memory.delete`

### Modules

- `modules.list`
- `modules.invoke`

`modules.list` returns the same safe public projection as `GET /registry`; it
does not expose GPT Access-only definitions or executable handlers.
`modules.invoke` remains subject to the deny-by-default module/action allowlist.

## Common MCP error codes

| Code | Meaning |
| --- | --- |
| `ERR_CONFIRM_REQUIRED` | The tool requires a confirmation retry. |
| `ERR_CONFIRM_INVALID` | The nonce is missing, expired, or does not match the tool/session/payload. |
| `ERR_DISABLED` | The registered operation is disabled by deployment policy. |
| `ERR_GATED` | An additional policy gate failed, such as the module/action allowlist or disabled requester-owned ActionPlan execution. Inspect `details.category` for the stable policy category. |
| `ERR_NOT_FOUND` | The referenced resource was not found. |
| `ERR_CONFLICT` | The requested mutation conflicts with current terminal state, such as cancelling a complete or failed DAG run. |
| `ERR_UNAVAILABLE` | Capacity, remote ownership, or required control state is temporarily unavailable; inspect `details.reasonCode` and retry metadata. |
| `ERR_INTERNAL` | An unhandled tool exception was converted to a stable MCP error. |

For example, requester-owned `plans.execute` returns `ERR_GATED` with
`details.category: "ACTION_PLAN_EXECUTION_PROTOCOL_DISABLED"` when destructive
exposure is disabled. The category is not a top-level MCP error code.

## Configuration

| Variable | Default | Notes |
| --- | --- | --- |
| `MCP_BEARER_TOKEN` | none | Required for HTTP MCP authentication. Use a strong token; ActionPlan principal binding also requires it. |
| `MCP_ALLOWED_ORIGINS` | empty | Comma-separated browser origin allowlist. |
| `MCP_HTTP_BODY_LIMIT` | `1mb` | Downward-only decoded JSON limit for exact `POST /mcp`. The effective limit is the strictest of `JSON_LIMIT`, this value, and the hard 1 MiB maximum; larger MCP values clamp, `0` rejects non-empty JSON, and invalid non-empty values fail startup. |
| `MCP_REQUIRE_CONFIRMATION` | `true` | Enables nonce confirmation for the gated tools listed above. |
| `MCP_CONFIRM_TTL_MS` | `60000` | Nonce expiration in milliseconds. |
| `MCP_EXPOSE_DESTRUCTIVE` | `false` | Enables registered destructive/approval-requiring operations that consult this flag. |
| `MCP_ENABLE_SESSIONS` | `false` | Generates MCP transport session IDs in HTTP mode. |
| `MCP_ALLOW_MODULE_ACTIONS` | empty | CSV allowlist for `modules.invoke` and GPT Access capability runs. |
| `ACTION_PLAN_MCP_REQUEST_PRINCIPAL_ID` | none | Fixed requester ID bound to authenticated HTTP MCP; enables requester-owned ActionPlan tools. |

Keep environment defaults synchronized with `CONFIGURATION.md` and `.env.example`.

## Quick HTTP verification

Run these examples only against a confirmed, authorized backend. Writing tools
can invoke providers and persistence; DAG creation enqueues work even when the
goal sounds observational. They are not offline documentation checks. The HTTP
Streamable transport also expects the MCP client's supported response media:
include `Accept: application/json, text/event-stream` when using curl.

List tools:

```bash
curl -X POST http://localhost:3000/mcp \
  -H "Authorization: Bearer $MCP_BEARER_TOKEN" \
  -H "Accept: application/json, text/event-stream" \
  -H "Content-Type: application/json" \
  -d '{"jsonrpc":"2.0","id":"1","method":"tools/list","params":{}}'
```

Call `trinity.query` for writing work (not infrastructure health):

```bash
curl -X POST http://localhost:3000/mcp \
  -H "Authorization: Bearer $MCP_BEARER_TOKEN" \
  -H "Accept: application/json, text/event-stream" \
  -H "Content-Type: application/json" \
  -d "{\"jsonrpc\":\"2.0\",\"id\":\"2\",\"method\":\"tools/call\",\"params\":{\"name\":\"trinity.query\",\"arguments\":{\"prompt\":\"Draft a contributor welcome message\"}}}"
```

Call `jobs.status`:

```bash
curl -X POST http://localhost:3000/mcp \
  -H "Authorization: Bearer $MCP_BEARER_TOKEN" \
  -H "Accept: application/json, text/event-stream" \
  -H "Content-Type: application/json" \
  -d "{\"jsonrpc\":\"2.0\",\"id\":\"3\",\"method\":\"tools/call\",\"params\":{\"name\":\"jobs.status\",\"arguments\":{\"jobId\":\"job_123\"}}}"
```

Create a DAG run after obtaining a nonce from the first call:

```bash
curl -X POST http://localhost:3000/mcp \
  -H "Authorization: Bearer $MCP_BEARER_TOKEN" \
  -H "Accept: application/json, text/event-stream" \
  -H "Content-Type: application/json" \
  -d "{\"jsonrpc\":\"2.0\",\"id\":\"4\",\"method\":\"tools/call\",\"params\":{\"name\":\"dag.run.create\",\"arguments\":{\"goal\":\"Audit the current backend DAG path\",\"confirmationNonce\":\"<nonce-from-first-response>\"}}}"
```

## Troubleshooting

- `MCP_BEARER_TOKEN not configured`: set the token and restart the backend.
- `401 Unauthorized`: verify the exact bearer token and remove accidental whitespace.
- `403 Origin not allowed`: add the browser origin to `MCP_ALLOWED_ORIGINS`.
- ActionPlan tools missing from `tools/list`: use HTTP, configure both bearer and requester-principal variables, and restart.
- `ERR_CONFIRM_REQUIRED` / `ERR_CONFIRM_INVALID`: retry the same tool and unchanged payload with the returned nonce before it expires.
- `ERR_GATED` from `modules.invoke`: add an exact `MCP_ALLOW_MODULE_ACTIONS` entry and restart.
- Expected legacy plan or agent tool is missing: migrate to the requester-owned plan catalog; legacy plan/agent registrations are intentionally unavailable.

## Async bridge guidance

Use `jobs.status` and `jobs.result` only with an existing eligible job ID at
the operator boundary. An inline `trinity.query` response can contain an
answer directly. For an asynchronous caller, use the creation and result pair
from the same [integration](chatgpt-migration/INVENTORY.md). Keep job IDs out
of writing prompts used for retrieval.

## Private Core resource

The opt-in `/chatgpt/core/mcp` resource is a separate stateless Streamable HTTP
JSON-RPC service (`arcanos-core-private`, server version `1.0.0`). It accepts
authenticated POST without transport session IDs and uses the MCP SDK's
supported protocol versions. The SDK regression fixture covers `2025-11-25`.
Frontends other than ChatGPT can also use the stateless version `2026-07-28` at
the same endpoint.
Inputs are closed, a request carries one call, and JSON bodies are bounded to
192 KiB of uncompressed UTF-8. A `sessionId` below is a backend conversation
handle owned by the verified principal.

Discover the exact HTTPS resource, issuer and scopes at
`/.well-known/oauth-protected-resource/chatgpt/core/mcp`. Use an OAuth access
token for that exact scalar audience, issuer, configured owner and one approved
client. ChatGPT has its own client setting, and
[other frontends](CORE_FRONTENDS.md) such as Claude are approved by label.
The base scope is `arcanos:core:query`. The tool list is filtered by verified
permissions and the authenticated frontend's tool availability. Legacy Action,
operator and job-read bearer credentials grant no Core access. The route
authenticates before parsing and declines an `Origin` other than the resource's
own. Configured extra origins apply only to frontends other than ChatGPT. Disabled or misconfigured resources return `404` or
`503`, respectively. A malformed optional frontend configuration leaves an
independently valid ChatGPT registration online with its original defaults.
Invalid or missing credentials return `401` and insufficient base scope returns
`403`, both with an OAuth challenge that lists the configured initial scopes.

A call to an available tool without its scope never reaches a provider or storage.
ChatGPT receives `CORE_PERMISSION_DENIED` with `mcp/www_authenticate` metadata in
an HTTP 200 reply. Other clients receive HTTP `403` with an `insufficient_scope`
challenge that lists the granted and missing scopes. If a verified token for
one of those clients expires before MCP dispatch, HTTP `401` requests renewal
with its previously granted scopes. Those clients can use `writeCoreMemory` only
while an owner approval passkey is registered. Without one, Core does not list it
to them and rejects direct calls before execution, whatever the OAuth scope. See
[deployment settings](CONFIGURATION.md#optional-private-chatgpt-core-resource)
and the [Core migration record](chatgpt-migration/core/README.md) for packaging,
consent and renewal.

| Tool | Input | Scope beyond `arcanos:core:query` | Result and effects |
| --- | --- | --- | --- |
| `coreAsk` | `prompt`, `idempotencyKey`; optional `sessionId`, `answerMode` (`direct` or `explained`), `maxOutputTokens` (integer 1–4096) | Both `arcanos:core:memory:read` and `arcanos:core:memory:write` when using a session | Submits one durable job through provider admission, then waits at most one second for its result. Over MCP 2026-07-28, a call with a malformed envelope, protocol header or request state is refused before admission. |
| `getCoreJobResult` | `jobId` | `arcanos:core:memory:read` for a session-bound job | Read-only, bounded wait up to 20 seconds. Requires the original owner and verifies private job provenance. |
| `startCoreSession` | `idempotencyKey` | `arcanos:core:memory:write` | Creates or replays an empty owned session and returns its `sessionId`. |
| `readCoreMemory` | `sessionId` | `arcanos:core:memory:read` | Returns the explicit notes in the exact owned session, up to 16. |
| `writeCoreMemory` | `sessionId`, `text`, `idempotencyKey`; in ChatGPT also an optional `confirmationToken` | `arcanos:core:memory:write` | In ChatGPT, the first call returns `CORE_CONFIRMATION_REQUIRED` plus a short-lived token and expiration. Retry the exact approved write with that one-use token. For other clients, the call saves nothing and returns `CORE_APPROVAL_REQUIRED` with an `approvalUrl` and `approvalExpiresAt`. The owner approves or denies the note on that [ARCANOS page](CORE_FRONTENDS.md#saving-a-note) with a passkey, and the identical call then returns the result. A successful write returns `sessionId`. |
| `inspectCoreDiagnostics` | `area` (`runtime`, `workers`, `queue`, `overview` or `learning`) | `arcanos:core:diagnostics` | Reads bounded status and aggregate counters for the requested area. |
| `readCoreProductivity` | `view` (`summary` or `focus`) | `arcanos:core:productivity:read` | Reads a bounded projection through an approved exact owner-to-workspace mapping. |

The schema requires lowercase UUIDs for job IDs and confirmation tokens and
64 lowercase hexadecimal characters for session IDs. Idempotency keys have
8–128 ASCII characters and start with a letter or digit. The remaining
characters may also include `.`, `_`, `:`, and `-`. Prompts and notes must be
nonblank and are bounded to 12,000 and 4,000 characters, respectively. For exact
descriptions, validation and structured fields, use the
[registered contract](../src/shared/chatgpt/coreMcpContract.ts) and
[protocol v1 schemas](../packages/protocol/schemas/v1/tools/arcanos-core/contract.schema.json).

Core accepts `maxOutputTokens` as request metadata and includes it in the job
fingerprint. The final provider allowance follows the server's
[Trinity lane and workload policy](TRINITY_PIPELINE.md).

Keep one key for the exact logical generation request. If submission is
uncertain and no response or job ID was received, the portable skill permits
one retry with identical inputs and key. Changing the request with the
same key can return `CORE_IDEMPOTENCY_CONFLICT`. After acceptance, continue
only with `getCoreJobResult` and the same `jobId` under the same OAuth owner.
The skill makes up to three result calls in a turn and preserves the handle
when the result is still pending. A result read never starts inference.

Both job tools return structured `{ok: true, status, jobId, ...}` with
`pending` or `completed`. Only `completed` includes an `answer` and can include
`sessionId` and `continuitySaved`. Unknown, foreign, expired, legacy and
inaccessible session-bound jobs return `CORE_JOB_NOT_FOUND`. Other business
failures are structured `{ok: false, error: {code, message}}` with MCP
`isError: true`. Router-level failures such as `CORE_INPUT_INVALID`,
`CORE_TOOL_UNAVAILABLE` and `CORE_OUTPUT_INVALID` return a sanitized MCP tool
error. The text block repeats the structured reply as JSON. The write
confirmation token appears only in ChatGPT's `structuredContent`. Other clients
receive only the approval link, which approves nothing, in a reply without
`isError`, and their input accepts no `confirmationToken`. Until the owner decides,
the identical call returns the same link. It returns `CORE_APPROVAL_DECLINED` after
a denial, for up to 30 minutes after the request: once Core keeps 256 approvals, a
new request can make it forget one that has ended sooner. After expiry, once Core
has forgotten the approval, or after a restart, it confirms a saved note and
otherwise returns a new link, which needs the owner's passkey again. It returns
`CORE_APPROVAL_UNAVAILABLE` instead of a new link while 16 approvals from that
frontend are waiting, or while all 256 that Core keeps are waiting or approved
without a saved note. Check the result status before presenting an answer. See the
[MCP route](../src/routes/chatgptCoreMcp.ts),
[owned job implementation](../src/services/chatgptCoreJobs.ts) and
[execution tests](../tests/chatgpt-core-execution.test.ts).

## Separate ChatGPT pilot resource

The optional `/chatgpt/mcp` resource is separate from this operator catalog.
It supports only OAuth-authenticated `arcanos_tutor`, with no generic module
invocation, memory or job tools. Do not point a consumer plugin at operator
`/mcp` or copy operator credentials into it. See the
[connection foundation](chatgpt-migration/ARCHITECTURE.md) and
[client support evidence](chatgpt-migration/PLATFORM.md).
