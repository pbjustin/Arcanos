import assert from 'node:assert/strict';
import { existsSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createRevisionGuard, readTestCounts, runChecks, runProcess, verdictOfChecks } from './live-validation-checks.mjs';
import { completedCheck, temporaryRepository } from './live-validation-checks-testkit.mjs';

const check = (id, extra = {}) => ({ id, runner: 'node', args: ['--test', id], cwd: 'candidate', ...extra });
const outcomes = results => results.map(({ id, status, code }) => [id, status, code ?? null]);
/** Run stand-in checks on a real repository. `effects` maps a check to what happens while it runs. */
async function runOn(repository, checks, effects = {}, extra = {}) {
  const guard = createRevisionGuard({ directory: repository.directory, commitSha: repository.head });
  const ran = [];
  const results = await runChecks({ checks, candidate: repository.directory, root: repository.directory, commitSha: repository.head, environment: process.env, guard,
    run: async (_program, args, options) => {
      const id = args[1];
      ran.push(id);
      return { ...completedCheck(args, options, { revision: repository.head }), ...await effects[id]?.(options) };
    }, ...extra });
  return { results, ran, guard };
}

test('a candidate that another revision replaces between two checks keeps no later evidence', async t => {
  const repository = temporaryRepository(t);
  const other = repository.commit({ 'source.txt': 'another revision' });
  repository.checkOut(repository.head);
  const three = [check('first'), check('second'), check('third')];
  const steady = await runOn(repository, three);
  assert.deepEqual([outcomes(steady.results).map(item => item[1]), steady.guard.unchanged()], [['PASS', 'PASS', 'PASS'], true]);

  // The first check ends on the selected commit. Before the second one starts, somebody checks out another.
  const pinned = createRevisionGuard({ directory: repository.directory, commitSha: repository.head });
  let asked = 0;
  const between = await runOn(repository, three, {}, { guard: { unchanged() {
    const answer = pinned.unchanged();
    if (++asked === 2) repository.checkOut(other);
    return answer;
  } } });
  const changed = 'LIVE_VALIDATION_CANDIDATE_CHANGED';
  assert.deepEqual(outcomes(between.results), [['first', 'PASS', null], ['second', 'NOT_RUN', changed], ['third', 'NOT_RUN', changed]]);
  assert.deepEqual(between.ran, ['first'], 'nothing runs on the other revision');

  // The same while a check runs. Its result could come from either revision.
  repository.checkOut(repository.head);
  const during = await runOn(repository, three, { second: () => { repository.checkOut(other); } });
  assert.deepEqual(outcomes(during.results), [['first', 'PASS', null], ['second', 'INVALIDATED', changed], ['third', 'NOT_RUN', changed]]);
  assert.deepEqual(verdictOfChecks(during.results), { status: 'BLOCKED', code: changed,
    checks: { passed: 1, failed: 0, blocked: 1, cancelled: 0, notRun: 1, optionalNotRun: [] } });
  // Going back does not bring the evidence back.
  repository.checkOut(repository.head);
  assert.equal(during.guard.unchanged(), false);
});

test('a detour to another revision and an uncommitted change are both noticed', async t => {
  const repository = temporaryRepository(t);
  const other = repository.commit({ 'source.txt': 'another revision' });
  repository.checkOut(repository.head);
  const invalidated = [['first', 'INVALIDATED', 'LIVE_VALIDATION_CANDIDATE_CHANGED'], ['second', 'NOT_RUN', 'LIVE_VALIDATION_CANDIDATE_CHANGED']];
  const detour = await runOn(repository, [check('first'), check('second')], { first: () => { repository.checkOut(other); repository.checkOut(repository.head); } });
  assert.deepEqual(outcomes(detour.results), invalidated, 'the checkout looks the same before and after');
  const edited = await runOn(repository, [check('first'), check('second')], { first: () => { writeFileSync(path.join(repository.directory, 'source.txt'), 'edited'); } });
  assert.deepEqual(outcomes(edited.results), invalidated);
  // A dirty checkout, and one of another commit, are refused before anything runs.
  assert.throws(() => createRevisionGuard({ directory: repository.directory, commitSha: repository.head }), { code: 'LIVE_VALIDATION_CANDIDATE_SHA_MISMATCH' });
  repository.checkOut(repository.head);
  assert.throws(() => createRevisionGuard({ directory: repository.directory, commitSha: other }), { code: 'LIVE_VALIDATION_CANDIDATE_SHA_MISMATCH' });
  // A slow answer is asked for again. A checkout that stays unreadable, or that a check refuses, is not the selected one.
  const failures = [];
  const guardWith = () => createRevisionGuard({ directory: '.', commitSha: other, readState: () => { const code = failures.shift(); if (code) throw Object.assign(new Error('unreadable'), { code }); return { head: other }; } });
  for (const [codes, unchanged] of [[['ETIMEDOUT', 'ETIMEDOUT'], true], [['ETIMEDOUT', 'ETIMEDOUT', 'ETIMEDOUT'], false], [['LIVE_VALIDATION_TRUSTED_CHECKOUT_INVALID'], false]]) {
    const guard = guardWith();
    failures.push(...codes);
    assert.deepEqual([guard.unchanged(), guard.unchanged()], [unchanged, unchanged]);
  }
});

test('one verdict tells complete, failed, blocked, cancelled and incomplete checks apart', () => {
  const pass = { id: 'a', status: 'PASS' };
  const verdict = (...checks) => { const { status, code } = verdictOfChecks(checks); return [status, code.replace('LIVE_VALIDATION_', '')]; };
  assert.deepEqual(verdict(pass), ['PASS', 'OFFLINE_COMPLETE']);
  assert.deepEqual(verdict(pass, { id: 'b', status: 'FAILED' }), ['FAILED', 'OFFLINE_GATE_FAILED'], 'one passing check does not hide a failing one');
  assert.deepEqual(verdict(pass, { id: 'b', status: 'BLOCKED', code: 'LIVE_VALIDATION_CHECK_RAN_NO_TESTS' }), ['BLOCKED', 'OFFLINE_GATE_BLOCKED']);
  assert.deepEqual(verdict(pass, { id: 'b', status: 'CANCELLED' }), ['CANCELLED', 'CANCELLED']);
  assert.deepEqual(verdict(pass, { id: 'b', status: 'NOT_RUN', code: 'LIVE_VALIDATION_CANCELLED' }), ['CANCELLED', 'CANCELLED']);
  assert.deepEqual(verdict(pass, { id: 'b', status: 'NOT_RUN' }), ['INCOMPLETE', 'OFFLINE_INCOMPLETE']);
  assert.deepEqual(verdict(), ['INCOMPLETE', 'OFFLINE_INCOMPLETE'], 'no check at all is not a success');
  assert.deepEqual(verdict(pass, { id: 'b', status: 'SOMETHING_NEW' }), ['BLOCKED', 'OFFLINE_GATE_BLOCKED']);

  // An optional check may be absent, and then it is named. If it does run, it has to pass.
  const skipped = { id: 'other-system', status: 'NOT_RUN', optional: true, code: 'LIVE_VALIDATION_NATIVE_WINDOWS_REQUIRED' };
  assert.deepEqual(verdictOfChecks([pass, skipped]), { status: 'PASS', code: 'LIVE_VALIDATION_OFFLINE_COMPLETE', checks: { passed: 1, failed: 0, blocked: 0, cancelled: 0,
    notRun: 0, optionalNotRun: [{ id: 'other-system', code: 'LIVE_VALIDATION_NATIVE_WINDOWS_REQUIRED' }] } });
  assert.deepEqual(verdict(pass, { ...skipped, status: 'FAILED' }), ['FAILED', 'OFFLINE_GATE_FAILED']);
  assert.deepEqual(verdict(skipped), ['INCOMPLETE', 'OFFLINE_INCOMPLETE'], 'only skipped checks prove nothing');
  assert.deepEqual(verdict({ id: 'install', status: 'PASS', support: true }, skipped), ['INCOMPLETE', 'OFFLINE_INCOMPLETE'], 'and neither does a finished installation');
});

test('a check that ran no test, ran too long or belongs to another system does not pass', async t => {
  const repository = temporaryRepository(t);
  const counted = (passed, failed = 0, skipped = 0) => options => completedCheck([], options, { passed, failed, skipped });
  const { results } = await runOn(repository, [check('none', { tests: 'node' }), check('some', { tests: 'node', covers: ['tutor'] }),
    check('late', { timeoutMs: 20 }), check('elsewhere', { optional: true, skipReason: 'LIVE_VALIDATION_POSIX_RUNNER_REQUIRED' })], {
    none: counted(0, 0, 5), some: counted(7, 0, 2),
    late: options => new Promise(resolve => { options.signal.addEventListener('abort', () => resolve({ status: 'FAILED', cancelled: true }), { once: true }); }) });
  assert.deepEqual(outcomes(results), [['none', 'BLOCKED', 'LIVE_VALIDATION_CHECK_RAN_NO_TESTS'], ['some', 'PASS', null],
    ['late', 'FAILED', 'LIVE_VALIDATION_CHECK_TIMEOUT'], ['elsewhere', 'NOT_RUN', 'LIVE_VALIDATION_POSIX_RUNNER_REQUIRED']]);
  assert.deepEqual([results[1].tests, results[1].covers, results[3].optional], [{ passed: 7, failed: 0, skipped: 2 }, ['tutor'], true]);
  assert.ok(results.every(result => !('output' in result)), 'the output itself never reaches a report');
});

test('a cancellation stops the running check, starts no other and leaves no scratch directory', { timeout: 20_000 }, async t => {
  const repository = temporaryRepository(t);
  const abort = new AbortController();
  const scratches = [];
  const { results } = await runOn(repository, [check('running'), check('waiting')], { running: options => {
    scratches.push(options.env.HOME);
    setTimeout(() => abort.abort(), 100);
    return runProcess(process.execPath, ['-e', 'setTimeout(() => {}, 15000)'], options);
  } }, { signal: abort.signal });
  assert.deepEqual(outcomes(results), [['running', 'CANCELLED', null], ['waiting', 'NOT_RUN', 'LIVE_VALIDATION_CANCELLED']]);
  assert.equal(verdictOfChecks(results).status, 'CANCELLED');
  assert.deepEqual(scratches.map(directory => existsSync(directory)), [false]);
});

test('a command that something else ends has failed, because nobody cancelled it', async t => {
  const repository = temporaryRepository(t);
  const { results } = await runOn(repository, [check('killed')], { killed: options => runProcess(process.execPath, ['-e', 'process.kill(process.pid, "SIGKILL")'], options) });
  assert.deepEqual([results[0].status, results[0].cancelled, verdictOfChecks(results).status], ['FAILED', false, 'FAILED']);
});

test('a check sees an empty home, no credential and only the services that it asked for', async t => {
  const repository = temporaryRepository(t);
  const seen = {};
  const watch = name => ({ env }) => { seen[name] = { env, entries: readdirSync(env.HOME) }; };
  await runOn(repository, [check('plain'), check('database', { needs: ['postgres'], env: { SETTING: 'on' } })], { plain: watch('plain'), database: watch('database') }, {
    environment: { ...process.env, OPENAI_API_KEY: 'filtered', DATABASE_URL: 'filtered', RAILWAY_TOKEN: 'filtered', GITHUB_TOKEN: 'filtered', NODE_OPTIONS: 'filtered' },
    resourceEnvironment: ({ needs }) => needs?.includes('postgres') ? { TEST_DATABASE_URL: 'loopback' } : {} });
  for (const { env, entries } of Object.values(seen)) {
    assert.deepEqual(entries, []);
    assert.equal(path.dirname(env.HOME), realpathSync(tmpdir()));
    assert.deepEqual([env.USERPROFILE, env.APPDATA, env.TEMP], [env.HOME, env.HOME, env.HOME]);
    assert.ok(Object.values(env).every(value => value !== 'filtered'));
  }
  assert.deepEqual([seen.plain.env.TEST_DATABASE_URL, seen.plain.env.SETTING, seen.database.env.TEST_DATABASE_URL, seen.database.env.SETTING], [undefined, undefined, 'loopback', 'on']);
});

test('a Python check starts the interpreter that was looked at, and otherwise the one that the operator named', async t => {
  const repository = temporaryRepository(t);
  const started = [];
  const guard = createRevisionGuard({ directory: repository.directory, commitSha: repository.head });
  const start = extra => runChecks({ checks: [check('python-tests', { runner: 'python', needs: ['python-daemon'] })], candidate: repository.directory, root: repository.directory, commitSha: repository.head, guard,
    environment: { ...process.env, ARCANOS_VALIDATION_PYTHON: 'named' }, run: async program => { started.push(program); return { status: 'PASS' }; }, ...extra });
  await start({ resourceEnvironment: () => ({ PYTHON_EXECUTABLE: 'looked-at' }), windowsPython: 'option' });
  await start({ windowsPython: 'option' });
  await start({});
  assert.deepEqual(started, ['looked-at', 'option', 'named']);
});

test('test counts come from what each runner prints', t => {
  const directory = temporaryRepository(t).directory;
  const reportFile = path.join(directory, 'jest.json');
  writeFileSync(reportFile, JSON.stringify({ numPassedTests: 5, numFailedTests: 1, numRuntimeErrorTestSuites: 1, numPendingTests: 2, numTodoTests: 1, numTotalTestSuites: 3 }));
  assert.deepEqual(readTestCounts('jest', { reportFile }), { passed: 5, failed: 2, skipped: 3, files: 3 }, 'a suite that could not start counts as a failure');
  rmSync(reportFile);
  assert.deepEqual(readTestCounts('jest', { reportFile }), { passed: 0, failed: 0, skipped: 0 });
  assert.deepEqual(readTestCounts('node', { output: '\u2139 tests 9\n\u2139 pass 6\n\u2139 fail 1\n\u2139 skipped 2\n\u2139 todo 0\n' }), { passed: 6, failed: 1, skipped: 2 });
  assert.deepEqual(readTestCounts('pytest', { output: 'collected 9 items\n\n=== 1 failed, 6 passed, 2 skipped, 1 warning in 0.42s ===\n' }), { passed: 6, failed: 1, skipped: 2 });
  assert.deepEqual(readTestCounts('pytest', { output: 'no tests ran in 0.01s' }), { passed: 0, failed: 0, skipped: 0 });
});

test('successful processes cannot overrule failed tests or execution errors', async () => {
  const node = 'ℹ tests 2\nℹ suites 0\nℹ pass 1\nℹ fail 1\nℹ cancelled 0\nℹ skipped 0\nℹ todo 0\n';
  const jest = { numPassedTests: 1, numFailedTests: 0, numRuntimeErrorTestSuites: 1, numPendingTests: 0, numTodoTests: 0,
    numTotalTestSuites: 2, numFailedTestSuites: 1, numPassedTestSuites: 1, numPendingTestSuites: 0, numTotalTests: 1, success: false };
  for (const [tests, output] of [['node', node], ['node', node.replace('fail 1\nℹ cancelled 0', 'fail 0\nℹ cancelled 1')],
    ['pytest', '1 passed, 1 error in 0.25s'], ['pytest', '1 failed, 2 passed in 0.10s'], ['jest', jest]]) {
    const script = tests === 'jest'
      ? "require('node:fs').writeFileSync(process.argv.find(arg => arg.startsWith('--outputFile=')).slice(13), " + JSON.stringify(JSON.stringify(output)) + ')'
      : 'console.log(' + JSON.stringify(output) + ')';
    const results = await runChecks({ checks: [check(tests, { tests, args: ['-e', script, '--'] })],
      candidate: process.cwd(), environment: process.env });
    assert.deepEqual([results[0].exitCode, results[0].status, verdictOfChecks(results).status], [0, 'FAILED', 'FAILED'], tests);
    assert.ok(results[0].tests.failed > 0);
    assert.equal(verdictOfChecks([{ ...results[0], status: 'PASS', code: undefined }]).status, 'FAILED', 'aggregate rechecks counters');
  }
});

test('only valid, consistent runner summaries and a successful exit establish a pass', async () => {
  const node = '# tests 3\n# suites 0\n# pass 2\n# fail 0\n# cancelled 0\n# skipped 1\n# todo 0\n';
  const jest = { numPassedTests: 2, numFailedTests: 0, numRuntimeErrorTestSuites: 0, numPendingTests: 1, numTodoTests: 0,
    numTotalTestSuites: 1, numFailedTestSuites: 0, numPassedTestSuites: 1, numPendingTestSuites: 0, numTotalTests: 3, success: true };
  async function outcome(tests, evidence, overrides = {}) {
    const [result] = await runChecks({ checks: [check('summary', { tests })], candidate: process.cwd(), environment: process.env,
      run: async (_exe, args) => {
        const file = args.find(arg => arg.startsWith('--outputFile='));
        if (file && evidence) writeFileSync(file.slice('--outputFile='.length), JSON.stringify(evidence));
        return { status: 'PASS', exitCode: 0, output: typeof evidence === 'string' ? evidence : '', ...overrides };
      } });
    assert.equal('output' in result, false);
    assert.equal(verdictOfChecks([result]).status, result.status);
    return result.status;
  }
  for (const [tests, evidence] of [['node', node], ['jest', jest], ['pytest', '=== 2 passed, 1 skipped, 1 warning in 0.20s ==='], [undefined, 'built']]) {
    assert.equal(await outcome(tests, evidence), 'PASS', tests);
    for (const processResult of [{ exitCode: 1 }, { exitCode: null }, { killedBy: 'SIGKILL' }, { cancelled: true }]) {
      assert.notEqual(await outcome(tests, evidence, processResult), 'PASS');
    }
  }
  const details = [{ status: 'focused', assertionResults: [{ status: 'passed' }, { status: 'passed' }, { status: 'pending' }] }];
  assert.equal(await outcome('jest', { ...jest, testResults: details }), 'PASS');
  assert.equal(await outcome('pytest', 'collected 3 items / 1 deselected / 2 selected\n2 passed, 1 deselected in 0.25s'), 'PASS');
  for (const bad of ['collected 0 items\n1 passed in 0.25s', 'collected 3 items\n1 passed, 1 skipped in 0.2s']) {
    assert.notEqual(await outcome('pytest', bad), 'PASS', bad);
  }
  for (const bad of [{ numPassedTestSuites: 5, numTotalTestSuites: 5 }, { testResults: [] }, { testResults: null },
    { testResults: [{ ...details[0], status: 'failed' }] }, { testResults: [{ ...details[0], testExecError: {} }] },
    { testResults: [{ status: 'passed', assertionResults: [{ status: 'failed' }] }] },
    { testResults: [{ status: 'passed', assertionResults: [{ status: 'passed' }] }] }]) {
    assert.notEqual(await outcome('jest', { ...jest, ...bad }), 'PASS', JSON.stringify(bad));
  }
  for (const bad of ['', '# pass 1', node.replace('# fail 0\n', ''), node.replace('fail 0', 'fail -1'),
    node.replace('skipped 1', 'skipped 1.5'), node.replace('tests 3', 'tests 4'), node + '# fail 0', node.replace('pass 2', 'pass 9007199254740992')]) {
    assert.notEqual(await outcome('node', bad), 'PASS', bad);
  }
  for (const bad of ['', 'no tests ran in 0.01s', '-1 passed', '1.5 passed', '2 passed, -1 failed', '2 passed, NaN errors',
    '2 passed, 1.5 skipped', '2 passed, 0 failed, 1 failed', '1 failed in 0.1s\n2 passed', '2 passed in 0.2s, 1 failed', '9007199254740992 passed']) {
    assert.notEqual(await outcome('pytest', bad + ' in 0.25s'), 'PASS', bad);
  }
  for (const change of [{ numPassedTests: '2' }, { numFailedTests: null }, { numRuntimeErrorTestSuites: undefined },
    { numFailedTests: -1, numRuntimeErrorTestSuites: 1 }, { numPendingTests: -1, numTodoTests: 1 }, { numPendingTests: 0.5 },
    { numTotalTestSuites: 0 }, { numTotalTests: 1 }, { numFailedTestSuites: 1 }, { success: false }, { wasInterrupted: true }]) {
    assert.notEqual(await outcome('jest', { ...jest, ...change }), 'PASS', JSON.stringify(change));
  }
  assert.notEqual(await outcome('jest'), 'PASS');
  assert.equal(verdictOfChecks([{ status: 'PASS', tests: { passed: 1, failed: 0, skipped: 0 } }]).status, 'BLOCKED', 'missing exit evidence');
});

test('backend evaluation counts must be integers and execution errors cannot be hidden by completed status', async () => {
  const evaluate = async changes => {
    const observation = { revision: 'pinned', evidenceMode: 'provider-free', acceptance: 'incomplete',
      runner: { status: 'completed', selectedTests: 1, observedTests: 1, failedTests: 0, errors: [], ...changes } };
    const results = await runChecks({ checks: [check('backend', { evidence: 'backend-evaluation' })], candidate: process.cwd(),
      commitSha: 'pinned', environment: process.env, run: async () => ({ status: 'PASS', exitCode: 0, observation }) });
    return verdictOfChecks(results).status;
  };
  assert.equal(await evaluate({}), 'PASS');
  for (const changes of [{ selectedTests: undefined, observedTests: undefined }, { selectedTests: '1', observedTests: '1' },
    { selectedTests: 1.5, observedTests: 1.5 }, { errors: ['runner error'] }, { errors: false }, { failedTests: 1 }]) {
    assert.equal(await evaluate(changes), 'BLOCKED');
  }
});
