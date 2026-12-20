import { randomBytes, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import express from 'express';
import { afterAll, beforeAll, expect, it, jest } from '@jest/globals';
import { generateKeyPair, SignJWT } from 'jose';
import { Client, Pool } from 'pg';
import request from 'supertest';
import { statelessMcpRequest } from '../helpers/statelessMcpRequest.js';
import { assertDisposablePostgresTestDatabaseUrl, resolvePostgresTestDatabaseUrl } from './postgresTestDatabase.js';

const databaseEnvironment = 'JOB_CLAIM_FENCING_TEST_DATABASE_URL';
const connectionString = resolvePostgresTestDatabaseUrl(databaseEnvironment);
if (connectionString) assertDisposablePostgresTestDatabaseUrl(connectionString, databaseEnvironment);
const withDatabase = connectionString ? it : it.skip;
const schema = `chatgpt_core_${randomUUID().replaceAll('-', '')}`;
let pool: Pool | undefined;
let admin: Client | undefined;
let createdSchema = false;
const previousKey = process.env.ARCANOS_CHATGPT_CORE_STORAGE_KEY;

jest.unstable_mockModule('@core/db/client.js', () => ({
  getPool: () => pool,
  isDatabaseConnected: () => Boolean(pool),
  getStatus: () => ({ connected: Boolean(pool), hasPool: Boolean(pool), error: null }),
  initializeDatabase: () => { throw new Error('Unexpected database initialization'); },
  close: jest.fn(),
  closePoolIfCurrent: jest.fn()
}));
const { readSessionContext } = await import('@platform/runtime/sessionContext.js');
const firstPrompt = 'Explain the prior transaction.';
const savedNote = 'synthetic remembered detail';
const followUpPrompt = 'What did I ask before?';
const model = jest.fn(async ({ prompt }: { prompt: string }) => {
  const context = readSessionContext() ?? '';
  return {
    result: prompt === followUpPrompt
      ? `Observed prior turn: ${context.includes(firstPrompt)}. Observed saved note: ${context.includes(savedNote)}.`
      : 'Synthetic Core answer.'
  };
});
jest.unstable_mockModule('@services/arcanos-core.js', () => ({ runArcanosCoreQuery: model }));
jest.unstable_mockModule('@services/openai/clientBridge.js', () => ({ getOpenAIClientOrAdapter: () => ({ client: {} }) }));

const { TABLE_DEFINITIONS } = await import('@core/db/schema.js');
const { claimNextPendingJob, updateClaimedJobTerminal } = await import('@core/db/repositories/jobRepository.js');
const { loadMemory, saveMemory, deleteMemory, getMemoryRecordByKey } = await import('@core/db/repositories/memoryRepository.js');
const { executeCoreQueuedJob } = await import('@services/chatgptCoreJobs.js');
const { createChatGptCoreMcpRouter } = await import('../../src/routes/chatgptCoreMcp.js');
const { CORE_MCP_PATH, CORE_METADATA_PATH, CORE_SCOPES } = await import('@shared/chatgpt/coreMcpContract.js');
const { computeGptJobLifecycleDeadlines } = await import('@shared/gpt/gptJobLifecycle.js');

beforeAll(async () => {
  if (!connectionString) return;
  process.env.ARCANOS_CHATGPT_CORE_STORAGE_KEY = randomBytes(32).toString('base64url');
  admin = new Client({ connectionString, ssl: false, connectionTimeoutMillis: 2_000 });
  await admin.connect();
  const result = await admin.query("SELECT current_database() AS name, current_setting('server_version_num')::int AS version");
  expect(result.rows[0].name).toBe('arcanos_audit_pg18_20260727');
  expect(Math.floor(result.rows[0].version / 10_000)).toBe(18);
  await admin.query(`CREATE SCHEMA "${schema}"`);
  createdSchema = true;
  await admin.query(`SET search_path TO "${schema}"`);
  for (const table of ['job_data', 'job_events', 'memory']) {
    const statement = TABLE_DEFINITIONS.find(sql => sql.startsWith(`CREATE TABLE IF NOT EXISTS ${table} (`));
    if (!statement) throw new Error(`Missing fixture table: ${table}`);
    await admin.query(statement);
  }
  await admin.query(readFileSync('migrations/20260727_job_claim_generation_v1.sql', 'utf8'));
  pool = new Pool({ connectionString, max: 6, connectionTimeoutMillis: 2_000,
    options: `-c search_path=${schema} -c statement_timeout=3000 -c lock_timeout=2500` });
}, 20_000);

afterAll(async () => {
  if (previousKey === undefined) delete process.env.ARCANOS_CHATGPT_CORE_STORAGE_KEY;
  else process.env.ARCANOS_CHATGPT_CORE_STORAGE_KEY = previousKey;
  await pool?.end();
  if (createdSchema) await admin?.query(`DROP SCHEMA "${schema}" CASCADE`);
  await admin?.end();
});

withDatabase('serves learning aggregates and enforces ownership, confirmation and continuity through PostgreSQL', async () => {
  const issuer = 'https://core-issuer.example.test/';
  const resource = `https://arcanos.example.test${CORE_MCP_PATH}`;
  const oauthClientId = 'core-fixture-client';
  const claudeClientId = 'claude-fixture-client';
  const { publicKey, privateKey } = await generateKeyPair('ES256');
  async function makeClient(ownerSubject: string, clientId = oauthClientId) {
    const app = express();
    app.use(createChatGptCoreMcpRouter({
      configuration: { status: 'ready', issuer, resource, ownerSubject, oauthClientId,
        additionalClients: [{ frontend: 'claude', oauthClientId: claudeClientId }],
        jwksUrl: new URL('jwks', issuer).href, metadataUrl: new URL(CORE_METADATA_PATH, resource).href },
      verification: { keyResolver: async () => publicKey, readEnvironmentValue: () => undefined },
      isUnsafe: () => false,
      providerAdmission: (_req, _res, next) => next()
    }));
    const token = await new SignJWT({ scope: CORE_SCOPES.join(' '), client_id: clientId })
      .setProtectedHeader({ alg: 'ES256', typ: 'at+jwt' }).setIssuer(issuer).setAudience(resource)
      .setSubject(ownerSubject).setJti(randomUUID()).setIssuedAt().setExpirationTime('2m').sign(privateKey);
    async function callResult(name: string, args: Record<string, unknown>) {
      const response = await request(app).post(CORE_MCP_PATH)
        .set('Authorization', `Bearer ${token}`).set('Accept', 'application/json, text/event-stream')
        .send({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } });
      expect(response.status).toBe(200);
      return response.body.result;
    }
    /** A save from an app that shows Core's form. `fromApp` is what the app adds beside its model's arguments. */
    async function saveWithForm(args: Record<string, unknown>, fromApp: Record<string, unknown> = {}) {
      const { body, headers } = statelessMcpRequest('tools/call', { name: 'writeCoreMemory', arguments: args, ...fromApp });
      const response = await request(app).post(CORE_MCP_PATH)
        .set({ Authorization: `Bearer ${token}`, Accept: 'application/json, text/event-stream', ...headers }).send(body);
      expect(response.status).toBe(200);
      return response.body.result;
    }
    return {
      callResult,
      saveWithForm,
      async call(name: string, args: Record<string, unknown>) {
        return (await callResult(name, args)).structuredContent;
      },
    };
  }

  const { call: core } = await makeClient('fixture-owner');
  const { call: other } = await makeClient('fixture-other-owner');
  const unavailable = { status: 'unavailable', reason: 'storage_unavailable' };
  expect(await core('inspectCoreDiagnostics', { area: 'learning' })).toMatchObject({
    ok: true, area: 'learning', learning: {
      reinforcement: { persistedJudgments: unavailable },
      datasets: { trainingCandidates: unavailable, approvedTrainingExamples: unavailable },
    },
  });
  const privateData = 'fixture-private-learning-content';
  await admin!.query(`CREATE TABLE self_reflections (category text, content text);
    CREATE TABLE gptoss_training_candidates (raw_input_summary text);
    CREATE TABLE gptoss_approved_training_examples (messages jsonb)`);
  await admin!.query(`INSERT INTO self_reflections (category, content)
    VALUES ('judged-response', $1), ('judged-response', $1), ('other-reflection', $1)`, [privateData]);
  await admin!.query('INSERT INTO gptoss_training_candidates (raw_input_summary) VALUES ($1)', [privateData]);

  const learning = await core('inspectCoreDiagnostics', { area: 'learning' });
  expect(learning).toMatchObject({
    ok: true, area: 'learning', learning: {
      reinforcement: { persistedJudgments: { status: 'available', count: 2 } },
      datasets: { trainingCandidates: { status: 'available', count: 1 }, approvedTrainingExamples: { status: 'available', count: 0 } },
      fineTuning: { completion: { status: 'unavailable', reason: 'no_training_job_registry' } },
    },
  });
  expect(JSON.stringify(learning)).not.toContain(privateData);
  expect(model).not.toHaveBeenCalled();

  const { sessionId } = await core('startCoreSession', { idempotencyKey: 'core-fixture-session' });
  expect(sessionId).toMatch(/^[a-f0-9]{64}$/);
  expect(await other('readCoreMemory', { sessionId })).toMatchObject({ ok: false, error: { code: 'CORE_SESSION_NOT_FOUND' } });

  const save = { sessionId, text: savedNote, idempotencyKey: 'core-fixture-note' };
  const { confirmationToken } = await core('writeCoreMemory', save);
  expect(confirmationToken).toEqual(expect.any(String));
  expect(await core('readCoreMemory', { sessionId })).toMatchObject({ ok: true, notes: [] });
  expect(await core('writeCoreMemory', { ...save, confirmationToken })).toMatchObject({ ok: true });
  expect(await core('readCoreMemory', { sessionId })).toMatchObject({ ok: true, notes: [save.text] });

  const { call: reconnectedCore } = await makeClient('fixture-owner');
  expect(await reconnectedCore('readCoreMemory', { sessionId }))
    .toMatchObject({ ok: true, sessionId, notes: [save.text] });
  const isolatedSession = await reconnectedCore('startCoreSession', { idempotencyKey: 'core-fixture-isolated-session' });
  expect(isolatedSession).toMatchObject({ ok: true, sessionId: expect.stringMatching(/^[a-f0-9]{64}$/) });
  expect(isolatedSession.sessionId).not.toBe(sessionId);
  expect(await reconnectedCore('readCoreMemory', { sessionId: isolatedSession.sessionId }))
    .toMatchObject({ ok: true, notes: [] });

  const legacyMemoryKey = `chatgpt-core-session:v1:${sessionId}`;
  await expect(loadMemory(legacyMemoryKey)).resolves.toBeNull();
  await expect(getMemoryRecordByKey(legacyMemoryKey)).resolves.toBeNull();
  await expect(saveMemory(legacyMemoryKey, {})).rejects.toThrow('Protected memory key.');
  await expect(deleteMemory(legacyMemoryKey)).resolves.toBe(false);

  const first = {
    sessionId, prompt: firstPrompt, idempotencyKey: 'core-fixture-turn-one',
    answerMode: 'explained', maxOutputTokens: 512
  };
  const [admitted, duplicate] = await Promise.all([core('coreAsk', first), core('coreAsk', first)]);
  expect(admitted).toMatchObject({ ok: true, status: 'pending', jobId: expect.any(String) });
  expect(duplicate).toEqual(admitted);
  expect(await core('coreAsk', { ...first, prompt: 'A different request.' })).toMatchObject({
    ok: false, error: { code: 'CORE_IDEMPOTENCY_CONFLICT' }
  });
  expect(model).not.toHaveBeenCalled();
  expect(await other('getCoreJobResult', { jobId: admitted.jobId })).toMatchObject({ ok: false, error: { code: 'CORE_JOB_NOT_FOUND' } });

  const workerId = 'core-fixture-worker';
  async function complete(jobId: string) {
    const claimed = await claimNextPendingJob({ workerId, leaseMs: 10_000 });
    if (!claimed) throw new Error('Expected a durable Core job');
    expect(claimed.id).toBe(jobId);
    expect(JSON.stringify(claimed.input)).not.toContain(first.prompt);
    const outcome = await executeCoreQueuedJob(claimed.id, claimed.input);
    expect(outcome.status).toBe('completed');
    const committed = await updateClaimedJobTerminal(jobId, 'completed', {
      output: outcome.output, fence: { workerId, claimGeneration: claimed.claim_generation },
      metadata: computeGptJobLifecycleDeadlines('completed')
    });
    expect(committed?.status).toBe('completed');
    expect(JSON.stringify(committed?.output)).not.toContain('Synthetic Core answer.');
    return core('getCoreJobResult', { jobId });
  }
  expect(await complete(admitted.jobId)).toMatchObject({ ok: true, status: 'completed', answer: 'Synthetic Core answer.' });
  expect(model).toHaveBeenCalledWith(expect.objectContaining({
    gptId: 'arcanos-core', prompt: first.prompt, maxOutputTokens: 512,
    runOptions: expect.objectContaining({ answerMode: 'explained', disableMemoryAccess: true })
  }));
  expect(await core('coreAsk', first)).toMatchObject({ status: 'completed', jobId: admitted.jobId });
  expect(model).toHaveBeenCalledTimes(1);

  const next = await reconnectedCore('coreAsk', { sessionId, prompt: followUpPrompt, idempotencyKey: 'core-fixture-turn-two' });
  expect(await complete(next.jobId)).toMatchObject({
    ok: true, status: 'completed', answer: 'Observed prior turn: true. Observed saved note: true.',
    sessionId, continuitySaved: true,
  });
  expect(model).toHaveBeenCalledTimes(2);

  const isolated = await reconnectedCore('coreAsk', {
    sessionId: isolatedSession.sessionId, prompt: followUpPrompt, idempotencyKey: 'core-fixture-isolated-turn',
  });
  expect(await complete(isolated.jobId)).toMatchObject({
    ok: true, status: 'completed', answer: 'Observed prior turn: false. Observed saved note: false.',
    sessionId: isolatedSession.sessionId, continuitySaved: true,
  });
  expect(model).toHaveBeenCalledTimes(3);

  // A second frontend that picks the same keys stays separate until the owner supplies the exact session.
  const { call: claude, callResult: claudeResult, saveWithForm } = await makeClient('fixture-owner', claudeClientId);
  const separate = await claude('startCoreSession', { idempotencyKey: 'core-fixture-session' });
  expect(separate).toEqual({ ok: true, sessionId: expect.stringMatching(/^[a-f0-9]{64}$/) });
  expect(separate.sessionId).not.toBe(sessionId);
  expect(await claude('readCoreMemory', { sessionId: separate.sessionId })).toMatchObject({ ok: true, notes: [] });
  expect(await claude('readCoreMemory', { sessionId })).toMatchObject({ ok: true, notes: [save.text] });
  const secondSave = { sessionId, text: 'synthetic detail pending approval', idempotencyKey: 'core-fixture-note-two' };
  const challenge = await core('writeCoreMemory', secondSave);
  expect(await claudeResult('writeCoreMemory', { ...secondSave, confirmationToken: challenge.confirmationToken })).toEqual({
    isError: true, content: [{ type: 'text', text: 'CORE_TOOL_UNAVAILABLE' }],
  });
  expect(await core('readCoreMemory', { sessionId })).toMatchObject({ ok: true, notes: [save.text] });
  const confirmed = { ...secondSave, confirmationToken: challenge.confirmationToken };
  expect(await core('writeCoreMemory', confirmed)).toEqual({ ok: true, sessionId });
  expect(await core('writeCoreMemory', confirmed)).toEqual({ ok: true, sessionId });
  expect(await claude('readCoreMemory', { sessionId })).toMatchObject({ ok: true, notes: [save.text, secondSave.text] });

  // Claude saves only with the owner's answer from its form. Simultaneous answers still write one row version.
  const formSave = { sessionId, text: 'synthetic detail approved in a form', idempotencyKey: 'core-fixture-note-two' };
  const declined = await saveWithForm(formSave);
  expect(declined).toMatchObject({ resultType: 'input_required', requestState: expect.any(String) });
  await saveWithForm(formSave, { inputResponses: { approval: { action: 'decline' } }, requestState: declined.requestState });
  const revision = async () => (await admin!.query(
    "SELECT value->'payload'->>'revision' AS revision FROM memory WHERE strpos(key, $1) > 0", [sessionId])).rows[0].revision;
  const before = await revision();
  const asked = await saveWithForm(formSave);
  const approved = { inputResponses: { approval: { action: 'accept', content: { approve: true } } }, requestState: asked.requestState };
  const outcomes = await Promise.all([saveWithForm(formSave, approved), saveWithForm(formSave, approved), saveWithForm(formSave, approved)]);
  expect(outcomes.map(outcome => outcome.structuredContent)).toContainEqual({ ok: true, sessionId });
  expect(await revision()).toBe(String(BigInt(before) + 1n));
  expect((await saveWithForm(formSave, approved)).structuredContent).toEqual({ ok: true, sessionId });
  expect(await core('readCoreMemory', { sessionId }))
    .toMatchObject({ ok: true, notes: [save.text, secondSave.text, formSave.text] });
  const continued = await claude('coreAsk', { sessionId, prompt: followUpPrompt, idempotencyKey: first.idempotencyKey });
  expect(continued.jobId).not.toBe(admitted.jobId);
  expect(await complete(continued.jobId)).toMatchObject({
    ok: true, status: 'completed', answer: 'Observed prior turn: true. Observed saved note: true.', sessionId,
  });
  const rows = await admin?.query('SELECT count(*)::int AS count FROM job_data');
  expect(rows?.rows[0].count).toBe(4);
}, 30_000);
