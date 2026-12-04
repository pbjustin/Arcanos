# ARCANOS GPT Access Gateway

The GPT access gateway exposes scoped, authenticated backend/control-plane access under `/gpt-access/*`. It is intentionally separate from `/gpt/:gptId` so protected job creation, job result lookup, runtime inspection, worker status, queue inspection, MCP diagnostics, and sanitized log reads do not enter the public writing route as prompt-shaped requests.

Use environment-specific base URLs in examples:

```bash
export ARCANOS_BASE_URL="http://localhost:3000"
```

PowerShell:

```powershell
$env:ARCANOS_BASE_URL = "http://localhost:3000"
```

For deployed environments, set `ARCANOS_BASE_URL` to that service's HTTPS origin. Do not hard-code production URLs into reusable docs or scripts.

For Custom GPT OpenAPI metadata, the gateway derives the server URL from `ARCANOS_GPT_ACCESS_BASE_URL` first, then `ARCANOS_BASE_URL`, `ARCANOS_BACKEND_URL`, `SERVER_URL`, `BACKEND_URL`, public Railway URL/domain variables, or a local development request origin. Railway PR previews advertise their Railway preview URL variables before inherited production URLs. Non-local request hosts are ignored so public metadata cannot be poisoned by spoofed headers. Set `ARCANOS_GPT_ACCESS_BASE_URL` in stable deployments when the gateway is reached through a public origin.

## Authentication
Generic protected `/gpt-access/*` operations require bearer auth. `/gpt-access/openapi.json` is public metadata so GPT Action import can retrieve the schema. Existing operator/server clients retain their original credential class:

```bash
Authorization: Bearer <ARCANOS_GPT_ACCESS_TOKEN>
```

`ARCANOS_GPT_ACCESS_TOKEN` must be set out of band in the runtime environment or authorized generic Custom GPT Action authentication field. Do not paste the token into chat, source, docs, logs, or shell history. It must not be configured in the protected Backstage Booker or Arcanos Gaming Custom GPT Actions: those surfaces have separate, narrower credentials. Generic `capabilities.read` authorizes capability metadata, not stored Backstage universe content.

`ARCANOS_GPT_ACCESS_SCOPES` is a comma-separated allowlist. `jobs.create`, `capabilities.read`, `capabilities.run`, and `workers.recover` must be listed explicitly before their respective enqueue, discovery, capability-execution, or worker-recovery operation is allowed. If the variable is unset, the remaining recognized scopes receive the compatibility default grant. Capability runs also require the existing `MCP_ALLOW_MODULE_ACTIONS` module-action allowlist and the applicable confirmation gate (`x-confirmed: yes` or a confirmation challenge token); stricter local-agent execution uses its issued challenge only.

### Paired iPhone authentication

The iPhone bootstrap adds a separate device principal and never gives the phone
the operator/server bearer, Local Agent executor credential, or backend secrets.
An already trusted operator creates a five-minute single-use challenge using
`POST /gpt-access/devices/pairing`. The phone submits that token and a random
Keychain installation UUID to `POST /gpt-access/devices/pair`. The server binds
the new device to the trusted operator's existing principal/workspace and the
configured HTTPS device origin. The installation UUID is an identity label;
possession of that UUID alone cannot authenticate a request.

Pairing produces an opaque `agd1.` device credential with 256 bits of random
secret material and a one-hour access lifetime. The challenge uses the distinct
`agp1.` prefix and is consumed atomically. Secret digests, bounded expiry, and
revocation state are server-owned. Neither raw pairing material nor credential
values belong in logs or durable application preferences. The iOS session and
local installation identity are stored only in nonsynchronizing, device-only
Keychain storage.

The device sends its credential as a bearer together with the exact approved
`X-Arcanos-Device-Origin` header. OpenAPI describes operator and device security
separately; the origin header is public binding metadata, not another secret.
All device authorization reads current server state. Missing, malformed,
expired, revoked, wrong-origin, and unavailable-authorization cases fail
closed. A client-side state check never replaces server-side validation.

The maximum client scope set is `jobs.create`, `jobs.result`,
`capabilities.read`, and `capabilities.run`. AI jobs are restricted to
`arcanos-core`. The default capability grant is `git.status`; an operator may
explicitly grant `tests.run`, `patch.preview`, and `patch.apply` as a supported
subset. The server also enforces the deployment's existing scopes,
`MCP_ALLOW_MODULE_ACTIONS`, and Local Agent policy. Devices cannot use queue,
worker, MCP, diagnostic, generic module-alias, executor, or administrative
routes. Capability discovery exposes only granted client actions.

Device-owned jobs carry device, principal, and workspace context supplied by
the authenticated server principal. Gateway polling checks ownership before
returning pending, completed, failed, or expired state. Another device cannot
read a job by learning its UUID. Existing operator reads and direct `/jobs/*`
job-read-token requirements retain their original behavior.

Pairing is never confirmation. An authorized `tests.run` or `patch.apply`
request still receives `CONFIRMATION_REQUIRED`. The user must approve, then
the client retries the same method, path, action, payload, and idempotency key
once with only `confirmation_token` added. Mutation, replay, a retry failure,
or a second challenge ends that attempt. Challenge state stays temporary and
is not a permanent device grant.

`GET /gpt-access/devices/session` returns safe metadata only.
`POST /gpt-access/devices/renew` accepts `{}` with the current unexpired
credential; it atomically replaces the old secret and preserves the original
thirty-day absolute renewal deadline. A lost renewal response or failed
Keychain write can require fresh pairing: the old credential is not retained
as a second live secret. Never automatically replay a remote mutation to
recover authentication. Expired access cannot be renewed or inspected and
requires a new trusted pairing. Local-capable requests continue locally while
remote-required requests report a clear authentication/connectivity state.

`POST /gpt-access/devices/{deviceId}/revoke` accepts `{}` from that current
device or the trusted owning operator context. Server-side revocation blocks
future requests even if the phone retains its old Keychain record. Deleting a
local record alone is not server revocation. Responses carrying pairing or
session material use `Cache-Control: no-store`.
The device HTTP boundary precedes broad application parsing, applies the shared
Gateway rate budget once, and caps device JSON bodies at 4 KiB. POST bodies
must be nonempty uncompressed `application/json`; renewal and revocation send
`{}`. Fixed parser-error responses and audit fields never echo request content.

See the [endpoint contract](API.md#gpt-access-protected-gateway) and
[iPhone validation procedure](../clients/ios/README.md). The additive device
HTTP family does not change public protocol command IDs, Python executor
contracts, or existing server-to-server credential provisioning.

Those are the unchanged generic-bearer rules plus the bounded device lane. The exact Backstage Booker canon
route additionally supports the purpose-bound lane below; its universe and
storyline reads require only that dedicated credential. Neither weakens a generic credential's
scope or confirmation requirements.

### Backstage Booker protected Actions

The repository's Backstage Booker Builder workflow uses
`/contracts/backstage_booker.openapi.v1.json` and a separate credential in
ChatGPT Builder API Key/Bearer authentication. Verify the current saved Action
and deployed version during authorized acceptance.

```bash
Authorization: Bearer <ARCANOS_BACKSTAGE_BOOKER_ACCESS_TOKEN>
```

Builder schema `1.7.0` declares this credential on every operation, including
the poll-only managed result read at
`GET /gpt-access/capabilities/v1/backstage-booker/jobs/{jobId}/result`, the exact-ID
`GET /gpt-access/capabilities/v1/backstage-booker/universes/{universeId}` read
and its fixed `/storyline-summary` exact-key read, plus the exact
`POST /gpt-access/capabilities/v1/backstage-booker/run` write, with no
trailing-slash aliases. The managed result operation uses the saved bearer plus
`jobId`; it omits `jobReadToken`, `jobReadTokenHeader`, and `stream` and does not
expose a bearer SSE route. Generic job-token status/result/stream routes remain
separate. All three dedicated reads are non-consequential. The two domain reads
expose no list or display-name lookup and return a bounded PostgreSQL snapshot
with explicit truncation metadata or a fixed 4,000-code-point, version-fenced
full-summary page; neither falls back to process memory. An ID with no stored
rows returns `hasPersistedData: false`. The dedicated write lane fails
closed unless `action` is `upsertStoryline` or
`appendCanonBeat`; Phase One, public, and unknown actions receive the fixed
`403 BACKSTAGE_BOOKER_ACCESS_ACTION_DENIED` response. The dedicated token
cannot authenticate another GPT Access, dispatch, module, queryroute,
control-plane, or legacy path. On canonical direct Backstage continuity queries
and generation, a verified copy establishes request-local authorization for
private Notion context; it never authorizes a mutation. Non-authoritative direct
callers keep the existing public non-Notion generation behavior, while
authority-mode queries and generation fail closed without verified provenance.
The backend serves the canonical Builder `1.7.0` contract from the tracked
`contracts/backstage_booker.openapi.v1.json` through its no-store endpoint.
Generic job clients use the separate job-result/status capability contracts.

The legacy supplement requires separate outbound
`ARCANOS_BACKSTAGE_NOTION_ACCESS_TOKEN` and exact-universe page mapping values
on each service that executes generation: web for synchronous rollback and the
dedicated worker for queued heavy generation. It reads at most three fixed
Notion page UUIDs, fails open
to the already-loaded PostgreSQL context, and never writes or becomes canon.
The Notion token is a provider credential, not Builder authentication; never
send it inbound. Schema `1.7.0` has five operations and retains the
managed-bearer async-result route introduced in `1.6.0`. Follow the
[Booker Builder update checklist](BACKSTAGE_BOOKER_GPT_BUILDER_INSTRUCTIONS.md)
to synchronize the Action with a deployed contract revision.

Notion-authority mode is separate. Configure the exact closed
`ARCANOS_BACKSTAGE_NOTION_AUTHORITY_ROOTS_JSON` value on web and worker and put
the read-content Notion token on the worker only. The worker recursively
captures the fixed hierarchy, rejects incomplete or unsupported candidates,
embeds immutable chunks, and atomically advances one active snapshot. Web
`queryContinuity` and generation retrieve bounded chunks from the active index
without a request-time Notion call. Continuity can report previously verified
`last_known_good` evidence when usable. Protected generation requires
`current_complete`. A scoped query names exact
`pageTitle` and optionally adds `pagePath`. Omitted/default `scopeKind: "page"`
selects only the exact page and may add `sectionPath`; explicit
`scopeKind: "subtree"` includes that parent and all descendants but no sibling,
supports blank navigation parents, and rejects `sectionPath`. `relevant`
subtree reads are diversified bounded samples; `complete_scope` uses cursor
pagination. All results report chunk coverage. Only subtree results also set
`resolvedScope.scopeKind: "subtree"` and report `scopePages`, `selectedPages`,
and `omittedPages`. Public sources contain sanitized opaque hashes and paths,
never excerpts or raw page IDs. Answer generation permits at most one bounded
retry for provider max-output exhaustion. Booking validates enforceable compact
item counts on the initial or recovered result. [Booking output contract](API.md#state-and-custom-gpt-bridge)
All legacy writes return
`BACKSTAGE_NOTION_AUTHORITY_READ_ONLY`; both legacy PostgreSQL reads return
`BACKSTAGE_NOTION_AUTHORITY_READ_QUARANTINED`; an unavailable authority index
returns retryable `BACKSTAGE_NOTION_INDEX_UNAVAILABLE` without legacy fallback.
`queryContinuity` is request-local and synchronous-only; it never enters the
GPT Access or worker queue. Its continuation cursor is integrity-protected and
bound to the exact request, scope kind, and active snapshot. Invalid, stale, or
differently bound cursors return nonretryable
`409 BACKSTAGE_NOTION_CURSOR_INVALID` and must be replaced by restarting the
scoped read without a cursor. Version-2 cursors are invalid after the 1.4.0
rollout. The [`1.5.0` to `1.6.0` cutover](BACKSTAGE_BOOKER_CUSTOM_GPT.md#rotation-revocation-and-rollback)
required a maintenance window to drain dynamic-capability jobs before switching
to managed-bearer polling. Snapshots that predate the current heading index
fail closed until the worker activates a compatible snapshot.

The lane may bypass the generic `ARCANOS_GPT_ACCESS_SCOPES`
`capabilities.run` grant and the backend confirmation challenge, but stable
preflight validation, `MCP_ALLOW_MODULE_ACTIONS`, service authorization, rate
limits, no-store responses, version fencing, mutation-ID idempotency, and
transactional persistence still apply. The Builder contract marks
`writeBackstageCanon` consequential, so this design deliberately trusts
ChatGPT's Allow/Deny banner as the one approval step. The bearer authenticates
one shared purpose-bound managed principal and resolves the private registered
client identity `backstage-booker`. The registration has
`registeredModelProfile: null`, `runtimeModel: null`, and
`modelIdentityAssurance: unknown`: it identifies the authenticated client, not
the actual ChatGPT runtime model. It is not OAuth, a user password, or per-user
identity. Authenticated queued jobs snapshot that bounded registration in the
existing durable job metadata without changing ownership. Any credential
holder with a known valid job UUID can poll that protected Booker result;
`jobId` and `universeId` select resources and are not authorization. New
`1.6.0` jobs keep the stable principal across future token rotations. During
rollout, the result read also recognizes the legacy owner derived from the
exact current token. This fallback does not alias the old idempotency scope:
preserve the original `jobId`, never resubmit legacy work as a lookup, and
drain both result-retention and idempotency windows before the first rotation
because no prior Action token is accepted.

Keep the value distinct from `ARCANOS_GPT_ACCESS_TOKEN` and
`ARCANOS_CONTROL_PLANE_ACCESS_TOKEN`, store it only on the web service and in
the Builder's encrypted authentication field, and never put it in the schema,
instructions, chat, source, logs, or a worker. Ordinary confirmation challenges
keep their 2-minute default; changing `CONFIRMATION_CHALLENGE_TTL_MS` is not a
setup step for this lane. See
[BACKSTAGE_BOOKER_CUSTOM_GPT.md](BACKSTAGE_BOOKER_CUSTOM_GPT.md) for Builder,
rotation, revocation, rollback, and security-tradeoff guidance. See
[GPT_CLIENT_IDENTITY.md](GPT_CLIENT_IDENTITY.md) for the registered-client,
runtime-model, durable-provenance, and separate MCP OAuth boundaries.

### Gaming source lifecycle Actions

The six source and hybrid operations in the Arcanos Gaming schema use a
dedicated web-service credential:

```bash
Authorization: Bearer <ARCANOS_GAMING_SOURCE_ACCESS_TOKEN>
```

`ARCANOS_GAMING_SOURCE_ACCESS_TOKEN` is optional unless the Gaming source
lifecycle is enabled, but when configured it must be an exact 32–4096-character
visible-ASCII non-placeholder secret with no whitespace and distinct from every
other purpose-bound application credential. Configure it only on the web
service and in the Arcanos Gaming Custom GPT Action authentication field. Do
not configure it on workers, in the generic GPT Access Action, or in a bridge.
It grants access to the purpose-bound source operations under
`/gpt-access/gaming/sources`: `POST /ingestions`, `POST /refreshes`,
`GET /ingestions/{ingestionId}`, and `POST` to `/hybrid/query`,
`/hybrid/candidates`, and `/hybrid/ingestions`. See the
[Gaming Builder Action contract](ARCANOS_GAMING_CUSTOM_GPT.md) for their inputs,
confirmation boundaries and continuation.

There is no generic-token fallback: `ARCANOS_GPT_ACCESS_TOKEN` and its scopes
are rejected on those source routes, while the Gaming source credential is
rejected everywhere else under `/gpt-access/*`. The source lifecycle has no
generic GPT Access scope grant.

Recommended scopes for the protected Trinity async flow:

```bash
ARCANOS_GPT_ACCESS_SCOPES=runtime.read,workers.read,queue.read,jobs.create,jobs.result,logs.read_sanitized,db.explain_approved,mcp.approved_readonly,diagnostics.read
```

Optional capability discovery and direct action execution:

```bash
ARCANOS_GPT_ACCESS_SCOPES=capabilities.read,capabilities.run
MCP_ALLOW_MODULE_ACTIONS=ARCANOS:CORE:query
```

Capability discovery projects the complete explicit 15-definition module
catalog under GPT Access authorization. Catalog membership does not itself
enable execution: scopes, the module-action allowlist, confirmation policy, and
each definition's trusted-context checks remain authoritative. The three
protected definitions (`ARCANOS:CLI`, `ARCANOS:LOCAL_AGENT`, and
`ARCANOS:PRODUCTIVITY`) are intentionally absent from the default GPT map,
public introspection, public legacy registry, and legacy module routes.
Their route, source-stem, and normalized name variants are also reserved from
public substring, token, and fuzzy GPT matching.

## Optional ARCANOS:CLI Capability
`ARCANOS:CLI` is disabled by default but remains visible in `GET /gpt-access/capabilities/v1` with `enabled:false` when `ARCANOS_CLI_BRIDGE_ENABLED` is not `true`. It is a control-plane capability under `/gpt-access/capabilities/v1`, not a `/gpt/:gptId` writing-plane route.

Actions:

| Action | Confirmation | Behavior |
| --- | --- | --- |
| `status` | No | Reports `enabled`, `daemonReachable`, `mode`, `policyLoaded`, `sandboxRoot`, and `version`. |
| `policy` | No | Returns safe policy metadata only. |
| `repoContext` | No | Calls read-only Python protocol repo tools such as `repo.getStatus`, `repo.search`, and `doctor.implementation`. |
| `proposeCommand` | No | Validates command intent and returns a proposal; it never executes. |
| `runApprovedCommand` | Yes | Executes only after the confirmation challenge retry, policy approval, and matching `proposalId`. |
| `proposePatch` | No | Validates patch intent and returns a proposal; it never applies. |
| `applyApprovedPatch` | Yes | Applies only after the confirmation challenge retry, patch policy approval, and matching `proposalId`. |
| `tailAudit` | No | Reserved for bounded sanitized audit metadata; current implementation returns an unavailable placeholder. |

The bridge uses the local Python daemon HTTP bridge at `ARCANOS_CLI_BRIDGE_URL` and expects it to bind to `127.0.0.1` by default. Production Railway attaches the daemon only inside the web service container when `ARCANOS_CLI_BRIDGE_ENABLED=true`; the launcher starts `python3 -m arcanos.cli.local_bridge` as a loopback-only child process and does not expose it as a public Railway service. If the daemon is unavailable, `status` can report `enabled:true`, `daemonReachable:false`, and `mode:"localhost-http-python-daemon"` without crashing the backend. Command and patch POSTs require `ARCANOS_CLI_BRIDGE_TOKEN` between the TypeScript gateway and local daemon; confirmation tokens still belong only at the top level of the GPT Access request, never inside action payloads. Command and patch operations are constrained by the shared `config/cli-policy.json` allowlists, deny patterns, cwd sandboxing under `ARCANOS_CLI_SANDBOX_ROOT`, timeouts, output caps, redaction, patch safety rules, and audit records. Secrets, authorization headers, cookies, private keys, OpenAI keys, Railway tokens, database URLs, and `.env` contents must not be emitted in logs or outputs.

Daemon-side execution also validates the same `proposalId` against the exact command or patch and resolved cwd before running. The local bridge accepts only loopback hosts, token-authenticated `application/json` POSTs, bounded body sizes, and sanitized deterministic JSON errors. Patch history stores hashes, file summaries, approval state, timestamps, backups metadata, and redacted previews; raw patch text is not stored.

On `CONFIRMATION_REQUIRED`, retry the same `/gpt-access/capabilities/v1/ARCANOS:CLI/run` request once with the same `action` and `payload` plus top-level `confirmation_token`. Do not put confirmation tokens inside `payload`. Approval payloads for `runApprovedCommand` and `applyApprovedPatch` must include the `proposalId` returned by the matching proposal action.

Production Railway setup:

| Variable | Safe setting |
| --- | --- |
| `ARCANOS_CLI_BRIDGE_ENABLED` | `true` to attach the daemon, `false` to disable it. |
| `ARCANOS_CLI_BRIDGE_URL` | `http://127.0.0.1:8765`; never use public, private-network, or `0.0.0.0` URLs. |
| `ARCANOS_CLI_BRIDGE_TOKEN` | Required secret value; set through Railway variables and never print it. |
| `ARCANOS_CLI_SANDBOX_ROOT` | `/app` or a narrower workspace path inside the container. |
| `ARCANOS_WORKSPACE_ROOT` | `/app` or the same narrower workspace path. |
| `ARCANOS_CLI_COMMAND_TIMEOUT_MS` | Bounded value no higher than policy max. |
| `ARCANOS_CLI_OUTPUT_MAX_BYTES` | Bounded value no higher than policy output cap. |

Safe production verification is read-only: call `listCapabilitiesV1`, `getCapabilityV1("ARCANOS:CLI")`, then run `status`, `policy`, `repoContext` with a read-only repo tool such as `repo.getStatus`, and `proposeCommand` for both an allowlisted read-only command and a dangerous command. Do not call `runApprovedCommand` or `applyApprovedPatch` during production verification unless separately approved. Expected result is `enabled:true`, `daemonReachable:true`, loaded policy metadata, an allowed safe proposal, a denied dangerous proposal, and confirmation still required for execution actions. Railway production images are deployed artifacts and do not include `.git`; in that environment `repo.getStatus` should return `gitAvailable:false`, `workspaceType:"deployed-artifact"`, and a clear non-error message instead of failing.

Troubleshooting `daemonReachable:false`: verify the web service has `ARCANOS_CLI_BRIDGE_ENABLED=true`, `ARCANOS_CLI_BRIDGE_URL` is loopback-only, the bridge token is present, the sandbox path exists, and the web service was redeployed after variable changes. Runtime logs should include routine checks such as `arcanos.daemon.health.checked`, `arcanos.cli.status.checked`, and `arcanos.cli.policy.read`. Durable GPT Access logs persist higher-value lifecycle and proposal events such as `daemon.started`, `arcanos.daemon.unreachable`, `arcanos.daemon.recovered`, `arcanos.cli.command.proposed`, `arcanos.cli.command.denied`, `arcanos.cli.patch.proposed`, and `arcanos.cli.patch.denied`; these can be checked with `/gpt-access/logs/query` without exposing bridge tokens, command text, patch text, output, prompts, provider payloads, or environment values.

Emergency disable: set `ARCANOS_CLI_BRIDGE_ENABLED=false` on the web service and redeploy. `ARCANOS:CLI` remains discoverable, `status` reports disabled/unreachable, and privileged execution actions fail closed. For stronger rollback, remove the bridge token after disabling the bridge.

## Local Setup

```bash
npm install
npm run build:packages
```

Generate a local token and start the API:

```bash
export ARCANOS_GPT_ACCESS_TOKEN="$(openssl rand -base64 48)"
export ARCANOS_GPT_ACCESS_SCOPES="runtime.read,workers.read,queue.read,jobs.create,jobs.result,mcp.approved_readonly,capabilities.read,diagnostics.read"
npm run dev
```

PowerShell:

```powershell
$bytes = New-Object byte[] 48
[Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
$env:ARCANOS_GPT_ACCESS_TOKEN = [Convert]::ToBase64String($bytes)
$env:ARCANOS_GPT_ACCESS_SCOPES = "runtime.read,workers.read,queue.read,jobs.create,jobs.result,mcp.approved_readonly,capabilities.read,diagnostics.read"
npm run dev
```

For live async Trinity execution, point the API and worker at the same
database and configure an OpenAI key on the executing service. Configure the
worker's selected final and recovery authority through a legacy fine-tune
alias or the explicit GPT-6.1 Sol replacement settings. A web service serving
synchronous model requests resolves its authority independently.
[Model and key configuration](CONFIGURATION.md#openai-api-key-resolution)

Use placeholders in docs. Store real values only in local `.env` files, deployment variables, or secret managers.

## Natural-language Dispatch
`POST /gpt-access/dispatch/run` accepts an operator utterance, resolves it to a strict `DispatchPlan`, validates the selected action against the registered GPT Access capability catalog, evaluates scope/risk policy, then uses the existing confirmation gate and runner. Send authorized worker, queue, runtime, and diagnostics requests to this control-plane endpoint or their dedicated endpoints. Advisory, recommendation, review, explanation, planning, architecture, and writing prompts remain eligible for generation.

The optional LLM resolver is a semantic planner only. It never calls backend routes, tools, MCP, shell, SQL, URLs, or module actions. It can only propose one registered action plus a sanitized JSON-object payload. The gateway still rejects unregistered actions, unsafe payload fields, low confidence, denied scopes, prohibited action names, and privileged actions without confirmation. Dispatch confidence thresholds are fixed code policy, not environment variables: readonly actions require `0.65`, privileged actions require `0.78`, and destructive actions require `0.90` before destructive/prohibited protections are evaluated. Clarification bands are `0.55-<0.65` for readonly and `0.70-<0.78` for privileged.

| Variable | Default | Purpose |
| --- | --- | --- |
| `GPT_ACCESS_NL_DISPATCH_MODE` | unset | When unset, the gateway uses `hybrid` if a real resolved OpenAI key is configured, otherwise `rules`. `rules` keeps deterministic rule-only behavior. `hybrid` tries rules first, then LLM only when rules need clarification. `llm_first` tries LLM first and falls back to rules only when the LLM cannot run or returns invalid output. Invalid values resolve to `rules`. |
| `GPT_ACCESS_DISPATCH_MODEL` | shared intake: `gpt-6-luna` | Optional confirmation of the shared intake model used only by the semantic planner. Conflicting overrides fail before transport; existing deterministic fallback, scope policy and confirmation checks still apply. This setting cannot select final authority. |
| `GPT_ACCESS_DISPATCH_LLM_TIMEOUT_MS` | `5000` | Per-dispatch LLM planning timeout, capped at `10000`. Invalid or non-positive values use `5000`. Timeout/failure never executes an LLM plan; execution can continue only through a deterministic rule plan that passes policy and confirmation. |

`GET /gpt-access/health`, `runtime.inspect`, and deep diagnostics include sanitized `nlDispatch` fields: `mode`, `effectiveMode`, `llmEnabled`, `model`, `timeoutMs`, and `reasonIfDisabled`. They do not expose keys, prompts, headers, raw utterances, or cross-request resolver state.

### Dispatcher boundary and typed control-plane allowlists

`OperatorIntentDispatcher` keeps operator control-plane work separate from GPT reasoning. It can call only the typed GPT Access operations registered by `controlPlaneClient`, including runtime, worker, queue, self-heal, diagnostic, approved database-explain, approved MCP, sanitized-log, and job create/result operations. It never forwards an arbitrary URL, internal path, header, credential, raw SQL statement, or proxy request, and it never sends these operations through `/gpt/:gptId`.

Database inspection is limited to the approved templates `worker_claim`, `worker_liveliness_upsert`, `queue_pending`, and `job_result_lookup`. MCP inspection is limited to `runtime.inspect`, `workers.status`, `queue.inspect`, `self_heal.status`, and `diagnostics`. Adding a new database or MCP operation requires extending the corresponding typed allowlist and gateway policy; natural-language similarity does not widen either list.

For hybrid requests, the dispatcher runs the control-plane operation first, sanitizes its result, and only then creates a GPT job with that bounded context. Sanitization removes authorization and cookie headers, API keys, tokens, secrets, passwords, session identifiers, database URLs, and other credential-shaped fields; it also limits text, arrays, and nesting while retaining useful status, counts, timestamps, error categories, and trace metadata. The writing plane therefore receives a summarized observation, not raw control-plane access or its transport credentials.

Examples:

| Utterance | Expected dispatch behavior |
| --- | --- |
| `check the queue` | `queue.inspect` when registered. |
| `what is wrong with the backend?` | `diagnostics.run` for troubleshooting language, or `runtime.inspect` for simple status language. |
| `run a deep diagnostic` | `diagnostics.run` with diagnostic include flags when available. |
| `check what is wrong with workers` | `workers.status` when registered. |
| `kick stale workers`, `fix slot 8`, `recycle 3 and 8` | `workers.recover` or `workers.recycle` with confirmation. Slot numbers normalize to IDs such as `async-queue-slot-8`. |

Worker recycle/recover dispatch is privileged and requires explicit `workers.recover` scope plus confirmation. It does not run shell commands or restart containers. It uses one server-bounded, oldest-first queue recovery pass to reclaim stale running jobs globally or for specific `async-queue-slot-N` worker IDs. Concurrent passes skip locked rows, and a successful response does not prove that a larger stale backlog is empty; overflow remains for later inspector or confirmed recovery passes.

## Final Trinity Flow
The protected Trinity job path is:

1. `POST /gpt-access/jobs/create`
2. `createGptAccessAiJob(...)` validates the body, resolves `gptId`, and stores one durable `gpt` job.
3. The worker process claims the job from the shared database.
4. The worker calls `routeGptRequest(...)` in-process with `runtimeExecutionMode: "background"`.
5. `ARCANOS:CORE` runs `runTrinityWritingPipeline(...)`.
6. `runTrinityWritingPipeline(...)` rejects control-plane leakage and invokes `runThroughBrain(...)`.
7. The worker stores the terminal output.
8. The protected caller polls `POST /gpt-access/jobs/result`.

The worker dispatches in process. Private ChatGPT Core uses its own OAuth
resource and `getCoreJobResult` continuation. [Private Core resource](ARCANOS_MCP_SERVER.md#private-core-resource)

`createAiJob` is stateless with respect to conversation history. Its closed
request shape accepts `gptId`, `task`, `input`, `context`, `maxOutputTokens`, and
`idempotencyKey`, but no top-level conversation `sessionId`. An
`input.sessionId` remains task data and is not promoted into dispatch scope;
`context` is caller-provided task context, not authorized stored history. The
worker receives neither the caller's credential nor memory hydration authority.
Job ownership and idempotent reuse protect jobs; they do not bind a conversation
namespace to a user or plugin. See
[explicit session hydration](MEMORY_BACKEND_USAGE.md#session-context-hydration)
for the existing synchronous, memory-authorized writing path and its limits.

Queued Trinity DAG nodes use the reusable adapter at `src/services/trinity/adapter.ts`:

```text
resolveTrinityPipeline -> compilePipelineToDag -> enqueueDagRun
dag-node worker -> routeDagNodeToGptAccess -> createArcanosCoreJob -> /gpt-access jobs create/result
```

`TRINITY_DAG_GPT_ACCESS_ENABLED` can force this path on or off. When unset, the worker auto-enables it only when worker slots exceed `DAG_MAX_CONCURRENT_NODES`, so DAG node slots can wait while at least one additional slot claims child GPT jobs. Unsafe forced routing fails clearly instead of risking nested queue deadlock. Set it to `false` for local debugging of the legacy direct worker Trinity bridge.

## Trigger Trinity
Create an async Trinity job:

```bash
curl -sS -X POST "$ARCANOS_BASE_URL/gpt-access/jobs/create" \
  -H "Authorization: Bearer $ARCANOS_GPT_ACCESS_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "gptId": "arcanos-core",
    "task": "Generate a concise operator summary for a completed backend change.",
    "input": {
      "format": "markdown",
      "audience": "operators"
    },
    "maxOutputTokens": 1200
  }'
```

Expected create response:

```json
{
  "ok": true,
  "jobId": "<uuid>",
  "traceId": "<trace-id>",
  "status": "queued",
  "deduped": false,
  "resultEndpoint": "/gpt-access/jobs/result"
}
```

Poll for the result:

```bash
curl -sS -X POST "$ARCANOS_BASE_URL/gpt-access/jobs/result" \
  -H "Authorization: Bearer $ARCANOS_GPT_ACCESS_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"jobId":"<uuid-from-create-response>"}'
```

Use an `Idempotency-Key` header, or the `idempotencyKey` body field, when a client may retry the same submission. Do not reuse one idempotency key for different semantic work.

Result access is surface-specific (`src/services/gptAccessGateway.ts`,
`isGptAccessCreatedJob` and `getGptAccessJobResult`). Generic gateway GPT
results are admitted by their server-owned creation-path and execution-reason
markers under the shared gateway bearer; the handler does not compare an
individual GPT job's actor to the caller. Local-agent results additionally
require the configured principal/workspace to match the stored job and may
reconcile an expired job's durable lifecycle before returning. Shared-operator
reads are not a per-user authorization boundary; paired-device reads additionally
require the server-owned device, principal, and workspace to match on every
job state. Result polling is not a strictly read-only database probe.
Dedicated Booker results and generic HTTP job capabilities have separate checks.
This gateway conceals private Core MCP jobs as `status: "not_found"` with
`result: null`. Private Core callers continue with `getCoreJobResult`;
operator MCP job tools also conceal these jobs and Local Agent jobs.
[MCP job access](API.md#daemon-debug-and-registry-paths)

## Wiring Verification
Build and focused tests:

```bash
npm run build:packages
node scripts/run-jest.mjs --testPathPatterns=gpt-access-gateway --coverage=false
node scripts/run-jest.mjs --testPathPatterns=worker-trinity-pipeline --coverage=false
node scripts/run-jest.mjs --testPathPatterns=trinity-writing-pipeline --coverage=false
```

Runtime probes:

```bash
curl -sS "$ARCANOS_BASE_URL/healthz"
curl -sS "$ARCANOS_BASE_URL/trinity/status"
curl -sS "$ARCANOS_BASE_URL/gpt-access/health" \
  -H "Authorization: Bearer $ARCANOS_GPT_ACCESS_TOKEN"
curl -sS "$ARCANOS_BASE_URL/gpt-access/status" \
  -H "Authorization: Bearer $ARCANOS_GPT_ACCESS_TOKEN"
curl -sS "$ARCANOS_BASE_URL/gpt-access/workers/status" \
  -H "Authorization: Bearer $ARCANOS_GPT_ACCESS_TOKEN"
curl -sS "$ARCANOS_BASE_URL/gpt-access/queue/inspect" \
  -H "Authorization: Bearer $ARCANOS_GPT_ACCESS_TOKEN"
curl -sS "$ARCANOS_BASE_URL/gpt-access/self-heal/status" \
  -H "Authorization: Bearer $ARCANOS_GPT_ACCESS_TOKEN"
curl -sS "$ARCANOS_BASE_URL/gpt-access/openapi.json"
```

Expected signals:
- Authenticated gateway probes return JSON.
- Unauthenticated protected probes return `401 UNAUTHORIZED_GPT_ACCESS`.
- `/gpt-access/openapi.json` returns OpenAPI metadata without auth and advertises bearer auth for protected operations. Verify import and saved auth in the intended Builder separately.
- `/gpt-access/queue/inspect` returns queue state, or a clear degraded/unavailable JSON error if the queue backend is unavailable.
- `/gpt-access/self-heal/status` returns self-heal status plus self-reflection persistence status; disabled, unavailable, or disconnected subsystems are reported explicitly instead of failing through `/gpt/:gptId`.
- `/gpt-access/jobs/create` returns `202` with a UUID-like `jobId`.
- `/gpt-access/jobs/result` reads that job without using `/gpt/:gptId`.
- `/trinity/status` exposes only a `no-store` aggregate worker-health projection with normalized states, counts, and timestamps. Detailed worker snapshots and recent failures remain behind the `workers.read` GPT Access routes; Trinity bindings and limits are not part of the public projection.
- Worker logs for successful jobs include `gpt.job.started`, `gpt.dispatch.plan`, `[core] before trinity.query`, `trinity.entry`, and `gpt.job.completed`.

## Railway Workflow
Confirm project, service, and environment before mutating variables or deploying:

```bash
railway status
# If not linked to the intended project/environment:
railway link
```

Set the gateway token and scopes in the intended environment only. Use stdin or the Railway UI for real token values so they do not enter shell history.

```bash
SERVICE="<web-service>"
ENVIRONMENT="<environment>"
GATEWAY_CREDENTIAL="$(openssl rand -base64 48)"
printf "%s" "$GATEWAY_CREDENTIAL" | railway variable set ARCANOS_GPT_ACCESS_TOKEN --stdin --skip-deploys --service "$SERVICE" --environment "$ENVIRONMENT"
railway variable set "ARCANOS_GPT_ACCESS_BASE_URL=https://<public-web-origin>" --skip-deploys --service "$SERVICE" --environment "$ENVIRONMENT"
railway variable set "ARCANOS_GPT_ACCESS_SCOPES=runtime.read,workers.read,queue.read,jobs.create,jobs.result,logs.read_sanitized,db.explain_approved,mcp.approved_readonly,diagnostics.read" --skip-deploys --service "$SERVICE" --environment "$ENVIRONMENT"
```

For the Arcanos Gaming source lifecycle, configure a different credential on
the web service only. Do not add Gaming source scopes to the generic gateway
token or set this value on the worker service:

```bash
GAMING_SOURCE_CREDENTIAL="$(openssl rand -base64 48)"
printf "%s" "$GAMING_SOURCE_CREDENTIAL" | railway variable set ARCANOS_GAMING_SOURCE_ACCESS_TOKEN --stdin --skip-deploys --service "$SERVICE" --environment "$ENVIRONMENT"
```

Add `capabilities.read,capabilities.run` and a narrow `MCP_ALLOW_MODULE_ACTIONS` value only when direct capability execution is required.

Natural-language dispatch defaults from the web service credential state: unset mode becomes `hybrid` when the resolved OpenAI key is real, and `rules` when it is missing or a mock/placeholder. Set `GPT_ACCESS_NL_DISPATCH_MODE=rules` to force deterministic dispatch. Set `hybrid` or `llm_first` only on the web service when semantic planning is intentionally enabled, and deploy/restart the web service before validating. These settings do not change the worker service or guarantee worker recycle behavior.

Dry-run verification against an authorized target (this still sends a backend
request and may invoke semantic provider planning unless dispatch mode is
`rules`; it skips the selected operation runner):

```bash
curl -sS -X POST "$ARCANOS_GPT_ACCESS_BASE_URL/gpt-access/dispatch/run" \
  -H "Authorization: Bearer $ARCANOS_GPT_ACCESS_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"utterance":"what is wrong with the backend?","dryRun":true}'
```

Additional dry-run checks:

```bash
curl -sS -X POST "$ARCANOS_GPT_ACCESS_BASE_URL/gpt-access/dispatch/run" \
  -H "Authorization: Bearer $ARCANOS_GPT_ACCESS_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"utterance":"run a deep diagnostic","dryRun":true}'

curl -sS -X POST "$ARCANOS_GPT_ACCESS_BASE_URL/gpt-access/dispatch/run" \
  -H "Authorization: Bearer $ARCANOS_GPT_ACCESS_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"utterance":"kick the stale workers","dryRun":true}'
```

PowerShell:

```powershell
$SERVICE = "<web-service>"
$ENVIRONMENT = "<environment>"
$bytes = New-Object byte[] 48
[Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
$gatewayCredential = [Convert]::ToBase64String($bytes)
$gatewayCredential | railway variable set ARCANOS_GPT_ACCESS_TOKEN --stdin --skip-deploys --service $SERVICE --environment $ENVIRONMENT
railway variable set "ARCANOS_GPT_ACCESS_BASE_URL=https://<public-web-origin>" --skip-deploys --service $SERVICE --environment $ENVIRONMENT
railway variable set "ARCANOS_GPT_ACCESS_SCOPES=runtime.read,workers.read,queue.read,jobs.create,jobs.result,logs.read_sanitized,db.explain_approved,mcp.approved_readonly,diagnostics.read" --skip-deploys --service $SERVICE --environment $ENVIRONMENT
```

Deploy only after validation:

```bash
npm run validate:railway
railway up --detach --service "$SERVICE" --environment "$ENVIRONMENT"
railway logs --service "$SERVICE" --environment "$ENVIRONMENT" --since 10m --lines 100
```

## Custom GPT Action Setup
Use the environment-specific OpenAPI URL:

```bash
$ARCANOS_BASE_URL/gpt-access/openapi.json
```

Configure authentication as API Key / Bearer and paste the token only into the GPT Builder authentication token field.

Main ARCANOS identity:

| Field | Value |
| --- | --- |
| Display name | `ARCANOS` |
| Canonical internal `gptId` | `arcanos-core` |
| Exact GPT Access display-name alias | `arcanos` (canonicalized to `arcanos-core`) |
| Registered compatibility IDs | `core`, `arcanos-daemon` |
| Case-sensitive | No |

The Builder must send the canonical `arcanos-core` ID. `default` is not a built-in ARCANOS alias and must not be sent. The exact `arcanos` compatibility alias exists only to keep older GPT Access Action payloads working; it does not make arbitrary IDs containing that word valid.

Recommended GPT instruction:

```text
For protected backend calls, use the Bearer credential already configured on the Action. Never ask the user for a token or credential.

Classify the request before choosing an Action. For general backend AI generation, advice, explanation, planning, review, architecture, code review, summarization, or writing—including requests phrased "Ask my backend AI..." or "How should I..."—call createAiJob, never runDispatch. Send the canonical internal gptId "arcanos-core"; never derive gptId from the visible display name "ARCANOS", and never send "default". Put the user's complete request in task. Generate a unique idempotencyKey for each semantic request and reuse it only when retrying that same request.

After createAiJob returns, call getJobResult with its jobId. While the result status is pending, poll getJobResult again. On completed, return the result. On failed, expired, or not_found, stop and report the terminal state.

On HTTP 503 GPT_ACCESS_JOBS_UNAVAILABLE, retain the same jobId and retry getJobResult with bounded backoff. Do not treat repository unavailability as not_found or create replacement work.

For runtime inspection, worker status, queue inspection, diagnostics, MCP, and job-result lookup, use the dedicated /gpt-access operation. Use runDispatch only for other explicit operational natural-language status or control requests. Never route runtime inspection, worker status, queue inspection, MCP diagnostics, job creation, or job-result lookup through /gpt/:gptId.

If a privileged operation returns CONFIRMATION_REQUIRED, extract confirmationChallenge.id and pause for explicit operator approval. After approval, retry the exact same endpoint, method, action, and payload once, adding only top-level confirmation_token with the raw challenge ID. Never put confirmation_token inside payload. Stop if the retry fails or returns another confirmation challenge.
```

## Safety Rules
- Do not route control-plane, GPT-access job creation, or job-result operations through `/gpt/:gptId` as an HTTP hop.
- Do not expose shell execution, raw SQL, arbitrary URL proxying, arbitrary internal path proxying, deploy/restart/rollback, or destructive self-heal actions through this gateway.
- Keep DB explain requests limited to approved templates and SELECT-only equivalents in production.
- Sanitize logs before returning them to a GPT Action.
- Keep `POST /gpt-access/jobs/create` limited to async GPT job creation with strict schema validation and bearer auth.
- Never document real tokens, API keys, cookies, session IDs, database URLs, or passwords.
