import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, realpathSync, rmdirSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { validationHash, validationJson } from './live-validation-bootstrap.mjs';
import { LIVE_VALIDATION_DAEMON_MODELS, LIVE_VALIDATION_DAEMON_RESILIENCE_LIMITS,
  LIVE_VALIDATION_DAEMON_RESILIENCE_PROFILE } from './live-validation-core-policy.mjs';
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
