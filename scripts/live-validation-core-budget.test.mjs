import assert from 'node:assert/strict';
import test from 'node:test';
import { createLiveValidationBudget, LIVE_VALIDATION_BUDGET_CAPS } from './live-validation-budget.mjs';
import {
  assertLiveValidationCoreBudget, LIVE_VALIDATION_CORE_CASE_IDS, LIVE_VALIDATION_CORE_DIAGNOSTIC_CASE_IDS,
  LIVE_VALIDATION_CORE_DIAGNOSTIC_PROFILE, LIVE_VALIDATION_CORE_PROFILE, LIVE_VALIDATION_CORE_TOKEN_LIMITS
} from './live-validation-core-policy.mjs';
import { LIVE_VALIDATION_MODEL_URL_PREFIX, LIVE_VALIDATION_RESPONSES_URL } from './live-validation-egress.mjs';
import { createLiveValidationProvider } from './live-validation-provider.mjs';
import { LIVE_VALIDATION_PROJECT_ID, LIVE_VALIDATION_TARGET_VERSION, validateLiveValidationTarget } from './live-validation-target.mjs';

const authority = 'ft:gpt-4.1:synthetic:core-live-authority';
const luna = 'gpt-6-luna';
const sol = 'gpt-6.1-sol';
const models = [
  { id: authority, inputMicroUsdPerToken: 1, outputMicroUsdPerToken: 5 },
  { id: luna, inputMicroUsdPerToken: 0.5, outputMicroUsdPerToken: 1 },
  { id: sol, inputMicroUsdPerToken: 1.25, outputMicroUsdPerToken: 4 }
];
const limits = { ...LIVE_VALIDATION_BUDGET_CAPS, maxWorkflows: 5 };
const coreOptions = { limits, models, profile: LIVE_VALIDATION_CORE_PROFILE };
const identity = { sourceCommit: 'a'.repeat(40), deploymentId: '11111111-1111-4111-8111-111111111111' };
const request = { model: luna, inputTokens: 100, outputTokens: 20, stage: 'generation' };
const metadata = { model: luna, inputTokens: 0, outputTokens: 0, stage: 'metadata' };
const code = expected => error => error.code === expected && error.message === expected;
const firstCase = LIVE_VALIDATION_CORE_CASE_IDS[0];
const directCase = LIVE_VALIDATION_CORE_CASE_IDS.at(-1);
const explainedModels = [luna, sol, luna, authority];
const observedCosts = { [luna]: 10, [sol]: 33, [authority]: 35 };

function settle(budget, input = request, observed = { model: input.model, inputTokens: 0, outputTokens: 0 }) {
  return budget.settle(budget.reserve(input), observed);
}

function deploymentTarget(override = {}) {
  return {
    version: LIVE_VALIDATION_TARGET_VERSION, repository: 'pbjustin/Arcanos', projectId: LIVE_VALIDATION_PROJECT_ID,
    environmentId: '22222222-2222-4222-8222-222222222222', environmentName: 'live-validation',
    runtimeServiceId: '33333333-3333-4333-8333-333333333333', publicOrigin: 'https://fixture-live-validation.up.railway.app',
    writes: false, ...coreOptions, ...override
  };
}

test('only the explicit Core profile admits the five-workflow target shape and must fit in the bounded envelope', () => {
  const target = validateLiveValidationTarget(deploymentTarget());
  assert.equal(target.profile, LIVE_VALIDATION_CORE_PROFILE);
  assert.equal(target.limits.maxWorkflows, 5);
  const withoutProfile = deploymentTarget(); delete withoutProfile.profile;
  assert.throws(() => validateLiveValidationTarget(withoutProfile), code('LIVE_VALIDATION_TARGET_LIMITS_INVALID'));
  assert.throws(() => validateLiveValidationTarget(deploymentTarget({ profile: 'unexpected' })), code('LIVE_VALIDATION_TARGET_INVALID'));
  assert.throws(() => validateLiveValidationTarget(deploymentTarget({ limits: LIVE_VALIDATION_BUDGET_CAPS })),
    code('LIVE_VALIDATION_TARGET_LIMITS_INVALID'));
  const max = assertLiveValidationCoreBudget(target);
  assert.deepEqual(max, {
    providerCalls: 17, maxRequests: 21, maxReservedInputTokens: 238_000, maxReservedOutputTokens: 69_632,
    maxReservedTokens: 307_632, maxReservedSpendMicroUsd: 396_704
  });
  for (const changed of [{ maxRequests: 20 }, { maxSpendMicroUsd: max.maxReservedSpendMicroUsd - 1 }]) {
    const insufficient = { ...coreOptions, limits: { ...limits, ...changed } };
    assert.throws(() => createLiveValidationBudget(insufficient), code('LIVE_VALIDATION_CORE_BUDGET_INSUFFICIENT'));
  }
  assert.throws(() => createLiveValidationBudget({ ...coreOptions, models: [
    ...models.slice(0, 2), { ...models[2], outputMicroUsdPerToken: 150 }
  ] }), code('LIVE_VALIDATION_CORE_BUDGET_INSUFFICIENT'));
});

test('protected rate ceilings fit under $2 with exact per-stage reservation rounding', () => {
  const ceilingModels = [
    { id: authority, inputMicroUsdPerToken: 6.6, outputMicroUsdPerToken: 26.4 },
    { id: luna, inputMicroUsdPerToken: 0.275, outputMicroUsdPerToken: 1.1 },
    { id: sol, inputMicroUsdPerToken: 5.5, outputMicroUsdPerToken: 22 }
  ];
  const { maxReservedSpendMicroUsd } = assertLiveValidationCoreBudget({ ...coreOptions, models: ceilingModels });
  assert.equal(maxReservedSpendMicroUsd, 1_737_971);
  const budget = createLiveValidationBudget({ ...coreOptions, models: ceilingModels,
    limits: { ...limits, maxSpendMicroUsd: maxReservedSpendMicroUsd } });
  for (const caseId of LIVE_VALIDATION_CORE_CASE_IDS) {
    budget.beginWorkflow(caseId);
    if (caseId !== directCase) settle(budget, metadata);
    for (const model of caseId === directCase ? [authority] : explainedModels) {
      settle(budget, { ...request, model, inputTokens: 14_000, outputTokens: 4_096 });
    }
    budget.endWorkflow();
  }
  assert.equal(budget.snapshot().usage.reservedSpendMicroUsd, maxReservedSpendMicroUsd);
  assert.equal(budget.snapshot().usage.reservedTotalTokens, 307_632);
});

test('five ordered Core cases share monotonic spend and enforce one request in flight', () => {
  const budget = createLiveValidationBudget(coreOptions);
  assert.throws(() => budget.beginWorkflow('gaming-guide-positive'), code('LIVE_VALIDATION_CASE_FORBIDDEN'));
  assert.throws(() => budget.beginWorkflow(directCase), code('LIVE_VALIDATION_CORE_CASE_ORDER_INVALID'));
  assert.throws(() => budget.reserve(metadata), code('LIVE_VALIDATION_WORKFLOW_REQUIRED'));
  for (const caseId of LIVE_VALIDATION_CORE_CASE_IDS) {
    budget.beginWorkflow(caseId);
    if (caseId !== directCase) settle(budget, metadata);
    for (const model of caseId === directCase ? [authority] : explainedModels) {
      const id = budget.reserve({ ...request, model });
      assert.throws(() => budget.reserve(request), code('LIVE_VALIDATION_CONCURRENCY_LIMIT'));
      assert.deepEqual(budget.settle(id, { model, inputTokens: 10, outputTokens: 5 }),
        { inputTokens: 10, outputTokens: 5, estimatedCostMicroUsd: observedCosts[model] });
    }
    budget.endWorkflow();
  }
  assert.throws(() => budget.beginWorkflow(firstCase), code('LIVE_VALIDATION_WORKFLOW_REPLAY'));
  const state = budget.snapshot();
  assert.deepEqual(state.counts, { workflows: 5, pendingRequests: 0 });
  assert.equal(state.usage.requests, 21);
  assert.equal(state.usage.providerCalls, 17);
  assert.equal(state.usage.metadataRequests, 4);
  assert.equal(state.usage.reservedSpendMicroUsd, 2_380);
  assert.equal(state.usage.observedSpendMicroUsd, 387);
  assert.equal(state.limits.maxRetries, 0);
  assert.deepEqual(Object.fromEntries(Object.keys(LIVE_VALIDATION_CORE_TOKEN_LIMITS).map(key => [key, state.limits[key]])),
    LIVE_VALIDATION_CORE_TOKEN_LIMITS);
});

test('Core forbids added calls and closes after an incomplete case without refunding', () => {
  const extra = createLiveValidationBudget(coreOptions); extra.beginWorkflow(firstCase);
  settle(extra, metadata);
  assert.throws(() => extra.reserve(metadata), code('LIVE_VALIDATION_CORE_REQUEST_LIMIT'));
  assert.equal(extra.snapshot().usage.requests, 1);
  assert.equal(extra.snapshot().closed, true);
  const audit = createLiveValidationBudget(coreOptions); audit.beginWorkflow(firstCase);
  assert.throws(() => audit.reserve({ ...request, stage: 'answer_audit' }), code('LIVE_VALIDATION_AUDIT_FORBIDDEN'));
  assert.equal(audit.snapshot().usage.requests, 0);
  assert.equal(audit.snapshot().closed, true);
  const incomplete = createLiveValidationBudget(coreOptions); incomplete.beginWorkflow(firstCase);
  settle(incomplete);
  assert.throws(() => incomplete.endWorkflow(), code('LIVE_VALIDATION_GENERATION_REQUIRED'));
  assert.equal(incomplete.snapshot().usage.reservedSpendMicroUsd, 70);
  assert.equal(incomplete.snapshot().closed, true);
});

test('the final direct case forbids metadata and any additional paid call', () => {
  for (const refused of [metadata, request]) {
    const budget = createLiveValidationBudget(coreOptions);
    for (const caseId of LIVE_VALIDATION_CORE_CASE_IDS.slice(0, -1)) {
      budget.beginWorkflow(caseId);
      for (const model of explainedModels) settle(budget, { ...request, model });
      budget.endWorkflow();
    }
    budget.beginWorkflow(directCase);
    settle(budget, { ...request, model: authority });
    assert.throws(() => budget.reserve(refused), code('LIVE_VALIDATION_CORE_REQUEST_LIMIT'));
    assert.equal(budget.snapshot().usage.requests, 17);
    assert.equal(budget.snapshot().closed, true);
  }
});

const apiKey = 'sk-unit-test-core-validation-' + 'x'.repeat(40);
const protectedInput = 'Core guarded synthetic content.';
function providerFixture(context, { completed = true } = {}) {
  const calls = [];
  const observation = { moduleId: 'core', stage: 'generation' };
  const provider = createLiveValidationProvider({
    target: validateLiveValidationTarget(deploymentTarget()), apiKey, identity, observation: () => observation,
    fetchImplementation: async (url, init) => {
      calls.push({ url, init });
      if (init.method === 'GET') return Response.json({ id: luna, object: 'model' });
      const model = JSON.parse(init.body).model;
      return Response.json({ id: 'response', object: 'response', model, status: completed ? 'completed' : 'incomplete',
        usage: { input_tokens: 10, output_tokens: 5, total_tokens: 15 }, output: [] });
    }
  });
  context.after(() => provider.close());
  return { calls, observation, provider };
}

function complete(provider, override = {}, headers = {}) {
  return provider.fetch(LIVE_VALIDATION_RESPONSES_URL, { method: 'POST', headers,
    body: JSON.stringify({ model: luna, input: protectedInput, max_output_tokens: 100, ...override }) });
}

test('Core transport denies a fifth explained paid call and reports bounded, sanitized settled usage', async context => {
  const { provider, calls } = providerFixture(context);
  provider.beginWorkflow(firstCase);
  await provider.fetch(LIVE_VALIDATION_MODEL_URL_PREFIX + luna);
  for (const model of explainedModels) await complete(provider, { model });
  await assert.rejects(complete(provider), code('LIVE_VALIDATION_CORE_REQUEST_LIMIT'));
  const state = provider.snapshot();
  assert.equal(calls.length, 5);
  assert.equal(JSON.parse(calls[1].init.body).store, false);
  assert.equal(state.closed, true);
  assert.deepEqual(state.stages.map(({ caseId, stage, inputTokens, outputTokens, estimatedCostMicroUsd }) =>
    ({ caseId, stage, inputTokens, outputTokens, estimatedCostMicroUsd })), [
    { caseId: firstCase, stage: 'metadata', inputTokens: 0, outputTokens: 0, estimatedCostMicroUsd: 0 },
    ...explainedModels.map(model =>
      ({ caseId: firstCase, stage: 'generation', inputTokens: 10, outputTokens: 5, estimatedCostMicroUsd: observedCosts[model] }))
  ]);
  const serialized = JSON.stringify(state);
  for (const restricted of [apiKey, protectedInput]) assert.equal(serialized.includes(restricted), false);
});

test('Core denies the wrong approved model before transport and cannot replay the case', async context => {
  const { provider, calls } = providerFixture(context);
  provider.beginWorkflow(firstCase);
  await complete(provider);
  await assert.rejects(complete(provider, { model: authority }), code('LIVE_VALIDATION_CORE_MODEL_STAGE_MISMATCH'));
  assert.equal(calls.length, 1);
  assert.equal(provider.snapshot().usage.providerCalls, 1);
  await assert.rejects(complete(provider, { model: sol }), code('LIVE_VALIDATION_RUN_CLOSED'));

  const budget = createLiveValidationBudget(coreOptions);
  budget.beginWorkflow(firstCase);
  assert.throws(() => budget.reserve({ ...metadata, model: sol }), code('LIVE_VALIDATION_CORE_MODEL_STAGE_MISMATCH'));
  assert.equal(budget.snapshot().usage.requests, 0);
  assert.equal(budget.snapshot().closed, true);
});

test('Core transport rejects oversize inputs, SDK retries, unrelated stages and incomplete outputs', async context => {
  for (const [expected, call] of [
    ['LIVE_VALIDATION_INPUT_LIMIT', provider => complete(provider, { input: 'x'.repeat(14_000) })],
    ['LIVE_VALIDATION_REQUEST_INVALID', provider => complete(provider, { max_output_tokens: 4_097 })],
    ['LIVE_VALIDATION_RETRIES_FORBIDDEN', provider => complete(provider, {}, { 'x-stainless-retry-count': '1' })],
    ['LIVE_VALIDATION_STAGE_INVALID', (provider, observation) => {
      observation.moduleId = 'gaming';
      return complete(provider);
    }]
  ]) {
    const { provider, calls, observation } = providerFixture(context);
    provider.beginWorkflow(firstCase);
    await assert.rejects(call(provider, observation), code(expected));
    assert.equal(calls.length, 0);
    assert.equal(provider.snapshot().closed, true);
  }
  const { provider, calls } = providerFixture(context, { completed: false });
  provider.beginWorkflow(firstCase);
  await assert.rejects(complete(provider), code('LIVE_VALIDATION_GENERATION_INCOMPLETE'));
  assert.equal(provider.snapshot().usage.observedSpendMicroUsd, observedCosts[luna]);
  await assert.rejects(complete(provider), code('LIVE_VALIDATION_RUN_CLOSED'));
  assert.equal(calls.length, 1);
});

test('paired diagnostic caps the exact direct-first order at five generation calls and one metadata lookup', () => {
  const pairOptions = { ...coreOptions, profile: LIVE_VALIDATION_CORE_DIAGNOSTIC_PROFILE,
    limits: { ...limits, maxWorkflows: 2, maxRequests: 6 } };
  assert.deepEqual(assertLiveValidationCoreBudget(pairOptions), {
    providerCalls: 5, maxRequests: 6, maxReservedInputTokens: 70_000, maxReservedOutputTokens: 20_480,
    maxReservedTokens: 90_480, maxReservedSpendMicroUsd: 125_036
  });
  for (const override of [{ maxRequests: 5 }, { maxRequests: 7 }, { maxWorkflows: 3 }, { maxSpendMicroUsd: 125_035 }]) {
    assert.throws(() => assertLiveValidationCoreBudget({ ...pairOptions, limits: { ...pairOptions.limits, ...override } }),
      code('LIVE_VALIDATION_CORE_BUDGET_INSUFFICIENT'));
  }
  const pair = createLiveValidationBudget(pairOptions);
  const [direct, explained] = LIVE_VALIDATION_CORE_DIAGNOSTIC_CASE_IDS;
  assert.throws(() => pair.beginWorkflow(explained), code('LIVE_VALIDATION_CORE_CASE_ORDER_INVALID'));
  assert.throws(() => pair.beginWorkflow(firstCase), code('LIVE_VALIDATION_CASE_FORBIDDEN'));
  pair.beginWorkflow(direct);
  settle(pair, { ...request, model: authority });
  pair.endWorkflow();
  pair.beginWorkflow(explained);
  settle(pair, metadata);
  for (const model of explainedModels) settle(pair, { ...request, model });
  pair.endWorkflow();
  assert.equal(pair.snapshot().usage.providerCalls, 5);
  assert.equal(pair.snapshot().usage.metadataRequests, 1);
  assert.throws(() => pair.beginWorkflow(direct), code('LIVE_VALIDATION_WORKFLOW_REPLAY'));
});
