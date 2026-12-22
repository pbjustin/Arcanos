import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { runClearAudit } from '../src/core/audit/runClearAudit.js';
import { createRuntimeBudgetWithLimit } from '../src/platform/resilience/runtimeBudget.js';
import type { ReasoningLedger } from '../src/core/logic/trinityTypes.js';

const routineModel = 'gpt-6-luna';
const escalationModel = 'gpt-6.1-sol';
const previousRoutineModel = process.env.CLEAR_AUDIT_MODEL;
const previousEscalationModel = process.env.CLEAR_AUDIT_ESCALATION_MODEL;
const ledger: ReasoningLedger = { steps: ['Use synthetic supplied facts'], assumptions: [], constraints: [], tradeoffs: [], alternatives: [],
  justification: 'The supplied facts support the synthetic answer.', responseMode: 'answer', achievableSubtasks: ['answer'],
  blockedSubtasks: [], userVisibleCaveats: [], evidenceTags: [] };
const scores = { clarity: 4, leverage: 4, efficiency: 4, alignment: 4, resilience: 4, overall: 4 };
const responsesCreate = jest.fn();
const client = { responses: { create: responsesCreate } } as never;
const response = (model: string, body: unknown) => ({ id: 'synthetic-audit-response', model, status: 'completed',
  output_text: JSON.stringify(body), output: [], usage: { input_tokens: 200, output_tokens: 150, total_tokens: 350 } });
const lanes = [['routine', routineModel], ['escalation', escalationModel]] as const;

function expectSingleBoundedRequest(model: string): void {
  expect(responsesCreate).toHaveBeenCalledTimes(1);
  const [payload, options] = responsesCreate.mock.calls[0] as [Record<string, unknown>, Record<string, unknown>];
  expect(payload).toMatchObject({ model, max_output_tokens: 1_024 });
  expect(payload.reasoning).toEqual({ effort: model === routineModel ? 'none' : 'low' });
  for (const field of ['tools', 'frequency_penalty', 'presence_penalty', 'max_tokens', 'max_completion_tokens']) {
    expect(payload[field]).toBeUndefined();
  }
  if (model === routineModel) {
    expect(payload).toMatchObject({ temperature: 0.7, top_p: 1 });
  } else {
    expect(payload.temperature).toBeUndefined();
    expect(payload.top_p).toBeUndefined();
  }
  expect(options.signal).toBeInstanceOf(AbortSignal);
}

describe('CLEAR lane routing through the actual Responses conversion and validators', () => {
  beforeAll(() => {
    process.env.CLEAR_AUDIT_MODEL = routineModel;
    process.env.CLEAR_AUDIT_ESCALATION_MODEL = escalationModel;
  });
  afterAll(() => {
    if (previousRoutineModel === undefined) delete process.env.CLEAR_AUDIT_MODEL;
    else process.env.CLEAR_AUDIT_MODEL = previousRoutineModel;
    if (previousEscalationModel === undefined) delete process.env.CLEAR_AUDIT_ESCALATION_MODEL;
    else process.env.CLEAR_AUDIT_ESCALATION_MODEL = previousEscalationModel;
  });
  beforeEach(() => responsesCreate.mockReset());
  afterEach(() => jest.useRealTimers());

  it.each(lanes)('sends general %s audit to %s with the existing output cap and deadline', async (lane, model) => {
    responsesCreate.mockResolvedValue(response(model, scores));
    expect(await runClearAudit(client, ledger, createRuntimeBudgetWithLimit(10_000, 0), undefined, lane)).toEqual(scores);
    expectSingleBoundedRequest(model);
  });

  it.each(lanes)('aborts an actual pending general %s audit at the remaining runtime deadline', async (lane, model) => {
    jest.useFakeTimers();
    responsesCreate.mockImplementation((_payload: unknown, options: { signal: AbortSignal }) => new Promise((_resolve, reject) => {
      options.signal.addEventListener('abort', () => reject(options.signal.reason), { once: true });
    }));
    const result = runClearAudit(client, ledger, createRuntimeBudgetWithLimit(45, 0), undefined, lane);
    await jest.advanceTimersByTimeAsync(44);
    const options = responsesCreate.mock.calls[0][1] as { signal: AbortSignal };
    expect(options.signal.aborted).toBe(false);
    await jest.advanceTimersByTimeAsync(1);
    expect(await result).toEqual({ clarity: 0, leverage: 0, efficiency: 0, alignment: 0, resilience: 0, overall: 0 });
    expect(options.signal.aborted).toBe(true);
    expectSingleBoundedRequest(model);
  });

  it('ignores legacy module-local audit selectors', async () => {
    process.env.CLEAR_AUDIT_MODEL = 'gpt-5.1';
    process.env.CLEAR_AUDIT_ESCALATION_MODEL = 'gpt-4.1';
    try {
      responsesCreate.mockResolvedValue(response(routineModel, scores));
      expect(await runClearAudit(client, ledger)).toEqual(scores);
      expectSingleBoundedRequest(routineModel);
    } finally {
      process.env.CLEAR_AUDIT_MODEL = routineModel;
      process.env.CLEAR_AUDIT_ESCALATION_MODEL = escalationModel;
    }
  });

  it.each(lanes)('keeps %s provider failures bounded without automatic audit escalation', async (lane, model) => {
    responsesCreate.mockRejectedValue(new Error('Synthetic provider unavailable'));
    expect(await runClearAudit(client, ledger, createRuntimeBudgetWithLimit(10_000, 0), undefined, lane))
      .toEqual({ clarity: 0, leverage: 0, efficiency: 0, alignment: 0, resilience: 0, overall: 0 });
    expectSingleBoundedRequest(model);
  });
});
