import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { request as httpRequest } from 'node:http';
import test from 'node:test';
import { createHostedControllerKey, readHostedPrivateKey } from './live-validation-hosted-wire.mjs';
import { LIVE_VALIDATION_INPUT_TOKEN_OVERHEAD } from './live-validation-budget.mjs';
import { defineHostedProfile, HOSTED_CREDENTIAL_CHECK_TIMEOUT_MS } from './live-validation-hosted-contract.mjs';
import { isHostedProviderKey } from './live-validation-hosted-guard.mjs';
import { HOSTED_SUITE_DEFINITIONS } from './live-validation-hosted-suite.mjs';
import { createHostedSyntheticReply } from './live-validation-hosted-synthetic.mjs';
import { lessonBody, lessonDefinition, PROVIDER_KEY, scoreDefinition, startGuard } from './live-validation-hosted-testkit.mjs';

const refused = code => ({ code });
const RESPONSES = 'https://api.openai.com/v1/responses';
const usage = (input = 40, output = 10) => ({ input_tokens: input, output_tokens: output, total_tokens: input + output });
const answer = change => ({ id: 'resp_1', object: 'response', model: 'model-a', status: 'completed', output: [], usage: usage(), ...change });
/** A provider that records every call. `reply` may throw, or return a value, a [status, value] pair or a promise. */
function provider(reply = () => answer()) {
  const calls = [];
  const fetchImplementation = async (url, init) => {
    const call = { url, method: init.method, headers: init.headers, body: init.body ? JSON.parse(init.body) : undefined, redirect: init.redirect };
    calls.push(call);
    if (url.startsWith('https://api.openai.com/v1/models/')) return Response.json({ id: url.split('/').at(-1), object: 'model' });
    const value = await reply(call, init.signal);
    return Array.isArray(value) ? Response.json(value[1], { status: value[0] }) : Response.json(value);
  };
  return { calls, fetchImplementation, generations: () => calls.filter(call => call.url === RESPONSES) };
}
const paid = (t, options = {}) => startGuard(t, { mode: 'paid', apiKey: PROVIDER_KEY, allowanceMicroUsd: 10_000_000, ...options });

test('a rehearsal answers without any provider, and only for its own admitted run', async t => {
  const guard = await startGuard(t);
  assert.equal(await guard.codeOf(await guard.respond(lessonBody('Explain sums.'))), 'LIVE_VALIDATION_RUN_CLOSED', 'before admission');
  const { reply } = await guard.admit();
  assert.equal(reply.admitted, true);
  const response = await guard.respond(lessonBody('Explain sums.'));
  assert.equal(response.status, 200);
  assert.equal((await response.json()).output[0].content[0].text, 'Add them.');
  const state = await guard.command('usage');
  assert.deepEqual(state.usage, { requests: 1, inFlight: 0, uncertain: 0, committedMicroUsd: state.usage.settledMicroUsd, settledMicroUsd: state.usage.settledMicroUsd, committedTokens: state.usage.committedTokens });
  assert.deepEqual(state.requests.map(item => [item.stage, item.unit, item.state, item.outcome]), [['answer', 'sums', 'settled', 'completed']]);
});

test('a paid run checks its credential inside its own limits, and sends only what was reviewed', async t => {
  const remote = provider();
  const guard = await paid(t, remote);
  await guard.admit();
  assert.deepEqual(remote.calls.map(call => [call.method, call.url]), [['GET', 'https://api.openai.com/v1/models/model-a']]);
  const response = await guard.respond(lessonBody('Explain sums.', { service_tier: 'priority', metadata: { note: 'private' } }));
  assert.equal(response.status, 200);
  const [call] = remote.generations();
  assert.equal(call.headers.authorization, 'Bearer ' + PROVIDER_KEY);
  assert.equal(call.redirect, 'error');
  assert.deepEqual([call.body.store, call.body.stream, call.body.service_tier, 'metadata' in call.body], [false, false, 'default', false]);
  const state = await guard.command('usage');
  assert.deepEqual(state.requests.map(item => [item.stage, item.cost]), [['credential-check', 0], ['answer', 60]]);
  assert.equal(state.usage.requests, 2, 'the lookup is an outbound request like any other');
  const everything = JSON.stringify([state, await (await fetch(guard.origin + '/identity')).json()]);
  assert.equal(everything.includes(PROVIDER_KEY), false);
  assert.equal(everything.includes('Explain sums.'), false);
});

test('a key must be absent from a rehearsal and present for a paid run', async t => {
  await assert.rejects((await startGuard(t, { apiKey: PROVIDER_KEY })).admit(), refused('LIVE_VALIDATION_HOSTED_CREDENTIAL_PRESENT'));
  await assert.rejects((await startGuard(t, { apiKey: '' })).admit(), refused('LIVE_VALIDATION_HOSTED_CREDENTIAL_PRESENT'));
  for (const apiKey of [undefined, '', 'sk-test-' + 'x'.repeat(40), 'not a key']) {
    await assert.rejects((await paid(t, { apiKey })).admit(), refused('LIVE_VALIDATION_PROVIDER_KEY_REQUIRED'));
  }
  assert.equal(isHostedProviderKey(PROVIDER_KEY), true);
});

test('one refused credential check ends the run before any generation', async t => {
  for (const [status, code] of [[401, 'LIVE_VALIDATION_PROVIDER_HTTP_401'], [404, 'LIVE_VALIDATION_PROVIDER_HTTP_404'], [500, 'LIVE_VALIDATION_PROVIDER_FAILED']]) {
    const guard = await paid(t, { fetchImplementation: async () => Response.json({ error: { message: 'private provider text ' + PROVIDER_KEY } }, { status }) });
    const value = guard.authorization();
    await assert.rejects(guard.admit(value), refused(code));
    const state = await guard.command('usage', value.runId);
    assert.deepEqual([state.open, state.closeReason, state.usage.requests, state.usage.uncertain], [false, 'CREDENTIAL_REFUSED', 1, 1]);
    assert.equal(await guard.codeOf(await guard.respond(lessonBody('Explain sums.'))), 'LIVE_VALIDATION_RUN_CLOSED');
  }
});

test('only the admitted candidate can call, and a stranger ends the run', async t => {
  for (const token of ['', 'x'.repeat(43)]) {
    const guard = await startGuard(t); await guard.admit();
    const response = await guard.respond(lessonBody('Explain sums.'), { token });
    assert.equal(response.status, 401);
    assert.equal(await guard.codeOf(response), 'LIVE_VALIDATION_HOSTED_CALLER_UNKNOWN');
    assert.equal((await guard.command('usage')).closeReason, 'LIVE_VALIDATION_HOSTED_CALLER_UNKNOWN');
    assert.equal(await guard.codeOf(await guard.respond(lessonBody('Explain sums.'))), 'LIVE_VALIDATION_RUN_CLOSED');
  }
});

test('any request that the profile does not name is refused before it leaves, and ends the run', async t => {
  const prompt = 'Explain sums.';
  const cases = {
    'another endpoint': [{ url: '/v1/chat/completions' }, lessonBody(prompt), 'LIVE_VALIDATION_PROVIDER_URL_FORBIDDEN'],
    'another path to the same endpoint': [{ url: '/v1/responses?x=1' }, lessonBody(prompt), 'LIVE_VALIDATION_PROVIDER_URL_FORBIDDEN'],
    'a stored response': [{ url: '/v1/responses/resp_1', method: 'GET' }, undefined, 'LIVE_VALIDATION_PROVIDER_URL_FORBIDDEN'],
    'a retry': [{ headers: { 'x-stainless-retry-count': '1' } }, lessonBody(prompt), 'LIVE_VALIDATION_RETRIES_FORBIDDEN'],
    'an unapproved model': [{}, lessonBody(prompt, { model: 'model-b' }), 'LIVE_VALIDATION_PROVIDER_PAYLOAD_FORBIDDEN'],
    'an unapproved model lookup': [{ url: '/v1/models/model-b', method: 'GET' }, undefined, 'LIVE_VALIDATION_MODEL_UNAPPROVED'],
    'streaming': [{}, lessonBody(prompt, { stream: true }), 'LIVE_VALIDATION_PROVIDER_PAYLOAD_FORBIDDEN'],
    'a stored answer': [{}, lessonBody(prompt, { store: true }), 'LIVE_VALIDATION_PROVIDER_PAYLOAD_FORBIDDEN'],
    'a tool': [{}, lessonBody(prompt, { tools: [{ type: 'web_search' }] }), 'LIVE_VALIDATION_PROVIDER_PAYLOAD_FORBIDDEN'],
    'a continued response': [{}, lessonBody(prompt, { previous_response_id: 'resp_1' }), 'LIVE_VALIDATION_PROVIDER_PAYLOAD_FORBIDDEN'],
    'an image': [{}, lessonBody(prompt, { input: [{ role: 'user', content: [{ type: 'input_image', image_url: 'https://example.com/a.png' }] }] }), 'LIVE_VALIDATION_PROVIDER_PAYLOAD_FORBIDDEN'],
    'an unreviewed effort': [{}, lessonBody(prompt, { reasoning: { effort: 'high' } }), 'LIVE_VALIDATION_STAGE_INVALID'],
    'no effort': [{}, lessonBody(prompt, { reasoning: undefined }), 'LIVE_VALIDATION_STAGE_INVALID'],
    'a sampling setting that the stage does not name': [{}, lessonBody(prompt, { temperature: 2 }), 'LIVE_VALIDATION_STAGE_INVALID'],
    'another sampling setting': [{}, lessonBody(prompt, { top_p: 0.1 }), 'LIVE_VALIDATION_STAGE_INVALID'],
    'an unknown reasoning setting': [{}, lessonBody(prompt, { reasoning: { effort: 'low', mode: 'extended' } }), 'LIVE_VALIDATION_STAGE_INVALID'],
    'an input that may be shortened silently': [{}, lessonBody(prompt, { truncation: 'auto' }), 'LIVE_VALIDATION_STAGE_INVALID'],
    'a longer answer': [{}, lessonBody(prompt, { max_output_tokens: 101 }), 'LIVE_VALIDATION_HOSTED_OUTPUT_LIMIT'],
    'an unbounded answer': [{}, (({ max_output_tokens: _omitted, ...body }) => body)(lessonBody(prompt)), 'LIVE_VALIDATION_HOSTED_OUTPUT_LIMIT'],
    'another question': [{}, lessonBody('Explain the weather.'), 'LIVE_VALIDATION_HOSTED_UNIT_UNKNOWN'],
    'a reviewed question that was not submitted': [{}, lessonBody('Explain angles.'), 'LIVE_VALIDATION_HOSTED_UNIT_UNKNOWN'],
    'a long input': [{}, lessonBody('x'.repeat(3_500) + prompt), 'LIVE_VALIDATION_INPUT_LIMIT']
  };
  for (const [name, [options, body, code]] of Object.entries(cases)) {
    const remote = provider(); const guard = await paid(t, remote); await guard.admit();
    const response = await guard.respond(body, options);
    assert.deepEqual([response.status, await guard.codeOf(response)], [403, code], name);
    assert.equal(remote.generations().length, 0, name);
    assert.equal(response.headers.get('x-should-retry'), 'false', name);
    const state = await guard.command('usage');
    assert.deepEqual([state.open, state.closeReason, state.refusals], [false, code, { [code]: 1 }], name);
  }
});

test('a path that a client library would have normalized is refused as it was sent', async t => {
  const guard = await startGuard(t); await guard.admit();
  const status = await new Promise((resolve, reject) => {
    const call = httpRequest(guard.origin, { method: 'POST', path: '/v1/%2e%2e/admission', headers: { authorization: 'Bearer ' + guard.secrets.provider } }, reply => { reply.resume(); resolve(reply.statusCode); });
    call.once('error', reject); call.end('{}');
  });
  assert.equal(status, 403);
  assert.equal((await guard.command('usage')).closeReason, 'LIVE_VALIDATION_PROVIDER_URL_FORBIDDEN');
});

test('embeddings are refused without a call, and model lists are answered here', async t => {
  const remote = provider(); const guard = await paid(t, remote); await guard.admit();
  assert.equal(await guard.codeOf(await guard.respond({ model: 'model-a', input: 'x' }, { url: '/v1/embeddings' })), 'LIVE_VALIDATION_HOSTED_EMBEDDINGS_NOT_IN_PROFILE');
  assert.deepEqual(await (await guard.respond(undefined, { url: '/v1/models', method: 'GET' })).json(), { object: 'list', data: [] });
  assert.equal((await (await guard.respond(undefined, { url: '/v1/models/model-a', method: 'GET' })).json()).id, 'model-a');
  assert.equal(remote.calls.length, 1, 'only the admission check left');
  assert.equal((await guard.command('usage')).open, true);
});

test('a second generation for the same question is refused, also after a failure', async t => {
  for (const reply of [() => answer(), () => { throw new Error('socket closed'); }]) {
    const remote = provider(reply); const guard = await paid(t, remote); await guard.admit();
    await (await guard.respond(lessonBody('Explain sums.'))).arrayBuffer();
    assert.equal(await guard.codeOf(await guard.respond(lessonBody('Explain sums.', { max_output_tokens: 50 }))), 'LIVE_VALIDATION_REGENERATION_FORBIDDEN');
    assert.equal(remote.generations().length, 1);
  }
});

test('the most expensive price is reserved before the request leaves, and an uncertain call keeps it', async t => {
  let during;
  const guard = await paid(t, provider(async () => { during = (await guard.command('usage')).usage; throw new Error('socket closed'); }));
  await guard.admit();
  const response = await guard.respond(lessonBody('Explain sums.'));
  assert.deepEqual([response.status, await guard.codeOf(response)], [502, 'LIVE_VALIDATION_PROVIDER_FAILED']);
  const { usage: after, open, requests } = await guard.command('usage');
  assert.equal(during.inFlight, 1);
  const reserved = requests.find(item => item.stage === 'answer');
  assert.equal(reserved.costBound, reserved.inputBound + 2 * 100);
  assert.deepEqual([during.committedMicroUsd, after.committedMicroUsd, after.settledMicroUsd, after.uncertain, open], [reserved.costBound, reserved.costBound, 0, 1, true]);
  // A failed call is not a violation: the next question may still be asked.
  await guard.submit('angles');
  assert.equal((await guard.respond(lessonBody('Explain angles.'))).status, 502);
});

test('usage that cannot be trusted keeps the reservation, and usage above it ends the run', async t => {
  for (const [value, code, committed] of [
    [answer({ usage: usage(-1, 2) }), 'LIVE_VALIDATION_USAGE_INVALID'],
    [answer({ usage: { input_tokens: 1.5, output_tokens: 2 } }), 'LIVE_VALIDATION_USAGE_INVALID'],
    [answer({ usage: undefined }), 'LIVE_VALIDATION_PROVIDER_MODEL_MISMATCH'],
    [answer({ model: 'model-a-large' }), 'LIVE_VALIDATION_PROVIDER_MODEL_MISMATCH'],
    [answer({ model: 'model-a-2026-02-31' }), 'LIVE_VALIDATION_PROVIDER_MODEL_MISMATCH'],
    [answer({ model: 'model-a-2026-13-01' }), 'LIVE_VALIDATION_PROVIDER_MODEL_MISMATCH'],
    [answer({ usage: usage(40, 101) }), 'LIVE_VALIDATION_HOSTED_USAGE_ABOVE_RESERVATION', 40 + 2 * 101]
  ]) {
    const guard = await paid(t, provider(() => value)); await guard.admit();
    const response = await guard.respond(lessonBody('Explain sums.'));
    assert.deepEqual([response.status, await guard.codeOf(response)], [403, code]);
    const state = await guard.command('usage');
    assert.deepEqual([state.open, state.closeReason], [false, code]);
    assert.equal(state.usage.committedMicroUsd, committed ?? state.requests.at(-1).costBound);
  }
  const guard = await paid(t, provider(() => answer({ model: 'model-a-2026-02-28', status: 'incomplete', incomplete_details: { reason: 'max_output_tokens' } }))); await guard.admit();
  assert.equal((await guard.respond(lessonBody('Explain sums.'))).status, 200, 'a dated snapshot of the approved model');
  assert.equal((await guard.command('usage')).requests.at(-1).outcome, 'max_output_tokens');
});

test('a response that the provider itself calls failed keeps its reservation, whatever usage it names', async t => {
  for (const change of [{ status: 'failed', usage: undefined }, { status: 'failed', usage: usage(0, 0) }, { status: 'cancelled' }, { status: undefined }]) {
    const guard = await paid(t, provider(() => answer(change))); await guard.admit();
    const response = await guard.respond(lessonBody('Explain sums.'));
    assert.deepEqual([response.status, await guard.codeOf(response)], [502, 'LIVE_VALIDATION_PROVIDER_FAILED']);
    const state = await guard.command('usage');
    assert.deepEqual([state.open, state.usage.uncertain, state.usage.settledMicroUsd, state.usage.committedMicroUsd > 0], [true, 1, 0, true]);
  }
});

test('a stage sends exactly the sampling settings that were reviewed for it', async t => {
  const { provider: base } = lessonDefinition(); const definition = lessonDefinition({ provider: { ...base, stages: [{ ...base.stages[0], sampling: { temperature: 0.2, topP: 1 } }] } });
  for (const [change, status] of [[{ temperature: 0.2, top_p: 1 }, 200], [{}, 403], [{ temperature: 0.3, top_p: 1 }, 403], [{ temperature: 0.2 }, 403]]) {
    const guard = await startGuard(t, { definition }); await guard.admit(); assert.equal((await guard.respond(lessonBody('Explain sums.', change))).status, status, JSON.stringify(change));
  }
});

test('a request that was still being read when the run ended is not sent, even if the ledger could not note the end', async t => {
  const remote = provider(); let broken = false; const fail = work => (...args) => { if (broken) throw new Error('disk'); return work(...args); };
  const guard = await paid(t, { ...remote, wrapLedger: ledger => ({ ...ledger, refuse: fail(ledger.refuse), closeRun: fail(ledger.closeRun) }) }); await guard.admit();
  const body = JSON.stringify(lessonBody('Explain sums.')); const { port } = new URL(guard.origin); let begun;
  const slow = new Promise((resolve, reject) => { begun = httpRequest({ port, host: '127.0.0.1', method: 'POST', path: '/v1/responses', headers: { authorization: 'Bearer ' + guard.secrets.provider, 'content-type': 'application/json' } }, reply => { reply.resume(); resolve(reply.statusCode); }); begun.once('error', reject); });
  begun.write(body.slice(0, 20)); await new Promise(resolve => { setTimeout(resolve, 100); }); // Its first part has arrived.
  broken = true; assert.equal((await guard.respond(lessonBody('Explain sums.'), { headers: { 'x-stainless-retry-count': '1' } })).status, 403);
  begun.end(body.slice(20)); assert.equal(await slow, 403); assert.equal(remote.generations().length, 0);
});

test('a refusal, a cut answer and a complete one are recorded as three different ends', async t => {
  const refusal = { output: [{ type: 'message', content: [{ type: 'refusal', refusal: 'private words' }] }] };
  for (const [change, outcome] of [[refusal, 'refusal'], [{ status: 'incomplete', incomplete_details: { reason: 'max_output_tokens' } }, 'max_output_tokens'], [{ status: 'incomplete', incomplete_details: { reason: 'Private words' } }, 'incomplete'], [{ output: 'text' }, 'completed'], [{}, 'completed']]) {
    const guard = await paid(t, provider(() => answer(change))); await guard.admit();
    assert.equal((await guard.respond(lessonBody('Explain sums.'))).status, 200);
    const state = await guard.command('usage');
    assert.deepEqual([state.requests.at(-1).outcome, state.requests.at(-1).state, state.open, JSON.stringify(state).toLowerCase().includes('private')], [outcome, 'settled', true, false]);
  }
});

test('a failure rehearsal fails exactly the calls that the profile names, and spends nothing', async t => {
  const failing = failure => lessonDefinition({ provider: { ...lessonDefinition().provider, requestTimeoutMs: 1_000 }, synthetic: { ...lessonDefinition().synthetic, failures: { 'answer/sums': failure } } });
  const cases = { error: [{ error: true }, 502, 'LIVE_VALIDATION_PROVIDER_FAILED'], timeout: [{ timeout: true }, 502, 'LIVE_VALIDATION_PROVIDER_CANCELLED'], refusal: [{ refusal: 'No.' }, 200, 'refusal'], cut: [{ incomplete: 'max_output_tokens' }, 200, 'max_output_tokens'], text: [{ text: 'It stops in the' }, 200, 'completed'] };
  await Promise.all(Object.entries(cases).map(async ([name, [failure, status, outcome]]) => {
    const guard = await startGuard(t, { definition: failing(failure), rehearsal: 'failures' }); await guard.admit();
    const response = await guard.respond(lessonBody('Explain sums.')); const [part] = (await response.json()).output?.[0].content ?? [];
    await guard.submit('angles'); const next = await (await guard.respond(lessonBody('Explain angles.'))).json();
    const state = await guard.command('usage'); const [first] = state.requests;
    assert.deepEqual([response.status, first.outcome, state.open, state.usage.uncertain, next.output[0].content[0].text], [status, outcome, true, status === 200 ? 0 : 1, 'Measure them.'], name);
    assert.equal(part?.refusal ?? part?.text, { refusal: 'No.', cut: 'Add t', text: 'It stops in the' }[name], name);
  }));
  // The other rehearsals of the same profile do not fail, and a profile without this list cannot be asked for it.
  const normal = await startGuard(t, { definition: failing({ error: true }) }); await normal.admit(); assert.equal((await normal.respond(lessonBody('Explain sums.'))).status, 200);
  await assert.rejects((await startGuard(t, { rehearsal: 'failures' })).admit(), refused('LIVE_VALIDATION_HOSTED_MODE_UNSUPPORTED'));
});

test('a body above the limit of the profile is not read, and ends the run', async t => {
  const guard = await startGuard(t); await guard.admit();
  const response = await guard.respond('"' + 'x'.repeat(lessonDefinition().limits.maxInputTokensPerRequest) + '"');
  assert.equal(response.status, 403);
  const state = await guard.command('usage'); assert.deepEqual([state.open, state.closeReason, state.usage.requests], [false, 'LIVE_VALIDATION_REQUEST_LIMIT', 0]);
});

test('a credential check that gets no answer ends long before a generation would', async t => {
  let asked; const reached = new Promise(resolve => { asked = resolve; });
  // This profile lets a generation take a whole minute. A lookup must not.
  const definition = lessonDefinition({ provider: { ...lessonDefinition().provider, requestTimeoutMs: 60_000 } });
  const guard = await paid(t, { definition, fetchImplementation: (_url, init) => { asked(); return once(init.signal, 'abort').then(() => { throw init.signal.reason; }); } });
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const value = guard.authorization(); const admission = guard.admit(value, undefined, null).then(() => null, error => error.code);
  await reached; t.mock.timers.tick(HOSTED_CREDENTIAL_CHECK_TIMEOUT_MS); const code = await admission; t.mock.timers.reset();
  assert.equal(code, 'LIVE_VALIDATION_PROVIDER_CANCELLED');
  const state = await guard.command('usage', value.runId); assert.deepEqual([state.open, state.closeReason, state.usage.uncertain], [false, 'CREDENTIAL_REFUSED', 1]);
  assert.ok(HOSTED_CREDENTIAL_CHECK_TIMEOUT_MS < 60_000);
});

test('a call belongs to the question that was submitted, whatever a draft quotes', async t => {
  const remote = provider(); const guard = await paid(t, remote); await guard.admit();
  await (await guard.respond(lessonBody('Explain sums.'))).arrayBuffer();
  await guard.submit('angles');
  // The backend puts the model's own draft after the question. This one repeats the first question word for word.
  const quoting = lessonBody('Explain angles.', { input: [{ role: 'user', content: 'Explain sums.' }, { role: 'user', content: 'Explain angles.' }, { role: 'developer', content: 'Draft: you asked before: Explain sums.' }] });
  assert.equal((await guard.respond(quoting)).status, 200);
  assert.deepEqual((await guard.command('usage')).requests.map(item => [item.stage, item.unit, item.earlier]), [['credential-check', 'model-a', null], ['answer', 'sums', 0], ['answer', 'angles', 1]]);
  // The other direction: a second answer for the same question is refused, even if its text leaves the question's place unclear.
  assert.equal(await guard.codeOf(await guard.respond(lessonBody('Explain angles.', { input: 'Explain angles. Explain sums.' }))), 'LIVE_VALIDATION_REGENERATION_FORBIDDEN');
  assert.equal(remote.generations().length, 2);
});

test('a violation ends the run even if the ledger cannot write it down', async t => {
  const remote = provider();
  const guard = await paid(t, { ...remote, wrapLedger: ledger => ({ ...ledger, refuse() { throw new Error('disk full'); } }) }); await guard.admit();
  assert.equal(await guard.codeOf(await guard.respond(lessonBody('Explain sums.'), { headers: { 'x-stainless-retry-count': '1' } })), 'LIVE_VALIDATION_RETRIES_FORBIDDEN');
  assert.equal(await guard.codeOf(await guard.respond(lessonBody('Explain sums.'))), 'LIVE_VALIDATION_RUN_CLOSED');
  assert.equal(remote.generations().length, 0);
});

test('a provider refusal that would repeat ends the run, and its text stays inside', async t => {
  for (const status of [401, 403, 404, 429]) {
    const guard = await paid(t, provider(() => [status, { error: { message: 'secret account detail' } }])); await guard.admit();
    const text = await (await guard.respond(lessonBody('Explain sums.'))).text();
    assert.deepEqual(JSON.parse(text), { error: { code: `LIVE_VALIDATION_PROVIDER_HTTP_${status}` } });
    assert.equal((await guard.command('usage')).closeReason, `LIVE_VALIDATION_PROVIDER_HTTP_${status}`);
  }
  const guard = await paid(t, provider(() => [500, {}])); await guard.admit();
  assert.equal(await guard.codeOf(await guard.respond(lessonBody('Explain sums.'))), 'LIVE_VALIDATION_PROVIDER_FAILED');
  assert.equal((await guard.command('usage')).open, true);
});

test('a maximum rehearsal accounts for the refused reservation without counting it as a dispatch', async t => {
  const definition = lessonDefinition({ limits: { ...lessonDefinition().limits, maxSpendMicroUsd: 100 } });
  const guard = await startGuard(t, { definition, rehearsal: 'maximum' });
  await guard.admit();
  assert.equal(await guard.codeOf(await guard.respond(lessonBody('Explain sums.'))), 'LIVE_VALIDATION_HOSTED_SPEND_LIMIT');
  const { usage, refusedReservation, open } = await guard.command('close');
  assert.deepEqual([open, usage.requests, usage.committedMicroUsd], [false, 0, 0]);
  assert.deepEqual(Object.keys(refusedReservation).sort(), ['costMicroUsd', 'earlier', 'inputTokens', 'model', 'outputTokens', 'stage', 'unit']);
  assert.equal(refusedReservation.costMicroUsd, refusedReservation.inputTokens + 2 * refusedReservation.outputTokens);
  assert.ok(refusedReservation.costMicroUsd > definition.limits.maxSpendMicroUsd);
});

test('requests, spend and tokens stop the next call exactly at the limit', async t => {
  const limits = lessonDefinition().limits;
  const cases = [
    ['LIVE_VALIDATION_HOSTED_REQUEST_LIMIT', { maxRequests: 2 }],
    ['LIVE_VALIDATION_HOSTED_SPEND_LIMIT', { maxSpendMicroUsd: 2_000 }],
    ['LIVE_VALIDATION_HOSTED_TOKEN_LIMIT', { maxTotalTokens: 2_000, maxInputTokensPerRequest: 1_300 }]
  ];
  for (const [code, change] of cases) {
    // The first call reports exactly what it had reserved, which is the most expensive valid outcome.
    const remote = provider(({ body }) => answer({ usage: usage(Buffer.byteLength(JSON.stringify(body)) + LIVE_VALIDATION_INPUT_TOKEN_OVERHEAD, 100) }));
    const guard = await paid(t, { ...remote, definition: lessonDefinition({ limits: { ...limits, ...change } }) });
    await guard.admit();
    assert.equal((await guard.respond(lessonBody('Explain sums.'))).status, 200, code);
    await guard.submit('angles');
    assert.equal(await guard.codeOf(await guard.respond(lessonBody('Explain angles.'))), code);
    assert.equal(remote.generations().length, 1, code);
    const state = await guard.command('usage');
    assert.equal(state.closeReason, code);
    assert.ok(state.usage.committedMicroUsd <= state.limits.maxSpendMicroUsd && state.usage.committedTokens <= state.limits.maxTotalTokens);
  }
});

test('an envelope that fits the reservations exactly is enough, and one microUSD less is not', async t => {
  const run = async maxSpendMicroUsd => {
    // No call ever answers, so both reservations stay at their highest price.
    const guard = await paid(t, { definition: lessonDefinition({ limits: { ...lessonDefinition().limits, maxSpendMicroUsd } }), ...provider(() => { throw new Error('socket closed'); }) });
    await guard.admit(undefined, undefined, null);
    for (const [unit, prompt] of [['sums', 'Explain sums.'], ['angles', 'Explain angles.']]) { await guard.submit(unit); await (await guard.respond(lessonBody(prompt))).arrayBuffer(); }
    return guard.command('usage');
  };
  const { usage: { committedMicroUsd } } = await run(6_000);
  assert.deepEqual((({ open, usage: used }) => [open, used.requests, used.committedMicroUsd])(await run(committedMicroUsd)), [true, 3, committedMicroUsd]);
  const short = await run(committedMicroUsd - 1);
  assert.deepEqual([short.usage.requests, short.closeReason], [2, 'LIVE_VALIDATION_HOSTED_SPEND_LIMIT']);
});

test('parallel calls cannot share one reservation or pass the concurrency limit', async t => {
  let release; const held = new Promise(resolve => { release = resolve; });
  const remote = provider(async () => { await held; return answer(); });
  const guard = await paid(t, remote); await guard.admit();
  const responses = [1, 2, 3].map(() => guard.respond(lessonBody('Explain sums.')));
  const codes = [];
  for (const response of responses) response.then(async reply => { codes.push(reply.ok ? 'OK' : await guard.codeOf(reply)); });
  while (codes.length < 2) await new Promise(resolve => setTimeout(resolve, 10));
  release(); await Promise.allSettled(responses);
  assert.equal(remote.generations().length, 1);
  assert.ok(codes.includes('LIVE_VALIDATION_CONCURRENCY_LIMIT'), codes.join());
  assert.equal((await guard.command('usage')).usage.requests, 2);
});

test('another profile gets its own limits: two parallel stages of one unit', async t => {
  const guard = await startGuard(t, { definition: scoreDefinition(), definitions: [lessonDefinition(), scoreDefinition()] }); await guard.admit();
  const question = lessonBody('Who won the final?');
  const first = guard.respond(question);
  while ((await guard.command('usage')).usage.inFlight === 0) await new Promise(resolve => setTimeout(resolve, 5));
  const second = await guard.respond(lessonBody('Check it.', { model: 'model-b', max_output_tokens: 50 }));
  assert.deepEqual([(await first).status, second.status], [200, 200]);
  assert.deepEqual((await guard.command('usage')).requests.map(item => [item.stage, item.unit]), [['answer', 'final'], ['check', 'final']]);
});

test('the deadline ends the run while a call is in flight, and its reservation stays', { timeout: 20_000 }, async t => {
  // The time passes only here. On a slow disk, five commits before the call could otherwise use up the whole deadline.
  let time = Date.now(); let asked; const reached = new Promise(resolve => { asked = resolve; });
  const definition = lessonDefinition({ limits: { ...lessonDefinition().limits, durationMs: 400 } });
  const guard = await paid(t, { definition, now: () => time, ...provider((_call, signal) => new Promise((_resolve, reject) => { signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true }); asked(); })) });
  t.mock.timers.enable({ apis: ['setTimeout'] });
  await guard.admit(); const response = guard.respond(lessonBody('Explain sums.')); await Promise.race([reached, response]);
  time += 400; t.mock.timers.tick(400); t.mock.timers.reset();
  assert.equal((await response).status, 502);
  const state = await guard.command('usage');
  assert.deepEqual([state.open, state.closeReason, state.usage.uncertain, state.usage.inFlight], [false, 'DEADLINE', 1, 0]);
  assert.ok(state.usage.committedMicroUsd > 0);
});

test('the deadline ends an idle run by itself, so that its role can stop', async t => {
  const reasons = [];
  const guard = await startGuard(t, { definition: lessonDefinition({ limits: { ...lessonDefinition().limits, durationMs: 150 } }), onClose: reason => reasons.push(reason) });
  await guard.admit();
  for (const end = Date.now() + 5_000; reasons.length === 0 && Date.now() < end;) await new Promise(resolve => setTimeout(resolve, 20));
  assert.deepEqual(reasons, ['DEADLINE'], 'no request was needed');
  assert.equal((await guard.command('usage')).closeReason, 'DEADLINE');
});

test('a client that hangs up cancels its call and still pays the reservation', async t => {
  let aborted = false;
  const remote = provider((_call, signal) => new Promise((_resolve, reject) => { signal.addEventListener('abort', () => { aborted = true; reject(new Error('aborted')); }, { once: true }); }));
  const guard = await paid(t, remote); await guard.admit();
  const caller = new AbortController();
  const pending = guard.respond(lessonBody('Explain sums.'), { signal: caller.signal }).catch(() => null);
  while (remote.generations().length === 0) await new Promise(resolve => setTimeout(resolve, 5));
  caller.abort(); await pending;
  while (!aborted) await new Promise(resolve => setTimeout(resolve, 5));
  const state = await guard.command('usage');
  assert.deepEqual([state.open, state.usage.uncertain, state.usage.committedMicroUsd > 0], [true, 1, true]);
});

test('a run that is closed ends the call that is still in flight', async t => {
  let asked; const reached = new Promise(resolve => { asked = resolve; });
  const guard = await paid(t, provider((_call, signal) => new Promise((_resolve, reject) => { signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true }); asked(signal); }))); await guard.admit();
  const response = guard.respond(lessonBody('Explain sums.')); const signal = await reached; const state = await guard.command('close');
  assert.deepEqual([signal.aborted, state.closeReason, state.usage.uncertain, (await response).status], [true, 'CONTROLLER_CLOSED', 1, 502]);
});

test('an authorization is refused if anything in it is not what this guard runs', async t => {
  const guard = await startGuard(t, { definitions: [lessonDefinition(), scoreDefinition()] });
  const value = guard.authorization(); const other = guard.registry.get('synthetic-score');
  const cases = [
    [{ limits: { ...value.limits, maxSpendMicroUsd: value.limits.maxSpendMicroUsd + 1 } }, 'LIVE_VALIDATION_HOSTED_PROFILE_MISMATCH'],
    [{ limits: { ...other.limits } }, 'LIVE_VALIDATION_HOSTED_PROFILE_MISMATCH'],
    [{ profile: { ...value.profile, sha256: guard.registry.digest('synthetic-score') } }, 'LIVE_VALIDATION_HOSTED_PROFILE_MISMATCH'],
    [{ profile: { id: 'gaming-guide', version: 1, sha256: value.profile.sha256 } }, 'LIVE_VALIDATION_HOSTED_PROFILE_UNREGISTERED'],
    [{ controllerSha: 'f'.repeat(40) }, 'LIVE_VALIDATION_DEPLOYMENT_MISMATCH'],
    [{ roles: { ...value.roles, guard: { ...value.roles.guard, bootId: randomUUID() } } }, 'LIVE_VALIDATION_DEPLOYMENT_MISMATCH'],
    [{ roles: { ...value.roles, guard: { ...value.roles.guard, deploymentId: randomUUID() } } }, 'LIVE_VALIDATION_DEPLOYMENT_MISMATCH'],
    [{ issuedAtMs: value.issuedAtMs - 300_001, expiresAtMs: value.expiresAtMs - 300_001 }, 'LIVE_VALIDATION_RUN_EXPIRED'],
    [{ expiresAtMs: value.expiresAtMs + 1 }, 'LIVE_VALIDATION_RUN_EXPIRED'],
    [{ issuedAtMs: value.issuedAtMs + 200_000, expiresAtMs: value.expiresAtMs + 200_000 }, 'LIVE_VALIDATION_RUN_EXPIRED'],
    [{ mode: 'paid' }, 'LIVE_VALIDATION_HOSTED_AUTHORIZATION_INVALID'],
    [{ rehearsal: 'free' }, 'LIVE_VALIDATION_HOSTED_AUTHORIZATION_INVALID'],
    [{ repository: 'someone/Arcanos' }, 'LIVE_VALIDATION_HOSTED_AUTHORIZATION_INVALID'],
    [{ credentials: { ...value.credentials, providerSha256: value.credentials.clientSha256 } }, 'LIVE_VALIDATION_HOSTED_AUTHORIZATION_INVALID'],
    [{ note: 'extra' }, 'LIVE_VALIDATION_HOSTED_AUTHORIZATION_INVALID']
  ];
  for (const [change, code] of cases) await assert.rejects(guard.admit({ ...value, ...change }), refused(code), JSON.stringify(change));
  const stranger = readHostedPrivateKey(createHostedControllerKey().privateKey);
  await assert.rejects(guard.admit(value, stranger), refused('LIVE_VALIDATION_HOSTED_SIGNATURE_INVALID'));
  // The score profile is registered, but it was never reviewed for a paid run.
  const score = await startGuard(t, { definition: scoreDefinition(), mode: 'paid', apiKey: PROVIDER_KEY, allowanceMicroUsd: 1_000_000 });
  await assert.rejects(score.admit(), refused('LIVE_VALIDATION_HOSTED_MODE_UNSUPPORTED'));
  assert.equal((await guard.admit(value)).reply.admitted, true, 'none of the refusals consumed the plan');
});

test('an authorization works once: not again here, not in a later process and not with another run', async t => {
  const guard = await startGuard(t); const { value } = await guard.admit();
  await assert.rejects(guard.admit(value), refused('LIVE_VALIDATION_RUN_REPLAY_FORBIDDEN'));
  await assert.rejects(guard.admit(guard.authorization()), refused('LIVE_VALIDATION_RUN_REPLAY_FORBIDDEN'), 'one process admits one run');
  await guard.stop();
  const next = await startGuard(t, { file: guard.file });
  assert.equal((await (await fetch(next.origin + '/identity')).json()).interruptedRuns, 1);
  await assert.rejects(next.admit(next.authorization({ planSha256: value.planSha256 })), refused('LIVE_VALIDATION_RUN_REPLAY_FORBIDDEN'));
  assert.equal((await next.admit()).reply.admitted, true);
});

test('a run has no access to the allowance or the data of another run', async t => {
  const first = await startGuard(t); const { value: old } = await first.admit();
  await (await first.respond(lessonBody('Explain sums.'))).arrayBuffer(); await first.command('close'); await first.stop();
  const next = await startGuard(t, { file: first.file }); await next.admit();
  // The credential of the earlier run opens nothing, and trying it ends the current run.
  assert.equal(await next.codeOf(await next.respond(lessonBody('Explain sums.'), { token: first.secrets.provider })), 'LIVE_VALIDATION_HOSTED_CALLER_UNKNOWN');
  const state = await next.command('usage');
  assert.deepEqual([state.usage.requests, state.usage.committedMicroUsd, state.submissions], [0, 0, 1]);
  const earlier = await next.command('usage', old.runId);
  assert.deepEqual([earlier.usage.requests, earlier.closeReason, earlier.runId], [1, 'CONTROLLER_CLOSED', old.runId]);
});

test('paid runs need an allowance that the operator set, and use it up in full', async t => {
  const none = await paid(t, { allowanceMicroUsd: 0 });
  await assert.rejects(none.admit(), refused('LIVE_VALIDATION_HOSTED_ALLOWANCE_EXCEEDED'));
  const remote = provider(); const first = await paid(t, { ...remote, allowanceMicroUsd: 11_999 }); await first.admit(); await first.command('close'); await first.stop();
  const second = await paid(t, { ...remote, allowanceMicroUsd: 11_999, file: first.file });
  await assert.rejects(second.admit(), refused('LIVE_VALIDATION_HOSTED_ALLOWANCE_EXCEEDED'), 'the first run counts 6,000 although it spent nothing');
  assert.deepEqual((await (await fetch(second.origin + '/identity')).json()).paidCommitments, { runs: 1, committedMicroUsd: 6_000 });
});

test('commands need a fresh signature for the same action', async t => {
  const guard = await startGuard(t); const { value } = await guard.admit();
  const stranger = readHostedPrivateKey(createHostedControllerKey().privateKey);
  await assert.rejects(guard.command('close', value.runId, stranger), refused('LIVE_VALIDATION_HOSTED_SIGNATURE_INVALID'));
  for (const [url, method, body] of [['/close', 'POST', '{}'], ['/usage', 'POST', '{}'], ['/submissions', 'POST', '{}'], ['/admission', 'POST', '{}'], ['/usage', 'GET'], ['/', 'GET'], ['/admin', 'POST', '{}']]) {
    const response = await fetch(guard.origin + url, { method, ...(body ? { body, headers: { 'content-type': 'application/json' } } : {}) });
    assert.equal(response.status, 403, url);
  }
  assert.equal((await guard.command('usage')).open, true);
});

test('submissions are counted only for the ingress of the run', async t => {
  const guard = await startGuard(t); await guard.admit(undefined, undefined, null);
  assert.equal(await guard.codeOf(await guard.submit('sums', { token: guard.secrets.provider })), 'LIVE_VALIDATION_HOSTED_CALLER_UNKNOWN');
  for (const change of [{ runId: randomUUID() }, { bodySha256: 'x' }, { unit: 'weather' }, { unit: undefined }]) assert.equal(await guard.codeOf(await guard.submit('sums', change)), 'LIVE_VALIDATION_REQUEST_INVALID');
  assert.deepEqual(await (await guard.submit('sums', { requestId: 'same' })).json(), { ordinal: 1 });
  assert.equal(await guard.codeOf(await guard.submit('angles', { requestId: 'same' })), 'LIVE_VALIDATION_HOSTED_SUBMISSION_REPEATED');
  assert.equal(await guard.codeOf(await guard.submit('sums')), 'LIVE_VALIDATION_HOSTED_SUBMISSION_REPEATED', 'the same question in another request');
  assert.deepEqual(await (await guard.submit('angles')).json(), { ordinal: 2 });
  assert.equal(await guard.codeOf(await guard.submit('sums')), 'LIVE_VALIDATION_HOSTED_SUBMISSION_LIMIT');
  assert.deepEqual((({ submissions, unit }) => [submissions, unit])(await guard.command('usage')), [2, 'angles']);
});

test('an interrupted rehearsal holds the middle question and every later one, and never the first of several', async () => {
  for (const [count, held] of [[1, 1], [2, 2], [3, 2], [7, 4]]) {
    const ids = Array.from({ length: count }, (_item, index) => 'unit-' + (index + 1)); const base = lessonDefinition();
    const profile = defineHostedProfile(lessonDefinition({ fixture: { id: 'several', units: ids.map(id => ({ id, prompt: `Explain ${id}.` })) }, limits: { ...base.limits, maxSubmissions: count, maxRequests: 20 },
      synthetic: { delayMs: {}, replies: { answer: { byUnit: Object.fromEntries(ids.map(id => [id, 'Yes.'])) } } } }));
    const waits = await Promise.all(ids.map(unit => createHostedSyntheticReply(profile, { stage: profile.provider.stages[0], unit, body: lessonBody('x'), variant: 'interrupted', signal: AbortSignal.timeout(300) }).then(() => false, () => true)));
    assert.deepEqual(waits, ids.map((_id, index) => index + 1 >= held), `${count} questions`);
  }
});

test('a suite asks no provider at all, so its first attempt ends the run', async t => {
  const definition = HOSTED_SUITE_DEFINITIONS.find(item => item.suite === 'docs');
  for (const [label, url, method, body] of [['a generation', '/v1/responses', 'POST', lessonBody('Explain sums.')], ['the list of models', '/v1/models', 'GET'], ['one model', '/v1/models/model-a', 'GET'], ['an embedding', '/v1/embeddings', 'POST', { input: 'x' }]]) {
    const guard = await startGuard(t, { definition }); await guard.admit(undefined, undefined, null);
    assert.equal((await guard.command('usage')).open, true, label);
    const reply = await guard.respond(body, { url, method }); assert.ok(reply.status >= 400, label);
    const code = await guard.codeOf(reply); const usage = await guard.command('usage');
    assert.deepEqual([/^LIVE_VALIDATION_HOSTED_[A-Z]+_NOT_IN_PROFILE$/u.test(code), usage.open, usage.closeReason, usage.usage.requests, usage.refusals], [true, false, code, 0, { [code]: 1 }], label);
    // Nothing can be submitted either: a suite has no question, so every one is unknown.
    assert.equal(await guard.codeOf(await guard.submit('sums')), 'LIVE_VALIDATION_REQUEST_INVALID');
  }
});
