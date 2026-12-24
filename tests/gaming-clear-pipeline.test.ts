import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { GAMING_SOURCE_POLICY_VERSION, GAMING_FRESHNESS_DEFAULTS } from '../src/shared/gaming/gamingFreshnessCore.js';
import type { GamingStoredKnowledgeContext } from '../src/shared/gaming/gamingStoredEvidenceCore.js';
import { GAMING_UNVERIFIED_GUIDE_WARNING } from '../src/shared/gaming/gamingFreshnessDisposition.js';
import { hasBoundGamingClearAnswer } from '../src/shared/gaming/gamingClearAnswerBinding.js';
import { hasBoundGamingPresentedAnswer } from '../src/shared/gaming/gamingPresentedAnswerBinding.js';
import { deliverDraftedGamingAnswer, gamingPassageClaim, readOfferedGamingPassages, type GamingEvidenceClaim,
  type OfferedGamingPassage } from './testUtils/gamingEvidenceSelectionModel.js';
import { SEMANTIC_AUDIT_FORMATS, SEMANTIC_READING_FORMAT, semanticReviewCompletion, type AuthoredReading } from './testUtils/gamingSemanticJudgeModel.js';
const runTrinityWritingPipeline = jest.fn();
const createSingleChatCompletion = jest.fn();
jest.unstable_mockModule('@core/logic/trinityWritingPipeline.js', () => ({ runTrinityWritingPipeline }));
jest.unstable_mockModule('@services/openai/chatFallbacks.js', () => ({ createSingleChatCompletion }));
jest.unstable_mockModule('@services/openai/clientBridge.js', () => ({ getOpenAIClientOrAdapter: () => ({ client: {} }) }));
jest.unstable_mockModule('@services/openai/credentialProvider.js', () => ({
  getClearAuditModel: () => 'gpt-6-luna', getClearAuditEscalationModel: () => 'gpt-6.1-sol'
}));
jest.unstable_mockModule('@services/gamingSourceIngestion.js', () => ({ buildStoredGamingKnowledgeContext: jest.fn() }));
const { runGameplayPipeline } = await import('../src/services/gamingPipeline.js');
const { ResponseComposerAgent } = await import('../src/services/gamingAgents.js');
const { logger } = await import('../src/platform/logging/structuredLogging.js');

const text = 'Lantern Vale guide: after restoring the Tide Hall pump, turn the west valve to open the return route. The valve is beside the pump.';
const answer = 'After restoring the Tide Hall pump, turn the west valve to open the return route. [Source 1]';
// In the legacy rollback a guide answer is the acquired passage as the server prints it: the model only selects it.
const printed = `${text} [1]`;
const input = { game: 'Lantern Vale', mode: 'guide' as const, prompt: 'How do I open the return route?', guideUrls: [], auditEnabled: false,
  currentArea: 'Tide Hall', lastCompletedObjective: 'restored pump', spoilerMode: 'none' as const, answerDepth: 'concise' as const };
const knowledge = () => ({ context: `[Source 1]\n${text}`, sourceKnown: true,
  sources: [{ sourceId: 'source-1', url: 'https://example.com/guide', sourceType: 'guide', game: 'Lantern Vale', fetchedAt: '2026-09-09T12:00:00.000Z', snippet: text }],
  evidence: [{ sourceId: 'source-1', revisionId: 'revision-1', recordId: 'chunk-1', recordType: 'guide' as const,
    publicUrl: 'https://example.com/guide', text, lexicalScore: 1, combinedScore: 1, provenance: { fetchedAt: '2026-09-09T12:00:00.000Z' } }] });
const presentationPolicy = 'gaming-clear-presentation/v1' as const;
const completedProvider = { provider: { finishReason: 'stop', responseStatus: 'completed' } };
function presented(result: string) {
  return { result, gamingPresentationPolicy: presentationPolicy, fallbackFlag: false,
    dryRun: false, activeModel: 'synthetic', meta: completedProvider };
}
let candidateAnswer = answer;
type TrinityRequest = { context: { runOptions: Parameters<typeof deliverDraftedGamingAnswer>[0] } };
/** What the Trinity run returns for a drafted answer: the server rendering where a selection is offered. */
const drafted = (request: TrinityRequest, draft = candidateAnswer) => deliverDraftedGamingAnswer(request.context.runOptions, draft);
/** What the Trinity run returns for an explicit selection built from the one offered passage. */
const selected = (request: TrinityRequest, claims: (row: OfferedGamingPassage) => GamingEvidenceClaim[]) => {
  const contract = request.context.runOptions!.gamingEvidenceClaims!;
  return contract.render(JSON.stringify({ claims: claims(readOfferedGamingPassages(contract.sourceCatalog)[0]) }));
};
type ReviewRequest = Parameters<typeof semanticReviewCompletion>[0];
/** Answers only the evidence reading and the two reviews; any other completion request is a retired audit. */
const reviewWith = (reading?: AuthoredReading) => (_client: unknown, params: ReviewRequest) => {
  const review = semanticReviewCompletion(params, reading);
  if (!review) throw new Error('The retired Gaming answer audit was dispatched.');
  return review;
};
const completionFormats = () => createSingleChatCompletion.mock.calls.map(call => (call[1] as ReviewRequest).responsesTextFormat?.name);
const run = (overrides = {}, evidence = knowledge()) => runGameplayPipeline({ ...input, ...overrides }, { knowledge: evidence, current: true, qualification: '' });

describe('Gaming CLEAR presentation and independent pipeline delivery checks', () => {
  afterEach(() => jest.useRealTimers());
  beforeEach(() => {
    jest.clearAllMocks();
    candidateAnswer = answer;
    // The delivered drafts repeat the acquired passage word for word, so the careful models report them supported.
    createSingleChatCompletion.mockImplementation(reviewWith());
    runTrinityWritingPipeline.mockImplementation((request: TrinityRequest) => presented(drafted(request)));
  });

  it('preserves exact presented citations through the composer without a legacy approval marker', async () => {
    const result = await run();
    expect(result.data.response).toBe(answer);
    expect(result.data.fallbackReason).toBeUndefined();
    expect(completionFormats()).toEqual(SEMANTIC_AUDIT_FORMATS);
    expect(hasBoundGamingPresentedAnswer(result.data)).toBe(true);
    expect(hasBoundGamingClearAnswer(result.data)).toBe(false);
    expect(JSON.stringify(result)).not.toContain('dimensionScores');
    const composed = ResponseComposerAgent.compose({ intent: { ...input, mode: 'build' } as never, backendEnvelope: result });
    expect(composed.data.response).toBe(answer);
  });

  it.each(['EU', 'US', undefined])('retains region %s through the independent applicability gate', async region => {
    const evidence: GamingStoredKnowledgeContext = knowledge();
    evidence.sources[0].freshnessMetadata = { id: 'source-1', game: input.game, url: evidence.sources[0].url,
      regions: ['EU'], fetchedAt: evidence.sources[0].fetchedAt, verifiedAt: evidence.sources[0].fetchedAt,
      metadataConfidence: 'content_extracted' };
    const result = await runGameplayPipeline({ ...input, prompt: 'Region-specific: How do I open the return route?', ...(region ? { region } : {}) },
      { knowledge: evidence, current: true, qualification: '' });
    if (region === 'EU') {
      expect(result.data.response).toBe(answer);
      expect(result.data.fallbackReason).toBeUndefined();
      expect(completionFormats()).toEqual(SEMANTIC_AUDIT_FORMATS);
      expect(runTrinityWritingPipeline).toHaveBeenCalledWith(expect.objectContaining({
        context: expect.objectContaining({ runOptions: expect.objectContaining({ gamingPresentationPolicy: presentationPolicy }) })
      }));
    } else {
      expect(result.data.fallbackReason).toBe('INTAKE_RETRIEVAL_FAILED');
      expect(runTrinityWritingPipeline).not.toHaveBeenCalled();
      expect(createSingleChatCompletion).not.toHaveBeenCalled();
    }
  });

  it('allows harmless acquired regional metadata without expanding applicability', async () => {
    const evidence: GamingStoredKnowledgeContext = knowledge();
    evidence.sources[0].freshnessMetadata = { id: 'source-1', game: input.game, url: evidence.sources[0].url,
      regions: ['EU'], fetchedAt: evidence.sources[0].fetchedAt, verifiedAt: evidence.sources[0].fetchedAt,
      metadataConfidence: 'content_extracted' };
    const result = await run({}, evidence);
    expect(result.data.response).toBe(answer);
    expect(result.data.fallbackReason).toBeUndefined();
    expect(runTrinityWritingPipeline).toHaveBeenCalledTimes(1);
    expect(completionFormats()).toEqual(SEMANTIC_AUDIT_FORMATS);
  });

  it('delivers an awkward supported draft even if a historical result includes a failing quality assessment', async () => {
    candidateAnswer = 'After restoring the Tide Hall pump, turn the WEST VALVE to open the return route. [Source 1]';
    runTrinityWritingPipeline.mockImplementationOnce((request: TrinityRequest) => ({
      ...presented(drafted(request)),
      gamingClearAudit: { decision: 'reject', findings: [{ code: 'PROFILE_FLOOR_NOT_MET', severity: 'blocking' }] }
    }));
    const result = await run();
    // No quality gate decides delivery.
    expect(result.data.response).toBe(candidateAnswer);
    expect(hasBoundGamingPresentedAnswer(result.data)).toBe(true);
    expect(hasBoundGamingClearAnswer(result.data)).toBe(false);
    expect(completionFormats()).toEqual(SEMANTIC_AUDIT_FORMATS);
    expect(JSON.stringify(result)).not.toContain('PROFILE_FLOOR_NOT_MET');
  });

  it('withholds an instruction whose prerequisite the draft omits', async () => {
    const info = jest.spyOn(logger, 'info').mockImplementation(() => {});
    try {
      candidateAnswer = 'Turn the west valve beside the pump to open the return route. [Source 1]';
      createSingleChatCompletion.mockImplementation(reviewWith({ statements: [{ says: 'Turn the west valve beside the pump',
        evidence: ['turn the west valve to open the return route'], conditions: ['after restoring the Tide Hall pump'], conditionsPreserved: false }],
      request: [{ text: input.prompt, status: 'ANSWERED' }] }));
      const result = await run();
      expect(result.data.fallbackReason).toBe('GAMING_ANSWER_REJECTED');
      expect(result.data.response).not.toContain('west valve');
      expect(hasBoundGamingPresentedAnswer(result.data)).toBe(false);
      expect(completionFormats()).toEqual(SEMANTIC_AUDIT_FORMATS);
      expect(info).toHaveBeenCalledWith('gaming.evidence_judge.completed', expect.objectContaining({ status: 'UNSUPPORTED', reason: 'CONDITION_MISSING' }));
    } finally {
      info.mockRestore();
    }
  });

  it('withholds completed text lacking server-owned presentation provenance', async () => {
    // The answer itself is supported here, so the missing provenance is the only defect.
    runTrinityWritingPipeline.mockImplementationOnce((request: TrinityRequest) => ({ result: drafted(request, answer), meta: completedProvider }));
    const result = await run();
    expect(result.data.response).not.toContain('west valve');
    expect(result.data.fallbackReason).toBeDefined();
    expect(hasBoundGamingPresentedAnswer(result.data)).toBe(false);
    expect(runTrinityWritingPipeline).toHaveBeenCalledTimes(1);
    expect(completionFormats()).toEqual([SEMANTIC_READING_FORMAT]);
  });

  const links = ['[Other guide](mailto:other@example.com)', '[Other guide][ref]\n\n[ref]: mailto:other@example.com'];

  const advice = () => runGameplayPipeline({ ...input, prompt: 'Which return route strategy should I use?', mode: 'build' },
    { knowledge: knowledge(), current: false, advisoryFreshnessAllowed: true, qualification: GAMING_UNVERIFIED_GUIDE_WARNING });

  it.each(links)('withholds guide and build prose that adds a non-source Markdown link to a cited answer (%s)', async link => {
    candidateAnswer = `${answer} ${link}`;
    for (const result of [await run(), await advice()]) {
      expect(result.data.fallbackReason).toBe('GAMING_ANSWER_REJECTED');
      expect(hasBoundGamingPresentedAnswer(result.data)).toBe(false);
      expect(result.data.response).not.toContain('mailto:');
      expect(result.data.response).not.toContain('west valve');
    }
    // The link check withholds each of them before a review is paid for.
    expect(completionFormats()).toEqual([SEMANTIC_READING_FORMAT, SEMANTIC_READING_FORMAT]);
  });

  it.each([
    ['double-quoted', '"Press the red button twice"'], ['single-quoted', "'Press the red button twice'"],
    ['parenthesised', '(Press the red button twice)']
  ])('delivers build prose without the %s hover title of a source link', async (_form, title) => {
    const sentence = 'After restoring the Tide Hall pump, turn the west valve to open the return route.';
    candidateAnswer = `${sentence} [1](https://example.com/guide ${title})`;
    const result = await advice();
    // The link and its source stay. The title is text that no source check reads.
    expect(result.data.response).toBe(`${GAMING_UNVERIFIED_GUIDE_WARNING}\n\n${sentence} [1](https://example.com/guide)`);
    expect(result.data.response).not.toContain('red button');
    expect(result.data.fallbackReason).toBeUndefined();
    expect(hasBoundGamingPresentedAnswer(result.data)).toBe(true);
    // A numbered reference written as a link to its own source is one citation, and the prose is reviewed once.
    expect(completionFormats()).toEqual(SEMANTIC_AUDIT_FORMATS);
  });

  it.each([
    { draft: 'WITHHELD_RESPONSE_TEXT. [Source 99]', fallbackReason: 'GAMING_ANSWER_REJECTED',
      expected: { generationFailure: 'citation_rejected', integrityFailure: 'CITATION_NOT_FOUND', errorCode: 'GAMING_PROVIDER_UNUSABLE_RESPONSE' } },
    { draft: 'I cannot provide that information.', fallbackReason: 'GAMING_PROVIDER_ERROR',
      expected: { generationFailure: 'unusable_response', generationResponseCheck: 'gameplay_content', errorCode: 'GAMING_PROVIDER_UNUSABLE_RESPONSE' } }
  ])('records bounded terminal delivery diagnostics at error level ($expected.generationFailure)', async ({ draft, fallbackReason, expected }) => {
    const errorLog = jest.spyOn(logger, 'error').mockImplementation(() => {});
    try {
      candidateAnswer = draft;
      const result = await run();
      expect(errorLog.mock.calls.filter(([message]) => message === 'gaming.provider.error').map(([, context]) => context)).toEqual([expect.objectContaining(expected)]);
      expect(JSON.stringify(errorLog.mock.calls)).not.toContain(draft);
      expect(result.data.fallbackReason).toBe(fallbackReason);
      expect(result.data.response).not.toContain(draft);
      expect(JSON.stringify(result.data)).not.toContain(expected.generationFailure);
      expect(completionFormats()).toEqual([SEMANTIC_READING_FORMAT]);
    } finally {
      errorLog.mockRestore();
    }
  });

  it('invalidates presentation attestation if the exact candidate changes after integrity checks', async () => {
    const result = await run();
    expect(hasBoundGamingPresentedAnswer(result.data)).toBe(true);
    result.data.response += '\nInvented mechanic.';
    expect(hasBoundGamingPresentedAnswer(result.data)).toBe(false);
    expect(completionFormats()).toEqual(SEMANTIC_AUDIT_FORMATS);
  });

  it('fails evidence identity before generation', async () => {
    const evidence = knowledge(); evidence.sources[0].game = 'Other Game';
    const result = await run({}, evidence);
    expect(result.data.fallbackReason).toBe('INTAKE_RETRIEVAL_FAILED');
    expect(runTrinityWritingPipeline).not.toHaveBeenCalled();
    expect(createSingleChatCompletion).not.toHaveBeenCalled();
  });

  it('clarifies missing progress without invoking a provider', async () => {
    const result = await run({ prompt: 'What next in Lantern Vale?', currentArea: undefined, lastCompletedObjective: undefined });
    expect(result.data.response).toContain('Where are you now');
    expect(runTrinityWritingPipeline).not.toHaveBeenCalled();
    expect(createSingleChatCompletion).not.toHaveBeenCalled();
  });

  it('keeps provider failure separate from completed presentation', async () => {
    runTrinityWritingPipeline.mockRejectedValue(new Error('synthetic generation failure'));
    const result = await run();
    expect(result.data.fallbackReason).toBe('GAMING_PROVIDER_ERROR');
    expect(completionFormats()).toEqual([SEMANTIC_READING_FORMAT]);
  });

  it('admits grounded early stat guidance in build mode without an advisory grant or current-patch claim', async () => {
    const passage = 'Lantern Vale starting Sentinel stat guidance: raise the Endurance attribute first for a larger stamina reserve. This initial stat allocation supports blocking while learning the starting area.';
    const evidence = knowledge();
    evidence.context = `[Source 1]\n${passage}`;
    evidence.sources[0].snippet = passage;
    evidence.evidence[0].text = passage;
    candidateAnswer = passage + ' [Source 1]';
    const result = await runGameplayPipeline({ ...input, mode: 'build', currentArea: undefined,
      lastCompletedObjective: undefined, prompt: 'Which attribute should a starting Sentinel raise first?' },
    { knowledge: evidence, current: false, qualification: '' });
    expect(result.data.fallbackReason).toBeUndefined();
    expect(result.data.response).toBe(candidateAnswer);
    expect(runTrinityWritingPipeline).toHaveBeenCalledTimes(1);
    // Build prose is delivered after exactly one semantic review.
    expect(completionFormats()).toEqual(SEMANTIC_AUDIT_FORMATS);
    expect(hasBoundGamingPresentedAnswer(result.data)).toBe(true);
  });

  it.each(['build', 'meta'] as const)('leaves an unsupported addition out of valid legacy %s advice', async mode => {
    candidateAnswer = answer + '\n\nThe valve also awards 500 bonus tokens. [Source 1]';
    // The guide states the valve instruction and says nothing about tokens.
    createSingleChatCompletion.mockImplementation(reviewWith({ statements: [
      { says: 'turn the west valve to open the return route', evidence: ['turn the west valve to open the return route'] },
      { says: 'The valve also awards 500 bonus tokens', verdict: 'UNSUPPORTED', reason: 'NOT_STATED' }],
    request: [{ text: 'Which return route strategy should I use?', status: 'ANSWERED' }] }));
    const result = await runGameplayPipeline({ ...input, mode, prompt: 'Which return route strategy should I use?' },
      { knowledge: knowledge(), current: false, advisoryFreshnessAllowed: true, qualification: GAMING_UNVERIFIED_GUIDE_WARNING });
    expect(runTrinityWritingPipeline).toHaveBeenCalledTimes(1);
    // The answer as written is refused. What is delivered of it has a binding of its own.
    expect(completionFormats()).toEqual(SEMANTIC_AUDIT_FORMATS);
    expect(result.data.fallbackReason).toBeUndefined();
    expect(result.data.response.startsWith(GAMING_UNVERIFIED_GUIDE_WARNING)).toBe(true);
    expect(result.data.response).toContain('turn the west valve to open the return route');
    expect(result.data.response).not.toContain('500');
    expect(result.data.response.endsWith('Some details could not be verified from the selected evidence.')).toBe(true);
    expect(hasBoundGamingPresentedAnswer(result.data)).toBe(true);
  });

  it('generates once from internally authorized advisory gameplay and binds the visible warning to the presented answer', async () => {
    const result = await runGameplayPipeline({ ...input, prompt: 'Which return route strategy should I use?', mode: 'build' },
      { knowledge: knowledge(), current: false, advisoryFreshnessAllowed: true, qualification: GAMING_UNVERIFIED_GUIDE_WARNING });
    expect(result.data.response).toBe(`${GAMING_UNVERIFIED_GUIDE_WARNING}\n\n${answer}`);
    expect(result.data.fallbackReason).toBeUndefined();
    expect(runTrinityWritingPipeline).toHaveBeenCalledTimes(1);
    // Build prose is delivered after exactly one semantic review.
    expect(completionFormats()).toEqual(SEMANTIC_AUDIT_FORMATS);
    expect(hasBoundGamingPresentedAnswer(result.data)).toBe(true);
    expect(hasBoundGamingPresentedAnswer(Object.assign(result.data, { response: answer }))).toBe(false);
  });

  it('never delivers fabricated current compatibility beside a gameplay recommendation that has adequate coverage', async () => {
    candidateAnswer = `${answer}\n\nThis strategy is compatible with the latest patch.`;
    const result = await runGameplayPipeline({ ...input, prompt: 'Which return route strategy should I use?', mode: 'build' },
      { knowledge: knowledge(), current: false, advisoryFreshnessAllowed: true, qualification: GAMING_UNVERIFIED_GUIDE_WARNING });
    // The claim is taken out by the server. What was reviewed is what is left, and the proof belongs to that text.
    expect(result.data.fallbackReason).toBeUndefined();
    expect(result.data.response).toBe(`${GAMING_UNVERIFIED_GUIDE_WARNING}\n\n${answer}\n\nSome details could not be verified from the selected evidence.`);
    expect(hasBoundGamingPresentedAnswer(result.data)).toBe(true);
    expect(result.data.response).not.toContain('compatible with the latest patch');
    expect(runTrinityWritingPipeline).toHaveBeenCalledTimes(1);
    expect(completionFormats()).toEqual(SEMANTIC_AUDIT_FORMATS);
  });

  it('blocks contradictory gameplay before generation despite the advisory grant', async () => {
    const evidence: GamingStoredKnowledgeContext = knowledge();
    const contradictory = { ...evidence.sources[0], sourceId: 'source-2', url: 'https://example.com/other-guide' };
    const metadata = { game: input.game, policyVersion: GAMING_SOURCE_POLICY_VERSION, patch: '1.0',
      fetchedAt: evidence.sources[0].fetchedAt, verifiedAt: evidence.sources[0].fetchedAt,
      category: 'specialist_guide', authority: 'specialist', currentness: 'none',
      durableAllowed: true, autoStoreAllowed: false, metadataConfidence: 'content_extracted' };
    evidence.sources[0].freshnessMetadata = { ...metadata, id: 'source-1', url: evidence.sources[0].url, mechanicValues: { 'valve turns': '2' } };
    contradictory.freshnessMetadata = { ...metadata, id: 'source-2', url: contradictory.url, mechanicValues: { 'valve turns': '3' } };
    evidence.sources.push(contradictory);
    const result = await runGameplayPipeline({ ...input, prompt: 'Which return route strategy should I use?', mode: 'build' },
      { knowledge: evidence, current: false, advisoryFreshnessAllowed: true, qualification: GAMING_UNVERIFIED_GUIDE_WARNING });
    expect(result.data.fallbackReason).toBeDefined();
    expect(runTrinityWritingPipeline).not.toHaveBeenCalled();
    expect(createSingleChatCompletion).not.toHaveBeenCalled();
  });

  it('withholds an otherwise eligible answer if verified currentness expires during generation', async () => {
    jest.useFakeTimers();
    const now = new Date('2026-09-09T12:00:00.000Z');
    jest.setSystemTime(now);
    const checked = new Date(now.getTime() - GAMING_FRESHNESS_DEFAULTS.patch_sensitive + 1).toISOString();
    const evidence: GamingStoredKnowledgeContext = knowledge();
    const metadata = { game: input.game, policyVersion: GAMING_SOURCE_POLICY_VERSION, patch: '1.0',
      fetchedAt: checked, verifiedAt: checked, effectiveFrom: '2026-09-01T00:00:00.000Z',
      category: 'specialist_guide', authority: 'specialist', currentness: 'none',
      durableAllowed: true, autoStoreAllowed: false, metadataConfidence: 'content_extracted' };
    evidence.sources[0].freshnessMetadata = { ...metadata, id: 'source-1', url: evidence.sources[0].url };
    evidence.sources.push({ sourceId: 'index-1', url: 'https://example.com/current', sourceType: 'official_updates',
      game: input.game, fetchedAt: checked, snippet: 'Current patch: 1.0.',
      freshnessMetadata: { ...metadata, id: 'index-1', url: 'https://example.com/current',
        authority: 'official', category: 'official_updates', currentness: 'current_index', currentPatch: '1.0' } });
    evidence.evidence!.push({ ...evidence.evidence![0], sourceId: 'index-1', revisionId: 'index-revision',
      recordId: 'index-1:verification', publicUrl: 'https://example.com/current', text: 'Current patch: 1.0.' });
    runTrinityWritingPipeline.mockImplementation((request: TrinityRequest) => {
      jest.setSystemTime(new Date(now.getTime() + 10));
      return presented(drafted(request));
    });
    const result = await runGameplayPipeline({ ...input, prompt: 'On the current patch, how do I open the return route?' },
      { knowledge: evidence, current: true, qualification: '' });
    // The reviews support the answer. The evidence expired in the meantime, and that alone withholds it.
    expect(completionFormats()).toEqual(SEMANTIC_AUDIT_FORMATS);
    expect(result.data.fallbackReason).toBe('CURRENT_EVIDENCE_UNAVAILABLE');
    expect(result.data.response).not.toContain('west valve');
  });

  // The closed passage renderer is used only when an operator selects the rollback.
  describe('the closed passage selection of the legacy mode', () => {
    const flag = 'ARCANOS_GAMING_EVIDENCE_JUDGE';
    const saved = process.env[flag];
    beforeEach(() => { process.env[flag] = 'legacy'; });
    afterEach(() => { if (saved === undefined) delete process.env[flag]; else process.env[flag] = saved; });

    it('delivers the selected passage for an awkward draft even if a historical result includes a failing quality assessment', async () => {
      candidateAnswer = 'After restoring the Tide Hall pump, turn the WEST VALVE to open the return route. [Source 1]';
      runTrinityWritingPipeline.mockImplementationOnce((request: TrinityRequest) => ({
        ...presented(drafted(request)),
        gamingClearAudit: { decision: 'reject', findings: [{ code: 'PROFILE_FLOOR_NOT_MET', severity: 'blocking' }] }
      }));
      const result = await run();
      // No quality gate decides delivery, and the draft's wording has no channel.
      expect(result.data.response).toBe(printed);
      expect(result.data.response).not.toContain('WEST VALVE');
      expect(hasBoundGamingPresentedAnswer(result.data)).toBe(true);
      expect(hasBoundGamingClearAnswer(result.data)).toBe(false);
      expect(runTrinityWritingPipeline).toHaveBeenCalledTimes(1);
      expect(createSingleChatCompletion).not.toHaveBeenCalled();
      expect(JSON.stringify(result)).not.toContain('PROFILE_FLOOR_NOT_MET');
    });

    it('delivers the source prerequisite with the instruction when the draft omits it', async () => {
      candidateAnswer = '**Open the return route.**\\n\\nTurn the west valve beside the pump. [Source 1]'.replaceAll('\\\\n', '\\n');
      const result = await run();
      // The draft selects the acquired passage, and the server prints that passage, prerequisite included.
      expect(result.data.response).toBe(printed);
      expect(result.data.response).toContain('after restoring the Tide Hall pump, turn the west valve');
      // The draft's own shortened instruction and formatting are not delivered.
      expect(result.data.response).not.toContain('**Open the return route.**');
      expect(result.data.response).not.toContain('Turn the west valve beside the pump');
      expect(hasBoundGamingPresentedAnswer(result.data)).toBe(true);
      expect(createSingleChatCompletion).not.toHaveBeenCalled();
    });

    it.each(links)('delivers the selected passage without a non-source Markdown link the draft added (%s)', async link => {
      candidateAnswer = `${answer} ${link}`;
      const result = await run();
      // A drafted link has no channel: the answer is the selected passage and the server's citation.
      expect(result.data.response).toBe(printed);
      expect(result.data.response).not.toContain('mailto:');
      expect(result.data.response).not.toContain('Other guide');
      expect(result.data.fallbackReason).toBeUndefined();
      expect(hasBoundGamingPresentedAnswer(result.data)).toBe(true);
    });

    it.each(links)('withholds a selection that carries a non-source Markdown link in a claim field (%s)', async link => {
      runTrinityWritingPipeline.mockImplementationOnce((request: TrinityRequest) =>
        presented(selected(request, row => [{ ...gamingPassageClaim(row), value: link }])));
      const result = await run();
      expect(result.data.fallbackReason).toBe('GAMING_ANSWER_REJECTED');
      expect(hasBoundGamingPresentedAnswer(result.data)).toBe(false);
      expect(result.data.response).not.toContain('mailto:');
      expect(result.data.response).not.toContain('west valve');
    });

    it.each([
      // A selection cannot cite a source by number; naming evidence that was never offered is the same failure.
      { reply: 'unknown evidence', draft: 'evidence_never_offered_99', fallbackReason: 'GAMING_ANSWER_REJECTED', expected: {
        generationFailure: 'citation_rejected', integrityFailure: 'CITATION_NOT_FOUND', citationResolution: 'UNKNOWN_EVIDENCE_IDENTIFIER',
        errorCode: 'GAMING_SELECTION_REJECTED' } },
      // A draft that restates no offered passage selects nothing, which the answer check rejects.
      { reply: 'unsupported draft', draft: 'WITHHELD_RESPONSE_TEXT. [Source 99]', fallbackReason: 'GAMING_ANSWER_REJECTED', expected: {
        generationFailure: 'citation_rejected', integrityFailure: 'CITATION_NOT_FOUND', citationResolution: 'MISSING_EVIDENCE_ASSOCIATION',
        errorCode: 'GAMING_SELECTION_REJECTED' } },
      // A prose refusal can only come back where no selection is offered, so this row asks in build mode.
      { reply: 'prose refusal', draft: 'I cannot provide that information.', fallbackReason: 'GAMING_PROVIDER_ERROR', expected: {
        generationFailure: 'unusable_response', generationResponseCheck: 'gameplay_content', errorCode: 'GAMING_PROVIDER_UNUSABLE_RESPONSE' } }
    ])('records bounded terminal delivery diagnostics at error level ($reply: $expected.generationFailure)', async ({ reply, draft, fallbackReason, expected }) => {
      const errorLog = jest.spyOn(logger, 'error').mockImplementation(() => {});
      try {
        candidateAnswer = draft;
        if (reply === 'unknown evidence') {
          runTrinityWritingPipeline.mockImplementationOnce((request: TrinityRequest) =>
            presented(selected(request, row => [{ ...gamingPassageClaim(row), evidenceId: draft }])));
        }
        const result = reply !== 'prose refusal' ? await run()
          : await runGameplayPipeline({ ...input, prompt: 'Which return route strategy should I use?', mode: 'build' },
            { knowledge: knowledge(), current: false, advisoryFreshnessAllowed: true, qualification: GAMING_UNVERIFIED_GUIDE_WARNING });
        const metadata = expected.generationFailure === 'citation_rejected'
          ? { claimCounts: expect.objectContaining({ citationBindingFailures: 1, substantiveContentSurvived: false }) }
          : undefined;
        expect(errorLog).toHaveBeenCalledWith('gaming.provider.error', expect.objectContaining(expected), metadata);
        expect(JSON.stringify(errorLog.mock.calls)).not.toContain(draft);
        expect(result.data.fallbackReason).toBe(fallbackReason);
        expect(result.data.response).not.toContain(draft);
        expect(JSON.stringify(result.data)).not.toContain(expected.generationFailure);
      } finally {
        errorLog.mockRestore();
      }
    });

    it('keeps a provider failure after an accepted selection separate from a rejected answer', async () => {
      const errorLog = jest.spyOn(logger, 'error').mockImplementation(() => {});
      try {
        runTrinityWritingPipeline.mockImplementationOnce((request: TrinityRequest) => {
          // The server accepts this selection. The run then fails for a reason of its own.
          expect(drafted(request)).toBe(printed);
          throw Object.assign(new Error('synthetic provider failure'), { code: 'SYNTHETIC_PROVIDER_FAILURE' });
        });
        const result = await run();
        // Only a selection the server rejected is a rejected answer.
        expect(result.data.fallbackReason).toBe('GAMING_PROVIDER_ERROR');
        expect(result.data.response).not.toContain('west valve');
        expect(hasBoundGamingPresentedAnswer(result.data)).toBe(false);
        const [, context] = errorLog.mock.calls.find(([message]) => message === 'gaming.provider.error')!;
        expect(context).toMatchObject({ errorCode: 'SYNTHETIC_PROVIDER_FAILURE' });
        expect(context).not.toHaveProperty('integrityFailure');
      } finally {
        errorLog.mockRestore();
      }
    });
  });
});
