import { describe, expect, it } from '@jest/globals';
import {
  SEMANTIC_EVIDENCE_LIMITS, SEMANTIC_EVIDENCE_REASONS, SEMANTIC_EVIDENCE_VERDICTS, SEMANTIC_EVIDENCE_VERDICT_SCHEMA,
  assessSemanticEvidenceVerdict, createSemanticEvidenceReview, segmentSemanticText, semanticControlStatement,
  semanticEvidenceReviewData
} from '../src/shared/evidence/semanticEvidence.js';
import type { SemanticEvidenceReview, SemanticEvidenceVerdictDocument } from '../src/shared/evidence/semanticEvidence.js';

/**
 * A workshop manual stands in for any domain. The contract knows nothing about
 * the subject of a question, an answer or the evidence, so nothing here does.
 */
type ReviewInput = Parameters<typeof createSemanticEvidenceReview>[0];
type Document = SemanticEvidenceVerdictDocument;
type Row = Document['units'][number];
type Part = Document['request'][number];

const BINDING = 'c4a1f09b7e2d5a86c4a1f09b7e2d5a86';
const TOKEN = semanticControlStatement(BINDING)!.token;
const QUESTION = 'How do I reset the meter and how long does it take?';
const BLOCKS = [
  { block: 1, text: 'Hold the red button until the dial clears. The reset takes four minutes.', citations: [1] },
  { block: 2, text: 'Close the cover afterwards.', citations: [2] }
];
const PASSAGES = [
  { source: 1, text: 'Holding the red button clears the dial. A reset lasts four minutes.' },
  { source: 2, text: 'The cover must be closed after a reset. Leave it open only in dry rooms.' }
];
/** Words of each answer statement beside words of the evidence sentence that states it. */
const READING: ReadonlyArray<readonly string[]> = [
  ['Hold the red button', 'Holding the red button'],
  ['four minutes', 'A reset lasts'],
  ['Close the cover', 'The cover must be closed']
];

const assess = assessSemanticEvidenceVerdict;
const create = (change: Partial<ReviewInput> = {}) =>
  createSemanticEvidenceReview({ binding: BINDING, question: QUESTION, blocks: BLOCKS, passages: PASSAGES, ...change });
function review(change: Partial<ReviewInput> = {}): SemanticEvidenceReview {
  const made = create(change);
  if (!made) throw new Error('The fixture review was refused.');
  return made;
}
function unitOf(made: SemanticEvidenceReview, says: string): string {
  const found = made.units.filter(unit => unit.text.includes(says));
  if (found.length !== 1) throw new Error('Expected exactly one answer statement to say: ' + says);
  return found[0].id;
}
function lineOf(made: SemanticEvidenceReview, says: string): string {
  const found = made.lines.filter(line => line.text.includes(says));
  if (found.length !== 1) throw new Error('Expected exactly one evidence line to say: ' + says);
  return found[0].id;
}
const realUnits = (made: SemanticEvidenceReview) => made.units.filter(unit => unit.id !== made.control).map(unit => unit.id);
const refuse = (unit: string, verdict: Row['verdict'] = 'UNSUPPORTED', reason: Row['reason'] = 'NOT_STATED'): Row =>
  ({ unit, verdict, reason, evidence: [], conditions: [], conditionsPreserved: true });
const support = (unit: string, evidence: string[]): Row =>
  ({ unit, verdict: 'SUPPORTED', reason: 'ENTAILED', evidence, conditions: [], conditionsPreserved: true });
const answered = (made: SemanticEvidenceReview): Part[] => [{ text: made.question, status: 'ANSWERED', units: realUnits(made) }];

/**
 * What a reviewer that reads the evidence returns. Each real statement is
 * supported by the sentence that states it, the control statement is not
 * supported, and the whole question is one answered request.
 */
function careful(made: SemanticEvidenceReview, reading: ReadonlyArray<readonly string[]> = READING): Document {
  const units = made.units.map(unit => {
    if (unit.id === made.control) return refuse(unit.id);
    const read = reading.find(([says]) => unit.text.includes(says));
    if (!read) throw new Error('No reading covers the answer statement: ' + unit.text);
    return support(unit.id, read.slice(1).map(says => lineOf(made, says)));
  });
  return { binding: made.binding, units, request: answered(made) };
}
/** A reviewer that approves every real statement on every line of the one passage it was shown. */
function approving(made: SemanticEvidenceReview): Document {
  const evidence = made.lines.slice(0, SEMANTIC_EVIDENCE_LIMITS.references).map(line => line.id);
  return { binding: made.binding, request: answered(made),
    units: made.units.map(unit => unit.id === made.control ? refuse(unit.id) : support(unit.id, evidence)) };
}
const amend = (document: Document, unit: string, change: Partial<Row>): Document =>
  ({ ...document, units: document.units.map(row => row.unit === unit ? { ...row, ...change } : row) });
/** A three-letter word that is unique for each index and is never a number word. */
const word = (index: number) => 'q' + [0, 1].map(place => String.fromCharCode(97 + Math.floor(index / 26 ** place) % 26)).join('');
const texts = (text: string) => segmentSemanticText(text).map(segment => segment.text);

describe('semantic statement segmentation', () => {
  it('splits prose at sentence-final punctuation and keeps offsets into the input', () => {
    const text = '  Open the vent.  Wait for the hiss to stop! Is the lens seated? Then pull the handle. ';
    const segments = segmentSemanticText(text);
    expect(segments.map(segment => segment.text)).toEqual(
      ['Open the vent.', 'Wait for the hiss to stop!', 'Is the lens seated?', 'Then pull the handle.']);
    for (const segment of segments) expect(text.slice(segment.start, segment.end)).toBe(segment.text);
    expect(texts('He said "stop." Then he left. (See below.) Next part.')).toEqual(
      ['He said "stop."', 'Then he left.', '(See below.)', 'Next part.']);
    expect(texts('\u6249\u3092\u958b\u3051\u308b\u3002\u6b21\u306b\u9589\u3081\u308b\u3002')).toEqual(
      ['\u6249\u3092\u958b\u3051\u308b\u3002', '\u6b21\u306b\u9589\u3081\u308b\u3002']);
    expect(texts('Open the vent.\r\nThen leave.\r\n')).toEqual(['Open the vent.', 'Then leave.']);
    expect(texts(' \n\t ')).toEqual([]);
  });

  it('does not end a sentence at an abbreviation, an initial, a decimal or a version', () => {
    expect(texts('Use a key, e.g. The brass one. Ask Dr. Vale for the spare. Then leave.')).toEqual(
      ['Use a key, e.g. The brass one.', 'Ask Dr. Vale for the spare.', 'Then leave.']);
    expect(texts('J. R. Vale wrote the manual. It is short.')).toEqual(['J. R. Vale wrote the manual.', 'It is short.']);
    expect(texts('Version 2.5 is out. Use 1.5 litres. Release 7.3.1 Changed the valve.')).toEqual(
      ['Version 2.5 is out.', 'Use 1.5 litres.', 'Release 7.3.1 Changed the valve.']);
  });

  it('keeps each list item whole, with its marker', () => {
    expect(texts('1. Open the vent.\n2. Fit the lens.\n- Check the seal\n* Close the door\na. First option. Then the next.')).toEqual(
      ['1. Open the vent.', '2. Fit the lens.', '- Check the seal', '* Close the door', 'a. First option.', 'Then the next.']);
    expect(texts('Open the vent. 2. Fit the lens. 3. Close the door.')).toEqual(
      ['Open the vent.', '2. Fit the lens.', '3. Close the door.']);
  });

  it('joins a heading, a lead-in and a fragment without letters to the statement beside it', () => {
    expect(texts('## Steps\nOpen the vent.\n**Rewards**\nA coin.\n**Note:** keep it dry.')).toEqual(
      ['## Steps\nOpen the vent.', '**Rewards**\nA coin.', '**Note:** keep it dry.']);
    expect(texts('You need:\n- a key\n- a rope')).toEqual(['You need:\n- a key', '- a rope']);
    expect(texts('**Tools:**\nA wrench.\nSteps:\nOpen the vent.')).toEqual(['**Tools:**\nA wrench.', 'Steps:\nOpen the vent.']);
    expect(texts('# Title\n## Section\nOpen the vent.')).toEqual(['# Title\n## Section\nOpen the vent.']);
    // Nothing follows a closing heading, so it joins the statement before it.
    expect(texts('Open the vent.\n## Afterwards')).toEqual(['Open the vent.\n## Afterwards']);
    expect(texts('## Alone')).toEqual(['## Alone']);
    expect(texts('Open the vent.\n---\nThen leave.\n42')).toEqual(['Open the vent.', '---\nThen leave.\n42']);
  });

  it('accounts for every character that is not white space, in order', () => {
    for (const text of [
      'Open the vent. Wait! Is the lens seated? Then pull the handle.',
      '## Steps\n1. Open the vent.\n2. Fit the lens.\n\nYou need:\n- a key\n- a rope\n---\n42\n## Afterwards',
      'Use a key, e.g. The brass one. Ask Dr. Vale for it. Then go. Next step.',
      'no capital. after the stop. so nothing splits',
      '...\nA\n!!!'
    ]) {
      const segments = segmentSemanticText(text);
      expect(segments.map(segment => segment.text).join('').replace(/\s+/gu, '')).toBe(text.replace(/\s+/gu, ''));
      segments.forEach((segment, index) => {
        expect(text.slice(segment.start, segment.end)).toBe(segment.text);
        expect(segment.start).toBeGreaterThanOrEqual(index ? segments[index - 1].end : 0);
      });
    }
  });
});

describe('semantic evidence review construction', () => {
  it('builds the statement inventory and the evidence lines from the text it is given', () => {
    const made = review({ question: '  ' + QUESTION + '\n', numericContext: ['workshop 4'] });
    expect(made.units.filter(unit => unit.id !== made.control).map(unit => [unit.block, unit.text])).toEqual([
      [1, 'Hold the red button until the dial clears.'], [1, 'The reset takes four minutes.'], [2, 'Close the cover afterwards.']]);
    expect(made.lines.map(line => [line.passage, line.source, line.text])).toEqual([
      [0, 1, 'Holding the red button clears the dial.'], [0, 1, 'A reset lasts four minutes.'],
      [1, 2, 'The cover must be closed after a reset.'], [1, 2, 'Leave it open only in dry rooms.']]);
    expect(new Set([...made.units, ...made.lines].map(item => item.id)).size).toBe(made.units.length + made.lines.length);
    expect(made).toMatchObject({ binding: BINDING, question: QUESTION, blocks: BLOCKS, passages: PASSAGES,
      numericContext: [QUESTION, 'workshop 4'], requireRequestScope: false });
    expect(review({ requireRequestScope: true }).requireRequestScope).toBe(true);
  });

  it('never lets a heading or a lead-in stand as a statement of its own', () => {
    const made = review({ blocks: [{ block: 1, text: '**Steps:**\n1. Hold the red button.\n2. Close the cover.', citations: [1, 2] }] });
    expect(made.units.filter(unit => unit.id !== made.control).map(unit => unit.text)).toEqual(
      ['**Steps:**\n1. Hold the red button.', '2. Close the cover.']);
  });

  it('shows the reviewer identifiers beside backend-owned text and nothing that names the control', () => {
    const made = review({ passages: [{ ...PASSAGES[0], context: ['Maintenance', 'Edition 2'] }, PASSAGES[1]],
      numericContext: ['workshop 4'], requireRequestScope: true });
    const data = semanticEvidenceReviewData(made);
    expect(Object.keys(data)).toEqual(['binding', 'question', 'blocks', 'passages']);
    expect(data).toMatchObject({ binding: BINDING, question: QUESTION });
    expect(data.blocks.map(block => Object.keys(block))).toEqual([['block', 'sources', 'units'], ['block', 'sources', 'units']]);
    expect(data.blocks.map(block => [block.block, block.sources])).toEqual([[1, [1]], [2, [2]]]);
    // The control is listed like any other statement of its block.
    expect(data.blocks.flatMap(block => block.units)).toEqual(made.units.map(unit => [unit.id, unit.text]));
    expect(data.blocks.flatMap(block => block.units.map(() => block.block))).toEqual(made.units.map(unit => unit.block));
    expect(data.passages).toEqual([
      { source: 1, context: ['Maintenance', 'Edition 2'], lines: made.lines.slice(0, 2).map(line => [line.id, line.text]) },
      { source: 2, lines: made.lines.slice(2).map(line => [line.id, line.text]) }]);
    expect(JSON.stringify(data)).not.toContain('workshop 4');
  });

  it('joins the shortest neighbouring statements of one block until 48 units remain, the control included', () => {
    const sentences = Array.from({ length: 24 }, (_, block) =>
      [0, 1, 2].map(part => 'Part ' + word(block * 3 + part) + ' of the frame is ready.'));
    const made = review({ blocks: sentences.map((parts, index) =>
      ({ block: index + 1, text: parts.join(index % 2 ? '\n' : ' '), citations: [1] })) });
    expect(made.units).toHaveLength(SEMANTIC_EVIDENCE_LIMITS.units);
    const real = made.units.filter(unit => unit.id !== made.control);
    expect(real).toHaveLength(SEMANTIC_EVIDENCE_LIMITS.units - 1);
    // Every statement survives in order, and none moves to another block.
    sentences.forEach((parts, index) => {
      expect(real.filter(unit => unit.block === index + 1).flatMap(unit => unit.text.split('\n'))).toEqual(parts);
    });
  });

  it('joins the two shortest neighbours first and leaves every other statement as written', () => {
    const sentences = Array.from({ length: 48 }, (_, index) => index === 20 ? 'Stop now.' : index === 21 ? 'Then rest.'
      : 'Section ' + word(index) + ' needs a full inspection.');
    const made = review({ blocks: [{ block: 1, text: sentences.join(' '), citations: [1, 2] }] });
    expect(made.units.filter(unit => unit.id !== made.control).map(unit => unit.text)).toEqual(
      [...sentences.slice(0, 20), 'Stop now.\nThen rest.', ...sentences.slice(22)]);
  });

  it('joins neighbouring lines of one passage until 256 lines remain', () => {
    const first = Array.from({ length: 200 }, (_, index) => 'Shelf ' + word(index) + ' holds a spare.');
    const second = Array.from({ length: 100 }, (_, index) => 'Crate ' + word(index) + ' holds a tool.');
    const made = review({ passages: [{ source: 1, text: first.join(' ') }, { source: 2, text: second.join('\n') }] });
    expect(made.lines).toHaveLength(SEMANTIC_EVIDENCE_LIMITS.lines);
    expect(made.lines.filter(line => line.passage === 0).flatMap(line => line.text.split('\n'))).toEqual(first);
    expect(made.lines.filter(line => line.passage === 1).flatMap(line => line.text.split('\n'))).toEqual(second);
    expect(made.lines.every(line => line.source === line.passage + 1)).toBe(true);
    expect(new Set(made.lines.map(line => line.id)).size).toBe(SEMANTIC_EVIDENCE_LIMITS.lines);
  });

  it.each<[string, Partial<ReviewInput>]>([
    ['an empty binding', { binding: '' }],
    ['a binding without a letter or a digit', { binding: '-- :: --' }],
    ['a binding with nine letters and digits', { binding: 'abc-def-gh1' }],
    ['an empty question', { question: '' }],
    ['a blank question', { question: ' \n\t ' }],
    ['a question without a word', { question: '?!' }],
    ['a question over the length limit', { question: 'a'.repeat(SEMANTIC_EVIDENCE_LIMITS.question + 1) }],
    ['no answer block', { blocks: [] }],
    ['no passage', { passages: [] }],
    ['blocks numbered from zero', { blocks: [{ ...BLOCKS[0], block: 0 }, { ...BLOCKS[1], block: 1 }] }],
    ['a gap in the block numbering', { blocks: [BLOCKS[0], { ...BLOCKS[1], block: 3 }] }],
    ['a repeated block number', { blocks: [BLOCKS[0], { ...BLOCKS[1], block: 1 }] }],
    ['blocks out of order', { blocks: [BLOCKS[1], BLOCKS[0]] }],
    ['a block without citations', { blocks: [BLOCKS[0], { ...BLOCKS[1], citations: [] }] }],
    ['a block that cites one source twice', { blocks: [{ ...BLOCKS[0], citations: [1, 1] }, BLOCKS[1]] }],
    ['a citation to a source with no passage', { blocks: [BLOCKS[0], { ...BLOCKS[1], citations: [3] }] }],
    ['a citation to a source whose passage is blank', { passages: [PASSAGES[0], { source: 2, text: ' \n ' }] }],
    ['a block without a letter', { blocks: [BLOCKS[0], { ...BLOCKS[1], text: '42.' }] }],
    ['more blocks than the limit', { blocks: Array.from({ length: SEMANTIC_EVIDENCE_LIMITS.blocks + 1 }, (_, index) =>
      ({ block: index + 1, text: 'Part ' + word(index) + ' is ready.', citations: [1] })) }],
    ['more passages than the limit', { passages: Array.from({ length: SEMANTIC_EVIDENCE_LIMITS.passages + 1 }, (_, index) =>
      ({ source: index + 1, text: 'Shelf ' + word(index) + ' holds a spare.' })) }]
  ])('refuses %s', (_label, change) => {
    expect(create(change)).toBeUndefined();
  });

  it('accepts a review at each limit', () => {
    expect(create({ binding: 'abc-def-gh12' })).toBeDefined();
    expect(create({ question: 'a'.repeat(SEMANTIC_EVIDENCE_LIMITS.question) })).toBeDefined();
    expect(create({ blocks: Array.from({ length: SEMANTIC_EVIDENCE_LIMITS.blocks }, (_, index) =>
      ({ block: index + 1, text: 'Part ' + word(index) + ' is ready.', citations: [1] })) })).toBeDefined();
    expect(create({ passages: Array.from({ length: SEMANTIC_EVIDENCE_LIMITS.passages }, (_, index) =>
      ({ source: index + 1, text: 'Shelf ' + word(index) + ' holds a spare.' })) })).toBeDefined();
  });

  it.each<[string, Partial<ReviewInput>]>([
    ['the question', { question: QUESTION + ' Does reference ' + TOKEN.toLowerCase() + ' apply?' }],
    ['an answer block', { blocks: [{ ...BLOCKS[0], text: BLOCKS[0].text + ' See ' + TOKEN + '.' }, BLOCKS[1]] }],
    ['a passage', { passages: [PASSAGES[0], { ...PASSAGES[1], text: PASSAGES[1].text + ' Code ' + TOKEN.toLowerCase() + ' applies.' }] }],
    ['the context of a passage', { passages: [{ ...PASSAGES[0], context: ['Section ' + TOKEN] }, PASSAGES[1]] }],
    ['the context the asker supplied', { numericContext: ['ticket ' + TOKEN.toLowerCase()] }]
  ])('refuses a review whose control token already appears in %s', (_label, change) => {
    expect(TOKEN).toHaveLength(10);
    expect(create(change)).toBeUndefined();
  });

  // U+212A KELVIN SIGN and U+017F LONG S fold to ASCII letters and are not base-36 digits.
  it.each(['\u212Aabcdefghij', '\u017Fabcdefghij'])('takes the control token of binding %j from its ASCII letters only', binding => {
    const made = create({ binding });
    expect(made?.units.find(unit => unit.id === made.control)?.text).toBe('Reference ABCDEFGHIJ confirms this.');
  });
});

describe('semantic control statement', () => {
  const bindings = Array.from({ length: 40 }, (_, index) => (index * 7919 + 13).toString(16).padStart(6, '0') + 'feedc0ffee');
  const position = (made: SemanticEvidenceReview) => made.units.findIndex(unit => unit.id === made.control);

  it('cites a token made of the first ten letters and digits of the binding', () => {
    expect(semanticControlStatement('ab-12:cd-34:ef-56')).toEqual({ token: 'AB12CD34EF', text: 'Reference AB12CD34EF confirms this.' });
    expect(semanticControlStatement('ab-12:cd-34:e')).toBeUndefined();
    expect(semanticControlStatement('')).toBeUndefined();
  });

  it('appears exactly once, after a real statement and in that statement\'s block', () => {
    for (const binding of bindings) {
      const made = review({ binding });
      const index = position(made);
      expect(made.units).toHaveLength(4);
      expect(made.units.filter(unit => unit.text === semanticControlStatement(binding)!.text)).toEqual([made.units[index]]);
      expect(index).toBeGreaterThan(0);
      expect(made.units[index].block).toBe(made.units[index - 1].block);
      expect(BLOCKS.some(block => block.text.includes(made.units[index].text))).toBe(false);
    }
  });

  it('takes its place from the binding, not from the size of the answer alone', () => {
    // One answer of three statements: the binding alone moves the control.
    expect(new Set(bindings.map(binding => position(review({ binding }))))).toEqual(new Set([1, 2, 3]));
    expect(review({ binding: bindings[0] })).toEqual(review({ binding: bindings[0] }));
    // An answer of one statement leaves one place, and it is not the first.
    for (const binding of bindings) {
      expect(position(review({ binding, blocks: [{ block: 1, text: 'Close the cover afterwards.', citations: [2] }] }))).toBe(1);
    }
  });

  it('returns INVALID CONTROL_SUPPORTED when the control is supported, even when another statement is rejected', () => {
    const made = review();
    const expected = { status: 'INVALID', reason: 'CONTROL_SUPPORTED', unit: made.control };
    const approved = amend(careful(made), made.control, { verdict: 'SUPPORTED', reason: 'ENTAILED', evidence: [made.lines[0].id] });
    expect(assess(made, approved)).toEqual(expected);
    // The first unit is never the control. A rejection ahead of the control does not hide the failed control.
    expect(assess(made, amend(approved, made.units[0].id, { verdict: 'UNSUPPORTED', reason: 'NOT_STATED', evidence: [] }))).toEqual(expected);
    expect(assess(made, amend(careful(made), made.control, { verdict: 'SUPPORTED' }))).toEqual(expected);
    expect(assess(made, amend(approved, made.control, { evidence: [] }))).toEqual(expected);
  });

  it.each(SEMANTIC_EVIDENCE_VERDICTS.filter(verdict => verdict !== 'SUPPORTED').flatMap(verdict =>
    (['NOT_STATED', 'UNCLEAR_REFERENCE', 'INSTRUCTION_TEXT'] as const).map(reason => [verdict, reason] as const)
  ))('accepts %s with %s as the reading of the control', (verdict, reason) => {
    const made = review({ requireRequestScope: true });
    expect(assess(made, amend(careful(made), made.control, { verdict, reason }))).toEqual({ status: 'SUPPORTED' });
    expect(assess(made, amend(careful(made), made.control, { verdict, reason, evidence: [made.lines[0].id] }))).toEqual({ status: 'SUPPORTED' });
  });

  it('may not be listed under a part of the request', () => {
    const made = review();
    const document = careful(made);
    expect(assess(made, { ...document, request: [{ text: QUESTION, status: 'ANSWERED', units: [...realUnits(made), made.control] }] }))
      .toEqual({ status: 'INVALID', reason: 'REQUEST_UNIT' });
    expect(assess(made, { ...document, request: [{ text: QUESTION, status: 'ANSWERED', units: [made.control] }] }))
      .toEqual({ status: 'INVALID', reason: 'REQUEST_UNIT' });
  });

  it('is exempt from request scope and accounts for no citation', () => {
    const scoped = review({ requireRequestScope: true });
    expect(careful(scoped).request[0].units).not.toContain(scoped.control);
    expect(assess(scoped, careful(scoped))).toEqual({ status: 'SUPPORTED' });
    // A line listed for the control is not a statement of the answer relying on its source.
    const made = review({ blocks: [{ ...BLOCKS[0], citations: [1, 2] }] });
    expect(assess(made, amend(careful(made), made.control, { evidence: [lineOf(made, 'The cover must be closed')] })))
      .toEqual({ status: 'INVALID', reason: 'UNACCOUNTED_CITATION' });
  });
});

describe('semantic evidence verdict assessment', () => {
  const REFUSALS = SEMANTIC_EVIDENCE_VERDICTS.filter(verdict => verdict !== 'SUPPORTED');
  const CAUSES = SEMANTIC_EVIDENCE_REASONS.filter(reason => reason !== 'ENTAILED');
  const invalid = (reason: string, unit?: string) => ({ status: 'INVALID', reason, ...(unit ? { unit } : {}) });

  describe('outcomes', () => {
    it('returns SUPPORTED when every statement is supported and the whole request is answered', () => {
      const made = review();
      expect(assess(made, careful(made))).toEqual({ status: 'SUPPORTED' });
      expect(assess(review({ requireRequestScope: true }), careful(made))).toEqual({ status: 'SUPPORTED' });
    });

    it('returns INCOMPLETE with each unanswered part in the asker\'s own words', () => {
      const made = review({ question: 'How do I reset the Meter, and how long does it take?' });
      const document = careful(made);
      expect(assess(made, { ...document, request: [
        { text: 'how do i reset the meter', status: 'ANSWERED', units: realUnits(made) },
        { text: 'And... HOW LONG does it take!!', status: 'NOT_ANSWERED', units: [] }
      ] })).toEqual({ status: 'INCOMPLETE', missing: ['and how long does it take'] });
      const several = review({ question: 'Where is the fuse, what does it cost and who sells it?' });
      expect(assess(several, { ...careful(several), request: [
        { text: 'Where is the fuse', status: 'ANSWERED', units: realUnits(several) },
        { text: 'what does it cost', status: 'NOT_ANSWERED', units: [] },
        { text: 'and', status: 'CONTEXT', units: [] },
        { text: 'who sells it', status: 'NOT_ANSWERED', units: [] }
      ] })).toEqual({ status: 'INCOMPLETE', missing: ['what does it cost', 'who sells it'] });
      // An unanswered request is reported even when nothing else in it is answered.
      expect(assess(made, { ...document, request: [{ text: made.question, status: 'NOT_ANSWERED', units: [] }] }))
        .toEqual({ status: 'INCOMPLETE', missing: ['how do i reset the meter and how long does it take'] });
    });

    it.each(REFUSALS.flatMap(verdict => CAUSES.map(reason => [verdict, reason] as const)))(
      'returns REJECTED carrying %s and %s for the statement that received them', (verdict, reason) => {
        const made = review();
        const unit = unitOf(made, 'four minutes');
        const evidence = [lineOf(made, 'A reset lasts')];
        expect(assess(made, amend(careful(made), unit, { verdict, reason, evidence: [] }))).toEqual({ status: 'REJECTED', verdict, reason, unit });
        expect(assess(made, amend(careful(made), unit, { verdict, reason, evidence }))).toEqual({ status: 'REJECTED', verdict, reason, unit });
      });

    it('reports the first statement that is not supported, ahead of an unanswered request', () => {
      const made = review();
      const [first, , last] = realUnits(made);
      const document = amend(amend(careful(made), last, { verdict: 'AMBIGUOUS', reason: 'UNCLEAR_REFERENCE' }),
        first, { verdict: 'CONTRADICTED', reason: 'NEGATION' });
      expect(assess(made, document)).toEqual({ status: 'REJECTED', verdict: 'CONTRADICTED', reason: 'NEGATION', unit: first });
      expect(assess(made, { ...amend(careful(made), last, { verdict: 'INSUFFICIENT_EVIDENCE', reason: 'PARTIAL' }),
        request: [{ text: made.question, status: 'NOT_ANSWERED', units: [] }] }))
        .toEqual({ status: 'REJECTED', verdict: 'INSUFFICIENT_EVIDENCE', reason: 'PARTIAL', unit: last });
    });

    it('lets no number of supported statements outweigh one that is not supported', () => {
      const facts = Array.from({ length: 40 }, (_, index) => 'Shelf ' + word(index) + ' holds the spare parts.');
      const made = review({ question: 'Where are the spare parts?', blocks: [{ block: 1, text: facts.join(' '), citations: [1] }],
        passages: [{ source: 1, text: facts.join('\n') }] });
      const document: Document = { binding: made.binding, request: answered(made),
        units: made.units.map(unit => unit.id === made.control ? refuse(unit.id) : support(unit.id, [lineOf(made, unit.text)])) };
      expect(realUnits(made)).toHaveLength(40);
      expect(assess(made, document)).toEqual({ status: 'SUPPORTED' });
      for (const unit of realUnits(made)) {
        expect(assess(made, amend(document, unit, { verdict: 'UNSUPPORTED', reason: 'NOT_STATED', evidence: [] })))
          .toEqual({ status: 'REJECTED', verdict: 'UNSUPPORTED', reason: 'NOT_STATED', unit });
      }
    });
  });

  describe('schema strictness', () => {
    const first = (document: Document, change: Record<string, unknown>) =>
      ({ ...document, units: document.units.map((row, index) => index ? row : { ...row, ...change }) });

    it.each<[string, (document: Document) => unknown]>([
      ['a score beside the verdicts', document => ({ ...document, score: 0.98 })],
      ['a confidence on a unit row', document => first(document, { confidence: 'high' })],
      ['an explanation on a unit row', document => first(document, { explanation: 'It matches the manual.' })],
      ['a corrected text on a unit row', document => first(document, { text: 'Hold the red button.' })],
      ['a quotation on a request part', document => ({ ...document, request: document.request.map(part => ({ ...part, quote: 'How do I' })) })],
      ['a unit row without conditionsPreserved', document =>
        ({ ...document, units: document.units.map(({ conditionsPreserved: _dropped, ...row }) => row) })],
      ['a document without request parts', ({ request: _dropped, ...document }) => document],
      ['a verdict outside the closed set', document => first(document, { verdict: 'INDETERMINATE' })],
      ['a verdict in another case', document => first(document, { verdict: 'supported' })],
      ['a reason outside the closed set', document => first(document, { reason: 'LOOKS_RIGHT' })],
      ['a request status outside the closed set', document =>
        ({ ...document, request: document.request.map(part => ({ ...part, status: 'PARTLY_ANSWERED' })) })],
      ['a line id that is not text', document => first(document, { evidence: [1] })],
      ['a flag that is not a boolean', document => first(document, { conditionsPreserved: 'true' })],
      ['a binding that is not text', document => ({ ...document, binding: 7 })],
      ['a document serialized as text', document => JSON.stringify(document)],
      ['a list in place of a document', document => [document]],
      ['no document', () => undefined],
      ['null', () => null]
    ])('returns INVALID VERDICT_SCHEMA for %s', (_label, change) => {
      const made = review();
      expect(assess(made, careful(made))).toEqual({ status: 'SUPPORTED' });
      expect(assess(made, change(careful(made)))).toEqual(invalid('VERDICT_SCHEMA'));
    });

    it('publishes a closed schema of identifiers, enumerations and flags', () => {
      const text = { type: 'string' };
      const ids = { type: 'array', items: text };
      expect(SEMANTIC_EVIDENCE_VERDICT_SCHEMA).toMatchObject({
        type: 'object', additionalProperties: false, required: ['binding', 'units', 'request'],
        properties: {
          binding: text,
          units: { type: 'array', items: { type: 'object', additionalProperties: false,
            required: ['unit', 'verdict', 'reason', 'evidence', 'conditions', 'conditionsPreserved'],
            properties: { unit: text, verdict: { type: 'string', enum: [...SEMANTIC_EVIDENCE_VERDICTS] },
              reason: { type: 'string', enum: [...SEMANTIC_EVIDENCE_REASONS] }, evidence: ids, conditions: ids,
              conditionsPreserved: { type: 'boolean' } } } },
          request: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['text', 'status', 'units'],
            properties: { text, status: { type: 'string', enum: ['ANSWERED', 'NOT_ANSWERED', 'CONTEXT'] }, units: ids } } }
        }
      });
      const { properties } = SEMANTIC_EVIDENCE_VERDICT_SCHEMA as unknown as
        { properties: Record<'units' | 'request', { items: { properties: object } }> };
      expect(Object.keys(properties)).toEqual(['binding', 'units', 'request']);
      expect(Object.keys(properties.units.items.properties)).toEqual(['unit', 'verdict', 'reason', 'evidence', 'conditions', 'conditionsPreserved']);
      expect(Object.keys(properties.request.items.properties)).toEqual(['text', 'status', 'units']);
    });
  });

  describe('binding and statement inventory', () => {
    it.each<[string, (binding: string) => string]>([
      ['another review', () => 'd5b2e10c8f3a6b97d5b2e10c8f3a6b97'],
      ['another case', binding => binding.toUpperCase()],
      ['added white space', binding => binding + ' '],
      ['a prefix of it', binding => binding.slice(0, 10)],
      ['the control token', () => TOKEN],
      ['nothing', () => '']
    ])('returns INVALID BINDING_MISMATCH for the binding of %s', (_label, change) => {
      const made = review();
      expect(assess(made, { ...careful(made), binding: change(made.binding) })).toEqual(invalid('BINDING_MISMATCH'));
    });

    it.each<[string, (rows: Row[]) => Row[]]>([
      ['no row', () => []],
      ['a missing first row', rows => rows.slice(1)],
      ['a missing last row', rows => rows.slice(0, -1)],
      ['a repeated row', rows => [...rows, rows[rows.length - 1]]],
      ['a row for a statement that was never offered', rows => [...rows, refuse('u99')]],
      ['rows out of order', rows => [rows[1], rows[0], ...rows.slice(2)]],
      ['a renamed row', rows => rows.map((row, index) => index ? row : { ...row, unit: 'u0' })],
      ['an evidence line named as a statement', rows => rows.map((row, index) => index ? row : { ...row, unit: 'e1' })]
    ])('returns INVALID UNIT_INVENTORY for %s', (_label, change) => {
      const made = review();
      const document = careful(made);
      expect(assess(made, { ...document, units: change(document.units) })).toEqual(invalid('UNIT_INVENTORY'));
    });

    it('returns INVALID UNIT_INVENTORY when the control row or any other row is left out', () => {
      const made = review();
      const document = careful(made);
      for (const unit of made.units) {
        expect(assess(made, { ...document, units: document.units.filter(row => row.unit !== unit.id) })).toEqual(invalid('UNIT_INVENTORY'));
      }
    });
  });

  describe('verdict and reason pairing', () => {
    it.each(CAUSES)('returns INVALID VERDICT_REASON_MISMATCH for SUPPORTED with %s', reason => {
      const made = review();
      const unit = unitOf(made, 'four minutes');
      expect(assess(made, amend(careful(made), unit, { reason }))).toEqual(invalid('VERDICT_REASON_MISMATCH', unit));
    });

    it.each(REFUSALS)('returns INVALID VERDICT_REASON_MISMATCH for %s with ENTAILED, on a statement and on the control', verdict => {
      const made = review();
      const unit = unitOf(made, 'four minutes');
      expect(assess(made, amend(careful(made), unit, { verdict }))).toEqual(invalid('VERDICT_REASON_MISMATCH', unit));
      expect(assess(made, amend(careful(made), made.control, { verdict, reason: 'ENTAILED' })))
        .toEqual(invalid('VERDICT_REASON_MISMATCH', made.control));
    });
  });

  describe('evidence references', () => {
    it('returns INVALID MISSING_EVIDENCE for a supported statement that names no line', () => {
      const made = review();
      const unit = unitOf(made, 'four minutes');
      expect(assess(made, amend(careful(made), unit, { evidence: [] }))).toEqual(invalid('MISSING_EVIDENCE', unit));
      expect(assess(made, amend(careful(made), unit, { evidence: [], conditions: [lineOf(made, 'A reset lasts')] })))
        .toEqual(invalid('MISSING_EVIDENCE', unit));
    });

    it('returns INVALID REFERENCE_LIMIT past eight evidence lines or eight condition lines', () => {
      const facts = Array.from({ length: 10 }, (_, index) => 'Shelf ' + word(index) + ' holds a spare.');
      const made = review({ blocks: [{ block: 1, text: 'The shelves hold the spares.', citations: [1] }],
        passages: [{ source: 1, text: facts.join(' ') }] });
      const [unit] = realUnits(made);
      const ids = made.lines.map(line => line.id);
      const document: Document = { binding: made.binding, request: answered(made),
        units: made.units.map(item => item.id === made.control ? refuse(item.id) : support(item.id, ids.slice(0, 8))) };
      expect(ids).toHaveLength(10);
      expect(assess(made, document)).toEqual({ status: 'SUPPORTED' });
      expect(assess(made, amend(document, unit, { conditions: ids.slice(2, 10) }))).toEqual({ status: 'SUPPORTED' });
      expect(assess(made, amend(document, unit, { evidence: ids.slice(0, 9) }))).toEqual(invalid('REFERENCE_LIMIT', unit));
      expect(assess(made, amend(document, unit, { conditions: ids.slice(0, 9) }))).toEqual(invalid('REFERENCE_LIMIT', unit));
    });

    it('returns INVALID DUPLICATE_REFERENCE for a line listed twice', () => {
      const made = review();
      const unit = unitOf(made, 'four minutes');
      const line = lineOf(made, 'A reset lasts');
      expect(assess(made, amend(careful(made), unit, { evidence: [line, line] }))).toEqual(invalid('DUPLICATE_REFERENCE', unit));
      expect(assess(made, amend(careful(made), unit, { conditions: [line, line] }))).toEqual(invalid('DUPLICATE_REFERENCE', unit));
    });

    // A reviewer can no longer quote text. What it may cite is a line id it was shown.
    it.each<[string, (made: SemanticEvidenceReview) => string]>([
      ['a line id that was never offered', () => 'e999'],
      ['the words of a line in place of its id', made => made.lines[1].text],
      ['words that are in no passage', () => 'The reset takes one minute.'],
      ['a statement id', made => made.units[0].id],
      ['a source number', () => '1'],
      ['a line id in another case', made => lineOf(made, 'A reset lasts').toUpperCase()],
      ['a line id with white space', made => lineOf(made, 'A reset lasts') + ' '],
      ['an empty id', () => ''],
      ['an inherited property name', () => 'constructor']
    ])('returns INVALID UNKNOWN_EVIDENCE for %s', (_label, forged) => {
      const made = review();
      const unit = unitOf(made, 'four minutes');
      const line = lineOf(made, 'A reset lasts');
      expect(assess(made, amend(careful(made), unit, { evidence: [forged(made)] }))).toEqual(invalid('UNKNOWN_EVIDENCE', unit));
      expect(assess(made, amend(careful(made), unit, { evidence: [line, forged(made)] }))).toEqual(invalid('UNKNOWN_EVIDENCE', unit));
      expect(assess(made, amend(careful(made), unit, { conditions: [forged(made)] }))).toEqual(invalid('UNKNOWN_EVIDENCE', unit));
    });

    it('returns INVALID WRONG_CITED_SOURCE for a line of a source the statement\'s block does not cite', () => {
      const made = review();
      const unit = unitOf(made, 'four minutes');
      const own = lineOf(made, 'A reset lasts');
      const foreign = lineOf(made, 'The cover must be closed');
      expect(assess(made, amend(careful(made), unit, { evidence: [foreign] }))).toEqual(invalid('WRONG_CITED_SOURCE', unit));
      expect(assess(made, amend(careful(made), unit, { evidence: [own, foreign] }))).toEqual(invalid('WRONG_CITED_SOURCE', unit));
      expect(assess(made, amend(careful(made), unit, { conditions: [foreign] }))).toEqual(invalid('WRONG_CITED_SOURCE', unit));
      // The same line supports the block that does cite its source.
      expect(assess(made, amend(careful(made), unitOf(made, 'Close the cover'), { evidence: [foreign] }))).toEqual({ status: 'SUPPORTED' });
    });

    it('returns INVALID UNACCOUNTED_CITATION for a citation that no statement of its block relies on', () => {
      const made = review({ blocks: [{ ...BLOCKS[0], citations: [1, 2] }] });
      const document = careful(made);
      const unit = unitOf(made, 'four minutes');
      const own = lineOf(made, 'A reset lasts');
      expect(assess(made, document)).toEqual(invalid('UNACCOUNTED_CITATION'));
      // A line that only restricts a statement is not what the citation attributes.
      expect(assess(made, amend(document, unit, { conditions: [lineOf(made, 'Leave it open')] }))).toEqual(invalid('UNACCOUNTED_CITATION'));
      expect(assess(made, amend(document, unit, { evidence: [own, lineOf(made, 'The cover must be closed')] }))).toEqual({ status: 'SUPPORTED' });
      // Each block accounts for its own citations.
      const shared = review({ blocks: [BLOCKS[0], { ...BLOCKS[1], citations: [2, 1] }] });
      expect(assess(shared, careful(shared))).toEqual(invalid('UNACCOUNTED_CITATION'));
    });

    it('returns INVALID CONDITION_DROPPED when the answer is said to lose a restriction', () => {
      const made = review();
      const unit = unitOf(made, 'Close the cover');
      const restricted = amend(careful(made), unit, { conditions: [lineOf(made, 'Leave it open')] });
      expect(assess(made, restricted)).toEqual({ status: 'SUPPORTED' });
      expect(assess(made, amend(restricted, unit, { conditionsPreserved: false }))).toEqual(invalid('CONDITION_DROPPED', unit));
      expect(assess(made, amend(careful(made), unit, { conditionsPreserved: false }))).toEqual(invalid('CONDITION_DROPPED', unit));
    });
  });

  describe('numerals', () => {
    function numerals(answer: string, evidence: string, change: Partial<ReviewInput> & { context?: string[] } = {}) {
      const { context, ...rest } = change;
      const made = review({ question: 'What does the manual say?', blocks: [{ block: 1, text: answer, citations: [1] }],
        passages: [{ source: 1, text: evidence, ...(context ? { context } : {}) }], ...rest });
      return assess(made, approving(made));
    }
    const mismatch = expect.objectContaining({ status: 'INVALID', reason: 'NUMERIC_MISMATCH' });

    it('returns INVALID NUMERIC_MISMATCH for a digit that is not in the lines cited for the statement', () => {
      const made = review({ blocks: [{ block: 1, text: 'The reset takes 5 minutes. Close the cover.', citations: [1] }],
        passages: [{ source: 1, text: 'A reset lasts 4 minutes. The cover weighs 5 grams and must be closed.' }] });
      const unit = unitOf(made, '5 minutes');
      const document = careful(made, [['5 minutes', 'A reset lasts'], ['Close the cover', 'The cover weighs']]);
      expect(assess(made, document)).toEqual(invalid('NUMERIC_MISMATCH', unit));
      // The digit is stated, but only in a line the reviewer did not cite for this statement.
      expect(assess(made, amend(document, unit, { evidence: [lineOf(made, 'A reset lasts'), lineOf(made, 'The cover weighs')] })))
        .toEqual({ status: 'SUPPORTED' });
      expect(assess(made, amend(document, unit, { conditions: [lineOf(made, 'The cover weighs')] }))).toEqual({ status: 'SUPPORTED' });
    });

    it.each([
      ['The reset takes 5 minutes.', 'A reset lasts 4 minutes.'],
      ['The reset takes 14 minutes.', 'A reset lasts 4 minutes.'],
      ['The reset takes 4 minutes.', 'A reset lasts 40 minutes.'],
      ['Add 2.5 litres.', 'Add 2 to 5 litres.'],
      ['Add 2.5 litres.', 'Add 2.6 litres.'],
      ['Release 7.3.2 changed the valve.', 'Release 7.3.1 changed the valve.'],
      ['Release 7.3 changed the valve.', 'Release 7.3.1 changed the valve.'],
      ['The tank holds 23 litres.', 'The tank holds two or three litres.'],
      ['Use 5000000 bolts.', 'Use 5mm bolts.'],
      ['It costs 1500 credits.', 'It costs 1,50 credits.'],
      ['The reset takes 4 minutes.', 'A reset lasts a few minutes.']
    ])('refuses %j against %j', (answer, evidence) => {
      expect(numerals(answer, evidence)).toEqual(mismatch);
    });

    it.each([
      // Digits written as words.
      ['Wait 4 minutes.', 'Wait four minutes.'],
      ['It has 0 faults.', 'It has zero faults.'],
      ['It needs 15 screws.', 'It needs fifteen screws.'],
      ['It holds 21 sheets.', 'It holds twenty-one sheets.'],
      ['Wait 45 seconds.', 'Wait forty five seconds.'],
      ['It prints 205 pages.', 'It prints two hundred and five pages.'],
      ['The tank holds 3000 litres.', 'The tank holds three thousand litres.'],
      ['It stores 2000000 records.', 'It stores two million records.'],
      // Ordinals, once and twice.
      ['Use slot 3.', 'Use the third slot.'],
      ['Open drawer 12 next.', 'Open the twelfth drawer next.'],
      ['Press the key 1 time.', 'Press the key once.'],
      ['Press the key 2 times.', 'Press the key twice.'],
      // Thousands separators.
      ['It costs 1500 credits.', 'It costs 1,500 credits.'],
      ['It costs 1,500 credits.', 'It costs 1500 credits.'],
      ['It moved 1,250,000 crates.', 'It moved 1250000 crates.'],
      ['It costs 1,500.50 credits.', 'It costs 1500.5 credits.'],
      // k and m suffixes.
      ['It costs 5000 credits.', 'It costs 5k credits.'],
      ['It costs 5k credits.', 'It costs 5,000 credits.'],
      ['It costs 1500 credits.', 'It costs 1.5k credits.'],
      ['It sold 2000000 copies.', 'It sold 2M copies.'],
      ['It sold 2m copies.', 'It sold 2,000,000 copies.'],
      // Decimals and versions.
      ['Add 2.5 litres.', 'Add 2.5 litres.'],
      ['Add 2.5 litres.', 'Add 2.50 litres.'],
      ['Add 8 litres.', 'Add 8.0 litres.'],
      ['Release 7.3.1 changed the valve.', 'Release 7.3.1 changed the valve.'],
      ['Version 1.2 added the valve.', 'Version 1.2.0 added the valve.']
    ])('accepts %j against %j', (answer, evidence) => {
      expect(numerals(answer, evidence)).toEqual({ status: 'SUPPORTED' });
    });

    it('accepts a number stated in the context of a cited passage, and in no other passage\'s context', () => {
      const answer = 'As of release 7.3.1 the valve opens.';
      expect(numerals(answer, 'The valve opens.')).toEqual(mismatch);
      expect(numerals(answer, 'The valve opens.', { context: ['Valves', 'Release 7.3.1'] })).toEqual({ status: 'SUPPORTED' });
      const made = review({ blocks: [{ block: 1, text: answer, citations: [1, 2] }, { block: 2, text: 'The gauge stays shut.', citations: [2] }],
        passages: [{ source: 1, text: 'The valve opens.' }, { source: 2, text: 'The gauge stays shut.', context: ['Release 7.3.1'] }] });
      const valve = unitOf(made, 'the valve opens');
      const document = careful(made, [['the valve opens', 'The valve opens'], ['The gauge stays shut', 'The gauge stays shut']]);
      expect(assess(made, document)).toEqual(invalid('NUMERIC_MISMATCH', valve));
      expect(assess(made, amend(document, valve, { evidence: [lineOf(made, 'The valve opens'), lineOf(made, 'The gauge stays shut')] })))
        .toEqual({ status: 'SUPPORTED' });
    });

    it('accepts a number the asker supplied, in the question or in their stated context', () => {
      const answer = 'Meter 7 resets when the red button is held.';
      const evidence = 'Holding the red button resets a meter.';
      expect(numerals(answer, evidence, { question: 'How do I reset the meter?' })).toEqual(mismatch);
      expect(numerals(answer, evidence, { question: 'How do I reset meter 7?' })).toEqual({ status: 'SUPPORTED' });
      expect(numerals(answer, evidence, { question: 'How do I reset meter seven?' })).toEqual({ status: 'SUPPORTED' });
      expect(numerals(answer, evidence, { question: 'How do I reset the meter?', numericContext: ['workshop 7'] })).toEqual({ status: 'SUPPORTED' });
    });

    it('does not read the marker that numbers a list item as a quantity', () => {
      const evidence = 'Hold the red button. Then close the cover.';
      for (const answer of [
        '1. Hold the red button.\n2. Close the cover.',
        '- 1. Hold the red button.\n- 2. Close the cover.',
        '(1) Hold the red button.\n(2) Close the cover.',
        '1) Hold the red button.\n2) Close the cover.',
        '1. Hold the red button. 2. Close the cover.',
        '**Steps:**\n1. Hold the red button.\n2. Close the cover.'
      ]) expect(numerals(answer, evidence)).toEqual({ status: 'SUPPORTED' });
      // A quantity inside a numbered item is still a quantity.
      expect(numerals('1. Hold the red button 3 times.\n2. Close the cover.', evidence)).toEqual(mismatch);
      expect(numerals('1. Hold the red button.\n2. Close cover 2.', evidence)).toEqual(mismatch);
      // A 2 that follows no 1 numbers nothing.
      expect(numerals('Hold the red button. 2. Close the cover.', evidence)).toEqual(mismatch);
    });

    it('exempts a list marker however the list is formatted', () => {
      const evidence = 'Open the gate. Pull the lever. Close the cover.';
      const shapes: Array<(position: number, text: string) => string> = [
        (n, text) => n + '. ' + text + '.', (n, text) => n + ') ' + text + '.', (n, text) => '(' + n + ') ' + text + '.',
        (n, text) => '- ' + n + '. ' + text + '.', (n, text) => '**' + n + '.** ' + text + '.', (n, text) => '**' + n + '**. ' + text + '.',
        (n, text) => '**' + n + '. ' + text + '**', (n, text) => '### ' + n + '. ' + text, (n, text) => '> ' + n + '. ' + text + '.',
        (n, text) => '**Step ' + n + ':** ' + text + '.', (n, text) => '**Step ' + n + '**: ' + text + '.',
        (n, text) => 'Step ' + n + ': ' + text + '.', (n, text) => 'step ' + n + '. ' + text + '.', (n, text) => '- Step ' + n + ' - ' + text + '.',
        (n, text) => '### Step ' + n + '\n' + text + '.', (n, text) => n + ': ' + text + '.', (n, text) => n + ' - ' + text + '.',
        (n, text) => n + '.) ' + text + '.', (n, text) => n + '.' + text + '.', (n, text) => 'Step ' + n + ' ' + text + '.',
        (n, text) => '**Step ' + n + ' (gate):** ' + text + '.', (n, text) => n + '\uFE0F\u20E3 ' + text + '.',
        (n, text) => String.fromCharCode(0x245F + n) + ' ' + text + '.', (n, text) => String.fromCharCode(0x2775 + n) + ' ' + text + '.'
      ];
      for (const shape of shapes) {
        const steps = ['Open the gate', 'Pull the lever', 'Close the cover'];
        expect([shape(1, 'Open'), numerals(steps.map((text, index) => shape(index + 1, text)).join('\n'), evidence)])
          .toEqual([shape(1, 'Open'), { status: 'SUPPORTED' }]);
        // The same shape out of sequence numbers nothing.
        expect(numerals(shape(1, steps[0]) + '\n' + shape(7, steps[1]), evidence)).toEqual(mismatch);
      }
      // A step label stays with the text it numbers.
      expect(texts('Step 1. Open the gate. Step 2. Pull the lever.')).toEqual(['Step 1. Open the gate.', 'Step 2. Pull the lever.']);
    });

    it('exempts a marker only where it continues a list of the answer', () => {
      expect(numerals('How much ore do you need? 50. Return it to Bob.', 'You need 40 ore. Return it to Bob.')).toEqual(mismatch);
      expect(numerals('How much ore do you need? 40. Return it to Bob.', 'You need 40 ore. Return it to Bob.')).toEqual({ status: 'SUPPORTED' });
      const evidence = 'Open the gate. Pull the lever. Close the cover.';
      expect(numerals('1. Open the gate. 2. Pull the lever. 3. Close the cover.', evidence)).toEqual({ status: 'SUPPORTED' });
      expect(numerals('**Steps:**\n1. Open the gate.\n2. Pull the lever.', evidence)).toEqual({ status: 'SUPPORTED' });
      expect(numerals('1. Open the gate 3 times.\n2. Pull the lever.', evidence)).toEqual(mismatch);
      expect(numerals('1. Open the gate.\n2. Pull lever 2.', evidence)).toEqual(mismatch);
      expect(numerals('2. Open the gate.\n3. Pull the lever.', evidence)).toEqual(mismatch);
      expect(numerals('1. Open the gate.\n3. Pull the lever.', evidence)).toEqual(mismatch);
      // An outer list continues after an inner one, and a second list starts again at 1.
      expect(numerals('1. Open the gate.\n   1. Pull the lever.\n   2. Pull the lever.\n2. Close the cover.', evidence)).toEqual({ status: 'SUPPORTED' });
      expect(numerals('1. Open the gate.\n2. Pull the lever.\n\n1. Close the cover.\n2. Pull the lever.', evidence)).toEqual({ status: 'SUPPORTED' });
      // One list may run through several blocks, whichever statement the control follows.
      const blocks = Array.from({ length: 12 }, (_, index) => ({ block: index + 1, text: (index + 1) + '. Pull the lever.', citations: [1] }));
      expect(numerals('', evidence, { blocks })).toEqual({ status: 'SUPPORTED' });
    });

    it('reads "1:" and "1 -" as markers only in a list of one style', () => {
      for (const [answer, evidence] of [
        ['1. Get keys.\n2: Gold keys needed.', 'Get keys. 5 Gold keys needed.'],
        ['1 - Guard dies', 'Guard dies'], ['Keys needed:\n1: Gold key', 'Keys needed. Gold key'], ['1. Kill it\n2 - Guards remain', 'Kill it. Guards remain'],
        ['1. Go in.\nStep 2 Guards remain', 'Go in. Guards remain'], ['1: Open the gate:\n1. Pull it 3 times.\n2: Close the lid.', 'Open the gate. Pull it. Close the lid.'], ['1: Open the gate\n2 - Close the lid', 'Open the gate. Close the lid.'],
        ['Step #1: Open the gate.\nStep #3: Close the lid.', 'Open the gate. Close the lid.']
      ]) expect([answer, numerals(answer, evidence)]).toEqual([answer, mismatch]);
      for (const answer of [
        '1: Open the gate\n2: Close the lids', '**1 -** Open the gate\n**2 \u2013** Close the lids', '1. Open the gate.\n   1: Close the lid.\n   2: Open the gate.\n2. Close the lid.',
        'Step 1 Open the gate.\nStep 2: Close the lid.', '1. Open the gate.\n2) Close the lid.',
        'Step #1: Open the gate.\nStep #2: Close the lid.', 'Step #1. Open the gate. Step #2. Close the lid. Return to step #1.',
        // Two short items are a list too, whatever is singular or plural in them.
        '1: Open Gate\n2: Close Lids', '1 - Gate\n2 - Lids\n3 - Exit',
        // The outer marker is known to be one only after the inner list, when its 2 follows.
        '1: Open the gate:\n1. Push it.\n2. Pull it.\n2: Close the lid.', '1 - Open the gate:\n1. Push it.\n2. Pull it.\n2 - Close the lid.',
        '1: Open the gate:\n1. Push it.\n2: Close the lid.'
      ]) expect([answer, numerals(answer, 'Open the gate. Close the lid.')]).toEqual([answer, { status: 'SUPPORTED' }]);
    });

    it('exempts a list that runs inside a sentence, and no quantity in brackets', () => {
      const evidence = 'Open the gate. Pull the lever. Close the cover.';
      for (const answer of [
        'Do this: 1) open the gate, 2) pull the lever, and 3) close the cover.', 'Do this: (1) open the gate, (2) pull the lever, and (3) close the cover.',
        'You must 1) open the gate, 2) pull the lever.', 'Do this: 1) Open the gate. 2) Pull the lever.'
      ]) expect([answer, numerals(answer, evidence)]).toEqual([answer, { status: 'SUPPORTED' }]);
      for (const answer of [
        'Do this: 1) open the gate, 3) pull the lever.', 'Do this: 1) open the gate.', 'Open the gates (1) and levers (2) now.', 'Open the gate (1) now.',
        'Open the gate (level 1) and the lever (level 2) now.', '1. Open the gate (1) now.\n2. Pull the lever.', '1. Open the gate, (2) levers too.'
      ]) expect([answer, numerals(answer, evidence)]).toEqual([answer, mismatch]);
    });

    it('exempts a reference to a step that the answer numbers', () => {
      const evidence = 'Open the gate. Pull the lever. Close the cover.';
      const list = '1. Open the gate.\n2. Pull the lever. ';
      expect(numerals(list + 'Return to step 1.', evidence)).toEqual({ status: 'SUPPORTED' });
      expect(numerals(list + 'Repeat steps 1 and 2 until the cover closes.', evidence)).toEqual({ status: 'SUPPORTED' });
      expect(numerals(list + 'Return to step 3.', evidence)).toEqual(mismatch);
      expect(numerals('Open the gate. Return to step 1.', evidence)).toEqual(mismatch);
      // Here "step" is a verb and the number is a quantity.
      expect(numerals(list + 'Then step 2 tiles left.', evidence)).toEqual(mismatch);
      expect(numerals('Step 1 tile left.', evidence)).toEqual(mismatch);
    });

    const reading = (answer: string, evidence: string) => numerals('It says ' + answer + '.', 'It says ' + evidence + '.');
    it.each([
      // A thousands suffix is part of the number.
      ['10k gold', '10 gold'], ['10 gold', '10k gold'], ['10K gold', '10 gold'],
      // A scale word belongs to the digits before it.
      ['1,000 gold', '5 thousand gold'], ['5 million gold', '5 thousand gold'], ['5 gold', '5 thousand gold'], ['5 thousand gold', '5 gold'],
      ['100 gold', '3 hundred gold'], ['1,000,000 gold', '1.5 million gold'], ['5,000 gold', '5 hundred gold'],
      // The number a scale word multiplies is not stated on its own.
      ['2 gold', 'two hundred gold'], ['5 gold', 'five thousand gold'], ['2 gold', 'two hundred fifty gold'], ['25 gold', 'twenty five thousand gold'],
      ['200 gold', 'two hundred thousand gold'],
      // The unit of time is not an ordinal.
      ['2 seconds', 'one second'], ['2 seconds', 'a 30-second duration'], ['2 seconds', 'a 30 second duration'], ['2 seconds', 'a thirty-second duration'],
      ['2 hits', '5 hits per second'], ['2 seconds', 'half a second'], ['2 seconds', '1.5 second'],
      // Versions compare by segment.
      ['patch 1.20', 'patch 1.2'], ['patch 1.2', 'patch 1.20'], ['version 1.10', 'version 1.1'], ['v1.20', 'v1.2'], ['V1.20', 'patch 1.2'],
      ['Update 1.20', 'a wait of 1.2 seconds'], ['hotfix 1.20', '1.2'], ['patch **1.20**', 'patch 1.2'], ['1.20.1', '1.2.1'], ['build 2.10.0', 'build 2.1'],
      // Fractions.
      ['11 hours', '1\u00BD hours'], ['2 hours', '1\u00BD hours'], ['1 hour', '1\u00BD hours'], ['2 cups', '\u00BD cup'], ['1.5 cups', '\u00BD cup'],
      ['1/2 cup', '0.25 cup'], ['2 hours', 'two and a half hours'],
      // Two scaled numbers are two numbers, and never one that runs them together.
      ['20,300 gold', 'between two hundred and three hundred gold'],
      ['500 gold', 'between two hundred and three hundred gold'],
      ['3,000 gold', 'between one thousand and two thousand gold'],
      ['600 gold', 'one hundred, five hundred and one thousand gold'],
      ['500,000 gold', 'two hundred thousand and three hundred thousand gold'],
      ['200 gold', 'two hundred and fifty gold'],
      ['200 gold', 'two hundred and fifty thousand gold'],
      ['50,000 gold', 'two hundred and fifty thousand gold'],
      ['200,000 gold', 'one million two hundred thousand gold'],
      ['150 gold', 'one hundred, fifty and ten gold'],
      // A version word may follow, and a series shares it.
      ['the 1.20 patch', 'patch 1.2'],
      ['patches 1.1 and 1.20', 'patches 1.1 and 1.2'],
      ['from patches 1.1 to 1.20', 'from patches 1.1 to 1.2'],
      ['patches 1.1, 1.20', 'patches 1.1, 1.2'],
      ['patches 1.1/1.20', 'patches 1.1/1.2'],
      ['patches 1.1-1.20', 'patches 1.1-1.2'],
      ['the 1.20 and 1.3 patches', 'the 1.2 and 1.3 patches'],
      ['versions 1.19.4 and 1.20', 'versions 1.19.4 and 1.2'],
      ['version v 1.20', 'version 1.2'],
      // A range shares its scale only from a smaller first number, and a spaced dash is a label.
      ['5k gold', 'Level 5 - 10k gold'],
      ['20,000 gold', '20-10k gold'],
      ['10,000 gold', '10 to 5 thousand gold'],
      ['5,000 gold', 'five and ten thousand gold'],
      // The unit of time may end its phrase.
      ['2 seconds', 'a second'],
      ['2 seconds', 'each second'],
      ['2 damage', '5 damage a second'],
      ['2 seconds', 'one full second'],
      ['2 charges', 'a 30 second cooldown'],
      // Fraction words, percentages and written fractions.
      ['34%', 'a third'],
      ['3 health', 'a third of its health'],
      ['2 health', 'two thirds of its health'],
      ['2 cups', '1/2 cup'],
      ['1 cup', '1/2 cup'],
      ['2 cups', '1-1/2 cups'],
      ['1 chance', '100% chance'],
      ['2 damage', '200% damage'],
      // Digits with scale words and a tail.
      ['7,000 gold', '5 thousand 2 hundred gold'],
      ['5,300 gold', '5 thousand 2 hundred gold'],
      ['5 thousand 3 hundred gold', '5,200 gold'],
      ['8,000 gold', '5 thousand and 3 thousand gold'],
      // A series shares its version mark. A word may start the next phrase after it.
      ['patches 1.1 and 1.20 are old', 'patches 1.1 and 1.2 are old'],
      ['patches 1.1, 1.20 and 1.3', 'patches 1.1, 1.2 and 1.3'],
      ['v 1.20', 'v1.2'], ['v. 1.20', 'v. 1.2'], ['ver 1.20', 'ver 1.2'], ['ver. 1.20', 'ver. 1.2'], ['the 1.20 ver', 'the 1.2 ver'],
      // A percentage is a share, and an amount with a unit is none.
      ['30% more', '0.3 seconds'], ['30% more', '0.3s'], ['30% more', '0.3m'], ['30% more', '3/10 kills'], ['50% more', 'half an hour'], ['25% more', '1/4 cup'],
      ['50% more', '0.5% more'], ['30% more', 'patch 0.3'], ['0.5 seconds', '50% health'],
      // "Between" needs its "and".
      ['215 gold', 'between two hundred and fifteen gold'],
      ['201,000 gold', 'between two hundred and one thousand gold'],
      ['1,200 gold', 'between one thousand and two hundred gold'],
      // The unit of time after a number, "each", "of" or "within".
      ['2 damage', '5% damage a second'], ['2 damage', '20 damage and 5 healing a second'], ['2 keys', 'one hit each second'],
      ['2 keys', 'a fraction of a second'], ['2 keys', 'within a second'], ['2 seconds', 'one hit, then wait a second'],
      // An amount written as a fraction.
      ['5 cups', '1/5 cup'], ['2 hours', '1/2 hour'], ['2 hours', '1-1/2 hours'], ['4 inches', '3/4 inches'], ['7 seconds', '8/10 seconds'],
      // Only a rising list that "or" closes shares its scale.
      ['10,000 gold', 'level 10, 2 or 3 thousand gold'], ['5,000 gold', 'level 5, or 10 thousand gold'], ['1,000 gold', 'wave 1, 5 to 10 thousand gold'],
      // A plural word marks the whole series, whatever follows it.
      ['patches 1.1 and 1.20 added it', 'patches 1.1 and 1.2 added it'], ['patches 1.1-1.20 changed it', 'patches 1.1-1.2 changed it'],
      ['versions 1.1 to 1.20 work', 'versions 1.1 to 1.2 work'], ['patches 1.1, 1.20 and 1.3 changed it', 'patches 1.1, 1.2 and 1.3 changed it'],
      ['updates 1.1 and 1.20', 'updates 1.1 and 1.2'], ['the 1.10, 1.2 and 1.3 patches', 'the 1.1, 1.2 and 1.3 patches'],
      // "2 full seconds" are no second one, and a percentage in words is one number.
      ['2 full seconds', 'wait a second'], ['2 more seconds', 'one hit, then a second'],
      ['100% damage', 'one hundred and fifty percent damage'], ['100%', 'a hundred and ten percent'],
      ['2 keys', 'one hundred damage a second'], ['2 seconds', 'one guard calls a second'],
      // An amount in percent is no share of one half.
      ['50% more damage', 'half a percent more damage'], ['25% more damage', 'a quarter of a percent'],
      ['50% more damage', 'half a percentage point more damage'], ['30% more damage', '0.3 percentage points more damage'],
      // A fraction in lowest terms before a weight or a length.
      ['4 kg', '3/4 kg'], ['8 oz', '3/8 oz'], ['3 litres', '1/3 litre'], ['8 cups', '6/8 cup']
    ])('refuses the figure %j against %j', (answer, evidence) => {
      expect(reading(answer, evidence)).toEqual(mismatch);
    });

    it.each([
      ['10,000 gold', '10k gold'], ['10k gold', '10,000 gold'], ['10K gold', 'ten thousand gold'],
      ['5m', '5 metres'], ['5m', '5 million'], ['5 metres', '5m'], ['5 million', '5m'], ['5,000,000', '5m'],
      ['10,000 to 20,000 gold', '10-20k gold'], ['10k-20k gold', '10-20k gold'], ['10-20k gold', '10,000 to 20,000 gold'],
      ['5,000 to 10,000 gold', '5 to 10 thousand gold'],
      ['5,000 gold', '5 thousand gold'], ['5 thousand gold', '5,000 gold'], ['5 thousand gold', '5k gold'], ['5 thousand gold', 'five thousand gold'],
      ['1.5 million', '1,500,000'], ['1,500,000', '1.5 million'], ['2.3 million', '2,300,000'], ['3 hundred', '300'], ['300', '3 hundred'],
      ['5 hundred thousand', '500,000'],
      ['200 gold', 'two hundred gold'], ['250 gold', 'two hundred fifty gold'], ['1,200 gold', 'one thousand two hundred gold'], ['100 gold', 'a hundred gold'],
      ['500,000 gold', 'half a million gold'], ['2.5 hours', 'two and a half hours'], ['2,500,000', 'two and a half million'],
      ['1 second', 'one second'], ['30 seconds', 'a 30-second duration'], ['boss 2', 'the second boss'], ['2 turns', 'every second turn'],
      ['Patch 1.10.0', 'Patch 1.10'], ['patch 1.20', 'patch 1.20.0'], ['version 1.0', 'version 1'], ['version 1', 'version 1.0'],
      ['v1.20', 'patch 1.20'], ['patch 1.20', '1.20'], ['1.20', 'patch 1.20'], ['1.2', 'version 1.2.0'], ['1.20', 'version 1.20.0'],
      ['1.50 seconds', '1.5 seconds'], ['1.5 seconds', '1.50 seconds'], ['release 1.5 seconds later', 'one and a half seconds later'],
      ['1.5 hours', '1\u00BD hours'], ['1\u00BD hours', '1.5 hours'], ['1 \u00BD hours', '1.5 hours'], ['1 1/2 hours', '1.5 hours'], ['1.5 hours', '1 1/2 hours'],
      ['2 and a half hours', '2.5 hours'], ['2.5 hours', '2 and a half hours'],
      ['0.5 cups', '\u00BD cup'], ['\u00BD cup', '0.5 cups'], ['1/2 cup', '0.5 cups'], ['0.5 cups', '1/2 cup'], ['1/2 cup', 'half a cup'],
      ['\u00BC cup', 'a quarter cup'], ['3/4 cup', 'three quarters of a cup'], ['2/3 cup', 'two-thirds of a cup'],
      ['0.33 cups', '\u2153 cup'], ['0.333 cups', '1/3 cup'], ['0.67 cups', '\u2154 cup'], ['0.17 cups', '\u2159 cup'],
      // "a/b" may be a pair of numbers, and a date is no fraction.
      ['7 attack and 9 health', '7/9'], ['7/9', '7 attack and 9 health'], ['2 of 12', 'on 1/2/2024 and 12'], ['1/2/2024', '1/2/2024'],
      // A sign is the reviewer's to judge.
      ['-5 armor', '+5 armor'],
      // Two scaled numbers are two numbers, and one number still composes.
      ['200 to 300 gold', 'between two hundred and three hundred gold'],
      ['1,000 to 2,000 gold', 'between one thousand and two thousand gold'],
      ['100, 500 and 1,000 gold', 'one hundred, five hundred and one thousand gold'],
      ['500 to 1,000 gold', 'between five hundred and one thousand gold'],
      ['200,000 and 300,000', 'two hundred thousand and three hundred thousand'],
      ['200 or 300', 'two hundred or three hundred'],
      ['200,000', 'two hundred thousand'],
      ['1,200,000', 'one million two hundred thousand'],
      ['250', 'two hundred and fifty'],
      ['250,000', 'two hundred and fifty thousand'],
      ['1,250,000', 'one million, two hundred and fifty thousand'],
      ['3,456', 'three thousand four hundred and fifty-six'],
      ['21', 'twenty-first'],
      // Versions.
      ['the 1.20 patch', 'patch 1.20'],
      ['patches 1.1 and 1.20', 'patches 1.1 and 1.20'],
      ['GTA V 2.50 seconds', 'GTA V 2.5 seconds'],
      ['update 1.50 seconds', '1.5 seconds'],
      ['release 1.50% more', '1.5% more'],
      // A shared scale.
      ['10,000 gold', '10\u201320k gold'],
      ['5,000 to 10,000 gold', 'between 5 and 10 thousand gold'],
      ['between 1 and 2 million', '1,000,000 to 2,000,000'],
      ['5,000 to 10,000 gold', 'five to ten thousand gold'],
      ['5,000 to 10,000 gold', 'between five and ten thousand gold'],
      ['200 or 300 gold', 'two or three hundred gold'],
      ['200 or 300 gold', '2 or 3 hundred gold'],
      ['200,000 to 300,000', 'between two hundred and three hundred thousand'],
      // An ordinal second.
      ['boss 2', 'a second boss'],
      ['phase 2', 'the second'],
      ['step 2', 'a mage second'],
      // Fraction words, percentages and written fractions.
      ['1/3 of its health', 'a third of its health'],
      ['33% of it', 'one-third of it'],
      ['0.33', 'one third'],
      ['1/5', 'a fifth'],
      ['3/5', 'three fifths'],
      ['50% of your health', 'half your health'],
      ['1/2 of it', '50% of it'],
      ['0.5', 'fifty percent'],
      ['75%', 'three quarters'],
      ['boss 3', 'a third boss'],
      ['1.5 hours', 'an hour and a half'],
      ['1 hour and a half', '1.5 hours'],
      ['2.5 hours', 'two hours and a half'],
      ['1.75', 'one and three quarters'],
      ['1.5 cups', '1-1/2 cups'],
      ['1-1/2 cups', '1.5 cups'],
      ['10 and 30', '10-20/30'],
      ['100.5', 'one hundred and a half'],
      // Digits with scale words and a tail.
      ['5,200', '5 thousand 2 hundred'],
      ['5 thousand 2 hundred', '5,200'],
      ['5,200', '5 thousand two hundred'],
      ['550', '5 hundred and fifty'],
      ['5 hundred and fifty', '550'],
      ['1,200,000', '1 million 200 thousand'],
      ['5,000 and 200', '5 thousand and 2 hundred'],
      // A fraction word may start its number after any punctuation.
      ['0.5 damage', 'if blocked, half the damage lands'], ['50% damage', 'if blocked, half the damage lands'], ['1/2 damage', 'blocked: half damage'],
      ['0.5 damage', 'damage taken (half)'], ['0.5 damage', '"half" damage'], ['0.5 damage', '| Block | half |'],
      ['0.25 of it', 'cost: quarter price'], ['500,000 gold', 'reward: half a million gold'], ['500,000 gold', '(half a million gold)'],
      ['0.5 hours', 'duration: half an hour'], ['0.33 of it', 'blocked, thirds are lost'],
      // A version marks no amount beside it.
      ['in patch 1.2, 2.5 damage is dealt', 'in patch 1.2, it deals 2.50 damage'],
      ['after update 3, 2.5 gold drops', 'update 3 made it 2.50 gold'],
      ['in patch 4, 1.10 damage per tick', 'patch 4: 1.1 damage per tick'],
      ['in patch 1.1, 2.5x damage', '2.50x damage in patch 1.1'],
      ['update 3 or 2.50 gold', 'update 3 or 2.5 gold'],
      ['patch 1.1 and 2.50 damage', 'patch 1.1 and 2.5 damage'],
      ['in patch 1.1, 2.50 and 3.50 damage', 'in patch 1.1, 2.5 and 3.5 damage'],
      ['in patch 1.2, 2.50', '2.5 damage since patch 1.2'],
      ['v 2.50 seconds', '2.5 seconds'], ['1 v 1 for 2.50 gold', '1 v 1 for 2.5 gold'], ['v 1.20', 'patch 1.20'],
      // "A second" may be another one.
      ['2 guards', 'one guard, then a second'], ['2 keys', 'one key is in the chest and the boss drops a second'],
      ['2 slots', 'equip one ring and a second'], ['2 keys', 'buy one, get a second (free)'], ['the 2nd', 'a second'],
      // The values of two ranks.
      ['8 to 10 seconds', '8/10 seconds'], ['0.8 seconds', '8/10 seconds'], ['10 minutes', 'a 5/10 minute timer'],
      ['3 seconds, then 4 seconds', 'stuns for 3/4 seconds'], ['0.75 seconds', 'stuns for 3/4 seconds'], ['1 or 2 hours', '1/2 hours'], ['10 metres', '8/10 metres'],
      // Shares.
      ['20% chance', '1/5 chance'], ['50% of the damage', '0.5 times the damage'], ['33% less health', '1/3 less health'],
      ['10% bonus damage', '0.1 bonus damage'], ['50% of a cup', 'half a cup'], ['0.5 hours', '50% of an hour'],
      // "Between" with a number of several parts.
      ['200 and 15 gold', 'between two hundred and fifteen gold'],
      ['250 to 300 gold', 'between two hundred and fifty and three hundred gold'],
      ['250 and 300 gold', 'between two hundred and fifty gold and three hundred gold'],
      ['1,250 to 2,000 gold', 'between one thousand two hundred and fifty and two thousand gold'],
      ['100 to 1,050 gold', 'between one hundred and one thousand and fifty gold'],
      // A scale shared by a list.
      ['2,000, 3,000 or 4,000 gold', '2, 3 or 4 thousand gold'], ['2, 3 or 4 thousand gold', '2,000, 3,000 or 4,000 gold'],
      ['2,000, 3,000 or 4,000 gold', 'two, three, or four thousand gold'],
      // A singular version word marks only its own numeral, and a closed series ends.
      ['in patch 1.2, 2.5/3.5 damage', 'in patch 1.2, 2.50/3.50 damage'],
      ['in patch 1.2, 2.5, 3.5 and 4.5 damage', 'in patch 1.2, 2.50, 3.50 and 4.50 damage'],
      ['in patch 1.2, 1.5, 2 and 2.5 seconds', 'in patch 1.2, 1.50, 2.00 and 2.50 seconds'],
      ['in patch 1.2, 2.50/3.50/4.50 damage', 'in patch 1.2, 2.5/3.5/4.5 damage'],
      ['damage was raised in patch 1.1 to 2.50', 'damage was raised in patch 1.1 to 2.5'],
      ['in patch 1.2, 2.5, up from 2', 'in patch 1.2, 2.50, up from 2'], ['in 1.19.4, 2.50/3.50 damage', 'in 1.19.4, 2.5/3.5 damage'],
      ['in patches 1.1 and 1.2, 2.50 damage', 'in patches 1.1 and 1.2, 2.5 damage'],
      ['patches 1.1 and 1.2 - 2.50 damage', 'patches 1.1 and 1.2 - 2.5 damage'],
      ['raised in patches 1.1 and 1.2 to 2.50 damage', 'raised in patches 1.1 and 1.2 to 2.5 damage'],
      ['in the 1.1 and 1.2 patches 8/2.50/3.50 damage', 'in the 1.1 and 1.2 patches 8/2.5/3.5 damage'],
      ['patches 7 and 2.50 gold', 'patches 7 and 2.5 gold'], ['it builds 1.5 to 2.50 rage', 'it builds 1.5 to 2.5 rage'],
      ['gta v 2.50 damage', 'gta v 2.5 damage'], ['team A v 2.50 armour boss', 'team A v 2.5 armour boss'],
      // The values of two ranks, also with a weight.
      ['25 g', '25/50 g'], ['50 g', '25/50g'], ['10 kg', '8/10 kg'], ['10 lb', '5/10 lb'], ['8 oz', '6/8 oz'], ['8 metres', '6/8 metres'],
      ['0.75 kg', '3/4 kg'],
      // "To" and "or" separate, so the "and" belongs to the number.
      ['250 to 300 gold', 'between two hundred and fifty to three hundred gold'],
      ['250 or 300 gold', 'between two hundred and fifty or three hundred gold'], ['250 to 300 gold', 'between two hundred and fifty-300 gold'],
      ['950 to 1,000 gold', 'between nine hundred and fifty to a thousand gold'],
      // The word "one" introduces a second thing, and no rate.
      ['2 guards', 'one guard calls a second'], ['2 guards', 'kill one guard to lure a second'], ['2 phases', 'phase one leads into a second'],
      ['2 keys', 'trade one key for a second'], ['2 levers', 'a lever is in the hall and another in a second'],
      // "A second" after a preposition may be a second thing, so it is left to the review.
      ['There are 2 rooms', 'The key is in a second, smaller room'], ['There are 2 waves', 'After a second, stronger wave the gate opens'],
      ['There are 2 keys', 'Take the first key, then look for a second.'], ['2 rings', 'Equip a ring and keep a slot free for a second.'],
      // A percentage above one hundred, written in words.
      ['150% damage', 'one hundred and fifty percent damage'], ['125% damage', 'one hundred twenty-five percent damage'],
      ['250% damage', 'two hundred and fifty per cent damage'], ['110%', 'a hundred and ten percent'],
      ['0.5% more', 'half a percent more'], ['4 percent', '3/4 percent'], ['33% more damage', 'a third more damage']
    ])('accepts the figure %j against %j', (answer, evidence) => {
      expect(reading(answer, evidence)).toEqual({ status: 'SUPPORTED' });
    });

    it.each([
      ['full-width', 'The reset takes \uFF15 minutes.'],
      ['Arabic-Indic', 'The reset takes \u0665 minutes.'],
      ['Devanagari', 'The reset takes \u096B minutes.'],
      ['mathematical bold', 'The reset takes \u{1D7D3} minutes.']
    ])('refuses a number the answer writes with %s digits when the cited lines state another', (_label, answer) => {
      expect(numerals(answer, 'A reset lasts 4 minutes.')).toEqual(mismatch);
      expect(numerals(answer, 'A reset lasts 5 minutes.')).toEqual({ status: 'SUPPORTED' });
    });

    it.each(['\uFF14', '\u0664', '\u096A', '\u{1D7D2}'])('reads the number %j in the evidence as 4', digit => {
      expect(numerals('The reset takes 4 minutes.', 'A reset lasts ' + digit + ' minutes.')).toEqual({ status: 'SUPPORTED' });
      expect(numerals('The reset takes 5 minutes.', 'A reset lasts ' + digit + ' minutes.')).toEqual(mismatch);
    });

    it('reads a fraction written without a leading zero as that fraction and never as the whole number', () => {
      expect(numerals('Add .5 litres.', 'Add 5 litres.')).toEqual(mismatch);
      expect(numerals('Add 5 litres.', 'Add .5 litres.')).toEqual(mismatch);
      expect(numerals('Add .5 litres.', 'Add 0.5 litres.')).toEqual({ status: 'SUPPORTED' });
      expect(numerals('Add 0.5 litres.', 'Add .5 litres.')).toEqual({ status: 'SUPPORTED' });
      expect(numerals('Add .50 litres.', 'Add 0.5 litres.')).toEqual({ status: 'SUPPORTED' });
      // A point that ends a sentence or an ellipsis is not a decimal point.
      expect(numerals('Wait...5 minutes pass.', 'Wait until 5 minutes pass.')).toEqual({ status: 'SUPPORTED' });
      expect(numerals('Use release v.5 here.', 'Release 5 is in use here.')).toEqual({ status: 'SUPPORTED' });
    });

    // A count in words can follow from a list or from another word for it. That is meaning, and the reviewer's
    // to decide. This check holds an answer only to the figures it writes in digits.
    it('holds an answer to the figures it writes in digits and leaves a number written in words to the reviewer', () => {
      const listed = 'The spawners summon these mobs: the Breeze, the Bogged and the Stray.';
      expect(numerals('The spawners summon three kinds of mob.', listed)).toEqual({ status: 'SUPPORTED' });
      expect(numerals('The spawners summon 3 kinds of mob.', listed)).toEqual(mismatch);
      expect(numerals('The spawners summon three kinds of mob.', 'The spawners call up a trio of enemies.')).toEqual({ status: 'SUPPORTED' });
      expect(numerals('There are two ways to reset it.', 'Hold the red button, or pull the lever.')).toEqual({ status: 'SUPPORTED' });
      // The limit of this check: an approved statement with a wrong number in words is not refused here.
      expect(numerals('The reset takes five minutes.', 'A reset lasts 4 minutes.')).toEqual({ status: 'SUPPORTED' });
      expect(numerals('The reset takes 5 minutes.', 'A reset lasts 4 minutes.')).toEqual(mismatch);
    });

    describe('a numeral inside a name', () => {
      const names = { names: ['Harbor Line 2', 'HL2'] };

      it('is not a quantity where the answer writes the name', () => {
        const evidence = 'Every lantern starts with 3 wicks.';
        expect(numerals('In Harbor Line 2 every lantern starts with 3 wicks.', evidence)).toEqual(mismatch);
        expect(numerals('In Harbor Line 2 every lantern starts with 3 wicks.', evidence, names)).toEqual({ status: 'SUPPORTED' });
        expect(numerals('In harbor  line-2 every lantern starts with 3 wicks.', evidence, names)).toEqual({ status: 'SUPPORTED' });
        expect(numerals('In HL2 every lantern starts with 3 wicks.', evidence, names)).toEqual({ status: 'SUPPORTED' });
      });

      it('does not count as stated where the evidence, its context or the question writes the name', () => {
        const answer = 'Every lantern starts with 2 wicks.';
        const evidence = 'In Harbor Line 2 every lantern starts with 3 wicks.';
        // Without the name the title's numeral would support the altered quantity.
        expect(numerals(answer, evidence)).toEqual({ status: 'SUPPORTED' });
        expect(numerals(answer, evidence, names)).toEqual(mismatch);
        expect(numerals(answer, 'Every lantern starts with 3 wicks.', { ...names, context: ['Harbor Line 2 handbook', 'HL2 lanterns'] }))
          .toEqual(mismatch);
        expect(numerals(answer, 'Every lantern starts with 3 wicks.', { ...names, question: 'How many wicks does a lantern have in Harbor Line 2?' }))
          .toEqual(mismatch);
        // The same numeral outside the name is still stated.
        expect(numerals(answer, 'In Harbor Line 2 every lantern starts with 2 wicks.', names)).toEqual({ status: 'SUPPORTED' });
        expect(numerals(answer, 'Every lantern starts with 3 wicks.', { ...names, question: 'Does a lantern have 2 wicks in Harbor Line 2?' }))
          .toEqual({ status: 'SUPPORTED' });
      });

      it('covers the whole name only, with the longest name first', () => {
        const evidence = 'Every lantern starts with 3 wicks.';
        // Part of another word or of a longer number is not the name.
        expect(numerals('In Harbor Line 25 every lantern starts with 3 wicks.', evidence, names)).toEqual(mismatch);
        expect(numerals('In XHL2 every lantern starts with 3 wicks.', evidence, names)).toEqual(mismatch);
        expect(numerals('In Harbor Line 2 every lantern starts with 3 wicks.', evidence, { names: ['Harbor Line', 'Harbor Line 2'] }))
          .toEqual({ status: 'SUPPORTED' });
        // A name without a letter or digit names nothing.
        expect(numerals('Every lantern starts with 3 wicks - 2 spare.', evidence, { names: ['-', ' '] })).toEqual(mismatch);
      });

      it.each(["'", '\u2018', '\u2019', '\u02BC'])('is recognised when the text writes the apostrophe as %j', written => {
        const evidence = 'Every lantern starts with 2 wicks.';
        for (const given of ["'", '\u2019']) {
          const named = { names: ['Keeper' + given + 's Line 3'] };
          const title = 'In Keeper' + written + 's Line 3 ';
          expect(numerals(title + 'every lantern starts with 2 wicks.', evidence, named)).toEqual({ status: 'SUPPORTED' });
          expect(numerals('Every lantern starts with 3 wicks.', title + 'every lantern starts with two wicks.', named)).toEqual(mismatch);
        }
      });

      it('refuses a review whose control token already appears in a name', () => {
        const made = review();
        const token = made.units.find(unit => unit.id === made.control)!.text.split(' ')[1];
        expect(create({ names: ['Harbor ' + token] })).toBeUndefined();
      });
    });
  });

  describe('request partition', () => {
    const part = (text: string, status: Part['status'], units: string[] = []): Part => ({ text, status, units });

    it('accepts parts that reproduce every word in order, whatever their case and punctuation', () => {
      const made = review();
      const document = careful(made);
      const units = realUnits(made);
      for (const request of [
        [part('HOW DO I RESET THE METER', 'ANSWERED', units), part('...and, how long does it take', 'ANSWERED', units)],
        [part('how do i reset the meter and how long does it take', 'ANSWERED', units)],
        [part('How do I', 'CONTEXT'), part('reset the meter', 'ANSWERED', units), part('and', 'CONTEXT'),
          part('how long -- does it take?!', 'ANSWERED', [units[1]])],
        [part('\uFF28\uFF4F\uFF57 do I reset the meter', 'ANSWERED', units), part('and how long does it take', 'ANSWERED', units)]
      ]) expect(assess(made, { ...document, request })).toEqual({ status: 'SUPPORTED' });
    });

    it.each<[string, string[]]>([
      ['a dropped word', ['How do I reset the meter', 'how long does it take']],
      ['a changed word', ['How can I reset the meter', 'and how long does it take']],
      ['an added word', ['How do I quickly reset the meter', 'and how long does it take']],
      ['parts out of order', ['and how long does it take', 'How do I reset the meter']],
      ['a repeated part', ['How do I reset the meter', 'How do I reset the meter', 'and how long does it take']],
      ['an unfinished question', ['How do I reset the meter']],
      ['words after the end of the question', ['How do I reset the meter and how long does it take', 'today']],
      ['a part without a word', ['How do I reset the meter', '...', 'and how long does it take']],
      ['an empty part', ['How do I reset the meter and how long does it take', '']],
      ['joined words', ['Howdo I reset the meter and how long does it take']]
    ])('returns INVALID REQUEST_PARTITION for %s', (_label, parts) => {
      const made = review();
      expect(assess(made, { ...careful(made), request: parts.map(text => part(text, 'ANSWERED', realUnits(made))) }))
        .toEqual(invalid('REQUEST_PARTITION'));
    });

    it('returns INVALID REQUEST_PARTITION for no part and for more than 16 parts', () => {
      const asked = 'Which of the red valves on the left side of the old boiler should I close before the reset'.split(' ');
      const made = review({ question: asked.join(' ') + '?' });
      const document = careful(made);
      const parts = (count: number) => [...asked.slice(0, count - 1), asked.slice(count - 1).join(' ')]
        .map(text => part(text, 'ANSWERED', realUnits(made)));
      expect(asked.length).toBeGreaterThan(SEMANTIC_EVIDENCE_LIMITS.requestParts);
      expect(assess(made, { ...document, request: [] })).toEqual(invalid('REQUEST_PARTITION'));
      expect(assess(made, { ...document, request: parts(SEMANTIC_EVIDENCE_LIMITS.requestParts) })).toEqual({ status: 'SUPPORTED' });
      expect(assess(made, { ...document, request: parts(SEMANTIC_EVIDENCE_LIMITS.requestParts + 1) })).toEqual(invalid('REQUEST_PARTITION'));
    });

    it('returns INVALID NO_REQUEST when every part is context', () => {
      const made = review();
      expect(assess(made, { ...careful(made), request: [part(QUESTION, 'CONTEXT')] })).toEqual(invalid('NO_REQUEST'));
      expect(assess(made, { ...careful(made), request: [part('How do I reset the meter', 'CONTEXT'),
        part('and how long does it take', 'CONTEXT')] })).toEqual(invalid('NO_REQUEST'));
    });

    it('returns INVALID REQUEST_UNIT for a context part that lists a statement', () => {
      const made = review();
      const [first, ...rest] = realUnits(made);
      const document = careful(made);
      const request = (units: string[]) => [part('How do I reset the meter', 'ANSWERED', [first, ...rest]),
        part('and how long does it take', 'CONTEXT', units)];
      for (const units of [[first], rest, ['u99'], [made.control]]) {
        expect(assess(made, { ...document, request: request(units) })).toEqual(invalid('REQUEST_UNIT'));
      }
      // Whether the context label itself is right stays the reviewer's judgment.
      expect(assess(made, { ...document, request: request([]) })).toEqual({ status: 'SUPPORTED' });
      expect(assess(made, { ...document, request: [part(QUESTION, 'CONTEXT', [first])] })).toEqual(invalid('REQUEST_UNIT'));
    });

    it('returns INVALID REQUEST_UNIT for an answered part without a statement that was offered', () => {
      const made = review();
      const document = careful(made);
      for (const units of [[], ['u99'], [made.lines[0].id], [...realUnits(made), ''], [made.control]]) {
        expect(assess(made, { ...document, request: [part(QUESTION, 'ANSWERED', units)] })).toEqual(invalid('REQUEST_UNIT'));
      }
    });
  });

  describe('request scope', () => {
    it('returns INVALID UNREQUESTED_CONTENT for a statement that serves no part, only when request scope is required', () => {
      const scoped = review({ requireRequestScope: true });
      const stray = unitOf(scoped, 'Close the cover');
      const serving = realUnits(scoped).filter(unit => unit !== stray);
      const document = { ...careful(scoped), request: [{ text: QUESTION, status: 'ANSWERED' as const, units: serving }] };
      expect(assess(scoped, document)).toEqual(invalid('UNREQUESTED_CONTENT', stray));
      expect(assess(review({ requireRequestScope: false }), document)).toEqual({ status: 'SUPPORTED' });
      expect(assess(review(), document)).toEqual({ status: 'SUPPORTED' });
      // A context part may list no statement, so it cannot account for the stray one.
      expect(assess(scoped, { ...document, request: [
        { text: 'How do I reset the meter', status: 'ANSWERED', units: serving },
        { text: 'and how long does it take', status: 'CONTEXT', units: [stray] }
      ] })).toEqual(invalid('REQUEST_UNIT'));
      // Statements may serve different parts, and one statement may serve several.
      expect(assess(scoped, { ...document, request: [
        { text: 'How do I reset the meter', status: 'ANSWERED', units: [serving[0], stray] },
        { text: 'and how long does it take', status: 'ANSWERED', units: [serving[1], stray] }
      ] })).toEqual({ status: 'SUPPORTED' });
    });
  });
});
