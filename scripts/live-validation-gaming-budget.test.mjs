import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { createLiveValidationBudget, LIVE_VALIDATION_SEMANTIC_CASES as cases,
  LIVE_VALIDATION_SEMANTIC_LIMITS as limits, LIVE_VALIDATION_SEMANTIC_PROFILE as profile } from './live-validation-budget.mjs';
import { LIVE_VALIDATION_MODEL_URL_PREFIX, LIVE_VALIDATION_RESPONSES_URL } from './live-validation-egress.mjs';
import { createLiveValidationProvider } from './live-validation-provider.mjs';
import { LIVE_VALIDATION_PROJECT_ID, LIVE_VALIDATION_TARGET_VERSION, validateLiveValidationTarget } from './live-validation-target.mjs';
import { configureLiveValidationGamingReview } from './start-live-validation-runtime.mjs';

const intake = 'gpt-6-luna';
const reasoning = 'gpt-6.1-sol';
const fixtureCredential = 'sk-unit-test-fixture-' + 'x'.repeat(40);
const authority = 'ft:gaming:offline';
const identity = { sourceCommit: 'a'.repeat(40), deploymentId: '11111111-1111-4111-8111-111111111111' };
const stages = [[intake, reasoning, authority], [intake, reasoning, authority], [intake, reasoning, authority], [authority]];
// Synthetic ceilings exercise rounding and the price-dependent token cap.
const models = [[intake, 0.125, 0.5], [reasoning, 2.5, 10], [authority, 5, 20]]
  .map(([id, inputMicroUsdPerToken, outputMicroUsdPerToken]) => ({ id, inputMicroUsdPerToken, outputMicroUsdPerToken }));
const target = { version: LIVE_VALIDATION_TARGET_VERSION, repository: 'pbjustin/Arcanos', projectId: LIVE_VALIDATION_PROJECT_ID,
  environmentId: '22222222-2222-4222-8222-222222222222', environmentName: 'live-validation',
  runtimeServiceId: '33333333-3333-4333-8333-333333333333', publicOrigin: 'https://offline-fixture.up.railway.app',
  writes: false, profile, limits, models };
const local = { local: true };
const request = (model, inputTokens = 9_001) => ({ stage: 'generation', model, inputTokens, outputTokens: 4_096 });
function settle(budget, model, count) {
  const id = budget.reserve(request(model, count));
  budget.settle(id, { model, inputTokens: 20, outputTokens: 2 });
}

test('only the explicit local target can admit four semantic workflows under one immutable ceiling', () => {
  assert.equal(profile, 'gaming-semantic-v2');
  assert.deepEqual(cases, ['gaming-semantic-mission', 'gaming-semantic-quest', 'gaming-semantic-mechanic', 'gaming-guide-conversational']);
  assert.deepEqual(limits, { maxSpendMicroUsd: 2_000_000, maxRequests: 14, maxWorkflows: 4, durationMs: 600_000 });
  assert.deepEqual(validateLiveValidationTarget(target, local), target);
  assert.throws(() => validateLiveValidationTarget(target), { code: 'LIVE_VALIDATION_LOCAL_ONLY_PROFILE' });
  assert.throws(() => validateLiveValidationTarget(target, { local: 'true' }), { code: 'LIVE_VALIDATION_LOCAL_ONLY_PROFILE' });
  assert.throws(() => validateLiveValidationTarget({ ...target, writes: true }, local), { code: 'LIVE_VALIDATION_TARGET_INVALID' });
  assert.throws(() => createLiveValidationBudget({ limits, models }), { code: 'LIVE_VALIDATION_BUDGET_LIMITS_INVALID' });
  for (const [name, value] of Object.entries(limits)) {
    for (const delta of [-1, 1]) {
      const changed = { ...target, limits: { ...limits, [name]: value + delta } };
      assert.throws(() => validateLiveValidationTarget(changed, local), { code: 'LIVE_VALIDATION_TARGET_LIMITS_INVALID' });
      assert.throws(() => createLiveValidationBudget(changed), { code: 'LIVE_VALIDATION_BUDGET_LIMITS_INVALID' });
    }
  }
  const unpriced = models.map(model => ({ ...model, inputMicroUsdPerToken: 0 }));
  assert.throws(() => validateLiveValidationTarget({ ...target, models: unpriced }, local), { code: 'LIVE_VALIDATION_TARGET_MODELS_INVALID' });
  const expensive = models.map(model => ({ ...model, outputMicroUsdPerToken: 100 }));
  assert.throws(() => validateLiveValidationTarget({ ...target, models: expensive }, local),
    { code: 'LIVE_VALIDATION_SEMANTIC_BUDGET_INSUFFICIENT' });
});

test('individual budgets partition the original ceiling and refuse all other workflows', () => {
  const sum = { maxSpendMicroUsd: 0, maxRequests: 0, maxWorkflows: 0, durationMs: 0 };
  let totalTokens = 0;
  for (const [i, gamingCase] of cases.entries()) {
    const scoped = createLiveValidationBudget({ ...target, gamingCase });
    const caps = scoped.snapshot().limits;
    for (const name of Object.keys(sum)) sum[name] += caps[name];
    totalTokens += caps.maxTotalTokens;
    assert.throws(() => scoped.beginWorkflow(cases[(i + 1) % cases.length]), { code: 'LIVE_VALIDATION_CASE_FORBIDDEN' });
    scoped.beginWorkflow(gamingCase);
    assert.throws(() => scoped.reserve(request(stages[i][0], caps.maxTotalTokens)), { code: 'LIVE_VALIDATION_BUDGET_EXHAUSTED' });
    assert.equal(scoped.snapshot().usage.requests, 0);
  }
  assert.deepEqual(sum, limits);
  assert.ok(totalTokens <= createLiveValidationBudget(target).snapshot().limits.maxTotalTokens);
  assert.throws(() => createLiveValidationBudget({ ...target, gamingCase: 'unknown' }), { code: 'LIVE_VALIDATION_GAMING_CASE_INVALID' });
});

test('version case rejects another token before transport and a fourth generation even with low observed usage', () => {
  const gamingCase = 'gaming-semantic-version';
  const budget = () => createLiveValidationBudget({ ...target, gamingCase });
  const { limits: caps } = budget().snapshot();
  assert.equal(caps.maxSpendMicroUsd, 600_000);
  assert.equal(caps.maxRequests, 4);
  assert.equal(caps.maxWorkflows, 1);
  assert.equal(caps.maxRetries, 0);
  for (const excess of [0, 1]) {
    const scoped = budget();
    assert.throws(() => scoped.beginWorkflow(cases[2]), { code: 'LIVE_VALIDATION_CASE_FORBIDDEN' });
    scoped.beginWorkflow(gamingCase);
    settle(scoped, intake);
    settle(scoped, reasoning);
    const { usage } = scoped.snapshot();
    const remainingInput = caps.maxTotalTokens - usage.reservedTotalTokens - caps.maxOutputTokensPerRequest;
    if (excess) {
      assert.throws(() => settle(scoped, authority, remainingInput + excess), { code: 'LIVE_VALIDATION_BUDGET_EXHAUSTED' });
      assert.equal(scoped.snapshot().usage.requests, 2);
    } else {
      settle(scoped, authority, remainingInput);
      assert.equal(scoped.snapshot().usage.reservedTotalTokens, caps.maxTotalTokens);
      assert.ok(scoped.snapshot().usage.reservedSpendMicroUsd <= caps.maxSpendMicroUsd);
      assert.throws(() => settle(scoped, authority), { code: 'LIVE_VALIDATION_SEMANTIC_REQUEST_LIMIT' });
    }
  }
});

test('worst-case token headroom is shared, never reset or refunded by smaller observed usage', () => {
  const budget = createLiveValidationBudget(target);
  const { maxTotalTokens } = budget.snapshot().limits;
  // Three reasoning and four authority outputs could cost more than the highest input rate.
  const premium = 4_096 * (3 * (10 - 5) + 4 * (20 - 5));
  assert.equal(maxTotalTokens, Math.floor((2_000_000 - premium - 10) / 5));
  assert.ok(maxTotalTokens < 400_000);
  for (const index of [0, 1, 2]) {
    budget.beginWorkflow(cases[index]);
    for (const model of stages[index]) settle(budget, model, 30_000);
    budget.endWorkflow();
  }
  const { usage } = budget.snapshot();
  assert.ok(usage.reservedSpendMicroUsd > usage.observedSpendMicroUsd);
  budget.beginWorkflow(cases[3]);
  const excess = maxTotalTokens - usage.reservedTotalTokens - 4_096 + 1;
  assert.throws(() => budget.reserve(request(authority, excess)), { code: 'LIVE_VALIDATION_BUDGET_EXHAUSTED' });
  assert.equal(budget.snapshot().usage.reservedSpendMicroUsd, usage.reservedSpendMicroUsd);
  assert.equal(budget.snapshot().usage.requests, 9);
  assert.equal(budget.snapshot().closed, true);
});

test('case ownership, order, sufficient generation and the common deadline cannot be reset', () => {
  let now = 100;
  const budget = createLiveValidationBudget({ ...target, now: () => now });
  assert.throws(() => budget.beginWorkflow('gaming-guide-positive'), { code: 'LIVE_VALIDATION_CASE_FORBIDDEN' });
  assert.throws(() => budget.beginWorkflow(cases[1]), { code: 'LIVE_VALIDATION_SEMANTIC_CASE_ORDER_INVALID' });
  budget.beginWorkflow(cases[0]);
  for (const model of stages[0]) settle(budget, model);
  budget.endWorkflow();
  assert.throws(() => budget.beginWorkflow(cases[0]), { code: 'LIVE_VALIDATION_WORKFLOW_REPLAY' });
  now += 599_999;
  budget.beginWorkflow(cases[1]);
  now += 1;
  assert.throws(() => budget.reserve(request(intake)), { code: 'LIVE_VALIDATION_BUDGET_EXPIRED' });
  const incomplete = createLiveValidationBudget(target);
  incomplete.beginWorkflow(cases[0]);
  settle(incomplete, intake);
  assert.throws(() => incomplete.endWorkflow(), { code: 'LIVE_VALIDATION_GENERATION_REQUIRED' });
  assert.equal(incomplete.snapshot().closed, true);
});

function fixture(context, options = {}) {
  const calls = [];
  const observation = { moduleId: 'gaming', stage: 'generation' };
  const provider = createLiveValidationProvider({ target, identity, generationOnly: true,
    apiKey: fixtureCredential, observation: () => observation,
    fetchImplementation: async (_url, init) => {
      const { usage } = provider.snapshot();
      assert.equal(usage.requests, calls.length + 1);
      calls.push(init.method);
      if (init.method === 'GET') return Response.json({ id: intake, object: 'model' });
      const { model } = JSON.parse(init.body);
      return Response.json({ status: 'completed', model, usage: { input_tokens: 20, output_tokens: 2, total_tokens: 22 } });
    }, ...options });
  context.after(() => provider.close());
  return { provider, calls, observation,
    lookup: () => provider.fetch(LIVE_VALIDATION_MODEL_URL_PREFIX + intake, { method: 'GET' }),
    generate: (model, retry = '0') => provider.fetch(LIVE_VALIDATION_RESPONSES_URL, { method: 'POST',
      headers: { 'x-stainless-retry-count': retry }, body: JSON.stringify({ model, input: 'Offline question.', max_output_tokens: 4_096 }) }) };
}

test('the real guard admits exactly ten ordered generations and four optional metadata lookups without network', async context => {
  const f = fixture(context);
  for (const [i, id] of cases.entries()) {
    f.provider.beginWorkflow(id);
    await f.lookup();
    for (const model of stages[i]) await f.generate(model);
    f.provider.endWorkflow();
  }
  const { usage, counts, stages: measured } = f.provider.snapshot();
  assert.deepEqual(counts, { workflows: 4, pendingRequests: 0 });
  assert.equal(usage.requests, 14);
  assert.equal(usage.generationCalls, 10);
  assert.equal(usage.auditCalls, 0);
  assert.equal(usage.metadataRequests, 4);
  assert.equal(measured.reduce((sum, row) => sum + row.estimatedCostMicroUsd, 0), usage.observedSpendMicroUsd);
  assert.ok(usage.observedSpendMicroUsd < usage.reservedSpendMicroUsd && usage.reservedSpendMicroUsd <= 2_000_000);
  await assert.rejects(f.lookup(), { code: 'LIVE_VALIDATION_PROVIDER_FAILED' });
  assert.equal(f.calls.length, 14);
});

test('reject extra metadata, unapproved stage order, audits and retries before transport', async context => {
  for (const [name, code] of [
    ['duplicate-lookup', 'LIVE_VALIDATION_SEMANTIC_REQUEST_LIMIT'], ['late-lookup', 'LIVE_VALIDATION_SEMANTIC_REQUEST_LIMIT'],
    ['repeat-stage', 'LIVE_VALIDATION_SEMANTIC_MODEL_STAGE_MISMATCH'], ['audit', 'LIVE_VALIDATION_AUDIT_FORBIDDEN'],
    ['sdk-retry', 'LIVE_VALIDATION_RETRIES_FORBIDDEN'], ['fourth-generation', 'LIVE_VALIDATION_SEMANTIC_REQUEST_LIMIT']
  ]) {
    const f = fixture(context);
    f.provider.beginWorkflow(cases[0]);
    if (name === 'duplicate-lookup') await f.lookup();
    else if (name === 'fourth-generation') for (const model of stages[0]) await f.generate(model);
    else await f.generate(intake);
    if (name === 'audit') f.observation.stage = 'answer_audit';
    const before = f.calls.length;
    await assert.rejects(name.endsWith('lookup') ? f.lookup() : f.generate(intake, name === 'sdk-retry' ? '1' : '0'), { code });
    assert.equal(f.calls.length, before);
    assert.equal(f.provider.snapshot().closed, true);
  }
});

test('a Gaming live runtime runs the path its generation-only budget authorizes', () => {
  // These profiles refuse a review request, so a reviewed answer could only be withheld after its three paid generations.
  const written = [];
  configureLiveValidationGamingReview((name, value) => written.push([name, value]));
  assert.deepEqual(written, [['ARCANOS_GAMING_EVIDENCE_JUDGE', 'legacy']]);
  // Each runtime that builds a generation-only Gaming provider applies it before the pipeline is imported.
  for (const file of ['start-live-validation-runtime.mjs', 'live-validation-gaming-coordinated.mjs']) {
    const source = readFileSync(new URL('./' + file, import.meta.url), 'utf8');
    const applied = source.indexOf('configureLiveValidationGamingReview(writeRuntimeEnv);');
    assert.ok(applied > 0 && applied < source.indexOf("await import('../dist/services/gamingPipeline.js')"), file);
    assert.match(source, /generationOnly: true/u);
  }
});

test('a mislabelled CLEAR audit cannot use an intake slot', async context => {
  const f = fixture(context);
  f.provider.beginWorkflow(cases[0]);
  await assert.rejects(f.provider.fetch(LIVE_VALIDATION_RESPONSES_URL, { method: 'POST', body: JSON.stringify({
    model: intake, input: 'Offline ledger.', max_output_tokens: 100,
    instructions: 'Evaluate the following Reasoning Ledger based on the CLEAR principles.'
  }) }), { code: 'LIVE_VALIDATION_AUDIT_FORBIDDEN' });
  assert.equal(f.calls.length, 0);
  assert.equal(f.provider.snapshot().closed, true);
});

test('a later workflow cannot dispatch across the aggregate cost ceiling even after minimal billed usage', async context => {
  const f = fixture(context, { target: { ...target, models: models.map(model =>
    ({ ...model, inputMicroUsdPerToken: 10, outputMicroUsdPerToken: 10 })) } });
  const send = (model, length) => f.provider.fetch(LIVE_VALIDATION_RESPONSES_URL, { method: 'POST',
    body: JSON.stringify({ model, input: 'a'.repeat(length), max_output_tokens: 4_096 }) });
  f.provider.beginWorkflow(cases[0]);
  for (const model of stages[0]) await send(model, 52_000);
  f.provider.endWorkflow();
  const before = f.provider.snapshot().usage;
  assert.ok(before.reservedSpendMicroUsd < 2_000_000 && before.reservedSpendMicroUsd + (26_000 + 4_096) * 10 > 2_000_000);
  assert.equal(before.observedSpendMicroUsd, 660);
  f.provider.beginWorkflow(cases[1]);
  await assert.rejects(send(intake, 26_000), { code: 'LIVE_VALIDATION_BUDGET_EXHAUSTED' });
  assert.equal(f.calls.length, 3);
  assert.equal(f.provider.snapshot().usage.reservedSpendMicroUsd, before.reservedSpendMicroUsd);
});

test('a failed semantic dispatch consumes its reservation and stops the run', async context => {
  const f = fixture(context, { fetchImplementation: async () => { throw new Error('offline failure'); } });
  f.provider.beginWorkflow(cases[0]);
  await assert.rejects(f.generate(intake));
  const failed = f.provider.snapshot();
  assert.equal(failed.closed, true);
  assert.equal(failed.usage.requests, 1);
  assert.ok(failed.usage.reservedSpendMicroUsd > 0);
  assert.equal(failed.counts.pendingRequests, 1);
  await assert.rejects(f.generate(intake), { code: 'LIVE_VALIDATION_RUN_CLOSED' });
  assert.equal(f.provider.snapshot().usage.reservedSpendMicroUsd, failed.usage.reservedSpendMicroUsd);
});
