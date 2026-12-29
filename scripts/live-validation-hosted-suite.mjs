/**
 * Repository suites as a hosted run (shared infrastructure).
 *
 * A suite runs commands that the candidate's repository already has, next to the candidate and without any provider.
 * The launcher starts this file as an unprivileged process while it still may choose a user. The process waits for the
 * signed command, proves which commit it tests, and returns states, counters, durations and digests, but no output.
 *
 * The commands are the candidate's own code and run as the same user as this process. A suite therefore shows how a
 * reviewed commit behaves. It is no protection against a commit that was written to fake its own tests.
 */
import { execFileSync, spawn } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync } from 'node:fs';
import { connect, createServer } from 'node:net';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { CANCELLED, createRevisionGuard, runChecks, verdictOfChecks, verifyCheckResult } from './live-validation-checks.mjs';
import { HostedContractError, HOSTED_PLATFORM_CAPS, requireHosted } from './live-validation-hosted-contract.mjs';
import { hostedCode } from './live-validation-hosted-wire.mjs';
import { selectSuites, serviceEnvironment, SUITE_DATABASE_NAME, SUITE_MIGRATION_DATABASE_NAME, SUITES } from './live-validation-suites.mjs';

const FILE = fileURLToPath(import.meta.url);
export const HOSTED_SUITE_CLIENT = 'railway-suite';
export const HOSTED_SUITE_EVALUATOR = 'repository-suite/v1';
const FAILED = 'LIVE_VALIDATION_HOSTED_SUITE_FAILED';
const PREPARATION_MS = 240_000;
/** How long the process may take to end its running command after a cancellation and to say what it had finished. */
const CANCEL_MS = 30_000;
const REPLY_BYTES = 1_048_576;
/**
 * What only the container needs. It has 2 GiB: a second Jest worker next to the first one would not fit in there, and the
 * compiler needs more than the half that Node.js would take by itself. Existing tests compare their temporary folder with
 * the one of a process that got none or only one of these three settings, so all of them name the usual folder.
 */
const containerEnvironment = check => ({ TMPDIR: '/tmp', TMP: '/tmp', TEMP: '/tmp', ...(check.tests === 'jest' ? { JEST_MAX_WORKERS: '1' } : { NODE_OPTIONS: '--max-old-space-size=1536' }) });

/** A complete, closed definition for one suite of the catalog: no question, no route, no model and nothing to spend. */
function defineSuite({ id, title, modules }) {
  const { checks, needs } = selectSuites([id]);
  const needsDatabase = needs.has('postgres') || needs.has('postgres-sessions');
  return { contract: 'arcanos-hosted-profile/v1', id: 'suite-' + id, version: 1, domain: modules[0] ?? 'repository', covers: modules.length ? [...modules] : ['repository'],
    defaultForPullRequests: [], targets: ['railway'], modes: ['rehearsal'], suite: id, rehearsalDriver: HOSTED_SUITE_CLIENT, driver: HOSTED_SUITE_CLIENT,
    infrastructure: { postgres: needsDatabase ? { major: 18 } : null, redis: needs.has('redis') ? { major: 7 } : null, workers: 0, nativeWindowsClient: false },
    fixture: { id: 'suite-' + id, units: [] }, ingress: { routes: [] },
    candidate: { entry: 'dist/start-server.js', readinessPath: '/readyz', environment: {}, generatedSecrets: [], databaseEvidence: [] },
    provider: { models: [], operations: { responses: 'refuse', modelList: 'refuse', modelLookup: 'refuse', embeddings: 'refuse' }, credentialChecks: [], stages: [], requestTimeoutMs: 1_000 },
    limits: { maxSubmissions: 0, maxRequests: 0, maxSpendMicroUsd: 0, maxTotalTokens: 0, maxInputTokensPerRequest: 0, maxOutputTokensPerRequest: 0, maxConcurrency: 1,
      durationMs: Math.min(HOSTED_PLATFORM_CAPS.durationMs, PREPARATION_MS + checks.reduce((sum, check) => sum + (check.timeoutMs ?? 600_000), 0)) },
    retries: { provider: 0, job: 0, replacementGeneration: 0 }, synthetic: { delayMs: {}, replies: {} },
    acceptance: { evaluator: HOSTED_SUITE_EVALUATOR, criteria: ['checks', 'candidate-identity', 'no-provider', 'entrance'], mayReportIncomplete: [] },
    evidence: { sanitized: ['State, test counters, duration and output digest of each command', 'Commit and tree of the tested working copy, read again around each command'], private: [] },
    cleanup: ['Close the run in the ledger and keep its permanent claim', 'Stop every deployment that this run started and read each one back'],
    unsupported: ['Commands that need Windows, a desktop, or more than the candidate service may use'],
    limitations: [`${title} runs as existing commands of the tested commit. It says nothing about a provider, and nothing about the backend as a running service.`,
      'The commands are ordinary programs of the container. Their network traffic is not observed.'] };
}
export const HOSTED_SUITE_DEFINITIONS = Object.freeze(Object.values(SUITES).filter(suite => suite.hosted).map(defineSuite));

const STATUS = ['PASS', 'FAILED', 'BLOCKED', 'CANCELLED', 'NOT_RUN', 'INVALIDATED'];
const word = (value, pattern) => typeof value === 'string' && pattern.test(value) ? value : null;
const count = value => Number.isSafeInteger(value) && value >= 0 ? value : null;
const SHA = /^[a-f0-9]{40}$/u;
/** Keep closed values only, whatever the process printed. The candidate's commands run as the same user. */
export function projectSuiteReceipt(value) {
  requireHosted(value !== null && typeof value === 'object' && Array.isArray(value.checks) && value.checks.length <= 64, FAILED);
  // The platform belongs to the evidence: what a test skips on Linux is not covered on Windows, and the other way round.
  return { commitSha: word(value.commitSha, SHA), treeSha: word(value.treeSha, SHA), unchanged: value.unchanged === true, platform: word(value.platform, /^[a-z0-9]{3,10}$/u), preparedMs: count(value.preparedMs),
    checks: value.checks.map(check => ({ id: word(check?.id, /^[a-z][a-z0-9-]{0,63}$/u), status: STATUS.includes(check?.status) ? check.status : 'BLOCKED',
      ...(check?.code === undefined ? {} : { code: word(check.code, /^LIVE_VALIDATION_[A-Z0-9_]{1,100}$/u) }), ...(check?.optional === true ? { optional: true } : {}),
      ...(Array.isArray(check?.covers) ? { covers: check.covers.map(item => word(item, /^[a-z][a-z0-9-]{0,40}$/u)).filter(Boolean).slice(0, 16) } : {}),
      // In a small container this names the reason: the system ended the command, most likely because memory ran out.
      ...(check?.killedBy === undefined ? {} : { killedBy: word(check.killedBy, /^SIG[A-Z0-9]{2,8}$/u) }),
      ...(check?.cancelled === undefined || check.cancelled === false ? {} : { cancelled: true }),
      exitCode: Number.isSafeInteger(check?.exitCode) ? check.exitCode : null, elapsedMs: count(check?.elapsedMs), evidenceSha256: word(check?.evidenceSha256, /^[a-f0-9]{64}$/u),
      ...(check?.tests === undefined ? {} : { tests: Object.fromEntries(['passed', 'failed', 'skipped', 'files', 'errors', 'cancelled', 'total']
        .filter(key => Object.hasOwn(check.tests ?? {}, key)).map(key => [key, count(check.tests[key])])) }) })) };
}

/**
 * The client of a suite profile. The process exists from the start, because only then may the launcher choose its user.
 * Until the signed command arrives it has read nothing but its own file. `init` names a program that collects the ended
 * processes which a command leaves behind. In a container the launcher is the first process and collects none, so they
 * would stay in the list, and a test that looks for them would take them for running ones.
 */
export function startHostedSuiteClient({ profile, candidateSha, treeSha, directory, gitDirectory, state, databaseUrl, redisUrl, psql = 'psql', init, user, execute = spawn }) {
  const { infrastructure } = profile;
  requireHosted((databaseUrl || !infrastructure.postgres) && (redisUrl || !infrastructure.redis), infrastructure.postgres && !databaseUrl ? 'LIVE_VALIDATION_HOSTED_DATABASE_REQUIRED' : 'LIVE_VALIDATION_HOSTED_REDIS_REQUIRED');
  const system = Object.fromEntries(['PATH', 'SystemRoot', 'WINDIR', 'PATHEXT', 'COMSPEC', 'SYSTEMDRIVE', 'LANG', 'TZ', 'npm_execpath'].filter(name => process.env[name]).map(name => [name, process.env[name]]));
  const [program, ...words] = [...(init ? [init, '-s', '--'] : []), process.execPath, FILE, 'run'];
  const child = execute(program, words, { cwd: state, windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'],
    env: { ...system, HOME: state, TMPDIR: state, TEMP: state, TMP: state }, ...(user ? { uid: user.uid, gid: user.gid } : {}) });
  child.on('error', () => {}); child.stdin.on('error', () => {});
  const ended = new Promise(resolve => { child.once('close', resolve); child.once('error', resolve); });
  let used = false;
  /**
   * The end of its input tells the process to stop the running command and to leave. A signal from here would end only
   * the process itself and leave that command behind. In a container the launcher may not even send one.
   */
  const stop = async () => {
    child.stdin.end();
    const late = setTimeout(() => child.kill('SIGKILL'), CANCEL_MS); late.unref();
    await ended;
    clearTimeout(late);
  };
  async function run({ signal }) {
    requireHosted(!used, 'LIVE_VALIDATION_RUN_REPLAY_FORBIDDEN');
    used = true;
    const cancel = () => { void stop(); };
    signal?.addEventListener('abort', cancel, { once: true });
    try {
      const chunks = []; let bytes = 0;
      child.stdout.on('data', chunk => { bytes += chunk.length; if (bytes <= REPLY_BYTES) chunks.push(chunk); });
      child.stdin.write(JSON.stringify({ suite: profile.suite, commitSha: candidateSha, treeSha, directory, gitDirectory, state, psql,
        ...(infrastructure.postgres ? { databaseUrl } : {}), ...(infrastructure.redis ? { redisUrl } : {}) }) + '\n');
      if (signal?.aborted) cancel();
      await ended; // Also after a cancellation: what had already run is still evidence, and `stop` bounds the wait.
      requireHosted(bytes > 0 && bytes <= REPLY_BYTES, signal?.aborted ? CANCELLED : FAILED);
      const reply = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      if (reply.code) throw new HostedContractError(hostedCode(reply, FAILED));
      return { id: HOSTED_SUITE_CLIENT, completed: true, suite: profile.suite, ...projectSuiteReceipt(reply) };
    } catch (error) { throw new HostedContractError(hostedCode(error, FAILED)); }
    finally { signal?.removeEventListener('abort', cancel); void stop(); }
  }
  return Object.freeze({ run, stop });
}

/** The verdict of the trusted controller. It compares with its own catalog, so a check that is missing cannot pass unseen. */
export function evaluateHostedSuite({ profile, summary }) {
  const { client, identity, finalUsage, usage, boundaries, candidate } = summary;
  const catalog = selectSuites([profile.suite], { platform: 'linux' }).checks;
  const expected = catalog.map(check => check.id);
  const reported = client.checks.map(check => check.id);
  // The candidate cannot omit required counters or make a mandatory check optional.
  const checks = client.checks.map(({ optional, ...result }) => {
    const definition = catalog.find(check => check.id === result.id);
    if (!definition || reported.indexOf(result.id) !== reported.lastIndexOf(result.id)) {
      return { ...result, status: 'BLOCKED', code: 'LIVE_VALIDATION_CHECK_EVIDENCE_INVALID' };
    }
    return verifyCheckResult(definition.optional ? { ...result, optional: true } : result, definition.tests);
  });
  const missing = expected.filter(id => !reported.includes(id));
  const verdict = verdictOfChecks([...checks, ...missing.map(id => ({ id, status: 'NOT_RUN' }))]);
  const met = (passed, facts = {}) => ({ status: passed ? 'PASS' : 'FAIL', ...facts });
  const criteria = {
    checks: met(verdict.status === 'PASS', { verdict: verdict.status, ...verdict.checks, missing }),
    'candidate-identity': met(client.unchanged === true && client.commitSha === summary.commitSha && client.treeSha === identity.candidate.treeSha && candidate?.exited === null),
    'no-provider': met(finalUsage?.requests === 0 && finalUsage.committedMicroUsd === 0 && usage?.submissions === 0 && Object.keys(usage.refusals ?? {}).length === 0),
    entrance: met(boundaries?.beforeAdmission === 401 && boundaries.unknownCredential === 401 && boundaries.unlistedRoute === 404)
  };
  const failed = Object.keys(criteria).filter(id => criteria[id].status !== 'PASS');
  return { client: { ...client, checks }, criteria, status: failed.length ? 'FAILED' : 'PASS', code: failed.length ? 'LIVE_VALIDATION_HOSTED_CRITERIA_FAILED' : 'LIVE_VALIDATION_HOSTED_CRITERIA_MET',
    suiteVerdict: { status: verdict.status, code: verdict.code }, ...(failed.length ? { failedCriteria: failed } : {}) };
}

/**
 * Offer a private service on loopback. The existing suites refuse every other address, because they create and drop
 * data. The service behind it is just as disposable. `password` signs in to Redis first, which those suites cannot do.
 */
export async function openServiceRelay({ host, port, password }) {
  const sockets = new Set();
  const keep = socket => { sockets.add(socket); socket.on('error', () => socket.destroy()); socket.once('close', () => sockets.delete(socket)); return socket; };
  const server = createServer(client => {
    const upstream = keep(connect(port, host)); keep(client);
    client.once('close', () => upstream.destroy()); upstream.once('close', () => client.destroy());
    const join = () => { client.pipe(upstream); upstream.pipe(client); };
    if (!password) return join();
    client.pause();
    upstream.write(`*2\r\n$4\r\nAUTH\r\n$${Buffer.byteLength(password)}\r\n${password}\r\n`);
    return upstream.once('data', reply => { if (reply.toString('utf8') === '+OK\r\n') join(); else client.destroy(); });
  });
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
  return { port: server.address().port, close: () => new Promise(resolve => { for (const socket of sockets) socket.destroy(); server.close(resolve); }) };
}
/** Replace the two databases, whose names the suites insist on, with empty ones. Whoever is still connected is cut off. */
export function renewDatabases({ psql, databaseUrl, execute = execFileSync }) {
  const system = Object.fromEntries(['PATH', 'SystemRoot'].filter(name => process.env[name]).map(name => [name, process.env[name]]));
  for (const name of [SUITE_DATABASE_NAME, SUITE_MIGRATION_DATABASE_NAME]) {
    for (const statement of [`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`, `CREATE DATABASE "${name}"`]) {
      execute(psql, ['-X', '-q', '-v', 'ON_ERROR_STOP=1', '-c', statement, databaseUrl], { stdio: 'ignore', timeout: 30_000, windowsHide: true, env: { ...system, PGCONNECT_TIMEOUT: '10' } });
    }
  }
}
/**
 * What one check gets: the services that it needs, and in the container the settings that fit there. Each check creates
 * its schema itself and is disturbed by one that an earlier check has left. CI separates them by servers. Here there is one.
 */
export function suiteEnvironment(check, { addresses, renew, container }) {
  if (check.needs.some(need => ['postgres', 'postgres-sessions'].includes(need))) renew();
  return { ...serviceEnvironment(check, addresses), ...(container ? containerEnvironment(check) : {}) };
}
/** Loopback addresses of the private services in the form that the suites expect. */
async function openServices({ databaseUrl, redisUrl }) {
  const relays = []; const addresses = {};
  if (databaseUrl) {
    const { hostname, port, username, password } = new URL(databaseUrl);
    const relay = await openServiceRelay({ host: hostname, port: Number(port || 5432) }); relays.push(relay);
    addresses.postgres = `postgresql://${username}:${password}@127.0.0.1:${relay.port}/${SUITE_DATABASE_NAME}`;
    addresses.sessions = addresses.postgres;
  }
  if (redisUrl) {
    const { hostname, port, password } = new URL(redisUrl);
    const relay = await openServiceRelay({ host: hostname, port: Number(port || 6379), password: decodeURIComponent(password) }); relays.push(relay);
    addresses.redis = `redis://127.0.0.1:${relay.port}`;
  }
  return { addresses, close: () => Promise.all(relays.map(relay => relay.close())) };
}

/** A writable copy of the built files, joined with the history of the same commit. Git then shows every difference. */
function copyCandidate({ directory, gitDirectory, state }) {
  const work = path.join(state, 'work');
  const run = (...args) => execFileSync(args[0], args.slice(1), { stdio: 'ignore', timeout: PREPARATION_MS });
  mkdirSync(work, { mode: 0o700 });
  run('cp', '-RP', directory + '/.', work);
  run('cp', '-RP', gitDirectory, path.join(work, '.git'));
  run('chmod', '-R', 'u+w', work);
  chmodSync(work, 0o700);
  return work;
}

async function runSuite(input, signal) {
  const startedAt = Date.now();
  const { checks } = selectSuites([input.suite]);
  const candidate = input.gitDirectory ? copyCandidate(input) : input.directory;
  requireHosted(existsSync(path.join(candidate, '.git')), 'LIVE_VALIDATION_CANDIDATE_SHA_MISMATCH');
  const guard = createRevisionGuard({ directory: candidate, commitSha: input.commitSha });
  requireHosted(guard.treeSha === input.treeSha, 'LIVE_VALIDATION_CANDIDATE_SHA_MISMATCH');
  const services = await openServices(input);
  try {
    const preparedMs = Date.now() - startedAt;
    const results = await runChecks({ checks, candidate, root: candidate, commitSha: input.commitSha, guard, signal,
      environment: { ...process.env, ...(process.platform === 'win32' ? {} : { ARCANOS_VALIDATION_PYTHON: 'python3' }) },
      resourceEnvironment: check => suiteEnvironment(check, { addresses: services.addresses, renew: () => renewDatabases(input), container: Boolean(input.gitDirectory) }) });
    return { commitSha: input.commitSha, treeSha: guard.treeSha, unchanged: guard.unchanged(), platform: process.platform, preparedMs, checks: results };
  } finally { await services.close(); }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href && process.argv[2] === 'run') {
  // One line starts the suite. The end of the input means that the launcher has stopped waiting, or is gone.
  const abort = new AbortController(); const lines = createInterface({ input: process.stdin });
  lines.once('line', line => {
    runSuite(JSON.parse(line), abort.signal).catch(error => ({ code: hostedCode(error, FAILED) }))
      .then(reply => { process.stdout.write(JSON.stringify(reply) + '\n', () => process.exit(0)); });
  });
  let started = false; lines.once('line', () => { started = true; });
  lines.once('close', () => { abort.abort(); if (!started) process.exit(0); });
}
