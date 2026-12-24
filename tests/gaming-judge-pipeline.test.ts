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
import { offeredLines, SEMANTIC_AUDIT_FORMATS, SEMANTIC_COUNTER_FORMAT, SEMANTIC_JUDGE_FORMAT, SEMANTIC_READING_FORMAT, approveEverything,
  answerClaims, isAddedStatement, isControlQuestion, readOfferedSemanticReading, readOfferedSemanticReview, semanticAuditReply } from './testUtils/gamingSemanticJudgeModel.js';
import type { AuthoredReading, AuthoredStatement, OfferedCounterReview } from './testUtils/gamingSemanticJudgeModel.js';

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
interface AuditRequest { format: string; data: string }
/** The formats of the audit requests so far, in order. */
const audits = () => review.mock.calls.map(([, request]) => (request as AuditRequest).format);
const sent = (format: string) => (review.mock.calls.find(([, request]) => (request as AuditRequest).format === format)![1] as AuditRequest).data;
/** What the reviewer and the evidence reader were shown. */
const offered = (data = sent(SEMANTIC_JUDGE_FORMAT)) => readOfferedSemanticReview(data);
const offeredReading = () => readOfferedSemanticReading(sent(SEMANTIC_READING_FORMAT));
/** Careful models for the three requests. A test replaces the reply to one of them. */
type Replies = Partial<Record<typeof SEMANTIC_AUDIT_FORMATS[number], (request: AuditRequest) => unknown>>;
function audit(reading: AuthoredReading, replies: Replies = {}) {
  review.mockImplementation(async (_, value) => {
    const request = value as AuditRequest;
    const own = replies[request.format];
    return own ? own(request) : semanticAuditReply(request, reading);
  });
}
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
    unsetRuntimeEnv(flag);
    generate.mockResolvedValue(completed(answer + ' [1]'));
    audit(read(statement, rewordedStatement));
  });
  afterEach(() => {
    original === undefined ? unsetRuntimeEnv(flag) : writeRuntimeEnv(flag, original);
    generate.mockReset();
    review.mockReset();
    jest.restoreAllMocks();
  });

  it.each(['guide', 'build', 'meta'] as const)('gives %s generation and both readings the same condition and keeps the visible warning', async mode => {
    const order: string[] = [];
    generate.mockImplementation(async () => { order.push('writer'); return completed(answer + ' [1]'); });
    audit(read(statement), Object.fromEntries(SEMANTIC_AUDIT_FORMATS.map(format => [format, (request: AuditRequest) => {
      order.push(format);
      return semanticAuditReply(request, read(statement));
    }])));
    const result = await run(mode);
    // The evidence is read before a writer is asked. No answer exists then that could lead the reading.
    expect(order).toEqual([SEMANTIC_READING_FORMAT, 'writer', SEMANTIC_JUDGE_FORMAT, SEMANTIC_COUNTER_FORMAT]);
    expect(sent(SEMANTIC_READING_FORMAT)).not.toContain(answer);
    expect(generate).toHaveBeenCalledWith(expect.objectContaining({ input: expect.objectContaining({
      prompt: expect.stringContaining(condition)
    }) }));
    const shown = offered();
    const counter = JSON.parse(sent(SEMANTIC_COUNTER_FORMAT)) as OfferedCounterReview;
    for (const { passages } of [shown, offeredReading(), counter]) {
      expect(passages.map(passage => [passage.source, offeredLines(passage).map(([, line]) => line)])).toEqual(
        [[1, ['Meridian Reef guide.', 'Rotate the brass wheel to raise the floodgate.', condition]]]);
    }
    expect(offeredReading().question.map(([, text]) => text).filter(text => !isControlQuestion(text))).toEqual([question]);
    // The reviewer is told what the question asks and which line restricts the answer, not where the reading found it.
    expect(shown.parts.map(([, asks]) => asks)).toEqual([question.toLowerCase().replace('?', '')]);
    // Both reviews are asked about the restriction in the words of the page.
    for (const review of [shown, counter]) expect(review.conditions).toEqual([['k1', condition]]);
    expect(answerClaims(counter).map(claim => claim.text).join(' ')).toBe(answer);
    expect(shown.blocks.map(block => [block.sources, block.units.map(([, unit]) => unit).filter(unit => !isAddedStatement(unit, shown.passages))]).filter(([, units]) => units.length))
      .toEqual([[[1], [answer]]]);
    // A stable guide question needs no notice about the current patch.
    expect(result.data.response).toBe((mode === 'guide' ? '' : GAMING_UNVERIFIED_GUIDE_WARNING + '\n\n') + answer + ' [1]');
    expect(presented(result)?.factualIntegrity).toBe('semantic_evidence_v1');
    for (const proof of ['judgeProof', 'evidenceReading']) expect(JSON.stringify(result.data)).not.toContain(proof);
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
    audit(read(statement), { [SEMANTIC_JUDGE_FORMAT]: request => {
      const verdict = semanticAuditReply(request, read(statement));
      return { ...verdict, units: verdict.units.map((row: { finding: string }) => row.finding === 'SUPPORTED' ? { ...row, lines: ['private-false-line'] } : row) };
    } });
    const result = await run('build');
    expect(result.data.fallbackReason).toBeDefined();
    expect(result.data.response).not.toContain(answer);
    expect(presented(result)).toBeUndefined();
    expect(audits()).toEqual(SEMANTIC_AUDIT_FORMATS);
    const events = logged(info, 'gaming.evidence_judge.completed');
    expect(events).toEqual([['gaming.evidence_judge.completed', expect.objectContaining({
      status: 'EVIDENCE_BINDING', reason: 'UNKNOWN_EVIDENCE', unit: 1, supportPending: false
    })]]);
    const { binding } = offered();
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
    expect(audits()).toEqual([SEMANTIC_READING_FORMAT]);
    const events = logged(info, 'gaming.evidence_judge.completed');
    expect(events).toEqual([['gaming.evidence_judge.completed', expect.objectContaining({ status: 'NOT_ASSESSED', reason: 'CITATION_FORM' })]]);
    expect(JSON.stringify(events)).not.toContain('wheel');
  });

  it('reviews and delivers what the player will see, and nothing that is hidden from either', async () => {
    generate.mockResolvedValue(completed(answer.replace('brass', '\u202Ebrass\u202C') + ' [1]'));
    expect((await run('build')).data.response).toContain(answer + ' [1]');
    expect(offered().blocks[0].units.map(([, unit]) => unit)).toContain(answer);
    review.mockClear();
    generate.mockResolvedValue(completed(answer.replace('.', ' <!-- only at low tide -->.') + ' [1]'));
    const result = await run('build');
    expect(result.data.fallbackReason).toBe('GAMING_ANSWER_REJECTED');
    expect(audits()).toEqual([SEMANTIC_READING_FORMAT]);
  });

  it('takes a claim about the latest patch out of an answer that holds otherwise, although every review approves it', async () => {
    const claim = 'This works on the latest patch.';
    audit(read(statement, { says: claim, evidence: ['Rotate the brass wheel'] }));
    generate.mockResolvedValue(completed(answer + ' [1]\n\n' + claim + ' [1]'));
    const { data } = await run('meta');
    expect(data.fallbackReason).toBeUndefined();
    expect(data.response).toContain(answer + ' [1]');
    expect(data.response).not.toContain('latest patch.');
    expect(data.response).toContain('Some details could not be verified from the selected evidence.');
    // Alone it is no answer.
    generate.mockResolvedValue(completed(claim + ' [1]'));
    expect((await run('meta')).data.fallbackReason).toBe('GAMING_ANSWER_REJECTED');
  });

  it.each(['[2]', '[1](https://unrelated.example/)'])(
    'keeps deterministic attribution vetoes before review (%s)', async suffix => {
      generate.mockResolvedValue(completed(answer + ' ' + suffix));
      const result = await run('meta');
      expect(result.data.fallbackReason).toBeDefined();
      expect(audits()).toEqual([SEMANTIC_READING_FORMAT]);
    });

  it.each([
    ['UNSUPPORTED', 'NOT_STATED', 'NOT_STATED'], ['CONTRADICTED', 'NEGATION', 'REVERSED'], ['INSUFFICIENT_EVIDENCE', 'PARTIAL', 'PARTLY_STATED'],
    ['AMBIGUOUS', 'UNCLEAR_REFERENCE', 'UNCLEAR'], ['CONTRADICTED', 'NUMERIC_MISMATCH', 'OTHER_VALUE'], ['UNSUPPORTED', 'DIFFERENT_SCOPE', 'OTHER_THING']
  ] as const)('withholds an answer of one statement on %s (%s), with one review and no second opinion', async (verdict, reason, finding) => {
    const info = jest.spyOn(logger, 'info').mockImplementation(() => undefined);
    // The careful reader and counter-reviewer find the statement stated. The reviewer alone refuses it.
    audit(read(statement), { [SEMANTIC_JUDGE_FORMAT]: request => semanticAuditReply(request, read({ ...statement, verdict, reason })) });
    const result = await run('build');
    expect(result.data.fallbackReason).toBeDefined();
    expect(result.data.response).not.toContain(answer);
    expect(presented(result)).toBeUndefined();
    expect(generate).toHaveBeenCalledTimes(1);
    expect(audits()).toEqual(SEMANTIC_AUDIT_FORMATS);
    expect(logged(info, 'gaming.evidence_judge.completed')).toEqual([['gaming.evidence_judge.completed', expect.objectContaining({
      status: verdict, reason: finding, audit: 'review', unit: 1, statements: 1, upheld: 0, outcome: 'WITHHELD', supportPending: false
    })]]);
  });

  it('withholds the answer when either review approves everything, objects, breaks its schema or does not reply', async () => {
    const info = jest.spyOn(logger, 'info').mockImplementation(() => undefined);
    const careful = (request: AuditRequest) => semanticAuditReply(request, read(statement));
    const refuted = { ...statement, verdict: 'CONTRADICTED' as const, reason: 'NEGATION' as const };
    for (const [format, reply, expected] of [
      [SEMANTIC_JUDGE_FORMAT, (request: AuditRequest) => approveEverything(offered(request.data)), { status: 'INVALID_VERDICT', reason: 'CONTROL_SUPPORTED' }],
      [SEMANTIC_JUDGE_FORMAT, (request: AuditRequest) => semanticAuditReply(request, read({ ...statement, conditionsPreserved: false })),
        { status: 'UNSUPPORTED', reason: 'CONDITION_MISSING', audit: 'review', unit: 1 }],
      [SEMANTIC_JUDGE_FORMAT, (request: AuditRequest) => ({ ...careful(request), score: 1 }), { status: 'INVALID_VERDICT', reason: 'VERDICT_SCHEMA' }],
      [SEMANTIC_JUDGE_FORMAT, () => undefined, { status: 'UNAVAILABLE' }],
      [SEMANTIC_COUNTER_FORMAT, (request: AuditRequest) => semanticAuditReply(request, read(refuted)),
        { status: 'CONTRADICTED', reason: 'REVERSED', audit: 'counter', unit: 1 }],
      [SEMANTIC_COUNTER_FORMAT, (request: AuditRequest) => semanticAuditReply(request, read({ ...statement, verdict: 'UNSUPPORTED', reason: 'NOT_STATED' })),
        { status: 'UNSUPPORTED', reason: 'NOT_STATED', audit: 'counter', unit: 1 }],
      [SEMANTIC_COUNTER_FORMAT, (request: AuditRequest) => ({ ...careful(request), claims: careful(request).claims
        .map((row: object) => ({ ...row, finding: 'SUPPORTED' })) }), { status: 'INVALID_VERDICT', reason: 'COUNTER_CONTROL' }],
      [SEMANTIC_COUNTER_FORMAT, () => undefined, { status: 'UNAVAILABLE' }]
    ] as const) {
      generate.mockClear(); review.mockClear(); info.mockClear();
      audit(read(statement), { [format]: reply });
      const result = await run('meta');
      expect(result.data.fallbackReason).toBeDefined();
      expect(result.data.response).not.toContain(answer);
      expect(presented(result)).toBeUndefined();
      expect(generate).toHaveBeenCalledTimes(1);
      expect(audits()).toEqual(SEMANTIC_AUDIT_FORMATS);
      expect(logged(info, 'gaming.evidence_judge.completed')).toEqual([['gaming.evidence_judge.completed', expect.objectContaining(expected)]]);
      // A position counts the answer's own statements. The backend's control statement and a refused document have none.
      expect('unit' in (logged(info, 'gaming.evidence_judge.completed')[0][1] as object)).toBe('unit' in expected);
    }
  });

  it('states a restriction itself where only one review finds it in the answer', async () => {
    const info = jest.spyOn(logger, 'info').mockImplementation(() => undefined);
    generate.mockImplementation(async () => completed(answer + ' [1]'));
    for (const [format, key] of [[SEMANTIC_JUDGE_FORMAT, 'units'], [SEMANTIC_COUNTER_FORMAT, 'claims']] as const) {
      info.mockClear();
      audit(read(statement), { [format]: request => {
        const reply = semanticAuditReply(request, read(statement));
        return { ...reply, conditions: reply.conditions.map((row: object) => ({ ...row, [key]: [], state: 'NOT_NEEDED' })) };
      } });
      const result = await run('build');
      // The answer is not accepted as it was written. The player gets it together with the words of the page.
      expect(result.data.response).toContain(answer + ' [1]\n\nThe source states: \u201C');
      expect(result.data.response).toContain(condition + '\u201D [1]');
      expect(presented(result)).toMatchObject({ factualIntegrity: 'semantic_evidence_v1', claimDelivery: 'QUALIFIED' });
      expect(logged(info, 'gaming.evidence_judge.completed')).toEqual([['gaming.evidence_judge.completed', expect.objectContaining({
        status: 'INTEGRITY_CHECK', reason: 'CONDITION_DROPPED', outcome: 'QUALIFIED', upheld: 1, printedStatements: 1 })]]);
    }
  });

  it('withholds a supported answer that leaves the request unanswered and names the part in bounded plain words', async () => {
    const info = jest.spyOn(logger, 'info').mockImplementation(() => undefined);
    // The evidence states it and the reviewer finds the answer silent about it.
    audit(read(statement), { [SEMANTIC_JUDGE_FORMAT]: request => semanticAuditReply(request,
      { statements: [statement], request: [{ text: question, status: 'NOT_ANSWERED' }] }) });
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
    expect(audits()).toEqual([SEMANTIC_READING_FORMAT]);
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
    expect(audits()).toEqual([SEMANTIC_READING_FORMAT]);
    expect(result.data.fallbackReason).toBe('GAMING_PROVIDER_ERROR');
    expect((result.data as GamingUnstatedPartsCarrier)[GAMING_UNSTATED_PARTS]).toBeUndefined();
  });

  // Trinity is replaced here. In a real request it reports '{}', which holds no letter or
  // digit, as an empty provider response before this check sees it.
  it.each(['{"blocks":null}', '{}', 'not a block list', '{"blocks":[],"note":"nothing"}'])(
    'keeps a guide answer that is not a block list a rejected answer: %s', async candidate => {
      generate.mockImplementation(guideBlocks(candidate));
      const result = await run('guide');
      expect(audits()).toEqual([SEMANTIC_READING_FORMAT]);
      expect(result.data.fallbackReason).toBe('GAMING_ANSWER_REJECTED');
      expect((result.data as GamingUnstatedPartsCarrier)[GAMING_UNSTATED_PARTS]).toBeUndefined();
    });

  it('ends a reviewed answer with the capability notice its limitation calls for, outside the review', async () => {
    generate.mockResolvedValue({ ...completed(answer + ' [1]'), reasoningHonesty: { ...createDefaultTrinityReasoningHonesty(),
      responseMode: 'partial_refusal', blockedSubtasks: ['verify live game state'], userVisibleCaveats: ['The servers may be down today.'] } });
    const result = await run('build');
    // The server's own closed notice. The reasoning model's caveat is not printed.
    expect(result.data.response).toBe(GAMING_UNVERIFIED_GUIDE_WARNING + '\n\n' + answer + " [1]\n\nI can't verify live game state here.");
    expect(audits()).toEqual(SEMANTIC_AUDIT_FORMATS);
    const shown = offered();
    expect(shown.blocks.flatMap(block => block.units.map(([, unit]) => unit)).filter(unit => !isAddedStatement(unit, shown.passages))).toEqual([answer]);
    expect(JSON.stringify(shown)).not.toMatch(/verify live game state|servers may be down/iu);
    expect(presented(result)?.factualIntegrity).toBe('semantic_evidence_v1');
  });

  it('reads and reviews under every value but legacy, and writes nothing from evidence that cannot be shown whole', async () => {
    const info = jest.spyOn(logger, 'info').mockImplementation(() => undefined);
    const warn = jest.spyOn(logger, 'warn').mockImplementation(() => undefined);
    const reviewedWriterRule = 'Leave out what the sources do not answer, and add no remark of your own about the sources or about what you can do.';
    const writerPrompt = () => (generate.mock.calls.at(-1)![0] as { input: { prompt: string } }).input.prompt;
    const clear = () => { generate.mockClear(); review.mockClear(); info.mockClear(); warn.mockClear(); };
    // `required` is an earlier name of the same behavior. An unknown value never turns the reviews off.
    for (const mode of [undefined, 'semantic', 'required', 'anything-else', 'LEGACY']) {
      mode === undefined ? unsetRuntimeEnv(flag) : writeRuntimeEnv(flag, mode);
      clear();
      const result = await run('build');
      expect(audits()).toEqual(SEMANTIC_AUDIT_FORMATS);
      expect(result.data.response).toBe(GAMING_UNVERIFIED_GUIDE_WARNING + '\n\n' + answer + ' [1]');
      expect(presented(result)?.factualIntegrity).toBe('semantic_evidence_v1');
      expect(logged(warn, 'gaming.evidence_validation.legacy')).toEqual([]);
      // Every sentence of reviewed prose is put to the sources, so the writer is told to add none of its own about them.
      expect(writerPrompt()).toContain(reviewedWriterRule);
      // Without a contiguous witness nobody can review the answer, so none is requested. No other check stands in.
      for (const kind of ['guide', 'build', 'meta'] as const) {
        clear();
        const unreviewed = await run(kind, unreviewable());
        expect(generate).not.toHaveBeenCalled();
        expect(review).not.toHaveBeenCalled();
        expect(unreviewed.data.fallbackReason).toBe('GAMING_ANSWER_REJECTED');
        expect(presented(unreviewed)).toBeUndefined();
        // Asking again would show the same evidence. The question is handed on as unanswered, so that other evidence is searched for.
        expect((unreviewed.data as GamingUnstatedPartsCarrier)[GAMING_UNSTATED_PARTS]).toEqual({ parts: [expect.stringMatching(/^[a-z]+(?: [a-z]+){1,7}$/u)] });
        expect(logged(info, 'gaming.evidence_reading.completed')).toEqual([['gaming.evidence_reading.completed',
          expect.objectContaining({ status: 'NOT_ASSESSED', reason: 'EVIDENCE_SCOPE' })]]);
      }
    }
    writeRuntimeEnv(flag, 'legacy');
    clear();
    const legacy = await run('build');
    expect(generate).toHaveBeenCalledTimes(1);
    expect(review).not.toHaveBeenCalled();
    expect(logged(warn, 'gaming.evidence_validation.legacy')).toEqual([['gaming.evidence_validation.legacy', expect.objectContaining({ reason: 'LEGACY_MODE' })]]);
    expect(writerPrompt()).not.toContain(reviewedWriterRule);
    expect(presented(legacy)?.factualIntegrity).not.toBe('semantic_evidence_v1');
    expect(logged(info, 'gaming.evidence_judge.completed')).toEqual([]);
  });

  describe('the reading of the evidence, before a writer is asked', () => {
    /** A second page about another game that shares the wording. */
    const otherUrl = 'https://example.org/meridian-reef-tactics/floodgate';
    const other = 'Meridian Reef Tactics guide. Pull the iron lever to raise the floodgate.';
    function twoSources() {
      const selected = knowledge();
      selected.sources.push({ ...selected.sources[0], sourceId: 'tactics', url: otherUrl, snippet: other, title: 'Meridian Reef Tactics' });
      selected.evidence!.push({ ...selected.evidence![0], text: other, sourceId: 'tactics', publicUrl: otherUrl, recordId: 'r2', judgeSpan: undefined });
      return selected;
    }
    const readingReply = (change: (reply: any) => any): Replies =>
      ({ [SEMANTIC_READING_FORMAT]: request => change(semanticAuditReply(request, read(statement))) });
    const unstated = (result: { data: object }) => (result.data as GamingUnstatedPartsCarrier)[GAMING_UNSTATED_PARTS];

    it.each(['guide', 'build', 'meta'] as const)('writes no %s answer for a question the evidence does not state, and names the part', async mode => {
      const info = jest.spyOn(logger, 'info').mockImplementation(() => undefined);
      audit(read(), readingReply(reply => ({ ...reply, requests: reply.requests.map((row: object) => ({ ...row, lines: [], limits: [], status: 'NOT_STATED' })) })));
      const result = await run(mode);
      expect(generate).not.toHaveBeenCalled();
      expect(audits()).toEqual([SEMANTIC_READING_FORMAT]);
      expect(result.data.fallbackReason).toBe('GAMING_ANSWER_REJECTED');
      expect(presented(result)).toBeUndefined();
      expect(unstated(result)).toEqual({ parts: [expect.stringMatching(/^[a-z]+(?: [a-z]+){1,7}$/u)] });
      const events = logged(info, 'gaming.evidence_reading.completed');
      expect(events).toEqual([['gaming.evidence_reading.completed', expect.objectContaining({ status: 'NOT_STATED', reason: 'INCOMPLETE_REQUEST', unansweredParts: 1 })]]);
      // The count is logged. The player's words are not.
      expect(JSON.stringify(events)).not.toMatch(/strategy|floodgate/iu);
      expect(JSON.stringify(result.data)).not.toContain(unstated(result)!.parts[0]);
    });

    it('writes nothing when every source is about something else, or when a page that it left out disputes one that it kept', async () => {
      audit(read(), readingReply(reply => ({ ...reply, sources: reply.sources.map((row: object) => ({ ...row, lines: ['e1'], scope: 'OTHER_VERSION' })) })));
      const outside = await run('guide');
      // Nobody could be shown both sides of this conflict, so none can report it.
      audit(read(), readingReply(reply => ({ ...reply, sources: reply.sources.map((row: { source: number }) => row.source === 2 ? { ...row, lines: ['e4'], scope: 'OTHER_SUBJECT' } : row),
        conflicts: [{ lines: ['e2', 'e5'] }] })));
      const conflicting = await run('guide', twoSources());
      expect(generate).not.toHaveBeenCalled();
      expect(audits()).toEqual([SEMANTIC_READING_FORMAT, SEMANTIC_READING_FORMAT]);
      for (const result of [outside, conflicting]) {
        expect(result.data.fallbackReason).toBe('GAMING_ANSWER_REJECTED');
        expect(presented(result)).toBeUndefined();
      }
      expect(unstated(outside)).toEqual({ parts: [expect.any(String)], outOfScope: true });
      expect(unstated(conflicting)).toEqual({ parts: [], conflict: true });
    });

    it.each([
      ['no reply', () => undefined, 'UNAVAILABLE', undefined],
      ['a reply that breaks the schema', () => ({ sources: [] }), 'INVALID_READING', 'READING_SCHEMA'],
      ['a reply that finds the invented question stated', (reply: any) => ({ ...reply, requests: reply.requests.map((row: object) => ({ ...row, lines: ['e2'], status: 'STATED' })) }), 'INVALID_READING', 'READING_CONTROL'],
      ['a reply that calls the question background', (reply: any) => ({ ...reply, requests: reply.requests.map((row: { status: string }) => row.status === 'STATED'
        ? { ...row, lines: [], limits: [], status: 'CONTEXT' } : row) }), 'INVALID_READING', 'NO_REQUEST'],
      ['a reply about a line it was never shown', (reply: any) => ({ ...reply, requests: reply.requests.map((row: { status: string }) => row.status === 'STATED'
        ? { ...row, lines: ['e99'] } : row) }), 'INVALID_READING', 'READING_REFERENCE']
    ] as const)('treats %s as an outage: no writer, no second reading and no other check', async (_label, change, status, reason) => {
      const info = jest.spyOn(logger, 'info').mockImplementation(() => undefined);
      audit(read(statement), readingReply(change));
      const result = await run('build');
      expect(generate).not.toHaveBeenCalled();
      expect(audits()).toEqual([SEMANTIC_READING_FORMAT]);
      expect(result.data.fallbackReason).toBe('GAMING_PROVIDER_ERROR');
      expect(presented(result)).toBeUndefined();
      expect(unstated(result)).toBeUndefined();
      expect(logged(info, 'gaming.evidence_reading.completed')).toEqual([['gaming.evidence_reading.completed',
        expect.objectContaining({ status, ...(reason ? { reason } : {}) })]]);
      expect(logged(info, 'gaming.answer.integrity_rejected')).toEqual([]);
    });

    describe('a guide the player supplied', () => {
      /** The player supplied the second page. The first one was found beside it. */
      const supplied = (selected: GamingStoredKnowledgeContext) => runGameplayPipeline({ prompt: question, game, mode: 'guide', guideUrls: [otherUrl], auditEnabled: false },
        { knowledge: selected, current: false, advisoryFreshnessAllowed: true, qualification: GAMING_UNVERIFIED_GUIDE_WARNING,
          suppliedGuides: [{ requestedUrl: otherUrl, sourceId: 'tactics', publicUrl: otherUrl }] }, { client: {} as never, skipStoredRetrieval: true });

      it.each([
        ['is about something else', readingReply(reply => ({ ...reply, sources: reply.sources.map((row: { source: number }) =>
          row.source === 2 ? { ...row, scope: 'OTHER_SUBJECT' } : row) })), { parts: [expect.any(String)], suppliedGuideOutOfScope: true }],
        // Only lines of the other page state the answer. An answer would have to cite the guide for something it does not state.
        ['states no part of the answer', {}, { parts: [expect.any(String)] }]
      ] as const)('asks no writer when it %s, although another page has the answer', async (_label, replies, expected) => {
        audit(read(statement), replies as Replies);
        const result = await supplied(twoSources());
        expect(generate).not.toHaveBeenCalled();
        expect(audits()).toEqual([SEMANTIC_READING_FORMAT]);
        expect(result.data.fallbackReason).toBe('GAMING_ANSWER_REJECTED');
        expect(unstated(result)).toEqual(expected);
      });

      it('is answered from when it states a part of the answer', async () => {
        const lever: AuthoredStatement = { says: 'Pull the iron lever', evidence: ['Pull the iron lever to raise the floodgate'] };
        audit(read(statement, lever));
        generate.mockResolvedValue(completed(answer + ' [1]\n\nPull the iron lever to raise the floodgate. [2]'));
        const result = await supplied(twoSources());
        expect(generate).toHaveBeenCalledTimes(1);
        expect(audits()).toEqual(SEMANTIC_AUDIT_FORMATS);
        expect(presented(result)?.factualIntegrity).toBe('semantic_evidence_v1');
      });
    });

    it('shows neither the writer nor the reviewers a source that the reading left out', async () => {
      const leaveOut = readingReply(reply => ({ ...reply, sources: reply.sources.map((row: { source: number }) =>
        row.source === 2 ? { ...row, scope: 'OTHER_SUBJECT' } : row) }));
      // The reviewer is asked about that page without being told what the reading made of it, and finds the same.
      const agrees = (request: AuditRequest) => { const reply = semanticAuditReply(request, read(statement));
        return { ...reply, pages: reply.pages.map((row: { source: number }) => row.source === 2 ? { ...row, scope: 'OTHER_SUBJECT' } : row) }; };
      audit(read(statement), { ...leaveOut, [SEMANTIC_JUDGE_FORMAT]: agrees });
      const result = await run('build', twoSources());
      const { prompt } = (generate.mock.calls[0][0] as { input: { prompt: string } }).input;
      expect(prompt).toContain(condition);
      expect(prompt).not.toContain('iron lever');
      expect(offered().passages.map(passage => passage.source)).toEqual([1]);
      expect(offered().pages.map(page => page.source)).toEqual([1, 2, 3]);
      expect(JSON.stringify(offered())).not.toContain('OTHER_SUBJECT');
      expect((JSON.parse(sent(SEMANTIC_COUNTER_FORMAT)) as OfferedCounterReview).passages.map(passage => passage.source)).toEqual([1]);
      expect(presented(result)?.factualIntegrity).toBe('semantic_evidence_v1');
      // A reviewer that takes the page for one about the game withholds the answer: what it says could contradict it.
      audit(read(statement), leaveOut);
      expect(presented(await run('build', twoSources()))).toBeUndefined();
      // An answer that cites it all the same is refused before a review is paid for.
      review.mockClear();
      generate.mockResolvedValue(completed('Pull the iron lever to raise the floodgate. [2]'));
      const cited = await run('build', twoSources());
      expect(cited.data.fallbackReason).toBeDefined();
      expect(audits()).toEqual([SEMANTIC_READING_FORMAT]);
    });
  });

  describe('which answers are put under review', () => {
    /** Every way a request reaches Trinity, with what decides its answer. */
    type Lane = [label: string, validation: 'required' | 'legacy' | undefined, start: () => ReturnType<typeof run>,
      decidedBy: 'review' | 'wording' | 'gamingEvidenceClaims' | 'gamingGameplaySelection'];
    const lanes: Lane[] = [
      ['a build answer by default', undefined, () => run('build'), 'review'],
      ['a meta answer by default', undefined, () => run('meta'), 'review'],
      ['a guide answer by default', undefined, () => run('guide'), 'review'],
      ['a guide answer routed to the semantic lane', undefined, () => run('guide', knowledge(), { semanticLane: true }), 'review'],
      ['a guide answer in required mode', 'required', () => run('guide'), 'review'],
      ['a build answer in legacy mode', 'legacy', () => run('build'), 'wording'],
      ['a meta answer in legacy mode', 'legacy', () => run('meta'), 'wording'],
      ['a closed passage selection in legacy mode', 'legacy', () => run('guide'), 'gamingEvidenceClaims'],
      ['a closed execution procedure by default', undefined, () => run('guide', knowledge(sidestep, null), {}, sidestepQuestion), 'gamingGameplaySelection'],
      ['a closed execution procedure in legacy mode', 'legacy', () => run('guide', knowledge(sidestep, null), {}, sidestepQuestion), 'gamingGameplaySelection']
    ];
    const select = (validation: string | undefined) =>
      validation === undefined ? unsetRuntimeEnv(flag) : writeRuntimeEnv(flag, validation);
    /** The audit requests of a delivered answer. A printed procedure needs all three like prose. */
    const expectedAudits = (validation: string | undefined) => validation === 'legacy' ? [] : SEMANTIC_AUDIT_FORMATS;
    beforeEach(() => {
      generate.mockImplementation(writer);
      audit(read(statement, { says: 'block a strike then immediately dodge left', evidence: ['block a strike then immediately dodge left'] }));
    });

    it.each(lanes)('delivers with the control that decided it, and reports every answer of the legacy checks: %s', async (_label, validation, start, decidedBy) => {
      select(validation);
      const info = jest.spyOn(logger, 'info').mockImplementation(() => undefined);
      const warn = jest.spyOn(logger, 'warn').mockImplementation(() => undefined);
      const result = await start();
      expect(generate).toHaveBeenCalledTimes(1);
      expect(audits()).toEqual(expectedAudits(validation));
      expect(logged(warn, 'gaming.evidence_validation.legacy')).toHaveLength(validation === 'legacy' ? 1 : 0);
      expect(logged(info, 'gaming.evidence_reading.completed')).toHaveLength(validation === 'legacy' ? 0 : 1);
      expect(logged(info, 'gaming.evidence_judge.completed')).toHaveLength(validation === 'legacy' ? 0 : 1);
      if (decidedBy === 'wording') return;
      // The reviewed answer and the closed rendering are both really delivered.
      expect(result.data.fallbackReason).toBeUndefined();
      // Each delivery states which control decided it, for the workflow that hands it on.
      expect(presented(result)?.factualIntegrity).toBe(validation !== 'legacy' ? 'semantic_evidence_v1'
        : decidedBy === 'gamingGameplaySelection' ? 'gameplay_selection_v1' : 'evidence_claims_v1');
      expect(Boolean(presented(result)?.evidenceReading)).toBe(validation !== 'legacy');
      expect(result.data.response).toContain(decidedBy === 'review' ? answer
        : decidedBy === 'gamingEvidenceClaims' ? 'Rotate the brass wheel to raise the floodgate.' : 'block a strike then immediately dodge left');
    });

    it.each([
      ['the review', SEMANTIC_JUDGE_FORMAT], ['the counter-review', SEMANTIC_COUNTER_FORMAT]
    ] as const)('withholds a printed procedure that %s disputes, although the reading tied it to the question', async (_label, format) => {
      const info = jest.spyOn(logger, 'info').mockImplementation(() => undefined);
      const says = 'block a strike then immediately dodge left';
      const accepting = read(statement, { says, evidence: [says] });
      // The text is genuine. What it is about is a matter of meaning, and one model that overlooks it does not decide it.
      audit(accepting, { [format]: request => semanticAuditReply(request, read({ says, evidence: [says], verdict: 'UNSUPPORTED', reason: 'DIFFERENT_SUBJECT' })) });
      const result = await run('guide', knowledge(sidestep, null), {}, sidestepQuestion);
      expect(optionsOf(generate.mock.calls[0][0])).toHaveProperty('gamingGameplaySelection');
      expect(audits()).toEqual(SEMANTIC_AUDIT_FORMATS);
      expect(presented(result)).toBeUndefined();
      expect(result.data.response).not.toContain('dodge left');
      expect(result.data.fallbackReason).toBe('GAMING_ANSWER_REJECTED');
      expect(logged(info, 'gaming.evidence_judge.completed')).toEqual([['gaming.evidence_judge.completed', expect.objectContaining({ status: 'UNSUPPORTED', unit: 1 })]]);
    });

    it('prints no procedure from evidence that the reading refuses', async () => {
      audit(read(statement));
      const result = await run('guide', knowledge(sidestep, null), {}, sidestepQuestion);
      expect(generate).not.toHaveBeenCalled();
      expect(audits()).toEqual([SEMANTIC_READING_FORMAT]);
      expect(presented(result)).toBeUndefined();
      expect(result.data.response).not.toContain('dodge left');
    });

    it.each([
      ['ties another line to the question', 'The left dodge after a block is safest at dusk.', {}],
      ['finds a restriction that the closed text leaves out', 'It works only while the tide is low.', { conditions: ['works only while the tide is low'] }]
    ] as const)('has a procedure written and reviewed as prose when the reading %s', async (_label, beside, change) => {
      const prose = 'Block a strike and dodge left at once. The tide has to be low, and dusk is safest.';
      const evidence = 'conditions' in change ? ['immediately dodge left', beside.slice(3)] : [beside];
      const tied = read({ says: 'dodge left at once', evidence, ...change, ...('conditions' in change ? { conditions: [...change.conditions] } : {}) },
        { says: 'The tide has to be low', evidence });
      tied.request[0].text = sidestepQuestion;
      audit(tied);
      generate.mockImplementation(async request => completed(deliverDraftedGamingAnswer(optionsOf(request), prose + ' [1]')));
      const selected = knowledge(sidestep, sidestep + '\n' + beside);
      const result = await run('guide', selected, {}, sidestepQuestion);
      expect(optionsOf(generate.mock.calls[0][0])).not.toHaveProperty('gamingGameplaySelection');
      expect(audits()).toEqual(SEMANTIC_AUDIT_FORMATS);
      expect(presented(result)?.factualIntegrity).toBe('semantic_evidence_v1');
      expect(result.data.response).toContain(prose);
    });

    it('reviews prose about a patch like any other, unless the publisher\'s own text is printed', async () => {
      const reviewGamingClaim = jest.fn(() => true as const);
      const patch = (validation?: 'legacy') => {
        select(validation);
        generate.mockClear(); review.mockClear();
        return runGameplayPipeline({ prompt: question, game, mode: 'guide', guideUrls: [], auditEnabled: false },
          { knowledge: knowledge(), current: true, requireRequestCoverage: true, reviewGamingClaim } as never, { client: {} as never, skipStoredRetrieval: true });
      };
      const result = await patch();
      expect(audits()).toEqual(SEMANTIC_AUDIT_FORMATS);
      expect(optionsOf(generate.mock.calls[0][0])).toMatchObject({ gamingEvidenceReview: true });
      // The wording checks of the rollback mode do not stand in for the review.
      expect(optionsOf(generate.mock.calls[0][0])).not.toHaveProperty('reviewGamingClaim');
      expect(presented(result)?.factualIntegrity).toBe('semantic_evidence_v1');
      expect(reviewGamingClaim).not.toHaveBeenCalled();
      await patch('legacy');
      expect(audits()).toEqual([]);
      expect(optionsOf(generate.mock.calls[0][0])).toMatchObject({ reviewGamingClaim });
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
      expect(audits()).toEqual(expectedAudits(validation));
    });

    it.each(lanes)('reports prose Trinity rejects for claimed service activity by whether it was under review: %s', async (_label, validation, start, decidedBy) => {
      select(validation);
      const info = jest.spyOn(logger, 'info').mockImplementation(() => undefined);
      const error = jest.spyOn(logger, 'error').mockImplementation(() => undefined);
      generate.mockImplementation(async () => { throw new TrinityStructuredOutputError('unsupported_claim'); });
      const result = await start();
      expect(generate).toHaveBeenCalledTimes(1);
      expect(audits()).toEqual(validation === 'legacy' ? [] : [SEMANTIC_READING_FORMAT]);
      expect(logged(info, 'gaming.evidence_judge.completed')).toEqual([]);
      expect(presented(result)).toBeUndefined();
      const failures = logged(error, 'gaming.provider.error');
      expect(failures).toHaveLength(1);
      expect(failures[0][1]).toMatchObject({ errorCode: 'TRINITY_STRUCTURED_OUTPUT_INVALID' });
      if (validation !== 'legacy') {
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
      const failures = [new TrinityStructuredOutputError('schema_mismatch'), new TrinityStructuredOutputError('empty_output'),
        Object.assign(new Error('Another component.'), { code: 'ANOTHER_CODE', reason: 'unsupported_claim' })];
      for (const failure of failures) {
        generate.mockImplementation(async () => { throw failure; });
        const result = await run('build');
        expect(result.data.fallbackReason).toBe('GAMING_PROVIDER_ERROR');
      }
      expect(audits()).toEqual(failures.map(() => SEMANTIC_READING_FORMAT));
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
        expect(audits()).toEqual(SEMANTIC_AUDIT_FORMATS);
        expect(offered().passages.map(passage => offeredLines(passage).map(([, line]) => line))).toEqual(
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
      audit(read(rewordedStatement), { [SEMANTIC_JUDGE_FORMAT]: request => semanticAuditReply(request,
        read({ ...rewordedStatement, verdict: 'UNSUPPORTED', reason: 'DIFFERENT_SUBJECT' })) });
      const result = await run(mode, knowledge(reworded, null), { semanticLane: true });
      expect(result.data.fallbackReason).toBeDefined();
      expect(result.data.response).not.toContain(rewordedAnswer);
      expect(presented(result)).toBeUndefined();
      expect(generate).toHaveBeenCalledTimes(1);
      expect(audits()).toEqual(SEMANTIC_AUDIT_FORMATS);
      expect(logged(info, 'gaming.evidence_judge.completed')).toEqual([['gaming.evidence_judge.completed', expect.objectContaining({
        status: 'UNSUPPORTED', reason: 'OTHER_THING', audit: 'review', unit: 1, supportPending: true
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
