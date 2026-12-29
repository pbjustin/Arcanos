import { describe, expect, it } from '@jest/globals';
import { gamingSameMeasure, gamingStatedSince, gamingStatementTense, gamingWithoutConsequence, readGamingAmounts } from '../src/shared/gaming/gamingStatedAmounts.js';

/** An amount in one word: value, kind, what it counts, and the state it belongs to. */
const amounts = (text: string) => readGamingAmounts(text).amounts.map(({ value, kind, of, field, loose, role }) => [value, kind, of || field || '-', ...(loose ? ['loose'] : []), ...(role ? [role] : [])].join(' '));

describe('the amounts that a sentence states', () => {
  it.each([
    ['The Tide Flask restores 40 health instantly.', ['40 sum health']],
    ['It restores 20 points of health.', ['20 sum health']],
    ['The Spore Lift needs 4 lamp cores before it moves.', ['4 count core']],
    ['It costs 20,000g.', ['20000 count g']],
    ['The Ember Ring has a cooldown of 2 minutes.', ['120 time -']],
    ['Item: Tide Flask; Health: 40; Cooldown: 20 s', ['40 count health', '20 time cooldown']],
    ["It takes 50% of the Bone Hound's health to heal you.", ['50 percent health']],
    ['It takes half of its health.', ['50 percent health']],
    ['It leaves the hound at half health.', ['50 percent health']],
    ['It takes half an hour.', []],
    ['It takes all of its health.', ['100 percent health']],
    ['It deals twice the damage.', ['2 factor -']],
    ['Restores 40 to 60 health.', ['40 sum health loose', '60 sum health loose']],
    ['Restores up to 60 health.', ['60 sum health loose']],
    ['Requires level 40.', ['40 count -']]
  ])('are read with what they count: %s', (text, expected) => {
    expect(amounts(text)).toEqual(expected);
  });

  it.each(['In Lantern Saga 2, the flask is green.', '3.', 'Practice note 12: keep the ring on.', 'These tips were written in March 2024.', 'Captain Orla came in 1998.', 'Patch 1.4 and update 2.1', 'At level 5 of chapter 3', '2. Climb the stair.', 'The harbor opens at 6:30.', 'You have to summon a new one afterwards.', 'one of the levers'
  ])('are none where a number names a day, a release, a level or a step: %s', text => {
    expect(amounts(text)).toEqual([]);
  });

  it.each([
    ['The health sacrifice was changed from 100% to 50%.', ['100 percent - was', '50 percent - is']],
    ['Cooldown lowered from 3 to 2 seconds.', ['3 time - was', '2 time - is']],
    ['Reduced to 50% from 100% in the July update.', ['50 percent - is', '100 percent - was']],
    ['The Tide Flask restores 20 health, down from 40.', ['20 sum health is', '40 count - was']],
    ['Before the July 15, 2026 update it took 100% of its health.', ['100 percent health was']],
    ['The Tide Flask restored 60 health before patch 1.4.', ['60 sum health was']],
    ['Since the July 15, 2026 update it takes 50% of its health.', ['50 percent health is']],
    ['After patch 2.1 the lamp costs 60 shells, not 40.', ['60 count shell is', '40 count - was']],
    ['It used to restore 60 health and now restores 40.', ['60 sum health was', '40 count - is']],
    // "By 10" is neither the old amount nor the new one.
    ['The July 2026 update lowered the cost by 10 shells.', []]
  ])('belong to the state before or since a change: %s', (text, expected) => {
    expect(amounts(text)).toEqual(expected);
  });

  it('count the same thing only where both say so', () => {
    const measure = (left: string, right: string) => gamingSameMeasure(readGamingAmounts(left).amounts[0], readGamingAmounts(right).amounts[0]);
    expect(measure('It restores 40 health.', 'Health: 60')).toBe(true);
    expect(measure('It restores 40 health.', 'It restores 60 stamina.')).toBe(false);
    expect(measure('It takes 50% of its health.', 'It restores 40 health.')).toBe(false);
    expect(measure('It takes 50%.', 'It takes 40% of its health.')).toBeUndefined();
  });
});

describe('what a sentence says about time', () => {
  it.each([
    ['since', 'Since the July 15, 2026 update Wailing Grasp takes 50%.'], ['since', 'As of patch 1.4 it restores 20 health.'], ['since', 'July 15, 2026: The flask restores 40 health.'], ['since', 'The ring got nerfed.'],
    ['since', 'Healing reduced from 60 to 40.'], ['before', 'Before the update it took 100%.'], ['before', 'Until patch 1.4 it cost 40.'], ['before', 'The ring used to break stuns.'], ['before', 'The July 2026 update fixed an error where the ring did not break stuns.'], ['now', 'Fixed an error where the ring did not break stuns, so that it now does.'], ['now', 'The flask now restores 20 health.'],
    ['now', 'You can now enter the castle.'], ['now', 'The ring no longer breaks stuns.'], [undefined, 'Now turn the wheel.'], [undefined, 'Before you open the door, light the lamp.'], [undefined, 'With the large version you get 60 health.'],
    [undefined, 'Since release the flask restores 40 health.'], [undefined, 'The price varies from 40 to 60 shells.'], [undefined, 'Armor reduces the damage from 100 to 60.'], [undefined, 'The flask restores 40 health.']
  ])('is %s: %s', (tense, text) => {
    expect(gamingStatementTense(text)).toBe(tense);
  });
});

describe('a statement about the time since a change', () => {
  it.each([
    ['Since the June 2026 update the Tide Flask restores 25 health.', 'the Tide Flask restores 25 health.'], ['Since the game update of July 15, 2026, Wailing Grasp takes 50%.', 'Wailing Grasp takes 50%.'], ['As of patch 1.4, it restores 20 health.', 'it restores 20 health.'],
    ['The Tide Flask was changed from 40 to 25 health.', 'The Tide Flask was changed from 40 to 25 health.'], ['Since release the flask restores 40 health.', 'Since release the flask restores 40 health.'], ['With the Ember Ring you deal 20 damage.', 'With the Ember Ring you deal 20 damage.']
  ])('is read without the words that name the change: %s', (text, expected) => {
    expect(gamingStatedSince(text)).toBe(expected);
  });
});

describe('a statement without what follows from its amount', () => {
  it.each([
    ['It takes 100% of its health, so you have to summon a new one.', 'It takes 100% of its health'], ['It takes 100% of its health so you have to summon a new one.', 'It takes 100% of its health'],
    ['It takes 100% of its health, which means that you need a new one.', 'It takes 100% of its health'], ['It takes 40 seconds, leaving you open.', 'It takes 40 seconds'],
    ['It restores 40 health and you must drink two of them.', 'It restores 40 health'], ['It restores 40 health; bring two of them.', 'It restores 40 health'], ['It restores 40 health (so bring two).', 'It restores 40 health']
  ])('ends after it: %s', (text, expected) => {
    expect(gamingWithoutConsequence(text)).toBe(expected);
  });

  it.each(['It costs 40 shells, but only at the mill.', 'It costs 40 shells, so long as the mill stands.', 'It is weak, so it only restores 40 health.', 'It burns for 20 seconds, and the hound survives.', 'Hold the button so that it restores 40 health.'
  ])('stays whole with a limit, and where the amount itself follows: %s', text => {
    expect(gamingWithoutConsequence(text)).toBe(text);
  });
});
