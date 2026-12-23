import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { createAbortError, runWithRequestAbortContext } from '@arcanos/runtime';
import { WorkerAiCallBudgetDependencyError, WorkerAiCallBudgetPausedError } from '../src/core/adapters/openai.adapter.js';
import { logger } from '../src/platform/logging/structuredLogging.js';
import { requestGamingJudge } from '../src/services/gamingJudgeProvider.js';

// Mock only the SDK boundary. Exercise role selection, request conversion,
// strict completion handling and cancellation in the production adapter.
const create = jest.fn<(payload: Record<string, unknown>, options: { signal: AbortSignal; timeout: number }) => Promise<unknown>>();
const client = { responses: { create } } as never;
const input = {
  instructions: 'Evaluate the supplied statements.',
  data: '{"source":"synthetic-private-evidence"}',
  schema: { type: 'object', properties: { verdict: { type: 'string' } }, required: ['verdict'], additionalProperties: false },
  format: 'gaming_semantic_evidence_v3',
  maxOutputTokens: 2_048,
  timeoutMs: 1_500
};
const message = (text: string, phase = 'final_answer') => ({
  type: 'message', role: 'assistant', status: 'completed', phase, content: [{ type: 'output_text', text, annotations: [] }]
});
const finalText = '{"verdict":"reviewed"}';
const completed = { id: 'synthetic-response', model: 'gpt-6-luna', status: 'completed', output: [message(finalText)] };

describe('Gaming evidence judge provider', () => {
  beforeEach(() => {
    create.mockReset();
    jest.spyOn(logger, 'info').mockImplementation(() => undefined);
  });
  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  it('uses one stateless audit call with the supplied strict schema and format name, and no recovery tools', async () => {
    create.mockResolvedValue(completed);
    await expect(requestGamingJudge(client, input)).resolves.toEqual({ verdict: 'reviewed' });
    expect(create).toHaveBeenCalledTimes(1);
    const [payload, options] = create.mock.calls[0];
    expect(payload).toMatchObject({
      model: 'gpt-6-luna', store: false, max_output_tokens: 2_048, reasoning: { effort: 'none' },
      text: { format: { type: 'json_schema', name: 'gaming_semantic_evidence_v3', strict: true, schema: input.schema } },
      input: expect.arrayContaining([
        expect.objectContaining({ role: 'developer', content: [expect.objectContaining({ text: input.instructions })] }),
        expect.objectContaining({ role: 'user', content: [expect.objectContaining({ text: input.data })] })
      ])
    });
    for (const field of ['tools', 'tool_choice', 'previous_response_id', 'conversation']) expect(payload[field]).toBeUndefined();
    expect(options).toMatchObject({ timeout: input.timeoutMs, maxRetries: 0, signal: expect.any(AbortSignal) });
    // The contract owns its format name and the size of its reply. The provider adds none of its own.
    await requestGamingJudge(client, { ...input, format: 'synthetic_contract_v2', maxOutputTokens: 900 });
    expect(create.mock.calls[1][0]).toMatchObject({ max_output_tokens: 900, text: { format: { type: 'json_schema', name: 'synthetic_contract_v2', strict: true } } });
    expect(JSON.stringify(create.mock.calls[1][0])).not.toContain('gaming_semantic_evidence_v3');
  });

  it('takes its model from the shared audit role and from no variable of its own', async () => {
    const saved = [process.env.CLEAR_AUDIT_MODEL, process.env.CLEAR_AUDIT_ESCALATION_MODEL];
    Object.assign(process.env, { CLEAR_AUDIT_MODEL: 'gpt-5.1', CLEAR_AUDIT_ESCALATION_MODEL: 'gpt-4.1' });
    try {
      create.mockResolvedValue(completed);
      await expect(requestGamingJudge(client, input)).resolves.toEqual({ verdict: 'reviewed' });
      expect(create.mock.calls[0][0]).toMatchObject({ model: 'gpt-6-luna' });
    } finally {
      for (const [index, name] of ['CLEAR_AUDIT_MODEL', 'CLEAR_AUDIT_ESCALATION_MODEL'].entries()) {
        if (saved[index] === undefined) delete process.env[name]; else process.env[name] = saved[index];
      }
    }
  });

  it('reads only the final answer when the SDK also aggregates commentary', async () => {
    const draft = '{"verdict":"draft"}';
    create.mockResolvedValue({ ...completed, output: [message(draft, 'commentary'), message(finalText)],
      output_text: draft + finalText });
    await expect(requestGamingJudge(client, input)).resolves.toEqual({ verdict: 'reviewed' });
  });

  it.each([
    ['wrong model', { model: 'gpt-6.1-sol' }],
    ['incomplete', { status: 'incomplete' }],
    ['truncated', { incomplete_details: { reason: 'max_output_tokens' } }],
    ['missing terminal status', { status: undefined }],
    ['failed', { status: 'failed' }],
    ['cancelled', { status: 'cancelled' }],
    ['queued', { status: 'queued' }],
    ['unknown status', { status: 'synthetic-private-status' }],
    ['unfinished message', { output: [{ ...message(finalText), status: 'in_progress' }] }],
    ['refusal', { output: [message(finalText), { ...message(''), content: [{ type: 'refusal', refusal: 'private refusal' }] }] }],
    ['tool output', { output: [message(finalText), { type: 'web_search_call', status: 'completed' }] }],
    ['commentary only', { output: [message(finalText, 'commentary')], output_text: finalText }],
    ['malformed JSON', { output: [message('synthetic-private-invalid')] }],
    ['multiple objects', { output: [message(finalText + finalText)] }],
    ['non-object JSON', { output: [message('[]')] }],
    ['empty', { output: [] }]
  ] as const)('withholds %s without retry, fallback or raw diagnostic content', async (_kind, override) => {
    create.mockResolvedValue({ ...completed, ...override });
    const unavailable = jest.fn();
    await expect(requestGamingJudge(client, input, unavailable)).resolves.toBeUndefined();
    expect(create).toHaveBeenCalledTimes(1);
    expect(unavailable).toHaveBeenCalledTimes(1);
    expect(unavailable).toHaveBeenCalledWith(expect.stringMatching(/^(invalid_response|provider_error)$/u));
    expect(JSON.stringify(jest.mocked(logger.info).mock.calls)).not.toMatch(/synthetic-private|private refusal|verdict/u);
    // One good reply keeps the shared circuit breaker closed for the next case.
    create.mockReset().mockResolvedValue(completed);
    await requestGamingJudge(client, input);
  });

  it.each([0, -1, Number.NaN])('does not dispatch with an unusable timeout %s', async timeoutMs => {
    const unavailable = jest.fn();
    await expect(requestGamingJudge(client, { ...input, timeoutMs }, unavailable)).resolves.toBeUndefined();
    expect(create).not.toHaveBeenCalled();
    expect(unavailable).toHaveBeenCalledWith('no_budget');
  });

  it('clamps to a shorter ambient deadline and aborts an unresponsive provider once', async () => {
    jest.useFakeTimers({ now: 1_000 });
    const controller = new AbortController();
    create.mockImplementation(() => new Promise(() => {}));
    const pending = runWithRequestAbortContext({ controller, signal: controller.signal, deadlineAt: 1_050, timeoutMs: 50 },
      () => requestGamingJudge(client, input));
    await jest.advanceTimersByTimeAsync(50);
    await expect(pending).resolves.toBeUndefined();
    expect(create).toHaveBeenCalledTimes(1);
    expect(create.mock.calls[0][1]).toMatchObject({ timeout: 50, maxRetries: 0, signal: { aborted: true } });
  });

  it.each(['parent', 'caller'])('propagates %s cancellation even with both signals present', async which => {
    const parent = new AbortController();
    const caller = new AbortController();
    let ready!: (signal: AbortSignal) => void;
    const dispatched = new Promise<AbortSignal>(resolve => { ready = resolve; });
    create.mockImplementation((_payload, options) => new Promise(() => { ready(options.signal); }));
    const pending = runWithRequestAbortContext({
      controller: parent, signal: parent.signal, deadlineAt: Date.now() + 5_000, timeoutMs: 5_000
    }, () => requestGamingJudge(client, { ...input, signal: caller.signal }));
    const transport = await dispatched;
    (which === 'parent' ? parent : caller).abort(createAbortError());
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
    expect(transport.aborted).toBe(true);
    expect(create).toHaveBeenCalledTimes(1);
  });

  it('does not dispatch a cancelled request', async () => {
    await expect(requestGamingJudge(client, { ...input, signal: AbortSignal.abort() })).rejects.toMatchObject({ name: 'AbortError' });
    expect(create).not.toHaveBeenCalled();
  });

  it.each([new WorkerAiCallBudgetPausedError(null), new WorkerAiCallBudgetDependencyError()])(
    'propagates worker budget control flow (%#)', async error => {
      create.mockRejectedValue(error);
      await expect(requestGamingJudge(client, input)).rejects.toBe(error);
      expect(create).toHaveBeenCalledTimes(1);
    });

  it('withholds provider errors without retaining error contents', async () => {
    create.mockRejectedValue(new Error('synthetic-private-provider-message'));
    await expect(requestGamingJudge(client, input)).resolves.toBeUndefined();
    expect(create).toHaveBeenCalledTimes(1);
    expect(logger.info).toHaveBeenCalledWith('gaming.evidence_judge.unavailable', expect.objectContaining({ reason: 'provider_error' }));
    expect(JSON.stringify(jest.mocked(logger.info).mock.calls)).not.toContain('synthetic-private');
  });
});
