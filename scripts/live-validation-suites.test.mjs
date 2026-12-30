import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { jestWorkers, selectSuites, serviceEnvironment, SUITE_CHECKS, SUITE_DATABASE_NAME, SUITE_MIGRATION_DATABASE_NAME, SUITES } from './live-validation-suites.mjs';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const { scripts } = JSON.parse(readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
const testFiles = ['tests', 'packages/cli/__tests__'].flatMap(directory => readdirSync(path.join(ROOT, directory), { recursive: true })
  .map(name => directory + '/' + name.replaceAll('\\', '/'))).filter(name => /\.test\.[jt]s$/u.test(name));
const checks = Object.values(SUITE_CHECKS);
const patternOf = check => check.args.find(arg => arg.startsWith('--testPathPatterns='))?.slice('--testPathPatterns='.length);
/** The files that a check really selects. Jest compares the pattern with the path below the repository, ignoring case. */
const filesOf = id => testFiles.filter(name => new RegExp(patternOf(SUITE_CHECKS[id]), 'iu').test(name));
const modules = Object.values(SUITES).filter(suite => suite.modules.length > 0);

test('every check is an existing command of the repository, or a file next to the catalog', () => {
  for (const { id, runner, args, tests } of checks) {
    if (runner === 'npm') assert.ok(args[0] === 'run' ? Object.hasOwn(scripts, args[1]) : args[0] === 'ci', `${id} names an npm script that does not exist`);
    for (const arg of args.filter(value => /\.m?js$/u.test(value))) assert.ok(existsSync(path.resolve(ROOT, arg)), `${id} names a missing file: ${arg}`);
    if (runner === 'node' && tests === 'jest') assert.ok(patternOf(SUITE_CHECKS[id]) || id === 'unit', `${id} selects no tests`);
  }
  // The engine appends its own options after "--", so an npm script with Jest has to end with the Jest command.
  for (const { args } of checks.filter(check => check.runner === 'npm' && check.tests === 'jest')) assert.match(scripts[args[1]].split('&&').at(-1), /run-jest\.mjs/u);
});

test('IaC suites cannot skip missing candidate settings or claim parity from an older checkout', t => {
  for (const name of ['config', 'maintenance']) assert.ok(SUITES[name].checks.includes('config-iac'));
  assert.deepEqual(SUITE_CHECKS['config-iac'].args, ['run', 'test:railway:iac']);
  for (const name of ['startup', 'recovery', 'integration']) assert.ok(SUITES[name].checks.includes('startup-production'));
  const cwd = mkdtempSync(path.join(tmpdir(), 'arcanos-before-iac-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  mkdirSync(path.join(cwd, 'dist'));
  writeFileSync(path.join(cwd, 'dist/start-server.js'), '');
  const result = spawnSync(process.execPath, SUITE_CHECKS['startup-production'].args, {
    cwd, encoding: 'utf8', env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot },
  });
  assert.equal(result.status, 1);
  assert.match(result.stdout + result.stderr, /Missing candidate IaC settings/u);
});

test('every pattern selects tests, and every check belongs to a suite', () => {
  for (const { id } of checks.filter(patternOf)) assert.ok(filesOf(id).length > 0, `${id} selects nothing`);
  assert.deepEqual(checks.map(check => check.id).filter(id => !Object.values(SUITES).some(suite => suite.checks.includes(id))), []);
  for (const suite of Object.values(SUITES)) assert.ok(suite.checks.length > 0 && suite.checks.every(id => Object.hasOwn(SUITE_CHECKS, id)), suite.id);
});

test('no check asks for a provider or carries a credential', () => {
  const text = JSON.stringify([SUITES, SUITE_CHECKS]);
  assert.doesNotMatch(text, /api[_-]?key|token|openai\.com|anthropic|--authorize|--execute|--live/iu);
  assert.deepEqual([...new Set(checks.flatMap(check => check.network ?? []))].sort(), ['eldenring.wiki.fextralife.com', 'registry.npmjs.org', 'www.poewiki.net']);
});

test('a module suite holds dedicated tests of that module only', () => {
  assert.deepEqual([...new Set(modules.flatMap(suite => suite.modules))].sort(), ['booker', 'clear', 'core', 'daemon', 'gaming', 'trinity', 'tutor']);
  for (const suite of modules) {
    for (const id of suite.checks) {
      assert.deepEqual([...SUITE_CHECKS[id].covers], [...suite.modules], `${suite.id} contains ${id}, which does not belong to it alone`);
      // The shared backend evaluation says nothing about one module.
      assert.doesNotMatch(JSON.stringify(SUITE_CHECKS[id].args), /evaluation/u);
    }
  }
  for (const [module, name] of Object.entries({ booker: /backstage|booker/u, tutor: /tutor/u, gaming: /gaming/u, clear: /clear/u, trinity: /trinity/u, core: /core/u, daemon: /daemon/u })) {
    assert.deepEqual(filesOf(module === 'daemon' ? 'daemon-http-tests' : module + '-tests').filter(file => !name.test(file)), [], module);
  }
  // Nothing else may claim to cover a module.
  assert.deepEqual(checks.filter(check => check.covers && !modules.some(suite => suite.checks.includes(check.id))), []);
});

test('a module suite without "-database" needs no service', () => {
  const services = ['postgres', 'postgres-sessions', 'redis'];
  for (const suite of Object.values(SUITES).filter(item => item.level === 1)) {
    assert.deepEqual([...selectSuites([suite.id]).needs].filter(need => services.includes(need)), [], suite.id);
  }
  for (const id of ['core', 'daemon', 'gaming', 'booker']) assert.ok(selectSuites([id + '-database']).needs.has('postgres'));
  assert.deepEqual([...selectSuites(['docs']).needs], []);
  assert.deepEqual([...selectSuites(['lint']).needs], ['install', 'packages']);
});

test('the database suite runs every PostgreSQL suite of CI, each once', () => {
  const ci = scripts['test:postgres-fencing'].split(' ').filter(word => word.startsWith('tests/'));
  const databaseChecks = SUITES.database.checks;
  for (const file of ci) assert.equal(databaseChecks.filter(id => filesOf(id).includes(file)).length, 1, file);
  // Whoever adds a suite below tests/integration has to give it a place. Swift and Redis are not available to this suite.
  const elsewhere = ['tests/integration/ios-device-gateway.e2e.integration.test.ts', ...filesOf('redis-admission')];
  const placed = databaseChecks.flatMap(filesOf);
  assert.deepEqual(testFiles.filter(file => file.startsWith('tests/integration/') && !placed.includes(file)).sort(), elsewhere.sort());
  assert.ok(SUITES.database.checks.every(id => SUITES.integration.checks.includes(id)));
  // A hosted run has one server for everything, and the session suite leaves tables there that the job suites do not expect.
  const order = Object.keys(SUITE_CHECKS);
  assert.equal(databaseChecks.toSorted((left, right) => order.indexOf(left) - order.indexOf(right)).at(-1), 'database-sessions');
});

test('the unit suite leaves out exactly the files that run on their own', () => {
  const left = SUITE_CHECKS.unit.args.filter(arg => arg.startsWith('--testPathIgnorePatterns=')).map(arg => arg.split('=')[1]);
  assert.deepEqual(testFiles.filter(file => left.some(name => file.startsWith(name))), filesOf('unit-posix'));
  assert.equal(filesOf('unit-posix').length, left.length);
});

test('what a system cannot do is named there and not claimed', () => {
  const on = (id, platform) => selectSuites([id], { platform }).checks;
  const posix = on('unit', 'win32').find(check => check.id === 'unit-posix');
  assert.deepEqual([posix.optional, posix.skipReason, [...posix.needs]], [true, 'LIVE_VALIDATION_POSIX_RUNNER_REQUIRED', []]);
  assert.equal(on('unit', 'linux').find(check => check.id === 'unit-posix').skipReason, undefined);
  assert.equal(on('daemon', 'linux').find(check => check.id === 'daemon-tests').skipReason, 'LIVE_VALIDATION_NATIVE_WINDOWS_REQUIRED');
  assert.equal(on('daemon', 'win32').find(check => check.id === 'daemon-tests').skipReason, undefined);
  // A plan can be made on another system than the one that carries it out.
  for (const id of Object.keys(SUITES)) {
    const [windows, linux] = ['win32', 'linux'].map(platform => selectSuites([id], { platform }));
    assert.deepEqual(windows.checks.map(check => check.id), linux.checks.map(check => check.id));
    assert.deepEqual([...windows.needs], [...linux.needs]);
  }
});

test('the audit command fails for a finding and for a report that is not complete', t => {
  const directory = mkdtempSync(path.join(tmpdir(), 'arcanos-audit-test-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  mkdirSync(path.join(directory, 'scripts'));
  writeFileSync(path.join(directory, 'package.json'), '{"type":"module"}');
  copyFileSync(path.join(ROOT, 'scripts/check-npm-audit.js'), path.join(directory, 'scripts/check-npm-audit.js'));
  const counts = { info: 0, low: 0, moderate: 0, high: 0, critical: 0, total: 0 };
  const audit = report => {
    // A stand-in for npm. The real one also ends with 1 when it has found something.
    writeFileSync(path.join(directory, 'npm-cli.js'), `console.log(process.argv.slice(2).join(' ') === 'audit --omit=dev --json' ? ${JSON.stringify(report)} : 'unexpected'); process.exitCode = 1;`);
    return spawnSync(process.execPath, [path.join(ROOT, 'scripts/live-validation-npm-audit.mjs')], { cwd: directory, encoding: 'utf8', env: { ...process.env, npm_execpath: path.join(directory, 'npm-cli.js') } }).status;
  };
  assert.equal(audit(JSON.stringify({ auditReportVersion: 2, vulnerabilities: {}, metadata: { vulnerabilities: counts } })), 0);
  assert.equal(audit(JSON.stringify({ auditReportVersion: 2, vulnerabilities: { bad: { name: 'bad', severity: 'low', via: [], effects: [], range: '*', nodes: [], fixAvailable: false } },
    metadata: { vulnerabilities: { ...counts, low: 1, total: 1 } } })), 1);
  for (const broken of ['', 'no answer', '{"error":{"code":"ENOTFOUND"}}']) assert.equal(audit(broken), 1);
});

test('several suites run each check once, in catalog order, and build once', () => {
  const order = Object.keys(SUITE_CHECKS);
  const { checks: selected, needs, level, modules: covered } = selectSuites(['booker-database', 'maintenance', 'booker']);
  const ids = selected.map(check => check.id);
  assert.equal(new Set(ids).size, ids.length);
  assert.deepEqual(ids, order.filter(id => ids.includes(id)));
  assert.deepEqual([level, covered], [2, ['booker']]);
  assert.deepEqual([needs.has('build'), needs.has('packages'), needs.has('install')], [false, false, true]);
  assert.ok(selected.every(check => !check.needs.includes('build')));
  assert.ok(order.indexOf('build') < order.findIndex(id => SUITE_CHECKS[id].needs.includes('build')));
  assert.ok(selectSuites(['startup-fast']).needs.has('build'));
  for (const bad of [[], ['nothing'], ['toString'], ['docs', '__proto__'], undefined]) assert.throws(() => selectSuites(bad), { code: 'LIVE_VALIDATION_SUITE_UNKNOWN' });
});

test('Jest gets as many workers as the memory really allows', () => {
  const gibibyte = 2 ** 30;
  assert.deepEqual([[0, 8], [2, 2], [4, 2], [5, 20], [8, 20], [32, 20], [32, 1]].map(([memory, processors]) => jestWorkers(memory * gibibyte, processors)), [1, 1, 2, 3, 4, 4, 1]);
  for (const check of checks.filter(item => item.tests === 'jest' && item.runner === 'node' && !item.args.includes('--runInBand'))) assert.match(check.env.JEST_MAX_WORKERS, /^[1-4]$/u, check.id);
});

test('a check gets the address of a service only if it needs that service', () => {
  const urls = { postgres: `postgresql://someone:word@127.0.0.1:5001/${SUITE_DATABASE_NAME}`, sessions: `postgresql://someone:word@127.0.0.1:5002/${SUITE_DATABASE_NAME}`,
    redis: 'redis://127.0.0.1:5003', python: '/somewhere/python' };
  const of = (...needs) => serviceEnvironment({ needs }, urls);
  assert.deepEqual(of('install', 'build'), {});
  assert.deepEqual(serviceEnvironment({ needs: ['postgres', 'redis', 'python'] }, {}), {});
  assert.deepEqual(of('python'), { PYTHON_EXECUTABLE: '/somewhere/python', PYTHON: '/somewhere/python' });
  assert.doesNotMatch(JSON.stringify(of('redis')), /5001|5002|DATABASE/u);
  assert.doesNotMatch(JSON.stringify(of('postgres')), /5002|5003/u);
  assert.deepEqual(Object.keys(of('postgres-sessions')).sort(), ['ARCANOS_POSTGRES_TESTS_REQUIRE_DATABASE', 'SESSION_SYSTEM_TEST_DATABASE_URL', 'WORKER_RUNTIME_STARTUP_TEST_DATABASE_URL']);
  assert.equal(new URL(of('postgres').ACTION_PLAN_EXECUTION_MIGRATION_DATABASE_URL).pathname, '/' + SUITE_MIGRATION_DATABASE_NAME);
  // Each address that a PostgreSQL suite reads is supplied by one of the two servers.
  const supplied = Object.keys({ ...of('postgres'), ...of('postgres-sessions') });
  const read = new Set(SUITES.database.checks.flatMap(filesOf).flatMap(file => readFileSync(path.join(ROOT, file), 'utf8').match(/[A-Z0-9_]+_TEST_DATABASE_URL/gu) ?? []));
  assert.deepEqual([...read].filter(name => !supplied.includes(name)), []);
});
