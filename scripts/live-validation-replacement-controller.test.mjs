import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  parseLiveValidationControllerArguments,
  projectLiveValidationCoreCase
} from './live-validation-controller.mjs';
import {
  LIVE_VALIDATION_CORE_REPLACEMENT_LIMITS as limits,
  LIVE_VALIDATION_CORE_REPLACEMENT_MODELS as models,
  LIVE_VALIDATION_CORE_REPLACEMENT_PROFILE as profile,
  liveValidationCoreCriteriaCheckNames,
  liveValidationCoreStageModels
} from './live-validation-core-policy.mjs';
import { readLiveValidationProfiles } from './live-validation-profiles.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const digest = text => createHash('sha256').update(text).digest('hex');
const assignedModels = liveValidationCoreStageModels('gpt-6.1-sol');
const suite = readLiveValidationProfiles(root, profile);
const target = { profile, limits, models };
const observedFinalModel = 'gpt-6.1-sol-2026-11-20';
const sha = 'b'.repeat(40);

function argumentsFor({ prNumber = '1616', selection = profile, limitOverrides = {}, operatorBootstrap = true } = {}) {
  const approved = { ...limits, ...limitOverrides };
  return [
    ...(operatorBootstrap ? ['--operator-bootstrap'] : []),
    '--pr-number', prNumber, '--commit-sha', sha, '--profile', selection,
    '--max-workflows', String(approved.maxWorkflows),
    '--max-provider-requests', String(approved.maxRequests),
    '--max-spend-micro-usd', String(approved.maxSpendMicroUsd),
    '--duration-ms', String(approved.durationMs),
    '--target-file', path.resolve(root, '..', 'fixture-target.json'),
    '--artifact-attestation-file', path.resolve(root, '..', 'fixture-attestation.json'),
    '--evidence-dir', path.resolve(root, '..', 'fixture-evidence')
  ];
}

test('replacement controller binds the approved exact-head operator-only selection and limits', () => {
  const approved = argumentsFor();
  const args = parseLiveValidationControllerArguments(approved);
  assert.deepEqual(args.limits, limits);
  assert.equal(args.prNumber, 1616);
  assert.equal(args.commitSha, sha);
  assert.equal(args.execute, false);
  assert.equal(args.allowPaidProvider, false);
  assert.equal(parseLiveValidationControllerArguments(['cleanup', ...approved]).command, 'cleanup');
  for (const bad of [
    { prNumber: '1610' },
    { operatorBootstrap: false },
    { selection: 'core-context-diagnostic' }
  ]) {
    assert.throws(() => parseLiveValidationControllerArguments(argumentsFor(bad)), { code: 'LIVE_VALIDATION_CORE_SELECTION_INVALID' });
  }
  for (const limit of [{ maxRequests: 5 }, { maxSpendMicroUsd: 240_001 }, { maxSpendMicroUsd: 239_999 },
    { durationMs: 599_999 }]) {
    assert.throws(() => parseLiveValidationControllerArguments(argumentsFor({ limitOverrides: limit })),
      { code: 'LIVE_VALIDATION_LIMIT_INVALID' });
  }
  assert.throws(() => parseLiveValidationControllerArguments([...approved, '--execute']),
    { code: 'LIVE_VALIDATION_PAID_AUTHORIZATION_REQUIRED' });
  assert.throws(() => parseLiveValidationControllerArguments([...approved, '--capture-core-failures']),
    { code: 'LIVE_VALIDATION_CORE_FAILURE_CAPTURE_NOT_AUTHORIZED' });
});

function clearOutcome(score) {
  return { clarity: score, leverage: score, efficiency: score, alignment: score, resilience: score, overall: score, escalated: false };
}

function projectedFixture(entry) {
  const criteria = entry.expected.criteria;
  const criteriaChecks = Object.fromEntries(liveValidationCoreCriteriaCheckNames(criteria).map(name => [name, true]));
  const explained = entry.input.answerMode === 'explained';
  const stageNames = [
    ...(explained ? ['intake-framing', 'reasoning-input', 'structured-reasoning', 'clear-outcome'] : []),
    'authority-input', 'raw-authority', 'translated', 'honesty-filtered', 'enforced', 'evaluated'
  ];
  const checkpoints = Object.fromEntries(stageNames.map(name => [
    name, { sha256: digest(name), length: name.length, containsOriginalRequest: name.endsWith('-input'),
      criteriaChecks: name.endsWith('-input') || name === 'clear-outcome' ? null : { ...criteriaChecks },
      ...(name === 'clear-outcome' ? { clear: clearOutcome(4) } : {}) }
  ]));
  const providerStages = entry.expected.requiredModelStages.map(name => {
    const model = assignedModels[name];
    const price = models.find(row => row.id === model);
    const actualModel = name === 'reasoning' ? 'gpt-6.1-sol-2026-11-19'
      : name === 'final' || name === 'direct-answer' ? observedFinalModel : model;
    return { caseId: entry.id, stage: 'generation', outcome: 'completed', model, actualModel,
      inputTokens: 10, outputTokens: 10, elapsedMs: 50,
      estimatedCostMicroUsd: Math.ceil(10 * price.inputMicroUsdPerToken + 10 * price.outputMicroUsdPerToken) };
  });
  const providerCalls = providerStages.length;
  const usageBefore = { status: 'active', workflows: 0, requests: 0, providerCalls: 0, generationCalls: 0, auditCalls: 0,
    observedInputTokens: 0, observedOutputTokens: 0, observedSpendMicroUsd: 0, reservedSpendMicroUsd: 0 };
  const usageAfter = {
    ...usageBefore, workflows: 1, requests: providerCalls + Number(explained), providerCalls, generationCalls: providerCalls,
    observedInputTokens: providerCalls * 10, observedOutputTokens: providerCalls * 10,
    observedSpendMicroUsd: providerStages.reduce((total, row) => total + row.estimatedCostMicroUsd, 0), reservedSpendMicroUsd: 1_000
  };
  const options = { entry, target, usageBefore, usageAfter, rawUsage: { counts: { pendingRequests: 0 }, stages: providerStages } };
  const response = {
    providerWorkflowPassed: true, profilePassed: true, failureCode: null,
    providerDelta: { providerCalls, generationCalls: providerCalls, auditCalls: 0 },
    observation: { executionPath: 'core-trinity-stateless', durableJobId: null, durableJobStatus: 'not_run', durableWrites: 0,
      answerMode: entry.input.answerMode, elapsedMs: 100, model: observedFinalModel, stages: entry.expected.requiredModelStages,
      checks: { authorityModel: true, requiredModelStages: true, [criteria]: true }, criteriaChecks },
    diagnosticEvidence: { version: 'core-fixture-stage-evidence/v1',
      request: { sha256: digest(entry.input.prompt), length: entry.input.prompt.length }, stages: checkpoints }
  };
  return { response, options, checkpoints, providerStages };
}

test('replacement receipts keep actual model snapshots and require authority wire and content preservation', () => {
  for (const entry of suite.profiles) {
    const { response, options, checkpoints } = projectedFixture(entry);
    const receipt = projectLiveValidationCoreCase(response, options);
    assert.equal(receipt.diagnosticContextPassed, true);
    assert.equal(receipt.replacementClearPassed, entry.input.answerMode === 'direct' ? null : true);
    assert.equal(receipt.providerStages.at(-1).actualModel, observedFinalModel);
    assert.equal(receipt.observation.model, observedFinalModel);
    assert.match(receipt.diagnosticArtifactSha256, /^[a-f0-9]{64}$/u);
    assert.equal(receipt.privateAnswer, undefined);
    assert.equal(receipt.diagnosticEvidence.stages.evaluated.visibleText, undefined);

    const firstCriterion = Object.keys(response.observation.criteriaChecks)[0];
    for (const stage of ['raw-authority', 'enforced']) {
      const scores = checkpoints[stage].criteriaChecks;
      scores[firstCriterion] = false;
      const failedCheck = projectLiveValidationCoreCase(response, options);
      assert.equal(failedCheck.diagnosticContextPassed, false);
      assert.equal(failedCheck.replacementClearPassed, receipt.replacementClearPassed);
      scores[firstCriterion] = true;
    }
    checkpoints['authority-input'].containsOriginalRequest = false;
    assert.equal(projectLiveValidationCoreCase(response, options).diagnosticContextPassed, false);
  }
});

test('replacement receipts cannot accept altered model identities or evaluated wording', () => {
  const { response, options, checkpoints, providerStages } = projectedFixture(suite.profiles[0]);
  providerStages[0].actualModel = 'gpt-6.1-sol-preview';
  assert.throws(() => projectLiveValidationCoreCase(response, options), { code: 'LIVE_VALIDATION_CORE_PROVIDER_EVIDENCE_FAILED' });
  providerStages[0].actualModel = 'gpt-6.1-sol-2026-11-21';
  assert.throws(() => projectLiveValidationCoreCase(response, options), { code: 'LIVE_VALIDATION_CORE_PROVIDER_EVIDENCE_FAILED' });
  providerStages[0].actualModel = observedFinalModel;
  const wording = 'Synthetic evaluated wording';
  Object.assign(checkpoints.evaluated, { sha256: digest(wording), length: wording.length, visibleText: wording });
  assert.throws(() => projectLiveValidationCoreCase(response, options), { code: 'LIVE_VALIDATION_CORE_DIAGNOSTIC_EVIDENCE_INVALID' });
});

test('replacement receipts distinguish evaluated criteria failure and low CLEAR from earlier content preservation', () => {
  const { response, options, checkpoints } = projectedFixture(suite.profiles[1]);
  checkpoints['clear-outcome'].clear = clearOutcome(3.39);
  const lowClear = projectLiveValidationCoreCase(response, options);
  assert.equal(lowClear.diagnosticContextPassed, true);
  assert.equal(lowClear.replacementClearPassed, false);
  checkpoints['clear-outcome'].clear = clearOutcome(3.4);
  assert.equal(projectLiveValidationCoreCase(response, options).replacementClearPassed, true);
  checkpoints['clear-outcome'].clear.escalated = true;
  assert.equal(projectLiveValidationCoreCase(response, options).replacementClearPassed, false);
  checkpoints['clear-outcome'].clear.escalated = false;
  const key = Object.keys(response.observation.criteriaChecks)[0];
  response.profilePassed = false;
  response.failureCode = 'CORE_VALIDATION_CRITERIA_FAILED';
  response.observation.criteriaChecks[key] = false;
  response.observation.checks[options.entry.expected.criteria] = false;
  checkpoints.evaluated.criteriaChecks[key] = false;
  const failedEvaluation = projectLiveValidationCoreCase(response, options);
  assert.equal(failedEvaluation.diagnosticContextPassed, false);
  assert.equal(failedEvaluation.replacementClearPassed, true);
});

test('replacement acceptance rejects incomplete, invalid, and inconsistent CLEAR scores', () => {
  const { response, options, checkpoints } = projectedFixture(suite.profiles[1]);
  for (const clear of [{ overall: 5, escalated: false }, { ...clearOutcome(4), clarity: '4' },
    { ...clearOutcome(4), efficiency: Infinity }, { ...clearOutcome(4), leverage: 6 }, { ...clearOutcome(1), overall: 5 }]) {
    checkpoints['clear-outcome'].clear = clear;
    assert.throws(() => projectLiveValidationCoreCase(response, options), { code: 'LIVE_VALIDATION_CORE_DIAGNOSTIC_EVIDENCE_INVALID' });
  }
});
