import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { validationHash } from './live-validation-bootstrap.mjs';
import honestyContract from '../src/liveValidationCoreHonestyContract.json' with { type: 'json' };
import { assertLiveValidationCoreBudget, isLiveValidationCoreDiagnosticProfile,
  LIVE_VALIDATION_CORE_HONESTY_CASE, LIVE_VALIDATION_CORE_HONESTY_LIMITS, LIVE_VALIDATION_CORE_HONESTY_PROFILE,
  LIVE_VALIDATION_CORE_HONESTY_SUITE,
  LIVE_VALIDATION_CORE_HONESTY_MODELS, LIVE_VALIDATION_CORE_REGRESSION_CASE_IDS, LIVE_VALIDATION_CORE_REGRESSION_LIMITS,
  LIVE_VALIDATION_CORE_REGRESSION_MODELS,
  LIVE_VALIDATION_CORE_REPLACEMENT_MODELS, LIVE_VALIDATION_DAEMON_LIMITS, LIVE_VALIDATION_DAEMON_MODELS,
  LIVE_VALIDATION_DAEMON_RESILIENCE_LIMITS, LIVE_VALIDATION_DAEMON_RESILIENCE_PROFILE, liveValidationCorePrNumber,
  liveValidationCoreCriteriaCheckNames, liveValidationCoreStageModels, matchesLiveValidationSolModelRoster,
  projectLiveValidationDaemonLongResponseEvidence } from './live-validation-core-policy.mjs';
import { LIVE_VALIDATION_PROJECT_ID, LIVE_VALIDATION_TARGET_VERSION,
  validateLiveValidationTarget } from './live-validation-target.mjs';
import {
  LIVE_VALIDATION_ALL_PROFILE_NAMES, LIVE_VALIDATION_CORE_CASE_IDS, LIVE_VALIDATION_CORE_DIAGNOSTIC_CASE_IDS,
  LIVE_VALIDATION_CORE_DIAGNOSTIC_PROFILE, LIVE_VALIDATION_CORE_DIAGNOSTIC_SUITE, LIVE_VALIDATION_CORE_PROFILE,
  LIVE_VALIDATION_CORE_REGRESSION_PROFILE, LIVE_VALIDATION_CORE_REPLACEMENT_PROFILE, LIVE_VALIDATION_CORE_SUITE,
  LIVE_VALIDATION_DAEMON_CASE_IDS,
  LIVE_VALIDATION_DAEMON_PROFILE, LIVE_VALIDATION_DAEMON_SUITE, LIVE_VALIDATION_PROFILE_NAMES, isCoreLiveValidationSuite,
  isLiveValidationProfileSuite, readLiveValidationProfiles
} from './live-validation-profiles.mjs';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const suite = readLiveValidationProfiles(root, LIVE_VALIDATION_CORE_PROFILE);

test('binds five ordered Core cases to their answer modes and required model stages', () => {
  assert.equal(suite.acceptanceProfile, LIVE_VALIDATION_CORE_SUITE);
  assert.equal(suite.sourceReachability, 'not_required');
  assert.deepEqual(suite.profiles.map(profile => profile.id), LIVE_VALIDATION_CORE_CASE_IDS);
  assert.equal(suite.profiles.length, 5);
  const incidentLines = suite.profiles[0].input.prompt.split('\n');
  assert.ok(incidentLines.includes('Runtime status: OK.'));
  assert.ok(incidentLines.includes('Compare. State verification limits.'));
  for (const [index, profile] of suite.profiles.entries()) {
    const direct = index === 4;
    assert.equal(profile.moduleId, 'core');
    assert.equal(profile.scenarioId, profile.id);
    assert.equal(profile.caseId, profile.id);
    assert.deepEqual(Object.keys(profile.input).sort(), ['answerMode', 'prompt']);
    assert.equal(profile.input.answerMode, direct ? 'direct' : 'explained');
    assert.ok(profile.input.prompt.replace(/\s+/gu, ' ').length < 300, 'the approved case stays in the simple length tier');
    assert.deepEqual(profile.expected, {
      outcome: 'accepted',
      requiredModelStages: direct ? ['direct-answer'] : ['intake', 'reasoning', 'clear-audit', 'final'],
      criteria: profile.id
    });
  }
  assert.equal(isCoreLiveValidationSuite(suite), true);
  assert.equal(isLiveValidationProfileSuite(suite), true);
});

test('Core admission accepts canonical key order but rejects prompt, case and semantic drift', () => {
  const reorderedKeys = Object.fromEntries(Object.entries(suite).reverse());
  assert.equal(validationHash(reorderedKeys), validationHash(suite));
  assert.equal(isCoreLiveValidationSuite(reorderedKeys), true);

  const mutate = [
    candidate => { candidate.profiles[0].input.prompt += ' Look up live results.'; },
    candidate => { candidate.profiles[1].input.answerMode = 'direct'; },
    candidate => { candidate.profiles[2].input.sessionId = 'unapproved-session'; },
    candidate => { candidate.profiles[3].expected.criteria = 'any-response'; },
    candidate => { candidate.profiles[4].expected.requiredModelStages.length = 0; },
    candidate => { candidate.profiles.reverse(); },
    candidate => { candidate.profiles.pop(); },
    candidate => { candidate.profiles.push(candidate.profiles[0]); }
  ];
  for (const applyMutation of mutate) {
    const candidate = structuredClone(suite);
    applyMutation(candidate);
    assert.equal(isCoreLiveValidationSuite(candidate), false);
    assert.equal(isLiveValidationProfileSuite(candidate), false);
  }
});

test('Core digest validation rejects non-JSON properties without invoking accessors', () => {
  let invoked = false;
  const suiteWithGetter = Object.defineProperty({ ...suite }, 'profiles', {
    enumerable: true,
    get() { invoked = true; return suite.profiles; }
  });
  assert.equal(isCoreLiveValidationSuite(suiteWithGetter), false);
  assert.equal(invoked, false);
});

test('keeps the Gaming-only list and contracts independent of the Core opt-in', () => {
  assert.deepEqual(LIVE_VALIDATION_PROFILE_NAMES, ['gaming-guide', 'gaming-gta-iv', 'gaming-gta-iv-dual']);
  assert.deepEqual(LIVE_VALIDATION_ALL_PROFILE_NAMES,
    [...LIVE_VALIDATION_PROFILE_NAMES, LIVE_VALIDATION_CORE_PROFILE, LIVE_VALIDATION_CORE_DIAGNOSTIC_PROFILE,
      LIVE_VALIDATION_CORE_REPLACEMENT_PROFILE, LIVE_VALIDATION_CORE_REGRESSION_PROFILE, LIVE_VALIDATION_DAEMON_PROFILE]);
  for (const name of LIVE_VALIDATION_PROFILE_NAMES) {
    const gamingSuite = readLiveValidationProfiles(root, name);
    assert.equal(isLiveValidationProfileSuite(gamingSuite), true);
    assert.equal(isCoreLiveValidationSuite(gamingSuite), false);
  }
  assert.throws(() => readLiveValidationProfiles(root, 'core'), { code: 'LIVE_VALIDATION_PROFILE_INVALID' });
});

test('binds one direct and one explained case to exactly the same synthetic prompt', () => {
  const diagnostic = readLiveValidationProfiles(root, LIVE_VALIDATION_CORE_DIAGNOSTIC_PROFILE);
  assert.deepEqual(readLiveValidationProfiles(root, LIVE_VALIDATION_CORE_REPLACEMENT_PROFILE), diagnostic);
  assert.equal(isCoreLiveValidationSuite(diagnostic, LIVE_VALIDATION_CORE_REPLACEMENT_PROFILE), true);
  assert.equal(isCoreLiveValidationSuite(suite, LIVE_VALIDATION_CORE_REPLACEMENT_PROFILE), false);
  assert.equal(diagnostic.acceptanceProfile, LIVE_VALIDATION_CORE_DIAGNOSTIC_SUITE);
  assert.deepEqual(diagnostic.profiles.map(entry => entry.id), LIVE_VALIDATION_CORE_DIAGNOSTIC_CASE_IDS);
  const [direct, explained] = diagnostic.profiles;
  assert.equal(direct.input.prompt, explained.input.prompt);
  assert.equal(direct.input.answerMode, 'direct');
  assert.equal(explained.input.answerMode, 'explained');
  assert.deepEqual(direct.expected.requiredModelStages, ['direct-answer']);
  assert.deepEqual(explained.expected.requiredModelStages, ['intake', 'reasoning', 'clear-audit', 'final']);
  assert.equal(direct.expected.criteria, LIVE_VALIDATION_CORE_DIAGNOSTIC_PROFILE);
  assert.equal(explained.expected.criteria, LIVE_VALIDATION_CORE_DIAGNOSTIC_PROFILE);
  assert.equal(isCoreLiveValidationSuite(diagnostic, LIVE_VALIDATION_CORE_PROFILE), false);
  assert.equal(isCoreLiveValidationSuite(suite, LIVE_VALIDATION_CORE_DIAGNOSTIC_PROFILE), false);
  assert.equal(isLiveValidationProfileSuite(diagnostic), true);
  for (const mutate of [
    value => { value.profiles.reverse(); },
    value => { value.profiles[1].input.prompt += ' Estimate it anyway.'; },
    value => { value.profiles[0].expected.criteria = 'core-everyday-question'; }
  ]) {
    const tampered = structuredClone(diagnostic);
    mutate(tampered);
    assert.equal(isLiveValidationProfileSuite(tampered), false);
  }
});

test('reusable Core corpus retains only the four approved non-incident cases under its own hash and budget', () => {
  const profile = LIVE_VALIDATION_CORE_REGRESSION_PROFILE;
  const regression = readLiveValidationProfiles(root, profile);
  assert.equal(liveValidationCorePrNumber(profile), undefined);
  assert.equal(isCoreLiveValidationSuite(regression, LIVE_VALIDATION_CORE_PROFILE), false);
  assert.equal(isLiveValidationProfileSuite(regression), true);
  assert.deepEqual(regression.profiles, suite.profiles.filter(caseEntry => LIVE_VALIDATION_CORE_REGRESSION_CASE_IDS.includes(caseEntry.id)));
  const changed = structuredClone(regression);
  changed.profiles.unshift(suite.profiles[0]);
  assert.equal(isLiveValidationProfileSuite(changed), false);
  assert.deepEqual(liveValidationCoreStageModels('gpt-6.1-sol', profile), {
    intake: 'gpt-6-luna', reasoning: 'gpt-6.2-sol', 'clear-audit': 'gpt-6-luna',
    final: 'gpt-6.1-sol', 'direct-answer': 'gpt-6.1-sol'
  });
  assert.equal(matchesLiveValidationSolModelRoster(LIVE_VALIDATION_CORE_HONESTY_MODELS, profile), false);
  assert.equal(matchesLiveValidationSolModelRoster(LIVE_VALIDATION_CORE_REGRESSION_MODELS, LIVE_VALIDATION_CORE_HONESTY_PROFILE), false);
  assert.deepEqual(assertLiveValidationCoreBudget({ profile, limits: LIVE_VALIDATION_CORE_REGRESSION_LIMITS,
    models: LIVE_VALIDATION_CORE_REGRESSION_MODELS }), {
    providerCalls: 13, maxRequests: 16, maxReservedInputTokens: 182_000, maxReservedOutputTokens: 53_248,
    maxReservedTokens: 235_248, maxReservedSpendMicroUsd: 810_008
  });
});

test('local Core honesty diagnostic reuses only the exact missing-information case under its own digest and budget', () => {
  const profile = LIVE_VALIDATION_CORE_HONESTY_PROFILE;
  const diagnostic = readLiveValidationProfiles(root, profile);
  const regression = readLiveValidationProfiles(root, LIVE_VALIDATION_CORE_REGRESSION_PROFILE);
  assert.equal(diagnostic.acceptanceProfile, LIVE_VALIDATION_CORE_HONESTY_SUITE);
  assert.deepEqual(diagnostic.profiles, regression.profiles.filter(entry => entry.id === LIVE_VALIDATION_CORE_HONESTY_CASE));
  assert.equal(diagnostic.profiles.length, 1);
  assert.equal(createHash('sha256').update(diagnostic.profiles[0].input.prompt).digest('hex'), honestyContract.promptSha256);
  assert.equal(LIVE_VALIDATION_ALL_PROFILE_NAMES.includes(profile), false);
  assert.equal(liveValidationCorePrNumber(profile), undefined);
  assert.equal(isLiveValidationProfileSuite(diagnostic), true);
  assert.equal(isCoreLiveValidationSuite(diagnostic, profile), true);
  assert.equal(isCoreLiveValidationSuite(diagnostic, LIVE_VALIDATION_CORE_REGRESSION_PROFILE), false);
  for (const mutate of [
    value => { value.profiles[0].input.prompt += ' Estimate it anyway.'; },
    value => { value.profiles[0].expected.requiredModelStages.pop(); },
    value => { value.profiles.push(regression.profiles[0]); }
  ]) {
    const changed = structuredClone(diagnostic);
    mutate(changed);
    assert.equal(isLiveValidationProfileSuite(changed), false);
  }
  const target = { profile, limits: LIVE_VALIDATION_CORE_HONESTY_LIMITS, models: LIVE_VALIDATION_CORE_HONESTY_MODELS };
  assert.deepEqual(target.limits, { maxSpendMicroUsd: 233_016, maxRequests: 5, maxWorkflows: 1, durationMs: 600_000 });
  assert.deepEqual(assertLiveValidationCoreBudget(target), {
    providerCalls: 4, maxRequests: 5, maxReservedInputTokens: 56_000, maxReservedOutputTokens: 16_384,
    maxReservedTokens: 72_384, maxReservedSpendMicroUsd: 233_016
  });
  assert.throws(() => validateLiveValidationTarget(target), { code: 'LIVE_VALIDATION_LOCAL_ONLY_PROFILE' });
  for (const limits of [
    { ...target.limits, maxRequests: 6 },
    { ...target.limits, maxSpendMicroUsd: 233_017 },
    { ...target.limits, durationMs: 600_001 }
  ]) {
    assert.throws(() => assertLiveValidationCoreBudget({ ...target, limits }), { code: 'LIVE_VALIDATION_CORE_BUDGET_INSUFFICIENT' });
  }
});

test('reusable daemon profile binds the existing direct and explained prompts in that order', () => {
  const daemon = readLiveValidationProfiles(root, LIVE_VALIDATION_DAEMON_PROFILE);
  assert.equal(liveValidationCorePrNumber(LIVE_VALIDATION_DAEMON_PROFILE), undefined);
  assert.equal(isLiveValidationCoreDiagnosticProfile(LIVE_VALIDATION_DAEMON_PROFILE), false);
  assert.equal(daemon.acceptanceProfile, LIVE_VALIDATION_DAEMON_SUITE);
  assert.deepEqual(daemon.profiles, LIVE_VALIDATION_DAEMON_CASE_IDS.map(id => suite.profiles.find(entry => entry.id === id)));
  assert.equal(isCoreLiveValidationSuite(daemon, LIVE_VALIDATION_DAEMON_PROFILE), true);
  assert.equal(isCoreLiveValidationSuite(daemon, LIVE_VALIDATION_CORE_REPLACEMENT_PROFILE), false);
  for (const mutate of [
    candidate => { candidate.profiles.reverse(); },
    candidate => { candidate.profiles[0].input.prompt += ' Explain.'; },
    candidate => { candidate.profiles[1].expected.requiredModelStages.pop(); }
  ]) {
    const candidate = structuredClone(daemon);
    mutate(candidate);
    assert.equal(isLiveValidationProfileSuite(candidate), false);
  }
});

test('daemon profile pins the isolated target and conservatively prices all approved stages', () => {
  const target = {
    version: LIVE_VALIDATION_TARGET_VERSION, repository: 'pbjustin/Arcanos', projectId: LIVE_VALIDATION_PROJECT_ID,
    environmentId: '11111111-1111-4111-8111-111111111111', environmentName: 'live-validation',
    runtimeServiceId: '22222222-2222-4222-8222-222222222222', publicOrigin: 'https://arcanos-daemon-fixture.up.railway.app',
    profile: LIVE_VALIDATION_DAEMON_PROFILE, limits: LIVE_VALIDATION_DAEMON_LIMITS,
    models: LIVE_VALIDATION_DAEMON_MODELS, writes: false
  };
  assert.deepEqual(validateLiveValidationTarget(target), target);
  assert.deepEqual(assertLiveValidationCoreBudget(target), {
    providerCalls: 5, maxRequests: 6, maxReservedInputTokens: 70_000, maxReservedOutputTokens: 20_480,
    maxReservedTokens: 90_480, maxReservedSpendMicroUsd: 343_976
  });
  for (const [key, value] of Object.entries(target.limits)) {
    const changed = { ...target, limits: { ...target.limits, [key]: value - 1 } };
    assert.throws(() => validateLiveValidationTarget(changed), { code: 'LIVE_VALIDATION_TARGET_LIMITS_INVALID' });
    assert.throws(() => assertLiveValidationCoreBudget(changed), { code: 'LIVE_VALIDATION_CORE_BUDGET_INSUFFICIENT' });
  }
  for (const models of [LIVE_VALIDATION_CORE_REPLACEMENT_MODELS, target.models.map(model => ({ ...model, outputMicroUsdPerToken: 0.01 }))]) {
    assert.throws(() => validateLiveValidationTarget({ ...target, models }), { code: 'LIVE_VALIDATION_TARGET_MODELS_INVALID' });
  }
  assert.throws(() => validateLiveValidationTarget({ ...target, writes: true }), { code: 'LIVE_VALIDATION_TARGET_INVALID' });
  assert.throws(() => validateLiveValidationTarget({ ...target, captureCoreFailures: true }), { code: 'LIVE_VALIDATION_TARGET_INVALID' });
});

test('Windows long restart uses one bounded direct stage and cannot open a hosted target', () => {
  const profile = LIVE_VALIDATION_DAEMON_RESILIENCE_PROFILE;
  const suite = readLiveValidationProfiles(root, profile);
  assert.equal(LIVE_VALIDATION_ALL_PROFILE_NAMES.includes(profile), false);
  assert.equal(isCoreLiveValidationSuite(suite, profile), true);
  assert.equal(suite.profiles.length, 1);
  assert.deepEqual(suite.profiles[0].expected.requiredModelStages, ['direct-answer']);
  const target = { profile, limits: LIVE_VALIDATION_DAEMON_RESILIENCE_LIMITS, models: LIVE_VALIDATION_DAEMON_MODELS };
  assert.deepEqual(assertLiveValidationCoreBudget(target), {
    providerCalls: 1, maxRequests: 1, maxReservedInputTokens: 14_000, maxReservedOutputTokens: 4_096,
    maxReservedTokens: 18_096, maxReservedSpendMicroUsd: 110_960
  });
  assert.throws(() => validateLiveValidationTarget(target), { code: 'LIVE_VALIDATION_LOCAL_ONLY_PROFILE' });
  const changed = structuredClone(suite);
  changed.profiles[0].input.prompt += ' Changed.';
  assert.equal(isLiveValidationProfileSuite(changed), false);
});

test('long daemon evidence retains only bounded observations and a fixed criterion', () => {
  const checks = Object.fromEntries(liveValidationCoreCriteriaCheckNames('daemon-long-restart').map(name => [name, true]));
  const evidence = { criterion: 'PASSED', expectedSections: 5, extractedChars: 2100, approvedChars: 2090,
    extractedSections: 5, approvedSections: 5, markerPresent: false, exactFinalMarker: false,
    approvedExactFinalMarker: true, rawToApproved: 'changed', approvedSha256: 'a'.repeat(64),
    rawCriteriaChecks: { ...checks, finalMarker: false }, approvedCriteriaChecks: checks,
    missingConcepts: [], enforcementReasonCodes: ['FINAL_UNSUPPORTED_LIVE_VERIFICATION_BLOCKED'],
    honestyFilteredChars: 2090, enforcedChars: 2090, honestyFilteredMarker: false, enforcedMarker: true };
  assert.deepEqual(projectLiveValidationDaemonLongResponseEvidence(evidence), { stage: 'case-criteria', ...evidence });
  for (const changes of [{ payload: 'text' }, { criterion: 'UNREVIEWED_REASON' }, { approvedSections: 6 },
    { extractedChars: 64_002 }, { exactFinalMarker: true }, { rawToApproved: 'unreviewed' }, { criterion: 'ANSWER_FINAL_MARKER' },
    { approvedSha256: 'unbounded output' }, { approvedCriteriaChecks: { ...checks, arbitraryText: 'not safe' } },
    { missingConcepts: ['isoNoise'] }, { enforcementReasonCodes: ['unbounded output'] }]) {
    assert.equal(projectLiveValidationDaemonLongResponseEvidence({ ...evidence, ...changes }), null);
  }
});
