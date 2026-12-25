import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { HOSTED_PROFILES } from './live-validation-hosted-profiles.mjs';
import { createHostedRailwayApi, createRailwayHostedTopology, HOSTED_JOURNAL, HOSTED_RAILWAY_DOCUMENTS, HOSTED_SERVICE_VARIABLES } from './live-validation-hosted-railway.mjs';
import { HOSTED_ENVIRONMENT_NAME, HOSTED_LEDGER_PATH, HOSTED_POSTGRES_IMAGE, HOSTED_PROJECT_NAME, HOSTED_SERVICE_BUILDS, HOSTED_SERVICE_NAMES, hostedTargetSha256, validateHostedTarget } from './live-validation-hosted-target.mjs';
import { CANDIDATE_SHA, CONTROLLER_SHA, lessonDefinition, registryOf, scratch } from './live-validation-hosted-testkit.mjs';
import { createHostedControllerKey } from './live-validation-hosted-wire.mjs';
import { LIVE_VALIDATION_PRODUCTION_ENVIRONMENT_ID, LIVE_VALIDATION_PROJECT_ID, LIVE_VALIDATION_PROTECTED_RESOURCE_IDS } from './live-validation-target.mjs';
import { HOSTED_ROLE_SETTINGS } from './start-live-validation-hosted.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const HOSTED = path.join(ROOT, 'infra/live-validation/hosted');
const SOURCE_SHA256 = 'e'.repeat(64);
const TOKEN = 'test-project-token-' + 'x'.repeat(30);
const IMAGE = HOSTED_POSTGRES_IMAGE;
const refused = (code, field) => ({ code, ...(field ? { field } : {}) });
const target = (change = {}) => ({ version: 'arcanos-hosted-target/v1', repository: 'pbjustin/Arcanos', projectId: randomUUID(), projectName: HOSTED_PROJECT_NAME, environmentId: randomUUID(), environmentName: HOSTED_ENVIRONMENT_NAME,
  services: { guard: randomUUID(), ingress: randomUUID(), candidate: randomUUID(), postgres: randomUUID() }, ledgerVolumeId: randomUUID(), publicOrigin: 'https://validation-ingress-isolated.up.railway.app',
  controllerPublicKey: createHostedControllerKey().publicKey, reviewedNotificationRuleIds: [], ...change });

/** A Railway environment in memory. It records every document that it receives, and a stopped deployment stays stopped. */
function createRailway(value, { paid = false } = {}) {
  const list = items => ({ pageInfo: { hasNextPage: false }, edges: items.map(node => ({ node })) });
  const calls = []; const deployments = new Map();
  const state = { token: { projectId: value.projectId, environmentId: value.environmentId }, rules: [], tcp: [], triggers: [], extraServices: [], broken: {}, buildSteps: ['BUILDING', 'DEPLOYING'], commit: CONTROLLER_SHA,
    project: { id: value.projectId, name: value.projectName, workspaceId: randomUUID(), deletedAt: null, isPublic: false, prDeploys: false, botPrEnvironments: false, environments: list([{ id: value.environmentId, name: value.environmentName }]) },
    environment: { id: value.environmentId, name: value.environmentName, projectId: value.projectId, deletedAt: null, isEphemeral: false },
    services: Object.fromEntries(Object.entries(value.services).map(([role, serviceId]) => [role, { serviceId, serviceName: HOSTED_SERVICE_NAMES[role], environmentId: value.environmentId, deletedAt: null, restartPolicyType: 'NEVER',
      cronSchedule: null, sleepApplication: false, usesConfigAsCode: false, buildCommand: null, dockerfilePath: null, preDeployCommand: null, railwayConfigFile: null, rootDirectory: null, startCommand: null, ...HOSTED_SERVICE_BUILDS[role], source: role === 'postgres' ? { repo: null, image: IMAGE } : { repo: 'pbjustin/Arcanos', image: null },
      domains: { serviceDomains: role === 'ingress' ? [{ domain: new URL(value.publicOrigin).hostname, deletedAt: null }] : [], customDomains: [] } }])),
    volumes: [{ volumeId: value.ledgerVolumeId, serviceId: value.services.guard, mountPath: '/data', deletedAt: null }],
    variables: [...Object.entries(HOSTED_SERVICE_VARIABLES).flatMap(([role, names]) => names.filter(name => !name.endsWith('_API_KEY')).map(name => ({ name, serviceId: value.services[role], isSealed: false }))),
      { name: 'RAILWAY_PUBLIC_DOMAIN', serviceId: value.services.ingress, isSealed: false }, ...(paid ? [{ name: 'ARCANOS_VALIDATION_OPENAI_API_KEY', serviceId: value.services.guard, isSealed: true }] : [])], outage: 0 };
  const view = ({ steps: _steps, role, ...deployment }) => ({ ...deployment, meta: role === 'postgres' ? { image: IMAGE } : deployment.meta });
  const operations = {
    inventory: () => ({ projectToken: state.token, project: state.project, environment: { ...state.environment, deploymentTriggers: list(state.triggers), volumeInstances: list(state.volumes), variables: list(state.variables),
      serviceInstances: list([...Object.values(state.services).map(service => { const own = [...deployments.values()].filter(item => item.serviceId === service.serviceId && item !== state.hidden);
        return { ...service, latestDeployment: own.length ? view(own.at(-1)) : null, activeDeployments: own.filter(item => item.status === 'SUCCESS').map(view) }; }), ...state.extraServices]) } }),
    tcpProxies: () => ({ tcpProxies: state.tcp }), notificationRules: () => state.rules === null ? { errors: [{ message: 'Not Authorized' }] } : { notificationRules: state.rules },
    deployment: ({ id }) => { const item = deployments.get(id); if (!item) return { errors: [{ message: 'not found' }] }; if (item.steps.length) item.status = item.steps.shift(); else if (['BUILDING', 'DEPLOYING', 'QUEUED'].includes(item.status)) item.status = state.outcome?.[item.role] ?? 'SUCCESS'; return { deployment: view(item) }; },
    variables: () => ({ variableCollectionUpsert: true }),
    deploy: ({ serviceId, commitSha }) => { const id = randomUUID(); const role = Object.keys(value.services).find(name => value.services[name] === serviceId);
      deployments.set(id, { id, role, projectId: value.projectId, environmentId: value.environmentId, serviceId, status: 'QUEUED', deploymentStopped: false, steps: [...(state.steps?.[role] ?? state.buildSteps)], meta: { commitHash: commitSha ? state.commit : undefined, repo: 'pbjustin/Arcanos' } });
      return { serviceInstanceDeployV2: id }; },
    restart: () => ({ deploymentRestart: true }), stop: ({ id }) => { if (!state.unstoppable) deployments.get(id).deploymentStopped = true; return { deploymentStop: true }; }, cancel: ({ id }) => { Object.assign(deployments.get(id), { status: 'REMOVED', steps: [] }); return { deploymentCancel: true }; }
  };
  const fetchImplementation = async (url, init) => {
    const { query, variables } = JSON.parse(init.body);
    const name = Object.keys(HOSTED_RAILWAY_DOCUMENTS).find(key => HOSTED_RAILWAY_DOCUMENTS[key] === query);
    calls.push({ name, variables, url, headers: init.headers, redirect: init.redirect });
    if (state.internalErrors > 0 && !['variables', 'deploy', 'restart', 'stop', 'cancel'].includes(name)) { state.internalErrors -= 1; return Response.json({ data: null, errors: [{ message: 'Problem processing request', extensions: { code: 'INTERNAL_SERVER_ERROR' } }] }); }
    if (state.outage > 0) { state.outage -= 1; return state.outage % 2 ? new Response('busy', { status: 502 }) : Promise.reject(new TypeError('fetch failed')); }
    const failure = state.broken[name];
    const result = operations[name](variables);
    if (failure) { delete state.broken[name]; throw new Error(failure); }
    return Response.json(result.errors ? { data: null, ...result } : { data: result });
  };
  return { state, calls, deployments, api: createHostedRailwayApi({ token: TOKEN, fetchImplementation, sleep: async () => {} }),
    mutations: () => calls.filter(call => ['variables', 'deploy', 'restart', 'stop', 'cancel'].includes(call.name)) };
}
function setup(t, { value = target(), paid = false, profile = HOSTED_PROFILES.get('core-daemon-foundation'), directory = scratch(t), railway = createRailway(value, { paid }), ...change } = {}) {
  let time = 0; // Waiting takes no time in a test.
  const topology = createRailwayHostedTopology({ api: railway.api, target: validateHostedTarget(value), profile, controllerSha: CONTROLLER_SHA, sourceSha256: SOURCE_SHA256, candidateSha: CANDIDATE_SHA,
    credential: paid ? 'sealed' : 'absent', directory, sleep: async (ms, _value, { signal } = {}) => { signal?.throwIfAborted(); time += ms; }, now: () => time, ...change });
  return { value, railway, topology, directory, pass: ms => { time += ms; }, roleOf: id => Object.keys(value.services).find(role => value.services[role] === id) };
}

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
  for (const reviewedNotificationRuleIds of [undefined, 'all', ['x'], [value.projectId, value.projectId]]) assert.throws(() => validateHostedTarget(target({ reviewedNotificationRuleIds })), refused('LIVE_VALIDATION_TARGET_INVALID'));
});

test('a run deploys the reviewed commit in order, waits for each service and stops exactly what it started', async t => {
  const { value, railway, topology, directory, roleOf } = setup(t);
  assert.deepEqual(await topology.start(), { origin: value.publicOrigin, environment: { services: 4, sealedProviderKey: false, webhooks: 'NONE', unreviewedNotificationRuleIds: [] } });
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

test('a later cleanup finds the admitted run in the journal', async t => {
  const { topology, directory } = setup(t); await topology.start(); const runId = randomUUID(); topology.note({ runId });
  const journal = JSON.parse(readFileSync(path.join(directory, HOSTED_JOURNAL), 'utf8'));
  assert.deepEqual([journal.runId, journal.controllerSha, journal.candidateSha, Object.keys(journal.deployments).sort()], [runId, CONTROLLER_SHA, CANDIDATE_SHA, ['candidate', 'guard', 'ingress', 'postgres']]);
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
  assert.equal((await internal.topology.start()).environment.webhooks, 'UNVERIFIED');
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

test('workspace-wide notification rules are shown, and only reviewed ones allow a paid run', async t => {
  const [first, second] = [randomUUID(), randomUUID()]; const rules = [{ id: first, projectId: null }, { id: second, projectId: null }];
  const rehearsal = setup(t); rehearsal.railway.state.rules = rules;
  assert.deepEqual(await rehearsal.topology.inspect({}), { services: 4, sealedProviderKey: false, webhooks: 'UNREVIEWED', unreviewedNotificationRuleIds: [first, second] });
  const partly = setup(t, { paid: true, value: target({ reviewedNotificationRuleIds: [first] }) }); partly.railway.state.rules = rules;
  await assert.rejects(partly.topology.start(), refused('LIVE_VALIDATION_HOSTED_WEBHOOKS_UNVERIFIED')); assert.deepEqual(partly.railway.mutations(), []);
  const reviewed = setup(t, { paid: true, value: target({ reviewedNotificationRuleIds: [first, second] }) }); reviewed.railway.state.rules = rules;
  assert.equal((await reviewed.topology.inspect({})).webhooks, 'NONE');
});

test('a paid run needs one sealed key at the guard, an allowance and a verified absence of webhooks', async t => {
  const { topology } = setup(t, { paid: true });
  assert.deepEqual(await topology.inspect({}), { services: 4, sealedProviderKey: true, webhooks: 'NONE', unreviewedNotificationRuleIds: [] });
  const poor = setup(t, { paid: true }); poor.railway.state.variables = poor.railway.state.variables.filter(item => !item.name.endsWith('ALLOWANCE_MICRO_USD'));
  await assert.rejects(poor.topology.start(), refused('LIVE_VALIDATION_HOSTED_ALLOWANCE_EXCEEDED'));
  const unsealed = setup(t, { paid: true }); unsealed.railway.state.variables.at(-1).isSealed = false;
  await assert.rejects(unsealed.topology.start(), refused('LIVE_VALIDATION_RAILWAY_PROVIDER_KEY_MUST_BE_SEALED'));
  const missing = setup(t, { paid: true }); missing.railway.state.variables.pop();
  await assert.rejects(missing.topology.start(), refused('LIVE_VALIDATION_PROVIDER_KEY_REQUIRED'));
  const unknown = setup(t, { paid: true }); unknown.railway.state.rules = null;
  await assert.rejects(unknown.topology.start(), refused('LIVE_VALIDATION_HOSTED_WEBHOOKS_UNVERIFIED'));
  const rehearsal = setup(t); rehearsal.railway.state.rules = null;
  assert.equal((await rehearsal.topology.inspect({})).webhooks, 'UNVERIFIED', 'a rehearsal says so and goes on');
  for (const item of [poor, unsealed, missing, unknown]) assert.deepEqual(item.railway.mutations(), []);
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

  const commit = setup(t); commit.railway.state.commit = '1'.repeat(40);
  await assert.rejects(commit.topology.start(), refused('LIVE_VALIDATION_DEPLOYMENT_SHA_MISMATCH'));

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
  const topology = createRailwayHostedTopology({ api, target: validateHostedTarget(changed.value), profile: HOSTED_PROFILES.get('core-daemon-foundation'), controllerSha: CONTROLLER_SHA, sourceSha256: SOURCE_SHA256, candidateSha: CANDIDATE_SHA, credential: 'absent', directory: changed.directory, sleep: async () => {} });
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
  await assert.rejects(setup(t, change).topology.start(), refused('LIVE_VALIDATION_RUNTIME_ALREADY_ACTIVE'));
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

test("every document matches the recorded schema, and none asks for a variable's value", () => {
  const schema = JSON.parse(readFileSync(path.join(HOSTED, 'railway-schema.excerpt.json'), 'utf8'));
  for (const text of Object.values(HOSTED_RAILWAY_DOCUMENTS)) checkDocument(text, schema);
  assert.throws(() => checkDocument('query X{projectToken{secret}}', schema), /is not in Railway's schema/u);
  assert.throws(() => checkDocument('query X{deployment{id}}', schema), /needs id/u);
  assert.match(HOSTED_RAILWAY_DOCUMENTS.inventory, /variables\(first:200\)\{pageInfo\{hasNextPage\} edges\{node\{name serviceId isSealed\}\}\}/u);
  assert.deepEqual(Object.keys(schema.inputs.VariableCollectionUpsertInput).sort(), ['environmentId', 'projectId', 'replace', 'serviceId', 'skipDeploys', 'variables']);
  const adapter = readFileSync(path.join(ROOT, 'scripts/live-validation-hosted-railway.mjs'), 'utf8');
  const statuses = new Set([...adapter.matchAll(/(?:PENDING = )?\[((?:'[A-Z_]+'(?:, )?)+)\](?:\.includes\(deployment\.status\)|;)/gu)].flatMap(([, items]) => items.match(/[A-Z_]+/gu)));
  assert.ok(statuses.size >= 9 && [...statuses].every(status => schema.enums.DeploymentStatus.includes(status)), [...statuses].join());
  assert.ok(schema.enums.RestartPolicyType.includes('NEVER'));
});

test('the infrastructure file, the inventory check and the roles agree on every service and setting', async () => {
  const stub = `export const defineRailway = work => work; export const github = (repo, options) => ({ repo, ...options }); export const image = name => ({ image: name });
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
      assert.deepEqual([deploy.restartPolicyType, deploy.numReplicas, deploy.sleepApplication, domains], ['NEVER', 1, false, undefined], role);
      // What the file sets, plus what it leaves to the operator and the controller, is exactly what the inventory allows.
      const ignored = variables.ignore.filter(item => item.startsWith(serviceName + '/')).map(item => item.slice(serviceName.length + 1));
      assert.deepEqual([...Object.keys(env), ...ignored, ...(role === 'postgres' ? ['PORT'] : [])].sort(), [...HOSTED_SERVICE_VARIABLES[role]].sort(), role);
      assert.deepEqual({ ...(build ? { dockerfilePath: build.dockerfilePath } : {}), ...(services[serviceName].start ? { startCommand: services[serviceName].start } : {}) }, HOSTED_SERVICE_BUILDS[role], role);
      if (role !== 'postgres') {
        assert.ok(HOSTED_SERVICE_VARIABLES[role].every(item => item === 'PORT' || HOSTED_ROLE_SETTINGS[role].includes(item.slice('ARCANOS_VALIDATION_'.length))), role);
        assert.ok(existsSync(path.join(ROOT, build.dockerfilePath))); assert.equal(source.repo, 'pbjustin/Arcanos');
      } else assert.match(source.image, /@sha256:[a-f0-9]{64}$/u);
      assert.equal(Boolean(volumeMounts), role === 'guard', role);
      // The file has to say that the key exists, but it must not hold one.
      assert.ok(!Object.entries(env).some(([key, value]) => /KEY|TOKEN|PASSWORD/u.test(key) && key !== name && typeof value === 'string'), role);
    }
    assert.deepEqual([services['provider-guard'].env.ARCANOS_VALIDATION_DATA_DIR, Object.keys(services['provider-guard'].volumeMounts), services['candidate-postgres'].source.image], [HOSTED_LEDGER_PATH, [HOSTED_LEDGER_PATH], HOSTED_POSTGRES_IMAGE]);
    assert.ok(!existsSync(path.join(ROOT, '.railway')), 'a file at the root could be applied to production');
  } finally { hooks.deregister(); if (earlier === undefined) delete process.env[name]; else process.env[name] = earlier; }
});
