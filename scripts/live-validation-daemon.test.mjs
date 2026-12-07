import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import path from 'node:path';
import { Readable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { validationHash } from './live-validation-bootstrap.mjs';
import { parseLiveValidationControllerArguments, projectLiveValidationCoreCase, sanitizeLiveValidationUsage } from './live-validation-controller.mjs';
import { exerciseLiveValidationDaemon, resolveLiveValidationDaemonDriver,
  runNativeLiveValidationDaemon } from './live-validation-daemon-client.mjs';
import { LIVE_VALIDATION_DAEMON_LIMITS, LIVE_VALIDATION_DAEMON_MODELS, LIVE_VALIDATION_DAEMON_PROFILE,
  LIVE_VALIDATION_DAEMON_RESILIENCE_PROFILE, liveValidationCoreCriteriaCheckNames,
  liveValidationCoreStageModels } from './live-validation-core-policy.mjs';
import { startLiveValidationDaemonRelay } from './live-validation-daemon-relay.mjs';
import { readLiveValidationProfiles } from './live-validation-profiles.mjs';
import { createLiveValidationProvider } from './live-validation-provider.mjs';
import { LIVE_VALIDATION_PROJECT_ID, validateLiveValidationTarget } from './live-validation-target.mjs';
import { createValidationRuntimeApplication } from './start-live-validation-runtime.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const suite = readLiveValidationProfiles(root, LIVE_VALIDATION_DAEMON_PROFILE);
const modelsByStage = liveValidationCoreStageModels('gpt-6.1-sol');
const testToken = 'offline-daemon-fixture-' + 'a'.repeat(24);
const apiKey = ['sk', 'unit', 'fixture', randomBytes(24).toString('hex')].join('-');
const behavioralInstructions = 'ARCANOS Behavioral Profile arcanos-behavior/v1\nOffline behavioral instructions.';
const clearMarker = 'Evaluate the following Reasoning Ledger based on the CLEAR principles.';
const answers = [
  'There are seven days in a week.',
  '- Aspen scored 5/8 at USD 0.0137. Birch scored 7/8 at USD 0.0121. Cedar scored 7/8 at USD 0.0049.\n'
  + '- Birch and Cedar tied for the highest score. Cedar has the lowest cost among them at USD 0.0049.'
];
const value = id => '10000000-0000-4000-8000-' + String(id).padStart(12, '0');

async function request(app, method, path, body, headers = {}) {
  const request = Readable.from(body ? [Buffer.from(JSON.stringify(body))] : []);
  Object.assign(request, { method, url: path, headers: { ...headers, 'content-type': 'application/json' } });
  let status; let value;
  await app.handler(request, { writeHead(code) { status = code; }, end(serialized) { value = JSON.parse(serialized); } });
  return { status, value };
}

function stageInput(input, stage, options) {
  const body = { model: modelsByStage[stage], input: [{ role: 'user', content: input.prompt }], max_output_tokens: 100,
    reasoning: { effort: stage === 'intake' || stage === 'clear-audit' ? 'none' : 'low' } };
  if (stage === 'reasoning' || stage === 'final' || stage === 'direct-answer') {
    body.instructions = behavioralInstructions;
    body.metadata = { arcanos_behavioral_profile: 'arcanos-behavior/v1' };
  }
  if (stage === 'reasoning') body.text = { format: { type: 'json_schema', strict: true,
    name: 'trinity_structured_reasoning', schema: { type: 'object' } } };
  if (stage === 'clear-audit') body.instructions = clearMarker;
  if (options.oversize) body.max_output_tokens = 4_097;
  return body;
}

function fixture(t, options = {}) {
  const target = validateLiveValidationTarget({ version: 'arcanos-live-validation-target/v2', repository: 'pbjustin/Arcanos',
    profile: LIVE_VALIDATION_DAEMON_PROFILE, projectId: LIVE_VALIDATION_PROJECT_ID, environmentId: value(11),
    environmentName: 'live-validation', runtimeServiceId: value(12), publicOrigin: 'https://daemon-offline.up.railway.app',
    limits: LIVE_VALIDATION_DAEMON_LIMITS, models: LIVE_VALIDATION_DAEMON_MODELS, writes: false });
  const sourceCommit = 'c'.repeat(40);
  const buildManifest = { version: 1, repository: target.repository, sourceCommit, role: 'runtime',
    treeSha: 'd'.repeat(40), compiledSha256: 'e'.repeat(64) };
  const identity = { role: 'runtime', sourceCommit, projectId: target.projectId, environmentId: target.environmentId,
    serviceId: target.runtimeServiceId, deploymentId: value(13), buildManifestSha256: validationHash(buildManifest) };
  const headers = { authorization: 'Bearer ' + testToken, 'x-arcanos-source-commit': sourceCommit,
    'x-arcanos-deployment-id': identity.deploymentId };
  const now = () => 100_000;
  const plan = { runId: 'daemon-offline', prNumber: 1618, commitSha: sourceCommit, runtimeDeploymentId: identity.deploymentId,
    profileHash: validationHash(suite), expiresAtMs: now() + target.limits.durationMs, paidAuthorized: true };
  const calls = []; let activeProvider;
  const app = createValidationRuntimeApplication({ target, identity, profileSuites: [suite], buildManifest, testToken, apiKey, now,
    resolveResponseModelIdentity: async () => (body, expected) => body.model === expected ? body.model : undefined,
    resolveReplacementProfileInstructions: async () => behavioralInstructions,
    createProvider: args => activeProvider = createLiveValidationProvider({ ...args, fetchImplementation: async (url, init) => {
      assert.equal(init.redirect, 'error');
      const status = activeProvider.snapshot();
      assert.equal(status.counts.pendingRequests, 1, 'Reserve before every upstream dispatch');
      assert.equal(status.usage.requests, calls.length + 1);
      assert.ok(status.usage.reservedSpendMicroUsd <= 2_000_000);
      if (init.method === 'GET') {
        calls.push('metadata');
        return Response.json({ id: 'gpt-6-luna', object: 'model' });
      }
      assert.equal(String(url), 'https://api.openai.com/v1/responses');
      const body = JSON.parse(init.body);
      assert.equal(body.store, false);
      assert.equal(body.service_tier, 'default');
      calls.push(body.model);
      return Response.json({ status: 'completed', model: body.model, usage: { input_tokens: 30, output_tokens: 10, total_tokens: 40 } });
    } }),
    createCoreAdapter: async ({ provider }) => ({
      async execute(input, expected) {
        if (input.answerMode === 'explained') await provider.fetch('https://api.openai.com/v1/models/gpt-6-luna');
        for (const stage of expected.requiredModelStages) {
          await provider.fetch('https://api.openai.com/v1/responses', { method: 'POST', headers: {
            'x-stainless-retry-count': options.retry ? '1' : '0'
          }, body: JSON.stringify(stageInput(input, stage, options)) });
        }
        return { accepted: true, privateAnswer: answers[Number(input.answerMode === 'explained')], observation: {
          executionPath: 'core-trinity-stateless', durableJobId: null, durableJobStatus: 'not_run', durableWrites: 0,
          answerMode: input.answerMode, elapsedMs: 1, model: 'gpt-6.1-sol', stages: expected.requiredModelStages,
          checks: { authorityModel: true, requiredModelStages: true, [expected.criteria]: true },
          criteriaChecks: Object.fromEntries(liveValidationCoreCriteriaCheckNames(expected.criteria).map(key => [key, true]))
        } };
      }
    })
  });
  t.after(() => app.close());
  const send = (method, path, body) => request(app, method, path, body, headers);
  const getUsage = async () => (await send('GET', '/usage')).value;
  return { calls, send, getUsage, async admit() {
    assert.equal((await send('GET', '/ready')).value.readiness.coreBudget.maxReservedSpendMicroUsd, 343_976);
    assert.equal((await send('POST', '/runs', plan)).status, 200);
    let previous = sanitizeLiveValidationUsage(await getUsage(), { plan, target });
    return async entry => {
      const response = await send('POST', '/acceptance', { runId: plan.runId, caseId: entry.id, input: entry.input });
      assert.equal(response.status, 200);
      const rawUsage = await getUsage();
      const usage = sanitizeLiveValidationUsage(rawUsage, { plan, target });
      const { privateAnswer } = projectLiveValidationCoreCase(response.value, { entry, target,
        usageBefore: previous, usageAfter: usage, rawUsage });
      previous = usage;
      return privateAnswer;
    };
  } };
}

test('daemon operator selection requires PR 1618, the fixed cap, and distinct paid authorization', () => {
  const files = ['--target-file', path.join(root, 'isolated-target.json'),
    '--artifact-attestation-file', path.join(root, 'isolated-attestation.json'),
    '--evidence-dir', path.join(root, 'isolated-evidence')];
  const selection = ['--operator-bootstrap', '--profile', LIVE_VALIDATION_DAEMON_PROFILE, '--pr-number', '1618',
    '--commit-sha', 'c'.repeat(40), '--max-provider-requests', '6', ...files];
  assert.equal(parseLiveValidationControllerArguments(selection).execute, false);
  assert.throws(() => parseLiveValidationControllerArguments([...selection, '--max-spend-micro-usd', '2000001']),
    { code: 'LIVE_VALIDATION_LIMIT_INVALID' });
  assert.throws(() => parseLiveValidationControllerArguments([...selection, '--execute', '--allow-paid-provider']),
    { code: 'LIVE_VALIDATION_DAEMON_PYTHON_REQUIRED' });
  const python = ['--windows-python', path.join(root, 'daemon-python', '.venv', 'Scripts', 'python.exe')];
  assert.throws(() => parseLiveValidationControllerArguments([...selection, ...python, '--execute']),
    { code: 'LIVE_VALIDATION_PAID_AUTHORIZATION_REQUIRED' });
  const wrongPr = selection.map(value => value === '1618' ? '1617' : value);
  assert.throws(() => parseLiveValidationControllerArguments(wrongPr), { code: 'LIVE_VALIDATION_CORE_SELECTION_INVALID' });
});

test('daemon profile keeps the hosted routes closed and bounds five model dispatches', async t => {
  const runtime = fixture(t);
  assert.equal((await runtime.send('POST', '/gpt/arcanos-daemon', {})).status, 401);
  assert.equal((await runtime.send('POST', '/acceptance', {})).status, 403);
  const execute = await runtime.admit();
  assert.equal(await execute(suite.profiles[0]), answers[0]);
  assert.equal(await execute(suite.profiles[1]), answers[1]);
  assert.deepEqual(runtime.calls, ['gpt-6.1-sol', 'metadata', 'gpt-6-luna', 'gpt-6.1-sol', 'gpt-6-luna', 'gpt-6.1-sol']);
  const budget = await runtime.getUsage();
  assert.equal(budget.limits.maxSpendMicroUsd, 2_000_000);
  assert.equal(budget.limits.maxRetries, 0);
  assert.equal(budget.usage.providerCalls, 5);
  assert.ok(budget.usage.reservedSpendMicroUsd <= 343_976 && budget.usage.reservedSpendMicroUsd > 0);
});

for (const options of [{ retry: true }, { oversize: true }]) {
  test('daemon provider guard blocks ' + Object.keys(options)[0] + ' before egress', async t => {
    const runtime = fixture(t, options);
    await runtime.admit();
    const [entry] = suite.profiles;
    const response = await runtime.send('POST', '/acceptance', { runId: 'daemon-offline', caseId: entry.id, input: entry.input });
    assert.equal(response.value.profilePassed, false);
    assert.equal((await runtime.getUsage()).closed, true);
    assert.deepEqual(runtime.calls, []);
  });
}

const windowsPython = process.env.ARCANOS_VALIDATION_WINDOWS_PYTHON;
test('native Windows CLI drives the existing validation runtime through guarded synthetic provider dispatch', {
  skip: !windowsPython, timeout: 90_000
}, async t => {
  const runtime = fixture(t);
  const executeCase = await runtime.admit();
  const driver = resolveLiveValidationDaemonDriver({ root, python: windowsPython });
  const result = await exerciseLiveValidationDaemon({ profiles: suite.profiles, executeCase,
    runDriver: (input, options) => runNativeLiveValidationDaemon(driver, input, options) });
  assert.equal(result.client.recoveredTurns, 1);
  assert.equal(result.transport.continuityVerified, true);
  assert.equal((await runtime.getUsage()).usage.providerCalls, 5);
});

test('native Windows restart displays an accepted job failure and clears only its pending state', {
  skip: !windowsPython, timeout: 90_000
}, async t => {
  let dispatches = 0;
  const suite = readLiveValidationProfiles(root, LIVE_VALIDATION_DAEMON_RESILIENCE_PROFILE);
  const relay = await startLiveValidationDaemonRelay({ profiles: suite.profiles, executeCase: () => {
    dispatches++;
    throw new Error('private validation detail');
  } });
  t.after(relay.close);
  const driver = resolveLiveValidationDaemonDriver({ root, python: windowsPython });
  const client = await runNativeLiveValidationDaemon(driver, relay.input, { includeFailureReceipt: true });
  assert.equal(client.passed, true, client.failureCode);
  for (const field of ['protectedPendingObserved', 'restartObserved', 'terminalFailureDisplayed',
    'pendingCleared', 'gracefulExit']) assert.equal(client[field], true);
  assert.equal(client.asyncDisplayed, false);
  assert.equal(client.recoveredTurns, 0);
  assert.equal(client.directTurns, 0);
  assert.equal(client.unexpectedEgress, 0);
  assert.equal(dispatches, 1);
  const transport = relay.snapshot();
  assert.equal(transport.asyncRequests, 1);
  assert.ok(transport.pendingReads >= 1);
  assert.equal(transport.failedReads, 1);
  assert.equal(transport.completedReads, 0);
});
