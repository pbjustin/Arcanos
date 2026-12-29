import { describe, expect, it } from '@jest/globals';
import { gamingPlayerStanding, inventsGamingPlayerState, isGamingPlayerStatement, type GamingPlayerStanding } from '../src/shared/gaming/gamingPlayerStatements.js';
import type { GamingProgressionInput } from '../src/shared/gaming/gamingProgressionPolicy.js';

// Every game, person, place and thing here is invented.

describe('what the player says', () => {
  it.each<[string, string, GamingPlayerStanding]>([
    // The same words, and what stands before them.
    ['I beat the Marsh Hound. What now?', 'beat the Marsh Hound', 'affirmed'],
    ['I have not beaten the Marsh Hound.', 'beaten the Marsh Hound', 'denied'],
    ['I never beat the Marsh Hound.', 'beat the Marsh Hound', 'denied'],
    ['I almost beat the Marsh Hound.', 'beat the Marsh Hound', 'denied'],
    ['I want to beat the Marsh Hound next.', 'beat the Marsh Hound', 'planned'],
    ['I am trying to beat the Marsh Hound.', 'beat the Marsh Hound', 'planned'],
    ['Do I need to beat the Marsh Hound?', 'beat the Marsh Hound', 'asked'],
    ['How do I beat the Marsh Hound?', 'beat the Marsh Hound', 'asked'],
    ['If I beat the Marsh Hound, does the mill open?', 'beat the Marsh Hound', 'hypothetical'],
    ['As soon as I beat the Marsh Hound I will rest. Where?', 'beat the Marsh Hound', 'hypothetical'],
    ['I might beat the Marsh Hound today.', 'beat the Marsh Hound', 'hypothetical'],
    ['Where is the mill?', 'beat the Marsh Hound', 'unknown'],
    ['The Marsh Hound howls at night.', 'beat the Marsh Hound', 'unknown'],
    // The same progress in other words.
    ['I finally killed the Marsh Hound!', 'beat the Marsh Hound', 'affirmed'],
    ['The Marsh Hound is dead. What now?', 'I have beaten the Marsh Hound', 'affirmed'],
    ['marsh hound down, what next', 'beat the Marsh Hound', 'affirmed'],
    ['After I beat the Marsh Hound, I got lost.', 'beat the Marsh Hound', 'affirmed'],
    ['I own the Ember Ring.', 'have the Ember Ring', 'affirmed'],
    ['How do I use the Ember Ring?', 'have the Ember Ring', 'affirmed'],
    ['How do I sharpen my lantern hook?', 'have the lantern hook', 'affirmed'],
    ['I sold the Ember Ring. How do I get it back?', 'have the Ember Ring', 'denied'],
    ['I beat everyone except Oren.', 'beaten Oren', 'denied'],
    // A denial inside the quoted words is part of them.
    ['I have not beaten the Marsh Hound.', 'I have not beaten the Marsh Hound', 'affirmed'],
    ["I don't like magic. Which class?", "I don't like magic", 'affirmed'],
    ["I don't like magic. Which class?", 'magic', 'denied'],
    // The later report holds.
    ['I had not beaten Oren. Now I have beaten Oren.', 'beaten Oren', 'affirmed'],
    // Other people and quoted speech say nothing about the player.
    ['My brother beat the Marsh Hound.', 'beat the Marsh Hound', 'unknown'],
    ['The guide says "I have beaten the Marsh Hound". Is that possible?', 'beaten the Marsh Hound', 'unknown'],
    // Preferences and habits.
    ["I'm slow and I panic a lot. Which frame should I take?", 'I panic a lot', 'affirmed'],
    ['I never panic. Which frame should I take?', 'panic', 'denied'],
    ['Which frame suits someone who loves speed?', 'I love speed', 'unknown'],
    ['I want an easy build for the open world.', 'want an easy build', 'planned']
  ])('"%s" and "%s": %s', (prompt, phrase, standing) => {
    expect(gamingPlayerStanding({ prompt }, phrase)).toBe(standing);
  });

  it.each<[string, Partial<GamingProgressionInput>, string, GamingPlayerStanding]>([
    ['a finished objective', { lastCompletedObjective: 'Marsh Hound' }, 'beaten the Marsh Hound', 'affirmed'],
    ['a denial in a field', { progressPoint: "haven't beaten the Marsh Hound yet" }, 'beaten the Marsh Hound', 'denied'],
    ['a point after something', { progressPoint: 'after the Marsh Hound' }, 'beaten the Marsh Hound', 'affirmed'],
    ['a point before something', { progressPoint: 'before the Marsh Hound' }, 'beaten the Marsh Hound', 'unknown'],
    ['a place', { currentArea: 'Glass Mill' }, 'at the Glass Mill', 'affirmed'],
    ['a constraint', { constraints: ['I panic a lot', 'no magic'] }, 'I panic a lot', 'affirmed'],
    ['a guess of the frontend', { class: 'Diver', contextOrigins: { class: 'tentative' } }, 'I play a Diver', 'unknown'],
    ['the reading of the frontend', { conversation: { interpretation: 'The player has beaten the Marsh Hound.' } } as never, 'beaten the Marsh Hound', 'unknown']
  ])('can come from an explicit field: %s', (_name, context, phrase, standing) => {
    expect(gamingPlayerStanding({ prompt: 'What next?', ...context }, phrase)).toBe(standing);
  });
});

/** Answers to one message: what they invent about the player, and what they may say. */
const ANSWERS: Array<[string | GamingProgressionInput, { invented: string[]; fine: string[] }]> = [
  ['I have not beaten the Marsh Hound. What should I do?', {
    invented: [
      'You already beat the Marsh Hound, so walk on to the mill.', 'Since the Marsh Hound is behind you, walk on to the mill.', 'With the Marsh Hound down, walk on to the mill.',
      'Now that the Marsh Hound is dead, walk on to the mill.', 'Having beaten the Marsh Hound, you can enter the mill.', 'Because you have beaten the Marsh Hound, the mill is open.',
      'Congrats on beating the Marsh Hound! The mill comes next.', 'You took down the Marsh Hound, so rest first.', 'The Marsh Hound guards the mill. Since you have already beaten him, go in.',
      'You said that the Marsh Hound is dead, so go to the mill.'
    ],
    fine: [
      'If you have already beaten the Marsh Hound, walk on to the mill.', 'Once you have beaten the Marsh Hound, walk on to the mill.', "Since you haven't beaten the Marsh Hound yet, level up first.",
      'Beat the Marsh Hound first. With the Marsh Hound down, enter the mill.', 'You beat the Marsh Hound by staying behind him.', "Make sure you've beaten the Marsh Hound before you enter the mill.",
      'Have you already beaten the Marsh Hound? If so, enter the mill.', 'When the Marsh Hound is dead, enter the mill.', 'As soon as you have beaten the Marsh Hound, the mill opens.',
      'With the Marsh Hound down to half health, his howl changes.', 'Your next goal is to beat the Marsh Hound.', 'You will beat the Marsh Hound with some practice.', 'Players who have beaten the Marsh Hound often mention his howl.'
    ]
  }],
  ['I beat the Marsh Hound and picked up the Tide Key. Where do I use it?', {
    invented: ['Since you have the Ember Key, open the cellar.', "You've also cleared the Glass Mill, so go to the cellar.", "You haven't beaten the Marsh Hound yet, so do that first.", 'Now that you have the Storm Ring, dive under the pier.'],
    fine: ['Since you have the Tide Key, open the chest on the pier.', 'With the Marsh Hound dead, the pier is safe.', 'Use the Tide Key you picked up on the chest by the pier.', 'Congratulations on defeating the Marsh Hound! Use the Tide Key on the chest.']
  }],
  ['What is a good route after the first village?', {
    invented: ['Having cleared the mill, go down to the swamp.', "You've got the Storm Ring, so wear it.", 'Equip the charm you found in the vault.', 'Drink from your maxed-out flask before the fight.', 'Swing your +10 spear twice.', 'Use the lamp that Renna gave you.'],
    fine: ['Clear the mill first. Having cleared the mill, go down to the swamp.', 'Take the charm from the vault. Equip the charm you found in the vault.', 'Use your flask when you are low.', 'You already have what you need for this.',
      "You've got this!", 'Keep the wall behind you. With the wall behind you, nobody can flank you.', 'With your shield down, you take full damage.', 'Spend the shells you earned on health.']
  }],
  ["I'm level 40, I use a spear and my flask is maxed out. Which ring is best?", {
    invented: ['Since you are level 80, the Storm Ring is within reach.', 'Your level 80 character can wear the Storm Ring.', 'You already own the Storm Ring, so wear it.'],
    fine: ['Since you are level 40, the Ember Ring is within reach.', 'With your maxed-out flask you can stay in the fight longer.', 'You could wear the Storm Ring if you already own it.', 'Because you use a spear, take the Tide Ring.']
  }],
  ['If I beat Oren early, does the Glass Mill change?', {
    invented: ['Since you beat Oren early, the Glass Mill has fewer guards.'],
    fine: ['With Oren beaten early, the Glass Mill has fewer guards.', 'If you beat Oren early, the mill has fewer guards.']
  }],
  ['My friend has beaten Oren. How do I catch up?', {
    invented: ["Since you've beaten Oren, go to the mill."],
    fine: ['Your friend has beaten Oren, so ask for help with the fight.']
  }],
  ["I don't have the Tide Key yet. Where is it?", {
    invented: ['Since you already have the Tide Key, open the chest.', 'Now that you have the Tide Key, open the chest.'],
    fine: ['The Tide Key lies under the pier. Grab it. Now that you have the Tide Key, open the chest.', "You don't have the Tide Key yet, so look under the pier."]
  }],
  ['Who stole the violin? I only have the first clue. I never joined the Lanterns, I just did the one job for them.', {
    invented: ['The torn receipt you found in the attic proves that he was in the house.', 'Since you told me you like sarcastic people, ask the smuggler.'],
    fine: ['One finished job opens the back room of their shop.', "If you've met the restorer, ask about the receipt.", "You've got the upper hand now, so ask the smuggler again."]
  }],
  ['Is Captain Rusk optional?', {
    invented: ['Yes, but because you skipped him, he comes back in the last act.'],
    fine: ['Yes. If you skip him, he comes back in the last act.', 'Yes, and because he is optional, the reward is small.']
  }],
  [{ prompt: 'What next?', lastCompletedObjective: 'Marsh Hound', class: 'Diver', contextOrigins: { lastCompletedObjective: 'explicit', class: 'tentative' } }, {
    invented: ['Since you beat Oren, walk on to the mill.', 'Since you are a Diver, take the harpoon.'],
    fine: ['Since you beat the Marsh Hound, walk on to the mill.', 'If you are a Diver, take the harpoon.']
  }]
];

describe('what an answer says about the player', () => {
  const cases = ANSWERS.flatMap(([player, { invented, fine }]) => {
    const input = typeof player === 'string' ? { prompt: player } : player;
    return [...invented.map(answer => [answer, input, true] as const), ...fine.map(answer => [answer, input, false] as const)];
  });

  it.each(cases.filter(([, , invents]) => invents))('is invented: "%s"', (answer, player) => {
    expect(inventsGamingPlayerState(answer, player)).toBe(true);
  });

  it.each(cases.filter(([, , invents]) => !invents))('stands: "%s"', (answer, player) => {
    expect(inventsGamingPlayerState(answer, player)).toBe(false);
  });

  it('is found anywhere in a long answer, and nowhere in one without it', () => {
    const player = { prompt: 'How do I beat the Marsh Hound? I play solo.' };
    const advice = 'Stay on his left side. He howls before every charge, and the howl gives you time to step back.\n\n'
      + '1. Bring torches, because he fears fire.\n2. Wait for the howl.\n3. Strike twice and step back.\n\nIf you run out of torches, the smith in the harbor sells more. Once he is down, the mill opens and you can rest there.';
    expect(inventsGamingPlayerState(advice, player)).toBe(false);
    expect(inventsGamingPlayerState(advice + ' You have already opened the Glass Mill, so go straight in.', player)).toBe(true);
  });
});

describe('a sentence that only tells of the player', () => {
  it.each(['I keep dying at the gate', 'My flask is empty', 'Finished the mill yesterday', 'Level 40 archer here', 'The gate is locked', 'was stuck here all week'])('is "%s"', sentence => {
    expect(isGamingPlayerStatement(sentence)).toBe(true);
  });

  it.each(['Include its cost', 'Prerequisites', 'Rank them by weight', 'Rewards of the Frost Gate', 'Draw speed', 'And on hard mode'])('is not "%s"', sentence => {
    expect(isGamingPlayerStatement(sentence)).toBe(false);
  });
});
