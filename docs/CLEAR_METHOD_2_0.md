# CLEAR Method 2.0

## Overview
CLEAR Method 2.0 is Arcanos' governance-scoring framework for plan safety and operational quality. It evaluates plans across five principles and produces a deterministic decision (`allow`, `confirm`, or `block`) that downstream routes can enforce. The implementation is centered on `src/services/clear2.ts` and is consumed by plan creation, plan execution rechecks, and dedicated CLEAR endpoints. (`src/services/clear2.ts`) (`src/routes/plans.ts`) (`src/routes/clear.ts`)

The five CLEAR dimensions are:
- **C — Clarity**
- **L — Leverage**
- **E — Efficiency**
- **A — Alignment**
- **R — Resilience** (`src/services/clear2.ts`)

### Backstage Booker generation use

Backstage Booker's ordinary `generateBooking` path, including generation used
by `generateBookingWithHRC`, receives a mandatory server-owned CLEAR quality
policy. The model silently drafts the booking, reviews Clarity, Leverage,
Efficiency, Alignment, and Resilience, revises weak areas, and returns only the
final booking or review. The same policy remains present on the existing
max-output compact retry. This is a generation instruction, not the ActionPlan
CLEAR 2.0 scorer: it returns no score or `allow`/`confirm`/`block` decision,
enforces no quality threshold, creates no ActionPlan, adds no separate booking
generation call, and does not persist or independently verify roster/canon
truth. Exact-literal shortcuts still bypass model generation.
(`src/services/backstageBookerClear.ts`) (`src/services/backstage-booker.ts`)

## Scoring Model

### 1) Principle scoring
`computeClear2PrincipleScores` calculates each principle score from plan signals (action structure, confidence, rollback presence, capability/agent context), then clamps scores to `[0,1]`. (`src/services/clear2.ts`)

### 2) Composite score
`computeClear2CompositeScore` applies normalized weights to principle scores and returns a rounded composite score (3 decimal places). (`src/services/clear2.ts`)

Default weights:
- clarity: `0.25`
- leverage: `0.15`
- efficiency: `0.20`
- alignment: `0.20`
- resilience: `0.20` (`src/services/clear2.ts`)

### 3) Decision thresholds
`evaluateClear2Decision` maps composite score to decision:
- `overall >= 0.70` → `allow`
- `0.40 <= overall < 0.70` → `confirm`
- `overall < 0.40` → `block` (`src/services/clear2.ts`) (`src/services/clear2.ts`)

These thresholds apply to a valid evaluation. Missing evaluation/decision data
is indeterminate; malformed or contradictory scores are invalid. Neither is a
zero score or an ordinary `block` verdict. `src/services/clearDecision.ts`
(`interpretClear2Outcome`, `CLEAR_PUBLIC_ERRORS`) defines the fail-closed
unavailable/invalid result categories. See the
[CLEAR decision contract](security/clear-decision-contract.md).

## How CLEAR 2.0 is used for auditing

There are two related auditing paths in Arcanos:

1. **Plan governance auditing (CLEAR 2.0)**
   - CLEAR 2.0 results are attached to each ActionPlan at creation time.
   - Decision and score are persisted and logged, making plan lifecycle transitions auditable (`planned`, `awaiting_confirmation`, `approved`, `blocked`, etc.). (`src/stores/actionPlanStore.ts`) (`src/stores/actionPlanStore.ts`)

2. **Feedback auditing (`/audit`) with CLEAR scorecards**
   - The reinforcement audit endpoint (`POST /audit`) validates inbound payloads, normalizes score scales, creates an audit record, and attempts external delivery.
   - This path uses scorecard-style CLEAR payload parsing (`scores`, composite/status) and includes explicit `//audit` annotations for branch assumptions and failure handling. (`src/routes/reinforcement.ts`) (`src/services/audit.ts`) (`src/services/clearScorecard.ts`)

In short: CLEAR 2.0 governs **execution gating** for plans, while `/audit` governs **feedback ingestion and traceability** for reinforcement loops.

## How CLEAR 2.0 is used in the codebase

### Route-level usage
- `POST /plans` creates plans and stores CLEAR 2.0 results via store logic.
- `POST /plans/:planId/approve` refuses approval when decision is `block`.
- `POST /plans/:planId/execute` re-runs CLEAR checks before execution and can auto-block if recheck fails.
- `POST /clear/evaluate` evaluates a payload without creating a plan.
- `GET /clear/:planId` fetches a persisted CLEAR score. (`src/routes/plans.ts`) (`src/routes/clear.ts`)

### Store-level usage
- `createPlan` computes CLEAR 2.0, persists the score, and derives initial plan status from decision.
- Status transitions remain constrained by decision (for example, blocked plans cannot be approved). (`src/stores/actionPlanStore.ts`) (`src/stores/actionPlanStore.ts`)

### Mounting and availability
- CLEAR routes are mounted in the global route registry alongside plans and agents routes.
- Feature flags (`enableActionPlans`, `enableClear2`) gate availability in route handlers. (`src/routes/register.ts`) (`src/routes/plans.ts`) (`src/routes/clear.ts`)

Plan routes require the role-specific ActionPlan authentication boundary. Stored
`GET /clear/:planId` scores require a requester or operator, the current execution
realm, and requester ownership when applicable; they are not public reads.
`POST /clear/evaluate` is a separate non-persisting scoring route and does not
grant execution authority. A score or plan approval alone does not bypass the
[execution ownership contract](security/action-plan-execution-ownership-contract.md).
(`src/routes/clear.ts`, `src/routes/plans.ts`)

## How CLEAR is used in the Trinity pipeline

Trinity can run a separate model-based CLEAR review of the structured reasoning
ledger before reflection and final synthesis. A low routine score can escalate
one complex run to critical within its time budget. This review has no
ActionPlan decision or execution authority. ActionPlan routes apply the
deterministic CLEAR 2.0 scorer at their own workflow boundary.
[Trinity stages](TRINITY_PIPELINE.md#tiering-and-guardrails)

Operationally, this separation provides:
- **Reasoning and synthesis in Trinity** (intake → structured reasoning → applicable CLEAR and reflection → authority synthesis).
- **Execution-governance in CLEAR** (score, threshold decision, approval/block enforcement).
- **Audit traceability in reinforcement endpoints** (`/audit`) for post-execution feedback loops. (`src/core/logic/trinity.ts`) (`src/routes/reinforcement.ts`)

## Typical end-to-end flow
1. A client or upstream system generates a plan payload.
2. `POST /plans` stores the plan with a CLEAR 2.0 score and decision.
3. If decision is `confirm`, a human confirmation step can approve it.
4. `POST /plans/:planId/execute` re-validates capabilities and rechecks CLEAR before dispatch.
5. `POST /audit` can later register outcome feedback and forward CLEAR feedback externally for reinforcement analysis. (`src/routes/plans.ts`) (`src/stores/actionPlanStore.ts`) (`src/routes/reinforcement.ts`)

## Related files
- `src/services/clear2.ts`
- `src/routes/clear.ts`
- `src/routes/plans.ts`
- `src/stores/actionPlanStore.ts`
- `src/services/audit.ts`
- `src/services/clearScorecard.ts`
- `src/services/backstageBookerClear.ts`
- `src/core/logic/trinity.ts`

