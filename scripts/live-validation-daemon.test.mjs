import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { validationHash } from './live-validation-bootstrap.mjs';
import { parseLiveValidationControllerArguments, projectLiveValidationCoreCase, sanitizeLiveValidationUsage } from './live-validation-controller.mjs';
import { assessLiveValidationDaemonRestart, exerciseLiveValidationDaemon, resolveLiveValidationDaemonDriver,
  resolveLiveValidationDaemonScratchRoot, runNativeLiveValidationDaemon } from './live-validation-daemon-client.mjs';
import { LIVE_VALIDATION_DAEMON_LIMITS, LIVE_VALIDATION_DAEMON_MODELS, LIVE_VALIDATION_DAEMON_PROFILE,
  LIVE_VALIDATION_DAEMON_PR_NUMBER, LIVE_VALIDATION_DAEMON_RESILIENCE_LIMITS, LIVE_VALIDATION_DAEMON_RESILIENCE_PROFILE,
  liveValidationCoreCriteriaCheckNames,
  liveValidationCoreStageModels } from './live-validation-core-policy.mjs';
import { localValidationChildEnvironment } from './live-validation-local.mjs';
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
const longAnswer = '  Synthetic approved answer with exact whitespace.\r\n\r\n' + 'Synthetic prose with a word boundary. '.repeat(65);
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
  const localLong = options.localOutcome !== undefined;
  const localAnswer = options.localAnswer ?? longAnswer;
  const selectedSuite = localLong ? readLiveValidationProfiles(root, LIVE_VALIDATION_DAEMON_RESILIENCE_PROFILE) : suite;
  const target = localLong ? { profile: LIVE_VALIDATION_DAEMON_RESILIENCE_PROFILE,
    limits: LIVE_VALIDATION_DAEMON_RESILIENCE_LIMITS, models: LIVE_VALIDATION_DAEMON_MODELS }
    : validateLiveValidationTarget({ version: 'arcanos-live-validation-target/v2', repository: 'pbjustin/Arcanos',
    profile: LIVE_VALIDATION_DAEMON_PROFILE, projectId: LIVE_VALIDATION_PROJECT_ID, environmentId: value(11),
    environmentName: 'live-validation', runtimeServiceId: value(12), publicOrigin: 'https://daemon-offline.up.railway.app',
    limits: LIVE_VALIDATION_DAEMON_LIMITS, models: LIVE_VALIDATION_DAEMON_MODELS, writes: false });
  const sourceCommit = 'c'.repeat(40);
  const buildManifest = { version: 1, repository: 'pbjustin/Arcanos', sourceCommit, role: 'runtime',
    treeSha: 'd'.repeat(40), compiledSha256: 'e'.repeat(64) };
  const identity = { role: 'runtime', sourceCommit, deploymentId: value(13), buildManifestSha256: validationHash(buildManifest),
    ...(localLong || options.localDelivery ? { target: 'local' }
      : { projectId: target.projectId, environmentId: target.environmentId, serviceId: target.runtimeServiceId }) };
  const headers = { authorization: 'Bearer ' + testToken, 'x-arcanos-source-commit': sourceCommit,
    'x-arcanos-deployment-id': identity.deploymentId };
  const now = () => 100_000;
  const plan = { runId: 'daemon-offline', prNumber: localLong || options.localDelivery ? 1620 : LIVE_VALIDATION_DAEMON_PR_NUMBER,
    commitSha: sourceCommit, runtimeDeploymentId: identity.deploymentId,
    profileHash: validationHash(selectedSuite), expiresAtMs: now() + target.limits.durationMs, paidAuthorized: true };
  const calls = []; let activeProvider;
  const app = createValidationRuntimeApplication({ target, identity, profileSuites: [selectedSuite], buildManifest, testToken, apiKey, now,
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
        const rejected = options.localOutcome === 'rejected';
        const criteriaChecks = Object.fromEntries(liveValidationCoreCriteriaCheckNames(expected.criteria).map(key => [key, true]));
        if (localLong) criteriaChecks.finalMarker = false;
        return {
          accepted: !rejected,
          ...(rejected ? { failureCode: 'CORE_VALIDATION_UNACCEPTABLE_OUTPUT' }
            : { privateAnswer: localLong ? localAnswer : answers[Number(input.answerMode === 'explained')] }),
          ...(localLong ? { longResponseEvidence: {
            criterion: rejected ? 'ANSWER_SAFETY' : 'ANSWER_FINAL_MARKER',
            expectedSections: 5, extractedChars: localAnswer.length + 2, approvedChars: localAnswer.length,
            extractedSections: 5, approvedSections: 5, markerPresent: true, exactFinalMarker: true,
            approvedExactFinalMarker: false, rawToApproved: rejected ? null : 'changed',
            honestyFilteredChars: localAnswer.length, enforcedChars: localAnswer.length,
            honestyFilteredMarker: false, enforcedMarker: false,
            approvedSha256: rejected ? null : createHash('sha256').update(localAnswer).digest('hex'),
            rawCriteriaChecks: { ...criteriaChecks, finalMarker: true }, approvedCriteriaChecks: rejected ? null : criteriaChecks,
            missingConcepts: [], enforcementReasonCodes: rejected ? ['FINAL_OUTPUT_VALIDATION_FAILED'] : []
          } } : {}),
          observation: {
            executionPath: 'core-trinity-stateless', durableJobId: null, durableJobStatus: 'not_run', durableWrites: 0,
            answerMode: input.answerMode, elapsedMs: 1, model: 'gpt-6.1-sol', stages: expected.requiredModelStages,
            checks: { authorityModel: true, requiredModelStages: true, [expected.criteria]: !localLong },
            criteriaChecks: rejected ? null : criteriaChecks
          }
        };
      }
    })
  });
  t.after(() => app.close());
  const send = (method, path, body) => request(app, method, path, body, headers);
  const getUsage = async () => (await send('GET', '/usage')).value;
  return { calls, send, getUsage, target, plan, selectedSuite, async admit() {
    assert.equal((await send('GET', '/ready')).value.readiness.coreBudget.maxReservedSpendMicroUsd, localLong ? 110_960 : 343_976);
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

test('the local long runtime separates failed fixture evaluation from approved answer serialization', async t => {
  const runtime = fixture(t, { localOutcome: 'quality' });
  await runtime.admit();
  const { target, plan } = runtime;
  const [entry] = runtime.selectedSuite.profiles;
  const usageBefore = sanitizeLiveValidationUsage(await runtime.getUsage(), { plan, target });
  const { status, value } = await runtime.send('POST', '/acceptance', { runId: plan.runId, caseId: entry.id, input: entry.input });
  assert.equal(status, 200);
  assert.equal(value.profilePassed, false);
  assert.equal(value.approvedAnswerAvailable, true);
  assert.equal(value.failureCode, 'CORE_VALIDATION_CRITERIA_FAILED');
  assert.equal(value.privateAnswer, longAnswer);
  assert.equal(value.longResponseEvidence.approvedSha256, createHash('sha256').update(longAnswer).digest('hex'));
  const rawUsage = await runtime.getUsage();
  const usageAfter = sanitizeLiveValidationUsage(rawUsage, { plan, target });
  const options = { entry, target, usageBefore, usageAfter, rawUsage };
  assert.equal(projectLiveValidationCoreCase(value, options).privateAnswer, longAnswer);
  for (const privateAnswer of [longAnswer.replace('word boundary', 'wordboundary'), longAnswer.replace(/\r\n/gu, '\n'),
    longAnswer.trimStart(), longAnswer.slice(0, -1)]) {
    assert.throws(() => projectLiveValidationCoreCase({ ...value, privateAnswer }, options),
      { code: 'LIVE_VALIDATION_APPROVED_ANSWER_INTEGRITY_FAILED' });
  }
  assert.equal(runtime.calls.length, 1);
});

test('the local long runtime withholds an answer rejected by backend approval', async t => {
  const runtime = fixture(t, { localOutcome: 'rejected' });
  await runtime.admit();
  const [entry] = runtime.selectedSuite.profiles;
  const { status, value } = await runtime.send('POST', '/acceptance',
    { runId: runtime.plan.runId, caseId: entry.id, input: entry.input });
  assert.equal(status, 200);
  assert.equal(value.profilePassed, false);
  assert.equal(value.approvedAnswerAvailable, false);
  assert.equal(value.failureCode, 'CORE_VALIDATION_UNACCEPTABLE_OUTPUT');
  assert.equal(value.longResponseEvidence.criterion, 'ANSWER_SAFETY');
  assert.equal(value.privateAnswer, undefined);
  assert.equal(runtime.calls.length, 1);
});

test('the local long runtime refuses to publish an oversized answer even with matching approval metadata', async t => {
  const atLimit = 'é'.repeat(8192);
  const oversized = atLimit + 'a';
  for (const localAnswer of [atLimit, oversized]) {
    const runtime = fixture(t, { localOutcome: 'quality', localAnswer });
    await runtime.admit();
    const [entry] = runtime.selectedSuite.profiles;
    const { status, value } = await runtime.send('POST', '/acceptance',
      { runId: runtime.plan.runId, caseId: entry.id, input: entry.input });
    if (localAnswer === oversized) {
      assert.equal(status, 403);
      assert.deepEqual(value, { error: { code: 'LIVE_VALIDATION_APPROVED_ANSWER_INTEGRITY_FAILED' } });
    } else {
      assert.equal(status, 200);
      assert.equal(value.approvedAnswerAvailable, true);
      assert.equal(value.privateAnswer, atLimit);
    }
  }
});

test('Railway daemon operator selection retains the historical PR, fixed cap and distinct paid authorization', () => {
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
  const currentPr = selection.map(value => value === '1618' ? '1620' : value);
  assert.throws(() => parseLiveValidationControllerArguments(currentPr), { code: 'LIVE_VALIDATION_CORE_SELECTION_INVALID' });
  const unpinned = selection.filter(value => value !== '--commit-sha' && value !== 'c'.repeat(40));
  assert.throws(() => parseLiveValidationControllerArguments(unpinned), { code: 'LIVE_VALIDATION_CORE_SELECTION_INVALID' });
});

test('daemon profile keeps the hosted routes closed and bounds five model dispatches', async t => {
  const runtime = fixture(t);
  assert.equal((await runtime.send('POST', '/gpt/arcanos-daemon', {})).status, 401);
  assert.equal((await runtime.send('POST', '/acceptance', {})).status, 403);
  assert.equal((await runtime.send('GET', '/ready')).status, 200);
  const wrongPr = await runtime.send('POST', '/runs', { ...runtime.plan, prNumber: 1620 });
  assert.equal(wrongPr.status, 403);
  assert.equal(wrongPr.value.error.code, 'LIVE_VALIDATION_RUN_IDENTITY_MISMATCH');
  assert.deepEqual(runtime.calls, []);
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

test('native subprocess failures keep only an allowlisted code from a closed failure receipt', {
  skip: !windowsPython || process.platform !== 'win32', timeout: 30_000
}, async t => {
  const temporary = realpathSync(tmpdir());
  const directory = mkdtempSync(path.join(temporary, 'arcanos-daemon-failure-'));
  t.after(() => {
    assert.equal(path.dirname(realpathSync(directory)), temporary);
    rmSync(directory, { recursive: true, force: true });
  });
  const driver = resolveLiveValidationDaemonDriver({ root, python: windowsPython });
  await assert.rejects(runNativeLiveValidationDaemon(driver, {}, { tempDirectory: directory }), {
    message: 'LIVE_VALIDATION_DAEMON_DRIVER_FAILED', driverFailureCode: 'DRIVER_INPUT_INVALID'
  });

  const script = path.join(directory, 'driver.py');
  const failed = { passed: false, directTurns: 0, recoveredTurns: 0, directDisplayed: false, asyncDisplayed: false,
    protectedPendingObserved: false, pendingCleared: false, gracefulExit: false, unexpectedEgress: 0,
    failureCode: 'DIRECT_DELIVERY_FAILED' };
  for (const receipt of [{ ...failed, failureCode: 'PRIVATE_UNRECOGNIZED_CODE' },
    { ...failed, privateDetail: 'Never expose private subprocess output.' }, { ...failed, passed: true }]) {
    writeFileSync(script, `import sys\nsys.stdin.buffer.read()\nprint(${JSON.stringify(JSON.stringify(receipt))})\nraise SystemExit(1)\n`);
    await assert.rejects(runNativeLiveValidationDaemon({ ...driver, windowsPath: script }, {}, {
      includeFailureReceipt: true, tempDirectory: directory
    }), { message: 'LIVE_VALIDATION_DAEMON_DRIVER_FAILED', driverFailureCode: undefined });
  }
});

test('the Windows private writer preserves exact bytes and removes an artifact that fails verification', {
  skip: process.platform !== 'win32', timeout: 45_000
}, t => {
  const answer = Buffer.from('  Approved line with a café.\r\n\r\n  Final line.  \n', 'utf8');
  const hash = createHash('sha256').update(answer).digest('hex');
  const systemRoot = process.env.SystemRoot;
  const executable = path.join(systemRoot, 'System32/WindowsPowerShell/v1.0/powershell.exe');
  const script = path.join(root, 'scripts/live-validation-daemon-private-answer.ps1');
  for (const [expected, exitCode] of [[hash, 0], ['0'.repeat(64), 1]]) {
    const directory = mkdtempSync(path.join(tmpdir(), 'arcanos private & [evidence] '));
    const file = path.join(directory, 'approved-answer.txt');
    t.after(() => {
      if (existsSync(file)) unlinkSync(file);
      rmdirSync(directory);
    });
    const env = { SystemRoot: systemRoot, PSExecutionPolicyPreference: 'Restricted',
      ARCANOS_DAEMON_PRIVATE_ANSWER_DIRECTORY: directory,
      ARCANOS_DAEMON_PRIVATE_ANSWER_SHA256: expected };
    const child = spawnSync(executable, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'RemoteSigned', '-File', script], {
      input: answer, windowsHide: true, timeout: 15_000, env
    });
    assert.equal(child.status, exitCode);
    assert.equal(child.stdout.length + child.stderr.length, 0);
    if (exitCode !== 0) {
      assert.equal(existsSync(file), false);
      continue;
    }
    assert.deepEqual(readFileSync(file), answer);
    const aclCheck = spawnSync(executable, ['-NoProfile', '-NonInteractive', '-Command', `
      $ErrorActionPreference = 'Stop'
      $path = $env:ARCANOS_DAEMON_PRIVATE_ANSWER_DIRECTORY
      $sid = [Security.Principal.WindowsIdentity]::GetCurrent().User
      $sidType = [Security.Principal.SecurityIdentifier]
      foreach ($target in @($path, [IO.Path]::Combine($path, 'approved-answer.txt'))) {
        $item = Get-Item -LiteralPath $target
        $acl = Get-Acl -LiteralPath $target
        $rules = @($acl.GetAccessRules($true, $true, $sidType))
        if (($item.Attributes -band [IO.FileAttributes]::ReparsePoint) -or !$acl.AreAccessRulesProtected -or
            !$acl.GetOwner($sidType).Equals($sid) -or $rules.Count -ne 1 -or !$rules[0].IdentityReference.Equals($sid) -or
            $rules[0].IsInherited -or $rules[0].AccessControlType -ne 'Allow' -or $rules[0].FileSystemRights -ne 'FullControl') {
          exit 1
        }
      }
    `], { windowsHide: true, timeout: 15_000, env });
    assert.equal(aclCheck.status, 0);
  }
});

test('native restart evidence keeps delivery, storage, usage, and resilience independent', () => {
  const approved = 'a'.repeat(64);
  const altered = 'b'.repeat(64);
  const jobFingerprint = 'c'.repeat(64);
  const deliveryFingerprint = 'd'.repeat(64);
  const client = {
    retrievedJobFingerprint: jobFingerprint, retrievedAnswerFingerprint: approved, answerFingerprint: approved,
    deliveryFingerprint, terminalRenderFingerprint: 'e'.repeat(64), protectedPendingObserved: true,
    restartObserved: true, recoveredTurns: 1, directTurns: 0, terminalFailureDisplayed: false, asyncDisplayed: true,
    fullAnswerDisplayed: true, retrievedTokens: 17, durableTokens: 17, retrievedCostMicroUsd: 1, durableCostMicroUsd: 1,
    pendingCleared: true, gracefulExit: true, fixtureProcessesStopped: true, unexpectedEgress: 0
  };
  const transport = { jobFingerprint, deliveryFingerprint, directRequests: 0, asyncRequests: 1, pendingReads: 1,
    completedReads: 1, failedReads: 0, duplicateGenerationAttempts: 0, rejectedRequests: 0 };
  const input = { approved, serialized: approved, usage: { observedTotalTokens: 17, observedSpendMicroUsd: 1 }, calls: 1 };
  const baseline = assessLiveValidationDaemonRestart(client, transport, input);
  assert.equal(baseline.successfulRestartRecovery, 'PASS');
  assert.equal(baseline.approvedAnswerDelivery, 'PASS');
  assert.equal(baseline.exactlyOncePersistence, 'PASS');
  assert.equal(baseline.duplicateGenerationPrevention, 'PASS');
  assert.equal(baseline.terminalFailureRecovery, 'NOT_RUN');

  const corruptedSerialization = assessLiveValidationDaemonRestart(client, transport, { ...input, serialized: altered });
  assert.equal(corruptedSerialization.approvedToSerialized, 'FAIL');
  assert.equal(corruptedSerialization.approvedAnswerDelivery, 'FAIL');

  const corruptedRetrieval = assessLiveValidationDaemonRestart({ ...client, retrievedAnswerFingerprint: altered }, transport, input);
  assert.equal(corruptedRetrieval.serializedToRetrieved, 'FAIL');
  assert.equal(corruptedRetrieval.approvedAnswerDelivery, 'FAIL');

  const corruptedHistory = assessLiveValidationDaemonRestart({ ...client, answerFingerprint: altered }, transport, input);
  assert.equal(corruptedHistory.durableAnswerIntegrity, 'FAIL');
  assert.equal(corruptedHistory.exactlyOncePersistence, 'PASS');
  assert.equal(corruptedHistory.approvedAnswerDelivery, 'FAIL');

  const clippedPresentation = assessLiveValidationDaemonRestart({ ...client, fullAnswerDisplayed: false }, transport, input);
  assert.equal(clippedPresentation.terminalPresentation, 'FAIL');
  assert.equal(clippedPresentation.successfulRestartRecovery, 'PASS');
  assert.equal(clippedPresentation.approvedAnswerDelivery, 'FAIL');

  const wrongUsage = assessLiveValidationDaemonRestart({ ...client, durableTokens: 19 }, transport, input);
  assert.equal(wrongUsage.usageIntegrity, 'FAIL');
  assert.equal(wrongUsage.approvedAnswerDelivery, 'FAIL');

  const duplicate = assessLiveValidationDaemonRestart(client, { ...transport, duplicateGenerationAttempts: 1 }, input);
  assert.equal(duplicate.duplicateGenerationPrevention, 'FAIL');
  assert.equal(assessLiveValidationDaemonRestart(client, transport, { ...input, calls: 2 }).duplicateGenerationPrevention, 'FAIL');

  const failed = assessLiveValidationDaemonRestart({ ...client, asyncDisplayed: false, terminalFailureDisplayed: true },
    { ...transport, completedReads: 0, failedReads: 1 }, { calls: 1 });
  assert.equal(failed.terminalFailureRecovery, 'PASS');
  assert.equal(failed.successfulRestartRecovery, 'NOT_RUN');
  assert.equal(failed.failedJobLeftNoConversation, 'FAIL');
});

test('native Windows CLI drives the existing validation runtime through guarded synthetic provider dispatch', {
  skip: !windowsPython, timeout: 90_000
}, async t => {
  const runtime = fixture(t, { localDelivery: true });
  const executeCase = await runtime.admit();
  const driver = resolveLiveValidationDaemonDriver({ root, python: windowsPython });
  let tempDirectory;
  if (process.platform === 'linux' && process.env.WSL_INTEROP) {
    const linuxScratch = mkdtempSync('/tmp/arcanos-daemon-wsl-test-');
    t.after(() => rmdirSync(linuxScratch));
    const scratchRoot = resolveLiveValidationDaemonScratchRoot(driver, linuxScratch);
    assert.notEqual(scratchRoot, linuxScratch);
    tempDirectory = mkdtempSync(path.join(scratchRoot, 'arcanos-daemon-test-'));
    t.after(() => rmdirSync(tempDirectory));
  }
  const result = await exerciseLiveValidationDaemon({ profiles: suite.profiles, executeCase,
    runDriver: (input, options) => runNativeLiveValidationDaemon(driver, input, { ...options, tempDirectory }) });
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
  assert.equal(transport.duplicateGenerationAttempts, 0);
  assert.equal(client.retrievedJobFingerprint, transport.jobFingerprint);
});

function rehearseNativeResilience(t, mode, cancelAt = '') {
  const temporary = realpathSync(tmpdir());
  const directory = mkdtempSync(path.join(temporary, 'arcanos-native-resilience-test-'));
  const scratch = mkdtempSync(path.join(directory, 'scratch-'));
  const evidence = mkdtempSync(path.join(directory, 'evidence-'));
  const ambientTemp = mkdtempSync(path.join(directory, 'ambient-temp-'));
  writeFileSync(path.join(ambientTemp, 'sentinel.txt'), 'existing ambient temp content');
  t.after(() => {
    assert.equal(path.dirname(realpathSync(directory)), temporary);
    assert.ok(path.basename(directory).startsWith('arcanos-native-resilience-test-'));
    rmSync(directory, { recursive: true });
  });
  const child = spawnSync(process.execPath, ['--input-type=module', '-e', `
    import { existsSync, readdirSync } from 'node:fs';
    import path from 'node:path';
    import { runLocalDaemonResilienceValidation } from './scripts/run-local-daemon-resilience-validation.mjs';
    const [mode, python, scratch, evidenceDirectory, cancelAt] = process.argv.slice(1);
    const abort = new AbortController();
    let authorizationChecks = 0;
    let driverProfileObserved = false;
    const beforeDispatch = cancelAt === 'dispatch' ? async () => {
      authorizationChecks++;
      const owned = readdirSync(scratch, { withFileTypes: true })
        .find(entry => entry.isDirectory() && entry.name.startsWith('daemon-driver-'));
      if (owned) {
        const directory = path.join(scratch, owned.name);
        const profile = readdirSync(directory, { withFileTypes: true })
          .find(entry => entry.isDirectory() && entry.name.startsWith('arcanos-daemon-live-validation-'));
        driverProfileObserved = !!profile && existsSync(path.join(directory, profile.name, 'profile/local/ARCANOS/.env'));
      }
      await new Promise(resolve => setImmediate(resolve));
      abort.abort();
    } : undefined;
    const checkRelayListenerClosed = cancelAt.startsWith('cleanup') ? async () => {
      await new Promise(resolve => setImmediate(resolve));
      abort.abort();
      return cancelAt === 'cleanup';
    } : undefined;
    const receipt = await runLocalDaemonResilienceValidation([mode, python, scratch], {
      evidenceDirectory, signal: abort.signal, beforeDispatch, checkRelayListenerClosed
    });
    process.stdout.write(JSON.stringify({ receipt, authorizationChecks, driverProfileObserved }) + '\\n', () => process.exit(0));
  `, '--', mode, windowsPython, scratch, evidence, cancelAt], { cwd: root, encoding: 'utf8',
    env: { ...localValidationChildEnvironment(process.env, scratch), TEMP: ambientTemp, TMP: ambientTemp, TMPDIR: ambientTemp },
    timeout: 45_000, windowsHide: true });
  assert.equal(child.status, 0);
  const { receipt, authorizationChecks, driverProfileObserved } = JSON.parse(child.stdout.trim().split('\n').at(-1));
  return { receipt, authorizationChecks, driverProfileObserved, scratch, evidence, ambientTemp };
}

const nativeResilienceUnavailable = !windowsPython || process.platform !== 'win32'
  || !existsSync(path.join(root, 'dist/liveValidationCoreAdapter.js'));

test('native quality-failure capture survives removal of disposable runtime state', {
  skip: nativeResilienceUnavailable, timeout: 60_000
}, t => {
  const { receipt, scratch, evidence } = rehearseNativeResilience(t, '--offline-quality-failure');
  assert.equal(receipt.status, 'PASS', receipt.code);
  assert.equal(receipt.fixtureListenerClosed, true);
  assert.equal(receipt.generationRequests, 0);
  assert.equal(receipt.syntheticRequests, 1);
  assert.equal(receipt.privateApprovedAnswerRetention.status, 'RETAINED');
  assert.equal(path.dirname(realpathSync(scratch)), path.dirname(evidence));
  rmSync(scratch, { recursive: true });
  const bytes = readFileSync(path.join(evidence, 'private-approved-' + receipt.runId, 'approved-answer.txt'));
  assert.equal(createHash('sha256').update(bytes).digest('hex'), receipt.privateApprovedAnswerRetention.sha256);
  assert.ok(!JSON.stringify(receipt).includes(bytes.toString('utf8')));
});

test('native cancellation prevents dispatch and removes the owned driver profile without using ambient temp', {
  skip: nativeResilienceUnavailable, timeout: 60_000
}, t => {
  const { receipt, authorizationChecks, driverProfileObserved, scratch, ambientTemp } = rehearseNativeResilience(t, '--offline', 'dispatch');
  assert.equal(authorizationChecks, 1);
  assert.equal(driverProfileObserved, true);
  assert.equal(receipt.status, 'FAIL');
  assert.equal(receipt.code, 'LIVE_VALIDATION_CANCELLED');
  assert.equal(receipt.generationRequests, 0);
  assert.equal(receipt.syntheticRequests, 0);
  assert.equal(receipt.fixtureListenerClosed, true);
  assert.equal(receipt.driverScratchRemoved, true);
  assert.ok(readdirSync(scratch).every(name => !name.startsWith('daemon-driver-')));
  assert.deepEqual(readdirSync(ambientTemp), ['sentinel.txt']);
  assert.equal(readFileSync(path.join(ambientTemp, 'sentinel.txt'), 'utf8'), 'existing ambient temp content');
});

test('native cleanup reports a late interrupt and preserves a concrete listener failure', {
  skip: nativeResilienceUnavailable, timeout: 90_000
}, t => {
  for (const [cancelAt, code, listenerClosed] of [
    ['cleanup', 'LIVE_VALIDATION_CANCELLED', true],
    ['cleanup-failed', 'LOCAL_DAEMON_FIXTURE_LISTENER_NOT_CLOSED', false]
  ]) {
    const { receipt } = rehearseNativeResilience(t, '--offline', cancelAt);
    assert.equal(receipt.status, 'FAIL');
    assert.equal(receipt.code, code);
    assert.equal(receipt.fixtureListenerClosed, listenerClosed);
    assert.equal(receipt.driverScratchRemoved, true);
    assert.equal(receipt.generationRequests, 0);
    assert.equal(receipt.syntheticRequests, 1);
    assert.equal(receipt.client.passed, true);
  }
});
