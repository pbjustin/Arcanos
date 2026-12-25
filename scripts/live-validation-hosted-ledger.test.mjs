import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { openHostedLedger } from './live-validation-hosted-ledger.mjs';
import { defer, scratch } from './live-validation-hosted-testkit.mjs';

const LIMITS = { maxSubmissions: 2, maxRequests: 3, maxSpendMicroUsd: 1_000, maxTotalTokens: 5_000, maxConcurrency: 1, durationMs: 60_000 };
const MODULE = pathToFileURL(fileURLToPath(new URL('./live-validation-hosted-ledger.mjs', import.meta.url))).href;
const run = (id, change = {}) => ({ runId: 'run-' + id, authorizationSha256: 'authorization-' + id, planSha256: 'plan-' + id, mode: 'rehearsal', limits: LIMITS, ...change });
const call = (unit, change = {}) => ({ stage: 'answer', unit, model: 'model-a', inputTokens: 100, outputTokens: 50, costMicroUsd: 200, ...change });
const refused = code => ({ code });
function open(t, options = {}) {
  const file = options.file ?? path.join(scratch(t), 'ledger.sqlite');
  const ledger = openHostedLedger({ file, bootId: 'boot', ...options });
  defer(t, () => ledger.dispose());
  return { file, ledger };
}

test('one plan, one authorization and one run identifier can each be admitted once, ever', t => {
  const { file, ledger } = open(t);
  ledger.admitRun(run('a'));
  assert.throws(() => ledger.admitRun(run('b')), refused('LIVE_VALIDATION_CONCURRENCY_LIMIT'));
  ledger.closeRun('run-a', 'CONTROLLER_CLOSED');
  for (const change of [{ runId: 'run-a' }, { authorizationSha256: 'authorization-a' }, { planSha256: 'plan-a' }]) {
    assert.throws(() => ledger.admitRun(run('c', change)), refused('LIVE_VALIDATION_RUN_REPLAY_FORBIDDEN'));
  }
  ledger.dispose();
  const again = open(t, { file, bootId: 'other' }).ledger;
  assert.throws(() => again.admitRun(run('d', { planSha256: 'plan-a' })), refused('LIVE_VALIDATION_RUN_REPLAY_FORBIDDEN'));
  assert.deepEqual(again.interrupted, []);
  assert.equal(again.snapshot('run-a').closeReason, 'CONTROLLER_CLOSED');
});

test('a restart ends the open run for good and keeps every reservation', t => {
  const { file, ledger } = open(t);
  ledger.admitRun(run('a'));
  const first = ledger.reserve('run-a', call('one'));
  ledger.settle('run-a', first, { inputTokens: 40, outputTokens: 10, costMicroUsd: 60, outcome: 'completed' });
  ledger.reserve('run-a', call('two'));
  ledger.dispose();
  const again = open(t, { file, bootId: 'after' }).ledger;
  assert.deepEqual(again.interrupted, ['run-a']);
  const state = again.snapshot('run-a');
  assert.deepEqual([state.open, state.closeReason], [false, 'GUARD_RESTARTED']);
  assert.deepEqual(state.usage, { requests: 2, inFlight: 0, uncertain: 1, committedMicroUsd: 260, settledMicroUsd: 60, committedTokens: 200 });
  for (const attempt of [() => again.reserve('run-a', call('three')), () => again.admitSubmission('run-a', { requestId: 'r', bodySha256: 'b', unit: 'u' })]) {
    assert.throws(attempt, refused('LIVE_VALIDATION_RUN_CLOSED'));
  }
  assert.throws(() => again.settle('run-a', 2, { inputTokens: 1, outputTokens: 1, costMicroUsd: 1, outcome: 'completed' }), refused('LIVE_VALIDATION_RUN_CLOSED'));
  assert.equal(again.snapshot('run-a').usage.committedMicroUsd, 260);
});

test('a killed process leaves the reservation that it had committed', { timeout: 20_000 }, async t => {
  const file = path.join(scratch(t), 'ledger.sqlite'); const script = path.join(scratch(t), 'child.mjs');
  writeFileSync(script, `import { openHostedLedger } from ${JSON.stringify(MODULE)};
    const ledger = openHostedLedger({ file: process.argv[2], bootId: 'child' });
    ledger.admitRun(${JSON.stringify(run('a'))}); ledger.reserve('run-a', ${JSON.stringify(call('one'))}); console.log('reserved'); setInterval(() => {}, 1000);`);
  const child = spawn(process.execPath, [script, file], { stdio: ['ignore', 'pipe', 'inherit'] });
  const exited = new Promise(resolve => { child.once('exit', resolve); });
  defer(t, async () => { child.kill('SIGKILL'); await exited; });
  await new Promise(resolve => { child.stdout.once('data', resolve); });
  // While that process lives, nobody else can use the allowance.
  assert.throws(() => openHostedLedger({ file, bootId: 'second' }), refused('LIVE_VALIDATION_HOSTED_LEDGER_UNAVAILABLE'));
  child.kill('SIGKILL'); await exited;
  const { ledger } = open(t, { file });
  assert.deepEqual(ledger.interrupted, ['run-a']);
  assert.equal(ledger.snapshot('run-a').usage.committedMicroUsd, 200);
});

test('each limit refuses the request that would pass it, before anything is recorded', t => {
  const cases = [
    ['LIVE_VALIDATION_HOSTED_REQUEST_LIMIT', { maxRequests: 1 }, call('two')],
    ['LIVE_VALIDATION_HOSTED_SPEND_LIMIT', {}, call('two', { costMicroUsd: 941 })],
    ['LIVE_VALIDATION_HOSTED_TOKEN_LIMIT', {}, call('two', { inputTokens: 4_950 })],
    ['LIVE_VALIDATION_REGENERATION_FORBIDDEN', {}, call('one')]
  ];
  for (const [index, [code, limits, next]] of cases.entries()) {
    const { ledger } = open(t); const id = 'run-' + index;
    ledger.admitRun(run(index, { limits: { ...LIMITS, ...limits } }));
    ledger.settle(id, ledger.reserve(id, call('one')), { inputTokens: 40, outputTokens: 20, costMicroUsd: 60, outcome: 'completed' });
    assert.throws(() => ledger.reserve(id, next), refused(code));
    assert.equal(ledger.snapshot(id).usage.requests, 1);
  }
  const { ledger } = open(t);
  ledger.admitRun(run('x'));
  ledger.reserve('run-x', call('one'));
  assert.throws(() => ledger.reserve('run-x', call('two')), refused('LIVE_VALIDATION_CONCURRENCY_LIMIT'));
  // Exactly the whole envelope is allowed. One microUSD more is not.
  ledger.abandon('run-x', 1, 'LIVE_VALIDATION_PROVIDER_FAILED');
  assert.throws(() => ledger.reserve('run-x', call('two', { costMicroUsd: 801 })), refused('LIVE_VALIDATION_HOSTED_SPEND_LIMIT'));
  assert.equal(ledger.reserve('run-x', call('two', { costMicroUsd: 800 })), 2);
});

test('a finished request cannot be settled again, refunded or priced above its reservation unnoticed', t => {
  const { ledger } = open(t);
  ledger.admitRun(run('a'));
  ledger.reserve('run-a', call('one'));
  assert.throws(() => ledger.settle('run-a', 1, { inputTokens: 100, outputTokens: 51, costMicroUsd: 202, outcome: 'completed' }), refused('LIVE_VALIDATION_HOSTED_USAGE_ABOVE_RESERVATION'));
  assert.equal(ledger.snapshot('run-a').usage.settledMicroUsd, 202, 'the reported price is kept');
  assert.throws(() => ledger.settle('run-a', 1, { inputTokens: 0, outputTokens: 0, costMicroUsd: 0, outcome: 'completed' }), refused('LIVE_VALIDATION_RUN_CLOSED'));
  ledger.abandon('run-a', 1, 'LIVE_VALIDATION_PROVIDER_FAILED');
  assert.equal(ledger.snapshot('run-a').usage.settledMicroUsd, 202);
});

test('a submission is counted once by its request, once by its content and once by its question', t => {
  const { ledger } = open(t);
  ledger.admitRun(run('a'));
  assert.equal(ledger.snapshot('run-a').unit, null);
  assert.equal(ledger.admitSubmission('run-a', { requestId: 'r1', bodySha256: 'b1', unit: 'u1' }), 1);
  for (const repeated of [{ requestId: 'r1', bodySha256: 'b2', unit: 'u2' }, { requestId: 'r2', bodySha256: 'b1', unit: 'u2' }, { requestId: 'r2', bodySha256: 'b2', unit: 'u1' }]) {
    assert.throws(() => ledger.admitSubmission('run-a', repeated), refused('LIVE_VALIDATION_HOSTED_SUBMISSION_REPEATED'));
  }
  assert.equal(ledger.admitSubmission('run-a', { requestId: 'r2', bodySha256: 'b2', unit: 'u2' }), 2);
  assert.throws(() => ledger.admitSubmission('run-a', { requestId: 'r3', bodySha256: 'b3', unit: 'u3' }), refused('LIVE_VALIDATION_HOSTED_SUBMISSION_LIMIT'));
  assert.deepEqual((({ submissions, unit }) => [submissions, unit])(ledger.snapshot('run-a')), [2, 'u2']);
});

test('the deadline closes the run and stays closed', t => {
  let time = 1_000;
  const { ledger } = open(t, { now: () => time });
  assert.deepEqual(ledger.admitRun(run('a')), { admittedAtMs: 1_000, deadlineMs: 61_000 });
  time = 60_999; ledger.reserve('run-a', call('one')); ledger.abandon('run-a', 1, 'LIVE_VALIDATION_PROVIDER_FAILED');
  time = 61_000;
  assert.throws(() => ledger.reserve('run-a', call('two')), refused('LIVE_VALIDATION_RUN_CLOSED'));
  time = 2_000; // A clock that jumps back cannot open it again.
  assert.throws(() => ledger.reserve('run-a', call('two')), refused('LIVE_VALIDATION_RUN_CLOSED'));
  assert.equal(ledger.snapshot('run-a').closeReason, 'DEADLINE');
});

test('paid runs share a lifetime allowance in which every admitted run counts in full', t => {
  const { file, ledger } = open(t);
  const paid = (id, allowanceMicroUsd) => run(id, { mode: 'paid', allowanceMicroUsd });
  for (const allowance of [undefined, 0, 999, Number.NaN]) assert.throws(() => ledger.admitRun(paid('a', allowance)), refused('LIVE_VALIDATION_HOSTED_ALLOWANCE_EXCEEDED'));
  ledger.admitRun(paid('a', 1_500));
  ledger.closeRun('run-a', 'CONTROLLER_CLOSED'); // It spent nothing, and still counts.
  ledger.dispose();
  const again = open(t, { file }).ledger;
  assert.throws(() => again.admitRun(paid('b', 1_999)), refused('LIVE_VALIDATION_HOSTED_ALLOWANCE_EXCEEDED'));
  again.admitRun(paid('b', 2_000));
  assert.deepEqual(again.paidCommitments(), { runs: 2, committedMicroUsd: 2_000 });
});

test('the file itself refuses to delete, reopen or rewrite what it holds', t => {
  const { file, ledger } = open(t);
  ledger.admitRun(run('a')); ledger.reserve('run-a', call('one')); ledger.abandon('run-a', 1, 'LIVE_VALIDATION_PROVIDER_FAILED'); ledger.closeRun('run-a', 'DEADLINE');
  ledger.admitRun(run('b')); ledger.closeRun('run-b', 'DEADLINE'); ledger.dispose(); // It asked nothing, so no other table refers to it.
  const db = new DatabaseSync(file); defer(t, () => db.close());
  for (const statement of ['DELETE FROM runs', "DELETE FROM runs WHERE run_id = 'run-b'", "UPDATE runs SET open = 1, closed_at = NULL, close_reason = NULL", 'UPDATE runs SET max_spend = 9000000', 'DELETE FROM requests', "UPDATE requests SET state = 'settled', cost = 0"]) {
    assert.throws(() => db.exec(statement), statement);
  }
});

test('an unreadable ledger blocks the guard instead of starting an empty one', t => {
  const file = path.join(scratch(t), 'ledger.sqlite');
  writeFileSync(file, 'not a database '.repeat(200));
  assert.throws(() => openHostedLedger({ file, bootId: 'boot' }), refused('LIVE_VALIDATION_HOSTED_LEDGER_UNAVAILABLE'));
  assert.throws(() => openHostedLedger({ file: path.join(scratch(t), 'missing', 'ledger.sqlite'), bootId: 'boot' }));
});

test('separate processes that admit the same plan at once get exactly one run', { timeout: 30_000 }, t => {
  const file = path.join(scratch(t), 'ledger.sqlite'); const script = path.join(scratch(t), 'race.mjs');
  writeFileSync(script, `import { openHostedLedger } from ${JSON.stringify(MODULE)};
    try { const ledger = openHostedLedger({ file: process.argv[2], bootId: process.pid + '' }); ledger.admitRun({ ...${JSON.stringify(run('a'))}, runId: 'run-' + process.pid }); console.log('ADMITTED'); ledger.dispose(); }
    catch (error) { console.log(error.code); }`);
  const starts = Array.from({ length: 6 }, () => new Promise(resolve => {
    const child = spawn(process.execPath, [script, file], { stdio: ['ignore', 'pipe', 'ignore'] }); let text = '';
    child.stdout.on('data', chunk => { text += chunk; }); child.once('close', () => resolve(text.trim()));
  }));
  return Promise.all(starts).then(results => {
    assert.equal(results.filter(result => result === 'ADMITTED').length, 1, results.join());
    assert.ok(results.every(result => ['ADMITTED', 'LIVE_VALIDATION_RUN_REPLAY_FORBIDDEN', 'LIVE_VALIDATION_HOSTED_LEDGER_UNAVAILABLE', 'LIVE_VALIDATION_CONCURRENCY_LIMIT'].includes(result)), results.join());
    assert.equal(spawnSync(process.execPath, [script, file], { encoding: 'utf8' }).stdout.trim(), 'LIVE_VALIDATION_RUN_REPLAY_FORBIDDEN');
  });
});
