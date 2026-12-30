import { describe, expect, it } from '@jest/globals';
import { gamingEligibility, readGamingRoles, type GamingEligibility } from '../src/shared/gaming/gamingChoiceEligibility.js';
import { readGamingPlayerCase } from '../src/shared/gaming/gamingStatementScope.js';

// What a true sentence of a page means for somebody who wants to take the thing. The games are invented for this file.
const read = (sentence: string, prompt: string, above: string[] = [], choice = 'Kindle'): GamingEligibility | undefined => {
  const request = { prompt };
  const roles = readGamingRoles(request);
  return gamingEligibility({ sentence, above }, choice, { player: readGamingPlayerCase(request, 'Ember Vale'), roles, request });
};
const ARENA = 'Which lantern should I take into the Arena?', RANGER = 'I play a Ranger. Which lantern should I take?', PLAIN = 'Which lantern should I take?';
type Row = [sentence: string, question: string, above?: string[]];

describe('a sentence about a thing', () => {
  it.each<Row>([
    ['Kindle cannot be used in the Arena.', ARENA], ['In the Arena you cannot bring Kindle.', ARENA], ['Kindle is not available in the Arena.', ARENA], ["Kindle doesn't work in the Arena.", ARENA], ['It is disabled in the Arena.', ARENA], ['The Arena bans Kindle.', ARENA],
    ['Kindle is banned.', PLAIN], ['Kindle was removed from the game in patch 3.', PLAIN], ['Kindle can no longer be obtained.', PLAIN], ['Kindle has been taken out of the game.', PLAIN], ['Nobody can equip Kindle any more.', PLAIN], ['Kindle: disabled', ARENA, ['Arena rules']],
    ['Kindle', ARENA, ['Banned in the Arena:']], ['Lantern: Kindle; Open world: yes; Arena: no', ARENA], ['Only Wardens can wield Kindle.', RANGER], ['Kindle is reserved for Wardens.', RANGER], ['Kindle can only be equipped by Wardens.', RANGER], ['Rangers cannot equip Kindle.', RANGER], ['Kindle cannot be equipped by Rangers.', RANGER],
    ['Kindle works only in the open world.', ARENA], ['Kindle requires level 40.', 'I am level 12. Which lantern should I take?'], ['You cannot use Kindle before level 40.', 'I am level 12. Which lantern should I take?'], ['You need the Iron Key to light Kindle.', 'I do not have the Iron Key. Which lantern should I take?'],
    ['Kindle is not in the Switch version.', 'I play on Switch. Which lantern should I take?'], ['Kindle is locked in story mode.', 'Which lantern should I take in story mode?']
  ])('rules it out: %s (%s)', (...row) => { expect(read(...row)).toBe('barred'); });

  it.each<Row>([
    ['Kindle cannot be used in the Arena.', PLAIN], ['Kindle cannot be used while you swim.', PLAIN], ['Only Wardens can wield Kindle.', PLAIN], ['Kindle requires level 40.', PLAIN], ['You need the Iron Key to light Kindle.', PLAIN], ['Kindle unlocks after the harbor quest.', PLAIN], ['Kindle is not in the Switch version.', PLAIN],
    ['Rangers cannot equip Kindle.', PLAIN], ['Kindle is locked until chapter 3.', PLAIN], ['Kindle works only at night.', PLAIN]
  ])('depends on what the player has not said: %s (%s)', (...row) => { expect(read(...row)).toBe('depends'); });

  it.each<Row>([
    ['Kindle cannot be blocked in the Arena.', ARENA], ['Kindle never goes out.', PLAIN], ['Kindle cannot be stolen from you.', PLAIN], ['Kindle does not slow you down.', PLAIN], ['Kindle does not break stuns.', PLAIN], ['Kindle deals 60 damage in the Arena.', ARENA], ['Kindle lights the whole room.', PLAIN],
    ['Rangers cannot equip Kindle.', 'I play a Warden. Which lantern should I take?'], ['Only Wardens can wield Kindle.', 'I play a Warden. Which lantern should I take?'], ['Kindle requires level 40.', 'I am level 60. Which lantern should I take?'], ['Kindle can be used without oil.', PLAIN], ['Kindle removes poison.', PLAIN],
    ['The effect of Kindle is removed by cold water.', PLAIN], ['Everybody can use Kindle.', PLAIN], ['Kindle does not need a key.', PLAIN], ['No other lantern works as long as Kindle.', PLAIN], ['Kindle cannot be sold or traded.', PLAIN], ['Not only Wardens can use Kindle.', RANGER], ['Kindle is not only for Wardens.', RANGER], ['There is no reason not to use Kindle.', PLAIN]
  ])('rules nothing out: %s (%s)', (...row) => { expect(['met', undefined]).toContain(read(...row)); });
});

it('reads who the player says to be', () => {
  expect(['I play a Ranger.', "I'm a Warden now.", 'My Ranger dies a lot.', 'As a Storm Mage I need mana.', 'I am new to this. My build is bad.', "I'm a total beginner."].map(prompt => readGamingRoles({ prompt }).join(' '))).toEqual(['ranger', 'warden', 'ranger', 'storm mage', '', '']);
});
