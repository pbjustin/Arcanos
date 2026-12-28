import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { createLiveValidationBudget, LIVE_VALIDATION_CONVERSATIONAL_CASE, LIVE_VALIDATION_INPUT_TOKEN_OVERHEAD,
  COORDINATED_MODEL_POLICY, COORDINATED_PROFILE, COORDINATED_STAGES, LIVE_VALIDATION_SEMANTIC_PROFILE } from './live-validation-budget.mjs';
import { isLiveValidationCoreDiagnosticProfile, isLiveValidationSolAuthorityProfile,
  LIVE_VALIDATION_CORE_REGRESSION_PROFILE, liveValidationCoreCaseBounds, liveValidationCoreCaseIds,
  matchesLiveValidationCoreProviderModel } from './live-validation-core-policy.mjs';
import { createLiveValidationProviderTransport, LIVE_VALIDATION_MODEL_URL_PREFIX,
  LIVE_VALIDATION_RESPONSES_URL, validateLiveValidationProviderRequest } from './live-validation-egress.mjs';

const REQUEST_LIMIT = 4_000_000;
const STAGES = new Set(['generation', 'answer_audit']);
// Closed final replies. They select offered evidence and cannot carry prose.
const SELECTION_FORMATS = ['gaming_gameplay_selection_v1', 'gaming_evidence_claims_v1', 'gaming_reading_selection_v1'];
const MODEL = /^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,255}$/u;
const REPLACEMENT_PROFILE_ID = 'arcanos-behavior/v1';
const REPLACEMENT_PROFILE_HEADER = 'ARCANOS Behavioral Profile ' + REPLACEMENT_PROFILE_ID;
const CLEAR_AUDIT_MARKER = 'Evaluate the following Reasoning Ledger based on the CLEAR principles.';
const STRUCTURED_REASONING_SCHEMAS = ['trinity_structured_reasoning', 'trinity_structured_reasoning_compact'];
const DYNAMIC_REASONING_EFFORTS = ['low', 'medium', 'high'];
export const LIVE_VALIDATION_METADATA_RESERVED_CODES = Object.freeze([
  'LIVE_VALIDATION_METADATA_UNAUTHORIZED', 'LIVE_VALIDATION_METADATA_FORBIDDEN',
  'LIVE_VALIDATION_METADATA_NOT_FOUND', 'LIVE_VALIDATION_METADATA_RATE_LIMITED',
  'LIVE_VALIDATION_METADATA_ACCESS_DENIED', // Retain receipts produced before 401 and 403 were distinguished.
  'LIVE_VALIDATION_METADATA_TRANSPORT_FAILED', 'LIVE_VALIDATION_MODEL_VALIDATION_FAILED',
  'LIVE_VALIDATION_PROVIDER_RESPONSE_INVALID', 'LIVE_VALIDATION_PROVIDER_RESPONSE_LIMIT',
  'LIVE_VALIDATION_PROVIDER_TIMEOUT', 'LIVE_VALIDATION_USAGE_INVALID'
]);
export const LIVE_VALIDATION_METADATA_DIAGNOSTIC_CODES = Object.freeze([
  ...LIVE_VALIDATION_METADATA_RESERVED_CODES, 'LIVE_VALIDATION_PROVIDER_FAILED',
  'LIVE_VALIDATION_PROVIDER_CANCELLED', 'LIVE_VALIDATION_RUN_CLOSED',
  'LIVE_VALIDATION_NEGATIVE_PROVIDER_FORBIDDEN', 'LIVE_VALIDATION_DURATION_LIMIT',
  'LIVE_VALIDATION_BUDGET_EXHAUSTED', 'LIVE_VALIDATION_BUDGET_EXPIRED', 'LIVE_VALIDATION_CORE_REQUEST_LIMIT',
  'LIVE_VALIDATION_SEMANTIC_REQUEST_LIMIT', 'LIVE_VALIDATION_SEMANTIC_MODEL_STAGE_MISMATCH',
  'LIVE_VALIDATION_BUDGET_CLOCK_INVALID', 'LIVE_VALIDATION_CONCURRENCY_LIMIT'
]);
export class LiveValidationProviderError extends Error {
  constructor(code) { super(code); this.name = 'LiveValidationProviderError'; this.code = code; }
}
function requireProvider(condition, code) { if (!condition) throw new LiveValidationProviderError(code); }
function integer(value, minimum = 0) { return Number.isSafeInteger(value) && value >= minimum; }
function safeCode(error) {
  return /^LIVE_VALIDATION_[A-Z_]+$/u.test(error?.code ?? '') ? error.code : 'LIVE_VALIDATION_PROVIDER_FAILED';
}

// When a complete passage catalog is unavailable the ordinary guide
// pipeline can request independently checked, source-bound prose blocks.
// Admit only the closed schema produced by createGamingProseCitations.
function isBoundGamingProseFormat(format) {
  const ids = format?.schema?.properties?.blocks?.items?.properties?.sourceIds?.items?.enum;
  return format?.name === 'gaming_prose_citations_v1' && Array.isArray(ids) && ids.length > 0
    && new Set(ids).size === ids.length && ids.every(id => typeof id === 'string' && /^source_[a-f0-9]{24}$/u.test(id))
    && isDeepStrictEqual(format.schema, {
      type: 'object', additionalProperties: false, required: ['blocks'], properties: { blocks: { type: 'array', items: {
        type: 'object', additionalProperties: false, required: ['text', 'sourceIds'], properties: {
          text: { type: 'string' }, sourceIds: { type: 'array', items: { type: 'string', enum: ids } }
        }
      } } }
    });
}

function containsInputText(input, expected, roles) {
  return Array.isArray(input) && input.some(message => roles.includes(message.role)
    && (typeof message.content === 'string' ? message.content.includes(expected)
      : message.content.some(part => part.text.includes(expected))));
}

function containsUserPrompt(input, prompt) {
  return typeof input === 'string' ? input.includes(prompt) : containsInputText(input, prompt, ['user']);
}

function assertReplacementStage(body, stage, prompt, instructions, coreAuthorityOutputFormat) {
  const systemContains = text => body.instructions?.includes(text)
    || containsInputText(body.input, text, ['system', 'developer']);
  const profileId = body.metadata?.arcanos_behavioral_profile;
  const clear = systemContains(CLEAR_AUDIT_MARKER);
  const format = body.text?.format;
  const prose = format === undefined || format?.type === 'text';
  const reasoning = stage === 'reasoning';
  const authority = stage === 'direct-answer' || stage === 'final';
  const validContext = containsUserPrompt(body.input, prompt) && !systemContains(prompt);
  const exactProfile = profileId === REPLACEMENT_PROFILE_ID
    && (body.instructions === instructions || body.instructions?.startsWith(instructions + '\n\n'));
  const noBehavioralProfile = profileId === undefined && !systemContains(REPLACEMENT_PROFILE_HEADER);
  const reasoningFormat = format?.type === 'json_schema' && format.strict === true
    && STRUCTURED_REASONING_SCHEMAS.includes(format.name);
  const dynamicReasoning = reasoning && coreAuthorityOutputFormat !== undefined;
  const authorityFormat = stage === 'final' && coreAuthorityOutputFormat !== undefined
    ? isDeepStrictEqual(format, coreAuthorityOutputFormat) : prose;
  const validSol = !clear && validContext && (dynamicReasoning
    ? noBehavioralProfile && reasoningFormat && DYNAMIC_REASONING_EFFORTS.includes(body.reasoning?.effort)
      && body.service_tier === 'default'
    : exactProfile && body.reasoning?.effort === 'low' && (reasoning ? reasoningFormat : authorityFormat));
  const validLuna = noBehavioralProfile && prose && body.reasoning?.effort === 'none'
    && (stage === 'intake' ? !clear && validContext : stage === 'clear-audit' && clear);
  requireProvider((reasoning || authority) ? validSol : validLuna, 'LIVE_VALIDATION_CORE_REQUEST_PROFILE_INVALID');
}

function diagnosticWirePoint(body, prompt) {
  const serialized = JSON.stringify(body);
  return {
    sha256: createHash('sha256').update(serialized).digest('hex'), length: serialized.length,
    containsOriginalRequest: containsUserPrompt(body.input, prompt), criteriaChecks: null
  };
}

/** Direct SDK fetch with one non-resettable paid budget, ordinary public TLS, and no broker. */
export function createLiveValidationProvider({ target, identity, apiKey, gamingCase, now = Date.now,
  fetchImplementation = globalThis.fetch, getRemainingMs = () => null, observation = () => ({ moduleId: 'gaming', stage: 'generation' }),
  expiresAtMs, responseModelIdentity, generationOnly = false, pairedGtaIv = false, replacementProfileInstructions,
  coreAuthorityOutputFormat } = {}) {
  requireProvider(typeof apiKey === 'string' && apiKey.length >= 32 && apiKey.length <= 4_096
    && /^sk-[A-Za-z0-9_-]+$/u.test(apiKey)
    && !/^sk-(?:test|mock|example|placeholder|change[-_]?me|replace)(?:[-_]|$)/iu.test(apiKey),
  'LIVE_VALIDATION_CREDENTIAL_INVALID');
  requireProvider(typeof getRemainingMs === 'function' && typeof observation === 'function'
    && (responseModelIdentity === undefined || typeof responseModelIdentity === 'function')
    && /^[0-9a-f]{40}$/u.test(identity?.sourceCommit ?? '')
    && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u.test(identity?.deploymentId ?? ''),
  'LIVE_VALIDATION_DEPLOYMENT_MISMATCH');
  const core = Boolean(liveValidationCoreCaseIds(target?.profile));
  const semantic = target?.profile === LIVE_VALIDATION_SEMANTIC_PROFILE || target?.profile === COORDINATED_PROFILE;
  requireProvider(!semantic || generationOnly === true && !pairedGtaIv, 'LIVE_VALIDATION_SEMANTIC_PROFILE_INVALID');
  const diagnostic = isLiveValidationCoreDiagnosticProfile(target?.profile);
  const solAuthority = isLiveValidationSolAuthorityProfile(target?.profile);
  const coreRegression = target?.profile === LIVE_VALIDATION_CORE_REGRESSION_PROFILE;
  requireProvider(coreRegression ? coreAuthorityOutputFormat?.type === 'json_schema'
    && coreAuthorityOutputFormat.name === 'core_authority_output_v1' && coreAuthorityOutputFormat.strict === true
    && coreAuthorityOutputFormat.schema?.type === 'object'
    : coreAuthorityOutputFormat === undefined, 'LIVE_VALIDATION_CORE_REQUEST_PROFILE_INVALID');
  const coordinated = target?.profile === COORDINATED_PROFILE;
  requireProvider(solAuthority || coordinated ? typeof replacementProfileInstructions === 'string'
    && replacementProfileInstructions.length <= 8_192
    && replacementProfileInstructions.startsWith(REPLACEMENT_PROFILE_HEADER + '\n')
    : replacementProfileInstructions === undefined, 'LIVE_VALIDATION_CORE_REQUEST_PROFILE_INVALID');
  const budget = createLiveValidationBudget({ profile: target?.profile, gamingCase, limits: target?.limits, models: target?.models, now, expiresAtMs });
  const models = structuredClone(target.models);
  const transport = createLiveValidationProviderTransport({ approvedModels: models, fetchImplementation });
  const reviewedAuthorityFormat = coreRegression ? JSON.parse(JSON.stringify(coreAuthorityOutputFormat)) : undefined;
  let credential = apiKey; let workflow; let active = false; let activeAbort; let closed = false;
  const stages = [];
  let finalFormat, preflightFailure;
  let expiryTimer = setTimeout(() => close(), budget.remainingMs()); expiryTimer.unref();
  function close() {
    closed = true; credential = undefined; clearTimeout(expiryTimer); expiryTimer = undefined;
    budget.close(); activeAbort?.abort();
  }
  function snapshot() {
    const state = budget.snapshot();
    if (state.closed && !closed) close();
    return { ...state, stages: structuredClone(stages), ...(finalFormat && { finalFormat }),
      ...(preflightFailure && { preflightFailure: { ...preflightFailure } }) };
  }
  function beginWorkflow(caseId, diagnosticPrompt) {
    requireProvider(diagnostic || solAuthority ? typeof diagnosticPrompt === 'string' && diagnosticPrompt.length > 0
      && diagnosticPrompt.length <= 16_384 : diagnosticPrompt === undefined, 'LIVE_VALIDATION_CORE_DIAGNOSTIC_BINDING_INVALID');
    requireProvider(caseId !== LIVE_VALIDATION_CONVERSATIONAL_CASE || generationOnly === true,
      'LIVE_VALIDATION_CONVERSATIONAL_GENERATION_ONLY_REQUIRED');
    budget.beginWorkflow(caseId);
    const generationLimit = core ? liveValidationCoreCaseBounds(caseId).generation
      : caseId === LIVE_VALIDATION_CONVERSATIONAL_CASE ? 1
        : semantic || pairedGtaIv && caseId === 'gaming-guide-positive' ? 3 : undefined;
    workflow = { caseId, generationLimit, generationCompleted: 0, auditCompleted: 0, lastContentStage: null,
      ...(diagnostic || solAuthority ? { diagnosticPrompt } : {}), ...(diagnostic ? { diagnosticStages: {} } : {}) };
  }
  function endWorkflow() {
    if (workflow?.generationLimit !== undefined && workflow.generationCompleted !== workflow.generationLimit) {
      close(); throw new LiveValidationProviderError('LIVE_VALIDATION_GENERATION_REQUIRED');
    }
    if (workflow?.caseId === 'gaming-guide-positive') {
      if (generationOnly && workflow.generationCompleted === 0) {
        close(); throw new LiveValidationProviderError('LIVE_VALIDATION_GENERATION_REQUIRED');
      }
      if (!generationOnly && !(workflow.generationCompleted > 0
        && workflow.auditCompleted > 0 && workflow.lastContentStage === 'answer_audit')) {
        close(); throw new LiveValidationProviderError('LIVE_VALIDATION_AUDIT_REQUIRED');
      }
    }
    budget.endWorkflow();
    const diagnosticStages = workflow?.diagnosticStages;
    workflow = undefined;
    return diagnosticStages;
  }
  function parseRequest(input, init) {
    const url = input instanceof Request ? input.url : String(input);
    const method = init?.method ?? (input instanceof Request ? input.method : 'GET');
    const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined));
    requireProvider(!headers.has('x-stainless-retry-count') || headers.get('x-stainless-retry-count') === '0',
      'LIVE_VALIDATION_RETRIES_FORBIDDEN');
    let body; let model; let canonicalUrl = url;
    if (method === 'GET') {
      // The SDK may use an unescaped fine-tune ID; the actual request always uses the canonical URL.
      model = models.find(candidate => url === LIVE_VALIDATION_MODEL_URL_PREFIX + encodeURIComponent(candidate.id)
        || url === LIVE_VALIDATION_MODEL_URL_PREFIX + candidate.id)?.id;
      requireProvider(model && init?.body === undefined, 'LIVE_VALIDATION_PROVIDER_URL_FORBIDDEN');
      canonicalUrl = LIVE_VALIDATION_MODEL_URL_PREFIX + encodeURIComponent(model);
    } else {
      requireProvider(typeof init?.body === 'string' && Buffer.byteLength(init.body, 'utf8') <= REQUEST_LIMIT,
        'LIVE_VALIDATION_PROVIDER_PAYLOAD_FORBIDDEN');
      try { body = JSON.parse(init.body); } catch { throw new LiveValidationProviderError('LIVE_VALIDATION_PROVIDER_PAYLOAD_FORBIDDEN'); }
      model = body?.model;
    }
    validateLiveValidationProviderRequest({ url: canonicalUrl, method, body }, { approvedModels: models });
    const signal = init?.signal ?? (input instanceof Request ? input.signal : undefined);
    const rawTimeout = headers.get('x-stainless-timeout');
    const headerTimeoutMs = rawTimeout === null ? 120_000
      : /^[0-9]+(?:\.[0-9]+)?$/u.test(rawTimeout) ? Math.floor(Number(rawTimeout) * 1_000) : 0;
    // The JS SDK truncates this header to seconds and keeps the exact timeout on its signal.
    const roundedSdkTimeout = signal instanceof AbortSignal && headers.get('x-stainless-lang') === 'js'
      && /^(?:0|[1-9][0-9]*)$/u.test(rawTimeout ?? '');
    const timeoutCeilingMs = roundedSdkTimeout ? headerTimeoutMs + 999 : headerTimeoutMs;
    requireProvider(integer(timeoutCeilingMs, 1), 'LIVE_VALIDATION_DURATION_LIMIT');
    return { url: canonicalUrl, method, body, model, timeoutCeilingMs, signal };
  }
  function contentRequest(body) {
    const limits = budget.snapshot().limits;
    requireProvider((body.instructions === undefined || typeof body.instructions === 'string')
      && integer(body.max_output_tokens, 1) && body.max_output_tokens <= limits.maxOutputTokensPerRequest
      && (body.temperature === undefined || typeof body.temperature === 'number' && body.temperature >= 0 && body.temperature <= 2)
      && (body.top_p === undefined || typeof body.top_p === 'number' && body.top_p >= 0 && body.top_p <= 1)
      && (body.truncation === undefined || body.truncation === 'disabled')
      && (body.service_tier === undefined || body.service_tier === 'default'), 'LIVE_VALIDATION_REQUEST_INVALID');
    // One byte per token plus framing is a conservative upper bound, including JSON schemas.
    const inputTokens = Buffer.byteLength(JSON.stringify(body), 'utf8') + LIVE_VALIDATION_INPUT_TOKEN_OVERHEAD;
    requireProvider(inputTokens <= limits.maxInputTokensPerRequest, 'LIVE_VALIDATION_INPUT_LIMIT');
    const { metadata: _metadata, ...requestBody } = body;
    return { inputTokens, outputTokens: body.max_output_tokens,
      body: { ...requestBody, store: false, stream: false, service_tier: 'default' } };
  }
  /** Reserve budget before egress and record a bounded outcome for each reserved request or approved lookup denial. */
  async function guardedFetch(input, init) {
    let stage; let timedOut = false; let callerAborted = false; let timer; let onCallerAbort;
    let reservation; let request; let controller; let onAbort;
    let startedAtMs; let actualModel; let failureCode; let stageUsage;
    try {
      requireProvider(!closed, 'LIVE_VALIDATION_RUN_CLOSED');
      requireProvider(!active, 'LIVE_VALIDATION_CONCURRENCY_LIMIT');
      const fetchStartedAtMs = now();
      request = parseRequest(input, init);
      if (request.method === 'GET') {
        stage = 'metadata';
        startedAtMs = now();
      }
      requireProvider(!request.signal?.aborted, 'LIVE_VALIDATION_PROVIDER_CANCELLED');
      requireProvider(workflow?.caseId !== 'gaming-guide-negative', 'LIVE_VALIDATION_NEGATIVE_PROVIDER_FORBIDDEN');
      const observed = observation();
      requireProvider(stage === 'metadata' || (core
        ? observed?.moduleId === 'core' && observed.stage === 'generation'
        : observed?.moduleId === 'gaming' && STAGES.has(observed.stage)), 'LIVE_VALIDATION_STAGE_INVALID');
      stage ??= observed?.stage;
      requireProvider(!generationOnly || stage !== 'answer_audit', 'LIVE_VALIDATION_AUDIT_FORBIDDEN');
      if (stage !== 'metadata') {
        requireProvider(core || semantic ? workflow : workflow?.caseId === 'gaming-guide-positive' || workflow?.caseId === LIVE_VALIDATION_CONVERSATIONAL_CASE,
          'LIVE_VALIDATION_WORKFLOW_REQUIRED');
        requireProvider(stage !== 'generation' || workflow.lastContentStage !== 'answer_audit', 'LIVE_VALIDATION_REGENERATION_FORBIDDEN');
        if (pairedGtaIv && workflow.caseId === 'gaming-guide-positive' && stage === 'generation') {
          // The grounded control has one intake, reasoning and final call.
          requireProvider(workflow.generationCompleted < workflow.generationLimit, 'LIVE_VALIDATION_GROUNDED_RETRY_FORBIDDEN');
        }
        requireProvider(stage !== 'answer_audit' || workflow.generationCompleted > 0, 'LIVE_VALIDATION_AUDIT_ORDER_INVALID');
      }
      const content = stage === 'metadata' ? { inputTokens: 0, outputTokens: 0 } : contentRequest(request.body);
      if (coordinated && stage === 'generation') {
        const expected = COORDINATED_STAGES[workflow.generationCompleted];
        const { instructions, metadata, text, input } = request.body;
        const format = text?.format;
        const strict = format?.type === 'json_schema' && format.strict === true;
        if (expected?.stage === 'final') {
          finalFormat = [...SELECTION_FORMATS, 'gaming_prose_citations_v1'].includes(format?.name) ? format.name : 'unknown';
        }
        // Inspect the original SDK body before stripping local profile metadata for transport.
        const profileMatches = expected?.behavioralProfile
          ? metadata?.arcanos_behavioral_profile === expected.behavioralProfile && metadata.arcanos_service === 'web'
            && (instructions === replacementProfileInstructions || instructions?.startsWith(replacementProfileInstructions + '\n\n'))
          : metadata?.arcanos_behavioral_profile === undefined && !instructions?.includes(REPLACEMENT_PROFILE_HEADER)
            && !containsInputText(input, REPLACEMENT_PROFILE_HEADER, ['system', 'developer']);
        requireProvider(expected && profileMatches && request.body.reasoning?.effort === expected.effort
          && request.body.max_output_tokens <= expected.maxOutputTokens
          && (expected.stage === 'intake' ? !format || format.type === 'text' || strict && format.name === 'gaming_intake_card_v1'
            : strict && (expected.stage === 'reasoning' ? request.body.service_tier === 'default' && STRUCTURED_REASONING_SCHEMAS.includes(format.name)
              : SELECTION_FORMATS.includes(format.name) || isBoundGamingProseFormat(format))),
        'LIVE_VALIDATION_COORDINATED_STAGE_INVALID');
      }
      if (semantic && stage === 'generation') {
        // The Gaming observer labels content traffic as generation. An audit
        // cannot consume the Luna intake slot even if the observer missed it.
        requireProvider(!request.body.instructions?.includes(CLEAR_AUDIT_MARKER)
          && !containsInputText(request.body.input, CLEAR_AUDIT_MARKER, ['system', 'developer']),
        'LIVE_VALIDATION_AUDIT_FORBIDDEN');
      }
      if (solAuthority && stage === 'generation') {
        const modelStage = liveValidationCoreCaseBounds(workflow.caseId).stages[workflow.generationCompleted];
        assertReplacementStage(request.body, modelStage, workflow.diagnosticPrompt, replacementProfileInstructions,
          reviewedAuthorityFormat);
      }
      const remaining = getRemainingMs();
      requireProvider(remaining === null || remaining === undefined || typeof remaining === 'number' && Number.isFinite(remaining),
        'LIVE_VALIDATION_DURATION_LIMIT');
      const budgetReadAtMs = now();
      const requestDeadlineAt = typeof remaining === 'number' ? budgetReadAtMs + remaining : undefined;
      const runRemainingMs = budget.remainingMs();
      const timeoutMs = Math.floor(Math.min(request.timeoutCeilingMs, runRemainingMs, remaining ?? Number.POSITIVE_INFINITY));
      requireProvider(integer(timeoutMs, 1), 'LIVE_VALIDATION_DURATION_LIMIT');
      // A rounded SDK signal can fire before this ceiling without revealing whether it timed out.
      const abortDeadlineAt = stage === 'metadata' ? requestDeadlineAt : Math.min(fetchStartedAtMs + request.timeoutCeilingMs,
        budgetReadAtMs + runRemainingMs, requestDeadlineAt ?? Number.POSITIVE_INFINITY);
      reservation = budget.reserve({ model: request.model, inputTokens: content.inputTokens, outputTokens: content.outputTokens, stage });
      startedAtMs = now();
      active = true; controller = new AbortController(); activeAbort = controller;
      if (stage !== 'metadata') workflow.lastContentStage = stage;
      const interrupted = new Promise((_, reject) => {
        onAbort = () => reject(new LiveValidationProviderError(timedOut ? 'LIVE_VALIDATION_PROVIDER_TIMEOUT'
          : callerAborted ? 'LIVE_VALIDATION_PROVIDER_CANCELLED' : 'LIVE_VALIDATION_RUN_CLOSED'));
        controller.signal.addEventListener('abort', onAbort, { once: true });
        onCallerAbort = () => {
          // The SDK forwards abort without a reason and may beat the guard's timer.
          if (abortDeadlineAt !== undefined && now() >= abortDeadlineAt) timedOut = true;
          callerAborted = true;
          controller.abort();
        };
        request.signal?.addEventListener('abort', onCallerAbort, { once: true });
        if (request.signal?.aborted) onCallerAbort();
        timer = setTimeout(() => { timedOut = true; controller.abort(); }, timeoutMs);
      });
      const result = await Promise.race([Promise.resolve().then(() => {
        requireProvider(!controller.signal.aborted, 'LIVE_VALIDATION_PROVIDER_CANCELLED');
        return transport({ url: request.url, method: request.method, body: content.body,
          headers: { authorization: 'Bearer ' + credential }, signal: controller.signal });
      }), interrupted]);
      const body = result.body;
      requireProvider(result.status === 200, 'LIVE_VALIDATION_PROVIDER_FAILED');
      let inputTokens = 0; let outputTokens = 0;
      if (stage === 'metadata') {
        requireProvider(body && typeof body === 'object' && !Array.isArray(body), 'LIVE_VALIDATION_PROVIDER_RESPONSE_INVALID');
        requireProvider(body.id === request.model && body.object === 'model', 'LIVE_VALIDATION_MODEL_VALIDATION_FAILED');
        actualModel = request.model;
      } else {
        requireProvider(body && typeof body === 'object', 'LIVE_VALIDATION_PROVIDER_FAILED');
        try { actualModel = responseModelIdentity ? responseModelIdentity(body, request.model)
          : solAuthority || body.model === request.model ? body.model : undefined; }
        catch { throw new LiveValidationProviderError('LIVE_VALIDATION_PROVIDER_MODEL_MISMATCH'); }
        requireProvider(typeof actualModel === 'string' && MODEL.test(actualModel) && typeof body.model === 'string'
          && actualModel === body.model.trim()
          && (!(solAuthority || coordinated) || matchesLiveValidationCoreProviderModel(request.model, actualModel,
            coordinated ? COORDINATED_MODEL_POLICY : target.profile)),
        'LIVE_VALIDATION_PROVIDER_MODEL_MISMATCH');
        requireProvider(body.usage && integer(body.usage.input_tokens) && integer(body.usage.output_tokens)
          && integer(body.usage.total_tokens) && body.usage.total_tokens === body.usage.input_tokens + body.usage.output_tokens,
        'LIVE_VALIDATION_USAGE_INVALID');
        inputTokens = body.usage.input_tokens; outputTokens = body.usage.output_tokens;
      }
      stageUsage = budget.settle(reservation, { model: request.model, inputTokens, outputTokens });
      if (stage === 'generation' && workflow.generationLimit !== undefined) {
        requireProvider(body.status === 'completed', 'LIVE_VALIDATION_GENERATION_INCOMPLETE');
      }
      if (stage === 'generation') {
        if (diagnostic) {
          const modelStage = liveValidationCoreCaseBounds(workflow.caseId).stages[workflow.generationCompleted];
          const point = modelStage === 'reasoning' ? 'reasoning-input'
            : modelStage === 'final' || modelStage === 'direct-answer' ? 'authority-input' : undefined;
          if (point) workflow.diagnosticStages[point] = diagnosticWirePoint(content.body, workflow.diagnosticPrompt);
        }
        workflow.generationCompleted++;
      }
      if (stage === 'answer_audit') workflow.auditCompleted++;
      return Response.json(stage === 'metadata' ? { id: request.model, object: 'model' } : body);
    } catch (error) {
      const candidateCode = timedOut ? 'LIVE_VALIDATION_PROVIDER_TIMEOUT' : safeCode(error);
      const code = stage === 'metadata' && !LIVE_VALIDATION_METADATA_DIAGNOSTIC_CODES.includes(candidateCode)
        ? 'LIVE_VALIDATION_PROVIDER_FAILED' : candidateCode;
      failureCode = code;
      // A denied preflight is not a dispatched provider request. Keep its
      // bounded cause separate from metered stages, even if the SDK wraps it.
      if (coordinated && !reservation && !preflightFailure) {
        const allowed = ['LIVE_VALIDATION_COORDINATED_STAGE_INVALID', 'LIVE_VALIDATION_SEMANTIC_MODEL_STAGE_MISMATCH',
          'LIVE_VALIDATION_BUDGET_EXHAUSTED', 'LIVE_VALIDATION_BUDGET_EXPIRED', 'LIVE_VALIDATION_DURATION_LIMIT',
          'LIVE_VALIDATION_REQUEST_INVALID', 'LIVE_VALIDATION_INPUT_LIMIT', 'LIVE_VALIDATION_RETRIES_FORBIDDEN'];
        preflightFailure = {
          stage: stage === 'metadata' ? 'metadata' : COORDINATED_STAGES[workflow?.generationCompleted]?.stage ?? 'unknown',
          code: allowed.includes(code) ? code : 'LIVE_VALIDATION_PROVIDER_PREFLIGHT_FAILED'
        };
      }
      const observed = observation();
      if (code === 'LIVE_VALIDATION_PROVIDER_TIMEOUT' && stage !== 'metadata' && observed) observed.timeoutStage = stage;
      if (code === 'LIVE_VALIDATION_BUDGET_EXHAUSTED' && observed) observed.budgetExhausted = true;
      close(); throw new LiveValidationProviderError(code);
    } finally {
      clearTimeout(timer); request?.signal?.removeEventListener('abort', onCallerAbort);
      controller?.signal.removeEventListener('abort', onAbort);
      const reserved = reservation !== undefined;
      // A pre-reservation failure closes the guard before a later call can parse a model.
      if (reserved || stage === 'metadata' && failureCode) {
        stages.push({ caseId: workflow?.caseId ?? null, stage, model: request.model,
          ...(actualModel ? { actualModel } : {}), outcome: failureCode ? 'failed' : 'completed',
          elapsedMs: Math.max(0, now() - startedAtMs), ...(failureCode ? { code: failureCode } : {}),
          ...(stage === 'metadata' ? { reserved } : {}), ...stageUsage });
      }
      if (reserved) {
        active = false; activeAbort = undefined;
      }
    }
  }
  return Object.freeze({ fetch: guardedFetch, beginWorkflow, endWorkflow, snapshot, close });
}
