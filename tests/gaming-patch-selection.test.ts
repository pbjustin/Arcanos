import { describe, expect, test } from '@jest/globals';
import { createGamingPatchSelection } from '../src/services/gamingPatchSelection.js';
import { createGamingPatchClaimReview } from '../src/services/gamingAnswerIntegrity.js';
import type { GamingHybridAcceptedCandidate } from '../src/services/gamingHybridCandidates.js';
import { assessGamingClearEvidence, assessGamingRequestCoverage } from '../src/shared/gaming/gamingClearEvidence.js';
import { gamingClearHash, type GamingClearAssessment } from '../src/shared/gaming/gamingClearPolicy.js';
import { GAMING_CURRENTNESS_ADAPTER_VERSION } from '../src/shared/gaming/gamingCurrentnessAdapters.js';
import { GAMING_FRESHNESS_POLICY_VERSION, GAMING_SOURCE_POLICY_VERSION, type GamingFreshnessEvidence } from '../src/shared/gaming/gamingFreshnessCore.js';
import type { GamingStoredKnowledgeContext } from '../src/shared/gaming/gamingStoredEvidenceCore.js';

const game = 'Bellweather Loft';
const changes = [
  'Increased the duration of Dusk Chorus from 3 seconds to 7 seconds while airborne.',
  'The cooldown of Dawn Chorus was reduced from 15 seconds to 9 seconds during rain.'
];
const carrier = (...claims: string[]) => JSON.stringify({ claims });

// Synthetic publisher metadata starts at the verified acquisition boundary.
// Coverage, CLEAR, statement review and the final citation checks use real code.
function fixture(workflowId = 'loft-request', prompt = 'What did the latest patch change? Cite the official patch notes.') {
  const input = { game, mode: 'guide' as const, platform: 'PC', prompt };
  const fetchedAt = '2026-10-15T10:00:00.000Z';
  const texts = ['Bellweather Loft patch 2.8, build 2.9.', changes.join(' ')];
  const evidenceRefs = texts.map((text, i) => ({ url: 'https://inkspire.example/loft/' + (i ? 'patch-28' : 'news'),
    contentHash: gamingClearHash(text) }));
  const [index, details] = evidenceRefs.map(({ url }, i): GamingFreshnessEvidence => ({
    id: 'source-' + i, game, url, policyVersion: GAMING_SOURCE_POLICY_VERSION, category: 'official_updates', authority: 'official',
    currentness: i ? 'article' : 'current_index', platforms: ['PC', 'PS5'], durableAllowed: false, autoStoreAllowed: false,
    fetchedAt, verifiedAt: fetchedAt, metadataConfidence: 'content_extracted',
    ...(i ? { patch: '2.8', build: '2.9' } : { currentPatch: '2.8', currentBuild: '2.9' }),
    currentnessMetadata: { status: 'verified', game, ruleId: 'loft-' + i, verifiedAt: fetchedAt, reasons: [],
      adapterId: i ? 'patch-article-v1' : 'article-index-v1', adapterVersion: GAMING_CURRENTNESS_ADAPTER_VERSION,
      evidenceRefs, requiredArticleUrl: evidenceRefs[1].url }
  }));
  const knowledge: GamingStoredKnowledgeContext = { context: texts.join('\n'),
    sources: [index, details].map((source, i) => ({ game, sourceId: source.id, url: source.url, snippet: texts[i],
      fetchedAt, sourceType: 'official_updates', freshnessMetadata: { ...source },
      // Every real source assessment carries its findings, and the rendered
      // answer reads them to decide on the partial-extraction notice.
      clearSourceAssessment: { decision: 'accept', sourceRole: i ? 'patch_authority' : 'currentness_index',
        findings: [] as GamingClearAssessment['findings'] } as GamingClearAssessment })),
    evidence: [index, details].map((source, i) => ({ text: texts[i], sourceId: source.id, publicUrl: source.url,
      revisionId: evidenceRefs[i].contentHash, recordId: 'chunk-' + i, recordType: 'guide',
      lexicalScore: 1, combinedScore: 1, provenance: { fetchedAt } })) };
  const article = { candidateId: details.id, publicUrl: details.url, workflowId, game, freshness: details,
    contentHash: evidenceRefs[1].contentHash, sourceAssessment: knowledge.sources[1].clearSourceAssessment,
    document: { text: texts[1], metrics: { truncated: false, instructionFiltered: false },
      currentnessDocument: { status: 'complete', adapterId: 'patch-article-v1' } } } as GamingHybridAcceptedCandidate;
  const coverage = assessGamingRequestCoverage(input, knowledge);
  knowledge.clearEvidenceAssessment = assessGamingClearEvidence(input, knowledge, { now: new Date(fetchedAt),
    freshness: { usable: true, status: 'current', classification: 'patch_sensitive', policyVersion: GAMING_FRESHNESS_POLICY_VERSION,
      effectivePatch: '2.8', effectiveBuild: '2.9', selectedEvidenceIds: [index.id, details.id], reasons: [], qualification: '' } });
  expect(coverage.coverageSatisfied).toBe(true);
  expect(knowledge.clearEvidenceAssessment.decision).toBe('accept');
  let now = Date.parse(fetchedAt);
  const args = [input, knowledge, coverage, index, article] as const;
  const review = createGamingPatchClaimReview(...args, now + 1000, () => now)!;
  const select = () => createGamingPatchSelection(...args, review);
  const selection = select()!;
  const facts: { id: string; excerpt: string; source: number }[] = JSON.parse(selection.sourceCatalog).facts;
  return { knowledge, article, input, select, review, selection, facts, expire: () => { now += 1000; } };
}

describe('request-bound publisher patch selection', () => {
  test('renders only selected source sentences in publisher order regardless of model phrasing or order', () => {
    const { selection, facts, review } = fixture();
    expect(facts.map(fact => fact.excerpt)).toEqual(changes);
    expect(facts.map(fact => fact.source)).toEqual([2, 2]);
    expect(review('Reduced the cooldown of Dawn Chorus from 15 seconds to 9 seconds during rain. [2]')).toBe(true);
    const possessive = "Dusk Chorus's duration was increased from 3 seconds to 7 seconds while airborne. [2]";
    expect(() => selection.render(carrier(possessive))).toThrow();
    const answer = selection.render(carrier(facts[1].id, facts[0].id));
    expect(answer).toContain('Patch 2.8, build 2.9 [1, 2].');
    expect(answer).toContain(changes.map(text => '- ' + text + ' [2]').join('\n'));
    expect(selection.render(carrier(facts[0].id))).not.toContain(changes[1]);
  });

  test('accepts escaped catalog IDs and keys while rejecting duplicate decoded keys or IDs', () => {
    const { selection, facts } = fixture();
    const id = facts[0].id;
    const escaped = id.replace(/^f/u, '\\u0066');
    const canonical = selection.render(carrier(id));
    expect(selection.render('{"claims":["' + escaped + '"]}')).toBe(canonical);
    expect(selection.render('{ "\\u0063laims" : ["' + id + '"] }')).toBe(canonical);
    expect(() => selection.render('{"claims":[],"\\u0063laims":["' + escaped + '"]}')).toThrow();
    expect(() => selection.render('{"claims":["' + id + '","' + escaped + '"]}')).toThrow();
    expect(() => selection.render(carrier(id).padEnd(1025))).toThrow();
  });

  test('rejects stale review, changed revision, unrelated article content and unsupported platform', () => {
    const { selection, facts, expire, knowledge, select, input, article } = fixture();
    input.platform = 'Xbox One';
    expect(select()).toBeUndefined();
    input.platform = 'PC';
    article.freshness.patch = '2.7';
    expect(select()).toBeUndefined();
    article.freshness.patch = '2.8';
    knowledge.evidence![1].revisionId = 'another-revision';
    expect(select()).toBeUndefined();
    knowledge.evidence![1].revisionId = article.contentHash;
    article.document.text = 'Reduced the cost of Moon Lift by 5%.';
    expect(select()).toBeUndefined();
    article.document.text = changes.join(' ');
    expire();
    expect(() => selection.render(carrier(facts[0].id))).toThrow();
  });

  test('rejects foreign IDs, mixed prose, swapped amounts and invented verification', () => {
    const { selection, facts, review } = fixture();
    const id = facts[0].id;
    const swapped = changes[0].replace('7 seconds', '9 seconds') + ' [2]';
    expect(review(swapped)).toBe(false);
    expect(review(changes[1].replace('during rain', 'during fog') + ' [2]')).toBe(false);
    const otherQuestion = fixture('loft-request', 'What changed in the latest patch?');
    for (const payload of [carrier(fixture('other-request').facts[0].id), carrier(otherQuestion.facts[0].id),
      carrier(id, 'invented'), carrier(id, id),
      carrier(id, swapped), JSON.stringify({ claims: [id], comment: 'I verified this in the game.' }),
      carrier(id) + ' [2]', '{"claims":[],"claims":["' + id + '"]}']) {
      expect(() => selection.render(payload)).toThrow();
    }
  });
});
