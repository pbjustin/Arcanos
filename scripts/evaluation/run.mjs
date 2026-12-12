#!/usr/bin/env node

import { spawnSync } from 'node:child_process';
import { closeSync, constants, fstatSync, lstatSync, mkdtempSync, openSync, readdirSync, readFileSync,
  readSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runScopedJest } from '../run-jest.mjs';
import { evaluate, loadCatalog, makeEvidence, testKey } from './evaluation.mjs';

const repository = fileURLToPath(new URL('../..', import.meta.url));
const evaluationExamples = join(repository, 'examples', 'evaluation');
const stageCaseId = 'core-context-checkpoints';
const stageTest = {
  file: 'tests/trinity-model-policy.e2e.test.ts',
  title: 'Core context and provenance through the real SDK and loopback HTTP delivers the pinned context-rich fixture in profiled explained mode'
};
const stageVariable = 'ARCANOS_EVALUATION_STAGE_OUTPUT';
const inputLimit = 10 * 1024 * 1024;
const jestReceiptLimit = 32 * 1024 * 1024;
const hostedSandbox = process.env.ARCANOS_HOSTED_OFFLINE_SANDBOX === '1';
const hostedCandidateLauncher = hostedSandbox
  ? (await import('../live-validation-hosted-sandbox.mjs').catch(() => null))?.createHostedCandidateCommand : null;
const environmentKeys = new Set([
  'PATH', 'PATHEXT', 'SYSTEMROOT', 'SYSTEMDRIVE', 'WINDIR', 'COMSPEC', 'PROGRAMFILES', 'PROGRAMFILES(X86)',
  'PROGRAMW6432', 'TEMP', 'TMP', 'TMPDIR', 'LANG', 'LC_ALL', 'TZ', 'NUMBER_OF_PROCESSORS'
]);
const usage = [
  'Usage: node scripts/evaluation/run.mjs [--checkout <worktree>] [--baseline <receipt.json>]',
  '[--evidence <receipt.json> | --jest-report <jest.json>] [--save-evidence <file.json>] [--format json|markdown]',
  '[--holdout <dataset.json>] [--holdout-evidence <receipt.json> | --holdout-jest-report <reviewed.json>]',
  '[--save-holdout-evidence <file.json>] [--baseline-holdout-evidence <receipt.json>]',
  '[--require-holdout] [--require-acceptance] [--observe-core-stages] [--allow-dirty]'
].join('\n');

function parseOptions(argv) {
  const paths = new Set(['checkout', 'baseline', 'evidence', 'save-evidence', 'holdout', 'jest-report',
    'holdout-evidence', 'holdout-jest-report', 'save-holdout-evidence', 'baseline-holdout-evidence']);
  const switches = new Set(['allow-dirty', 'observe-core-stages', 'require-holdout', 'require-acceptance']);
  const options = Object.create(null);
  for (let index = 0; index < argv.length; index++) {
    const token = argv[index];
    const flag = token.slice(2);
    if (!token.startsWith('--') || Object.hasOwn(options, flag)) throw new Error('EVALUATION_INVALID_ARGUMENTS');
    if (switches.has(flag)) {
      options[flag] = true;
      continue;
    }
    const value = argv[index + 1];
    if (!(paths.has(flag) || flag === 'format') || !value || value.startsWith('--')) {
      throw new Error('EVALUATION_INVALID_ARGUMENTS');
    }
    options[flag] = paths.has(flag) ? resolve(value) : value;
    index++;
  }
  options.format ??= 'json';
  const holdoutInputs = ['holdout-evidence', 'holdout-jest-report', 'save-holdout-evidence', 'baseline-holdout-evidence'];
  if (!['json', 'markdown'].includes(options.format)
    || (options.evidence && (options['observe-core-stages'] || options['allow-dirty'] || options['jest-report']))
    || ((options['allow-dirty'] || options['jest-report']) && options['save-evidence'])
    || (holdoutInputs.some(key => options[key]) && !options.holdout)
    || (options['holdout-evidence'] && (options['holdout-jest-report'] || options['save-holdout-evidence']))
    || (options['baseline-holdout-evidence'] && !options.baseline)
    || (options['allow-dirty'] && (options['holdout-jest-report'] || options['save-holdout-evidence']))) {
    throw new Error('EVALUATION_INVALID_ARGUMENTS');
  }
  return options;
}

function isolatedEnvironment() {
  return Object.fromEntries(Object.entries(process.env).filter(([key]) => environmentKeys.has(key.toUpperCase())));
}

function candidateLaunch(scratch) {
  if (!hostedSandbox) return spawnSync;
  if (typeof hostedCandidateLauncher !== 'function') throw new Error('EVALUATION_HOSTED_SANDBOX_UNAVAILABLE');
  return (executable, args, { cwd, env, ...options }) => {
    const command = hostedCandidateLauncher({
      candidateRoot: cwd, scratchDirectory: scratch, executable, args, environment: env
    });
    return spawnSync(command.executable, command.args, { ...options, cwd: scratch, env: command.env });
  };
}

function git(checkout, ...args) {
  const scratch = hostedSandbox && mkdtempSync(join(tmpdir(), 'arcanos-evaluation-git-'));
  try {
    const result = candidateLaunch(scratch)(scratch ? '/usr/bin/git' : 'git', [
      '-c', 'core.fsmonitor=false', ...(scratch ? ['--no-optional-locks', '--no-replace-objects', '-c', 'core.hooksPath=/dev/null'] : []),
      ...args
    ], {
      cwd: checkout, env: { ...isolatedEnvironment(),
        ...(scratch ? { GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null', GIT_TERMINAL_PROMPT: '0' } : {}) },
      encoding: 'utf8',
      windowsHide: true, timeout: 15_000, stdio: ['ignore', 'pipe', 'ignore']
    });
    if (result.status !== 0 || result.error) throw new Error('EVALUATION_GIT_FAILED');
    return result.stdout;
  } finally {
    if (scratch) rmSync(scratch, { recursive: true, force: true });
  }
}

function inspectCheckout(directory) {
  const checkout = realpathSync(directory);
  const root = realpathSync(git(checkout, 'rev-parse', '--show-toplevel').trim());
  if (relative(checkout, root) !== '') throw new Error('EVALUATION_CHECKOUT_ROOT_REQUIRED');
  const revision = git(checkout, 'rev-parse', '--verify', 'HEAD').trim();
  if (!/^[0-9a-f]{40}$/u.test(revision)) throw new Error('EVALUATION_INVALID_REVISION');
  const changes = git(checkout, 'status', '--porcelain=v1', '--untracked-files=no');
  return { checkout, revision, changes };
}

function readJson(path, label, limit = inputLimit) {
  const status = statSync(path);
  if (!status.isFile() || status.size > limit) throw new Error('EVALUATION_INVALID_' + label);
  try {
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch (error) {
    if (error instanceof SyntaxError) throw new Error('EVALUATION_INVALID_' + label);
    throw error;
  }
}

/** The sandbox may create arbitrary directory entries at its output paths. */
function readCandidateText(path, label, limit = inputLimit) {
  const invalid = () => new Error('EVALUATION_INVALID_' + label);
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const status = fstatSync(fd);
    if (!status.isFile() || status.nlink !== 1 || status.size > limit) throw invalid();
    const bytes = Buffer.allocUnsafe(status.size + 1);
    let length = 0;
    while (length < bytes.length) {
      const count = readSync(fd, bytes, length, bytes.length - length, null);
      if (!count) break;
      length += count;
    }
    if (length !== status.size) throw invalid();
    return bytes.toString('utf8', 0, length);
  } finally {
    closeSync(fd);
  }
}

function readCandidateJson(path, label, limit) {
  return hostedSandbox ? JSON.parse(readCandidateText(path, label, limit)) : readJson(path, label, limit);
}

function readOptionalHoldout(path, label, limit) {
  if (!path) return undefined;
  try {
    return readJson(path, label, limit);
  } catch (error) {
    if (typeof error.code !== 'string') throw error;
    return undefined;
  }
}

function readHoldout(path) {
  const dataset = readOptionalHoldout(path, 'HOLDOUT_DATASET');
  return dataset === undefined ? { datasets: [], storage: path ? 'unavailable' : 'not-requested' }
    : { datasets: [dataset], storage: 'available' };
}

function loadEvaluationCatalog(holdout) {
  const datasetDirectory = join(evaluationExamples, 'datasets');
  const development = readdirSync(datasetDirectory, { withFileTypes: true })
    .filter(entry => entry.isFile() && entry.name.endsWith('.json'))
    .map(entry => entry.name).sort()
    .map(file => readJson(join(datasetDirectory, file), 'DATASET'));
  return loadCatalog(readJson(join(evaluationExamples, 'rubric-v1.json'), 'RUBRIC'), development, holdout.datasets);
}

function reviewedHoldoutReport(receipt, catalog, revision) {
  const dataset = catalog.datasets.find(item => item.purpose === 'holdout');
  if (receipt?.revision !== revision || receipt.rubricDigest !== catalog.rubricDigest
    || receipt.catalogDigest !== catalog.catalogDigest || receipt.independentReview !== dataset.independentReview
    || !Array.isArray(receipt.jestReport?.testResults)) {
    throw new Error('EVALUATION_HOLDOUT_JEST_RECEIPT_MISMATCH');
  }
  return receipt.jestReport;
}

function guardLocalEnvironment(checkout) {
  // Both the test wrapper and runtime can load dotenv files without consulting the inherited environment.
  for (const name of ['.env', '.env.test']) {
    try {
      lstatSync(join(checkout, name));
    } catch (error) {
      if (error.code === 'ENOENT') continue;
      throw error;
    }
    throw new Error('EVALUATION_LOCAL_DOTENV_PRESENT');
  }
}

function escapedTitle(title) {
  return title.replace(/[.*+?^$\{\}()|[\]\\]/gu, '\\$&');
}

function planBatches(selected) {
  const batches = [];
  let batch = [];
  let length = 0;
  for (const test of selected) {
    const testLength = test.file.length + escapedTitle(test.title).length + 20;
    if (length + testLength > 10_000) {
      batches.push(batch);
      batch = [];
      length = 0;
    }
    batch.push(test);
    length += testLength;
  }
  if (batch.length > 0) batches.push(batch);
  return batches;
}

function projectAssertions(receipt, checkout, selected) {
  if (!Array.isArray(receipt?.testResults)) throw new Error('EVALUATION_INVALID_JEST_RECEIPT');
  const keys = new Set(selected.map(testKey));
  const statuses = new Map();
  for (const suite of receipt.testResults) {
    if (typeof suite?.name !== 'string' || !Array.isArray(suite.assertionResults)) {
      throw new Error('EVALUATION_INVALID_JEST_RECEIPT');
    }
    const file = relative(checkout, suite.name).split(sep).join('/');
    for (const assertion of suite.assertionResults) {
      const key = testKey({ file, title: assertion?.fullName });
      if (!keys.has(key) || !['passed', 'failed'].includes(assertion.status)) continue;
      if (statuses.has(key)) throw new Error('EVALUATION_DUPLICATE_JEST_ASSERTION');
      statuses.set(key, assertion.status === 'passed' ? 'pass' : 'fail');
    }
  }
  return statuses;
}

function runChecks(catalog, start, { observeStages, jestReportPath, holdout = false, reviewedHoldout } = {}) {
  const { checkout, revision } = start;
  const imported = Boolean(jestReportPath || reviewedHoldout !== undefined);
  const tracked = new Set(git(checkout, 'ls-files', '--stage', '-z', '--', 'tests').split('\0')
    .filter(entry => /^100(?:644|755) [0-9a-f]{40} 0\t/u.test(entry))
    .map(entry => entry.slice(entry.indexOf('\t') + 1)));
  const hasTest = file => {
    const location = join(checkout, file);
    return tracked.has(file) && lstatSync(location, { throwIfNoEntry: false })?.isFile()
      && (!hostedSandbox || relative(checkout, realpathSync(location)).split(sep).join('/') === file);
  };
  const checks = catalog.cases.filter(fixture => (fixture.purpose === 'holdout') === holdout)
    .flatMap(fixture => fixture.checks.filter(check => check.test).map(check => ({ caseId: fixture.id, check })));
  // An independently reviewed receipt can describe private tests outside the tracked development checkout.
  const selected = new Map(checks.filter(({ check }) => (holdout && imported) || hasTest(check.test.file))
    .map(({ check }) => [testKey(check.test), check.test]));
  const errors = new Set();
  let stageAvailable = false;
  if (observeStages && catalog.cases.some(item => item.id === stageCaseId && item.stageChecks.length)) {
    const stageFile = join(checkout, stageTest.file);
    try {
      stageAvailable = hasTest(stageTest.file) && (hostedSandbox ? readCandidateText(stageFile, 'STAGE_TEST')
        : readFileSync(stageFile, 'utf8')).includes(stageVariable);
    } catch {
      // Preserve the runner failure and report independent assertion results.
      errors.add('EVALUATION_STAGE_TEST_UNAVAILABLE');
    }
  }
  if (stageAvailable) selected.set(testKey(stageTest), stageTest);

  const statuses = new Map();
  const stages = [];
  const reviewedReceipt = reviewedHoldout === undefined ? null : reviewedHoldoutReport(reviewedHoldout, catalog, revision);
  if (imported) {
    try {
      const receipt = reviewedReceipt ?? readJson(jestReportPath, 'JEST_RECEIPT', jestReceiptLimit);
      for (const [key, result] of projectAssertions(receipt, checkout, [...selected.values()])) statuses.set(key, result);
      if (receipt.numRuntimeErrorTestSuites > 0) errors.add('EVALUATION_JEST_RUN_FAILED');
    } catch {
      errors.add('EVALUATION_JEST_RECEIPT_UNAVAILABLE');
    }
  }
  const batches = imported ? (stageAvailable ? [[stageTest]] : []) : planBatches(selected.values());
  if (batches.length) guardLocalEnvironment(checkout);
  const directory = batches.length ? mkdtempSync(join(tmpdir(), 'arcanos-evaluation-')) : null;
  const stageOutput = directory ? join(directory, 'stage-evidence.json') : null;
  let stageResult;
  try {
    for (const [index, batch] of batches.entries()) {
      const output = join(directory, 'jest-' + index + '.json');
      const observeBatch = stageAvailable && batch.some(test => testKey(test) === testKey(stageTest));
      const titles = [...new Set(batch.map(test => escapedTitle(test.title)))];
      const pattern = '^(?:' + titles.join('|') + ')$';
      const files = [...new Set(batch.map(test => test.file))];
      const child = runScopedJest(checkout, [
        '--coverage=false', '--json', '--outputFile', output, '--testNamePattern', pattern, '--runTestsByPath', ...files
      ], { ...isolatedEnvironment(), ...(observeBatch ? { [stageVariable]: stageOutput } : {}) },
      undefined, candidateLaunch(directory));
      let failedAssertions = false;
      try {
        const receipt = readCandidateJson(output, 'JEST_RECEIPT', jestReceiptLimit);
        const actual = projectAssertions(receipt, checkout, batch);
        for (const [key, result] of actual) {
          statuses.set(key, statuses.get(key) === 'fail' ? 'fail' : result);
          if (result === 'fail') failedAssertions = true;
        }
        if (observeBatch) stageResult = actual.get(testKey(stageTest));
        if (receipt.numRuntimeErrorTestSuites > 0) errors.add('EVALUATION_JEST_RUN_FAILED');
      } catch {
        errors.add('EVALUATION_JEST_RECEIPT_UNAVAILABLE');
      }
      if (child.error || (child.status !== 0 && !failedAssertions)) errors.add('EVALUATION_JEST_RUN_FAILED');
    }
    if (stageResult === 'fail') errors.add('EVALUATION_STAGE_ASSERTION_FAILED');
    if (stageResult) {
      try {
        const evidence = readCandidateJson(stageOutput, 'STAGE_RECEIPT');
        if (evidence.caseId !== stageCaseId) throw new Error('EVALUATION_INVALID_STAGE_RECEIPT');
        const projection = { caseId: evidence.caseId, models: evidence.models,
          behavioralProfileVersion: evidence.behavioralProfileVersion, stages: evidence.stages };
        evaluate(catalog, makeEvidence(catalog, revision, 'provider-free', [], [projection]));
        stages.push(projection);
      } catch {
        errors.add('EVALUATION_STAGE_RECEIPT_UNAVAILABLE');
      }
    }
  } finally {
    // The directory is exclusively created above and contains only this run's temporary artifacts.
    if (directory) rmSync(directory, { recursive: true, force: true });
  }

  const end = inspectCheckout(checkout);
  if (end.revision !== revision || end.changes !== start.changes) throw new Error('EVALUATION_CHECKOUT_CHANGED');
  const observations = checks.flatMap(({ caseId, check }) => {
    const result = statuses.get(testKey(check.test));
    return result ? [{ caseId, checkId: check.id, result }] : [];
  });
  const runner = {
    status: errors.size ? 'failed' : 'completed',
    source: imported ? (holdout ? 'reviewed-holdout-jest-report' : 'imported-jest-report') : 'scoped-jest-run',
    selectedTests: selected.size, observedTests: statuses.size,
    failedTests: [...statuses.values()].filter(result => result === 'fail').length,
    stageObservation: observeStages ? (stages.length ? 'observed' : 'unavailable') : 'not-requested',
    errors: [...errors]
  };
  const receiptCatalog = holdout ? catalog : { ...catalog, catalogDigest: catalog.developmentCatalogDigest };
  return { evidence: makeEvidence(receiptCatalog, revision, 'provider-free', observations, stages), runner };
}

const showed = value => value ?? 'missing';
const criterionRows = row => [...(row.global?.criteria ?? []), ...row.specific.criteria];
function formatScores(rows, baseline = []) {
  const lines = [];
  for (const row of rows) {
    const base = baseline.find(item => item.domain === row.domain);
    lines.push('', '### ' + row.domain + ' (' + row.kind + ')', '',
      '| Global | Domain or operational | Combined | Baseline global | Baseline domain or operational | Baseline combined | Acceptance |',
      '| --- | --- | --- | --- | --- | --- | --- |',
      '| ' + [showed(row.global?.score), showed(row.specific.score), showed(row.combined), showed(base?.global?.score),
        showed(base?.specific.score), showed(base?.combined), row.acceptance].join(' | ') + ' |', '',
      '| Criterion | Weight | Passed / evaluated / total | Rating | Score | Baseline rating | Comparison |',
      '| --- | ---: | --- | ---: | ---: | ---: | --- |');
    for (const criterion of criterionRows(row)) {
      const previous = base ? criterionRows(base).find(item => item.id === criterion.id) : undefined;
      const comparison = row.regressions[criterion.id];
      const status = comparison.status === 'regression' && !comparison.complete ? 'regression (incomplete)' : comparison.status;
      lines.push('| ' + [criterion.id, criterion.weight + '%',
        [criterion.passed, criterion.evaluated, criterion.checks].join('/'), showed(criterion.rating),
        showed(criterion.normalized), showed(previous?.rating), status].join(' | ') + ' |');
    }
    lines.push('', 'Gates', '', ...Object.entries(row.gates).map(([gate, state]) => '- ' + gate + ' — ' + state));
  }
  return lines;
}

function formatStages(title, observations) {
  const lines = ['', '## ' + title, ''];
  if (!observations.length) return [...lines, 'No stage cases selected.'];
  for (const item of observations) {
    lines.push('### ' + item.caseId, '', '- Authority alignment — ' + item.acceptance,
      '- Behavioral profile — ' + showed(item.behavioralProfileVersion),
      '- Observed models — ' + (Object.entries(item.models).map(([role, model]) => role + ' ' + model).join(', ') || 'missing'),
      '', '| Stage | Evidence |', '| --- | --- |');
    for (const [stage, checks] of Object.entries(item.stages)) {
      const result = checks ? Object.entries(checks).map(([check, passed]) => check + ' ' + (passed ? 'pass' : 'fail')).join(', ') : 'missing';
      lines.push('| ' + stage + ' | ' + result + ' |');
    }
    const changes = Object.entries(item.attribution).flatMap(([check, attribution]) => attribution.originatingFailures
      .map(failure => '- ' + check + ' first failed at ' + failure.firstObservedAt
        + (failure.previousPassingStage ? ' after passing ' + failure.previousPassingStage : '')
        + (failure.adjacent ? ' in the adjacent checkpoint pair.' : ' across an incomplete checkpoint sequence.')));
    const regressions = Object.entries(item.attribution).flatMap(([check, attribution]) =>
      Object.entries(attribution.comparison).filter(([, status]) => status === 'regression')
        .map(([stage]) => '- ' + check + ' regressed at ' + stage + ' compared with baseline.'));
    lines.push('', ...changes, ...regressions, '');
  }
  return lines;
}

function markdown(report) {
  const lines = [
    '# ARCANOS evaluation report', '',
    '- Candidate revision — ' + report.revision + ' (' + report.checkoutState + ')',
    '- Baseline revision — ' + showed(report.baseline?.revision),
    '- Evidence mode — ' + report.evidenceMode,
    '- Acceptance — ' + report.acceptance,
    '- Rubric — ' + report.rubricVersion,
    '- Runner — ' + report.runner.status + (report.runner.source ? ' (' + report.runner.source + ')' : ''),
    ...(report.runner.selectedTests !== undefined ? [
      '- Test observations — ' + report.runner.observedTests + '/' + report.runner.selectedTests
        + ' observed, ' + report.runner.failedTests + ' failed',
      '- Optional Core stage observation — ' + report.runner.stageObservation,
    ] : []),
    '- Holdout — ' + report.holdout.status + ' (storage ' + report.holdout.storage + ')',
    ...(report.holdout.runner ? ['- Holdout runner — ' + report.holdout.runner.status
      + ' (' + report.holdout.runner.source + ')', ...report.holdout.runner.errors.map(error => '- ' + error)] : []),
    '', '## Datasets', '',
    ...report.datasets.map(dataset => '- ' + dataset.id + ' ' + dataset.version + ' (' + dataset.purpose + ', ' + dataset.cases + ' cases)'),
    '', '## Development ratings',
    ...formatScores(report.domains, report.baseline?.domains),
  ];
  if (report.runner.errors.length) lines.push('', 'Runner errors', '', ...report.runner.errors.map(error => '- ' + error));
  if (report.holdout.domains.length) lines.push('', '## Holdout ratings', ...formatScores(report.holdout.domains));
  lines.push(...formatStages('Candidate stage attribution', report.stageEvidence));
  if (report.baseline) lines.push(...formatStages('Baseline stage attribution', report.baselineStageEvidence));
  if (report.holdoutStageEvidence.length) lines.push(...formatStages('Holdout stage attribution', report.holdoutStageEvidence));
  if (report.improvementCandidates.length) {
    lines.push('', '## Behavioral improvement candidates', '');
    for (const item of report.improvementCandidates) {
      lines.push('- ' + item.domain + ' / ' + item.criterion + ' — ' + item.status + ' (' + item.evidence.join(', ') + ')');
    }
  }
  return lines.join('\n') + '\n';
}

function main(argv) {
  if (argv.length === 1 && argv[0] === '--help') {
    process.stdout.write(usage + '\n');
    return;
  }
  const options = parseOptions(argv);
  const holdout = readHoldout(options.holdout);
  const catalog = loadEvaluationCatalog(holdout);
  const baseline = options.baseline ? readJson(options.baseline, 'BASELINE_RECEIPT') : null;
  const input = options.evidence ? readJson(options.evidence, 'EVIDENCE_RECEIPT') : null;
  if (options.baseline && !baseline?.revision) throw new Error('EVALUATION_INVALID_BASELINE_RECEIPT');
  const readPrivate = (key, label, limit) => holdout.storage === 'available'
    ? readOptionalHoldout(options[key], label, limit) : undefined;
  const reviewedHoldout = readPrivate('holdout-jest-report', 'HOLDOUT_JEST_RECEIPT', jestReceiptLimit);
  const runHoldout = reviewedHoldout !== undefined
    || (holdout.storage === 'available' && options['save-holdout-evidence'] && !options['holdout-jest-report']);
  const start = !options.evidence || options.checkout || runHoldout ? inspectCheckout(options.checkout ?? repository) : null;
  const dirty = Boolean(start?.changes);
  if (dirty && !options['allow-dirty']) throw new Error('EVALUATION_CHECKOUT_DIRTY');
  if (options.evidence && start && input?.revision !== start.revision) throw new Error('EVALUATION_CHECKOUT_EVIDENCE_MISMATCH');
  const { evidence, runner } = options.evidence ? {
    evidence: input, runner: { status: 'receipt', errors: [] }
  } : runChecks(catalog, start, { observeStages: options['observe-core-stages'], jestReportPath: options['jest-report'] });
  const independent = runHoldout
    ? runChecks(catalog, start, { holdout: true, reviewedHoldout }) : null;
  const holdoutEvidence = independent?.evidence
    ?? readPrivate('holdout-evidence', 'HOLDOUT_EVIDENCE_RECEIPT');
  const baselineHoldoutEvidence = readPrivate('baseline-holdout-evidence', 'BASELINE_HOLDOUT_EVIDENCE_RECEIPT');
  const report = evaluate(catalog, evidence, baseline, {
    requireHoldout: options['require-holdout'], holdoutStorage: holdout.storage, holdoutEvidence, baselineHoldoutEvidence
  });
  report.checkoutState = dirty ? 'dirty-local' : options['jest-report'] ? 'imported-jest-unbound'
    : start ? 'tracked-clean' : 'receipt';
  report.runner = runner;
  if (independent) report.holdout.runner = independent.runner;
  const runnerFailed = runner.status === 'failed' || independent?.runner.status === 'failed';
  if ((dirty || options['jest-report'] || runnerFailed) && report.acceptance === 'passed') {
    report.acceptance = 'incomplete';
  }
  if (options['save-evidence'] && runner.status !== 'failed') {
    writeFileSync(options['save-evidence'], JSON.stringify(evidence, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
  }
  if (options['save-holdout-evidence'] && independent?.runner.status === 'completed') {
    writeFileSync(options['save-holdout-evidence'], JSON.stringify(independent.evidence, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
  }
  process.stdout.write(options.format === 'json' ? JSON.stringify(report, null, 2) + '\n' : markdown(report));
  if (runnerFailed || runner.failedTests > 0 || evidence.observations.some(item => item.result === 'fail')
    || holdoutEvidence?.observations.some(item => item.result === 'fail')
    || report.acceptance === 'failed' || (options['require-acceptance'] && report.acceptance !== 'passed')) process.exitCode = 1;
}

try {
  main(process.argv.slice(2));
} catch (error) {
  const code = /^EVALUATION_[A-Z_]+$/u.test(error?.message) ? error.message : 'EVALUATION_INPUT_OR_IO_FAILED';
  process.stderr.write(code + '\n');
  process.exitCode = 2;
}
