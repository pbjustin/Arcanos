import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { createLiveValidationBudget } from './live-validation-budget.mjs';
import {
  LIVE_VALIDATION_CORE_DIAGNOSTIC_CASE_IDS, LIVE_VALIDATION_CORE_DIAGNOSTIC_PROFILE,
  LIVE_VALIDATION_CORE_REPLACEMENT_CAP, LIVE_VALIDATION_CORE_REPLACEMENT_LIMITS, LIVE_VALIDATION_CORE_REPLACEMENT_MODELS,
  LIVE_VALIDATION_CORE_REPLACEMENT_PROFILE, assertLiveValidationCoreBudget, isLiveValidationCoreDiagnosticProfile,
  liveValidationCoreAuthorityModel, liveValidationCoreCriteriaCheckNames, liveValidationCorePrNumber,
  matchesLiveValidationCoreProviderModel, projectLiveValidationCoreDiagnostic, projectLiveValidationCoreObservation
} from './live-validation-core-policy.mjs';
import { readLiveValidationProfiles } from './live-validation-profiles.mjs';
import { LIVE_VALIDATION_PROJECT_ID, LIVE_VALIDATION_TARGET_VERSION, validateLiveValidationTarget } from './live-validation-target.mjs';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const profile = LIVE_VALIDATION_CORE_REPLACEMENT_PROFILE;
const limits = LIVE_VALIDATION_CORE_REPLACEMENT_LIMITS;
const models = LIVE_VALIDATION_CORE_REPLACEMENT_MODELS;
const [luna, sol] = models.map(model => model.id);
const [direct, explained] = LIVE_VALIDATION_CORE_DIAGNOSTIC_CASE_IDS;
const [directEntry] = readLiveValidationProfiles(root, profile).profiles;
const code = expected => error => error.code === expected;
const fineTunedModel = { id: 'ft:fixture', inputMicroUsdPerToken: 3, outputMicroUsdPerToken: 12 };
const target = {
  version: LIVE_VALIDATION_TARGET_VERSION, repository: 'pbjustin/Arcanos', projectId: LIVE_VALIDATION_PROJECT_ID,
  environmentId: '22222222-2222-4222-8222-222222222222', environmentName: 'live-validation',
  runtimeServiceId: '33333333-3333-4333-8333-333333333333', publicOrigin: 'https://fixture-live-validation.up.railway.app',
  writes: false, profile, limits, models
};

test('binds only the exact replacement profile, PR, priced model roster and spend envelope', () => {
  assert.equal(isLiveValidationCoreDiagnosticProfile(profile), true);
  assert.equal(liveValidationCorePrNumber(profile), 1616);
  assert.equal(liveValidationCorePrNumber(LIVE_VALIDATION_CORE_DIAGNOSTIC_PROFILE), 1610);
  assert.equal(liveValidationCorePrNumber('unrecognized'), undefined);
  assert.deepEqual(validateLiveValidationTarget(target), target);
  assert.equal(liveValidationCoreAuthorityModel({ profile, models: [...models].reverse() }), sol);
  assert.equal(liveValidationCoreAuthorityModel({ profile: LIVE_VALIDATION_CORE_DIAGNOSTIC_PROFILE, models }), undefined);
  assert.equal(liveValidationCoreAuthorityModel({
    profile: LIVE_VALIDATION_CORE_DIAGNOSTIC_PROFILE, models: [...models, fineTunedModel]
  }), fineTunedModel.id);
  for (const invalidModels of [
    [...models, fineTunedModel],
    [models[0], models[0]],
    [models[0], { ...models[1], inputMicroUsdPerToken: 2 }],
    [models[0], { ...models[1], id: sol + '-2026-10-01' }],
    [models[0], { ...models[1], outputMicroUsdPerToken: 9.99 }]
  ]) {
    assert.equal(liveValidationCoreAuthorityModel({ profile, models: invalidModels }), undefined);
    assert.throws(() => validateLiveValidationTarget({ ...target, models: invalidModels }),
      code('LIVE_VALIDATION_TARGET_MODELS_INVALID'));
  }
  for (const override of [
    { maxSpendMicroUsd: LIVE_VALIDATION_CORE_REPLACEMENT_CAP - 1 },
    { maxSpendMicroUsd: LIVE_VALIDATION_CORE_REPLACEMENT_CAP + 1 },
    { maxRequests: 5 }, { maxRequests: 7 }, { maxWorkflows: 1 }, { durationMs: 599_999 }
  ]) {
    const changed = { ...target, limits: { ...limits, ...override } };
    assert.throws(() => validateLiveValidationTarget(changed), code('LIVE_VALIDATION_TARGET_LIMITS_INVALID'));
    assert.throws(() => assertLiveValidationCoreBudget(changed), code('LIVE_VALIDATION_CORE_BUDGET_INSUFFICIENT'));
  }
  assert.throws(() => validateLiveValidationTarget({ ...target, captureCoreFailures: true }), code('LIVE_VALIDATION_TARGET_INVALID'));
});

test('reserves three Sol and two Luna requests at the exact preflight maximum with optional zero-cost metadata', () => {
  assert.deepEqual(assertLiveValidationCoreBudget(target), {
    providerCalls: 5, maxRequests: 6, maxReservedInputTokens: 70_000, maxReservedOutputTokens: 20_480,
    maxReservedTokens: 90_480, maxReservedSpendMicroUsd: 235_476
  });
  const budget = createLiveValidationBudget({ profile, models, limits, now: () => 0 });
  function reserve(model, stage = 'generation', inputTokens = 14_000, outputTokens = 4_096) {
    const id = budget.reserve({ model, stage, inputTokens, outputTokens });
    budget.settle(id, { model, inputTokens, outputTokens });
  }
  budget.beginWorkflow(direct);
  reserve(sol);
  budget.endWorkflow();
  budget.beginWorkflow(explained);
  reserve(luna, 'metadata', 0, 0);
  for (const model of [luna, sol, luna, sol]) reserve(model);
  budget.endWorkflow();
  const { usage, limits: applied } = budget.snapshot();
  assert.equal(usage.reservedSpendMicroUsd, 235_476);
  assert.equal(usage.observedSpendMicroUsd, 235_476);
  assert.equal(usage.metadataRequests, 1);
  assert.equal(usage.generationCalls, 5);
  assert.equal(applied.maxRetries, 0);
  assert.equal(applied.maxConcurrency, 1);
  assert.throws(() => budget.beginWorkflow(explained), code('LIVE_VALIDATION_WORKFLOW_REPLAY'));

  const snapshotRequest = createLiveValidationBudget({ profile, models, limits });
  snapshotRequest.beginWorkflow(direct);
  assert.throws(() => snapshotRequest.reserve({
    model: sol + '-2026-10-01', stage: 'generation', inputTokens: 1, outputTokens: 1
  }), code('LIVE_VALIDATION_CORE_MODEL_STAGE_MISMATCH'));
});

const criteriaChecks = Object.fromEntries(liveValidationCoreCriteriaCheckNames(directEntry.expected.criteria).map(key => [key, true]));
const criteria = directEntry.expected.criteria;
const observation = {
  executionPath: 'core-trinity-stateless', durableJobId: null, durableJobStatus: 'not_run', durableWrites: 0,
  answerMode: 'direct', elapsedMs: 17, model: sol + '-2026-10-01', stages: ['direct-answer'],
  checks: { authorityModel: true, requiredModelStages: true, [criteria]: true }, criteriaChecks
};

test('only replacement observation accepts canonical or date-shaped family IDs and preserves the actual ID', () => {
  for (const actual of [sol, sol + '-2026-10-01']) {
    assert.equal(matchesLiveValidationCoreProviderModel(sol, actual, profile), true);
    assert.equal(projectLiveValidationCoreObservation({ ...observation, model: actual }, directEntry, target)?.model, actual);
  }
  assert.equal(matchesLiveValidationCoreProviderModel(luna, luna + '-2026-10-01', profile), true);
  for (const actual of [luna, 'gpt-6.2-sol', sol + '-preview', sol + '-2026-02-30', sol + '-2026-10-1', ' ' + sol]) {
    assert.equal(matchesLiveValidationCoreProviderModel(sol, actual, profile), false);
    assert.equal(projectLiveValidationCoreObservation({ ...observation, model: actual }, directEntry, target), null);
  }
  assert.equal(matchesLiveValidationCoreProviderModel(sol, observation.model, LIVE_VALIDATION_CORE_DIAGNOSTIC_PROFILE), false);
});

test('check-only replacement diagnostics reject otherwise valid evaluated wording', () => {
  const hash = value => createHash('sha256').update(value).digest('hex');
  const text = 'Synthetic evaluated answer.';
  const point = { sha256: hash(text), length: text.length, containsOriginalRequest: false, criteriaChecks };
  const diagnostic = {
    version: 'core-fixture-stage-evidence/v1',
    request: { sha256: hash(directEntry.input.prompt), length: directEntry.input.prompt.length },
    stages: {
      'authority-input': { ...point, containsOriginalRequest: true, criteriaChecks: null },
      'raw-authority': point, translated: point, 'honesty-filtered': point, enforced: point, evaluated: point
    }
  };
  assert.deepEqual(projectLiveValidationCoreDiagnostic(diagnostic, directEntry, observation, undefined, { checkOnly: true }), diagnostic);
  diagnostic.stages.evaluated = { ...point, visibleText: text };
  assert.deepEqual(projectLiveValidationCoreDiagnostic(diagnostic, directEntry, observation), diagnostic);
  assert.equal(projectLiveValidationCoreDiagnostic(diagnostic, directEntry, observation, undefined, { checkOnly: true }), null);
});
