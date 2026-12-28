import { afterAll, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { gamingAcquisitionAxios } from './testUtils/gamingAcquisitionFixtures.js';

const http = jest.fn();
jest.unstable_mockModule('axios', () => ({ default: gamingAcquisitionAxios(http) }));
jest.unstable_mockModule('node:dns/promises', () => ({ Resolver: class {
  async resolve4() { return ['93.184.216.34']; }
  async resolve6() { return []; }
  cancel() {}
} }));
const { evaluateGamingHybridCandidates } = await import('../src/services/gamingHybridCandidates.js');
const { logger } = await import('../src/platform/logging/structuredLogging.js');

// Every page and every name marked as invented was written for this file. The pages run through the real acquisition,
// extraction and source assessment, because both the extractor and the assessment decide where a heading ends.
const rest = ['Place the beehive near flowers and wait four days. Then collect the honey with an empty jar.', 'A full beehive holds three jars.'];
const refused = /^(?:GAME|EDITION)_/u;
async function judge(game: string, title: string, heading: string, paragraphs: readonly string[], more: { edition?: string } = {}) {
  http.mockResolvedValue({ status: 200, headers: { 'content-type': 'text/html' }, data: `<html><head><title>${title}</title></head><body><article><h1>${heading}</h1>`
    + [...paragraphs, ...rest].map(text => `<p>${text}</p>`).join('') + '</article></body></html>' });
  const result = await evaluateGamingHybridCandidates({ game, ...more, mode: 'guide', prompt: 'How do I get honey from a beehive?', protocolVersion: 'gaming-hybrid-v2',
    candidates: [{ url: 'https://guides.example.org/beehives' }] }, { actorKey: 'identity-introductions' });
  const codes = result.decisions[0].reasonCodes;
  const [{ sourceAssessment, sourcePolicy } = {}] = result.accepted as Array<{ sourceAssessment?: { dimensionScores: { alignment: { reasonCodes: string[] } } }; sourcePolicy?: { durableAllowed: boolean } }>;
  return { codes, proof: sourceAssessment?.dimensionScores.alignment.reasonCodes, storable: sourcePolicy?.durableAllowed,
    belongs: result.evaluations[0].stages.identity.status === 'passed' && !codes.some(code => refused.test(code)) };
}
const known = 'Stardew Valley', unlisted = 'Hollow Knight', numbered = 'Lantern Row 3', invented = 'Ashen Orchard', oneWord = 'Tidewright';
const games = [known, unlisted, numbered, invented];
const everywhere = <Case extends readonly unknown[]>(cases: readonly Case[], names: readonly string[] = games) => names.flatMap(game => cases.map(item => [game, ...item] as const));
// The switch is off by default. Only what follows from an introduction needs it.
const accept = (value: string) => { process.env.ARCANOS_GAMING_PAGE_INTRODUCTIONS_ENABLED = value; };
beforeEach(() => { accept('true'); http.mockReset(); jest.spyOn(logger, 'info').mockImplementation(() => undefined); });
afterAll(() => { delete process.env.ARCANOS_GAMING_PAGE_INTRODUCTIONS_ENABLED; });

describe('a page that introduces itself as a page about the requested game', () => {
  it.each(everywhere([
    ['belongs to it', (game: string) => `Beehives are the quiet money makers of ${game}.`],
    ['is about it', (game: string) => `This is a short lesson about ${game}. Today it is about bees.`],
    ['speaks to its players', (game: string) => `If you are new to ${game}, you will sell your first honey too early.`],
    ['names it as the owner', (game: string) => `${game}'s beehives work without a roof.`],
    ['names it as the one who acts', (game: string) => `${game} lets you keep ten beehives, but it does not let you move them.`],
    ['was written by one of its players', (game: string) => `I have played ${game} for ten years and still get stung.`],
    ['goes on after the name', (game: string) => `Here is how to harvest honey in ${game} without a net.`],
    ['calls itself a guide for it', (game: string) => `A small beekeeping guide for ${game}, for people who fear bees.`],
    ['is a build for it', (game: string) => `This ${game} build never leaves the garden.`],
    ['comes from its makers', (game: string) => `Many of you asked how bees work, so here is a short answer from the ${game} team.`],
    ['starts with a byline', (game: string) => `By Ada Finch</p><p>Beehives are the quiet money makers of ${game}.`],
    ['places its topic in the game', (game: string) => `You reach the Old Mill early. The beehives of ${game} stand behind it.`]
  ] as const))('accepts %s: the opening %s', async (game, _label, opening) => {
    expect((await judge(game, `Beehives - ${game} Guide`, 'Beehives', [opening(game)])).belongs).toBe(true);
  });

  it.each(everywhere([
    ['a site part', (game: string) => [`Beehives | ${game} | Hearthside Notes`, 'Beehives']], ['a topic in the game', (game: string) => [`How to Beat the Beehives in ${game}`, `How to Beat the Beehives in ${game}`]],
    ['the game and its topic', (game: string) => [`${game}: Beehives`, 'Beehives']], ['a named wiki', (game: string) => [`Beehives - Official ${game} Wiki`, 'Beehives']],
    ['a guide to the game', (game: string) => [`Beginner's Guide to ${game}`, `Beginner's Guide to ${game}`]], ['only a heading', (game: string) => ['Beehives | Hearthside Notes', `Beehives in ${game}`]]
  ] as const))('accepts %s when the title gives %s', async (game, _label, form) => {
    const [title, heading] = form(game);
    expect((await judge(game, title, heading, [`Beehives are the quiet money makers of ${game}.`])).belongs).toBe(true);
  });

  // A flat view used to read "in GAME Bring smoke first" and "Compared In GAME" as one sentence.
  it.each(everywhere([
    ['ends in its name', (game: string) => [`Calming Bees in ${game}`, `Calming Bees in ${game}`, 'Bring smoke first. The bees sleep for an hour.']],
    ['ends in "compared"', (game: string) => [`${game} Beehives Compared`, `${game} Beehives Compared`, `In ${game}, a beehive of clay is cheap and a beehive of oak lasts.`]]
  ] as const))('reads the line break of a %s heading that %s', async (game, _label, form) => {
    const [title, heading, opening] = form(game);
    expect((await judge(game, title, heading, [opening])).belongs).toBe(true);
  });

  it.each(games)('keeps a place name beside the topic apart from another game in %s', async game => {
    expect((await judge(game, 'Queen Marla - Honey Castle', 'Queen Marla', [`Queen Marla is the last boss of Honey Castle in ${game}.`])).belongs).toBe(true);
    expect((await judge(game, `Beehives - ${game} Wiki`, 'Beehives', [`Old Tom sells the first beehive of ${game}.`])).belongs).toBe(true);
    expect((await judge(game, `Church of the Bees - ${game} Wiki`, 'Church of the Bees', [`You reach the Church of the Bees early. It is the first safe place of ${game}.`])).belongs).toBe(true);
  });

  it.each(games)('still accepts what a title with the name %s and an "in" sentence proved before', async game => {
    expect((await judge(game, `${game} Walkthrough Part 3`, `${game} Walkthrough Part 3`, [`You can also keep beehives in ${game}.`])).belongs).toBe(true);
  });

  it.each([['Dark Souls 3', 'Dark Souls III'], ["No Man's Sky", 'No Man’s Sky'], ['Hollow Knight: Silksong', 'Hollow Knight Silksong'], ['hollow knight', unlisted], ["Garry's Mod", "Garry's Mod"]])(
    'reads the request %s in the page\'s spelling %s', async (game, spelling) => {
      expect((await judge(game, `Beehives - ${spelling} Wiki`, 'Beehives', [`Beehives are the quiet money makers of ${spelling}.`])).belongs).toBe(true);
    });

  it.each([['Dark Souls 3', 'Dark Souls II'], ['Dark Souls', 'Dark Souls III'], ['Final Fantasy XI', 'Final Fantasy 1'], ['Final Fantasy VII', 'Final Fantasy VII Remake'], [unlisted, 'Hollow Knight Silksong']])(
    'keeps the request %s apart from the related name %s', async (game, related) => {
      for (const opening of [`Beehives are the quiet money makers of ${related}.`, `The beehives of ${related} sting. The ones of ${game} were harmless.`])
        expect((await judge(game, `Beehives - ${related} Wiki`, 'Beehives', [opening])).belongs).toBe(false);
    });

  it('reads the initials of a name that the title gives in full', async () => {
    const opening = 'Beehives are the first thing you build in GW2.';
    expect((await judge('Guild Wars 2', 'Beehives - Guild Wars 2', 'Beehives', [opening])).belongs).toBe(true);
    expect((await judge('Guild Wars 2', 'Beehives', 'Beehives', [opening])).belongs).toBe(false);
  });

  it('accepts a page about a sequel that compares it with the first game, for the sequel only', async () => {
    const page = ['Beehives - Hollow Knight: Silksong', 'Beehives', ['Beekeeping in Hollow Knight: Silksong is faster than in Hollow Knight, but it costs more.']] as const;
    expect((await judge('Hollow Knight: Silksong', ...page)).belongs).toBe(true);
    expect((await judge(unlisted, ...page)).belongs).toBe(false);
  });

  it.each(games)('does not take a title without %s for its own, because it can name another game', async game => {
    expect((await judge(game, 'Beehives in Harbour Lane', 'Beehives in Harbour Lane', [`The beehives of ${game} need flowers. These do not.`])).belongs).toBe(false);
    expect((await judge(game, 'Clay and Oak Beehives', 'Clay and Oak Beehives', [`Both beehives of ${game} keep bees warm, but not for the same time.`])).belongs).toBe(false);
  });

  it.each(games)('accepts "our %s guide" like "this guide"', async game => {
    expect((await judge(game, `Beehives - ${game} Guide`, 'Beehives', [`Welcome to our ${game} guide about bees.`])).belongs).toBe(true);
  });

  it('is used for an answer and never stored, because a recipe or a server can carry the same name', async () => {
    const { belongs, proof, storable } = await judge(invented, `Beehives - ${invented} Guide`, 'Beehives', [`${invented} lets you keep ten beehives, but it does not let you move them.`]);
    expect({ belongs, proof, storable }).toEqual({ belongs: true, proof: expect.arrayContaining(['ACQUIRED_INTRODUCTION_IDENTITY']), storable: false });
  });

  it('takes an ordinary word as a name only inside a sentence', async () => {
    for (const game of [oneWord, 'Rust']) {
      expect((await judge(game, `Beehives - ${game} Guide`, 'Beehives', [`The beehive is the first thing that you build in ${game}.`])).belongs).toBe(true);
      expect((await judge(game, `Beehives - ${game} Guide`, 'Beehives', [`${game} was a surprise to all of us.`])).belongs).toBe(false);
      expect((await judge(game, `Tools That ${game} - Harbour Lane`, `Tools That ${game}`, [`Some tools ${game.toLowerCase()} in Harbour Lane.`])).belongs).toBe(false);
      // The page of such a game uses the word both ways.
      expect((await judge(game, `Beehives - ${game} Guide`, 'Beehives', [`In ${game} you can ${game.toLowerCase()} away from your beehive.`])).belongs).toBe(true);
    }
  });
});

describe('the switch', () => {
  it.each(games)('is needed before an introduction proves that a page is about %s', async game => {
    const page = [game, `Beehives - ${game} Guide`, 'Beehives', [`I have played ${game} for ten years and still get stung.`]] as const;
    expect((await judge(...page)).belongs).toBe(true);
    accept('false');
    expect((await judge(...page)).belongs).toBe(false);
    delete process.env.ARCANOS_GAMING_PAGE_INTRODUCTIONS_ENABLED;
    expect((await judge(...page)).belongs).toBe(false);
  });
});

// The other name is in no registry, so nothing but the page itself can say that it is a game.
const other = 'Harbour Lane', t = 'Beehives';
describe.each(['on', 'off'])('a page that only mentions the requested game, with the switch %s', setting => {
  beforeEach(() => accept(setting === 'on' ? 'true' : 'false'));
  it.each(everywhere<readonly [string, string, string, string]>([
    ['carries an idea over', `${t} - ${other}`, t, `${t} in ${other} need no flowers. The same idea works in GAME, with other numbers.`],
    ['contrasts without a contrast word', `${t} - ${other}`, t, `${t} in ${other} need no flowers. In GAME, they do.`],
    ['names the other game in capitals', `${t} - ${other.toUpperCase()}`, t, `${t} in ${other} need no flowers. In GAME, they do.`],
    ['puts the other game first', `${other}: ${t}`, t, `${t} in ${other} need no flowers. They did in GAME.`],
    ['adds that it is there too', `${t} - ${other} Guide`, t, `${other} gives you a free beehive. You can build one in GAME too.`],
    ['speaks to its fans', `${t} - ${other}`, t, `Fans of GAME will feel at home in ${other}.`],
    ['has a guest from it', `${t} - ${other}`, t, `The beehives of ${other} have a guest from GAME this year.`],
    ['carries an idea over without a title', t, t, `${t} in ${other} need no flowers. The same idea works in GAME, with other numbers.`],
    ['was inspired by it', t, t, `The beehives of GAME inspired the ones in ${other}, which need no flowers.`],
    ['stands under the wrong title', `${t} - GAME Guide`, t, `${t} in ${other} need no flowers. Players of GAME will miss them.`],
    ['opens with a name that nothing explains', `Honey Jobs - GAME Guide`, 'Honey Jobs', `${other} makes bees a job. Players of GAME will miss the flowers.`],
    ['lists games like it', 'Ten Games Like GAME - GAME Guide', 'Ten Games Like GAME', 'You have played GAME for years. These ten games fill the gap.'],
    ['measures another game against it', `Why ${other} Is Better Than Farming in GAME`, `Why ${other} Is Better Than Farming in GAME`, `${other} makes bees a job.`],
    ['reviews another game', `${other} Review`, 'What We Miss in GAME', `${other} makes bees a job.`],
    ['praises another game in its heading', `What ${other} Does Right in GAME`, `What ${other} Does Right in GAME`, `${other} makes bees a job.`],
    ['likens another game to it', `${t} - GAME Guide`, t, `${other} has beehives that look like the ones of GAME.`],
    ['compares two games', `${t} Compared`, `${t} Compared`, `In GAME, a beehive takes four days. In ${other} it takes two.`],
    ['compares two games by name', `GAME and ${other} ${t} Compared`, `GAME and ${other} ${t} Compared`, `In GAME, a beehive takes four days. In ${other} it takes two.`],
    ['covers two games', `${t} in GAME and ${other}`, `${t} in GAME and ${other}`, 'The beehives of GAME are slow.']
  ]))('refuses it for %s when the page %s', async (game, _label, title, heading, opening) => {
    expect((await judge(game, title.replaceAll('GAME', game), heading.replaceAll('GAME', game), [opening.replaceAll('GAME', game)])).belongs).toBe(false);
  });

  it.each(everywhere<readonly [string, string, string, string]>([
    ['a numbered sequel', `${t} - GAME`, t, 'The beehives of GAME 7 sting. The ones of GAME were harmless.'],
    ['a sequel in the title', `${t} - GAME 7`, t, 'The beehives of GAME are back, and they sting now.'],
    ['a subtitle', `${t} - GAME: Last Winter Guide`, t, 'The beehives of GAME are back, and they sting now.'],
    ['a subtitle that is also the heading', 'GAME: Last Winter', 'Last Winter', 'Last Winter was first planned as an extra chapter of GAME.'],
    ['a subtitle of plain words', 'GAME: Last Winter', 'Last Winter', 'Last Winter was first planned as an extra chapter of GAME. In the last winter month, the beehives freeze.'],
    ['a sequel that it compares with the first game', `${t} - GAME: Last Winter`, t, 'You keep fewer bees here than you did in GAME.'],
    ['an unknown longer name', `${t} - GAME Reborn`, t, 'The beehives of GAME are back, and they sting now.'],
    ['a mod', 'Busy Bees - GAME', 'Busy Bees', 'Busy Bees is a mod for GAME that adds six beehives.'],
    ['a fan game', 'Busy Bees - A GAME Fan Game', 'Busy Bees', 'Busy Bees is a free fan game in the world of GAME.'],
    ['an expansion', `${t} - GAME`, t, 'Beehives came with the first expansion of GAME.'],
    ['a novel', 'Review: GAME, a Novel', 'GAME', 'GAME tells the story of two beekeepers. The bees of GAME never sleep.'],
    ['a board game', `${t} - GAME: The Board Game`, t, 'The beehives of GAME are cards here.']
  ]))('refuses it for %s when the page is about %s', async (game, _label, title, heading, opening) => {
    expect((await judge(game, title.replaceAll('GAME', game), heading.replaceAll('GAME', game), [opening.replaceAll('GAME', game)])).belongs).toBe(false);
  });

});

describe('a title that names the requested game', () => {
  it.each(everywhere<readonly [string, string]>([
    ['nothing in the text', 'Beehives are popular in many places.'], ['a quotation', 'A reader wrote: "I love the beehives of GAME." We do not know that game.'], ['a denial', 'This page is not about GAME.'],
    ['a question from a reader', 'Someone asked us about GAME.'], ['the name of the site', 'Welcome to our GAME beekeeping guide.'], ['a group of players', 'GAME players can buy a beehive from the smith.'], ['a time adjective', 'In early GAME, bees are rare.']
  ]))('does not take a title that names %s as proof when the text adds only %s', async (game, _label, opening) => {
    expect((await judge(game, `${t} - ${game} Wiki`, t, [opening.replaceAll('GAME', game)])).belongs).toBe(false);
  });

  it('keeps a release article tied to the release that its title names', async () => {
    const title = `Patch 3.1 Notes - ${invented}`;
    expect((await judge(invented, title, 'Patch 3.1 Notes', [`Patch 3.1 for ${invented} is out now.`])).belongs).toBe(true);
    for (const version of ['3.2', '3.1.4', '3.1-beta']) expect((await judge(invented, title, 'Patch 3.1 Notes', [`Patch ${version} for ${invented} is out now.`])).belongs).toBe(false);
  });

  it('keeps a requested edition part of the name', async () => {
    const outland = 'In the current retail version of World of Warcraft you can keep bees at level 10. Classic players wait longer.';
    expect((await judge('World of Warcraft', 'Beehives - World of Warcraft', 'Beehives', [outland], { edition: 'Classic' })).belongs).toBe(false);
  });

  it.each([[`${known} 1.6: What Is New for Beekeepers`, 'What Is New for Beekeepers', `${known} 1.6 brings good news for everyone with a beehive.`],
    [`Best Beehives in ${known} (2026)`, `Best Beehives in ${known} (2026)`, `Beehives are the quiet money makers of ${known}.`]])(
    'does not turn the mismatch of a number after the name into an acceptance: %s', async (title, heading, opening) => {
      expect((await judge(known, title, heading, [opening])).codes).toEqual(['GAME_MISMATCH']);
    });
});
