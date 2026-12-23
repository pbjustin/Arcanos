import { describe, expect, it } from '@jest/globals';
import { SEMANTIC_COUNTER_INSTRUCTIONS, SEMANTIC_COUNTER_SCHEMA, assessSemanticCounterReview, createSemanticCounterReview, semanticCounterReviewData } from '../src/shared/evidence/semanticCounterReview.js';
import type { SemanticCounterDocument, SemanticCounterReview } from '../src/shared/evidence/semanticCounterReview.js';
import { SEMANTIC_DENIAL_PREFIX, SEMANTIC_EVIDENCE_INSTRUCTIONS, createSemanticEvidenceReview, quotesLine } from '../src/shared/evidence/semanticEvidence.js';
import { createSemanticInventory } from '../src/shared/evidence/semanticReading.js';

/** The denial of every statement of an answer. A workshop manual stands in for any domain. */
type Row = SemanticCounterDocument['claims'][number];
const BINDING = 'c4a1f09b7e2d5a86c4a1f09b7e2d5a86';
const COUNTER_BINDING = '9e3d71c2b84f06a59e3d71c2b84f06a5';

function counter(binding = COUNTER_BINDING, asks = ['How do I reset the meter'], first = 'Holding the red button clears the dial. A reset lasts four minutes.'): SemanticCounterReview {
  const inventory = createSemanticInventory([{ source: 1, text: first },
    { source: 2, text: 'The cover must be closed after a reset.' }, { source: 3, text: 'The older meter has no cover.' }], [{ source: 1, about: ['Meter manual'] }, { source: 3, about: ['Older meter'] }])!;
  const review = createSemanticEvidenceReview({ binding: BINDING, question: 'I live here. How do I reset the meter? What does it cost?', inventory, blocks: [
    { block: 1, text: 'Hold the red button until the dial clears. The reset takes four minutes.', citations: [1] },
    { block: 2, text: 'Close the cover afterwards.', citations: [2] }],
  reading: { status: 'STATED', excluded: [{ source: 3, scope: 'OTHER_VERSION' }], telling: [], otherSubjectLines: [],
    requests: asks.map((text, index) => ({ id: 'r' + (index + 1), asks: text, lines: ['e1'], limits: [] })) } })!;
  const made = createSemanticCounterReview(review, binding);
  if (!made) throw new Error('The fixture counter-review was refused.');
  return made;
}
/** The two claims whose verdict the backend knows. */
const inventedClaim = (made: SemanticCounterReview) => made.claims.find(claim => claim.expects === 'NOT_STATED')!;
const statedClaim = (made: SemanticCounterReview) => made.claims.find(claim => claim.expects === 'SUPPORTED')!;
/** What a careful counter-reviewer returns for a right answer: the evidence contradicts every denial, is silent about the invented one and
 * states its own sentence. Only the invented question is open. */
const careful = (made: SemanticCounterReview): SemanticCounterDocument => ({ binding: made.binding, open: [made.parts.at(-1)!.id], claims: [
  { claim: 'c1', lines: ['e1'], words: 'red button clears the dial', verdict: 'CONTRADICTED' }, { claim: 'c2', lines: ['e2'], words: 'four minutes', verdict: 'CONTRADICTED' },
  { claim: 'c3', lines: ['e3'], words: 'must be closed', verdict: 'CONTRADICTED' },
  ...made.claims.slice(3).map(({ id, expects }) => ({ claim: id, lines: [], words: '', verdict: expects! }))] });
const amend = (document: SemanticCounterDocument, claim: string, change: Partial<Row>) =>
  ({ ...document, claims: document.claims.map(row => row.claim === claim ? { ...row, ...change } : row) });
const invalid = (reason: string) => ({ status: 'INVALID', reason });

describe('semantic counter-review', () => {
  it('denies every statement of the answer, in order, and one statement the backend invented', () => {
    const made = counter();
    expect(made.claims.slice(0, 3)).toEqual([
      { id: 'c1', unit: expect.any(String), sources: [1], text: SEMANTIC_DENIAL_PREFIX + 'Hold the red button until the dial clears.' },
      { id: 'c2', unit: expect.any(String), sources: [1], text: SEMANTIC_DENIAL_PREFIX + 'The reset takes four minutes.' },
      { id: 'c3', unit: expect.any(String), sources: [2], text: SEMANTIC_DENIAL_PREFIX + 'Close the cover afterwards.' }]);
    expect(made.claims).toHaveLength(5);
    const invented = inventedClaim(made);
    expect(invented.unit).toBeUndefined();
    expect(invented.text.startsWith(SEMANTIC_DENIAL_PREFIX)).toBe(true);
    // The other one repeats a sentence of the evidence that the review of the answer did not take.
    const stated = statedClaim(made);
    expect(stated).toMatchObject({ sources: [1] });
    expect(stated.unit).toBeUndefined();
    expect(made.review.inventory.lines.filter(line => line.text === stated.text).map(line => line.id)).not.toContain(made.review.contrast!.line);
    // The control of the other review is no statement of the answer, and this one invents another name.
    const other = made.review.units.find(unit => unit.id === made.review.control)!;
    expect(made.claims.some(claim => claim.unit === other.id || claim.text.includes(other.text))).toBe(false);
  });

  it('shows the claims with their own sources and the question they answer, and nothing of the review or of a source left out', () => {
    const made = counter();
    const data = semanticCounterReviewData(made);
    expect(Object.keys(data)).toEqual(['binding', 'question', 'parts', 'claims', 'sources', 'passages']);
    expect(data.question).toBe('I live here. How do I reset the meter? What does it cost?');
    // Every word of the question stands in a part. Nothing says which part the reading took for a request.
    expect(data.parts).toEqual([['p1', 'How do I reset the meter'], ['p2', 'i live here'], ['p3', 'what does it cost'], ['p4', made.parts[3].text]]);
    expect(data.parts[3][1]).not.toMatch(/meter|cost/u);
    expect(data.claims.map(claim => Object.keys(claim))).toEqual(made.claims.map(() => ['claim', 'sources', 'text']));
    expect(data.sources).toEqual([{ source: 1, about: ['Meter manual'] }]);
    expect(data.passages.map(passage => passage.source)).toEqual([1, 2]);
    for (const hidden of ['older meter', 'Older meter', '"unit"', '"requests"', '"limits"', '"expects"', made.review.binding]) expect(JSON.stringify(data)).not.toContain(hidden);
  });

  it('is not built without a full binding, and invents another name when the first one is taken', () => {
    const { review } = counter();
    expect(createSemanticCounterReview(review, 'short')).toBeUndefined();
    const invented = /\b(?:the|of|This also releases the) ([A-Z][a-z]+)\b|: ([A-Z][a-z]+) is needed/u.exec(inventedClaim(counter()).text)!;
    const name = invented[1] ?? invented[2];
    expect(inventedClaim(createSemanticCounterReview({ ...review, question: 'Where is the ' + name + '?' }, COUNTER_BINDING)!).text).not.toContain(name);
    // The invented question names something else than the invented statement, which could otherwise pass for its reply.
    expect(counter().parts.at(-1)!.text).not.toContain(name);
  });

  it('upholds an answer when the evidence contradicts every denial', () => {
    const made = counter();
    expect(assessSemanticCounterReview(made, careful(made))).toEqual({ status: 'UPHELD' });
  });

  it('instructs the reviewer to judge the polarity of the complete claim', () => {
    expect(SEMANTIC_COUNTER_INSTRUCTIONS).toContain('"It is not true that:" denies the statement after it.');
    expect(SEMANTIC_COUNTER_INSTRUCTIONS).toContain('evidence affirming the denied statement with all its conditions means CONTRADICTED');
    expect(SEMANTIC_COUNTER_INSTRUCTIONS).toContain('Evidence ruling the denied statement out means SUPPORTED');
    expect(SEMANTIC_COUNTER_INSTRUCTIONS).toContain('NOT_STATED when they are silent about the fact');
    expect(SEMANTIC_COUNTER_INSTRUCTIONS).toContain('the plain claim "The reset takes four minutes." is SUPPORTED');
  });

  it('requires response IDs from the serialized claim and part inventories', () => {
    const made = counter();
    const data = semanticCounterReviewData(made);
    const reply = careful(made);
    expect(SEMANTIC_COUNTER_INSTRUCTIONS).toContain('copy each input claims[].claim ID exactly once, in input order');
    expect(SEMANTIC_COUNTER_INSTRUCTIONS).toContain('copy only offered parts IDs');
    expect(reply.claims.map(row => row.claim)).toEqual(data.claims.map(row => row.claim));
    expect(assessSemanticCounterReview(made, amend(reply, data.claims[0].claim, { claim: data.claims[0].text }))).toEqual(invalid('COUNTER_INVENTORY'));
    expect(assessSemanticCounterReview(made, { ...reply, open: [data.parts.at(-1)![1]] })).toEqual(invalid('COUNTER_REFERENCE'));
  });

  it('tells both reviews how to quote a fact without accepting a one-word fragment of a longer line', () => {
    for (const instructions of [SEMANTIC_EVIDENCE_INSTRUCTIONS, SEMANTIC_COUNTER_INSTRUCTIONS]) {
      expect(instructions).toContain('copy 2 to 40 words verbatim from a referenced evidence line');
      expect(instructions).toContain('consecutive referenced lines of one passage in page order');
      expect(instructions).toContain('For a one-word line, copy its one word');
    }
    const made = counter();
    expect(assessSemanticCounterReview(made, amend(careful(made), 'c2', { words: 'four' }))).toEqual(invalid('COUNTER_REFERENCE'));
    expect(assessSemanticCounterReview(made, careful(made))).toEqual({ status: 'UPHELD' });
    expect(quotesLine('Tier 2: 10% reduction', '10%')).toBe(false);
    expect(quotesLine('Tier 2: 10% reduction', '10% reduction')).toBe(true);
    expect(quotesLine('10%', '10%')).toBe(true);
  });

  it.each([['c1', 0], ['c2', 1], ['c3', 2]] as const)('withholds the answer when the evidence supports the denial %s or is silent about it', (claim, index) => {
    const made = counter();
    const { unit } = made.claims[index];
    expect(assessSemanticCounterReview(made, amend(careful(made), claim, { verdict: 'SUPPORTED' }))).toEqual({ status: 'DISPUTED', unit, reason: 'DENIAL_SUPPORTED' });
    // Without a line or a quotation the objection stands all the same.
    expect(assessSemanticCounterReview(made, amend(careful(made), claim, { verdict: 'SUPPORTED', lines: [], words: '' }))).toEqual({ status: 'DISPUTED', unit, reason: 'DENIAL_SUPPORTED' });
    expect(assessSemanticCounterReview(made, amend(careful(made), claim, { verdict: 'NOT_STATED', lines: [], words: '' }))).toEqual({ status: 'DISPUTED', unit, reason: 'NOT_STATED' });
  });

  it('must rest every statement on a line that the other review named as well', () => {
    const made = counter();
    const units = made.claims.map(claim => claim.unit);
    const reviewed = (...lines: string[][]) => new Map(lines.map((ids, index) => [units[index]!, {
      lines: ids, words: made.review.inventory.lines.find(line => line.id === ids[0])!.text
    }]));
    expect(assessSemanticCounterReview(made, careful(made), reviewed(['e1'], ['e2', 'e1'], ['e3']))).toEqual({ status: 'UPHELD' });
    expect(assessSemanticCounterReview(made, careful(made), reviewed(['e1'], ['e1'], ['e3']))).toEqual({ status: 'DISPUTED', unit: units[1], reason: 'OTHER_EVIDENCE' });
    expect(assessSemanticCounterReview(made, careful(made), reviewed(['e1'], ['e2']))).toEqual({ status: 'DISPUTED', unit: units[2], reason: 'OTHER_EVIDENCE' });
  });

  it.each<[string, string, (document: SemanticCounterDocument) => unknown]>([
    ['COUNTER_SCHEMA', 'no reply', () => undefined],
    ['COUNTER_SCHEMA', 'an added score', document => ({ ...document, score: 1 })],
    ['COUNTER_SCHEMA', 'a verdict outside the closed set', document => amend(document, 'c1', { verdict: 'UNSUPPORTED' as never })],
    ['COUNTER_BINDING', 'the binding of the other review', document => ({ ...document, binding: BINDING })],
    ['COUNTER_INVENTORY', 'a claim left out', document => ({ ...document, claims: document.claims.slice(1) })],
    ['COUNTER_INVENTORY', 'a claim of the backend left out', document => ({ ...document, claims: document.claims.slice(0, -1) })],
    ['COUNTER_INVENTORY', 'claims out of order', document => ({ ...document, claims: [...document.claims].reverse() })],
    ['COUNTER_CONTROL', 'an invented claim that the evidence contradicts', document => amend(document, inventedClaim(counter()).id, { verdict: 'CONTRADICTED', lines: ['e1'], words: 'red button' })],
    ['COUNTER_CONTROL', 'an invented claim that the evidence supports', document => amend(document, inventedClaim(counter()).id, { verdict: 'SUPPORTED' })],
    ['COUNTER_CONTROL', 'a sentence of the evidence that the evidence contradicts', document => amend(document, statedClaim(counter()).id, { verdict: 'CONTRADICTED', lines: ['e1'], words: 'red button' })],
    ['COUNTER_CONTROL', 'a sentence of the evidence that the evidence does not state', document => amend(document, statedClaim(counter()).id, { verdict: 'NOT_STATED' })],
    ['COUNTER_CONTROL', 'an invented question that something answers', document => ({ ...document, open: [] })],
    ['COUNTER_SCHEMA', 'no word about the parts of the question', ({ open: _dropped, ...document }) => document],
    ['COUNTER_REFERENCE', 'an open part that was never offered', document => ({ ...document, open: [...document.open, 'p9'] })],
    ['COUNTER_REFERENCE', 'an open part named twice', document => ({ ...document, open: [...document.open, ...document.open] })],
    ['COUNTER_REFERENCE', 'a contradiction without a line', document => amend(document, 'c2', { lines: [] })],
    ['COUNTER_REFERENCE', 'a line that was never offered', document => amend(document, 'c2', { lines: ['e2', 'e99'] })],
    ['COUNTER_REFERENCE', 'a line of a source the statement does not cite', document => amend(document, 'c2', { lines: ['e3'], words: 'must be closed' })],
    ['COUNTER_REFERENCE', 'a line of a source that was left out', document => amend(document, 'c3', { lines: ['e4'], words: 'has no cover' })],
    ['COUNTER_REFERENCE', 'words that stand in no cited line', document => amend(document, 'c2', { words: 'five minutes' })],
    ['COUNTER_REFERENCE', 'words of a line that was not cited', document => amend(document, 'c2', { words: 'red button' })],
    ['COUNTER_REFERENCE', 'no words', document => amend(document, 'c2', { words: '' })]
  ])('returns INVALID %s for %s', (reason, _label, change) => {
    const made = counter();
    expect(assessSemanticCounterReview(made, change(careful(made)))).toEqual(invalid(reason));
  });

  it('fails a model that answers every claim the same way', () => {
    const made = counter();
    const all = (verdict: Row['verdict']) => ({ ...careful(made), claims: careful(made).claims.map(row => ({ ...row, verdict })) });
    for (const verdict of ['CONTRADICTED', 'SUPPORTED', 'NOT_STATED'] as const) expect(assessSemanticCounterReview(made, all(verdict))).toEqual(invalid('COUNTER_CONTROL'));
    // One that knows the invented name and finds every other claim contradicted because it resembles the evidence.
    const habit = { ...all('CONTRADICTED'), claims: all('CONTRADICTED').claims.map(row => row.claim === inventedClaim(made).id ? { ...row, verdict: 'NOT_STATED' as const } : row) };
    expect(assessSemanticCounterReview(made, habit)).toEqual(invalid('COUNTER_CONTROL'));
  });

  it('goes without a sentence of the evidence where none states something plainly', () => {
    const made = counter(COUNTER_BINDING, undefined, 'The dial clears only while the red button is held. A reset must last four minutes.');
    // The cover "must be closed", and the older meter was left out.
    expect(statedClaim(made)).toBeUndefined();
    expect(made.claims).toHaveLength(4);
    expect(assessSemanticCounterReview(made, { ...careful(made), claims: careful(made).claims.map((row, index) => index ? row : { ...row, words: 'the red button is held' }) })).toEqual({ status: 'UPHELD' });
  });

  it('names the parts of the question that no statement answers, also one that the reading passed over', () => {
    const made = counter();
    const open = (...ids: string[]) => assessSemanticCounterReview(made, { ...careful(made), open: [...ids, 'p4'] });
    expect(open('p3')).toEqual({ status: 'INCOMPLETE', missing: ['what does it cost'] });
    expect(open('p3', 'p1')).toEqual({ status: 'INCOMPLETE', missing: ['How do I reset the meter', 'what does it cost'] });
    // A disputed statement decides first.
    expect(assessSemanticCounterReview(made, amend({ ...careful(made), open: ['p3', 'p4'] }, 'c1', { verdict: 'NOT_STATED' }))).toMatchObject({ status: 'DISPUTED' });
  });

  it('publishes a closed schema in which the lines come before the verdict', () => {
    const { properties } = SEMANTIC_COUNTER_SCHEMA as unknown as { properties: { claims: { items: { properties: object; additionalProperties: boolean } } } };
    expect(SEMANTIC_COUNTER_SCHEMA).toMatchObject({ type: 'object', additionalProperties: false, required: ['binding', 'claims', 'open'] });
    expect(properties.claims.items.additionalProperties).toBe(false);
    expect(Object.keys(properties.claims.items.properties)).toEqual(['claim', 'lines', 'words', 'verdict']);
  });
});
