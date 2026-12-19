import { describe, expect, test } from '@jest/globals';
import { buildGamingRequestRequirements, gamingNamedExecutionSpans } from '../src/shared/gaming/gamingRetrievalPolicy.js';

describe('selectable named execution passages', () => {
  const game = 'Amber Chasm';
  const [requirement] = buildGamingRequestRequirements({ game, prompt: 'How do I perform a moon sidestep?', mode: 'guide' });
  const prerequisite = 'Moon sidestep requires an equipped cape.';
  const instruction = 'To perform a moon sidestep, block a strike then immediately dodge left.';

  test('offers the whole recipe when a named prerequisite is independently recognizable', () => {
    const recipe = prerequisite + ' ' + instruction;
    expect(gamingNamedExecutionSpans(recipe, recipe, requirement, game)).toEqual([recipe]);
  });

  test('does not drop an ambiguous preceding action to offer an incomplete passage', () => {
    const original = 'Equip a cape. ' + instruction;
    expect(gamingNamedExecutionSpans(instruction, original, requirement, game)).toEqual([]);
  });

  test('does not attach a separately attributed location as a gameplay instruction', () => {
    const location = 'The moon sidestep tutorial is in Shade Valley.';
    expect(gamingNamedExecutionSpans(location, location, requirement, game)).toEqual([]);
  });

  test('keeps an affirmative trigger with the next action and timing condition', () => {
    const recipe = 'Dodge an incoming strike at the last moment to trigger a moon sidestep prompt. Then press the attack button while the prompt is visible.';
    expect(gamingNamedExecutionSpans(recipe, recipe, requirement, game)).toEqual([recipe]);
    const wrong = recipe.replace('moon sidestep', 'sun roll');
    expect(gamingNamedExecutionSpans(wrong, wrong, requirement, game)).toEqual([]);
  });
});
