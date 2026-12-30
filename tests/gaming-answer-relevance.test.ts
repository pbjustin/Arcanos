import { describe, expect, it } from '@jest/globals';
import { gamingPartsShown, gamingSaysMore, readGamingAskedParts, type GamingPassageView } from '../src/shared/gaming/gamingAnswerFit.js';
import { reviewGamingExcludedPages } from '../src/shared/gaming/gamingExcludedPages.js';
import type { GamingFactKind } from '../src/shared/gaming/gamingFactKinds.js';

// Both stages took a passage for the answer. Whether it is one needs more than that. The games are invented for this file.
const GAME = 'Lanternfall';
const shown = (question: string, quote: string, title: string, asks?: GamingFactKind, states: GamingFactKind | undefined = asks) => {
  const seen: GamingPassageView = { text: quote, heading: '', title, page: title + '\n' + quote };
  return gamingPartsShown(readGamingAskedParts([question], GAME), [{ quotes: [quote], answered: 'fully', ...(asks ? { asks } : {}) }], [states], [[seen]], passage => passage)[0];
};

describe('a passage about the asked thing', () => {
  it.each<[string, string, string, GamingFactKind, GamingFactKind]>([
    ['Where can I buy the Reed Shield?', 'The Reed Shield blocks 30% of the damage from the front.', 'Reed Shield', 'place', 'effect'],
    ['When does the Tide Gate open?', 'The Tide Gate weighs 400 stones.', 'Tide Gate', 'time', 'amount'],
    ['What does the Salt Horn cost?', 'The Salt Horn calls 2 wolves.', 'Salt Horn', 'price', 'effect'],
    ['Where can I buy the Reed Shield?', 'The Reed Shield is under review for balance.', 'Reed Shield', 'place', 'effect'], ['Where can I buy the Reed Shield?', 'Hold the Reed Shield in your left hand.', 'Reed Shield', 'place', 'way'],
    ['When does the Tide Gate unlock?', 'The Tide Gate shines when you touch it.', 'Tide Gate', 'time', 'effect'], ['Who sells the Moth Lamp?', 'The Moth Lamp burns for 9 minutes.', 'Moth Lamp', 'name', 'time']
  ])('is no answer because both stages chose it: %s', (question, quote, title, asks, states) => {
    expect(shown(question, quote, title, asks, states)).toBe(false);
    // Also where the final stage calls it what was asked.
    expect(shown(question, quote, title, asks, asks)).toBe(false);
  });

  it.each<[string, string, string, GamingFactKind]>([
    ['Where can I buy the Reed Shield?', 'Old Berta sells the Reed Shield at the pier.', 'Reed Shield', 'place'], ['Where do I find the Salt Horn?', 'The Salt Horn lies on the altar of the chapel.', 'Salt Horn', 'place'],
    ['When does the Tide Gate open?', 'The Tide Gate opens at dusk.', 'Tide Gate', 'time'], ['What does the Salt Horn cost?', 'The Salt Horn costs 40 shells.', 'Salt Horn', 'price'],
    ['How do I get the Moth Lamp?', 'The Moth Lamp is sold by the ferryman.', 'Moth Lamp', 'way'], ['Tell me more about flasks', 'A flask restores health.', 'Flasks guide', 'effect'],
    ['How many phases does Sister Halloran have?', 'Sister Halloran has two phases.', 'Sister Halloran', 'amount'], ['How long is the Salt Cup?', 'The Salt Cup runs for 20 minutes.', 'Salt Cup', 'time'],
    ['Where do I get the Salt Horn?', 'Open the red chest in the chapel for the Salt Horn.', 'Salt Horn', 'place'], ['Recommend a safe route', 'This safe route follows the river.', 'Walks', 'choice'], ['How do Moss Stones work?', 'Moss Stones restore your health.', 'Basics', 'effect']
  ])('is one where its own words show it: %s', (question, quote, title, asks) => { expect(shown(question, quote, title, asks)).toBe(true); });
});

describe('a submitted page that was read and not accepted', () => {
  const ask = (question: string, printed: string, sentences: string[] | undefined, reason = 'GAME_IDENTITY_UNVERIFIED', title = 'Notes') =>
    reviewGamingExcludedPages([{ url: 'https://notes.example/1', reason, title, ...(sentences ? { sentences } : {}) }], [{ asked: readGamingAskedParts([question], GAME)[0], name: question, isCovered: true }], printed);
  const lamp = 'The Moth Lamp burns for 9 minutes.', question = 'How long does the Moth Lamp burn?';

  it.each<[string, string, string, string[]]>([
    ['another number', question, lamp, ['We timed the Moth Lamp, and it went out after 5 minutes.']], ['a denial', 'What does the Salt Horn do?', 'The Salt Horn calls wolves.', ['The Salt Horn never calls wolves.']],
    ['a condition', 'How do I join the Night Watch?', 'Talk to the sergeant to join the Night Watch.', ['The Night Watch turns you away if you wear a guild coat.']], ['one more ingredient', 'What do I need for a Tin Kite?', 'A Tin Kite takes 4 tin.', ['A Tin Kite takes 4 tin and a feather.']]
  ])('leaves the point open with %s, and is not quoted', (_name, asked, printed, sentences) => {
    const { open, opening } = ask(asked, printed, sentences);
    expect(open).toEqual([0]);
    expect(opening.join()).toMatch(/It says something that is not in this answer, so this stays open\.$/u);
    expect(opening.join()).not.toContain(sentences[0]);
  });

  it.each<[string, string[], string]>([['the same in other words', ['I lit the Moth Lamp, and it burns for 9 minutes.'], 'GAME_IDENTITY_UNVERIFIED'], ['nothing on the question', ['The hall has 4,000 seats.'], 'EDITION_UNVERIFIED'], ['another measure of the thing', ['The Moth Lamp weighs 12 stones.'], 'EDITION_UNVERIFIED'], ['another game', ['The Moth Lamp burns for 5 minutes.'], 'GAME_MISMATCH'], ['another platform', ['The Moth Lamp burns for 5 minutes.'], 'PLATFORM_MISMATCH']])(
    'leaves nothing open with %s', (_name, sentences, reason) => { expect(ask(question, lamp, sentences, reason).open).toEqual([]); });

  it('is only named where it could not be read', () => {
    expect(ask(question, lamp, undefined, 'SOURCE_FETCH_FAILED')).toEqual({ open: [], opening: [], notices: [], unread: ['Another submitted page could not be read. This answer does not take it into account.'] });
  });

  it('is compared in time that grows with its length alone', () => {
    const answer = Array.from({ length: 140 }, (_row, at) => `The Moth Lamp of row ${at} is sold near the harbor by Dagna in the old May market.`).join('\n'), sentences = Array<string>(1300).fill('Moth Lamp near a pier in May.');
    const start = performance.now();
    ask('Where is the Moth Lamp sold?', answer, sentences);
    expect(performance.now() - start).toBeLessThan(1500);
  });

  it('is compared part by part', () => {
    const [first, second] = readGamingAskedParts(['How long does the Moth Lamp burn', 'where is it sold'], GAME), page = { title: 'Notes', sentences: ['The Moth Lamp burns for 5 minutes.'] };
    expect([gamingSaysMore(first, page, lamp), gamingSaysMore(second, page, lamp)]).toEqual([true, false]);
  });
});
