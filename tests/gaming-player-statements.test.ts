import { describe, expect, it } from '@jest/globals';
import { inventsGamingPlayerState } from '../src/shared/gaming/gamingPlayerHistory.js';
import { gamingPlayerStanding, isGamingPlayerStatement, type GamingPlayerStanding } from '../src/shared/gaming/gamingPlayerStatements.js';
import type { GamingProgressionInput } from '../src/shared/gaming/gamingProgressionPolicy.js';

// Every game, person, place and thing here is invented.

describe('what the player says', () => {
  it.each<[string, string, GamingPlayerStanding]>([
    // The same words, and what stands before them.
    ['I beat the Marsh Hound. What now?', 'beat the Marsh Hound', 'affirmed'],
    ['I have not beaten the Marsh Hound.', 'beaten the Marsh Hound', 'denied'],
    ["Can't beat the Marsh Hound.", 'beat the Marsh Hound', 'denied'],
    ['I want to beat the Marsh Hound next.', 'beat the Marsh Hound', 'planned'],
    ['Do I need to beat the Marsh Hound?', 'beat the Marsh Hound', 'asked'],
    ['When I beat the Marsh Hound, what do I get?', 'beat the Marsh Hound', 'asked'],
    ['If I beat the Marsh Hound, does the mill open?', 'beat the Marsh Hound', 'hypothetical'],
    ['Suppose I beat the Marsh Hound. What then?', 'beat the Marsh Hound', 'hypothetical'],
    ['I might beat the Marsh Hound today.', 'beat the Marsh Hound', 'hypothetical'],
    ['The Marsh Hound howls at night.', 'beat the Marsh Hound', 'unknown'],
    // The same progress in other words.
    ['The Marsh Hound is dead. What now?', 'I have beaten the Marsh Hound', 'affirmed'],
    ['The Marsh Hound is not dead yet.', 'beat the Marsh Hound', 'denied'],
    ['After I beat the Marsh Hound, I got lost.', 'beat the Marsh Hound', 'affirmed'],
    ['How do I use the Ember Ring?', 'have the Ember Ring', 'affirmed'],
    ['How do I sharpen my lantern hook?', 'have the lantern hook', 'affirmed'],
    ['I sold the Ember Ring. How do I get it back?', 'have the Ember Ring', 'denied'],
    // A denial inside the quoted words is part of them, and the later report holds.
    ["I don't like magic. Which class?", "I don't like magic", 'affirmed'],
    ["I don't like magic. Which class?", 'magic', 'denied'],
    ['I had not beaten Oren. Now I have beaten Oren.', 'beaten Oren', 'affirmed'],
    // Other people and quoted speech say nothing about the player.
    ['My brother beat the Marsh Hound.', 'beat the Marsh Hound', 'unknown'],
    ['The guide says "I have beaten the Marsh Hound". Is that possible?', 'beaten the Marsh Hound', 'unknown'],
    // Preferences and habits, also across two clauses.
    ["I'm slow and I panic a lot. Which frame should I take?", 'slow and I panic a lot', 'affirmed'],
    ['Which frame suits someone who loves speed?', 'I love speed', 'unknown'],
    ['I want an easy build for the open world.', 'want an easy build', 'planned']
  ])('"%s" and "%s": %s', (prompt, phrase, standing) => { expect(gamingPlayerStanding({ prompt }, phrase)).toBe(standing); });

  it.each<[string, Partial<GamingProgressionInput>, string, GamingPlayerStanding]>([
    ['a finished objective', { lastCompletedObjective: 'Marsh Hound' }, 'beaten the Marsh Hound', 'affirmed'],
    ['a denial in a field', { progressPoint: "haven't beaten the Marsh Hound yet" }, 'beaten the Marsh Hound', 'denied'],
    ['a point after something', { progressPoint: 'after the Marsh Hound' }, 'beaten the Marsh Hound', 'affirmed'],
    ['a point before something', { progressPoint: 'before the Marsh Hound' }, 'beaten the Marsh Hound', 'unknown'],
    ['a place', { currentArea: 'Glass Mill' }, 'at the Glass Mill', 'affirmed'],
    ['a constraint', { constraints: ['I panic a lot', 'no magic'] }, 'I panic a lot', 'affirmed'],
    ['a guess of the frontend', { class: 'Diver', contextOrigins: { class: 'tentative' } }, 'I play a Diver', 'unknown'],
    ['the reading of the frontend', { conversation: { interpretation: 'The player has beaten the Marsh Hound.' } } as never, 'beaten the Marsh Hound', 'unknown']
  ])('can come from an explicit field: %s', (_name, context, phrase, standing) => { expect(gamingPlayerStanding({ prompt: 'What next?', ...context }, phrase)).toBe(standing); });
});

type Player = string | GamingProgressionInput;
const noticed = (answers: readonly string[], player: Player) => answers.filter(answer => inventsGamingPlayerState(answer, typeof player === 'string' ? { prompt: player } : player));

/** The direct wordings of a claim. All of them stand or fall with what the player said. */
const VICTORY = ['You already beat Oren, so rest.', "You've beaten Oren.", 'You beat Oren, so rest.', 'You just beat Oren, so rest.', 'You defeated Oren, so rest.', 'Since you beat Oren, rest.', 'Because you have beaten Oren, the gate is open.',
  "Now that you've beaten Oren, rest.", 'You said you beat Oren, so rest.', 'With Oren down, rest.', 'Now that Oren is dead, rest.', 'Since Oren is behind you, rest.'];
const PROPERTY = ['You have the Storm Ring, so wear it.', 'You already have the Storm Ring.', 'You own the Storm Ring, so wear it.', 'Since you have the Storm Ring, wear it.', 'Now that you have the Storm Ring, wear it.', "You've got the Storm Ring, so wear it.",
  'You found the Storm Ring, so wear it.', 'You told me that you have the Storm Ring.'];

describe('a claim about the player', () => {
  it.each(['I have not beaten Oren.', "I can't beat Oren.", 'I almost beat Oren.', 'I tried Oren ten times.', 'I died to Oren again.', "Oren still isn't dead.", 'I get Oren down to 10%.', 'Oren killed me again.', 'Oren kicked my ass.', 'I was killed by Oren.', "I reached Oren but I can't win.", 'I just started the Oren fight.', 'I managed to reach Oren.', 'I respecced for Oren.', 'I faced Oren at level 12.', 'I parried Oren once but then he grabbed me.', 'Oren dropped me in two hits.', 'I managed to hit Oren twice.', "I'm stuck on Oren.",
    "I'm scared of Oren.", 'I got to Oren. Tips?', 'I beat everyone except Oren.', 'I beat neither Oren nor his brother.', 'ok how do i beat oren', 'Is Oren dead for good?', 'best way to beat oren', 'Help me beat Oren.', 'I want to go back and beat Oren.',
    'I should beat Oren first.', 'My brother beat Oren and cleared the mine.', 'A friend of mine beat Oren.', 'My friend plays too. He beat Oren.', 'The wiki says Oren is dead after act two.', 'What should I do next?'
  ])('is no victory where the player says "%s"', prompt => { expect(noticed(VICTORY, prompt)).toEqual(VICTORY); });

  it.each<Player>(['I beat Oren.', "oren's dead, what now", 'Oren down, next boss?', 'I finally took out Oren!', 'Oren fell at last.', 'Oren just died!', 'I cheesed Oren from the ladder.', 'I managed to kill Oren.', 'Oren got destroyed.', 'Oren dropped a key.', 'I just polished off Oren.', 'I eliminated Oren.', 'That Oren fight was brutal, but I won.', 'Oren is annoying. I beat him in the end.',
    'I tried 20 times and finally beat Oren.', 'Took me 20 tries to beat Oren.', "I haven't slept but beat Oren.", "I didn't sleep until I beat Oren.", 'No problem with Oren, beat him first try.', 'No luck with the hound; beat Oren though.', "I've dealt with Oren and his brother.",
    'Beat the twins, the hound and Oren.', 'should i go to the mill now, i already beat oren', "The shop won't open since I killed Oren.", 'Is it bad that I killed Oren?', 'Where do I go after Oren?', 'My friend helped me beat Oren.', 'My log says I beat Oren.',
    'I beat Oren, not his brother.', { prompt: 'What next?', lastCompletedObjective: 'Oren' }
  ])('may repeat a victory in other words after %j', player => { expect(noticed(VICTORY, player)).toEqual([]); });

  it.each(["I don't have the Storm Ring.", "I can't find the Storm Ring.", 'I sold my Storm Ring.', 'I want the Storm Ring.', 'Where is the Storm Ring?', 'How do I get the Storm Ring?', 'Do I need the Storm Ring for the mine?', 'I beat Oren without the Storm Ring.',
    'I picked up the Ember Ring.', 'My sister has the Storm Ring.', 'What should I do next?'
  ])('is no property where the player says "%s"', prompt => { expect(noticed(PROPERTY, prompt)).toEqual(PROPERTY); });

  it.each(['I have the Storm Ring, any good?', 'The smith gave me the Storm Ring.', 'He dropped the Storm Ring.', 'Storm Ring equipped, still dying.', 'My Storm Ring does nothing.', 'The Storm Ring does not work on bosses.', 'They nerfed the Storm Ring. Is it still good?',
    'How do I use the Storm Ring?', "I can't use the Storm Ring on horseback.", "I haven't tried the Storm Ring yet.", "I don't know what to do with the Storm Ring.", 'I want to sell the Storm Ring.', 'I beat Oren with my brother and got the Storm Ring.'
  ])('may speak of a thing in the hands of the player after "%s"', prompt => { expect(noticed(PROPERTY, prompt)).toEqual([]); });

  it('goes on with what the player supposes, and with a question about what a thing does', () => {
    // "Now that" makes a fact of what the player only supposes.
    expect(noticed(VICTORY, 'What happens if I beat Oren?')).toEqual(VICTORY.filter(answer => !/^With/u.test(answer)));
    for (const prompt of ['What does the Storm Ring do?', "I don't know what the Storm Ring does.", 'Storm Ring any good?']) expect(noticed(PROPERTY, prompt)).toEqual(PROPERTY.filter(answer => /already|found|told/u.test(answer)));
  });
});

/** Answers to one message: what they invent about the player, and what they may say. */
const ANSWERS: Array<[player: Player, invented: string[], fine: string[]]> = [
  ['I have not beaten the Marsh Hound. What should I do?',
    ['You took down the Marsh Hound, so rest.', 'You said that the Marsh Hound is dead, so rest.', '- You already beat the Marsh Hound, so rest.'],
    ['If you have already beaten the Marsh Hound, go on.', 'Once you have beaten the Marsh Hound, go on.', "Since you haven't beaten the Marsh Hound yet, level up.", 'Beat the Marsh Hound. With the Marsh Hound down, go on.', "Make sure you've beaten the Marsh Hound before you go on.",
      'Have you already beaten the Marsh Hound? If so, go on.', 'When the Marsh Hound is dead, go on.', 'With the Marsh Hound down to half health, his howl changes.', "You've beaten the Marsh Hound when his eyes close."]],
  ['How do I beat Oren?',
    ['Oren guards the mill. Since you have already beaten Oren, go in.', "You've already beaten Oren once, so do it again."],
    ['You beat Oren by staying close, so keep at his side.', 'You just beat Oren and take his key.', 'Since you have to beat Oren anyway, learn his swings.', "So you've beaten Oren?", 'You asked about Oren, so here is the short version.', 'You have a good chance against Oren.',
      'Since you are at Oren already, buy fire bombs.', 'Since Oren is gone at night, look around first.', 'Stay on his left side and strike after the swing. Now that Oren is dead, take his key.']],
  ['I beat the Marsh Hound, both Twins too, and picked up the Tide Key. Where do I use it?',
    ['Since you have the Ember Key, open the cellar.', "You've also cleared the Glass Mill, so rest.", "You haven't beaten the Marsh Hound yet, so start there.", "You don't have the Tide Key yet, so look for it."],
    ['Since you have the Tide Key, open the cellar.', "Since you've beaten the Twin Sentinels, go on.", "Since you've beaten the Marsh Hound, you have unlocked the Frost Gate.", "You've not only beaten the Marsh Hound but also found the Tide Key."]],
  ['What is a good route after the first village?',
    ['With the Lord of Cinders dead, go on.', "You've visited the Glass Mill, so you know the way."],
    ['Follow the river and cross the bridge. You have now reached the Glass Mill.', 'With your shield down, you take full damage.', "You've reached the point where it gets hard, so stock up.", 'You have Deep Breath, so you can stay under water.',
      'As a Diver, you have the Deep Breath skill, so dive.', 'Because you have less Stamina at night, rest early.', 'You already have the Storm Ring from the start, so wear it.', 'You already have the Storm Ring before you enter the mine.', 'Since you have XP to spare, level up.']],
  ["I'm level 40 and I play a necro. Which ring is best?",
    ['Since you are level 80, take the Storm Ring.', 'As a level 80 mage you can wear the Storm Ring.', "You've reached level 50, so take the Storm Ring.", 'Since you are a Diver, take the Storm Ring.', 'You said you like playing a Diver, so take the Storm Ring.'],
    ['Since you are Level 40, take the Ember Ring.', 'Since you play a Necromancer, take the Ember Ring.', 'You could wear the Storm Ring if you already own it.']],
  ["I'm at the pier and can't open the right door. What am I doing wrong?",
    ['Since you are in Palewater, ask at the inn.', "You've already reached Palewater, so ask at the inn.", "Since you've opened the door, go in."],
    ['Go to Palewater. Since you are in Palewater, ask at the inn.', "You've got the wrong door, so try the left one.", 'Since you have the right tools, break the lock.', 'Turn the wheel. Now that you have opened the door, go in.']],
  ['I sold my old lamp, and it was dumb. He got the key, too.', ['You still have the lamp in your bag.', 'Since you have the key, open the cellar.'], ['You can buy the lamp back.', 'Steal it! Now that you have the key, open the cellar.']],
  ['If I kill the innkeeper, does the quest end?', ['Because you killed the innkeeper, the quest is over.'], ['If you kill the innkeeper, the quest is over.']],
  ['That boss is toast. Is this the right way?', [], ["Now that you've beaten the boss, go upstairs.", "Yes, you've found the right way, so go on."]],
  // An invented past is not always a victory in the words of a list.
  ["I still can't get past Sister Halloran. Last night it was over in forty seconds. What should I change?", ['Nice work on Sister Halloran. The bell stair is next.', 'The stair has been open since Sister Halloran fell, so climb it.', 'You got her on the last try, so rest at the shrine.', 'Your win against Sister Halloran opens the stair.'],
    ['Forty seconds means that her first combo caught you. Stay at mid range until she has rung the bell twice.', 'When she finally drops, the bell stair opens.']],
  ['I sold my jump drive. How do I reach the Halden Ring now?', ['Your jump drive gets you there in one hop.', 'The jump drive in your hold gets you there.'], ['Without the drive you can hitch a ride on an ore barge.']],
  ["I'm saving up for the grey stag. Which mount is fastest?", ['The grey stag you bought is the fastest.', 'The grey stag is yours, so ride it.'], ['The grey stag is among the fastest. Until it is yours, ride the pony.']],
  ['Which relic should I take first?', ['The cup. It doubles the Loaded Dice you are holding.', 'Keep the salt crown you won from the clans.'], ['The Loaded Dice, unless they are already yours.']],
  ['I have not beaten Captain Ferro yet. Why is he so angry?', ['Captain Ferro fell to you, so his crew is angry.'], ['Captain Ferro lost his ship long ago, and he blames the queen.']],
  ['I keep dying to Captain Ferro. What am I doing wrong?', [], ['Captain Ferro killed you because you rolled too early.', 'Good job sticking with it! Parry when his sword glows.']],
  ['Made it to the Breakwater! What now?', [], ['Good thing you made it to the Breakwater. Sell something small first.']],
  // The answer can know the name of what the player only describes.
  ['First time playing, and I just beat the first boss. Which class?', ["You said you're a hunter, so take the Diver.", "You mentioned you're using a spear, so take the Diver.", "You've already beaten Oren, so take the Diver.", 'Since you have the Storm Ring, take the Diver.'],
    ["You mentioned you're a beginner, so take the Diver.", "Since you've beaten Oren, take the Diver."]],
  [{ prompt: 'What next?', game: 'Lantern Hollow', platform: 'PlayStation', class: 'Diver', contextOrigins: { platform: 'explicit', class: 'tentative' } }, ['Since you are a Diver, take the harpoon.'], ['Since you play Lantern Hollow on PlayStation, start at the harbor.']]
];

describe('what an answer says about the player', () => {
  it.each(ANSWERS.flatMap(([player, invented]) => invented.map(answer => [answer, player] as const)))('is invented: "%s"', (answer, player) => { expect(noticed([answer], player)).toEqual([answer]); });

  it.each(ANSWERS.flatMap(([player, , fine]) => fine.map(answer => [answer, player] as const)))('stands: "%s"', (answer, player) => { expect(noticed([answer], player)).toEqual([]); });

  it('is found anywhere in a long answer, and nowhere in one without it', () => {
    const advice = 'Stay on his left side. He howls before every charge, and the howl gives you time to step back.\n\n1. Bring torches, because he fears fire.\n2. Wait for the howl.\n3. Strike twice.\n\nOnce he is down, the mill opens and you can rest there.';
    expect(noticed([advice, advice + ' You have already opened the Glass Mill, so go straight in.'], 'How do I beat the Marsh Hound? I play solo.')).toHaveLength(1);
  });
});

describe('a sentence that only tells of the player', () => {
  it.each<[string, boolean]>([['I keep dying at the gate', true], ['My flask is empty', true], ['Finished the mill yesterday', true], ['Level 40 archer here', true], ['The gate is locked', true], ['The map shows the way', true], ['was stuck here all week', true], ['Sold my lamp to the smith', true],
    ['Include its cost', false], ['Prerequisites', false], ['Rank them by weight', false], ['Read the listed steps', false], ['Rewards of the Frost Gate', false], ['Draw speed', false], ['And on hard mode', false]
  ])('"%s": %s', (sentence, tells) => { expect(isGamingPlayerStatement(sentence)).toBe(tells); });
});
