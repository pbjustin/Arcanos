# Arcanos Gaming private migration

This is the second consumer of the migration foundation merged in PR #1509.
This directory records the original private, single-owner migration and supports
local composition from the approved baseline. Its historical connection record
does not configure the installed plugin or report current OAuth, tool discovery,
or gameplay acceptance.

The [Custom GPT Action guide](../../docs/ARCANOS_GAMING_CUSTOM_GPT.md) covers the
separate Builder surface. Its captured baseline is dated, and current saved
Builder parity is unverified. Raw configuration, instructions, knowledge files,
composition output, and future saved archives belong exclusively in
`.local-migration/arcanos-gaming/`, which is ignored and rejected by the commit
guard. Never put credentials in those files either.

## Current repository contract

The private Gaming app connects to the approved HTTPS origin at
`/chatgpt/gaming/mcp`. It discovers OAuth requirements at
`/.well-known/oauth-protected-resource/chatgpt/gaming/mcp`. The resource is
disabled by default. See the [configuration reference](../../docs/CONFIGURATION.md)
and [MCP tool catalog](../../docs/API.md#private-chatgpt-gaming-resource) for
service configuration, tool effects and error behavior. The [registered tool definitions](../../src/shared/chatgpt/gamingMcpContract.ts)
and [canonical schemas](../../packages/protocol/schemas/v1/tools/arcanos-gaming/contract.schema.json)
define the exact descriptions and allowed fields. The server identifies itself
as `arcanos-gaming-private` version `1.1.0` over stateless Streamable HTTP. The
MCP protocol version is negotiated during initialization. The SDK integration
test requests `2025-03-26`.

Use `arcanos_gaming_hybrid_query` for normal gameplay. The served instructions
select `gaming-hybrid-v2` with `gaming-semantic-v2` assistance for routing
between conversational and grounded requests. Existing `gaming-semantic-v1`
inputs remain supported. The [proposed skill update](../../docs/gpt/arcanos-gaming-semantic-assistance.instructions.md)
describes how to supply topic and gameplay goals after release and verification.
Generation completes within a tool call. A grounded workflow may ask for clarification or grant search and
another call. It keeps the validated request and optional context under the
same actor and revision for up to ten minutes. Without semantic assistance,
v2 remains grounded, as does explicit v1. Present conversational
`model_knowledge` results without citations. Preserve accepted citations and
qualifications in grounded answers. Relay unavailable or incomplete results
without supplying a replacement answer. See [Gaming guide assistance](../../docs/GAMING_GUIDE_ASSISTANCE.md#request-flow).

OAuth verifies the configured issuer, Gaming resource audience and owner
subject. The issuer and subject bind workflow, candidate and ingestion
ownership across token renewal. Query, canary, candidate evaluation and status
use `arcanos:gaming:query`. The three durable source operations also require
`arcanos:gaming:sources:write`, an eligible storage policy and explicit client
confirmation with `confirmStore: true`. They return a source-ingestion handle
for bounded `arcanos_gaming_ingestion_status` reads. Gameplay context remains
request-scoped. The resource exposes no conversation memory, generic jobs or
operator tools, and legacy Action-bearer workflows do not transfer to OAuth.

## Migration record

- [Migration checkpoint](../../docs/chatgpt-migration/gaming/README.md)
- [Behavior inventory](../../docs/chatgpt-migration/gaming/behavior-inventory.md)
- [Behavior matrix](../../docs/chatgpt-migration/gaming/behavior-matrix.json)
- [Connection requirements](connection.requirements.json)
- [Baseline inventory](baseline.inventory.json)
- [Reuse assessment](../../docs/chatgpt-migration/gaming/foundation-reuse.md)

Backend [PR #1515](https://github.com/pbjustin/Arcanos/pull/1515) merged as
`4db5f9db8c8baa12cb3c26b69dac32a8520b6852` and its maintained production rollout
succeeded worker-first. The bounded read run passed six checks and failed the
legacy gameplay query; the [connection record](connection.requirements.json)
preserves that historical result and exact rollout evidence.
No retry or durable Gaming write occurred. Gaming MCP was disabled during that
run. The retained evidence covers the rollout and its bounded checks.

The connection record's current retained assessment classifies Portal as
`EXPECTED_NO_EVIDENCE`, with no repair warranted for that request. Its local
mocked characterization is not new live telemetry. Elden Ring remains
`GAMING_SOURCE_UNAVAILABLE`; the supplied guide was not acquired and the cause
remains unresolved. HTTP 200, catalog membership or alternative-source retrieval
does not establish supplied-guide grounding, currentness or answer generation.
No new backend request is required or authorized for instruction composition.

## Baseline capture

After the complete published configuration has been captured privately, run:

```powershell
node scripts/capture-gaming-baseline.mjs --inputs .local-migration/arcanos-gaming --output integrations/arcanos-gaming/baseline-candidate.json
```

The wrapper uses the existing capture, fingerprint and credential checks and
the shared private-input boundary. Its sanitized output does not approve the
transcription. Keep the published baseline blocked until the owner reviews the
complete input, including Action schema and stored authentication **type only**.
The complete capture is now owner-approved and passes; missing schema or
authentication-type inputs fail validation. Review any new capture separately.

`public-source-baseline.json` pins pre-existing public canonical instruction
bytes at the inspected main commit. The privacy guard permits only those exact
bytes at that exact existing path. It continues to reject private text copied
to new files, changes at the public path, index-only leaks, and forced staging
of ignored inputs. On a CRLF checkout, restore the reviewed public file's exact
Git bytes locally before this byte-level check; do not weaken the hash check.

## Private composition

With the approved baseline and its owner-review binding present locally:

```powershell
npm run compose:gaming-skill -- --inputs .local-migration/arcanos-gaming --owner-review owner-baseline-review.json --output composed-skill-v2
npm run compose:gaming-skill -- --inputs .local-migration/arcanos-gaming --owner-review owner-baseline-review.json --output composed-skill-v2 --inspect
```

The default composer selects the released `gaming-hybrid-v2` workflow and keeps
explicit v1 only for legacy callers. This does not update the installed private
plugin or approve new private instruction bytes.

The candidate is written beneath `.local-migration/arcanos-gaming/composed-skill-v2/`:
`skills/arcanos-gaming/SKILL.md`, `reconciliation-map.json`, `review-summary.md`
and `candidate-manifest.json`. Preserve baseline bytes and prior evidence.
The full source-to-skill map and review report stay private; tracked metadata
contains only safe hashes, counts, identifiers and status summaries.

Composition requires the verified source and local tooling. It does not require
a successful gameplay answer, live connection, enabled endpoint, app registration
or durable storage. Generate twice from unchanged inputs and inspect hashes and
source binding before owner review. Owner approval of the baseline is not
approval of the new skill: review the complete local skill at its recorded hash.
That approval does not authorize registration, backend changes or migration.

The historical v1 exact-content approval is recorded in `connection.requirements.json`
and the [migration checkpoint](../../docs/chatgpt-migration/gaming/README.md).
The private `owner-skill-review-a2cd3cfb.json` binds that approval to the complete
skill hash. Candidate bytes and generation-time pending review reports are
preserved; content approval does not establish live or installed behavior.

## Semantic assistance candidate

The [semantic assistance instructions](../../docs/gpt/arcanos-gaming-semantic-assistance.instructions.md)
cover the v2 opt-in and presentation rules. The composer uses the released v2
workflow text. Review the complete private candidate, including any semantic
assistance instructions and its exact hash, before installation.

## Pending instruction revision: withheld and partial answers

Status: proposed, not released, not installed, not owner-approved. The
released v2 workflow tells the frontend to "report the specific limitation and
stop" for `temporarily_unavailable`. It does not tell a withheld answer from
an outage, or say how to present a partial answer. The proposal appends this
text after that sentence in item 2 of
[the released v2 workflow](../../docs/gpt/arcanos-gaming-hybrid-v2.instructions.md):

> A reason of INVALID_GENERATED_ANSWER means the backend withheld a drafted
> answer it could not verify against the selected sources: say so, do not
> call it an outage and do not ask for another generation. An answer_ready
> result with reason ACCEPTED_PARTIAL_EVIDENCE is a partial answer: present it
> with the backend's notice about the parts the sources do not state, and
> never fill those parts in yourself.

Releasing it changes the released file's bytes, so
`tests/gaming-skill-composition.test.ts` must pin the new size and hash in the
same reviewed change. The private skill is then recomposed, reviewed and
approved as in [Private composition](#private-composition), and the installed
plugin changes only after that approval. The wording refers to the backend's
notice rather than quoting it, because no installed conversation has shown how
the plugin renders that notice.

## Package boundary

The private package pairs one Gaming skill with one separately registered app.
The repository supplies composition tooling and safe evidence rather than a
tracked installable Gaming archive or manifest. Keep the approved private app
mapping, plugin identity, visibility and connection when preparing an update.

Composition must bind the owner-approved baseline fingerprint, preserve its
hybrid-first state machine, replace fixed Action names with fixed Gaming MCP
names, and include reviewed integration safeguards. Do not append a second
copy of canonical hybrid instructions. Preserve original source and produce
the composed skill as a separate private artifact for owner review.

Package acceptance requires the pinned Agent Plugins schema, the exact Gaming
app mapping, the reviewed member inventory, archive hashes and the saved
release identity. Current installed archive and release parity are unverified.

## Connection and catalog verification

Use the approved account's existing private connection with the resource and
scopes above. If authorization expires or a new scope must be consented to,
use the supported sign-in flow for that connection. OAuth restoration and tool
metadata refresh are separate. Never paste a credential into a prompt or use an
operator credential on the Gaming resource.

The [October production receipt](../../docs/audits/2026-10-09/gaming-live-source-validation/README.md)
records a Gaming MCP query and two candidate submissions that stopped without
selected evidence or a gameplay answer.
[PR #1607](https://github.com/pbjustin/Arcanos/pull/1607) records that a later
**Refresh tools** request reached the OAuth-protected production resource,
returned a catalog-sized response and showed an update error while retaining
the earlier tool definitions. The record does not isolate the cause of the
client rejection. The merged source bounds catalog size and serializes input
patterns for clients that use whole-string matching. Its
[contract tests](../../tests/chatgpt-gaming-contract.test.ts) and signed SDK
transport fixtures cover local compatibility with synthetic provider and
source responses. They establish neither a successful installed refresh nor
the current deployed revision.

After an authorized rollout, use [Refresh tools](https://developers.openai.com/plugins/deploy/connect-chatgpt#refresh-metadata)
on the existing connection and confirm the advertised semantic fields in a
fresh chat before enabling the reviewed instructions. If refresh fails, keep
the earlier compatible skill/schema and record the client result. Current OAuth
renewal, installed catalog parity, effective configuration and full gameplay
acceptance remain unverified.
