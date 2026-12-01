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
