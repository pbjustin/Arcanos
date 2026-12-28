import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { createLocalHostedTopology, startLocalRedis } from './live-validation-hosted-local.mjs';
import { HOSTED_PROFILES } from './live-validation-hosted-profiles.mjs';
import { CANDIDATE_SHA, CONTROLLER_SHA, defer, scratch, TREE_SHA, writeSyntheticCandidate } from './live-validation-hosted-testkit.mjs';
import { callHosted, createHostedControllerKey, readHostedPrivateKey, sealHostedCommand } from './live-validation-hosted-wire.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
/** Programs with the names of PostgreSQL's own. The server never listens, as if it had ended right away, and cannot be stopped. */
function writeDatabasePrograms(directory) {
  mkdirSync(directory, { recursive: true });
  const programs = { postgres: 'echo "postgres (PostgreSQL) 18.6"', initdb: 'mkdir -p "$2" && : > "$2/pg_hba.conf"', createdb: 'exit 0', psql: 'exit 1', pg_ctl: 'for word in "$@"; do last="$word"; done; [ "$last" = start ]' };
  for (const [name, text] of Object.entries(programs)) writeFileSync(path.join(directory, name), '#!/bin/sh\n' + text + '\n', { mode: 0o755 });
  return directory;
}

test('the local topology runs the real entry points, replaces only the guard, and leaves nothing but the ledger', { skip: process.platform === 'win32' && 'The stand-ins for PostgreSQL are shell scripts.', timeout: 60_000 }, async t => {
  const candidateRoot = writeSyntheticCandidate(path.join(scratch(t), 'candidate')); const directory = path.join(scratch(t), 'topology'); const keys = createHostedControllerKey(); const privateKey = readHostedPrivateKey(keys.privateKey);
  writeFileSync(path.join(candidateRoot, 'dist/start-server.js'), "import { createServer } from 'node:http'; createServer((_request, response) => response.end('{\"ready\":true}')).listen(Number(process.env.PORT), process.env.HOST);");
  const topology = createLocalHostedTopology({ controllerRoot: ROOT, candidateRoot, controllerSha: CONTROLLER_SHA, candidateSha: CANDIDATE_SHA, treeSha: TREE_SHA, profile: HOSTED_PROFILES.get('core-daemon-foundation'), publicKey: keys.publicKey, directory, postgresBin: writeDatabasePrograms(path.join(scratch(t), 'bin')) });
  assert.deepEqual(await topology.stop(), { status: 'PASS', stopped: [], failures: [] }, 'nothing has been started yet');
  defer(t, () => topology.stop());
  const { origin } = await topology.start(); const identity = () => callHosted(origin, '/validation/identity', { body: sealHostedCommand(privateKey, 'identity', { runId: randomUUID() }) });
  const before = await identity(); await topology.restart('guard'); const after = await identity();
  assert.deepEqual([before.candidate.ready, before.candidate.candidateSha, before.guard.sourceSha256], [true, CANDIDATE_SHA, topology.expected.sourceSha256]);
  assert.deepEqual(['guard', 'ingress', 'candidate'].map(role => [before[role].bootId === after[role].bootId, before[role].deploymentId === after[role].deploymentId]), [[false, true], [true, true], [true, true]]);
  // The database had ended by itself. That is no failure: only a port that still answers would be one.
  const cleanup = await topology.stop(); assert.deepEqual([cleanup.status, cleanup.failures, [...cleanup.stopped].sort()], ['PASS', [], ['candidate', 'candidateControl', 'guard', 'ingress', 'postgres']]);
  assert.deepEqual([readdirSync(directory), readdirSync(path.join(directory, 'guard')).some(name => name.endsWith('.sqlite'))], [['guard'], true]); assert.ok(existsSync(candidateRoot));
  await assert.rejects(callHosted(origin, '/healthz', { method: 'GET' }), { code: 'LIVE_VALIDATION_HOSTED_ROLE_UNREACHABLE' });
});

/** A program with the name of the Redis server. It serves only what its input tells it, and answers like one that wants a password. */
function writeRedisProgram(file, { version = '7.4.12', serves = true } = {}) {
  const server = `let text = ''; process.stdin.on('data', chunk => { text += chunk; }).on('end', () => { const of = name => new RegExp('^' + name + ' (.*)$', 'm').exec(text)?.[1];
    const fs = require('node:fs'); const data = require('node:path').resolve(of('dir') ?? '.');
    fs.writeFileSync(${JSON.stringify(path.join(path.dirname(file), 'redis-saw.json'))}, JSON.stringify({ arguments: process.argv.slice(1), save: of('save'), appendonly: of('appendonly'),
      password: of('requirepass'), names: Object.keys(process.env), dir: of('dir'), cwd: process.cwd(), data, initial: fs.readdirSync(data) }));
    if (${serves}) require('node:net').createServer(socket => { socket.on('error', () => {}); socket.write('-NOAUTH\\r\\n'); }).listen(Number(of('port')), of('bind')); else process.exit(1); });`;
  writeFileSync(file, `#!/bin/sh\nif [ "$1" = --version ]; then echo "Redis server v=${version} sha=00000000:0 bits=64"; exit 0; fi\nexec '${process.execPath}' -e '${server.replaceAll("'", `'\\''`)}' "$@"\n`, { mode: 0o755 });
  return file;
}

test('a local Redis gets its password over its input, keeps nothing on disk, and ends completely', { skip: process.platform === 'win32' && 'Redis publishes no program for Windows.', timeout: 60_000 }, async t => {
  const directory = scratch(t); const program = writeRedisProgram(path.join(directory, 'redis-server'));
  const dump = path.join(directory, 'dump.rdb'); writeFileSync(dump, 'synthetic data');
  const redis = await startLocalRedis({ program, major: 7, directory }); defer(t, redis.stop); const { hostname, port, username, password } = new URL(redis.url);
  const saw = JSON.parse(readFileSync(path.join(directory, 'redis-saw.json'), 'utf8'));
  assert.deepEqual([hostname, Number(port), username, saw.password], ['127.0.0.2', redis.port, 'default', password], 'the address of a remote service');
  assert.deepEqual([saw.arguments, saw.save, saw.appendonly], [['-'], '""', 'no']); assert.ok(password.length >= 40 && !saw.names.some(name => /REDIS|PASSWORD/u.test(name)));
  assert.deepEqual([saw.initial, saw.dir, saw.cwd, path.dirname(saw.data)], [[], '.', saw.data, directory]);
  writeFileSync(path.join(saw.data, 'dump.rdb'), 'validation data');
  await redis.stop(); await assert.rejects(fetch(`http://${hostname}:${port}`), error => error.cause.code === 'ECONNREFUSED');
  assert.equal(existsSync(saw.data), false);
  // Another version, a program that ends at once, and none at all.
  const required = { code: 'LIVE_VALIDATION_HOSTED_REDIS_REQUIRED' };
  await assert.rejects(startLocalRedis({ program: writeRedisProgram(path.join(directory, 'redis-8'), { version: '8.0.1' }), major: 7, directory }), required);
  await assert.rejects(startLocalRedis({ program: writeRedisProgram(path.join(directory, 'redis-broken'), { serves: false }), major: 7, directory }), required);
  for (const missing of [undefined, path.join(directory, 'none')]) await assert.rejects(startLocalRedis({ program: missing, major: 7, directory }), required);
  assert.equal(readFileSync(dump, 'utf8'), 'synthetic data');
  assert.deepEqual(readdirSync(directory, { withFileTypes: true }).filter(entry => entry.isDirectory()), []);
});
