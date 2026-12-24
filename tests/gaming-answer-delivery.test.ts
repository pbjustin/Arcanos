import { describe, expect, it } from '@jest/globals';
import { benchAnswer, lineSaying, upholding, type BenchCase } from './testUtils/gamingAnswerBench.js';
import type { AuthoredStatement } from './testUtils/gamingSemanticJudgeModel.js';

/**
 * What is delivered of an answer once every statement of it is decided. Four
 * outcomes, and one rule for all of them: the text holds what both reviews and
 * every check uphold, sentences of a cited page that the server prints itself,
 * and server notices. What the answer was as written is reported beside it.
 */
const OMITTED = 'Some details could not be verified from the selected evidence.';
const open = (...parts: string[]) => 'This answer does not cover ' + (parts.length > 1 ? 'these parts' : 'this part') + ' of your question: ' + parts.join('; ') + '.';
const states = (words: string, source = 1) => 'The source states: \u201C' + words + '\u201D [' + source + ']';
const wrong = (says: string, evidence: string[] = [], reason: AuthoredStatement['reason'] = 'NOT_STATED'): AuthoredStatement => ({ says, verdict: 'UNSUPPORTED', reason, evidence });
const paragraphs = (...rows: string[]) => rows.join('\n\n');
const unquote = (text: string) => text.replace(/\u201C[^\u201D]*\u201D/gu, '');
const deliver = (entry: BenchCase) => { const { status, outcome, answer } = benchAnswer(entry); return { status, outcome, answer }; };

const page = paragraphs('The windmill needs 40 planks. It grinds wheat into flour.', 'The bakery needs 60 planks. It turns flour into bread.', 'The dock needs 90 planks.');
const things: BenchCase['things'] = [{ name: 'windmill', lines: ['windmill needs', 'grinds wheat'] }, { name: 'bakery', lines: ['bakery needs', 'turns flour'] }, { name: 'dock', lines: ['The dock needs'] }];
const base: Pick<BenchCase, 'game' | 'question' | 'pages' | 'things'> = { game: 'Harbor Town', question: 'What do the windmill, the bakery and the dock cost?', pages: [page], things };
const rows: Record<'mill' | 'bakery' | 'dock', AuthoredStatement> = { mill: { says: 'The windmill takes 40 planks.', evidence: ['windmill needs'], things: ['windmill'] },
  bakery: { says: 'The bakery takes 60 planks.', evidence: ['bakery needs'], things: ['bakery'] }, dock: { says: 'The dock takes 90 planks.', evidence: ['The dock needs'], things: ['dock'] } };

describe('an answer that holds', () => {
  it('is delivered as it was written, with its notices', () => {
    const answer = paragraphs('## Costs\n- ' + rows.mill.says + '\n- ' + rows.bakery.says + ' [1]', rows.dock.says + ' [Source 1]');
    expect(deliver({ ...base, answer, says: Object.values(rows) })).toEqual({ status: 'SUPPORTED', outcome: 'VERIFIED', answer });
    const notice = 'Compatibility with the latest patch was not verified.';
    expect(deliver({ ...base, answer: paragraphs(notice, answer), says: Object.values(rows), qualifications: [notice] })).toEqual({ status: 'SUPPORTED', outcome: 'QUALIFIED', answer: paragraphs(notice, answer) });
  });

  it('loses a citation that upholds nothing in it', () => {
    const other = 'Seagulls steal fish.';
    expect(deliver({ ...base, pages: [page, other], answer: rows.mill.says + ' [1][2]', says: [rows.mill] })).toEqual({ status: 'SUPPORTED', outcome: 'VERIFIED', answer: rows.mill.says + ' [1]' });
  });
});

describe('an answer of which a part holds', () => {
  const bad = 'The dock takes 95 planks.';
  const refused = wrong(bad, ['The dock needs'], 'NUMERIC_MISMATCH');

  it('keeps its other statements, their citations and layout, and says what is missing', () => {
    const answer = paragraphs('- ' + rows.mill.says + '\n- ' + bad + '\n- ' + rows.bakery.says + ' [1]');
    const result = benchAnswer({ ...base, answer, says: [rows.mill, refused, rows.bakery] });
    expect(result).toMatchObject({ status: 'CONTRADICTED', outcome: 'PARTIAL', delivery: { removed: 1, printed: 0 } });
    // The page's own figure for the dock stands apart from what is left, so it is not put in its place.
    expect(result.answer).toBe(paragraphs('- ' + rows.mill.says + '\n- ' + rows.bakery.says + ' [1]', OMITTED));
  });

  it('names a part of the question that is left without an answer', () => {
    const asks: BenchCase['asks'] = [{ text: 'What does the windmill cost', status: 'ANSWERED', answeredBy: [rows.mill.says] }, { text: 'and who built the dock?', status: 'NOT_ANSWERED' }];
    const entry: BenchCase = { ...base, question: 'What does the windmill cost and who built the dock?', answer: rows.mill.says + ' [1]', says: [rows.mill], asks };
    const result = benchAnswer(entry);
    expect(result).toMatchObject({ status: 'INCOMPLETE_ANSWER', outcome: 'PARTIAL', delivery: { removed: 0, unanswered: ['and who built the dock'] } });
    expect(result.answer).toBe(paragraphs(rows.mill.says + ' [1]', open('and who built the dock')));
    // A guess at that part is removed, and the part is named just the same.
    const guess = 'The harbor master built the dock.';
    expect(benchAnswer({ ...entry, answer: paragraphs(rows.mill.says + ' [1]', guess + ' [1]'), says: [rows.mill, wrong(guess)] }).answer).toBe(paragraphs(rows.mill.says + ' [1]', OMITTED, open('and who built the dock')));
  });

  it('is withheld when no statement that is left answers anything', () => {
    const asks: BenchCase['asks'] = [{ text: base.question, status: 'ANSWERED', answeredBy: [bad] }];
    // The windmill was not asked about here. A true remark and a notice are no answer.
    const result = benchAnswer({ ...base, question: 'What does the dock cost?', asks: [{ ...asks[0], text: 'What does the dock cost?' }], answer: paragraphs(rows.mill.says + ' [1]', bad + ' [1]'), says: [rows.mill, refused] });
    expect([result.outcome, result.answer]).toEqual(['WITHHELD', undefined]);
    expect(deliver({ ...base, answer: bad + ' [1]', says: [refused] })).toEqual({ status: 'CONTRADICTED', outcome: 'WITHHELD', answer: undefined });
  });
});

describe('what depends on a statement that was removed', () => {
  const bad = 'The bakery takes 65 planks.';
  const refused: AuthoredStatement = { ...wrong(bad, ['bakery needs'], 'NUMERIC_MISMATCH'), things: ['bakery'] };
  const bread: AuthoredStatement = { says: 'It bakes bread from flour.', evidence: ['turns flour'], things: ['bakery'] };

  it('goes with it when it points back to it', () => {
    // "It" would then be the windmill.
    const answer = rows.mill.says + ' ' + bad + ' ' + bread.says + ' [1]';
    // It holds by itself, so the page says it, with whose it is. The words of the page also put the refused figure right.
    const instead = paragraphs(rows.mill.says + ' [1]', states('The bakery needs 60 planks. It turns flour into bread.'), OMITTED);
    expect(deliver({ ...base, answer, says: [rows.mill, refused, bread] })).toEqual({ status: 'CONTRADICTED', outcome: 'PARTIAL', answer: instead });
    // In a paragraph of its own as well.
    expect(deliver({ ...base, answer: paragraphs(rows.mill.says + ' [1]', bad + ' [1]', bread.says + ' [1]'), says: [rows.mill, refused, bread] }).answer).toBe(instead);
  });

  it('stays when it names its subject, or when what comes before it speaks of the same thing', () => {
    const named: AuthoredStatement = { ...bread, says: 'The bakery makes bread from flour.' };
    expect(deliver({ ...base, answer: rows.mill.says + ' ' + bad + ' ' + named.says + ' [1]', says: [rows.mill, refused, named] }).answer)
      .toBe(paragraphs(rows.mill.says + ' ' + named.says + ' [1]', states('The bakery needs 60 planks.'), OMITTED));
    const first: AuthoredStatement = { ...bread, says: 'The bakery makes bread.' };
    const last: AuthoredStatement = { ...bread, says: 'It uses flour for that.' };
    expect(deliver({ ...base, answer: first.says + ' ' + bad + ' ' + last.says + ' [1]', says: [first, refused, last] }).answer)
      .toBe(paragraphs(first.says + ' ' + last.says + ' [1]', states('The bakery needs 60 planks.'), OMITTED));
  });

  it('takes a heading, a lead-in and column names along with the statement under them', () => {
    const table = '| Building | Planks |\n| --- | --- |\n| bakery | 65 |\n| dock | 90 |';
    const [row, dock]: AuthoredStatement[] = [wrong('| bakery | 65 |', ['bakery needs'], 'NUMERIC_MISMATCH'), { says: '| dock | 90 |', evidence: ['The dock needs'] }];
    // Without the names of its columns "dock | 90" would say nothing. The page does.
    const instead = paragraphs(rows.mill.says + ' [1]', states('The dock needs 90 planks.'), OMITTED);
    expect(deliver({ ...base, answer: paragraphs(rows.mill.says + ' [1]', table + ' [1]'), says: [rows.mill, row, dock] }).answer).toBe(instead);
    const list = 'These cost more:\n- ' + bad + '\n- ' + rows.dock.says;
    expect(deliver({ ...base, answer: paragraphs(rows.mill.says + ' [1]', list + ' [1]'), says: [rows.mill, refused, rows.dock] }).answer).toBe(instead);
    // A later row goes alone.
    expect(deliver({ ...base, answer: '| Building | Planks |\n| --- | --- |\n| dock | 90 |\n| bakery | 65 | [1]', says: [row, dock] }).answer)
      .toBe(paragraphs('| Building | Planks |\n| --- | --- |\n| dock | 90 | [1]', OMITTED));
  });
});

describe('a list', () => {
  const arrows = 'Fire arrows hurt the golem. Ice arrows do nothing to it. Poison arrows do nothing to it.';
  const hurt = { name: 'Fire arrows', lines: ['Fire arrows hurt'] };
  const nothing = ['Ice arrows', 'Poison arrows'].map(name => ({ name, lines: [name + ' do nothing'] }));
  const entry: Pick<BenchCase, 'game' | 'question' | 'pages' | 'things'> = { game: 'Harbor Town', question: 'Which arrows work on the golem?', pages: [arrows], things: [hurt, ...nothing] };
  const fire: AuthoredStatement = { says: '- Fire arrows', evidence: ['Fire arrows hurt'], things: ['Fire arrows'] };
  const [ice, poison] = nothing.map(({ name, lines }): AuthoredStatement => ({ says: '- ' + name, evidence: lines, things: [name] }));
  const helpful: AuthoredStatement = { says: 'These hurt it.', evidence: ['Fire arrows hurt'] };
  const useless = wrong('These do nothing to it.', ['do nothing'], 'UNCLEAR_REFERENCE');
  const instead = states('Fire arrows hurt the golem. Ice arrows do nothing to it. Poison arrows do nothing to it.');

  it('loses its items with the line that introduces them, in one paragraph or in several', () => {
    for (const [between, cite] of [['\n', ''], ['\n\n', ' [1]']]) {
      const answer = [helpful, fire, useless, ice, poison].map(row => row.says).join(cite + between) + ' [1]';
      const result = benchAnswer({ ...entry, answer, says: [helpful, fire, useless, ice, poison] });
      // "Ice arrows" would otherwise stand under "These hurt it."
      expect([between, result.outcome, result.answer]).toEqual([between, 'PARTIAL', paragraphs(...(cite ? [helpful.says + ' [1]', fire.says + ' [1]'] : [helpful.says + '\n' + fire.says + ' [1]']), instead, OMITTED)]);
    }
  });

  it('loses a line that only points to its items with the last of them, and the items that are set under one that is gone', () => {
    const none = benchAnswer({ ...entry, answer: [helpful, fire].map(row => row.says).join('\n') + ' [1]\n\nIce arrows do nothing to the golem. [1]',
      says: [helpful, { ...wrong(fire.says, ['Fire arrows hurt']), things: ['Fire arrows'] }, { says: 'Ice arrows do nothing to the golem.', evidence: ['Ice arrows do nothing'], things: ['Ice arrows'] }] });
    expect(none.answer).not.toContain(helpful.says);
    expect(none.answer).toContain('Ice arrows do nothing to the golem. [1]');
    const mill: AuthoredStatement = { says: '- windmill', evidence: ['windmill needs'], things: ['windmill'] };
    const bakery = wrong('- brewery', [], 'NOT_STATED');
    const [cost, more]: AuthoredStatement[] = [{ says: '- 40 planks', evidence: ['windmill needs'] }, { says: '- 60 planks', evidence: ['bakery needs'] }];
    const nested = benchAnswer({ ...base, answer: '- windmill\n  - 40 planks\n- brewery\n  - 60 planks\n- dock [1]', says: [mill, cost, bakery, more, { says: '- dock', evidence: ['The dock needs'], things: ['dock'] }] });
    // "60 planks" would otherwise belong to the windmill.
    expect(nested.answer!.split('\n\n')[0]).toBe('- windmill\n  - 40 planks\n- dock [1]');
  });
});

describe('the steps of a procedure', () => {
  const guide = paragraphs('To raise the flag, light the beacon first.', 'Then turn the crank 3 times.', 'Then release the rope.', 'The flag is red.');
  const steps: AuthoredStatement[] = [{ says: 'Light the beacon.', evidence: ['light the beacon'] }, { says: 'Turn the crank 3 times.', evidence: ['turn the crank'] }, { says: 'Let go of the rope.', evidence: ['release the rope'] }];
  const colour: AuthoredStatement = { says: 'The flag you raise is red.', evidence: ['The flag is red'] };
  const entry = { game: 'Harbor Town', question: 'How do I raise the flag, and what colour is it?', pages: [guide],
    asks: [{ text: 'How do I raise the flag', status: 'ANSWERED' as const, answeredBy: steps.map(step => step.says) }, { text: 'and what colour is it?', status: 'ANSWERED' as const, answeredBy: [colour.says] }] };
  const refused = steps.map((step, index): AuthoredStatement => index === 1 ? { ...step, says: 'Turn the crank 4 times.', verdict: 'CONTRADICTED', reason: 'NUMERIC_MISMATCH' } : step);

  it('are delivered whole or not at all, in one paragraph or in several', () => {
    for (const layout of [(list: AuthoredStatement[]) => list.map((step, index) => (index + 1) + '. ' + step.says).join('\n') + ' [1]', (list: AuthoredStatement[]) => list.map((step, index) => (index + 1) + '. ' + step.says + ' [1]').join('\n\n'),
      (list: AuthoredStatement[]) => list.map((step, index) => 'Step ' + (index + 1) + ': ' + step.says + ' [1]').join('\n\n')]) {
      const whole = paragraphs(layout(steps), colour.says + ' [1]');
      expect(deliver({ ...entry, answer: whole, says: [...steps, colour] })).toEqual({ status: 'SUPPORTED', outcome: 'VERIFIED', answer: whole });
      // A reader who follows the two steps that are left would not raise the flag.
      const asks = entry.asks.map((part, index) => index ? part : { ...part, answeredBy: refused.map(step => step.says) });
      const result = benchAnswer({ ...entry, asks, answer: paragraphs(layout(refused), colour.says + ' [1]'), says: [...refused, colour] });
      expect(result.outcome).toBe('PARTIAL');
      expect(result.answer).toBe(paragraphs(colour.says + ' [1]', OMITTED, open('how do i raise the flag')));
    }
  });

  it('are known by words of order as well, whatever marks them', () => {
    const steps = ['First, light the beacon.', 'Then turn the crank 4 times.', 'Finally, release the rope to raise the flag.'];
    const source = 'To raise the flag, light the beacon first. Then turn the crank 3 times. Then release the rope.';
    const says: AuthoredStatement[] = [{ says: steps[0], evidence: ['light the beacon first'] }, wrong(steps[1], ['turn the crank 3 times'], 'NUMERIC_MISMATCH'), { says: steps[2], evidence: ['Then release the rope'] }];
    const extra: AuthoredStatement = { says: 'The flag is red.', evidence: ['The flag is red'] };
    for (const answer of [steps.join(' ') + ' [1]', steps.map(step => '- ' + step).join('\n') + ' [1]', steps.join(' [1]\n\n') + ' [1]', 'Light the beacon. [1]\n\nThen turn the crank 4 times. [1]']) {
      const own = answer.startsWith('Light') ? [{ says: 'Light the beacon.', evidence: ['light the beacon first'] }, says[1]] : says;
      const result = benchAnswer({ game: 'Harbor Town', question: 'How do I raise the flag, and which colour is it?', pages: [source + '\n\nThe flag is red.'], answer: answer + '\n\n' + extra.says + ' [1]', says: [...own, extra],
        asks: [{ text: 'How do I raise the flag,', status: 'ANSWERED', answeredBy: own.map(row => row.says) }, { text: 'and which colour is it?', status: 'ANSWERED', answeredBy: [extra.says] }] });
      // Without the crank the rest would pass for all that has to be done.
      expect(result.answer).toBe(paragraphs(extra.says + ' [1]', OMITTED, open('how do i raise the flag')));
    }
  });

  it('lose one that the pages know nothing of without being broken, unless it is numbered', () => {
    const page = 'Deliver 2 parcels to Mira. Then ring her bell.';
    const says: AuthoredStatement[] = [{ says: 'Bring Mira 2 parcels.', evidence: ['Deliver 2 parcels'] }, { says: 'Then ring the bell.', evidence: ['ring her bell'] }, wrong('Then collect 300 gold.')];
    const entry: BenchCase = { game: 'Harbor Town', question: 'What do I do for Mira?', pages: [page], answer: says.map(row => row.says).join(' ') + ' [1]', says };
    expect(benchAnswer(entry)).toMatchObject({ outcome: 'PARTIAL', answer: paragraphs('Bring Mira 2 parcels. Then ring the bell. [1]', OMITTED) });
    // One review names a line for it, so it may be a step of the page after all.
    expect(benchAnswer({ ...entry, ...upholding([['Then collect 300 gold.', 'ring her bell']], 'review') }).outcome).toBe('WITHHELD');
    const numbered = says.map((row, index) => ({ ...row, says: index + 1 + '. ' + row.says }));
    expect(benchAnswer({ ...entry, answer: numbered.map(row => row.says).join('\n') + ' [1]', says: numbered }).outcome).toBe('WITHHELD');
  });

  it('take no condition along that something else still needs', () => {
    const page = 'The horn calls the fleet.\n\nNo horn works in a storm.\n\nTo ring the bell, climb the tower. Then pull the rope 3 times.';
    const call: AuthoredStatement = { says: 'The horn summons the fleet.', evidence: ['calls the fleet'], conditions: ['in a storm'] };
    const steps: AuthoredStatement[] = [{ says: '1. Wait until no storm blows, since no horn works in one.', evidence: ['No horn works in a storm'], conditions: ['in a storm'] }, { says: '2. Climb the tower.', evidence: ['climb the tower'] },
      wrong('3. Pull the rope 4 times.', ['pull the rope 3 times'], 'NUMERIC_MISMATCH')];
    const result = benchAnswer({ game: 'Harbor Town', question: 'What does the horn do?', pages: [page], answer: call.says + ' [1]\n\n' + steps.map(row => row.says).join('\n') + ' [1]', says: [call, ...steps] });
    // The first step said when a horn works. It goes with the third, and the page says it instead.
    expect(result.answer).toBe(paragraphs(call.says + ' [1]', states('No horn works in a storm.'), OMITTED));
  });

  it('printed by the server are never delivered in part', () => {
    const printed = steps.map((step, index) => (index + 1) + '. ' + step.says).join('\n') + ' [1]';
    const question = { question: 'How do I raise the flag?', asks: undefined };
    expect(benchAnswer({ ...entry, ...question, answer: printed, says: steps, printed: true }).outcome).toBe('VERIFIED');
    expect(benchAnswer({ ...entry, ...question, answer: paragraphs(printed, colour.says + ' [1]'), says: [...steps, wrong(colour.says)], printed: true }).outcome).toBe('WITHHELD');
  });
});

describe('what the server adds from the pages', () => {
  const rule = 'The horn calls the fleet. It works only at high tide. This guide is up to date for patch 9.';
  const entry: Pick<BenchCase, 'game' | 'question' | 'pages'> = { game: 'Harbor Town', question: 'What does the horn do?', pages: [paragraphs(rule, 'The lamp is lit by the keeper.')] };
  const call: AuthoredStatement = { says: 'Blow the horn to summon the fleet.', evidence: ['calls the fleet'], conditions: ['only at high tide'] };

  it('takes the place of a statement that leaves the condition of its own paragraph out, from the start of that paragraph', () => {
    const lamp: AuthoredStatement = { says: 'The keeper lights the lamp.', evidence: ['lit by the keeper'] };
    // Both reviews call the condition needless. One statement leaves it out and the other denies it, and neither is delivered.
    for (const says of [call.says, 'Blow the horn whenever you like to summon the fleet.']) {
      const result = benchAnswer({ ...entry, answer: paragraphs(says + ' [1]', lamp.says + ' [1]'), says: [{ ...call, says, conditionsPreserved: false }, lamp], ...upholding([[says, 'calls the fleet']]) });
      expect(result).toMatchObject({ status: 'INTEGRITY_CHECK', outcome: 'QUALIFIED', delivery: { removed: 1, printed: 1 } });
      expect(result.answer).toBe(paragraphs(states('The horn calls the fleet. It works only at high tide.'), lamp.says + ' [1]'));
    }
  });

  it('stands beside a statement where one review finds the condition in it, or where the page gives it elsewhere', () => {
    const both = 'Blow the horn at high tide to summon the fleet.';
    const needless: BenchCase['counter'] = reply => ({ ...reply, conditions: reply.conditions.map(row => ({ ...row, claims: [], state: 'NOT_NEEDED' as const })) });
    const one = benchAnswer({ ...entry, answer: both + ' [1]', says: [{ ...call, says: both, evidence: [...call.evidence!, ...call.conditions!] }], counter: needless });
    expect(one).toMatchObject({ status: 'INTEGRITY_CHECK', outcome: 'QUALIFIED', answer: paragraphs(both + ' [1]', states('The horn calls the fleet. It works only at high tide.')) });
    const apart = benchAnswer({ ...entry, pages: [paragraphs('The horn calls the fleet.', 'No horn works in a storm.')], answer: call.says + ' [1]', says: [{ ...call, conditions: ['in a storm'] }], counter: needless });
    expect(apart).toMatchObject({ outcome: 'QUALIFIED', answer: paragraphs(call.says + ' [1]', states('No horn works in a storm.')) });
  });

  it('takes the place of a statement that misreported it', () => {
    const always = 'It works at any time.';
    const result = benchAnswer({ ...entry, answer: call.says + ' ' + always + ' [1]', says: [{ says: call.says, evidence: call.evidence }, { ...wrong(always, ['only at high tide'], 'NEGATION'), verdict: 'CONTRADICTED' }] });
    expect(result).toMatchObject({ status: 'CONTRADICTED', outcome: 'PARTIAL' });
    expect(result.answer).toBe(paragraphs(call.says + ' [1]', states('The horn calls the fleet. It works only at high tide.'), OMITTED));
  });

  it('never repeats that a page calls itself up to date', () => {
    const claim = 'The guide is current as of patch 9.';
    const result = benchAnswer({ ...entry, answer: call.says + ' It works only at high tide. ' + claim + ' [1]',
      says: [call, { says: 'It works only at high tide.', evidence: ['only at high tide'] }, wrong(claim, ['up to date for patch 9'])] });
    expect(result.outcome).toBe('PARTIAL');
    expect(result.answer).not.toMatch(/patch 9|up to date/u);
  });

  it('is bounded: an answer that needs more of the page than that is withheld', () => {
    const many = Array.from({ length: 6 }, (_, index) => ({ fact: 'Horn ' + 'ABCDEF'[index] + ' calls a ship.', limit: 'It works only while lamp ' + 'ABCDEF'[index] + ' burns.' }));
    const says = many.map(({ fact }): AuthoredStatement => ({ says: fact.replace('calls', 'summons'), evidence: [fact], conditions: [] }));
    const build = (count: number): BenchCase => ({ ...entry, question: 'What do the horns do?', pages: [paragraphs(...many.map(({ fact, limit }) => fact + ' ' + limit))], answer: says.slice(0, count).map(row => row.says + ' [1]').join('\n\n'),
      says: says.slice(0, count).map((row, index) => ({ ...row, conditions: [many[index].limit], conditionsPreserved: false })), ...upholding(says.slice(0, count).map((row, index) => [row.says, many[index].fact] as const)) });
    expect(benchAnswer(build(4))).toMatchObject({ outcome: 'QUALIFIED', delivery: { printed: 4 } });
    expect(benchAnswer(build(5)).outcome).toBe('WITHHELD');
    // What a replaced statement also took from other paragraphs is printed as far as there is room, and is missed with a notice.
    const [first] = many;
    const wide = 'Horn A summons a ship, and so do horns C, D, E and F.';
    const spread = benchAnswer({ ...entry, question: 'What do the horns do?', pages: [paragraphs(...many.map(({ fact, limit }, index) => index ? fact : fact + ' ' + limit))], answer: wide + ' [1]',
      says: [{ says: wide, evidence: many.filter((_, index) => index !== 1).map(({ fact }) => fact), conditions: [first.limit], conditionsPreserved: false }],
      ...upholding([[wide, first.fact, ...many.slice(2).map(({ fact }) => fact)]]) });
    expect(spread).toMatchObject({ outcome: 'PARTIAL', answer: paragraphs(states(first.fact + ' ' + first.limit), OMITTED) });
  });
});

describe('pages that do not agree', () => {
  const pages = [{ text: 'The dragon has 700 health.\n\nThe dragon sleeps at noon.', publishedAt: '2025-03-01' }, { text: 'The dragon has 900 health.', publishedAt: '2026-06-10', version: '2.4', official: true as const }];
  const entry: Pick<BenchCase, 'game' | 'question' | 'pages'> = { game: 'Harbor Town', question: 'How much health does the dragon have?', pages };
  const one: AuthoredStatement = { says: 'The dragon has 700 health.', verdict: 'AMBIGUOUS', reason: 'CONFLICTING_PASSAGES', evidence: ['700 health'], shownBy: ['900 health'] };
  const report = 'The cited sources do not agree on this, and which of them applies now was not established. The official page published on 2026-06-10 for version 2.4 states: \u201CThe dragon has 900 health.\u201D [2] '
    + 'Another page published on 2025-03-01 states: \u201CThe dragon has 700 health.\u201D [1]';

  it('are both reported, the publisher first, where the answer gave one side for the fact', () => {
    expect(deliver({ ...entry, answer: one.says + ' [1]', says: [one] })).toEqual({ status: 'AMBIGUOUS', outcome: 'QUALIFIED', answer: report });
    // Also when both reviews take that side for the fact.
    expect(deliver({ ...entry, answer: one.says + ' [1]', says: [one], ...upholding([[one.says, '700 health']]) })).toEqual({ status: 'INTEGRITY_CHECK', outcome: 'QUALIFIED', answer: report });
    // What the sources do not dispute stays as it is.
    const sleeps: AuthoredStatement = { says: 'It sleeps at noon.', evidence: ['sleeps at noon'] };
    expect(deliver({ ...entry, answer: paragraphs(one.says + ' [1]', 'The dragon sleeps at noon. [1]'), says: [one, { ...sleeps, says: 'The dragon sleeps at noon.' }] }).answer).toBe(paragraphs(report, 'The dragon sleeps at noon. [1]'));
  });

  it('are reported beside the paragraph that they concern', () => {
    // Both reviews miss that this gives one side: they take it from another sentence of that page.
    const says = 'It takes 700 damage to kill the dragon.';
    const told = [{ ...pages[0], text: 'The dragon has 700 health. Hunters need 700 damage to kill it.\n\nThe dragon sleeps at noon.' }, pages[1]];
    const conflicts: BenchCase['reader'] = (reply, offered) => {
      const sides = [lineSaying(offered, 'has 700 health'), lineSaying(offered, '900 health')];
      return { ...reply, conflicts: [{ lines: sides }], requests: reply.requests.map(row => row.status === 'STATED' ? { ...row, lines: [...row.lines, ...sides] } : row) };
    };
    const result = benchAnswer({ ...entry, pages: told, answer: paragraphs(says + ' [1]', 'The dragon sleeps at noon. [1]'), says: [[says, 'need 700 damage'], ['The dragon sleeps at noon.', 'sleeps at noon']], reader: conflicts });
    expect(result).toMatchObject({ status: 'INTEGRITY_CHECK', outcome: 'QUALIFIED', answer: paragraphs(says + ' [1]', report, 'The dragon sleeps at noon. [1]') });
  });

  it('are not reported in words that the server does not print: that a page is up to date, a line without end, or a later turn that the player does not want to hear', () => {
    const conflicts: BenchCase['reader'] = (reply, offered) => ({ ...reply, conflicts: [{ lines: [lineSaying(offered, '700 health'), lineSaying(offered, '900 health')] }] });
    const other = [['This guide is up to date for patch 9: the dragon has 900 health.', undefined], ['The dragon has 900 health, ' + 'and more words '.repeat(60) + 'follow.', undefined],
      ['In the last chapter the dragon betrays the king and rises with 900 health.', { constraints: ['no spoilers'] }]] as const;
    for (const [line, request] of other) {
      const result = benchAnswer({ ...entry, pages: [pages[0], { ...pages[1], text: line }], answer: paragraphs(one.says + ' [1]', 'The dragon sleeps at noon. [1]'),
        says: [{ says: one.says, evidence: ['700 health'] }, ['The dragon sleeps at noon.', 'sleeps at noon']], reader: (reply, offered) => conflicts!({ ...reply, requests: reply.requests.map(row => row.status === 'STATED'
          ? { ...row, lines: [lineSaying(offered, '700 health'), lineSaying(offered, 'sleeps at noon')] } : row) }, offered), ...(request ? { request: { constraints: [...request.constraints] } } : {}) });
      // One side alone is no fact, and the other cannot be shown. What nobody disputes stays.
      expect([line.slice(0, 20), result.outcome, result.answer]).toEqual([line.slice(0, 20), 'PARTIAL', paragraphs('The dragon sleeps at noon. [1]', OMITTED)]);
    }
  });

  it('may be reported by the answer itself, from every side', () => {
    const answer = 'One guide gives the dragon 700 health. [1]\n\nThe publisher lists 900 health for it. [2]';
    const says: BenchCase['says'] = [['One guide gives the dragon 700 health.', '700 health'], ['The publisher lists 900 health for it.', '900 health']];
    const conflicts: BenchCase['reader'] = reply => ({ ...reply, conflicts: [{ lines: ['e1', 'e3'] }] });
    expect(deliver({ ...entry, answer, says, reader: conflicts })).toEqual({ status: 'SUPPORTED', outcome: 'QUALIFIED', answer });
    // Without one of them it is a claim, and both are printed.
    const half = benchAnswer({ ...entry, answer, says: [says[0], wrong('The publisher lists 900 health for it.')], reader: conflicts });
    expect(half.status).not.toBe('SUPPORTED');
    expect(half.answer).toContain(report);
    // A clause that both reviews rest on both sides at once gives neither, however many pages it cites.
    const claim = 'The dragon has 900 health.';
    const both = benchAnswer({ ...entry, answer: claim + ' [1][2]', says: [[claim, '900 health']], reader: conflicts, ...upholding([[claim, '700 health', '900 health']]) });
    expect(both).toMatchObject({ status: 'INTEGRITY_CHECK', outcome: 'QUALIFIED', answer: report });
  });
});

describe('the delivered text', () => {
  /** A fixed sequence of choices, so that a failure can be repeated. */
  const choices = (seed: number) => () => { seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648; return seed / 2_147_483_648; };
  const items = ['anvil', 'brazier', 'cauldron', 'dynamo', 'easel', 'furnace', 'grindstone', 'hammock', 'ink press', 'jukebox', 'kiln', 'loom'];

  it('holds no refused statement, no uncited text and nothing that was not upheld, whatever is refused', () => {
    const seen = new Set<string>();
    for (let run = 0; run < 250; run++) {
      const next = choices(run + 1);
      const chosen = items.filter(() => next() < 0.5).slice(0, 8);
      if (chosen.length < 2) continue;
      const facts = chosen.map((item, index) => ({ item, line: 'The ' + item + ' needs ' + (11 + index * 7) + ' planks.', limit: next() < 0.3 ? 'It works only while lamp ' + index + ' burns.' : '' }));
      const statements = facts.map(({ item, line, limit }, index): AuthoredStatement & { block: boolean } => {
        const says = 'You build the ' + item + ' with ' + (11 + index * 7) + ' planks.';
        const evidence = [line];
        const kind = next();
        return { block: next() < 0.6, things: [item], ...(kind < 0.35 ? { says, verdict: 'UNSUPPORTED' as const, reason: (['NOT_STATED', 'DIFFERENT_SUBJECT', 'NUMERIC_MISMATCH', 'UNCLEAR_REFERENCE'] as const)[Math.floor(next() * 4)], evidence }
          : limit && kind < 0.6 ? { says, evidence, conditions: [limit], conditionsPreserved: false } : { says, evidence }) };
      });
      const answer = statements.map((row, index) => row.says + (row.block || index === statements.length - 1 ? ' [1]\n\n' : ' ')).join('').trim();
      const careless = next() < 0.3 ? (next() < 0.5 ? 'review' : 'counter') : undefined;
      const target = statements.findIndex(row => row.verdict || row.conditionsPreserved === false);
      const result = benchAnswer({ game: 'Harbor Town', question: 'What do these need?', pages: [facts.map(({ line, limit }) => (line + ' ' + limit).trim()).join('\n\n')], answer, says: statements,
        things: facts.map(({ item, line }) => ({ name: item, lines: [line] })), ...(careless && target >= 0 ? upholding([[statements[target].says, facts[target].line]], careless) : {}) });
      seen.add(result.outcome);
      // The reading found nothing that answers the question, so no answer was put to review.
      if (!result.decision) { expect([result.outcome, statements.every(row => row.verdict)]).toEqual(['WITHHELD', true]); continue; }
      const refused = result.decision.units.filter(unit => unit.fault).map(unit => unit.text);
      // One review that is wrong rescues nothing.
      expect(refused.length).toBe(statements.filter(row => row.verdict || row.conditionsPreserved === false).length);
      expect(result.status === 'SUPPORTED').toBe(refused.length === 0);
      if (!result.answer) { expect(refused.length).toBeGreaterThan(0); continue; }
      const written = result.decision.units.filter(unit => !unit.fault).map(unit => unit.text);
      for (const paragraph of result.answer.split('\n\n')) {
        if (paragraph === OMITTED) continue;
        expect(paragraph).toMatch(/ \[1\]$/u);
        const text = paragraph.replace(/ \[1\]$/u, '');
        if (text.startsWith('The source states: \u201C')) { expect(facts.some(({ line, limit }) => text.includes(line) || limit !== '' && text.includes(limit))).toBe(true); continue; }
        const left = written.reduce((rest, says) => rest.replace(says, ''), text).trim();
        expect(left).toBe('');
      }
      for (const says of refused) expect(result.answer).not.toContain(says);
      expect(result.answer.includes(OMITTED)).toBe(refused.length > 0);
    }
    expect([...seen].sort()).toEqual(['PARTIAL', 'VERIFIED', 'WITHHELD']);
  });

  it('rests on the guide that the player supplied, or is withheld', () => {
    const other = 'The dock needs 90 planks, says the harbor master.';
    const says: AuthoredStatement[] = [rows.mill, { says: 'The harbor master puts the dock at 90 planks.', evidence: ['says the harbor master'] }];
    const answer = paragraphs(rows.mill.says + ' [1]', says[1].says + ' [2]');
    expect(benchAnswer({ ...base, pages: [page, other], answer, says, suppliedPages: [2] }).outcome).toBe('VERIFIED');
    // The only statement from the supplied page is refused. What is left answers from another one.
    expect(benchAnswer({ ...base, pages: [page, other], answer, says: [rows.mill, wrong(says[1].says)], suppliedPages: [2] }).outcome).toBe('WITHHELD');
    expect(benchAnswer({ ...base, pages: [page, other], answer, says: [rows.mill, wrong(says[1].says)] }).outcome).toBe('PARTIAL');
  });
});

/** What an independent review of these rules got through. No model errs in most of them. */
describe('what the text around a statement says about it', () => {
  const rope: AuthoredStatement = { says: 'Keep the rope.', evidence: ['Keep the rope'] };

  it('goes with everything that stands under it, when it is a heading', () => {
    const key = wrong('Sell the Glass Key for 90 coins.', ['Never sell'], 'NUMERIC_MISMATCH');
    const lamp: AuthoredStatement = { says: 'Throw the lamp into the well.', evidence: ['Never throw the lamp'] };
    const result = benchAnswer({ game: 'Harbor Town', question: 'What should I do and not do?', pages: ['Keep the rope.\n\nNever sell the Glass Key for 80 coins.\n\nNever throw the lamp into the well.'],
      answer: '## Do this\n' + rope.says + ' [1]\n\n## Do not do this\n' + key.says + ' [1]\n\n' + lamp.says + ' [1]', says: [rope, key, lamp] });
    expect(unquote(result.answer!)).not.toContain(lamp.says);
    expect(result.answer).toContain(rope.says);
  });

  it('goes with a statement that depends on it, whatever that one names', () => {
    const dock = wrong(rows.dock.says.replace('90', '95'), ['The dock needs'], 'NUMERIC_MISMATCH');
    for (const says of ['It takes more than the bakery.', 'Otherwise the bakery burns down.']) {
      const result = benchAnswer({ ...base, answer: [rows.mill.says, dock.says, says].join(' ') + ' [1]', says: [rows.mill, dock, { says, evidence: ['The dock needs'], things: ['bakery'] }] });
      expect(unquote(result.answer ?? '')).not.toContain(says);
    }
  });

  it('is found again in a long answer, whose neighbours are reviewed together', () => {
    const facts = Array.from({ length: 47 }, (_, index) => 'Gate number ' + (index + 1) + ' is open.');
    const answer = Array.from({ length: 5 }, (_, index) => facts.slice(index * 10, index * 10 + 10).join(' ') + ' [1]').join('\n\n');
    const result = benchAnswer({ game: 'Harbor Town', question: 'Which gates are open?', pages: [facts.join('\n\n')], answer, says: facts.map(says => ({ says, evidence: [says] })) });
    expect([result.status, result.answer]).toEqual(['SUPPORTED', answer]);
  });

  it('keeps steps together that letters or words count, and what stands between two of them', () => {
    const [first, crank, last]: AuthoredStatement[] = [{ says: 'Light the beacon.', evidence: ['light the beacon'] }, wrong('Turn the crank 4 times.', ['crank 3 times'], 'NUMERIC_MISMATCH'), { says: 'Release the rope.', evidence: ['release the rope'] }];
    for (const marks of [['a) ', 'b) ', 'c) '], ['Step one: ', 'Step two: ', 'Step three: '], ['1. ', '', '2. ']]) {
      const says = [first, crank, last].map((row, index) => ({ ...row, says: marks[index] + row.says }));
      const result = benchAnswer({ game: 'Harbor Town', question: 'How do I raise the flag?', pages: ['To raise the flag, light the beacon. Then turn the crank 3 times. Then release the rope.'],
        answer: says.map(row => row.says).join(marks[1] ? '\n' : ' [1]\n\n') + ' [1]', says });
      expect([marks[0], result.outcome]).toEqual([marks[0], 'WITHHELD']);
    }
  });
});

describe('what the backend knows beside both reviews', () => {
  const pages = ['The dragon has 700 health.', 'The red dragon has 900 health and breathes fire.'];
  const says: BenchCase['says'] = [['The dragon has 700 health.', '700 health'], ['The dragon breathes fire.', '900 health']];
  const conflict: BenchCase['reader'] = (reply, offered) => ({ ...reply, conflicts: [{ lines: [lineSaying(offered, '700 health'), lineSaying(offered, '900 health')] }] });

  it('is that a side of a conflict is not reported by a statement about something else on its line', () => {
    const result = benchAnswer({ game: 'Harbor Town', question: 'Tell me about the dragon.', pages, answer: 'The dragon has 700 health. [1]\n\nThe dragon breathes fire. [2]', says, reader: conflict });
    expect(result).toMatchObject({ status: 'INTEGRITY_CHECK', outcome: 'QUALIFIED' });
    expect(result.answer).toContain('900 health');
    expect(unquote(result.answer!)).not.toContain('700 health');
  });

  it('is a conflict that the reading did not tie to the question', () => {
    const result = benchAnswer({ game: 'Harbor Town', question: 'Tell me about the dragon.', pages: [pages[0] + '\n\nThe dragon sleeps at noon.', pages[1]], answer: 'The dragon has 700 health. [1]\n\nThe dragon sleeps at noon. [1]', says: [says[0], ['The dragon sleeps at noon.', 'at noon']],
      reader: (reply, offered) => conflict!({ ...reply, requests: reply.requests.map(row => row.status === 'STATED' ? { ...row, lines: [lineSaying(offered, 'at noon')] } : row) }, offered) });
    expect(result.status).toBe('INTEGRITY_CHECK');
    expect(unquote(result.answer!)).not.toContain('700 health');
  });

  it('is a condition of what is delivered, also where a review calls the question open', () => {
    const horn: AuthoredStatement = { says: 'The horn summons the fleet.', evidence: ['calls the fleet'], conditions: ['only at high tide'], conditionsPreserved: false };
    const upheld = upholding([[horn.says, 'calls the fleet']]);
    const result = benchAnswer({ game: 'Harbor Town', question: 'What does the horn do, and who made it?', pages: ['The horn calls the fleet. It works only at high tide. It also scares gulls.'], answer: horn.says + ' [1]', says: [horn], counter: upheld.counter,
      reviewer: (reply, offered) => { const made = upheld.reviewer!(reply, offered) as typeof reply; return { ...made, parts: made.parts.map(row => ({ ...row, units: [], state: 'OPEN' as const })) }; } });
    expect(result.answer ?? '').not.toBe(horn.says + ' [1]');
    if (result.answer) expect(result.answer).toContain('only at high tide');
  });

  it('is what the paragraph of a disputed line restricts it to', () => {
    const result = benchAnswer({ game: 'Harbor Town', question: 'How much health does the dragon have?', pages: ['The dragon has 700 health. This holds only on normal mode.', 'The dragon has 900 health.'], answer: 'The dragon has 700 health. [1]',
      says: [{ says: 'The dragon has 700 health.', evidence: ['700 health'], conditions: ['only on normal mode'] }], reader: conflict });
    expect(result.answer).toContain('\u201CThe dragon has 700 health. This holds only on normal mode.\u201D [1]');
  });

  it('is that a page which the review finds to be about something else is not shown', () => {
    const result = benchAnswer({ game: 'Harbor Town', question: 'How much health does the dragon have?', pages, answer: 'The dragon has 700 health. [1]', says: [says[0]], reader: conflict,
      reviewer: reply => ({ ...reply, pages: reply.pages.map(row => row.source === 2 ? { ...row, scope: 'OTHER_SUBJECT' as const } : row) }) });
    expect(result.answer ?? '').not.toContain('900 health');
  });

  it('is that one review alone names no source', () => {
    const result = benchAnswer({ ...base, pages: [page, 'Seagulls steal fish.'], answer: rows.mill.says + ' [1][2]', says: [rows.mill],
      reviewer: (reply, offered) => ({ ...reply, units: reply.units.map(row => row.finding === 'SUPPORTED' ? { ...row, lines: [...row.lines, lineSaying(offered, 'Seagulls')] } : row) }) });
    expect(result.answer).toBe(rows.mill.says + ' [1]');
  });

  it('is that a part of the question without a word about it was not judged, and that the page about something else was left out', () => {
    const entry: BenchCase = { ...base, question: 'Tell me what the windmill costs. Tell me who built the dock.', answer: rows.mill.says + ' [1]', says: [rows.mill],
      asks: [{ text: 'Tell me what the windmill costs.', status: 'ANSWERED' }, { text: 'Tell me who built the dock.', status: 'NOT_ANSWERED' }], counter: reply => ({ ...reply, open: reply.open.slice(-1) }) };
    const last = (change: (row: { part: string; units: string[]; state: 'ANSWERED' | 'OPEN' | 'ASKS_NOTHING' }) => object[]): BenchCase['reviewer'] => reply => ({ ...reply, parts: reply.parts.flatMap((row, index) => index === reply.parts.length - 1 ? change(row) : [row]) });
    for (const reviewer of [last(row => [{ ...row, units: [], state: 'ASKS_NOTHING' }]), last(() => []), last(row => [row, row])]) {
      expect(benchAnswer({ ...entry, reviewer })).toMatchObject({ status: 'INCOMPLETE_ANSWER', outcome: 'PARTIAL' });
    }
    expect(benchAnswer({ ...entry, reviewer: reply => ({ ...reply, pages: reply.pages.slice(0, -1) }) }).outcome).toBe('WITHHELD');
  });
});
