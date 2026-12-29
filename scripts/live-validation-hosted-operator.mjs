/**
 * A single private Railway deployment owns one session. It runs the trusted checkout only.
 * No server, incoming commands, stored management token or third-party project dependency.
 *
 * `preflight` only plans. `run` executes the provider-free rehearsals of one profile, and leaves one signed statement
 * that they have passed. `paid` executes exactly one plan whose digest a person approved before this deployment existed.
 * No step needs the operator's computer, and none ever sees the provider key.
 *
 *   node scripts/live-validation-hosted-operator.mjs session <absolute JSON file> [minutes]
 *
 * builds the one non-secret variable of such a session from a reviewed file, with the checks of the controller itself.
 */
import { execFile, execFileSync } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { gzipSync } from 'node:zlib';
import { validationHash } from './live-validation-bootstrap.mjs';
import { readTrustedRunnerGitState } from './live-validation-controller.mjs';
import { initializeHostedOperatorDirectory, openHostedRehearsals, sealHostedRehearsals, unlockControllerKey } from './live-validation-hosted-cli.mjs';
import { HOSTED_EXPLANATIONS } from './live-validation-hosted-acceptance.mjs';
import { allowsRemoteClient, assertRemoteRehearsalEnvironment, HostedContractError, hostedPlanDigest, hostedRehearsalsOf, isHostedSubject, requireHosted } from './live-validation-hosted-contract.mjs';
import { HOSTED_PROFILES } from './live-validation-hosted-profiles.mjs';
import { ALLOWANCE, assertHostedSandboxTarget, CONTROLLER_NAME, CONTROLLER_SESSION, controllerMarker, createHostedServiceOperator, HOSTED_JOURNAL, PROVIDER_KEY,
  readHostedJournal, HOSTED_RAILWAY_DOCUMENTS } from './live-validation-hosted-railway.mjs';
import { hostedRehearsalScope, isHostedHeadSettled } from './live-validation-hosted-run.mjs';
import { createSandboxOperatorSession, hostedOperatorScope, requestRailway } from './live-validation-hosted-sandbox.mjs';
import { HOSTED_SERVICE_NAMES, validateHostedTarget } from './live-validation-hosted-target.mjs';
import { hostedCode, openHostedMessage, readHostedPublicKey, sealHostedCommand, sha256 } from './live-validation-hosted-wire.mjs';
import { explainValidationCode } from './live-validation-messages.mjs';
import { assertRepositoryCommit } from './live-validation-source.mjs';
import { publicGitHub, runUniversalLiveValidation } from './validate-live.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const INVALID = 'LIVE_VALIDATION_CONTROLLER_IDENTITY_INVALID';
const AUTH = 'LIVE_VALIDATION_CONTROLLER_LOGIN_REQUIRED';
const BINDING = 'LIVE_VALIDATION_CONTROLLER_BINDING_FAILED';
const MAIN_REF = 'refs/heads/main';
const sha = /^[a-f0-9]{40}$/u;
const hash = /^[a-f0-9]{64}$/u;
const HEADS = 'LIVE_VALIDATION_PR_HEAD_GATE_FAILED';
const PLAN = 'LIVE_VALIDATION_CONTROLLER_PLAN_MISMATCH';
const report = value => console.log('ARCANOS_VALIDATION_EVENT ' + JSON.stringify(value));
const credentials = name => /(?:PRIVATE KEY|Bearer [A-Za-z0-9_-]{8}|sk-[a-zA-Z0-9_-]{16}|postgres(?:ql)?:\/\/|"(?:token|password|sessionId|prompt|apiKey|privateKey|accessToken|refreshToken)"\s*:)/iu.test(name);

/** The one paid plan of a session. It names no deployment and no session key, so everybody can compute it in advance. */
function paidPlanOf({ target, workspaceId, controllerSha, pr, profile, profileSha256 }, attempt = 1) {
  return { planSha256: hostedPlanDigest({ pr, controllerSha, profile, profileSha256, attempt, stage: { mode: 'paid', rehearsal: null },
    ...hostedOperatorScope({ target, profile, mode: 'paid', workspaceId, controller: true }) }), attempt,
  maxSpendMicroUsd: profile.limits.maxSpendMicroUsd, maxRequests: profile.limits.maxRequests };
}
/** What a person approved: one digest, its exact limits, and the signed statement about the rehearsals that came before. */
function assertApproval(session) {
  const { approval, profile } = session;
  requireHosted(approval !== null && typeof approval === 'object'
    && Object.keys(approval).sort().join() === 'attempt,maxRequests,maxSpendMicroUsd,planSha256,rehearsals,rehearsalsPublicKey'
    && hash.test(approval.planSha256) && Number.isSafeInteger(approval.attempt) && approval.attempt >= 1
    // The command accepts only one corrective attempt for a pull request with its remote client.
    && approval.attempt <= (session.pr.prNumber === null ? 100 : 2), INVALID);
  requireHosted(approval.maxSpendMicroUsd === profile.limits.maxSpendMicroUsd && approval.maxRequests === profile.limits.maxRequests, 'LIVE_VALIDATION_CONTROLLER_LIMITS_MISMATCH');
  const plan = paidPlanOf(session, approval.attempt);
  // The computed plan goes along for the command below, for example for a second attempt. The controller itself only refuses.
  if (approval.planSha256 !== plan.planSha256) throw Object.assign(new HostedContractError(PLAN), { paidPlan: plan });
  openHostedRehearsals({ attestation: approval.rehearsals, publicKey: approval.rehearsalsPublicKey }, session);
}

/** All public input is checked before a browserless sign-in can even be requested. */
export function readControllerSession(env, head, now = Date.now()) {
  assertRemoteRehearsalEnvironment(env);
  const input = JSON.parse(Buffer.from(env[CONTROLLER_SESSION], 'base64url').toString('utf8'));
  const { target, workspaceId, serviceId, controllerPr, controllerSha, pr, profileId, profileSha256, mode, expiresAtMs, approval } = input;
  const profile = HOSTED_PROFILES.get(profileId);
  const fromMain = input.controllerRef === MAIN_REF; const paid = mode === 'paid';
  const source = fromMain ? 'controllerRef' : 'controllerPr';
  // Random letters of a signature can look like anything, and a signature is public.
  const text = JSON.stringify(paid ? { ...input, approval: { ...approval, rehearsals: approval?.rehearsals?.message } } : input);
  requireHosted(Object.keys(input).sort().join() === (paid ? 'approval,' : '') + source + ',controllerSha,expiresAtMs,mode,pr,profileId,profileSha256,serviceId,target,workspaceId'
    && Object.keys(pr).sort().join() === 'baseSha,commitSha,prNumber,treeSha' && ['preflight', 'run', 'paid'].includes(mode)
    && Number.isSafeInteger(expiresAtMs) && now < expiresAtMs && expiresAtMs <= now + 1_800_000
    && isHostedSubject(pr) && [controllerSha, pr.commitSha, pr.treeSha].every(id => sha.test(id)) && controllerSha === head
    // Merged main may be both. The candidate is then built from the same commit, but it runs in its own service as its
    // own user, and gets no key, no token and no other right of this controller. A pull request is never both.
    && (pr.prNumber === null ? fromMain || pr.commitSha !== head : pr.commitSha !== head && (!fromMain || controllerSha === pr.baseSha))
    && (fromMain || Number.isSafeInteger(controllerPr) && controllerPr > 0 && controllerPr !== pr.prNumber)
    // The code that will hold the provider key has to be merged. A controller under review can only rehearse.
    && (!paid || fromMain) && allowsRemoteClient(profile, paid ? 'paid' : 'rehearsal') && profileSha256 === HOSTED_PROFILES.digest(profileId)
    && target.controllerPublicKey === null && target.reviewedNotificationRuleIds?.length === 0 && !credentials(text)
    && env.RAILWAY_PROJECT_ID === target.projectId && env.RAILWAY_ENVIRONMENT_ID === target.environmentId
    && env.RAILWAY_SERVICE_ID === serviceId && !Object.values(target.services).includes(serviceId)
    && env.RAILWAY_SERVICE_NAME === CONTROLLER_NAME && env.RAILWAY_GIT_COMMIT_SHA === controllerSha
    && /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/u.test(env.RAILWAY_DEPLOYMENT_ID ?? '')
    && !env.RAILWAY_PUBLIC_DOMAIN && !env.RAILWAY_VOLUME_ID && !env.RAILWAY_SANDBOX_ID
    && Object.keys(env).filter(name => name.startsWith('ARCANOS_')).every(name => name === CONTROLLER_SESSION), INVALID);
  assertHostedSandboxTarget(target, workspaceId, serviceId);
  const session = { ...input, profile, controller: { serviceId, deploymentId: env.RAILWAY_DEPLOYMENT_ID, controllerSha } };
  if (paid) assertApproval(session);
  return session;
}

/**
 * Build the session value from a reviewed JSON file. It is checked exactly like the controller will check it, so a
 * mistake shows here and not after a deployment. The file holds no secret. It may leave out `expiresAtMs`.
 */
export function encodeControllerSession(text, { minutes = 30, now = Date.now() } = {}) {
  let input; try { input = JSON.parse(text); } catch { requireHosted(false, INVALID); }
  requireHosted(Number.isSafeInteger(minutes) && minutes >= 5 && minutes <= 30 && input?.target && input.pr, INVALID);
  const value = Buffer.from(JSON.stringify({ expiresAtMs: now + minutes * 60_000, ...input })).toString('base64url');
  // What Railway will tell the running service about itself. Its deployment does not exist yet, so any identifier stands for it.
  const session = readControllerSession({ [CONTROLLER_SESSION]: value, RAILWAY_PROJECT_ID: input.target.projectId, RAILWAY_ENVIRONMENT_ID: input.target.environmentId, RAILWAY_SERVICE_ID: input.serviceId,
    RAILWAY_SERVICE_NAME: CONTROLLER_NAME, RAILWAY_GIT_COMMIT_SHA: input.controllerSha, RAILWAY_DEPLOYMENT_ID: randomUUID() }, input.controllerSha, now);
  return { mode: session.mode, candidate: { prNumber: session.pr.prNumber, commitSha: session.pr.commitSha }, controllerSha: session.controllerSha, profileId: session.profileId,
    expiresAt: new Date(session.expiresAtMs).toISOString(), rehearsals: session.mode === 'paid' ? [] : hostedRehearsalsOf(session.profile),
    // For comparison with the digest that a person approves. This computation needs no deployment and no sign-in.
    ...(allowsRemoteClient(session.profile, 'paid') ? { paidPlan: paidPlanOf(session, session.approval?.attempt) } : {}), variable: CONTROLLER_SESSION, value };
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
  const { planSha256, mode, rehearsal, attempt } = plan;
  const handle = createSandboxOperatorSession({ target, workspaceId, controller, directory, request, controllerSha: controller.controllerSha,
    planSha256, mode, rehearsal, attempt, pr, profile, profileSha256 });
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
  const generated = { generator: '${{secret(48, "abcdef0123456789")}}' };
  if (phase === 'renew') return {
    [services.postgres]: { variables: { POSTGRES_PASSWORD: generated } },
    ...(services.redis ? { [services.redis]: { variables: { REDIS_PASSWORD: generated } } } : {}),
    [services.candidate]: { variables: { ARCANOS_VALIDATION_DATABASE_URL: { value:
      'postgresql://candidate:${{candidate-postgres.POSTGRES_PASSWORD}}@candidate-postgres.railway.internal:5432/candidate?sslmode=disable' },
    ...(services.redis ? { ARCANOS_VALIDATION_REDIS_URL: { value: 'redis://default:${{candidate-redis.REDIS_PASSWORD}}@candidate-redis.railway.internal:6379' } } : {}) } }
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
    if (services.redis) {
      patch[services.candidate].variables.ARCANOS_VALIDATION_REDIS_URL = null;
      patch[services.redis] = { variables: { REDIS_PASSWORD: null } };
    }
  }
  return patch;
}
/** The private credentials of the disposable services. A session finds them, removes them at the end and lets Railway make new ones. */
const rotated = ({ services }) => [services.postgres + '/POSTGRES_PASSWORD', services.candidate + '/ARCANOS_VALIDATION_DATABASE_URL',
  ...(services.redis ? [services.redis + '/REDIS_PASSWORD', services.candidate + '/ARCANOS_VALIDATION_REDIS_URL'] : [])];

/** Recheck the complete idle inventory before every patch. Never replay an ambiguous mutation. */
export function controllerBindings({ target, controller, workspaceId, profile, directory, checkActive, credential = 'absent', request = requestRailway, sleep = wait }) {
  const { projectId, environmentId } = target;
  const marker = controllerMarker(controller, target);
  const owns = names => names.includes(controller.serviceId + '/' + marker);
  let latest; let attempted = false;
  const inspection = createHostedServiceOperator({ target, controller, workspaceId, controllerSha: controller.controllerSha, profile,
    credential, directory, request: async (name, variables) => {
      const query = HOSTED_RAILWAY_DOCUMENTS[name];
      requireHosted(query.startsWith('query '), INVALID);
      const data = await request(query, variables);
      if (name === 'controllerInventory') latest = data.environment;
      return data;
    } });
  const inspect = async phase => {
    const releasing = phase === 'release' || phase === 'renew';
    const inventory = await inspection.inspect({}, { releasing });
    // A paid session may find its sealed key already removed when it gives the bindings back. Nothing else may differ.
    requireHosted(inventory.webhooks === 'NONE' && (credential === 'sealed' ? releasing || inventory.sealedProviderKey : !inventory.sealedProviderKey)
      && latest.id === environmentId && latest.projectId === projectId, INVALID);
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
        && rotated(target).every(name => before.names.includes(name)), BINDING);
      services[controller.serviceId] = { variables: { [marker]: { value: '1' } } };
      attempted = true;
    } else {
      requireHosted(attempted && owns(before.names), BINDING);
      if (phase === 'renew') {
        requireHosted(rotated(target).every(name => !before.names.includes(name)), BINDING);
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
export function exportControllerReceipt(directory, target, emit = report, { profile, paid = false } = {}) {
  const bytes = readFileSync(path.join(directory, 'hosted-run.json'), 'utf8');
  const seal = JSON.parse(readFileSync(path.join(directory, 'hosted-run.seal.json'), 'utf8'));
  const signed = openHostedMessage(readHostedPublicKey(target.controllerPublicKey), seal, 'arcanos-hosted-receipt/v1');
  const file = path.join(directory, HOSTED_JOURNAL);
  const journal = existsSync(file) ? readHostedJournal(directory, target) : null;
  const receipt = JSON.parse(bytes);
  // The number of paid requests can be unknown, and then the receipt says so. It is never more than the approved limit.
  const spent = paid ? receipt.scope === 'RAILWAY_LIVE_OPENAI' && (receipt.paidProviderRequests === null || receipt.paidProviderRequests <= profile.limits.maxRequests)
    : receipt.scope === hostedRehearsalScope(profile, true) && receipt.paidProviderRequests === 0;
  requireHosted(signed.sha256 === sha256(bytes) && spent && !credentials(bytes) && !credentials(JSON.stringify({ ...journal, signature: undefined })), 'LIVE_VALIDATION_EVIDENCE_SECRET_REJECTED');
  const encoded = gzipSync(JSON.stringify({ bytes, seal, journal, controllerPublicKey: target.controllerPublicKey })).toString('base64');
  const chunks = encoded.match(/.{1,1800}/gu);
  for (const [index, chunk] of chunks.entries()) emit({ step: 'RECEIPT', sha256: signed.sha256, index, total: chunks.length, chunk });
  return { status: receipt.status, code: receipt.code, cleanup: receipt.cleanup.status, sha256: signed.sha256 };
}

/**
 * Check the pinned controller source and candidate afresh before privilege and each one-shot plan. A pull request has
 * to be exactly where it was. A pinned commit cannot change, so main may move on as long as it still contains it.
 */
async function assertHeads(session, github) {
  const { pr, controllerSha } = session; const pinned = pr.prNumber === null;
  const pulls = pinned ? [] : [[pr.prNumber, pr.commitSha]];
  if (session.controllerRef === MAIN_REF) {
    // Never follow a moving branch or switch sources if checking a draft fails.
    const branch = await github.get('/repos/pbjustin/Arcanos/branches/main');
    requireHosted(branch?.name === 'main' && branch.protected === true && sha.test(branch.commit?.sha ?? ''), HEADS);
    requireHosted(pinned ? branch.commit.sha === controllerSha || (await assertRepositoryCommit(github, controllerSha)).containedIn === 'main'
      : branch.commit.sha === controllerSha && controllerSha === pr.baseSha, HEADS);
  } else pulls.unshift([session.controllerPr, controllerSha]);
  if (pinned && pr.commitSha !== controllerSha) requireHosted((await assertRepositoryCommit(github, pr.commitSha)).treeSha === pr.treeSha, 'LIVE_VALIDATION_CANDIDATE_SHA_MISMATCH');
  for (const [number, head] of pulls) {
    const item = await github.get('/repos/pbjustin/Arcanos/pulls/' + number);
    requireHosted(item.state === 'open' && item.head?.sha === head && item.head.repo?.full_name === session.target.repository
      && item.base?.ref === 'main' && (pinned || item.base.sha === pr.baseSha) && item.base.repo?.full_name === session.target.repository
      && (number !== session.controllerPr || item.draft === true && !item.labels.some(label => label.name === 'railway-preview')), HEADS);
  }
}

/** One session from its plan to its cleanup. However a paid one ends, the operator learns what is still left to remove. */
export async function runControllerSet(options) {
  const { session, emit = report } = options;
  try { await runSession({ ...options, emit }); }
  finally {
    // This process can neither read nor remove the key, so it can only say so.
    if (session.mode === 'paid') emit({ step: 'REMOVE_PROVIDER_KEY', service: HOSTED_SERVICE_NAMES.guard, variables: [PROVIDER_KEY, ALLOWANCE],
      note: 'The sealed provider key is still on Railway. Remove both variables there now, without a deployment, and revoke the key at the provider if it is not needed again.' });
  }
}
async function runSession({ session, operatorDirectory, target, passphrase, signal, emit, github = publicGitHub(),
  run = runUniversalLiveValidation, authenticate = login, bindings = controllerBindings, request = requestRailway }) {
  const { controller, controllerSha, workspaceId, profile, pr, profileSha256, approval } = session;
  const paid = session.mode === 'paid'; const attempt = paid ? approval.attempt : 1; const kinds = hostedRehearsalsOf(profile);
  const args = ['--target', 'railway', ...(pr.prNumber === null ? ['--source', pr.commitSha]
    : [...(profile.suite ? [] : ['--remote-python']), '--pr', String(pr.prNumber), '--commit-sha', pr.commitSha]), '--profile', profile.id,
  '--operator-dir', operatorDirectory, ...(paid ? ['--attempt', String(attempt)] : [])];
  const checkActive = () => requireHosted(!signal.aborted && Date.now() < session.expiresAtMs, 'LIVE_VALIDATION_CONTROLLER_EXPIRED');
  /** The end of the session would also cut a paid conversation, so it begins only with enough time for all of it. */
  const checkTimeToPay = () => requireHosted(!paid || session.expiresAtMs - Date.now() >= profile.limits.durationMs, 'LIVE_VALIDATION_CONTROLLER_EXPIRED');
  const connection = { controller, workspaceId, directory: operatorDirectory, target, request, checkActive };
  const dependencies = { signal, github, claimDirectory: path.join(operatorDirectory, 'claims'), notify: () => {},
    askOperator: async questions => { requireHosted(questions.length === 1, INVALID); return [passphrase]; },
    railwayController: { controller, workspaceId, expiresAtMs: session.expiresAtMs, open: options => openControllerSession({ ...connection, ...options }),
      ...(paid ? { rehearsals: { attestation: approval.rehearsals, publicKey: approval.rehearsalsPublicKey } } : {}) } };
  await assertHeads(session, github);
  const { report: planned } = await run([...args, '--plan-only', '--evidence-dir', path.join(operatorDirectory, 'plan')], dependencies);
  const rehearsals = planned.plans.filter(plan => plan.mode === 'rehearsal'); const paidPlan = planned.plans.find(plan => plan.mode === 'paid');
  requireHosted(planned.code === 'LIVE_VALIDATION_PLAN_READY' && !planned.executions.length && !planned.missing.length
    && planned.controllerRevision === controllerSha && planned.commitSha === pr.commitSha && planned.treeSha === pr.treeSha
    && planned.baseSha === pr.baseSha && planned.profile.sha256 === profileSha256 && rehearsals.length === kinds.length
    && new Set(planned.plans.map(plan => plan.planSha256)).size === planned.plans.length
    && planned.plans.every(plan => plan.attempt === attempt && hash.test(plan.planSha256))
    && rehearsals.every((plan, i) => plan.maxSpendMicroUsd === 0 && plan.rehearsal === kinds[i]
      && plan.controller.deploymentId === controller.deploymentId && plan.controller.serviceId === controller.serviceId), INVALID);
  // The command computes its digests itself. In a paid session one of them has to be the one that a person approved.
  const later = allowsRemoteClient(profile, 'paid') ? paidPlanOf(session, attempt) : null;
  requireHosted((paidPlan?.planSha256 ?? null) === (later?.planSha256 ?? null) && (!paid || paidPlan.planSha256 === approval.planSha256), PLAN);
  emit({ step: 'PREFLIGHT', mode: session.mode, deploymentId: controller.deploymentId, controllerSha, candidateSha: pr.commitSha, prNumber: pr.prNumber,
    profileSha256, treeSha: pr.treeSha, plans: rehearsals.map(plan => plan.planSha256), authorizedMicroUsd: paid ? approval.maxSpendMicroUsd : 0, ...(later ? { paidPlan: later } : {}) });
  if (session.mode === 'preflight') return;
  requireHosted(['run', 'paid'].includes(session.mode) && !signal.aborted && Date.now() < session.expiresAtMs, INVALID);
  checkTimeToPay();
  await authenticate(signal);
  await assertHeads(session, github);
  checkTimeToPay();
  requireHosted(!signal.aborted && Date.now() < session.expiresAtMs, INVALID);
  const binding = bindings({ ...connection, profile, credential: paid ? 'sealed' : 'absent' }); const receipts = [];
  try {
    await binding.bind();
    // A paid session has one entry. Nothing here repeats a plan, and the ledger would refuse the same digest for good.
    for (const plan of paid ? [paidPlan] : rehearsals) {
      checkActive();
      await assertHeads(session, github);
      checkActive();
      const name = plan.rehearsal ?? plan.mode; const label = paid ? { mode: 'paid' } : { rehearsal: name };
      const directory = path.join(operatorDirectory, name);
      const limits = paid ? ['--max-spend-micro-usd', String(approval.maxSpendMicroUsd), '--max-provider-requests', String(approval.maxRequests)] : [];
      emit({ step: 'RUN', ...label, plan: plan.planSha256, ...(paid ? { maxSpendMicroUsd: approval.maxSpendMicroUsd, maxRequests: approval.maxRequests } : {}) });
      const { report: outcome } = await run([...args, '--authorize-plan', plan.planSha256, ...limits, '--evidence-dir', directory], dependencies);
      const job = outcome.executions[0];
      if (job) {
        const summary = exportControllerReceipt(path.join(directory, `railway-${name}-${attempt}`), target, emit, { profile, paid });
        emit({ step: 'RESULT', ...label, ...summary, ...(paid ? { paidProviderRequests: job.receipt.paidProviderRequests, committedMicroUsd: job.receipt.finalUsage?.committedMicroUsd ?? null } : {}) });
      }
      // A person still has to read real answers. A rehearsal has to pass by itself, because the next one follows.
      const passed = paid ? ['PASS', 'REVIEW_REQUIRED', 'PASS_WITH_REPORTED_INCOMPLETE'].includes(job?.status) : job?.status === 'PASS' && isHostedHeadSettled(job.receipt?.headAfterRun);
      requireHosted(passed && job.receipt.cleanup.status === 'PASS'
        && job.receipt.planSha256 === plan.planSha256 && job.receipt.environment.controller.deploymentId === controller.deploymentId,
      job?.code ?? outcome.code);
      receipts.push(job.receipt);
    }
    if (!paid) {
      await assertHeads(session, github);
      if (later) {
        // The files of this session end with it. This is all that a later paid session needs, and nothing in it is secret.
        const privateKey = unlockControllerKey(readFileSync(path.join(operatorDirectory, 'controller.key'), 'utf8'), passphrase);
        emit({ step: 'REHEARSED', note: 'A person can copy this approval into a later paid session. It authorizes nothing by itself.', approval: { ...later,
          rehearsals: sealHostedRehearsals(receipts, { privateKey, pr, controllerSha, profile, profileSha256, target }), rehearsalsPublicKey: target.controllerPublicKey } });
      }
    }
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
    clearControllerHome(home, session.mode !== 'preflight',
      () => execFileSync('railway', ['logout'], { env: { HOME: home, PATH: process.env.PATH }, timeout: 10_000, stdio: 'ignore' }),
      dir => rmSync(dir, { recursive: true, force: true }));
  }
  report({ step: 'DONE', mode: session.mode, removedPrivateHome: true });
}

const shutdown = new AbortController();
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href && process.argv.length > 2) {
  // Anywhere but on Railway: build and check the session value. It reads one file, and changes and contacts nothing.
  try {
    const [, , action, file, minutes, ...rest] = process.argv;
    requireHosted(action === 'session' && path.isAbsolute(file ?? '') && !rest.length, INVALID);
    console.log(JSON.stringify(encodeControllerSession(readFileSync(file, 'utf8'), minutes === undefined ? {} : { minutes: Number(minutes) }), null, 2));
  } catch (error) {
    const code = hostedCode(error, INVALID);
    console.error(JSON.stringify({ status: 'BLOCKED', code, message: explainValidationCode(code, undefined, HOSTED_EXPLANATIONS), paidPlan: error?.paidPlan }));
    process.exitCode = 1;
  }
} else if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.once('SIGTERM', () => shutdown.abort());
  process.once('SIGINT', () => shutdown.abort());
  try { await main(); }
  catch (error) {
    report({ step: 'STOPPED', code: error.message === AUTH ? AUTH : hostedCode(error, INVALID) });
    process.exitCode = 1;
  }
}
