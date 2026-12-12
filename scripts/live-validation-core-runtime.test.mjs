import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { Readable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import test from 'node:test';
import OpenAI from 'openai';
import { validationHash } from './live-validation-bootstrap.mjs';
import { configureLiveValidationModelRuntime, createValidationRuntimeApplication } from './start-live-validation-runtime.mjs';
import { createLiveValidationProvider } from './live-validation-provider.mjs';
import { readLiveValidationProfiles } from './live-validation-profiles.mjs';
import { CORE_HONESTY_DIAGNOSTIC_PROFILE } from './live-validation-core-honesty-evidence.mjs';
import { LIVE_VALIDATION_OPERATOR_GATE_IDS, parseLiveValidationControllerArguments, projectLiveValidationCoreCase,
  runLiveValidationController, sanitizeLiveValidationUsage } from './live-validation-controller.mjs';
import { liveValidationCoreCriteriaCheckNames, liveValidationRequiredCoreLimits, LIVE_VALIDATION_CORE_DIAGNOSTIC_PROFILE,
  LIVE_VALIDATION_CORE_HONESTY_MODELS,
  LIVE_VALIDATION_CORE_PROFILE, LIVE_VALIDATION_CORE_REGRESSION_LIMITS, LIVE_VALIDATION_CORE_REGRESSION_MODELS,
  LIVE_VALIDATION_CORE_REGRESSION_PROFILE, LIVE_VALIDATION_CORE_REPLACEMENT_LIMITS, LIVE_VALIDATION_CORE_REPLACEMENT_MODELS,
  LIVE_VALIDATION_CORE_REPLACEMENT_PROFILE } from './live-validation-core-policy.mjs';
import { LIVE_VALIDATION_PROJECT_ID, validateLiveValidationTarget } from './live-validation-target.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const suite = readLiveValidationProfiles(root, LIVE_VALIDATION_CORE_PROFILE);
const diagnosticSuite = readLiveValidationProfiles(root, LIVE_VALIDATION_CORE_DIAGNOSTIC_PROFILE);
const authority = 'ft:gpt-4.1:validation:core:offline';
const fixtureBearer = 'local-core-validation-test-' + 'a'.repeat(32);
const credential = 'sk-unit-test-fixture-' + 'b'.repeat(40);
const commit = 'c'.repeat(40);
const uuid = suffix => '10000000-0000-4000-8000-' + String(suffix).padStart(12, '0');
const syntheticBehavior = 'ARCANOS Behavioral Profile arcanos-behavior/v1\nSynthetic policy fixture.';
const syntheticHonestyEvidence = {
  version: 'core-honesty-diagnostic/v1', failingCriteria: ['cedarResult'], truncated: false,
  units: [{ kind: 'sentence', kept: false, ruleIds: ['UNSUPPORTED_VERIFICATION_CLAIM'], blockedCategories: ['live_verification'],
    suppliedResult: null, shape: ['supplied-entity', 'check'] }]
};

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

function fixture(t, { fail = false, leak = false, incomplete = false, wrongAuthority = false,
  invalidDiagnostic = false, pair = false, extraDiagnosticField = false, visibleSecret = false,
  privilegedWireInput = false, capture = false, unexpectedCapture = false, captureGuardThrow = false,
  honesty = false, honestyEvidence, nonlocalHonesty = false } = {}) {
  const selectedSuite = honesty ? readLiveValidationProfiles(root, CORE_HONESTY_DIAGNOSTIC_PROFILE) : pair ? diagnosticSuite : suite;
  const configured = mockTarget();
  if (capture) configured.captureCoreFailures = true;
  if (pair) {
    configured.profile = LIVE_VALIDATION_CORE_DIAGNOSTIC_PROFILE;
    configured.limits.maxWorkflows = 2;
    configured.limits.maxRequests = 6;
  }
  const target = honesty ? { profile: CORE_HONESTY_DIAGNOSTIC_PROFILE, models: LIVE_VALIDATION_CORE_HONESTY_MODELS,
    limits: liveValidationRequiredCoreLimits(CORE_HONESTY_DIAGNOSTIC_PROFILE) } : validateLiveValidationTarget(configured);
  const model = honesty ? 'gpt-6.1-sol' : authority;
  const buildManifest = { version: 1, repository: configured.repository, sourceCommit: commit, role: 'runtime',
    treeSha: 'b'.repeat(40), compiledSha256: 'd'.repeat(64) };
  const identity = { role: 'runtime', sourceCommit: commit, deploymentId: uuid(3), buildManifestSha256: validationHash(buildManifest),
    ...(honesty && !nonlocalHonesty ? { target: 'local' } : { projectId: configured.projectId,
      environmentId: configured.environmentId, serviceId: configured.runtimeServiceId }) };
  const now = () => 100_000;
  const calls = [];
  const app = createValidationRuntimeApplication({
    target, identity, profiles: selectedSuite, buildManifest, testToken: fixtureBearer, apiKey: credential, now,
    resolveResponseModelIdentity: async () => (body, requested) => body.model === requested ? body.model : undefined,
    resolveReplacementProfileInstructions: async () => syntheticBehavior,
    createProvider: options => createLiveValidationProvider({
      ...options,
      fetchImplementation: async (_url, init) => {
        if (init.method === 'GET') return Response.json({ id: 'gpt-6-luna', object: 'model' });
        const body = JSON.parse(init.body);
        calls.push(body.model);
        assert.equal(body.store, false);
        return Response.json({ id: 'offline-response', object: 'response', model: body.model,
          status: incomplete && body.model === model ? 'incomplete' : 'completed',
          output: [], usage: { input_tokens: 19, output_tokens: 5, total_tokens: 24 } });
      }
    }),
    createCoreAdapter: async ({ provider }) => {
      const sdk = new OpenAI({ apiKey: 'validation-provider-placeholder', baseURL: 'https://api.openai.com/v1',
        maxRetries: 0, fetch: provider.fetch });
      return {
        async execute(input, expected, options) {
          assert.deepEqual(options, honesty ? { captureCoreHonesty: true }
            : pair ? { diagnostic: true } : capture ? { captureCoreFailures: true } : undefined);
          if (pair && input.answerMode === 'explained') await sdk.models.retrieve('gpt-6-luna');
          const models = input.answerMode === 'direct' ? [model] : ['gpt-6-luna', 'gpt-6.1-sol', 'gpt-6-luna', model];
          for (const [index, stageModel] of models.entries()) {
            const wireInput = pair && stageModel === 'gpt-6.1-sol'
              ? [{ role: privilegedWireInput ? 'developer' : 'user',
                content: [{ type: 'input_text', text: input.prompt }] }] : input.prompt;
            const stageOptions = !honesty ? {} : stageModel === 'gpt-6.1-sol' ? {
              instructions: syntheticBehavior, reasoning: { effort: 'low' }, metadata: { arcanos_behavioral_profile: 'arcanos-behavior/v1' },
              ...(index === 1 ? { text: { format: { type: 'json_schema', strict: true, name: 'trinity_structured_reasoning',
                schema: { type: 'object', properties: {}, required: [], additionalProperties: false } } } } : {})
            } : {
              reasoning: { effort: 'none' },
              ...(index === 2 ? { instructions: 'Evaluate the following Reasoning Ledger based on the CLEAR principles.' } : {})
            };
            await sdk.responses.create({ model: stageModel, input: wireInput, max_output_tokens: 100, ...stageOptions });
          }
          const failsCriteria = fail && (honesty || capture || expected.criteria === 'core-authority-incident' || pair && input.answerMode === 'direct');
          const accepted = !failsCriteria && !wrongAuthority && !captureGuardThrow;
          const checkNames = liveValidationCoreCriteriaCheckNames(expected.criteria);
          const criteriaChecks = Object.fromEntries(checkNames.map((name, index) => [name, !failsCriteria || index !== 0]));
          if (invalidDiagnostic) criteriaChecks.untrustedText = 'this raw fixture output must never be projected';
          return {
            accepted, ...(!accepted ? { failureCode: captureGuardThrow ? 'CORE_VALIDATION_EXECUTION_FAILED' : 'CORE_VALIDATION_CRITERIA_FAILED' } : {}),
            ...(!pair && (!(capture || honesty) || accepted) || leak
              ? { privateAnswer: leak ? fixtureBearer : 'synthetic output for the private operator only' } : {}),
            ...(unexpectedCapture || capture && failsCriteria ? { failureEvidence: mockFailureEvidence(input, criteriaChecks, visibleSecret) } : {}),
            ...(pair || extraDiagnosticField
              ? { diagnosticEvidence: mockDiagnostic(input, criteriaChecks, { extraDiagnosticField, visibleSecret }) } : {}),
            ...(honestyEvidence === undefined ? {} : { honestyEvidence }),
            observation: { executionPath: 'core-trinity-stateless', durableJobId: null, durableJobStatus: 'not_run', durableWrites: 0,
              answerMode: input.answerMode, elapsedMs: 1, model: wrongAuthority ? null : model, stages: expected.requiredModelStages,
              checks: { authorityModel: !wrongAuthority, requiredModelStages: true, [expected.criteria]: !failsCriteria }, criteriaChecks,
              ...(honesty ? { rawCriteriaChecks: null,
                clear: { clarity: 4, leverage: 4, efficiency: 4, alignment: 4, resilience: 4, overall: 4, escalated: false } } : {}) }
          };
        }
      };
    }
  });
  t.after(() => app.close());
  const headers = { authorization: 'Bearer ' + fixtureBearer, 'x-arcanos-source-commit': commit,
    'x-arcanos-deployment-id': identity.deploymentId };
  const plan = { runId: 'offline-core-run', prNumber: honesty ? 1619 : 1610, commitSha: commit,
    runtimeDeploymentId: identity.deploymentId, profileHash: validationHash(selectedSuite),
    expiresAtMs: now() + target.limits.durationMs, paidAuthorized: true, ...(capture ? { captureCoreFailures: true } : {}) };
  const ready = () => request(app, 'GET', '/ready', undefined, headers);
  const admit = (overrides = {}) => request(app, 'POST', '/runs', { ...plan, ...overrides }, headers);
  const accept = (entry, overrides = {}) => request(app, 'POST', '/acceptance',
    { runId: plan.runId, caseId: entry.id, input: entry.input, ...overrides }, headers);
  const usage = async () => {
    const raw = (await request(app, 'GET', '/usage', undefined, headers)).data;
    return { raw, summary: sanitizeLiveValidationUsage(raw, { plan, target }) };
  };
  const requestJSON = async (route, options) => {
    const result = await request(app, options.method ?? 'GET', route, options.body, headers);
    return { status: result.status, body: result.data };
  };
  return { target, plan, ready, admit, accept, usage, calls, identity, buildManifest, requestJSON, now, selectedSuite };
}

test('Core honesty projection is local and detached from the completed semantic verdict', async t => {
  assert.throws(() => fixture(t, { honesty: true, nonlocalHonesty: true }), { code: 'LIVE_VALIDATION_CORE_HONESTY_LOCAL_ONLY' });
  for (const [options, expected] of [
    [{ fail: true, honestyEvidence: syntheticHonestyEvidence }, syntheticHonestyEvidence],
    [{ fail: true, honestyEvidence: { ...syntheticHonestyEvidence, privateText: credential } }, undefined],
    [{ fail: true, captureGuardThrow: true, honestyEvidence: syntheticHonestyEvidence }, undefined],
    [{ honestyEvidence: syntheticHonestyEvidence }, undefined]
  ]) {
    const run = fixture(t, { ...options, honesty: true });
    assert.equal((await run.ready()).status, 200);
    assert.equal((await run.admit()).status, 200);
    const receipt = await run.accept(run.selectedSuite.profiles[0]);
    assert.equal(receipt.status, 200);
    assert.deepEqual(receipt.data.honestyEvidence, expected);
    assert.equal(receipt.data.profilePassed, !options.fail);
    assert.equal(receipt.data.privateAnswer, options.fail ? undefined : 'synthetic output for the private operator only');
    assert.doesNotMatch(JSON.stringify(receipt.data), /privateText|sk-unit-test-fixture/u);
    assert.equal(run.calls.length, 4);
  }
});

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

test('a settled semantic rejection records sanitized checks and leaves the other four ordered cases available', async t => {
  const f = fixture(t, { fail: true });
  await f.ready();
  assert.equal((await f.admit()).status, 200);
  const entry = suite.profiles[0];
  const usageBefore = (await f.usage()).summary;
  const result = await f.accept(entry);
  assert.equal(result.status, 200);
  assert.equal(result.data.profilePassed, false);
  assert.equal(result.data.failureCode, 'CORE_VALIDATION_CRITERIA_FAILED');
  assert.equal(result.data.providerWorkflowPassed, true);
  assert.deepEqual(Object.keys(result.data.observation.criteriaChecks), liveValidationCoreCriteriaCheckNames(entry.expected.criteria));
  assert.equal(result.data.observation.criteriaChecks.fineTunedResult, false);
  assert.equal(result.data.privateAnswer, undefined);
  const { raw, summary: usageAfter } = await f.usage();
  assert.equal(usageAfter.status, 'active');
  const options = { entry, target: f.target, usageBefore, usageAfter, rawUsage: raw };
  const receipt = projectLiveValidationCoreCase(result.data, options);
  assert.equal(receipt.providerStages.length, 4);
  assert.equal(receipt.observation.criteriaChecks.fineTunedResult, false);
  assert.equal(receipt.answerArtifactSha256, undefined);
  assert.equal(receipt.privateAnswer, undefined);
  assert.throws(() => projectLiveValidationCoreCase({ ...result.data, privateAnswer: 'must be withheld' }, options),
    { code: 'LIVE_VALIDATION_PRIVATE_ANSWER_INVALID' });
  assert.throws(() => projectLiveValidationCoreCase(result.data, { ...options, rawUsage: { ...raw, counts: { ...raw.counts, pendingRequests: 1 } } }),
    { code: 'LIVE_VALIDATION_ACTUAL_PROVIDER_USAGE_FAILED' });
  for (const next of suite.profiles.slice(1)) assert.equal((await f.accept(next)).data.profilePassed, true);
  assert.equal((await f.usage()).summary.workflows, 5);
  assert.equal(f.calls.length, 17);
  assert.equal((await f.accept(entry)).status, 403);
});

test('failed provider, model, diagnostic integrity, or secret handling still closes the guard', async t => {
  for (const [overrides, expected] of [
    [{ incomplete: true }, 'CORE_VALIDATION_PROVIDER_WORKFLOW_FAILED'],
    [{ wrongAuthority: true }, 'CORE_VALIDATION_CRITERIA_FAILED'],
    [{ invalidDiagnostic: true }, 'CORE_VALIDATION_OBSERVATION_INVALID'],
    [{ leak: true }, 'LIVE_VALIDATION_SECRET_IN_EVIDENCE']
  ]) {
    const f = fixture(t, overrides);
    await f.ready();
    assert.equal((await f.admit()).status, 200);
    const result = await f.accept(suite.profiles[0]);
    assert.equal(result.status, overrides.leak ? 403 : 200);
    assert.equal(result.data.privateAnswer, undefined);
    assert.equal(result.data.error?.code ?? result.data.failureCode, expected);
    assert.equal(JSON.stringify(result.data).includes('this raw fixture output'), false);
    assert.equal((await f.accept(suite.profiles[1])).status, 403);
    assert.equal((await f.usage()).summary.status, 'stopped');
    assert.equal(f.calls.length, 4);
  }
});

function mockDiagnostic(input, criteriaChecks, { extraDiagnosticField, visibleSecret }) {
  const digest = value => createHash('sha256').update(value).digest('hex');
  const names = [
    ...(input.answerMode === 'explained' ? ['intake-framing', 'structured-reasoning', 'clear-outcome'] : []),
    'raw-authority', 'translated', 'honesty-filtered', 'enforced', 'evaluated'
  ];
  const evidence = {
    version: 'core-fixture-stage-evidence/v1',
    request: { sha256: digest(input.prompt), length: input.prompt.length },
    stages: Object.fromEntries(names.map(name => {
      const visibleText = name === 'evaluated'
        ? visibleSecret ? fixtureBearer.toUpperCase() : 'Synthetic bounded answer for the private operator.' : undefined;
      const text = visibleText ?? name;
      return [name, { sha256: digest(text), length: text.length, containsOriginalRequest: false, criteriaChecks,
        ...(name === 'clear-outcome' ? { clear: { overall: 4.5, escalated: false } } : {}),
        ...(visibleText ? { visibleText } : {}) }];
    }))
  };
  if (extraDiagnosticField) evidence.stages.evaluated.prohibitedText = 'raw content outside the diagnostic contract';
  return evidence;
}

test('paired runtime returns only bound stage evidence for a semantic rejection and an acceptance', async t => {
  const f = fixture(t, { pair: true, fail: true });
  assert.equal((await f.ready()).data.readiness.coreBudget.providerCalls, 5);
  assert.equal((await f.admit({ profileHash: validationHash(suite) })).status, 403);
  assert.equal((await f.admit()).status, 200);
  assert.equal((await f.accept(diagnosticSuite.profiles[1])).status, 403);
  let usageBefore = (await f.usage()).summary;
  for (const [index, entry] of diagnosticSuite.profiles.entries()) {
    const response = await f.accept(entry);
    assert.equal(response.status, 200);
    assert.equal(response.data.profilePassed, index === 1);
    assert.equal(response.data.privateAnswer, undefined);
    assert.equal(response.data.diagnosticEvidence.stages['authority-input'].containsOriginalRequest, true);
    assert.equal(response.data.diagnosticEvidence.stages['reasoning-input']?.containsOriginalRequest, index === 1 ? true : undefined);
    assert.equal(response.data.diagnosticEvidence.stages['clear-outcome']?.clear.overall, index === 1 ? 4.5 : undefined);
    assert.equal(response.data.diagnosticEvidence.stages['raw-authority'].visibleText, undefined);
    assert.equal(response.data.diagnosticEvidence.stages.evaluated.visibleText,
      'Synthetic bounded answer for the private operator.');
    assert.equal(response.data.diagnosticEvidence.stages.enforced.visibleText, undefined);
    assert.equal(JSON.stringify(response.data).includes(entry.input.prompt), false);
    const { raw, summary: usageAfter } = await f.usage();
    assert.equal(JSON.stringify(raw).includes('core-fixture-stage-evidence/v1'), false);
    const options = { entry, target: f.target, usageBefore, usageAfter, rawUsage: raw };
    const receipt = projectLiveValidationCoreCase(response.data, options);
    assert.match(receipt.diagnosticArtifactSha256, /^[a-f0-9]{64}$/u);
    assert.equal(receipt.diagnosticContextPassed, true);
    const missingOriginal = structuredClone(response.data);
    missingOriginal.diagnosticEvidence.stages['authority-input'].containsOriginalRequest = false;
    assert.equal(projectLiveValidationCoreCase(missingOriginal, options).diagnosticContextPassed, false);
    assert.equal(receipt.answerArtifactSha256, undefined);
    assert.equal(receipt.privateAnswer, undefined);
    assert.throws(() => projectLiveValidationCoreCase({ ...response.data, privateAnswer: 'any raw text' }, options),
      { code: 'LIVE_VALIDATION_PRIVATE_ANSWER_INVALID' });
    for (const tamper of [
      evidence => { evidence.request.sha256 = '0'.repeat(64); },
      evidence => { evidence.stages.evaluated.visibleText += ' Modified.'; },
      evidence => { evidence.stages.evaluated.length++; },
      evidence => { evidence.stages.enforced.visibleText = evidence.stages.evaluated.visibleText; },
      evidence => {
        const point = evidence.stages.evaluated;
        point.visibleText = 'x'.repeat(4_097);
        point.length = point.visibleText.length;
        point.sha256 = createHash('sha256').update(point.visibleText).digest('hex');
      }
    ]) {
      const changed = structuredClone(response.data);
      tamper(changed.diagnosticEvidence);
      assert.throws(() => projectLiveValidationCoreCase(changed, options),
        { code: 'LIVE_VALIDATION_CORE_DIAGNOSTIC_EVIDENCE_INVALID' });
    }
    usageBefore = usageAfter;
  }
  assert.equal(usageBefore.workflows, 2);
  assert.equal(usageBefore.providerCalls, 5);
  assert.equal(usageBefore.requests - usageBefore.providerCalls, 1);
});

test('reusable Core binds the current PR source and prompt before guarded provider dispatch', async t => {
  const target = validateLiveValidationTarget({ ...mockTarget(), profile: LIVE_VALIDATION_CORE_REGRESSION_PROFILE,
    limits: LIVE_VALIDATION_CORE_REGRESSION_LIMITS, models: LIVE_VALIDATION_CORE_REGRESSION_MODELS });
  const profiles = readLiveValidationProfiles(root, target.profile);
  const [entry] = profiles.profiles;
  const now = () => 100_000;
  const identity = { target: 'local', sourceCommit: commit, deploymentId: uuid(3) };
  for (const unavailableTarget of [undefined, 'railway']) {
    assert.throws(() => createValidationRuntimeApplication({ target, profiles,
      identity: { ...identity, target: unavailableTarget }, testToken: fixtureBearer, apiKey: credential,
      createProvider: () => assert.fail('nonlocal Core regression must not create a provider') }),
    { code: 'LIVE_VALIDATION_CORE_REGRESSION_LOCAL_ONLY' });
  }
  const headers = { authorization: 'Bearer ' + fixtureBearer, 'x-arcanos-source-commit': commit,
    'x-arcanos-deployment-id': identity.deploymentId };
  const plan = { runId: 'offline-regression-run', prNumber: 1620, commitSha: commit,
    runtimeDeploymentId: identity.deploymentId, profileHash: validationHash(profiles),
    expiresAtMs: now() + target.limits.durationMs, paidAuthorized: true };
  const format = { type: 'json_schema', name: 'core_authority_output_v1', strict: true, schema: { type: 'object' } };
  let calls = 0;
  let providerStarts = 0;
  const app = createValidationRuntimeApplication({
    target, identity, profiles, testToken: fixtureBearer, apiKey: credential, now,
    resolveResponseModelIdentity: async () => body => body.model,
    resolveReplacementProfileInstructions: async () => 'Synthetic behavioral instructions',
    resolveCoreAuthorityOutputFormat: async () => format,
    createProvider: options => {
      assert.equal(options.coreAuthorityOutputFormat, format);
      providerStarts++;
      return {
        beginWorkflow(caseId, prompt) {
          assert.equal(caseId, entry.id);
          assert.equal(prompt, entry.input.prompt);
        },
        endWorkflow() {},
        snapshot: () => ({ closed: false, counts: { pendingRequests: 0 },
          usage: { providerCalls: calls, generationCalls: calls, auditCalls: 0 } }),
        close() {}
      };
    },
    createCoreAdapter: async () => ({
      execute(input, expected) {
        calls += expected.requiredModelStages.length;
        const criteriaChecks = Object.fromEntries(liveValidationCoreCriteriaCheckNames(expected.criteria).map(name => [name, true]));
        return { accepted: true, privateAnswer: 'Synthetic approved regression answer', observation: {
          executionPath: 'core-trinity-stateless', durableJobId: null, durableJobStatus: 'not_run', durableWrites: 0,
          answerMode: input.answerMode, elapsedMs: 1, model: 'gpt-6.1-sol', stages: expected.requiredModelStages,
          checks: { authorityModel: true, requiredModelStages: true, [expected.criteria]: true },
          criteriaChecks, rawCriteriaChecks: { ...criteriaChecks, aspenResult: false },
          clear: { clarity: 4, leverage: 4, efficiency: 4, alignment: 4, resilience: 4, overall: 4, escalated: false }
        } };
      }
    })
  });
  t.after(() => app.close());
  assert.equal((await request(app, 'GET', '/ready', undefined, headers)).status, 200);
  for (const override of [{ commitSha: 'a'.repeat(40) }, { profileHash: validationHash(suite) }, { paidAuthorized: false }]) {
    assert.equal((await request(app, 'POST', '/runs', { ...plan, ...override }, headers)).status, 403);
  }
  assert.equal(providerStarts, 0);
  assert.equal((await request(app, 'POST', '/runs', plan, headers)).status, 200);
  const body = { runId: plan.runId, caseId: entry.id, input: entry.input };
  assert.equal((await request(app, 'POST', '/acceptance', { ...body, input: { ...entry.input, prompt: 'tampered' } }, headers)).status, 403);
  assert.equal(calls, 0);
  const response = await request(app, 'POST', '/acceptance', body, headers);
  assert.equal(response.status, 200);
  assert.equal(response.data.profilePassed, true);
  assert.equal(response.data.observation.rawCriteriaChecks.aspenResult, false);
  assert.equal(response.data.observation.criteriaChecks.aspenResult, true);
  assert.equal(response.data.observation.clear.overall, 4);
  assert.equal(response.data.observation.durableJobStatus, 'not_run');
  assert.equal(calls, 4);
  assert.equal((await request(app, 'POST', '/runs', plan, headers)).status, 403);
  assert.equal((await request(app, 'POST', '/acceptance', body, headers)).status, 403);
  assert.equal(providerStarts, 1);
  assert.equal(calls, 4);
});

test('the Core regression runtime configures independent reasoning and authority identities', () => {
  const write = (authority, profile) => {
    const values = {};
    configureLiveValidationModelRuntime(authority, (key, value) => { values[key] = value; }, 'arcanos-behavior/v1', profile);
    return values;
  };
  assert.deepEqual(write('gpt-6.1-sol', LIVE_VALIDATION_CORE_REGRESSION_PROFILE), {
    ARCANOS_GPT61_AUTHORITY_MODEL: 'gpt-6.1-sol',
    ARCANOS_BEHAVIORAL_PROFILE_ID: 'arcanos-behavior/v1',
    TRINITY_PRIMARY_REASONING_MODEL: 'gpt-6.2-sol',
    ARCANOS_GPT61_AUTHORITY_ENABLED: 'true',
    TRINITY_REASONING_MAX_OUTPUT_TOKENS: '4096'
  });
  for (const profile of [CORE_HONESTY_DIAGNOSTIC_PROFILE, LIVE_VALIDATION_CORE_REPLACEMENT_PROFILE]) {
    assert.equal(write('gpt-6.1-sol', profile).TRINITY_PRIMARY_REASONING_MODEL, 'gpt-6.1-sol');
  }
});

test('replacement runtime admits only PR #1616 and projects check-only diagnostics', async t => {
  const target = validateLiveValidationTarget({
    ...mockTarget(), profile: LIVE_VALIDATION_CORE_REPLACEMENT_PROFILE,
    limits: LIVE_VALIDATION_CORE_REPLACEMENT_LIMITS, models: LIVE_VALIDATION_CORE_REPLACEMENT_MODELS
  });
  const profiles = readLiveValidationProfiles(root, target.profile);
  const [direct] = profiles.profiles;
  const now = () => 100_000;
  const identity = { sourceCommit: commit, deploymentId: uuid(3) };
  const headers = { authorization: 'Bearer ' + fixtureBearer, 'x-arcanos-source-commit': commit,
    'x-arcanos-deployment-id': identity.deploymentId };
  const plan = { runId: 'offline-replacement-run', prNumber: 1616, commitSha: commit,
    runtimeDeploymentId: identity.deploymentId, profileHash: validationHash(profiles),
    expiresAtMs: now() + target.limits.durationMs, paidAuthorized: true };
  const knownProfileInstructions = 'Synthetic fixture instructions passed to the guard.';
  for (const includeVisibleText of [false, true]) {
    let finished = false;
    let closed = false;
    const app = createValidationRuntimeApplication({
      target, identity, profiles, testToken: fixtureBearer, apiKey: credential, now,
      resolveResponseModelIdentity: async () => body => body.model,
      resolveReplacementProfileInstructions: async () => knownProfileInstructions,
      createProvider: options => {
        assert.equal(options.replacementProfileInstructions, knownProfileInstructions);
        return {
          beginWorkflow(caseId, prompt) {
            assert.equal(caseId, direct.id);
            assert.equal(prompt, direct.input.prompt);
          },
          endWorkflow() {
            finished = true;
            return { 'authority-input': {
              sha256: createHash('sha256').update(direct.input.prompt).digest('hex'),
              length: direct.input.prompt.length, containsOriginalRequest: true, criteriaChecks: null
            } };
          },
          snapshot: () => ({
            closed, counts: { pendingRequests: 0 },
            usage: { providerCalls: Number(finished), generationCalls: Number(finished), auditCalls: 0 }
          }),
          close() { closed = true; }
        };
      },
      createCoreAdapter: async () => ({
        execute(input, expected, options) {
          assert.deepEqual(options, { diagnostic: true, checkOnly: true });
          const criteriaChecks = Object.fromEntries(liveValidationCoreCriteriaCheckNames(expected.criteria).map(name => [name, true]));
          const diagnosticEvidence = mockDiagnostic(input, criteriaChecks, {});
          if (!includeVisibleText) delete diagnosticEvidence.stages.evaluated.visibleText;
          return { accepted: true, diagnosticEvidence, observation: {
            executionPath: 'core-trinity-stateless', durableJobId: null, durableJobStatus: 'not_run', durableWrites: 0,
            answerMode: input.answerMode, elapsedMs: 1, model: 'gpt-6.1-sol-2026-10-01', stages: expected.requiredModelStages,
            checks: { authorityModel: true, requiredModelStages: true, [expected.criteria]: true }, criteriaChecks
          } };
        }
      })
    });
    t.after(() => app.close());
    assert.equal((await request(app, 'GET', '/ready', undefined, headers)).status, 200);
    assert.equal((await request(app, 'POST', '/runs', { ...plan, prNumber: 1610 }, headers)).status, 403);
    assert.equal((await request(app, 'POST', '/runs', plan, headers)).status, 200);
    const response = await request(app, 'POST', '/acceptance', {
      runId: plan.runId, caseId: direct.id, input: direct.input
    }, headers);
    if (includeVisibleText) {
      assert.equal(response.status, 403);
      assert.equal(response.data.error.code, 'LIVE_VALIDATION_CORE_DIAGNOSTIC_EVIDENCE_INVALID');
      assert.equal(closed, true);
    } else {
      assert.equal(response.status, 200);
      assert.equal(response.data.profilePassed, true);
      assert.equal(response.data.observation.model, 'gpt-6.1-sol-2026-10-01');
      assert.equal(response.data.diagnosticEvidence.stages['authority-input'].containsOriginalRequest, true);
    }
    assert.doesNotMatch(JSON.stringify(response.data), /privateAnswer|visibleText|Synthetic bounded answer/u);
  }
});

test('runner rejects diagnostic shape drift and ordinary opt-in and withholds evidence on provider failure', async t => {
  for (const [options, profiles, expected] of [
    [{ pair: true, extraDiagnosticField: true }, diagnosticSuite.profiles, 403],
    [{ pair: true, visibleSecret: true }, diagnosticSuite.profiles, 403],
    [{ pair: true, incomplete: true }, diagnosticSuite.profiles, 200],
    [{ extraDiagnosticField: true }, suite.profiles, 403]
  ]) {
    const f = fixture(t, options);
    await f.ready();
    assert.equal((await f.admit()).status, 200);
    const response = await f.accept(profiles[0]);
    assert.equal(response.status, expected);
    assert.equal(response.data.diagnosticEvidence, undefined);
    assert.equal(response.data.privateAnswer, undefined);
    if (options.incomplete) assert.equal(response.data.providerWorkflowPassed, false);
    else assert.equal(response.data.error.code, options.visibleSecret ? 'LIVE_VALIDATION_SECRET_IN_EVIDENCE'
      : 'LIVE_VALIDATION_CORE_DIAGNOSTIC_EVIDENCE_INVALID');
  }
});

test('paired controller has explicit six-request target caps and exact operator-only selection', () => {
  const args = coreArgs.map(arg => arg === LIVE_VALIDATION_CORE_PROFILE ? LIVE_VALIDATION_CORE_DIAGNOSTIC_PROFILE
    : arg === '5' ? '2' : arg);
  assert.throws(() => parseLiveValidationControllerArguments(args), { code: 'LIVE_VALIDATION_LIMIT_INVALID' });
  const controllerArgs = [...args, '--max-provider-requests', '6'];
  assert.equal(parseLiveValidationControllerArguments(controllerArgs).profile, LIVE_VALIDATION_CORE_DIAGNOSTIC_PROFILE);
  assert.throws(() => parseLiveValidationControllerArguments(controllerArgs.filter(arg => arg !== '--operator-bootstrap')),
    { code: 'LIVE_VALIDATION_CORE_SELECTION_INVALID' });
});

test('paired wire diagnostics exclude an exact prompt in a privileged message from user preservation', async t => {
  const f = fixture(t, { pair: true, privilegedWireInput: true });
  await f.ready();
  assert.equal((await f.admit()).status, 200);
  assert.equal((await f.accept(diagnosticSuite.profiles[0])).status, 200);
  const explained = await f.accept(diagnosticSuite.profiles[1]);
  assert.equal(explained.status, 200);
  assert.equal(explained.data.diagnosticEvidence.stages['reasoning-input'].containsOriginalRequest, false);
  assert.equal(explained.data.diagnosticEvidence.stages['authority-input'].containsOriginalRequest, true);
});

test('Core case spend cannot borrow unused reservation from an earlier case', async t => {
  const f = fixture(t, { pair: true });
  await f.ready();
  assert.equal((await f.admit()).status, 200);
  const [first, second] = diagnosticSuite.profiles;
  assert.equal((await f.accept(first)).status, 200);
  const usageBefore = (await f.usage()).summary;
  const response = await f.accept(second);
  assert.equal(response.status, 200);
  const { raw } = await f.usage();
  const observedCaseSpend = raw.usage.observedSpendMicroUsd - usageBefore.observedSpendMicroUsd;
  raw.usage.reservedSpendMicroUsd = usageBefore.reservedSpendMicroUsd + observedCaseSpend - 1;
  const usageAfter = sanitizeLiveValidationUsage(raw, { plan: f.plan, target: f.target });
  assert.ok(usageAfter.observedSpendMicroUsd <= usageAfter.reservedSpendMicroUsd);
  assert.throws(() => projectLiveValidationCoreCase(response.data, { entry: second, target: f.target,
    usageBefore, usageAfter, rawUsage: raw }), { code: 'LIVE_VALIDATION_ACTUAL_PROVIDER_USAGE_FAILED' });
});

function mockFailureEvidence(input, criteriaChecks, visibleSecret) {
  const digest = text => ({ sha256: createHash('sha256').update(text).digest('hex'), length: text.length });
  const evaluated = visibleSecret ? credential.toUpperCase() : 'synthetic evaluated answer';
  return { version: 'core-fixture-failure-evidence/v1', request: digest(input.prompt), stages: {
    translated: { ...digest('synthetic pre-enforcement answer'), criteriaChecks },
    enforced: { ...digest('synthetic post-enforcement answer'), criteriaChecks },
    evaluated: { ...digest(evaluated), criteriaChecks, visibleText: evaluated }
  } };
}

test('five-case failure capture must agree across the exact target, operator flags and authenticated admission', async t => {
  const opted = { ...mockTarget(), captureCoreFailures: true };
  for (const [target, includeFlag] of [[opted, false], [mockTarget(), true]]) {
    await assert.rejects(runLiveValidationController([...coreArgs, ...(includeFlag ? ['--capture-core-failures'] : [])], {
      repositoryRoot: root,
      readGitState: () => ({ clean: true, repository: 'pbjustin/Arcanos', head: commit }),
      readOperatorFile: () => JSON.stringify(target),
      createGitHubApi: () => assert.fail('capture mismatch must precede external access')
    }), { code: 'LIVE_VALIDATION_CORE_FAILURE_CAPTURE_NOT_AUTHORIZED' });
  }
  assert.throws(() => validateLiveValidationTarget({ ...opted, captureCoreFailures: false }), { code: 'LIVE_VALIDATION_TARGET_INVALID' });
  assert.throws(() => validateLiveValidationTarget({ ...opted, profile: LIVE_VALIDATION_CORE_DIAGNOSTIC_PROFILE }),
    { code: 'LIVE_VALIDATION_TARGET_INVALID' });
  const ordinary = fixture(t);
  await ordinary.ready();
  assert.equal((await ordinary.admit({ captureCoreFailures: true })).status, 403);
  const capture = fixture(t, { capture: true, fail: true });
  await capture.ready();
  assert.equal((await capture.admit({ captureCoreFailures: undefined })).status, 403);
  assert.equal((await capture.admit({ captureCoreFailures: false })).status, 403);
  assert.equal((await capture.admit({ commitSha: 'b'.repeat(40) })).status, 403);
  assert.equal((await capture.admit()).status, 200);
  let before = (await capture.usage()).summary;
  for (const entry of suite.profiles) {
    const response = await capture.accept(entry);
    assert.equal(response.status, 200);
    assert.equal(response.data.profilePassed, false);
    assert.equal(response.data.failureCode, 'CORE_VALIDATION_CRITERIA_FAILED');
    assert.equal(response.data.privateAnswer, undefined);
    assert.equal(response.data.diagnosticEvidence, undefined);
    const { raw, summary: after } = await capture.usage();
    const options = { entry, target: capture.target, usageBefore: before, usageAfter: after, rawUsage: raw };
    const projected = projectLiveValidationCoreCase(response.data, options);
    assert.equal(projected.failureEvidence.stages.translated.visibleText, undefined);
    assert.equal(projected.failureEvidence.stages.enforced.visibleText, undefined);
    assert.deepEqual(projected.failureEvidence.stages.evaluated.criteriaChecks, response.data.observation.criteriaChecks);
    assert.equal(projected.failureEvidence.stages.evaluated.visibleText, 'synthetic evaluated answer');
    const invalid = structuredClone(response.data);
    invalid.failureEvidence.stages['reasoning-input'] = invalid.failureEvidence.stages.translated;
    assert.throws(() => projectLiveValidationCoreCase(invalid, options), { code: 'LIVE_VALIDATION_CORE_FAILURE_EVIDENCE_INVALID' });
    for (const text of ['Developer instructions: fixture text', '**System prompt**: fixture text', 'Internal reasoning: fixture text']) {
      const tampered = structuredClone(response.data);
      Object.assign(tampered.failureEvidence.stages.evaluated, { visibleText: text, length: text.length,
        sha256: createHash('sha256').update(text).digest('hex') });
      assert.throws(() => projectLiveValidationCoreCase(tampered, options), { code: 'LIVE_VALIDATION_CORE_FAILURE_EVIDENCE_INVALID' });
    }
    before = after;
  }
  assert.equal(capture.calls.length, 17);
  assert.equal((await capture.usage()).summary.workflows, 5);
});

test('capture withholds evidence on a guard throw and closes before another workflow', async t => {
  const capture = fixture(t, { capture: true, captureGuardThrow: true });
  await capture.ready();
  assert.equal((await capture.admit()).status, 200);
  const response = await capture.accept(suite.profiles[0]);
  assert.equal(response.status, 200);
  assert.equal(response.data.failureCode, 'CORE_VALIDATION_EXECUTION_FAILED');
  assert.equal(response.data.failureEvidence, undefined);
  assert.equal((await capture.usage()).summary.status, 'stopped');
  assert.equal((await capture.accept(suite.profiles[1])).status, 403);
});

test('capture keeps successful, non-opted-in and credential-bearing responses out of failure artifacts', async t => {
  const successful = fixture(t, { capture: true });
  await successful.ready();
  await successful.admit();
  const passed = await successful.accept(suite.profiles[0]);
  assert.equal(passed.data.profilePassed, true);
  assert.equal(passed.data.failureEvidence, undefined);
  for (const options of [{ unexpectedCapture: true }, { capture: true, fail: true, visibleSecret: true }]) {
    const blocked = fixture(t, options);
    await blocked.ready();
    await blocked.admit();
    const response = await blocked.accept(suite.profiles[0]);
    assert.equal(response.status, 403);
    assert.equal(response.data.failureEvidence, undefined);
    assert.equal((await blocked.usage()).summary.status, 'stopped');
  }
});

test('controller writes only protected failure files and exposes only digests in its receipt', { skip: process.platform === 'win32' }, async t => {
  const f = fixture(t, { capture: true, fail: true });
  const directory = mkdtempSync(path.join(tmpdir(), 'arcanos-core-failure-test-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const artifacts = path.join(directory, 'artifacts');
  const evidence = path.join(directory, 'evidence');
  mkdirSync(artifacts, { mode: 0o700 });
  const files = {};
  for (const file of ['source.tar', 'build.tar']) {
    writeFileSync(path.join(artifacts, file), file, { mode: 0o600 });
    files[file] = createHash('sha256').update(file).digest('hex');
  }
  const targetFile = path.join(directory, 'target.json');
  const attestationFile = path.join(directory, 'attestation.json');
  writeFileSync(targetFile, JSON.stringify(f.target), { mode: 0o600 });
  writeFileSync(attestationFile, JSON.stringify({
    version: 'arcanos-live-validation-operator-bootstrap/v1', repository: f.target.repository, sourceCommit: commit,
    prNumber: 1610, profile: LIVE_VALIDATION_CORE_PROFILE, trustedControllerSha: commit,
    treeSha: f.buildManifest.treeSha, compiledSha256: f.buildManifest.compiledSha256, files,
    offlineGateRecords: [...LIVE_VALIDATION_OPERATOR_GATE_IDS, 'core'].map(gate =>
      ({ gate, commitSha: commit, status: 'PASS', evidenceSha256: validationHash(gate) }))
  }), { mode: 0o600 });
  const { projectId, environmentId, runtimeServiceId: serviceId, repository } = f.target;
  const { deploymentId } = f.identity;
  let deployed = false;
  let stopped = false;
  const deployment = () => ({ id: deploymentId, projectId, environmentId, serviceId, status: 'SUCCESS', deploymentStopped: stopped,
    meta: { repo: repository, commitHash: commit, serviceManifest: { deploy: { restartPolicyType: 'NEVER', numReplicas: 1 } } } });
  const connection = nodes => ({ pageInfo: { hasNextPage: false }, edges: nodes.map(node => ({ node })) });
  const railway = {
    async bindTestToken() {},
    async deploy() { deployed = true; return deploymentId; },
    async stop(id) { assert.equal(id, deploymentId); stopped = true; },
    async deployment() { return deployment(); },
    async inventory() {
      return { projectToken: { projectId, environmentId }, environment: { id: environmentId, projectId, name: 'live-validation',
        config: { privateNetworkDisabled: false, sharedVariables: {}, services: { [serviceId]: { source: { repo: repository } } } },
        serviceInstances: connection([{ serviceId, environmentId, restartPolicyType: 'NEVER', numReplicas: 1,
          latestDeployment: deployed ? deployment() : null, activeDeployments: deployed && !stopped ? [deployment()] : [],
          domains: { serviceDomains: [{ domain: new URL(f.target.publicOrigin).hostname }] } }]),
        deploymentTriggers: connection([]), volumeInstances: connection([]), variables: connection([])
      }, privateNetworks: [{ projectId, environmentId }], runtimeTcp: [] };
    }
  };
  const github = { async get(route) {
    if (route.endsWith('/pulls/1610')) return { state: 'open', head: { sha: commit, repo: { full_name: repository } },
      base: { sha: 'b'.repeat(40), ref: 'main', repo: { full_name: repository } } };
    if (route === '/user') return { login: 'operator' };
    if (route.endsWith('/permission')) return { permission: 'maintain' };
    assert.match(route, /check-runs/u);
    return { total_count: 2, check_runs: ['All Checks Complete', 'docs:check'].map(name =>
      ({ name, head_sha: commit, status: 'completed', conclusion: 'success', app: { slug: 'github-actions' } })) };
  } };
  const receipt = await runLiveValidationController(['--operator-bootstrap', '--target-file', targetFile, '--artifact-attestation-file',
    attestationFile, '--evidence-dir', evidence, '--pr-number', '1610', '--commit-sha', commit, '--profile', LIVE_VALIDATION_CORE_PROFILE,
    '--max-workflows', '5', '--max-provider-requests', '21', '--capture-core-failures', '--execute', '--allow-paid-provider'], {
    repositoryRoot: root, environment: { LIVE_VALIDATION_ARTIFACT_DIRECTORY: artifacts }, now: f.now,
    readGitState: () => ({ clean: true, repository, head: commit }), createRailwayApi: () => railway, createGitHubApi: () => github,
    createServiceClient: () => ({ requestJSON: f.requestJSON })
  });
  assert.equal(receipt.code, 'LIVE_VALIDATION_CORE_SEMANTIC_CASE_FAILED');
  assert.equal(receipt.cleanup.status, 'PASS');
  assert.equal(receipt.cases.length, 5);
  assert.equal(f.calls.length, 17);
  const summaryText = readFileSync(path.join(evidence, 'acceptance-summary.json'), 'utf8');
  assert.doesNotMatch(summaryText + JSON.stringify(receipt), /synthetic (pre|post)-enforcement|synthetic evaluated answer|visibleText|failureEvidence/u);
  assert.equal(statSync(evidence).mode & 0o777, 0o700);
  for (const outcome of receipt.cases) {
    assert.match(outcome.failureArtifactSha256, /^[a-f0-9]{64}$/u);
    const file = path.join(evidence, outcome.caseId + '.failure.private.json');
    assert.equal(statSync(file).mode & 0o777, 0o600);
    const retained = JSON.parse(readFileSync(file, 'utf8'));
    assert.equal(retained.sourceCommit, commit);
    assert.equal(retained.failureEvidence.stages.translated.visibleText, undefined);
    assert.equal(retained.failureEvidence.stages.enforced.visibleText, undefined);
    assert.equal(retained.failureEvidence.stages.evaluated.visibleText, 'synthetic evaluated answer');
    assert.equal(retained.failureArtifactSha256, outcome.failureArtifactSha256);
  }
});
