/**
 * Compare what this repository tracks about production with what a validation really ran.
 *
 * It reads tracked files and nothing else. No row asks Railway, so a value that only Railway knows stays NOT_VERIFIED.
 * SAME means that a tracked setting and the validation agree. It is no proof that production runs with that setting,
 * and a list without a difference is no proof of production parity.
 */
import { isHostedEnvironmentNameAllowed } from './live-validation-hosted-contract.mjs';

export const PARITY_SCOPE = 'TRACKED_CONFIGURATION_ONLY';
const PLACEHOLDER = /^\$[A-Z][A-Z0-9_]*$/u;
/** Only a worker reads these. Without one, a value would say nothing. */
const WORKER_SETTING = /^(?:JOB_WORKER_|QUEUE_)/u;
const PRIVATE = 'set for this run';
const ONLY_RAILWAY = 'The repository names only a placeholder. Its value is known on Railway alone.';
const NO_BACKEND = 'No backend process runs in this validation.';
/** Why a known difference exists. A difference without an entry here is reported all the same. */
const REASONS = Object.freeze({
  'build.builder': 'The validation builds in another way, so the operating system and its libraries can be others than in production.',
  'build.dockerfilePath': 'The validation image uses its own Dockerfile with a restricted runtime.',
  'build.command': 'The validation did not build the candidate with this command.',
  'deploy.startCommand': 'The validation starts the compiled entry itself, behind a preload that limits its destinations. The integrity gate and the launcher of production do not run.',
  'deploy.healthcheckTimeout': 'The validation waits for another time.',
  'deploy.drainingSeconds': 'The validation ends its processes at once. It does not show how production drains.',
  'deploy.restartPolicyType': 'A process that starts again would be another one than the one that was admitted.',
  'deploy.restartPolicyMaxRetries': 'The validation starts nothing again.',
  RAILWAY_ENVIRONMENT: 'A validation never says that it is production.'
});

const prefixed = (prefix, values = {}) => Object.fromEntries(Object.entries(values).map(([name, value]) => [prefix + name, value]));

/** What production is expected to be, as far as tracked files say it. `readText` gets a path from the root of the repository. */
export function readProductionExpectations(readText) {
  const { build, deploy, validation } = JSON.parse(readText('.railway/settings.json')); const { engines } = JSON.parse(readText('package.json'));
  return { build: { 'build.builder': build.builder, 'build.dockerfilePath': build.dockerfilePath, 'build.command': build.buildCommand, 'build.node': engines.node, ...prefixed('build.env.', validation.buildEnv) },
    deploy: { ...prefixed('deploy.', Object.fromEntries(['startCommand', 'healthcheckPath', 'healthcheckTimeout', 'drainingSeconds', 'restartPolicyType', 'restartPolicyMaxRetries'].map(name => [name, deploy[name]]))),
      'deploy.processes': 'web and worker, each in its own service' },
    variables: { ...validation.variables } };
}

/** The effective settings of a hosted profile, taken from the files that its image and its services are made of. */
export function hostedProfileSettings(profile, readText) {
  const image = readText('infra/live-validation/hosted/candidate.Dockerfile').replaceAll('\r\n', '\n');
  const { build: { buildCommand }, validation: { buildEnv: env } } = JSON.parse(readText('.railway/settings.json')); const { infrastructure, candidate } = profile;
  const stage = /^FROM base AS build$[\s\S]*?(?=^FROM )/mu.exec(image)?.[0] ?? '';
  const given = name => new RegExp(`\\b${name}=["']?([^\\s"']+)`, 'u').exec(stage)?.[1] ?? null;
  return { build: { ...prefixed('build.env.', Object.fromEntries(Object.keys(env).map(name => [name, given(name)]))), 'build.builder': 'DOCKERFILE', 'build.dockerfilePath': 'infra/live-validation/hosted/candidate.Dockerfile', 'build.command': image.replaceAll(/\s*\\\n\s*/gu, ' ').includes(buildCommand) ? buildCommand : null, 'build.node': /^FROM node:(\d+\.\d+\.\d+)-alpine@/mu.exec(image)?.[1] ?? null },
    processes: profile.suite ? [] : ['web', ...(infrastructure.workers ? ['worker'] : [])], separateProcesses: false,
    deploy: { 'deploy.startCommand': 'node ' + candidate.entry, 'deploy.healthcheckPath': candidate.readinessPath, 'deploy.healthcheckTimeout': 180, 'deploy.drainingSeconds': 0, 'deploy.restartPolicyType': 'NEVER', 'deploy.restartPolicyMaxRetries': 0 },
    variables: { ...candidate.environment },
    generated: [...candidate.generatedSecrets, 'OPENAI_API_KEY', 'OPENAI_BASE_URL', 'PORT', 'ARC_LOG_PATH', ...(infrastructure.postgres ? ['DATABASE_URL'] : []), ...(infrastructure.redis ? ['REDIS_URL'] : [])] };
}
/**
 * The effective settings of a run on this computer. `processes` are the roles that really ran, `variables` what they were
 * given, and `generated` the names that got a value made up for this run. What the caller leaves out was not observed.
 */
export function localRunSettings({ node = process.versions.node, buildCommand, startCommand, readinessPath, processes = [], variables = {}, generated = [] }) {
  return { build: { 'build.builder': 'LOCAL', 'build.command': buildCommand, 'build.node': node }, processes, separateProcesses: true,
    deploy: { 'deploy.startCommand': startCommand, 'deploy.healthcheckPath': readinessPath, 'deploy.restartPolicyType': 'NEVER', 'deploy.restartPolicyMaxRetries': 0 }, variables, generated };
}

/**
 * The effective settings of the check that starts both roles as production does. It takes every literal value from
 * the validation defaults in the IaC settings, and makes up whatever only Railway knows. A test compares this list with the check.
 */
export const STARTUP_CHECK = 'startup-production';
export function startupCheckSettings(readText, build = {}) {
  const { variables } = JSON.parse(readText('.railway/settings.json')).validation;
  return localRunSettings({ ...build, startCommand: 'node scripts/start-railway-service-with-integrity.mjs', readinessPath: '/readyz', processes: ['web', 'worker'],
    variables: { ...Object.fromEntries(Object.entries(variables).filter(([, value]) => !PLACEHOLDER.test(value))), PUBLIC_PROVIDER_RATE_LIMIT_NAMESPACE: 'validation-startup' },
    generated: ['ARC_LOG_PATH', 'ARC_MEMORY_PATH', 'REDIS_URL', 'DATABASE_URL', 'PORT', 'OPENAI_API_KEY', 'OPENAI_BASE_URL', 'AI_MODEL', 'ARCANOS_PROCESS_KIND', 'RUN_WORKERS', 'ARCANOS_GPT_ACCESS_BASE_URL', 'ARCANOS_GPT_ACCESS_TOKEN',
      'ARCANOS_GPT_ACCESS_SCOPES', 'ARCANOS_JOB_READ_CAPABILITY_SECRET'] });
}

/** An address or a credential of a run is disposable, but a report is shared. It says only that there was one. */
const isPublic = (name, value) => /^(?:build|deploy)\./u.test(name)
  || isHostedEnvironmentNameAllowed(name) && /^[A-Za-z0-9][A-Za-z0-9._/-]{0,39}$/u.test(value) && !/[A-Za-z0-9_-]{24}/u.test(value);
const shown = (name, value) => value === undefined || value === null ? null : value === PRIVATE || isPublic(name, String(value)) ? value : PRIVATE;
const describeProcesses = (kinds, separate) => kinds.length > 1 ? `web and worker, ${separate ? 'each in its own process' : 'together in one container'}` : kinds[0] + ' only';

/**
 * One row for each tracked setting, and one for each setting that only the validation makes. `effective` is what one of
 * the two functions above returns. A key that is missing there was not observed. One that is `null` is not set.
 */
export function compareWithProduction(expectations, effective) {
  const { processes = [], separateProcesses = false, generated = [] } = effective; const rows = [];
  const add = (setting, expected, actual, status, reason) => { rows.push({ setting, expected: expected ?? null, effective: shown(setting, actual), status, reason }); };
  const compare = (setting, expected, actual) => {
    if (actual === undefined) add(setting, expected, null, 'NOT_VERIFIED', 'This validation does not report it.');
    else if (actual !== null && String(actual) === String(expected)) add(setting, expected, actual, 'SAME', 'The tracked setting and the validation agree.');
    else add(setting, expected, actual, 'DIFFERENT', REASONS[setting] ?? (actual === null ? 'The validation does not set it, so the default of the code applies.' : 'The validation uses another value.'));
  };
  for (const [setting, expected] of Object.entries(expectations.build)) compare(setting, expected, effective.build[setting]);
  for (const [setting, expected] of Object.entries(expectations.deploy)) {
    if (!processes.length) add(setting, expected, null, 'NOT_VERIFIED', NO_BACKEND);
    else if (setting === 'deploy.processes') {
      add(setting, expected, describeProcesses(processes, separateProcesses), 'DIFFERENT', processes.length === 1 ? 'Nothing takes jobs from the queue here, so the way of a job through a worker is not covered.'
        : 'Both roles run, but not as two services with limits, restarts and a network of their own.');
    } else compare(setting, expected, effective.deploy[setting]);
  }
  for (const [name, expected] of Object.entries(expectations.variables)) {
    const actual = generated.includes(name) ? PRIVATE : effective.variables[name] ?? null;
    if (!processes.length) add(name, expected, null, 'NOT_VERIFIED', NO_BACKEND);
    else if (PLACEHOLDER.test(expected)) add(name, expected, actual, 'NOT_VERIFIED', ONLY_RAILWAY);
    else if (WORKER_SETTING.test(name) && !processes.includes('worker')) add(name, expected, actual, 'NOT_VERIFIED', 'Only a worker reads it, and none runs in this validation.');
    else compare(name, expected, actual);
  }
  // What the validation sets although no tracked file says so for production. The effect of such a setting is easy to overlook.
  const own = Object.keys(effective.variables).filter(name => !Object.hasOwn(expectations.variables, name)).sort();
  for (const name of processes.length ? own : []) add(name, null, effective.variables[name], 'NOT_VERIFIED', 'Only the validation sets it. No tracked file says what production uses.');
  const count = status => rows.filter(row => row.status === status).length;
  return { scope: PARITY_SCOPE, productionRead: false, same: count('SAME'), different: count('DIFFERENT'), notVerified: count('NOT_VERIFIED'), rows };
}
