/**
 * The hosted topology as Linux containers, provider-free only (profile layer: its client speaks the first profile's protocol).
 *
 *   node scripts/live-validation-hosted-containers.mjs --engine docker --candidate-sha <sha> [--rehearsal normal] [--stop-database]
 *
 * It builds both images from this checkout and runs them with the names, ports, users, volume and database
 * address that the infrastructure file declares. It shows that the images build and that the roles work on Linux
 * and on a private network. The default HTTP client checks infrastructure. The optional isolated Python
 * transport preflight never awards a managed Railway or Windows receipt.
 */
import { execFile, execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { promisify } from 'node:util';
import { validationHash } from './live-validation-bootstrap.mjs';
import { readTrustedRunnerGitState } from './live-validation-controller.mjs';
import { createRemoteRehearsalDriver, hostedEvaluator } from './live-validation-hosted-acceptance.mjs';
import { createHostedTrustedManifest } from './live-validation-hosted-build.mjs';
import { assertRemoteRehearsalEnvironment, HOSTED_REHEARSALS, requireHosted } from './live-validation-hosted-contract.mjs';
import { HOSTED_PROFILES } from './live-validation-hosted-profiles.mjs';
import { runHostedValidation } from './live-validation-hosted-run.mjs';
import { HOSTED_LEDGER_PATH, HOSTED_POSTGRES_IMAGE } from './live-validation-hosted-target.mjs';
import { createHostedControllerKey, hostedSecret, readHostedPrivateKey, sha256 } from './live-validation-hosted-wire.mjs';
import { writeHostedReceipt } from './live-validation-hosted-cli.mjs';
import { inspectUniversalPr, publicGitHub } from './validate-live.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const POSTGRES = 'docker.io/library/' + HOSTED_POSTGRES_IMAGE;
const execute = promisify(execFile);

function createContainerHostedTopology({ engine, controllerSha, candidateSha, profile, publicKey, images }) {
  const id = randomUUID().slice(0, 8);
  const network = `arcanos-hosted-${id}`; const volume = `arcanos-hosted-ledger-${id}`;
  const name = role => `arcanos-hosted-${role}-${id}`;
  const run = (...args) => execute(engine, args, { timeout: 120_000, maxBuffer: 4_194_304 }).then(({ stdout }) => stdout.trim());
  const started = [];
  const railway = () => ({ RAILWAY_PROJECT_ID: projectId, RAILWAY_ENVIRONMENT_ID: environmentId, RAILWAY_SERVICE_ID: randomUUID(), RAILWAY_DEPLOYMENT_ID: randomUUID(), RAILWAY_GIT_COMMIT_SHA: controllerSha });
  const [projectId, environmentId] = [randomUUID(), randomUUID()];
  async function start(role, host, image, environment, extra = []) {
    started.push(role);
    await run('run', '--detach', '--name', name(role), '--network', network, '--network-alias', host, '--security-opt', 'no-new-privileges',
      ...Object.entries(environment).flatMap(([key, value]) => ['--env', `${key}=${value}`]), ...extra, image);
  }
  const role = (value, settings, port) => ({ ...railway(), PORT: String(port), ARCANOS_VALIDATION_ROLE: value, ARCANOS_VALIDATION_CONTROLLER_PUBLIC_KEY: publicKey, ...settings });
  const guard = 'http://provider-guard.railway.internal:8081';
  return Object.freeze({
    kind: 'local', expected: { controllerSha, sourceSha256: createHostedTrustedManifest({ root: ROOT, controllerSha }).sourceSha256 },
    async start() {
      await run('network', 'create', network); await run('volume', 'create', volume);
      const password = hostedSecret();
      await start('postgres', 'candidate-postgres.railway.internal', POSTGRES, { POSTGRES_USER: 'candidate', POSTGRES_DB: 'candidate', POSTGRES_PASSWORD: password });
      await start('guard', 'provider-guard.railway.internal', images.trusted, role('guard', { ARCANOS_VALIDATION_DATA_DIR: HOSTED_LEDGER_PATH, RAILWAY_VOLUME_MOUNT_PATH: HOSTED_LEDGER_PATH }, 8081), ['--volume', `${volume}:${HOSTED_LEDGER_PATH}`]);
      await start('candidate', 'candidate-backend.railway.internal', images.candidate, role('candidate', { ARCANOS_VALIDATION_GUARD_ORIGIN: guard, ARCANOS_VALIDATION_BACKEND_PORT: '8080',
        ARCANOS_VALIDATION_CANDIDATE_SHA: candidateSha, ARCANOS_VALIDATION_PROFILE: profile.id,
        ARCANOS_VALIDATION_DATABASE_URL: `postgresql://candidate:${password}@candidate-postgres.railway.internal:5432/candidate?sslmode=disable` }, 8090));
      await start('ingress', 'validation-ingress.railway.internal', images.trusted, role('ingress', { ARCANOS_VALIDATION_GUARD_ORIGIN: guard,
        ARCANOS_VALIDATION_CANDIDATE_ORIGIN: 'http://candidate-backend.railway.internal:8080', ARCANOS_VALIDATION_CANDIDATE_CONTROL_ORIGIN: 'http://candidate-backend.railway.internal:8090' }, 8080),
      ['--publish', '127.0.0.1::8080']);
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
    async logs(value) { return (await execute(engine, ['logs', name(value)]).catch(error => error)).stderr; },
    async stop() {
      const failures = [];
      for (const value of started.toReversed()) await run('rm', '--force', '--volumes', name(value)).catch(() => failures.push(value));
      await run('network', 'rm', network).catch(() => failures.push('network')); await run('volume', 'rm', volume).catch(() => failures.push('volume'));
      return { status: failures.length ? 'FAIL' : 'PASS', stopped: started, failures };
    }
  });
}

/** Ask each question once, over the protocol that the console uses, and read each durable job until it ends. */
function createHttpConversationDriver({ during = async () => {}, afterwards }) {
  return { id: 'http', readPrivate: () => null, async run({ profile, origin, token }) {
    const history = []; const units = [];
    const sessionId = randomUUID();
    for (const unit of profile.fixture.units) {
      const messages = [...history, { role: 'user', content: unit.prompt }];
      const response = await fetch(origin + '/gpt/arcanos-core', { method: 'POST', headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json', 'x-request-id': randomUUID() },
        body: JSON.stringify({ action: 'query', prompt: unit.prompt, messages, executionMode: 'async', sessionId }) });
      const accepted = await response.json();
      const row = { id: unit.id, httpStatus: response.status, state: 'failed', answerSha256: null };
      units.push(row);
      if (response.status !== 202) continue;
      await during(units.length);
      for (let tries = 0; tries < 200; tries += 1) {
        const job = await fetch(`${origin}/jobs/${accepted.jobId}/result`, { headers: { authorization: 'Bearer ' + token, 'x-arcanos-job-read-token': accepted.jobReadToken } }).then(async reply => { row.readStatus = reply.status; return reply.json(); });
        if (row.readStatus === 503 && tries >= 20) break; // The backend cannot read its jobs any more. A client would pause here.
        const answer = job.result?.result?.result;
        if (job.status === 'completed' && typeof answer === 'string') { Object.assign(row, { state: 'answered', answerSha256: sha256(answer.trim()) }); history.push({ role: 'user', content: unit.prompt }, { role: 'assistant', content: answer }); }
        if (['completed', 'failed', 'cancelled', 'expired'].includes(job.status)) break;
        await delay(250);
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
      return { failed: same(client.units.filter(unit => unit.state === 'failed').map(unit => unit.id), planned), uncertain: usage.usage.uncertain === 2, continued: usage.open && usage.submissions === total, limited: boundaries.furtherSubmission === 429 };
    },
    // Without its database the backend can prove nothing. The evidence has to be missing then, not invented.
    databaseStopped: () => ({ evidenceMissing: candidate.database['gpt-jobs'] === null, notInvented: answered < total, stillRunning: candidate.exited === null, closed: closeReason === 'CONTROLLER_CLOSED' && summary.runOpenAtEnd === false })
  }[kind]();
  // Exactly the one denial that this check wrote itself: none from the backend, and none that went unseen.
  Object.assign(checks, { egress: candidate.deniedEgress === 1, entrance: boundaries.beforeAdmission === 401 && boundaries.unknownCredential === 401 });
  const failed = Object.keys(checks).filter(key => !checks[key]);
  // This check judges the infrastructure. The profile's own criteria need its real client.
  const criteria = Object.fromEntries(profile.acceptance.criteria.map(id => [id, { status: 'NOT_ASSESSED' }]));
  return { status: failed.length ? 'FAILED' : 'PASS', code: failed.length ? 'LIVE_VALIDATION_HOSTED_CRITERIA_FAILED' : 'LIVE_VALIDATION_HOSTED_CRITERIA_MET', checks, criteria };
};

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const option = (flag, fallback) => { const at = process.argv.indexOf(flag); return at < 0 ? fallback : process.argv[at + 1]; };
  const engine = option('--engine', 'docker'); const candidateSha = option('--candidate-sha');
  requireHosted(/^[a-f0-9]{40}$/u.test(candidateSha ?? ''), 'LIVE_VALIDATION_HOSTED_ARGUMENT_INVALID');
  const controllerSha = option('--controller-sha', execFileSync('git', ['-C', ROOT, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim());
  const python = process.argv.includes('--remote-python');
  const rehearsal = option('--rehearsal', 'normal');
  const git = args => execFileSync('git', ['-C', ROOT, ...args]);
  const selection = { prNumber: Number(option('--pr')), commitSha: candidateSha, baseSha: option('--base-sha') };
  const checkHead = async signal => {
    const pr = await inspectUniversalPr(publicGitHub(), selection, { includeFiles: false, signal });
    requireHosted(pr.baseSha === selection.baseSha, 'LIVE_VALIDATION_PR_BASE_MOVED');
  };
  if (python) {
    requireHosted(!process.argv.includes('--stop-database') && HOSTED_REHEARSALS.includes(rehearsal),
      'LIVE_VALIDATION_HOSTED_INVOCATION_INVALID');
    requireHosted(Number.isSafeInteger(selection.prNumber) && selection.prNumber > 0 && /^[a-f0-9]{40}$/u.test(selection.baseSha ?? ''), 'LIVE_VALIDATION_HOSTED_ARGUMENT_INVALID');
    assertRemoteRehearsalEnvironment(process.env);
    requireHosted(readTrustedRunnerGitState(ROOT).head === controllerSha, 'LIVE_VALIDATION_TRUSTED_CHECKOUT_INVALID');
    await checkHead();
  }
  const images = { trusted: 'localhost/arcanos-hosted-trusted:check', candidate: 'localhost/arcanos-hosted-candidate:check' };
  const build = (kind, args) => execFileSync(engine, ['build', '--file', path.join(ROOT, `infra/live-validation/hosted/${kind}.Dockerfile`), '--tag', images[kind],
    '--build-arg', `RAILWAY_GIT_COMMIT_SHA=${controllerSha}`, ...args, ROOT], { stdio: ['ignore', 'inherit', 'inherit'] });
  if (!process.argv.includes('--no-build')) { build('trusted', []); build('candidate', ['--build-arg', `ARCANOS_VALIDATION_CANDIDATE_SHA=${candidateSha}`]); }
  if (!process.argv.includes('--build-only')) {
    const profile = HOSTED_PROFILES.get('core-daemon-foundation'); const keys = createHostedControllerKey();
    const treeSha = JSON.parse(execFileSync(engine, ['run', '--rm', '--entrypoint', 'cat', images.candidate, '/opt/validation/candidate.json'], { encoding: 'utf8' })).treeSha;
    const databaseStopped = process.argv.includes('--stop-database');
    if (python) requireHosted(git(['rev-parse', candidateSha + '^{tree}']).toString().trim() === treeSha, 'LIVE_VALIDATION_CANDIDATE_SHA_MISMATCH');
    const driver = python ? createRemoteRehearsalDriver(profile, name => git(['cat-file', 'blob', candidateSha + ':' + name])) : null;
    const topology = createContainerHostedTopology({ engine, controllerSha, candidateSha, profile, publicKey: keys.publicKey, images });
    let users; let logs;
    const observed = { ...topology, async stop() { users = await topology.users(); if (!python) logs = await topology.logs('candidate').catch(() => ''); return topology.stop(); } };
    const summary = await runHostedValidation({ topology: observed, registry: HOSTED_PROFILES, profile, privateKey: readHostedPrivateKey(keys.privateKey),
      pr: python ? { ...selection, treeSha } : { prNumber: 1, commitSha: candidateSha, baseSha: 'b'.repeat(40), treeSha },
      ...(python ? { assertCurrentHead: checkHead } : {}),
      planSha256: validationHash({ scope: 'container-check', controllerSha, candidateSha, rehearsal, nonce: randomUUID() }), targetSha256: sha256('container'),
      attempt: 1, mode: 'rehearsal', rehearsal, directory: mkdtempSync(path.join(tmpdir(), 'arcanos-hosted-containers-')),
      driver: driver ?? createHttpConversationDriver({ afterwards: topology.recordDenial, ...(databaseStopped ? { during: async count => { if (count === 4) await topology.stopDatabase(); } } : {}) }),
      evaluate: python ? hostedEvaluator(profile) : evaluateContainers(databaseStopped) });
    const root = rootRoles(users);
    if (root.length) Object.assign(summary, { status: 'FAILED', code: 'LIVE_VALIDATION_HOSTED_ROOT_PROCESS' });
    if (option('--report')) {
      if (python) writeHostedReceipt(option('--report'), { ...summary, rootProcesses: root, controllerPublicKey: keys.publicKey }, readHostedPrivateKey(keys.privateKey));
      else writeFileSync(option('--report'), JSON.stringify({ ...summary, rootProcesses: root }, null, 2), { flag: 'wx', mode: 0o600 });
    }
    console.log(JSON.stringify({ status: summary.status, code: summary.code, checks: summary.checks, usage: summary.finalUsage, closeReason: summary.closeReason, rootProcesses: root, cleanup: summary.cleanup.status }));
    if (summary.status !== 'PASS' || root.length) { if (!python) console.error(String(logs).slice(-2_000)); process.exitCode = 1; }
  }
}
