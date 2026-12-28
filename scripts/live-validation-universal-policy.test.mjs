import assert from 'node:assert/strict';
import fs, { globSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { readLiveValidationProfiles } from './live-validation-profiles.mjs';
import { SUITES } from './live-validation-suites.mjs';
import { detectUniversalDomains, executionRequirements, moduleCoverage, selectUniversalValidation, universalOfflineEnvironment,
  UNIVERSAL_DOMAINS, UNIVERSAL_PROFILES } from './live-validation-universal-policy.mjs';

const checkout = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const select = options => selectUniversalValidation({ changedFiles: [], target: 'local', prNumber: 1620,
  platform: 'win32', checkout, ...options });
const routes = plan => plan.executions.map(({ profile, target, status, reason }) => [profile, target, status, reason]);

test('provider-free documentation changes select documentation gates and zero paid profiles', () => {
  const plan = select({ changedFiles: ['docs/LIVE_VALIDATION.md', 'docs/GAMING_GUIDE_ASSISTANCE.md', 'README.md'] });
  assert.equal(plan.documentationOnly, true);
  assert.deepEqual(plan.domains, []);
  assert.deepEqual(plan.executions, []);
  assert.deepEqual(plan.offlineGates.map(gate => gate.id), ['docs-consistency', 'docs-local-links']);
});

test('documentation-only scope excludes explicit paid selections and keeps the docs gates', () => {
  const options = { changedFiles: ['README.md', 'packages/cli/README.md', 'docs/LIVE_VALIDATION.md'],
    profiles: ['core-regression', 'gaming-guide'], domains: ['shared-backend'], platform: 'linux' };
  const plan = select(options);
  assert.equal(plan.documentationOnly, true);
  assert.deepEqual(plan.executions, []);
  assert.deepEqual(plan.offlineGates.map(gate => gate.id), ['docs-consistency', 'docs-local-links']);
});

test('documentation classification excludes executable files and operational Markdown outside docs', () => {
  for (const changedFile of ['docs/audits/check.py', 'docs/example.mdx', 'integrations/core/skills/core/SKILL.md']) {
    const plan = select({ changedFiles: ['README.md', changedFile], profiles: ['core-regression'] });
    assert.equal(plan.documentationOnly, false, changedFile);
    assert.ok(plan.executions.some(job => job.target === 'local' && job.status === 'PLANNED'), changedFile);
  }
});

test('consumed Gaming instructions select provider-free contract coverage even with explicit scopes', () => {
  for (const instruction of [
    'docs/gpt/arcanos-gaming-hybrid.instructions.md',
    'docs/gpt/arcanos-gaming-hybrid-v2.instructions.md'
  ]) {
    const changedFiles = [instruction];
    for (const domains of [[], ['gaming']]) {
      const plan = select({ changedFiles, domains });
      assert.equal(plan.documentationOnly, false, instruction);
      assert.deepEqual(plan.domains, ['gaming'], instruction);
      assert.ok(plan.offlineGates.some(gate => gate.id === 'gaming-regressions'), instruction);
    }
    const corePlan = select({ changedFiles, domains: ['core'], target: 'local' });
    assert.deepEqual(corePlan.domains, ['core'], instruction);
    assert.deepEqual(routes(corePlan), [['core-regression', 'local', 'PLANNED', undefined]], instruction);
    assert.ok(corePlan.offlineGates.some(gate => gate.id === 'gaming-regressions'), instruction);
  }
});

test('Gaming paths select reusable local guide coverage', () => {
  const plan = select({ changedFiles: ['src/services/gamingDocumentResolution.ts'], platform: 'linux' });
  assert.deepEqual(plan.domains, ['gaming']);
  assert.deepEqual(routes(plan), [
    ['gaming-guide', 'local', 'PLANNED', undefined]
  ]);
  assert.equal(plan.executions[0].limits.maxSpendMicroUsd, 2_000_000);
});

test('Gaming and cross-domain gates run focused suites and skill contracts on the candidate checkout', () => {
  for (const domains of [['gaming'], ['cross-domain']]) {
    const plan = select({ domains });
    assert.deepEqual(plan.offlineGates.find(gate => gate.id === 'gaming-regressions'), {
      id: 'gaming-regressions', runner: 'node', cwd: 'candidate', prerequisites: ['shared-packages'],
      args: ['scripts/run-jest.mjs', '--runInBand', '--runTestsByPath',
        'tests/live-validation-gaming-adapter.test.ts', 'tests/trinity-gaming-intake.test.ts',
        'tests/chatgpt-gaming-contract.test.ts', 'tests/gaming-skill-composition.test.ts', '--coverage=false'],
      covers: ['gaming'], tests: 'jest'
    });
  }
  assert.ok(select({ domains: ['core'] }).offlineGates.every(gate => gate.id !== 'gaming-regressions'));
});

test('the scope selector rejects new Railway targets on any platform', () => {
  for (const platform of ['win32', 'linux']) {
    for (const target of ['railway', 'both']) {
      assert.throws(() => select({ profiles: ['core-regression', 'gaming-guide', 'daemon-windows'], platform, target }),
        { code: 'LIVE_VALIDATION_SELECTION_INVALID' });
    }
  }
});

test('shared changes expand all domain regressions and keep the backend evaluator revision-bound', () => {
  const plan = select({ changedFiles: ['src/shared/gpt/generativeModelPolicy.ts'] });
  assert.deepEqual(plan.domains, UNIVERSAL_DOMAINS);
  assert.equal(detectUniversalDomains(['src/core/logic/trinity.ts']).includes('cross-domain'), true);
  assert.deepEqual(detectUniversalDomains(['src/liveValidationCoreAdapter.ts']), ['core']);
  const evaluator = plan.offlineGates.find(gate => gate.id === 'backend-evaluation');
  assert.deepEqual(evaluator, {
    id: 'backend-evaluation', runner: 'node', cwd: 'trusted', evidence: 'backend-evaluation',
    args: ['scripts/evaluation/run.mjs', '--checkout', checkout, '--format', 'json', '--observe-core-stages'],
    prerequisites: ['shared-packages']
  });
  assert.equal(plan.offlineGates.find(gate => gate.id === 'native-windows-acceptance').optional, true);
  const tutor = plan.executions.find(job => job.domain === 'tutor');
  const booker = plan.executions.find(job => job.domain === 'booker');
  assert.equal(tutor.reason, 'PROVIDER_FREE_PROFILE_ONLY');
  assert.equal(booker.reason, 'PROVIDER_FREE_PROFILE_ONLY');
});

test('explicit scope preserves cross-domain offline checks without adding paid profiles', () => {
  const plan = select({ changedFiles: ['package-lock.json'], profiles: ['gaming-gta-iv-dual'],
    platform: 'linux' });
  assert.deepEqual(plan.domains, ['gaming', 'cross-domain']);
  assert.deepEqual(routes(plan), [
    ['gaming-gta-iv-dual', 'local', 'PLANNED', undefined],
    ['cross-domain-regression', 'local', 'NOT_SUPPORTED', 'PROVIDER_FREE_PROFILE_ONLY']
  ]);
});

test('Core honesty diagnostic explicitly selects one local paid case with the existing offline gates', () => {
  const profile = 'core-honesty-diagnostic';
  const changedFiles = ['src/core/logic/trinity.ts'];
  const plan = select({ changedFiles, profiles: [profile], target: 'local' });
  assert.deepEqual(plan.domains, ['core', 'cross-domain']);
  assert.deepEqual(routes(plan), [
    [profile, 'local', 'PLANNED', undefined],
    ['cross-domain-regression', 'local', 'NOT_SUPPORTED', 'PROVIDER_FREE_PROFILE_ONLY']
  ]);
  assert.deepEqual(plan.executions[0].limits, {
    maxSpendMicroUsd: 233_016, maxRequests: 5, maxWorkflows: 1, durationMs: 600_000
  });
  assert.ok(plan.offlineGates.some(gate => gate.id === 'trinity-clear-regressions'));
  assert.ok(!select({ changedFiles, target: 'local' }).executions.some(job => job.profile === profile));
  for (const options of [
    { target: 'railway', platform: 'linux' },
    { target: 'both' },
    { profiles: [profile, 'core-regression'], target: 'local' },
    { domains: ['gaming'], target: 'local' }
  ]) {
    assert.throws(() => select({ profiles: [profile], ...options }), { code: 'LIVE_VALIDATION_SELECTION_INVALID' });
  }
});

test('local native daemon acceptance requires a Windows interpreter', () => {
  const profiles = ['daemon-windows', 'daemon-windows-resilience'];
  assert.deepEqual(routes(select({ profiles })), [
    ['daemon-windows', 'local', 'PLANNED', undefined],
    ['daemon-windows-resilience', 'local', 'PLANNED', undefined]
  ]);
  assert.deepEqual(routes(select({ profiles, platform: 'linux', target: 'local' })), [
    ['daemon-windows', 'local', 'NOT_SUPPORTED', 'NATIVE_WINDOWS_REQUIRED'],
    ['daemon-windows-resilience', 'local', 'NOT_SUPPORTED', 'NATIVE_WINDOWS_REQUIRED']
  ]);
  assert.deepEqual(routes(select({ profiles, platform: 'linux', nativeWindows: true })), [
    ['daemon-windows', 'local', 'PLANNED', undefined],
    ['daemon-windows-resilience', 'local', 'NOT_SUPPORTED', 'NATIVE_WINDOWS_REQUIRED']
  ]);
});

test('historical operator Core profiles cannot dispatch through the local controller', () => {
  for (const profile of ['core-context-preservation', 'core-context-diagnostic', 'core-replacement-authority']) {
    const definition = UNIVERSAL_PROFILES[profile];
    assert.equal(routes(select({ profiles: [profile] }))[0][3], 'HISTORICAL_PR_REQUIRED');
    assert.equal(routes(select({ profiles: [profile], prNumber: definition.historicalPrNumber }))[0][3],
      'PROFILE_TARGET_UNSUPPORTED');
  }
  assert.deepEqual(routes(select({ domains: ['core'] })), [
    ['core-regression', 'local', 'PLANNED', undefined]
  ]);
});

test('Windows keeps portable provider-free coverage and reports each POSIX suite as unrun', () => {
  const windows = select({ domains: ['core'] }).offlineGates;
  const runtime = windows.find(gate => gate.id === 'live-runtime-regressions');
  const posix = windows.find(gate => gate.id === 'live-validation-posix-regressions');
  // Together the two patterns name every suite of the candidate exactly once, also one that is added later.
  const files = ({ args }) => globSync(args[1], { cwd: checkout }).map(file => file.replaceAll('\\', '/')).sort();
  assert.deepEqual(files(posix), ['bootstrap', 'contract', 'controller', 'workflow'].map(name => `scripts/live-validation-${name}.test.mjs`));
  assert.deepEqual([...files(runtime), ...files(posix)].sort(), files({ args: ['--test', 'scripts/live-validation-*.test.mjs'] }));
  assert.equal(posix.skipReason, 'LIVE_VALIDATION_POSIX_RUNNER_REQUIRED');
  assert.equal(posix.optional, true);
  const linux = select({ domains: ['core'], platform: 'linux' }).offlineGates;
  assert.deepEqual(linux.find(gate => gate.id === runtime.id).args, ['--test', 'scripts/live-validation-*.test.mjs']);
  assert.ok(linux.every(gate => gate.id !== posix.id));
});

test('a job needs a credential, an authorization or a PR only in the mode and for the profile that really uses them', () => {
  const needs = (profile, source, mode, rehearse) => executionRequirements({ profile, source, mode, rehearse });
  for (const [source, identity] of [['main', 'exact-commit'], [checkout, 'exact-commit'], ['commit', 'exact-commit'], ['local', 'exact-local-snapshot'], ['pr', 'exact-pr-head']]) {
    for (const mode of ['plan', 'provider-free']) assert.deepEqual(needs('core-regression', source, mode), [identity, 'reviewed-profile'], source + mode);
    assert.deepEqual(needs('core-regression', source, 'provider-free', true), [identity, 'reviewed-profile', 'verified-artifact', 'clean-candidate-build']);
  }
  assert.deepEqual(needs('core-regression', 'pr', 'paid'), ['exact-pr-head', 'reviewed-profile', 'verified-artifact', 'clean-candidate-build',
    'dedicated-validation-provider-credential', 'aggregate-paid-authorization', 'dedicated-key-stdin']);
  assert.deepEqual(needs('daemon-windows', 'main', 'provider-free', true).at(-1), 'native-windows-driver');
  // Only a profile that was approved for one PR genuinely needs that PR.
  assert.equal(needs('core-context-diagnostic', 'main', 'plan')[0], 'exact-pr-head');
});

test('a module that somebody names brings its own tests, and shared checks never count as its acceptance', () => {
  const ids = plan => plan.offlineGates.map(gate => gate.id);
  for (const module of ['tutor', 'booker']) {
    const named = select({ domains: [module], changedFiles: ['src/services/unrelated.ts'] });
    const own = named.offlineGates.filter(gate => gate.covers?.includes(module));
    assert.ok(own.length > 0 && SUITES[module].checks.every(id => ids(named).includes(id)), module);
    // The same module, merely reached by a shared change.
    const reached = select({ changedFiles: ['package.json'] });
    assert.ok(reached.domains.includes(module) && reached.offlineGates.every(gate => !gate.covers?.includes(module)));

    const [shared] = moduleCoverage([module], [{ id: 'backend-evaluation', status: 'PASS' }]);
    assert.deepEqual([shared.scope, shared.status, shared.tests.passed], ['SHARED_CHECKS_ONLY', 'NOT_COVERED', 0]);
    assert.match(shared.note, new RegExp('--suite ' + module, 'u'));
    const [covered] = moduleCoverage([module], [{ id: 'backend-evaluation', status: 'PASS' },
      { id: 'own', status: 'PASS', exitCode: 0, covers: [module], tests: { passed: 12, failed: 0, skipped: 1 } }]);
    assert.deepEqual([covered.scope, covered.status, covered.checks, covered.tests], ['DEDICATED_TESTS', 'PASS', ['own'], { passed: 12, failed: 0, skipped: 1 }]);
    const [failed] = moduleCoverage([module], [{ id: 'own', status: 'FAILED', covers: [module], tests: { passed: 12, failed: 1, skipped: 0 } }]);
    assert.equal(failed.status, 'FAILED');
  }
});

test('provider fixtures point to the reviewed loader and invalid selections fail closed', () => {
  for (const [name, descriptor] of Object.entries(UNIVERSAL_PROFILES)) {
    if (!descriptor.fixture) continue;
    const fixtureFile = path.join(checkout, descriptor.fixture);
    assert.deepEqual(JSON.parse(fs.readFileSync(fixtureFile, 'utf8')), readLiveValidationProfiles(checkout, name));
  }
  assert.throws(() => select({ domains: ['unknown'] }), { code: 'LIVE_VALIDATION_SELECTION_INVALID' });
  assert.throws(() => select({ profiles: ['__proto__'] }), { code: 'LIVE_VALIDATION_SELECTION_INVALID' });
});

test('offline child environment inherits lookup essentials without provider, Railway or user configuration', () => {
  const environment = universalOfflineEnvironment({
    Path: 'executable lookup', SYSTEMROOT: 'system lookup', OPENAI_API_KEY: 'filtered',
    ARCANOS_LIVE_PREVIEW_OPENAI_API_KEY: 'filtered', GITHUB_TOKEN: 'filtered', PYTHONPATH: 'filtered',
    DATABASE_URL: 'filtered', RAILWAY_TOKEN: 'filtered', USERPROFILE: 'filtered', LOCALAPPDATA: 'filtered',
    NODE_OPTIONS: 'filtered', NPM_CONFIG_USERCONFIG: 'filtered'
  });
  assert.deepEqual(environment, { Path: 'executable lookup', SYSTEMROOT: 'system lookup', CI: 'true' });
});
