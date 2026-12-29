/** Reviewed coverage for the local universal validation controller. */
import {
  LIVE_VALIDATION_CORE_DIAGNOSTIC_MAX_REQUESTS, LIVE_VALIDATION_CORE_DIAGNOSTIC_PROFILE,
  LIVE_VALIDATION_CORE_HONESTY_LIMITS, LIVE_VALIDATION_CORE_HONESTY_PROFILE,
  LIVE_VALIDATION_CORE_PROFILE, LIVE_VALIDATION_CORE_REGRESSION_LIMITS, LIVE_VALIDATION_CORE_REGRESSION_MODELS,
  LIVE_VALIDATION_CORE_REGRESSION_PROFILE, LIVE_VALIDATION_CORE_REPLACEMENT_LIMITS,
  LIVE_VALIDATION_CORE_REPLACEMENT_MODELS, LIVE_VALIDATION_CORE_REPLACEMENT_PROFILE, LIVE_VALIDATION_CORE_HONESTY_MODELS,
  LIVE_VALIDATION_DAEMON_LIMITS, LIVE_VALIDATION_DAEMON_MODELS, LIVE_VALIDATION_DAEMON_PROFILE,
  LIVE_VALIDATION_DAEMON_RESILIENCE_LIMITS, LIVE_VALIDATION_DAEMON_RESILIENCE_PROFILE,
  liveValidationCoreCaseIds, liveValidationCorePrNumber
} from './live-validation-core-policy.mjs';
import { coordinatedLimits, COORDINATED_LIMITS, COORDINATED_PROFILE,
  LIVE_VALIDATION_SEMANTIC_LIMITS, LIVE_VALIDATION_SEMANTIC_PROFILE } from './live-validation-budget.mjs';
import { summarizeChecks, verdictOfChecks } from './live-validation-checks.mjs';
import { selectSuites, SUITES } from './live-validation-suites.mjs';
import { LIVE_VALIDATION_HARD_LIMITS } from './live-validation-target.mjs';

export { universalOfflineEnvironment } from './live-validation-checks.mjs';

const RAILWAY = Object.freeze(['railway']);
const LOCAL = Object.freeze(['local']);
const OFFLINE = Object.freeze([]);

function profile(domain, targets, filename, extras = {}) {
  return Object.freeze({ domain, targets, ...(filename ? { fixture: 'examples/live-validation/' + filename } : {}), ...extras });
}

function historicalCore(name, filename, { models, limits } = {}) {
  return profile('core', RAILWAY, filename, {
    historicalPrNumber: liveValidationCorePrNumber(name),
    limits: limits ?? Object.freeze({
      ...LIVE_VALIDATION_HARD_LIMITS,
      maxWorkflows: liveValidationCoreCaseIds(name).length,
      ...(name === LIVE_VALIDATION_CORE_DIAGNOSTIC_PROFILE ? { maxRequests: LIVE_VALIDATION_CORE_DIAGNOSTIC_MAX_REQUESTS } : {})
    }),
    ...(models ? { models } : {})
  });
}

export const UNIVERSAL_PROFILES = Object.freeze({
  [COORDINATED_PROFILE]: profile('gaming', LOCAL, COORDINATED_PROFILE + '-profiles.json', { limits: COORDINATED_LIMITS }),
  [LIVE_VALIDATION_SEMANTIC_PROFILE]: profile('gaming', LOCAL, 'gaming-semantic-v2-profiles.json', { limits: LIVE_VALIDATION_SEMANTIC_LIMITS }),
  'gaming-guide': profile('gaming', LOCAL, 'profiles.json', { limits: LIVE_VALIDATION_HARD_LIMITS }),
  'gaming-gta-iv': profile('gaming', LOCAL, 'gta-iv-profiles.json', { limits: LIVE_VALIDATION_HARD_LIMITS }),
  'gaming-gta-iv-dual': profile('gaming', LOCAL, 'gta-iv-dual-profiles.json', { limits: LIVE_VALIDATION_HARD_LIMITS }),
  [LIVE_VALIDATION_CORE_REGRESSION_PROFILE]: profile('core', LOCAL, 'core-regression-profiles.json', {
    limits: LIVE_VALIDATION_CORE_REGRESSION_LIMITS, models: LIVE_VALIDATION_CORE_REGRESSION_MODELS
  }),
  [LIVE_VALIDATION_CORE_HONESTY_PROFILE]: profile('core', LOCAL, undefined, {
    limits: LIVE_VALIDATION_CORE_HONESTY_LIMITS, models: LIVE_VALIDATION_CORE_HONESTY_MODELS
  }),
  [LIVE_VALIDATION_CORE_PROFILE]: historicalCore(LIVE_VALIDATION_CORE_PROFILE, 'core-context-preservation-profiles.json'),
  [LIVE_VALIDATION_CORE_DIAGNOSTIC_PROFILE]: historicalCore(LIVE_VALIDATION_CORE_DIAGNOSTIC_PROFILE, 'core-context-diagnostic-profiles.json'),
  [LIVE_VALIDATION_CORE_REPLACEMENT_PROFILE]: historicalCore(LIVE_VALIDATION_CORE_REPLACEMENT_PROFILE, 'core-context-diagnostic-profiles.json', {
    limits: LIVE_VALIDATION_CORE_REPLACEMENT_LIMITS, models: LIVE_VALIDATION_CORE_REPLACEMENT_MODELS
  }),
  [LIVE_VALIDATION_DAEMON_PROFILE]: profile('daemon', LOCAL, 'daemon-windows-profiles.json', {
    nativeWindows: true, limits: LIVE_VALIDATION_DAEMON_LIMITS, models: LIVE_VALIDATION_DAEMON_MODELS
  }),
  [LIVE_VALIDATION_DAEMON_RESILIENCE_PROFILE]: profile('daemon', LOCAL, 'daemon-windows-resilience-profiles.json', {
    nativeWindows: true, nativeHostOnly: true, limits: LIVE_VALIDATION_DAEMON_RESILIENCE_LIMITS, models: LIVE_VALIDATION_DAEMON_MODELS
  }),
  'tutor-regression': profile('tutor', OFFLINE),
  'booker-regression': profile('booker', OFFLINE),
  'trinity-regression': profile('trinity', OFFLINE),
  'clear-regression': profile('clear', OFFLINE),
  'shared-backend-regression': profile('shared-backend', OFFLINE),
  'cross-domain-regression': profile('cross-domain', OFFLINE)
});

const DEFAULT_PROFILES = Object.freeze({
  core: [LIVE_VALIDATION_CORE_REGRESSION_PROFILE],
  gaming: ['gaming-guide'],
  tutor: ['tutor-regression'],
  booker: ['booker-regression'],
  daemon: [LIVE_VALIDATION_DAEMON_PROFILE, LIVE_VALIDATION_DAEMON_RESILIENCE_PROFILE],
  trinity: ['trinity-regression'],
  clear: ['clear-regression'],
  'shared-backend': ['shared-backend-regression'],
  'cross-domain': ['cross-domain-regression']
});
export const UNIVERSAL_DOMAINS = Object.freeze(Object.keys(DEFAULT_PROFILES));
const DOMAIN_PATHS = Object.freeze({
  core: /arcanos[-_]?core|chatgpt[-_]?core|livevalidationcore|live-validation-core|core-(?:authority|context|global|adversarial|regression)/u,
  gaming: /gaming|gta-iv/u,
  tutor: /tutor/u,
  booker: /backstage|booker|(?:^|[/_-])hrc(?:[/_.-]|$)/u,
  daemon: /daemon-python\/|live-validation-daemon|local-daemon-resilience|livevalidationdaemon|daemon-conversation/u,
  trinity: /trinity/u,
  clear: /(?:^|[/_-])clear(?:[/_.-]|[a-z0-9]*\.test)|clearaudit|clear2/u
});
const SHARED_PATH = /^(?:src\/(?:app\.ts$|server\.ts$|start-server\.ts$|platform\/|transport\/|workers\/|core\/(?:db|adapters|logic)\/|shared\/(?!gaming\/))|packages\/|workers\/|arcanos-ai-runtime\/|migrations\/|prisma\/|(?:contracts|openapi|schemas)\/|infra\/live-validation\/|\.github\/workflows\/|scripts\/(?:evaluation\/|live-validation-(?:budget|provider|controller|target|universal)|start-live-validation-runtime)|package(?:-lock)?\.json$)/u;
// Both files are consumed by compose-gaming-skill.mjs.
const GAMING_SKILL_INSTRUCTION_PATH = /^docs\/gpt\/arcanos-gaming-hybrid(?:-v2)?\.instructions\.md$/u;
function isDocumentationPath(file) {
  return !GAMING_SKILL_INSTRUCTION_PATH.test(file)
    && /\.(?:md|rst)$/u.test(file)
    && (file.startsWith('docs/') || !file.includes('/') || /\/readme\.(?:md|rst)$/u.test(file));
}

export function detectUniversalDomains(changedFiles) {
  const affected = new Set();
  for (const name of changedFiles) {
    const file = name.toLowerCase();
    if (isDocumentationPath(file)) continue;
    const matches = Object.entries(DOMAIN_PATHS).filter(([, pattern]) => pattern.test(file));
    for (const [domain] of matches) affected.add(domain);
    if (SHARED_PATH.test(file) || matches.length === 0 || matches.some(([domain]) => domain === 'trinity' || domain === 'clear')) {
      affected.add('shared-backend');
    }
  }
  if (affected.has('shared-backend')) for (const domain of UNIVERSAL_DOMAINS) affected.add(domain);
  return UNIVERSAL_DOMAINS.filter(domain => affected.has(domain));
}

const offlineGate = (id, runner, args, prerequisites = [], extras = {}) => (
  { id, runner, args, prerequisites, cwd: 'candidate', ...extras }
);

// These need POSIX file permissions. Every other suite of the candidate runs on both systems, so none has to be listed.
const POSIX_RUNTIME_SUITES = ['bootstrap', 'contract', 'controller', 'workflow'];
const runtimeSuiteArgs = names => ['--test', `scripts/live-validation-${names}.test.mjs`];

function offlineGates(domains, checkout, platform, gamingInstructionsChanged) {
  const gates = [];
  if (domains.some(domain => domain !== 'daemon')) {
    gates.push(offlineGate('backend-evaluation', 'node', [
      'scripts/evaluation/run.mjs', '--checkout', checkout, '--format', 'json',
      ...(domains.some(domain => ['core', 'trinity', 'cross-domain'].includes(domain)) ? ['--observe-core-stages'] : [])
    ], ['shared-packages'], { cwd: 'trusted', evidence: 'backend-evaluation' }));
  }
  if (domains.some(domain => ['core', 'gaming', 'daemon', 'shared-backend', 'cross-domain'].includes(domain))) {
    if (platform === 'win32') {
      gates.push(offlineGate('live-runtime-regressions', 'node', runtimeSuiteArgs(`!(${POSIX_RUNTIME_SUITES.join('|')})`), [], { tests: 'node' }));
      gates.push(offlineGate('live-validation-posix-regressions', 'node', runtimeSuiteArgs(`@(${POSIX_RUNTIME_SUITES.join('|')})`),
        [], { optional: true, skipReason: 'LIVE_VALIDATION_POSIX_RUNNER_REQUIRED', tests: 'node' }));
    } else {
      gates.push(offlineGate('live-runtime-regressions', 'node', runtimeSuiteArgs('*'), [], { tests: 'node' }));
    }
  }
  if (gamingInstructionsChanged || domains.includes('gaming') || domains.includes('cross-domain')) {
    gates.push(offlineGate('gaming-regressions', 'node', [
      'scripts/run-jest.mjs', '--runInBand', '--runTestsByPath',
      'tests/live-validation-gaming-adapter.test.ts', 'tests/trinity-gaming-intake.test.ts',
      'tests/chatgpt-gaming-contract.test.ts', 'tests/gaming-skill-composition.test.ts', '--coverage=false'
    ], ['shared-packages'], { covers: ['gaming'], tests: 'jest' }));
  }
  if (domains.includes('trinity') || domains.includes('clear') || domains.includes('cross-domain')) {
    gates.push(offlineGate('trinity-clear-regressions', 'node', [
      'scripts/run-jest.mjs', '--runInBand', '--runTestsByPath',
      'tests/trinity-cancellation.test.ts', 'tests/trinity-model-policy.e2e.test.ts',
      'tests/trinity-final-output-integrity.test.ts', 'tests/clear-audit-routing.test.ts',
      'tests/clear-audit-provider-routing.test.ts', '--coverage=false'
    ], ['shared-packages'], { covers: ['trinity', 'clear'], tests: 'jest' }));
  }
  if (domains.includes('daemon') || domains.includes('cross-domain')) {
    gates.push(offlineGate('daemon-driver-regressions', 'python', [
      '-m', 'pytest', 'daemon-python/tests/test_windows_daemon_live_validation_driver.py',
      'daemon-python/tests/test_backend_client_chat.py', '-q'
    ], ['daemon-python'], { covers: ['daemon'], tests: 'pytest', needs: ['python-daemon'] }));
    gates.push(offlineGate('native-windows-acceptance', 'python', [
      '-m', 'pytest', 'daemon-python/tests/test_automatic_conversation_recovery.py',
      'daemon-python/tests/test_native_acceptance_observers.py', '-q'
    ], ['daemon-python'], { nativeWindows: true, optional: true, covers: ['daemon'], tests: 'pytest', needs: ['python-daemon'] }));
  }
  return gates;
}

function execution(name, target, prNumber, platform, nativeWindows, gamingCase) {
  const { domain, targets, historicalPrNumber, nativeWindows: requiresWindows, nativeHostOnly, limits } = UNIVERSAL_PROFILES[name];
  const requirements = [
    'exact-pr-head', 'reviewed-profile', 'verified-artifact',
    ...(requiresWindows ? ['native-windows-driver'] : []),
    ...(limits ? ['dedicated-validation-provider-credential', 'aggregate-paid-authorization'] : [])
  ];
  let reason;
  if (historicalPrNumber !== undefined && historicalPrNumber !== prNumber) reason = 'HISTORICAL_PR_REQUIRED';
  else if (targets.length === 0) reason = 'PROVIDER_FREE_PROFILE_ONLY';
  else if (!targets.includes(target)) reason = 'PROFILE_TARGET_UNSUPPORTED';
  else if ((nativeHostOnly && platform !== 'win32') || (requiresWindows && !nativeWindows)) reason = 'NATIVE_WINDOWS_REQUIRED';
  return {
    domain, profile: name, target, requirements,
    ...(reason ? { status: 'NOT_SUPPORTED', reason } : { status: 'PLANNED', limits }),
    ...(name === COORDINATED_PROFILE && gamingCase !== undefined
      ? { gamingCase, limits: coordinatedLimits(gamingCase) } : {})
  };
}

/**
 * What one job needs in the mode in which it is really used. Only a paid run needs a provider credential and an
 * authorization, and only a pull request has a head that can move.
 */
export function executionRequirements({ profile, source, mode, rehearse = false }) {
  const { nativeWindows, historicalPrNumber } = UNIVERSAL_PROFILES[profile];
  const paid = mode === 'paid';
  return [historicalPrNumber !== undefined || source === 'pr' ? 'exact-pr-head' : source === 'local' ? 'exact-local-snapshot' : 'exact-commit',
    'reviewed-profile', ...(paid || rehearse ? ['verified-artifact', 'clean-candidate-build'] : []),
    ...(nativeWindows && (paid || rehearse) ? ['native-windows-driver'] : []),
    ...(paid ? ['dedicated-validation-provider-credential', 'aggregate-paid-authorization', 'dedicated-key-stdin'] : [])];
}

/**
 * What was really tested of each selected module. Shared checks run for every module, so they are never reported as
 * acceptance of one of them.
 */
export function moduleCoverage(modules, checks) {
  return modules.filter(module => !['shared-backend', 'cross-domain'].includes(module)).map(module => {
    const dedicated = checks.filter(check => check.covers?.includes(module));
    const ran = dedicated.filter(check => check.tests);
    const sum = key => ran.reduce((total, check) => total + (check.tests[key] ?? 0), 0);
    return { module, scope: dedicated.length ? 'DEDICATED_TESTS' : 'SHARED_CHECKS_ONLY',
      status: dedicated.length ? verdictOfChecks(dedicated).status : 'NOT_COVERED',
      checks: dedicated.map(check => check.id), tests: { passed: sum('passed'), failed: sum('failed'), skipped: sum('skipped') },
      ...(dedicated.length ? {} : { note: `Only shared backend checks ran. Dedicated tests: --suite ${module} or --domain ${module}.` }),
      ...(summarizeChecks(dedicated).optionalNotRun.length ? { optionalNotRun: summarizeChecks(dedicated).optionalNotRun } : {}) };
  });
}

export function selectUniversalValidation({
  changedFiles, domains = [], modules = domains, profiles = [], target, prNumber, gamingCase, checkout = '.',
  platform = process.platform, nativeWindows = platform === 'win32'
}) {
  if (!Array.isArray(changedFiles) || !changedFiles.every(file => typeof file === 'string' && file.length > 0)
    || !Array.isArray(domains) || domains.some(domain => !UNIVERSAL_DOMAINS.includes(domain))
    || !Array.isArray(profiles) || profiles.some(name => !Object.hasOwn(UNIVERSAL_PROFILES, name))
    || target !== 'local'
    || (profiles.includes(COORDINATED_PROFILE) && prNumber !== 1631)
    || ((profiles.includes(LIVE_VALIDATION_SEMANTIC_PROFILE) || profiles.includes(COORDINATED_PROFILE))
      && (profiles.length !== 1 || domains.some(domain => domain !== 'gaming')))
    || (profiles.includes(LIVE_VALIDATION_CORE_HONESTY_PROFILE)
      && (profiles.length !== 1 || domains.some(domain => domain !== 'core')))) {
    throw Object.assign(new Error('LIVE_VALIDATION_SELECTION_INVALID'), { code: 'LIVE_VALIDATION_SELECTION_INVALID' });
  }

  if (changedFiles.length > 0 && changedFiles.every(file => isDocumentationPath(file.toLowerCase()))) {
    return {
      domains: [], detectedDomains: [], documentationOnly: true, executions: [],
      offlineGates: [
        offlineGate('docs-consistency', 'npm', ['run', 'docs:check']),
        offlineGate('docs-local-links', 'npm', ['run', 'docs:links', '--', '--local-only'])
      ]
    };
  }

  const detectedDomains = detectUniversalDomains(changedFiles);
  const explicitlySelected = [...new Set([...domains, ...profiles.map(name => UNIVERSAL_PROFILES[name].domain)])];
  const selected = new Set(explicitlySelected.length ? explicitlySelected : detectedDomains);
  if (detectedDomains.includes('cross-domain') || selected.has('shared-backend')) selected.add('cross-domain');

  const names = new Set(profiles);
  for (const domain of explicitlySelected.length ? domains : detectedDomains) {
    if (!profiles.some(name => UNIVERSAL_PROFILES[name].domain === domain)) {
      for (const name of DEFAULT_PROFILES[domain]) names.add(name);
    }
  }
  if (selected.has('cross-domain')) names.add('cross-domain-regression');

  const chosen = UNIVERSAL_DOMAINS.filter(domain => selected.has(domain));
  const gamingInstructionsChanged = changedFiles.some(file => GAMING_SKILL_INSTRUCTION_PATH.test(file.toLowerCase()));
  const gates = offlineGates(chosen, checkout, platform, gamingInstructionsChanged);
  // Whoever names a module gets its own tests, too. A module that a shared change merely reaches keeps the shared checks.
  const named = modules.filter(module => Object.hasOwn(SUITES, module));
  if (named.length) gates.push(...selectSuites(named, { platform }).checks.filter(check => gates.every(gate => gate.id !== check.id)));
  return {
    domains: chosen, detectedDomains, documentationOnly: false,
    offlineGates: gates,
    executions: [...names].map(name => execution(name, target, prNumber, platform, nativeWindows, gamingCase))
  };
}
