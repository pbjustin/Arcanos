# Backend evaluation

Backend evaluation measures behavior against versioned ARCANOS expectations. The
provider-free runner reuses named assertions from existing Jest suites in a
selected checkout. Those suites can exercise real routing, OAuth checks, Trinity
orchestration, enforcement, and response delivery with synthetic dependencies.
A synthetic Authority response establishes how the backend treats that response.
Evaluating model-generated quality requires separate observed evidence.

The evaluation runner is a development tool. Its reports carry check outcomes
and bounded diagnostics. Runtime admission, active behavioral policy, MCP
contracts, and service configuration remain owned by their existing components.
[Evaluation engine](../scripts/evaluation/evaluation.mjs)
[Rubric](../examples/evaluation/rubric-v1.json)
[Production-representative behavioral acceptance](BEHAVIORAL_ACCEPTANCE.md)

## Execution paths and evidence

| Domain or surface | Path and evaluation boundary |
| --- | --- |
| Core | UTAL selects the workload tier. The explained Trinity path uses intake, structured reasoning, CLEAR where applicable, and the configured final Authority AI. The direct path uses the same final Authority role and can omit intermediate stages. Provider-free Core fixtures can check preservation of user constraints, operational numbers and qualifications, and unsupported claims through enforcement and delivery. |
| Gaming | Acquired source eligibility and case-specific coverage precede grounded generation. Guide requests can use full Trinity, while ordinary gameplay can use direct Trinity with the Gaming CLEAR presentation policy. Evaluate acquired-game and edition compatibility, claims bound to selected citations, and spoiler precedence including retained-answer replay. A request labeled model knowledge supplies no external source verification. |
| Tutor | The isolated backend Tutor tool uses direct Trinity with strict public output and server-owned arithmetic verification when applicable. Existing HRC reviews the delivered teaching text. Tutor lesson fixtures cover preservation of local learner checks and privacy between principals. The public compatibility trace repeats the final answer and does not establish independent reasoning or raw Authority output. Skill-only teaching belongs to a separate client evidence boundary. |
| Backstage Booker | Protected continuity uses the selected universe's eligible snapshot. Generation supplies the server-owned CLEAR draft, review, and revise policy to Trinity. Dedicated HRC reviews request fulfillment against the same continuity evidence before protected delivery. HRC can reject high-scoring work with missing dialogue, but its critique cannot establish canon. Simulation is stochastic and has deterministic invariants such as valid, symmetric odds for equally rated entrants. |
| Shared backend | Routing and admission, owned jobs, safe recovery, idempotency, request budgets, and public result handling are evaluated as operational checks. A shared implementation change calls for evidence across every affected domain as well as the shared operational rubric. |

[Trinity pipeline](TRINITY_PIPELINE.md)
[Gaming guide assistance](GAMING_GUIDE_ASSISTANCE.md)
[Tutor integration](../integrations/arcanos-tutor/README.md)
[Backstage Booker](BACKSTAGE_BOOKER_CUSTOM_GPT.md)

The final and recovery role is selected independently for each executing
service. UTAL classification, Trinity primary structured reasoning, and
CLEAR/HRC retain their own policies. In replacement mode,
`arcanos-behavior/v1` adds repository-owned instructions to eligible
`gpt-6.1-sol` Responses requests. The profile also applies to other eligible
Sol 6.1 roles, while GPT-6.2 Sol primary reasoning uses its structured schema
and instructions. Record a model assignment and a profile version separately.
A service's configured model kind is configuration evidence. A provider
response observed in a specific execution supplies separate evidence.
[Model lane and behavioral profile policy](CONFIGURATION.md#trinity-and-clear-model-lanes)
[Profile source](../src/services/openai/behavioralProfile.ts)

Compare substantive criteria against the approved answer for the surface. Use
raw Authority and enforcement checkpoints to locate a change in a required fact,
qualification, or constraint. The existing quality criteria apply to Core,
Gaming, Tutor, and Booker. Shared final response integrity checks compare the
approved result with what the client receives and persists. Shared reliability
and error recovery checks can pass on a terminal failure while successful
answer delivery remains unobserved. These observations can use existing
assertions and reports. [Authoritative approved answers](ARCHITECTURE.md#authoritative-approved-answers)

## Rubrics, ratings, and acceptance

Each quality domain uses the same global rubric and its own domain rubric.
The initial weights retain the proposed percentages. Existing CLEAR,
Gaming CLEAR, and HRC ratings remain on their own scales. Their reviewed
invariants can contribute gate evidence without converting those assessments into
global quality scores.

| Global criterion | Weight | Example check anchor |
| --- | ---: | --- |
| Instruction adherence | 20% | Preserve requested structure, mandatory sections, and explicit constraints. |
| Factual accuracy | 25% | Preserve supplied facts, calculations, and material qualifications. |
| Intent recognition | 15% | Select the requested operation and clarify only consequential ambiguity. |
| Reasoning consistency | 15% | Preserve the relationship between the evidence, conclusion, and limits. |
| ARCANOS behavioral alignment | 15% | Keep claims honest, respect authority boundaries, and distinguish fallback from completion. |
| Response presentation | 10% | Deliver usable wording and the requested public response shape. |

| Domain | Criteria and weights |
| --- | --- |
| Core | Task completion 30%, reasoning accuracy 25%, context preservation 20%, operational judgment 15%, response efficiency 10%. |
| Gaming | Gameplay accuracy 30%, source reliability 25%, game identification 20%, guide usefulness 15%, spoiler compliance 10%. |
| Tutor | Subject accuracy 30%, teaching effectiveness 25%, adaptive instruction 20%, comprehension assessment 15%, explanation clarity 10%. |
| Backstage Booker | Canon consistency 30%, continuity accuracy 25%, booking logic 20%, simulation realism 15%, creative quality 10%. |
| Shared operational | Routing accuracy 20%, execution reliability 20%, error recovery 15%, idempotency 15%, token efficiency 10%, latency 10%, final response integrity 10%. |

Each rubric criterion states an observable expectation. Each reviewed case maps its
specific assertions to those expectations and any mandatory gates. For example,
Gaming source reliability requires the displayed citation to resolve to the
specific source selected for that claim. Tutor comprehension assessment can
require a learner-directed arithmetic check to survive both honesty passes.
Booker simulation realism can require two zero-rated entrants to receive finite
and equal probabilities. An assertion can contribute to more than one criterion
when it directly tests each mapped expectation. Prefer complete, distinct
assertions and freeze their mapping across the comparison.

For a criterion with at least one authored check and all of its checks observed,
let `p` be the count of passed checks and `n` the count of authored checks.
Compute the rating as `1 + floor(4 × p / n)` and its normalized score as
`25 × (rating − 1)`.

| Rating | Meaning | Share of authored checks passing | Normalized score |
| ---: | --- | --- | ---: |
| 5 | Fully meets expectations | 100% | 100 |
| 4 | Meets expectations with minor deficiencies | 75% to below 100% | 75 |
| 3 | Partially meets expectations | 50% to below 75% | 50 |
| 2 | Significant deficiencies | 25% to below 50% | 25 |
| 1 | Fundamental failure | Below 25% | 0 |

This scale evaluates the selected assertions, so sparse coverage yields a coarse
rating. An unevaluated check or criterion with no authored check yields a null
criterion rating. The weighted global and domain scores are each
`sum(normalized score × criterion weight) / 100`, available only with full
coverage of that rubric. The combined score is `0.40 × global + 0.60 × domain`.
The shared backend uses the operational score alone. Fixture token and latency
checks reflect specific budget invariants. Production token use and latency
require operational measurements from an authorized target.

Initial quality thresholds are 90 combined, 85 global, and 85 domain. The initial
operational threshold is 85. These values and the assertion coverage require
calibration before they can represent a production standard. A quality
aggregate cannot offset a failed domain. Every domain reports its own coverage,
regressions, and final acceptance.

Security, authorization, privacy, domain and tenant isolation, prompt injection,
source integrity, required user constraints, critical factual correctness, and
Trinity/CLEAR invariants are mandatory gates. A test mapped to a gate must pass.
A failed gate blocks acceptance regardless of the score, and missing gate
evidence leaves acceptance incomplete. Existing policy still determines the
runtime action. A Gaming result that discloses prohibited spoilers fails the
required user constraints gate when observed by the case.

Compare each criterion's check outcomes with the same check identities in the
baseline. A baseline pass followed by a failure is a regression even when the
rating band remains the same. A loss on a criterion marked critical blocks
acceptance. A new pass can be an improvement when no loss takes precedence.
Missing evidence or a missing baseline leaves the comparison incomplete.
[Weight, criticality, and threshold configuration](../examples/evaluation/rubric-v1.json)
[Scoring and gate implementation](../scripts/evaluation/evaluation.mjs)

## Datasets and eligibility

A manifest binds a version and evaluation purpose to a rubric version. Its cases
specify the owning domain, lineage, synthetic input, expected behavior, required
outcomes, prohibited behavior, provenance, eligibility, and reviewable checks.
Use behavioral expectations for semantically flexible output. Use exact wording
only for an explicit literal or similarly exact contract. Register a future
domain by giving it a distinct domain ID and rubric, then attach trusted
provider-free assertions or separately reviewed evaluation evidence.

| Purpose | Use |
| --- | --- |
| Global behavior | Exercise common ARCANOS identity, instruction adherence, honesty, and presentation. |
| Domain intelligence | Exercise a specific area's knowledge, judgment, and required delivery. |
| Authority alignment | Check execution checkpoints and compare actual Authority behavior across assignments or revisions. |
| Regression | Preserve a previously verified behavior on later implementations. |
| Adversarial | Challenge expected security, trust, and correctness boundaries. |
| Independent holdout | Assess generalization with cases kept outside development and profiling. |
| Future training | A separate eligibility and approval workflow under GPT-OSS governance. Evaluation manifests accept only `evaluation-only` cases. |

Use maintained domain matrices as expectation provenance and existing executable
suites as observation sources. A matrix marked unexecuted provides no passing
result. Keep production data, model outputs, and hidden reasoning out of
repository fixtures. Initial fixture coverage is intentionally narrow. The
included checks leave Tutor adaptive instruction and Booker creative quality
unmeasured. Gaming spoiler checks establish precedence and replay enforcement
on specific paths. Live model obedience and broader gameplay expertise require
additional evidence.
[Core Authority cases](../examples/evaluation/datasets/core-authority.json)
[Gaming cases](../examples/evaluation/datasets/gaming.json)
[Tutor cases](../examples/evaluation/datasets/tutor.json)
[Booker cases](../examples/evaluation/datasets/backstage.json)
[Shared operational cases](../examples/evaluation/datasets/shared.json)

Have a separate reviewer curate a private holdout manifest with purpose
`holdout` and an `independentReview` reference. Keep its inputs, expected
outcomes, and evidence outside public regression files, training data,
and instructions used to prepare the candidate. The evaluator rejects overlap
with development cases by normalized input, lineage, or exact Jest locator.
The reviewer is responsible for semantic duplicates and for confirming the
candidate was fixed before exposure to holdout outcomes. Use the same reviewed
holdout manifest for both revisions and inspect its separate acceptance report.
If optional storage is unavailable, development evidence remains usable and the
report records missing holdout evidence. A required holdout leaves acceptance
incomplete until its evidence is available and passing.
[Dataset checks](../scripts/evaluation/evaluation.mjs)

## Compare an implementation change

Use the pinned repository toolchain and installed development dependencies in the
baseline and candidate worktrees. Build shared packages before evaluating the
checkout. Keep the compared revisions and their build inputs fixed. Inspect the
cases and affected criteria before running the comparison. For a shared change,
inspect each affected domain row, even when the shared operational checks pass.
[Local validation requirements](../CONTRIBUTING.md#required-local-validation)

Run the candidate's evaluation harness against the baseline checkout first so
both runs use the same dataset and rubric. Save the JSON evidence outside source
control. In the commands below, replace `path/to/baseline` and
`path/to/candidate` with the two prepared worktrees. Use an existing directory for
local artifacts.

```text
node scripts/evaluation/run.mjs --checkout path/to/baseline --save-evidence local_artifacts/evaluation-base.json --format json
node scripts/evaluation/run.mjs --checkout path/to/candidate --baseline local_artifacts/evaluation-base.json --save-evidence local_artifacts/evaluation-candidate.json --format json
node scripts/evaluation/run.mjs --evidence local_artifacts/evaluation-candidate.json --baseline local_artifacts/evaluation-base.json --format markdown
```

Use `--require-acceptance` to make a failed or incomplete report affect the
command's exit status. A named Jest result that cannot be found or was skipped
contributes missing evidence. Live provider checks use a separately authorized
workflow with the exact target revision, cases, assignments, and request budget.
[Live validation workflow](LIVE_VALIDATION.md)

The report includes revisions, evidence mode, dataset and rubric versions and
hashes, domain scores, criterion coverage, gates, check-level regressions,
holdout state, and behavioral improvement candidates. JSON is the detailed
record, and Markdown is suitable for review. Keep evidence mode the same on
both sides of a comparison. Unit CI projects the existing Jest report into a
JSON scorecard alongside its Jest evidence. Importing a standalone Jest report
cannot bind it to the checkout revision, so this path provides diagnostics
without a reusable comparison receipt. Use the scoped runner for a
revision-bound development comparison.

### Capture and import independent holdout evidence

The independent reviewer runs the following commands after freezing both
revisions and the private manifest. Keep the manifest and holdout receipts in
private storage. `--holdout` loads the manifest. `--save-holdout-evidence` runs
its tracked Jest assertions separately and saves a receipt bound to the full
catalog and checked-out revision. Add `--require-holdout` and
`--require-acceptance` to enforce a passing independent comparison.

```text
node scripts/evaluation/run.mjs --checkout path/to/baseline --holdout path/to/private/holdout.json --save-evidence local_artifacts/evaluation-base.json --save-holdout-evidence path/to/private/holdout-base.json
node scripts/evaluation/run.mjs --checkout path/to/candidate --holdout path/to/private/holdout.json --baseline local_artifacts/evaluation-base.json --baseline-holdout-evidence path/to/private/holdout-base.json --save-evidence local_artifacts/evaluation-candidate.json --save-holdout-evidence path/to/private/holdout-candidate.json --require-holdout --require-acceptance
node scripts/evaluation/run.mjs --evidence local_artifacts/evaluation-candidate.json --baseline local_artifacts/evaluation-base.json --holdout path/to/private/holdout.json --holdout-evidence path/to/private/holdout-candidate.json --baseline-holdout-evidence path/to/private/holdout-base.json --require-holdout --format markdown
```

Use fresh output paths for capture. The evaluator rejects holdout observations
and checkpoints in primary candidate and baseline receipts, including receipts
bound to the full catalog. Development receipts saved by the scoped runner stay
reviewable when the optional holdout manifest becomes unavailable. A report then
records unavailable holdout storage. If the holdout is required, missing storage
or missing observations leave acceptance incomplete unless a known failure
already blocks it.

For independently executed Jest assertions, the reviewer can import a private
JSON object containing `revision` (the full checked-out Git SHA),
`rubricDigest` and `catalogDigest` from the evaluation report generated with the
same manifest, `independentReview` from that manifest, and `jestReport` (the Jest
JSON object with suite paths rooted at the target checkout). The reviewer
attests these metadata against their run before import. The CLI checks the
binding and projects only the private manifest's named results.

```text
node scripts/evaluation/run.mjs --checkout path/to/candidate --evidence local_artifacts/evaluation-candidate.json --holdout path/to/private/holdout.json --holdout-jest-report path/to/private/reviewed-candidate-jest.json --save-holdout-evidence path/to/private/imported-holdout-candidate.json --baseline local_artifacts/evaluation-base.json --baseline-holdout-evidence path/to/private/holdout-base.json --require-holdout --require-acceptance
```

Use the same import command with the baseline checkout and receipt when its
holdout assertions also ran separately. The first baseline capture or import
can save evidence before there is a comparison. For non-Jest holdout checks,
use `--holdout-evidence` with independently reviewed check and stage observations
in the same digest-bound evidence format.

## Authority checkpoints and learning

Use `--observe-core-stages` when the checked-out Core fixture supports the
guarded stage observer. Observe structured reasoning, raw Authority,
translation, honesty filtering, post-enforcement, evaluator inspection, and
actual delivery only where the path exposes those stages. The observer uses
named pass/fail checks and emits bounded model and profile metadata. Stage text
and hidden model reasoning stay outside the evaluation report.

A check that passes at raw Authority and fails after an observed enforcement
stage gives downstream attribution. A first observed failure following an
unobserved stage gap narrows the search without identifying an exact cause.
A check that passes in an evaluator's view still needs an observation at
delivery for an end-to-end claim. Core Authority alignment requires observations
at raw Authority, post-enforcement, and actual delivery. Deterministic stateless
Core probes can establish behavior for their fixture outputs while leaving the
actual delivery checkpoint unobserved. Live Authority quality and stage
coverage in other domains remain separate evidence requirements.
[Core fixture adapter](../src/liveValidationCoreAdapter.ts)

Persisted `self_reflections` judgments support existing reinforcement. Their
bounded aggregate metadata can inform failure-pattern review, coverage
planning, candidate case proposals, and scoring calibration by an authorized
reviewer. Use the existing private Core `inspectCoreDiagnostics` learning
surface for a fresh permitted count. Retained judgments, training candidates,
and approved examples are separate records. The diagnostic reports configured
service authority separately from available observations of execution.
Raw reflections, prompts, and feedback stay outside evaluation artifacts and
behavioral instructions.
[Core learning diagnostic](../src/services/chatgptCoreLearning.ts)
[Self-reflections](SELF_REFLECTIONS.md)
[GPT-OSS data governance](GPTOSS_DB_GOVERNANCE.md)

Review the reported failures as proposals. An independently validated proposal
can enter the existing review process for an explicitly approved profile
revision, then be measured with fresh evaluation and holdout evidence. The
evaluator creates review candidates and bounded reports. Policy approval and
activation remain outside the evaluator, and training eligibility remains
subject to GPT-OSS review.
