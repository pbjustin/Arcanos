import { afterAll, beforeEach, describe, expect, it, jest } from '@jest/globals';
import express from 'express';
import request from 'supertest';
import { SEMANTIC_AUDIT_FORMATS, SEMANTIC_COUNTER_FORMAT, SEMANTIC_JUDGE_FORMAT, SEMANTIC_READING_FORMAT, readOfferedSourceNumbers,
  semanticReviewResponseText, writeAuthoredBlocks, type AuthoredReading, type AuthoredStatement } from './testUtils/gamingSemanticJudgeModel.js';

const responsesCreate = jest.fn();
const runStructuredReasoning = jest.fn();
const createGPT5Reasoning = jest.fn();
const storePattern = jest.fn();
const recordFeedback = jest.fn();
const authorityModel = 'ft:gpt-4.1:synthetic:gaming-player-context-authority';
const previousAuthorityModel = process.env.FINETUNED_MODEL_ID;
process.env.FINETUNED_MODEL_ID = authorityModel;
afterAll(() => {
  if (previousAuthorityModel === undefined) delete process.env.FINETUNED_MODEL_ID;
  else process.env.FINETUNED_MODEL_ID = previousAuthorityModel;
});

jest.unstable_mockModule('@services/openai/structuredReasoning.js', () => ({ runStructuredReasoning }));
jest.unstable_mockModule('@services/openai/chatFlow/index.js', () => ({ createGPT5Reasoning }));
jest.unstable_mockModule('@services/memoryAware.js', () => ({
  getMemoryContext: () => ({ relevantEntries: [], contextSummary: '', accessLog: [] }),
  storePattern
}));
jest.unstable_mockModule('../src/core/logic/trinityJudgedFeedback.js', () => ({
  recordTrinityJudgedFeedback: recordFeedback
}));
jest.unstable_mockModule('@services/selfImprove/controller.js', () => ({ runSelfImproveCycle: jest.fn() }));
jest.unstable_mockModule('@services/selfImprove/selfHealingV2.js', () => ({
  getTrinitySelfHealingMitigation: () => ({
    activeAction: null, stage: null, bypassFinalStage: false, forceDirectAnswer: false, verified: false
  }),
  noteTrinityMitigationOutcome: jest.fn(),
  recordTrinityStageFailure: jest.fn()
}));

const searchActiveGamingKnowledge = jest.fn();
const findActiveGamingSourceIdentities = jest.fn();
const forbiddenWrite = jest.fn(() => { throw new Error('No persistent writes allowed in this fixture'); });
const modelClient = {
  models: { retrieve: jest.fn().mockResolvedValue({ id: 'gpt-6-luna' }) },
  responses: { create: responsesCreate }
};
jest.unstable_mockModule('@services/openai/clientBridge.js', () => ({ getOpenAIClientOrAdapter: () => ({ client: modelClient }) }));
const { getGPT5Model } = await import('../src/services/openai/credentialProvider.js');
jest.unstable_mockModule('@services/openai.js', () => ({ generateMockResponse: jest.fn(), getGPT5Model }));
jest.unstable_mockModule('@services/hrcWrapper.js', () => ({ evaluateWithHRC: forbiddenWrite }));
jest.unstable_mockModule('@services/workerAutonomyService.js', () => ({ planAutonomousWorkerJob: forbiddenWrite }));
jest.unstable_mockModule('@core/db/repositories/jobRepository.js', () => ({
  ...Object.fromEntries(['createJob', 'createClaimedJobFence', 'claimNextPendingJob', 'claimNextPendingJobWithAdmission', 'deferJobForProviderRecovery', 'failPendingJobIfUnclaimed', 'normalizeJobClaimGeneration', 'recordJobHeartbeat', 'scheduleJobRetry', 'recoverStaleJobs', 'updateClaimedJobTerminal', 'updateJob', 'getLatestJob', 'getJobQueueSummary', 'getJobExecutionStatsSince'].map(name => [name, forbiddenWrite])),
  findOrCreateGptJob: forbiddenWrite, getJobById: forbiddenWrite,
  requestJobCancellation: forbiddenWrite,
  IdempotencyKeyConflictError: class extends Error {}, JobRepositoryUnavailableError: class extends Error {}
}));
jest.unstable_mockModule('@core/db/repositories/gamingSourceRepository.js', () => ({
  findActiveGamingSourceIdentities,
  searchActiveGamingKnowledge,
  createGamingSourceRepository: forbiddenWrite,
  findGamingSourceById: forbiddenWrite,
  queryActiveGamingKnowledge: searchActiveGamingKnowledge,
  listDueGamingSources: forbiddenWrite,
  markGamingSourceRefreshFailure: forbiddenWrite,
  GamingSourceCanonicalHashCollisionError: class extends Error {},
  PostgresGamingSourceRepository: class {},
  GAMING_KNOWLEDGE_RECORD_TYPES: ['guide', 'build', 'meta'],
  GAMING_SOURCE_TYPES: ['official', 'patch_notes', 'wiki', 'curated', 'supplied'],
  getGamingSourceById: forbiddenWrite,
  persistGamingSourceRevision: forbiddenWrite,
  GamingSourceRepositoryUnavailableError: class extends Error {}
}));
// Keep the HTTP router and public dispatcher real while binding only the module registry.
jest.unstable_mockModule('@services/moduleRegistry.js', () => ({
  initializeModuleRegistry: jest.fn(),
  resolveLegacyModule: forbiddenWrite,
  getModuleMetadata: () => ({ name: 'ARCANOS:GAMING', actions: ['query'], route: 'gaming', defaultAction: 'query', defaultTimeoutMs: 60000 }),
  dispatchModuleAction: async (_module: string, action: string, payload: Record<string, unknown>) => {
    if (action !== 'query') throw new Error('Only gameplay queries are permitted by this fixture');
    return gamingModule.actions.query(payload);
  }
}));
jest.unstable_mockModule('@services/arcanos-core.js', () => ({
  buildArcanosCoreTimeoutFallbackEnvelope: forbiddenWrite, resolveArcanosCoreTimeoutPhase: forbiddenWrite
}));
jest.unstable_mockModule('@services/naturalLanguageMemory.js', () => ({
  executeNaturalLanguageMemoryCommand: forbiddenWrite,
  parseNaturalLanguageMemoryCommand: () => ({ intent: 'unknown' }),
  extractNaturalLanguageSessionId: () => null,
  extractNaturalLanguageStorageLabel: () => null,
  hasDagOrchestrationIntentCue: () => false,
  hasNaturalLanguageMemoryCue: () => false
}));
jest.unstable_mockModule('@services/arcanosMcp.js', () => ({ arcanosMcpService: { invokeTool: forbiddenWrite, listTools: forbiddenWrite } }));
jest.unstable_mockModule('@services/systemState.js', () => ({ executeSystemStateRequest: forbiddenWrite, SystemStateConflictError: class extends Error {} }));
jest.unstable_mockModule('@services/sessionMemoryService.js', () => ({ saveMessage: forbiddenWrite }));
jest.unstable_mockModule('@platform/runtime/gptRouterConfig.js', () => ({
  default: async () => ({ 'arcanos-gaming': { module: 'ARCANOS:GAMING', route: 'gaming' } }),
  getGptModuleMap: async () => ({ 'arcanos-gaming': { module: 'ARCANOS:GAMING', route: 'gaming' } }),
  rebuildGptModuleMap: async () => ({ 'arcanos-gaming': { module: 'ARCANOS:GAMING', route: 'gaming' } }),
  validateGptRegistry: () => ({ requiredGptIds: [], missingGptIds: [], registeredGptIds: ['arcanos-gaming'], registeredGptCount: 1 })
}));

const { readFileSync } = await import('node:fs');
const { default: gamingModule } = await import('../src/modules/arcanos-gaming.js');
const { default: requestContext } = await import('../src/middleware/requestContext.js');
const { default: gptRouter } = await import('../src/routes/gptRouter.js');
const { default: errorHandler } = await import('../src/transport/http/middleware/errorHandler.js');
const { logger } = await import('../src/platform/logging/structuredLogging.js');
const { hashGamingDocumentRevision } = await import('../src/services/gamingDurableDocumentChunks.js');
const { extractGamingFreshnessMetadata } = await import('../src/shared/gaming/gamingFreshnessCore.js');
const { GAMING_STORED_APPLICABILITY_VERSION } = await import('../src/shared/gaming/gamingStoredEvidenceCore.js');
const { GAMING_CLEAR_POLICY_VERSION } = await import('../src/shared/gaming/gamingClearPolicy.js');
const logInfo = jest.fn();
const corpus = JSON.parse(readFileSync(new URL('./fixtures/gaming-guide-assistance.json', import.meta.url), 'utf8')) as {
  cases: Array<{ id: string; request: Record<string, unknown>; evidence: string; referenceAnswer: string; excludedFuture?: string }>
};
const cases = [...corpus.cases, ...[
  {
    ...corpus.cases[2]!,
    id: 'polite-boss-request',
    request: { game: 'Iron Wake', mode: 'guide', prompt: 'I would like help defeating the Ash Sentinel.' }
  },
  {
    ...corpus.cases[0]!,
    id: 'polite-named-progression-request',
    request: { game: 'Lantern Vale', mode: 'guide', prompt: 'Could you tell me what I should do next after repairing the Copper Canal pump?' }
  },
  {
    ...corpus.cases[3]!,
    id: 'unfound-item-request',
    request: { game: 'Iron Wake: Second Tide', mode: 'guide', prompt: 'I have not found the Sable Coil.' }
  }
], {
  ...corpus.cases[3]!,
  id: 'all-optional-context-fields',
  request: {
    ...corpus.cases[3]!.request,
    platform: 'PC', edition: 'Navigator Edition', version: '2.1', difficulty: 'Standard',
    currentArea: 'Ash Foundry', lastCompletedObjective: 'Opened foundry gate', progressPoint: 'Anvil checkpoint',
    class: 'Scout', role: 'Salvager', constraints: ['No shield', 'Starter power unit']
  }
}];

function record(fixture: typeof corpus.cases[number], text = fixture.evidence, id = fixture.id) {
  const game = fixture.request.game as string;
  const sourceGameName = fixture.request.edition ? `${game} ${fixture.request.edition}` : game;
  const fetchedAt = new Date('2026-09-01T00:00:00Z');
  // Model a complete source with an independently acquired game declaration;
  // this public-path fixture starts after the bounded ingestion assessment.
  // Large/late document coverage has its own acquisition and revision suites.
  const sourceText = `In the game ${sourceGameName}, ${text}`;
  const contentHash = hashGamingDocumentRevision(sourceText, JSON.stringify({ game: sourceGameName, title: 'Synthetic gameplay guide' }));
  const applicability = extractGamingFreshnessMetadata({ text: sourceText, publicUrl: 'https://example.com/guide' }, { game }, fetchedAt, []);
  expect(applicability.metadataUnverified).toBeUndefined();
  return {
    recordId: id, recordType: 'guide', semanticKey: id, payloadHash: 'a'.repeat(64),
    title: 'Synthetic gameplay guide', patch: fixture.request.version ?? null, searchText: sourceText,
    normalized: { text: sourceText, chunk: { ordinal: 0, totalChunks: 1, startChar: 0, endChar: sourceText.length } },
    recordCreatedAt: new Date('2026-09-01T00:00:00Z'), sourceId: 'synthetic-source',
    gameKey: sourceGameName.toLowerCase().replace(/[^a-z0-9]+/gu, '-'), gameName: sourceGameName,
    canonicalUrl: 'https://example.com/guide', publicUrl: 'https://example.com/guide',
    canonicalUrlHash: 'b'.repeat(64), host: 'example.com', sourceType: 'supplied', trustScore: 0.8,
    revisionId: 'synthetic-active-revision', contentHash,
    fetchedAt, publishedAt: null, revisionPatch: null,
    extractor: 'synthetic', extractorVersion: 'fixture-v1', normalizerSchemaVersion: 'gaming-document-chunks-v1',
    provenance: { sourceIdentityPolicyVersion: GAMING_CLEAR_POLICY_VERSION,
      ...(fixture.request.version ? { patchVerificationMethod: 'extractor', verifiedPatchVersion: fixture.request.version } : {}),
      acquiredApplicability: { extractorVersion: GAMING_STORED_APPLICABILITY_VERSION, contentHash, game: applicability.game,
        ...(applicability.edition ? { edition: applicability.edition } : {}),
        ...(applicability.platforms?.length ? { platforms: applicability.platforms } : {}),
        ...(applicability.regions?.length ? { regions: applicability.regions } : {}),
        ...(applicability.metadataConflict ? { metadataConflict: true } : {}) } },
    extractionMetrics: {}, relevance: 0.9
  };
}

/** How a careful reader judges each sentence of the reference answers against the corpus page it came from. */
const canalRoute: AuthoredStatement[] = [
  { says: 'Turn the blue valve beside the canal lift', evidence: ['turn the blue valve beside the lift', 'Cross when the bridge locks in place'] },
  { says: 'The lit bridge lamp confirms it is ready', evidence: ['The lit bridge lamp confirms the route is open'] }];
const sentinelMoves: AuthoredStatement[] = [
  { says: 'Watch for the Ash Sentinel to raise its left arm', evidence: ['raises its left arm before a sweeping strike'] },
  { says: 'Step behind that arm', evidence: ['Step behind the raised arm, then attack after the blade hits the floor'] },
  { says: 'When it braces both feet, back away', evidence: ['Back away when it braces both feet'] },
  { says: 'The guide does not establish Veteran-specific damage', evidence: ['does not specify Veteran damage values or exact timings'] }];
// The page says to back away. It names no position to return to, and it says nothing about a class or a shield.
const unstatedAdvice: AuthoredStatement[] = [
  { says: 'reset your position', verdict: 'INSUFFICIENT_EVIDENCE', reason: 'PARTIAL', evidence: ['Back away when it braces both feet'] },
  { says: 'does not require your Scout to equip a shield', verdict: 'UNSUPPORTED', reason: 'NOT_STATED' }];
const sableCoil: AuthoredStatement[] = [
  { says: 'The Sable Coil is in the locked workshop at Ash Foundry', evidence: ['The Sable Coil is in the locked workshop at Ash Foundry'] },
  { says: 'Bring the workshop key', evidence: ['Bring the workshop key and open the cabinet beside the anvil'] }];
const statements: Record<string, AuthoredStatement[]> = {
  'adventure-canal-next': canalRoute, 'polite-named-progression-request': canalRoute,
  'adventure-observatory-next': [
    { says: 'Pull the brass lever on the lower landing', evidence: ['pull the brass lever on the lower landing'] },
    { says: 'Check that the hatch beside the lens opens', evidence: ['The open hatch beside the lens is the completion checkpoint'] }],
  'action-boss-detailed': [...sentinelMoves, ...unstatedAdvice], 'polite-boss-request': [...sentinelMoves, ...unstatedAdvice],
  'action-item-precise': sableCoil, 'unfound-item-request': sableCoil,
  'ship-broad-explanation': [
    { says: 'Survey equipment needs capacitor charge to activate',
      evidence: ['Survey equipment draws from capacitor charge when activated', 'An empty capacitor prevents activation'] },
    { says: 'If the capacitor is empty, leave the equipment idle until charge returns', evidence: ['waiting with the equipment idle restores charge'] }]
};
const readingFor = (fixture: typeof corpus.cases[number]): AuthoredReading => ({ statements: statements[fixture.id],
  request: [{ text: fixture.request.prompt as string, status: 'ANSWERED' }] });
/** The reference answer without what its page does not state. */
const statedAnswer = (fixture: typeof corpus.cases[number]) =>
  fixture.referenceAnswer.replace(' This approach uses movement and does not require your Scout to equip a shield.', '')
    .replace('back away and reset your position.', 'back away.');

function completion(text: string, incomplete = false, model = 'gpt-6-luna') {
  return {
    id: 'synthetic-player-context', model, status: incomplete ? 'incomplete' : 'completed',
    ...(incomplete ? { incomplete_details: { reason: 'max_output_tokens' } } : {}),
    output_text: text, output: [],
    usage: { input_tokens: 700, output_tokens: incomplete ? 500 : 80, total_tokens: incomplete ? 1200 : 780 }
  };
}

const requestText = (payload: any): string => payload.input.map((message: any) => typeof message.content === 'string' ? message.content
  : message.content.map((part: any) => part.text ?? '').join('\n')).join('\n');
/** The format of every provider request, in order. The compact intake has none. */
const requestedFormats = () => responsesCreate.mock.calls.map(([payload]: any) => payload.text?.format?.name);
/** The requests that write the answer, without the reading and the reviews. */
const writerRequests = () => responsesCreate.mock.calls.filter(([payload]: any) => !SEMANTIC_AUDIT_FORMATS.includes(payload.text?.format?.name));
/** Models for one question: the careful reader and reviewers, an intake and a final stage that writes the draft in cited blocks. */
function answerWith(reading: AuthoredReading, draft: string, intake: () => unknown = () => completion('Question and player constraints retained; verify source [1].')) {
  runStructuredReasoning.mockResolvedValue({
    reasoning_steps: [], assumptions: [], constraints: [], tradeoffs: [], alternatives_considered: [], chosen_path_justification: '',
    response_mode: 'answer', achievable_subtasks: ['answer the requested gameplay question'], blocked_subtasks: [], user_visible_caveats: [], claim_tags: [],
    final_answer: draft
  });
  responsesCreate.mockImplementation(async (payload: any) => {
    const audit = semanticReviewResponseText(payload, reading);
    if (audit !== undefined) return completion(audit, false, payload.model);
    if (payload.text?.format?.name !== 'gaming_prose_citations_v1') return intake();
    const input = requestText(payload);
    const catalog = JSON.parse(input.split('Verified citation bindings:\n')[1].split('\n')[0]);
    const blocks = draft.split('\n\n').map(paragraph => ({ text: paragraph.replace(/ \[1\]$/u, ''), cites: ['https://example.com/guide'] }));
    return completion(JSON.stringify({ blocks: writeAuthoredBlocks(blocks, catalog, readOfferedSourceNumbers(input)) }), false, authorityModel);
  });
}

async function publicQuery(payload: Record<string, unknown>) {
  const app = express();
  app.use(requestContext);
  app.use(express.json());
  app.use('/gpt', gptRouter);
  app.use(errorHandler);
  const response = await request(app).post('/gpt/arcanos-gaming').send({ action: 'query', payload });
  expect(response.status).toBe(200);
  return response.body.result as {
    ok: boolean; data: { response: string; sources: Array<{ url: string }>; fallbackReason?: string; grounding?: { groundingStatus: string; groundedInSuppliedEvidence: boolean; selectedChunkCount: number } }
  };
}

describe('public Gaming player context to selected evidence and normal Trinity response', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.spyOn(logger, 'info').mockImplementation(logInfo);
    responsesCreate.mockReset();
    searchActiveGamingKnowledge.mockReset();
    findActiveGamingSourceIdentities.mockImplementation(async (input: { game: string; edition?: string }) => {
      const gameName = input.edition ? `${input.game} ${input.edition}` : input.game;
      return [{ sourceId: 'synthetic-source', gameKey: gameName.toLowerCase().replace(/[^a-z0-9]+/gu, '-'), gameName }];
    });
    createGPT5Reasoning.mockResolvedValue({ content: JSON.stringify({ clarity: 5, leverage: 5, efficiency: 5, alignment: 5, resilience: 5, overall: 5 }) });
  });

  it.each(cases)('runs validation, mapping, stored acquisition/selection, Trinity and projection for $id', async fixture => {
    searchActiveGamingKnowledge.mockResolvedValue([
      record(fixture),
      record(fixture, fixture.excludedFuture ?? 'An unrelated distant chapter reveals the ending and final identity.', 'future-unrelated')
    ]);
    const draft = statedAnswer(fixture);
    answerWith(readingFor(fixture), draft);
    const result = await publicQuery(fixture.request);
    expect(result.ok).toBe(true);
    // A source's extractor patch label alone cannot establish applicability for
    // a version-sensitive request. These legacy fixtures contain no index/currentness proof.
    if (fixture.request.version) {
      expect(result.data.fallbackReason).toBe('CURRENT_EVIDENCE_UNAVAILABLE');
      expect(result.data.grounding?.groundedInSuppliedEvidence).toBe(false);
      expect(responsesCreate).not.toHaveBeenCalled();
      return;
    }
    // The reviewed draft is delivered in its own words, each paragraph under the source it is bound to.
    expect(result.data.response).toBe(draft);
    expect(result.data.sources).toEqual([expect.objectContaining({ url: 'https://example.com/guide' })]);
    expect(result.data.grounding).toMatchObject({ groundingStatus: 'grounded', selectedChunkCount: 1 });
    expect(result.data.fallbackReason).toBeUndefined();
    expect(searchActiveGamingKnowledge).toHaveBeenCalledTimes(1);
    // Reasoning has its own double here. Every other request goes through this client.
    expect(requestedFormats()).toEqual([SEMANTIC_READING_FORMAT, undefined, 'gaming_prose_citations_v1', SEMANTIC_JUDGE_FORMAT, SEMANTIC_COUNTER_FORMAT]);
    const [intakeRequest, finalRequest] = writerRequests().map(([payload]: any) => payload);
    expect(intakeRequest).toMatchObject({ max_output_tokens: 500, reasoning: { effort: 'none' } });
    const reasoning = runStructuredReasoning.mock.calls[0]?.[2] as string;
    expect(reasoning).toContain(fixture.evidence);
    // The writer reads the records both readings are shown: a source number, one line of metadata, then the passage.
    // The reasoning prompt carries the request as an encoded string.
    expect(reasoning).toContain(JSON.stringify('[Source 1]\n{"url":"https://example.com/guide","type":"supplied"}\nIn the game ').slice(1, -1));
    expect(logInfo).toHaveBeenCalledWith('gaming.stored_evidence.selected', expect.objectContaining({
      chunks: [expect.objectContaining({ sourceIndex: 1, sourceId: 'synthetic-source', revisionId: 'synthetic-active-revision', recordId: fixture.id })]
    }));
    expect(reasoning).not.toContain(fixture.excludedFuture ?? 'An unrelated distant chapter');
    for (const [field, value] of Object.entries(fixture.request)) {
      if (['mode', 'spoilerTolerance', 'answerDepth'].includes(field)) continue;
      for (const part of Array.isArray(value) ? value : [value]) {
        expect(reasoning).toContain(part as string);
        expect(JSON.stringify(finalRequest)).toContain(part as string);
      }
    }
    expect(createGPT5Reasoning).not.toHaveBeenCalled();
    expect(finalRequest.text.format).toMatchObject({ type: 'json_schema', name: 'gaming_prose_citations_v1', strict: true });
    expect(JSON.stringify(finalRequest)).toContain(fixture.evidence);
    expect(JSON.stringify(finalRequest)).toContain('gaming-clear-presentation/v1');
    expect(writerRequests()[1]?.[1]).toMatchObject({ maxRetries: 0 });
    expect(forbiddenWrite).not.toHaveBeenCalled();
    expect(storePattern).not.toHaveBeenCalled();
  });

  it.each(cases.filter(fixture => statedAnswer(fixture) !== fixture.referenceAnswer))(
    'leaves the advice that its page does not state out of the reference answer of $id', async fixture => {
      searchActiveGamingKnowledge.mockResolvedValue([record(fixture)]);
      answerWith(readingFor(fixture), fixture.referenceAnswer);
      const result = await publicQuery(fixture.request);
      expect(result.data.fallbackReason).toBeUndefined();
      // The advice that the page states arrives. The two remarks that it does not state are gone.
      expect(result.data.response).toContain('Step behind that arm, then attack after its blade hits the floor.');
      expect(result.data.response).not.toMatch(/reset your position|does not require your Scout/u);
      expect(result.data.response).toContain('Some details could not be verified from the selected evidence.');
      expect(result.data.grounding?.groundingStatus).toBe('grounded');
      expect(writerRequests()).toHaveLength(2);
      expect(logInfo.mock.calls.filter(([event]) => event === 'gaming.evidence_judge.completed')).toEqual([
        ['gaming.evidence_judge.completed', expect.objectContaining({ status: 'INSUFFICIENT_EVIDENCE', reason: 'PARTLY_STATED', unit: 3, outcome: 'PARTIAL' })]]);
    });

  it('does not turn incomplete intake into grounded success or reuse it on a repeated public request', async () => {
    const fixture = corpus.cases[0]!;
    searchActiveGamingKnowledge.mockResolvedValue([record(fixture)]);
    answerWith(readingFor(fixture), fixture.referenceAnswer, () => completion('PRIVATE unfinished guide', true));
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const result = await publicQuery(fixture.request);
      expect(result.data.fallbackReason).toBe('PROVIDER_COMPLETION_INCOMPLETE');
      expect(result.data.response).not.toContain('PRIVATE unfinished guide');
      expect(result.data.grounding?.groundedInSuppliedEvidence).toBe(false);
    }
    expect(searchActiveGamingKnowledge).toHaveBeenCalledTimes(2);
    // Each attempt reads its evidence anew and stops at the intake.
    expect(requestedFormats()).toEqual([SEMANTIC_READING_FORMAT, undefined, SEMANTIC_READING_FORMAT, undefined]);
    expect(runStructuredReasoning).not.toHaveBeenCalled();
  });

  it('withholds generation for readable legacy evidence without complete-source applicability proof', async () => {
    const fixture = corpus.cases[0]!;
    searchActiveGamingKnowledge.mockResolvedValue([{ ...record(fixture), provenance: {} }]);
    const result = await publicQuery(fixture.request);
    expect(result.data.fallbackReason).toBe('INTAKE_RETRIEVAL_FAILED');
    expect(result.data.grounding?.groundedInSuppliedEvidence).toBe(false);
    expect(responsesCreate).not.toHaveBeenCalled();
    expect(runStructuredReasoning).not.toHaveBeenCalled();
    expect(forbiddenWrite).not.toHaveBeenCalled();
  });

  it.each(['Lumen Voyage', 'Cinder Cartographer', 'Vector Harbor'])('clarifies %s through the real public HTTP path before any model call', async game => {
    const app = express();
    app.use(requestContext);
    app.use(express.json());
    app.use('/gpt', gptRouter);
    app.use(errorHandler);
    const result = await request(app).post('/gpt/arcanos-gaming').send({ action: 'query', payload: {
      mode: 'guide', game, prompt: 'What should I do next?', platform: 'PC', difficulty: 'Normal',
      spoilerTolerance: 'none', answerDepth: 'concise'
    } });
    expect(result.status).toBe(200);
    const serialized = JSON.stringify(result.body);
    expect(serialized).toContain(game);
    expect(serialized).toContain('Where are you now');
    expect(serialized).not.toMatch(/Backend-supported|Fallback status|upgrade.*gear|stock.*healing/iu);
    expect(findActiveGamingSourceIdentities).toHaveBeenCalledTimes(1);
    expect(searchActiveGamingKnowledge).not.toHaveBeenCalled();
    expect(responsesCreate).not.toHaveBeenCalled();
    expect(modelClient.models.retrieve).not.toHaveBeenCalled();
    expect(runStructuredReasoning).not.toHaveBeenCalled();
    expect(forbiddenWrite).not.toHaveBeenCalled();
  });

  it('keeps an unrepresented edition separate while recovering the known live request shape', async () => {
    findActiveGamingSourceIdentities.mockResolvedValue([]);
    const result = await publicQuery({ mode: 'guide', game: 'Synthetic Voyage 1.5 Remix', prompt: 'What should I do next?' });
    expect(result.data.response).toContain('current progress point');
    expect(result.data.response).not.toContain('guide available');
    expect(result.data.grounding?.groundedInSuppliedEvidence).toBe(false);
    expect(searchActiveGamingKnowledge).not.toHaveBeenCalled();
    expect(responsesCreate).not.toHaveBeenCalled();
  });

  it('recovers an evidence-backed timeout without invented strategy or caching a success', async () => {
    const fixture = corpus.cases[0]!;
    searchActiveGamingKnowledge.mockResolvedValue([record(fixture)]);
    const timedOut = Object.assign(new Error('OpenAI chat completion timed out after 24000ms'), { name: 'AbortError', timeoutPhase: 'intake' });
    answerWith(readingFor(fixture), fixture.referenceAnswer, () => { throw timedOut; });
    const result = await publicQuery(fixture.request);
    expect(result.data.response).toContain('found the relevant guide material');
    expect(result.data.response).toContain('timed out');
    expect(result.data.response).not.toMatch(/OpenAI|Trinity|Backend-supported|Fallback status|upgrade|stock/iu);
    expect(result.data.fallbackReason).toBe('INTAKE_UPSTREAM_TIMEOUT');
    expect(result.data.grounding?.groundedInSuppliedEvidence).toBe(false);
    // The evidence was read. The timeout belongs to the intake after it, which is not retried.
    expect(requestedFormats()).toEqual([SEMANTIC_READING_FORMAT, undefined]);
    expect(runStructuredReasoning).not.toHaveBeenCalled();
    expect(storePattern).not.toHaveBeenCalled();
  });
});
