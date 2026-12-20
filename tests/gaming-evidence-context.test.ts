import { describe, expect, it } from '@jest/globals';
import { assessGamingClearEvidence, assessGamingRequestCoverage } from '../src/shared/gaming/gamingClearEvidence.js';
import { recoverGamingEvidenceContext } from '../src/shared/gaming/gamingEvidenceContext.js';
import { selectGamingCoverageEvidence } from '../src/shared/gaming/gamingStoredEvidenceCore.js';
import type { GamingStoredEvidenceChunk, GamingStoredKnowledgeContext } from '../src/shared/gaming/gamingStoredEvidenceCore.js';

const input = { prompt: 'How can I open the market gate?', game: 'Ochre Coast', mode: 'guide' as const };
const step = 'Open the market gate with the brass key.';
const fetchedAt = '2026-12-18T12:00:00.000Z';
const source = { sourceId: 'source-a', url: 'https://guide.example.com/market', game: input.game,
  sourceType: 'supplied', fetchedAt, snippet: 'Do not use this summary.' };
const record = (text: string): GamingStoredEvidenceChunk => ({
  text, sourceId: source.sourceId, publicUrl: source.url, revisionId: 'edition-1', recordId: 'gate',
  recordType: 'guide', lexicalScore: 1, combinedScore: 1, provenance: { fetchedAt }
});
const knowledge = (chunk: GamingStoredEvidenceChunk): GamingStoredKnowledgeContext =>
  ({ sources: [source], evidence: [chunk], context: 'Suggestions do not establish facts.' });

describe('bound Gaming evidence context', () => {
  it('retains a complementary overview passage from the same guide and revision under the existing budget', () => {
    const request = { ...input, prompt: 'Tell me about beacons.', requireRequestCoverage: true };
    const limits = { maxChunks: 6, maxSources: 3, chunkChars: 900, maxContextChars: 5000, structuredEvidenceChars: 8000 };
    const opening = { source, evidence: { ...record('Beacons require a charged prism. Beacons activate once the prism is fitted.'),
      recordId: 'beginning' } };
    const effects = { source, evidence: { ...record('Beacons grant extra speed. Beacons restore health.'), recordId: 'effects' } };
    const select = (extra = opening, limit = 6) => selectGamingCoverageEvidence([effects, extra],
      { ...request, limit }, limits, assessGamingRequestCoverage).map(entry => entry.evidence.recordId);
    expect(select()).toEqual(['effects', 'beginning']);
    expect(select(opening, 1)).toEqual(['effects']);
    expect(select({ source, evidence: { ...opening.evidence, revisionId: 'obsolete' } })).toEqual(['effects']);
    expect(select({ source, evidence: { ...opening.evidence, text: effects.evidence.text } })).toHaveLength(1);
  });

  it('keeps intervening restrictions in source order and separates headings from factual text', () => {
    const tail = 'Turn the dial to unlock the passage.';
    const steps = [step, 'Only while the watchtower is empty.', tail].join('\n');
    const article = '## Crossing\n' + steps + '\n## Other endings\nDo not use the dial.';
    const chunk = record(step + ' ' + tail);
    chunk.contextSpan = recoverGamingEvidenceContext(chunk, article, input);
    const span = chunk.contextSpan!;
    expect(span).toMatchObject({ headingPath: ['Crossing'], text: steps, startChar: 12, endChar: 12 + steps.length });
    expect(article.slice(span.startChar, span.endChar)).toBe(steps);
    expect(JSON.stringify(span)).not.toMatch(/Other endings|Suggestions|summary/u);
    const candidate = knowledge(chunk);
    const assessment = assessGamingClearEvidence(input, candidate);
    span.text = step;
    expect(assessGamingClearEvidence(input, candidate).subjectHash).not.toBe(assessment.subjectHash);
  });

  it('rejects ambiguous, unbounded, disallowed and unanchored witnesses', () => {
    const chunk = record(step);
    for (const text of [step + '\n' + step, '## Mistakes\n' + step, 'No usable text.',
      step + '\nIt requires ' + 'a'.repeat(8_000) + '.']) {
      expect(recoverGamingEvidenceContext(chunk, text, input)).toBeNull();
    }
  });
});
