# Memory Backend Usage Guide

## Purpose
This guide covers the deployment-wide memory plane, including saves, retrieval,
and semantic search. Private Core uses OAuth principal-bound sessions. The owner
approves each explicit note, in ChatGPT's existing flow or, for other Core
frontends, on the ARCANOS approval page with a passkey. Its history comes from retained, encrypted Core job records.
Use the [Core MCP tools](ARCANOS_MCP_SERVER.md#private-core-resource)
for that memory and continuation contract, the
[cross-frontend policy](CORE_FRONTENDS.md#sessions-and-memory) for using it from
ChatGPT and Claude, and the
[Core migration record](chatgpt-migration/core/README.md) for acceptance scope.

It covers:
- data flow and storage model
- how to command the AI to save and recall memory
- `sessionId` strategy
- exact retrieval vs semantic (RAG) retrieval
- API contracts for memory endpoints, including `GET /api/memory/search`

## Architecture Summary
Arcanos uses two complementary memory layers:

1. Exact memory storage (database table: `memory`)
- key-value persistence
- deterministic retrieval by key
- SQL text lookup inside keys and serialized values

2. Semantic memory retrieval (RAG, table: `rag_docs`)
- vector embeddings for natural-language similarity matching
- used by merged search and natural-language lookup, and as explicit fallback for selected exact/latest flows
- supports session-aware filtering

## Implementation and Validation
Use this source-of-truth map when changing the memory subsystem:
- route mounting and middleware order: `src/routes/api/index.ts`
- memory-plane credential policy and HTTP enforcement: `src/shared/security/memoryAccessCredential.ts` and `src/transport/http/middleware/memoryPlaneAuth.ts`
- memory HTTP contract: `src/routes/api-memory.ts`
- structured conversation contract: `src/routes/api-save-conversation.ts`
- natural-language parsing, session scoping, and pointer behavior: `src/services/naturalLanguageMemory.ts`
- GPT dispatcher interception: `src/routes/_core/gptDispatch.ts`
- shared GPT memory-interception classification: `src/services/memoryDispatchInterception.ts`
- dispatcher conversation persistence: `src/services/moduleConversationPersistence.ts`
- legacy `/brain` compatibility-handler shortcut when `ASK_ROUTE_MODE=compat`: `src/services/naturalLanguageMemoryRouteShortcut.ts` and `src/routes/ask/index.ts`
- durable exact memory: `src/core/db/repositories/memoryRepository.ts` and `src/core/db/schema.ts`
- semantic ingestion and retrieval: `src/services/webRag.ts` and `src/core/db/repositories/ragRepository.ts`

Preserve these invariants:
- exact database hits remain authoritative when exact and semantic results share a key
- session-scoped natural-language commands without explicit session scope fail closed as `stateless`
- `/api/memory/search` intentionally performs a global merged search when `sessionId` is omitted
- structured conversation saves retain schema validation and immediate read-after-write verification
- production memory API mounts and exact GPT memory interception fail closed without the dedicated memory-plane credential

Focused mocked tests cover the production authentication composition, HTTP
routes, exact GPT interception and dispatcher authorization, natural-language
service, memory repository, and conversation-persistence service.

For memory code changes, use mocked focused tests instead of live persistence:
```powershell
npm run type-check
npm run lint
node scripts/run-jest.mjs --testPathPatterns=api-memory --testPathPatterns=api-save-conversation --testPathPatterns=memory-plane-http-auth --testPathPatterns=memory-dispatch-interception --testPathPatterns=gpt-dispatch.mcp --testPathPatterns=gpt-async-idempotency.route --testPathPatterns=naturalLanguageMemory --testPathPatterns=memoryRepository --testPathPatterns=moduleConversationPersistence --testPathPatterns=ask-memory-shortcut --coverage=false --runInBand
```

Do not call live save, delete, bulk, natural-language save, or save-conversation endpoints, or exercise GPT-dispatcher memory commands (including recall), unless persistent writes against the exact target and session are explicitly authorized. With explicit session scope, dispatcher interception attempts best-effort conversation/history persistence after reads; interception without explicit session scope skips that write. Endpoint, response-envelope, session-scope, or exact-versus-semantic changes must update this guide and `docs/API.md`; storage-schema changes must also update `docs/DATABASE_MIGRATIONS.md`.

## Memory Access Boundary

Production `/api/memory/*`, `/api/save-conversation*`, and `/api/sessions*`
mounts require the exact `ARCANOS_MEMORY_ACCESS_TOKEN` in
`x-arcanos-memory-token`. The same credential is required when
`POST /gpt/:gptId` would enter the exact natural-language memory interception
branch. The token is custom-header-only:
Bearer authorization, cookies, query parameters, and request-body fields never
grant memory authority. An unrelated Authorization header may coexist with a
valid memory header.

The configured and presented values are case-sensitive, must contain 32–4096
characters with no whitespace, and must not reuse another purpose-bound
application credential. Configuration is read on every request. Invalid or
missing server configuration returns `503 MEMORY_AUTH_UNAVAILABLE`; missing,
malformed, duplicate, or incorrect request credentials return
`401 MEMORY_AUTH_REQUIRED`. Authenticated memory-plane responses and denials
use `Cache-Control: no-store`; denials do not emit a Bearer challenge.

The three HTTP prefixes authenticate before broad body parsing, consistency,
confirmation, and database/service access. Exact GPT interception authenticates
after parsing but before fast-path execution, queue creation, or memory access.
This token grants deployment-wide memory access only. It does not establish a
tenant principal, prove ownership of `sessionId`, or prevent a token holder from
using intentionally global listing/search behavior.

The legacy `/brain` compatibility memory shortcut is a separate,
confirmation-gated path and is not promoted to this credential contract.
Memory-capable MCP tools remain governed by the MCP boundary. Do not describe
either path as covered by the memory-plane token without a separate integration
change and test.

## Core Persistence Flow
When memory is saved through natural language (`POST /api/memory/nl` or dispatcher memory intercept):

1. Text is normalized. Saves without an explicit key use `nl-memory:{sessionId}:...`; explicit-key syntax preserves the caller's key.
2. Session pointers are updated:
- `nl-latest:{sessionId}` points to newest key
- `nl-session-index:{sessionId}` stores recent key list
3. The same content is best-effort ingested into RAG with metadata:
- `sourceType=memory`
- `memoryKey`
- `sessionId`

Result: exact lookup stays fast and deterministic; semantic lookup remains available for natural-language recall. An identical retry may reuse the latest exact row and skip duplicate RAG ingestion.

## Conditional GPT-Dispatcher Interception
For a registered `/gpt/:gptId` request, memory handling runs before module action execution only when all of these conditions hold:

- direct-module routing is not forced
- the prompt is a string with a recognized memory intent
- the prompt has a memory cue or the module has no routable action
- the requested action is absent or `query`
- the request presents a valid `x-arcanos-memory-token`

The branch is not tied to Backstage Booker, but it is not universal.
Forced-direct routes and requests that bypass intent routing do not use it.
Mandatory authentication is evaluated after the exact predicate matches, so ordinary
GPT writing requests do not require the memory credential. Authenticated
interceptions execute directly and bypass fast-path and job-backed execution,
including when async, fast, or idempotency hints are present. The legacy
`/brain` compatibility handler runs a separate shortcut only when
`ASK_ROUTE_MODE=compat`; `/api/arcanos/ask` does not use that shortcut.

When the branch runs:
- session-scoped saves, lists, inspections, latest recall, and ordinary lookup require an explicit `sessionId` or inline session/storage label
- session-scoped commands without explicit session scope fail closed as `stateless`
- natural-language direct-key selectors use general exact-memory resolution, while record and tag selectors search only `nl-memory:%` rows; use `/api/save-conversation/:recordId` or `/api/memory/load` for structured-conversation records
- memory commands can succeed even when module actions are ambiguous
- after the result, the dispatcher attempts best-effort conversation persistence; explicit session scope can write conversation/history even for recall, while interception without explicit session scope is skipped by the persistence service

This interception contract is distinct from a normal Research `run` dispatch.
Research owns deterministic `research/<topic-component>/...` result persistence
inside its aggregate deadline and does not additionally write generic module
conversation transcripts or history, even when `sessionId` is present.

## Session Context Hydration

`routeGptRequest(...)` reads prior session turns before a supported prompt-driven
module action when the request has both an explicit structured `sessionId`
(top-level first, then payload) and server-owned `memoryPlaneAuthorized === true`.
The HTTP router derives that authority only from the existing
`x-arcanos-memory-token` verifier. Body flags, inline session labels, session
existence, and other credentials do not grant hydration authority. Requests
without a session or valid memory authorization keep their existing behavior.

Supported actions are `query` for CORE, AUDIT, GUIDE, WRITE, TUTOR, and GAMING,
plus SIM `run`; aliases are resolved before this check. Operational TRACKER
queries, BUILD jobs, HRC evaluation, typed Research execution, and Backstage
actions are excluded. Protected writes do not receive this context.

Authorized HTTP context requests stay in the synchronous module dispatcher,
including with fast/async/idempotency hints or `query_and_wait`. Their response
uses `Cache-Control: no-store` and route reason `session_context_hydration`.
Neither credentials nor an authorization flag are serialized into queued jobs.
This is the existing deployment-wide memory permission, not session ownership
or tenant isolation.

For this supported continuity path, a client sends the same explicit session
identifier on each request to `POST /gpt/:gptId`, with its authorized
`x-arcanos-memory-token` supplied through the client's credential configuration.
For example, the request body can be:

```json
{
  "action": "query",
  "sessionId": "synthetic-example-thread",
  "payload": { "prompt": "Continue the earlier discussion." }
}
```

The dispatcher forwards an outer `sessionId` into an object payload when the
payload does not already contain that field. Clients should supply one canonical
identifier, or identical outer and payload identifiers. Conflicting identifiers
are not a supported continuity recipe: hydration and transcript persistence
select the outer identifier, while a module's local memory lookup can retain the
payload identifier. Session IDs, prompt text, network addresses, GPT IDs, and
transport session headers do not establish user or plugin ownership.

The Gateway `POST /gpt-access/jobs/create` contract is different. Its strict
request schema has no conversation `sessionId`; `input.sessionId`, if present,
remains opaque task data. Its worker receives no memory hydration authority.
Neither job result polling nor reusing an idempotency key establishes a
conversation. Supporting authorized conversation history there requires a
separately reviewed ownership and queued-authorization contract; clients must
not embed credentials or authorization flags in task data.

The legacy local-memory messages `Context retrieval skipped: no explicit session
scope` and `Memory entries: 0` describe the local pattern index, not the
`conversations_core` hydration result. Check the correlated
`gpt.dispatch.session_context` diagnostic and dispatch route reason when
investigating authorized history. A sessionless request also intentionally skips
module conversation persistence. These messages alone do not establish that a
client supplied a valid conversation scope or that the backend lost one.

Hydration reads only the exact `conversations_core` channel. It does not search
module histories, resolve natural-language aliases, invoke RAG, or hydrate
`system_meta` as instructions. Recent non-empty text turns are returned in
chronological order, preserving valid `user`, `assistant`, and `system` labels;
malformed roles default to `user`, tool/function turns and malformed/empty
entries are dropped. Stored role labels remain historical data, never model
system-message authority.

The default bounds are **12 turns and 8,000 rendered characters**, configurable
with `SESSION_CONTEXT_MAX_TURNS` and `SESSION_CONTEXT_MAX_CHARS`. Invalid values
fall back to defaults; supported ranges are 1–100 turns and 1–64,000 characters.
The character budget includes delimiters, role labels, and JSON escaping; older
turns are omitted and a partial turn retains its most recent text when needed.
An insufficient budget yields no prior context. The current prompt is separate
and is not charged to this history limit.

A request-local runtime scope adds an `__arcanosSessionContext` block as
user-level historical data at model-facing boundaries. Module payloads, current
prompt routing, Gaming player-context/retrieval input, and persistence inputs
remain unchanged. A caller-supplied field with that name is not read as trusted
context. Module persistence continues saving only the current interaction's
request/response previews, preventing injected history from becoming the next
saved user turn.

Failed reads, a one-second read deadline, empty sessions, and unusable history
continue without prior context. Structured internal diagnostics contain route,
module, action, request/session correlation (subject to existing redaction),
fixed reason codes, turn counts, and truncation state; they contain no transcript
or caught error/stack text and are not added to answer text. The repository can
fall back to its exact-session cache and can return an empty array after a
storage failure, so `no_session_context` does not prove durable storage health.

Natural-language memory interception remains earlier in dispatch: authorized
recall with explicit scope may persist the current interaction; sessionless
recall remains write-free. Replay reconstruction from `conversations_core` and
`system_meta`, including its public response shape, is unchanged.

### Local session continuity fixture

Run the HTTP continuity fixture with the pinned Node/npm toolchain and installed
dependencies:

```bash
npm run build:packages
node scripts/run-jest.mjs --runTestsByPath tests/gpt-session-context.e2e.test.ts --coverage=false --runInBand
```

The fixture sends successive requests through the real GPT router, memory-token
verification, dispatcher, CORE module, Trinity pipeline, provider request mapper,
and session conversation persistence/repository. It uses an isolated Express
mount, an in-memory storage adapter, and a deterministic provider transport. The
provider fixture derives its reply from the actual model input, so successful
recall requires the earlier interaction to reach that boundary. It does not
inject a prebuilt session-context scope or replace dispatch with a mock.

This proves application-path continuity with synthetic I/O. It does not establish
PostgreSQL durability, live model response quality, the full production app's
startup/middleware composition, or hosted deployment behavior. The normal root
Jest run discovers this fixture; no live endpoint or credential is needed.

The queue boundary fixture uses the actual Gateway validator/producer, serialized
queue parser, passive worker handler, dispatcher, CORE/Trinity, and conversation
repository with synthetic database and provider transports:

```bash
node scripts/run-jest.mjs --runTestsByPath tests/gpt-session-queue-contract.integration.test.ts --coverage=false --runInBand
```

It checks that legacy explicit body scope survives the queue round trip without
granting history hydration, and that Gateway task data does not become scope.
Retry checks cover the producer's idempotency hashes and actor namespace; they
do not establish PostgreSQL atomic deduplication or exactly-once transcript
writes. The current transcript append path has no interaction deduplication or
same-session atomicity guarantee. Distinct-session fixtures and deployment-wide
token verification do not prove principal/plugin-owned conversation isolation.

The sealed Railway preview separately executes the production-shared history
renderer, action eligibility policy, and request-local context scope over fixed
synthetic turns during web readiness. Its `x-arcanos-session-context-proof:
session-context/v1` marker is emitted only after those assertions pass. The
supplemental exact-head verifier requires that marker at initial and final
readiness; failure or draining returns 503 with no success proof markers.
This adds hosted component evidence for normalization, escaped delimiters,
bounds, excluded actions, nested empty scopes, and concurrent isolation. It
does not import the storage-loading service or normal GPT route. See the
[Railway preview lifecycle](RAILWAY_DEPLOYMENT.md) for exact-commit verification
and cleanup.

The fixed `GET /memory/session-context-contract` preview route additionally
executes the production payload builder and prompt extractor. Its synthetic
vectors check outer/nested/conflicting session scope, absent and invalid scope,
alias and Gateway task-data non-inference, unchanged caller payloads and current
prompts, and untrusted system/developer history. Complete success returns a
4 KiB-bounded report with the exact PR/commit identity and
`x-arcanos-preview-session-scope-version: session-scope-contract/v1`. Readiness
also requires these assertions and emits that marker without changing its body.
The supplemental verifier compares the whole report and denies the route on the
worker, with a query, or with POST. Startup, draining and assertion failures
withhold the success report and marker; all caller body/credential carriers are
denied before fixture execution. Its `runtimeBoundaries` explicitly exclude
authentication, persistence, Gateway production, active workers and providers.
The [fixture regression tests](../tests/session-context-preview-fixture.test.ts)
and [served boundary tests](../tests/session-context-preview-application.test.ts)
verify that broken payload, scope, escaping or isolation seams fail closed.

### Backstage Booker convenience keys

Backstage Booker mirrors selected successful action results to bounded,
best-effort exact-memory convenience keys scoped by the action's universe:

- `backstage-universe:{universeId}:roster:latest`
- `backstage-universe:{universeId}:storybeats:latest`
- `backstage-universe:{universeId}:storyline:latest`
- `backstage-universe:{universeId}:storyline:by-key:<sha256>`

An omitted universe uses `legacy`; an explicitly invalid universe ID causes
the convenience mirror to be skipped instead of contaminating `legacy`.
The by-key suffix is the lowercase SHA-256 hexadecimal digest of the trimmed
storyline key. Hashing prevents a storyline named `latest` from colliding with
the latest-storyline alias and keeps the complete exact-memory key below its
255-character limit even when both public identifiers use their maximum size.
The original storyline key remains inside the stored value.

These keys no longer receive unscoped global dual-writes. For structured
mutation results, the Backstage Booker service is the authoritative convenience
writer because it has the persistence receipt and database revision. Generic
module-conversation persistence detects that receipt and skips a duplicate
write that could erase concurrency metadata. A `durable` mirror records the
committed database view; a `non_durable` mirror records the accepted
universe-scoped process-memory fallback. A commit-`unknown` response writes no
fallback, audit, or convenience state. These entries are recall aids, not proof
that PostgreSQL committed: clients must use `persistence.status`, and
`saveStoryline.saved` is `null` for the unknown case. They also do not establish
tenant authorization or define the future canon and storyline domain model.

Phase 2A canon mutations are deliberately outside this convenience-key model.
`upsertStoryline` and `appendCanonBeat` write only the PostgreSQL canon ledger
and immutable mutation-revision evidence. They never publish process-memory,
exact-memory, audit, or module-specific convenience mirrors, including when a
commit acknowledgement is lost. Generic module conversation summaries may
record that an interaction occurred, but they are not a canon projection and
must never be used to reconstruct storyline state. Reconcile an indeterminate
canon mutation only with its explicit universe and mutation ID against the
authoritative database path.

## Command Baseline for Users
Use these command patterns when talking to the AI.
Except for exact key, record, or tag selectors, these examples assume the caller supplies `sessionId` in the request or includes an inline session/storage label.

### Save Commands
High-confidence save verbs:
- `remember ...`
- `save ...`
- `store ...`

Examples:
- `remember this summary of Monday Night Raw: ...`
- `save this roster change for backstage booker`
- `store this under key raw-recap-2026-03-06`

Optional explicit key syntax at end:
- `... under key my-custom-key`
- `... with key my-custom-key`
- `... key my-custom-key`

### Retrieve Latest
Use "latest" or "last" with memory terms:
- `show latest memory`
- `load last saved summary`

### Retrieve by Key
Use direct key retrieval phrasing:
- `load memory key my-custom-key`
- `retrieve memory for key my-custom-key`

### Lookup / Search by Meaning
Use lookup verbs with query text:
- `lookup cody wins at summerslam`
- `find monday raw summary about jey uso`
- `search my saved notes about roster changes`

### List Session Memories
- `list memories`
- `show saved memories`

## Session Strategy (`sessionId`)
`sessionId` scopes session-aware storage and retrieval. It is not a strict isolation or authorization boundary.

Recommended:
- single user + single thread: use a stable session ID per thread
- multi-user system: always provide per-user or per-conversation `sessionId`

If omitted:
- session-scoped natural-language commands without explicit session scope fail closed with `sessionId: "stateless"`
- exact key, record, or tag selectors can still perform deterministic direct lookup
- `GET /api/memory/search` intentionally searches globally when no `sessionId` filter is supplied

## Retrieval Behavior by Flow

| Flow | Exact and semantic behavior |
| --- | --- |
| Natural-language direct-key selector | Exact lookup through the general memory identifier resolver. |
| Natural-language record or tag selector | Exact-only within `nl-memory:%` rows. |
| `GET /api/memory/load` | Exact identifier lookup; semantic fallback requires `fallback=true`, `mode=search`, and an explicit or identifier-derived session scope. |
| Natural-language latest retrieval | Exact latest-pointer lookup; semantic fallback is used only when explicitly requested. |
| Ordinary natural-language lookup/search | Searches session-prefixed exact rows and session-filtered RAG results, then supplements them with a query-wide durable conversation-session search that is not filtered by `sessionId`. |
| `GET /api/memory/search` | Always merges exact and semantic results; omitting `sessionId` makes the search global. |

## Endpoint Reference

All endpoints in this section require `x-arcanos-memory-token` at their
production mounts. Confirmation requirements listed for individual mutation
routes remain additional checks.

### `POST /api/save-conversation`
Structured persistence endpoint for deterministic log/conversation saves.

Use this instead of prompt/GPT routes when the caller needs a machine-verifiable persistence receipt.

Request body:
```json
{
  "title": "Backend diagnostics",
  "tags": ["session_diagnostic_2026-03-08", "backend"],
  "contentMode": "transcript",
  "content": [
    { "role": "user", "content": "save this conversation" },
    { "role": "assistant", "content": "confirmed" }
  ],
  "sessionId": "raw_20260308_van",
  "metadata": {
    "source": "manual-test"
  }
}
```

Success response:
```json
{
  "success": true,
  "record_id": 18342,
  "storage_type": "conversation",
  "title": "Backend diagnostics",
  "tags": ["session_diagnostic_2026-03-08", "backend"],
  "content_mode": "transcript",
  "length_stored": 123,
  "bytes_stored": 123,
  "created_at": "2026-03-09T12:00:00.000Z",
  "error": null
}
```

Behavior:
- requires structured JSON input
- writes once, then immediately re-reads by returned `record_id`
- fails closed if the read-after-write verification does not match

### `GET /api/save-conversation/:recordId`
Fetches the exact stored conversation payload by returned record id.

Use this to verify:
- the row exists
- the stored `content_mode`
- the exact `content` that was persisted

### `POST /api/memory/nl`
Natural-language command endpoint.

Request body:
```json
{
  "input": "remember this summary ...",
  "sessionId": "booker-thread-1",
  "limit": 10
}
```

Recognized-command responses include the following fields when applicable:
- `intent`, `operation`, `sessionId`
- `key`, `value`, `entries` when applicable
- `rag` diagnostics (active/mode/reason/matches/diagnostics)

### `GET /api/memory/load`
Exact identifier load. A miss returns `404` unless semantic fallback is explicitly requested.

Query params:
- one of `key`, `record_id`, or `id` (required)
- `fallback=true` and `mode=search` (both required to enable semantic fallback)
- `sessionId` (optional when the identifier itself carries a session scope)
- `limit` (optional, used only by fallback)

Fallback is skipped when neither an explicit nor identifier-derived session scope is available.

### `GET /api/memory/list`
Lists recent memory entries, optionally filtered by `prefix`.

### `GET /api/memory/table`
HTML table view for memory rows.

### `GET /api/memory/view`
JSON view of memory rows.

### `GET /api/memory/search`
Unified merged search endpoint (exact + semantic in one normalized schema).

Query params:
- `q` (required)
- `sessionId` (optional)
- `limit` (optional, default 15, max 50)

Response shape:
```json
{
  "status": "success",
  "message": "Memory search completed",
  "data": {
    "schema": {
      "key": "string",
      "value": "unknown",
      "metadata": "object|null",
      "created_at": "ISO-8601 string",
      "updated_at": "ISO-8601 string",
      "match_type": "\"exact\"|\"semantic\"",
      "score": "number|null",
      "source": "string"
    },
    "query": "raw summary",
    "sessionId": "booker-thread-1",
    "limit": 5,
    "counts": {
      "exact": 2,
      "semantic": 3,
      "merged": 4
    },
    "diagnostics": {
      "rag": {
        "enabled": true,
        "reason": "ok",
        "candidateCount": 12,
        "returnedCount": 3,
        "sessionFilterApplied": true,
        "sessionFallbackApplied": false,
        "sourceTypeFilterApplied": true,
        "minScore": 0.1,
        "limit": 5
      }
    },
    "hits": [
      {
        "key": "nl-memory:booker-thread-1:raw-summary-1",
        "value": { "text": "..." },
        "metadata": {},
        "created_at": "2026-03-06T07:00:00.000Z",
        "updated_at": "2026-03-06T07:00:00.000Z",
        "match_type": "exact",
        "score": null,
        "source": "database"
      },
      {
        "key": "rag:abc123#0",
        "value": { "text": "...", "source": "session:booker-thread-1" },
        "metadata": { "ragScore": 0.74 },
        "created_at": "2026-03-06T07:02:00.000Z",
        "updated_at": "2026-03-06T07:02:00.000Z",
        "match_type": "semantic",
        "score": 0.74,
        "source": "session:booker-thread-1"
      }
    ]
  }
}
```

## User Prompting Recommendations
For reliable memory behavior in clients:

1. Always provide `sessionId` for user-specific memory.
2. Use save verbs explicitly (`remember/save/store`) at start of command.
3. For exact recall, prefer key-based commands.
4. For fuzzy recall, prefer lookup/search commands.
5. Use `/api/memory/search` for UI search pages because it already merges exact + semantic.

## Security and Data Hygiene Notes
1. Production memory/session API mounts and exact GPT-dispatch memory interception require the deployment-wide memory-plane token, but this does not establish tenant authorization.
2. `sessionId` is a caller-controlled retrieval namespace/filter, not identity, authentication, authorization, or tenant isolation.
3. Token holders can address any caller-selectable session or globally visible record supported by the endpoint; true tenant isolation requires principal binding and an ownership field in the persistence schema.
4. `POST /api/memory/save`, `DELETE /api/memory/delete`, and `POST /api/memory/bulk` use `confirmGate`; mutating `POST /api/memory/nl` and `POST /api/save-conversation` do not.
5. `confirmGate` is an action-confirmation/risk gate, not authentication, tenant authorization, or proof of key ownership.
6. The global unsafe-execution gate is a runtime-safety check, not tenant authentication or routine human approval.
7. `/api/memory/search` is global when `sessionId` is omitted.
8. Explicit session scope filters natural-language exact rows and RAG results, but ordinary lookup also supplements from durable conversation sessions without that filter; session scope does not guarantee bounded or tenant-isolated results across every source.
9. The custom-header-only `/api/memory/table` view is intended for authenticated API/operator clients; ordinary browser navigation cannot attach the credential.
10. Avoid placing secrets in plain memory text unless your environment policy permits it.
11. Any token holder can list, read, create, and replay durable `/api/sessions*` records; per-session ownership and read/write scope separation remain future authorization work.
## ChatGPT Tutor pilot

The OAuth Tutor pilot has no conversation ownership binding and cannot hydrate,
read or write backend memory. Its strict schema rejects `sessionId`; a supplied
MCP session header is not an ARCANOS conversation ID. Execution explicitly
clears inherited authorized session context and skips Trinity memory access and
optional persistence. Existing authenticated GPT hydration remains unchanged.
Full memory migration requires a separately reviewed issuer/subject-to-session
authorization model; ChatGPT memory is not authoritative ARCANOS storage.
