/**
 * The hosted topology as Linux containers, provider-free only (profile layer: its HTTP client speaks the console's protocol).
 *
 *   node scripts/live-validation-hosted-containers.mjs --engine docker --candidate-sha <sha> [--profile <id>] [--rehearsal normal]
 *
 * It builds both images from this checkout and runs them with the names, ports, users, volume, limits, addresses and
 * start commands that the infrastructure file declares. It shows that the images build and that the roles work on
 * Linux and on a private network. One of four clients drives it:
 *   - an HTTP client that checks the infrastructure, for a conversation profile (default),
 *   - the commands of a suite profile, next to the candidate,
 *   - with --remote-python the isolated Python client, next to the candidate,
 *   - with --hybrid the native Windows console on this computer (--candidate-dir, --windows-python, --driver-python).
 * --stop-database ends the database during the run, and --cancel-after <seconds> gives the run up like an operator who
 * presses Ctrl+C. --report names a new file for the HTTP client, and for the others a directory that gets a receipt
 * signed with the key of this one check. No result of this file is a Railway receipt.
 */
import { execFile, execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { promisify } from 'node:util';
import { validationHash } from './live-validation-bootstrap.mjs';
import { readTrustedRunnerGitState } from './live-validation-controller.mjs';
import { createRevisionGuard } from './live-validation-checks.mjs';
import { createHostedDriver, createRemoteHostedDriver, hostedEvaluator } from './live-validation-hosted-acceptance.mjs';
import { createHostedTrustedManifest } from './live-validation-hosted-build.mjs';
import { assertRemoteRehearsalEnvironment, hostedRehearsalKindsOf, isHostedSubject, requireHosted } from './live-validation-hosted-contract.mjs';
import { removeHostedDirectory } from './live-validation-hosted-local.mjs';
import { jobsRanInWorker } from './live-validation-hosted-core-daemon.mjs';
import { HOSTED_PROFILES } from './live-validation-hosted-profiles.mjs';
import { runHostedValidation } from './live-validation-hosted-run.mjs';
import { HOSTED_LEDGER_PATH, HOSTED_SERVICE_BUILDS, HOSTED_SERVICE_IMAGES, HOSTED_SERVICE_NAMES } from './live-validation-hosted-target.mjs';
import { createHostedControllerKey, hostedSecret, readHostedPrivateKey, sha256 } from './live-validation-hosted-wire.mjs';
import { writeHostedReceipt } from './live-validation-hosted-cli.mjs';
import { inspectUniversalPr, publicGitHub } from './validate-live.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const execute = promisify(execFile);
const imagesOf = tag => Object.freeze({ trusted: 'localhost/arcanos-hosted-trusted:' + tag, candidate: 'localhost/arcanos-hosted-candidate:' + tag });
const READY_TIMEOUT_MS = 90_000;
/** A backend and then its worker may each take three minutes. */
const CANDIDATE_TIMEOUT_MS = 400_000;
/** How a service shows that it serves. PostgreSQL listens on TCP only after its setup. Redis has to ask for its password. */
const READY = Object.freeze({ postgres: { command: 'pg_isready -q -h 127.0.0.1 -U candidate && echo ready', reply: 'ready' }, redis: { command: 'redis-cli ping 2>&1; true', reply: 'NOAUTH' } });

/** Processors and memory of each service, taken from the infrastructure file, so that no rehearsal gets more than Railway would give. */
export function declaredServiceLimits(text = readFileSync(path.join(ROOT, 'infra/live-validation/hosted/.railway/railway.ts'), 'utf8')) {
  const limits = Object.fromEntries([...text.matchAll(/service\('([a-z-]+)', \{[\s\S]*?deploy: deploy\((\d+), (\d+)\)/gu)]
    .map(([, name, cpu, mebibytes]) => [name, { cpu: Number(cpu), mebibytes: Number(mebibytes) }]));
  requireHosted(Object.values(HOSTED_SERVICE_NAMES).every(name => limits[name]), 'LIVE_VALIDATION_HOSTED_INFRASTRUCTURE_UNSUPPORTED', 'limits');
  return limits;
}
/** The words of a start command. Railway starts an image with exactly these, and with no shell around them. */
export const startWords = command => [...command.matchAll(/"([^"]*)"|(\S+)/gu)].map(([, quoted, plain]) => quoted ?? plain);

export function createContainerHostedTopology({ engine, controllerSha, candidateSha, profile, publicKey, images = imagesOf('check'), limits = declaredServiceLimits() }) {
  const id = randomUUID().slice(0, 8);
  const network = `arcanos-hosted-${id}`; const volume = `arcanos-hosted-ledger-${id}`;
  const name = role => `arcanos-hosted-${role}-${id}`;
  const host = role => HOSTED_SERVICE_NAMES[role] + '.railway.internal';
  const run = (...args) => execute(engine, args, { timeout: 120_000, maxBuffer: 4_194_304 }).then(({ stdout }) => stdout.trim());
  const started = [];
  const railway = () => ({ RAILWAY_PROJECT_ID: projectId, RAILWAY_ENVIRONMENT_ID: environmentId, RAILWAY_SERVICE_ID: randomUUID(), RAILWAY_DEPLOYMENT_ID: randomUUID(), RAILWAY_GIT_COMMIT_SHA: controllerSha });
  const [projectId, environmentId] = [randomUUID(), randomUUID()];
  async function start(role, image, environment, options = [], words = []) {
    const { cpu, mebibytes } = limits[HOSTED_SERVICE_NAMES[role]];
    started.push(role);
    await run('run', '--detach', '--name', name(role), '--network', network, '--network-alias', host(role), '--security-opt', 'no-new-privileges',
      '--cpus', String(cpu), '--memory', mebibytes + 'm', '--memory-swap', mebibytes + 'm',
      ...Object.entries(environment).flatMap(([key, value]) => ['--env', `${key}=${value}`]), ...options, ...(words.length ? ['--entrypoint', words[0]] : []), image, ...words.slice(1));
  }
  /** Start a service from its pinned image with the declared command, and wait until it serves. */
  async function startService(role, environment, signal) {
    await start(role, 'docker.io/library/' + HOSTED_SERVICE_IMAGES[role], environment, [], startWords(HOSTED_SERVICE_BUILDS[role].startCommand));
    const { command, reply } = READY[role];
    for (const deadline = Date.now() + READY_TIMEOUT_MS; ; await delay(250, undefined, { signal })) {
      if ((await run('exec', name(role), 'sh', '-c', command).catch(() => '')).includes(reply)) return;
      requireHosted(Date.now() < deadline, `LIVE_VALIDATION_HOSTED_${role.toUpperCase()}_REQUIRED`);
    }
  }
  const logs = async role => (await execute(engine, ['logs', name(role)]).catch(error => error)).stderr;
  /** Wait for the backend. If it does not get ready, the launcher ends, and its last line says why. Nobody has to wait for a timeout then. */
  async function candidateServes(signal) {
    for (const deadline = Date.now() + CANDIDATE_TIMEOUT_MS; ; await delay(500, undefined, { signal })) {
      if (await run('exec', name('candidate'), 'wget', '-q', '-O', '/dev/null', 'http://127.0.0.1:8090/healthz').then(() => true, () => false)) return;
      const ended = await run('inspect', '--format', '{{.State.Running}}', name('candidate')).catch(() => '') === 'false';
      requireHosted(!ended && Date.now() < deadline, ended && /^(?:LIVE_VALIDATION|DEPLOYMENT)_[A-Z0-9_]+$/mu.exec(await logs('candidate'))?.[0] || 'LIVE_VALIDATION_HOSTED_CANDIDATE_NOT_READY');
    }
  }
  const role = (value, settings, port) => ({ ...railway(), PORT: String(port), ARCANOS_VALIDATION_ROLE: value, ARCANOS_VALIDATION_CONTROLLER_PUBLIC_KEY: publicKey, ...settings });
  const guard = `http://${host('guard')}:8081`;
  return Object.freeze({
    kind: 'local', expected: { controllerSha, sourceSha256: createHostedTrustedManifest({ root: ROOT, controllerSha }).sourceSha256 },
    async start({ signal } = {}) {
      await run('network', 'create', network); await run('volume', 'create', volume);
      const passwords = { postgres: hostedSecret(), redis: hostedSecret() };
      if (profile.infrastructure.postgres) await startService('postgres', { POSTGRES_USER: 'candidate', POSTGRES_DB: 'candidate', POSTGRES_PASSWORD: passwords.postgres }, signal);
      if (profile.infrastructure.redis) await startService('redis', { REDIS_PASSWORD: passwords.redis }, signal);
      signal?.throwIfAborted();
      await start('guard', images.trusted, role('guard', { ARCANOS_VALIDATION_DATA_DIR: HOSTED_LEDGER_PATH, RAILWAY_VOLUME_MOUNT_PATH: HOSTED_LEDGER_PATH }, 8081), ['--volume', `${volume}:${HOSTED_LEDGER_PATH}`]);
      // The project names both services for every profile, like the infrastructure file. The launcher passes on only what the profile declares.
      await start('candidate', images.candidate, role('candidate', { ARCANOS_VALIDATION_GUARD_ORIGIN: guard, ARCANOS_VALIDATION_BACKEND_PORT: '8080',
        ARCANOS_VALIDATION_CANDIDATE_SHA: candidateSha, ARCANOS_VALIDATION_PROFILE: profile.id,
        ARCANOS_VALIDATION_DATABASE_URL: `postgresql://candidate:${passwords.postgres}@${host('postgres')}:5432/candidate?sslmode=disable`,
        ARCANOS_VALIDATION_REDIS_URL: `redis://default:${passwords.redis}@${host('redis')}:6379` }, 8090),
      ['--tmpfs', '/run:rw,nosuid,mode=755,size=64m']); // The strictest default of a container runtime: /run is small and in memory.
      await start('ingress', images.trusted, role('ingress', { ARCANOS_VALIDATION_GUARD_ORIGIN: guard,
        ARCANOS_VALIDATION_CANDIDATE_ORIGIN: `http://${host('candidate')}:8080`, ARCANOS_VALIDATION_CANDIDATE_CONTROL_ORIGIN: `http://${host('candidate')}:8090` }, 8080),
      ['--publish', '127.0.0.1::8080']);
      await candidateServes(signal);
      const address = (await run('port', name('ingress'), '8080/tcp')).split('\n')[0];
      return { origin: `http://127.0.0.1:${address.split(':').at(-1)}` };
    },
    /** Like the platform: ask the process to stop, and start it again in the same deployment. */
    async restart(value) { await run('restart', '--time', '10', name(value)); },
    /** End the database without warning, as a failing host would. */
    async stopDatabase() { await run('kill', name('postgres')); },
    /** Which user each process has, read from outside the container. */
    async users() { return Object.fromEntries(await Promise.all(['guard', 'ingress', 'candidate'].map(async value => [value, await run('exec', name(value), 'ps', '-o', 'user,args').catch(() => '')]))); },
    /**
     * Act as the backend's user. It has to be able to write its own logs, and the launcher has to see the denial that
     * is written here, although it runs as another user.
     */
    async recordDenial() { await run('exec', '--user', '1000', name('candidate'), 'sh', '-c', 'cd /run/arcanos-candidate && touch log/check && echo check >> egress.log'); },
    logs,
    /** The most memory that the candidate's container has used, and how often the kernel ended a process for lack of it. */
    async memory() {
      const text = await run('exec', name('candidate'), 'sh', '-c', 'cat /sys/fs/cgroup/memory.peak; grep "^oom_kill " /sys/fs/cgroup/memory.events').catch(() => '');
      const [, peak, kills] = /^(\d+)\s+oom_kill (\d+)$/u.exec(text) ?? [];
      return { limitMebibytes: limits[HOSTED_SERVICE_NAMES.candidate].mebibytes, peakMebibytes: peak ? Math.ceil(Number(peak) / 1_048_576) : null, outOfMemoryKills: kills ? Number(kills) : null };
    },
    async stop() {
      const failures = [];
      for (const value of started.toReversed()) await run('rm', '--force', '--volumes', name(value)).catch(() => failures.push(value));
      await run('network', 'rm', network).catch(() => failures.push('network')); await run('volume', 'rm', volume).catch(() => failures.push('volume'));
      // Whatever the commands above said: nothing of this run may still be there.
      for (const [kind, ...list] of [['container', 'ps', '--all', '--format', '{{.Names}}'], ['volume', 'volume', 'ls', '--format', '{{.Name}}'], ['network', 'network', 'ls', '--format', '{{.Name}}']]) {
        const left = await run(...list, '--filter', `name=${id}`).catch(() => 'unknown');
        if (left) failures.push(`${kind}:left`);
      }
      return { status: failures.length ? 'FAIL' : 'PASS', stopped: started, failures };
    }
  });
}

/** Ask each question once, over the protocol that the console uses, and read each durable job until it ends. */
function createHttpConversationDriver({ during = async () => {}, afterwards }) {
  return { id: 'http', readPrivate: () => null, async run({ profile, origin, token, signal }) {
    const history = []; const units = [];
    const sessionId = randomUUID();
    const { routes } = profile.ingress; const question = routes.find(route => route.submission); const result = routes.find(route => route.answerPath);
    for (const unit of profile.fixture.units) {
      const messages = [...history, { role: 'user', content: unit.prompt }];
      const response = await fetch(origin + question.path, { method: 'POST', signal, headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json', 'x-request-id': randomUUID() },
        body: JSON.stringify({ action: 'query', prompt: unit.prompt, messages, executionMode: 'async', sessionId }) });
      const accepted = await response.json();
      const row = { id: unit.id, httpStatus: response.status, state: 'failed', answerSha256: null };
      units.push(row);
      if (response.status !== 202) continue;
      await during(units.length);
      for (let tries = 0; tries < 200; tries += 1) {
        const job = await fetch(origin + result.path.replace('{uuid}', accepted.jobId), { signal, headers: { authorization: 'Bearer ' + token, 'x-arcanos-job-read-token': accepted.jobReadToken } }).then(async reply => { row.readStatus = reply.status; return reply.json(); });
        if (row.readStatus === 503 && tries >= 20) break; // The backend cannot read its jobs any more. A client would pause here.
        const answer = result.answerPath.reduce((value, key) => value?.[key], job);
        if (job.status === 'completed' && typeof answer === 'string') { Object.assign(row, { state: 'answered', answerSha256: sha256(answer.trim()) }); history.push({ role: 'user', content: unit.prompt }, { role: 'assistant', content: answer }); }
        if (['completed', 'failed', 'cancelled', 'expired'].includes(job.status)) break;
        await delay(250, undefined, { signal });
      }
    }
    await afterwards();
    return { completed: true, units };
  } };
}

/** Roles in which a process is still root, or in which nobody could read the processes. Root may exist only until a role has prepared itself. */
export function rootRoles(users) {
  const processes = text => text.split('\n').slice(1).filter(line => line.trim() && !/\bps\b/u.test(line));
  return ['guard', 'ingress', 'candidate'].filter(role => { const list = processes(users?.[role] ?? ''); return !list.length || list.some(line => /^\s*(?:root|0)\s/u.test(line)); });
}
/** What this check expects of each kind of run. A database that was stopped changes the expectation of a normal one. */
export const evaluateContainers = databaseStopped => ({ profile, rehearsal, summary }) => {
  const { client, usage, candidate, ingress, boundaries, closeReason, interruption } = summary;
  const total = profile.fixture.units.length;
  const answered = client.units.filter(unit => unit.state === 'answered').length;
  const same = (left, right) => JSON.stringify(left) === JSON.stringify(right);
  const kind = databaseStopped ? 'databaseStopped' : rehearsal === 'normal' || rehearsal === 'maximum' && usage.open ? 'complete' : rehearsal;
  const checks = {
    complete() {
      const finalCalls = usage.requests.filter(item => item.stage === 'authority');
      return { answered: answered === total, jobs: same(candidate.database['gpt-jobs'], [['completed', '0', String(total)]]), context: same(finalCalls.map(item => item.earlier), finalCalls.map((_item, index) => index)),
        module: ingress.jobs.length === total && ingress.jobs.every(job => job.module === 'ARCANOS:CORE' && job.action === 'query'),
        sameAnswers: client.units.every((unit, index) => ingress.jobs.find(job => job.jobSha256 === ingress.submissions[index].jobSha256)?.answerSha256 === unit.answerSha256), limited: boundaries.furtherSubmission === 429 };
    },
    maximum: () => ({ refused: /_(?:SPEND|REQUEST|TOKEN)_LIMIT$/u.test(closeReason), within: usage.usage.committedMicroUsd <= profile.limits.maxSpendMicroUsd }),
    interrupted: () => ({ closed: ['ROLE_STOPPED', 'GUARD_RESTARTED'].includes(closeReason) && interruption.guardReplaced, notContinued: answered < total,
      allowanceKept: usage.usage.requests === interruption.requestsAtRestart && usage.usage.uncertain === 1 }),
    failures() {
      // An answer that ran out of time ends as a completed job with a notice. Every other planned failure is a failed job.
      const planned = Object.entries(profile.synthetic.failures).filter(([, failure]) => !failure.timeout).map(([call]) => call.split('/')[1]);
      // Nobody knows what a call has cost that failed or never answered, so exactly those stay reserved.
      const unknown = Object.values(profile.synthetic.failures).filter(failure => failure.error || failure.timeout).length;
      return { failed: same(client.units.filter(unit => unit.state === 'failed').map(unit => unit.id), planned), uncertain: usage.usage.uncertain === unknown, continued: usage.open && usage.submissions === total, limited: boundaries.furtherSubmission === 429 };
    },
    // Without its database the backend can prove nothing. The evidence has to be missing then, not invented.
    databaseStopped: () => ({ evidenceMissing: candidate.database['gpt-jobs'] === null, notInvented: answered < total, stillRunning: candidate.exited === null, closed: closeReason === 'CONTROLLER_CLOSED' && summary.runOpenAtEnd === false })
  }[kind]();
  // Exactly the one denial that this check wrote itself: none from the backend, and none that went unseen.
  Object.assign(checks, { egress: candidate.deniedEgress === 1, entrance: boundaries.beforeAdmission === 401 && boundaries.unknownCredential === 401 });
  if (profile.infrastructure.workers) Object.assign(checks, { worker: databaseStopped ? candidate.worker?.ready === true : jobsRanInWorker(candidate) });
  const failed = Object.keys(checks).filter(key => !checks[key]);
  // This check judges the infrastructure. The profile's own criteria need its real client.
  const criteria = Object.fromEntries(profile.acceptance.criteria.map(id => [id, { status: 'NOT_ASSESSED' }]));
  return { status: failed.length ? 'FAILED' : 'PASS', code: failed.length ? 'LIVE_VALIDATION_HOSTED_CRITERIA_FAILED' : 'LIVE_VALIDATION_HOSTED_CRITERIA_MET', checks, criteria };
};

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const option = (flag, fallback) => { const at = process.argv.indexOf(flag); return at < 0 ? fallback : process.argv[at + 1]; };
  const has = flag => process.argv.includes(flag);
  const engine = option('--engine', 'docker'); const candidateSha = option('--candidate-sha'); const images = imagesOf(option('--tag', 'check'));
  requireHosted(/^[a-f0-9]{40}$/u.test(candidateSha ?? ''), 'LIVE_VALIDATION_HOSTED_ARGUMENT_INVALID');
  const controllerSha = option('--controller-sha') ?? execFileSync('git', ['-C', ROOT, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
  const profile = HOSTED_PROFILES.get(option('--profile', 'core-daemon-foundation'));
  const client = profile.suite ? 'suite' : has('--remote-python') ? 'python' : has('--hybrid') ? 'native' : 'http';
  const rehearsal = option('--rehearsal', 'normal'); const databaseStopped = has('--stop-database'); const cancelAfter = has('--cancel-after') ? Number(option('--cancel-after')) : undefined;
  // The Python client cannot sit out a call that never answers. Every other planned failure it reports like the console.
  const timesOut = rehearsal === 'failures' && Object.values(profile.synthetic.failures ?? {}).some(failure => failure.timeout);
  requireHosted(hostedRehearsalKindsOf(profile).includes(rehearsal) && !(client === 'python' && timesOut) && !(has('--remote-python') && has('--hybrid'))
    && (!databaseStopped || client === 'http') && (cancelAfter === undefined || cancelAfter >= 0 && !databaseStopped), 'LIVE_VALIDATION_HOSTED_INVOCATION_INVALID');
  const git = args => execFileSync('git', ['-C', ROOT, ...args]);
  // Without a pull request, the subject is one commit. It cannot move, so there is nothing to ask GitHub about.
  const selection = { prNumber: has('--pr') ? Number(option('--pr')) : null, commitSha: candidateSha, baseSha: option('--base-sha', null) };
  requireHosted(isHostedSubject(selection), 'LIVE_VALIDATION_HOSTED_ARGUMENT_INVALID');
  const pullRequest = selection.prNumber !== null;
  const checkHead = async signal => {
    if (!pullRequest) return 'NO_PR';
    const pr = await inspectUniversalPr(publicGitHub(), selection, { includeFiles: false, signal });
    requireHosted(pr.baseSha === selection.baseSha, 'LIVE_VALIDATION_PR_BASE_MOVED');
    return undefined;
  };
  // Evidence about a pull request comes from a committed controller. Any other result says whether this one was.
  const isCommitted = () => { try { return readTrustedRunnerGitState(ROOT).head === controllerSha; } catch { return false; } };
  const controllerCheckout = isCommitted() ? 'COMMITTED' : 'UNCOMMITTED';
  if (pullRequest) {
    assertRemoteRehearsalEnvironment(process.env);
    requireHosted(controllerCheckout === 'COMMITTED', 'LIVE_VALIDATION_TRUSTED_CHECKOUT_INVALID');
    await checkHead();
  }
  const build = (kind, args) => execFileSync(engine, ['build', '--file', path.join(ROOT, `infra/live-validation/hosted/${kind}.Dockerfile`), '--tag', images[kind],
    '--build-arg', `RAILWAY_GIT_COMMIT_SHA=${controllerSha}`, ...args, ROOT], { stdio: ['ignore', 'inherit', 'inherit'] });
  if (!has('--no-build')) { build('trusted', []); build('candidate', ['--build-arg', `ARCANOS_VALIDATION_CANDIDATE_SHA=${candidateSha}`]); }
  if (!has('--build-only')) {
    const keys = createHostedControllerKey(); const directory = mkdtempSync(path.join(tmpdir(), 'arcanos-hosted-containers-'));
    const treeSha = JSON.parse(execFileSync(engine, ['run', '--rm', '--entrypoint', 'cat', images.candidate, '/opt/validation/candidate.json'], { encoding: 'utf8' })).treeSha;
    const topology = createContainerHostedTopology({ engine, controllerSha, candidateSha, profile, publicKey: keys.publicKey, images });
    const createDriver = {
      http: () => createHttpConversationDriver({ afterwards: topology.recordDenial,
        ...(databaseStopped ? { during: async count => { if (count === Math.floor(profile.fixture.units.length / 2) + 1) await topology.stopDatabase(); } } : {}) }),
      suite: () => createRemoteHostedDriver(profile),
      python() {
        requireHosted(git(['rev-parse', candidateSha + '^{tree}']).toString().trim() === treeSha, 'LIVE_VALIDATION_CANDIDATE_SHA_MISMATCH');
        return createRemoteHostedDriver(profile, name => git(['cat-file', 'blob', candidateSha + ':' + name]));
      },
      native() {
        const candidateRoot = option('--candidate-dir');
        requireHosted(candidateRoot && path.isAbsolute(candidateRoot) && createRevisionGuard({ directory: candidateRoot, commitSha: candidateSha }).treeSha === treeSha, 'LIVE_VALIDATION_CANDIDATE_SHA_MISMATCH');
        return createHostedDriver(profile, { controllerRoot: ROOT, candidateRoot, python: option('--windows-python'), driverPython: option('--driver-python') });
      }
    };
    // Ctrl+C ends the run, and not the program that still has to remove the containers.
    const operator = new AbortController();
    for (const name of ['SIGINT', 'SIGTERM']) process.on(name, () => operator.abort());
    let users; let logs; let memory;
    const observed = { ...topology, note() { if (cancelAfter !== undefined) setTimeout(() => operator.abort(), cancelAfter * 1_000); },
      async stop() {
        [users, memory] = [await topology.users(), await topology.memory()];
        if (client !== 'python') logs = await topology.logs('candidate').catch(() => '');
        return topology.stop();
      } };
    const summary = await runHostedValidation({ topology: observed, registry: HOSTED_PROFILES, profile, privateKey: readHostedPrivateKey(keys.privateKey),
      pr: { source: pullRequest ? 'pr' : 'commit', ...selection, treeSha }, assertCurrentHead: checkHead, signal: operator.signal,
      planSha256: validationHash({ scope: 'container-check', controllerSha, candidateSha, rehearsal, nonce: randomUUID() }), targetSha256: sha256('container'),
      attempt: 1, mode: 'rehearsal', rehearsal, directory, driver: createDriver[client](),
      evaluate: client === 'http' ? evaluateContainers(databaseStopped) : hostedEvaluator(profile) });
    await removeHostedDirectory(directory);
    const root = rootRoles(users);
    // A run that failed for another reason keeps that reason. Its containers may have ended before anybody could look.
    if (root.length && summary.status === 'PASS') Object.assign(summary, { status: 'FAILED', code: 'LIVE_VALIDATION_HOSTED_ROOT_PROCESS' });
    const receipt = { ...summary, rootProcesses: root, memory, controllerCheckout };
    if (option('--report')) {
      if (client === 'http') writeFileSync(option('--report'), JSON.stringify(receipt, null, 2), { flag: 'wx', mode: 0o600 });
      else {
        mkdirSync(option('--report'), { recursive: true, mode: 0o700 });
        writeHostedReceipt(option('--report'), { ...receipt, controllerPublicKey: keys.publicKey }, readHostedPrivateKey(keys.privateKey));
      }
    }
    // A run that was given up on purpose has to end as cancelled, with its ledger entry closed and nothing left behind.
    const asExpected = cancelAfter === undefined ? summary.status === 'PASS'
      : summary.code === 'LIVE_VALIDATION_CANCELLED' && summary.runOpenAtEnd === false && summary.cleanup.status === 'PASS' && !root.length;
    console.log(JSON.stringify({ check: asExpected ? 'PASS' : 'FAILED', status: summary.status, code: summary.code, profile: profile.id, client, rehearsal, checks: summary.checks,
      criteria: Object.fromEntries(Object.entries(summary.criteria ?? {}).map(([id, item]) => [id, item.status])), usage: summary.finalUsage, closeReason: summary.closeReason,
      rootProcesses: root, memory, cleanup: summary.cleanup, controllerCheckout }));
    if (!asExpected) { if (logs) console.error(String(logs).slice(-2_000)); process.exitCode = 1; }
  }
}
