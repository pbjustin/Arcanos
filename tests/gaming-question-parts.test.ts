import { describe, expect, it } from '@jest/globals';
import { readGamingAskedParts } from '../src/shared/gaming/gamingAnswerFit.js';
import { gamingQuestionParts } from '../src/shared/gaming/gamingReadingQuestion.js';
import { readGamingRequest } from '../src/shared/gaming/gamingRequestSentences.js';
import { buildGamingRequestRequirements } from '../src/shared/gaming/gamingRetrievalPolicy.js';

// Every game, place and thing here is invented. A part has to make sense alone, in the player's own words.
const game = 'Lantern Hollow';

describe('the parts of a message', () => {
  it.each<[string, string[]]>([
    // Short follow-ups.
    ['How do I unlock this? Prerequisites? Rewards?', ['How do I unlock this', 'Prerequisites: unlock this', 'Rewards: unlock this']],
    ['How do I unlock the Frost Gate? Prerequisites? Rewards?', ['How do I unlock the Frost Gate', 'Prerequisites: Frost Gate', 'Rewards: Frost Gate']],
    ['how do i unlock the frost gate? prerequisites? rewards?', ['how do i unlock the frost gate', 'prerequisites: the frost gate', 'rewards: the frost gate']],
    ['How much does the frost ring cost? Weight?', ['How much does the frost ring cost', 'Weight: the frost ring']],
    ['How do I get from the mill to the pier? Cost?', ['How do I get from the mill to the pier', 'Cost: get from the mill to the pier']],
    ['Tide Flask. Damage? Range? Where to get it?', ['Damage: Tide Flask', 'Range: Tide Flask', 'Where to get it: Tide Flask']],
    ['Is the Lance good? Why?', ['Is the Lance good', 'Why: is the Lance good']],
    ['Where can I download the map editor? Is it free?', ['Where can I download the map editor', 'Is it free: the map editor']],
    ['How do I level the mage? Gear? Research?', ['How do I level the mage', 'Gear: the mage', 'Research: the mage']],
    // Instructions.
    ['What does the Tide Flask do? Include its cost.', ['What does the Tide Flask do', 'Include its cost: Tide Flask']],
    ['Where is the Frost Gate? Also list the rewards.', ['Where is the Frost Gate', 'list the rewards']],
    ['How do I repair the bridge? Also tell me how to open the gate.', ['How do I repair the bridge', 'how to open the gate']],
    ['How do I finish the Tide Hall? Cite the guide and include its restrictions.', ['How do I finish the Tide Hall', 'include its restrictions: Tide Hall']],
    // The same question about something else.
    ['How do I beat the Marsh Hound? And on hard mode?', ['How do I beat the Marsh Hound', 'on hard mode: how do I beat the Marsh Hound']],
    ['How do I beat the Marsh Hound? The same for hard mode.', ['How do I beat the Marsh Hound', 'The same for hard mode: how do I beat the Marsh Hound']],
    ['What does the Ember Ring do? And the Frost Ring?', ['What does the Ember Ring do', 'What does the Frost Ring do']],
    ['How do I get the golden hoe? And the golden watering can?', ['How do I get the golden hoe', 'How do I get the golden watering can']],
    ['How do I unlock the Frost Gate? Rewards of the Frost Gate?', ['How do I unlock the Frost Gate', 'Rewards of the Frost Gate']],
    ['Should I use the Lance or the Bow? Give tradeoffs and recommend one.', ['Should I use the Lance or the Bow', 'Give tradeoffs and recommend one: use the Lance or the Bow']],
    // A pronoun, with what stands before it.
    ['I am stuck at the Tide Queen. How do I dodge her lantern sweep?', ['How do I dodge her lantern sweep: Tide Queen']],
    ['How do I get to the pier? What can I buy there?', ['How do I get to the pier', 'What can I buy there: the pier']],
    ['I want to skip the mill. Is that possible?', ['Is that possible: I want to skip the mill']],
    ['Where is the Ember Charm? What does it do and how many endings are there?', ['Where is the Ember Charm', 'What does it do: Ember Charm', 'how many endings are there']],
    // Several questions in one sentence. The first one names the thing for the others.
    ['How do I start the Night Ventures, what types of activities are involved, and what can I earn by completing them?',
      ['How do I start the Night Ventures', 'what types of activities are involved', 'what can I earn by completing them']],
    ['Best bow for the lich, and where do I find it?', ['Best bow for the lich', 'where do I find it']],
    // An opening limits its question. The game itself is known.
    ['On hard mode, how much health does the lich have?', ['On hard mode, how much health does the lich have']],
    ['If I have the brass key, where do I go?', ['If I have the brass key, where do I go']],
    ['In the second phase, how do I dodge the sweep, and what does she drop?', ['In the second phase, how do I dodge the sweep', 'what does she drop']],
    ['How do I beat the lich? On hard mode, how much health does it have?', ['How do I beat the lich', 'On hard mode, how much health does it have: the lich']],
    ['In Lantern Hollow, how do I open the gate?', ['how do I open the gate']],
    ['In Lantern Hollow on hard mode, how do I open the gate?', ['In Lantern Hollow on hard mode, how do I open the gate']],
    // An indirect question.
    ["I'd like to know whether the sparrow can be tamed.", ['whether the sparrow can be tamed']],
    ["I can't figure out how to lower the drawbridge, please help.", ['how to lower the drawbridge']],
    ['Tell me what the charm costs and where it is.', ['what the charm costs', 'where it is']],
    // One guide for all of it.
    ['Find a guide explaining the Obelisk raid and how to start it. What are the prerequisites?', ['Find a guide explaining the Obelisk raid and how to start it', 'What are the prerequisites']],
    ['Find me a guide, explain how to start the raid, give me steps, and cite your sources.', ['explain how to start the raid']],
    // Loose spelling and punctuation.
    ['whats the red lantern good for and wheres the boat', ['whats the red lantern good for', 'wheres the boat']],
    ['how do i tame a lynx what does it eat and can it swim', ['how do i tame a lynx', 'what does it eat', 'can it swim']],
    ['can you tell me how do i open the gate', ['how do i open the gate']],
    ['Where is mailbox no. 7? What is the min. speed for the jump?', ['Where is mailbox no. 7', 'What is the min. speed for the jump']],
    ['Show me the way out of the Sunken Library. Point out the traps.', ['the way out of the Sunken Library', 'Point out the traps']],
    ['Does the seaweed help, or is it a myth?', ['Does the seaweed help, or is it a myth']],
    // A list below a heading.
    ['Questions about the Obelisk raid:\n- group size\n- lockout\n- voice chat needed?', ['group size: Obelisk', 'lockout: Obelisk', 'voice chat needed: Obelisk']],
    ['I need:\n- location\n- price', ['location', 'price']],
    ['Inventory:\n- brass key\n- lamp\n\nWhere do I go next?', ['Where do I go next']]
  ])('are read from "%s"', (prompt, parts) => {
    expect(gamingQuestionParts(prompt, game)).toEqual(parts);
  });

  it.each<[string, string[]]>([
    ['I have the lamp but no key, where do I go?', ['where do I go']],
    ['My lamp is empty, where can I refill it?', ['where can I refill it: my lamp']],
    ['I finished the mill. I play on a tablet. Where is the brass key?', ['Where is the brass key']],
    ["I can't open the gate and is there another way?", ['is there another way']],
    ['I have the lamp, tell me where the key is', ['where the key is']],
    // Many players write no question mark.
    ['i have the lamp, how do i light it up here', ['how do i light it up here: the lamp']], ['we wiped again, what does the red circle do', ['what does the red circle do']], ['got the ember ring, can i wear it with the frost ring', ['can i wear it with the frost ring']],
    ['When I was there the gate was closed. How do I open the gate?', ['How do I open the gate']], ['That is how I did it last time. Is there a faster way?', ['Is there a faster way']], ['Beat the hag, did it with fire. What comes next?', ['What comes next']], ['I know where is the boss, but he is too strong. How do I get armor?', ['How do I get armor']],
    ['I have the Ember Ring, which is great.', ['I have the Ember Ring, which is great']], ['The smith said how strong the wolf is.', ['The smith said how strong the wolf is']],
    ['How do I open the gate? Short answer please. Thanks in advance!', ['How do I open the gate']],
    ['How do I open the gate? No spoilers. Answer in two sentences.', ['How do I open the gate']],
    ['How do I open the gate? Can you keep it short? Any tips?', ['How do I open the gate']],
    ['Hey guys, quick question, how do I open the gate?', ['how do I open the gate']],
    ['How do I open the gate? Cite the guide.', ['How do I open the gate']]
  ])('hold nothing that only tells of the player or the answer, as in "%s"', (prompt, parts) => {
    expect(gamingQuestionParts(prompt, game)).toEqual(parts);
  });

  it.each([
    ['What does the Ember Charm do and how many endings are there?', 'how many endings are there'],
    ['What does the Ember Charm do? How many endings are there?', 'How many endings are there'],
    ['What does the Ember Charm do? Is it true that you can swim?', 'Is it true that you can swim'],
    ['What does the Ember Charm do? What happens in chapter one?', 'What happens in chapter one'],
    ['What does the Ember Charm do? Is there a fishing minigame?', 'Is there a fishing minigame']
  ])('do not hand the thing of one question to another: "%s"', (prompt, second) => {
    expect(gamingQuestionParts(prompt, game)).toEqual(['What does the Ember Charm do', second]);
  });

  it('are the whole message where it asks nothing that can be recognised', () => {
    expect(gamingQuestionParts('Wo steht die Lampe und was kostet sie?', game)).toEqual(['Wo steht die Lampe und was kostet sie']);
    expect(gamingQuestionParts('I have the lamp but no key.', game)).toEqual(['I have the lamp but no key']);
    expect(gamingQuestionParts('Any tips?', game)).toEqual(['Any tips']);
  });

  it.each([
    'How do I unlock the Frost Gate? Prerequisites? Rewards?', 'What does the Ember Charm do and how many endings are there?',
    'On hard mode, how much health does the Lich have?', 'I have the Lamp but no Key, where do I go?', 'What does the Tide Flask do? Include its cost.',
    'Wie öffne ich das Tor? Voraussetzungen? Belohnungen?', 'Wo finde ich den Schlüssel, und welche Belohnung gibt es?', 'Was macht die Glutkette und wie viele Enden gibt es?'
  ])('do not depend on capital letters: "%s"', prompt => {
    const own = (part: string) => part.split(': ')[0].toLowerCase();
    expect(gamingQuestionParts(prompt.toLowerCase(), game).map(own)).toEqual(gamingQuestionParts(prompt, game).map(own));
  });

  it('are at most eight, and none of more requests is dropped', () => {
    const asked = ['players', 'roles', 'gear', 'bosses', 'loot', 'length', 'lockout', 'food', 'route', 'reward'];
    const parts = gamingQuestionParts('What do I need for the Vigil raid? ' + asked.map(word => word + '?').join(' '), game);
    expect(parts).toHaveLength(8);
    for (const word of asked) expect(parts.join('\n')).toContain(word);
    expect(parts.every(part => part.length <= 160)).toBe(true);
    const long = Array.from({ length: 20 }, (_, index) => `Where is the ${'very '.repeat(12)}old lamp number ${index + 1}?`).join(' ');
    expect(gamingQuestionParts(long, game)).toHaveLength(8);
    expect(gamingQuestionParts(long, game).every(part => part.length <= 160)).toBe(true);
  });

  it('keep the asked word and a readable name for the check of the answer', () => {
    const read = (prompt: string) => readGamingAskedParts(gamingQuestionParts(prompt, game), game).map(({ names, asked }) => ({ names, asked }));
    expect(read('How do I unlock the Frost Gate? Prerequisites? Rewards?')).toEqual([
      { names: ['frost gate'], asked: ['unlock'] }, { names: ['frost gate'], asked: ['prerequisites'] }, { names: ['frost gate'], asked: ['rewards'] }]);
    expect(read('What does the Tide Flask do? Include its cost.')[1]).toMatchObject({ names: ['tide flask'], asked: expect.arrayContaining(['cost']) });
  });
});

describe('the sentences of a message', () => {
  it.each([
    ['How do I open the gate?', 'asks'], ['Rewards?', 'asks'], ['Tell me where the key is.', 'asks'], ['Is it free?', 'asks'],
    ['Include its cost.', 'adds'], ['Also the materials.', 'adds'],
    ['I keep dying.', 'tells'], ['My flask is empty.', 'tells'], ['Finished the mill yesterday.', 'tells'], ['Do not mention the ending.', 'tells'],
    ['Thanks a lot!', 'manner'], ['Short answer please.', 'manner'], ['No spoilers.', 'manner'], ['Could you keep it brief?', 'manner'], ['Use bullet points.', 'manner']
  ])('tell what is asked: "%s" %s', (sentence, kind) => {
    expect(readGamingRequest('What does the Tide Flask do? ' + sentence).at(-1)).toEqual({ text: sentence, kind });
  });

  it('do not divide a quoted title, a pasted plan or an abbreviation', () => {
    expect(readGamingRequest('Where is "Who rings? The bell!" sung?')).toHaveLength(1);
    expect(readGamingRequest('How do I reach St. Orla in the north?')).toHaveLength(1);
    const plan = readGamingRequest('What is wrong with my plan?\nMy plan so far:\n- ring the bell\n- open the gate\n\nWhere is the key?');
    expect(plan.map(({ kind }) => kind)).toEqual(['asks', 'tells', 'tells', 'tells', 'asks']);
  });
});

describe('the requirements of a message', () => {
  const requirements = (prompt: string) => buildGamingRequestRequirements({ game, mode: 'guide', prompt }).map(({ terms, procedure, relation }) => ({ terms, ...(procedure ? { procedure } : {}), ...(relation ? { relation } : {}) }));

  it('hold each follow-up apart', () => {
    expect(requirements('How do I unlock the Frost Gate? Prerequisites? Rewards?')).toEqual([
      { terms: ['unlock', 'frost', 'gate'] }, { terms: ['frost', 'gate'], procedure: 'prerequisite' }, { terms: ['rewards'] }]);
    expect(requirements('What does the Tide Flask do? Cost?')).toEqual([{ terms: ['tide', 'flask'], relation: 'function' }, { terms: ['cost'] }]);
    expect(requirements('What does the Tide Flask do? Include its cost.')).toEqual([{ terms: ['tide', 'flask'], relation: 'function' }, { terms: ['cost'] }]);
  });

  it('are the same with or without courtesy, a restriction and a statement', () => {
    const plain = requirements('What does the Tide Flask do?');
    for (const extra of [' Thanks!', ' No spoilers.', ' Avoid spoilers beyond this objective.', ' I finished the mill.', ' Tide Flask.'])
      expect(requirements('What does the Tide Flask do?' + extra)).toEqual(plain);
  });
});

// A short request is a request. Each of these was dropped once.
describe('a request without a word of the game', () => {
  it.each<[string, string[]]>([
    ['How do I grow melons? I plan to skip the mill. Is that ok?', ['How do I grow melons', 'Is that ok: I plan to skip the mill']],
    ['planning to plant melons. how long do they take. also do crows eat them', ['how long do they take: planning to plant melons', 'do crows eat them: planning to plant melons']],
    ['My flask is empty since the pier. why.', ['why: my flask is empty since the pier']], ['How do I open the crypt? Remind me what the bell does.', ['How do I open the crypt', 'Remind me what the bell does']],
    ["I'd love to see the Bone Orchard. Point me there.", ['Point me there: Bone Orchard']]
  ])('stays: %s', (prompt, parts) => { expect(gamingQuestionParts(prompt).map(part => part.toLowerCase())).toEqual(parts.map(part => part.toLowerCase())); });
});
