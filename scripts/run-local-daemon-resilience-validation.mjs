/** Single-dispatch Windows acceptance for long delivery after a real CLI restart. */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { lstatSync, mkdirSync, mkdtempSync, realpathSync, rmSync, rmdirSync, writeFileSync } from 'node:fs';
import { createConnection } from 'node:net';
import path from 'node:path';
import { Readable } from 'node:stream';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { getRequestRemainingMs, runWithRequestAbortTimeout } from '@arcanos/runtime';
import { validationDirectoryHash, validationHash } from './live-validation-bootstrap.mjs';
import { readLiveValidationCredential } from './live-validation-credential.mjs';
import { projectLiveValidationCoreCase, sanitizeLiveValidationUsage } from './live-validation-controller.mjs';
import { LIVE_VALIDATION_DAEMON_MODELS, LIVE_VALIDATION_DAEMON_RESILIENCE_LIMITS,
  LIVE_VALIDATION_DAEMON_RESILIENCE_PROFILE } from './live-validation-core-policy.mjs';
import { assessLiveValidationDaemonRestart, resolveLiveValidationDaemonDriver,
  runNativeLiveValidationDaemon } from './live-validation-daemon-client.mjs';
import { startLiveValidationDaemonRelay } from './live-validation-daemon-relay.mjs';
import { readLiveValidationProfiles } from './live-validation-profiles.mjs';
import { createLiveValidationProvider } from './live-validation-provider.mjs';
import { createValidationRuntimeApplication } from './start-live-validation-runtime.mjs';

const originFetch = globalThis.fetch;
const marker = 'ARCANOS-DAEMON-END-MARKER-1618';
const headings = ['Aperture', 'Shutter Speed', 'ISO', 'Balancing Exposure', 'Creative Trade-offs'];
const providerEndpoint = 'https://api.openai.com/v1/responses';
const privateAnswerWriter = fileURLToPath(new URL('./live-validation-daemon-private-answer.ps1', import.meta.url));
const privateAnswerCaptureFailure = 'LOCAL_DAEMON_PRIVATE_ANSWER_CAPTURE_FAILED';
const sha256 = value => createHash('sha256').update(value).digest('hex');

function safeCode(error) {
  return typeof error?.code === 'string' && /^[A-Z0-9_]{3,100}$/u.test(error.code)
    ? error.code : 'LOCAL_DAEMON_VALIDATION_FAILED';
}

function relayListenerClosed(origin) {
  return new Promise(resolve => {
    const socket = createConnection({ host: '127.0.0.1', port: Number(new URL(origin).port) });
    const finish = closed => { socket.destroy(); resolve(closed); };
    socket.once('connect', () => finish(false));
    socket.once('error', error => finish(error.code === 'ECONNREFUSED'));
    socket.setTimeout(1_000, () => finish(false));
  });
}

function retainPrivateApprovedAnswer(storage, runId, answer, fingerprint) {
  const directory = path.join(storage, 'private-approved-' + runId);
  let bytes;
  let created = false;
  try {
    bytes = Buffer.from(answer, 'utf8');
    assert.equal(sha256(bytes), fingerprint);
    // Create an exclusive, empty directory before the Windows writer secures it.
    mkdirSync(directory);
    created = true;
    const systemRoot = process.env.SystemRoot;
    assert.ok(systemRoot && path.isAbsolute(systemRoot));
    const powershell = path.join(systemRoot, 'System32/WindowsPowerShell/v1.0/powershell.exe');
    // Default Windows clients block script files. Set the policy only for this child.
    execFileSync(powershell, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'RemoteSigned', '-File', privateAnswerWriter], {
      input: bytes, stdio: ['pipe', 'ignore', 'ignore'], windowsHide: true, timeout: 15_000,
      env: { SystemRoot: systemRoot, ARCANOS_DAEMON_PRIVATE_ANSWER_DIRECTORY: directory,
        ARCANOS_DAEMON_PRIVATE_ANSWER_SHA256: fingerprint }
    });
    return { status: 'RETAINED', sha256: fingerprint };
  } catch {
    // The writer removes any incomplete private file. Remove only our empty directory.
    if (created) { try { rmdirSync(directory); } catch { /* Preserve the original receipt. */ } }
    return { status: 'FAILED', code: privateAnswerCaptureFailure };
  } finally {
    bytes?.fill(0);
  }
}

function nativeDirectory(directory, ...outside) {
  const resolved = realpathSync(directory);
  const stat = lstatSync(directory);
  assert.ok(stat.isDirectory() && !stat.isSymbolicLink());
  for (const parent of outside) {
    const relative = path.relative(parent, resolved);
    assert.ok(relative === '..' || relative.startsWith('..' + path.sep) || path.isAbsolute(relative),
      'Use a protected directory outside the checkout and disposable runtime state.');
  }
  return resolved;
}

export async function runLocalDaemonResilienceValidation(args, {
  signal, credential, repositoryRoot = process.cwd(), beforeDispatch, runtimeIdentity, evidenceDirectory,
  checkRelayListenerClosed = relayListenerClosed
} = {}) {
  globalThis.fetch = async () => { throw Object.assign(new Error(), { code: 'UNEXPECTED_LOCAL_VALIDATION_EGRESS' }); };
  const [mode, python, scratch, expectedHead, expectedBuild, requestedPr] = args;
  const paid = mode === '--paid-authorized';
  const offlineRejected = mode === '--offline-rejected';
  const offlineQualityFailure = mode === '--offline-quality-failure';
  assert.ok((paid || mode === '--offline' || offlineRejected || offlineQualityFailure)
    && (args.length === (paid ? 5 : 3) || args.length === 6));
  assert.equal(process.platform, 'win32');
  const root = realpathSync(repositoryRoot);
  const runtimeDirectory = nativeDirectory(scratch, root);
  const storage = evidenceDirectory === undefined ? runtimeDirectory : nativeDirectory(evidenceDirectory, root, runtimeDirectory);
  const git = args => execFileSync('git', ['-c', 'core.fsmonitor=false', ...args],
    { cwd: root, encoding: 'utf8', timeout: 10_000 }).trim();
  const sourceCommit = git(['rev-parse', 'HEAD']);
  const compiledSha256 = validationDirectoryHash(path.join(root, 'dist'));
  const prNumber = requestedPr === undefined ? 1618 : Number(requestedPr);
  assert.ok(Number.isSafeInteger(prNumber) && prNumber > 0 && prNumber <= 1_000_000_000);
  if (paid || expectedHead !== undefined) {
    assert.equal(sourceCommit, expectedHead);
    assert.equal(compiledSha256, expectedBuild);
    assert.equal(git(['status', '--porcelain', '--untracked-files=all']), '');
  }
  process.env.ARC_LOG_PATH = path.join(runtimeDirectory, 'logs');
  const driver = resolveLiveValidationDaemonDriver({ root, python });
  const suite = readLiveValidationProfiles(root, LIVE_VALIDATION_DAEMON_RESILIENCE_PROFILE);
  const target = { profile: LIVE_VALIDATION_DAEMON_RESILIENCE_PROFILE,
    models: LIVE_VALIDATION_DAEMON_MODELS, limits: LIVE_VALIDATION_DAEMON_RESILIENCE_LIMITS };
  const identity = runtimeIdentity ?? { role: 'runtime', sourceCommit, deploymentId: randomUUID() };
  assert.equal(identity.role, 'runtime');
  assert.equal(identity.sourceCommit, sourceCommit);
  const runId = randomUUID();
  const testToken = randomBytes(32).toString('hex');
  const stdinKey = paid && credential === undefined ? await readLiveValidationCredential({ signal }) : undefined;
  const apiKey = paid ? credential ?? stdinKey.toString('ascii') : 'sk-local-fixture-' + randomBytes(24).toString('hex');
  stdinKey?.fill(0);
  signal?.throwIfAborted();
  const paragraphs = [
    'Aperture describes the relative size of the opening in a lens. A wider aperture admits more light and produces a shallower depth of field. The f-number represents the focal length divided by the diameter of that opening, so a smaller f-number means a wider aperture. This inverse relationship makes f/2 brighter than f/4 at the same shutter speed. At the same distance and focal length, stopping down can help keep both a landmark and nearby plants in acceptable focus.',
    'Shutter speed controls exposure duration, the time during which the sensor collects light. A faster shutter can freeze motion. A slower shutter can blur motion because the projected image of a moving subject travels across more pixels during a longer exposure. Try both shutter speeds with falling rain to see individual droplets or translucent streaks.',
    'Increasing ISO makes the rendered image brighter but can make noise more visible. ISO does not make the sensor collect more light. The limited signal from a dark scene may become more obviously noisy at high ISO. A brighter exposure obtained through aperture or shutter changes can provide a stronger signal before the camera renders the image.',
    'A faster shutter lets in less light, which you can offset with a wider aperture. If a cyclist moves through shade and into sunlight, a smaller aperture can compensate for the extra light while the shutter speed remains fixed. In dim light, a wider aperture can reduce the need for a higher ISO. A stable scene on a tripod can tolerate a longer exposure. Changing the shutter from 1/125 to 1/250 second halves the exposure duration. If all else stays fixed, opening the aperture by one stop restores the amount of light at the sensor.',
    'Exposure is both a technical and creative choice. For a portrait, choose shallow depth of field to soften the background, a shutter speed fast enough to freeze motion, and the lowest ISO that provides enough brightness with acceptable noise. A slower shutter can show motion deliberately in another scene. Even two images with the same brightness can render depth and movement differently.'
  ];
  const synthetic = headings.map((heading, index) => '## ' + heading + '\n\n' + paragraphs[index])
    .join('\n\n').replace('f-number', '**f-number**') + (offlineQualityFailure ? '' : '\n\n' + marker);
  let calls = 0;
  let claimed = false;
  let wire;
  let upstream;
  let transport;
  let client;
  let usage;
  let stage;
  let providerOutcome;
  let providerFailure;
  let approvedAnswerFingerprint;
  let serializedAnswerFingerprint;
  let qualityFailureAnswer;
  let outcomes;
  let fixtureListenerClosed = false;
  const start = performance.now();
  const app = createValidationRuntimeApplication({ target, identity, profileSuites: [suite],
    buildManifest: { sourceCommit, compiledSha256 }, testToken, apiKey, runRequest: runWithRequestAbortTimeout,
    getRemainingMs: getRequestRemainingMs, createProvider: options => {
      const provider = createLiveValidationProvider({ ...options,
      fetchImplementation: async (url, init) => {
        assert.equal(url, providerEndpoint);
        assert.equal(init.method, 'POST');
        assert.equal(calls, 0);
        assert.ok(!paid || claimed);
        const reserved = provider.snapshot();
        assert.equal(reserved.counts.pendingRequests, 1);
        assert.equal(reserved.usage.requests, 1);
        assert.equal(reserved.usage.generationCalls, 1);
        assert.ok(reserved.usage.reservedSpendMicroUsd > 0 && reserved.usage.reservedSpendMicroUsd <= 110_960);
        const body = JSON.parse(init.body);
        wire = { model: body.model, reasoningEffort: body.reasoning?.effort, outputLimit: body.max_output_tokens };
        assert.equal(wire.model, 'gpt-6.1-sol');
        assert.equal(wire.reasoningEffort, 'low');
        assert.equal(wire.outputLimit, 3_200);
        calls++;
        if (paid) return originFetch(url, { ...init, redirect: 'error' });
        return Response.json({ id: 'local-resilience-fixture', object: 'response',
          status: offlineRejected ? 'incomplete' : 'completed', model: body.model,
          ...(offlineRejected ? { incomplete_details: { reason: 'max_output_tokens' } } : {}),
          usage: { input_tokens: 100, output_tokens: 550, total_tokens: 650 },
          output: [{ type: 'message', role: 'assistant', content: [{ type: 'output_text', text: synthetic, annotations: [] }] }] });
      }
      });
      return { ...provider, async fetch(...args) {
        try { return await provider.fetch(...args); }
        catch (error) { providerFailure = safeCode(error); throw error; }
      } };
    }
  });
  async function invoke(method, url, body, requestSignal) {
    requestSignal?.throwIfAborted();
    const request = Readable.from(body ? [Buffer.from(JSON.stringify(body))] : []);
    Object.assign(request, { method, url, headers: { authorization: 'Bearer ' + testToken,
      'content-type': 'application/json', 'x-arcanos-source-commit': sourceCommit,
      'x-arcanos-deployment-id': identity.deploymentId } });
    const response = new EventEmitter();
    let status, value;
    response.writeHead = code => { status = code; };
    response.end = json => { value = JSON.parse(json); response.writableEnded = true; };
    const disconnect = () => {
      app.close();
      response.emit('close');
    };
    requestSignal?.addEventListener('abort', disconnect, { once: true });
    try { await app.handler(request, response); }
    finally { requestSignal?.removeEventListener('abort', disconnect); }
    return { status, value };
  }
  let relay;
  let driverDirectory;
  let driverScratchRemoved;
  let status = 'FAIL';
  let code;
  try {
    const ready = await invoke('GET', '/ready');
    assert.equal(ready.status, 200);
    assert.equal(ready.value.readiness.coreBudget.maxReservedSpendMicroUsd, 110_960);
    const plan = { runId, prNumber, commitSha: sourceCommit, runtimeDeploymentId: identity.deploymentId,
      profileHash: validationHash(suite), expiresAtMs: Date.now() + target.limits.durationMs, paidAuthorized: true };
    assert.equal((await invoke('POST', '/runs', plan)).status, 200);
    const readUsage = async () => (await invoke('GET', '/usage')).value;
    const initial = await readUsage();
    assert.equal(initial.limits.maxSpendMicroUsd, 2_000_000);
    assert.equal(initial.limits.maxRetries, 0);
    assert.equal(initial.limits.maxRequests, 1);
    const before = sanitizeLiveValidationUsage(initial, { plan, target });
    assert.equal(before.requests, 0);
    if (paid) {
      writeFileSync(path.join(storage, 'daemon-resilience-paid-claim.json'),
        JSON.stringify({ sourceCommit, compiledSha256, runId }), { flag: 'wx', mode: 0o600 });
      claimed = true;
    }
    relay = await startLiveValidationDaemonRelay({ profiles: suite.profiles, executeCase: async (entry, caseSignal) => {
      const dispatchSignal = signal ? AbortSignal.any([signal, caseSignal]) : caseSignal;
      await beforeDispatch?.(dispatchSignal);
      dispatchSignal.throwIfAborted();
      const result = await invoke('POST', '/acceptance', { runId, caseId: entry.id, input: entry.input }, dispatchSignal);
      const rawUsage = await readUsage();
      usage = sanitizeLiveValidationUsage(rawUsage, { plan, target });
      const observed = rawUsage.stages[0];
      if (observed) providerOutcome = { completed: observed.outcome === 'completed',
        code: observed.code ? safeCode({ code: observed.code }) : null };
      const failureCode = result.value?.failureCode ?? result.value?.error?.code;
      upstream = { httpStatus: result.status, profilePassed: result.value?.profilePassed === true,
        approvedAnswerAvailable: result.value?.approvedAnswerAvailable === true,
        failureCode: failureCode ? safeCode({ code: failureCode }) : null,
        criteriaChecks: result.value?.observation?.criteriaChecks,
        longResponseEvidence: result.value?.longResponseEvidence };
      // Keep the driver alive so its replacement console can observe the
      // relay's authoritative job failure and clear the original pending record.
      if (!upstream.approvedAnswerAvailable) throw new Error('LOCAL_DAEMON_UPSTREAM_REJECTED');
      approvedAnswerFingerprint = upstream.longResponseEvidence?.approvedSha256;
      if (typeof result.value.privateAnswer === 'string') serializedAnswerFingerprint = sha256(result.value.privateAnswer);
      const projected = projectLiveValidationCoreCase(result.value, { entry, target, usageBefore: before,
        usageAfter: usage, rawUsage, secrets: [apiKey, testToken] });
      stage = projected.providerStages[0];
      if (result.value.profilePassed === false && result.value.failureCode === 'CORE_VALIDATION_CRITERIA_FAILED') {
        qualityFailureAnswer = projected.privateAnswer;
      }
      return { answer: projected.privateAnswer, tokens: stage.inputTokens + stage.outputTokens,
        costMicroUsd: stage.estimatedCostMicroUsd, model: stage.actualModel };
    } });
    driverDirectory = mkdtempSync(path.join(runtimeDirectory, 'daemon-driver-'));
    client = await runNativeLiveValidationDaemon(driver, relay.input,
      { includeFailureReceipt: true, signal, tempDirectory: driverDirectory });
    transport = relay.snapshot();
    outcomes = assessLiveValidationDaemonRestart(client, transport,
      { approved: approvedAnswerFingerprint, serialized: serializedAnswerFingerprint, usage, calls });
    outcomes.backendBehavioralQuality = upstream?.approvedAnswerAvailable ? (upstream.profilePassed ? 'PASS' : 'FAIL') : 'NOT_RUN';
    const basePassed = client.passed === true && ['asyncAdmission', 'originalJobPreserved', 'protectedPendingState',
      'duplicateGenerationPrevention', 'pendingCleanup', 'processCleanup'].every(key => outcomes[key] === 'PASS');
    const completionPassed = ['approvedAnswerDelivery', 'successfulRestartRecovery', 'exactlyOncePersistence']
      .every(key => outcomes[key] === 'PASS');
    if (!basePassed) {
      code = client.failureCode ?? 'LOCAL_DAEMON_RESTART_EVIDENCE_FAILED';
    } else if (offlineRejected) {
      if (outcomes.terminalFailureRecovery === 'PASS' && outcomes.failedJobLeftNoConversation === 'PASS'
          && upstream?.approvedAnswerAvailable === false && providerOutcome?.completed === false
          && providerOutcome.code === 'LIVE_VALIDATION_GENERATION_INCOMPLETE') status = 'PASS';
      else code = 'LOCAL_DAEMON_REJECTION_EVIDENCE_FAILED';
    } else if (!completionPassed) {
      code = upstream?.failureCode ?? 'LOCAL_DAEMON_DELIVERY_EVIDENCE_FAILED';
    } else if (offlineQualityFailure) {
      const checks = upstream.longResponseEvidence?.approvedCriteriaChecks;
      if (outcomes.backendBehavioralQuality === 'FAIL' && upstream.longResponseEvidence?.criterion === 'ANSWER_FINAL_MARKER'
          && checks?.finalMarker === false && Object.entries(checks).every(([key, passed]) => key === 'finalMarker' || passed)
          && client.finalMarkerVerified === false) status = 'PASS';
      else code = 'LOCAL_DAEMON_QUALITY_FAILURE_EXPECTED';
    } else if (outcomes.backendBehavioralQuality === 'PASS' && client.finalMarkerVerified === true) {
      status = 'PASS';
    } else {
      code = upstream?.failureCode ?? 'LOCAL_DAEMON_QUALITY_EVIDENCE_FAILED';
    }
  } catch (error) {
    code = signal?.aborted ? 'LIVE_VALIDATION_CANCELLED' : safeCode(error);
  } finally {
    if (driverDirectory) {
      try {
        // The driver may be terminated before Python can remove its profile.
        const resolved = realpathSync(driverDirectory);
        const stat = lstatSync(driverDirectory);
        assert.ok(stat.isDirectory() && !stat.isSymbolicLink()
          && resolved === driverDirectory && path.dirname(resolved) === runtimeDirectory);
        rmSync(resolved, { recursive: true, maxRetries: 3, retryDelay: 100 });
        driverScratchRemoved = true;
      } catch {
        driverScratchRemoved = false;
        status = 'FAIL';
        code = 'LOCAL_DAEMON_DRIVER_SCRATCH_CLEANUP_FAILED';
      }
    }
    if (relay) {
      await relay.close();
      transport ??= relay.snapshot();
      fixtureListenerClosed = await checkRelayListenerClosed(relay.input.origin);
      if (!fixtureListenerClosed) {
        status = 'FAIL';
        code = 'LOCAL_DAEMON_FIXTURE_LISTENER_NOT_CLOSED';
      }
    }
    app.close();
  }
  if (signal?.aborted && status === 'PASS') {
    status = 'FAIL';
    code = 'LIVE_VALIDATION_CANCELLED';
  }
  const privateApprovedAnswerRetention = qualityFailureAnswer === undefined ? undefined
    : retainPrivateApprovedAnswer(storage, runId, qualityFailureAnswer, approvedAnswerFingerprint);
  qualityFailureAnswer = undefined;
  if (status === 'PASS' && offlineQualityFailure && privateApprovedAnswerRetention?.status !== 'RETAINED') {
    status = 'FAIL';
    code = privateAnswerCaptureFailure;
  }
  // Keep receipt fields limited to the trusted driver's projected output and usage facts.
  const flagKeys = ['passed', 'restartObserved', 'protectedPendingObserved', 'fullAnswerDisplayed',
    'finalMarkerVerified', 'pendingCleared', 'gracefulExit', 'terminalFailureDisplayed', 'fixtureProcessesStopped'];
  const countKeys = ['directTurns', 'recoveredTurns', 'unexpectedEgress', 'answerBytes', 'sectionCount',
    'retrievedTokens', 'retrievedCostMicroUsd', 'durableTokens', 'durableCostMicroUsd'];
  const fingerprintKeys = ['retrievedJobFingerprint', 'retrievedAnswerFingerprint', 'terminalRenderFingerprint', 'deliveryFingerprint'];
  const fingerprint = value => typeof value === 'string' && /^[a-f0-9]{64}$/u.test(value) ? value : undefined;
  const safeClient = client && {
    ...Object.fromEntries(flagKeys.map(key => [key, client[key] === true])),
    ...Object.fromEntries(countKeys.filter(key => Number.isSafeInteger(client[key])).map(key => [key, client[key]])),
    ...Object.fromEntries(fingerprintKeys.map(key => [key, fingerprint(client[key])])),
    persistedAnswerFingerprint: fingerprint(client.answerFingerprint),
    deliveredAnswerFingerprint: client.fullAnswerDisplayed === true ? fingerprint(client.answerFingerprint) : undefined,
    failureCode: client.failureCode === null ? null : safeCode({ code: client.failureCode })
  };
  if (outcomes) outcomes.listenerCleanup = fixtureListenerClosed ? 'PASS' : 'FAIL';
  const result = { status, code, scope: paid ? 'LOCAL_LIVE_OPENAI' : 'LOCAL_PROVIDER_FREE', prNumber,
    sourceCommit, compiledSha256, runtimeIdentity: identity, runId, elapsedMs: Math.round(performance.now() - start),
    generationRequests: paid ? calls : 0, syntheticRequests: paid ? 0 : calls,
    retries: 0, spendCeilingMicroUsd: 2_000_000, upstream, wire, usage, stage, providerOutcome, providerFailure,
    approvedAnswerFingerprint: fingerprint(approvedAnswerFingerprint),
    serializedAnswerFingerprint: fingerprint(serializedAnswerFingerprint),
    privateApprovedAnswerRetention,
    transport, client: safeClient, outcomes, terminalFailureVerified: outcomes?.terminalFailureRecovery === 'PASS',
    fixtureListenerClosed, driverScratchRemoved };
  if (claimed) {
    try {
      writeFileSync(path.join(storage, 'receipt-' + runId + '.json'), JSON.stringify(result, null, 2) + '\n',
        { flag: 'wx', mode: 0o600 });
    } catch {
      result.receiptWriteFailure = 'LOCAL_DAEMON_RECEIPT_WRITE_FAILED';
      if (result.status === 'PASS') {
        result.status = 'FAIL';
        result.code = result.receiptWriteFailure;
      }
    }
  }
  return result;
}

function printReceipt(result) {
  return new Promise((resolve, reject) => {
    process.stdout.write(JSON.stringify(result) + '\n', error => error ? reject(error) : resolve());
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const abort = new AbortController();
  const cancel = () => abort.abort();
  process.once('SIGINT', cancel);
  process.once('SIGTERM', cancel);
  let result;
  try { result = await runLocalDaemonResilienceValidation(process.argv.slice(2), { signal: abort.signal }); }
  catch (error) { result = { status: 'BLOCKED', code: safeCode(error) }; }
  await printReceipt(result);
  // The relay and native child are closed. Release unrelated backend timers.
  process.exit(result.status === 'PASS' ? 0 : 1);
}
