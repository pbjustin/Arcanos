/**
 * The hosted topology on Railway (shared infrastructure).
 *
 * It connects services that already exist to their reviewed sources, deploys reviewed commits to them, and stops
 * exactly what it started. It creates no project, service, volume, domain or credential, and it never requests the
 * value of a variable. Everything is refused if the environment holds anything that the reviewed target does not name.
 */
import { closeSync, existsSync, fsyncSync, lstatSync, openSync, readFileSync, realpathSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { allowsRemoteClient, HostedContractError, requireHosted } from './live-validation-hosted-contract.mjs';
import { HOSTED_LEDGER_PATH, HOSTED_SERVICE_BUILDS, HOSTED_SERVICE_IMAGES, HOSTED_SERVICE_NAMES, hostedPinnedServices, hostedResourcesSha256, isHostedImage,
  validateHostedTarget } from './live-validation-hosted-target.mjs';
import { hostedCode, hostedPublicKeyOf, openHostedMessage, readHostedPublicKey, sealHostedMessage } from './live-validation-hosted-wire.mjs';
import { validationHash } from './live-validation-bootstrap.mjs';

const ENDPOINT = 'https://backboard.railway.com/graphql/v2';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;
const BUILD_TIMEOUT_MS = 1_800_000;
const CONNECT_TIMEOUT_MS = 120_000;
const STOP_TIMEOUT_MS = 180_000;
const UNAVAILABLE = 'LIVE_VALIDATION_RAILWAY_METADATA_UNAVAILABLE';
/** Railway refused the token, for example a mistyped, deleted or expired one. Nothing was read or changed. */
const DENIED = 'LIVE_VALIDATION_RAILWAY_ACCESS_DENIED';
const QUERY_ATTEMPTS = 6;
/** After this time nothing that a lost deployment request may have started can still run: build, start and the longest life of a role. */
const LOST_REQUEST_MS = 7_200_000;
/** A deployment in one of these states does not run yet, but it will. */
const PENDING = ['QUEUED', 'BUILDING', 'INITIALIZING', 'WAITING', 'NEEDS_APPROVAL', 'DEPLOYING'];
const DEPLOYMENT = 'id projectId environmentId serviceId status deploymentStopped meta';
const INVENTORY = `
    project(id:$projectId){id name workspaceId deletedAt isPublic prDeploys botPrEnvironments environments(first:10){pageInfo{hasNextPage} edges{node{id name}}}}
    environment(id:$environmentId){id name projectId deletedAt isEphemeral
      serviceInstances(first:50){pageInfo{hasNextPage} edges{node{serviceId serviceName environmentId deletedAt restartPolicyType cronSchedule sleepApplication numReplicas usesConfigAsCode hasEverDeployed source{repo image}
        buildCommand dockerfilePath preDeployCommand railwayConfigFile rootDirectory startCommand
        latestDeployment{${DEPLOYMENT}} activeDeployments{${DEPLOYMENT}} domains{serviceDomains{domain deletedAt} customDomains{domain deletedAt}}}}}
      deploymentTriggers(first:50){pageInfo{hasNextPage} edges{node{id serviceId}}}
      volumeInstances(first:50){pageInfo{hasNextPage} edges{node{volumeId serviceId mountPath deletedAt}}}
      variables(first:200){pageInfo{hasNextPage} edges{node{name serviceId isSealed}}}}}`;
/** Every document that this adapter can send. A test checks each one against a recorded copy of Railway's schema. */
export const HOSTED_RAILWAY_DOCUMENTS = Object.freeze({
  inventory: `query HostedInventory($projectId:String!,$environmentId:String!){projectToken{projectId environmentId}${INVENTORY}`,
  controllerInventory: `query HostedController($projectId:String!,$environmentId:String!){${INVENTORY}`,
  sandboxInventory: `query HostedSandbox($projectId:String!,$environmentId:String!,$sandboxId:String!){
    sandbox(id:$sandboxId,environmentId:$environmentId){id environmentId status networkIsolation privateDomain domains{port} destroyAfterIdleMinutes}${INVENTORY}`,
  tcpProxies: 'query HostedTcp($environmentId:String!,$serviceId:String!){tcpProxies(environmentId:$environmentId,serviceId:$serviceId){id deletedAt}}',
  servicePolicy: `query HostedServicePolicy($environmentId:String!,$serviceId:String!){
    tcpProxies(environmentId:$environmentId,serviceId:$serviceId){id deletedAt}
    serviceInstanceLimitOverride(environmentId:$environmentId,serviceId:$serviceId)}`,
  notificationRules: 'query HostedRules($workspaceId:String!,$projectId:String!){notificationRules(workspaceId:$workspaceId,projectId:$projectId){id projectId}}',
  deployment: `query HostedDeployment($id:String!){deployment(id:$id){${DEPLOYMENT}}}`,
  connect: `mutation HostedConnect($environmentId:String!,$patch:EnvironmentConfig!,$skipDeploys:Boolean!,$commitMessage:String!){
    environmentPatchCommit(environmentId:$environmentId,patch:$patch,skipDeploys:$skipDeploys,commitMessage:$commitMessage)}`,
  variables: 'mutation HostedVariables($input:VariableCollectionUpsertInput!){variableCollectionUpsert(input:$input)}',
  deploy: 'mutation HostedDeploy($environmentId:String!,$serviceId:String!,$commitSha:String){serviceInstanceDeployV2(environmentId:$environmentId,serviceId:$serviceId,commitSha:$commitSha)}',
  restart: 'mutation HostedRestart($id:String!){deploymentRestart(id:$id)}',
  stop: 'mutation HostedStop($id:String!){deploymentStop(id:$id)}',
  cancel: 'mutation HostedCancel($id:String!){deploymentCancel(id:$id)}'
});
/** Settings that may exist on each service. Railway's own `RAILWAY_` names are always allowed. */
export const HOSTED_SERVICE_VARIABLES = Object.freeze({
  guard: ['ARCANOS_VALIDATION_ROLE', 'ARCANOS_VALIDATION_CONTROLLER_PUBLIC_KEY', 'ARCANOS_VALIDATION_DATA_DIR', 'ARCANOS_VALIDATION_OPENAI_API_KEY',
    'ARCANOS_VALIDATION_PAID_ALLOWANCE_MICRO_USD', 'PORT'],
  ingress: ['ARCANOS_VALIDATION_ROLE', 'ARCANOS_VALIDATION_CONTROLLER_PUBLIC_KEY', 'ARCANOS_VALIDATION_GUARD_ORIGIN', 'ARCANOS_VALIDATION_CANDIDATE_ORIGIN',
    'ARCANOS_VALIDATION_CANDIDATE_CONTROL_ORIGIN', 'PORT'],
  candidate: ['ARCANOS_VALIDATION_ROLE', 'ARCANOS_VALIDATION_CONTROLLER_PUBLIC_KEY', 'ARCANOS_VALIDATION_GUARD_ORIGIN', 'ARCANOS_VALIDATION_DATABASE_URL',
    'ARCANOS_VALIDATION_REDIS_URL', 'ARCANOS_VALIDATION_CANDIDATE_SHA', 'ARCANOS_VALIDATION_PROFILE', 'ARCANOS_VALIDATION_BACKEND_PORT', 'PORT'],
  postgres: ['POSTGRES_USER', 'POSTGRES_PASSWORD', 'POSTGRES_DB', 'PORT'],
  redis: ['REDIS_PASSWORD', 'PORT']
});
/** Railway's own names describe a service. These six change how it is built or run, and the last group could hold a credential. */
const RAILWAY_SETTING = /^RAILWAY_(?:DOCKERFILE_PATH|RUN_UID|SHM_SIZE_BYTES|HEALTHCHECK_TIMEOUT_SEC|DEPLOYMENT_(?:OVERLAP|DRAINING)_SECONDS)$|TOKEN|SECRET|KEY|PASSWORD/u;
export const PROVIDER_KEY = 'ARCANOS_VALIDATION_OPENAI_API_KEY';
export const ALLOWANCE = 'ARCANOS_VALIDATION_PAID_ALLOWANCE_MICRO_USD';
const record = value => value !== null && typeof value === 'object' && !Array.isArray(value);
function nodes(connection) {
  requireHosted(connection?.pageInfo?.hasNextPage === false && Array.isArray(connection.edges) && connection.edges.every(edge => record(edge?.node)), 'LIVE_VALIDATION_INVENTORY_INCOMPLETE');
  return connection.edges.map(edge => edge.node).filter(node => !node.deletedAt);
}

export function createHostedRailwayApi({ token, fetchImplementation = fetch, sleep = delay }) {
  requireHosted(typeof token === 'string' && token.length > 10, 'LIVE_VALIDATION_RAILWAY_CREDENTIAL_REQUIRED');
  /** The parsed reply, or nothing if the connection or the platform failed. Its own message can repeat a request, so it is dropped. */
  async function request(name, variables) {
    try {
      const response = await fetchImplementation(ENDPOINT, { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(30_000),
        headers: { 'content-type': 'application/json', 'Project-Access-Token': token }, body: JSON.stringify({ query: HOSTED_RAILWAY_DOCUMENTS[name], variables }) });
      const text = await response.text();
      return response.ok && Buffer.byteLength(text) <= 4_194_304 ? JSON.parse(text) : undefined;
    } catch { return undefined; }
  }
  const isAnswer = result => record(result?.data) && !result.errors?.length;
  /** A denial is final. Every other error can be a passing one, also if it arrives with status 200. */
  const isDenial = result => Array.isArray(result?.errors) && result.errors.some(error => error?.message === 'Not Authorized');
  /** A read is repeated while the platform does not answer it. A change is sent once: its lost reply says nothing about its effect. */
  async function send(name, variables) {
    const attempts = HOSTED_RAILWAY_DOCUMENTS[name].startsWith('query ') ? QUERY_ATTEMPTS : 1;
    let result;
    for (let tries = 1; !isAnswer(result) && !isDenial(result) && tries <= attempts; tries += 1) {
      if (tries > 1) await sleep(Math.min(15_000, 1_000 * 2 ** (tries - 2)));
      result = await request(name, variables);
    }
    requireHosted(!isDenial(result), DENIED);
    requireHosted(isAnswer(result), UNAVAILABLE);
    return result.data;
  }
  return Object.freeze({ send });
}

/** Railway reports a setting that nobody made as null, as an empty value or, for a directory, as the root. A path can start with a slash. */
function matchesHostedBuild(declared, item) {
  const given = name => { const value = item[name]; return value === undefined || value === null || value.length === 0 || value === '/' ? undefined
    : /(?:Path|File|Directory)$/u.test(name) ? String(value).replace(/^\//u, '') : String(value); };
  return ['buildCommand', 'dockerfilePath', 'preDeployCommand', 'railwayConfigFile', 'rootDirectory', 'startCommand'].every(name => given(name) === declared[name]);
}
/** The services that this target names. One of them is optional, and a project without it is complete all the same. */
const rolesOf = target => Object.keys(HOSTED_SERVICE_NAMES).filter(role => Object.hasOwn(target.services, role));
export const CONTROLLER_NAME = 'validation-controller';
export const CONTROLLER_SESSION = 'ARCANOS_VALIDATION_OPERATOR_SESSION';
// Public proof of the controller's own atomic binding. No variable value is requested.
export const controllerMarker = (controller, target) =>
  'VALIDATION_BIND_' + validationHash({ deployment: controller.deploymentId, key: target.controllerPublicKey }).toUpperCase();
const buildFor = role => role === 'controller' ? { dockerfilePath: 'infra/live-validation/hosted/controller.Dockerfile' } : HOSTED_SERVICE_BUILDS[role];
const roleOf = (target, id) => rolesOf(target).find(role => target.services[role] === id);
/** The repository or the image of a service, which Railway may name with its registry. */
const matchesHostedSource = (source, target, role) => isHostedImage(role) ? [HOSTED_SERVICE_IMAGES[role], 'docker.io/library/' + HOSTED_SERVICE_IMAGES[role]].includes(source?.image) && !source.repo
  : source?.repo === target.repository && !source.image;
/** Nobody starts it again, and of two replicas only one would know the run. */
const matchesHostedPolicy = item => item.restartPolicyType === 'NEVER' && !item.cronSchedule && item.sleepApplication !== true && [undefined, null, 1].includes(item.numReplicas);
// CPU cores and MiB per replica, checked against the isolated infrastructure declaration in the contract test.
const ceilings = { guard: [1, 512], ingress: [1, 512], candidate: [2, 2048], postgres: [1, 1024], redis: [1, 512] };
function assertWorkloadLimits(role, override, finished = true) {
  const [cores, mebibytes] = ceilings[role];
  const { cpu, memoryBytes } = override?.containers ?? {};
  requireHosted((!finished && cpu == null || Number.isFinite(cpu) && cpu > 0 && cpu <= cores)
    && (!finished && memoryBytes == null || Number.isSafeInteger(memoryBytes) && memoryBytes > 0 && memoryBytes <= mebibytes * 1024 ** 2),
  'LIVE_VALIDATION_HOSTED_RESOURCE_LIMIT_INVALID', role);
}
const deploymentMeta = deployment => typeof deployment.meta === 'string' ? JSON.parse(deployment.meta) : deployment.meta;
const domainsOf = item => [...item.domains.serviceDomains, ...item.domains.customDomains].filter(domain => !domain.deletedAt).map(domain => domain.domain);
const hasOnlyReviewedDomain = (item, target) => { const domains = domainsOf(item); return domains.length === 1 && domains[0] === new URL(target.publicOrigin).hostname; };
// Railway can index the root file even with railwayConfigFile="" and usesConfigAsCode=false. In that case
// fileServiceManifest is explicitly empty. Accept only the exact observed index AND the effective overrides.
const ROOT_FIELDS = ['build.buildCommand', 'build.builder', 'build.cache', 'build.env', 'deploy.drainingSeconds', 'deploy.env',
  'deploy.healthcheckPath', 'deploy.healthcheckTimeout', 'deploy.restartPolicyMaxRetries', 'deploy.restartPolicyType', 'deploy.startCommand'];
export function isHostedRootIndex(mapping) {
  return record(mapping) && Object.keys(mapping).length === ROOT_FIELDS.length && ROOT_FIELDS.every(key => mapping[key] === '$.' + key);
}
const emptyFile = value => record(value) && Object.keys(value).length === 0;
function inactiveRootIndex(meta, role) {
  const { build, deploy } = meta.serviceManifest ?? {};
  return !isHostedImage(role) && isHostedRootIndex(meta.propertyFileMapping) && emptyFile(meta.fileServiceManifest)
    && meta.rootDirectory === null && build?.builder === 'DOCKERFILE' && build.dockerfilePath === buildFor(role).dockerfilePath
    && build.buildCommand === null && !build.env && !build.cache && deploy?.startCommand === null && !deploy.env
    && deploy.restartPolicyType === 'NEVER' && deploy.restartPolicyMaxRetries === null && deploy.drainingSeconds === 10
    && (role === 'controller' ? deploy.healthcheckPath === null && deploy.healthcheckTimeout === null
      : deploy.healthcheckPath === '/healthz' && deploy.healthcheckTimeout === (role === 'candidate' ? 300 : 120));
}
/**
 * What one deployment is really built and started with. The settings of its service only say what was asked for. A
 * configuration file in the commit, or a change in between, shows here before the container starts.
 */
function assertHostedManifest(meta, role, finished, remote) {
  const check = (condition, code) => requireHosted(condition, code, role); const image = isHostedImage(role);
  check(!meta?.configFile && (meta?.fileServiceManifest == null || emptyFile(meta.fileServiceManifest))
    && (meta?.propertyFileMapping == null || emptyFile(meta.propertyFileMapping) || remote && inactiveRootIndex(meta, role)),
  'LIVE_VALIDATION_HOSTED_CONFIG_FILE_ACTIVE');
  const { source, build, deploy } = meta?.serviceManifest ?? {};
  // Nobody has recorded yet whether Railway shows the image here, so only a different one ends the start. The image that
  // the service names is compared in any case.
  check(!image || !source?.image || matchesHostedSource(source, null, role), 'LIVE_VALIDATION_INVENTORY_SOURCE_INVALID');
  check(!finished || [deploy, ...(image ? [] : [build])].every(part => record(part) && Object.keys(part).length > 0), 'LIVE_VALIDATION_DEPLOYMENT_METADATA_INVALID'); // Nothing is built for an image.
  // Nobody knows how much Railway shows early in a build. Until it has finished, a value that is still missing is no
  // deviation, and only one that contradicts ends the start.
  const missing = finished ? {} : { ...buildFor(role), builder: 'DOCKERFILE', restartPolicyType: 'NEVER', numReplicas: 1 };
  const actual = { ...missing, ...Object.fromEntries(Object.entries({ ...build, ...deploy, rootDirectory: meta?.rootDirectory }).filter(([, value]) => value !== undefined && value !== null)) };
  check((image || actual.builder === 'DOCKERFILE') && matchesHostedBuild(buildFor(role), actual), 'LIVE_VALIDATION_DEPLOYMENT_BUILD_INVALID');
  const regions = Object.values(actual.multiRegionConfig ?? {}).filter(Boolean); // Railway may count the replicas there only.
  check(matchesHostedPolicy(actual) && (regions.length ? regions.length === 1 && regions[0].numReplicas === 1 : actual.numReplicas === 1), 'LIVE_VALIDATION_RUNTIME_POLICY_INVALID');
  if (finished) {
    const path = image || role === 'controller' ? null : '/healthz';
    const timeout = path === null ? null : role === 'candidate' ? 300 : 120;
    check(deploy.healthcheckPath === path && deploy.healthcheckTimeout === timeout && deploy.drainingSeconds === 10
      && deploy.restartPolicyMaxRetries === null && !build?.env && !build?.cache && !deploy.env, 'LIVE_VALIDATION_RUNTIME_POLICY_INVALID');
  }
  if (role !== 'controller') assertWorkloadLimits(role, deploy?.limitOverride, finished);
}
/** A temporary, non-listening controller must prove its own running deployment before it can manage any role. */
function assertControllerService(instances, target, controller) {
  const { serviceId, deploymentId, controllerSha } = controller;
  const items = instances.filter(item => item.serviceId === serviceId);
  const item = items[0]; const live = item?.activeDeployments?.filter(d => !d.deploymentStopped);
  const deployment = live?.[0]; const meta = deployment?.meta;
  const limits = meta?.serviceManifest?.deploy?.limitOverride?.containers;
  requireHosted(items.length === 1 && item.serviceName === CONTROLLER_NAME && item.environmentId === target.environmentId
    && item.usesConfigAsCode === false && [null, ''].includes(item.railwayConfigFile) && matchesHostedPolicy(item)
    && matchesHostedBuild(buildFor('controller'), item) && matchesHostedSource(item.source, target, 'controller') && domainsOf(item).length === 0
    && live.length === 1 && deployment.id === deploymentId && deployment.status === 'SUCCESS' && deployment.deploymentStopped === false
    && deployment.projectId === target.projectId && deployment.environmentId === target.environmentId && deployment.serviceId === serviceId
    && item.latestDeployment?.id === deploymentId && item.latestDeployment.status === 'SUCCESS'
    && meta?.repo === target.repository && meta.commitHash === controllerSha && limits?.cpu === 1 && limits.memoryBytes === 1_000_000_000,
  'LIVE_VALIDATION_CONTROLLER_IDENTITY_INVALID');
  assertHostedManifest(meta, 'controller', true, controller);
}
/** The credential, the project and the environment have to be the reviewed ones, with exactly the reviewed services. */
function assertHostedScope({ projectToken, project, environment, sandbox }, target, remote) {
  const check = requireHosted;
  if (remote?.controller) {
    check(projectToken === undefined && sandbox === undefined && !remote.sandboxId, 'LIVE_VALIDATION_CONTROLLER_IDENTITY_INVALID');
    assertHostedSandboxTarget(target, project?.workspaceId, remote.controller.serviceId);
  } else if (remote?.sandboxId) {
    const { sandboxId } = remote;
    // No credential is delegated to this controller. Railway must independently confirm its exact isolated VM.
    check(projectToken === undefined && sandbox?.id === sandboxId && sandbox.environmentId === target.environmentId
      && sandbox.status === 'RUNNING' && sandbox.networkIsolation === 'ISOLATED' && sandbox.privateDomain === null
      && Array.isArray(sandbox.domains) && sandbox.domains.length === 0 && Number.isSafeInteger(sandbox.destroyAfterIdleMinutes)
      && sandbox.destroyAfterIdleMinutes >= 1 && sandbox.destroyAfterIdleMinutes <= 20, 'LIVE_VALIDATION_SANDBOX_SCOPE_INVALID');
    assertHostedSandboxTarget(target, project?.workspaceId, sandboxId);
  } else check(projectToken?.projectId === target.projectId && projectToken.environmentId === target.environmentId, 'LIVE_VALIDATION_RAILWAY_TOKEN_SCOPE_INVALID');
  const environments = nodes(project?.environments);
  if (remote) check(environments.length === 1 && environments[0].id === target.environmentId
    && environments[0].name === target.environmentName, 'LIVE_VALIDATION_SANDBOX_SCOPE_INVALID');
  check(project.id === target.projectId && project.name === target.projectName && !project.deletedAt && project.isPublic === false && environment?.id === target.environmentId
    && environment.name === target.environmentName && environment.projectId === target.projectId && !environment.deletedAt && environment.isEphemeral === false
    && environments.every(item => item.name !== 'production' || item.id !== target.environmentId), 'LIVE_VALIDATION_INVENTORY_TARGET_MISMATCH');
  const services = nodes(environment.serviceInstances);
  if (remote?.controller) assertControllerService(services, target, remote.controller);
  const instances = services.filter(item => !remote?.controller || item.serviceId !== remote.controller.serviceId);
  const roles = rolesOf(target);
  check(instances.length === roles.length && new Set(instances.map(item => item.serviceId)).size === roles.length
    && instances.every(item => roleOf(target, item.serviceId) && item.serviceName === HOSTED_SERVICE_NAMES[roleOf(target, item.serviceId)]
    && item.environmentId === target.environmentId), 'LIVE_VALIDATION_INVENTORY_SERVICES_INVALID');
  return instances;
}
/** Nothing may run, or be on its way, except what this run started itself. */
function assertHostedDeployments(instances, target, owned = {}) {
  for (const item of instances) {
    const role = roleOf(target, item.serviceId);
    const active = item.activeDeployments.filter(deployment => deployment.deploymentStopped !== true);
    const pending = [item.latestDeployment].filter(deployment => deployment && PENDING.includes(deployment.status));
    requireHosted(active.length <= 1 && [...active, ...pending].every(deployment => deployment.id === owned[role]), 'LIVE_VALIDATION_RUNTIME_ALREADY_ACTIVE', role);
  }
}
/** Compare the complete environment with the target. Names, states and commands only, never the value of a variable. */
function assertHostedInventory(data, tcp, { target, required, credential, owned = {}, remote }) {
  const check = (condition, code, field) => requireHosted(condition, code, field);
  const instances = assertHostedScope(data, target, remote);
  const { project, environment } = data;
  check(project.prDeploys === false && project.botPrEnvironments === false && nodes(environment.deploymentTriggers).length === 0, 'LIVE_VALIDATION_AUTODEPLOY_FORBIDDEN');

  const volumes = nodes(environment.volumeInstances);
  check(volumes.length === 1 && volumes[0].volumeId === target.ledgerVolumeId && volumes[0].serviceId === target.services.guard && volumes[0].mountPath === HOSTED_LEDGER_PATH,
    'LIVE_VALIDATION_INVENTORY_VOLUME_FORBIDDEN');
  check(tcp.every(list => Array.isArray(list) && list.every(item => item.deletedAt)), 'LIVE_VALIDATION_INVENTORY_PUBLIC_ROUTE_FORBIDDEN', 'tcp');

  const variables = nodes(environment.variables);
  check(variables.every(item => item.serviceId), 'LIVE_VALIDATION_INVENTORY_VARIABLE_FORBIDDEN', 'shared');
  if (remote?.controller) check(variables.filter(item => item.serviceId === remote.controller.serviceId && item.name === CONTROLLER_SESSION).length === 1,
    'LIVE_VALIDATION_CONTROLLER_IDENTITY_INVALID');
  for (const item of variables) {
    if (remote?.controller && item.serviceId === remote.controller.serviceId) {
      check(!item.isSealed && (item.name === CONTROLLER_SESSION || item.name === controllerMarker(remote.controller, target)
        || item.name.startsWith('RAILWAY_') && !RAILWAY_SETTING.test(item.name)),
        'LIVE_VALIDATION_INVENTORY_VARIABLE_FORBIDDEN', 'controller');
      continue;
    }
    const role = roleOf(target, item.serviceId);
    check(role && (item.name.startsWith('RAILWAY_') && !RAILWAY_SETTING.test(item.name) || HOSTED_SERVICE_VARIABLES[role].includes(item.name)), 'LIVE_VALIDATION_INVENTORY_VARIABLE_FORBIDDEN', role);
  }
  const key = variables.find(item => item.name === PROVIDER_KEY);
  check(credential === 'absent' ? !key : credential === 'any' || key !== undefined, credential === 'absent' ? 'LIVE_VALIDATION_HOSTED_CREDENTIAL_PRESENT' : 'LIVE_VALIDATION_PROVIDER_KEY_REQUIRED');
  check(!key || key.isSealed === true, 'LIVE_VALIDATION_RAILWAY_PROVIDER_KEY_MUST_BE_SEALED');
  check(credential !== 'sealed' || variables.some(item => item.name === ALLOWANCE), 'LIVE_VALIDATION_HOSTED_ALLOWANCE_EXCEEDED');

  for (const item of instances) {
    const role = roleOf(target, item.serviceId);
    check(matchesHostedPolicy(item), 'LIVE_VALIDATION_RUNTIME_POLICY_INVALID', role);
    // File overrides must be inactive even when saved service settings are correct.
    check(item.usesConfigAsCode === false, 'LIVE_VALIDATION_HOSTED_CONFIG_FILE_ACTIVE', role);
    check(matchesHostedBuild(HOSTED_SERVICE_BUILDS[role], item), 'LIVE_VALIDATION_INVENTORY_BUILD_INVALID', role);
    check(matchesHostedSource(item.source, target, role), 'LIVE_VALIDATION_INVENTORY_SOURCE_INVALID', role);
    check(role === 'ingress' ? hasOnlyReviewedDomain(item, target) : domainsOf(item).length === 0, 'LIVE_VALIDATION_INVENTORY_PUBLIC_ROUTE_FORBIDDEN', role);
    if (owned[role] && required.includes(role)) {
      const active = item.activeDeployments.find(deployment => deployment.id === owned[role] && deployment.deploymentStopped !== true);
      check(active, 'LIVE_VALIDATION_ACTIVE_DEPLOYMENT_MISMATCH', role);
      assertWorkloadLimits(role, deploymentMeta(active)?.serviceManifest?.deploy?.limitOverride);
    }
  }
  assertHostedDeployments(instances, target, owned);
  return { services: instances.length, sealedProviderKey: key !== undefined,
    everDeployed: rolesOf(target).filter(role => instances.some(item => item.serviceId === target.services[role] && item.hasEverDeployed !== false)) };
}

export const HOSTED_JOURNAL = 'hosted-deployments.json';
const JOURNAL_VERSION = 'arcanos-hosted-deployments/v1';
const INVALID_JOURNAL = 'LIVE_VALIDATION_CLEANUP_STATE_INVALID';
function journalLocation(directory) {
  requireHosted(lstatSync(directory).isDirectory(), INVALID_JOURNAL);
  return validationHash(realpathSync.native(directory));
}

/** Authenticate the entire snapshot, including partial starts. A different run directory cannot adopt it. */
export function readHostedJournal(directory, target, snapshot) {
  try {
    if (!snapshot) {
      const file = path.join(directory, HOSTED_JOURNAL);
      const stat = lstatSync(file);
      requireHosted(stat.isFile() && stat.size > 0 && stat.size <= 65_536, INVALID_JOURNAL);
      snapshot = JSON.parse(readFileSync(file, 'utf8'));
    }
    const { signature, ...message } = snapshot;
    openHostedMessage(readHostedPublicKey(target.controllerPublicKey), { message, signature }, JOURNAL_VERSION);
    requireHosted(message.resourcesSha256 === hostedResourcesSha256(target) && message.directorySha256 === journalLocation(directory)
      && record(message.attempts) && record(message.deployments) && Object.entries(message.deployments).every(([role, id]) =>
        rolesOf(target).includes(role) && Object.hasOwn(message.attempts, role) && UUID.test(id)), INVALID_JOURNAL);
    return snapshot;
  } catch { throw new HostedContractError(INVALID_JOURNAL); }
}

/** Sign and persist each snapshot together, before each request whose reply could be lost. */
function createJournal(file, base, privateKey) {
  let state = base;
  const write = first => {
    const { signature } = sealHostedMessage(privateKey, state);
    const temporary = first ? file : file + '.tmp';
    const fd = openSync(temporary, 'wx', 0o600);
    try { writeFileSync(fd, JSON.stringify({ ...state, signature }) + '\n'); fsyncSync(fd); } finally { closeSync(fd); }
    if (!first) renameSync(temporary, file);
  };
  try { write(true); } catch { requireHosted(false, 'LIVE_VALIDATION_RUN_REPLAY_FORBIDDEN'); }
  return { read: () => state, update(change) { state = { ...state, ...change }; write(false); } };
}

// The OAuth operator can manage only the reviewed resources, even if its login can see other projects.
// Rotate this public resource digest only after independent review of the actual Railway inventory.
// It pins the four services that every project has, so it stays valid when a project gets the optional one. That one
// is verified by what it is instead: it has to exist in the same pinned environment under its reviewed name, run the
// exact reviewed image with the reviewed start command, policy and limits, and have no domain, proxy, volume or
// unknown variable. Every plan digest and every journal names its identifier as well.
const SANDBOX_RESOURCES = 'b64af9fe67e344699e12f791b567d847f1191e6028a46e1bac6d9181bb4d6ce5'; // gitleaks:allow -- public resource digest
export function assertHostedSandboxTarget({ projectId, environmentId, services, ledgerVolumeId, publicOrigin }, workspaceId, sandboxId) {
  requireHosted(UUID.test(sandboxId) && validationHash({ projectId, environmentId, services: hostedPinnedServices(services), ledgerVolumeId, publicOrigin, workspaceId }) === SANDBOX_RESOURCES,
    'LIVE_VALIDATION_SANDBOX_SCOPE_INVALID');
}
/** Direct OAuth management on the authenticated operator side. Never a fallback from a refused token. */
export function createHostedSandboxOperator({ workspaceId, sandboxId, request, ...options }) {
  return createBoundOperator({ workspaceId, sandboxId, request, ...options }, { sandboxId });
}

export function createHostedServiceOperator({ controller, ...options }) {
  requireHosted(controller && Object.keys(controller).sort().join() === 'controllerSha,deploymentId,serviceId' && UUID.test(controller.deploymentId)
    && !options.sandboxId && controller.controllerSha === options.controllerSha
    && /^[a-f0-9]{40}$/u.test(controller.controllerSha) && !Object.values(options.target.services).includes(controller.serviceId),
  'LIVE_VALIDATION_CONTROLLER_IDENTITY_INVALID');
  return createBoundOperator(options, { controller });
}

function createBoundOperator({ workspaceId, request, ...options }, remote) {
  const target = validateHostedTarget(options.target);
  assertHostedSandboxTarget(target, workspaceId, remote.controller?.serviceId ?? remote.sandboxId);
  // Only the private service may deploy next to a sealed key, and only for a profile whose remote client may be paid.
  requireHosted((options.credential === 'absent' ? allowsRemoteClient(options.profile, 'rehearsal')
    : options.credential === 'sealed' && remote.controller && allowsRemoteClient(options.profile, 'paid')) && target.reviewedNotificationRuleIds?.length === 0,
  'LIVE_VALIDATION_SANDBOX_SCOPE_INVALID');
  const api = Object.freeze({ async send(name, variables) {
    requireHosted(['inventory', 'deployment', 'notificationRules', 'tcpProxies', 'servicePolicy', 'variables', 'deploy', 'restart', 'stop', 'cancel'].includes(name),
      'LIVE_VALIDATION_SANDBOX_OPERATION_FORBIDDEN');
    if (name !== 'inventory') return request(name, variables);
    return remote.controller ? request('controllerInventory', variables) : request('sandboxInventory', { ...variables, sandboxId: remote.sandboxId });
  } });
  return railwayTopology({ ...options, target, api }, remote);
}

export const createRailwayHostedTopology = options => railwayTopology(options);
function railwayTopology({ api, target, profile, controllerSha, sourceSha256, candidateSha, credential, directory,
  privateKey, prNumber, recoveryJournal, sleep = delay, now = Date.now }, remote) {
  const required = ['guard', 'ingress', 'candidate', ...['postgres', 'redis'].filter(name => profile.infrastructure[name])];
  const scope = { projectId: target.projectId, environmentId: target.environmentId };
  const file = path.join(directory, HOSTED_JOURNAL);
  const expected = { controllerSha, sourceSha256, deployments: undefined };
  let journal; let recovered; let starting = false;
  /** The latest deployment of each service, whoever started it. */
  const latestOf = data => new Map(nodes(data.environment.serviceInstances).map(item => [item.serviceId, item.latestDeployment ?? null]));
  let earlier = new Map(); // As it was before this run deployed anything.
  /** What this run started, also if another process wrote it down. */
  const readState = () => {
    // A start refused before creating its own journal must never adopt an earlier run.
    requireHosted(journal || !starting, INVALID_JOURNAL);
    const state = journal?.read() ?? (recovered ??= readHostedJournal(directory, target, recoveryJournal));
    requireHosted(state.resourcesSha256 === hostedResourcesSha256(target) && state.controllerSha === controllerSha && state.candidateSha === candidateSha
      && state.prNumber === prNumber && state.profileId === profile.id
      && (!remote || Object.entries(remote).every(([name, value]) =>
        state.inventory?.[name] && validationHash(state.inventory[name]) === validationHash(value))), INVALID_JOURNAL);
    return state;
  };
  const inspect = async (owned, { releasing = false } = {}) => {
    requireHosted(required.every(role => Object.hasOwn(target.services, role)), 'LIVE_VALIDATION_HOSTED_REDIS_REQUIRED');
    const data = await api.send('inventory', scope);
    if (!journal) earlier = latestOf(data);
    const checkedServices = [...Object.values(target.services), ...(remote?.controller ? [remote.controller.serviceId] : [])];
    // Releasing an owned binding still checks every network boundary and never starts a workload.
    const tcp = await Promise.all(checkedServices.map(async serviceId => {
      const role = roleOf(target, serviceId);
      const policy = await api.send(role && !releasing ? 'servicePolicy' : 'tcpProxies', { environmentId: target.environmentId, serviceId });
      if (role && !releasing) assertWorkloadLimits(role, policy.serviceInstanceLimitOverride);
      return policy.tcpProxies;
    }));
    // The operator may already have removed the sealed key when a paid session gives its bindings back.
    const inventory = assertHostedInventory(data, tcp, { target, required, credential: releasing && credential === 'sealed' ? 'any' : credential, owned, remote });
    // Nothing may be deployed while a webhook could report it to somebody else. A rule of this project is refused. One
    // of the whole workspace needs a person who has looked at it: its kind is only in its full settings, next to the
    // address of a webhook, so those are not requested. If Railway does not let an environment token read the rules,
    // only that person's own review is left, and the result says so. An outage is no such answer. An empty list alone is
    // not enough either: Railway could leave out the rules that this token may not see.
    const reviewed = target.reviewedNotificationRuleIds; let webhooks; let unreviewedNotificationRuleIds = [];
    try {
      const { notificationRules } = await api.send('notificationRules', { workspaceId: data.project.workspaceId, projectId: target.projectId });
      requireHosted(notificationRules.every(rule => !rule.projectId), 'LIVE_VALIDATION_HOSTED_WEBHOOK_FORBIDDEN');
      unreviewedNotificationRuleIds = notificationRules.map(rule => rule.id).filter(id => !reviewed?.includes(id));
      webhooks = unreviewedNotificationRuleIds.length ? 'UNREVIEWED' : reviewed ? 'NONE' : 'UNVERIFIED';
    } catch (error) {
      if (remote || error.code !== DENIED) throw error;
      webhooks = reviewed ? 'REVIEWED_BY_OPERATOR' : 'UNVERIFIED';
    }
    const inspection = { ...inventory, webhooks, unreviewedNotificationRuleIds, ...remote };
    // The refusal carries what was found, because a person has to see which rules to look at.
    if (['UNREVIEWED', 'UNVERIFIED'].includes(webhooks)) throw Object.assign(new HostedContractError('LIVE_VALIDATION_HOSTED_WEBHOOKS_UNVERIFIED'), { inspection });
    return inspection;
  };
  function assertOwned(deployment, role, id, { stopping = false } = {}) {
    requireHosted(deployment?.id === id && deployment.projectId === target.projectId && deployment.environmentId === target.environmentId
      && deployment.serviceId === target.services[role], 'LIVE_VALIDATION_DEPLOYMENT_TARGET_MISMATCH', role);
    const meta = deploymentMeta(deployment);
    // The identifier proves that this run has started it. If it is another commit, it has to be stopped all the more.
    requireHosted(stopping || isHostedImage(role) || !meta?.commitHash || meta.commitHash === controllerSha && meta.repo === target.repository, 'LIVE_VALIDATION_DEPLOYMENT_SHA_MISMATCH', role);
    return { ...deployment, meta };
  }
  async function deploy(role) {
    const { attempts } = journal.read();
    journal.update({ attempts: { ...attempts, [role]: { before: earlier.get(target.services[role])?.id ?? null, atMs: now() } } });
    const { serviceInstanceDeployV2: id } = await api.send('deploy', { environmentId: target.environmentId, serviceId: target.services[role],
      ...(isHostedImage(role) ? {} : { commitSha: controllerSha }) }).catch(error => {
      if (error.code === DENIED) journal.update({ attempts }); // A refused request has started nothing.
      throw error;
    });
    requireHosted(UUID.test(id ?? ''), 'LIVE_VALIDATION_DEPLOYMENT_ID_INVALID', role);
    journal.update({ deployments: { ...journal.read().deployments, [role]: id } });
  }
  // "Stopped" also holds for a deployment that has no instance yet. One that is still on its way has to be cancelled.
  const terminated = deployment => deployment.deploymentStopped === true && !PENDING.includes(deployment.status) || ['REMOVED', 'FAILED', 'SKIPPED', 'CRASHED'].includes(deployment.status);
  async function settled(role, signal) {
    const id = journal.read().deployments[role];
    for (const deadline = now() + BUILD_TIMEOUT_MS; ; await sleep(5_000, undefined, { signal })) {
      const deployment = assertOwned((await api.send('deployment', { id })).deployment, role, id);
      const finished = deployment.status === 'SUCCESS' && deployment.deploymentStopped === false;
      assertHostedManifest(deployment.meta, role, finished, remote); // Also while it is built, so that cleanup can cancel it before it runs.
      if (finished) {
        requireHosted(isHostedImage(role) || deployment.meta?.commitHash === controllerSha, 'LIVE_VALIDATION_DEPLOYMENT_SHA_MISMATCH', role);
        return;
      }
      requireHosted(!terminated(deployment), 'LIVE_VALIDATION_DEPLOYMENT_FAILED', role);
      requireHosted(now() < deadline, 'LIVE_VALIDATION_DEPLOYMENT_NOT_READY', role);
    }
  }
  /** Wait for several services. The first one that fails ends the waiting for the others as well. */
  async function settleAll(services, signal) {
    const failure = new AbortController(); const either = signal ? AbortSignal.any([signal, failure.signal]) : failure.signal;
    await Promise.all(services.map(role => settled(role, either).catch(error => { failure.abort(); throw error; })));
  }
  async function terminate(role, id) {
    let deadline = now() + STOP_TIMEOUT_MS;
    for (let asked = false; ; await sleep(3_000)) {
      // The platform may be silent for longer than one read is repeated. Giving up would leave the service running.
      const read = await api.send('deployment', { id }).catch(error => { if (error.code !== UNAVAILABLE || now() >= deadline) throw error; });
      if (!read) continue;
      const deployment = assertOwned(read.deployment, role, id, { stopping: true });
      if (terminated(deployment)) return;
      if (!asked) deadline = now() + STOP_TIMEOUT_MS; // An outage does not use up the time for stopping.
      requireHosted(now() < deadline, 'LIVE_VALIDATION_CLEANUP_STOP_READBACK_FAILED', role);
      const operation = deployment.status !== 'DEPLOYING' && PENDING.includes(deployment.status) ? 'cancel' : 'stop';
      await api.send(operation, { id }).catch(() => { /* The readback decides, not the reply. */ });
      asked = true;
    }
  }
  /** Stop only journaled deployments, then require that nothing is active. Usable again after an interrupted cleanup. */
  async function stop() {
    if (!journal && !recovered && !recoveryJournal && !existsSync(file)) return { status: 'PASS', stopped: [], failures: [] };
    const state = readState(); const failures = []; const stopped = [];
    for (const [role, id] of Object.entries(state.deployments)) {
      try { await terminate(role, id); stopped.push(role); } catch (error) { failures.push(`${role}:${hostedCode(error)}`); }
    }
    // Only what still runs matters now. The provider key, for example, may be gone by the time of a later cleanup.
    let latest;
    try {
      const data = await api.send('inventory', scope);
      latest = latestOf(data);
      assertHostedDeployments(assertHostedScope(data, target, remote), target);
    } catch (error) { failures.push(`environment:${hostedCode(error)}`); }
    // An earlier signed snapshot can predate a lost request. Only the original process knows it never sent one.
    if (!journal) for (const role of required) {
      if (!Object.hasOwn(state.attempts, role)) failures.push(`${role}:LIVE_VALIDATION_CLEANUP_DEPLOYMENT_OUTCOME_UNKNOWN`);
    }
    // A reply that was lost can hide a deployment. It is not adopted, because nothing proves its owner. It can also
    // appear later. So it counts as settled once a newer deployment of its service has ended, for example because the
    // operator removed it, or once nothing that the request started could still run.
    for (const [role, { before, atMs }] of Object.entries(state.attempts).filter(([name]) => !state.deployments[name])) {
      const deployment = latest?.get(target.services[role]);
      const ended = latest && (deployment && deployment.id !== before ? terminated(deployment) : now() - atMs > LOST_REQUEST_MS);
      if (!ended) failures.push(`${role}:LIVE_VALIDATION_CLEANUP_DEPLOYMENT_OUTCOME_UNKNOWN`);
    }
    return { status: failures.length ? 'FAIL' : 'PASS', stopped, failures };
  }
  return Object.freeze({
    kind: 'railway', expected, inspect, stop,
    /** Keep the identifier of an admitted run where a later cleanup finds it. */
    note({ runId }) {
      requireHosted(UUID.test(runId) && !journal.read().runId, INVALID_JOURNAL);
      journal.update({ runId });
    },
    /**
     * Give each service its reviewed source without a deployment. The infrastructure file names none, because Railway
     * deploys whatever has one. No branch means no trigger, and the pinned commit is all that a click on "Deploy" could
     * build. Repeat it for a new controller commit.
     */
    async connect() {
      requireHosted(!remote, 'LIVE_VALIDATION_SANDBOX_OPERATION_FORBIDDEN');
      const before = await api.send('inventory', scope); const known = latestOf(before);
      const instances = assertHostedScope(before, target);
      assertHostedDeployments(instances, target);
      // With a repository, each pull request would get a copy of this environment.
      requireHosted(before.project.prDeploys === false && before.project.botPrEnvironments === false, 'LIVE_VALIDATION_AUTODEPLOY_FORBIDDEN');
      // Source binding is not a migration. Reject active overrides without changing service settings.
      const roles = rolesOf(target);
      for (const item of instances) {
        requireHosted(item.usesConfigAsCode === false && !item.railwayConfigFile,
          'LIVE_VALIDATION_HOSTED_CONFIG_FILE_ACTIVE', roleOf(target, item.serviceId));
      }
      const sourceOf = role => isHostedImage(role) ? { image: HOSTED_SERVICE_IMAGES[role], autoUpdates: { type: 'disabled' } } : { repo: target.repository, branch: null, commitSha: controllerSha };
      await api.send('connect', { environmentId: target.environmentId, skipDeploys: true, commitMessage: `Connect the reviewed sources at ${controllerSha}`,
        patch: { services: Object.fromEntries(roles.map(role => [target.services[role], { source: sourceOf(role) }])) } });
      // Railway applies this in the background. It has to be seen twice, because a deployment could follow the sources.
      for (let seen = 0, deadline = now() + CONNECT_TIMEOUT_MS; seen < 2;) {
        await sleep(5_000);
        const after = await api.send('inventory', scope); const instances = assertHostedScope(after, target);
        for (const item of instances) {
          requireHosted(item.latestDeployment?.id === known.get(item.serviceId)?.id, 'LIVE_VALIDATION_HOSTED_DEPLOYMENT_UNEXPECTED', roleOf(target, item.serviceId));
          requireHosted(item.usesConfigAsCode === false && !item.railwayConfigFile,
            'LIVE_VALIDATION_HOSTED_CONFIG_FILE_ACTIVE', roleOf(target, item.serviceId));
        }
        const missing = roles.find(role => !matchesHostedSource(instances.find(item => item.serviceId === target.services[role]).source, target, role));
        seen = missing || nodes(after.environment.deploymentTriggers).length > 0 ? 0 : seen + 1;
        requireHosted(seen > 0 || now() < deadline, missing ? 'LIVE_VALIDATION_INVENTORY_SOURCE_INVALID' : 'LIVE_VALIDATION_AUTODEPLOY_FORBIDDEN', missing);
      }
    },
    /**
     * For a later cleanup, before it sends anything to the public address: Railway still gives exactly this address to
     * the ingress, and there runs what this run deployed. Nothing else matters, because everything else may have changed.
     */
    async assertOwnEntrance() {
      const { deployments } = readState();
      const ingress = assertHostedScope(await api.send('inventory', scope), target, remote).find(item => item.serviceId === target.services.ingress);
      const active = ingress.activeDeployments.filter(deployment => deployment.deploymentStopped !== true);
      requireHosted(hasOnlyReviewedDomain(ingress, target) && active.length === 1 && active[0].id === deployments.ingress, 'LIVE_VALIDATION_HOSTED_ENTRANCE_NOT_OWNED');
    },
    async start({ signal } = {}) {
      starting = true;
      const inventory = await inspect({});
      requireHosted(!recoveryJournal && (prNumber === null || Number.isSafeInteger(prNumber) && prNumber > 0)
        && privateKey && hostedPublicKeyOf(privateKey) === target.controllerPublicKey, INVALID_JOURNAL);
      journal = createJournal(file, { version: JOURNAL_VERSION, directorySha256: journalLocation(directory),
        resourcesSha256: hostedResourcesSha256(target), controllerSha, candidateSha, prNumber, profileId: profile.id,
        inventory, attempts: {}, deployments: {} }, privateKey);
      const { variableCollectionUpsert } = await api.send('variables', { input: { ...scope, serviceId: target.services.candidate, replace: false, skipDeploys: true,
        variables: { ARCANOS_VALIDATION_CANDIDATE_SHA: candidateSha, ARCANOS_VALIDATION_PROFILE: profile.id } } });
      requireHosted(variableCollectionUpsert === true, 'LIVE_VALIDATION_BINDING_WRITE_FAILED');
      // The candidate resolves the names of the others at boot, so it starts last.
      for (const role of required.filter(item => item !== 'candidate')) { signal?.throwIfAborted(); await deploy(role); }
      await settleAll(required.filter(item => item !== 'candidate'), signal);
      await deploy('candidate');
      await settleAll(['candidate'], signal);
      const { deployments } = journal.read();
      await inspect(deployments);
      expected.deployments = Object.fromEntries(['guard', 'ingress', 'candidate'].map(role => [role, { ...scope, serviceId: target.services[role], deploymentId: deployments[role] }]));
      return { origin: target.publicOrigin, environment: inventory };
    },
    async restart(role) {
      const { deployments } = readState(); const id = deployments[role];
      if (remote) requireHosted(role === 'guard', 'LIVE_VALIDATION_SANDBOX_OPERATION_FORBIDDEN');
      const deployment = assertOwned((await api.send('deployment', { id })).deployment, role, id);
      assertWorkloadLimits(role, deployment.meta?.serviceManifest?.deploy?.limitOverride);
      await inspect(deployments);
      requireHosted((await api.send('restart', { id })).deploymentRestart === true, 'LIVE_VALIDATION_HOSTED_RESTART_FAILED');
    }
  });
}
