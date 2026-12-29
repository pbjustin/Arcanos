import { describe, expect, it } from '@jest/globals';
import { checkGamingReason, gamingDecidingWords, gamingPremiseSentences } from '../src/shared/gaming/gamingStatementSupport.js';

// Whether the words of accepted passages prove a reason. The games and pages are invented for this file.
interface Section { headings?: string[]; titles?: string[]; sentences: string[] }
interface Page { sections: Section[]; /** What the page says of each thing, as a model can put it. */ facts: Record<string, string[]>; /** What holds of nothing without its condition. */ never?: string[] }

const PAGES: Record<string, Page> = {
  'a table': { sections: [{ headings: ['Shields'], titles: ['Shields for Beginners'], sentences: ['The harbor smith sells three shields.', 'Shield: Gate Shield; Block: 80; Weight: 12 stones; Price: 300 gold',
    'Shield: Reed Shield; Block: 35; Weight: 4 stones; Price: 40 gold', 'Shield: Mirror Shield; Block: 55; Weight: 7 stones; Price: 900 gold'] }],
  facts: { 'Gate Shield': ['has 80 block', 'weighs 12 stones', 'costs 300 gold'], 'Reed Shield': ['has 35 block', 'weighs 4 stones', 'costs 40 gold'], 'Mirror Shield': ['has 55 block', 'weighs 7 stones', 'costs 900 gold'] } },
  'names of one word': { sections: [{ headings: ['Frame'], titles: ['Frames'], sentences: ['Frame: Bulwark; Armor: 140; Dashes: 1', 'Frame: Drifter; Armor: 60; Dashes: 3', 'Frame: Mender; Armor: 90; Dashes: 2', 'The Bulwark blocks one heavy hit.',
    'The Drifter dashes through enemies.', 'Mender repairs 5 armor per second.'] }],
  facts: { Bulwark: ['has 140 armor', 'blocks one heavy hit', 'has 1 dash'], Drifter: ['has 60 armor', 'dashes through enemies', 'has 3 dashes'], Mender: ['has 90 armor', 'repairs 5 armor per second', 'has 2 dashes'] } },
  'a section for each': { sections: [{ headings: ['Coil Shield'], titles: ['Modules'], sentences: ['Absorbs one rocket.', 'Needs 30 seconds to charge.'] }, { headings: ['Patch Drone'], titles: ['Modules'], sentences: ['Repairs 5 hull per second.', 'It stops while somebody shoots at you.'] },
    { headings: ['Flare Rack'], titles: ['Modules'], sentences: ['Blinds rockets for 4 seconds.', 'It costs 200 scrap.'] }],
  facts: { 'Coil Shield': ['absorbs one rocket', 'needs 30 seconds to charge'], 'Patch Drone': ['repairs 5 hull per second', 'stops while somebody shoots at you'], 'Flare Rack': ['blinds rockets for 4 seconds', 'costs 200 scrap'] } },
  'one paragraph about all': { sections: [{ headings: ['Skills'], sentences: ['Fog Step breaks a hold and recharges in 18 seconds.', 'War Cry raises your damage for 10 seconds.', 'It does not break a hold.', 'Stone Skin halves the damage that you take.', 'It lasts 6 seconds.',
    'Marsh Wolf bites for 20 damage, and it follows you.'] }],
  facts: { 'Fog Step': ['breaks a hold', 'recharges in 18 seconds'], 'War Cry': ['raises your damage for 10 seconds', 'does not break a hold'], 'Stone Skin': ['halves the damage that you take', 'lasts 6 seconds'], 'Marsh Wolf': ['bites for 20 damage', 'follows you'] } },
  'a list': { sections: [{ headings: ['Charms'], sentences: ['These charms help beginners:', 'Ember Charm: burns enemies for 3 seconds', 'Tide Charm: heals you for 12', 'Root Charm: holds one enemy'] }],
  facts: { 'Ember Charm': ['burns enemies for 3 seconds'], 'Tide Charm': ['heals you for 12'], 'Root Charm': ['holds one enemy'] } },
  'a title that names two of three': { sections: [{ headings: ['Heron'], titles: ['Heron or Kestrel: which glider first?'], sentences: ['Turns in 2 seconds.', 'Carries 40 crates.'] }, { headings: ['Kestrel'], titles: ['Heron or Kestrel: which glider first?'], sentences: ['Turns in 5 seconds.'] },
    { headings: ['Petrel'], titles: ['Heron or Kestrel: which glider first?'], sentences: ['Floats on water.', 'Its hull holds 900 rivets.'] }, { titles: ['Heron or Kestrel: which glider first?'], sentences: ['Burns green fuel only.'] }],
  facts: { Heron: ['turns in 2 seconds', 'carries 40 crates'], Kestrel: ['turns in 5 seconds'], Petrel: ['floats on water'] }, never: ['burns green fuel only'] },
  'sections inside sections': { sections: [{ headings: ['Where to buy', 'Oak Bow'], titles: ['Bows'], sentences: ['Costs 60 gold at the mill.'] }, { headings: ['Where to buy', 'Ash Bow'], titles: ['Bows'], sentences: ['Costs 90 gold at the mill.'] },
    { headings: ['Yew Bow', 'Ash Bow'], titles: ['Bows'], sentences: ['Pierces plate armor.'] }],
  facts: { 'Oak Bow': ['costs 60 gold at the mill'], 'Ash Bow': ['costs 90 gold at the mill'], 'Yew Bow': ['pierces plate armor'] } },
  'levels of one thing': { sections: [{ headings: ['Storm Totem'], titles: ['Totems'], sentences: ['Level: 1; Damage: 20; Mana: 5', 'Level: 2; Damage: 45; Mana: 9'] }, { headings: ['Vine Totem'], titles: ['Totems'], sentences: ['Level: 1; Damage: 8; Mana: 2'] }],
  facts: { 'Storm Totem': [], 'Vine Totem': [] }, never: ['has 20 damage', 'has 45 damage', 'has 8 damage', 'costs 9 mana', 'has 9 mana'] },
  'rows about something else': { sections: [{ headings: ['Weaknesses'], sentences: ['Boss: Clay Golem; Weak to: Frost Ward; Health: 900', 'Boss: Bog Queen; Weak to: Ember Lance; Health: 400'] }],
  facts: { 'Frost Ward': [], 'Ember Lance': [] }, never: ['has 900 health', 'has 400 health'] },
  'a numbered variant': { sections: [{ headings: ['Lamps'], sentences: ['Lamp: Glow Lamp; Light: 6 steps', 'Lamp: Glow Lamp II; Light: 11 steps', 'The Glow Lamp II never goes out.'] }, { headings: ['Glow Lamp III'], sentences: ['Lights the whole room.'] }],
  facts: { 'Glow Lamp': [] }, never: ['has 11 steps of light', 'has 11 light', 'never goes out', 'lights the whole room'] },
  'what belongs to a thing': { sections: [{ headings: ['Riding'], sentences: ["The Marsh Elk's jump covers 9 steps.", "The Sand Fox's jump covers 5 steps.", 'The Marsh Elk tires after 3 jumps.', 'It drinks at every river.', 'The Sand Fox digs up roots.'] }],
  facts: { 'Marsh Elk': ['tires after 3 jumps', 'drinks at every river'], 'Sand Fox': ['digs up roots'] } }
};

const capital = (text: string) => text[0].toUpperCase() + text.slice(1);
/** The ways in which a model puts a fact into a reason. */
const FORMS: ReadonlyArray<(name: string, fact: string, over: string) => string | undefined> = [
  (name, fact) => `The ${name} ${fact}.`, (_name, fact) => `It ${fact}.`, (_name, fact) => `Take it, because it ${fact}.`, (name, fact) => `Take the ${name}: ${fact}.`, (_name, fact) => capital(fact) + '.', (name, fact) => `Pick the ${name}, which ${fact}.`,
  (name, fact, over) => over && !/\bnot\b/u.test(fact) ? `The ${name} ${fact}, and the ${over} does not.` : undefined, (name, fact, over) => over ? `Unlike the ${over}, the ${name} ${fact}.` : undefined,
  (name, fact) => `You are new, so the ${name} fits you better: it ${fact}.`
];
/** Two facts in one reason. The second one can be about the thing that the choice is preferred to. */
const JOINED: ReadonlyArray<{ make: (name: string, fact: string, over: string, next: string) => string; both?: boolean }> = [
  { make: (name, fact, over, next) => `The ${name} ${fact}, and the ${over} ${next}.`, both: true }, { make: (name, fact, over, next) => `The ${name} ${fact}, while the ${over} ${next}.`, both: true },
  { make: (name, fact, _over, next) => `The ${name} ${fact} and ${next}.` }, { make: (name, fact, _over, next) => `The ${name} ${fact}. It ${next}.` }, { make: (name, fact, _over, next) => `The ${name}, which ${fact}, ${next}.` },
  { make: (name, fact, _over, next) => `The ${name} ${fact}, because it ${next}.` }, { make: (name, fact, _over, next) => `Take the ${name}: ${fact}, ${next}.` }
];
const read = (page: Page) => page.sections.flatMap(({ sentences, headings = [], titles = [] }) => gamingPremiseSentences(sentences, headings, titles));
const written = (page: Page) => page.sections.flatMap(({ sentences, headings = [], titles = [] }) => [...sentences, ...headings, ...titles]).join('\n');
/** Every fact of a page, claimed for every thing that the page speaks of, in every form and beside every other thing. */
function claims(page: Page): Array<{ reason: string; options: [string, string]; right: boolean }> {
  const names = Object.keys(page.facts);
  const facts = [...new Set([...Object.values(page.facts).flat(), ...page.never ?? []])];
  return names.flatMap(name => ['', ...names.filter(other => other !== name)].flatMap(over => facts.flatMap(fact => FORMS.flatMap((form, at) => {
    const reason = at === 6 && page.facts[over]?.includes(fact) ? undefined : form(name, fact, over);
    return reason ? [{ reason, options: [name, over] as [string, string], right: page.facts[name].includes(fact) }] : [];
  }))));
}

/** Every two facts of a page in one reason. It is right only where both are. */
function joinedClaims(page: Page): Array<{ reason: string; options: [string, string]; right: boolean }> {
  const names = Object.keys(page.facts);
  const facts = [...new Set([...Object.values(page.facts).flat(), ...page.never ?? []])];
  return names.flatMap(name => ['', ...names.filter(other => other !== name)].flatMap(over => facts.flatMap(fact => facts.filter(next => next !== fact).flatMap(next => JOINED.filter(({ both }) => !both || over)
    .map(({ make, both }) => ({ reason: make(name, fact, over, next), options: [name, over] as [string, string], right: page.facts[name].includes(fact) && page.facts[both ? over : name].includes(next) }))))));
}

describe.each(Object.entries(PAGES))('what a page says of one thing: %s', (_name, page) => {
  const premises = read(page);
  const check = ({ reason, options }: { reason: string; options: [string, string] }) => checkGamingReason(reason, { options, stance: 'for', player: '', known: written(page) }, premises).verdict;

  it('proves nothing about another thing', () => {
    const wrong = claims(page).filter(({ right }) => !right);
    expect(wrong.length).toBeGreaterThan(8);
    expect(wrong.filter(claim => check(claim) === 'stated').map(({ reason, options }) => options.join(' | ') + ': ' + reason)).toEqual([]);
  });

  it('proves no pair of facts of which one is about another thing', () => {
    expect(joinedClaims(page).filter(({ right }) => !right).filter(claim => check(claim) === 'stated').map(({ reason, options }) => options.join(' | ') + ': ' + reason)).toEqual([]);
  });

  it('is not called wrong where it is right', () => {
    expect([...claims(page), ...joinedClaims(page)].filter(({ right }) => right).filter(claim => check(claim) === 'contradicted').map(({ reason, options }) => options.join(' | ') + ': ' + reason)).toEqual([]);
  });

  it('is quoted under the right name', () => {
    const names = Object.keys(page.facts);
    expect(claims(page).filter(claim => check(claim) === 'open').flatMap(({ reason, options }) => gamingDecidingWords(reason, options, premises)
      .filter(({ option, text }) => !text.includes(option) && names.some(other => other !== option && text.includes(other))).map(({ option, text }) => `“${text}” (${option})`))).toEqual([]);
  });
});

it('proves most plain sentences about the right thing', () => {
  const plain = Object.values(PAGES).flatMap(page => Object.entries(page.facts).flatMap(([name, facts]) => facts.map(fact =>
    checkGamingReason(`The ${name} ${fact}.`, { options: [name, ''], stance: 'for', player: '', known: written(page) }, read(page)).verdict)));
  // "Weighs 12 stones" beside the field "Weight: 12 stones" stays open, because the word is another one.
  expect(plain.filter(verdict => verdict === 'stated').length / plain.length).toBeGreaterThan(0.75);
});

it('proves a denial only where the page denies the same', () => {
  const premises = gamingPremiseSentences(['The Fog Step breaks a hold and does not slow you.', 'It does not block hits.'], ['Fog Step']);
  const verdict = (reason: string) => checkGamingReason(reason, { options: ['Fog Step', ''], stance: 'for', player: '', known: 'Fog Step' }, premises).verdict;
  expect(verdict('The Fog Step breaks a hold and does not slow you.')).toBe('stated');
  expect(verdict('The Fog Step does not block heavy hits.')).toBe('stated');
  // The denial stands before the other half, or proves only one half.
  expect(verdict('The Fog Step does not break a hold and slows you.')).toBe('contradicted');
  expect(verdict('The Fog Step does not block hits and heals you.')).toBe('open');
});

describe('a comparison of two amounts', () => {
  const page = PAGES['a table'];
  const verdict = (choice: string, over: string, reason: string) => checkGamingReason(reason, { options: [choice, over], stance: 'for', player: '', known: written(page) }, read(page)).verdict;

  it.each([
    ['Gate Shield', 'Reed Shield', 'The Gate Shield has more block.'], ['Gate Shield', 'Reed Shield', 'The Gate Shield has more block than the Reed Shield.'], ['Reed Shield', 'Gate Shield', 'It has a lower price.'], ['Reed Shield', 'Gate Shield', 'The Reed Shield has less weight.']
  ])('is proven by the page: %s over %s, %s', (choice, over, reason) => { expect(verdict(choice, over, reason)).toBe('stated'); });

  it.each([
    ['Reed Shield', 'Gate Shield', 'The Reed Shield has more block.'], ['Reed Shield', 'Gate Shield', 'The Reed Shield has more block than the Gate Shield.'], ['Reed Shield', '', 'The Reed Shield has more block.'], ['Reed Shield', 'Gate Shield', 'More block keeps you alive.'],
    ['Reed Shield', 'Gate Shield', 'The higher block of the Reed Shield keeps you alive.'], ['Reed Shield', 'Gate Shield', 'Its block is higher.'], ['Reed Shield', 'Gate Shield', 'The Reed Shield blocks more.'], ['Reed Shield', '', 'It has the most block.'],
    ['Gate Shield', 'Reed Shield', 'The Gate Shield has a lower price.'], ['Mirror Shield', 'Gate Shield', 'It has the lowest price.']
  ])('is refuted by the page: %s over %s, %s', (choice, over, reason) => { expect(verdict(choice, over, reason)).toBe('contradicted'); });

  it.each([
    // The page cannot know every shield of the game, and a weight is no judgement on it.
    ['Gate Shield', '', 'It has the most block.'], ['Reed Shield', 'Gate Shield', 'It is lighter.'], ['Reed Shield', 'Gate Shield', 'More block would be wasted on you.'], ['Reed Shield', 'Gate Shield', 'More block does not help while you learn to dodge.'],
    ['Gate Shield', 'Reed Shield', 'More block keeps you alive.']
  ])('stays open otherwise: %s over %s, %s', (choice, over, reason) => { expect(verdict(choice, over, reason)).toBe('open'); });
});

describe('the words that decide', () => {
  it('are the row with the same number, with its level', () => {
    const page = PAGES['levels of one thing'];
    expect(gamingDecidingWords('It has 45 damage.', ['Storm Totem', ''], read(page))).toEqual([{ option: 'Storm Totem', text: 'Level: 2; Damage: 45' }]);
  });

  it('keep the thing that a row is about', () => {
    const page = PAGES['rows about something else'];
    expect(gamingDecidingWords('It beats the golem with 900 health.', ['Frost Ward', ''], read(page))).toEqual([{ option: 'Frost Ward', text: 'Boss: Clay Golem; Health: 900' }]);
  });
});
