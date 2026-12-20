import { describe, expect, it, jest } from '@jest/globals';
import { createGamingEvidenceJudge, type GamingEvidenceJudgeCompletion } from '../src/services/gamingEvidenceJudgeTransport.js';
import { GAMING_EVIDENCE_JUDGE_LIMITS } from '../src/shared/gaming/gamingEvidenceJudgeCore.js';

const request = { game: 'Brackwater Signal', question: 'How do I refuel the ferry?',
  passage: 'To refuel the ferry, bring two fuel drums to the pier pump and hold the lever.' };

describe('the evidence judge transport', () => {
  it('sends the strict schema once per passage and parses the reply', async () => {
    const complete = jest.fn<GamingEvidenceJudgeCompletion>(async () => JSON.stringify({ verdict: 'yes', reliedSentence: request.passage }));
    const judge = createGamingEvidenceJudge({ id: 'fake', complete, timeoutMs: 1_000 });
    await expect(judge.judge([request])).resolves.toEqual([{ verdict: 'yes', reliedSentence: request.passage }]);
    expect(complete).toHaveBeenCalledTimes(1);
    expect(complete.mock.calls[0][0]).toMatchObject({ maxOutputTokens: 400, schema: { required: ['verdict', 'reliedSentence'] } });
  });

  it('turns a failed completion into a no without retrying', async () => {
    const complete = jest.fn<GamingEvidenceJudgeCompletion>(async () => { throw new Error('provider unavailable'); });
    const judge = createGamingEvidenceJudge({ id: 'fake', complete, timeoutMs: 1_000 });
    await expect(judge.judge([request])).resolves.toEqual([{ verdict: 'no', reliedSentence: null, rejection: 'JUDGE_UNAVAILABLE' }]);
    expect(complete).toHaveBeenCalledTimes(1);
  });

  it('stops waiting at the timeout even when the completion ignores its signal', async () => {
    const complete: GamingEvidenceJudgeCompletion = () => new Promise(() => undefined);
    const judge = createGamingEvidenceJudge({ id: 'fake', complete, timeoutMs: 20 });
    await expect(judge.judge([request])).resolves.toEqual([{ verdict: 'no', reliedSentence: null, rejection: 'JUDGE_UNAVAILABLE' }]);
  });

  it('refuses an oversized passage or batch without calling the model', async () => {
    const complete = jest.fn<GamingEvidenceJudgeCompletion>(async () => '{}');
    const judge = createGamingEvidenceJudge({ id: 'fake', complete, timeoutMs: 1_000 });
    await expect(judge.judge([{ ...request, passage: 'x'.repeat(GAMING_EVIDENCE_JUDGE_LIMITS.passageChars + 1) }]))
      .resolves.toEqual([{ verdict: 'no', reliedSentence: null, rejection: 'REQUEST_TOO_LARGE' }]);
    const batch = Array.from({ length: GAMING_EVIDENCE_JUDGE_LIMITS.items + 1 }, () => request);
    expect((await judge.judge(batch)).every(outcome => outcome.rejection === 'REQUEST_TOO_LARGE')).toBe(true);
    expect(complete).not.toHaveBeenCalled();
  });

  it('does not call the model after the caller cancels', async () => {
    const complete = jest.fn<GamingEvidenceJudgeCompletion>(async () => JSON.stringify({ verdict: 'yes', reliedSentence: request.passage }));
    const judge = createGamingEvidenceJudge({ id: 'fake', complete, timeoutMs: 1_000 });
    const controller = new AbortController(); controller.abort();
    await expect(judge.judge([request], controller.signal)).resolves.toEqual([{ verdict: 'no', reliedSentence: null, rejection: 'JUDGE_UNAVAILABLE' }]);
    expect(complete).not.toHaveBeenCalled();
  });

  it('rejects an unbounded timeout', () => {
    expect(() => createGamingEvidenceJudge({ id: 'fake', complete: async () => '', timeoutMs: 0 })).toThrow('between 1 and 60000');
  });
});
