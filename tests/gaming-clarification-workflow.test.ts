import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { readFileSync } from 'node:fs';
import { gamingAcquisitionAxios } from './testUtils/gamingAcquisitionFixtures.js';
import { SEMANTIC_AUDIT_FORMATS, SEMANTIC_READING_FORMAT, semanticReviewCompletion, type AuthoredReading } from './testUtils/gamingSemanticJudgeModel.js';
import { GAMING_CLEAR_DIMENSIONS } from '../src/shared/gaming/gamingClearPolicy.js';
import type { GamingHybridResponse } from '../src/shared/gaming/gamingHybridContract.js';

const guideUrl = 'https://guides.example.org/elden-ring/early-samurai';
const guideHtml = readFileSync(new URL('./fixtures/gaming-samurai-guide.html', import.meta.url), 'utf8');
const mockHttp = jest.fn();
const mockTrinity = jest.fn();
const mockAudit = jest.fn();
jest.unstable_mockModule('axios', () => ({ default: gamingAcquisitionAxios(mockHttp) }));
jest.unstable_mockModule('node:dns/promises', () => ({ Resolver: class {
  async resolve4() { return ['93.184.216.34']; }
  async resolve6() { return []; }
  cancel() {}
} }));
jest.unstable_mockModule('@services/openai/clientBridge.js', () => ({ getOpenAIClientOrAdapter: () => ({ client: {} }) }));
jest.unstable_mockModule('@core/logic/trinityWritingPipeline.js', () => ({ runTrinityWritingPipeline: mockTrinity }));
jest.unstable_mockModule('@services/openai/chatFallbacks.js', () => ({
  createSingleChatCompletion: mockAudit, createChatCompletionWithFallback: jest.fn(), ensureModelMatchesExpectation: jest.fn()
}));
const { createGamingHybridWorkflow } = await import('../src/services/gamingHybridKnowledge.js');
const { evaluateGamingHybridCandidates } = await import('../src/services/gamingHybridCandidates.js');
const { resolveGamingUserDecisionGap } = await import('../src/shared/gaming/gamingRetrievalPolicy.js');
const { logger } = await import('../src/platform/logging/structuredLogging.js');
const actor = { actorKey: 'clarification-fixture-owner', requestId: 'clarification-fixture-request' };
const contractVersion = 'gaming-hybrid-v2';
const query = { contractVersion, idempotencyKey: 'clarification-query', game: 'Elden Ring', mode: 'build', class: 'Samurai',
  progressPoint: 'just exited the tutorial', question: 'Recommend an early-game Samurai katana build.' };
const empty = { context: '', sources: [], evidence: [], sourceKnown: false };
const env = { ARCANOS_GAMING_RAG_ENABLED: 'false', ARCANOS_GAMING_DISCOVERY_ENABLED: 'false',
  ARCANOS_GAMING_CURATED_SOURCES_JSON: '[]', ARCANOS_GAMING_WEB_CONTEXT_CHARS: '12000', ARCANOS_GAMING_RAG_CHUNK_CHARS: '1200' };
let previous: Record<string, string | undefined>;
// How a careful reader judges the draft. Unset, the draft is declared supported: each of its sentences is one the guide states.
let reading: AuthoredReading | undefined;
const auditFormats = () => mockAudit.mock.calls.map(([, params]: any) => params.responsesTextFormat?.name);

beforeEach(() => {
  jest.clearAllMocks();
  reading = undefined;
  previous = Object.fromEntries(Object.keys(env).map(key => [key, process.env[key]]));
  Object.assign(process.env, env);
  jest.spyOn(logger, 'info').mockImplementation(() => undefined);
  jest.spyOn(logger, 'warn').mockImplementation(() => undefined);
  jest.spyOn(logger, 'error').mockImplementation(() => undefined);
  mockHttp.mockImplementation(async () => ({ status: 200, headers: { 'content-type': 'text/html' }, data: guideHtml }));
  mockAudit.mockImplementation(async (_client: unknown, params: any) => {
    const review = semanticReviewCompletion(params, reading);
    if (review) return review;
    const refs = JSON.parse(params.messages[1].content).evidence.map((item: any) => item.chunkId);
    return { choices: [{ finish_reason: 'stop', message: { content: JSON.stringify({
      dimensions: Object.fromEntries(GAMING_CLEAR_DIMENSIONS.map(name => [name, {
        status: 'evaluated', score: 4.5, reasonCodes: ['SUPPORTED_FIXTURE'], evidenceRefs: refs.slice(0, 8), unresolvedFacts: []
      }])), findings: []
    }) } }], usage: { prompt_tokens: 400, completion_tokens: 150, total_tokens: 550 } };
  });
  mockTrinity.mockImplementation(async (request: any) => {
    // Build advice gets no passage catalog, so its prose is checked against the
    // selected stats passage. The earlier draft also advised the Smithing Stones
    // upgrade, which that evidence does not contain, so it was not deliverable.
    const result = 'The Uchigatana requires 11 Strength and 15 Dexterity, so the starting Samurai can already use it. '
      + 'Prioritize Vigor toward 20 for early survival, then add Endurance if stamina or equipment load limits you. '
      + 'Put later points into Dexterity toward 20 as you continue a katana build. [Source 1]';
    return { result, gamingPresentationPolicy: request.context.runOptions.gamingPresentationPolicy, meta: { provider: { finishReason: 'stop' } } };
  });
});
afterEach(() => {
  for (const [key, value] of Object.entries(previous)) {
    if (value === undefined) delete process.env[key]; else process.env[key] = value;
  }
  jest.restoreAllMocks();
});

function harness() {
  let clock = Date.now();
  const retrieve = jest.fn(async () => empty);
  const evaluateCandidates = jest.fn<typeof evaluateGamingHybridCandidates>(async (input, context) => {
    const result = await evaluateGamingHybridCandidates(input, context);
    clock += 250;
    return { ...result, acquisitionWorkMs: 250 };
  });
  const workflow = createGamingHybridWorkflow({ retrieve, evaluateCandidates, now: () => clock });
  const submit = (body: GamingHybridResponse, suffix = 'initial') => workflow.candidates({ contractVersion,
    workflowId: body.workflowId, expectedRevision: body.revision, idempotencyKey: `clarification-source-${suffix}`,
    discoveryType: 'gameplay_evidence', candidates: [{ url: guideUrl + (suffix === 'initial' ? '' : `/${suffix}`) }] }, actor);
  return { workflow, retrieve, evaluateCandidates, submit, advance: (ms: number) => { clock += ms; } };
}

describe('Gaming user decisions retain the acquired evidence workflow', () => {
  it.each([
    ['bleed and pure Dexterity', 'pure Dexterity', 'Do you prefer bleed or pure Dexterity?'],
    ['single katana and dual wield', 'single katana', 'Do you prefer single katana or dual wield?'],
    ['aggressive and defensive', 'defensive', 'Do you prefer aggressive or defensive?']
  ])('clarifies %s once and resumes selected artifacts without acquisition or budget renewal', async (alternatives, preference, question) => {
    const run = harness();
    const request = { ...query, question: `${query.question} I'm undecided between ${alternatives}.` };
    const initial = await run.workflow.query(request, actor);
    expect(initial.body.frontendOutcome).toBe('need_new_source');
    const clarified = await run.submit(initial.body);
    expect(clarified.body).toMatchObject({ workflowId: initial.body.workflowId, revision: 1,
      frontendOutcome: 'clarification_required', nextAction: 'clarify', evidenceSelected: true,
      // What the guide states about the question is read once the player has chosen, so nothing is claimed here.
      coverageSatisfied: false, missingCoverage: [], gapAssessmentStatus: 'not_assessed', clarification: question,
      discovery: { round: 1, recoveryRemaining: 1, remainingCandidateUrls: 5, remainingTotalAcquisitionMs: 23_750,
        searchQueries: [], continuationRequired: false, nextSubmissionCandidateLimit: 0 } });
    expect(clarified.body.selectedCandidateIds).toHaveLength(1);
    expect(clarified.body.selectedEvidenceIds!.length).toBeGreaterThan(0);
    expect(clarified.body.candidates).toEqual([expect.objectContaining({ candidateId: clarified.body.selectedCandidateIds![0], url: guideUrl })]);
    expect(clarified.body.clarification!.match(/\?/gu)).toHaveLength(1);
    expect(mockTrinity).not.toHaveBeenCalled(); expect(mockAudit).not.toHaveBeenCalled();
    const continuation = { ...request, workflowId: clarified.body.workflowId, expectedRevision: clarified.body.revision,
      idempotencyKey: 'clarification-answer', constraints: [preference] };
    const resumed = await run.workflow.query(continuation, actor);
    expect(resumed.body).toMatchObject({ workflowId: initial.body.workflowId, revision: 2,
      frontendOutcome: 'answer_ready', evidenceSelected: true, coverageSatisfied: true, missingCoverage: [],
      selectedCandidateIds: clarified.body.selectedCandidateIds, selectedEvidenceIds: clarified.body.selectedEvidenceIds,
      requirementSupport: [{ requirement: 'requested answer', candidateIds: clarified.body.selectedCandidateIds, evidenceIds: clarified.body.selectedEvidenceIds }],
      candidates: clarified.body.candidates });
    expect(resumed.body.answer!.sources.map(source => source.url)).toEqual([guideUrl]);
    expect(resumed.body.answer!.response).toMatch(/current.?patch compatibility.*(?:not|unverified|could not)/iu);
    // The guide is read once, and the build prose is written once and reviewed once.
    expect(mockTrinity).toHaveBeenCalledTimes(1); expect(auditFormats()).toEqual(SEMANTIC_AUDIT_FORMATS);
    expect(run.retrieve).toHaveBeenCalledTimes(1); expect(run.evaluateCandidates).toHaveBeenCalledTimes(1); expect(mockHttp).toHaveBeenCalledTimes(1);
    expect(await run.workflow.query(continuation, actor)).toEqual(resumed);
    // A replayed continuation returns the stored answer without another draft or review.
    expect(mockTrinity).toHaveBeenCalledTimes(1); expect(auditFormats()).toEqual(SEMANTIC_AUDIT_FORMATS);
    expect((await run.submit(resumed.body, 'after-answer')).body.reason).toBe('WORKFLOW_CLOSED');
  });

  it('keeps all search/recovery allowances after rejecting a changed scope during clarification', async () => {
    const run = harness();
    const request = { ...query, question: `${query.question} I'm undecided between bleed and pure Dexterity.` };
    const initial = await run.workflow.query(request, actor);
    const clarified = await run.submit(initial.body);
    // A player constraint is context, never source evidence. The retained guide
    // cannot establish an explicitly requested expansion-only recommendation.
    const conflict = await run.workflow.query({ ...request, workflowId: clarified.body.workflowId, expectedRevision: 1,
      idempotencyKey: 'clarification-conflict', edition: 'Shadow of the Erdtree', constraints: ['pure Dexterity'] }, actor);
    expect(conflict.body.reason).toBe('QUERY_CONTEXT_CONFLICT');
    const unchanged = await run.workflow.query(request, actor);
    expect(unchanged.body).toMatchObject({ workflowId: clarified.body.workflowId, revision: 1,
      selectedCandidateIds: clarified.body.selectedCandidateIds, selectedEvidenceIds: clarified.body.selectedEvidenceIds,
      candidates: clarified.body.candidates, coverageSatisfied: false, discovery: clarified.body.discovery });
    expect(run.retrieve).toHaveBeenCalledTimes(1); expect(mockHttp).toHaveBeenCalledTimes(1);
  });

  it('asks one targeted question at a time for two unresolved choices without consuming recovery', async () => {
    const run = harness();
    const request = { ...query, question: `${query.question} I'm undecided between bleed and pure Dexterity. I'm undecided between single katana and dual wield.` };
    const initial = await run.workflow.query(request, actor); const first = await run.submit(initial.body);
    expect(first.body.clarification).toBe('Do you prefer bleed or pure Dexterity?');
    const second = await run.workflow.query({ ...request, workflowId: first.body.workflowId, expectedRevision: 1,
      idempotencyKey: 'clarification-first-choice', constraints: ['pure Dexterity'] }, actor);
    expect(second.body).toMatchObject({ workflowId: first.body.workflowId, revision: 2,
      frontendOutcome: 'clarification_required', clarification: 'Do you prefer single katana or dual wield?',
      evidenceSelected: true, coverageSatisfied: false, selectedCandidateIds: first.body.selectedCandidateIds,
      selectedEvidenceIds: first.body.selectedEvidenceIds, discovery: first.body.discovery });
    const final = await run.workflow.query({ ...request, workflowId: first.body.workflowId, expectedRevision: 2,
      idempotencyKey: 'clarification-second-choice', constraints: ['pure Dexterity', 'single katana'] }, actor);
    expect(final.body).toMatchObject({ workflowId: first.body.workflowId, revision: 3, frontendOutcome: 'answer_ready' });
    // Neither question is written or reviewed. The answer after the second choice is written once and reviewed once.
    expect(mockTrinity).toHaveBeenCalledTimes(1); expect(auditFormats()).toEqual(SEMANTIC_AUDIT_FORMATS);
    expect(mockHttp).toHaveBeenCalledTimes(1); expect(run.retrieve).toHaveBeenCalledTimes(1);
  });

  it('does not classify missing factual evidence as a player preference or discard an admitted contribution', async () => {
    const run = harness();
    const request = { ...query, question: 'Recommend early-game Samurai katana weapon configuration and secret cavern upgrade route. I am undecided between bleed and pure Dexterity.' };
    // The guide states every sentence of the draft and names no secret cavern. The player's indecision asks for no fact.
    const stats = ['The Uchigatana requires 11 Strength and 15 Dexterity', 'Prioritize Vigor toward 20 for early survival',
      'Put later points into Dexterity toward 20'];
    reading = { statements: stats.map(sentence => ({ says: sentence, evidence: [sentence] })), request: [
      { text: 'Recommend early-game Samurai katana weapon configuration', status: 'ANSWERED', answeredBy: stats },
      { text: 'and secret cavern upgrade route.', status: 'NOT_ANSWERED' },
      { text: 'I am undecided between bleed and pure Dexterity.', status: 'CONTEXT' }] };
    const initial = await run.workflow.query(request, actor);
    const asked = await run.submit(initial.body);
    // Whether the guide covers the secret cavern is a question of meaning, decided by reading the guide. The only
    // question put to the player is the choice they stated, before that. The missing fact is never asked of them.
    expect(asked.body).toMatchObject({ frontendOutcome: 'clarification_required', nextAction: 'clarify',
      clarification: 'Do you prefer bleed or pure Dexterity?', discovery: { round: 1, recoveryRemaining: 1 } });
    expect(asked.body.clarification).not.toMatch(/cavern|upgrade|route/iu);
    expect(asked.body.missingCoverage).toEqual([]);
    expect(mockTrinity).not.toHaveBeenCalled(); expect(mockAudit).not.toHaveBeenCalled();
    const result = await run.workflow.query({ ...request, workflowId: asked.body.workflowId, expectedRevision: asked.body.revision,
      idempotencyKey: 'clarification-answer', constraints: ['pure Dexterity'] }, actor);
    // An unanswered part withholds the complete answer and hands over to discovery within the unchanged recovery budget.
    expect(result.body).toMatchObject({ frontendOutcome: 'need_new_source', coverageSatisfied: false, nextAction: 'search',
      state: 'discovery_required', reason: 'QUESTION_COVERAGE_INSUFFICIENT', discovery: { round: 1, recoveryRemaining: 1 } });
    expect(result.body.answer).toBeUndefined();
    expect(result.body.candidates![0].candidateId).toBeDefined();
    expect(result.body.clarification).toBeUndefined();
    // The gap names the unanswered part in the player's own words, and nothing else.
    expect(result.body.missingCoverage).toEqual(['and secret cavern upgrade route']);
    // The reading finds the gap, before a draft is paid for.
    expect(mockTrinity).not.toHaveBeenCalled(); expect(auditFormats()).toEqual([SEMANTIC_READING_FORMAT]);
    expect(mockHttp).toHaveBeenCalledTimes(1);
  });

  it('asks a stated choice before drafting when the question and the guide share too few words for a closed selection', async () => {
    const run = harness();
    // The guide answers this question in other words, so the answer is written from the guide read whole and reviewed.
    const request = { ...query, question: 'Recommend early-game Samurai katana opening loadout and attribute allocation. I am undecided between bleed and pure Dexterity.' };
    const initial = await run.workflow.query(request, actor);
    const clarified = await run.submit(initial.body);
    expect(clarified.body).toMatchObject({ workflowId: initial.body.workflowId, revision: 1, frontendOutcome: 'clarification_required',
      nextAction: 'clarify', reason: 'REQUEST_CLARIFICATION_REQUIRED', evidenceSelected: true,
      clarification: 'Do you prefer bleed or pure Dexterity?', discovery: { round: 1, recoveryRemaining: 1 } });
    expect((logger.info as jest.Mock).mock.calls.filter(([event]) => String(event).startsWith('gaming.semantic_lane.'))
      .map(([event, fields]: any) => [event, fields.reason])).toEqual([['gaming.semantic_lane.entered', 'ELIGIBLE_REQUEST']]);
    // The player answers before any draft is written or reviewed.
    expect(mockTrinity).not.toHaveBeenCalled(); expect(mockAudit).not.toHaveBeenCalled();
    const continuation = { ...request, workflowId: clarified.body.workflowId, expectedRevision: clarified.body.revision,
      idempotencyKey: 'clarification-answer', constraints: ['pure Dexterity'] };
    const resumed = await run.workflow.query(continuation, actor);
    expect(resumed.body).toMatchObject({ workflowId: initial.body.workflowId, revision: 2, frontendOutcome: 'answer_ready',
      selectedCandidateIds: clarified.body.selectedCandidateIds });
    expect(resumed.body.clarification).toBeUndefined();
    expect(resumed.body.answer!.sources.map(source => source.url)).toEqual([guideUrl]);
    // The answer is written once and reviewed once, from the guide acquired before the question was asked.
    expect(mockTrinity).toHaveBeenCalledTimes(1); expect(auditFormats()).toEqual(SEMANTIC_AUDIT_FORMATS);
    expect(run.evaluateCandidates).toHaveBeenCalledTimes(1); expect(mockHttp).toHaveBeenCalledTimes(1);
    expect(await run.workflow.query(continuation, actor)).toEqual(resumed);
    expect(mockTrinity).toHaveBeenCalledTimes(1); expect(auditFormats()).toEqual(SEMANTIC_AUDIT_FORMATS);
  });

  it('answers a useful unspecified-edition Samurai request with an explicit unknown-patch qualification', async () => {
    const run = harness(); const initial = await run.workflow.query(query, actor);
    const result = await run.submit(initial.body);
    expect(result.body).toMatchObject({ frontendOutcome: 'answer_ready', evidenceSelected: true, coverageSatisfied: true });
    expect(result.body.clarification).toBeUndefined();
    expect(result.body.answer!.response).toMatch(/current.?patch compatibility.*(?:not|unverified|could not)/iu);
    // The build prose is written once and reviewed once.
    expect(mockTrinity).toHaveBeenCalledTimes(1); expect(auditFormats()).toEqual(SEMANTIC_AUDIT_FORMATS);
  });

  it('requires missing material patch evidence before asking an unresolved player preference', async () => {
    const run = harness(); const initial = await run.workflow.query({ ...query, requestedVersion: '1.12',
      question: `${query.question} I'm undecided between bleed and pure Dexterity.` }, actor);
    const result = await run.submit(initial.body);
    expect(result.body.frontendOutcome).toBe('need_new_source');
    expect(result.body.clarification).toBeUndefined(); expect(result.body.answer).toBeUndefined();
    expect(result.body.candidates![0].candidateId).toBeDefined();
    expect(mockTrinity).not.toHaveBeenCalled(); expect(mockAudit).not.toHaveBeenCalled();
  });

  it.each([
    ['wrong game', guideHtml.replaceAll('Elden Ring', 'Sekiro'), 'GAME_MISMATCH'],
    ['DLC-only', guideHtml.replace('Edition: base game.', 'Edition: Shadow of the Erdtree.').replace('It does not cover Shadow of the Erdtree or other expansion content.', 'This guide only covers Shadow of the Erdtree expansion content.'), 'EDITION_CONFLICT']
  ])('rejects %s despite an unresolved player preference', async (_label, html, reason) => {
    mockHttp.mockImplementation(async () => ({ status: 200, headers: { 'content-type': 'text/html' }, data: html }));
    const run = harness(); const initial = await run.workflow.query({ ...query,
      question: `${query.question} Without DLC. I'm undecided between bleed and pure Dexterity.` }, actor);
    const result = await run.submit(initial.body);
    expect(result.body.candidates![0]).toMatchObject({ decision: 'rejected', reasonCodes: expect.arrayContaining([reason]) });
    expect(result.body.clarification).toBeUndefined(); expect(result.body.answer).toBeUndefined();
    expect(mockTrinity).not.toHaveBeenCalled(); expect(mockAudit).not.toHaveBeenCalled();
  });

  it('fences clarification continuation by actor, revision, scope, policy, expiry and payload idempotency', async () => {
    const run = harness(); const request = { ...query, question: `${query.question} I'm undecided between bleed and pure Dexterity.` };
    const initial = await run.workflow.query(request, actor); const clarified = await run.submit(initial.body);
    const continuation = { ...request, workflowId: clarified.body.workflowId, expectedRevision: 1,
      idempotencyKey: 'clarification-fenced-answer', constraints: ['pure Dexterity'] };
    expect((await run.workflow.query(continuation, { actorKey: 'another-owner' })).body.reason).toBe('WORKFLOW_UNAVAILABLE');
    expect((await run.workflow.query({ ...continuation, expectedRevision: 0 }, actor)).body.reason).toBe('STALE_WORKFLOW_REVISION');
    for (const changes of [{ game: 'Sekiro' }, { question: 'Recommend a DLC build.' }, { storagePolicy: 'auto_store_approved' },
      { spoilerTolerance: 'full' }, { requestedVersion: '1.12' }, { class: 'Astrologer' }])
      expect((await run.workflow.query({ ...continuation, ...changes }, actor)).body.reason).toBe('QUERY_CONTEXT_CONFLICT');
    expect((await run.workflow.query({ ...continuation, constraints: ['bleed', 'pure Dexterity'] }, actor)).body.reason).toBe('CLARIFICATION_UNRESOLVED');
    const result = await run.workflow.query(continuation, actor);
    expect(result.body.frontendOutcome).toBe('answer_ready');
    expect((await run.workflow.query({ ...continuation, constraints: ['bleed'] }, actor)).body.reason).toBe('IDEMPOTENCY_CONFLICT');
    expect(mockTrinity).toHaveBeenCalledTimes(1); expect(mockHttp).toHaveBeenCalledTimes(1);
    run.advance(10 * 60_000);
    expect((await run.workflow.query({ ...continuation, idempotencyKey: 'clarification-expired' }, actor)).body.reason).toBe('WORKFLOW_UNAVAILABLE');
  });

  it('preserves comparison requests as factual work and honors an already selected preference', () => {
    const input = { game: query.game, mode: 'build' as const, prompt: "Recommend Samurai katana build. I'm undecided between bleed and pure Dexterity." };
    expect(resolveGamingUserDecisionGap({ ...input, constraints: ['pure Dexterity'] }).clarification).toBeUndefined();
    expect(resolveGamingUserDecisionGap({ ...input, prompt: 'Compare bleed versus pure Dexterity.' })).toEqual({ prompt: 'Compare bleed versus pure Dexterity.' });
    expect(resolveGamingUserDecisionGap({ ...input, prompt: query.question }).clarification).toBeUndefined();
    for (const prompt of [
      'I am unsure about star maps and navigation. Explain both mechanics.',
      'Should I use sun crystals or moon crystals?',
      'I am torn between A and B and need both locations.',
      'I am undecided between whether to mine crystals or how to trade them.'
    ]) expect(resolveGamingUserDecisionGap({ ...input, prompt })).toEqual({ prompt });
    const prompt = "Help with a build. I'm undecided between Sunrise and Shifting Mist.";
    expect(resolveGamingUserDecisionGap({ prompt, role: 'Sun' }).clarification).toBeDefined();
    expect(resolveGamingUserDecisionGap({ prompt, role: 'SM' }).clarification).toBeUndefined();
    for (const constraint of ["I'm still undecided about bleed", 'do not use aggressive', 'not pure Dexterity', 'bleed or pure Dexterity'])
      expect(resolveGamingUserDecisionGap({ ...input, constraints: [constraint] }).clarification).toBeDefined();
  });
});
