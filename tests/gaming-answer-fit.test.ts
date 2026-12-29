import { describe, expect, it } from '@jest/globals';
import { gamingPassagesThatAnswer, readGamingAskedParts, type GamingPartReading, type GamingPassageView } from '../src/shared/gaming/gamingAnswerFit.js';
import { isGamingSeries, orderGamingSeries } from '../src/shared/gaming/gamingPageSeries.js';
import { gamingQuestionParts } from '../src/shared/gaming/gamingReadingQuestion.js';

// Every name and number here is invented. A passage is what the final stage chose for the question. A reading is what the
// reasoning stage quoted from the same pages before: by default the whole passage, as the answer to everything asked.
const GAME = 'Lanternfall';
interface Page { title?: string; heading?: string; text: string; rest?: string }
const view = ({ title = '', heading = '', text, rest = '' }: Page): GamingPassageView => ({ title, heading, text, page: [title, heading, text, rest].join('\n') });
const fully = (...quotes: string[]): GamingPartReading => ({ quotes, answered: 'fully' });
function accepted(questions: string[], passages: Page[], readings: Array<GamingPartReading | undefined>, game = GAME): string[][] {
  return gamingPassagesThatAnswer(readGamingAskedParts(questions, game), readings, questions.map(() => passages), view, game).map(list => list.map(({ text }) => text));
}
const answers = (question: string, passage: Page, reading: GamingPartReading = fully(passage.text), game = GAME) => accepted([question], [passage], [reading], game)[0].length > 0;

describe('a passage that both stages take for the answer', () => {
  it.each<[string, Page]>([
    ['How do I do a mirror parry in Lanternfall?', { text: 'For a mirror parry, raise your shield and press the light attack button.' }],
    ['How do I craft the Frost Lantern?', { title: 'Frost Lantern', text: 'The Frost Lantern is crafted from 2 Glass and 1 Ice Core at the workbench.' }],
    ['How do I craft the Frost Lantern?', { title: 'Recipes', text: '- Frost Lantern: 2 Glass, 1 Ice Core' }],
    ['How do I get the Reed Shield?', { title: 'Reed Shield', text: 'The Reed Shield is sold at the harbor shop for 40 shells.' }],
    ['How do I free Minna?', { title: 'Minna', text: 'In Act Two, free her from the prison in the Moon Tower.' }],
    ['How do I start the quest of the bell?', { title: 'The bell', text: 'After the mayor has left, climb the tower behind the inn.' }],
    ['Where can I find the Moon Blade?', { title: 'Moon Blade', text: 'Dropped by the Drowned Captain.' }],
    ['Where can I buy the Reed Shield?', { title: 'Reed Shield', text: 'Old Berta sells it at the pier.' }],
    ['When does the travelling cart appear?', { text: 'The travelling cart appears on Fridays and Sundays.' }],
    ['How often does the caravan come?', { title: 'Caravan', text: 'The caravan comes on Mondays and Fridays.' }],
    ['How many hearts do I need for the Reed Sword?', { title: 'Reed Sword', text: 'Mira needs thirteen hearts to pull the Reed Sword.' }],
    ['How long does the ward hold?', { title: 'Ward', text: 'Duration: 10s' }],
    ['How long does the ward hold?', { title: 'Ward', text: 'Duration: 0:30' }],
    ['How much does the Night Ferry cost?', { title: 'Night Ferry', text: 'It is free for everyone who carries a lamp.' }],
    ['How many furnaces do I need for a rich vein with a mk2 drill?', { title: 'Ratios', text: 'A Drill Mk.2 on a rich vein feeds 4 furnaces.' }],
    ['What is the best start in Lanternfall?', { title: 'Opening', text: 'Scout, slinger, settler is the standard start.' }],
    ['what happens if i side with the smugglers', { title: 'Raid the pier', text: 'Helping Orla attack the pier drives the fishers away.' }]
  ])('is accepted, whatever words it uses: %s', (question, passage) => {
    expect(answers(question, passage)).toBe(true);
    // An honest reader that finds no answer decides against it, whatever it quotes.
    expect(answers(question, passage, { quotes: [passage.text], answered: 'not_stated' })).toBe(false);
  });

  it('can be quoted in pieces, in part, and without its marks', () => {
    const passage = { title: 'Warden', text: 'Stay close to his left side [2] and punish the long wind-up. Keep your **spirits** for the second phase.' };
    for (const quote of ['punish the long wind-up', 'Stay close to his left side and punish the long wind-up.', 'Stay close to his left side … Keep your spirits for the second phase.', '“Keep your spirits for the second phase”'])
      expect(answers('How do I beat the Warden?', passage, fully(quote))).toBe(true);
  });

  it('is not needed for every other chosen passage about the same thing', () => {
    const passages = [{ title: 'Stone Boat', text: 'The Stone Boat costs 900 gold.' }, { title: 'Stone Boat', text: 'In a storm every price is doubled.' }];
    expect(accepted(['How much is the Stone Boat?'], passages, [fully('The Stone Boat costs 900 gold.')])[0]).toHaveLength(2);
  });
});

describe('a passage that does not hold what the reasoning stage quoted', () => {
  it.each<[string, string, Page, string]>([
    ['an invented answer', 'How do I start the taxi missions?', { heading: 'Taxi missions', text: 'Taxi missions pay by distance.' }, 'Call the dispatcher at night.'],
    ['a fact moved to the asked thing', 'How much is the Iron Kettle?', { title: 'Pier market', text: 'The Copper Kettle costs 120 coins.' }, 'The Iron Kettle costs 120 coins.'],
    ['another number', 'How much is the Iron Kettle?', { title: 'Iron Kettle', text: 'The Iron Kettle costs 120 coins.' }, 'The Iron Kettle costs 340 coins.'],
    ['words of another page', 'What does the Tide Flask do?', { title: 'Tide Flask', text: 'The Tide Flask is sold by Orla.' }, 'The Tide Flask restores 40 health when you drink it.'],
    ['too little to tell a passage by', 'What does the Tide Flask do?', { title: 'Tide Flask', text: 'The Tide Flask is sold by Orla.' }, 'Flask'],
    ['nothing', 'What does the Tide Flask do?', { title: 'Tide Flask', text: 'The Tide Flask is sold by Orla.' }, '…']
  ])('is no answer: %s', (_what, question, passage, quote) => {
    expect(answers(question, passage, fully(quote))).toBe(false);
  });

  it('is none either where nobody read it', () => {
    expect(accepted(['What does the Tide Flask do?'], [{ text: 'The Tide Flask restores 40 health.' }], [undefined])[0]).toEqual([]);
    expect(answers('What does the Tide Flask do?', { text: 'The Tide Flask restores 40 health.' }, fully())).toBe(false);
  });
});

describe('a passage that cannot be the answer, although both stages take it for one', () => {
  it.each<[string, string, Page]>([
    ['a sibling', 'How do I start the taxi missions?', { title: 'Side jobs', heading: 'Vigilante missions', text: 'Use the police computer after midnight.' }],
    ['a sibling in small letters', 'how much is the iron kettle', { title: 'Pier market', text: '- Item: Copper Kettle; Price: 120 coins' }],
    ['a sibling on the page of the asked thing', 'How much is the Stone Boat?', { title: 'Stone Boat', text: 'The Reed Boat costs 40 gold.' }],
    ['a sibling in a heading', 'When does the Otter Door open?', { title: 'Doors of the marsh', heading: 'Heron Door', text: 'It opens at low tide.', rest: 'Otter Door' }],
    ['the amount of another thing', 'How much damage does the Halberd do?', { title: 'Halberd', text: 'The Long Glaive does 62 damage.' }],
    ['a page about something else', 'What gifts does Minna love?', { title: 'Orla', text: 'Orla loves coconuts and pink cake.' }],
    // The place of a lesson is no instruction.
    ['a place instead of a way', 'How do I do a mirror parry in Lanternfall?', { text: 'A monk in the second hall of the Quiet Cloister talks about the mirror parry. The hall is guarded by two acolytes.' }],
    ['a place instead of a way, with the name of the asked one', 'How do I beat Margrit?', { title: 'Margrit', text: 'Margrit waits at the end of the bridge.' }],
    ['no amount', 'How many endings does the game have?', { title: 'Endings', text: 'Every ending can be watched again in the gallery.'.replace('Every', 'An') }],
    ['no duration', 'How long does the great hall take?', { title: 'Great hall', text: 'The great hall costs 500 stone.' }]
  ])('is refused: %s', (_what, question, passage) => {
    expect(answers(question, passage)).toBe(false);
  });

  it('does not come back beside a passage that answers', () => {
    const passages = [{ title: 'Boats', text: 'The Stone Boat costs 900 gold.' }, { title: 'Boats', text: 'The Reed Boat costs 40 gold.' }];
    expect(accepted(['How much is the Stone Boat?'], passages, [fully('The Stone Boat costs 900 gold.')])[0]).toEqual(['The Stone Boat costs 900 gold.']);
  });

  // The other direction, the other half of a condition or another quantity: words cannot show that. It is for the models to judge.
  it('is not noticed where only its meaning is wrong', () => {
    expect(answers('What beats the Paladin?', { title: 'Paladin', text: 'Paladins beat archers and siege weapons.' })).toBe(true);
  });
});

describe('several parts of one question', () => {
  const boat = { title: 'Stone Boat', text: 'Ferryman Ulric sells the Stone Boat for 900 gold.' };

  it('can be answered by one sentence', () => {
    expect(accepted(['Who sells the Stone Boat', 'how much does it cost'], [boat], [fully(boat.text), fully(boat.text)])).toEqual([[boat.text], [boat.text]]);
  });

  // Both stages take the one sentence for each part. Which of the parts does it answer?
  it.each<[string, string, string, boolean[]]>([
    ['Where do I find the Tide Flask and how much is it?', 'Tide Flask', 'The Tide Flask is sold at the pier for 40 shells.', [true, true]], ['Where do I find the Tide Flask and how much is it?', 'Tide Flask', 'The Tide Flask is sold at the pier.', [true, false]],
    ['Where is the third seal, and why is the door red?', 'Seals', 'The third seal lies under the altar, and the door is red because a fire spirit guards it.', [true, true]], ['Where is the third seal, and why is the door red?', 'Seals', 'The third seal opens the door.', [false, false]],
    ['When does the night market open and what can I trade there?', 'Night market', 'The night market opens after midnight, and you can trade shells there.', [true, true]], ['When does the night market open and what can I trade there?', 'Night market', 'The night market opens after midnight.', [true, false]],
    ['If I pick the Oak Bow, how much damage does it do and how fast is it?', 'Oak Bow', 'The Oak Bow deals 25 damage and reloads in 2 seconds.', [true, true]], ['Before I make another trip, what goes into the pressure gauge, and what is the number of every part?', 'Recipes', 'A pressure gauge requires one glass dial and three copper coils.', [true, true]],
    ['How do I tame a marsh elk and why does it run away?', 'Marsh elk', 'Offer a marsh elk blue moss, because it runs from red moss.', [true, true]], ['How do I drain the stair and where is the lamp?', 'Tower', 'Take these things to the tower.', [false, false]],
    ['For the sail kit, can you tell me each ingredient and how many to pack?', 'Sail kit', 'Making a sail kit requires two spools of thread and one patch.', [true, true]], ['Which materials do I need for the raft and how many?', 'Raft', 'The raft carries you past the eels.', [false, false]],
    ['What do I need to make bread and how much?', 'Bread', 'Bread: 2 wheat, 1 water.', [true, true]], ['When does the Gull Door open and who opens it?', 'Gull Door', 'Captain Orla opens the door at dawn.', [true, true]],
    ['When can I pull the Marsh Gate lever, and do I need a token?', 'Marsh Gate', 'Insert a token, and only pull the lever after the lamp turns green.', [true, true]], ['When does the Gull Door open and who guards it?', 'Gull Door', 'Captain Orla rests at night.', [false, false]]
  ])('can be answered by one sentence or not: %s “%s: %s”', (question, title, text, expected) => {
    const parts = gamingQuestionParts(question, GAME);
    expect(accepted(parts, [{ title, text }], parts.map(() => fully(text))).map(list => list.length > 0)).toEqual(expected);
  });

  it('are not all answered by a sentence that a careless reader quotes for each', () => {
    const door = { title: 'Doors', heading: 'Heron Door', text: 'The door opens at low tide.' };
    expect(accepted(['When does the Heron Door open', 'who built it'], [door], [fully(door.text), fully(door.text)])).toEqual([[door.text], []]);
    expect(accepted(['When does the Heron Door open', 'what is behind it'], [door], [fully(door.text), fully(door.text)])).toEqual([[door.text], []]);
    const seeds = { title: 'Basics', text: 'Sites of Rest restore your health.' };
    expect(accepted(['How do Sites of Rest work', 'how do Golden Pips work'], [seeds], [fully(seeds.text), fully(seeds.text)])).toEqual([[seeds.text], []]);
    const hall = { title: 'Sunken Hall', text: 'The Sunken Hall has three mirrors. Turn the left mirror twice.' };
    expect(accepted(['How do I solve the mirrors', 'what is the last thing to do in the Sunken Hall'], [hall], [fully(hall.text), fully(hall.text)])[1]).toEqual([]);
    // The second press has nothing to do with eight seconds.
    const step = { title: 'Shadow Step', text: 'Shadow Step makes you faster for 8 seconds.' };
    expect(accepted(['What does Shadow Step do', 'what does the second press do'], [step], [fully(step.text), fully(step.text)])).toEqual([[step.text], []]);
  });

  it('only share a thing where a part refers to it', () => {
    const names = (...parts: string[]) => readGamingAskedParts(parts, GAME).map(part => part.names);
    expect(names('When does the Heron Door open', 'what will it cost me')).toEqual([['heron door'], ['heron door']]);
    expect(names('What does the Ember Charm do', 'how many endings are there')).toEqual([['ember charm'], []]);
    expect(names('What does the Ember Charm do', 'is there a hard mode')).toEqual([['ember charm'], []]);
    expect(names('Where is the Quiet Cloister', 'what do I find there')).toEqual([['quiet cloister'], ['quiet cloister']]);
  });
});

describe('the name of the game', () => {
  it.each([['How can I get a shield in the first area of Ocean of Lanterns?', 'The Saga of Mira: Ocean of Lanterns'], ['How do I get a mount in FFXIV?', 'Final Fantasy XIV'], ['How do I bind a jump in CS2?', 'Counter-Strike 2'], ['What is the best start in Civ 6?', 'Civilization VI'],
    ['Where are the shrines in BotW?', 'The Legend of Zelda: Breath of the Wild']
  ])('is no thing that a passage has to name, also where a player shortens it: %s', (question, game) => {
    expect(readGamingAskedParts([question], game)[0].names).toEqual([]);
  });
});

describe('the order of pages', () => {
  const order = (...titles: string[]) => orderGamingSeries(titles, title => title);
  it('is that of the series where the titles give one', () => {
    expect(order('Mill Walkthrough, Part 2', 'Mill Walkthrough, Part 1')).toEqual(['Mill Walkthrough, Part 1', 'Mill Walkthrough, Part 2']);
    expect(order('Mill: Chapter III', 'Fishing', 'Mill: Chapter I', 'Mill: Chapter II')).toEqual(['Mill: Chapter I', 'Fishing', 'Mill: Chapter II', 'Mill: Chapter III']);
    expect(order('Mill: Chapter XXI', 'Mill: Chapter IX', 'Mill: Chapter XIV')).toEqual(['Mill: Chapter IX', 'Mill: Chapter XIV', 'Mill: Chapter XXI']);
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
