import { describe, expect, it } from '@jest/globals';
import { gamingPassagesAnswer, isGamingSeries, orderGamingSeries, readGamingAskedParts, readGamingPartAnalyses, type GamingPassageView } from '../src/shared/gaming/gamingAnswerFit.js';

// Every game, name and number here is invented. A passage is what a model chose for the question. The analysis is what the
// reasoning stage wrote about the same evidence before.
const GAME = 'Lanternfall';
interface Page { title?: string; heading?: string; text: string; rest?: string }
const view = ({ title = '', heading = '', text, rest = '' }: Page): GamingPassageView => ({ title, heading, text, page: [title, heading, text, rest].join('\n') });
function answers(question: string, passages: Page | Page[], analysis?: string, goals: string[] = []): boolean {
  const asked = readGamingAskedParts([question], GAME, goals);
  return gamingPassagesAnswer(asked[0], [passages].flat().map(view), GAME, readGamingPartAnalyses(analysis, asked)[0]);
}

describe('a passage about the asked thing that does not state what was asked', () => {
  it.each<[string, Page | Page[], string]>([
    // The place of a lesson is no instruction.
    ['How do I do a mirror parry in Lanternfall?', { text: 'A monk in the second hall of the Quiet Cloister talks about the mirror parry. The hall is guarded by two acolytes.' }, 'A mirror parry needs the right timing. [1]'],
    // What a thing does is not what it is made from.
    ['What is the Tide Flask made from?', { title: 'Tide Flask', text: 'The Tide Flask restores 40 health when you drink it.' }, 'It is made from sea glass. [1]'],
    ['Which chest holds the brass key?', { text: 'The brass key opens the harbour gate.' }, 'The third chest holds it. [1]'],
    ['What bonus does the Ember Charm give?', { title: 'Ember Charm', text: 'The Ember Charm is an accessory of the second act.' }, 'It gives more fire damage. [1]'],
    ['Which of my tools stop working in the Drowned Hall?', { title: 'Drowned Hall', text: 'The Drowned Hall lies under the mill. Your breath drains slowly there.' }, 'Lamps and bows stop working. [1]'],
    ['Does the paint shop still work in Lanternfall while the guards are watching?', { title: 'Paint shop', text: 'The paint shop changes the colour of your cart and costs 100 coins.' }, 'Yes, it works anyway. [1]'],
    // The time of a crossing is not its price.
    ['What does a crossing to Gull Island cost?', { title: 'Ferries', text: 'The crossing takes a quarter of an hour.', rest: 'Gull Island' }, 'It costs 40 shells. [1]'],
    ['How long does the Frost Ward last?', { title: 'Frost Ward', text: 'You build the Frost Ward at any bench.' }, 'It lasts ten seconds. [1]']
  ])('is no answer to "%s", whatever the analysis claims', (question, passage, invented) => {
    expect(answers(question, passage)).toBe(false);
    expect(answers(question, passage, 'Part 1: ' + invented)).toBe(false);
    expect(answers(question, passage, 'Part 1: not stated')).toBe(false);
  });

  it('stays none where the analysis only repeats it', () => {
    const lesson = 'A monk in the second hall of the Quiet Cloister talks about the mirror parry. The hall is guarded by two acolytes.';
    expect(answers('How do I do a mirror parry in Lanternfall?', { text: lesson }, 'Part 1: ' + lesson + ' [1]')).toBe(false);
    const boat = 'The boat to Gull Island leaves from the stone pier in the morning.';
    expect(answers('How much is the boat to Gull Island?', { text: boat }, 'Part 1: ' + boat + ' [1]')).toBe(false);
    expect(answers('How do I get to Gull Island?', { text: 'Leave Old Harbour with the morning boat.', title: 'Gull Island' }, 'Part 1: Leave Old Harbour with the morning boat. [1]')).toBe(true);
  });
});

describe('a passage about something else than the asked thing', () => {
  it.each<[string, Page, string]>([
    ['How do I start the taxi missions?', { title: 'Side jobs', heading: 'Vigilante missions', text: 'Use the police computer after midnight.' }, 'Call the dispatcher. [1]'],
    // The analysis moves the fact to the asked variant. The passage still names the other one.
    ['Which goals does the Expert Trial have?', { title: 'Trials', text: 'The Classic Trial runs over 8 stages. Its goals are story, hunting and trade.', rest: 'Expert Trial' }, 'The Expert Trial has the goals story, hunting and trade. [1]'],
    ['What does a crossing to Gull Island cost?', { title: 'Ferries', text: 'A crossing to Saint Orla costs 65 shells.', rest: 'Gull Island' }, 'Gull Island costs 65 shells. [1]'],
    ['What does the Ember Charm do?', { title: 'Ember Charm', text: 'The Twin Sabers strike twice with each light attack.' }, 'The Ember Charm lets you strike twice with each light attack. [1]'],
    ['When does the Otter Door open?', { title: 'Doors of the marsh', heading: 'Heron Door', text: 'It opens at low tide.', rest: 'Otter Door' }, 'It opens at low tide. [1]'],
    ['Did patch 2.4 change the Eel Charm?', { title: 'Patch 2.4', text: 'Barbed Harpoon: damage raised from 12 to 18.' }, 'Its damage went from 12 to 18. [1]']
  ])('is no answer to "%s"', (question, passage, moved) => {
    expect(answers(question, passage)).toBe(false);
    if (question.includes('Otter')) return;
    expect(answers(question, passage, 'Part 1: ' + moved)).toBe(false);
  });
});

describe('a passage that answers', () => {
  it.each<[string, Page | Page[]]>([
    ['How do I do a mirror parry in Lanternfall?', { text: 'For a mirror parry, raise your shield and press the light attack button.' }],
    ['What is the Tide Flask made from?', { title: 'Tide Flask', text: 'The Tide Flask is made of three pieces of sea glass.' }],
    ['Which chest holds the brass key?', { text: 'The brass key lies in the chest behind the stove.' }],
    ['How do I start the taxi missions?', { title: 'Side jobs', heading: 'Taxi missions', text: 'Start one at any phone. Then drive to the waiting guest.' }],
    ['How much is the Deluxe Coop?', { title: 'Deluxe Coop', heading: 'Price', text: 'It costs 20,000 coins.' }],
    ['Where is the spell tome?', { text: 'The spell tome lies on a table in the camp north of the river.' }],
    ['When does the Otter Door open?', { title: 'Doors of the marsh', heading: 'Otter Door', text: 'It opens at high tide.' }],
    ['What does the Ember Charm do?', { title: 'Ember Charm', text: 'The Ember Charm raises fire damage by 10 percent.' }],
    ['How much does the Night Ferry cost?', { title: 'Night Ferry', text: 'It costs nothing for everyone who carries a lamp.' }]
  ])('is accepted by its own words: %s', (question, passage) => {
    expect(answers(question, passage)).toBe(true);
  });

  it.each<[string, Page | Page[], string]>([
    ['How do I unlock the dash?', { text: 'You get the Moth Cloak, the dash ability, by defeating Hessa in the green tunnels.' }, 'Beat Hessa in the green tunnels and you get the Moth Cloak. [1]'],
    ['Can I bring my level 80 mage into an Expert Trial?', { title: 'Trials', text: 'You cannot bring an existing character: an Expert Trial is played with a new one.' }, 'No, it takes a new character, an existing one cannot enter. [1]'],
    ['What do I have to pay at the Heron Door?', { title: 'Doors', heading: 'Heron Door', text: 'It asks for 3 brass seals.' }, 'Bring 3 brass seals. [1]'],
    ['How do I get rid of my stars at the paint shop?', { title: 'Paint shop', text: 'The paint shop removes your wanted level once you are out of sight of the guards.' }, 'Lose the guards first, then the paint shop removes your wanted level. [1]'],
    ['How do I start the taxi missions?', { title: 'Side jobs', heading: 'Taxi missions', text: 'Call Mira on the phone and accept the fare.' }, 'Phone Mira and accept the fare. [1]'],
    // The page states where the thing is sold. The analysis makes the way out of it.
    ['How can I get a shield in the first area?', { text: 'The first shield is the Reed Shield. The Reed Shield is sold to children at the harbor shop for 40 shells.' }, 'As a child, buy the Reed Shield at the harbor shop for 40 shells. [1]'],
    ['How do I wrap up the Glass Mail quest?', { title: 'Glass Mail', text: 'To finish Glass Mail, deliver 2 parcels to Mira without using the ferry.' }, 'Bring Mira 2 parcels and do not use the ferry. [1]'],
    ['How much does the Night Ferry cost?', { title: 'Night Ferry', text: 'It is free for everyone who carries a lamp.' }, 'Nothing: it is free if you carry a lamp. [1]'],
    ['How much is the ferry to Gull Island?', [{ title: 'Boats', text: 'A crossing to Gull Island costs 40 shells.' }, { title: 'Boats', heading: 'Weather', text: 'While a storm flag flies, every fare is doubled.', rest: 'Gull Island' }], '40 shells, and double while a storm flag flies. [1]'],
    ['Does an Expert Trial work without a sub?', { title: 'Trials', text: 'Every Expert Trial is open to subscribers.' }, 'No, you need a subscription. [1]'],
    ['What does it take to get the Spore Lift moving?', { title: 'Spore Lift', text: 'The Spore Lift needs 4 lamp cores before it moves.' }, 'It needs 4 lamp cores. [1]']
  ])('is accepted in other words where the analysis restates it: %s', (question, passages, analysis) => {
    expect(answers(question, passages, 'Part 1: ' + analysis)).toBe(true);
    expect(answers(question, passages, analysis)).toBe(true);
    expect(answers(question, passages, 'Part 1: not stated')).toBe(false);
  });

  it('is recognised by the words of the frontend, which support nothing themselves', () => {
    const passage = { title: 'Frost Ward', text: 'The Frost Ward returns 20 seconds after it broke.' };
    expect(answers('How often can I count on the Frost Ward?', passage)).toBe(false);
    expect(answers('How often can I count on the Frost Ward?', passage, undefined, ['Time until the Frost Ward returns'])).toBe(true);
  });

  it('takes the words of the frontend for what is asked, and not for the thing itself', () => {
    const stair = { title: 'Lighthouse', heading: 'The flooded stair', text: 'The stair is under water when you arrive. Wait on the crate, because the eels stay until the end.' };
    expect(answers('How do I drain the stair?', stair, undefined, ['How to drain the flooded stair'])).toBe(false);
    expect(answers('How do I drain the stair?', { ...stair, text: 'Open the red valve to drain the flooded stair.' }, undefined, ['How to drain the flooded stair'])).toBe(true);
    const asked = readGamingAskedParts(['How do I enter an Expert Trial', 'what do I win at the end'], GAME, ['Entry to the Expert Trial', 'Rewards of the Expert Trial']);
    expect(asked[1].goals).toEqual([['rewards']]);
  });

  it('does not take three common words of a long list for a restatement', () => {
    const traits = { title: 'Beginner build', text: 'Blood Magic: Quickening Thirst. Death Magic: Flesh of the Master. Soul Reaping: Speed of Shadows.' };
    expect(answers('Which five skills should a beginner slot?', traits, 'Part 1: Slot Blood Fiend, Bone Minions, Shadow Fiend, Spectral Walk and Flesh Golem. [1]')).toBe(false);
  });

  it('does not take one shared word for a restatement where the passage names something else', () => {
    expect(answers('What does a crossing to Gull Island cost?', { title: 'Boats', heading: 'Paying', text: 'A pearl counts as 20 shells.', rest: 'Gull Island' }, 'Part 1: It costs 65 shells. [1]')).toBe(false);
  });

  it('does not restate a long passage by two common words', () => {
    const passage = { title: 'Trials', text: 'You can switch between story, veteran and master mode outside of combat. The Expert Trial ignores this setting.' };
    expect(answers('Which goals does the Expert Trial have?', passage, 'Part 1: Its goals are story, hunting, trade, combat and singing. [1]')).toBe(false);
  });
});

describe('the name of the game', () => {
  it('is no thing that a passage has to name, also where a player uses only a part of it', () => {
    const [asked] = readGamingAskedParts(['How can I get a shield in the first area of Ocean of Lanterns?'], 'The Saga of Mira: Ocean of Lanterns', []);
    expect(asked.names).toEqual([]);
  });
});

describe('the analysis of the reasoning stage', () => {
  const parts = (...questions: string[]) => readGamingAskedParts(questions, GAME, []);

  it('is read part by part', () => {
    expect(readGamingPartAnalyses('Part 1: It costs 3 seals.\n**Part 2:** not stated\nPart 3 - The pages do not state who built it.', parts('What does the Heron Door cost', 'when is it open', 'who built it', 'why'))).toEqual([
      { stated: true, text: 'It costs 3 seals.' }, { stated: false, text: 'not stated' }, { stated: false, text: 'The pages do not state who built it.' }, undefined]);
  });

  it('stands for every part where it is not divided, and for none where it is missing', () => {
    const two = parts('What does the Heron Door cost', 'when is it open');
    expect(readGamingPartAnalyses('It costs 3 seals. [1]', two)).toEqual([{ stated: true, text: 'It costs 3 seals. [1]' }, { stated: true, text: 'It costs 3 seals. [1]' }]);
    expect(readGamingPartAnalyses(undefined, two)).toEqual([undefined, undefined]);
  });

  it('counts a sentence that it repeats only for the part that it fits', () => {
    const everything = 'The door opens at low tide. You pay 5 pearl seals.';
    const read = readGamingPartAnalyses('Part 1: ' + everything + '\nPart 2: ' + everything, parts('What do I have to pay at the Heron Door', 'when does the door open'));
    expect(read.map(part => part?.text)).toEqual(['You pay 5 pearl seals.', 'The door opens at low tide.']);
  });

  it('does not take what is said about a sibling for a part without a name of its own', () => {
    const [, prize] = parts('How do I enter an Expert Trial', 'what do I win');
    const wins = (name: string) => gamingPassagesAnswer(prize, [view({ title: 'Trials', text: `Whoever finishes a whole ${name} receives the silver armor and the silver sword.` })], GAME, { stated: true, text: 'You win the silver armor and the silver sword.' });
    expect(wins('Expert Trial')).toBe(true);
    expect(wins('Classic Trial')).toBe(false);
  });

  it('knows that a place or a rank can be what is asked', () => {
    const [opens, behind] = parts('When does the Otter Door open', 'what is behind it');
    const door = view({ title: 'Doors', heading: 'Otter Door', text: 'It opens at high tide.' });
    expect(gamingPassagesAnswer(opens, [door], GAME)).toBe(true);
    expect(gamingPassagesAnswer(behind, [door], GAME)).toBe(false);
    expect(gamingPassagesAnswer(behind, [view({ title: 'Doors', heading: 'Otter Door', text: 'Behind it lies the pearl vault.' })], GAME)).toBe(true);
    const [last] = parts('What is the last thing to do in the Drowned Mill');
    expect(gamingPassagesAnswer(last, [view({ title: 'Drowned Mill', text: 'The Drowned Mill has three floors.' })], GAME)).toBe(false);
    const [does, second] = parts('Shadow Step in Lanternfall: what does it do', 'what does the second press do');
    expect(does.names).toEqual(['shadow step']);
    const walk = view({ title: 'Shadow Step', text: 'Shadow Step makes you faster for 8 seconds.' });
    expect(gamingPassagesAnswer(does, [walk], GAME)).toBe(true);
    expect(gamingPassagesAnswer(second, [walk], GAME)).toBe(false);
  });

  it('does not take any number for a span of time', () => {
    const [lasts] = parts('How long does the Frost Ward last');
    const said = (text: string) => gamingPassagesAnswer(lasts, [view({ title: 'Frost Ward', text })], GAME, { stated: true, text });
    expect(said('The Frost Ward absorbs one heavy hit and then shatters.')).toBe(false);
    expect(said('The Frost Ward stands for ten seconds and then shatters.')).toBe(true);
    expect(said('The Frost Ward stands until it takes a heavy hit.')).toBe(true);
  });

  it('takes the thing that a part only refers to from the part before', () => {
    const [, cost] = readGamingAskedParts(['When does the Heron Door open', 'what will it cost me'], GAME, []);
    expect(cost).toMatchObject({ names: ['heron door'], form: 'amount' });
    const door = (heading: string, text: string) => gamingPassagesAnswer(cost, [view({ title: 'Doors', heading, text, rest: 'Heron Door' })], GAME, { stated: true, text: 'It asks for 5 pearl seals. [1]' });
    expect(door('Heron Door', 'It asks for 5 pearl seals.')).toBe(true);
    expect(door('', 'The Otter Door asks for 5 pearl seals.')).toBe(false);
  });
});

describe('the order of pages', () => {
  const order = (...titles: string[]) => orderGamingSeries(titles, title => title);
  it('is that of the series where the titles give one', () => {
    expect(order('Mill Walkthrough, Part 2', 'Mill Walkthrough, Part 1')).toEqual(['Mill Walkthrough, Part 1', 'Mill Walkthrough, Part 2']);
    expect(order('Mill: Chapter III', 'Fishing', 'Mill: Chapter I', 'Mill: Chapter II')).toEqual(['Mill: Chapter I', 'Fishing', 'Mill: Chapter II', 'Mill: Chapter III']);
    expect(order('The second half of the mill', 'The first half of the mill')).toEqual(['The first half of the mill', 'The second half of the mill']);
    expect(isGamingSeries(['Mill Walkthrough, Part 2', 'Mill Walkthrough, Part 1'])).toBe(true);
  });

  it('is that of the reply for all others', () => {
    for (const titles of [['Roof', 'Cellar'], ['Mill, Part 2', 'Harbour, Part 1'], ['Patch 2 notes', 'Patch 1 notes']]) {
      expect(order(...titles)).toEqual(titles);
      expect(isGamingSeries(titles)).toBe(false);
    }
  });
});
