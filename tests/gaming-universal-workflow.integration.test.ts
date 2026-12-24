import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { Readable } from 'node:stream';
import { gamingAcquisitionAxios } from './testUtils/gamingAcquisitionFixtures.js';
import { gamingUniversalIdentityFixtures, gamingUniversalIdentityHtml } from './fixtures/gaming-universal-identity.js';
import { gamingIndependentWorkflowFixtures } from './fixtures/gaming-independent-workflow.js';
import { GAMING_CLEAR_PRESENTATION_POLICY_VERSION } from '../src/shared/gaming/gamingPromptCore.js';
import { inspectGamingFinalRequest } from './testUtils/gamingPresentationFixtures.js';
import { isControlQuestion, readOfferedSemanticReading, readOfferedSourceNumbers, semanticReviewResponseText, writeAuthoredBlocks,
  SEMANTIC_COUNTER_FORMAT, SEMANTIC_JUDGE_FORMAT, SEMANTIC_READING_FORMAT, type AuthoredReading } from './testUtils/gamingSemanticJudgeModel.js';
import { resolveGamingRegistryGame } from '../src/shared/gaming/gamingGameRegistry.js';
import type { GamingHybridResponse } from '../src/shared/gaming/gamingHybridContract.js';

const mockHttp = jest.fn();
const mockProvider = jest.fn();
const forbiddenWrite = jest.fn(async () => { throw new Error('Persistent writes are forbidden in this synthetic fixture.'); });
const forbiddenDatabase = jest.fn(async () => { throw new Error('Database access is forbidden in this synthetic fixture.'); });
const mockMemory = jest.fn(() => ({ relevantEntries: [], contextSummary: '', accessLog: [] }));
const stages: string[] = [];
/** The audit requests by the place they take in a run, and every request behind one delivered answer. */
const AUDIT_STAGES: Record<string, string> = { [SEMANTIC_READING_FORMAT]: 'reading', [SEMANTIC_JUDGE_FORMAT]: 'review', [SEMANTIC_COUNTER_FORMAT]: 'counter-review' };
const ANSWER_STAGES = ['reading', 'intake', 'reasoning', 'final', 'review', 'counter-review'];
const finalRequests: ReturnType<typeof inspectGamingFinalRequest>[] = [];
let answerSentences: readonly string[] = [];
let expectedQuestion = '';
// What a careful reader finds on the acquired page for each part of the question and for each drafted statement.
let reviewReading: AuthoredReading = { statements: [], request: [] };
let currentHtml = '';
let invalidCitation = false;
let clock = Date.parse('2026-10-14T12:00:00.000Z');

// These are synthetic acquisition/provider transports and empty corpus/memory
// reads. Real resolver attestation, extraction, identity/applicability, CLEAR,
// coverage, selection, hybrid revision/recovery, Trinity stages and answer
// binding run. Provider drafts and final responses are synthetic fixtures.
jest.unstable_mockModule('axios', () => ({ default: gamingAcquisitionAxios(mockHttp) }));
jest.unstable_mockModule('node:dns/promises', () => ({ Resolver: class {
  async resolve4() { return ['93.184.216.34']; }
  async resolve6() { return []; }
  cancel() {}
} }));
jest.unstable_mockModule('@services/openai/clientBridge.js', () => ({ getOpenAIClientOrAdapter: () => ({ client: {
  responses: { create: mockProvider }, models: { retrieve: async (id: string) => ({ id }) }
} }) }));
jest.unstable_mockModule('@services/memoryAware.js', () => ({ getMemoryContext: mockMemory, storePattern: forbiddenWrite }));
jest.unstable_mockModule('../src/core/logic/trinityJudgedFeedback.js', () => ({ recordTrinityJudgedFeedback: forbiddenWrite }));
jest.unstable_mockModule('@services/selfImprove/controller.js', () => ({ runSelfImproveCycle: forbiddenWrite }));
jest.unstable_mockModule('../src/core/db/client.js', () => ({
  getPool: () => ({ query: forbiddenDatabase, connect: forbiddenDatabase }), isDatabaseConnected: () => true,
  initializeDatabase: forbiddenDatabase, closePoolIfCurrent: jest.fn(), close: jest.fn(), getStatus: jest.fn()
}));
jest.unstable_mockModule('../src/core/db/index.js', () => ({
  getPool: () => ({ query: forbiddenDatabase, connect: forbiddenDatabase }), isDatabaseConnected: () => true,
  query: forbiddenDatabase, transaction: forbiddenDatabase
}));

const { createGamingHybridWorkflow } = await import('../src/services/gamingHybridKnowledge.js');
const { evaluateGamingHybridCandidates } = await import('../src/services/gamingHybridCandidates.js');
const { logger } = await import('../src/platform/logging/structuredLogging.js');
const { resetSafetyRuntimeStateForTests } = await import('../src/services/safety/runtimeState.js');
const { resetTrinitySelfHealingStateForTests } = await import('../src/services/selfImprove/selfHealingV2.js');
const contractVersion = 'gaming-hybrid-v2';
// URL paths and submitted metadata contain no acquired game identity.
const url = 'https://guides.example.org/universal/fixture';
const context = { actorKey: 'universal-transient-synthetic-fixture' };
const reviewedFixtures = [...gamingUniversalIdentityFixtures, ...gamingIndependentWorkflowFixtures];
// An ordinary word needs an explicit acquired game declaration. This source
// assertion comes from the synthetic document, never from submitted metadata.
const reviewedHtml: typeof gamingUniversalIdentityHtml = (fixture, options = {}) =>
  gamingUniversalIdentityHtml(fixture, options).replace(/<p>In /gu, '<p>In the game ');
const env = {
  ARCANOS_GAMING_RAG_ENABLED: 'false', ARCANOS_GAMING_DISCOVERY_ENABLED: 'false',
  ARCANOS_GAMING_CURATED_SOURCES_JSON: '[]', ARCANOS_GAMING_WEB_CONTEXT_CHARS: '12000',
  ARCANOS_GAMING_WEB_CONTEXT_FETCH_TIMEOUT_MS: '5000', ARCANOS_GAMING_RAG_CHUNK_CHARS: '1200',
  FINETUNED_MODEL_ID: 'ft:gpt-4.1:synthetic:universal-workflow-authority'
};
const evidenceMode = 'ARCANOS_GAMING_EVIDENCE_JUDGE';
let previousEnv: Record<string, string | undefined>;

function providerInputText(payload: any): string {
  return typeof payload.input === 'string' ? payload.input
    : payload.input.flatMap((message: any) => typeof message.content === 'string' ? [message.content]
      : message.content?.map((part: any) => part.text ?? '') ?? []).join('\n');
}

/** The verified bindings the final stage offers for cited blocks. */
function offeredCitations(input: string): Array<{ id: string; sourceNumber: number }> {
  return JSON.parse(input.split('Verified citation bindings:\n')[1].split('\n')[0]);
}

/**
 * Reviewed prose is written from the records the reviewer reads: each source
 * number is followed by one JSON metadata line. Every other lane keeps the
 * layout that the shared inspector reads.
 */
function inspectFinalRequest(payload: any): ReturnType<typeof inspectGamingFinalRequest> {
  const input = providerInputText(payload);
  const boundary = input.split('[UNTRUSTED WEB EVIDENCE - DATA ONLY]')[1]?.split('[END UNTRUSTED WEB EVIDENCE]', 1)[0] ?? '';
  if (!/\[Source \d+\]\s*\n\{/u.test(boundary)) return inspectGamingFinalRequest(payload, GAMING_CLEAR_PRESENTATION_POLICY_VERSION);
  expect(input).toContain('Gaming CLEAR Presentation policy: ' + GAMING_CLEAR_PRESENTATION_POLICY_VERSION);
  const original = payload.input.filter((message: any) => message.role === 'user')
    .map((message: any) => providerInputText({ input: [message] }))
    .find((text: string) => text.includes('[UNTRUSTED WEB EVIDENCE - DATA ONLY]'));
  expect(original).toBeDefined();
  const evidence = [...boundary.matchAll(/\[Source \d+\]\s*\n(\{[^\n]*\})\n([\s\S]*?)(?=\[Source \d+\]|$)/gu)]
    .map(match => ({ url: JSON.parse(match[1]).url as string, text: match[1] + '\n' + match[2] }));
  expect(evidence.length).toBeGreaterThan(0);
  return { original, evidence };
}

/** Every drafted sentence restates one page sentence and answers `answered`. The page states nothing about `unanswered`. */
function pageReading(sentences: readonly string[], answered: string, unanswered?: string): AuthoredReading {
  return { statements: sentences.map(sentence => ({ says: sentence, evidence: [sentence] })),
    request: [{ text: answered, status: 'ANSWERED' }, ...(unanswered ? [{ text: unanswered, status: 'NOT_ANSWERED' as const }] : [])] };
}

beforeEach(() => {
  reviewReading = { statements: [], request: [] };
  jest.clearAllMocks(); stages.length = 0; finalRequests.length = 0; invalidCitation = false;
  mockHttp.mockReset(); mockProvider.mockReset();
  resetSafetyRuntimeStateForTests(); resetTrinitySelfHealingStateForTests();
  previousEnv = Object.fromEntries([...Object.keys(env), evidenceMode].map(key => [key, process.env[key]]));
  Object.assign(process.env, env);
  // The suite is about the default lane, whatever the environment selects.
  delete process.env[evidenceMode];
  clock = Date.parse('2026-10-14T12:00:00.000Z');
  jest.useFakeTimers({ doNotFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'setImmediate',
    'clearImmediate', 'nextTick', 'hrtime', 'performance', 'queueMicrotask'] });
  jest.setSystemTime(clock);
  jest.spyOn(logger, 'info').mockImplementation(() => undefined);
  jest.spyOn(logger, 'warn').mockImplementation(() => undefined);
  jest.spyOn(logger, 'error').mockImplementation(() => undefined);
  jest.spyOn(console, 'log').mockImplementation(() => undefined);
  mockHttp.mockImplementation(async (target: string, options: any) => {
    expect(new URL(target).hostname).toBe('93.184.216.34');
    expect(options).toMatchObject({ maxRedirects: 0, proxy: false, responseType: 'stream' });
    expect(options.headers).not.toHaveProperty('Authorization');
    expect(options.headers).not.toHaveProperty('Cookie');
    clock += 25; jest.setSystemTime(clock);
    return { status: 200, data: currentHtml, headers: { 'content-type': 'text/html' } };
  });
  mockProvider.mockImplementation(async (payload: any) => {
    const input = providerInputText(payload);
    const answer = `${answerSentences.join(' ')} [Source 1]`;
    let text: string;
    const citesBlocks = payload.text?.format?.name === 'gaming_prose_citations_v1';
    const review = semanticReviewResponseText(payload, reviewReading);
    if (review !== undefined) {
      const stage = AUDIT_STAGES[payload.text.format.name];
      stages.push(stage);
      if (stage === 'reading') {
        // The evidence reader sees the whole question in its own parts, and no answer.
        const offered = readOfferedSemanticReading(providerInputText({ input: payload.input.filter((message: any) => message.role === 'user') }));
        expect(offered.question.map(([, words]) => words).filter(words => !isControlQuestion(words)).join(' ')).toBe(expectedQuestion);
      } else expect(input).toContain(expectedQuestion);
      text = review;
    } else if (payload.text?.format?.type === 'json_schema' && !citesBlocks) {
      stages.push('reasoning');
      expect(input).toContain(expectedQuestion);
      for (const sentence of answerSentences) expect(input).toContain(sentence);
      text = JSON.stringify({ reasoning_steps: [], assumptions: [], constraints: [], tradeoffs: [],
        alternatives_considered: [], chosen_path_justification: '', response_mode: 'answer',
        achievable_subtasks: ['answer using acquired synthetic passages'], blocked_subtasks: [], user_visible_caveats: [],
        claim_tags: [], final_answer: answer });
    } else if (stages.at(-1) === 'reading') {
      // A writer is asked only after the evidence was read.
      stages.push('intake');
      expect(input).toContain(expectedQuestion);
      text = 'Task: answer the requested mechanic using Source 1 and retain its scope and qualifications.';
    } else {
      const finalRequest = inspectFinalRequest(payload);
      finalRequests.push(finalRequest);
      for (const sentence of answerSentences) {
        expect(finalRequest.evidence.some(chunk => chunk.text.includes(sentence))).toBe(true);
      }
      stages.push('final');
      expect(input).toContain(expectedQuestion);
      for (const sentence of answerSentences) expect(input).toContain(sentence);
      text = invalidCitation ? answer.replace('[Source 1]', '[Source 99]') : answer;
      if (citesBlocks) {
        // The cited-block contract binds the same draft to its source by identifier.
        text = JSON.stringify({ blocks: writeAuthoredBlocks([{ text: answerSentences.join(' '), cites: [url] }],
          offeredCitations(input), readOfferedSourceNumbers(input)) });
      }
    }
    return { id: `synthetic-universal-${stages.at(-1)}`, model: payload.model, status: 'completed',
      output_text: text, output: [{ type: 'message', role: 'assistant', content: [{ type: 'output_text', text, annotations: [] }] }],
      usage: { input_tokens: 400, output_tokens: 150, total_tokens: 550 } };
  });
});
/** What the pipeline reported about a reply it did not deliver. */
const providerFailures = () => jest.mocked(logger.error).mock.calls.filter(([event]) => event === 'gaming.provider.error').map(([, details]) => details);
afterEach(() => {
  // A model double that throws is an outage, and an outage withholds every answer. No refusal here may rest on one.
  expect(jest.mocked(logger.info).mock.calls.filter(([event]) => event === 'gaming.evidence_judge.unavailable')).toEqual([]);
  expect(forbiddenWrite).not.toHaveBeenCalled(); expect(forbiddenDatabase).not.toHaveBeenCalled();
  for (const [key, value] of Object.entries(previousEnv)) {
    if (value === undefined) delete process.env[key]; else process.env[key] = value;
  }
  jest.restoreAllMocks(); jest.useRealTimers(); resetSafetyRuntimeStateForTests(); resetTrinitySelfHealingStateForTests();
});

function harness(query: Record<string, unknown>) {
  const retrieve = jest.fn(async () => ({ context: '', sources: [], evidence: [], sourceKnown: false }));
  const workflow = createGamingHybridWorkflow({ retrieve, ingest: forbiddenWrite as never, now: () => clock });
  const start = () => workflow.query({ contractVersion, idempotencyKey: 'universal-query-001',
    mode: 'guide', storagePolicy: 'transient_only', ...query }, context);
  const submit = (state: GamingHybridResponse, key = 'universal-submit-001', sourceUrl = url,
    caller = context, candidate = {}) => workflow.candidates({
    contractVersion, workflowId: state.workflowId, expectedRevision: state.revision,
    discoveryType: state.discovery?.type ?? 'gameplay_evidence', idempotencyKey: key, candidates: [{ url: sourceUrl, ...candidate }]
  }, caller);
  return { retrieve, workflow, start, submit };
}

describe('universal acquired evidence through actual hybrid-v2 and Trinity stages (synthetic providers)', () => {
  it('includes eight requested games plus a synthetic title absent from the production registry', () => {
    expect(new Set(gamingUniversalIdentityFixtures.map(fixture => fixture.game)).size).toBe(9);
    expect(resolveGamingRegistryGame('Copperwind Loom')).toBeUndefined();
    for (const fixture of gamingIndependentWorkflowFixtures) expect(resolveGamingRegistryGame(fixture.game)).toBeUndefined();
  });

  it.each(reviewedFixtures)('answers $game / $genre from its novel generic topic without a class or registry override', async fixture => {
    currentHtml = reviewedHtml(fixture, { furniture: true,
      ...(gamingIndependentWorkflowFixtures.includes(fixture) ? { title: `${fixture.topic} guide` } : {}) });
    // A guide answers the requested mechanic, not every section of the article.
    answerSentences = fixture.mode === 'guide' ? fixture.sentences.slice(0, 1) : fixture.sentences;
    expectedQuestion = fixture.question;
    reviewReading = pageReading(answerSentences, fixture.question);
    const run = harness({ game: fixture.game, question: fixture.question, mode: fixture.mode });
    const initial = await run.start();
    expect(initial.body).toMatchObject({ nextAction: 'search', evidenceSelected: false });
    expect(mockProvider).not.toHaveBeenCalled();
    const final = await run.submit(initial.body);
    expect(final.body).toMatchObject({ contractVersion, revision: 1, nextAction: 'answer', state: 'answer_ready',
      coverageSatisfied: true, evidenceSelected: true, missingCoverage: [], answer: { provenance: 'arcanos-trinity' } });
    // A guide is written in blocks, which the server prints with the number of their source. Build advice carries the draft's own marker.
    if (fixture.mode === 'guide') expect(final.body.answer!.response).toBe(`${answerSentences.join(' ')} [1]`);
    else expect(final.body.answer!.response).toContain(`${answerSentences.join(' ')} [Source 1]`);
    for (const sentence of answerSentences) expect(final.body.answer!.response).toContain(sentence);
    expect(final.body.answer!.sources).toEqual([expect.objectContaining({ url, sourceId: final.body.selectedCandidateIds![0] })]);
    expect(stages).toEqual(ANSWER_STAGES);
    expect(finalRequests[0].original).toContain(fixture.game);
    expect(finalRequests[0].original).not.toContain('"class":');
    expect(finalRequests[0].original).not.toContain('"role":');
    expect(finalRequests[0].evidence.every(chunk => final.body.answer!.sources.some(source => source.url === chunk.url))).toBe(true);
    expect(JSON.stringify(finalRequests[0].evidence)).not.toMatch(/FURNITURE_ONLY/u);
    expect(JSON.stringify(finalRequests[0].evidence)).not.toContain(`In the game ${fixture.unrelatedGame},`);
    // The article is read whole, its unrelated section included. The answer holds none of it.
    expect(JSON.stringify(finalRequests[0].evidence)).toContain('UNRELATED_ARTICLE_SECTION');
    expect(final.body.answer!.response).not.toContain('UNRELATED_ARTICLE_SECTION');
    expect(mockHttp).toHaveBeenCalledTimes(1);
    expect(mockProvider).toHaveBeenCalledTimes(ANSWER_STAGES.length);
    expect(await run.submit(initial.body)).toEqual(final);
    expect((await run.submit(initial.body, 'new-operation-after-answer')).body.reason).toBe('WORKFLOW_CLOSED');
    expect((await run.submit(initial.body, 'universal-submit-001', `${url}-changed`)).body.reason).toBe('IDEMPOTENCY_CONFLICT');
    expect((await run.submit(final.body, 'other-actor', url, { actorKey: 'different-universal-actor' })).body.reason).toBe('WORKFLOW_UNAVAILABLE');
    expect(mockHttp).toHaveBeenCalledTimes(1); expect(mockProvider).toHaveBeenCalledTimes(ANSWER_STAGES.length);
  });

  it.each(gamingUniversalIdentityFixtures.filter(fixture => fixture.mode === 'guide'))
  ('leaves a statement of the page which the question does not ask for out of a $game guide', async fixture => {
    currentHtml = reviewedHtml(fixture);
    const [requested] = fixture.sentences;
    answerSentences = [requested, 'The desk ledger lists stationery deliveries and archive shelf labels.'];
    expectedQuestion = fixture.question;
    // The page states both, and only the first one answers the question.
    const page = pageReading(answerSentences, '');
    reviewReading = { statements: page.statements.map((statement, index) => index ? { ...statement, unasked: true } : statement), request: [{ text: fixture.question, status: 'ANSWERED', answeredBy: [requested] }] };
    const run = harness({ game: fixture.game, question: fixture.question, mode: fixture.mode });
    const initial = await run.start();
    const final = await run.submit(initial.body);
    // What was asked for arrives complete, and nothing is said about the remark. The answer as written is still not accepted.
    expect(final.body).toMatchObject({ state: 'answer_ready', nextAction: 'answer', reason: 'ACCEPTED_EVIDENCE', coverageSatisfied: true, missingCoverage: [] });
    expect(final.body.answer!.response).toBe(requested + ' [1]');
    expect(jest.mocked(logger.info).mock.calls.filter(([event]) => event === 'gaming.evidence_judge.completed').map(([, details]) => details))
      .toEqual([expect.objectContaining({ status: 'INTEGRITY_CHECK', reason: 'STRAY', unit: 2, statements: 2, upheld: 1, outcome: 'VERIFIED', removedStatements: 1 })]);
    expect(stages).toEqual(ANSWER_STAGES);
  });

  it.each(gamingUniversalIdentityFixtures.flatMap(fixture => ['missing', 'comparison'].map(scope => ({ fixture, scope }))))
  ('rejects $fixture.game generic topics with $scope game scope even when caller hints claim the game', async ({ fixture, scope }) => {
    currentHtml = gamingUniversalIdentityHtml(fixture, { scope: scope as 'missing' | 'comparison' });
    const run = harness({ game: fixture.game, question: fixture.question, mode: fixture.mode });
    const initial = await run.start();
    const final = await run.submit(initial.body, undefined, undefined, context,
      { claimedGame: fixture.game, title: `${fixture.game} guide` });
    expect(final.body).toMatchObject({ nextAction: 'search', evidenceSelected: false, coverageSatisfied: false });
    expect(final.body.candidates![0]).toMatchObject({ decision: 'rejected', reasonCodes: ['GAME_IDENTITY_UNVERIFIED'] });
    expect(final.body.answer).toBeUndefined();
    expect(mockProvider).not.toHaveBeenCalled();
  });

  it.each(reviewedFixtures)('refuses $game after bounded wrong-game recovery', async fixture => {
    currentHtml = gamingUniversalIdentityHtml(fixture, { scope: 'wrong' });
    const run = harness({ game: fixture.game, question: fixture.question, mode: fixture.mode });
    const initial = await run.start();
    const first = await run.submit(initial.body);
    expect(first.body.candidates![0]).toMatchObject({ decision: 'rejected', reasonCodes: ['GAME_MISMATCH'] });
    expect(first.body).toMatchObject({ revision: 1, nextAction: 'search', evidenceSelected: false,
      discovery: { recoveryRemaining: 1 } });
    const final = await run.submit(first.body, 'wrong-game-recovery', `${url}-replacement`);
    expect(final.body).toMatchObject({ revision: 2, nextAction: 'stop', evidenceSelected: false,
      coverageSatisfied: false, selectedCandidateIds: [], selectedEvidenceIds: [], discovery: { recoveryRemaining: 0 } });
    expect(final.body.answer).toBeUndefined();
    expect(final.body.candidates!.every(candidate => candidate.reasonCodes.includes('GAME_MISMATCH'))).toBe(true);
    expect(mockHttp).toHaveBeenCalledTimes(2); expect(mockProvider).not.toHaveBeenCalled();
  });

  it.each(reviewedFixtures)('searches once more for a part of the $game question that no page answers, and then delivers the rest and names the part', async fixture => {
    currentHtml = reviewedHtml(fixture);
    const question = `${fixture.question} Explain luminescent cartography.`;
    // The page answers the first part and says nothing about the second.
    answerSentences = fixture.sentences; expectedQuestion = question;
    reviewReading = pageReading(answerSentences, fixture.question, 'Explain luminescent cartography.');
    const run = harness({ game: fixture.game, question, mode: fixture.mode });
    const initial = await run.start();
    const first = await run.submit(initial.body);
    expect(first.body).toMatchObject({ revision: 1, state: 'discovery_required', nextAction: 'search', coverageSatisfied: false,
      evidenceSelected: true, discovery: { recoveryRemaining: 1 }, reason: 'QUESTION_COVERAGE_INSUFFICIENT',
      missingCoverage: ['explain luminescent cartography'] });
    expect(first.body.answer).toBeUndefined();
    // The reading finds the gap, and no writer is asked.
    expect(stages).toEqual(['reading']);
    expect(['accepted_transient', 'eligible_for_ingestion']).toContain(first.body.candidates![0].decision);
    expect((await run.submit(initial.body, 'stale-during-recovery')).body.reason).toBe('STALE_WORKFLOW_REVISION');
    const final = await run.submit(first.body, 'insufficient-recovery', `${url}-replacement`);
    // No search is left. The pages answer the first part, and the answer says what it leaves open.
    const notice = 'This answer does not cover this part of your question: explain luminescent cartography.';
    expect(final.body).toMatchObject({ revision: 2, state: 'answer_ready', nextAction: 'answer', reason: 'ACCEPTED_PARTIAL_EVIDENCE', coverageSatisfied: false,
      gapAssessmentStatus: 'assessed', missingCoverage: ['explain luminescent cartography'], qualification: expect.stringContaining(notice) });
    for (const sentence of answerSentences) expect(final.body.answer!.response).toContain(sentence);
    expect(final.body.answer!.response.endsWith(notice)).toBe(true);
    expect((await run.submit(final.body, 'third-round', `${url}-third`)).body.reason).toBe('WORKFLOW_CLOSED');
    // The first round costs one reading and no draft. Refused submissions request nothing.
    expect(stages).toEqual(['reading', ...ANSWER_STAGES]);
    expect(mockHttp).toHaveBeenCalledTimes(2); expect(mockProvider).toHaveBeenCalledTimes(1 + ANSWER_STAGES.length);
  });

  it.each(gamingUniversalIdentityFixtures)('does not promote an ambiguous foreign bare scope as $game', async fixture => {
    currentHtml = gamingUniversalIdentityHtml(fixture, { scope: 'bare_wrong' });
    const run = harness({ game: fixture.game, question: fixture.question, mode: fixture.mode });
    const initial = await run.start();
    const final = await run.submit(initial.body);
    expect(final.body).toMatchObject({ evidenceSelected: false, coverageSatisfied: false });
    expect(final.body.candidates![0].decision).toBe('rejected');
    expect(final.body.answer).toBeUndefined();
    expect(mockProvider).not.toHaveBeenCalled();
  });

  it.each(gamingUniversalIdentityFixtures.filter(fixture => ['farm-layout', 'unknown-resonance'].includes(fixture.id)))
  ('withholds the $game answer when the final completion cites a nonexistent source', async fixture => {
    currentHtml = gamingUniversalIdentityHtml(fixture);
    answerSentences = fixture.sentences; expectedQuestion = fixture.question; invalidCitation = true;
    // The page states the answer, so only the citation can withhold it.
    reviewReading = pageReading(answerSentences, fixture.question);
    const run = harness({ game: fixture.game, question: fixture.question, mode: fixture.mode });
    const initial = await run.start();
    const final = await run.submit(initial.body);
    // The citation is checked before a review is paid for.
    expect(stages).toEqual(['reading', 'intake', 'reasoning', 'final']);
    expect(final.body).toMatchObject({ state: 'temporarily_unavailable', nextAction: 'stop', reason: 'INVALID_GENERATED_ANSWER' });
    expect(providerFailures()).toEqual([expect.objectContaining({ generationFailure: 'citation_rejected' })]);
    expect(final.body.answer).toBeUndefined();
    expect(mockProvider).toHaveBeenCalledTimes(4);
    expect(await run.submit(initial.body)).toEqual(final);
    expect(mockProvider).toHaveBeenCalledTimes(4);
  });

  it.each([
    { name: 'platform', metadata: '<p>Platforms: PlayStation 5.</p>', query: { platform: 'PC' }, reason: 'PLATFORM_MISMATCH' },
    { name: 'edition', metadata: '<p>Edition: Remastered.</p>', query: { edition: 'base-game' }, reason: 'EDITION_CONFLICT' }
  ])('keeps explicit $name contradictions terminal for an unregistered game', async ({ metadata, query, reason }) => {
    const fixture = gamingUniversalIdentityFixtures.at(-1)!;
    currentHtml = gamingUniversalIdentityHtml(fixture, { metadata });
    const run = harness({ game: fixture.game, question: fixture.question, mode: fixture.mode, ...query });
    const initial = await run.start();
    const final = await run.submit(initial.body);
    expect(final.body.candidates![0]).toMatchObject({ decision: 'rejected', reasonCodes: [reason] });
    expect(final.body.answer).toBeUndefined();
    expect(mockProvider).not.toHaveBeenCalled();
  });

  it('retains the acquisition deadline for an unknown game before any provider or persistence effect', async () => {
    const fixture = gamingUniversalIdentityFixtures.at(-1)!;
    currentHtml = gamingUniversalIdentityHtml(fixture);
    mockHttp.mockImplementationOnce(async () => {
      clock += 5_001; jest.setSystemTime(clock);
      const data = Object.assign(Readable.from([currentHtml]), { rawHeaders: ['content-type', 'text/html'] });
      data.on('error', () => undefined);
      return { status: 200, data, headers: { 'content-type': 'text/html' } };
    });
    const run = harness({ game: fixture.game, question: fixture.question, mode: fixture.mode });
    const initial = await run.start();
    const final = await run.submit(initial.body);
    expect(final.body.candidates![0]).toMatchObject({ decision: 'rejected', reasonCodes: ['SOURCE_TIMEOUT'] });
    expect(final.body.evidenceSelected).toBe(false);
    expect(final.body.answer).toBeUndefined();
    expect(mockHttp).toHaveBeenCalledTimes(1); expect(mockProvider).not.toHaveBeenCalled();
  });

  it('does not promote unsupported arbitrary table headers into a verified novel mechanic', async () => {
    const fixture = gamingUniversalIdentityFixtures.at(-1)!;
    // Generic identity does not broaden the closed structured-claim adapters.
    // An intact DOM row is not automatically supported gameplay evidence. It
    // is shown to the reading, which finds no answer in it. Nothing is written.
    currentHtml = `<html><head><title>${fixture.game} guide</title></head><body><article>`
      + `<h1>${fixture.game} guide</h1><p>Game: ${fixture.game}.</p>`
      + '<table><tr><th>Spindle</th><th>Braid</th><th>Pulse</th></tr>'
      + '<tr><td>lumen spindle</td><td>unlinked braid</td><td>ravel pulse</td></tr></table></article></body></html>';
    reviewReading = pageReading([], fixture.question);
    reviewReading.request[0].status = 'NOT_ANSWERED';
    const run = harness({ game: fixture.game, question: fixture.question, mode: fixture.mode });
    const initial = await run.start();
    const final = await run.submit(initial.body);
    expect(final.body).toMatchObject({ nextAction: 'search', coverageSatisfied: false, reason: 'QUESTION_COVERAGE_INSUFFICIENT' });
    expect(final.body.candidates![0].decision).toBe('accepted_transient');
    expect(final.body.answer).toBeUndefined();
    // The row is shown to the reading, which finds no answer in it. Nothing is written.
    expect(stages).toEqual(['reading']);
  });

  it('does not turn an unknown game identity into official current-patch authority', async () => {
    const fixture = gamingUniversalIdentityFixtures.at(-1)!;
    currentHtml = gamingUniversalIdentityHtml(fixture, { metadata: '<p>Patch: 1.0.</p>' });
    // Exercise the real candidate phase's authority boundary directly. Workflow
    // phase/revision checks are separate and cannot grant publisher authority.
    const final = await evaluateGamingHybridCandidates({ game: fixture.game,
      prompt: `What is the current patch in ${fixture.game}?`, mode: 'guide', protocolVersion: contractVersion,
      discoveryType: 'currentness_verification', candidates: [{ url }] }, context);
    expect(final.accepted).toEqual([]);
    expect(final.knowledge.sources).toEqual([]);
    expect(final.decisions[0]).toMatchObject({ decision: 'rejected', reasonCodes: ['REVIEWED_OFFICIAL_CURRENTNESS_SOURCE_REQUIRED'] });
    expect(mockProvider).not.toHaveBeenCalled();
    expect(mockHttp).not.toHaveBeenCalled();
  });

  it.each([gamingUniversalIdentityFixtures[0], gamingIndependentWorkflowFixtures[0]])
  ('selects only independently acquired $game evidence beside a competing source', async fixture => {
    const goodHtml = reviewedHtml(fixture, { furniture: true });
    const wrongHtml = reviewedHtml({ ...fixture, game: fixture.unrelatedGame,
      unrelatedGame: fixture.game, topic: 'Conflicting movement' });
    const syntheticTransport = mockHttp.getMockImplementation()!;
    mockHttp.mockImplementation(async (target: string, options: any) => {
      currentHtml = new URL(target).pathname.endsWith('/competing') ? wrongHtml : goodHtml;
      return syntheticTransport(target, options);
    });
    answerSentences = fixture.sentences.slice(0, 1); expectedQuestion = fixture.question;
    reviewReading = pageReading(answerSentences, fixture.question);
    const run = harness({ game: fixture.game, question: fixture.question, mode: fixture.mode });
    const initial = await run.start();
    const final = await run.workflow.candidates({ contractVersion, workflowId: initial.body.workflowId,
      expectedRevision: initial.body.revision, idempotencyKey: 'mixed-candidates', discoveryType: 'gameplay_evidence',
      candidates: [{ url }, { url: `${url}/competing` }] }, context);
    expect(final.body).toMatchObject({ state: 'answer_ready', evidenceSelected: true, coverageSatisfied: true });
    expect(final.body.candidates![1]).toMatchObject({ decision: 'rejected', reasonCodes: ['GAME_MISMATCH'] });
    expect(final.body.selectedCandidateIds).toEqual([final.body.candidates![0].candidateId]);
    expect(final.body.answer!.sources).toEqual([expect.objectContaining({ url })]);
    // The answer rests on the accepted source alone and cites it.
    expect(final.body.answer!.response).toBe(`${answerSentences.join(' ')} [1]`);
    expect(final.body.answer!.response).not.toContain(fixture.unrelatedGame);
    expect(JSON.stringify(finalRequests[0].evidence)).not.toContain(fixture.unrelatedGame);
    expect(finalRequests[0].evidence.every(chunk => chunk.url === url)).toBe(true);
    expect(mockHttp).toHaveBeenCalledTimes(2); expect(stages).toEqual(ANSWER_STAGES);
  });

  it('withholds mixed acquired identities despite misleading URL and frontend claims', async () => {
    const fixture = gamingIndependentWorkflowFixtures[0];
    currentHtml = reviewedHtml(fixture, { title: 'Elden Ring Nightreign strategy' });
    answerSentences = fixture.sentences.slice(0, 1); expectedQuestion = fixture.question;
    const run = harness({ game: fixture.game, question: fixture.question });
    const initial = await run.start();
    const misleadingUrl = `${url}/fallout-76`;
    const final = await run.submit(initial.body, 'misleading-source', misleadingUrl, context,
      { claimedGame: 'Elden Ring', title: 'Fallout 76 guide' });
    expect(final.body).toMatchObject({ state: 'discovery_required', revision: 1, coverageSatisfied: false, evidenceSelected: false });
    expect(final.body.candidates![0]).toMatchObject({ decision: 'rejected', reasonCodes: ['GAME_MISMATCH'] });
    expect(final.body.answer).toBeUndefined();
    expect(mockProvider).not.toHaveBeenCalled();
    const stopped = await run.submit(final.body, 'misleading-recovery', `${misleadingUrl}-replacement`);
    expect(stopped.body).toMatchObject({ nextAction: 'stop', revision: 2, coverageSatisfied: false, evidenceSelected: false });
    expect(mockProvider).not.toHaveBeenCalled();
  });
});
