/**
 * Credential-free controller in a private Railway VM. The operator uses the existing OAuth connection for
 * individual Railway operations. There is no listener or long-lived grant to the VM. Only the signed operations
 * of one approved rehearsal can cross the authenticated sandbox exec channel. No shell command travels in it.
 * The private controller service checks its own operations with the same rules, also those of one approved paid run.
 */
import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { validationHash } from './live-validation-bootstrap.mjs';
import { allowsRemoteClient, assertRemoteRehearsalEnvironment, hostedPlanDigest, hostedRehearsalsOf, isHostedSubject, requireHosted } from './live-validation-hosted-contract.mjs';
import { HOSTED_PROFILES } from './live-validation-hosted-profiles.mjs';
import { assertHostedSandboxTarget, CONTROLLER_NAME, createHostedSandboxOperator, HOSTED_RAILWAY_DOCUMENTS, isHostedRootIndex } from './live-validation-hosted-railway.mjs';
import { HOSTED_SERVICE_NAMES, hostedSessionTargetSha256, hostedTargetSha256, isHostedImage, validateHostedTarget } from './live-validation-hosted-target.mjs';
import { hostedCode, openHostedCommand, readHostedPublicKey, sealHostedCommand } from './live-validation-hosted-wire.mjs';

const INVALID = 'LIVE_VALIDATION_SANDBOX_OPERATION_FORBIDDEN';
const LOST = 'LIVE_VALIDATION_RAILWAY_METADATA_UNAVAILABLE';
const DENIED = 'LIVE_VALIDATION_RAILWAY_ACCESS_DENIED';
const ID = /^[A-Za-z0-9_-]{43}$/u;
const sha = /^[a-f0-9]{40}$/u;
const equal = (left, right) => validationHash(left) === validationHash(right);
const write = (file, data) => {
  writeFileSync(file + '.tmp', JSON.stringify(data), { mode: 0o600, flag: 'wx' });
  renameSync(file + '.tmp', file);
};

export function sandboxRequest({ directory, privateKey, planSha256, timeoutMs = 90_000 }) {
  const folder = path.join(directory, 'management');
  mkdirSync(folder, { mode: 0o700 });
  return async (action, variables) => {
    const signed = sealHostedCommand(privateKey, 'railway', { detail: { planSha256, action, variables } });
    const file = path.join(folder, signed.message.nonce);
    write(file + '.request', signed);
    for (const deadline = Date.now() + timeoutMs; !existsSync(file + '.reply'); await wait(100)) {
      requireHosted(Date.now() < deadline, LOST);
    }
    const reply = JSON.parse(readFileSync(file + '.reply', 'utf8'));
    requireHosted(reply.nonce === signed.message.nonce && reply.data && !reply.failed, reply.code === DENIED ? DENIED : LOST);
    return reply.data;
  };
}

/** Called inside the VM by sandbox exec. Taking a request consumes it before the operator can act on it. */
export async function exchangeSandboxBatch(directory, replies, timeoutMs = 12_000) {
  const folder = path.join(directory, 'management');
  for (const reply of replies) {
    requireHosted(ID.test(reply.nonce) && existsSync(path.join(folder, reply.nonce + '.sent'))
      && !existsSync(path.join(folder, reply.nonce + '.reply')), INVALID);
    write(path.join(folder, reply.nonce + '.reply'), reply);
  }
  for (const deadline = Date.now() + timeoutMs; Date.now() < deadline; await wait(100)) {
    if (existsSync(path.join(directory, 'hosted-live-validation.json')) && statSync(path.join(directory, 'hosted-live-validation.json')).size) return { done: true };
    const pending = existsSync(folder) ? readdirSync(folder).filter(name => name.endsWith('.request')) : [];
    if (pending.length) return { requests: pending.map(name => {
      const file = path.join(folder, name.slice(0, -8));
      renameSync(file + '.request', file + '.sent');
      return JSON.parse(readFileSync(file + '.sent', 'utf8'));
    }) };
  }
  return { requests: [] };
}

/**
 * What a digest binds besides its source, for a client that runs next to the candidate. A person approves the paid plan
 * of the private service before that service has even started. So this one plan names the reviewed resources and the
 * kind of controller, and neither the deployment nor the signing key that the service will get. The live inventory has
 * to prove those before anything is deployed. Every other plan names them.
 */
export function hostedOperatorScope({ target, profile, mode, workspaceId, controller, sandboxId }) {
  const clientScope = profile.rehearsalDriver;
  if (controller && mode === 'paid') return { targetSha256: hostedSessionTargetSha256(target), clientScope: { clientScope, controller: CONTROLLER_NAME, workspaceId } };
  return { targetSha256: hostedTargetSha256(target), clientScope: { clientScope, ...(controller ? { controller, workspaceId } : sandboxId ? { sandboxId, workspaceId } : {}) } };
}

/**
 * Operator side. No choice of query, source, variables, target, restart or stop can come from the candidate.
 * Deployment ownership comes solely from Railway's answers to our own one-shot deployment requests.
 */
export function createSandboxOperatorSession({ target: input, workspaceId, sandboxId, controller, controllerSha, pr, profile, profileSha256,
  mode = 'rehearsal', rehearsal, attempt, planSha256, directory, request }) {
  const target = validateHostedTarget(input);
  assertHostedSandboxTarget(target, workspaceId, controller?.serviceId ?? sandboxId);
  requireHosted(!controller || !sandboxId && controller.controllerSha === controllerSha && controller.deploymentId, INVALID);
  const paid = mode === 'paid';
  const { services, projectId, environmentId } = target;
  const key = readHostedPublicKey(target.controllerPublicKey);
  const scope = { projectId, environmentId };
  requireHosted([controllerSha, pr.commitSha, pr.treeSha].every(value => sha.test(value)) && isHostedSubject(pr) && allowsRemoteClient(profile, mode)
    && (paid ? controller && rehearsal === null && Number.isSafeInteger(attempt) && attempt >= 1 && attempt <= 100
      : hostedRehearsalsOf(profile).includes(rehearsal) && [1, 2].includes(attempt)) && target.reviewedNotificationRuleIds?.length === 0
    && planSha256 === hostedPlanDigest({ pr, controllerSha, profile, profileSha256, attempt, stage: { mode, rehearsal },
      ...hostedOperatorScope({ target, profile, mode, workspaceId, controller, sandboxId }) }), INVALID);
  const file = name => path.join(directory, planSha256 + '.' + name);
  const claim = name => writeFileSync(file(name), '', { flag: 'wx', mode: 0o600 });
  const owned = role => existsSync(file(role + '.id')) && readFileSync(file(role + '.id'), 'utf8');
  return async signed => {
    const { nonce, detail, issuedAtMs } = openHostedCommand(key, signed, 'railway', Date.now());
    const { action, variables } = detail;
    requireHosted(ID.test(nonce) && detail.planSha256 === planSha256 && Math.abs(Date.now() - issuedAtMs) < 30_000, INVALID);
    const role = Object.keys(services).find(item => services[item] === variables.serviceId);
    switch (action) {
      case 'sandboxInventory': requireHosted(sandboxId && equal(variables, { ...scope, sandboxId }), INVALID); break;
      case 'controllerInventory': requireHosted(controller && equal(variables, scope), INVALID); break;
      case 'servicePolicy': case 'tcpProxies':
        requireHosted((role || action === 'tcpProxies' && controller && variables.serviceId === controller.serviceId)
          && equal(variables, { serviceId: variables.serviceId, environmentId }), INVALID);
        break;
      case 'notificationRules': requireHosted(equal(variables, { workspaceId, projectId }), INVALID); break;
      case 'variables':
        requireHosted(equal(variables, { input: { ...scope, serviceId: services.candidate, skipDeploys: true, replace: false,
          variables: { ARCANOS_VALIDATION_CANDIDATE_SHA: pr.commitSha, ARCANOS_VALIDATION_PROFILE: profile.id } } }), INVALID);
        claim('variables');
        break;
      case 'deploy':
        requireHosted(role && equal(variables, { environmentId, serviceId: services[role], ...(isHostedImage(role) ? {} : { commitSha: controllerSha }) }), INVALID);
        claim('deploy-' + role);
        break;
      case 'stop': case 'cancel': case 'deployment': case 'restart': {
        const owner = Object.keys(services).find(item => owned(item) === variables.id);
        requireHosted(owner && typeof variables.id === 'string' && equal(variables, { id: variables.id }), INVALID);
        if (action === 'restart') { requireHosted(owner === 'guard' && rehearsal === 'interrupted', INVALID); claim('restart'); }
        break;
      }
      default: requireHosted(false, INVALID);
    }
    claim(nonce);
    try {
      const data = await request(HOSTED_RAILWAY_DOCUMENTS[action], variables);
      // The limits field is opaque JSON. Return only the two numeric workload bounds.
      if (action === 'servicePolicy') {
        const { cpu, memoryBytes } = data.serviceInstanceLimitOverride?.containers ?? {};
        return { nonce, data: { tcpProxies: data.tcpProxies, serviceInstanceLimitOverride: { containers: {
          cpu: Number.isFinite(cpu) ? cpu : null, memoryBytes: Number.isSafeInteger(memoryBytes) ? memoryBytes : null
        } } } };
      }
      if (action === 'deploy') {
        requireHosted(/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/u.test(data.serviceInstanceDeployV2), LOST);
        writeFileSync(file(role + '.id'), data.serviceInstanceDeployV2, { flag: 'wx', mode: 0o600 });
      }
      return { nonce, data };
    } catch (error) { return { nonce, failed: true, code: error.code === DENIED ? DENIED : LOST }; }
  };
}

/** Never copy opaque deployment metadata (authors, commit messages, build variables) to the controller. */
export function filterDeployment(item) {
  if (!item?.meta) return;
  const meta = typeof item.meta === 'string' ? JSON.parse(item.meta) : item.meta;
  const { source, build, deploy } = meta.serviceManifest ?? {};
  const select = (data, keys) => data && Object.fromEntries(keys.filter(key => Object.hasOwn(data, key)).map(key => [key, data[key]]));
  const emptyOrPresent = value => value == null ? null : typeof value === 'object' && !Array.isArray(value) && !Object.keys(value).length ? {} : { present: true };
  item.meta = { ...select(meta, ['commitHash', 'repo', 'rootDirectory']), configFile: Boolean(meta.configFile),
    fileServiceManifest: emptyOrPresent(meta.fileServiceManifest),
    propertyFileMapping: isHostedRootIndex(meta.propertyFileMapping) ? meta.propertyFileMapping : emptyOrPresent(meta.propertyFileMapping),
    serviceManifest: { source: select(source, ['image']),
      build: build && { ...select(build, ['builder', 'buildCommand', 'dockerfilePath', 'railwayConfigFile', 'rootDirectory', 'startCommand', 'preDeployCommand']),
        env: build.env != null, cache: build.cache != null },
      deploy: deploy && { ...select(deploy, ['restartPolicyType', 'cronSchedule', 'numReplicas', 'multiRegionConfig', 'sleepApplication', 'startCommand', 'preDeployCommand',
        'buildCommand', 'dockerfilePath', 'railwayConfigFile', 'rootDirectory', 'restartPolicyMaxRetries', 'drainingSeconds', 'healthcheckPath', 'healthcheckTimeout']),
        limitOverride: { containers: select(deploy.limitOverride?.containers, ['cpu', 'memoryBytes']) }, env: deploy.env != null } } };
}

/** Use the authenticated connection without reading its credentials, changing links or exposing its errors. */
function railway(args, input) {
  return new Promise((resolve, reject) => {
    const child = execFile(process.platform === 'win32' ? 'railway.exe' : 'railway', args,
      { windowsHide: true, timeout: 45_000, maxBuffer: 4_194_304, encoding: 'utf8' }, (error, stdout) => {
        try { if (!error) return resolve(JSON.parse(stdout)); } catch { /* No raw platform response leaves here. */ }
        reject(new Error(LOST));
      });
    child.stdin.on('error', () => {});
    child.stdin.end(JSON.stringify(input));
  });
}
export async function requestRailway(query, variables) {
  assertRemoteRehearsalEnvironment(process.env);
  requireHosted(Object.values(HOSTED_RAILWAY_DOCUMENTS).includes(query), INVALID);
  let response;
  for (let attempt = 0; attempt < (query.startsWith('query ') ? 3 : 1); attempt++) {
    if (attempt) await wait(1000 * attempt);
    response = await railway(['api', query, '--variables', '@-', '--compact', '--allow-errors'], variables).catch(() => ({}));
    requireHosted(!response.errors?.some(error => error.message === 'Not Authorized'), DENIED);
    if (response.data && !response.errors?.length) break;
  }
  requireHosted(response.data && !response.errors?.length, LOST);
  const { data } = response;
  filterDeployment(data.deployment);
  for (const { node } of data.environment?.serviceInstances?.edges ?? []) {
    filterDeployment(node.latestDeployment);
    node.activeDeployments.forEach(filterDeployment);
  }
  return data;
}

/** Process just the pending batch. The VM owns the signing key, claims, journal, client and all run state. */
async function step(file, inspect) {
  const spec = JSON.parse(readFileSync(file, 'utf8'));
  requireHosted(!spec.controller, INVALID);
  const { target, sandboxId, profileId, controllerSha, planSha256 } = spec;
  const { readTrustedRunnerGitState } = await import('./live-validation-controller.mjs');
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  requireHosted(readTrustedRunnerGitState(root).head === controllerSha, INVALID);
  const options = { ...spec, profile: HOSTED_PROFILES.get(profileId), profileSha256: HOSTED_PROFILES.digest(profileId), directory: path.dirname(file) };
  const handle = createSandboxOperatorSession({ ...options, request: requestRailway });
  if (inspect) {
    const topology = createHostedSandboxOperator({ ...options, credential: 'absent', request: (name, variables) => {
      const document = HOSTED_RAILWAY_DOCUMENTS[name];
      requireHosted(document.startsWith('query '), INVALID);
      return requestRailway(document, variables);
    } });
    return { ...await topology.inspect({}), usableFor: 'rehearsal' };
  }
  const exchange = replies => railway(['sandbox', 'exec', '--project', target.projectId, '--environment', target.environmentId, '--id', sandboxId,
    '--timeout', '30', '--', 'cd /validation/source && /validation/node-v24.18.1-linux-x64/bin/node scripts/live-validation-hosted-sandbox.mjs exchange ' + planSha256], replies);
  const { requests, done } = await exchange([]);
  if (done || !requests.length) return { done: Boolean(done) };
  const replies = await Promise.all(requests.map(handle));
  await exchange(replies);
  return { operations: requests.map(item => item.message.detail.action), failures: replies.filter(reply => reply.failed).map(reply => reply.code),
    deployments: replies.map(reply => reply.data?.serviceInstanceDeployV2).filter(Boolean) };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    assertRemoteRehearsalEnvironment(process.env);
    const [, , action, value] = process.argv;
    if (action === 'step' || action === 'inspect') console.log(JSON.stringify(await step(value, action === 'inspect')));
    else {
      requireHosted(action === 'exchange' && /^[a-f0-9]{64}$/u.test(value) && process.env.RAILWAY_SANDBOX_ID, INVALID);
      const replies = JSON.parse(readFileSync(0, 'utf8'));
      console.log(JSON.stringify(await exchangeSandboxBatch('/dev/shm/' + value, replies, replies.length ? 0 : 12_000)));
    }
  } catch (error) {
    console.error(JSON.stringify({ code: hostedCode(error, LOST), role: Object.keys(HOSTED_SERVICE_NAMES).find(item => item === error.field) }));
    process.exitCode = 1;
  }
}
