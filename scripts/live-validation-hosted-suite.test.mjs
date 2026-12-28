import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { connect, createServer } from 'node:net';
import path from 'node:path';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { temporaryRepository } from './live-validation-checks-testkit.mjs';
import { defineHostedProfile, HOSTED_PLATFORM_CAPS } from './live-validation-hosted-contract.mjs';
import { evaluateHostedSuite, HOSTED_SUITE_DEFINITIONS, openServiceRelay, projectSuiteReceipt, renewDatabases, startHostedSuiteClient, suiteEnvironment } from './live-validation-hosted-suite.mjs';
import { defer, scratch, TREE_SHA } from './live-validation-hosted-testkit.mjs';
import { selectSuites, SUITE_DATABASE_NAME, SUITE_MIGRATION_DATABASE_NAME, SUITES } from './live-validation-suites.mjs';

const refused = code => ({ code });
const WINDOWS = process.platform === 'win32';
const definitionOf = suite => HOSTED_SUITE_DEFINITIONS.find(item => item.suite === suite);
const docs = defineHostedProfile(definitionOf('docs')); const docsChecks = selectSuites(['docs']).checks;

test('every hosted suite of the catalog becomes a closed profile that can neither ask nor spend', () => {
  assert.deepEqual(HOSTED_SUITE_DEFINITIONS.map(item => item.suite), Object.values(SUITES).filter(item => item.hosted).map(item => item.id));
  for (const definition of HOSTED_SUITE_DEFINITIONS) {
    const profile = defineHostedProfile(definition); const { checks, needs } = selectSuites([profile.suite]);
    assert.deepEqual([profile.id, profile.modes, profile.fixture.units.length, profile.ingress.routes.length, profile.limits.maxRequests, profile.limits.maxSpendMicroUsd], ['suite-' + profile.suite, ['rehearsal'], 0, 0, 0, 0]);
    assert.deepEqual([profile.infrastructure.postgres !== null, profile.infrastructure.redis !== null, profile.infrastructure.workers], [needs.has('postgres') || needs.has('postgres-sessions'), needs.has('redis'), 0], profile.id);
    assert.ok(profile.limits.durationMs <= HOSTED_PLATFORM_CAPS.durationMs);
    // The container is Linux without a desktop. A check for native Windows would only be skipped there.
    assert.ok(checks.every(check => !check.nativeWindows), `${profile.id} has a check that the container cannot run`);
  }
});

const passed = checks => checks.map(({ id }) => ({ id, status: 'PASS', exitCode: 0, elapsedMs: 10, evidenceSha256: 'e'.repeat(64) }));
test('a receipt keeps states, counters and digests, and none of the text that a command printed', () => {
  const printed = 'printed by a command'; const commitSha = 'a'.repeat(40);
  const receipt = projectSuiteReceipt({ commitSha, treeSha: printed, unchanged: 'yes', platform: printed, preparedMs: printed, output: printed, checks: [{ id: 'docs-consistency', status: 'PASS', exitCode: 0, elapsedMs: 5, evidenceSha256: 'e'.repeat(64), output: printed,
    tests: { passed: 3, failed: 0, skipped: 1, files: printed, names: [printed] }, covers: ['core', printed], optional: true }, { id: printed, status: printed, code: printed, exitCode: printed, elapsedMs: -1, evidenceSha256: printed, killedBy: printed }, { id: 'type-check', status: 'FAILED', killedBy: 'SIGKILL' }] });
  assert.ok(!JSON.stringify(receipt).includes(printed));
  assert.deepEqual([receipt.commitSha, receipt.treeSha, receipt.unchanged, receipt.platform], [commitSha, null, false, null]);
  assert.deepEqual(receipt.checks[0], { id: 'docs-consistency', status: 'PASS', optional: true, covers: ['core'], exitCode: 0, elapsedMs: 5, evidenceSha256: 'e'.repeat(64), tests: { passed: 3, failed: 0, skipped: 1, files: null } });
  assert.deepEqual([receipt.checks[1].status, receipt.checks[1].code, receipt.checks[1].killedBy], ['BLOCKED', null, null], 'an unknown state is never a passed one');
  assert.deepEqual([receipt.checks[2].status, receipt.checks[2].killedBy, Object.hasOwn(receipt.checks[0], 'killedBy')], ['FAILED', 'SIGKILL', false]);
  for (const value of [null, 'PASS', {}, { checks: Array(65).fill({}) }]) assert.throws(() => projectSuiteReceipt(value), refused('LIVE_VALIDATION_HOSTED_SUITE_FAILED'));
});

test('the verdict needs every check of the catalog, the exact commit, and a run without any provider request', () => {
  const commitSha = 'a'.repeat(40);
  const complete = () => ({ commitSha, identity: { candidate: { treeSha: TREE_SHA } }, client: { commitSha, treeSha: TREE_SHA, unchanged: true, checks: passed(docsChecks) }, candidate: { exited: null },
    usage: { submissions: 0, refusals: {} }, finalUsage: { requests: 0, committedMicroUsd: 0 }, boundaries: { beforeAdmission: 401, unknownCredential: 401, unlistedRoute: 404 } });
  const judge = change => { const summary = complete(); change(summary); const { status, criteria, failedCriteria = [] } = evaluateHostedSuite({ profile: docs, summary }); assert.deepEqual(Object.keys(criteria), [...docs.acceptance.criteria]); return [status, failedCriteria]; };
  assert.deepEqual(judge(() => {}), ['PASS', []]);
  const cases = [
    ['checks', s => { s.client.checks.pop(); }], ['checks', s => { s.client.checks.push(s.client.checks[0]); }], ['checks', s => { s.client.checks = []; }],
    ['checks', s => { s.client.checks[0].status = 'FAILED'; }], ['checks', s => { s.client.checks[1].status = 'NOT_RUN'; }], ['checks', s => { Object.assign(s.client.checks[1], { status: 'CANCELLED' }); }],
    ['candidate-identity', s => { s.client.unchanged = false; }], ['candidate-identity', s => { s.client.commitSha = 'b'.repeat(40); }], ['candidate-identity', s => { s.client.treeSha = 'b'.repeat(40); }], ['candidate-identity', s => { s.candidate.exited = 1; }],
    ['no-provider', s => { s.finalUsage.requests = 1; }], ['no-provider', s => { s.usage.refusals = { LIVE_VALIDATION_HOSTED_RESPONSES_NOT_IN_PROFILE: 1 }; }], ['no-provider', s => { delete s.finalUsage; }],
    ['entrance', s => { s.boundaries.unknownCredential = 200; }], ['entrance', s => { s.boundaries.unlistedRoute = 200; }]];
  for (const [criterion, change] of cases) assert.deepEqual(judge(change), ['FAILED', [criterion]], String(change));
});

test('the controller verifies process and test evidence against its own catalog, even for a declared PASS', () => {
  const profile = defineHostedProfile(definitionOf('startup-fast'));
  const checks = selectSuites([profile.suite]).checks;
  const commitSha = 'a'.repeat(40);
  const evaluate = (id, change, project = true) => {
    const receipt = { commitSha, treeSha: TREE_SHA, unchanged: true, platform: 'linux', checks: passed(checks).map((row, index) => ({
      ...row, tests: { passed: 1, failed: 0, skipped: 0, ...(checks[index].tests === 'jest' ? { files: 1 } : {}) },
      ...(row.id === id ? change : {}) })) };
    return evaluateHostedSuite({ profile, summary: { commitSha, identity: { candidate: { treeSha: TREE_SHA } },
      client: project ? projectSuiteReceipt(receipt) : receipt, candidate: { exited: null }, usage: { submissions: 0 },
      finalUsage: { requests: 0, committedMicroUsd: 0 }, boundaries: { beforeAdmission: 401, unknownCredential: 401, unlistedRoute: 404 } } });
  };
  assert.equal(evaluate().status, 'PASS');
  for (const { id, tests } of checks) {
    const valid = { passed: 1, failed: 0, skipped: 0, ...(tests === 'jest' ? { files: 1 } : {}) };
    for (const change of [{ exitCode: 1 }, { exitCode: undefined }, { killedBy: 'SIGTERM' }, { cancelled: true }, { status: 'NOT_RUN', optional: true },
      { tests: undefined }, { tests: null }, { tests: 'invalid' }, { tests: { passed: 1 } }, ...(tests === 'jest' ? [{ tests: { passed: 1, failed: 0, skipped: 0 } }] : []),
      ...[{ passed: 0 }, { failed: 1 }, { errors: 1 }, { cancelled: 1 }, { cancelled: -1 }, { total: 0 },
        { failed: -1 }, { passed: '1' }, { skipped: 0.5 }, { files: 0 }, { files: 5 }].map(counts => ({ tests: { ...valid, ...counts } }))]) {
      for (const project of [false, true]) {
        const result = evaluate(id, change, project);
        assert.equal(result.status, 'FAILED', id + JSON.stringify(change));
        assert.notEqual(result.suiteVerdict.status, 'PASS');
        assert.deepEqual(result.failedCriteria, ['checks']);
      }
    }
  }
});

/** A repository whose scripts have the names that the suite `docs` runs. */
function candidate(t, scripts = {}) {
  const command = text => `node -e "${text}" --`; // The catalog appends options of its own.
  const repository = temporaryRepository(t, { 'package.json': JSON.stringify({ name: 'candidate', version: '1.0.0', scripts: { 'docs:check': command('process.exitCode = 0'), 'docs:links': command('process.exitCode = 0'), ...Object.fromEntries(Object.entries(scripts).map(([name, text]) => [name, command(text)])) } }), 'source.txt': 'first' });
  const treeSha = repository.git('rev-parse', 'HEAD^{tree}'); const state = path.join(scratch(t), 'state'); mkdirSync(state);
  const start = (change = {}) => { const client = startHostedSuiteClient({ profile: docs, candidateSha: repository.head, treeSha, directory: repository.directory, state, ...change }); defer(t, () => client.stop()); return client; };
  return { ...repository, treeSha, state, start };
}

test('the client runs the commands of the exact commit, once, and gives them no credential of the launcher', { timeout: 120_000 }, async t => {
  const names = ['OPENAI_API_KEY', 'ARCANOS_VALIDATION_DATABASE_URL', 'NODE_OPTIONS']; const before = Object.fromEntries(names.map(name => [name, process.env[name]]));
  defer(t, () => { for (const name of names) if (before[name] === undefined) delete process.env[name]; else process.env[name] = before[name]; });
  Object.assign(process.env, { OPENAI_API_KEY: 'mock-key', ARCANOS_VALIDATION_DATABASE_URL: 'mock-address', NODE_OPTIONS: '--no-deprecation' });
  // It passes only if nothing of the launcher's environment has arrived.
  const { start, head, treeSha } = candidate(t, { 'docs:check': "process.exitCode = Object.keys(process.env).some(name => /OPENAI|VALIDATION|NODE_OPTIONS/.test(name)) ? 3 : 0" });
  const client = start(); const receipt = await client.run({ signal: AbortSignal.timeout(100_000) });
  assert.deepEqual([receipt.id, receipt.completed, receipt.suite, receipt.commitSha, receipt.treeSha, receipt.unchanged, receipt.platform], ['railway-suite', true, 'docs', head, treeSha, true, process.platform]);
  assert.deepEqual(receipt.checks.map(({ id, status, exitCode }) => [id, status, exitCode]), docsChecks.map(({ id }) => [id, 'PASS', 0]));
  await assert.rejects(client.run({}), refused('LIVE_VALIDATION_RUN_REPLAY_FORBIDDEN'));
});

test('a failing command, a changed file and another commit never look like a pass', { timeout: 120_000 }, async t => {
  const failing = await candidate(t, { 'docs:links': 'process.exitCode = 4' }).start().run({});
  assert.deepEqual(failing.checks.map(item => [item.status, item.exitCode]), [['PASS', 0], ['FAILED', 4]]);
  const changing = await candidate(t, { 'docs:check': "require('fs').writeFileSync('source.txt', 'second')" }).start().run({});
  assert.deepEqual([changing.unchanged, changing.checks.map(item => item.status)], [false, ['INVALIDATED', 'NOT_RUN']]);
  const { start } = candidate(t);
  for (const change of [{ candidateSha: 'b'.repeat(40) }, { treeSha: 'b'.repeat(40) }]) await assert.rejects(start(change).run({}), refused('LIVE_VALIDATION_CANDIDATE_SHA_MISMATCH'));
});

/** Whether a process has ended. On Linux it stays in the list until somebody has asked for its result, and in a container nobody may. */
function hasEnded(pid) {
  try { process.kill(pid, 0); } catch (error) { return error.code === 'ESRCH'; }
  return process.platform === 'linux' && /^\d+ \(.*\) [ZX]/su.test(readFileSync(`/proc/${pid}/stat`, 'utf8'));
}

test('a cancelled suite ends its running command, and says what had already run', { timeout: 120_000 }, async t => {
  const { start, state } = candidate(t, { 'docs:links': "require('fs').writeFileSync(require('path').join(process.env.HOME, '..', 'running'), String(process.pid)); setInterval(() => {}, 1000)" });
  const abort = new AbortController(); const running = start().run({ signal: abort.signal }); const mark = path.join(state, 'running');
  for (let tries = 0; !existsSync(mark); tries += 1) { assert.ok(tries < 600, 'the second command starts'); await delay(100); }
  const pid = Number(readFileSync(mark, 'utf8')); abort.abort(); const receipt = await running;
  assert.deepEqual(receipt.checks.map(item => item.status), ['PASS', 'CANCELLED']);
  assert.ok(hasEnded(pid), 'the command and everything below it has gone');
});

test('a client that is never asked has done nothing, and ends when its launcher does', { timeout: 60_000 }, async t => {
  const { start, state, directory } = candidate(t, { 'docs:check': "require('fs').writeFileSync('ran', '')" }); const client = start(); await delay(500);
  await client.stop(); assert.deepEqual([existsSync(path.join(directory, 'ran')), existsSync(path.join(state, 'work'))], [false, false]);
});

test('the image keeps files and history apart, and a suite joins them in a copy of its own', { skip: WINDOWS && 'The container is Linux.', timeout: 120_000 }, async t => {
  const { start, directory, state, head } = candidate(t, { 'docs:check': "require('fs').writeFileSync('built.txt', '')" }); const history = path.join(scratch(t), 'candidate-git');
  renameSync(path.join(directory, '.git'), history); writeFileSync(path.join(directory, 'left-by-the-build.txt'), '');
  await assert.rejects(start({ gitDirectory: history }).run({}), refused('LIVE_VALIDATION_CANDIDATE_SHA_MISMATCH'), 'a file that the commit does not have');
  execFileSync('rm', ['-r', path.join(state, 'work'), path.join(directory, 'left-by-the-build.txt')]); execFileSync('chmod', ['-R', 'a-w', directory, history]);
  try {
    const receipt = await start({ gitDirectory: history }).run({});
    assert.deepEqual([receipt.commitSha, existsSync(path.join(directory, 'built.txt')), existsSync(path.join(state, 'work/built.txt'))], [head, false, true], 'the original stays as it was measured');
    assert.equal(receipt.unchanged, false);
  } finally { execFileSync('chmod', ['-R', 'u+w', directory, history]); }
});

test('every check that needs a database starts with an empty one, and no other check touches any', () => {
  const statements = []; const address = 'postgresql://candidate:mock@candidate-postgres.railway.internal:5432/candidate';
  renewDatabases({ psql: '/bin/psql', databaseUrl: address, execute: (file, args, { env }) => { assert.deepEqual([file, args.at(-1), Object.keys(env).filter(name => /PASSWORD|TOKEN|KEY/u.test(name))], ['/bin/psql', address, []]); statements.push(args.at(-2)); } });
  assert.deepEqual(statements, [SUITE_DATABASE_NAME, SUITE_MIGRATION_DATABASE_NAME].flatMap(name => [`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`, `CREATE DATABASE "${name}"`]));
  const renewed = []; const addresses = { postgres: 'postgresql://candidate:mock@127.0.0.1:5001/x', sessions: 'postgresql://candidate:mock@127.0.0.1:5001/x', redis: 'redis://127.0.0.1:5002' };
  const { checks } = selectSuites(['recovery', 'types']); const of = (check, container) => suiteEnvironment(check, { addresses, container, renew: () => renewed.push(check.id) });
  const environments = Object.fromEntries(checks.map(check => [check.id, of(check, true)]));
  assert.deepEqual(renewed, checks.filter(check => check.needs.some(need => need.startsWith('postgres'))).map(check => check.id)); assert.ok(renewed.length > 1 && renewed.length < checks.length);
  // The container is small. This computer keeps the settings of the catalog.
  const folder = { TMPDIR: '/tmp', TMP: '/tmp', TEMP: '/tmp' };
  assert.deepEqual([environments['recovery-tests'], environments['type-check']], [{ ...folder, JEST_MAX_WORKERS: '1' }, { ...folder, NODE_OPTIONS: '--max-old-space-size=1536' }]);
  assert.deepEqual(of(checks.find(check => check.id === 'type-check'), false), {});
});

test('in a container a program around the client collects what its commands leave behind', { timeout: 60_000 }, async t => {
  const started = []; const { start } = candidate(t);
  const execute = (program, words, options) => { started.push([program, ...words]); return spawn(process.execPath, words.slice(words.indexOf(process.execPath) + 1), options); };
  const { checks } = await start({ init: '/sbin/tini', execute }).run({});
  // Without "-s" it would only do this as the first process of a container, which would then have to be root.
  assert.deepEqual([started.length, started[0].slice(0, 4), started[0].at(-1), checks.map(check => check.status)], [1, ['/sbin/tini', '-s', '--', process.execPath], 'run', ['PASS', 'PASS']]);
});

test('the relay signs in to Redis for a client that cannot, and passes nothing on without that', { timeout: 30_000 }, async t => {
  const words = []; const phrase = 'mock-phrase';
  const redis = createServer(socket => { let ready = false; socket.on('error', () => {}); socket.on('data', data => { const text = data.toString('utf8'); words.push(text);
    if (ready) socket.write('+PONG\r\n'); else if (text === `*2\r\n$4\r\nAUTH\r\n$${phrase.length}\r\n${phrase}\r\n`) { ready = true; socket.write('+OK\r\n'); } else socket.write('-WRONGPASS\r\n'); }); });
  await new Promise(resolve => { redis.listen(0, '127.0.0.1', resolve); }); defer(t, () => new Promise(resolve => { redis.close(resolve); }));
  const ask = port => new Promise(resolve => { let reply = ''; const socket = connect(port, '127.0.0.1', () => socket.write('PING\r\n')); socket.on('data', data => { reply += data; socket.end(); }); socket.on('error', () => {}); socket.on('close', () => resolve(reply)); });
  const open = async password => { const relay = await openServiceRelay({ host: '127.0.0.1', port: redis.address().port, password }); defer(t, relay.close); return relay; };
  const relay = await open(phrase);
  assert.equal(await ask(relay.port), '+PONG\r\n'); assert.equal(words.at(-1), 'PING\r\n');
  words.length = 0; assert.equal(await ask((await open('mock-other')).port), ''); assert.ok(!words.includes('PING\r\n'), 'a refused sign-in closes the connection');
  await relay.close(); await assert.rejects(new Promise((resolve, reject) => { connect(relay.port, '127.0.0.1').once('connect', resolve).once('error', reject); }), { code: 'ECONNREFUSED' });
});
