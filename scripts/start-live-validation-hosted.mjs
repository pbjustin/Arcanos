/**
 * Entry point of every trusted hosted role: guard, ingress or candidate launcher (shared infrastructure).
 *
 * Production launchers never import this file. A role refuses to start with a setting that belongs to another
 * role, with an unrelated credential, or in the production project. It stops by itself, so that nothing keeps
 * running, or costing, when the controller is gone.
 */
import { randomUUID } from 'node:crypto';
import { chownSync, mkdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { assertValidationRoleCredentials } from './live-validation-bootstrap.mjs';
import { LIVE_VALIDATION_PRODUCTION_ENVIRONMENT_ID, LIVE_VALIDATION_PROJECT_ID } from './live-validation-target.mjs';
import { HOSTED_ROLES } from './live-validation-hosted-authorization.mjs';
import { assertHostedTrustedManifest } from './live-validation-hosted-build.mjs';
import { createHostedCandidate } from './live-validation-hosted-candidate.mjs';
import { requireHosted } from './live-validation-hosted-contract.mjs';
import { createHostedGuard } from './live-validation-hosted-guard.mjs';
import { createHostedIngress } from './live-validation-hosted-ingress.mjs';
import { openHostedLedger } from './live-validation-hosted-ledger.mjs';
import { HOSTED_PROFILES } from './live-validation-hosted-profiles.mjs';
import { startHostedPythonClient } from './live-validation-hosted-python-driver.mjs';
import { hostedCode, listenHosted, readHostedPublicKey } from './live-validation-hosted-wire.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PREFIX = 'ARCANOS_VALIDATION_';
const COMMON = ['ROLE', 'CONTROLLER_PUBLIC_KEY', 'TRUSTED_MANIFEST', 'LISTEN_HOST'];
/** The only validation settings that each role accepts. Only the guard's list names a provider key. */
export const HOSTED_ROLE_SETTINGS = Object.freeze({
  guard: [...COMMON, 'DATA_DIR', 'OPENAI_API_KEY', 'PAID_ALLOWANCE_MICRO_USD'],
  ingress: [...COMMON, 'GUARD_ORIGIN', 'CANDIDATE_ORIGIN', 'CANDIDATE_CONTROL_ORIGIN'],
  candidate: [...COMMON, 'GUARD_ORIGIN', 'DATABASE_URL', 'CANDIDATE_SHA', 'PROFILE', 'BACKEND_PORT', 'APP_DIR', 'STATE_DIR', 'CANDIDATE_MANIFEST', 'PSQL']
});
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;
export const HOSTED_LIFETIME_MS = 3_600_000;
export const HOSTED_LINGER_MS = 300_000;
/** How long a new guard waits for one that is still shutting down. */
const LEDGER_LOCK_TIMEOUT_MS = 20_000;
const NODE_USER = 1000; // The unprivileged user of the official Node.js image.
const LAUNCHER_USER = 1001;
const CLIENT_USER = 1002;

export function readHostedRoleSettings(environment) {
  const role = environment[PREFIX + 'ROLE'];
  requireHosted(HOSTED_ROLES.includes(role), 'LIVE_VALIDATION_HOSTED_ROLE_INVALID');
  const names = Object.keys(environment);
  const own = names.filter(name => name.startsWith(PREFIX));
  requireHosted(own.every(name => HOSTED_ROLE_SETTINGS[role].includes(name.slice(PREFIX.length))), 'LIVE_VALIDATION_UNRELATED_CREDENTIAL_FORBIDDEN');
  assertValidationRoleCredentials('hosted', Object.fromEntries(names.filter(name => !own.includes(name)).map(name => [name, ''])));
  requireHosted(environment.RAILWAY_PROJECT_ID !== LIVE_VALIDATION_PROJECT_ID
    && environment.RAILWAY_ENVIRONMENT_ID !== LIVE_VALIDATION_PRODUCTION_ENVIRONMENT_ID
    && ['PROJECT', 'ENVIRONMENT', 'SERVICE', 'DEPLOYMENT'].every(name => UUID.test(environment[`RAILWAY_${name}_ID`] ?? '')), 'DEPLOYMENT_IDENTITY_MISMATCH');
  const settings = Object.fromEntries(own.map(name => [name.slice(PREFIX.length), environment[name]]));
  return { role, settings };
}
function port(value) {
  requireHosted(/^[1-9][0-9]{0,4}$/u.test(value ?? '') && Number(value) <= 65_535, 'LIVE_VALIDATION_PORT_INVALID');
  return Number(value);
}
/** Linux containers start as root only to prepare a directory or to start the candidate as another user. */
function become(user) {
  if (process.getuid?.() !== 0) return;
  process.setgroups([]); process.setgid(user); process.setuid(user);
}

export async function startHostedRole(environment = process.env, { stop = () => process.exit(0) } = {}) {
  const { role, settings } = readHostedRoleSettings(environment);
  const publicKey = readHostedPublicKey(settings.CONTROLLER_PUBLIC_KEY ?? '');
  const manifest = JSON.parse(readFileSync(settings.TRUSTED_MANIFEST ?? '/opt/validation/trusted.json', 'utf8'));
  const identity = { role, bootId: randomUUID(), projectId: environment.RAILWAY_PROJECT_ID, environmentId: environment.RAILWAY_ENVIRONMENT_ID,
    serviceId: environment.RAILWAY_SERVICE_ID, deploymentId: environment.RAILWAY_DEPLOYMENT_ID,
    ...assertHostedTrustedManifest(manifest, { root: ROOT, controllerSha: environment.RAILWAY_GIT_COMMIT_SHA }) };
  const shared = { registry: HOSTED_PROFILES, publicKey, identity };
  const root = process.getuid?.() === 0;

  const born = Date.now();
  let timer;
  const stopAt = time => {
    clearTimeout(timer);
    timer = setTimeout(stop, Math.max(0, Math.min(time, born + HOSTED_LIFETIME_MS) - Date.now()));
    timer.unref(); // It ends the process, so it must not be what keeps a refused start alive.
  };
  stopAt(born + HOSTED_LIFETIME_MS);
  const onAdmitted = deadlineMs => stopAt(deadlineMs + HOSTED_LINGER_MS);
  const listenPort = port(environment.PORT);
  let application; let ledger;
  if (role === 'guard') {
    const directory = settings.DATA_DIR;
    // Railway names the place of an attached volume. Anywhere else, the ledger would end with the container, and every
    // allowance that it had counted would be available again.
    requireHosted(path.isAbsolute(directory ?? '') && environment.RAILWAY_VOLUME_MOUNT_PATH === directory, 'LIVE_VALIDATION_HOSTED_LEDGER_UNAVAILABLE');
    if (root) chownSync(directory, NODE_USER, NODE_USER);
    become(NODE_USER);
    const allowance = settings.PAID_ALLOWANCE_MICRO_USD ?? '0';
    requireHosted(/^(?:0|[1-9][0-9]{0,8})$/u.test(allowance), 'LIVE_VALIDATION_HOSTED_ALLOWANCE_INVALID');
    ledger = openHostedLedger({ file: path.join(directory, 'hosted-ledger.sqlite'), bootId: identity.bootId, lockTimeoutMs: LEDGER_LOCK_TIMEOUT_MS });
    application = createHostedGuard({ ...shared, ledger, apiKey: settings.OPENAI_API_KEY, allowanceMicroUsd: Number(allowance),
      onClose: () => stopAt(Date.now() + HOSTED_LINGER_MS) });
  } else if (role === 'ingress') {
    become(NODE_USER);
    application = createHostedIngress({ ...shared, guardOrigin: settings.GUARD_ORIGIN, candidateOrigin: settings.CANDIDATE_ORIGIN,
      candidateControlOrigin: settings.CANDIDATE_CONTROL_ORIGIN, onAdmitted });
  } else {
    const state = settings.STATE_DIR ?? '/run/arcanos-candidate';
    mkdirSync(state, { recursive: true, mode: 0o700 });
    if (root) chownSync(state, NODE_USER, NODE_USER);
    application = createHostedCandidate({ ...shared, identity: { ...identity, candidateSha: settings.CANDIDATE_SHA }, profileId: settings.PROFILE,
      manifest: JSON.parse(readFileSync(settings.CANDIDATE_MANIFEST ?? '/opt/validation/candidate.json', 'utf8')),
      directory: settings.APP_DIR ?? '/app', state, guardOrigin: settings.GUARD_ORIGIN, databaseUrl: settings.DATABASE_URL,
      backendHost: settings.LISTEN_HOST ?? '::', backendPort: port(settings.BACKEND_PORT), psql: settings.PSQL,
      ...(root ? { user: { uid: NODE_USER, gid: NODE_USER },
        createClient: () => startHostedPythonClient({ directory: '/client', user: { uid: CLIENT_USER, gid: CLIENT_USER } }) } : {}),
      onSpawned: () => become(LAUNCHER_USER), onAdmitted, onExit: () => stopAt(Date.now() + HOSTED_LINGER_MS) });
  }
  const server = await listenHosted(application.handler, { port: listenPort, host: settings.LISTEN_HOST ?? '::' });
  // The run is closed first. Then the lock is given back, so that the next guard can start at once.
  const close = () => { application.stop?.(); application.close?.('ROLE_STOPPED'); ledger?.dispose(); stop(); };
  process.once('SIGTERM', close); process.once('SIGINT', close);
  if (role === 'candidate') {
    // The backend controls its own output and may echo configuration. Never forward it to platform logs.
    await application.start();
  }
  return { server, application, close };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  startHostedRole().then(({ server }) => console.log(`LIVE_VALIDATION_HOSTED_ROLE_READY ${server.port}`), error => {
    console.error(hostedCode(error, 'LIVE_VALIDATION_HOSTED_ROLE_START_BLOCKED'));
    process.exit(1);
  });
}
