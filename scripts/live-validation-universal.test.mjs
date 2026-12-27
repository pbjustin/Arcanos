import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { aggregateLiveLimits, inspectUniversalPr, parseUniversalLiveArguments, runProcess, runUniversalLiveValidation } from './validate-live.mjs';
import { validationHash } from './live-validation-bootstrap.mjs';
import { LIVE_VALIDATION_HARD_LIMITS, LIVE_VALIDATION_PROJECT_ID } from './live-validation-target.mjs';
import { UNIVERSAL_DOMAINS } from './live-validation-universal-policy.mjs';

const head = 'a'.repeat(40);
const base = 'b'.repeat(40);
const repo = { full_name: 'pbjustin/Arcanos' };
const target = {
  version: 'arcanos-live-validation-target/v2', repository: repo.full_name, projectId: LIVE_VALIDATION_PROJECT_ID,
  environmentId: '11111111-1111-4111-8111-111111111111', environmentName: 'live-validation',
  runtimeServiceId: '22222222-2222-4222-8222-222222222222', publicOrigin: 'https://arcanos-v2-validation.up.railway.app',
  limits: LIVE_VALIDATION_HARD_LIMITS, models: ['ft:gpt-4.1:arcanos:authority:test', 'gpt-6-luna', 'gpt-6.1-sol']
    .map(id => ({ id, inputMicroUsdPerToken: 1.25, outputMicroUsdPerToken: 5 })), writes: false,
};

function mockGitHub(paths, current = () => head) {
  return { async get(route) {
    if (route.includes('/files?')) return paths.map(filename => ({ filename }));
    return { state: 'open', changed_files: paths.length, head: { sha: current(), repo },
      base: { sha: base, ref: 'main', repo } };
  } };
}

function fixture(t, changed = ['src/services/gamingDocumentResolution.ts'], subject = ['--pr', '9910']) {
  const dir = mkdtempSync(path.join(tmpdir(), 'arcanos-universal-fixture-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const candidate = path.join(dir, 'candidate');
  mkdirSync(candidate);
  const targetFile = path.join(dir, 'target.json');
  const seen = [];
  let revision = head;
  let duplicate = false;
  const args = [...subject, '--target', 'local', '--candidate-dir', candidate, '--target-file', targetFile];
  const dependencies = {
    platform: 'linux',
    environment: { PATH: process.env.PATH, npm_execpath: process.env.npm_execpath,
      GITHUB_TOKEN: 'mock-github-token', OPENAI_API_KEY: 'mock-production-credential', DATABASE_URL: 'mock-database-url' },
    github: mockGitHub(changed, () => revision),
    readOperatorFile(file) {
      assert.equal(file, targetFile);
      return JSON.stringify(target);
    },
    readGitState: directory => ({ head: directory === candidate ? head : base, clean: true }),
    createManifest: () => ({ sourceCommit: head, treeSha: base, compiledSha256: 'd'.repeat(64) }),
    claimPaidPlan() {
      if (duplicate) throw Object.assign(new Error('fixture replay'), { code: 'LIVE_VALIDATION_RUN_REPLAY_FORBIDDEN' });
      seen.push('claim'); duplicate = true;
    },
    readCredential() { seen.push('credential'); return Buffer.from('validation-fixture-secret'); },
    async runProcess(_exe, _argv, options) {
      assert.equal(Object.keys(options.env).some(key => /TOKEN|SECRET|API_KEY|DATABASE_URL/u.test(key)), false);
      return { status: 'PASS', ...(options.captureJson ? { observation: { revision: head, evidenceMode: 'provider-free', acceptance: 'incomplete',
        runner: { status: 'completed', selectedTests: 1, observedTests: 1, failedTests: 0 } } } : {}) };
    },
    async runLocal(job) {
      assert.equal(job.paidAuthorized, true);
      assert.equal((await job.readCredential()).toString(), 'validation-fixture-secret');
      await job.assertCurrentHead();
      seen.push('local');
      return { status: 'PASS', code: 'LIVE_VALIDATION_LOCAL_PASS', cleanup: { status: 'PASS' } };
    },
  };
  const run = (extra = []) => runUniversalLiveValidation([...args, ...extra, ...(extra.includes('--evidence-dir')
    ? [] : ['--evidence-dir', mkdtempSync(path.join(dir, 'receipts-'))])], dependencies);
  const authorize = async ({ selection = [], maxSpendMicroUsd } = {}) => {
    const { report } = await run([...selection, '--plan-only']);
    return ['--authorize-plan', report.planSha256, '--max-spend-micro-usd', String(maxSpendMicroUsd ?? report.envelope.maxSpendMicroUsd),
      '--max-provider-requests', String(report.envelope.maxRequests), '--local-key-stdin'];
  };
  return { directory: dir, dependencies, seen, run, authorize, moveHead: () => { revision = 'c'.repeat(40); } };
}

test('resolves immutable PR identity and rejects a moved or truncated comparison', async () => {
  assert.equal((await inspectUniversalPr(mockGitHub(['docs/API.md']), { prNumber: 9910 })).commitSha, head);
  await assert.rejects(inspectUniversalPr(mockGitHub(['docs/API.md']), { prNumber: 9910, commitSha: base }),
    { code: 'LIVE_VALIDATION_PR_HEAD_GATE_FAILED' });
  let reads = 0;
  await assert.rejects(inspectUniversalPr(mockGitHub(['docs/API.md'], () => ++reads > 2 ? base : head), { prNumber: 9910 }),
    { code: 'LIVE_VALIDATION_PR_HEAD_GATE_FAILED' });
  assert.throws(() => parseUniversalLiveArguments(['--pr', '9910', '--target', 'local', '--authorize-plan', 'f'.repeat(64)]),
    { code: 'LIVE_VALIDATION_AGGREGATE_AUTHORIZATION_REQUIRED' });
});

test('rejects deferred targets and removed hosted options before accessing operator resources', async t => {
  const directory = mkdtempSync(path.join(tmpdir(), 'arcanos-deferred-target-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const evidence = path.join(directory, 'evidence');
  const forbidden = () => assert.fail('an invalid target or option must stop before I/O');
  const dependencies = { github: { get: forbidden }, readOperatorFile: forbidden, readGitState: forbidden,
    createManifest: forbidden, readCredential: forbidden, claimPaidPlan: forbidden, runProcess: forbidden, runLocal: forbidden };
  const authority = ['--authorize-plan', 'f'.repeat(64), '--max-spend-micro-usd', '2000000',
    '--max-provider-requests', '32', '--local-key-stdin'];
  for (const requested of ['railway', 'both']) {
    for (const mode of [['--plan-only'], ['--offline-only'], authority]) {
      await assert.rejects(runUniversalLiveValidation(['--pr', '9910', '--target', requested,
        '--evidence-dir', evidence, ...mode], dependencies), { code: 'LIVE_VALIDATION_RAILWAY_DEFERRED' });
    }
  }
  for (const options of [['--operator-artifacts-dir', directory], ['--hosted-artifact', evidence], ['--hosted-offline-sandbox']]) {
    await assert.rejects(runUniversalLiveValidation(['--pr', '9910', '--target', 'local', '--plan-only',
      '--evidence-dir', evidence, ...options], dependencies), { code: 'LIVE_VALIDATION_UNIVERSAL_ARGUMENT_INVALID' });
  }
  assert.equal(existsSync(evidence), false);
});

test('cancels an in-flight public GitHub file-list lookup', { timeout: 5_000 }, async t => {
  const f = fixture(t);
  const { github } = f.dependencies;
  delete f.dependencies.github;
  delete f.dependencies.environment.GITHUB_TOKEN;
  const cancel = new AbortController();
  f.dependencies.signal = cancel.signal;
  const fileLookupStarted = Promise.withResolvers();
  t.mock.method(globalThis, 'fetch', async (url, { signal }) => {
    if (url.includes('/files?')) {
      const pending = new Promise((_, reject) => {
        signal.addEventListener('abort', () => reject(signal.reason), { once: true });
      });
      fileLookupStarted.resolve();
      return pending;
    }
    return Response.json(await github.get(url));
  });
  const run = f.run();
  await fileLookupStarted.promise;
  cancel.abort();
  await assert.rejects(run, { code: 'LIVE_VALIDATION_CANCELLED' });
  assert.deepEqual(f.seen, []);
});

test('provider-free local plan never reads the provider credential or calls lifecycle adapters', async t => {
  const f = fixture(t);
  const { report, jsonFile, markdownFile } = await f.run();
  assert.deepEqual(f.seen, []);
  assert.deepEqual(report.domains, ['gaming']);
  assert.equal(report.envelope.maxSpendMicroUsd, 2_000_000);
  assert.equal(report.envelope.maxRequests, 32);
  assert.deepEqual(report.executions.map(job => [job.target, job.status]), [['local', 'NOT_RUN']]);
  assert.deepEqual(JSON.parse(readFileSync(jsonFile, 'utf8')), report);
  assert.match(readFileSync(markdownFile, 'utf8'), new RegExp(report.planSha256, 'u'));
});

test('auto-preparation uses a single private npm home and cleans it after success or failure', async t => {
  const f = fixture(t);
  const runOfflineGate = f.dependencies.runProcess;
  const operatorHome = path.join(f.directory, 'operator');
  Object.assign(f.dependencies.environment, { HOME: operatorHome, USERPROFILE: operatorHome,
    npm_config_userconfig: path.join(operatorHome, '.npmrc') });
  const preparations = [];
  for (const buildStatus of ['PASS', 'FAILED']) {
    const directory = path.join(f.directory, buildStatus);
    const candidate = path.join(directory, 'candidate');
    f.dependencies.readGitState = cwd => ({ head: cwd === candidate ? head : base, clean: true });
    f.dependencies.runProcess = async (executable, argv, options) => {
      if (executable === 'git') {
        if (argv[0] === 'clone') mkdirSync(candidate);
        return { status: 'PASS' };
      }
      if (options.env.RAILWAY_GIT_COMMIT_SHA === head) {
        preparations.push({ command: argv[1], env: options.env, scratchExists: existsSync(options.env.HOME) });
        return { status: argv[1] === 'ci' ? 'PASS' : buildStatus };
      }
      return runOfflineGate(executable, argv, options);
    };
    const { report } = await runUniversalLiveValidation(['--pr', '9910', '--target', 'local', '--offline-only',
      '--evidence-dir', directory], f.dependencies);
    assert.equal(report.code, buildStatus === 'PASS' ? 'LIVE_VALIDATION_OFFLINE_COMPLETE' : 'LIVE_VALIDATION_CANDIDATE_PREPARATION_FAILED');
    const [install, build] = preparations.splice(0);
    assert.equal(install.command, 'ci');
    assert.equal(build.command, 'run');
    assert.ok(install.scratchExists && build.scratchExists);
    const scratch = install.env.HOME;
    assert.equal(build.env.HOME, scratch);
    assert.equal(install.env.USERPROFILE, scratch);
    assert.equal(install.env.XDG_CONFIG_HOME, scratch);
    assert.notEqual(scratch, operatorHome);
    assert.equal(install.env.npm_config_userconfig, path.join(scratch, 'user.npmrc'));
    assert.equal(install.env.npm_config_globalconfig, path.join(scratch, 'global.npmrc'));
    assert.equal(existsSync(scratch), false);
  }
});

test('cancelling an offline gate stops its descendants before removing the gate scratch', { timeout: 10_000 }, async t => {
  const f = fixture(t, ['src/liveValidationCoreAdapter.ts']);
  const abort = new AbortController();
  f.dependencies.signal = abort.signal;
  const ready = path.join(f.directory, 'descendant-ready');
  const release = path.join(f.directory, 'release-descendant');
  const marker = path.join(f.directory, 'descendant-finished');
  const evaluator = `
    require('node:child_process').spawnSync(process.execPath, ['-e', ...process.argv.slice(1)], { stdio: 'ignore' });
  `;
  const descendant = `
    const fs = require('node:fs');
    const [ready, release, marker] = process.argv.slice(1);
    const timeout = setTimeout(() => process.exit(1), 5_000);
    const waiter = setInterval(() => {
      if (!fs.existsSync(release)) return;
      fs.writeFileSync(marker, 'finished');
      clearInterval(waiter);
      clearTimeout(timeout);
    }, 10);
    fs.writeFileSync(ready, require('node:os').tmpdir());
  `;
  f.dependencies.runProcess = (_executable, _args, options) => {
    assert.equal(options.captureJson, true);
    assert.equal(options.env.TMP, options.env.TEMP);
    assert.equal(options.env.TMPDIR, options.env.TEMP);
    assert.equal(options.env.HOME, options.env.TEMP);
    return runProcess(process.execPath, ['-e', evaluator, descendant, ready, release, marker], options);
  };
  const pending = f.run(['--offline-only', '--profile', 'core-regression']);
  try {
    const deadline = Date.now() + 5_000;
    while (!existsSync(ready) && Date.now() < deadline) await delay(20);
    assert.ok(existsSync(ready), 'descendant reached its wait point');
    const scratch = readFileSync(ready, 'utf8');
    assert.ok(existsSync(scratch));
    abort.abort();
    const { report } = await pending;
    const [gate] = report.offline;
    assert.equal(gate.id, 'backend-evaluation');
    assert.equal(gate.status, 'FAILED');
    assert.equal(gate.cancelled, true);
    assert.equal(gate.code, undefined);
    assert.equal(existsSync(scratch), false);
    writeFileSync(release, 'release');
    await delay(200);
    assert.equal(existsSync(marker), false);
  } finally {
    abort.abort();
    await pending;
  }
});

test('authorized local execution uses one claim and separates offline and paid receipts', async t => {
  const f = fixture(t);
  const auth = await f.authorize();
  const { report } = await f.run(auth);
  assert.deepEqual(f.seen, ['credential', 'claim', 'local']);
  assert.deepEqual(report.executions.map(job => job.status), ['PASS']);
  assert.equal(report.offline.find(gate => gate.id === 'backend-evaluation').evaluation.acceptance, 'incomplete');
  assert.equal(report.currentHead, 'CURRENT');
  const second = await f.run(auth);
  assert.equal(second.report.code, 'LIVE_VALIDATION_RUN_REPLAY_FORBIDDEN');
  assert.equal(f.seen.filter(value => value === 'local').length, 1);
});

test('checks the first dispatch head before claiming and has no redundant lookup before invoking the runner', async t => {
  const f = fixture(t);
  const authorization = await f.authorize();
  const { github, claimPaidPlan, readCredential, runLocal } = f.dependencies;
  const get = github.get;
  const unavailable = new TypeError('fixture GitHub transport failure');
  let headLookupAvailable = true;
  github.get = route => {
    if (!headLookupAvailable) throw unavailable;
    return get(route);
  };
  f.dependencies.readCredential = () => {
    headLookupAvailable = false;
    return readCredential();
  };
  const blocked = await f.run(authorization);
  assert.equal(blocked.report.code, 'LIVE_VALIDATION_UNIVERSAL_BLOCKED');
  assert.equal(blocked.report.currentHead, 'UNVERIFIED');
  assert.equal(blocked.report.mergeRecommendation, 'WITHHOLD_CURRENT_HEAD_ACCEPTANCE');
  assert.deepEqual(f.seen, ['credential']);

  headLookupAvailable = true;
  f.dependencies.readCredential = readCredential;
  f.dependencies.claimPaidPlan = digest => {
    claimPaidPlan(digest);
    headLookupAvailable = false;
  };
  f.dependencies.runLocal = options => {
    headLookupAvailable = true;
    return runLocal(options);
  };
  const { report } = await f.run(authorization);
  assert.equal(report.code, 'LIVE_VALIDATION_EXECUTION_COMPLETE');
  assert.deepEqual(report.executions.map(job => job.status), ['PASS']);
  assert.deepEqual(f.seen, ['credential', 'credential', 'claim', 'local']);
});

test('does not consume a claim when the first local artifact changes during credential input', async t => {
  const f = fixture(t);
  const authorization = await f.authorize();
  const { createManifest, readCredential } = f.dependencies;
  let changed = false;
  f.dependencies.createManifest = (...args) => {
    const manifest = createManifest(...args);
    return changed ? { ...manifest, compiledSha256: 'e'.repeat(64) } : manifest;
  };
  f.dependencies.readCredential = () => {
    changed = true;
    return readCredential();
  };

  const blocked = await f.run(authorization);
  assert.equal(blocked.report.currentHead, 'CURRENT');
  assert.equal(blocked.report.executions[0].status, 'BLOCKED');
  assert.equal(blocked.report.executions[0].code, 'LIVE_VALIDATION_ARTIFACT_DIGEST_MISMATCH');
  assert.deepEqual(f.seen, ['credential']);

  changed = false;
  f.dependencies.readCredential = readCredential;
  const restored = await f.run(authorization);
  assert.equal(restored.report.executions[0].status, 'PASS');
  assert.deepEqual(f.seen, ['credential', 'credential', 'claim', 'local']);
});

test('an empty permanent exclusive claim blocks replay', async t => {
  const f = fixture(t);
  delete f.dependencies.claimPaidPlan;
  f.dependencies.claimDirectory = path.join(f.directory, 'claims');
  const authorization = await f.authorize();
  const claimPath = path.join(f.dependencies.claimDirectory, authorization[1] + '.claim');
  const { report } = await f.run(authorization);
  assert.equal(report.code, 'LIVE_VALIDATION_EXECUTION_COMPLETE');
  const claim = statSync(claimPath);
  assert.equal(claim.isFile(), true);
  assert.equal(claim.size, 0);
  const replay = await f.run(authorization);
  assert.equal(replay.report.code, 'LIVE_VALIDATION_RUN_REPLAY_FORBIDDEN');
  assert.equal(f.seen.filter(step => step === 'local').length, 1);
});

test('a provider-free profile stays visible without blocking paid readiness', async t => {
  for (const [profiles, expectation] of [['core-regression', 'READY_FOR_REQUIRED_REVIEW'],
    ['core-regression,daemon-windows', 'ACCEPTANCE_INCOMPLETE']]) {
    const f = fixture(t, ['src/app.ts']);
    const args = ['--profile', profiles];
    const { report: plan } = await f.run([...args, '--plan-only']);
    const { report } = await f.run([...args, '--authorize-plan', plan.planSha256, '--max-spend-micro-usd', '4000000',
      '--max-provider-requests', '64', '--local-key-stdin']);
    assert.equal(report.executions.find(job => job.profile === 'core-regression').status, 'PASS');
    assert.equal(report.executions.find(job => job.profile === 'cross-domain-regression').reason, 'PROVIDER_FREE_PROFILE_ONLY');
    assert.equal(report.mergeRecommendation, expectation);
    if (profiles.includes('daemon-windows')) {
      assert.equal(report.executions.find(job => job.profile === 'daemon-windows').reason, 'NATIVE_WINDOWS_REQUIRED');
    }
  }
});

test('preflights the local daemon interpreter before claiming or dispatching a mixed plan', async t => {
  const f = fixture(t, ['scripts/live-validation-universal-policy.mjs']);
  f.dependencies.platform = 'win32';
  const selection = ['--profile', 'core-regression,daemon-windows'];
  const { report: plan } = await f.run([...selection, '--plan-only']);
  const { report } = await f.run([...selection, '--authorize-plan', plan.planSha256,
    '--max-spend-micro-usd', String(plan.envelope.maxSpendMicroUsd),
    '--max-provider-requests', String(plan.envelope.maxRequests), '--local-key-stdin']);
  assert.equal(report.code, 'LIVE_VALIDATION_DAEMON_PYTHON_REQUIRED');
  assert.deepEqual(f.seen, []);
  assert.deepEqual(report.executions.filter(job => job.profile !== 'cross-domain-regression')
    .map(job => [job.profile, job.status]), [['core-regression', 'NOT_RUN'], ['daemon-windows', 'NOT_RUN']]);
  const { report: corrected } = await f.run([...selection, '--plan-only',
    '--windows-python', path.join(f.directory, 'python.exe')]);
  assert.equal(corrected.planSha256, plan.planSha256);
  assert.deepEqual(f.seen, []);
});

test('rejects aggregate overspend and stops local profiles after a failure', async t => {
  const f = fixture(t);
  const selection = ['--profile', 'gaming-guide,gaming-gta-iv'];
  const under = await f.run([...selection, ...await f.authorize({ selection, maxSpendMicroUsd: 3_999_999 })]);
  assert.equal(under.report.code, 'LIVE_VALIDATION_AGGREGATE_AUTHORIZATION_REQUIRED');
  assert.deepEqual(f.seen, []);
  f.dependencies.runLocal = async job => {
    f.seen.push(job.profile);
    return { status: 'FAILED', code: 'LIVE_VALIDATION_FIXTURE_FAILURE' };
  };
  const failed = await f.run([...selection, ...await f.authorize({ selection })]);
  assert.deepEqual(failed.report.executions.map(job => job.status), ['FAILED', 'NOT_RUN']);
  assert.deepEqual(f.seen, ['credential', 'claim', 'gaming-guide']);
});

test('failed local Core receipts publish case reasons and verified provider stages', async t => {
  const f = fixture(t, ['src/liveValidationCoreAdapter.ts']);
  f.dependencies.platform = 'win32';
  const failedCase = { caseId: 'core-named-candidates', status: 'FAILED',
    failureCode: 'CORE_VALIDATION_PROVIDER_WORKFLOW_FAILED', providerStages: [
      { stage: 'intake', model: 'gpt-6-luna', outcome: 'completed', elapsedMs: 42 },
      { stage: 'reasoning', model: 'gpt-6.1-sol', outcome: 'failed', code: 'LIVE_VALIDATION_PROVIDER_TIMEOUT', elapsedMs: 75 }
    ] };
  f.dependencies.runLocal = async () => ({ status: 'FAILED', code: 'LIVE_VALIDATION_PROFILE_FAILED', cases: [failedCase] });
  const selection = ['--profile', 'core-regression'];
  const { report: plan } = await f.run([...selection, '--plan-only']);
  const { report, jsonFile, markdownFile } = await f.run([...selection, '--authorize-plan', plan.planSha256,
    '--max-spend-micro-usd', '810008', '--max-provider-requests', '16', '--local-key-stdin']);
  assert.equal(report.mergeRecommendation, 'ACCEPTANCE_INCOMPLETE');
  assert.deepEqual(JSON.parse(readFileSync(jsonFile, 'utf8')).executions.find(job => job.target === 'local'
    && job.profile === 'core-regression').receipt.cases, [failedCase]);
  assert.ok(readFileSync(markdownFile, 'utf8').includes('core-named-candidates **FAILED**, CORE_VALIDATION_PROVIDER_WORKFLOW_FAILED, '
    + 'provider stages intake completed, reasoning failed (LIVE_VALIDATION_PROVIDER_TIMEOUT)'));
});

test('failed local Core Markdown reports the sanitized HTTP 401 metadata code', async t => {
  const f = fixture(t, ['src/liveValidationCoreAdapter.ts']);
  f.dependencies.platform = 'win32';
  const metadataFailure = { stage: 'metadata', outcome: 'failed', elapsedMs: 307, reserved: true,
    code: 'LIVE_VALIDATION_METADATA_UNAUTHORIZED' };
  f.dependencies.runLocal = async () => ({
    status: 'FAILED', code: 'LIVE_VALIDATION_PROFILE_FAILED',
    actualUsage: { requests: 1, observedSpendMicroUsd: 0, modelValidation: [metadataFailure] },
    cases: [{ caseId: 'core-missing-information', status: 'FAILED', failureCode: 'CORE_VALIDATION_PROVIDER_WORKFLOW_FAILED' }]
  });
  const selection = ['--profile', 'core-honesty-diagnostic'];
  const { report: plan } = await f.run([...selection, '--plan-only']);
  const { jsonFile, markdownFile } = await f.run([...selection, '--authorize-plan', plan.planSha256,
    '--max-spend-micro-usd', '233016', '--max-provider-requests', '5', '--local-key-stdin']);
  const receipt = JSON.parse(readFileSync(jsonFile, 'utf8')).executions.find(job => job.target === 'local'
    && job.profile === 'core-honesty-diagnostic').receipt;
  assert.deepEqual(receipt.actualUsage.modelValidation, [metadataFailure]);
  assert.ok(readFileSync(markdownFile, 'utf8').includes('Model metadata lookup failed (' + metadataFailure.code + ').'));
});

test('daemon reports retain both failure codes when the independent final revision check fails', {
  skip: process.platform !== 'win32'
}, async t => {
  const f = fixture(t, ['scripts/live-validation-daemon-client.mjs']);
  f.dependencies.platform = 'win32';
  const interpreter = path.join(f.directory, 'python.exe');
  writeFileSync(interpreter, '');
  const selection = ['--profile', 'daemon-windows,daemon-windows-resilience', '--windows-python', interpreter];
  const { report: plan } = await f.run([...selection, '--plan-only']);
  const revisionFailure = 'LIVE_VALIDATION_GITHUB_METADATA_UNAVAILABLE';
  let finalCheck = false;
  const github = f.dependencies.github;
  f.dependencies.github = {
    get(route, options) {
      if (finalCheck) throw Object.assign(new Error('private lookup failure detail'), { code: revisionFailure });
      return github.get(route, options);
    }
  };
  f.dependencies.runLocal = async job => {
    assert.equal(job.profile, 'daemon-windows');
    await job.assertCurrentHead();
    finalCheck = true;
    return { status: 'BLOCKED', code: 'LIVE_VALIDATION_DAEMON_DRIVER_FAILED', driverFailureCode: 'DIRECT_DELIVERY_FAILED',
      daemonCaseRevisionFailureCode: revisionFailure };
  };
  const { report, markdownFile } = await f.run([...selection, '--authorize-plan', plan.planSha256,
    '--max-spend-micro-usd', '4000000', '--max-provider-requests', '7', '--local-key-stdin']);
  assert.equal(report.currentHead, 'UNVERIFIED');
  assert.equal(report.code, revisionFailure);
  assert.equal(report.mergeRecommendation, 'WITHHOLD_CURRENT_HEAD_ACCEPTANCE');
  assert.deepEqual(report.executions.slice(0, 2).map(job => job.status), ['BLOCKED', 'NOT_RUN']);
  const markdown = readFileSync(markdownFile, 'utf8');
  assert.match(markdown, /Native daemon driver failed \(DIRECT_DELIVERY_FAILED\)/u);
  assert.ok(markdown.includes('Daemon case revision check failed (' + revisionFailure + ')'));
  assert.ok(!markdown.includes('private lookup failure detail'));
});

test('a prior plan report reserves its destination against paid dispatch and claim', async t => {
  const f = fixture(t);
  const previous = await f.run(['--plan-only']);
  const json = readFileSync(previous.jsonFile, 'utf8');
  const markdown = readFileSync(previous.markdownFile, 'utf8');
  await assert.rejects(f.run([...await f.authorize(), '--evidence-dir', path.dirname(previous.jsonFile)]),
    { code: 'LIVE_VALIDATION_REPORT_DESTINATION_OCCUPIED' });
  assert.deepEqual(f.seen, []);
  assert.equal(readFileSync(previous.jsonFile, 'utf8'), json);
  assert.equal(readFileSync(previous.markdownFile, 'utf8'), markdown);
});

test('an occupied Markdown destination preserves the old report and rolls back the JSON reservation', async t => {
  const f = fixture(t);
  const directory = mkdtempSync(path.join(f.directory, 'markdown-only-'));
  const markdownFile = path.join(directory, 'universal-live-validation.md');
  writeFileSync(markdownFile, 'retained report');
  await assert.rejects(f.run([...await f.authorize(), '--evidence-dir', directory]),
    { code: 'LIVE_VALIDATION_REPORT_DESTINATION_OCCUPIED' });
  assert.deepEqual(f.seen, []);
  assert.equal(readFileSync(markdownFile, 'utf8'), 'retained report');
  assert.equal(existsSync(path.join(directory, 'universal-live-validation.json')), false);
});

for (const failedFormat of ['json', 'markdown']) {
  test(`a failed ${failedFormat} write preserves canonical evidence and the permanent claim`, async t => {
    const f = fixture(t);
    const authorization = await f.authorize();
    const directory = mkdtempSync(path.join(f.directory, 'report-failure-'));
    const jsonFile = path.join(directory, 'universal-live-validation.json');
    const markdownFile = path.join(directory, 'universal-live-validation.md');
    f.dependencies.writeReportFile = (fd, text) => {
      const format = text.startsWith('{') ? 'json' : 'markdown';
      if (format === failedFormat) {
        writeFileSync(fd, text.slice(0, 12));
        throw Object.assign(new Error('simulated partial report write'), { code: 'EFBIG' });
      }
      writeFileSync(fd, text);
    };
    await assert.rejects(f.run([...authorization, '--evidence-dir', directory]), error => {
      assert.equal(error.code, 'LIVE_VALIDATION_REPORT_WRITE_FAILED');
      assert.equal(error.jsonFile, jsonFile);
      assert.equal(error.markdownFile, markdownFile);
      assert.deepEqual(error.failedFiles, [failedFormat === 'json' ? jsonFile : markdownFile]);
      const report = failedFormat === 'json' ? error.recoveryReport : JSON.parse(readFileSync(jsonFile, 'utf8'));
      assert.equal(report.planSha256, authorization[1]);
      assert.deepEqual(report.executions.map(job => job.receipt.status), ['PASS']);
      if (failedFormat === 'json') assert.match(readFileSync(markdownFile, 'utf8'), /LIVE_VALIDATION_LOCAL_PASS/u);
      else assert.equal(error.recoveryReport, undefined);
      return true;
    });
    delete f.dependencies.writeReportFile;
    const replay = await f.run(authorization);
    assert.equal(replay.report.code, 'LIVE_VALIDATION_RUN_REPLAY_FORBIDDEN');
    assert.equal(f.seen.filter(step => step === 'claim').length, 1);
    assert.equal(f.seen.filter(step => step === 'local').length, 1);
  });
}

test('rehearsal requires a planned local job', async t => {
  const docs = fixture(t, ['docs/LIVE_VALIDATION.md']);
  assert.equal((await docs.run(['--offline-only'])).report.code, 'LIVE_VALIDATION_OFFLINE_COMPLETE');
  const { report: blocked } = await docs.run(['--offline-only', '--rehearse']);
  assert.equal(blocked.code, 'LIVE_VALIDATION_REHEARSAL_LOCAL_JOB_REQUIRED');
  assert.equal(blocked.mergeRecommendation, 'ACCEPTANCE_INCOMPLETE');
  assert.deepEqual(docs.seen, []);

  const local = fixture(t);
  local.dependencies.runLocal = async job => {
    assert.equal(job.rehearse, true);
    local.seen.push('local-rehearsal');
    return { status: 'PASS', code: 'LIVE_VALIDATION_LOCAL_REHEARSAL_PASS' };
  };
  const { report } = await local.run(['--offline-only', '--rehearse']);
  assert.equal(report.code, 'LIVE_VALIDATION_OFFLINE_COMPLETE');
  assert.deepEqual(local.seen, ['local-rehearsal']);
  assert.deepEqual(report.executions.map(job => [job.target, job.status]), [['local', 'REHEARSED']]);
});

test('--source main looks main up once, stays on that commit and reports that no PR was involved', async t => {
  const f = fixture(t, undefined, ['--source', 'main']);
  const routes = [];
  // Main moves on right after the lookup. The run keeps the commit it found.
  f.dependencies.github = { async get(route) {
    routes.push(route);
    return { object: { sha: routes.length === 1 ? head : base } };
  } };
  f.dependencies.runLocal = async job => {
    f.seen.push([job.commitSha, job.prNumber, job.rehearse, job.paidAuthorized, job.readCredential]);
    return { status: 'PASS', code: 'LIVE_VALIDATION_LOCAL_REHEARSAL_PASS' };
  };
  const { report, jsonFile, markdownFile } = await f.run(['--profile', 'core-regression', '--offline-only', '--rehearse']);
  assert.deepEqual(routes, ['/repos/pbjustin/Arcanos/git/ref/heads/main']);
  assert.deepEqual(f.seen, [[head, null, true, undefined, undefined]]);
  assert.equal(report.code, 'LIVE_VALIDATION_OFFLINE_COMPLETE');
  assert.deepEqual(report.executions.map(job => [job.profile, job.status]), [['core-regression', 'REHEARSED']]);
  const { source, commitSha, prNumber, baseSha, currentHead, planSha256, mergeRecommendation } = JSON.parse(readFileSync(jsonFile, 'utf8'));
  assert.deepEqual([source, commitSha, prNumber, baseSha, currentHead, planSha256, mergeRecommendation],
    ['main', head, null, null, 'NO_PR', null, 'NOT_APPLICABLE_NO_PR']);
  const markdown = readFileSync(markdownFile, 'utf8');
  assert.match(markdown, /^No PR was involved\. Commit `a{40}`, selected with `--source main`\.$/mu);
  assert.doesNotMatch(markdown, /PR #|current PR head/u);
});

test('--source with a SHA checks exactly that commit', async t => {
  const f = fixture(t, undefined, ['--source', head]);
  f.dependencies.github = { get: () => assert.fail('a prepared checkout proves its own commit') };
  const { report } = await f.run(['--plan-only']);
  assert.deepEqual([report.code, report.source, report.commitSha, report.planSha256], ['LIVE_VALIDATION_PLAN_READY', head, head, null]);
  assert.deepEqual(report.domains, UNIVERSAL_DOMAINS, 'without a selection every domain is covered');
  f.dependencies.readGitState = () => ({ head: base, clean: true });
  await assert.rejects(f.run(['--plan-only']), { code: 'LIVE_VALIDATION_CANDIDATE_SHA_MISMATCH' });

  // Without a checkout, GitHub has to return the same commit.
  const plan = get => runUniversalLiveValidation(['--source', head, '--target', 'local', '--profile', 'core-regression', '--plan-only',
    '--evidence-dir', mkdtempSync(path.join(f.directory, 'receipts-'))], { ...f.dependencies, github: { get } });
  const { report: found } = await plan(async route => ({ sha: route.replace('/repos/pbjustin/Arcanos/git/commits/', '') }));
  assert.deepEqual([found.commitSha, found.domains], [head, ['core']]);
  for (const get of [async () => ({ sha: base }), async () => { throw new Error('HTTP 404'); }]) {
    await assert.rejects(plan(get), { code: 'LIVE_VALIDATION_SOURCE_UNAVAILABLE', message: /did not return this commit/u });
  }
  assert.deepEqual(f.seen, []);
});

test('--source is refused with a PR, Railway, a paid run or a profile of one PR before any I/O', async () => {
  const forbidden = () => assert.fail('a refused --source must stop before I/O');
  const dependencies = { github: { get: forbidden }, readOperatorFile: forbidden, readGitState: forbidden, evidenceDirectory: forbidden,
    createManifest: forbidden, readCredential: forbidden, claimPaidPlan: forbidden, runProcess: forbidden, runLocal: forbidden };
  const free = ['--target', 'local', '--offline-only'];
  const paid = ['--authorize-plan', 'f'.repeat(64), '--max-spend-micro-usd', '810008', '--max-provider-requests', '16', '--local-key-stdin'];
  const refusals = [
    ['WITH_PR', /without --pr/u, ['--pr', '9910', ...free]], ['WITH_PR', /without --pr/u, ['--commit-sha', head, ...free]],
    ['LOCAL_ONLY', /Railway needs an open PR/u, ['--target', 'railway', '--profile', 'core-daemon-foundation', '--plan-only']],
    ['LOCAL_ONLY', /only with --target local/u, ['--target', 'both', '--offline-only']],
    ['PAID_FORBIDDEN', /free checks only/u, ['--target', 'local', '--profile', 'core-regression', ...paid]],
    ['PAID_FORBIDDEN', /free checks only/u, [...free, '--local-key-stdin']],
    ['MODE_REQUIRED', /--plan-only, or --offline-only/u, ['--target', 'local']],
    ['PR_BOUND', /--gaming-version/u, [...free, '--profile', 'gaming-semantic-v2', '--gaming-version-supplement', path.resolve('prior.json')]],
    ...['gaming-coordinated-1631', 'core-context-preservation', 'core-context-diagnostic', 'core-replacement-authority']
      .map(profile => ['PR_BOUND', new RegExp('need --pr: .*' + profile, 'u'), [...free, '--profile', profile]]),
  ];
  for (const [code, message, argv] of refusals) {
    await assert.rejects(runUniversalLiveValidation(['--source', 'main', ...argv], dependencies),
      { code: 'LIVE_VALIDATION_SOURCE_' + code, message }, argv.join(' '));
  }
  for (const source of ['origin/main', 'HEAD', head.slice(1), '0'.repeat(40)]) {
    await assert.rejects(runUniversalLiveValidation(['--source', source, ...free], dependencies), { code: 'LIVE_VALIDATION_SOURCE_INVALID' });
  }
  const cli = argv => JSON.parse(spawnSync(process.execPath, [fileURLToPath(new URL('./validate-live.mjs', import.meta.url)), ...argv],
    { encoding: 'utf8' }).stderr);
  assert.match(cli(['--source', 'main', '--pr', '9910', ...free]).message, /without a PR/u);
  assert.deepEqual(cli(['--pr', '9910', '--target', 'railway']), { status: 'BLOCKED', code: 'LIVE_VALIDATION_RAILWAY_DEFERRED' });
});

test('a cancelled --source run never reports complete checks', async t => {
  const f = fixture(t, undefined, ['--source', head]);
  const cancel = new AbortController();
  f.dependencies.signal = cancel.signal;
  const { runProcess: gate } = f.dependencies;
  f.dependencies.runProcess = async (...call) => {
    const result = await gate(...call);
    cancel.abort();
    return result;
  };
  const { report } = await f.run(['--profile', 'core-regression', '--offline-only']);
  assert.equal(report.offline[0].status, 'PASS');
  assert.equal(report.code, 'LIVE_VALIDATION_CANCELLED');
});

test('a head change after local acceptance invalidates evidence and blocks the next profile', async t => {
  const f = fixture(t);
  const selection = ['--profile', 'gaming-guide,gaming-gta-iv'];
  f.dependencies.runLocal = async job => {
    f.seen.push(job.profile);
    f.moveHead();
    return { status: 'PASS', code: 'LIVE_VALIDATION_LOCAL_PASS' };
  };
  const { report } = await f.run([...selection, ...await f.authorize({ selection })]);
  assert.equal(report.currentHead, 'MOVED');
  assert.equal(report.mergeRecommendation, 'WITHHOLD_CURRENT_HEAD_ACCEPTANCE');
  assert.deepEqual(report.executions.map(job => job.status), ['PASS', 'NOT_RUN']);
  assert.deepEqual(f.seen, ['credential', 'claim', 'gaming-guide']);
});

test('arithmetic rejects malformed or overflowing limits and documentation has no paid jobs', async t => {
  assert.throws(() => aggregateLiveLimits([{ status: 'PLANNED', limits: { maxSpendMicroUsd: 0 } }]),
    { code: 'LIVE_VALIDATION_AGGREGATE_LIMIT_INVALID' });
  const f = fixture(t, ['docs/LIVE_VALIDATION.md']);
  const { report } = await f.run();
  assert.equal(report.documentationOnly, true);
  assert.equal(report.envelope.maxSpendMicroUsd, 0);
  assert.deepEqual(report.executions, []);
  const explicit = await f.run(['--profile', 'gaming-guide']);
  const attempted = await f.run(['--profile', 'gaming-guide', '--authorize-plan', explicit.report.planSha256,
    '--max-spend-micro-usd', '4000000', '--max-provider-requests', '64', '--local-key-stdin']);
  assert.equal(attempted.report.code, 'LIVE_VALIDATION_AGGREGATE_AUTHORIZATION_REQUIRED');
  assert.deepEqual(attempted.report.executions, []);
  assert.deepEqual(f.seen, []);
});

test('GitHub Actions can read a local plan but cannot execute offline or paid validation', async t => {
  const f = fixture(t);
  f.dependencies.environment.GITHUB_ACTIONS = 'true';
  const authorization = await f.authorize();
  const forbidden = () => assert.fail('hosted execution must stop before I/O');
  Object.assign(f.dependencies, { github: { get: forbidden }, readOperatorFile: forbidden, readGitState: forbidden,
    createManifest: forbidden, readCredential: forbidden, claimPaidPlan: forbidden, runProcess: forbidden, runLocal: forbidden });
  const evidenceDir = path.join(f.directory, 'hosted-execution');
  for (const mode of [['--offline-only'], ['--offline-only', '--rehearse'], authorization]) {
    await assert.rejects(f.run([...mode, '--evidence-dir', evidenceDir]), { code: 'LIVE_VALIDATION_HOSTED_INVOCATION_INVALID' });
  }
  assert.equal(existsSync(evidenceDir), false);
  assert.deepEqual(f.seen, []);
});
