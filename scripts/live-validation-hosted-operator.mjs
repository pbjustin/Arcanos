/**
 * A single private Railway deployment owns one provider-free set. It runs the trusted checkout only.
 * No server, incoming commands, stored management token or third-party project dependency.
 */
import { execFile, execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { gzipSync } from 'node:zlib';
import { validationHash } from './live-validation-bootstrap.mjs';
import { readTrustedRunnerGitState } from './live-validation-controller.mjs';
import { initializeHostedOperatorDirectory } from './live-validation-hosted-cli.mjs';
import { assertRemoteRehearsalEnvironment, HOSTED_REHEARSALS, requireHosted } from './live-validation-hosted-contract.mjs';
import { HOSTED_PROFILES } from './live-validation-hosted-profiles.mjs';
import { assertHostedSandboxTarget, CONTROLLER_NAME, CONTROLLER_SESSION, controllerMarker, createHostedServiceOperator, HOSTED_JOURNAL, readHostedJournal,
  HOSTED_RAILWAY_DOCUMENTS } from './live-validation-hosted-railway.mjs';
import { createSandboxOperatorSession, requestRailway } from './live-validation-hosted-sandbox.mjs';
import { validateHostedTarget } from './live-validation-hosted-target.mjs';
import { hostedCode, openHostedMessage, readHostedPublicKey, sealHostedCommand, sha256 } from './live-validation-hosted-wire.mjs';
import { publicGitHub, runUniversalLiveValidation } from './validate-live.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const INVALID = 'LIVE_VALIDATION_CONTROLLER_IDENTITY_INVALID';
const AUTH = 'LIVE_VALIDATION_CONTROLLER_LOGIN_REQUIRED';
const BINDING = 'LIVE_VALIDATION_CONTROLLER_BINDING_FAILED';
const MAIN_REF = 'refs/heads/main';
const sha = /^[a-f0-9]{40}$/u;
const report = value => console.log('ARCANOS_VALIDATION_EVENT ' + JSON.stringify(value));
const credentials = name => /(?:PRIVATE KEY|Bearer [A-Za-z0-9_-]{8}|sk-[a-zA-Z0-9_-]{16}|postgres(?:ql)?:\/\/|"(?:token|password|sessionId|prompt|apiKey|privateKey|accessToken|refreshToken)"\s*:)/iu.test(name);

/** All public input is checked before a browserless sign-in can even be requested. */
export function readControllerSession(env, head, now = Date.now()) {
  assertRemoteRehearsalEnvironment(env);
  const input = JSON.parse(Buffer.from(env[CONTROLLER_SESSION], 'base64url').toString('utf8'));
  const { target, workspaceId, serviceId, controllerPr, controllerSha, pr, profileId, profileSha256, mode, expiresAtMs } = input;
  const profile = HOSTED_PROFILES.get(profileId);
  const fromMain = input.controllerRef === MAIN_REF;
  const source = fromMain ? 'controllerRef' : 'controllerPr';
  requireHosted(Object.keys(input).sort().join() === source + ',controllerSha,expiresAtMs,mode,pr,profileId,profileSha256,serviceId,target,workspaceId'
    && Object.keys(pr).sort().join() === 'baseSha,commitSha,prNumber,treeSha' && ['preflight', 'run'].includes(mode)
    && Number.isSafeInteger(expiresAtMs) && now < expiresAtMs && expiresAtMs <= now + 1_800_000
    && Number.isSafeInteger(pr.prNumber) && pr.prNumber > 0
    && (fromMain ? controllerSha === pr.baseSha : Number.isSafeInteger(controllerPr) && controllerPr > 0 && controllerPr !== pr.prNumber)
    && [controllerSha, pr.commitSha, pr.treeSha, pr.baseSha].every(id => sha.test(id)) && controllerSha === head && head !== pr.commitSha
    && profile?.rehearsalDriver === 'railway-python' && profileSha256 === HOSTED_PROFILES.digest(profileId)
    && target.controllerPublicKey === null && target.reviewedNotificationRuleIds?.length === 0 && !credentials(JSON.stringify(input))
    && env.RAILWAY_PROJECT_ID === target.projectId && env.RAILWAY_ENVIRONMENT_ID === target.environmentId
    && env.RAILWAY_SERVICE_ID === serviceId && !Object.values(target.services).includes(serviceId)
    && env.RAILWAY_SERVICE_NAME === CONTROLLER_NAME && env.RAILWAY_GIT_COMMIT_SHA === controllerSha
    && /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/u.test(env.RAILWAY_DEPLOYMENT_ID ?? '')
    && !env.RAILWAY_PUBLIC_DOMAIN && !env.RAILWAY_VOLUME_ID && !env.RAILWAY_SANDBOX_ID
    && Object.keys(env).filter(name => name.startsWith('ARCANOS_')).every(name => name === CONTROLLER_SESSION), INVALID);
  assertHostedSandboxTarget(target, workspaceId, serviceId);
  return { ...input, profile, controller: { serviceId, deploymentId: env.RAILWAY_DEPLOYMENT_ID, controllerSha } };
}

/** Only the user-facing verification URL printed by the pinned CLI is displayable. Never print CLI output. */
export function activationUrl(output) {
  const clean = output.replace(/\x1b\[[0-9;]*m/gu, '');
  const code = clean.split(/\r?\n/u).map(line => line.trim()).find(line => /^[A-Z0-9]{4}-?[A-Z0-9]{4}$/u.test(line));
  if (!code) return;
  for (const line of clean.split(/\r?\n/u)) {
    const link = line.trim();
    if (!/^https:\/\/railway\.(?:com|app)\/[a-zA-Z0-9/_-]+\?(?:user_code|userCode|code)=[A-Z0-9-]+$/u.test(link)) continue;
    if (link.endsWith('=' + code)) return link;
  }
}

async function login(signal) {
  const options = { env: { PATH: process.env.PATH, HOME: process.env.HOME, NO_COLOR: '1' }, timeout: 600_000, maxBuffer: 65_536, signal };
  await new Promise((resolve, reject) => {
    const child = execFile('railway', ['login', '--browserless'], options, error => {
      if (error) reject(new Error(AUTH));
      else resolve();
    });
    let seen = false; let buffer = '';
    child.stdout.on('data', chunk => {
      if (seen) return;
      buffer += chunk;
      const url = activationUrl(buffer);
      if (url) { seen = true; buffer = ''; report({ step: 'APPROVE_ON_RAILWAY', url }); }
    });
    child.stdin.end();
  });
}

/** Reuse signed commands, claim files and the ownership allowlist without a message relay or workstation. */
export function openControllerSession({ target, workspaceId, controller, directory, request, plan, pr, profile, profileSha256, privateKey, checkActive }) {
  const { planSha256, rehearsal, attempt } = plan;
  const handle = createSandboxOperatorSession({ target, workspaceId, controller, directory, request, controllerSha: controller.controllerSha,
    planSha256, rehearsal, attempt, pr, profile, profileSha256 });
  return async (action, variables) => {
    if (['variables', 'deploy', 'restart'].includes(action)) checkActive();
    const signed = sealHostedCommand(privateKey, 'railway', { detail: { planSha256, action, variables } });
    const reply = await handle(signed);
    requireHosted(reply.nonce === signed.message.nonce && !reply.failed && reply.data, reply.code ?? INVALID);
    return reply.data;
  };
}

// The public source pins and this session's verification key are the only setup writes. The private
// database credential is generated anew by Railway at release, never read or transported here.
export function controllerPatch({ services, controllerPublicKey, repository }, controllerSha, phase) {
  requireHosted(['bind', 'release', 'renew'].includes(phase) && sha.test(controllerSha), BINDING);
  if (phase === 'renew') return {
    [services.postgres]: { variables: { POSTGRES_PASSWORD: { generator: '${{secret(48, "abcdef0123456789")}}' } } },
    [services.candidate]: { variables: { ARCANOS_VALIDATION_DATABASE_URL: { value:
      'postgresql://candidate:${{candidate-postgres.POSTGRES_PASSWORD}}@candidate-postgres.railway.internal:5432/candidate?sslmode=disable' } } }
  };
  const bind = phase === 'bind';
  const patch = {};
  for (const role of ['guard', 'ingress', 'candidate']) patch[services[role]] = {
    ...(bind ? { source: { repo: repository, branch: null, commitSha: controllerSha } } : {}),
    variables: { ARCANOS_VALIDATION_CONTROLLER_PUBLIC_KEY: bind ? { value: controllerPublicKey } : null }
  };
  if (!bind) {
    Object.assign(patch[services.candidate].variables, { ARCANOS_VALIDATION_CANDIDATE_SHA: null, ARCANOS_VALIDATION_PROFILE: null, ARCANOS_VALIDATION_DATABASE_URL: null });
    patch[services.postgres] = { variables: { POSTGRES_PASSWORD: null } };
  }
  return patch;
}

/** Recheck the complete idle inventory before every patch. Never replay an ambiguous mutation. */
export function controllerBindings({ target, controller, workspaceId, profile, directory, checkActive, request = requestRailway, sleep = wait }) {
  const { projectId, environmentId } = target;
  const marker = controllerMarker(controller, target);
  const owns = names => names.includes(controller.serviceId + '/' + marker);
  let latest; let attempted = false;
  const inspection = createHostedServiceOperator({ target, controller, workspaceId, controllerSha: controller.controllerSha, profile,
    credential: 'absent', directory, request: async (name, variables) => {
      const query = HOSTED_RAILWAY_DOCUMENTS[name];
      requireHosted(query.startsWith('query '), INVALID);
      const data = await request(query, variables);
      if (name === 'controllerInventory') latest = data.environment;
      return data;
    } });
  const inspect = async phase => {
    const inventory = await inspection.inspect({}, { releasing: phase === 'release' || phase === 'renew' });
    requireHosted(inventory.webhooks === 'NONE' && !inventory.sealedProviderKey && latest.id === environmentId && latest.projectId === projectId, INVALID);
    const deployments = latest.serviceInstances.edges.map(({ node }) => [node.serviceId, node.latestDeployment?.id ?? null]).sort();
    const names = latest.variables.edges.map(({ node }) => node.serviceId + '/' + node.name);
    return { signature: validationHash(deployments), names };
  };
  const patch = async phase => {
    const before = await inspect(phase);
    const services = controllerPatch(target, controller.controllerSha, phase);
    if (phase === 'bind') {
      checkActive();
      requireHosted(!attempted && !owns(before.names) && !before.names.some(name => /\/(?:ARCANOS_VALIDATION_CONTROLLER_PUBLIC_KEY|ARCANOS_VALIDATION_CANDIDATE_SHA|ARCANOS_VALIDATION_PROFILE)$/u.test(name))
        && before.names.includes(target.services.postgres + '/POSTGRES_PASSWORD')
        && before.names.includes(target.services.candidate + '/ARCANOS_VALIDATION_DATABASE_URL'), BINDING);
      services[controller.serviceId] = { variables: { [marker]: { value: '1' } } };
      attempted = true;
    } else {
      requireHosted(attempted && owns(before.names), BINDING);
      if (phase === 'renew') {
        requireHosted(!before.names.includes(target.services.postgres + '/POSTGRES_PASSWORD')
          && !before.names.includes(target.services.candidate + '/ARCANOS_VALIDATION_DATABASE_URL'), BINDING);
        services[controller.serviceId] = { variables: { [marker]: null } };
      }
    }
    const result = await request(HOSTED_RAILWAY_DOCUMENTS.connect, { environmentId, skipDeploys: true, patch: { services },
      commitMessage: 'Isolated validation ' + phase + ' at ' + controller.controllerSha });
    requireHosted(result.environmentPatchCommit, BINDING);
    for (let round = 0, seen = 0; round < 15; round++) {
      await sleep(2000);
      const after = await inspect(phase);
      requireHosted(after.signature === before.signature, 'LIVE_VALIDATION_HOSTED_DEPLOYMENT_UNEXPECTED');
      const applied = Object.entries(services).every(([id, change]) => Object.entries(change.variables)
        .every(([key, setting]) => after.names.includes(id + '/' + key) === (setting !== null)));
      seen = applied ? seen + 1 : 0;
      if (seen === 2) return;
    }
    requireHosted(false, BINDING);
  };
  return { bind: () => patch('bind'), async release() {
    if (!attempted) return false;
    // A lost acknowledgement may hide a completed bind. Never resend the mutation or adopt a foreign key.
    for (let i = 0; i < 10; i++) {
      const state = await inspect('release').catch(() => null);
      if (state && owns(state.names)) {
        await patch('release');
        await patch('renew');
        return true;
      }
      await sleep(2000);
    }
    requireHosted(false, BINDING);
  } };
}

/** Only signed, sanitized receipt bytes and their deployment journal leave the ephemeral filesystem. */
export function exportControllerReceipt(directory, target, emit = report) {
  const bytes = readFileSync(path.join(directory, 'hosted-run.json'), 'utf8');
  const seal = JSON.parse(readFileSync(path.join(directory, 'hosted-run.seal.json'), 'utf8'));
  const signed = openHostedMessage(readHostedPublicKey(target.controllerPublicKey), seal, 'arcanos-hosted-receipt/v1');
  const file = path.join(directory, HOSTED_JOURNAL);
  const journal = existsSync(file) ? readHostedJournal(directory, target) : null;
  const receipt = JSON.parse(bytes);
  requireHosted(signed.sha256 === sha256(bytes) && receipt.scope === 'RAILWAY_PROVIDER_FREE_PYTHON_TRANSPORT'
    && receipt.paidProviderRequests === 0 && !credentials(bytes) && !credentials(JSON.stringify(journal)), 'LIVE_VALIDATION_EVIDENCE_SECRET_REJECTED');
  const encoded = gzipSync(JSON.stringify({ bytes, seal, journal, controllerPublicKey: target.controllerPublicKey })).toString('base64');
  const chunks = encoded.match(/.{1,1800}/gu);
  for (const [index, chunk] of chunks.entries()) emit({ step: 'RECEIPT', sha256: signed.sha256, index, total: chunks.length, chunk });
  return { status: receipt.status, code: receipt.code, cleanup: receipt.cleanup.status, sha256: signed.sha256 };
}

/** Check the pinned controller source and candidate afresh before privilege and each one-shot plan. */
async function assertHeads(session, github) {
  const pulls = [[session.pr.prNumber, session.pr.commitSha]];
  if (session.controllerRef === MAIN_REF) {
    // Never follow a moving branch or switch sources if checking a draft fails.
    const branch = await github.get('/repos/pbjustin/Arcanos/branches/main');
    requireHosted(branch?.name === 'main' && branch.protected === true && branch.commit?.sha === session.controllerSha
      && session.controllerSha === session.pr.baseSha, 'LIVE_VALIDATION_PR_HEAD_GATE_FAILED');
  } else pulls.unshift([session.controllerPr, session.controllerSha]);
  for (const [number, head] of pulls) {
    const item = await github.get('/repos/pbjustin/Arcanos/pulls/' + number);
    requireHosted(item.state === 'open' && item.head?.sha === head && item.head.repo?.full_name === session.target.repository
      && item.base?.ref === 'main' && item.base.sha === session.pr.baseSha && item.base.repo?.full_name === session.target.repository
      && (number !== session.controllerPr || item.draft === true && !item.labels.some(label => label.name === 'railway-preview')),
    'LIVE_VALIDATION_PR_HEAD_GATE_FAILED');
  }
}

export async function runControllerSet({ session, operatorDirectory, target, passphrase, signal, github = publicGitHub(),
  run = runUniversalLiveValidation, authenticate = login, bindings = controllerBindings, request = requestRailway, emit = report }) {
  const { controller, controllerSha, workspaceId, profile, pr, profileSha256 } = session;
  const args = ['--target', 'railway', '--remote-python', '--pr', String(pr.prNumber), '--commit-sha', pr.commitSha, '--profile', profile.id,
    '--operator-dir', operatorDirectory];
  const checkActive = () => requireHosted(!signal.aborted && Date.now() < session.expiresAtMs, 'LIVE_VALIDATION_CONTROLLER_EXPIRED');
  const connection = { controller, workspaceId, directory: operatorDirectory, target, request, checkActive };
  const dependencies = { signal, github, claimDirectory: path.join(operatorDirectory, 'claims'), notify: () => {},
    askOperator: async questions => { requireHosted(questions.length === 1, INVALID); return [passphrase]; },
    railwayController: { controller, workspaceId, open: options => openControllerSession({ ...connection, ...options }) } };
  await assertHeads(session, github);
  const { report: planned } = await run([...args, '--plan-only', '--evidence-dir', path.join(operatorDirectory, 'plan')], dependencies);
  requireHosted(planned.code === 'LIVE_VALIDATION_PLAN_READY' && !planned.executions.length && !planned.missing.length
    && planned.controllerRevision === controllerSha && planned.commitSha === pr.commitSha && planned.treeSha === pr.treeSha
    && planned.baseSha === pr.baseSha && planned.profile.sha256 === profileSha256 && planned.plans.length === HOSTED_REHEARSALS.length
    && new Set(planned.plans.map(plan => plan.planSha256)).size === HOSTED_REHEARSALS.length
    && planned.plans.every((plan, i) => plan.mode === 'rehearsal' && plan.maxSpendMicroUsd === 0 && plan.attempt === 1
      && plan.rehearsal === HOSTED_REHEARSALS[i] && /^[a-f0-9]{64}$/u.test(plan.planSha256)
      && plan.controller.deploymentId === controller.deploymentId && plan.controller.serviceId === controller.serviceId), INVALID);
  emit({ step: 'PREFLIGHT', mode: session.mode, deploymentId: controller.deploymentId, controllerSha, candidateSha: pr.commitSha,
    profileSha256, treeSha: pr.treeSha, plans: planned.plans.map(plan => plan.planSha256) });
  if (session.mode === 'preflight') return;
  requireHosted(session.mode === 'run' && !signal.aborted && Date.now() < session.expiresAtMs, INVALID);
  await authenticate(signal);
  await assertHeads(session, github);
  requireHosted(!signal.aborted && Date.now() < session.expiresAtMs, INVALID);
  const binding = bindings({ ...connection, profile });
  try {
    await binding.bind();
    for (const plan of planned.plans) {
      checkActive();
      await assertHeads(session, github);
      checkActive();
      const directory = path.join(operatorDirectory, plan.rehearsal);
      emit({ step: 'RUN', rehearsal: plan.rehearsal, plan: plan.planSha256 });
      const { report: outcome } = await run([...args, '--authorize-plan', plan.planSha256, '--evidence-dir', directory], dependencies);
      const job = outcome.executions[0];
      if (job) {
        const summary = exportControllerReceipt(path.join(directory, 'railway-' + plan.rehearsal + '-1'), target, emit);
        emit({ step: 'RESULT', rehearsal: plan.rehearsal, ...summary });
      }
      requireHosted(job?.status === 'PASS' && job.receipt?.headAfterRun === 'CURRENT' && job.receipt.cleanup.status === 'PASS'
        && job.receipt.planSha256 === plan.planSha256 && job.receipt.environment.controller.deploymentId === controller.deploymentId,
      job?.code ?? outcome.code);
    }
    await assertHeads(session, github);
  } finally {
    if (await binding.release()) emit({ step: 'RELEASED', activeValidationRoles: 0, sessionBindings: 0, databaseRotated: true });
  }
}

export function clearControllerHome(home, signedIn, logout, remove) {
  let failed = false;
  try { if (signedIn) logout(); } catch { failed = true; }
  finally { remove(home); }
  requireHosted(!failed, 'LIVE_VALIDATION_CONTROLLER_LOGOUT_UNVERIFIED');
}

async function main() {
  process.umask(0o077);
  requireHosted(process.platform === 'linux' && process.getuid() !== 0 && process.version === 'v24.18.1', INVALID);
  const session = readControllerSession(process.env, readTrustedRunnerGitState(ROOT).head);
  const home = mkdtempSync('/dev/shm/validation-');
  process.env.HOME = home;
  const signal = AbortSignal.any([AbortSignal.timeout(Math.max(0, session.expiresAtMs - Date.now())), shutdown.signal]);
  try {
    const operatorDirectory = path.join(home, 'session');
    const passphrase = randomBytes(32).toString('hex');
    const { controllerPublicKey } = initializeHostedOperatorDirectory(operatorDirectory, passphrase);
    const target = validateHostedTarget({ ...session.target, controllerPublicKey });
    writeFileSync(path.join(operatorDirectory, 'target.json'), JSON.stringify(target), { mode: 0o600 });
    // Fetch only the reviewed objects. Never check out candidate files in this process.
    const git = args => execFileSync('git', args, { cwd: ROOT, env: { PATH: process.env.PATH, HOME: home },
      stdio: ['ignore', 'pipe', 'ignore'], encoding: 'utf8', timeout: 90_000 }).trim();
    git(['fetch', '--quiet', '--depth=1', '--no-tags', 'origin', session.pr.commitSha]);
    requireHosted(git(['rev-parse', 'FETCH_HEAD^{tree}']) === session.pr.treeSha, 'LIVE_VALIDATION_CANDIDATE_SHA_MISMATCH');
    await runControllerSet({ session, operatorDirectory, target, passphrase, signal });
  } finally {
    clearControllerHome(home, session.mode === 'run',
      () => execFileSync('railway', ['logout'], { env: { HOME: home, PATH: process.env.PATH }, timeout: 10_000, stdio: 'ignore' }),
      dir => rmSync(dir, { recursive: true, force: true }));
  }
  report({ step: 'DONE', mode: session.mode, removedPrivateHome: true });
}

const shutdown = new AbortController();
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.once('SIGTERM', () => shutdown.abort());
  process.once('SIGINT', () => shutdown.abort());
  try { await main(); }
  catch (error) {
    report({ step: 'STOPPED', code: error.message === AUTH ? AUTH : hostedCode(error, INVALID) });
    process.exitCode = 1;
  }
}
