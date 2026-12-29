import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { createGamingHybridWorkflow } from '../src/services/gamingHybridKnowledge.js';
import { GAMING_HYBRID_CONTRACT_VERSION, GAMING_HYBRID_V2_CONTRACT_VERSION as contractVersion,
  GAMING_HYBRID_V2_LIMITS } from '../src/shared/gaming/gamingHybridContract.js';
import type { GamingDiscoveryResult, GamingSearchRequest, GamingSearchResult } from '../src/services/gamingSourceDiscovery.js';
import { clearGamingDiscoveryCache, discoverGamingSources } from '../src/services/gamingSourceDiscovery.js';
import { logger } from '../src/platform/logging/structuredLogging.js';
import { runWithRequestAbortContext } from '@arcanos/runtime';
import { gamingNamePage } from './testUtils/gamingNamePage.js';

const context = { actorKey: 'backend-search-fixture-actor', requestId: 'backend-search-fixture-request' };
const plainQuery = { contractVersion, idempotencyKey: 'backend-search-query', game: 'Lantern Voyage',
  question: 'How do I open the copper gate?' };
/** ARCANOS searches only for public words that the question and the frontend's topic share. */
const query = { ...plainQuery, semanticAssistance: { version: 'gaming-semantic-v2', evidenceNeed: 'required', topic: 'Copper gate' } };
const empty = { context: '', sources: [], evidence: [], sourceKnown: false };
const namesOnly = gamingNamePage('Lantern Voyage', ['Copper Gate', 'Silver Gate', 'Brass Handle', 'Tide Queen']);
const flag = 'ARCANOS_GAMING_HYBRID_BACKEND_DISCOVERY_ENABLED';
let previous: string | undefined;
const timingKeys = ['ARCANOS_GAMING_STAGE_TIMEOUT_MS', 'ARCANOS_GAMING_GUIDE_STAGE_TIMEOUT_MS',
  'ARCANOS_GAMING_PIPELINE_TIMEOUT_MS', 'ARCANOS_GAMING_GUIDE_PIPELINE_TIMEOUT_MS', 'ARCANOS_GAMING_MODULE_TIMEOUT_MS'];
let previousTiming: Record<string, string | undefined>;
function discovered(urls = ['https://guides.example/copper-gate']): GamingDiscoveryResult {
  return { candidates: urls.map((url, index) => ({ url, title: 'Lantern Voyage copper gate guide',
    providerRank: index + 1, provider: 'synthetic', score: 0.9, suggestedSourceType: 'curated', stable: true,
    freshnessKnown: false, characteristics: { officialLikely: false, patchLikely: false, wikiLikely: false,
      guideLikely: true, articleLikely: true } })), searchProvider: 'synthetic', searchResultCount: urls.length,
    candidateCount: urls.length, rejectedCandidateCount: 0, discoveryCacheHit: false,
    discoveryElapsedMs: 1, candidateRankingElapsedMs: 0 };
}
function setup(knowledge: unknown = empty) {
  let clock = Date.now();
  const discover = jest.fn(async () => discovered());
  const evaluateCandidates = jest.fn(async () => ({ accepted: [], knowledge: empty, acquisitionWorkMs: 12_000,
    decisions: [{ submittedIndex: 0, url: 'https://guides.example/copper-gate', decision: 'rejected' as const,
      reasonCodes: ['SOURCE_INACCESSIBLE'] }] }));
  const generate = jest.fn<any>();
  const ingest = jest.fn<any>();
  const workflow = createGamingHybridWorkflow({ retrieve: async () => knowledge as never, discover, evaluateCandidates,
    generate, ingest, now: () => clock });
  return { workflow, discover, evaluateCandidates, generate, ingest, advance: (ms: number) => { clock += ms; } };
}

beforeEach(() => {
  previous = process.env[flag]; process.env[flag] = 'true';
  previousTiming = Object.fromEntries(timingKeys.map(key => [key, process.env[key]]));
  for (const key of timingKeys) delete process.env[key];
});
afterEach(() => {
  if (previous === undefined) delete process.env[flag]; else process.env[flag] = previous;
  for (const [key, value] of Object.entries(previousTiming)) {
    if (value === undefined) delete process.env[key]; else process.env[key] = value;
  }
});

describe('opt-in backend discovery uses the existing v2 workflow', () => {
  it.each([GAMING_HYBRID_CONTRACT_VERSION, contractVersion])('withholds broadened game hints for %s', async version => {
    process.env[flag] = 'false';
    const { workflow, discover, evaluateCandidates } = setup();
    const result = await workflow.query({ ...plainQuery, contractVersion: version, game: 'Champion 20261109' }, context);
    expect(result.body).toMatchObject({ nextAction: 'stop', reason: 'INVALID_REQUEST',
      discovery: { searchQueries: [], continuationRequired: false } });
    expect(result.body.qualification).toMatch(/scope|search/iu);
    expect(result.body.searchHint).toBeUndefined();
    expect(discover).not.toHaveBeenCalled(); expect(evaluateCandidates).not.toHaveBeenCalled();
  });

  it.each([GAMING_HYBRID_CONTRACT_VERSION, contractVersion])('reports an unsearchable edition without a narrower host grant for %s', async version => {
    const { workflow, discover, evaluateCandidates } = setup();
    const result = await workflow.query({ ...plainQuery, contractVersion: version, edition: '20261109' }, context);
    expect(result.body).toMatchObject({ nextAction: 'stop', reason: 'INVALID_REQUEST',
      discovery: { searchQueries: [], continuationRequired: false } });
    expect(result.body.searchHint).toBeUndefined();
    expect(discover).not.toHaveBeenCalled(); expect(evaluateCandidates).not.toHaveBeenCalled();
  });

  it('withholds the reviewed patch index when the requested platform is not searchable', async () => {
    const { workflow, discover } = setup();
    const result = await workflow.query({ ...query, game: 'Elden Ring', platform: 'PC https://example.invalid',
      question: 'What did the latest Elden Ring patch change about combat balance?' }, context);
    expect(result.body).toMatchObject({ nextAction: 'stop', reason: 'INVALID_REQUEST',
      discovery: { type: 'currentness_verification', searchQueries: [], continuationRequired: false } });
    expect(result.body.searchHint).toBeUndefined();
    expect(result.body.discovery?.reviewedSources).toBeUndefined();
    expect(discover).not.toHaveBeenCalled();
  });

  it('preserves all searchable applicability fields in the host hint', async () => {
    process.env[flag] = 'false';
    const { workflow } = setup();
    const result = await workflow.query({ ...query, edition: 'Anniversary', platform: 'PC', requestedVersion: '1.2' }, context);
    expect(result.body.nextAction).toBe('search');
    expect(result.body.searchHint).toContain('Anniversary');
    expect(result.body.searchHint).toContain('PC');
    expect(result.body.searchHint).toContain('1.2');
  });

  it('keeps an existing source-authority blocker primary when the scope is also unsearchable', async () => {
    const workflow = createGamingHybridWorkflow({ retrieve: async () => ({ ...empty, structuralConflictAssessmentUnavailable: true }) });
    const result = await workflow.query({ ...query, game: 'Champion 20261109' }, context);
    expect(result.body).toMatchObject({ nextAction: 'stop', reason: 'STRUCTURAL_CONFLICT_ASSESSMENT_UNVERIFIED',
      discovery: { searchQueries: [], continuationRequired: false } });
    expect(result.body.searchHint).toBeUndefined();
  });

  it('allows an old exact-patch historical guide through the real discovery adapter', async () => {
    const enabled = process.env.ARCANOS_GAMING_DISCOVERY_ENABLED;
    process.env.ARCANOS_GAMING_DISCOVERY_ENABLED = 'true'; clearGamingDiscoveryCache();
    try {
      const provider = { id: 'historical-guide-fixture', isConfigured: () => true,
        search: jest.fn(async () => [{ url: 'https://guides.example/historical-copper-gate',
          title: 'Lantern Voyage copper gate patch 1.2 guide', snippet: 'Open the copper gate by turning the brass handle in patch 1.2.',
          publishedAt: '2021-01-01T00:00:00Z', providerRank: 1, provider: 'historical-guide-fixture' }]) };
      const { workflow, discover, evaluateCandidates } = setup(namesOnly);
      discover.mockImplementation(async input => discoverGamingSources({ ...input, provider }));
      await workflow.query({ ...query, mode: 'guide', requestedVersion: '1.2',
        question: 'As of historical patch 1.2, how do I open the copper gate?' }, context);
      expect(provider.search).toHaveBeenCalled();
      expect(provider.search.mock.calls[0][0]).toMatchObject({ freshnessPreference: 'stable' });
      expect(evaluateCandidates).toHaveBeenCalledWith(expect.objectContaining({ requestedVersion: '1.2',
        candidates: [{ url: 'https://guides.example/historical-copper-gate' }] }), expect.any(Object));
    } finally {
      clearGamingDiscoveryCache();
      if (enabled === undefined) delete process.env.ARCANOS_GAMING_DISCOVERY_ENABLED;
      else process.env.ARCANOS_GAMING_DISCOVERY_ENABLED = enabled;
    }
  });

  it('blocks a previous failed redirect destination while allowing duplicate notifications for a new acquisition', async () => {
    const first = 'https://guides.example/initial', failed = 'https://guides.example/failed', replacement = 'https://guides.example/replacement';
    const { workflow, discover, evaluateCandidates } = setup();
    discover.mockResolvedValueOnce(discovered([first])).mockResolvedValueOnce(discovered([replacement]));
    evaluateCandidates.mockImplementationOnce(async (_input, acquisition) => {
      acquisition.onRequestUrl(first); acquisition.onRequestUrl(first); acquisition.onRequestUrl(failed);
      return { accepted: [], knowledge: empty, acquisitionWorkMs: 12_000,
        decisions: [{ submittedIndex: 0, url: first, decision: 'rejected', reasonCodes: ['SOURCE_INACCESSIBLE'] }] };
    }).mockImplementationOnce(async (_input, acquisition) => {
      expect(() => { acquisition.onRequestUrl(replacement); acquisition.onRequestUrl(replacement); }).not.toThrow();
      expect(() => acquisition.onRequestUrl(failed)).toThrow();
      return { accepted: [], knowledge: empty, acquisitionWorkMs: 12_000,
        decisions: [{ submittedIndex: 0, url: replacement, decision: 'rejected', reasonCodes: ['URL_BLOCKED'] }] };
    });
    const result = await workflow.query(query, context);
    expect(evaluateCandidates).toHaveBeenCalledTimes(2);
    expect(result.body).toMatchObject({ revision: 2, nextAction: 'stop', discovery: { remainingTotalAcquisitionMs: 0 } });
  });

  it('acquires URL hints once and retains the normal revision and failed-work accounting', async () => {
    const { workflow, discover, evaluateCandidates, generate, ingest } = setup();
    const first = await workflow.query(query, context);
    expect(discover).toHaveBeenCalledTimes(2);
    expect(evaluateCandidates).toHaveBeenCalledTimes(1);
    expect(first.body).toMatchObject({ revision: 1, reason: 'SOURCE_ACQUISITION_UNVERIFIED',
      discovery: { remainingTotalAcquisitionMs: 12_000, remainingCandidateUrls: 5, replacementAllowed: true } });
    expect(await workflow.query(query, context)).toEqual(first);
    expect(discover).toHaveBeenCalledTimes(2);
    expect(generate).not.toHaveBeenCalled(); expect(ingest).not.toHaveBeenCalled();
  });

  it('uses only the backend-granted recovery with distinct URLs and stops at the unchanged budget', async () => {
    const { workflow, discover, evaluateCandidates } = setup();
    discover.mockResolvedValueOnce(discovered(['https://guides.example/initial']))
      .mockResolvedValueOnce(discovered(['https://other.example/replacement']));
    const result = await workflow.query(query, context);
    expect(discover).toHaveBeenCalledTimes(2);
    expect(discover.mock.calls[1][0]).toMatchObject({ excludedUrls: ['https://guides.example/initial'] });
    expect(evaluateCandidates).toHaveBeenCalledTimes(2);
    expect(result.body).toMatchObject({ revision: 2, nextAction: 'stop', discovery: {
      remainingTotalAcquisitionMs: 0, recoveryRemaining: 0, continuationRequired: false } });
    expect((await workflow.query({ ...query, idempotencyKey: 'same-budget-new-key' }, context)).body).toEqual(result.body);
    expect(discover).toHaveBeenCalledTimes(2);
  });

  it.each([undefined, 'false'])('preserves host discovery when configuration is %s', async value => {
    if (value === undefined) delete process.env[flag]; else process.env[flag] = value;
    const { workflow, discover, evaluateCandidates } = setup();
    expect((await workflow.query(query, context)).body).toMatchObject({ revision: 0, nextAction: 'search' });
    expect(discover).not.toHaveBeenCalled(); expect(evaluateCandidates).not.toHaveBeenCalled();
  });

  it('leaves v1 and explicitly supplied guide URLs under their original host workflow', async () => {
    const { workflow, discover } = setup();
    await workflow.query({ ...query, contractVersion: GAMING_HYBRID_CONTRACT_VERSION }, context);
    await workflow.query({ ...query, idempotencyKey: 'supplied-guide-query',
      question: 'Use https://supplied.example/guide to explain the copper gate.' }, context);
    expect(discover).not.toHaveBeenCalled();
  });

  it.each(['DISCOVERY_DISABLED', 'DISCOVERY_PROVIDER_UNCONFIGURED', 'DISCOVERY_PROVIDER_ERROR',
    'DISCOVERY_PROVIDER_TIMEOUT', 'DISCOVERY_NO_RESULTS'] as const)('reports %s without inventing results or spending acquisition', async reason => {
    const { workflow, discover, evaluateCandidates, generate } = setup();
    discover.mockResolvedValue({ ...discovered([]), discoveryFailureReason: reason });
    const result = await workflow.query(query, context);
    expect(result.body).toMatchObject({ revision: 0, nextAction: 'search', discovery: {
      remainingTotalAcquisitionMs: GAMING_HYBRID_V2_LIMITS.totalCandidateTimeoutMs, remainingCandidateUrls: 6 } });
    if (reason !== 'DISCOVERY_DISABLED') expect(result.body.reason).toBe(reason);
    expect(await workflow.query(query, context)).toEqual(result);
    expect(discover).toHaveBeenCalledTimes(1); expect(evaluateCandidates).not.toHaveBeenCalled();
    expect(generate).not.toHaveBeenCalled();
  });

  it('rejects unauthenticated requests before search and keeps idempotency payload-bound', async () => {
    const { workflow, discover } = setup();
    expect((await workflow.query(query, { ...context, actorKey: '' })).status).toBe(401);
    expect(discover).not.toHaveBeenCalled();
    await workflow.query(query, context);
    expect((await workflow.query({ ...query, question: 'A different gameplay question' }, context)).body.reason).toBe('IDEMPOTENCY_CONFLICT');
    expect(discover).toHaveBeenCalledTimes(2);
  });

  it('does not acquire after cancellation or TTL expiry during provider search', async () => {
    for (const outcome of ['cancelled', 'expired'] as const) {
      const { workflow, discover, evaluateCandidates, advance } = setup();
      const controller = new AbortController();
      discover.mockImplementation(async () => {
        if (outcome === 'cancelled') controller.abort(); else advance(600_001);
        return discovered();
      });
      const result = await workflow.query(query, { ...context, signal: controller.signal });
      expect(result.body.nextAction).toBe('stop');
      expect(evaluateCandidates).not.toHaveBeenCalled();
    }
  });

  it('gives discovery the topic and the known pages, and no field in which a player describes themselves', async () => {
    const { workflow, discover } = setup(namesOnly);
    await workflow.query({ ...query, currentArea: 'Copper Quay', class: 'Sentinel', constraints: ['No consumables'], role: 'Healer', progressPoint: 'Second bridge' }, context);
    const [input] = discover.mock.calls[0] as unknown as [Record<string, unknown>];
    expect(input).toMatchObject({ semanticTerms: ['Copper gate'], publicPages: [{ title: namesOnly.sources[0].title, headings: namesOnly.evidence[0].headingPath, text: namesOnly.evidence[0].text }] });
    expect(JSON.stringify(input)).not.toMatch(/Quay|Sentinel|consumables|Healer|bridge/u);
  });

  it('reserves the recovery revision during search and coalesces concurrent query replays', async () => {
    const { workflow, discover, evaluateCandidates } = setup();
    let release!: (value: GamingDiscoveryResult) => void;
    let notify!: () => void;
    const searching = new Promise<void>(resolve => { notify = resolve; });
    discover.mockResolvedValueOnce(discovered(['https://guides.example/initial'])).mockImplementationOnce(async () => {
      notify(); return new Promise(resolve => { release = resolve; });
    });
    const pending = workflow.query(query, context);
    await searching;
    const workflowId = evaluateCandidates.mock.calls[0][1].workflowId;
    const replay = workflow.query(query, context);
    const concurrent = await workflow.candidates({ contractVersion, workflowId, expectedRevision: 1,
      idempotencyKey: 'concurrent-host-candidate', candidates: [{ url: 'https://host.example/guide' }] }, context);
    expect(concurrent.body.reason).toBe('SUBMISSION_IN_PROGRESS');
    const otherActor = await workflow.candidates({ contractVersion, workflowId, expectedRevision: 1,
      idempotencyKey: 'cross-actor-candidate', candidates: [{ url: 'https://host.example/guide' }] },
    { ...context, actorKey: 'different-actor' });
    expect(otherActor.body.reason).toBe('WORKFLOW_UNAVAILABLE');
    release(discovered(['https://other.example/replacement']));
    const final = await pending;
    expect(await replay).toEqual(final);
    expect(final.body).toMatchObject({ revision: 2, nextAction: 'stop' });
    expect(discover).toHaveBeenCalledTimes(2); expect(evaluateCandidates).toHaveBeenCalledTimes(2);
  });

  it('re-admits, deduplicates and caps provider hints before normal candidate accounting', async () => {
    const { workflow, discover, evaluateCandidates } = setup();
    discover.mockResolvedValue(discovered(['https://127.0.0.1/private', 'https://guides.example/a?utm_source=search',
      'https://guides.example/a', 'https://guides.example/b', 'https://guides.example/c', 'https://guides.example/d']));
    const result = await workflow.query(query, context);
    expect(evaluateCandidates.mock.calls[0][0].candidates.map((item: { url: string }) => item.url))
      .toEqual(['https://guides.example/a', 'https://guides.example/b', 'https://guides.example/c']);
    expect(evaluateCandidates.mock.calls[1][0].candidates.map((item: { url: string }) => item.url)).toEqual(['https://guides.example/d']);
    expect(result.body).toMatchObject({ revision: 2, discovery: { remainingCandidateUrls: 2, remainingTotalAcquisitionMs: 0 } });
  });

  it('honors explicit 2.5-second stage caps under a 38-second parent and preserves host recovery accounting', async () => {
    jest.useFakeTimers();
    try {
      process.env.ARCANOS_GAMING_GUIDE_STAGE_TIMEOUT_MS = '2500';
      const { workflow, discover, evaluateCandidates } = setup();
      const controller = new AbortController();
      const startedAt = Date.now();
      discover.mockImplementationOnce(async () => {
        jest.setSystemTime(Date.now() + 4_000);
        return discovered(['https://guides.example/initial']);
      }).mockResolvedValueOnce(discovered([]));
      evaluateCandidates.mockImplementationOnce(async (_input: unknown, operation: { maxElapsedMs: number }) => {
        expect(operation.maxElapsedMs).toBe(12_000);
        jest.setSystemTime(Date.now() + operation.maxElapsedMs);
        return { accepted: [], knowledge: empty, decisions: [], acquisitionWorkMs: operation.maxElapsedMs };
      });
      const result = await runWithRequestAbortContext({ controller, signal: controller.signal,
        deadlineAt: startedAt + 38_000, timeoutMs: 38_000 }, () => workflow.query(query, { ...context, signal: controller.signal }));
      expect(result.body).toMatchObject({ revision: 1, nextAction: 'search', discovery: {
        continuationRequired: true, replacementAllowed: true, remainingTotalAcquisitionMs: 12_000 } });
      expect(38_000 - (Date.now() - startedAt)).toBe(22_000);
      expect(discover).toHaveBeenCalledTimes(2); expect(evaluateCandidates).toHaveBeenCalledTimes(1);
      // A fresh request may use the existing grant; no workflow or allowance is renewed.
      const continued = await workflow.candidates({ contractVersion, workflowId: result.body.workflowId,
        expectedRevision: result.body.revision, idempotencyKey: 'http-deadline-host-recovery',
        candidates: [{ url: 'https://host.example/replacement' }] }, context);
      expect(continued.body).toMatchObject({ revision: 2, nextAction: 'stop', discovery: { remainingTotalAcquisitionMs: 0 } });
      expect(evaluateCandidates.mock.calls[1][1].maxElapsedMs).toBe(12_000);
    } finally { jest.useRealTimers(); }
  });

  it('returns the original resumable grant if search uses the remaining automatic-work window', async () => {
    jest.useFakeTimers();
    try {
      process.env.ARCANOS_GAMING_GUIDE_STAGE_TIMEOUT_MS = '2500';
      const { workflow, discover, evaluateCandidates } = setup();
      const controller = new AbortController();
      const startedAt = Date.now();
      discover.mockImplementation(async () => {
        jest.setSystemTime(startedAt + 16_500);
        return discovered();
      });
      const result = await runWithRequestAbortContext({ controller, signal: controller.signal,
        deadlineAt: startedAt + 38_000, timeoutMs: 38_000 }, () => workflow.query(query, context));
      expect(result.body).toMatchObject({ revision: 0, nextAction: 'search', discovery: {
        continuationRequired: true, remainingTotalAcquisitionMs: 24_000, remainingCandidateUrls: 6 } });
      expect(evaluateCandidates).not.toHaveBeenCalled();
    } finally { jest.useRealTimers(); }
  });

  it('does no automatic search when the parent already has only the generation reserve remaining', async () => {
    const { workflow, discover, evaluateCandidates } = setup();
    const controller = new AbortController();
    const result = await runWithRequestAbortContext({ controller, signal: controller.signal,
      deadlineAt: Date.now() + 21_500, timeoutMs: 38_000 }, () => workflow.query(query, context));
    expect(result.body).toMatchObject({ revision: 0, nextAction: 'search', discovery: { continuationRequired: true } });
    expect(discover).not.toHaveBeenCalled(); expect(evaluateCandidates).not.toHaveBeenCalled();
  });

  it('aborts only the automatic search window and cleans its timer without cancelling the parent workflow', async () => {
    jest.useFakeTimers();
    try {
      process.env.ARCANOS_GAMING_GUIDE_STAGE_TIMEOUT_MS = '2500';
      const { workflow, discover, evaluateCandidates } = setup();
      const controller = new AbortController();
      let notify!: () => void;
      const searching = new Promise<void>(resolve => { notify = resolve; });
      discover.mockImplementation(async ({ signal }: { signal: AbortSignal }) => {
        notify();
        await new Promise<void>(resolve => signal.addEventListener('abort', () => resolve(), { once: true }));
        return { ...discovered([]), discoveryFailureReason: 'DISCOVERY_PROVIDER_TIMEOUT' };
      });
      const pending = runWithRequestAbortContext({ controller, signal: controller.signal,
        deadlineAt: Date.now() + 38_000, timeoutMs: 38_000 }, () => workflow.query(query, { ...context, signal: controller.signal }));
      await searching;
      await jest.advanceTimersByTimeAsync(16_500);
      const result = await pending;
      expect(result.body).toMatchObject({ revision: 0, nextAction: 'search', reason: 'DISCOVERY_PROVIDER_TIMEOUT',
        discovery: { continuationRequired: true, remainingTotalAcquisitionMs: 24_000 } });
      expect(controller.signal.aborted).toBe(false); expect(evaluateCandidates).not.toHaveBeenCalled();
      expect(jest.getTimerCount()).toBe(0);
    } finally { jest.useRealTimers(); }
  });

  it.each(['pipeline', 'module'] as const)('yields before search when an operator %s cap cannot fit the generation target', async cap => {
    process.env[cap === 'pipeline' ? 'ARCANOS_GAMING_GUIDE_PIPELINE_TIMEOUT_MS' : 'ARCANOS_GAMING_MODULE_TIMEOUT_MS'] = '10000';
    const { workflow, discover, evaluateCandidates } = setup();
    const result = await workflow.query(query, context);
    expect(result.body).toMatchObject({ revision: 0, nextAction: 'search', discovery: {
      continuationRequired: true, remainingCandidateUrls: 6, remainingTotalAcquisitionMs: 24_000 } });
    expect(discover).not.toHaveBeenCalled(); expect(evaluateCandidates).not.toHaveBeenCalled();
  });
});

describe('what starts a backend search, what it may spend and what it records', () => {
  const discoveryFlag = 'ARCANOS_GAMING_DISCOVERY_ENABLED';
  let previousDiscovery: string | undefined;
  let info: ReturnType<typeof jest.spyOn>;
  beforeEach(() => {
    previousDiscovery = process.env[discoveryFlag]; process.env[discoveryFlag] = 'true';
    clearGamingDiscoveryCache();
    info = jest.spyOn(logger, 'info').mockImplementation(() => undefined);
  });
  afterEach(() => {
    jest.restoreAllMocks(); clearGamingDiscoveryCache();
    if (previousDiscovery === undefined) delete process.env[discoveryFlag]; else process.env[discoveryFlag] = previousDiscovery;
  });
  const records = () => info.mock.calls.flatMap(([event, data]: any[]) => event === 'gaming.discovery.search' ? [data] : []);
  function stored(...texts: string[]) {
    const fetchedAt = new Date().toISOString();
    const source = (index: number) => ({ sourceId: 'source-' + index, url: 'https://guides.example.org/stored-' + index });
    return { context: '', sourceKnown: true, sources: texts.map((snippet, index) => ({ ...source(index), sourceType: 'supplied', fetchedAt, snippet })),
      evidence: texts.map((text, index) => ({ sourceId: source(index).sourceId, publicUrl: source(index).url, revisionId: 'revision-' + index,
        recordId: 'record-' + index, recordType: 'guide' as const, text, lexicalScore: 1, combinedScore: 1, provenance: { fetchedAt } })) };
  }
  /** The real discovery. Only the provider's own request is replaced. */
  function searching(respond: (request: GamingSearchRequest) => Promise<GamingSearchResult[]>) {
    const search = jest.fn(respond);
    const run = setup(namesOnly);
    run.discover.mockImplementation((async (input: Parameters<typeof discoverGamingSources>[0]) => discoverGamingSources({ ...input,
      provider: { id: 'allowance-fixture', version: 'v1', creditsPerRequest: 1, isConfigured: () => true, search } })) as never);
    return { ...run, search, queries: () => search.mock.calls.map(([request]) => request.query) };
  }
  const hit = (path: string): GamingSearchResult => ({ url: `https://guides.example/${path}`, title: 'Lantern Voyage copper gate guide',
    snippet: 'Open the Lantern Voyage copper gate.', providerRank: 1, provider: 'allowance-fixture' });
  const conversation = { version: 'gaming-semantic-v2', interpretation: 'The player describes how they like to play.' } as const;

  it.each([
    ['a stated preference', { question: 'I like slow, careful play. Should I stay with a shield or try two swords?', semanticAssistance: conversation },
      empty, { nextAction: 'answer', reason: 'CONVERSATIONAL_ANSWER' }],
    ['a strategic choice without a new fact', { question: 'Should I explore first or rush the story if I get bored easily?', semanticAssistance: conversation },
      empty, { nextAction: 'answer', reason: 'CONVERSATIONAL_ANSWER' }],
    ['a question that stored evidence covers', {}, stored('Open the copper gate using the copper key. Turn the copper key twice and wait until the copper gate opens.'),
      { coverageSatisfied: true }],
    ['a page that the player named', { question: 'Use https://supplied.example/guide to explain the copper gate.' },
      empty, { nextAction: 'search', reason: 'REQUIRED_SUPPLIED_GUIDE_UNAVAILABLE' }],
    ['a claim about the current patch', { game: 'Elden Ring', question: 'What did the latest Elden Ring patch change about combat balance?' },
      empty, { nextAction: 'verify_currentness', discovery: { type: 'currentness_verification' } }],
    ['stored evidence that may be outdated', { semanticAssistance: { version: 'gaming-semantic-v2', evidenceNeed: 'current_patch' } },
      stored('Open the copper gate using the copper key. Turn the copper key twice and wait until the copper gate opens.'),
      { nextAction: 'verify_currentness', reason: 'CURRENT_OFFICIAL_INDEX_REQUIRED', discovery: { type: 'currentness_verification' } }],
    ['stored pages that contradict each other', { question: 'How much does the north bridge toll cost?' },
      stored('The north bridge toll costs six brass coins per crossing.', 'The north bridge toll costs 9 brass coins per crossing.'),
      { nextAction: 'stop', reason: 'CONTRADICTORY_EVIDENCE' }]
  ])('sends no web search for %s', async (_label, request, knowledge, expected) => {
    const discover = jest.fn(async () => discovered());
    const generate = jest.fn<any>(async () => ({ ok: true, route: 'gaming', mode: 'guide',
      data: { response: 'Stay with the shield if you like careful play.', sources: [] } }));
    const workflow = createGamingHybridWorkflow({ retrieve: async () => knowledge as never, discover, generate });
    expect((await workflow.query({ ...query, ...request }, context)).body).toMatchObject(expected);
    expect(discover).not.toHaveBeenCalled();
    expect(records()).toEqual([]);
  });

  it('lets the topic and the goals name words of the player, and never the interpretation', async () => {
    const question = 'My wife Tamsin is ill. I am stuck at the Tide Queen. How do I dodge her lantern sweep?';
    const named = async (semanticAssistance: Record<string, unknown>) => {
      clearGamingDiscoveryCache();
      const run = searching(async () => []);
      await run.workflow.query({ ...query, question, semanticAssistance: { evidenceNeed: 'required', ...semanticAssistance } }, context);
      return run.queries()[0];
    };
    const interpretation = 'The wife Tamsin is ill, and the player wants to dodge the sweep of the Tide Queen.';
    expect(await named({ version: 'gaming-semantic-v2', topic: 'Tide Queen', interpretation })).toBe('"Lantern Voyage" tide queen guide');
    expect(await named({ version: 'gaming-semantic-v2', evidenceRequirements: ['dodge the Tide Queen'], interpretation })).toBe('"Lantern Voyage" dodge tide queen guide');
    // One word that no page writes, and nothing is searched.
    expect(await named({ version: 'gaming-semantic-v2', topic: 'Tide Queen lantern sweep', interpretation })).toBeUndefined();
    // Without a topic nobody says which words are public, so nothing is searched.
    expect(await named({ version: 'gaming-semantic-v2', interpretation })).toBeUndefined();
    expect(await named({ version: 'gaming-semantic-v1', interpretation })).toBeUndefined();
  });

  it('asks only for the part that stored evidence leaves open', async () => {
    const run = searching(async () => []);
    const answer = stored('Open the copper gate using the copper key. Turn the copper key twice and wait until the copper gate opens.');
    const workflow = createGamingHybridWorkflow({ discover: run.discover, evaluateCandidates: run.evaluateCandidates,
      retrieve: async () => ({ ...answer, sources: [...answer.sources, ...namesOnly.sources], evidence: [...answer.evidence, ...namesOnly.evidence] }) as never });
    const result = await workflow.query({ ...query, question: 'How do I open the copper gate, and where do I find the brass handle?',
      semanticAssistance: { ...query.semanticAssistance, evidenceRequirements: ['How to open the copper gate', 'Location of the brass handle'] } }, context);
    expect(result.body.missingCoverage).toEqual(['requested location']);
    expect(run.queries()).toEqual(['"Lantern Voyage" copper gate open brass handle guide', '"Lantern Voyage" brass handle guide']);
    expect(records()).toMatchObject([{ openPartCount: 1, providerRequests: 2, outcome: 'ok', discoveryFailureReason: 'DISCOVERY_NO_RESULTS' }]);
  });

  it('takes pages that were not tried yet from the cache before it asks again', async () => {
    const run = searching(async ({ query: text }) => text.includes('mechanics') ? [hit('d'), hit('e')] : [hit('a'), hit('b'), hit('c')]);
    await run.workflow.query(query, context);
    expect(run.evaluateCandidates.mock.calls.map(([input]: any[]) => input.candidates.length)).toEqual([3, 2]);
    expect(records()).toMatchObject([{ round: 1, providerRequests: 2, submittedCandidateCount: 3 },
      { round: 2, discoveryCacheHit: true, providerRequests: 0, credits: 0, submittedCandidateCount: 2, outcome: 'ok' }]);
    expect(run.search).toHaveBeenCalledTimes(2);
  });

  it('records one entry for each search with its cost and without a question, query or URL', async () => {
    const run = searching(async ({ query: text }) => text.includes('mechanics') ? [hit('second')] : [hit('first')]);
    const { body } = await run.workflow.query({ ...query, question: "I'm Thorgrim. How do I open the copper gate?" }, context);
    const common = { requestId: context.requestId, workflowId: body.workflowId, searchProvider: 'allowance-fixture',
      openPartCount: expect.any(Number), searchQueryHash: expect.stringMatching(/^[a-f0-9]{64}$/u), discoveryElapsedMs: expect.any(Number),
      outcome: 'ok', discoveryFailureReason: undefined };
    // Both pages failed, so the granted recovery asks again. That spends the rest of the allowance.
    expect(records()).toEqual([
      { ...common, trigger: 'QUESTION_COVERAGE_INSUFFICIENT', round: 1, discoveryCacheHit: false, providerRequests: 2, credits: 2,
        searchResultCount: 2, submittedCandidateCount: 2 },
      { ...common, trigger: 'SOURCE_ACQUISITION_UNVERIFIED', round: 2, discoveryCacheHit: false, providerRequests: 2, credits: 2,
        searchResultCount: 2, submittedCandidateCount: 0, outcome: 'ok', discoveryFailureReason: 'DISCOVERY_ALL_CANDIDATES_REJECTED' }
    ]);
    expect(JSON.stringify(records())).not.toMatch(/copper|gate|thorgrim|lantern|https?:|guides\.example/iu);
    expect(run.search).toHaveBeenCalledTimes(4);
    // The same question in other words finds the pages in the cache and cannot buy another recovery.
    await run.workflow.query({ ...query, idempotencyKey: 'recorded-reworded', question: 'The copper gate: how do I open it?' }, context);
    expect(records().slice(2)).toMatchObject([{ round: 1, discoveryCacheHit: true, providerRequests: 0, submittedCandidateCount: 2 },
      { round: 2, providerRequests: 0, outcome: 'budget_exhausted' }]);
    expect(run.search).toHaveBeenCalledTimes(4);
  });

  it.each([
    ['DISCOVERY_PROVIDER_ERROR', 'failed'], ['DISCOVERY_PROVIDER_TIMEOUT', 'timeout'], ['DISCOVERY_BUDGET_EXHAUSTED', 'budget_exhausted'],
    ['DISCOVERY_PROVIDER_UNCONFIGURED', 'not_configured'], ['DISCOVERY_DISABLED', 'not_configured'], ['DISCOVERY_NO_RESULTS', 'ok'],
    ['DISCOVERY_ALL_CANDIDATES_REJECTED', 'ok'], ['DISCOVERY_LOW_QUALITY', 'ok']
  ] as const)('records %s as %s', async (discoveryFailureReason, outcome) => {
    const { workflow, discover } = setup();
    discover.mockResolvedValue({ ...discovered([]), discoveryFailureReason });
    await workflow.query(query, context);
    expect(records()).toMatchObject([{ outcome, discoveryFailureReason, submittedCandidateCount: 0 }]);
  });

  it('records a granted search that the remaining request time does not allow', async () => {
    const { workflow, discover } = setup();
    const controller = new AbortController();
    await runWithRequestAbortContext({ controller, signal: controller.signal,
      deadlineAt: Date.now() + 21_500, timeoutMs: 38_000 }, () => workflow.query(query, context));
    expect(discover).not.toHaveBeenCalled();
    expect(records()).toMatchObject([{ round: 1, outcome: 'budget_exhausted', providerRequests: 0, submittedCandidateCount: 0 }]);
  });

  it.each(['cancelled', 'expired'] as const)('still records what a %s search has spent', async outcome => {
    const controller = new AbortController();
    const run = searching(async () => {
      if (outcome === 'cancelled') controller.abort(); else run.advance(600_001);
      return [hit('late')];
    });
    await run.workflow.query(query, { ...context, signal: controller.signal });
    expect(records()).toMatchObject([{ providerRequests: 2, credits: 2, submittedCandidateCount: 0 }]);
    expect(run.evaluateCandidates).not.toHaveBeenCalled();
  });

  it('gives one search four requests, whatever key, filler words or word order asks again', async () => {
    const run = searching(async () => { throw new Error('unavailable'); });
    const ask = async (question: string, idempotencyKey: string, actorKey = context.actorKey) =>
      (await run.workflow.query({ ...query, question, idempotencyKey }, { ...context, actorKey })).body;
    const first = await ask('How do I open the copper gate?', 'allowance-first');
    expect(first).toMatchObject({ nextAction: 'search', reason: 'DISCOVERY_PROVIDER_ERROR' });
    expect(run.search).toHaveBeenCalledTimes(2);
    // An equal question under a new key, and a retry, return the same workflow.
    expect((await ask('how do I open  the copper gate?', 'allowance-new-key')).workflowId).toBe(first.workflowId);
    expect((await ask('How do I open the copper gate?', 'allowance-first')).workflowId).toBe(first.workflowId);
    expect(run.search).toHaveBeenCalledTimes(2);
    // Other wording starts another workflow and still finds the same allowance.
    const reworded = await ask('The copper gate: how do I open it?', 'allowance-reworded');
    expect(reworded.workflowId).not.toBe(first.workflowId);
    expect(run.search).toHaveBeenCalledTimes(4);
    const refused = await ask('Hello! Please tell me how to open the copper gate.', 'allowance-reworded-again');
    expect(run.search).toHaveBeenCalledTimes(4);
    // The host may still search. Only the automatic search has ended.
    expect(refused).toMatchObject({ nextAction: 'search', reason: 'DISCOVERY_BUDGET_EXHAUSTED', discovery: { continuationRequired: true, remainingCandidateUrls: 6 } });
    expect(records().map((record: any) => record.outcome)).toEqual(['failed', 'failed', 'budget_exhausted']);

    await ask('How do I open the silver gate?', 'allowance-other-search');
    expect(run.search).toHaveBeenCalledTimes(6);
    await ask('How do I open the copper gate?', 'allowance-other-actor', 'another-fixture-actor');
    expect(run.search).toHaveBeenCalledTimes(8);
    run.advance(GAMING_HYBRID_V2_LIMITS.workflowTtlMs);
    await ask('Now, how can I open the copper gate?', 'allowance-later');
    expect(run.search).toHaveBeenCalledTimes(10);
  });

  it('does not let parallel wordings spend the same remainder twice', async () => {
    const run = searching(async () => { throw new Error('unavailable'); });
    const wordings = ['How do I open the copper gate?', 'The copper gate: how do I open it?', 'Please tell me how to open the copper gate.',
      'How can I open that copper gate?'];
    const results = await Promise.all(wordings.map((question, index) => run.workflow.query({ ...query, question,
      idempotencyKey: `allowance-parallel-${index}` }, context)));
    expect(new Set(results.map(result => result.body.workflowId)).size).toBe(4);
    expect(run.search).toHaveBeenCalledTimes(4);
  });

  it('searches after a clarification reply within the rounds and requests of the same workflow', async () => {
    const run = searching(async ({ query: text }) => text.includes('mechanics') ? [hit('gate-controls')] : [hit('controls')]);
    const request = { ...query, question: 'What are the controls of the copper gate?' };
    const asked = await run.workflow.query(request, context);
    expect(asked.body).toMatchObject({ nextAction: 'clarify', reason: 'PLATFORM_REQUIRED' });
    expect(run.search).not.toHaveBeenCalled();
    const reply = { ...request, platform: 'PC', idempotencyKey: 'clarified-search', workflowId: asked.body.workflowId, expectedRevision: asked.body.revision };
    const result = await run.workflow.query(reply, context);
    expect(result.body.workflowId).toBe(asked.body.workflowId);
    expect(run.queries()[0]).toContain('PC');
    expect(run.evaluateCandidates).toHaveBeenCalledTimes(1);
    expect(records().map((record: any) => [record.round, record.providerRequests])).toEqual([[1, 2], [2, 2]]);
    // The same reply again, or a reply without a pending question, sends nothing.
    expect(await run.workflow.query(reply, context)).toEqual(result);
    expect((await run.workflow.query({ ...reply, idempotencyKey: 'clarified-search-again', expectedRevision: result.body.revision }, context)).body.reason)
      .toBe('CLARIFICATION_NOT_PENDING');
    expect(run.search).toHaveBeenCalledTimes(4);
  });

  it.each([
    ['no topic', { semanticAssistance: { version: 'gaming-semantic-v2', evidenceNeed: 'required' } }, 'TOPIC_NOT_SHARED'],
    ['a topic that repeats a private name', { question: 'How do I open the copper gate with my friend Orlin?',
      semanticAssistance: { ...query.semanticAssistance, topic: 'Orlin copper gate' } }, 'TOPIC_NOT_PUBLIC'],
    ['a title that names a private server', { game: "Lantern Voyage on Orlin's server" }, 'TITLE_NOT_PUBLIC'],
    ['a platform that says more than its name', { platform: "Orlin's PC" }, 'SCOPE_NOT_PUBLIC']
  ])('leaves the search to the frontend for %s, with the workflow intact', async (_label, more, declined) => {
    const run = searching(async () => [hit('gate')]);
    const { status, body } = await run.workflow.query({ ...query, ...more }, context);
    expect({ status, ...body }).toMatchObject({ status: 200, revision: 0, state: 'discovery_required', nextAction: 'search', reason: 'DISCOVERY_QUERY_WITHHELD',
      discovery: { round: 0, continuationRequired: true, remainingCandidateUrls: 6, remainingTotalAcquisitionMs: GAMING_HYBRID_V2_LIMITS.totalCandidateTimeoutMs } });
    expect(run.search).not.toHaveBeenCalled();
    // An operator can tell this from a search without results, and why it was not made.
    expect(records()).toMatchObject([{ providerRequests: 0, outcome: 'declined', declined }]);
    // The pages that the frontend finds itself are taken as always.
    await run.workflow.candidates({ contractVersion, workflowId: body.workflowId, expectedRevision: body.revision, idempotencyKey: 'declined-host-pages',
      discoveryType: 'gameplay_evidence', candidates: [{ url: 'https://guides.example/gate' }] }, context);
    expect(run.evaluateCandidates).toHaveBeenCalledTimes(1);
  });
});
