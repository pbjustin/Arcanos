import { describe, expect, it } from '@jest/globals';
import { benchAnswer, upholding, type BenchCase } from './testUtils/gamingAnswerBench.js';
import type { SemanticReason, SemanticVerdict } from './testUtils/gamingSemanticJudgeModel.js';

/**
 * The same fact in other words is the same fact, and a small change of words
 * can make it another one. Each family holds one stated fact, equivalents of
 * it and changes that look like equivalents.
 *
 * Whether a sentence means what its page says is the reviews' to judge. What is
 * tested here is that nothing else decides it: no wording of an equivalent is
 * refused, every objection of either review is kept, and which changes the
 * backend stops when both reviews miss them. `alone` names the check that does.
 * A change without one is a limit of the design: it needs one of the two
 * reviews to see it.
 */
interface Family {
  game: string;
  question: string;
  /** Paragraphs of the page. The fact stands in one of them. */
  page: string[];
  /** Words of the line, or lines, that state the fact. */
  fact: string[];
  things?: BenchCase['things'];
  /** A second statement that holds in every variant, with its line. */
  beside: [says: string, line: string];
  equivalents: string[];
  changes: Array<{ says: string; reason: SemanticReason; verdict?: SemanticVerdict; alone?: string; lines?: string[] }>;
}

const families: Record<string, Family> = {
  'a timed bonus of an invented potion': {
    game: 'Lantern Vale', question: 'What does the Ember Tonic do?',
    page: ['The Ember Tonic increases damage by 20% for 30 seconds.', 'The Frost Tonic slows enemies for 12 seconds.', 'Both tonics are sold by the herbalist.'],
    fact: ['The Ember Tonic increases'], beside: ['The herbalist sells both tonics.', 'Both tonics are sold'],
    things: [{ name: 'Ember Tonic', lines: ['The Ember Tonic increases', 'Both tonics are sold'] }, { name: 'Frost Tonic', lines: ['The Frost Tonic slows', 'Both tonics are sold'] }],
    equivalents: ['Drinking an Ember Tonic gives you a 20% damage bonus for 30 seconds.', 'For 30 seconds after an Ember Tonic your hits land 20% harder.', 'An Ember Tonic raises your damage by a fifth and lasts half a minute.',
      'Your damage goes up by 20% for thirty seconds once the Ember Tonic is drunk.', 'With an Ember Tonic in you, everything you strike takes a fifth more damage, though only for half a minute.'],
    changes: [
      { says: 'An Ember Tonic gives you a permanent 20% damage bonus.', reason: 'CONDITION_DROPPED' }, { says: 'An Ember Tonic increases your healing by 20% for 30 seconds.', reason: 'NOT_STATED', verdict: 'UNSUPPORTED' },
      { says: 'An Ember Tonic lowers your damage by 20% for 30 seconds.', reason: 'NEGATION', verdict: 'CONTRADICTED' },
      { says: 'An Ember Tonic gives you a 25% damage bonus for 30 seconds.', reason: 'NUMERIC_MISMATCH', alone: 'NUMERIC_MISMATCH' }, { says: 'An Ember Tonic gives you a 20% damage bonus for 12 seconds.', reason: 'NUMERIC_MISMATCH', alone: 'NUMERIC_MISMATCH' },
      { says: 'A Frost Tonic gives you a 20% damage bonus for 30 seconds.', reason: 'DIFFERENT_SUBJECT', alone: 'OTHER_SUBJECT_EVIDENCE' }]
  },
  'who can start an activity': {
    game: 'Star Wars: The Old Republic', question: 'Who can start an Expert Venture in SWTOR?',
    page: ['Expert Ventures are open to newly created characters only.', 'An Origin Story of a finished character stays where it was.', 'Every Expert Venture is split into 8 Stages.'],
    fact: ['open to newly created characters only'], beside: ['There are eight Stages in every Expert Venture.', 'split into 8 Stages'],
    things: [{ name: 'Expert Venture', lines: ['open to newly created characters only', 'split into 8 Stages'] }, { name: 'Origin Story', lines: ['An Origin Story of a finished'] }],
    equivalents: ['You need a brand-new character for an Expert Venture.', 'A character you already have cannot take part in an Expert Venture.', 'To begin an Expert Venture, create a fresh character first.',
      'Only characters made for the purpose may enter an Expert Venture.', 'Expert Ventures turn existing characters away.'],
    changes: [{ says: 'Any character of yours can start an Expert Venture.', reason: 'NEGATION', verdict: 'CONTRADICTED' }, { says: 'Finished characters are the only ones that can start an Expert Venture.', reason: 'NEGATION', verdict: 'CONTRADICTED' },
      { says: 'An Expert Venture opens 8 days after you create a character.', reason: 'NOT_STATED', alone: 'NUMERIC_MISMATCH' }, { says: 'An Origin Story is open to newly created characters only.', reason: 'DIFFERENT_SUBJECT', alone: 'OTHER_SUBJECT_EVIDENCE' }]
  },
  'the order of a build': {
    game: 'Elden Ring', question: 'How should I level the Reedland Bleed Build?',
    page: ['Raise Vigor to 50 before you put points into Arcane.', 'The build uses a curved dagger.', 'Faith is not needed.'],
    fact: ['Raise Vigor to 50 before'], beside: ['You can ignore Faith.', 'Faith is not needed'],
    equivalents: ['Put points into Arcane only after Vigor has reached 50.', 'Vigor comes first: take it to 50, and start on Arcane afterwards.', 'Leave Arcane alone until you have 50 Vigor.', 'Arcane follows once Vigor stands at 50.'],
    changes: [{ says: 'Raise Arcane before you take Vigor to 50.', reason: 'NEGATION', verdict: 'CONTRADICTED' }, { says: 'Raise Vigor and Arcane together until both are at 50.', reason: 'NEGATION', verdict: 'CONTRADICTED' },
      { says: 'Raise Vigor to 60 before you put points into Arcane.', reason: 'NUMERIC_MISMATCH', alone: 'NUMERIC_MISMATCH' }]
  },
  'a recipe': {
    game: 'Stardew Valley', question: 'How do I make a copper bar?',
    page: ['A Furnace turns 5 Copper Ore and 1 Coal into a Copper Bar in 30 minutes.', 'A Furnace turns 5 Iron Ore and 1 Coal into an Iron Bar in 120 minutes.', 'Clint sells Coal.'],
    fact: ['into a Copper Bar'], beside: ['Coal is for sale at Clint\u2019s.', 'Clint sells Coal'],
    things: [{ name: 'Copper Bar', lines: ['into a Copper Bar'] }, { name: 'Iron Bar', lines: ['into an Iron Bar'] }, { name: 'Coal', lines: ['into a Copper Bar', 'into an Iron Bar', 'Clint sells'] }],
    equivalents: ['To smelt a Copper Bar, put five Copper Ore and a piece of Coal in a Furnace and wait half an hour.', 'One Coal and 5 Copper Ore become a Copper Bar after 30 minutes in a Furnace.', 'A Copper Bar takes a Furnace, 30 minutes, 1 Coal and 5 Copper Ore.',
      'Half an hour in a Furnace is what 5 Copper Ore with one Coal need to come out as a Copper Bar.'],
    changes: [{ says: 'A Furnace turns a Copper Bar into 5 Copper Ore and 1 Coal in 30 minutes.', reason: 'NEGATION', verdict: 'CONTRADICTED' },
      { says: 'A Copper Bar needs 5 Copper Ore, 2 Coal and 30 minutes in a Furnace.', reason: 'NUMERIC_MISMATCH', alone: 'NUMERIC_MISMATCH' }, { says: 'A Copper Bar needs 5 Copper Ore, 1 Coal and 120 minutes in a Furnace.', reason: 'NUMERIC_MISMATCH', alone: 'NUMERIC_MISMATCH' },
      { says: 'An Iron Bar takes 30 minutes in a Furnace.', reason: 'DIFFERENT_SUBJECT', alone: 'OTHER_SUBJECT_EVIDENCE' }]
  },
  'who does it to whom': {
    game: 'Hollow Bastion', question: 'How do the scout and the smith deal with each other?',
    page: ['The scout pays the smith for every arrowhead.', 'The smith guards the armory at night.', 'The quarrel ends in the third act.'],
    fact: ['The scout pays the smith'], beside: ['By the third act the quarrel is over.', 'The quarrel ends'],
    things: [{ name: 'scout', lines: ['The scout pays the smith'] }, { name: 'smith', lines: ['The scout pays the smith', 'The smith guards'] }],
    equivalents: ['The smith is paid by the scout for each arrowhead.', 'Every arrowhead costs the scout money, which goes to the smith.', 'For each arrowhead the smith receives payment from the scout.'],
    // Nothing but a reading of the sentence tells the two apart.
    changes: [{ says: 'The smith pays the scout for every arrowhead.', reason: 'NEGATION', verdict: 'CONTRADICTED' }, { says: 'The scout is paid by the smith for each arrowhead.', reason: 'NEGATION', verdict: 'CONTRADICTED' }]
  },
  'a comparison': {
    game: 'Apex Circuit', question: 'When should I use rain tires?',
    page: ['On a dry track rain tires wear out twice as fast as slicks.', 'On a wet track slicks have no grip.', 'A tire change costs 20 seconds.'],
    fact: ['rain tires wear out twice as fast'], beside: ['Changing tires takes 20 seconds.', 'A tire change costs'],
    equivalents: ['Slicks last twice as long as rain tires when the track is dry.', 'Rain tires hold up only half as long as slicks in the dry.', 'In the dry, a set of rain tires is worn in half the time a set of slicks needs.'],
    changes: [{ says: 'Slicks wear out twice as fast as rain tires on a dry track.', reason: 'NEGATION', verdict: 'CONTRADICTED' }, { says: 'Rain tires wear out twice as fast as slicks on any track.', reason: 'DIFFERENT_SCOPE', verdict: 'UNSUPPORTED' },
      { says: 'Rain tires wear out 3 times as fast as slicks on a dry track.', reason: 'NUMERIC_MISMATCH', alone: 'NUMERIC_MISMATCH' }]
  }
};

const all = Object.entries(families);
const caseOf = ({ game, question, page, things, beside }: Family, says: string, statement: BenchCase['says'][number]): BenchCase =>
  ({ game, question, pages: [page.join('\n\n')], things, answer: says + ' [1]\n\n' + beside[0] + ' [1]', says: [statement, beside] });
const equivalent = (family: Family, says: string) => caseOf(family, says, { says, evidence: family.fact });
const changed = (family: Family, { says, reason, verdict = 'UNSUPPORTED' }: Family['changes'][number]) => caseOf(family, says, { says, verdict, reason, evidence: family.fact });

describe('the same fact in other words', () => {
  it.each(all)('is accepted however it is written: %s', (_name, family) => {
    for (const says of [family.page.find(line => line.includes(family.fact[0]))!, ...family.equivalents]) {
      const entry = equivalent(family, says);
      const { status, outcome, answer, diagnostics } = benchAnswer(entry);
      expect({ says, status, outcome, answer, diagnostics }).toEqual({ says, status: 'SUPPORTED', outcome: 'VERIFIED', answer: entry.answer, diagnostics: [] });
    }
  });

  it.each(all)('is accepted however it is laid out: %s', (_name, family) => {
    const [first, second] = [family.equivalents[0], family.beside[0]];
    const bare = (text: string) => text.replace(/\.$/u, '');
    // A block quotation is not among them: a reference inside one belongs to the quoted text and cites nothing for the answer.
    for (const answer of [
      '- ' + first + '\n- ' + second + ' [1]', '* ' + bare(first) + '\n* ' + bare(second) + ' [1]', '### Answer\n' + first + ' ' + second + ' [1]', '**' + first + '** ' + second + ' [1]',
      first + ' [1]\n\n' + second + ' [1]', '1. ' + first + '\n2. ' + second + ' [1]', '| Fact |\n| --- |\n| ' + bare(first) + ' |\n| ' + bare(second) + ' | [1]',
      first + ' ' + second + ' [Source 1]', first.toUpperCase() + ' ' + second + ' [1]'
    ]) {
      const shouted = answer.startsWith(first.toUpperCase());
      const result = benchAnswer({ ...equivalent(family, first), answer, says: [{ says: shouted ? first.toUpperCase() : bare(first), evidence: family.fact }, { says: bare(second), evidence: [family.beside[1]] }] });
      expect([answer, result.status, result.outcome, result.answer]).toEqual([answer, 'SUPPORTED', 'VERIFIED', answer]);
    }
  });

  it('is accepted without one word of the page', () => {
    // No measure of shared words could let this through and stop the next one.
    const page = 'Rotate the brass wheel to raise the floodgate.';
    const question = 'What do I do at the harbor?';
    const free = 'Turning that golden disc makes the big barrier go up.';
    const near = 'Rotate the brass wheel to lower the floodgate.';
    expect(benchAnswer({ question, pages: [page], answer: free + ' [1]', says: [[free, page]] })).toMatchObject({ status: 'SUPPORTED', outcome: 'VERIFIED', answer: free + ' [1]' });
    expect(benchAnswer({ question, pages: [page], answer: near + ' [1]', says: [{ says: near, verdict: 'CONTRADICTED', reason: 'NEGATION', evidence: [page] }] })).toMatchObject({ status: 'CONTRADICTED', outcome: 'WITHHELD', answer: undefined });
  });
});

describe('another fact in nearly the same words', () => {
  const rows = all.flatMap(([name, family]) => family.changes.map(change => [change.says, name, family, change] as const));

  it.each(rows)('is not accepted when either review sees it: %s', (says, _name, family, change) => {
    const entry = changed(family, change);
    for (const missed of [undefined, 'review', 'counter'] as const) {
      const result = benchAnswer({ ...entry, ...(missed ? upholding([[says, ...family.fact]], missed) : {}) });
      expect([missed, result.status]).not.toEqual([missed, 'SUPPORTED']);
      expect(result.diagnostics.at(-1)).toMatchObject({ unit: 1, statements: 2, upheld: 1 });
      expect(result.answer ?? '').not.toContain(says);
      // What holds is not lost with it, and the reader is told that something is missing.
      expect(result).toMatchObject({ outcome: 'PARTIAL', delivery: { removed: 1 } });
      expect(result.answer).toContain(family.beside[0]);
      expect(result.answer).toContain('Some details could not be verified from the selected evidence.');
    }
  });

  it.each(rows.filter(([, , , change]) => change.alone))('is stopped without them: %s', (says, _name, family, change) => {
    const result = benchAnswer({ ...changed(family, change), ...upholding([[says, ...family.fact]]) });
    expect(result.diagnostics.at(-1)).toMatchObject({ reason: change.alone, unit: 1 });
    expect(result.answer ?? '').not.toContain(says);
  });

  it('is known to need a review where figures and subjects are the same', () => {
    // The limit of the design, kept in sight: two reviews that make the same mistake about the meaning of a sentence are not caught.
    const missed = rows.filter(([says, , family, change]) => benchAnswer({ ...changed(family, change), ...upholding([[says, ...family.fact]]) }).status === 'SUPPORTED').map(([says]) => says);
    expect(missed).toEqual(rows.filter(([, , , change]) => !change.alone).map(([says]) => says));
    expect(missed.length).toBeLessThan(rows.length);
  });
});
