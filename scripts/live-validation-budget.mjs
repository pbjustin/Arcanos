import { assertLiveValidationCoreBudget, LIVE_VALIDATION_CORE_CASE_IDS, LIVE_VALIDATION_CORE_MAX_WORKFLOWS,
  LIVE_VALIDATION_CORE_PROFILE, LIVE_VALIDATION_CORE_TOKEN_LIMITS, liveValidationCoreCaseBounds,
  liveValidationCoreStageModels } from './live-validation-core-policy.mjs';

/** One process, one admitted deployment run. Reservations are never refunded or reset. */
export const LIVE_VALIDATION_BUDGET_CAPS = Object.freeze({ maxSpendMicroUsd: 2_000_000,
  maxRequests: 32, maxWorkflows: 2, durationMs: 600_000 });
export const LIVE_VALIDATION_TOKEN_LIMITS = Object.freeze({ maxInputTokensPerRequest: 128_000,
  maxOutputTokensPerRequest: 4_096, maxTotalTokens: 400_000 });
export const LIVE_VALIDATION_CONVERSATIONAL_CASE = 'gaming-guide-conversational';
const CASES = new Set(['gaming-guide-positive', 'gaming-guide-negative', LIVE_VALIDATION_CONVERSATIONAL_CASE]);
const STAGES = new Set(['generation', 'answer_audit', 'metadata']);
const MODEL = /^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,255}$/u;

export class LiveValidationBudgetError extends Error {
  constructor(code) { super(code); this.name = 'LiveValidationBudgetError'; this.code = code; }
}
function requireBudget(condition, code) { if (!condition) throw new LiveValidationBudgetError(code); }
function integer(value, minimum = 0, maximum = Number.MAX_SAFE_INTEGER) {
  return Number.isSafeInteger(value) && value >= minimum && value <= maximum;
}
function plain(value, keys) {
  return value && Object.getPrototypeOf(value) === Object.prototype
    && Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key))
    && Object.values(Object.getOwnPropertyDescriptors(value)).every(item => item.enumerable && Object.hasOwn(item, 'value'));
}
function price(model, inputTokens, outputTokens) {
  const amount = Math.ceil(inputTokens * model.inputMicroUsdPerToken + outputTokens * model.outputMicroUsdPerToken);
  requireBudget(integer(amount), 'LIVE_VALIDATION_BUDGET_PRICE_INVALID'); return amount;
}

/** The Railway service is single replica; process restart requires a new explicitly authorized run. */
export function createLiveValidationBudget({ limits: configured = LIVE_VALIDATION_BUDGET_CAPS, models,
  profile, now = Date.now, expiresAtMs } = {}) {
  requireBudget(typeof now === 'function', 'LIVE_VALIDATION_BUDGET_CLOCK_INVALID');
  requireBudget(profile === undefined || profile === LIVE_VALIDATION_CORE_PROFILE, 'LIVE_VALIDATION_BUDGET_LIMITS_INVALID');
  const core = profile === LIVE_VALIDATION_CORE_PROFILE;
  const caps = core ? { ...LIVE_VALIDATION_BUDGET_CAPS, maxWorkflows: LIVE_VALIDATION_CORE_MAX_WORKFLOWS } : LIVE_VALIDATION_BUDGET_CAPS;
  requireBudget(plain(configured, Object.keys(LIVE_VALIDATION_BUDGET_CAPS))
    && Object.entries(caps).every(([key, maximum]) => integer(configured[key], 1, maximum)),
  'LIVE_VALIDATION_BUDGET_LIMITS_INVALID');
  requireBudget(Array.isArray(models) && models.length > 0 && models.length <= 8
    && models.every(model => plain(model, ['id', 'inputMicroUsdPerToken', 'outputMicroUsdPerToken'])
      && typeof model.id === 'string' && MODEL.test(model.id)
      && [model.inputMicroUsdPerToken, model.outputMicroUsdPerToken].every(rate =>
        typeof rate === 'number' && Number.isFinite(rate) && rate > 0 && rate <= 100_000))
    && new Set(models.map(model => model.id)).size === models.length, 'LIVE_VALIDATION_BUDGET_MODELS_INVALID');
  const approvedModels = structuredClone(models);
  if (core) assertLiveValidationCoreBudget({ profile, limits: configured, models: approvedModels });
  const coreStageModels = core ? liveValidationCoreStageModels(approvedModels.find(model => model.id.startsWith('ft:')).id) : undefined;
  const tokenLimits = core ? LIVE_VALIDATION_CORE_TOKEN_LIMITS : LIVE_VALIDATION_TOKEN_LIMITS;
  const limits = Object.freeze({ ...tokenLimits, ...configured, maxConcurrency: 1, maxRetries: 0 });
  const startedAtMs = now(); let lastSeenAtMs = startedAtMs;
  requireBudget(integer(startedAtMs), 'LIVE_VALIDATION_BUDGET_CLOCK_INVALID');
  const deadline = expiresAtMs === undefined ? startedAtMs + limits.durationMs : expiresAtMs;
  requireBudget(integer(deadline, startedAtMs + 1, startedAtMs + limits.durationMs), 'LIVE_VALIDATION_BUDGET_EXPIRED');
  const usage = Object.fromEntries(['requests', 'providerCalls', 'generationCalls', 'auditCalls',
    'reservedInputTokens', 'reservedOutputTokens', 'reservedTotalTokens', 'reservedSpendMicroUsd',
    'observedInputTokens', 'observedOutputTokens', 'observedSpendMicroUsd'].map(key => [key, 0]));
  const workflows = new Set(); let workflow; let pending; let closed = false;
  let conversationalGenerationReserved = false;
  let coreRequests;
  function close() { closed = true; }
  function current() {
    const value = now();
    if (!integer(value, lastSeenAtMs)) { close(); throw new LiveValidationBudgetError('LIVE_VALIDATION_BUDGET_CLOCK_INVALID'); }
    lastSeenAtMs = value;
    if (value >= deadline) { close(); throw new LiveValidationBudgetError('LIVE_VALIDATION_BUDGET_EXPIRED'); }
    requireBudget(!closed, 'LIVE_VALIDATION_RUN_CLOSED'); return value;
  }
  function snapshot() {
    // Inspection remains available after timeout/failure so the result retains consumed reservations.
    const value = now();
    if (!integer(value, lastSeenAtMs)) close();
    else { lastSeenAtMs = value; if (value >= deadline) close(); }
    return { usage: { ...usage, metadataRequests: usage.requests - usage.providerCalls,
      observedTotalTokens: usage.observedInputTokens + usage.observedOutputTokens,
      elapsedMs: Math.max(0, lastSeenAtMs - startedAtMs) }, limits: { ...limits },
      counts: { workflows: workflows.size, pendingRequests: pending ? 1 : 0 }, closed };
  }
  return Object.freeze({
    beginWorkflow(caseId) {
      current(); requireBudget(core ? LIVE_VALIDATION_CORE_CASE_IDS.includes(caseId) : CASES.has(caseId),
        'LIVE_VALIDATION_CASE_FORBIDDEN');
      requireBudget(!workflow && !pending, 'LIVE_VALIDATION_CONCURRENCY_LIMIT');
      requireBudget(!workflows.has(caseId), 'LIVE_VALIDATION_WORKFLOW_REPLAY');
      requireBudget(workflows.size < limits.maxWorkflows, 'LIVE_VALIDATION_WORKFLOW_LIMIT');
      if (core) {
        requireBudget(caseId === LIVE_VALIDATION_CORE_CASE_IDS[workflows.size], 'LIVE_VALIDATION_CORE_CASE_ORDER_INVALID');
        coreRequests = { generation: 0, metadata: 0 };
      }
      workflows.add(caseId); workflow = caseId;
    },
    endWorkflow() {
      current(); requireBudget(workflow && !pending, 'LIVE_VALIDATION_WORKFLOW_INVALID');
      requireBudget(workflow !== LIVE_VALIDATION_CONVERSATIONAL_CASE || conversationalGenerationReserved,
        'LIVE_VALIDATION_GENERATION_REQUIRED');
      if (core && coreRequests.generation !== liveValidationCoreCaseBounds(workflow).generation) {
        close(); throw new LiveValidationBudgetError('LIVE_VALIDATION_GENERATION_REQUIRED');
      }
      workflow = undefined;
    },
    reserve(request) {
      current(); requireBudget(!pending, 'LIVE_VALIDATION_CONCURRENCY_LIMIT');
      requireBudget(plain(request, ['model', 'inputTokens', 'outputTokens', 'stage']) && STAGES.has(request.stage),
        'LIVE_VALIDATION_BUDGET_RESERVATION_INVALID');
      if (core) {
        const bounds = liveValidationCoreCaseBounds(workflow);
        requireBudget(bounds, 'LIVE_VALIDATION_WORKFLOW_REQUIRED');
        if (request.stage === 'answer_audit') {
          close(); throw new LiveValidationBudgetError('LIVE_VALIDATION_AUDIT_FORBIDDEN');
        }
        if (coreRequests[request.stage] >= bounds[request.stage]
          || request.stage === 'metadata' && coreRequests.generation > 0) {
          close(); throw new LiveValidationBudgetError('LIVE_VALIDATION_CORE_REQUEST_LIMIT');
        }
        const expectedModel = request.stage === 'metadata'
          ? coreStageModels.intake : coreStageModels[bounds.stages[coreRequests.generation]];
        if (request.model !== expectedModel) {
          close(); throw new LiveValidationBudgetError('LIVE_VALIDATION_CORE_MODEL_STAGE_MISMATCH');
        }
      }
      if (workflow === 'gaming-guide-negative') { close(); throw new LiveValidationBudgetError('LIVE_VALIDATION_NEGATIVE_PROVIDER_FORBIDDEN'); }
      const conversationalContent = workflow === LIVE_VALIDATION_CONVERSATIONAL_CASE && request.stage !== 'metadata';
      if (conversationalContent && request.stage !== 'generation') {
        close(); throw new LiveValidationBudgetError('LIVE_VALIDATION_AUDIT_FORBIDDEN');
      }
      if (conversationalContent && conversationalGenerationReserved) {
        close(); throw new LiveValidationBudgetError('LIVE_VALIDATION_CONVERSATIONAL_RETRY_FORBIDDEN');
      }
      requireBudget(core || request.stage === 'metadata' || workflow === 'gaming-guide-positive' || conversationalContent,
        'LIVE_VALIDATION_WORKFLOW_REQUIRED');
      const model = approvedModels.find(candidate => candidate.id === request.model);
      requireBudget(model, 'LIVE_VALIDATION_MODEL_UNAPPROVED');
      requireBudget(integer(request.inputTokens, 0, limits.maxInputTokensPerRequest)
        && integer(request.outputTokens, 0, limits.maxOutputTokensPerRequest)
        && (request.stage === 'metadata' ? request.inputTokens === 0 && request.outputTokens === 0
          : request.inputTokens > 0 && request.outputTokens > 0), 'LIVE_VALIDATION_BUDGET_RESERVATION_INVALID');
      const reservedSpendMicroUsd = price(model, request.inputTokens, request.outputTokens);
      if (usage.requests + 1 > limits.maxRequests
        || usage.reservedTotalTokens + request.inputTokens + request.outputTokens > limits.maxTotalTokens
        || usage.reservedSpendMicroUsd + reservedSpendMicroUsd > limits.maxSpendMicroUsd) {
        close(); throw new LiveValidationBudgetError('LIVE_VALIDATION_BUDGET_EXHAUSTED');
      }
      usage.requests++;
      usage.providerCalls += Number(request.stage !== 'metadata');
      usage.generationCalls += Number(request.stage === 'generation');
      usage.auditCalls += Number(request.stage === 'answer_audit');
      usage.reservedInputTokens += request.inputTokens; usage.reservedOutputTokens += request.outputTokens;
      usage.reservedTotalTokens += request.inputTokens + request.outputTokens;
      usage.reservedSpendMicroUsd += reservedSpendMicroUsd;
      if (core) coreRequests[request.stage]++;
      if (conversationalContent) conversationalGenerationReserved = true;
      pending = { ...request, id: usage.requests, modelPrice: model }; return pending.id;
    },
    settle(id, observed) {
      current();
      if (!(pending?.id === id && plain(observed, ['model', 'inputTokens', 'outputTokens'])
        && observed.model === pending.model && integer(observed.inputTokens, 0, pending.inputTokens)
        && integer(observed.outputTokens, 0, pending.outputTokens))) {
        close(); throw new LiveValidationBudgetError('LIVE_VALIDATION_USAGE_INVALID');
      }
      usage.observedInputTokens += observed.inputTokens; usage.observedOutputTokens += observed.outputTokens;
      const estimatedCostMicroUsd = price(pending.modelPrice, observed.inputTokens, observed.outputTokens);
      usage.observedSpendMicroUsd += estimatedCostMicroUsd;
      pending = undefined;
      if (core) return { inputTokens: observed.inputTokens, outputTokens: observed.outputTokens, estimatedCostMicroUsd };
    },
    remainingMs() { return deadline - current(); }, snapshot, close
  });
}
