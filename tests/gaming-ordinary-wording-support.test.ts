import { describe, expect, it } from '@jest/globals';
import { buildGamingRequestRequirements, gamingAttributableClaimText, gamingRequirementSupported } from '../src/shared/gaming/gamingRetrievalPolicy.js';

// Two supported frozen v6 holdouts were withheld at coverage: the filler word
// "actually" became a required term, an effect stated with "closes" or behind a
// gerund ("Raising the storm flag ...") was not read as what the flag does, and
// an instruction whose verb is followed by a count ("bring two fuel drums") was
// dropped as unattributable. Each accepted form is paired with its negatives.
const game = 'Brackwater Signal';
const requirements = (prompt: string) => buildGamingRequestRequirements({ game, prompt, mode: 'guide' });

describe('filler words in a question', () => {
  it.each(['actually', 'really'])('does not require "%s" in the source', filler => {
    expect(requirements(`What does the storm flag ${filler} do in Brackwater Signal?`))
      .toEqual(requirements('What does the storm flag do in Brackwater Signal?'));
  });

  it('still requires every content word of the question', () => {
    expect(requirements('What does the storm flag actually do in Brackwater Signal?')[0].terms).toEqual(['storm', 'flag']);
  });
});

describe('what a named object does', () => {
  const [effect] = requirements('What does the storm flag do in Brackwater Signal?');

  it.each([
    'The storm flag closes the outer docks.',
    'Raising the storm flag closes the outer docks and doubles ferry fares until the weather clears.',
    'Lowering the storm flag opens the outer docks again.'
  ])('reads a stated effect: %s', sentence => {
    expect(effect.relation).toBe('function');
    expect(gamingRequirementSupported(sentence, effect)).toBe(true);
  });

  it.each([
    'The storm flag sits on the pier mast.',
    'During the storm flag ceremony, the harbor master closes the outer docks.',
    'Regarding the storm flag, the outer docks close at dusk.',
    'Raising the harbor bell closes the outer docks.',
    'The storm flag might close the outer docks.',
    'Does the storm flag close the outer docks?'
  ])('does not read a location, another subject or an uncertain claim as the effect: %s', sentence => {
    expect(gamingRequirementSupported(sentence, effect)).toBe(false);
  });
});

describe('an instruction whose object is counted', () => {
  const [refuel] = requirements('In Brackwater Signal, how do I refuel the ferry and how do I calibrate the tide gauge?');

  it('keeps the counted instruction as source gameplay and supports the requested step', () => {
    const text = 'In the game Brackwater Signal, the ferry stops running when its tank is empty. To refuel the ferry, bring two fuel drums to the pier pump and hold the lever.';
    const claims = gamingAttributableClaimText(text, game, { title: 'Brackwater Signal ferry fuel guide' });
    expect(claims).toContain('To refuel the ferry, bring two fuel drums to the pier pump and hold the lever.');
    expect(gamingRequirementSupported(claims, refuel, text, game)).toBe(true);
  });

  it.each([
    'The ferry guide lists two fuel drums.',
    'Two fuel drums sit beside the pier pump.'
  ])('does not turn a catalog description or a location into the step: %s', sentence => {
    expect(gamingRequirementSupported(gamingAttributableClaimText(sentence, game), refuel, sentence, game)).toBe(false);
  });

  it('does not read a number in a game title as a count', () => {
    expect(gamingAttributableClaimText('In the game Portal 2, Portal 2 offers a good copper shield build.', 'Portal 2')).toBe('');
  });
});
