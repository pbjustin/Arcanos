/** Single-dispatch Windows acceptance for long delivery after a real CLI restart. */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { lstatSync, realpathSync, writeFileSync } from 'node:fs';
import { createConnection } from 'node:net';
import path from 'node:path';
import { Readable } from 'node:stream';
import { getRequestRemainingMs, runWithRequestAbortTimeout } from '@arcanos/runtime';
import { validationDirectoryHash, validationHash } from './live-validation-bootstrap.mjs';
import { projectLiveValidationCoreCase, sanitizeLiveValidationUsage } from './live-validation-controller.mjs';
import { LIVE_VALIDATION_DAEMON_MODELS, LIVE_VALIDATION_DAEMON_RESILIENCE_LIMITS,
  LIVE_VALIDATION_DAEMON_RESILIENCE_PROFILE } from './live-validation-core-policy.mjs';
import { resolveLiveValidationDaemonDriver, runNativeLiveValidationDaemon } from './live-validation-daemon-client.mjs';
import { startLiveValidationDaemonRelay } from './live-validation-daemon-relay.mjs';
import { readLiveValidationProfiles } from './live-validation-profiles.mjs';
import { createLiveValidationProvider } from './live-validation-provider.mjs';
import { createValidationRuntimeApplication } from './start-live-validation-runtime.mjs';

const originFetch = globalThis.fetch;
const marker = 'ARCANOS-DAEMON-LONG-RESPONSE-VERIFIED';
const headings = ['Aperture', 'Shutter Speed', 'ISO', 'Balancing Exposure', 'Creative Trade-offs'];
const providerEndpoint = 'https://api.openai.com/v1/responses';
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

async function readCredential() {
  const buffer = Buffer.alloc(4_096);
  let length = 0;
  try {
    for await (const chunk of process.stdin) {
      try {
        assert.ok(length + chunk.length <= buffer.length);
        chunk.copy(buffer, length);
        length += chunk.length;
      } finally { chunk.fill(0); }
    }
    const key = buffer.toString('ascii', 0, length);
    assert.match(key, /^sk-[A-Za-z0-9_-]{29,4093}$/u);
    return key;
  } finally { buffer.fill(0); }
}

async function run() {
  globalThis.fetch = async () => { throw Object.assign(new Error(), { code: 'UNEXPECTED_LOCAL_VALIDATION_EGRESS' }); };
  const [mode, python, scratch, expectedHead, expectedBuild] = process.argv.slice(2);
  const paid = mode === '--paid-authorized';
  const offlineRejected = mode === '--offline-rejected';
  assert.ok((paid || mode === '--offline' || offlineRejected) && process.argv.length === (paid ? 7 : 5));
  assert.equal(process.platform, 'win32');
  const root = process.cwd();
  const storage = realpathSync(scratch);
  assert.ok(lstatSync(scratch).isDirectory() && !lstatSync(scratch).isSymbolicLink());
  const relative = path.relative(root, storage);
  assert.ok(relative === '..' || relative.startsWith('..' + path.sep), 'Use a private evidence directory outside the checkout.');
  const git = args => execFileSync('git', ['-c', 'core.fsmonitor=false', ...args],
    { cwd: root, encoding: 'utf8', timeout: 10_000 }).trim();
  const sourceCommit = git(['rev-parse', 'HEAD']);
  const compiledSha256 = validationDirectoryHash(path.join(root, 'dist'));
  if (paid) {
    assert.equal(sourceCommit, expectedHead);
    assert.equal(compiledSha256, expectedBuild);
    assert.equal(git(['status', '--porcelain', '--untracked-files=all']), '');
  }
  process.env.ARC_LOG_PATH = path.join(storage, 'logs');
  const driver = resolveLiveValidationDaemonDriver({ root, python });
  const suite = readLiveValidationProfiles(root, LIVE_VALIDATION_DAEMON_RESILIENCE_PROFILE);
  const target = { profile: LIVE_VALIDATION_DAEMON_RESILIENCE_PROFILE,
    models: LIVE_VALIDATION_DAEMON_MODELS, limits: LIVE_VALIDATION_DAEMON_RESILIENCE_LIMITS };
  const identity = { role: 'runtime', sourceCommit, deploymentId: randomUUID() };
  const runId = randomUUID();
  const testToken = randomBytes(32).toString('hex');
  const apiKey = paid ? await readCredential() : 'sk-local-fixture-' + randomBytes(24).toString('hex');
  const paragraphs = [
    'Aperture describes the relative size of the opening in a lens. A wider opening admits more light during a given exposure and tends to create a shallower zone of apparent sharpness. The f-number represents the focal length divided by the diameter of that opening, so a smaller f-number means a wider aperture. This inverse relationship makes f/2 brighter than f/4 at the same shutter speed.',
    'Shutter speed is the time during which the sensor collects light. A short exposure tends to show moving subjects with fewer visible streaks. A longer exposure allows the projected image of a moving object to travel across more pixels, which creates blur. A fast shutter can freeze a raindrop while a slow shutter can portray the path of falling rain as translucent lines.',
    'ISO describes the camera sensitivity setting used to render an exposure. Raising ISO can make the recorded image brighter but does not make the lens collect more light. The limited signal from a dark scene can become more visibly noisy at a high setting. A brighter exposure obtained through aperture or shutter changes can provide a stronger signal before the camera renders the image.',
    'The three settings offer different trade-offs. If a cyclist moves through shade and into sunlight, a smaller aperture can compensate for the extra light while the shutter speed remains fixed. In an evening scene, a wider aperture can reduce the need for a high ISO. A scene with moving leaves may favor a shorter exposure, whereas a stable scene on a tripod can tolerate a longer one.',
    'Exposure is both a technical and creative choice. Shallow focus can separate a portrait subject from a busy background. A slower shutter can show motion as a deliberate feature of the photograph. Each adjustment changes a different visual property, so several images with similar brightness can still communicate movement, space and texture in very different ways. The subject usually determines which trade-off matters most.'
  ];
  const synthetic = headings.map((heading, index) => '## ' + heading + '\n\n' + paragraphs[index])
    .join('\n\n').replace('f-number', '**f-number**') + (offlineRejected ? '' : '\n\n' + marker);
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
  let terminalFailureVerified = false;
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
        const body = JSON.parse(init.body);
        wire = { model: body.model, reasoningEffort: body.reasoning?.effort, outputLimit: body.max_output_tokens };
        assert.equal(wire.model, 'gpt-6.1-sol');
        assert.equal(wire.reasoningEffort, 'low');
        assert.equal(wire.outputLimit, 3_200);
        calls++;
        if (paid) return originFetch(url, { ...init, redirect: 'error' });
        return Response.json({ id: 'local-resilience-fixture', object: 'response', status: 'completed', model: body.model,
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
  async function invoke(method, url, body, signal) {
    const request = Readable.from(body ? [Buffer.from(JSON.stringify(body))] : []);
    Object.assign(request, { method, url, headers: { authorization: 'Bearer ' + testToken,
      'content-type': 'application/json', 'x-arcanos-source-commit': sourceCommit,
      'x-arcanos-deployment-id': identity.deploymentId } });
    const response = new EventEmitter();
    let status, value;
    response.writeHead = code => { status = code; };
    response.end = json => { value = JSON.parse(json); response.writableEnded = true; };
    const disconnect = () => response.emit('close');
    signal?.addEventListener('abort', disconnect, { once: true });
    try { await app.handler(request, response); }
    finally { signal?.removeEventListener('abort', disconnect); }
    return { status, value };
  }
  let relay;
  let status = 'FAIL';
  let code;
  try {
    const ready = await invoke('GET', '/ready');
    assert.equal(ready.status, 200);
    assert.equal(ready.value.readiness.coreBudget.maxReservedSpendMicroUsd, 110_960);
    const plan = { runId, prNumber: 1618, commitSha: sourceCommit, runtimeDeploymentId: identity.deploymentId,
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
    let answerFingerprint;
    relay = await startLiveValidationDaemonRelay({ profiles: suite.profiles, executeCase: async (entry, signal) => {
      const result = await invoke('POST', '/acceptance', { runId, caseId: entry.id, input: entry.input }, signal);
      const rawUsage = await readUsage();
      usage = sanitizeLiveValidationUsage(rawUsage, { plan, target });
      const observed = rawUsage.stages[0];
      if (observed) providerOutcome = { completed: observed.outcome === 'completed',
        code: observed.code ? safeCode({ code: observed.code }) : null };
      const failureCode = result.value?.failureCode ?? result.value?.error?.code;
      upstream = { httpStatus: result.status, profilePassed: result.value?.profilePassed === true,
        failureCode: failureCode ? safeCode({ code: failureCode }) : null,
        criteriaChecks: result.value?.observation?.criteriaChecks,
        longResponseEvidence: result.value?.longResponseEvidence };
      // Keep the driver alive so its replacement console can observe the
      // relay's authoritative job failure and clear the original pending record.
      if (!upstream.profilePassed) throw new Error('LOCAL_DAEMON_UPSTREAM_REJECTED');
      const projected = projectLiveValidationCoreCase(result.value, { entry, target, usageBefore: before,
        usageAfter: usage, rawUsage, secrets: [apiKey, testToken] });
      stage = projected.providerStages[0];
      answerFingerprint = sha256(projected.privateAnswer);
      return { answer: projected.privateAnswer, tokens: stage.inputTokens + stage.outputTokens,
        costMicroUsd: stage.estimatedCostMicroUsd, model: stage.actualModel };
    } });
    client = await runNativeLiveValidationDaemon(driver, relay.input, { includeFailureReceipt: true });
    transport = relay.snapshot();
    assert.equal(client.passed, true, client.failureCode);
    assert.equal(client.protectedPendingObserved, true);
    assert.equal(client.pendingCleared, true);
    assert.equal(client.restartObserved, true);
    assert.equal(client.gracefulExit, true);
    assert.equal(client.fixtureProcessesStopped, true);
    assert.equal(client.directTurns, 0);
    assert.equal(client.unexpectedEgress, 0);
    assert.equal(transport.directRequests, 0);
    assert.equal(transport.asyncRequests, 1);
    assert.ok(transport.pendingReads >= 1);
    assert.equal(transport.rejectedRequests, 0);
    if (client.terminalFailureDisplayed === true) {
      assert.equal(client.asyncDisplayed, false);
      assert.equal(client.recoveredTurns, 0);
      assert.equal(transport.completedReads, 0);
      assert.equal(transport.failedReads, 1);
      terminalFailureVerified = true;
      if (offlineRejected) {
        assert.equal(providerOutcome?.completed, true);
        assert.equal(upstream?.failureCode, 'CORE_VALIDATION_UNACCEPTABLE_OUTPUT');
        assert.equal(upstream.longResponseEvidence?.stage, 'authority-format');
        assert.equal(upstream.longResponseEvidence?.criterion, 'MARKER_ABSENT');
        assert.equal(upstream.longResponseEvidence?.expectedSections, 5);
        assert.equal(upstream.longResponseEvidence?.extractedSections, 5);
        assert.equal(upstream.longResponseEvidence?.markerPresent, false);
        assert.equal(calls, 1);
        status = 'PASS';
      } else {
        code = upstream?.failureCode ?? 'LOCAL_DAEMON_JOB_FAILED';
      }
    } else {
      assert.equal(offlineRejected, false);
      assert.equal(upstream?.longResponseEvidence?.criterion, 'PASSED');
      assert.equal(upstream.longResponseEvidence.approvedSections, 5);
      assert.equal(upstream.longResponseEvidence.exactFinalMarker, true);
      assert.equal(upstream.longResponseEvidence.approvedExactFinalMarker, true);
      assert.equal(upstream.longResponseEvidence.honestyFilteredMarker, true);
      assert.equal(upstream.longResponseEvidence.enforcedMarker, true);
      if (!paid) assert.equal(upstream.longResponseEvidence.requiredBodyComparison, 'normalized');
      assert.equal(client.asyncDisplayed, true);
      assert.equal(client.fullAnswerDisplayed, true);
      assert.equal(client.finalMarkerVerified, true);
      assert.equal(client.recoveredTurns, 1);
      assert.equal(client.durableTokens, usage.observedTotalTokens);
      assert.equal(client.durableCostMicroUsd, usage.observedSpendMicroUsd);
      assert.equal(client.answerFingerprint, answerFingerprint);
      assert.equal(client.deliveryFingerprint, transport.deliveryFingerprint);
      assert.equal(transport.completedReads, 1);
      assert.equal(transport.failedReads, 0);
      assert.equal(calls, 1);
      status = 'PASS';
    }
  } catch (error) {
    code = safeCode(error);
  } finally {
    if (relay) {
      await relay.close();
      transport ??= relay.snapshot();
      fixtureListenerClosed = await relayListenerClosed(relay.input.origin);
      if (!fixtureListenerClosed) {
        status = 'FAIL';
        code = 'LOCAL_DAEMON_FIXTURE_LISTENER_NOT_CLOSED';
      }
    }
    app.close();
  }
  // Keep receipt fields limited to the trusted driver's projected output and usage facts.
  const flagKeys = ['passed', 'restartObserved', 'protectedPendingObserved', 'fullAnswerDisplayed',
    'finalMarkerVerified', 'pendingCleared', 'gracefulExit', 'terminalFailureDisplayed', 'fixtureProcessesStopped'];
  const countKeys = ['recoveredTurns', 'unexpectedEgress', 'answerBytes', 'sectionCount', 'durableTokens', 'durableCostMicroUsd'];
  const safeClient = client && {
    ...Object.fromEntries(flagKeys.map(key => [key, client[key] === true])),
    ...Object.fromEntries(countKeys.filter(key => Number.isSafeInteger(client[key])).map(key => [key, client[key]])),
    failureCode: client.failureCode === null ? null : safeCode({ code: client.failureCode })
  };
  const result = { status, code, scope: paid ? 'LOCAL_LIVE_OPENAI' : 'LOCAL_PROVIDER_FREE',
    sourceCommit, compiledSha256, runId, elapsedMs: Math.round(performance.now() - start),
    generationRequests: paid ? calls : 0, syntheticRequests: paid ? 0 : calls,
    retries: 0, spendCeilingMicroUsd: 2_000_000, upstream, wire, usage, stage, providerOutcome, providerFailure,
    transport, client: safeClient, terminalFailureVerified, fixtureListenerClosed };
  if (claimed) writeFileSync(path.join(storage, 'receipt-' + runId + '.json'), JSON.stringify(result, null, 2) + '\n',
    { flag: 'wx', mode: 0o600 });
  await printReceipt(result);
  return status === 'PASS' ? 0 : 1;
}

function printReceipt(result) {
  return new Promise((resolve, reject) => {
    process.stdout.write(JSON.stringify(result) + '\n', error => error ? reject(error) : resolve());
  });
}

let exitCode = 1;
try { exitCode = await run(); }
catch (error) { await printReceipt({ status: 'BLOCKED', code: safeCode(error) }); }
// Relay sockets and the native child are already closed. Do not retain
// unrelated backend timers after publishing the final receipt.
process.exit(exitCode);
