/**
 * Catalog of provider-free suites. Every check is a command that this repository already has.
 *
 * The same list serves this computer and the hosted candidate container. A module suite names the dedicated tests of
 * that module. The shared backend evaluation is listed as what it is, and never as acceptance of one module.
 */
import { availableParallelism } from 'node:os';
import { fileURLToPath } from 'node:url';

/** The one database name that the guards of the PostgreSQL suites accept, and the prefix that the migration suite asks for. */
export const SUITE_DATABASE_NAME = 'arcanos_audit_pg18_20260727';
export const SUITE_MIGRATION_DATABASE_NAME = 'arcanos_phase2e_validation';
const POSTGRES_SETTINGS = ['LOCAL_AGENT_HARDENING', 'JOB_CLAIM_FENCING', 'DAG_SNAPSHOT_GENERATION', 'JOB_WORKER_BUDGET', 'WORKER_RUNTIME', 'JOB_STALE_RECOVERY',
  'BACKSTAGE_AUTHORITY_WAIT', 'BACKSTAGE_ROSTER_ATOMICITY', 'BACKSTAGE_STORYLINE_ATOMICITY', 'BACKSTAGE_CANON_STORYLINE_PG18', 'BACKSTAGE_NOTION_PARTITION_PG18',
  'NON_GPT_TERMINAL_RETENTION', 'GPT_ACCESS_DEVICE', 'SELF_HEAL_PREVIEW_OWNERSHIP'];
/** CI gives these two a server of their own, because they end other sessions. */
const SESSION_SETTINGS = ['WORKER_RUNTIME_STARTUP', 'SESSION_SYSTEM'];
const DISPOSABLE = 'disposable-loopback-only';

/**
 * The settings with which the existing suites find their disposable services. A check gets only what it needs. The
 * addresses have to be loopback, because the suites refuse every other one. The hosted container therefore offers its
 * private services on loopback as well.
 */
export function serviceEnvironment(check, { postgres, sessions, redis, python }) {
  const needs = new Set(check.needs); const environment = {};
  const name = setting => setting + '_TEST_DATABASE_URL';
  if (needs.has('postgres') && postgres) {
    const migration = new URL(postgres); migration.pathname = '/' + SUITE_MIGRATION_DATABASE_NAME;
    Object.assign(environment, { ARCANOS_POSTGRES_TESTS_REQUIRE_DATABASE: '1', SELF_HEAL_PREVIEW_OWNERSHIP_CONFIRM_DISPOSABLE: DISPOSABLE,
      ARCANOS_VALIDATION_STARTUP_DATABASE_URL: postgres, ACTION_PLAN_EXECUTION_PG18_INTEGRATION: '1', ACTION_PLAN_EXECUTION_MIGRATION_DATABASE_URL: migration.href },
    Object.fromEntries(POSTGRES_SETTINGS.map(setting => [name(setting), postgres])));
  }
  if (needs.has('postgres-sessions') && sessions) Object.assign(environment, { ARCANOS_POSTGRES_TESTS_REQUIRE_DATABASE: '1' }, Object.fromEntries(SESSION_SETTINGS.map(setting => [name(setting), sessions])));
  if (needs.has('redis') && redis) Object.assign(environment, { AI_RUNTIME_TEST_REDIS_URL: redis + '/15', AI_RUNTIME_TEST_REDIS_CONFIRM_DISPOSABLE: DISPOSABLE,
    PUBLIC_PROVIDER_TEST_REDIS_URL: redis + '/14', PUBLIC_PROVIDER_TEST_REDIS_CONFIRM_DISPOSABLE: DISPOSABLE, ARCANOS_VALIDATION_STARTUP_REDIS_URL: redis + '/0' });
  // The HTTP suites read the first name, the command line client reads the second one.
  if ((needs.has('python') || needs.has('python-daemon')) && python) Object.assign(environment, { PYTHON_EXECUTABLE: python, PYTHON: python });
  return environment;
}

const list = items => Object.freeze([...items]);
/**
 * `needs` names what has to be there: install, packages, build, postgres, postgres-sessions, redis, python, python-daemon.
 * `python` is an interpreter with the few packages of the HTTP tests, `python-daemon` one with the whole daemon installed.
 * `posixOnly` and `nativeWindows` name the only system on which a check can work. Elsewhere it is reported as not run.
 * `network` names an outside address that a check contacts. None of them is a provider.
 */
const check = (id, runner, args, extras = {}) => [id, Object.freeze({ id, runner, args: list(args), cwd: 'candidate', prerequisites: list([]),
  ...extras, needs: list(extras.needs ?? ['install']), ...(extras.covers ? { covers: list(extras.covers) } : {}) })];
const npm = (id, script, extras) => check(id, 'npm', ['run', script], extras);
/** The heap used by the validation compiler. By default Node.js takes half of a small container, and the compiler needs more than that. */
const COMPILER_ENVIRONMENT = Object.freeze({ NODE_OPTIONS: '--max-old-space-size=2048' });
/** A Jest worker can take more than a gigabyte before it is replaced. So there are as many as fit into the memory that is free now, and never more than four. */
export const jestWorkers = (memory = process.availableMemory(), processors = availableParallelism()) =>
  Math.max(1, Math.min(4, processors, Math.floor(memory / (1.5 * 2 ** 30))));
const JEST_ENVIRONMENT = Object.freeze({ JEST_MAX_WORKERS: String(jestWorkers()) });
/** One launcher test compares its temporary directory with that of a child that inherits no TMPDIR. As in CI, both then have to be the usual one. */
const LAUNCHER_ENVIRONMENT = Object.freeze({ ...JEST_ENVIRONMENT, ...(process.platform === 'win32' ? {} : { TMPDIR: '/tmp' }) });
/** Whole test files, chosen by the start of their names. A new test of a module then joins its suite by itself. */
const jest = (id, pattern, extras = {}) => check(id, 'node', ['scripts/run-jest.mjs', '--testPathPatterns=' + pattern, '--coverage=false'],
  { needs: ['install', 'build'], tests: 'jest', env: JEST_ENVIRONMENT, timeoutMs: 600_000, ...extras });
/** The PostgreSQL and Redis suites share one server, so their files run one after the other, as they do in CI. */
const service = (id, pattern, needs, extras = {}) => check(id, 'node', ['scripts/run-jest.mjs', '--testPathPatterns=' + pattern, '--coverage=false', '--runInBand'],
  { needs: ['install', 'build', ...needs], tests: 'jest', timeoutMs: 900_000, ...extras });
const trusted = name => fileURLToPath(new URL(name, import.meta.url));

/** These files need what a GitHub runner has: the right to create symbolic links, which an ordinary Windows account lacks, and bash with jq. */
const RUNNER_TESTS = ['tests/action-plan-execution-schema-contract', 'tests/arcanos-code-analysis-workflow', 'tests/production-git-source-proof', 'tests/repository-registration'];

/** In the order in which they run: whatever fails quickly comes first, and the build comes before everything that needs it. */
export const SUITE_CHECKS = Object.freeze(Object.fromEntries([
  npm('docs-consistency', 'docs:check', { needs: [], timeoutMs: 300_000 }),
  check('docs-local-links', 'npm', ['run', 'docs:links', '--', '--local-only'], { needs: [], timeoutMs: 300_000 }),
  npm('config-railway', 'validate:railway', { needs: [], timeoutMs: 300_000 }),
  npm('config-iac', 'test:railway:iac', { timeoutMs: 300_000 }),
  npm('config-cli-contract', 'validate:backend-cli:contract', { needs: [], timeoutMs: 300_000 }),
  npm('config-sync', 'sync:check', { needs: [], timeoutMs: 300_000 }),
  check('dependencies-lockfile', 'npm', ['ci', '--dry-run', '--ignore-scripts', '--no-audit', '--no-fund'], { needs: [], network: ['registry.npmjs.org'], timeoutMs: 600_000 }),
  check('dependencies-audit', 'node', [trusted('./live-validation-npm-audit.mjs')], { needs: [], network: ['registry.npmjs.org'], timeoutMs: 600_000 }),
  npm('build', 'build', { env: COMPILER_ENVIRONMENT, timeoutMs: 1_200_000 }),
  npm('type-check', 'type-check', { env: COMPILER_ENVIRONMENT, timeoutMs: 900_000 }),
  npm('lint', 'lint', { needs: ['install', 'packages'], timeoutMs: 900_000 }),

  jest('dependencies-tests', 'tests/(check-npm-audit|yaml-)'),
  jest('config-tests', 'tests/(config-integrity|cors-config|env-runtime|environment-|protected-config|runtime-static-config|mock-response-config|prompt-config|gpt-router-config|gpt61-authority-config|query-finetune.config|public-provider-rate-limit-config|unified-config)'),
  npm('startup-app-model-policy', 'test:model-policy:app:e2e', { needs: ['install', 'build'], tests: 'node', timeoutMs: 600_000 }),
  npm('startup-app-heartbeat', 'test:heartbeat:app:e2e', { needs: ['install', 'build'], tests: 'node', timeoutMs: 600_000 }),
  jest('startup-tests', 'tests/(startup-|server-startup|start-railway|app-runtime-worker-startup|production-web-readiness|railway-healthcheck|railway-readiness|public-provider-rate-limit-readiness|public-worker-health|unified-health|openai-provider-health|openai-startup|repository-readiness|notion-startup)'),
  jest('auth-tests', 'tests/(?!gate-r|yaml-|railway-auto)[^/]*(auth(?!ority)|credential|principal|security)'),
  jest('api-tests', 'packages/cli/__tests__/(?!transport-matrix)|tests/(openapi/|api-|(?!gate-r|postgres-|action-plan-execution-schema|system-state-http)[^/]*([.-]routes?[.-]|openapi|http-boundary|-contract[.-]))', { timeoutMs: 900_000 }),
  jest('worker-tests', 'tests/(worker|job|queue|async-|memorySync|openai-worker|local-agent-job)'),
  jest('recovery-tests', 'tests/(?!gate-r)[^/]*(recovery|resilience|shutdown|abort-drain|failure-boundary|kill-switch|dependency-(lifecycle|unavailable)|redis)', { env: LAUNCHER_ENVIRONMENT }),

  jest('core-tests', 'tests/(arcanos-core|chatgpt-core|core-|live-validation-core)', { covers: ['core'] }),
  jest('trinity-tests', 'tests/(trinity|arcanos-pipeline-trinity|worker-trinity|query-finetune-trinity|self-healing-trinity)', { covers: ['trinity'] }),
  jest('clear-tests', 'tests/(clear|reusable-code-audit-clear)', { covers: ['clear'] }),
  jest('booker-tests', 'tests/(backstage|booker-|chatgpt-booker|gpt-dispatch.backstage|job-repository.backstage|job-runner-backstage|moduleConversationPersistence.backstage|railway-backstage-heavy|openapi/backstage)', { covers: ['booker'] }),
  npm('tutor-package', 'validate:tutor-package', { covers: ['tutor'], timeoutMs: 300_000 }),
  jest('tutor-tests', 'tests/(tutor|chatgpt-tutor)', { covers: ['tutor'], timeoutMs: 1_200_000 }),
  jest('gaming-tests', 'tests/(gaming|arcanos-gaming|chatgpt-gaming|gpt-dispatch.gaming|live-validation-gaming|public-gaming|trinity-gaming|openapi/arcanos-gaming)', { covers: ['gaming'], timeoutMs: 1_800_000,
    // One file reads two public pages. It expects no particular answer and also passes without a connection.
    network: ['eldenring.wiki.fextralife.com', 'www.poewiki.net'] }),
  check('daemon-tests', 'python', ['-m', 'pytest', 'daemon-python/tests', '-q', '-p', 'no:cacheprovider'], { needs: ['python-daemon'], tests: 'pytest', covers: ['daemon'],
    nativeWindows: true, optional: true, env: Object.freeze({ PYTHONDONTWRITEBYTECODE: '1' }), timeoutMs: 1_800_000 }),
  jest('daemon-http-tests', 'tests/(api-daemon|daemon-(?!conversation-continuation-pg18))', { needs: ['install', 'build', 'python-daemon'], covers: ['daemon'], timeoutMs: 1_800_000 }),

  jest('api-python-clients', 'tests/system-state-http-boundary|packages/cli/__tests__/transport-matrix', { needs: ['install', 'build', 'python'] }),
  service('database-migrations', 'tests/integration/action-plan-execution-migration', ['postgres']),
  service('database-local-agent', 'tests/integration/local-agent-hardening', ['postgres']),
  service('database-jobs', 'tests/integration/(job-|non-gpt-|worker-runtime)', ['postgres', 'postgres-sessions']),
  service('database-dag', 'tests/(integration/dag-|dag-accounting-e2e)', ['postgres']),
  service('database-devices', 'tests/integration/gpt-access-device-auth', ['postgres']),
  service('database-self-heal', 'tests/integration/self-heal-preview-ownership', ['postgres']),
  service('core-database', 'tests/integration/chatgpt-core', ['postgres'], { covers: ['core'] }),
  service('booker-database', 'tests/integration/backstage-', ['postgres'], { covers: ['booker'] }),
  service('gaming-database', 'tests/integration/gaming-', ['postgres'], { covers: ['gaming'], timeoutMs: 1_800_000 }),
  service('daemon-database', 'tests/daemon-conversation-continuation-pg18', ['postgres', 'python-daemon'], { covers: ['daemon'] }),
  // It leaves its tables behind, and three job suites expect none. Where both groups share one server, it therefore has to come last.
  service('database-sessions', 'tests/integration/session-system', ['postgres-sessions']),
  service('redis-admission', 'tests/integration/public-provider-rate-limit-redis', ['redis']),
  npm('redis-queue', 'test:runtime-redis-integration', { needs: ['install', 'redis'], tests: 'node', timeoutMs: 600_000 }),
  npm('queue-runtime', 'test:runtime-integration', { tests: 'node', timeoutMs: 600_000 }),
  npm('redis-resilience', 'test:redis-resilience', { tests: 'jest', timeoutMs: 600_000 }),
  check('startup-production', 'node', ['--test', trusted('./live-validation-startup.mjs')], { needs: ['install', 'build', 'postgres', 'redis'], tests: 'node', timeoutMs: 900_000 }),
  jest('application-tests', 'tests/[^/]+[.-]integration[.]', { timeoutMs: 1_800_000 }),
  check('unit', 'node', ['scripts/jest-unit-helper.mjs', ...RUNNER_TESTS.map(name => '--testPathIgnorePatterns=' + name)],
    { needs: ['install', 'build', 'python'], tests: 'jest', env: LAUNCHER_ENVIRONMENT, timeoutMs: 3_600_000 }),
  jest('unit-posix', RUNNER_TESTS.join('|'), { posixOnly: true })
]));

const suite = (id, level, title, checks, extras = {}) => [id, Object.freeze({ id, level, title, hosted: true, ...extras, checks: list(new Set(checks)), modules: list(extras.modules ?? []) })];
/** The tests of one module that exist only for it. With `-database` they include those that need a disposable PostgreSQL. */
const moduleSuites = (id, title, checks, databaseCheck, extras = {}) => [suite(id, 1, title + ' without a database', checks, { modules: [id], ...extras }),
  ...(databaseCheck ? [suite(id + '-database', 2, title + ' with PostgreSQL', [...checks, databaseCheck], { modules: [id], ...extras })] : [])];

const DOCS = ['docs-consistency', 'docs-local-links'];
const CONFIG = ['config-railway', 'config-iac', 'config-cli-contract', 'config-sync', 'config-tests'];
const STARTUP_FAST = ['startup-app-model-policy', 'startup-app-heartbeat', 'startup-tests'];
const DATABASE = ['database-migrations', 'database-local-agent', 'database-jobs', 'database-dag', 'database-devices', 'database-self-heal',
  'core-database', 'booker-database', 'gaming-database', 'daemon-database', 'database-sessions'];
const REDIS = ['redis-admission', 'redis-queue', 'queue-runtime', 'redis-resilience'];
const WORKER = ['worker-tests', 'database-jobs', 'redis-queue'];
const AUTH = ['auth-tests', 'database-devices'];
const API = ['config-cli-contract', 'api-tests', 'api-python-clients'];
const RECOVERY = ['recovery-tests', 'database-jobs', 'database-sessions', 'startup-production'];
const STARTUP = ['startup-production'];

export const SUITES = Object.freeze(Object.fromEntries([
  suite('docs', 1, 'Documentation', DOCS),
  suite('types', 1, 'Type checking and source boundaries', ['type-check']),
  suite('lint', 1, 'Linting', ['lint']),
  suite('build', 1, 'Complete build', ['build']),
  suite('dependencies', 1, 'Lockfile, npm audit policy and parser security', ['dependencies-lockfile', 'dependencies-audit', 'dependencies-tests'], { hosted: false }),
  suite('config', 1, 'Configuration', CONFIG),
  suite('startup-fast', 1, 'Compiled app, startup and health without services', STARTUP_FAST),
  suite('maintenance', 1, 'Everything that is quick and needs no service', [...DOCS, ...CONFIG, 'build', 'type-check', 'lint', ...STARTUP_FAST, 'auth-tests', 'api-tests', 'worker-tests', 'recovery-tests']),
  suite('unit', 1, 'All unit tests of the root workspace, which takes much longer', ['unit', 'unit-posix'], { hosted: false }),

  suite('database', 2, 'Migrations, connections and every PostgreSQL suite of CI', DATABASE),
  suite('redis', 2, 'Redis admission, the BullMQ queue and lost connections', REDIS),
  suite('worker', 2, 'Worker process, job claims and queues', WORKER),
  suite('auth', 2, 'Authentication and device credentials', AUTH),
  suite('api', 2, 'Routes, contracts and OpenAPI', API),
  suite('recovery', 2, 'Failure handling and recovery', RECOVERY),
  suite('startup', 2, 'The production start as web and worker', STARTUP),
  suite('integration', 2, 'All of level 2', [...DATABASE, ...REDIS, ...WORKER, ...AUTH, ...API, ...RECOVERY, ...STARTUP, 'application-tests'], { hosted: false }),

  ...moduleSuites('core', 'Core', ['core-tests'], 'core-database'),
  ...moduleSuites('daemon', 'Python daemon', ['daemon-tests', 'daemon-http-tests'], 'daemon-database', { hosted: false }),
  ...moduleSuites('gaming', 'Gaming', ['gaming-tests'], 'gaming-database'),
  ...moduleSuites('booker', 'Booker', ['booker-tests'], 'booker-database'),
  ...moduleSuites('tutor', 'Tutor', ['tutor-package', 'tutor-tests']),
  ...moduleSuites('trinity', 'Trinity', ['trinity-tests']),
  ...moduleSuites('clear', 'CLEAR', ['clear-tests'])
]));

/** A check that cannot work on this system is named with the reason. It needs nothing, and it never counts as covered. */
function forPlatform(item, platform) {
  const reason = item.posixOnly && platform === 'win32' ? 'LIVE_VALIDATION_POSIX_RUNNER_REQUIRED'
    : item.nativeWindows && platform !== 'win32' ? 'LIVE_VALIDATION_NATIVE_WINDOWS_REQUIRED' : undefined;
  return reason ? Object.freeze({ ...item, needs: list([]), optional: true, skipReason: reason }) : item;
}

/**
 * The checks of the named suites, each once and in catalog order. The ids and `needs` are the same on every system,
 * because the plan of a hosted run may be made on another one. Only the reason not to run depends on `platform`.
 */
export function selectSuites(ids, { platform = process.platform } = {}) {
  if (!Array.isArray(ids) || ids.length === 0 || ids.some(id => !Object.hasOwn(SUITES, id))) {
    throw Object.assign(new Error('LIVE_VALIDATION_SUITE_UNKNOWN'), { code: 'LIVE_VALIDATION_SUITE_UNKNOWN' });
  }
  const suites = ids.map(id => SUITES[id]);
  const wanted = new Set(suites.flatMap(item => item.checks));
  // The build check leaves behind what the checks after it need, so nobody has to build before it.
  const provided = wanted.has('build') ? ['packages', 'build'] : [];
  const checks = Object.values(SUITE_CHECKS).filter(item => wanted.has(item.id))
    .map(item => provided.some(need => item.needs.includes(need)) ? Object.freeze({ ...item, needs: list(item.needs.filter(need => !provided.includes(need))) }) : item);
  return { suites, checks: checks.map(item => forPlatform(item, platform)), needs: new Set(checks.flatMap(item => item.needs)), level: Math.max(...suites.map(item => item.level)),
    modules: [...new Set(suites.flatMap(item => item.modules))] };
}
