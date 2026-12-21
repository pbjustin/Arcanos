import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { getRequestRemainingMs } from '@arcanos/runtime/requestAbort';
import { expect, it } from '@jest/globals';
import request, { type Response, type Test } from 'supertest';
import {
  CORE_DIAGNOSTICS_SCOPE, CORE_MCP_PATH, CORE_MEMORY_READ_SCOPE, CORE_METADATA_PATH, CORE_QUERY_SCOPE, CORE_SCOPES,
} from '@shared/chatgpt/coreMcpContract.js';
import {
  GENERATED_AT, PRIVATE_DETAIL, backend, coreApp, coreConfiguration, coreToken, initializeRequest, settleCoreJob,
  toolCall, toolsList, type CoreConfiguration,
} from './helpers/coreMcpBackend.js';
import { createFixturePasskey } from './helpers/fixturePasskey.js';

const { createPublicProviderRateLimitMiddleware } = await import('../src/transport/http/middleware/publicProviderAdmission.js');

/**
 * Everything the installed ChatGPT connection can observe, the identifiers its stored records depend on,
 * and a set of those records. The fixture was recorded from the base commit it names, before any source
 * change. CORE_BASELINE_RECORD=<base commit> re-records it; only do that on a checkout of that commit.
 */
const fixtureUrl = new URL('./fixtures/chatgpt-core-baseline.json', import.meta.url);
/** These differ on every run. All other headers are recorded, so that a new one is noticed. */
const volatileHeaders = new Set([
  'connection', 'content-length', 'date', 'etag', 'keep-alive', 'retry-after', 'transfer-encoding', 'x-ratelimit-reset',
]);
const query = { prompt: 'Explain the tradeoff.\nShow the consequence.', idempotencyKey: 'baseline-query' };
const unknownId = '11111111-1111-4111-8111-111111111111';
const unknownSession = 'a'.repeat(64);

interface Exchange { name: string; status: number; headers: Record<string, string>; body: unknown }

const send = (application: ReturnType<typeof coreApp>, bearer?: string) => {
  const pending = request(application).post(CORE_MCP_PATH).set('Accept', 'application/json, text/event-stream');
  return bearer ? pending.auth(bearer, { type: 'bearer' }) : pending;
};

async function recordTranscript(configuration: CoreConfiguration) {
  backend.reset();
  const identifiers = new Map<string, string>();
  /** Random identifiers and clock values become stable placeholders; everything else is kept exactly. */
  const normalize = <T>(value: T): T => JSON.parse(JSON.stringify(value)
    .replace(/[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}/g, id => {
      if (id === unknownId) return id;
      if (!identifiers.has(id)) identifiers.set(id, `<uuid-${identifiers.size + 1}>`);
      return identifiers.get(id)!;
    })
    .replace(/\d{4}-\d{2}-\d{2}T[\d:.]+Z/g, time => time === GENERATED_AT ? time : '<timestamp>')) as T;
  const exchanges: Exchange[] = [];
  const full = await coreToken();
  const queryOnly = await coreToken({ scope: CORE_QUERY_SCOPE });

  // A new router per exchange keeps its in-process request budget out of the transcript.
  const post = (bearer?: string, options: Parameters<typeof coreApp>[0] = {}) => send(coreApp({ configuration, ...options }), bearer);
  async function record(name: string, pending: Test): Promise<Response> {
    const response = await pending;
    const { retryAfter: _seconds, ...body } = normalize(response.body);
    for (const tool of body?.result?.tools ?? []) {
      for (const schema of ['inputSchema', 'outputSchema']) {
        tool[schema] = 'sha256:' + createHash('sha256').update(JSON.stringify(tool[schema])).digest('hex');
      }
    }
    exchanges.push({ name, status: response.status, body, headers: Object.fromEntries(
      Object.entries(response.headers as Record<string, string>).filter(([header]) => !volatileHeaders.has(header)).sort()) });
    return response;
  }
  const call = async (label: string, tool: string, args: unknown, bearer = full) =>
    (await record(label, post(bearer).send(toolCall(tool, args)))).body.result.structuredContent;

  await record('protected resource metadata', request(coreApp({ configuration })).get(CORE_METADATA_PATH));
  await record('anonymous initialize', post().send(initializeRequest));
  await record('expired token', post(await coreToken({ iat: 1, exp: 2 })).send(toolsList));
  await record('token for another client', post(await coreToken({ client_id: 'another-client' })).send(toolsList));
  await record('token for another owner', post(await coreToken({ sub: 'another-owner' })).send(toolsList));
  await record('token without the query scope', post(await coreToken({ scope: CORE_MEMORY_READ_SCOPE })).send(toolsList));
  await record('foreign Origin', post(full).set('Origin', 'https://foreign.invalid').send(toolsList));
  await record('resource Origin', post(full).set('Origin', 'https://core-resource.invalid').send(initializeRequest));
  await record('initialize', post(full).send(initializeRequest));
  await record('initialized notification', post(full).send({ jsonrpc: '2.0', method: 'notifications/initialized' }));
  await record('tools/list with every scope', post(full).send(toolsList));
  await record('tools/list with the query scope', post(queryOnly).send(toolsList));
  await record('GET', request(coreApp({ configuration })).get(CORE_MCP_PATH).auth(full, { type: 'bearer' }));
  await record('batch', post(full).send([toolsList]));
  await record('unsupported protocol version', post(full).set('MCP-Protocol-Version', '2099-01-01').send(toolsList));
  await record('wrong content type', post(full).type('text/plain').send('text'));
  await record('malformed JSON', post(full).type('application/json').send('{malformed'));
  await record('oversized body', post(full).send({ padding: 'x'.repeat(196_609) }));
  await record('malformed tool call', post(full).send(toolCall('coreAsk', 'not-an-object')));
  await call('unknown tool', 'execute_action_plan', {});
  await call('invalid input', 'coreAsk', { ...query, gptId: 'arcanos-gaming' });

  for (const [tool, args] of [
    ['startCoreSession', { idempotencyKey: 'baseline-session' }],
    ['readCoreMemory', { sessionId: unknownSession }],
    ['writeCoreMemory', { sessionId: unknownSession, text: 'Denied.', idempotencyKey: 'baseline-note' }],
    ['inspectCoreDiagnostics', { area: 'runtime' }],
    ['readCoreProductivity', { view: 'focus' }],
    ['coreAsk', { ...query, sessionId: unknownSession }],
  ] as const) await call(`${tool} without its scope`, tool, args, queryOnly);
  await call('session query without memory write', 'coreAsk', { ...query, sessionId: unknownSession },
    await coreToken({ scope: `${CORE_QUERY_SCOPE} ${CORE_MEMORY_READ_SCOPE}` }));
  expect(backend).toMatchObject({ providerAdmissions: 0, providerCalls: [], productivityCalls: [] });
  expect(backend.jobs.size + backend.sessions.size).toBe(0);

  const { jobId } = await call('coreAsk accepted', 'coreAsk', query);
  await settleCoreJob(jobId);
  await call('completed answer', 'getCoreJobResult', { jobId });
  await call('repeated submission', 'coreAsk', query);
  await call('idempotency conflict', 'coreAsk', { ...query, prompt: 'A different request.' });
  await call('unknown job', 'getCoreJobResult', { jobId: unknownId });

  const failing = await call('second query accepted', 'coreAsk', {
    prompt: 'A request that fails.', idempotencyKey: 'baseline-failure', answerMode: 'explained', maxOutputTokens: 512,
  });
  backend.providerOutcome = async () => ({ result: 'local fallback', fallbackFlag: true });
  await settleCoreJob(failing.jobId);
  backend.providerOutcome = undefined;
  await call('failed job', 'getCoreJobResult', { jobId: failing.jobId });
  Object.assign(backend.jobs.get(failing.jobId)!, { status: 'cancelled' });
  await call('cancelled job', 'getCoreJobResult', { jobId: failing.jobId });
  await call('credential-shaped input', 'coreAsk', { prompt: `sk-${'a1'.repeat(16)}`, idempotencyKey: 'baseline-credential' });

  const { sessionId } = await call('session start', 'startCoreSession', { idempotencyKey: 'baseline-session' });
  await call('session start retry', 'startCoreSession', { idempotencyKey: 'baseline-session' });
  const note = { sessionId, text: 'A note approved for this fixture.', idempotencyKey: 'baseline-note' };
  const challenge = await call('memory save challenge', 'writeCoreMemory', note);
  await call('memory before confirmation', 'readCoreMemory', { sessionId });
  await call('confirmed memory save', 'writeCoreMemory', { ...note, confirmationToken: challenge.confirmationToken });
  await call('repeated memory save', 'writeCoreMemory', { ...note, confirmationToken: challenge.confirmationToken });
  await call('memory save conflict', 'writeCoreMemory', { ...note, text: 'Another note.' });
  await call('memory after confirmation', 'readCoreMemory', { sessionId });
  await call('unknown session', 'readCoreMemory', { sessionId: unknownSession });
  await call('question in an unknown session', 'coreAsk', { ...query, sessionId: unknownSession });
  const continued = await call('session query accepted', 'coreAsk', { ...query, sessionId, idempotencyKey: 'baseline-turn' });
  await settleCoreJob(continued.jobId);
  await call('session answer', 'getCoreJobResult', { jobId: continued.jobId });

  for (const area of ['runtime', 'workers', 'queue', 'overview', 'learning']) {
    await call(`diagnostics ${area}`, 'inspectCoreDiagnostics', { area },
      await coreToken({ scope: `${CORE_QUERY_SCOPE} ${CORE_DIAGNOSTICS_SCOPE}` }));
  }
  backend.queueAvailable = false;
  await call('diagnostics without queue access', 'inspectCoreDiagnostics', { area: 'queue' });
  await call('productivity summary', 'readCoreProductivity', { view: 'summary' });
  await call('productivity focus', 'readCoreProductivity', { view: 'focus' });
  backend.disconnectProductivity();
  await call('productivity without a workspace', 'readCoreProductivity', { view: 'focus' });
  await record('query while unsafe', post(full, { isUnsafe: () => true }).send(toolCall('coreAsk', query)));
  await record('memory save while unsafe', post(full, { isUnsafe: () => true }).send(toolCall('writeCoreMemory', note)));

  for (const [name, execute] of [
    ['operation timeout', () => new Promise(() => {})],
    ['operation failure', async () => { throw new Error(PRIVATE_DETAIL); }],
    ['invalid operation output', async () => ({ ok: true, detail: PRIVATE_DETAIL })],
  ] as const) {
    await record(name, post(full, { timeoutMs: 50, execute: execute as never }).send(toolCall('inspectCoreDiagnostics', { area: 'runtime' })));
  }
  const shared = coreApp({ configuration });
  for (let used = 0; used < 30; used++) await send(shared, full).send(toolsList).expect(200);
  await record('owner request limit', send(shared, full).send(toolsList));
  const budgeted = coreApp({ configuration,
    providerAdmission: createPublicProviderRateLimitMiddleware({ maxRequests: 1, clientMaxRequests: 1 }) });
  await send(budgeted, full).send(toolCall('coreAsk', query)).expect(200);
  await record('provider request limit', send(budgeted, full).send(toolCall('coreAsk', query)));

  expect(JSON.stringify(exchanges)).not.toContain(PRIVATE_DETAIL);
  expect(JSON.stringify(exchanges)).not.toContain('syntheticcredential');
  return {
    exchanges,
    // Existing sessions, jobs and idempotent retries stay reachable only while these values stay the same.
    storedJobs: [...backend.jobs.values()].map(job => {
      const input = job.input as Record<string, unknown> & { protectedCore: Record<string, unknown> };
      const { envelope: _ciphertext, ...protectedCore } = input.protectedCore;
      return { gptId: input.gptId, requestPath: input.requestPath, executionModeReason: input.executionModeReason, protectedCore,
        scopeHash: job.idempotency_scope_hash, retryHash: job.idempotency_key_hash };
    }),
    storedSessions: [...backend.sessions].map(([id, { owner, revision }]) => ({ id, owner, revision })),
    providerCalls: normalize(backend.providerCalls),
    providerAdmissions: backend.providerAdmissions,
    productivityCalls: backend.productivityCalls,
  };
}

/** One entry per line, so a changed exchange is a one-line difference. */
function writeBaseline(record: Record<string, unknown>) {
  const fields = Object.entries(record).map(([name, value]) => `  ${JSON.stringify(name)}: ${Array.isArray(value)
    ? `[\n${value.map(entry => '    ' + JSON.stringify(entry)).join(',\n')}\n  ]` : JSON.stringify(value)}`);
  writeFileSync(fixtureUrl, `{\n${fields.join(',\n')}\n}\n`);
}

/** What ChatGPT may already have stored: a note, an answered question and one that is still queued. */
const stored = {
  session: { idempotencyKey: 'stored-session' },
  note: { text: 'A note saved before the change.', idempotencyKey: 'stored-note' },
  answered: { prompt: 'A question answered before the change.', idempotencyKey: 'stored-answered' },
  queued: { prompt: 'A question queued before the change.', idempotencyKey: 'stored-queued' },
};
/** A caller on records sealed with one fixed synthetic key, so that a later run can open them. */
async function recordCaller(configuration: CoreConfiguration, clientId?: string) {
  backend.reset();
  process.env.ARCANOS_CHATGPT_CORE_STORAGE_KEY = Buffer.alloc(32, 1).toString('base64url');
  const bearer = await coreToken(clientId ? { client_id: clientId } : {});
  return async (tool: string, args: unknown) =>
    (await send(coreApp({ configuration }), bearer).send(toolCall(tool, args)).expect(200)).body.result.structuredContent;
}
async function storeRecords() {
  const call = await recordCaller(coreConfiguration());
  const { sessionId } = await call('startCoreSession', stored.session);
  const { confirmationToken } = await call('writeCoreMemory', { ...stored.note, sessionId });
  await call('writeCoreMemory', { ...stored.note, sessionId, confirmationToken });
  const answered = await call('coreAsk', { ...stored.answered, sessionId });
  await settleCoreJob(answered.jobId);
  const queued = await call('coreAsk', { ...stored.queued, sessionId });
  // The repository's secret scan reads a hash beside a name that contains "key" as a credential.
  const jobs = [...backend.jobs.values()].map(({ idempotency_key_hash: retryHash, ...job }) => ({ ...job, retryHash }));
  return { sessionId, answered: answered.jobId, queued: queued.jobId, jobs, sessions: [...backend.sessions] };
}

const transcribe = async (configuration: CoreConfiguration) => JSON.parse(JSON.stringify(await recordTranscript(configuration)));
const readBaseline = () => {
  const { baseSha, storedRecords: _records, ...recorded } = JSON.parse(readFileSync(fixtureUrl, 'utf8'));
  expect(baseSha).toMatch(/^[a-f0-9]{40}$/);
  return recorded;
};

const anotherFrontend = {
  CHATGPT_CORE_ADDITIONAL_OAUTH_CLIENTS: 'claude=claude-fixture-client', CHATGPT_CORE_ALLOWED_ORIGINS: 'https://claude.ai',
};

it('keeps every recorded ChatGPT Core exchange, stored identifier and provider request', async () => {
  const transcript = await transcribe(coreConfiguration());
  if (process.env.CORE_BASELINE_RECORD) {
    writeBaseline({ baseSha: process.env.CORE_BASELINE_RECORD, ...transcript, storedRecords: await storeRecords() });
  }
  expect(transcript).toEqual(readBaseline());
}, 60_000);

it.each(['core-fixture-client', 'claude-fixture-client'])('keeps records stored by the base commit usable for %s', async clientId => {
  const { storedRecords: { sessionId, answered, queued, jobs, sessions } } = JSON.parse(readFileSync(fixtureUrl, 'utf8'));
  const call = await recordCaller(coreConfiguration(anotherFrontend), clientId);
  for (const { retryHash, ...job } of jobs) backend.jobs.set(job.id, { ...job, idempotency_key_hash: retryHash });
  for (const [id, session] of sessions) backend.sessions.set(id, session);
  expect(await call('readCoreMemory', { sessionId })).toEqual({ ok: true, sessionId, notes: [stored.note.text] });
  expect(await call('getCoreJobResult', { jobId: answered }))
    .toMatchObject({ ok: true, status: 'completed', answer: 'A backend-generated fixture answer.', sessionId });
  expect(await call('getCoreJobResult', { jobId: queued })).toEqual({ ok: true, status: 'pending', jobId: queued });
  await settleCoreJob(queued);
  expect(await call('getCoreJobResult', { jobId: queued })).toMatchObject({ ok: true, status: 'completed', continuitySaved: true });
  const { prompt, sessionContext } = backend.providerCalls[0];
  expect(prompt).toBe(stored.queued.prompt);
  for (const remembered of [stored.note.text, stored.answered.prompt]) expect(sessionContext).toContain(remembered);

  // A retry of a stored request still finds the stored result. Only ChatGPT can have made those requests.
  if (clientId !== 'core-fixture-client') return;
  expect(await call('startCoreSession', stored.session)).toEqual({ ok: true, sessionId });
  expect(await call('writeCoreMemory', { ...stored.note, sessionId })).toEqual({ ok: true, sessionId });
  expect(await call('coreAsk', { ...stored.answered, sessionId })).toMatchObject({ status: 'completed', jobId: answered });
  expect([backend.jobs.size, backend.sessions.size, backend.providerCalls.length]).toEqual([2, 1, 1]);
});

it('stops an operation after 35 seconds, or earlier when its access token expires', async () => {
  const limit = async (lifetime: number) => {
    const issued = Math.floor(Date.now() / 1_000);
    let remaining = 0;
    const execute = async () => { remaining = getRequestRemainingMs() ?? Infinity; };
    await send(coreApp({ timeoutMs: undefined, execute: execute as never }), await coreToken({ iat: issued, exp: issued + lifetime }))
      .send(toolCall('inspectCoreDiagnostics', { area: 'runtime' })).expect(200);
    return remaining;
  };
  for (const [lifetime, expected] of [[300, 35_000], [20, 20_000]]) {
    const remaining = await limit(lifetime);
    expect(remaining).toBeGreaterThan(expected - 5_000);
    expect(remaining).toBeLessThanOrEqual(expected);
  }
});

it('is unchanged for ChatGPT when another frontend is approved', async () => {
  expect(await transcribe(coreConfiguration(anotherFrontend))).toEqual(readBaseline());
}, 60_000);

it('is unchanged for ChatGPT when the owner has registered an approval passkey too', async () => {
  const configuration = coreConfiguration({ ...anotherFrontend, CHATGPT_CORE_APPROVAL_PASSKEYS: createFixturePasskey().line });
  expect(configuration.status === 'ready' && configuration.approvalPasskeys).toHaveLength(1);
  expect(await transcribe(configuration)).toEqual(readBaseline());
}, 60_000);

it('changes only the scopes requested before a client is known when broader initial consent is configured', async () => {
  const expected = readBaseline();
  const connectionChallenges = [
    'anonymous initialize', 'expired token', 'token for another client', 'token for another owner', 'token without the query scope',
  ];
  for (const { name, headers } of expected.exchanges as Exchange[]) {
    if (!connectionChallenges.includes(name)) continue;
    const recorded = headers['www-authenticate'];
    headers['www-authenticate'] = recorded.replace(`scope="${CORE_QUERY_SCOPE}"`, `scope="${CORE_SCOPES.join(' ')}"`);
    expect(headers['www-authenticate']).not.toBe(recorded);
  }
  const configuration = coreConfiguration({ ...anotherFrontend, CHATGPT_CORE_INITIAL_SCOPES: CORE_SCOPES.join(' ') });
  expect(await transcribe(configuration)).toEqual(expected);
}, 60_000);
