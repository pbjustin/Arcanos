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
