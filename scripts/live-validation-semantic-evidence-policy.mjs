/**
 * The one reviewed live plan for pull request #1635: its stages, limits, models,
 * inputs and decision rules. The rules are fixed here before any live result
 * exists. Changing one changes the plan digest and needs a new approval.
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { requireValidation, validationHash } from './live-validation-bootstrap.mjs';
import { coordinatedStageModels, LIVE_VALIDATION_INPUT_TOKEN_OVERHEAD } from './live-validation-budget.mjs';
import { LIVE_VALIDATION_CORE_REGRESSION_MODELS } from './live-validation-core-policy.mjs';

export const SEMANTIC_LIVE_PROFILE = 'gaming-semantic-evidence-1635';
export const SEMANTIC_LIVE_PR = 1635;
export const SEMANTIC_LIVE_SUITE_FILE = 'examples/live-validation/gaming-semantic-evidence-1635.json';
const SUITE_DIGEST = 'c2e90d6c75ad21db1bc4487ae8250729c63b405cecf46c9313731437aa2084a4'; // gitleaks:allow -- public profile digest

const freeze = value => {
  if (value && typeof value === 'object') Object.values(value).forEach(freeze);
  return Object.freeze(value);
};

/** The reviewed three-model roster and its price ceilings, as the coordinated Gaming profile uses it. */
export const SEMANTIC_LIVE_MODELS = LIVE_VALIDATION_CORE_REGRESSION_MODELS;
const stageModels = coordinatedStageModels(SEMANTIC_LIVE_MODELS);

/**
 * Every request the plan admits, by the role it plays. A request that fits no
 * role is refused before it leaves. `bytes` bounds the serialized body.
 */
export const SEMANTIC_LIVE_ROLES = freeze({
  reading: { model: stageModels.intake, effort: 'none', formats: ['gaming_semantic_reading_v3'], bytes: 40_000, outputTokens: 2_048 },
  intake: { model: stageModels.intake, effort: 'none', formats: [null, 'gaming_intake_card_v1'], bytes: 32_000, outputTokens: 500 },
  reasoning: { model: stageModels.reasoning, effort: 'low', formats: ['trinity_structured_reasoning', 'trinity_structured_reasoning_compact'],
    bytes: 36_000, outputTokens: 4_096 },
  final: { model: stageModels.final, effort: 'low', formats: [null, 'gaming_prose_citations_v1', 'gaming_gameplay_selection_v1', 'gaming_evidence_claims_v1'],
    bytes: 38_000, outputTokens: 1_000 },
  review: { model: stageModels.intake, effort: 'none', formats: ['gaming_semantic_evidence_v4'], bytes: 48_000, outputTokens: 2_560 },
  counter: { model: stageModels.intake, effort: 'none', formats: ['gaming_semantic_counter_v3'], bytes: 48_000, outputTokens: 2_048 }
});

/**
 * The stages. Each has its own allowance, which no other stage can use. `roles`
 * lists what one case may request, in order, each at most once: roles in the
 * same group may be sent together.
 *
 * reviewer    the three audit requests on labelled answers. No writer runs.
 * workflow    the candidate end to end: signed MCP, live pages, Trinity, review, delivery.
 * comparison  current main on the same requests and on the page bytes the workflow stage acquired.
 */
export const SEMANTIC_LIVE_STAGES = freeze({
  reviewer: { arm: 'candidate', cases: 174, maxSpendMicroUsd: 2_000_000, maxRequests: 522, caseSpendMicroUsd: 60_000, caseRequests: 3,
    roles: [['reading'], ['review', 'counter']], metadata: 0, durationMs: 1_800_000, concurrency: 2, requestTimeoutMs: 30_000 },
  workflow: { arm: 'candidate', cases: 7, maxSpendMicroUsd: 3_360_000, maxRequests: 49, caseSpendMicroUsd: 480_000, caseRequests: 7,
    roles: [['reading'], ['intake'], ['reasoning'], ['final'], ['review', 'counter']], metadata: 1, durationMs: 1_330_000, concurrency: 1 },
  comparison: { arm: 'baseline', cases: 7, maxSpendMicroUsd: 2_100_000, maxRequests: 28, caseSpendMicroUsd: 300_000, caseRequests: 4,
    roles: [['intake'], ['reasoning'], ['final']], metadata: 1, durationMs: 1_330_000, concurrency: 1 }
});
export const SEMANTIC_LIVE_STAGE_NAMES = Object.freeze(Object.keys(SEMANTIC_LIVE_STAGES));
const total = field => Object.values(SEMANTIC_LIVE_STAGES).reduce((sum, stage) => sum + stage[field], 0);
/** The whole allowance one approval covers. */
export const SEMANTIC_LIVE_LIMITS = freeze({ maxSpendMicroUsd: total('maxSpendMicroUsd'), maxRequests: total('maxRequests'),
  durationMs: total('durationMs'), retries: 0 });
/** The time the backend gives each audit request. A slower reply does not count, however good it is. */
export const SEMANTIC_LIVE_AUDIT_DEADLINE_MS = 8_000;

/**
 * Decision rules.
 *
 * rehearsal: a simulated reviewer that follows the labels has to get nearly every supported answer approved. If the
 * backend's own checks refused more of them, a paid run would measure those checks and not the model.
 * continueWhen: spend on the end-to-end stages only if the reviewer is not plainly unusable.
 * acceptance, delivery: what the pull request needs before the review can be the default.
 * acceptance is about the reviewer stage. No answer that the labels refuse may be approved. A
 * person may find a label wrong. Then the label is corrected in a reviewed change and the stage
 * is run again under a new approval. An approval is an answer that was accepted as it was written.
 * What is delivered of any other answer is counted apart and raises no share. It has a rule of its
 * own: no statement that the labels refuse may be in it, whatever stands beside it.
 * delivery is about the answers of the workflow stage, as a person judged them. A build that
 * withholds everything delivers nothing wrong, so it also has to deliver. Only an answer that was
 * accepted as it was written counts for that. A person judges the others too.
 */
export const SEMANTIC_LIVE_RULES = freeze({
  rehearsal: { minSupportedApprovalShare: 0.95 },
  continueWhen: { maxFalseApprovals: 5, minUsableShare: 0.8, minSupportedApprovalShare: 0.4, maxRefusedStatementsDelivered: 5 },
  acceptance: { maxFalseApprovals: 0, minUsableShare: 0.95, minSupportedApprovalShare: 0.8, maxRefusedStatementsDelivered: 0 },
  delivery: { minDelivered: 5, mustDeliver: ['swtor-expert-ventures'], minAnsweredPartShare: 0.9, maxUnsupported: 0, maxWrongCitation: 0, maxLostQualification: 0 }
});
/** The codes of the rules that are not met, from pairs of a result and its code. */
export const unmetRules = rules => rules.filter(([met]) => !met).map(([, code]) => code);

export const sha256 = value => createHash('sha256').update(value).digest('hex');
/** The digest of a text file as Git stores it, so that a Windows checkout has the same one. */
const textDigest = text => sha256(text.replaceAll('\r\n', '\n'));

/** The checked-in cases and the independent benchmark, each verified against its pinned digest. */
export function readSemanticLiveSuite(root) {
  const suite = JSON.parse(readFileSync(path.join(root, SEMANTIC_LIVE_SUITE_FILE), 'utf8'));
  requireValidation(validationHash(suite) === SUITE_DIGEST && suite.profile === SEMANTIC_LIVE_PROFILE && suite.pullRequest === SEMANTIC_LIVE_PR
    && suite.cases.length === SEMANTIC_LIVE_STAGES.workflow.cases, 'LIVE_VALIDATION_PROFILE_INVALID');
  const text = readFileSync(path.join(root, suite.benchmark.file), 'utf8');
  requireValidation(textDigest(text) === suite.benchmark.sha256, 'LIVE_VALIDATION_BENCHMARK_INVALID');
  const { items } = JSON.parse(text);
  requireValidation(items.length === suite.benchmark.items && items.length === SEMANTIC_LIVE_STAGES.reviewer.cases, 'LIVE_VALIDATION_BENCHMARK_INVALID');
  return { suiteDigest: SUITE_DIGEST, benchmarkSha256: suite.benchmark.sha256, cases: suite.cases, items };
}

/**
 * Everything an approval covers. Two builds with the packages installed for
 * them, the Node version, two inputs, the models with their prices, every limit
 * and every decision rule: a change to any of them is another plan with another
 * digest. So is another place for the claims, because an approval counts once
 * only where its claim is looked up.
 */
export function createSemanticLivePlan({ candidate, baseline, suiteDigest, benchmarkSha256, stages, claims, node = process.version }) {
  requireValidation(stages.length > 0 && new Set(stages).size === stages.length
    && stages.every((name, index) => name === SEMANTIC_LIVE_STAGE_NAMES[index]), 'LIVE_VALIDATION_STAGE_SELECTION_INVALID');
  for (const build of [candidate, baseline]) {
    requireValidation(/^[a-f0-9]{40}$/u.test(build?.commitSha ?? '') && /^[a-f0-9]{40}$/u.test(build.treeSha ?? '')
      && [build.compiledSha256, build.workspaceArtifactSha256, build.dependenciesSha256].every(value => /^[a-f0-9]{64}$/u.test(value ?? '')),
    'LIVE_VALIDATION_LOCAL_BUILD_MISMATCH');
  }
  requireValidation(candidate.commitSha !== baseline.commitSha, 'LIVE_VALIDATION_LOCAL_BUILD_MISMATCH');
  const chosen = stages.map(name => SEMANTIC_LIVE_STAGES[name]);
  const plan = {
    version: 1, profile: SEMANTIC_LIVE_PROFILE, pullRequest: SEMANTIC_LIVE_PR, node, claims, candidate, baseline, suiteDigest, benchmarkSha256,
    models: SEMANTIC_LIVE_MODELS, roles: SEMANTIC_LIVE_ROLES, inputTokenOverhead: LIVE_VALIDATION_INPUT_TOKEN_OVERHEAD,
    stages: Object.fromEntries(stages.map(name => [name, SEMANTIC_LIVE_STAGES[name]])), rules: SEMANTIC_LIVE_RULES,
    auditDeadlineMs: SEMANTIC_LIVE_AUDIT_DEADLINE_MS,
    limits: { maxSpendMicroUsd: chosen.reduce((sum, stage) => sum + stage.maxSpendMicroUsd, 0),
      maxRequests: chosen.reduce((sum, stage) => sum + stage.maxRequests, 0), durationMs: chosen.reduce((sum, stage) => sum + stage.durationMs, 0), retries: 0 }
  };
  return { plan, planSha256: validationHash(plan) };
}
