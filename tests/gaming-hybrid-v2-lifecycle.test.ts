import { createHash } from 'node:crypto';
import { describe, expect, it, jest } from '@jest/globals';
import { createGamingHybridWorkflow } from '../src/services/gamingHybridKnowledge.js';
import { evaluateGamingHybridCandidates } from '../src/services/gamingHybridCandidates.js';
import { GAMING_HYBRID_CONTRACT_VERSION, GAMING_HYBRID_V2_CONTRACT_VERSION as contractVersion,
  GAMING_HYBRID_V2_LIMITS } from '../src/shared/gaming/gamingHybridContract.js';
import { gamingHybridCitationTargets, projectGamingHybridSuppliedGuides,
  withoutGamingMarkdownLinkTitles } from '../src/shared/gaming/gamingHybridPolicyCore.js';
import type { GamingStoredKnowledgeContext } from '../src/services/gamingStoredKnowledge.js';

const start = Date.parse('2026-10-03T12:00:00.000Z');
const context = { actorKey: 'fixture-recovery-actor', requestId: 'fixture-recovery-request' };
const query = { contractVersion, idempotencyKey: 'v2-lifecycle-query', question: 'How do I open the copper gate?', game: 'Lantern Voyage' };
const empty: GamingStoredKnowledgeContext = { context: '', sources: [], evidence: [], sourceKnown: false };
function setup() {
  let clock = start;
  const evaluateCandidates = jest.fn(async () => ({ decisions: [{ decision: 'rejected' as const, submittedIndex: 0,
    url: 'https://fixture.example/failed', reasonCodes: ['SOURCE_INACCESSIBLE'] }], accepted: [], knowledge: empty,
    acquisitionWorkMs: 12_000 }));
  const generate = jest.fn<any>();
  const workflow = createGamingHybridWorkflow({ retrieve: async () => empty, evaluateCandidates, generate, now: () => clock });
  return { workflow, evaluateCandidates, generate, advance: (elapsed: number) => { clock += elapsed; } };
}
function submission(workflowId: string, expectedRevision: number, suffix = 'initial') {
  return { contractVersion, workflowId, expectedRevision, idempotencyKey: `v2-candidate-${suffix}`,
    candidates: [{ url: `https://fixture.example/${suffix}` }] };
}

describe('v2 actor-bound recovery lifecycle', () => {
  it('stops when the complete structural conflict assessment is unavailable', async () => {
    const generate = jest.fn<any>();
    const evaluateCandidates = jest.fn<any>();
    const workflow = createGamingHybridWorkflow({ retrieve: async () => ({ ...empty,
      structuralConflictAssessmentUnavailable: true }), generate, evaluateCandidates, now: () => start });
    const result = await workflow.query(query, context);
    expect(result.body).toMatchObject({ contractVersion, revision: 0, nextAction: 'stop',
      reason: 'STRUCTURAL_CONFLICT_ASSESSMENT_UNVERIFIED', evidenceSelected: false, coverageSatisfied: false,
      gapAssessmentStatus: 'unknown', selectedCandidateIds: [], selectedEvidenceIds: [],
      discovery: { continuationRequired: false, replacementAllowed: false } });
    expect(result.body.answer).toBeUndefined();
    expect(generate).not.toHaveBeenCalled(); expect(evaluateCandidates).not.toHaveBeenCalled();
  });

  it('preserves the requested protocol on query conflicts and capacity failures', async () => {
    const { workflow } = setup();
    const first = await workflow.query(query, context);
    expect((await workflow.query({ ...query, question: 'How do I open the silver gate?' }, context)).body)
      .toMatchObject({ contractVersion, revision: 0, reason: 'IDEMPOTENCY_CONFLICT', nextAction: 'stop' });
    expect((await workflow.query({ ...query, idempotencyKey: 'v2-version-conflict',
      version: '1.0', requestedVersion: '2.0' }, context)).body)
      .toMatchObject({ contractVersion, reason: 'VERSION_CONTEXT_CONFLICT', nextAction: 'stop' });
    expect((await workflow.query({ ...query, idempotencyKey: 'v2-context-invalid', requestedVersion: 'latest' }, context)).body)
      .toMatchObject({ contractVersion, reason: 'INVALID_REQUEST', nextAction: 'stop' });
    for (let index = 1; index < GAMING_HYBRID_V2_LIMITS.workflowsPerActor; index += 1) {
      await workflow.query({ ...query, idempotencyKey: `v2-capacity-${index}`, question: `Explain fixture objective ${index}.` }, context);
    }
    expect((await workflow.query({ ...query, idempotencyKey: 'v2-capacity-overflow', question: 'Explain fixture overflow.' }, context)).body)
      .toMatchObject({ contractVersion, revision: 0, reason: 'WORKFLOW_CAPACITY_REACHED', nextAction: 'retry_later' });
    expect(first.body.contractVersion).toBe(contractVersion);
  });

  it('normalizes equivalent Semantic V2 version fields without changing the original question', async () => {
    const retrieve = jest.fn(async () => empty);
    const workflow = createGamingHybridWorkflow({ retrieve, discover: async () => ({ candidates: [], searchResultCount: 0,
      candidateCount: 0, rejectedCandidateCount: 0, discoveryCacheHit: false, discoveryElapsedMs: 0, candidateRankingElapsedMs: 0 }) });
    const question = '  What changed in patch 8.0 for Ventures?  ';
    const payload = { contractVersion, idempotencyKey: 'semantic-version-alias', game: 'SWTOR', question,
      version: 'v8.0', requestedVersion: '8.0', semanticAssistance: { version: 'gaming-semantic-v2', evidenceNeed: 'required' } };
    const result = await workflow.query(payload, context);
    expect(result.body).toMatchObject({ state: 'discovery_required' });
    expect(retrieve).toHaveBeenCalledWith(expect.objectContaining({ prompt: question, requestedVersion: '8.0' }));
    expect((await workflow.query({ ...payload, idempotencyKey: 'semantic-version-conflict', version: '8.1', requestedVersion: '8.1' }, context)).body)
      .toMatchObject({ reason: 'VERSION_CONTEXT_CONFLICT', nextAction: 'stop' });
    expect(retrieve).toHaveBeenCalledTimes(1);
  });

  it.each(['How do talismans work in the game Elden Ring?',
    'How do I avoid traps and not die in the game Elden Ring?',
    'How do I survive? I do not want to die in the game Elden Ring.',
    'How do I survive? I don’t want another defeat in the game Elden Ring.',
    'What should I do? I do not need to craft armor in the game Elden Ring.',
    'I am not asking about shouts because I want advice in the game Elden Ring.',
    'I am not asking about shouts. How do talismans work in the game Elden Ring?'])
  ('asks about a conflicting explicit game scope before retrieval or generation for %s', async question => {
    const retrieve = jest.fn(async () => empty);
    const generate = jest.fn<any>();
    const workflow = createGamingHybridWorkflow({ retrieve, generate });
    const result = await workflow.query({ ...query, game: 'The Elder Scrolls V: Skyrim',
      question,
      semanticAssistance: { version: 'gaming-semantic-v2', topic: 'Skyrim equipment', evidenceNeed: 'required' } }, context);
    expect(result.body).toMatchObject({ state: 'clarification_required', nextAction: 'clarify', reason: 'GAME_CONTEXT_CONFLICT' });
    expect(result.body.workflowId).toBeUndefined();
    expect(retrieve).not.toHaveBeenCalled();
    expect(generate).not.toHaveBeenCalled();
  });

  it.each(['How do shouts work? I am not asking about mechanics in the game Elden Ring.',
    'How do shouts work\nI am not asking about armor, crafting or quests in the game Elden Ring.',
    'How do shouts work? I don’t want advice about armor in the game Elden Ring.',
    'How do shouts work? I do not want advice about armor in the game Elden Ring.',
    'How do shouts work? I do not want to know how crafting works in the game Elden Ring.',
    'How do shouts work? I do not want to discuss armor in the game Elden Ring.'])
  ('honors the exclusion instead of changing games for %s', async question => {
    const retrieve = jest.fn(async () => empty);
    const generate = jest.fn<any>();
    const workflow = createGamingHybridWorkflow({ retrieve, generate });
    const game = 'The Elder Scrolls V: Skyrim';
    const result = await workflow.query({ ...query, game, question,
      semanticAssistance: { version: 'gaming-semantic-v2', topic: 'shouts', evidenceNeed: 'required' } }, context);
    expect(result.body.reason).not.toBe('GAME_CONTEXT_CONFLICT');
    expect(retrieve).toHaveBeenCalledWith(expect.objectContaining({ game, prompt: question }));
    expect(generate).not.toHaveBeenCalled();
  });

  it.each(['https://fixture.example/rejected', '[this guide](https://fixture.example/rejected)'])
  ('asks instead of acquiring an explicitly excluded guide at %s', async reference => {
    const { workflow, evaluateCandidates, generate } = setup();
    const result = await workflow.query({ ...query, question: `How does movement timing work? Do not use ${reference}.`,
      semanticAssistance: { version: 'gaming-semantic-v2', topic: 'movement timing', evidenceNeed: 'specific_source',
        requiredSourceUrl: 'https://fixture.example/rejected' } }, context);
    expect(result.body).toMatchObject({ nextAction: 'clarify', reason: 'GUIDE_SOURCE_CONTEXT_CONFLICT' });
    expect(result.body.workflowId).toBeUndefined();
    expect(evaluateCandidates).not.toHaveBeenCalled();
    expect(generate).not.toHaveBeenCalled();
  });

  it('grants exactly one recovery, charges failures and replays completed operations without work', async () => {
    const { workflow, evaluateCandidates, generate } = setup();
    const first = await workflow.query(query, context);
    expect(first.body).toMatchObject({ contractVersion, revision: 0, nextAction: 'search',
      discovery: { maxRounds: 2, recoveryRemaining: 1, replacementAllowed: false, remainingTotalAcquisitionMs: 24_000 } });
    const initial = submission(first.body.workflowId!, 0);
    const grant = await workflow.candidates(initial, context);
    expect(grant.body).toMatchObject({ revision: 1, nextAction: 'search', gapAssessmentStatus: 'unknown',
      discovery: { replacementAllowed: true, recoveryRemaining: 1, remainingTotalAcquisitionMs: 12_000,
        remainingCandidateUrls: 5, continuationRequired: true } });
    expect(await workflow.candidates(initial, context)).toEqual(grant);
    expect(evaluateCandidates).toHaveBeenCalledTimes(1);
    const recovery = submission(first.body.workflowId!, 1, 'replacement');
    const stop = await workflow.candidates(recovery, context);
    expect(stop.body).toMatchObject({ revision: 2, nextAction: 'stop',
      discovery: { round: 2, maxRounds: 2, replacementAllowed: false, recoveryRemaining: 0,
        remainingTotalAcquisitionMs: 0, nextSubmissionCandidateLimit: 0, continuationRequired: false } });
    expect(await workflow.candidates(recovery, context)).toEqual(stop);
    expect((await workflow.candidates(submission(first.body.workflowId!, 2, 'third'), context)).body.reason).toBe('WORKFLOW_CLOSED');
    expect(evaluateCandidates).toHaveBeenCalledTimes(2);
    expect(generate).not.toHaveBeenCalled();
  });

  it('preserves a recognized v2 discriminator in validation failures instead of reporting v1', async () => {
    const { workflow, evaluateCandidates } = setup();
    expect((await workflow.query({ ...query, unsupportedHint: true }, context)).body)
      .toMatchObject({ contractVersion, revision: 0, reason: 'INVALID_REQUEST', nextAction: 'stop' });
    const first = await workflow.query(query, context);
    const { expectedRevision: _revision, ...missingRevision } = submission(first.body.workflowId!, 0);
    expect((await workflow.candidates(missingRevision, context)).body)
      .toMatchObject({ contractVersion, revision: 0, reason: 'INVALID_REQUEST', nextAction: 'stop' });
    expect(evaluateCandidates).not.toHaveBeenCalled();
    const accepted = await workflow.candidates(submission(first.body.workflowId!, 0), context);
    expect(accepted.body).toMatchObject({ contractVersion, revision: 1 });
    expect((await workflow.candidates(submission(first.body.workflowId!, 0, 'stale-after-invalid'), context)).body)
      .toMatchObject({ contractVersion, revision: 1, reason: 'STALE_WORKFLOW_REVISION' });
  });

  it('rejects changed payload, stale revisions, cross-actor IDs and version upgrades', async () => {
    const { workflow, evaluateCandidates } = setup();
    const first = await workflow.query(query, context);
    const initial = submission(first.body.workflowId!, 0);
    await workflow.candidates(initial, context);
    expect((await workflow.candidates({ ...initial, candidates: [{ url: 'https://fixture.example/changed' }] }, context)).body.reason).toBe('IDEMPOTENCY_CONFLICT');
    expect((await workflow.candidates(submission(first.body.workflowId!, 0, 'stale'), context)).body.reason).toBe('STALE_WORKFLOW_REVISION');
    expect((await workflow.candidates(submission(first.body.workflowId!, 1, 'other'), { ...context, actorKey: 'another-actor' })).body.reason).toBe('WORKFLOW_UNAVAILABLE');
    expect((await workflow.candidates({ ...initial, contractVersion: GAMING_HYBRID_CONTRACT_VERSION, expectedRevision: undefined }, context)).body.reason).toBe('INVALID_REQUEST');
    const { expectedRevision: _revision, ...legacy } = initial;
    expect((await workflow.candidates({ ...legacy, contractVersion: GAMING_HYBRID_CONTRACT_VERSION }, context)).body.reason).toBe('PROTOCOL_VERSION_MISMATCH');
    expect(evaluateCandidates).toHaveBeenCalledTimes(1);
  });

  it('cannot release another in-flight lock through a conflicting same-key request', async () => {
    const { workflow, evaluateCandidates } = setup();
    let finish!: (value: Awaited<ReturnType<typeof evaluateCandidates>>) => void;
    evaluateCandidates.mockImplementationOnce(async () => new Promise(resolve => { finish = resolve; }));
    const first = await workflow.query(query, context);
    const initial = submission(first.body.workflowId!, 0);
    const pending = workflow.candidates(initial, context);
    await Promise.resolve(); await Promise.resolve();
    expect((await workflow.candidates({ ...initial, candidates: [{ url: 'https://fixture.example/changed' }] }, context)).body.reason).toBe('IDEMPOTENCY_CONFLICT');
    expect((await workflow.candidates(submission(first.body.workflowId!, 1, 'concurrent'), context)).body.reason).toBe('SUBMISSION_IN_PROGRESS');
    finish({ decisions: [], accepted: [], knowledge: empty, acquisitionWorkMs: 12_000 });
    const result = await pending;
    expect(result.body.revision).toBe(1);
    expect(evaluateCandidates).toHaveBeenCalledTimes(1);
  });

  it('rejects expired continuations and identical expired query retries without renewed allowance', async () => {
    const { workflow, evaluateCandidates, advance } = setup();
    const first = await workflow.query(query, context);
    advance(GAMING_HYBRID_V2_LIMITS.workflowTtlMs);
    expect((await workflow.candidates(submission(first.body.workflowId!, 0), context)).body.reason).toBe('WORKFLOW_UNAVAILABLE');
    expect((await workflow.query(query, context)).body).toMatchObject({ contractVersion, nextAction: 'stop', reason: 'WORKFLOW_EXPIRED' });
    expect(evaluateCandidates).not.toHaveBeenCalled();
  });

  it('rejects an otherwise valid continuation on another replica or a restarted coordinator before work', async () => {
    const original = setup();
    const first = await original.workflow.query(query, context);
    const grant = await original.workflow.candidates(submission(first.body.workflowId!, 0), context);
    expect(grant.body.discovery).toMatchObject({ replacementAllowed: true, recoveryRemaining: 1 });
    const continuation = submission(first.body.workflowId!, grant.body.revision!, 'instance-continuation');
    // Fresh constructors model independent memory on another replica and after
    // restart. Neither receives the original workflow's state or allowances.
    for (const isolated of [setup(), setup()]) {
      const rejected = await isolated.workflow.candidates(continuation, context);
      expect(rejected).toMatchObject({ status: 404, body: { contractVersion, reason: 'WORKFLOW_UNAVAILABLE', nextAction: 'stop' } });
      expect(rejected.body.answer).toBeUndefined();
      expect(isolated.evaluateCandidates).not.toHaveBeenCalled(); expect(isolated.generate).not.toHaveBeenCalled();
    }
    const completed = await original.workflow.candidates(continuation, context);
    expect(completed.body).toMatchObject({ revision: 2, discovery: { round: 2, recoveryRemaining: 0 } });
    expect(original.evaluateCandidates).toHaveBeenCalledTimes(2); expect(original.generate).not.toHaveBeenCalled();
  });

  it('keeps acquisition hints and replay observations on the original absolute expiry through recovery', async () => {
    const { workflow, evaluateCandidates, generate, advance } = setup();
    const first = await workflow.query(query, context);
    advance(9 * 60_000);
    const initial = submission(first.body.workflowId!, 0);
    const grant = await workflow.candidates(initial, context);
    const expiry = new Date(start + GAMING_HYBRID_V2_LIMITS.workflowTtlMs).toISOString();
    expect(grant.body.discovery!.acquisitionHints).toEqual([{ scope: 'url', target: 'https://fixture.example/failed',
      reasonCode: 'SOURCE_INACCESSIBLE', observedAt: new Date(start + 9 * 60_000).toISOString(), expiresAt: expiry }]);
    advance(15_000);
    expect(await workflow.candidates(initial, context)).toEqual(grant);
    expect(evaluateCandidates).toHaveBeenCalledTimes(1);
    advance(15_000);
    const recovery = await workflow.candidates(submission(first.body.workflowId!, grant.body.revision!, 'hint-recovery'), context);
    expect(recovery.body.discovery!.acquisitionHints).toEqual([{ scope: 'url', target: 'https://fixture.example/failed',
      reasonCode: 'SOURCE_INACCESSIBLE', observedAt: new Date(start + 9 * 60_000 + 30_000).toISOString(), expiresAt: expiry }]);
    advance(30_000);
    const expired = await workflow.candidates(submission(first.body.workflowId!, recovery.body.revision!, 'after-hint-expiry'), context);
    expect(expired).toMatchObject({ status: 404, body: { reason: 'WORKFLOW_UNAVAILABLE', nextAction: 'stop' } });
    expect(expired.body.discovery).toBeUndefined();
    expect((await workflow.query(query, context)).body).toMatchObject({ reason: 'WORKFLOW_EXPIRED', nextAction: 'stop' });
    expect(evaluateCandidates).toHaveBeenCalledTimes(2); expect(generate).not.toHaveBeenCalled();
  });

  it('keeps one URL access observation from poisoning another allowed URL or overriding security admission', async () => {
    let clock = start;
    const resolveDocument = jest.fn(async (_url: string) => {
      clock += 250;
      throw new Error('Synthetic acquisition fixture failure.');
    });
    const evaluateCandidates = jest.fn<typeof evaluateGamingHybridCandidates>((input, callContext) =>
      evaluateGamingHybridCandidates(input, callContext, { resolveDocument }));
    const generate = jest.fn<any>();
    const workflow = createGamingHybridWorkflow({ retrieve: async () => empty, evaluateCandidates, generate, now: () => clock });
    const failedUrl = 'https://fixture.example/first-unavailable';
    const allowedUrl = 'https://fixture.example/another-guide';
    const blockedUrl = 'https://127.0.0.1/private-guide';
    const first = await workflow.query(query, context);
    const grant = await workflow.candidates({ ...submission(first.body.workflowId!, 0), candidates: [{ url: failedUrl }] }, context);
    expect(grant.body.discovery!.acquisitionHints).toEqual([expect.objectContaining({ scope: 'url', target: failedUrl,
      reasonCode: 'SOURCE_FETCH_FAILED', expiresAt: new Date(start + GAMING_HYBRID_V2_LIMITS.workflowTtlMs).toISOString() })]);
    const recovery = await workflow.candidates({ ...submission(first.body.workflowId!, grant.body.revision!, 'safe-url-recovery'),
      candidates: [{ url: allowedUrl }, { url: blockedUrl }] }, context);
    // The real candidate admission still attempts the independent safe path;
    // injected document resolution supplies the failure without network access.
    expect(resolveDocument).toHaveBeenCalledTimes(2);
    expect(resolveDocument.mock.calls.map(([url]) => url)).toEqual([failedUrl, allowedUrl]);
    expect(recovery.body.candidates).toEqual([expect.objectContaining({ url: failedUrl, reasonCodes: ['SOURCE_FETCH_FAILED'] }),
      expect.objectContaining({ url: allowedUrl, reasonCodes: ['SOURCE_FETCH_FAILED'] }),
      expect.objectContaining({ decision: 'rejected', reasonCodes: ['URL_BLOCKED'] })]);
    expect(recovery.body.discovery!.acquisitionHints).toEqual([expect.objectContaining({ scope: 'url', target: allowedUrl,
      reasonCode: 'SOURCE_FETCH_FAILED' })]);
    expect(recovery.body.discovery!.acquisitionHints!.every(hint => hint.scope === 'url' && hint.target !== blockedUrl)).toBe(true);
    expect(generate).not.toHaveBeenCalled();
  });

  it('cancellation charges elapsed acquisition and closes the workflow before a continuation', async () => {
    const { workflow, evaluateCandidates, advance } = setup();
    const controller = new AbortController();
    const first = await workflow.query(query, context);
    evaluateCandidates.mockImplementationOnce(async () => {
      advance(4_000); controller.abort(); throw new Error('fixture cancellation');
    });
    const cancelled = await workflow.candidates(submission(first.body.workflowId!, 0), { ...context, signal: controller.signal });
    expect(cancelled.body).toMatchObject({ revision: 1, nextAction: 'stop', reason: 'REQUEST_CANCELLED' });
    expect((await workflow.candidates(submission(first.body.workflowId!, 1, 'after-cancel'), context)).body.reason).toBe('WORKFLOW_CLOSED');
    expect(evaluateCandidates).toHaveBeenCalledTimes(1);
  });

  it('clarifies a broad build request even when the frontend leaves the default guide mode', async () => {
    const { workflow, evaluateCandidates, generate } = setup();
    const result = await workflow.query({ ...query, question: 'Give me a build.' }, context);
    expect(result.body).toMatchObject({ state: 'clarification_required', nextAction: 'clarify', reason: 'BUILD_GOAL_REQUIRED' });
    expect(evaluateCandidates).not.toHaveBeenCalled(); expect(generate).not.toHaveBeenCalled();
  });

  it('preserves v1 cancellation failure and retry semantics', async () => {
    const { workflow, evaluateCandidates } = setup();
    const controller = new AbortController(); controller.abort();
    const result = await workflow.query({ ...query, contractVersion: GAMING_HYBRID_CONTRACT_VERSION }, { ...context, signal: controller.signal });
    expect(result).toMatchObject({ status: 503, body: { contractVersion: GAMING_HYBRID_CONTRACT_VERSION,
      reason: 'SERVICE_UNAVAILABLE', nextAction: 'retry_later' } });
    expect(evaluateCandidates).not.toHaveBeenCalled();
  });

  const named = (topic: string, ...evidenceRequirements: string[]) => ({ semanticAssistance: { version: 'gaming-semantic-v2' as const, evidenceNeed: 'required' as const,
    topic, ...(evidenceRequirements.length ? { evidenceRequirements } : {}) } });

  it.each([
    'Weapon configuration for my private character QuietCobaltOwner; my account 778899 and private apartment Orchard Terrace.',
    // Nothing marks these words as private.
    'Which weapon configuration suits Emberfang on ward seven, and does lantern river still work there?'
  ])('returns no word of the question to the host that the host did not name: %s', async question => {
    const ask = async (assistance = {}) => (await setup().workflow.query({ ...query, question, ...assistance }, context)).body;
    const result = await ask(named('Weapon configuration', 'Which weapon configuration deals the most damage'));
    // Beside "my private character", only a general word of the topic stays.
    const topic = question.includes('private') ? 'weapon' : 'weapon configuration';
    expect(result.discovery!.searchQueries).toEqual([`"Lantern Voyage" ${topic} guide`, `"Lantern Voyage" ${topic} mechanics guide`]);
    expect(result.searchHint).toBe(result.discovery!.searchQueries[0]);
    const interpretation = 'QuietCobaltOwner and Emberfang need a weapon configuration.';
    for (const assistance of [{}, { semanticAssistance: { version: 'gaming-semantic-v2', evidenceNeed: 'required', interpretation } }, { class: 'Emberfang the archer', currentArea: 'Orchard Terrace' }])
      expect((await ask(assistance)).discovery!.searchQueries).toEqual(['"Lantern Voyage" guide']);
  });

  it('names the subject as the host does, also where the question says it in other words', async () => {
    const { workflow } = setup();
    const { body } = await workflow.query({ ...query, question: 'how do i not die to the big tree guy at the start with a shield', ...named('Tree Sentinel', 'How to block the Tree Sentinel with a shield') }, context);
    // Of a goal only the words come back that the question holds too.
    expect(body.discovery!.searchQueries[0]).toBe('"Lantern Voyage" tree sentinel shield guide');
  });

  it('preserves explicit platform-only context in gameplay discovery hints', async () => {
    const { workflow } = setup();
    const result = await workflow.query({ ...query, game: 'Minecraft', edition: 'Bedrock Edition', platform: 'PC',
      question: 'How do I equip a shield?' }, context);
    expect(result.body.nextAction).toBe('search');
    expect(result.body.discovery!.searchQueries.every(search => /Bedrock Edition PC/u.test(search))).toBe(true);
  });

  it.each([
    ['Elden Ring', 'What should I do at the Church of Elleh before moving on?', ['church', 'elleh'], 'Church of Elleh'],
    ['Elden Ring', 'How do I avoid heavy rolling in Elden Ring?', ['heavy', 'rolling'], 'Heavy rolling'],
    ['Stardew Valley', 'How do I repair the beach bridge? Avoid spoilers.', ['repair', 'beach', 'bridge'], 'Beach bridge repair']
  ])('retains requested gameplay topics in v2 hints for %s: %s', async (game, question, topics, topic) => {
    const { workflow, generate } = setup();
    const result = await workflow.query({ ...query, game, question, spoilerTolerance: 'none', ...named(topic) }, context);
    expect(result.body.nextAction).toBe('search');
    const searches = result.body.discovery!.searchQueries;
    for (const topic of topics) expect(searches[0]).toContain(topic);
    expect(searches[0]).toContain(game);
    expect(searches.every(search => search.length <= 180 && !/spoiler/iu.test(search))).toBe(true);
    expect(generate).not.toHaveBeenCalled();
  });

  it('retains the class and the weapon of a build where the topic names them, and never the fields of the player', async () => {
    const { workflow, generate } = setup();
    const result = await workflow.query({ ...query, game: 'Elden Ring', mode: 'build',
      question: 'Which stat should I level first for early game?', class: 'Samurai of Orlin',
      constraints: ['using an Uchigatana', 'my account 778899'], spoilerTolerance: 'none', ...named('Early stat for a Samurai with an Uchigatana') }, context);
    const searches = result.body.discovery!.searchQueries.join(' ');
    expect(searches).toMatch(/stat.*samurai.*uchigatana/iu);
    expect(searches).not.toMatch(/778899|account|orlin/iu);
    expect(generate).not.toHaveBeenCalled();
  });

  it('supplied-guide receipts require actor/workflow validity and selected intact redirected evidence', () => {
    const acquisitionActorHash = createHash('sha256').update(context.actorKey, 'utf8').digest('hex');
    const workflowActorHash = createHash('sha256').update(JSON.stringify(context.actorKey)).digest('hex');
    const accepted = [{ candidateId: 'supplied-source', actorScopeHash: acquisitionActorHash, workflowId: 'workflow-id', expiresAt: start + 1_000,
      publicUrl: 'https://fixture.example/canonical', document: { requestedUrl: 'https://fixture.example/original' } }];
    const selected: GamingStoredKnowledgeContext = { context: '', sources: [{ sourceId: 'supplied-source',
      url: 'https://fixture.example/canonical', sourceType: 'guide', fetchedAt: new Date(start).toISOString(), snippet: 'Intact guide.' }],
      evidence: [{ sourceId: 'supplied-source', revisionId: 'revision', recordId: 'record', recordType: 'guide',
        publicUrl: 'https://fixture.example/canonical', text: 'Intact guide.', lexicalScore: 1, combinedScore: 1,
        provenance: { fetchedAt: new Date(start).toISOString() } }] };
    const request = { requiredUrls: ['https://fixture.example/original'], accepted, knowledge: selected, actorScopeHash: acquisitionActorHash,
      workflowId: 'workflow-id', now: start };
    expect(projectGamingHybridSuppliedGuides(request)).toEqual([{ requestedUrl: 'https://fixture.example/original',
      sourceId: 'supplied-source', publicUrl: 'https://fixture.example/canonical' }]);
    expect(projectGamingHybridSuppliedGuides({ ...request, actorScopeHash: 'another-actor' })).toEqual([]);
    expect(projectGamingHybridSuppliedGuides({ ...request, actorScopeHash: workflowActorHash })).toEqual([]);
    expect(projectGamingHybridSuppliedGuides({ ...request, workflowId: 'another-workflow' })).toEqual([]);
    expect(projectGamingHybridSuppliedGuides({ ...request, now: start + 1_000 })).toEqual([]);
    expect(projectGamingHybridSuppliedGuides({ ...request, knowledge: { ...selected, evidence: [] } })).toEqual([]);
    expect(projectGamingHybridSuppliedGuides({ ...request, knowledge: { ...selected, sources: [] } })).toEqual([]);
  });

  it('extracts citation targets exactly while excluding surrounding punctuation', () => {
    expect(gamingHybridCitationTargets('Read [the guide](https://fixture.example/guide). Also https://fixture.example/second, then proceed.'))
      .toEqual(['https://fixture.example/guide', 'https://fixture.example/second']);
  });

  it('keeps punctuation inside an angle-bracket citation and trims surrounding bare-link punctuation', () => {
    expect(gamingHybridCitationTargets(
      'Read <https://fixture.example/route!>. Then see https://fixture.example/second!'
    )).toEqual(['https://fixture.example/route!', 'https://fixture.example/second']);
  });

  it('preserves balanced parentheses in Markdown and bare citation URLs', () => {
    expect(gamingHybridCitationTargets(
      'Read [1](https://fixture.example/Item_(Sword_(Rare)) "Guide"). '
      + 'See [Guide](<https://fixture.example/Item_(Shield)> (Guide title)). '
      + 'Also (https://fixture.example/Item_(Bow)).'
    )).toEqual(['https://fixture.example/Item_(Sword_(Rare))', 'https://fixture.example/Item_(Shield)',
      'https://fixture.example/Item_(Bow)']);
  });

  it('drops Markdown link hover titles and keeps each link, its destination and the surrounding text', () => {
    expect(withoutGamingMarkdownLinkTitles(
      'Read [1](https://fixture.example/Item_(Sword_(Rare)) "Press the red button twice"). '
      + 'See [Guide](<https://fixture.example/Item_(Shield)> (Guide title)) and [2](https://fixture.example/b \'Sell it\'). '
      + 'Also [3](https://fixture.example/c), (https://fixture.example/Item_(Bow)) and "a quoted phrase".'
    )).toBe('Read [1](https://fixture.example/Item_(Sword_(Rare))). '
      + 'See [Guide](<https://fixture.example/Item_(Shield)>) and [2](https://fixture.example/b). '
      + 'Also [3](https://fixture.example/c), (https://fixture.example/Item_(Bow)) and "a quoted phrase".');
    const untitled = 'Turn the valve. [1](https://fixture.example/guide)\n\n"Quoted" text (in parentheses) stays.';
    expect(withoutGamingMarkdownLinkTitles(untitled)).toBe(untitled);
  });
});
