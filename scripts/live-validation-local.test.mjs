import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, realpathSync, rmdirSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { validationHash, validationJson } from './live-validation-bootstrap.mjs';
import { assertLiveValidationCoreBudget, liveValidationCoreCriteriaCheckNames,
  LIVE_VALIDATION_CORE_REGRESSION_LIMITS, LIVE_VALIDATION_CORE_REGRESSION_MODELS, LIVE_VALIDATION_CORE_REGRESSION_PROFILE,
  LIVE_VALIDATION_DAEMON_MODELS, LIVE_VALIDATION_DAEMON_RESILIENCE_LIMITS,
  LIVE_VALIDATION_DAEMON_RESILIENCE_PROFILE } from './live-validation-core-policy.mjs';
import { projectStoppedLiveValidationCoreStages } from './live-validation-controller.mjs';
import { localValidationChildEnvironment, runLocalLiveValidation } from './live-validation-local.mjs';
import { readLiveValidationProfiles } from './live-validation-profiles.mjs';
import { createValidationRuntimeApplication } from './start-live-validation-runtime.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const commitSha = '1'.repeat(40);
const profile = 'gaming-guide';
const suite = readLiveValidationProfiles(root, profile);
const profileHash = validationHash(suite);
const manifest = { version: 1, repository: 'pbjustin/Arcanos', role: 'runtime',
  sourceCommit: commitSha, treeSha: '2'.repeat(40), compiledSha256: '3'.repeat(64) };
const target = { models: [], limits: { durationMs: 60_000, maxRequests: 2, maxWorkflows: 2, maxSpendMicroUsd: 200_000 } };
const args = { repositoryRoot: root, commitSha, prNumber: 17, target, profile, profileHash, artifact: manifest };
const credential = () => Buffer.from('sk-' + 'x'.repeat(40));
const dependencies = { createBuildManifest: () => manifest };
const otherCredential = 'do-not-copy';

function createLoopbackChild(config, { scratch }, { providerFactory, onRequest } = {}) {
  assert.equal(existsSync(scratch), true);
  const app = createValidationRuntimeApplication({ identity: config.identity, target: config.target,
    profiles: suite, buildManifest: config.manifest, testToken: config.token, apiKey: config.credential,
    resolveResponseModelIdentity: () => { throw new Error('No provider admission expected'); },
    createProvider: providerFactory ?? (() => { throw new Error('No provider execution expected'); }) });
  const server = createServer((request, response) => {
    if (!onRequest?.(request, response)) return app.handler(request, response);
  });
  return {
    async start() {
      await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
      return { origin: 'http://127.0.0.1:' + server.address().port };
    },
    async close() {
      app.close();
      await new Promise(resolve => {
        server.close(resolve);
        server.closeAllConnections();
      });
    }
  };
}

test('local child receives no provider, database, GitHub, Railway, credential override or daemon environment', () => {
  const environment = localValidationChildEnvironment({
    Path: 'programs', SystemRoot: 'system', OPENAI_API_KEY: otherCredential,
    ARCANOS_LIVE_PREVIEW_OPENAI_API_KEY: otherCredential, DATABASE_URL: otherCredential, REDIS_URL: otherCredential,
    GITHUB_TOKEN: otherCredential, RAILWAY_LIVE_VALIDATION_TOKEN: otherCredential, NODE_OPTIONS: otherCredential,
    OPENAI_BASE_URL: otherCredential, DATA_DIR: otherCredential, USERPROFILE: otherCredential,
    HTTPS_PROXY: otherCredential, NODE_EXTRA_CA_CERTS: otherCredential
  }, 'scratch');
  assert.equal(environment.Path, 'programs');
  assert.equal(environment.SystemRoot, 'system');
  assert.equal(environment.USERPROFILE, 'scratch');
  assert.equal(environment.TMP, 'scratch');
  assert.ok(!Object.values(environment).includes(otherCredential));
});

test('provider-free plan does not open a runtime, load credentials or spend', async () => {
  const fail = () => assert.fail('provider-free planning cannot start a child or read a credential');
  const result = await runLocalLiveValidation({ ...args, readCredential: fail }, { startChild: fail });
  assert.equal(result.status, 'NOT_RUN');
});

test('provider-free live app rehearsal verifies authenticated loopback readiness, refuses admission and cleans up', async () => {
  let scratch;
  const result = await runLocalLiveValidation({ ...args, rehearse: true, readCredential: () => assert.fail() }, {
    ...dependencies, startChild: (config, options) => {
      scratch = options.scratch;
      assert.equal(config.credential, undefined);
      return createLoopbackChild(config, options);
    }
  });
  assert.equal(result.status, 'PASS', result.code);
  assert.equal(result.scope, 'LOCAL_PROVIDER_FREE_REHEARSAL');
  assert.equal(result.runtimeIdentity.target, 'local');
  assert.equal(result.readinessVerified, true);
  assert.equal(result.unauthenticatedAdmissionDenied, true);
  assert.equal(result.credentialFreeAdmissionDenied, true);
  assert.equal(result.actualUsage, undefined);
  assert.deepEqual(result.cleanup, { status: 'PASS', listenerClosed: true, processClosed: true, scratchRemoved: true, stopped: true });
  assert.ok(scratch);
  assert.equal(existsSync(scratch), false);
});

test('missing authorization, mismatched artifact, moved head and missing native Windows fail before touching credentials', async () => {
  const fail = () => assert.fail('preflight rejection must happen before credentials or child initialization');
  const entry = { ...args, paidAuthorized: true, readCredential: fail };
  const injected = { ...dependencies, startChild: fail };
  const movedHead = Object.assign(new Error('private detail'), { code: 'LIVE_VALIDATION_PR_HEAD_GATE_FAILED' });
  for (const [options, expectedCode] of [
    [{}, 'LIVE_VALIDATION_LOCAL_AUTHORIZATION_REQUIRED'],
    [{ assertCurrentHead: fail, artifact: { ...manifest, compiledSha256: '4'.repeat(64) } }, 'LIVE_VALIDATION_LOCAL_BUILD_MISMATCH'],
    [{ assertCurrentHead: async () => { throw movedHead; } }, movedHead.code]
  ]) {
    const result = await runLocalLiveValidation({ ...entry, ...options }, injected);
    assert.equal(result.status, 'BLOCKED');
    assert.equal(result.code, expectedCode);
  }
  const result = await runLocalLiveValidation({ ...args, profile: 'daemon-windows-resilience', rehearse: true, readCredential: fail },
    { ...injected, platform: 'linux' });
  assert.equal(result.code, 'LIVE_VALIDATION_DAEMON_WINDOWS_REQUIRED');
});

test('local controller refuses an unapproved origin and tears down the owned process', async () => {
  let closed = false;
  const result = await runLocalLiveValidation({ ...args, rehearse: true }, {
    ...dependencies, startChild: () => ({
      start: async () => ({ origin: 'http://127.0.0.2:8060' }),
      close: async () => { closed = true; }
    }),
    fetchImplementation: () => assert.fail('unapproved origin reached network transport')
  });
  assert.equal(result.status, 'BLOCKED');
  assert.equal(result.code, 'LIVE_VALIDATION_LOCAL_ORIGIN_INVALID');
  assert.equal(result.cleanup.status, 'FAIL');
  assert.equal(closed, true);
});

test('uncertain admission is never retried and cancellation still closes and removes the owned local resources', async () => {
  let admissionAttempts = 0;
  let stopAttempts = 0;
  const abort = new AbortController();
  const input = credential();
  const result = await runLocalLiveValidation({ ...args, paidAuthorized: true, assertCurrentHead: async () => undefined,
    readCredential: async () => input, signal: abort.signal }, {
    ...dependencies, startChild: (config, options) => createLoopbackChild(config, options, {
      onRequest: (request, response) => {
        if (request.url === '/runs') {
          admissionAttempts++;
          abort.abort();
          return true;
        }
        if (request.url === '/stop') {
          stopAttempts++;
          validationJson(response, { stopped: true });
          return true;
        }
        return false;
      }
    })
  });
  assert.equal(result.status, 'BLOCKED');
  assert.equal(result.code, 'LIVE_VALIDATION_LOCAL_CANCELLED');
  assert.equal(admissionAttempts, 1);
  assert.equal(stopAttempts, 1);
  assert.equal(result.usageReadback, 'unavailable');
  assert.equal(result.cleanup.status, 'PASS');
  assert.ok(input.every(value => value === 0));
  assert.ok(!JSON.stringify(result).includes(credential().toString()));
});

test('a failed teardown withholds a passing provider-free rehearsal', async () => {
  const result = await runLocalLiveValidation({ ...args, rehearse: true }, {
    ...dependencies, startChild: createLoopbackChild, loopbackClosed: async () => false
  });
  assert.equal(result.status, 'BLOCKED');
  assert.equal(result.code, 'LIVE_VALIDATION_LOCAL_CLEANUP_FAILED');
  assert.equal(result.cleanup.listenerClosed, false);
});

test('native rehearsal receipts bind the admitted runtime and keep synthetic usage separate', async () => {
  const profile = LIVE_VALIDATION_DAEMON_RESILIENCE_PROFILE;
  const target = { profile, models: LIVE_VALIDATION_DAEMON_MODELS, limits: LIVE_VALIDATION_DAEMON_RESILIENCE_LIMITS };
  for (const wrongIdentity of [false, true]) {
    const result = await runLocalLiveValidation({ ...args, profile, target, rehearse: true }, {
      ...dependencies, platform: 'win32', resolveDaemonDriver: () => ({ interpreter: 'isolated-python.exe' }),
      startChild: config => ({
        start: async () => ({ receipt: { status: 'PASS', scope: 'LOCAL_PROVIDER_FREE',
          sourceCommit: config.commitSha, prNumber: config.prNumber, compiledSha256: config.manifest.compiledSha256,
          runtimeIdentity: { ...config.identity, ...(wrongIdentity ? { deploymentId: 'foreign' } : {}) },
          client: { passed: true }, fixtureListenerClosed: true, usage: { requests: 1, observedSpendMicroUsd: 1 }
        } }),
        close: async () => undefined
      })
    });
    assert.equal(result.status, wrongIdentity ? 'BLOCKED' : 'PASS');
    assert.equal(result.code, wrongIdentity ? 'LIVE_VALIDATION_LOCAL_NATIVE_EVIDENCE_MISMATCH' : 'LIVE_VALIDATION_LOCAL_NATIVE_PASS');
    assert.equal(result.actualUsage, undefined);
    assert.equal(result.syntheticUsage?.requests, wrongIdentity ? undefined : 1);
    assert.equal(result.nativeClientStatus, wrongIdentity ? 'NOT_RUN' : 'PASS');
  }
});

test('native paid preflight requires protected evidence separate from scratch', async () => {
  const profile = LIVE_VALIDATION_DAEMON_RESILIENCE_PROFILE;
  const target = { profile, models: LIVE_VALIDATION_DAEMON_MODELS, limits: LIVE_VALIDATION_DAEMON_RESILIENCE_LIMITS };
  const paid = { ...args, profile, target, profileHash: validationHash(readLiveValidationProfiles(root, profile)),
    paidAuthorized: true, assertCurrentHead: async () => undefined };
  const injected = { ...dependencies, platform: 'win32', resolveDaemonDriver: () => ({ interpreter: 'isolated-python.exe' }) };
  const blocked = await runLocalLiveValidation({ ...paid, readCredential: () => assert.fail('credential requested before evidence') }, injected);
  assert.equal(blocked.code, 'LIVE_VALIDATION_LOCAL_NATIVE_EVIDENCE_REQUIRED');

  const evidenceDirectory = realpathSync(mkdtempSync(path.join(tmpdir(), 'arcanos-native-evidence-')));
  let scratch;
  let dispatched = false;
  try {
    const result = await runLocalLiveValidation({ ...paid, evidenceDirectory, readCredential: credential }, {
      ...injected, startChild(config) {
        scratch = config.scratch;
        dispatched = true;
        assert.equal(config.evidenceDirectory, evidenceDirectory);
        assert.equal(path.dirname(scratch), evidenceDirectory);
        return {
          start: async () => ({ receipt: { status: 'FAIL', scope: 'LOCAL_LIVE_OPENAI', sourceCommit: config.commitSha,
            compiledSha256: config.manifest.compiledSha256, prNumber: config.prNumber, runtimeIdentity: config.identity,
            privateApprovedAnswerRetention: { status: 'RETAINED', sha256: 'e'.repeat(64) }, fixtureListenerClosed: true,
            code: 'LOCAL_DAEMON_QUALITY_EVIDENCE_FAILED' } }),
          close: async () => undefined
        };
      }
    });
    assert.equal(dispatched, true);
    assert.equal(result.code, 'LOCAL_DAEMON_QUALITY_EVIDENCE_FAILED');
    assert.equal(result.daemonEvidence.privateApprovedAnswerRetention.status, 'RETAINED');
    assert.equal(result.cleanup.scratchRemoved, true);
    assert.equal(existsSync(scratch), false);
    assert.equal(existsSync(evidenceDirectory), true);
  } finally {
    rmdirSync(evidenceDirectory);
  }
});

const coreProfile = LIVE_VALIDATION_CORE_REGRESSION_PROFILE;
const coreSuite = readLiveValidationProfiles(root, coreProfile);
const coreTarget = { profile: coreProfile, models: LIVE_VALIDATION_CORE_REGRESSION_MODELS, limits: LIVE_VALIDATION_CORE_REGRESSION_LIMITS };
const [coreCase] = coreSuite.profiles;
const allCriteria = Object.fromEntries(liveValidationCoreCriteriaCheckNames(coreCase.expected.criteria).map(name => [name, true]));
const failedCriteria = { ...allCriteria, twoBullets: false };
const clear = { clarity: 5, leverage: 5, efficiency: 5, alignment: 5, resilience: 5, overall: 5, escalated: false };
const unknownCode = 'LIVE_VALIDATION_UNREVIEWED_PROVIDER_DETAIL';
const privateDetail = 'Unstructured synthetic provider response';

/** No socket or provider client receives a request. Only the controller's authenticated transport boundary is replaced. */
async function runCoreReceiptFixture({ stopped = true, foreign, unsafe = false, malformedStage = false } = {}) {
  const origin = 'http://127.0.0.1:61234';
  const calls = [];
  let config;
  let plan;
  let caseStarted = false;
  let processClosed = false;
  const models = stopped ? ['gpt-6-luna', 'gpt-6.1-sol', 'gpt-6-luna']
    : ['gpt-6-luna', 'gpt-6.1-sol', 'gpt-6-luna', 'gpt-6.1-sol'];
  const stages = models.map((model, index) => {
    const shape = { caseId: coreCase.id, stage: 'generation', model, elapsedMs: 20 + index };
    if (stopped && index === 2) return { ...shape, outcome: 'failed',
      code: unsafe ? unknownCode : 'LIVE_VALIDATION_PROVIDER_TIMEOUT',
      ...(unsafe ? { actualModel: 'unverified-model-string', privateDetail } : {}),
      ...(malformedStage ? { caseId: 'core-everyday-question' } : {}) };
    const tariff = coreTarget.models.find(entry => entry.id === model);
    return { ...shape, outcome: 'completed', actualModel: model, inputTokens: 10, outputTokens: 2,
      estimatedCostMicroUsd: Math.ceil(10 * tariff.inputMicroUsdPerToken + 2 * tariff.outputMicroUsdPerToken) };
  });
  const observation = {
    executionPath: 'core-trinity-stateless', durableJobId: null, durableJobStatus: 'not_run', durableWrites: 0,
    answerMode: coreCase.input.answerMode, elapsedMs: 65, model: stopped ? null : models.at(-1),
    stages: stopped ? [] : coreCase.expected.requiredModelStages,
    checks: { authorityModel: !stopped, requiredModelStages: !stopped, [coreCase.expected.criteria]: false },
    rawCriteriaChecks: stopped ? null : allCriteria, criteriaChecks: stopped ? null : failedCriteria,
    stageCriteriaChecks: { translated: stopped ? null : allCriteria, 'honesty-filtered': stopped ? null : failedCriteria,
      enforced: stopped ? null : failedCriteria }, clear: stopped ? null : clear
  };
  const report = await runLocalLiveValidation({ ...args, target: coreTarget, profile: coreProfile, profileHash: validationHash(coreSuite),
    paidAuthorized: true, assertCurrentHead: async () => undefined, readCredential: credential }, {
    ...dependencies,
    startChild(bound) {
      config = bound;
      return { start: async () => ({ origin }), close: async () => { processClosed = true; } };
    },
    loopbackClosed: async value => processClosed && value === origin,
    async fetchImplementation(url, request) {
      assert.equal(url.origin, origin);
      assert.equal(request.headers.authorization, 'Bearer ' + config.token);
      assert.equal(request.headers['x-arcanos-source-commit'], config.commitSha);
      assert.equal(request.headers['x-arcanos-deployment-id'], config.identity.deploymentId);
      calls.push(url.pathname);
      if (url.pathname === '/ready') return Response.json({ ...config.identity, buildManifest: config.manifest, readiness: {
        modelCredentialBound: true, providerCallsEnabled: false, durableWritesEnabled: false, runtimeTimeMs: Date.now(),
        targetHash: validationHash(config.target), coreBudget: assertLiveValidationCoreBudget(config.target)
      } });
      if (url.pathname === '/runs') {
        plan = JSON.parse(request.body);
        return Response.json({ admitted: true, runId: plan.runId });
      }
      if (url.pathname === '/acceptance') {
        caseStarted = true;
        assert.deepEqual(JSON.parse(request.body), { runId: plan.runId, caseId: coreCase.id, input: coreCase.input });
        return Response.json({ caseId: coreCase.id,
          identity: foreign === 'runtime' ? { ...config.identity, sourceCommit: 'f'.repeat(40) } : config.identity,
          profilePassed: false, providerWorkflowPassed: !stopped, durableWrites: 0, playerPersistence: 0, productionChanged: false,
          failureCode: unsafe ? unknownCode : stopped ? 'CORE_VALIDATION_PROVIDER_WORKFLOW_FAILED' : 'CORE_VALIDATION_CRITERIA_FAILED',
          providerDelta: { providerCalls: stages.length, generationCalls: stages.length, auditCalls: 0 }, observation });
      }
      if (url.pathname === '/usage') {
        const recorded = caseStarted ? stages : [];
        const completed = recorded.filter(stage => stage.outcome === 'completed');
        const observedSpendMicroUsd = completed.reduce((total, stage) => total + stage.estimatedCostMicroUsd, 0);
        return Response.json({ ...plan,
          identity: caseStarted && foreign === 'usage-runtime' ? { ...config.identity, sourceCommit: 'f'.repeat(40) } : config.identity,
          ...(caseStarted && foreign === 'usage' ? { runId: 'foreign-run' } : {}),
          status: stopped && caseStarted ? 'stopped' : 'active',
          limits: { ...coreTarget.limits, maxConcurrency: 1, maxRetries: 0 },
          counts: { workflows: Number(caseStarted), pendingRequests: Number(stopped && caseStarted) }, stages: recorded,
          usage: { requests: recorded.length, generationCalls: recorded.length, providerCalls: recorded.length,
            metadataRequests: 0, auditCalls: 0, reservedInputTokens: 100 * recorded.length, reservedOutputTokens: 10 * recorded.length,
            reservedTotalTokens: 110 * recorded.length, reservedSpendMicroUsd: 1_000 * recorded.length,
            observedInputTokens: 10 * completed.length, observedOutputTokens: 2 * completed.length,
            observedTotalTokens: 12 * completed.length, observedSpendMicroUsd }
        });
      }
      assert.equal(url.pathname, '/stop');
      return Response.json({ stopped: true, runId: plan.runId });
    }
  });
  assert.deepEqual(calls.filter(route => ['/runs', '/acceptance', '/stop'].includes(route)), ['/runs', '/acceptance', '/stop']);
  assert.equal(report.status, 'FAILED');
  assert.equal(report.cases.length, 1);
  assert.equal(report.cleanup.status, 'PASS');
  return report;
}

test('a stopped Core case retains trusted failure and stage evidence without replaying', async () => {
  const report = await runCoreReceiptFixture();
  assert.equal(report.code, 'LIVE_VALIDATION_PROFILE_FAILED');
  assert.equal(report.actualUsage.status, 'stopped');
  assert.equal(report.actualUsage.generationCalls, 3);
  const [observed] = report.cases;
  assert.equal(observed.caseId, coreCase.id);
  assert.equal(observed.status, 'FAILED');
  assert.equal(observed.failureCode, 'CORE_VALIDATION_PROVIDER_WORKFLOW_FAILED');
  assert.equal(observed.runtimeClaimedPass, false);
  assert.equal(observed.observation.criteriaChecks, null);
  assert.deepEqual(observed.observation.stageCriteriaChecks, { translated: null, 'honesty-filtered': null, enforced: null });
  assert.deepEqual(observed.providerStages, [
    { stage: 'intake', model: 'gpt-6-luna', actualModel: 'gpt-6-luna', outcome: 'completed', elapsedMs: 20 },
    { stage: 'reasoning', model: 'gpt-6.1-sol', actualModel: 'gpt-6.1-sol', outcome: 'completed', elapsedMs: 21 },
    { stage: 'clear-audit', model: 'gpt-6-luna', outcome: 'failed', elapsedMs: 22, code: 'LIVE_VALIDATION_PROVIDER_TIMEOUT' }
  ]);
});

test('a stopped Core case retains its confirmed ledger prefix while its last reservation is pending', () => {
  const [, entry] = coreSuite.profiles;
  const earlierStages = Array.from({ length: 4 }, () => ({ stage: 'generation', caseId: coreCase.id }));
  const intake = { stage: 'generation', caseId: entry.id, model: 'gpt-6-luna', actualModel: 'gpt-6-luna',
    outcome: 'completed', elapsedMs: 20 };
  const options = { entry, target: coreTarget, usageBefore: { generationCalls: 4, providerCalls: 4 },
    usageAfter: { generationCalls: 6, providerCalls: 6 },
    rawUsage: { counts: { pendingRequests: 1 }, stages: [...earlierStages, intake] } };
  assert.deepEqual(projectStoppedLiveValidationCoreStages(options), [
    { stage: 'intake', model: 'gpt-6-luna', actualModel: 'gpt-6-luna', outcome: 'completed', elapsedMs: 20 }
  ]);
  earlierStages[0].caseId = entry.id;
  assert.equal(projectStoppedLiveValidationCoreStages(options), undefined);
});

test('an active Core semantic rejection retains raw, delivered, checkpoint and CLEAR criteria', async () => {
  const report = await runCoreReceiptFixture({ stopped: false });
  assert.equal(report.code, 'LIVE_VALIDATION_PROFILE_FAILED');
  const [observed] = report.cases;
  assert.equal(observed.failureCode, 'CORE_VALIDATION_CRITERIA_FAILED');
  assert.deepEqual(observed.observation.rawCriteriaChecks, allCriteria);
  assert.deepEqual(observed.observation.criteriaChecks, failedCriteria);
  assert.deepEqual(observed.observation.stageCriteriaChecks, { translated: allCriteria, 'honesty-filtered': failedCriteria,
    enforced: failedCriteria });
  assert.deepEqual(observed.observation.clear, clear);
  assert.equal(observed.providerStages.length, 4);
  assert.equal(observed.answerArtifactSha256, undefined);
});

test('stopped Core evidence must belong to the admitted response and usage', async () => {
  for (const foreign of ['runtime', 'usage']) {
    const report = await runCoreReceiptFixture({ foreign });
    const [observed] = report.cases;
    assert.equal(observed.failureCode, undefined);
    assert.equal(observed.observation, undefined);
    assert.equal(observed.providerStages, undefined);
  }
  const foreignLedger = await runCoreReceiptFixture({ foreign: 'usage-runtime' });
  assert.equal(foreignLedger.cases[0].failureCode, 'CORE_VALIDATION_PROVIDER_WORKFLOW_FAILED');
  assert.equal(foreignLedger.cases[0].providerStages, undefined);
});

test('stopped Core receipts withhold foreign stages and never echo unknown failure details', async () => {
  const report = await runCoreReceiptFixture({ unsafe: true });
  assert.equal(report.cases[0].failureCode, 'LIVE_VALIDATION_LOCAL_FAILED');
  assert.equal(report.cases[0].providerStages.at(-1).code, undefined);
  assert.equal(report.cases[0].providerStages.at(-1).actualModel, undefined);
  assert.ok(!JSON.stringify(report).includes(unknownCode));
  assert.ok(!JSON.stringify(report).includes(privateDetail));
  const malformed = await runCoreReceiptFixture({ malformedStage: true });
  assert.equal(malformed.cases[0].failureCode, 'CORE_VALIDATION_PROVIDER_WORKFLOW_FAILED');
  assert.equal(malformed.cases[0].providerStages, undefined);
});
