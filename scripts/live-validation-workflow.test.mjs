import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync,
  symlinkSync, truncateSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import yaml from 'js-yaml';
import { parseLiveValidationControllerArguments } from './live-validation-controller.mjs';
import { verifyHostedBuildOutputs } from './live-validation-hosted-artifacts.mjs';
import { selectUniversalValidation, UNIVERSAL_PROFILES } from './live-validation-universal-policy.mjs';
import { parseUniversalLiveArguments } from './validate-live.mjs';

const workflow = yaml.load(readFileSync(new URL('../.github/workflows/live-pr-acceptance.yml', import.meta.url), 'utf8'));
const SHA = 'a'.repeat(40);
const CONTROLLER_SHA = 'b'.repeat(40);
const actions = new Set([
  'actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1',
  'actions/setup-node@949feb2413d6458794dcd2491c4babbbce0c15c1',
  'actions/setup-python@5fda3b95a4ea91299a34e894583c3862153e4b97',
  'actions/upload-artifact@cf430e030ddbb5b0abf93d22962f4752f3646cd9',
  'actions/download-artifact@9000827ccba6bdab643e8b6fd33ac0654aef8333',
]);
const offline = workflow.jobs['candidate-offline'];
const live = workflow.jobs['live-acceptance'];
const named = (job, name) => {
  const step = job.steps.find(value => value.name === name);
  assert.ok(step, `Missing reviewed step: ${name}`);
  return step;
};
const inputStep = named(offline, 'Validate dispatch inputs before candidate checkout');
const candidateProfile = named(offline, 'Verify the selected paid profile is in the exact candidate');
const eligibility = named(offline, 'Confirm selected profile is eligible for paid Railway execution');
const bootstrap = named(live, 'Verify explicit paid authorization before materializing the target');
const binding = named(live, 'Bind reviewed SHA to independently hashed candidate artifacts');
const extractNode = step => {
  const match = /<<'NODE'\n([\s\S]+)\nNODE\s*$/u.exec(step.run);
  assert.ok(match, 'Expected inline reviewed Node program');
  return match[1];
};
const baseEnvironment = () => ({ PATH: process.env.PATH, LANG: 'C', LC_ALL: 'C', PR_NUMBER: '42',
  EXPECTED_SHA: SHA, ACCEPTANCE_PROFILE: 'gaming-guide', CONTROLLER_REVISION: CONTROLLER_SHA,
  WORKFLOW_RUN_ID: '1234', WORKFLOW_RUN_ATTEMPT: '1', ACCEPTANCE_DOMAIN: '', ACCEPTANCE_TARGET: 'railway',
  PAID_AUTHORIZED: 'false', AUTHORIZED_SPEND_MICRO_USD: '' });
const runInline = (step, env, cwd) => spawnSync(process.execPath, ['--input-type=module'], {
  input: extractNode(step).replaceAll(/from '([.]\/scripts\/[^']+)'/gu,
    (_, specifier) => 'from ' + JSON.stringify(new URL('../' + specifier, import.meta.url).href)),
  encoding: 'utf8', timeout: 5_000, env: { ...baseEnvironment(),
    ...(step === bootstrap ? { AUTHORIZED_SPEND_MICRO_USD: '2000000' } : {}), ...env }, cwd,
});
function targetFixture() {
  return { version: 'arcanos-live-validation-target/v2', repository: 'pbjustin/Arcanos',
    projectId: '7faf44e5-519c-4e73-8d7a-da9f389e6187',
    environmentId: '11111111-1111-4111-8111-111111111111', environmentName: 'live-validation',
    runtimeServiceId: '22222222-2222-4222-8222-222222222222',
    publicOrigin: 'https://private-target-sentinel.up.railway.app',
    limits: { maxSpendMicroUsd: 2_000_000, maxRequests: 32, maxWorkflows: 2, durationMs: 600_000 },
    models: ['ft:private-target-sentinel', 'gpt-6-luna', 'gpt-6.1-sol'].map(id => ({
      id, inputMicroUsdPerToken: 1.25, outputMicroUsdPerToken: 5 })), writes: false };
}
const readEnvironment = file => Object.fromEntries(readFileSync(file, 'utf8').trim().split('\n').map(line => line.split('=')));

test('manual paid admission uses default-branch trust and one Railway HTTPS validation service', () => {
  assert.deepEqual(Object.keys(workflow.on), ['workflow_dispatch']);
  assert.deepEqual(Object.keys(workflow.on.workflow_dispatch.inputs),
    ['pr_number', 'expected_sha', 'domain', 'profile', 'target', 'paid_authorized', 'max_spend_micro_usd']);
  const inputs = workflow.on.workflow_dispatch.inputs;
  assert.equal(inputs.pr_number.required, false);
  assert.equal(inputs.expected_sha.required, false);
  assert.equal(inputs.profile.required, false);
  assert.equal(inputs.domain.required, false);
  assert.deepEqual(inputs.target.options, ['railway', 'local', 'both']);
  assert.equal(inputs.target.default, 'railway');
  assert.equal(inputs.paid_authorized.type, 'boolean');
  assert.equal(inputs.paid_authorized.required, true);
  assert.equal(inputs.paid_authorized.default, false);
  assert.deepEqual(workflow.permissions, {});
  assert.deepEqual(workflow.concurrency, { group: 'persistent-live-validation-facility', 'cancel-in-progress': false });
  for (const job of [offline, live]) {
    assert.match(job.if, /github\.event_name == 'workflow_dispatch'/u);
    assert.match(job.if, /github\.repository == 'pbjustin\/Arcanos'/u);
    assert.match(job.if, /github\.ref == format\('refs\/heads\/\{0\}', github\.event\.repository\.default_branch\)/u);
    assert.equal(job['timeout-minutes'], 30);
  }
  assert.match(live.if, /needs\.candidate-offline\.result == 'success'/u);
  assert.match(live.if, /needs\.candidate-offline\.outputs\.paid_eligible == 'true'/u);
  assert.match(live.if, /inputs\.paid_authorized == true/u);
  assert.match(live.if, /inputs\.target == 'railway'/u);
  assert.equal(live.environment, 'live-pr-acceptance');
  assert.equal(offline['runs-on'], 'ubuntu-24.04');
  assert.equal(live['runs-on'], 'ubuntu-latest');
  assert.doesNotMatch(JSON.stringify(live), /self-hosted|MTLS_|APPROVAL_SIGNING|supervisor/);
  assert.deepEqual(offline.permissions, { contents: 'read' });
  assert.deepEqual(live.permissions, { actions: 'read', checks: 'read', contents: 'read', 'pull-requests': 'read' });
});

test('dispatch validation rejects shell-shaped inputs, invalid paid scope and reruns before checkout', () => {
  assert.equal(runInline(inputStep).status, 0);
  assert.equal(runInline(inputStep, { ACCEPTANCE_PROFILE: 'gaming-gta-iv' }).status, 0);
  assert.equal(runInline(inputStep, { ACCEPTANCE_PROFILE: 'gaming-gta-iv-dual' }).status, 0);
  assert.equal(runInline(inputStep, { ACCEPTANCE_PROFILE: '', ACCEPTANCE_DOMAIN: 'core,tutor', ACCEPTANCE_TARGET: 'both' }).status, 0);
  const paid = { PAID_AUTHORIZED: 'true', ACCEPTANCE_PROFILE: 'core-regression', AUTHORIZED_SPEND_MICRO_USD: '810008' };
  assert.equal(runInline(inputStep, paid).status, 0);
  for (const invalid of [{ EXPECTED_SHA: '' }, { ACCEPTANCE_TARGET: 'local' }, { ACCEPTANCE_TARGET: 'both' },
    { ACCEPTANCE_PROFILE: 'core-regression,gaming-guide' }, { ACCEPTANCE_PROFILE: '' }, { AUTHORIZED_SPEND_MICRO_USD: '1.5' },
    { AUTHORIZED_SPEND_MICRO_USD: '' }]) assert.equal(runInline(inputStep, { ...paid, ...invalid }).status, 1);
  assert.equal(runInline(inputStep, { EXPECTED_SHA: '' }).status, 0);
  assert.equal(runInline(inputStep, { PR_NUMBER: '' }).status, 0);
  assert.equal(runInline(inputStep, { PR_NUMBER: '', EXPECTED_SHA: '' }).status, 1);
  for (const env of [{ PR_NUMBER: '42;false' }, { PR_NUMBER: '0' }, { EXPECTED_SHA: '`id`' },
    { EXPECTED_SHA: 'A'.repeat(40) }, { ACCEPTANCE_PROFILE: '../research' }, { ACCEPTANCE_DOMAIN: 'core;id' }, { ACCEPTANCE_TARGET: 'production' },
    { AUTHORIZED_SPEND_MICRO_USD: '2000000' }, { WORKFLOW_RUN_ATTEMPT: '2' },
    { CONTROLLER_REVISION: '${{ secrets.OPENAI_API_KEY }}' }, { WORKFLOW_RUN_ID: 'not-a-run' }]) {
    const result = runInline(inputStep, env);
    assert.equal(result.status, 1);
    assert.equal(result.stderr.trim(), 'LIVE_VALIDATION_DISPATCH_INVALID');
  }
  assert.ok(offline.steps.indexOf(inputStep) < offline.steps.findIndex(step => step.uses?.startsWith('actions/checkout@')));
  for (const job of Object.values(workflow.jobs)) for (const step of job.steps)
    if (step.run) assert.doesNotMatch(step.run, /\$\{\{\s*(?:inputs|github\.event)/u);
});


test('candidate paid profile must match the reviewed fixture at the exact commit', () => {
  const directory = mkdtempSync(path.join(tmpdir(), 'live-workflow-candidate-profile-'));
  const trusted = path.join(directory, 'controller');
  const candidate = path.join(directory, 'candidate');
  const paths = ['profiles.json', 'gta-iv-profiles.json', 'gta-iv-dual-profiles.json', 'core-regression-profiles.json'];
  const fixtures = path.join('examples', 'live-validation');
  const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  const write = (cwd, name, value) => writeFileSync(path.join(cwd, fixtures, name), value);
  const read = name => readFileSync(new URL('../examples/live-validation/' + name, import.meta.url), 'utf8');
  const commit = cwd => {
    git(cwd, 'add', 'examples');
    git(cwd, '-c', 'user.name=Workflow fixture', '-c', 'user.email=fixture@example.invalid',
      'commit', '--no-gpg-sign', '-m', 'fixture');
    return git(cwd, 'rev-parse', 'HEAD');
  };
  try {
    for (const cwd of [trusted, candidate]) {
      mkdirSync(path.join(cwd, fixtures), { recursive: true });
      git(cwd, 'init', '--template=');
    }
    for (const name of paths) write(trusted, name, read(name));
    const trustedSha = commit(trusted);
    const run = (sha, profile) => runInline(candidateProfile, { EXPECTED_SHA: sha, ACCEPTANCE_PROFILE: profile,
      GITHUB_WORKSPACE: directory, CONTROLLER_REVISION: trustedSha }, trusted);
    write(candidate, 'profiles.json', read('profiles.json'));
    const stock = commit(candidate);
    assert.equal(run(stock, 'gaming-guide').status, 0);
    for (const name of paths.slice(1)) write(candidate, name, read(name));
    const all = commit(candidate);
    for (const id of ['gaming-guide', 'gaming-gta-iv', 'gaming-gta-iv-dual', 'core-regression']) {
      const result = run(all, id);
      assert.equal(result.status, 0, result.stderr);
    }
    write(candidate, 'core-regression-profiles.json', read('profiles.json'));
    const drifted = commit(candidate);
    for (const [sha, id] of [[stock, 'gaming-gta-iv'], [stock, 'core-regression'], [drifted, 'core-regression'],
      [all, 'daemon-windows'], [all, 'core-context-diagnostic'], [all, '../gta-iv-profiles.json']]) {
      const result = run(sha, id);
      assert.equal(result.status, 1, id);
      assert.equal(result.stderr.trim(), 'LIVE_VALIDATION_CANDIDATE_PROFILE_UNAVAILABLE');
    }
    assert.ok(offline.steps.indexOf(named(offline, 'Verify candidate checkout identity')) < offline.steps.indexOf(candidateProfile));
    assert.ok(offline.steps.indexOf(candidateProfile) < offline.steps.indexOf(named(offline, 'Install candidate dependencies without live credentials')));
  } finally { rmSync(directory, { recursive: true, force: true }); }
});

test('authoritative dispatch selection resolves PR-only and SHA-only requests and rejects moved or ambiguous heads', () => {
  const directory = mkdtempSync(path.join(tmpdir(), 'live-workflow-selection-'));
  const selection = named(offline, 'Resolve unambiguous current PR head');
  const pr = { number: 42, state: 'open', draft: true, head: { sha: SHA, repo: { full_name: 'pbjustin/Arcanos' } },
    base: { ref: 'main', sha: CONTROLLER_SHA, repo: { full_name: 'pbjustin/Arcanos' } } };
  try {
    for (const [index, input] of [{ PR_NUMBER: '42', EXPECTED_SHA: '' }, { PR_NUMBER: '', EXPECTED_SHA: SHA },
      { PR_NUMBER: '42', EXPECTED_SHA: 'd'.repeat(40) }, { PR_NUMBER: '', EXPECTED_SHA: SHA, ambiguous: true }].entries()) {
      const result = spawnSync(process.execPath, ['--input-type=module'], { encoding: 'utf8', timeout: 5000,
        input: `globalThis.fetch = async url => ({ok:true, json:async() => String(url).includes('/commits/') ? ${JSON.stringify(input.ambiguous ? [pr, pr] : [pr])} : ${JSON.stringify(pr)}});\n` + extractNode(selection),
        env: { ...baseEnvironment(), ...input, GITHUB_TOKEN: 'test-only-fixture', GITHUB_ENV: path.join(directory, 'env-' + index), GITHUB_OUTPUT: path.join(directory, 'out-' + index) } });
      assert.equal(result.status, index < 2 ? 0 : 1, result.stderr);
      if (index < 2) assert.deepEqual(readEnvironment(path.join(directory, 'out-' + index)),
        { commit_sha: SHA, pr_number: '42', base_sha: CONTROLLER_SHA });
      else assert.equal(result.stderr.trim(), 'LIVE_VALIDATION_PR_HEAD_GATE_FAILED');
    }
  } finally { rmSync(directory, { recursive: true, force: true }); }
});
test('candidate code stays isolated from control-plane, signing and provider credentials', () => {
  assert.doesNotMatch(JSON.stringify({ env: workflow.env, offline }), /secrets\.|vars\.|github\.token|GITHUB_TOKEN|RAILWAY.*TOKEN|OPENAI.*KEY|LIVE_VALIDATION_TARGET_JSON|LIVE_VALIDATION_(?:MAX_|DURATION_MS)|APPROVAL_SIGNING|MTLS_/u);
  const checkout = named(offline, 'Check out exact candidate for credential-free validation');
  assert.deepEqual(named(offline, 'Check out trusted profile policy').with, {
    ref: '${{ github.workflow_sha }}', path: 'controller', 'persist-credentials': false,
  });
  assert.deepEqual(checkout.with, { repository: 'pbjustin/Arcanos', ref: '${{ steps.selection.outputs.commit_sha }}',
    path: 'candidate', 'fetch-depth': 0, 'persist-credentials': false });
  for (const command of ['npm ci', 'npm run type-check', 'npm run lint', 'npm run build',
    'npm run validate:railway', 'node --test scripts/live-pr-preview-verifier.test.mjs', 'npm run test:live-validation:offline'])
    assert.ok(offline.steps.some(step => step['working-directory'] === 'controller'
      && step.run?.includes(`-- ${command}`) && step.run.includes('node scripts/live-validation-hosted-sandbox.mjs')),
    `Missing isolated check ${command}`);
  const install = named(offline, 'Install candidate dependencies without live credentials');
  assert.match(install.run, /\/controller" --registry-install .* -- npm ci/u);
  assert.match(install.run, /\/candidate" --npm-cache-dir .* -- npm ci/u);
  assert.doesNotMatch(install.run, /\/candidate" .*--registry-install/u);
  const trustedCheckouts = live.steps.filter(step => step.uses?.startsWith('actions/checkout@'));
  assert.equal(trustedCheckouts.length, 1);
  assert.deepEqual(trustedCheckouts[0].with, { ref: '${{ github.workflow_sha }}', 'persist-credentials': false });
  for (const step of live.steps) if (step.run)
    assert.doesNotMatch(step.run, /npm (?:ci|install)|tar -x|(?:import|require).*candidate|start-live-pr-preview/u);
  assert.doesNotMatch(JSON.stringify(live), /secrets\.(?:OPENAI_API_KEY|ARCANOS_LIVE_PREVIEW_OPENAI_API_KEY|RAILWAY_PRODUCTION)/u);
  assert.equal(candidateProfile.if, 'inputs.paid_authorized');
  assert.equal(offline.outputs.paid_eligible, '${{ steps.eligibility.outputs.paid_eligible }}');
  assert.equal(offline.outputs.verified_base_sha, '${{ steps.eligibility.outputs.verified_base_sha }}');
  assert.deepEqual(eligibility.env, { BASE_SHA: '${{ steps.selection.outputs.base_sha }}' });
  for (const name of ['Record candidate source and build hashes', 'Retain exact candidate evidence'])
    assert.equal(named(offline, name).if, "steps.eligibility.outputs.paid_eligible == 'true'");
});

test('protected execution eligibility comes from the exact provider-free report and excludes documentation', () => {
  const directory = mkdtempSync(path.join(tmpdir(), 'arcanos-workflow-eligibility-'));
  try {
    mkdirSync(path.join(directory, 'universal-live-validation'));
    const report = path.join(directory, 'universal-live-validation', 'universal-live-validation.json');
    const verdict = { version: 'arcanos-universal-live-validation/v1', prNumber: 42, commitSha: SHA, baseSha: CONTROLLER_SHA,
      currentHead: 'CURRENT', target: 'railway', documentationOnly: false, executions: [
        { target: 'railway', profile: 'gaming-guide', status: 'NOT_RUN', code: 'LIVE_VALIDATION_PAID_NOT_AUTHORIZED' },
      ] };
    for (const [index, expected, overrides] of [
      [0, 'true', {}],
      [1, 'false', { documentationOnly: true }],
      [2, 'false', { executions: [] }],
      [3, null, { commitSha: CONTROLLER_SHA }],
      [4, null, { baseSha: 'c'.repeat(40) }],
      [5, null, { baseSha: undefined }],
    ]) {
      writeFileSync(report, JSON.stringify({ ...verdict, ...overrides }));
      const output = path.join(directory, 'outputs-' + index);
      const result = runInline(eligibility, { RUNNER_TEMP: directory, GITHUB_OUTPUT: output, BASE_SHA: CONTROLLER_SHA });
      if (expected === null) {
        assert.equal(result.status, 1);
        assert.match(result.stderr, /LIVE_VALIDATION_OFFLINE_REPORT_MISMATCH/u);
        assert.equal(existsSync(output), false);
      } else {
        assert.equal(result.status, 0, result.stderr);
        assert.deepEqual(readEnvironment(output), { paid_eligible: expected, verified_base_sha: CONTROLLER_SHA });
      }
    }
  } finally { rmSync(directory, { recursive: true, force: true }); }
});

test('hosted build binds its build identity to the same candidate SHA as Railway', () => {
  const build = named(offline, 'Validate candidate build and static contracts');
  assert.match(build.run, /^RAILWAY_GIT_COMMIT_SHA="\$\{EXPECTED_SHA\}" "\$\{sandbox\[@\]\}" -- npm run build$/mu);
});

test('actions and scanner stay pinned; candidate scans block while historical triage stays independent', () => {
  for (const job of Object.values(workflow.jobs)) for (const step of job.steps)
    if (step.uses) assert.ok(actions.has(step.uses), `Unreviewed action ${step.uses}`);
  const scanner = named(offline, 'Install verified secret scanner');
  assert.deepEqual(scanner.env, { GITLEAKS_VERSION: '8.24.3',
    GITLEAKS_ARCHIVE_SHA256: '9991e0b2903da4c8f6122b5c3186448b927a5da4deef1fe45271c3793f4ee29c' });
  assert.ok(scanner.run.indexOf('sha256sum --check --strict') < scanner.run.indexOf('tar -xzf'));
  assert.match(scanner.run, /--proto '=https' --tlsv1\.2/u);
  const scan = named(offline, 'Triage historical findings without blocking unrelated simplification');
  assert.equal(scan['continue-on-error'], true);
  const candidateScan = named(offline, 'Scan candidate changes before installation');
  assert.match(candidateScan.run, /--log-opts="\$\{BASE_SHA\}\.\.\$\{EXPECTED_SHA\}" --redact/);
  assert.equal(candidateScan['continue-on-error'], undefined);
  assert.match(scan.run, /--log-opts='--all' --redact --no-banner/u);
  assert.ok(offline.steps.indexOf(candidateScan) < offline.steps.indexOf(named(offline, 'Install candidate dependencies without live credentials')));
  const builtScan = named(offline, 'Scan built output before artifact retention');
  assert.equal(builtScan['working-directory'], 'controller');
  assert.match(builtScan.run, /live-validation-hosted-artifacts\.mjs .* dist\s+.*gitleaks" dir "\$\{candidate\}\/dist" --redact/u);
});

test('required CI scans every exact PR commit beyond the first API page and blocks invalid refs or findings', () => {
  const ci = yaml.load(readFileSync(new URL('../.github/workflows/ci-cd.yml', import.meta.url), 'utf8'));
  const security = ci.jobs['security-audit'];
  const action = named(security, '🔍 Run gitleaks secret scan');
  const scan = named(security, 'Scan complete exact PR commit range');
  assert.equal(action.uses, 'gitleaks/gitleaks-action@v3');
  assert.deepEqual(action.env, { GITHUB_TOKEN: '${{ secrets.GITHUB_TOKEN }}' });
  assert.equal(scan.if, "github.event_name == 'pull_request'");
  assert.equal(scan.shell, 'bash');
  assert.equal(scan['continue-on-error'], undefined);
  assert.deepEqual(scan.env, { PR_BASE_SHA: '${{ github.event.pull_request.base.sha }}',
    PR_HEAD_SHA: '${{ github.event.pull_request.head.sha }}' });
  assert.ok(security.steps.indexOf(action) < security.steps.indexOf(scan));
  assert.equal(security.steps.find(step => step.uses?.startsWith('actions/checkout@')).with['fetch-depth'], 0);

  const directory = mkdtempSync(path.join(tmpdir(), 'full-pr-secret-range-'));
  const binaryDirectory = path.join(directory, 'bin');
  const argsFile = path.join(directory, 'scan-args.json');
  const git = args => execFileSync('git', args, { cwd: directory, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  const commit = () => git(['-c', 'user.name=Workflow fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '-m', 'fixture']);
  try {
    git(['init']);
    writeFileSync(path.join(directory, 'source.txt'), 'base fixture\n'); git(['add', 'source.txt']); commit();
    const base = git(['rev-parse', 'HEAD']);
    for (let index = 1; index <= 34; index++) {
      writeFileSync(path.join(directory, 'source.txt'), `PR fixture ${index}\n`); git(['add', 'source.txt']); commit();
    }
    const head = git(['rev-parse', 'HEAD']);
    mkdirSync(binaryDirectory);
    writeFileSync(path.join(binaryDirectory, 'gitleaks'), '#!/usr/bin/env node\n'
      + "require('node:fs').writeFileSync(process.env.SCAN_ARGS_FILE, JSON.stringify(process.argv.slice(2)));\n"
      + 'process.exit(Number(process.env.SCAN_EXIT_CODE || 0));\n', { mode: 0o700 });
    const run = env => spawnSync('bash', ['-c', scan.run], { cwd: directory, encoding: 'utf8', timeout: 5_000,
      env: { PATH: binaryDirectory + path.delimiter + process.env.PATH, PR_BASE_SHA: base, PR_HEAD_SHA: head,
        SCAN_ARGS_FILE: argsFile, ...env } });
    const successful = run({});
    assert.equal(successful.status, 0, successful.stderr);
    const args = JSON.parse(readFileSync(argsFile, 'utf8'));
    assert.deepEqual(args, ['git', '.', `--log-opts=${base}..${head}`, '--redact', '--no-banner']);
    const scanned = git(['rev-list', args[2].slice('--log-opts='.length)]).split('\n');
    assert.equal(scanned.length, 34); assert.ok(scanned.includes(head)); assert.ok(!scanned.includes(base));
    rmSync(argsFile);
    for (const env of [{ PR_HEAD_SHA: 'A'.repeat(40) }, { PR_BASE_SHA: 'not-a-sha' },
      { PR_HEAD_SHA: '0'.repeat(40) }, { PR_HEAD_SHA: '$(false)' }]) {
      assert.notEqual(run(env).status, 0); assert.equal(existsSync(argsFile), false);
    }
    assert.equal(run({ SCAN_EXIT_CODE: '2' }).status, 2);
  } finally { rmSync(directory, { recursive: true, force: true }); }
});

test('protected bootstrap validates target configuration and exposes only bounded numeric limits', () => {
  const directory = mkdtempSync(path.join(tmpdir(), 'live-workflow-bootstrap-'));
  const env = { RUNNER_TEMP: directory, GITHUB_ENV: path.join(directory, 'environment'),
    GITHUB_OUTPUT: path.join(directory, 'outputs'), LIVE_VALIDATION_TARGET_JSON: JSON.stringify(targetFixture()) };
  try {
    const missing = runInline(bootstrap, { ...env, LIVE_VALIDATION_TARGET_JSON: '' });
    assert.equal(missing.status, 1);
    assert.equal(missing.stderr.trim(), 'LIVE_VALIDATION_PROTECTED_BOOTSTRAP_MISSING');
    assert.deepEqual(readdirSync(directory), []);
    const valid = runInline(bootstrap, env);
    assert.equal(valid.status, 0, valid.stderr);
    assert.equal(valid.stdout, '');
    assert.equal(valid.stderr, '');
    const outputs = readEnvironment(env.GITHUB_OUTPUT);
    assert.equal(statSync(outputs.operator_dir).mode & 0o777, 0o700);
    for (const name of ['target.json'])
      assert.equal(statSync(path.join(outputs.operator_dir, name)).mode & 0o777, 0o600);
    assert.deepEqual(readEnvironment(env.GITHUB_ENV), { LIVE_VALIDATION_MAX_SPEND_MICRO_USD: '2000000',
      LIVE_VALIDATION_MAX_PROVIDER_REQUESTS: '32', LIVE_VALIDATION_MAX_WORKFLOWS: '2',
      LIVE_VALIDATION_DURATION_MS: '600000' });
    assert.deepEqual(JSON.parse(readFileSync(outputs.target_file, 'utf8')), targetFixture());
    assert.deepEqual(bootstrap.env, { LIVE_VALIDATION_TARGET_JSON: '${{ vars.LIVE_VALIDATION_TARGET_JSON }}' });
    assert.doesNotMatch(readFileSync(env.GITHUB_OUTPUT, 'utf8'), /private-target-sentinel/);
    assert.doesNotMatch(readFileSync(env.GITHUB_ENV, 'utf8'), /private-target-sentinel/);
  } finally { rmSync(directory, { recursive: true, force: true }); }
});

test('protected bootstrap binds Core pricing and ceilings to the same isolated service before any credentials are available', () => {
  const directory = mkdtempSync(path.join(tmpdir(), 'live-workflow-core-'));
  const selected = UNIVERSAL_PROFILES['core-regression'];
  const baseline = targetFixture();
  const env = { RUNNER_TEMP: directory, GITHUB_ENV: path.join(directory, 'environment'),
    GITHUB_OUTPUT: path.join(directory, 'outputs'), ACCEPTANCE_PROFILE: 'core-regression',
    LIVE_VALIDATION_TARGET_JSON: JSON.stringify(baseline) };
  try {
    const underBudget = runInline(bootstrap, { ...env,
      AUTHORIZED_SPEND_MICRO_USD: String(selected.limits.maxSpendMicroUsd - 1) });
    assert.equal(underBudget.status, 1);
    assert.equal(underBudget.stderr.trim(), 'LIVE_VALIDATION_PROTECTED_BOOTSTRAP_MISSING');
    for (const profile of ['daemon-windows', 'core-context-diagnostic', 'tutor-regression']) {
      assert.equal(runInline(bootstrap, { ...env, ACCEPTANCE_PROFILE: profile }).status, 1);
    }
    assert.deepEqual(readdirSync(directory), []);
    const authorized = runInline(bootstrap, { ...env,
      AUTHORIZED_SPEND_MICRO_USD: String(selected.limits.maxSpendMicroUsd) });
    assert.equal(authorized.status, 0, authorized.stderr);
    const { target_file: file } = readEnvironment(env.GITHUB_OUTPUT);
    assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), {
      ...baseline, profile: 'core-regression', limits: selected.limits, models: selected.models,
    });
  } finally { rmSync(directory, { recursive: true, force: true }); }
});

test('malformed protected targets cannot create operator files or inject workflow environment outputs', () => {
  const invalid = [{ value: 'private-target-sentinel' }, null, [], ...[
    target => { target.limits.maxRequests = '31\nRAILWAY_LIVE_VALIDATION_TOKEN=private-target-sentinel'; },
    target => { target.limits.maxRequests = 33; },
    target => { target.limits.maxSpendMicroUsd = 2_000_001; },
    target => { target.limits.maxWorkflows = 3; },
    target => { target.limits.durationMs = 600_001; },
    target => { target.limits.maxRequests = 0; },
    target => { target.limits.maxRequests = 1.5; },
    target => { target.limits.maxRequests = true; },
    target => { delete target.limits.durationMs; },
    target => { target.environmentName = 'production'; },
    target => { target.environmentId = 'fb583147-6c39-4343-9267-500f357d25ab'; },
    target => { target.extra = 'private-target-sentinel'; },
    target => { target.publicOrigin = 'https://private-target-sentinel.up.railway.app/path'; },
  ].map(mutate => { const target = targetFixture(); mutate(target); return target; })];
  for (const target of invalid) {
    const directory = mkdtempSync(path.join(tmpdir(), 'live-workflow-bootstrap-invalid-'));
    try {
      const result = runInline(bootstrap, { RUNNER_TEMP: directory, GITHUB_ENV: path.join(directory, 'environment'),
        GITHUB_OUTPUT: path.join(directory, 'outputs'), LIVE_VALIDATION_TARGET_JSON: JSON.stringify(target) });
      assert.equal(result.status, 1);
      assert.equal(result.stdout, '');
      assert.equal(result.stderr.trim(), 'LIVE_VALIDATION_PROTECTED_BOOTSTRAP_MISSING');
      assert.deepEqual(readdirSync(directory), []);
    } finally { rmSync(directory, { recursive: true, force: true }); }
  }
});

test('validated tightened target limits reach protected artifact preflight and scoped cleanup', () => {
  const target = targetFixture();
  target.limits = { maxSpendMicroUsd: 1_000_000, maxRequests: 31, maxWorkflows: 1, durationMs: 300_000 };
  const directory = mkdtempSync(path.join(tmpdir(), 'live-workflow-tightened-limits-'));
  const envFile = path.join(directory, 'environment'); const outputsFile = path.join(directory, 'outputs');
  const argsFile = path.join(directory, 'args.json'); const bin = path.join(directory, 'bin');
  try {
    const result = runInline(bootstrap, { RUNNER_TEMP: directory, GITHUB_ENV: envFile, GITHUB_OUTPUT: outputsFile,
      LIVE_VALIDATION_TARGET_JSON: JSON.stringify(target) });
    assert.equal(result.status, 0, result.stderr);
    const limits = readEnvironment(envFile); const outputs = readEnvironment(outputsFile);
    assert.deepEqual(limits, { LIVE_VALIDATION_MAX_SPEND_MICRO_USD: '1000000',
      LIVE_VALIDATION_MAX_PROVIDER_REQUESTS: '31', LIVE_VALIDATION_MAX_WORKFLOWS: '1',
      LIVE_VALIDATION_DURATION_MS: '300000' });
    mkdirSync(bin);
    // Capture the actual shell arguments without invoking a controller or provider.
    writeFileSync(path.join(bin, 'node'), '#!' + process.execPath + '\n'
      + "require('node:fs').writeFileSync(process.env.ARGS_FILE, JSON.stringify(process.argv.slice(2)));\n", { mode: 0o700 });
    mkdirSync(path.join(directory, 'live-validation-evidence', 'railway-gaming-guide'), { recursive: true });
    for (const name of ['Validate protected controller inputs offline',
      'Close the paid run and verify cleanup while retaining facility']) {
      const step = named(live, name);
      rmSync(argsFile, { force: true });
      const commandLog = path.join(directory, 'offline-guard.jsonl');
      rmSync(commandLog, { force: true });
      const run = spawnSync('bash', ['-c', step.run], { encoding: 'utf8', timeout: 5_000,
        env: { ...baseEnvironment(), ...limits, PATH: bin + path.delimiter + process.env.PATH,
          NODE_OPTIONS: `--import=${new URL('./test-fixtures/offline-process-guard.mjs', import.meta.url).href}`,
          OFFLINE_PROCESS_FIXTURE: 'deny', MOCK_COMMAND_LOG: commandLog,
          RUNNER_TEMP: directory, TARGET_FILE: outputs.target_file, ARTIFACT_FILE: path.join(directory, 'artifact.json'), ARGS_FILE: argsFile } });
      assert.equal(run.status, 0, run.stderr);
      assert.deepEqual(readFileSync(commandLog, 'utf8').trim().split('\n').map(JSON.parse),
        [{ guard: 'installed', mode: 'deny' }]);
      const args = JSON.parse(readFileSync(argsFile, 'utf8'));
      assert.equal(args[0], 'scripts/live-validation-controller.mjs');
      const parsed = parseLiveValidationControllerArguments(args.slice(1));
      assert.deepEqual(parsed.limits, target.limits, name);
      assert.equal(parsed.command, name.startsWith('Close') ? 'cleanup' : 'run');
      assert.equal(parsed.execute, false);
    }
  } finally { rmSync(directory, { recursive: true, force: true }); }
});

test('hosted plan and execution route through the unified interface and reject a changed base or spend envelope', () => {
  const directory = mkdtempSync(path.join(tmpdir(), 'live-workflow-universal-plan-'));
  const bin = path.join(directory, 'bin');
  const planner = named(live, 'Prepare protected universal validation plan');
  const execute = named(live, 'Execute bounded live acceptance through trusted controller');
  const argsFile = path.join(directory, 'args.json');
  const output = path.join(directory, 'output');
  const planSha256 = '9'.repeat(64);
  const envelope = { maxSpendMicroUsd: 1_000_000, maxRequests: 31, maxWorkflows: 2, durationMs: 300_000 };
  const planResult = { code: 'LIVE_VALIDATION_PLAN_READY', commitSha: SHA, baseSha: CONTROLLER_SHA, planSha256, envelope };
  const guard = path.join(directory, 'offline-guard.jsonl');
  const fakeCommand = path.join(directory, 'capture-command.mjs');
  const env = { ...baseEnvironment(), PATH: bin + path.delimiter + process.env.PATH, RUNNER_TEMP: directory,
    NODE_OPTIONS: `--import=${new URL('./test-fixtures/offline-process-guard.mjs', import.meta.url).href}`,
    OFFLINE_PROCESS_FIXTURE: 'deny', MOCK_COMMAND_LOG: guard,
    LIVE_VALIDATION_MAX_SPEND_MICRO_USD: String(envelope.maxSpendMicroUsd),
    LIVE_VALIDATION_MAX_PROVIDER_REQUESTS: String(envelope.maxRequests),
    LIVE_VALIDATION_MAX_WORKFLOWS: String(envelope.maxWorkflows), LIVE_VALIDATION_DURATION_MS: String(envelope.durationMs),
    AUTHORIZED_SPEND_MICRO_USD: String(envelope.maxSpendMicroUsd), PAID_AUTHORIZED: 'true', VERIFIED_BASE_SHA: CONTROLLER_SHA,
    WORKFLOW_TEST_REAL_NODE: process.execPath, WORKFLOW_TEST_FAKE_COMMAND: fakeCommand, TARGET_FILE: path.join(directory, 'target.json'),
    ARTIFACT_FILE: path.join(directory, 'artifact.json'), ARGS_FILE: argsFile, GITHUB_OUTPUT: output };
  const run = (step, changes = {}) => spawnSync('bash', ['-c', step.run], { encoding: 'utf8', timeout: 5_000,
    env: { ...env, ...changes } });
  try {
    mkdirSync(bin);
    // Use reviewed shell invocations and execute the plan-output check, with no network or real dispatch.
    writeFileSync(path.join(bin, 'node'), '#!/bin/sh\n'
      + 'if [ "$1" = "--input-type=module" ]; then exec "$WORKFLOW_TEST_REAL_NODE" "$@"; fi\n'
      + 'exec "$WORKFLOW_TEST_REAL_NODE" "$WORKFLOW_TEST_FAKE_COMMAND" "$@"\n', { mode: 0o700 });
    writeFileSync(fakeCommand, "import { writeFileSync } from 'node:fs';\n"
      + "const options = process.argv.slice(2);\n"
      + "writeFileSync(process.env.ARGS_FILE, JSON.stringify(options));\n"
      + "if (options.includes('--plan-only')) process.stdout.write(process.env.PLAN_RESPONSE);\n");
    const planned = run(planner, { PLAN_RESPONSE: JSON.stringify(planResult) });
    assert.equal(planned.status, 0, planned.stderr);
    assert.deepEqual(readEnvironment(output), { plan_sha: planSha256 });
    const parseCaptured = () => {
      const args = JSON.parse(readFileSync(argsFile, 'utf8'));
      assert.equal(args[0], 'scripts/validate-live.mjs');
      return parseUniversalLiveArguments(args.slice(1));
    };
    const parsedPlan = parseCaptured();
    assert.equal(parsedPlan.planOnly, true);
    assert.equal(parsedPlan.authorization, undefined);
    assert.equal(parsedPlan.hostedArtifact, env.ARTIFACT_FILE);
    assert.equal(parsedPlan.targetFile, env.TARGET_FILE);
    assert.deepEqual(parsedPlan.profiles, ['gaming-guide']);
    assert.equal(parsedPlan.candidateDirectory, undefined);
    const execution = run(execute, { AUTHORIZED_PLAN: planSha256 });
    assert.equal(execution.status, 0, execution.stderr);
    const paid = parseCaptured();
    assert.equal(paid.authorization, planSha256);
    assert.equal(paid.maxSpendMicroUsd, envelope.maxSpendMicroUsd);
    assert.equal(paid.maxRequests, envelope.maxRequests);
    assert.equal(paid.hostedArtifact, env.ARTIFACT_FILE);
    assert.equal(paid.targetFile, env.TARGET_FILE);
    assert.equal(paid.target, 'railway');
    assert.equal(paid.commitSha, SHA);

    for (const response of [{ ...planResult, commitSha: 'f'.repeat(40) },
      { ...planResult, baseSha: 'c'.repeat(40) }, { ...planResult, baseSha: undefined },
      { ...planResult, planSha256: 'untrusted\\nmarker' },
      { ...planResult, envelope: { ...envelope, maxRequests: envelope.maxRequests + 1 } }]) {
      rmSync(output);
      const blocked = run(planner, { PLAN_RESPONSE: JSON.stringify(response) });
      assert.equal(blocked.status, 1);
      assert.match(blocked.stderr, /LIVE_VALIDATION_HOSTED_PLAN_MISMATCH/u);
      assert.equal(existsSync(output), false);
      writeFileSync(output, '');
    }
    rmSync(output);
    const unauthorized = run(planner, { PLAN_RESPONSE: JSON.stringify(planResult), PAID_AUTHORIZED: 'false' });
    assert.equal(unauthorized.status, 1);
    assert.equal(existsSync(output), false);
  } finally { rmSync(directory, { recursive: true, force: true }); }
});

function candidateFixture() {
  const root = mkdtempSync(path.join(tmpdir(), 'live-workflow-artifact-'));
  const directory = path.join(root, 'live-validation-candidate');
  // This subprocess creates only fixture data, never executes artifact content.
  const result = spawnSync(process.execPath, ['--input-type=module'], { encoding: 'utf8',
    input: "import {mkdirSync} from 'node:fs'; mkdirSync(process.env.FIXTURE_DIRECTORY, {mode:0o700});",
    env: { FIXTURE_DIRECTORY: directory } });
  assert.equal(result.status, 0);
  const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
  const files = { 'source.tar': Buffer.from('opaque source data'), 'build.tar': Buffer.from('opaque build data') };
  for (const [name, bytes] of Object.entries(files)) writeFileSync(path.join(directory, name), bytes);
  const manifest = { version: 1, repository: 'pbjustin/Arcanos', sourceCommit: SHA, prNumber: 42,
    profile: 'gaming-guide', workflowRunId: '1234', workflowRunAttempt: 1, controllerRevision: CONTROLLER_SHA, treeSha: 'd'.repeat(40), compiledSha256: 'e'.repeat(64),
    files: Object.fromEntries(Object.entries(files).map(([name, bytes]) => [name, sha256(bytes)])) };
  const manifestPath = path.join(directory, 'candidate-attestation.json');
  writeFileSync(manifestPath, JSON.stringify(manifest));
  return { root, directory, manifest, manifestPath, env: { RUNNER_TEMP: root, OPERATOR_DIR: root,
    GITHUB_OUTPUT: path.join(root, 'outputs'), ARTIFACT_ID: '7654', ARTIFACT_DIGEST: 'c'.repeat(64) } };
}

test('trusted artifact binding recomputes opaque bytes and pins source, controller, run and transport digest', () => {
  const fixture = candidateFixture();
  try {
    const result = runInline(binding, fixture.env);
    assert.equal(result.status, 0, result.stderr);
    const recordPath = path.join(fixture.root, 'artifact-attestation.json');
    const record = JSON.parse(readFileSync(recordPath, 'utf8'));
    assert.equal(record.sourceCommit, SHA);
    assert.equal(record.controllerRevision, CONTROLLER_SHA);
    assert.equal(record.workflowRunId, '1234');
    assert.equal(record.artifactId, '7654');
    assert.equal(record.artifactDigest, 'sha256:' + 'c'.repeat(64));
    assert.deepEqual(record.files, fixture.manifest.files);
    assert.equal(record.attestationSha256, createHash('sha256').update(readFileSync(fixture.manifestPath)).digest('hex'));
    assert.equal(statSync(recordPath).mode & 0o777, 0o600);
  } finally { rmSync(fixture.root, { recursive: true, force: true }); }
});

test('hosted source archive records the exact commit and omits only release ZIPs', () => {
  const directory = mkdtempSync(path.join(tmpdir(), 'live-workflow-source-'));
  const git = args => execFileSync('git', args, { cwd: directory, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  const step = named(offline, 'Record candidate source and build hashes');
  assert.equal(step['working-directory'], 'controller');
  const command = step.run.split('\n').find(line => line.includes(' archive --format=tar '));
  assert.ok(command, 'Expected hosted source archive command');
  try {
    git(['init', '--template=']);
    mkdirSync(path.join(directory, 'release'));
    writeFileSync(path.join(directory, 'release', 'installer.zip'), 'release binary');
    writeFileSync(path.join(directory, 'release', 'README.md'), 'release notes');
    writeFileSync(path.join(directory, 'source.ts'), 'const original = true;');
    git(['add', '.']);
    git(['-c', 'user.name=Workflow fixture', '-c', 'user.email=fixture@example.invalid',
      'commit', '--no-gpg-sign', '-m', 'exact source archive fixture']);
    const commit = git(['rev-parse', 'HEAD']);
    writeFileSync(path.join(directory, 'source.ts'), 'uncommitted change');
    const result = spawnSync('bash', ['-c', command], { cwd: directory, encoding: 'utf8',
      env: { ...baseEnvironment(), EXPECTED_SHA: commit, candidate: '.', candidate_artifact: '.' } });
    assert.equal(result.status, 0, result.stderr);
    const archive = path.join(directory, 'source.tar');
    assert.equal(execFileSync('git', ['get-tar-commit-id'], { input: readFileSync(archive), encoding: 'utf8' }).trim(), commit);
    const archived = execFileSync('tar', ['-tf', archive], { encoding: 'utf8' }).trim().split(/\r?\n/);
    assert.deepEqual(archived, ['release/', 'release/README.md', 'source.ts']);
    assert.equal(execFileSync('tar', ['-xOf', archive, 'source.ts'], { encoding: 'utf8' }), 'const original = true;');
  } finally { rmSync(directory, { recursive: true, force: true }); }
});

test('trusted artifact intake accepts regular build files and rejects redirected directories', () => {
  const directory = mkdtempSync(path.join(tmpdir(), 'live-workflow-build-'));
  try {
    const candidate = path.join(directory, 'candidate');
    const unrelated = path.join(directory, 'unrelated');
    mkdirSync(path.join(candidate, 'dist'), { recursive: true });
    mkdirSync(path.join(unrelated, 'protocol', 'dist'), { recursive: true });
    writeFileSync(path.join(candidate, 'dist', 'app.js'), 'fixture');
    assert.doesNotThrow(() => verifyHostedBuildOutputs(candidate, ['dist']));
    symlinkSync(unrelated, path.join(candidate, 'packages'), 'junction');
    assert.throws(() => verifyHostedBuildOutputs(candidate, ['packages/protocol/dist']), /LIVE_VALIDATION_BUILD_OUTPUT_INVALID/u);
    if (process.platform !== 'win32') {
      symlinkSync(path.join(unrelated, 'protocol'), path.join(candidate, 'dist', 'redirected'));
      assert.throws(() => verifyHostedBuildOutputs(candidate, ['dist']), /LIVE_VALIDATION_BUILD_OUTPUT_INVALID/u);
    }
  } finally { rmSync(directory, { recursive: true, force: true }); }
});

test('hosted artifact producer rejects a build archive whose packaging exceeds the wire limit', () => {
  const root = mkdtempSync(path.join(tmpdir(), 'live-workflow-packed-build-'));
  try {
    const candidate = path.join(root, 'candidate');
    const artifactDirectory = path.join(root, 'live-validation-candidate');
    const output = path.join(candidate, 'dist', 'app.js');
    mkdirSync(path.dirname(output), { recursive: true });
    mkdirSync(artifactDirectory);
    writeFileSync(output, '');
    const wireLimit = 128 * 1024 * 1024;
    truncateSync(output, wireLimit);
    assert.doesNotThrow(() => verifyHostedBuildOutputs(candidate, ['dist']));

    writeFileSync(path.join(artifactDirectory, 'source.tar'), 'opaque source fixture');
    const archive = path.join(artifactDirectory, 'build.tar');
    execFileSync('tar', ['-C', candidate, '-cf', archive, 'dist']);
    assert.ok(statSync(archive).size > wireLimit);

    const step = named(offline, 'Record candidate source and build hashes');
    const result = runInline(step, { GITHUB_WORKSPACE: root, RUNNER_TEMP: root });
    assert.equal(result.status, 1);
    assert.match(result.stderr, /LIVE_VALIDATION_CANDIDATE_ARTIFACT_INVALID/u);
    assert.equal(existsSync(path.join(artifactDirectory, 'candidate-attestation.json')), false);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('trusted artifact binding rejects archives and manifests above their individual limits', () => {
  for (const [name, size] of [
    ['source.tar', 128 * 1024 * 1024 + 1],
    ['build.tar', 128 * 1024 * 1024 + 1],
    ['candidate-attestation.json', 16 * 1024 + 1],
  ]) {
    const fixture = candidateFixture();
    try {
      truncateSync(path.join(fixture.directory, name), size);
      const result = runInline(binding, fixture.env);
      assert.equal(result.status, 1, name);
      assert.equal(result.stderr.trim(), 'LIVE_VALIDATION_CANDIDATE_ARTIFACT_INVALID', name);
      assert.equal(existsSync(path.join(fixture.root, 'artifact-attestation.json')), false, name);
    } finally { rmSync(fixture.root, { recursive: true, force: true }); }
  }
});

test('trusted artifact binding admits only the exact selected named profile', () => {
  for (const [manifestProfile, requestedProfile, expectedStatus] of [
    ['gaming-gta-iv', 'gaming-gta-iv', 0],
    ['gaming-gta-iv-dual', 'gaming-gta-iv-dual', 0],
    ['core-regression', 'core-regression', 0],
    ['core-context-diagnostic', 'core-context-diagnostic', 1],
    ['daemon-windows', 'daemon-windows', 1],
    ['gaming-guide', 'gaming-gta-iv', 1],
    ['gaming-gta-iv', 'gaming-guide', 1],
    ['gaming-gta-iv', 'gaming-gta-iv-dual', 1],
    ['gaming-gta-iv-dual', 'gaming-gta-iv', 1],
    ['research', 'research', 1],
  ]) {
    const fixture = candidateFixture();
    try {
      fixture.manifest.profile = manifestProfile;
      writeFileSync(fixture.manifestPath, JSON.stringify(fixture.manifest));
      const result = runInline(binding, { ...fixture.env, ACCEPTANCE_PROFILE: requestedProfile });
      assert.equal(result.status, expectedStatus, result.stderr);
      const record = path.join(fixture.root, 'artifact-attestation.json');
      if (expectedStatus === 0) assert.equal(JSON.parse(readFileSync(record, 'utf8')).profile, requestedProfile);
      else {
        assert.equal(result.stderr.trim(), 'LIVE_VALIDATION_CANDIDATE_ARTIFACT_INVALID');
        assert.equal(existsSync(record), false);
      }
    } finally { rmSync(fixture.root, { recursive: true, force: true }); }
  }
});

test('artifact drift, unexpected files, symlinks, reruns and malformed transport hashes fail before admission', () => {
  for (const mutate of [
    f => { f.manifest.sourceCommit = 'd'.repeat(40); },
    f => { f.manifest.controllerRevision = 'd'.repeat(40); },
    f => { f.manifest.workflowRunId = '9999'; },
    f => { f.manifest.extra = 'private-sentinel'; },
    f => { writeFileSync(path.join(f.directory, 'source.tar'), 'changed source bytes'); },
    f => { writeFileSync(path.join(f.directory, 'untrusted.mjs'), "throw new Error('must not execute')"); },
    f => { rmSync(path.join(f.directory, 'build.tar')); symlinkSync(f.manifestPath, path.join(f.directory, 'build.tar')); },
    f => { f.env.WORKFLOW_RUN_ATTEMPT = '2'; },
    f => { f.env.ARTIFACT_DIGEST = 'untrusted-digest'; },
  ]) {
    const fixture = candidateFixture();
    try {
      mutate(fixture); writeFileSync(fixture.manifestPath, JSON.stringify(fixture.manifest));
      const result = runInline(binding, fixture.env);
      assert.equal(result.status, 1);
      assert.equal(result.stderr.trim(), 'LIVE_VALIDATION_CANDIDATE_ARTIFACT_INVALID');
      assert.equal(existsSync(path.join(fixture.root, 'artifact-attestation.json')), false);
    } finally { rmSync(fixture.root, { recursive: true, force: true }); }
  }
});

test('hosted paid command and cleanup follow protected artifact and authorization gates', () => {
  const preflight = named(live, 'Validate protected controller inputs offline');
  const planner = named(live, 'Prepare protected universal validation plan');
  const execute = named(live, 'Execute bounded live acceptance through trusted controller');
  const cleanup = named(live, 'Close the paid run and verify cleanup while retaining facility');
  assert.ok(live.steps.indexOf(binding) < live.steps.indexOf(preflight));
  assert.ok(live.steps.indexOf(preflight) < live.steps.indexOf(planner));
  assert.ok(live.steps.indexOf(planner) < live.steps.indexOf(execute));
  for (const step of [preflight, planner]) {
    assert.doesNotMatch(step.run, /--execute|--allow-paid-provider|--authorize-plan/u);
    assert.equal(step.env.GITHUB_TOKEN, undefined);
    assert.equal(step.env.RAILWAY_LIVE_VALIDATION_TOKEN, undefined);
  }
  assert.equal(execute.env.RAILWAY_LIVE_VALIDATION_TOKEN, '${{ secrets.RAILWAY_LIVE_VALIDATION_TOKEN }}');
  assert.equal(execute.env.AUTHORIZED_PLAN, '${{ steps.plan.outputs.plan_sha }}');
  assert.equal(planner.env.VERIFIED_BASE_SHA, '${{ needs.candidate-offline.outputs.verified_base_sha }}');
  assert.match(preflight.run, /--artifact-attestation-file "\$\{ARTIFACT_FILE\}"/u);
  for (const step of [planner, execute]) {
    assert.equal(step.env.LIVE_VALIDATION_ARTIFACT_DIRECTORY, '${{ runner.temp }}/live-validation-candidate');
    assert.match(step.run, /node scripts\/validate-live\.mjs/u);
    assert.match(step.run, /--hosted-artifact "\$\{ARTIFACT_FILE\}"/u);
    assert.doesNotMatch(step.run, /--candidate-dir|--offline-only/u);
  }
  for (const step of [preflight, cleanup]) {
    assert.match(step.run, /--max-spend-micro-usd "\$\{LIVE_VALIDATION_MAX_SPEND_MICRO_USD\}"/u);
    assert.match(step.run, /--max-provider-requests "\$\{LIVE_VALIDATION_MAX_PROVIDER_REQUESTS\}"/u);
    assert.match(step.run, /--max-workflows "\$\{LIVE_VALIDATION_MAX_WORKFLOWS\}"/u);
    assert.match(step.run, /--duration-ms "\$\{LIVE_VALIDATION_DURATION_MS\}"/u);
  }
  const offlineGate = named(offline, 'Run selected provider-free domain gates and publish verdict');
  assert.equal(offlineGate['working-directory'], 'controller');
  assert.match(offlineGate.run, /--candidate-dir.*--offline-only/u);
  assert.match(offlineGate.run, /--hosted-offline-sandbox/u);
  assert.match(offlineGate.run, /node scripts\/validate-live\.mjs/u);
  assert.match(offlineGate.run, /--domain /u);
  assert.match(offlineGate.run, /--profile /u);
  const gaming = selectUniversalValidation({ changedFiles: ['src/services/gamingDocumentResolution.ts'],
    prNumber: 42, target: 'railway' }).offlineGates.find(gate => gate.id === 'gaming-regressions');
  assert.equal(gaming.cwd, 'candidate');
  assert.ok(gaming.args.includes('tests/live-validation-gaming-adapter.test.ts'));
  assert.ok(gaming.args.includes('tests/trinity-gaming-intake.test.ts'));
  assert.match(cleanup.run, /--restore-bindings/u);
  assert.equal(cleanup.if, "always() && steps.bootstrap.outcome == 'success' && steps.execute.outcome != 'skipped'");
  assert.equal(cleanup['timeout-minutes'], 5);
  assert.match(cleanup.run, /live-validation-controller\.mjs cleanup/u);
  assert.doesNotMatch(cleanup.run, /environmentDelete|serviceDelete|railway.*production/u);
  const evidence = named(live, 'Retain sanitized acceptance and cleanup evidence');
  assert.deepEqual(evidence.with.path.trim().split('\n'), [
    '${{ runner.temp }}/live-validation-evidence/universal-live-validation.json',
    '${{ runner.temp }}/live-validation-evidence/universal-live-validation.md',
    '${{ runner.temp }}/live-validation-evidence/railway-${{ env.ACCEPTANCE_PROFILE }}/acceptance-summary.json',
    '${{ runner.temp }}/live-validation-evidence/railway-${{ env.ACCEPTANCE_PROFILE }}/cleanup-summary.json',
  ]);
  assert.equal(evidence.with['retention-days'], 14);
  assert.equal(named(live, 'Remove temporary operator credentials').if, "always() && steps.bootstrap.outcome == 'success'");
});

test('temporary-secret cleanup removes only its owned files outside the checkout', () => {
  const directory = mkdtempSync(path.join(tmpdir(), 'live-validation-operator-'));
  const step = named(live, 'Remove temporary operator credentials');
  try {
    chmodSync(directory, 0o700);
    for (const name of ['target.json'])
      writeFileSync(path.join(directory, name), 'temporary-private-fixture', { mode: 0o600 });
    const result = runInline(step, { RUNNER_TEMP: path.dirname(directory), OPERATOR_DIR: directory });
    assert.equal(result.status, 0, result.stderr);
    assert.equal(existsSync(directory), false);
    const invalid = runInline(step, { RUNNER_TEMP: tmpdir(), OPERATOR_DIR: path.dirname(tmpdir()) });
    assert.notEqual(invalid.status, 0);
    assert.match(invalid.stderr, /LIVE_VALIDATION_OPERATOR_CLEANUP_INVALID/u);
  } finally { rmSync(directory, { recursive: true, force: true }); }
});
