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
      row('q2', 'How do I reset the meter', { lines: ['e1'], limits: ['e3'], status: 'STATED' }),
      row('q2', 'how long does it take', { lines: ['e2'], status: 'STATED' }),
      row('q3', INVENTED.text, { status: 'NOT_STATED' })], otherSubjectLines: [], conflicts: [] };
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
      { source: 1, lines: [['e1', 'Holding the red button clears the dial.'], ['e2', 'A reset lasts four minutes.'], ['e3', 'Never reset it while a tap runs.']] },
      { source: 2, context: ['Older meters'], lines: [['e4', 'A reset of the older meter lasts nine minutes.']] }]);
    // What the backend could not establish by itself stays with the backend.
    const pending = semanticReadingData(request({ sources: [{ ...SOURCES[0], mustName: [['Mark IV']] }, SOURCES[1]] }));
    expect(JSON.stringify(pending)).not.toContain('mustName');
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
      required: ['binding', 'sources', 'requests', 'otherSubjectLines', 'conflicts'] });
    expect(Object.keys(properties.sources.items.properties)).toEqual(['source', 'lines', 'scope']);
    expect(Object.keys(properties.requests.items.properties)).toEqual(['segment', 'asks', 'lines', 'limits', 'status']);
    for (const name of ['sources', 'requests', 'conflicts']) expect(properties[name].items.additionalProperties).toBe(false);
  });
});

describe('semantic reading assessment', () => {
  it('returns what the question asks, the lines that state and restrict it, and the sources left out', () => {
    const made = request();
    expect(assessSemanticReading(made, careful(made))).toEqual({ status: 'STATED', excluded: [{ source: 2, scope: 'OTHER_VERSION' }],
      // The lines that say what each page is about go to the review of the answer, without what this reading made of them.
      otherSubjectLines: [],
      telling: [{ source: 1, lines: ['Meter Mark IV manual', 'This manual covers the Mark IV.'] }, { source: 2, lines: ['Meter Mark II manual'] }], requests: [
      { id: 'r1', asks: 'How do I reset the meter', lines: ['e1'], limits: ['e3'] }, { id: 'r2', asks: 'how long does it take', lines: ['e2'], limits: [] }] });
  });

  it('binds independently identified sibling evidence to known line IDs and refuses inconsistent scope', () => {
    const made = request();
    const reply = careful(made);
    const { otherSubjectLines: _omitted, ...missingScope } = reply;
    expect(assessSemanticReading(made, missingScope)).toEqual(invalid('READING_SCHEMA'));
    expect(assessSemanticReading(made, { ...reply, otherSubjectLines: ['e4'] })).toMatchObject({
      status: 'STATED', otherSubjectLines: ['e4']
    });
    for (const otherSubjectLines of [['e99'], ['a1'], ['e4', 'e4']]) {
      expect(assessSemanticReading(made, { ...reply, otherSubjectLines })).toEqual(invalid('READING_REFERENCE'));
    }
    for (const otherSubjectLines of [['e1'], ['e3']]) {
      expect(assessSemanticReading(made, { ...reply, otherSubjectLines })).toEqual(invalid('SUBJECT_SCOPE_CONFLICT'));
    }
  });

  it('discards echoed synthetic scope IDs without treating page metadata or unknown IDs as evidence', () => {
    const made = request();
    const reply = careful(made);
    const [decoyId] = made.decoy.about.map(line => line.id);
    expect(assessSemanticReading(made, { ...reply, otherSubjectLines: [decoyId, 'e4'] })).toMatchObject({
      status: 'STATED', otherSubjectLines: ['e4']
    });
    for (const otherSubjectLines of [[decoyId, 'evidence'], [decoyId, 'a3'], [decoyId, decoyId]]) {
      expect(assessSemanticReading(made, { ...reply, otherSubjectLines })).toEqual(invalid('READING_REFERENCE'));
    }
    expect(assessSemanticReading(made, withRow(reply, 1, { lines: [decoyId] }))).toEqual(invalid('READING_REFERENCE'));
    expect(assessSemanticReading(made, {
      ...withSource(reply, reply.sources.length - 1, { scope: 'APPLIES' }), otherSubjectLines: [decoyId]
    })).toEqual(invalid('READING_CONTROL'));
  });

  it('accepts an empty echo for context without allowing evidence, omissions or a blank control', () => {
    const made = request();
    const reply = careful(made);
    expect(assessSemanticReading(made, withRow(reply, 0, { asks: '' }))).toEqual(assessSemanticReading(made, reply));
    expect(assessSemanticReading(made, withRow(reply, 0, { asks: '', lines: ['e1'] }))).toEqual(invalid('QUESTION_AS_CONTEXT'));
    expect(assessSemanticReading(made, withRow(reply, 1, { asks: '' }))).toEqual(invalid('QUESTION_WORDS'));
    expect(assessSemanticReading(made, withRow(reply, 3, { asks: '', status: 'CONTEXT' }))).toEqual(invalid('QUESTION_WORDS'));
    expect(assessSemanticReading(made, { ...reply, requests: [reply.requests[0], row('q2', ''), reply.requests[3]] }))
      .toEqual(invalid('NO_REQUEST'));
  });

  it('counts no line of a source that is about something else', () => {
    const made = request();
    // The only line for the second request is on the page about the older meter.
    const elsewhere = withRow(careful(made), 2, { lines: ['e4'], limits: ['e4'] });
    expect(assessSemanticReading(made, elsewhere)).toEqual({ status: 'NOT_STATED', missing: ['how long does it take'], excluded: [{ source: 2, scope: 'OTHER_VERSION' }] });
    const both = assessSemanticReading(made, withRow(careful(made), 2, { lines: ['e2', 'e4'], limits: ['e4'] }));
    expect(both).toMatchObject({ status: 'STATED', requests: [{}, { lines: ['e2'], limits: [] }] });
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
    const reply = (...asks: string[]): SemanticReadingDocument => ({ binding: made.binding, sources: careful(made).sources, otherSubjectLines: [], conflicts: [],
      requests: [...asks.map(text => row('q1', text, { lines: ['e1'], status: 'STATED' })), row('q2', made.segments[1].text, { status: 'NOT_STATED' })] });
    expect(assessSemanticReading(made, reply('When do I reset the meter', 'where do I reset the meter')).status).toBe('STATED');
    expect(assessSemanticReading(made, reply('reset the meter when'))).toEqual(invalid('QUESTION_WORDS'));
    expect(assessSemanticReading(made, reply('When do I never reset the meter'))).toEqual(invalid('QUESTION_WORDS'));
  });

  it('names every part of the question that is not stated in full', () => {
    const made = request();
    // Lines that state only part of it do not make it stated.
    const partly = withRow(careful(made), 1, { status: 'NOT_STATED' });
    expect(assessSemanticReading(made, partly)).toMatchObject({ status: 'NOT_STATED', missing: ['How do I reset the meter'] });
    expect(assessSemanticReading(made, withRow(partly, 2, { lines: [], status: 'STATED' })))
      .toMatchObject({ status: 'NOT_STATED', missing: ['How do I reset the meter', 'how long does it take'] });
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
    const conflicting = (lines: string[], base = careful(made)) => assessSemanticReading(made, { ...base, conflicts: [{ lines }] });
    expect(conflicting(['e1', 'e2'])).toEqual({ status: 'CONFLICTING', lines: ['e1', 'e2'] });
    // It stands ahead of a part that is not stated: discovery is told about the conflict first.
    expect(conflicting(['e1', 'e2'], withRow(careful(made), 2, { lines: [], status: 'NOT_STATED' })).status).toBe('CONFLICTING');
    // A reading that leaves out a page the backend had tied to the subject, and still finds it in conflict, contradicts itself.
    expect(conflicting(['e2', 'e4'])).toEqual({ status: 'CONFLICTING', lines: ['e2', 'e4'] });
    // A page of unresolved subject is left out for good. What it says disputes nothing.
    const unresolved = request({ sources: [SOURCES[0], { ...SOURCES[1], mustName: [['Mark IV']] }] });
    expect(assessSemanticReading(unresolved, { ...careful(unresolved), conflicts: [{ lines: ['e2', 'e4'] }] }).status).toBe('STATED');
    const aside = withRow(withRow(careful(made), 1, { limits: [] }), 1, { lines: ['e1'] });
    expect(conflicting(['e3', 'e2'], withRow(aside, 2, { lines: ['e1'] })).status).toBe('STATED');
    for (const lines of [['e1'], [], ['e1', 'e1'], ['e1', 'e99'], ['a1', 'e1']]) expect(conflicting(lines)).toEqual(invalid('READING_REFERENCE'));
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
    ['READING_REFERENCE', 'a scope line listed twice', document => withSource(document, 0, { lines: ['a1', 'a1'] })],
    ['SEGMENT_INVENTORY', 'no request', document => ({ ...document, requests: [] })],
    ['SEGMENT_INVENTORY', 'a segment left out', document => ({ ...document, requests: document.requests.filter(item => item.segment !== 'q1') })],
    ['SEGMENT_INVENTORY', 'the invented question left out', document => ({ ...document, requests: document.requests.slice(0, -1) })],
    ['SEGMENT_INVENTORY', 'segments out of order', document => ({ ...document, requests: [document.requests[1], document.requests[0], ...document.requests.slice(2)] })],
    ['SEGMENT_INVENTORY', 'an unknown segment', document => withRow(document, 0, { segment: 'q9' })],
    ['QUESTION_WORDS', 'words the player did not write', document => withRow(document, 1, { asks: 'How do I open the meter' })],
    ['QUESTION_WORDS', 'words of another segment', document => withRow(document, 0, { asks: 'How do I reset the meter' })],
    ['QUESTION_WORDS', 'a row without words', document => withRow(document, 0, { asks: '...' })],
    ['READING_REFERENCE', 'a line that was never offered', document => withRow(document, 1, { lines: ['e1', 'e99'] })],
    ['READING_REFERENCE', 'a title given as evidence', document => withRow(document, 1, { lines: ['a1'] })],
    ['READING_REFERENCE', 'a restriction that was never offered', document => withRow(document, 1, { limits: ['e99'] })],
    ['READING_CONTROL', 'the invented question found stated', document => withRow(document, 3, { lines: ['e1'], status: 'STATED' })],
    ['READING_CONTROL', 'the page about something else found to apply', document => withSource(document, 2, { scope: 'APPLIES' })],
    ['QUESTION_AS_CONTEXT', 'background that comes with evidence', document => withRow(document, 0, { lines: ['e1'] })],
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
      otherSubjectLines: [], conflicts: [],
      requests: [row('q1', 'How do I drain the tank', { lines, status: 'STATED' }), row('q2', made.segments[1].text, { status: 'NOT_STATED' })] }))
      .toMatchObject({ status: 'STATED', requests: [{ lines }] });
  });

  it('bounds what one reply may list', () => {
    const text = Array.from({ length: SEMANTIC_READING_LIMITS.lines + 6 }, (_, index) => 'Shelf ' + String.fromCharCode(97 + index % 26).repeat(2 + Math.floor(index / 26)) + ' holds a spare.').join(' ');
    const made = request({ question: 'Where are the spares?', passages: [{ source: 1, text }], sources: [] });
    const ids = made.inventory.lines.map(line => line.id);
    const reply = (change: Partial<Row>): SemanticReadingDocument => ({ binding: made.binding, sources: [{ source: 1, lines: [], scope: 'APPLIES' }, decoyRow(made)],
      requests: [row('q1', 'Where are the spares', { lines: ids.slice(0, 1), status: 'STATED', ...change }),
        row('q2', made.segments[1].text, { status: 'NOT_STATED' })], otherSubjectLines: [], conflicts: [] });
    expect(assessSemanticReading(made, reply({ lines: ids.slice(0, SEMANTIC_READING_LIMITS.lines), limits: ids.slice(0, SEMANTIC_READING_LIMITS.limits) })).status).toBe('STATED');
    expect(assessSemanticReading(made, reply({ lines: ids.slice(0, SEMANTIC_READING_LIMITS.lines + 1) }))).toEqual(invalid('READING_REFERENCE'));
    expect(assessSemanticReading(made, reply({ limits: ids.slice(0, SEMANTIC_READING_LIMITS.limits + 1) }))).toEqual(invalid('READING_REFERENCE'));
    const [first, last] = reply({}).requests;
    const many = (count: number) => ({ ...reply({}), requests: [...Array.from({ length: count }, () => first), last] });
    expect(assessSemanticReading(made, many(SEMANTIC_READING_LIMITS.requests - 1)).status).toBe('STATED');
    expect(assessSemanticReading(made, many(SEMANTIC_READING_LIMITS.requests))).toEqual(invalid('SEGMENT_INVENTORY'));
  });
});
