# Scripts Guide

## Overview
This directory contains operational scripts for sync, diagnostics, migration, docs audit, and deployment helpers.

## Prerequisites
- Exact Node.js 24.18.1 with its bundled npm 11.16.0 for JavaScript scripts
  and package-managed TypeScript entry points.
- PowerShell for `.ps1` scripts on Windows.
- Bash for `.sh` scripts in Unix-like environments.
- Linux with Bubblewrap (`/usr/bin/bwrap`) and working user/network namespaces
  for the isolated offline documentation runner and its security tests. An
  unavailable sandbox fails validation; the ordinary documentation commands
  remain available separately on other platforms.

## Setup
Run scripts from repository root unless script comments specify otherwise.

## Configuration
Scripts that call a backend do not share one universal URL or credential
precedence. Read the selected script's help and source before setting a target,
and always pass an explicit approved target for network-enabled operations.

Automation-token flows require the backend's `ARCANOS_AUTOMATION_SECRET`.

The standalone fast-path and async-job probes share URL, CLI, request-timeout,
JSON, and result-output helpers in `lib/railway-probe.mjs`; importing that module
performs no requests. Their route validation, defaults, polling deadlines, and
terminal-state policy remain in the individual scripts. Run their offline
fixtures with `node scripts/run-jest.mjs --runTestsByPath tests/railway-probe.test.js tests/railway-fast-path-probe.test.js tests/railway-async-job-probe.test.js --runInBand --coverage=false`.

## Run locally
Common scripts:
- `npm run check:boundaries` (CEF layer-access policy plus TypeScript dependency-cycle gate)
- `npm run docs:check` (cross-platform documentation audit)
- `npm run docs:links -- --local-only` (maintained-document links without network access)
- `npm run docs:links` (bounded external-link audit; network access required)
- `node scripts/check-documentation-offline.mjs` (isolated fixed documentation, generated-index, and local-link checks; writes validation evidence)
- `node --test scripts/documentation-offline.test.mjs` (offline documentation security contracts)
- `./scripts/doc_audit.sh` (Bash compatibility wrapper)
- `node scripts/validate-railway-compatibility.js`
- `npm run check:native-pr-preview-imports` (build-blocking contained-preview import graph)
- `npm run test:native-pr-preview-e2e` (mocked, no-network runner contract)
- `npm run railway:probe:native-pr -- --pr-number <N> --commit-sha <LOCAL_HEAD_SHA> --web-base-url "https://<confirmed-web-pr-host>.up.railway.app" --worker-base-url "https://<confirmed-worker-pr-host>.up.railway.app"` (dry run)
- `node scripts/check-railway-timeout-regressions.js --since 30m --lines 400`
- `npm run validate:gpt:job-hardening` (safe dry run; reports `executed: false` and never reads ambient URL variables)
- `ARCANOS_GPT_ACCESS_TOKEN=<token> npm run validate:gpt:job-hardening -- --execute --allow-network --target preview --base-url "https://<service>-arcanos-pr-<N>.up.railway.app" --environment "Arcanos-pr-<N>" --service "ARCANOS V2" --worker-service "ARCANOS Worker"`

The offline documentation runner accepts no target or provider configuration.
It runs only `check-documentation.mjs`, `reindex-codebase.js --check`, and
`check-documentation-links.mjs --local-only`, each with an allowlisted,
credential-empty environment, a read-only root mount, and a separate network
namespace. Its Node preload rejects transport use with the fixed
`DOCS_OFFLINE_NETWORK_BLOCKED` error and permits only the validators' bounded,
read-only Git queries as subprocesses. It imports no application runtime and
does not start a server or write database or memory state. The launcher writes
`documentation-offline-validation.json` with separate validation results,
generation explicitly `skipped`, provider access `blocked`, no updates, and
`publication.requiresHumanReview: true`; raw validator output is not included.
Failure to create the sandbox fails the check. This containment assumes trusted
validator code; a read-only root does not hide existing host files.

Automatic documentation CI uses this runner without provider secrets. To
generate a proposal, manually dispatch `Analyze Documentation Updates` on the
default branch with `provider_confirmation` exactly
`AUTHORIZE DOCUMENTATION PROVIDER REQUESTS`. The separate generation job needs
successful offline validation and a real provider key, then preserves the
bounded patch artifact and human publication process. See
[documentation automation boundaries](../docs/CI_CD.md) before using that
network-enabled path.

The live GPT job hardening validator requires both network flags and an explicit target triple. Preview environment and hostname PR numbers must match. Production additionally requires `--target production`, `--environment production`, `--allow-production`, and the repository-known production origin; never use that opt-in during PR validation.

The native PR probe is credential-free and never reads target URLs, tokens, or
fixture IDs from environment variables. Its dry run validates local HEAD, exact
HTTPS PR origins, the canonical Arcanos `origin`, a fully clean tracked and
untracked worktree, limits, and the request plan derived from the current
runner without network access. The dry-run report provides the request count.
For an authorized live preview, append both `--execute --allow-network`. The
runner performs sequential no-redirect requests with per-response, aggregate,
request-count, and time limits; it sends no bearer, capability, confirmation,
cookie, or session credential. Its attestation scope is the identity served by
the two pre-confirmed public hosts. It does not independently prove Railway
project/service/deployment ownership.

The web plan also fetches
`GET /contracts/backstage_booker.openapi.v1.json` and deep-compares the
response with the bounded JSON blob read from the exact Git-evidence HEAD.
It derives the required numeric `1.x.y` `info.version` from that exact-head
document, independently checks the managed bearer/result-path shape, and
rejects legacy job-token, legacy result-path, or stream fields; the worker must
return 404 for the same path. The trusted probe accepts only the reviewed v1/v2
queue-wait and managed-async proof-header transition values; missing or unknown
values remain fail-closed.

The trusted Railway lifecycle intentionally executes the probe implementation
and contract from the default-branch checkout even though the controller deploys
the exact PR SHA. A separate credential-free job uses a clean PR-head checkout
only as exact-SHA Git evidence. When a PR adds a selector, the trusted run cannot
exercise that new selector until the verifier reaches the default branch. After
the lifecycle reports the exact preview hosts, run the current native PR probe
from a separate, clean checkout of the exact PR head to obtain explicit
supplemental evidence for all PR-head selectors and worker denials. That run is
credential-free and does not replace the lifecycle's Railway ownership,
exact-deployment, or cleanup checks.

The original 69-case group includes 50 health/readiness and synthetic generic-job
cases, eleven server-owned Research web contract fixtures, four Backstage
storyline web requests (two `lifecycle-exact` requests plus
`phase-one-universe-binding` and `payload-over`), and one sealed MCP body-cap
web fixture. The other three check that the worker role denies those contract
paths. Each fixture request body
contains only
`{ "fixture": "<sealed-name>" }`; no raw URL or credential is
sent. For the Research fixtures, the contained application imports only the
central `src/shared/researchRequest.ts` validator/storage-component helper plus
the real Research abort-drain wrapper and its narrow request-abort runtime, not
the normal Research route, confirmation middleware, hub, provider, fetcher,
database, memory, or persistence code. Ten fixtures cover inclusive and
over-limit non-BMP topic, URL count, URL item, and aggregate bounds, a normalized
URL snapshot isolated from later source mutation, and a deterministic ASCII
storage component of at most 97 UTF-8 bytes. The sealed
`workflow-cancellation-drain` fixture executes one wrapper-owned timeout and
three parent-abort scenarios across synthetic DNS, fetch, model, and persistence
seams. It returns only after the active seam drains, verifies later seams never
start, records one active operation at abort and zero at outward settlement,
and observes no post-settlement mutation. The live runner rejects a response
before the bounded 300 ms aggregate drain-proof window. The parent-abort
scenarios are deterministic disconnect-equivalent component proofs, not literal
TCP disconnects. No fixture attempts confirmation, protected effects, or
external effects. The descriptor probe is constructed inside the server-owned
fixture and
does not claim that caller JSON can carry accessors or property descriptors.
The source graph resolves the request-abort subpath to reviewed source without
requiring ignored build output; the normal build then verifies the exact
post-alias imports and bindings resolve to the built request-abort runtime.
That built runtime is also semantic-digest pinned after comments and line-ending
normalization.

The sealed `POST /backstage/storyline-contract` selectors are
`lifecycle-exact`, `phase-one-universe-binding`, `payload-over`,
`saved-storyline-projection`, and `summary-pagination`.
`lifecycle-exact` calls the real storyline
validator, response selector, and repository transaction helper against a fresh
per-request in-memory query adapter. Its two mutations prove the exact
16,384-byte beat boundary, 100-beat retention, a fresh read, chronological
newest-25 selection, and accepted-beat inclusion. The Phase One fixture routes
independent mutations through two universe-aware adapters and uses the same pure
confirmation-envelope builder as the production gate to prove that changing only
`universeId` changes the fingerprint input. It does not issue or verify a
confirmation token. `payload-over` proves a
16,385-byte beat is rejected before the repository helper. This is a component
E2E only: it does not reach PostgreSQL or prove SQL-engine locking or atomicity;
the PostgreSQL 18 CI suite remains authoritative. The fixtures use no
credentials, provider, memory, confirmation challenge/token store, persistence
effect, or protected effect.

`saved-storyline-projection` executes the production-shared legacy excerpt
projector. `summary-pagination` executes the production-shared canon summary
page projector over a server-owned 10,000-code-point mixed BMP/astral string.
It proves three exact 4,000/4,000/2,000-code-point pages, exact reconstruction,
version-fence rejection, scope and offset rejection, and distinct null versus
empty results while returning metadata only. It does not import or invoke the
normal protected GET route, bearer authentication, or a database reader.

The sealed `POST /backstage/generation-contract` selectors are
`route-budget-provider-delay`, `hrc-timeout-retry-cache`,
`review-completion-contract`, `compact-retry-contract`,
`production-output-contracts`, `output-classification-first-success-contract`,
`notion-sync-phase-a-contract`, `notion-authority-rag-contract`,
`partition-failure-telemetry-contract`,
`continuity-query-contract`, `continuity-subtree-contract`,
`managed-async-continuation-contract`, `protected-failure-no-fallback-contract`,
and `gpt-client-identity-contract`. The first
uses the
production Backstage route-ID policy, route timeout resolver, provider-stage
policy, shared Trinity run-options builder, and reviewed request-abort runtime to
await a 13,250 ms synthetic provider seam; the live runner separately requires at
least 13,000 ms before accepting the response. Its sealed 20-second request
timeout is reported separately from the caller-configured default in
`effectivePerCaseMaxRequestTimeoutMs`. Before starting that real delay, the
same selector executes the production-shared heavy-wait selector, queued
Backstage execution budget, and dependency-injected polling engine. A reused
running job becomes completed on its second synthetic read after one virtual
250 ms interval, while an always-running generic job remains pending after its
independent 500 ms deadline. The assertion also pins the protected 30,000 ms
window to 121 default-interval reads and the 601-read hard cap at the 50 ms
minimum. No wall-clock queue wait, repository, database, queue, or worker is
used. A successful response carries
`x-arcanos-preview-backstage-queue-wait-policy-version`; its body stays
unchanged so the trusted base-pinned verifier remains compatible, while the
exact-head verifier requires the marker. The same server-owned request executes
the semantic-digest-pinned Trinity reasoning provider policy used at the
outbound structured-reasoning boundary. It proves exact and dated GPT-5 maps
`none` to `minimal`, GPT-5.1 and GPT-5.6 Terra retain `none`, non-`none`
effort passes through, and strict configured output caps default or clamp to
16–8,000. A successful response also carries
`x-arcanos-preview-trinity-reasoning-policy-version`, and the exact-head
verifier reports `trinityReasoningPolicyVerified: true`. The body remains
unchanged for the trusted verifier. This is credential-free production-core
component evidence; it does not call OpenAI or prove provider acceptance,
model availability, or runtime model identity. The second uses the production HRC cache
orchestration seam to prove a
real bounded synthetic timeout fallback is noncacheable, a retry succeeds, and a
third read comes from the single successful cache write. The review-completion
case executes the production-shared full-review classifier, Trinity direct-answer
list normalizer, 1,600-token/style policy, and Booker review output contract
against server-owned named-event, narrow-event, mixed, state-field, balanced and
unmatched quote, astral-letter apostrophe, quoted-contraction, Markdown-marker,
inline/collapsed honesty-caveat, and spaced/single-initial fixtures. It also
proves that the canonical six-bullet response style overrides an earlier
three-bullet user request. The contraction case asserts a deterministic bound
on quote-delimiter disambiguation work. The Notion-authority case performs one
fixed `api.notion.com/v1/users/me` request with a hard-coded invalid non-secret
bearer and an absolute four-second DNS/TLS/header deadline. It accepts only the
expected JSON `401` and cancels without reading,
parsing, or returning the provider body and does not retry or follow redirects.
Before returning its existing body, the same selector sends two server-owned
synthetic `409` responses through the production-shared Notion page readers. It
requires the official `conflict_error` envelope to classify as
`transient_provider`, requires an identifier-like unknown provider code to
produce `notionProviderCode: null` and `notionResponseSchemaValid: false`, and
exact-allowlists the errors' enumerable diagnostic keys before scanning that
serialized projection and the fixed error message for the credential, page ID,
provider message, extra body data, and rejected code. The raw error objects are
never returned. This proof does not inspect or attest `Error.stack` or other
non-enumerable or symbol-keyed own values.
The exact-head verifier requires
`x-arcanos-preview-backstage-notion-read-diagnostics-version:
backstage-notion-read-diagnostics/v1`; the response body remains unchanged for
the trusted base verifier. This component proof does not execute the production
sync retry loop, repository, candidate SQL, PostgreSQL, backfill, or activation
fence.

The same partition-authority selector executes the production-shared,
semantic-digest-pinned exact-shadow writer-admission and cutover validation
scope predicates, plus the pure cutover gate. It proves that only exact
`shadow` admits partition writes, sampled `relevant` validation rejects a
caller scope, exhaustive cases require one, same-snapshot rollback
verification may advance, and regressed, future, or expiry-extending evidence
closes the gate. The additive
`x-arcanos-preview-backstage-partition-cutover-repair-version` response header
identifies this proof without changing the trusted base verifier's response
body contract. This is credential-empty component evidence; it does not run a
worker, scheduler, canonical route, repository SQL, PostgreSQL, evidence seal,
Notion read, or model-provider call.

The `notion-sync-phase-a-contract` keeps its v1 response body frozen to the
historical 4,096-readable/2,048-writable Phase-A projection for compatibility
with the trusted base-branch verifier. Before returning that body, the sealed
fixture executes the production-shared writer-capacity core and requires 4,096
chunks to remain writable while 4,097 is rejected. The additive
`x-arcanos-preview-backstage-notion-writer-capacity-release-version` response
header identifies that current exact-head proof without changing the v1 body or
header.

The partition-failure telemetry selector parses a valid server-owned
configuration where one shard key equals its Notion root page ID, then invokes
the same semantic-digest-pinned pure projection used by the production worker.
It proves failed-only filtering, raw `(universeId, shardKey)` ordering before
projection, distinct full SHA-256 identities for duplicate shard keys in
different universes, null-reason fallback, and absence of raw identifiers. It
also projects the maximum 512 failed shards into 55,314 UTF-8 bytes, below the
64 KiB proof bound. The selector and verifier explicitly report that no worker,
logger sink, database, Notion API, model provider, or protected effect ran.

Separately, the `notion-authority-rag-contract` selector executes the
production-shared Notion page/RAG core over sealed content to check request
shape, parsing, sanitization, chunking, citation framing, message isolation,
and mutation recognition. Its fixed invalid-credential canary
(`src/shared/backstage/backstageNotionPreviewCanary.ts`) checks Notion API
reachability only when actually executed. Neither the synthetic core checks
nor that canary proves valid credentials, a live page read, PostgreSQL
activation, worker execution, or model-provider behavior. Reading this guide
or running a dry plan does not execute the canary.

The compact-retry case derives an exact two-item, 20-words-per-item recovery
contract from a server-owned prompt, then executes the same production-shared
exactly-one-retry coordinator and post-normalization numbered-paragraph
validator used by Booker generation. It proves that the first partial result is
discarded, only the second call receives the recovery instruction, request
state is reused, valid exact and at-most retries are accepted, malformed,
under-count, over-count, and word-overflow retries fail with the cause-free
terminal error, non-length failures are not retried, a second length failure is
collapsed, and no third call occurs. The existing review-completion selector
also runs this assertion plus the managed-async continuation and protected
failure/no-fallback assertions without changing its response shape so a trusted
base-pinned lifecycle verifier still exercises all three PR-head seams. This is
synthetic component evidence: it does not call a model provider, the canonical
route, HRC, RAG, a database, persistence, or protected effects.

The production-output selector executes the semantic-digest-pinned compact
contract parser plus the production-shared capacity, presentation, and recovery
resolvers. Server-owned HRC-exact and Notion-authoritative at-most prompts prove
that structured queued capacity and a 6,000-token finite cap do not erase an
explicit compact response contract. A complete Raw card with nested match and
segment counts proves that those counts select structured presentation, disable
top-level item enforcement, and use hierarchy-preserving structured recovery.
The established compact-retry selector runs the same proof fail-closed without
changing its response body for the base-pinned lifecycle verifier. Both selectors
carry `x-arcanos-preview-backstage-output-capacity-presentation-version`; the
exact-head verifier reports `outputCapacityPresentationVerified: true` for the
dedicated selector. This is credential-free production-core component evidence,
not a canonical Booker route, provider, PostgreSQL, Notion, queue, or worker run.

The managed-async continuation selector uses only a sealed fixture name at the
HTTP boundary. Internally, server-owned synthetic credentials exercise the
production-shared exact bearer parser, stable principal plus legacy cutover
identity, owned-job filter, managed poll projection, bounded pending-to-complete
polling, terminal failure/cancellation/expiry projections, and AES-GCM terminal
result materialization through injected in-memory dependencies. It proves that
the public projection removes the job capability, capability header, generic
stream, ciphertext, key material, and bearer values. A successful response
carries `x-arcanos-preview-backstage-managed-async-version`. This is contained
component evidence, not a literal external bearer request or normal route,
PostgreSQL, active worker, provider, or Notion execution.

The protected-failure/no-fallback selector invokes the production-shared
continuity failure resolver with server-owned protected, quarantined, combined,
and unprotected-control cases. It proves zero process-fallback reads for every
protected or quarantined case and exactly one for the unprotected control, then
reuses the protected failure-envelope, queued-result protection, and managed
result projection cores to prove `generateBooking` and
`generateBookingWithHRC` remain failed with a null result and no draft-like material. Its additive
`x-arcanos-preview-backstage-protected-failure-no-fallback-version` header is
required by the exact-head verifier. The fixture explicitly reports that no
provider, HRC, database, repository, queue, worker, network, or protected effect
ran; it is component evidence, not normal-route or live-integration proof.

The GPT client identity selector uses only a sealed fixture name at the HTTP
boundary. Server-owned synthetic bearer values exercise the production-shared
strict bearer parser, immutable registry lookup, authenticated identity
resolution, bounded telemetry projection, server-owned queued-job provenance
merge, and strict absent/valid/invalid provenance parser. It proves credential
rotation preserves the stable registration, caller claims cannot replace the
server-owned snapshot, unknown clients fail closed, and neither credentials nor
untrusted model claims are returned. A successful response carries
`x-arcanos-preview-backstage-gpt-client-identity-version`. This is contained
component evidence: it does not invoke the normal route or authenticator,
PostgreSQL, a queue, an active worker, a provider, or Notion.

Every successful generation selector also executes the semantic-digest-pinned
pure CLEAR policy composer shared with production, assembles the policy through
the production Trinity direct-answer message helper, and runs a synthetic
length-exhaustion retry. The assertion requires the authority policy before one
fixed CLEAR marker/version and all five dimensions, keeps caller and untrusted
override sentinels out of the system policy, and proves the same composed policy
survives the retry. Successful responses carry
`x-arcanos-preview-backstage-clear-policy-version` with the fixed policy
version; the PR-head runner requires it. Existing response bodies stay unchanged
so the base-pinned trusted lifecycle verifier still exercises the deployed
PR-head proof. This attests contained construction, ordering, and retry reuse,
not the canonical route, a live provider, model compliance, or booking quality.

The continuity-query case executes the production-shared cursor-shape
preflight, sampled/exhaustive and compact-retry policy prompts, prompt assembly,
and public response projection over server-owned sealed input. It also proves
that the passive worker returns the contained 404 for the generation-contract
path. This is component evidence only: it does not invoke the canonical
authenticated route, sign or verify a cursor MAC, execute SQL pagination, read
live PostgreSQL or Notion data, or call OpenAI or any other model provider.

The sealed `POST /mcp/body-cap-contract` selector is `effective-limits`. It
executes the config-free core used by the production MCP pre-parser against six
server-owned chunked JSON streams without `Content-Length`: exact and one byte
over the hard 1 MiB maximum, a downward 512 KiB MCP setting, and a stricter
256 KiB global JSON setting. Exact bodies reach the synthetic downstream
sentinel once; over-limit bodies return the fixed 413
`MCP_REQUEST_TOO_LARGE` response with `no-store`/`no-cache` headers and never
reach that sentinel. This is contained component evidence. The caller sends no
large body, and the fixture does not expose or prove the normal `/mcp` route,
authentication, compression, or slow-upload behavior; focused assembled-app
tests remain authoritative for those properties.

The sealed `POST /dispatch/gpt-identifier-contract` selectors are
`maximum-length-large-action` and `oversized-large-action`. Both construct a
server-owned 40,000-code-unit action behind the 4 KiB caller-body boundary and
invoke the exact semantic-digest-pinned production GPT identifier middleware.
The 256-code-unit identifier must continue exactly once into a no-effect preview
sentinel; the 257-code-unit identifier must return the intact bounded
`400 BAD_REQUEST` envelope with zero downstream calls, no truncation, and no action or
identifier reflection. A paired worker request proves the passive worker denies
the selector. This is component evidence for the identifier boundary, not the
normal `/dispatch` route, authentication, a real admission/quota store, provider
work, or persistent effects.

The sealed `POST /status/auth-before-parser-contract` selector is
`auth-before-parser`. The caller sends only that fixture name. Behind the
credential-empty outer transport, the server runs the exact production
system-state HTTP boundary and 64 KiB body parser over six server-owned,
three-chunk requests. Missing configuration, missing and invalid bearer values,
and a valid read-only principal all stop before any body byte is read; a valid
synthetic operator with `mcp:invoke` sends exactly 65,536 bytes through one
downstream sentinel, while 65,537 bytes return the fixed 413 parser response
without reaching it. The synthetic environment and bearer never leave the
fixture, `process.env` is not mutated, and the response reports confirmation,
filesystem, database, memory, network, provider, and durable effects as
disabled; the separately digest-gated import graph is the containment evidence
supporting those declarations. A paired worker request must return the contained
404. This is
deployed component evidence for the exact production boundary/parser chain,
not the normal application route, a live Railway bearer, confirmation, or a
filesystem mutation; focused assembled-app tests remain authoritative for
those composition and effect properties.

Native contained application previews protect trusted PRs against accidental
effects. They do not protect inherited secrets from malicious PR code; untrusted
or forked PR execution requires Railway-side secret isolation or trusted-source
gating before deployment.

`npm run job-events:timeline` invokes the shared database initializer before
querying. It can apply built-in schema DDL and write an initialization
heartbeat, so it is not a read-only validation command. Run it only with
explicit authorization and exact database-target confirmation.

- `npm run railway:alert:timeouts`
- `npm run railway:alert:budget-abort` (fails on any BUDGET_ABORT signal in the last 15 minutes)

Post-deploy behavior:
- `scripts/deploy-backend.ps1` now runs `npm run railway:alert:timeouts -- --since 15m --lines 500 --fail-on-budget-abort` automatically after `railway up`.
- `npm run railway:smoke:production -- --app-url https://<confirmed-web-service>.up.railway.app` requires the independently confirmed app origin, requests its fixed `/readyz` path, and rejects non-readiness `/health` payloads. It performs live Railway reads and an external request, so it requires exact-target read-only authorization plus a previously confirmed Railway project link. The helper does not change the locally selected environment; it selects the named environment explicitly for service-scoped reads and rejects an app origin that is not owned by the selected service.
- `scripts/verify-railway-readiness-activation.mjs` is the automatic deploy workflow's bounded exact-target verifier. It consumes the selected service's resolved Railway variables on standard input, requires matching project/environment/service identity, rejects a conflicting live `RAILWAY_DEPLOYMENT_DRAINING_SECONDS` override, and directly requests `/readyz` for public roles. A private worker preserves Railway's exact-deployment activation evidence without being exposed solely for the check; effective provider-setting readback remains a separate promotion gate.

## Deploy (Railway)
- `scripts/deploy-backend.ps1` is available for manual PowerShell deployment workflows.
- It changes remote state. Use it only with explicit approval for the exact
  project, environment, service, revision, expected effect, and rollback.

The older `scripts/continuous-audit.js` and `scripts/railway-set-secret.sh` command references are historical; those files are not present in this checkout.

## Known unavailable package-script targets
The root `package.json` still lists several scripts whose target files are missing in this checkout. Treat these as unavailable until their targets are restored or the package scripts are replaced:
- `db:init` -> `scripts/db-init.js`
- `db:patch` -> `scripts/schema-sync.js`
- `guide:generate` -> `scripts/generate-tagged-guide.js`
- `test:doc-workflow` -> `scripts/test-doc-workflow.js`
- `audit`, `audit:continuous`, `audit:sdk-compliance`, `audit:fix`, `audit:recursive`, `audit:railway`, `audit:full` -> `scripts/continuous-audit.js`
- `audit:python`, `audit:python:fix` -> `daemon-python/scripts/continuous_audit.py`
- `sync:auto` -> `scripts/auto-sync-watcher.js`

The legacy root probe command was retired because it exposed credential prefixes
and depended on a missing test file. Use the focused validation commands
documented for the subsystem you changed; use `npm run validate:railway` for the
local, non-deploying Railway configuration check.

`self-test` and `daily-summary` use the compiled command entry points under
`dist/core/commands/` and therefore require a successful build. They execute
application diagnostic or summary behavior and are not substitutes for
read-only build and test validation.
`sync:fix` accepts its flag but does not currently apply a fix. `sync:setup`
writes Git hooks and may create local tooling directories; it is not a read-only
validation command.

## Troubleshooting
- Script not found: confirm exact script name in this folder.
- Permission issues: run PowerShell/Bash with appropriate execution policy and permissions.
- Backend script failures: verify backend URL and auth secret env variables.

## References
- `../package.json`
- `../docs/RAILWAY_DEPLOYMENT.md`
- `../docs/CI_CD.md`
