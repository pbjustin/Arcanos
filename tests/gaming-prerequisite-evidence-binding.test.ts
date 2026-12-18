import { createGamingEvidenceClaims, requiresGamingEvidenceClaims, retainGamingSubjectClaims } from '../src/services/gamingAnswerIntegrity.js';
import { assessGamingRequestCoverage } from '../src/shared/gaming/gamingClearEvidence.js';
import type { GamingStoredKnowledgeContext } from '../src/shared/gaming/gamingStoredEvidenceCore.js';

const game = 'Tidal Archive';
const input = { game, mode: 'guide' as const, prompt: 'How do I escape the storm with the Moon Gate?' };
const prerequisite = 'Enter the Moon Gate to escape the storm only when the beacon is lit.';

function knowledge(passages: string[]): GamingStoredKnowledgeContext {
  const fetchedAt = '2026-11-10T12:00:00.000Z';
  const sources = passages.map((text, index) => ({ sourceId: `source-${index}`, game, url: `https://guides.example.org/${index}`,
    sourceType: 'supplied', origin: 'live' as const, fetchedAt, snippet: text }));
  const evidence = passages.map((text, index) => ({ sourceId: sources[index].sourceId, publicUrl: sources[index].url,
    revisionId: 'fixture-revision', recordId: `record-${index}`, recordType: 'guide' as const,
    text, lexicalScore: 1, combinedScore: 1, provenance: { fetchedAt } }));
  return { sources, evidence, context: '' };
}

function claims(known: GamingStoredKnowledgeContext) {
  const coverage = assessGamingRequestCoverage(input, known);
  expect(coverage.coverageSatisfied).toBe(true);
  return createGamingEvidenceClaims(input, known, coverage, [], () => undefined, () => undefined, false);
}

it('binds the complete conditioned statement and its source without borrowing another source citation', () => {
  const known = knowledge([prerequisite, 'The Moon Gate is in the city bordering the storm.']);
  const selector = claims(known)!;
  const [evidence] = JSON.parse(selector.sourceCatalog.split('\n')[1]);
  const claim = { evidenceId: evidence.id, subjectId: evidence.subjectId, relation: 'passage', attribute: '', value: '', unit: '', condition: '' };
  expect(evidence).toMatchObject({ text: prerequisite, sourceNumber: 1 });
  const answer = selector.render(JSON.stringify({ claims: [claim] }));
  expect(answer).toBe(prerequisite + ' [1]');
  expect(selector.matches(answer.replace('[1]', '[2]'))).toBe(false);
  expect(retainGamingSubjectClaims(prerequisite + ' [2]', input, known, [])).toBeUndefined();
  expect(() => selector.render(JSON.stringify({ claims: [{ ...claim, condition: 'even when the beacon is dark' }] })))
    .toThrow('Gaming evidence claims rejected');
});

it.each([
  'Go through the Moon Gate to escape the storm even when the beacon is dark.',
  'Enter the Moon Gate to avoid the storm even when the beacon is dark.',
  'The storm is escaped by entering the Moon Gate even when the beacon is dark.',
  'The Moon Gate lets you escape the storm. The beacon does not need to be lit.'
])('fails closed in legacy prose when the guarded action is rewritten: %s', draft => {
  const known = knowledge([prerequisite]);
  const coverage = assessGamingRequestCoverage(input, known);
  expect(requiresGamingEvidenceClaims(input, known, coverage)).toBe(true);
  expect(retainGamingSubjectClaims(draft + ' [1]', input, known, [])).toBeUndefined();
});

it.each(['only when the beacon is dark', 'even when the beacon is dark'])(
  'does not select one of two conflicting conditions for the same action (%s)', conflict => {
  const known = knowledge([prerequisite, prerequisite.replace('only when the beacon is lit', conflict)]);
  expect(requiresGamingEvidenceClaims(input, known, assessGamingRequestCoverage(input, known))).toBe(true);
  expect(claims(known)).toBeUndefined();
});

it('retains an adjacent acquired prerequisite in the passage that the server can render', () => {
  const passage = prerequisite + ' Only if a moon token is equipped.';
  const selector = claims(knowledge([passage]))!;
  const [bound] = JSON.parse(selector.sourceCatalog.split('\n')[1]);
  const claim = { evidenceId: bound.id, subjectId: bound.subjectId, relation: 'passage', attribute: '', value: '', unit: '', condition: '' };
  expect(selector.render(JSON.stringify({ claims: [claim] }))).toBe(passage + ' [1]');
});

it('leaves independent ordinary topic advice on its existing route', () => {
  const known = knowledge(['The Moon Gate is in the city bordering the storm.']);
  expect(requiresGamingEvidenceClaims(input, known, assessGamingRequestCoverage(input, known))).toBe(false);
});
