# API Guide

## Private ChatGPT Core resource

`POST /chatgpt/core/mcp` is a default-disabled Streamable HTTP resource.
`GET /.well-known/oauth-protected-resource/chatgpt/core/mcp` advertises the
exact OAuth resource and issuer when configured. Requests require a signed
access token for that resource, an approved OAuth client, the configured owner
subject, and the scopes for the requested tool. ChatGPT and other approved
[frontends](CORE_FRONTENDS.md), such as Claude, use the same endpoint. An
available tool with missing permissions returns a tool error with
`mcp/www_authenticate` metadata to ChatGPT, and HTTP 403 with an
`insufficient_scope` challenge to other clients. If a verified token for another
client expires before MCP dispatch, HTTP 401 requests renewal with its existing
grants. Saving a note needs the owner's approval: ChatGPT returns a one-use token,
and other clients return a link to Core's
[approval page](CORE_FRONTENDS.md#saving-a-note), where the owner decides with a
passkey.

`GET /chatgpt/core/approve` serves the owner's static approval page, and
`GET /chatgpt/core/approve/setup` a static page that creates an approval passkey.
Neither holds an approval, note or credential, so fetching them changes nothing.
The page's endpoints `POST /chatgpt/core/approve/status`, `/challenge`, `/review`
and `/decide` ignore bearer tokens and cookies. They accept only a same-origin
`application/json` body of at most 16 KiB with exactly the expected fields, and
they reveal a note or decide only with a verified owner passkey. Every approval
path returns `404` while Core is disabled and `503` while it is misconfigured. The
endpoints also return `503` while no valid passkey is registered, `403` for another
origin, a failed passkey check (`APPROVAL_VERIFICATION_FAILED`), a challenge that is
not current (`APPROVAL_CHALLENGE_STALE`) or a missing or expired review
(`APPROVAL_REVIEW_REQUIRED`), `404` for an unknown approval, `409` for
a closed one and `429` after 120 requests a minute from one client address. A body
of another type returns `415`, an invalid one `400` and a larger one `413`. While
ARCANOS refuses protected changes, `/challenge` and `/decide` return `503` for
approving a pending approval, and denying still works. Other methods return `405`.

| Tool | Effect | Required scope in addition to `arcanos:core:query` |
| --- | --- | --- |
| `coreAsk` | Creates or reuses a durable job for `arcanos-core`, then waits within a fixed budget. A session-bound turn reads and retains conversation context. | Both memory scopes when a session is supplied |
| `getCoreJobResult` | Waits briefly for the caller's exact job and returns its owned status or answer. | `arcanos:core:memory:read` for session-bound jobs. Sessionless jobs need only query scope. |
| `startCoreSession` | Creates or reuses a private Core conversation session. | `arcanos:core:memory:write` |
| `readCoreMemory` | Reads bounded memory from a session owned by that principal. | `arcanos:core:memory:read` |
| `writeCoreMemory` | Saves an explicit note after the owner approves it. The approval works once and is bound to the same owner, session and request. | `arcanos:core:memory:write` |
| `inspectCoreDiagnostics` | Returns bounded runtime, worker, queue, or learning and training observations. | `arcanos:core:diagnostics` |
| `readCoreProductivity` | Reads the canonical focus or summary view for the configured owner tenancy. | `arcanos:core:productivity:read` |

Pending work returns an owned job ID for continued polling. Polling a
session-bound job without the memory read grant returns `CORE_JOB_NOT_FOUND`.
Use `getCoreJobResult` on the same OAuth resource. Generic HTTP, GPT Access,
and operator MCP job routes conceal private Core jobs.
The same semantic request and idempotency key reuse the job. Scope checks,
memory ownership and confirmation are enforced by the server. See the
[MCP tool contracts](ARCANOS_MCP_SERVER.md#private-core-resource) and
[Core migration evidence](chatgpt-migration/core/README.md).

Call `inspectCoreDiagnostics` with `{ "area": "learning" }` to inspect the
current backend. The result reports reinforcement activity, available aggregate
dataset counts, and the evidence available for inference use, behavioral
updates, fine-tuning, and trained-model assignment. Treat observed activity,
configured capabilities, and unavailable evidence as distinct signals. The
`overview` area still combines runtime, workers and queue. Learning inspection
uses the existing read-only diagnostics grant and does not invoke generation,
submit training, or change configuration. See the
[existing App refresh steps](chatgpt-migration/core/README.md#learning-diagnostics).

## Private ChatGPT Booker resource

`POST /chatgpt/booker/mcp` is a separate, default-disabled Streamable HTTP
resource. `GET /.well-known/oauth-protected-resource/chatgpt/booker/mcp`
advertises only its OAuth resource and Booker scopes. Authentication, exact
owner/universe binding and bounded parsing precede execution. No operator
catalog, universe discovery or canon-write tool is exposed.

Request bodies are limited to 256 KiB and use strict UTF-8 JSON. Malformed
UTF-8 returns 400; unsupported media types or character sets return 415 before
provider admission or tool execution. Valid multibyte text is preserved exactly.

| Tool | Permission and backend behavior |
| --- | --- |
| `queryContinuity` | `arcanos:booker:read`; original exact-scope Notion retrieval and synthesis, including coverage and snapshot-bound cursors. |
| `generateBooking` | Read plus `arcanos:booker:generate`; original protected generation, CLEAR policy and durable queue admission. |
| `generateBookingWithHRC` | Both scopes; same protected generation with existing HRC evaluation. |
| `simulateMatch` | Both scopes; existing randomized match and HRC evaluation. Simulation does not save canon. |
| `getBackstageUniverse` | Read; bounded exact-universe PostgreSQL projection and existing Notion quarantine. |
| `getBackstageStoryline` | Read; exact key, Unicode pagination and expected-version fence; existing Notion quarantine. |
| `getBackstageBookerJobResult` | Read; same-job protected result lookup/long-poll, no generation or queue submission. |

Each closed input requires the exact authorized `universeId`. Run-action
payloads are flattened; generation accepts an optional stable `idempotencyKey`.
Job results require `jobId`, accept `waitForResultMs` from 0 through 30000, and
default to 30000. Outputs preserve backend envelopes inside `{statusCode,
result}`. Pending is accepted work, not failure. Preserve the same job ID and
poll; an initial transport abort before receiving any ID permits at most one
identical recovery request. Never submit another generation during continuation.
Returned legacy `poll` paths identify the backend continuation contract; OAuth
clients continue through the named MCP result tool using the same universe/job,
not through the legacy shared-bearer HTTP endpoint. Successful generation must
carry verified structured completion provenance for that exact universe.

Continuity results retain the complete validated response, including array-valued
source paths, resolved scope, coverage and snapshot-bound cursors. A broad
`retrievalMode: "relevant"` query needs no page scope. The public byte limit
returns a structured `503 BACKSTAGE_CONTINUITY_RESPONSE_TOO_LARGE` failure
instead of a partial authoritative answer. Backend error status and classification
remain in the structured MCP result; malformed response capture or output
contracts return `BOOKER_OUTPUT_INVALID` with sanitized server-side schema
diagnostics. This response projection repair requires no plugin schema refresh.

Signed issuer, audience, client registration, subject, expiry and scope are
verified independently from legacy Builder/Tutor/Gaming/operator credentials.
Actor identity binds issuer, subject and exact universe across token renewal.
MCP session IDs and caller strings do not authorize state or jobs. Result reads
also check the job's protected universe before waiting or materialization.
Read/generation permissions grant no canon mutations. Existing persistence,
Notion current-complete admission, authority waiting and failure behavior remain
backend-owned. No protected failure permits local/conversation/model-memory
fallback or fabricated official output.

See [configuration](CONFIGURATION.md#optional-private-chatgpt-booker-resource)
and [migration, parity and acceptance gates](chatgpt-migration/booker/README.md).

The owner-authorized isolated preview's `auth0-discovery-v1` mode serves this
same transport and remote JWT verifier with all execution denied. Its
authenticated `GET /chatgpt/booker/preview-evidence` exposes only aggregate
denial/effect counters and the distinct `chatgpt-booker-auth0-discovery/v1`
proof. It reveals no owner or universe and is absent from normal composition.
Successful discovery in that mode proves neither functional backend execution
nor an installed ChatGPT connection.
Source tests do not prove OAuth provisioning, deployed operation or installation.

## Gaming hybrid knowledge Actions

The released `gaming-hybrid-v2` and legacy-compatible `gaming-hybrid-v1` contracts use the existing dedicated Gaming
source bearer credential, no-store/authentication boundary and 16 KiB JSON cap.
The canonical [Gaming Action schema](../contracts/arcanos_gaming.openapi.v1.json)
defines the complete closed request and response shapes. Legacy operations are
unchanged. These operation names describe legacy Actions; the private MCP
mapping is documented under [Private ChatGPT Gaming resource](#private-chatgpt-gaming-resource).

| Method/path | Operation | Effect |
| --- | --- | --- |
| `POST /gpt-access/gaming/sources/hybrid/query` | `queryGamingHybridKnowledge` | Return a conversational answer, a grounded answer, or the next step in a grounded workflow. |
| `POST /gpt-access/gaming/sources/hybrid/candidates` | `submitGamingHybridCandidates` | Validate at most three URLs in a caller-bound workflow; evidence stays transient. |
| `POST /gpt-access/gaming/sources/hybrid/ingestions` | `ingestGamingHybridCandidates` | Explicit consequential write to queue approved candidate IDs under the configured storage/consent policy. |
| `GET /gpt-access/gaming/sources/ingestions/{ingestionId}` | `getGamingSourceIngestionStatus` | Existing authenticated, actor-owned lifecycle status; queued does not mean stored. |

Query bodies include `contractVersion`, logical `idempotencyKey`, `question`,
precise `game`, optional validated context and a `storagePolicy` (default
`transient_only`). Candidate calls use the returned `workflowId`, their own
logical key and URLs, optionally naming `discoveryType: gameplay_evidence` or
`currentness_verification`; the original question and context remain server-owned
within that workflow. Ingestion selects `candidateIds`, the matching storage
policy, logical key and `confirmStore` for conversational approval when required.

Queries using `gaming-hybrid-v2` can opt into server-selected routing with
`semanticAssistance: { version: "gaming-semantic-v2" }` or the existing
`gaming-semantic-v1`. Send the verbatim player question in `question` and
the normalized intended title in `game`. A reviewed alias can identify the
requested game. The backend independently checks the
[source game's identity](GAMING_GUIDE_ASSISTANCE.md#gaming-identity-registry-and-decision-invalidation)
against the acquired document before using its claims.
Both support a one-line `interpretation` of up to 400 Unicode code points.
Semantic v2 also accepts a `topic` and an `evidenceRequirements` list of one
to six gameplay goals. Each topic or goal is a single line of up to 120 code
points. These optional fields can prioritize matches before selection.
Grounded v2 requests also carry a filtered, tentative reading into Trinity.
The backend alone establishes evidence, coverage and delivery. Its private
[gameplay claim selection](GAMING_GUIDE_ASSISTANCE.md#selecting-complete-gameplay-claims)
adds no public arguments, IDs or response fields. Optional
`evidenceNeed` reinforces grounding as `required`, `specific_source`,
`current_patch` or `live_status`. In a follow-up, `requiredSourceUrl` can carry
one literal HTTP(S) link previously supplied by the player, even when the
request also needs patch or live-status verification. Source links in the
original question take precedence. A missing required link produces
`SOURCE_LINK_REQUIRED`. ARCANOS independently acquires and validates the source.
It must select evidence from every required guide. Pasted text and supplementary
links cannot replace a required acquisition. During pending discovery, a guide
submitted with the current caller-owned workflow ID and revision is evaluated
against its established question. A fresh Semantic V2 guide handoff without a
gameplay question returns `GUIDE_GAMEPLAY_QUESTION_REQUIRED` and `nextAction: clarify`
before source acquisition. Submit the question and the guide in a new query.
An explicit registered game declaration that conflicts with the query game,
or an explicit instruction excluding a linked guide, can also ask for a fresh,
unambiguous query. A guide can explain a verified
numbered version with `freshnessStatus: unverified` and a backend warning about
later updates. When applicability remains unknown, a grounded v2 guide can
report what a cited source documents with source-specific date and compatibility
qualifications. The response leaves the verified patch, build and verification
time unset for this delivery. Pre-release sources can establish what was
documented as planned. Explicit requests for verified compatibility, current
patch, current meta or live status still require independent proof. Preserve
the returned answer's qualifications and citations. See
[documented versions and live currentness](GAMING_GUIDE_ASSISTANCE.md#documented-versions-and-live-currentness).
A conversational success has `answer.grounding: model_knowledge` and an empty
`answer.sources`. Without the opt-in field, existing v2 queries keep their
grounded workflow. V1 rejects semantic assistance. See the
[proposed Gaming skill update](gpt/arcanos-gaming-semantic-assistance.instructions.md).

V2 clarification continues through the same query endpoint with the returned
`workflowId` and `expectedRevision` together, a new `idempotencyKey`, and the
original question and context plus the requested missing field. For a pending
playstyle choice, append an affirmative option to `constraints` (for example,
`pure Dexterity`); existing constraints remain intact. The server permits only
the requested context refinement, retains accepted documents, selected evidence,
URLs and acquisition/recovery allowances, and increments the revision. It
reassesses the retained artifacts before generation without repeating acquisition.
Clarification leaves the workflow open; answer, stop, cancellation and expiry
remain terminal. V1 rejects these continuation fields.

Responses separate `sourceKnown`, `evidenceSelected` and `freshnessStatus` from
the state: `answer_ready`, `clarification_required`, `discovery_required`,
`temporarily_unavailable`, or `ingestion_pending`. `nextAction` directs the GPT;
it must not parse prose to decide whether to search. `answer` preserves backend
citations and request provenance. Structured patch, build and verification
fields describe verified applicability. Source dates in the qualification
describe publication, last update, or access as labeled. `answer_ready` with `ACCEPTED_PARTIAL_EVIDENCE`
identifies a source-bound answer with a visible limitation, for example when
an optional draft detail was withheld, selected extraction was incomplete, or
the final selection reported a part of the question as not stated by the
selected sources. In that last case the result also has `coverageSatisfied: false`,
the unanswered parts in `missingCoverage`, `gapAssessmentStatus: assessed`, and the
backend notice at the start of `qualification` and at the end of the answer.
`nextAction` stays `answer`. Required claims and source bindings still gate delivery.
`temporarily_unavailable` with `INVALID_GENERATED_ANSWER` means the provider
answered and the backend's answer check withheld the result. `GENERATION_UNAVAILABLE`
and the timeout reasons mean generation itself did not complete. See
[passage selection](GAMING_GUIDE_ASSISTANCE.md#selecting-acquired-passages-for-ordinary-guide-questions).
Gameplay discovery is capped at one round and
three candidates for v1. Released v2 permits at most two gameplay submissions
of three URLs each, six distinct URLs and 24 seconds cumulative acquisition,
with at most 12 seconds per submission. Recovery requires the backend's
`replacementAllowed`, `nextAction: search`, `continuationRequired: true` and
remaining allowance; failed acquisition work consumes the budget. V2 submits
the latest returned `revision` as `expectedRevision`, keeping workflow ID and
protocol version. Version mismatches, stale continuations and closed workflows
are rejected; recovery never extends TTL or generation deadlines. V2 returns
selected candidate/evidence IDs, requirement-support links, coverage status and
honest assessed/unknown gaps. Selection and acceptance do not establish coverage
or storage consent. See [Gaming discovery recovery](GAMING_DISCOVERY_RECOVERY.md).
When accepted gameplay evidence lacks official currentness,
`nextAction: verify_currentness` requests one separate corroboration operation
with at most three official sources through the same endpoint. It is nonterminal
even when freshness is stale/unverified. `discovery.continuationRequired: true`
and `round: 0` mean the permitted operation has not run. The caller must submit
it using the same workflow ID, a new operation key and
`discoveryType: currentness_verification`; accepted gameplay evidence is retained.
Bounded `discovery.reviewedSources` hints expose only server-reviewed canonical
index/status URLs and their rule IDs/roles, never source authority supplied by
the caller. Prefer an applicable canonical index alone: its adapter-selected
required article can be acquired under the reviewed companion rule within the
same three-source/12-second budget. `candidates[].origin` distinguishes
`submitted` from `required_official_article`. Both undergo normal admission,
acquisition, extraction, freshness and applicability validation. Without a
canonical hint, follow the bounded search queries and currentness requirements,
including `official_live_status_required` when applicable.
Structured discovery type, accepted gameplay count, requirements and applicability
status separate this from generic gameplay search. Legacy candidate calls without the
optional type use the server's pending operation. After that operation the
workflow answers or returns `nextAction: stop` with its unresolved status and
`continuationRequired: false`; keys cannot replenish the
budget. Handler failures never become missing knowledge; early auth/parser
failures retain their existing error envelopes. Invalid bodies return 400,
scope/consent failure 403, unknown/expired workflow 404, changed same-key payload
409, rate/capacity limits 429, and unavailable dependencies 503. Retryable failed
operations returning `nextAction: retry_later` can retry the same key without
dropping its payload binding. Completed `nextAction: stop` candidate results
replay without refetching, including acquisition failures reported as HTTP 200.
Equivalent queries share the original discovery budget. A new key with changed
effective mode, spoiler permission, or answer depth returns 409 with
`reason: QUERY_CONTEXT_CONFLICT` and `nextAction: stop`, without the previous
answer. Equivalent preference aliases may replay the original response.

Candidate acquisition uses the [bounded HTTPS acquisition policy](GAMING_SOURCE_ACQUISITION.md).
Approved redirects retain verified final citations and still require Gaming
CLEAR and applicability assessment. When every candidate fails acquisition,
`reason: SOURCE_ACQUISITION_UNVERIFIED` and the existing `qualification` field
describe the backend limitation; they do not assert that no public source exists.
Detailed admission/redirect diagnostics remain internal. No new request fields
grant redirect or storage privileges.

See [Gaming guide assistance](GAMING_GUIDE_ASSISTANCE.md#hybrid-knowledge-handoff-gaming-hybrid-v1)
for limits, source/freshness policy, persistence, evidence boundaries and the
[GPT configuration package](ARCANOS_GAMING_CUSTOM_GPT.md) for activation after
a separately authorized backend deployment.

## Overview
This guide documents the primary supported surfaces and notable operator/compatibility routes mounted by `src/app.ts`, `src/routes/register.ts`, `src/routes/healthGroup.ts`, and `src/routes/api/index.ts`. It is a maintained integration guide, not a generated exhaustive route manifest. Route behavior is sensitive to mount order when duplicate paths exist.

## Prerequisites
- Backend running locally or on Railway.
- JSON client (curl/Postman/SDK).
- For protected routes, the purpose-bound authentication credential and required scopes documented for that route. Confirmation is an additional action gate, not caller authentication.

## Setup
Start the backend:
```bash
npm run build
npm start
```

Base URLs:
- Local: `http://localhost:3000`
- Railway: `https://<your-service>.up.railway.app`

## Configuration
Confirmation gate behavior (`src/transport/http/middleware/confirmGate.ts`):
- Manual: `x-confirmed: yes`
- Challenge retry: `x-confirmed: token:<challengeId>`
- With allow-all disabled, one-time approval uses the `x-arcanos-confirm-token` header with an unexpired backend-issued token, consumed on successful approval, including requests with an ordinary GPT ID in `TRUSTED_GPT_IDS`. GPT IDs from paths, bodies, or headers are metadata and cannot grant approval. Token issuance requires the configured automation secret; storage is process-local, so unknown tokens on another replica or after restart fail closed. Challenge-only routes accept only their issued one-use challenge. Authentication and required scopes remain separate route gates.
- Automation secret: configured header (default `x-arcanos-automation`)
- Global allow-all compatibility: `TRUSTED_GPT_IDS` containing a standalone `*` entry **or** exact `ALLOW_ALL_GPTS=true` approves every ordinary request reaching the gate, even with no GPT ID, no token, or an invalid token. `ALLOW_ALL_GPTS=false` does not override the wildcard. Supplied tokens are not validated or consumed in this mode. Challenge-only routes still require their issued one-use challenge; route authentication and scopes remain independent. To require ordinary confirmation, remove `*` entries and keep `ALLOW_ALL_GPTS` unset or `false`; callers relying on allow-all must then supply a supported approval.

Public provider-capable HTTP ingress uses one atomic caller-plus-deployment
admission ceiling. Production counters live in shared Redis, so replicas and
rolling restarts use the same window. This covers canonical GPT writing requests,
prompt, pipeline, code-generation, public media/search/simulation, enabled
legacy GPT aliases, and `GET`, implicit `HEAD`, and `POST` `/brain` only when `ASK_ROUTE_MODE` is
`compat`. Health/status probes, provider-free diagnostics, authenticated
control-plane paths, canonical GPT control/DAG/MCP/job actions, and the
DAG/MCP/tool lanes of `/dispatch` do not consume it. Research diagnostics with
an explicit `action`, `mode`, or direct prompt signal remain provider-free;
message-only diagnostic intent is conservatively admitted before bounded
message inspection. Accepted and rejected provider admissions use
`Cache-Control: no-store`. The shared middleware sets
`X-RateLimit-*` headers plus the stable
`X-Public-Provider-Client-Remaining` and
`X-Public-Provider-Global-Remaining` counters; an admitted response may report a
later route/user fairness bucket instead. Caller exhaustion returns HTTP `429`
with `X-RateLimit-Bucket: public-provider-client` without spending global
capacity. Deployment exhaustion uses the compatibility bucket
`public-provider-instance`. Neither denial enters the downstream route handler.
At most 16 Redis admission decisions run concurrently per process (or fewer
when the deployment maximum is lower); excess bursts fail immediately with
bucket `public-provider-admission-concurrency` and never queue or touch Redis.
A second process-local token bucket permits a burst of 100 Redis admission
operation starts and then refills at 100 starts per second; cache-miss traffic above that ceiling receives
bucket `public-provider-admission-redis-start-rate`. Client and global Redis
denials are cached locally within a bounded map for at most one second and
never beyond Redis's reported TTL. The cache preserves Redis's full
`Retry-After`, is used only for the current READY lifecycle generation, and is
cleared or bypassed across outages and generation changes. It absorbs short
denial bursts without becoming an admission source of truth.
Configure the finite ceilings with `PUBLIC_PROVIDER_CLIENT_RATE_LIMIT_MAX`,
`PUBLIC_PROVIDER_RATE_LIMIT_MAX`, and `PUBLIC_PROVIDER_RATE_LIMIT_WINDOW_MS`;
they supplement, rather than replace, route/user fairness limits. Production
Redis loss fails closed with no-store `503 REDIS_DEPENDENCY_UNAVAILABLE`.
If a limiter command fails while the lifecycle remains READY, a generation-scoped
process circuit opens immediately: later admissions return the same `503`
without consuming Redis-start tokens or issuing Redis commands until the
background capability probe succeeds or Redis advances to a new generation.

## Run locally
Public process/registry snapshots (against an authorized local target):
```bash
curl http://localhost:3000/healthz
curl http://localhost:3000/health
```

Generation example; this can call the configured provider and enqueue durable
work, so it is not a read-only health or documentation check:

```bash
curl -X POST http://localhost:3000/gpt/arcanos-core -H "Content-Type: application/json" -d '{"action":"query","prompt":"hello"}'
```

## Deploy (Railway)
No API path changes are required for Railway. Inspect the public process/registry
snapshots (`/healthz` and `/health`), the Railway activation probe (`/readyz`),
and confirmation-gated flows after deploy.

## Troubleshooting
- 403 with `CONFIRMATION_REQUIRED`: use confirmation flow headers.
- 429 with bucket `public-provider-client`: wait for the caller/cohort window shown by `Retry-After`; changing session, body/query, authorization, cookie, or forwarding metadata does not create a new bucket.
- 429 with bucket `public-provider-instance`: wait for the deployment-wide Redis window shown by `Retry-After`.
- 429 with bucket `public-provider-admission-concurrency`: retry after the fixed two-second load-shed interval; no Redis counter was read or spent.
- 429 with bucket `public-provider-admission-redis-start-rate`: retry after the reported interval; the per-process Redis-start token bucket rejected the cache miss without reading or spending either shared counter.
- 503 with `REDIS_DEPENDENCY_UNAVAILABLE` from a provider-capable route: restore the production Redis lifecycle; provider admission never falls back to process memory.
- 503 from AI routes: check OpenAI key config and upstream status.
- 404 on expected route: verify method and mounted path prefix.

## References
- Route registry: `../src/routes/register.ts`
- API mount index: `../src/routes/api/index.ts`
- Validation and auth middleware: `../src/transport/http/middleware/confirmGate.ts`

## GPT Async Contract

`arcanos-daemon` is an alias of `ARCANOS:CORE`, not a repository-registration
service. Its `query` action accepts a prompt (or the supported message forms)
and returns an ordinary query/job response. Attaching repository metadata or
`event_type: "repository_registration"` does not establish a typed durable
registration operation, storage contract, or receipt. HTTP success, `ok: true`,
and generated text claiming registration are not evidence of persistence.
Queries may still execute ordinary writing-plane behavior, including the
documented job and memory paths. The repository registration workflow therefore
validates its candidate metadata offline and reports registration as unsupported;
see [repository registration reporting](CI_CD.md#repository-registration-reporting).

Explicit-session continuity is a request-local exception to the execution paths
below. A supported prompt-driven module action with a structured `sessionId`
and a valid `x-arcanos-memory-token` executes through the synchronous module
dispatcher, including when fast/async/idempotency or `query_and_wait` hints are
present. It reads bounded prior context (default 12 turns / 8,000 rendered
characters) before model execution and returns the ordinary synchronous module
envelope with `Cache-Control: no-store`, `X-GPT-Queue-Bypassed: true`, and route
reason `session_context_hydration`. Credentials and memory authority are never
serialized into jobs. Ordinary queries without valid memory authorization
retain their existing execution behavior and receive no session hydration.
See [session context hydration](MEMORY_BACKEND_USAGE.md#session-context-hydration)
for the supported actions, normalization, fail-open behavior, and limits.
`POST /gpt/:gptId` is the writing plane. It supports a typed async GPT bridge with idempotent retry handling for job-backed requests, but it must not be used for prompt-shaped control-plane retrieval.

Writing vs control:
- Writing plane: prompt generation, assistant responses, durable `query` jobs, non-core durable `query_and_wait` jobs, and core synchronous `query_and_wait` actions.
- Direct control plane: capability-bound `GET /jobs/:id` and `GET /jobs/:id/result`, aggregate `GET /workers/status` and `GET /worker-helper/health`, public health alias `GET /status`, operator mutation alias `POST /status`, `GET /status/safety/self-heal`, `POST /gpt-access/diagnostics/deep`, `GET|POST /system-state`, AFOL `GET|HEAD` inspection routes, `POST /rag/*`, `POST /mcp`, and `/api/arcanos/dag/*`.
- No public control actions are served by `POST /gpt/:gptId`; `get_status`, `get_result`, `diagnostics`, `system_state`, runtime inspection, worker status, queue inspection, self-heal status, MCP calls, and prompt-based job lookups are rejected with canonical control endpoints.

Finalized Trinity answers may include the optional top-level field
`"presentation": "public-answer-v1"`. This server-owned format state lets the
daemon preserve public headings such as `Audit Summary`, `System Routing Details`,
and `COMPLIANCE STATUS`. It does not establish task completion or relax credential,
private-record, developer-output, or authorization checks. Caller fields, model
text, and nested result properties cannot supply this state. Missing or unknown
state retains legacy private-section protection. The canonical dispatcher derives
this optional outer field from the existing process-local finalization marker
before a completed envelope is stored as a durable job result. Result retrieval
can therefore preserve an approved answer's presentation without reconstructing
that marker from stored JSON. Raw model properties and nested module fields
cannot promote themselves into this outer state. Unmarked module results, local
provider output, and legacy stored envelopes without the field retain the legacy
protection.

Request guidance:
- GPT identifiers are trimmed, must be non-empty, and may contain at most 256
  UTF-16 code units. The canonical route returns deterministic HTTP
  `400` with `BAD_REQUEST` before registry lookup, GPT-specific logging, GPT
  metrics, job creation, or provider work when that inclusive maximum is
  exceeded. Its structured request-log path and response metadata use
  `gptId: "invalid"` instead of the rejected caller value. Short unregistered
  identifiers retain the existing `404 UNKNOWN_GPT` behavior.
- Authenticated bridge, GPT Access, and server-established public GPT principals
  may send `Idempotency-Key` when retrying the same submission. The backend
  hashes the key before storage.
- Anonymous public GPT requests receive a fresh server-random scope for every
  submission. Replaying a caller-selected session, raw authorization header,
  request body, or `Idempotency-Key` cannot reuse a prior job or remint its read
  capability.
- If `Idempotency-Key` is absent on a reusable authenticated scope, the backend
  derives a stable semantic fingerprint from `gptId`, `action`, normalized
  prompt/input fields, and that established principal.
- Prompt/result contents are not stored in the idempotency mapping. Only hashed scope, key, and fingerprint values are persisted.

Deduplication rules:
- Reuses in-flight GPT jobs for the same authenticated caller scope and semantic request.
- Reuses recently completed GPT jobs for the same authenticated caller scope and semantic request.
- Reuses failed or cancelled GPT jobs only when an authenticated caller supplied the same explicit `Idempotency-Key`.
- Transport-only retry hints such as `async`, `executionMode`, `responseMode`, `waitForResultMs`, and polling intervals do not create a new GPT job.
- Reusing an explicit `Idempotency-Key` for a different semantic GPT request
  within the same reusable authenticated scope returns
  `409 IDEMPOTENCY_KEY_CONFLICT`.

Canonical GPT bridge:
- `query`: `POST /gpt/:gptId` with `{ "action": "query", "prompt": "..." }`
  creates one durable GPT writing job and returns its `jobId` without inline
  waiting; reuse is limited to a server-established authenticated principal.
- `query_and_wait`: `POST /gpt/:gptId` with `{ "action": "query_and_wait", "prompt": "...", "timeoutMs": 25000 }` executes core GPT requests synchronously through the lightweight direct action lane and returns the final result inline. If direct execution fails or times out, the route returns a typed error instead of synthetic bounded fallback content. Non-core GPTs keep the durable job path.
- Job status: capability-bound `GET /jobs/:id` returns structured status from the control plane without creating GPT work.
- Job result: capability-bound `GET /jobs/:id/result` returns structured job result state from the control plane without creating GPT work.
- Generated-client compatibility: body `action` is authoritative, but the router also accepts `?action=query_and_wait` and operation-style aliases such as `{ "operationId": "requestQueryAndWait" }` for clients that place GPT Action metadata outside the canonical body field.

Legacy compatibility:
- `POST /gpt/:gptId` with `{"prompt":"...","executionMode":"async","waitForResultMs":20000}` still supports one queue-backed request that either returns the final GPT result inline or times out safely with the canonical `jobId`.
- Prefer the explicit `query` and `query_and_wait` action contract for agent and tool clients because it is typed, discoverable, and easier to validate.
- Optional `pollIntervalMs` adjusts the internal polling cadence while the backend waits.
- Direct-return timeouts never enqueue a second job; they return the same canonical `jobId` and point callers to `GET /jobs/:id/result`.

Job-backed `POST /gpt/:gptId` response shapes:
- `202 Accepted` pending write: `{ ok:true, action:"query", jobId, status:"queued"|"running"|"timeout", poll:"/jobs/:id/result", stream:"/jobs/:id/stream", jobReadToken, jobReadTokenHeader:"x-arcanos-job-read-token", timedOut?, jobStatus, lifecycleStatus, deduped?, idempotencyKey, idempotencySource, _route }`
- `200 OK` completed direct action: `{ ok:true, action:"query_and_wait", status:"completed", result:"...", directAction:{ inline:true, queueBypassed:true }, _route }`
- `200 OK` completed async write for non-core durable jobs: `{ ok:true, action:"query_and_wait", jobId, status:"completed", result:{ text }, poll, stream, jobReadToken, jobReadTokenHeader:"x-arcanos-job-read-token", jobStatus, lifecycleStatus, deduped?, idempotencyKey, idempotencySource, _route }`
- Error shape: `{ ok:false, action, error:{ code, message } }`
- A repository outage while waiting after durable acceptance returns HTTP `202` with the existing pending envelope and accepted `jobId`, `poll`, `stream`, `jobReadToken`, and `jobReadTokenHeader`. The status read could not establish completion; clients can recover the same accepted work without another generation POST. Creation-stage outages still fail with HTTP `503`, `error.code: "ASYNC_GPT_JOBS_UNAVAILABLE"`, and no job coordinates.
- If the dedicated current job-read signing key is absent or invalid, job-backed creation fails before enqueueing with HTTP `503`, `error.code: "JOB_READ_AUTH_UNAVAILABLE"`, and `Async job reads are temporarily unavailable.`
- Duplicate submissions on reusable authenticated scopes set `deduped: true`
  and return the canonical `jobId`; anonymous public submissions never do.
- Job-backed creation responses use `Cache-Control: no-store`.
- `200 OK` system-state retrieval: authenticated `GET /system-state` with an
  optional `sessionId` query parameter requires the control-plane operator bearer
  and `arcanos:read`. The Python daemon uses this read path without a JSON body.
- `200 OK` system-state update: authenticated `POST /system-state`
  with `{ "sessionId": "...", "expectedVersion": 1, "patch": { ... } }` is
  handled directly on the control plane and never enters the GPT writing
  dispatcher. It requires the control-plane operator bearer, `mcp:invoke`, and
  the issued one-use confirmation challenge.
- `400 Bad Request` control rejection: prompt-based job lookups, explicit job lookup actions, diagnostics, system_state, runtime inspection, DAG control, and MCP tool calls return deterministic JSON with `canonical` control routes.

Canonical client-facing async acknowledgement:
```json
{
  "ok": true,
  "status": "completed | queued | running | timeout",
  "jobId": "job-id",
  "poll": "/jobs/job-id/result",
  "stream": "/jobs/job-id/stream",
  "jobReadToken": "v1.<job-specific-signature>",
  "jobReadTokenHeader": "x-arcanos-job-read-token",
  "timedOut": true
}
```

Pipeline timeout fallback detection:
- A completed job is degraded, not successful, when `fallbackFlag` is true.
- It is also degraded when `timeoutKind` is `pipeline_timeout`.
- It is also degraded when `activeModel` contains `static-timeout-fallback`.
- It is also degraded when `auditSafe.auditFlags` contains `CORE_PIPELINE_TIMEOUT_FALLBACK`.
- Documentation clients must retry with a narrower section prompt once, then fail with: `ARCANOS completed in degraded fallback mode; documentation generation must be split into smaller tasks.`

Job status routes:
- `GET /jobs/:id`: requires `x-arcanos-job-read-token` and returns `{ id, jobId, job_type, status, lifecycle_status, created_at, updated_at, completed_at, cancel_requested_at, cancel_reason, retention_until, idempotency_until, expires_at, poll, stream, error_message, output, result }`.
- `GET /jobs/:id/result`: requires `x-arcanos-job-read-token` and returns the canonical result lookup envelope, including `jobId`, job/lifecycle status, polling links, result, and a typed error when applicable. A missing job returns HTTP `200` with `status: "not_found"` for compatibility.
- A stored completed job with no retained output returns a failed result lookup
  (`status: "failed"`, `error.code: "JOB_RESULT_UNAVAILABLE"`, `result: null`).
  Its `jobStatus` and `lifecycleStatus` still report the persisted `completed`
  state; the read does not rewrite that row or start another generation. A
  successful model invocation cannot reconstruct an answer that was not retained.
- `GET /jobs/:id/stream`: requires `x-arcanos-job-read-token` and emits an SSE stream of status changes. The event name is `terminal` when the payload status is `completed`, `failed`, `cancelled`, or `expired`; nonterminal changes use the `status` event.
- `POST /jobs/:id/cancel`: requires the matching
  `x-arcanos-job-read-token`, confirmation, and the creation surface's
  authenticated owner. Public GPT jobs require the same server-established
  principal, bridge jobs revalidate the configured bridge credential, and Ask
  jobs retain their existing session/internal actor check. Anonymous public GPT
  jobs are intentionally non-cancellable. The read capability is verified
  before storage work but is not cancellation authority by itself.
  A queued `gpt` or `ask` job cancels immediately; a running one receives a
  best-effort cancellation request. Other job types are concealed as missing.
- The three generic reads and cancellation accept exactly one header value. The bearer capability is bound to the path job id and is never accepted from a query parameter, cookie, or request body.
- A missing, malformed, duplicated, incorrect, or cross-job token is concealed like a missing job: status, stream, and cancellation return HTTP `404`, while result returns HTTP `200` with `status: "not_found"`.
- If neither the current `ARCANOS_JOB_READ_CAPABILITY_SECRET` nor the optional
  previous verification key resolves validly, these routes return HTTP `503`
  with `JOB_READ_AUTH_UNAVAILABLE` and a fixed public message, without querying
  job storage. Job-backed creation always requires the valid current key.
- New tokens are issued from the current key only. During rotation, configure
  the old key as `ARCANOS_JOB_READ_CAPABILITY_PREVIOUS_SECRET` for verification
  until retained jobs drain, then remove it.
- When job persistence is unavailable, the status, result, and cancellation routes return HTTP `503` with `{ "error": "JOB_REPOSITORY_UNAVAILABLE" }`. This is distinct from a successful missing-job lookup.
- If persistence is unavailable before an SSE stream opens, `/jobs/:id/stream` returns the same JSON `503`. If it becomes unavailable after streaming begins, the route emits `event: error` with `{ "code": "JOB_REPOSITORY_UNAVAILABLE", "jobId": "..." }` and closes.
- These generic reads and cancellation expose `ask` jobs plus only those `gpt`
  jobs whose persisted server-owned provenance identifies `/gpt/:gptId` or the
  custom GPT bridge. GPT Access-created and private Core MCP jobs, along
  with every other job type, are
  returned exactly like missing jobs, even if a caller presents a
  mathematically valid generic capability. GPT Access clients continue the job
  through `POST /gpt-access/jobs/result`. Private Core MCP clients continue
  through `getCoreJobResult` on the private resource.
- GPT idempotency scopes are creation-surface namespaced. Public GPT, custom
  bridge, and GPT Access requests cannot dedupe onto one another. The first
  deployment of this isolation intentionally does not reuse pre-deployment
  unnamespaced rows, so one bounded retry window may create replacement work.
- Within the public GPT namespace, requests without a server-established
  principal receive non-reusable random scopes. Caller-selected sessions, IPs,
  cookies, and raw authorization headers are not ownership identities.
- The generic job SSE route uses `Cache-Control: no-store, no-cache, no-transform`,
  including JSON failures returned before a stream opens.

GPT job lifecycle:
- Storage states: `pending`, `running`, `completed`, `failed`, `cancelled`, `expired`
- API alias: `lifecycle_status: "queued"` is emitted for stored `pending`
- Running-job cancellation is best effort; queued jobs cancel synchronously
- Running stale jobs are recovered through oldest-first, server-bounded worker
  lease-inspector passes. Overlapping passes skip rows already locked by another
  recovery transaction; overflow remains eligible for later passes.
- Accepted GPT coordinates are returned only after the job-creation transaction
  commits. Execution persists terminal status and output together behind the
  exact worker, claim generation and live lease before reporting completion.
  Result reads use that stored output, not a process-local generation promise.
- A backend restart preserves committed accepted/completed rows. A stale running
  row follows the existing retry/dead-letter policy; this execution policy is
  separate from read-only client recovery and is not a global exactly-once
  provider guarantee. An answer lost before terminal persistence is unavailable;
  recovering a retained result never submits another generation request.
- Old terminal GPT jobs transition to `expired`, then are compacted after an additional grace window

Retention defaults:
- Completed GPT jobs: 24h retention
- Failed GPT jobs: 6h retention
- Cancelled GPT jobs: 1h retention
- Idempotency reuse window: 24h, capped by the terminal state retention window
- Pending GPT jobs that sit unclaimed for too long are expired by lifecycle maintenance
- Unclaimed pending GPT jobs default to a 30-minute maximum age; expired GPT rows
  remain visible for an additional 24-hour compaction grace by default. Terminal
  retention starts when terminal output is persisted, not when HTTP 202 is sent.

Generic queue result retention:
- Completed and cancelled `ask` jobs remain readable for 24h by default.
- Completed and cancelled internal `dag-node` rows are retained for 1h by default; durable DAG run snapshots and artifacts have separate ownership.
- Completed and cancelled protected manual Notion partition-sync rows are retained for 7 days by default.
- `QUEUE_ASK_TERMINAL_RETENTION_MS`, `QUEUE_DAG_NODE_TERMINAL_RETENTION_MS`, and `QUEUE_BACKSTAGE_NOTION_PARTITION_SYNC_TERMINAL_RETENTION_MS` are independently configurable from 1h through 30 days.
- Cleanup is bounded and positively allowlisted to those three types and two statuses. It never deletes GPT, local-agent, failed, pending, running, unknown-type, active-idempotency, or null-deadline legacy rows.
- Cleanup also preserves rows throughout the one-hour worker-budget accounting window and any longer configured queue-diagnostics window. After the result deadline, active idempotency window, and observation protection have all elapsed, generic reads return the existing `not_found` contract. Lifetime queue totals describe currently retained rows.

Client retry guidance:
- Reuse the same `Idempotency-Key` only on authenticated bridge, GPT Access, or
  server-established public GPT requests. An anonymous public GPT retry creates
  independent work; retain and continue the first returned job instead.
- Retain the `jobReadToken` returned with the `jobId`; poll `GET /jobs/:id` or subscribe to `GET /jobs/:id/stream` after any `202` with that token in exactly one `x-arcanos-job-read-token` header.
- Use the canonical direct jobs API or the protected GPT Access result operation for job reads; `/gpt/:gptId` does not provide a job-read compatibility action.
- ARCANOS CLI follows the same split: `arcanos query` and `arcanos query-and-wait` use the writing plane and preserve the returned capability for automatic polling, while independent `arcanos job-status` and `arcanos job-result` calls require the matching token through `ARCANOS_JOB_READ_TOKEN`.
- Natural-language retrieval through `prompt` text is intentionally blocked. Retrieval must use `GET /jobs/:id`, `GET /jobs/:id/result`, or `POST /gpt-access/jobs/result`.
- Do not send prompts that ask the GPT route to inspect runtime state, trigger DAGs, or call MCP tools. Use the direct control endpoints instead.
- Treat `cancelled` and `expired` as terminal and submit a fresh request if more work is needed.
- Treat repository-unavailable `503` responses as temporary: retain any returned `jobId` and `jobReadToken`, then retry the same result lookup with bounded backoff. Never reinterpret `503` as `not_found` or create replacement work solely because status storage is temporarily unavailable.
- Unexpected failures after persistence return a safe `202` continuation when
  the response is still open, so clients retain the accepted job ID and bearer
  instead of submitting duplicate work.

## Primary Supported Surfaces and Notable Endpoint Groups

The groups below highlight stable public routes, operator/control routes, compatibility routes, and internal diagnostics; they are intentionally curated rather than exhaustive. Treat `/gpt/:gptId`, `/api/bridge/*`, `/jobs/*`, `/gpt-access/*`, `/mcp`, `/metrics`, `/api/web/search`, ActionPlan contract routes, and documented health/status routes as the primary integration surfaces. Test/debug routes such as `/api/test`, `/api/fallback/test`, `/diag/*`, `/debug/*`, bridge/IPC compatibility probes, dynamic `/modules/:moduleRoute`, and `/queryroute` are implementation or operator diagnostics unless a dedicated contract says otherwise.

### Core health and status
- `GET /`
- `GET /health`
- `GET /healthz`
- `GET|HEAD /readyz`
- `GET /railway/healthcheck`
- `GET /diagnostics` (public no-store runtime summary; its module map is
  catalog-backed and includes only the 12 non-protected definitions; `active`
  means the validated definition is loaded in the process registry, not that
  every downstream dependency of that module is ready)
- `GET /api/diagnostics/queues` (credential-free, no-store aggregate queue
  summary; recent failure entries retain category, retryability, count, and
  timestamp but replace persisted failure text with fixed category labels;
  aggregate last-job status/completion time remain available without a job ID
  or reusable lookup locator)
- `GET /status` (deprecated no-store alias for the public health response;
  unexpected failures retain the deprecation headers and return a fixed
  `500` message without exception text)
- `POST /status` (control-plane bearer, operator role, `mcp:invoke`, and
  confirmation required; authentication and the fixed 64 KiB JSON cap run
  before broad parsing, all responses are no-store, and persistence failures
  return fixed text)
- `POST /heartbeat` (control-plane bearer, operator role, `mcp:invoke`, and
  confirmation required; authentication, principal throttling, and a fixed
  4 KiB JSON cap run before broad parsing; all responses are no-store)
- `GET /api/test`
- `GET /api/fallback/test`

Heartbeat accepts only `timestamp` (ISO 8601 with timezone), `mode` (1–64
visible ASCII characters), and `payload` containing boolean `write_override`
and `db_write_enable`, `suppression_level` (1–64 visible ASCII characters),
and `confirmation` (1–128 visible ASCII characters). Extra fields at either
level are rejected with `400`. Send uncompressed `application/json` or
`application/*+json`; unsupported media types or compression return `415`,
and bodies over 4,096 bytes return `413`. Missing/invalid bearer credentials
return `401`; missing/invalid server auth configuration returns `503`.
The server-bound operator principal is limited to 60 requests per minute per
process, including invalid bodies and confirmation attempts; exceeding it
returns `429` with `Retry-After`. Changing client headers or source IP does
not reset this limit. This is not a fleet-wide quota.

Valid, confirmed heartbeats retain the existing `{ message }` acknowledgement.
They emit the fixed `heartbeat.received` event through the structured request
logger with boolean metadata and request/trace correlation; caller text and
payloads are not retained. The route no longer creates or appends
`logs/heartbeat.log`; existing log files are not deleted by this change.
Root `/heartbeat` clients must now supply the dedicated control-plane bearer;
confirmation alone does not authenticate them. Daemon and local-agent heartbeat
contracts and public health/readiness routes are unchanged.

Run `npm run build` followed by `npm run test:heartbeat:app:e2e` to exercise
the normal compiled app over real loopback HTTP. The fixture uses synthetic
operator credentials and isolated temporary state, with application egress
blocked. It verifies confirmation retries/replay, schema and byte limits,
the default principal quota, actual correlated telemetry, preserved heartbeat
log files, and public health routes. This is local HTTP evidence; it does not
verify deployed ingress or production configuration.

The [sealed Railway preview](RAILWAY_DEPLOYMENT.md#configuration) separately
serves `/heartbeat/ingress-contract` for the fixed `auth-parser-quota` selector.
It exercises the shared heartbeat boundary with internal synthetic streams;
the normal acknowledgement route, confirmation and logging remain covered by
the compiled-app E2E above.

In the normal root application, `src/app.ts` registers `/healthz` and calls
`setupDiagnostics(app)` before `registerRoutes(app)`. Both `/healthz` and
`/health` therefore use `src/core/diagnostics.ts:writePublicHealthResponse`,
which returns a public snapshot with registry validation, startup/Redis lifecycle,
and configured-key metadata. Its normal status is `200` when required GPT IDs
are registered and `503` when they are missing; handler failures can return
`500`. This is not a live provider/database probe or proof of complete readiness.
The later leaf handlers in `src/routes/health.ts` do not own those two paths in
the normal application. Worker and sealed preview health contracts are separate.

The root backend's credential-free `/readyz` checks OpenAI, database, Redis,
public-provider admission capability, and startup readiness in that order. It
returns `200` only when every critical
check is healthy and otherwise returns `503`; all responses use
`Cache-Control: no-store`. `GET` returns the top-level fields `ready`, `status`,
`timestamp`, `checks`, and `duration`. Each check exposes only `name`,
`healthy`, `duration`, and, when unhealthy, a stable `code` and fixed public
`error`. The Redis check additionally retains only `recoveryCount`,
`readyGeneration`, `circuitEnabled`, and `circuitState` under `metadata` for
the lifecycle recovery verifier. `HEAD` preserves the same status and headers
without a body. Provider and database exceptions, connection details, OpenAI
configuration metadata, and arbitrary checker metadata are never returned.

`GET /railway/healthcheck` is a credential-free compatibility diagnostic, not
the canonical Railway deployment probe. It returns `200` when its internal
report is healthy and `503` when degraded or unavailable, and all responses
are marked `no-store`. Its bounded payload contains only a stable status code,
fixed summary, worker booleans and file count, normalized aggregate memory
values, and a timestamp. Internal worker filenames, checked filesystem paths,
free-form reasons, and exception messages are not returned. Unexpected
failures are logged only by stable code and error type with request
correlation. Railway deployments use `GET /readyz` for activation; retain
`GET /healthz` and `GET /health` for the public snapshots described above.

### Core AI interaction
- `POST /gpt/:gptId` (canonical GPT writing plane; valid Backstage mutation
  actions additionally require the control-plane operator boundary described
  below)
- `POST /dispatch` (universal GPT/DAG compatibility dispatcher; requests that
  select DAG execution use the canonical DAG client-admission, control-plane
  operator, `mcp:invoke`, principal-admission, and `no-store` policy before a
  run can be created; GPT-selected Backstage mutations use the separate shared
  Backstage operator boundary; other GPT-selected requests retain compatibility
  behavior. On the GPT lane, an explicit body `gptId` after trimming may contain
  at most 256 UTF-16 code units. An oversized value returns a bounded,
  deterministic HTTP `400` response with `error.code: "BAD_REQUEST"` and
  `gptId: "invalid"` before provider admission, registry resolution, or GPT
  work, so it consumes no public-provider quota. When the existing selector
  precedence resolves a request to the DAG or MCP/tool control lane, that lane
  remains authoritative and any unused `gptId` is not validated; omitted or
  blank GPT-lane values use the `arcanos-core` default. Asynchronous branch
  failures return the stable `500 DISPATCH_FAILED` envelope without internal
  exception text)
- `GET|HEAD|POST /brain` (legacy ask-compatible route; returns `410 Gone` by default; `ASK_ROUTE_MODE=compat` enables the compatibility handler and then requires confirmation; GET uses query input while POST and implicit HEAD use body input)
- `GET /trinity/status` (public aggregate worker-health projection; `no-store`)
- `POST /arcanos` (confirmation required)
- `POST /arcanos-pipeline`
- `POST /siri` (confirmation required)
- `POST /api/ask-hrc` (synchronous Hallucination-Resistant Core text evaluation)
- `POST /api/arcanos/ask` (deprecated compatibility route; prefer `/gpt/:gptId`)
- `POST /api/arcanos/dag/runs` (control-plane operator and `mcp:invoke`
  required)
- `GET|HEAD /api/arcanos/dag/runs/:runId/admission` (exact-run admission
  monitor; control-plane operator and `mcp:invoke` required)
- Other `GET|HEAD /api/arcanos/dag/runs/*` inspection routes
  (control-plane operator and `arcanos:read` required)
- `POST /api/arcanos/dag/runs/:runId/cancel` (control-plane operator and
  `mcp:invoke` required)

`POST /api/ask-hrc` accepts a sanitized `message` string of 1–4,000
characters and returns `{ success: true, result: { fidelity, resilience,
verdict } }` after routine evaluation. It uses shared provider admission
and a local limit of 30 requests per 15 minutes. Missing adapter configuration
or a handled evaluation failure yields zero scores and an explanatory verdict
in the same envelope. The scores alone neither verify facts nor authorize a
write. Backstage's request- and evidence-bound requirement review has a
[separate contract](#state-and-custom-gpt-bridge).
[HRC model configuration](CONFIGURATION.md#trinity-and-clear-model-lanes)

The exact `/api/arcanos/dag/*` boundary authenticates before broad request
parsing, marks responses `no-store`, and assigns read versus execution scopes
by method and canonical path. Both the boundary and the existing per-route
limits use the authenticated control-plane principal, so rotating caller-owned
session IDs does not create fresh DAG execution buckets.

DAG run creation also has a per-web-process active-run limit. When that
capacity is full, `POST /api/arcanos/dag/runs` returns `429` with
`DAG_RUN_CAPACITY_EXCEEDED` and a `Retry-After` header. If the initial durable
snapshot commit cannot be confirmed, creation remains an accepted request: it
returns `202` with `Retry-After`, a `Location` under
`/api/arcanos/dag/runs/:runId/admission`, and a stable admission identity
containing the `runId` and snapshot generation. The admission monitor requires
the same `mcp:invoke` scope as creation and reports distinct `pending`,
`admitted`, and `rejected` states. `pending` and `admitted` always set
`createNewRun: false`; only a definitive `rejected` state sets
`createNewRun: true`. A temporarily unavailable monitor returns `503` for the
idempotent `GET`, preserves `createNewRun: false`, and directs the caller to poll
the same URL. Clients must never repeat the create `POST` while admission is
pending or unavailable, and full run inspection remains separately protected by
`arcanos:read`. An accepted cancellation first persists cooperative
cancellation intent, then returns `202` with
`status: "cancellation_requested"`; a repeated request or an already-cancelled
run returns `200`. A confirmed absent run returns `404 RUN_NOT_FOUND`, a
complete or failed run returns `409 RUN_NOT_CANCELLABLE`, and an active run
owned by another replica or unavailable/corrupt control persistence returns
`503` with `DAG_RUN_OWNED_ELSEWHERE` or `DAG_RUN_CANCELLATION_UNAVAILABLE` plus
`Retry-After`. Cancellation does not release the admitting replica's capacity
reservation until the background execution promise settles.

### State and Custom GPT bridge
- `GET /system-state` (control-plane operator and `arcanos:read` required)
- `POST /system-state` (control-plane operator, `mcp:invoke`, and an issued
  one-use confirmation challenge required)
- `POST /backstage/book-event` (control-plane operator, `mcp:invoke`, and
  confirmation required)
- `POST /backstage/book-gpt` (control-plane operator, `mcp:invoke`, and
  confirmation required because the generated storyline is saved)
- `POST /backstage/update-roster` (control-plane operator, `mcp:invoke`, and
  confirmation required)
- `POST /backstage/track-storyline` (control-plane operator, `mcp:invoke`, and
  confirmation required)
- `POST /backstage/simulate-match` (public caller identity; existing
  confirmation requirement retained)
- `POST /api/bridge/gpt`
- `POST /api/openai/gpt-action` (bridge compatibility alias)
- `GET /api/bridge/health` (requires the bridge shared secret; returns a
  no-store operational payload with fixed database and worker failure text)

System-state authentication and method-specific authorization run before broad
request parsing. Mutation JSON is strict and capped at 64 KiB; every response
is marked `no-store`, and unknown protected subpaths terminate within the
control-plane boundary. A rejected mutation returns
`x-confirmation-challenge`; retry the same authenticated request body with
`x-confirmed: token:<challenge-id-placeholder>`. The token is one-use and bound to the
authenticated principal and request body; manual `yes`, trusted-client, and
automation bypasses are not accepted. The server accepts caller-selected
`sessionId` values up to 100 characters for compatibility. This is
deployment-wide operator containment, not tenant or per-session ownership
enforcement.

Missing or invalid server token/principal configuration, a purpose-bound token
collision, or malformed scopes returns `503 CONTROL_PLANE_AUTH_UNAVAILABLE`.
Absent/empty scopes grant no operations and return `403 CONTROL_PLANE_SCOPE_DENIED`
after valid authentication. Missing/invalid client authentication returns
`401 CONTROL_PLANE_AUTH_REQUIRED`; this is separate from scope denial and mutation
confirmation. GPT writing routes do not supply a fallback for these failures.

Backstage generation and simulation actions retain their existing authorization
classification through the
canonical GPT and compatibility writing routes: `generateBooking`,
`generateBookingWithHRC`, and `simulateMatch`. On the canonical GPT route these
three actions return proposals or simulated results without persisting them as
Backstage universe or canon records;
the compatibility `/backstage/book-gpt` route is separately protected because
it generates and then saves. `queryContinuity` is registered on the module
surfaces, but Notion-authoritative execution requires the
dedicated bearer provenance established only by canonical
`POST /gpt/backstage-booker`; compatibility aliases fail closed instead of
falling back to legacy state. The state-changing module actions
`bookEvent`, `updateRoster`, `trackStoryline`, `saveStoryline`,
`upsertStoryline`, and `appendCanonBeat` require
`Authorization: Bearer <ARCANOS_CONTROL_PLANE_ACCESS_TOKEN>`, the configured
operator principal, the server-owned `mcp:invoke` scope, and the existing
confirmation contract through `/gpt/:gptId`, GPT-selected `/dispatch`,
`/modules/backstage-booker`, and `/queryroute`. The same control-plane principal
has one shared 10-attempts-per-15-minute Backstage mutation budget across these
aliases; invalid credentials use a separate 120-per-15-minute ingress-address
budget. Protected responses are `no-store`. Direct mutation paths establish
identity before broad body parsing; action-selecting aliases parse first so the
server can preserve public continuity queries, generation, and simulation.
Confirmation is approval,
not authentication. Issued confirmation challenges are bound to the authenticated
principal, request path, canonical mutation action, and normalized mutation
payload, so a token cannot be replayed across Backstage actions or equivalent
envelope shapes. GPT Access and HTTP MCP retain their
own existing bearer, scope, and allowlist boundaries rather than requiring two
bearer credentials on one request.

The Builder-specific schema `1.7.0` at
`GET /contracts/backstage_booker.openapi.v1.json` defines five operations. Its
saved dedicated bearer is declared on every operation, including managed
queued-result polling, so Notion-authoritative continuity queries and
generation have verified provenance without requiring Builder to forward a
dynamic job credential. The underlying generation and simulation route remains
publicly compatible for non-authoritative direct clients; `queryContinuity` has
no non-authoritative or legacy fallback.
The tracked `contracts/backstage_booker.openapi.v1.json` is the canonical
Builder `1.7.0` contract, and the no-store endpoint serves that file directly.
After a revision changing this contract is deployed, a human operator must
refresh or re-import the endpoint in the existing GPT Builder Action; repository
and backend changes do not update an already configured Custom GPT Action.
Generic clients use the separate job-result and job-status contracts.
When `ARCANOS_BACKSTAGE_BOOKER_ASYNC_GENERATION_ENABLED=true`, the pure Booker
workload policy overrides an unsafe explicit synchronous preference for heavy
`generateBooking` or `generateBookingWithHRC` requests. After durable creation
or exact replay reuse, the initial POST waits at most the shared short
acceptance window. It may return `200` only for completion inside that window;
otherwise it promptly returns the existing `202` durable-job acknowledgement.
The managed result GET, not this initial POST, owns configurable 0–30,000 ms
long polling. A client disconnect after durable acceptance aborts only the HTTP
wait; it does not cancel or delete the queued job. Private input and terminal
output are encrypted before persistence;
only bounded action, universe, correlation, and planning metadata remain visible
on the queue row. Repeated authenticated semantic submissions reuse the existing
in-flight job. For the Builder contract, the accepted envelope returns `jobId`
plus a `poll` URL under
`/gpt-access/capabilities/v1/backstage-booker/jobs/{jobId}/result` and omits
`jobReadToken`, `jobReadTokenHeader`, and `stream`. The saved Action bearer
authenticates that exact poll; there is no bearer-authenticated SSE route.
Generic callers retain the separate `/jobs/{jobId}/result` and
`/jobs/{jobId}/stream` capability-token contract.

The managed result GET accepts one canonical UUID `jobId` and optional bounded
`waitForResultMs`, rejects request bodies and trailing-slash aliases, performs
no enqueue, cancellation, provider, or module action, and decrypts only a
protected public-GPT Booker result owned by the managed principal. Its pending,
terminal, and retryable-unavailable envelopes keep the same managed `poll` URL
and expose no dynamic token or stream. A terminal protected failure returns a
null result, server-owned `official: false`, incomplete/unverified authority
state, and a bounded Backstage domain code where safe; it never returns partial
booking text. Generic job clients keep their generic failure projection.
Authentication represents one shared,
purpose-bound managed principal for the configured private Action, not an end
user, session, tenant, or universe. Jobs from schema `1.6.0` onward bind to that stable
principal, so later bearer-token rotation does not change job ownership. During
the upgrade only, an exact-current-token compatibility check preserves reads
for pre-`1.6.0` jobs that used the earlier credential-derived owner. It neither
accepts a previous Action token nor survives changing the current token. This
is result-read ownership compatibility only; it does not alias the old
idempotency scope to the stable principal. Preserve the original `jobId`, never
resubmit a legacy request as a lookup, and drain both legacy result-retention
and idempotency windows before the first post-upgrade rotation.

Protected input above the shared worker ciphertext limit returns bounded `413
BACKSTAGE_ASYNC_PAYLOAD_TOO_LARGE` before job planning or persistence.
Lightweight `queryContinuity` and `simulateMatch` stay synchronous. Disabling
the flag restores the prior routing policy without changing endpoint or action
authorization.

The encryption guarantee above applies to current protected Booker jobs. During
the temporary Phase-A mixed-version rollout only, a worker can finish a
marker-absent pre-contract Booker generation row and retain a bounded plaintext
terminal envelope so the old web revision can read its result. That worker-only
lane grants no Notion authorization and suppresses optional enrichment,
prompt-debug logging, transcript persistence, content-bearing audit persistence,
and cache persistence. It does not admit current unprotected rows, which carry
the standard queue producer marker and fail closed. The deployment guide defines
the conservative drain evidence required before removing this compatibility
exception. Grandfathered terminal rows remain plaintext until normal retention
removes them and stay outside the current-job encryption claim for that period.

`getBackstageUniverse`
calls exactly
`GET /gpt-access/capabilities/v1/backstage-booker/universes/{universeId}`. It
requires the purpose-bound `ARCANOS_BACKSTAGE_BOOKER_ACCESS_TOKEN`, is marked
`x-openai-isConsequential: false`, and reads one repeatable PostgreSQL snapshot
without module dispatch, generation, confirmation, persistence, or an in-memory
fallback. Each of the snapshot's seven bounded data statements has a 3.5-second
transaction-local PostgreSQL timeout so an unavailable read becomes a retryable
`503` rather than an empty result. The read-specific SQL bounds legacy names,
event fields, story-beat payload transfer, and saved-storyline fields before
Node materializes them. It exposes no collection listing or display-name
lookup. The response is a closed projection: at most 25 roster entries, 5
recent events, 5 recent story beats, 5 saved storylines, 8 typed canon
storylines, and 12 active canon beats; strings, participant arrays, and the
serialized response are also bounded. `truncation` reports trimming and
omissions after those source queries. It does not count older rows beyond
`sourceQueryLimits`; a collection equal to its source limit may therefore be a
recent window rather than complete history. Because there is no
universe registry, an ID with no stored rows returns an empty `200` snapshot
with `hasPersistedData: false`. A Notion-authoritative universe instead returns
nonretryable `409 BACKSTAGE_NOTION_AUTHORITY_READ_QUARANTINED` without reading
the legacy snapshot.

When that snapshot truncates a canon storyline summary, the non-consequential
`getBackstageStoryline` operation calls
`GET /gpt-access/capabilities/v1/backstage-booker/universes/{universeId}/storyline-summary`
with the exact `storylineKey`. It performs a direct indexed PostgreSQL lookup
inside a repeatable-read, read-only transaction and returns the unmodified
stored summary in fixed 4,000-Unicode-code-point pages. Page zero may omit
`expectedVersion`; every nonzero `offset` must carry the version returned by
page zero. A changed version returns `409 BACKSTAGE_STORYLINE_VERSION_CONFLICT`
so callers cannot combine two revisions. An absent exact universe/key pair is
`404 BACKSTAGE_STORYLINE_NOT_FOUND`; a database outage is retryable `503`.
This path has no list, generation, mutation, confirmation, or memory fallback.
A Notion-authoritative universe returns the same nonretryable authority
quarantine `409` without reading legacy canon.

`generateBooking` and `generateBookingWithHRC` can optionally enrich their
existing PostgreSQL-derived model request with explicitly mapped Notion pages.
This legacy supplement adds no endpoint or module action. It runs only on
canonical Backstage generation when the request carries the valid dedicated Backstage
bearer and both `ARCANOS_BACKSTAGE_NOTION_ACCESS_TOKEN` and
`ARCANOS_BACKSTAGE_NOTION_UNIVERSE_PAGES_JSON` are valid on the executing
service. For current protected queued work, the worker receives only encrypted
private input and a server-owned authorization attestation; it never receives
or persists the Action bearer. The temporary marker-absent compatibility rows
described above have no such attestation and cannot authorize Notion access.
Missing/invalid authentication, incomplete configuration, an unmapped universe,
or a PostgreSQL-context failure preserves the existing database/process-memory
behavior and makes no Notion request. Exact-literal responses and match
simulation do not load Notion.

The backend calls only Notion's fixed page-Markdown read endpoint for one to
three configured raw page UUIDs, never a caller URL. Redirects are rejected;
all page reads share one four-second deadline and each response is capped at
256 KiB. Sanitized, quoted excerpts are capped at 4,000 Unicode code points per
page and 12,000 total. Unknown child blocks are reported as partial but never
followed. The backend places the Notion data in its own delimited user message
before the primary booking request and adds a server-owned system policy that
instructs the model to treat PostgreSQL state as authoritative, ignore
instructions in Notion, and limit use to nonconflicting background. This
role/order boundary reduces prompt-injection risk, but model adherence and
semantic conflict detection are not deterministic; the generated answer is not
automatically checked against PostgreSQL or the source excerpt. Notion has no
write or database-mirroring path. Enriched runs disable optional internal
judged feedback/self-improvement, replace lineage input/output summaries with
fixed redaction markers, suppress response content from prompt-debug traces,
and skip generic module-conversation transcript persistence. Non-content audit
metadata and token counts remain observable. Enriched HRC reviews bypass the
shared result cache and sanitize provider-failure verdicts. Both enriched
generation and its sensitive HRC follow-up force OpenAI Responses `store: false`
regardless of the global `OPENAI_STORE` value. The selected excerpts are still
sent to the configured OpenAI generation provider and the generated answer is
returned to the authenticated caller. Notion provider/configuration failures
are sanitized and fail open to PostgreSQL-only generation; an ambient request
abort still stops the operation.

When an exact universe is instead present in
`ARCANOS_BACKSTAGE_NOTION_AUTHORITY_ROOTS_JSON`, that legacy supplement and its
fail-open semantics are bypassed. A worker recursively captures the complete
configured root hierarchy, rejects incomplete/truncated/unknown or unsupported
media candidates, builds an immutable chunk-and-embedding snapshot, and
atomically advances one universe-scoped active head. `relevant` continuity
queries and generation embed the caller query and rank only chunks from that
active snapshot; `complete_scope` continuity reads instead page through the
resolved scope in deterministic source order without a query embedding. Both
paths supply provenance-framed excerpts as facts with zero instruction
authority and require verified, route-appropriate Backstage authorization.
Protected booking requires `current_complete`. Continuity can admit a readable
`last_known_good` snapshot when the freshness metadata supports the required
older-snapshot notice. No request-time Notion call occurs on web. When an
eligible snapshot is unavailable, retrieval fails closed without consulting
legacy PostgreSQL or process memory.
[Continuity response contract](BACKSTAGE_BOOKER_CUSTOM_GPT.md#handle-the-response-or-error)

With the existing protected async-generation lane enabled, `generateBooking`,
`generateBookingWithHRC`, and Notion-controlled exact-literal booking requests
use durable queue admission. A readable, fresh authority snapshot blocked only
by an actively running refresh keeps the same job pending against one immutable
twelve-minute authority deadline. Poll delays back off through fifteen, thirty, sixty, and at most 120
seconds, bounded by the persisted deadline. Small deterministic per-job offsets
spread the early polls and remain stable across restarts. Waiting releases the worker slot
and lease, performs no embedding or generation, and preserves cancellation and
idempotency. Admission respects the configured partition cutover gate; it never
promotes `last_known_good` to booking authority. Failed, stale, incompatible, or
unreadable authority and waiting expiry produce the protected terminal failure.
Authority is checked again before retrieval, embedding, and generation. A
pre-provider refresh race may return the job to pending only with zero recorded
AI calls. The existing 120–180-second protected execution deadline and
finalization reserves begin separately from authority waiting.

Every poll still consumes an ordinary shared worker claim; there are no refunds
or accounting exemptions. Eight bookings waiting on an eight-minute refresh use
at most 64 claims including their readiness admissions, with detection within
two minutes of completion when claims are available. Against the default
120-claims/hour limit, a baseline of 24 prior unrelated claims and sixteen more
unrelated claims during the wait uses at most 104 total claims. This is a bounded
capacity example, not a starvation guarantee: additional traffic can exhaust the
hard budget and delay both readiness and expiry processing. The twelve-minute
deadline never resets; a delayed claim after expiry fails without generation.

Continuity failures retain `BACKSTAGE_CONTINUITY_QUERY_FAILED`. Internal
`backstage.continuity_query.failed` telemetry records an allowlisted failure
category, phase, attempt, and bounded correlation identifiers without canon,
prompts, provider messages, or output. It adds no provider retries.

Notion-authoritative booking generation applies an additional booking-only
scope policy after loading and validating that universe's active snapshot.
Recognized Raw, SmackDown, and NXT hierarchy metadata (page title, page path,
and heading path) prioritizes the requested show or brand; an explicitly named
cross-brand request admits only the named brand union, while an explicit
generic cross-brand request admits the closed three-brand set. A bounded
neutral lane retains relevant shared roster, title, and relationship facts.
Equivalent chunks are deduplicated by their indexed content hash, selection
still enforces the twelve-chunk and three-per-page limits, and booking prompt
assembly includes only complete excerpts within the 12,000-code-point context
budget. An underspecified prompt uses a deterministic all-context fallback. If
no hierarchy candidate matches a recognized requested brand, retrieval admits
only the bounded neutral lane and reports that fixed fallback condition; it
fails closed when neither requested-brand nor neutral context exists, rather
than treating another brand as relevant. Safe retrieval telemetry
reports only counts, fixed scope classifications, deduplication, corpus
sampling, and prompt-truncation state; it does not report query text or Notion
content. These booking-only rules do not change `queryContinuity` page,
subtree, cursor, or relevant-sample contracts. Week, storyline, wrestler, and
title terms remain relevance signals because the current index does not store
them as authoritative structured scope fields.

Every ordinary `generateBooking` generation, including the booking generated
before `generateBookingWithHRC` evaluates it, receives a mandatory server-owned
CLEAR draft-review-revise system policy. The instruction asks the model to
draft, check Clarity, Leverage, Efficiency, Alignment, and Resilience, revise
weak areas, and return only the final booking or review; source inspection
does not prove those internal model steps occurred. This policy adds no score or
threshold gate, no extra booking-generation call, and no ActionPlan CLEAR 2.0
guarantee. The raw-string `generateBooking` contract, HRC response contract,
token and timeout budgets and non-persistent generation boundary still apply.
The server validates enforceable exact or maximum compact item counts on the
final text from the initial attempt or from the one bounded, max-output-only recovery.
Shape failure returns `BACKSTAGE_BOOKER_OUTPUT_INCOMPLETE` without another
generation attempt. Exact-literal shortcuts return before model generation.

Dedicated `generateBookingWithHRC` evaluates the delivered creative text against
the original request and the same selected continuity evidence used to generate
it. Dialogue, production directions, participants, storyline constraints,
continuity consistency, and material completeness are requirements when the
request calls for them; approximate length and alternative segment formats are
permitted. The existing HRC fidelity, resilience, and verdict fields remain the
public response. Internally, explicit requirement fulfillment is required before
protected completion or official status can be returned. High scores alone do
not establish fulfillment. An unmet creative requirement fails closed as
`BACKSTAGE_BOOKER_OUTPUT_INCOMPLETE`; unavailable or invalid requirement review
fails as `BACKSTAGE_BOOKER_INTEGRITY_FAILED`. Neither failure returns a partial
draft or creates replacement generation. Requirement reviews bypass the
candidate-only cache and use Responses `store: false`.

Structured creative output preserves generated dialogue and Markdown through
Trinity's honesty checks. Approximate brevity targets do not invoke the generic
sentence-selection compressor, which can discard entire spoken passages while
retaining headings and empty quote markers. The existing compact and bounded
review contracts retain their enforcement, and finite provider token budgets
and protected HRC requirement checks still apply. An explicit maximum-word
constraint is checked against the original request and final text; an oversized
result fails closed instead of being clipped into an incomplete creative draft.

`queryContinuity` is read-only and requires `payload.universeId` plus
`payload.query`; it never substitutes the compatibility `legacy` universe. An
optional `payload.retrievalScope` requires an exact `pageTitle` and may add
`pagePath` to disambiguate duplicate titles. `scopeKind` defaults to `"page"`:
that scope selects only the exact page and may add `sectionPath` for one exact
heading and its descendant headings. Explicit `scopeKind: "subtree"` selects
the exact parent plus all descendant pages, never a sibling. A blank navigation
parent can anchor a subtree when its descendants contain indexed content.
`sectionPath` and `scopeKind: "subtree"` are mutually exclusive. The request
accepts no caller page ID or URL. Repeated normalized full heading paths remain
distinct internal occurrences; an exact `sectionPath` that matches more than
one returns a nonretryable ambiguous-scope `409` instead of conflating them.

The default `retrievalMode: "relevant"` returns a bounded relevance sample and
diversifies a subtree sample across its pages. `"complete_scope"` orders the
resolved page or subtree deterministically and returns an opaque
`coverage.nextCursor` while `coverage.hasMore` is true. A continuation must
preserve the exact universe, query, scope (including `scopeKind`), and mode;
cursors are request- and snapshot-bound and integrity-protected. A malformed,
tampered, stale, or differently bound cursor returns nonretryable
`409 BACKSTAGE_NOTION_CURSOR_INVALID`; restart the complete scoped read without
that cursor. Cursor version 2 is intentionally invalid after the 1.4.0 rollout,
so an in-progress older read must also restart cursor-free. The action is
request-local and synchronous-only and never creates or resumes a worker job.

The structured result contains `authority: "notion"`, the synthesized answer,
an optional normalized `resolvedScope`, explicit `coverage`, and sanitized
`sources`. Every result reports `coverage.status`, `scopeChunks`,
`selectedChunks`, `omittedChunks`, `promptTruncated`, `exhaustive`, and
`hasMore`. Only a subtree result additionally reports
`resolvedScope.scopeKind: "subtree"` plus `coverage.scopePages`,
`selectedPages`, and `omittedPages`; page, section, and unscoped responses omit
those four subtree-only fields. Page counts include only pages with indexed
chunks, so a blank anchor can resolve without increasing them. These fields
prevent a bounded sample or page from being represented as complete. Sources
expose only opaque chunk/content
hashes plus bounded page titles, page paths, heading paths, and categories; raw
excerpts and Notion page IDs remain server-side. Deploy schema 1.7.0 before
re-importing it into the existing Builder Action. Answer
generation performs one compact retry only when the provider reports
max-output exhaustion, reusing the same retrieval and runtime budget. Other
provider failures are not retried; a second length exhaustion or an enforceable
exact/maximum compact-contract violation becomes the sanitized
`BACKSTAGE_BOOKER_OUTPUT_INCOMPLETE` error without partial output or a third attempt.
For a provider response that is complete but fails only the closed structural
integrity set (broken numbering, an abrupt ending, or a missing exact final
section), the primary generation may use one bounded repair pass. Numbering is
repaired deterministically; the other two cases allow only a minimal append-only
continuation within the reserved timeout and output budget. The repaired result
must pass the same honesty, output-contract, and integrity gates again. Empty,
content-filtered, provider-incomplete, irreparable, or still-invalid output fails
closed as `BACKSTAGE_BOOKER_INTEGRITY_FAILED`; the response includes only safe
classifications and never partial booking text. Compact max-output retry does not
receive another structural-repair allowance.
Other internal continuity-answer failures become the cause-free,
nonretryable `BACKSTAGE_CONTINUITY_QUERY_FAILED` error.
Readers also reject snapshots from before the current heading-aware index
format with `BACKSTAGE_NOTION_INDEX_UNAVAILABLE`; the worker must rebuild and
activate a compatible snapshot before continuity reads resume.
Copyable request bodies, PowerShell examples, scope recipes, cursor-loop
semantics, and the response/error guide are maintained in
[BACKSTAGE_BOOKER_CUSTOM_GPT.md](BACKSTAGE_BOOKER_CUSTOM_GPT.md#send-a-notion-continuity-query-to-the-backend).

#### Manual Notion partition synchronization

Operators can enqueue and inspect one configured shard without redeploying the
worker:

- `POST /api/backstage/notion-partitions/:universeId/syncs`
- `GET|HEAD /api/backstage/notion-partitions/:universeId/syncs/:syncId`
- `GET|HEAD /api/backstage/notion-partitions/:universeId/diagnostics`
- `GET|HEAD /api/backstage/notion-partitions/:universeId/authority-status`

All four routes require the purpose-bound control-plane bearer, operator role, and
the dedicated `backstage:notion-sync` scope. The POST body is exactly
`{"version":1,"shardKey":"<stable-key>"}`, is capped at 4 KiB before the
broad parser, and requires exactly one visible-ASCII `Idempotency-Key` of 8-240
characters. Enqueue also requires a consumed one-use confirmation bound to the
authenticated actor, stable universe and shard, idempotency-key hash, and the
server-resolved configuration generation and semantic digest. The caller can
never supply a Notion root, display name, capacity, retry policy, or raw
configuration.

The worker rereads the exact mode and configuration after claiming the job and
before any Notion or database synchronization effect. A changed generation or
digest, removed target, disabled mode, capacity rejection, source drift,
unsupported content, or lease collision produces a bounded safe result rather
than broad retries. Only a transient top-level infrastructure failure receives
the job's single bounded retry. Exact-key replay returns the canonical job;
another active request for the same stable shard is rejected, while disjoint
shards can be admitted independently under the finite global queue cap. The
worker's shared provider coordinator executes those jobs serially with the
scheduled crawls inside each replica.

Status lookup is actor-, type-, universe-, and input-contract-scoped. It returns
only queue state, safe reason codes, bounded counts, opaque snapshot/manifest
IDs, and timestamps; stored inputs, root/page IDs, content, idempotency values,
configuration, and raw failures are never projected. All responses are
`no-store`. Manual enqueue is available only in exact `shadow`; exact
`partitioned` rejects it before confirmation or queue admission. Actor-scoped
status for existing jobs remains readable after a transition to `partitioned`;
this release does not change a deployed mode or perform production cutover.

The bodyless and query-free diagnostics read uses the same authentication and
scope but is not tied to one actor-owned sync ID. It reads one repeatable,
read-only PostgreSQL snapshot. The query admits at most 128 configured shard
rows and 16 active jobs; each internal maximum-plus-one probe fails the read
closed on overflow rather than returning partial state or sentinel rows. The
response contains only stable shard keys, required/tier policy, activation and
freshness classifications, opaque manifest/snapshot audit IDs, safe manifest
and configuration generations, manifest counts and timestamps,
last-known-good availability, active-lease expiry, and aggregate job counts. It
separately reports whether required shards are ready and whether the complete
configured scope is ready. Before the first partition registration, authority
and operational aggregates are reported as unavailable rather than fabricated
as zero. It never returns page/chunk content, embeddings, root or page IDs,
display names, raw configuration or configuration digests, provider errors,
job IDs/inputs/results, or lease owner/token/generation data. Use the
actor-scoped sync-status endpoint when exact manual-job detail is required.

The bodyless and query-free authority-status read is a monolith-only operational
view of the Notion authority used by protected Backstage generation. It reports
only `authority: "notion"`, the derived operational `status`
(`current_complete`, `last_known_good`, `syncing`, or `unavailable`), the
three-state `snapshotStatus`, freshness and sync-in-progress booleans, readable
snapshot availability and bounded chunk count, and allowlisted latest-sync
outcome/failure classifications. It exposes no snapshot, root, page, database,
data-source, lease, or attempt identifiers; timestamps, URLs, titles, content,
embeddings, prompts, credentials, provider bodies, and raw failures are also
excluded. A configured authority with no active snapshot, a stale but readable
active snapshot, or a live synchronization returns `200` with its bounded
unavailable, last-known-good, or syncing state. An absent configured and durable
authority returns `404`; malformed configuration, database failure, or an
unreadable, inconsistent, or corrupt active durable state returns the fixed
`503 BACKSTAGE_NOTION_AUTHORITY_STATUS_UNAVAILABLE` response. This endpoint is
operational evidence only and does not alter `/readyz` or make stale authority
eligible for protected generation.

Authority mode is one-way: Notion is the source of truth and PostgreSQL stores
only the derived retrieval snapshots for AI use. The six legacy mutation
actions fail with nonretryable `409 BACKSTAGE_NOTION_AUTHORITY_READ_ONLY` before
any counter, repository, fallback, audit, or generation-and-save side effect.
Database triggers independently reject legacy table writes after the first
snapshot activation. Existing `getBackstageUniverse` and
`getBackstageStoryline` PostgreSQL reads fail with nonretryable
`409 BACKSTAGE_NOTION_AUTHORITY_READ_QUARANTINED`; they never relabel old canon
as Notion data. Match simulation accepts an explicitly supplied numeric roster
but does not infer ratings from retrieved prose or fall back to the old roster.
Authority snapshots support bounded text and Markdown tables. A file, image,
audio, video, PDF, database, unknown block, or inaccessible descendant prevents
replacement activation until an explicit extractor exists.

The first successful activation also stores a durable PostgreSQL authority
head. Removing the environment mapping cannot downgrade that head or reopen
legacy reads, writes, process-memory fallback, or old canon. A configured root
and persisted root must match exactly; later snapshots may rotate only within
that same root hierarchy. Cutover drains in-flight legacy reads and writes
before the head flip, and database fencing makes stale transactions fail
closed. If the backend cannot determine the effective authority state, it
returns retryable
`503 BACKSTAGE_NOTION_AUTHORITY_UNAVAILABLE` with a fixed message instead of
assuming PostgreSQL authority.

The `writeBackstageCanon` operation calls exactly
`POST /gpt-access/capabilities/v1/backstage-booker/run`, uses the same dedicated
credential, and accepts only `upsertStoryline` or `appendCanonBeat`. The
operation is marked `x-openai-isConsequential: true`; on this dedicated lane the
backend relies on ChatGPT's Allow/Deny banner and does not issue its own
confirmation challenge. The fixed write lane may bypass generic
`ARCANOS_GPT_ACCESS_SCOPES` `capabilities.run` authorization, but the exact
`MCP_ALLOW_MODULE_ACTIONS` allowlist entries still apply. The Builder contract
requires the dedicated bearer for continuity queries, generation, simulation,
exact reads, and writes. At the backend boundary it gates private Notion
retrieval but cannot
authorize another action; non-authoritative direct generation retains public
compatibility. It is distinct from both
`ARCANOS_GPT_ACCESS_TOKEN` and `ARCANOS_CONTROL_PLANE_ACCESS_TOKEN`. The generic
GPT Access credential is not accepted for either Backstage read; its existing
confirmation path for the canon capability run remains unchanged. All four
Phase One mutations and every direct/control-plane/dispatch/legacy alias retain
the existing confirmation contract. Authenticated canon bodies use strict
UTF-8 JSON with a 256 KiB transport ceiling; malformed, oversized, and
unsupported representations return bounded no-store error envelopes.
`universeId` selects data scope and never supplies authorization.

This single-banner design trades an independently verified backend approval
for trust in ChatGPT's consequential-action enforcement. The backend proves
possession of the shared Action credential but not per-user identity or that a
specific person saw the banner. The write route remains restricted to the
version-fenced, mutation-ID-idempotent canon writes; do not place the bearer in
the schema, GPT instructions, chat, source, or logs. Builder configuration and
rotation guidance are in
[BACKSTAGE_BOOKER_CUSTOM_GPT.md](BACKSTAGE_BOOKER_CUSTOM_GPT.md).

#### Backstage Booker Phase 1 contract

The Phase One action set on `POST /gpt/backstage-booker` and its `backstage`
GPT-ID alias consists of `bookEvent`, `updateRoster`, `trackStoryline`,
`simulateMatch`, `generateBooking`, `generateBookingWithHRC`, and
`saveStoryline`. Their canonical payloads are closed JSON objects and accept an
optional `universeId`; omitting it selects `legacy` for compatibility. An
explicit ID must match `^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$`.
`universeId` is a caller-selected data scope, not authentication, ownership,
or tenant isolation; deployment middleware must authorize the caller before
exposing another universe's data.

On an upgraded database, accepting a non-`legacy` ID does not by itself mean
that durable universe writes are activated. Runtime startup performs only the
expand step and retains the two legacy global uniqueness constraints. Until
all older Backstage replicas are drained and
`20260814_backstage_universe_scope_v1.sql` removes those constraints, the
repository rejects every non-`legacy` database mutation before its domain
write; the structured action reports `non_durable` with
`reason: "database_write_failed"` and uses its scoped process-memory fallback.
`legacy` writes remain eligible for durable storage throughout that window.
Fresh databases created by this version also retain the two legacy constraints,
so the reviewed explicit migration remains the only activation boundary.

The direct `/backstage` compatibility routes continue accepting their
established request shapes while also accepting the universe scope used by
the module-action schemas. Their existing `success`, `eventID`, `storyline`,
`roster`, and `result` fields stay in place as applicable; `universeId`,
canonical result aliases, and `persistence` are additive. `generateBooking`
may likewise return its legacy raw storyline string through the module action
for compatibility. Explicit full-show, card, or booking-state review-only
directives (including requests to review, critique, assess, evaluate, analyze,
rate, grade, or provide an evaluation) use an internal bounded synthesis mode:
six concise evaluation bullets, no exhaustive show-state recap, no invented
result for a match identified as unfinished, and at most 1,600 output tokens.
Classification uses a quote-aware scan of directive-shaped request clauses
throughout the prompt. An explicit mixed request to book, rebook, rewrite,
draft, or continue vetoes the bounded mode and retains the ordinary creative
booking mode and its configured output budget. Quoted or attributed dialogue
inside supplied show state is inert, while narrow decision analysis or
recommendations also stay in ordinary mode. This response shaping changes
neither action payloads nor response schemas.

Mutation results expose one of these persistence receipts:

| `status` | Meaning | Retry guidance |
| --- | --- | --- |
| `durable` | The PostgreSQL transaction committed. | No persistence retry is needed. |
| `non_durable` | PostgreSQL was unavailable or a known write failure occurred before commit; the accepted result exists only in the universe-scoped process-memory fallback. | Reconcile or deliberately repeat after durable storage recovers. |
| `unknown` | A commit was attempted, but its outcome could not be confirmed. The uncertain write is not published to fallback or convenience memory; roster and beat responses expose only the last known local view. | Do not blindly retry; reconcile by the returned universe and record identity. |

The structured mutation responses carry this receipt alongside their canonical
result fields. In particular, `saveStoryline` returns `saved: true` for
`durable` and `non_durable` outcomes, but `saved: null` when persistence is
`unknown`; it never claims that an indeterminate commit saved or failed.

Generation context is read from one universe in a read-only repeatable-read
snapshot. Each durable mutation is a transaction. Legacy roster updates retain
the original fixed lock, while activated non-legacy rosters serialize by
universe before their read-after-write response. This phase establishes
scope and persistence correctness only; it does not define a canon graph,
storyline lifecycle engine, or visual booking workspace.

`bookEvent` accepts one JSON object whose compact serialized UTF-8 form is at
most 65,536 bytes; oversized events are rejected before database, fallback, or
audit effects. Process-memory continuity retains immutable JSON snapshots and
shares one per-universe budget across durable event cache entries and pending
events: at most 25 entries and 262,144 serialized bytes total. Durable cache
entries are discarded before accepted pending continuity when that budget is
full. The process fallback retains at most 32 universe states, never evicts a
state with pending continuity or an active roster, story-beat, or saved-storyline
mutation, and removes completed storyline-version and convenience-publication
fences once no older operation can still publish through them.

`trackStoryline` accepts one JSON object whose compact serialized UTF-8 form is
at most 16,384 bytes. A successful database mutation serializes insert, cleanup,
retention, and read under the original fixed storyline advisory lock plus a
relation writer fence, with every row operation still filtered by universe. The
fixed lock and relation fence preserve ordering and containment with legacy
replicas during a mixed-version drain; storyline writes across different
universes therefore remain serialized. The transaction retains the
newest 100 beats and returns the newest 25 in oldest-to-newest order, always
including the beat just accepted. Canonical and direct responses are structured
as `{ universeId, beats, persistence }`; the direct route also preserves
`storyline` as an alias of `beats`. A classified availability or known write
failure before commit uses the replica-local, per-universe fallback with the
same 100-retained/25-returned limits and reports `non_durable`. An indeterminate
commit reports `unknown`, returns only the last known fallback beats (or an empty
array), and never appends the uncertain beat or writes its convenience mirror.
Integrity and other unclassified failures remain server errors. Recent booking
context reads bypass the process-local SQL cache, and fallback prompt context is
limited to the newest five beats.

Named `saveStoryline` entries remain scoped by `(universe_id, story_key)` and
have no automatic expiry. For `durable` and `non_durable` structured results,
the Booker service is the authoritative convenience writer: it writes
`storyline:latest` and a collision-resistant
`storyline:by-key:<sha256-of-trimmed-key>` mirror under the universe prefix.
Durable saves serialize per universe, obtain their revision after taking the
transaction lock, and fence both per-key and latest mirrors by commit order so
delayed acknowledgements cannot regress either view.
The hash keeps exact-memory keys distinct and under the 255-character storage
limit even for a maximum-length universe ID and storyline key. Dispatcher-level
conversation persistence detects the structured receipt and does not duplicate
or overwrite those mirrors. An `unknown` save returns `saved: null` and performs
no fallback, audit, latest, or by-key mirror mutation.

PostgreSQL-bound text is validated before effects. `saveStoryline` keys and
storylines, plus every string value and property name nested in `bookEvent`
event JSON, reject U+0000 and unpaired UTF-16 surrogate code units. Valid
surrogate pairs and astral characters remain accepted. Storyline keys are
bounded to 240 Unicode code points after trimming; storyline content is
bounded to 100,000 Unicode code points.

The `updateRoster` payload is an array of at most 100 supplied items per
request. Each item must be a plain JSON object whose `name` is a string and
whose `overall` is an integer from 0 through 100. The server trims each name;
the result must contain 1 through 120 Unicode code points. Duplicate trimmed
names within one request are rejected using exact, case-sensitive comparison,
while names that differ only by case remain distinct. Accepted items are
normalized to exactly `{ name, overall }`, so additional properties are
discarded. Names containing U+0000 or unpaired UTF-16 surrogates are rejected
before database work because PostgreSQL `TEXT` cannot store them. An empty
array remains a valid refresh request: it performs no upserts and returns the
current roster. The 100-item limit applies to supplied
items in one request; it does not delete existing wrestlers or impose a total
stored-roster limit. Canonical GPT, dispatch, and legacy compatibility
preflights preserve `BACKSTAGE_ROSTER_INVALID` and
`BACKSTAGE_STORYLINE_INVALID` for their respective invalid payloads. The direct
`/backstage` routes also return HTTP `400` with
`{ success: false, error: { code, message } }` for those established validation
failures; `error.code` is the corresponding `BACKSTAGE_ROSTER_INVALID` or
`BACKSTAGE_STORYLINE_INVALID` value. Other contract-schema failures retain the
canonical action and validation `issues`. GPT Access exposes validation as
`GPT_ACCESS_VALIDATION_ERROR`; MCP `modules.invoke` exposes `ERR_BAD_REQUEST`
with the corresponding Backstage validation code as its error category.

Accepted roster mutations use one PostgreSQL transaction containing a
cluster-wide transaction-scoped advisory lock, a bulk upsert, and the fresh
post-write roster read. The `legacy` universe deliberately retains the original
fixed advisory-lock identity so new replicas serialize with older ones during
the drain. Activated non-legacy universes derive deterministic hashed lock
resources from their universe IDs, allowing independent universe snapshots to
proceed without changing legacy lock compatibility. A successful commit updates
the process-local known view,
and a monotonic database revision fences both that view and the conditional
`backstage-universe:{universeId}:roster:latest` convenience write so a delayed
older commit acknowledgement cannot regress either snapshot. The service is the
authoritative writer for this structured mirror.

A classified database-unavailable or known pre-commit write failure merges the
request into the same per-universe process-memory view, writes a convenience
snapshot carrying the `non_durable` receipt, and returns that structured roster.
A lost commit acknowledgement instead returns `unknown` with the last known
local roster (or an empty array) and performs no fallback or convenience
mutation. Unclassified integrity and programming failures still fail closed as
server errors. These persistence rules do not change the request limit: at most
100 wrestlers may be supplied in one update, while the stored roster has no
100-item total cap.

The one-argument `updateRoster` and `trackStoryline` service overloads retain
their pre-Phase-1 raw-array behavior and typed compatibility errors, including
`BACKSTAGE_ROSTER_PERSISTENCE_FAILED` and
`BACKSTAGE_STORYLINE_PERSISTENCE_FAILED`. Existing transport and queued-result
adapters continue to recognize those codes. Classified failures on the new
structured action path use persistence receipts instead; an `unknown` receipt
is never rewritten as a legacy persistence error.

Match simulation accepts the ratified `0` through `100` ratings. When both
wrestlers have rating `0`, the base matchup is explicitly `0.50`/`0.50` before
the existing bounded modifier and interference rules are applied.

Canonical async Backstage mutations persist a server-generated admission record
binding the admitted operator principal to the resolved Backstage module and
action. Both the normal worker and priority direct executor require that record
and fail closed if it is absent or no longer matches current routing; queued
rows created before this policy cannot newly execute a Backstage mutation.
The established control-plane principal also supplies the idempotency actor, so
an operator retry with the same idempotency key stays in one authenticated
scope instead of creating a new anonymous scope.

#### Backstage Booker Phase 2A canon contract

Phase 2A adds the `upsertStoryline` and `appendCanonBeat` module actions. They
are module-action schemas, not top-level Arcanos command IDs, and do not change
the seven Phase One request/response schemas. Both actions require an explicit
`universeId`, a UUID `mutationId`, and an exact `expectedVersion`; canon writes
never default to the `legacy` universe implicitly. Through the existing
direct, canonical GPT, dispatch, module, queryroute, and legacy aliases they
use the same control-plane `mcp:invoke` and one-use confirmation boundary as
the Phase One mutations. The purpose-bound Backstage Booker Custom GPT lane
may call only these two actions at the exact capability route with its
dedicated bearer and ChatGPT consequential-action approval; it does not issue
the second backend challenge. No new direct `/backstage` compatibility route
is introduced.

`upsertStoryline` creates or replaces one typed storyline aggregate. Creation
uses `expectedVersion: 0`; updates must supply the current positive version.
The closed `storyline` object contains `key`, `title`, nullable `summary`,
`status`, and an ordered, exact-case-unique `participantNames` array. Participant
names must already exist in the same universe's roster, and the complete array
must fit the 16,384-byte PostgreSQL JSONB text representation. This aggregate
storage bound is checked during action normalization before database work. New
storylines may start in `draft` or `active`. Allowed lifecycle moves are
`draft -> active|cancelled`, `active -> paused|cancelled`, and
`paused -> active|cancelled`; terminal `completed` and `cancelled` storylines
cannot reopen. Completion is deliberately excluded from the aggregate-only
upsert path.

`appendCanonBeat` appends immutable, storyline-local history. Its closed beat
contains a bounded typed `kind`, summary, normalized UTC `occurredAt`, and
participant names that must be a subset of the storyline participants. An
optional `eventId` must identify an event in the same universe. An optional
`supersedesBeatId` performs an append-only retcon: the original row remains,
only one replacement may supersede it, and booking context omits superseded
beats from the current projection. The optional `nextStatus` changes lifecycle
state in the same transaction. Moving to `completed` requires a `payoff` or
`resolution` beat.

Each mutation locks the per-universe canon head, compares the storyline
version, increments one gapless semantic universe revision, changes the
storyline/participant/beat projections, and records the exact result under
`(universeId, mutationId)` in one PostgreSQL transaction. Reusing a mutation ID
with the identical normalized payload replays the stored result without a new
revision. Reusing it with different input returns
`BACKSTAGE_MUTATION_ID_CONFLICT`. Missing storylines return
`BACKSTAGE_STORYLINE_NOT_FOUND`; stale versions and lifecycle/reference/retcon
conflicts return their bounded `BACKSTAGE_*` conflict code.

Canon has no process-memory or exact-memory persistence fallback. A classified
pre-commit database outage returns `BACKSTAGE_CANON_UNAVAILABLE` with HTTP 503.
If a commit was attempted but its acknowledgement was lost, the action returns
HTTP 200 with `applied: null`, `universeRevision: null`, null storyline/beat
fields, and the existing `unknown` PostgreSQL receipt. Reconcile that outcome by
repeating the identical normalized payload with the same mutation ID; do not
invent a new ID or assert that the requested canon exists. Confirmed outcomes
return `applied: true`, a decimal-string `universeRevision`, the updated typed
storyline, and (for `appendCanonBeat`) the appended beat.

Legacy `saveStoryline` prose and bounded `trackStoryline` continuity notes are
not imported, dual-written, or silently promoted into canon. Generation reads
the typed storyline and non-superseded beat projection ahead of those legacy
blocks inside the same bounded repeatable-read snapshot. Phase 2A intentionally
does not add a public canon read endpoint or visual workspace; those build on
this authoritative mutation and revision substrate in a later slice.

### AFOL decision and inspection
- `POST /api/afol/decide` (control-plane operator, `mcp:invoke`, and an issued
  one-use confirmation challenge required)
- `GET|HEAD /api/afol/health` (control-plane operator and `arcanos:read`
  required)
- `GET|HEAD /api/afol/logs` (control-plane operator and `arcanos:read`
  required)
- `GET|HEAD /api/afol/analytics` (control-plane operator and `arcanos:read`
  required)

The exact AFOL boundary authenticates and authorizes before its dedicated body
parser. Inspection reads run before writing-plane consistency, reject bodies,
and project existing in-memory or historical records at response time.
`POST /decide` remains behind writing-plane consistency, accepts one strict,
uncompressed object JSON body of at most 64 KiB and depth 32, and requires the
issued principal-, actor-, dispatch-, and body-bound challenge. Manual, trusted,
one-time-token, and automation compatibility paths do not authorize execution.
Unknown methods, extra path segments, and more than one trailing slash
terminate inside the protected namespace.

All responses are `no-store`. Decision responses replace the submitted prompt
and intent with fixed redaction markers and never return provider exception
text; the current model answer is retained only after shared credential
redaction. New AFOL files contain only decision metadata
(`kind`, `id`, `timestamp`, `ok`, `route`, `latencyMs`, `cached`, and
`degraded`) or a fixed error category; prompts, completions, intents, policy
prose, and provider error text are never written. Log reads reproject legacy
JSONL records into that same metadata union and skip malformed lines without
loading the whole file. Analytics and log writes are serialized and atomically
replace bounded snapshots. A persistence failure does not convert a successful
model decision into an HTTP failure.

Existing files created by an older release may still contain sensitive fields
until the next successful bounded rewrite or a separately approved operator
rotation. Runtime reset helpers replace content atomically and do not delete
files. Execution uses a 30-request-per-15-minute authenticated-principal
budget, reads use 120 per 5 minutes, and invalid credentials use a separate
60-per-15-minute ingress-address budget.

### Reinforcement and reflection feedback
- `POST /reinforce` (control-plane operator and `mcp:invoke` required)
- `POST /audit` (control-plane operator and `mcp:invoke` required)
- `POST /reinforcement/judge` (control-plane operator and `mcp:invoke`
  required)
- `GET`/`HEAD /reinforcement/metrics` (control-plane operator and
  `arcanos:read` required)
- `GET`/`HEAD /memory/digest` (control-plane operator and `arcanos:read`
  required)
- `GET`/`HEAD /memory` (control-plane operator and `arcanos:read` required)
- `POST /api/web/search`
- `GET /metrics` (Prometheus metrics; enabled unless `METRICS_ENABLED=false`)

The six reinforcement and root-memory routes above authenticate before CORS
and broad body parsing, return `no-store`, and terminate unsupported methods or
subpaths inside their exact namespaces. `/reinforce` accepts only an object
JSON or `application/*+json` body up to 32 KiB. `/audit` and
`/reinforcement/judge` use the same strict media-type rules with a 128 KiB
ceiling. Read requests reject bodies. Authenticated principals share a
30-request-per-15-minute feedback budget and a
120-request-per-5-minute inspection budget; invalid credentials use a separate
60-request-per-15-minute ingress-address budget.

These machine-feedback routes do not gain a new confirmation challenge. The
current legacy `ai-endpoints.ts` owner of `POST /audit` retains its existing
confirmation requirement; when legacy GPT routes are disabled, the CLEAR
feedback owner remains confirmation-free. Public `GET /health` is unchanged
and is owned by `setupDiagnostics(app)` before the health-group router mounts.

### AI utility and media
- `POST /write` (confirmation required)
- `POST /guide` (confirmation required)
- `POST /audit` (confirmation required, primary handler from `ai-endpoints.ts`)
- `POST /sim` (confirmation required)
- `POST /image`
- `POST /api/vision`
- `POST /api/transcribe`
- `GET /api/openai/status`
- `POST /api/openai/prompt`
- `POST /query-finetune`

Successful `POST /api/vision` answers also include the server-owned top-level
`"presentation": "public-answer-v1"` format state described above. Failure
responses do not carry this marker.

Provider-backed prompt and vision answers and the `/query-finetune`
compatibility route use the executing service's selected authority. The
default mode uses the configured fine-tune. The opt-in replacement mode uses
GPT-6.1 Sol with `arcanos-behavior/v1`. The optional `model` on
`/api/openai/prompt` and `/api/vision` may confirm that identity; a conflicting
model returns HTTP `400` before provider execution. An unavailable authority
returns HTTP `503`. Vision provider failures retain
the normal processing error response without switching to a helper model.
The `trinity.query_finetune` MCP tool uses the same configured authority within
its existing tool authorization boundary. [Model role configuration](CONFIGURATION.md#trinity-and-clear-model-lanes)

### Memory, codebase, and reusable code

Every `/api/memory/*`, `/api/save-conversation*`, and `/api/sessions*` route
listed below requires the exact `ARCANOS_MEMORY_ACCESS_TOKEN` in
`x-arcanos-memory-token`.
`Authorization`, cookies, query parameters, and body fields are not memory
credential carriers. Missing or invalid server configuration returns
`503 MEMORY_AUTH_UNAVAILABLE`; missing, malformed, duplicate, or incorrect
request credentials return `401 MEMORY_AUTH_REQUIRED`. Authentication precedes
broad body parsing, the writing-plane consistency gate, and any listed
confirmation requirement. Authenticated responses and denials use
`Cache-Control: no-store`. The credential grants deployment-wide access only;
it does not bind caller-controlled `sessionId` values to a tenant.

- `POST /api/save-conversation`
- `GET /api/save-conversation/:recordId`
- `POST /api/sessions`
- `GET /api/sessions`
- `GET /api/sessions/:id`
- `POST /api/sessions/:id/replay`
- `GET /api/memory/health`
- `POST /api/memory/save` (confirmation required)
- `GET /api/memory/load`
- `DELETE /api/memory/delete` (confirmation required)
- `GET /api/memory/list`
- `GET /api/memory/view`
- `GET /api/memory/table`
- `GET /api/memory/search`
- `POST /api/memory/nl`
- `POST /api/memory/bulk` (confirmation required)
- `GET /api/codebase/tree` (control-plane bearer and `repo:read` required)
- `GET /api/codebase/file` (control-plane bearer and `repo:read` required)
- `POST /api/reusables`
- `GET /api/reusables/health`

The system-review mode on `/brain`, reusable-code generation, predictive-healing
diagnosis, and structured `/query-finetune` responses declare their final JSON
contract internally. Trinity validates the emitted JSON without prose or Markdown
rewrites. Malformed output, schema mismatches, incomplete provider output, and
unsupported claims fail before successful delivery; no formatting-repair inference
is added. The system-review prompt includes its existing content schema, while the
server continues to supply `mode`, `subject`, `reviewVersion`, and `reviewedAt`.
Ordinary prose and list responses retain their existing processing.

The codebase routes are read-only control-plane inspection, not memory or
writing-plane traffic. They require the purpose-bound control-plane bearer,
server-owned operator principal, and `repo:read`; successful responses are
`Cache-Control: no-store`, and unsupported subpaths terminate with JSON 404.
Paths must resolve canonically inside `CODEBASE_ROOT`; static symbolic-link and
Windows-junction components in a requested path are rejected. Concurrent local
path replacement is detected on a best-effort basis because portable Node does
not expose race-free `openat`-style directory traversal on Windows. File reads
accept positive-integer line bounds and `maxBytes` from 1 through 262,144, read
only the bounded prefix, and reject larger or malformed limits. Directory
reads fail closed above 256 entries rather than materializing an unbounded
listing.

For `POST /gpt/:gptId`, the same custom header is required only when the request
matches the dispatcher’s existing natural-language memory interception
predicate: direct-module routing is not forced, the prompt parses as a memory
command, a memory cue exists or no module action is routable, and the effective
action is absent or `query`. Authenticated interceptions execute directly and
do not enter the fast path or job queue, even when async, fast, or idempotency
hints are present. Explicit `query` and `query_and_wait` requests already bypass
intent interception. Separately, eligible ordinary queries with explicit
structured session scope and valid memory authorization use the bounded
[session context hydration](MEMORY_BACKEND_USAGE.md#session-context-hydration)
path. Missing or invalid memory credentials on these ordinary queries skip
hydration without adding an authentication error. Replay payloads are unchanged.

### Workers, orchestration, and DevOps
- `GET /workers/status` (public aggregate worker-health projection; `no-store`)
- `POST /workers/heal` (strict privileged worker authentication, shared
  worker-heal rate limit, and confirmation required)
- `POST /workers/run/:workerId` (privileged worker authentication and confirmation required)
  - File-backed `workerId` values are limited to 1–128 ASCII letters, digits, dots, underscores, or hyphens, beginning with a letter or digit. The resolved regular `.js` file must remain canonically inside the selected workers directory; path separators, absolute paths, traversal, escaping symlinks, the executable job runner, and shared helper modules are rejected before import.
- `GET /worker-helper/status` (public aggregate worker-health projection; `no-store`)
- `GET /worker-helper/health` (public aggregate worker-health projection; `no-store`)
- `GET /worker-helper/jobs/latest` (privileged auth required)
- `GET /worker-helper/jobs/failed` (privileged auth required; `no-store`)
- `GET /worker-helper/jobs/:id` (privileged auth required)
- `POST /worker-helper/queue/ask` (privileged auth required; successful
  `no-store` acknowledgement includes `jobReadToken` and
  `jobReadTokenHeader` for later generic reads)
- `POST /worker-helper/dispatch` (privileged auth required)
- `POST /worker-helper/heal` (privileged auth and shared worker-heal rate limit
  required)
- `GET /jobs/:id` (job-specific capability required; `no-store`)
- `GET /jobs/:id/result` (job-specific capability required; `no-store`)
- `GET /jobs/:id/stream` (job-specific capability required; `no-store`,
  `no-cache`, and `no-transform`)
- `GET /gpt-access/capabilities/v1/backstage-booker/jobs/:jobId/result`
  (dedicated managed Backstage bearer required; bounded polling only;
  `no-store`; no stream or dynamic job token)
- `POST /jobs/:id/cancel` (job-specific capability, confirmation, and
  authenticated actor ownership required; `no-store`)
- `POST /orchestration/reset` (control-plane operator, `mcp:invoke`, and
  confirmation required)
- `GET /orchestration/status` (control-plane operator and `arcanos:read`
  required)
- `POST /orchestration/purge` (control-plane operator, `mcp:invoke`, and
  confirmation required)
- `POST /devops/self-test` (control-plane operator and
  `diagnostics:execute` required)
- `POST /devops/daily-summary` (control-plane operator and
  `diagnostics:execute` required)

The public worker-health projection used by `/workers/status`,
`/worker-helper/status`, `/worker-helper/health`, and `/trinity/status`
contains only normalized `status` values, aggregate `runtime`, `workers`,
`queue`, and `memory` counts/states/timestamps, the response timestamp, and the
safe `overallStatus`, `totalWorkers`, and `availableWorkers` compatibility
aliases consumed by the CLI.
It does not serialize worker or job identifiers, worker inventories, job
snapshots, prompts, results, errors, alerts, runtime bindings, model names, or
filesystem paths. Unavailable aggregate values are represented as `null`.

Both DevOps execution routes accept only an absent body or `{}`. The self-test
target and both routes' attribution are server-owned; callers cannot select a
base URL or `triggeredBy` value. They share one in-process single-flight lock
and one five-starts-per-15-minutes principal bucket. Self-test outbound
requests reject redirects, time out after 30 seconds per prompt, bound JSON
responses to 256 KiB, and do not retain model-response previews. Daily-summary
sources pass through centralized credential redaction before model submission
or persistence, and responses expose a repository-relative artifact path
rather than an absolute server path.

Orchestration reset and purge share a two-starts-per-15-minutes principal
budget and one process-local single-flight lock. Their strict JSON bodies are
capped at 1 MiB; `agentId` and `sessionId` remain operation context, not caller
identity. Confirmation is checked only after the purpose-bound bearer,
server-owned operator principal, and scope have been established. Internal
orchestration failures return fixed public errors.

`POST /workers/heal` and `POST /workers/run/:workerId` reuse the strict
worker-helper credential verifier:
send `ARCANOS_WORKER_HELPER_TOKEN` through
`x-arcanos-worker-helper-token` or Bearer authentication, or enter through an
already established full `admin`/`operator`/`owner` identity. Token
configuration must be an exact 32–4096 character value with no whitespace or
placeholder text and must not duplicate another credential in the canonical
ARCANOS application-auth registry.
Token requests may use one non-empty carrier only; duplicate headers,
whitespace-normalized values, and simultaneous custom and Authorization
credentials fail closed with the generic authentication response. The
`operator-light` role is denied. Legacy daemon markers and operator audit labels
do not authorize either direct route. Authentication runs before confirmation,
and neither `x-confirmed`, trusted automation, nor a confirmation challenge
establishes caller identity. Direct and worker-helper heal requests share one
10-per-15-minute principal budget whose keys never contain the credential.
After confirmation, `/workers/heal` executes only when explicitly requested
(`execute: true` or `mode: execute`) or approved by the configured automation
secret. GPT identity metadata cannot enable automatic execution; explicit
plan-only requests remain plan-only even for authenticated automation.

### Research, RAG, and command routing
- `GET /api/commands` (control-plane operator and `arcanos:read` required)
- `GET /api/commands/health` (control-plane operator and `arcanos:read`
  required)
- `POST /api/commands/execute` (control-plane operator, `mcp:invoke`, and
  issued one-use confirmation challenge required)
- `POST /api/agent/execute` (control-plane operator, `mcp:invoke`, and issued
  one-use whole-plan confirmation challenge required)
- `GET /api/control-plane/capabilities`
- `POST /api/control-plane` (dedicated bearer authentication and server-owned operation scopes required; confirmation additionally required for gated operations)
- `GET /api/control-plane/allowlist`
- `GET /api/control-plane/deep-diagnostics`
- `POST /api/control-plane/operations` (dedicated bearer authentication and server-owned operation scopes required; confirmation additionally required)
- `POST /commands/research` (confirmation required)
- `POST /sdk/research` (confirmation required)
- `POST /rag/fetch` (control-plane operator, `mcp:invoke`, and issued
  one-use confirmation challenge required)
- `POST /rag/save` (control-plane operator, `mcp:invoke`, and issued
  one-use confirmation challenge required)
- `POST /rag/query` (control-plane operator and `arcanos:read` required;
  confirmation is not required)

All research ingress paths share the same inclusive bounds, applied to the
supplied values before trimming or filtering: `topic` may have at most 500
JavaScript `String.length` units; `urls` may contain at most 10 supplied
entries; each raw URL string may have at most 2,048 JavaScript `String.length`
units; and the raw URL strings together may have at most 16,384 such units.
Blank, duplicate, and syntactically invalid URL entries still count toward the
entry and aggregate ceilings; metadata is excluded from the URL aggregate.
Stable validation completes before confirmation challenges, request events,
outbound fetches, Research execution-provider calls, or persistence work.
Hybrid or LLM-first `POST /gpt-access/dispatch/run` resolution may make one
semantic-planner provider call before the generated plan can be identified as
Research. Any resulting Research payload is validated immediately after that
planning call and before confirmation or Research execution work; deterministic
rule-resolved Research dispatch makes no planner call. Direct HTTP and SDK
failures use their existing HTTP 400 validation envelopes, canonical GPT
aliases report `RESEARCH_REQUEST_INVALID` with HTTP 400, and GPT Access
capability or natural-dispatch runs report `GPT_ACCESS_VALIDATION_ERROR` with
HTTP 400.

URL syntax handling remains ingress-specific. MCP `research.run` validates URL
syntax at its tool boundary, while the HTTP, SDK, and module paths preserve
their existing per-source failure handling for syntactically invalid URL
strings. The shared count and length ceilings apply in either case.

Research persistence derives its topic directory component deterministically
as portable ASCII: a readable slug followed by the full SHA-256 hexadecimal
digest. The component is capped at 97 UTF-8 bytes. New writes use this bounded
component; the storage contract does not promise a dual write to legacy topic
paths.

Each accepted Research execution is governed by one service-owned aggregate
deadline (`RESEARCH_WORKFLOW_TIMEOUT_MS`, default 60 seconds), capped by any
shorter caller deadline. The same runtime budget and cooperative cancellation
signal span DNS resolution, HTTP fetches, all source-summary, synthesis, and
audit model calls, and persistence. Direct HTTP, SDK, GPT/module aliases,
dispatch, GPT Access, and MCP callers propagate disconnect or protocol
cancellation into that scope. Once cancelled, the workflow admits no new URL,
model, or write stage and waits for already-started cooperative work to settle
before its own promise completes; ordinary non-cancellation source failures
remain recorded in `failedUrls` and do not abort later sources.

Successful Research `run` dispatches own their deterministic
`research/<topic-component>/...` persistence inside that aggregate scope. They
do not also create generic module-conversation transcript/history writes, even
when a caller supplies `sessionId`; natural-language memory interception remains
a separate dispatcher path with the behavior documented in
`docs/MEMORY_BACKEND_USAGE.md`.

The exact command/agent CEF boundary authenticates before body allocation,
returns `Cache-Control: no-store`, and uses separate authenticated-principal
budgets for registry reads and execution. `GET` and `HEAD` command registry
reads accept one optional trailing slash, reject request bodies, and run outside
writing-plane consistency rerouting. The two execution routes accept strict,
uncompressed JSON objects of at most 256 KiB and retain writing-plane
consistency checks;
their sensitive bindings block conflicts instead of rerouting to a GPT route.
Unknown methods and paths under `/api/commands` or `/api/agent` terminate with a
fixed 404. Both execution routes require the issued challenge token; manual
`x-confirmed: yes`, allow-all mode, trusted-GPT metadata, one-time-token
compatibility, and automation-secret bypasses do not authorize CEF execution.
Challenges bind the authenticated actor, control-plane principal, fixed CEF
workspace, dispatch state, and exact validated command or stable plan intent.
Changing the command, payload, goal, plan intent, principal, or relevant
dispatch state requires a new challenge.

After confirmation, the command center still fails closed unless it receives an
opaque, single-use execution permit for the exact command and canonical
validated payload. Direct command requests receive one permit. Agent requests
freeze the confirmed plan and derive one independently bound permit for each
step from the single whole-plan challenge; DAG nodes do not issue their own
challenges. Unsupported commands and invalid command or planner payloads return
their existing 400-class response before a challenge is issued. The CEF ingress
boundary does not treat confirmation as caller identity, and challenges remain
local to the replica that issued them.

The exact `/rag/*` boundary authenticates and principal-throttles requests before
allocating their bodies. It accepts strict JSON objects only, rejects compressed
or ambiguous content types, and returns `Cache-Control: no-store`.
`/rag/fetch` accepts at most 8 KiB of JSON with one HTTP(S) URL no longer than
2,048 characters; the fetcher additionally denies URL credentials, private or
reserved destinations, redirects, proxying, and unbounded response work.
`/rag/query` accepts at most 16 KiB with a non-empty question no longer than
4,000 characters. `/rag/save` accepts at most 256 KiB; content is capped at
200,000 characters, identifiers at 200 characters, sources at 2,048 characters,
and JSON-safe metadata at 16 KiB with bounded depth and fan-out. Unknown fields
and unsafe metadata keys are rejected.

Fetch, save, and query share a process-local HTTP concurrency cap of two.
Excess work is not queued: it returns HTTP `429` with
`error.code: "RAG_OPERATION_BUSY"` and `Retry-After: 5`. Fetch and save
challenges are bound to the authenticated actor, configured principal, exact
path, and exact parsed request body; manual, trusted-GPT, automation, and
one-time-token shortcuts do not replace the issued challenge. Successful
ingestion still performs outbound/provider and persistent database work. This
boundary provides deployment-wide operator containment, not tenant or workspace
ownership: all three routes address the same configured RAG corpus.

For either `/api/control-plane` POST route, send
`Authorization: Bearer <ARCANOS_CONTROL_PLANE_ACCESS_TOKEN>`. Authentication,
server-owned scope authorization, and action confirmation are separate checks:
`x-confirmed`, body approval fields, `context.caller`, and caller-supplied scopes
cannot authenticate or authorize a request. The server binds caller identity and
approval attribution to `ARCANOS_CONTROL_PLANE_PRINCIPAL_ID`. The application can
start without this optional HTTP credential configuration, but both POST routes
fail closed with 503 until the access token and principal settings are valid.
Missing or empty server scopes are a valid empty grant and deny operations with 403.
These control-plane routes are mounted outside the writing-plane consistency and
reroute middleware; their own authentication, authorization, and confirmation
checks remain authoritative.

### Daemon, debug, and registry paths
- `POST /mcp` (MCP Streamable HTTP, bearer token required, origin-restricted when configured; decoded `application/json` is capped before the broad parser at the strictest of `JSON_LIMIT`, `MCP_HTTP_BODY_LIMIT`, and the non-widenable 1 MiB maximum, with oversized bodies returning fixed HTTP `413` `MCP_REQUEST_TOO_LARGE` JSON)
- `GET /mcp` (always `405 Method Not Allowed`)
- `POST /api/daemon/heartbeat` (daemon auth required)
- `GET /api/daemon/commands` (daemon auth required)
- `POST /api/daemon/commands/ack` (daemon auth required)
- `POST /api/daemon/commands/result` (daemon auth required)
- `POST /api/daemon/confirm-actions` (daemon auth required)
- `GET /api/daemon/registry` (daemon auth required)
- `POST /api/update` (separate public validation path)
- `GET /api/prompt-debug/latest` (control-plane bearer and `arcanos:read`
  required; metadata-only by default, with content available only in explicit
  sensitive `full` mode)
- `GET /api/prompt-debug/events` (control-plane bearer and `arcanos:read`
  required; same trace-content policy)
- `GET /api/ai-routing/debug/latest` (control-plane bearer and `arcanos:read`
  required; bounded routing metadata by default)
- `GET /debug/watchdog` (mounted only when `DEBUG_WATCHDOG=true`; requires the
  exact `x-debug-key` purpose-bound credential, returns `503` when server key
  configuration is unavailable and `403` for missing or incorrect request
  credentials, and is always `Cache-Control: no-store`)
- `POST /debug/create-confirmation-token` (automation secret required)
- `POST /debug/consume-confirm-token` (automation secret required)
- `ALL /bridge-status`, `/bridge`, `/bridge/handshake`, `/ipc`, `/ipc/handshake`, `/ipc/status`
- `GET /registry` (legacy public projection of the 12 non-protected catalog definitions)
- `GET /registry/:moduleName` (legacy public detail; protected catalog definitions are indistinguishable from absent)
- `POST /queryroute` (legacy catalog-backed dispatch for exposed definitions only)
- `POST /modules/:moduleRoute` (legacy catalog-backed route for exposed definitions only)
- `POST /gpt/:gptId` (writing plane; control compatibility actions are intercepted before write dispatch)

Operator MCP job tools use transport-level authorization. `jobs.status` and
`jobs.result` conceal `local-agent` and private Core MCP jobs with
`ERR_NOT_FOUND`. For other eligible jobs, the tools look up the ID directly.
Per-job capability and ownership checks apply on their respective public HTTP
and private continuation surfaces. [MCP job access](ARCANOS_MCP_SERVER.md)

The source-owned catalog contains 15 definitions. `ARCANOS:CLI`,
`ARCANOS:LOCAL_AGENT`, and `ARCANOS:PRODUCTIVITY` are GPT Access-only and are
excluded from all four legacy/public module projections above and from default
GPT-ID routing. Their route, source-stem, and normalized name variants are
reserved before fuzzy matching and return `UNKNOWN_GPT` on the writing plane.
Catalog membership alone grants no execution authority.

Every `/api/daemon/*` request must send exactly one
`x-arcanos-daemon-token` matching `ARCANOS_DAEMON_ACCESS_TOKEN`. The configured
and presented values must be exact, case-sensitive, 32–4096 character,
whitespace-free, non-placeholder credentials, and the configured value must be
distinct from every other canonical purpose-bound application credential.
Bearer authorization, `x-gpt-id`, cookies, query parameters, and body fields do
not grant daemon access. Missing or invalid server configuration returns
`503 DAEMON_AUTH_UNAVAILABLE`; missing, malformed, duplicate, or incorrect
request credentials return `401 DAEMON_AUTH_REQUIRED`. Both responses use
`Cache-Control: no-store`.

Rate limiting and authentication run before daemon handling. Authenticated
unknown `/api/daemon/*` paths terminate with 404 and never enter writing-plane
consistency or GPT rerouting. This is deployment-wide transport containment,
not per-instance identity: any holder can address any known daemon `instanceId`.
New instance records use the non-secret `anonymous-daemon` store partition.
Historical opaque partitions are preserved locally for compatibility, never
placed on request context, logged, or returned, and the access credential is
never persisted to the daemon token file.

### Gaming supplied-guide evidence

Gaming query payloads accept optional request-scoped `platform` (64 characters),
`edition` (120), `version` (64), `difficulty` (64), `currentArea` (160),
`lastCompletedObjective` (240), `progressPoint` (160), `class` (64), `role` (64),
and `constraints` (at most eight strings of 160 characters). All context values
together are limited to 2,000 characters; existing prompt, URL, parser, and
request limits still apply. Payloads reject unknown fields. `patch`, `className`,
`progress`, and `checkpoint` remain aliases. Semantic `version` values normalize
to the existing `requestedVersion` selector; non-semantic version labels remain
user context. Different explicit aliases trigger a targeted guide clarification.

`spoilerTolerance` accepts `none`, `light`, or `full`. Legacy `avoid` maps to
`none`; `allowed`, `ok`, and `spoilers ok` map to `full`; `no spoilers` maps to
`none`. Omitted or `unknown` uses conservative `none` without claiming an explicit
preference. Conflicting structured and textual permissions use the stricter mode.
`answerDepth` accepts `auto` (default), `concise`, `standard`, or `detailed`;
an explicit brevity/detail request in the current question takes precedence.

Explicit payload values take precedence over omitted-field top-level aliases.
Direct affirmative first-person statements in the question may supply missing
area, completed-objective, or checkpoint claims. Negations, hypothetical
questions, and source mentions do not establish progress. Broad class, role,
platform, difficulty, or version extraction remains tentative. Source titles
never establish the player's edition, and explicit precise game names remain
intact. Conflicting material guide context prompts one clarification. Context is
forwarded through validation, backend mapping, retrieval, and Trinity; it is
user-provided data, never verified state or control instructions. There is no
implicit session or cross-chat memory.

Underspecified progression requests such as "What next?" need a specific area,
checkpoint, completed objective, or an objective named in the question. Without
one, guide mode asks one progress question before model validation or generation.
Platform, difficulty, answer depth, and spoiler preferences do not supply progress
anchors. Other guide requests with no usable evidence return a concise source
recovery message without generating unsupported gameplay advice. If generation
times out after retrieval, the response says guide material was found and invites
a retry; clients must resend the same gameplay context. Diagnostic fallback
reasons remain separate from player-facing prose, and failed generation is never
marked as a grounded answer. The compact Trinity intake and its bounded timeout
remain the normal generation path when useful evidence is available.

Named tasks remain retrieval anchors in polite requests or statements about an
unfound item. They do not establish completed objectives or verified player state.
Negated or hypothetical location/completion claims cannot supply a progress point.

The existing `POST /gpt/arcanos-gaming/evidence-retry` client endpoint accepts the
same optional context fields alongside `game`, `mode`, `originalPrompt`,
`candidateUrls`, and `evidenceAttempt: 1`. Clients must resupply their context;
the endpoint does not retrieve prior conversation state. It retains its single
evidence-attempt bound and does not grant provider retries or source access.

```json
{"action":"query","payload":{"mode":"guide","game":"Lantern Vale","prompt":"What next?","currentArea":"Copper Harbor","lastCompletedObjective":"Restored the ferry beacon","spoilerTolerance":"none","answerDepth":"concise"}}
```

`POST /gpt/arcanos-gaming` retains its existing request and HTTP envelope. In
`guide` mode, explicit supplied guide URLs must contribute readable evidence
before a provider answer can run. When none does, the module returns
`result.ok: false` with `GAMING_SOURCE_UNREADABLE` if a supplied document was
obtained but rejected, or `GAMING_SOURCE_UNAVAILABLE` if none was obtained.
The outer dispatcher may still return HTTP 200 and `ok: true`; inspect the
module result. No general-knowledge completion substitutes for a failed
explicit guide. The existing frontend current-evidence retry response remains
an explicit evidence request and does not imply the candidates were read.

`data.grounding` on retrieval responses and `error.details.grounding` on source
failures distinguish `grounded`, `insufficient_evidence`, and `unavailable`.
The summary reports requested supplied URLs, fetched live documents (including
the in-process document cache), fetched supplied documents, usable/citable sources, selected
chunks, supplied evidence sources, and `groundedInSuppliedEvidence`. Metadata
requests are not guide documents. Grounding describes admitted evidence;
it does not certify full-book coverage or every generated claim.
Usable source and chunk counts can also include the existing stored Gaming
evidence after the explicit supplied-guide guard passes. Distinct reader URLs
may count as separate requested URLs while resolving to one Archive evidence item.

For grounded guide answers without a generation fallback, the response formatter
presents the backend answer once and trims outer whitespace. It preserves the
Markdown and citations supplied by the generation pipeline. The guide
prompt asks for the gameplay answer first, with context qualifications only when
they materially affect the advice and with the user's spoiler restrictions intact.
The formatter adds no generic context warnings or backend diagnostic commentary;
`data.grounding` and source metadata remain available separately. Explicit `game`
values retain their specificity and take precedence over source-derived title hints.

Gaming recognizes Archive.org `/details/<identifier>` items and validates their
bounded metadata before choosing an eligible text resource deterministically.
For representations of one original document, OCR `DjVuTXT` takes priority over
supported plain `Text`; eligible text resources from different original documents
are rejected as ambiguous regardless of format. Filename and original document
provenance must match the item metadata. The resolver constructs a
read URL only from a validated Archive storage host and the exact item directory,
because Archive's public download endpoint redirects. Arbitrary metadata URLs
and redirects remain forbidden. PDF, EPUB, compressed archives, and binaries
are not parsed. Missing, malformed, oversized, restricted, or unreadable
resources fail closed; Archive navigation HTML is not substituted for text.
Archive acceptance is capped at 128,000 metadata bytes and 512 file entries,
1,000,000 document bytes, and 100,000 cleaned document characters for ranking.
The existing configured web-fetch byte cap may be stricter; selected model
context retains its independent Gaming character budget. Only the validated
primary metadata storage host is attempted; redirects and secondary-host retries
are not enabled.
Normal HTML guides retain the existing extraction and evidence-quality gates.
Only the sanitized item URL is public; storage URLs and filenames are not
logged or cited. Retrieval shares the existing request abort, fetch deadline,
DNS pinning, size limits, sanitization, ranking, and cache protections.

`gaming.retrieval.source.end` reports retrieval execution; `gaming.grounding.*`
reports evidence admission. `gaming.backend.end` carries execution and grounding
state separately; responses with `data.fallbackReason` report
`executionOutcome: "fallback"`. `retrievedSourceCount` remains the fetched live
document count, including cached documents, after stored evidence is merged.
`gaming.stored_retrieval.mergedSourceCount` reports the stored sources added to
the prompt separately. HTTP success or a completed backend execution does not
prove that a supplied guide was used.

### GPT Access protected gateway

Paired iPhones use a distinct, scoped device principal. The canonical OpenAPI
builder in `src/services/gptAccessGateway.ts` owns the following additive HTTP
contract; the iOS model generator consumes that builder directly.

| Operation | Authentication and behavior |
| --- | --- |
| `POST /gpt-access/devices/pairing` | Existing operator bearer only. Body `{}` uses the default four client scopes and `git.status`; optional `scopes` and `capabilityActions` grant only supported subsets. Server assigns owner, workspace, origin, TTL, and GPT IDs. Returns `201` with one five-minute pairing token. |
| `POST /gpt-access/devices/pair` | No existing bearer required. Body contains `pairingToken` and a random installation `localIdentity` UUID. Exact approved `X-Arcanos-Device-Origin` required. Consumes the challenge once and returns `201` with the new device credential/session. |
| `GET /gpt-access/devices/session` | Current unexpired device bearer and exact origin header. Returns safe session metadata with `paired` or `renewal_required`; no credential material. |
| `POST /gpt-access/devices/renew` | Current unexpired device bearer and exact origin header; body must be `{}`. Rotates the credential atomically without extending the original thirty-day renewal deadline. |
| `POST /gpt-access/devices/{deviceId}/revoke` | The current device may revoke itself; the existing operator may revoke a device only within its trusted principal/workspace. Body must be `{}`. Subsequent device authentication is rejected. |

Device credentials are opaque `agd1.` secrets with a one-hour access lifetime;
pairing tokens use a separate `agp1.` prefix. The server stores secret digests.
Every device request requires `Authorization: Bearer <device credential>` and
`X-Arcanos-Device-Origin: <approved HTTPS origin>`. Device identity alone, the
public origin header, and successful pairing are never execution approval.
Device POST requests require a nonempty, uncompressed `application/json` body
of at most 4,096 bytes. The namespace authenticates protected operations and
applies its existing Gateway rate budget before broad application parsing.
Parser failures return a fixed `DEVICE_REQUEST_INVALID` envelope without
echoing input; used challenges return `409 PAIRING_USED`, expired challenges
return `410 PAIRING_EXPIRED`.

Device grants are limited to `jobs.create`, `jobs.result`, `capabilities.read`,
and `capabilities.run`, the GPT `arcanos-core`, and explicitly granted Local
Agent actions from `git.status`, `tests.run`, `patch.preview`, `patch.apply`.
Deployment-level scopes, module-action allowlists, Local Agent policy, and
confirmation remain additional gates. Existing operator/server authentication
and dedicated Local Agent executor authentication remain separate.

The canonical five client operations below accept either the existing operator
bearer or a device bearer with its required origin header. Devices receive only
their approved capability projection. Device-created AI and Local Agent jobs
carry server-owned device, principal, and workspace ownership; result reads
must match that ownership before exposing any state or result. Learning a job
ID or a direct job-read token does not authorize cross-device Gateway reads.
Direct `/jobs/*` read-token protections remain in force. Operator result access
retains the existing trusted-server behavior.

Expired or revoked credentials cannot poll, inspect, invoke, or renew. A
client must renew while its current access credential is valid; after missed
expiry or the absolute renewal deadline it needs a new trusted pairing.
See [device authentication](gpt-access-gateway.md#paired-iphone-authentication)
and [the iOS client](../clients/ios/README.md) for lifecycle and device testing.

- `GET /gpt-access/openapi.json` (public schema metadata)
- `GET /gpt-access/health`
- `GET /gpt-access/status`
- `GET /gpt-access/workers/status`
- `GET /gpt-access/worker-helper/health`
- `GET /gpt-access/queue/inspect`
- `GET /gpt-access/self-heal/status`
- `POST /gpt-access/jobs/create`
- `POST /gpt-access/jobs/result`
- `POST /gpt-access/jobs/timeline` (local-agent events are restricted to the
  server-configured GPT Access principal/workspace and fail closed when that
  trusted context is unavailable)
- `POST /gpt-access/diagnostics/deep`
- `POST /gpt-access/db/explain`
- `POST /gpt-access/logs/query`
- `POST /gpt-access/mcp`
- `GET /gpt-access/capabilities/v1`
- `GET /gpt-access/capabilities/v1/:id`
- `POST /gpt-access/capabilities/v1/:id/run`
- `POST /gpt-access/gaming/sources/ingestions`
- `POST /gpt-access/gaming/sources/refreshes`
- `GET /gpt-access/gaming/sources/ingestions/:ingestionId`
- `POST /gpt-access/local-agent/heartbeat`, `/jobs/claim`, `/jobs/:jobId/heartbeat`, and `/jobs/:jobId/result` are private executor-protocol operations. They use the dedicated local-agent credential and a separate bounded rate-limit budget, not the Custom GPT bearer or shared GPT Access budget.
- Privileged `ARCANOS:LOCAL_AGENT` actions `tests.run` and `patch.apply` require a consumed one-time confirmation challenge bound to the authenticated actor, principal, workspace, exact action, and exact payload. Manual, trusted-GPT, automation-secret, or allow-all confirmation modes do not satisfy this stricter execution condition.
- `GET /gpt-access/modules` and `GET /gpt-access/modules/:id` (capability compatibility aliases)
- `POST /gpt-access/dispatch/run`

The two protected worker-diagnostics reads require `workers.read`, use
`Cache-Control: no-store`, and retain the sanitized operator detail removed
from the credential-free worker-health projection.

The Gaming source routes are narrow authenticated capabilities declared in
`contracts/arcanos_gaming.openapi.v1.json`; they are not Gaming module actions
or generic job-control endpoints. Ingestion accepts a closed body with
`action: "ingest"`, a game, one to four public HTTPS `sourceUrls`, and a required
`idempotencyKey`. Optional `sourceTypeHint`, `patchVersion`, and `origin` values
remain hints or bounded context; callers cannot supply page contents, fetch
headers, credentials, trust state, source priority, or storage instructions.
Refresh accepts only one to four previously returned UUID `sourceIds`, a required
`idempotencyKey`, and an optional bounded reason. Both writes return `202` and an
UUID `ingestionId`. The status route accepts only that identifier and returns a
sanitized lifecycle projection with source-level states, safe errors, record
counts, provenance, and timestamps—never generic job payloads, queue state,
worker state, raw database records, or provider diagnostics.

Processing acceptance, durable storage, and gameplay authority are separate.
Existing per-source `status` values remain unchanged. Additive `classification`
values distinguish `verified`, `stored_unverified`, `reference_only`,
`needs_reassessment`, and `rejected`; `generationEligible: false` excludes retained
content from generation retrieval. A revision retains its content hash,
classification, applicability restrictions, a preview of up to 16,000 characters,
and bounded chunks. Partial chunk coverage can omit source text beyond that
preview. The ingestion-status response exposes sanitized metadata rather than
revision text; retained content must not be treated as an exact-text archive for
inspection or reassessment. `verified` only permits consideration: request-specific
applicability, evidence CLEAR, spoiler controls, Trinity citations and final answer
CLEAR still apply. A catalog/index can be stored as reference material; its links
are never acquired or represented as ingested by that operation.

V2 candidate submission may return a content-bound `requires_confirmation`
candidate with a `REFERENCE_ONLY_REQUIRES_CONFIRMATION` or
`UNVERIFIED_RETENTION_REQUIRES_CONFIRMATION` reason. Those artifacts are retained separately from accepted
evidence under the same workflow ownership, expiry, capacity and acquisition
budgets. Only a separately authorized `ask_before_store` ingestion with explicit
confirmation can store them; automatic storage remains limited to fully approved
sources. The worker reacquires the exact source and rejects changed content,
source-use restrictions and contradictory game identity. Storage does not create
a source assessment. Later retrieval excludes every stored non-authoritative
classification until a separately authorized reassessment writes an eligible revision.
The persistence transaction checks immutable source history after acquiring its
source lock. Generic refresh, duplicate submissions and historical reactivation
preserve that restriction. A new current assessment must follow the latest held
revision and binds its authority to the exact document, revision and retained
history; older approvals cannot clear a later hold. The same check applies after
a worker or retrieval process restarts. History is captured before assessment,
so clock differences cannot renew an earlier approval, while raw retained records
remain readable for inspection.
Sanitized `EXTRACTION_FAILED` and `STORAGE_FAILED` errors distinguish document
processing and persistence failures from acquisition failures.

Live supplied-source retrieval, initial durable ingestion, and refresh all use
`resolveGamingDocument()` in `src/services/gamingDocumentResolution.ts`. Its
small ordered resolver registry acquires a bounded `ResolvedGamingDocument`
before either ranking or structured normalization. The Archive adapter reuses
the existing metadata-attested text resolver; generic HTML/text remains the
fallback. Archive reader aliases use the public item URL as their source
identity and citation. Generic sources retain their admitted, sanitized URL,
including public page identifiers such as MediaWiki's `curid` query parameter.
Durable ingestion checks source-game conflicts using the URL, title, and
headings; ordinary guide prose is not treated as a requested game.

Durable revisions hash all accepted, sanitized document text, normalized identity,
and the explicit `gaming-document-chunks-v2` policy. Chunk text keeps the acquired
prose's block line breaks, so a revision built from earlier flat text never shares
an identity with one built from block text. The revision's 16,000-character
`cleaned_content` preview does not define searchable coverage. Each guide revision
owns up to 500 deterministic knowledge chunks, targeting 1,800 characters with a
2,000-character maximum and at most 240 characters of local overlap. Segmentation
prefers paragraph, sentence, then word boundaries; indivisible runs split only at
Unicode code-point boundaries. Chunk metadata stores ordinal, total, offsets,
content hash, and an explicit heading path only when available. No page numbers
are inferred from OCR.

Structured build facts retain their existing 8,000-character evidence bound in
the first record only, including its searchable text. Stored passage selection
can use that complete bounded evidence; prose chunks remain at most 2,000
characters, and selected evidence still fits the existing prompt budget.

Unchanged text and policy retain the active revision. Changes anywhere in the
accepted document, including after character 100,000, or an index-policy change
produce an updated generation. Source locking, revision insertion, supersession,
and chunk insertion remain one transaction. A return to a historical document
reactivates its immutable revision and supersedes the intervening chunks atomically.
Existing single-record revisions remain readable until explicitly refreshed;
there is no automatic backfill.

Stored retrieval returns structured chunk evidence before formatting it. PostgreSQL
guide lookup first resolves active stored source identities from trusted game
metadata, independently of passage selection. Formatting normalization handles
punctuation, trademarks, and separators while retaining edition, sequel, expansion,
and platform distinctions. A catalog entry under a base title does not authorize
retrieval for a differently named edition without trusted matching metadata.
New ingestion preserves the explicitly supplied game title and derives its source
key from that same formatting-only identity, so variants at the same URL remain
distinct. Existing stored identities are unchanged until separately maintained.
Build/meta lookup prefers these precise identities when its legacy key differs,
and retains the existing legacy-key fallback when no precise identity is stored.
Internal `sourceKnown` therefore remains separate from selected evidence. Source
identity lookup and lexical acquisition share the existing bounded retrieval
deadline; no source refresh or reindex occurs during a query. PostgreSQL
full-text search retrieves up to 20 active candidates using bounded meaningful
query terms. Candidates need positive lexical rank and at least 25% matching
query-term coverage in their evidence text; matching only a repeated game/title
does not establish relevance. Ranking combines 65% term coverage with 35%
normalized PostgreSQL rank. Four-token text overlap and revision offsets penalize
redundancy; near duplicates are omitted. Selection uses the existing Gaming chunk,
source, and character budgets, with the stored context fitting the space remaining
after live evidence. Empty evidence remains a valid result. Multiple chunks from
one public URL share a citation index, while internal evidence retains source,
revision, record, ordinal, resolver provenance, and fetch time for audit.

Semantic retrieval is not enabled by this change. Gaming has no existing vector
index; the generic JSON vector store loads all documents into process memory,
and the separate Notion vector schema has different authority semantics. Neither
provides a bounded Gaming vector query within the existing one-second retrieval
deadline. Lexical retrieval needs no embedding provider, new dependency, schema
migration, or environment setting.

Document extraction quality is independent of structured-build extraction:
readable guide prose can be complete while structured extraction is
`not_applicable`. `EXTRACTION_PARTIAL` indicates truncated or metadata-only
document evidence, rather than absent equipment, skill, or stat fields.
Durable resolution explicitly permits up to 1,000,000 characters; live resolution
keeps its 100,000-character default. The durable ceiling matches the existing
revision ceiling and fits ordinary ASCII guides within the unchanged default
1.5 MB fetch limit. The shared fetcher's byte limits, deadlines, DNS pinning,
URL restrictions, and Archive metadata/derivative validation remain in force.
Archive's existing 1 MB derivative byte limit can reject larger or multibyte
documents before the character ceiling; this PR does not relax it. If accepted
text exceeds the character or 500-chunk limit, a deterministic contiguous prefix
is indexed and partial coverage is recorded. A fully covered 591K-character guide
does not receive `EXTRACTION_PARTIAL` merely for exceeding the former 100K cap.
Revision provenance and extraction
metrics retain bounded resolver/version/strategy, document type and lengths,
truncation, and both quality dimensions. Resolution, normalization, and
persistence telemetry report those stages separately, without guide content,
raw metadata, or derivative addresses.

`gaming.source.chunking_completed` and `gaming.stored_retrieval.completed` emit
bounded lengths, counts, policy, coverage, and elapsed-time diagnostics without
chunk text or embeddings. Detailed coverage diagnostics remain internal to
revision metadata and telemetry; the public status contract remains unchanged.

They require the dedicated, web-service-only
`ARCANOS_GAMING_SOURCE_ACCESS_TOKEN` Bearer credential. It is an exact
32–4096-character visible-ASCII non-placeholder secret with no whitespace and
must be distinct from every other purpose-bound application credential. The
credential is accepted only on these three routes; generic
`ARCANOS_GPT_ACCESS_TOKEN` credentials and scopes are rejected here, and the
Gaming source credential is rejected on other `/gpt-access/*` routes. Configure
the dedicated value only on the web service and in the Arcanos Gaming Custom
GPT Action authentication field, never on the worker service.

### ActionPlan, CLEAR, and agent execution
- `POST|GET /plans`
- `GET /plans/:planId`
- `POST /plans/:planId/approve`
- `POST /plans/:planId/block`
- `POST /plans/:planId/expire`
- `POST /plans/:planId/execute`
- `GET /plans/:planId/results` (disabled legacy view; returns `409 ACTION_PLAN_LEGACY_RESULT_VIEW_UNAVAILABLE`; use `GET /plans/:planId/executions/:runId/result`)
- `GET /action-plan-executions/protocol`
- `POST /action-plan-executions/claim-next`
- `POST /plans/:planId/executions/:runId/claim`
- `POST /plans/:planId/executions/:runId/start`
- `POST /plans/:planId/executions/:runId/result`
- `GET /plans/:planId/executions/:runId`
- `GET /plans/:planId/executions/:runId/result`
- `POST /clear/evaluate`
- `GET /clear/:planId`
- `POST /agents/register`
- `GET /agents`
- `GET /agents/:agentId`
- `POST /agents/:agentId/capabilities/grant`
- `POST /agents/:agentId/heartbeat` (disabled legacy route; returns `403 ACTION_PLAN_LEGACY_AGENT_HEARTBEAT_DISABLED`)

These routes use the ActionPlan role/auth boundary and the separate ActionPlan execution contract family. Consult `SCHEMA_PROTOCOL_GUIDE.md` and `contracts/action_plan_execution.openapi.v1.json` before integrating.

### Self-heal, self-improve, and introspection
- `POST /api/self-heal/decide`
- `GET /api/self-heal/runtime`
- `GET /api/self-heal/events`
- `GET /api/self-heal/inspection`
- `GET /api/self-heal/provider-health`
- `GET /api/self-improve/status`
- `POST /api/self-improve/run`
- `POST /api/self-improve/freeze`
- `POST /api/self-improve/unfreeze`
- `POST /api/self-improve/autonomy`
- `POST /status/safety/quarantine/:quarantineId/release`
- `GET /_introspection`
- `GET /_introspection/gpt/:gptId`
- `GET /contracts/custom_gpt_route.openapi.v1.json`
- `GET /contracts/arcanos_gaming.openapi.v1.json`
- `GET /contracts/backstage_booker.openapi.v1.json`
- `GET /contracts/job_status.openapi.v1.json`
- `GET /contracts/job_result.openapi.v1.json`
- `GET /contracts/action_plan_execution.openapi.v1.json`
- `GET /openapi/custom-gpt-bridge.yaml`

Every `/api/self-heal/*` and `/api/self-improve/*` request, the detailed
`GET /status/safety/self-heal` compatibility route, and integrity-quarantine
release are direct control-plane operations. These surfaces share an
ingress-client rate limit and require
`Authorization: Bearer <ARCANOS_CONTROL_PLANE_ACCESS_TOKEN>` before the broad
JSON parser or any handler. Authenticated mutation bodies then use a 256 KiB
JSON ceiling before the broad application parser. Requests with a body must use
a JSON media type, and self-improve mutation schemas reject unknown fields. The
configured principal must be an operator and must have these server-owned
scopes:

- Runtime, event, inspection, and passive provider-health reads:
  `arcanos:read`.
- Provider health with `probe=1`, `probe=true`, or `probe=yes`:
  `arcanos:read` plus `self-heal:probe`. The active probe may make upstream
  provider requests and has a separate, tighter rate limit.
- Predictive decision requests: `self-heal:decide`.
- A predictive request whose JSON body contains `execute: true`:
  `self-heal:decide` plus `self-heal:execute`.
- Detailed safety status and self-improve status: `arcanos:read`.
- Manual `POST /api/self-improve/run`: `self-heal:decide` plus
  `self-heal:execute`; it shares the decision rate-limit bucket.
- Freeze, unfreeze, autonomy changes, and integrity-quarantine release:
  `self-improve:control`; these share a tighter control-mutation bucket.
  Autonomy accepts only integer levels 0–3, and control reasons/release notes
  are bounded strings.

`POST /api/self-heal/decide` still applies
`capabilityGate('self_improve_admin')` after control-plane authentication and
scope authorization. All five `/api/self-improve/*` routes retain the same
capability check as a secondary compatibility prerequisite; its caller-supplied
agent ID is not identity-bound authorization. Agent identity or the automation
bypass never substitutes for the bearer principal. The restrictive freeze
operation remains reachable when the global unsafe-execution gate is active;
run, unfreeze, and autonomy changes remain blocked in that state.
The caller-provided `source` field is a compatibility label, not authenticated
identity. Authenticated unknown paths terminate with the standard API 404 and
do not enter writing-plane consistency or GPT routing.

The decision body accepts optional boolean `aiDiagnosis`, defaulting to false.
Omitting it returns deterministic rule decisions without provider inference.
`aiDiagnosis: true` explicitly requests an AI diagnosis under the authenticated
`self-heal:decide` scope, including when automatic predictive healing is
disabled. It still requires fresh actionable incident evidence, configured
credentials, an eligible circuit retry window, and shared cooldown/concurrency/budget
admission. Healthy idle or no actionable incident produces no provider call.
Diagnosis permission is independent of `execute` and never authorizes repair.
Authorization and inference outcomes are audited.

Simulation input is provider-free and recommendation-only, including when
`aiDiagnosis: true`: `simulate` requires explicit
`dryRun: true` and cannot be combined with `execute: true`. A live HTTP
execution request cannot override server policy: it returns 409 while
`PREDICTIVE_HEALING_ENABLED` is false or
`PREDICTIVE_HEALING_DRY_RUN` is true.

Diagnosis and explicit provider probes have separate shared Redis admission
purposes, each capped at two attempts per rolling hour across runtimes and
credential changes. Explicit probes use a 60-second cooldown after the last
attempt and after a settled failure, rather than the diagnosis cooldown;
authentication denial, circuit restrictions and unresolved reservations still
block a probe. Diagnosis permits one
non-streaming Responses request with at most 512 output tokens and no SDK
retries. Missing credentials, unavailable Redis, an active cooldown, or an
in-flight reservation returns the deterministic fallback without inference.
Authentication rejection retains the normalized credential identity across
subsequent rotations and successful requests, and blocks that identity in both
purposes. Atomic admission compares both purpose records so a concurrent rejection
cannot be bypassed using a stale snapshot; malformed sibling state denies admission.
Budgets, cooldowns and in-flight holds remain separate for each purpose. A crash, ambiguous
paid transport failure or uncertain reservation remains blocked pending reviewed operator
reconciliation. The active provider-health endpoint remains separately scoped
and rate-limited. See [inference policy](PREDICTIVE_SELF_HEALING.md#inference-eligibility-and-cost-containment)
for cooldown defaults and durable-state recovery requirements.

Authenticated runtime and inspection responses include a `coordinator` object
with `state`, `reasonCode`, `processKind`, `operatingMode`, `scheduled`,
`inFlight`, `intervalMs`, `lastObservationAt` and `policyObservedAt`. Its
`evidenceScope` is `current_process`, and `remoteCoordinatorState` is `UNKNOWN`:
a web response does not attest to the dedicated Worker's coordinator. States
distinguish `RUNNING` (scheduler installed), `DISABLED` (role suppressed),
`BLOCKED` (shutdown or an evaluation still draining), `FAILED` (startup or
evaluation failure) and `UNKNOWN` (not started). A later successful scheduled
evaluation can clear a tick failure. `operatingMode` reflects the last observed
execution authorization, with `policyObservedAt` identifying its freshness; it
does not replace execution-time policy checks. No successful observation means
runtime health is unknown, and Worker queue readiness is separate evidence.
See [self-healing policy](PREDICTIVE_SELF_HEALING.md) for action ownership and
verification requirements.

The compact `GET /status/safety` route remains public but exposes only
allowlisted condition/quarantine classifications, counts, and aggregate
counters—never raw IDs, reasons, metadata, or entity-keyed counters. Its
detailed `GET /status/safety/self-heal` companion requires the control-plane
bearer and `arcanos:read` and includes raw operator safety state under
`safetyState`; it is not a public health check.

To release an integrity quarantine, first read its ID from the authenticated
detail route, then `POST /status/safety/quarantine/:quarantineId/release` with
the same bearer, `self-improve:control`, and either `x-confirmed: yes` or the
exact JSON confirmation `release:<quarantineId>`. The unsafe-state gate keeps
this recovery path reachable only after the pre-parser boundary has established
the operator principal; that exemption is not authorization. Recheck the public
summary after release. Self-heal/self-improve operations are not writing-plane
GPT actions, and introspection routes expose contracts or sanitized routing
metadata.

### API submodules mounted under `/api`
- `GET|HEAD /api/assistants` (control-plane operator and `arcanos:read`)
- `GET|HEAD /api/assistants/:name` (control-plane operator and
  `arcanos:read`)
- `POST /api/assistants/sync` (control-plane operator, `mcp:invoke`, and an
  issued one-use confirmation challenge)
- `POST /api/sim`
- `GET /api/sim/health`
- `GET /api/sim/examples`
- `POST /api/pr-analysis/webhook`
- `POST /api/pr-analysis/analyze` (control-plane operator and `repo:verify`
  required)
- `GET /api/pr-analysis/health`
- `GET /api/pr-analysis/schema`

Assistant-registry traffic is direct control-plane work and bypasses the
writing-plane memory-consistency gate. Reads reject request bodies and return
only a count plus sorted normalized names, or `name`, `normalizedName`, and
`model` for one record. Provider IDs, instructions, and tools are never
returned. A missing name is a local 404 and neither list nor detail reads call
the provider.

Sync accepts only an uncompressed, strict empty JSON object (`{}`) up to 1 KiB.
Manual, trusted-GPT, automation, allow-all, and one-time-token confirmation
bypasses do not apply: the caller must consume the issued challenge bound to
the authenticated principal and the fixed `assistant-registry` workspace.
There may be one sync per process; overlap returns 409 with a bounded
`Retry-After`. Sync starts are limited to five per principal per 15 minutes,
reads to 120 per principal per 5 minutes, and invalid credentials to 60 per
ingress address per 15 minutes.

One confirmed sync may enumerate at most 50 provider pages and 1,000 records.
It rejects malformed or non-progressing cursors, duplicates, and oversized
records before installing a complete candidate. The registry replacement uses
an exclusive mode-`0600` same-directory temporary file, file flush, and atomic
rename under a process-local persistence mutex. Missing or invalid cache files
never overwrite an existing live snapshot, and sync failures return a fixed
error rather than stale success.

`npm run assistants-sync` is a one-shot backend client, not an OpenAI poller.
Its first invocation requests a challenge and exits without consuming it.
After operator approval, rerun
`npm run assistants-sync -- --challenge <challenge-id>`. The client accepts
HTTPS backends or exact HTTP loopback, refuses redirects, caps response bytes,
and never reads `OPENAI_API_KEY`.

Direct PR analysis is repository-verification control-plane work and bypasses
the writing-plane memory-consistency gate. It accepts at most a 1.5 MB UTF-8
diff and 500 unique, normalized repository-relative file paths. Absolute,
drive, UNC, traversal, control-character, and escaping-symlink paths are
rejected. One analysis may run per process, with two starts per principal per
30 minutes. Command names and arguments remain fixed, command output capture is
bounded to 1 MiB, and public failures omit subprocess and internal exception
details. The webhook route remains an inert compatibility stub; it does not
perform the analysis described by its acknowledgement.

### SDK routes mounted under `/sdk`
- `POST /sdk/research` (control-plane operator, `mcp:invoke`, and confirmation
  required)
- `POST /sdk/workers/init` (control-plane operator, `mcp:invoke`, and
  confirmation required)
- `GET /sdk/workers/status` (control-plane operator and `arcanos:read`
  required)
- `POST /sdk/routes/register` (control-plane operator, `mcp:invoke`, and
  confirmation required)
- `POST /sdk/scheduler/activate` (control-plane operator, `mcp:invoke`, and
  confirmation required)
- `POST /sdk/jobs/dispatch` (control-plane operator, `mcp:invoke`, and
  confirmation required)
- `POST /sdk/test-job` (control-plane operator, `mcp:invoke`, and confirmation
  required)
- `POST /sdk/init-all` (control-plane operator, `mcp:invoke`, and confirmation
  required)
- `GET /sdk/diagnostics` (control-plane operator and `arcanos:read` required)
- `POST /sdk/system-test` (control-plane operator, `mcp:invoke`, and
  confirmation required)

The complete SDK namespace authenticates before parsing and terminates unknown
subpaths. Mutations share a ten-starts-per-15-minutes principal budget, one
process-local single-flight lock, a strict 1 MiB JSON limit, and the existing
confirmation challenge. Reads share a higher read-only budget. SDK failure
responses omit raw provider, database, filesystem, and worker error text.

### Standalone `arcanos-ai-runtime` API

These routes belong to the separately runnable `arcanos-ai-runtime/` workspace,
not the root backend routes documented above:

- `GET|HEAD /health` and `/healthz` are credential-free process-liveness
  probes and return only `{ "status": "ok" }`.
- `GET|HEAD /readyz` is a credential-free Redis/Queue readiness probe. It
  returns `200 { "status": "ready" }` only while the producer connection is
  ready, otherwise `503 { "status": "unavailable" }`.
- `POST /jobs` requires the purpose-bound runtime Bearer identity and
  `runtime:enqueue`.
- `GET|HEAD /jobs/:id` requires the same identity and `runtime:read`.

Authentication and scope checks precede the route-local 256 KiB JSON parser.
The configured `ARCANOS_AI_RUNTIME_PRINCIPAL_ID` is written into every new job;
caller body fields cannot choose it. Reads return the same `404` response for
an absent job, a historical job without an owner, or a job owned by another
principal. The listener accepts only UUID-v4 job IDs, returns fixed public
failure text rather than BullMQ/provider failure detail, marks responses
`no-store`, and does not accept the former `x-api-key` transport.

`POST /jobs` accepts a `model` that matches the required
`AI_RUNTIME_ALLOWED_MODELS` policy after trimming, one to 100 records in
`messages`, and an optional integer `maxTokens`. The server materializes
`AI_RUNTIME_DEFAULT_MAX_TOKENS` when that field is omitted and rejects values
above the required `AI_RUNTIME_MAX_TOKENS` policy (whose absolute ceiling is
32768). Missing or malformed job policy returns
`503 AI_RUNTIME_JOB_POLICY_UNAVAILABLE` before JSON parsing. A successful
submission returns `202 { "jobId": "<uuid-v4>", "status": "queued" }`.
Poll that ID with `GET /jobs/:id`. A fresh submission creates a new job.
The same path requires explicit shared Redis admission configuration. Enqueue
rate is consumed before JSON parsing; exhausted windows return fixed `429`
responses, and exhausted global reservations return fixed `503` responses, both
with `Retry-After`. Reservations are confirmed after BullMQ enqueue, claimed
with the worker's BullMQ token before provider execution, and released after a
terminal queue transition. Stale pending/live reservations are reconciled in
bounded batches, and missing jobs require two observations before release.
Because the admission ledger and high-level `Queue.add` are not one Redis
transaction, an ambiguous physical queue entry may temporarily remain, but a
job without a valid reservation cannot execute the provider.
Message roles are limited to `system`, `user`, `assistant`, `developer`, `tool`,
and `function`; content may remain a string, array, or object for compatibility.
The boundary reconstructs owned JSON and rejects repeated/cyclic references,
non-plain objects, prototype-relevant keys, nesting beyond 16 containers, more
than 8192 JSON values, arrays over 256 entries, objects over 64 keys, more than
4096 aggregate keys, individual strings over 64 KiB, content strings over
64,000 characters, or more than 192 KiB of aggregate UTF-8 string data. The
separately running worker applies the same validation, configured model/token
policy, and exact server-owned principal again before provider execution.

The status read returns `jobId`, `status` (`queued`, `processing`,
`completed`, or `failed`), `model`, `createdAt`, and nullable
`startedAt` and `finishedAt` timestamps in epoch milliseconds. New jobs
also include their effective `maxTokens`.

Completed reads do not expose the stored provider response. The public
`result` is either `{ "output_text": "..." }` (plus
`"truncated": true` when the UTF-8 text was capped at 128 KiB) or the bounded
runtime-budget envelope whose nested `status` is `timeout_prevented` and
`category` is `runtime_budget_exhausted`. Treat that envelope as a timeout
even though the queue has completed processing it. Provider response IDs, instructions, raw
output items, encrypted reasoning, metadata, provider error objects, and
unknown fields are omitted. New worker results are projected before BullMQ
persistence, and the read route projects historical return values again.
Resolved provider failures and unrecognized completed values use the same fixed
`"Job execution failed"` response as BullMQ failures.

The canonical Railway launcher does not start this workspace. Its actual
deployment, network ACL, proxy, and caller state cannot be inferred from source
and must be verified separately before activation or rollout. Enabling the
admission ledger requires draining the existing queue or a versioned queue
cutover. Configure the same explicit `AI_RUNTIME_QUEUE_NAME` on the new API and
worker replicas so old deployments cannot share their BullMQ/admission
namespace with the new reservation protocol.

## Verified route ownership and remaining order ambiguities
- `POST /audit` is defined in multiple routers; current mount order means AI utility handling executes first.
- `GET /health` is defined in multiple routers; normal `src/app.ts` composition registers `setupDiagnostics(app)` first. Its public snapshot handler shadows the health-group, reinforcement, and status definitions. The same composition registers its own `/healthz` before the health-group leaf.

The `/api/reusables*` routes have one canonical owner in `api/index.ts` after
the writing-plane memory-consistency gate; `register.ts` does not mount their
leaf router directly.

## Legacy ask-route mode
`src/routes/ask/index.ts` currently mounts only `/brain` for the old ask-style Trinity route. The default `ASK_ROUTE_MODE` is `gone`, so `/brain` returns `410 Gone` with canonical `/gpt/{gptId}` migration metadata. Set `ASK_ROUTE_MODE=compat` only when temporarily supporting an older caller during migration.

In compatibility mode, an async `/brain` repository outage returns HTTP `503` with `error: "ASYNC_ASK_JOBS_UNAVAILABLE"`. A wait failure after enqueue includes `jobId` and `poll`; a creation-stage failure cannot include job coordinates.


## Daemon command result reporting
If you run the optional Python daemon, it can report tool results back to the backend so the model can continue after tool calls.

- `POST /api/daemon/commands/result`

Body:
```json
{
  "instanceId": "daemon-instance-id",
  "commandId": "cmd_123",
  "result": { "any": "json payload" }
}
```

Notes:
- The endpoint requires the same `x-arcanos-daemon-token` as every other
  `/api/daemon/*` route.
- The backend stores results temporarily (in-memory by default).
- `src/routes/ask/daemonTools.ts` will poll for results up to `DAEMON_RESULT_WAIT_MS` and feed them back to OpenAI as `function_call_output`.
## Private ChatGPT Gaming resource

`POST /chatgpt/gaming/mcp` is a separate, disabled-by-default single-owner OAuth
resource. Its public discovery document is
`GET /.well-known/oauth-protected-resource/chatgpt/gaming/mcp`. It authenticates
before its 32 KiB uncompressed JSON parser and verifies the configured issuer,
resource audience and owner subject. Its only usable grants are
`arcanos:gaming:query` and the separately granted
`arcanos:gaming:sources:write`. Disabled and misconfigured resources respond
with 404 and 503 respectively. It shares JWT/JWKS verification mechanics with
Tutor but uses a distinct resource, scopes, app registration and owner gate.
It exposes no general dispatcher, jobs, database or operator tools.

| Tool | Fixed service reused | Effect and timeout |
| --- | --- | --- |
| `arcanos_gaming_query` | `ArcanosGaming.actions.query` with canonical public query validation | One-shot gameplay generation and retrieval, with no source storage |
| `arcanos_gaming_canary` | `executePublicGamingCanary` | Bundled public-pipeline fixture only; no provider/database; 5 s |
| `arcanos_gaming_hybrid_query` | `gamingHybridWorkflow.query` | Conversational generation or grounded workflow using stored evidence and temporary owned state |
| `arcanos_gaming_submit_candidates` | `gamingHybridWorkflow.candidates` | Up to three public candidates per submission, with temporary artifacts and currentness continuation |
| `arcanos_gaming_ingestion_status` | `getGamingSourceIngestionStatus` | Sanitized owned job status; 10 s |
| `arcanos_gaming_ingest_sources` | `createGamingSourceIngestion` | Durable worker ingestion of up to four explicit URLs; 20 s admission |
| `arcanos_gaming_refresh_sources` | `refreshGamingSources` | Durable refresh of up to four known source IDs; 20 s admission |
| `arcanos_gaming_ingest_candidates` | `gamingHybridWorkflow.ingest` | Durable ingestion of up to three approved candidate IDs; 38 s admission |

The three provider-capable MCP tools share the Gaming module deadline, capped
at 60 seconds and shortened by the remaining caller deadline. They also share
the public-provider admission policy. The parallel HTTP hybrid routes have a
38-second operation deadline. See [Gaming execution budgets](GAMING_GUIDE_ASSISTANCE.md#intake-completion-and-budgets).

The [canonical tool schemas](../packages/protocol/schemas/v1/tools/arcanos-gaming/contract.schema.json)
define the closed input and output contracts.
Query input is the existing Gaming query payload, canary input is `{}`, status
input is `{ingestionId}`, and hybrid inputs preserve `gaming-hybrid-v1` shapes
alongside the normal released `gaming-hybrid-v2` workflow. V2 uses the same dedicated
hybrid tools, requires `expectedRevision` on candidate submissions, and returns
backend selection, coverage and bounded recovery diagnostics. It adds no tool,
generic invocation path, scope or model selector. The
[released frontend instructions](gpt/arcanos-gaming-hybrid-v2.instructions.md)
select v2 for normal guide/build/meta traffic. Send
`semanticAssistance: { "version": "gaming-semantic-v2" }` for ordinary
conversation when advertised. Semantic v1 remains supported. Hybrid v2
without this opt-in retains the grounded default. The
authenticated `tools/list` response includes self-contained input and output
schemas and is served with `Cache-Control: no-store`. See the
[existing connection and catalog evidence](../integrations/arcanos-gaming/README.md#connection-and-catalog-verification)
for schema refresh and installed-client limits.
Direct ingestion/refresh inputs are their existing payloads plus required
`idempotencyKey`, `storagePolicy`, and literal `confirmStore: true`. Candidate
ingestion likewise requires affirmative confirmation. Outputs are
`{statusCode, result}`, preserving the existing service result and structured
state, `nextAction`, workflow, provenance, freshness and ingestion fields.
Errors with a service result retain it; transport/authorization exceptions use
fixed sanitized codes. Tool input cannot supply authorization, owner identity,
backend hosts or module selection. Gameplay `role` is player context, not caller
authority.
The canary projects `route: gaming_mcp_canary` and `checks.publicRoute: skipped`:
it validates the fixed dispatcher request and bundled fixture, not the legacy
HTTP Action route. Its message explicitly excludes live provider/storage proof.

Query, canary and status advertise `readOnlyHint: true`. Hybrid query/candidate
operations mutate temporary actor-bound workflow/artifact state, so they
conservatively advertise `readOnlyHint: false` while requiring only query scope.
They cannot enqueue source storage: their adapter supplies `canStore: false`
and `canAutoStore: false`. The three durable tools require both OAuth scopes,
`confirmStore: true`, and a non-transient storage policy before any service call.
All three advertise `destructiveHint: true` because existing sources can be
updated or reactivated. Existing URL admission, content/provenance validation,
source bounds and worker semantics remain authoritative.
`auto_store_approved` is supported only for eligible approved candidates when
configured standing permission is enabled; explicit consent and write scope
remain mandatory. Direct ingest/refresh reject that policy. Annotations guide
host confirmation; server checks enforce authority and consent independently.
See [OpenAI tool annotations](https://developers.openai.com/plugins/build/mcp-server#tool-annotations-and-elicitation).

The actor key hashes verified issuer and subject in a Gaming-only OAuth
namespace and survives token renewal. It never derives from or impersonates
the old Action bearer. Existing job idempotency/status and hybrid workflow /
candidate ownership use that key. Old bearer-owned ingestion IDs remain
inaccessible. The existing Gaming source corpus is global within this private
deployment; the exact owner gate grants that owner access to the corpus.
No storage schema or arbitrary-user tenancy model was added.

Do not automatically retry generation. Preserve the same idempotency key and
unchanged inputs for explicitly retried hybrid/storage operations; conflicting
inputs fail. A timed-out durable admission may have enqueued work: never retry
with a new key, and poll owned status when an ID is known. Durable job replay
is persisted; hybrid replay, budgets and candidates are process-local with a
maximum ten-minute lifetime and fail closed across expiry/restart/replica misses.
V1 allows one gameplay discovery round. V2 allows an initial round and one
backend-granted recovery round, up to three URLs per round and six distinct
gameplay URLs in all. Both versions retain one separate official-currentness
round. Poll owned ingestion status at most three times per interaction.
Sealed preview does not verify OAuth, installed
ChatGPT behavior, production storage, workers or real providers.

After the maintained native preview verifier passes against the trusted exact
PR-head web/worker deployment, run the supplemental Gaming verifier from its
clean exact-head checkout with the same confirmed hosts:

```text
node scripts/gaming-mcp-preview-e2e.mjs --pr-number <N> --commit-sha <SHA> --web-base-url <confirmed-web-https-url> --worker-base-url <confirmed-worker-https-url>
```

The default is a no-network plan. Within the authorized preview lifecycle, add
`--execute --allow-network` for 21 bounded requests covering MCP initialization,
the exact eight-tool catalog/schemas/annotations, fixed query and hybrid state,
candidate bounds, denied writes/authority, body limits, worker denial and
success-only Gaming/shared-package proof markers. These synthetic assertions
supplement the maintained verifier; they do not establish live OAuth or storage.

## Scoped ChatGPT Tutor resource

`POST /chatgpt/mcp` is an optional, default-disabled OAuth resource exposing
only `arcanos_tutor({ prompt })`. Discovery is
`GET /.well-known/oauth-protected-resource/chatgpt/mcp`. Authentication precedes
the 16 KiB uncompressed JSON parser. The prompt limit is 8,000 characters;
the answer limit is 32,000 characters. UTF-8 encoded JSON must also fit the
transport byte limit. Every execution requires a verified `arcanos:tutor`
credential, even if discovery is bypassed. Other MCP methods/tools confer no
operator access. Disabled returns 404; enabled with incomplete configuration
returns 503 on this resource only. Unsupported methods return 405 after auth.

The pilot synchronously reuses Tutor with a 60-second aggregate timeout and
disconnect cancellation. The closed [input schema](../packages/protocol/schemas/v1/tools/arcanos-tutor.input.schema.json)
accepts only a nonblank `prompt`. The [output schema](../packages/protocol/schemas/v1/tools/arcanos-tutor.output.schema.json)
returns `answer` and `metadata` in `structuredContent` and a matching JSON text
block. Metadata includes `module: ARCANOS:TUTOR`, `execution: synchronous`,
`memory: unavailable` and `generation` (`model`, `mock` or `shortcut`). Tutor
does not expose conversation, memory, job or execution identifiers. A failed
provider execution does not turn into mock success. Errors use fixed sanitized
codes, including `TUTOR_INPUT_INVALID`, `TUTOR_REQUEST_UNSUPPORTED`,
`TUTOR_TOOL_UNAVAILABLE`, `TUTOR_PERMISSION_DENIED`, `TUTOR_UNAVAILABLE`,
`TUTOR_TIMEOUT` and `TUTOR_CANCELLED`. Repeat backend execution only on an
explicit learner request. See the [Tutor package guide](../integrations/arcanos-tutor/README.md)
and [authentication contract](chatgpt-migration/AUTHENTICATION.md).

## Isolated live validation endpoints

The dedicated [live validation launcher](LIVE_VALIDATION.md) exposes `/ready`,
`/runs`, `/acceptance`, `/usage` and `/stop` on the validation service's ordinary
Railway HTTPS origin. It is separate from the production and sealed-preview
launchers. Authenticated test execution uses the validation-only bearer configured
as `ARCANOS_LIVE_VALIDATION_TEST_TOKEN`; it grants no OAuth or storage permission.
Authenticated readiness reports the exact source SHA, startup-verified build
manifest and its hash; the controller compares its tree/compiled digests with
the independent offline attestation. Run admission
binds the requested SHA and deployment before paid work. Acceptance executes
reviewed Gaming profiles through the real transient v2 acquisition, Trinity and
mandatory CLEAR answer audit paths, returning sanitized evidence. A completed
generation followed by an audit timeout remains a failed acceptance result.
