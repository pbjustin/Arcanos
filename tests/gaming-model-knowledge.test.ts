import { describe, expect, it } from '@jest/globals';
import { enforceFinalStageHonesty, enforceFinalStageHonestyAndMinimalism } from '../src/core/logic/trinityHonesty.js';
import { checkGamingConversationalAnswerIntegrity, GAMING_MODEL_KNOWLEDGE_NOTICE, markGamingModelKnowledge } from '../src/services/gamingAnswerIntegrity.js';

describe('general game knowledge in a conversation', () => {
  it.each([
    ['a number', 'It costs 40 stamina.'],
    ['a number word', 'It kills you in three hits.'],
    ['a change', 'The last update made it weaker.'],
    ['a rule without exception', 'You can always go back to the pistol.'],
    ['a correction', 'No, the fiend dies when you do that.']
  ])('carries the notice in the text with %s', (_name, answer) => {
    expect(markGamingModelKnowledge(answer)).toBe(answer + '\n\nThis is general game knowledge. It was not checked against a source and may be outdated.');
  });

  it('says what ARCANOS does not know about the player where the text speaks of it', () => {
    // Not every invented statement about the player is found and withheld.
    const answer = 'You already have the lamp for the cellar.';
    expect(markGamingModelKnowledge(answer)).toBe(answer + '\n\n' + GAMING_MODEL_KNOWLEDGE_NOTICE);
  });

  it('stays a plain reply where nothing can be checked', () => {
    for (const answer of ['Try something new for an evening.', 'Use the side door. Do you have the key?', 'Go back once you have the lamp.']) expect(markGamingModelKnowledge(answer)).toBe(answer);
  });

  const player = { prompt: 'I play a Samurai in Elden Ring at level 40 and I am at the Church of Elleh. What should I do next?' };
  it.each([
    ['a victory', 'You already beat Margit, so head into the castle.'],
    ['property', 'Since you own Breezehome and 5000 gold, buy the alchemy lab.'],
    ['a statement', 'You said you are a sorcerer, so keep raising Intelligence.'],
    ['another level', 'Because you are level 80, go to the capital.']
  ])('cannot invent %s of the player', (_name, answer) => {
    expect(checkGamingConversationalAnswerIntegrity(answer, player)).toBe('PLAYER_STATE_NOT_STATED');
  });

  it.each([
    ['what the player said', 'Since you are at the Church of Elleh, talk to the merchant first.'],
    ['a condition', 'If you already own the Uchigatana, upgrade it.'],
    ['its own step', 'Take the Crank from the desk. Now that you have the Crank, lower the water.'],
    ['nothing in particular', 'You already have what you need for this.']
  ])('can refer to %s', (_name, answer) => {
    expect(checkGamingConversationalAnswerIntegrity(answer, player)).toBeUndefined();
  });
});

describe('game words that sound like an action of the service', () => {
  const reasoningHonesty = { responseMode: 'answer', achievableSubtasks: [], blockedSubtasks: [], userVisibleCaveats: [], evidenceTags: [] } as never;
  const capabilityFlags = { canBrowse: false, canVerifyProvidedData: false, canVerifyLiveData: false, canConfirmExternalState: false,
    canPersistData: false, canCallBackend: false } as never;
  const outputControls = { requestedVerbosity: 'normal', maxWords: null, answerMode: 'direct', debugPipeline: false, strictUserVisibleOutput: true,
    intentMode: 'EXECUTE_TASK' } as never;
  /** Both passes of the final stage, as an answer meets them. */
  const review = (text: string, gaming = true): string => {
    const first = enforceFinalStageHonesty(text, reasoningHonesty, capabilityFlags, 'EXECUTE_TASK', true, undefined, '', gaming);
    return enforceFinalStageHonestyAndMinimalism({ text: first.text, userPrompt: '', capabilityFlags, outputControls, reasoningHonesty,
      preservePresentation: true, ...(gaming ? { gamingClaimBlocks: first.blockedCategories } : {}) }).text;
  };

  it.each([
    'The July 2026 update lowered this to 50%.',
    'This cost was updated in patch 1.12.',
    'A stored charge adds damage.',
    'Do not do this before you have a saved game.',
    'Save it for the last phase of the fight.',
    'Your current status effect is poison.',
    'Use live bait to catch the eel.',
    'That number may be wrong after a recent update.'
  ])('keeps "%s"', text => {
    expect(review(text)).toBe(text);
  });

  it.each([
    'I saved your build.',
    'I updated your notes.',
    'ARCANOS has stored the answer in your profile.',
    'Your preferences have been saved.',
    'A saved copy of your build is ready.',
    'Every saved setting was reset.',
    'The current patch is 8.1.',
    'The servers are online right now.',
    'I am not sure, but the current patch is 8.1.',
    // These words stay as strict as they were.
    'Check that no wool is near the frame.',
    'I verified this today.'
  ])('still takes out "%s"', text => {
    expect(review(text)).not.toContain(text);
  });

  it('changes nothing outside Gaming', () => {
    expect(review('A stored charge adds damage.', false)).not.toContain('stored charge');
    expect(review('Use live bait to catch the eel.', false)).not.toContain('live bait');
  });
});
