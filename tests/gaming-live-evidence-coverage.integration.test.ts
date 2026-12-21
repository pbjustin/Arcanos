import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { createServer, request as requestPublisher, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import express from 'express';
import request from 'supertest';
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from 'jose';
import { gamingAcquisitionAxios } from './testUtils/gamingAcquisitionFixtures.js';
import { gamingPassageClaim, readOfferedGamingParts, readOfferedGamingPassages,
  selectDraftedGamingPassages } from './testUtils/gamingEvidenceSelectionModel.js';
import type { GamingHybridResponse } from '../src/shared/gaming/gamingHybridContract.js';

// The exact player question from the failed live acceptance run.
const question = 'How do I start Expert Ventures in SWTOR, what types of activities are involved, and what can I earn by completing them?';
const game = 'Star Wars: The Old Republic';
const mockHttp = jest.fn<(url: string, options: any) => Promise<unknown>>();
const mockTrinity = jest.fn();
const mockAuditCompletion = jest.fn();
const mockIngest = jest.fn(async () => { throw new Error('Durable source writes are forbidden in this fixture.'); });
const mockDatabaseAccess = jest.fn(async () => { throw new Error('Database and player persistence are outside this transient fixture.'); });
const mockBackendSearch = jest.fn(async () => { throw new Error('Guide discovery belongs to the frontend.'); });
interface Page { html: string; answer?: string; status?: number; timeout?: boolean }
const pages = new Map<string, Page>();
const publisherRequests: Array<{ path: string; host: string; method: string; status: number }> = [];
let publisher: Server;
let publisherOrigin: string;
let clock = Date.parse('2026-12-21T12:00:00Z');

// A deterministic loopback publisher serves synthetic pages. The test Axios
// seam maps the DNS-pinned public target to loopback; HTTPS/SSRF admission,
// the served MCP authentication and schema boundary, extraction, identity,
// CLEAR, coverage, selection, the Trinity handoff and the server's passage
// rendering and citation binding all stay real. The Trinity run is a
// deterministic seam that returns a passage selection, never prose.
jest.unstable_mockModule('axios', () => ({ default: gamingAcquisitionAxios(mockHttp) }));
jest.unstable_mockModule('node:dns/promises', () => ({ Resolver: class {
  async resolve4() { return ['93.184.216.34']; }
  async resolve6() { return []; }
  cancel() {}
} }));
jest.unstable_mockModule('@services/openai/clientBridge.js', () => ({ getOpenAIClientOrAdapter: () => ({ client: {} }) }));
jest.unstable_mockModule('@core/logic/trinityWritingPipeline.js', () => ({ runTrinityWritingPipeline: mockTrinity }));
jest.unstable_mockModule('@services/openai/chatFallbacks.js', () => ({
  createSingleChatCompletion: mockAuditCompletion, createChatCompletionWithFallback: jest.fn(), ensureModelMatchesExpectation: jest.fn()
}));
jest.unstable_mockModule('../src/core/db/client.js', () => ({
  getPool: () => ({ query: mockDatabaseAccess, connect: mockDatabaseAccess }), isDatabaseConnected: () => false,
  initializeDatabase: mockDatabaseAccess, closePoolIfCurrent: jest.fn(), close: jest.fn(), getStatus: jest.fn()
}));
jest.unstable_mockModule('../src/core/db/index.js', () => ({
  getPool: () => ({ query: mockDatabaseAccess, connect: mockDatabaseAccess }), isDatabaseConnected: () => false,
  query: mockDatabaseAccess, transaction: mockDatabaseAccess
}));
const discovery = await import('../src/services/gamingSourceDiscovery.js');
jest.unstable_mockModule('../src/services/gamingSourceDiscovery.js', () => ({
  ...discovery, discoverGamingSources: mockBackendSearch
}));

const { createGamingHybridWorkflow } = await import('../src/services/gamingHybridKnowledge.js');
const { createGamingMcpExecutor } = await import('../src/chatgpt/gaming.js');
const { createChatGptGamingMcpRouter } = await import('../src/routes/chatgptGamingMcp.js');
const { readGamingAuthConfiguration } = await import('../src/chatgpt/gamingAuth.js');
const { GAMING_MCP_PATH, GAMING_QUERY_SCOPE, isGamingMcpOutput } = await import('../src/shared/chatgpt/gamingMcpContract.js');
const { logger } = await import('../src/platform/logging/structuredLogging.js');
const { requestContext } = await import('../src/middleware/requestContext.js');
const { resetSafetyRuntimeStateForTests } = await import('../src/services/safety/runtimeState.js');
const { clearGamingRagCache } = await import('../src/services/gamingWebContext.js');
const v2 = 'gaming-hybrid-v2';
const env = {
  ARCANOS_GAMING_RAG_ENABLED: 'false', ARCANOS_GAMING_DISCOVERY_ENABLED: 'false',
  ARCANOS_GAMING_CURATED_SOURCES_JSON: '[]', ARCANOS_GAMING_WEB_CONTEXT_CHARS: '12000',
  ARCANOS_GAMING_WEB_CONTEXT_FETCH_TIMEOUT_MS: '5000', ARCANOS_GAMING_RAG_CHUNK_CHARS: '1200'
};
const authEnv: Record<string, string> = {
  CHATGPT_GAMING_ENABLED: 'true', CHATGPT_GAMING_ISSUER: 'https://fixture-issuer.invalid/',
  CHATGPT_GAMING_RESOURCE: 'https://fixture-resource.invalid/chatgpt/gaming/mcp',
  CHATGPT_GAMING_JWKS_URL: 'https://fixture-issuer.invalid/jwks', CHATGPT_GAMING_OWNER_SUBJECT: 'live-evidence-fixture-owner'
};
const configuration = readGamingAuthConfiguration(name => authEnv[name]);
if (configuration.status !== 'ready') throw new Error('Expected sealed Gaming OAuth configuration.');
const auth = configuration;
let keys: Awaited<ReturnType<typeof generateKeyPair>>;
let keyResolver: ReturnType<typeof createLocalJWKSet>;
let previousEnv: Record<string, string | undefined>;
/** The selection the simulated final stage returns, given the offered catalog and parts. */
let finalSelection: ((catalog: ReturnType<typeof readOfferedGamingPassages>, parts: ReturnType<typeof readOfferedGamingParts>,
  draft: string) => string) | undefined;

beforeAll(async () => {
  keys = await generateKeyPair('RS256');
  keyResolver = createLocalJWKSet({ keys: [{ ...await exportJWK(keys.publicKey), kid: 'live-evidence-fixture', alg: 'RS256' }] });
  publisher = createServer((incoming, outgoing) => {
    const host = incoming.headers.host ?? '';
    const path = incoming.url ?? '';
    const page = pages.get(`https://${host}${path}`);
    outgoing.statusCode = page ? page.status ?? 200 : 404;
    publisherRequests.push({ path, host, method: incoming.method ?? '', status: outgoing.statusCode });
    outgoing.setHeader('Content-Type', 'text/html');
    outgoing.end(page?.html ?? 'No deterministic publisher response.');
  });
  await new Promise<void>(resolve => publisher.listen(0, '127.0.0.1', resolve));
  publisherOrigin = `http://127.0.0.1:${(publisher.address() as AddressInfo).port}`;
});
afterAll(async () => new Promise<void>((resolve, reject) => publisher.close(error => error ? reject(error) : resolve())));
beforeEach(() => {
  pages.clear(); publisherRequests.length = 0; jest.clearAllMocks(); resetSafetyRuntimeStateForTests();
  discovery.clearGamingDiscoveryCache(); clearGamingRagCache();
  finalSelection = undefined;
  previousEnv = Object.fromEntries(Object.keys(env).map(key => [key, process.env[key]]));
  Object.assign(process.env, env);
  clock = Date.parse('2026-12-21T12:00:00Z');
  jest.useFakeTimers({ doNotFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'setImmediate',
    'clearImmediate', 'nextTick', 'hrtime', 'performance', 'queueMicrotask'] });
  jest.setSystemTime(clock);
  jest.spyOn(logger, 'info').mockImplementation(() => undefined);
  jest.spyOn(logger, 'warn').mockImplementation(() => undefined);
  jest.spyOn(logger, 'error').mockImplementation(() => undefined);
  jest.spyOn(console, 'log').mockImplementation(() => undefined);
  mockHttp.mockImplementation(async (url: string, options: any) => {
    const parsed = new URL(url);
    expect(parsed.hostname).toBe('93.184.216.34');
    expect(options).toMatchObject({ maxRedirects: 0, proxy: false, responseType: 'stream' });
    expect(options.headers).not.toHaveProperty('Cookie');
    expect(options.headers).not.toHaveProperty('Authorization');
    clock += 25; jest.setSystemTime(clock);
    // A source that does not answer before its acquisition deadline.
    if (pages.get(`https://${options.headers.Host ?? options.headers.host}${parsed.pathname}${parsed.search}`)?.timeout) {
      clock += 6_000; jest.setSystemTime(clock);
    }
    return new Promise((resolve, reject) => {
      const outgoing = requestPublisher(`${publisherOrigin}${parsed.pathname}${parsed.search}`, {
        headers: options.headers, signal: options.signal
      }, incoming => {
        incoming.on('error', () => undefined);
        resolve({ status: incoming.statusCode, headers: incoming.headers, data: incoming });
      });
      outgoing.on('error', reject);
      outgoing.end();
    });
  });
  // The final stage returns only a passage selection. The server renders it.
  mockTrinity.mockImplementation(async (providerRequest: any) => {
    const options = providerRequest.context.runOptions;
    const contract = options?.gamingEvidenceClaims;
    const draft = draftedAnswer(providerRequest);
    let result = draft;
    if (contract) {
      const catalog = readOfferedGamingPassages(contract.sourceCatalog);
      const parts = readOfferedGamingParts(contract.sourceCatalog);
      result = contract.render(finalSelection ? finalSelection(catalog, parts, draft)
        : selectDraftedGamingPassages(catalog, draft, undefined, parts));
    }
    return { result, gamingPresentationPolicy: options?.gamingPresentationPolicy, meta: { provider: { finishReason: 'stop' } } };
  });
});
afterEach(() => {
  expect(mockIngest).not.toHaveBeenCalled();
  expect(mockDatabaseAccess).not.toHaveBeenCalled();
  expect(mockBackendSearch).not.toHaveBeenCalled();
  for (const [key, value] of Object.entries(previousEnv)) {
    if (value === undefined) delete process.env[key]; else process.env[key] = value;
  }
  jest.restoreAllMocks(); jest.useRealTimers(); resetSafetyRuntimeStateForTests();
});

/** The answer a model drafts from the sources it is shown: each page's own summary with a citation. */
function draftedAnswer(providerRequest: any): string {
  const blocks = String(providerRequest.input.prompt).split(/(?=^\[Source \d+\])/mu);
  return blocks.flatMap(block => {
    const number = /^\[Source (\d+)\]/u.exec(block)?.[1];
    const url = /^URL: (.+)$/mu.exec(block)?.[1] ?? /^\[Source \d+\] (https?:\/\/\S+)/u.exec(block)?.[1];
    const answer = url && pages.get(url)?.answer;
    return answer && number ? answer.split('\n').map(line => `${line} [${number}]`) : [];
  }).join('\n');
}

function harness() {
  const retrieve = jest.fn(async () => ({ context: '', sources: [], evidence: [], sourceKnown: false }));
  const workflow = createGamingHybridWorkflow({ retrieve, ingest: mockIngest as never, now: () => clock });
  const execute = createGamingMcpExecutor({ hybridQuery: workflow.query, candidates: workflow.candidates, ingestCandidates: workflow.ingest });
  const app = express();
  app.use(requestContext);
  app.use(createChatGptGamingMcpRouter({ configuration, verification: { keyResolver, readEnvironmentValue: () => undefined },
    providerAdmission: (_req, _res, next) => next(), execute }));
  let sequence = 0;
  async function invoke(name: 'arcanos_gaming_hybrid_query' | 'arcanos_gaming_submit_candidates', input: unknown) {
    const now = Math.floor(Date.now() / 1000);
    const token = await new SignJWT({ iss: auth.issuer, aud: auth.resource,
      sub: auth.ownerSubject, iat: now, exp: now + 3600, scope: GAMING_QUERY_SCOPE })
      .setProtectedHeader({ alg: 'RS256', typ: 'at+jwt', kid: 'live-evidence-fixture' }).sign(keys.privateKey);
    const response = await request(app).post(GAMING_MCP_PATH).set('Accept', 'application/json, text/event-stream')
      .set('Authorization', `Bearer ${token}`)
      .send({ jsonrpc: '2.0', id: ++sequence, method: 'tools/call', params: { name, arguments: input } });
    expect(response.status).toBe(200);
    expect(isGamingMcpOutput(name, response.body.result.structuredContent)).toBe(true);
    return response.body.result.structuredContent as { statusCode: number; result: GamingHybridResponse };
  }
  const query = (overrides: Record<string, unknown> = {}) => invoke('arcanos_gaming_hybrid_query', {
    contractVersion: v2, game, mode: 'guide', question, idempotencyKey: 'live-evidence-query-001',
    storagePolicy: 'transient_only', semanticAssistance, ...overrides
  });
  let submission = 0;
  const submit = (state: GamingHybridResponse, urls: string[]) => invoke('arcanos_gaming_submit_candidates', {
    contractVersion: state.contractVersion, workflowId: state.workflowId, expectedRevision: state.revision,
    discoveryType: state.discovery?.type ?? 'gameplay_evidence', idempotencyKey: `live-evidence-source-${++submission}`,
    candidates: urls.map(url => ({ url }))
  });
  return { workflow, retrieve, query, submit };
}

// The frontend's reading of the question, as the served schema accepts it.
const semanticAssistance = {
  version: 'gaming-semantic-v2', topic: 'Expert Ventures', evidenceNeed: 'required',
  interpretation: 'Explain how to start Expert Ventures, the kinds of activities they involve, and the rewards for completing them.',
  evidenceRequirements: ['How to start an Expert Venture', 'Activities involved in Expert Ventures', 'Rewards for completing Expert Ventures']
};

// Synthetic pages. Their wording is authored for this suite. Their structure
// follows the public pages from the failed run: an official feature article
// with separate entry, gameplay and reward sections, an official launch post
// that defers details, a community guide, and a community reward page whose
// title coordinates "Classic" with "Expert" as kinds of Venture.
const official = 'https://www.swtor.com/info/news/game-update-8-0-features-difficulty-modes-and-two-new-ventures/';
const launch = 'https://www.swtor.com/info/news/game-update-8-0-masters-of-the-force-is-now-live/';
const guide = 'https://swtorista.com/articles/swtor-ventures-guide/';
const rewards = 'https://swtorista.com/articles/swtor-classic-and-expert-venture-rewards/';
const help = 'https://help.ea.com/en/articles/star-wars/star-wars-the-old-republic/ventures-and-difficulty-modes-guide/';
// Each official section keeps the public article's shape: entry prose, a
// stage sentence with a lead line and its counted list of objective
// categories, and a lead line with the rewards for completing one whole
// Venture. The Classic sections name a sibling subject with its own lists.
const section = {
  difficulty: '<h2>Difficulty Modes</h2><p>Game Update 8.0 adds selectable difficulty to the overworld. Players can switch '
    + 'between Story, Veteran and Master Mode outside of combat, and higher difficulty makes enemies hit harder.</p>'
    + '<p>Group content keeps its existing difficulty settings, and the overworld setting can be changed at any time.</p>',
  entry: '<h2>Classic &amp; Expert Ventures</h2><p>Subscribers can create Venture-specific characters. '
    + 'Players must create a new Venture character to take part. During character creation, players may choose to either '
    + 'create a Classic Venture character (Veteran Difficulty) or an Expert Venture character (Expert Difficulty).</p>',
  classicActivities: '<p>Players will progress the Classic Venture across 8 Stages.</p>'
    + '<p>Within each Stage players will need to complete Objectives which are split into 4 primary categories:</p>'
    + '<ul><li>Story</li><li>Exploration</li><li>Combat</li><li>General</li></ul>',
  activities: '<p>Players will progress the Expert Venture across 8 Stages.</p>'
    + '<p>Within each Stage players will need to complete Objectives which are split into 3 primary categories:</p>'
    + '<ul><li>Exploration</li><li>Heroic Missions</li><li>High Value Targets</li></ul>',
  gear: '<h2>Venture-specific Gear</h2><p>Venture characters find gear that is tuned for their Venture as they progress. '
    + 'This gear is bound to the Venture character and is replaced as the character levels.</p>',
  classicRewards: '<h2>Classic Ventures Rewards: Monarch</h2>'
    + '<p>For players who complete an entire Classic Venture, they will receive the following rewards for that Origin Story:</p>'
    + '<ul><li>&lt;Class&gt; Monarch Armor Set</li><li>&lt;Class&gt; Monarch Weapons</li></ul>',
  rewards: '<h2>Expert Ventures Rewards: Grand Monarch</h2>'
    + '<p>For players who complete an entire Expert Venture, they will receive the following rewards for that Origin Story:</p>'
    + '<ul><li>&lt;Class&gt; Grand Monarch Armor Set</li><li>&lt;Class&gt; Grand Monarch Weapons</li>'
    + '<li>&lt;Class&gt; Grand Monarch Throne Mount</li></ul>',
  faq: '<h2>FAQ</h2><p>Venture characters keep their Venture for as long as they stay in it. Leaving a Venture turns the '
    + 'character into a regular character, and that change cannot be undone.</p>'
};
type Section = keyof typeof section;
const draft = {
  entry: 'During character creation, players may choose to create an Expert Venture character.',
  activities: 'Expert Venture objectives are split into 3 primary categories: Exploration, Heroic Missions and High Value Targets.',
  rewards: 'Players who complete an entire Expert Venture receive the Grand Monarch Armor Set, Weapons and Throne Mount.'
};
const printed = {
  entry: 'During character creation, players may choose to either create a Classic Venture character (Veteran Difficulty) '
    + 'or an Expert Venture character (Expert Difficulty).',
  activities: 'Players will progress the Expert Venture across 8 Stages.\nWithin each Stage players will need to complete '
    + 'Objectives which are split into 3 primary categories:\nExploration\nHeroic Missions\nHigh Value Targets',
  rewards: 'For players who complete an entire Expert Venture, they will receive the following rewards for that Origin Story:\n'
    + '<Class> Grand Monarch Armor Set\n<Class> Grand Monarch Weapons\n<Class> Grand Monarch Throne Mount'
};
function page(title: string, body: string): string {
  return `<!doctype html><html><head><title>${title}</title></head><body><nav><a href="/">Home</a></nav>`
    + `<main><article>${body}</article></main></body></html>`;
}
function publishOfficial(omit: readonly Section[] = [], extraAnswer: string[] = []) {
  const body = (Object.keys(section) as Section[]).filter(key => !omit.includes(key)).map(key => section[key]).join('');
  pages.set(official, { html: page(`Game Update 8.0 Features: Difficulty Modes and Two New Ventures | ${game}`,
    '<h1>Game Update 8.0 Features: Difficulty Modes and Two New Ventures</h1>'
    + '<p>New features are coming to SWTOR in Game Update 8.0: difficulty modes and two new Ventures.</p>' + body),
  answer: [...(Object.keys(draft) as Array<keyof typeof draft>).filter(key => !omit.includes(key)).map(key => draft[key]),
    ...extraAnswer].join('\n') });
}
/** A community guide that names the game, starts with a creation choice and states its rewards in prose. */
function publishGuide(rewardsSentence?: string) {
  pages.set(guide, { html: page('SWTOR Ventures Guide',
    '<h1>SWTOR Ventures Guide</h1><p>Creating a SWTOR Expert Venture character starts a sequence of class objectives on Expert difficulty.</p>'
    + '<h2>How to Start</h2><p>When creating a new character, players can select an Expert Venture instead of the full campaign.</p>'
    + '<h2>Ventures</h2><p>Each class and difficulty mode has its own set of rewards, listed on the official article.</p>'
    + (rewardsSentence ? '<h2>Rewards</h2><p>' + rewardsSentence + '</p>' : '')),
  answer: ['When creating a new character, players can select an Expert Venture instead of the full campaign.',
    ...(rewardsSentence ? [rewardsSentence] : [])].join('\n') });
}
function publishLaunch() {
  pages.set(launch, { html: page(`Game Update 8.0: Masters of the Force is Now Live! | ${game}`,
    '<h1>Game Update 8.0: Masters of the Force is Now Live!</h1><p>Game Update 8.0 for Star Wars: The Old Republic is now live. '
    + 'Read the Game Update 8.0 features article to learn more about Ventures and difficulty modes.</p>'),
  answer: 'Game Update 8.0 is now live, and the features article explains Ventures.' });
}
const guideRewards = 'Each completed Expert Venture grants the Grand Monarch armor set, the Grand Monarch weapons and a Grand Monarch throne mount.';
const decisions = (result: GamingHybridResponse) => Object.fromEntries((result.candidates ?? []).map(candidate =>
  [candidate.url, { decision: candidate.decision, reasonCodes: candidate.reasonCodes }]));
const answerLines = (result: GamingHybridResponse) => result.answer?.response.split('\n\n') ?? [];
const cite = (result: GamingHybridResponse, url: string) =>
  '[' + ((result.answer?.sources.findIndex(source => source.url === url) ?? -1) + 1) + ']';
async function answer(urls: string[], overrides: Record<string, unknown> = {}) {
  const run = harness();
  const initial = await run.query(overrides);
  expect(initial.result).toMatchObject({ state: 'discovery_required', nextAction: 'search' });
  const final = await run.submit(initial.result, urls);
  if (final.result.state !== 'answer_ready') process.stderr.write(`LIVE_EVIDENCE_DIAGNOSTIC ${JSON.stringify(final.result)}\n`);
  return { run, initial: initial.result, result: final.result, statusCode: final.statusCode };
}

describe('live Gaming evidence coverage for a multi-part SWTOR question', () => {
  it('answers each part of the exact failed question from the validated official article', async () => {
    publishOfficial();
    const { result } = await answer([official]);
    expect(result).toMatchObject({ state: 'answer_ready', nextAction: 'answer', evidenceSelected: true, coverageSatisfied: true,
      missingCoverage: [] });
    expect(result.requirementSupport!.map(row => [row.requirement, row.evidenceIds.length > 0])).toEqual([
      ['requested topic 1', true], ['requested topic 2', true], ['requested topic 3', true]]);
    expect(result.answer!.sources.map(source => source.url)).toEqual([official]);
    // Each part is the acquired passage itself, cited to the page that states it.
    expect(answerLines(result)).toEqual(expect.arrayContaining([
      expect.stringContaining(printed.entry + ' [1]'), printed.activities + ' [1]', printed.rewards + ' [1]']));
    // The sibling Classic lists and unrelated sections are never offered as Expert facts.
    expect(result.answer!.response).not.toMatch(/Story\nExploration|Combat\nGeneral|Monarch Armor Set\n<Class> Monarch|Master Mode|regular character/u);
  });

  it('combines complementary passages from independently validated sources', async () => {
    publishOfficial(['rewards']);
    publishGuide(guideRewards);
    const { result } = await answer([official, guide]);
    expect(result).toMatchObject({ state: 'answer_ready', coverageSatisfied: true, evidenceSelected: true });
    expect(result.answer!.sources.map(source => source.url).sort()).toEqual([guide, official].sort());
    expect(result.answer!.response).toContain(printed.activities + ' ' + cite(result, official));
    expect(result.answer!.response).toContain(guideRewards + ' ' + cite(result, guide));
    expect(result.answer!.response).not.toContain('Grand Monarch Throne Mount');
  });

  it('withholds the answer when validated sources do not state one part', async () => {
    publishOfficial(['rewards']);
    publishGuide();
    const { result } = await answer([official, guide]);
    // Both pages are validated for the requested game. Neither states the rewards.
    expect(decisions(result)[official]).toEqual({ decision: 'eligible_for_ingestion', reasonCodes: ['VALIDATED_RELEVANT_CONTENT'] });
    expect(decisions(result)[guide]).toEqual({ decision: 'eligible_for_ingestion', reasonCodes: ['VALIDATED_RELEVANT_CONTENT'] });
    expect(result).toMatchObject({ state: 'discovery_required', reason: 'QUESTION_COVERAGE_INSUFFICIENT',
      coverageSatisfied: false, missingCoverage: ['requested topic 3'] });
    expect(result.answer).toBeUndefined();
  });

  it('answers from validated sources when a coordinated Classic and Expert title is rejected', async () => {
    publishOfficial();
    pages.set(rewards, { html: page('SWTOR Classic and Expert Venture Rewards',
      '<h1>SWTOR Classic and Expert Venture Rewards</h1><p>Ventures arrive in Star Wars: The Old Republic Game Update 8.0.</p>'
      + '<p>' + guideRewards + '</p>'), answer: guideRewards });
    const { result } = await answer([rewards, official]);
    expect(result).toMatchObject({ state: 'answer_ready', coverageSatisfied: true });
    // Pins a known limitation: the generic "Classic" edition qualifier in
    // a title still reads this SWTOR page as another edition. It never
    // reaches the answer, and it does not block the validated article.
    expect(decisions(result)[rewards]).toMatchObject({ decision: 'rejected', reasonCodes: ['GAME_MISMATCH'] });
    expect(result.answer!.sources.map(source => source.url)).toEqual([official]);
  });

  it('rejects an explicitly different game and never cites it', async () => {
    const other = 'https://example-wow-guides.com/delves-rewards/';
    pages.set(other, { html: page('World of Warcraft Delves Rewards',
      '<h1>World of Warcraft Delves Rewards</h1><p>Delves are a new activity in World of Warcraft.</p>'
      + '<p>' + guideRewards + '</p>'), answer: guideRewards });
    const { result } = await answer([other]);
    expect(decisions(result)[other]).toMatchObject({ decision: 'rejected', reasonCodes: ['GAME_MISMATCH'] });
    expect(result.state).not.toBe('answer_ready');
    expect(result.answer).toBeUndefined();
  });

  it('treats a page without game identity as unverified, not as another game', async () => {
    const anonymous = 'https://example-guides.com/ventures/';
    pages.set(anonymous, { html: page('Ventures Guide', '<h1>Ventures Guide</h1>' + section.entry + section.activities + section.rewards),
      answer: Object.values(draft).join('\n') });
    const { result } = await answer([anonymous]);
    const rejected = decisions(result)[anonymous];
    expect(rejected.decision).toBe('rejected');
    expect(rejected.reasonCodes).toContain('GAME_IDENTITY_UNVERIFIED');
    expect(rejected.reasonCodes).not.toContain('GAME_MISMATCH');
    expect(result.answer).toBeUndefined();
  });

  it('never delivers an unsupported reward claim', async () => {
    publishOfficial([], ['Expert Ventures also award 5,000 Cartel Coins and a Legendary Status title.']);
    const { result } = await answer([official]);
    expect(result).toMatchObject({ state: 'answer_ready', coverageSatisfied: true });
    // The drafted claim has no acquired passage, so nothing prints it.
    expect(result.answer!.response).not.toMatch(/Cartel Coins|Legendary Status/u);
    for (const line of answerLines(result)) expect(line).toMatch(/ \[1\]$/u);
  });

  it('rejects a selection of a passage that was never offered', async () => {
    publishOfficial();
    finalSelection = catalog => JSON.stringify({ claims: [...catalog.map(gamingPassageClaim),
      { ...gamingPassageClaim(catalog[0]), evidenceId: 'evidence_fabricated_reward_claim' }] });
    const { result } = await answer([official]);
    expect(result).toMatchObject({ state: 'temporarily_unavailable', reason: 'INVALID_GENERATED_ANSWER', nextAction: 'stop' });
    expect(result.answer).toBeUndefined();
  });

  it('rejects a selection bound to another passage subject', async () => {
    publishOfficial(['rewards']);
    publishGuide(guideRewards);
    finalSelection = catalog => JSON.stringify({ claims: catalog.map((row, index) => ({ ...gamingPassageClaim(row),
      subjectId: index === 0 ? 'subject_not_offered' : row.subjectId })) });
    const { result } = await answer([official, guide]);
    expect(result).toMatchObject({ state: 'temporarily_unavailable', reason: 'INVALID_GENERATED_ANSWER', nextAction: 'stop' });
    expect(result.answer).toBeUndefined();
  });

  it('withholds the answer when validated sources contradict each other on a requested part', async () => {
    publishOfficial();
    const officialPage = pages.get(official)!;
    officialPage.html = officialPage.html.replace('</article>',
      '<p>You cannot start an Expert Venture on an existing character.</p></article>');
    publishGuide(guideRewards);
    const guidePage = pages.get(guide)!;
    guidePage.html = guidePage.html.replace('</article>', '<p>You can start an Expert Venture on an existing character.</p></article>');
    const { result } = await answer([official, guide]);
    expect(decisions(result)[official]).toMatchObject({ decision: 'eligible_for_ingestion' });
    expect(decisions(result)[guide]).toMatchObject({ decision: 'eligible_for_ingestion' });
    // Neither side is delivered as a fact.
    expect(result).toMatchObject({ reason: 'CONTRADICTORY_EVIDENCE', nextAction: 'stop', evidenceSelected: false });
    expect(result.answer).toBeUndefined();
  });

  it('prints differing reward statements only verbatim under their own citation', async () => {
    // Pins a known limitation: differing reward lists are not detected as a
    // material conflict. Delivery stays verbatim and cited, never merged.
    publishOfficial();
    publishGuide('Each completed Expert Venture grants the Silver Monarch armor set and a Monarch banner.');
    const { result } = await answer([official, guide]);
    expect(result.state).toBe('answer_ready');
    for (const line of answerLines(result).filter(text => /Monarch/u.test(text))) {
      const silver = line.includes('Silver Monarch');
      expect(line.endsWith(' ' + cite(result, silver ? guide : official))).toBe(true);
      expect(silver && line.includes('Grand Monarch')).toBe(false);
    }
  });

  it('answers from the validated article when another source times out', async () => {
    publishOfficial();
    pages.set(help, { html: page(`Ventures and Difficulty Modes Guide | ${game}`, section.entry), timeout: true });
    const { result } = await answer([help, official]);
    expect(decisions(result)[help]).toMatchObject({ decision: 'rejected', reasonCodes: ['SOURCE_TIMEOUT'] });
    expect(result).toMatchObject({ state: 'answer_ready', coverageSatisfied: true });
    expect(result.answer!.sources.map(source => source.url)).toEqual([official]);
  });

  it('stops when the recovery budget is spent without an answer', async () => {
    publishLaunch();
    publishGuide();
    const run = harness();
    const initial = await run.query();
    const first = await run.submit(initial.result, [launch]);
    expect(first.result).toMatchObject({ state: 'discovery_required', nextAction: 'search', reason: 'QUESTION_COVERAGE_INSUFFICIENT' });
    expect(first.result.discovery).toMatchObject({ recoveryRemaining: 1 });
    const second = await run.submit(first.result, [guide]);
    expect(second.result).toMatchObject({ nextAction: 'stop', reason: 'QUESTION_COVERAGE_INSUFFICIENT', coverageSatisfied: false });
    expect(second.result.discovery?.recoveryRemaining ?? 0).toBe(0);
    expect(second.result.answer).toBeUndefined();
  });

  it('never answers how to start from a disputed choice or a pointer to another article', async () => {
    for (const replacement of ['It is a common myth that you select an Expert Venture character during character creation.',
      'Read the Game Update 8.0 launch article to learn how to create an Expert Venture character during character creation.']) {
      publishOfficial();
      const officialPage = pages.get(official)!;
      officialPage.html = officialPage.html.replace(section.entry, `<h2>Classic &amp; Expert Ventures</h2><p>${replacement}</p>`);
      const { result } = await answer([official]);
      expect(result).toMatchObject({ state: 'discovery_required', nextAction: 'search', reason: 'QUESTION_COVERAGE_INSUFFICIENT',
        coverageSatisfied: false, missingCoverage: ['requested topic 1'] });
      expect(result.answer).toBeUndefined();
    }
  });

  it('treats a status or a pointer as no statement of the activities or rewards', async () => {
    publishOfficial();
    const officialPage = pages.get(official)!;
    officialPage.html = officialPage.html.replace(section.activities, '<p>Expert Venture objectives are not yet known.</p>')
      .replace(section.rewards, '<h2>Expert Ventures Rewards</h2><p>Expert Venture rewards are listed below.</p>');
    const { result } = await answer([official]);
    expect(result).toMatchObject({ state: 'discovery_required', nextAction: 'search', coverageSatisfied: false,
      missingCoverage: ['requested topic 2', 'requested topic 3'] });
    expect(result.answer).toBeUndefined();
  });

  it('prints a reward list with the limit that follows it', async () => {
    const limit = 'These rewards are only granted to players with an active subscription.';
    publishOfficial();
    const officialPage = pages.get(official)!;
    officialPage.html = officialPage.html.replace(section.faq, `<p>${limit}</p>${section.faq}`);
    const { result } = await answer([official]);
    expect(result).toMatchObject({ state: 'answer_ready', coverageSatisfied: true });
    expect(answerLines(result)).toContain(`${printed.rewards}\n${limit} [1]`);
  });

  it('withholds the answer when the only reward passage cannot be printed with its limit', async () => {
    publishOfficial(['rewards']);
    publishGuide(guideRewards + ' This reward is only available in Game Update 8.0.');
    const { result } = await answer([official, guide]);
    // Every part is covered, but no passage prints the reward with its limit,
    // so the answer stops before the provider is called.
    expect(result).toMatchObject({ state: 'temporarily_unavailable', reason: 'INVALID_GENERATED_ANSWER', nextAction: 'stop',
      coverageSatisfied: true });
    expect(mockTrinity).not.toHaveBeenCalled();
    expect(result.answer).toBeUndefined();
  });

  it('keeps the version qualification of a version-bound question', async () => {
    publishOfficial();
    const { result } = await answer([official], { version: '8.0' });
    expect(result).toMatchObject({ state: 'answer_ready', coverageSatisfied: true });
    expect(result.answer!.response).toMatch(/^This answer uses the cited documentation for version 8\.0 only\./u);
    expect(result.answer!.response).toContain(printed.rewards + ' [1]');
  });
});
