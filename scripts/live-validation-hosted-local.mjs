/**
 * The hosted topology as processes on this computer (shared infrastructure).
 *
 * It starts the same entry points, with the same settings, that Railway starts, plus the disposable services that the
 * profile declares. A local rehearsal therefore exercises the real guard, ledger, ingress, launcher, backend and
 * worker. It proves nothing about Railway itself: not its network, its edge, its volumes or its restarts.
 */
import { execFile, spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { createConnection, createServer } from 'node:net';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { promisify } from 'node:util';
import { createHostedTrustedManifest } from './live-validation-hosted-build.mjs';
import { createHostedCandidateManifest } from './live-validation-hosted-candidate.mjs';
import { requireHosted } from './live-validation-hosted-contract.mjs';
import { hostedSecret } from './live-validation-hosted-wire.mjs';

/**
 * Remove a directory and tell whether it is gone. An ending process or a virus scanner can hold a file for a moment,
 * so this tries for five seconds. The repetition of `rm` itself would wait again at every level, for hours in all.
 */
export async function removeHostedDirectory(directory) {
  for (let tries = 1; ; tries += 1) {
    await rm(directory, { recursive: true, force: true }).catch(() => { /* The check below decides. */ });
    if (!existsSync(directory)) return true;
    if (tries === 20) return false;
    await delay(250);
  }
}

const execute = promisify(execFile);
const SYSTEM = ['PATH', 'SystemRoot', 'WINDIR', 'PATHEXT', 'COMSPEC', 'SYSTEMDRIVE'];
const HOST = '127.0.0.1';
// The backend treats this address as a remote service, exactly as it treats a private name on Railway.
const SERVICE_HOST = '127.0.0.2';
const system = () => Object.fromEntries(SYSTEM.filter(name => process.env[name]).map(name => [name, process.env[name]]));
const freePort = (host = HOST) => new Promise((resolve, reject) => {
  const probe = createServer().once('error', reject);
  probe.listen(0, host, () => { const { port } = probe.address(); probe.close(() => resolve(port)); });
});
const refused = (port, host = HOST) => new Promise(resolve => {
  const socket = createConnection({ host, port });
  const finish = value => { socket.destroy(); resolve(value); };
  socket.once('connect', () => finish(false)); socket.once('error', () => finish(true)); socket.setTimeout(1_000, () => finish(true));
});

/**
 * A disposable Redis on the address that stands for a private service. Redis publishes no program for Windows, so a
 * profile that needs one runs in containers there. It reads its settings from its input, so the password is on no
 * command line and in no file, and it writes nothing to disk.
 */
export async function startLocalRedis({ program, major, directory }) {
  const required = 'LIVE_VALIDATION_HOSTED_REDIS_REQUIRED';
  requireHosted(program && existsSync(program), required);
  const { stdout } = await execute(program, ['--version'], { env: system(), windowsHide: true, timeout: 15_000 });
  requireHosted(Number(/ v=(\d+)\./u.exec(stdout)?.[1]) === major, required);
  const port = await freePort(SERVICE_HOST); const password = hostedSecret();
  // The topology directory may already contain a dump. Resolve Redis's data directory inside an empty private child.
  const data = mkdtempSync(path.resolve(directory, 'redis-'));
  let child; let exited;
  const stop = async () => {
    if (child?.pid && child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
    await exited;
    return removeHostedDirectory(data);
  };
  try {
    child = spawn(path.resolve(program), ['-'], { cwd: data, env: system(), windowsHide: true, stdio: ['pipe', 'ignore', 'ignore'] });
    exited = new Promise(resolve => { child.once('exit', resolve); child.once('error', resolve); });
    child.stdin.on('error', () => { /* It ended at once. The loop below notices. */ });
    child.stdin.end(`bind ${SERVICE_HOST}\nport ${port}\nrequirepass ${password}\ndir .\nsave ""\nappendonly no\n`);
    for (const deadline = Date.now() + 30_000; await refused(port, SERVICE_HOST); await delay(100)) {
      requireHosted(Date.now() < deadline && child.exitCode === null && child.signalCode === null && child.pid, required);
    }
    return { url: `redis://default:${password}@${SERVICE_HOST}:${port}`, port, stop };
  } catch (error) {
    requireHosted(await stop(), required, 'redis-files');
    throw error;
  }
}

export function createLocalHostedTopology({ controllerRoot, candidateRoot, controllerSha, candidateSha, treeSha, profile, publicKey, directory, postgresBin, redisBin }) {
  const roles = {}; const ports = {}; let cluster; let redis; let started = false;
  const program = name => path.join(postgresBin, process.platform === 'win32' ? name + '.exe' : name);
  const postgres = (name, args, extra = {}) => execute(program(name), args, { env: { ...system(), ...extra }, windowsHide: true, timeout: 60_000 });
  const manifests = path.join(directory, 'manifests');

  async function startPostgres() {
    requireHosted(postgresBin && existsSync(program('initdb')), 'LIVE_VALIDATION_HOSTED_POSTGRES_REQUIRED');
    const { stdout } = await postgres('postgres', ['--version']);
    requireHosted(Number(/ (\d+)\./u.exec(stdout)?.[1]) === profile.infrastructure.postgres.major, 'LIVE_VALIDATION_HOSTED_POSTGRES_REQUIRED');
    ports.postgres = await freePort(SERVICE_HOST);
    const data = path.join(directory, 'postgres'); const password = hostedSecret(); const passwordFile = path.join(manifests, 'postgres-password');
    writeFileSync(passwordFile, password, { mode: 0o600 });
    await postgres('initdb', ['-D', data, '-U', 'candidate', '-A', 'scram-sha-256', '--pwfile', passwordFile, '-E', 'UTF8', '--locale=C', '-N']);
    rmSync(passwordFile);
    appendFileSync(path.join(data, 'pg_hba.conf'), '\nhost all all 127.0.0.0/8 scram-sha-256\n');
    // pg_ctl drops an administrator's rights on Windows. PostgreSQL refuses to run with them. On Linux an ordinary user
    // often may not write to the usual folder for its socket, and nobody needs one here.
    const control = spawn(program('pg_ctl'), ['-D', data, '-o', `-p ${ports.postgres} -h ${SERVICE_HOST} -c unix_socket_directories=`, '-l', path.join(manifests, 'postgres.log'), '-w', 'start'],
      { env: system(), windowsHide: true, stdio: 'ignore' });
    const code = await new Promise((resolve, reject) => { control.once('error', reject); control.once('exit', resolve); });
    cluster = data;
    requireHosted(code === 0, 'LIVE_VALIDATION_HOSTED_POSTGRES_REQUIRED');
    await postgres('createdb', ['-h', SERVICE_HOST, '-p', String(ports.postgres), '-U', 'candidate', 'candidate'], { PGPASSWORD: password });
    return `postgresql://candidate:${password}@${SERVICE_HOST}:${ports.postgres}/candidate?sslmode=disable`;
  }
  function spawnRole(role) {
    const entry = roles[role];
    const child = spawn(process.execPath, [path.join(controllerRoot, 'scripts/start-live-validation-hosted.mjs')],
      { cwd: directory, env: entry.env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    entry.child = child;
    entry.exited = new Promise(resolve => { child.once('exit', resolve); child.once('error', resolve); });
    entry.ready = new Promise((resolve, reject) => {
      let output = '';
      const read = chunk => {
        output = (output + chunk).slice(-4_096);
        if (output.includes('LIVE_VALIDATION_HOSTED_ROLE_READY')) resolve();
        const code = /^(LIVE_VALIDATION|DEPLOYMENT|EGRESS)_[A-Z0-9_]+$/mu.exec(output)?.[0];
        if (code) entry.code = code;
      };
      child.stdout.on('data', read); child.stderr.on('data', read);
      entry.exited.then(() => reject(Object.assign(new Error('role stopped'), { code: entry.code ?? 'LIVE_VALIDATION_HOSTED_ROLE_START_BLOCKED' })));
    });
    entry.ready.catch(() => { /* Reported by whoever waits for the role. */ });
  }
  /** End one role with everything below it. Only processes that this topology started are touched. */
  async function kill(role) {
    const { child, exited } = roles[role] ?? {};
    if (!child || child.exitCode !== null || child.signalCode !== null) return;
    if (process.platform === 'win32') await execute(path.join(process.env.SystemRoot, 'System32/taskkill.exe'), ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true }).catch(() => child.kill('SIGKILL'));
    else child.kill('SIGTERM');
    await Promise.race([exited, delay(10_000).then(() => child.kill('SIGKILL'))]);
    await exited;
  }

  async function start() {
    started = true;
    for (const name of ['guard', 'candidate', 'manifests']) mkdirSync(path.join(directory, name), { recursive: true, mode: 0o700 });
    const databaseUrl = profile.infrastructure.postgres ? await startPostgres() : undefined;
    if (profile.infrastructure.redis) { redis = await startLocalRedis({ program: redisBin, major: profile.infrastructure.redis.major, directory }); ports.redis = redis.port; }
    for (const name of ['guard', 'ingress', 'candidateControl', 'candidate']) ports[name] = await freePort();
    const candidateManifest = createHostedCandidateManifest({ directory: candidateRoot, candidateSha, treeSha, controllerSha });
    writeFileSync(path.join(manifests, 'trusted.json'), JSON.stringify(createHostedTrustedManifest({ root: controllerRoot, controllerSha })));
    writeFileSync(path.join(manifests, 'candidate.json'), JSON.stringify(candidateManifest));
    const origin = name => `http://${HOST}:${ports[name]}`;
    const [projectId, environmentId] = [randomUUID(), randomUUID()];
    const environment = (role, port, settings) => ({ ...system(), PORT: String(port), RAILWAY_PROJECT_ID: projectId, RAILWAY_ENVIRONMENT_ID: environmentId,
      RAILWAY_SERVICE_ID: randomUUID(), RAILWAY_DEPLOYMENT_ID: randomUUID(), RAILWAY_GIT_COMMIT_SHA: controllerSha,
      ...Object.fromEntries(Object.entries({ ROLE: role, CONTROLLER_PUBLIC_KEY: publicKey, LISTEN_HOST: HOST,
        TRUSTED_MANIFEST: path.join(manifests, 'trusted.json'), ...settings }).map(([name, value]) => ['ARCANOS_VALIDATION_' + name, value])) });
    const ledger = path.join(directory, 'guard'); // Railway tells a service where its volume is mounted.
    roles.guard = { env: { ...environment('guard', ports.guard, { DATA_DIR: ledger }), RAILWAY_VOLUME_MOUNT_PATH: ledger } };
    roles.ingress = { env: environment('ingress', ports.ingress, { GUARD_ORIGIN: origin('guard'), CANDIDATE_ORIGIN: origin('candidate'),
      CANDIDATE_CONTROL_ORIGIN: origin('candidateControl') }) };
    roles.candidate = { env: environment('candidate', ports.candidateControl, { GUARD_ORIGIN: origin('guard'), CANDIDATE_SHA: candidateSha, PROFILE: profile.id,
      BACKEND_PORT: String(ports.candidate), APP_DIR: realpathSync(candidateRoot), STATE_DIR: path.join(directory, 'candidate'),
      CANDIDATE_MANIFEST: path.join(manifests, 'candidate.json'), ...(databaseUrl ? { DATABASE_URL: databaseUrl, PSQL: program('psql') } : {}),
      ...(redis ? { REDIS_URL: redis.url } : {}) }) };
    for (const role of Object.keys(roles)) spawnRole(role);
    await Promise.all(Object.values(roles).map(entry => entry.ready));
    return { origin: origin('ingress') };
  }

  return Object.freeze({
    kind: 'local', start,
    expected: { controllerSha, sourceSha256: createHostedTrustedManifest({ root: controllerRoot, controllerSha }).sourceSha256 },
    /** Railway restarts a container inside the same deployment, so the deployment identifier stays the same. */
    async restart(role) { await kill(role); spawnRole(role); await roles[role].ready; },
    async stop() {
      if (!started) return { status: 'PASS', stopped: [], failures: [] };
      const failures = [];
      for (const role of ['ingress', 'candidate', 'guard']) await kill(role).catch(() => failures.push(role));
      if (cluster) await postgres('pg_ctl', ['-D', cluster, '-m', 'immediate', '-w', 'stop']).catch(() => { /* It may have ended already. The check below decides. */ });
      if (redis && !await redis.stop()) failures.push('redis-files');
      for (const [name, port] of Object.entries(ports)) if (!await refused(port, ['postgres', 'redis'].includes(name) ? SERVICE_HOST : HOST)) failures.push(`${name}-listener`);
      // The ledger stays with the receipts. The database, its content and the backend's state do not.
      for (const name of ['postgres', 'candidate', 'manifests']) {
        if (!await removeHostedDirectory(path.join(directory, name))) failures.push(`${name}-files`);
      }
      return { status: failures.length ? 'FAIL' : 'PASS', stopped: Object.keys(ports), failures };
    }
  });
}
