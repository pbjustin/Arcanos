import type OpenAI from 'openai';
import type { ResponseCreateParamsNonStreaming } from 'openai/resources/responses/responses';
import { prepareBehavioralProfileRequest } from './behavioralProfile.js';
import { getTrinityReasoningModel } from '@services/openai/credentialProvider.js';
import { ensureModelMatchesExpectation } from '@services/openai/chatFallbacks.js';
import type { RuntimeBudget } from '@arcanos/runtime/runtimeBudget';
import type {
  TrinityCompactStructuredReasoning,
  TrinityStructuredReasoning
} from '@core/logic/trinitySchema.js';
import type { PreviewAskChaosHook } from '@shared/ask/previewChaos.js';
import {
  TRINITY_COMPACT_STRUCTURED_REASONING_SCHEMA,
  TRINITY_STRUCTURED_REASONING_SCHEMA,
  withTrinityPartReadings
} from '@core/logic/trinitySchema.js';
import { runStructuredReasoning as runStructuredReasoningGeneric } from '@arcanos/openai/structuredReasoning';
import type {
  StructuredReasoningEffort,
  StructuredReasoningUsage
} from '@arcanos/openai/structuredReasoning';
import {
  normalizeOpenAIModelReasoningEffort,
  resolveOpenAIModelCapabilities,
} from '@shared/gpt/trinityReasoningPolicy.js';

type TrinityResolvedStructuredReasoning = TrinityCompactStructuredReasoning | TrinityStructuredReasoning;

interface ParsedReasoningResponse {
  output_parsed: TrinityResolvedStructuredReasoning | null;
  output?: Array<{
    type?: string;
    content?: Array<{
      type?: string;
      refusal?: string;
    }>;
  }>;
}

function extractRefusalReason(response: ParsedReasoningResponse): string | null {
  const outputItems = Array.isArray(response.output) ? response.output : [];
  for (const item of outputItems) {
    const contentParts = Array.isArray(item.content) ? item.content : [];
    for (const contentPart of contentParts) {
      if (contentPart.type === 'refusal' && typeof contentPart.refusal === 'string' && contentPart.refusal.length > 0) {
        return contentPart.refusal;
      }
    }
  }
  return null;
}

function isCompactStructuredReasoningPayload(value: unknown): value is TrinityCompactStructuredReasoning {
  if (!value || typeof value !== 'object') return false;
  const candidate = value as Record<string, unknown>;
  const isStringArray = (field: unknown) => Array.isArray(field) && field.every(item => typeof item === 'string');
  const isEnumValue = <T extends string>(field: unknown, allowedValues: readonly T[]): field is T =>
    typeof field === 'string' && allowedValues.includes(field as T);
  const isClaimTagArray = (field: unknown) => Array.isArray(field) && field.every(item => {
    if (!item || typeof item !== 'object') return false;
    const claimTag = item as Record<string, unknown>;
    return (
      typeof claimTag.claim_text === 'string' &&
      isEnumValue(claimTag.source_type, ['tool', 'user_context', 'memory', 'inference', 'template'] as const) &&
      isEnumValue(claimTag.confidence, ['high', 'medium', 'low'] as const) &&
      isEnumValue(claimTag.verification_status, ['verified', 'unverified', 'inferred', 'unavailable'] as const)
    );
  });
  return (
    isEnumValue(candidate.response_mode, ['answer', 'partial_refusal', 'refusal'] as const) &&
    isStringArray(candidate.achievable_subtasks) &&
    isStringArray(candidate.blocked_subtasks) &&
    isStringArray(candidate.user_visible_caveats) &&
    isClaimTagArray(candidate.claim_tags) &&
    typeof candidate.final_answer === 'string'
  );
}

function isStructuredReasoningPayload(value: unknown): value is TrinityStructuredReasoning {
  if (!isCompactStructuredReasoningPayload(value)) return false;
  const candidate = value as unknown as Record<string, unknown>;
  const isStringArray = (field: unknown) => Array.isArray(field) && field.every(item => typeof item === 'string');
  return (
    isStringArray(candidate.reasoning_steps) &&
    isStringArray(candidate.assumptions) &&
    isStringArray(candidate.constraints) &&
    isStringArray(candidate.tradeoffs) &&
    isStringArray(candidate.alternatives_considered) &&
    typeof candidate.chosen_path_justification === 'string'
  );
}

/** Whether a reply reads every part of the question that it was asked for. */
function holdsPartReadings(value: unknown, parts: number): boolean {
  const readings = (value as { question_parts?: Record<string, { quotes?: unknown; answered?: unknown } | undefined> }).question_parts;
  return Array.from({ length: parts }, (_, index) => readings?.[`part_${index + 1}`]).every(reading => Array.isArray(reading?.quotes)
    && reading.quotes.every(quote => typeof quote === 'string') && ['fully', 'partly', 'not_stated'].includes(String(reading.answered)));
}

export interface StructuredReasoningSchemaOptions {
  schemaVariant?: 'compact' | 'full';
  /** How many parts of the question the reply has to read one by one. */
  questionParts?: number;
  store?: false;
  previewChaosHook?: PreviewAskChaosHook;
  reasoningEffort?: StructuredReasoningEffort;
  maxOutputTokens?: number;
  onUsage?: (usage: StructuredReasoningUsage, observation?: StructuredReasoningObservation) => void | Promise<void>;
}

interface StructuredReasoningObservation {
  actualModel?: string;
  effectiveEffort?: StructuredReasoningEffort;
  latencyMs: number;
  estimatedCostUsd?: number;
}

function estimateSolReasoningCostUsd(
  actualModel: string,
  usage: StructuredReasoningUsage
): number | undefined {
  const family = resolveOpenAIModelCapabilities(actualModel).family;
  if (family !== 'gpt-6.1-sol' && family !== 'gpt-6.2-sol') return undefined;

  // OpenAI's standard text rates with default 30-minute writes. The pinned SDK
  // types predate cache_write_tokens, which is available on the wire.
  // https://developers.openai.com/api/docs/models/gpt-6.2-sol
  const inputDetails = usage.input_tokens_details as
    (StructuredReasoningUsage['input_tokens_details'] & { cache_write_tokens?: number }) | undefined;
  const cachedInput = inputDetails?.cached_tokens ?? 0;
  const cacheWrites = inputDetails?.cache_write_tokens ?? 0;
  const { input_tokens: input, output_tokens: output } = usage;
  if (![input, output, cachedInput, cacheWrites].every(count => Number.isSafeInteger(count) && count >= 0)
    || cachedInput + cacheWrites > input) return undefined;

  const longContext = input > 272_000;
  const inputRate = longContext ? 4 : 2;
  const outputRate = longContext ? 15 : 10;
  const ordinaryInput = input - cachedInput - cacheWrites;
  // Output tokens already include reasoning tokens.
  return (inputRate * (ordinaryInput + cachedInput * 0.05 + cacheWrites * 1.25) + output * outputRate) / 1_000_000;
}

const consumedReasoningTimeoutChaosTokens = new Set<string>();

async function sleep(delayMs: number): Promise<void> {
  await new Promise<void>(resolve => {
    setTimeout(resolve, delayMs);
  });
}

function activatePreviewChaosHook(
  previewChaosHook?: PreviewAskChaosHook
):
  | {
      beforeCall: (signal: AbortSignal) => Promise<void>;
    }
  | undefined {
  if (!previewChaosHook || previewChaosHook.kind !== 'reasoning_timeout_once') {
    return undefined;
  }

  if (consumedReasoningTimeoutChaosTokens.has(previewChaosHook.hookId)) {
    return undefined;
  }
  consumedReasoningTimeoutChaosTokens.add(previewChaosHook.hookId);

  return {
    beforeCall: async (signal: AbortSignal) => {
      if (signal.aborted) {
        throw signal.reason ?? new Error('request was aborted');
      }
      await sleep(previewChaosHook.delayBeforeCallMs);
      if (signal.aborted) {
        throw signal.reason ?? new Error('request was aborted');
      }
      const effectiveTimeoutMs =
        typeof previewChaosHook.timeoutMs === 'number'
          ? previewChaosHook.timeoutMs
          : previewChaosHook.delayBeforeCallMs;
      throw new Error(`Structured reasoning timed out after ${effectiveTimeoutMs}ms`);
    }
  };
}

export async function runStructuredReasoning(
  client: OpenAI,
  model: string,
  prompt: string,
  budget: RuntimeBudget,
  timeoutMs?: number,
  options: StructuredReasoningSchemaOptions = {}
): Promise<TrinityResolvedStructuredReasoning> {
  model = getTrinityReasoningModel(model);
  const schemaVariant = options.schemaVariant ?? 'full';
  const questionParts = options.questionParts ?? 0;
  const format = schemaVariant === 'compact' ? TRINITY_COMPACT_STRUCTURED_REASONING_SCHEMA : TRINITY_STRUCTURED_REASONING_SCHEMA;
  const isPayload = schemaVariant === 'compact' ? isCompactStructuredReasoningPayload : isStructuredReasoningPayload;
  const activePreviewChaosHook = activatePreviewChaosHook(options.previewChaosHook);
  const capabilities = resolveOpenAIModelCapabilities(model);
  const isGpt62Sol = capabilities.family === 'gpt-6.2-sol';
  const requestedEffort = options.reasoningEffort
    ?? (isGpt62Sol ? capabilities.defaultReasoningEffort : undefined);
  const reasoningEffort = requestedEffort && capabilities.normalizeReasoningRequests
    ? normalizeOpenAIModelReasoningEffort(model, requestedEffort)
    : requestedEffort;
  const maxOutputTokens = options.maxOutputTokens
    ?? (isGpt62Sol ? capabilities.outputTokenPolicy.trinityReasoningMaximum : undefined);
  if (isGpt62Sol && maxOutputTokens !== undefined && maxOutputTokens > capabilities.outputTokenPolicy.trinityReasoningMaximum) {
    throw new RangeError('Structured reasoning output cap exceeds the Trinity reasoning limit.');
  }
  let observation: StructuredReasoningObservation | undefined;
  let identityError: unknown;
  // Keep backend-owned policy outside the shared package's public schema contract.
  const profiledClient = {
    responses: {
      create: async (
        payload: ResponseCreateParamsNonStreaming,
        requestOptions?: Parameters<OpenAI['responses']['create']>[1]
      ) => {
        const request = prepareBehavioralProfileRequest({
          ...payload,
          ...(options.store === false ? { store: false } : {}),
          // Standard processing keeps the lane's cost independent of project speed defaults.
          ...(isGpt62Sol ? { service_tier: 'default' as const } : {})
        });
        const started = performance.now();
        const response = await client.responses.create(request, requestOptions);
        observation = {
          effectiveEffort: request.reasoning?.effort ?? undefined,
          latencyMs: Math.round(performance.now() - started)
        };
        try {
          observation.actualModel = ensureModelMatchesExpectation(response, model);
        } catch (error) {
          // The shared helper reports billed usage before surfacing identity errors.
          identityError = error;
        }
        return response;
      }
    }
  } as unknown as OpenAI;
  return runStructuredReasoningGeneric(profiledClient, {
    model,
    prompt,
    budget,
    schema: {
      type: 'json_schema',
      ...(questionParts ? withTrinityPartReadings(format, questionParts) : format)
    } as any,
    validate: (value: unknown): value is TrinityResolvedStructuredReasoning => isPayload(value) && holdsPartReadings(value, questionParts),
    validateResponse: () => { if (identityError !== undefined) throw identityError; },
    extractRefusal: extractRefusalReason as any,
    ...(reasoningEffort ? { reasoningEffort } : {}),
    ...(typeof maxOutputTokens === 'number' ? { maxOutputTokens } : {}),
    ...(options.onUsage ? {
      onUsage: (usage: StructuredReasoningUsage) => {
        if (observation?.actualModel) {
          observation.estimatedCostUsd = estimateSolReasoningCostUsd(observation.actualModel, usage);
        }
        return options.onUsage?.(usage, observation);
      }
    } : {}),
    ...(activePreviewChaosHook ? { beforeCall: activePreviewChaosHook.beforeCall } : {}),
    ...(typeof timeoutMs === 'number' ? { timeoutMs } : {})
  });
}
