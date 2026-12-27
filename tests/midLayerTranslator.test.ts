import { describe, expect, it } from '@jest/globals';

import { MidLayerTranslator } from '../src/services/midLayerTranslator.js';

const NAMES = 'My plant is named Fern. Suggest two short names for its watering reminder.';
const REMINDER = "Use the second suggestion in a one-sentence reminder, and include my plant's name.";

/** Select the intent as the pipeline does for an answer without its own code presentation. */
function shape(userMessage: string, answer: string): string {
  const intent = MidLayerTranslator.detectIntentFromUserMessage(userMessage);
  return MidLayerTranslator.translate({ raw: answer }, intent === 'code' ? 'default' : intent);
}

describe('mid layer shaping keeps the whole answer', () => {
  it.each([
    ['a list and a closing offer', NAMES, '1. Fern Sip\n2. Leaf Drink\n\nWant me to write the reminder text too?'],
    ['an introduction before a list', NAMES, 'Two short names:\n\n1. **Fern Time**\n2. **Sip & Grow**'],
    ['bullets between two paragraphs', NAMES, 'Two ideas:\n\n- Fern Sip\n- Leaf Drink\n\nBoth fit on a phone.'],
    ['separate paragraphs', 'Write two short paragraphs.', 'Ferns are old plants.\n\nThey like shade.'],
    ['headings', 'Suggest a care plan.', '## Water\n\nTwice a week.\n\n## Light\n\nKeep it in the shade.'],
    ['a Markdown line break', 'Write a two-line greeting card.', 'Roses are red,  \nFerns stay green.']
  ])('keeps %s apart', (_name, userMessage, answer) => {
    expect(shape(userMessage, answer).replace(/ +$/gmu, '')).toBe(answer.replace(/ +$/gmu, ''));
  });

  it('still closes the gap that a removed phrase leaves inside a line', () => {
    expect(shape('Is it time?', 'Yes, certainly, it is time.\n\nWater   Fern now.'))
      .toBe("Yes, it's time.\n\nWater Fern now.");
  });

  it('keeps every paragraph of a long factual answer', () => {
    const answer = 'A fern is a plant without flowers or seeds that reproduces with spores. It has roots, stems and '
      + 'large divided leaves called fronds, and most species like shade.\n\nIndoors, a fern needs moist soil and '
      + 'soft water.\n\nIt can live for many years.';
    expect(answer.length).toBeGreaterThan(200);
    expect(MidLayerTranslator.detectIntentFromUserMessage('What is a fern?')).toBe('fact');
    expect(shape('What is a fern?', answer)).toBe(answer);
  });

  it.each([
    ['Hi! My plant is named Fern. Suggest two short names for its watering reminder.'],
    ['Hey, how should I water my fern?'],
    ['Good morning. Give me four short tips for my fern.']
  ])('answers a request after a greeting in full: %s', userMessage => {
    const answer = 'Water it twice a week. Use soft water. Keep the soil moist. Avoid direct sun.';
    expect(shape(userMessage, answer)).toBe(answer);
  });

  it.each(['Hi!', 'hello', 'Hey there', 'Good morning, Arcanos!', "What's up?"])(
    'keeps the reply to a bare greeting short: %s', userMessage => {
      expect(shape(userMessage, 'Hello! Nice to see you. I can help with plans. I can also take notes. Ask me anything.'))
        .toBe('Hello! Nice to see you.');
    });
});

describe('mid layer leads', () => {
  it.each([
    ['Here is your one-sentence reminder: Leaf Drink, time to water Fern.', 'Leaf Drink, time to water Fern.'],
    ['Here is the plan - water Fern twice a week.', 'Water Fern twice a week.'],
    ['Here is my suggestion—Leaf Drink.', 'Leaf Drink.'],
    ['Understood. Here is the 10:30 reminder: water Fern.', 'Water Fern.'],
    ['Understood, Fern is your plant.', 'Fern is your plant.'],
    ['Based on the supplied numbers: the total is 42.', 'The total is 42.']
  ])('removes a lead without content: %s', (answer, expected) => {
    expect(shape(REMINDER, answer)).toBe(expected);
  });

  it.each([
    ['Certainly! Here are two short names:\n\n1. Fern Sip\n2. Leaf Drink', 'Here are two short names:\n\n1. Fern Sip\n2. Leaf Drink'],
    ['Certainly, both names are short.', 'Both names are short.'],
    ['As an AI, I can suggest Leaf Drink.', 'I can suggest Leaf Drink.'],
    ['Fern will certainly like it.', 'Fern will like it.'],
    ['Certainly!\n\n1. Fern Sip\n2. Leaf Drink', '1. Fern Sip\n2. Leaf Drink'],
    ['Certainly!', 'Certainly!'],
    ['Yes, certainly! Water Fern today.', 'Yes, certainly! Water Fern today.'],
    ['Yes, certainly.', 'Yes, certainly.']
  ])('leaves no stray punctuation of a filler: %s', (answer, expected) => {
    expect(shape(NAMES, answer)).toBe(expected);
  });

  it.each([
    'Here is your Leaf Drink reminder: time to water Fern.',
    'Here is your reminder, Leaf Drink: time to water Fern.',
    'Here is your reminder. Leaf Drink: time to water Fern.',
    'Here is your “leaf drink” reminder: time to water Fern.',
    'Based on that, I would choose Leaf Drink: short and friendly.',
    'Based on its size, water Fern twice a week: once on Monday and once on Friday.',
    'Understood.'
  ])('keeps a lead that carries a name or a part of the answer: %s', answer => {
    expect(shape(REMINDER, answer)).toBe(answer);
  });
});
