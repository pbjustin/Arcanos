import assert from 'node:assert/strict';
import test from 'node:test';
import { LIVE_VALIDATION_MODEL_URL_PREFIX, LIVE_VALIDATION_RESPONSES_URL } from './live-validation-egress.mjs';
import { SEMANTIC_LIVE_AUDIT_DEADLINE_MS, SEMANTIC_LIVE_LIMITS, SEMANTIC_LIVE_MODELS, SEMANTIC_LIVE_ROLES, SEMANTIC_LIVE_STAGES } from './live-validation-semantic-evidence-policy.mjs';
import { createSemanticLiveBudget, createSemanticLiveProvider, MAX_CONSECUTIVE_FAILURES, semanticLiveRole } from './live-validation-semantic-evidence-provider.mjs';

const behavior = { id: 'arcanos-behavior/v1', instructions: 'Reviewed profile' };
const key = 'sk-' + 'k'.repeat(40);
const stage = { ...SEMANTIC_LIVE_STAGES.workflow, durationMs: 60_000 };
const strict = (name, schema = { type: 'object' }) => ({ type: 'json_schema', strict: true, name, schema });
const prose = strict('gaming_prose_citations_v1', { type: 'object', additionalProperties: false, required: ['blocks'], properties: { blocks: { type: 'array', items: {
  type: 'object', additionalProperties: false, required: ['text', 'sourceIds'], properties: { text: { type: 'string' },
    sourceIds: { type: 'array', items: { type: 'string', enum: ['source_' + 'a'.repeat(24)] } } } } } } });
const FORMATS = { reading: strict('gaming_semantic_reading_v1'), intake: undefined, reasoning: strict('trinity_structured_reasoning'), final: prose,
  review: strict('gaming_semantic_evidence_v2'), counter: strict('gaming_semantic_counter_v1') };
const body = (role, fields = {}) => ({ model: SEMANTIC_LIVE_ROLES[role].model, input: 'Evidence', max_output_tokens: SEMANTIC_LIVE_ROLES[role].outputTokens,
  reasoning: { effort: SEMANTIC_LIVE_ROLES[role].effort }, ...(FORMATS[role] ? { text: { format: FORMATS[role] } } : {}),
  ...(role === 'final' ? { instructions: behavior.instructions + '\n\nTask', metadata: { arcanos_behavioral_profile: behavior.id, arcanos_service: 'web' } } : {}), ...fields });
const reply = (model, usage = { input_tokens: 100, output_tokens: 20, total_tokens: 120 }, fields = {}) => Response.json({ model, status: 'completed', usage,
  output: [{ type: 'message', content: [{ type: 'output_text', text: '{"ok":true}' }] }], ...fields });

const lookup = () => Response.json({ id: SEMANTIC_LIVE_ROLES.intake.model, object: 'model' });

function guard({ answer = request => request.model ? reply(request.model) : lookup(), options = {}, use = stage } = {}) {
  const sent = [];
  const provider = createSemanticLiveProvider({ stage: use, apiKey: key, behavior, assertModelIdentity: value => value.model, deadline: Date.now() + use.durationMs,
    fetchImplementation: async (url, init) => { sent.push({ url, ...init, body: init.body && JSON.parse(init.body) }); return answer(init.body ? JSON.parse(init.body) : {}, sent.length, init); }, ...options });
  const post = (slot, value, init = {}) => slot.fetch(LIVE_VALIDATION_RESPONSES_URL, { method: 'POST', body: JSON.stringify(value), ...init });
  return { provider, sent, post };
}
const code = value => ({ code: value });

test('the allowances of the stages add up to the approved ceiling, and one case fits its share', () => {
  assert.equal(SEMANTIC_LIVE_LIMITS.maxSpendMicroUsd, 6_340_000);
  assert.equal(SEMANTIC_LIVE_LIMITS.maxRequests, 599);
  for (const item of Object.values(SEMANTIC_LIVE_STAGES)) {
    assert.equal(item.cases * item.caseRequests, item.maxRequests);
    assert.equal(item.roles.flat().length + item.metadata, item.caseRequests);
    if (item.cases === 7) assert.equal(item.cases * item.caseSpendMicroUsd, item.maxSpendMicroUsd);
  }
});

test('the reviewer stage has fewer requests under way than end a run, and time for all of them at the backend\'s own limit', () => {
  const { cases, concurrency, roles, durationMs } = SEMANTIC_LIVE_STAGES.reviewer;
  assert.ok(concurrency * Math.max(...roles.map(group => group.length)) < MAX_CONSECUTIVE_FAILURES);
  assert.ok(Math.ceil(cases / concurrency) * roles.length * SEMANTIC_LIVE_AUDIT_DEADLINE_MS < durationMs);
});

test('reports a reservation before its request leaves, and again when the request has ended', async () => {
  const reports = [];
  const { provider, sent, post } = guard({ options: { onUsage: () => reports.push({ sent: sent.length, ...provider.snapshot() }) } });
  await post(provider.open('case'), body('reading'));
  assert.deepEqual(reports.map(({ sent: left, requests, pendingRequests }) => [left, requests, pendingRequests]), [[0, 1, 1], [1, 1, 0]]);
  // A process that dies now has already told what the request can cost.
  assert.equal(reports[0].spendUpperBoundMicroUsd, reports[0].reservedSpendMicroUsd);
  assert.ok(reports[0].reservedSpendMicroUsd > 0);
});

test('reserves the full price before a request leaves and never returns it', async () => {
  const { provider, sent, post } = guard();
  const slot = provider.open('case');
  const request = body('reading');
  await post(slot, request);
  const model = SEMANTIC_LIVE_MODELS.find(item => item.id === request.model);
  const reserved = Math.ceil((Buffer.byteLength(JSON.stringify(request)) + 1024) * model.inputMicroUsdPerToken + 2_048 * model.outputMicroUsdPerToken);
  const usage = provider.snapshot();
  assert.equal(usage.reservedSpendMicroUsd, reserved);
  assert.equal(usage.meteredSpendMicroUsd, Math.ceil(100 * model.inputMicroUsdPerToken + 20 * model.outputMicroUsdPerToken));
  assert.equal(usage.spendUpperBoundMicroUsd, usage.meteredSpendMicroUsd);
  assert.deepEqual({ role: slot.requests[0].role, outcome: slot.requests[0].outcome, tokens: slot.requests[0].outputTokens, cost: slot.requests[0].costMicroUsd },
    { role: 'reading', outcome: 'completed', tokens: 20, cost: usage.meteredSpendMicroUsd });
  assert.equal(slot.replies.reading, '{"ok":true}');
  // The credential is added here. Local metadata, storage and streaming are not sent.
  assert.equal(new Headers(sent[0].headers).get('authorization'), 'Bearer ' + key);
  assert.deepEqual([sent[0].body.store, sent[0].body.stream, sent[0].body.service_tier, sent[0].redirect], [false, false, 'default', 'error']);
});

test('admits one request for each role, in the order of the plan, and the two reviews together', async () => {
  const { provider, sent, post } = guard();
  const slot = provider.open('case');
  await slot.fetch(LIVE_VALIDATION_MODEL_URL_PREFIX + SEMANTIC_LIVE_ROLES.intake.model, { method: 'GET' }).catch(() => assert.fail('A model lookup is part of the plan.'));
  for (const role of ['reading', 'intake', 'reasoning', 'final']) await post(slot, body(role));
  await Promise.all([post(slot, body('review')), post(slot, body('counter'))]);
  assert.deepEqual(slot.requests.map(item => item.role), ['metadata', 'reading', 'intake', 'reasoning', 'final', 'review', 'counter']);
  assert.equal(sent.length, 7);
  assert.ok(!('metadata' in sent[4].body));
  assert.equal(provider.snapshot().requests, 7);
  await assert.rejects(post(slot, body('review')), code('LIVE_VALIDATION_REQUEST_FORBIDDEN'));
  assert.equal(sent.length, 7);
  assert.equal(provider.closedBy, 'LIVE_VALIDATION_REQUEST_FORBIDDEN');
});

test('refuses a request that the plan does not describe, before it leaves, and stops the run', async () => {
  const forbidden = [
    ['a second reading', async (post, slot) => { await post(slot, body('reading')); await post(slot, body('reading')); }],
    ['a writer before its turn is over', async (post, slot) => { await post(slot, body('reasoning')); await post(slot, body('intake')); }],
    ['another effort', (post, slot) => post(slot, body('reading', { reasoning: { effort: 'high' } }))],
    ['a longer reply', (post, slot) => post(slot, body('reading', { max_output_tokens: 2_049 }))],
    ['no output limit', (post, slot) => post(slot, body('reading', { max_output_tokens: undefined }))],
    ['an unknown format', (post, slot) => post(slot, body('reading', { text: { format: strict('another_format') } }))],
    ['a format that is not strict', (post, slot) => post(slot, body('reading', { text: { format: { ...FORMATS.reading, strict: false } } }))],
    ['a review by the writer model', (post, slot) => post(slot, body('review', { model: SEMANTIC_LIVE_ROLES.final.model }))],
    ['a writer without its profile', (post, slot) => post(slot, body('final', { metadata: undefined }))],
    ['a reviewer with the writer profile', (post, slot) => post(slot, body('review', { metadata: { arcanos_behavioral_profile: behavior.id } }))],
    ['prose with an open source list', (post, slot) => post(slot, body('final', { text: { format: strict('gaming_prose_citations_v1') } }))],
    ['a retry', (post, slot) => post(slot, body('reading'), { headers: { 'x-stainless-retry-count': '1' } })],
    ['another model lookup', async (_post, slot) => { for (let n = 0; n < 2; n++) await slot.fetch(LIVE_VALIDATION_MODEL_URL_PREFIX + SEMANTIC_LIVE_ROLES.intake.model, { method: 'GET' }); }]
  ];
  for (const [name, attempt] of forbidden) {
    const { provider, sent, post } = guard();
    const slot = provider.open('case');
    await assert.rejects(attempt(post, slot), error => /^LIVE_VALIDATION_(?:REQUEST|RETRIES)_FORBIDDEN$/u.test(error.code), name);
    assert.ok(provider.closedBy, name);
    assert.equal(sent.length, slot.requests.filter(item => item.outcome === 'completed').length, name);
    await assert.rejects(post(slot, body('final')), error => error.code === provider.closedBy, name);
  }
  // The transport refuses other addresses, models, tools and stored replies by itself.
  for (const [url, value] of [['https://example.com/v1/responses', body('reading')], [LIVE_VALIDATION_RESPONSES_URL, body('reading', { model: 'gpt-other' })],
    [LIVE_VALIDATION_RESPONSES_URL, body('reading', { tools: [{ type: 'web_search' }] })], [LIVE_VALIDATION_RESPONSES_URL, body('reading', { store: true })]]) {
    const { provider, sent } = guard();
    await assert.rejects(provider.open('case').fetch(url, { method: 'POST', body: JSON.stringify(value) }), /LIVE_VALIDATION_PROVIDER_(?:URL|PAYLOAD)_FORBIDDEN/u);
    assert.equal(sent.length, 0);
  }
  assert.equal(semanticLiveRole(body('counter')), 'counter');
});

test('ends a case that outgrows its share without ending the stage', async () => {
  const { provider, sent, post } = guard();
  const large = provider.open('large');
  await assert.rejects(post(large, body('reading', { input: 'x'.repeat(SEMANTIC_LIVE_ROLES.reading.bytes) })), code('LIVE_VALIDATION_REQUEST_TOO_LARGE'));
  await assert.rejects(post(large, body('intake')), code('LIVE_VALIDATION_WORKFLOW_REQUIRED'));
  assert.equal(sent.length, 0);
  assert.deepEqual(large.requests.map(item => [item.role, item.outcome, item.code]), [['reading', 'refused', 'LIVE_VALIDATION_REQUEST_TOO_LARGE']]);
  assert.equal(provider.closedBy, undefined);
  await post(provider.open('next'), body('reading'));
  assert.equal(sent.length, 1);
  assert.throws(() => provider.open('next'), code('LIVE_VALIDATION_WORKFLOW_REPLAY'));
});

test('stops before any request that would pass the ceiling of the stage', async () => {
  const price = Math.ceil((Buffer.byteLength(JSON.stringify(body('reading'))) + 1024) * 0.25 + 2_048 * 0.5);
  const { provider, sent, post } = guard({ use: { ...stage, maxSpendMicroUsd: price * 2 + 1 } });
  await post(provider.open('one'), body('reading'));
  await post(provider.open('two'), body('reading'));
  await assert.rejects(post(provider.open('three'), body('reading')), code('LIVE_VALIDATION_BUDGET_EXHAUSTED'));
  assert.equal(sent.length, 2);
  assert.equal(provider.snapshot().reservedSpendMicroUsd, price * 2);
  assert.throws(() => provider.open('four'), code('LIVE_VALIDATION_BUDGET_EXHAUSTED'));
  const few = guard({ use: { ...stage, maxRequests: 1 } });
  const slot = few.provider.open('one');
  await few.post(slot, body('reading'));
  await assert.rejects(few.post(slot, body('intake')), code('LIVE_VALIDATION_BUDGET_EXHAUSTED'));
  // Requests in flight count too: two that fit alone do not fit together.
  let release;
  const waiting = new Promise(resolve => { release = resolve; });
  const parallel = guard({ use: { ...stage, maxSpendMicroUsd: price + 1 }, answer: async request => { await waiting; return reply(request.model); } });
  const first = parallel.post(parallel.provider.open('one'), body('reading'));
  await assert.rejects(parallel.post(parallel.provider.open('two'), body('reading')), code('LIVE_VALIDATION_BUDGET_EXHAUSTED'));
  release();
  await assert.rejects(first);
  assert.equal(parallel.sent.length, 1);
});

test('keeps the reservation of a failed request as possibly spent and goes on, until the provider stops answering', async () => {
  const { provider, post } = guard({ answer: (request, count) => count === 2 ? reply(request.model) : new Response('{}', { status: 503 }) });
  const attempt = async (name, failure = 'LIVE_VALIDATION_PROVIDER_FAILED') => {
    const slot = provider.open(name);
    if (failure) await assert.rejects(post(slot, body('reading')), code(failure)); else await post(slot, body('reading'));
    return slot;
  };
  const [first] = [await attempt('one')];
  assert.deepEqual([first.requests[0].outcome, first.requests[0].httpStatus], ['failed', 503]);
  let usage = provider.snapshot();
  assert.deepEqual([usage.meteredSpendMicroUsd, usage.unmeteredReservedMicroUsd, usage.spendUpperBoundMicroUsd, usage.failedRequests],
    [0, usage.reservedSpendMicroUsd, usage.reservedSpendMicroUsd, 1]);
  await attempt('two', null);
  assert.equal(provider.closedBy, undefined);
  for (const name of ['three', 'four', 'five', 'six']) await attempt(name);
  assert.equal(provider.closedBy, undefined);
  await attempt('seven');
  assert.equal(provider.closedBy, 'LIVE_VALIDATION_PROVIDER_UNSTABLE');
  usage = provider.snapshot();
  assert.equal(usage.spendUpperBoundMicroUsd, usage.meteredSpendMicroUsd + usage.unmeteredReservedMicroUsd);
  assert.ok(usage.spendUpperBoundMicroUsd <= usage.reservedSpendMicroUsd);
});

test('stops the run on a refused credential, another model, wrong accounting or an exceeded reservation', async () => {
  const answers = [
    ['LIVE_VALIDATION_PROVIDER_FAILED', () => new Response('{}', { status: 401 })],
    ['LIVE_VALIDATION_PROVIDER_FAILED', () => new Response('{}', { status: 403 })],
    ['LIVE_VALIDATION_PROVIDER_MODEL_MISMATCH', () => reply('gpt-other')],
    ['LIVE_VALIDATION_USAGE_INVALID', request => reply(request.model, { input_tokens: 100, output_tokens: 20, total_tokens: 119 })],
    ['LIVE_VALIDATION_USAGE_INVALID', request => reply(request.model, { input_tokens: 0, output_tokens: 0, total_tokens: 0 })],
    ['LIVE_VALIDATION_USAGE_INVALID', request => reply(request.model, { input_tokens: 0, output_tokens: 0, total_tokens: 4_900 })],
    ['LIVE_VALIDATION_USAGE_INVALID', request => reply(request.model, { input_tokens: 100, output_tokens: 2_049, total_tokens: 2_149 })],
    ['LIVE_VALIDATION_USAGE_INVALID', request => reply(request.model, null)]
  ];
  for (const [expected, answer] of answers) {
    const { provider, post } = guard({ answer });
    await assert.rejects(post(provider.open('case'), body('reading')), code(expected));
    assert.equal(provider.closedBy, expected);
    assert.throws(() => provider.open('next'), code(expected));
    // What such a reply cost is not known, so the whole reservation counts as possibly spent.
    const usage = provider.snapshot();
    assert.deepEqual([usage.meteredSpendMicroUsd, usage.spendUpperBoundMicroUsd], [0, usage.reservedSpendMicroUsd]);
  }
});

test('a stop ends the request under way, and nothing leaves after it', async () => {
  const abort = new AbortController();
  const { provider, sent, post } = guard({ options: { signal: abort.signal }, answer: (_request, _count, init) => new Promise((_, reject) => init.signal.addEventListener('abort', () => reject(new Error('aborted')))) });
  const slot = provider.open('case');
  const pending = post(slot, body('reading'));
  abort.abort();
  await assert.rejects(pending, code('LIVE_VALIDATION_PROVIDER_CANCELLED'));
  await assert.rejects(post(slot, body('review')), code('LIVE_VALIDATION_CANCELLED'));
  assert.throws(() => provider.open('next'), code('LIVE_VALIDATION_CANCELLED'));
  assert.equal(sent.length, 1);
  assert.equal(guard({ options: { signal: abort.signal } }).provider.closedBy, 'LIVE_VALIDATION_CANCELLED');
});

test('abandons a request at the caller\'s time limit and closes at its own deadline', async () => {
  const hangs = (_request, _count, init) => new Promise((_, reject) => init.signal.addEventListener('abort', () => reject(new Error('aborted'))));
  const { provider, post } = guard({ answer: hangs });
  const slot = provider.open('case');
  await assert.rejects(post(slot, body('reading'), { signal: AbortSignal.timeout(20) }), code('LIVE_VALIDATION_PROVIDER_CANCELLED'));
  assert.equal(slot.requests[0].outcome, 'failed');
  assert.equal(provider.closedBy, undefined);
  let time = 1_000_000;
  const budget = createSemanticLiveBudget({ stage, deadline: time + 10_000, now: () => time });
  budget.openCase('case');
  time += 10_000;
  assert.throws(() => budget.reserve('case', { model: SEMANTIC_LIVE_MODELS[0].id, inputTokens: 1, outputTokens: 1 }), code('LIVE_VALIDATION_BUDGET_EXPIRED'));
  assert.throws(() => createSemanticLiveBudget({ stage, deadline: time + stage.durationMs + 1, now: () => time }), code('LIVE_VALIDATION_BUDGET_EXPIRED'));
  for (const apiKey of [undefined, '', 'placeholder', 'sk-short']) assert.throws(() => guard({ options: { apiKey } }), code('LIVE_VALIDATION_CREDENTIAL_INVALID'));
});
