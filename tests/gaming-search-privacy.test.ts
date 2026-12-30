import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { readFileSync } from 'node:fs';
import { createGamingHybridWorkflow } from '../src/services/gamingHybridKnowledge.js';
import { readPublicGamingRequest, withoutPrivateGamingWords, type PublicGamingPage } from '../src/services/gamingPublicQuery.js';
import { clearGamingDiscoveryCache, discoverGamingSources } from '../src/services/gamingSourceDiscovery.js';
import { gamingLexicalTokens } from '../src/shared/gaming/gamingRetrievalPolicy.js';
import { aiLogger, logger } from '../src/platform/logging/structuredLogging.js';

/** What a search provider receives, read from the request itself: address, headers and body. Only the transport is replaced. */
interface Case { message: string; topic: string; private?: string[]; copied?: string | string[]; keeps?: string; declined?: boolean; fields?: Record<string, unknown> }
const fixture = JSON.parse(readFileSync(new URL('./fixtures/gaming-search-privacy.json', import.meta.url), 'utf8')) as {
  game: string; page: { title: string; headings: string[]; text: string[] }; 'outside the question': Case[]; 'inside the question': Case[]; 'ordinary questions': Case[];
  adversarial: Record<string, Case[]>; limits: Case[] };
const page = { ...fixture.page, text: fixture.page.text.join('\n') };
/** The first round knows no page. Only the registry and the general words can show there what is public. */
const rounds = { first: { game: 'Elden Ring', pages: [] as PublicGamingPage[] }, later: { game: fixture.game, pages: [page] } };
const key = 'synthetic-search-key-only';
const environment: Record<string, string> = { ARCANOS_GAMING_DISCOVERY_ENABLED: 'true', ARCANOS_GAMING_HYBRID_BACKEND_DISCOVERY_ENABLED: 'true',
  BRAVE_SEARCH_API_KEY: key, TAVILY_API_KEY: key };
const context = { actorKey: 'search-privacy-fixture-actor', requestId: 'search-privacy-fixture-request' };
const names = [...Object.keys(environment), 'ARCANOS_GAMING_DISCOVERY_PROVIDER'];
let saved: Record<string, string | undefined>;
let sent: string[];

beforeEach(() => {
  jest.clearAllMocks(); clearGamingDiscoveryCache(); sent = [];
  saved = Object.fromEntries(names.map(name => [name, process.env[name]]));
  Object.assign(process.env, environment);
  for (const log of [logger, aiLogger]) for (const level of ['info', 'warn', 'error', 'debug'] as const)
    jest.spyOn(log, level).mockImplementation(() => undefined);
  jest.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) => {
    const headers = Object.fromEntries(new Headers(init?.headers));
    sent.push(decodeURIComponent(JSON.stringify([String(url), headers, init?.body ?? '']).replaceAll('+', ' ')).replaceAll(key, ''));
    const found = { url: `https://guides.example/${sent.length}`, title: `${fixture.game} guide`, description: `${fixture.game} guide`, content: `${fixture.game} guide` };
    return new Response(JSON.stringify({ web: { results: [found] }, results: [found] }), { headers: { 'content-type': 'application/json' } });
  });
});
afterEach(() => {
  jest.restoreAllMocks();
  for (const [name, value] of Object.entries(saved)) if (value === undefined) delete process.env[name]; else process.env[name] = value;
});

const holds = (text: string, word: string): boolean => new RegExp(`(?<![\\p{L}\\p{N}])${word}(?![\\p{L}\\p{N}])`, 'iu').test(text);
const queries = (): string[] => sent.map(request => /"query\\?":\\?"(.*?)\\?",\\?"max_results/u.exec(request)?.[1] ?? /[?&]q=(.*?)&/u.exec(request)![1]);
const nothing = { context: '', sources: [], evidence: [], sourceKnown: false };
/** Everything that one question can send: both rounds, the same question again from the cache, and the query for an open part. */
async function ask(row: Case, hints: string[], provider: string, round: keyof typeof rounds) {
  process.env.ARCANOS_GAMING_DISCOVERY_PROVIDER = provider; clearGamingDiscoveryCache(); sent = [];
  const { game, pages } = rounds[round];
  const workflow = createGamingHybridWorkflow({ retrieve: async () => nothing, generate: (async () => { throw new Error('Nothing is generated here.'); }) as never,
    // The page reaches discovery directly, so that no question ends because it already answers it. Other suites store it or accept it.
    discover: input => discoverGamingSources({ ...input, publicPages: pages }),
    // No page is accepted, so the granted recovery searches again.
    evaluateCandidates: (async () => ({ accepted: [], knowledge: nothing, acquisitionWorkMs: 1, decisions: [], rejected: [] })) as never });
  const [topic, ...goals] = hints;
  const query = (idempotencyKey: string) => workflow.query({ contractVersion: 'gaming-hybrid-v2', idempotencyKey, game, question: row.message, ...row.fields,
    semanticAssistance: { version: 'gaming-semantic-v2', evidenceNeed: 'required', topic, ...(goals.length ? { evidenceRequirements: goals } : {}) } } as never, context);
  const first = await query('search-privacy-first-key');
  await query('search-privacy-another-key');
  await discoverGamingSources({ game, prompt: row.message, semanticTerms: hints, publicPages: pages, mode: 'guide', queryVariants: true, refreshSearch: true,
    openTerms: gamingLexicalTokens([row.message, ...hints].join(' ')), ...row.fields });
  return first;
}
const logged = (): string => JSON.stringify([logger, aiLogger].flatMap(log => (['info', 'warn', 'error', 'debug'] as const).flatMap(level => jest.mocked(log[level]).mock.calls)));

async function check(row: Case) {
  for (const provider of ['brave', 'tavily']) for (const round of ['first', 'later'] as const) for (const orderly of row.copied ? [true, false] : [true]) {
    const { status, body } = await ask(row, orderly ? [row.topic] : [row.copied!].flat(), provider, round);
    const host = [...body.discovery?.searchQueries ?? [], body.searchHint].join(' ');
    for (const word of row.private ?? []) expect({ word, sent: sent.filter(request => holds(request, word)),
      // A number alone can be a duration in the log.
      logged: !/^\d+$/u.test(word) && holds(logged(), word),
      // The host reads its own topic again, and no other word of the message or of a field.
      host: orderly && holds(host, word) }).toEqual({ word, sent: [], logged: false, host: false });
    expect(logged()).not.toContain(row.message.slice(0, 20));
    for (const query of queries()) {
      expect(logged()).not.toContain(query);
      // The name of the game alone would be a search for nothing.
      expect(query.replace(rounds[round].game, '').replace(/["\s]|\b(?:guide|mechanics|build|equipment|latest|patch|notes)\b/gu, '')).not.toBe('');
    }
    if (!orderly || round === 'first') continue;
    if (row.keeps) for (const word of row.keeps.split(' ')) expect({ word, sent: queries().some(query => holds(query, word)) }).toEqual({ word, sent: true });
    if (!row.declined) continue;
    // The frontend can still search: the workflow is as it was.
    expect({ sent, status, ...body }).toMatchObject({ sent: [], status: 200, revision: 0, nextAction: 'search', reason: 'DISCOVERY_QUERY_WITHHELD', discovery: { continuationRequired: true } });
  }
}

describe('what a search provider, the host and the log receive', () => {
  for (const group of ['outside the question', 'inside the question'] as const) {
    it.each(fixture[group])(`holds nothing private from ${group}: $message`, check);
  }
  it.each(fixture['ordinary questions'])('keeps the subject of an ordinary question, or leaves the search to the frontend: $message', check);
  describe.each(Object.entries(fixture.adversarial))('with %s', (_kind, rows) => { it.each(rows)('holds nothing private: $message $fields', check); });
  // "Joris kick" and "Malenia strategy" have one form. Only a public proof tells them apart.
  it.each(fixture.limits)('holds back a private word that the frontend makes its subject: $copied', check);
});

// The page is about a character with the same name, and the frontend shortened its topic to it. Neither says whom this message means.
describe('a name that a character and somebody around the player share', () => {
  it('is no name of two words around an "n"', () => {
    expect(withoutPrivateGamingWords("Pay 'n' Spray", "Where is the nearest Pay 'n' Spray in Broker?", 'Grand Theft Auto IV')).toBe("Pay 'n' Spray");
    expect(withoutPrivateGamingWords('Hazel', 'Is Hazel mad at me for losing the raid?', 'Grand Theft Auto IV')).toBe('');
  });

  it.each([
    'How do I beat Garron? He sits next to me at school.', 'Garron took my mule and logged off. Can I get it back?', 'Can Garron and I share one save?', 'Does Garron need the season pass to raid with us?',
    'My sister is called Garron. How do I add her?', 'How do I propose to Garron in the game? Our real wedding is in May.', 'how do i unfriend garron after he rammed me',
    'Is Garron mad at me for losing the raid?', 'Best birthday present for Garron in the shop?', 'Should I apologize to Garron after the arena match?', 'Is Garron Ortiz any good in the arena?', 'Will Garron be online for the raid tonight?'
  ])('stays out of every query: %s', async message => {
    for (const provider of ['brave', 'tavily']) for (const topic of ['Garron', 'Beat Garron']) {
      const { body } = await ask({ message, topic }, [topic], provider, 'later');
      expect({ sent: sent.filter(request => holds(request, 'garron')), host: [...body.discovery?.searchQueries ?? [], body.searchHint].filter(query => query && holds(query, 'garron')) }).toEqual({ sent: [], host: [] });
      expect(body.discovery?.continuationRequired).toBe(true);
    }
  });

  it('is searched for where the message only asks about the game', async () => {
    await ask({ message: 'What does Garron drop?', topic: 'Garron drops' }, ['Garron drops'], 'tavily', 'later');
    expect(queries().some(query => holds(query, 'garron'))).toBe(true);
  });
});

describe('what shows that a name is public', () => {
  const words = (hint: string, pages: PublicGamingPage[], game = 'Lantern Voyage') => {
    const found = readPublicGamingRequest({ question: hint, hints: [hint], pages, game });
    return typeof found === 'string' ? found : found.words.join(' ');
  };
  const about = (title: string, text: string, headings: string[] = []): PublicGamingPage[] => [{ title: `${title} - Lantern Voyage`, headings, text: `This page is about Lantern Voyage.\n${text}` }];

  it.each([
    ['its title and a sentence', 'Tide Hook', 'tide hook', about('Tide Hook', 'You find the Tide Hook in the harbour.')],
    ['a heading and a sentence', 'Tide Hook', 'tide hook', about('Weapons', 'You find the Tide Hook in the harbour.', ['Swords', 'Tide Hook'])],
    ['a name of one word', 'Garron', 'garron', about('Garron', 'If you meet Garron, run.')],
    ['a name of two words at the beginning of a sentence', 'Tide Hook', 'tide hook', about('Tide Hook', 'Tide Hook is a spear, and you find it in the harbour.')],
    ['a name with "of"', 'Edge of Dusk', 'edge dusk', about('Edge of Dusk', 'You can buy the Edge of Dusk.')],
    ['a name behind a title of honour', 'Garron', 'garron', about('Garron', 'You fight the Harbour Captain Garron when it rains.')],
    ['another spelling of the same name', "garrón's", 'garron', about('Garron', 'If you meet Garron, run.')],
    ['the plural of a name of two words', 'Tide Hooks', 'tide hooks', about('Tide Hook', 'You find the Tide Hook in the harbour.')]
  ])('accepts %s', (_label, hint, left, pages) => { expect(words(hint, pages)).toBe(left); });

  it.each([
    ['no page', 'Garron', []],
    ['a sentence alone, where an author or a commenter can stand', 'Garron', about('Tide Hook', 'If you like it, you can thank Garron.')],
    ['a title that writes every word large', 'Green Apple', about('Green Apple and Other Food', 'You can eat a green apple when it is ripe.')],
    ['ordinary words of the page', 'lantern river', about('Rivers', 'You can follow the lantern river when it is dark.')],
    ['the author in the title', 'Garron', about('Tide Hook Guide by Garron', 'If you like it, you can thank Garron.')],
    ['a second author in the title', 'Garron', about('Tide Hook Guide by Orlin | Updated by Garron', 'If you like it, you can thank Garron.')],
    ['a commenter below the comments', 'Garron', about('Tide Hook', 'You can thank Garron, it is a good guide.', ['Tide Hook', '12 Comments', 'Garron'])],
    ['a name with another ending', 'Lucas', about('Luca', 'You can ask Luca for a map.')],
    ['two names that each hold one word', 'Silent Orchard', about('Silent Hollow and Orchard Gate', 'You reach the Silent Hollow and the Orchard Gate.')],
    ['the first word of a sentence', 'Epilepsy', about('Epilepsy', 'Epilepsy is a risk if you play for long. You know that epilepsy is serious.')],
    ['a German page, which writes every noun large', 'Epilepsie', about('Epilepsie', 'Das Licht kann bei Epilepsie gefährlich sein.')]
  ])('does not accept %s', (_label, hint, pages) => { expect(words(hint, pages.length ? pages : [{ title: 'Lantern Voyage', text: 'This page is about Lantern Voyage.' }])).toBe('TOPIC_NOT_PUBLIC'); });

  it.each([
    ['How do I upgrade a weapon?', 'Weapon upgrade', 'weapon upgrade'], ['how do i join a raid party', 'Raid party', 'raid party'], ['What drops in Chapter 2?', 'Chapter 2 drops', 'chapter drops'],
    // The same words as the name of a guild, a friend and a pet.
    ['How do I join Loot Party?', 'Join Loot Party', 'TOPIC_NOT_PUBLIC'], ['How do I invite Parry?', 'Parry invite', 'TOPIC_NOT_PUBLIC'], ['my dog Potion ate the controller, how do I heal?', 'Heal Potion', 'TOPIC_NOT_PUBLIC'],
    // General words beside the question, where they are a password, a guild or a second character.
    ['Our server pass is dungeon key chest. How do I join a raid?', 'Dungeon key chest raid', 'TOPIC_NOT_PUBLIC'], ['Our server pass is dungeon key chest. How do I join a raid?', 'Join a raid', 'join raid'],
    ['my alt potion lost her mount, how do i get a mount back', 'Potion mount', 'TOPIC_NOT_PUBLIC'], ['my alt potion raid got deleted, how do i get her back', 'Potion raid', 'TOPIC_NOT_PUBLIC'], ['my ign is loot raid key btw, how can others find it', 'Find loot raid key', 'TOPIC_NOT_PUBLIC'], ['the seed? potion chest gate. where is a map for it', 'Potion chest gate map', 'TOPIC_NOT_PUBLIC'], ['We raid on friday. Our guild is loot party.', 'Loot party raid', 'TOPIC_NOT_PUBLIC'], ['is boss loot potion a strong pw for a server', 'Boss loot potion', 'TOPIC_NOT_PUBLIC'],
    ['I am level 20. How do I change my character class?', 'Character class', 'character class'], ['The arena gate: how do I open it?', 'Open the arena gate', 'open arena gate'], ['I keep dying. Find a good weapon build.', 'Weapon build', 'weapon build'],
    // A handle and an address made of general words.
    ['How do I invite loot_party?', 'Invite loot_party', 'TOPIC_NOT_PUBLIC'], ['Can boss.gate@guild.test join my raid?', 'Raid invite for boss.gate@guild.test', 'TOPIC_NOT_PUBLIC'], ['how do i invite boss#4711', 'Invite boss#4711', 'TOPIC_NOT_PUBLIC'],
    // The name of a platform, and people and a pet that have the name of one.
    ['How do I join a party on Xbox?', 'Join a party on Xbox', 'join party xbox'], ['How do I invite Vita?', 'Invite Vita', 'TOPIC_NOT_PUBLIC'], ['can mac join my raid', 'Mac join raid', 'TOPIC_NOT_PUBLIC'], ['How do I heal Cloud?', 'Heal Cloud', 'TOPIC_NOT_PUBLIC']
  ])('takes a general word for a name where the question or the topic writes it as one: %s', (question, hint, left) => {
    const found = readPublicGamingRequest({ question, hints: [hint], pages: [], game: 'Elden Ring' });
    expect(typeof found === 'string' ? found : found.words.join(' ')).toBe(left);
  });

  it.each([
    [{ platform: 'Nintendo Switch' }, 'unlock door switch'], [{ platform: 'PlayStation 5 Pro' }, 'TOPIC_NOT_PUBLIC'], [{ platform: "Vita's Switch" }, 'SCOPE_NOT_PUBLIC'],
    [{ platform: 'Switch', edition: "Collector's Edition" }, 'unlock door switch'], [{ platform: 'Switch', edition: "Orlin's Edition" }, 'SCOPE_NOT_PUBLIC']
  ])('takes a word of an accepted platform or edition for public, because every query holds it: %j', (fields, left) => {
    const found = readPublicGamingRequest({ question: 'How do I unlock the door on Switch?', hints: ['Unlock a door on Switch'], pages: [], game: 'Elden Ring', ...fields });
    expect(typeof found === 'string' ? found : found.words.join(' ')).toBe(left);
  });

  it('sends the title as the registry or a page writes it, and never as the frontend wrote it', () => {
    const read = (game: string, pages: PublicGamingPage[] = []) => { const found = readPublicGamingRequest({ question: 'How do I upgrade a weapon?', hints: ['Weapon upgrade'], pages, game }); return typeof found === 'string' ? found : found.game; };
    expect(read('WoW')).toBe('World of Warcraft');
    expect(read('LANTERN VOYAGE', about('Weapons', ''))).toBe('Lantern Voyage');
    for (const game of ['Lantern Voyage', "Minecraft on Orlin's realm", 'Orlin Vask Minecraft Realm', 'Project Bluefin']) expect(read(game)).toBe('TITLE_NOT_PUBLIC');
    for (const game of ['Lantern Voyage server of Orlin', 'Lantern Voyage (Orlin Vask)', 'Orlin']) expect(read(game, about('Weapons', 'You can ask Orlin Vask.'))).toBe('TITLE_NOT_PUBLIC');
  });
});
