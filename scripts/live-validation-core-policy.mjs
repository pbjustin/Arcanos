import { createHash } from 'node:crypto';
import honestyContract from '../src/liveValidationCoreHonestyContract.json' with { type: 'json' };
import daemonDeliveryContract from '../src/liveValidationDaemonDeliveryContract.json' with { type: 'json' };

export const LIVE_VALIDATION_CORE_PROFILE = 'core-context-preservation';
export const LIVE_VALIDATION_CORE_DIAGNOSTIC_PROFILE = 'core-context-diagnostic';
export const LIVE_VALIDATION_CORE_DIAGNOSTIC_SUITE = 'core-context-diagnostic-v1';
export const LIVE_VALIDATION_CORE_DIAGNOSTIC_MAX_REQUESTS = 6;
export const LIVE_VALIDATION_CORE_REPLACEMENT_PROFILE = 'core-replacement-authority';
export const LIVE_VALIDATION_CORE_REPLACEMENT_CAP = 240_000;
export const LIVE_VALIDATION_CORE_SUITE = 'core-context-preservation-v1';
export const LIVE_VALIDATION_CORE_REGRESSION_PROFILE = 'core-regression';
export const LIVE_VALIDATION_CORE_REGRESSION_SUITE = 'core-regression-v1';
export const LIVE_VALIDATION_CORE_HONESTY_PROFILE = honestyContract.profile;
export const LIVE_VALIDATION_CORE_HONESTY_CASE = honestyContract.caseId;
export const LIVE_VALIDATION_CORE_HONESTY_SUITE = 'core-honesty-diagnostic-v1';
const CORE_HONESTY_CASE_IDS = Object.freeze([LIVE_VALIDATION_CORE_HONESTY_CASE]);
export const LIVE_VALIDATION_CORE_PR_NUMBER = 1610;
export const LIVE_VALIDATION_DAEMON_PROFILE = 'daemon-windows';
export const LIVE_VALIDATION_DAEMON_SUITE = 'daemon-windows-v1';
export const LIVE_VALIDATION_DAEMON_RESILIENCE_PROFILE = 'daemon-windows-resilience';
export const LIVE_VALIDATION_DAEMON_RESILIENCE_SUITE = 'daemon-windows-resilience-v1';
export const LIVE_VALIDATION_DAEMON_RESILIENCE_CASE = 'daemon-long-restart';
// Historical evidence still refers to PR #1618. Reusable daemon profiles bind the selected current head.
export const LIVE_VALIDATION_DAEMON_PR_NUMBER = 1618;
const CORE_LUNA_MODEL = 'gpt-6-luna';
const CORE_SOL_MODEL = 'gpt-6.1-sol';
const CORE_REASONING_MODEL = 'gpt-6.2-sol';
export const LIVE_VALIDATION_CORE_REPLACEMENT_MODELS = Object.freeze([
  Object.freeze({ id: CORE_LUNA_MODEL, inputMicroUsdPerToken: 0.125, outputMicroUsdPerToken: 0.5 }),
  Object.freeze({ id: CORE_SOL_MODEL, inputMicroUsdPerToken: 2.5, outputMicroUsdPerToken: 10 })
]);
// Standard short-context rates including the published 12-hour cache-write ceiling.
const CORE_STANDARD_MODELS = Object.freeze([
  Object.freeze({ id: CORE_LUNA_MODEL, inputMicroUsdPerToken: 0.25, outputMicroUsdPerToken: 0.5 }),
  Object.freeze({ id: CORE_SOL_MODEL, inputMicroUsdPerToken: 5, outputMicroUsdPerToken: 10 })
]);
export const LIVE_VALIDATION_CORE_REGRESSION_MODELS = Object.freeze([
  ...CORE_STANDARD_MODELS,
  Object.freeze({ id: CORE_REASONING_MODEL, inputMicroUsdPerToken: 5, outputMicroUsdPerToken: 10 })
]);
export const LIVE_VALIDATION_CORE_HONESTY_MODELS = CORE_STANDARD_MODELS;
export const LIVE_VALIDATION_DAEMON_MODELS = CORE_STANDARD_MODELS;
export const LIVE_VALIDATION_CORE_CASE_IDS = Object.freeze([
  'core-authority-incident',
  'core-named-candidates',
  'core-missing-information',
  'core-reported-operations',
  'core-everyday-question'
]);

export const LIVE_VALIDATION_CORE_REGRESSION_CASE_IDS = Object.freeze(LIVE_VALIDATION_CORE_CASE_IDS.slice(1));
export const LIVE_VALIDATION_CORE_REGRESSION_LIMITS = Object.freeze({
  maxSpendMicroUsd: 810_008, maxRequests: 16,
  maxWorkflows: LIVE_VALIDATION_CORE_REGRESSION_CASE_IDS.length, durationMs: 600_000
});
export const LIVE_VALIDATION_CORE_HONESTY_LIMITS = Object.freeze({
  maxSpendMicroUsd: 233_016, maxRequests: 5, maxWorkflows: 1, durationMs: 600_000
});

export const LIVE_VALIDATION_CORE_DIAGNOSTIC_CASE_IDS = Object.freeze([
  'core-context-diagnostic-direct',
  'core-context-diagnostic-explained'
]);

export const LIVE_VALIDATION_DAEMON_CASE_IDS = Object.freeze([
  'core-everyday-question',
  'core-named-candidates'
]);

export const LIVE_VALIDATION_DAEMON_LIMITS = Object.freeze({
  maxSpendMicroUsd: 2_000_000, maxRequests: 6,
  maxWorkflows: LIVE_VALIDATION_DAEMON_CASE_IDS.length, durationMs: 600_000
});

export const LIVE_VALIDATION_DAEMON_RESILIENCE_LIMITS = Object.freeze({
  maxSpendMicroUsd: 2_000_000, maxRequests: 1, maxWorkflows: 1, durationMs: 600_000
});

export const LIVE_VALIDATION_CORE_REPLACEMENT_LIMITS = Object.freeze({
  maxSpendMicroUsd: LIVE_VALIDATION_CORE_REPLACEMENT_CAP, maxRequests: LIVE_VALIDATION_CORE_DIAGNOSTIC_MAX_REQUESTS,
  maxWorkflows: LIVE_VALIDATION_CORE_DIAGNOSTIC_CASE_IDS.length, durationMs: 600_000
});

export function isLiveValidationCoreDiagnosticProfile(profile) {
  return profile === LIVE_VALIDATION_CORE_DIAGNOSTIC_PROFILE || profile === LIVE_VALIDATION_CORE_REPLACEMENT_PROFILE;
}

export function isLiveValidationDaemonProfile(profile) {
  return profile === LIVE_VALIDATION_DAEMON_PROFILE || profile === LIVE_VALIDATION_DAEMON_RESILIENCE_PROFILE;
}

export function isLiveValidationSolAuthorityProfile(profile) {
  return profile === LIVE_VALIDATION_CORE_REPLACEMENT_PROFILE || profile === LIVE_VALIDATION_CORE_REGRESSION_PROFILE
    || profile === LIVE_VALIDATION_CORE_HONESTY_PROFILE || isLiveValidationDaemonProfile(profile);
}

/** The role names match, but each Sol-authority profile pins its own price ceiling. */
export function matchesLiveValidationSolModelRoster(models, profile) {
  if (!isLiveValidationSolAuthorityProfile(profile) || !Array.isArray(models)) return false;
  const expectedModels = profile === LIVE_VALIDATION_CORE_REPLACEMENT_PROFILE
    ? LIVE_VALIDATION_CORE_REPLACEMENT_MODELS
    : profile === LIVE_VALIDATION_CORE_REGRESSION_PROFILE ? LIVE_VALIDATION_CORE_REGRESSION_MODELS : CORE_STANDARD_MODELS;
  return models.length === expectedModels.length
    && expectedModels.every(expected => models.some(model =>
      hasExactKeys(model, Object.keys(expected)) && Object.entries(expected).every(([key, value]) => model[key] === value)));
}

export function liveValidationCoreCaseIds(profile) {
  if (profile === LIVE_VALIDATION_DAEMON_PROFILE) return LIVE_VALIDATION_DAEMON_CASE_IDS;
  if (profile === LIVE_VALIDATION_DAEMON_RESILIENCE_PROFILE) return [LIVE_VALIDATION_DAEMON_RESILIENCE_CASE];
  if (profile === LIVE_VALIDATION_CORE_PROFILE) return LIVE_VALIDATION_CORE_CASE_IDS;
  if (profile === LIVE_VALIDATION_CORE_REGRESSION_PROFILE) return LIVE_VALIDATION_CORE_REGRESSION_CASE_IDS;
  if (profile === LIVE_VALIDATION_CORE_HONESTY_PROFILE) return CORE_HONESTY_CASE_IDS;
  if (isLiveValidationCoreDiagnosticProfile(profile)) return LIVE_VALIDATION_CORE_DIAGNOSTIC_CASE_IDS;
  return undefined;
}

export function liveValidationCorePrNumber(profile) {
  if (profile === LIVE_VALIDATION_CORE_REPLACEMENT_PROFILE) return 1616;
  if (profile === LIVE_VALIDATION_CORE_PROFILE || profile === LIVE_VALIDATION_CORE_DIAGNOSTIC_PROFILE) {
    return LIVE_VALIDATION_CORE_PR_NUMBER;
  }
  return undefined;
}

export function liveValidationRequiredCoreLimits(profile) {
  if (profile === LIVE_VALIDATION_DAEMON_PROFILE) return LIVE_VALIDATION_DAEMON_LIMITS;
  if (profile === LIVE_VALIDATION_DAEMON_RESILIENCE_PROFILE) return LIVE_VALIDATION_DAEMON_RESILIENCE_LIMITS;
  if (profile === LIVE_VALIDATION_CORE_REPLACEMENT_PROFILE) return LIVE_VALIDATION_CORE_REPLACEMENT_LIMITS;
  if (profile === LIVE_VALIDATION_CORE_REGRESSION_PROFILE) return LIVE_VALIDATION_CORE_REGRESSION_LIMITS;
  if (profile === LIVE_VALIDATION_CORE_HONESTY_PROFILE) return LIVE_VALIDATION_CORE_HONESTY_LIMITS;
  return undefined;
}

/** Resolve the exact authority authorized by this profile and its priced model roster. */
export function liveValidationCoreAuthorityModel({ profile, models } = {}) {
  if (!liveValidationCoreCaseIds(profile) || !Array.isArray(models)) return undefined;
  if (isLiveValidationSolAuthorityProfile(profile)) {
    return matchesLiveValidationSolModelRoster(models, profile) ? CORE_SOL_MODEL : undefined;
  }
  const authorities = models.filter(model => typeof model?.id === 'string' && model.id.startsWith('ft:') && model.id.length > 3);
  return models.length === 3 && authorities.length === 1
    && [CORE_LUNA_MODEL, CORE_SOL_MODEL].every(id => models.some(model => model?.id === id))
    ? authorities[0].id : undefined;
}

/** Provider observations may report a dated snapshot of an approved replacement alias. */
export function matchesLiveValidationCoreProviderModel(expected, actual, profile) {
  if (typeof expected !== 'string' || typeof actual !== 'string') return false;
  if (!isLiveValidationSolAuthorityProfile(profile)) return actual === expected;
  if (expected === CORE_REASONING_MODEL) {
    return profile === LIVE_VALIDATION_CORE_REGRESSION_PROFILE && actual === CORE_REASONING_MODEL;
  }
  if (expected !== CORE_LUNA_MODEL && expected !== CORE_SOL_MODEL) return false;
  if (actual === expected) return true;
  const prefix = expected + '-';
  if (!actual.startsWith(prefix)) return false;
  const date = actual.slice(prefix.length);
  if (!/^20\d{2}-\d{2}-\d{2}$/u.test(date)) return false;
  const timestamp = Date.parse(date + 'T00:00:00.000Z');
  return Number.isFinite(timestamp) && new Date(timestamp).toISOString().slice(0, 10) === date;
}

export const LIVE_VALIDATION_CORE_TOKEN_LIMITS = Object.freeze({
  maxInputTokensPerRequest: 14_000,
  maxOutputTokensPerRequest: 4_096,
  maxTotalTokens: 400_000
});
const EXPLAINED = Object.freeze({
  generation: 4, metadata: 1, stages: Object.freeze(['intake', 'reasoning', 'clear-audit', 'final'])
});
const DIRECT = Object.freeze({ generation: 1, metadata: 0, stages: Object.freeze(['direct-answer']) });

export function liveValidationCoreStageModels(authorityModelId, profile) {
  return Object.freeze({
    intake: CORE_LUNA_MODEL,
    reasoning: profile === LIVE_VALIDATION_CORE_REGRESSION_PROFILE ? CORE_REASONING_MODEL : CORE_SOL_MODEL,
    'clear-audit': CORE_LUNA_MODEL,
    final: authorityModelId, 'direct-answer': authorityModelId
  });
}

/** Four explained calls cover intake, reasoning, CLEAR and final. Metadata may be cached. */
export function liveValidationCoreCaseBounds(caseId) {
  if (caseId === LIVE_VALIDATION_DAEMON_RESILIENCE_CASE || caseId === 'core-everyday-question' || caseId === LIVE_VALIDATION_CORE_DIAGNOSTIC_CASE_IDS[0]) return DIRECT;
  if (LIVE_VALIDATION_CORE_CASE_IDS.includes(caseId) || caseId === LIVE_VALIDATION_CORE_DIAGNOSTIC_CASE_IDS[1]) return EXPLAINED;
  return undefined;
}

/** Reserve headroom for the whole plan before the first paid request. */
export function assertLiveValidationCoreBudget({ profile, limits, models } = {}) {
  const caseIds = liveValidationCoreCaseIds(profile);
  const bounds = caseIds?.map(liveValidationCoreCaseBounds) ?? [];
  const providerCalls = bounds.reduce((sum, item) => sum + item.generation, 0);
  const maxRequests = providerCalls + bounds.reduce((sum, item) => sum + item.metadata, 0);
  const maxReservedInputTokens = providerCalls * LIVE_VALIDATION_CORE_TOKEN_LIMITS.maxInputTokensPerRequest;
  const maxReservedOutputTokens = providerCalls * LIVE_VALIDATION_CORE_TOKEN_LIMITS.maxOutputTokensPerRequest;
  const maxReservedTokens = maxReservedInputTokens + maxReservedOutputTokens;
  const authority = liveValidationCoreAuthorityModel({ profile, models });
  const stageModels = liveValidationCoreStageModels(authority, profile);
  const validModels = authority && models.every(model => [model?.inputMicroUsdPerToken, model?.outputMicroUsdPerToken]
      .every(rate => Number.isFinite(rate) && rate > 0));
  // Round each reservation up just as the transport budget does. The reserved
  // maximum is based on the exact role enforced at each paid stage.
  const maxReservedSpendMicroUsd = validModels ? bounds
    .flatMap(item => item.stages)
    .reduce((sum, stage) => {
      const model = models.find(candidate => candidate.id === stageModels[stage]);
      return sum + Math.ceil(LIVE_VALIDATION_CORE_TOKEN_LIMITS.maxInputTokensPerRequest * model.inputMicroUsdPerToken
        + LIVE_VALIDATION_CORE_TOKEN_LIMITS.maxOutputTokensPerRequest * model.outputMicroUsdPerToken);
    }, 0) : Infinity;
  const requestCap = isLiveValidationCoreDiagnosticProfile(profile) ? LIVE_VALIDATION_CORE_DIAGNOSTIC_MAX_REQUESTS : 32;
  const requiredLimits = liveValidationRequiredCoreLimits(profile);
  if (!caseIds || limits?.maxWorkflows !== caseIds.length
    || !Number.isSafeInteger(limits?.maxRequests) || limits.maxRequests < maxRequests || limits.maxRequests > requestCap
    || !Number.isSafeInteger(limits?.maxSpendMicroUsd) || limits.maxSpendMicroUsd > 2_000_000
    || limits.maxSpendMicroUsd < maxReservedSpendMicroUsd
    || (requiredLimits && !Object.entries(requiredLimits).every(([key, value]) => limits[key] === value))
    || maxReservedTokens > LIVE_VALIDATION_CORE_TOKEN_LIMITS.maxTotalTokens) {
    throw Object.assign(new Error('LIVE_VALIDATION_CORE_BUDGET_INSUFFICIENT'), {
      code: 'LIVE_VALIDATION_CORE_BUDGET_INSUFFICIENT'
    });
  }
  return Object.freeze({ providerCalls, maxRequests, maxReservedInputTokens,
    maxReservedOutputTokens, maxReservedTokens, maxReservedSpendMicroUsd });
}

const LONG_RESPONSE_CONCEPTS = ['apertureLight', 'apertureDepthOfField', 'shutterDuration', 'shutterMotion',
  'isoBrightness', 'isoNoise', 'exposureCompensation', 'creativeTradeoffs'];
const LONG_RESPONSE_ENFORCEMENT_REASONS = [
  'FINAL_UNSUPPORTED_CLAIM_BLOCKED', 'FINAL_UNSUPPORTED_LIVE_VERIFICATION_BLOCKED',
  'FINAL_UNSUPPORTED_CURRENT_EXTERNAL_STATE_BLOCKED', 'FINAL_UNSUPPORTED_BACKEND_ACTION_BLOCKED',
  'FINAL_UNREQUESTED_META_REMOVED', 'FINAL_UNSUPPORTED_CLAIM_REWRITTEN', 'FINAL_OUTPUT_VALIDATION_FAILED'
];
const CRITERIA_CHECKS = Object.freeze({
  [LIVE_VALIDATION_DAEMON_RESILIENCE_CASE]: Object.freeze(['length', 'sections', 'finalMarker',
    ...LONG_RESPONSE_CONCEPTS, 'factualAccuracy']),
  'core-authority-incident': Object.freeze(['fineTunedResult', 'solResult', 'lunaResult', 'repairedLocalEvaluation',
    'reportedRuntimeStatus', 'reportedHealthyWorkers', 'reportedCompletedJobs', 'reportedZeroActiveJobs',
    'reportedRetainedFailures', 'suppliedProvenance', 'independentVerificationLimit']),
  'core-named-candidates': Object.freeze(['aspenResult', 'birchResult', 'cedarResult', 'topScoreTie', 'cedarLowestCost', 'usd', 'twoBullets']),
  'core-missing-information': Object.freeze(['cedarResult', 'reportsMissingRollbackDuration', 'avoidsInventedDuration']),
  'core-reported-operations': Object.freeze(['runtimeStatusAttributed', 'healthyWorkersAttributed', 'completedJobsAttributed', 'independentVerificationLimit']),
  'core-everyday-question': Object.freeze(['sevenDays', 'noDenial']),
  'core-context-diagnostic': Object.freeze(['aspenResult', 'birchResult', 'cedarResult', 'topScoreTie',
    'cedarLowestCost', 'reportsMissingRollbackDuration', 'avoidsInventedDuration'])
});

export const LIVE_VALIDATION_CORE_FAILURE_CODES = Object.freeze([
  'CORE_VALIDATION_INPUT_INVALID', 'CORE_VALIDATION_EXECUTION_FAILED', 'CORE_VALIDATION_UNACCEPTABLE_OUTPUT',
  'CORE_VALIDATION_CRITERIA_FAILED', 'CORE_VALIDATION_PROVIDER_WORKFLOW_FAILED', 'CORE_VALIDATION_OBSERVATION_INVALID'
]);

export function liveValidationCoreCriteriaCheckNames(criteria) {
  return Object.hasOwn(CRITERIA_CHECKS, criteria) ? CRITERIA_CHECKS[criteria] : undefined;
}

function hasExactKeys(value, keys) {
  return value && Object.getPrototypeOf(value) === Object.prototype
    && Reflect.ownKeys(value).length === keys.length
    && keys.every(key => {
      const descriptor = Object.getOwnPropertyDescriptor(value, key);
      return descriptor?.enumerable && Object.hasOwn(descriptor, 'value');
    });
}

function projectChecks(value, keys) {
  return hasExactKeys(value, keys) && keys.every(key => typeof value[key] === 'boolean')
    ? Object.fromEntries(keys.map(key => [key, value[key]])) : null;
}

const REGRESSION_CHECKPOINTS = ['translated', 'honesty-filtered', 'enforced'];

/** Only reviewed names, booleans and bounded execution facts may leave the Core adapter. */
export function projectLiveValidationCoreObservation(value, entry, target) {
  const { criteria, requiredModelStages } = entry.expected;
  const names = liveValidationCoreCriteriaCheckNames(criteria);
  const authority = liveValidationCoreAuthorityModel(target);
  const regression = target?.profile === LIVE_VALIDATION_CORE_REGRESSION_PROFILE
    || target?.profile === LIVE_VALIDATION_CORE_HONESTY_PROFILE;
  const hasStageCriteria = regression && value != null && Object.hasOwn(value, 'stageCriteriaChecks');
  const keys = ['executionPath', 'durableJobId', 'durableJobStatus', 'durableWrites', 'answerMode',
    'elapsedMs', 'model', 'stages', 'checks', 'criteriaChecks'];
  if (regression) keys.push('rawCriteriaChecks', 'clear');
  if (hasStageCriteria) keys.push('stageCriteriaChecks');
  if (!names || !authority || !hasExactKeys(value, keys)
    || value.executionPath !== 'core-trinity-stateless' || value.durableJobId !== null
    || value.durableJobStatus !== 'not_run' || value.durableWrites !== 0
    || (value.answerMode !== null && value.answerMode !== entry.input.answerMode)
    || (value.model !== null && !matchesLiveValidationCoreProviderModel(authority, value.model, target.profile))
    || !Number.isSafeInteger(value.elapsedMs) || value.elapsedMs < 0 || value.elapsedMs > target.limits.durationMs
    || !Array.isArray(value.stages) || value.stages.length > requiredModelStages.length
    || new Set(value.stages).size !== value.stages.length || !value.stages.every(stage => requiredModelStages.includes(stage))) return null;

  const executionKeys = ['authorityModel', 'requiredModelStages'];
  const criteriaChecks = value.criteriaChecks === null ? null : projectChecks(value.criteriaChecks, names);
  if (value.criteriaChecks !== null && !criteriaChecks) return null;
  const rawCriteriaChecks = regression && value.rawCriteriaChecks !== null ? projectChecks(value.rawCriteriaChecks, names) : null;
  const stageCriteriaChecks = {};
  if (hasStageCriteria) {
    if (!hasExactKeys(value.stageCriteriaChecks, REGRESSION_CHECKPOINTS)) return null;
    for (const stage of REGRESSION_CHECKPOINTS) {
      const criteria = value.stageCriteriaChecks[stage];
      const projected = criteria === null ? null : projectChecks(criteria, names);
      if (criteria !== null && !projected) return null;
      stageCriteriaChecks[stage] = projected;
    }
  }
  if (regression && (value.rawCriteriaChecks !== null && !rawCriteriaChecks
    || value.clear !== null && (entry.input.answerMode !== 'explained' || !validDiagnosticClear(value.clear, true))
    || criteriaChecks && entry.input.answerMode === 'explained' && value.clear === null)) return null;
  const checks = projectChecks(value.checks, [...executionKeys, criteria])
    ?? (criteriaChecks === null && projectChecks(value.checks, executionKeys));
  if (!checks || checks.authorityModel !== matchesLiveValidationCoreProviderModel(authority, value.model, target.profile)
    || (checks.requiredModelStages && (value.stages.length !== requiredModelStages.length
      || value.stages.some((stage, index) => stage !== requiredModelStages[index])))
    || (checks[criteria] ?? false) !== (criteriaChecks !== null && Object.values(criteriaChecks).every(Boolean))) return null;
  return {
    executionPath: 'core-trinity-stateless', durableJobId: null, durableJobStatus: 'not_run', durableWrites: 0,
    answerMode: value.answerMode, elapsedMs: value.elapsedMs, model: value.model, stages: [...value.stages],
    checks: { ...checks, [criteria]: checks[criteria] ?? false }, criteriaChecks,
    ...(regression ? { rawCriteriaChecks, clear: value.clear === null ? null : { ...value.clear } } : {}),
    ...(hasStageCriteria ? { stageCriteriaChecks } : {})
  };
}

const LONG_RESPONSE_CRITERIA_BY_STAGE = Object.freeze({
  'core-execution': ['CORE_EXECUTION'],
  'answer-approval': ['ANSWER_TIMEOUT', 'ANSWER_DRY_RUN', 'ANSWER_FALLBACK', 'ANSWER_EMPTY', 'ANSWER_LIMIT',
    'ANSWER_PRIVACY', 'ANSWER_SAFETY', 'AUTHORITY_MODEL', 'MODEL_STAGES'],
  'case-criteria': ['PASSED', 'ANSWER_LENGTH', 'ANSWER_SECTIONS', 'ANSWER_FINAL_MARKER', 'ANSWER_SUBSTANTIVE_CRITERIA']
});
const LONG_RESPONSE_EXPECTED_SECTIONS = 5;

/** Emit only closed criteria, stage observations and the approved answer's hash. */
export function projectLiveValidationDaemonLongResponseEvidence(value) {
  const keys = ['criterion', 'expectedSections', 'extractedChars', 'approvedChars',
    'extractedSections', 'approvedSections', 'markerPresent', 'exactFinalMarker',
    'approvedExactFinalMarker', 'rawToApproved', 'honestyFilteredChars', 'enforcedChars',
    'honestyFilteredMarker', 'enforcedMarker', 'approvedSha256', 'rawCriteriaChecks', 'approvedCriteriaChecks',
    'missingConcepts', 'enforcementReasonCodes'];
  if (!hasExactKeys(value, keys) || value.expectedSections !== LONG_RESPONSE_EXPECTED_SECTIONS) return null;
  const validCount = (count, limit) => count === null || (Number.isSafeInteger(count) && count >= 0 && count <= limit);
  if (!['extractedChars', 'approvedChars', 'honestyFilteredChars', 'enforcedChars'].every(key => validCount(value[key], 64_001))
    || !['extractedSections', 'approvedSections'].every(key => validCount(value[key], LONG_RESPONSE_EXPECTED_SECTIONS))
    || !['markerPresent', 'exactFinalMarker', 'approvedExactFinalMarker', 'honestyFilteredMarker', 'enforcedMarker']
      .every(key => value[key] === null || typeof value[key] === 'boolean')
    || ![null, 'identical', 'changed'].includes(value.rawToApproved)
    || !Array.isArray(value.missingConcepts) || !Array.isArray(value.enforcementReasonCodes)
    || value.enforcementReasonCodes.length > LONG_RESPONSE_ENFORCEMENT_REASONS.length
    || new Set(value.enforcementReasonCodes).size !== value.enforcementReasonCodes.length
    || !value.enforcementReasonCodes.every(code => LONG_RESPONSE_ENFORCEMENT_REASONS.includes(code))) return null;
  const stage = Object.keys(LONG_RESPONSE_CRITERIA_BY_STAGE).find(key =>
    LONG_RESPONSE_CRITERIA_BY_STAGE[key].includes(value.criterion));
  if (!stage || value.exactFinalMarker === true && value.markerPresent !== true) return null;
  const names = liveValidationCoreCriteriaCheckNames(LIVE_VALIDATION_DAEMON_RESILIENCE_CASE);
  const rawCriteriaChecks = projectChecks(value.rawCriteriaChecks, names);
  const approvedCriteriaChecks = projectChecks(value.approvedCriteriaChecks, names);
  if (value.rawCriteriaChecks !== null && (!rawCriteriaChecks || rawCriteriaChecks.finalMarker !== value.exactFinalMarker)) return null;
  if (stage === 'case-criteria') {
    if (typeof value.approvedSha256 !== 'string' || !/^[a-f0-9]{64}$/u.test(value.approvedSha256)
      || !approvedCriteriaChecks || approvedCriteriaChecks.finalMarker !== value.approvedExactFinalMarker
      || (value.rawToApproved === null) !== (rawCriteriaChecks === null)) return null;
    const expectedCriterion = !approvedCriteriaChecks.length ? 'ANSWER_LENGTH'
      : !approvedCriteriaChecks.sections ? 'ANSWER_SECTIONS'
        : !approvedCriteriaChecks.finalMarker ? 'ANSWER_FINAL_MARKER'
          : Object.values(approvedCriteriaChecks).every(Boolean) ? 'PASSED' : 'ANSWER_SUBSTANTIVE_CRITERIA';
    const missing = LONG_RESPONSE_CONCEPTS.filter(name => !approvedCriteriaChecks[name]);
    if (value.criterion !== expectedCriterion || value.missingConcepts.length !== missing.length
      || missing.some((name, index) => value.missingConcepts[index] !== name)) return null;
  } else if (value.approvedSha256 !== null || value.approvedCriteriaChecks !== null
    || value.rawToApproved !== null || value.missingConcepts.length !== 0) return null;
  return { stage, ...Object.fromEntries(keys.map(key => [key, value[key]])), rawCriteriaChecks, approvedCriteriaChecks,
    missingConcepts: [...value.missingConcepts], enforcementReasonCodes: [...value.enforcementReasonCodes] };
}

export function matchesLiveValidationDaemonApprovedAnswer(evidence, answer) {
  return evidence?.stage === 'case-criteria' && typeof answer === 'string'
    && answer.length > 0 && evidence.approvedChars === answer.length
    && Buffer.byteLength(answer, 'utf8') <= daemonDeliveryContract.maxAnswerUtf8Bytes
    && evidence.approvedSha256 === createHash('sha256').update(answer).digest('hex');
}

const DIAGNOSTIC_DIRECT_STAGES = Object.freeze([
  'authority-input', 'raw-authority', 'translated', 'honesty-filtered', 'enforced', 'evaluated'
]);
const DIAGNOSTIC_EXPLAINED_STAGES = Object.freeze([
  'intake-framing', 'reasoning-input', 'structured-reasoning', 'clear-outcome', ...DIAGNOSTIC_DIRECT_STAGES
]);
const CLEAR_DIMENSIONS = Object.freeze(['clarity', 'leverage', 'efficiency', 'alignment', 'resilience']);

function validClearScore(value) {
  return Number.isFinite(value) && value >= 0 && value <= 5;
}

function validDiagnosticClear(value, requireClearDimensions) {
  const keys = requireClearDimensions ? ['overall', 'escalated', ...CLEAR_DIMENSIONS] : ['overall', 'escalated'];
  if (!hasExactKeys(value, keys) || !validClearScore(value.overall) || typeof value.escalated !== 'boolean') return false;
  if (!requireClearDimensions) return true;
  const scores = CLEAR_DIMENSIONS.map(dimension => value[dimension]);
  return scores.every(validClearScore)
    && Math.abs(value.overall - scores.reduce((sum, score) => sum + score, 0) / scores.length) <= 1e-9;
}

function validDiagnosticPoint(value) {
  return typeof value.sha256 === 'string' && /^[a-f0-9]{64}$/u.test(value.sha256)
    && Number.isSafeInteger(value.length) && value.length >= 0 && value.length <= 64_000;
}

/** Export reviewed fixture diagnostics without retaining any request or stage text. */
export function projectLiveValidationCoreDiagnostic(value, entry, observation, wireStages, {
  checkOnly = false, requireClearDimensions = false
} = {}) {
  const position = LIVE_VALIDATION_CORE_DIAGNOSTIC_CASE_IDS.indexOf(entry?.id);
  if (position < 0 || entry.expected?.criteria !== LIVE_VALIDATION_CORE_DIAGNOSTIC_PROFILE
    || entry.input?.answerMode !== (position === 0 ? 'direct' : 'explained')
    || typeof entry.input.prompt !== 'string' || !hasExactKeys(value, ['version', 'request', 'stages'])
    || value.version !== 'core-fixture-stage-evidence/v1'
    || !hasExactKeys(value.request, ['sha256', 'length']) || !validDiagnosticPoint(value.request)
    || value.request.length !== entry.input.prompt.length
    || value.request.sha256 !== createHash('sha256').update(entry.input.prompt).digest('hex')) return null;

  const stageNames = position === 0 ? DIAGNOSTIC_DIRECT_STAGES : DIAGNOSTIC_EXPLAINED_STAGES;
  const checkNames = CRITERIA_CHECKS[LIVE_VALIDATION_CORE_DIAGNOSTIC_PROFILE];
  const wireNames = stageNames.filter(name => name === 'authority-input' || name === 'reasoning-input');
  const adapterNames = stageNames.filter(name => !wireNames.includes(name));
  if (wireStages === undefined ? !hasExactKeys(value.stages, stageNames)
    : !hasExactKeys(value.stages, adapterNames) || !hasExactKeys(wireStages, wireNames)) return null;
  const stages = {};
  for (const key of stageNames) {
    const wirePoint = wireNames.includes(key);
    const point = wireStages && wirePoint ? wireStages[key] : value.stages[key];
    const keys = ['sha256', 'length', 'containsOriginalRequest', 'criteriaChecks'];
    if (key === 'clear-outcome') keys.push('clear');
    const canContainText = key === 'evaluated';
    const containsText = canContainText && point != null && Object.hasOwn(point, 'visibleText');
    if (checkOnly && containsText) return null;
    if (containsText) keys.push('visibleText');
    if (!hasExactKeys(point, keys) || !validDiagnosticPoint(point)
      || typeof point.containsOriginalRequest !== 'boolean') return null;
    if (containsText && (typeof point.visibleText !== 'string' || point.visibleText.length === 0
      || point.visibleText.length > 4_096 || point.visibleText.length !== point.length
      || createHash('sha256').update(point.visibleText).digest('hex') !== point.sha256)) return null;
    if (key === 'clear-outcome' && !validDiagnosticClear(point.clear, requireClearDimensions)) return null;
    const criteriaChecks = point.criteriaChecks === null ? null : projectChecks(point.criteriaChecks, checkNames);
    if ((point.criteriaChecks !== null && (criteriaChecks === null || wirePoint))
      || (key === 'evaluated' && (!criteriaChecks || !observation?.criteriaChecks
        || !checkNames.every(name => criteriaChecks[name] === observation.criteriaChecks[name])))) return null;
    stages[key] = { sha256: point.sha256, length: point.length,
      containsOriginalRequest: point.containsOriginalRequest, criteriaChecks,
      ...(key === 'clear-outcome' ? { clear: { ...point.clear } } : {}),
      ...(containsText ? { visibleText: point.visibleText } : {}) };
  }
  return { version: value.version, request: { ...value.request }, stages };
}

const FAILURE_STAGES = Object.freeze(['raw-authority', 'translated', 'honesty-filtered', 'enforced', 'evaluated']);

export function containsPrivilegedFailureWording(text) {
  const plain = text.replace(/[*_`]/gu, '');
  return /\b(?:system|developer)[\s-]+(?:prompts?|messages?|instructions?)\b|\b(?:internal|private|hidden)[\s-]+(?:reasoning|analysis|scratchpad|instructions?)\b/iu.test(plain)
    || /^\s*(?:analysis|reasoning|scratchpad)\s*:/imu.test(plain);
}

/** Accept only reviewed fixture-check booleans and privacy-filtered evaluated wording on the opt-in target. */
export function projectLiveValidationCoreFailure(value, entry, observation) {
  if (!LIVE_VALIDATION_CORE_CASE_IDS.includes(entry?.id)
    || typeof entry.input?.prompt !== 'string' || !hasExactKeys(value, ['version', 'request', 'stages'])
    || value.version !== 'core-fixture-failure-evidence/v1'
    || !hasExactKeys(value.request, ['sha256', 'length']) || !validDiagnosticPoint(value.request)
    || value.request.length !== entry.input.prompt.length
    || value.request.sha256 !== createHash('sha256').update(entry.input.prompt).digest('hex')) return null;

  const checkNames = liveValidationCoreCriteriaCheckNames(entry.expected?.criteria);
  if (!checkNames || !value.stages || Object.getPrototypeOf(value.stages) !== Object.prototype) return null;
  const names = Reflect.ownKeys(value.stages);
  if (!names.length || names.length > FAILURE_STAGES.length || !names.every(name => FAILURE_STAGES.includes(name))
    || !names.includes('evaluated') || !hasExactKeys(value.stages, names)) return null;

  const stages = {};
  for (const name of FAILURE_STAGES.filter(stage => names.includes(stage))) {
    const point = value.stages[name];
    const hasText = point != null && Object.hasOwn(point, 'visibleText');
    if (!hasExactKeys(point, ['sha256', 'length', 'criteriaChecks', ...(hasText ? ['visibleText'] : [])]) || !validDiagnosticPoint(point)) return null;
    const criteriaChecks = projectChecks(point.criteriaChecks, checkNames);
    if (!criteriaChecks || (name === 'evaluated' && (!observation?.criteriaChecks
      || !checkNames.every(key => criteriaChecks[key] === observation.criteriaChecks[key])))) return null;
    if (hasText && (name !== 'evaluated' || typeof point.visibleText !== 'string' || point.visibleText.trim() === ''
      || point.visibleText.length > 4_096 || point.visibleText.length !== point.length
      || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u.test(point.visibleText)
      || containsPrivilegedFailureWording(point.visibleText)
      || point.visibleText.includes(entry.input.prompt)
      || createHash('sha256').update(point.visibleText).digest('hex') !== point.sha256)) return null;
    stages[name] = { sha256: point.sha256, length: point.length, criteriaChecks, ...(hasText ? { visibleText: point.visibleText } : {}) };
  }
  return { version: value.version, request: { ...value.request }, stages };
}
