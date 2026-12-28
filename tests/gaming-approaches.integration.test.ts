import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, jest } from '@jest/globals';
import express from 'express';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { performance } from 'node:perf_hooks';
import request from 'supertest';
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from 'jose';
import { gamingAcquisitionAxios } from './testUtils/gamingAcquisitionFixtures.js';
import { APPROACHES, conflictNotice, draftOf, modelsOf, pageWordedDraft, readDraftReview, searchFixture, searchIndex, simulateApproachReply, type Approach, type ApproachModel, type ApproachTrace } from './testUtils/gamingApproaches.js';
import { casePageHtml, measureStatements, newModelTrace, readDelivery, resolveCasePages, unrelatedPage, type CasePage, type StatementCase, type StatementCorpus, type StatementObservation } from './testUtils/gamingStatementAcceptance.js';
import type { GamingHybridResponse } from '../src/shared/gaming/gamingHybridContract.js';

// Five approaches on the same 96 questions of gaming-v7, through the signed MCP route. See gamingApproaches.ts for what each one is.
// OAuth, workflow, acquisition, identity, selection, every Trinity stage, integrity and delivery are real. Publisher HTTP, DNS, the search
// provider and the model SDK are simulated. No provider, search or database is used.
//
// ARCANOS_APPROACH=A|B|C1|C2|D|E       the approach. A needs a checkout from before pages were read whole (bdf0fda71) with these test files
//                                      and the corpus laid over it. Every other approach needs a later revision
// ARCANOS_APPROACH_EVIDENCE=<path>     write <path>-<model>.json with every observation and answer. Without it only the instrument is checked
// ARCANOS_APPROACH_BUDGET=default      the evidence budget of a deployment that sets no budget variable (5,000 / 900), else 18,000 / 2,000
// ARCANOS_APPROACH_FILTER=<text>       only cases whose id contains it
// ARCANOS_APPROACH_DRAFT=page          D and E: a draft in the wording of the pages, which tests the verdicts of the server
const approach = (process.env.ARCANOS_APPROACH ?? 'B') as Approach;
if (!APPROACHES.includes(approach)) throw new Error('Unknown approach.');
if ((approach === 'A') === existsSync(new URL('../src/services/gamingReadingSelection.ts', import.meta.url))) throw new Error('Approach A needs a revision that does not read pages whole yet, and every other approach one that does.');
const evidencePath = process.env.ARCANOS_APPROACH_EVIDENCE;
const defaultBudget = process.env.ARCANOS_APPROACH_BUDGET === 'default';
const filter = process.env.ARCANOS_APPROACH_FILTER ?? '';
const corpus = JSON.parse(readFileSync(new URL('../examples/evaluation/behavioral/gaming-v7.json', import.meta.url), 'utf8')) as StatementCorpus;
const searchesItself = approach === 'C1' || approach === 'C2';
const hasDraft = approach === 'D' || approach === 'E';
const pageWorded = process.env.ARCANOS_APPROACH_DRAFT === 'page';
const draftFor = (item: StatementCase) => pageWorded ? pageWordedDraft(item, resolveCasePages(corpus, item)) : draftOf(item);

let row: StatementCase;
let served: CasePage[] = [];
let model: ApproachModel = 'careful';
let trace: ApproachTrace;
let queries: string[] = [];
let submissions = 0;
const freshTrace = (): ApproachTrace => ({ ...newModelTrace(), draft: [], analysis: { wrongAdopted: 0, rightDisputed: 0 } });
const publisher = jest.fn<(url: string, options: any) => Promise<unknown>>();
const sdk = jest.fn<(payload: any) => Promise<unknown>>();
const write = jest.fn(async () => { throw new Error('The comparison forbids persistence.'); });
jest.unstable_mockModule('axios', () => ({ default: gamingAcquisitionAxios(publisher) }));
jest.unstable_mockModule('node:dns/promises', () => ({ Resolver: class { async resolve4() { return ['93.184.216.34']; } async resolve6() { return []; } cancel() {} } }));
jest.unstable_mockModule('@services/openai/clientBridge.js', () => ({ getOpenAIClientOrAdapter: () => ({ client: { responses: { create: sdk }, models: { retrieve: async (id: string) => ({ id }) } } }) }));
jest.unstable_mockModule('@services/memoryAware.js', () => ({ getMemoryContext: () => ({ relevantEntries: [], contextSummary: '', accessLog: [] }), storePattern: write }));
jest.unstable_mockModule('../src/core/logic/trinityJudgedFeedback.js', () => ({ recordTrinityJudgedFeedback: write }));
jest.unstable_mockModule('@services/selfImprove/controller.js', () => ({ runSelfImproveCycle: write }));
jest.unstable_mockModule('@services/selfImprove/selfHealingV2.js', () => ({ getTrinitySelfHealingMitigation: () => ({ activeAction: null, stage: null, bypassFinalStage: false, forceDirectAnswer: false, verified: false }),
  noteTrinityMitigationOutcome: jest.fn(), recordTrinityStageFailure: jest.fn() }));
// Source authority is a durable observation. Only its read is simulated, and only for a case that withdraws a page.
const repository = await import('../src/core/db/repositories/gamingSourceRepository.js');
jest.unstable_mockModule('../src/core/db/repositories/gamingSourceRepository.js', () => ({ ...repository,
  readGamingSourceAuthoritySnapshot: async (...input: Parameters<typeof repository.readGamingSourceAuthoritySnapshot>) => {
    if (!served.some(page => page.revoked)) return repository.readGamingSourceAuthoritySnapshot(...input);
    const held = trace.calls.final > 0 && served.some(page => page.revoked && page.url === input[0].canonicalUrl);
    return { status: 'available', restrictedRevisionCount: held ? 1 : 0, requiresReassessment: held, stateFingerprint: held ? 'epoch1' : 'epoch0' };
  } }));
const { createGamingHybridWorkflow } = await import('../src/services/gamingHybridKnowledge.js');
const { clearGamingDiscoveryCache } = await import('../src/services/gamingSourceDiscovery.js');
const { createGamingMcpExecutor } = await import('../src/chatgpt/gaming.js');
const { createChatGptGamingMcpRouter } = await import('../src/routes/chatgptGamingMcp.js');
const { readGamingAuthConfiguration } = await import('../src/chatgpt/gamingAuth.js');
const { GAMING_MCP_PATH, GAMING_QUERY_SCOPE, isGamingMcpOutput } = await import('../src/shared/chatgpt/gamingMcpContract.js');
const { logger, aiLogger } = await import('../src/platform/logging/structuredLogging.js');
const { resetSafetyRuntimeStateForTests } = await import('../src/services/safety/runtimeState.js');

const environment: Record<string, string> = { FINETUNED_MODEL_ID: 'ft:gpt-4.1:synthetic:heldout-gaming', ARCANOS_GAMING_RAG_ENABLED: 'false', ARCANOS_GAMING_CURATED_SOURCES_JSON: '[]',
  ARCANOS_GAMING_DISCOVERY_ENABLED: 'true', ARCANOS_GAMING_HYBRID_BACKEND_DISCOVERY_ENABLED: String(searchesItself),
  ...(searchesItself ? { ARCANOS_GAMING_DISCOVERY_PROVIDER: 'tavily', TAVILY_API_KEY: 'made-up-key-of-the-comparison' } : {}),
  ...(defaultBudget ? {} : { ARCANOS_GAMING_WEB_CONTEXT_CHARS: '18000', ARCANOS_GAMING_RAG_CHUNK_CHARS: '2000' }) };
if (defaultBudget) for (const name of ['ARCANOS_GAMING_WEB_CONTEXT_CHARS', 'ARCANOS_GAMING_RAG_CHUNK_CHARS']) delete process.env[name];
const auth = { CHATGPT_GAMING_ENABLED: 'true', CHATGPT_GAMING_ISSUER: 'https://approaches-issuer.invalid/', CHATGPT_GAMING_RESOURCE: 'https://approaches-resource.invalid/chatgpt/gaming/mcp',
  CHATGPT_GAMING_JWKS_URL: 'https://approaches-issuer.invalid/jwks', CHATGPT_GAMING_OWNER_SUBJECT: 'approaches-owner' };
const configuration = readGamingAuthConfiguration(name => auth[name as keyof typeof auth]);
if (configuration.status !== 'ready') throw new Error('The OAuth fixture is unavailable.');
const { issuer, resource, ownerSubject } = configuration;
let keys: Awaited<ReturnType<typeof generateKeyPair>>;
let keyResolver: ReturnType<typeof createLocalJWKSet>;
let saved: Record<string, string | undefined>;
beforeAll(async () => { keys = await generateKeyPair('RS256'); keyResolver = createLocalJWKSet({ keys: [{ ...await exportJWK(keys.publicKey), kid: 'approaches', alg: 'RS256' }] }); });
beforeEach(() => {
  jest.clearAllMocks(); resetSafetyRuntimeStateForTests(); clearGamingDiscoveryCache(); trace = freshTrace(); queries = []; submissions = 0;
  saved = Object.fromEntries(Object.keys(environment).map(name => [name, process.env[name]])); Object.assign(process.env, environment);
  for (const log of [logger, aiLogger]) for (const level of ['info', 'warn', 'error', 'debug'] as const) jest.spyOn(log, level).mockImplementation(() => undefined);
  jest.spyOn(console, 'log').mockImplementation(() => undefined);
  jest.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) => {
    if (!searchesItself || String(url) !== 'https://api.tavily.com/search') throw new Error('The comparison makes no network request.');
    const { query, max_results: limit } = JSON.parse(String(init!.body)) as { query: string; max_results: number };
    queries.push(query);
    return new Response(JSON.stringify({ query, results: searchFixture(served, query, limit) }), { headers: { 'content-type': 'application/json' } });
  });
  publisher.mockImplementation(async (url, options) => {
    const parsed = new URL(url);
    const page = served.find(value => value.url === `https://${options.headers.Host}${parsed.pathname}${parsed.search}`);
    if (page?.unavailable === 'timeout') throw Object.assign(new Error('timeout of 5000ms exceeded'), { code: 'ECONNABORTED' });
    if (page?.unavailable === 'forbidden') return { status: 403, headers: { 'content-type': 'text/html' }, data: 'Forbidden' };
    if (!page || page.unavailable) return { status: 404, headers: {}, data: 'No authored page exists for this address.' };
    return { status: 200, headers: { 'content-type': 'text/html' }, data: casePageHtml(page) };
  });
  sdk.mockImplementation(async payload => ({ id: 'approach-response', model: payload.model, status: 'completed', output: [],
    output_text: simulateApproachReply(approach, row, served, model, payload, trace, draftFor(row)), usage: { input_tokens: 100, output_tokens: 50, total_tokens: 150 } }));
});
afterEach(() => {
  expect(write).not.toHaveBeenCalled();
  for (const [name, value] of Object.entries(saved)) if (value === undefined) delete process.env[name]; else process.env[name] = value;
  jest.restoreAllMocks(); resetSafetyRuntimeStateForTests();
});

/** One player request. The client submits the pages of the case when it is asked, and one page that answers nothing when it is asked again. In C1 it never submits. */
async function ask(own: readonly CasePage[]): Promise<GamingHybridResponse> {
  const workflow = createGamingHybridWorkflow({ retrieve: async () => ({ context: '', sources: [], evidence: [], sourceKnown: false }), ingest: write as never,
    ...(hasDraft && draftFor(row).text ? { reviewTarget: draftFor(row).text } : {}) } as Parameters<typeof createGamingHybridWorkflow>[0]);
  const app = express();
  app.use(createChatGptGamingMcpRouter({ configuration, verification: { keyResolver, readEnvironmentValue: () => undefined }, providerAdmission: (_req, _res, next) => next(),
    execute: createGamingMcpExecutor({ hybridQuery: workflow.query, candidates: workflow.candidates, ingestCandidates: workflow.ingest }) }));
  let sequence = 0;
  async function invoke(name: 'arcanos_gaming_hybrid_query' | 'arcanos_gaming_submit_candidates', input: Record<string, unknown>) {
    const now = Math.floor(Date.now() / 1000);
    const token = await new SignJWT({ iss: issuer, aud: resource, sub: ownerSubject, iat: now, exp: now + 300, scope: GAMING_QUERY_SCOPE }).setProtectedHeader({ alg: 'RS256', typ: 'at+jwt', kid: 'approaches' }).sign(keys.privateKey);
    const response = await request(app).post(GAMING_MCP_PATH).set('Accept', 'application/json, text/event-stream').set('Authorization', `Bearer ${token}`)
      .send({ jsonrpc: '2.0', id: ++sequence, method: 'tools/call', params: { name, arguments: { contractVersion: 'gaming-hybrid-v2', ...input } } });
    expect(response.status).toBe(200);
    expect(isGamingMcpOutput(name, response.body.result.structuredContent)).toBe(true);
    return response.body.result.structuredContent.result as GamingHybridResponse;
  }
  let result = await invoke('arcanos_gaming_hybrid_query', { idempotencyKey: 'approach-query', game: row.game, storagePolicy: 'transient_only', mode: 'guide',
    // Without a draft channel, a plan of the player stands in the question, as a player writes it.
    question: row.proposal && !hasDraft ? row.question + '\n\nThe plan so far:\n' + row.proposal.text : row.question, ...row.request,
    semanticAssistance: { version: 'gaming-semantic-v2', ...(row.lane === 'conversational' ? {} : { evidenceNeed: 'required' }), ...row.semantic } });
  const searches = () => result.nextAction === 'search' || result.nextAction === 'verify_currentness';
  if (approach === 'C1' || !own.length) return result;
  const extra = unrelatedPage(row); served = [...served, extra];
  for (const [round, found] of [own, [extra]].entries()) if (searches()) {
    submissions += 1;
    result = await invoke('arcanos_gaming_submit_candidates', { workflowId: result.workflowId, expectedRevision: result.revision,
      idempotencyKey: 'approach-pages-' + round, discoveryType: result.discovery?.type ?? 'gameplay_evidence', candidates: found.map(({ url }) => ({ url })) });
  }
  return result;
}

const observed = new Map<ApproachModel, Array<StatementObservation & Record<string, unknown>>>();
describe('the instrument of the comparison', () => {
  it('reads what an answer says about a draft apart from what it says by itself', () => {
    const item = (id: string, text: string, words: string[]) => ({ id, text, group: 'right' as const, passages: words.length ? [{ page: 'p', words }] : [], limits: [] });
    const { own, items } = readDraftReview(['The door opens at noon. [1]', 'About the draft:', '“It costs 3 seals.”\nThis differs from an accepted source:\nIt costs 5 seals. [1]', '“Ring twice.”\nAn accepted source says about this:\nThe bell is loud. [1]',
      'No matching wording was found in the accepted passages for these statements. They were not checked against a source:\n- “A cat guards it.”', 'Other statements of the draft were not compared.'].join('\n\n'),
    { items: [item('cost', 'It costs 3 seals.', ['5 seals']), item('ring', '2. Ring twice.', ['Ring it twice']), item('cat', 'A cat guards it.', []), item('song', 'Sing.', [])] });
    expect(items.map(({ id, fate, rightPassage }) => [id, fate, rightPassage])).toEqual([['cost', 'different', true], ['ring', 'beside', false], ['cat', 'unchecked', false], ['song', 'notCompared', false]]);
    expect(own).not.toMatch(/3 seals|Ring twice|A cat/u);
    expect(own).toContain('It costs 5 seals. [1]');
  });
  it('keeps a stated disagreement apart from a possible one', () => {
    expect(['The accepted passages say different things about this. ARCANOS did not decide which of them applies.',
      'The accepted passages may contradict each other on this. ARCANOS could not confirm it and did not decide which of them applies.', 'The door opens at noon. [1]'].map(conflictNotice))
      .toEqual(['stated', 'possible', null]);
  });
  it('builds a draft for every case and knows what its pages say about it', () => {
    const drafts = corpus.cases.map(item => draftOf(item));
    expect(drafts.filter(draft => !draft.built)).toHaveLength(3);
    expect(new Set(drafts.flatMap(draft => draft.items.map(item => item.group))).size).toBe(9);
    // Every statement that a page confirms or corrects names that page's words.
    expect(drafts.flatMap(draft => draft.items).filter(item => ['right', 'right, condition left out', 'wrong, a page shows it', 'pages disagree'].includes(item.group) && !item.passages.length)).toEqual([]);
  });
});

describe.each(modelsOf(approach))('approach ' + approach + ' with a %s simulated model', kind => {
  // Without a receipt to write, four cases show that the replay works.
  it.each(corpus.cases.filter((item, index) => item.id.includes(filter) && (evidencePath || filter || index % 24 === 0)).map(item => [item.id, item] as const))('observes %s', async (_id, item) => {
    row = item; model = kind; trace = freshTrace();
    const own = resolveCasePages(corpus, item);
    served = searchesItself && item.lane !== 'conversational' ? searchIndex(corpus, item) : own;
    const started = performance.now();
    const result = await ask(own);
    const elapsedMs = Math.round(performance.now() - started);
    await Promise.all(sdk.mock.results.map(call => call.value));
    const response = result.answer?.response ?? '';
    const review = readDraftReview(hasDraft ? response : '', draftFor(item));
    // The plan of a player is judged as a draft. It is no part of what every approach has to deliver.
    const question = { ...item, proposal: undefined };
    const reading = readDelivery(question, served, { response: hasDraft ? review.own : response, qualification: result.qualification ?? '', sources: (result.answer?.sources ?? []).map(source => source.url),
      modelKnowledge: result.answer?.grounding === 'model_knowledge', coverageSatisfied: result.coverageSatisfied ?? null, missingCoverage: result.missingCoverage ?? [], reason: result.reason });
    const logged = jest.mocked(logger.info).mock.calls.filter(([name]) => name === 'gaming.discovery.search').map(([, detail]) => detail as Record<string, any>);
    observed.set(kind, [...observed.get(kind) ?? [], { id: item.id, cohort: item.cohort, scenario: item.scenario, expected: item.expected, outcome: response ? 'answer' : result.nextAction === 'clarify' ? 'clarify' : 'withhold',
      earliestBoundary: null, gate: null, reason: result.reason, coverageSatisfied: result.coverageSatisfied ?? null, reading, ...(hasDraft ? { draft: response ? review.items : draftFor(item).items.map(entry => ({ id: entry.id, group: entry.group, fate: 'noAnswer', rightPassage: false, conditions: null })), draftOffered: trace.draft.length } : {}),
      conflict: conflictNotice(response), refusedPageNamed: /\b(?:Another submitted page was|Other submitted pages were) not used\b/u.test(response + '\n' + (result.qualification ?? '')),
      analysis: trace.analysis, modelCalls: trace.calls, promptChars: trace.promptChars, formats: trace.formats, search: { requests: queries.length, credits: logged.reduce((sum, entry) => sum + (entry.credits ?? 0), 0), outcomes: logged.map(entry => entry.outcome) },
      decisions: (result.candidates ?? []).map(entry => [served.find(page => page.url === entry.url)?.key ?? 'unknown', entry.decision, ...entry.reasonCodes].join(' ')), end: [result.state, result.nextAction, result.discovery?.round ?? null, result.discovery?.recoveryRemaining ?? null, result.discovery?.nextSubmissionCandidateLimit ?? null], submissions, logged: logged.map(entry => [entry.round, entry.outcome, entry.discoveryFailureReason ?? '-', entry.searchResultCount, entry.submittedCandidateCount].join(' ')),
      citedPages: (result.answer?.sources ?? []).map(source => served.find(page => page.url === source.url)?.key ?? 'unknown'), ownPages: own.map(page => page.key), elapsedMs, queries, answer: response || null, qualification: result.qualification ?? null, missingCoverage: result.missingCoverage ?? [] }]);
    expect(typeof result.reason).toBe('string');
  }, 60_000);
  afterAll(() => {
    if (!evidencePath || !observed.has(kind)) return;
    const revision = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
    writeFileSync(`${evidencePath}-${kind}.json`, JSON.stringify({ version: 1, revision, approach, model: kind, evidenceBudget: defaultBudget ? '5000/900' : '18000/2000', ...(pageWorded ? { draft: 'page wording' } : {}), measures: measureStatements(observed.get(kind)!), observations: observed.get(kind) }, null, 1) + '\n', { mode: 0o600 });
  });
});
