import type OpenAI from 'openai';
import { normalizeOpenAIResponseSemantics } from '@arcanos/openai';
import type { ResponseCreateParamsNonStreaming, ResponseFormatTextJSONSchemaConfig } from 'openai/resources/responses/responses';
import {
  assertValidResponsesCreateParams,
  classifyWorkerAiBudgetError,
  normalizeWorkerAiBudgetError,
  normalizeResponsesCreateParams,
  type OpenAIAdapter
} from "@core/adapters/openai.adapter.js";
import { prepareGPT5Request } from './requestTransforms.js';
import { getBehavioralProfileTelemetry } from './behavioralProfile.js';
import { resolveGenerativeModel, type GenerativeModelRole } from './credentialProvider.js';
import { assertGenerativeModelResponseIdentity as ensureModelMatchesExpectation } from '@shared/gpt/generativeModelPolicyCore.js';
import { RESILIENCE_CONSTANTS } from './resilience.js';
import {
  executeWithResilience,
  recordOpenAICancellationBeforeAdmission,
} from './resilience.js';
import { getTokenParameter } from "@shared/tokenParameterHelper.js";
import { isRecord } from '@shared/typeGuards.js';
import { formatErrorMessage } from "@core/lib/errors/reusable.js";
import { aiLogger } from "@platform/logging/structuredLogging.js";
import { buildResponsesRequest, convertResponseToLegacyChatCompletion } from './requestBuilders/index.js';
import type { OpenAIResponsesProviderMetadata } from './requestBuilders/index.js';
import { resolveSensitiveProviderStore } from '@shared/security/sensitiveProviderStorage.js';
import {
  buildFailureContext,
  buildFinalFallbackReason,
  buildGpt5AttemptLog,
  buildGpt5FallbackReason,
  buildGpt5SuccessLog,
  CHAT_FALLBACK_LOG_PREFIXES,
} from "@platform/runtime/chatFallbackMessages.js";
import {
  createAbortError,
  createLinkedAbortController,
  getRequestAbortSignal,
  getRequestRemainingMs,
  isAbortError,
  throwIfRequestAborted
} from "@arcanos/runtime";

const DEFAULT_CHAT_COMPLETION_TIMEOUT_MS = 8_000;
const PRESERVED_AGGREGATE_ABORT_REASON = Symbol('preservedAggregateAbortReason');
const RESPONSES_TOOL_RESULT_TYPES = new Set(['mcp_list_tools', 'shell_call_output', 'apply_patch_call_output']);

type ChatCompletionParams = Omit<OpenAI.Chat.Completions.ChatCompletionCreateParamsNonStreaming, 'model'> & {
  model?: string;
  max_completion_tokens?: number | null;
  signal?: AbortSignal;
  timeoutMs?: number;
  preserveAggregateAbortContext?: boolean;
  redactErrorDetails?: boolean;
  /** Require final text without refusal or tool output in a completed response. */
  requireCompletedTextOutput?: boolean;
  /** Schema selected by an internal caller for a Responses-native output contract. */
  responsesTextFormat?: ResponseFormatTextJSONSchemaConfig;
  /** Optional per-request transport retry cap; omitted preserves existing SDK behavior. */
  maxRetries?: 0;
};

function resolveCompletionCancellationSignal(
  params: Pick<ChatCompletionParams, 'preserveAggregateAbortContext' | 'signal'>
): AbortSignal | undefined {
  return params.signal ?? getRequestAbortSignal();
}

function shouldCountCompletionFailure(
  error: unknown,
  aggregateSignal: AbortSignal | undefined
): boolean {
  if (classifyWorkerAiBudgetError(error)) {
    return false;
  }
  if (!aggregateSignal?.aborted || !isAbortError(error)) {
    return true;
  }
  if (error === aggregateSignal.reason) {
    return false;
  }
  if (typeof error !== 'object' || error === null) {
    return true;
  }

  // Non-AbortError caller reasons are normalized before escaping the provider
  // boundary. Preserve that provenance so a provider-originated AbortError
  // that merely races with a later caller abort still counts as a failure.
  return !(
    Object.prototype.hasOwnProperty.call(error, PRESERVED_AGGREGATE_ABORT_REASON)
    && (error as Record<PropertyKey, unknown>)[PRESERVED_AGGREGATE_ABORT_REASON]
      === aggregateSignal.reason
  );
}

function isOpenAIAdapter(candidate: OpenAI | OpenAIAdapter): candidate is OpenAIAdapter {
  return typeof (candidate as OpenAIAdapter).getClient === 'function';
}

function resolveChatAbortReason(signal: AbortSignal): Error {
  if (signal.reason instanceof Error && signal.reason.name === 'AbortError') {
    return signal.reason;
  }

  const normalizedReason = createAbortError(
    signal.reason instanceof Error
      ? signal.reason.message
      : 'OpenAI chat completion aborted'
  );
  Object.defineProperty(normalizedReason, PRESERVED_AGGREGATE_ABORT_REASON, {
    value: signal.reason
  });
  return normalizedReason;
}

function createResponsesWithBoundary(
  clientOrAdapter: OpenAI | OpenAIAdapter,
  requestPayload: ReturnType<typeof buildResponsesRequest>,
  options: { signal?: AbortSignal; timeout?: number; maxRetries?: 0 }
): Promise<any> {
  if (isOpenAIAdapter(clientOrAdapter)) {
    return clientOrAdapter.responses.create(requestPayload, options);
  }

  assertValidResponsesCreateParams(requestPayload);
  return (clientOrAdapter as OpenAI).responses.create(
    normalizeResponsesCreateParams(requestPayload as ResponseCreateParamsNonStreaming),
    options
  );
}

function awaitResponsesWithAbortProvenance<T>(
  createProviderRequest: () => Promise<T>,
  signal: AbortSignal
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    let settled = false;
    const cleanup = () => signal.removeEventListener('abort', onAbort);
    const settle = (callback: () => void) => {
      if (settled) {
        return;
      }
      settled = true;
      cleanup();
      callback();
    };
    const onAbort = () => queueMicrotask(() => {
      settle(() => reject(resolveChatAbortReason(signal)));
    });

    if (signal.aborted) {
      onAbort();
    } else {
      signal.addEventListener('abort', onAbort, { once: true });
    }

    try {
      createProviderRequest().then(
        response => settle(() => resolve(response)),
        error => settle(() => reject(error))
      );
    } catch (error: unknown) {
      settle(() => reject(error));
    }
  });
}

type ChatCompletionResponse = OpenAI.Chat.Completions.ChatCompletion;
type ChatCompletionOutputIssue = { reason: 'refusal' | 'tool_output' | 'commentary_only' | 'unusable' }
  | { reason: 'nonterminal_message'; messageStatus: 'in_progress' | 'incomplete' };
type ChatCompletionAttempt = { response: ChatCompletionResponse; outputIssue?: ChatCompletionOutputIssue };

interface ChatCompletionWithFallback extends ChatCompletionResponse {
  activeModel: string;
  fallbackFlag: boolean;
  retryUsed?: boolean;
  fallbackReason?: string;
  gpt5Used?: boolean;
}

const ALLOWED_FINISH_REASONS = new Set(['stop', 'length', 'tool_calls', 'content_filter', 'function_call']);
const ALLOWED_INCOMPLETE_REASONS = new Set(['max_output_tokens', 'content_filter', 'unknown', 'none']);

type CompletionMetadataSnapshot = {
  finishReason: string;
  responseStatus: string;
  incompleteReason: string;
  incomplete: boolean;
  truncated: boolean;
  lengthTruncated: boolean;
  contentFiltered: boolean;
  usage: {
    prompt: number;
    completion: number;
    total: number;
  };
};

function normalizeSafeEnum(value: unknown, allowed: Set<string>, fallback: string): string {
  if (typeof value !== 'string' || value.length === 0) {
    return fallback;
  }
  return allowed.has(value) ? value : fallback;
}

function readUsageCounters(response: ChatCompletionResponse): CompletionMetadataSnapshot['usage'] {
  return {
    prompt: response.usage?.prompt_tokens ?? 0,
    completion: response.usage?.completion_tokens ?? 0,
    total: response.usage?.total_tokens ?? 0
  };
}

function readCompletionMetadata(response: ChatCompletionResponse): CompletionMetadataSnapshot {
  const candidate = response as ChatCompletionResponse & {
    provider_metadata?: Partial<OpenAIResponsesProviderMetadata>;
    response_status?: unknown;
    incomplete_details?: unknown;
    incomplete?: unknown;
    truncated?: unknown;
    length_truncated?: unknown;
    content_filtered?: unknown;
  };
  const providerMetadata = candidate.provider_metadata ?? {};
  const incompleteDetails = providerMetadata.incomplete_details && typeof providerMetadata.incomplete_details === 'object'
    ? providerMetadata.incomplete_details as { reason?: unknown }
    : candidate.incomplete_details && typeof candidate.incomplete_details === 'object'
      ? candidate.incomplete_details as { reason?: unknown }
      : {};
  const finishReason = normalizeSafeEnum(
    providerMetadata.finish_reason ?? response.choices[0]?.finish_reason,
    ALLOWED_FINISH_REASONS,
    'unknown'
  );
  const incompleteReason = normalizeSafeEnum(
    incompleteDetails.reason,
    ALLOWED_INCOMPLETE_REASONS,
    incompleteDetails.reason ? 'unknown' : 'none'
  );

  return {
    finishReason,
    responseStatus: typeof providerMetadata.status === 'string'
      ? providerMetadata.status
      : typeof candidate.response_status === 'string'
        ? candidate.response_status
        : 'unknown',
    incompleteReason,
    incomplete: providerMetadata.incomplete === true || candidate.incomplete === true,
    truncated: providerMetadata.truncated === true || candidate.truncated === true || finishReason === 'length',
    lengthTruncated: providerMetadata.length_truncated === true || candidate.length_truncated === true || finishReason === 'length',
    contentFiltered: providerMetadata.content_filtered === true || candidate.content_filtered === true || finishReason === 'content_filter',
    usage: readUsageCounters(response)
  };
}

function buildCompletionLogContext(model: string, startedAt: number, response: ChatCompletionResponse) {
  const metadata = readCompletionMetadata(response);
  return {
    model: response.model,
    requestedModel: model,
    ...(model === 'gpt-6.1-sol' ? getBehavioralProfileTelemetry() : {}),
    latencyMs: Date.now() - startedAt,
    finishReason: metadata.finishReason,
    responseStatus: metadata.responseStatus,
    incompleteReason: metadata.incompleteReason,
    incomplete: metadata.incomplete,
    truncated: metadata.truncated,
    lengthTruncated: metadata.lengthTruncated,
    contentFiltered: metadata.contentFiltered,
    usagePrompt: metadata.usage.prompt,
    usageCompletion: metadata.usage.completion,
    usageTotal: metadata.usage.total
  };
}

function createIncompleteProviderOutputError(model: string, metadata: CompletionMetadataSnapshot): Error {
  const error = new Error(
    `OpenAI completion for ${model} ended before a complete answer was available.`
  );
  Object.assign(error, {
    code: 'OPENAI_COMPLETION_INCOMPLETE',
    providerStatus: metadata.responseStatus,
    finishReason: metadata.finishReason,
    incompleteReason: metadata.incompleteReason,
    truncated: metadata.truncated,
    lengthTruncated: metadata.lengthTruncated,
    contentFiltered: metadata.contentFiltered
  });
  return error;
}

function assertUsableCompletion(model: string, attempt: ChatCompletionAttempt): void {
  const metadata = readCompletionMetadata(attempt.response);
  if (
    metadata.incomplete ||
    metadata.truncated ||
    metadata.lengthTruncated ||
    metadata.contentFiltered ||
    metadata.finishReason === 'length' ||
    metadata.finishReason === 'content_filter'
  ) {
    throw createIncompleteProviderOutputError(model, metadata);
  }
  if (attempt.outputIssue) {
    throw Object.assign(new Error('OpenAI completion did not contain usable final text.'), {
      code: 'OPENAI_COMPLETION_UNUSABLE_OUTPUT',
      providerStatus: 'completed',
      ...attempt.outputIssue
    });
  }
}

const getTokensFromParams = (params: ChatCompletionParams): number =>
  params.max_tokens || params.max_completion_tokens || RESILIENCE_CONSTANTS.DEFAULT_MAX_TOKENS;

function extractPromptFromParams(params: ChatCompletionParams): string {
  const messages = Array.isArray(params.messages) ? params.messages : [];
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index];
    if (message.role !== 'user') {
      continue;
    }
    if (typeof message.content === 'string' && message.content.trim().length > 0) {
      return message.content;
    }
    if (Array.isArray(message.content)) {
      for (const contentPart of message.content) {
        if (
          contentPart &&
          typeof contentPart === 'object' &&
          (contentPart as { type?: unknown }).type === 'text' &&
          typeof (contentPart as { text?: unknown }).text === 'string'
        ) {
          const normalizedText = (contentPart as { text: string }).text.trim();
          if (normalizedText.length > 0) {
            return normalizedText;
          }
        }
      }
    }
  }
  return 'Fallback request context.';
}

function findCompletionOutputIssue(
  providerResponse: Parameters<typeof convertResponseToLegacyChatCompletion>[0]
): ChatCompletionOutputIssue | undefined {
  // Compatibility conversion can omit hosted tools and message status or normalize an empty refusal away.
  const semantics = normalizeOpenAIResponseSemantics(providerResponse);
  if (semantics.refusal) return { reason: 'refusal' };
  if (
    semantics.toolCalls.length || semantics.unsupportedToolCallTypes.length
    || semantics.outputItemTypes.some(type => RESPONSES_TOOL_RESULT_TYPES.has(type))
  ) return { reason: 'tool_output' };

  const output = Array.isArray(providerResponse.output) ? providerResponse.output : [];
  let hasCommentary = false;
  const finalParts: string[] = [];
  for (const item of output) {
    if (!isRecord(item) || item.type !== 'message') continue;
    if (Array.isArray(item.content) && item.content.some(part => isRecord(part) && part.type === 'refusal')) {
      return { reason: 'refusal' };
    }
    if (item.status === 'in_progress' || item.status === 'incomplete') {
      return { reason: 'nonterminal_message', messageStatus: item.status };
    }
    if (item.phase === 'commentary') hasCommentary = true;
    else if ((item.phase == null || item.phase === 'final_answer') && (item.role == null || item.role === 'assistant')
      && Array.isArray(item.content)) {
      for (const part of item.content) {
        if (isRecord(part) && part.type === 'output_text' && typeof part.text === 'string') finalParts.push(part.text);
      }
    }
  }
  const finalText = finalParts.join('');
  if (hasCommentary && !finalText.trim()) return { reason: 'commentary_only' };
  // Legacy extraction can fall back to arbitrary content parts, including
  // reasoning text. When native items exist, bind strict output to the answer.
  return output.length && semantics.content !== finalText ? { reason: 'unusable' } : undefined;
}

function convertChatCompletionAttempt(
  providerResponse: Parameters<typeof convertResponseToLegacyChatCompletion>[0],
  params: ChatCompletionParams & { model: string }
): ChatCompletionAttempt {
  ensureModelMatchesExpectation(providerResponse, params.model);
  const response = convertResponseToLegacyChatCompletion(providerResponse, params.model);
  if (!params.requireCompletedTextOutput || response.incomplete) return { response };

  const outputIssue = findCompletionOutputIssue(providerResponse);
  return { response, ...(outputIssue ? { outputIssue } : {}) };
}

const executeChatCompletionRequest = async (
  clientOrAdapter: OpenAI | OpenAIAdapter,
  payload: ChatCompletionParams & { model: string },
): Promise<ChatCompletionAttempt> => {
  const requestSignal = payload.signal ?? getRequestAbortSignal();
  if (payload.preserveAggregateAbortContext && requestSignal?.aborted) {
    throw resolveChatAbortReason(requestSignal);
  }
  throwIfRequestAborted();

  const sensitiveProviderStore = resolveSensitiveProviderStore(
    payload.redactErrorDetails
  );
  const requestPayload = buildResponsesRequest({
    prompt: extractPromptFromParams(payload),
    model: payload.model,
    maxTokens: getTokensFromParams(payload),
    temperature: payload.temperature ?? undefined,
    top_p: payload.top_p ?? undefined,
    frequency_penalty: payload.frequency_penalty ?? undefined,
    presence_penalty: payload.presence_penalty ?? undefined,
    responseFormat: payload.response_format as any,
    user: payload.user,
    messages: payload.messages,
    includeRoutingMessage: true,
    ...(sensitiveProviderStore === false
      ? { store: sensitiveProviderStore }
      : {})
  });
  if (payload.responsesTextFormat) requestPayload.text = { format: payload.responsesTextFormat };
  const reasoningEffort = typeof payload.reasoning_effort === 'string'
    ? payload.reasoning_effort.trim()
    : '';
  if (reasoningEffort.length > 0) {
    requestPayload.reasoning = {
      effort: reasoningEffort as NonNullable<ChatCompletionParams['reasoning_effort']>
    };
  }

  const remainingRequestMs = getRequestRemainingMs();
  const configuredTimeoutMs =
    typeof payload.timeoutMs === 'number' &&
    Number.isFinite(payload.timeoutMs) &&
    payload.timeoutMs > 0
      ? Math.trunc(payload.timeoutMs)
      : DEFAULT_CHAT_COMPLETION_TIMEOUT_MS;
  const requestTimeoutMs =
    remainingRequestMs === null
      ? configuredTimeoutMs
      : Math.max(1, Math.min(configuredTimeoutMs, remainingRequestMs));

  if (payload.preserveAggregateAbortContext && requestSignal) {
    if (requestSignal.aborted) {
      throw resolveChatAbortReason(requestSignal);
    }
    const response = await awaitResponsesWithAbortProvenance(
      () => createResponsesWithBoundary(
          clientOrAdapter,
          requestPayload,
          { signal: requestSignal, ...(payload.maxRetries === 0 ? { maxRetries: 0 } : {}) }
        ),
      requestSignal
    );
    return convertChatCompletionAttempt(response, payload);
  }

  const requestScope = createLinkedAbortController({
    timeoutMs: requestTimeoutMs,
    parentSignal: requestSignal,
    abortMessage: `OpenAI chat completion timed out after ${requestTimeoutMs}ms`
  });
  try {
    //audit Assumption: fallback orchestration should execute against Responses API across client types; risk: mixed endpoint behavior across stages; invariant: one Responses call per attempt; handling: enforce adapter validation before any raw-client fallback.
    const response = await awaitResponsesWithAbortProvenance(
      () => createResponsesWithBoundary(clientOrAdapter, requestPayload, {
          signal: requestScope.signal,
          timeout: requestTimeoutMs,
          ...(payload.maxRetries === 0 ? { maxRetries: 0 } : {}),
        }),
      requestScope.signal,
    );

    return convertChatCompletionAttempt(response, payload);
  } finally {
    requestScope.cleanup();
  }
};

async function attemptModelCall(
  clientOrAdapter: OpenAI | OpenAIAdapter,
  params: ChatCompletionParams,
  model: string,
  logPrefix: string,
): Promise<{ response: ChatCompletionResponse; model: string }> {
  const startedAt = Date.now();
  const aggregateSignal = resolveCompletionCancellationSignal(params);
  if (aggregateSignal?.aborted) {
    recordOpenAICancellationBeforeAdmission();
    throw resolveChatAbortReason(aggregateSignal);
  }
  aiLogger.info(`${logPrefix} Attempting with model: ${model}`);
  const attempt = await executeWithResilience(
    () => executeChatCompletionRequest(clientOrAdapter, {
      ...params,
      model,
    }),
    {
      shouldCountFailure: error => shouldCountCompletionFailure(error, aggregateSignal),
      redactErrorDetails: params.redactErrorDetails,
    }
  );
  const { response } = attempt;
  const logContext = buildCompletionLogContext(model, startedAt, response);
  try {
    assertUsableCompletion(model, attempt);
  } catch (error) {
    const outcome = attempt.outputIssue ? 'Unusable response' : 'Incomplete response';
    aiLogger.warn(`${logPrefix} ${outcome} from ${model}`, logContext);
    throw error;
  }
  aiLogger.info(`${logPrefix} Success with ${model}`, logContext);
  return { response, model: response.model };
}

async function attemptGPT5Call(
  clientOrAdapter: OpenAI | OpenAIAdapter,
  params: ChatCompletionParams,
  gpt5Model: string,
): Promise<{ response: ChatCompletionResponse; model: string }> {
  const startedAt = Date.now();
  aiLogger.info(buildGpt5AttemptLog(gpt5Model));

  const tokenParams = getTokenParameter(gpt5Model, getTokensFromParams(params));
  const gpt5Payload = prepareGPT5Request({
    ...params,
    model: gpt5Model,
    ...tokenParams,
  }) as ChatCompletionParams & { model: string };
  const aggregateSignal = resolveCompletionCancellationSignal(gpt5Payload);
  if (aggregateSignal?.aborted) {
    recordOpenAICancellationBeforeAdmission();
    throw resolveChatAbortReason(aggregateSignal);
  }

  const attempt = await executeWithResilience(
    () => executeChatCompletionRequest(clientOrAdapter, gpt5Payload),
    {
      shouldCountFailure: error => shouldCountCompletionFailure(error, aggregateSignal),
      redactErrorDetails: gpt5Payload.redactErrorDetails,
    }
  );
  const { response } = attempt;
  const logContext = buildCompletionLogContext(gpt5Model, startedAt, response);
  try {
    assertUsableCompletion(gpt5Model, attempt);
  } catch (error) {
    const outcome = attempt.outputIssue ? 'Unusable response' : 'Incomplete response';
    aiLogger.warn(`${CHAT_FALLBACK_LOG_PREFIXES.gpt5} ${outcome} from ${gpt5Model}`, logContext);
    throw error;
  }
  aiLogger.info(buildGpt5SuccessLog(gpt5Model), logContext);
  return { response, model: response.model };
}

type ModelAttemptResult = { response: ChatCompletionResponse; model: string };
type ModelAttemptTransformer<T> = (result: ModelAttemptResult) => T;

const executeModelFallbacks = async <T>(
  attempts: Array<{
    label: string;
    executor: () => Promise<ModelAttemptResult>;
    transform: ModelAttemptTransformer<T>;
  }>,
  failureContext: string,
): Promise<T> => {
  let lastError: unknown;

  for (const { label, executor, transform } of attempts) {
    const remainingRequestMs = getRequestRemainingMs();
    if (remainingRequestMs !== null && remainingRequestMs <= 0) {
      throw createAbortError(`${failureContext}: request deadline exhausted before ${label}`);
    }

    try {
      const result = await executor();
      return transform(result);
    } catch (error: unknown) {
      const normalizedError = normalizeWorkerAiBudgetError(error);
      if (classifyWorkerAiBudgetError(normalizedError) || isAbortError(normalizedError)) {
        throw normalizedError;
      }
      //audit Assumption: failed attempts should continue to next fallback; risk: error masking; invariant: only one attempt succeeds; handling: capture error and proceed.
      lastError = normalizedError;
      aiLogger.warn(`${label} Failed: ${formatErrorMessage(normalizedError)}`);
    }
  }

  aiLogger.error(`${failureContext}`);
  //audit Assumption: lastError may hold context; risk: losing root cause; invariant: thrown error includes context; handling: wrap and rethrow if possible.
  if (lastError instanceof Error) {
    throw new Error(`${failureContext}: ${formatErrorMessage(lastError)}`);
  }
  throw new Error(failureContext);
};

/**
 * Create a chat completion with bounded recovery attempts on the same role model.
 * Inputs: clientOrAdapter (OpenAI client or adapter), params (chat completion params).
 * Outputs: completion response augmented with fallback metadata.
 * Edge cases: throws when all fallback attempts fail.
 */
export const createChatCompletionWithFallback = async (
  clientOrAdapter: OpenAI | OpenAIAdapter,
  params: ChatCompletionParams,
  role: GenerativeModelRole = 'final',
): Promise<ChatCompletionWithFallback> => {
  const primaryModel = resolveGenerativeModel(role, params.model);
  //audit Recovery changes attempts, never authority; helper failures never auto-escalate audits.
  const gpt5Model = primaryModel;
  const finalFallbackModel = primaryModel;

  const attempts = [
    {
      label: CHAT_FALLBACK_LOG_PREFIXES.primary,
      executor: () =>
        attemptModelCall(clientOrAdapter, params, primaryModel, CHAT_FALLBACK_LOG_PREFIXES.primary),
      transform: ({ response, model }: ModelAttemptResult) => ({
        ...response,
        activeModel: model,
        fallbackFlag: false,
      }),
    },
    {
      label: CHAT_FALLBACK_LOG_PREFIXES.retry,
      executor: () =>
        attemptModelCall(clientOrAdapter, params, primaryModel, CHAT_FALLBACK_LOG_PREFIXES.retry),
      transform: ({ response, model }: ModelAttemptResult) => ({
        ...response,
        activeModel: model,
        fallbackFlag: false,
        retryUsed: true,
      }),
    },
    {
      label: CHAT_FALLBACK_LOG_PREFIXES.gpt5,
      executor: () => attemptGPT5Call(clientOrAdapter, params, gpt5Model),
      transform: ({ response, model }: ModelAttemptResult) => ({
        ...response,
        activeModel: model,
        fallbackFlag: true,
        fallbackReason: buildGpt5FallbackReason(primaryModel),
        gpt5Used: true,
      }),
    },
    {
      label: CHAT_FALLBACK_LOG_PREFIXES.final,
      executor: () =>
        attemptModelCall(clientOrAdapter, params, finalFallbackModel, CHAT_FALLBACK_LOG_PREFIXES.final),
      transform: ({ response, model }: ModelAttemptResult) => ({
        ...response,
        activeModel: model,
        fallbackFlag: true,
        fallbackReason: buildFinalFallbackReason(primaryModel, gpt5Model),
      }),
    },
  ];

  const failureContext = buildFailureContext(primaryModel, gpt5Model, finalFallbackModel);

  return executeModelFallbacks(attempts, `${failureContext} [COMPLETE FAILURE]`);
};

/**
 * Execute a single chat completion attempt without retry/fallback expansion.
 * Inputs: OpenAI client/adapter plus completion params.
 * Outputs: completion response augmented with active model metadata.
 * Edge cases: preserves the default-model fallback when params.model is omitted.
 */
export const createSingleChatCompletion = async (
  clientOrAdapter: OpenAI | OpenAIAdapter,
  params: ChatCompletionParams,
  role: GenerativeModelRole = 'final',
): Promise<ChatCompletionWithFallback> => {
  const primaryModel = resolveGenerativeModel(role, params.model);
  const { response, model } = await attemptModelCall(
    clientOrAdapter,
    params,
    primaryModel,
    CHAT_FALLBACK_LOG_PREFIXES.primary
  );

  return {
    ...response,
    activeModel: model,
    fallbackFlag: false
  };
};

export { ensureModelMatchesExpectation };
