import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { readRuntimeEnv, writeRuntimeEnv, unsetRuntimeEnv } from '../src/platform/runtime/env.js';
import { logger } from '../src/platform/logging/structuredLogging.js';
import { GAMING_UNVERIFIED_GUIDE_WARNING } from '../src/shared/gaming/gamingFreshnessDisposition.js';
import { GAMING_PRESENTED_ANSWER, type GamingPresentedAnswerCarrier } from '../src/shared/gaming/gamingPresentedAnswerBinding.js';
import type { GamingStoredKnowledgeContext } from '../src/shared/gaming/gamingStoredEvidenceCore.js';

const generate = jest.fn<(...args: unknown[]) => Promise<unknown>>();
const review = jest.fn<(...args: unknown[]) => Promise<unknown>>();
jest.unstable_mockModule('@core/logic/trinityWritingPipeline.js', () => ({ runTrinityWritingPipeline: generate }));
jest.unstable_mockModule('@services/gamingJudgeProvider.js', () => ({ requestGamingJudge: review }));
const { runGameplayPipeline } = await import('../src/services/gamingPipeline.js');
const { gamingJudgeGenerationContext } = await import('../src/services/gamingEvidenceJudge.js');
const { gamingJudgeSpan } = await import('../src/shared/gaming/gamingJudgeEvidence.js');

const flag = 'ARCANOS_GAMING_EVIDENCE_JUDGE';
const original = readRuntimeEnv(flag);
const game = 'Meridian Reef';
const question = 'Which strategy should I use to open the floodgate?';
const paragraph = 'Meridian Reef guide. Rotate the brass wheel to raise the floodgate.';
const condition = 'The wheel can turn only after both warning lights go dark.';
const article = paragraph + '\n' + condition;
const answer = 'Wait for both lights to go out before you crank the brass wheel to lift the floodgate.';
const fetchTime = '2026-12-18T00:00:00.000Z';
const url = 'https://example.org/meridian-reef/floodgate';
function knowledge(): GamingStoredKnowledgeContext {
  const result: GamingStoredKnowledgeContext = { context: '[Source 1]\n' + paragraph,
    sources: [{ sourceId: 'reef', game, url, sourceType: 'guide', fetchedAt: fetchTime, snippet: paragraph }],
    evidence: [{ text: paragraph, sourceId: 'reef', publicUrl: url, revisionId: 'first', recordId: 'r1', recordType: 'guide',
      lexicalScore: 1, combinedScore: 1, provenance: { fetchedAt: fetchTime } }] };
  const chunk = result.evidence![0];
  chunk.judgeSpan = gamingJudgeSpan(chunk, article, { prompt: question, game, mode: 'build' });
  return result;
}
function run(mode: 'build' | 'meta', selected = knowledge()) {
  return runGameplayPipeline({ prompt: question, game, mode, guideUrls: [], auditEnabled: false },
    { knowledge: selected, current: false, advisoryFreshnessAllowed: true, qualification: GAMING_UNVERIFIED_GUIDE_WARNING },
    { client: {} as never, skipStoredRetrieval: true });
}
const completed = (result: string) => ({
  result, gamingPresentationPolicy: 'gaming-clear-presentation/v1', activeModel: 'fixture', fallbackFlag: false, dryRun: false,
  meta: { provider: { finishReason: 'stop', responseStatus: 'completed' } }
});

describe('judged recommendation delivery', () => {
  beforeEach(() => {
    writeRuntimeEnv(flag, 'required');
    generate.mockResolvedValue(completed(answer + ' [1]'));
    review.mockImplementation(async (_, request) => {
      const data = JSON.parse((request as {data: string}).data);
      return { binding: data.binding, answersRequest: true, preservesRequirements: true,
        claims: [{ block: 1, text: answer, status: 'SUPPORTED', support: [{ passage: data.passages[0].id, quote: article }] }] };
    });
  });
  afterEach(() => {
    original === undefined ? unsetRuntimeEnv(flag) : writeRuntimeEnv(flag, original);
    generate.mockReset();
    review.mockReset();
    jest.restoreAllMocks();
  });

  it.each(['build', 'meta'] as const)('gives %s generation and verification the same condition and keeps the visible warning', async mode => {
    const result = await run(mode);
    expect(generate).toHaveBeenCalledWith(expect.objectContaining({ input: expect.objectContaining({
      prompt: expect.stringContaining(condition)
    }) }));
    expect(review).toHaveBeenCalledTimes(1);
    expect(result.data.response).toBe(GAMING_UNVERIFIED_GUIDE_WARNING + '\n\n' + answer + ' [1]');
    expect((result.data as GamingPresentedAnswerCarrier)[GAMING_PRESENTED_ANSWER]?.factualIntegrity).toBe('semantic_evidence_v1');
    expect(JSON.stringify(result.data)).not.toContain('judgeProof');
  });

  it('never truncates a governing condition or substitutes a source snippet', async () => {
    const selected = knowledge();
    expect(gamingJudgeGenerationContext(selected, paragraph.length)).toBeUndefined();
    selected.evidence![0].judgeSpan = null;
    const result = await run('build', selected);
    expect(result.data.fallbackReason).toBeDefined();
    expect(generate).not.toHaveBeenCalled();
    expect(review).not.toHaveBeenCalled();
  });

  it('reports the decisive failure without logging the claim, quote or binding', async () => {
    const info = jest.spyOn(logger, 'info').mockImplementation(() => undefined);
    review.mockImplementationOnce(async (_, request) => {
      const { binding, passages } = JSON.parse((request as { data: string }).data);
      return { binding, answersRequest: true, preservesRequirements: true,
        claims: [{ block: 1, text: answer, status: 'SUPPORTED', support: [{ passage: passages[0].id, quote: 'private-false-quote' }] }] };
    });
    const result = await run('build');
    expect(result.data.fallbackReason).toBeDefined();
    expect(review).toHaveBeenCalledTimes(1);
    const completed = info.mock.calls.filter(([event]) => event === 'gaming.evidence_judge.completed');
    expect(completed).toEqual([['gaming.evidence_judge.completed', expect.objectContaining({
      status: 'EVIDENCE_BINDING', reason: 'QUOTE_MISMATCH', claim: 1
    })]]);
    const { binding } = JSON.parse((review.mock.calls[0][1] as { data: string }).data);
    for (const value of [binding, answer, 'private-false-quote']) expect(JSON.stringify(completed)).not.toContain(value);
  });

  it.each(['[2]', '[1](https://unrelated.example/)', 'This works on the latest patch. [1]'])(
    'keeps deterministic attribution and applicability vetoes before review (%s)', async suffix => {
      generate.mockResolvedValue(completed(answer + ' ' + suffix));
      const result = await run('meta');
      expect(result.data.fallbackReason).toBeDefined();
      expect(review).not.toHaveBeenCalled();
    });
});
