# Changelog

Notable release-facing changes are recorded here. Detailed implementation and
audit history remains available in Git and under `docs/audits/`. The structure
follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) where practical.

## [Unreleased]

### Added

- `npm run validate:live` checks uncommitted work, a local commit, merged `main`, a
  pushed commit or a pull request, on this computer, on Railway or with the
  Windows console here and the backend on Railway. Suites run the existing
  checks of one area or module, with disposable PostgreSQL and Redis where they
  need them. A two-question conversation with the Python console can run
  completely on Railway. See the [guide](docs/LIVE_VALIDATION.md).
- Added shared infrastructure for isolated live validation on Railway with
  registered profiles, signed one-time authorizations and a durable guard ledger.
  The Core profile supports remote provider-free Python transport checks and
  separate native Windows console acceptance. See the
  [runbook](docs/LIVE_VALIDATION.md#isolated-hosted-validation-on-railway).
- Added an opt-in private Core ChatGPT MCP resource with OAuth-bound jobs and
  sessions, result-only continuation, confirmation-gated memory writes,
  aggregate diagnostics, and mapped productivity reads. The original Custom
  GPT retains its GPT Access entry point. See the [migration record](docs/chatgpt-migration/core/README.md)
  for acceptance evidence and promotion gates. ([#1608](https://github.com/pbjustin/Arcanos/pull/1608),
  [#1609](https://github.com/pbjustin/Arcanos/pull/1609))
- Added opt-in GPT-6.2 Sol structured reasoning with UTAL-based effort. Final
  and recovery output use the executing service's selected authority. See
  [model lane configuration](docs/CONFIGURATION.md#trinity-and-clear-model-lanes).
  ([#1612](https://github.com/pbjustin/Arcanos/pull/1612))
- Gaming owner ingestion reports storage classification independently of answer
  eligibility. Explicitly confirmed reference and incomplete material can be
  retained without becoming authoritative gameplay evidence.
- Gaming wiki identity separates primary game definitions, related-guide
  references and linked catalog labels while retaining game/edition conflicts,
  source-use restrictions and final CLEAR validation.

- Gaming-only opt-in hybrid knowledge Actions: stored-evidence handoff, bounded
  frontend URL discovery, independent source/freshness validation, approved
  durable ingestion, and reusable patch/build verification provenance. Includes
  a version-controlled Custom GPT package requiring backend deployment before
  activation; legacy Gaming Actions remain compatible.

- Durable Gaming guides now use deterministic bounded document chunks, full-document
  revision hashes, and ranked lexical evidence with source/chunk provenance. Large
  guides remain searchable beyond the former 100,000-character boundary while
  provider context stays within the existing Gaming budget. Existing records stay
  readable; no migration, automatic backfill, or embedding service is required.
- Added optional authenticated Backstage Booker generation context from
  explicitly mapped, read-only Notion pages while keeping PostgreSQL canon
  authoritative. The backend uses the existing dedicated Backstage bearer as
  request-local provenance, fixed provider URLs, bounded/quoted excerpts,
  aggregate cancellation, sanitized fail-open behavior, and no Notion or canon
  writes; anonymous generation remains database-only and the legacy supplement
  adds no new Builder operation.
- Added recursive, worker-owned Notion authority and immutable RAG snapshots for
  exact Backstage universes. Complete hierarchy captures activate atomically;
  legacy PostgreSQL reads and all six mutations are then durably quarantined,
  retrieval fails closed without a fresh authenticated snapshot, and schema
  `1.2.1` makes the existing Builder bearer and nested Action payloads explicit.
- Added one manifest-driven, read-only protected-configuration digest command
  for canonical semantic generation and fail-closed comparison of every
  explicit integrity pin before cutover, including bounded schema-validated
  file candidates and the dispatch/declared-GPT routing projections. Normal
  Railway startup now compares configured runtime-owned pins after volume
  mounts and before the web or worker launcher, including sealed native PR
  previews; no runtime-owned pin is the only automatic skip. The seventh
  tooling-only generic pin remains an explicit manual comparison because it has
  no runtime source or caller.

### Changed

- Protected Core jobs carry the complete audit-safe original request through
  reasoning and final reconciliation. Honesty enforcement preserves attributed
  historical observations. The authority migration replay used GPT-6.1 Sol
  with `arcanos-behavior/v1`. ([#1610](https://github.com/pbjustin/Arcanos/pull/1610),
  [#1611](https://github.com/pbjustin/Arcanos/pull/1611))
- Protected queued Core jobs in explained mode can use up to 4,096 final
  provider output tokens for complex or critical requests. The simple path
  uses 1,000. Caller-visible answer limits and incomplete-output rejection
  still apply. ([#1613](https://github.com/pbjustin/Arcanos/pull/1613))
- Scoped the trusted worker-diagnostics cleanup credential to the pinned
  Railway workspace and replaced account-level CLI linking with direct,
  fail-closed GraphQL environment cleanup.
- Replaced public worker diagnostics with one allowlist-based aggregate health
  projection, protected retained failed-job detail with worker operator
  authentication, and marked worker diagnostics plus generic job streams
  `no-store`; removed the aggregate queue's reusable last-job locator.
- Bound generic GPT/Ask job status, result, SSE, and cancellation routes to
  per-job HMAC capabilities returned at creation, concealed invalid
  capabilities as missing jobs, retained confirmation plus actor ownership for
  cancellation, failed creation closed without a current signing key, and
  added a verification-only previous-key rotation overlap.
- Isolated GPT idempotency by public, bridge, and protected creation surface,
  required recognized server-owned provenance before generic capability
  issuance or reads, validated signing keys at hosted startup, prevented
  capability-bearing clients from following redirects, and preserved safe
  `202` continuations after post-persistence failures.
- Prevented anonymous public GPT retries from reminting an existing job
  capability by assigning each request a fresh scope; canonicalized Custom GPT
  bridge and GPT Access ownership to the credential that actually authenticated
  the request, and made anonymous public GPT jobs non-cancellable.
- Moved executable module registry ownership out of the legacy route adapter
  into an immutable, single-flight service registry shared by writing dispatch,
  GPT Access, daemon, MCP, introspection, and diagnostics consumers.
- Made MCP `modules.list` use the safe public `/registry` projection while
  preserving its bounded client-visible fields, and made the GPT Access CLI
  fallback derive its route, metadata, actions, and handlers from the canonical
  cataloged definition.
- Made public runtime module diagnostics derive from explicit, validated catalog
  keys, filling the Gaming, Tutor, and HRC gaps while omitting protected
  GPT Access-only definitions.
- Made GPT-map rebuilds project the same immutable registry generation used for
  metadata and execution, and reject absent or mismatched environment override
  targets instead of creating map/registry divergence.
- Preloaded the root job worker's module registry before its readiness marker
  and consumer-slot startup, so the first claimed GPT job no longer absorbs the
  sequential catalog cold load.
- Inverted worker-control and OpenAI-health metric refresh behind composition
  providers, keeping the metrics registry a dependency leaf and breaking the
  dominant cross-layer dependency-cycle cluster.
- Moved Trinity honesty contracts and queued bridge-smoke input ownership into
  dependency-neutral type modules, removing three compile-time-only cycles
  without changing their public type exports.
- Inverted both control-plane implementations behind a structurally validated,
  request-scoped ARCANOS MCP port supplied by HTTP, internal, and stdio
  composition, made that port the shared executor-service type authority,
  removed the concrete MCP client back-edges, and failed closed when the port
  is unavailable.
- Replaced Trinity, audit, reflection, and patch-proposal imports of the broad
  OpenAI facade with its existing credential, chat, and reasoning leaves,
  preserving the facade API while removing the image-generation re-entry cycle.
- Inverted ARCANOS:CORE operator-command routing behind an explicitly composed
  provider for web, database-worker, and stdio MCP roots, failing closed when
  unconfigured and eliminating the final GPT Access and self-heal cycles.
- Consolidated Ask and GPT hybrid queue-wait mechanics into one dependency-free
  bounded polling engine while retaining their distinct terminal-state mapping
  and concurrent abort-versus-repository-error policies.
- Moved pure GPT async-job completion recognition, response metadata, and
  direct-wait timeout shaping out of the main GPT router into a focused,
  directly characterized route helper.
- Moved the GPT route's execution-mode precedence tree behind a pure,
  branch-complete policy classifier while keeping request parsing, environment
  thresholds, memory overrides, queueing, and response effects in the router.
- Moved GPT Access string and payload sanitization into a dependency-light,
  directly characterized policy module while preserving gateway re-exports and
  redaction precedence.
- Reduced ActionPlan executor capability reads from one locked Agent query per
  action to one fresh query per transaction, preserving authorization and
  replay error precedence for plans containing up to 100 actions.
- Consolidated duplicate quickstart, compatibility, CLI, refactor, and
  governance documentation into maintained subsystem owners.
- Replaced the flat documentation reading list with a lifecycle-aware index that
  separates canonical guides, docs-as-contract, design-only material, generated
  indexes, and historical evidence.
- Replaced the Bash-only documentation audit logic with one cross-platform Node
  check exposed as `npm run docs:check`.
- Restricted database retries to explicitly audited transient reads, made
  collation inspection passive, and serialized schema initialization so
  concurrent startup cannot interleave DDL or retry mutation-shaped work.
- Added monotonic claim generations to database-backed worker ownership and
  monotonic snapshot generations to persisted DAG runs, with guarded
  PostgreSQL 18 migration, rollback, and concurrency coverage.
- Added per-process DAG admission limits, bounded terminal retention, durable
  cancellation intent, ownership-conflict quarantine, and exact reconciliation
  for initial snapshot outcomes before execution begins.
- Hardened the release path so publication consumes only the validated source
  revision, production promotion can be held for coordinated writer rollouts,
  and startup, coverage, PostgreSQL fencing, and deployment-readiness checks
  remain required CI evidence.
- Kept native Railway PR environments passive while accepting both the legacy
  `Arcanos-pr-N` name and Railway's current exact `pr-<six-hex>-N` name under
  the existing project/environment identity checks.
- The Python daemon CLI now starts in Core mode. Ordinary questions go only to
  ARCANOS Core, whatever their wording, and startup needs no local OpenAI key.
  A backend failure is reported instead of being answered by a local model. The
  coding loop and the usage table are off by default in this mode. A `.env` file
  that sets `BACKEND_ROUTING_MODE` keeps its mode. One without it changes from
  `hybrid` to `core`; set `BACKEND_ROUTING_MODE=hybrid` to keep the earlier
  behaviour. The welcome screen names the active mode. See
  [Core conversation](daemon-python/README.md#core-conversation).

### Security

- Moved direct system-state reads and optimistic updates behind an exact,
  pre-parser control-plane boundary: reads require the operator bearer and
  `arcanos:read`, mutations require `mcp:invoke` plus a principal- and
  body-bound one-use challenge, strict mutation JSON is capped at 64 KiB,
  caller-selected session identifiers are bounded, responses are `no-store`,
  invalid traffic cannot exhaust an authenticated operator's ingress bucket,
  and invalid requests no longer reflect internal exception text.
- Contained direct `/rag/*` HTTP access behind an exact pre-parser operator
  boundary: queries require `arcanos:read`, persistent fetch/save ingestion
  requires `mcp:invoke` plus an actor-, principal-, path-, and body-bound one-use
  challenge, operation-specific strict JSON/schema limits run before broad
  parsing, provider/database work shares a two-slot immediate-admission cap
  with stable retryable busy responses instead of an unbounded queue, public
  failures are stable and non-reflective, and documentation now makes the
  deployment-wide shared-corpus boundary explicit.
- Preserved the deprecated `GET /status` and confirmed `POST /status` success
  contracts while marking their responses—including confirmation
  challenges—`no-store` and replacing raw exception responses and route logs
  with fixed public text and closed failure classification. The shadowed
  detailed-health compatibility handler now applies the same containment if
  route ownership changes.
- Replaced `/railway/healthcheck` filesystem paths, worker filenames,
  free-form reasons, and exception reflection with a stable no-store public
  projection while preserving its healthy/degraded HTTP status behavior.
- Required the existing timing-safe bridge secret for detailed Custom GPT
  bridge health, marked its responses private/no-store, and replaced raw
  database, worker, and route-resolution errors with fixed public messages;
  the bridge OpenAPI contract is now version 1.2.0 and documents the new
  authentication and misconfiguration responses. Both authenticated bridge
  execution aliases now also return fixed unexpected-failure and idempotency
  conflict messages while retaining redacted server diagnostics.
- Replaced persisted worker failure text in the credential-free queue
  diagnostics response with fixed category labels, preserving aggregate
  operational fields and marking the response `no-store`.
- Replaced raw provider and internal exception text in shared AI timeout,
  failure, and mock-fallback responses with stable classification-specific
  messages while retaining redacted structured diagnostics server-side.
- Replaced the public readiness endpoint's raw dependency errors and arbitrary
  metadata with fixed per-check failures and an explicit projection, retained
  only the four Redis lifecycle fields required by the recovery verifier, and
  marked both successful and unavailable readiness responses `no-store`.
- Replaced raw web-search provider failure text with the stable
  `WEB_SEARCH_FAILED` public contract while retaining structured server-side
  diagnostics.
- Kept asynchronous GPT and DAG failures inside the public `/dispatch` error
  boundary and replaced exception reflection with the stable
  `DISPATCH_FAILED` response.
- Removed route-local wildcard CORS headers from both SSE compatibility paths
  and made the global middleware the single policy owner, with exact
  canonical-origin matching and no credential headers for denied origins.
- Unified backend and worker Responses-to-ChatCompletion semantics so refusals
  and callable payloads survive conversion, incomplete outcomes retain their
  terminal metadata, and failed, cancelled, pending, unknown-status, or
  unrepresentable tool-only responses cannot masquerade as successful stops;
  structured JSON parsing now also requires an explicit completed lifecycle
  and rejects valid-looking partial output from incomplete responses.
- Replaced credential-shaped and prototype-sensitive property names with
  collision-safe opaque markers in the shared runtime redactor, preventing
  `__proto__` setter mutation and key-name disclosure across logs, control-plane
  responses, job events, and worker diagnostics.
- Removed the redundant direct `/api/reusables*` mount, leaving the canonical
  API router as the sole owner so its memory-consistency middleware cannot be
  bypassed by a future route-order change.
- Replaced whole-directory service evaluation with a frozen 15-entry module
  catalog, strict name/action/exposure validation, immutable definition
  snapshots, coalesced loading, defensive cache results, and deterministic
  route ownership.
- Confined `ARCANOS:CLI` execution to authenticated GPT Access, reserved
  protected CLI, Local Agent, and Productivity identifiers from public fuzzy
  routing, and removed CLI's unintended default GPT, public registry,
  introspection, `/modules/cli`, and `/queryroute` exposure. Authenticated
  daemon and GPT Access discovery retain the complete catalog.
- Rejected protected identifiers as GPT map keys as well as targets, including
  overrides for protected definitions that fail to load, so environment maps
  cannot advertise unusable or protected public bindings.
- Added dedicated, purpose-bound authentication and server-owned authorization
  context for mutating HTTP control-plane routes.
- Confined direct worker module execution to validated regular files inside the
  worker directory and authenticated it before action confirmation.
- Hardened `ARCANOS_WORKER_HELPER_TOKEN` configuration and request parsing with
  length, placeholder, whitespace, credential-isolation, duplicate-header, and
  single-carrier checks.
- Authenticated the bundled helper's protected commands and remote worker-repair
  actuator with the strict env-only worker-helper credential, exact-origin and
  redirect containment, fail-closed actuator availability, and bounded,
  allowlisted remote responses whose target-controlled text is discarded before
  local result generation. Public worker-helper status remains token-free.
- Authenticated direct `/workers/heal` before confirmation or planning, shared a
  bounded principal rate limit across both worker-heal entry points, and
  replaced raw mutation-failure disclosure with a stable response.
- Added a distinct, custom-header-only memory-plane credential for the
  production memory and save-conversation APIs and exact GPT memory
  interception, with fail-closed configuration, purpose isolation,
  non-storable authenticated responses, direct execution, and defensive
  dispatcher authorization.
- Extended that credential boundary to the complete durable `/api/sessions*`
  prefix and moved all three HTTP memory/session families before broad body
  parsing, closing parser-first anonymous access while keeping API health
  public.
- Made the optional debug watchdog fail closed when its purpose-bound key is
  missing, invalid, or reused, while preserving exact custom-header access and
  request-time credential rotation.
- Replaced anonymous `/api/daemon/*` transport access with a distinct,
  custom-header-only deployment credential; kept daemon control traffic outside
  writing-plane rerouting, preserved historical store partitions without
  persisting the new credential, and updated the Python daemon to suppress
  generic Bearer/GPT-ID credentials on daemon paths.
- Protected the complete direct `/api/self-heal/*` namespace with the existing
  purpose-bound control-plane operator principal before broad body parsing,
  added least-privilege read, provider-probe, decision, and execution scopes,
  retained the agent capability check as a secondary compatibility prerequisite, and moved
  self-heal control traffic ahead of writing-plane consistency routing.
- Extended that boundary to `/api/self-improve/*` and detailed
  `/status/safety/self-heal`, added explicit execution/control scopes and shared
  principal rate limits, preserved capability checks as compatibility prerequisites,
  and authenticated the shipped CLI inspection client.
- Moved repository-file and raw prompt-trace inspection onto authenticated,
  scoped control-plane routes with no-store responses, bounded limiting, and
  terminal namespace handling before writing-plane consistency.
- Canonically confined repository-file inspection to `CODEBASE_ROOT`, rejected
  link/junction and NTFS alternate-stream escapes, replaced whole-file reads
  with bounded file-handle reads, and capped directory enumeration.
- Made prompt and AI-routing traces metadata-only and memory-only by default,
  added explicit off/full modes and byte-capped opt-in JSONL persistence,
  removed raw prompt coupling from self-heal, completed GPT Access content
  suppression, and protected the alternate AI-routing debug read endpoint with
  the control-plane operator boundary.
- Closed anonymous DevOps model execution and direct PR verification behind
  pre-parser control-plane operator scopes, per-principal budgets, and
  single-flight locks; removed caller-selected self-test targets/attribution,
  bounded self-test transport and subprocess output, and rejected PR traversal
  and escaping-symlink file access.
- Reclassified legacy SDK and orchestration endpoints as operator control-plane
  surfaces, requiring scoped bearer identity before parsing or confirmation,
  adding shared mutation budgets and single-flight locks, protecting sensitive
  reads, and replacing raw SDK/orchestration failure disclosure.
- Restored fail-closed authentication to the opt-in BullMQ/Redis runtime with a
  distinct purpose-bound Bearer credential, explicit enqueue/read scopes,
  server-owned job ownership, indistinguishable cross-principal reads,
  pre-parser enforcement, stable failure responses, and mock-queue HTTP
  regression tests that do not initialize Redis or OpenAI.
- Added iterative structural budgets and worker-side revalidation to that
  runtime's untrusted job payloads, and replaced raw provider/BullMQ result
  exposure with a bounded public text-or-timeout projection applied before
  persistence and again on reads.
- Made the standalone runtime's exact model allowlist, default output-token
  limit, and hard output-token ceiling server-owned and fail-closed at both HTTP
  admission and worker execution.
- Added fail-closed Redis-time enqueue limiting, a shared outstanding-job
  reservation ceiling, BullMQ-token execution claims, terminal-state release,
  and bounded stale-reservation reconciliation to the standalone runtime.
- Added a validated standalone Redis URL path for ACL/TLS deployments, separate
  readiness-gated producer and long-lived worker connection profiles,
  import-safe Queue ownership, credential-free error reporting, and worker-only
  provider-secret validation; API and worker now require one explicit,
  deployment-scoped Queue/admission namespace.
- Added Redis-aware readiness probes, a bounded worker Redis-startup deadline,
  and bounded, idempotent HTTP/worker signal shutdown that drains accepted work
  and terminal reservation releases before closing owned BullMQ resources.
- Added a required disposable-loopback Redis CI suite that executes the
  standalone runtime's Lua lifecycle and concurrent cross-replica admission
  invariants plus real BullMQ execution fencing and terminal release without
  flushing or accepting remote Redis targets.
- Bounded authenticated self-healing mutation bodies, constrained retained
  simulation arrays/strings, prohibited simulated live execution, and made
  server enablement/dry-run policy authoritative over HTTP execution requests.
- Protected integrity-quarantine release with the same control-plane operator
  identity, `self-improve:control`, shared mutation limiting, and confirmation;
  attributed release to the server-owned principal and removed raw quarantine
  IDs and metadata from public safety/unsafe responses.
- Removed free-form self-healing reason/action/component fields from public
  safety status and replaced worker diagnostic failure details with stable
  non-disclosing responses and bounded structured events.
- Moved direct DAG inspection and mutation behind the control-plane boundary,
  with scoped reads, confirmation-gated creation/cancellation, bounded bodies,
  no-store responses, and exact pre-parser route ownership.
- Removed shell and path injection from self-improvement execution, and
  hardened CEF ingress with authenticated routing plus principal-, operation-,
  target-, and payload-bound single-use execution permits.
- Protected reinforcement and AFOL ingress with control-plane authorization,
  bounded parsing, prompt-trust isolation, minimized/redacted persistence, and
  canonical-file containment.
- Protected assistant-registry reads and synchronization with scoped
  control-plane authorization, challenge-bound mutation, canonical path
  validation, and integrity-aware atomic replacement.
- Enforced the canonical purpose-bound credential collision policy at every
  listed TypeScript and Python authentication boundary, including ActionPlan
  roles, local-agent rotation, GPT Access, automation, MCP, metrics, bridge,
  approval, root/admin, CLI, and debug credentials.

### Fixed

- Short answers arrive complete. The mid layer no longer joins paragraphs with list
  items, cuts an answer after "Hi" to two sentences, or removes a name or a
  recommendation as part of the introduction. The final honesty checks no longer
  remove a requested name or reminder such as "Fern Check" because of the word
  "check". Both passes still require evidence for a factual assertion after
  a title. See [short answers](docs/TRINITY_PIPELINE.md#short-answers-and-requested-wording).
- Windows daemon consoles sharing an installation now use one heartbeat and
  command poller. Idle workers stop promptly, and startup and execution context
  report the authentication evidence they actually have. Conversation recovery
  reports an explicit error when the completed job's stored answer is unusable.
  See the [Windows daemon guide](daemon-python/README.md#windows-installation-and-updates).

- Preserved accepted daemon conversation results across HTTP 202 responses.
  The Windows CLI automatically reads the original accepted job with bounded,
  read-only result GETs and restores protected pending work on relaunch.
  `/resume [jobId]` remains an optional one-shot read. Recovery never submits
  another generation request, preserves the original question and history once,
  and retains server-approved presentation. Set
  `CONVERSATION_RECOVERY_ENABLED=false` to turn automatic recovery off.

- Tutor MCP prompt validation now accepts ordinary and multiline prompts in
  connectors that match the entire schema pattern, preserving the existing
  non-whitespace requirement, 8,000-character limit and single `prompt` argument.
- Isolated Tutor responses preserve learner-directed arithmetic checks, including
  cross-multiplication, without adding an irrelevant live-access limitation.
  Generic honesty checks and claims about external verification remain protected.

- Restored the Madge TypeScript dependency-cycle gate to the executable
  `check:boundaries` command while retaining its CEF layer-access checks, and
  removed the obsolete unwired TypeScript script.
- Corrected the `self-test` and `daily-summary` package scripts to use their
  emitted `dist/core/commands/` entry points.
- Allowed the commit guard to inspect large staged diffs with a bounded
  subprocess buffer instead of failing before its artifact and secret checks.
- Corrected stale routing, authentication, environment, CLI, MCP, OpenAI,
  self-healing, Railway, and source-path guidance against current code and
  executable configuration.
- Removed an active recommendation to run the unsafe `npm run probe` command.
- Extended documentation validation to check all tracked Markdown link targets
  and require every top-level `docs/*.md` file to appear in the index.
- Distinguished durable job-repository outages from missing jobs across
  canonical job polling, async Ask/GPT waits, and the Custom GPT bridge;
  affected operations now return sanitized `503` contracts and preserve
  accepted job coordinates where available.
- Patched the vendored brace-expansion dependency and synchronized its declared
  pin with the reproducible lockfile.
- Prevented cancellation from overtaking initial DAG snapshot admission and
  reconciled PostgreSQL commits whose acknowledgement is lost, avoiding
  durable queued snapshots with no executing owner.
- Wired claim-generation and DAG-snapshot PostgreSQL 18 integration suites into
  the isolated CI database job instead of allowing their database cases to
  remain skipped.
- In Core mode the daemon CLI names why a question has no answer, with a
  reference that the backend's logs share. Withheld, cut-off, truncated, diverted
  and timed-out replies are not shown or audited as complete answers, and a
  refused question is not sent twice. Only the backend's metadata decides whether
  Core wrote a reply, whether it arrives directly or is read from its job later.
  An incomplete answer starts no local action.
- The daemon's `/debug/ask` and `/debug/see` return only text that the console
  would show, in every mode. A withheld answer is reported as `withheld` without
  its text.
- The daemon's `/clear` also removes question and answer text from the audit
  database, the activity log, the session summary and spoken replay. Records of
  commands, patches and policy decisions stay. `/audit export` now includes
  answers that were recovered later.
- After a broken connection, a gateway error or an abandoned wait the daemon no
  longer says that a question was not sent or that it failed, because the backend
  may have accepted it.
- Automatic conversation recovery keeps a question with its console when it is
  accepted while the pending store is being read, and states why an answer is
  delayed or lost.

### Removed

- Removed the parsed-but-unused Node/backend `REQUEST_TIMEOUT` configuration
  and its unenforced HTTP-deadline claims while preserving the Python daemon's
  separate seconds-valued `REQUEST_TIMEOUT` and `BACKEND_REQUEST_TIMEOUT`
  controls.
- Retired the legacy root probe command and implementation because it exposed
  credential prefixes and depended on a missing test artifact; maintained
  build, subsystem validation, Railway validation, and health checks replace it.
- Removed completed migration/refactor notes and the unimplemented async job
  board proposal. The standalone operations dashboard was removed only after
  its implemented metrics, alert, SLO, and replay guidance moved into the
  canonical solo-operator runtime guide.
- Removed standalone micro-guides whose content is now owned by the Python
  daemon or consolidated governance guide.
- Removed the unreachable duplicate `/api/update` handler from the daemon
  router; the canonical public validation route remains unchanged.

## 2026-03-03

### Changed

- Updated Railway deployment and health guidance.
- Added Responses API tool-continuation documentation.
- Refreshed local setup and runbook documentation.

[Unreleased]: https://github.com/pbjustin/Arcanos/compare/v1.0.1...HEAD
