import { afterEach, describe, it, expect, beforeEach, jest } from '@jest/globals';
import { createOpenAIAdapter } from '../src/core/adapters/openai.adapter.js';
import {
  createChatCompletionWithFallback,
  createSingleChatCompletion,
  getCircuitBreakerSnapshot,
  getDefaultModel,
  getGPT5Model,
  getFallbackModel
} from '../src/services/openai.js';
import {
  createAbortError,
  runWithRequestAbortContext,
  runWithRequestAbortTimeout
} from '@arcanos/runtime';
import {
  getTelemetrySnapshot,
  resetTelemetry,
} from '../src/platform/logging/telemetry.js';
import { aiLogger } from '../src/platform/logging/structuredLogging.js';
import { runDirectAnswerStage } from '../src/core/logic/trinityStages.js';

const authority = 'ft:gpt-4.1-2025-04-14:synthetic:authority:fallback';
const savedAuthority = process.env.FINETUNED_MODEL_ID;

const transportFixtureText = '{"fixture":"private-provider-output"}';
const transportFixtureMessage = {
  type: 'message', role: 'assistant', status: 'completed',
  content: [{ type: 'output_text', text: transportFixtureText, annotations: [] }]
};
const sensitiveCompletionParams = {
  model: authority, messages: [{ role: 'user' as const, content: 'Return synthetic JSON.' }],
  response_format: { type: 'json_object' as const }, redactErrorDetails: true, maxRetries: 0 as const
};
const textOnlyCompletionParams = { ...sensitiveCompletionParams, requireCompletedTextOutput: true };

function responseTransportFixture(overrides: Record<string, unknown> = {}) {
  const endpoint = 'https://responses.fixture.invalid/v1';
  const transport = jest.fn<typeof fetch>(async (request, init) => {
    expect(request instanceof Request ? request.url : String(request)).toBe(endpoint + '/responses');
    expect(init?.method).toBe('POST');
    expect(JSON.parse(String(init?.body))).toMatchObject({ store: false, text: { format: { type: 'json_object' } } });
    return Response.json({
      id: 'resp_transport_fixture', object: 'response', model: authority, status: 'completed',
      output: [transportFixtureMessage], usage: { input_tokens: 4, output_tokens: 6, total_tokens: 10 },
      ...overrides
    });
  });
  const adapter = createOpenAIAdapter({ apiKey: 'test-sdk-transport', baseURL: endpoint, maxRetries: 0, fetch: transport });
  return { adapter, transport };
}

async function restoreCircuitBreakerIsolation(): Promise<void> {
  const snapshot = getCircuitBreakerSnapshot();
  if (snapshot.state === 'CLOSED' && snapshot.failureCount === 0) {
    return;
  }

  const healthyCreate = jest.fn().mockResolvedValue({
    id: 'test-breaker-recovery',
    model: authority,
    status: 'completed',
    output_text: 'Recovered for test isolation.'
  });
  const recoveryCalls = snapshot.state === 'CLOSED' ? 1 : 2;
  const now = snapshot.state === 'OPEN'
    ? jest.spyOn(Date, 'now').mockReturnValue(
        snapshot.lastFailureTime
          + snapshot.constants.CIRCUIT_BREAKER_RESET_TIMEOUT_MS
          + 1
      )
    : undefined;

  try {
    for (let index = 0; index < recoveryCalls; index += 1) {
      await createSingleChatCompletion(
        { responses: { create: healthyCreate } } as any,
        { model: authority, messages: [] }
      );
    }
  } finally {
    now?.mockRestore();
  }

  expect(getCircuitBreakerSnapshot()).toMatchObject({
    state: 'CLOSED',
    failureCount: 0
  });
}

describe('createChatCompletionWithFallback', () => {
  beforeEach(async () => {
    process.env.FINETUNED_MODEL_ID = authority;
    jest.restoreAllMocks();
    await restoreCircuitBreakerIsolation();
    resetTelemetry();
  });

  afterEach(async () => {
    jest.useRealTimers();
    jest.restoreAllMocks();
    await restoreCircuitBreakerIsolation();
    if (savedAuthority === undefined) delete process.env.FINETUNED_MODEL_ID;
    else process.env.FINETUNED_MODEL_ID = savedAuthority;
  });

  it('retains final authority through every fallback attempt', async () => {
    const primaryModel = getDefaultModel();
    const finalModel = getFallbackModel();

    const createSpy = jest
      .fn()
      .mockRejectedValueOnce(new Error('primary failure'))
      .mockRejectedValueOnce(new Error('retry failure'))
      .mockRejectedValueOnce(new Error('gpt5 failure'))
      .mockResolvedValueOnce({
        id: 'final',
        model: finalModel,
        status: 'completed',
        output_text: ''
      });

    const client = {
      responses: {
        create: createSpy
      }
    } as any;

    const result = await createChatCompletionWithFallback(client, { messages: [] });

    expect(createSpy).toHaveBeenCalledTimes(4);
    expect(createSpy.mock.calls[0][0].model).toBe(primaryModel);
    expect(createSpy.mock.calls[1][0].model).toBe(primaryModel);
    expect(createSpy.mock.calls[2][0].model).toBe(primaryModel);
    expect(createSpy.mock.calls.map(call => call[0].model)).not.toContain(getGPT5Model());
    expect(createSpy.mock.calls[3][0].model).toBe(finalModel);
    expect(result.activeModel).toBe(finalModel);
    expect(result.fallbackFlag).toBe(true);
  });

  it('does not return incomplete provider output as a successful single completion', async () => {
    const createSpy = jest.fn().mockResolvedValue({
      id: 'resp_incomplete_single',
      model: authority,
      status: 'incomplete',
      incomplete_details: { reason: 'max_output_tokens' },
      output_text: '1. Open with threat. 2. Keep mitigation',
      output: [],
      usage: { input_tokens: 8, output_tokens: 16, total_tokens: 24 }
    });

    const client = {
      responses: {
        create: createSpy
      }
    } as any;

    await expect(
      createSingleChatCompletion(client, {
        model: authority,
        messages: [{ role: 'user', content: 'SWTOR tanking guide' }]
      })
    ).rejects.toMatchObject({
      code: 'OPENAI_COMPLETION_INCOMPLETE',
      finishReason: 'length',
      incompleteReason: 'max_output_tokens',
      truncated: true,
      lengthTruncated: true
    });
  });

  it.each([
    { reason: 'max_output_tokens', finishReason: 'length', truncated: true, contentFiltered: false },
    { reason: 'content_filter', finishReason: 'content_filter', truncated: false, contentFiltered: true },
    { reason: undefined, finishReason: 'length', truncated: true, contentFiltered: false }
  ])('preserves sanitized SDK incomplete metadata for $reason with valid-looking JSON text', async ({
    reason, finishReason, truncated, contentFiltered
  }) => {
    const { adapter, transport } = responseTransportFixture({
      status: 'incomplete',
      ...(reason ? { incomplete_details: { reason, fixtureDetail: 'private-incomplete-detail' } } : {})
    });

    const outcome = await createSingleChatCompletion(adapter, textOnlyCompletionParams).catch(error => error);

    expect(outcome).toMatchObject({
      code: 'OPENAI_COMPLETION_INCOMPLETE', providerStatus: 'incomplete', finishReason,
      incompleteReason: reason ?? 'none', truncated, lengthTruncated: truncated, contentFiltered
    });
    expect(JSON.stringify(outcome)).not.toMatch(/private-provider-output|private-incomplete-detail/);
    expect(transport).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['queued', 'pending_status'],
    ['in_progress', 'pending_status'],
    ['failed', 'terminal_status'],
    ['cancelled', 'terminal_status'],
    ['unknown_fixture_status', 'unsupported_status']
  ])('rejects a %s SDK lifecycle before admitting valid-looking JSON', async (status, reason) => {
    const { adapter, transport } = responseTransportFixture({ status });
    await expect(createSingleChatCompletion(adapter, textOnlyCompletionParams)).rejects.toMatchObject({
      code: 'OPENAI_RESPONSE_LEGACY_CONVERSION_ERROR', responseStatus: status, reason
    });
    expect(transport).toHaveBeenCalledTimes(1);
  });

  it('keeps completed JSON conversion compatible when the provider omits usage', async () => {
    const { adapter, transport } = responseTransportFixture({ usage: null });
    const response = await createSingleChatCompletion(adapter, sensitiveCompletionParams);

    expect(response.choices[0]).toMatchObject({ finish_reason: 'stop', message: { content: transportFixtureText } });
    expect(response.usage).toMatchObject({ prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 });
    expect(transport).toHaveBeenCalledTimes(1);
  });

  it.each([
    { name: 'refusal', reason: 'refusal', output: [{ ...transportFixtureMessage, content: [...transportFixtureMessage.content,
      { type: 'refusal', refusal: 'private-refusal-output' }] }], legacyFinishReason: 'stop' },
    { name: 'empty refusal', reason: 'refusal', output: [{ ...transportFixtureMessage, content: [...transportFixtureMessage.content,
      { type: 'refusal', refusal: '' }] }], legacyFinishReason: 'stop' },
    { name: 'hosted tool', reason: 'tool_output', output: [transportFixtureMessage, { type: 'web_search_call', id: 'private-tool-id', status: 'completed' }],
      legacyFinishReason: 'stop' },
    { name: 'mapped tool', reason: 'tool_output', output: [transportFixtureMessage,
      { type: 'function_call', call_id: 'private-tool-id', name: 'fixture_tool', arguments: '{}', status: 'completed' }],
      legacyFinishReason: 'tool_calls' },
    { name: 'MCP tool list', reason: 'tool_output', output: [transportFixtureMessage,
      { type: 'mcp_list_tools', id: 'private-tool-id', server_label: 'fixture-server', tools: [] }], legacyFinishReason: 'stop' },
    { name: 'shell tool result', reason: 'tool_output', output: [transportFixtureMessage,
      { type: 'shell_call_output', id: 'private-tool-id', call_id: 'fixture-call-id', status: 'completed', max_output_length: null, output: [] }],
      legacyFinishReason: 'stop' },
    { name: 'patch tool result', reason: 'tool_output', output: [transportFixtureMessage,
      { type: 'apply_patch_call_output', id: 'private-tool-id', call_id: 'fixture-call-id', status: 'completed', output: 'private-tool-output' }],
      legacyFinishReason: 'stop' },
    { name: 'in-progress message', reason: 'nonterminal_message', messageStatus: 'in_progress',
      output: [{ ...transportFixtureMessage, status: 'in_progress' }], legacyFinishReason: 'stop' },
    { name: 'incomplete message', reason: 'nonterminal_message', messageStatus: 'incomplete',
      output: [{ ...transportFixtureMessage, status: 'incomplete' }], legacyFinishReason: 'stop' },
    { name: 'commentary-only message', reason: 'commentary_only',
      output: [{ ...transportFixtureMessage, phase: 'commentary' }], legacyFinishReason: 'stop' },
    { name: 'reasoning-only', reason: 'unusable',
      output: [{ type: 'reasoning', content: [{ type: 'reasoning_text', text: transportFixtureText }] }], legacyFinishReason: 'stop' },
    { name: 'non-answer text part', reason: 'unusable',
      output: [{ ...transportFixtureMessage, content: [{ type: 'reasoning_text', text: transportFixtureText }] }], legacyFinishReason: 'stop' }
  ])('only rejects completed $name output when text-only handling is requested', async ({ reason, output, legacyFinishReason, messageStatus }) => {
    const { adapter, transport } = responseTransportFixture({ output });
    const legacy = await createSingleChatCompletion(adapter, sensitiveCompletionParams);
    expect(legacy.choices[0]).toMatchObject({ finish_reason: legacyFinishReason, message: { content: transportFixtureText } });

    const warnings = jest.spyOn(aiLogger, 'warn');
    const outcome = await createSingleChatCompletion(adapter, textOnlyCompletionParams).catch(error => error);

    expect(outcome).toMatchObject({ code: 'OPENAI_COMPLETION_UNUSABLE_OUTPUT', providerStatus: 'completed', reason });
    expect(outcome.messageStatus).toBe(messageStatus);
    expect(warnings).toHaveBeenCalledTimes(1);
    expect(JSON.stringify({ ...outcome, message: outcome.message, warnings: warnings.mock.calls }))
      .not.toMatch(/private-provider-output|private-refusal-output|private-tool-id|private-tool-output/);
    expect(transport).toHaveBeenCalledTimes(2);
  });

  it('accepts the actual answer after a reasoning item and excludes hidden text', async () => {
    const { adapter } = responseTransportFixture({ output: [
      { type: 'reasoning', content: [{ type: 'reasoning_text', text: 'PRIVATE hidden context' }] }, transportFixtureMessage
    ] });
    const response = await createSingleChatCompletion(adapter, textOnlyCompletionParams);
    expect(response.choices[0].message.content).toBe(transportFixtureText);
  });

  it.each([
    ['explicit final-answer phase', { phase: 'final_answer' }],
    ['unphased legacy final message', {}]
  ])('keeps commentary out of completed JSON with an %s', async (_label, finalPhase) => {
    const { adapter, transport } = responseTransportFixture({
      output: [{ type: 'reasoning', id: 'reasoning-fixture', summary: [] },
        { ...transportFixtureMessage, phase: 'commentary',
          content: [{ type: 'output_text', text: 'Synthetic interim commentary. ', annotations: [] }] },
        { ...transportFixtureMessage, ...finalPhase }]
    });
    const response = await createSingleChatCompletion(adapter, textOnlyCompletionParams);

    expect(response.choices[0]).toMatchObject({ finish_reason: 'stop', message: { content: transportFixtureText } });
    expect(JSON.parse(response.choices[0].message.content!)).toEqual(JSON.parse(transportFixtureText));
    expect(transport).toHaveBeenCalledTimes(1);
  });

  it('gives unconstrained conversation the normal final allocation through the real Responses boundary', async () => {
    // Deterministic provider contract: this answer needs 600 output tokens.
    // The former unsolicited 500-token allocation must fail the real completeness guard.
    const createSpy = jest.fn().mockImplementation(async (request: { max_output_tokens: number }) => {
      const incomplete = request.max_output_tokens < 600;
      return {
        id: 'resp_conversation_budget', model: authority,
        status: incomplete ? 'incomplete' : 'completed',
        ...(incomplete ? { incomplete_details: { reason: 'max_output_tokens' } } : {}),
        output_text: incomplete ? 'Partial capabilities' : 'I can help explain concepts, plan work, and review code.',
        output: [],
        usage: {
          input_tokens: 1007,
          output_tokens: incomplete ? request.max_output_tokens : 600,
          total_tokens: 1007 + (incomplete ? request.max_output_tokens : 600)
        }
      };
    });

    const result = await runDirectAnswerStage(
      { responses: { create: createSpy } } as never,
      '', 'what can you help me with?'
    );

    expect(createSpy).toHaveBeenCalledTimes(1);
    expect(createSpy.mock.calls[0]?.[0]).toMatchObject({
      model: authority, max_output_tokens: 1000
    });
    expect(createSpy.mock.calls[0]?.[0]).not.toHaveProperty('reasoning');
    expect(result).toMatchObject({
      output: 'I can help explain concepts, plan work, and review code.',
      activeModel: authority, fallbackUsed: false,
      provider: { responseStatus: 'completed', incomplete: false, truncated: false }
    });
  });

  it.each([undefined, 500])(
    'keeps incomplete conversation terminal without retry at requested allocation %s',
    async (tokenLimitOverride) => {
      const createSpy = jest.fn().mockResolvedValue({
        id: 'resp_conversation_incomplete', model: authority,
        status: 'incomplete', incomplete_details: { reason: 'max_output_tokens' },
        output_text: 'PRIVATE-PARTIAL-CONVERSATION-SENTINEL', output: [],
        usage: { input_tokens: 1007, output_tokens: tokenLimitOverride ?? 1000 }
      });

      await expect(runDirectAnswerStage(
        { responses: { create: createSpy } } as never,
        '', 'what can you help me with?',
        undefined, undefined, undefined, undefined, tokenLimitOverride
      )).rejects.toMatchObject({
        code: 'OPENAI_COMPLETION_INCOMPLETE',
        providerStatus: 'incomplete', incompleteReason: 'max_output_tokens',
        truncated: true, lengthTruncated: true
      });
      expect(createSpy).toHaveBeenCalledTimes(1);
      expect(createSpy.mock.calls[0]?.[0]).toMatchObject({
        model: authority, max_output_tokens: tokenLimitOverride ?? 1000
      });
    }
  );

  it('emits chat reasoning effort in the Responses request shape', async () => {
    const createSpy = jest.fn().mockResolvedValue({
      id: 'resp_reasoning_effort',
      model: authority,
      status: 'completed',
      output_text: 'Complete booking output.',
      output: []
    });
    const client = {
      responses: {
        create: createSpy
      }
    } as any;

    await createSingleChatCompletion(client, {
      model: authority,
      messages: [{ role: 'user', content: 'Build a complete wrestling show.' }],
      max_completion_tokens: 777,
      reasoning_effort: 'none',
      timeoutMs: 42_000,
    });

    expect(createSpy).toHaveBeenCalledTimes(1);
    expect(createSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        model: authority,
        max_output_tokens: 777,
        reasoning: { effort: 'none' }
      }),
      expect.objectContaining({
        signal: expect.any(AbortSignal),
        timeout: 42_000,
      })
    );
    expect(createSpy.mock.calls[0]?.[0]).not.toHaveProperty('reasoning_effort');
  });

  it.each([
    ['gpt-6-luna', 'none', 'none'],
    ['gpt-6.1-sol', 'none', 'low'],
  ] as const)('normalizes the raw-client %s boundary inside the existing call budget', async (model, requested, expected) => {
    const createSpy = jest.fn().mockResolvedValue({
      id: 'resp_scoped_raw', model, status: 'completed',
      output_text: 'Synthetic complete answer.', output: [],
    });
    await createSingleChatCompletion({ responses: { create: createSpy } } as any, {
      model, messages: [{ role: 'user', content: 'Synthetic routing fixture.' }],
      max_completion_tokens: 500, reasoning_effort: requested,
      temperature: 0.1, top_p: 1, timeoutMs: 500,
    }, model === 'gpt-6-luna' ? 'intake' : 'reasoning');
    expect(createSpy).toHaveBeenCalledTimes(1);
    expect(createSpy).toHaveBeenCalledWith(expect.objectContaining({
      model, reasoning: { effort: expected }, max_output_tokens: 500,
    }), expect.objectContaining({ signal: expect.any(AbortSignal), timeout: 500 }));
    const params = createSpy.mock.calls[0]?.[0];
    if (expected === 'none') {
      expect(params).toHaveProperty('temperature', 0.1);
      expect(params).toHaveProperty('top_p', 1);
    } else {
      expect(params).not.toHaveProperty('temperature');
      expect(params).not.toHaveProperty('top_p');
    }
  });

  it('passes an extended finite authority budget to Responses and rejects truncation', async () => {
    const createSpy = jest.fn().mockResolvedValue({
      id: 'resp_extended_incomplete',
      model: authority,
      status: 'incomplete',
      incomplete_details: { reason: 'max_output_tokens' },
      output_text: 'PRIVATE-PARTIAL-BOOKING-SENTINEL',
      output: [],
      usage: { input_tokens: 800, output_tokens: 6_000, total_tokens: 6_800 }
    });
    const client = {
      responses: {
        create: createSpy
      }
    } as any;

    await expect(createSingleChatCompletion(client, {
      model: authority,
      messages: [{ role: 'user', content: 'Build a complete wrestling show.' }],
      max_completion_tokens: 6_000,
      reasoning_effort: 'none'
    })).rejects.toMatchObject({
      code: 'OPENAI_COMPLETION_INCOMPLETE',
      finishReason: 'length',
      incompleteReason: 'max_output_tokens',
      truncated: true,
      lengthTruncated: true
    });

    expect(createSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        model: authority,
        max_output_tokens: 6_000,
        reasoning: { effort: 'none' }
      }),
      expect.objectContaining({ signal: expect.any(AbortSignal) })
    );
  });

  it('omits blank chat reasoning effort from the Responses request shape', async () => {
    const createSpy = jest.fn().mockResolvedValue({
      id: 'resp_blank_reasoning_effort',
      model: authority,
      status: 'completed',
      output_text: 'Complete booking output.',
      output: []
    });
    const client = {
      responses: {
        create: createSpy
      }
    } as any;

    await createSingleChatCompletion(client, {
      model: authority,
      messages: [{ role: 'user', content: 'Build a complete wrestling show.' }],
      max_completion_tokens: 777,
      reasoning_effort: '   ' as never
    });

    expect(createSpy).toHaveBeenCalledTimes(1);
    expect(createSpy.mock.calls[0]?.[0]).not.toHaveProperty('reasoning');
    expect(createSpy.mock.calls[0]?.[0]).not.toHaveProperty('reasoning_effort');
  });

  it('retries the same authority when a fallback-sequence attempt is incomplete', async () => {
    const primaryModel = getDefaultModel();
    const gpt5Model = getGPT5Model();

    const createSpy = jest
      .fn()
      .mockResolvedValueOnce({
        id: 'resp_incomplete_primary',
        model: primaryModel,
        status: 'incomplete',
        incomplete_details: { reason: 'max_output_tokens' },
        output_text: 'partial guide',
        output: [],
        usage: { input_tokens: 8, output_tokens: 16, total_tokens: 24 }
      })
      .mockResolvedValueOnce({
        id: 'resp_complete_retry',
        model: primaryModel,
        status: 'completed',
        output_text: 'Complete guide answer.',
        output: [],
        usage: { input_tokens: 8, output_tokens: 20, total_tokens: 28 }
      });

    const client = {
      responses: {
        create: createSpy
      }
    } as any;

    const result = await createChatCompletionWithFallback(client, {
      messages: [{ role: 'user', content: 'SWTOR tanking guide' }]
    });

    expect(createSpy).toHaveBeenCalledTimes(2);
    expect(createSpy.mock.calls[0][0].model).toBe(primaryModel);
    expect(createSpy.mock.calls[1][0].model).toBe(primaryModel);
    expect(createSpy.mock.calls[1][0].model).not.toBe(gpt5Model);
    expect(result.choices[0]?.message.content).toBe('Complete guide answer.');
    expect(result.choices[0]?.finish_reason).toBe('stop');
  });

  it('uses the exact aggregate signal and waits for provider drain when requested', async () => {
    const controller = new AbortController();
    const abortReason = createAbortError('caller disconnected');
    let startProvider!: () => void;
    const providerStarted = new Promise<void>((resolve) => {
      startProvider = resolve;
    });
    let releaseProvider!: () => void;
    const providerRelease = new Promise<void>((resolve) => {
      releaseProvider = resolve;
    });
    let providerSignal: AbortSignal | undefined;
    let providerObservedAbort = false;
    let providerSettled = false;
    let completionSettled = false;
    const createSpy = jest.fn().mockImplementation(
      (_payload, options?: { signal?: AbortSignal }) => {
        providerSignal = options?.signal;
        startProvider();
        return new Promise((_resolve, reject) => {
          const onAbort = () => {
            providerObservedAbort = true;
            void providerRelease.then(() => {
              providerSettled = true;
              reject(new Error('provider transport closed after abort'));
            });
          };
          if (options?.signal?.aborted) {
            onAbort();
          } else {
            options?.signal?.addEventListener('abort', onAbort, { once: true });
          }
        });
      }
    );
    const client = {
      responses: {
        create: createSpy
      }
    } as any;

    const completionPromise = Promise.resolve(runWithRequestAbortContext(
      {
        requestId: 'aggregate-provider-signal',
        controller,
        signal: controller.signal,
        deadlineAt: Date.now() + 30_000,
        timeoutMs: 30_000
      },
      () => createSingleChatCompletion(client, {
        model: authority,
        messages: [{ role: 'user', content: 'Summarize the bounded research.' }],
        signal: controller.signal,
        preserveAggregateAbortContext: true
      })
    ));
    void completionPromise.then(
      () => { completionSettled = true; },
      () => { completionSettled = true; },
    );

    await providerStarted;
    expect(providerSignal).toBe(controller.signal);
    expect(createSpy.mock.calls[0]?.[1]).not.toHaveProperty('timeout');
    controller.abort(abortReason);
    await Promise.resolve();
    expect(providerObservedAbort).toBe(true);
    expect(providerSettled).toBe(false);
    expect(completionSettled).toBe(false);

    releaseProvider();
    await expect(completionPromise).rejects.toMatchObject({
      name: 'AbortError',
      message: abortReason.message
    });
    expect(providerSettled).toBe(true);
    expect(completionSettled).toBe(true);
    expect(createSpy).toHaveBeenCalledTimes(1);
  });

  it('keeps repeated in-flight aggregate cancellations breaker-neutral and admits later healthy work', async () => {
    const before = getCircuitBreakerSnapshot();
    expect(before.state).toBe('CLOSED');
    expect(before.failureCount).toBe(0);

    const createSpy = jest.fn().mockImplementation(
      (_payload, options?: { signal?: AbortSignal }) =>
        new Promise((_resolve, reject) => {
          const onAbort = () => reject(new Error('provider transport closed after abort'));
          if (options?.signal?.aborted) {
            onAbort();
          } else {
            options?.signal?.addEventListener('abort', onAbort, { once: true });
          }
        })
    );
    const client = { responses: { create: createSpy } } as any;
    const cancellationCount = before.constants.CIRCUIT_BREAKER_FAILURE_THRESHOLD;

    for (let index = 0; index < cancellationCount; index += 1) {
      const controller = new AbortController();
      const abortReason = createAbortError(`aggregate cancellation ${index + 1}`);
      const completion = Promise.resolve(runWithRequestAbortContext(
        {
          requestId: `aggregate-circuit-neutral-${index + 1}`,
          controller,
          signal: controller.signal,
          deadlineAt: Date.now() + 30_000,
          timeoutMs: 30_000
        },
        () => createSingleChatCompletion(client, {
          model: authority,
          messages: [{ role: 'user', content: 'Summarize bounded research.' }],
          signal: controller.signal,
          preserveAggregateAbortContext: true
        })
      ));

      for (let attempt = 0; attempt < 5 && createSpy.mock.calls.length <= index; attempt += 1) {
        await Promise.resolve();
      }
      expect(createSpy).toHaveBeenCalledTimes(index + 1);
      controller.abort(abortReason);
      await expect(completion).rejects.toBe(abortReason);
    }

    expect(getCircuitBreakerSnapshot()).toMatchObject({
      state: 'CLOSED',
      failureCount: 0
    });
    const cancellationTelemetry = getTelemetrySnapshot();
    expect(cancellationTelemetry.metrics.operations['openai.failure']).toBeUndefined();
    expect(cancellationTelemetry.metrics.operations['openai.cancelled']?.count)
      .toBe(cancellationCount);
    expect(cancellationTelemetry.traces.recentEvents)
      .not.toEqual(expect.arrayContaining([
        expect.objectContaining({ name: 'openai.resilience.failure' }),
      ]));

    const preCancelledController = new AbortController();
    const preCancelledReason = createAbortError('cancelled before admission');
    preCancelledController.abort(preCancelledReason);
    await expect(createSingleChatCompletion(client, {
      model: authority,
      messages: [{ role: 'user', content: 'Do not admit cancelled work.' }],
      signal: preCancelledController.signal,
      preserveAggregateAbortContext: true
    })).rejects.toBe(preCancelledReason);
    expect(createSpy).toHaveBeenCalledTimes(cancellationCount);
    expect(getCircuitBreakerSnapshot()).toMatchObject({
      state: 'CLOSED',
      failureCount: 0
    });
    expect(getTelemetrySnapshot().metrics.operations['openai.cancelled']?.count)
      .toBe(cancellationCount + 1);

    const healthyCreate = jest.fn().mockResolvedValue({
      id: 'healthy-after-cancellations',
      model: authority,
      status: 'completed',
      output_text: 'Healthy admitted result.'
    });
    const healthy = await createSingleChatCompletion(
      { responses: { create: healthyCreate } } as any,
      {
        model: authority,
        messages: [{ role: 'user', content: 'Run healthy admitted work.' }]
      }
    );

    expect(healthy.choices[0]?.message.content).toBe('Healthy admitted result.');
    expect(healthyCreate).toHaveBeenCalledTimes(1);
    expect(getCircuitBreakerSnapshot()).toMatchObject({
      state: 'CLOSED',
      failureCount: 0
    });
  });

  it('keeps ordinary ambient parent cancellations breaker- and failure-telemetry-neutral', async () => {
    const initial = getCircuitBreakerSnapshot();
    expect(initial).toMatchObject({ state: 'CLOSED', failureCount: 0 });
    const providerCreate = jest.fn().mockImplementation(
      (_payload, options?: { signal?: AbortSignal }) =>
        new Promise((_resolve, reject) => {
          const onAbort = () => reject(new Error('provider transport closed after parent abort'));
          if (options?.signal?.aborted) {
            onAbort();
          } else {
            options?.signal?.addEventListener('abort', onAbort, { once: true });
          }
        })
    );
    const client = { responses: { create: providerCreate } } as any;

    for (
      let index = 0;
      index < initial.constants.CIRCUIT_BREAKER_FAILURE_THRESHOLD;
      index += 1
    ) {
      const controller = new AbortController();
      const cancellation = createAbortError(`ordinary parent cancellation ${index + 1}`);
      const completion = Promise.resolve(runWithRequestAbortContext(
        {
          requestId: `ordinary-parent-cancel-${index + 1}`,
          controller,
          signal: controller.signal,
          deadlineAt: Date.now() + 30_000,
          timeoutMs: 30_000,
        },
        () => createSingleChatCompletion(client, {
          model: authority,
          messages: [{ role: 'user', content: 'Run bounded synchronous work.' }],
          timeoutMs: 20_000,
        })
      ));

      for (
        let attempt = 0;
        attempt < 5 && providerCreate.mock.calls.length <= index;
        attempt += 1
      ) {
        await Promise.resolve();
      }
      controller.abort(cancellation);
      await expect(completion).rejects.toBe(cancellation);
    }

    expect(getCircuitBreakerSnapshot()).toMatchObject({
      state: 'CLOSED',
      failureCount: 0,
    });
    const telemetry = getTelemetrySnapshot();
    expect(telemetry.metrics.operations['openai.failure']).toBeUndefined();
    expect(telemetry.metrics.operations['openai.cancelled']?.count)
      .toBe(initial.constants.CIRCUIT_BREAKER_FAILURE_THRESHOLD);
    expect(telemetry.traces.recentEvents)
      .not.toEqual(expect.arrayContaining([
        expect.objectContaining({ name: 'openai.resilience.failure' }),
      ]));
  });

  it.each([
    {
      label: 'an ordinary Error parent reason',
      createReason: () => new Error('ordinary parent cancellation')
    },
    {
      label: 'an AbortSignal.timeout-style TimeoutError reason',
      createReason: () => new DOMException('aggregate deadline elapsed', 'TimeoutError')
    }
  ])('keeps $label breaker-neutral after normalization', async ({ createReason }) => {
    expect(getCircuitBreakerSnapshot()).toMatchObject({
      state: 'CLOSED',
      failureCount: 0
    });

    const controller = new AbortController();
    let providerStarted!: () => void;
    const started = new Promise<void>(resolve => {
      providerStarted = resolve;
    });
    const providerCreate = jest.fn().mockImplementation(
      (_payload, options?: { signal?: AbortSignal }) =>
        new Promise((_resolve, reject) => {
          providerStarted();
          const onAbort = () => reject(new Error('provider transport closed after caller abort'));
          if (options?.signal?.aborted) {
            onAbort();
          } else {
            options?.signal?.addEventListener('abort', onAbort, { once: true });
          }
        })
    );
    const reason = createReason();
    const completion = Promise.resolve(runWithRequestAbortContext(
      {
        requestId: 'normalized-aggregate-circuit-neutral',
        controller,
        signal: controller.signal,
        deadlineAt: Date.now() + 30_000,
        timeoutMs: 30_000
      },
      () => createSingleChatCompletion(
        { responses: { create: providerCreate } } as any,
        {
          model: authority,
          messages: [{ role: 'user', content: 'Exercise normalized cancellation accounting.' }],
          signal: controller.signal,
          preserveAggregateAbortContext: true
        }
      )
    ));

    await started;
    controller.abort(reason);
    await expect(completion).rejects.toMatchObject({
      name: 'AbortError'
    });
    expect(providerCreate).toHaveBeenCalledTimes(1);
    expect(getCircuitBreakerSnapshot()).toMatchObject({
      state: 'CLOSED',
      failureCount: 0
    });
  });

  it('counts provider-originated AbortErrors and opens the breaker at its real failure threshold', async () => {
    const providerAbort = Object.assign(new Error('provider aborted its own request'), {
      name: 'AbortError'
    });
    const activeAggregateController = new AbortController();
    const providerCreate = jest.fn().mockRejectedValue(providerAbort);
    const client = { responses: { create: providerCreate } } as any;
    const initial = getCircuitBreakerSnapshot();
    expect(initial).toMatchObject({ state: 'CLOSED', failureCount: 0 });

    for (
      let index = 0;
      index < initial.constants.CIRCUIT_BREAKER_FAILURE_THRESHOLD;
      index += 1
    ) {
      await expect(createSingleChatCompletion(client, {
        model: authority,
        messages: [{ role: 'user', content: 'Exercise provider failure accounting.' }],
        signal: activeAggregateController.signal,
        preserveAggregateAbortContext: true
      })).rejects.toBe(providerAbort);
    }

    const opened = getCircuitBreakerSnapshot();
    expect(opened).toMatchObject({
      state: 'OPEN',
      failureCount: initial.constants.CIRCUIT_BREAKER_FAILURE_THRESHOLD
    });
    expect(providerCreate).toHaveBeenCalledTimes(
      initial.constants.CIRCUIT_BREAKER_FAILURE_THRESHOLD
    );
    const providerFailureTelemetry = getTelemetrySnapshot();
    expect(providerFailureTelemetry.metrics.operations['openai.failure']?.count)
      .toBe(initial.constants.CIRCUIT_BREAKER_FAILURE_THRESHOLD);
    expect(providerFailureTelemetry.traces.recentEvents)
      .toEqual(expect.arrayContaining([
        expect.objectContaining({ name: 'openai.resilience.failure' }),
      ]));

    const blockedHealthyCreate = jest.fn().mockResolvedValue({
      id: 'blocked-while-open',
      model: authority,
      status: 'completed',
      output_text: 'must not run while open'
    });
    await expect(createSingleChatCompletion(
      { responses: { create: blockedHealthyCreate } } as any,
      { model: authority, messages: [] }
    )).rejects.toThrow('Circuit breaker is OPEN');
    expect(blockedHealthyCreate).not.toHaveBeenCalled();

    const recoveredCreate = jest.fn().mockResolvedValue({
      id: 'breaker-recovery',
      model: authority,
      status: 'completed',
      output_text: 'Recovered.'
    });
    const now = jest.spyOn(Date, 'now').mockReturnValue(
      opened.lastFailureTime + opened.constants.CIRCUIT_BREAKER_RESET_TIMEOUT_MS + 1
    );
    try {
      await createSingleChatCompletion(
        { responses: { create: recoveredCreate } } as any,
        { model: authority, messages: [] }
      );
      await createSingleChatCompletion(
        { responses: { create: recoveredCreate } } as any,
        { model: authority, messages: [] }
      );
    } finally {
      now.mockRestore();
    }
    expect(getCircuitBreakerSnapshot()).toMatchObject({
      state: 'CLOSED',
      failureCount: 0
    });
  });

  it.each([
    ['aggregate provider boundary', true],
    ['linked timeout boundary', false],
  ] as const)('preserves a provider-first AbortError through the %s when caller cancellation lands in the same turn', async (_caseName, preserveAggregateAbortContext) => {
    const providerAbort = Object.assign(new Error('provider settled before caller cancellation'), {
      name: 'AbortError'
    });
    const initial = getCircuitBreakerSnapshot();
    const providerCreate = jest.fn();

    for (
      let index = 0;
      index < initial.constants.CIRCUIT_BREAKER_FAILURE_THRESHOLD;
      index += 1
    ) {
      const controller = new AbortController();
      const callerAbort = createAbortError(`later caller cancellation ${index + 1}`);
      let rejectProvider!: (error: unknown) => void;
      let notifyProviderStarted!: () => void;
      const providerStarted = new Promise<void>(resolve => {
        notifyProviderStarted = resolve;
      });
      providerCreate.mockImplementationOnce(() => new Promise((_resolve, reject) => {
        rejectProvider = reject;
        notifyProviderStarted();
      }));

      const completion = createSingleChatCompletion(
        { responses: { create: providerCreate } } as any,
        {
          model: authority,
          messages: [{ role: 'user', content: 'Preserve provider failure provenance.' }],
          signal: controller.signal,
          preserveAggregateAbortContext
        }
      );
      await providerStarted;
      rejectProvider(providerAbort);
      controller.abort(callerAbort);

      await expect(completion).rejects.toBe(providerAbort);
    }

    expect(getCircuitBreakerSnapshot()).toMatchObject({
      state: 'OPEN',
      failureCount: initial.constants.CIRCUIT_BREAKER_FAILURE_THRESHOLD
    });
    const telemetry = getTelemetrySnapshot();
    expect(telemetry.metrics.operations['openai.failure']?.count)
      .toBe(initial.constants.CIRCUIT_BREAKER_FAILURE_THRESHOLD);
    expect(telemetry.metrics.operations['openai.cancelled']).toBeUndefined();
  });

  it('preserves a pre-admitted caller cancellation while the circuit breaker is open', async () => {
    const initial = getCircuitBreakerSnapshot();
    const providerFailure = new Error('provider unavailable');
    const failingCreate = jest.fn().mockRejectedValue(providerFailure);

    for (
      let index = 0;
      index < initial.constants.CIRCUIT_BREAKER_FAILURE_THRESHOLD;
      index += 1
    ) {
      await expect(createSingleChatCompletion(
        { responses: { create: failingCreate } } as any,
        { model: authority, messages: [] }
      )).rejects.toBe(providerFailure);
    }
    expect(getCircuitBreakerSnapshot().state).toBe('OPEN');

    const cancelledCreate = jest.fn();
    const controller = new AbortController();
    const callerReason = createAbortError('caller cancelled before provider admission');
    controller.abort(callerReason);

    await expect(createChatCompletionWithFallback(
      { responses: { create: cancelledCreate } } as any,
      {
        model: authority,
        messages: [],
        signal: controller.signal,
      }
    )).rejects.toBe(callerReason);

    expect(cancelledCreate).not.toHaveBeenCalled();
    expect(getCircuitBreakerSnapshot()).toMatchObject({
      state: 'OPEN',
      failureCount: initial.constants.CIRCUIT_BREAKER_FAILURE_THRESHOLD,
    });
  });

  it('stops fallback expansion once the active request is aborted', async () => {
    jest.useFakeTimers();

    const createSpy = jest.fn().mockImplementation((_payload, options?: { signal?: AbortSignal }) => {
      return new Promise((_resolve, reject) => {
        options?.signal?.addEventListener(
          'abort',
          () => reject(options.signal?.reason ?? new Error('aborted')),
          { once: true }
        );
      });
    });

    const client = {
      responses: {
        create: createSpy
      }
    } as any;

    const resultPromise = runWithRequestAbortTimeout(
      {
        timeoutMs: 25,
        requestId: 'req_abort_fallback',
        abortMessage: 'GPT route timeout after 25ms'
      },
      () => createChatCompletionWithFallback(client, { messages: [] })
    );
    const rejectionExpectation = expect(resultPromise).rejects.toThrow('GPT route timeout after 25ms');

    await jest.advanceTimersByTimeAsync(30);

    await rejectionExpectation;
    expect(createSpy).toHaveBeenCalledTimes(1);
  });
});
