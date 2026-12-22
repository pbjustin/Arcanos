import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { readRuntimeEnv, writeRuntimeEnv, unsetRuntimeEnv } from '../src/platform/runtime/env.js';
import { logger } from '../src/platform/logging/structuredLogging.js';
import { TrinityStructuredOutputError } from '../src/core/logic/trinityStructuredOutput.js';
import { createDefaultTrinityReasoningHonesty } from '../src/core/logic/trinityHonesty.js';
import { GAMING_UNVERIFIED_GUIDE_WARNING } from '../src/shared/gaming/gamingFreshnessDisposition.js';
import { GAMING_PRESENTED_ANSWER, GAMING_UNSTATED_PARTS, type GamingPresentedAnswerCarrier,
  type GamingUnstatedPartsCarrier } from '../src/shared/gaming/gamingPresentedAnswerBinding.js';
import type { GamingStoredKnowledgeContext } from '../src/shared/gaming/gamingStoredEvidenceCore.js';
import { deliverDraftedGamingAnswer } from './testUtils/gamingEvidenceSelectionModel.js';
import { SEMANTIC_JUDGE_FORMAT, approveEverything, isControlStatement, judgeAuthoredReading,
  readOfferedSemanticReview } from './testUtils/gamingSemanticJudgeModel.js';
import type { AuthoredReading, AuthoredStatement } from './testUtils/gamingSemanticJudgeModel.js';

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
/** The same facts with none of the question's words: evidence that misses only the wording measure. */
const reworded = 'Meridian Reef guide. Rotate the brass wheel once both warning lamps go dark, and the sluice barrier rises.';
const rewordedAnswer = 'Turn the brass wheel after both lamps go dark and the barrier lifts.';
const fetchTime = '2026-12-18T00:00:00.000Z';
const url = 'https://example.org/meridian-reef/floodgate';
type Mode = 'guide' | 'build' | 'meta';
/** How a careful reader judges each answer against its evidence. */
const statement: AuthoredStatement = { says: 'crank the brass wheel to lift the floodgate',
  evidence: ['Rotate the brass wheel to raise the floodgate', 'only after both warning lights go dark'],
  conditions: ['only after both warning lights go dark'] };
const rewordedStatement: AuthoredStatement = { says: 'Turn the brass wheel after both lamps go dark',
  evidence: ['Rotate the brass wheel once both warning lamps go dark'] };
const read = (...statements: AuthoredStatement[]): AuthoredReading => ({ statements, request: [{ text: question, status: 'ANSWERED' }] });

function knowledge(text = paragraph, whole: string | null = article): GamingStoredKnowledgeContext {
  const result: GamingStoredKnowledgeContext = { context: '[Source 1]\n' + text,
    sources: [{ sourceId: 'reef', game, url, sourceType: 'guide', fetchedAt: fetchTime, snippet: text }],
    evidence: [{ text, sourceId: 'reef', publicUrl: url, revisionId: 'first', recordId: 'r1', recordType: 'guide',
      lexicalScore: 1, combinedScore: 1, provenance: { fetchedAt: fetchTime } }] };
  const chunk = result.evidence![0];
  if (whole) chunk.judgeSpan = gamingJudgeSpan(chunk, whole, { prompt: question, game, mode: 'build' });
  return result;
}
function run(mode: Mode, selected = knowledge(), routed: { semanticLane?: boolean } = {}, prompt = question) {
  return runGameplayPipeline({ prompt, game, mode, guideUrls: [], auditEnabled: false },
    { knowledge: selected, current: false, advisoryFreshnessAllowed: true, qualification: GAMING_UNVERIFIED_GUIDE_WARNING, ...routed },
    { client: {} as never, skipStoredRetrieval: true });
}
const completed = (result: string) => ({
  result, gamingPresentationPolicy: 'gaming-clear-presentation/v1', activeModel: 'fixture', fallbackFlag: false, dryRun: false,
  meta: { provider: { finishReason: 'stop', responseStatus: 'completed' } }
});
/** What the reviewer was shown in one request. */
const offered = (request: unknown) => readOfferedSemanticReview((request as { data: string }).data);
const presented = (result: { data: object }) => (result.data as GamingPresentedAnswerCarrier)[GAMING_PRESENTED_ANSWER];
/** The options the pipeline gave its one Trinity run. */
interface RunOptions {
  gamingEvidenceReview?: boolean;
  gamingProseCitations?: { render(candidate: string): string };
  gamingEvidenceClaims?: { sourceCatalog: string; render(candidate: string): string };
  gamingGameplaySelection?: { sourceCatalog: string; render(candidate: string): string };
}
const optionsOf = (request: unknown) => (request as { context: { runOptions: RunOptions } }).context.runOptions;
/** An instruction the closed execution renderer prints as the page states it. */
const sidestepQuestion = 'How do I perform a moon sidestep?';
const sidestep = 'To perform a moon sidestep, block a strike then immediately dodge left.';
/** What Trinity returns for a run: the server's own rendering where a closed selection is offered, otherwise the draft. */
async function writer(request: unknown) {
  const options = optionsOf(request);
  if (options.gamingGameplaySelection) {
    const { facts } = JSON.parse(options.gamingGameplaySelection.sourceCatalog) as { facts: Array<{ id: string }> };
    return completed(options.gamingGameplaySelection.render(JSON.stringify({ claims: facts.map(fact => fact.id) })));
  }
  return completed(deliverDraftedGamingAnswer(options, options.gamingEvidenceClaims ? paragraph + ' [1]' : answer + ' [1]'));
}
/** Accepted evidence the reviewer cannot be shown whole. */
function unreviewable() {
  const partial = knowledge();
  partial.evidence![0].judgeSpan = null;
  return partial;
}
const logged = (info: { mock: { calls: unknown[][] } }, event: string) => info.mock.calls.filter(([name]) => name === event);

describe('judged recommendation delivery', () => {
  beforeEach(() => {
    writeRuntimeEnv(flag, 'required');
    generate.mockResolvedValue(completed(answer + ' [1]'));
    review.mockImplementation(async (_, request) => judgeAuthoredReading(offered(request), read(statement, rewordedStatement)));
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
    const request = review.mock.calls[0][1] as { format: string };
    expect(request.format).toBe(SEMANTIC_JUDGE_FORMAT);
    const shown = offered(request);
    expect(shown.passages.map(passage => [passage.source, passage.lines.map(([, line]) => line)])).toEqual(
      [[1, ['Meridian Reef guide.', 'Rotate the brass wheel to raise the floodgate.', condition]]]);
    expect(shown.blocks.map(block => [block.sources, block.units.map(([, unit]) => unit).filter(unit => !isControlStatement(unit))]))
      .toEqual([[[1], [answer]]]);
    expect(result.data.response).toBe(GAMING_UNVERIFIED_GUIDE_WARNING + '\n\n' + answer + ' [1]');
    expect(presented(result)?.factualIntegrity).toBe('semantic_evidence_v1');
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

  it('reports the decisive failure without logging the statement, the forged reference or the binding', async () => {
    const info = jest.spyOn(logger, 'info').mockImplementation(() => undefined);
    review.mockImplementationOnce(async (_, request) => {
      const verdict = judgeAuthoredReading(offered(request), read(statement));
      // The contract holds no quotation to falsify. Its equivalent is a line the reviewer was never shown.
      return { ...verdict, units: verdict.units.map(row => row.verdict === 'SUPPORTED' ? { ...row, evidence: ['private-false-line'] } : row) };
    });
    const result = await run('build');
    expect(result.data.fallbackReason).toBeDefined();
    expect(result.data.response).not.toContain(answer);
    expect(presented(result)).toBeUndefined();
    expect(review).toHaveBeenCalledTimes(1);
    const events = logged(info, 'gaming.evidence_judge.completed');
    expect(events).toEqual([['gaming.evidence_judge.completed', expect.objectContaining({
      status: 'EVIDENCE_BINDING', reason: 'UNKNOWN_EVIDENCE', unit: 1, supportPending: false
    })]]);
    const { binding } = offered(review.mock.calls[0][1]);
    for (const value of [binding, answer, 'private-false-line']) expect(JSON.stringify(events)).not.toContain(value);
    for (const value of [binding, 'private-false-line']) expect(JSON.stringify(info.mock.calls)).not.toContain(value);
  });

  it('names the control that kept a draft from review, as a closed code and nothing else', async () => {
    const info = jest.spyOn(logger, 'info').mockImplementation(() => undefined);
    // The last sentence follows the paragraph's citation, so no source is bound to it.
    generate.mockResolvedValue(completed(answer + ' [1] The wheel never jams.'));
    const result = await run('build');
    expect(result.data.fallbackReason).toBeDefined();
    expect(result.data.response).not.toContain(answer);
    expect(presented(result)).toBeUndefined();
    expect(review).not.toHaveBeenCalled();
    const events = logged(info, 'gaming.evidence_judge.completed');
    expect(events).toEqual([['gaming.evidence_judge.completed', expect.objectContaining({ status: 'NOT_ASSESSED', reason: 'CITATION_FORM' })]]);
    expect(JSON.stringify(events)).not.toContain('wheel');
  });

  it.each(['[2]', '[1](https://unrelated.example/)', 'This works on the latest patch. [1]'])(
    'keeps deterministic attribution and applicability vetoes before review (%s)', async suffix => {
      generate.mockResolvedValue(completed(answer + ' ' + suffix));
      const result = await run('meta');
      expect(result.data.fallbackReason).toBeDefined();
      expect(review).not.toHaveBeenCalled();
    });

  it.each([
    ['UNSUPPORTED', 'NOT_STATED'], ['CONTRADICTED', 'NEGATION'], ['INSUFFICIENT_EVIDENCE', 'PARTIAL'], ['AMBIGUOUS', 'UNCLEAR_REFERENCE']
  ] as const)('withholds the complete answer on %s, with one request and no second opinion', async (verdict, reason) => {
    const info = jest.spyOn(logger, 'info').mockImplementation(() => undefined);
    review.mockImplementation(async (_, request) => judgeAuthoredReading(offered(request), read({ ...statement, verdict, reason })));
    const result = await run('build');
    expect(result.data.fallbackReason).toBeDefined();
    expect(result.data.response).not.toContain(answer);
    expect(presented(result)).toBeUndefined();
    expect(generate).toHaveBeenCalledTimes(1);
    expect(review).toHaveBeenCalledTimes(1);
    expect(logged(info, 'gaming.evidence_judge.completed')).toEqual([['gaming.evidence_judge.completed', expect.objectContaining({
      status: verdict, reason: verdict, detail: reason, unit: 1, supportPending: false
    })]]);
  });

  it('withholds the answer of a reviewer that approves everything, drops a restriction or does not reply', async () => {
    const info = jest.spyOn(logger, 'info').mockImplementation(() => undefined);
    for (const [reply, expected] of [
      [(request: unknown) => approveEverything(offered(request)), { status: 'INVALID_VERDICT', reason: 'CONTROL_SUPPORTED' }],
      [(request: unknown) => judgeAuthoredReading(offered(request), read({ ...statement, conditionsPreserved: false })),
        { status: 'INTEGRITY_CHECK', reason: 'CONDITION_DROPPED', unit: 1 }],
      [(request: unknown) => ({ ...judgeAuthoredReading(offered(request), read(statement)), score: 1 }),
        { status: 'INVALID_VERDICT', reason: 'VERDICT_SCHEMA' }],
      [() => undefined, { status: 'UNAVAILABLE' }]
    ] as const) {
      generate.mockClear(); review.mockClear(); info.mockClear();
      review.mockImplementation(async (_, request) => reply(request));
      const result = await run('meta');
      expect(result.data.fallbackReason).toBeDefined();
      expect(result.data.response).not.toContain(answer);
      expect(presented(result)).toBeUndefined();
      expect(generate).toHaveBeenCalledTimes(1);
      expect(review).toHaveBeenCalledTimes(1);
      expect(logged(info, 'gaming.evidence_judge.completed')).toEqual([['gaming.evidence_judge.completed', expect.objectContaining(expected)]]);
      // A position counts the answer's own statements. The backend's control statement and a refused document have none.
      expect('unit' in (logged(info, 'gaming.evidence_judge.completed')[0][1] as object)).toBe('unit' in expected);
    }
  });

  it('withholds a supported answer that leaves the request unanswered and names the part in bounded plain words', async () => {
    const info = jest.spyOn(logger, 'info').mockImplementation(() => undefined);
    review.mockImplementation(async (_, request) => judgeAuthoredReading(offered(request),
      { statements: [statement], request: [{ text: question, status: 'NOT_ANSWERED' }] }));
    const result = await run('build');
    expect(result.data.fallbackReason).toBeDefined();
    expect(result.data.response).not.toContain(answer);
    expect(presented(result)).toBeUndefined();
    const events = logged(info, 'gaming.evidence_judge.completed');
    expect(events).toEqual([['gaming.evidence_judge.completed', expect.objectContaining({
      status: 'INCOMPLETE_ANSWER', reason: 'INCOMPLETE_REQUEST', unansweredParts: 1
    })]]);
    // The count is logged. The player's words are not.
    expect(JSON.stringify(events)).not.toMatch(/strategy|floodgate/iu);
    const unstated = (result.data as GamingUnstatedPartsCarrier)[GAMING_UNSTATED_PARTS];
    expect(unstated?.parts).toHaveLength(1);
    const [part] = unstated!.parts;
    expect(part).toMatch(/^[a-z]+(?: [a-z]+){1,7}$/u);
    expect(question.toLowerCase()).toContain(part);
    // Carried beside the envelope for the server. Not a serialized field.
    expect(JSON.stringify(result.data)).not.toContain(part);
  });

  /** Trinity renders the guide writer's blocks, and the rendering rejects a list it cannot print. */
  const guideBlocks = (candidate: string) => async (request: unknown) => {
    optionsOf(request).gamingProseCitations!.render(candidate);
    throw new Error('The rendering accepted a list it cannot print.');
  };

  it('reports a guide writer that returns no block as an unanswered request and delivers nothing', async () => {
    generate.mockImplementation(guideBlocks('{"blocks":[]}'));
    const result = await run('guide');
    expect(generate).toHaveBeenCalledTimes(1);
    expect(review).not.toHaveBeenCalled();
    expect(result.data.fallbackReason).toBe('GAMING_ANSWER_REJECTED');
    expect(presented(result)).toBeUndefined();
    // The whole question is unanswered, named in bounded plain words of the player's own.
    const unstated = (result.data as GamingUnstatedPartsCarrier)[GAMING_UNSTATED_PARTS];
    expect(unstated).toEqual({ parts: [expect.stringMatching(/^[a-z]+(?: [a-z]+){1,7}$/u)] });
    expect(question.toLowerCase()).toContain(unstated!.parts[0]);
    expect(JSON.stringify(result.data)).not.toContain(unstated!.parts[0]);
  });

  it.each(['guide', 'build', 'meta'] as const)('keeps a %s writer that declines in prose a provider failure', async mode => {
    generate.mockResolvedValue(completed("I can't answer this question."));
    const result = await run(mode);
    expect(review).not.toHaveBeenCalled();
    expect(result.data.fallbackReason).toBe('GAMING_PROVIDER_ERROR');
    expect((result.data as GamingUnstatedPartsCarrier)[GAMING_UNSTATED_PARTS]).toBeUndefined();
  });

  // Trinity is replaced here. In a real request it reports '{}', which holds no letter or
  // digit, as an empty provider response before this check sees it.
  it.each(['{"blocks":null}', '{}', 'not a block list', '{"blocks":[],"note":"nothing"}'])(
    'keeps a guide answer that is not a block list a rejected answer: %s', async candidate => {
      generate.mockImplementation(guideBlocks(candidate));
      const result = await run('guide');
      expect(review).not.toHaveBeenCalled();
      expect(result.data.fallbackReason).toBe('GAMING_ANSWER_REJECTED');
      expect((result.data as GamingUnstatedPartsCarrier)[GAMING_UNSTATED_PARTS]).toBeUndefined();
    });

  it('ends a reviewed answer with the capability notice its limitation calls for, outside the review', async () => {
    generate.mockResolvedValue({ ...completed(answer + ' [1]'), reasoningHonesty: { ...createDefaultTrinityReasoningHonesty(),
      responseMode: 'partial_refusal', blockedSubtasks: ['verify live game state'], userVisibleCaveats: ['The servers may be down today.'] } });
    const result = await run('build');
    // The server's own closed notice. The reasoning model's caveat is not printed.
    expect(result.data.response).toBe(GAMING_UNVERIFIED_GUIDE_WARNING + '\n\n' + answer + " [1]\n\nI can't verify live game state here.");
    expect(review).toHaveBeenCalledTimes(1);
    const shown = offered(review.mock.calls[0][1]);
    expect(shown.blocks.flatMap(block => block.units.map(([, unit]) => unit)).filter(unit => !isControlStatement(unit))).toEqual([answer]);
    expect(JSON.stringify(shown)).not.toMatch(/verify live game state|servers may be down/iu);
    expect(presented(result)?.factualIntegrity).toBe('semantic_evidence_v1');
  });

  it('reviews by default, and asks no reviewer in legacy mode or where the evidence cannot be shown whole', async () => {
    const info = jest.spyOn(logger, 'info').mockImplementation(() => undefined);
    const reviewedWriterRule = 'Leave out what the sources do not answer, and add no remark of your own about the sources or about what you can do.';
    const writerPrompt = () => (generate.mock.calls.at(-1)![0] as { input: { prompt: string } }).input.prompt;
    const unrequested = () => logged(info, 'gaming.evidence_judge.not_requested').map(([, fields]) => (fields as { reason: string }).reason);
    for (const mode of [undefined, 'semantic', 'anything-else']) {
      mode === undefined ? unsetRuntimeEnv(flag) : writeRuntimeEnv(flag, mode);
      generate.mockClear(); review.mockClear(); info.mockClear();
      const result = await run('build');
      expect(review).toHaveBeenCalledTimes(1);
      expect(result.data.response).toBe(GAMING_UNVERIFIED_GUIDE_WARNING + '\n\n' + answer + ' [1]');
      expect(presented(result)?.factualIntegrity).toBe('semantic_evidence_v1');
      expect(unrequested()).toEqual([]);
      // Every sentence of reviewed prose is put to the sources, so the writer is told to add none of its own about them.
      expect(writerPrompt()).toContain(reviewedWriterRule);
      // Without a contiguous witness the default mode keeps the checks the answer had. Nothing is delivered as reviewed.
      generate.mockClear(); review.mockClear(); info.mockClear();
      const partial = knowledge();
      partial.evidence![0].judgeSpan = null;
      const unreviewed = await run('build', partial);
      expect(review).not.toHaveBeenCalled();
      expect(unrequested()).toEqual(['NO_REVIEWABLE_EVIDENCE']);
      expect(presented(unreviewed)?.factualIntegrity).not.toBe('semantic_evidence_v1');
      expect(logged(info, 'gaming.evidence_judge.completed')).toEqual([]);
    }
    writeRuntimeEnv(flag, 'legacy');
    generate.mockClear(); review.mockClear(); info.mockClear();
    const legacy = await run('build');
    expect(generate).toHaveBeenCalledTimes(1);
    expect(review).not.toHaveBeenCalled();
    expect(unrequested()).toEqual(['LEGACY_MODE']);
    expect(writerPrompt()).not.toContain(reviewedWriterRule);
    expect(presented(legacy)?.factualIntegrity).not.toBe('semantic_evidence_v1');
    expect(logged(info, 'gaming.evidence_judge.completed')).toEqual([]);
    // A request routed to the semantic lane has no wording check to return to: it stops before the writer.
    generate.mockClear(); info.mockClear();
    const routed = await run('build', knowledge(), { semanticLane: true });
    expect(routed.data.fallbackReason).toBeDefined();
    expect(presented(routed)).toBeUndefined();
    expect(generate).not.toHaveBeenCalled();
    expect(review).not.toHaveBeenCalled();
    expect(unrequested()).toEqual([]);
  });

  describe('which answers are put under review', () => {
    /** Every way a request reaches Trinity, with what decides its answer. */
    type Lane = [label: string, validation: 'required' | 'legacy' | undefined, start: () => ReturnType<typeof run>,
      decidedBy: 'review' | 'wording' | 'gamingEvidenceClaims' | 'gamingGameplaySelection', reason: string | undefined];
    const lanes: Lane[] = [
      ['a build answer by default', undefined, () => run('build'), 'review', undefined],
      ['a meta answer by default', undefined, () => run('meta'), 'review', undefined],
      ['a build answer in required mode', 'required', () => run('build'), 'review', undefined],
      ['a guide answer in required mode', 'required', () => run('guide'), 'review', undefined],
      ['a guide answer routed to the semantic lane', undefined, () => run('guide', knowledge(), { semanticLane: true }), 'review', undefined],
      ['a build answer in legacy mode', 'legacy', () => run('build'), 'wording', 'LEGACY_MODE'],
      ['a meta answer in legacy mode', 'legacy', () => run('meta'), 'wording', 'LEGACY_MODE'],
      ['a build answer whose evidence cannot be shown whole', undefined, () => run('build', unreviewable()), 'wording', 'NO_REVIEWABLE_EVIDENCE'],
      ['a meta answer whose evidence cannot be shown whole', undefined, () => run('meta', unreviewable()), 'wording', 'NO_REVIEWABLE_EVIDENCE'],
      ['a closed passage selection by default', undefined, () => run('guide'), 'gamingEvidenceClaims', undefined],
      ['a closed passage selection in legacy mode', 'legacy', () => run('guide'), 'gamingEvidenceClaims', undefined],
      ['a closed execution procedure by default', undefined, () => run('guide', knowledge(sidestep, null), {}, sidestepQuestion), 'gamingGameplaySelection', undefined],
      ['a closed execution procedure in required mode', 'required', () => run('guide', knowledge(sidestep, null), {}, sidestepQuestion), 'gamingGameplaySelection', undefined],
      ['a closed execution procedure in legacy mode', 'legacy', () => run('guide', knowledge(sidestep, null), {}, sidestepQuestion), 'gamingGameplaySelection', undefined]
    ];
    const select = (validation: string | undefined) =>
      validation === undefined ? unsetRuntimeEnv(flag) : writeRuntimeEnv(flag, validation);
    beforeEach(() => { generate.mockImplementation(writer); });

    it.each(lanes)('records an answer without a review only where model prose has none: %s', async (_label, validation, start, decidedBy, reason) => {
      select(validation);
      const info = jest.spyOn(logger, 'info').mockImplementation(() => undefined);
      const result = await start();
      expect(generate).toHaveBeenCalledTimes(1);
      expect(logged(info, 'gaming.evidence_judge.not_requested')).toEqual(reason
        ? [['gaming.evidence_judge.not_requested', expect.objectContaining({ reason })]] : []);
      expect(review).toHaveBeenCalledTimes(decidedBy === 'review' ? 1 : 0);
      expect(logged(info, 'gaming.evidence_judge.completed')).toHaveLength(decidedBy === 'review' ? 1 : 0);
      if (decidedBy === 'wording') return;
      // The reviewed answer and the closed rendering are both really delivered.
      expect(result.data.fallbackReason).toBeUndefined();
      // Each delivery states which control decided it, for the workflow that hands it on.
      expect(presented(result)?.factualIntegrity).toBe(decidedBy === 'review' ? 'semantic_evidence_v1'
        : decidedBy === 'gamingGameplaySelection' ? 'gameplay_selection_v1' : 'evidence_claims_v1');
      expect(result.data.response).toContain(decidedBy === 'review' ? answer
        : decidedBy === 'gamingEvidenceClaims' ? 'Rotate the brass wheel to raise the floodgate.' : 'block a strike then immediately dodge left');
    });

    it.each(lanes)('tells Trinity that the prose is reviewed exactly where it is: %s', async (_label, validation, start, decidedBy) => {
      select(validation);
      await start();
      expect(generate).toHaveBeenCalledTimes(1);
      const options = optionsOf(generate.mock.calls[0][0]);
      if (decidedBy === 'review') expect(options.gamingEvidenceReview).toBe(true);
      else expect(options).not.toHaveProperty('gamingEvidenceReview');
      expect((['gamingEvidenceClaims', 'gamingGameplaySelection'] as const).filter(name => options[name] !== undefined))
        .toEqual(decidedBy === 'review' || decidedBy === 'wording' ? [] : [decidedBy]);
      expect(review).toHaveBeenCalledTimes(decidedBy === 'review' ? 1 : 0);
    });

    it.each(lanes)('reports prose Trinity rejects for claimed service activity by whether it was under review: %s', async (_label, validation, start, decidedBy) => {
      select(validation);
      const info = jest.spyOn(logger, 'info').mockImplementation(() => undefined);
      const error = jest.spyOn(logger, 'error').mockImplementation(() => undefined);
      generate.mockImplementation(async () => { throw new TrinityStructuredOutputError('unsupported_claim'); });
      const result = await start();
      expect(generate).toHaveBeenCalledTimes(1);
      expect(review).not.toHaveBeenCalled();
      expect(logged(info, 'gaming.evidence_judge.completed')).toEqual([]);
      expect(presented(result)).toBeUndefined();
      const failures = logged(error, 'gaming.provider.error');
      expect(failures).toHaveLength(1);
      expect(failures[0][1]).toMatchObject({ errorCode: 'TRINITY_STRUCTURED_OUTPUT_INVALID' });
      if (decidedBy === 'review') {
        expect(logged(info, 'gaming.answer.integrity_rejected')).toEqual([
          ['gaming.answer.integrity_rejected', expect.objectContaining({ reason: 'UNSUPPORTED_CLAIM' })]]);
        expect(failures[0][1]).toMatchObject({ generationFailure: 'integrity_rejected', integrityFailure: 'UNSUPPORTED_CLAIM' });
        expect(result.data.fallbackReason).toBe('GAMING_ANSWER_REJECTED');
      } else {
        expect(logged(info, 'gaming.answer.integrity_rejected')).toEqual([]);
        expect(failures[0][1]).not.toHaveProperty('integrityFailure');
        expect(result.data.fallbackReason).toBe('GAMING_PROVIDER_ERROR');
      }
    });

    it('keeps every other failure of a reviewed run a provider error', async () => {
      const info = jest.spyOn(logger, 'info').mockImplementation(() => undefined);
      for (const failure of [new TrinityStructuredOutputError('schema_mismatch'), new TrinityStructuredOutputError('empty_output'),
        Object.assign(new Error('Another component.'), { code: 'ANOTHER_CODE', reason: 'unsupported_claim' })]) {
        generate.mockImplementation(async () => { throw failure; });
        const result = await run('build');
        expect(result.data.fallbackReason).toBe('GAMING_PROVIDER_ERROR');
      }
      expect(review).not.toHaveBeenCalled();
      expect(logged(info, 'gaming.answer.integrity_rejected')).toEqual([]);
    });
  });

  describe('evidence that misses only the wording measure', () => {
    beforeEach(() => { generate.mockResolvedValue(completed(rewordedAnswer + ' [1]')); });

    it.each([['guide', undefined], ['guide', 'required'], ['build', undefined], ['build', 'required'], ['meta', undefined], ['meta', 'required']] as const)(
      'delivers a %s answer beside a current verdict (mode %s)', async (mode, validation) => {
        validation === undefined ? unsetRuntimeEnv(flag) : writeRuntimeEnv(flag, validation);
        const info = jest.spyOn(logger, 'info').mockImplementation(() => undefined);
        const result = await run(mode, knowledge(reworded, null), { semanticLane: true });
        // The writer and the reviewer read the admitted record whole.
        expect(generate).toHaveBeenCalledTimes(1);
        expect(generate).toHaveBeenCalledWith(expect.objectContaining({ input: expect.objectContaining({ prompt: expect.stringContaining(reworded) }) }));
        expect(review).toHaveBeenCalledTimes(1);
        expect(offered(review.mock.calls[0][1]).passages.map(passage => passage.lines.map(([, line]) => line))).toEqual(
          [['Meridian Reef guide.', 'Rotate the brass wheel once both warning lamps go dark, and the sluice barrier rises.']]);
        expect(result.data.fallbackReason).toBeUndefined();
        expect(result.data.response).toContain(rewordedAnswer + ' [1]');
        expect(presented(result)?.factualIntegrity).toBe('semantic_evidence_v1');
        expect(logged(info, 'gaming.evidence_judge.completed')).toEqual([['gaming.evidence_judge.completed', expect.objectContaining({
          status: 'SUPPORTED', supportPending: true
        })]]);
      });

    it.each(['guide', 'build', 'meta'] as const)('withholds a %s answer the verdict does not support', async mode => {
      const info = jest.spyOn(logger, 'info').mockImplementation(() => undefined);
      review.mockImplementation(async (_, request) => judgeAuthoredReading(offered(request),
        read({ ...rewordedStatement, verdict: 'UNSUPPORTED', reason: 'DIFFERENT_SUBJECT' })));
      const result = await run(mode, knowledge(reworded, null), { semanticLane: true });
      expect(result.data.fallbackReason).toBeDefined();
      expect(result.data.response).not.toContain(rewordedAnswer);
      expect(presented(result)).toBeUndefined();
      expect(generate).toHaveBeenCalledTimes(1);
      expect(review).toHaveBeenCalledTimes(1);
      expect(logged(info, 'gaming.evidence_judge.completed')).toEqual([['gaming.evidence_judge.completed', expect.objectContaining({
        status: 'UNSUPPORTED', reason: 'UNSUPPORTED', detail: 'DIFFERENT_SUBJECT', unit: 1, supportPending: true
      })]]);
    });

    it.each(['guide', 'build', 'meta'] as const)('stops a %s request before any provider request when no verdict can be requested', async mode => {
      // Not routed to the semantic lane: the wording finding blocks as it did.
      const unrouted = await run(mode, knowledge(reworded, null));
      // Routed, and the operator chose the wording-based checks.
      writeRuntimeEnv(flag, 'legacy');
      const legacy = await run(mode, knowledge(reworded, null), { semanticLane: true });
      for (const result of [unrouted, legacy]) {
        expect(result.data.fallbackReason).toBeDefined();
        expect(result.data.response).not.toContain(rewordedAnswer);
        expect(presented(result)).toBeUndefined();
      }
      expect(generate).not.toHaveBeenCalled();
      expect(review).not.toHaveBeenCalled();
    });
  });
});
