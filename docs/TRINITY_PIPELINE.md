# Trinity Pipeline

## Overview
The Trinity pipeline is the main AI writing path in this codebase. It accepts prompt-shaped writing work, rejects control-plane leakage, runs the multi-stage ARCANOS reasoning flow, and returns a structured `TrinityResult`.

Current entrypoints:
- Private ChatGPT Core: `coreAsk` on `POST /chatgpt/core/mcp`, with owned continuation through `getCoreJobResult`.
- Protected GPT Action gateway: `POST /gpt-access/jobs/create` in `src/routes/gpt-access.ts`
- Canonical writing plane: `POST /gpt/:gptId` in `src/routes/gptRouter.ts`
- Canonical generation facade: `src/core/logic/trinityGenerationFacade.ts` (`runTrinityGenerationFacade`)
- Backward-compatible writing facade: `src/core/logic/trinityWritingPipeline.ts` (`runTrinityWritingPipeline`)
- Low-level engine: `src/core/logic/trinity.ts` (`runThroughBrain`)

Use the integration's [documented backend surface](CUSTOM_GPTS.md) for protected calls. Use the [GPT Access control plane](gpt-access-gateway.md) for its authenticated job, runtime, worker, and queue operations. Private Core offers its own scoped aggregate tool, `inspectCoreDiagnostics`. [Private Core resource](ARCANOS_MCP_SERVER.md#private-core-resource)

Send operator utterances such as "check on the workers" to authenticated `POST /gpt-access/dispatch/run`. The gateway validates the `DispatchPlan` against registered actions, applies confidence and scope policy, and requires confirmation where applicable. The public writing route rejects control-plane requests. Advisory, review, explanation, and planning requests remain eligible for writing. [GPT Access dispatch](gpt-access-gateway.md#natural-language-dispatch)

## Final Execution Flow
Generic GPT Access async Trinity execution follows this path:

1. A protected caller sends `POST /gpt-access/jobs/create` with bearer auth.
   - Required scope: `jobs.create`.
   - Request body fields: `gptId`, `task`, optional `input`, optional `context`, optional `maxOutputTokens`, optional `idempotencyKey`.
   - The gateway rejects unsafe fields such as token, auth, SQL, command, shell, proxy, endpoint, and raw secret-like keys.

2. `createGptAccessAiJob` validates and normalizes the request.
   - It resolves the `gptId` through the GPT module registry.
   - It builds an async GPT body with `action: "query"`, `prompt: task`, `executionMode: "async"`, and a sanitized payload.
   - It stores a `gpt` job with `findOrCreateGptJob`.
   - It returns `202` with `jobId`, `traceId`, `status`, and `resultEndpoint: "/gpt-access/jobs/result"`.

3. The worker process claims the durable job from the database.
   - Entry command: `npm run start:worker` locally, or `ARCANOS_PROCESS_KIND=worker` through the Railway launcher.
   - Worker code: `src/workers/jobRunner.ts`.
   - The worker calls `routeGptRequest(...)` in-process. It does not make an HTTP request back through `/gpt/:gptId`.

4. The GPT dispatcher resolves the module and action.
   - Registry source: `src/platform/runtime/gptRouterConfig.ts`.
   - Core GPT IDs: `arcanos-core`, `core`, and `arcanos-daemon`.
   - Core module: `src/services/arcanos-core.ts` (`ARCANOS:CORE`, default action `query`).

5. `ARCANOS:CORE` invokes the Trinity writing facade.
   - `runArcanosCoreQuery(...)` normalizes prompt/session options, applies route and pipeline timeouts, and calls `runTrinityWritingPipeline(...)`.
   - Background jobs use the background timeout profile and pass `__arcanosExecutionMode: "background"` internally.
   - Where enabled for this compatibility path, Core can try a bounded degraded authority call after a pipeline timeout and mark a static timeout response as fallback.

6. `runTrinityWritingPipeline(...)` enforces the writing-plane boundary.
   - It classifies input with `classifyWritingPlaneInput(...)`.
   - Non-writing/control requests throw `TrinityControlLeakError` before the low-level engine runs.
   - Valid writing requests are logged with `sourceEndpoint` and passed to `runThroughBrain(...)`.
   - Successful writing results are stamped with `meta.pipeline: "trinity"`, `meta.bypass: false`, `meta.sourceEndpoint`, and `meta.classification: "writing"`.

7. `runThroughBrain(...)` selects a direct answer or runs intake, structured reasoning, applicable CLEAR and reflection, and final synthesis. See [stage routing](#tiering-and-guardrails).

8. The worker stores the terminal job output.
   - A completed job records a stored terminal answer. Semantic acceptance requires checking the answer against the request and its evidence.
   - Protected callers read it with `POST /gpt-access/jobs/result`.
   - Public writing jobs and supported bridge jobs use the separate [capability-bound jobs API](API.md#gpt-async-contract).

Private Core MCP queues a separate principal-bound job and runs the Core writing
pipeline on the worker after decrypting the request and resolving any owned
session context. Reasoning receives the complete audit-safe original request
alongside the intake framing. When CLEAR runs, it reviews the draft and ledger
against that request. The compact ledger omits detailed reasoning fields.
Final synthesis is instructed to answer each material question and identify
requested facts the supplied evidence leaves unresolved. Both honesty passes
can preserve a status and observations attributed to the same submitted
historical snapshot, along with bounded verification limits. The worker rejects
timeout, dry-run, fallback, blank, and oversized results before sealing the
terminal answer. Clients continue the
accepted job only through `getCoreJobResult`. [Private Core resource](ARCANOS_MCP_SERVER.md#private-core-resource)

### Claim scope in final review

Both honesty passes check the proposed answer against the same capability
flags and evidence for the request. The final authority still writes the
answer. The checks distinguish instructions, descriptions and conditional
examples from assertions of completed work. They inspect a normalized copy
and keep the original presentation when it passes.

Both reviews distinguish action verbs in prose from words in HTTP and HTTPS
destinations. For example, a link to a release article can contain `update`
without claiming that the assistant changed anything. Linked words stay in
their sentence for review, and link titles are also checked. Evidence matching
uses the original segment. Gaming still checks the original citation number
and destination against the selected sources and validates the associated
gameplay claims.

A verified tool tag can support a matching action or observation only with
the corresponding capability. The comparison retains the target, version,
environment and command arguments. It recognizes bounded equivalent wording
such as “ran” and “executed” and checks for conflicting results. A category
match alone supplies no authority. Permission to analyze provided data
cannot establish an independent live check. A rejected domain claim stays
rejected even if a tag repeats it.

Separately attributable claims can survive the removal of a sibling, with
their own citations and limitations. Ambiguous continuations stay together.
The existing coverage, structured output and complete selection requirements
still apply. These deterministic rules cover bounded English constructions
and normalize Unicode presentation for comparison. They cannot establish
arbitrary paraphrase equivalence or verify the underlying tool invocation.

### Core authority output policy

Private Core jobs with GPT-6.2 Sol primary reasoning and GPT-6.1 Sol final
authority use `core-authority-output/v1` for supported explained requests.
The bounded inputs are scored candidate comparisons with costs, supplied
check reports with a requested duration, and explicitly historical runtime
observations. Core reads the complete recognized evidence region, derives
comparison results and information gaps, and builds a request-scoped catalog.
The existing final authority call returns a closed set of claim references.
Core checks every required reference against the catalog before rendering
natural language. Source values and verification limits come from the validated
catalog. Either honesty pass or final output safety can still withhold delivery.
Unsupported request shapes and ordinary direct answers continue through their
existing paths. The internal policy leaves `arcanos-behavior/v1` and public
domain output contracts intact.

### Gameplay evidence in Gaming

The grounded Gaming workflow supplies Trinity with the original question,
screened tentative intent, and CLEAR-approved evidence as distinct inputs.
The existing final authority and honesty passes check the evidence-bound
answer. The structured claims path can deliver supported claims with a visible
limitation when other details are withheld or extraction is partial. Required
coverage, citation binding and the source checks still apply. Invalid claim
bindings, material source contradictions or missing required support can
withhold the whole answer. This enforcement covers the claim forms the code
can evaluate, with no guarantee that every possible hallucination is detected.

Grounded semantic v2 guide requests for named objectives and mechanic
functions can use a private `gaming_gameplay_selection_v1` final response.
It reuses the publisher selector's closed `claims` array and its existing
final model call. The reasoning stage receives the original question,
tentative frontend data and selected passages. Its draft goes to the final
stage alongside a separate untrusted catalog of eligible facts.

The final model chooses complete facts for each original requirement.
The server checks the selection, builds the cited text from the retained
instructions and effects, and checks coverage again. Both ordinary honesty
passes must preserve the entire answer. The pipeline compares it with the
approved rendering before adding server-owned notices and binding the response.
This path cannot invoke the publisher reviewer, add live verification
capabilities, or send a rejected answer to the frontend. The internal flag
is `GAMING_GAMEPLAY_SELECTION`. See [Gaming guide assistance](GAMING_GUIDE_ASSISTANCE.md#selecting-complete-gameplay-claims).

### Publisher evidence in Gaming

An explained Gaming patch report can pass a backend-only function to the
two final honesty reviews. It checks a single cited statement against the
[selected evidence](GAMING_GUIDE_ASSISTANCE.md), including the release,
article, platform and time limit. A match supports that publisher report.
It does not grant live access, confirm a player’s installed version or prove
that ARCANOS performed an action. The function stays outside model messages,
MCP input and reasoning tags. Unsupported siblings can be removed independently.
Only a backend decision covering a complete fix and its immediately adjacent
cited explanation lets the two sentences stay together. A statement of what
the excerpt leaves open or what the assistant cannot independently verify
can remain as a limitation. It supplies no authority or question coverage.
The reviewer treats a standalone Markdown heading such as `### Release details` as
a list boundary. It grants no authority to an assertion in that heading.
When a sibling is removed, surviving nested items keep their indentation
and existing markers. The remaining text must still pass the normal integrity
and coverage checks.

For an eligible current publisher report, the same Gaming final stage may
return a strict `gaming_patch_selection_v1` object. Its only field, `claims`,
contains IDs from the request's catalog. The backend checks membership and
freshness, reconstructs the citations and labels the selected source excerpts
before the two reviews. `GAMING_PATCH_SELECTION` records this rendering in
the internal audit flags. The model's selection and the reviewed player text
are distinct artifacts. Neither gives Trinity a live verification capability.
Invalid selections and any removal of a selected fact stop delivery.
For prose, a paragraph's trailing references can be attached to earlier
independently supported statements on that line. A numbered bibliography
cannot supply proof and the MCP response carries the backend source list.

For an authorized isolated test, the [private replay helper](../scripts/gaming-honesty-replay.mjs)
attaches to the test harness’s existing in-process observation points. Build
the packages and the backend first. In a newly reviewed probe, create one
observer per run with an absolute private parent directory outside the checkout,
an explicit byte limit up to 262,144 and the harness’s known sensitive values.
Register its watches before dispatch, route observation events through it first,
and call its finish method in cleanup even when delivery fails. The
[synthetic test](../scripts/gaming-honesty-replay.test.mjs) exercises this interface.

Only the receipt status and digest may leave the private harness. The owner-only
file at `private-gaming-honesty/honesty-diagnostics.json` contains the model
answer before review and after each pass, removed units, rule IDs, capabilities,
evidence fingerprints and downstream claim results. Sensitive or oversized
captures are withheld. Use a separate fresh directory for each rehearsal and
live run. The operator must delete the private file by the recorded 24-hour
deadline. There is no automatic cleanup or production logging switch.

## Required Environment
Use placeholders in docs, scripts, and tickets. Never paste real bearer tokens, OpenAI keys, Railway tokens, cookies, database URLs, or passwords.

| Variable | Required for | Notes |
| --- | --- | --- |
| `ARCANOS_GPT_ACCESS_TOKEN` | Generic protected `/gpt-access/*` operations | Store only in the runtime environment or generic GPT Action auth field. Public OpenAPI metadata needs no bearer; dedicated Booker, Gaming source, and local-agent executor operations use their own credentials. |
| `ARCANOS_GPT_ACCESS_SCOPES` | `/gpt-access/jobs/create` | Must explicitly include `jobs.create`; include `jobs.result` for result polling. |
| `OPENAI_API_KEY` | Live Trinity output and worker execution | The config layer also supports fallback key names documented in `CONFIGURATION.md`, but `OPENAI_API_KEY` is the preferred operator setting. |
| Executing service's selected authority | Authoritative final and recovery calls | Configure a valid legacy fine-tune alias or explicitly enable GPT-6.1 Sol with `arcanos-behavior/v1`. See [model configuration and precedence](CONFIGURATION.md#default-model-resolution-order). |
| `DATABASE_URL` or complete `PG*` set | Durable GPT jobs and worker queue | Web and worker services must point at the same database. |
| `ARCANOS_PROCESS_KIND` | Railway launcher | Set `web` on the API service and `worker` on the worker service. Omit for direct local `npm start` / `npm run start:worker`. |
| `PORT` | Local API process | Railway injects `PORT`; do not hard-code it in Railway Variables. |
| `JOB_WORKER_ID` | Optional worker identity | Defaults to `async-queue`. |
| `JOB_WORKER_CONCURRENCY` | Optional worker parallelism | Defaults to `1`; one process can run multiple queue-consumer slots. |
| `WORKER_TRINITY_RUNTIME_BUDGET_MS` | Optional worker Trinity guardrail | Defaults to `420000`. |
| `WORKER_TRINITY_STAGE_TIMEOUT_MS` | Optional worker Trinity stage guardrail | Defaults to `180000`. |
| `ARCANOS_CORE_BACKGROUND_HANDLER_TIMEOUT_MS` | Optional background core timeout tuning | Defaults to the background profile in `src/services/arcanos-core.ts`. |
| `ARCANOS_CORE_BACKGROUND_PIPELINE_TIMEOUT_MS` | Optional background Trinity timeout tuning | Defaults to `120000`, clamped by code. |
| `TRINITY_DAG_GPT_ACCESS_ENABLED` | Optional DAG worker routing toggle | If unset, auto-enables only when worker slots exceed `DAG_MAX_CONCURRENT_NODES`; unsafe forced routing fails clearly. Queued DAG node prompts use `src/services/trinity/adapter.ts` to create/poll Arcanos core jobs through GPT Access. |
| `GPT_MODULE_MAP` | Optional registry override | Defaults come from definitions in the explicit module catalog. Overrides cannot register service files or expose GPT Access-only modules. |

## Triggering Trinity
Protected GPT Action or operator flow:

```bash
curl -sS -X POST "$ARCANOS_BASE_URL/gpt-access/jobs/create" \
  -H "Authorization: Bearer $ARCANOS_GPT_ACCESS_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "gptId": "arcanos-core",
    "task": "Draft a concise release note for the latest completed backend change.",
    "input": {
      "audience": "operators",
      "format": "markdown"
    },
    "maxOutputTokens": 1200
  }'
```

Then poll through the protected result endpoint:

```bash
curl -sS -X POST "$ARCANOS_BASE_URL/gpt-access/jobs/result" \
  -H "Authorization: Bearer $ARCANOS_GPT_ACCESS_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"jobId":"<job-id-from-create-response>"}'
```

Public writing-plane flow:

```bash
curl -sS -X POST "$ARCANOS_BASE_URL/gpt/arcanos-core" \
  -H "Content-Type: application/json" \
  -d '{"action":"query","prompt":"Draft a concise release note."}'
```

Use the public flow for module-bound writing. Use the scoped GPT Access routes
for operator diagnostics and GPT Access job continuation. Private Core uses
`coreAsk` and `getCoreJobResult` on its own MCP resource.
[Private Core resource](ARCANOS_MCP_SERVER.md#private-core-resource)

## Isolated Tutor instructional verification

The isolated ChatGPT Tutor path sets the server-owned `tutor-math-v1` policy in
`tutor-logic.ts`. `deriveTrinityOutputControls` retains it only for
`sourceEndpoint: 'tutor.pipeline'`; prompts and tool arguments cannot select it.
Both the direct-answer and full Trinity paths pass the same policy to the first
honesty filter and the subsequent honesty/minimalism filter.

Within this policy, learner-directed local calculations are instructions, not
claims that the backend performed live verification. The shared classifier
recognizes check/verify imperatives and learner questions, then consumes their
complete mathematical object or method. Mathematical relations, substitution,
arithmetic operands and local learner work can be composed; every additional
clause must also be local. Parsing is bounded, and unknown constructions retain
the normal honesty checks. Completed verification, external/current context and
backend/storage actions remain excluded. This exception suppresses only the
lexical check/verify trigger; it grants no capability or execution authority.

For example, `Can you check the equality by cross-multiplying?` and
`Check your answer by substituting x = 3 into 2x + 3 = 9.` survive both passes.
`I checked the answer.`, `Check the value of my portfolio.` and
`Check your equation by updating your password.` do not qualify. Generic ARCANOS
callers retain their own rules, see [Short answers](#short-answers-and-requested-wording).

Honesty cleanup transforms segments within existing lines. Replacing or removing
a caveat preserves the remaining numbered lines, bullets and paragraph breaks;
the existing logical grouping of detached numbered markers is retained so an
unsupported item cannot lose its list context. This change adds no sentence
truncation or repair of model prose. Existing explicit word-budget compression is
unchanged and remains outside the layout guarantee. An untouched Tutor answer
retains its presentation through the first pass.

The production motivation is the [post-#1510 acceptance evidence](https://github.com/pbjustin/Arcanos/blob/68bd5eeebf63f637ccd743110d81da5cce1b1991/docs/chatgpt-migration/TUTOR_RUNTIME_ACCEPTANCE.md):
raw A/C/D contained inappropriate honesty limitations, while multiline B passed.
The regression fixtures supply compliant synthetic provider candidates to the
actual isolated Tutor pipeline with mocked provider/storage dependencies. These
fixtures demonstrate deterministic post-processing damage before the repair;
they are not captured production pre-filter provider text or live acceptance.
Fresh authenticated acceptance remains necessary after an approved deployment.

## Short answers and requested wording

The mid layer (`src/services/midLayerTranslator.ts`) removes system text and
adjusts tone. It treats introductory wording conservatively.

- A removable lead such as `Here is your plan:` names a recognized format
  and ends on the same line. A name, a recommendation or an ambiguous lead
  stays, even in lowercase. Core keeps attribution to supplied evidence.
  The formatter leaves list items and standalone labels intact. A quoted
  heading or a heading inside fenced code cannot delimit the answer.
- Paragraphs, list indentation, Markdown line breaks and fenced code retain
  their spacing. Only a bare greeting triggers shortening. A request as short
  as `Hi, summarize?` gets a full answer.

Both honesty passes distinguish requested titles and instructions from reports.
A short wording request can disambiguate `check`, `confirm` or `update` only
when the whole review unit fits a title or an instruction. For example,
`Fern Check: Time to give Fern some water.` is an instruction. A conditional
instruction must also have an instructional conclusion. A hyphenated claim
cannot stand in for a single title word, and a possible result such as
`Failed Check` keeps the ordinary review. Some unfamiliar paraphrases may
therefore be withheld.

The original text goes to the external-state, action and evidence checks.
`Order Check: your order ships today.` and `Payment Check: you owe $700.`
still require evidence. A title cannot support a separate assertion. A short
offer such as `Want me to write the message too?` can propose more wording.
An additional storage action keeps its own review. Gaming evidence and the
Tutor instructional policy retain their separate rules.

## Tutor caveat admission after PR #1511

This section records the historical post-#1511 observation and repair. The
[Tutor handoff](chatgpt-migration/TUTOR_MIGRATION.md) records the later
infrastructure merge and remaining product acceptance gates.

The post-#1511 production evidence separates four raw MCP attempts: A failed
with AUTH before execution; B passed with an actual newline; C timed out without
an answer; D returned the live-access caveat and only two numbered steps. Only D
is fresh direct backend formatting evidence. Same-invocation raw ChatGPT payloads
were unavailable, so displayed responses do not establish backend causality.
These are reported observations from the prior rollout, not live calls performed
for this repair. The original pre-honesty provider candidate for D was not
captured; constructed candidates below are not reconstructions of that text.

The isolated Tutor execution uses the direct-answer path:

```text
user request -> Tutor prompt construction -> writing facade -> model candidate
 -> first honesty review -> direct-answer reasoningHonesty admission
 -> honesty/minimalism -> direct output contract -> Tutor answer -> HRC
```

The default Tutor prompts and local A/C/D requests do not trigger the independent
external-request predicate. The first deterministic error occurs when the first
honesty review treats an entire numbered item as a single speech act. For example,
`3. Substitute x = 3 into the equation. Check your work.` contains a local learner
instruction, but the item does not begin with that instruction. The old guard
therefore removed the whole item as `live_verification`. Direct-answer admission
then turned that generic category into `partial_refusal`, a blocked subtask to
verify current external state, and the exact live-access caveat. The second pass
could not recover the removed step. PR #1511 tested a single Check-prefixed
sentence in step three, so it did not exercise this review-unit mismatch.

The first guard now evaluates existing sentence units when admitting the Tutor
exception. It reuses the unchanged local-math grammar and retains the whole-item
veto for completed verification, external/current context and backend/storage
actions. Output lines are never split or rebuilt for this classification. All
verification sentences in the item must qualify. Generic callers retain their
original review behavior and limitations.

The internal `prepareTrinityDirectAnswerHonesty` seam is used by the real executor
and by tests. It exposes bounded rule identifiers to tests, alongside the existing
first-pass result and refusal state; it adds no public fields or production logs.
Tutor admission distinguishes unsupported verification from evidence of an
external subject. Completed or unrecognized nonexternal verification remains
blocked with a neutral qualification, without inventing external-state subtasks.
Actual external requests/claims and backend actions retain their limitations.
The later limitation normalizer and required-caveat insertion honor admitted
state; this repair changes its causes, rather than deleting a final string.

| Constructed diagnostic fixture | Before | After |
| --- | --- | --- |
| A: two sentences with a local check | local instruction; answer; no caveat | unchanged |
| C: equality plus learner cross-multiplication question | local instruction; answer; no caveat | unchanged |
| D: three numbered items, with explanation then check in item three | unsupported verification; live_verification; partial_refusal; external caveat; item removed | local instruction; answer; empty blocked subtasks/caveats; all three lines preserved |
| Completed local verification claim | blocked, with external-state caveat | still blocked, with neutral qualification |

A diagnostic-only extraction, before the behavior repair, produced 82 passing
cases and the expected D failure. The repaired path also runs through the real
Tutor/Trinity/HRC orchestration with synthetic provider transport and forbidden or
mocked storage. It does not grant capabilities, select a policy from user input,
or change OAuth, tool schemas, providers, timeouts, retries or legacy routes.

This is not general sentence-count or step-count enforcement. A clean two-step
provider candidate remains two steps; missing content is not fabricated. The
existing conservative grammar still rejects unknown instruction constructions.
The generic topic-based request predicate also retains ambiguous cues such as
`moves`; this separate language-classification limitation is not evidence about
the captured production D request. Auth recurrence and the timeout are separate
reliability observations, outside this repair.

The repair ran without live Tutor calls, deployment, OAuth changes, or
migration. At that checkpoint, the proposed next approval covered a controlled
worker-first code rollout and one raw MCP and one ChatGPT attempt for each of
A, C, and D. The proposed test preserved raw payloads separately from their
same-invocation displayed answers and left B outside the retest unless schema
or input handling changed. That proposal described a validation plan at the
time. Current operations use the [Railway deployment procedures](RAILWAY_DEPLOYMENT.md)
and [Tutor product acceptance gates](chatgpt-migration/TUTOR_MIGRATION.md#retained-tutor-product-follow-ups).

## Verification
Focused test suites:

```bash
node scripts/run-jest.mjs --testPathPatterns=gpt-access-gateway --coverage=false
node scripts/run-jest.mjs --testPathPatterns=trinity-writing-pipeline --coverage=false
node scripts/run-jest.mjs --testPathPatterns=worker-trinity-pipeline --coverage=false
node scripts/run-jest.mjs --testPathPatterns=trinity-status-service --coverage=false
```

Runtime wiring checks:

```bash
curl -sS "$ARCANOS_BASE_URL/healthz"
curl -sS "$ARCANOS_BASE_URL/trinity/status"
curl -sS "$ARCANOS_BASE_URL/gpt-access/health" -H "Authorization: Bearer $ARCANOS_GPT_ACCESS_TOKEN"
curl -sS "$ARCANOS_BASE_URL/gpt-access/status" -H "Authorization: Bearer $ARCANOS_GPT_ACCESS_TOKEN"
curl -sS "$ARCANOS_BASE_URL/gpt-access/workers/status" -H "Authorization: Bearer $ARCANOS_GPT_ACCESS_TOKEN"
```

Expected signals:
- `/gpt-access/health` returns `ok: true` when auth is configured and valid.
- `/gpt-access/jobs/create` returns `202` with a UUID-like `jobId`.
- Worker logs show `gpt.job.started`, `gpt.dispatch.plan`, `[core] before trinity.query`, `trinity.entry`, and eventually `gpt.job.completed` for successful jobs.
- `/gpt-access/jobs/result` returns queued/running state until the worker stores a terminal result.
- `/trinity/status` returns a `no-store` aggregate worker-health projection with normalized runtime, worker, queue, and memory states, counts, and timestamps. It does not publish worker/job identifiers, recent failures, bindings, or effective timeout limits.

## Tiering and Guardrails
Tier detection is implemented in `src/core/logic/trinityTier.ts`.

Tier detection uses the lowercased prompt with whitespace collapsed:
- `critical`: prompt length >= 500 and at least 2 complexity keywords
- `complex`: prompt length >= 300 or at least 1 complexity keyword
- `simple`: otherwise

The primary structured stage maps each UTAL tier to the configured model's
request and provider effort. With GPT-6.2 Sol selected, UTAL also recognizes
concise race-condition, lock-order inversion, and write-skew analysis as
complex. Switching back to GPT-6.1 Sol restores the previous tier detection
for those prompts.

| UTAL tier | GPT-6.1 Sol request → provider | GPT-6.2 Sol request → provider |
| --- | --- | --- |
| Simple | `none` → `low` | `low` → `low` |
| Complex | `low` → `low` | `medium` → `medium` |
| Critical | `medium` → `medium` | `high` → `high` |

The [model configuration](CONFIGURATION.md#trinity-and-clear-model-lanes) owns
the selectors, validation, behavioral profile, and rollback controls.

1. Preflight establishes the audit-safe request, context, UTAL tier, runtime
   budget, and output controls. Eligible direct-answer requests use the
   selected authority without intake, structured reasoning, CLEAR, or
   reflection. Direct routing can follow an explicit preference, a short
   eligible informational prompt, or trusted caller/runtime policy.
2. Full execution starts with Luna intake. The intake frame organizes the task.
   Intake validation fallback retains the Luna role. The primary reasoner
   returns schema-validated structured output with the tier's effort.
3. When a reasoning ledger is available, routine CLEAR normally reviews it
   before critical-tier reflection. A low score can rerun a complex job once
   as critical if time remains. This rerun still uses routine CLEAR. Explicit
   internal audit escalation selects Sol for that audit call. Gaming's
   server-owned presentation path skips the separate answer audit.
4. Critical-tier reflection uses the GPT-6.1 Sol reasoning helper. A returned
   critique is passed into final synthesis.
5. The final stage uses the executing service's selected authority. Complex
   and critical tiers or an upstream fallback flag select the final-escalation
   role, which resolves to the same authority. Bounded timeout recovery and
   eligible structural continuation also retain that authority.
6. Trinity checks provider completion before output can be delivered, then
   applies the caller's structured validator or presentation and honesty
   controls. These controls enforce evidence and capability boundaries, remove
   unsupported claims, and preserve relevant qualifications. Token accounting,
   audit-safe checks, lineage, and any permitted memory or telemetry effects
   follow the pipeline.

The 4,096-token [final provider allowance](CONFIGURATION.md#model-capability-contract)
applies only to the full final stage of a complex or critical explained private
Core MCP job. Simple finals use 1,000. Direct-answer and recovery calls retain
their own limits. Caller-visible output controls, deadlines, and
[provider admission](ARCHITECTURE.md#dual-lane-routing) still apply. An incomplete
final cannot become a completed answer.

Injection guard:
- If prompt includes forbidden phrases such as `set tier to`, tier is forced to `simple`.

Core guardrails:
- Per-tier semaphore in `src/core/logic/trinityGuards.ts`
- Watchdog timeout
- Baseline direct-answer provider cap of 1,200 tokens (`TRINITY_HARD_TOKEN_CAP`), with bounded caller-specific overrides from trusted code
- Structured reasoning Responses cap (`TRINITY_REASONING_MAX_OUTPUT_TOKENS`, strict positive base-10 integers clamped to `16`-`8000`, default `8000`, including hidden reasoning tokens)
- Structured reasoning stage timeout (`TRINITY_REASONING_STAGE_TIMEOUT_MS`, default `20000`, clamped to remaining request/runtime budget)
- Session token auditor
- Retry lineage guard
- Downgrade and telemetry logging

Structured Responses usage is captured before parsing. Session accounting therefore includes billed reasoning usage even when capped output is incomplete or the result is refused, malformed, or schema-invalid. Successful session/telemetry totals aggregate all three stages, while the public `meta.tokens` field remains final-stage-only for compatibility.

DAG execution uses a separate, attempt-local provider collector. `DAGResult.metrics.attemptTokenUsage` contains the sum of known provider tokens observed during that attempt, including intake, reasoning, final, and any repair or fallback calls. It survives failures and cancellation when usage was received. GPT Access child jobs add `dagAttemptUsage` (aggregate provider tokens) to their existing result envelope; the parent imports it once at terminal observation. A child failure with known usage is returned to the parent before retrying so the DAG budget can govern the next attempt. Usage unavailable before a timeout, cancellation, or provider failure remains unknown.

The orchestrator charges each terminal queue attempt once, before retry or descendant admission. A completed result remains completed even if it exhausts the cap; subsequent work is blocked by the existing budget guard. Invalid provider accounting remains non-retryable across child-job persistence even when no valid token count was observed; unknown usage stays absent. Explicit aggregate zero is valid. Old queue records without the new metric retain the legacy `tokenUsage`/output-metadata fallback; it is never added to an explicit aggregate. Public `meta.tokens`, cumulative session counters, and worker-wide provider reservations keep their existing meanings. The metric and child-envelope additions use existing JSON persistence and require no database migration.

[`dag-accounting-e2e.test.ts`](../tests/dag-accounting-e2e.test.ts) connects synthetic SDK responses through the claimed child worker, terminal persistence, GPT Access projection, parent task runner, and orchestrator. It proves aggregate 107 versus public final-stage 7, retry totals 27 + 43, malformed usage, and retry/descendant budget denial. Normal Jest uses synthetic SQL; the required PostgreSQL job executes the same cases with real child/parent claims and JSONB. The separate [`dag-token-accounting.pg18.integration.test.ts`](../tests/integration/dag-token-accounting.pg18.integration.test.ts) adds real queue polling and cancellation readback. Both use the guarded disposable target documented in [CI/CD](CI_CD.md); provider responses, dispatch, and background lifecycle remain controlled fixtures rather than live-service evidence. The [Railway preview accounting proof](RAILWAY_DEPLOYMENT.md) separately executes the pinned collector and child-envelope components before sealed web readiness succeeds, using the additive `dag-token-accounting/v1` header. It preserves the passive worker and does not replace the real worker/SQL tests.

Failed SDK transport responses are inspected for explicit usage before an internal retry can discard them. Inspection is limited to 64 KiB of JSON and 250 ms, honors cancellation, and does not consume the SDK's response stream. Unavailable or incomplete usage remains unknown. The child wire field `dagAttemptUsage` survives existing GPT Access credential redaction; public token metadata remains subject to that unchanged redaction policy. Existing presentation-based API token projections are not redefined by the new internal budget accounting.

Worker guardrails:
- Runtime budget: `WORKER_TRINITY_RUNTIME_BUDGET_MS`
- Stage timeout: `WORKER_TRINITY_STAGE_TIMEOUT_MS`
- Planner retries and timeout: `PLANNER_MAX_RETRIES`, `PLANNER_RETRY_BACKOFF_MS`, `PLANNER_TIMEOUT_MS`

## Output Contract
`TrinityResult` is defined in `src/core/logic/trinityTypes.ts` and includes:
- `result`
- `activeModel`, `gpt5Model`, `routingStages`
- `fallbackFlag` and `fallbackSummary`
- `auditSafe`
- `memoryContext`
- `taskLineage.requestId`
- `meta`
- optional `dryRunPreview`, `tierInfo`, `guardInfo`, timeout/degraded metadata

Treat completed output as degraded when any of these are present:
- `fallbackFlag === true`
- `timeoutKind === "pipeline_timeout"`
- `activeModel` contains `static-timeout-fallback`
- `auditSafe.auditFlags` contains `CORE_PIPELINE_TIMEOUT_FALLBACK`

Successful writing/generation output must include this invariant in `meta`:

```json
{
  "pipeline": "trinity",
  "bypass": false,
  "sourceEndpoint": "<caller>",
  "classification": "writing"
}
```

The invariant is applied by `applyTrinityGenerationInvariant(...)` in `src/core/logic/trinityGenerationFacade.ts`. Callers should preserve it when adapting older response envelopes.

### Ordered-list integrity

Trinity checks each Markdown ordered list independently. A heading, separate
paragraph, HTML comment or other sibling block ends a list. Blank lines alone
can separate items in a loose list. Children have their own numbering, even
when the first child follows a bullet on the same line. The parent sequence
resumes on dedent, including after an unclosed code fence inside an item.
Quoted examples, comments and code blocks do not supply list items.

An ordered list may increment from its starting value or use `1.` for every
item. A gap, an empty marker or a restart inside an ascending list fails
with `broken_numbering`. An explicit item count still applies to the total
number of top-level items. Nested items cannot fill a missing outer step.
Validation preserves the original text. Where bounded repair is already
enabled, it can change only the affected ordinals within a broken list.

The [numbering tests](../tests/trinityHonesty.test.ts) cover these boundaries.
The [signed Gaming test](../tests/gaming-guide-answer-delivery.integration.test.ts)
checks both acceptance and withholding through the MCP response.

## Writing and Control Boundaries
Writing/generation requests must enter the generation facade. Current writing-plane callers include:
- Private Core `coreAsk` queued execution via the protected Core worker path
- `/gpt-access/jobs/create` queued GPT execution via `src/workers/jobRunner.ts`
- `/gpt/:gptId` module dispatch, fast path, and direct `query_and_wait`
- `/brain` legacy ask-compatible generation paths when `ASK_ROUTE_MODE=compat`
- `/arcanos-pipeline`
- `/api/openai/prompt`
- Research/web search/RAG synthesis, secure reasoning, tutor/gaming/booker generation, CEF AI prompt execution, image prompt enhancement, reusable-code generation, AFOL, GPT sync, and simulation completion

These control-plane routes must not enter Trinity:
- Generic MCP job/status and control tools under `/mcp`, and private Core diagnostics and job-result tools under `/chatgpt/core/mcp`
- `/status`
- `/healthz`
- `/workers/status`
- `/worker-helper/health`
- `/gpt-access/status`
- `/gpt-access/jobs/result`
- `/trinity/status`

Legacy ask tool runtimes, daemon tools, DAG tooling, worker status tools, HRC scoring, memory validation, audit-safe mode interpretation, auto-heal planning, daily summaries, self-improve patch proposal generation, idle/provider probes, vision, embeddings, simulation streaming compatibility, and adapter wrappers are intentionally outside the writing facade because they are control/evaluation/infrastructure paths, non-text-generation SDK boundaries, or stream transports Trinity does not yet expose. They must not be exposed as arbitrary user writing routes, and they must not call back through `/gpt/:gptId`.

Backend text-generation/evaluation paths outside the writing facade still use
the shared model policy for their server-owned role. Embeddings and media retain
separate selectors. Standalone `workers/` and `arcanos-ai-runtime/` packages,
portable `src/runtime/`, and Python clients retain their independent documented
transport configuration. Model selection does not grant a plugin additional
scopes or bypass existing credentials and execution gates.

Raw SDK calls are allowed only at these boundaries:
- OpenAI adapter and shared OpenAI service helpers (`src/core/adapters/openai.adapter.ts`, `src/services/openai/*`, `src/services/openaiClient.ts`)
- Embeddings, vision, and image generation SDK surfaces where the operation is not text writing
- Simulation streaming requests while Trinity exposes only completed `TrinityResult` generation
- Control/evaluation utilities listed above
- Standalone `workers/` package OpenAI handler and SDK wrapper, which are separate worker-package infrastructure; backend GPT jobs use `src/workers/jobRunner.ts` and the Trinity worker path

## Related Routes
- `POST /gpt-access/jobs/create`: protected async Trinity/GPT job creation.
- `POST /gpt-access/jobs/result`: protected job result lookup.
- `GET /gpt-access/workers/status`: protected, detailed worker status.
- `GET /gpt-access/worker-helper/health`: protected, detailed worker helper health.
- `GET /trinity/status`: public `no-store` aggregate worker-health projection.
- `POST /gpt/:gptId`: canonical writing plane.
- `GET /jobs/:id`, `GET /jobs/:id/result`, `GET /jobs/:id/stream`:
  canonical capability-bound, `no-store` reads for public `gpt` and `ask`
  jobs. Send the creation response's `jobReadToken` only as
  `x-arcanos-job-read-token`.

## Legacy Notes
- `GET|POST /brain` is a legacy ask-compatible route and returns `410 Gone` unless `ASK_ROUTE_MODE=compat`.
- `POST /arcanos-pipeline` is a legacy compatibility route, but its text generation now enters the Trinity generation facade.
- System operations must not be sent through the writing pipeline.
