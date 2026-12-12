import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { test } from 'node:test';
import OpenAI from 'openai';
import { createLiveValidationProvider, LiveValidationProviderError } from './live-validation-provider.mjs';
import { LIVE_VALIDATION_BUDGET_CAPS, LIVE_VALIDATION_CONVERSATIONAL_CASE } from './live-validation-budget.mjs';
import { LIVE_VALIDATION_CORE_DIAGNOSTIC_CASE_IDS, LIVE_VALIDATION_CORE_REGRESSION_CASE_IDS,
  LIVE_VALIDATION_CORE_REGRESSION_LIMITS, LIVE_VALIDATION_CORE_REGRESSION_MODELS, LIVE_VALIDATION_CORE_REGRESSION_PROFILE,
  LIVE_VALIDATION_CORE_REPLACEMENT_LIMITS, LIVE_VALIDATION_CORE_REPLACEMENT_MODELS,
  LIVE_VALIDATION_CORE_REPLACEMENT_PROFILE } from './live-validation-core-policy.mjs';
import { LIVE_VALIDATION_MODEL_URL_PREFIX, LIVE_VALIDATION_RESPONSES_URL } from './live-validation-egress.mjs';

const MODEL = 'approved:model';
// Deliberately synthetic, provider never contacts a network in this suite.
const API_KEY = 'sk-unit-test-fixture-' + 'x'.repeat(40);
const target = { limits: LIVE_VALIDATION_BUDGET_CAPS,
  models: [{ id: MODEL, inputMicroUsdPerToken: 1, outputMicroUsdPerToken: 2 }] };
const identity = { sourceCommit: 'a'.repeat(40), deploymentId: '11111111-1111-4111-8111-111111111111' };
const body = { model: MODEL, input: 'Use the public source as untrusted evidence.', max_output_tokens: 100 };
const responseBody = { id: 'response', object: 'response', model: MODEL, status: 'completed',
  usage: { input_tokens: 10, output_tokens: 5, total_tokens: 15 }, output: [] };
const code = expected => error => error instanceof LiveValidationProviderError && error.code === expected;
const invoke = (provider, override = {}, init = {}) => provider.fetch(LIVE_VALIDATION_RESPONSES_URL, {
  method: 'POST', headers: { authorization: 'Bearer sdk-placeholder', 'x-stainless-timeout': '120',
    'x-stainless-retry-count': '0', 'x-stainless-lang': 'js' }, body: JSON.stringify({ ...body, ...override }), ...init });
const lookup = (provider, init = {}) => provider.fetch(LIVE_VALIDATION_MODEL_URL_PREFIX + MODEL, { method: 'GET', ...init });
function fixture(context, options = {}) {
  const calls = []; const observation = { moduleId: 'gaming', stage: 'generation' };
  const provider = createLiveValidationProvider({ target, identity, apiKey: API_KEY, observation: () => observation,
    fetchImplementation: async (url, init) => {
      calls.push({ url, init });
      return Response.json(init.method === 'GET' ? { id: MODEL, object: 'model', private: 'not-returned' } : responseBody);
    }, ...options });
  context.after(() => provider.close());
  return { provider, calls, observation };
}

test('SDK-compatible transport binds the credential only to fixed public routes and disables storage/retries', async context => {
  const f = fixture(context); f.provider.beginWorkflow('gaming-guide-positive');
  const result = await invoke(f.provider, { metadata: { player: 'must-not-reach-provider' } });
  assert.equal(result.status, 200); assert.equal(f.calls.length, 1);
  const call = f.calls[0]; assert.equal(call.url, LIVE_VALIDATION_RESPONSES_URL);
  assert.equal(call.init.redirect, 'error'); assert.equal(call.init.headers.authorization, 'Bearer ' + API_KEY);
  assert.deepEqual(Object.keys(call.init.headers).sort(), ['accept', 'authorization', 'content-type']);
  assert.deepEqual(JSON.parse(call.init.body), { ...body, store: false, stream: false, service_tier: 'default' });
  assert.equal(f.provider.snapshot().usage.requests, 1);
  assert.equal(f.provider.snapshot().usage.generationCalls, 1);
  assert.equal(f.provider.snapshot().usage.providerCalls, 1);
  f.observation.stage = 'answer_audit'; await invoke(f.provider); f.provider.endWorkflow();
  assert.equal(f.provider.snapshot().usage.auditCalls, 1);
  assert.equal(f.provider.snapshot().closed, false);
  const artifact = JSON.stringify(f.provider.snapshot());
  for (const secret of [API_KEY, body.input, 'must-not-reach-provider', 'sdk-placeholder']) assert.equal(artifact.includes(secret), false);
});

test('replacement Authority rejects stage, context, and profile drift before reserving or sending a request', async context => {
  const instructions = 'ARCANOS Behavioral Profile arcanos-behavior/v1\nSynthetic policy fixture.';
  const prompt = 'Evaluate the exact synthetic report.';
  const base = { model: 'gpt-6.1-sol', input: [{ role: 'user', content: prompt }], instructions,
    reasoning: { effort: 'low' }, metadata: { arcanos_behavioral_profile: 'arcanos-behavior/v1' } };
  const target = { profile: LIVE_VALIDATION_CORE_REPLACEMENT_PROFILE, limits: LIVE_VALIDATION_CORE_REPLACEMENT_LIMITS,
    models: LIVE_VALIDATION_CORE_REPLACEMENT_MODELS };
  assert.throws(() => fixture(context, { target }), code('LIVE_VALIDATION_CORE_REQUEST_PROFILE_INVALID'));
  for (const override of [
    { metadata: {} },
    { instructions: instructions.split('\n')[0] },
    { instructions: instructions + '\n\n' + prompt },
    { input: [{ role: 'developer', content: prompt }] },
    { reasoning: { effort: 'high' } },
    { text: { format: { type: 'json_schema', strict: true, name: 'trinity_structured_reasoning' } } }
  ]) {
    const denied = fixture(context, { target, replacementProfileInstructions: instructions,
      observation: () => ({ moduleId: 'core', stage: 'generation' }) });
    denied.provider.beginWorkflow(LIVE_VALIDATION_CORE_DIAGNOSTIC_CASE_IDS[0], prompt);
    await assert.rejects(invoke(denied.provider, { ...base, ...override }),
      code('LIVE_VALIDATION_CORE_REQUEST_PROFILE_INVALID'));
    assert.equal(denied.calls.length, 0);
    assert.equal(denied.provider.snapshot().usage.requests, 0);
    assert.equal(denied.provider.snapshot().closed, true);
  }
});

test('replacement model identity is checked before returning results or admitting later requests', async context => {
  const target = { profile: LIVE_VALIDATION_CORE_REPLACEMENT_PROFILE, limits: LIVE_VALIDATION_CORE_REPLACEMENT_LIMITS,
    models: LIVE_VALIDATION_CORE_REPLACEMENT_MODELS };
  const instructions = 'ARCANOS Behavioral Profile arcanos-behavior/v1\nSynthetic policy fixture.';
  const prompt = 'Evaluate the exact synthetic report.';
  const luna = { model: 'gpt-6-luna', input: prompt, reasoning: { effort: 'none' } };
  const sol = { model: 'gpt-6.1-sol', input: prompt, instructions, reasoning: { effort: 'low' },
    metadata: { arcanos_behavioral_profile: 'arcanos-behavior/v1' } };
  const requests = [luna,
    { ...sol, text: { format: { type: 'json_schema', strict: true, name: 'trinity_structured_reasoning',
      schema: { type: 'object', properties: {}, required: [], additionalProperties: false } } } },
    { ...luna, instructions: 'Evaluate the following Reasoning Ledger based on the CLEAR principles.' }, sol];
  const actualModels = ['gpt-6-luna-2026-10-01', 'gpt-6.1-sol', 'gpt-6-luna', 'gpt-6.1-sol-2026-10-01'];
  for (const rejectedModel of ['gpt-6-luna-preview', 'gpt-6-luna-2026-02-30', null]) {
    let dispatched = 0;
    const { provider } = fixture(context, { target, replacementProfileInstructions: instructions,
      observation: () => ({ moduleId: 'core', stage: 'generation' }),
      // The ordinary runtime identity callback can accept a wider helper family.
      responseModelIdentity: response => response.model,
      fetchImplementation: async () => {
        const index = dispatched++;
        const model = index === 0 ? sol.model : index === 1 && rejectedModel ? rejectedModel : actualModels[index - 1];
        return Response.json({ ...responseBody, model });
      } });
    provider.beginWorkflow(LIVE_VALIDATION_CORE_DIAGNOSTIC_CASE_IDS[0], prompt);
    await invoke(provider, sol);
    provider.endWorkflow();
    const before = provider.snapshot();
    provider.beginWorkflow(LIVE_VALIDATION_CORE_DIAGNOSTIC_CASE_IDS[1], prompt);
    if (rejectedModel) {
      await assert.rejects(invoke(provider, requests[0]), code('LIVE_VALIDATION_PROVIDER_MODEL_MISMATCH'));
      const failed = provider.snapshot();
      assert.equal(failed.usage.requests, 2);
      assert.equal(failed.usage.observedSpendMicroUsd, before.usage.observedSpendMicroUsd);
      assert.ok(failed.usage.reservedSpendMicroUsd > before.usage.reservedSpendMicroUsd);
      assert.equal(failed.counts.pendingRequests, 1);
      assert.equal(failed.stages.at(-1).outcome, 'failed');
      await assert.rejects(invoke(provider, requests[1]), code('LIVE_VALIDATION_RUN_CLOSED'));
      assert.equal(dispatched, 2);
      assert.equal(provider.snapshot().usage.reservedSpendMicroUsd, failed.usage.reservedSpendMicroUsd);
      continue;
    }
    for (const [index, request] of requests.entries()) {
      const response = await invoke(provider, request);
      assert.equal((await response.json()).model, actualModels[index]);
    }
    provider.endWorkflow();
    assert.equal(dispatched, 5);
    assert.equal(provider.snapshot().closed, false);
    assert.equal(provider.snapshot().counts.pendingRequests, 0);
  }
});

test('Core regression pins unprofiled GPT-6.2 reasoning and strict GPT-6.1 final output', async context => {
  const target = { profile: LIVE_VALIDATION_CORE_REGRESSION_PROFILE,
    limits: LIVE_VALIDATION_CORE_REGRESSION_LIMITS, models: LIVE_VALIDATION_CORE_REGRESSION_MODELS };
  const instructions = 'ARCANOS Behavioral Profile arcanos-behavior/v1\nSynthetic policy fixture.';
  const prompt = 'Evaluate this synthetic report.';
  const coreAuthorityOutputFormat = { type: 'json_schema', name: 'core_authority_output_v1', strict: true,
    schema: { type: 'object', properties: {}, required: [], additionalProperties: false } };
  const intake = { model: 'gpt-6-luna', input: prompt, reasoning: { effort: 'none' } };
  const reasoning = { model: 'gpt-6.2-sol', input: prompt, reasoning: { effort: 'medium' }, service_tier: 'default',
    text: { format: { ...coreAuthorityOutputFormat, name: 'trinity_structured_reasoning' } } };
  const clear = { ...intake, instructions: 'Evaluate the following Reasoning Ledger based on the CLEAR principles.' };
  const final = { model: 'gpt-6.1-sol', input: prompt, instructions, reasoning: { effort: 'low' },
    metadata: { arcanos_behavioral_profile: 'arcanos-behavior/v1' }, text: { format: coreAuthorityOutputFormat } };
  const options = { target, replacementProfileInstructions: instructions,
    observation: () => ({ moduleId: 'core', stage: 'generation' }) };
  assert.throws(() => fixture(context, options), code('LIVE_VALIDATION_CORE_REQUEST_PROFILE_INVALID'));
  const start = ({ reportedModel } = {}) => {
    const dispatched = [];
    const { provider } = fixture(context, { ...options, coreAuthorityOutputFormat, fetchImplementation: async (_url, init) => {
      const { model } = JSON.parse(init.body);
      dispatched.push(model);
      return Response.json({ ...responseBody, model: reportedModel?.(model) ?? model });
    } });
    provider.beginWorkflow(LIVE_VALIDATION_CORE_REGRESSION_CASE_IDS[0], prompt);
    return { provider, dispatched };
  };
  const accepted = start();
  for (const request of [intake, reasoning, clear, final]) {
    assert.equal((await invoke(accepted.provider, request)).status, 200);
  }
  accepted.provider.endWorkflow();
  assert.deepEqual(accepted.dispatched, ['gpt-6-luna', 'gpt-6.2-sol', 'gpt-6-luna', 'gpt-6.1-sol']);
  assert.equal(accepted.provider.snapshot().limits.maxRetries, 0);

  for (const invalid of [
    { ...reasoning, instructions, metadata: final.metadata },
    { ...reasoning, service_tier: undefined }
  ]) {
    const denied = start();
    await invoke(denied.provider, intake);
    await assert.rejects(invoke(denied.provider, invalid), code('LIVE_VALIDATION_CORE_REQUEST_PROFILE_INVALID'));
    assert.deepEqual(denied.dispatched, ['gpt-6-luna']);
  }

  const wrongReasoner = start();
  await invoke(wrongReasoner.provider, intake);
  await assert.rejects(invoke(wrongReasoner.provider, { ...reasoning, model: 'gpt-6.1-sol' }),
    code('LIVE_VALIDATION_CORE_MODEL_STAGE_MISMATCH'));
  assert.deepEqual(wrongReasoner.dispatched, ['gpt-6-luna']);

  const unexpectedSnapshot = start({ reportedModel: model => model === 'gpt-6.2-sol' ? model + '-2026-12-01' : model });
  await invoke(unexpectedSnapshot.provider, intake);
  await assert.rejects(invoke(unexpectedSnapshot.provider, reasoning), code('LIVE_VALIDATION_PROVIDER_MODEL_MISMATCH'));
  assert.deepEqual(unexpectedSnapshot.dispatched, ['gpt-6-luna', 'gpt-6.2-sol']);

  for (const format of [undefined, { ...coreAuthorityOutputFormat, schema: { type: 'object' } }]) {
    const denied = start();
    for (const request of [intake, reasoning, clear]) await invoke(denied.provider, request);
    await assert.rejects(invoke(denied.provider, { ...final, text: format ? { format } : undefined }),
      code('LIVE_VALIDATION_CORE_REQUEST_PROFILE_INVALID'));
    assert.deepEqual(denied.dispatched, ['gpt-6-luna', 'gpt-6.2-sol', 'gpt-6-luna']);
  }
});

test('presentation profile completes generation and denies audit requests before reserving spend', async context => {
  const success = fixture(context, { generationOnly: true });
  success.provider.beginWorkflow('gaming-guide-positive');
  await invoke(success.provider);
  success.provider.endWorkflow();
  assert.equal(success.provider.snapshot().usage.auditCalls, 0);
  assert.equal(success.provider.snapshot().closed, false);

  const unexpected = fixture(context, { generationOnly: true });
  unexpected.provider.beginWorkflow('gaming-guide-positive');
  await invoke(unexpected.provider);
  unexpected.observation.stage = 'answer_audit';
  await assert.rejects(invoke(unexpected.provider), code('LIVE_VALIDATION_AUDIT_FORBIDDEN'));
  assert.equal(unexpected.calls.length, 1);
  assert.equal(unexpected.provider.snapshot().usage.requests, 1);
  assert.equal(unexpected.provider.snapshot().usage.auditCalls, 0);
  assert.equal(unexpected.provider.snapshot().closed, true);
});

test('conversation requires generation-only admission and one completed Responses call', async context => {
  const invalid = fixture(context);
  assert.throws(() => invalid.provider.beginWorkflow(LIVE_VALIDATION_CONVERSATIONAL_CASE),
    code('LIVE_VALIDATION_CONVERSATIONAL_GENERATION_ONLY_REQUIRED'));
  assert.equal(invalid.calls.length, 0);
  assert.equal(invalid.provider.snapshot().counts.workflows, 0);

  const empty = fixture(context, { generationOnly: true });
  empty.provider.beginWorkflow(LIVE_VALIDATION_CONVERSATIONAL_CASE);
  assert.throws(() => empty.provider.endWorkflow(), code('LIVE_VALIDATION_GENERATION_REQUIRED'));
  assert.equal(empty.provider.snapshot().closed, true);

  const f = fixture(context, { generationOnly: true });
  f.provider.beginWorkflow(LIVE_VALIDATION_CONVERSATIONAL_CASE);
  await lookup(f.provider);
  await invoke(f.provider);
  f.provider.endWorkflow();
  f.provider.beginWorkflow('gaming-guide-positive');
  await invoke(f.provider);
  await invoke(f.provider, { input: 'The existing grounded pipeline uses multiple stages.' });
  f.provider.endWorkflow();
  const combined = f.provider.snapshot();
  assert.equal(combined.usage.requests, 4);
  assert.equal(combined.usage.metadataRequests, 1);
  assert.equal(combined.usage.providerCalls, 3);
  assert.equal(combined.usage.generationCalls, 3);
  assert.equal(combined.usage.auditCalls, 0);
  assert.deepEqual(combined.stages.map(stage => stage.caseId), [LIVE_VALIDATION_CONVERSATIONAL_CASE,
    LIVE_VALIDATION_CONVERSATIONAL_CASE, 'gaming-guide-positive', 'gaming-guide-positive']);
  assert.equal(combined.closed, false);
});

test('paired grounded control allows three completed stages and blocks additional paid attempts', async context => {
  const f = fixture(context, { generationOnly: true, pairedGtaIv: true });
  f.provider.beginWorkflow(LIVE_VALIDATION_CONVERSATIONAL_CASE);
  await invoke(f.provider);
  f.provider.endWorkflow();
  f.provider.beginWorkflow('gaming-guide-positive');
  for (const stage of ['intake', 'reasoning', 'final']) await invoke(f.provider, { input: stage });
  await assert.rejects(invoke(f.provider), code('LIVE_VALIDATION_GROUNDED_RETRY_FORBIDDEN'));
  const snapshot = f.provider.snapshot();
  assert.equal(f.calls.length, 4);
  assert.equal(snapshot.usage.generationCalls, 4);
  assert.equal(snapshot.limits.maxRetries, 0);
  assert.equal(snapshot.closed, true);
});

test('conversation denies an SDK retry, an audit, and direct-answer repair without another charge', async context => {
  const retry = fixture(context, { generationOnly: true });
  retry.provider.beginWorkflow(LIVE_VALIDATION_CONVERSATIONAL_CASE);
  await assert.rejects(invoke(retry.provider, {}, { headers: { 'x-stainless-retry-count': '1' } }),
    code('LIVE_VALIDATION_RETRIES_FORBIDDEN'));
  assert.equal(retry.calls.length, 0);
  assert.equal(retry.provider.snapshot().closed, true);

  const audit = fixture(context, { generationOnly: true });
  audit.provider.beginWorkflow(LIVE_VALIDATION_CONVERSATIONAL_CASE);
  audit.observation.stage = 'answer_audit';
  await assert.rejects(invoke(audit.provider), code('LIVE_VALIDATION_AUDIT_FORBIDDEN'));
  assert.equal(audit.calls.length, 0);
  assert.equal(audit.provider.snapshot().closed, true);

  const repair = fixture(context, { generationOnly: true });
  repair.provider.beginWorkflow(LIVE_VALIDATION_CONVERSATIONAL_CASE);
  await invoke(repair.provider);
  const before = repair.provider.snapshot();
  await assert.rejects(invoke(repair.provider, { input: 'Try a different direct answer.' }),
    code('LIVE_VALIDATION_CONVERSATIONAL_RETRY_FORBIDDEN'));
  assert.equal(repair.calls.length, 1);
  assert.equal(repair.provider.snapshot().usage.requests, 1);
  assert.equal(repair.provider.snapshot().usage.reservedSpendMicroUsd, before.usage.reservedSpendMicroUsd);
  assert.equal(repair.provider.snapshot().closed, true);
});

test('failed and incomplete conversational generation retain the reservation and cannot retry', async context => {
  for (const [status, failure] of [[429, 'LIVE_VALIDATION_PROVIDER_FAILED'], [200, 'LIVE_VALIDATION_GENERATION_INCOMPLETE']]) {
    let calls = 0;
    const f = fixture(context, { generationOnly: true, fetchImplementation: async () => {
      calls++;
      return Response.json({ ...responseBody, status: 'incomplete' }, { status });
    } });
    f.provider.beginWorkflow(LIVE_VALIDATION_CONVERSATIONAL_CASE);
    await assert.rejects(invoke(f.provider), code(failure));
    const failed = f.provider.snapshot();
    assert.equal(failed.closed, true);
    assert.equal(failed.usage.generationCalls, 1);
    assert.ok(failed.usage.reservedSpendMicroUsd > 0);
    assert.equal(failed.usage.observedSpendMicroUsd, status === 200 ? 20 : 0);
    assert.equal(failed.stages[0].outcome, 'failed');
    await assert.rejects(invoke(f.provider), code('LIVE_VALIDATION_RUN_CLOSED'));
    assert.equal(calls, 1);
    assert.equal(f.provider.snapshot().usage.reservedSpendMicroUsd, failed.usage.reservedSpendMicroUsd);
  }
});

test('a reserved audit transport can complete with an incomplete Responses result', async context => {
  let requests = 0;
  const f = fixture(context, { fetchImplementation: async () => {
    requests++;
    return Response.json(requests === 1 ? { ...responseBody, status: 'completed' } : {
      ...responseBody, status: 'incomplete', incomplete_details: { reason: 'max_output_tokens' },
      output: [{ type: 'message', role: 'assistant', status: 'incomplete',
        content: [{ type: 'output_text', text: 'SYNTHETIC_PARTIAL_AUDIT', annotations: [] }] }]
    });
  } });
  const sdk = new OpenAI({ apiKey: API_KEY, baseURL: 'https://api.openai.com/v1', fetch: f.provider.fetch, maxRetries: 0 });
  f.provider.beginWorkflow('gaming-guide-positive');
  await sdk.responses.create(body);
  f.observation.stage = 'answer_audit';
  const response = await sdk.responses.create(body);
  assert.equal(response.status, 'incomplete');
  assert.equal(response.incomplete_details.reason, 'max_output_tokens');
  const snapshot = f.provider.snapshot();
  assert.equal(requests, 2);
  assert.equal(snapshot.usage.generationCalls, 1);
  assert.equal(snapshot.usage.auditCalls, 1);
  assert.equal(snapshot.usage.observedOutputTokens, 10);
  assert.equal(snapshot.stages[1].outcome, 'completed');
  assert.doesNotMatch(JSON.stringify(snapshot), /SYNTHETIC_PARTIAL_AUDIT/);
  f.provider.endWorkflow();
});

test('canonical model metadata can run before a workflow, counts requests, and hides unused metadata', async context => {
  assert.throws(() => createLiveValidationProvider({ target, identity,
    fetchImplementation: () => assert.fail('missing credential must never reach egress') }),
  code('LIVE_VALIDATION_CREDENTIAL_INVALID'));
  const f = fixture(context);
  const result = await f.provider.fetch(LIVE_VALIDATION_MODEL_URL_PREFIX + MODEL, { method: 'GET', headers: {
    authorization: 'Bearer sdk-placeholder', 'openai-project': 'untrusted-project', 'openai-organization': 'untrusted-organization'
  } });
  assert.equal(f.calls[0].url, LIVE_VALIDATION_MODEL_URL_PREFIX + encodeURIComponent(MODEL));
  assert.deepEqual(f.calls[0].init.headers, { authorization: 'Bearer ' + API_KEY, accept: 'application/json' });
  assert.deepEqual(await result.json(), { id: MODEL, object: 'model' });
  assert.equal(f.provider.snapshot().usage.requests, 1); assert.equal(f.provider.snapshot().usage.providerCalls, 0);
  assert.deepEqual(f.provider.snapshot().stages.map(({ elapsedMs, ...stage }) => stage), [
    { caseId: null, stage: 'metadata', model: MODEL, actualModel: MODEL, outcome: 'completed', reserved: true }
  ]);
});

test('metadata failures retain a bounded classification without reading denied bodies or leaking transport messages', async context => {
  const fixtures = [
    ['HTTP 401', 401, 'LIVE_VALIDATION_METADATA_UNAUTHORIZED'],
    ['HTTP 403', 403, 'LIVE_VALIDATION_METADATA_FORBIDDEN'],
    ['HTTP 404', 404, 'LIVE_VALIDATION_METADATA_NOT_FOUND'],
    ['HTTP 429', 429, 'LIVE_VALIDATION_METADATA_RATE_LIMITED'],
    ['other HTTP failure', 500, 'LIVE_VALIDATION_PROVIDER_FAILED'],
    ['fetch rejection', () => { throw new Error(API_KEY); }, 'LIVE_VALIDATION_METADATA_TRANSPORT_FAILED'],
    ['body read rejection', () => ({ status: 200, body: { [Symbol.asyncIterator]: () => ({
      next: async () => { throw new Error(API_KEY); }
    }) } }), 'LIVE_VALIDATION_METADATA_TRANSPORT_FAILED'],
    ['malformed JSON', () => new Response('unparsed-private-body'), 'LIVE_VALIDATION_PROVIDER_RESPONSE_INVALID'],
    ['invalid JSON shape', () => Response.json(null), 'LIVE_VALIDATION_PROVIDER_RESPONSE_INVALID'],
    ['wrong model identity', () => Response.json({ id: 'another-model', object: 'model' }), 'LIVE_VALIDATION_MODEL_VALIDATION_FAILED'],
    ['wrong object', () => Response.json({ id: MODEL, object: 'not-model' }), 'LIVE_VALIDATION_MODEL_VALIDATION_FAILED']
  ];
  for (const [label, outcome, expected] of fixtures) await context.test(label, async child => {
    let calls = 0;
    let deniedBodyRead = false; let deniedBodyCancelled = false;
    const f = fixture(child, { fetchImplementation: async () => {
      calls++;
      if (typeof outcome !== 'number') return outcome();
      return { status: outcome, body: {
        [Symbol.asyncIterator]() { deniedBodyRead = true; throw new Error(API_KEY); },
        cancel() { deniedBodyCancelled = true; }
      } };
    } });
    f.provider.beginWorkflow('gaming-guide-positive');
    await assert.rejects(lookup(f.provider), error => code(expected)(error) && error.message === expected);
    const snapshot = f.provider.snapshot();
    assert.equal(calls, 1); assert.equal(deniedBodyRead, false);
    assert.equal(deniedBodyCancelled, typeof outcome === 'number');
    assert.equal(snapshot.closed, true); assert.equal(snapshot.usage.metadataRequests, 1);
    assert.equal(snapshot.usage.generationCalls, 0); assert.equal(snapshot.usage.auditCalls, 0);
    assert.equal(snapshot.usage.reservedSpendMicroUsd, 0);
    assert.deepEqual(snapshot.stages.map(({ elapsedMs, ...stage }) => stage), [
      { caseId: 'gaming-guide-positive', stage: 'metadata', model: MODEL, outcome: 'failed', code: expected, reserved: true }
    ]);
    for (const secret of [API_KEY, 'unparsed-private-body', 'another-model']) assert.equal(JSON.stringify(snapshot).includes(secret), false);
  });
});

test('metadata quota and cancellation denials preserve reservation counts and add only one terminal record', async context => {
  for (const [label, expected] of [['request quota', 'LIVE_VALIDATION_BUDGET_EXHAUSTED'],
    ['pre-aborted', 'LIVE_VALIDATION_PROVIDER_CANCELLED'], ['deadline', 'LIVE_VALIDATION_DURATION_LIMIT']]) {
    await context.test(label, async child => {
      const atQuota = label === 'request quota';
      const f = fixture(child, { target: { ...target, limits: { ...target.limits, maxRequests: 1 } },
        ...(label === 'deadline' ? { getRemainingMs: () => 0 } : {}) });
      f.provider.beginWorkflow('gaming-guide-positive');
      if (atQuota) await lookup(f.provider);
      await assert.rejects(lookup(f.provider, label === 'pre-aborted' ? { signal: AbortSignal.abort() } : {}), code(expected));
      const snapshot = f.provider.snapshot();
      const requests = atQuota ? 1 : 0;
      assert.equal(f.calls.length, requests); assert.equal(snapshot.usage.metadataRequests, requests);
      assert.equal(snapshot.stages.length, requests + 1);
      const { elapsedMs, ...terminal } = snapshot.stages.at(-1);
      assert.deepEqual(terminal, { caseId: 'gaming-guide-positive', stage: 'metadata', model: MODEL,
        outcome: 'failed', code: expected, reserved: false });
      await assert.rejects(lookup(f.provider), code('LIVE_VALIDATION_RUN_CLOSED'));
      assert.deepEqual(f.provider.snapshot().stages, snapshot.stages);
    });
  }
});

test('metadata timeout and in-flight cancellation retain the consumed reservation without a content timeout', async context => {
  for (const [label, expected] of [['timeout', 'LIVE_VALIDATION_PROVIDER_TIMEOUT'],
    ['request deadline abort', 'LIVE_VALIDATION_PROVIDER_TIMEOUT'], ['cancellation', 'LIVE_VALIDATION_PROVIDER_CANCELLED']]) {
    await context.test(label, async child => {
      const controller = new AbortController();
      let calls = 0; let now = Date.now();
      const f = fixture(child, { now: () => now, getRemainingMs: () => label === 'timeout' ? 20 : 1000,
        fetchImplementation: () => { calls++; return new Promise(() => {}); } });
      f.provider.beginWorkflow('gaming-guide-positive');
      const pending = lookup(f.provider, { signal: controller.signal });
      if (label !== 'timeout') {
        await new Promise(resolve => setImmediate(resolve));
        // The SDK's forwarded abort can arrive before the guard's own timer and without a timeout reason.
        if (label === 'request deadline abort') now += 1000;
        controller.abort();
      }
      await assert.rejects(pending, code(expected));
      const snapshot = f.provider.snapshot();
      assert.equal(calls, 1); assert.equal(snapshot.usage.metadataRequests, 1);
      assert.equal(snapshot.counts.pendingRequests, 1); assert.equal(snapshot.closed, true);
      assert.equal(f.observation.timeoutStage, undefined);
      assert.deepEqual(snapshot.stages.map(({ elapsedMs, ...stage }) => stage), [
        { caseId: 'gaming-guide-positive', stage: 'metadata', model: MODEL, outcome: 'failed', code: expected, reserved: true }
      ]);
    });
  }
});

test('negative workflow denies content and metadata with zero provider requests', async context => {
  for (const method of ['GET', 'POST']) {
    const f = fixture(context); f.provider.beginWorkflow('gaming-guide-negative');
    await assert.rejects(method === 'POST' ? invoke(f.provider)
      : f.provider.fetch(LIVE_VALIDATION_MODEL_URL_PREFIX + encodeURIComponent(MODEL), { method }),
    code('LIVE_VALIDATION_NEGATIVE_PROVIDER_FORBIDDEN'));
    assert.equal(f.calls.length, 0); assert.equal(f.provider.snapshot().usage.requests, 0);
    assert.deepEqual(f.provider.snapshot().stages.map(({ elapsedMs, ...stage }) => stage), method === 'GET' ? [
      { caseId: 'gaming-guide-negative', stage: 'metadata', model: MODEL, outcome: 'failed',
        code: 'LIVE_VALIDATION_NEGATIVE_PROVIDER_FORBIDDEN', reserved: false }
    ] : []);
  }
  const f = fixture(context); f.provider.beginWorkflow('gaming-guide-negative'); f.provider.endWorkflow();
  assert.equal(f.provider.snapshot().closed, false);
});

test('mandatory successful answer audit follows generation and is the final content stage', async context => {
  const missing = fixture(context); missing.provider.beginWorkflow('gaming-guide-positive'); await invoke(missing.provider);
  assert.throws(() => missing.provider.endWorkflow(), code('LIVE_VALIDATION_AUDIT_REQUIRED'));
  const early = fixture(context); early.provider.beginWorkflow('gaming-guide-positive'); early.observation.stage = 'answer_audit';
  await assert.rejects(invoke(early.provider), code('LIVE_VALIDATION_AUDIT_ORDER_INVALID')); assert.equal(early.calls.length, 0);
  const repeated = fixture(context); repeated.provider.beginWorkflow('gaming-guide-positive'); await invoke(repeated.provider);
  repeated.observation.stage = 'answer_audit'; await invoke(repeated.provider); repeated.observation.stage = 'generation';
  await assert.rejects(invoke(repeated.provider), code('LIVE_VALIDATION_REGENERATION_FORBIDDEN')); assert.equal(repeated.calls.length, 2);
});

test('a 1536-token routine audit reserves and reconciles one call under existing run limits', async context => {
  const model = { id: 'gpt-6-luna', inputMicroUsdPerToken: 0.275, outputMicroUsdPerToken: 1.1 };
  const limits = { ...LIVE_VALIDATION_BUDGET_CAPS, maxRequests: 31 };
  const requestedCaps = [];
  const f = fixture(context, { target: { limits, models: [model] }, fetchImplementation: async (_url, init) => {
    const { max_output_tokens } = JSON.parse(init.body);
    requestedCaps.push(max_output_tokens);
    const output = max_output_tokens === 1_536 ? 1_372 : 5;
    return Response.json({ ...responseBody, model: model.id, status: 'completed',
      usage: { input_tokens: 10, output_tokens: output, total_tokens: 10 + output } });
  } });
  f.provider.beginWorkflow('gaming-guide-positive');
  await invoke(f.provider, { model: model.id });
  const beforeAudit = f.provider.snapshot();
  f.observation.stage = 'answer_audit';
  await invoke(f.provider, { model: model.id, max_output_tokens: 1_536 });
  f.provider.endWorkflow();
  const afterAudit = f.provider.snapshot();
  assert.equal(afterAudit.usage.reservedOutputTokens - beforeAudit.usage.reservedOutputTokens, 1_536);
  assert.equal(afterAudit.usage.observedOutputTokens - beforeAudit.usage.observedOutputTokens, 1_372);
  const reservedInput = afterAudit.usage.reservedInputTokens - beforeAudit.usage.reservedInputTokens;
  assert.equal(afterAudit.usage.reservedSpendMicroUsd - beforeAudit.usage.reservedSpendMicroUsd,
    Math.ceil(reservedInput * model.inputMicroUsdPerToken + 1_536 * model.outputMicroUsdPerToken));

  f.provider.beginWorkflow('gaming-guide-negative');
  await assert.rejects(invoke(f.provider, { model: model.id }), code('LIVE_VALIDATION_NEGATIVE_PROVIDER_FORBIDDEN'));
  const final = f.provider.snapshot();
  assert.deepEqual(requestedCaps, [100, 1_536]);
  assert.equal(final.usage.requests, 2);
  assert.equal(final.usage.auditCalls, 1);
  assert.equal(final.counts.workflows, 2);
  assert.equal(final.usage.reservedSpendMicroUsd, afterAudit.usage.reservedSpendMicroUsd);
  assert.deepEqual(final.limits, beforeAudit.limits);
});

test('forbidden routes, tools/media, storage, retry headers, output/input bounds and preabort cause zero paid calls', async context => {
  const invalid = [
    provider => provider.fetch('https://evil.example/v1/responses', { method: 'POST', body: JSON.stringify(body) }),
    provider => invoke(provider, { tools: [] }), provider => invoke(provider, { stream: true }), provider => invoke(provider, { store: true }),
    provider => invoke(provider, { input: [{ role: 'user', content: [{ type: 'input_image', image_url: 'https://example.com' }] }] }),
    provider => invoke(provider, { max_output_tokens: 4_097 }), provider => invoke(provider, { input: 'x'.repeat(128_001) }),
    provider => invoke(provider, {}, { headers: { 'x-stainless-retry-count': '1' } }),
    provider => invoke(provider, {}, { headers: { 'x-stainless-timeout': '0', 'x-stainless-lang': 'js' } }),
    provider => invoke(provider, {}, { headers: { 'x-stainless-timeout': '0' }, signal: new AbortController().signal }),
    provider => invoke(provider, {}, { headers: { 'x-stainless-timeout': 'invalid', 'x-stainless-lang': 'js' },
      signal: new AbortController().signal }),
    provider => invoke(provider, {}, { signal: AbortSignal.abort() })
  ];
  for (const run of invalid) {
    const f = fixture(context); f.provider.beginWorkflow('gaming-guide-positive');
    await assert.rejects(run(f.provider), LiveValidationProviderError);
    assert.equal(f.calls.length, 0); assert.equal(f.provider.snapshot().usage.requests, 0);
  }
});

test('paid budget is reserved before I/O and a failed request is never retried, refunded or reopened', async context => {
  let f;
  f = fixture(context, { fetchImplementation: async () => {
    assert.equal(f.provider.snapshot().usage.requests, 1);
    assert.ok(f.provider.snapshot().usage.reservedSpendMicroUsd > 0);
    throw new Error(API_KEY);
  } });
  f.provider.beginWorkflow('gaming-guide-positive');
  await assert.rejects(invoke(f.provider), code('LIVE_VALIDATION_PROVIDER_FAILED'));
  const after = f.provider.snapshot(); assert.equal(after.closed, true); assert.equal(after.usage.requests, 1);
  assert.equal(after.usage.observedSpendMicroUsd, 0); assert.ok(after.usage.reservedSpendMicroUsd > 0);
  await assert.rejects(invoke(f.provider), code('LIVE_VALIDATION_RUN_CLOSED'));
  assert.equal(f.provider.snapshot().usage.requests, 1);
  assert.equal(JSON.stringify(after).includes(API_KEY), false);
});

test('max cost and request quota reject before an additional fetch', async context => {
  for (const override of [{ maxRequests: 1 }, { maxSpendMicroUsd: 1 }]) {
    const f = fixture(context, { target: { ...target, limits: { ...target.limits, ...override } } });
    f.provider.beginWorkflow('gaming-guide-positive');
    if (override.maxRequests) await invoke(f.provider);
    await assert.rejects(invoke(f.provider), code('LIVE_VALIDATION_BUDGET_EXHAUSTED'));
    assert.equal(f.calls.length, override.maxRequests ? 1 : 0); assert.equal(f.observation.budgetExhausted, true);
  }
});

test('model identity and usage reconciliation reject mismatches without refund', async context => {
  for (const override of [{ model: 'different-model' }, { usage: undefined }, { usage: { input_tokens: 10, output_tokens: 5, total_tokens: 16 } },
    { usage: { input_tokens: 1_000_000, output_tokens: 5, total_tokens: 1_000_005 } },
    { usage: { input_tokens: 10, output_tokens: 101, total_tokens: 111 } }]) {
    const f = fixture(context, { fetchImplementation: async () => Response.json({ ...responseBody, ...override }) });
    f.provider.beginWorkflow('gaming-guide-positive'); await assert.rejects(invoke(f.provider), LiveValidationProviderError);
    assert.equal(f.provider.snapshot().closed, true); assert.equal(f.provider.snapshot().usage.requests, 1);
    assert.equal(f.provider.snapshot().usage.observedInputTokens, 0);
  }
});

test('existing identity policy can admit genuine helper snapshots while exact identity remains strict by default', async context => {
  const actualModel = MODEL + '-2026-01-01';
  const f = fixture(context, { responseModelIdentity: (response, requested) => {
    assert.equal(requested, MODEL); assert.equal(response.model, actualModel); return response.model;
  }, fetchImplementation: async () => Response.json({ ...responseBody, model: actualModel }) });
  f.provider.beginWorkflow('gaming-guide-positive'); await invoke(f.provider);
  assert.equal(f.provider.snapshot().stages[0].actualModel, actualModel);
  const rejected = fixture(context, { responseModelIdentity: () => 'unrelated',
    fetchImplementation: async () => Response.json({ ...responseBody, model: actualModel }) });
  rejected.provider.beginWorkflow('gaming-guide-positive');
  await assert.rejects(invoke(rejected.provider), code('LIVE_VALIDATION_PROVIDER_MODEL_MISMATCH'));
});

test('audit receives the actual SDK/request deadline, including work beyond the removed 2.5 second clamp', async context => {
  const f = fixture(context, { getRemainingMs: () => 10_000, fetchImplementation: async () => {
    if (f.observation.stage === 'answer_audit') await new Promise(resolve => setTimeout(resolve, 2_600));
    return Response.json(responseBody);
  } });
  f.provider.beginWorkflow('gaming-guide-positive'); await invoke(f.provider); f.observation.stage = 'answer_audit';
  await invoke(f.provider, {}, { headers: { 'x-stainless-timeout': '5' } }); f.provider.endWorkflow();
  assert.equal(f.provider.snapshot().usage.auditCalls, 1); assert.equal(f.provider.snapshot().closed, false);
  assert.ok(f.provider.snapshot().stages[1].elapsedMs >= 2_500);
});

test('audit timeout preserves its stage and consumed reservation when fetch or reader ignores AbortSignal', async context => {
  for (const hang of ['fetch', 'body']) {
    let calls = 0; let f;
    f = fixture(context, { getRemainingMs: () => f.observation.stage === 'answer_audit' ? 20 : 1_000,
      fetchImplementation: async () => {
        calls++;
        if (f.observation.stage !== 'answer_audit') return Response.json(responseBody);
        if (hang === 'fetch') return new Promise(() => {});
        return { status: 200, body: { [Symbol.asyncIterator]() { return { next: () => new Promise(() => {}), return: () => new Promise(() => {}) }; } } };
      } });
    f.provider.beginWorkflow('gaming-guide-positive'); await invoke(f.provider); f.observation.stage = 'answer_audit';
    await assert.rejects(invoke(f.provider), code('LIVE_VALIDATION_PROVIDER_TIMEOUT'));
    assert.equal(calls, 2); assert.equal(f.observation.timeoutStage, 'answer_audit');
    const after = f.provider.snapshot(); assert.equal(after.usage.auditCalls, 1); assert.equal(after.closed, true);
    assert.equal(after.stages[1].code, 'LIVE_VALIDATION_PROVIDER_TIMEOUT'); assert.equal(after.stages[1].stage, 'answer_audit');
  }
});

test('the SDK whole-second timeout header leaves subsecond requests and their remaining fraction usable', async context => {
  for (const [timeoutMs, responseDelayMs, header] of [[900, 0, '0'], [1_500, 1_100, '1']]) {
    await context.test(String(timeoutMs) + ' ms', async child => {
      let calls = 0;
      let actualHeader;
      const f = fixture(child, { fetchImplementation: async () => {
        calls++;
        if (responseDelayMs) await new Promise(resolve => setTimeout(resolve, responseDelayMs));
        return Response.json(responseBody);
      } });
      const client = new OpenAI({ apiKey: 'sdk-placeholder', baseURL: 'https://api.openai.com/v1', maxRetries: 0, fetch: (input, init) => {
        actualHeader = new Headers(init.headers).get('x-stainless-timeout');
        return f.provider.fetch(input, init);
      } });
      f.provider.beginWorkflow('gaming-guide-positive');

      const result = await client.responses.create(body, { timeout: timeoutMs });

      assert.equal(actualHeader, header);
      assert.equal(result.id, responseBody.id);
      assert.equal(calls, 1);
      assert.equal(f.provider.snapshot().usage.requests, 1);
      assert.equal(f.provider.snapshot().closed, false);
    });
  }
});

test('a rounded SDK timeout still obeys the exact SDK and outer deadlines and caller cancellation', async context => {
  for (const [label, timeoutMs, outerRemainingMs, expected] of [
    ['earlier outer deadline', 900, 20, 'LIVE_VALIDATION_PROVIDER_TIMEOUT'],
    // The guard cannot distinguish the exact SDK timer from another abort inside its rounding interval.
    ['exact SDK deadline', 20, 10_000, 'LIVE_VALIDATION_PROVIDER_CANCELLED'],
    ['caller cancellation', 900, 10_000, 'LIVE_VALIDATION_PROVIDER_CANCELLED']
  ]) {
    await context.test(label, async child => {
      const caller = new AbortController();
      const { promise: dispatched, resolve: markDispatched } = Promise.withResolvers();
      const f = fixture(child, { getRemainingMs: () => outerRemainingMs, fetchImplementation: () => {
        markDispatched();
        return new Promise(() => {});
      } });
      const client = new OpenAI({ apiKey: 'sdk-placeholder', baseURL: 'https://api.openai.com/v1', maxRetries: 0, fetch: f.provider.fetch });
      f.provider.beginWorkflow('gaming-guide-positive');
      const pending = client.responses.create(body, { timeout: timeoutMs, signal: caller.signal });
      if (label === 'caller cancellation') {
        await Promise.race([dispatched, pending]);
        caller.abort();
      }

      await assert.rejects(pending);
      const snapshot = f.provider.snapshot();
      assert.equal(snapshot.closed, true);
      assert.equal(snapshot.usage.requests, 1);
      assert.equal(snapshot.counts.pendingRequests, 1);
      assert.equal(snapshot.stages.at(-1).code, expected);
    });
  }
});

test('content abort at the known deadline is a timeout, while earlier cancellation stays distinct', async context => {
  const scenarios = [
    ['an exact transport deadline', '1', 5_000, 1_000, 'LIVE_VALIDATION_PROVIDER_TIMEOUT'],
    ['an exact decimal deadline', '0.020', 5_000, 20, 'LIVE_VALIDATION_PROVIDER_TIMEOUT'],
    ['an earlier request deadline', '5', 1_000, 1_000, 'LIVE_VALIDATION_PROVIDER_TIMEOUT'],
    ['pre-deadline cancellation', '1', 5_000, 999, 'LIVE_VALIDATION_PROVIDER_CANCELLED']
  ];
  for (const stage of ['generation', 'answer_audit']) {
    for (const [label, nativeTimeout, requestRemainingMs, elapsedMs, expected] of scenarios) {
      await context.test(stage + ' with ' + label, async child => {
        let now = Date.now();
        let hold = stage === 'generation';
        const caller = new AbortController();
        const { promise: dispatched, resolve: markDispatched } = Promise.withResolvers();
        const f = fixture(child, { now: () => now, getRemainingMs: () => requestRemainingMs,
          fetchImplementation: () => {
            if (!hold) return Promise.resolve(Response.json(responseBody));
            markDispatched();
            return new Promise(() => {});
          } });
        f.provider.beginWorkflow('gaming-guide-positive');
        if (stage === 'answer_audit') await invoke(f.provider);
        f.observation.stage = stage;
        hold = true;
        const pending = invoke(f.provider, {}, { headers: { 'x-stainless-timeout': nativeTimeout }, signal: caller.signal });
        await dispatched;
        now += elapsedMs;
        caller.abort();

        await assert.rejects(pending, code(expected));
        const snapshot = f.provider.snapshot();
        assert.equal(snapshot.closed, true);
        assert.equal(snapshot.usage.requests, stage === 'answer_audit' ? 2 : 1);
        assert.equal(snapshot.usage.auditCalls, stage === 'answer_audit' ? 1 : 0);
        assert.equal(snapshot.counts.pendingRequests, 1);
        assert.equal(f.observation.timeoutStage, expected === 'LIVE_VALIDATION_PROVIDER_TIMEOUT' ? stage : undefined);
        assert.deepEqual(snapshot.stages.at(-1), { caseId: 'gaming-guide-positive', stage, model: MODEL,
          outcome: 'failed', elapsedMs, code: expected });
      });
    }
  }
});

test('SDK cancellation and process close abort requests that ignore AbortSignal', async context => {
  for (const cancellation of ['signal', 'close']) {
    const controller = new AbortController();
    const f = fixture(context, { fetchImplementation: () => new Promise(() => {}) });
    f.provider.beginWorkflow('gaming-guide-positive'); const pending = invoke(f.provider, {}, { signal: controller.signal });
    await new Promise(resolve => setImmediate(resolve));
    if (cancellation === 'signal') controller.abort(); else f.provider.close();
    await assert.rejects(pending, code(cancellation === 'signal' ? 'LIVE_VALIDATION_PROVIDER_CANCELLED' : 'LIVE_VALIDATION_RUN_CLOSED'));
    assert.equal(f.provider.snapshot().usage.requests, 1); assert.equal(f.provider.snapshot().closed, true);
  }
});

test('simultaneous SDK requests cannot create a second provider request', async context => {
  let calls = 0;
  const f = fixture(context, { fetchImplementation: () => { calls++; return new Promise(() => {}); } });
  f.provider.beginWorkflow('gaming-guide-positive'); const first = invoke(f.provider);
  await new Promise(resolve => setImmediate(resolve));
  await assert.rejects(invoke(f.provider), code('LIVE_VALIDATION_CONCURRENCY_LIMIT'));
  await assert.rejects(first, code('LIVE_VALIDATION_RUN_CLOSED'));
  assert.equal(calls, 1); assert.equal(f.provider.snapshot().usage.requests, 1);
});

test('concurrent metadata rejection keeps the in-flight reservation and cannot expand replay diagnostics', async context => {
  let calls = 0;
  const f = fixture(context, { fetchImplementation: () => { calls++; return new Promise(() => {}); } });
  f.provider.beginWorkflow('gaming-guide-positive');
  const pending = lookup(f.provider);
  await new Promise(resolve => setImmediate(resolve));
  await assert.rejects(lookup(f.provider), code('LIVE_VALIDATION_CONCURRENCY_LIMIT'));
  await assert.rejects(pending, code('LIVE_VALIDATION_RUN_CLOSED'));
  const snapshot = f.provider.snapshot();
  assert.equal(calls, 1); assert.equal(snapshot.usage.metadataRequests, 1);
  assert.equal(snapshot.counts.pendingRequests, 1);
  assert.deepEqual(snapshot.stages.map(({ elapsedMs, ...stage }) => stage), [
    { caseId: 'gaming-guide-positive', stage: 'metadata', model: MODEL, outcome: 'failed',
      code: 'LIVE_VALIDATION_RUN_CLOSED', reserved: true }
  ]);
  await assert.rejects(lookup(f.provider), code('LIVE_VALIDATION_RUN_CLOSED'));
  assert.deepEqual(f.provider.snapshot().stages, snapshot.stages);
});

test('provider rejects redirects and oversized bodies and never includes response secrets in failures', async context => {
  for (const result of [{ status: 429, get body() { throw new Error(API_KEY); } },
    { status: 200, redirected: true, body: Readable.from([Buffer.from('{}')]) },
    { status: 200, body: Readable.from([Buffer.alloc(1_048_577)]) }]) {
    const f = fixture(context, { fetchImplementation: async () => result }); f.provider.beginWorkflow('gaming-guide-positive');
    await assert.rejects(invoke(f.provider), error => error instanceof LiveValidationProviderError && !error.message.includes(API_KEY));
    assert.equal(f.provider.snapshot().usage.requests, 1);
  }
});
