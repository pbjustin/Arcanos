import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, readdirSync, rmSync, rmdirSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { createValidationBuildManifest, validationHash, validationJson } from './live-validation-bootstrap.mjs';
import { assertLiveValidationCoreBudget, liveValidationCoreCriteriaCheckNames, liveValidationRequiredCoreLimits,
  LIVE_VALIDATION_CORE_HONESTY_MODELS, LIVE_VALIDATION_CORE_REGRESSION_LIMITS, LIVE_VALIDATION_CORE_REGRESSION_MODELS,
  LIVE_VALIDATION_CORE_REGRESSION_PROFILE,
  LIVE_VALIDATION_DAEMON_LIMITS, LIVE_VALIDATION_DAEMON_MODELS, LIVE_VALIDATION_DAEMON_PROFILE, LIVE_VALIDATION_DAEMON_RESILIENCE_LIMITS,
  LIVE_VALIDATION_DAEMON_RESILIENCE_PROFILE } from './live-validation-core-policy.mjs';
import { projectStoppedLiveValidationCoreStages } from './live-validation-controller.mjs';
import { localValidationChildEnvironment, runLocalLiveValidation } from './live-validation-local.mjs';
import { readLiveValidationProfiles } from './live-validation-profiles.mjs';
import { createLiveValidationProvider } from './live-validation-provider.mjs';
import { createValidationRuntimeApplication } from './start-live-validation-runtime.mjs';
import { CORE_HONESTY_DIAGNOSTIC_PROFILE, projectLiveValidationCoreHonestyEvidence } from './live-validation-core-honesty-evidence.mjs';
import { writeProductionBuildIdentity } from './production-build-identity.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const commitSha = '1'.repeat(40);
const profile = 'gaming-guide';
const suite = readLiveValidationProfiles(root, profile);
const profileHash = validationHash(suite);
const manifest = { version: 1, repository: 'pbjustin/Arcanos', role: 'runtime',
  sourceCommit: commitSha, treeSha: '2'.repeat(40), compiledSha256: '3'.repeat(64) };
const target = { models: [], limits: { durationMs: 60_000, maxRequests: 2, maxWorkflows: 2, maxSpendMicroUsd: 200_000 } };
const args = { repositoryRoot: root, commitSha, prNumber: 17, target, profile, profileHash,
  artifact: { ...manifest, workspaceArtifactSha256: '4'.repeat(64) } };
const credential = () => Buffer.from('sk-' + 'x'.repeat(40));
const dependencies = { createBuildManifest: () => manifest };
const otherCredential = 'do-not-copy';

function createLoopbackChild(config, { scratch }, { providerFactory, onRequest, profiles = suite, createCoreAdapter } = {}) {
  assert.equal(existsSync(scratch), true);
  const app = createValidationRuntimeApplication({ identity: config.identity, target: config.target,
    profiles, buildManifest: config.manifest, testToken: config.token, apiKey: config.credential,
    createCoreAdapter,
    resolveResponseModelIdentity: () => () => assert.fail('No provider response expected'),
    resolveReplacementProfileInstructions: async () => 'ARCANOS Behavioral Profile arcanos-behavior/v1\nOffline behavioral instructions.',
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

test('a rehearsal without a PR reports none, and a paid run still needs one', async () => {
  const rehearsed = await runLocalLiveValidation({ ...args, prNumber: null, rehearse: true }, { ...dependencies, startChild: createLoopbackChild });
  assert.equal(rehearsed.status, 'PASS', rehearsed.code);
  assert.equal(rehearsed.prNumber, null);
  const fail = () => assert.fail('a paid run without a PR must stop before a key or a runtime');
  const paid = await runLocalLiveValidation({ ...args, prNumber: null, paidAuthorized: true, assertCurrentHead: fail, readCredential: fail },
    { ...dependencies, startChild: fail });
  assert.deepEqual([paid.status, paid.code], ['BLOCKED', 'LIVE_VALIDATION_LOCAL_ARGUMENTS_INVALID']);
});

function createCandidateFixture(t, files) {
  const candidate = mkdtempSync(path.join(tmpdir(), 'arcanos-validation-workspace-'));
  t.after(() => rmSync(candidate, { recursive: true, force: true }));
  const git = args => execFileSync('git', args, { cwd: candidate, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  const write = (relative, content) => {
    const file = path.join(candidate, relative);
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, content);
  };
  git(['init']);
  git(['remote', 'add', 'origin', 'https://github.com/pbjustin/Arcanos.git']);
  write('.gitignore', 'dist/\n');
  write('package.json', '{"type":"module"}\n');
  write('dist/start-server.js', 'export {};\n');
  mkdirSync(path.join(candidate, 'packages'));
  for (const [relative, contents] of Object.entries(files)) write(relative, contents);
  git(['add', '.']);
  git(['-c', 'user.name=Validation fixture', '-c', 'user.email=fixture@example.invalid', '-c', 'commit.gpgsign=false', 'commit', '-m', 'test fixture']);
  const sha = git(['rev-parse', 'HEAD']);
  const build = writeProductionBuildIdentity({ rootPath: candidate, env: { RAILWAY_GIT_COMMIT_SHA: sha } });
  const builtManifest = createValidationBuildManifest(candidate, sha, 'runtime');
  return { candidate, write, sha, build, builtManifest };
}

test('the isolated child verifies the authorized workspace artifact before loading it', async t => {
  const packageEntry = 'packages/arcanos-runtime/dist/index.js';
  const packageContents = 'export const getRequestRemainingMs = () => null;\n'
    + 'export const runWithRequestAbortTimeout = (_options, work) => work();\n';
  const { candidate, write, sha, build, builtManifest } = createCandidateFixture(t, {
    'examples/live-validation/profiles.json': JSON.stringify(suite),
    'scripts/start-live-validation-runtime.mjs': `
      import { createValidationRuntimeApplication as fixture } from ${JSON.stringify(new URL('./start-live-validation-runtime.mjs', import.meta.url).href)};
      export const createValidationRuntimeApplication = fixture;
    `,
    [packageEntry]: packageContents
  });
  const rehearsal = { ...args, repositoryRoot: candidate, commitSha: sha, rehearse: true,
    readCredential: () => assert.fail('rehearsal requested a credential') };
  const artifact = { ...builtManifest, workspaceArtifactSha256: build.artifactDigest };
  const matchingArtifact = await runLocalLiveValidation({ ...rehearsal, artifact });
  assert.equal(matchingArtifact.code, 'LIVE_VALIDATION_LOCAL_REHEARSAL_PASS');
  assert.equal(matchingArtifact.cleanup.status, 'PASS');
  const wrongDigest = (build.artifactDigest[0] === '0' ? '1' : '0') + build.artifactDigest.slice(1);
  const wrongArtifact = await runLocalLiveValidation({ ...rehearsal,
    artifact: { ...builtManifest, workspaceArtifactSha256: wrongDigest } });
  assert.equal(wrongArtifact.status, 'BLOCKED');
  assert.equal(wrongArtifact.code, 'LIVE_VALIDATION_LOCAL_BUILD_MISMATCH');
  const result = await runLocalLiveValidation({ ...rehearsal, artifact }, {
    readProfiles: () => {
      write(packageEntry, packageContents
        + 'throw Object.assign(new Error(), { code: "LIVE_VALIDATION_TEST_UNVERIFIED_IMPORT" });\n');
      assert.deepEqual(createValidationBuildManifest(candidate, sha, 'runtime'), builtManifest);
      return suite;
    },
    fetchImplementation: () => assert.fail('changed build started a listener')
  });
  assert.equal(result.status, 'BLOCKED');
  assert.equal(result.code, 'LIVE_VALIDATION_LOCAL_BUILD_MISMATCH');
  assert.equal(result.cleanup.status, 'PASS');
});

test('missing authorization, mismatched artifact, moved head and missing native Windows fail before touching credentials', async () => {
  const fail = () => assert.fail('preflight rejection must happen before credentials or child initialization');
  const entry = { ...args, paidAuthorized: true, readCredential: fail };
  const injected = { ...dependencies, startChild: fail };
  const movedHead = Object.assign(new Error('private detail'), { code: 'LIVE_VALIDATION_PR_HEAD_GATE_FAILED' });
  for (const [options, expectedCode] of [
    [{}, 'LIVE_VALIDATION_LOCAL_AUTHORIZATION_REQUIRED'],
    [{ assertCurrentHead: fail, artifact: { ...args.artifact, compiledSha256: '4'.repeat(64) } }, 'LIVE_VALIDATION_LOCAL_BUILD_MISMATCH'],
    [{ assertCurrentHead: fail, artifact: manifest }, 'LIVE_VALIDATION_LOCAL_BUILD_MISMATCH'],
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

test('a daemon case head check settling after relay cancellation leaves the receipt unchanged', {
  timeout: 10_000
}, async t => {
  const profile = LIVE_VALIDATION_DAEMON_PROFILE;
  const profiles = readLiveValidationProfiles(root, profile);
  const target = { profile, models: LIVE_VALIDATION_DAEMON_MODELS, limits: LIVE_VALIDATION_DAEMON_LIMITS };
  const abort = new AbortController();
  const caseHeadCheckStarted = Promise.withResolvers();
  const currentHead = Promise.withResolvers();
  let caseHeadSignal;
  const runHeadSignals = [];
  let headChecks = 0;
  let acceptanceRequests = 0;
  t.after(() => currentHead.resolve());
  const result = await runLocalLiveValidation({ ...args, profile, target, profileHash: validationHash(profiles),
    paidAuthorized: true, readCredential: credential, signal: abort.signal,
    async assertCurrentHead(headSignal) {
      if (++headChecks !== 3) {
        runHeadSignals.push(headSignal);
        return;
      }
      caseHeadSignal = headSignal;
      caseHeadCheckStarted.resolve();
      await currentHead.promise;
    }
  }, {
    ...dependencies, resolveDaemonDriver: () => ({}),
    startChild: (config, options) => createLoopbackChild(config, options, {
      profiles, createCoreAdapter: () => ({ execute: () => assert.fail('the cancelled case must not execute') }),
      providerFactory: options => createLiveValidationProvider({ ...options,
        fetchImplementation: () => assert.fail('the fixture must not dispatch a provider request') }),
      onRequest(request) {
        if (request.url === '/acceptance') acceptanceRequests++;
        return false;
      }
    }),
    async runDaemonDriver(_driver, { origin, prompts, writingToken }, { signal }) {
      const chat = fetch(origin + '/gpt/arcanos-daemon', { method: 'POST', signal,
        headers: { authorization: 'Bearer ' + writingToken, 'content-type': 'application/json' },
        body: JSON.stringify({ prompt: prompts[0], stream: false, messages: [{ role: 'user', content: prompts[0] }],
          sessionId: '11111111-1111-4111-8111-111111111111' }) });
      await Promise.race([caseHeadCheckStarted.promise,
        chat.then(response => assert.fail('the relay answered before the head check: ' + response.status))]);
      abort.abort();
      return chat;
    }
  });
  assert.equal(result.code, 'LIVE_VALIDATION_LOCAL_CANCELLED');
  assert.equal(result.cleanup.status, 'PASS');
  assert.deepEqual(result.cases, []);
  assert.deepEqual(runHeadSignals, [abort.signal, abort.signal]);
  assert.notEqual(caseHeadSignal, abort.signal);
  assert.equal(caseHeadSignal?.aborted, true);
  currentHead.resolve();
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(result.cases, []);
  assert.equal(acceptanceRequests, 0);
});

const windowsPython = process.env.ARCANOS_VALIDATION_WINDOWS_PYTHON;
const windowsDriverAvailable = windowsPython
  && (process.platform === 'win32' || process.platform === 'linux' && process.env.WSL_INTEROP);

test('a blocked case revision check preserves the native failure phase without exposing relay errors', {
  skip: !windowsDriverAvailable, timeout: 60_000
}, async () => {
  const profile = LIVE_VALIDATION_DAEMON_PROFILE;
  const profiles = readLiveValidationProfiles(root, profile);
  const target = { profile, models: LIVE_VALIDATION_DAEMON_MODELS, limits: LIVE_VALIDATION_DAEMON_LIMITS };
  const revisionFailure = 'LIVE_VALIDATION_GITHUB_METADATA_UNAVAILABLE';
  const privateDetail = 'private fixture failure detail';
  let headChecks = 0;
  const result = await runLocalLiveValidation({ ...args, profile, target, profileHash: validationHash(profiles),
    windowsPython, paidAuthorized: true, readCredential: credential,
    async assertCurrentHead() {
      if (++headChecks === 3) throw Object.assign(new Error(privateDetail), { code: revisionFailure });
    }
  }, {
    ...dependencies,
    startChild: (config, options) => createLoopbackChild(config, options, {
      profiles,
      createCoreAdapter: () => ({ execute: () => assert.fail('failed case revision verification must block Core execution') }),
      providerFactory: policy => createLiveValidationProvider({ ...policy,
        fetchImplementation: () => assert.fail('the blocked case must not dispatch a provider request') })
    })
  });
  assert.equal(headChecks, 3);
  assert.equal(result.status, 'BLOCKED');
  assert.equal(result.code, 'LIVE_VALIDATION_DAEMON_DRIVER_FAILED');
  assert.equal(result.nativeClientStatus, 'FAIL');
  assert.equal(result.driverFailureCode, 'DIRECT_DELIVERY_FAILED');
  assert.equal(result.daemonCaseRevisionFailureCode, revisionFailure);
  assert.deepEqual(result.cases, []);
  assert.equal(result.actualUsage.requests, 0);
  assert.deepEqual(result.cleanup, { status: 'PASS', listenerClosed: true, processClosed: true, scratchRemoved: true, stopped: true });
  assert.ok(!JSON.stringify(result).includes(privateDetail));
});

test('two-turn cancellation owns the Windows driver profile until cleanup', {
  skip: !windowsDriverAvailable, timeout: 60_000
}, async t => {
  const profile = LIVE_VALIDATION_DAEMON_PROFILE;
  const profiles = readLiveValidationProfiles(root, profile);
  const target = { profile, models: LIVE_VALIDATION_DAEMON_MODELS, limits: LIVE_VALIDATION_DAEMON_LIMITS };
  const tempRoot = realpathSync(tmpdir());
  const directory = mkdtempSync(path.join(tempRoot, 'arcanos-two-turn-cancel-'));
  const ambientTemp = path.join(directory, 'ambient');
  mkdirSync(ambientTemp);
  writeFileSync(path.join(ambientTemp, 'sentinel.txt'), 'existing ambient temp content');
  const oldTemp = Object.fromEntries(['TEMP', 'TMP', 'TMPDIR'].map(key => [key, process.env[key]]));
  for (const key of Object.keys(oldTemp)) process.env[key] = ambientTemp;
  t.after(() => {
    for (const [key, value] of Object.entries(oldTemp)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    assert.equal(path.dirname(realpathSync(directory)), tempRoot);
    assert.ok(path.basename(directory).startsWith('arcanos-two-turn-cancel-'));
    rmSync(directory, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
  });

  const abort = new AbortController();
  let scratch;
  let driverProfileObserved = false;
  let upstreamRequests = 0;
  const result = await runLocalLiveValidation({ ...args, profile, target, profileHash: validationHash(profiles),
    windowsPython, paidAuthorized: true, assertCurrentHead: async () => undefined, readCredential: credential,
    signal: abort.signal }, {
    ...dependencies, tempDirectory: directory,
    startChild(config, options) {
      scratch = options.scratch;
      return createLoopbackChild(config, options, {
        profiles,
        createCoreAdapter: () => ({ execute: () => assert.fail('the fixture must cancel before Core execution') }),
        providerFactory: options => createLiveValidationProvider({ ...options, fetchImplementation: () => {
          upstreamRequests++;
          assert.fail('the two-turn fixture cannot dispatch a provider request');
        } }),
        onRequest(request, response) {
          if (request.url !== '/acceptance') return false;
          driverProfileObserved = readdirSync(scratch).some(name => name.startsWith('arcanos-daemon-live-validation-')
            && existsSync(path.join(scratch, name, 'profile', 'local', 'ARCANOS', '.env')));
          abort.abort();
          response.writeHead(503);
          response.end('{}');
          return true;
        }
      });
    }
  });
  assert.equal(result.code, 'LIVE_VALIDATION_LOCAL_CANCELLED');
  assert.equal(driverProfileObserved, true);
  assert.equal(upstreamRequests, 0);
  assert.equal(result.actualUsage.requests, 0);
  assert.deepEqual(result.cleanup, { status: 'PASS', listenerClosed: true, processClosed: true, scratchRemoved: true, stopped: true });
  assert.equal(existsSync(scratch), false);
  assert.deepEqual(readdirSync(ambientTemp), ['sentinel.txt']);
  assert.equal(readFileSync(path.join(ambientTemp, 'sentinel.txt'), 'utf8'), 'existing ambient temp content');
});

test('native rehearsal receipts bind the admitted runtime and keep synthetic usage separate', async () => {
  const profile = LIVE_VALIDATION_DAEMON_RESILIENCE_PROFILE;
  const target = { profile, models: LIVE_VALIDATION_DAEMON_MODELS, limits: LIVE_VALIDATION_DAEMON_RESILIENCE_LIMITS };
  for (const [wrongIdentity, prNumber] of [[false, 17], [false, null], [true, 17]]) {
    const result = await runLocalLiveValidation({ ...args, prNumber, profile, target, rehearse: true }, {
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
    assert.equal(result.daemonEvidence?.prNumber, wrongIdentity ? undefined : prNumber);
  }
});

test('the owned native IPC child can report terminal evidence during cancellation', { timeout: 15_000 }, async t => {
  const profile = LIVE_VALIDATION_DAEMON_RESILIENCE_PROFILE;
  const target = { profile, models: LIVE_VALIDATION_DAEMON_MODELS, limits: LIVE_VALIDATION_DAEMON_RESILIENCE_LIMITS };
  const nativeSuite = readLiveValidationProfiles(root, profile);
  const { candidate, sha, build, builtManifest } = createCandidateFixture(t, {
    'examples/live-validation/daemon-windows-resilience-profiles.json': JSON.stringify(nativeSuite),
    'scripts/run-local-daemon-resilience-validation.mjs': `
      export async function runLocalDaemonResilienceValidation(_args, { signal, runtimeIdentity }) {
        await new Promise(resolve => {
          signal.addEventListener('abort', resolve, { once: true });
          process.send({ checkHead: true });
        });
        const [, , , sourceCommit, compiledSha256, pr] = _args;
        const prNumber = Number(pr);
        if (prNumber === 19) process.exit(1);
        if (prNumber === 18) runtimeIdentity = { ...runtimeIdentity, deploymentId: 'foreign' };
        return { status: 'PASS', sourceCommit, compiledSha256, prNumber, runtimeIdentity, scope: 'LOCAL_LIVE_OPENAI',
          usage: { requests: 1 }, fixtureListenerClosed: true, driverScratchRemoved: true,
          receiptWriteFailure: 'LOCAL_DAEMON_RECEIPT_WRITE_FAILED' };
      }
    `
  });
  const evidenceDirectory = mkdtempSync(path.join(tmpdir(), 'arcanos-native-evidence-'));
  t.after(() => rmdirSync(evidenceDirectory));
  for (const prNumber of [17, 18, 19]) {
    const abort = new AbortController();
    let headChecks = 0;
    const result = await runLocalLiveValidation({ ...args, repositoryRoot: candidate, commitSha: sha,
      artifact: { ...builtManifest, workspaceArtifactSha256: build.artifactDigest }, prNumber,
      profile, target, profileHash: validationHash(nativeSuite), evidenceDirectory, signal: abort.signal,
      paidAuthorized: true, readCredential: credential,
      async assertCurrentHead(headSignal) {
        if (++headChecks === 2) abort.abort();
        headSignal?.throwIfAborted();
      }
    }, { platform: 'win32', resolveDaemonDriver: () => ({ interpreter: 'unused-fixture-python.exe' }) });
    assert.equal(headChecks, 2);
    assert.equal(result.status, 'BLOCKED');
    assert.equal(result.code, 'LIVE_VALIDATION_LOCAL_CANCELLED');
    assert.equal(result.cleanup.status, 'PASS');
    assert.equal(result.nativeEvidenceStatus, prNumber === 17 ? undefined : 'UNAVAILABLE');
    assert.equal(result.actualUsage?.requests, prNumber === 17 ? 1 : undefined);
    assert.equal(result.daemonEvidence?.driverScratchRemoved, prNumber === 17 ? true : undefined);
    assert.equal(result.daemonEvidence?.receiptWriteFailure, prNumber === 17 ? 'LOCAL_DAEMON_RECEIPT_WRITE_FAILED' : undefined);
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
async function runCoreReceiptFixture({ stopped = true, foreign, unsafe = false, malformedStage = false,
  evidenceDirectory, honesty = false, honestyEvidence } = {}) {
  const selectedProfile = honesty ? CORE_HONESTY_DIAGNOSTIC_PROFILE : coreProfile;
  const selectedSuite = honesty ? readLiveValidationProfiles(root, selectedProfile) : coreSuite;
  const selectedTarget = { ...coreTarget, profile: selectedProfile, limits: liveValidationRequiredCoreLimits(selectedProfile),
    models: honesty ? LIVE_VALIDATION_CORE_HONESTY_MODELS : LIVE_VALIDATION_CORE_REGRESSION_MODELS };
  const [entry] = selectedSuite.profiles;
  const passedChecks = Object.fromEntries(liveValidationCoreCriteriaCheckNames(entry.expected.criteria).map(name => [name, true]));
  const failedChecks = { ...passedChecks, [honesty ? 'cedarResult' : 'twoBullets']: false };
  const origin = 'http://127.0.0.1:61234';
  const calls = [];
  let config;
  let plan;
  let caseStarted = false;
  let processClosed = false;
  const reasoning = honesty ? 'gpt-6.1-sol' : 'gpt-6.2-sol';
  const models = ['gpt-6-luna', reasoning, 'gpt-6-luna', ...(stopped ? [] : ['gpt-6.1-sol'])];
  const stages = models.map((model, index) => {
    const shape = { caseId: entry.id, stage: 'generation', model, elapsedMs: 20 + index };
    if (stopped && index === 2) return { ...shape, outcome: 'failed',
      code: unsafe ? unknownCode : 'LIVE_VALIDATION_PROVIDER_TIMEOUT',
      ...(unsafe ? { actualModel: 'unverified-model-string', privateDetail } : {}),
      ...(malformedStage ? { caseId: 'core-everyday-question' } : {}) };
    const tariff = selectedTarget.models.find(item => item.id === model);
    return { ...shape, outcome: 'completed', actualModel: model, inputTokens: 10, outputTokens: 2,
      estimatedCostMicroUsd: Math.ceil(10 * tariff.inputMicroUsdPerToken + 2 * tariff.outputMicroUsdPerToken) };
  });
  const observation = {
    executionPath: 'core-trinity-stateless', durableJobId: null, durableJobStatus: 'not_run', durableWrites: 0,
    answerMode: entry.input.answerMode, elapsedMs: 65, model: stopped ? null : models.at(-1),
    stages: stopped ? [] : entry.expected.requiredModelStages,
    checks: { authorityModel: !stopped, requiredModelStages: !stopped, [entry.expected.criteria]: false },
    rawCriteriaChecks: stopped ? null : passedChecks, criteriaChecks: stopped ? null : failedChecks,
    stageCriteriaChecks: { translated: stopped ? null : passedChecks, 'honesty-filtered': stopped ? null : failedChecks,
      enforced: stopped ? null : failedChecks }, clear: stopped ? null : clear
  };
  const report = await runLocalLiveValidation({ ...args, target: selectedTarget, profile: selectedProfile,
    profileHash: validationHash(selectedSuite), evidenceDirectory,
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
        assert.deepEqual(JSON.parse(request.body), { runId: plan.runId, caseId: entry.id, input: entry.input });
        return Response.json({ caseId: entry.id,
          identity: foreign === 'runtime' ? { ...config.identity, sourceCommit: 'f'.repeat(40) } : config.identity,
          profilePassed: false, providerWorkflowPassed: !stopped, durableWrites: 0, playerPersistence: 0, productionChanged: false,
          failureCode: unsafe ? unknownCode : stopped ? 'CORE_VALIDATION_PROVIDER_WORKFLOW_FAILED' : 'CORE_VALIDATION_CRITERIA_FAILED',
          providerDelta: { providerCalls: stages.length, generationCalls: stages.length, auditCalls: 0 }, observation,
          ...(honestyEvidence === undefined ? {} : { honestyEvidence }) });
      }
      if (url.pathname === '/usage') {
        const recorded = caseStarted ? stages : [];
        const completed = recorded.filter(stage => stage.outcome === 'completed');
        const observedSpendMicroUsd = completed.reduce((total, stage) => total + stage.estimatedCostMicroUsd, 0);
        return Response.json({ ...plan,
          identity: caseStarted && foreign === 'usage-runtime' ? { ...config.identity, sourceCommit: 'f'.repeat(40) } : config.identity,
          ...(caseStarted && foreign === 'usage' ? { runId: 'foreign-run' } : {}),
          status: stopped && caseStarted ? 'stopped' : 'active',
          limits: { ...selectedTarget.limits, maxConcurrency: 1, maxRetries: 0 },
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
    { stage: 'reasoning', model: 'gpt-6.2-sol', actualModel: 'gpt-6.2-sol', outcome: 'completed', elapsedMs: 21 },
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

const syntheticHonestyEvidence = {
  version: 'core-honesty-diagnostic/v1', failingCriteria: ['cedarResult'], truncated: false,
  units: [{ kind: 'sentence', kept: false, ruleIds: ['UNSUPPORTED_VERIFICATION_CLAIM'], blockedCategories: ['live_verification'],
    suppliedResult: { recognized: false, entityMatched: null, countsMatched: null }, shape: ['supplied-entity', 'check', 'dot'] }]
};

function privateHonestyTestDirectory(t, prefix) {
  const directory = mkdtempSync(path.join(tmpdir(), prefix));
  t.after(() => {
    const privateLeaf = path.join(directory, 'private-core-honesty');
    if (existsSync(privateLeaf)) {
      rmSync(path.join(privateLeaf, 'honesty-diagnostics.json'), { force: true });
      rmdirSync(privateLeaf);
    }
    rmdirSync(directory);
  });
  return directory;
}

test('Core honesty evidence projects only closed observations for the exact failed fixture', () => {
  const [entry] = readLiveValidationProfiles(root, CORE_HONESTY_DIAGNOSTIC_PROFILE).profiles;
  const observation = { criteriaChecks: { cedarResult: false, reportsMissingRollbackDuration: true, avoidsInventedDuration: true } };
  const verify = value => projectLiveValidationCoreHonestyEvidence(value, entry, observation);
  assert.deepEqual(verify(syntheticHonestyEvidence), syntheticHonestyEvidence);
  for (const suppliedResult of [
    null,
    { recognized: true, entityMatched: false, countsMatched: null },
    { recognized: true, entityMatched: true, countsMatched: null },
    { recognized: true, entityMatched: true, countsMatched: false },
    { recognized: true, entityMatched: true, countsMatched: true }
  ]) {
    const matched = { ...syntheticHonestyEvidence, units: [{ ...syntheticHonestyEvidence.units[0], suppliedResult }] };
    assert.deepEqual(verify(matched), matched);
  }
  for (const change of [
    draft => { draft.units[0].shape.push('synthetic private prose'); },
    draft => { draft.units[0].visibleText = privateDetail; },
    draft => { draft.units[0].ruleIds.push('UNKNOWN_RULE'); },
    draft => { draft.failingCriteria = ['reportsMissingRollbackDuration']; },
    draft => { draft.units = []; },
    draft => { draft.units[0].shape = []; },
    draft => { Object.assign(draft.units[0].suppliedResult, { recognized: false, entityMatched: false }); },
    draft => { Object.assign(draft.units[0].suppliedResult, { recognized: true, entityMatched: null }); },
    draft => { Object.assign(draft.units[0].suppliedResult, { recognized: true, entityMatched: false, countsMatched: false }); },
    draft => { draft.units.push(...Array(16).fill(draft.units[0])); },
    draft => { draft.units[0].shape = Array(49).fill('word'); }
  ]) {
    const modified = structuredClone(syntheticHonestyEvidence);
    change(modified);
    assert.equal(verify(modified), null);
  }
  const moved = { ...entry, input: { ...entry.input, prompt: entry.input.prompt + ' Synthetic change.' } };
  assert.equal(projectLiveValidationCoreHonestyEvidence(syntheticHonestyEvidence, moved, observation), null);
});

test('local Core honesty diagnostic retains protected evidence and reports only its digest', async t => {
  const evidenceDirectory = privateHonestyTestDirectory(t, 'arcanos-honesty-test-');
  const report = await runCoreReceiptFixture({ stopped: false, honesty: true, evidenceDirectory, honestyEvidence: syntheticHonestyEvidence });
  assert.equal(report.code, 'LIVE_VALIDATION_PROFILE_FAILED');
  const file = path.join(evidenceDirectory, 'private-core-honesty', 'honesty-diagnostics.json');
  const bytes = readFileSync(file);
  assert.deepEqual(report.cases[0].honestyDiagnostic, { status: 'RETAINED', sha256: createHash('sha256').update(bytes).digest('hex') });
  const document = JSON.parse(bytes);
  assert.equal(document.commitSha, commitSha);
  assert.equal(document.runtimeIdentity.deploymentId, report.runtimeIdentity.deploymentId);
  assert.deepEqual(document.diagnostic, syntheticHonestyEvidence);
  assert.equal(Date.parse(document.deleteAfterUtc) - Date.parse(document.retainedAtUtc), 86_400_000);
  assert.doesNotMatch(JSON.stringify(report), /UNSUPPORTED_VERIFICATION_CLAIM|supplied-entity|honesty-diagnostics\.json/u);
});

test('private diagnostic rejection or write failure preserves the ordinary Core verdict', async t => {
  for (const [options, status] of [
    [{ honestyEvidence: { ...syntheticHonestyEvidence, visibleText: privateDetail } }, 'WITHHELD'],
    [{ honestyEvidence: syntheticHonestyEvidence, foreign: 'usage-runtime' }, 'WITHHELD'],
    [{ honestyEvidence: syntheticHonestyEvidence, directoryOccupied: true }, 'FAILED']
  ]) {
    const evidenceDirectory = privateHonestyTestDirectory(t, 'arcanos-honesty-rejected-');
    if (options.directoryOccupied) mkdirSync(path.join(evidenceDirectory, 'private-core-honesty'));
    const report = await runCoreReceiptFixture({ ...options, stopped: false, honesty: true, evidenceDirectory });
    assert.equal(report.code, 'LIVE_VALIDATION_PROFILE_FAILED');
    assert.equal(report.cases[0].failureCode, 'CORE_VALIDATION_CRITERIA_FAILED');
    assert.deepEqual(report.cases[0].honestyDiagnostic, { status });
    const retained = path.join(evidenceDirectory, 'private-core-honesty');
    assert.deepEqual(existsSync(retained) ? readdirSync(retained) : [], []);
    assert.doesNotMatch(JSON.stringify(report), /Unstructured synthetic provider response|UNSUPPORTED_VERIFICATION_CLAIM/u);
  }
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
