import { createHash } from 'node:crypto';
import { describe, expect, it } from '@jest/globals';
import { SEMANTIC_CONTROL_TEMPLATES, semanticContrastLine, semanticControl, semanticDecoyPage } from '../src/shared/evidence/semanticControls.js';
import { SEMANTIC_DENIAL_PREFIX, SEMANTIC_EVIDENCE_INSTRUCTIONS, SEMANTIC_EVIDENCE_LIMITS, SEMANTIC_EVIDENCE_VERDICTS, SEMANTIC_EVIDENCE_VERDICT_SCHEMA, assessSemanticEvidenceVerdict,
  createSemanticEvidenceReview, semanticAnswerUnits, semanticEvidenceReviewData } from '../src/shared/evidence/semanticEvidence.js';
import type { SemanticEvidenceReview, SemanticEvidenceVerdictDocument } from '../src/shared/evidence/semanticEvidence.js';
import { SEMANTIC_INVENTORY_LIMITS, createSemanticInventory } from '../src/shared/evidence/semanticReading.js';
import type { SemanticEvidenceInventory, SemanticEvidencePassage, SemanticEvidenceSource, SemanticRequest,
  SemanticSourceScope } from '../src/shared/evidence/semanticReading.js';
import { segmentSemanticText } from '../src/shared/evidence/semanticText.js';

/**
 * A workshop manual stands in for any domain. The contract knows nothing about
 * the subject of a question, an answer or the evidence, so nothing here does.
 */
type Input = Parameters<typeof createSemanticEvidenceReview>[0];
type Document = SemanticEvidenceVerdictDocument;
type Row = Document['units'][number];
/** A review with its evidence, and with what the earlier reading found in it. */
type ReviewChange = Partial<Omit<Input, 'inventory' | 'reading'>> & {
  passages?: SemanticEvidencePassage[]; sources?: SemanticEvidenceSource[]; excluded?: Array<{ source: number; scope: SemanticSourceScope }>;
  telling?: Array<{ source: number; lines: string[] }>;
  requests?: (inventory: SemanticEvidenceInventory) => SemanticRequest[];
};

const BINDING = 'c4a1f09b7e2d5a86c4a1f09b7e2d5a86';
const INVENTED = semanticControl(BINDING, SEMANTIC_CONTROL_TEMPLATES.statements, [])!.name;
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
/** Unless a test says otherwise, the reading ties every line to the whole question and finds no restriction. */
function create(change: ReviewChange = {}): SemanticEvidenceReview | undefined {
  const { passages = PASSAGES, sources, excluded = [], telling = [], requests, ...rest } = change;
  const inventory = createSemanticInventory(passages, sources);
  if (!inventory) return undefined;
  const question = rest.question ?? QUESTION;
  return createSemanticEvidenceReview({ binding: BINDING, blocks: BLOCKS, ...rest, question, inventory, reading: { status: 'STATED', excluded, telling, otherSubjectLines: [],
    requests: requests?.(inventory) ?? [{ id: 'r1', asks: question.trim(), lines: inventory.lines.map(line => line.id), limits: [] }] } });
}
function review(change: ReviewChange = {}): SemanticEvidenceReview {
  const made = create(change);
  if (!made) throw new Error('The fixture review was refused.');
  return made;
}
function unitOf(made: SemanticEvidenceReview, says: string): string {
  const found = semanticAnswerUnits(made).filter(unit => unit.text.includes(says));
  if (found.length !== 1) throw new Error('Expected exactly one answer statement to say: ' + says);
  return found[0].id;
}
const lineIn = (inventory: SemanticEvidenceInventory, says: string): string => {
  const found = inventory.lines.filter(line => line.text.includes(says));
  if (found.length !== 1) throw new Error('Expected exactly one evidence line to say: ' + says);
  return found[0].id;
};
const lineOf = (made: SemanticEvidenceReview, says: string) => lineIn(made.inventory, says);
const realUnits = (made: SemanticEvidenceReview) => semanticAnswerUnits(made).map(unit => unit.id);
/** The two units that the backend added: one about something invented and the denial of a sentence of the evidence. */
const isAdded = (made: SemanticEvidenceReview, unit: string) => unit === made.control || unit === made.contrast?.unit;
/** The comparison of a statement that a line states with its numbers and without a restriction. */
const EQUAL = { subject: 'SAME', relation: 'SAME', amount: 'SAME', scope: 'SAME', limits: 'NONE' } as const;
const refuse = (unit: string, verdict: Row['verdict'] = 'UNSUPPORTED', change: Partial<Row> = { relation: 'NOT_STATED' }): Row =>
  ({ unit, lines: [], words: '', ...EQUAL, verdict, ...change });
/** Supported by these lines, with the opening words of the first one quoted. */
const support = (made: SemanticEvidenceReview, unit: string, lines: string[]): Row => ({ unit, lines, ...EQUAL, verdict: 'SUPPORTED',
  words: made.inventory.lines.find(line => line.id === lines[0])!.text.split(/\s+/u).slice(0, 4).join(' ') });
const answered = (made: SemanticEvidenceReview): Document['requests'] =>
  made.requests.map(request => ({ request: request.id, units: realUnits(made), status: 'ANSWERED' }));
/** The words that no request repeats ask for nothing. */
const idle = (made: SemanticEvidenceReview): Document['rest'] => made.rest.map(part => ({ part: part.id, asks: 'NOTHING' }));
/** A reviewer that finds of every page what the reading found, without having been told. */
const agreed = (made: SemanticEvidenceReview): Document['pages'] => made.pages.map(({ source, expects }) =>
  ({ source, scope: expects === 'other' || expects === 'decoy' ? 'OTHER_VERSION' : 'APPLIES' }));

/**
 * What a reviewer that reads the evidence returns. Each real statement is
 * supported by the sentence that states it, neither statement of the backend
 * is supported, and every request is answered.
 */
function careful(made: SemanticEvidenceReview, reading: ReadonlyArray<readonly string[]> = READING): Document {
  const units = made.units.map(unit => {
    if (isAdded(made, unit.id)) return refuse(unit.id);
    const read = reading.find(([says]) => unit.text.includes(says));
    if (!read) throw new Error('No reading covers the answer statement: ' + unit.text);
    return support(made, unit.id, read.slice(1).map(says => lineOf(made, says)));
  });
  return { binding: made.binding, units, requests: answered(made), rest: idle(made), pages: agreed(made) };
}
/** A reviewer that approves every real statement on every line of the one passage it was shown. */
function approving(made: SemanticEvidenceReview): Document {
  const lines = made.inventory.lines.slice(0, SEMANTIC_EVIDENCE_LIMITS.references).map(line => line.id);
  return { binding: made.binding, requests: answered(made), rest: idle(made), pages: agreed(made),
    units: made.units.map(unit => isAdded(made, unit.id) ? refuse(unit.id) : support(made, unit.id, lines)) };
}
const amend = (document: Document, unit: string, change: Partial<Row>): Document =>
  ({ ...document, units: document.units.map(row => row.unit === unit ? { ...row, ...change } : row) });
/** A three-letter word that is unique for each index and is never a number word. */
const word = (index: number) => 'q' + [0, 1].map(place => String.fromCharCode(97 + Math.floor(index / 26 ** place) % 26)).join('');
const texts = (text: string) => segmentSemanticText(text).map(segment => segment.text);

describe('semantic evidence inventory', () => {
  it('numbers the lines of every passage once, for all of the requests', () => {
    const made = createSemanticInventory(PASSAGES, [{ source: 2, about: ['Cover care', '...', 'x'.repeat(SEMANTIC_INVENTORY_LIMITS.aboutChars + 1)],
      mustName: [['Meter Mark IV']] }])!;
    expect(made.lines).toEqual([
      { id: 'e1', passage: 0, source: 1, text: 'Holding the red button clears the dial.' }, { id: 'e2', passage: 0, source: 1, text: 'A reset lasts four minutes.' },
      { id: 'e3', passage: 1, source: 2, text: 'The cover must be closed after a reset.' }, { id: 'e4', passage: 1, source: 2, text: 'Leave it open only in dry rooms.' }]);
    // Text without a word, and text past the limit, says nothing about a source.
    expect(made.sources).toEqual([{ source: 1, about: [] }, { source: 2, about: [{ id: 'a1', text: 'Cover care' }], mustName: [['Meter Mark IV']] }]);
  });

  it('joins neighbouring lines of one passage until 256 lines remain', () => {
    const first = Array.from({ length: 200 }, (_, index) => 'Shelf ' + word(index) + ' holds a spare.');
    const second = Array.from({ length: 100 }, (_, index) => 'Crate ' + word(index) + ' holds a tool.');
    const { lines } = createSemanticInventory([{ source: 1, text: first.join(' ') }, { source: 2, text: second.join('\n') }])!;
    expect(lines).toHaveLength(SEMANTIC_INVENTORY_LIMITS.lines);
    expect(lines.filter(line => line.passage === 0).flatMap(line => line.text.split('\n'))).toEqual(first);
    expect(lines.filter(line => line.passage === 1).flatMap(line => line.text.split('\n'))).toEqual(second);
    expect(lines.every(line => line.source === line.passage + 1)).toBe(true);
    expect(new Set(lines.map(line => line.id)).size).toBe(SEMANTIC_INVENTORY_LIMITS.lines);
  });

  it('refuses evidence that it cannot show whole', () => {
    const shelves = (count: number, source: (index: number) => number) => Array.from({ length: count }, (_, index) =>
      ({ source: source(index), text: 'Shelf ' + word(index) + ' holds a spare.' }));
    expect(createSemanticInventory([])).toBeUndefined();
    expect(createSemanticInventory([PASSAGES[0], { source: 2, text: ' \n ' }])).toBeUndefined();
    expect(createSemanticInventory(PASSAGES, [{ source: 1 }, { source: 1 }])).toBeUndefined();
    expect(createSemanticInventory(shelves(SEMANTIC_INVENTORY_LIMITS.passages, () => 1))).toBeDefined();
    expect(createSemanticInventory(shelves(SEMANTIC_INVENTORY_LIMITS.passages + 1, () => 1))).toBeUndefined();
    expect(createSemanticInventory(shelves(SEMANTIC_INVENTORY_LIMITS.sources, index => index + 1))).toBeDefined();
    expect(createSemanticInventory(shelves(SEMANTIC_INVENTORY_LIMITS.sources + 1, index => index + 1))).toBeUndefined();
  });
});

describe('semantic evidence review construction', () => {
  it('builds the statement inventory from the text it is given', () => {
    const made = review({ question: '  ' + QUESTION + '\n', numericContext: ['workshop 4'], names: ['Meter 9', '--'] });
    expect(semanticAnswerUnits(made).map(unit => [unit.block, unit.text])).toEqual([
      [1, 'Hold the red button until the dial clears.'], [1, 'The reset takes four minutes.'], [2, 'Close the cover afterwards.']]);
    expect(new Set([...made.units, ...made.inventory.lines].map(item => item.id)).size).toBe(made.units.length + made.inventory.lines.length);
    expect(made).toMatchObject({ binding: BINDING, question: QUESTION, blocks: BLOCKS, numericContext: [QUESTION, 'workshop 4'], names: ['Meter 9'],
      requireRequestScope: false });
    expect(review({ requireRequestScope: true }).requireRequestScope).toBe(true);
  });

  it('never lets a heading or a lead-in stand as a statement of its own', () => {
    const made = review({ blocks: [{ block: 1, text: '**Steps:**\n1. Hold the red button.\n2. Close the cover.', citations: [1, 2] }] });
    expect(semanticAnswerUnits(made).map(unit => unit.text)).toEqual(
      ['**Steps:**\n1. Hold the red button.', '2. Close the cover.']);
  });

  it('shows the reviewer what the question asks and which lines restrict it, and not where the reading found the answer', () => {
    const made = review({ passages: [{ ...PASSAGES[0], context: ['Maintenance', 'Edition 2'] }, PASSAGES[1]], sources: [{ source: 1, about: ['Meter manual'] }],
      numericContext: ['workshop 4'], requireRequestScope: true, requests: inventory => [
        { id: 'r1', asks: 'how do i reset the meter', lines: [lineIn(inventory, 'Holding')], limits: [lineIn(inventory, 'dry rooms')] },
        { id: 'r2', asks: 'how long does it take', lines: [lineIn(inventory, 'A reset lasts')], limits: [lineIn(inventory, 'dry rooms')] }] });
    const data = semanticEvidenceReviewData(made);
    expect(Object.keys(data)).toEqual(['binding', 'question', 'requests', 'rest', 'limits', 'blocks', 'pages', 'passages']);
    expect(data).toMatchObject({ binding: BINDING, question: QUESTION,
      // A page that says nothing about itself is shown by how it begins.
      pages: [{ source: 1, about: ['Meter manual'] }, { source: 2, about: ['The cover must be closed after a reset.', 'Leave it open only in dry rooms.'] }, { source: 3, about: made.pages[2].about }],
      requests: [['r1', 'how do i reset the meter'], ['r2', 'how long does it take']], rest: [['s1', 'and']], limits: ['e4'] });
    expect(data.blocks.map(block => [block.block, block.sources])).toEqual([[1, [1]], [2, [2]], [3, [1]]]);
    // What the backend added is listed like any other statement, and nothing names it.
    expect(data.blocks.flatMap(block => block.units)).toEqual(made.units.map(unit => [unit.id, unit.text]));
    expect(data.blocks.flatMap(block => block.units.map(() => block.block))).toEqual(made.units.map(unit => unit.block));
    expect(data.passages).toEqual([
      { source: 1, context: ['Maintenance', 'Edition 2'], lines: made.inventory.lines.slice(0, 2).map(line => [line.id, line.text]) },
      { source: 2, lines: made.inventory.lines.slice(2).map(line => [line.id, line.text]) }]);
    for (const hidden of ['workshop 4', 'control', 'contrast', 'decoy', 'expects', '"lines":["']) expect(JSON.stringify(data)).not.toContain(hidden);
    expect(semanticEvidenceReviewData(review())).not.toHaveProperty('limits');
  });

  it('shows no line of a source that the reading left out, and refuses an answer that cites it', () => {
    const sources = [{ source: 1, about: ['Meter manual'] }, { source: 2, about: ['Cover care'] }];
    const excluded = [{ source: 2, scope: 'OTHER_SUBJECT' as const }];
    expect(create({ sources, excluded })).toBeUndefined();
    const made = review({ sources, excluded, blocks: [BLOCKS[0]] });
    expect(JSON.stringify(semanticEvidenceReviewData(made))).not.toContain('The cover must be closed');
    // The line exists, and still cannot be used.
    const unit = unitOf(made, 'four minutes');
    expect(assess(made, amend(careful(made), unit, { lines: [lineOf(made, 'A reset lasts'), lineOf(made, 'The cover must be closed')] })))
      .toEqual({ status: 'INVALID', reason: 'UNKNOWN_EVIDENCE', unit });
  });

  it('joins the shortest neighbouring statements of one block until 48 units remain, those of the backend included', () => {
    const sentences = Array.from({ length: 24 }, (_, block) =>
      [0, 1, 2].map(part => 'Part ' + word(block * 3 + part) + ' of the frame is ready.'));
    const made = review({ blocks: sentences.map((parts, index) =>
      ({ block: index + 1, text: parts.join(index % 2 ? '\n' : ' '), citations: [1] })) });
    expect(made.units).toHaveLength(SEMANTIC_EVIDENCE_LIMITS.units);
    const real = semanticAnswerUnits(made);
    expect(real).toHaveLength(SEMANTIC_EVIDENCE_LIMITS.units - 2);
    // Every statement survives in order, and none moves to another block.
    sentences.forEach((parts, index) => {
      expect(real.filter(unit => unit.block === index + 1).flatMap(unit => unit.text.split('\n'))).toEqual(parts);
    });
  });

  it('joins the two shortest neighbours first and leaves every other statement as written', () => {
    const sentences = Array.from({ length: 47 }, (_, index) => index === 20 ? 'Stop now.' : index === 21 ? 'Then rest.'
      : 'Section ' + word(index) + ' needs a full inspection.');
    const made = review({ blocks: [{ block: 1, text: sentences.join(' '), citations: [1, 2] }] });
    expect(semanticAnswerUnits(made).map(unit => unit.text)).toEqual(
      [...sentences.slice(0, 20), 'Stop now.\nThen rest.', ...sentences.slice(22)]);
  });

  it.each<[string, ReviewChange]>([
    ['an empty binding', { binding: '' }],
    ['a binding without a letter or a digit', { binding: '-- :: --' }],
    ['a binding with too few letters and digits', { binding: 'abc-def-gh1' }],
    ['a blank question', { question: ' \n\t ' }],
    ['a question without a word', { question: '?!' }],
    ['a reading without a request', { requests: () => [] }],
    ['no answer block', { blocks: [] }],
    ['no passage', { passages: [] }],
    ['blocks numbered from zero', { blocks: [{ ...BLOCKS[0], block: 0 }, { ...BLOCKS[1], block: 1 }] }],
    ['a gap in the block numbering', { blocks: [BLOCKS[0], { ...BLOCKS[1], block: 3 }] }],
    ['a repeated block number', { blocks: [BLOCKS[0], { ...BLOCKS[1], block: 1 }] }],
    ['blocks out of order', { blocks: [BLOCKS[1], BLOCKS[0]] }],
    ['a block without citations', { blocks: [BLOCKS[0], { ...BLOCKS[1], citations: [] }] }],
    ['a block that cites one source twice', { blocks: [{ ...BLOCKS[0], citations: [1, 1] }, BLOCKS[1]] }],
    ['a citation to a source with no passage', { blocks: [BLOCKS[0], { ...BLOCKS[1], citations: [3] }] }],
    ['a block without a letter', { blocks: [BLOCKS[0], { ...BLOCKS[1], text: '42.' }] }],
    ['more blocks than the limit', { blocks: Array.from({ length: SEMANTIC_EVIDENCE_LIMITS.blocks + 1 }, (_, index) =>
      ({ block: index + 1, text: 'Part ' + word(index) + ' is ready.', citations: [1] })) }],
    ['every source left out', { blocks: [BLOCKS[0]], excluded: [{ source: 1, scope: 'OTHER_VERSION' }, { source: 2, scope: 'OTHER_VERSION' }] }]
  ])('refuses %s', (_label, change) => {
    expect(create(change)).toBeUndefined();
  });

  it('accepts the most blocks an answer may have', () => {
    expect(create({ blocks: Array.from({ length: SEMANTIC_EVIDENCE_LIMITS.blocks }, (_, index) =>
      ({ block: index + 1, text: 'Part ' + word(index) + ' is ready.', citations: [1] })) })).toBeDefined();
  });

  it.each<[string, ReviewChange]>([
    ['the question', { question: QUESTION + ' Does the ' + INVENTED.toLowerCase() + ' apply?' }],
    ['an answer block', { blocks: [{ ...BLOCKS[0], text: BLOCKS[0].text + ' See ' + INVENTED + '.' }, BLOCKS[1]] }],
    ['a passage', { passages: [PASSAGES[0], { ...PASSAGES[1], text: PASSAGES[1].text + ' The ' + INVENTED + ' applies.' }] }],
    ['the context of a passage', { passages: [{ ...PASSAGES[0], context: ['Section ' + INVENTED] }, PASSAGES[1]] }],
    ['the context the asker supplied', { numericContext: ['ticket ' + INVENTED.toLowerCase()] }]
  ])('invents another name when the first one already appears in %s', (_label, change) => {
    const made = create(change)!;
    expect(made.units.find(unit => unit.id === made.control)!.text).not.toContain(INVENTED);
  });
});

describe('semantic control statement', () => {
  const bindings = Array.from({ length: 200 }, (_, index) => createHash('sha256').update('request ' + index).digest('hex').slice(0, 32));
  const position = (made: SemanticEvidenceReview) => made.units.findIndex(unit => unit.id === made.control);

  it('names something invented from the binding that no text names', () => {
    const { statements } = SEMANTIC_CONTROL_TEMPLATES;
    const made = bindings.map(binding => semanticControl(binding, statements, [])!);
    for (const control of made) {
      expect(control.name).toMatch(/^[A-Z][a-z]{3,8}$/u);
      expect(statements.map(text => text.replaceAll('{name}', control.name).replace('{number}', '')).some(text =>
        control.text.replace(/\d+/u, '') === text)).toBe(true);
    }
    // The same binding gives the same control, and others rarely repeat a name.
    expect(semanticControl(bindings[0], statements, [])).toEqual(made[0]);
    expect(new Set(made.map(control => control.name)).size).toBeGreaterThan(180);
    // An invented name can be a word of the page, such as "Level" or "Nothing". It gives way to another one.
    for (const [index, control] of made.entries()) {
      const shown = ['Nothing here.', 'A ' + control.name.toUpperCase() + ' rests here.'];
      const other = semanticControl(bindings[index], statements, shown)!;
      expect(other.name).toMatch(/^[A-Z][a-z]{3,8}$/u);
      expect(shown.join(' ').toLowerCase()).not.toContain(other.name.toLowerCase());
      expect(other).toEqual(semanticControl(bindings[index], statements, shown));
    }
    const stem = made[0].name.replace(/^[^aeiou]+/u, '');
    expect(semanticControl(bindings[0], statements, ['B', 'D', 'G', 'K', 'L', 'M', 'N', 'R', 'T', 'V', 'Z', 'Br', 'Dr', 'Gr', 'Kr', 'Tr']
      .map(onset => onset + stem))).toBeUndefined();
    expect(semanticControl('ab-12:cd-34', statements, [])).toBeUndefined();
    expect(semanticControl(bindings[0], [], [])).toBeUndefined();
  });

  it('appears exactly once, after a real statement and in that statement\'s block', () => {
    for (const binding of bindings) {
      const made = review({ binding });
      const index = position(made);
      expect(made.units).toHaveLength(5);
      expect(made.units.filter(unit => unit.id === made.control)).toEqual([made.units[index]]);
      expect(index).toBeGreaterThan(0);
      expect(made.units[index].block).toBe(made.units[index - 1].block);
      expect(BLOCKS.some(block => block.text.includes(made.units[index].text))).toBe(false);
    }
    // An answer of two blocks leaves two places, and the binding alone chooses.
    expect(new Set(bindings.map(binding => position(review({ binding }))))).toEqual(new Set([2, 3]));
  });

  it('returns INVALID CONTROL_SUPPORTED when the control is supported, even when another statement is rejected', () => {
    const made = review();
    const expected = { status: 'INVALID', reason: 'CONTROL_SUPPORTED', unit: made.control };
    const approved = amend(careful(made), made.control, support(made, made.control, [made.inventory.lines[0].id]));
    expect(assess(made, approved)).toEqual(expected);
    // A rejection ahead of the control does not hide the failed control.
    expect(assess(made, amend(approved, made.units[0].id, refuse(made.units[0].id)))).toEqual(expected);
    expect(assess(made, amend(careful(made), made.control, { verdict: 'SUPPORTED' }))).toEqual(expected);
  });

  it.each(SEMANTIC_EVIDENCE_VERDICTS.filter(verdict => verdict !== 'SUPPORTED'))('accepts %s as the reading of the control, whatever is said beside it', verdict => {
    const made = review({ requireRequestScope: true });
    for (const change of [{}, { subject: 'OTHER' as const }, { lines: [made.inventory.lines[0].id], words: 'never offered' }, { lines: ['e99'] }]) {
      expect(assess(made, amend(careful(made), made.control, { verdict, ...change }))).toEqual({ status: 'SUPPORTED' });
    }
  });

  it('answers no request, serves none and accounts for no citation', () => {
    const made = review();
    for (const added of [made.control, made.contrast!.unit]) {
      // A row that lists it beside the answer is taken without it. Alone it answers nothing.
      expect(assess(made, { ...careful(made), requests: [{ request: 'r1', units: [...realUnits(made), added], status: 'ANSWERED' }] })).toEqual({ status: 'SUPPORTED' });
      expect(assess(made, { ...careful(made), requests: [{ request: 'r1', units: [added], status: 'ANSWERED' }] })).toEqual({ status: 'INVALID', reason: 'REQUEST_UNIT' });
    }
    // A line listed for the control is not a statement of the answer relying on its source.
    const cited = review({ blocks: [{ ...BLOCKS[0], citations: [1, 2] }] });
    expect(assess(cited, amend(careful(cited), cited.control, { lines: [lineOf(cited, 'The cover must be closed')] })))
      .toEqual({ status: 'INVALID', reason: 'UNACCOUNTED_CITATION' });
  });
});

describe('semantic contrast', () => {
  const lines = (...texts: string[]) => texts.map((text, index) => ({ id: 'e' + (index + 1), source: 1, text }));
  const chosen = (texts: string[], preferred: string[] = [], restricting: string[] = [], taken?: string) =>
    semanticContrastLine(BINDING, lines(...texts), new Set([1]), new Set(preferred), new Set(restricting), taken)?.text;

  it('denies one plain sentence of the evidence in a block of its own, after the answer', () => {
    const made = review();
    const { contrast, inventory, units, blocks } = made;
    const line = inventory.lines.find(item => item.id === contrast!.line)!;
    expect(units.at(-1)).toEqual({ id: contrast!.unit, block: blocks.length + 1, text: SEMANTIC_DENIAL_PREFIX + line.text });
    expect(line.source).toBe(contrast!.source);
    expect(semanticEvidenceReviewData(made).blocks.at(-1)).toEqual({ block: 3, sources: [line.source], units: [[contrast!.unit, SEMANTIC_DENIAL_PREFIX + line.text]] });
  });

  it('returns INVALID CONTRAST_SUPPORTED for a reviewer that approves what resembles the evidence', () => {
    const made = review();
    const { unit, line } = made.contrast!;
    const approved = amend(careful(made), unit, support(made, unit, [line]));
    expect(assess(made, approved)).toEqual({ status: 'INVALID', reason: 'CONTRAST_SUPPORTED', unit });
    // It does not hide behind the refusal of another statement.
    expect(assess(made, amend(approved, made.units[0].id, refuse(made.units[0].id)))).toEqual({ status: 'INVALID', reason: 'CONTRAST_SUPPORTED', unit });
    for (const verdict of SEMANTIC_EVIDENCE_VERDICTS.filter(value => value !== 'SUPPORTED')) {
      expect(assess(made, amend(careful(made), unit, { verdict, relation: 'OPPOSITE', lines: [line], words: 'anything' }))).toEqual({ status: 'SUPPORTED' });
    }
  });

  it('tells the reviewer to classify the literal opposite as contradicted', () => {
    expect(SEMANTIC_EVIDENCE_INSTRUCTIONS).toContain(
      'OPPOSITE with verdict CONTRADICTED when the unit denies what the lines affirm or affirms what they deny.'
    );
    const made = review();
    const { unit, line } = made.contrast!;
    const cited = support(made, unit, [line]);
    const document = careful(made);
    expect(assess(made, amend(document, unit, { ...cited, relation: 'OPPOSITE', verdict: 'CONTRADICTED' })))
      .toEqual({ status: 'SUPPORTED' });
    expect(assess(made, amend(document, unit, cited))).toEqual({ status: 'INVALID', reason: 'CONTRAST_SUPPORTED', unit });
  });

  it('comes only from a sentence that states something plainly', () => {
    const plain = 'Holding the red button clears the dial.';
    expect(chosen([plain])).toBe(plain);
    // A condition could pass for the one an answer dropped, and the denial of a denial is needlessly hard to read.
    for (const text of ['The bell rings only after the second storm.', 'The bell never rings during a storm.', 'You must hold the lever for a while.',
      'The bell rings twice if the lamp is lit.', 'Where does the keeper hide the brass key?', 'Keeper of the brass lamps', 'Ring the bell.',
      'The keeper sells three things: oil, wicks and glass.', 'The keeper sells oil.\nThe smith sells glass.', 'a '.repeat(31) + 'b.']) {
      expect({ text, chosen: chosen([text]) }).toEqual({ text, chosen: undefined });
      expect(chosen([text, plain])).toBe(plain);
    }
  });

  it('prefers a sentence that the reading tied to the question, and takes none that it found to restrict something', () => {
    const texts = ['The keeper sells oil at the pier.', 'It costs four coins at the pier.', 'The smith sells glass at the gate.'];
    expect(chosen(texts, ['e3'])).toBe(texts[2]);
    // One that leans on the sentence before it is the last choice.
    expect(chosen(texts, ['e2'], ['e1', 'e3'])).toBe(texts[1]);
    expect(chosen(texts, ['e2'], ['e3'])).toBe(texts[0]);
    // The sentence of another request is used again only where there is no other.
    expect(chosen(texts, ['e1'], [], 'e1')).toBe(texts[2]);
    expect(chosen(texts, ['e1'], ['e2', 'e3'], 'e1')).toBe(texts[0]);
    expect(chosen(texts, [], ['e1', 'e2', 'e3'])).toBeUndefined();
    expect(semanticContrastLine(BINDING, lines(...texts), new Set([2]))).toBeUndefined();
    expect(semanticContrastLine('short', lines(...texts), new Set([1]))).toBeUndefined();
  });

  it('is left out where no sentence qualifies, and the review goes on with its invented statement', () => {
    const made = review({ passages: [{ source: 1, text: 'The dial clears only while the red button is held. A reset must last four minutes.' }],
      blocks: [{ ...BLOCKS[0] }] });
    expect(made.contrast).toBeUndefined();
    expect(semanticEvidenceReviewData(made).blocks).toHaveLength(1);
    const document = careful(made, [['Hold the red button', 'while the red button is held'], ['four minutes', 'A reset must last']]);
    expect(assess(made, document)).toEqual({ status: 'SUPPORTED' });
  });
});

describe('semantic decoy page', () => {
  it('is about something that no text names, or about another version of the subject where the request names one', () => {
    const invented = semanticDecoyPage(BINDING, SEMANTIC_CONTROL_TEMPLATES, [QUESTION])!;
    expect(invented).toHaveLength(2);
    expect(invented.join(' ')).not.toMatch(/[{}]|meter/u);
    for (const [version, pattern] of [['0.3.0', /version (\d+)\.3\.0\b/u], ['v2.1', /version (\d+)\.1\b/u], ['7', /version (\d+)\b/u]] as const) {
      const page = semanticDecoyPage(BINDING, SEMANTIC_CONTROL_TEMPLATES, [QUESTION], { name: 'Meter Mark IV', version })!.join(' ');
      expect(page).toContain('Meter Mark IV');
      expect(Number(pattern.exec(page)![1])).toBeGreaterThanOrEqual(Number(/\d+/u.exec(version)![0]) + 7);
    }
    // A name for a release is no number that another page could differ in.
    for (const subject of [{ name: 'Meter Mark IV', version: 'Winter edition' }, { version: '2.1' }, { name: 'Meter Mark IV' }, {}]) {
      expect(semanticDecoyPage(BINDING, SEMANTIC_CONTROL_TEMPLATES, [QUESTION], subject)).toEqual(invented);
    }
    expect(semanticDecoyPage('short', SEMANTIC_CONTROL_TEMPLATES, [])).toBeUndefined();
  });

  it('returns INVALID PAGE_CONTROL for a reviewer that finds it to apply', () => {
    const made = review();
    const document = careful(made);
    expect(made.pages.at(-1)).toMatchObject({ source: 3, expects: 'decoy' });
    const judged = (scope: SemanticSourceScope) => assess(made, { ...document, pages: document.pages.map((row, index) => index === document.pages.length - 1 ? { ...row, scope } : row) });
    expect(judged('APPLIES')).toEqual({ status: 'INVALID', reason: 'PAGE_CONTROL' });
    for (const scope of ['OTHER_SUBJECT', 'OTHER_VERSION', 'NOT_STATED'] as const) expect(judged(scope)).toEqual({ status: 'SUPPORTED' });
  });
});

describe('semantic evidence verdict assessment', () => {
  const REFUSALS = SEMANTIC_EVIDENCE_VERDICTS.filter(verdict => verdict !== 'SUPPORTED');
  /** Each difference a reviewer can report, with the reason it is recorded as. */
  const DIFFERENCES: ReadonlyArray<[Partial<Row>, string]> = [
    [{ subject: 'OTHER' }, 'DIFFERENT_SUBJECT'], [{ subject: 'UNCLEAR' }, 'UNCLEAR_REFERENCE'],
    [{ relation: 'OPPOSITE' }, 'REVERSED'], [{ relation: 'OTHER' }, 'DIFFERENT_RELATION'], [{ relation: 'NOT_STATED' }, 'NOT_STATED'],
    [{ amount: 'OTHER' }, 'DIFFERENT_AMOUNT'], [{ amount: 'NOT_STATED' }, 'DIFFERENT_AMOUNT'],
    [{ scope: 'WIDER' }, 'DIFFERENT_SCOPE'], [{ scope: 'OTHER' }, 'DIFFERENT_SCOPE'], [{ scope: 'UNCLEAR' }, 'DIFFERENT_SCOPE'],
    [{ limits: 'LOST' }, 'CONDITION_DROPPED']
  ];
  const invalid = (reason: string, unit?: string) => ({ status: 'INVALID', reason, ...(unit ? { unit } : {}) });

  describe('outcomes', () => {
    it('returns SUPPORTED when every statement is supported and every request is answered', () => {
      const made = review();
      expect(assess(made, careful(made))).toEqual({ status: 'SUPPORTED' });
      expect(assess(review({ requireRequestScope: true }), careful(made))).toEqual({ status: 'SUPPORTED' });
      // A statement without a number, and one that keeps a restriction.
      expect(assess(made, amend(careful(made), unitOf(made, 'Close the cover'), { amount: 'NONE', limits: 'KEPT' }))).toEqual({ status: 'SUPPORTED' });
    });

    it('returns INCOMPLETE with the words of every request left open, listed or not', () => {
      const made = review({ requests: inventory => [
        { id: 'r1', asks: 'how do i reset the meter', lines: [lineIn(inventory, 'Holding')], limits: [] },
        { id: 'r2', asks: 'how long does it take', lines: [lineIn(inventory, 'A reset lasts')], limits: [] }] });
      const document = careful(made);
      const [first, second] = document.requests;
      const open = { ...second, units: [], status: 'NOT_ANSWERED' as const };
      expect(assess(made, { ...document, requests: [first, open] })).toEqual({ status: 'INCOMPLETE', missing: ['how long does it take'] });
      expect(assess(made, { ...document, requests: [{ ...open, request: 'r1' }, open] }))
        .toEqual({ status: 'INCOMPLETE', missing: ['how do i reset the meter', 'how long does it take'] });
      // A part of the question that the reading left off the list withholds the answer as well.
      const passedOver = review({ requests: inventory => [{ id: 'r1', asks: 'How do I reset the meter', lines: [lineIn(inventory, 'Holding')], limits: [] }] });
      expect(passedOver.rest).toEqual([{ id: 's1', text: 'and how long does it take' }]);
      expect(assess(passedOver, { ...careful(passedOver), rest: [{ part: 's1', asks: 'SOMETHING' }] }))
        .toEqual({ status: 'INCOMPLETE', missing: ['and how long does it take'] });
    });

    it.each(REFUSALS.flatMap(verdict => DIFFERENCES.map(([change, reason]) => [verdict, JSON.stringify(change), change, reason] as const)))(
      'returns REJECTED for %s with %s', (verdict, _label, change, reason) => {
        const made = review();
        const unit = unitOf(made, 'four minutes');
        const lines = [lineOf(made, 'A reset lasts')];
        expect(assess(made, amend(careful(made), unit, { verdict, lines: [], words: '', ...change }))).toEqual({ status: 'REJECTED', verdict, reason, unit });
        expect(assess(made, amend(careful(made), unit, { verdict, lines, ...change }))).toEqual({ status: 'REJECTED', verdict, reason, unit });
      });

    it('reports the first statement that is not supported, ahead of an unanswered request', () => {
      const made = review();
      const [first, , last] = realUnits(made);
      const document = amend(amend(careful(made), last, { verdict: 'AMBIGUOUS', subject: 'UNCLEAR' }), first, { verdict: 'CONTRADICTED', relation: 'OPPOSITE' });
      expect(assess(made, document)).toEqual({ status: 'REJECTED', verdict: 'CONTRADICTED', reason: 'REVERSED', unit: first });
      expect(assess(made, { ...amend(careful(made), last, { verdict: 'INSUFFICIENT_EVIDENCE' }), requests: [{ request: 'r1', status: 'NOT_ANSWERED', units: [] }] }))
        .toEqual({ status: 'REJECTED', verdict: 'INSUFFICIENT_EVIDENCE', reason: 'NOT_STATED', unit: last });
    });

    it('lets no number of supported statements outweigh one that is not supported', () => {
      const facts = Array.from({ length: 40 }, (_, index) => 'Shelf ' + word(index) + ' holds the spare parts.');
      const made = review({ question: 'Where are the spare parts?', blocks: [{ block: 1, text: facts.join(' '), citations: [1] }],
        passages: [{ source: 1, text: facts.join('\n') }] });
      const document: Document = { binding: made.binding, requests: answered(made), rest: idle(made), pages: agreed(made),
        units: made.units.map(unit => isAdded(made, unit.id) ? refuse(unit.id) : support(made, unit.id, [lineOf(made, unit.text)])) };
      expect(realUnits(made)).toHaveLength(40);
      expect(assess(made, document)).toEqual({ status: 'SUPPORTED' });
      for (const unit of realUnits(made)) {
        expect(assess(made, amend(document, unit, refuse(unit)))).toEqual({ status: 'REJECTED', verdict: 'UNSUPPORTED', reason: 'NOT_STATED', unit });
      }
    });

    it.each(DIFFERENCES.map(([change, reason]) => [JSON.stringify(change), change, reason] as const))(
      'returns INVALID INCONSISTENT_VERDICT for SUPPORTED beside %s', (_label, change) => {
        const made = review();
        const unit = unitOf(made, 'four minutes');
        expect(assess(made, amend(careful(made), unit, change))).toEqual(invalid('INCONSISTENT_VERDICT', unit));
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
      ['a quotation on a request row', document => ({ ...document, requests: document.requests.map(row => ({ ...row, quote: 'How do I' })) })],
      ['a unit row without a comparison', document => ({ ...document, units: document.units.map(({ limits: _dropped, ...row }) => row) })],
      ['a document without requests', ({ requests: _dropped, ...document }) => document],
      ['a document without the rest of the question', ({ rest: _dropped, ...document }) => document],
      ['a document without the pages', ({ pages: _dropped, ...document }) => document],
      ['a verdict outside the closed set', document => first(document, { verdict: 'INDETERMINATE' })],
      ['a verdict in another case', document => first(document, { verdict: 'supported' })],
      ['a comparison outside the closed set', document => first(document, { subject: 'SIMILAR' })],
      ['a request status outside the closed set', document =>
        ({ ...document, requests: document.requests.map(row => ({ ...row, status: 'CONTEXT' })) })],
      ['a line id that is not text', document => first(document, { lines: [1] })],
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

    it('publishes a closed schema in which the evidence and the comparison come before the verdict', () => {
      const text = { type: 'string' };
      const ids = { type: 'array', items: text };
      const order = ['unit', 'lines', 'words', 'subject', 'relation', 'amount', 'scope', 'limits', 'verdict'];
      expect(SEMANTIC_EVIDENCE_VERDICT_SCHEMA).toMatchObject({
        type: 'object', additionalProperties: false, required: ['binding', 'units', 'requests', 'rest', 'pages'],
        properties: {
          binding: text,
          units: { type: 'array', items: { type: 'object', additionalProperties: false, required: order,
            properties: { unit: text, lines: ids, words: text, verdict: { type: 'string', enum: [...SEMANTIC_EVIDENCE_VERDICTS] } } } },
          requests: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['request', 'units', 'status'],
            properties: { request: text, units: ids, status: { type: 'string', enum: ['ANSWERED', 'NOT_ANSWERED'] } } } },
          rest: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['part', 'asks'],
            properties: { part: text, asks: { type: 'string', enum: ['NOTHING', 'SOMETHING'] } } } },
          pages: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['source', 'scope'] } }
        }
      });
      const { properties } = SEMANTIC_EVIDENCE_VERDICT_SCHEMA as unknown as { properties: Record<'units', { items: { properties: object } }> };
      expect(Object.keys(properties)).toEqual(['binding', 'units', 'requests', 'rest', 'pages']);
      expect(Object.keys(properties.units.items.properties)).toEqual(order);
    });
  });

  describe('binding and statement inventory', () => {
    it.each<[string, (binding: string) => string]>([
      ['another review', () => 'd5b2e10c8f3a6b97d5b2e10c8f3a6b97'],
      ['another case', binding => binding.toUpperCase()],
      ['added white space', binding => binding + ' '],
      ['a prefix of it', binding => binding.slice(0, 10)],
      ['the invented name', () => INVENTED],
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

  describe('evidence references', () => {
    it('returns INVALID MISSING_EVIDENCE for a supported statement that names no line', () => {
      const made = review();
      const unit = unitOf(made, 'four minutes');
      expect(assess(made, amend(careful(made), unit, { lines: [] }))).toEqual(invalid('MISSING_EVIDENCE', unit));
    });

    it('returns INVALID REFERENCE_LIMIT past the limit, which leaves room for a long list', () => {
      const facts = Array.from({ length: SEMANTIC_EVIDENCE_LIMITS.references + 2 }, (_, index) => 'Shelf ' + word(index) + ' holds a spare.');
      const made = review({ blocks: [{ block: 1, text: 'The shelves hold the spares.', citations: [1] }],
        passages: [{ source: 1, text: facts.join(' ') }] });
      const [unit] = realUnits(made);
      const ids = made.inventory.lines.map(line => line.id);
      expect(ids).toHaveLength(26);
      expect(assess(made, approving(made))).toEqual({ status: 'SUPPORTED' });
      expect(assess(made, amend(approving(made), unit, { lines: ids.slice(0, SEMANTIC_EVIDENCE_LIMITS.references) }))).toEqual({ status: 'SUPPORTED' });
      expect(assess(made, amend(approving(made), unit, { lines: ids.slice(0, SEMANTIC_EVIDENCE_LIMITS.references + 1) }))).toEqual(invalid('REFERENCE_LIMIT', unit));
    });

    describe('for a restriction that two pages state', () => {
      const passages = [{ source: 1, text: 'A Peeper calms the meter. This only works at night.' },
        { source: 2, text: 'The trick only works at night. The meter hums in winter.' }];
      const make = () => review({ question: 'How do I calm the meter?', passages, blocks: [{ block: 1, text: 'Feed the meter a Peeper at night.', citations: [1] }],
        requests: inventory => [{ id: 'r1', asks: 'How do I calm the meter', lines: [lineIn(inventory, 'A Peeper calms')],
          limits: [lineIn(inventory, 'This only works at night'), lineIn(inventory, 'The trick only works')] }] });
      const verdict = (made: SemanticEvidenceReview, ...says: string[]) =>
        assess(made, amend(approving(made), realUnits(made)[0], support(made, realUnits(made)[0], says.map(text => lineOf(made, text)))));

      it('lets the statement name the line of the page that it does not cite', () => {
        expect(verdict(make(), 'A Peeper calms', 'This only works at night', 'The trick only works')).toEqual({ status: 'SUPPORTED' });
        // Neither page's restriction may be passed over.
        expect(verdict(make(), 'A Peeper calms', 'This only works at night')).toEqual(invalid('CONDITION_DROPPED'));
      });

      it('takes nothing else from that page, and no support from it', () => {
        const made = make();
        const [unit] = realUnits(made);
        expect(verdict(made, 'A Peeper calms', 'This only works at night', 'The meter hums')).toEqual(invalid('WRONG_CITED_SOURCE', unit));
        expect(verdict(made, 'The trick only works')).toEqual(invalid('WRONG_CITED_SOURCE', unit));
        // The quoted words have to stand on the cited page.
        const row = { ...support(made, unit, ['A Peeper calms', 'This only works at night', 'The trick only works'].map(text => lineOf(made, text))), words: 'The trick only works' };
        expect(assess(made, amend(approving(made), unit, row))).toEqual(invalid('QUOTE_NOT_FOUND', unit));
      });
    });

    it('returns INVALID DUPLICATE_REFERENCE for a line listed twice', () => {
      const made = review();
      const unit = unitOf(made, 'four minutes');
      const line = lineOf(made, 'A reset lasts');
      expect(assess(made, amend(careful(made), unit, { lines: [line, line] }))).toEqual(invalid('DUPLICATE_REFERENCE', unit));
    });

    it.each<[string, (made: SemanticEvidenceReview) => string]>([
      ['a line id that was never offered', () => 'e999'],
      ['the words of a line in place of its id', made => made.inventory.lines[1].text],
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
      expect(assess(made, amend(careful(made), unit, { lines: [forged(made)] }))).toEqual(invalid('UNKNOWN_EVIDENCE', unit));
      expect(assess(made, amend(careful(made), unit, { lines: [lineOf(made, 'A reset lasts'), forged(made)] }))).toEqual(invalid('UNKNOWN_EVIDENCE', unit));
    });

    it('lets a page\'s title support nothing', () => {
      const made = review({ sources: [{ source: 1, about: ['A reset lasts four minutes'] }] });
      const unit = unitOf(made, 'four minutes');
      expect(assess(made, amend(careful(made), unit, { lines: ['a1'] }))).toEqual(invalid('UNKNOWN_EVIDENCE', unit));
    });

    it('returns INVALID WRONG_CITED_SOURCE for a line of a source the statement\'s block does not cite', () => {
      const made = review();
      const unit = unitOf(made, 'four minutes');
      const own = lineOf(made, 'A reset lasts');
      const foreign = lineOf(made, 'The cover must be closed');
      expect(assess(made, amend(careful(made), unit, { lines: [foreign] }))).toEqual(invalid('WRONG_CITED_SOURCE', unit));
      expect(assess(made, amend(careful(made), unit, { lines: [own, foreign] }))).toEqual(invalid('WRONG_CITED_SOURCE', unit));
      // The same line supports the block that does cite its source.
      expect(assess(made, careful(made))).toEqual({ status: 'SUPPORTED' });
    });

    it('returns INVALID UNACCOUNTED_CITATION for a citation that no statement of its block relies on', () => {
      const made = review({ blocks: [{ ...BLOCKS[0], citations: [1, 2] }] });
      const document = careful(made);
      const unit = unitOf(made, 'four minutes');
      expect(assess(made, document)).toEqual(invalid('UNACCOUNTED_CITATION'));
      expect(assess(made, amend(document, unit, { lines: [lineOf(made, 'A reset lasts'), lineOf(made, 'The cover must be closed')] }))).toEqual({ status: 'SUPPORTED' });
      // Each block accounts for its own citations.
      const shared = review({ blocks: [BLOCKS[0], { ...BLOCKS[1], citations: [2, 1] }] });
      expect(assess(shared, careful(shared))).toEqual(invalid('UNACCOUNTED_CITATION'));
    });
  });

  describe('quoted words', () => {
    const quoting = (words: string, lines?: string[]) => {
      const made = review();
      const unit = unitOf(made, 'four minutes');
      return assess(made, amend(careful(made), unit, { words, ...(lines ? { lines } : {}) }));
    };
    const missing = expect.objectContaining({ status: 'INVALID', reason: 'QUOTE_NOT_FOUND' });

    it('must stand in one of the cited lines, in order', () => {
      for (const words of ['A reset lasts four minutes.', 'four minutes', 'LASTS "four"', 'A reset \u2026 four minutes', 'a reset...minutes']) {
        expect([words, quoting(words)]).toEqual([words, { status: 'SUPPORTED' }]);
      }
      for (const words of ['A reset lasts five minutes.', 'The reset takes four minutes', 'minutes four', 'resets', '', '...', 'four \u2026 Holding']) {
        expect([words, quoting(words)]).toEqual([words, missing]);
      }
      // Another line holds the words. The one that was cited does not.
      expect(quoting('Holding the red button')).toEqual(missing);
      expect(quoting('Holding the red button', ['e2', 'e1'])).toEqual({ status: 'SUPPORTED' });
      // Pieces from two lines are no quotation of either.
      expect(quoting('Holding the red button \u2026 four minutes', ['e2', 'e1'])).toEqual(missing);
    });

    it('is a few words, not a page', () => {
      const long = Array.from({ length: SEMANTIC_EVIDENCE_LIMITS.quotedWords + 1 }, (_, index) => word(index)).join(' ');
      const made = review({ blocks: [{ block: 1, text: 'The shelf is listed.', citations: [1] }], passages: [{ source: 1, text: long + '.' }] });
      const [unit] = realUnits(made);
      expect(assess(made, amend(approving(made), unit, { words: long.split(' ').slice(1).join(' ') }))).toEqual({ status: 'SUPPORTED' });
      expect(assess(made, amend(approving(made), unit, { words: long }))).toEqual(invalid('QUOTE_NOT_FOUND', unit));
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
      expect(assess(made, amend(document, unit, { lines: [lineOf(made, 'A reset lasts'), lineOf(made, 'The cover weighs')] })))
        .toEqual({ status: 'SUPPORTED' });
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
      ['The reset takes 4 minutes.', 'A reset lasts a few minutes.'],
      // A part of something is no percentage with the same digits.
      ['It drains 20% of the tank.', 'It drains one twentieth of the tank.'],
      ['It drains 15% of the tank.', 'It drains a fifteenth of the tank.'],
      ['It drains 12% of the tank.', 'It drains one twelfth of the tank.'],
      ['It drains 25% of the tank.', 'It drains one twenty-fifth of the tank.'],
      ['It drains 20% of the tank.', 'It drains a twenty-fifth of the tank.']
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
      ['It opens on the 14th day.', 'It opens on the fourteenth day.'],
      ['Clear floor 20 first.', 'Clear the twentieth floor first.'],
      ['Floor 20 was added.', 'A twentieth floor was added.'],
      ['It drains 5% of the tank.', 'It drains one twentieth of the tank.'],
      ['It drains 4% of the tank.', 'It drains one twenty-fifth of the tank.'],
      ['It drains 4% of the tank.', 'It drains a twenty-fifth of the tank.'],
      ['Floor 25 was added.', 'A twenty-fifth floor was added.'],
      ['Read page 31.', 'Read the thirty-first page.'],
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
      expect(assess(made, amend(document, valve, { lines: [lineOf(made, 'The valve opens'), lineOf(made, 'The gauge stays shut')] })))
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
      ['2 iron plates', 'an iron plate'], ['1 copper plate', 'an iron plate'], ['1 key', 'a second key'],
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
      ['1 iron plate', 'an iron plate'], ['1 x iron plate', 'an iron plate'], ['1 hour', 'an hour'],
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

      it('invents another name when the first one already appears in a name', () => {
        const made = create({ names: ['Harbor ' + INVENTED] })!;
        expect(made.units.find(unit => unit.id === made.control)!.text).not.toContain(INVENTED);
      });
    });
  });

  describe('what each page is about', () => {
    const change: ReviewChange = { passages: [...PASSAGES, { source: 3, text: 'The newer meter needs nine minutes. Its dial clears by itself.' }, { source: 4, text: 'It has no cover.' }],
      sources: [{ source: 3, about: ['Meter manual, second edition'] }, { source: 4, about: ['Another meter'], mustName: [['Mark IV']] }],
      excluded: [{ source: 3, scope: 'OTHER_VERSION' }, { source: 4, scope: 'NOT_STATED' }],
      requests: inventory => [{ id: 'r1', asks: QUESTION, lines: inventory.lines.filter(line => line.source < 3).map(line => line.id), limits: [] }] };
    const judged = (made: SemanticEvidenceReview, source: number, scope: SemanticSourceScope) =>
      assess(made, { ...careful(made), pages: careful(made).pages.map(row => row.source === source ? { ...row, scope } : row) });

    it('is asked of every page, without a word of what the reading made of it', () => {
      const made = review(change);
      const data = semanticEvidenceReviewData(made);
      // The page that the backend never tied to the subject, and that the reading did not either, is not asked about.
      expect(data.pages.map(page => page.source)).toEqual([1, 2, 3, 5]);
      expect(data.pages[2]).toEqual({ source: 3, about: ['Meter manual, second edition'] });
      expect(data.pages.every(page => Object.keys(page).join() === 'source,about')).toBe(true);
      expect(JSON.stringify(data)).not.toMatch(/OTHER_VERSION|nine minutes/u);
      // Without such lines the reviewer sees how the page begins.
      expect(semanticEvidenceReviewData(review({ ...change, sources: change.sources!.slice(1) })).pages[2])
        .toEqual({ source: 3, about: ['The newer meter needs nine minutes.', 'Its dial clears by itself.'] });
    });

    it('shows the lines that the reading found telling, whichever page they are of', () => {
      const telling = [{ source: 1, lines: ['A reset lasts four minutes.'] }, { source: 3, lines: ['Meter manual, second edition', 'Its dial clears by itself.'] }];
      const { pages } = semanticEvidenceReviewData(review({ ...change, sources: [{ source: 1, about: ['Meter manual'] }, ...change.sources!], telling }));
      expect(pages[0].about).toEqual(['Meter manual', 'A reset lasts four minutes.']);
      expect(pages[2].about).toEqual(['Meter manual, second edition', 'Its dial clears by itself.']);
      // They are never crowded out by what the page says at length about itself.
      const long = Array.from({ length: SEMANTIC_INVENTORY_LIMITS.about }, (_, index) => 'Heading ' + word(index));
      expect(semanticEvidenceReviewData(review({ sources: [{ source: 1, about: long }], telling })).pages[0].about)
        .toEqual([...long.slice(0, -1), 'A reset lasts four minutes.']);
    });

    it('withholds the answer when a page that the reading left out is not found to be about something else', () => {
      const made = review(change);
      for (const scope of ['OTHER_SUBJECT', 'OTHER_VERSION'] as const) expect(judged(made, 3, scope)).toEqual({ status: 'SUPPORTED' });
      for (const scope of ['APPLIES', 'NOT_STATED'] as const) expect(judged(made, 3, scope)).toEqual(invalid('READING_DISAGREES'));
    });

    it('withholds the answer when a page that it rests on is found to be about something else', () => {
      const made = review();
      for (const scope of ['OTHER_SUBJECT', 'OTHER_VERSION'] as const) expect(judged(made, 1, scope)).toEqual(invalid('READING_DISAGREES'));
      // A page that says nothing about itself is no reason to doubt what the backend established.
      expect(judged(made, 1, 'NOT_STATED')).toEqual({ status: 'SUPPORTED' });
      // One that only the reading tied to the subject needs this review to find the same.
      const pending = review({ sources: [{ source: 1, about: ['Meter'], mustName: [['Meter']] }] });
      expect(judged(pending, 1, 'APPLIES')).toEqual({ status: 'SUPPORTED' });
      expect(judged(pending, 1, 'NOT_STATED')).toEqual(invalid('READING_DISAGREES'));
      // Nothing rests on the second page here, so what it is about does not matter.
      expect(judged(review({ blocks: [BLOCKS[0]] }), 2, 'OTHER_SUBJECT')).toEqual({ status: 'SUPPORTED' });
    });

    it('returns INVALID PAGE_INVENTORY unless every page has its row, in order', () => {
      const made = review(change);
      const document = careful(made);
      const [first, ...others] = document.pages;
      for (const pages of [[], others, [...others, first], [first, first, ...others], [{ ...first, source: 9 }, ...others]]) {
        expect(assess(made, { ...document, pages })).toEqual(invalid('PAGE_INVENTORY'));
      }
    });

    it('requires the supplied page rows even when the prompt has no passages for them', () => {
      expect(SEMANTIC_EVIDENCE_INSTRUCTIONS).toContain('copy every source id from input pages, even when it has no passages.');
      const made = review(change);
      const data = semanticEvidenceReviewData(made);
      const document = careful(made);
      const passageSources = new Set(data.passages.map(passage => passage.source));
      const pageWithoutPassage = data.pages.find(page => !passageSources.has(page.source))!;
      const pages = document.pages.filter(page => page.source !== pageWithoutPassage.source);
      expect(pages).toHaveLength(data.pages.length - 1);
      expect(assess(made, document)).toEqual({ status: 'SUPPORTED' });
      expect(assess(made, { ...document, pages })).toEqual(invalid('PAGE_INVENTORY'));
    });
  });

  describe('requests and the earlier reading', () => {
    /** Two requests on a line each, and a third line that restricts the first. */
    const twoRequests = (change: ReviewChange = {}) => review({ requests: inventory => [
      { id: 'r1', asks: 'how do i reset the meter', lines: [lineIn(inventory, 'Holding'), lineIn(inventory, 'The cover must be closed')], limits: [] },
      { id: 'r2', asks: 'how long does it take', lines: [lineIn(inventory, 'A reset lasts')], limits: [] }], ...change });
    const serve = (document: Document, ...units: string[][]): Document => ({ ...document, requests: units.map((list, index) =>
      ({ request: 'r' + (index + 1), units: list, status: list.length ? 'ANSWERED' : 'NOT_ANSWERED' })) });

    it('returns INVALID REQUEST_INVENTORY unless every request has its row, in order', () => {
      const made = twoRequests();
      const document = careful(made);
      const [first, second] = document.requests;
      for (const requests of [[], [first], [second, first], [first, second, second], [first, { ...second, request: 'r9' }], [first, { ...second, request: 'q1' }]]) {
        expect(assess(made, { ...document, requests })).toEqual(invalid('REQUEST_INVENTORY'));
      }
    });

    it('puts every word of the question in a request or before the reviewer', () => {
      const asks = (question: string, ...listed: string[]) => review({ question, requests: inventory => listed.map((text, index) =>
        ({ id: 'r' + (index + 1), asks: text, lines: [lineIn(inventory, 'Holding')], limits: [] })) }).rest.map(part => part.text);
      expect(asks(QUESTION, QUESTION)).toEqual([]);
      expect(asks(QUESTION, 'How do I reset the meter', 'how long does it take')).toEqual(['and']);
      expect(asks('I own the old meter. How do I reset it, and what does that cost, roughly? Thanks!', 'how do i RESET it'))
        .toEqual(['i own the old meter', 'and what does that cost roughly', 'thanks']);
      // What is left stands on both sides of a request. The same words asked twice need two requests.
      expect(asks('For the old meter how do I reset it in winter?', 'how do I reset it')).toEqual(['for the old meter \u2026 in winter']);
      const twice = 'How do I reset the meter? After a storm, how do I reset the meter?';
      expect(asks(twice, 'How do I reset the meter')).toEqual(['after a storm how do i reset the meter']);
      expect(asks(twice, 'How do I reset the meter', 'how do I reset the meter')).toEqual(['after a storm']);
    });

    it('returns INVALID REQUEST_INVENTORY unless the rest of the question has a row for every part, in order', () => {
      const made = review({ question: 'I own the old one. How do I reset the meter? Also list the parts.', requests: inventory =>
        [{ id: 'r1', asks: 'How do I reset the meter', lines: [lineIn(inventory, 'Holding')], limits: [] }] });
      expect(semanticEvidenceReviewData(made)).toMatchObject({ rest: [['s1', 'i own the old one'], ['s3', 'also list the parts']] });
      const document = careful(made);
      const [first, second] = document.rest;
      expect(assess(made, document)).toEqual({ status: 'SUPPORTED' });
      for (const rest of [[], [first], [second, first], [first, second, second], [first, { ...second, part: 's2' }]]) {
        expect(assess(made, { ...document, rest })).toEqual(invalid('REQUEST_INVENTORY'));
      }
      expect(assess(made, { ...document, rest: [first, { ...second, asks: 'SOMETHING' }] })).toEqual({ status: 'INCOMPLETE', missing: ['also list the parts'] });
    });

    it('keeps an empty rest array and assigns no units to an open request', () => {
      expect(SEMANTIC_EVIDENCE_INSTRUCTIONS).toContain('return "rest": [] if the input has no rest field or it is empty.');
      expect(SEMANTIC_EVIDENCE_INSTRUCTIONS).toContain('NOT_ANSWERED with units: [].');
      const made = review();
      expect(semanticEvidenceReviewData(made)).not.toHaveProperty('rest');
      const document = careful(made);
      const [request] = document.requests;
      expect(document.rest).toEqual([]);
      expect(assess(made, document)).toEqual({ status: 'SUPPORTED' });
      expect(assess(made, { ...document, rest: [{ part: 'question', asks: 'NOTHING' }] })).toEqual(invalid('REQUEST_INVENTORY'));
      expect(assess(made, { ...document, requests: [{ ...request, status: 'NOT_ANSWERED' }] })).toEqual(invalid('REQUEST_UNIT'));
      expect(assess(made, { ...document, requests: [{ ...request, status: 'NOT_ANSWERED', units: [] }] }))
        .toEqual({ status: 'INCOMPLETE', missing: [QUESTION] });
    });

    it('returns INVALID REQUEST_UNIT for an answered request without a statement that was offered, and for units on an open one', () => {
      const made = twoRequests();
      const document = careful(made);
      const [first, second] = document.requests;
      for (const units of [[], ['u99'], [made.inventory.lines[0].id], [...realUnits(made), ''], [made.control, made.contrast!.unit]]) {
        expect(assess(made, { ...document, requests: [first, { ...second, units }] })).toEqual(invalid('REQUEST_UNIT'));
      }
      expect(assess(made, { ...document, requests: [first, { ...second, status: 'NOT_ANSWERED' }] })).toEqual(invalid('REQUEST_UNIT'));
    });

    it('returns INVALID READING_DISAGREES when no answer to a request rests on a line the reading found for it', () => {
      const made = twoRequests();
      const [hold, minutes, cover] = realUnits(made);
      expect(assess(made, serve(careful(made), [hold], [minutes]))).toEqual({ status: 'SUPPORTED' });
      expect(assess(made, serve(careful(made), [hold, cover], [minutes, hold]))).toEqual({ status: 'SUPPORTED' });
      // The reviewer finds the second request answered on a line the reading did not tie to it.
      expect(assess(made, serve(careful(made), [hold], [cover]))).toEqual(invalid('READING_DISAGREES'));
      const elsewhere = amend(careful(made), minutes, support(made, minutes, [lineOf(made, 'Holding')]));
      expect(assess(made, serve(elsewhere, [hold], [minutes]))).toEqual(invalid('READING_DISAGREES'));
    });

    it('limits a conservative answer to the question: every statement serves a request and rests on a line the reading found', () => {
      const made = twoRequests({ requireRequestScope: true });
      const [hold, minutes, cover] = realUnits(made);
      expect(assess(made, serve(careful(made), [hold, cover], [minutes]))).toEqual({ status: 'SUPPORTED' });
      expect(assess(made, serve(careful(made), [hold], [minutes]))).toEqual(invalid('UNREQUESTED_CONTENT', cover));
      // Without the limit a supported statement may stand beside the answer.
      expect(assess(twoRequests(), serve(careful(made), [hold], [minutes]))).toEqual({ status: 'SUPPORTED' });
      // It is said to serve a request, on a line the reading tied to none.
      const apart = twoRequests({ requireRequestScope: true, requestLinesOnly: true, requests: inventory => [
        { id: 'r1', asks: 'how do i reset the meter', lines: [lineIn(inventory, 'Holding')], limits: [] },
        { id: 'r2', asks: 'how long does it take', lines: [lineIn(inventory, 'A reset lasts')], limits: [] }] });
      expect(assess(apart, serve(careful(apart), [hold, cover], [minutes]))).toEqual(invalid('READING_DISAGREES', cover));
    });

    it('takes a figure of a conservative answer only from a line that the reading found', () => {
      const answer = { blocks: [{ block: 1, text: 'The reset takes 5 minutes.', citations: [1] }],
        passages: [{ source: 1, text: 'A reset lasts a while. The cover weighs 5 grams.' }],
        requests: (inventory: SemanticEvidenceInventory) => [{ id: 'r1', asks: 'how long does it take', lines: [lineIn(inventory, 'A reset lasts')], limits: [] }] };
      const conservative = review({ ...answer, requireRequestScope: true, requestLinesOnly: true });
      expect(assess(conservative, approving(conservative))).toEqual(invalid('NUMERIC_MISMATCH', realUnits(conservative)[0]));
      const open = review(answer);
      expect(assess(open, approving(open))).toEqual({ status: 'SUPPORTED' });
    });

    it('takes what stands apart from the answering line from a page that the reading used, and from no other', () => {
      const pages = { blocks: [{ block: 1, text: 'The reset lasts a while. The cover weighs 5 grams.', citations: [1, 2] }],
        requests: (inventory: SemanticEvidenceInventory) => [{ id: 'r1', asks: 'how long does it take', lines: [lineIn(inventory, 'A reset lasts')], limits: [] }] };
      const cover = 'The cover weighs 5 grams.';
      const same = review({ ...pages, blocks: [{ ...pages.blocks[0], citations: [1] }], passages: [{ source: 1, text: 'A reset lasts a while.' }, { source: 1, text: cover }], requireRequestScope: true });
      expect(assess(same, approving(same))).toEqual({ status: 'SUPPORTED' });
      const other = review({ ...pages, passages: [{ source: 1, text: 'A reset lasts a while.' }, { source: 2, text: cover }], requireRequestScope: true });
      expect(assess(other, approving(other)).status).not.toBe('SUPPORTED');
    });

    it('returns INVALID CONDITION_DROPPED when no statement of the answer names a line that the reading found to restrict it', () => {
      const requests = (inventory: SemanticEvidenceInventory) => [{ id: 'r1', asks: 'how do i reset the meter',
        lines: [lineIn(inventory, 'Holding'), lineIn(inventory, 'The cover must be closed')], limits: [lineIn(inventory, 'dry rooms')] }];
      const made = review({ requests });
      const cover = unitOf(made, 'Close the cover');
      expect(assess(made, careful(made))).toEqual(invalid('CONDITION_DROPPED'));
      const kept = amend(careful(made), cover, { lines: [lineOf(made, 'The cover must be closed'), lineOf(made, 'dry rooms')], limits: 'KEPT' });
      expect(assess(made, kept)).toEqual({ status: 'SUPPORTED' });
      // The line of a statement the reviewer refuses keeps nothing, and the refusal itself decides.
      expect(assess(made, amend(kept, cover, { limits: 'LOST', verdict: 'UNSUPPORTED' })))
        .toEqual({ status: 'REJECTED', verdict: 'UNSUPPORTED', reason: 'CONDITION_DROPPED', unit: cover });
    });

    it('requires every witness for a restriction stated once in the answer', () => {
      const question = 'When can the signal arm lock?';
      const made = review({
        question,
        passages: [{ source: 1, text: 'The signal arm can lock if it has stayed still. Moving the arm prevents it from locking.' }],
        blocks: [{ block: 1, text: 'The signal arm can lock only if it has not moved.', citations: [1] }],
        requests: inventory => {
          const trigger = lineIn(inventory, 'has stayed still');
          return [{ id: 'r1', asks: question, lines: [trigger], limits: [trigger, lineIn(inventory, 'prevents it from locking')] }];
        }
      });
      const [unit] = realUnits(made);
      const [trigger, consequence] = made.requests[0].limits;
      const row = support(made, unit, [trigger, consequence]);

      expect(SEMANTIC_EVIDENCE_INSTRUCTIONS).toContain('Name every listed restriction id in a supported unit that keeps the restriction.');
      expect(assess(made, amend(approving(made), unit, { ...row, limits: 'KEPT' }))).toEqual({ status: 'SUPPORTED' });
      expect(assess(made, amend(approving(made), unit, { ...row, limits: 'KEPT', lines: [trigger] }))).toEqual(invalid('CONDITION_DROPPED'));
    });
  });
});
