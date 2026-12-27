import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { setImmediate as nextTurn, setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { assertHostedTrustedManifest, createHostedTrustedManifest } from './live-validation-hosted-build.mjs';
import { assertHostedCandidateManifest, createHostedCandidate, createHostedCandidateManifest, hostedCandidateEnvironment, hostedEvidenceCommand, readHostedEvidence, readHostedEvidenceRows } from './live-validation-hosted-candidate.mjs';
import { HOSTED_PROFILES } from './live-validation-hosted-profiles.mjs';
import { CANDIDATE_SHA, CONTROLLER_SHA, defer, freePort, registryOf, lessonDefinition, PROVIDER_KEY, roleIdentity, scratch, TREE_SHA, writeSyntheticCandidate } from './live-validation-hosted-testkit.mjs';
import { callHosted, createHostedControllerKey, listenHosted, readHostedPrivateKey, readHostedPublicKey, sealHostedCommand, sealHostedMessage, sha256 } from './live-validation-hosted-wire.mjs';
import { createHostedAuthorization } from './live-validation-hosted-authorization.mjs';
import { LIVE_VALIDATION_PRODUCTION_ENVIRONMENT_ID } from './live-validation-target.mjs';
import { HOSTED_LIFETIME_MS, HOSTED_LINGER_MS, readHostedRoleSettings, startHostedRole } from './start-live-validation-hosted.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const refused = code => ({ code });
const build = { candidateSha: CANDIDATE_SHA, controllerSha: CONTROLLER_SHA };
const railway = (change = {}) => ({ RAILWAY_PROJECT_ID: randomUUID(), RAILWAY_ENVIRONMENT_ID: randomUUID(), RAILWAY_SERVICE_ID: randomUUID(), RAILWAY_DEPLOYMENT_ID: randomUUID(), RAILWAY_GIT_COMMIT_SHA: CONTROLLER_SHA, ...change });

test('the launcher starts only the build that trusted code measured', t => {
  const directory = writeSyntheticCandidate(path.join(scratch(t), 'app'));
  const manifest = createHostedCandidateManifest({ directory, treeSha: TREE_SHA, ...build });
  assert.match(assertHostedCandidateManifest(manifest, { directory, ...build }), /^[a-f0-9]{64}$/u);
  for (const change of [{ candidateSha: '1'.repeat(40) }, { controllerSha: '1'.repeat(40) }]) {
    assert.throws(() => assertHostedCandidateManifest(manifest, { directory, ...build, ...change }), refused('LIVE_VALIDATION_BUILD_MANIFEST_MISMATCH'));
  }
  assert.throws(() => assertHostedCandidateManifest({ ...manifest, treeSha: 'main' }, { directory, ...build }), refused('LIVE_VALIDATION_BUILD_MANIFEST_MISMATCH'));
  writeFileSync(path.join(directory, 'workers/dist/index.js'), '// changed after the build\n');
  assert.throws(() => assertHostedCandidateManifest(manifest, { directory, ...build }), refused('DEPLOYMENT_COMPILED_CONTENT_MISMATCH'));
  mkdirSync(path.join(directory, 'dist/extra')); writeFileSync(path.join(directory, 'workers/dist/index.js'), '// workers/dist\n'); writeFileSync(path.join(directory, 'dist/extra/added.js'), '');
  assert.throws(() => assertHostedCandidateManifest(manifest, { directory, ...build }), refused('DEPLOYMENT_COMPILED_CONTENT_MISMATCH'), 'an added file counts as well');
});

test('a role starts only the trusted files that its image recorded', t => {
  const manifest = createHostedTrustedManifest({ root: ROOT, controllerSha: CONTROLLER_SHA });
  assert.equal(assertHostedTrustedManifest(manifest, { root: ROOT, controllerSha: CONTROLLER_SHA }).sourceSha256, manifest.sourceSha256);
  assert.throws(() => assertHostedTrustedManifest(manifest, { root: ROOT, controllerSha: '1'.repeat(40) }), refused('LIVE_VALIDATION_BUILD_MANIFEST_MISMATCH'), 'Railway deployed another commit');
  assert.throws(() => assertHostedTrustedManifest({ ...manifest, sourceSha256: '1'.repeat(64) }, { root: ROOT, controllerSha: CONTROLLER_SHA }), refused('LIVE_VALIDATION_BUILD_MANIFEST_MISMATCH'));
  // The command that the images run writes the same record, once.
  const file = path.join(scratch(t), 'trusted.json');
  const args = [path.join(ROOT, 'scripts/live-validation-hosted-build.mjs'), 'trusted', file, CONTROLLER_SHA, ROOT];
  execFileSync(process.execPath, args);
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), manifest);
  assert.equal(spawnSync(process.execPath, args, { encoding: 'utf8' }).status, 1);
});

test('the registered profile gives the real backend no inherited or real credential', () => {
  const profile = HOSTED_PROFILES.get('core-daemon-foundation');
  const environment = hostedCandidateEnvironment({ profile, state: path.resolve('/state'), host: '::', port: 8080, databaseUrl: 'postgresql://candidate:generated@candidate-postgres.railway.internal:5432/candidate?sslmode=disable',
    guardOrigin: 'http://provider-guard.railway.internal:8081', providerToken: 'sk-validation-token', egressLog: path.resolve('/state/egress.log'),
    source: { PATH: '/bin', OPENAI_API_KEY: PROVIDER_KEY, RAILWAY_TOKEN: 'x', ARCANOS_VALIDATION_DATABASE_URL: 'x', DATABASE_URL: 'postgresql://production', REDIS_URL: 'x', NODE_OPTIONS: '--inspect' } });
  assert.deepEqual([environment.OPENAI_BASE_URL, environment.OPENAI_API_KEY, environment.PATH], ['http://provider-guard.railway.internal:8081/v1', 'sk-validation-token', '/bin']);
  assert.equal(environment.ARCANOS_VALIDATION_EGRESS_ALLOW, 'provider-guard.railway.internal:8081,candidate-postgres.railway.internal:5432');
  assert.match(environment.ARCANOS_JOB_READ_CAPABILITY_SECRET, /^[A-Za-z0-9_-]{43}$/u);
  assert.ok(!Object.keys(environment).some(name => /^(?:RAILWAY_|NODE_OPTIONS|REDIS)/u.test(name)));
  assert.ok(!JSON.stringify(environment).includes(PROVIDER_KEY) && !environment.DATABASE_URL.includes('production'));
});

test('a declared Redis reaches the backend and its list of destinations, and nothing else does', () => {
  const profile = registryOf(lessonDefinition()).get('synthetic-lesson');
  const of = redisUrl => hostedCandidateEnvironment({ profile, state: path.resolve('/state'), host: '::', port: 8080, redisUrl, guardOrigin: 'http://provider-guard.railway.internal:8081', providerToken: 'sk-validation-token',
    egressLog: path.resolve('/state/egress.log'), source: { REDIS_URL: 'redis://production.example.com:6379', REDISHOST: 'x' } });
  const address = 'redis://default:generated@candidate-redis.railway.internal:6379';
  assert.deepEqual([of(address).REDIS_URL, of(address).ARCANOS_VALIDATION_EGRESS_ALLOW], [address, 'provider-guard.railway.internal:8081,candidate-redis.railway.internal:6379']);
  assert.deepEqual([of('redis://default:generated@candidate-redis.railway.internal').ARCANOS_VALIDATION_EGRESS_ALLOW], ['provider-guard.railway.internal:8081,candidate-redis.railway.internal:6379'], 'the default port');
  assert.deepEqual(Object.keys(of(undefined)).filter(name => /REDIS/u.test(name)), []);
});

test('a reviewed statement runs in a session that cannot write, and sees no credential of this process', () => {
  const { args, options } = hostedEvidenceCommand({ sql: 'SELECT 1', databaseUrl: 'postgresql://candidate@127.0.0.2:5432/candidate', source: { PATH: '/bin', OPENAI_API_KEY: PROVIDER_KEY, PGOPTIONS: '-c default_transaction_read_only=off', PGPASSWORD: 'x' } });
  assert.deepEqual(args.slice(-3), ['-c', 'SELECT 1', 'postgresql://candidate@127.0.0.2:5432/candidate']); assert.ok(args.includes('-X'), 'no start file of the user is read');
  assert.deepEqual(options.env, { PATH: '/bin', PGCONNECT_TIMEOUT: '5', PGOPTIONS: '-c default_transaction_read_only=on -c statement_timeout=5000' });
});

test('evidence that the database did not give is missing, and never empty', async () => {
  const statement = { id: 'gpt-jobs', sql: 'SELECT status FROM job_data' }; const calls = [];
  const read = reply => readHostedEvidence(statement, { psql: 'psql', databaseUrl: 'postgresql://candidate@127.0.0.2:5432/candidate', execute: (file, args, options, done) => { calls.push([file, args.at(-2), /read_only=on/u.test(options.env.PGOPTIONS)]); done(...reply); } });
  assert.deepEqual(await read([null, 'completed|0|7\n']), ['gpt-jobs', [['completed', '0', '7']]]);
  assert.deepEqual(await read([null, '']), ['gpt-jobs', []]);
  assert.deepEqual(await read([new Error('connection refused'), 'completed|0|7\n']), ['gpt-jobs', null]);
  assert.deepEqual(calls, Array(3).fill(['psql', statement.sql, true]));
});

test('database evidence keeps states and counters, and no text that the candidate wrote', () => {
  assert.deepEqual(readHostedEvidenceRows('completed|0|7\r\nfailed||1\n'), [['completed', '0', '7'], ['failed', '', '1']]);
  assert.deepEqual(readHostedEvidenceRows('Why is my display flickering?|0|' + 'x'.repeat(65) + '\n'), [[null, '0', null]]);
  assert.equal(readHostedEvidenceRows('a\n'.repeat(500)).length, 64);
  assert.deepEqual(readHostedEvidenceRows(''), []);
});

test('a profile gets exactly the database that it declares', t => {
  const directory = writeSyntheticCandidate(path.join(scratch(t), 'app')); const { publicKey } = createHostedControllerKey();
  const create = change => createHostedCandidate({ registry: registryOf(lessonDefinition()), profileId: 'synthetic-lesson', publicKey: readHostedPublicKey(publicKey),
    identity: roleIdentity('candidate', { candidateSha: CANDIDATE_SHA }), manifest: createHostedCandidateManifest({ directory, treeSha: TREE_SHA, ...build }), directory, state: scratch(t), guardOrigin: 'http://127.0.0.1:8081', backendPort: 8080, ...change });
  assert.throws(() => create({ registry: HOSTED_PROFILES, profileId: 'core-daemon-foundation' }), refused('LIVE_VALIDATION_HOSTED_DATABASE_REQUIRED'));
  // Only the disposable database. Nobody sees the value of this setting beforehand, so the role has to refuse any other one.
  const core = databaseUrl => create({ registry: HOSTED_PROFILES, profileId: 'core-daemon-foundation', databaseUrl });
  for (const databaseUrl of ['postgresql://candidate:generated@candidate-postgres.railway.internal:5432/candidate?sslmode=disable', 'postgresql://candidate:generated@127.0.0.2:54321/candidate']) assert.ok(core(databaseUrl).identity, databaseUrl);
  for (const databaseUrl of ['postgresql://postgres:x@production-db.proxy.rlwy.net:41234/railway', 'postgresql://postgres:x@10.0.0.1:5432/railway', 'postgresql://postgres:x@candidate-postgres.railway.internal.example.com/x', 'mysql://candidate-postgres.railway.internal/x', 'candidate-postgres.railway.internal',
    'postgresql://candidate@candidate-postgres.railway.internal/candidate?host=production-db.proxy.rlwy.net']) assert.throws(() => core(databaseUrl), refused('LIVE_VALIDATION_HOSTED_ORIGIN_INVALID'), databaseUrl);
  // The same rule for Redis. A profile that declares none does not even look at the setting.
  const redis = registryOf(lessonDefinition({ infrastructure: { postgres: null, redis: { major: 7 }, workers: 0, nativeWindowsClient: false } }));
  assert.throws(() => create({ registry: redis }), refused('LIVE_VALIDATION_HOSTED_REDIS_REQUIRED'));
  for (const redisUrl of ['redis://default:generated@candidate-redis.railway.internal:6379', 'redis://default:generated@127.0.0.2:63790']) assert.ok(create({ registry: redis, redisUrl }).identity, redisUrl);
  for (const redisUrl of ['redis://default:x@cache.proxy.rlwy.net:41234', 'redis://default:x@10.0.0.1:6379', 'rediss://default:x@candidate-redis.railway.internal:6379', 'redis://default:x@candidate-redis.railway.internal.example.com:6379',
    'redis://candidate-redis.railway.internal:6379?host=cache.example.com', 'candidate-redis.railway.internal:6379']) assert.throws(() => create({ registry: redis, redisUrl }), refused('LIVE_VALIDATION_HOSTED_ORIGIN_INVALID'), redisUrl);
  assert.ok(create({ redisUrl: 'redis://cache.example.com' }).identity);
  assert.throws(() => create({ profileId: 'gaming-guide' }), refused('LIVE_VALIDATION_HOSTED_PROFILE_UNREGISTERED'));
  for (const guardOrigin of ['https://api.openai.com', 'http://provider-guard.railway.internal', 'http://10.0.0.1:8081', 'http://provider-guard.railway.internal:8081/x', 'http://a@provider-guard.railway.internal:8081']) {
    assert.throws(() => create({ guardOrigin }), refused('LIVE_VALIDATION_HOSTED_ORIGIN_INVALID'), guardOrigin);
  }
});

test('a backend that does not become ready fails the start and leaves its own words', { timeout: 30_000 }, async t => {
  const directory = writeSyntheticCandidate(path.join(scratch(t), 'app')); const state = path.join(scratch(t), 'state');
  writeFileSync(path.join(directory, 'dist/server.js'), "console.error('no database'); process.exitCode = 3;");
  const candidate = createHostedCandidate({ registry: registryOf(lessonDefinition()), profileId: 'synthetic-lesson', publicKey: readHostedPublicKey(createHostedControllerKey().publicKey),
    identity: roleIdentity('candidate', { candidateSha: CANDIDATE_SHA }), manifest: createHostedCandidateManifest({ directory, treeSha: TREE_SHA, ...build }), directory, state, guardOrigin: 'http://127.0.0.1:8081', backendHost: '127.0.0.1', backendPort: await freePort() });
  let spawned = 0;
  const started = createHostedCandidate({ registry: registryOf(lessonDefinition()), profileId: 'synthetic-lesson', publicKey: readHostedPublicKey(createHostedControllerKey().publicKey), identity: roleIdentity('candidate', { candidateSha: CANDIDATE_SHA }),
    manifest: createHostedCandidateManifest({ directory, treeSha: TREE_SHA, ...build }), directory, state: path.join(scratch(t), 'other'), guardOrigin: 'http://127.0.0.1:8081', backendHost: '127.0.0.1', backendPort: await freePort(), onSpawned: () => { spawned += 1; } });
  await Promise.all([candidate, started].map(item => assert.rejects(item.start(), refused('LIVE_VALIDATION_HOSTED_CANDIDATE_NOT_READY'))));
  assert.equal(spawned, 1, 'rights are given up as soon as the backend runs, not when it is ready');
  assert.match(candidate.startLog(), /no database/u);
  // The folder belongs to the backend. What it puts in place of its log later is not what this process reads.
  if (process.platform !== 'win32') { renameSync(path.join(state, 'backend.log'), path.join(state, 'moved.log')); writeFileSync(path.join(state, 'backend.log'), 'another file'); assert.match(candidate.startLog(), /no database/u); }
  await Promise.all([candidate, started].map(item => item.stop()));
  assert.equal(candidate.startLog(), '');
  // In the same place a second backend would inherit whatever the first one left there, for example a link.
  await assert.rejects(candidate.start(), { code: 'EEXIST' });
});

/** A launcher on loopback, and a controller that can sign for it. */
async function startLauncher(t, { definition = lessonDefinition(), worker, backend, mode = 'rehearsal', ...options } = {}) {
  const directory = writeSyntheticCandidate(path.join(scratch(t), 'app')); const state = path.join(scratch(t), 'state');
  if (worker) { mkdirSync(path.join(directory, 'dist/workers')); writeFileSync(path.join(directory, 'dist/workers/jobRunner.js'), worker); }
  if (backend) writeFileSync(path.join(directory, 'dist/server.js'), backend);
  const keys = createHostedControllerKey(); const privateKey = readHostedPrivateKey(keys.privateKey); const registry = registryOf(definition); const profile = registry.get(definition.id);
  const roles = { guard: roleIdentity('guard'), ingress: roleIdentity('ingress'), candidate: roleIdentity('candidate', { candidateSha: CANDIDATE_SHA }) };
  const candidate = createHostedCandidate({ registry, profileId: profile.id, publicKey: readHostedPublicKey(keys.publicKey), identity: roles.candidate, manifest: createHostedCandidateManifest({ directory, treeSha: TREE_SHA, ...build }),
    directory, state, guardOrigin: 'http://127.0.0.1:8081', databaseUrl: 'postgresql://candidate@127.0.0.2:5432/candidate', backendHost: '127.0.0.1', backendPort: await freePort(), ...options });
  const server = await listenHosted(candidate.handler, { port: 0, host: '127.0.0.1' }); const origin = `http://127.0.0.1:${server.port}`;
  defer(t, async () => { await candidate.stop(); await server.close(); });
  const token = 'mock-token'; const runId = randomUUID();
  return { candidate, state, token, identity: () => callHosted(origin, '/identity', { method: 'GET' }),
    command: (action, detail) => callHosted(origin, '/' + action, { body: sealHostedCommand(privateKey, action, { runId, detail }) }),
    admit: () => callHosted(origin, '/admission', { body: sealHostedMessage(privateKey, createHostedAuthorization({ runId, attempt: 1, mode, rehearsal: mode === 'paid' ? null : 'normal', pr: { prNumber: null, baseSha: null, commitSha: CANDIDATE_SHA },
      controllerSha: CONTROLLER_SHA, planSha256: sha256('plan'), profile, profileSha256: registry.digest(profile.id), targetSha256: sha256('target'), candidateManifestSha256: candidate.identity.manifestSha256, roles,
      credentials: { clientSha256: sha256(token), ingressSha256: sha256('ingress'), providerSha256: candidate.identity.providerSha256 } })) }) };
}
const until = async (condition, what) => { for (let tries = 0; !await condition(); tries += 1) { assert.ok(tries < 200, what); await delay(50); } };

test('a client next to the candidate starts once, answers at once, and its result can be read again', { timeout: 60_000 }, async t => {
  const definition = change => lessonDefinition({ rehearsalDriver: 'railway-python', ...change }); const calls = []; let finish;
  const createClient = profile => ({ run: input => { calls.push([profile.id, input]); return new Promise((resolve, reject) => { finish = { resolve, reject }; }); }, stop() {} });
  const { candidate, admit, command, token } = await startLauncher(t, { definition: definition(), createClient }); await candidate.start(); await admit();
  await assert.rejects(command('result'), refused('LIVE_VALIDATION_HOSTED_CLIENT_NOT_STARTED'));
  await assert.rejects(command('client', { token: 'another' }), refused('LIVE_VALIDATION_HOSTED_CLIENT_FORBIDDEN'), 'only with the credential of this run');
  assert.deepEqual(await command('client', { token }), { started: true });
  for (let read = 0; read < 2; read += 1) assert.deepEqual(await command('result'), { finished: false });
  await assert.rejects(command('client', { token }), refused('LIVE_VALIDATION_RUN_REPLAY_FORBIDDEN'));
  finish.resolve({ id: 'railway-python', completed: true });
  await until(async () => (await command('result')).finished, 'the receipt arrives');
  for (let read = 0; read < 2; read += 1) assert.deepEqual(await command('result'), { finished: true, receipt: { id: 'railway-python', completed: true } });
  await assert.rejects(command('client', { token }), refused('LIVE_VALIDATION_RUN_REPLAY_FORBIDDEN'), 'also after it has finished');
  assert.equal(calls.length, 1); const [[profileId, input]] = calls;
  assert.deepEqual([profileId, input.token, input.mode, input.rehearsal, input.signal instanceof AbortSignal], ['synthetic-lesson', token, 'rehearsal', 'normal', true]);

  // A client that fails leaves one closed code, and no text of its own.
  const failing = await startLauncher(t, { definition: definition(), createClient: () => ({ run: async () => { throw Object.assign(new Error('the prompt was: secret'), { code: 'LIVE_VALIDATION_HOSTED_PYTHON_FAILED' }); }, stop() {} }) });
  await failing.candidate.start(); await failing.admit(); await failing.command('client', { token }); await until(async () => (await failing.command('result')).finished, 'the failure arrives');
  assert.deepEqual(await failing.command('result'), { finished: true, code: 'LIVE_VALIDATION_HOSTED_PYTHON_FAILED' });
});

test('a paid run may use the client next to the candidate only if its profile says so', { timeout: 60_000 }, async t => {
  const started = []; const createClient = () => ({ run: async input => { started.push(input.mode); return {}; }, stop() {} });
  for (const [remoteModes, allowed] of [[undefined, false], [['rehearsal'], false], [['rehearsal', 'paid'], true]]) {
    const { candidate, admit, command, token } = await startLauncher(t, { mode: 'paid', createClient, definition: lessonDefinition({ rehearsalDriver: 'railway-python', ...(remoteModes ? { remoteModes } : {}) }) });
    await candidate.start(); await admit();
    if (allowed) assert.deepEqual(await command('client', { token }), { started: true });
    else await assert.rejects(command('client', { token }), refused('LIVE_VALIDATION_HOSTED_CLIENT_FORBIDDEN'), String(remoteModes));
  }
  // A profile without such a client has none to start, whatever the launcher could offer.
  const { candidate, admit, command, token } = await startLauncher(t, { createClient }); await candidate.start(); await admit();
  await assert.rejects(command('client', { token }), refused('LIVE_VALIDATION_HOSTED_CLIENT_FORBIDDEN'));
  assert.deepEqual(started, ['paid']);
});

const WORKER = `import { existsSync, writeFileSync } from 'node:fs';
const own = await fetch('http://127.0.0.1:' + process.env.PORT + '/ready').then(reply => reply.json(), () => ({ ready: false }));
writeFileSync('worker-saw.json', JSON.stringify({ kind: process.env.ARCANOS_PROCESS_KIND, runs: process.env.RUN_WORKERS, backendReady: own.ready, key: process.env.OPENAI_API_KEY, database: process.env.DATABASE_URL }));
setInterval(() => { if (existsSync('say-ready')) console.log('ARCANOS_WORKER_BOOTSTRAP_READY_V1'); if (existsSync('end-worker')) process.exit(5); }, 50);`;
/** A backend that needs a second. A worker that does not wait for it finds nobody there. */
const SLOW_BACKEND = "import { createServer } from 'node:http'; setTimeout(() => createServer((_request, response) => response.end('{\"ready\":true}')).listen(Number(process.env.PORT), process.env.HOST), 1000);";
const withWorker = lessonDefinition({ infrastructure: { postgres: { major: 18 }, redis: null, workers: 1, nativeWindowsClient: false } });

test('the worker starts behind the backend, is reported, ends with it, and never starts again', { timeout: 60_000 }, async t => {
  const exits = []; const { candidate, identity, state, admit, command } = await startLauncher(t, { definition: withWorker, worker: WORKER, backend: SLOW_BACKEND, onExit: reason => exits.push(reason) });
  const starting = candidate.start(); const saw = () => JSON.parse(readFileSync(path.join(state, 'worker-saw.json'), 'utf8'));
  await until(() => existsSync(path.join(state, 'worker-saw.json')), 'the worker begins'); await delay(300);
  const before = await identity(); assert.deepEqual([before.ready, before.worker], [false, { ready: false, exited: null }], 'a running process alone is not a ready one');
  writeFileSync(path.join(state, 'say-ready'), ''); await starting;
  const { kind, runs, backendReady, key, database } = saw();
  assert.deepEqual([kind, runs, backendReady, database], ['worker', 'true', true, 'postgresql://candidate@127.0.0.2:5432/candidate'], 'the backend had prepared the database by then');
  assert.equal(sha256(key), candidate.identity.providerSha256, 'both processes spend from the same guarded run');
  const after = await identity(); assert.deepEqual([after.ready, after.worker], [true, { ready: true, exited: null }]);
  await admit(); assert.deepEqual((await command('evidence')).worker, { ready: true, exited: null });

  writeFileSync(path.join(state, 'end-worker'), ''); await until(async () => (await identity()).worker.exited !== null, 'the worker ends'); await delay(300);
  const lost = await command('evidence'); assert.deepEqual([lost.ready, lost.exited, lost.worker, exits], [false, null, { ready: false, exited: 5 }, ['BACKEND_STOPPED']]);
  await candidate.stop(); assert.notEqual((await identity()).exited, null, 'the backend ends with the launcher');
});

test('a worker that does not get ready fails the start, and no role of it is given to a profile without one', { timeout: 60_000 }, async t => {
  const broken = await startLauncher(t, { definition: withWorker, worker: "console.error('no such table'); process.exitCode = 1;" });
  await assert.rejects(broken.candidate.start(), refused('LIVE_VALIDATION_HOSTED_WORKER_NOT_READY')); assert.match(broken.candidate.startLog(), /no such table/u);
  const without = await startLauncher(t, { worker: WORKER }); await without.candidate.start();
  assert.deepEqual([Object.hasOwn(await without.identity(), 'worker'), existsSync(path.join(without.state, 'worker-saw.json')), existsSync(path.join(without.state, 'worker.log'))], [false, false, false]);
  // It waits for the backend. If that never serves, no line of the worker has run, and its process ends with the launcher.
  const waiting = await startLauncher(t, { definition: withWorker, worker: WORKER, backend: 'process.exitCode = 3;' });
  await assert.rejects(waiting.candidate.start(), refused('LIVE_VALIDATION_HOSTED_CANDIDATE_NOT_READY')); await waiting.candidate.stop();
  assert.deepEqual([existsSync(path.join(waiting.state, 'worker-saw.json')), (await waiting.identity()).worker.exited !== null], [false, true]);
});

test('the preload lets the backend reach its guard, its database and itself, and nothing else', { timeout: 30_000 }, async t => {
  const directory = scratch(t); const log = path.join(directory, 'egress.log'); const script = path.join(directory, 'probe.mjs');
  const [own, guard, other] = [await freePort(), await freePort(), await freePort()];
  writeFileSync(script, `
    import { createServer, connect } from 'node:net'; import dns from 'node:dns'; import dnsPromises, { lookup, resolve4 } from 'node:dns/promises'; import dgram from 'node:dgram';
    const listen = (port, host) => new Promise((resolve, reject) => { const server = createServer(socket => socket.end()).once('error', reject).listen(port, host, () => resolve(server)); });
    const outcome = async work => { try { await work(); return 'OK'; } catch (error) { return error.cause?.code ?? error.code; } };
    const open = (...args) => new Promise((resolve, reject) => { const socket = connect(...args); socket.once('connect', () => { socket.destroy(); resolve(); }); socket.once('error', reject); });
    const servers = [];
    const result = { listenAll: await outcome(async () => servers.push(await listen(${own}, '::'))), listenGuard: await outcome(async () => servers.push(await listen(${guard}, '127.0.0.1'))), listenOther: await outcome(async () => servers.push(await listen(${other}, '127.0.0.1'))),
      own: await outcome(() => open(${own}, '127.0.0.1')), guard: await outcome(() => open({ host: '127.0.0.1', port: ${guard} })), localhost: await outcome(() => lookup('localhost')),
      otherPort: await outcome(() => open(${other}, '127.0.0.1')), otherAddress: await outcome(() => open(443, '192.0.2.1')), otherName: await outcome(() => open(443, 'example.com')),
      fetch: await outcome(() => fetch('https://api.openai.com/v1/models')), lookup: await outcome(() => lookup('example.com')), resolve: await outcome(() => resolve4('example.com')),
      callback: await outcome(() => new Promise((resolve, reject) => dns.lookup('example.com', error => error ? reject(error) : resolve()))), reverse: await outcome(async () => dns.reverse('192.0.2.1', () => {})),
      resolver: await outcome(() => new dnsPromises.Resolver().resolve4('example.com')), callbackResolver: await outcome(async () => new dns.Resolver().resolve4('example.com', () => {})),
      datagram: await outcome(async () => dgram.createSocket('udp4')), pipe: await outcome(() => open({ path: process.platform === 'win32' ? '\\\\\\\\.\\\\pipe\\\\docker_engine' : '/var/run/docker.sock' })) };
    for (const server of servers) server.close();
    console.log(JSON.stringify(result));`);
  const { stdout, stderr } = spawnSync(process.execPath, ['--import', new URL('./live-validation-hosted-egress.mjs', import.meta.url).href, script], { encoding: 'utf8',
    env: { SystemRoot: process.env.SystemRoot, PATH: process.env.PATH, PORT: String(own), ARCANOS_VALIDATION_EGRESS_ALLOW: `127.0.0.1:${guard}`, ARCANOS_VALIDATION_EGRESS_LOG: log } });
  const allowed = ['listenAll', 'listenGuard', 'listenOther', 'own', 'guard', 'localhost'];
  const result = JSON.parse(stdout || JSON.stringify({ stderr }));
  assert.deepEqual(result, Object.fromEntries(Object.keys(result).map(name => [name, allowed.includes(name) ? 'OK' : 'EGRESS_DENIED'])));
  assert.equal(Object.keys(result).length, 18);
  assert.ok(readFileSync(log, 'utf8').split('\n').filter(Boolean).length >= 12);
});

test('a role refuses a setting of another role, an unrelated credential and the production project', () => {
  const base = { ARCANOS_VALIDATION_ROLE: 'ingress', ARCANOS_VALIDATION_CONTROLLER_PUBLIC_KEY: 'x', PORT: '8080', ...railway() };
  assert.equal(readHostedRoleSettings(base).role, 'ingress');
  assert.equal(readHostedRoleSettings({ ...base, ARCANOS_VALIDATION_ROLE: 'guard', ARCANOS_VALIDATION_OPENAI_API_KEY: PROVIDER_KEY }).settings.OPENAI_API_KEY, PROVIDER_KEY);
  const unrelated = 'LIVE_VALIDATION_UNRELATED_CREDENTIAL_FORBIDDEN';
  for (const role of ['ingress', 'candidate']) assert.throws(() => readHostedRoleSettings({ ...base, ARCANOS_VALIDATION_ROLE: role, ARCANOS_VALIDATION_OPENAI_API_KEY: PROVIDER_KEY }), refused(unrelated));
  for (const name of ['OPENAI_API_KEY', 'RAILWAY_TOKEN', 'RAILWAY_API_TOKEN', 'DATABASE_URL', 'REDIS_URL', 'NOTION_API_KEY']) {
    for (const role of ['guard', 'ingress', 'candidate']) assert.throws(() => readHostedRoleSettings({ ...base, ARCANOS_VALIDATION_ROLE: role, [name]: 'x' }), refused(unrelated), `${role} ${name}`);
  }
  // Only the launcher learns the addresses of the services.
  for (const name of ['ARCANOS_VALIDATION_DATABASE_URL', 'ARCANOS_VALIDATION_REDIS_URL']) {
    assert.equal(readHostedRoleSettings({ ...base, ARCANOS_VALIDATION_ROLE: 'candidate', [name]: 'x' }).role, 'candidate');
    for (const role of ['guard', 'ingress']) assert.throws(() => readHostedRoleSettings({ ...base, ARCANOS_VALIDATION_ROLE: role, [name]: 'x' }), refused(unrelated), `${role} ${name}`);
  }
  assert.throws(() => readHostedRoleSettings({ ...base, ARCANOS_VALIDATION_ROLE: 'worker' }), refused('LIVE_VALIDATION_HOSTED_ROLE_INVALID'));
  const mismatch = 'DEPLOYMENT_IDENTITY_MISMATCH';
  assert.throws(() => readHostedRoleSettings({ ...base, RAILWAY_PROJECT_ID: '7faf44e5-519c-4e73-8d7a-da9f389e6187' }), refused(mismatch));
  assert.throws(() => readHostedRoleSettings({ ...base, RAILWAY_ENVIRONMENT_ID: LIVE_VALIDATION_PRODUCTION_ENVIRONMENT_ID }), refused(mismatch));
  for (const name of ['RAILWAY_PROJECT_ID', 'RAILWAY_ENVIRONMENT_ID', 'RAILWAY_SERVICE_ID', 'RAILWAY_DEPLOYMENT_ID']) assert.throws(() => readHostedRoleSettings({ ...base, [name]: undefined }), refused(mismatch), name);
});

test('a refused start prints one code and no value', () => {
  const { status, stdout, stderr } = spawnSync(process.execPath, [path.join(ROOT, 'scripts/start-live-validation-hosted.mjs')], { encoding: 'utf8',
    env: { SystemRoot: process.env.SystemRoot, PATH: process.env.PATH, ...railway(), PORT: '1', ARCANOS_VALIDATION_ROLE: 'ingress', OPENAI_API_KEY: PROVIDER_KEY } });
  assert.deepEqual([status, stdout, stderr.trim()], [1, '', 'LIVE_VALIDATION_UNRELATED_CREDENTIAL_FORBIDDEN']);
});

test('all three roles end themselves after the deadline of a run whose controller is gone, and the launcher after its backend', { timeout: 60_000 }, async t => {
  const directory = scratch(t); const app = writeSyntheticCandidate(path.join(directory, 'app')); const file = (name, value) => { const place = path.join(directory, name); writeFileSync(place, JSON.stringify(value)); return place; };
  writeFileSync(path.join(app, 'dist/start-server.js'), "import { createServer } from 'node:http';\ncreateServer((request, response) => { if (request.url === '/end') process.exit(0); response.end('{\"ready\":true}'); }).listen(Number(process.env.PORT), process.env.HOST);");
  const [trusted, measured] = [file('trusted.json', createHostedTrustedManifest({ root: ROOT, controllerSha: CONTROLLER_SHA })), file('candidate.json', createHostedCandidateManifest({ directory: app, treeSha: TREE_SHA, candidateSha: CANDIDATE_SHA, controllerSha: CONTROLLER_SHA }))];
  const keys = createHostedControllerKey(); const privateKey = readHostedPrivateKey(keys.privateKey); const data = path.join(directory, 'data'); mkdirSync(data); const stopped = {}; const ports = {}; for (const name of ['guard', 'ingress', 'control', 'backend', 'control2', 'backend2']) ports[name] = await freePort();
  const origin = name => `http://127.0.0.1:${ports[name]}`; t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: Date.now() }); defer(t, () => { t.mock.timers.reset(); process.removeAllListeners('SIGTERM'); process.removeAllListeners('SIGINT'); });
  const start = async (label, role, port, settings) => { const result = await startHostedRole({ ...railway(), PORT: String(port), ...(role === 'guard' ? { RAILWAY_VOLUME_MOUNT_PATH: data } : {}),
    ...Object.fromEntries(Object.entries({ ROLE: role, LISTEN_HOST: '127.0.0.1', CONTROLLER_PUBLIC_KEY: keys.publicKey, TRUSTED_MANIFEST: trusted, ...settings }).map(([name, value]) => ['ARCANOS_VALIDATION_' + name, value])) }, { stop: () => { stopped[label] = (stopped[label] ?? 0) + 1; } });
    defer(t, async () => { await result.application.stop?.(); result.close(); await result.server.close(); }); };
  const launcher = (state, backend) => ({ GUARD_ORIGIN: origin('guard'), DATABASE_URL: 'postgresql://candidate@127.0.0.2:5432/candidate', CANDIDATE_SHA, PROFILE: 'core-daemon-foundation', BACKEND_PORT: String(backend), APP_DIR: app, STATE_DIR: path.join(directory, state), CANDIDATE_MANIFEST: measured });
  await start('guard', 'guard', ports.guard, { DATA_DIR: data }); await start('candidate', 'candidate', ports.control, launcher('state', ports.backend)); await start('other', 'candidate', ports.control2, launcher('state2', ports.backend2));
  await start('ingress', 'ingress', ports.ingress, { GUARD_ORIGIN: origin('guard'), CANDIDATE_ORIGIN: origin('backend'), CANDIDATE_CONTROL_ORIGIN: origin('control') });

  await fetch(origin('backend2') + '/end').catch(() => null);
  for (let tries = 0; tries < 200 && (await callHosted(origin('control2'), '/identity', { method: 'GET' })).exited === null; tries += 1) await nextTurn();
  t.mock.timers.tick(HOSTED_LINGER_MS - 1); assert.deepEqual(stopped, {}); t.mock.timers.tick(1); assert.deepEqual(stopped, { other: 1 }, 'the launcher of a backend that has ended');

  const identity = await callHosted(origin('ingress'), '/validation/identity', { body: sealHostedCommand(privateKey, 'identity') }); const profile = HOSTED_PROFILES.get('core-daemon-foundation');
  await callHosted(origin('ingress'), '/validation/admission', { body: sealHostedMessage(privateKey, createHostedAuthorization({ runId: randomUUID(), attempt: 1, mode: 'rehearsal', rehearsal: 'normal', pr: { prNumber: 1, baseSha: 'b'.repeat(40), commitSha: CANDIDATE_SHA }, controllerSha: CONTROLLER_SHA, planSha256: sha256('plan'), profile,
    profileSha256: HOSTED_PROFILES.digest(profile.id), targetSha256: sha256('target'), candidateManifestSha256: identity.candidate.manifestSha256, roles: identity, credentials: { clientSha256: sha256('a'), ingressSha256: identity.ingress.ingressSha256, providerSha256: identity.candidate.providerSha256 } })) });
  t.mock.timers.tick(profile.limits.durationMs); t.mock.timers.tick(HOSTED_LINGER_MS - 1_000); assert.deepEqual(stopped, { other: 1 }, 'the last reads are still possible');
  t.mock.timers.tick(2_000); assert.deepEqual(stopped, { other: 1, guard: 1, ingress: 1, candidate: 1 });
});

test('a launcher whose backend never gets ready ends that backend before itself', { timeout: 60_000 }, async t => {
  const directory = scratch(t); const app = writeSyntheticCandidate(path.join(directory, 'app')); const file = (name, value) => { const place = path.join(directory, name); writeFileSync(place, JSON.stringify(value)); return place; };
  writeFileSync(path.join(app, 'dist/start-server.js'), "import { writeFileSync } from 'node:fs'; import { createServer } from 'node:http';\nwriteFileSync('backend.pid', String(process.pid)); createServer((_request, response) => response.end('{\"ready\":false}')).listen(Number(process.env.PORT), process.env.HOST);");
  const settings = { ROLE: 'candidate', LISTEN_HOST: '127.0.0.1', CONTROLLER_PUBLIC_KEY: createHostedControllerKey().publicKey, TRUSTED_MANIFEST: file('trusted.json', createHostedTrustedManifest({ root: ROOT, controllerSha: CONTROLLER_SHA })), GUARD_ORIGIN: 'http://127.0.0.1:8081',
    DATABASE_URL: 'postgresql://candidate@127.0.0.2:5432/candidate', CANDIDATE_SHA, PROFILE: 'core-daemon-foundation', BACKEND_PORT: String(await freePort()), APP_DIR: app, STATE_DIR: path.join(directory, 'state'), CANDIDATE_MANIFEST: file('candidate.json', createHostedCandidateManifest({ directory: app, treeSha: TREE_SHA, ...build })) };
  const environment = { ...railway(), PORT: String(await freePort()), ...Object.fromEntries(Object.entries(settings).map(([name, value]) => ['ARCANOS_VALIDATION_' + name, value])) };
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: Date.now() }); defer(t, () => { t.mock.timers.reset(); process.removeAllListeners('SIGTERM'); process.removeAllListeners('SIGINT'); });
  let code; startHostedRole(environment, { stop() {} }).then(() => { code = 'STARTED'; }, error => { code = error.code; });
  const pidFile = path.join(directory, 'state/backend.pid'); while (!existsSync(pidFile) && !code) await nextTurn();
  t.mock.timers.tick(180_001); while (!code) await nextTurn(); // Three minutes, without waiting for them. The hour after which it would end itself is still far away.
  const pid = Number(readFileSync(pidFile, 'utf8')); assert.equal(code, 'LIVE_VALIDATION_HOSTED_CANDIDATE_NOT_READY');
  assert.throws(() => process.kill(pid, 0), { code: 'ESRCH' });
});

test('a role ends itself after an hour, and the guard soon after its run has ended', async t => {
  const directory = scratch(t); const manifest = path.join(directory, 'trusted.json'); const data = path.join(directory, 'data'); mkdirSync(data);
  writeFileSync(manifest, JSON.stringify(createHostedTrustedManifest({ root: ROOT, controllerSha: CONTROLLER_SHA })));
  const environment = async change => ({ ...railway(), PORT: String(await freePort()), ARCANOS_VALIDATION_ROLE: 'guard', ARCANOS_VALIDATION_LISTEN_HOST: '127.0.0.1', ARCANOS_VALIDATION_CONTROLLER_PUBLIC_KEY: createHostedControllerKey().publicKey,
    ARCANOS_VALIDATION_TRUSTED_MANIFEST: manifest, ...change });
  await assert.rejects(startHostedRole(await environment({ ARCANOS_VALIDATION_DATA_DIR: data, RAILWAY_VOLUME_MOUNT_PATH: data, ARCANOS_VALIDATION_PAID_ALLOWANCE_MICRO_USD: '1e6' })), refused('LIVE_VALIDATION_HOSTED_ALLOWANCE_INVALID'));
  // Without its volume at exactly this place, the ledger would be new after each deployment, and so would the allowance.
  for (const change of [{}, { ARCANOS_VALIDATION_DATA_DIR: 'relative', RAILWAY_VOLUME_MOUNT_PATH: 'relative' }, { ARCANOS_VALIDATION_DATA_DIR: data }, { ARCANOS_VALIDATION_DATA_DIR: data, RAILWAY_VOLUME_MOUNT_PATH: path.join(directory, 'ledger') }]) {
    await assert.rejects(startHostedRole(await environment(change)), refused('LIVE_VALIDATION_HOSTED_LEDGER_UNAVAILABLE'), JSON.stringify(Object.keys(change)));
  }
  await assert.rejects(startHostedRole(await environment({ RAILWAY_GIT_COMMIT_SHA: '1'.repeat(40) })), refused('LIVE_VALIDATION_BUILD_MANIFEST_MISMATCH'));
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: Date.now() });
  let stopped = 0;
  const { server } = await startHostedRole(await environment({ ARCANOS_VALIDATION_ROLE: 'ingress', ARCANOS_VALIDATION_GUARD_ORIGIN: 'http://127.0.0.1:8081',
    ARCANOS_VALIDATION_CANDIDATE_ORIGIN: 'http://127.0.0.1:8080', ARCANOS_VALIDATION_CANDIDATE_CONTROL_ORIGIN: 'http://127.0.0.1:8090' }), { stop: () => { stopped += 1; } });
  defer(t, server.close); defer(t, () => t.mock.timers.reset());
  t.mock.timers.tick(HOSTED_LIFETIME_MS - 1); assert.equal(stopped, 0);
  t.mock.timers.tick(1); assert.equal(stopped, 1);

  // The guard of a run that was closed waits for the last reads, and then stops as well.
  const keys = createHostedControllerKey(); const privateKey = readHostedPrivateKey(keys.privateKey); let ended = 0;
  const guard = await startHostedRole(await environment({ ARCANOS_VALIDATION_DATA_DIR: data, RAILWAY_VOLUME_MOUNT_PATH: data, ARCANOS_VALIDATION_CONTROLLER_PUBLIC_KEY: keys.publicKey }), { stop: () => { ended += 1; } });
  const origin = `http://127.0.0.1:${guard.server.port}`; defer(t, () => { guard.close(); process.removeAllListeners('SIGTERM'); process.removeAllListeners('SIGINT'); return guard.server.close(); });
  const identity = await callHosted(origin, '/identity', { method: 'GET' }); const profile = HOSTED_PROFILES.get('core-daemon-foundation'); const runId = randomUUID();
  await callHosted(origin, '/admission', { body: sealHostedMessage(privateKey, createHostedAuthorization({ runId, attempt: 1, mode: 'rehearsal', rehearsal: 'normal', pr: { prNumber: 1, baseSha: 'b'.repeat(40), commitSha: CANDIDATE_SHA }, controllerSha: CONTROLLER_SHA,
    planSha256: sha256('plan'), profile, profileSha256: HOSTED_PROFILES.digest(profile.id), targetSha256: sha256('target'), candidateManifestSha256: sha256('manifest'), roles: { guard: identity, ingress: roleIdentity('ingress'), candidate: roleIdentity('candidate') },
    credentials: { clientSha256: sha256('a'), ingressSha256: sha256('b'), providerSha256: sha256('c') } })) });
  t.mock.timers.tick(HOSTED_LINGER_MS + 1); assert.equal(ended, 0, 'an open run keeps it running');
  await callHosted(origin, '/close', { body: sealHostedCommand(privateKey, 'close', { runId }) });
  t.mock.timers.tick(HOSTED_LINGER_MS - 1); assert.equal(ended, 0);
  t.mock.timers.tick(1); assert.equal(ended, 1);
});
