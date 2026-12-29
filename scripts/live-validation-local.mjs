/** Local lifecycle for the existing isolated live-validation application. */
import { execFileSync, fork } from 'node:child_process';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { closeSync, constants, fstatSync, fsyncSync, lstatSync, mkdirSync, mkdtempSync,
  openSync, readSync, readdirSync, realpathSync, rmSync, rmdirSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { createConnection } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { assertValidationRoleCredentials, createValidationBuildManifest, requireValidation, validationHash } from './live-validation-bootstrap.mjs';
import {
  assertLiveValidationGamingEvidence, assertProfileRequirements, LIVE_VALIDATION_ACCEPTANCE_TRANSPORT_TIMEOUT_MS,
  projectLiveValidationCoreCase, projectLiveValidationGamingEvidence, projectLiveValidationGamingUsage,
  projectStoppedLiveValidationCoreStages, sanitizeLiveValidationUsage, validateLiveValidationPrivateAnswer
} from './live-validation-controller.mjs';
import {
  assertLiveValidationCoreBudget, isLiveValidationCoreDiagnosticProfile, liveValidationCoreCaseIds,
  LIVE_VALIDATION_CORE_FAILURE_CODES, LIVE_VALIDATION_DAEMON_PROFILE, LIVE_VALIDATION_DAEMON_RESILIENCE_PROFILE,
  projectLiveValidationCoreObservation
} from './live-validation-core-policy.mjs';
import {
  exerciseLiveValidationDaemon, isLiveValidationDaemonFailureCode, liveValidationDaemonFailureCode,
  resolveLiveValidationDaemonDriver, resolveLiveValidationDaemonScratchRoot, runNativeLiveValidationDaemon
} from './live-validation-daemon-client.mjs';
import { coordinatedLimits, coordinatedUsageComplete, COORDINATED_PROFILE, LIVE_VALIDATION_SEMANTIC_PROFILE, LIVE_VALIDATION_CONVERSATIONAL_CASE,
  VERSION_CASE, semanticGamingCaseLimits } from './live-validation-budget.mjs';
import { gamingFailureTextFilter, isGamingFailureCase, projectGamingFailure } from './live-validation-gaming-failure.mjs';
import { isSemanticLiveValidationSuite, readLiveValidationProfiles, scopedLiveValidationSuite } from './live-validation-profiles.mjs';
import { readProductionBuildIdentity } from './production-build-identity.mjs';
import { CORE_HONESTY_DIAGNOSTIC_PROFILE, matchesCoreHonestyDiagnosticCase,
  projectLiveValidationCoreHonestyEvidence } from './live-validation-core-honesty-evidence.mjs';

const FILE = fileURLToPath(import.meta.url);
const ROOT = path.resolve(path.dirname(FILE), '..');
const CHILD = '--isolated-live-validation-child';
const SHA = /^[a-f0-9]{40}$/u;
const HASH = /^[a-f0-9]{64}$/u;
const KEY = /^sk-[A-Za-z0-9_-]{29,4093}$/u;
const TEST_ORIGIN = /^http:\/\/127\.0\.0\.1:[1-9]\d{0,4}$/u;
const DAEMON_CASE_REVISION_FAILURES = ['LIVE_VALIDATION_GITHUB_METADATA_UNAVAILABLE',
  'LIVE_VALIDATION_PR_HEAD_GATE_FAILED', 'LIVE_VALIDATION_PR_BASE_MOVED'];
const CONTROL_TIMEOUT_MS = 15_000;
const CHILD_SHUTDOWN_TIMEOUT_MS = 20_000;
const SCRATCH_PREFIX = 'arcanos-local-validation-';
const ENV_ALLOWLIST = /^(?:PATH|SYSTEMROOT|WINDIR|COMSPEC|PATHEXT|SYSTEMDRIVE|WSL_INTEROP)$/iu;
const PRIVATE_HONESTY_FILE = 'honesty-diagnostics.json';
const CORE_HONESTY_RETENTION_MS = 24 * 60 * 60 * 1000;
// Every commit's runtime expects a PR number. A rehearsal without a PR sends the highest value it accepts, and reports null.
const NO_PR_NUMBER = 1_000_000_000;
const WINDOWS_PRIVATE_WRITER = fileURLToPath(new URL('./live-validation-daemon-private-answer.ps1', import.meta.url));

function isOutside(root, directory) {
  const relative = path.relative(root, directory);
  return relative === '..' || relative.startsWith('..' + path.sep) || path.isAbsolute(relative);
}

/** Publish only closed observations, after the owned directory and file are protected. */
function retainPrivateEvidence(root, document, gaming = false) {
  const directory = path.join(root, gaming ? 'private-' + document.caseId : 'private-core-honesty');
  const filename = gaming ? 'semantic-evidence.json' : PRIVATE_HONESTY_FILE;
  const file = path.join(directory, filename);
  const retainedAt = Date.now();
  const bytes = Buffer.from(JSON.stringify({ ...document, retainedAtUtc: new Date(retainedAt).toISOString(),
    deleteAfterUtc: new Date(retainedAt + CORE_HONESTY_RETENTION_MS).toISOString() }) + '\n', 'utf8');
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  let created = false;
  try {
    mkdirSync(directory, { mode: 0o700 });
    created = true;
    if (process.platform === 'win32') {
      const systemRoot = process.env.SystemRoot;
      requireValidation(systemRoot && path.isAbsolute(systemRoot), 'LIVE_VALIDATION_LOCAL_PROTECTED_EVIDENCE_FAILED');
      const powershell = path.join(systemRoot, 'System32/WindowsPowerShell/v1.0/powershell.exe');
      execFileSync(powershell, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'RemoteSigned', '-File',
        WINDOWS_PRIVATE_WRITER, '-ArtifactName', filename], {
        input: bytes, stdio: ['pipe', 'ignore', 'ignore'], windowsHide: true, timeout: CONTROL_TIMEOUT_MS,
        env: { SystemRoot: systemRoot, ARCANOS_DAEMON_PRIVATE_ANSWER_DIRECTORY: directory,
          ARCANOS_DAEMON_PRIVATE_ANSWER_SHA256: sha256 }
      });
    } else {
      const privateDirectory = lstatSync(directory);
      requireValidation(privateDirectory.isDirectory() && privateDirectory.uid === process.getuid()
        && (privateDirectory.mode & 0o077) === 0, 'LIVE_VALIDATION_LOCAL_PROTECTED_EVIDENCE_FAILED');
      const fd = openSync(file, constants.O_RDWR | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600);
      const readBack = Buffer.alloc(bytes.length);
      try {
        const stat = fstatSync(fd);
        requireValidation(stat.isFile() && stat.uid === process.getuid() && (stat.mode & 0o077) === 0,
          'LIVE_VALIDATION_LOCAL_PROTECTED_EVIDENCE_FAILED');
        writeFileSync(fd, bytes);
        fsyncSync(fd);
        requireValidation(readSync(fd, readBack, 0, bytes.length, 0) === bytes.length && readBack.equals(bytes),
          'LIVE_VALIDATION_LOCAL_PROTECTED_EVIDENCE_FAILED');
      } finally {
        readBack.fill(0);
        closeSync(fd);
      }
    }
    return { status: 'RETAINED', sha256 };
  } catch {
    if (created) {
      try { rmSync(file, { force: true }); } catch { /* Preserve the original outcome. */ }
      try { rmdirSync(directory); } catch { /* Only the owned empty leaf may be removed. */ }
    }
    return { status: 'FAILED' };
  } finally {
    bytes.fill(0);
  }
}

function code(error) {
  return /^(?:LIVE_VALIDATION|LOCAL_DAEMON|DEPLOYMENT_BUILD)_[A-Z0-9_]{1,100}$/u.test(error?.code ?? '')
    ? error.code : 'LIVE_VALIDATION_LOCAL_FAILED';
}

export function localValidationChildEnvironment(environment, scratch) {
  return { ...Object.fromEntries(Object.entries(environment).filter(([name]) => ENV_ALLOWLIST.test(name))),
    NODE_ENV: 'production', TZ: 'UTC', TEMP: scratch, TMP: scratch, TMPDIR: scratch,
    USERPROFILE: scratch, APPDATA: scratch, LOCALAPPDATA: scratch, XDG_CONFIG_HOME: scratch, XDG_DATA_HOME: scratch };
}

function loopbackClosed(origin) {
  return new Promise(resolve => {
    const socket = createConnection({ host: '127.0.0.1', port: Number(new URL(origin).port) });
    const finish = closed => { socket.destroy(); resolve(closed); };
    socket.once('connect', () => finish(false));
    socket.once('error', error => finish(error.code === 'ECONNREFUSED'));
    socket.setTimeout(1_000, () => finish(false));
  });
}

function localSignal(signal, timeoutMs) {
  const timeout = AbortSignal.timeout(timeoutMs);
  return signal ? AbortSignal.any([signal, timeout]) : timeout;
}

function childMessage(child, deadline, stopNative) {
  return new Promise((resolve, reject) => {
    let receiptTimer;
    const finish = (ok, value) => {
      child.off('message', onMessage);
      child.off('error', onError);
      child.off('close', onError);
      deadline.removeEventListener('abort', onAbort);
      clearTimeout(receiptTimer);
      if (ok) resolve(value);
      else reject(Object.assign(new Error('Local validation child stopped'), { code: 'LIVE_VALIDATION_LOCAL_CHILD_STOPPED' }));
    };
    const onMessage = value => {
      if (value?.checkHead !== true) finish(true, value);
    };
    const onError = () => finish(false);
    const onAbort = () => {
      if (!stopNative) return onError();
      // Keep the terminal receipt listener active during the bounded native shutdown.
      receiptTimer = setTimeout(onError, CHILD_SHUTDOWN_TIMEOUT_MS);
      void stopNative().catch(() => undefined);
    };
    if (deadline.aborted) return onError();
    child.on('message', onMessage);
    child.once('error', onError);
    child.once('close', onError);
    deadline.addEventListener('abort', onAbort, { once: true });
  });
}

/** Only the dedicated credential enters the owned child, over the private IPC pipe. */
function startChild(config, { scratch, assertCurrentHead, signal }) {
  const child = fork(FILE, [CHILD], { cwd: scratch, env: localValidationChildEnvironment(process.env, scratch),
    execArgv: [], windowsHide: true, stdio: ['ignore', 'ignore', 'ignore', 'ipc'] });
  const closed = new Promise(resolve => child.once('close', resolve));
  child.on('error', () => { /* startup and close are handled through the owned child */ });
  const send = message => new Promise((resolve, reject) => {
    child.send(message, error => error ? reject(error) : resolve());
  });
  child.on('message', async value => {
    if (value?.checkHead !== true) return;
    let headMatches = false;
    try {
      if (assertCurrentHead) {
        const deadline = localSignal(signal, CONTROL_TIMEOUT_MS);
        await assertCurrentHead(deadline);
        headMatches = !deadline.aborted;
      }
    }
    catch { /* The native runner must withhold dispatch. */ }
    await send({ headMatches }).catch(() => undefined);
  });
  let closePromise;
  const close = () => {
    closePromise ??= (async () => {
      if (child.connected) void send({ stop: true }).catch(() => undefined);
      // Offer the native driver time to abort, close the relay and discard its protected scratch state.
      const timer = setTimeout(() => child.kill('SIGKILL'), CHILD_SHUTDOWN_TIMEOUT_MS);
      try { await closed; } finally { clearTimeout(timer); }
    })();
    return closePromise;
  };
  return {
    async start(runSignal) {
      runSignal?.throwIfAborted();
      const native = config.mode === 'native';
      const deadline = localSignal(runSignal, config.mode === 'coordinated'
        ? Math.max(1, config.deadline - Date.now() - CHILD_SHUTDOWN_TIMEOUT_MS)
        : native ? config.target.limits.durationMs + CONTROL_TIMEOUT_MS : CONTROL_TIMEOUT_MS);
      const pending = childMessage(child, deadline, native ? close : undefined);
      const [, reply] = await Promise.all([send(config), pending]);
      return native && deadline.aborted ? { ...reply, stopped: true } : reply;
    },
    close
  };
}

async function checkNativeCurrentHead(signal) {
  const deadline = localSignal(signal, CONTROL_TIMEOUT_MS);
  const allowed = await new Promise(resolve => {
    const finish = value => {
      process.off('message', onMessage);
      deadline.removeEventListener('abort', onAbort);
      resolve(value);
    };
    const onMessage = value => {
      if (typeof value?.headMatches === 'boolean') finish(value.headMatches);
    };
    const onAbort = () => finish(false);
    if (deadline.aborted || !process.connected) return onAbort();
    process.on('message', onMessage);
    deadline.addEventListener('abort', onAbort, { once: true });
    process.send({ checkHead: true }, error => { if (error) onAbort(); });
  });
  requireValidation(allowed, 'LIVE_VALIDATION_PR_HEAD_GATE_FAILED');
}

async function childMain(config, signal) {
  const root = realpathSync(config.repositoryRoot);
  const manifest = createValidationBuildManifest(root, config.commitSha, 'runtime');
  requireValidation(validationHash(manifest) === validationHash(config.manifest), 'LIVE_VALIDATION_LOCAL_BUILD_MISMATCH');
  const build = readProductionBuildIdentity({ rootPath: root, env: { RAILWAY_GIT_COMMIT_SHA: config.commitSha } });
  requireValidation(build.status !== 'mismatch' && build.buildConfiguredGitSha === config.commitSha
    && build.artifactStatus === 'matches_build_receipt' && build.artifactDigest === config.workspaceArtifactSha256,
    'LIVE_VALIDATION_LOCAL_BUILD_MISMATCH');
  requireValidation(readdirSync(process.cwd()).length === 0, 'LIVE_VALIDATION_EMPTY_RUNTIME_DIRECTORY_REQUIRED');
  assertValidationRoleCredentials('runtime', process.env);
  const suite = readLiveValidationProfiles(root, config.profile);
  requireValidation(validationHash(scopedLiveValidationSuite(suite, config.gamingCase)) === config.profileHash, 'LIVE_VALIDATION_LOCAL_PROFILE_MISMATCH');
  if (config.mode === 'coordinated') {
    requireValidation(config.prNumber === 1631 && config.profile === COORDINATED_PROFILE
      && config.identity.sourceCommit === config.commitSha && config.identity.gamingCase === config.gamingCase,
    'LIVE_VALIDATION_COORDINATED_INVALID');
    const { runCoordinatedGaming } = await import(pathToFileURL(path.join(root, 'scripts/live-validation-gaming-coordinated.mjs')));
    return runCoordinatedGaming({ ...config, signal, beforeDispatch: config.credential ? checkNativeCurrentHead : undefined });
  }
  if (config.mode === 'native') {
    const { runLocalDaemonResilienceValidation } = await import(pathToFileURL(path.join(root, 'scripts/run-local-daemon-resilience-validation.mjs')));
    const receipt = await runLocalDaemonResilienceValidation([
      config.credential ? '--paid-authorized' : '--offline', config.windowsPython, config.scratch,
      config.commitSha, manifest.compiledSha256, String(config.prNumber)
    ], { signal, credential: config.credential, repositoryRoot: root,
      beforeDispatch: config.credential ? checkNativeCurrentHead : undefined,
      runtimeIdentity: config.identity, evidenceDirectory: config.evidenceDirectory });
    return { receipt };
  }
  const { createValidationRuntimeApplication } = await import(pathToFileURL(path.join(root, 'scripts/start-live-validation-runtime.mjs')));
  const { getRequestRemainingMs, runWithRequestAbortTimeout } = await import(pathToFileURL(path.join(root, 'packages/arcanos-runtime/dist/index.js')));
  const application = createValidationRuntimeApplication({ target: config.target, identity: config.identity, gamingCase: config.gamingCase, profileSuites: [suite],
    buildManifest: manifest, testToken: config.token, apiKey: config.credential,
    runRequest: runWithRequestAbortTimeout, getRemainingMs: getRequestRemainingMs });
  const server = createServer({ requestTimeout: 330_000, headersTimeout: 5_000, keepAliveTimeout: 1_000 }, application.handler);
  server.maxHeadersCount = 32;
  const close = () => { application.close(); server.closeAllConnections(); server.close(); };
  signal.addEventListener('abort', close, { once: true });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  if (signal.aborted) { close(); signal.throwIfAborted(); }
  const origin = 'http://127.0.0.1:' + server.address().port;
  const stopped = new Promise(resolve => signal.addEventListener('abort', resolve, { once: true }));
  await new Promise((resolve, reject) => process.send({ origin }, error => error ? reject(error) : resolve()));
  await stopped;
  return {};
}

function readReady(value, config) {
  const { buildManifest, readiness, ...identity } = value ?? {};
  const core = Boolean(liveValidationCoreCaseIds(config.target.profile));
  requireValidation(validationHash(identity) === validationHash(config.identity)
    && validationHash(buildManifest ?? null) === validationHash(config.manifest)
    && readiness?.providerCallsEnabled === false && readiness.durableWritesEnabled === false
    && readiness.modelCredentialBound === Boolean(config.credential)
    && readiness.gamingCase === config.gamingCase
    && readiness.captureGamingFailures === config.target.captureGamingFailures
    && (!config.target.captureGamingFailures || readiness.targetHash === validationHash(config.target))
    && (!config.gamingCase || validationHash(readiness.caseLimits ?? null) === validationHash(semanticGamingCaseLimits(config.gamingCase)))
    && Number.isSafeInteger(readiness.runtimeTimeMs)
    && (!core || readiness.targetHash === validationHash(config.target)
      && validationHash(readiness.coreBudget) === validationHash(assertLiveValidationCoreBudget(config.target))),
  'LIVE_VALIDATION_LOCAL_READY_MISMATCH');
  return readiness.runtimeTimeMs;
}

function localRequest(origin, config, signal, fetchImplementation) {
  requireValidation(TEST_ORIGIN.test(origin ?? '') && new URL(origin).origin === origin, 'LIVE_VALIDATION_LOCAL_ORIGIN_INVALID');
  return async (route, { method = 'GET', body, timeoutMs = CONTROL_TIMEOUT_MS, allowFailure = false,
    authenticated = true, signal: requestSignal = signal } = {}) => {
    const response = await fetchImplementation(new URL(route, origin), { method, redirect: 'error',
      signal: localSignal(requestSignal, timeoutMs),
      headers: { ...(authenticated ? { authorization: 'Bearer ' + config.token } : {}),
        'x-arcanos-source-commit': config.identity.sourceCommit, 'x-arcanos-deployment-id': config.identity.deploymentId,
        ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    if (!allowFailure) requireValidation(response.status === 200, 'LIVE_VALIDATION_LOCAL_RUNTIME_REQUEST_FAILED');
    const chunks = [];
    let bytes = 0;
    for await (const chunk of response.body ?? []) {
      bytes += chunk.byteLength;
      requireValidation(bytes <= 2 * 1024 * 1024, 'LIVE_VALIDATION_LOCAL_RESPONSE_LIMIT');
      chunks.push(chunk);
    }
    const value = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    return allowFailure ? { status: response.status, value } : value;
  };
}

// The primary check comes first. Only the mission and quest have replay checks.
const semanticChecks = {
  'gaming-semantic-mission': [1, 2, 3],
  'gaming-semantic-quest': [5, 4],
  'gaming-semantic-mechanic': [6],
  [LIVE_VALIDATION_CONVERSATIONAL_CASE]: [7],
  [VERSION_CASE]: [9]
};

/** Reconcile the private replay record with the independently projected
 * observation, cited sources and the exact operator-reviewed input. */
function validateSemanticEvidence(trace, entry, observed, answer, secrets) {
  const { query, candidateUrls } = entry.input;
  const expected = semanticChecks[entry.id].slice(1);
  const check = ok => requireValidation(ok, 'LIVE_VALIDATION_SEMANTIC_EVIDENCE_INVALID');
  const raw = JSON.stringify(trace)?.toLowerCase();
  check(raw && !secrets.some(secret => raw.includes(secret.toLowerCase()))
    && trace.version === 1 && trace.caseId === entry.id && trace.accepted === true
    && ['game', 'question', 'contractVersion', 'storagePolicy', 'spoilerTolerance', 'progressPoint']
      .every(key => trace[key] === query[key])
    && validationHash(trace.semanticAssistance) === validationHash(query.semanticAssistance)
    && trace.outcome?.accepted === true && trace.outcome.status === 200
    && trace.outcome.state === 'answer_ready' && trace.outcome.nextAction === 'answer'
    && validationHash(trace.answerUrls) === validationHash(answer.sources.map(item => item.url))
    && Array.isArray(trace.acquisition) && trace.acquisition.length === candidateUrls.length
    && Array.isArray(trace.records) && trace.records.length === observed.observation.selectedEvidenceCount
    && Array.isArray(trace.checks) && trace.checks.length === expected.length);
  if (entry.id === VERSION_CASE) {
    check(trace.requestedVersion === query.version && trace.effectivePatch === query.version
      && trace.freshnessStatus === 'unverified' && trace.applicabilityStatus === 'partially_verified'
      && typeof trace.scopedNotice === 'string' && trace.scopedNotice.includes(query.version) && answer.response.split(/\r?\n\r?\n/u).includes(trace.scopedNotice)
      && candidateUrls.every(url => trace.acquisition.some(item => item.url === url && item.patch === query.version
        && item.identity === 'verified' && item.compatibility === 'verified' && HASH.test(item.contentHash) && HASH.test(item.acquiredTextHash)
        && item.reasonCodes.includes('VALIDATED_RELEVANT_CONTENT'))));
  }
  if (entry.id === LIVE_VALIDATION_CONVERSATIONAL_CASE) {
    check(!trace.records.length && !trace.outcome.evidenceSelected && !trace.outcome.coverageSatisfied);
    return expected;
  }
  check(trace.outcome.clearDecision === 'accept' && trace.outcome.coverageSatisfied === true
    && trace.outcome.evidenceSelected === true && trace.outcome.answerCovered === true
    && (entry.id !== 'gaming-semantic-mechanic' || trace.outcome.functionSupported === true)
    && new Set(trace.records.map(item => item.recordId)).size === trace.records.length);
  for (const record of trace.records) {
    check(record.recordId && record.sourceId && record.identity === 'verified' && record.compatibility === 'verified'
      && record.revisionId === record.contentHash && HASH.test(record.contentHash)
      && typeof record.text === 'string' && record.text.trim()
      && record.textHash === createHash('sha256').update(record.text).digest('hex')
      && candidateUrls.includes(record.publicUrl) && trace.answerUrls[record.citation - 1] === record.publicUrl
      && trace.acquisition.some(item => item.candidateId === record.sourceId && item.contentHash === record.contentHash
        && item.url === record.publicUrl && HASH.test(item.acquiredTextHash)
        && item.reasonCodes.includes('VALIDATED_RELEVANT_CONTENT')));
  }
  for (const [position, number] of expected.entries()) {
    const item = trace.checks[position];
    const record = trace.records.find(row => row.recordId === item.recordId);
    check(item.check === number && item.status === 'PASS' && record
      && observed.evidence.result.citationIndices.includes(record.citation));
    if (number === 2) {
      check(item.passage && record.text.normalize('NFKC').replace(/\s+/gu, ' ').includes(item.passage));
    } else {
      const negatives = number === 3 ? ['forOtherMission', 'leadingOtherMission', 'trailingOtherMission', 'negative']
        : ['omitted', 'reversed'];
      check(item.command && item.replays?.original === true && item.replays.control === true
        && negatives.every(key => item.replays[key] === false));
    }
  }
  return expected;
}

/** One local owned process per selected profile. Authorization is verified by the universal controller. */
export async function runLocalLiveValidation({
  repositoryRoot, controllerRoot = ROOT, commitSha, prNumber, target, profile, gamingCase, artifact, profileHash, windowsPython,
  captureGamingFailures, confirmEncryptedCleanup,
  evidenceDirectory, paidAuthorized = false, rehearse = false, readCredential, signal, assertCurrentHead
}, dependencies = {}) {
  const started = performance.now();
  if (!paidAuthorized && !rehearse) return { status: 'NOT_RUN', code: 'LIVE_VALIDATION_PROVIDER_FREE_PLAN' };
  const makeManifest = dependencies.createBuildManifest ?? createValidationBuildManifest;
  const readSuite = dependencies.readProfiles ?? readLiveValidationProfiles;
  const start = dependencies.startChild ?? startChild;
  const core = Boolean(liveValidationCoreCaseIds(target?.profile));
  const semantic = profile === LIVE_VALIDATION_SEMANTIC_PROFILE;
  const coordinated = profile === COORDINATED_PROFILE;
  const startedAtMs = Date.now();
  let deadline;
  const coreHonestyDiagnostic = profile === CORE_HONESTY_DIAGNOSTIC_PROFILE;
  const native = profile === LIVE_VALIDATION_DAEMON_RESILIENCE_PROFILE;
  const daemon = profile === LIVE_VALIDATION_DAEMON_PROFILE;
  const executionPath = coordinated ? 'gaming-signed-mcp-transient'
    : native || daemon ? 'native-windows-daemon-isolated-relay' : core ? 'core-trinity-stateless' : 'gaming-hybrid-stateless';
  const scope = paidAuthorized ? 'LOCAL_LIVE_OPENAI' : 'LOCAL_PROVIDER_FREE_REHEARSAL';
  const result = { status: 'BLOCKED', scope, executionPath, prNumber, commitSha, profile, cases: [],
    ...(native || daemon ? { nativeClientStatus: 'NOT_RUN' } : {}) };
  if (semantic) result.checks = Array.from({ length: gamingCase === VERSION_CASE ? 9 : 8 }, (_, index) => ({
    check: index + 1, status: index === 7 && paidAuthorized ? 'BLOCKED' : 'NOT_RUN'
  }));
  let scratch;
  let scratchRoot;
  let child;
  let request;
  let origin;
  let plan;
  let runAttempted = false;
  let credential;
  let token;
  try {
    requireValidation(!(paidAuthorized && rehearse) && SHA.test(commitSha ?? '')
      && (rehearse && prNumber === null || Number.isSafeInteger(prNumber) && prNumber > 0 && prNumber <= 1_000_000_000) && target
      && (!target.profile || target.profile === profile), 'LIVE_VALIDATION_LOCAL_ARGUMENTS_INVALID');
    requireValidation(!paidAuthorized || typeof assertCurrentHead === 'function' && typeof readCredential === 'function',
      'LIVE_VALIDATION_LOCAL_AUTHORIZATION_REQUIRED');
    requireValidation(captureGamingFailures === target.captureGamingFailures && confirmEncryptedCleanup === captureGamingFailures
      && (captureGamingFailures === undefined || captureGamingFailures === true && semantic && isGamingFailureCase(gamingCase)
        && typeof evidenceDirectory === 'string' && path.isAbsolute(evidenceDirectory)),
    'LIVE_VALIDATION_GAMING_FAILURE_CAPTURE_NOT_AUTHORIZED');
    requireValidation(!native || (dependencies.platform ?? process.platform) === 'win32', 'LIVE_VALIDATION_DAEMON_WINDOWS_REQUIRED');
    signal?.throwIfAborted();
    const root = realpathSync(repositoryRoot);
    const manifest = makeManifest(root, commitSha, 'runtime');
    const workspaceArtifactSha256 = artifact?.workspaceArtifactSha256;
    requireValidation(manifest.sourceCommit === commitSha && HASH.test(manifest.compiledSha256)
      && HASH.test(workspaceArtifactSha256 ?? '')
      && (!paidAuthorized || artifact?.compiledSha256 === manifest.compiledSha256 && artifact?.treeSha === manifest.treeSha),
    'LIVE_VALIDATION_LOCAL_BUILD_MISMATCH');
    const suite = readSuite(controllerRoot, profile);
    requireValidation(semantic === isSemanticLiveValidationSuite(suite)
      && (!semantic || target.profile === profile && (!paidAuthorized || evidenceDirectory && path.isAbsolute(evidenceDirectory))),
    'LIVE_VALIDATION_LOCAL_PROFILE_MISMATCH');
    const selected = scopedLiveValidationSuite(suite, gamingCase);
    const reviewedHash = validationHash(selected);
    const runLimits = coordinated ? coordinatedLimits(gamingCase)
      : gamingCase === undefined ? target.limits : semanticGamingCaseLimits(gamingCase);
    if (coordinated) {
      requireValidation(prNumber === 1631 && target.profile === profile && selected.acceptanceProfile === profile
        && selected.profiles.length === runLimits.maxWorkflows && reviewedHash === profileHash,
      'LIVE_VALIDATION_COORDINATED_INVALID');
      // The reviewed target retains all six slots. Charge setup and cleanup
      // to the smaller deadline whenever the approval covers one slot.
      deadline = startedAtMs + runLimits.durationMs;
    } else if (!core) selected.profiles.forEach(entry => assertProfileRequirements(entry.expected));
    if (gamingCase) Object.assign(result, { gamingCase, caseLimits: runLimits });
    requireValidation(!paidAuthorized || profileHash === reviewedHash, 'LIVE_VALIDATION_LOCAL_PROFILE_MISMATCH');
    if (core) assertLiveValidationCoreBudget(target);
    if (coreHonestyDiagnostic) {
      requireValidation(core && suite.profiles.length === 1 && matchesCoreHonestyDiagnosticCase(suite.profiles[0])
        && typeof evidenceDirectory === 'string' && path.isAbsolute(evidenceDirectory),
      'LIVE_VALIDATION_LOCAL_CORE_HONESTY_EVIDENCE_REQUIRED');
    }
    if (native && paidAuthorized) requireValidation(typeof evidenceDirectory === 'string',
      'LIVE_VALIDATION_LOCAL_NATIVE_EVIDENCE_REQUIRED');
    if (evidenceDirectory !== undefined) {
      const stat = lstatSync(evidenceDirectory);
      requireValidation(stat.isDirectory() && !stat.isSymbolicLink(), 'LIVE_VALIDATION_LOCAL_EVIDENCE_DIRECTORY_INVALID');
    }
    scratchRoot = realpathSync(evidenceDirectory ?? dependencies.tempDirectory ?? tmpdir());
    requireValidation(isOutside(root, scratchRoot)
      && (!(coreHonestyDiagnostic || semantic || coordinated) || isOutside(realpathSync(controllerRoot), scratchRoot)),
      'LIVE_VALIDATION_LOCAL_SCRATCH_INSIDE_SOURCE');
    const resolveDriver = dependencies.resolveDaemonDriver ?? resolveLiveValidationDaemonDriver;
    const driver = native || daemon ? resolveDriver({ root, python: windowsPython }) : undefined;
    if (daemon && paidAuthorized && !dependencies.runDaemonDriver) {
      scratchRoot = resolveLiveValidationDaemonScratchRoot(driver, scratchRoot);
      requireValidation(isOutside(root, scratchRoot), 'LIVE_VALIDATION_LOCAL_SCRATCH_INSIDE_SOURCE');
    }
    if (paidAuthorized) {
      await assertCurrentHead(signal);
      signal?.throwIfAborted();
      const supplied = await readCredential({ signal });
      credential = Buffer.isBuffer(supplied) ? supplied.toString('ascii') : supplied;
      if (Buffer.isBuffer(supplied)) supplied.fill(0);
      requireValidation(KEY.test(credential ?? '') && !/^sk-(?:test|mock|example|placeholder|change[-_]?me|replace)(?:[-_]|$)/iu.test(credential),
        'LIVE_VALIDATION_LOCAL_VALIDATION_KEY_REQUIRED');
      signal?.throwIfAborted();
    }
    scratch = mkdtempSync(path.join(scratchRoot, SCRATCH_PREFIX));
    token = randomBytes(32).toString('hex');
    const identity = { role: 'runtime', sourceCommit: commitSha, target: 'local',
      ...(coordinated && gamingCase !== undefined ? { gamingCase } : {}),
      deploymentId: randomUUID(), buildManifestSha256: validationHash(manifest) };
    const runtimePr = prNumber ?? NO_PR_NUMBER;
    const config = { mode: coordinated ? 'coordinated' : native ? 'native' : 'runtime',
      ...(coordinated ? { deadline } : {}), repositoryRoot: root, scratch,
      commitSha, prNumber: runtimePr, profile, gamingCase, target, profileHash: reviewedHash, manifest, workspaceArtifactSha256, identity, token,
      ...(native && evidenceDirectory !== undefined ? { evidenceDirectory: scratchRoot } : {}),
      ...(driver ? { windowsPython: driver.interpreter } : {}), ...(credential ? { credential } : {}) };
    Object.assign(result, { artifact: manifest, profileHash: reviewedHash, modelRoster: target.models, runtimeIdentity: identity });
    child = start(config, { scratch, signal, assertCurrentHead: paidAuthorized ? assertCurrentHead : undefined });
    const reply = await child.start(signal);
    requireValidation(!reply?.error, reply?.error || 'LIVE_VALIDATION_LOCAL_CHILD_START_FAILED');
    if (coordinated) {
      requireValidation(TEST_ORIGIN.test(reply.origin) && reply.listenerClosed === true,
        'LIVE_VALIDATION_LOCAL_CLEANUP_FAILED');
      origin = reply.origin;
      const usage = paidAuthorized ? 'actualUsage' : 'syntheticUsage';
      const totals = reply[usage];
      requireValidation(reply.identityHash === validationHash(identity) && reply.profileHash === reviewedHash
        && reply.gamingCase === gamingCase
        && (gamingCase === undefined || validationHash(reply.caseLimits ?? null) === validationHash(runLimits))
        && ['PASS', 'FAILED'].includes(reply.status) && Array.isArray(reply.cases)
        && reply.cases.length <= selected.profiles.length
        && reply.cases.every((item, index) => item.caseId === selected.profiles[index].id)
        && (reply.status === 'FAILED' || reply.unauthenticatedAdmissionDenied === true
          && reply.cases.length === selected.profiles.length && reply.cases.every(item => item.status === 'PASS')
          && coordinatedUsageComplete(totals, runLimits)),
      'LIVE_VALIDATION_COORDINATED_RECEIPT_INVALID');
      Object.assign(result, { status: reply.status, code: code(reply), cases: reply.cases,
        unauthenticatedAdmissionDenied: reply.unauthenticatedAdmissionDenied, [usage]: reply[usage] });
    } else if (native) {
      const receipt = reply.receipt;
      requireValidation(receipt?.sourceCommit === commitSha && receipt?.compiledSha256 === manifest.compiledSha256
        && receipt?.prNumber === runtimePr && receipt?.scope === (paidAuthorized ? 'LOCAL_LIVE_OPENAI' : 'LOCAL_PROVIDER_FREE')
        && validationHash(receipt.runtimeIdentity) === validationHash(identity),
      'LIVE_VALIDATION_LOCAL_NATIVE_EVIDENCE_MISMATCH');
      result.status = receipt.status === 'PASS' && receipt.fixtureListenerClosed === true ? 'PASS' : 'FAILED';
      result.code = result.status === 'PASS' ? 'LIVE_VALIDATION_LOCAL_NATIVE_PASS' : code({ code: receipt.code });
      if (receipt.usage) result[paidAuthorized ? 'actualUsage' : 'syntheticUsage'] = receipt.usage;
      result.daemonEvidence = { ...receipt, prNumber };
      if (receipt.client) result.nativeClientStatus = receipt.client.passed === true ? 'PASS' : 'FAIL';
      if (result.nativeClientStatus === 'FAIL' && isLiveValidationDaemonFailureCode(receipt.client.failureCode)) {
        result.driverFailureCode = receipt.client.failureCode;
      }
      requireValidation(!reply.stopped && !signal?.aborted, 'LIVE_VALIDATION_LOCAL_CHILD_STOPPED');
    } else {
      origin = reply.origin;
      request = localRequest(origin, config, signal, dependencies.fetchImplementation ?? globalThis.fetch);
      const readyMs = readReady(await request('/ready'), config);
      plan = { runId: randomUUID(), prNumber: runtimePr, commitSha, runtimeDeploymentId: identity.deploymentId,
        profileHash: reviewedHash, expiresAtMs: readyMs + runLimits.durationMs, paidAuthorized: true,
        ...(captureGamingFailures ? { captureGamingFailures } : {}) };
      if (!paidAuthorized) {
        const denied = await request('/runs', { method: 'POST', body: plan, allowFailure: true, authenticated: false });
        requireValidation(denied.status === 401, 'LIVE_VALIDATION_LOCAL_REHEARSAL_AUTH_FAILED');
        const uncredentialed = await request('/runs', { method: 'POST', body: plan, allowFailure: true });
        requireValidation(uncredentialed.status === 403 && uncredentialed.value.error?.code === 'LIVE_VALIDATION_OPENAI_KEY_REQUIRED',
          'LIVE_VALIDATION_LOCAL_REHEARSAL_EGRESS_FAILED');
        Object.assign(result, { status: 'PASS', code: 'LIVE_VALIDATION_LOCAL_REHEARSAL_PASS',
          readinessVerified: true, unauthenticatedAdmissionDenied: true, credentialFreeAdmissionDenied: true });
      } else {
        await assertCurrentHead(signal);
        signal?.throwIfAborted();
        runAttempted = true;
        requireValidation((await request('/runs', { method: 'POST', body: plan })).runId === plan.runId,
          'LIVE_VALIDATION_RUNTIME_ADMISSION_FAILED');
        const usageTarget = { ...target, limits: runLimits };
        let previous = sanitizeLiveValidationUsage(await request('/usage'), { plan, target: usageTarget });
        requireValidation(previous.status === 'active' && previous.requests === 0 && previous.workflows === 0,
          'LIVE_VALIDATION_ACTUAL_PROVIDER_USAGE_FAILED');
        const executeCase = async (entry, requestSignal = signal) => {
          try {
            await assertCurrentHead(requestSignal);
          } catch (error) {
            // The relay deliberately hides upstream exceptions from the native CLI.
            if (daemon && !requestSignal?.aborted && DAEMON_CASE_REVISION_FAILURES.includes(error?.code)) {
              result.daemonCaseRevisionFailureCode = error.code;
            }
            throw error;
          }
          requestSignal?.throwIfAborted();
          const caseStarted = performance.now();
          const observed = { caseId: entry.id, status: 'FAILED' };
          result.cases.push(observed);
          const primary = semantic ? semanticChecks[entry.id][0] : undefined;
          if (semantic) result.checks[primary - 1].status = 'FAIL';
          const response = await request('/acceptance', { method: 'POST', body: { runId: plan.runId, caseId: entry.id, input: entry.input },
            timeoutMs: LIVE_VALIDATION_ACCEPTANCE_TRANSPORT_TIMEOUT_MS, signal: requestSignal });
          const rawUsage = await request('/usage');
          const usage = sanitizeLiveValidationUsage(rawUsage, { plan, target: usageTarget });
          result.actualUsage = usage;
          observed.elapsedMs = Math.round(performance.now() - caseStarted);
          requireValidation(response.caseId === entry.id && response.productionChanged === false && response.durableWrites === 0
            && response.playerPersistence === 0 && validationHash(response.identity) === validationHash(identity)
            && usage.workflows === previous.workflows + 1, 'LIVE_VALIDATION_PROFILE_FAILED');
          const secrets = [credential, token];
          requireValidation(response.gamingFailure === undefined || captureGamingFailures && response.profilePassed === false,
            'LIVE_VALIDATION_GAMING_FAILURE_CAPTURE_NOT_AUTHORIZED');
          if (core) {
            observed.observation = projectLiveValidationCoreObservation(response.observation, entry, target);
            observed.runtimeClaimedPass = response.profilePassed === true;
            const failureCode = response.failureCode;
            observed.failureCode = failureCode === null || LIVE_VALIDATION_CORE_FAILURE_CODES.includes(failureCode)
              ? failureCode : 'LIVE_VALIDATION_LOCAL_FAILED';
            if (usage.status === 'stopped' && validationHash(rawUsage.identity ?? null) === validationHash(identity)) {
              const providerStages = projectStoppedLiveValidationCoreStages({ entry, target, usageBefore: previous, usageAfter: usage, rawUsage });
              if (providerStages) observed.providerStages = providerStages;
            }
          }
          if (semantic) {
            // A failed semantic case closes the guard before the next usage
            // read. Retain the closed projection for diagnosis even then.
            Object.assign(observed, projectLiveValidationGamingEvidence(response, identity, primary !== 7));
            for (const item of response.privateSemantic?.checks ?? []) {
              if ([2, 3, 4].includes(item.check) && ['FAIL', 'BLOCKED'].includes(item.status)) {
                result.checks[item.check - 1].status = item.status;
              }
            }
            // A failed case stops the provider before this read. Retain the screened
            // comparison only after checking its independent ledger and closed observation.
            if (captureGamingFailures && response.profilePassed === false) {
              observed.failureCapture = { status: 'WITHHELD' };
              if (!requestSignal?.aborted && usage.status === 'stopped' && response.privateAnswer === undefined
                && response.gamingFailure && validationHash(rawUsage.identity ?? null) === validationHash(identity)) {
                try {
                  observed.actualUsage = projectLiveValidationGamingUsage(usage, previous, entry, suite);
                  const failure = projectGamingFailure(response.gamingFailure, { entry, identity, observation: observed.observation,
                    evidence: observed.evidence, ledger: rawUsage, isSafeText: gamingFailureTextFilter(entry, secrets) });
                  const serialized = failure && JSON.stringify(failure).toLowerCase();
                  if (serialized && !secrets.some(secret => serialized.includes(secret.toLowerCase()))) {
                    observed.failureCapture = retainPrivateEvidence(scratchRoot, {
                      commitSha, prNumber, profileHash: reviewedHash, caseId: entry.id, runId: plan.runId,
                      deploymentId: identity.deploymentId, reason: observed.observation.reason, ...failure
                    }, true);
                  }
                } catch { /* A diagnostic never changes the verdict. */ }
              }
            }
          }
          requireValidation(usage.status === 'active' && rawUsage.counts.pendingRequests === 0, 'LIVE_VALIDATION_PROFILE_FAILED');
          let answer;
          if (core) {
            const { privateAnswer, diagnosticEvidence, failureEvidence, ...projected } = projectLiveValidationCoreCase(response,
              { entry, target, usageBefore: previous, usageAfter: usage, rawUsage, secrets });
            requireValidation(failureEvidence === undefined, 'LIVE_VALIDATION_LOCAL_PRIVATE_CAPTURE_UNSUPPORTED');
            Object.assign(observed, projected);
            if (coreHonestyDiagnostic && response.profilePassed === false) {
              const diagnostic = !requestSignal?.aborted && validationHash(rawUsage.identity ?? null) === validationHash(identity)
                ? projectLiveValidationCoreHonestyEvidence(response.honestyEvidence, entry, projected.observation) : null;
              observed.honestyDiagnostic = diagnostic
                ? retainPrivateEvidence(scratchRoot, { prNumber, commitSha, profile, profileHash: reviewedHash,
                    caseId: entry.id, runId: plan.runId, runtimeIdentity: identity, diagnostic })
                : { status: 'WITHHELD' };
            }
            requireValidation(response.profilePassed === true && projected.replacementClearPassed !== false
              && (!isLiveValidationCoreDiagnosticProfile(profile) || projected.diagnosticContextPassed),
            'LIVE_VALIDATION_PROFILE_FAILED');
            answer = privateAnswer;
          } else {
            if (!semantic) Object.assign(observed, projectLiveValidationGamingEvidence(response, identity));
            requireValidation(response.profilePassed === true, 'LIVE_VALIDATION_PROFILE_FAILED');
            assertLiveValidationGamingEvidence(observed, entry);
            observed.actualUsage = projectLiveValidationGamingUsage(usage, previous, entry, suite);
            if (entry.expected.outcome === 'accepted') {
              const validated = validateLiveValidationPrivateAnswer(response.privateAnswer,
                { evidence: observed.evidence, observation: observed.observation, secrets });
              observed.answerArtifactSha256 = validationHash(validated);
              if (semantic) {
                const trace = response.privateSemantic;
                const checks = validateSemanticEvidence(trace, entry, observed, validated, secrets);
                requireValidation(usage.metadataRequests - previous.metadataRequests >= 0
                  && usage.metadataRequests - previous.metadataRequests <= 1
                  && usage.reservedSpendMicroUsd > previous.reservedSpendMicroUsd
                  && usage.observedSpendMicroUsd >= previous.observedSpendMicroUsd,
                'LIVE_VALIDATION_ACTUAL_PROVIDER_USAGE_FAILED');
                const { response: text, sources } = validated;
                observed.deliveryHash = validationHash({ response: text, sources });
                observed.privateEvidence = retainPrivateEvidence(scratchRoot, { commitSha, prNumber, profileHash,
                  caseId: entry.id, runId: plan.runId, deploymentId: identity.deploymentId, trace, answer: validated,
                  observation: observed.observation, verification: observed.verification, usage }, true);
                requireValidation(observed.privateEvidence.status === 'RETAINED', 'LIVE_VALIDATION_LOCAL_PROTECTED_EVIDENCE_FAILED');
                for (const number of [primary, ...checks]) result.checks[number - 1].status = 'PASS';
              }
            } else requireValidation(response.privateAnswer === undefined, 'LIVE_VALIDATION_PRIVATE_ANSWER_INVALID');
          }
          observed.status = 'PASS';
          previous = usage;
          return answer;
        };
        if (daemon) {
          result.daemonEvidence = await exerciseLiveValidationDaemon({ profiles: suite.profiles, executeCase, signal,
            runDriver: (input, options) => (dependencies.runDaemonDriver ?? runNativeLiveValidationDaemon)(
              driver, input, { ...options, tempDirectory: scratch }) });
          result.nativeClientStatus = 'PASS';
        } else for (const entry of selected.profiles) await executeCase(entry);
        requireValidation(previous.workflows === selected.profiles.length, 'LIVE_VALIDATION_WORKFLOW_COUNT_FAILED');
        if (semantic) {
          const required = selected.profiles.flatMap(entry => semanticChecks[entry.id]);
          requireValidation(previous.generationCalls === runLimits.maxRequests - runLimits.maxWorkflows && previous.auditCalls === 0
            && required.every(number => result.checks[number - 1].status === 'PASS'), 'LIVE_VALIDATION_PROFILE_FAILED');
        }
        Object.assign(result, { status: 'PASS', code: 'LIVE_VALIDATION_LOCAL_ACCEPTANCE_PASS' });
      }
    }
  } catch (error) {
    result.status = result.cases.length ? 'FAILED' : 'BLOCKED';
    result.code = signal?.aborted ? 'LIVE_VALIDATION_LOCAL_CANCELLED' : code(error);
    const driverFailureCode = daemon && !signal?.aborted ? liveValidationDaemonFailureCode(error) : undefined;
    if (driverFailureCode) Object.assign(result, { driverFailureCode, nativeClientStatus: 'FAIL' });
    if (runAttempted) {
      try { result.actualUsage = sanitizeLiveValidationUsage(await request('/usage', { signal: null }),
        { plan, target: result.caseLimits ? { ...target, limits: result.caseLimits } : target }); }
      catch { result.usageReadback = 'unavailable'; }
    }
  } finally {
    let stopped = !runAttempted;
    let processClosed = !child;
    let listenerClosed = !origin;
    let scratchRemoved = !scratch;
    if (request && runAttempted) {
      try { stopped = (await request('/stop', { method: 'POST', signal: null })).stopped === true; }
      catch { /* owned process shutdown remains mandatory */ }
    }
    if (child) try { await child.close(); processClosed = true; } catch { /* retain failure in evidence */ }
    if (origin && TEST_ORIGIN.test(origin)) listenerClosed = await (dependencies.loopbackClosed ?? loopbackClosed)(origin);
    if (scratch) {
      try {
        const stat = lstatSync(scratch);
        if (path.dirname(realpathSync(scratch)) === scratchRoot && stat.isDirectory() && !stat.isSymbolicLink()
          && path.basename(scratch).startsWith(SCRATCH_PREFIX)) {
          rmSync(scratch, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
          scratchRemoved = true;
        }
      } catch { /* retain failure in evidence */ }
    }
    result.cleanup = { status: processClosed && listenerClosed && scratchRemoved && (!semantic || stopped) ? 'PASS' : 'FAIL',
      stopped, processClosed, listenerClosed, scratchRemoved };
    if (result.cleanup.status !== 'PASS' && result.status === 'PASS') {
      Object.assign(result, { status: 'BLOCKED', code: 'LIVE_VALIDATION_LOCAL_CLEANUP_FAILED' });
    }
  }
  if (coordinated && Date.now() >= deadline) Object.assign(result, { status: 'FAILED', code: 'LIVE_VALIDATION_BUDGET_EXPIRED' });
  if ((semantic || coordinated || native && child) && signal?.aborted && result.status === 'PASS') {
    Object.assign(result, { status: 'BLOCKED', code: 'LIVE_VALIDATION_LOCAL_CANCELLED' });
  }
  if (native && child) {
    if (!result.daemonEvidence && (signal?.aborted || result.code === 'LIVE_VALIDATION_LOCAL_CHILD_STOPPED')) {
      result.nativeEvidenceStatus = 'UNAVAILABLE';
    }
  }
  result.elapsedMs = Math.round(performance.now() - started);
  const serialized = JSON.stringify(result);
  if ([credential, token].some(secret => secret && serialized.includes(secret))) {
    return { status: 'FAILED', scope, code: 'LIVE_VALIDATION_EVIDENCE_SECRET_REJECTED', cleanup: result.cleanup };
  }
  return result;
}

if (process.argv[1] && path.resolve(process.argv[1]) === FILE && process.argv[2] === CHILD && typeof process.send === 'function') {
  const abort = new AbortController();
  process.once('disconnect', () => abort.abort());
  process.once('SIGTERM', () => abort.abort());
  process.once('message', async config => {
    process.on('message', value => { if (value?.stop === true) abort.abort(); });
    try {
      const reply = await childMain(config, abort.signal);
      if ((config.mode === 'native' || config.mode === 'coordinated') && process.connected)
        await new Promise(resolve => process.send(reply, resolve));
      process.exit(0);
    } catch (error) {
      if (process.connected) await new Promise(resolve => process.send({ error: code(error) }, resolve));
      process.exit(1);
    }
  });
}
