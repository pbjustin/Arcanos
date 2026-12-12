import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, truncateSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { GATES, loadCatalog, makeEvidence } from './evaluation.mjs';

const rubricVersion = 'arcanos-evaluation/v1';
const criterion = id => ({ id, weight: 100, expectation: 'Verify ' + id, critical: false });
const rubric = {
  version: rubricVersion, thresholds: { combined: 90, global: 85, domain: 85, operational: 85 },
  combinedWeights: { global: 40, domain: 60 }, global: [criterion('instruction-adherence')],
  domains: { shared: { kind: 'operational', criteria: [criterion('execution-reliability')] } }
};
const review = 'independent-review-v1';

function dataset(holdout) {
  const id = holdout ? 'independent' : 'development';
  const file = 'tests/' + id + '.test.js';
  return {
    id: id + '-dataset', version: '1.0.0', rubricVersion, purpose: holdout ? 'holdout' : 'regression',
    ...(holdout ? { independentReview: review } : {}),
    cases: [{
      id, domain: 'shared', lineage: id, input: 'Review ' + id, expectedBehavior: 'Return a reliable result.',
      requiredOutcomes: ['Reliable result'], prohibitedBehavior: ['Unavailable result'],
      provenance: [file], eligibility: 'evaluation-only',
      checks: [{ id: 'reliable', expectation: 'Verify the result.', test: { file, title: id },
        criteria: ['execution-reliability'], gates: GATES }]
    }]
  };
}

const observation = caseId => ({ caseId, checkId: 'reliable', result: 'pass' });

function setup(t, { oversizedStageProbe = false } = {}) {
  const directory = realpathSync(mkdtempSync(join(tmpdir(), 'arcanos-evaluation-cli-test-')));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const checkout = join(directory, 'source');
  mkdirSync(checkout);
  const writeJson = (path, content) => writeFileSync(path, JSON.stringify(content));
  const git = (...args) => execFileSync('git', ['-C', checkout, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  for (const path of ['scripts/evaluation', 'examples/evaluation/datasets', 'tests', 'node_modules/jest/bin']) {
    mkdirSync(join(checkout, path), { recursive: true });
  }
  for (const script of ['scripts/evaluation/run.mjs', 'scripts/evaluation/evaluation.mjs', 'scripts/run-jest.mjs']) {
    copyFileSync(new URL('../../' + script, import.meta.url), join(checkout, script));
  }
  writeFileSync(join(checkout, 'scripts/test-env.mjs'), '');
  writeFileSync(join(checkout, 'tests/development.test.js'), '// development\n');
  writeFileSync(join(checkout, 'tests/independent.test.js'), '// independent\n');
  // Produce the real Jest JSON shape from the exact paths and names requested by the evaluator.
  writeFileSync(join(checkout, 'node_modules/jest/bin/jest.js'), `
const { readFileSync, writeFileSync } = require('node:fs');
const { resolve } = require('node:path');
const args = process.argv.slice(2);
const names = new RegExp(args[args.indexOf('--testNamePattern') + 1]);
const testResults = args.slice(args.indexOf('--runTestsByPath') + 1).map(file => {
  const fullName = readFileSync(file, 'utf8').trim().slice(3);
  return { name: resolve(file), assertionResults: [{ fullName, status: names.test(fullName) ? 'passed' : 'pending' }] };
});
writeFileSync(args[args.indexOf('--outputFile') + 1], JSON.stringify({ testResults }));
`);
  const development = dataset(false);
  if (oversizedStageProbe) {
    const fixture = development.cases[0];
    fixture.id = 'core-context-checkpoints';
    fixture.stageChecks = ['response-integrity'];
    const stageProbe = join(checkout, 'tests/trinity-model-policy.e2e.test.ts');
    writeFileSync(stageProbe, '// ARCANOS_EVALUATION_STAGE_OUTPUT\n');
    truncateSync(stageProbe, 10 * 1024 * 1024 + 1);
  }
  const independent = dataset(true);
  const holdout = join(directory, 'holdout.json');
  const baseline = join(directory, 'baseline.json');
  const baselineHoldout = join(directory, 'baseline-holdout.json');
  const devCatalog = loadCatalog(rubric, [development]);
  const catalog = loadCatalog(rubric, [development], [independent]);
  const baseRevision = 'a'.repeat(40);
  writeJson(join(checkout, 'examples/evaluation/rubric-v1.json'), rubric);
  writeJson(join(checkout, 'examples/evaluation/datasets/development.json'), development);
  writeJson(holdout, independent);
  writeJson(baseline, makeEvidence(devCatalog, baseRevision, 'provider-free', [observation(development.cases[0].id)]));
  writeJson(baselineHoldout, makeEvidence(catalog, baseRevision, 'provider-free', [observation('independent')]));
  git('init', '--quiet');
  git('add', '--', 'scripts', 'examples', 'tests');
  git('-c', 'core.hooksPath=' + join(directory, 'no-hooks'), '-c', 'user.name=Test',
    '-c', 'user.email=test@example.invalid', '-c', 'commit.gpgsign=false', 'commit', '--quiet', '-m', 'Fixture');
  const revision = git('rev-parse', 'HEAD');
  const launch = (environment, ...args) => {
    const run = spawnSync(process.execPath, ['scripts/evaluation/run.mjs', '--baseline', baseline, ...args], {
      cwd: checkout, env: environment, encoding: 'utf8', timeout: 15_000, windowsHide: true
    });
    assert.ifError(run.error);
    return { ...run, report: run.stdout && JSON.parse(run.stdout) };
  };
  const execute = (...args) => launch(process.env, ...args);
  const executeHosted = (...args) => launch({ ...process.env, ARCANOS_HOSTED_OFFLINE_SANDBOX: '1' }, ...args);
  return { directory, checkout, holdout, baseline, baselineHoldout, revision, catalog, devCatalog, execute, executeHosted, writeJson };
}

test('the hosted evaluator delegates candidate work, bounds reads, and preserves assertions after a failed stage probe', t => {
  const { directory, checkout, executeHosted } = setup(t, { oversizedStageProbe: true });
  const trace = join(directory, 'launches.jsonl');
  const launcher = join(checkout, 'scripts/live-validation-hosted-sandbox.mjs');
  writeFileSync(launcher, 'export {};');
  const unavailable = executeHosted();
  assert.equal(unavailable.status, 2);
  assert.match(unavailable.stderr, /EVALUATION_HOSTED_SANDBOX_UNAVAILABLE/u);

  // This fixture models the trusted launcher interface. OS containment is exercised by the launcher tests.
  writeFileSync(launcher, `
    import { appendFileSync } from 'node:fs';
    import { fileURLToPath } from 'node:url';
    import { spawnSync } from 'node:child_process';
    if (import.meta.main) {
      const [cwd, executable, ...args] = process.argv.slice(2);
      const result = spawnSync(executable, args, { cwd, stdio: 'inherit' });
      process.exitCode = result.status ?? 1;
    }
    export function createHostedCandidateCommand({ candidateRoot, scratchDirectory, executable, args, environment }) {
      const git = executable === '/usr/bin/git';
      appendFileSync(${JSON.stringify(trace)}, JSON.stringify({ git, args, scratchDirectory }) + '\\n');
      return { executable: process.execPath,
        args: [fileURLToPath(import.meta.url), candidateRoot, git ? 'git' : executable, ...args], env: environment };
    }
  `);
  const passed = executeHosted();
  assert.equal(passed.status, 0, passed.stderr);
  assert.equal(passed.report.runner.observedTests, 1);
  const launches = readFileSync(trace, 'utf8').trim().split('\n').map(line => JSON.parse(line));
  const git = launches.filter(command => command.git);
  assert.deepEqual(git.map(({ args }) => args.find(arg => ['rev-parse', 'status', 'ls-files'].includes(arg))),
    ['rev-parse', 'rev-parse', 'status', 'ls-files', 'rev-parse', 'rev-parse', 'status']);
  const [jest] = launches.filter(command => !command.git);
  assert.equal(launches.length, git.length + 1);
  assert.equal(jest.args[jest.args.indexOf('--outputFile') + 1], join(jest.scratchDirectory, 'jest-0.json'));

  const oversizedStage = executeHosted('--observe-core-stages');
  assert.equal(oversizedStage.status, 1, oversizedStage.stderr);
  assert.equal(oversizedStage.report.acceptance, 'incomplete');
  assert.equal(oversizedStage.report.domains[0].acceptance, 'passed');
  assert.equal(oversizedStage.report.stageEvidence[0].stages.delivered, null);
  assert.deepEqual(oversizedStage.report.runner, {
    status: 'failed', source: 'scoped-jest-run', selectedTests: 1, observedTests: 1, failedTests: 0,
    stageObservation: 'unavailable', errors: ['EVALUATION_STAGE_TEST_UNAVAILABLE']
  });

  const jestExecutable = join(checkout, 'node_modules/jest/bin/jest.js');
  writeFileSync(jestExecutable, `
    const { writeFileSync, truncateSync } = require('node:fs');
    const output = process.argv[process.argv.indexOf('--outputFile') + 1];
    writeFileSync(output, '{}');
    truncateSync(output, 32 * 1024 * 1024 + 1);
  `);
  const oversized = executeHosted();
  assert.equal(oversized.status, 1, oversized.stderr);
  assert.equal(oversized.report.runner.observedTests, 0);
  assert.ok(oversized.report.runner.errors.includes('EVALUATION_JEST_RECEIPT_UNAVAILABLE'));

  if (process.platform === 'linux') {
    const outsideReceipt = join(directory, 'host.json');
    writeFileSync(outsideReceipt, JSON.stringify({ testResults: [{ name: join(checkout, 'tests/development.test.js'),
      assertionResults: [{ fullName: 'development', status: 'passed' }] }] }));
    writeFileSync(jestExecutable, `
      require('node:fs').symlinkSync(${JSON.stringify(outsideReceipt)}, process.argv[process.argv.indexOf('--outputFile') + 1]);
    `);
    const linked = executeHosted();
    assert.equal(linked.status, 1, linked.stderr);
    assert.equal(linked.report.runner.observedTests, 0);
    assert.ok(linked.report.runner.errors.includes('EVALUATION_JEST_RECEIPT_UNAVAILABLE'));
  }
});

test('explicit scoped holdout capture saves separate reviewable evidence and passes', t => {
  const { directory, holdout, baselineHoldout, revision, catalog, devCatalog, execute } = setup(t);
  const savedDev = join(directory, 'saved-dev.json');
  const savedHoldout = join(directory, 'saved-holdout.json');
  const run = execute('--holdout', holdout, '--require-holdout', '--require-acceptance',
    '--baseline-holdout-evidence', baselineHoldout, '--save-evidence', savedDev, '--save-holdout-evidence', savedHoldout);
  assert.equal(run.status, 0, run.stderr);
  assert.equal(run.report.acceptance, 'passed');
  assert.equal(run.report.holdout.status, 'passed');
  assert.equal(run.report.holdout.runner.source, 'scoped-jest-run');
  assert.equal(run.report.domains[0].specific.criteria[0].checks, 1);
  assert.deepEqual(JSON.parse(readFileSync(savedDev, 'utf8')),
    makeEvidence(devCatalog, revision, 'provider-free', [observation('development')]));
  assert.deepEqual(JSON.parse(readFileSync(savedHoldout, 'utf8')),
    makeEvidence(catalog, revision, 'provider-free', [observation('independent')]));
  const replay = execute('--evidence', savedDev, '--holdout', holdout, '--holdout-evidence', savedHoldout,
    '--baseline-holdout-evidence', baselineHoldout, '--require-holdout', '--require-acceptance');
  assert.equal(replay.status, 0, replay.stderr);
  assert.equal(replay.report.acceptance, 'passed');
});

test('a reviewed holdout Jest report imports only for the bound revision, catalog and review', t => {
  const { directory, checkout, holdout, baselineHoldout, revision, catalog, execute, writeJson } = setup(t);
  const input = join(directory, 'reviewed.json');
  const receipt = {
    revision, rubricDigest: catalog.rubricDigest, catalogDigest: catalog.catalogDigest, independentReview: review,
    jestReport: { testResults: [{ name: join(checkout, 'tests/independent.test.js'),
      assertionResults: [{ fullName: 'independent', status: 'passed' }] }] }
  };
  const args = ['--holdout', holdout, '--holdout-jest-report', input, '--baseline-holdout-evidence', baselineHoldout,
    '--require-holdout', '--require-acceptance'];
  writeJson(input, receipt);
  const run = execute(...args);
  assert.equal(run.status, 0, run.stderr);
  assert.equal(run.report.holdout.runner.source, 'reviewed-holdout-jest-report');
  assert.equal(run.report.acceptance, 'passed');
  for (const field of ['revision', 'rubricDigest', 'catalogDigest', 'independentReview']) {
    writeJson(input, { ...receipt, [field]: 'mismatch' });
    const rejected = execute(...args);
    assert.equal(rejected.status, 2);
    assert.match(rejected.stderr, /EVALUATION_HOLDOUT_JEST_RECEIPT_MISMATCH/u);
  }
});

test('a development receipt stays reviewable when optional holdout storage goes away', t => {
  const { directory, holdout, execute } = setup(t);
  const saved = join(directory, 'development.json');
  const capture = execute('--holdout', holdout, '--save-evidence', saved);
  assert.equal(capture.status, 0, capture.stderr);
  rmSync(holdout);
  const review = execute('--evidence', saved, '--holdout', holdout, '--require-acceptance');
  assert.equal(review.status, 0, review.stderr);
  assert.equal(review.report.acceptance, 'passed');
  assert.equal(review.report.holdout.storage, 'unavailable');
  assert.deepEqual(review.report.domains, capture.report.domains);
});

test('a required holdout without observations leaves acceptance incomplete', t => {
  const { directory, holdout, baselineHoldout, execute } = setup(t);
  const args = ['--holdout', holdout, '--baseline-holdout-evidence', baselineHoldout,
    '--require-holdout', '--require-acceptance'];
  const unavailable = join(directory, 'unavailable.json');
  for (const input of [[], ['--holdout-evidence', unavailable], ['--holdout-jest-report', unavailable]]) {
    const run = execute(...args, ...input);
    assert.equal(run.status, 1, run.stderr);
    assert.equal(run.report.domains[0].acceptance, 'passed');
    assert.equal(run.report.holdout.status, 'incomplete');
    assert.equal(run.report.acceptance, 'incomplete');
  }
});

test('a primary receipt with the full digest cannot pass required holdout acceptance', t => {
  const { directory, holdout, baseline, revision, catalog, execute, writeJson } = setup(t);
  const input = join(directory, 'combined.json');
  const observations = [observation('development'), observation('independent')];
  writeJson(input, makeEvidence(catalog, revision, 'provider-free', observations));
  writeJson(baseline, makeEvidence(catalog, 'a'.repeat(40), 'provider-free', observations));
  const run = execute('--evidence', input, '--holdout', holdout, '--require-holdout', '--require-acceptance');
  assert.equal(run.status, 2);
  assert.match(run.stderr, /EVALUATION_INVALID_OBSERVATIONS/u);
});
