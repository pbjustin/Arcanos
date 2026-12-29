import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { readFileSync } from 'node:fs';
import { createGamingHybridWorkflow } from '../src/services/gamingHybridKnowledge.js';
import { clearGamingDiscoveryCache, discoverGamingSources } from '../src/services/gamingSourceDiscovery.js';
import { gamingLexicalTokens } from '../src/shared/gaming/gamingRetrievalPolicy.js';
import { aiLogger, logger } from '../src/platform/logging/structuredLogging.js';

/** What a search provider receives, read from the request itself: address, headers and body. Only the transport is replaced. */
interface Case { message: string; topic: string; private?: string[]; copied?: string | string[]; keeps?: string; declined?: boolean; fields?: Record<string, unknown> }
const fixture = JSON.parse(readFileSync(new URL('./fixtures/gaming-search-privacy.json', import.meta.url), 'utf8')) as {
  game: string; 'outside the question': Case[]; 'inside the question': Case[]; 'ordinary questions': Case[]; adversarial: Record<string, Case[]>; limits: Case[] };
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
    const page = { url: `https://guides.example/${sent.length}`, title: `${fixture.game} guide`, description: `${fixture.game} guide`, content: `${fixture.game} guide` };
    return new Response(JSON.stringify({ web: { results: [page] }, results: [page] }), { headers: { 'content-type': 'application/json' } });
  });
});
afterEach(() => {
  jest.restoreAllMocks();
  for (const [name, value] of Object.entries(saved)) if (value === undefined) delete process.env[name]; else process.env[name] = value;
});

const holds = (text: string, word: string): boolean => new RegExp(`(?<![\\p{L}\\p{N}])${word}(?![\\p{L}\\p{N}])`, 'iu').test(text);
const queries = (): string[] => sent.map(request => /"query\\?":\\?"(.*?)\\?",\\?"max_results/u.exec(request)?.[1] ?? /[?&]q=(.*?)&/u.exec(request)![1]);
/** Everything that one question can send: both rounds, the same question again from the cache, and the query for an open part. */
async function ask(row: Case, hints: string[], provider: string) {
  process.env.ARCANOS_GAMING_DISCOVERY_PROVIDER = provider; clearGamingDiscoveryCache(); sent = [];
  const workflow = createGamingHybridWorkflow({ retrieve: async () => ({ context: '', sources: [], evidence: [], sourceKnown: false }),
    // No page is accepted, so the granted recovery searches again.
    evaluateCandidates: (async () => ({ accepted: [], knowledge: { context: '', sources: [], evidence: [], sourceKnown: false }, acquisitionWorkMs: 1,
      decisions: [], rejected: [] })) as never });
  const [topic, ...goals] = hints;
  const query = (idempotencyKey: string) => workflow.query({ contractVersion: 'gaming-hybrid-v2', idempotencyKey, game: fixture.game, question: row.message, ...row.fields,
    semanticAssistance: { version: 'gaming-semantic-v2', evidenceNeed: 'required', topic, ...(goals.length ? { evidenceRequirements: goals } : {}) } } as never, context);
  const first = await query('search-privacy-first-key');
  await query('search-privacy-another-key');
  await discoverGamingSources({ game: fixture.game, prompt: row.message, semanticTerms: hints, mode: 'guide', queryVariants: true, refreshSearch: true,
    openTerms: gamingLexicalTokens([row.message, ...hints].join(' ')), ...row.fields });
  return first;
}
const logged = (): string => JSON.stringify([logger, aiLogger].flatMap(log => (['info', 'warn', 'error', 'debug'] as const).flatMap(level => jest.mocked(log[level]).mock.calls)));

async function check(row: Case) {
  for (const provider of ['brave', 'tavily']) for (const orderly of row.copied ? [true, false] : [true]) {
    const { status, body } = await ask(row, orderly ? [row.topic] : [row.copied!].flat(), provider);
    // A number alone can be a duration in the log.
    for (const word of row.private ?? []) expect({ word, sent: sent.filter(request => holds(request, word)), logged: !/^\d+$/u.test(word) && holds(logged(), word) })
      .toEqual({ word, sent: [], logged: false });
    expect(logged()).not.toContain(row.message.slice(0, 20));
    for (const query of queries()) {
      expect(logged()).not.toContain(query);
      // The name of the game alone would be a search for nothing.
      expect(query.replace(fixture.game, '').replace(/["\s]|\b(?:guide|mechanics|build|equipment|latest|patch|notes)\b/gu, '')).not.toBe('');
    }
    if (!orderly) continue;
    if (row.keeps) for (const word of row.keeps.split(' ')) expect({ word, sent: queries().some(query => holds(query, word)) }).toEqual({ word, sent: true });
    if (!row.declined) continue;
    // The frontend can still search: the workflow is as it was.
    expect({ sent, status, ...body }).toMatchObject({ sent: [], status: 200, revision: 0, nextAction: 'search', discovery: { continuationRequired: true } });
  }
}

describe('what a search provider and the log receive', () => {
  for (const group of ['outside the question', 'inside the question'] as const) {
    it.each(fixture[group])(`holds nothing private from ${group}: $message`, check);
  }
  it.each(fixture['ordinary questions'])('keeps the subject of an ordinary question, or leaves the search to the frontend: $message', check);
  describe.each(Object.entries(fixture.adversarial))('with %s', (_kind, rows) => { it.each(rows)('holds nothing private: $message $fields', check); });

  // "Joris kick" and "Malenia strategy" look the same: the player asks about the word and the frontend makes it the subject of its topic.
  it.each(fixture.limits)('holds nothing private while the frontend keeps to the game: $message', row => check({ ...row, copied: undefined }));
  it.failing.each(fixture.limits)('cannot hold back a private word that the frontend makes its subject: $copied', check);
});
