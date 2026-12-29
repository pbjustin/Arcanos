import { beforeEach, describe, expect, it, jest } from '@jest/globals';

const runStructuredReasoningGenericMock = jest.fn();

jest.unstable_mockModule('@arcanos/openai/structuredReasoning', () => ({
  runStructuredReasoning: runStructuredReasoningGenericMock
}));

const { runStructuredReasoning } = await import('../src/services/openai/structuredReasoning.ts');

describe('structured reasoning service wrapper', () => {
  beforeEach(() => {
    runStructuredReasoningGenericMock.mockReset();
  });

  it.each([
    ['gpt-6.1-sol', 'none', 'low'],
    ['gpt-6.1-sol', 'minimal', 'low'],
    ['gpt-6.1-sol', 'low', 'low'],
    ['gpt-6.1-sol', 'medium', 'medium'],
  ] as const)('normalizes %s structured reasoning effort %s', async (model, requested, expected) => {
    runStructuredReasoningGenericMock.mockResolvedValue({ final_answer: 'synthetic answer' });
    const budget = { startedAt: 0, hardDeadline: 60_000, watchdogLimit: 60_000, safetyBuffer: 0 };
    await runStructuredReasoning({} as never, model, 'synthetic prompt', budget, 500, {
      schemaVariant: 'compact', reasoningEffort: requested, maxOutputTokens: 500,
    });
    expect(runStructuredReasoningGenericMock).toHaveBeenCalledTimes(1);
    expect(runStructuredReasoningGenericMock).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
      model, reasoningEffort: expected, budget, timeoutMs: 500, maxOutputTokens: 500,
      validate: expect.any(Function),
    }));
  });

  it('forwards provider-compatible effort and output cap to the shared helper', async () => {
    runStructuredReasoningGenericMock.mockResolvedValue({
      response_mode: 'answer',
      achievable_subtasks: ['answer'],
      blocked_subtasks: [],
      user_visible_caveats: [],
      claim_tags: [],
      final_answer: 'ok'
    });

    await runStructuredReasoning(
      {} as never,
      'gpt-6.1-sol',
      'test prompt',
      { startedAt: 0, hardDeadline: 60_000, watchdogLimit: 60_000, safetyBuffer: 0 },
      5_000,
      {
        schemaVariant: 'compact',
        reasoningEffort: 'minimal',
        maxOutputTokens: 16
      }
    );

    expect(runStructuredReasoningGenericMock).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        model: 'gpt-6.1-sol',
        reasoningEffort: 'low',
        maxOutputTokens: 16,
        timeoutMs: 5_000
      })
    );
  });

  it.each(['compact', 'full'] as const)('asks for a reading of each part of a question only where the caller wants one (%s)', async schemaVariant => {
    const budget = { startedAt: 0, hardDeadline: 60_000, watchdogLimit: 60_000, safetyBuffer: 0 };
    const ask = async (questionParts?: number) => {
      await runStructuredReasoning({} as never, 'gpt-6.1-sol', 'synthetic prompt', budget, 500, { schemaVariant, ...(questionParts === undefined ? {} : { questionParts }) });
      return runStructuredReasoningGenericMock.mock.calls.at(-1)![1] as { schema: { name: string; strict: boolean; schema: { required: string[]; properties: Record<string, any> } }; validate: (value: unknown) => boolean };
    };
    const reply = { response_mode: 'answer', achievable_subtasks: [], blocked_subtasks: [], user_visible_caveats: [], claim_tags: [], final_answer: 'ok',
      ...(schemaVariant === 'full' ? { reasoning_steps: [], assumptions: [], constraints: [], tradeoffs: [], alternatives_considered: [], chosen_path_justification: '' } : {}) };
    const [plain, two] = [await ask(), await ask(2)];
    expect(await ask(0)).toMatchObject({ schema: plain.schema });
    expect(Object.keys(plain.schema.schema.properties)).not.toContain('question_parts');
    expect(plain.validate(reply)).toBe(true);
    // The quotations are written first. The name stays, because other checks admit this format by it.
    expect(two.schema).toMatchObject({ name: plain.schema.name, strict: true });
    expect(two.schema.schema.required).toEqual(['question_parts', ...plain.schema.schema.required]);
    expect(Object.keys(two.schema.schema.properties)[0]).toBe('question_parts');
    expect(two.schema.schema.properties.question_parts).toMatchObject({ additionalProperties: false, required: ['part_1', 'part_2'] });
    const reading = { quotes: ['It costs 40 shells.'], answered: 'fully' };
    expect(two.validate({ ...reply, question_parts: { part_1: reading, part_2: { quotes: [], answered: 'not_stated' } } })).toBe(true);
    for (const question_parts of [undefined, {}, { part_1: reading }, { part_1: reading, part_2: { quotes: 'It costs 40 shells.', answered: 'fully' } }, { part_1: reading, part_2: { quotes: [], answered: 'maybe' } }, { part_1: reading, part_2: { quotes: [4], answered: 'fully' } }])
      expect(two.validate({ ...reply, question_parts })).toBe(false);
  });

  it.each(['gpt-6-luna', 'gpt-5', 'ft:gpt-4.1:synthetic:authority'])(
    'rejects caller-selected structured reasoning model %s before generic transport', async model => {
      await expect(runStructuredReasoning({} as never, model, 'Synthetic prompt',
        { startedAt: 0, hardDeadline: 60_000, watchdogLimit: 60_000, safetyBuffer: 0 }))
        .rejects.toMatchObject({ code: 'MODEL_OVERRIDE_CONFLICT' });
      expect(runStructuredReasoningGenericMock).not.toHaveBeenCalled();
    }
  );
});

describe('preview reasoning chaos hook', () => {
  beforeEach(() => {
    runStructuredReasoningGenericMock.mockReset();
  });

  it('injects a one-shot timeout-shaped failure without rewriting it into a budget abort', async () => {
    runStructuredReasoningGenericMock.mockImplementation(async (_client: unknown, options: Record<string, unknown>) => {
      const beforeCall = options.beforeCall as ((signal: AbortSignal) => Promise<void>) | undefined;
      if (beforeCall) {
        await beforeCall(new AbortController().signal);
      }
      return {
        response_mode: 'answer',
        achievable_subtasks: [],
        blocked_subtasks: [],
        user_visible_caveats: [],
        claim_tags: [],
        final_answer: 'ok'
      };
    });

    await expect(runStructuredReasoning(
      {} as never,
      'gpt-6.1-sol',
      'test prompt',
      { startedAt: 0, hardDeadline: 60_000, watchdogLimit: 60_000, safetyBuffer: 0 },
      5_000,
      {
        schemaVariant: 'compact',
        previewChaosHook: {
          kind: 'reasoning_timeout_once',
          hookId: 'preview-chaos-test-timeout',
          delayBeforeCallMs: 1,
          timeoutMs: 75
        }
      }
    )).rejects.toThrow('Structured reasoning timed out after 75ms');

    expect(runStructuredReasoningGenericMock).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        timeoutMs: 5_000,
        beforeCall: expect.any(Function)
      })
    );
  });

  it('consumes the timeout chaos token so retries fall back to normal execution', async () => {
    runStructuredReasoningGenericMock.mockImplementation(async (_client: unknown, options: Record<string, unknown>) => {
      const beforeCall = options.beforeCall as ((signal: AbortSignal) => Promise<void>) | undefined;
      if (beforeCall) {
        await beforeCall(new AbortController().signal);
      }
      return {
        response_mode: 'answer',
        achievable_subtasks: [],
        blocked_subtasks: [],
        user_visible_caveats: [],
        claim_tags: [],
        final_answer: 'ok'
      };
    });

    const previewChaosHook = {
      kind: 'reasoning_timeout_once' as const,
      hookId: 'preview-chaos-test-retry',
      delayBeforeCallMs: 1,
      timeoutMs: 50
    };

    await expect(runStructuredReasoning(
      {} as never,
      'gpt-6.1-sol',
      'test prompt',
      { startedAt: 0, hardDeadline: 60_000, watchdogLimit: 60_000, safetyBuffer: 0 },
      5_000,
      {
        schemaVariant: 'compact',
        previewChaosHook
      }
    )).rejects.toThrow('Structured reasoning timed out after 50ms');

    const recovered = await runStructuredReasoning(
      {} as never,
      'gpt-6.1-sol',
      'test prompt',
      { startedAt: 0, hardDeadline: 60_000, watchdogLimit: 60_000, safetyBuffer: 0 },
      5_000,
      {
        schemaVariant: 'compact',
        previewChaosHook
      }
    );

    expect(recovered).toEqual({
      response_mode: 'answer',
      achievable_subtasks: [],
      blocked_subtasks: [],
      user_visible_caveats: [],
      claim_tags: [],
      final_answer: 'ok'
    });
    expect(runStructuredReasoningGenericMock).toHaveBeenNthCalledWith(
      2,
      expect.anything(),
      expect.objectContaining({
        timeoutMs: 5_000
      })
    );
    const secondCallOptions = runStructuredReasoningGenericMock.mock.calls[1]?.[1] as Record<string, unknown>;
    expect(secondCallOptions.beforeCall).toBeUndefined();
  });
});
