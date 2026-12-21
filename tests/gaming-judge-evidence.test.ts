import { describe, expect, it } from '@jest/globals';
import { buildGamingJudgeEvidence, gamingJudgeSpan } from '../src/shared/gaming/gamingJudgeEvidence.js';
import { assessGamingClearEvidence, assessGamingRequestCoverage } from '../src/shared/gaming/gamingClearEvidence.js';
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

describe('server-owned judge evidence', () => {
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
    chunk.judgeSpan = gamingJudgeSpan(chunk, article, input);
    const candidate = knowledge(chunk);
    const passages = buildGamingJudgeEvidence(candidate);
    expect(passages).toMatchObject([{ sourceNumber: 1, sourceId: source.sourceId, revisionId: chunk.revisionId,
      recordId: chunk.recordId, headingPath: ['Crossing'], text: steps, startChar: 12, endChar: 12 + steps.length }]);
    expect(article.slice(passages![0].startChar, passages![0].endChar)).toBe(steps);
    expect(JSON.stringify(passages)).not.toMatch(/Other endings|Suggestions|summary/u);
    const assessment = assessGamingClearEvidence(input, candidate);
    chunk.judgeSpan!.text = step;
    expect(assessGamingClearEvidence(input, candidate).subjectHash).not.toBe(assessment.subjectHash);
    expect(buildGamingJudgeEvidence(candidate)).toBeUndefined();
  });

  it('does not treat changes of source, revision, identity or selected wording as equivalent', () => {
    const chunk = record(step);
    chunk.judgeSpan = gamingJudgeSpan(chunk, step, input);
    const original = knowledge(chunk);
    expect(buildGamingJudgeEvidence(original)).toHaveLength(1);
    for (const change of [{ sourceId: 'other' }, { revisionId: 'old' }, { recordId: 'other' },
      { publicUrl: 'https://guide.example.com/other' }, { text: step + ' It is free.' }])
      expect(buildGamingJudgeEvidence(knowledge({ ...chunk, ...change }))).toBeUndefined();
    expect(buildGamingJudgeEvidence({ ...original, materialConflict: true })).toBeUndefined();
    expect(buildGamingJudgeEvidence({ ...original, structuralConflictAssessmentUnavailable: true })).toBeUndefined();
    expect(buildGamingJudgeEvidence({ ...original, evidence: [] })).toBeUndefined();
    expect(buildGamingJudgeEvidence(knowledge({ ...chunk, recordId: 'source-a:verification' }))).toBeUndefined();
  });

  it('keeps the acquired context of an anchored source line without admitting unrelated lines', () => {
    const context = 'The signal lamp stays green for ten seconds.';
    const restriction = 'Only while the watchtower is empty.';
    const tail = 'Turn the dial to unlock the passage.';
    const text = `${step} ${context}\n${restriction}\n${tail}`;
    const heading = '## Crossing\n';
    const article = heading + text;
    const chunk = record(`${step} ${tail}`);
    chunk.judgeSpan = gamingJudgeSpan(chunk, article, input);

    expect(buildGamingJudgeEvidence(knowledge(chunk))).toMatchObject([
      { headingPath: ['Crossing'], text, startChar: heading.length, endChar: article.length }
    ]);
    expect(gamingJudgeSpan(chunk, article.replace(` ${context}`, `\n${context}`), input)).toBeNull();
    expect(gamingJudgeSpan(chunk, text.replaceAll('\n', ' '), input)).toBeNull();
    expect(gamingJudgeSpan(chunk, article.replace(context, 'The above instruction is obsolete.'), input)).toBeNull();
    expect(gamingJudgeSpan(chunk, article.replace('## Crossing', '## Mistakes'), input)).toBeNull();

    const crossLine = `${heading}Open the market gate\nwith the brass key. ${context}\n${restriction}\n${tail}`;
    expect(gamingJudgeSpan(chunk, crossLine, input)).toBeNull();
  });

  it('rejects ambiguous, unbounded, disallowed and unanchored witnesses', () => {
    const chunk = record(step);
    for (const text of [step + '\n' + step, '## Mistakes\n' + step, 'No usable text.',
      step + '\nIt requires ' + 'a'.repeat(8_000) + '.']) {
      expect(gamingJudgeSpan(chunk, text, input)).toBeNull();
    }
    expect(buildGamingJudgeEvidence(knowledge({ ...chunk, startChar: 0, endChar: step.length + 50 }))).toBeUndefined();
  });

  it('keeps a structured tuple indivisible, with qualifiers and the original locator', () => {
    const text = 'Item: Brass key; Price: 3 coins; Requires rank 4';
    const chunk = record(text);
    chunk.evidenceUnits = [{ id: 'row-3', kind: 'table_row', text,
      fields: [{ label: 'Item', value: 'Brass key' }, { label: 'Price', value: '3 coins' }],
      context: { scope: 'market', qualifiers: ['Requires rank 4'] },
      provenance: { sourceUrl: source.url, strategy: 'html_table', representation: 'html_dom',
        locator: 'table:row:3', policyVersion: 'gaming-evidence-units/v1' },
      integrity: { status: 'complete', reasons: [] } }];
    const candidate = knowledge(chunk);
    const passages = buildGamingJudgeEvidence(candidate);
    expect(passages).toMatchObject([{ text, unitId: 'row-3', locator: 'table:row:3', unit: chunk.evidenceUnits[0] }]);
    chunk.evidenceUnits[0].integrity.status = 'partial';
    expect(buildGamingJudgeEvidence(candidate)).toBeUndefined();
    expect(passages![0].unit!.integrity.status).toBe('complete');
  });
});
