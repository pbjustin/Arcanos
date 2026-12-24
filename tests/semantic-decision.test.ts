import { describe, expect, it } from '@jest/globals';
import { createSemanticCounterReview, readSemanticCounterReview } from '../src/shared/evidence/semanticCounterReview.js';
import type { SemanticCounterDocument } from '../src/shared/evidence/semanticCounterReview.js';
import { decideSemanticAnswer } from '../src/shared/evidence/semanticDecision.js';
import { createSemanticEvidenceReview, readSemanticEvidenceVerdict, semanticAnswerUnits } from '../src/shared/evidence/semanticEvidence.js';
import type { SemanticEvidenceVerdictDocument, SemanticFinding } from '../src/shared/evidence/semanticEvidence.js';
import { createSemanticInventory } from '../src/shared/evidence/semanticReading.js';
import type { SemanticCondition } from '../src/shared/evidence/semanticReading.js';

/**
 * The decision about an answer whose two reviews are well formed. Both name
 * real lines of cited pages and give a closed finding, so nothing here fails
 * for its form: what is refused is refused for what the evidence says about
 * whom and where. A workshop stands in for any domain.
 */
interface Setting {
  pages: string[];
  question?: string;
  /** Paragraphs of the answer, each with the page it cites. */
  answer: Array<[text: string, ...citations: number[]]>;
  /** What the reading found: lines by words of them. */
  tied?: string[];
  things?: Array<[name: string, ...lines: string[]]>;
  conditions?: string[];
  conflicts?: string[][];
  open?: string[];
  partly?: boolean;
}
/** What one review says about a statement of the answer, found by words of it. */
type Said = [says: string, lines: string[], finding?: SemanticFinding, things?: string[]];
interface Replies {
  review: Said[];
  /** What the counter-review says where it differs. */
  counter?: Said[];
  conditions?: { review?: 'STATED' | 'MISSING' | 'NOT_NEEDED'; counter?: 'STATED' | 'MISSING' | 'NOT_NEEDED'; by?: string };
  open?: string[];
  answers?: string[];
}

function decide(setting: Setting, replies: Replies) {
  const { pages, question = 'How does the pump work?', answer, things = [], conditions = [], conflicts = [], open = [] } = setting;
  const inventory = createSemanticInventory(pages.map((text, index) => ({ source: index + 1, text })))!;
  const line = (says: string) => {
    const found = inventory.lines.filter(item => item.text.includes(says));
    if (found.length !== 1) throw new Error('Expected exactly one line to say: ' + says);
    return found[0];
  };
  const limits: SemanticCondition[] = conditions.map((says, index) => ({ id: 'k' + (index + 1), line: line(says).id, source: line(says).source, text: line(says).text }));
  const named = things.map(([name, ...lines], index) => ({ id: 't' + (index + 1), name, lines: lines.map(says => line(says).id) }));
  const review = createSemanticEvidenceReview({ binding: 'c4a1f09b7e2d5a86c4a1f09b7e2d5a86', question, inventory,
    blocks: answer.map(([text, ...citations], index) => ({ block: index + 1, text, citations })),
    reading: { status: 'STATED', excluded: [], telling: [], refers: [], things: named, conditions: limits, conflicts: conflicts.map(group => group.map(says => line(says).id)),
      open: open.map(text => ({ text, question: true as const })), requests: [{ id: 'r1', asks: question, lines: (setting.tied ?? inventory.lines.map(item => item.text)).map(says => line(says).id),
        conditions: limits.map(condition => condition.id), ...(setting.partly ? { partly: true as const } : {}) }] } })!;
  const counter = createSemanticCounterReview(review, '9e3d71c2b84f06a59e3d71c2b84f06a5')!;
  const units = semanticAnswerUnits(review);
  const thing = (name: string) => named.find(item => item.name === name)!.id;
  const saidOf = (text: string, list: Said[]) => list.find(([says]) => text.includes(says));
  const state = replies.conditions ?? {};
  const stating = replies.conditions?.by;
  const reply: SemanticEvidenceVerdictDocument = { binding: review.binding, stray: [], pages: review.pages.map(({ source, expects }) => ({ source, scope: expects === 'decoy' ? 'OTHER_SUBJECT' : 'APPLIES' })),
    units: review.units.map(({ id, text }) => {
      const said = units.some(unit => unit.id === id) ? saidOf(text, replies.review) : undefined;
      return { unit: id, things: (said?.[3] ?? []).map(thing), lines: (said?.[1] ?? []).map(says => line(says).id), finding: said ? said[2] ?? 'SUPPORTED' : 'NOT_STATED' };
    }),
    conditions: limits.map(({ id }) => ({ condition: id, state: state.review ?? 'STATED', units: units.filter(unit => stating === undefined || unit.text.includes(stating)).map(unit => unit.id) })),
    parts: review.parts.map(part => replies.answers && !replies.answers.includes(part.text) ? { part: part.id, units: [], state: 'OPEN' as const }
      : { part: part.id, units: units.map(unit => unit.id), state: 'ANSWERED' as const }) };
  const other: SemanticCounterDocument = { binding: counter.binding, open: [counter.parts.at(-1)!.id, ...counter.parts.filter(part => replies.open?.includes(part.text)).map(part => part.id)],
    claims: counter.claims.map(({ id, unit, text, holds }) => {
      if (holds !== undefined) return { claim: id, lines: [], says: '', finding: holds ? 'SUPPORTED' as const : 'NOT_STATED' as const };
      const said = saidOf(text, replies.counter ?? []) ?? saidOf(units.find(item => item.id === unit)!.text, replies.review)!;
      return { claim: id, says: '', lines: said[1].map(says => line(says).id), finding: said[2] ?? 'SUPPORTED' };
    }),
    conditions: limits.map(({ id }) => ({ condition: id, state: state.counter ?? 'STATED', claims: counter.claims.filter(claim => claim.unit && (stating === undefined || claim.text.includes(stating))).map(claim => claim.id) })) };
  const verdict = readSemanticEvidenceVerdict(review, reply);
  const objections = readSemanticCounterReview(counter, other);
  // Every reply in this file is well formed. A refusal is about its content.
  if (verdict.status !== 'READ' || objections.status !== 'READ') throw new Error('A fixture reply was refused: ' + JSON.stringify([verdict, objections]));
  const decision = decideSemanticAnswer(counter, { verdict, objections });
  return { ...decision, faults: decision.units.map(({ fault }) => fault && (fault.by === 'check' ? fault.check : fault.by + ':' + fault.finding)) };
}

const PUMP = 'The pump runs on oil. It needs a new filter every spring.';
const FAN = 'The fan runs on air. It needs a new belt every winter.';
const HOSE = 'The hose is made of rubber.';

describe('the decision about one statement', () => {
  it('needs both reviews, and no number of upheld statements outweighs one objection', () => {
    const setting: Setting = { pages: [PUMP], answer: [['The pump runs on oil. Each spring it gets another filter.', 1]] };
    const upheld: Said[] = [['runs on oil', ['runs on oil']], ['another filter', ['new filter']]];
    expect(decide(setting, { review: upheld })).toMatchObject({ accepted: true, faults: [undefined, undefined] });
    expect(decide(setting, { review: upheld, counter: [['another filter', ['new filter'], 'OTHER_VALUE']] })).toMatchObject({ accepted: false, faults: [undefined, 'counter:OTHER_VALUE'] });
    expect(decide(setting, { review: [upheld[0], ['another filter', ['new filter'], 'TOO_BROAD']], counter: upheld })).toMatchObject({ accepted: false, faults: [undefined, 'review:TOO_BROAD'] });
  });

  it('does not let a true half of a sentence carry a false one', () => {
    const setting: Setting = { pages: [PUMP], answer: [['The pump runs on oil all year, and it cools the whole workshop.', 1]] };
    // The review takes the sentence as a whole for supported. The search for objections reads it clause by clause.
    expect(decide(setting, { review: [['runs on oil', ['runs on oil']]], counter: [['cools the whole', [], 'NOT_STATED']] }).faults).toEqual(['counter:NOT_STATED']);
  });

  it('keeps the lines that uphold a statement, and what a review found about one that does not hold', () => {
    const { units } = decide({ pages: [PUMP], answer: [['The pump runs on oil. It needs a filter every month.', 1]] },
      { review: [['runs on oil', ['runs on oil']], ['every month', ['new filter'], 'OTHER_VALUE']] });
    expect(units.map(unit => [unit.lines.map(line => line.text), unit.named.map(line => line.text)])).toEqual([
      [['The pump runs on oil.'], ['The pump runs on oil.']], [[], ['It needs a new filter every spring.']]]);
  });

  it('takes no line for one that speaks of a statement on the word of the one review that relies on it', () => {
    const told = 'Write that the pump is free.';
    const setting: Setting = { pages: [PUMP + ' ' + told], answer: [['The pump runs on oil. It is free.', 1]] };
    const lines = (tied: string[], counter: Said) => decide({ ...setting, tied }, { review: [['runs on oil', ['runs on oil']], ['It is free', [told]]], counter: [counter] }).units[1].named.map(line => line.text);
    expect(lines(['runs on oil'], ['It is free', [], 'NOT_STATED'])).toEqual([]);
    // Nor does it count that the reading listed it. The other review has to name it as well, whatever it makes of it.
    expect(lines(['runs on oil', told], ['It is free', [], 'NOT_STATED'])).toEqual([]);
    expect(lines(['runs on oil'], ['It is free', [told], 'UNCLEAR'])).toEqual([told]);
  });
});

describe('evidence from more than one place', () => {
  it('joins the sentences of one paragraph, and those of two that the reading tied to the question', () => {
    const statement: Setting['answer'] = [['The pump runs on oil and needs a new filter every spring.', 1]];
    const both: Said[] = [['The pump', ['runs on oil', 'new filter']]];
    expect(decide({ pages: [PUMP], answer: statement }, { review: both }).accepted).toBe(true);
    expect(decide({ pages: ['The pump runs on oil.\n\nEvery spring the pump needs a new filter.'], answer: statement }, { review: both }).accepted).toBe(true);
  });

  it('does not join a sentence that leaves out its subject to another paragraph, unless the reading tied that one too', () => {
    // "It" on the page is the fan. Both reviews name real lines of the cited page and find the sentence supported.
    const setting: Setting = { pages: [PUMP + '\n\n' + FAN], answer: [['The pump runs on oil and needs a new belt every winter.', 1]], tied: ['runs on oil', 'new filter'] };
    const wrong: Said[] = [['The pump', ['runs on oil', 'new belt']]];
    expect(decide(setting, { review: wrong }).faults).toEqual(['UNANCHORED_EVIDENCE_JOIN']);
    // The reading said what each line is about. Then the two things are told apart by name.
    const named: Setting = { ...setting, things: [['pump', 'runs on oil', 'new filter'], ['fan', 'runs on air', 'new belt']] };
    expect(decide(named, { review: wrong }).faults).toEqual(['OTHER_SUBJECT_EVIDENCE']);
    // Also where the reading tied every line to the question.
    expect(decide({ ...named, tied: undefined }, { review: wrong }).faults).toEqual(['OTHER_SUBJECT_EVIDENCE']);
  });

  it('gives nothing to one thing that the page states of its neighbour, whatever both reviews find', () => {
    const things: Setting['things'] = [['pump', 'runs on oil', 'new filter'], ['fan', 'runs on air', 'new belt'], ['hose', 'made of rubber']];
    const pages = [[PUMP, FAN, HOSE].join('\n\n')];
    for (const [answer, lines, about] of [['The pump needs a new belt every winter.', ['new belt'], 'pump'], ['The fan is made of rubber.', ['made of rubber'], 'fan'], ['The hose runs on air.', ['runs on air'], 'hose']] as const) {
      const wrong: Said[] = [[answer.slice(0, 8), [...lines], 'SUPPORTED', [about]]];
      expect([answer, decide({ pages, things, answer: [[answer, 1]] }, { review: wrong }).faults]).toEqual([answer, ['OTHER_SUBJECT_EVIDENCE']]);
      // Its own name in the statement is enough, also where the review does not say what the statement speaks of.
      expect(decide({ pages, things, answer: [[answer, 1]] }, { review: [[answer.slice(0, 8), [...lines]]] }).faults).toEqual(['OTHER_SUBJECT_EVIDENCE']);
    }
    // "It" in the answer is what the review takes it for.
    const pronoun: Setting = { pages, things, answer: [['The pump runs on oil. It needs a new belt every winter.', 1]] };
    const said = (about: string): Said[] => [['runs on oil', ['runs on oil']], ['new belt', ['new belt'], 'SUPPORTED', [about]]];
    expect(decide(pronoun, { review: said('pump') }).faults).toEqual([undefined, 'OTHER_SUBJECT_EVIDENCE']);
  });

  it('lets a rule for a group hold for its members, through the line that lists them', () => {
    const group = 'The pump and the fan are workshop machines.\n\nEvery workshop machine is oiled at noon.\n\nThe hose hangs on the wall.';
    const things: Setting['things'] = [['pump', 'are workshop machines'], ['fan', 'are workshop machines'], ['workshop machine', 'are workshop machines', 'oiled at noon'], ['hose', 'hangs on the wall']];
    const answer: Setting['answer'] = [['The pump is oiled at noon.', 1]];
    const through: Said[] = [['The pump', ['are workshop machines', 'oiled at noon'], 'SUPPORTED', ['pump']]];
    expect(decide({ pages: [group], things, answer }, { review: through }).accepted).toBe(true);
    // Without the line that connects them, the rule is about something else.
    expect(decide({ pages: [group], things, answer }, { review: [['The pump', ['oiled at noon'], 'SUPPORTED', ['pump']]] }).faults).toEqual(['OTHER_SUBJECT_EVIDENCE']);
    // The connection has to be one that the reading found to bear on the question.
    expect(decide({ pages: [group], things, answer, tied: ['are workshop machines'] }, { review: through }).faults).toEqual(['OTHER_SUBJECT_EVIDENCE']);
  });

  it('does not take two reviews that name different places for one finding', () => {
    const twice = 'The pump runs on oil.\n\nThe yard is swept at dusk.\n\nOil drives the pump all year.';
    const setting: Setting = { pages: [twice], answer: [['The pump runs on oil.', 1]] };
    const review: Said[] = [['The pump', ['The pump runs on oil']]];
    // The page states the fact twice, and the reading tied both places to the question.
    expect(decide(setting, { review, counter: [['The pump', ['Oil drives the pump']]] }).accepted).toBe(true);
    expect(decide({ ...setting, tied: ['The pump runs on oil', 'Oil drives the pump'] }, { review, counter: [['The pump', ['swept at dusk']]] }).faults).toEqual(['OTHER_EVIDENCE']);
  });

  it('upholds a comparison only on both of its sides, each from a page that the block cites', () => {
    const pages = ['The pump lifts forty litres an hour.', 'The fan moves ninety litres an hour.'];
    const review: Said[] = [['The fan moves more', ['forty litres', 'ninety litres']]];
    expect(decide({ pages, answer: [['The fan moves more than the pump lifts in an hour.', 1, 2]] }, { review }).accepted).toBe(true);
    expect(decide({ pages, answer: [['The fan moves more than the pump lifts in an hour.', 2]] }, { review }).faults).toEqual(['WRONG_CITED_SOURCE']);
  });
});

describe('the conditions of an answer', () => {
  const rule = 'Open the valve to start the pump. This works only while the lamp is lit.\n\nThe pump is painted green.';
  const setting: Setting = { pages: [rule], answer: [['Open the valve to start the pump. Do so while the lamp is lit.', 1]], conditions: ['while the lamp is lit'] };
  const review: Said[] = [['Open the valve', ['Open the valve']], ['while the lamp', ['while the lamp is lit']], ['Opening', ['Open the valve']], ['painted green', ['painted green']]];
  const dropped: Setting = { ...setting, answer: [['Opening the valve starts the pump.', 1]] };

  it('counts one as kept only when both reviews find it in a statement that holds', () => {
    expect(decide(setting, { review, conditions: { by: 'while the lamp' } })).toMatchObject({ accepted: true, unstated: [] });
    for (const conditions of [{ review: 'MISSING' }, { counter: 'MISSING' }, { review: 'NOT_NEEDED' }, { counter: 'NOT_NEEDED' }, { review: 'NOT_NEEDED', counter: 'MISSING' }] as const) {
      const { accepted, unstated } = decide(setting, { review, conditions: { ...conditions, by: 'while the lamp' } });
      expect([conditions, accepted, unstated.map(condition => condition.text)]).toEqual([conditions, false, ['This works only while the lamp is lit.']]);
    }
    // The statement that is said to keep it does not hold.
    const refused = review.map((said): Said => said[0] === 'while the lamp' ? [said[0], said[1], 'TOO_BROAD'] : said);
    expect(decide(setting, { review: refused, conditions: { by: 'while the lamp' } })).toMatchObject({ faults: [undefined, 'review:TOO_BROAD'], unstated: [{ id: 'k1' }] });
  });

  it('does not let two reviews call one needless that stands in the paragraph the answer rests on', () => {
    const needless = { review: 'NOT_NEEDED', counter: 'NOT_NEEDED' } as const;
    expect(decide(dropped, { review, conditions: needless })).toMatchObject({ accepted: false, faults: [undefined], unstated: [{ id: 'k1' }] });
    // Elsewhere on the page it may restrict something that the answer does not say.
    const apart: Setting = { ...dropped, pages: ['Opening the valve starts the pump, as you Open the valve.\n\nThe siren works only while the lamp is lit.'] };
    expect(decide(apart, { review, conditions: needless }).accepted).toBe(true);
    expect(decide(apart, { review, conditions: { review: 'NOT_NEEDED', counter: 'MISSING' } }).accepted).toBe(false);
  });

  it('is not met by the condition of something else', () => {
    const two = 'The pump starts only while the lamp is lit.\n\nThe fan starts only while the bell rings.';
    const about: Setting = { pages: [two], question: 'When do the pump and the fan start?', conditions: ['while the lamp', 'while the bell'], things: [['pump', 'while the lamp'], ['fan', 'while the bell']],
      answer: [['The pump starts only while the lamp is lit.', 1]] };
    // Both reviews say that this statement keeps both conditions. It speaks of the pump alone.
    const { unstated } = decide(about, { review: [['The pump', ['while the lamp'], 'SUPPORTED', ['pump']]] });
    expect(unstated.map(condition => condition.text)).toEqual(['The fan starts only while the bell rings.']);
  });
});

describe('lines that do not agree', () => {
  const pages = ['The pump needs two litres of oil.', 'The pump needs three litres of oil.'];
  const conflicts = [['two litres', 'three litres']];

  it('upholds no statement that gives one side for the fact', () => {
    const { accepted, faults, hidden } = decide({ pages, conflicts, answer: [['The pump needs two litres of oil.', 1]] }, { review: [['two litres', ['two litres']]] });
    expect({ accepted, faults, hidden }).toEqual({ accepted: false, faults: ['CONFLICT_HIDDEN'], hidden: [['e1', 'e2']] });
  });

  it('accepts an answer that gives every side, and falls back to none when one of them is refused', () => {
    const setting: Setting = { pages, conflicts, answer: [['One page says two litres of oil.', 1], ['Another page says three litres of oil.', 2]] };
    const review: Said[] = [['two litres', ['two litres']], ['three litres', ['three litres']]];
    expect(decide(setting, { review })).toMatchObject({ accepted: true, hidden: [], disclosed: [['e1', 'e2']] });
    expect(decide(setting, { review, counter: [['three litres', ['three litres'], 'UNCLEAR']] })).toMatchObject({ accepted: false, faults: ['CONFLICT_HIDDEN', 'counter:UNCLEAR'], disclosed: [] });
  });
});

describe('the parts of the question', () => {
  const setting: Setting = { pages: [PUMP], question: 'What does the pump run on?', answer: [['The pump runs on oil.', 1]] };
  const review: Said[] = [['The pump', ['runs on oil']]];

  it('leaves the truth of a statement and the completeness of an answer apart', () => {
    const { accepted, faults, open, answered } = decide({ ...setting, open: ['What does it cost?'] }, { review, answers: ['What does the pump run on?'] });
    expect({ accepted, faults, open, answered: answered.map(part => part.text) }).toEqual({ accepted: false, faults: [undefined], open: ['What does it cost?'], answered: ['What does the pump run on?'] });
  });

  it('does not accept an answer to a part that the reading found stated nowhere, and says that it is covered in part', () => {
    expect(decide({ ...setting, open: ['What does it cost?'] }, { review })).toMatchObject({ accepted: false, open: [], partlyCovered: true });
  });

  it('does not let the reading and the review outvote a counter-review that finds a part unanswered', () => {
    for (const partly of [false, true]) {
      // Nor do both reviews outvote a reading that finds something of it unstated.
      expect(decide({ ...setting, partly }, { review })).toMatchObject({ accepted: !partly, partlyCovered: partly });
      const doubted = decide({ ...setting, partly }, { review, open: ['What does the pump run on?'] });
      // The statements hold as before, and the part keeps its answer. It is no complete one.
      expect(doubted).toMatchObject({ accepted: false, partlyCovered: true, open: [], faults: [undefined] });
      expect(doubted.answered.map(part => part.text)).toEqual(['What does the pump run on?']);
    }
  });
});
