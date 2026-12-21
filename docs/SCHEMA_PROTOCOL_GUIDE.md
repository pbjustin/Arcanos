# Schema and Protocol Guide

The private Core MCP contract lives in
[`tools/arcanos-core/contract.schema.json`](../packages/protocol/schemas/v1/tools/arcanos-core/contract.schema.json)
and registers its named tool schemas in the protocol catalog. It publishes
closed tool inputs for one fixed Core resource. The backend separately verifies
OAuth scopes, job and session ownership, and confirmation. Existing GPT Access,
daemon commands and Python contracts continue to use their established schemas.
Frontends other than ChatGPT use the approval-save variant of `writeCoreMemory`:
its input has no `confirmationToken`, and its result can be `ApprovalRequired`,
which carries the owner's approval link. The catalog holds ChatGPT's variant, so
the approval-save one is exported separately, as `chatGptCoreApprovalSaveSchemas`.

Private Core results are read through the scoped `getCoreJobResult`
tool with the owning principal.

`inspectCoreDiagnostics` includes a closed `learning` area for provider-free,
aggregate observations. Its result schema distinguishes available counts from
unavailable evidence and limits learning details to enumerated states and counts.
See [Core resource behavior](API.md#private-chatgpt-core-resource).

The private Gaming MCP schemas are in
[`packages/protocol/schemas/v1/tools/arcanos-gaming/contract.schema.json`](../packages/protocol/schemas/v1/tools/arcanos-gaming/contract.schema.json),
registered as eight named tools in the protocol catalog. Existing Gaming
service shapes share the maintained Gaming Action contract; MCP writes add required
storage policy, explicit `confirmStore: true`, and idempotency. The Gaming
protocol leaf exports self-contained, reachable-definition-only JSON schemas.
This surface is not a daemon command, generic operator tool or new Python API.
Its bundle stays in a dedicated subdirectory; the daemon's flat tool discovery
continues to load only the existing input/output schema pairs.
See [Gaming resource behavior](API.md#private-chatgpt-gaming-resource).

The sealed Gaming MCP preview pins the exact eight-tool catalog at 91,960 JSON
bytes and its SHA-256, including v2 revision, recovery and
semantic-assistance fields. Tool names, query/write OAuth scopes and consent
checks retain their existing authority.
The only preview response with a 90 KiB ceiling is the current Gaming
`tools/list` catalog, including its JSON-RPC envelope. The four self-contained
output schemas repeat the expanded Unicode answer rule. Other Gaming MCP
responses and the historical frozen catalog retain their 64 KiB ceiling.
The verifier honors smaller explicit limits and the 128 KiB MCP aggregate.
Catalog description, schema or scope drift fails verification. This local
budget says nothing about hosted import limits or an OAuth grant.
The compiled protocol package supplies discovery and server validation from the
same schema. Published input patterns support whole-string matching without
changing accepted values. Shared conditionals enforce paired workflow revisions
and citation-free model answers in both draft-07 and MCP's default 2020-12 dialect.

The Gaming hybrid Action contract is an additive module HTTP contract in
[`contracts/arcanos_gaming.openapi.v1.json`](../contracts/arcanos_gaming.openapi.v1.json),
with runtime request schemas/types in
[`src/shared/gaming/gamingHybridContract.ts`](../src/shared/gaming/gamingHybridContract.ts).
Normal guide/build/meta traffic explicitly selects the released
`contractVersion: gaming-hybrid-v2`. Explicit `gaming-hybrid-v1` remains supported
for legacy compatibility; the selected version is bound at workflow creation. V1 keeps
its one-round behavior. V2 candidate continuations require `expectedRevision`
matching the backend response `revision` and permit one bounded gameplay
recovery round. Version changes, stale revisions and closed-workflow continuations
cannot grant additional authority. Closed schemas reject client-supplied evidence
selection, coverage, freshness, storage approval or budget overrides. Backend
response selection/coverage fields and discovery allowances are declared in
both maintained contracts. Structured MCP `result` values must validate against
their declared output schemas; tool annotations do not replace server checks.
See [Gaming discovery recovery](GAMING_DISCOVERY_RECOVERY.md). Legacy
Gaming gameplay/source contracts and canary schema identity remain unchanged.
V2 query clarification continuations pair optional `workflowId` and
`expectedRevision`, preserve the original request, and add only the requested
missing context under a new operation key. Both fields are rejected for v1.
Clarification retains the original workflow, accepted artifacts and budgets;
actor ownership, revision, expiry, immutable scope and idempotency remain checked.
Hybrid v2 accepts a closed, optional `semanticAssistance` object with
`version` set to `gaming-semantic-v1` or `gaming-semantic-v2`. Both allow
an optional `interpretation` of up to 400 Unicode code points. Semantic v2
adds an optional `topic` and optional `evidenceRequirements` array of one to six
gameplay goals. The topic and each goal are limited to 120 code points.
These fields supply advisory ranking terms and tentative context for grounded
Trinity reasoning. Neither missing goals nor claims in the hints can change
the evidence the backend requires. The private final-stage selection schema
is not an MCP input or output. A client cannot nominate verified claims.

These three text fields share the `GamingSemanticText` rule. It requires
a non-space character and excludes Unicode control, format, line-separator
and paragraph-separator characters. A conditional narrows the topic and goal
lengths for semantic v2 and rejects both fields in semantic v1. This keeps
the expanded pattern in the catalog once and avoids relying on siblings
of a reference in draft-07. For MCP inputs, the protocol package expands
the Unicode properties in the text and source URL patterns into equivalent
character ranges for Unicode ECMAScript, Rust and Python. Use the ECMAScript
`u` or `v` flag to interpret supplementary characters as code points. The object
also carries an optional evidence requirement and one optional HTTP(S) source
URL up to 2,048 characters when the player supplied the link in conversation. The backend
independently validates the required source. Omission of the assistance object
preserves the grounded default.

The canonical protocol and OpenAPI definitions retain their Unicode properties.
The MCP projection also expands the answer rule into Unicode 17 ranges. A response
must contain a letter, number or symbol. Punctuation or combining marks alone
fail. Explicit whitespace ranges preserve ECMAScript handling of BOM and NEL
in nonblank strings. A separate exclusion prevents Python's end anchor from
admitting a trailing LF in identifiers, versions or semantic fields.
The [contract tests](../tests/chatgpt-gaming-contract.test.ts) compare projected
classes against the pinned Node Unicode tables across every code point.
Recheck these tables, catalog length, digest and sealed preview pins together
when changing the Node baseline. Hosted acceptance requires a successful
refresh of the existing private app and inspection of its imported tools.

Semantic assistance cannot weaken grounding or authorize acquisition and storage. V2 model
answers carry an explicit `answer.grounding: model_knowledge` marker and no
sources. The server retains the verbatim nonblank question. Clarification may
update only `interpretation` within the hint object. An idempotent replay must
preserve the entire request.
Semantic v2 adds no command-envelope ID, ActionPlan shape, Python-owned protocol or
schema-catalog family. Query, transient candidate validation, and consequential
durable ingestion are separate operations. See [Gaming API](API.md#gaming-hybrid-knowledge-actions).

Gaming source output classifications and `generationEligible` are additive optional
fields; existing processing status enums and required fields remain unchanged.
V2 storage-only candidate IDs are bound to separately retained server-acquired
artifacts. They cannot satisfy gameplay selection or currentness and require an
explicit confirmed `ask_before_store` operation. Canonical OpenAPI and private MCP
output schemas declare these fields together. No daemon or Python surface changes.

## Overview

The dedicated Booker MCP contract is
[`tools/arcanos-booker/contract.schema.json`](../packages/protocol/schemas/v1/tools/arcanos-booker/contract.schema.json).
Its seven tools flatten the four existing Booker run actions and expose three
exact, authorized read/continuation operations. All require `universeId`;
generation can carry an idempotency key. It preserves the canonical module
schemas and Builder read/result envelopes. Successful OAuth generation requires
structured completed provenance; the deprecated bare-string success form is
not accepted by this new boundary. The existing Custom GPT compatibility
contract remains unchanged. The protocol catalog registers the
tools; there are no new command IDs, ActionPlan shapes or daemon privileges.
See [Booker migration](chatgpt-migration/booker/README.md).

Booker MCP input discovery expands bare non-whitespace search patterns into the
equivalent multiline-safe whole-string form `^[\s\S]*\S[\s\S]*$`, including
reachable input definitions. This keeps ordinary queries, names, paths and
prompts compatible with connector clients that match the complete string.
Required fields, length bounds, closed objects and existing anchored patterns
remain intact. Canonical module/OpenAPI schemas and MCP output schemas are
unchanged. Refresh the connected tool catalog after deploying a schema revision.
See the [Booker migration guide](chatgpt-migration/booker/README.md) for
installation evidence and consent requirements.

Arcanos is schema-first at its public protocol boundary. TypeScript owns the public protocol surface in `packages/protocol/`; Python daemon code consumes that surface through the protocol runtime and backend clients.

## Prerequisites
- Read `AGENTS.md` for protocol-first repository rules.
- Build packages before backend validation when protocol schemas or exports change.

## Setup
Install dependencies from the repository root:
```bash
npm install
```

## Source of Truth
| Area | Source |
| --- | --- |
| Protocol command ids | `packages/protocol/src/commands.ts` |
| JSON schema catalog | `packages/protocol/src/schemaCatalog.ts` |
| Command schemas | `packages/protocol/schemas/v1/commands/*.schema.json` |
| Shared noun schemas | `packages/protocol/schemas/v1/nouns/*.schema.json` |
| Tool schemas | `packages/protocol/schemas/v1/tools/*.schema.json` |
| ActionPlan execution schemas | `packages/protocol/schemas/v1/action-plan/` |
| ActionPlan shared TypeScript types | `src/shared/types/actionPlanExecution.ts` |
| ActionPlan OpenAPI contract | `contracts/action_plan_execution.openapi.v1.json` |
| ActionPlan Python consumer constants | `daemon-python/arcanos/action_plan_execution_protocol.py` |
| Backstage Booker module-action schemas | `packages/protocol/schemas/v1/backstage-booker/` |
| Backstage Booker Custom GPT OpenAPI contract | `contracts/backstage_booker.openapi.v1.json` |
| Backend/CLI OpenAPI contracts | `contracts/*.openapi.v1.json` and `contracts/backend_cli_contract.v1.json` |
| Custom GPT bridge OpenAPI | `openapi/custom-gpt-bridge.yaml` |
| GPT Access and paired-device HTTP OpenAPI | `buildGptAccessOpenApiDocument` in `src/services/gptAccessGateway.ts` |
| Generated iOS Gateway DTOs and contract snapshot | `clients/ios/scripts/derive-gateway-contract.mjs`; generated outputs under `clients/ios/ArcanosKit/Sources/ArcanosKit/Models/` and `clients/ios/scripts/` |

The paired-iPhone endpoints form an additive Gateway HTTP contract. They do not
add a command-envelope ID, ActionPlan schema, Python executor contract, or
schema-catalog family. The TypeScript OpenAPI builder defines pairing, issued
credentials, safe session metadata, renewal, and revocation. Existing operator
bearer security is preserved; selected client operations additionally allow a
scoped device bearer with its required approved-origin header. Pairing
consumption uses a single-use challenge and has no operator-bearer requirement.

Run `node clients/ios/scripts/derive-gateway-contract.mjs` after canonical
changes and `node clients/ios/scripts/derive-gateway-contract.mjs --check` to
verify drift. The generator reads literal TypeScript AST data without importing
the backend runtime. It derives 22 selected object schemas and ten operations,
including operation security and security-scheme definitions. Generated Swift
DTOs transport canonical fields; server validators remain authoritative for
closed shapes, audiences, origins, grants, ownership, expiry, and revocation.
`tests/gpt-access-device-openapi-contract.test.ts` compares the snapshot with the
runtime builder and covers positive and negative device contract shapes.

Protocol v1 distinguishes protocol-visible command ids from implemented command ids. `ARCANOS_PROTOCOL_COMMAND_IDS` includes forward-compatible reserved commands so clients can reason about future surfaces. `ARCANOS_PROTOCOL_IMPLEMENTED_COMMAND_IDS` is the supported set with concrete schemas and dispatcher behavior in this checkout.

ActionPlan execution is a separate contract family. Keep its schemas, shared TypeScript types, OpenAPI contract, Python constants, and focused contract tests synchronized; do not register these schemas in `packages/protocol/src/schemaCatalog.ts`.

Backstage Booker is also a distinct contract family, but it is registered in
the shared schema catalog under `backstageBooker`, alongside (not inside) the
`commands` catalog. Its ten action names are module action identifiers, not
protocol command IDs. Adding or changing a Backstage action therefore does not
change `ARCANOS_PROTOCOL_COMMAND_IDS` or
`ARCANOS_PROTOCOL_IMPLEMENTED_COMMAND_IDS` unless an independently reviewed
protocol command is also being introduced.
The persistence union distinguishes committed, known pre-commit fallback, and
indeterminate commit outcomes. A `saveStoryline` response couples
`persistence.status: "unknown"` to `saved: null`; all other valid persistence
states require `saved: true`.
The additive Phase 2A `canon` schema supplies the typed storyline, immutable
beat, mutation UUID, timestamp, and decimal revision definitions shared by
`upsertStoryline` and `appendCanonBeat`. Those two actions require explicit
universe scope and allow only confirmed PostgreSQL durability or an
indeterminate commit receipt; they never validate a `non_durable` canon result.
Module normalization also enforces the canon participant array's 16,384-byte
PostgreSQL JSONB text bound, which JSON Schema cannot express directly.
The original seven action schema files remain unchanged.

The dedicated Backstage Booker Custom GPT OpenAPI contract is the canonical
Builder-facing view of this module-action family, not another protocol family.
Keep its closed payloads aligned with the catalog schemas. The tracked
`contracts/backstage_booker.openapi.v1.json` is version `1.7.0`. The backend
registers the no-store `GET /contracts/backstage_booker.openapi.v1.json` route
for that asset. Confirm the served version on the intended deployment before
an authorized import. Schema `1.7.0` exposes exactly
five operations: the four continuity-query/generation/simulation actions
through Builder-authenticated `runBackstageBooker`; poll-only managed result
retrieval through
`GET /gpt-access/capabilities/v1/backstage-booker/jobs/{jobId}/result`; two
dedicated-Bearer exact database reads through `getBackstageUniverse` and
`getBackstageStoryline`; and only `upsertStoryline` or `appendCanonBeat` through
the Bearer-authenticated, consequential `writeBackstageCanon` operation. All
three GET operations are non-consequential. The managed result operation uses
the saved bearer plus `jobId`, omits dynamic job-token and stream fields, and
does not add a bearer SSE route. These reads are HTTP/Builder operations rather
than additional module actions, because the module policy partitions every
non-public Backstage action as mutation-capable. Do not add generic GPT Access,
control-plane, Phase One mutation, list-universe, bearer-stream, or
confirmation-token shapes to that contract.

Notion-authority/RAG remains a backend source-selection and persistence
invariant, not a new protocol command. The additive `queryContinuity` module
action is carried by the existing `runBackstageBooker` operation, so it does
not add a sixth Builder operation. Its request requires `universeId` and
`query`; an optional scope requires exact `pageTitle` and may add `pagePath`
for title disambiguation. The discriminated `scopeKind` defaults to `"page"`;
page scope may add `sectionPath` for one exact nested heading subtree. Explicit
`scopeKind: "subtree"` means the exact parent and every descendant page but no
sibling, supports a blank navigation parent, and rejects `sectionPath`.
Repeated normalized full heading paths remain distinct occurrences and make
that exact section scope ambiguous rather than being silently combined.
`relevant` returns a bounded sample and diversifies subtree selection across
pages. `complete_scope` supports an opaque continuation cursor and must preserve
the exact query, scope kind, and mode across pages. The cursor is
integrity-protected and bound to the request and active snapshot; the public
nonretryable conflict tells callers to restart without it when that binding is
no longer valid. The current validator rejects cursor version 2.
`queryContinuity` is synchronous-only and has no worker-queue representation.
Every response exposes chunk coverage; only subtree responses additionally set
`resolvedScope.scopeKind: "subtree"` and expose `scopePages`, `selectedPages`,
and `omittedPages`; these count only pages with indexed chunks, not an empty
anchor. Sanitized opaque source hashes never expose raw excerpts or
Notion page IDs. For rollout, use the current
[Booker Builder cutover and rollback procedure](BACKSTAGE_BOOKER_CUSTOM_GPT.md#rotation-revocation-and-rollback).
For configured universes, continuity
queries and generation use the derived snapshot while the existing PostgreSQL
read and canon-write operations return typed quarantine/read-only errors; keep
those semantics synchronized across service, HTTP, Builder instructions, and
maintained docs.

Implemented protocol commands:
- `task.create`
- `plan.generate`
- `artifact.store`
- `control-plane.invoke`
- `context.inspect`
- `daemon.capabilities`
- `tool.registry`
- `tool.describe`
- `tool.invoke`
- `exec.start`
- `exec.resume`
- `exec.status`
- `state.snapshot`

Reserved but not implemented in the current protocol runtime:
- `patch.create`
- `patch.apply`
- `run.start`
- `event.stream`
- `artifact.fetch`

## Change Workflow
1. Add or update the JSON schema first.
2. Register new implemented command schemas in `packages/protocol/src/schemaCatalog.ts`.
3. Add or update command ids in `packages/protocol/src/commands.ts` only when the supported or reserved command set changes.
4. Update TypeScript callers in `packages/cli/`, `src/`, or `workers/`.
5. Update Python daemon consumers only after the protocol shape is stable.
6. Document route, CLI, or env changes in the matching doc:
   - API routes: `docs/API.md`
   - CLI commands: `docs/CLI_OVERVIEW.md`
   - daemon behavior: `daemon-python/README.md`
   - env variables: `.env.example` and `docs/CONFIGURATION.md`

## Validation
```bash
npm run build:packages
npm run type-check
npm run lint
node scripts/run-jest.mjs --testPathPatterns=protocol --coverage=false
npm run validate:backend-cli:contract
npm run validate:backend-cli:offline
npm run sync:check
```

Use focused Jest patterns for changed areas. For Python protocol-runtime work, run the relevant daemon tests after installing daemon dev dependencies:
```bash
cd daemon-python
python -m pip install -e ".[dev]"
pytest tests/ -q
```

## Configuration
Protocol changes do not require runtime environment variables by default. If a schema change introduces an env-dependent behavior, update `.env.example` and `docs/CONFIGURATION.md` in the same change.

## Run locally
After changing protocol or CLI schemas:
```bash
npm run build:packages
npm run build
```

Use `arcanos protocol <command> --payload-json '{}' --transport local` for local protocol-dispatch checks when the command supports local transport.

## Deploy (Railway)
Railway builds packages through the root build. Validate schema changes locally before deploy because protocol drift can break CLI, daemon, and backend consumers at the same time.

## Troubleshooting
- Python runtime rejects a command: confirm the command has request/response schemas and is supported by the Python protocol runtime.
- TypeScript import fails: confirm `packages/protocol/src/schemaCatalog.ts` and package exports are updated, then rebuild packages.
- A command is listed but returns unsupported: check whether it is in `ARCANOS_PROTOCOL_IMPLEMENTED_COMMAND_IDS`, not only `ARCANOS_PROTOCOL_COMMAND_IDS`.

## Compatibility Rules
- Keep command outputs deterministic JSON.
- Do not route system operations through writing-plane GPT prompts.
- Prefer direct control endpoints or `/gpt-access/*` for job-result and runtime inspection. `/gpt/:gptId` is the writing plane and rejects job lookup, runtime inspection, worker status, queue inspection, MCP calls, and other control actions.
- Do not expose raw shell execution, raw SQL, arbitrary proxying, or destructive self-heal operations through GPT access routes.
- If a command is listed but not implemented, document it as reserved rather than presenting it as supported.

## References
- `../packages/protocol/src/commands.ts`
- `../packages/protocol/src/schemaCatalog.ts`
- `../packages/protocol/schemas/v1/`
- `../contracts/`
- `CLI_OVERVIEW.md`
- `../daemon-python/README.md`
## Scoped Tutor MCP contract

`packages/protocol/schemas/v1/tools/arcanos-tutor.input.schema.json` and its
output schema own the `arcanos_tutor` wire shape. They are registered in the
schema catalog's tools section and exported with TypeScript types through
`@arcanos/protocol`. This adds no daemon command ID or Python execution
permission. The dedicated authenticated `/chatgpt/mcp` route exposes this tool;
catalog membership alone never authorizes execution or re-exports operator tools.

Tutor accepts only `prompt`, a string of 1–8,000 characters containing at least
one non-whitespace character. Its pattern matches the complete string, including
multiline prompts, so connector clients using whole-string pattern validation
accept the same inputs as the server's JSON Schema validator. This does not
change the argument shape, limits, tool catalog, or authorization scope.
