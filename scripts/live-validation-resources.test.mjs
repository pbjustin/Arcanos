import assert from 'node:assert/strict';
import childProcess from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { connect, createServer } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { HOSTED_SERVICE_IMAGES } from './live-validation-hosted-target.mjs';
import { findContainerEngine, startValidationResources, VALIDATION_IMAGES } from './live-validation-resources.mjs';
import { SUITE_DATABASE_NAME, SUITE_MIGRATION_DATABASE_NAME } from './live-validation-suites.mjs';

const UNAVAILABLE = 'LIVE_VALIDATION_RESOURCE_UNAVAILABLE';
const listen = answer => new Promise(resolve => {
  const sockets = new Set();
  const server = createServer(socket => { sockets.add(socket); socket.on('error', () => {}); socket.on('data', () => socket.write(answer)); });
  server.listen(0, '127.0.0.1', () => resolve({ port: server.address().port, close: () => new Promise(done => { for (const socket of sockets) socket.destroy(); server.close(done); }) }));
});
const refuses = port => new Promise(resolve => { const socket = connect(port, '127.0.0.1'); socket.once('connect', () => { socket.destroy(); resolve(false); }); socket.once('error', () => resolve(true)); });

/** A stand-in for docker and podman: each container is a listener that answers like the real service. */
const engines = [];
function fakeEngine({ failOn = () => false, keepContainer = false, keepListener = false, published = '127.0.0.1' } = {}) {
  const calls = []; const containers = new Map(); const listeners = [];
  const execute = async (program, args, options) => {
    calls.push({ program, args, env: options.env });
    if (failOn(args, containers)) throw Object.assign(new Error('engine failed'), { stderr: 'secret detail' });
    const name = args[args.indexOf('--name') + 1];
    if (args[0] === 'run') {
      const listener = await listen(args.some(arg => arg.includes('/redis:')) ? '+PONG\r\n' : 'N');
      containers.set(name, listener); listeners.push(listener);
    } else if (args[0] === 'port') return { stdout: `${published}:${containers.get(args[1]).port}\n` };
    else if (args[0] === 'rm') { const listener = containers.get(args.at(-1)); if (!keepContainer) containers.delete(args.at(-1)); if (!keepListener) await listener?.close(); }
    else if (args[0] === 'ps') return { stdout: [...containers.keys()].filter(key => key === args[args.indexOf('--filter') + 1].slice('name='.length)).join('\n') };
    return { stdout: '' };
  };
  engines.push(() => Promise.all(listeners.map(listener => listener.close())));
  return { calls, containers, execute, listeners };
}
async function withDirectory(run) {
  const directory = mkdtempSync(path.join(tmpdir(), 'arcanos-resources-test-'));
  // A failed assertion must not leave a listener behind, because the test process would then never end.
  try { await run(directory); } finally { for (const end of engines.splice(0)) await end(); rmSync(directory, { recursive: true, force: true }); }
}

test('only the needed services start, on loopback, from pinned images, and stop() proves that they are gone', () => withDirectory(async directory => {
  const engine = fakeEngine();
  const before = { ...process.env };
  Object.assign(process.env, { DATABASE_URL: 'postgresql://operator:private@db.example/live', PGPASSWORD: 'private', OPENAI_API_KEY: 'private' });
  let services;
  try { services = await startValidationResources({ needs: ['install', 'postgres', 'postgres-sessions', 'redis'], directory, containerEngine: 'podman', execute: engine.execute }); } finally {
    for (const name of ['DATABASE_URL', 'PGPASSWORD', 'OPENAI_API_KEY']) { if (before[name] === undefined) delete process.env[name]; else process.env[name] = before[name]; }
  }
  assert.deepEqual(services.describe.map(({ id, via, address }) => [id, via, address]), [['postgres', 'container', '127.0.0.1'], ['postgres-sessions', 'container', '127.0.0.1'], ['redis', 'container', '127.0.0.1']]);
  const starts = engine.calls.filter(call => call.args[0] === 'run');
  // Nobody may be left to stop a container, so each one ends by itself.
  assert.ok(starts.length > 0 && starts.every(call => call.args.join(' ').includes(' timeout -s INT 7200 ')));
  assert.equal(starts.length, 3);
  for (const { args, env } of starts) {
    assert.match(args[args.indexOf('--publish') + 1], /^127\.0\.0\.1::\d+$/u);
    assert.ok(args.some(arg => /@sha256:[a-f0-9]{64}$/u.test(arg)));
    // The password is a new one, and only this process's environment carries it. Nothing of the operator goes along.
    assert.ok(!env.POSTGRES_PASSWORD || !args.join(' ').includes(env.POSTGRES_PASSWORD));
    assert.doesNotMatch(JSON.stringify([args, env]), /private/u);
  }
  assert.equal(new Set(starts.map(call => call.env.POSTGRES_PASSWORD).filter(Boolean)).size, 2);
  assert.ok(engine.calls.some(call => call.args[0] === 'exec' && call.args.at(-1) === SUITE_MIGRATION_DATABASE_NAME));
  assert.deepEqual(VALIDATION_IMAGES, { postgres: 'docker.io/library/' + HOSTED_SERVICE_IMAGES.postgres, redis: 'docker.io/library/' + HOSTED_SERVICE_IMAGES.redis });

  const first = services.environmentFor({ needs: ['postgres'] }).LOCAL_AGENT_HARDENING_TEST_DATABASE_URL;
  const second = services.environmentFor({ needs: ['postgres-sessions'] }).SESSION_SYSTEM_TEST_DATABASE_URL;
  assert.notEqual(new URL(first).port, new URL(second).port);
  for (const url of [first, second].map(value => new URL(value))) assert.deepEqual([url.hostname, url.pathname, url.search], ['127.0.0.1', '/' + SUITE_DATABASE_NAME, '']);
  assert.match(services.environmentFor({ needs: ['redis'] }).AI_RUNTIME_TEST_REDIS_URL, /^redis:\/\/127\.0\.0\.1:\d+\/15$/u);
  assert.deepEqual(services.environmentFor({ needs: ['install'] }), {});

  assert.deepEqual(await services.stop(), { status: 'PASS', stopped: ['postgres', 'postgres-sessions', 'redis'], failures: [] });
  assert.equal(engine.containers.size, 0);
  for (const { port } of engine.listeners) assert.ok(await refuses(port));
  assert.deepEqual((await services.stop()).failures, []);
}));

test('stop() reports what it still finds, whatever the engine said', () => withDirectory(async directory => {
  for (const [option, expected] of [['keepContainer', /^arcanos-validation-redis-[a-f0-9]{8}:container$/u], ['keepListener', /^redis:listener$/u]]) {
    const engine = fakeEngine({ [option]: true });
    const services = await startValidationResources({ needs: ['redis'], directory, containerEngine: 'docker', execute: engine.execute });
    const result = await services.stop();
    assert.equal(result.status, 'FAIL');
    assert.equal(result.failures.length, 1); assert.match(result.failures[0], expected);
  }
  const engine = fakeEngine({ failOn: args => args[0] === 'ps' });
  const services = await startValidationResources({ needs: ['redis'], directory, containerEngine: 'docker', execute: engine.execute });
  assert.deepEqual(await services.stop(), { status: 'FAIL', stopped: ['redis'], failures: ['redis:readback'] });
}));

test('a failure and a cancellation both stop what had already started', () => withDirectory(async directory => {
  const failing = fakeEngine({ failOn: (args, containers) => args[0] === 'run' && containers.size === 1 });
  await assert.rejects(startValidationResources({ needs: ['postgres', 'redis'], directory, containerEngine: 'podman', execute: failing.execute }), error => {
    assert.equal(error.code, UNAVAILABLE);
    assert.match(error.reason, /podman could not start the pinned redis image/u);
    assert.doesNotMatch(error.reason, /secret detail/u);
    return true;
  });
  assert.deepEqual([failing.listeners.length, failing.containers.size], [1, 0]);
  for (const { port } of failing.listeners) assert.ok(await refuses(port));

  const abort = new AbortController(); const cancelled = fakeEngine();
  const execute = async (...call) => {
    // Starting a container must not depend on the signal: a stopped client can leave one behind that nobody knows.
    if (call[1][0] === 'run') assert.equal(call[2].signal, undefined);
    const result = await cancelled.execute(...call); if (call[1][0] === 'run' && cancelled.containers.size === 2) abort.abort(); return result;
  };
  await assert.rejects(startValidationResources({ needs: ['postgres', 'postgres-sessions', 'redis'], directory, containerEngine: 'podman', signal: abort.signal, execute }), { code: 'LIVE_VALIDATION_CANCELLED' });
  assert.deepEqual([cancelled.listeners.length, cancelled.containers.size], [2, 0]);
  for (const { port } of cancelled.listeners) assert.ok(await refuses(port));

  // Whatever could not be removed is named, also when it belongs to the very service that failed to start.
  for (const failOn of [(args, containers) => args[0] === 'run' && containers.size === 1, args => args[0] === 'port']) {
    const stuck = fakeEngine({ keepContainer: true, failOn });
    await assert.rejects(startValidationResources({ needs: ['postgres', 'redis'], directory, containerEngine: 'podman', execute: stuck.execute }), error => {
      assert.deepEqual([error.code, error.cleanupFailures.length], [UNAVAILABLE, 1]); assert.match(error.cleanupFailures[0], /^arcanos-validation-postgres-[a-f0-9]{8}:container$/u); return true;
    });
  }
}));

test('PostgreSQL programs are not interrupted in the middle of a step', () => withDirectory(async directory => {
  const programs = path.join(directory, 'bin'); mkdirSync(programs);
  for (const name of ['initdb', 'initdb.exe']) writeFileSync(path.join(programs, name), '');
  const abort = new AbortController(); const steps = [];
  const execute = async (program, args, { signal, env }) => {
    steps.push(path.basename(program, '.exe'));
    if (args[0] === '--version') return { stdout: 'postgres (PostgreSQL) 18.6' };
    // A stopped initdb leaves a helper on Windows that writes on. So it has to finish, and what it wrote is removed afterwards.
    assert.equal(signal, undefined); assert.equal(env.PGPASSWORD, undefined);
    mkdirSync(args[args.indexOf('-D') + 1]); abort.abort();
    return { stdout: '' };
  };
  await assert.rejects(startValidationResources({ needs: ['postgres'], directory: path.join(directory, 'services'), postgresBin: programs, signal: abort.signal, execute }), { code: 'LIVE_VALIDATION_CANCELLED' });
  assert.deepEqual([steps, readdirSync(path.join(directory, 'services'))], [['postgres', 'initdb'], []]);

  const refusing = async (program, args) => { if (args[0] === '--version') return { stdout: 'postgres (PostgreSQL) 18.6' }; throw Object.assign(new Error('exit code 1'), { code: 1 }); };
  await assert.rejects(startValidationResources({ needs: ['postgres'], directory: path.join(directory, 'services'), postgresBin: programs, execute: refusing }), { code: UNAVAILABLE, message: /refuses to run as root/u });
}));

test('native Redis starts empty beside an ambient dump and removes only its private data on every exit', t => withDirectory(async directory => {
  const cwd = process.cwd(); const { spawn } = childProcess;
  const dump = path.join(directory, 'dump.rdb'); writeFileSync(dump, 'synthetic data');
  const services = path.join(directory, 'private services'); const record = path.join(directory, 'seen.json');
  const start = signal => startValidationResources({ needs: ['redis'], directory: services, signal, redisBin: process.execPath,
    execute: async () => ({ stdout: 'Redis server v=7.4.1' }) });
  // Run a real child on every platform. Like Redis, it looks for a dump even if periodic saving was disabled.
  const server = `const fs = require('node:fs'); const path = require('node:path'); const args = process.argv.slice(2);
    const option = key => args[args.indexOf('--' + key) + 1]; const dir = path.resolve(args.includes('--dir') ? option('dir') : '.');
    fs.writeFileSync(process.argv[1], JSON.stringify({ cwd: process.cwd(), dir, files: fs.readdirSync(dir) }));
    require('node:net').createServer(socket => socket.on('error', () => {}).on('data', () => socket.end('+PONG\\r\\n'))).listen(Number(option('port')), option('bind'));`;
  const abort = new AbortController(); let mode = 'serve'; let args; let data;
  try {
    process.chdir(directory);
    childProcess.spawn = (program, flags, options) => {
      args = flags; data = options.cwd;
      if (mode === 'failure') throw new Error('synthetic startup failure');
      const script = mode === 'serve' ? server : mode === 'exit' ? 'process.exit(1)' : 'setInterval(() => {}, 1000)';
      const child = spawn(program, ['-e', script, '--', record, ...flags], options);
      if (mode === 'cancel') abort.abort();
      return child;
    };
    syncBuiltinESMExports();
    const directories = new Set();
    for (let i = 0; i < 2; i += 1) {
      const launched = await start();
      try {
        const observed = JSON.parse(readFileSync(record, 'utf8'));
        assert.deepEqual(observed.files, [], 'no ambient dump or previous validation files');
        assert.deepEqual([observed.cwd, observed.dir, path.dirname(data)], [data, data, services]);
        if (process.platform !== 'win32') assert.equal(statSync(data).mode & 0o077, 0);
        for (const [flag, value] of [['--dir', data], ['--bind', '127.0.0.1'], ['--save', ''], ['--appendonly', 'no']]) assert.equal(args[args.indexOf(flag) + 1], value);
        directories.add(data); writeFileSync(path.join(data, 'dump.rdb'), 'validation data');
      } finally { assert.deepEqual(await launched.stop(), { status: 'PASS', stopped: ['redis'], failures: [] }); }
      assert.equal(existsSync(data), false);
    }
    assert.equal(directories.size, 2);
    const errors = { failure: /synthetic startup failure/u, exit: { code: UNAVAILABLE, message: /stopped during startup/u },
      timeout: { code: UNAVAILABLE, message: /did not answer/u }, cancel: { code: 'LIVE_VALIDATION_CANCELLED' } };
    for (mode of Object.keys(errors)) {
      let tick = 0; const clock = mode === 'timeout' ? t.mock.method(Date, 'now', () => tick += 100_000) : null;
      try { await assert.rejects(start(abort.signal), errors[mode]); } finally { clock?.mock.restore(); }
      assert.equal(existsSync(data), false, mode);
      assert.deepEqual(readdirSync(services), [], mode);
    }
    assert.equal(readFileSync(dump, 'utf8'), 'synthetic data');
  } finally { childProcess.spawn = spawn; syncBuiltinESMExports(); process.chdir(cwd); }
}));

test('a missing image is fetched once, by its digest', () => withDirectory(async directory => {
  for (const missing of [true, false]) {
    const engine = fakeEngine({ failOn: args => missing && args[0] === 'image' });
    const services = await startValidationResources({ needs: ['redis'], directory, containerEngine: 'podman', execute: engine.execute });
    assert.deepEqual(engine.calls.filter(call => call.args[0] === 'pull').map(call => call.args.at(-1)), missing ? [VALIDATION_IMAGES.redis] : []);
    assert.equal((await services.stop()).status, 'PASS');
  }
}));

test('a container that is reachable from outside is not used', () => withDirectory(async directory => {
  const engine = fakeEngine({ published: '0.0.0.0' });
  await assert.rejects(startValidationResources({ needs: ['redis'], directory, containerEngine: 'docker', execute: engine.execute }), { code: UNAVAILABLE, message: /loopback/u });
  assert.equal(engine.containers.size, 0);
}));

test('a need that cannot be met says why, and names the way out', () => withDirectory(async directory => {
  const reasonFor = async options => { try { await startValidationResources({ directory, ...options }); } catch (error) { assert.equal(error.code, UNAVAILABLE); return error.reason; } return assert.fail('It started.'); };
  assert.match(await reasonFor({ needs: ['postgres'] }), /--container-engine docker or podman, or --postgres-bin/u);
  assert.match(await reasonFor({ needs: ['redis'], postgresBin: directory }), /--container-engine docker or podman, or --redis-bin/u);
  assert.match(await reasonFor({ needs: ['redis'], containerEngine: 'other' }), /docker or podman/u);
  assert.match(await reasonFor({ needs: ['postgres'], postgresBin: directory }), /no initdb/u);
  assert.match(await reasonFor({ needs: ['redis'], redisBin: path.join(directory, 'nothing') }), /no redis-server/u);

  // Programs of another version are refused before anything is created.
  const programs = path.join(directory, 'bin'); mkdirSync(programs);
  for (const name of ['initdb', 'initdb.exe', 'redis-server']) writeFileSync(path.join(programs, name), '');
  const say = stdout => async () => ({ stdout });
  assert.match(await reasonFor({ needs: ['postgres'], postgresBin: programs, execute: say('postgres (PostgreSQL) 17.4') }), /is PostgreSQL 17\. The suites need version 18/u);
  assert.match(await reasonFor({ needs: ['redis'], redisBin: path.join(programs, 'redis-server'), execute: say('Redis server v=8.0.1 sha=0') }), /is Redis 8\. The suites need version 7/u);
  const broken = async () => { throw Object.assign(new Error('spawn EACCES'), { code: 'EACCES' }); };
  assert.match(await reasonFor({ needs: ['redis'], redisBin: path.join(programs, 'redis-server'), execute: broken }), /redis-server cannot be executed/u);
  assert.match(await reasonFor({ needs: ['postgres'], postgresBin: programs, execute: broken }), /postgres(?:\.exe)? cannot be executed/u);
  assert.deepEqual(readdirSync(directory), ['bin']);

  assert.match(await reasonFor({ needs: ['python'], python: 'some-python', execute: say('["3.11.7", ["pytest", "requests"]]') }), /Python 3\.11\.7 \(some-python\) lacks pytest, requests\..*--windows-python/u);
  assert.match(await reasonFor({ needs: ['python'], python: path.join(directory, 'no-python') }), /is no working Python/u);
  // The HTTP tests need three packages. The daemon's own tests need more, and on Windows its desktop packages as well.
  const asked = []; const interpreter = async (program, args) => { asked.push(args.slice(2)); return { stdout: '["3.12.1", []]' }; };
  const usable = await startValidationResources({ needs: ['python', 'python-daemon'], directory, python: 'some-python', execute: interpreter });
  assert.deepEqual(asked[0], ['requests', 'jsonschema', 'referencing']);
  for (const name of ['pytest', 'openai', 'rich', 'tenacity', ...asked[0]]) assert.ok(asked[1].includes(name), name);
  assert.equal(asked[1].includes('PySide6'), process.platform === 'win32');
  assert.deepEqual(usable.describe, ['python', 'python-daemon'].map(id => ({ id, via: 'interpreter', version: '3.12.1' })));
  for (const need of ['python', 'python-daemon']) assert.deepEqual(usable.environmentFor({ needs: [need] }), { PYTHON_EXECUTABLE: 'some-python', PYTHON: 'some-python' });
  assert.match(await reasonFor({ needs: ['python-daemon'], python: 'some-python', execute: say('["3.12.1", ["PySide6"]]') }), process.platform === 'win32' ? /lacks PySide6\. Install daemon-python there with its "dev" extra/u : /lacks PySide6\. Install requests/u);
  assert.deepEqual(await usable.stop(), { status: 'PASS', stopped: [], failures: [] });
}));

test('nothing is started and nothing is created for checks that need no service', () => withDirectory(async directory => {
  const engine = fakeEngine(); const target = path.join(directory, 'services');
  const services = await startValidationResources({ needs: ['install', 'packages', 'build'], directory: target, containerEngine: 'podman', execute: engine.execute });
  assert.deepEqual([services.describe, engine.calls], [[], []]);
  assert.equal(existsSync(target), false);
  assert.equal((await services.stop()).status, 'PASS');
}));

test('the first engine that answers is chosen', async () => {
  const answering = names => async program => { if (!names.includes(program)) throw new Error('not here'); return { stdout: '{}' }; };
  assert.equal(await findContainerEngine({ execute: answering(['docker', 'podman']) }), 'docker');
  assert.equal(await findContainerEngine({ execute: answering(['podman']) }), 'podman');
  assert.equal(await findContainerEngine({ execute: answering([]) }), undefined);
});
