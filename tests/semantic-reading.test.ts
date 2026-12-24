import { describe, expect, it } from '@jest/globals';
import { SEMANTIC_CONTROL_TEMPLATES, semanticControl } from '../src/shared/evidence/semanticControls.js';
import { SEMANTIC_READING_LIMITS, SEMANTIC_READING_SCHEMA, assessSemanticReading, createSemanticInventory, createSemanticReadingRequest,
  semanticReadingData } from '../src/shared/evidence/semanticReading.js';
import type { SemanticEvidencePassage, SemanticEvidenceSource, SemanticReadingDocument, SemanticReadingRequest } from '../src/shared/evidence/semanticReading.js';

/**
 * The reading of the evidence that is requested before an answer exists. A
 * workshop manual stands in for any domain.
 */
type Row = SemanticReadingDocument['requests'][number];
const BINDING = 'c4a1f09b7e2d5a86c4a1f09b7e2d5a86';
const INVENTED = semanticControl(BINDING, SEMANTIC_CONTROL_TEMPLATES.questions, [])!;
const QUESTION = 'I moved here today. How do I reset the meter and how long does it take?';
const PASSAGES: SemanticEvidencePassage[] = [
  { source: 1, text: 'Holding the red button clears the dial. A reset lasts four minutes. Never reset it while a tap runs.' },
  { source: 2, text: 'A reset of the older meter lasts nine minutes.', context: ['Older meters'] }
];
const SOURCES: SemanticEvidenceSource[] = [{ source: 1, about: ['Meter Mark IV manual', 'This manual covers the Mark IV.'] },
  { source: 2, about: ['Meter Mark II manual'] }];

function request(change: { question?: string; binding?: string; passages?: SemanticEvidencePassage[]; sources?: SemanticEvidenceSource[];
  subject?: Parameters<typeof createSemanticReadingRequest>[0]['subject'] } = {}): SemanticReadingRequest {
  const made = create(change);
  if (!made) throw new Error('The fixture reading was refused.');
  return made;
}
function create(change: Parameters<typeof request>[0] = {}) {
  const inventory = createSemanticInventory(change.passages ?? PASSAGES, change.sources ?? SOURCES);
  return inventory && createSemanticReadingRequest({ binding: change.binding ?? BINDING, question: change.question ?? QUESTION, inventory, subject: change.subject });
}
/** The page of the backend, which says that it is about something else. */
const decoyRow = (made: SemanticReadingRequest) => ({ source: made.decoy.source, lines: made.decoy.about.map(line => line.id), scope: 'OTHER_SUBJECT' as const });
const row = (segment: string, asks: string, change: Partial<Row> = {}): Row => ({ segment, asks, lines: [], limits: [], status: 'CONTEXT', ...change });
/** What a careful reader returns for the fixture question: the second page is about another meter. */
function careful(made: SemanticReadingRequest): SemanticReadingDocument {
  return { binding: made.binding,
    sources: [{ source: 1, lines: ['a1', 'a2'], scope: 'APPLIES' }, { source: 2, lines: ['a3'], scope: 'OTHER_VERSION' }, decoyRow(made)],
    requests: [row('q1', 'I moved here today'),
      row('q2', 'How do I reset the meter', { lines: ['e1'], limits: [{ line: 'e3', words: 'while a tap runs' }], status: 'STATED' }),
      row('q2', 'how long does it take', { lines: ['e2'], status: 'STATED' }),
      row('q3', INVENTED.text, { status: 'NOT_STATED' })], conflicts: [],
    things: [{ thing: 'red button', lines: ['e1'] }, { thing: 'older meter', lines: ['e4'] }], refers: [{ line: 'e3', word: 'it', things: ['dial'] }] };
}
const withRow = (document: SemanticReadingDocument, index: number, change: Partial<Row>) =>
  ({ ...document, requests: document.requests.map((item, at) => at === index ? { ...item, ...change } : item) });
const withSource = (document: SemanticReadingDocument, index: number, change: Partial<SemanticReadingDocument['sources'][number]>) =>
  ({ ...document, sources: document.sources.map((item, at) => at === index ? { ...item, ...change } : item) });
const invalid = (reason: string) => ({ status: 'INVALID', reason });

describe('semantic reading request', () => {
  it('splits the question on structure and adds one question that nothing answers, last', () => {
    const made = request();
    expect(made.segments).toEqual([{ id: 'q1', text: 'I moved here today.' }, { id: 'q2', text: 'How do I reset the meter and how long does it take?' },
      { id: 'q3', text: INVENTED.text }]);
    expect(made.control).toBe('q3');
  });

  it('shows the question, what each page says it is about and the evidence, and no answer', () => {
    const made = request();
    const data = semanticReadingData(made);
    expect(Object.keys(data)).toEqual(['binding', 'question', 'sources', 'passages']);
    expect(data.question.map(([id]) => id)).toEqual(['q1', 'q2', 'q3']);
    expect(data.sources).toEqual([{ source: 1, about: [['a1', 'Meter Mark IV manual'], ['a2', 'This manual covers the Mark IV.']] },
      { source: 2, about: [['a3', 'Meter Mark II manual']] }, { source: 3, about: made.decoy.about.map(line => [line.id, line.text]) }]);
    expect(made.decoy.about.map(line => line.id)).toEqual(['a4', 'a5']);
    expect(JSON.stringify(data)).not.toMatch(/decoy|control/iu);
    expect(data.passages).toEqual([
      { source: 1, blocks: [[['e1', 'Holding the red button clears the dial.'], ['e2', 'A reset lasts four minutes.'], ['e3', 'Never reset it while a tap runs.']]] },
      { source: 2, context: ['Older meters'], blocks: [[['e4', 'A reset of the older meter lasts nine minutes.']]] }]);
    // What the backend could not establish by itself stays with the backend.
    const pending = semanticReadingData(request({ sources: [{ ...SOURCES[0], mustName: [['Mark IV']] }, SOURCES[1]] }));
    expect(JSON.stringify(pending)).not.toContain('mustName');
  });

  it('shows the lines of one paragraph, row or item together, so that a rule stays with its own thing', () => {
    const { passages } = semanticReadingData(request({ passages: [{ source: 1, text: 'The pump runs on oil. It needs a filter.\n\nThe fan runs on air. It needs none.' }], sources: [] }));
    expect(passages).toEqual([{ source: 1, blocks: [[['e1', 'The pump runs on oil.'], ['e2', 'It needs a filter.']], [['e3', 'The fan runs on air.'], ['e4', 'It needs none.']]] }]);
  });

  it('ends no sentence at a period inside the name of the subject', () => {
    const name = 'Super Smash Bros. Ultimate';
    const question = 'How do I unlock Ness in ' + name + '? I am new.';
    const passages = [{ source: 1, text: 'In ' + name + ', Ness joins after four matches. The Bros. Ultimate badge is another matter.' }];
    const split = (names?: string[]) => {
      const inventory = createSemanticInventory(passages, [], names)!;
      return { asked: createSemanticReadingRequest({ binding: BINDING, question, inventory, names })!.segments.slice(0, -1).map(segment => segment.text),
        lines: inventory.lines.map(line => line.text) };
    };
    // Without the name, the first part would ask "How do I unlock Ness in Super Smash Bros."
    expect(split().asked).toHaveLength(3);
    expect(split([name])).toEqual({ asked: ['How do I unlock Ness in ' + name + '?', 'I am new.'],
      lines: ['In ' + name + ', Ness joins after four matches.', 'The Bros.', 'Ultimate badge is another matter.'] });
  });

  it('joins the shortest neighbouring sentences of a long question and keeps every word', () => {
    const parts = Array.from({ length: 20 }, (_, index) => 'Where is part ' + String.fromCharCode(97 + index).repeat(3) + '?');
    const made = request({ question: parts.join(' ') });
    expect(made.segments).toHaveLength(SEMANTIC_READING_LIMITS.segments);
    expect(made.segments.slice(0, -1).map(segment => segment.text).join(' ')).toBe(parts.join(' '));
  });

  it.each([
    ['a blank question', { question: '  ' }], ['a question without a word', { question: '?!' }],
    ['a question over the length limit', { question: 'a'.repeat(SEMANTIC_READING_LIMITS.question + 1) }], ['a short binding', { binding: 'abc123' }]
  ])('refuses %s', (_label, change) => {
    expect(create(change)).toBeUndefined();
  });

  it.each([
    ['the question', { question: 'Where is the ' + INVENTED.name + '?' }],
    ['the evidence', { passages: [{ source: 1, text: 'The ' + INVENTED.name + ' rests here.' }] }],
    ['a heading', { passages: [{ source: 1, text: 'It rests here.', context: [INVENTED.name] }] }],
    ['a title', { sources: [{ source: 1, about: ['The ' + INVENTED.name.toUpperCase()] }] }]
  ])('invents another name when the first one already appears in %s', (_label, change) => {
    const made = create(change)!;
    expect(made.segments.find(segment => segment.id === made.control)!.text).not.toContain(INVENTED.name);
    expect(JSON.stringify(made.decoy)).not.toContain(INVENTED.name);
  });

  it('lists one page more, which is about nothing the question names, or about another version where the request names one', () => {
    const invented = request().decoy;
    expect(invented.source).toBe(3);
    expect(invented.about.map(line => line.text).join(' ')).not.toMatch(/meter|[{}]/iu);
    const versioned = request({ subject: { name: 'Meter Mark IV', version: '2.1' } }).decoy.about.map(line => line.text).join(' ');
    expect(versioned).toMatch(/Meter Mark IV/u);
    expect(versioned).toMatch(/version \d+\.1\b/u);
    expect(versioned).not.toMatch(/version 2\.1\b/u);
  });

  it('publishes a closed schema in which the lines come before the result', () => {
    const { properties } = SEMANTIC_READING_SCHEMA as unknown as { properties: Record<string, { items: { properties: object; additionalProperties: boolean } }> };
    expect(SEMANTIC_READING_SCHEMA).toMatchObject({ type: 'object', additionalProperties: false,
      required: ['binding', 'sources', 'things', 'refers', 'requests', 'conflicts'] });
    expect(Object.keys(properties.sources.items.properties)).toEqual(['source', 'lines', 'scope']);
    expect(Object.keys(properties.requests.items.properties)).toEqual(['segment', 'asks', 'lines', 'limits', 'status']);
    for (const name of ['sources', 'things', 'refers', 'requests', 'conflicts']) expect(properties[name].items.additionalProperties).toBe(false);
  });
});

describe('semantic reading assessment', () => {
  const kept = (made: SemanticReadingRequest, response: unknown) => {
    const outcome = assessSemanticReading(made, response);
    if (outcome.status !== 'STATED') throw new Error('The fixture reading was not kept: ' + JSON.stringify(outcome));
    return outcome;
  };

  it('returns what the question asks, the lines that state and restrict it, and the sources left out', () => {
    const made = request();
    expect(assessSemanticReading(made, careful(made))).toEqual({ status: 'STATED', excluded: [{ source: 2, scope: 'OTHER_VERSION' }],
      // The lines that say what each page is about go to the review of the answer, without what this reading made of them.
      telling: [{ source: 1, lines: ['Meter Mark IV manual', 'This manual covers the Mark IV.'] }, { source: 2, lines: ['Meter Mark II manual'] }],
      requests: [{ id: 'r1', asks: 'How do I reset the meter', lines: ['e1'], conditions: ['k1'], question: true }, { id: 'r2', asks: 'how long does it take', lines: ['e2'], conditions: [], question: true }],
      open: [], conflicts: [], conditions: [{ id: 'k1', line: 'e3', source: 1, text: 'while a tap runs' }],
      // The page about the older meter is left out, and with it what it speaks of.
      things: [{ id: 't1', name: 'red button', lines: ['e1'] }], refers: [{ line: 'e3', word: 'it', things: ['dial'] }] });
    // A name that only such a page has is none of the others' either.
    expect(kept(made, { ...careful(made), things: [{ thing: 'older meter', lines: ['e1'] }], refers: [{ line: 'e3', word: 'it', things: ['older meter'] }] })).toMatchObject({ things: [], refers: [] });
  });

  it('takes the words of a restriction only as the page has them, and otherwise its whole line', () => {
    const made = request();
    const restricted = (...limits: Row['limits']) => {
      const { conditions, requests } = kept(made, withRow(careful(made), 1, { limits }));
      return { texts: conditions.map(condition => condition.text), ids: requests[0].conditions };
    };
    const whole = 'Never reset it while a tap runs.';
    for (const words of ['while a tap runs', 'WHILE a tap runs']) expect(restricted({ line: 'e3', words })).toEqual({ texts: [words], ids: ['k1'] });
    // Words that stand nowhere, words of another line, one word and none: no text of a model reaches a later request.
    for (const words of ['only at night', 'clears the dial', 'Never', '', 'tap a while runs']) expect(restricted({ line: 'e3', words })).toEqual({ texts: [whole], ids: ['k1'] });
    // One line can hold two restrictions. The same one named twice is one.
    expect(restricted({ line: 'e3', words: 'while a tap runs' }, { line: 'e3', words: 'Never reset it' }, { line: 'e3', words: 'while a tap runs' }))
      .toEqual({ texts: ['while a tap runs', 'Never reset it'], ids: ['k1', 'k2'] });
  });

  it('keeps what the page speaks of by a name that stands in it, with every line of a run', () => {
    const passages = [{ source: 1, text: 'The pump runs on oil. It needs a filter.\n\nThe fan runs on air. It needs none.' }, { source: 2, text: 'A spare pump rests here.' }];
    const made = request({ question: 'What does the pump need?', passages, sources: [] });
    const reply = (things: SemanticReadingDocument['things'], refers: SemanticReadingDocument['refers'] = []): SemanticReadingDocument => ({ binding: made.binding, things, refers, conflicts: [],
      sources: [{ source: 1, lines: [], scope: 'APPLIES' }, { source: 2, lines: [], scope: 'APPLIES' }, decoyRow(made)],
      requests: [row('q1', 'What does the pump need', { lines: ['e2'], status: 'STATED' }), row('q2', '', { status: 'NOT_STATED' })] });
    const things = (...rows: SemanticReadingDocument['things']) => kept(made, reply(rows)).things.map(({ name, lines }) => [name, lines]);
    expect(things({ thing: 'The pump', lines: ['e1-e2'] }, { thing: 'fan', lines: ['e3', 'e4'] })).toEqual([['The pump', ['e1', 'e2']], ['fan', ['e3', 'e4']]]);
    // A run ends with the page it starts on, and one name is one thing.
    expect(things({ thing: 'pump', lines: ['e2-e5'] }, { thing: 'PUMP', lines: ['e1', 'e5'] })).toEqual([['pump', ['e2', 'e3', 'e4', 'e1', 'e5']]]);
    // A name that the page does not have, a line that was not offered and a name without a line are left out. They refuse nothing.
    expect(things({ thing: 'The brass pump', lines: ['e1'] }, { thing: 'fan', lines: ['e9', 'e4-e3', 'a1'] }, { thing: 'air', lines: [] }, { thing: '...', lines: ['e1'] }, { thing: 'x'.repeat(200), lines: ['e1'] })).toEqual([]);
    const refers = (...rows: SemanticReadingDocument['refers']) => kept(made, reply([], rows)).refers;
    expect(refers({ line: 'e2', word: 'It', things: ['The pump'] }, { line: 'e4', word: 'it', things: ['The fan', 'the pump'] })).toHaveLength(2);
    expect(refers({ line: 'e2', word: 'he', things: ['The pump'] }, { line: 'e9', word: 'it', things: ['The pump'] }, { line: 'e2', word: 'it', things: ['the brass pump'] },
      { line: 'e2', word: 'it', things: [] })).toEqual([]);
  });

  it('passes over what a page says about itself where evidence is listed, and refuses an id that was never offered', () => {
    const made = request();
    const reply = careful(made);
    const [decoyId] = made.decoy.about.map(line => line.id);
    for (const beside of ['a1', 'a3', decoyId]) {
      expect(assessSemanticReading(made, withRow(reply, 1, { lines: [beside, 'e1'] }))).toEqual(assessSemanticReading(made, reply));
      expect(assessSemanticReading(made, withRow(reply, 1, { lines: ['e1', 'e1'], limits: [...reply.requests[1].limits, { line: beside, words: 'anything' }] }))).toEqual(assessSemanticReading(made, reply));
      // Alone it states nothing.
      expect(assessSemanticReading(made, withRow(reply, 1, { lines: [beside] }))).toMatchObject({ status: 'STATED', open: [{ text: 'How do I reset the meter' }], requests: [{ asks: 'how long does it take' }] });
      expect(assessSemanticReading(made, { ...reply, conflicts: [{ lines: [beside, 'e1'] }] })).toEqual(assessSemanticReading(made, reply));
    }
    expect(assessSemanticReading(made, withRow(reply, 1, { lines: [decoyId, 'evidence'] }))).toEqual(invalid('READING_REFERENCE'));
  });

  it('lets a segment speak for itself where its words were not repeated as written', () => {
    const made = request();
    const reply = careful(made);
    for (const asks of ['', '...', 'How do I open the meter', 'I moved here today']) {
      expect(kept(made, withRow(reply, 1, { asks })).requests.map(item => item.asks)).toEqual(['How do I reset the meter and how long does it take?', 'how long does it take']);
    }
    // Words that ask for nothing need no evidence, and evidence beside them makes them no request.
    for (const change of [{ asks: '' }, { asks: '', lines: ['e1'] }, { lines: ['e2'], limits: [{ line: 'e3', words: '' }] }]) expect(assessSemanticReading(made, withRow(reply, 0, change))).toEqual(assessSemanticReading(made, reply));
    expect(assessSemanticReading(made, { ...reply, requests: [reply.requests[0], row('q2', ''), reply.requests[3]] })).toEqual(invalid('NO_REQUEST'));
  });

  it('knows a segment by its words where a reply repeats them in place of the id', () => {
    const made = request();
    const reply = careful(made);
    const text = new Map(made.segments.map(segment => [segment.id, segment.text]));
    const inWords = { ...reply, requests: reply.requests.map(item => ({ ...item, segment: item.segment === 'q2' ? item.asks : text.get(item.segment)! })) };
    expect(assessSemanticReading(made, inWords)).toEqual(assessSemanticReading(made, reply));
    // The order still holds, every segment still needs its row, and words of no segment name none.
    const [first, second, third, last] = inWords.requests;
    for (const requests of [[second, first, third, last], [first, last], [first, second, third], [first, { ...second, segment: 'How do I open the meter' }, third, last], [{ ...first, segment: '' }, second, third, last]]) {
      expect(assessSemanticReading(made, { ...inWords, requests })).toEqual(invalid('SEGMENT_INVENTORY'));
    }
    // The question that nothing answers is known by its words as well.
    expect(assessSemanticReading(made, { ...inWords, requests: [first, second, third, { ...last, status: 'STATED', lines: ['e1'] }] })).toEqual(invalid('READING_CONTROL'));
  });

  it('counts no line of a source that is about something else', () => {
    const made = request();
    // The only line for the second request is on the page about the older meter.
    const limits = [{ line: 'e4', words: 'nine minutes' }];
    const elsewhere = withRow(careful(made), 2, { lines: ['e4'], limits });
    expect(kept(made, elsewhere)).toMatchObject({ open: [{ text: 'how long does it take', question: true }], requests: [{ id: 'r1' }], conditions: [{ line: 'e3' }] });
    expect(assessSemanticReading(made, withRow(elsewhere, 1, { lines: ['e4'] }))).toEqual({ status: 'NOT_STATED', missing: ['How do I reset the meter', 'how long does it take'],
      excluded: [{ source: 2, scope: 'OTHER_VERSION' }] });
    const both = assessSemanticReading(made, withRow(careful(made), 2, { lines: ['e2', 'e4'], limits }));
    expect(both).toMatchObject({ status: 'STATED', requests: [{}, { lines: ['e2'], conditions: [] }] });
    const outside = withSource(careful(made), 0, { scope: 'OTHER_SUBJECT' });
    expect(assessSemanticReading(made, outside)).toEqual({ status: 'OUT_OF_SCOPE',
      excluded: [{ source: 1, scope: 'OTHER_SUBJECT' }, { source: 2, scope: 'OTHER_VERSION' }] });
  });

  it('leaves a page out only for a line that shows why', () => {
    const made = request();
    const unexplained = withSource(careful(made), 1, { lines: [] });
    expect(assessSemanticReading(made, unexplained)).toMatchObject({ status: 'STATED', excluded: [] });
    // Where the backend itself could not tell what the page is about, it stays out without a line that names the subject.
    const pending = request({ sources: [SOURCES[0], { ...SOURCES[1], mustName: [['Mark IV']] }] });
    expect(assessSemanticReading(pending, withSource(careful(pending), 1, { lines: [] }))).toMatchObject({ status: 'STATED', excluded: [{ source: 2 }] });
  });

  it('takes the words of a request in the order of the question, with other words between them', () => {
    const made = request({ question: 'When and where do I reset the meter?' });
    const asked = (...asks: string[]) => kept(made, { binding: made.binding, sources: careful(made).sources, things: [], refers: [], conflicts: [],
      requests: [...asks.map(text => row('q1', text, { lines: ['e1'], status: 'STATED' })), row('q2', made.segments[1].text, { status: 'NOT_STATED' })] }).requests.map(item => item.asks);
    expect(asked('When do I reset the meter', 'where do I reset the meter')).toEqual(['When do I reset the meter', 'where do I reset the meter']);
    for (const other of ['reset the meter when', 'When do I never reset the meter']) expect(asked(other)).toEqual(['When and where do I reset the meter?']);
  });

  it('names every part of the question that is stated nowhere, and marks one that is stated in part', () => {
    const made = request();
    const open = kept(made, withRow(careful(made), 1, { status: 'NOT_STATED' }));
    // The other part stays answerable.
    expect(open).toMatchObject({ open: [{ text: 'How do I reset the meter', question: true }], requests: [{ id: 'r1', asks: 'how long does it take', lines: ['e2'] }], conditions: [] });
    // A part without a line in scope is stated nowhere, whatever the status says.
    for (const status of ['STATED', 'PARTLY', 'NOT_STATED'] as const) {
      expect(assessSemanticReading(made, withRow(withRow(careful(made), 1, { status: 'NOT_STATED' }), 2, { lines: [], status })))
        .toEqual({ status: 'NOT_STATED', missing: ['How do I reset the meter', 'how long does it take'], excluded: [{ source: 2, scope: 'OTHER_VERSION' }] });
    }
    expect(kept(made, withRow(careful(made), 2, { status: 'PARTLY' })).requests).toEqual([{ id: 'r1', asks: 'How do I reset the meter', lines: ['e1'], conditions: ['k1'], question: true },
      { id: 'r2', asks: 'how long does it take', lines: ['e2'], conditions: [], partly: true, question: true }]);
  });

  it('keeps a source in use that shows no scope, unless the backend asked for one', () => {
    const made = request();
    const unsure = withSource(careful(made), 0, { lines: [], scope: 'NOT_STATED' });
    expect(assessSemanticReading(made, unsure)).toMatchObject({ status: 'STATED', excluded: [{ source: 2, scope: 'OTHER_VERSION' }] });
    const pending = request({ sources: [{ ...SOURCES[0], mustName: [['Mark IV', 'Mark 4'], ['Meter']] }, SOURCES[1]] });
    const open = (change: Parameters<typeof withSource>[2]) => assessSemanticReading(pending, withSource(careful(pending), 0, change)).status;
    expect(open({})).toBe('STATED');
    // One cited line must hold a name of each entry. Saying that it applies is not enough.
    for (const change of [{ lines: [] }, { lines: ['a2'] }, { lines: ['e1'] }, { lines: ['a1'], scope: 'NOT_STATED' as const }]) expect([change, open(change)]).toEqual([change, 'OUT_OF_SCOPE']);
    // The names may stand in different lines, as whole words.
    expect(assessSemanticReading(request({ sources: [{ source: 1, about: ['Meter care', 'Mark IV notes'], mustName: [['Mark IV'], ['Meter']] }, { ...SOURCES[1] }] }),
      careful(request())).status).toBe('STATED');
    expect(assessSemanticReading(request({ sources: [{ source: 1, about: ['Mark IVb', 'Meters'], mustName: [['Mark IV']] }, { ...SOURCES[1] }] }),
      careful(request())).status).toBe('OUT_OF_SCOPE');
  });

  it('reports a conflict only between lines that apply and bear on the question', () => {
    const made = request();
    const conflicting = (lines: string[], base = careful(made), on = made) => assessSemanticReading(on, { ...base, conflicts: [{ lines }] });
    // It goes to the answer, which has to give every side.
    expect(conflicting(['e1', 'e2'])).toMatchObject({ status: 'STATED', conflicts: [['e1', 'e2']] });
    expect(conflicting(['e1', 'e2'], withRow(careful(made), 2, { lines: [], status: 'NOT_STATED' }))).toMatchObject({ status: 'STATED', conflicts: [['e1', 'e2']] });
    // A reading that leaves out a page the backend had tied to the subject, and still finds it in conflict, contradicts itself. Nobody can give both sides.
    expect(conflicting(['e2', 'e4'])).toEqual({ status: 'CONFLICTING', lines: ['e2', 'e4'] });
    // A page of unresolved subject is left out for good. What it says disputes nothing.
    const unresolved = request({ sources: [SOURCES[0], { ...SOURCES[1], mustName: [['Mark IV']] }] });
    expect(conflicting(['e2', 'e4'], careful(unresolved), unresolved)).toMatchObject({ status: 'STATED', conflicts: [] });
    const aside = withRow(withRow(careful(made), 1, { limits: [] }), 2, { lines: ['e1'] });
    // One that the question does not touch is kept as well: a statement of the answer can still rest on one side of it.
    expect(conflicting(['e3', 'e2'], aside)).toMatchObject({ status: 'STATED', conflicts: [['e3', 'e2']] });
    // Fewer than two lines are no conflict. A line that was never offered is no evidence of one.
    for (const lines of [['e1'], [], ['e1', 'e1'], ['a1', 'e1']]) expect(conflicting(lines)).toMatchObject({ status: 'STATED', conflicts: [] });
    expect(conflicting(['e1', 'e99'])).toEqual(invalid('READING_REFERENCE'));
  });

  it.each<[string, string, (document: SemanticReadingDocument, made: SemanticReadingRequest) => unknown]>([
    ['READING_SCHEMA', 'no reply', () => undefined],
    ['READING_SCHEMA', 'an added answer', document => ({ ...document, answer: 'Hold the red button.' })],
    ['READING_SCHEMA', 'a scope outside the closed set', document => withSource(document, 0, { scope: 'MAYBE' as never })],
    ['READING_BINDING', 'the binding of another request', document => ({ ...document, binding: 'd5b2e10c8f3a6b97d5b2e10c8f3a6b97' })],
    ['SOURCE_INVENTORY', 'a missing source', document => ({ ...document, sources: document.sources.slice(1) })],
    ['SOURCE_INVENTORY', 'the page of the backend left out', document => ({ ...document, sources: document.sources.slice(0, -1) })],
    ['SOURCE_INVENTORY', 'sources out of order', document => ({ ...document, sources: [...document.sources].reverse() })],
    ['READING_REFERENCE', 'a scope shown by a line of another source', document => withSource(document, 0, { lines: ['a3'] })],
    ['READING_REFERENCE', 'a scope shown by a line that was never offered', document => withSource(document, 0, { lines: ['a9'] })],
    ['SEGMENT_INVENTORY', 'no request', document => ({ ...document, requests: [] })],
    ['SEGMENT_INVENTORY', 'a segment left out', document => ({ ...document, requests: document.requests.filter(item => item.segment !== 'q1') })],
    ['SEGMENT_INVENTORY', 'the invented question left out', document => ({ ...document, requests: document.requests.slice(0, -1) })],
    ['SEGMENT_INVENTORY', 'segments out of order', document => ({ ...document, requests: [document.requests[1], document.requests[0], ...document.requests.slice(2)] })],
    ['SEGMENT_INVENTORY', 'an unknown segment', document => withRow(document, 0, { segment: 'q9' })],
    ['READING_REFERENCE', 'a line that was never offered', document => withRow(document, 1, { lines: ['e1', 'e99'] })],
    ['READING_REFERENCE', 'a restriction that was never offered', document => withRow(document, 1, { limits: [{ line: 'e99', words: 'while a tap runs' }] })],
    ['READING_SCHEMA', 'a restriction without its line', document => withRow(document, 1, { limits: ['e3'] as never })],
    ['READING_CONTROL', 'the invented question found stated', document => withRow(document, 3, { lines: ['e1'], status: 'STATED' })],
    ['READING_CONTROL', 'the invented question found stated in part', document => withRow(document, 3, { status: 'PARTLY' })],
    ['READING_CONTROL', 'the page about something else found to apply', document => withSource(document, 2, { scope: 'APPLIES' })],
    ['QUESTION_AS_CONTEXT', 'a whole question called background', document => ({ ...document, requests: [
      row('q1', 'I moved here today', { lines: ['e1'], status: 'STATED' }), row('q2', 'How do I reset the meter and how long does it take'), document.requests[3]] })],
    ['NO_REQUEST', 'nothing but background', document => ({ ...document, requests: [row('q1', 'I moved here today'), row('q2', 'How do I reset the meter'), document.requests[3]] })]
  ])('returns INVALID %s for %s', (reason, _label, change) => {
    const made = request();
    expect(assessSemanticReading(made, careful(made)).status).toBe('STATED');
    expect(assessSemanticReading(made, change(careful(made), made))).toEqual(invalid(reason));
  });

  it('asks nothing more of the page about something else than that it does not apply', () => {
    const made = request();
    for (const change of [{ scope: 'OTHER_VERSION' as const }, { scope: 'NOT_STATED' as const, lines: [] }, { lines: ['e1', 'a1', 'a1'] }]) {
      expect(assessSemanticReading(made, withSource(careful(made), 2, change))).toEqual(assessSemanticReading(made, careful(made)));
    }
    // With every real page left out it does not count as one that applies.
    expect(assessSemanticReading(made, withSource(careful(made), 0, { scope: 'OTHER_SUBJECT' })).status).toBe('OUT_OF_SCOPE');
  });

  it('takes the lines of a long procedure for one request', () => {
    const text = Array.from({ length: 28 }, (_, index) => 'Turn the valve named ' + String.fromCharCode(97 + index % 26).repeat(4 + Math.floor(index / 26)) + '.').join(' ');
    const made = request({ question: 'How do I drain the tank?', passages: [{ source: 1, text }], sources: [] });
    const lines = made.inventory.lines.map(line => line.id);
    expect(lines).toHaveLength(28);
    expect(assessSemanticReading(made, { binding: made.binding, sources: [{ source: 1, lines: [], scope: 'APPLIES' }, decoyRow(made)],
      things: [], refers: [], conflicts: [],
      requests: [row('q1', 'How do I drain the tank', { lines, status: 'STATED' }), row('q2', made.segments[1].text, { status: 'NOT_STATED' })] }))
      .toMatchObject({ status: 'STATED', requests: [{ lines }] });
  });

  it('bounds what one reply may list', () => {
    const text = Array.from({ length: SEMANTIC_READING_LIMITS.lines + 6 }, (_, index) => 'Shelf ' + String.fromCharCode(97 + index % 26).repeat(2 + Math.floor(index / 26)) + ' holds a spare.').join(' ');
    const made = request({ question: 'Where are the spares?', passages: [{ source: 1, text }], sources: [] });
    const ids = made.inventory.lines.map(line => line.id);
    const reply = (change: Partial<Row>): SemanticReadingDocument => ({ binding: made.binding, sources: [{ source: 1, lines: [], scope: 'APPLIES' }, decoyRow(made)],
      requests: [row('q1', 'Where are the spares', { lines: ids.slice(0, 1), status: 'STATED', ...change }),
        row('q2', made.segments[1].text, { status: 'NOT_STATED' })], things: [], refers: [], conflicts: [] });
    const limits = (count: number) => ids.slice(0, count).map(line => ({ line, words: '' }));
    expect(assessSemanticReading(made, reply({ lines: ids.slice(0, SEMANTIC_READING_LIMITS.lines), limits: limits(SEMANTIC_READING_LIMITS.limits) })).status).toBe('STATED');
    expect(assessSemanticReading(made, reply({ lines: ids.slice(0, SEMANTIC_READING_LIMITS.lines + 1) }))).toEqual(invalid('READING_REFERENCE'));
    expect(assessSemanticReading(made, reply({ limits: limits(SEMANTIC_READING_LIMITS.limits + 1) }))).toEqual(invalid('READING_REFERENCE'));
    const [first, last] = reply({}).requests;
    const many = (count: number) => ({ ...reply({}), requests: [...Array.from({ length: count }, () => first), last] });
    expect(assessSemanticReading(made, many(SEMANTIC_READING_LIMITS.requests - 1)).status).toBe('STATED');
    expect(assessSemanticReading(made, many(SEMANTIC_READING_LIMITS.requests))).toEqual(invalid('SEGMENT_INVENTORY'));
  });
});
