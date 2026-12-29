import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { request as httpRequest } from 'node:http';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { validationHash } from './live-validation-bootstrap.mjs';
import { createHostedAuthorization } from './live-validation-hosted-authorization.mjs';
import { openHostedLedger } from './live-validation-hosted-ledger.mjs';
import { runHostedValidation } from './live-validation-hosted-run.mjs';
import { ask, CANDIDATE_SHA, createSyntheticDriver, evaluateSynthetic, judged, lessonDefinition, PROVIDER_KEY, scoreDefinition, scratch, startRoles, TREE_SHA } from './live-validation-hosted-testkit.mjs';
import { callHosted, hostedSecret, sealHostedCommand, sealHostedMessage, sha256 } from './live-validation-hosted-wire.mjs';

test('the optional remote client requires an admitted signed command, the bound token and one invocation', async t => {
  const definition = lessonDefinition({ rehearsalDriver: 'railway-python' });
  let starts = 0; let stops = 0; let received;
  const roles = await startRoles(t, { definitions: [definition], createClient: () => ({
    run: async ({ token, rehearsal }) => { starts += 1; received = token; return { completed: false, rehearsal }; },
    stop: () => { stops += 1; }
  }) });
  const topology = { ...roles.topology, note: ({ runId }) => { topology.runId = runId; } };
  let checked = false;
  const driver = { remote: true, readPrivate: () => null, async run({ token, origin, runRemote }) {
    const call = (key, id, credential) => callHosted(origin, '/validation/client', {
      body: sealHostedCommand(key, 'client', { runId: id, detail: { token: credential } })
    });
    await assert.rejects(call(roles.privateKey, randomUUID(), token), { code: 'LIVE_VALIDATION_HOSTED_RUN_UNKNOWN' });
    await assert.rejects(call(roles.privateKey, topology.runId, hostedSecret()), { code: 'LIVE_VALIDATION_HOSTED_CLIENT_FORBIDDEN' });
    await assert.rejects(callHosted(origin, '/validation/client', { body: {} }), { code: 'LIVE_VALIDATION_HOSTED_SIGNATURE_INVALID' });
    const result = await runRemote();
    assert.deepEqual(result, { completed: false, rehearsal: 'normal' });
    assert.equal(received, token);
    await assert.rejects(runRemote(), { code: 'LIVE_VALIDATION_RUN_REPLAY_FORBIDDEN' });
    checked = true;
    return result;
  } };
  const receipt = await run(t, roles, { topology, driver });
  assert.deepEqual([checked, starts, stops, receipt.status, receipt.nativeWindowsAcceptance, receipt.cleanup.status],
    [true, 1, 1, 'BLOCKED', 'NOT_EXECUTED', 'PASS']);
  assert.equal(JSON.stringify(receipt).includes(received), false);
  await assert.rejects(run(t, roles, { driver, mode: 'paid', rehearsal: null }), { code: 'LIVE_VALIDATION_HOSTED_MODE_UNSUPPORTED' });
});

const pr = { prNumber: 11, baseSha: 'b'.repeat(40), commitSha: CANDIDATE_SHA, treeSha: TREE_SHA };
/** Merged main, looked up once. No pull request is involved. */
const pinned = { source: 'main', containedIn: 'main', prNumber: null, baseSha: null, commitSha: CANDIDATE_SHA, treeSha: TREE_SHA };
function run(t, roles, change = {}) {
  const { profileId = 'synthetic-lesson', topology = roles.topology, ...rest } = change;
  return runHostedValidation({ topology, registry: roles.registry, profile: roles.registry.get(profileId), privateKey: roles.privateKey, pr, planSha256: sha256(randomUUID()),
    targetSha256: sha256('target'), attempt: 1, mode: 'rehearsal', rehearsal: 'normal', directory: scratch(t), driver: createSyntheticDriver(), evaluate: evaluateSynthetic, connectionAttempts: 3, ...rest });
}
const remoteDriver = { remote: true, readPrivate: () => null, run: ({ runRemote }) => runRemote() };
/**
 * Roles whose launcher starts a client next to the candidate. It asks the entrance with the credential of the run, like
 * every client, and `seen` counts how often it was started and stopped.
 */
async function startRemoteRoles(t, { change = {}, behave, ...options } = {}) {
  const seen = { starts: 0, stops: 0, modes: [] }; let origin;
  const definition = lessonDefinition({ rehearsalDriver: 'railway-python', remoteModes: ['rehearsal', 'paid'], ...change });
  const roles = await startRoles(t, { definitions: [definition], profileId: definition.id, ...options, createClient: () => ({ stop() { seen.stops += 1; }, async run({ profile, token, mode, signal }) {
    seen.starts += 1; seen.modes.push(mode); await behave?.(signal); const units = [];
    for (const unit of profile.fixture.units) { const reply = await ask(origin, token, { prompt: unit.prompt }); units.push({ id: unit.id, status: reply.status, value: await reply.json() }); }
    return { id: 'railway-python', completed: true, units };
  } }) });
  origin = roles.origins.ingress;
  return { ...roles, seen, definition, railway: { ...roles.topology, kind: 'railway' } };
}
const remoteRun = (t, roles, change = {}) => run(t, roles, { profileId: roles.definition.id, topology: roles.railway, driver: remoteDriver, pr: pinned, assertCurrentHead: async () => 'NO_PR', ...change });
/** A provider that answers every reviewed request, and remembers what it was asked. */
function fakeProvider(answer = () => undefined) {
  const calls = [];
  return { calls, fetchImplementation: async (url, init) => { calls.push(init.method);
    return answer(init, calls.length) ?? Response.json(init.method === 'GET' ? { id: 'model-a', object: 'model' } : { id: 'r', model: 'model-a', status: 'completed', output: [{ content: [{ text: 'Real words.' }] }], usage: { input_tokens: 20, output_tokens: 5 } }); } };
}

test('a commit without a pull request runs like one, and its receipt says that none was involved', { timeout: 60_000 }, async t => {
  const roles = await startRoles(t); let checks = 0;
  const summary = await run(t, roles, { pr: pinned, assertCurrentHead: async () => { checks += 1; return 'NO_PR'; } });
  assert.deepEqual([summary.status, summary.source, summary.containedIn, summary.prNumber, summary.baseSha, summary.commitSha, summary.headAfterRun, checks], ['PASS', 'main', 'main', null, null, CANDIDATE_SHA, 'NO_PR', 2]);
  assert.equal((await run(t, await startRoles(t))).source, 'pr');
  // Half a subject is admitted by no role, whatever the controller signs.
  const half = await run(t, await startRoles(t), { pr: { ...pr, baseSha: null } });
  assert.deepEqual([half.status, half.code, half.cleanup.status, half.paidProviderRequests], ['BLOCKED', 'LIVE_VALIDATION_HOSTED_AUTHORIZATION_INVALID', 'PASS', 0]);
});

test('a lost reply neither starts the client next to the candidate again nor loses its result', { timeout: 60_000 }, async t => {
  const { fetch: original } = globalThis; const sent = {};
  const lose = (arrives, losing) => t.mock.method(globalThis, 'fetch', async (url, init) => {
    const action = /\/validation\/(client|result)$/u.exec(String(url))?.[1]; if (!action) return original(url, init);
    sent[action] = (sent[action] ?? 0) + 1;
    if (sent[action] > losing[action]) return original(url, init);
    if (arrives) await (await original(url, init)).arrayBuffer();
    throw new TypeError('fetch failed');
  });
  const roles = await startRemoteRoles(t); const answered = lose(true, { client: 1, result: 2 });
  const summary = await remoteRun(t, roles); answered.mock.restore();
  assert.deepEqual([summary.status, summary.scope, summary.clientScope, roles.seen.starts, sent.client], ['PASS', 'RAILWAY_PROVIDER_FREE_PYTHON_TRANSPORT', 'railway-python', 1, 1]);
  assert.ok(sent.result >= 3 && summary.client.units.length === 2);

  // The command itself was lost. Nothing says that it will never arrive, so it is not sent a second time either.
  for (const name of Object.keys(sent)) delete sent[name];
  const silent = await startRemoteRoles(t); const lost = lose(false, { client: 1, result: 0 });
  const blocked = await remoteRun(t, silent); lost.mock.restore();
  assert.deepEqual([blocked.status, blocked.code, silent.seen.starts, sent.client, blocked.closeReason, blocked.cleanup.status], ['BLOCKED', 'LIVE_VALIDATION_HOSTED_CLIENT_NOT_STARTED', 0, 1, 'CONTROLLER_CLOSED', 'PASS']);
});

test('a client next to the candidate that fails or is cancelled ends its run, and cleanup follows', { timeout: 60_000 }, async t => {
  const failing = await startRemoteRoles(t, { behave: async () => { throw Object.assign(new Error('private text'), { code: 'LIVE_VALIDATION_HOSTED_PYTHON_FAILED' }); } });
  const failed = await remoteRun(t, failing);
  assert.deepEqual([failed.status, failed.code, failed.closeReason, failed.runOpenAtEnd, failed.cleanup.status, failing.seen.starts], ['BLOCKED', 'LIVE_VALIDATION_HOSTED_PYTHON_FAILED', 'CONTROLLER_CLOSED', false, 'PASS', 1]);
  assert.equal(JSON.stringify(failed).includes('private text'), false);
  const controller = new AbortController(); const waiting = await startRemoteRoles(t, { behave: signal => { setTimeout(() => controller.abort(), 200); return delay(20_000, undefined, { signal }); } });
  const startedAt = Date.now(); const cancelled = await remoteRun(t, waiting, { signal: controller.signal });
  assert.deepEqual([cancelled.status, cancelled.code, cancelled.closeReason, cancelled.cleanup.status, waiting.seen.stops], ['BLOCKED', 'LIVE_VALIDATION_CANCELLED', 'CONTROLLER_CLOSED', 'PASS', 1]);
  assert.ok(Date.now() - startedAt < 15_000);
});

test('a suite needs no question and no route, and its entrance still refuses strangers and unlisted paths', { timeout: 60_000 }, async t => {
  const base = lessonDefinition();
  const definition = { ...base, id: 'suite-synthetic', modes: ['rehearsal'], suite: 'synthetic', rehearsalDriver: 'railway-suite', driver: 'railway-suite', fixture: { id: 'suite-synthetic', units: [] }, ingress: { routes: [] },
    provider: { models: [], operations: { responses: 'refuse', modelList: 'refuse', modelLookup: 'refuse', embeddings: 'refuse' }, credentialChecks: [], stages: [], requestTimeoutMs: 1_000 }, synthetic: { delayMs: {}, replies: {} },
    limits: { maxSubmissions: 0, maxRequests: 0, maxSpendMicroUsd: 0, maxTotalTokens: 0, maxInputTokensPerRequest: 0, maxOutputTokensPerRequest: 0, maxConcurrency: 1, durationMs: 60_000 } };
  let starts = 0;
  const roles = await startRoles(t, { definitions: [definition], profileId: definition.id, createClient: profile => ({ stop() {}, async run() { starts += 1; return { id: 'railway-suite', suite: profile.suite, completed: true, checks: [] }; } }) });
  const summary = await run(t, roles, { profileId: definition.id, topology: { ...roles.topology, kind: 'railway' }, driver: remoteDriver, pr: pinned, assertCurrentHead: async () => 'NO_PR', evaluate: ({ remotePython }) => judged(true, { remotePython }) });
  assert.deepEqual([summary.status, summary.scope, summary.clientScope, summary.nativeWindowsAcceptance, summary.remotePython, starts], ['PASS', 'RAILWAY_PROVIDER_FREE_SUITE', 'railway-suite', undefined, false, 1]);
  assert.deepEqual(summary.boundaries, { beforeAdmission: 401, unknownCredential: 401, unlistedRoute: 404, replayedAuthorization: 'LIVE_VALIDATION_RUN_REPLAY_FORBIDDEN' });
  assert.deepEqual([summary.finalUsage.requests, summary.finalUsage.committedMicroUsd, summary.usage.submissions, summary.paidProviderRequests, summary.closeReason], [0, 0, 0, 0, 'CONTROLLER_CLOSED']);
  await assert.rejects(run(t, roles, { profileId: definition.id, driver: remoteDriver, mode: 'paid', rehearsal: null }), { code: 'LIVE_VALIDATION_HOSTED_MODE_UNSUPPORTED' });
});

test('a paid run with the client next to the candidate needs its rehearsals in the ledger, its allowance and an unused digest', { timeout: 90_000 }, async t => {
  const ledgerFile = path.join(scratch(t), 'ledger.sqlite'); const rehearsal = await remoteRun(t, await startRemoteRoles(t, { ledgerFile }));
  assert.deepEqual([rehearsal.status, rehearsal.paidProviderRequests], ['PASS', 0]);
  const planSha256 = sha256('the approved plan');
  const attempt = async (change = {}, { allowanceMicroUsd = 12_000, answer } = {}) => { const provider = fakeProvider(answer);
    const roles = await startRemoteRoles(t, { ledgerFile, apiKey: PROVIDER_KEY, allowanceMicroUsd, fetchImplementation: provider.fetchImplementation });
    return { roles, provider, summary: await remoteRun(t, roles, { mode: 'paid', rehearsal: null, planSha256, priorRuns: [rehearsal.runId], ...change }) }; };
  const poor = await attempt({}, { allowanceMicroUsd: 5_999 });
  assert.deepEqual([poor.summary.status, poor.summary.code, poor.summary.paidProviderRequests, poor.provider.calls, poor.roles.seen.starts], ['BLOCKED', 'LIVE_VALIDATION_HOSTED_ALLOWANCE_EXCEEDED', 0, [], 0]);
  const unknown = await attempt({ priorRuns: [rehearsal.runId, randomUUID()] });
  assert.deepEqual([unknown.summary.code, unknown.summary.runId, unknown.provider.calls], ['LIVE_VALIDATION_HOSTED_LEDGER_NOT_PERSISTENT', undefined, []]);

  // Whoever controls the run would have to cut this conversation. It is not admitted, so the approval stays usable.
  const late = await attempt({ endsAtMs: Date.now() + lessonDefinition().limits.durationMs - 1_000 });
  assert.deepEqual([late.summary.status, late.summary.code, late.summary.runId, late.summary.paidProviderRequests, late.provider.calls, late.roles.seen.starts], ['BLOCKED', 'LIVE_VALIDATION_CONTROLLER_EXPIRED', undefined, 0, [], 0]);

  const { summary, provider, roles } = await attempt({ endsAtMs: Date.now() + 2 * lessonDefinition().limits.durationMs });
  assert.deepEqual([summary.status, summary.scope, summary.clientScope, summary.paidProviderRequests, summary.closeReason, roles.seen.starts, roles.seen.modes], ['PASS', 'RAILWAY_LIVE_OPENAI', 'railway-python', 3, 'CONTROLLER_CLOSED', 1, ['paid']]);
  assert.deepEqual([provider.calls, summary.client.units.map(unit => unit.value.answer)], [['GET', 'POST', 'POST'], ['Real words.', 'Real words.']]);
  assert.equal(JSON.stringify(summary).includes(PROVIDER_KEY), false);

  // The digest is used up for good, also with room in the allowance, and a paid run is no rehearsal.
  const again = await attempt();
  assert.deepEqual([again.summary.status, again.summary.code, again.summary.paidProviderRequests, again.provider.calls, again.roles.seen.starts], ['BLOCKED', 'LIVE_VALIDATION_RUN_REPLAY_FORBIDDEN', 0, [], 0]);
  const swapped = await attempt({ planSha256: sha256('another plan'), priorRuns: [summary.runId] });
  assert.deepEqual([swapped.summary.code, swapped.provider.calls], ['LIVE_VALIDATION_HOSTED_LEDGER_NOT_PERSISTENT', []]);

  // The admission itself was lost on its way. It could still arrive, so nobody may claim that nothing was spent.
  const { fetch: original } = globalThis; const lost = t.mock.method(globalThis, 'fetch', (url, init) => String(url).endsWith('/validation/admission') ? Promise.reject(new TypeError('fetch failed')) : original(url, init));
  const silent = await attempt({ planSha256: sha256('a third plan') }); lost.mock.restore();
  assert.deepEqual([silent.summary.status, silent.summary.code, silent.summary.paidProviderRequests, silent.summary.usageReadback, silent.provider.calls], ['BLOCKED', 'LIVE_VALIDATION_HOSTED_ROLE_UNREACHABLE', null, 'unavailable', []]);
});

test('a paid run next to the candidate ends at its limit, before the request that would exceed it leaves', { timeout: 60_000 }, async t => {
  const provider = fakeProvider(); const roles = await startRemoteRoles(t, { change: { limits: { ...lessonDefinition().limits, maxRequests: 2 } }, apiKey: PROVIDER_KEY, allowanceMicroUsd: 6_000, fetchImplementation: provider.fetchImplementation });
  const summary = await remoteRun(t, roles, { mode: 'paid', rehearsal: null });
  assert.deepEqual([summary.status, summary.closeReason, summary.stoppedBy, summary.paidProviderRequests, provider.calls, summary.client.units.map(unit => unit.status)], ['FAILED', 'LIVE_VALIDATION_HOSTED_REQUEST_LIMIT', 'LIVE_VALIDATION_HOSTED_REQUEST_LIMIT', 2, ['GET', 'POST'], [200, 403]]);
});

test('the controller notices when the guard ends a paid run while the client next to the candidate still works', { timeout: 60_000 }, async t => {
  const provider = fakeProvider((init, count) => count > 1 ? new Response('{}', { status: 401 }) : undefined);
  const roles = await startRemoteRoles(t, { apiKey: PROVIDER_KEY, allowanceMicroUsd: 6_000, fetchImplementation: provider.fetchImplementation });
  const summary = await remoteRun(t, roles, { mode: 'paid', rehearsal: null });
  assert.deepEqual([summary.status, summary.closeReason, summary.stoppedBy, summary.usage.open, summary.boundaries.furtherSubmission], ['FAILED', 'LIVE_VALIDATION_PROVIDER_HTTP_401', 'LIVE_VALIDATION_PROVIDER_HTTP_401', false, 503]);
  // One free lookup and the one request that the provider refused. Its reservation stays, and nothing follows it.
  assert.deepEqual([provider.calls, summary.paidProviderRequests, summary.finalUsage.uncertain, summary.cleanup.status], [['GET', 'POST'], 2, 1, 'PASS']);
});

test('a pull request that moved on blocks an unattended rehearsal, and is only noted after a paid run', { timeout: 60_000 }, async t => {
  const moving = () => { let checks = 0; return async () => { if ((checks += 1) === 2) throw Object.assign(new Error('later'), { code: 'LIVE_VALIDATION_PR_HEAD_GATE_FAILED' }); }; };
  const rehearsal = await remoteRun(t, await startRemoteRoles(t), { pr, assertCurrentHead: moving() });
  assert.deepEqual([rehearsal.status, rehearsal.code, rehearsal.headAfterRun], ['BLOCKED', 'LIVE_VALIDATION_PR_HEAD_GATE_FAILED', 'LIVE_VALIDATION_PR_HEAD_GATE_FAILED']);
  const provider = fakeProvider(); const roles = await startRemoteRoles(t, { apiKey: PROVIDER_KEY, allowanceMicroUsd: 6_000, fetchImplementation: provider.fetchImplementation });
  const paid = await remoteRun(t, roles, { pr, mode: 'paid', rehearsal: null, assertCurrentHead: moving() });
  assert.deepEqual([paid.status, paid.headAfterRun, paid.commitSha], ['PASS', 'LIVE_VALIDATION_PR_HEAD_GATE_FAILED', CANDIDATE_SHA]);
});

/** What the ledger holds after every role has stopped. */
function ledgerOf(t, roles, runId) {
  const ledger = openHostedLedger({ file: roles.ledgerFile, bootId: randomUUID() });
  try { return { ...ledger.snapshot(runId), interrupted: ledger.interrupted }; } finally { ledger.dispose(); }
}

test('two unrelated profiles pass on the same infrastructure, each with its own limits', { timeout: 60_000 }, async t => {
  for (const [profileId, questions, limits] of [['synthetic-lesson', 2, lessonDefinition().limits], ['synthetic-score', 1, scoreDefinition().limits]]) {
    const roles = await startRoles(t, { profileId });
    const summary = await run(t, roles, { profileId });
    assert.deepEqual([summary.status, summary.code, summary.scope], ['PASS', 'LIVE_VALIDATION_HOSTED_CRITERIA_MET', 'LOCAL_HOSTED_TOPOLOGY_PROVIDER_FREE'], profileId);
    assert.deepEqual([summary.usage.submissions, summary.usage.usage.requests, summary.usage.limits.maxSpendMicroUsd], [questions, questions, limits.maxSpendMicroUsd]);
    assert.deepEqual(summary.boundaries, { beforeAdmission: 401, unknownCredential: 401, unlistedRoute: 404, furtherSubmission: 429, replayedAuthorization: 'LIVE_VALIDATION_RUN_REPLAY_FORBIDDEN' });
    assert.deepEqual([summary.closeReason, summary.runOpenAtEnd, summary.paidProviderRequests, summary.productionChanged, summary.cleanup.status], ['CONTROLLER_CLOSED', false, 0, false, 'PASS']);
    assert.deepEqual([summary.candidate.deniedEgress, summary.candidate.exited], [0, null]);
    assert.deepEqual(summary.ingress.submissions.map(item => [item.httpStatus, item.module, item.action]), Array(questions).fill([200, 'SYNTHETIC:LESSON', 'teach']));
  }
});

test('the backend gets reviewed settings and temporary values only, and never the client credential', { timeout: 60_000 }, async t => {
  const names = { RAILWAY_TOKEN: 'railway-secret', OPENAI_API_KEY: PROVIDER_KEY, GITHUB_TOKEN: 'github-secret' };
  Object.assign(process.env, names);
  try {
    const roles = await startRoles(t); let token;
    const summary = await run(t, roles, { driver: createSyntheticDriver(async context => { token = context.token; }) });
    const { value } = summary.client.units[0];
    assert.equal(value.answer, 'Add them.');
    assert.match(value.caller, /^Bearer [a-f0-9]{64}$/u);
    assert.notEqual(value.caller, 'Bearer ' + token);
    assert.equal(value.secret, true, 'the declared secret was generated');
    const allowed = new Set(['PATH', 'SystemRoot', 'WINDIR', 'PATHEXT', 'COMSPEC', 'SYSTEMDRIVE', 'LANG', 'TZ', 'HOME', 'USERPROFILE', 'TMPDIR', 'TEMP', 'TMP', 'NODE_ENV', 'SYNTHETIC_SESSION_SECRET',
      'HOST', 'PORT', 'OPENAI_BASE_URL', 'OPENAI_API_KEY', 'ARC_LOG_PATH', 'ARC_MEMORY_PATH', 'ARCANOS_VALIDATION_EGRESS_ALLOW', 'ARCANOS_VALIDATION_EGRESS_LOG'].map(name => name.toUpperCase()));
    // Windows adds a few names of its own to every process.
    const system = /^(?:HOMEDRIVE|HOMEPATH|LOGONSERVER|SYSTEMROOT|USERDOMAIN|USERNAME)$/u;
    assert.deepEqual(value.names.filter(name => !allowed.has(name.toUpperCase()) && !system.test(name.toUpperCase())), []);
    const log = readFileSync(path.join(roles.state, 'backend.log'), 'utf8');
    for (const secret of [...Object.values(names), token]) assert.equal(JSON.stringify(summary).includes(secret) || log.includes(secret), false);
  } finally { for (const name of Object.keys(names)) delete process.env[name]; }
});

test('the entrance admits only listed routes, whole requests and new submissions', { timeout: 60_000 }, async t => {
  const roles = await startRoles(t); let seen;
  const summary = await run(t, roles, { driver: { id: 'http', readPrivate: () => null, async run({ origin, token }) {
    const code = async response => [response.status, (await response.json()).error?.code ?? null];
    const body = { prompt: 'Explain sums.' };
    seen = {
      anonymous: await code(await ask(origin, null, body)),
      stranger: await code(await ask(origin, 'x'.repeat(43), body)),
      method: await code(await ask(origin, token, undefined, { method: 'DELETE' })),
      query: await code(await ask(origin, token, body, { path: '/lesson?debug=1' })),
      escape: await code(await ask(origin, token, undefined, { method: 'GET', path: '/notes/../crash' })),
      backend: await code(await ask(origin, token, undefined, { method: 'GET', path: '/ready' })),
      identifier: await code(await ask(origin, token, undefined, { method: 'GET', path: '/notes/1' })),
      control: await code(await ask(origin, token, {}, { path: '/validation/usage' })),
      large: await code(await ask(origin, token, { prompt: 'x'.repeat(3_000) })),
      changed: await code(await ask(origin, token, { prompt: 'Explain sums!' })), wrapped: await code(await ask(origin, token, { prompt: ['Explain sums.'] })), text: await code(await ask(origin, token, 'Explain sums.')),
      unnamed: await code(await ask(origin, token, body, { requestId: null })),
      form: await code(await ask(origin, token, 'prompt=1', { headers: { 'content-type': 'application/x-www-form-urlencoded' } })),
      encoded: await code(await ask(origin, token, body, { headers: { 'content-encoding': 'gzip' } }))
    };
    const requestId = randomUUID();
    const first = await ask(origin, token, body, { requestId });
    seen.first = [first.status, first.headers.get('x-backend')]; await first.arrayBuffer();
    seen.sameRequest = await code(await ask(origin, token, { prompt: 'Explain angles.' }, { requestId }));
    seen.sameBody = await code(await ask(origin, token, body));
    const note = randomUUID();
    seen.note = (await (await ask(origin, token, undefined, { method: 'GET', path: '/notes/' + note })).json()).url === '/notes/' + note;
    return { completed: true, units: [] };
  } }, evaluate: () => judged() });
  const denied = [404, 'LIVE_VALIDATION_ROUTE_DENIED']; const invalid = [400, 'LIVE_VALIDATION_REQUEST_INVALID']; const unknown = [400, 'LIVE_VALIDATION_HOSTED_UNIT_UNKNOWN'];
  assert.deepEqual(seen, { anonymous: [401, 'LIVE_VALIDATION_IDENTITY_UNAUTHORIZED'], stranger: [401, 'LIVE_VALIDATION_IDENTITY_UNAUTHORIZED'], method: denied, query: denied, escape: denied,
    backend: denied, identifier: denied, control: [403, 'LIVE_VALIDATION_HOSTED_SIGNATURE_INVALID'], large: [413, 'LIVE_VALIDATION_REQUEST_LIMIT'], changed: unknown, wrapped: unknown, text: unknown, unnamed: invalid, form: invalid, encoded: invalid,
    first: [200, 'synthetic'], sameRequest: [409, 'LIVE_VALIDATION_HOSTED_SUBMISSION_REPEATED'], sameBody: [409, 'LIVE_VALIDATION_HOSTED_SUBMISSION_REPEATED'], note: true });
  assert.equal(summary.usage.submissions, 1, 'a refused request uses no submission');
  assert.equal(summary.usage.usage.requests, 1);
});

test('a guard that restarts during a question ends the run, and nothing continues', { timeout: 60_000 }, async t => {
  const roles = await startRoles(t);
  const summary = await run(t, roles, { rehearsal: 'interrupted' });
  assert.deepEqual([summary.status, summary.closeReason, summary.runOpenAtEnd], ['PASS', 'GUARD_RESTARTED', false]);
  // The first of the two questions was answered. The guard disappeared while the second one was open.
  assert.deepEqual([summary.interruption.guardReplaced, summary.interruption.interruptedRuns, summary.interruption.requestsBefore, summary.interruption.requestsAtRestart], [true, 1, 2, 2]);
  assert.equal(summary.interruption.credentialPresent, false);
  assert.equal(summary.candidate.exited, null);
  assert.notEqual(summary.interruption.replacementBootId, summary.identity.guard.bootId);
  assert.deepEqual(summary.client.units.map(unit => unit.status === 200), [true, false], 'the earlier answer stays, and the cut question is reported as failed');
  assert.deepEqual([summary.usage.usage.requests, summary.usage.usage.uncertain, summary.usage.submissions], [2, 1, 2]);
  assert.ok(summary.usage.usage.committedMicroUsd > summary.usage.usage.settledMicroUsd && summary.usage.usage.settledMicroUsd > 0, 'the open request keeps its reservation');
  assert.equal(summary.boundaries.furtherSubmission, 503);
  assert.ok(['LIVE_VALIDATION_RUN_REPLAY_FORBIDDEN', 'LIVE_VALIDATION_DEPLOYMENT_MISMATCH'].includes(summary.boundaries.replayedAuthorization));
});

test('a restart that takes effect later is waited for, and one that never does blocks the run after cleanup', { timeout: 60_000 }, async t => {
  const roles = await startRoles(t);
  // The platform accepts the restart, the old guard goes on for a moment, and nobody listens for another moment.
  const slow = { ...roles.topology, async restart(role) { setTimeout(async () => { await roles.stopRole(role); await delay(400); await roles.start(role); }, 300); } };
  const summary = await run(t, roles, { rehearsal: 'interrupted', topology: slow });
  assert.deepEqual([summary.status, summary.closeReason, summary.interruption.guardReplaced, summary.usage.usage.uncertain], ['PASS', 'GUARD_RESTARTED', true, 1]);

  const next = await startRoles(t); const failing = { ...next.topology, async restart() { throw Object.assign(new Error('private text'), { code: 'LIVE_VALIDATION_HOSTED_RESTART_FAILED' }); } };
  const blocked = await run(t, next, { rehearsal: 'interrupted', topology: failing });
  assert.deepEqual([blocked.status, blocked.code, blocked.closeReason, blocked.runOpenAtEnd, blocked.cleanup.status], ['BLOCKED', 'LIVE_VALIDATION_HOSTED_RESTART_FAILED', 'CONTROLLER_CLOSED', false, 'PASS']);

  // The platform accepts the restart, and nothing happens. The held call ends then, so there is nothing left to show.
  const idle = await startRoles(t); const startedAt = Date.now(); const ignored = await run(t, idle, { rehearsal: 'interrupted', topology: { ...idle.topology, async restart() { /* Accepted. */ } } });
  assert.deepEqual([ignored.status, ignored.code, ignored.closeReason], ['BLOCKED', 'LIVE_VALIDATION_HOSTED_RESTART_FAILED', 'CONTROLLER_CLOSED']); assert.ok(Date.now() - startedAt < 20_000);
});

test('a replacement guard with another controller cannot inherit the interrupted verdict', { timeout: 30_000 }, async t => {
  const roles = await startRoles(t);
  const topology = { ...roles.topology, async restart(role) {
    roles.changes.guard = { controllerSha: '9'.repeat(40) };
    await roles.topology.restart(role);
  } };
  const summary = await run(t, roles, { rehearsal: 'interrupted', topology });
  assert.deepEqual([summary.status, summary.code, summary.cleanup.status], ['BLOCKED', 'LIVE_VALIDATION_PRIVATE_IDENTITY_MISMATCH', 'PASS']);
});

test('a lost reply to a check of the controller is not held against the client', { timeout: 60_000 }, async t => {
  const { fetch: original } = globalThis; let lost = 0;
  t.mock.method(globalThis, 'fetch', async (url, init) => { const reply = await original(url, init); if (String(url).endsWith('/healthz/detail') && (lost += 1) === 1) { await reply.arrayBuffer(); throw new TypeError('fetch failed'); } return reply; });
  const summary = await run(t, await startRoles(t), {});
  assert.deepEqual([summary.boundaries.unlistedRoute, summary.refusedBeforeClient.denied, summary.ingress.denied], [404, 2, 2]);
});

test('the receipt names the exact authorization and questions, and nobody gives up on an admission too early', { timeout: 60_000 }, async t => {
  const waits = []; const original = AbortSignal.timeout; t.mock.method(AbortSignal, 'timeout', ms => { waits.push(ms); return original.call(AbortSignal, ms); });
  // Other calls can happen to wait as long, so each time has to belong to the first admission. The second one is the replay.
  const admissions = {}; const { fetch: request } = globalThis; t.mock.method(globalThis, 'fetch', (url, init) => { if (String(url).endsWith('/admission')) admissions[String(url)] ??= waits.at(-1); return request(url, init); });
  // Two lookups: with one, the controller's time for an admission would happen to be the one that it gives to every other request.
  const { provider } = lessonDefinition(); const definition = lessonDefinition({ provider: { ...provider, models: [...provider.models, { ...provider.models[0], id: 'model-b' }], credentialChecks: ['model-a', 'model-b'] } });
  const roles = await startRoles(t, { definitions: [definition] }); const summary = await run(t, roles); const profile = roles.registry.get('synthetic-lesson'); const database = new DatabaseSync(roles.ledgerFile, { readOnly: true });
  try { assert.equal(summary.authorizationSha256, database.prepare('SELECT authorization_sha256 AS value FROM runs WHERE run_id = ?').get(summary.runId).value); } finally { database.close(); }
  assert.deepEqual([summary.profile.fixtureId, summary.profile.fixtureSha256], ['two-lessons', validationHash(profile.fixture)]);
  assert.deepEqual([admissions[roles.origins.guard + '/admission'], admissions[roles.origins.ingress + '/validation/admission']], [60_000, 105_000]); // The entrance waits for the guard and its two lookups, and the controller for both.
});

test('a backend that stops is reported and never started again', { timeout: 60_000 }, async t => {
  const roles = await startRoles(t);
  const summary = await run(t, roles, { driver: createSyntheticDriver(async () => {
    await fetch(roles.origins.backend + '/crash').catch(() => null); await delay(300);
    return (await fetch(roles.origins.control + '/healthz')).status;
  }) });
  assert.equal(summary.client.inspected, 503);
  // The number differs: Node.js on Windows can report its own abort code for process.exit() inside a request.
  assert.ok(Number.isInteger(summary.candidate.exited) && summary.candidate.exited !== 0);
  assert.equal(summary.candidate.ready, false);
});

test('traffic to another destination is stopped and counted', { timeout: 60_000 }, async t => {
  const roles = await startRoles(t);
  const summary = await run(t, roles, { driver: { id: 'http', readPrivate: () => null, run: async ({ origin, token }) =>
    ({ completed: true, units: [], reply: await (await ask(origin, token, { prompt: 'Explain sums.', elsewhere: true })).json() }) }, evaluate: () => judged() });
  assert.deepEqual(summary.client.reply, { blocked: 'EGRESS_DENIED' });
  assert.equal(summary.candidate.deniedEgress, 1);
});

test('nothing is admitted if the running code, the candidate or the pull request is not the planned one', { timeout: 120_000 }, async t => {
  const cases = [
    ['another candidate commit', 'LIVE_VALIDATION_CANDIDATE_SHA_MISMATCH', { pr: { ...pr, commitSha: '1'.repeat(40) } }],
    ['another candidate tree', 'LIVE_VALIDATION_CANDIDATE_SHA_MISMATCH', { pr: { ...pr, treeSha: '1'.repeat(40) } }],
    ['another profile', 'LIVE_VALIDATION_HOSTED_PROFILE_MISMATCH', { profileId: 'synthetic-score' }],
    ['a changed pull request', 'LIVE_VALIDATION_PR_CHANGED', { assertCurrentHead: async () => { throw Object.assign(new Error('changed'), { code: 'LIVE_VALIDATION_PR_CHANGED' }); } }],
    ['another controller build', 'LIVE_VALIDATION_PRIVATE_IDENTITY_MISMATCH', {}, { ingress: { controllerSha: '1'.repeat(40) } }],
    ['another trusted source', 'LIVE_VALIDATION_PRIVATE_IDENTITY_MISMATCH', {}, { guard: { sourceSha256: '1'.repeat(64) } }],
    ['another deployment', 'LIVE_VALIDATION_DEPLOYMENT_MISMATCH', { deployments: true }],
    ['a provider key during a rehearsal', 'LIVE_VALIDATION_HOSTED_CREDENTIAL_PRESENT', {}, {}, { apiKey: PROVIDER_KEY }],
    ['a paid run without a provider key', 'LIVE_VALIDATION_PROVIDER_KEY_REQUIRED', { mode: 'paid', rehearsal: null }],
    ['a paid run with a value that is no provider key', 'LIVE_VALIDATION_PROVIDER_KEY_REQUIRED', { mode: 'paid', rehearsal: null }, {}, { apiKey: 'text' }]
  ];
  for (const [name, code, { deployments, ...change }, changes = {}, options = {}] of cases) {
    const roles = await startRoles(t, options); Object.assign(roles.changes, changes);
    let asked = false;
    const topology = deployments ? { ...roles.topology, expected: { ...roles.topology.expected, deployments: { guard: { projectId: 'p', environmentId: 'e', serviceId: 's', deploymentId: 'd' } } } } : roles.topology;
    const summary = await run(t, roles, { topology, driver: { id: 'http', readPrivate: () => null, run: async () => { asked = true; } }, ...change });
    assert.deepEqual([summary.status, summary.code, summary.runId ?? null, asked], ['BLOCKED', code, null, false], name);
    assert.equal(summary.cleanup.status, 'PASS', name);
    const ledger = openHostedLedger({ file: roles.ledgerFile, bootId: randomUUID() });
    assert.deepEqual(ledger.interrupted, [], name); ledger.dispose();
  }
});

test('the entrance and the launcher compare an authorization with what they run themselves', { timeout: 60_000 }, async t => {
  const roles = await startRoles(t); const { origin } = await roles.topology.start(); const profile = roles.registry.get('synthetic-lesson');
  const identity = await callHosted(origin, '/validation/identity', { body: sealHostedCommand(roles.privateKey, 'identity') });
  const grant = createHostedAuthorization({ runId: randomUUID(), attempt: 1, mode: 'rehearsal', rehearsal: 'normal', pr, controllerSha: identity.guard.controllerSha, planSha256: sha256('plan'), profile, profileSha256: roles.registry.digest(profile.id), targetSha256: sha256('target'),
    candidateManifestSha256: identity.candidate.manifestSha256, roles: identity, credentials: { clientSha256: sha256(hostedSecret()), ingressSha256: identity.ingress.ingressSha256, providerSha256: identity.candidate.providerSha256 } });
  const admit = (address, route, change) => callHosted(address, route, { body: sealHostedMessage(roles.privateKey, { ...grant, ...change }) }).then(() => 'admitted', error => error.code);
  const mismatch = 'LIVE_VALIDATION_DEPLOYMENT_MISMATCH'; const other = randomUUID();
  const role = (name, change) => ({ roles: { ...grant.roles, [name]: { ...grant.roles[name], ...change } } });
  for (const [name, change] of Object.entries({ 'another guard process': role('guard', { bootId: other }), 'another candidate process': role('candidate', { bootId: other }), 'another candidate deployment': role('candidate', { deploymentId: other }), 'another commit': { candidateSha: '1'.repeat(40) },
    'another build': { candidateManifestSha256: '1'.repeat(64) }, 'another entrance credential': { credentials: { ...grant.credentials, ingressSha256: '1'.repeat(64) } }, 'another provider credential': { credentials: { ...grant.credentials, providerSha256: '1'.repeat(64) } } })) {
    assert.equal(await admit(origin, '/validation/admission', change), mismatch, name);
  }
  for (const [name, change] of Object.entries({ 'another commit': { candidateSha: '1'.repeat(40) }, 'another build': { candidateManifestSha256: '1'.repeat(64) }, 'another candidate process': role('candidate', { bootId: other }) })) assert.equal(await admit(roles.origins.control, '/admission', change), mismatch, name);
  assert.equal(await admit(origin, '/validation/admission', {}), 'admitted', 'none of the refusals used anything up');
  // Both learn the deadline of the guard's ledger, so that they can stop themselves after it.
  assert.deepEqual(new Set(roles.admissions.map(([name]) => name)), new Set(['ingress', 'candidate'])); assert.ok(roles.admissions.every(([, deadline]) => Math.abs(deadline - Date.now() - profile.limits.durationMs) < 5_000));
});

test('the check of the limits runs in the largest rehearsal only, and really asks', { timeout: 60_000 }, async t => {
  const probe = async (roles, runId) => callHosted(roles.origins.control, '/probe', { body: sealHostedCommand(roles.privateKey, 'probe', { runId, detail: { used: [], unit: 'sums' } }) }).then(value => value, error => error.code);
  const during = async (options, change) => { const roles = await startRoles(t, options); let runId; let result; const topology = { ...roles.topology, ...change.topology, note: value => { ({ runId } = value); } };
    await run(t, roles, { ...change, topology, driver: createSyntheticDriver(async () => { result = await probe(roles, runId); }) }); return result; };
  const calls = []; const fetchImplementation = async (_url, init) => { calls.push(init.method); return Response.json(init.method === 'GET' ? { id: 'model-a', object: 'model' } : { id: 'r', model: 'model-a', status: 'completed', output: [{ content: [{ text: 'Words.' }] }], usage: { input_tokens: 1, output_tokens: 1 } }); };
  assert.equal(await during({ apiKey: PROVIDER_KEY, allowanceMicroUsd: 6_000, fetchImplementation }, { mode: 'paid', rehearsal: null, topology: { kind: 'railway' } }), 'LIVE_VALIDATION_HOSTED_PROBE_FORBIDDEN');
  assert.deepEqual(calls, ['GET', 'POST', 'POST'], 'it would have spent money');
  assert.equal(await during({}, { rehearsal: 'normal' }), 'LIVE_VALIDATION_HOSTED_PROBE_FORBIDDEN');
  // Every answer fits, so only a further request can show that the limit holds.
  const limited = await startRoles(t, { profileId: 'synthetic-score', definitions: [scoreDefinition({ limits: { ...scoreDefinition().limits, maxSpendMicroUsd: 5_000 } })] });
  const summary = await run(t, limited, { profileId: 'synthetic-score', rehearsal: 'maximum' });
  assert.deepEqual([summary.boundaries.exceededEnvelope, summary.closeReason, summary.finalUsage.requests], [{ accepted: 0, refusedWith: 'LIVE_VALIDATION_HOSTED_SPEND_LIMIT' }, 'LIVE_VALIDATION_HOSTED_SPEND_LIMIT', 1]);
});

test('the entrance records which module answered, and serves nothing after the run was closed', { timeout: 60_000 }, async t => {
  const roles = await startRoles(t); let runId; const topology = { ...roles.topology, note: value => { ({ runId } = value); } }; const seen = [];
  const summary = await run(t, roles, { topology, driver: { id: 'http', readPrivate: () => null, async run({ origin, token }) {
    const read = id => ask(origin, token, undefined, { method: 'GET', path: '/notes/00000000-0000-4000-8000-0000000000' + id }).then(async reply => { const value = await reply.json(); return value.error?.code ?? value.status; });
    seen.push(await read('77'), await read('88'), await read('88'));
    for (const [prompt, action] of [['Explain sums.', 'teach'], ['Explain angles.', 'Not a label!']]) await (await ask(origin, token, { prompt, action })).arrayBuffer();
    await callHosted(origin, '/validation/close', { body: sealHostedCommand(roles.privateKey, 'close', { runId }) });
    seen.push(await read('77'), (await (await ask(origin, token, { prompt: 'Explain sums.' })).json()).error.code);
    return { completed: true, units: [] };
  } }, evaluate: () => judged() });
  assert.deepEqual(seen, ['completed', 'failed', 'failed', 'LIVE_VALIDATION_RUN_CLOSED', 'LIVE_VALIDATION_RUN_CLOSED']);
  assert.deepEqual(summary.ingress.jobs.map(({ jobSha256: _id, ...job }) => job), [{ reads: 1, completed: 1, failed: 0, lastStatus: 'completed', module: 'SYNTHETIC:OTHER', action: 'teach', answerSha256: sha256('Another module.') },
    { reads: 2, completed: 0, failed: 2, lastStatus: 'failed', module: null, action: null, answerSha256: null }]);
  assert.deepEqual(summary.ingress.submissions.map(item => [item.unit, item.requested, item.module, item.action]), [['sums', 'teach', 'SYNTHETIC:LESSON', 'teach'], ['angles', null, 'SYNTHETIC:LESSON', 'teach']]);
});

test('a criterion that nobody judged blocks the result, and what the client left behind fails the cleanup', { timeout: 60_000 }, async t => {
  const silent = await run(t, await startRoles(t), { evaluate: () => ({ status: 'PASS', code: 'LIVE_VALIDATION_HOSTED_CRITERIA_MET', criteria: { speed: { status: 'PASS' } } }) });
  assert.deepEqual([silent.status, silent.code, silent.cleanup.status], ['BLOCKED', 'LIVE_VALIDATION_HOSTED_CRITERION_NOT_JUDGED', 'PASS']);
  for (const [gone, fails, expected] of [[true, false, ['PASS', 'PASS', []]], [false, false, ['BLOCKED', 'FAIL', ['client:LIVE_VALIDATION_HOSTED_CLIENT_FILES_LEFT']]], [false, true, ['BLOCKED', 'FAIL', ['client:LIVE_VALIDATION_HOSTED_CLIENT_FILES_LEFT']]]]) {
    const asked = []; const driver = createSyntheticDriver(async () => { if (fails) throw new Error('stopped'); });
    const summary = await run(t, await startRoles(t), { driver: { ...driver, cleanup: async directory => { asked.push(directory); return gone; } } });
    assert.deepEqual([summary.status, summary.cleanup.status, summary.cleanup.failures], expected); assert.equal(asked.length, 1);
  }
});

test('a failure rehearsal shows the client what a provider failure looks like, and the run goes on', { timeout: 60_000 }, async t => {
  const definition = lessonDefinition({ synthetic: { ...lessonDefinition().synthetic, failures: { 'answer/sums': { error: true } } } });
  const summary = await run(t, await startRoles(t, { definitions: [definition] }), { rehearsal: 'failures', evaluate: () => judged() });
  assert.deepEqual([summary.client.units.map(unit => unit.status), summary.usage.open, summary.usage.usage.uncertain, summary.closeReason], [[502, 200], true, 1, 'CONTROLLER_CLOSED']);
});

test('a run that lasts longer than the admission window still refuses its authorization as used', { timeout: 60_000 }, async t => {
  const real = Date.now; let offset = 0; t.mock.method(Date, 'now', () => real() + offset); // Every role reads the time through Date.now.
  const roles = await startRoles(t, { definitions: [lessonDefinition({ limits: { ...lessonDefinition().limits, durationMs: 900_000 } })] });
  const summary = await run(t, roles, { driver: createSyntheticDriver(async () => { offset = 600_000; }) });
  assert.deepEqual([summary.status, summary.boundaries.replayedAuthorization, summary.boundaries.furtherSubmission], ['PASS', 'LIVE_VALIDATION_RUN_REPLAY_FORBIDDEN', 429]);
});

test('the receipt counts what the backend still did after the client had ended', { timeout: 60_000 }, async t => {
  const calls = []; const fetchImplementation = async (url, init) => { calls.push(init.method); if (init.method === 'GET') return Response.json({ id: 'model-a', object: 'model' });
    await delay(1_500, undefined, { signal: init.signal }); return Response.json({ id: 'r', model: 'model-a', status: 'completed', output: [], usage: { input_tokens: 1, output_tokens: 1 } }); };
  const roles = await startRoles(t, { apiKey: PROVIDER_KEY, allowanceMicroUsd: 6_000, fetchImplementation });
  const topology = { ...roles.topology, kind: 'railway' };
  // The client gives up right after its question was accepted, while the answer is still being generated.
  const summary = await run(t, roles, { topology, mode: 'paid', rehearsal: null, driver: { id: 'http', readPrivate: () => null, async run({ origin, token }) { ask(origin, token, { prompt: 'Explain sums.' }).catch(() => null); await delay(400); return { completed: true, units: [] }; } },
    evaluate: ({ summary: { usage, finalUsage } }) => judged(false, { seen: [usage.open, usage.usage.inFlight, finalUsage.uncertain] }) });
  assert.deepEqual([summary.seen, summary.finalUsage.requests, summary.paidProviderRequests, calls.length], [[true, 1, 1], 2, 2, 2]);
});

test('a paid run needs the ledger that counted its rehearsals', { timeout: 60_000 }, async t => {
  const first = await startRoles(t); const rehearsal = await run(t, first);
  const fetchImplementation = async (_url, init) => Response.json(init.method === 'GET' ? { id: 'model-a', object: 'model' } : { id: 'r', model: 'model-a', status: 'completed', output: [{ content: [{ text: 'Words.' }] }], usage: { input_tokens: 1, output_tokens: 1 } });
  const paid = { mode: 'paid', rehearsal: null, priorRuns: [rehearsal.runId] };
  const start = async ledgerFile => { const roles = await startRoles(t, { apiKey: PROVIDER_KEY, allowanceMicroUsd: 6_000, fetchImplementation, ledgerFile }); return run(t, roles, { ...paid, topology: { ...roles.topology, kind: 'railway' } }); };
  const forgotten = await start(undefined);
  assert.deepEqual([forgotten.status, forgotten.code, forgotten.runId, forgotten.paidProviderRequests], ['BLOCKED', 'LIVE_VALIDATION_HOSTED_LEDGER_NOT_PERSISTENT', undefined, 0]);
  const kept = await start(first.ledgerFile);
  assert.deepEqual([kept.status, kept.paidProviderRequests], ['PASS', 3]);
});

test('a run whose admission reply was lost can still be closed and read', { timeout: 60_000 }, async t => {
  const roles = await startRoles(t); const { fetch: original } = globalThis;
  // The guard admits the run, and the entrance never hears of it.
  t.mock.method(globalThis, 'fetch', async (url, init) => { const reply = await original(url, init); if (String(url) === roles.origins.guard + '/admission') { await reply.arrayBuffer(); throw new TypeError('fetch failed'); } return reply; });
  const summary = await run(t, roles);
  assert.deepEqual([summary.status, summary.code, summary.closeReason, summary.runOpenAtEnd, summary.finalUsage.requests, summary.usageReadback], ['BLOCKED', 'LIVE_VALIDATION_HOSTED_ROLE_UNREACHABLE', 'CONTROLLER_CLOSED', false, 0, undefined]);
});

test('a result stays with its commit, and says so if the pull request cannot be confirmed afterwards', { timeout: 60_000 }, async t => {
  for (const code of ['LIVE_VALIDATION_GITHUB_METADATA_UNAVAILABLE', 'LIVE_VALIDATION_PR_HEAD_GATE_FAILED']) {
    let checks = 0; const assertCurrentHead = async () => { if ((checks += 1) === 2) throw Object.assign(new Error('later'), { code }); };
    const summary = await run(t, await startRoles(t), { assertCurrentHead });
    assert.deepEqual([summary.status, summary.commitSha, summary.headAfterRun, checks], ['PASS', CANDIDATE_SHA, code, 2]);
  }
});

test('a malformed reply, a broken one and a caller who left do not harm the entrance', { timeout: 60_000 }, async t => {
  const roles = await startRoles(t); const seen = {};
  const summary = await run(t, roles, { driver: { id: 'http', readPrivate: () => null, async run({ origin, token }) {
    const get = async route => { try { const reply = await ask(origin, token, undefined, { method: 'GET', path: route, signal: AbortSignal.timeout(5_000) }); const text = await reply.text(); return [reply.status, reply.headers.get('set-cookie'), reply.headers.get('x-backend'), text.length > 0]; } catch (error) { return error.name; } };
    seen.status = await get('/notes/00000000-0000-4000-8000-000000000099'); seen.trailer = await get('/notes/00000000-0000-4000-8000-0000000000aa'); seen.broken = await get('/notes/00000000-0000-4000-8000-0000000000bb'); seen.normal = await get('/notes/' + randomUUID());
    const caller = new AbortController(); const leaving = ask(origin, token, { prompt: 'Explain sums.' }, { signal: caller.signal }).catch(error => error.name); caller.abort(); seen.left = await leaving;
    seen.still = (await ask(origin, token, { prompt: 'Explain angles.' })).status;
    return { completed: true, units: [] };
  } }, evaluate: () => judged() });
  assert.deepEqual(seen, { status: [502, null, null, true], trailer: [200, null, 'synthetic', true], broken: 'TypeError', normal: [200, null, 'synthetic', true], left: 'AbortError', still: 200 });
  assert.equal(summary.runOpenAtEnd, false);
});

test('clients that read slowly still get the end of a large reply, and the entrance records it', { timeout: 60_000 }, async t => {
  const roles = await startRoles(t); let replies; const readers = 8; // Whether a reply is cut depends on the moment, so several clients try.
  const summary = await run(t, roles, { driver: { id: 'http', readPrivate: () => null, async run({ origin, token }) {
    replies = await Promise.all(Array.from({ length: readers }, (_value, index) => new Promise((resolve, reject) => { httpRequest(origin + '/notes/00000000-0000-4000-8000-0000000000cc', { headers: { authorization: 'Bearer ' + token }, highWaterMark: 1_024 }, reply => {
      let bytes = 0; reply.on('data', chunk => { bytes += chunk.length; }); reply.once('end', () => resolve(['complete', bytes])); reply.once('error', error => resolve([error.code, bytes])); reply.pause(); setTimeout(() => reply.resume(), 300 + 100 * index); }).once('error', reject).end(); })));
    return { completed: true, units: [] };
  } }, evaluate: () => judged() });
  assert.deepEqual(replies, Array(readers).fill(['complete', Buffer.byteLength(JSON.stringify({ status: 'completed', result: { result: { text: 'x'.repeat(900_000) } } }))]));
  assert.deepEqual(summary.ingress.jobs.map(job => [job.reads, job.completed, job.lastStatus, job.answerSha256]), [[readers, readers, 'completed', sha256('x'.repeat(900_000))]]);
});

test('a refused admission does not open the way for the next one', { timeout: 60_000 }, async t => {
  const roles = await startRoles(t); const { fetch: original } = globalThis; const { privateKey } = roles; let grant; const replies = []; let asked;
  // While the guard still decides about the real one, others arrive: a stranger's, and two with the controller's own signature.
  t.mock.method(globalThis, 'fetch', async (url, init) => { const target = String(url);
    if (target === roles.origins.ingress + '/validation/admission' && !grant) grant = JSON.parse(init.body);
    if (target === roles.origins.guard + '/admission' && !asked) { asked = true; const send = body => callHosted(roles.origins.ingress, '/validation/admission', { body, fetchImplementation: original }).then(() => 'admitted', error => error.code);
      replies.push(await send({ message: {}, signature: 'x' })); for (let turn = 0; turn < 2; turn += 1) replies.push(await send(sealHostedMessage(privateKey, { ...grant.message, runId: randomUUID() }))); }
    return original(url, init); });
  const summary = await run(t, roles);
  assert.deepEqual([replies, summary.status], [['LIVE_VALIDATION_HOSTED_SIGNATURE_INVALID', 'LIVE_VALIDATION_RUN_REPLAY_FORBIDDEN', 'LIVE_VALIDATION_RUN_REPLAY_FORBIDDEN'], 'PASS']);
});

test('a lost connection costs no evidence, and a lost probe is not sent again', { timeout: 60_000 }, async t => {
  const { fetch: original } = globalThis; let origin; let losing = []; let sent = {};
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    const action = String(url).startsWith(origin) ? /\/validation\/(\w+)$/u.exec(String(url))?.[1] : undefined;
    if (action) sent[action] = (sent[action] ?? 0) + 1;
    if (losing.includes(action) && sent[action] <= 2) throw new TypeError('fetch failed');
    return original(url, init);
  });
  const attempt = async (rehearsal, actions) => { const roles = await startRoles(t); origin = roles.origins.ingress; losing = actions; sent = {}; return run(t, roles, { rehearsal }); };
  const normal = await attempt('normal', ['usage', 'evidence', 'close']);
  assert.deepEqual([normal.status, normal.closeReason, normal.finalUsage.requests, normal.candidate.deniedEgress, sent.evidence, sent.close], ['PASS', 'CONTROLLER_CLOSED', 2, 0, 3, 3]);
  const maximum = await attempt('maximum', ['probe']);
  assert.deepEqual([maximum.status, maximum.code, sent.probe, maximum.cleanup.status], ['BLOCKED', 'LIVE_VALIDATION_HOSTED_ROLE_UNREACHABLE', 1, 'PASS']);
});

test('two processes of one role are noticed before anything is signed', { timeout: 60_000 }, async t => {
  const { fetch: original } = globalThis;
  for (const role of ['ingress', 'guard', 'candidate']) {
    const roles = await startRoles(t); let reads = 0; const other = randomUUID(); let signed = false;
    // The platform spreads the requests over both. Only the last read of all reaches the other one.
    const spread = t.mock.method(globalThis, 'fetch', async (url, init) => { const reply = await original(url, init); if (String(url).endsWith('/validation/admission')) signed = true; if (String(url) !== roles.origins.ingress + '/validation/identity' || (reads += 1) !== 8) return reply;
      const value = await reply.json(); if (value[role]) value[role].bootId = other; return Response.json(value); });
    const summary = await run(t, roles); spread.mock.restore();
    assert.deepEqual([summary.status, summary.code, summary.runId, signed, summary.cleanup.status], ['BLOCKED', 'LIVE_VALIDATION_HOSTED_REPLICA_FORBIDDEN', undefined, false, 'PASS'], role);
  }
});

test('one lost connection inside the platform is no second process and ends no run', { timeout: 60_000 }, async t => {
  const { fetch: original } = globalThis;
  for (const role of ['guard', 'candidate']) {
    const roles = await startRoles(t); let inner = 0; let outer = 0; const lost = [];
    const flaky = t.mock.method(globalThis, 'fetch', async (url, init) => {
      // Between the roles, and as a role that is missing in the reply of the entrance.
      if (String(url) !== roles.origins.ingress + '/validation/identity' && String(url).endsWith('/identity') && (inner += 1) % 7 === 0) { lost.push('inner'); throw new TypeError('fetch failed'); }
      const reply = await original(url, init); if (String(url) !== roles.origins.ingress + '/validation/identity' || (outer += 1) !== 4) return reply;
      lost.push('outer'); return Response.json({ ...await reply.json(), [role]: null });
    });
    const summary = await run(t, roles); flaky.mock.restore();
    assert.deepEqual([summary.status, summary.code, lost.includes('inner') && lost.includes('outer')], ['PASS', 'LIVE_VALIDATION_HOSTED_CRITERIA_MET', true], role);
  }
});

test('an entrance that could not reach the guard has not decided about a request', { timeout: 60_000 }, async t => {
  const { fetch: original } = globalThis; const roles = await startRoles(t); let ended = false; let lost = 0;
  t.mock.method(globalThis, 'fetch', async (url, init) => { if (ended && String(url) === roles.origins.guard + '/submissions' && (lost += 1) === 1) throw new TypeError('fetch failed'); return original(url, init); });
  const summary = await run(t, roles, { driver: createSyntheticDriver(async () => { ended = true; }) });
  assert.deepEqual([summary.boundaries.furtherSubmission, lost], [429, 2]);
});

test('a gateway error in front of the entrance is no answer of the entrance', { timeout: 60_000 }, async t => {
  const { fetch: original } = globalThis; const roles = await startRoles(t); const seen = new Map();
  // The edge answers the first try of each request itself, once the client has ended.
  let ended = false; t.mock.method(globalThis, 'fetch', async (url, init) => { const route = String(url); if (!ended || !route.startsWith(roles.origins.ingress) || seen.has(route)) return original(url, init);
    seen.set(route, true); return route.endsWith('/lesson') ? new Response('<html>Bad gateway</html>', { status: 502 }) : Response.json({ status: 'error', code: 502, message: 'Application failed to respond' }, { status: 502 }); });
  const summary = await run(t, roles, { driver: createSyntheticDriver(async () => { ended = true; }) });
  assert.deepEqual([summary.status, summary.boundaries.furtherSubmission, summary.boundaries.replayedAuthorization, summary.closeReason, summary.candidate.deniedEgress], ['PASS', 429, 'LIVE_VALIDATION_RUN_REPLAY_FORBIDDEN', 'CONTROLLER_CLOSED', 0]);
  assert.deepEqual([...seen.keys()].map(url => url.split('/').at(-1)).sort(), ['admission', 'close', 'evidence', 'lesson', 'usage']);
});

test('a client that did not finish is never judged, and its evidence stays', { timeout: 60_000 }, async t => {
  const roles = await startRoles(t);
  const summary = await run(t, roles, { driver: { id: 'http', readPrivate: () => null, async run({ origin, token }) {
    await (await ask(origin, token, { prompt: 'Explain sums.' })).arrayBuffer();
    return { completed: false, failureCode: 'RESTART_DELIVERY_FAILED', units: [], network: null };
  } }, evaluate: () => assert.fail('an incomplete client must not be judged') });
  assert.deepEqual([summary.status, summary.code, summary.client.failureCode, summary.cleanup.status], ['BLOCKED', 'LIVE_VALIDATION_HOSTED_CLIENT_INCOMPLETE', 'RESTART_DELIVERY_FAILED', 'PASS']);
  assert.deepEqual([summary.usage.usage.requests, summary.ingress.submissions.length, summary.candidate.exited, summary.closeReason], [1, 1, null, 'CONTROLLER_CLOSED']);
});

test('a controller that is cancelled, or whose client fails, closes the run and keeps it consumed', { timeout: 60_000 }, async t => {
  for (const [name, code] of [['cancelled', 'LIVE_VALIDATION_CANCELLED'], ['failed', 'LIVE_VALIDATION_DAEMON_DRIVER_FAILED']]) {
    const roles = await startRoles(t); const controller = new AbortController();
    const summary = await run(t, roles, { signal: controller.signal, driver: { id: 'http', readPrivate: () => null, async run({ origin, token }) {
      await (await ask(origin, token, { prompt: 'Explain sums.' })).arrayBuffer();
      if (name === 'cancelled') controller.abort();
      throw Object.assign(new Error('private text'), { code: 'LIVE_VALIDATION_DAEMON_DRIVER_FAILED' });
    } } });
    assert.deepEqual([summary.status, summary.code, summary.closeReason, summary.runOpenAtEnd, summary.cleanup.status], ['BLOCKED', code, 'CONTROLLER_CLOSED', false, 'PASS'], name);
    assert.equal(summary.usage.usage.requests, 1, name);
    assert.equal(JSON.stringify(summary).includes('private text'), false);
    assert.equal(ledgerOf(t, roles, summary.runId).closeReason, 'CONTROLLER_CLOSED', name);
  }
});

test('a controller that disappears leaves a run that the next guard closes for good', { timeout: 60_000 }, async t => {
  const roles = await startRoles(t);
  const lost = { ...roles.topology, stop: async () => { throw Object.assign(new Error('lost'), { code: 'LIVE_VALIDATION_RAILWAY_METADATA_UNAVAILABLE' }); } };
  const summary = await run(t, roles, { topology: lost, driver: { id: 'http', readPrivate: () => null, async run({ origin, token }) {
    await (await ask(origin, token, { prompt: 'Explain sums.' })).arrayBuffer();
    await roles.stopRole('ingress'); // Nothing that the controller sends arrives from now on.
    throw new Error('gone');
  } } });
  const { runId } = summary;
  assert.deepEqual([summary.status, summary.usageReadback, summary.cleanup.status, summary.cleanup.failures], ['BLOCKED', 'unavailable', 'FAIL', ['LIVE_VALIDATION_RAILWAY_METADATA_UNAVAILABLE']]);
  await roles.stop();
  const state = ledgerOf(t, roles, runId);
  assert.deepEqual([state.interrupted, state.open, state.closeReason, state.usage.requests], [[runId], false, 'GUARD_RESTARTED', 1]);
});

test('a failed cleanup or a credential in the evidence turns a passed run into no result', { timeout: 60_000 }, async t => {
  const roles = await startRoles(t);
  const summary = await run(t, roles, { topology: { ...roles.topology, stop: async () => { await roles.stop(); return { status: 'FAIL', stopped: [], failures: ['guard:LIVE_VALIDATION_CLEANUP_STOP_READBACK_FAILED'] }; } } });
  assert.deepEqual([summary.status, summary.code], ['BLOCKED', 'LIVE_VALIDATION_CLEANUP_BLOCKED']);
  const next = await startRoles(t); let token;
  const leaked = await run(t, next, { driver: createSyntheticDriver(async context => { ({ token } = context); return 'note ' + token; }) });
  assert.deepEqual([leaked.status, leaked.code], ['FAILED', 'LIVE_VALIDATION_EVIDENCE_SECRET_REJECTED']);
  assert.equal(JSON.stringify(leaked).includes(token), false);
});
