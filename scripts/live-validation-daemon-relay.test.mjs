import assert from 'node:assert/strict';
import { request } from 'node:http';
import test from 'node:test';
import { startLiveValidationDaemonRelay } from './live-validation-daemon-relay.mjs';
import { LIVE_VALIDATION_DAEMON_RESILIENCE_CASE } from './live-validation-core-policy.mjs';

const CHAT = '/gpt/arcanos-daemon';
const FIRST = 'What detail should I remember?';
const SECOND = 'Which detail did you just give me?';
const FIRST_ANSWER = 'Remember that the fixture is called Blue Orchard.';
const SECOND_ANSWER = 'The fixture is called Blue Orchard.';
const INSTANCE = 'daea0000-0000-4000-8000-000000000001';
const OTHER_INSTANCE = 'daea0000-0000-4000-8000-000000000002';
const ROUND_TRIP_TIMEOUT = 5_000;

function profiles() {
  return [{ id: 'daemon-direct', input: { prompt: FIRST }, expected: { modes: ['direct'] } },
    { id: 'daemon-async', input: { prompt: SECOND }, expected: { modes: ['async'] } }];
}

function chat(prompt, prior = []) {
  return { prompt, stream: false, temperature: 0.7, sessionId: INSTANCE,
    metadata: { source: 'daemon', client: 'arcanos-cli', instanceId: INSTANCE },
    messages: [{ role: 'system', content: 'Fixture instruction' }, ...prior, { role: 'user', content: prompt }] };
}

function history(answer = FIRST_ANSWER) {
  return [{ role: 'user', content: FIRST }, { role: 'assistant', content: answer }];
}

function call(relay, path, { method = 'GET', headers = [], body } = {}) {
  const target = new URL(path, relay.input.origin);
  const length = body === undefined ? [] : ['Content-Length', String(Buffer.byteLength(JSON.stringify(body))),
    'Content-Type', 'application/json'];
  return new Promise((resolve, reject) => {
    const req = request(target, { method, headers: ['Host', target.host, ...headers, ...length] }, response => {
      const chunks = [];
      response.on('data', chunk => chunks.push(chunk));
      response.once('error', reject);
      response.once('end', () => {
        try { resolve({ status: response.statusCode, body: JSON.parse(Buffer.concat(chunks).toString('utf8')) }); }
        catch (error) { reject(error); }
      });
    });
    req.setTimeout(ROUND_TRIP_TIMEOUT, () => req.destroy(new Error('Relay test HTTP request timed out')));
    req.once('error', reject);
    req.end(body === undefined ? undefined : JSON.stringify(body));
  });
}

const writing = relay => ['Authorization', 'Bearer ' + relay.input.writingToken];
const control = relay => ['Authorization', 'Bearer ' + relay.input.controlPlaneToken];
const daemon = relay => ['x-arcanos-daemon-token', relay.input.daemonToken];
const read = (relay, accepted) => [...writing(relay), 'x-arcanos-job-read-token', accepted.jobReadToken];
const send = (relay, body, headers = writing(relay)) => call(relay, CHAT, { method: 'POST', headers, body });

function waitForDispatch(started, response) {
  return Promise.race([started, response.then(({ status }) => {
    assert.fail(`Relay request completed with HTTP ${status} before dispatch started`);
  })]);
}

test('real loopback HTTP completes one direct and one same-job asynchronous conversation', async t => {
  const secondAnswer = Promise.withResolvers();
  const source = profiles();
  const received = [];
  const relay = await startLiveValidationDaemonRelay({ profiles: source, executeCase: entry => {
    received.push(entry);
    return received.length === 1 ? FIRST_ANSWER : secondAnswer.promise;
  } });
  t.after(relay.close);
  source[0].input.prompt = 'Mutated after relay creation';
  assert.match(relay.input.origin, /^http:\/\/127\.0\.0\.1:\d+$/u);
  assert.deepEqual(relay.input.prompts, [FIRST, SECOND]);
  assert.equal(new Set([relay.input.writingToken, relay.input.daemonToken, relay.input.controlPlaneToken]).size, 3);
  const jwtClaims = JSON.parse(Buffer.from(relay.input.writingToken.split('.')[1], 'base64url'));
  assert.ok(jwtClaims.exp > Date.now() / 1000);

  assert.equal((await call(relay, '/api/daemon/registry', { headers: writing(relay) })).status, 401);
  assert.equal((await call(relay, '/api/daemon/registry', { headers: daemon(relay) })).body.version, 1);
  assert.equal((await call(relay, '/system-state', { headers: writing(relay) })).status, 401);
  const state = await call(relay, '/system-state?sessionId=' + INSTANCE, { headers: control(relay) });
  assert.deepEqual(state.body.backend, { connected: true, registryAvailable: true, lastHeartbeatAt: null });
  assert.deepEqual((await call(relay, '/api/daemon/commands?instance_id=' + INSTANCE, { headers: daemon(relay) })).body,
    { commands: [] });
  const heartbeat = { clientId: 'arcanos-cli', instanceId: INSTANCE, version: '1.1.2', uptime: 1, routingMode: 'http', stats: {} };
  assert.equal((await call(relay, '/api/daemon/heartbeat', { method: 'POST', headers: daemon(relay), body: heartbeat })).body.pong, true);
  assert.equal((await call(relay, '/api/daemon/commands?instance_id=' + OTHER_INSTANCE, { headers: daemon(relay) })).status, 400);

  const first = await send(relay, chat(FIRST));
  assert.equal(first.status, 200);
  assert.equal(first.body.result, FIRST_ANSWER);
  assert.equal(first.body._route.gptId, 'arcanos-daemon');
  assert.equal((await send(relay, chat(SECOND, history('wrong earlier answer')))).status, 400);
  assert.equal((await send(relay, { ...chat(SECOND, history()), sessionId: OTHER_INSTANCE })).status, 400);
  assert.equal((await send(relay, { ...chat(SECOND, history()), model: 'unapproved' })).status, 400);
  assert.equal(received.length, 1);

  const { status, body: accepted } = await send(relay, chat(SECOND, history()));
  assert.equal(status, 202);
  assert.equal(accepted.status, 'queued');
  assert.match(accepted.jobReadToken, /^v1\.[\w-]{43}$/u);
  assert.equal(accepted.poll, `/jobs/${accepted.jobId}/result`);
  assert.equal((await send(relay, chat(SECOND, history()))).status, 409);
  assert.equal((await call(relay, accepted.poll, { headers: writing(relay) })).body.status, 'not_found');
  assert.equal((await call(relay, accepted.poll, { headers: [...read(relay, accepted),
    'X-Arcanos-Job-Read-Token', accepted.jobReadToken] })).body.status, 'not_found');
  assert.equal((await call(relay, accepted.poll, { headers: [...control(relay),
    'x-arcanos-job-read-token', accepted.jobReadToken] })).body.status, 'not_found');
  assert.equal((await call(relay, '/jobs/' + OTHER_INSTANCE + '/result', { headers: read(relay, accepted) })).body.status, 'not_found');
  assert.equal((await call(relay, accepted.poll, { headers: read(relay, accepted) })).body.status, 'pending');
  secondAnswer.resolve(SECOND_ANSWER);
  for (let i = 0; i < 2; i++) {
    const done = await call(relay, accepted.poll, { headers: read(relay, accepted) });
    assert.equal(done.body.jobId, accepted.jobId);
    assert.equal(done.body.status, 'completed');
    assert.equal(done.body.result.result, SECOND_ANSWER);
    assert.ok(!JSON.stringify(done).includes(accepted.jobReadToken));
  }
  assert.deepEqual(received.map(entry => entry.id), ['daemon-direct', 'daemon-async']);
  assert.equal(received[0].input.prompt, FIRST);
  assert.ok(Object.isFrozen(received[0].expected.modes));
  assert.deepEqual(relay.snapshot(), { directRequests: 1, asyncRequests: 1, resultReads: 3,
    pendingReads: 1, completedReads: 2, failedReads: 0, registryReads: 1, systemStateReads: 1,
    heartbeatRequests: 1, commandPolls: 1, rejectedRequests: 11, continuityVerified: true });
  assert.ok(!JSON.stringify(relay.snapshot()).includes(accepted.jobId));
});

test('claims in-flight work before dispatch and retains one sanitized terminal error', async t => {
  const started = Promise.withResolvers();
  const direct = Promise.withResolvers();
  const received = [];
  const relay = await startLiveValidationDaemonRelay({ profiles: profiles(), executeCase: entry => {
    received.push(entry.id);
    if (entry.id === 'daemon-direct') {
      started.resolve();
      return direct.promise;
    }
    throw new Error('upstream secret detail must never appear');
  } });
  t.after(relay.close);
  const first = send(relay, chat(FIRST));
  await waitForDispatch(started.promise, first);
  assert.equal((await send(relay, chat(FIRST))).status, 409);
  direct.resolve(FIRST_ANSWER);
  assert.equal((await first).status, 200);
  const accepted = (await send(relay, chat(SECOND, history()))).body;
  const failed = await call(relay, accepted.poll, { headers: read(relay, accepted) });
  assert.deepEqual(failed.body.error, { code: 'JOB_FAILED' });
  assert.equal(failed.body.status, 'failed');
  assert.equal((await call(relay, accepted.poll, { headers: read(relay, accepted) })).body.status, 'failed');
  assert.deepEqual(received, ['daemon-direct', 'daemon-async']);
});

test('rejects malformed authorization, bounded payloads and unlisted routes before dispatch', async t => {
  const started = Promise.withResolvers();
  const relay = await startLiveValidationDaemonRelay({ profiles: profiles(), executeCase: () => {
    started.resolve();
    assert.fail('Denied requests must not dispatch');
  } });
  t.after(relay.close);
  const rejected = send(relay, chat(FIRST), [...writing(relay), ...writing(relay)]);
  await assert.rejects(waitForDispatch(started.promise, rejected), {
    name: 'AssertionError',
    message: 'Relay request completed with HTTP 401 before dispatch started'
  });
  assert.equal((await send(relay, { ...chat(FIRST), metadata: { value: 'x'.repeat(34_000) } })).status, 400);
  assert.equal((await call(relay, '/acceptance', { method: 'POST', headers: writing(relay), body: {} })).status, 404);
  assert.equal((await call(relay, '/api/daemon/commands/ack',
    { method: 'POST', headers: daemon(relay), body: {} })).status, 404);
  assert.equal(relay.snapshot().directRequests, 0);
});

test('keeps the first authorized recovery read pending even when the case already completed', async t => {
  const relay = await startLiveValidationDaemonRelay({ profiles: profiles(),
    executeCase: entry => entry.id === 'daemon-direct' ? FIRST_ANSWER : SECOND_ANSWER });
  t.after(relay.close);
  assert.equal((await send(relay, chat(FIRST))).status, 200);
  const accepted = (await send(relay, chat(SECOND, history()))).body;
  assert.equal((await call(relay, accepted.poll, { headers: read(relay, accepted) })).body.status, 'pending');
  assert.equal((await call(relay, accepted.poll, { headers: read(relay, accepted) })).body.status, 'completed');
});

test('a restart fixture publishes terminal rejection only to an original-job reader', async t => {
  let dispatches = 0;
  const relay = await startLiveValidationDaemonRelay({
    profiles: [{ id: LIVE_VALIDATION_DAEMON_RESILIENCE_CASE, input: { prompt: FIRST } }],
    executeCase: () => {
      dispatches++;
      throw new Error('private rejected answer diagnostic');
    }
  });
  t.after(relay.close);
  const { status, body: accepted } = await send(relay, chat(FIRST));
  assert.equal(status, 202);
  assert.equal((await send(relay, chat(FIRST))).status, 409);
  assert.equal((await call(relay, '/jobs/' + OTHER_INSTANCE + '/result', { headers: read(relay, accepted) })).body.status,
    'not_found');
  assert.equal((await call(relay, accepted.poll, { headers: writing(relay) })).body.status, 'not_found');
  assert.equal((await call(relay, accepted.poll, { headers: read(relay, accepted) })).body.status, 'pending');
  for (let index = 0; index < 2; index++) {
    const { body: failed } = await call(relay, accepted.poll, { headers: read(relay, accepted) });
    assert.equal(failed.jobId, accepted.jobId);
    assert.equal(failed.status, 'failed');
    assert.equal(failed.result, null);
    assert.deepEqual(failed.error, { code: 'JOB_FAILED' });
    assert.ok(!JSON.stringify(failed).includes(accepted.jobReadToken));
  }
  assert.equal(relay.snapshot().pendingReads, 1);
  assert.equal(relay.snapshot().failedReads, 2);
  assert.equal(relay.snapshot().completedReads, 0);
  assert.equal(relay.snapshot().duplicateGenerationAttempts, 1);
  assert.equal(dispatches, 1);
});

test('a restart job serializes the approved answer and its usage exactly', async t => {
  const prefix = '  Exposure detail with a “literal” quotation.\r\n\r\n  The lens can not collect more light.  \n';
  const remaining = 16_384 - Buffer.byteLength(prefix, 'utf8');
  const approved = prefix + 'é'.repeat(Math.floor(remaining / 2)) + ' '.repeat(remaining % 2);
  assert.equal(Buffer.byteLength(approved, 'utf8'), 16_384);
  const relay = await startLiveValidationDaemonRelay({
    profiles: [{ id: LIVE_VALIDATION_DAEMON_RESILIENCE_CASE, input: { prompt: FIRST } }],
    executeCase: () => ({ answer: approved, model: 'gpt-6.1-sol', tokens: 650, costMicroUsd: 3_575 })
  });
  t.after(relay.close);
  const { status, body: accepted } = await send(relay, chat(FIRST));
  assert.equal(status, 202);
  assert.equal((await call(relay, accepted.poll, { headers: read(relay, accepted) })).body.status, 'pending');
  const { body: completed } = await call(relay, accepted.poll, { headers: read(relay, accepted) });
  assert.equal(completed.jobId, accepted.jobId);
  assert.equal(completed.status, 'completed');
  assert.deepEqual(completed.result, { ok: true, result: approved, model: 'gpt-6.1-sol', tokens: 650, cost: 0.003575,
    _route: { gptId: 'arcanos-daemon', module: 'ARCANOS:CORE', action: 'query' }, presentation: 'public-answer-v1' });
  assert.equal(relay.snapshot().duplicateGenerationAttempts, 0);
});

test('a restart job withholds a multibyte answer one UTF-8 byte over the delivery limit', async t => {
  const answer = 'é'.repeat(8192) + 'a';
  assert.equal(Buffer.byteLength(answer, 'utf8'), 16_385);
  const relay = await startLiveValidationDaemonRelay({
    profiles: [{ id: LIVE_VALIDATION_DAEMON_RESILIENCE_CASE, input: { prompt: FIRST } }],
    executeCase: () => ({ answer, model: 'gpt-6.1-sol', tokens: 650, costMicroUsd: 3_575 })
  });
  t.after(relay.close);
  const { status, body: accepted } = await send(relay, chat(FIRST));
  assert.equal(status, 202);
  assert.equal((await call(relay, accepted.poll, { headers: read(relay, accepted) })).body.status, 'pending');
  const { body: failed } = await call(relay, accepted.poll, { headers: read(relay, accepted) });
  assert.equal(failed.status, 'failed');
  assert.equal(failed.result, null);
  assert.equal(relay.snapshot().completedReads, 0);
});

test('closing aborts and drains an active controller callback', async t => {
  const started = Promise.withResolvers();
  let settled = false;
  const relay = await startLiveValidationDaemonRelay({ profiles: profiles(),
    executeCase: (_entry, signal) => new Promise(resolve => {
      signal.addEventListener('abort', () => {
        setImmediate(() => { settled = true; resolve(FIRST_ANSWER); });
      }, { once: true });
      started.resolve();
    }),
  });
  t.after(relay.close);
  const first = send(relay, chat(FIRST));
  await waitForDispatch(started.promise, first);
  await relay.close();
  assert.equal(settled, true);
  assert.equal(await first.catch(() => undefined), undefined);
});
