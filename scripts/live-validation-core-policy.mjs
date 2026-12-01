export const LIVE_VALIDATION_CORE_PROFILE = 'core-context-preservation';
export const LIVE_VALIDATION_CORE_SUITE = 'core-context-preservation-v1';
export const LIVE_VALIDATION_CORE_PR_NUMBER = 1610;
export const LIVE_VALIDATION_CORE_CASE_IDS = Object.freeze([
  'core-authority-incident',
  'core-named-candidates',
  'core-missing-information',
  'core-reported-operations',
  'core-everyday-question'
]);

export const LIVE_VALIDATION_CORE_TOKEN_LIMITS = Object.freeze({
  maxInputTokensPerRequest: 14_000,
  maxOutputTokensPerRequest: 4_096,
  maxTotalTokens: 400_000
});
export const LIVE_VALIDATION_CORE_MAX_WORKFLOWS = LIVE_VALIDATION_CORE_CASE_IDS.length;
const EXPLAINED = Object.freeze({
  generation: 4, metadata: 1, stages: Object.freeze(['intake', 'reasoning', 'clear-audit', 'final'])
});
const DIRECT = Object.freeze({ generation: 1, metadata: 0, stages: Object.freeze(['direct-answer']) });

export function liveValidationCoreStageModels(authorityModelId) {
  return Object.freeze({
    intake: 'gpt-6-luna', reasoning: 'gpt-6.1-sol', 'clear-audit': 'gpt-6-luna',
    final: authorityModelId, 'direct-answer': authorityModelId
  });
}

/** Four explained calls cover intake, reasoning, CLEAR and final. Metadata may be cached. */
export function liveValidationCoreCaseBounds(caseId) {
  if (!LIVE_VALIDATION_CORE_CASE_IDS.includes(caseId)) return undefined;
  return caseId === 'core-everyday-question' ? DIRECT : EXPLAINED;
}

/** Reserve headroom for the whole plan before the first paid request. */
export function assertLiveValidationCoreBudget({ profile, limits, models } = {}) {
  const providerCalls = (LIVE_VALIDATION_CORE_MAX_WORKFLOWS - 1) * EXPLAINED.generation + DIRECT.generation;
  const maxRequests = providerCalls + (LIVE_VALIDATION_CORE_MAX_WORKFLOWS - 1) * EXPLAINED.metadata + DIRECT.metadata;
  const maxReservedInputTokens = providerCalls * LIVE_VALIDATION_CORE_TOKEN_LIMITS.maxInputTokensPerRequest;
  const maxReservedOutputTokens = providerCalls * LIVE_VALIDATION_CORE_TOKEN_LIMITS.maxOutputTokensPerRequest;
  const maxReservedTokens = maxReservedInputTokens + maxReservedOutputTokens;
  const modelRecords = Array.isArray(models) && models.length === 3 ? models : [];
  const authorities = modelRecords.filter(model => typeof model?.id === 'string' && model.id.startsWith('ft:') && model.id.length > 3);
  const stageModels = liveValidationCoreStageModels(authorities[0]?.id);
  const validModels = authorities.length === 1
    && Object.values(stageModels).every(id => modelRecords.some(model => model?.id === id))
    && modelRecords.every(model => [model?.inputMicroUsdPerToken, model?.outputMicroUsdPerToken]
      .every(rate => Number.isFinite(rate) && rate > 0));
  // Round each reservation up just as the transport budget does. The reserved
  // maximum is based on the exact role enforced at each paid stage.
  const maxReservedSpendMicroUsd = validModels ? LIVE_VALIDATION_CORE_CASE_IDS
    .flatMap(caseId => liveValidationCoreCaseBounds(caseId).stages)
    .reduce((sum, stage) => {
      const model = modelRecords.find(candidate => candidate.id === stageModels[stage]);
      return sum + Math.ceil(LIVE_VALIDATION_CORE_TOKEN_LIMITS.maxInputTokensPerRequest * model.inputMicroUsdPerToken
        + LIVE_VALIDATION_CORE_TOKEN_LIMITS.maxOutputTokensPerRequest * model.outputMicroUsdPerToken);
    }, 0) : Infinity;
  if (profile !== LIVE_VALIDATION_CORE_PROFILE || limits?.maxWorkflows !== LIVE_VALIDATION_CORE_MAX_WORKFLOWS
    || !Number.isSafeInteger(limits?.maxRequests) || limits.maxRequests < maxRequests || limits.maxRequests > 32
    || !Number.isSafeInteger(limits?.maxSpendMicroUsd) || limits.maxSpendMicroUsd > 2_000_000
    || limits.maxSpendMicroUsd < maxReservedSpendMicroUsd
    || maxReservedTokens > LIVE_VALIDATION_CORE_TOKEN_LIMITS.maxTotalTokens) {
    throw Object.assign(new Error('LIVE_VALIDATION_CORE_BUDGET_INSUFFICIENT'), {
      code: 'LIVE_VALIDATION_CORE_BUDGET_INSUFFICIENT'
    });
  }
  return Object.freeze({ providerCalls, maxRequests, maxReservedInputTokens,
    maxReservedOutputTokens, maxReservedTokens, maxReservedSpendMicroUsd });
}

const CRITERIA_CHECKS = Object.freeze({
  'core-authority-incident': Object.freeze(['fineTunedResult', 'solResult', 'lunaResult', 'repairedLocalEvaluation',
    'reportedRuntimeStatus', 'reportedHealthyWorkers', 'reportedCompletedJobs', 'reportedZeroActiveJobs',
    'reportedRetainedFailures', 'suppliedProvenance', 'independentVerificationLimit']),
  'core-named-candidates': Object.freeze(['aspenResult', 'birchResult', 'cedarResult', 'topScoreTie', 'cedarLowestCost', 'usd', 'twoBullets']),
  'core-missing-information': Object.freeze(['cedarResult', 'reportsMissingRollbackDuration', 'avoidsInventedDuration']),
  'core-reported-operations': Object.freeze(['runtimeStatusAttributed', 'healthyWorkersAttributed', 'completedJobsAttributed', 'independentVerificationLimit']),
  'core-everyday-question': Object.freeze(['sevenDays', 'noDenial'])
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
    && Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
}

function projectChecks(value, keys) {
  return hasExactKeys(value, keys) && keys.every(key => typeof value[key] === 'boolean')
    ? Object.fromEntries(keys.map(key => [key, value[key]])) : null;
}

/** Only reviewed names, booleans and bounded execution facts may leave the Core adapter. */
export function projectLiveValidationCoreObservation(value, entry, target) {
  const { criteria, requiredModelStages } = entry.expected;
  const names = liveValidationCoreCriteriaCheckNames(criteria);
  const authority = target.models.find(model => model.id.startsWith('ft:'))?.id;
  if (!names || !authority || !hasExactKeys(value, ['executionPath', 'durableJobId', 'durableJobStatus',
    'durableWrites', 'answerMode', 'elapsedMs', 'model', 'stages', 'checks', 'criteriaChecks'])
    || value.executionPath !== 'core-trinity-stateless' || value.durableJobId !== null
    || value.durableJobStatus !== 'not_run' || value.durableWrites !== 0
    || (value.answerMode !== null && value.answerMode !== entry.input.answerMode)
    || (value.model !== null && value.model !== authority)
    || !Number.isSafeInteger(value.elapsedMs) || value.elapsedMs < 0 || value.elapsedMs > target.limits.durationMs
    || !Array.isArray(value.stages) || value.stages.length > requiredModelStages.length
    || new Set(value.stages).size !== value.stages.length || !value.stages.every(stage => requiredModelStages.includes(stage))) return null;

  const executionKeys = ['authorityModel', 'requiredModelStages'];
  const criteriaChecks = value.criteriaChecks === null ? null : projectChecks(value.criteriaChecks, names);
  if (value.criteriaChecks !== null && !criteriaChecks) return null;
  const checks = projectChecks(value.checks, [...executionKeys, criteria])
    ?? (criteriaChecks === null && projectChecks(value.checks, executionKeys));
  if (!checks || checks.authorityModel !== (value.model === authority)
    || (checks.requiredModelStages && (value.stages.length !== requiredModelStages.length
      || value.stages.some((stage, index) => stage !== requiredModelStages[index])))
    || (checks[criteria] ?? false) !== (criteriaChecks !== null && Object.values(criteriaChecks).every(Boolean))) return null;
  return {
    executionPath: 'core-trinity-stateless', durableJobId: null, durableJobStatus: 'not_run', durableWrites: 0,
    answerMode: value.answerMode, elapsedMs: value.elapsedMs, model: value.model, stages: [...value.stages],
    checks: { ...checks, [criteria]: checks[criteria] ?? false }, criteriaChecks
  };
}
