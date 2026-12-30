import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { aggregateLiveLimits, inspectUniversalPr, isFailedUniversalReport, parseUniversalLiveArguments, runProcess, runUniversalLiveValidation,
  universalSummary } from './validate-live.mjs';
import { validationHash } from './live-validation-bootstrap.mjs';
import { completedCheck, temporaryRepository } from './live-validation-checks-testkit.mjs';
import { explainValidationCode } from './live-validation-messages.mjs';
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
    async runProcess(_exe, argv, options) {
      assert.equal(Object.keys(options.env).some(key => /TOKEN|SECRET|API_KEY|DATABASE_URL/u.test(key)), false);
      return completedCheck(argv, options, { revision: head });
    },
    startResources: async ({ needs }) => ({ describe: needs.map(id => ({ id, via: 'fixture' })), environmentFor: () => ({}), stop: async () => ({ status: 'PASS', failures: [] }) }),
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

test('a checkout that is switched while its dependencies or its build are prepared proves nothing, even if it is switched back', async t => {
  const f = fixture(t, undefined, ['--source', head]);
  const { runProcess: gate } = f.dependencies;
  for (const step of ['ci', 'run']) {
    const directory = path.join(f.directory, 'switched-' + step);
    const candidate = path.join(directory, 'candidate');
    let moves = 'none';
    f.dependencies.readGitState = target => ({ head: target === candidate ? head : base, clean: true, moves });
    f.dependencies.github = { get: async route => route.includes('/compare/') ? { status: 'ahead', merge_base_commit: { sha: head } } : { sha: head, tree: { sha: base } } };
    const started = [];
    f.dependencies.runProcess = async (program, argv, options) => {
      if (program === 'git') { if (argv[0] === 'clone') mkdirSync(candidate); return { status: 'PASS' }; }
      started.push(argv[1]);
      if (argv[1] === step) moves = 'there and back';
      return gate(program, argv, options);
    };
    const result = await runUniversalLiveValidation(['--source', head, '--target', 'local', '--profile', 'core-regression', '--evidence-dir', directory], f.dependencies);
    assertOneVerdict(result, 'BLOCKED', 'CANDIDATE_CHANGED');
    assert.deepEqual(started, step === 'ci' ? ['ci'] : ['ci', 'run'], 'nothing is built or tested after it');
    assert.equal(result.report.offline[started.length - 1].status, 'INVALIDATED');
    assert.equal(result.report.candidate.integrity, 'CHANGED');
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
    // The parent polls for existence. Publish the marker only once it contains the complete path.
    fs.writeFileSync(ready + '.tmp', require('node:os').tmpdir());
    fs.renameSync(ready + '.tmp', ready);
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
    assert.equal(gate.status, 'CANCELLED');
    assert.equal(gate.cancelled, true);
    assert.equal(gate.code, undefined);
    assert.deepEqual([report.status, report.code], ['CANCELLED', 'LIVE_VALIDATION_CANCELLED']);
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
  const answer = status => async route => route.includes('/compare/') ? { status, merge_base_commit: { sha: head } }
    : route.endsWith('/branches-where-head') ? [] : { sha: head, tree: { sha: base } };
  const { report: found } = await plan(answer('ahead'));
  assert.deepEqual([found.commitSha, found.domains], [head, ['core']]);
  for (const get of [async () => ({ sha: base }), async () => { throw new Error('HTTP 404'); }]) {
    await assert.rejects(plan(get), { code: 'LIVE_VALIDATION_SOURCE_UNAVAILABLE' });
  }
  await assert.rejects(plan(answer('diverged')), { code: 'LIVE_VALIDATION_SOURCE_FOREIGN' });
  assert.deepEqual(f.seen, []);
});

test('--source and --suite are refused with a PR, a paid run, another selection or a profile of one PR before any I/O', async () => {
  const forbidden = () => assert.fail('a refused --source must stop before I/O');
  const dependencies = { github: { get: forbidden }, readOperatorFile: forbidden, readGitState: forbidden, evidenceDirectory: forbidden,
    createManifest: forbidden, readCredential: forbidden, claimPaidPlan: forbidden, runProcess: forbidden, runLocal: forbidden };
  const free = ['--target', 'local', '--offline-only'];
  const paid = ['--authorize-plan', 'f'.repeat(64), '--max-spend-micro-usd', '810008', '--max-provider-requests', '16', '--local-key-stdin'];
  const local = ['--target', 'local'];
  const refusals = [
    ['SOURCE_WITH_PR', /without --pr/u, ['--source', 'main', '--pr', '9910', ...free]],
    ['SOURCE_WITH_PR', /without --pr/u, ['--source', 'main', '--commit-sha', head, ...free]],
    ['SOURCE_PAID_FORBIDDEN', /--target railway/u, ['--source', 'main', ...local, '--profile', 'core-regression', ...paid]],
    ['SOURCE_PAID_FORBIDDEN', /never paid/u, ['--source', 'local', ...free, '--local-key-stdin']],
    ['SNAPSHOT_CANDIDATE_CONFLICT', /own copy/u, ['--source', 'local', ...local, '--candidate-dir', path.resolve('candidate')]],
    ['SOURCE_PR_BOUND', /--gaming-version/u, ['--source', 'main', ...free, '--profile', 'gaming-semantic-v2', '--gaming-version-supplement', path.resolve('prior.json')]],
    ...['gaming-coordinated-1631', 'core-context-preservation', 'core-context-diagnostic', 'core-replacement-authority']
      .map(profile => ['SOURCE_PR_BOUND', new RegExp('need --pr: .*' + profile, 'u'), ['--source', 'main', ...free, '--profile', profile]]),
    ...['--source', '--pr'].map(flag => ['SUITE_PROVIDER_FREE', /nothing to authorize/u, [flag, flag === '--pr' ? '9910' : 'main', ...local, '--suite', 'docs', ...(flag === '--pr' ? paid : ['--rehearse'])]]),
    ['SUITE_SELECTION_CONFLICT', /--suite alone/u, ['--source', 'main', ...local, '--suite', 'docs', '--domain', 'tutor']],
    ['SUITE_UNKNOWN', /describes the suites that exist/u, ['--source', 'main', ...local, '--suite', 'no-such-suite']],
    ['RAILWAY_DEFERRED', /exactly one registered hosted profile or suite/u, ['--source', 'main', '--target', 'both', '--offline-only']],
  ];
  for (const [code, message, argv] of refusals) {
    await assert.rejects(runUniversalLiveValidation(argv, dependencies), { code: 'LIVE_VALIDATION_' + code }, argv.join(' '));
    assert.match(explainValidationCode('LIVE_VALIDATION_' + code), message);
  }
  for (const source of ['origin/main', 'HEAD', head.slice(1), '0'.repeat(40)]) {
    await assert.rejects(runUniversalLiveValidation(['--source', source, ...free], dependencies), { code: 'LIVE_VALIDATION_SOURCE_INVALID' });
  }
  await assert.rejects(runUniversalLiveValidation(['--source', 'main', ...local, '--suite', 'no-such-suite'], dependencies), { detail: /^docs, / });
  await assert.rejects(runUniversalLiveValidation(['--source', 'main', ...local, '--no-such-option'], dependencies), { message: /\(--no-such-option\)$/u });
  const cli = argv => JSON.parse(spawnSync(process.execPath, [fileURLToPath(new URL('./validate-live.mjs', import.meta.url)), ...argv],
    { encoding: 'utf8' }).stderr);
  assert.match(cli(['--source', 'main', '--pr', '9910', ...free]).message, /Choose one source/u);
  assert.deepEqual([cli(['--pr', '9910', '--target', 'both'])].map(({ status, code }) => [status, code]), [['BLOCKED', 'LIVE_VALIDATION_RAILWAY_DEFERRED']]);
});

test('a source without a PR and a suite run at once, while a PR still starts with a plan', () => {
  const mode = argv => { const { offlineOnly, planOnly, prNumber } = parseUniversalLiveArguments([...argv, '--target', 'local']); return [!!offlineOnly, !!planOnly, prNumber]; };
  assert.deepEqual(mode(['--source', 'main']), [true, false, null]);
  assert.deepEqual(mode(['--source', 'local', '--suite', 'docs']), [true, false, null]);
  assert.deepEqual(mode(['--source', 'commit', '--plan-only']), [false, true, null]);
  assert.deepEqual(mode(['--pr', '1640', '--suite', 'docs,types']), [true, false, 1640]);
  assert.deepEqual(mode(['--pr', '1640']), [false, false, 1640]);
});

/** Every place that states the result has to state the same one. */
function assertOneVerdict({ report, jsonFile, markdownFile }, status, code) {
  assert.deepEqual([report.status, report.code], [status, 'LIVE_VALIDATION_' + code]);
  const written = JSON.parse(readFileSync(jsonFile, 'utf8'));
  assert.deepEqual([written.status, written.code, written.checks], [report.status, report.code, report.checks]);
  assert.match(readFileSync(markdownFile, 'utf8'), new RegExp(`^Result \\*\\*${status}\\*\\* \\(LIVE_VALIDATION_${code}\\)\\.$`, 'mu'));
  const line = universalSummary({ report, jsonFile, markdownFile });
  assert.deepEqual([line.status, line.code, line.checks], [report.status, report.code, report.checks]);
  const succeeded = ['PASS', 'PLANNED'].includes(status);
  assert.equal(isFailedUniversalReport(report), !succeeded, 'the exit code');
  assert.equal(line.message === undefined, succeeded, 'only a run that needs attention is explained');
}

test('a zero exit with failed tests fails the individual check, the report files, console and exit decision', async t => {
  const f = fixture(t, undefined, ['--source', head]);
  const passing = f.dependencies.runProcess;
  f.dependencies.runProcess = async (program, argv, options) => {
    const result = await passing(program, argv, options);
    if (options.captureOutput) result.output = 'ℹ tests 2\nℹ suites 0\nℹ pass 1\nℹ fail 1\nℹ cancelled 0\nℹ skipped 0\nℹ todo 0\n';
    return result;
  };
  const run = await f.run(['--profile', 'core-regression', '--offline-only']);
  assertOneVerdict(run, 'FAILED', 'OFFLINE_GATE_FAILED');
  const check = run.report.offline.find(item => item.id === 'live-runtime-regressions');
  assert.deepEqual([check.status, check.exitCode, check.tests.failed, run.report.checks.failed], ['FAILED', 0, 1, 1]);
  assert.match(readFileSync(run.markdownFile, 'utf8'), /live-runtime-regressions \*\*FAILED\*\* .*1 failed/u);
  assert.equal(f.seen.length, 0);
});

test('a mandatory failure, a missing result and a failed rehearsal can never read like a finished run', async t => {
  const f = fixture(t, undefined, ['--source', head]);
  const free = ['--profile', 'core-regression', '--offline-only'];
  const { runProcess: passing } = f.dependencies;
  const answers = {};
  f.dependencies.runProcess = async (program, argv, options) => {
    const done = await passing(program, argv, options);
    return options.captureJson ? { ...done, ...answers.evaluation } : { ...done, ...answers.runtime };
  };
  assertOneVerdict(await f.run(free), 'PASS', 'OFFLINE_COMPLETE');
  answers.runtime = { status: 'FAILED', exitCode: 1 };
  const mixed = await f.run(free);
  assertOneVerdict(mixed, 'FAILED', 'OFFLINE_GATE_FAILED');
  assert.deepEqual([mixed.report.checks.passed, mixed.report.checks.failed], [1, 1]);
  answers.runtime = { output: '\u2139 pass 0\n' };
  assertOneVerdict(await f.run(free), 'BLOCKED', 'OFFLINE_GATE_BLOCKED');
  answers.runtime = {};

  f.dependencies.platform = 'win32';
  const optional = await f.run(free);
  assertOneVerdict(optional, 'PASS', 'OFFLINE_COMPLETE');
  assert.deepEqual(optional.report.checks.optionalNotRun, [{ id: 'live-validation-posix-regressions', code: 'LIVE_VALIDATION_POSIX_RUNNER_REQUIRED' }]);
  assert.match(readFileSync(optional.markdownFile, 'utf8'), /^- live-validation-posix-regressions \*\*NOT_RUN\*\* \(optional\) \(LIVE_VALIDATION_POSIX_RUNNER_REQUIRED\)$/mu);
  f.dependencies.platform = 'linux';

  for (const [status, verdict] of [['FAILED', 'FAILED'], ['BLOCKED', 'BLOCKED']]) {
    f.dependencies.runLocal = async () => ({ status, code: 'LIVE_VALIDATION_PROFILE_FAILED' });
    const rehearsal = await f.run([...free, '--rehearse']);
    assertOneVerdict(rehearsal, verdict, 'REHEARSAL_FAILED');
    assert.equal(rehearsal.report.checks.failed, 0, 'the checks themselves passed');
  }
  f.dependencies.runLocal = async () => ({ status: 'PASS', code: 'LIVE_VALIDATION_LOCAL_REHEARSAL_PASS' });
  assertOneVerdict(await f.run([...free, '--rehearse']), 'PASS', 'OFFLINE_COMPLETE');
  // A profile that was asked for and cannot run on this system is missing, not skipped.
  assertOneVerdict(await f.run(['--profile', 'core-regression,daemon-windows', '--offline-only', '--rehearse']), 'INCOMPLETE', 'EXECUTION_INCOMPLETE');
});

test('a failed paid profile is reported as failed everywhere', async t => {
  const f = fixture(t);
  f.dependencies.runLocal = async () => ({ status: 'FAILED', code: 'LIVE_VALIDATION_PROFILE_FAILED' });
  const { report } = await f.run(await f.authorize());
  assert.deepEqual([report.status, report.code, report.spending], ['FAILED', 'LIVE_VALIDATION_EXECUTION_FAILED',
    { mode: 'PAID', authorizedMicroUsd: 2_000_000, authorizedRequests: 32 }]);
  assert.equal(isFailedUniversalReport(report), true);
});

test('a candidate that changes during the run invalidates it, and the report keeps the selected commit', async t => {
  const f = fixture(t);
  const selection = ['--profile', 'core-regression'];
  const { runProcess: gate, github, runLocal } = f.dependencies;
  let revision = head;
  f.dependencies.readGitState = directory => ({ head: directory.endsWith('candidate') ? revision : base, clean: true });
  const changedWhile = async (options, install) => {
    revision = head;
    Object.assign(f.dependencies, { runProcess: gate, github, runLocal }, install(() => { revision = 'e'.repeat(40); }));
    const result = await f.run([...selection, ...options]);
    assertOneVerdict(result, 'BLOCKED', 'CANDIDATE_CHANGED');
    const { report } = result;
    assert.deepEqual([report.commitSha, report.planSha256, report.candidate.integrity, report.mergeRecommendation], [head, null, 'CHANGED', 'ACCEPTANCE_INCOMPLETE']);
    assert.match(report.remaining[0], /proves nothing about the selected commit/u);
    return report;
  };
  const authorization = await f.authorize({ selection });

  const between = await changedWhile(['--offline-only'], change => ({ runProcess: async (...call) => { const done = await gate(...call); change(); return done; } }));
  assert.deepEqual(between.offline.map(({ status, code }) => [status, code]), [['INVALIDATED', 'LIVE_VALIDATION_CANDIDATE_CHANGED'], ['NOT_RUN', 'LIVE_VALIDATION_CANDIDATE_CHANGED']]);

  // The last thing that happens before the report is written. Every check has passed by then.
  let lookups = 0;
  const last = await changedWhile(['--offline-only'], change => ({ github: { get: async (...call) => { if (++lookups === 6) change(); return github.get(...call); } } }));
  assert.ok(last.offline.every(check => check.status === 'PASS'));

  const rehearsed = await changedWhile(['--offline-only', '--rehearse'], change => ({ runLocal: async () => { change(); return { status: 'PASS', code: 'LIVE_VALIDATION_LOCAL_REHEARSAL_PASS' }; } }));
  assert.deepEqual(rehearsed.executions.map(job => job.status), ['INVALIDATED']);

  const paid = await changedWhile(authorization, change => ({ runLocal: async job => { const receipt = await runLocal(job); change(); return { ...receipt, actualUsage: { requests: 3 } }; } }));
  assert.deepEqual([paid.executions[0].status, paid.executions[0].receipt.actualUsage.requests], ['INVALIDATED', 3], 'what was spent stays visible');
});

test('a provider-free run authorizes nothing and asks for nothing that only a paid run needs', async t => {
  const paidOnly = /paid|credential|key|pr-head/u;
  const nothing = { mode: 'PROVIDER_FREE', authorizedMicroUsd: 0, authorizedRequests: 0 };
  const main = fixture(t, undefined, ['--source', head]);
  main.dependencies.runLocal = async () => ({ status: 'PASS', code: 'LIVE_VALIDATION_LOCAL_REHEARSAL_PASS' });
  for (const mode of [['--plan-only'], ['--offline-only'], ['--offline-only', '--rehearse']]) {
    const { report, markdownFile } = await main.run(['--profile', 'core-regression', ...mode]);
    assert.deepEqual([report.spending, report.envelope, report.futurePaidRun, report.planSha256], [nothing, null, null, null]);
    assert.ok(report.executions.every(job => job.requirements[0] === 'exact-commit' && !job.requirements.some(name => paidOnly.test(name)) && !job.limits), mode.join(' '));
    assert.equal(report.executions[0].rehearsalLimits !== undefined, mode.includes('--rehearse'));
    const markdown = readFileSync(markdownFile, 'utf8');
    assert.match(markdown, /^Authorized spending: 0 microUSD\. /mu);
    assert.doesNotMatch(markdown, /ceiling|later paid run/u);
  }

  // The plan of a PR can be paid later. Its report says so, apart from what this run may do.
  const pr = fixture(t);
  const { report, markdownFile } = await pr.run(['--plan-only']);
  assert.deepEqual(report.spending, nothing);
  assert.deepEqual(report.executions[0].requirements, ['exact-pr-head', 'reviewed-profile']);
  assert.deepEqual([report.futurePaidRun.authorized, report.futurePaidRun.ceiling], [false, report.envelope]);
  assert.deepEqual(report.futurePaidRun.requirements, ['exact-pr-head', 'reviewed-profile', 'verified-artifact', 'dedicated-validation-provider-credential',
    'aggregate-paid-authorization', 'clean-candidate-build', 'dedicated-key-stdin']);
  assert.match(readFileSync(markdownFile, 'utf8'), /^Authorized spending: 0 microUSD\. [^\n]*\n\nFor information only: a later paid run would need its own authorization\./mu);
  assert.deepEqual(pr.seen, []);
  const paid = await pr.run(await pr.authorize());
  assert.ok(['dedicated-validation-provider-credential', 'aggregate-paid-authorization', 'dedicated-key-stdin'].every(name => paid.report.executions[0].requirements.includes(name)));
  assert.deepEqual([paid.report.spending, paid.report.futurePaidRun], [{ mode: 'PAID', authorizedMicroUsd: 2_000_000, authorizedRequests: 32 }, null]);
});

test('the digest of a PR plan still covers exactly what it covered before, including what a paid run needs', async t => {
  const { report } = await fixture(t).run(['--plan-only']);
  const [{ profileHash, artifactSha256, targetHash }] = report.executions;
  assert.equal(report.planSha256, validationHash({ prNumber: 9910, commitSha: head, baseSha: base, controllerRevision: base, target: 'local', domains: ['gaming'],
    executions: [{ domain: 'gaming', profile: 'gaming-guide', target: 'local', status: 'PLANNED', limits: LIVE_VALIDATION_HARD_LIMITS,
      requirements: ['exact-pr-head', 'reviewed-profile', 'verified-artifact', 'dedicated-validation-provider-credential', 'aggregate-paid-authorization',
        'clean-candidate-build', 'dedicated-key-stdin'],
      profileHash, artifactSha256, targetHash, modelIds: target.models.map(model => model.id) }],
    envelope: LIVE_VALIDATION_HARD_LIMITS }));
});

test('uncommitted work is checked as a snapshot that never becomes a paid plan', async t => {
  const repository = temporaryRepository(t, { 'docs/guide.md': 'old', 'package.json': '{}', '.gitignore': '.env\n' });
  repository.write({ 'docs/guide.md': 'new', 'notes.md': 'added', 'private.pem': 'text', '.env': 'NAME=value' });
  const evidence = mkdtempSync(path.join(tmpdir(), 'arcanos-universal-fixture-'));
  t.after(() => rmSync(evidence, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
  const forbidden = () => assert.fail('a local snapshot needs no network, credential or claim');
  const ran = [];
  const dependencies = { repositoryRoot: repository.directory, environment: { PATH: process.env.PATH, npm_execpath: process.env.npm_execpath },
    github: { get: forbidden }, readCredential: forbidden, claimPaidPlan: forbidden, runLocal: forbidden,
    runProcess: async (_program, argv, options) => {
      ran.push([argv.at(-1), readFileSync(path.join(options.cwd, 'docs/guide.md'), 'utf8'), existsSync(path.join(options.cwd, 'private.pem')), existsSync(path.join(options.cwd, '.env'))]);
      return completedCheck(argv, options);
    } };
  const run = (directory, ...extra) => runUniversalLiveValidation(['--source', 'local', '--target', 'local', '--evidence-dir', path.join(evidence, directory), ...extra], dependencies);
  const result = await run('suite', '--suite', 'docs');
  assertOneVerdict(result, 'PASS', 'OFFLINE_COMPLETE');
  assert.deepEqual(ran, [['docs:check', 'new', false, false], ['--local-only', 'new', false, false]]);
  const { report } = result;
  assert.deepEqual([report.source, report.suites, report.level, report.planSha256, report.envelope, report.executions], ['local', ['docs'], 1, null, null, []]);
  assert.deepEqual(report.snapshot, { baseCommitSha: repository.head, changed: ['docs/guide.md', 'notes.md'], excluded: [{ path: 'private.pem', reason: 'CREDENTIAL_FILE' }] });
  assert.notEqual(report.commitSha, repository.head);
  assert.equal(repository.git('rev-parse', 'HEAD'), repository.head);
  assert.match(readFileSync(result.markdownFile, 'utf8'), /snapshot of the uncommitted work on top of .*2 changed files, and it stays on this computer/u);
  // The result also says which Node.js produced it, and whether the repository asks for another one.
  assert.deepEqual(report.toolchain, { node: process.versions.node, expectedNode: null, platform: process.platform });
  repository.write({ 'package.json': JSON.stringify({ engines: { node: '1.2.3' } }) });
  const other = await run('toolchain', '--suite', 'docs');
  assert.ok(other.report.remaining.some(item => item.startsWith('Repeat the run with Node 1.2.3.')));
  repository.write({ 'package.json': '{}' });
  // A plan names the same commit and leaves no copy behind.
  const planned = await run('plan', '--suite', 'docs', '--plan-only');
  assertOneVerdict(planned, 'PLANNED', 'PLAN_READY');
  assert.equal(planned.report.commitSha, report.commitSha);
  assert.equal(existsSync(path.join(evidence, 'plan', 'snapshot')), false);
});

test('the guide describes every suite as the catalog has it', async () => {
  const { SUITES, SUITE_CHECKS } = await import('./live-validation-suites.mjs');
  const guide = readFileSync(new URL('../docs/LIVE_VALIDATION.md', import.meta.url), 'utf8');
  for (const { id, level, title, checks, hosted } of Object.values(SUITES)) {
    const needs = checks.flatMap(name => SUITE_CHECKS[name].needs).join();
    const services = [...(needs.includes('postgres') ? ['PostgreSQL'] : []), ...(needs.includes('redis') ? ['Redis'] : [])].join(', ') || 'None';
    assert.ok(guide.includes(`| \`${id}\` | ${level} | ${title} | ${services} | ${hosted ? 'Yes' : 'No'} |`), id);
  }
});

test('a prepared checkout has to prove that its compiled files belong to the selected commit', async t => {
  const f = fixture(t, undefined, ['--source', head]);
  f.dependencies.createManifest = () => { throw Object.assign(new Error('another build'), { code: 'LIVE_VALIDATION_LOCAL_BUILD_MISMATCH' }); };
  const ran = [];
  const { runProcess: gate } = f.dependencies;
  f.dependencies.runProcess = async (...call) => { ran.push(call[1]); return gate(...call); };
  for (const selection of [['--suite', 'startup-fast'], ['--domain', 'tutor'], ['--profile', 'core-regression']]) {
    const stale = await f.run(selection);
    assertOneVerdict(stale, 'BLOCKED', 'LOCAL_BUILD_MISMATCH');
    assert.equal(stale.report.offline.find(check => check.id === 'candidate-build-receipt').status, 'BLOCKED');
  }
  assert.deepEqual(ran, [], 'nothing runs with the output of another commit');
  // A check that needs no compiled file, and a suite that builds by itself, do not depend on it.
  assertOneVerdict(await f.run(['--suite', 'docs']), 'PASS', 'OFFLINE_COMPLETE');
  assertOneVerdict(await f.run(['--suite', 'build']), 'PASS', 'OFFLINE_COMPLETE');
});

test('an evidence directory that is already in use is refused, and nothing in it is touched', async t => {
  const repository = temporaryRepository(t, { 'docs/guide.md': 'text', 'package.json': '{}' });
  const evidence = mkdtempSync(path.join(tmpdir(), 'arcanos-universal-fixture-'));
  t.after(() => rmSync(evidence, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
  const forbidden = () => assert.fail('a refused directory needs no network and no command');
  for (const [source, name, mode] of [['local', 'candidate', []], ['local', 'snapshot', ['--plan-only']], ['commit', 'candidate', []]]) {
    const directory = path.join(evidence, source + name);
    mkdirSync(directory, { mode: 0o700 }); // Linux refuses a directory that others can read before it looks at anything else.
    mkdirSync(path.join(directory, name));
    writeFileSync(path.join(directory, name, 'important.txt'), 'kept');
    const run = runUniversalLiveValidation(['--source', source, '--suite', 'docs', '--target', 'local', '--evidence-dir', directory, ...mode],
      { repositoryRoot: repository.directory, environment: { PATH: process.env.PATH }, github: { get: forbidden }, runProcess: forbidden });
    if (source === 'local') await assert.rejects(run, { code: 'LIVE_VALIDATION_REPORT_DESTINATION_OCCUPIED' });
    else assertOneVerdict(await run, 'FAILED', 'REPORT_DESTINATION_OCCUPIED');
    assert.equal(readFileSync(path.join(directory, name, 'important.txt'), 'utf8'), 'kept');
  }
});

test('a named module that a documentation PR leaves out is missing from the result', async t => {
  const f = fixture(t, ['docs/API.md']);
  assertOneVerdict(await f.run(['--offline-only']), 'PASS', 'OFFLINE_COMPLETE');
  const named = await f.run(['--offline-only', '--domain', 'tutor']);
  assertOneVerdict(named, 'INCOMPLETE', 'EXECUTION_INCOMPLETE');
  assert.equal(named.report.mergeRecommendation, 'ACCEPTANCE_INCOMPLETE');
  assert.ok(named.report.remaining.some(item => /named domains and profiles did not run/u.test(item)));
  assertOneVerdict(await f.run(['--plan-only', '--domain', 'tutor']), 'PLANNED', 'PLAN_READY');
});

test('the production start is compared with the tracked settings, and a broken file costs only the comparison', async t => {
  const f = fixture(t, undefined, ['--source', head]);
  const candidate = path.join(f.directory, 'candidate');
  const railway = readFileSync(new URL('../.railway/settings.json', import.meta.url), 'utf8');
  writeFileSync(path.join(candidate, 'package.json'), JSON.stringify({ engines: { node: process.versions.node } }));
  mkdirSync(path.join(candidate, '.railway'), { recursive: true });
  writeFileSync(path.join(candidate, '.railway/settings.json'), railway);
  const compared = await f.run(['--suite', 'startup']);
  assertOneVerdict(compared, 'PASS', 'OFFLINE_COMPLETE');
  const statusOf = Object.fromEntries(compared.report.parity.rows.map(row => [row.setting, row.status]));
  assert.deepEqual([statusOf['deploy.startCommand'], statusOf.DATABASE_URL, statusOf['build.command'], compared.report.parity.productionRead], ['SAME', 'NOT_VERIFIED', 'NOT_VERIFIED', false]);
  assert.match(readFileSync(compared.markdownFile, 'utf8'), /^## Compared with production$[\s\S]*That is no proof of parity\./mu);
  writeFileSync(path.join(candidate, '.railway/settings.json'), railway + ',');
  const broken = await f.run(['--suite', 'startup']);
  assertOneVerdict(broken, 'PASS', 'OFFLINE_COMPLETE');
  assert.equal(broken.report.parity, undefined);
});

test('checks that need a service get a disposable one, and it is stopped after success, failure and cancellation', async t => {
  const f = fixture(t, undefined, ['--source', head]);
  const events = [];
  const { runProcess: gate } = f.dependencies;
  const suites = await import('./live-validation-suites.mjs');
  const database = Object.values(suites.SUITES).find(suite => suite.checks.some(id => suites.SUITE_CHECKS[id].needs.includes('postgres')));
  const start = { status: 'PASS', failures: [] };
  f.dependencies.startResources = async ({ needs }) => {
    events.push('start ' + needs.join());
    return { describe: [{ id: needs[0], via: 'container', engine: 'podman' }], environmentFor: () => ({ DISPOSABLE_SERVICE: 'loopback' }), stop: async () => { events.push('stop'); return start; } };
  };
  const run = () => f.run(['--suite', database.id]);
  assertOneVerdict(await run(), 'PASS', 'OFFLINE_COMPLETE');
  f.dependencies.runProcess = async (...call) => ({ ...await gate(...call), status: 'FAILED', exitCode: 1 });
  assertOneVerdict(await run(), 'FAILED', 'OFFLINE_GATE_FAILED');
  const cancel = new AbortController();
  f.dependencies.signal = cancel.signal;
  f.dependencies.runProcess = async (...call) => { cancel.abort(); return { ...await gate(...call), status: 'FAILED', cancelled: true }; };
  assertOneVerdict(await run(), 'CANCELLED', 'CANCELLED');
  assert.equal(events.filter(event => event === 'stop').length, events.filter(event => event.startsWith('start')).length);
  Object.assign(f.dependencies, { signal: undefined, runProcess: gate });
  Object.assign(start, { status: 'FAIL', failures: ['postgres:container'] });
  assertOneVerdict(await run(), 'BLOCKED', 'OFFLINE_GATE_BLOCKED');
  // Without the service its checks do not run, and the report says why.
  f.dependencies.startResources = async () => { throw Object.assign(new Error('unavailable'), { code: 'LIVE_VALIDATION_RESOURCE_UNAVAILABLE', reason: 'It needs a disposable PostgreSQL 18.' }); };
  const missing = await run();
  assertOneVerdict(missing, 'INCOMPLETE', 'OFFLINE_INCOMPLETE');
  assert.match(readFileSync(missing.markdownFile, 'utf8'), /\*\*UNAVAILABLE\*\*\. It needs a disposable PostgreSQL 18\./u);
});

test('an impatient second signal does not end the cleanup', () => {
  // The lookup never ends by itself. Once it has begun, every signal arrives twice, and the end of the run takes a moment.
  const preload = 'data:text/javascript,' + encodeURIComponent(`globalThis.fetch = (_url, { signal }) => new Promise((_resolve, reject) => {
    signal.addEventListener('abort', () => { setTimeout(() => reject(signal.reason), 300); });
    setImmediate(() => { for (const name of ['SIGINT', 'SIGTERM', 'SIGHUP', 'SIGINT', 'SIGTERM', 'SIGHUP']) if (!process.emit(name)) process.exit(99); });
  });`);
  // A real GitHub job would be refused before the lookup, so the child must not look like one.
  const { GITHUB_TOKEN: _token, GITHUB_ACTIONS: _actions, ...env } = process.env;
  const { status, stderr } = spawnSync(process.execPath, ['--import', preload, fileURLToPath(new URL('./validate-live.mjs', import.meta.url)), '--source', 'main', '--suite', 'docs', '--target', 'local'], { encoding: 'utf8', env });
  assert.deepEqual([status, JSON.parse(stderr).status], [1, 'CANCELLED']);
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
  const cancelled = await f.run(['--profile', 'core-regression', '--offline-only']);
  assert.equal(cancelled.report.offline[0].status, 'PASS');
  assertOneVerdict(cancelled, 'CANCELLED', 'CANCELLED');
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
