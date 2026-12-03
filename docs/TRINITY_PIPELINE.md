# Trinity Pipeline

## Overview
The Trinity pipeline is the main AI writing path in this codebase. It accepts prompt-shaped writing work, rejects control-plane leakage, runs the multi-stage ARCANOS reasoning flow, and returns a structured `TrinityResult`.

Current entrypoints:
- Protected GPT Action gateway: `POST /gpt-access/jobs/create` in `src/routes/gpt-access.ts`
- Canonical writing plane: `POST /gpt/:gptId` in `src/routes/gptRouter.ts`
- Canonical generation facade: `src/core/logic/trinityGenerationFacade.ts` (`runTrinityGenerationFacade`)
- Backward-compatible writing facade: `src/core/logic/trinityWritingPipeline.ts` (`runTrinityWritingPipeline`)
- Low-level engine: `src/core/logic/trinity.ts` (`runThroughBrain`)

Use `/gpt-access/*` for protected backend calls from Custom GPTs and operator integrations. Do not route job result lookup, worker status, queue inspection, MCP diagnostics, or runtime inspection through `/gpt/:gptId`.

ARCANOS AI treats explicit backend-operator language as control-plane work. When `ARCANOS:CORE` receives commands such as "what is wrong with the backend?", "check on the workers", or "what is going on with the queue?", it routes them through GPT Access natural-language dispatch before Trinity writing. Advisory, recommendation, review, explanation, planning, architecture, design, and "how should I..." prompts remain in the Trinity writing path unless they contain explicit inspect/status/diagnose/control intent. The dispatch path produces a strict `DispatchPlan`, applies registered-action validation, risk-aware confidence policy, scopes, allowlists, and confirmation gates, then runs only existing `/gpt-access/*` runners. Privileged plans return confirmation state instead of executing from the writing path.

## Final Execution Flow
Protected async Trinity execution follows this path:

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
   - If the primary pipeline times out, the core module may try a bounded degraded direct-answer path and then a static timeout fallback. Those fallbacks are marked in the returned `TrinityResult`.

6. `runTrinityWritingPipeline(...)` enforces the writing-plane boundary.
   - It classifies input with `classifyWritingPlaneInput(...)`.
   - Non-writing/control requests throw `TrinityControlLeakError` before the low-level engine runs.
   - Valid writing requests are logged with `sourceEndpoint` and passed to `runThroughBrain(...)`.
   - Successful writing results are stamped with `meta.pipeline: "trinity"`, `meta.bypass: false`, `meta.sourceEndpoint`, and `meta.classification: "writing"`.

7. `runThroughBrain(...)` runs the Trinity stages.
   - Pre-flight: request ID, tier detection, audit-safe config, memory context, guardrails, and runtime budget.
   - Stage 1: ARCANOS intake.
   - Stage 2: GPT reasoning. Private Core MCP jobs supply the audit-safe original request alongside the intake framing. The original request supplies the user’s facts and constraints. Intake helps organize the task.
   - Stage 2.5: critical-tier reflection when applicable.
   - Stage 3: ARCANOS final synthesis. For private Core MCP jobs, the authority checks proposed limitations against the original request and distinguishes reported evidence from independent verification. Output enforcement can preserve a grouped historical status when the status and every observation match the same historical block in the submitted request. It also preserves explicit verification limits about the supplied observations and current state.
   - Post-processing: mid-layer cleanup, audit-safe validation, memory pattern storage, lineage logging, token accounting, and telemetry.

8. The worker stores the terminal job output.
   - A completed job records a stored terminal answer. Semantic acceptance requires checking the answer against the request and its evidence.
   - Protected callers read it with `POST /gpt-access/jobs/result`.
   - Internal/non-protected clients may also use the canonical jobs API when appropriate.

## Required Environment
Use placeholders in docs, scripts, and tickets. Never paste real bearer tokens, OpenAI keys, Railway tokens, cookies, database URLs, or passwords.

| Variable | Required for | Notes |
| --- | --- | --- |
| `ARCANOS_GPT_ACCESS_TOKEN` | Generic protected `/gpt-access/*` operations | Store only in the runtime environment or generic GPT Action auth field. Public OpenAPI metadata needs no bearer; dedicated Booker, Gaming source, and local-agent executor operations use their own credentials. |
| `ARCANOS_GPT_ACCESS_SCOPES` | `/gpt-access/jobs/create` | Must explicitly include `jobs.create`; include `jobs.result` for result polling. |
| `OPENAI_API_KEY` | Live Trinity output and worker execution | The config layer also supports fallback key names documented in `CONFIGURATION.md`, but `OPENAI_API_KEY` is the preferred operator setting. |
| One fine-tune authority alias | Every authoritative final/recovery call | Existing alias order is `FINETUNED_MODEL_ID`, `RAILWAY_FINETUNED_MODEL_ID`, `FINE_TUNED_MODEL_ID`, `AI_MODEL`, `OPENAI_MODEL`, `RAILWAY_OPENAI_MODEL`. Retain each executing service's configured identity; missing or non-`ft:` authority fails safely. |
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

Internal writing-plane flow:

```bash
curl -sS -X POST "$ARCANOS_BASE_URL/gpt/arcanos-core" \
  -H "Content-Type: application/json" \
  -d '{"action":"query","prompt":"Draft a concise release note."}'
```

Use the internal flow only for the public writing plane. Protected backend diagnostics, async job creation, worker status, queue inspection, and job-result reads belong under `/gpt-access/*` or direct control endpoints.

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
callers retain their existing honesty rules.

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

## Tutor caveat admission after PR #1511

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

No live Tutor calls, deployment, OAuth changes or migration occurred for this
repair. After review and CI, the next separate approval is merge plus a controlled
code-only worker-first production rollout, freshly reconfirming compatible
rollback baselines and the deployed revision. Stop on rollout failure; do not
retry automatically. Then authorize one raw MCP A/C/D attempt and one ChatGPT
A/C/D attempt (maximum six Tutor invocations, no retries), preserving each raw
payload separately from its same-invocation displayed answer. Do not retest B
unless schema/input handling changes.
Follow the maintained [Railway deployment procedures](RAILWAY_DEPLOYMENT.md).
[Migration PR #1509](https://github.com/pbjustin/Arcanos/pull/1509) remains separate
and blocked; baseline capture may continue, and migration needs owner approval.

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

Tier detection logic:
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

Backend modules share the generative role policy. Intake and routine CLEAR use
`gpt-6-luna`. Explicit internal audit escalation and critical reflection use
`gpt-6.1-sol`. Final, direct-answer, and recovery paths resolve the executing
service's selected authority. This is the configured fine-tune by default or
GPT-6.1 Sol with the behavioral profile when replacement authority is enabled.
Intake validation fallback retains the Luna role. An unavailable authority
rejects generation before transport.

`TRINITY_PRIMARY_REASONING_MODEL` selects the primary reasoner. The backend
controls all other role assignments and ignores the retired lane overrides.
Trusted explicit model parameters must match the role's resolved model, including
`directAnswerModelOverride`; conflicts reject before transport. Compatibility
`setDefaultModel()` validates authority without caching a replacement. CLEAR and
Gaming CLEAR retain the single-call internal escalation seam; automatic audit
escalation stays disabled. See [model policy and rollout gates](CONFIGURATION.md#trinity-and-clear-model-lanes).

All existing caps, schema validators, cancellation and runtime/stage budgets
remain in force. Web and worker fine-tune identities remain service-configured
and may differ. This source policy does not change Railway values or authorize
provider calls; PR1517 deployment remains held, with drain/migration and runtime
configuration reconciliation separate from code readiness.

Injection guard:
- If prompt includes forbidden phrases such as `set tier to`, tier is forced to `simple`.

Core guardrails:
- Per-tier semaphore in `src/core/logic/trinityGuards.ts`
- Watchdog timeout
- Visible/direct-answer hard token cap (`TRINITY_HARD_TOKEN_CAP`)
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

## Writing and Control Boundaries
Writing/generation requests must enter the generation facade. Current writing-plane callers include:
- `/gpt-access/jobs/create` queued GPT execution via `src/workers/jobRunner.ts`
- `/gpt/:gptId` module dispatch, fast path, and direct `query_and_wait`
- `/brain` legacy ask-compatible generation paths when `ASK_ROUTE_MODE=compat`
- `/arcanos-pipeline`
- `/api/openai/prompt`
- Research/web search/RAG synthesis, secure reasoning, tutor/gaming/booker generation, CEF AI prompt execution, image prompt enhancement, reusable-code generation, AFOL, GPT sync, and simulation completion

These control-plane routes must not enter Trinity:
- `/mcp`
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
