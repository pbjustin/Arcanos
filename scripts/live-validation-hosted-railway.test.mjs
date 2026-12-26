import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { validationHash } from './live-validation-bootstrap.mjs';
import { initializeHostedOperatorDirectory, parseHostedArguments, runHostedLiveValidation, unlockControllerKey, writeHostedReceipt } from './live-validation-hosted-cli.mjs';
import { hostedPlanDigest } from './live-validation-hosted-contract.mjs';
import { exchangeSandboxBatch, filterDeployment, sandboxRequest } from './live-validation-hosted-sandbox.mjs';
import { HOSTED_PROFILES } from './live-validation-hosted-profiles.mjs';
import { createHostedRailwayApi, createRailwayHostedTopology, HOSTED_JOURNAL, HOSTED_RAILWAY_DOCUMENTS, HOSTED_SERVICE_VARIABLES, readHostedJournal } from './live-validation-hosted-railway.mjs';
import { HOSTED_ENVIRONMENT_NAME, HOSTED_LEDGER_PATH, HOSTED_POSTGRES_IMAGE, HOSTED_PROJECT_NAME, HOSTED_SERVICE_BUILDS, HOSTED_SERVICE_NAMES, hostedTargetSha256, validateHostedTarget } from './live-validation-hosted-target.mjs';
import { CANDIDATE_SHA, CONTROLLER_SHA, lessonDefinition, registryOf, scratch } from './live-validation-hosted-testkit.mjs';
import { createHostedControllerKey, readHostedPrivateKey, sealHostedCommand } from './live-validation-hosted-wire.mjs';
import { LIVE_VALIDATION_PRODUCTION_ENVIRONMENT_ID, LIVE_VALIDATION_PROJECT_ID, LIVE_VALIDATION_PROTECTED_RESOURCE_IDS } from './live-validation-target.mjs';
import { HOSTED_ROLE_SETTINGS } from './start-live-validation-hosted.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const HOSTED = path.join(ROOT, 'infra/live-validation/hosted');
const SOURCE_SHA256 = 'e'.repeat(64);
const TOKEN = 'test-project-token-' + 'x'.repeat(30);
const IMAGE = HOSTED_POSTGRES_IMAGE;
const controllerKey = createHostedControllerKey();
const journalKey = readHostedPrivateKey(controllerKey.privateKey);
const refused = (code, field) => ({ code, ...(field ? { field } : {}) });
const target = (change = {}) => ({ version: 'arcanos-hosted-target/v1', repository: 'pbjustin/Arcanos', projectId: randomUUID(), projectName: HOSTED_PROJECT_NAME, environmentId: randomUUID(), environmentName: HOSTED_ENVIRONMENT_NAME,
  services: { guard: randomUUID(), ingress: randomUUID(), candidate: randomUUID(), postgres: randomUUID() }, ledgerVolumeId: randomUUID(), publicOrigin: 'https://validation-ingress-isolated.up.railway.app',
  controllerPublicKey: controllerKey.publicKey, reviewedNotificationRuleIds: [], ...change });

const limitsOf = role => ({ containers: { cpu: role === 'candidate' ? 2 : 1,
  memoryBytes: { guard: 512, ingress: 512, candidate: 2048, postgres: 1024 }[role] * 1024 ** 2 } });
/** What Railway records about one deployment, in the shape that `validatePreviewDeployment` of the pull request previews has seen. An image has no build. */
const manifestOf = role => ({ configFile: null, propertyFileMapping: {}, rootDirectory: null, serviceManifest: {
  ...(role === 'postgres' ? { source: { image: IMAGE } } : { build: { builder: 'DOCKERFILE', dockerfilePath: '/' + HOSTED_SERVICE_BUILDS[role].dockerfilePath, buildCommand: null, buildEnvironment: 'V3', watchPatterns: [] } }),
  deploy: { startCommand: HOSTED_SERVICE_BUILDS[role].startCommand ?? null, restartPolicyType: 'NEVER', restartPolicyMaxRetries: null, preDeployCommand: null, cronSchedule: null, runtime: 'V2', numReplicas: 1,
    limitOverride: limitsOf(role), multiRegionConfig: { 'us-west2': { numReplicas: 1 } } } } });
const MUTATIONS = ['configFile', 'connect', 'variables', 'deploy', 'restart', 'stop', 'cancel'];
/** A Railway environment in memory. It records every document that it receives, and a stopped deployment stays stopped. */
function createRailway(value, { paid = false } = {}) {
  const list = items => ({ pageInfo: { hasNextPage: false }, edges: items.map(node => ({ node })) });
  const calls = []; const deployments = new Map(); const roleOf = id => Object.keys(value.services).find(role => value.services[role] === id);
  const state = { token: { projectId: value.projectId, environmentId: value.environmentId }, rules: [], tcp: [], triggers: [], extraServices: [], broken: {}, silent: [], buildSteps: ['BUILDING', 'DEPLOYING'], commit: CONTROLLER_SHA, manifest: manifestOf,
    project: { id: value.projectId, name: value.projectName, workspaceId: randomUUID(), deletedAt: null, isPublic: false, prDeploys: false, botPrEnvironments: false, environments: list([{ id: value.environmentId, name: value.environmentName }]) },
    environment: { id: value.environmentId, name: value.environmentName, projectId: value.projectId, deletedAt: null, isEphemeral: false },
    services: Object.fromEntries(Object.entries(value.services).map(([role, serviceId]) => [role, { serviceId, serviceName: HOSTED_SERVICE_NAMES[role], environmentId: value.environmentId, deletedAt: null, restartPolicyType: 'NEVER',
      cronSchedule: null, sleepApplication: false, usesConfigAsCode: false, buildCommand: null, dockerfilePath: null, preDeployCommand: null, railwayConfigFile: null, rootDirectory: null, startCommand: null, ...HOSTED_SERVICE_BUILDS[role], source: role === 'postgres' ? { repo: null, image: IMAGE } : { repo: 'pbjustin/Arcanos', image: null },
      domains: { serviceDomains: role === 'ingress' ? [{ domain: new URL(value.publicOrigin).hostname, deletedAt: null }] : [], customDomains: [] } }])),
    limits: Object.fromEntries(Object.keys(value.services).map(role => [role, limitsOf(role)])),
    volumes: [{ volumeId: value.ledgerVolumeId, serviceId: value.services.guard, mountPath: '/data', deletedAt: null }],
    variables: [...Object.entries(HOSTED_SERVICE_VARIABLES).flatMap(([role, names]) => names.filter(name => !name.endsWith('_API_KEY')).map(name => ({ name, serviceId: value.services[role], isSealed: false }))),
      { name: 'RAILWAY_PUBLIC_DOMAIN', serviceId: value.services.ingress, isSealed: false }, ...(paid ? [{ name: 'ARCANOS_VALIDATION_OPENAI_API_KEY', serviceId: value.services.guard, isSealed: true }] : [])], outage: 0 };
  const view = ({ steps: _steps, role, ...deployment }) => ({ ...deployment, meta: { ...(role === 'postgres' ? { image: IMAGE } : deployment.meta), ...state.manifest(role, deployment.status) } });
  const deploy = (role, commitSha) => { const id = randomUUID();
    deployments.set(id, { id, role, projectId: value.projectId, environmentId: value.environmentId, serviceId: value.services[role], status: 'QUEUED', deploymentStopped: false, steps: [...(state.steps?.[role] ?? state.buildSteps)], meta: { commitHash: commitSha ? state.commit : undefined, repo: 'pbjustin/Arcanos' } });
    return id; };
  /** A committed patch takes effect some reads later. A branch makes a trigger, and each new source is deployed, unless the patch says otherwise. */
  const applyPatch = ({ patch, skipDeploys }) => { for (const [id, { source }] of Object.entries(patch.services)) { const role = roleOf(id);
    state.services[role].source = { repo: source.repo ?? null, image: source.image ?? null }; state.triggers = state.triggers.filter(item => item.serviceId !== id);
    if (source.repo && source.branch !== null || state.triggersAnyway === role) state.triggers.push({ id: randomUUID(), serviceId: id });
    if (!skipDeploys || state.deploysAnyway === role) deploy(role, source.commitSha); } };
  const operations = {
    inventory: () => { if (state.patch && (state.patch.reads -= 1) < 0) { applyPatch(state.patch); delete state.patch; } return { projectToken: state.token, project: state.project, environment: { ...state.environment, deploymentTriggers: list(state.triggers), volumeInstances: list(state.volumes), variables: list(state.variables),
      serviceInstances: list([...Object.values(state.services).map(service => { const all = [...deployments.values()].filter(item => item.serviceId === service.serviceId); const own = all.filter(item => item !== state.hidden);
        return { ...service, hasEverDeployed: all.length > 0, latestDeployment: own.length ? view(own.at(-1)) : null, activeDeployments: own.filter(item => item.status === 'SUCCESS').map(view) }; }), ...state.extraServices]) } }; },
    servicePolicy: ({ serviceId }) => ({ tcpProxies: state.tcp, serviceInstanceLimitOverride: state.limits[roleOf(serviceId)] }),
    tcpProxies: () => ({ tcpProxies: state.tcp }), notificationRules: () => state.rules === null ? { errors: [{ message: 'Not Authorized' }] } : { notificationRules: state.rules },
    deployment: ({ id }) => { const item = deployments.get(id); if (!item) return { errors: [{ message: 'not found' }] }; if (item.steps.length) item.status = item.steps.shift(); else if (['BUILDING', 'DEPLOYING', 'QUEUED'].includes(item.status)) item.status = state.outcome?.[item.role] ?? 'SUCCESS'; return { deployment: view(item) }; },
    configFile: ({ serviceId, input }) => { Object.assign(state.services[roleOf(serviceId)], { railwayConfigFile: input.railwayConfigFile, usesConfigAsCode: input.railwayConfigFile !== '' }); return { serviceInstanceUpdate: true }; },
    connect: variables => { state.patch = { ...variables, reads: state.patchReads ?? 1 }; return { environmentPatchCommit: randomUUID() }; },
    variables: () => ({ variableCollectionUpsert: true }), deploy: ({ serviceId, commitSha }) => ({ serviceInstanceDeployV2: deploy(roleOf(serviceId), commitSha) }),
    restart: () => ({ deploymentRestart: true }), stop: ({ id }) => { if (!state.unstoppable) deployments.get(id).deploymentStopped = true; return { deploymentStop: true }; }, cancel: ({ id }) => { Object.assign(deployments.get(id), { status: 'REMOVED', steps: [] }); return { deploymentCancel: true }; }
  };
  const fetchImplementation = async (url, init) => {
    const { query, variables } = JSON.parse(init.body);
    const name = Object.keys(HOSTED_RAILWAY_DOCUMENTS).find(key => HOSTED_RAILWAY_DOCUMENTS[key] === query);
    calls.push({ name, variables, url, headers: init.headers, redirect: init.redirect });
    if (state.silent.includes(name)) throw new TypeError('fetch failed');
    if (state.internalErrors > 0 && !MUTATIONS.includes(name)) { state.internalErrors -= 1; return Response.json({ data: null, errors: [{ message: 'Problem processing request', extensions: { code: 'INTERNAL_SERVER_ERROR' } }] }); }
    if (state.outage > 0) { state.outage -= 1; return state.outage % 2 ? new Response('busy', { status: 502 }) : Promise.reject(new TypeError('fetch failed')); }
    const failure = state.broken[name];
    const result = operations[name](variables);
    if (failure) { delete state.broken[name]; throw new Error(failure); }
    return Response.json(result.errors ? { data: null, ...result } : { data: result });
  };
  return { state, calls, deployments, api: createHostedRailwayApi({ token: TOKEN, fetchImplementation, sleep: async () => {} }),
    mutations: () => calls.filter(call => MUTATIONS.includes(call.name)) };
}
function setup(t, { value = target(), paid = false, profile = HOSTED_PROFILES.get('core-daemon-foundation'), directory = scratch(t), railway = createRailway(value, { paid }), ...change } = {}) {
  let time = 0; // Waiting takes no time in a test.
  const topology = createRailwayHostedTopology({ api: railway.api, target: validateHostedTarget(value), profile, controllerSha: CONTROLLER_SHA, sourceSha256: SOURCE_SHA256, candidateSha: CANDIDATE_SHA,
    privateKey: journalKey, prNumber: 1637,
    credential: paid ? 'sealed' : 'absent', directory, sleep: async (ms, _value, { signal } = {}) => { signal?.throwIfAborted(); time += ms; }, now: () => time, ...change });
  return { value, railway, topology, directory, pass: ms => { time += ms; }, roleOf: id => Object.keys(value.services).find(role => value.services[role] === id) };
}
/** For the command line, which creates its own topology. Waiting takes no time here either. */
const createUntimedTopology = options => { let time = 0; return createRailwayHostedTopology({ ...options, sleep: async ms => { time += ms; }, now: () => time }); };

/** Load a private copy with a random test inventory pin. The real target identifiers stay outside the repository. */
async function sandboxFixture(t, rehearsal = 'normal', service = false) {
  const { privateKey, publicKey } = createHostedControllerKey();
  const value = target({ controllerPublicKey: publicKey });
  const { projectId, environmentId, services, ledgerVolumeId, publicOrigin } = value;
  const sandboxId = randomUUID(); const workspaceId = randomUUID();
  const pin = validationHash({ projectId, environmentId, services, ledgerVolumeId, publicOrigin, workspaceId });
  const railwayModule = new URL('./live-validation-hosted-railway.mjs?' + pin, import.meta.url).href;
  const sandboxModule = new URL('./live-validation-hosted-sandbox.mjs?' + pin, import.meta.url).href;
  const operatorModule = new URL('./live-validation-hosted-operator.mjs?' + pin, import.meta.url).href;
  const hooks = registerHooks({
    resolve(specifier, context, next) {
      if (context.parentURL === operatorModule && specifier === './live-validation-hosted-sandbox.mjs') return next(sandboxModule, context);
      return next([sandboxModule, operatorModule].includes(context.parentURL) && specifier === './live-validation-hosted-railway.mjs' ? railwayModule : specifier, context);
    },
    load(url, context, next) {
      if (url !== railwayModule) return next(url, context);
      const source = readFileSync(new URL(url), 'utf8').replace(/const SANDBOX_RESOURCES = '[a-f0-9]{64}'/u, "const SANDBOX_RESOURCES = '" + pin + "'");
      return { source, format: 'module', shortCircuit: true };
    }
  });
  let createTopology; let createSession; let operator;
  try {
    const adapter = await import(railwayModule);
    createTopology = service ? adapter.createHostedServiceOperator : adapter.createHostedSandboxOperator;
    ({ createSandboxOperatorSession: createSession } = await import(sandboxModule));
    if (service) operator = await import(operatorModule);
  } finally { hooks.deregister(); }
  const railway = createRailway(value); railway.state.project.workspaceId = workspaceId;
  const sandbox = { id: sandboxId, environmentId, status: 'RUNNING', networkIsolation: 'ISOLATED', privateDomain: null, domains: [], destroyAfterIdleMinutes: 15 };
  const profile = HOSTED_PROFILES.get('core-daemon-foundation'); const profileSha256 = HOSTED_PROFILES.digest(profile.id);
  const pr = { prNumber: 10, commitSha: CANDIDATE_SHA, baseSha: 'b'.repeat(40), treeSha: 'd'.repeat(40) };
  const controller = { serviceId: randomUUID(), deploymentId: randomUUID(), controllerSha: CONTROLLER_SHA };
  const binding = service ? { controller } : { sandboxId };
  if (service) {
    const dockerfilePath = 'infra/live-validation/hosted/controller.Dockerfile';
    const meta = manifestOf('guard');
    Object.assign(meta, { repo: value.repository, commitHash: CONTROLLER_SHA });
    Object.assign(meta.serviceManifest.build, { dockerfilePath });
    meta.serviceManifest.deploy.limitOverride = { containers: { cpu: 1, memoryBytes: 1_000_000_000 } };
    const deployment = { id: controller.deploymentId, serviceId: controller.serviceId, projectId, environmentId, status: 'SUCCESS', deploymentStopped: false, meta };
    railway.state.extraServices.push({ ...structuredClone(railway.state.services.guard), serviceId: controller.serviceId, serviceName: 'validation-controller',
      dockerfilePath, railwayConfigFile: '', activeDeployments: [deployment], latestDeployment: deployment });
    railway.state.variables.push({ serviceId: controller.serviceId, name: 'ARCANOS_VALIDATION_OPERATOR_SESSION', isSealed: false });
  }
  const spec = { target: value, ...binding, workspaceId, controllerSha: CONTROLLER_SHA, profile, profileSha256, pr, rehearsal, attempt: 1, directory: scratch(t) };
  const planSha256 = hostedPlanDigest({ ...spec, targetSha256: hostedTargetSha256(value), stage: { mode: 'rehearsal', rehearsal },
    clientScope: { clientScope: profile.rehearsalDriver, ...binding, workspaceId } });
  const sign = (action, variables, now) => sealHostedCommand(readHostedPrivateKey(privateKey), 'railway', { detail: { action, variables, planSha256 }, now });
  const request = async (query, variables) => {
    const name = Object.keys(HOSTED_RAILWAY_DOCUMENTS).find(key => HOSTED_RAILWAY_DOCUMENTS[key] === query);
    if (name !== (service ? 'controllerInventory' : 'sandboxInventory')) return railway.api.send(name, variables);
    const { project, environment } = await railway.api.send('inventory', variables);
    return service ? { project, environment } : { project, environment, sandbox };
  };
  const session = change => createSession({ ...spec, planSha256, request, ...change });
  const plan = { planSha256, rehearsal, attempt: 1, controller, mode: 'rehearsal', maxSpendMicroUsd: 0 };
  const open = change => createTopology({ ...spec, sourceSha256: SOURCE_SHA256, candidateSha: CANDIDATE_SHA, credential: 'absent',
    privateKey: readHostedPrivateKey(privateKey), prNumber: pr.prNumber,
    sleep: async () => {}, request: service ? operator.openControllerSession({ ...spec, request, plan, checkActive: () => {}, privateKey: readHostedPrivateKey(privateKey) }) : async (action, variables) => {
      const result = await session()(sign(action, variables));
      if (result.failed) throw Object.assign(new Error(), { code: result.code });
      return result.data;
    }, ...change });
  return { value, sandbox, railway, open, sign, session, planSha256, privateKey: readHostedPrivateKey(privateKey), operator, spec, plan, request };
}

test('a private controller checks itself before deploying, owns only the four roles and cannot restart itself', async t => {
  const { open, spec, railway, sign, session } = await sandboxFixture(t, 'interrupted', true);
  const topology = open(); const started = await topology.start();
  assert.deepEqual(started.environment.controller, spec.controller);
  assert.equal(railway.calls.filter(c => c.name === 'tcpProxies' && c.variables.serviceId === spec.controller.serviceId).length, 2);
  for (const op of ['restart', 'stop', 'cancel']) await assert.rejects(session()(sign(op, { id: spec.controller.deploymentId })));
  await assert.rejects(session()(sign('deploy', { environmentId: spec.target.environmentId, serviceId: spec.controller.serviceId, commitSha: CONTROLLER_SHA })));
  await topology.restart('guard');
  assert.deepEqual(await topology.stop(), { status: 'PASS', stopped: ['guard', 'ingress', 'postgres', 'candidate'], failures: [] });
  assert.ok(railway.state.extraServices[0].activeDeployments[0].deploymentStopped === false);
  assert.equal(railway.deployments.size, 4);
});

test('the service-specific inventory keeps every default denial and rejects an extra or exposed controller', async t => {
  const f = await sandboxFixture(t, 'normal', true); const { spec, railway, open } = f;
  const service = structuredClone(railway.state.extraServices[0]);
  const base = structuredClone(railway.state.variables);
  await assert.rejects(setup(t, { value: f.value, railway }).topology.inspect({}), refused('LIVE_VALIDATION_INVENTORY_SERVICES_INVALID'));
  for (const change of [
    item => { item.serviceName = 'other'; }, item => { item.domains.customDomains = [{ domain: 'example.test' }]; },
    item => { item.startCommand = 'unexpected'; }, item => { item.usesConfigAsCode = true; },
    item => { item.latestDeployment.id = randomUUID(); }, item => { item.activeDeployments[0].meta.commitHash = CANDIDATE_SHA; },
    item => { item.activeDeployments[0].meta.serviceManifest.deploy.limitOverride.containers.cpu = 2; },
    item => { item.activeDeployments.push(item.latestDeployment); }, item => { item.activeDeployments[0].deploymentStopped = true; },
    item => { item.activeDeployments[0].meta.serviceManifest.build.dockerfilePath = 'Dockerfile'; },
    item => { railway.state.extraServices.push({ ...item, serviceId: randomUUID() }); },
    item => { railway.state.variables.push({ serviceId: item.serviceId, name: 'OPENAI_API_KEY', isSealed: true }); },
    () => { railway.state.rules = null; }, () => { railway.state.tcp = [{ id: randomUUID() }]; },
    () => { railway.state.triggers = [{ id: randomUUID() }]; }, () => { railway.state.variables.push({ serviceId: null, name: 'shared' }); }
  ]) {
    Object.assign(railway.state, { extraServices: [structuredClone(service)], variables: structuredClone(base), rules: [], tcp: [], triggers: [] });
    change(railway.state.extraServices[0]);
    await assert.rejects(open().start(), { name: 'HostedContractError' });
  }
  assert.throws(() => open({ credential: 'sealed' }));
  assert.throws(() => open({ controller: { ...spec.controller, serviceId: f.value.services.guard } }));
  assert.throws(() => f.session({ controller: { ...spec.controller, deploymentId: randomUUID() } }));
  assert.deepEqual(railway.mutations(), []);
});

test('a lost bind acknowledgement is reconciled before cleanup, with no replay or adoption of an unrelated binding', async t => {
  for (const mode of ['success', 'lost', 'foreign', 'expired']) {
    const { spec, railway, request, operator } = await sandboxFixture(t, 'normal', true);
    const state = railway.state; const patches = [];
    state.variables = state.variables.filter(item => !/_CONTROLLER_PUBLIC_KEY$|_CANDIDATE_SHA$|_PROFILE$/u.test(item.name));
    const baseline = state.variables.map(v => v.serviceId + v.name).sort();
    const binding = operator.controllerBindings({ ...spec, sleep: async () => {}, checkActive: () => assert.notEqual(mode, 'expired'),
      request: async (query, variables) => {
        if (query !== HOSTED_RAILWAY_DOCUMENTS.connect) return request(query, variables);
        assert.equal(variables.skipDeploys, true);
        assert.equal(variables.environmentId, spec.target.environmentId);
        patches.push(variables.patch.services);
        for (const [serviceId, change] of Object.entries(variables.patch.services)) {
          if (change.source) assert.deepEqual(change.source, { repo: 'pbjustin/Arcanos', branch: null, commitSha: CONTROLLER_SHA });
          for (const [name, setting] of Object.entries(change.variables)) {
            if (mode === 'foreign' && name.startsWith('VALIDATION_BIND_')) continue;
            state.variables = state.variables.filter(item => !(item.name === name && item.serviceId === serviceId));
            if (setting) state.variables.push({ name, serviceId, isSealed: false });
          }
        }
        if (patches.length === 1 && mode !== 'success') throw new Error('acknowledgement lost');
        return { environmentPatchCommit: 'accepted' };
      } });
    if (mode === 'success') await binding.bind(); else await assert.rejects(binding.bind());
    // Workload drift must not strand the controller binding or the temporary database password.
    state.silent.push('servicePolicy');
    if (mode === 'foreign') {
      await assert.rejects(binding.release(), refused('LIVE_VALIDATION_CONTROLLER_BINDING_FAILED'));
      assert.equal(patches.length, 1);
    } else {
      assert.equal(await binding.release(), mode !== 'expired');
      assert.equal(patches.length, mode === 'expired' ? 0 : 3);
      assert.deepEqual(state.variables.map(v => v.serviceId + v.name).sort(), baseline);
      if (mode !== 'expired') assert.match(patches[2][spec.target.services.postgres].variables.POSTGRES_PASSWORD.generator, /secret\(48/u);
    }
  }
});

function controllerInput({ spec, value }) {
  const { controller, pr, workspaceId, profile, profileSha256 } = spec;
  return { pr, workspaceId, controllerPr: 22, controllerSha: CONTROLLER_SHA, serviceId: controller.serviceId,
    profileId: profile.id, profileSha256, mode: 'run', expiresAtMs: Date.now() + 300_000, target: { ...value, controllerPublicKey: null } };
}

function readSession({ operator, spec }, input, env = {}) {
  return operator.readControllerSession({ RAILWAY_GIT_COMMIT_SHA: CONTROLLER_SHA,
    RAILWAY_SERVICE_ID: spec.controller.serviceId, RAILWAY_DEPLOYMENT_ID: spec.controller.deploymentId,
    RAILWAY_PROJECT_ID: spec.target.projectId, RAILWAY_ENVIRONMENT_ID: spec.target.environmentId, RAILWAY_SERVICE_NAME: 'validation-controller',
    ARCANOS_VALIDATION_OPERATOR_SESSION: Buffer.from(JSON.stringify(input)).toString('base64url'), ...env }, CONTROLLER_SHA);
}

/** Exercise the private operator and signed receipt export without invoking any service. */
function simulatedRuns({ spec, plan, privateKey }, pr, onRun) {
  const plans = ['normal', 'maximum', 'interrupted'].map(rehearsal => ({ ...plan, rehearsal,
    planSha256: hostedPlanDigest({ ...spec, pr, targetSha256: hostedTargetSha256(spec.target), stage: { mode: 'rehearsal', rehearsal },
      clientScope: { clientScope: spec.profile.rehearsalDriver, controller: spec.controller, workspaceId: spec.workspaceId } }) }));
  const run = async args => {
    if (args.includes('--plan-only')) return { report: { plans, code: 'LIVE_VALIDATION_PLAN_READY', controllerRevision: CONTROLLER_SHA,
      baseSha: pr.baseSha, treeSha: pr.treeSha, commitSha: pr.commitSha, profile: { sha256: spec.profileSha256 }, missing: [], executions: [] } };
    const { rehearsal, planSha256 } = plans.find(item => args.includes(item.planSha256));
    const dir = path.join(args.at(-1), 'railway-' + rehearsal + '-1');
    mkdirSync(dir, { recursive: true });
    const receipt = { headAfterRun: 'CURRENT', cleanup: { status: 'PASS' }, environment: { controller: spec.controller }, planSha256,
      status: 'PASS', scope: 'RAILWAY_PROVIDER_FREE_PYTHON_TRANSPORT', paidProviderRequests: 0 };
    writeHostedReceipt(dir, receipt, privateKey);
    onRun(rehearsal);
    return { report: { executions: [{ status: 'PASS', receipt }] } };
  };
  return { plans, run };
}

test('no pairing or dispatch before a fresh, exact, provider-free session on the private service', async t => {
  const f = await sandboxFixture(t, 'normal', true);
  const { operator, spec } = f;
  const input = controllerInput(f);
  const read = (change = {}, env = {}) => readSession(f, { ...input, ...change }, env);
  assert.deepEqual(read().controller, spec.controller);
  for (const change of [{ mode: 'paid' }, { expiresAtMs: Date.now() - 1 }, { expiresAtMs: Date.now() + 3_600_000 },
    { workspaceId: randomUUID() }, { serviceId: spec.target.services.candidate }, { controllerSha: CANDIDATE_SHA },
    { target: { ...input.target, projectId: LIVE_VALIDATION_PROJECT_ID } }, { profileSha256: '0'.repeat(64) }, { unrecognized: true }]) assert.throws(() => read(change));
  for (const name of ['GITHUB_ACTIONS', 'DATABASE_URL', 'RAILWAY_TOKEN', 'ANTHROPIC_API_KEY', 'OPENAI_API_KEY', 'RAILWAY_SANDBOX_ID',
    'RAILWAY_VOLUME_ID', 'RAILWAY_PUBLIC_DOMAIN', 'ARCANOS_VALIDATION_CONTROLLER_PUBLIC_KEY']) assert.throws(() => read({}, { [name]: 'present' }));
  const events = []; const active = new AbortController();
  const session = read(); const jobs = [];
  const github = { async get(route) {
    const guard = route.endsWith('/22'); const repo = { full_name: spec.target.repository };
    return { state: 'open', draft: true, labels: [], head: { repo, sha: guard ? CONTROLLER_SHA : CANDIDATE_SHA }, base: { ref: 'main', repo, sha: spec.pr.baseSha } };
  } };
  const { plans, run } = simulatedRuns(f, spec.pr, rehearsal => { jobs.push(rehearsal); if (rehearsal === 'normal') active.abort(); });
  const actions = []; const opts = { session, github, operatorDirectory: spec.directory, target: spec.target, run, signal: active.signal,
    emit: value => events.push(value), authenticate: async () => actions.push('login'), bindings: () => ({
      bind: async () => actions.push('bind'), release: async () => actions.push('release') }) };
  for (const change of [{ draft: false }, { state: 'closed' }, { labels: [{ name: 'railway-preview' }] }]) {
    await assert.rejects(operator.runControllerSet({ ...opts, github: { async get(route) {
      assert.equal(route, '/repos/pbjustin/Arcanos/pulls/' + input.controllerPr);
      return { ...await github.get(route), ...change };
    } } }), refused('LIVE_VALIDATION_PR_HEAD_GATE_FAILED'));
  }
  await operator.runControllerSet({ ...opts, session: { ...session, mode: 'preflight' } });
  assert.deepEqual(actions, []);
  await assert.rejects(operator.runControllerSet(opts), refused('LIVE_VALIDATION_CONTROLLER_EXPIRED'));
  assert.deepEqual(jobs, ['normal']);
  assert.deepEqual(actions, ['login', 'bind', 'release']);
  const parts = events.filter(e => e.step === 'RECEIPT');
  const payload = JSON.parse(gunzipSync(Buffer.from(parts.map(p => p.chunk).join(''), 'base64')));
  assert.equal(JSON.parse(payload.bytes).planSha256, plans[0].planSha256);
  assert.equal(payload.seal.message.sha256, parts[0].sha256);
  const send = operator.openControllerSession({ ...spec, plan: f.plan, request: f.request, privateKey: f.privateKey, checkActive: () => active.signal.throwIfAborted() });
  for (const op of ['restart', 'variables', 'deploy']) await assert.rejects(send(op, {}), { name: 'AbortError' });
  assert.equal(f.railway.mutations().length, 0);
});

test('a merged controller must be pinned to protected main and the open candidate base at every gate', async t => {
  const f = await sandboxFixture(t, 'normal', true);
  const { operator, spec } = f;
  const { controllerPr, ...rest } = controllerInput(f);
  const pr = { ...spec.pr, baseSha: CONTROLLER_SHA };
  const input = { ...rest, pr, controllerRef: 'refs/heads/main' };
  const session = readSession(f, input);
  for (const change of [{ controllerPr }, { controllerRef: undefined }, { controllerRef: null }, { controllerRef: 'main' },
    { controllerRef: 'refs/heads/feature' }, { pr: spec.pr }, { pr: { ...pr, commitSha: CONTROLLER_SHA } }]) {
    assert.throws(() => readSession(f, { ...input, ...change }), refused('LIVE_VALIDATION_CONTROLLER_IDENTITY_INVALID'));
  }

  const repo = { full_name: spec.target.repository };
  const main = { name: 'main', protected: true, commit: { sha: CONTROLLER_SHA } };
  const pull = { state: 'open', head: { repo, sha: pr.commitSha }, base: { repo, ref: 'main', sha: pr.baseSha } };
  const actions = []; let branch = main; let candidate = pull;
  const github = { async get(route) {
    if (route === '/repos/pbjustin/Arcanos/branches/main') return branch;
    assert.equal(route, '/repos/pbjustin/Arcanos/pulls/' + pr.prNumber);
    return candidate;
  } };
  const { run } = simulatedRuns(f, pr, rehearsal => actions.push(rehearsal));
  const opts = { session, github, operatorDirectory: spec.directory, target: spec.target, run, signal: new AbortController().signal,
    emit: () => {}, authenticate: async () => actions.push('login'), bindings: () => ({
      bind: async () => actions.push('bind'), release: async () => actions.push('release') }) };
  const denied = refused('LIVE_VALIDATION_PR_HEAD_GATE_FAILED');
  const moved = { ...main, commit: { sha: spec.pr.baseSha } };
  for (branch of [moved, { ...main, name: 'other' }, { ...main, protected: false }, {}]) {
    await assert.rejects(operator.runControllerSet(opts), denied);
  }
  branch = main;
  for (candidate of [{ ...pull, state: 'closed' }, { ...pull, base: { ...pull.base, sha: spec.pr.baseSha } },
    { ...pull, head: { ...pull.head, repo: { full_name: 'someone/Arcanos' } } }, { ...pull, head: { repo, sha: CONTROLLER_SHA } }]) {
    await assert.rejects(operator.runControllerSet(opts), denied);
  }
  candidate = pull;
  await operator.runControllerSet({ ...opts, session: { ...session, mode: 'preflight' } });
  assert.deepEqual(actions, []);
  await assert.rejects(operator.runControllerSet({ ...opts, authenticate: async () => { branch = moved; } }), denied);
  assert.deepEqual(actions, []);
  branch = main;
  const drift = simulatedRuns(f, pr, rehearsal => { actions.push(rehearsal); branch = moved; });
  await assert.rejects(operator.runControllerSet({ ...opts, run: drift.run }), denied);
  assert.deepEqual(actions.splice(0), ['login', 'bind', 'normal', 'release']);
  branch = main;
  await operator.runControllerSet({ ...opts, operatorDirectory: scratch(t) });
  assert.deepEqual(actions, ['login', 'bind', 'normal', 'maximum', 'interrupted', 'release']);
  assert.deepEqual(f.railway.mutations(), []);
});

test('login output is restricted to the public Railway verification link, and failed logout never reports success', async t => {
  const { operator } = await sandboxFixture(t, 'normal', true);
  const url = 'https://railway.com/cli/device?user_code=ABCD-1234';
  const rendered = link => '  ' + link + '\n  code:\n    ABCD-1234\n signed in as PRIVATE_VALUE';
  assert.equal(operator.activationUrl(rendered(url)), url);
  for (const bad of [url + '&access_token=PRIVATE_VALUE', url.replace('railway.com', 'other.test'), url.replace('user_code', 'device_code'),
    url.replace('ABCD', 'XXXX'), 'https://railway.com.evil.test?code=ABCD-1234']) assert.equal(operator.activationUrl(rendered(bad)), undefined);
  const removed = [];
  assert.throws(() => operator.clearControllerHome('temporary', true, () => { throw new Error('not signed out'); }, dir => removed.push(dir)),
    refused('LIVE_VALIDATION_CONTROLLER_LOGOUT_UNVERIFIED'));
  assert.deepEqual(removed, ['temporary']);
});

test('the sandbox adapter deploys through signed steps, restarts its own guard once and stops only its deployments', async t => {
  const { sandbox, railway, open, session, sign } = await sandboxFixture(t, 'interrupted');
  const topology = open();
  await assert.rejects(topology.connect(), refused('LIVE_VALIDATION_SANDBOX_OPERATION_FORBIDDEN'));
  assert.equal((await topology.start()).environment.sandboxId, sandbox.id);
  await assert.rejects(topology.restart('candidate'));
  await topology.restart('guard');
  await assert.rejects(topology.restart('guard'));
  await assert.rejects(session()(sign('stop', { id: randomUUID() })));
  assert.equal(railway.mutations().filter(call => call.name === 'restart').length, 1);
  assert.equal((await topology.stop()).status, 'PASS');
  assert.equal(railway.deployments.size, 4);
  assert.ok([...railway.deployments.values()].every(item => item.deploymentStopped));
});

test('neither the sandbox nor its OAuth operator can select an unreviewed resource, credential, profile, source or operation', async t => {
  const { sandbox, value, railway, open, sign, session } = await sandboxFixture(t);
  const { services, environmentId } = value;
  for (const change of [{ target: target() }, { target: { ...value, ledgerVolumeId: randomUUID() } }, { workspaceId: randomUUID() },
    { target: { ...value, services: { ...services, candidate: randomUUID() } } }, { target: { ...value, reviewedNotificationRuleIds: [randomUUID()] } }]) {
    assert.throws(() => open(change)); assert.throws(() => session(change));
  }
  assert.throws(() => open({ credential: 'sealed' }));
  for (const change of [{ attempt: 2 }, { controllerSha: CANDIDATE_SHA }, { sandboxId: randomUUID() }, { rehearsal: 'paid' }]) assert.throws(() => session(change));
  for (const change of [{ domains: [{ port: 80 }] }, { privateDomain: 'other' }, { networkIsolation: 'PROJECT' }, { status: 'STOPPED' }, { destroyAfterIdleMinutes: 60 }]) {
    const prior = { ...sandbox }; Object.assign(sandbox, change);
    await assert.rejects(open().inspect({}), refused('LIVE_VALIDATION_SANDBOX_SCOPE_INVALID')); Object.assign(sandbox, prior);
  }
  const deploy = { serviceId: services.guard, environmentId, commitSha: CONTROLLER_SHA };
  for (const change of [{ serviceId: randomUUID() }, { environmentId: randomUUID() }, { extra: true }]) {
    await assert.rejects(session()(sign('servicePolicy', { serviceId: services.guard, environmentId, ...change })));
  }
  railway.state.limits.guard.containers.extra = 'PRIVATE_VALUE';
  const policy = await session()(sign('servicePolicy', { serviceId: services.guard, environmentId }));
  assert.deepEqual(policy.data, { tcpProxies: [], serviceInstanceLimitOverride: limitsOf('guard') });
  for (const message of [sign('deploy', { ...deploy, commitSha: CANDIDATE_SHA }), sign('deploy', { ...deploy, serviceId: randomUUID() }),
    sign('deploy', deploy, Date.now() - 40_000), sign('variables', { input: { variables: { EXTRA: 'x' } } }), sign('connect', {}), sign('restart', { id: randomUUID() })]) {
    await assert.rejects(session()(message));
  }
  const forged = sign('deploy', deploy); forged.message.detail.action = 'stop';
  await assert.rejects(session()(forged), refused('LIVE_VALIDATION_HOSTED_SIGNATURE_INVALID'));
  railway.state.rules = null;
  await assert.rejects(open().inspect({}), refused('LIVE_VALIDATION_RAILWAY_ACCESS_DENIED'));
  railway.state.rules = [];
  railway.state.variables.push({ name: 'ARCANOS_VALIDATION_OPENAI_API_KEY', serviceId: services.guard, isSealed: true });
  await assert.rejects(open().start(), refused('LIVE_VALIDATION_HOSTED_CREDENTIAL_PRESENT'));
  assert.deepEqual(railway.mutations(), []);
  const args = ['--pr', '10', '--target', 'railway', '--profile', 'core-daemon-foundation', '--commit-sha', CANDIDATE_SHA,
    '--operator-dir', scratch(t), '--controller-sandbox', sandbox.id, '--operator-workspace', railway.state.project.workspaceId];
  assert.throws(() => parseHostedArguments(args));
  assert.throws(() => parseHostedArguments([...args, '--remote-python', '--max-spend-micro-usd', '1']));
  assert.equal(parseHostedArguments([...args, '--remote-python']).sandboxId, sandbox.id);
});

test('only the exact inactive Railway file index with empty file manifest and reviewed effective settings is usable in a sandbox', async t => {
  const indexed = (role, change) => {
    const meta = manifestOf(role);
    if (role === 'postgres') return meta;
    meta.propertyFileMapping = Object.fromEntries(['build.builder', 'build.buildCommand', 'build.cache', 'build.env', 'deploy.startCommand',
      'deploy.healthcheckPath', 'deploy.healthcheckTimeout', 'deploy.drainingSeconds', 'deploy.restartPolicyType', 'deploy.restartPolicyMaxRetries',
      'deploy.env'].map(key => [key, '$.' + key]));
    meta.fileServiceManifest = {};
    meta.serviceManifest.build.dockerfilePath = HOSTED_SERVICE_BUILDS[role].dockerfilePath;
    Object.assign(meta.serviceManifest.deploy, { healthcheckPath: '/healthz', healthcheckTimeout: role === 'candidate' ? 300 : 120, drainingSeconds: 10 });
    if (role === 'guard') change?.(meta);
    const item = { meta }; filterDeployment(item);
    assert.doesNotMatch(JSON.stringify(item), /PRIVATE_VALUE/u);
    return item.meta;
  };
  const good = await sandboxFixture(t); good.railway.state.manifest = role => indexed(role);
  const topology = good.open(); await topology.start();
  assert.equal((await topology.stop()).status, 'PASS');
  const token = setup(t); token.railway.state.manifest = role => indexed(role);
  const denied = refused('LIVE_VALIDATION_HOSTED_CONFIG_FILE_ACTIVE', 'guard');
  await assert.rejects(token.topology.start(), denied);
  for (const change of [
    m => { m.configFile = '/railway.json'; }, m => { delete m.fileServiceManifest; },
    m => { m.fileServiceManifest = { deploy: { env: { key: 'PRIVATE_VALUE' } } }; },
    m => { m.propertyFileMapping['build.builder'] = '$.other'; }, m => { delete m.propertyFileMapping['deploy.env']; },
    m => { m.serviceManifest.deploy.env = { x: 'PRIVATE_VALUE' }; }, m => { m.serviceManifest.build.cache = {}; },
    m => { m.serviceManifest.build.builder = 'RAILPACK'; }, m => { m.serviceManifest.deploy.healthcheckPath = '/readyz'; },
    m => { m.serviceManifest.deploy.startCommand = 'npm start'; }, m => { m.serviceManifest.deploy.restartPolicyType = 'ON_FAILURE'; }
  ]) {
    const bad = await sandboxFixture(t); bad.railway.state.manifest = role => indexed(role, change);
    await assert.rejects(bad.open().start(), denied);
  }
});

test('an operator batch consumes a signed request once and a lost reply cannot cause re-dispatch', async t => {
  const { value, railway, session, planSha256, privateKey, sign } = await sandboxFixture(t);
  const directory = scratch(t); const send = sandboxRequest({ directory, privateKey, planSha256, timeoutMs: 2000 });
  const variables = { environmentId: value.environmentId, serviceId: value.services.guard, commitSha: CONTROLLER_SHA };
  const work = send('deploy', variables);
  const { requests } = await exchangeSandboxBatch(directory, []);
  assert.equal(requests.length, 1);
  assert.deepEqual((await exchangeSandboxBatch(directory, [], 1)).requests, []);
  const answer = await session()(requests[0]);
  await assert.rejects(session()(requests[0]));
  await assert.rejects(session()(sign('deploy', variables)));
  await assert.rejects(session()(sign('restart', { id: answer.data.serviceInstanceDeployV2 })));
  await exchangeSandboxBatch(directory, [answer], 0);
  await assert.rejects(exchangeSandboxBatch(directory, [answer], 0));
  assert.deepEqual(await work, answer.data); assert.equal(railway.deployments.size, 1);
  await assert.rejects(sandboxRequest({ directory: scratch(t), privateKey, planSha256, timeoutMs: 0 })('sandboxInventory', {}),
    refused('LIVE_VALIDATION_RAILWAY_METADATA_UNAVAILABLE'));
});

test('a target names the isolated project only, and no protected or production resource', () => {
  const value = target();
  assert.equal(validateHostedTarget(value).projectId, value.projectId);
  assert.match(hostedTargetSha256(validateHostedTarget(value)), /^[a-f0-9]{64}$/u);
  assert.throws(() => validateHostedTarget(JSON.parse(readFileSync(path.join(HOSTED, 'target.example.json'), 'utf8'))), refused('LIVE_VALIDATION_TARGET_INVALID'), 'the example has to be filled in');
  for (const id of [LIVE_VALIDATION_PROJECT_ID, LIVE_VALIDATION_PRODUCTION_ENVIRONMENT_ID, ...LIVE_VALIDATION_PROTECTED_RESOURCE_IDS]) {
    for (const change of [{ projectId: id }, { environmentId: id }, { ledgerVolumeId: id }, { services: { ...value.services, guard: id } }]) assert.throws(() => validateHostedTarget(target(change)), refused('LIVE_VALIDATION_TARGET_PROTECTED'));
  }
  for (const change of [{ projectName: 'Arcanos' }, { environmentName: 'production' }, { repository: 'x/y' }, { version: 'v2' }, { note: 1 }, { projectId: 'x' }, { projectId: value.environmentId, environmentId: value.environmentId }, { services: { ...value.services, worker: randomUUID() } }]) {
    assert.throws(() => validateHostedTarget(target(change)), refused('LIVE_VALIDATION_TARGET_INVALID'), JSON.stringify(change));
  }
  for (const publicOrigin of ['http://validation.up.railway.app', 'https://acranos-production.up.railway.app', 'https://arcanos-worker-production.up.railway.app', 'https://localhost', 'https://a.railway.internal', 'https://validation.up.railway.app/path', 'https://10.0.0.1']) {
    assert.throws(() => validateHostedTarget(target({ publicOrigin })), refused('LIVE_VALIDATION_PUBLIC_TARGET_INVALID'), publicOrigin);
  }
  assert.throws(() => validateHostedTarget(target({ controllerPublicKey: 'AAAA' })), refused('LIVE_VALIDATION_HOSTED_CONTROLLER_KEY_INVALID'));
  for (const reviewedNotificationRuleIds of [null, [], [randomUUID()]]) assert.deepEqual(validateHostedTarget(target({ reviewedNotificationRuleIds })).reviewedNotificationRuleIds, reviewedNotificationRuleIds);
  assert.equal(JSON.parse(readFileSync(path.join(HOSTED, 'target.example.json'), 'utf8')).reviewedNotificationRuleIds, null, 'nobody has looked at the rules of an example');
  for (const reviewedNotificationRuleIds of [undefined, 'all', ['x'], [value.projectId, value.projectId]]) assert.throws(() => validateHostedTarget(target({ reviewedNotificationRuleIds })), refused('LIVE_VALIDATION_TARGET_INVALID'));
});

test('a run deploys the reviewed commit in order, waits for each service and stops exactly what it started', async t => {
  const { value, railway, topology, directory, roleOf } = setup(t);
  assert.deepEqual(await topology.start(), { origin: value.publicOrigin, environment: { services: 4, sealedProviderKey: false, everDeployed: [], webhooks: 'NONE', unreviewedNotificationRuleIds: [] } });
  const deploys = railway.calls.filter(call => call.name === 'deploy').map(call => [roleOf(call.variables.serviceId), call.variables.commitSha]);
  assert.deepEqual(deploys, [['guard', CONTROLLER_SHA], ['ingress', CONTROLLER_SHA], ['postgres', undefined], ['candidate', CONTROLLER_SHA]]);
  const [{ variables: { input } }] = railway.calls.filter(call => call.name === 'variables');
  assert.deepEqual(input, { projectId: value.projectId, environmentId: value.environmentId, serviceId: value.services.candidate, replace: false, skipDeploys: true,
    variables: { ARCANOS_VALIDATION_CANDIDATE_SHA: CANDIDATE_SHA, ARCANOS_VALIDATION_PROFILE: 'core-daemon-foundation' } });
  assert.deepEqual(Object.keys(topology.expected.deployments), ['guard', 'ingress', 'candidate']);
  assert.equal(topology.expected.deployments.guard.deploymentId, [...railway.deployments.values()].find(item => item.role === 'guard').id);
  await topology.restart('guard');
  assert.equal(railway.calls.at(-1).variables.id, topology.expected.deployments.guard.deploymentId);
  assert.deepEqual(await topology.stop(), { status: 'PASS', stopped: ['guard', 'ingress', 'postgres', 'candidate'], failures: [] });
  assert.ok([...railway.deployments.values()].every(item => item.deploymentStopped));
  assert.deepEqual((await topology.stop()).status, 'PASS', 'a second cleanup changes nothing');
  // The token is only in its header, and the journal holds identifiers only.
  assert.ok(railway.calls.every(call => call.url === 'https://backboard.railway.com/graphql/v2' && call.redirect === 'error' && call.headers['Project-Access-Token'] === TOKEN && !JSON.stringify(call.variables).includes(TOKEN)));
  assert.equal(readFileSync(path.join(directory, HOSTED_JOURNAL), 'utf8').includes(TOKEN), false);
});

/** The environment after the infrastructure file was applied: no service has a source, and nothing was ever deployed. */
const emptied = railway => { for (const service of Object.values(railway.state.services)) service.source = null; return railway; };

test('connecting gives each service its reviewed source and deploys nothing', async t => {
  const { value, railway, topology, directory } = setup(t); const { services, environmentId } = value; emptied(railway);
  await assert.rejects(topology.inspect({}), refused('LIVE_VALIDATION_INVENTORY_SOURCE_INVALID')); await topology.connect();
  const source = { repo: 'pbjustin/Arcanos', branch: null, commitSha: CONTROLLER_SHA };
  assert.deepEqual(railway.mutations().map(({ name, variables }) => [name, variables]), [...['guard', 'ingress', 'candidate'].map(role => ['configFile', { environmentId, serviceId: services[role], input: { railwayConfigFile: '' } }]),
    ['connect', { environmentId, skipDeploys: true, commitMessage: 'Connect the reviewed sources at ' + CONTROLLER_SHA, patch: { services: { [services.guard]: { source }, [services.ingress]: { source }, [services.candidate]: { source }, [services.postgres]: { source: { image: IMAGE, autoUpdates: { type: 'disabled' } } } } } }]]);
  assert.deepEqual([(await topology.inspect({})).everDeployed, railway.deployments.size, readdirSync(directory)], [[], 0, []]);
  // Afterwards the inspection shows which services were ever deployed, also if nothing runs any more.
  await topology.start(); assert.equal((await topology.stop()).status, 'PASS'); assert.deepEqual((await topology.inspect({})).everDeployed, ['guard', 'ingress', 'candidate', 'postgres']);
});

test('nothing is connected in another environment, while something runs, or while pull requests get environments', async t => {
  const cases = {
    'a token of another environment': [state => { state.token.environmentId = randomUUID(); }, 'LIVE_VALIDATION_RAILWAY_TOKEN_SCOPE_INVALID'],
    'another project': [state => { state.project.name = 'Arcanos'; }, 'LIVE_VALIDATION_INVENTORY_TARGET_MISMATCH'],
    'another environment': [state => { state.environment.name = 'production'; }, 'LIVE_VALIDATION_INVENTORY_TARGET_MISMATCH'],
    'another service': [state => { state.extraServices.push({ ...state.services.guard, serviceId: randomUUID(), serviceName: 'worker' }); }, 'LIVE_VALIDATION_INVENTORY_SERVICES_INVALID'],
    'pull request deployments': [state => { state.project.prDeploys = true; }, 'LIVE_VALIDATION_AUTODEPLOY_FORBIDDEN'],
    'deployments of bots': [state => { state.project.botPrEnvironments = true; }, 'LIVE_VALIDATION_AUTODEPLOY_FORBIDDEN']
  };
  for (const [name, [change, code]] of Object.entries(cases)) {
    const { railway, topology } = setup(t); change(emptied(railway).state);
    await assert.rejects(topology.connect(), refused(code), name); assert.deepEqual(railway.mutations(), [], name);
  }
  for (const status of ['QUEUED', 'BUILDING', 'SUCCESS']) {
    const { value, railway, topology } = setup(t); await railway.api.send('deploy', { environmentId: value.environmentId, serviceId: value.services.guard, commitSha: CONTROLLER_SHA });
    Object.assign([...railway.deployments.values()][0], { status, steps: [] });
    await assert.rejects(topology.connect(), refused('LIVE_VALIDATION_RUNTIME_ALREADY_ACTIVE', 'guard'), status); assert.equal(railway.mutations().length, 1, status);
  }
});

test('connecting waits for Railway, and reports a deployment or a trigger that appears all the same', async t => {
  const connect = change => { const run = setup(t); Object.assign(emptied(run.railway).state, change); return run; };
  const slow = connect({ patchReads: 10 }); await slow.topology.connect(); assert.equal(slow.railway.state.services.postgres.source.image, IMAGE);
  await assert.rejects(connect({ patchReads: 1_000 }).topology.connect(), refused('LIVE_VALIDATION_INVENTORY_SOURCE_INVALID', 'guard'));
  await assert.rejects(connect({ triggersAnyway: 'candidate' }).topology.connect(), refused('LIVE_VALIDATION_AUTODEPLOY_FORBIDDEN'));
  const unexpected = refused('LIVE_VALIDATION_HOSTED_DEPLOYMENT_UNEXPECTED', 'ingress');
  await assert.rejects(connect({ deploysAnyway: 'ingress' }).topology.connect(), unexpected);
  // It follows only after the sources were seen, and it has already failed by then.
  const late = connect(); const { value, railway } = late; let reads = 0;
  const api = { async send(name, variables) { if (name === 'inventory' && (reads += 1) === 4) { await railway.api.send('deploy', { environmentId: value.environmentId, serviceId: value.services.ingress, commitSha: CONTROLLER_SHA }); Object.assign([...railway.deployments.values()][0], { status: 'FAILED', steps: [] }); } return railway.api.send(name, variables); } };
  await assert.rejects(setup(t, { value, railway: { ...railway, api } }).topology.connect(), unexpected); assert.equal(reads, 4);
});

test('connecting can be repeated, and each change is sent once', async t => {
  const { value, railway, topology } = setup(t); emptied(railway).state.broken.connect = 'timeout';
  await assert.rejects(topology.connect(), refused('LIVE_VALIDATION_RAILWAY_METADATA_UNAVAILABLE')); assert.equal(railway.calls.filter(call => call.name === 'connect').length, 1);
  // Meanwhile somebody has chosen a branch in the dashboard, and a deployment has read the configuration file of the repository.
  await topology.connect(); railway.state.triggers.push({ id: randomUUID(), serviceId: value.services.guard }); railway.state.services.candidate.usesConfigAsCode = true;
  const next = '1'.repeat(40); const again = setup(t, { value, railway, controllerSha: next }).topology; await again.connect(); assert.equal((await again.inspect({})).services, 4);
  const sources = Object.values(railway.calls.findLast(call => call.name === 'connect').variables.patch.services).map(({ source }) => source.commitSha);
  assert.deepEqual([sources, railway.state.triggers, railway.deployments.size], [[next, next, next, undefined], [], 0]);
  // Railway may refuse such a change to a project token. Then nothing follows.
  const denied = setup(t); const api = { async send(name, variables) { if (name === 'configFile') throw Object.assign(new Error('denied'), { code: 'LIVE_VALIDATION_RAILWAY_ACCESS_DENIED' }); return denied.railway.api.send(name, variables); } };
  await assert.rejects(setup(t, { value: denied.value, railway: { ...emptied(denied.railway), api } }).topology.connect(), refused('LIVE_VALIDATION_RAILWAY_ACCESS_DENIED')); assert.deepEqual(denied.railway.mutations(), []);
});

test('the command connects the sources and shows that nothing was ever deployed', async t => {
  const operator = path.join(scratch(t), 'operator'); const { controllerPublicKey } = initializeHostedOperatorDirectory(operator, 'test passphrase of the operator');
  const value = target({ controllerPublicKey }); const { railway } = setup(t, { value }); emptied(railway); writeFileSync(path.join(operator, 'target.json'), JSON.stringify(value));
  const { report } = await runHostedLiveValidation(['--pr', '1637', '--target', 'railway', '--connect', '--operator-dir', operator], HOSTED_PROFILES.get('core-daemon-foundation'), { environment: {}, github: { get: async () => ({ sha: CONTROLLER_SHA }) }, readGitState: () => ({ head: CONTROLLER_SHA }),
    askOperator: async () => [TOKEN], createApi: () => railway.api, createRailwayTopology: createUntimedTopology });
  assert.deepEqual([report.code, report.inspection], ['LIVE_VALIDATION_HOSTED_ENVIRONMENT_READY', { connectedCommitSha: CONTROLLER_SHA, usableFor: 'rehearsal', services: 4, sealedProviderKey: false, everDeployed: [], webhooks: 'NONE', unreviewedNotificationRuleIds: [] }]);
});

test('a deployment is refused while it is still built if its real configuration is not the reviewed one', async t => {
  const [file, build, policy] = ['LIVE_VALIDATION_HOSTED_CONFIG_FILE_ACTIVE', 'LIVE_VALIDATION_DEPLOYMENT_BUILD_INVALID', 'LIVE_VALIDATION_RUNTIME_POLICY_INVALID'];
  const cases = {
    'the configuration file of the repository': ['guard', meta => { meta.configFile = '/railway.json'; }, file],
    'a setting from a configuration file': ['ingress', meta => { meta.propertyFileMapping = { 'deploy.startCommand': '$.deploy.startCommand' }; }, file],
    'another start command': ['guard', ({ serviceManifest: { deploy } }) => { deploy.startCommand = 'printenv'; }, build],
    'a database without its timer': ['postgres', ({ serviceManifest: { deploy } }) => { deploy.startCommand = 'docker-entrypoint.sh postgres'; }, build],
    'another database image': ['postgres', ({ serviceManifest: { source } }) => { source.image = 'postgres:18.6-alpine@sha256:' + 'a'.repeat(64); }, 'LIVE_VALIDATION_INVENTORY_SOURCE_INVALID'],
    'a command before the start': ['ingress', ({ serviceManifest: { deploy } }) => { deploy.preDeployCommand = ['printenv']; }, build],
    'another builder': ['guard', ({ serviceManifest }) => { serviceManifest.build.builder = 'RAILPACK'; }, build],
    'another Dockerfile': ['guard', ({ serviceManifest }) => { serviceManifest.build.dockerfilePath = '/Dockerfile'; }, build],
    'a build command': ['ingress', ({ serviceManifest }) => { serviceManifest.build.buildCommand = 'npm run build'; }, build],
    'another directory': ['ingress', meta => { meta.rootDirectory = 'workers'; }, build],
    'automatic restarts': ['guard', ({ serviceManifest: { deploy } }) => { deploy.restartPolicyType = 'ON_FAILURE'; }, policy],
    'a schedule': ['ingress', ({ serviceManifest: { deploy } }) => { deploy.cronSchedule = '*/5 * * * *'; }, policy],
    'two replicas': ['guard', ({ serviceManifest: { deploy } }) => { deploy.numReplicas = 2; deploy.multiRegionConfig = null; }, policy],
    'two replicas in one region': ['guard', ({ serviceManifest: { deploy } }) => { deploy.multiRegionConfig['us-west2'].numReplicas = 2; }, policy],
    'a replica in a second region': ['ingress', ({ serviceManifest: { deploy } }) => { deploy.multiRegionConfig['us-east4-eqdc4a'] = { numReplicas: 1 }; }, policy]
  };
  for (const [name, [role, change, code]] of Object.entries(cases)) {
    const { railway, topology } = setup(t); railway.state.buildSteps = Array(1_000).fill('BUILDING');
    railway.state.manifest = item => { const meta = manifestOf(item); if (item === role) change(meta); return meta; };
    await assert.rejects(topology.start(), refused(code, role), name);
    assert.deepEqual(await topology.stop(), { status: 'PASS', stopped: ['guard', 'ingress', 'postgres'], failures: [] }, name);
    assert.ok([...railway.deployments.values()].every(item => item.status === 'REMOVED') && !railway.calls.some(call => call.name === 'stop'), name + ': each build was cancelled before it could run');
  }
});

const badLimits = role => refused('LIVE_VALIDATION_HOSTED_RESOURCE_LIMIT_INVALID', role);
test('every workload needs explicit bounded CPU and memory before a binding or deployment', async t => {
  for (const role of Object.keys(HOSTED_SERVICE_NAMES)) {
    const { cpu, memoryBytes } = limitsOf(role).containers;
    for (const containers of [null, {}, { cpu }, { memoryBytes }, { cpu: 0, memoryBytes }, { cpu: String(cpu), memoryBytes },
      { cpu: cpu + 0.01, memoryBytes }, { cpu, memoryBytes: memoryBytes + 1 }, { cpu, memoryBytes: 0.5 }, { cpu, memoryBytes: -1 }]) {
      const { railway, topology } = setup(t);
      railway.state.limits[role] = containers && { containers };
      await assert.rejects(topology.start(), badLimits(role));
      assert.deepEqual(railway.mutations(), []);
    }
  }
  const missing = setup(t, { paid: true });
  delete missing.railway.state.limits.candidate;
  await assert.rejects(missing.topology.inspect({}), badLimits('candidate'));
  assert.deepEqual(missing.railway.mutations(), []);
  const scoped = await sandboxFixture(t, 'normal', true);
  scoped.railway.state.limits.postgres = null;
  const binding = scoped.operator.controllerBindings({ ...scoped.spec, request: scoped.request, checkActive: () => {} });
  await assert.rejects(binding.bind(), badLimits('postgres'));
  assert.deepEqual(scoped.railway.mutations(), []);
});

test('effective workload limits must hold during build and at admission, even with a correct service setting', async t => {
  for (const role of Object.keys(HOSTED_SERVICE_NAMES)) {
    const { cpu, memoryBytes } = limitsOf(role).containers;
    for (const limits of [null, { containers: { cpu } }, { containers: { cpu: cpu + 1, memoryBytes } },
      { containers: { cpu, memoryBytes: memoryBytes + 1 } }]) {
      const { topology, railway } = setup(t);
      railway.state.manifest = item => {
        const meta = manifestOf(item);
        if (item === role) meta.serviceManifest.deploy.limitOverride = limits;
        return meta;
      };
      await assert.rejects(topology.start(), badLimits(role));
      const service = [...railway.deployments.values()].find(item => item.role === role);
      assert.equal(service.status, limits?.containers.memoryBytes ? 'BUILDING' : 'SUCCESS');
      assert.equal((await topology.stop()).status, 'PASS');
      assert.ok([...railway.deployments.values()].every(item => item.deploymentStopped));
    }
  }
});

test('a restart rechecks configured and running limits but cleanup still stops the owned deployments', async t => {
  const { railway, open } = await sandboxFixture(t, 'interrupted', true);
  const topology = open();
  railway.state.limits.guard.containers.cpu = 0.5;
  await topology.start();
  railway.state.limits.ingress = null;
  await assert.rejects(topology.restart('guard'), badLimits('ingress'));
  railway.state.limits.ingress = limitsOf('ingress');
  railway.state.manifest = role => {
    const meta = manifestOf(role);
    if (role === 'candidate') delete meta.serviceManifest.deploy.limitOverride;
    return meta;
  };
  await assert.rejects(topology.restart('guard'), badLimits('candidate'));
  assert.equal(railway.calls.some(call => call.name === 'restart'), false);
  railway.state.silent.push('servicePolicy');
  assert.equal((await topology.stop()).status, 'PASS');
});

test('a deployment whose configuration Railway does not show is accepted only while it is not finished', async t => {
  const start = async manifest => { const run = setup(t); run.railway.state.manifest = manifest; await run.topology.start(); };
  await start((role, status) => status === 'SUCCESS' ? manifestOf(role) : {}); await start((role, status) => status === 'BUILDING' ? { serviceManifest: { build: {}, deploy: {} } } : manifestOf(role));
  // The same holds for a single setting: what is still missing during the build has to be there at the end.
  const without = (part, name) => role => { const meta = manifestOf(role); if (meta.serviceManifest[part]) meta.serviceManifest[part][name] = null; if (name === 'numReplicas') meta.serviceManifest.deploy.multiRegionConfig = null; return meta; };
  for (const [part, name, code] of [['build', 'builder', 'LIVE_VALIDATION_DEPLOYMENT_BUILD_INVALID'], ['build', 'dockerfilePath', 'LIVE_VALIDATION_DEPLOYMENT_BUILD_INVALID'], ['deploy', 'restartPolicyType', 'LIVE_VALIDATION_RUNTIME_POLICY_INVALID'], ['deploy', 'numReplicas', 'LIVE_VALIDATION_RUNTIME_POLICY_INVALID']]) {
    const partial = without(part, name); await start((role, status) => status === 'SUCCESS' ? manifestOf(role) : partial(role)); await assert.rejects(start(partial), refused(code, 'guard'), name);
  }
  const untimed = without('deploy', 'startCommand'); await start((role, status) => status === 'SUCCESS' ? manifestOf(role) : untimed(role)); await assert.rejects(start(untimed), refused('LIVE_VALIDATION_DEPLOYMENT_BUILD_INVALID', 'postgres'), 'a database without its timer');
  // Railway may count the replicas in the regions only.
  await start(role => { const meta = manifestOf(role); delete meta.serviceManifest.deploy.numReplicas; return meta; });
  const built = ({ serviceManifest: { build } }) => ({ serviceManifest: { ...(build ? { build } : {}) } });
  for (const part of [() => ({}), () => ({ serviceManifest: {} }), built]) await assert.rejects(start(role => part(manifestOf(role))), refused('LIVE_VALIDATION_DEPLOYMENT_METADATA_INVALID'), String(part));
  await assert.rejects(start(role => ({ serviceManifest: { deploy: manifestOf(role).serviceManifest.deploy } })), refused('LIVE_VALIDATION_DEPLOYMENT_METADATA_INVALID', 'guard'), 'only an image has no build');
});

test('a later cleanup finds the admitted run in the journal', async t => {
  const { topology, directory, value } = setup(t); await topology.start(); const runId = randomUUID(); topology.note({ runId });
  const journal = readHostedJournal(directory, value);
  assert.deepEqual([journal.runId, journal.controllerSha, journal.candidateSha, Object.keys(journal.deployments).sort()], [runId, CONTROLLER_SHA, CANDIDATE_SHA, ['candidate', 'guard', 'ingress', 'postgres']]);
});

test('standalone recovery rejects altered, unsigned and misplaced journals before any Railway call', async t => {
  const { value, directory, topology, railway } = setup(t);
  await topology.start();
  topology.note({ runId: randomUUID() });
  const file = path.join(directory, HOSTED_JOURNAL);
  const original = JSON.parse(readFileSync(file, 'utf8'));
  const { signature, ...unsigned } = original;
  const invalid = refused('LIVE_VALIDATION_CLEANUP_STATE_INVALID');
  const recover = options => setup(t, { value, directory, railway, ...options }).topology;
  const before = railway.calls.length;
  for (const altered of [unsigned, { ...unsigned, version: 1 }, { ...original, runId: randomUUID() },
    { ...original, deployments: { ...original.deployments, guard: randomUUID() } },
    { ...original, attempts: {} }, { ...original, candidateSha: 'e'.repeat(40) }]) {
    writeFileSync(file, JSON.stringify(altered));
    await assert.rejects(recover().assertOwnEntrance(), invalid);
    await assert.rejects(recover().stop(), invalid);
  }
  writeFileSync(file, JSON.stringify(original));
  const copy = scratch(t);
  writeFileSync(path.join(copy, HOSTED_JOURNAL), JSON.stringify(original));
  for (const change of [{ directory: copy }, { prNumber: 44 }, { candidateSha: 'f'.repeat(40) },
    { value: { ...value, controllerPublicKey: createHostedControllerKey().publicKey } }]) {
    await assert.rejects(recover(change).stop(), invalid);
  }
  assert.equal(railway.calls.length, before);
  assert.equal((await topology.stop()).status, 'PASS');
});

test('a mixed journal cannot stop a newer deployment of the same service', async t => {
  const first = setup(t); await first.topology.start(); await first.topology.stop();
  const { value, railway, directory } = first;
  const next = setup(t, { value, railway }); await next.topology.start();
  const stale = readHostedJournal(directory, value);
  const current = readHostedJournal(next.directory, value);
  stale.deployments.guard = current.deployments.guard;
  writeFileSync(path.join(directory, HOSTED_JOURNAL), JSON.stringify(stale));
  const before = railway.mutations().length;
  await assert.rejects(setup(t, { value, railway, directory }).topology.stop(), refused('LIVE_VALIDATION_CLEANUP_STATE_INVALID'));
  assert.equal(railway.mutations().length, before);
  assert.equal(railway.deployments.get(current.deployments.guard).deploymentStopped, false);
  assert.equal((await next.topology.stop()).status, 'PASS');
});

test('cleanup verifies the journal before credentials and keeps the verified snapshot through close and stop', async t => {
  const operator = path.join(scratch(t), 'operator'); const passphrase = 'cleanup test passphrase';
  const { controllerPublicKey } = initializeHostedOperatorDirectory(operator, passphrase);
  const privateKey = unlockControllerKey(readFileSync(path.join(operator, 'controller.key'), 'utf8'), passphrase);
  const value = target({ controllerPublicKey });
  writeFileSync(path.join(operator, 'target.json'), JSON.stringify(value));
  const { topology, directory, railway } = setup(t, { value, privateKey });
  await topology.start();
  const runId = randomUUID(); topology.note({ runId });
  const file = path.join(directory, HOSTED_JOURNAL); const good = readFileSync(file, 'utf8');
  const invalid = JSON.parse(good); invalid.runId = randomUUID(); invalid.deployments.guard = randomUUID();
  const calls = railway.calls.length; let prompts = 0; let closes = 0;
  t.mock.method(globalThis, 'fetch', async (_url, init) => {
    closes++;
    assert.equal(JSON.parse(init.body).message.runId, runId);
    return Response.json({ usage: { closeReason: 'CONTROLLER_CLOSED', usage: { requests: 2 } } });
  });
  const cleanup = () => runHostedLiveValidation(['--pr', '1637', '--target', 'railway', '--cleanup',
    '--operator-dir', operator, '--evidence-dir', directory], HOSTED_PROFILES.get('core-daemon-foundation'), {
    environment: {}, github: {}, notify: () => {}, persistence: { attempts: 1 },
    askOperator: async () => { prompts++; writeFileSync(file, JSON.stringify(invalid)); return [passphrase, TOKEN]; },
    createApi: () => railway.api, createRailwayTopology: createUntimedTopology, cleanClient: async () => true
  });
  writeFileSync(file, JSON.stringify(invalid));
  await assert.rejects(cleanup(), refused('LIVE_VALIDATION_CLEANUP_STATE_INVALID'));
  assert.deepEqual([prompts, closes, railway.calls.length], [0, 0, calls]);
  writeFileSync(file, good);
  const { report } = await cleanup();
  assert.deepEqual([report.cleanup.status, report.cleanup.runId, report.cleanup.usage?.requests, prompts, closes], ['PASS', runId, 2, 1, 1]);
  assert.ok([...railway.deployments.values()].every(item => item.deploymentStopped));
});

test('a profile without a database deploys none', async t => {
  const { railway, topology, roleOf } = setup(t, { profile: registryOf(lessonDefinition()).get('synthetic-lesson') });
  await topology.start();
  assert.deepEqual(railway.calls.filter(call => call.name === 'deploy').map(call => roleOf(call.variables.serviceId)), ['guard', 'ingress', 'candidate']);
  assert.equal((await topology.stop()).status, 'PASS');
});

test('every deviation of the environment is refused before anything is changed', async t => {
  const other = randomUUID(); const variable = (name, role, value) => ({ name, serviceId: role ? value.services[role] : null, isSealed: false });
  const active = (state, value, role) => ({ ...state.services[role], serviceId: randomUUID() });
  const cases = {
    'a token of another environment': [state => { state.token.environmentId = other; }, 'LIVE_VALIDATION_RAILWAY_TOKEN_SCOPE_INVALID'],
    'another project': [state => { state.project.name = 'Arcanos'; }, 'LIVE_VALIDATION_INVENTORY_TARGET_MISMATCH'],
    'a public project': [state => { state.project.isPublic = true; }, 'LIVE_VALIDATION_INVENTORY_TARGET_MISMATCH'],
    'another environment': [state => { state.environment.name = 'production'; }, 'LIVE_VALIDATION_INVENTORY_TARGET_MISMATCH'],
    'an environment of another project': [state => { state.environment.projectId = other; }, 'LIVE_VALIDATION_INVENTORY_TARGET_MISMATCH'],
    'pull request deployments': [state => { state.project.prDeploys = true; }, 'LIVE_VALIDATION_AUTODEPLOY_FORBIDDEN'],
    'deployments of bots': [state => { state.project.botPrEnvironments = true; }, 'LIVE_VALIDATION_AUTODEPLOY_FORBIDDEN'],
    'a deployment trigger': [(state, value) => { state.triggers.push({ id: other, serviceId: value.services.candidate }); }, 'LIVE_VALIDATION_AUTODEPLOY_FORBIDDEN'],
    'another service': [(state, value) => { state.extraServices.push({ ...active(state, value, 'guard'), serviceName: 'worker' }); }, 'LIVE_VALIDATION_INVENTORY_SERVICES_INVALID'],
    'a renamed service': [state => { state.services.guard.serviceName = 'guard'; }, 'LIVE_VALIDATION_INVENTORY_SERVICES_INVALID'],
    'another volume': [(state, value) => { state.volumes.push({ volumeId: other, serviceId: value.services.postgres, mountPath: '/x', deletedAt: null }); }, 'LIVE_VALIDATION_INVENTORY_VOLUME_FORBIDDEN'],
    'a missing ledger volume': [state => { state.volumes.length = 0; }, 'LIVE_VALIDATION_INVENTORY_VOLUME_FORBIDDEN'],
    'the ledger volume at another place': [state => { state.volumes[0].mountPath = '/ledger'; }, 'LIVE_VALIDATION_INVENTORY_VOLUME_FORBIDDEN'],
    'a public database port': [state => { state.tcp.push({ id: other, deletedAt: null }); }, 'LIVE_VALIDATION_INVENTORY_PUBLIC_ROUTE_FORBIDDEN'],
    'a public guard': [state => { state.services.guard.domains.serviceDomains.push({ domain: 'guard.up.railway.app', deletedAt: null }); }, 'LIVE_VALIDATION_INVENTORY_PUBLIC_ROUTE_FORBIDDEN'],
    'another public address': [state => { state.services.ingress.domains.customDomains.push({ domain: 'example.com', deletedAt: null }); }, 'LIVE_VALIDATION_INVENTORY_PUBLIC_ROUTE_FORBIDDEN'],
    'a shared variable': [(state, value) => { state.variables.push(variable('OPENAI_API_KEY', null, value)); }, 'LIVE_VALIDATION_INVENTORY_VARIABLE_FORBIDDEN'],
    'a Railway token at the database': [(state, value) => { state.variables.push(variable('RAILWAY_TOKEN', 'postgres', value)); }, 'LIVE_VALIDATION_INVENTORY_VARIABLE_FORBIDDEN'],
    'a Railway API token at the guard': [(state, value) => { state.variables.push(variable('RAILWAY_API_TOKEN', 'guard', value)); }, 'LIVE_VALIDATION_INVENTORY_VARIABLE_FORBIDDEN'],
    'an unknown variable': [(state, value) => { state.variables.push(variable('OPENAI_API_KEY', 'candidate', value)); }, 'LIVE_VALIDATION_INVENTORY_VARIABLE_FORBIDDEN'],
    'the provider key at the candidate': [(state, value) => { state.variables.push(variable('ARCANOS_VALIDATION_OPENAI_API_KEY', 'candidate', value)); }, 'LIVE_VALIDATION_INVENTORY_VARIABLE_FORBIDDEN'],
    'a provider key during a rehearsal': [(state, value) => { state.variables.push({ ...variable('ARCANOS_VALIDATION_OPENAI_API_KEY', 'guard', value), isSealed: true }); }, 'LIVE_VALIDATION_HOSTED_CREDENTIAL_PRESENT'],
    'a second entrance': [state => { state.services.ingress.numReplicas = 2; }, 'LIVE_VALIDATION_RUNTIME_POLICY_INVALID'],
    'automatic restarts': [state => { state.services.guard.restartPolicyType = 'ON_FAILURE'; }, 'LIVE_VALIDATION_RUNTIME_POLICY_INVALID'],
    'a schedule': [state => { state.services.candidate.cronSchedule = '* * * * *'; }, 'LIVE_VALIDATION_RUNTIME_POLICY_INVALID'],
    'a sleeping service': [state => { state.services.candidate.sleepApplication = true; }, 'LIVE_VALIDATION_RUNTIME_POLICY_INVALID'],
    'a configuration file of the repository': [state => { state.services.candidate.usesConfigAsCode = true; }, 'LIVE_VALIDATION_HOSTED_CONFIG_FILE_ACTIVE'],
    'a path to a configuration file': [state => { state.services.guard.railwayConfigFile = '/railway.json'; }, 'LIVE_VALIDATION_INVENTORY_BUILD_INVALID'],
    'a start command that prints the environment': [state => { state.services.guard.startCommand = 'printenv; node scripts/start-live-validation-hosted.mjs'; }, 'LIVE_VALIDATION_INVENTORY_BUILD_INVALID'],
    'a command before the deployment': [state => { state.services.guard.preDeployCommand = ['printenv']; }, 'LIVE_VALIDATION_INVENTORY_BUILD_INVALID'],
    'another build command': [state => { state.services.candidate.buildCommand = 'npm run build'; }, 'LIVE_VALIDATION_INVENTORY_BUILD_INVALID'],
    'another Dockerfile': [state => { state.services.guard.dockerfilePath = 'Dockerfile'; }, 'LIVE_VALIDATION_INVENTORY_BUILD_INVALID'],
    'no Dockerfile': [state => { state.services.ingress.dockerfilePath = null; }, 'LIVE_VALIDATION_INVENTORY_BUILD_INVALID'],
    'another directory': [state => { state.services.candidate.rootDirectory = 'workers'; }, 'LIVE_VALIDATION_INVENTORY_BUILD_INVALID'],
    'a database without its timer': [state => { state.services.postgres.startCommand = null; }, 'LIVE_VALIDATION_INVENTORY_BUILD_INVALID'],
    'a Dockerfile named by a variable': [(state, value) => { state.variables.push(variable('RAILWAY_DOCKERFILE_PATH', 'guard', value)); }, 'LIVE_VALIDATION_INVENTORY_VARIABLE_FORBIDDEN'],
    'another user for the process': [(state, value) => { state.variables.push(variable('RAILWAY_RUN_UID', 'guard', value)); }, 'LIVE_VALIDATION_INVENTORY_VARIABLE_FORBIDDEN'],
    'another repository': [state => { state.services.guard.source.repo = 'someone/Arcanos'; }, 'LIVE_VALIDATION_INVENTORY_SOURCE_INVALID'],
    'an unpinned database image': [state => { state.services.postgres.source.image = 'postgres:18'; }, 'LIVE_VALIDATION_INVENTORY_SOURCE_INVALID'],
    'another pinned database image': [state => { state.services.postgres.source.image = 'someone/postgres:18@sha256:' + 'a'.repeat(64); }, 'LIVE_VALIDATION_INVENTORY_SOURCE_INVALID'],
    'a notification rule of this project': [(state, value) => { state.rules.push({ id: other, projectId: value.projectId }); }, 'LIVE_VALIDATION_HOSTED_WEBHOOK_FORBIDDEN'],
    'a longer list than one page': [state => { state.project.environments.pageInfo.hasNextPage = true; }, 'LIVE_VALIDATION_INVENTORY_INCOMPLETE']
  };
  for (const [name, [change, code]] of Object.entries(cases)) {
    const { value, railway, topology } = setup(t); change(railway.state, value);
    await assert.rejects(topology.start(), refused(code), name);
    assert.deepEqual(railway.mutations(), [], name);
    assert.deepEqual(await topology.stop(), { status: 'PASS', stopped: [], failures: [] }, name);
  }
});

test('a setting that nobody made is the same, whichever way Railway reports it', async t => {
  for (const nothing of [undefined, null, '']) {
    const { railway, topology } = setup(t);
    for (const [role, service] of Object.entries(railway.state.services)) for (const name of ['buildCommand', 'railwayConfigFile', 'rootDirectory', ...(role === 'postgres' ? ['dockerfilePath'] : ['startCommand'])]) service[name] = nothing;
    Object.assign(railway.state.services.guard, { preDeployCommand: [], rootDirectory: '/', dockerfilePath: '/' + HOSTED_SERVICE_BUILDS.guard.dockerfilePath });
    assert.equal((await topology.inspect({})).services, 4, String(nothing));
  }
});

test('a deployment that somebody else left running is refused and not touched', async t => {
  const { value, railway, topology } = setup(t);
  await railway.api.send('deploy', { environmentId: value.environmentId, serviceId: value.services.guard, commitSha: CONTROLLER_SHA });
  const [foreign] = railway.deployments.values(); Object.assign(foreign, { status: 'SUCCESS', steps: [] });
  const before = railway.mutations().length;
  await assert.rejects(topology.start(), refused('LIVE_VALIDATION_RUNTIME_ALREADY_ACTIVE', 'guard'));
  assert.equal(railway.mutations().length, before);
  assert.equal(foreign.deploymentStopped, false);
});

test('a deployment that is still on its way counts as somebody else running', async t => {
  for (const status of ['QUEUED', 'BUILDING', 'WAITING', 'DEPLOYING', 'INITIALIZING', 'NEEDS_APPROVAL']) {
    const { value, railway, topology } = setup(t); await railway.api.send('deploy', { environmentId: value.environmentId, serviceId: value.services.guard, commitSha: CONTROLLER_SHA });
    Object.assign([...railway.deployments.values()][0], { status, steps: [] });
    await assert.rejects(topology.start(), refused('LIVE_VALIDATION_RUNTIME_ALREADY_ACTIVE', 'guard'), status);
    assert.equal(railway.mutations().length, 1, status);
  }
});

test('an outage of the platform neither ends a start nor leaves a service running', async t => {
  const own = setup(t); const direct = own.railway.api.send; let count = 0;
  own.railway.state.outage = 3;
  const flaky = setup(t, { value: own.value, railway: { ...own.railway, api: { async send(name, variables) { if (name === 'deployment' && (count += 1) % 3 === 0) own.railway.state.outage = 4; return direct(name, variables); } } } });
  await flaky.topology.start();
  assert.deepEqual(await flaky.topology.stop(), { status: 'PASS', stopped: ['guard', 'ingress', 'postgres', 'candidate'], failures: [] });
  assert.equal(own.railway.calls.filter(call => call.name === 'deploy').length, 4, 'a change is never sent twice');

  // An unexpected error arrives with status 200. A read is repeated then as well, but a denial is final.
  const internal = setup(t); internal.railway.state.internalErrors = 5; internal.railway.state.rules = null;
  assert.equal((await internal.topology.start()).environment.webhooks, 'REVIEWED_BY_OPERATOR');
  assert.equal(internal.railway.calls.filter(call => call.name === 'notificationRules').length, 2, 'once for each comparison of the environment');

  // The platform is silent for longer than one read is repeated, exactly when the first service has to be stopped.
  const silent = setup(t); await silent.topology.start(); silent.railway.state.outage = 20; const before = silent.railway.calls.length;
  assert.deepEqual(await silent.topology.stop(), { status: 'PASS', stopped: ['guard', 'ingress', 'postgres', 'candidate'], failures: [] });
  assert.equal(silent.railway.calls.slice(before).some(call => call.name === 'notificationRules'), false, 'cleanup needs no permission that a token may lack');
});

test('a cleanup that had to wait out a long silence still stops the services', async t => {
  let time = 0; const { value, railway, topology, directory } = setup(t); await topology.start(); const silent = new Set();
  // The first read of each deployment takes longer than the whole time for stopping.
  const api = { async send(name, variables) { if (name === 'deployment' && !silent.has(variables.id)) { silent.add(variables.id); time += 200_000; } return railway.api.send(name, variables); } };
  const later = setup(t, { value, railway: { ...railway, api }, directory, sleep: async ms => { time += ms; }, now: () => time });
  assert.deepEqual([await later.topology.stop(), silent.size], [{ status: 'PASS', stopped: ['guard', 'ingress', 'postgres', 'candidate'], failures: [] }, 4]);
});

test('a refused token is reported at once, and a refused deployment has started nothing', async t => {
  const denied = name => name === 'deploy' || name === 'all'; const wrong = 'LIVE_VALIDATION_RAILWAY_ACCESS_DENIED';
  const deny = (railway, matches) => ({ ...railway, api: createHostedRailwayApi({ token: TOKEN, sleep: async () => {}, fetchImplementation: async (_url, init) => {
    const { query, variables } = JSON.parse(init.body); const name = Object.keys(HOSTED_RAILWAY_DOCUMENTS).find(key => HOSTED_RAILWAY_DOCUMENTS[key] === query);
    return Response.json(matches(name) ? { data: null, errors: [{ message: 'Not Authorized' }] } : { data: await railway.api.send(name, variables) }); } }) });
  const started = setup(t); await started.topology.start(); let waited = 0;
  const mistyped = setup(t, { value: started.value, railway: deny(started.railway, () => true), directory: started.directory, sleep: async ms => { waited += ms; } });
  assert.deepEqual([await mistyped.topology.stop(), waited], [{ status: 'FAIL', stopped: [], failures: ['guard', 'ingress', 'postgres', 'candidate', 'environment'].map(name => `${name}:${wrong}`) }, 0]);
  const value = target(); const refusedRun = setup(t, { value, railway: deny(createRailway(value), denied) });
  await assert.rejects(refusedRun.topology.start(), refused(wrong));
  assert.deepEqual(await refusedRun.topology.stop(), { status: 'PASS', stopped: [], failures: [] });
});

test('cleanup asks only whether something still runs, whatever else has changed since then', async t => {
  const paid = setup(t, { paid: true }); await paid.topology.start(); const { state } = paid.railway;
  // The operator removes the key first, and a service has read the repository's configuration file.
  state.variables = state.variables.filter(item => !/OPENAI|ALLOWANCE/u.test(item.name)); state.services.candidate.usesConfigAsCode = true; state.services.guard.startCommand = 'sh';
  assert.deepEqual(await paid.topology.stop(), { status: 'PASS', stopped: ['guard', 'ingress', 'postgres', 'candidate'], failures: [] });
  await assert.rejects(paid.topology.inspect({}), refused('LIVE_VALIDATION_PROVIDER_KEY_REQUIRED'));
  // A token of another environment proves nothing.
  state.token.environmentId = randomUUID(); assert.deepEqual((await paid.topology.stop()).failures, ['environment:LIVE_VALIDATION_RAILWAY_TOKEN_SCOPE_INVALID']);
});

test('cleanup sends nothing to a public address that is not shown to be this run\'s own, and stops the services all the same', async t => {
  const operator = path.join(scratch(t), 'operator'); const passphrase = 'test passphrase of the operator'; const { controllerPublicKey } = initializeHostedOperatorDirectory(operator, passphrase);
  const privateKey = unlockControllerKey(readFileSync(path.join(operator, 'controller.key'), 'utf8'), passphrase);
  const sent = []; t.mock.method(globalThis, 'fetch', async url => { sent.push(String(url)); return Response.json({ usage: { closeReason: 'CONTROLLER_CLOSED', usage: { requests: 3 } } }); });
  /** The controller has disappeared after the admission. Then something changes, and somebody cleans up. */
  const cleanup = async change => {
    const value = target({ controllerPublicKey }); const run = setup(t, { value, privateKey }); const { railway, topology, directory } = run; await topology.start(); topology.note({ runId: randomUUID() });
    await change(railway.state, run); writeFileSync(path.join(operator, 'target.json'), JSON.stringify(value)); sent.length = 0;
    const { report } = await runHostedLiveValidation(['--pr', '1637', '--target', 'railway', '--cleanup', '--operator-dir', operator, '--evidence-dir', directory], HOSTED_PROFILES.get('core-daemon-foundation'), { environment: {}, github: {}, notify: () => {}, persistence: { attempts: 1 },
      askOperator: async () => [passphrase, TOKEN], createApi: () => railway.api, createRailwayTopology: createUntimedTopology, cleanClient: async () => true });
    assert.ok(Object.values(JSON.parse(readFileSync(path.join(directory, HOSTED_JOURNAL), 'utf8')).deployments).every(id => railway.deployments.get(id).deploymentStopped), String(change));
    assert.deepEqual(report.cleanup.stopped, ['guard', 'ingress', 'postgres', 'candidate'], String(change)); return { ...report.cleanup, value };
  };
  // Everything else may have changed: the operator has removed the key, and a service has read a configuration file.
  const own = await cleanup(state => { state.variables = []; state.services.candidate.usesConfigAsCode = true; state.services.guard.startCommand = 'sh'; });
  assert.deepEqual([own.status, own.closeNotSent, own.closeReason, own.usage, sent], ['PASS', undefined, 'CONTROLLER_CLOSED', { requests: 3 }, [own.value.publicOrigin + '/validation/close']]);

  const domain = name => ({ domain: name, deletedAt: null }); const moved = 'LIVE_VALIDATION_HOSTED_ENTRANCE_NOT_OWNED'; const running = 'environment:LIVE_VALIDATION_RUNTIME_ALREADY_ACTIVE';
  const cases = {
    'the address has moved': [({ services: { ingress } }) => { ingress.domains.serviceDomains = [domain('another.up.railway.app')]; }, moved],
    'the address was removed': [({ services: { ingress } }) => { ingress.domains.serviceDomains[0].deletedAt = '2026-12-25T00:00:00Z'; }, moved],
    'a second address': [({ services: { ingress } }) => { ingress.domains.customDomains.push(domain('example.com')); }, moved],
    'the address of another service': [({ services: { guard, ingress } }) => { guard.domains.serviceDomains = ingress.domains.serviceDomains; ingress.domains.serviceDomains = []; }, moved],
    'the ingress has ended': [(_state, { railway }) => { [...railway.deployments.values()].find(item => item.role === 'ingress').deploymentStopped = true; }, moved],
    'another deployment of the ingress': [async (_state, { railway, value }) => { const [, first] = railway.deployments.values(); await railway.api.send('deploy', { environmentId: value.environmentId, serviceId: value.services.ingress, commitSha: CONTROLLER_SHA });
      first.deploymentStopped = true; Object.assign([...railway.deployments.values()].at(-1), { status: 'SUCCESS', steps: [] }); }, moved, running],
    'a token of another environment': [state => { state.token.environmentId = randomUUID(); }, 'LIVE_VALIDATION_RAILWAY_TOKEN_SCOPE_INVALID', 'environment:LIVE_VALIDATION_RAILWAY_TOKEN_SCOPE_INVALID'],
    'Railway does not answer': [state => { state.silent.push('inventory'); }, 'LIVE_VALIDATION_RAILWAY_METADATA_UNAVAILABLE', 'environment:LIVE_VALIDATION_RAILWAY_METADATA_UNAVAILABLE']
  };
  for (const [name, [change, code, ...failures]] of Object.entries(cases)) {
    const result = await cleanup(change);
    assert.deepEqual([sent, result.closeNotSent, result.usageReadback, result.usage, result.failures], [[], code, 'unavailable', null, failures], name);
  }
});

test('an earlier signed snapshot cannot certify cleanup of an unseen deployment', async t => {
  const value = target(); const railway = createRailway(value); const directory = scratch(t);
  const file = path.join(directory, HOSTED_JOURNAL);
  let earlier;
  const api = { send(name, variables) {
    if (name === 'variables') earlier = readFileSync(file, 'utf8');
    return railway.api.send(name, variables);
  } };
  railway.state.broken.deploy = 'timeout';
  await assert.rejects(setup(t, { value, directory, railway, api }).topology.start(), refused('LIVE_VALIDATION_RAILWAY_METADATA_UNAVAILABLE'));
  [railway.state.hidden] = railway.deployments.values();
  writeFileSync(file, earlier);
  const result = await setup(t, { value, directory, railway }).topology.stop();
  assert.equal(result.status, 'FAIL');
  assert.ok(result.failures.includes('guard:LIVE_VALIDATION_CLEANUP_DEPLOYMENT_OUTCOME_UNKNOWN'));
  assert.deepEqual(result.stopped, []);
  assert.equal(railway.state.hidden.deploymentStopped, false);
});

test('a deployment whose request got no reply counts as running until it has ended or cannot run any more', async t => {
  const unknown = 'guard:LIVE_VALIDATION_CLEANUP_DEPLOYMENT_OUTCOME_UNKNOWN';
  const start = async () => { const run = setup(t); const { value, railway } = run; await railway.api.send('deploy', { environmentId: value.environmentId, serviceId: value.services.guard, commitSha: CONTROLLER_SHA });
    Object.assign([...railway.deployments.values()][0], { status: 'REMOVED', steps: [] }); // An earlier run.
    railway.state.broken.deploy = 'timeout'; await assert.rejects(run.topology.start(), refused('LIVE_VALIDATION_RAILWAY_METADATA_UNAVAILABLE')); return { ...run, late: [...railway.deployments.values()][1] }; };
  const { railway, topology, late } = await start(); railway.state.hidden = late;
  assert.deepEqual((await topology.stop()).failures, [unknown], 'Railway still names the earlier deployment');
  railway.state.hidden = undefined; Object.assign(late, { status: 'SUCCESS', steps: [] });
  assert.deepEqual((await topology.stop()).failures, ['environment:LIVE_VALIDATION_RUNTIME_ALREADY_ACTIVE', unknown], 'then the new one appears and runs');
  late.deploymentStopped = true; assert.equal((await topology.stop()).status, 'PASS');
  const never = await start(); never.railway.state.hidden = never.late;
  never.pass(7_200_000); assert.deepEqual((await never.topology.stop()).failures, [unknown]); never.pass(1); assert.equal((await never.topology.stop()).status, 'PASS', 'by now nothing of it could still run');
});

test('nothing is deployed, in a rehearsal or a paid run, before the notification rules are settled', async t => {
  const [first, second] = [randomUUID(), randomUUID()]; const rules = [{ id: first, projectId: null }, { id: second, projectId: null }];
  // What Railway answers (nothing for a denial), what the operator has recorded, and the state that follows.
  const cases = [[[], null, 'UNVERIFIED', []], [[], [], 'NONE'], [rules, [first, second], 'NONE'], [null, [], 'REVIEWED_BY_OPERATOR'], [null, [first], 'REVIEWED_BY_OPERATOR'],
    [rules, null, 'UNREVIEWED', [first, second]], [rules, [], 'UNREVIEWED', [first, second]], [rules, [first], 'UNREVIEWED', [second]], [null, null, 'UNVERIFIED', []]];
  for (const paid of [false, true]) for (const [answer, reviewedNotificationRuleIds, webhooks, unreviewed] of cases) {
    const { railway, topology } = setup(t, { paid, value: target({ reviewedNotificationRuleIds }) }); railway.state.rules = answer; const name = JSON.stringify([paid, answer, reviewedNotificationRuleIds]);
    const facts = { services: 4, sealedProviderKey: paid, everDeployed: [], webhooks, unreviewedNotificationRuleIds: unreviewed ?? [] };
    if (!unreviewed) { assert.deepEqual(await topology.inspect({}), facts, name); continue; }
    // The refusal still shows what was found, because somebody has to look at those rules.
    await assert.rejects(topology.start(), { code: 'LIVE_VALIDATION_HOSTED_WEBHOOKS_UNVERIFIED', inspection: facts }, name); assert.deepEqual(railway.mutations(), [], name);
  }
});

test('an outage says nothing about the notification rules, and a rule of the project itself is never accepted', async t => {
  for (const paid of [false, true]) for (const reviewedNotificationRuleIds of [null, [], [randomUUID()]]) {
    const { railway, topology } = setup(t, { paid, value: target({ reviewedNotificationRuleIds }) }); railway.state.silent.push('notificationRules');
    await assert.rejects(topology.start(), refused('LIVE_VALIDATION_RAILWAY_METADATA_UNAVAILABLE')); assert.deepEqual(railway.mutations(), []);
  }
  const id = randomUUID(); const own = setup(t, { value: target({ reviewedNotificationRuleIds: [id] }) }); own.railway.state.rules = [{ id, projectId: own.value.projectId }];
  await assert.rejects(own.topology.start(), refused('LIVE_VALIDATION_HOSTED_WEBHOOK_FORBIDDEN')); assert.deepEqual(own.railway.mutations(), []);
});

test('a paid run needs one sealed key at the guard and an allowance', async t => {
  const { topology } = setup(t, { paid: true });
  assert.deepEqual(await topology.inspect({}), { services: 4, sealedProviderKey: true, everDeployed: [], webhooks: 'NONE', unreviewedNotificationRuleIds: [] });
  const poor = setup(t, { paid: true }); poor.railway.state.variables = poor.railway.state.variables.filter(item => !item.name.endsWith('ALLOWANCE_MICRO_USD'));
  await assert.rejects(poor.topology.start(), refused('LIVE_VALIDATION_HOSTED_ALLOWANCE_EXCEEDED'));
  const unsealed = setup(t, { paid: true }); unsealed.railway.state.variables.at(-1).isSealed = false;
  await assert.rejects(unsealed.topology.start(), refused('LIVE_VALIDATION_RAILWAY_PROVIDER_KEY_MUST_BE_SEALED'));
  const missing = setup(t, { paid: true }); missing.railway.state.variables.pop();
  await assert.rejects(missing.topology.start(), refused('LIVE_VALIDATION_PROVIDER_KEY_REQUIRED'));
  for (const item of [poor, unsealed, missing]) assert.deepEqual(item.railway.mutations(), []);
});

test('a failed, foreign or unknown deployment ends the start, and cleanup still stops the others', async t => {
  const failed = setup(t); failed.railway.state.outcome = { ingress: 'FAILED' };
  await assert.rejects(failed.topology.start(), refused('LIVE_VALIDATION_DEPLOYMENT_FAILED', 'ingress'));
  assert.equal((await failed.topology.stop()).status, 'PASS');
  assert.ok(!failed.railway.calls.some(call => call.name === 'deploy' && call.variables.serviceId === failed.value.services.candidate), 'the candidate was never started');

  // One service has failed while another one is still being deployed. Nobody may go on asking for that one.
  const asking = setup(t); Object.assign(asking.railway.state, { outcome: { ingress: 'FAILED' }, steps: { guard: Array(1_000).fill('DEPLOYING') } });
  await assert.rejects(asking.topology.start(), refused('LIVE_VALIDATION_DEPLOYMENT_FAILED', 'ingress'));
  const requests = asking.railway.calls.length; await new Promise(resolve => { setTimeout(resolve, 50); });
  assert.equal(asking.railway.calls.length, requests, 'nothing goes on asking after the command has ended');

  // Railway builds another commit than the requested one. Nobody else has started it, so cleanup cancels it before it can run.
  const commit = setup(t); Object.assign(commit.railway.state, { commit: '1'.repeat(40), buildSteps: Array(1_000).fill('BUILDING') });
  await assert.rejects(commit.topology.start(), refused('LIVE_VALIDATION_DEPLOYMENT_SHA_MISMATCH'));
  assert.deepEqual(await commit.topology.stop(), { status: 'PASS', stopped: ['guard', 'ingress', 'postgres'], failures: [] }); assert.ok([...commit.railway.deployments.values()].every(item => item.status === 'REMOVED'));

  // The reply to one request is lost. Railway may have started something that this run cannot name.
  const lost = setup(t); lost.railway.state.broken.deploy = 'socket closed ' + TOKEN;
  const error = await lost.topology.start().then(() => null, value => value);
  assert.deepEqual([error.code, error.message.includes(TOKEN)], ['LIVE_VALIDATION_RAILWAY_METADATA_UNAVAILABLE', false]);
  const cleanup = await lost.topology.stop();
  assert.equal(cleanup.status, 'FAIL');
  assert.ok(cleanup.failures.includes('guard:LIVE_VALIDATION_CLEANUP_DEPLOYMENT_OUTCOME_UNKNOWN'));
  const [hidden] = lost.railway.deployments.values(); assert.equal(hidden.deploymentStopped, false, 'it is not touched, because nothing proves whose it is');
  Object.assign(hidden, { status: 'REMOVED', steps: [] }); // The operator removes it on Railway.
  assert.deepEqual(await lost.topology.stop(), { status: 'PASS', stopped: [], failures: [] });

  // The command is interrupted during a build. Railway calls a deployment without any instance stopped, although it would still start.
  const building = setup(t); const { send } = building.railway.api; const controller = new AbortController(); building.railway.state.buildSteps = Array(1_000).fill('BUILDING');
  const early = setup(t, { value: building.value, directory: building.directory, railway: { ...building.railway, api: { async send(name, variables) { const result = await send(name, variables); if (name === 'deployment') { controller.abort(); result.deployment.deploymentStopped = true; } return result; } } } });
  await assert.rejects(early.topology.start({ signal: controller.signal }));
  assert.deepEqual(await early.topology.stop(), { status: 'PASS', stopped: ['guard', 'ingress', 'postgres'], failures: [] });
  assert.ok([...building.railway.deployments.values()].every(item => item.status === 'REMOVED'), 'each build was cancelled');

  const stuck = setup(t); await stuck.topology.start(); stuck.railway.state.unstoppable = true;
  const result = await stuck.topology.stop();
  assert.equal(result.status, 'FAIL');
  assert.ok(result.failures.includes('guard:LIVE_VALIDATION_CLEANUP_STOP_READBACK_FAILED') && result.failures.includes('environment:LIVE_VALIDATION_RUNTIME_ALREADY_ACTIVE'), result.failures.join());
  stuck.railway.state.unstoppable = false;
  assert.equal((await stuck.topology.stop()).status, 'PASS', 'cleanup can be repeated');
});

test('the environment is compared again once everything runs, and a restart touches only an own deployment', async t => {
  const changed = setup(t); const { send } = changed.railway.api;
  // Somebody opens the guard to the public while the services are being built.
  const api = { async send(name, variables) { const result = await send(name, variables); if (name === 'deploy' && variables.serviceId === changed.value.services.candidate) changed.railway.state.services.guard.domains.serviceDomains.push({ domain: 'guard.up.railway.app', deletedAt: null }); return result; } };
  const topology = createRailwayHostedTopology({ api, target: validateHostedTarget(changed.value), profile: HOSTED_PROFILES.get('core-daemon-foundation'), controllerSha: CONTROLLER_SHA, sourceSha256: SOURCE_SHA256, candidateSha: CANDIDATE_SHA, credential: 'absent', directory: changed.directory, privateKey: journalKey, prNumber: 1637, sleep: async () => {} });
  await assert.rejects(topology.start(), refused('LIVE_VALIDATION_INVENTORY_PUBLIC_ROUTE_FORBIDDEN', 'guard'));

  const moved = setup(t); await moved.topology.start(); const { deploymentId } = moved.topology.expected.deployments.guard; const own = moved.railway.deployments.get(deploymentId);
  for (const change of [{ serviceId: moved.value.services.ingress }, { projectId: randomUUID() }, { environmentId: randomUUID() }]) {
    const before = { ...own }; Object.assign(own, change);
    await assert.rejects(moved.topology.restart('guard'), refused('LIVE_VALIDATION_DEPLOYMENT_TARGET_MISMATCH', 'guard'), JSON.stringify(Object.keys(change))); Object.assign(own, before);
  }
  assert.equal(moved.railway.calls.filter(call => call.name === 'restart').length, 0);
});

test('another process can finish an interrupted cleanup, but only for the same run', async t => {
  const first = setup(t); await first.topology.start(); // Then the controller disappears.
  const change = { value: first.value, railway: first.railway, directory: first.directory };
  assert.ok(existsSync(path.join(first.directory, HOSTED_JOURNAL)));
  const duplicate = setup(t, change).topology;
  await assert.rejects(duplicate.start(), refused('LIVE_VALIDATION_RUNTIME_ALREADY_ACTIVE'));
  await assert.rejects(duplicate.stop(), refused('LIVE_VALIDATION_CLEANUP_STATE_INVALID'));
  assert.ok([...first.railway.deployments.values()].every(item => !item.deploymentStopped));
  await assert.rejects(setup(t, { ...change, controllerSha: '1'.repeat(40) }).topology.stop(), refused('LIVE_VALIDATION_CLEANUP_STATE_INVALID'));
  await assert.rejects(setup(t, { ...change, value: target() }).topology.stop(), refused('LIVE_VALIDATION_CLEANUP_STATE_INVALID'));
  // In the meantime the operator has reviewed a notification rule, as the runbook asks.
  assert.equal((await setup(t, { ...change, value: { ...first.value, reviewedNotificationRuleIds: [randomUUID()] } }).topology.stop()).status, 'PASS');
  await assert.rejects(setup(t, change).topology.start(), refused('LIVE_VALIDATION_RUN_REPLAY_FORBIDDEN'), 'one directory belongs to one run');
});

test('a start that is cancelled deploys nothing more', async t => {
  const value = target(); const railway = createRailway(value); const controller = new AbortController();
  const api = { async send(name, variables) { const result = await railway.api.send(name, variables); if (name === 'deploy') controller.abort(); return result; } };
  const { topology } = setup(t, { value, railway: { ...railway, api } });
  await assert.rejects(topology.start({ signal: controller.signal }));
  assert.equal(railway.calls.filter(call => call.name === 'deploy').length, 1);
  assert.deepEqual(await topology.stop(), { status: 'PASS', stopped: ['guard'], failures: [] });
});

/** The subset of GraphQL that the adapter uses: one operation, named fields, arguments and no fragment or alias. */
function checkDocument(text, schema) {
  const tokens = text.match(/[A-Za-z_]\w*|\d+|[$!:(){}[\]]/gu); let at = 0;
  const next = expected => { const token = tokens[at++]; if (expected) assert.equal(token, expected); return token; };
  const objects = new Map(Object.entries(schema.objects).map(([name, fields]) => [name, new Map(Object.entries(fields).map(([key, type]) => {
    const [, field, args = ''] = /^(\w+)(?:\((.*)\))?$/u.exec(key); return [field, { type, args: new Map(args.split(',').filter(Boolean).map(item => item.split(':'))) }]; }))]));
  const root = next() === 'query' ? 'Query' : 'Mutation'; next();
  const declared = new Map(); const used = new Set();
  if (tokens[at] === '(') { next(); while (tokens[at] !== ')') { next('$'); const name = next(); next(':'); let type = next(); if (tokens[at] === '!') type += next(); declared.set(name, type); } next(); }
  const selection = parent => {
    next('{');
    while (tokens[at] !== '}') {
      const name = next(); const field = objects.get(parent)?.get(name);
      assert.ok(field, `${parent}.${name} is not in Railway's schema`);
      const given = new Set();
      if (tokens[at] === '(') { next(); while (tokens[at] !== ')') {
        const argument = next(); next(':'); given.add(argument); assert.ok(field.args.has(argument), `${parent}.${name}(${argument})`); const wanted = field.args.get(argument);
        if (tokens[at] === '$') { next(); const variable = next(); used.add(variable); assert.ok(declared.get(variable) === wanted || declared.get(variable) === wanted + '!', `${variable} is ${declared.get(variable)}, not ${wanted}`); }
        else { assert.match(next(), /^\d+$/u); assert.equal(wanted, 'Int'); }
      } next(); }
      for (const [argument, type] of field.args) assert.ok(!type.endsWith('!') || given.has(argument), `${parent}.${name} needs ${argument}`);
      const type = field.type.replace(/[[\]!]/gu, '');
      assert.equal(tokens[at] === '{', objects.has(type), `${parent}.${name} is ${field.type}`);
      if (objects.has(type)) selection(type);
    }
    next('}');
  };
  selection(root);
  assert.equal(at, tokens.length); assert.deepEqual([...used].sort(), [...declared.keys()].sort());
}

test("every document matches the recorded schema, and none asks for a variable's value", async t => {
  const schema = JSON.parse(readFileSync(path.join(HOSTED, 'railway-schema.excerpt.json'), 'utf8'));
  for (const text of Object.values(HOSTED_RAILWAY_DOCUMENTS)) checkDocument(text, schema);
  assert.throws(() => checkDocument('query X{projectToken{secret}}', schema), /is not in Railway's schema/u);
  assert.throws(() => checkDocument('query X{deployment{id}}', schema), /needs id/u);
  assert.match(HOSTED_RAILWAY_DOCUMENTS.inventory, /variables\(first:200\)\{pageInfo\{hasNextPage\} edges\{node\{name serviceId isSealed\}\}\}/u);
  assert.deepEqual(Object.keys(schema.inputs.VariableCollectionUpsertInput).sort(), ['environmentId', 'projectId', 'replace', 'serviceId', 'skipDeploys', 'variables']);
  assert.equal(schema.inputs.ServiceInstanceUpdateInput.railwayConfigFile, 'String');
  // Railway's schema of an environment accepts an unknown name, so a misspelled one would have no effect and raise no error.
  const { railway, topology } = setup(t); emptied(railway); await topology.connect(); const recorded = schema.environmentConfig['services.*.source'];
  for (const { source } of Object.values(railway.calls.find(call => call.name === 'connect').variables.patch.services)) for (const [name, value] of Object.entries(source)) {
    assert.ok(name === 'autoUpdates' ? recorded.autoUpdates.type.includes(value.type) : recorded[name]?.includes(value === null ? 'null' : typeof value), name);
  }
  const adapter = readFileSync(path.join(ROOT, 'scripts/live-validation-hosted-railway.mjs'), 'utf8');
  const statuses = new Set([...adapter.matchAll(/(?:PENDING = )?\[((?:'[A-Z_]+'(?:, )?)+)\](?:\.includes\(deployment\.status\)|;)/gu)].flatMap(([, items]) => items.match(/[A-Z_]+/gu)));
  assert.ok(statuses.size >= 9 && [...statuses].every(status => schema.enums.DeploymentStatus.includes(status)), [...statuses].join());
  assert.ok(schema.enums.RestartPolicyType.includes('NEVER'));
});

test('the infrastructure file, the inventory check and the roles agree on every service and setting', async () => {
  const stub = `export const defineRailway = work => work;
    export const volume = (name, config) => ({ kind: 'volume', name, ...config }); export const service = (name, config) => ({ kind: 'service', name, ...config }); export const project = (name, config) => ({ name, ...config });`;
  const hooks = registerHooks({ resolve: (specifier, context, next) => specifier === 'railway/iac' ? { url: 'data:text/javascript,' + encodeURIComponent(stub), shortCircuit: true } : next(specifier, context) });
  const name = 'ARCANOS_VALIDATION_CONTROLLER_PUBLIC_KEY'; const earlier = process.env[name];
  try {
    const { default: declare } = await import(new URL('../infra/live-validation/hosted/.railway/railway.ts', import.meta.url));
    const context = { projectName: HOSTED_PROJECT_NAME, environmentName: HOSTED_ENVIRONMENT_NAME, projectId: randomUUID() };
    delete process.env[name]; assert.throws(() => declare(context), /ARCANOS_VALIDATION_CONTROLLER_PUBLIC_KEY/u);
    process.env[name] = createHostedControllerKey().publicKey;
    for (const change of [{ projectName: 'Arcanos' }, { environmentName: 'production' }, { projectId: undefined }, { projectId: LIVE_VALIDATION_PROJECT_ID }]) assert.throws(() => declare({ ...context, ...change }), /only for the environment/u);
    const { resources, variables } = declare(context);
    const services = Object.fromEntries(resources.filter(item => item.kind === 'service').map(item => [item.name, item]));
    assert.deepEqual(Object.keys(services).sort(), Object.values(HOSTED_SERVICE_NAMES).sort());
    assert.equal(resources.filter(item => item.kind === 'volume').length, 1);
    for (const [role, serviceName] of Object.entries(HOSTED_SERVICE_NAMES)) {
      const { env, deploy, source, build, volumeMounts, domains } = services[serviceName];
      // A service with a source would be deployed as soon as somebody applies the file.
      assert.deepEqual([deploy.restartPolicyType, deploy.numReplicas, deploy.sleepApplication, domains, source], ['NEVER', 1, false, undefined, undefined], role);
      assert.deepEqual(deploy.limitOverride, limitsOf(role), role);
      // What the file sets, plus what it leaves to the operator and the controller, is exactly what the inventory allows.
      const ignored = variables.ignore.filter(item => item.startsWith(serviceName + '/')).map(item => item.slice(serviceName.length + 1));
      assert.deepEqual([...Object.keys(env), ...ignored, ...(role === 'postgres' ? ['PORT'] : [])].sort(), [...HOSTED_SERVICE_VARIABLES[role]].sort(), role);
      assert.deepEqual({ ...(build ? { dockerfilePath: build.dockerfilePath } : {}), ...(services[serviceName].start ? { startCommand: services[serviceName].start } : {}) }, HOSTED_SERVICE_BUILDS[role], role);
      if (role !== 'postgres') {
        assert.ok(HOSTED_SERVICE_VARIABLES[role].every(item => item === 'PORT' || HOSTED_ROLE_SETTINGS[role].includes(item.slice('ARCANOS_VALIDATION_'.length))), role);
        assert.ok(existsSync(path.join(ROOT, build.dockerfilePath)));
      }
      assert.equal(Boolean(volumeMounts), role === 'guard', role);
      // The file has to say that the key exists, but it must not hold one.
      assert.ok(!Object.entries(env).some(([key, value]) => /KEY|TOKEN|PASSWORD/u.test(key) && key !== name && typeof value === 'string'), role);
    }
    assert.deepEqual([services['provider-guard'].env.ARCANOS_VALIDATION_DATA_DIR, Object.keys(services['provider-guard'].volumeMounts)], [HOSTED_LEDGER_PATH, [HOSTED_LEDGER_PATH]]);
    assert.match(HOSTED_POSTGRES_IMAGE, /@sha256:[a-f0-9]{64}$/u);
    assert.ok(!existsSync(path.join(ROOT, '.railway')), 'a file at the root could be applied to production');
  } finally { hooks.deregister(); if (earlier === undefined) delete process.env[name]; else process.env[name] = earlier; }
});
