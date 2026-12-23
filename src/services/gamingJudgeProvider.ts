import type OpenAI from 'openai';
import { getRequestAbortSignal, getRequestRemainingMs, isAbortError, throwIfRequestAborted } from '@arcanos/runtime';
import { rethrowWorkerAiBudgetError } from '@core/adapters/openai.adapter.js';
import { logger } from '@platform/logging/structuredLogging.js';
import { createSingleChatCompletion } from '@services/openai/chatFallbacks.js';
import { getClearAuditModel } from '@services/openai/credentialProvider.js';
import { normalizeOpenAIModelReasoningEffort } from '@shared/gpt/trinityReasoningPolicy.js';
import { getTokenParameter } from '@shared/tokenParameterHelper.js';

export type GamingJudgeUnavailable = 'no_budget' | 'timeout' | 'invalid_response' | 'provider_error';

/** One stateless audit request. The caller validates the returned object and binds every verdict to evidence. */
export async function requestGamingJudge(client: OpenAI, input: {
  instructions: string; data: string; schema: Record<string, unknown>; format: string; maxOutputTokens: number; timeoutMs: number; signal?: AbortSignal;
}, observeUnavailable?: (reason: GamingJudgeUnavailable) => void): Promise<unknown> {
  throwIfRequestAborted();
  input.signal?.throwIfAborted();
  const started = Date.now();
  const timeoutMs = Math.floor(Math.min(input.timeoutMs, getRequestRemainingMs() ?? input.timeoutMs));
  const unavailable = (reason: GamingJudgeUnavailable) => {
    logger.info('gaming.evidence_judge.unavailable', {
      module: 'ARCANOS:GAMING', request: input.format, reason, elapsedMs: Date.now() - started
    });
    observeUnavailable?.(reason);
    return undefined;
  };
  // The shared client defaults a nonpositive timeout to a fresh allocation.
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs <= 0) return unavailable('no_budget');
  const parent = getRequestAbortSignal();
  const signal = parent && input.signal ? AbortSignal.any([parent, input.signal]) : parent ?? input.signal;
  try {
    const model = getClearAuditModel();
    const response = await createSingleChatCompletion(client, {
      model, ...getTokenParameter(model, input.maxOutputTokens),
      reasoning_effort: normalizeOpenAIModelReasoningEffort(model, 'none'),
      messages: [{ role: 'system', content: input.instructions }, { role: 'user', content: input.data }],
      responsesTextFormat: { type: 'json_schema', name: input.format, strict: true, schema: input.schema },
      signal, timeoutMs, maxRetries: 0, redactErrorDetails: true, requireCompletedTextOutput: true
    }, 'audit');
    throwIfRequestAborted();
    input.signal?.throwIfAborted();
    // The shared adapter verifies model identity and selects final assistant
    // text only. Also require positive evidence of terminal completion.
    const choice = response.choices[0];
    const text = choice?.message.content;
    if (response.fallbackFlag || !('response_status' in response) || response.response_status !== 'completed'
      || response.choices.length !== 1 || choice.finish_reason !== 'stop' || typeof text !== 'string' || !text.trim()) {
      return unavailable('invalid_response');
    }
    const parsed: unknown = JSON.parse(text);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : unavailable('invalid_response');
  } catch (error) {
    throwIfRequestAborted();
    input.signal?.throwIfAborted();
    rethrowWorkerAiBudgetError(error);
    return unavailable(isAbortError(error) ? 'timeout' : error instanceof SyntaxError ? 'invalid_response' : 'provider_error');
  }
}
