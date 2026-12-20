import { assertLiveValidationCoreBudget, LIVE_VALIDATION_CORE_REGRESSION_PROFILE, LIVE_VALIDATION_CORE_TOKEN_LIMITS, liveValidationCoreCaseBounds,
  liveValidationCoreAuthorityModel, liveValidationCoreCaseIds, liveValidationCoreStageModels } from './live-validation-core-policy.mjs';

/** One process, one admitted deployment run. Reservations are never refunded or reset. */
export const LIVE_VALIDATION_BUDGET_CAPS = Object.freeze({ maxSpendMicroUsd: 2_000_000,
  maxRequests: 32, maxWorkflows: 2, durationMs: 600_000 });
export const LIVE_VALIDATION_TOKEN_LIMITS = Object.freeze({ maxInputTokensPerRequest: 128_000,
  maxOutputTokensPerRequest: 4_096, maxTotalTokens: 400_000 });
export const LIVE_VALIDATION_INPUT_TOKEN_OVERHEAD = 1_024;
export const LIVE_VALIDATION_CONVERSATIONAL_CASE = 'gaming-guide-conversational';
export const LIVE_VALIDATION_SEMANTIC_PROFILE = 'gaming-semantic-v2';
export const LIVE_VALIDATION_SEMANTIC_CASES = Object.freeze([
  'gaming-semantic-mission', 'gaming-semantic-quest', 'gaming-semantic-mechanic', LIVE_VALIDATION_CONVERSATIONAL_CASE
]);
// A standalone version check uses the existing mechanic allocation. It never
// extends the default corpus, stage count or per-PR spending authority.
export const VERSION_CASE = 'gaming-semantic-version';
export const SELECTABLE_GAMING_CASES = Object.freeze([...LIVE_VALIDATION_SEMANTIC_CASES, VERSION_CASE]);
export const gamingClaimSlot = id => id === VERSION_CASE ? 'gaming-semantic-mechanic' : id;
export const LIVE_VALIDATION_SEMANTIC_LIMITS = Object.freeze({
  ...LIVE_VALIDATION_BUDGET_CAPS, maxRequests: 14, maxWorkflows: LIVE_VALIDATION_SEMANTIC_CASES.length
});
// An explicit local-only cohort. Never extend a historical semantic case allocation.
export const COORDINATED_PROFILE = 'gaming-coordinated-1631';
// Reuse the reviewed three-model Sol policy, without selecting a Core workflow or its allowance.
export const COORDINATED_MODEL_POLICY = LIVE_VALIDATION_CORE_REGRESSION_PROFILE;
export const COORDINATED_BEHAVIOR = 'arcanos-behavior/v1';
export const COORDINATED_SWTOR_CASE = 'swtor-ventures';
export const COORDINATED_CASES = Object.freeze([COORDINATED_SWTOR_CASE, 'swtorista-followup', 'elden-ring-guard-counter',
  'gta-iv-pay-and-spray', 'skyrim-transmute-iron', 'minecraft-spyglass-holdout']);
export const COORDINATED_LIMITS = Object.freeze({ maxSpendMicroUsd: 3_600_000, maxRequests: 24, maxWorkflows: 6, durationMs: 1_080_000 });
export const COORDINATED_SLOT = Object.freeze({ maxSpendMicroUsd: 600_000, maxRequests: 4, maxWorkflows: 1, durationMs: 180_000 });

// Preserve the original integrated PR's prepared scopes. The stable release
// PR admits only the full published cohort under its own permanent claim.
export const COORDINATED_RELEASE_PR = 1629;
const COORDINATED_INTEGRATED_PR = 1631;
export function coordinatedPrSupportsSelection(prNumber, gamingCase) {
  return prNumber === COORDINATED_INTEGRATED_PR
    || prNumber === COORDINATED_RELEASE_PR && gamingCase === undefined;
}

// The reviewed target is shared. Only this workflow has a separate one-shot allowance.
export function coordinatedLimits(gamingCase) {
  if (gamingCase === undefined) return COORDINATED_LIMITS;
  requireBudget(gamingCase === COORDINATED_SWTOR_CASE, 'LIVE_VALIDATION_GAMING_CASE_INVALID');
  return COORDINATED_SLOT;
}

export const COORDINATED_STAGES = Object.freeze([
  Object.freeze({ stage: 'intake', effort: 'none', maxOutputTokens: 500 }),
  Object.freeze({ stage: 'reasoning', effort: 'low', maxOutputTokens: 4096 }),
  Object.freeze({ stage: 'final', effort: 'low', maxOutputTokens: 1000, behavioralProfile: COORDINATED_BEHAVIOR })
]);

/** Require the same bounded completion totals from the child, local receipt and approval rehearsal. */
export function coordinatedUsageComplete(usage, limits) {
  return usage?.providerCalls === limits.maxWorkflows * COORDINATED_STAGES.length
    && integer(usage.metadataRequests, 0, limits.maxWorkflows)
    && usage.requests === usage.providerCalls + usage.metadataRequests && usage.requests <= limits.maxRequests
    && integer(usage.reservedSpendMicroUsd, 0, limits.maxSpendMicroUsd)
    && integer(usage.observedSpendMicroUsd, 0, usage.reservedSpendMicroUsd);
}

const GROUNDED = { generation: 3, metadata: 1, stages: ['intake', 'reasoning', 'final'] };
const CONVERSATION = { generation: 1, metadata: 1, stages: ['direct-answer'] };
const semanticBounds = id => id === LIVE_VALIDATION_CONVERSATIONAL_CASE ? CONVERSATION : GROUNDED;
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

export function coordinatedStageModels(models) {
  const authority = liveValidationCoreAuthorityModel({ profile: COORDINATED_MODEL_POLICY, models });
  requireBudget(authority, 'LIVE_VALIDATION_BUDGET_MODELS_INVALID');
  return liveValidationCoreStageModels(authority, COORDINATED_MODEL_POLICY);
}

function semanticStageModels(models, gamingCase) {
  if (COORDINATED_CASES.includes(gamingCase)) return coordinatedStageModels(models);
  const authority = models.find(model => model.id.startsWith('ft:') && model.id.length > 3);
  return liveValidationCoreStageModels(authority?.id, LIVE_VALIDATION_SEMANTIC_PROFILE);
}

/** Disjoint, non-transferable shares of the reviewed suite. One share per
 * generation slot, with a separate free metadata lookup per workflow. */
export function semanticGamingCaseLimits(id) {
  requireBudget(SELECTABLE_GAMING_CASES.includes(id), 'LIVE_VALIDATION_GAMING_CASE_INVALID');
  const { generation, metadata } = semanticBounds(id);
  const total = LIVE_VALIDATION_SEMANTIC_CASES.reduce((n, key) => n + semanticBounds(key).generation, 0);
  const share = amount => Math.floor(amount * generation / total);
  return Object.freeze({ maxWorkflows: 1, maxRequests: generation + metadata,
    maxSpendMicroUsd: share(LIVE_VALIDATION_SEMANTIC_LIMITS.maxSpendMicroUsd),
    durationMs: share(LIVE_VALIDATION_SEMANTIC_LIMITS.durationMs) });
}

/** Bound the entire run before egress, while allowing the four prompts to differ in length.
 * Charge every reserved token at the highest input price, add the positive output
 * premium for each fixed stage and allow one microUSD of rounding per generation. */
export function semanticGamingTokenLimits(models, gamingCase) {
  const limits = gamingCase === undefined ? LIVE_VALIDATION_SEMANTIC_LIMITS
    : COORDINATED_CASES.includes(gamingCase) ? COORDINATED_SLOT : semanticGamingCaseLimits(gamingCase);
  const roles = semanticStageModels(models, gamingCase);
  const stages = (gamingCase === undefined ? LIVE_VALIDATION_SEMANTIC_CASES : [gamingCase]).flatMap(id => semanticBounds(id).stages);
  const prices = stages.map(stage => models.find(model => model.id === roles[stage]));
  requireBudget(models.length === 3 && prices.every(Boolean), 'LIVE_VALIDATION_BUDGET_MODELS_INVALID');
  const maxInputRate = Math.max(...models.map(model => model.inputMicroUsdPerToken));
  const outputPremium = prices.reduce((sum, model) => sum + LIVE_VALIDATION_TOKEN_LIMITS.maxOutputTokensPerRequest
    * Math.max(0, model.outputMicroUsdPerToken - maxInputRate), 0);
  const maxTotalTokens = Math.min(
    Math.floor(LIVE_VALIDATION_TOKEN_LIMITS.maxTotalTokens * limits.maxSpendMicroUsd / LIVE_VALIDATION_SEMANTIC_LIMITS.maxSpendMicroUsd),
    Math.floor((limits.maxSpendMicroUsd - stages.length - outputPremium) / maxInputRate));
  // Each dispatch already reserves the SDK framing allowance plus the complete output limit.
  requireBudget(maxTotalTokens >= stages.length * (LIVE_VALIDATION_INPUT_TOKEN_OVERHEAD + LIVE_VALIDATION_TOKEN_LIMITS.maxOutputTokensPerRequest),
    'LIVE_VALIDATION_SEMANTIC_BUDGET_INSUFFICIENT');
  return Object.freeze({ ...LIVE_VALIDATION_TOKEN_LIMITS, maxTotalTokens });
}

/** The Railway service is single replica; process restart requires a new explicitly authorized run. */
export function createLiveValidationBudget({ limits: configured = LIVE_VALIDATION_BUDGET_CAPS, models,
  profile, gamingCase, now = Date.now, expiresAtMs } = {}) {
  requireBudget(typeof now === 'function', 'LIVE_VALIDATION_BUDGET_CLOCK_INVALID');
  const coordinated = profile === COORDINATED_PROFILE;
  const semantic = coordinated || profile === LIVE_VALIDATION_SEMANTIC_PROFILE;
  requireBudget(!coordinated || COORDINATED_CASES.includes(gamingCase), 'LIVE_VALIDATION_GAMING_CASE_INVALID');
  requireBudget(gamingCase === undefined || semantic, 'LIVE_VALIDATION_GAMING_CASE_INVALID');
  const scoped = coordinated ? COORDINATED_SLOT : gamingCase === undefined ? undefined : semanticGamingCaseLimits(gamingCase);
  const caseIds = scoped ? [gamingCase] : semantic ? LIVE_VALIDATION_SEMANTIC_CASES : liveValidationCoreCaseIds(profile);
  const core = !semantic && Boolean(caseIds);
  requireBudget(profile === undefined || caseIds, 'LIVE_VALIDATION_BUDGET_LIMITS_INVALID');
  const caps = coordinated ? COORDINATED_LIMITS : semantic ? LIVE_VALIDATION_SEMANTIC_LIMITS
    : core ? { ...LIVE_VALIDATION_BUDGET_CAPS, maxWorkflows: caseIds.length } : LIVE_VALIDATION_BUDGET_CAPS;
  requireBudget(plain(configured, Object.keys(LIVE_VALIDATION_BUDGET_CAPS))
    && Object.entries(caps).every(([key, maximum]) => semantic ? configured[key] === maximum : integer(configured[key], 1, maximum)),
  'LIVE_VALIDATION_BUDGET_LIMITS_INVALID');
  requireBudget(Array.isArray(models) && models.length > 0 && models.length <= 8
    && models.every(model => plain(model, ['id', 'inputMicroUsdPerToken', 'outputMicroUsdPerToken'])
      && typeof model.id === 'string' && MODEL.test(model.id)
      && [model.inputMicroUsdPerToken, model.outputMicroUsdPerToken].every(rate =>
        typeof rate === 'number' && Number.isFinite(rate) && rate > 0 && rate <= 100_000))
    && new Set(models.map(model => model.id)).size === models.length, 'LIVE_VALIDATION_BUDGET_MODELS_INVALID');
  const approvedModels = models.map(model => ({ ...model }));
  if (core) assertLiveValidationCoreBudget({ profile, limits: configured, models: approvedModels });
  const tokenLimits = semantic ? semanticGamingTokenLimits(approvedModels, gamingCase)
    : core ? LIVE_VALIDATION_CORE_TOKEN_LIMITS : LIVE_VALIDATION_TOKEN_LIMITS;
  const stageModels = semantic ? semanticStageModels(approvedModels, gamingCase)
    : core ? liveValidationCoreStageModels(liveValidationCoreAuthorityModel({ profile, models: approvedModels }), profile) : undefined;
  const caseBounds = semantic ? semanticBounds : liveValidationCoreCaseBounds;
  const limits = Object.freeze({ ...tokenLimits, ...(scoped ?? configured), maxConcurrency: 1, maxRetries: 0 });
  const startedAtMs = now(); let lastSeenAtMs = startedAtMs;
  requireBudget(integer(startedAtMs), 'LIVE_VALIDATION_BUDGET_CLOCK_INVALID');
  const deadline = expiresAtMs === undefined ? startedAtMs + limits.durationMs : expiresAtMs;
  requireBudget(integer(deadline, startedAtMs + 1, startedAtMs + limits.durationMs), 'LIVE_VALIDATION_BUDGET_EXPIRED');
  const usage = Object.fromEntries(['requests', 'providerCalls', 'generationCalls', 'auditCalls',
    'reservedInputTokens', 'reservedOutputTokens', 'reservedTotalTokens', 'reservedSpendMicroUsd',
    'observedInputTokens', 'observedOutputTokens', 'observedSpendMicroUsd'].map(key => [key, 0]));
  const workflows = new Set(); let workflow; let pending; let closed = false;
  let conversationalGenerationReserved = false;
  let caseRequests;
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
      current(); requireBudget(caseIds ? caseIds.includes(caseId) : CASES.has(caseId),
        'LIVE_VALIDATION_CASE_FORBIDDEN');
      requireBudget(!workflow && !pending, 'LIVE_VALIDATION_CONCURRENCY_LIMIT');
      requireBudget(!workflows.has(caseId), 'LIVE_VALIDATION_WORKFLOW_REPLAY');
      requireBudget(workflows.size < limits.maxWorkflows, 'LIVE_VALIDATION_WORKFLOW_LIMIT');
      if (caseIds) {
        requireBudget(caseId === caseIds[workflows.size], semantic
          ? 'LIVE_VALIDATION_SEMANTIC_CASE_ORDER_INVALID' : 'LIVE_VALIDATION_CORE_CASE_ORDER_INVALID');
        caseRequests = { generation: 0, metadata: 0 };
      }
      workflows.add(caseId); workflow = caseId;
    },
    endWorkflow() {
      current(); requireBudget(workflow && !pending, 'LIVE_VALIDATION_WORKFLOW_INVALID');
      requireBudget(workflow !== LIVE_VALIDATION_CONVERSATIONAL_CASE || conversationalGenerationReserved,
        'LIVE_VALIDATION_GENERATION_REQUIRED');
      if (caseIds && caseRequests.generation !== caseBounds(workflow).generation) {
        close(); throw new LiveValidationBudgetError('LIVE_VALIDATION_GENERATION_REQUIRED');
      }
      workflow = undefined;
    },
    reserve(request) {
      current(); requireBudget(!pending, 'LIVE_VALIDATION_CONCURRENCY_LIMIT');
      requireBudget(plain(request, ['model', 'inputTokens', 'outputTokens', 'stage']) && STAGES.has(request.stage),
        'LIVE_VALIDATION_BUDGET_RESERVATION_INVALID');
      if (caseIds) {
        requireBudget(workflow, 'LIVE_VALIDATION_WORKFLOW_REQUIRED');
        const bounds = caseBounds(workflow);
        if (request.stage === 'answer_audit') {
          close(); throw new LiveValidationBudgetError('LIVE_VALIDATION_AUDIT_FORBIDDEN');
        }
        if (caseRequests[request.stage] >= bounds[request.stage]
          || request.stage === 'metadata' && caseRequests.generation > 0) {
          close(); throw new LiveValidationBudgetError(semantic
            ? 'LIVE_VALIDATION_SEMANTIC_REQUEST_LIMIT' : 'LIVE_VALIDATION_CORE_REQUEST_LIMIT');
        }
        const expectedModel = request.stage === 'metadata'
          ? stageModels.intake : stageModels[bounds.stages[caseRequests.generation]];
        if (request.model !== expectedModel) {
          close(); throw new LiveValidationBudgetError(semantic
            ? 'LIVE_VALIDATION_SEMANTIC_MODEL_STAGE_MISMATCH' : 'LIVE_VALIDATION_CORE_MODEL_STAGE_MISMATCH');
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
      requireBudget(caseIds || request.stage === 'metadata' || workflow === 'gaming-guide-positive' || conversationalContent,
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
      if (caseIds) caseRequests[request.stage]++;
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
      if (caseIds) return { inputTokens: observed.inputTokens, outputTokens: observed.outputTokens, estimatedCostMicroUsd };
    },
    remainingMs() { return deadline - current(); }, snapshot, close
  });
}
