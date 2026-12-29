/**
 * Disposable PostgreSQL and Redis for the integration suites, on this computer only, and a look at the given Python.
 *
 * Each service listens on loopback, on a port that the system picks. PostgreSQL gets a new random password. Nothing is
 * read from the operator's environment, so no existing database can be named here. A container also ends by itself
 * after two hours, in case this process disappears. `stop()` believes nothing that it did not read back.
 */
import { execFile, spawn } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createConnection, createServer } from 'node:net';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { promisify } from 'node:util';
import { HOSTED_SERVICE_IMAGES } from './live-validation-hosted-target.mjs';
import { SUITE_DATABASE_NAME, SUITE_MIGRATION_DATABASE_NAME, serviceEnvironment } from './live-validation-suites.mjs';

export const VALIDATION_ENGINES = Object.freeze(['docker', 'podman']);
/** The same pinned images as hosted validation. Podman wants to know the registry. */
export const VALIDATION_IMAGES = Object.freeze(Object.fromEntries(Object.entries(HOSTED_SERVICE_IMAGES).map(([kind, image]) => [kind, 'docker.io/library/' + image])));
const SUPPORTED = { postgres: 18, redis: 7 };
const HOST = '127.0.0.1';
const LIFETIME_SECONDS = 7_200;
const START_TIMEOUT_MS = 90_000;
const REMOVAL_TIMEOUT_MS = 5_000;
const UNAVAILABLE = 'LIVE_VALIDATION_RESOURCE_UNAVAILABLE';
const run = promisify(execFile);
/** What the programs need to run at all, and what a container client needs to find its own engine. No credential is among them. */
const INHERITED = /^(?:PATH|PATHEXT|SYSTEMROOT|SYSTEMDRIVE|WINDIR|COMSPEC|TEMP|TMP|TMPDIR|HOME|HOMEDRIVE|HOMEPATH|USERPROFILE|APPDATA|LOCALAPPDATA|PROGRAMDATA|PROGRAMFILES|XDG_RUNTIME_DIR|XDG_CONFIG_HOME|XDG_DATA_HOME|DOCKER_HOST|DOCKER_CONTEXT|CONTAINER_HOST|LANG|LC_ALL)$/iu;
const inherited = () => Object.fromEntries(Object.entries(process.env).filter(([name]) => INHERITED.test(name)));

const unavailable = reason => Object.assign(new Error(reason), { code: UNAVAILABLE, reason });
function requireResource(condition, reason) { if (!condition) throw unavailable(reason); }
const freePort = () => new Promise((resolve, reject) => {
  const probe = createServer().once('error', reject);
  probe.listen(0, HOST, () => { const { port } = probe.address(); probe.close(() => resolve(port)); });
});
/** Send a few bytes and wait for the first answer. A port that merely accepts connections proves nothing about the service behind it. */
const converse = (port, request) => new Promise(resolve => {
  const socket = createConnection({ host: HOST, port });
  const finish = value => { socket.destroy(); resolve(value); };
  socket.once('connect', () => socket.write(request)); socket.once('data', data => finish(data.toString('latin1')));
  socket.once('error', () => finish(null)); socket.once('close', () => finish(null)); socket.setTimeout(2_000, () => finish(null));
});
const PROTOCOLS = {
  // PostgreSQL answers a request for TLS with one letter, before any login.
  postgres: { request: Buffer.from([0, 0, 0, 8, 4, 210, 22, 47]), answers: reply => reply === 'N' || reply === 'S' },
  redis: { request: 'PING\r\n', answers: reply => reply?.startsWith('+PONG') === true }
};
const answers = async (kind, port) => PROTOCOLS[kind].answers(await converse(port, PROTOCOLS[kind].request));
async function waitUntilReady(kind, port, signal, child) {
  for (const deadline = Date.now() + START_TIMEOUT_MS; ; await delay(250, undefined, { signal })) {
    const ready = await answers(kind, port);
    signal?.throwIfAborted();
    if (child) requireResource(child.pid && child.exitCode === null && child.signalCode === null, 'The disposable Redis stopped during startup.');
    if (ready) return;
    requireResource(Date.now() < deadline, `The disposable ${kind} did not answer on loopback within ${START_TIMEOUT_MS / 1_000} seconds.`);
  }
}
/** Remove a directory and tell whether it is gone. An ending process can hold a file for a moment on Windows. */
function removeDirectory(directory) {
  try { rmSync(directory, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 }); } catch { /* The check below decides. */ }
  return !existsSync(directory);
}

/** The first container engine that really answers, or nothing. The caller says in its report which one it used. */
export async function findContainerEngine({ execute = run } = {}) {
  for (const engine of VALIDATION_ENGINES) {
    try { await execute(engine, ['info', '--format', '{{json .}}'], { env: inherited(), windowsHide: true, timeout: 15_000, maxBuffer: 4_194_304 }); return engine; } catch { /* Not installed, or its machine does not run. */ }
  }
  return undefined;
}

async function startContainer(kind, { engine, name, environment, command, port, prepare = [], signal, execute, own }) {
  const engineRun = (args, options = {}) => execute(engine, args, { env: { ...inherited(), ...environment }, windowsHide: true, timeout: 300_000, maxBuffer: 4_194_304, ...options });
  const stop = async () => {
    // Nothing in it is worth an orderly end, for which podman would wait ten seconds. It may also be gone already, so only the readback decides.
    for (const args of [['kill', name], ['rm', '--force', '--volumes', name]]) await engineRun(args, { timeout: 60_000 }).catch(() => {});
    for (const deadline = Date.now() + REMOVAL_TIMEOUT_MS; ; await delay(250)) {
      const { stdout } = await engineRun(['ps', '--all', '--filter', `name=${name}`, '--format', '{{.Names}}'], { timeout: 60_000 });
      if (stdout.trim() === '') return [];
      if (Date.now() >= deadline) return [`${name}:container`];
    }
  };
  try {
    // Only fetching the image takes long, so only that can be cancelled. An interrupted start could still create its container after the cleanup.
    await engineRun(['image', 'inspect', VALIDATION_IMAGES[kind]], { signal }).catch(error => { if (signal?.aborted) throw error; return engineRun(['pull', '--quiet', VALIDATION_IMAGES[kind]], { signal, timeout: 600_000 }); });
    own(stop);
    // The names of the settings are on the command line, their values only in this process's environment.
    await engineRun(['run', '--detach', '--rm', '--name', name, '--label', 'arcanos-validation=disposable', '--security-opt', 'no-new-privileges',
      '--publish', `${HOST}::${port}`, ...Object.keys(environment).flatMap(key => ['--env', key]), VALIDATION_IMAGES[kind],
      'timeout', '-s', 'INT', String(LIFETIME_SECONDS), 'docker-entrypoint.sh', ...command]);
    signal?.throwIfAborted();
    const { stdout } = await engineRun(['port', name, `${port}/tcp`], { signal });
    const address = stdout.split(/\r?\n/u).find(line => line.includes(HOST + ':'));
    requireResource(address, `The ${kind} container was not published on loopback only.`);
    const published = Number(address.trim().split(':').at(-1));
    await waitUntilReady(kind, published, signal);
    for (const args of prepare) await engineRun(['exec', name, ...args], { signal });
    return { port: published, how: { via: 'container', engine, image: VALIDATION_IMAGES[kind] } };
  } catch (error) {
    if (signal?.aborted || error?.code === UNAVAILABLE) throw error;
    throw unavailable(`${engine} could not start the pinned ${kind} image. Check that the engine runs and may pull it: ${VALIDATION_IMAGES[kind]}`);
  }
}

/** The major version that a program names. Whatever cannot be executed is not usable, and the system's bare error code would not say why. */
async function majorVersion(program, pattern, { signal, execute }) {
  const { stdout } = await execute(program, ['--version'], { env: inherited(), windowsHide: true, timeout: 15_000 }).catch(() => { throw unavailable(`${program} cannot be executed.`); });
  signal?.throwIfAborted();
  return Number(pattern.exec(stdout)?.[1]);
}

async function startPostgresPrograms({ postgresBin, data, user, password, signal, execute, own }) {
  const program = name => path.join(postgresBin, process.platform === 'win32' ? name + '.exe' : name);
  const system = inherited();
  // Each step is short and is never interrupted: on Windows, a stopped initdb leaves a helper that goes on writing. A cancellation ends the start after the step.
  const call = async (name, args, extra = {}) => {
    const result = await execute(program(name), args, { env: { ...system, ...extra }, windowsHide: true, timeout: 60_000 });
    signal?.throwIfAborted();
    return result;
  };
  requireResource(existsSync(program('initdb')), `There is no initdb in ${postgresBin}. Name the bin directory of a PostgreSQL ${SUPPORTED.postgres} installation.`);
  const version = await majorVersion(program('postgres'), / (\d+)[.\w]*/u, { signal, execute });
  requireResource(version === SUPPORTED.postgres, `${postgresBin} is PostgreSQL ${version || 'of an unknown version'}. The suites need version ${SUPPORTED.postgres}.`);
  const port = await freePort(); let started = false;
  const stop = async () => {
    if (started) await execute(program('pg_ctl'), ['-D', data, '-m', 'immediate', '-w', 'stop'], { env: system, windowsHide: true, timeout: 60_000 }).catch(() => { /* The checks below decide. */ });
    const failures = await answers('postgres', port) ? ['postgres:listener'] : [];
    return removeDirectory(data) ? failures : [...failures, 'postgres:files'];
  };
  own(stop);
  try {
    mkdirSync(path.dirname(data), { recursive: true, mode: 0o700 });
    const passwordFile = data + '.password';
    writeFileSync(passwordFile, password, { mode: 0o600 });
    try { await call('initdb', ['-D', data, '-U', user, '-A', 'scram-sha-256', '--pwfile', passwordFile, '-E', 'UTF8', '--locale=C', '-N']); } finally { rmSync(passwordFile, { force: true }); }
    appendFileSync(path.join(data, 'postgresql.conf'), `\nlisten_addresses = '${HOST}'\nport = ${port}\nunix_socket_directories = ''\n`);
    started = true;
    // pg_ctl gives up an administrator's rights on Windows, and PostgreSQL refuses to run with them. Its server keeps the pipes, so it gets none.
    const control = spawn(program('pg_ctl'), ['-D', data, '-l', path.join(data, 'server.log'), '-w', 'start'], { env: system, windowsHide: true, stdio: 'ignore' });
    const code = await new Promise((resolve, reject) => { control.once('error', reject); control.once('exit', resolve); });
    signal?.throwIfAborted();
    requireResource(code === 0, 'pg_ctl could not start the new PostgreSQL cluster.');
    for (const name of [SUITE_DATABASE_NAME, SUITE_MIGRATION_DATABASE_NAME]) await call('createdb', ['-h', HOST, '-p', String(port), '-U', user, name], { PGPASSWORD: password });
    return { port, how: { via: 'programs', major: version } };
  } catch (error) {
    if (signal?.aborted || error?.code === UNAVAILABLE) throw error;
    throw unavailable(`The programs in ${postgresBin} could not create a database. PostgreSQL refuses to run as root, so use an ordinary account or --container-engine.`);
  }
}

async function startRedisProgram({ redisBin, directory, signal, execute, own }) {
  requireResource(existsSync(redisBin), `There is no redis-server at ${redisBin}.`);
  const version = await majorVersion(redisBin, /v=(\d+)\./u, { signal, execute });
  requireResource(version === SUPPORTED.redis, `${redisBin} is Redis ${version || 'of an unknown version'}. The suites need version ${SUPPORTED.redis}.`);
  const port = await freePort();
  // Even with saving disabled, Redis reads an existing dump.rdb on startup. Never start it in the caller's directory.
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const data = mkdtempSync(path.resolve(directory, 'redis-'));
  let child; let exited;
  own(async () => {
    const failures = [];
    if (child?.pid) {
      if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
      if (!await Promise.race([exited, delay(10_000, false, { ref: false })])) failures.push('redis:process');
    }
    return removeDirectory(data) ? failures : [...failures, 'redis:files'];
  });
  child = spawn(path.resolve(redisBin), ['--bind', HOST, '--port', String(port), '--dir', data, '--save', '', '--appendonly', 'no'],
    { cwd: data, env: inherited(), windowsHide: true, stdio: 'ignore' });
  exited = new Promise(resolve => { child.once('close', () => resolve(true)); child.once('error', () => { /* Read back the process at startup and cleanup. */ }); });
  await waitUntilReady('redis', port, signal, child);
  return { port, how: { via: 'programs', major: version } };
}

/** What the two kinds of Python tests import, as CI installs it. Without one of these, a test would fail for a reason that is not its own. */
const HTTP_MODULES = ['requests', 'jsonschema', 'referencing'];
const PYTHON_MODULES = { python: HTTP_MODULES,
  // Outside Windows, every daemon test that needs more than these skips itself.
  'python-daemon': process.platform !== 'win32' ? [...HTTP_MODULES, 'pytest', 'openai', 'rich', 'tenacity'] : ['pytest', 'pytest_mock', 'requests', 'openai', 'rich', 'tenacity', 'dotenv', 'sentry_sdk', 'jsonschema', 'referencing', 'cryptography', 'prompt_toolkit', 'mss', 'numpy', 'cv2', 'PySide6'] };
const helpFor = need => need === 'python-daemon' && process.platform === 'win32' ? 'Install daemon-python there with its "dev" extra' : `Install ${PYTHON_MODULES[need].join(', ')} there`;
const PYTHON_PROBE = 'import importlib.util, json, sys; print(json.dumps([sys.version.split()[0], [name for name in sys.argv[1:] if importlib.util.find_spec(name) is None]]))';
/** Nothing is started here. The interpreter only has to exist and to have the packages, because the checks install nothing. */
async function checkPython(need, { python = process.platform === 'win32' ? 'python' : 'python3', signal, execute }) {
  const help = helpFor(need) + ', and name the interpreter with --windows-python or ARCANOS_VALIDATION_PYTHON.';
  // The checks do not see the packages of the user's own site directory either.
  const { stdout } = await execute(python, ['-c', PYTHON_PROBE, ...PYTHON_MODULES[need]], { env: { ...inherited(), PYTHONNOUSERSITE: '1' }, windowsHide: true, timeout: 60_000, signal })
    .catch(error => { throw signal?.aborted ? error : unavailable(`${python} is no working Python. ${help}`); });
  const [version, missing] = JSON.parse(stdout);
  requireResource(missing.length === 0, `Python ${version} (${python}) lacks ${missing.join(', ')}. ${help}`);
  return { url: python, how: { via: 'interpreter', version } };
}

/** Why a need cannot be met here, in words that name the way out. */
const HELP = { postgres: 'It needs a disposable PostgreSQL 18. Pass --container-engine docker or podman, or --postgres-bin with the bin directory of PostgreSQL 18.',
  redis: 'It needs a disposable Redis 7. Pass --container-engine docker or podman, or --redis-bin with a redis-server program.' };

/**
 * Start exactly the services that the selected checks need. Whatever goes wrong in between, everything that was already
 * started is stopped before the error leaves. The caller has to call `stop()` in every other case, also after a cancellation.
 */
export async function startValidationResources({ needs, directory, containerEngine, postgresBin, redisBin, python, signal, execute = run }) {
  const wanted = new Set(needs); const running = []; const describe = [];
  requireResource(!containerEngine || VALIDATION_ENGINES.includes(containerEngine), `The container engine has to be ${VALIDATION_ENGINES.join(' or ')}.`);
  const stop = async () => {
    const failures = [];
    for (const service of running.splice(0).reverse()) {
      try {
        failures.push(...await service.stop());
        // A container engine can forget a container and still hold its port.
        if (service.port && await answers(service.kind, service.port)) failures.push(`${service.id}:listener`);
      } catch { failures.push(`${service.id}:readback`); }
    }
    return { status: failures.length ? 'FAIL' : 'PASS', stopped: describe.filter(item => item.address).map(item => item.id), failures };
  };
  const start = async (id, kind) => {
    requireResource(kind === 'postgres' ? containerEngine || postgresBin : containerEngine || redisBin, HELP[kind]);
    signal?.throwIfAborted();
    const user = 'arcanos_validation'; const password = randomBytes(24).toString('hex');
    const name = `arcanos-validation-${id}-${randomUUID().slice(0, 8)}`;
    // Registered before anything is created, so that a start that fails half way is cleaned up and read back like every other service.
    const service = { id, kind }; const common = { signal, execute, own: stopService => { running.push(Object.assign(service, { stop: stopService })); } };
    const { port, how } = kind === 'postgres'
      ? postgresBin ? await startPostgresPrograms({ ...common, postgresBin, data: path.join(directory, name), user, password })
        : await startContainer(kind, { ...common, engine: containerEngine, name, port: 5432, command: ['postgres'], prepare: [['createdb', '-U', user, SUITE_MIGRATION_DATABASE_NAME]],
          environment: { POSTGRES_USER: user, POSTGRES_PASSWORD: password, POSTGRES_DB: SUITE_DATABASE_NAME } })
      : redisBin ? await startRedisProgram({ ...common, redisBin, directory })
        : await startContainer(kind, { ...common, engine: containerEngine, name, port: 6379, command: ['redis-server', '--save', '', '--appendonly', 'no'], environment: {} });
    service.port = port;
    describe.push({ id, ...how, address: HOST });
    // The suites accept only a Redis without a password. It is on loopback, empty, and ends with this run.
    return kind === 'postgres' ? `postgresql://${user}:${password}@${HOST}:${port}/${SUITE_DATABASE_NAME}` : `redis://${HOST}:${port}`;
  };
  const urls = {};
  try {
    if (wanted.has('postgres')) urls.postgres = await start('postgres', 'postgres');
    // CI gives the session and startup suites a server of their own, because they end other connections.
    if (wanted.has('postgres-sessions')) urls.sessions = await start('postgres-sessions', 'postgres');
    if (wanted.has('redis')) urls.redis = await start('redis', 'redis');
    for (const need of Object.keys(PYTHON_MODULES).filter(item => wanted.has(item))) {
      const { url, how } = await checkPython(need, { python, signal, execute });
      urls.python = url; describe.push({ id: need, ...how });
    }
  } catch (error) {
    const { failures } = await stop();
    if (failures.length) error.cleanupFailures = failures;
    throw signal?.aborted ? Object.assign(new Error('LIVE_VALIDATION_CANCELLED'), { code: 'LIVE_VALIDATION_CANCELLED', ...(failures.length ? { cleanupFailures: failures } : {}) }) : error;
  }
  return Object.freeze({ describe: Object.freeze(describe), environmentFor: check => serviceEnvironment(check, urls), stop });
}
