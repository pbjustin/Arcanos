import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import type { GamingKnowledgeProvenanceRecord } from '../src/core/db/repositories/gamingSourceRepository.js';
import { unsetRuntimeEnv, writeRuntimeEnv } from '../src/platform/runtime/env.js';
import type { AuthoredReading } from './testUtils/gamingSemanticJudgeModel.js';
import { judgeStubbedGamingAnswer } from './testUtils/gamingJudgedGeneration.js';

/**
 * A question answered from a stored page through the real workflow: retrieval,
 * selection, the authority check before and after generation, the reading and
 * both reviews. Only the repository and the writer are replaced.
 */
const search = jest.fn<(query: { near?: unknown }) => Promise<GamingKnowledgeProvenanceRecord[]>>();
const forbidden = jest.fn(async () => { throw new Error('This test writes nothing.'); });
jest.unstable_mockModule('../src/core/db/repositories/gamingSourceRepository.js', () => ({
  readGamingSourceAuthoritySnapshot: jest.fn(async () => ({ status: 'available', restrictedRevisionCount: 0, requiresReassessment: false, stateFingerprint: 'epoch' })),
  readGamingSourceAuthorityRestrictionCount: jest.fn(async () => 0),
  findActiveGamingSourceIdentities: jest.fn(async () => [{ sourceId: 'source-one', gameKey: 'cobalt-coast', gameName: game }]),
  searchActiveGamingKnowledge: search, getGamingSourceById: jest.fn(async () => undefined), persistGamingSourceRevision: forbidden,
  recordGamingSourceAuthorityHold: forbidden, GamingSourceRepositoryUnavailableError: class extends Error {}
}));
const { createGamingHybridWorkflow } = await import('../src/services/gamingHybridKnowledge.js');
const { chunkGamingDocument } = await import('../src/services/gamingDurableDocumentChunks.js');
const { retrieveStoredGamingKnowledge } = await import('../src/services/gamingStoredKnowledge.js');
const { createGamingClearAssessment } = await import('../src/shared/gaming/gamingClearPolicy.js');
const { assessGamingSourcePolicy } = await import('../src/shared/gaming/gamingFreshnessCore.js');
const { gamingJudgeSpanChoices } = await import('../src/shared/gaming/gamingJudgeEvidence.js');
const { GAMING_STORED_APPLICABILITY_VERSION } = await import('../src/shared/gaming/gamingStoredEvidenceCore.js');

const game = 'Cobalt Coast';
const url = 'https://guides.example.org/cobalt-coast/wyrms';
const cure = 'They fall to fire arrows shot from the old lighthouse. This works only while the lighthouse lamp is lit.';
// Every line restricts something, so a record can be shown with more or with less of the text around it.
const posts = (count: number) => Array.from({ length: count }, (_, step) => [
  `You cannot enter post ${step} before the bell has rung.`, `Do not leave post ${step} unless the patrol has passed.`,
  `The keeper of post ${step} trades only after dusk.`][step % 3]).join(' ');
const page = ['# Frost wyrms', `This ${game} guide covers the frost wyrms of the northern cliffs.`, 'A wyrm attacks anyone who carries a torch.',
  '## Watch posts', posts(75), '## What stops them', cure, '## Harbour posts', posts(75)].join('\n\n');
const question = 'What defeats a wyrm?';
const context = { actorKey: 'stored-reading-owner', requestId: 'stored-reading-request' };

let rows: GamingKnowledgeProvenanceRecord[];
beforeEach(async () => {
  const [contentHash, approvedContentHash] = ['c'.repeat(64), 'a'.repeat(64)];
  const fetchedAt = new Date(Date.now() - 3_600_000);
  const score = { status: 'evaluated' as const, score: 4.5, reasonCodes: ['SUPPORTED_EVIDENCE'], evidenceRefs: ['source-one'], unresolvedFacts: [] };
  const approval = createGamingClearAssessment({ profile: 'source', questionProfile: 'walkthrough', sourceRole: 'gameplay_guide', subjectId: 'source-one',
    subjectHash: approvedContentHash, contextFingerprint: 'b'.repeat(64), evidenceRefs: ['source-one'],
    gates: { identity: 'verified', compatibility: 'verified', claimSupport: 'verified', freshness: 'not_applicable', provenance: 'verified', security: 'verified' },
    dimensions: { clarity: score, leverage: score, efficiency: score, alignment: score, resilience: score } });
  const provenance = { approvedContentHash, gamingClear: approval,
    hybridFreshness: { ...assessGamingSourcePolicy(url, game), id: 'source-one', url, game, fetchedAt: fetchedAt.toISOString(), verifiedAt: fetchedAt.toISOString(), metadataConfidence: 'unknown' },
    acquiredApplicability: { extractorVersion: GAMING_STORED_APPLICABILITY_VERSION, contentHash, game, metadataConflict: false, metadataUnverified: false } };
  const { chunks } = await chunkGamingDocument(page);
  rows = chunks.map(({ text, ordinal, totalChunks, startChar, endChar, headingPath }) => ({
    recordId: 'part-' + ordinal, recordType: 'guide', semanticKey: 'part-' + ordinal, payloadHash: 'a'.repeat(64), title: `${game} frost wyrm guide`, patch: null,
    searchText: text, normalized: { text, chunk: { ordinal, totalChunks, startChar, endChar, headingPath } }, recordCreatedAt: new Date('2026-11-01T00:00:00Z'),
    sourceId: 'source-one', gameKey: 'cobalt-coast', gameName: game, canonicalUrl: url, canonicalUrlHash: 'b'.repeat(64), publicUrl: url, host: 'guides.example.org',
    sourceType: 'supplied', trustScore: 0.8, revisionId: 'revision-one', contentHash, fetchedAt, publishedAt: null, revisionPatch: null,
    extractor: 'gaming-html', extractorVersion: '1', normalizerSchemaVersion: 'gaming-document-chunks-v2',
    provenance, extractionMetrics: {}, relevance: /wyrm/iu.test(text) ? 0.4 : 0 }));
  search.mockReset();
  search.mockImplementation(async query => query.near ? rows.map(row => ({ ...row, relevance: 0 })) : rows.filter(row => row.relevance > 0));
});
afterEach(() => { expect(forbidden).not.toHaveBeenCalled(); unsetRuntimeEnv('ARCANOS_GAMING_WEB_CONTEXT_CHARS'); });

function setup(answer: string, reading: AuthoredReading) {
  const shown: string[] = [];
  const spans: boolean[] = [];
  const workflow = createGamingHybridWorkflow({
    retrieve: input => retrieveStoredGamingKnowledge(input, { resolveVerifiedPatch: () => undefined }),
    generate: async (input, prepared) => {
      for (const chunk of prepared!.knowledge.evidence!) {
        shown.push(chunk.judgeSpan!.text);
        spans.push(chunk.judgeSpan === gamingJudgeSpanChoices(chunk.judgeSpan!)[0]);
      }
      return await judgeStubbedGamingAnswer(input, prepared, { ok: true, route: 'gaming', mode: 'guide', data: { response: answer + ' [1]',
        sources: prepared!.knowledge.sources, grounding: { groundingStatus: 'grounded', requestedSourceCount: 0, fetchedSourceCount: 1, fetchedSuppliedSourceCount: 0,
          usableSourceCount: 1, citableSourceCount: 1, selectedChunkCount: prepared!.knowledge.evidence!.length, suppliedEvidenceSourceCount: 0,
          groundedInSuppliedEvidence: false } } }, { reading }) as never;
    }
  });
  const ask = () => workflow.query({ contractVersion: 'gaming-hybrid-v2', idempotencyKey: 'stored-reading', game, mode: 'guide', question,
    storagePolicy: 'transient_only' }, context);
  return { ask, shown, spans };
}
const asked = { text: question, status: 'ANSWERED' as const };
const right = 'Shoot them with fire arrows from the old lighthouse while its lamp is lit.';
const rightReading: AuthoredReading = { statements: [{ says: 'Shoot them with fire arrows from the old lighthouse while its lamp is lit',
  evidence: ['They fall to fire arrows shot from the old lighthouse'], conditions: ['This works only while the lighthouse lamp is lit'] }], request: [asked] };

describe('an answer from a stored page', () => {
  it('rests on a passage that shares no word with the question', async () => {
    const { ask, shown } = setup(right, rightReading);
    const { body } = await ask();
    expect(rows.find(row => row.searchText.includes(cure))!.relevance).toBe(0);
    expect(shown.join('\n')).toContain(cure);
    expect(body).toMatchObject({ state: 'answer_ready', reason: 'ACCEPTED_EVIDENCE' });
    expect(body.answer!.response).toContain(right);
  });

  it.each(['6200', '8200', '9600'])('stays valid when the last selection shows less of the text around a record than the first one did, with room for %s characters', async room => {
    writeRuntimeEnv('ARCANOS_GAMING_WEB_CONTEXT_CHARS', room);
    const { ask, spans } = setup(right, rightReading);
    const { body } = await ask();
    expect(spans).toContain(false);
    expect(body).toMatchObject({ state: 'answer_ready', reason: 'ACCEPTED_EVIDENCE' });
  });

  it('is withheld when it leaves out the limit of that passage', async () => {
    const wrong = 'Shoot them with fire arrows from the old lighthouse at any time.';
    const { ask } = setup(wrong, { statements: [{ says: 'Shoot them with fire arrows from the old lighthouse at any time', evidence: ['They fall to fire arrows shot from the old lighthouse'],
      verdict: 'CONTRADICTED', reason: 'CONDITION_DROPPED', shownBy: ['This works only while the lighthouse lamp is lit'] }], request: [asked] });
    const { body } = await ask();
    expect(body.answer).toBeUndefined();
  });

  it.each([['is withheld when', true], ['is delivered unless', false]])('%s the page says at its beginning, far from the passage, that it describes the demo', async (_case, demo) => {
    const about = `This ${game} guide describes the demo, in which every creature has other weaknesses.`;
    const long = ['# Notes on the northern cliffs', demo ? about : `This ${game} guide describes the northern cliffs.`, '## Watch posts', posts(2_000), '## What stops a wyrm', cure].join('\n\n');
    const [first] = rows;
    rows = (await chunkGamingDocument(long)).chunks.map(({ text, ordinal, totalChunks, startChar, endChar, headingPath }) => ({ ...first, recordId: 'part-' + ordinal,
      semanticKey: 'part-' + ordinal, searchText: text, normalized: { text, chunk: { ordinal, totalChunks, startChar, endChar, headingPath } }, relevance: ordinal >= totalChunks - 2 ? 0.4 : 0 }));
    // As the repository answers: the records nearest to the given places, as many as were asked for.
    search.mockImplementation(async query => {
      const { near, limit } = query as unknown as { near?: Array<{ ordinal: number }>; limit: number };
      const distance = (row: GamingKnowledgeProvenanceRecord) => Math.min(...near!.map(({ ordinal }) => Math.abs((row.normalized.chunk as { ordinal: number }).ordinal - ordinal)));
      return near ? [...rows].sort((left, right) => distance(left) - distance(right)).slice(0, limit).map(row => ({ ...row, relevance: 0 })) : rows.filter(row => row.relevance > 0);
    });
    const { ask, shown } = setup(right, demo ? { statements: [{ ...rightReading.statements[0], verdict: 'UNSUPPORTED', reason: 'DIFFERENT_SCOPE', shownBy: [about] }], request: [asked] } : rightReading);
    const { body } = await ask();
    expect(rows.length).toBeGreaterThan(51);
    expect(shown.some(text => text.includes('Notes on the northern cliffs'))).toBe(false);
    expect(Boolean(body.answer)).toBe(!demo);
  });

  it('is withheld when the stored text changed while it was written', async () => {
    const { ask } = setup(right, rightReading);
    search.mockImplementation(async query => {
      const current = search.mock.calls.length > 4 ? rows.map(row => ({ ...row, revisionId: 'revision-two' })) : rows;
      return query.near ? current.map(row => ({ ...row, relevance: 0 })) : current.filter(row => row.relevance > 0);
    });
    const { status, body } = await ask();
    expect(status).toBe(409);
    expect(body).toMatchObject({ reason: 'EVIDENCE_REVALIDATION_REQUIRED' });
    expect(body.answer).toBeUndefined();
  });
});
