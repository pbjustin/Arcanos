import { describe, expect, it } from '@jest/globals';
import { compareGamingStatement, findGamingQuotation, gamingStatementFit, readGamingSentences } from '../src/shared/gaming/gamingStatementSupport.js';

// Whose a sentence of a page is, and whether it says the same as a statement. The games and pages are invented for this file.
/** The headings above a section, innermost first, and its sentences. Before each stands what it is about, as far as the page shows it. */
type Section = [above: string[], ...lines: Array<[about: string, text: string]>];
const GLIDERS = 'Heron or Kestrel: which glider first?';
const PAGES: Record<string, Section[]> = {
  'a table': [[['Shields', 'Shields for Beginners'], ['', 'The harbor smith sells three shields.'], ['Gate Shield', 'Shield: Gate Shield; Block: 80; Weight: 12 stones; Price: 300 gold'],
    ['Reed Shield', 'Shield: Reed Shield; Block: 35; Weight: 4 stones; Price: 40 gold'], ['Mirror Shield', 'Shield: Mirror Shield; Block: 55; Weight: 7 stones; Price: 900 gold'], ['', 'It is closed in winter.']]],
  'names of one word': [[['Frame', 'Frames'], ['Bulwark', 'Frame: Bulwark; Armor: 140; Dashes: 1'], ['Drifter', 'Frame: Drifter; Armor: 60; Dashes: 3'], ['Mender', 'Frame: Mender; Armor: 90; Dashes: 2'], ['Bulwark', 'The Bulwark blocks one heavy hit.'],
    ['Drifter', 'The Drifter dashes through enemies.'], ['Mender', 'Mender repairs 5 armor per second.']]],
  'a section for each': [[['Coil Shield', 'Modules'], ['Coil Shield', 'Absorbs one rocket.'], ['Coil Shield', 'Needs 30 seconds to charge.']], [['Patch Drone', 'Modules'], ['Patch Drone', 'Repairs 5 hull per second.'], ['Patch Drone', 'It stops while somebody shoots at you.']],
    [['Flare Rack', 'Modules'], ['Flare Rack', 'Blinds rockets for 4 seconds.'], ['Flare Rack', 'It costs 200 scrap.']], [['Coil Shield, Patch Drone and Flare Rack', 'Modules'], ['', 'Fit into every hull.']]],
  'one paragraph about all': [[['Skills'], ['Fog Step', 'Fog Step breaks a hold and recharges in 18 seconds.'], ['War Cry', 'War Cry raises your damage for 10 seconds.'], ['War Cry', 'It does not free you.'], ['Stone Skin', 'Stone Skin halves the damage that you take.'], ['Stone Skin', 'It lasts 6 seconds.'],
    ['Marsh Wolf', 'Marsh Wolf bites for 20 damage, and it follows you.']]],
  'a list of things': [[['Charms'], ['', 'These charms help beginners:'], ['Ember Charm', 'Ember Charm: burns enemies for 3 seconds'], ['Tide Charm', 'Tide Charm: heals you for 12'], ['Root Charm', 'Root Charm: holds one enemy']]],
  'a list for each thing': [[['Charms'], ['Ember Charm', 'The Ember Charm has two effects:'], ['Ember Charm', 'Burns one enemy'], ['Ember Charm', 'Lights your way'], ['Tide Charm', 'The Tide Charm has one effect:'], ['Tide Charm', 'Heals you for 12']]],
  'a title that names two of three': [[['Heron', GLIDERS], ['Heron', 'Turns in 2 seconds.'], ['Heron', 'Carries 40 crates.']], [['Kestrel', GLIDERS], ['Kestrel', 'Turns in 5 seconds.']], [['Petrel', GLIDERS], ['Petrel', 'Floats on water.'], ['Petrel', 'Its hull holds 900 rivets.']],
    [[GLIDERS], ['', 'Burns green fuel only.']]],
  'sections inside sections': [[['Where to buy', 'Oak Bow', 'Bows'], ['Oak Bow', 'Costs 60 gold at the mill.']], [['Where to buy', 'Ash Bow', 'Bows'], ['Ash Bow', 'Costs 90 gold at the mill.']], [['Yew Bow', 'Ash Bow', 'Bows'], ['Yew Bow', 'Pierces plate armor.']]],
  'levels of one thing': [[['Storm Totem', 'Totems'], ['Storm Totem', 'Level: 1; Damage: 20; Mana: 5'], ['Storm Totem', 'Level: 2; Damage: 45; Mana: 9']], [['Vine Totem', 'Totems'], ['Vine Totem', 'Level: 1; Damage: 8; Mana: 2']], [['Loot', 'How to beat the Storm Totem'], ['', 'Holds 40 gold.']]],
  'rows about two things': [[['Weaknesses'], ['Clay Golem + Frost Ward', 'Boss: Clay Golem; Weak to: Frost Ward; Health: 900'], ['Bog Queen + Ember Lance', 'Boss: Bog Queen; Weak to: Ember Lance; Health: 400']]],
  'a numbered variant': [[['Lamps'], ['Glow Lamp', 'Lamp: Glow Lamp; Light: 6 steps'], ['Glow Lamp II', 'Lamp: Glow Lamp II; Light: 11 steps'], ['Glow Lamp II', 'The Glow Lamp II never goes out.']], [['Glow Lamp III'], ['Glow Lamp III', 'Lights the whole room.']]],
  'what belongs to a thing': [[['Riding'], ['Marsh Elk', "The Marsh Elk's jump covers 9 steps."], ['Sand Fox', "The Sand Fox's jump covers 5 steps."], ['Marsh Elk', 'The Marsh Elk tires after 3 jumps.'], ['Marsh Elk', 'It drinks at every river.'], ['Sand Fox', 'The Sand Fox digs up roots.']]]
};

describe.each(Object.entries(PAGES))('whose a sentence is: %s', (_name, sections) => {
  const things = [...new Set(sections.flatMap(([, ...lines]) => lines.flatMap(([about]) => about.split(' + ').filter(Boolean))))];
  /** Every sentence, read and quoted for each thing alone and for every two of them, as a judgement names them. */
  const read = sections.flatMap(([above, ...lines]) => lines.flatMap(([about, line], at) => things.flatMap(one => ['', ...things.filter(other => other !== one)].map(other => {
    const [page, names] = [{ above, sentences: lines.map(([, text]) => text) }, [one, other].filter(Boolean)];
    return { line, names, own: names.filter(name => about.split(' + ').includes(name)), found: [readGamingSentences(page, at, at, names), findGamingQuotation(page, line, names)!] };
  }))));

  it('is its own thing and never another one', () => {
    expect(read.flatMap(({ line, names, own, found }) => found.filter(({ about }) => about.join() !== own.join()).map(({ about }) => `${names.join(' or ')}: “${line}” is about ${about.join() || 'none'}`))).toEqual([]);
  });

  it('is shown by the words that are quoted with it', () => {
    expect(read.flatMap(({ found }) => found).filter(({ about, text, under = '' }) => about.some(name => !(text + ' ' + under).includes(name)))).toEqual([]);
  });
});

it('is neither of two things that stand side by side before it or above it', () => {
  const about = (above: string[], ...sentences: string[]) => readGamingSentences({ above, sentences }, sentences.length - 1, sentences.length - 1, ['Fog Step', 'War Cry']).about;
  expect([about(['Skills'], 'The Fog Step works beside the War Cry.', 'It lasts 6 seconds.'), about(['Fog Step against War Cry'], 'Lasts 6 seconds.')]).toEqual([[], []]);
});

it('is no item of a list that ended before it', () => {
  const sentences = ['The Fog Step has two effects:', 'Breaks a hold', 'Hides you', 'You cannot enter the forge at night.'];
  const about = (at: number) => readGamingSentences({ above: ['Smith'], sentences, items: [false, true, true, false] }, at, at, ['Fog Step']).about;
  expect([about(2), about(3)]).toEqual([['Fog Step'], []]);
});

it.each(['Greater Fog Step', 'Fog Step Mk2', 'Fog Step Shard', 'Fog Step of Kings'])('is not the thing where a sentence is about the %s', name => {
  expect(readGamingSentences({ above: ['Skills'], sentences: [`The ${name} breaks a hold.`, 'It recharges in 18 seconds.'] }, 0, 1, ['Fog Step']).about).toEqual([]);
});
it.each(['Take Fog Step first.', 'Your Fog Steps break a hold.', 'The Fog Step in Marsh Keep breaks a hold.', 'the fog step breaks a hold.'])('is the thing in “%s”', sentence => {
  expect(readGamingSentences({ above: ['Skills'], sentences: [sentence] }, 0, 0, ['Fog Step']).about).toEqual(['Fog Step']);
});

describe('a quotation', () => {
  const page = { above: ['Fog Step', 'Skills'], sentences: ['Breaks a hold, but only on dry ground.', 'It recharges in 18 seconds.', 'War Cry raises your damage by 12%.', 'Stone Skin lasts 6 seconds.', 'Nobody teaches Stone Skin before level 20.'] };
  it.each<[string, string, string]>([
    ['a copy', 'War Cry raises your damage by 12%.', 'War Cry raises your damage by 12%.'], ['a copy without its marks', 'war cry raises your damage by 12', 'War Cry raises your damage by 12%.'],
    ['a part that drops the condition', 'Breaks a hold', 'Breaks a hold, but only on dry ground.'], ['a copy with a gap', 'Breaks a hold … on dry ground', 'Breaks a hold, but only on dry ground.'],
    ['what lies between two sentences', 'It recharges in 18 seconds. Stone Skin lasts 6 seconds.', 'It recharges in 18 seconds. War Cry raises your damage by 12%. Stone Skin lasts 6 seconds.']
  ])('gives the whole sentences of the page: %s', (_name, copy, text) => { expect(findGamingQuotation(page, copy, [])?.text).toBe(text); });

  it.each([['another number', 'War Cry raises your damage by 15%.'], ['the number of the next sentence', 'It recharges in 12 seconds.'], ['an invented sentence', 'War Cry heals you.'], ['an invented sentence behind a right one', 'War Cry raises your damage by 12%. It heals you.'],
    ['sentences far from each other', 'Breaks a hold. Nobody teaches Stone Skin before level 20.'], ['one word', 'Stone'], ['nothing', ''], ['only marks', '…'], ['a copy that turns it round', 'Somebody teaches Stone Skin before level 20.']
  ])('is not found: %s', (_name, copy) => { expect(findGamingQuotation(page, copy, [])).toBeUndefined(); });

  it('never stands for its contrary', () => {
    const cloak = { above: ['Ash Cloak'], sentences: ['Many players say that the Ash Cloak blocks hits.', 'It does not block hits.'] };
    expect(findGamingQuotation(cloak, 'It does not block hits.', ['Ash Cloak'])).toMatchObject({ to: 1 });
    expect(findGamingQuotation({ ...cloak, sentences: cloak.sentences.slice(1) }, 'It does block hits.', ['Ash Cloak'])).toBeUndefined();
  });
});

describe('a statement beside a sentence of a page', () => {
  type Pair = [name: string, statement: string, sentence: string, around?: { above?: string[]; before?: string[]; after?: string[]; items?: boolean[] }];
  /** What the wording shows, and only where both speak of one case for certain. */
  const verdict = (statement: string, sentence: string, { above = ['Bows'], before = [], after = [], items }: NonNullable<Pair[3]> = {}) => {
    const page = { above, titles: ['Lanternfall guide'], sentences: [...before, sentence, ...after], ...(items ? { items } : {}) };
    return gamingStatementFit(statement, page, before.length, { words: ['lanternfall'], limits: [], denied: [] }) === 'same' ? compareGamingStatement(statement, page, before.length) : undefined;
  };

  it.each<Pair>([
    ['in the words of the player', 'My Oak Bow deals 25 damage.', 'The Oak Bow deals 25 damage.'], ['as one of two facts', 'The Oak Bow costs 60 gold.', 'The Oak Bow deals 25 damage and costs 60 gold.'], ['in another unit', 'The Oak Bow reloads in 2 minutes.', 'The Oak Bow reloads in 120 seconds.'],
    ['as a share', 'The Oak Bow costs me half of my health.', 'The Oak Bow costs 50% of your health.'], ['as a denial', 'My Oak Bow does not pierce armor.', 'The Oak Bow does not pierce armor.'], ['with "cannot"', 'The Oak Bow cannot pierce armor.', 'The Oak Bow cannot pierce armor.'], ['with a short "not"', "The Oak Bow doesn't pierce armor.", 'The Oak Bow does not pierce armor.'],
    ['as an item of a list', 'The Oak Bow pierces armor.', 'Pierces armor.', { before: ['The Oak Bow has these effects:'], items: [false, true] }],
    ['below its heading', 'The Oak Bow deals 25 damage.', 'Deals 25 damage.', { above: ['Oak Bow', 'Bows'] }], ['since a change', 'The Oak Bow deals 25 damage.', 'Since the June update, the Oak Bow deals 25 damage.'], ['below an update', 'The Oak Bow deals 25 damage.', 'The Oak Bow deals 25 damage.', { above: ['June 2026 update'] }], ['before another thing', 'The Oak Bow pierces armor.', 'The Oak Bow pierces armor.', { after: ['The Ash Bow is heavy.'] }]
  ])('says the same %s', (_name, ...pair) => { expect(verdict(...pair)).toBe('same'); });

  it.each<Pair>([
    ['another number', 'My Oak Bow deals 40 damage.', 'The Oak Bow deals 25 damage.'], ['another number for one of two facts', 'The Oak Bow deals 40 damage and costs 60 gold.', 'The Oak Bow deals 25 damage and costs 60 gold.'], ['a wrong fact beside an unknown one', 'The Oak Bow costs 20 gold and holds 3 arrows.', 'The Oak Bow costs 60 gold.'],
    ['another time', 'The Oak Bow reloads in 5 minutes.', 'The Oak Bow reloads in 120 seconds.'], ['another share', 'The Oak Bow costs me half of my health.', 'The Oak Bow costs 20% of your health.'], ['another number in the same case', 'In the Arena, the Oak Bow deals 40 damage.', 'In the Arena, the Oak Bow deals 25 damage.'], ['another number for the same target', 'The Oak Bow deals 40 damage to the Clay Golem.', 'The Oak Bow deals 25 damage to the Clay Golem.'],
    ['what the page denies', 'The Oak Bow pierces armor.', 'The Oak Bow does not pierce armor.'], ['a denial of what the page says', 'The Oak Bow does not pierce armor.', 'The Oak Bow pierces armor.'], ['"can" for "cannot"', 'The Oak Bow can pierce armor.', 'The Oak Bow cannot pierce armor.'],
    ['another fact behind it', 'The Oak Bow deals 40 damage.', 'The Oak Bow deals 25 damage.', { after: ['It weighs 3 stones.'] }],
    ['another number below the heading', 'The Oak Bow deals 40 damage.', 'It deals 25 damage.', { above: ['Oak Bow', 'Bows'] }], ['another number behind the name', 'The Oak Bow deals 40 damage.', 'It deals 25 damage.', { before: ['The Oak Bow is light.'] }]
  ])('says the opposite with %s', (_name, ...pair) => { expect(verdict(...pair)).toBe('opposite'); });

  // Each of these can be right beside its page. A verdict would be a wrong correction or a wrong confirmation.
  it.each<Pair>([
    ['a rank of the player', 'At rank 5 the Oak Bow deals 40 damage.', 'The Oak Bow deals 25 damage.'], ['a rank of the page', 'The Oak Bow deals 40 damage.', 'The Oak Bow deals 25 damage (at rank 1).'], ['two ranks', 'At rank 2 the Oak Bow deals 40 damage.', 'At rank 1 the Oak Bow deals 25 damage.'], ['a mode of the page', 'The Oak Bow deals 40 damage.', 'In the Arena, the Oak Bow deals 25 damage.'],
    ['a denial with a condition', 'The Oak Bow pierces armor.', 'The Oak Bow does not pierce armor while it rains.'], ['a denial for some only', 'The Oak Bow pierces armor.', 'Only if you wear cloth, the Oak Bow does not pierce armor.'],
    ['two targets', 'The Oak Bow deals 40 damage to the Clay Golem.', 'The Oak Bow deals 25 damage to the Bog Queen.'], ['two places', 'The Oak Bow costs 20 gold at the harbor.', 'The Oak Bow costs 60 gold at the mill.'], ['a storm', 'In a storm the Oak Bow costs 80 gold.', 'The Oak Bow costs 60 gold.'],
    ['another name', 'The Oak Bow deals 40 damage.', 'The Ash Bow deals 25 damage.'], ['a numbered variant', 'The Oak Bow deals 40 damage.', 'The Oak Bow II deals 25 damage.'], ['the heading of another thing', 'The Oak Bow deals 40 damage.', 'It deals 25 damage.', { above: ['Ash Bow', 'Bows'] }], ['another thing in between', 'The Oak Bow deals 40 damage.', 'It deals 25 damage.', { before: ['The Oak Bow is light.', 'The Ash Bow is heavy.'] }],
    ['the row of another thing', 'The Oak Bow has a price of 45 gold.', 'Bow: Ash Bow; Price: 60 gold; Damage: 25'], ['the half that speaks of another thing', 'The Oak Bow costs 45 gold.', 'The Oak Bow deals 25 damage, and the Ash Bow is heavy and costs 60 gold.'], ['no name', 'It deals 40 damage.', 'It deals 25 damage.', { above: ['Oak Bow'] }], ['an order without a name', 'I always keep moving sideways.', 'Do not keep moving sideways.', { above: ['Fights'] }],
    ['a bound', 'The Oak Bow deals at least 20 damage.', 'The Oak Bow deals 25 damage.'], ['a bound of the page', 'The Oak Bow deals 40 damage.', 'The Oak Bow deals up to 45 damage.'], ['an estimate', 'The Oak Bow deals about 40 damage.', 'The Oak Bow deals 25 damage.'], ['a rounded number', 'The Oak Bow deals 250 damage.', 'The Oak Bow deals 248 damage.'], ['another unit', 'The Oak Bow deals 40 damage.', 'The Oak Bow deals 25% damage.'],
    ['a total', 'Two Oak Bows cost 120 gold.', 'The Oak Bow costs 60 gold.'], ['the gold of the player', 'I have 200 gold and buy the Oak Bow.', 'Bow: Oak Bow; Price: 60 gold; Damage: 25'], ['savings', 'I save 90 gold and see what the Oak Bow costs.', 'The Oak Bow costs 60 gold.'], ['a number of something else', 'The Oak Bow hits from 30 steps.', 'The Oak Bow has 12 arrows.'], ['two amounts that changed places', 'The Oak Bow needs 2 wood and 3 stone.', 'The Oak Bow needs 2 stone and 3 wood.'],
    ['a word more on the page', 'The Oak Bow pierces armor.', 'The Oak Bow does not pierce plate armor.'], ['a word more in the statement', 'The Oak Bow pierces plate armor.', 'The Oak Bow does not pierce armor.'], ['the same in other words', 'The Oak Bow leaves armor whole.', 'The Oak Bow does not pierce armor.'], ['a half that the page does not state', 'The Oak Bow deals 25 damage and costs 60 gold.', 'The Oak Bow deals 25 damage.'],
    ['a question', 'The Oak Bow pierces armor.', 'Does the Oak Bow not pierce armor?'], ['a list of wrong beliefs', 'The Oak Bow deals 40 damage.', 'The Oak Bow deals 40 damage.', { before: ['These beliefs are wrong:'] }], ['another number among wrong beliefs', 'The Oak Bow deals 40 damage.', 'The Oak Bow deals 25 damage.', { before: ['These beliefs are wrong:'] }], ['a heading for myths', 'The Oak Bow deals 40 damage.', 'The Oak Bow deals 40 damage.', { above: ['Common myths'] }],
    ['a limit in the next sentence', 'The Oak Bow pierces armor.', 'The Oak Bow pierces armor.', { after: ['However, plate armor stops it.'] }], ['a limit behind other words', 'My Oak Bow pierces armor.', 'The Oak Bow pierces armor.', { after: ['However, plate armor stops it.'] }], ['a change that the statement tells', 'The Oak Bow went from 40 to 25 damage.', 'The Oak Bow deals 25 damage.']
  ])('stays open for %s', (_name, ...pair) => { expect(verdict(...pair)).toBeUndefined(); });

  it.each(['Greater Oak Bow', 'Oak Bow Mk2', 'Oak Bow Shard', 'Oak Bow of Kings'])('stays open beside the %s', name => {
    expect([verdict('The Oak Bow deals 40 damage.', `The ${name} deals 25 damage.`), verdict('The Oak Bow deals 25 damage.', `The ${name} deals 25 damage.`), verdict('The Oak Bow deals 25 damage.', 'It deals 25 damage.', { above: [name] })]).toEqual([undefined, undefined, undefined]);
  });

  // Who or when a sentence is about can stand above it, before its list, behind it, or in another field of its row.
  it.each<[string, string, NonNullable<Pair[3]>]>([
    ['a mode as heading', 'The Oak Bow deals 25 damage.', { above: ['In the Arena', 'Oak Bow'] }], ['a rank as heading', 'It deals 25 damage.', { above: ['Rank 1', 'Oak Bow'] }], ['a mode above the heading', 'It deals 25 damage.', { above: ['Oak Bow', 'Arena skills'] }], ['an old version', 'The Oak Bow deals 25 damage.', { above: ['Before patch 2.0'] }],
    ['a mode as lead', 'The Oak Bow deals 25 damage.', { before: ['In the Arena:'] }], ['a lead with a denial', 'Deals 25 damage.', { before: ['The Oak Bow does not have these effects:'] }], ['a lead about the past', 'Deals 25 damage.', { before: ['Before the update, the Oak Bow had these effects:'] }],
    ['a wish', 'Deals 25 damage.', { before: ['Players want these effects for the Oak Bow:'] }], ['what is gone', 'Deals 25 damage.', { above: ['Removed effects', 'Oak Bow'] }], ['an exception behind it', 'The Oak Bow deals 25 damage.', { after: ['Unless you upgrade it.'] }], ['a change behind it', 'The Oak Bow deals 25 damage.', { after: ['Since the last update it was changed.'] }],
    ['a row', 'Bow: Oak Bow; Mode: Arena; Damage: 25', {}], ['a level', 'Level: 1; Damage: 25', { above: ['Oak Bow'] }]
  ])('says nothing about the plan with %s', (_name, sentence, around) => {
    expect(['The Oak Bow deals 25 damage.', 'The Oak Bow deals 40 damage.', 'The Oak Bow has a damage of 40.'].map(statement => verdict(statement, sentence, around))).toEqual([undefined, undefined, undefined]);
  });
});
