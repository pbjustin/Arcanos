/**
 * Trusted launcher in the candidate's container (shared infrastructure).
 *
 * It proves which build it starts, gives the backend only reviewed settings, and never imports candidate code.
 * The backend runs as another user, and so does its worker, if the profile declares one. Their provider credential is
 * created here at boot and is worth something only at the guard, only for the run whose signed authorization names it.
 * A suite profile starts no backend: its client runs commands that the candidate's repository already has.
 */
import { execFile, spawn } from 'node:child_process';
import { chownSync, closeSync, fchownSync, fstatSync, mkdirSync, openSync, readSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { validationDirectoryHash, validationHash } from './live-validation-bootstrap.mjs';
import { LIVE_VALIDATION_INPUT_TOKEN_OVERHEAD } from './live-validation-budget.mjs';
import { assertHostedAuthorization } from './live-validation-hosted-authorization.mjs';
import { allowsRemoteClient, requireHosted } from './live-validation-hosted-contract.mjs';
import { assertHostedInternalOrigin, callHosted, HOSTED_AUTHORIZATION, hostedCode, hostedSecret, openHostedCommand, openHostedMessage,
  readHostedJson, replyHosted, sha256 } from './live-validation-hosted-wire.mjs';

const SHA = /^(?!0{40}$)[a-f0-9]{40}$/u;
const HASH = /^[a-f0-9]{64}$/u;
const EGRESS = pathToFileURL(fileURLToPath(new URL('./live-validation-hosted-egress.mjs', import.meta.url))).href;
const SYSTEM = ['PATH', 'SystemRoot', 'WINDIR', 'PATHEXT', 'COMSPEC', 'SYSTEMDRIVE', 'LANG', 'TZ'];
const START_LOG_BYTES = 4_000;
const START_TIMEOUT_MS = 180_000;
/** A disposable service: on the private network, or on this computer in a rehearsal. A public address is another service. */
const DISPOSABLE_HOST = /^(?:127(?:\.\d{1,3}){3}|[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.railway\.internal)$/u;
/** Whether an address can only mean the disposable service. Other parameters could name another host, and the clients would follow them. */
function isDisposable(value, protocol, parameters = []) {
  try {
    const url = new URL(value);
    return url.protocol === protocol && DISPOSABLE_HOST.test(url.hostname) && [...url.searchParams.keys()].every(name => parameters.includes(name));
  } catch { return false; }
}
/** The candidate's own worker, and the line with which it says that every one of its slots takes jobs. Both are the ones of production. */
const WORKER_ENTRY = 'dist/workers/jobRunner.js';
const WORKER_READY = 'ARCANOS_WORKER_BOOTSTRAP_READY_V1';
/** The two settings with which production's launcher tells a process what it is. */
const processKind = kind => ({ ARCANOS_PROCESS_KIND: kind, RUN_WORKERS: String(kind === 'worker') });
/**
 * Holds a started process before it loads any candidate code. Starting it takes rights that the launcher gives up at
 * once, but the worker may begin only after the backend has prepared the database. If the launcher is gone, it ends.
 */
const HOLD = 'data:text/javascript,' + encodeURIComponent(`let go = false; process.stdin.on('data', () => { go = true; });
await new Promise(resolve => process.stdin.once('close', resolve)); if (!go) process.exit(0);`);
/** What may leave the database: identifiers, states and counters. The candidate wrote the rows, so text stays behind. */
const EVIDENCE_CELL = /^[A-Za-z0-9_.:-]{0,64}$/u;
export const readHostedEvidenceRows = output => output.split(/\r?\n/u).filter(Boolean).slice(0, 64)
  .map(row => row.split('|').slice(0, 16).map(cell => EVIDENCE_CELL.test(cell) ? cell : null));
/** Compiled output that the backend loads. Source and dependencies are covered by the tree and the lockfile. */
export const HOSTED_COMPILED_DIRECTORIES = Object.freeze(['dist', 'packages/arcanos-openai/dist', 'packages/arcanos-runtime/dist',
  'packages/cli/dist', 'packages/protocol/dist', 'workers/dist']);

/** One reviewed statement for the database's own client. The session cannot write, whatever the statement says. */
export const hostedEvidenceCommand = ({ sql, databaseUrl, source = process.env }) => ({
  args: ['-X', '-A', '-t', '-F', '|', '-v', 'ON_ERROR_STOP=1', '-c', sql, databaseUrl],
  options: { timeout: 10_000, maxBuffer: 65_536, windowsHide: true, env: { ...Object.fromEntries(SYSTEM.filter(name => source[name]).map(name => [name, source[name]])),
    PGCONNECT_TIMEOUT: '5', PGOPTIONS: '-c default_transaction_read_only=on -c statement_timeout=5000' } }
});

/** The rows of one statement, or `null` if the database did not answer. Missing evidence is not the same as none. */
export function readHostedEvidence({ id, sql }, { psql, databaseUrl, execute = execFile }) {
  const { args, options } = hostedEvidenceCommand({ sql, databaseUrl });
  return new Promise(resolve => { execute(psql, args, options, (error, stdout) => resolve([id, error ? null : readHostedEvidenceRows(stdout)])); });
}

function hashHostedCandidate(directory) {
  return Object.fromEntries(HOSTED_COMPILED_DIRECTORIES.map(name => [name, validationDirectoryHash(path.join(directory, name))]));
}
export function createHostedCandidateManifest({ directory, candidateSha, treeSha, controllerSha }) {
  requireHosted([candidateSha, treeSha, controllerSha].every(value => SHA.test(value ?? '')), 'DEPLOYMENT_BUILD_SHA_INVALID');
  return { version: 'arcanos-hosted-candidate/v1', repository: 'pbjustin/Arcanos', candidateSha, treeSha, controllerSha, compiled: hashHostedCandidate(directory) };
}
/** Compare the files on disk with the manifest that trusted build code wrote after the candidate's build ended. */
export function assertHostedCandidateManifest(manifest, { directory, candidateSha, controllerSha }) {
  requireHosted(manifest?.version === 'arcanos-hosted-candidate/v1' && manifest.repository === 'pbjustin/Arcanos'
    && manifest.candidateSha === candidateSha && manifest.controllerSha === controllerSha && SHA.test(manifest.treeSha ?? '')
    && Object.values(manifest.compiled ?? {}).every(value => HASH.test(value)), 'LIVE_VALIDATION_BUILD_MANIFEST_MISMATCH');
  requireHosted(validationHash(hashHostedCandidate(directory)) === validationHash(manifest.compiled), 'DEPLOYMENT_COMPILED_CONTENT_MISMATCH');
  return validationHash(manifest);
}

/** The complete environment of the backend: operating system lookup, reviewed settings and values of this boot. */
export function hostedCandidateEnvironment({ profile, state, host, port, databaseUrl, redisUrl, guardOrigin, providerToken, egressLog, source = process.env }) {
  const address = (value, port) => { const url = new URL(value); return `${url.hostname}:${url.port || port}`; };
  const allow = [new URL(guardOrigin).host, ...(databaseUrl ? [address(databaseUrl, 5432)] : []), ...(redisUrl ? [address(redisUrl, 6379)] : [])];
  return { ...Object.fromEntries(SYSTEM.filter(name => source[name]).map(name => [name, source[name]])),
    HOME: state, USERPROFILE: state, TMPDIR: state, TEMP: state, TMP: state, ...profile.candidate.environment,
    ...Object.fromEntries(profile.candidate.generatedSecrets.map(name => [name, hostedSecret()])),
    HOST: host, PORT: String(port), ...(databaseUrl ? { DATABASE_URL: databaseUrl } : {}), ...(redisUrl ? { REDIS_URL: redisUrl } : {}),
    OPENAI_BASE_URL: guardOrigin + '/v1', OPENAI_API_KEY: providerToken,
    ARC_LOG_PATH: path.join(state, 'log'), ARC_MEMORY_PATH: path.join(state, 'memory'),
    ARCANOS_VALIDATION_EGRESS_ALLOW: allow.join(','), ARCANOS_VALIDATION_EGRESS_LOG: egressLog };
}

export function createHostedCandidate({ registry, profileId, publicKey, identity, manifest, directory, state, guardOrigin, databaseUrl: projectDatabaseUrl,
  redisUrl: projectRedisUrl, backendHost = '::', backendPort, user, createClient, psql = 'psql', now = Date.now, onSpawned = () => {}, onAdmitted = () => {}, onExit = () => {} }) {
  assertHostedInternalOrigin(guardOrigin);
  const profile = registry.get(profileId); const { infrastructure } = profile;
  // The project names its services for every profile. One that declares none is started without it, and never learns the address.
  const databaseUrl = infrastructure.postgres ? projectDatabaseUrl : undefined;
  const redisUrl = infrastructure.redis ? projectRedisUrl : undefined;
  requireHosted(databaseUrl || !infrastructure.postgres, 'LIVE_VALIDATION_HOSTED_DATABASE_REQUIRED');
  requireHosted(redisUrl || !infrastructure.redis, 'LIVE_VALIDATION_HOSTED_REDIS_REQUIRED');
  requireHosted((!databaseUrl || isDisposable(databaseUrl, 'postgresql:', ['sslmode'])) && (!redisUrl || isDisposable(redisUrl, 'redis:')), 'LIVE_VALIDATION_HOSTED_ORIGIN_INVALID');
  const manifestSha256 = assertHostedCandidateManifest(manifest, { directory, candidateSha: identity.candidateSha, controllerSha: identity.controllerSha });
  const providerToken = 'sk-validation-' + hostedSecret();
  const egressLog = path.join(state, 'egress.log');
  const self = Object.freeze({ ...identity, profile: { id: profile.id, sha256: registry.digest(profile.id) }, treeSha: manifest.treeSha,
    manifestSha256, providerSha256: sha256(providerToken) });
  let backend; let ready = false; let exited = null; let authorization;
  /** The worker process, if the profile has one. Without it the candidate is not the one that was reviewed. */
  const worker = infrastructure.workers ? { process: undefined, ready: false, exited: null } : undefined;
  const workerState = () => worker ? { worker: { ready: worker.ready, exited: worker.exited } } : {};
  let client; let outcome; // What the client that runs next to the candidate has given so far.
  /**
   * What the backend writes, opened before it starts. The folder belongs to the backend's user, so a path in it could
   * lead anywhere later, and this process gives up the right to look into it. For the same reason every name has to be
   * new: a second start in the same place would follow what the first backend left there.
   */
  let log; let denials; let workerLog;
  const open = name => { const fd = openSync(path.join(state, name), 'ax+', 0o600); if (user) fchownSync(fd, user.uid, user.gid); return fd; };
  const readEnd = (fd, bytes) => { const { size } = fstatSync(fd); const buffer = Buffer.alloc(Math.min(size, bytes)); readSync(fd, buffer, 0, buffer.length, size - buffer.length); return buffer.toString('utf8'); };

  /** Whether a process has written this line. The file is read from its beginning, because later output could push the line out of the end. */
  const hasLine = (fd, line) => {
    const { size } = fstatSync(fd); const buffer = Buffer.alloc(Math.min(size, 4_194_304));
    readSync(fd, buffer, 0, buffer.length, 0);
    return buffer.toString('utf8').split(/\r?\n/u).includes(line);
  };
  const launch = (entry, env, output, { held = false } = {}) => spawn(process.execPath, ['--import', EGRESS, ...(held ? ['--import', HOLD] : []), path.join(directory, entry)],
    { cwd: state, env, stdio: [held ? 'pipe' : 'ignore', output, output], windowsHide: true, ...(user ? { uid: user.uid, gid: user.gid } : {}) });

  async function start() {
    mkdirSync(state, { recursive: true }); mkdirSync(path.join(state, 'log'));
    if (user) chownSync(path.join(state, 'log'), user.uid, user.gid);
    log = open('backend.log'); denials = open('egress.log');
    if (profile.rehearsalDriver) client = createClient?.(profile);
    if (profile.suite) {
      // Nothing of the candidate serves here. Its client is the only process, and it waits for the signed command.
      onSpawned();
      requireHosted(client, 'LIVE_VALIDATION_HOSTED_CLIENT_FORBIDDEN');
      ready = true;
      return;
    }
    const env = hostedCandidateEnvironment({ profile, state, host: backendHost, port: backendPort, databaseUrl, redisUrl, guardOrigin, providerToken, egressLog });
    backend = launch(profile.candidate.entry, worker ? { ...env, ...processKind('web') } : env, log);
    if (worker) {
      workerLog = open('worker.log');
      // The same settings in the other role, as production separates its two services.
      worker.process = launch(WORKER_ENTRY, { ...env, ...processKind('worker') }, workerLog, { held: true });
      worker.process.stdin.on('error', () => {});
    }
    onSpawned(); // Nothing after this point needs the rights that starting another user's process took.
    // Never started again: a second one would be another candidate instance than the one that was admitted.
    const ended = record => code => { ready = false; record(code ?? -1); onExit('BACKEND_STOPPED'); };
    for (const [child, record] of [[backend, code => { exited = code; }], ...(worker ? [[worker.process, code => { worker.exited = code; worker.ready = false; }]] : [])]) {
      child.once('exit', ended(record)); child.once('error', () => ended(record)(-1));
    }
    const running = () => exited === null && (worker?.exited ?? null) === null;
    const origin = `http://127.0.0.1:${backendPort}`; let serving = false;
    const until = async (deadline, probe) => {
      for (let met = false; !met && running(); met || await delay(250)) {
        requireHosted(now() < deadline, 'LIVE_VALIDATION_HOSTED_CANDIDATE_NOT_READY');
        met = await probe();
      }
    };
    await until(now() + START_TIMEOUT_MS, async () => {
      try { serving = (await callHosted(origin, profile.candidate.readinessPath, { method: 'GET', timeoutMs: 5_000 }))?.ready !== false; } catch { /* Not yet. */ }
      return serving;
    });
    requireHosted(serving && running(), 'LIVE_VALIDATION_HOSTED_CANDIDATE_NOT_READY');
    if (worker) {
      worker.process.stdin.end('go\n');
      await until(now() + START_TIMEOUT_MS, async () => { worker.ready = hasLine(workerLog, WORKER_READY); return worker.ready; });
      requireHosted(worker.ready && running(), 'LIVE_VALIDATION_HOSTED_WORKER_NOT_READY');
    }
    ready = true;
  }
  /** End the backend and its worker at once, and let a client end its own work. The promise settles when all of them have gone. */
  const stop = async () => {
    ready = false;
    await Promise.all([client?.stop(), ...[[backend, () => exited], [worker?.process, () => worker?.exited]].map(async ([child, code]) => {
      if (!child || code() !== null) return;
      // In a container it is another user's process by now. It ends with the container then, and this reports an error.
      const ended = new Promise(resolve => { child.once('exit', resolve); child.once('error', resolve); });
      child.kill('SIGKILL');
      await ended;
    })]);
    for (const fd of [log, denials, workerLog]) if (fd !== undefined) closeSync(fd);
    log = undefined; denials = undefined; workerLog = undefined;
  };
  /** Why the backend did not start, in its own words. No question has reached it by then, and it holds no real key. */
  const startLog = () => [log, workerLog].filter(fd => fd !== undefined).map(fd => readEnd(fd, START_LOG_BYTES)).join('\n').trim();
  /** One line for each denied destination. If it cannot be read, the evidence is missing, which is not the same as none. */
  const deniedEgress = () => readEnd(denials, 1_048_576).split('\n').filter(Boolean).length;

  /**
   * Maximum rehearsal only: ask the guard for more than the envelope allows, and report how it refused. Each request
   * is an otherwise valid one for a stage that the last question has not used.
   */
  async function probe({ used, unit } = {}) {
    requireHosted(authorization?.mode === 'rehearsal' && authorization.rehearsal === 'maximum', 'LIVE_VALIDATION_HOSTED_PROBE_FORBIDDEN');
    const question = profile.fixture.units.find(item => item.id === unit);
    requireHosted(question && Array.isArray(used) && used.every(item => typeof item === 'string'), 'LIVE_VALIDATION_REQUEST_INVALID');
    // As large as the profile allows, with room for the rest of the request. A larger one would be refused for its size.
    const padding = 'x'.repeat(Math.max(0, profile.limits.maxInputTokensPerRequest - LIVE_VALIDATION_INPUT_TOKEN_OVERHEAD - 1_000 - question.prompt.length));
    let accepted = 0;
    for (const stage of profile.provider.stages.filter(item => !used.includes(`${item.id}/${unit}`))) {
      const body = { model: stage.model, max_output_tokens: stage.maxOutputTokens, instructions: stage.systemIncludes ?? 'Validation probe.', reasoning: { effort: stage.reasoningEfforts[0] },
        ...(stage.sampling ? { temperature: stage.sampling.temperature, top_p: stage.sampling.topP } : {}),
        ...(stage.formatPrefix ? { text: { format: { type: 'json_schema', name: stage.formatPrefix, strict: true, schema: { type: 'object' } } } } : {}),
        input: [{ role: 'user', content: padding + question.prompt }] };
      try {
        await callHosted(guardOrigin, '/v1/responses', { headers: { authorization: 'Bearer ' + providerToken }, body, timeoutMs: 60_000 });
        accepted += 1;
      } catch (error) { return { accepted, refusedWith: hostedCode(error) }; }
    }
    return { accepted, refusedWith: null };
  }

  async function handler(request, response) {
    const { method, url } = request;
    if (method === 'GET' && url === '/healthz') return replyHosted(response, { ok: ready, role: 'candidate' }, ready ? 200 : 503);
    if (method === 'GET' && url === '/identity') return replyHosted(response, { ...self, ready, exited, ...workerState(), timeMs: now() });
    requireHosted(method === 'POST', 'LIVE_VALIDATION_ROUTE_DENIED');
    const envelope = await readHostedJson(request);
    if (url === '/admission') {
      const value = openHostedMessage(publicKey, envelope, HOSTED_AUTHORIZATION);
      assertHostedAuthorization(value, { registry, identity: self, now: now() });
      requireHosted(!authorization && value.profile.id === profile.id && value.candidateSha === self.candidateSha
        && value.candidateManifestSha256 === manifestSha256, 'LIVE_VALIDATION_DEPLOYMENT_MISMATCH');
      authorization = value;
      onAdmitted(now() + profile.limits.durationMs);
      return replyHosted(response, { bound: true });
    }
    requireHosted(['/evidence', '/probe', '/client', '/result'].includes(url), 'LIVE_VALIDATION_ROUTE_DENIED');
    const command = openHostedCommand(publicKey, envelope, url.slice(1), now());
    requireHosted(authorization && command.runId === authorization.runId, 'LIVE_VALIDATION_HOSTED_RUN_UNKNOWN');
    if (url === '/client') {
      const token = command.detail?.token; const { mode, rehearsal } = authorization;
      requireHosted(ready && client && allowsRemoteClient(profile, mode) && typeof token === 'string'
        && sha256(token) === authorization.credentials.clientSha256, 'LIVE_VALIDATION_HOSTED_CLIENT_FORBIDDEN');
      requireHosted(!outcome, 'LIVE_VALIDATION_RUN_REPLAY_FORBIDDEN');
      outcome = { finished: false };
      // Answered at once. A connection that breaks while the client works can neither end it nor start it a second time.
      Promise.resolve().then(() => client.run({ profile, token, mode, rehearsal, signal: AbortSignal.timeout(profile.limits.durationMs) }))
        .then(receipt => { outcome = { finished: true, receipt }; }, error => { outcome = { finished: true, code: hostedCode(error) }; });
      return replyHosted(response, { started: true });
    }
    if (url === '/result') {
      requireHosted(outcome, 'LIVE_VALIDATION_HOSTED_CLIENT_NOT_STARTED');
      return replyHosted(response, outcome);
    }
    if (url === '/probe') return replyHosted(response, await probe(command.detail ?? {}));
    const database = databaseUrl ? Object.fromEntries(await Promise.all(profile.candidate.databaseEvidence.map(item => readHostedEvidence(item, { psql, databaseUrl })))) : {};
    // A suite's commands are ordinary programs without this preload. Nothing was observed then, which is not the same as none.
    return replyHosted(response, { bootId: self.bootId, ready, exited, ...workerState(), deniedEgress: profile.suite ? null : deniedEgress(), database });
  }
  return Object.freeze({ handler, start, stop, startLog, identity: self });
}
