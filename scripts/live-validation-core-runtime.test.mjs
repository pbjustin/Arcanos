import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import test from 'node:test';
import OpenAI from 'openai';
import { validationHash } from './live-validation-bootstrap.mjs';
import { createValidationRuntimeApplication } from './start-live-validation-runtime.mjs';
import { createLiveValidationProvider } from './live-validation-provider.mjs';
import { readLiveValidationProfiles } from './live-validation-profiles.mjs';
import { parseLiveValidationControllerArguments, projectLiveValidationCoreCase,
  runLiveValidationController, sanitizeLiveValidationUsage } from './live-validation-controller.mjs';
import { LIVE_VALIDATION_CORE_PROFILE } from './live-validation-core-policy.mjs';
import { LIVE_VALIDATION_PROJECT_ID, validateLiveValidationTarget } from './live-validation-target.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const suite = readLiveValidationProfiles(root, LIVE_VALIDATION_CORE_PROFILE);
const authority = 'ft:gpt-4.1:validation:core:offline';
const fixtureBearer = 'local-core-validation-test-' + 'a'.repeat(32);
const credential = 'sk-unit-test-fixture-' + 'b'.repeat(40);
const commit = 'c'.repeat(40);
const uuid = suffix => '10000000-0000-4000-8000-' + String(suffix).padStart(12, '0');

function mockTarget() {
  return {
    version: 'arcanos-live-validation-target/v2', repository: 'pbjustin/Arcanos',
    profile: LIVE_VALIDATION_CORE_PROFILE, projectId: LIVE_VALIDATION_PROJECT_ID,
    environmentId: uuid(1), environmentName: 'live-validation', runtimeServiceId: uuid(2),
    publicOrigin: 'https://offline-core-validation.up.railway.app', writes: false,
    limits: { maxSpendMicroUsd: 2_000_000, maxRequests: 21, maxWorkflows: 5, durationMs: 600_000 },
    models: [authority, 'gpt-6-luna', 'gpt-6.1-sol'].map(id => ({
      id, inputMicroUsdPerToken: 1, outputMicroUsdPerToken: 2
    }))
  };
}

async function request(app, method, url, body, headers) {
  const stream = Readable.from(body === undefined ? [] : [Buffer.from(JSON.stringify(body))]);
  Object.assign(stream, { method, url, headers: { ...headers, 'content-type': 'application/json' } });
  let status;
  let data;
  await app.handler(stream, { writeHead(value) { status = value; }, end(value) { data = JSON.parse(value); } });
  return { status, data };
}

function fixture(t, { fail = false, leak = false } = {}) {
  const target = validateLiveValidationTarget(mockTarget());
  const identity = { role: 'runtime', sourceCommit: commit, projectId: target.projectId,
    environmentId: target.environmentId, serviceId: target.runtimeServiceId, deploymentId: uuid(3), buildManifestSha256: 'd'.repeat(64) };
  const now = () => 100_000;
  const calls = [];
  const app = createValidationRuntimeApplication({
    target, identity, profiles: suite, buildManifest: {}, testToken: fixtureBearer, apiKey: credential, now,
    resolveResponseModelIdentity: async () => (body, requested) => body.model === requested ? body.model : undefined,
    createProvider: options => createLiveValidationProvider({
      ...options,
      fetchImplementation: async (_url, init) => {
        const body = JSON.parse(init.body);
        calls.push(body.model);
        assert.equal(body.store, false);
        return Response.json({ id: 'offline-response', object: 'response', model: body.model, status: 'completed',
          output: [], usage: { input_tokens: 19, output_tokens: 5, total_tokens: 24 } });
      }
    }),
    createCoreAdapter: async ({ provider }) => {
      const sdk = new OpenAI({ apiKey: 'validation-provider-placeholder', baseURL: 'https://api.openai.com/v1',
        maxRetries: 0, fetch: provider.fetch });
      return {
        async execute(input, expected) {
          const models = input.answerMode === 'direct' ? [authority] : ['gpt-6-luna', 'gpt-6.1-sol', 'gpt-6-luna', authority];
          for (const model of models) await sdk.responses.create({ model, input: input.prompt, max_output_tokens: 100 });
          return {
            accepted: !fail, privateAnswer: leak ? fixtureBearer : 'synthetic output for the private operator only',
            observation: { executionPath: 'core-trinity-stateless', durableJobId: null, durableJobStatus: 'not_run', durableWrites: 0,
              answerMode: input.answerMode, elapsedMs: 1, model: authority, stages: expected.requiredModelStages,
              checks: { authorityModel: true, requiredModelStages: true, [expected.criteria]: !fail } }
          };
        }
      };
    }
  });
  t.after(() => app.close());
  const headers = { authorization: 'Bearer ' + fixtureBearer, 'x-arcanos-source-commit': commit,
    'x-arcanos-deployment-id': identity.deploymentId };
  const plan = { runId: 'offline-core-run', prNumber: 1610, commitSha: commit,
    runtimeDeploymentId: identity.deploymentId, profileHash: validationHash(suite),
    expiresAtMs: now() + target.limits.durationMs, paidAuthorized: true };
  const ready = () => request(app, 'GET', '/ready', undefined, headers);
  const admit = (overrides = {}) => request(app, 'POST', '/runs', { ...plan, ...overrides }, headers);
  const accept = (entry, overrides = {}) => request(app, 'POST', '/acceptance',
    { runId: plan.runId, caseId: entry.id, input: entry.input, ...overrides }, headers);
  const usage = async () => {
    const raw = (await request(app, 'GET', '/usage', undefined, headers)).data;
    return { raw, summary: sanitizeLiveValidationUsage(raw, { plan, target }) };
  };
  return { target, ready, admit, accept, usage, calls };
}

const coreArgs = ['--operator-bootstrap', '--target-file', path.resolve(root, '..', 'target.json'),
    '--artifact-attestation-file', path.resolve(root, '..', 'attest.json'),
    '--evidence-dir', path.resolve(root, '..', 'evidence'), '--pr-number', '1610',
  '--commit-sha', commit, '--profile', LIVE_VALIDATION_CORE_PROFILE, '--max-workflows', '5'];

test('Core operator selection is exact to PR #1610, a SHA, paid flags and five cases', () => {
  const args = coreArgs;
  assert.equal(parseLiveValidationControllerArguments(args).limits.maxWorkflows, 5);
  assert.throws(() => parseLiveValidationControllerArguments(args.filter(arg => arg !== '--operator-bootstrap')),
    { code: 'LIVE_VALIDATION_CORE_SELECTION_INVALID' });
  assert.throws(() => parseLiveValidationControllerArguments(args.map(arg => arg === '1610' ? '1611' : arg)),
    { code: 'LIVE_VALIDATION_CORE_SELECTION_INVALID' });
  assert.throws(() => parseLiveValidationControllerArguments([...args, '--execute']),
    { code: 'LIVE_VALIDATION_PAID_AUTHORIZATION_REQUIRED' });
  assert.throws(() => parseLiveValidationControllerArguments([...args, '--max-spend-micro-usd', '2000001']),
    { code: 'LIVE_VALIDATION_LIMIT_INVALID' });
});

test('protected preflight rejects an existing Gaming target or inadequate Core headroom before external access', async () => {
  const rejectPreflight = (target, code) => {
    const reads = [];
    return assert.rejects(runLiveValidationController([...coreArgs, '--execute', '--allow-paid-provider'], {
      repositoryRoot: root,
      readGitState: () => ({ clean: true, repository: 'pbjustin/Arcanos', head: commit }),
      readOperatorFile(file) {
        reads.push(path.basename(file));
        assert.deepEqual(reads, ['target.json']);
        return JSON.stringify(target);
      },
      createGitHubApi: () => assert.fail('target admission must precede GitHub'),
      createRailwayApi: () => assert.fail('target admission must precede Railway')
    }), { code });
  };
  const { profile, ...gamingTarget } = mockTarget();
  gamingTarget.limits.maxWorkflows = 2;
  await rejectPreflight(gamingTarget, 'LIVE_VALIDATION_PROFILE_TARGET_MISMATCH');
  const coreTarget = mockTarget();
  coreTarget.limits.maxSpendMicroUsd = 1;
  await rejectPreflight(coreTarget, 'LIVE_VALIDATION_CORE_BUDGET_INSUFFICIENT');
});

test('the real guard binds five ordered Core fixtures and reconciles private evidence against provider usage', async t => {
  const f = fixture(t);
  assert.equal((await f.admit()).status, 403);
  const ready = await f.ready();
  assert.equal(ready.data.readiness.targetHash, validationHash(f.target));
  assert.equal(ready.data.readiness.coreBudget.providerCalls, 17);
  assert.equal(ready.data.readiness.durableWritesEnabled, false);
  assert.equal((await f.admit({ prNumber: 1611 })).status, 403);
  assert.equal((await f.admit()).status, 200);
  assert.equal((await f.accept(suite.profiles[1])).status, 403);
  assert.equal((await f.accept(suite.profiles[0], { input: { ...suite.profiles[0].input, prompt: 'other' } })).status, 403);
  assert.equal(f.calls.length, 0);

  let previous = (await f.usage()).summary;
  for (const entry of suite.profiles) {
    const result = await f.accept(entry);
    assert.equal(result.status, 200);
    assert.equal(result.data.profilePassed, true);
    const { raw, summary } = await f.usage();
    const project = rawUsage => projectLiveValidationCoreCase(result.data, { entry, target: f.target,
      usageBefore: previous, usageAfter: summary, rawUsage, secrets: [fixtureBearer, credential] });
    const { privateAnswer, ...receipt } = project(raw);
    assert.equal(receipt.observation.durableJobId, null);
    assert.equal(receipt.providerStages.at(-1).actualModel, authority);
    assert.equal(receipt.actualUsage.observedSpendMicroUsd, 29 * entry.expected.requiredModelStages.length);
    assert.equal(JSON.stringify(receipt).includes(privateAnswer), false);
    const tampered = structuredClone(raw);
    tampered.stages.find(stage => stage.caseId === entry.id).actualModel = null;
    assert.throws(() => project(tampered), { code: 'LIVE_VALIDATION_CORE_PROVIDER_EVIDENCE_FAILED' });
    previous = summary;
  }
  assert.equal(previous.workflows, 5);
  assert.equal(previous.providerCalls, 17);
  assert.equal(f.calls.length, 17);
  assert.equal((await f.accept(suite.profiles[0])).status, 403);
  assert.equal((await f.admit()).status, 403);
});

test('failed Core semantics or a secret in the private answer close the guard', async t => {
  for (const overrides of [{ fail: true }, { leak: true }]) {
    const f = fixture(t, overrides);
    await f.ready();
    assert.equal((await f.admit()).status, 200);
    const result = await f.accept(suite.profiles[0]);
    assert.equal(result.status, overrides.leak ? 403 : 200);
    assert.equal(result.data.privateAnswer, undefined);
    assert.equal((await f.accept(suite.profiles[1])).status, 403);
    assert.equal((await f.usage()).summary.status, 'stopped');
    assert.equal(f.calls.length, 4);
  }
});
