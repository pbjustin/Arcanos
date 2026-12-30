/**
 * The production start of a built checkout as web and as worker, with a disposable PostgreSQL and Redis.
 *
 * The working directory is the checkout to test. This file may come from another one, so a commit that does not have it
 * yet can be checked, too. Every credential is made up here. The only provider address is a listener in this process,
 * which refuses each request and counts it. Run it with `node --test`; the suite `startup` supplies the services.
 */
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { createServer as createHttpServer } from 'node:http';
import { createRequire } from 'node:module';
import { connect, createServer } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';

const CANDIDATE = process.cwd();
const WINDOWS = process.platform === 'win32';
const HOST = '127.0.0.1';
const START_COMMAND = 'scripts/start-railway-service-with-integrity.mjs';
const START_LIMIT_MS = 180_000;
const CHANGE_LIMIT_MS = 120_000;
/** The deadline that the Railway deployment policy gives a service to end by itself. */
const DRAIN_LIMIT_MS = 60_000;
const secret = () => randomBytes(32).toString('hex');
const accessToken = secret();
const databaseName = 'arcanos_validation_startup_' + randomBytes(4).toString('hex');

/** Only a loopback address with a port. The guards of the other PostgreSQL and Redis suites demand the same. */
function disposable(name) {
  const url = URL.canParse(process.env[name]) ? new URL(process.env[name]) : undefined;
  assert.ok(url?.hostname === HOST && url.port, `${name} has to name a disposable service on ${HOST}. The suite "startup" starts one.`);
  return url;
}

/** A door in front of a service. While it is shut, the service is out of reach for the backend, and for nobody else. */
async function openDoor(target) {
  const sockets = new Set(); let shut = false;
  const keep = socket => { sockets.add(socket); socket.on('error', () => socket.destroy()); socket.once('close', () => sockets.delete(socket)); return socket; };
  const drop = () => { for (const socket of sockets) socket.destroy(); };
  const server = createServer(client => {
    if (shut) { client.on('error', () => {}); client.destroy(); return; }
    const service = keep(connect(Number(target.port), target.hostname)); keep(client);
    client.once('close', () => service.destroy()); service.once('close', () => client.destroy());
    client.pipe(service); service.pipe(client);
  });
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, HOST, resolve); });
  const url = new URL(target.href); url.port = String(server.address().port);
  return { url, shut: () => { shut = true; drop(); }, open: () => { shut = false; }, stop: () => new Promise(resolve => { drop(); server.close(resolve); }) };
}

async function freePort() {
  const probe = createServer();
  await new Promise((resolve, reject) => { probe.once('error', reject); probe.listen(0, HOST, resolve); });
  const { port } = probe.address();
  await new Promise(resolve => probe.close(resolve));
  return port;
}

async function ask(port, route, headers = {}) {
  try {
    const response = await fetch(`http://${HOST}:${port}${route}`, { headers, signal: AbortSignal.timeout(10_000) });
    const text = await response.text();
    let body; try { body = JSON.parse(text); } catch { /* Liveness of the worker is plain text. */ }
    return { status: response.status, body };
  } catch { return { status: 0 }; }
}
async function until(what, condition, limit, service) {
  for (const deadline = Date.now() + limit; ; await delay(250)) {
    const value = await condition();
    if (value) return value;
    assert.ok(!service || !hasEnded(service), `The ${service?.kind} process ended instead: ${what}\n${service?.tail()}`);
    assert.ok(Date.now() < deadline, `This did not happen within ${limit / 1_000} seconds: ${what}\n${service?.tail() ?? ''}`);
  }
}

/**
 * Everything that runs, as { pid, parent, started }. A number alone does not identify a process, because the system uses
 * it again. The small `ps` of an Alpine container cannot tell all this, so Linux is asked directly.
 */
function processTable() {
  if (process.platform === 'linux') {
    return readdirSync('/proc').filter(name => /^\d+$/u.test(name)).flatMap(pid => {
      try {
        // The name in parentheses may contain anything. The state, the parent and later the start time follow the last one.
        const fields = readFileSync(`/proc/${pid}/stat`, 'utf8').split(') ').at(-1).split(' ');
        // A zombie has ended. Nobody may have collected it in a container without an init process.
        return /^[ZX]$/u.test(fields[0]) ? [] : [{ pid: Number(pid), parent: Number(fields[1]), started: fields[19] }];
      } catch { return []; }
    });
  }
  const rows = WINDOWS
    ? execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', 'Get-CimInstance Win32_Process | ForEach-Object { "$($_.ProcessId) $($_.ParentProcessId) $($_.CreationDate.Ticks)" }'], { encoding: 'utf8', windowsHide: true })
    : execFileSync('ps', ['-A', '-o', 'pid=,ppid=,lstart='], { encoding: 'utf8' });
  return rows.trim().split(/\r?\n/u).map(row => row.trim().split(/\s+/u)).map(([pid, parent, ...started]) => ({ pid: Number(pid), parent: Number(parent), started: started.join(' ') }));
}
/** One process and everything below it. */
function descendants(root) {
  const table = processTable();
  const found = table.filter(item => item.pid === root);
  for (const { pid } of found) found.push(...table.filter(item => item.parent === pid && !found.includes(item)));
  return found;
}
/** Those of the given processes that still run after a few seconds at the most. */
async function stillRunning(processes) {
  for (const deadline = Date.now() + 15_000; ; await delay(250)) {
    const table = processTable();
    const left = processes.filter(({ pid, started }) => table.some(item => item.pid === pid && item.started === started)).map(({ pid }) => pid);
    if (left.length === 0 || Date.now() >= deadline) return left;
  }
}

const services = []; const doors = [];
let state; let provider; let redis; let connectTo; let administrator; let common;
/** Each role has a door of its own to the same database, so an outage of one does not touch the other. */
const database = {};

/** Start one role exactly as Railway does: the same command, chosen by ARCANOS_PROCESS_KIND. */
async function start(kind) {
  const port = await freePort();
  const child = spawn(process.execPath, [START_COMMAND], { cwd: CANDIDATE, detached: !WINDOWS, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...common, ARCANOS_PROCESS_KIND: kind, RUN_WORKERS: String(kind === 'worker'), PORT: String(port), DATABASE_URL: database[kind].url.href } });
  let output = '';
  for (const stream of [child.stdout, child.stderr]) stream.on('data', chunk => { output = (output + chunk).slice(-120_000); });
  child.on('error', () => {});
  const service = { kind, port, child, tail: () => output.slice(-6_000), said: pattern => pattern.test(output), ended: new Promise(resolve => { child.once('exit', (code, signal) => resolve({ code, signal })); }) };
  services.push(service);
  return service;
}
const hasEnded = ({ child }) => child.exitCode !== null || child.signalCode !== null;
/**
 * End a role with everything below it, and say which of its processes are still there. The command waits for its own
 * children, so nothing is left below one that has ended by itself. Its number may already belong to a stranger, and
 * nobody may be stopped by a number like that.
 */
async function end(service) {
  if (hasEnded(service)) return [];
  const processes = descendants(service.child.pid);
  if (WINDOWS) { try { execFileSync('taskkill.exe', ['/PID', String(service.child.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true }); } catch { /* It may have ended already. */ } }
  else { try { process.kill(-service.child.pid, 'SIGKILL'); } catch { /* It may have ended already. */ } }
  return stillRunning(processes);
}

before(async () => {
  assert.ok(existsSync(path.join(CANDIDATE, 'dist', 'start-server.js')), 'This checkout is not built. Run npm run build first.');
  const databaseServer = disposable('ARCANOS_VALIDATION_STARTUP_DATABASE_URL');
  const redisServer = disposable('ARCANOS_VALIDATION_STARTUP_REDIS_URL');
  const settings = path.join(CANDIDATE, '.railway/settings.json');
  assert.ok(existsSync(settings), 'Missing candidate IaC settings. Use a matching historical controller for older commits.');
  const { validation } = JSON.parse(readFileSync(settings, 'utf8'));
  const declared = Object.entries(validation.variables).filter(([, value]) => !value.startsWith('$'));
  const { Client } = createRequire(path.join(CANDIDATE, 'package.json'))('pg');
  connectTo = async url => { const client = new Client({ connectionString: url.href, connectionTimeoutMillis: 10_000 }); await client.connect(); return client; };
  administrator = await connectTo(databaseServer);
  // A new database, because a first start has to create the whole schema, and because other suites use the server, too.
  await administrator.query(`CREATE DATABASE "${databaseName}"`);
  const target = new URL(databaseServer.href); target.pathname = '/' + databaseName;
  for (const kind of ['web', 'worker']) doors.push(database[kind] = await openDoor(target));
  redis = await openDoor(redisServer); doors.push(redis);

  const requests = [];
  const server = createHttpServer((request, response) => {
    requests.push(`${request.method} ${new URL(request.url, 'http://provider').pathname}`);
    request.resume(); response.writeHead(503, { 'content-type': 'application/json' }).end('{"error":{"message":"This check has no provider.","type":"unavailable"}}');
  });
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, HOST, resolve); });
  provider = { server, requests, url: `http://${HOST}:${server.address().port}/v1` };

  state = mkdtempSync(path.join(tmpdir(), 'arcanos-startup-'));
  const system = ['PATHEXT', 'SystemRoot', 'WINDIR', 'SYSTEMDRIVE', 'COMSPEC', 'LANG', 'TZ'].filter(name => process.env[name]).map(name => [name, process.env[name]]);
  common = { ...Object.fromEntries([...system, ...declared]), PATH: path.dirname(process.execPath) + path.delimiter + (process.env.PATH ?? process.env.Path ?? ''),
    HOME: state, USERPROFILE: state, TEMP: state, TMP: state, TMPDIR: state, ARC_LOG_PATH: path.join(state, 'log'), ARC_MEMORY_PATH: path.join(state, 'memory'),
    HOST, REDIS_URL: redis.url.href, PUBLIC_PROVIDER_RATE_LIMIT_NAMESPACE: 'validation-startup',
    // Production refuses to start without a key of this form, a tuned model and the public address of the gateway. None of them exists.
    OPENAI_API_KEY: 'sk-' + secret(), OPENAI_BASE_URL: provider.url, AI_MODEL: 'ft:gpt-4.1-2025-04-14:arcanos-test:authority:offline',
    ARCANOS_GPT_ACCESS_BASE_URL: 'https://startup-check.invalid', ARCANOS_GPT_ACCESS_TOKEN: accessToken, ARCANOS_GPT_ACCESS_SCOPES: 'diagnostics.read',
    ARCANOS_JOB_READ_CAPABILITY_SECRET: secret() };
});

after(async () => {
  const left = [];
  for (const service of services) left.push(...await end(service));
  for (const door of doors) await door.stop();
  if (provider) { provider.server.closeAllConnections(); await new Promise(resolve => provider.server.close(resolve)); }
  if (administrator) {
    await administrator.query(`DROP DATABASE IF EXISTS "${databaseName}" WITH (FORCE)`).catch(() => {});
    await administrator.end().catch(() => {});
  }
  if (state) rmSync(state, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 });
  assert.deepEqual(left, [], 'These processes outlived the check.');
});

let web; let worker;

test('the web role passes the integrity gate and becomes ready with PostgreSQL, Redis and provider admission', async () => {
  web = await start('web');
  await until('GET /healthz answers 200', async () => (await ask(web.port, '/healthz')).status === 200, START_LIMIT_MS, web);
  await until('GET /readyz answers 200', async () => (await ask(web.port, '/readyz')).status === 200, START_LIMIT_MS, web);
  // The database was empty, so whoever is ready now has to have created the schema in it.
  const reader = await connectTo(database.web.url);
  const { rows } = await reader.query("SELECT count(*)::int AS tables FROM pg_tables WHERE schemaname = 'public'").finally(() => reader.end());
  assert.ok(rows[0].tables > 0, 'Readiness was reported without a schema in the database.');
});

test('a protected route refuses a caller without the right credential, and answers one who has it', async () => {
  const route = '/gpt-access/health';
  assert.equal((await ask(web.port, route)).status, 401);
  assert.equal((await ask(web.port, route, { authorization: `Bearer ${secret()}` })).status, 401);
  assert.equal((await ask(web.port, route, { authorization: `Bearer ${accessToken}` })).status, 200);
});

test('the worker role becomes ready and accepts jobs from the same database', async () => {
  worker = await start('worker');
  const ready = await until('GET /readyz of the worker answers 200', async () => {
    const answer = await ask(worker.port, '/readyz');
    return answer.status === 200 && answer.body;
  }, START_LIMIT_MS, worker);
  assert.deepEqual(ready.checks, { bootstrap: 'ready', database: 'ready', provider: 'configured', queueAcceptance: 'accepting_claims' });
  assert.equal((await ask(worker.port, '/healthz')).status, 200);
});

test('the web role stays alive but not ready while Redis is out of reach, and recovers by itself', async () => {
  redis.shut();
  await until('GET /readyz answers 503 without Redis', async () => (await ask(web.port, '/readyz')).status === 503, CHANGE_LIMIT_MS, web);
  assert.equal((await ask(web.port, '/healthz')).status, 200);
  redis.open();
  await until('GET /readyz answers 200 again', async () => (await ask(web.port, '/readyz')).status === 200, CHANGE_LIMIT_MS, web);
});

test('the worker role loses readiness without PostgreSQL, and works again after at most one restart', async () => {
  database.worker.shut();
  await until('the worker is not ready without PostgreSQL', async () => (await ask(worker.port, '/readyz')).status !== 200, CHANGE_LIMIT_MS);
  database.worker.open();
  let restarted = false;
  await until('GET /readyz of the worker answers 200 again', async () => {
    // An idle worker ends itself with a failure. the Railway deployment policy has it started again then (restartPolicyType ON_FAILURE).
    if (hasEnded(worker)) {
      assert.notEqual(worker.child.exitCode, 0);
      assert.equal(restarted, false, `The worker ended again after its restart.\n${worker.tail()}`);
      restarted = true; worker = await start('worker');
    }
    return (await ask(worker.port, '/readyz')).status === 200;
  }, START_LIMIT_MS);
});

// When readiness returns is not asserted: the web role restores its schema state only with a later use of the database.
test('the web role stays alive but not ready while PostgreSQL is out of reach', async () => {
  database.web.shut();
  await until('GET /readyz answers 503 without PostgreSQL', async () => (await ask(web.port, '/readyz')).status === 503, CHANGE_LIMIT_MS, web);
  assert.equal((await ask(web.port, '/healthz')).status, 200);
  database.web.open();
});

test('no role asked the provider to generate anything', () => {
  // The worker may ask once for the list of models, which is free. This check refuses even that.
  assert.deepEqual(provider.requests.filter(request => request !== 'GET /v1/models'), []);
});

test('both roles end by themselves after SIGTERM', { skip: WINDOWS && 'Windows has no signal that a process can answer. Linux covers this.' }, async () => {
  // The launcher also answers 0 when the signal simply killed the role. That it was noticed, only the role itself can say.
  const noticed = { worker: /job_runner\.shutdown\.requested/u, web: /\[SHUTDOWN\] Completed graceful shutdown/u };
  for (const service of [worker, web]) {
    const processes = descendants(service.child.pid);
    service.child.kill('SIGTERM');
    const result = await Promise.race([service.ended, delay(DRAIN_LIMIT_MS, undefined, { ref: false })]);
    assert.deepEqual(result, { code: 0, signal: null }, `The ${service.kind} role did not end cleanly.\n${service.tail()}`);
    assert.ok(service.said(noticed[service.kind]), `The ${service.kind} role was killed instead of ending in an orderly way.\n${service.tail()}`);
    assert.deepEqual(await stillRunning(processes), [], `The ${service.kind} role left processes behind.`);
  }
});

test('no listener and no process is left', async () => {
  for (const service of [worker, web]) {
    assert.deepEqual(await end(service), []);
    assert.equal((await ask(service.port, '/healthz')).status, 0);
  }
});
