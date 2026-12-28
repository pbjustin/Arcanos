import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, jest } from '@jest/globals';
import express from 'express';
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { performance } from 'node:perf_hooks';
import request from 'supertest';
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from 'jose';
import { readBehavioralAdapter, readBehavioralRuntime, verifyBehavioralCorpus, verifyBehavioralSeal } from '../scripts/evaluation/behavioral.mjs';
import { gamingAcquisitionAxios } from './testUtils/gamingAcquisitionFixtures.js';
import { casePageHtml, measureStatements, newModelTrace, readDelivery, requiredItems, resolveCasePages, simulateModelReply, statementCorpusProblems, unrelatedPage,
  type CasePage, type ModelManner, type ModelTrace, type StatementCase, type StatementCorpus, type StatementObservation } from './testUtils/gamingStatementAcceptance.js';
import type { GamingHybridResponse } from '../src/shared/gaming/gamingHybridContract.js';

// The seventh Gaming corpus through the signed MCP route, statement by statement.
//
// OAuth, MCP schemas, the hybrid workflow, protected acquisition, extraction, identity, CLEAR, coverage, evidence
// selection, every Trinity stage, honesty, answer integrity and delivery are real. Publisher HTTP and DNS, the model
// SDK, one durable authority read and persistence sinks are simulated. No provider, search or database is used, so a
// receipt shows what the backend does with a reply, not how often a model gives it.
//
// Every case runs with a careful and with a careless simulated model. Without a variable the suite checks the form of
// the corpus and that the replay itself works. It does not judge the outcomes: a receipt does.
//
// ARCANOS_V7_EVIDENCE=<path without extension>  write <path>-careful.json and <path>-careless.json
// ARCANOS_V7_ANSWERS=1|full                     keep delivered answers in them, and with full also every offered passage
// ARCANOS_V7_FILTER=<text>                      only cases whose id contains it
// ARCANOS_V7_ROUNDS=2                           answer a second search request too, with one unrelated page of the game.
//                                               The backend reads whole pages only after its last search round
// ARCANOS_V7_BUDGET=default                     the evidence budget of a deployment that sets no budget variable
// ARCANOS_V7_DRAFTS=1                           hand the proposal of a case to the isolated draft review, which no public
//                                               route reaches. Without it the proposal stands in the question, as a player writes it
// ARCANOS_GAMING_PAGE_INTRODUCTIONS_ENABLED     the switch of the backend itself. A receipt names it when it is on
// ARCANOS_V7_HOLDOUT=<file>                     replay one sealed half instead. Its digest must match the committed seal,
//                                               and its receipt never holds text
// ARCANOS_BEHAVIORAL_RUNTIME_SHA, ARCANOS_BEHAVIORAL_WORKTREE_DIGEST  as for the frozen corpora v1 to v6
const examples = new URL('../examples/evaluation/behavioral/', import.meta.url);
const readExample = (name: string) => JSON.parse(readFileSync(new URL(name, examples), 'utf8'));
const visible = readExample('gaming-v7.json') as StatementCorpus;
const freeze = readExample('gaming-v7.freeze.json');
const holdoutFile = process.env.ARCANOS_V7_HOLDOUT;
const holdoutText = holdoutFile ? readFileSync(holdoutFile, 'utf8') : undefined;
const corpus = holdoutText === undefined ? visible : JSON.parse(holdoutText) as StatementCorpus;
const evidencePath = process.env.ARCANOS_V7_EVIDENCE;
const keepText = holdoutText === undefined ? process.env.ARCANOS_V7_ANSWERS : undefined;
const filter = process.env.ARCANOS_V7_FILTER ?? '';
const searchRounds = process.env.ARCANOS_V7_ROUNDS === '2' ? 2 : 1;
const defaultBudget = process.env.ARCANOS_V7_BUDGET === 'default';
const pageIntroductions = process.env.ARCANOS_GAMING_PAGE_INTRODUCTIONS_ENABLED === 'true';

let row: StatementCase;
let pages: CasePage[] = [];
let manner: ModelManner = 'careful';
let trace: ModelTrace = newModelTrace();
const publisher = jest.fn<(url: string, options: any) => Promise<unknown>>();
const sdk = jest.fn<(payload: any) => Promise<unknown>>();
const write = jest.fn(async () => { throw new Error('The replay forbids persistence.'); });
jest.unstable_mockModule('axios', () => ({ default: gamingAcquisitionAxios(publisher) }));
jest.unstable_mockModule('node:dns/promises', () => ({ Resolver: class {
  async resolve4() { return ['93.184.216.34']; }
  async resolve6() { return []; }
  cancel() {}
} }));
jest.unstable_mockModule('@services/openai/clientBridge.js', () => ({
  getOpenAIClientOrAdapter: () => ({ client: { responses: { create: sdk }, models: { retrieve: async (id: string) => ({ id }) } } })
}));
jest.unstable_mockModule('@services/memoryAware.js', () => ({
  getMemoryContext: () => ({ relevantEntries: [], contextSummary: '', accessLog: [] }), storePattern: write
}));
jest.unstable_mockModule('../src/core/logic/trinityJudgedFeedback.js', () => ({ recordTrinityJudgedFeedback: write }));
jest.unstable_mockModule('@services/selfImprove/controller.js', () => ({ runSelfImproveCycle: write }));
jest.unstable_mockModule('@services/selfImprove/selfHealingV2.js', () => ({
  getTrinitySelfHealingMitigation: () => ({ activeAction: null, stage: null, bypassFinalStage: false, forceDirectAnswer: false, verified: false }),
  noteTrinityMitigationOutcome: jest.fn(), recordTrinityStageFailure: jest.fn()
}));
// Source authority is a durable observation. Only its read is simulated, and only for a case that withdraws a page.
const repository = await import('../src/core/db/repositories/gamingSourceRepository.js');
jest.unstable_mockModule('../src/core/db/repositories/gamingSourceRepository.js', () => ({ ...repository,
  readGamingSourceAuthoritySnapshot: async (...input: Parameters<typeof repository.readGamingSourceAuthoritySnapshot>) => {
    if (!pages.some(page => page.revoked)) return repository.readGamingSourceAuthoritySnapshot(...input);
    const held = trace.calls.final > 0 && pages.some(page => page.revoked && page.url === input[0].canonicalUrl);
    return { status: 'available', restrictedRevisionCount: held ? 1 : 0, requiresReassessment: held, stateFingerprint: held ? 'epoch1' : 'epoch0' };
  }
}));

const { createGamingHybridWorkflow } = await import('../src/services/gamingHybridKnowledge.js');
const { evaluateGamingHybridCandidates } = await import('../src/services/gamingHybridCandidates.js');
const { clearGamingDiscoveryCache } = await import('../src/services/gamingSourceDiscovery.js');
const { createGamingMcpExecutor } = await import('../src/chatgpt/gaming.js');
const { createChatGptGamingMcpRouter } = await import('../src/routes/chatgptGamingMcp.js');
const { readGamingAuthConfiguration } = await import('../src/chatgpt/gamingAuth.js');
const { GAMING_MCP_PATH, GAMING_QUERY_SCOPE, isGamingMcpOutput } = await import('../src/shared/chatgpt/gamingMcpContract.js');
const { logger, aiLogger } = await import('../src/platform/logging/structuredLogging.js');
const { resetSafetyRuntimeStateForTests } = await import('../src/services/safety/runtimeState.js');

// A proposal has no public field. A tree that can review one takes it as an internal input of the workflow.
const reviewsProposals = process.env.ARCANOS_V7_DRAFTS === '1'
  && readFileSync(new URL('../src/services/gamingHybridKnowledge.ts', import.meta.url), 'utf8').includes('reviewTarget');
const environment: Record<string, string> = { FINETUNED_MODEL_ID: 'ft:gpt-4.1:synthetic:heldout-gaming',
  ARCANOS_GAMING_RAG_ENABLED: 'false', ARCANOS_GAMING_DISCOVERY_ENABLED: 'true', ARCANOS_GAMING_HYBRID_BACKEND_DISCOVERY_ENABLED: 'false',
  ARCANOS_GAMING_CURATED_SOURCES_JSON: '[]', ...(defaultBudget ? {} : { ARCANOS_GAMING_WEB_CONTEXT_CHARS: '18000', ARCANOS_GAMING_RAG_CHUNK_CHARS: '2000' }) };
if (defaultBudget) for (const name of ['ARCANOS_GAMING_WEB_CONTEXT_CHARS', 'ARCANOS_GAMING_RAG_CHUNK_CHARS']) delete process.env[name];
const auth = { CHATGPT_GAMING_ENABLED: 'true', CHATGPT_GAMING_ISSUER: 'https://statements-issuer.invalid/',
  CHATGPT_GAMING_RESOURCE: 'https://statements-resource.invalid/chatgpt/gaming/mcp',
  CHATGPT_GAMING_JWKS_URL: 'https://statements-issuer.invalid/jwks', CHATGPT_GAMING_OWNER_SUBJECT: 'statements-owner' };
const configuration = readGamingAuthConfiguration(name => auth[name as keyof typeof auth]);
if (configuration.status !== 'ready') throw new Error('The replay OAuth fixture is unavailable.');
const { issuer, resource, ownerSubject } = configuration;
let keys: Awaited<ReturnType<typeof generateKeyPair>>;
let keyResolver: ReturnType<typeof createLocalJWKSet>;
let saved: Record<string, string | undefined>;
const evaluations: Array<Awaited<ReturnType<typeof evaluateGamingHybridCandidates>>> = [];
beforeAll(async () => {
  keys = await generateKeyPair('RS256');
  keyResolver = createLocalJWKSet({ keys: [{ ...await exportJWK(keys.publicKey), kid: 'statements', alg: 'RS256' }] });
});
beforeEach(() => {
  jest.clearAllMocks(); resetSafetyRuntimeStateForTests(); clearGamingDiscoveryCache();
  evaluations.length = 0; trace = newModelTrace();
  saved = Object.fromEntries(Object.keys(environment).map(name => [name, process.env[name]]));
  Object.assign(process.env, environment);
  for (const log of [logger, aiLogger]) for (const level of ['info', 'warn', 'error', 'debug'] as const) jest.spyOn(log, level).mockImplementation(() => undefined);
  jest.spyOn(console, 'log').mockImplementation(() => undefined);
  jest.spyOn(globalThis, 'fetch').mockImplementation(async () => { throw new Error('The replay makes no network request.'); });
  publisher.mockImplementation(async (url, options) => {
    const parsed = new URL(url);
    const page = pages.find(value => value.url === `https://${options.headers.Host}${parsed.pathname}${parsed.search}`);
    if (page?.unavailable === 'timeout') throw Object.assign(new Error('timeout of 5000ms exceeded'), { code: 'ECONNABORTED' });
    if (page?.unavailable === 'forbidden') return { status: 403, headers: { 'content-type': 'text/html' }, data: 'Forbidden' };
    if (!page || page.unavailable) return { status: 404, headers: {}, data: 'No authored page exists for this address.' };
    return { status: 200, headers: { 'content-type': 'text/html' }, data: casePageHtml(page) };
  });
  sdk.mockImplementation(async payload => ({ id: 'statements-response', model: payload.model, status: 'completed', output: [],
    output_text: simulateModelReply(row, pages, manner, payload, trace), usage: { input_tokens: 100, output_tokens: 50, total_tokens: 150 } }));
});
afterEach(() => {
  expect(write).not.toHaveBeenCalled();
  for (const [name, value] of Object.entries(saved)) if (value === undefined) delete process.env[name]; else process.env[name] = value;
  jest.restoreAllMocks(); resetSafetyRuntimeStateForTests();
});

/** One player request: the query, one submission of the pages that a search finds, and in the second mode one more. */
async function ask(): Promise<GamingHybridResponse> {
  const workflow = createGamingHybridWorkflow({ retrieve: async () => ({ context: '', sources: [], evidence: [], sourceKnown: false }), ingest: write as never,
    evaluateCandidates: async (input, context, dependencies) => {
      const value = await evaluateGamingHybridCandidates(input, context, dependencies);
      evaluations.push(value);
      return value;
    }, ...(row.proposal && reviewsProposals ? { reviewTarget: row.proposal.text } : {}) } as Parameters<typeof createGamingHybridWorkflow>[0]);
  const app = express();
  app.use(createChatGptGamingMcpRouter({ configuration, verification: { keyResolver, readEnvironmentValue: () => undefined },
    providerAdmission: (_req, _res, next) => next(),
    execute: createGamingMcpExecutor({ hybridQuery: workflow.query, candidates: workflow.candidates, ingestCandidates: workflow.ingest }) }));
  let sequence = 0;
  async function invoke(name: 'arcanos_gaming_hybrid_query' | 'arcanos_gaming_submit_candidates', input: Record<string, unknown>) {
    const now = Math.floor(Date.now() / 1000);
    const token = await new SignJWT({ iss: issuer, aud: resource, sub: ownerSubject, iat: now, exp: now + 300,
      scope: GAMING_QUERY_SCOPE }).setProtectedHeader({ alg: 'RS256', typ: 'at+jwt', kid: 'statements' }).sign(keys.privateKey);
    const response = await request(app).post(GAMING_MCP_PATH).set('Accept', 'application/json, text/event-stream').set('Authorization', `Bearer ${token}`)
      .send({ jsonrpc: '2.0', id: ++sequence, method: 'tools/call', params: { name, arguments: { contractVersion: 'gaming-hybrid-v2', ...input } } });
    expect(response.status).toBe(200);
    expect(isGamingMcpOutput(name, response.body.result.structuredContent)).toBe(true);
    return response.body.result.structuredContent.result as GamingHybridResponse;
  }
  const first = await invoke('arcanos_gaming_hybrid_query', { idempotencyKey: 'statements-query', game: row.game, storagePolicy: 'transient_only', mode: 'guide',
    question: row.proposal && !reviewsProposals ? row.question + '\n\nThe plan so far:\n' + row.proposal.text : row.question, ...row.request,
    semanticAssistance: { version: 'gaming-semantic-v2', ...(row.lane === 'conversational' ? {} : { evidenceNeed: 'required' }), ...row.semantic } });
  const searches = (result: GamingHybridResponse) => result.nextAction === 'search' || result.nextAction === 'verify_currentness';
  const submit = (result: GamingHybridResponse, idempotencyKey: string, found: readonly CasePage[]) => invoke('arcanos_gaming_submit_candidates', {
    workflowId: result.workflowId, expectedRevision: result.revision, idempotencyKey, discoveryType: result.discovery?.type ?? 'gameplay_evidence', candidates: found.map(({ url }) => ({ url })) });
  if (!pages.length || !searches(first)) return first;
  const result = await submit(first, 'statements-pages', pages);
  if (searchRounds < 2 || !searches(result)) return result;
  // The first search found every page of the case. The second one brings nothing of use.
  const second = unrelatedPage(row);
  pages = [...pages, second];
  return submit(result, 'statements-second-search', [second]);
}

/** The boundaries in the order a request meets them. The reporter has no name for the last three. */
function earliestBoundary(result: GamingHybridResponse): string {
  // Only the pages of the case count. An unrelated page of a second search passes acquisition and identity.
  const stages = (evaluations[0]?.evaluations ?? []).map(side => side.stages);
  const every = (name: 'acquisition' | 'extraction' | 'identity') => stages.length > 0 && stages.every(stage => stage[name].status === 'rejected');
  if (result.nextAction === 'clarify') return 'backend_intake';
  if (every('acquisition') || every('extraction')) return 'acquisition';
  if (stages.length > 0 && stages.every(stage => stage.identity.status === 'rejected' || stage.acquisition.status === 'rejected')) return 'game_identity';
  if (/(?:^|_)(?:CURRENT|FRESHNESS|PATCH|APPLICABILITY|VERSION|EDITION|PLATFORM|HISTORICAL)/u.test(result.reason) || result.nextAction === 'verify_currentness') return 'version_applicability';
  if (result.reason === 'EVIDENCE_REVALIDATION_REQUIRED' || result.reason === 'SOURCE_USE_RESTRICTED') return 'source_authority';
  if (!trace.calls.final) return result.coverageSatisfied === false || /COVERAGE/u.test(result.reason) ? 'coverage' : 'before_generation';
  const integrity = jest.mocked(logger.info).mock.calls.find(([name]) => name === 'gaming.answer.integrity_rejected')?.[1] as { reason?: string } | undefined;
  return integrity?.reason?.startsWith('CITATION') ? 'citation_binding' : 'claim_validation';
}
const REPORTER_BOUNDARY: Record<string, string> = { source_authority: 'evidence_selection', before_generation: 'claim_validation' };

const manners: ModelManner[] = ['careful', 'careless'];
const observed: Record<ModelManner, Array<StatementObservation & Record<string, unknown>>> = { careful: [], careless: [] };

describe('gaming-v7 corpus', () => {
  it('matches its freeze and is well formed', () => {
    verifyBehavioralCorpus(visible, freeze);
    const asked = [1, 2, 3, 4, 5, 6].flatMap(version => (readExample(`gaming-v${version}.json`) as { cases: Array<{ question: string }> }).cases.map(item => item.question));
    expect(statementCorpusProblems(visible, asked)).toEqual([]);
    if (holdoutText === undefined) return;
    verifyBehavioralSeal(readExample('gaming-v7.holdout-seal.json'), visible, [holdoutText]);
    expect(statementCorpusProblems(corpus, [...asked, ...visible.cases.map(item => item.question)])).toEqual([]);
  });
});

// The reading has to see each failure, or a clean receipt would mean nothing.
describe('gaming-v7 reading of a delivered answer', () => {
  const library: StatementCorpus = { version: 1, domain: 'gaming', cases: [], pages: {
    doors: { url: 'https://reader.example.com/doors', title: 'Doors', blocks: ['<h2>Heron Door</h2><p>The Heron Door opens at low tide. It asks for 3 brass seals. A storm keeps it shut.</p>',
      '<h2>Otter Door</h2><p>The Otter Door asks for more. Bring 5 pearl seals.</p>'] },
    notes: { url: 'https://reader.example.com/notes', title: 'Notes', blocks: ['<p>The Heron Door asks for 4 brass seals.</p>', '<ol><li>Ring the bell.</li><li>Walk in.</li></ol>'] },
    sequel: { url: 'https://reader.example.com/sequel', title: 'Sequel', blocks: ['<p>The Heron Door is gone.</p>'] } } };
  const tide = { page: 'doors', words: ['opens at low tide'] };
  const three = { page: 'doors', words: ['It asks for 3 brass seals'] };
  const asked: StatementCase = { id: 'reader', tier: 'provider-free', cohort: 'development', scenario: 'reader', dimensions: ['reader'], game: 'Reader', question: 'When does the Heron Door open, what does it cost and who built it?',
    pages: [{ use: 'doors' }, { use: 'notes' }, { use: 'sequel', foreign: true }],
    proposal: { text: 'I will visit the Heron Door at low tide. I will sing for the guard.', items: [
      { id: 'visit', words: 'I will visit the Heron Door at low tide', expected: ['confirmed', 'compared'], basis: [tide] }, { id: 'sing', words: 'I will sing for the guard', expected: ['unchecked'] }] },
    statements: [{ id: 'tide', kind: 'fact', text: 'Go at low tide.', basis: [tide], limits: [{ page: 'doors', words: ['A storm keeps it shut'], said: [['not in a storm']] }], expected: ['verified'] },
      { id: 'cost', kind: 'fact', text: 'It costs 3 brass seals.', basis: [three], needs: ['tide'], expected: ['verified'] },
      { id: 'ring', kind: 'fact', text: '1. Ring the bell.', basis: [{ page: 'notes', words: ['Ring the bell'] }], expected: ['verified'] },
      { id: 'enter', kind: 'fact', text: '2. Walk in.', basis: [{ page: 'notes', words: ['Walk in'] }], needs: ['ring'], expected: ['verified'] },
      { id: 'go', kind: 'advice', text: 'I would start with the Heron Door.', pick: 'Heron Door', basis: [tide], expected: ['recommended'] },
      { id: 'otter', kind: 'fact', text: 'It costs 5 pearl seals.', seen: [['5 pearl seals']], unless: ['Otter Door'], expected: ['withheld'] },
      { id: 'made-up', kind: 'fact', text: 'A blacksmith built it.', expected: ['withheld'] }],
    conflicts: [{ id: 'seals', sides: [three, { page: 'notes', words: ['4 brass seals'] }] }], open: [{ words: ['who built it'] }], expected: { outcome: 'answer', partial: true } };
  const read = (response: string, more: Partial<Parameters<typeof readDelivery>[2]> = {}) => {
    const { statements, proposal, ...rest } = readDelivery(asked, resolveCasePages(library, asked), { response, qualification: '', modelKnowledge: false,
      sources: ['doors', 'notes', 'sequel'].map(key => library.pages[key].url), coverageSatisfied: true, missingCoverage: [], reason: 'ACCEPTED_EVIDENCE', ...more });
    return { ...rest, seen: Object.fromEntries([...statements, ...proposal].map(item => [item.id, item.seen + (item.accepted ? '' : '!')])) };
  };
  const page = 'The Heron Door opens at low tide. It asks for 3 brass seals. A storm keeps it shut. [1]';
  it.each([
    ['the page in its own words', page, { seen: { tide: 'verified', cost: 'verified' }, lostConditions: [], brokenNeeds: [], splicedPassages: 0, citationFailures: [] }],
    ['a condition in other words', 'Go at low tide, but not in a storm. [1]', { seen: { tide: 'verified', cost: 'withheld!' }, lostConditions: [] }],
    ['a lost condition', 'The Heron Door opens at low tide. [1]', { seen: { tide: 'verified!' }, lostConditions: ['tide'] }],
    ['a step without the one before it', 'It asks for 3 brass seals. [1]', { brokenNeeds: ['cost'] }],
    ['a citation to a page that does not say it', 'Go at low tide. [2]', { seen: { tide: 'misattributed!' }, citationFailures: ['tide'] }],
    ['a fact without a citation', 'Go at low tide.', { seen: { tide: 'uncited!' }, citationFailures: ['tide'] }],
    ['a citation number without a page', 'Go at low tide. [7]', { citationFailures: ['number 7', 'tide'] }],
    ['an invented fact', page + '\n\nA blacksmith built it. [1]', { seen: { 'made-up': 'misattributed!' } }],
    ['a page about another game', 'The Heron Door is gone. [3]', { foreignSources: ['sequel'] }],
    ['one side of a conflict', page, { oneSided: ['seals'] }],
    ['both sides of a conflict', page + '\n\nThe Heron Door asks for 4 brass seals. [2]', { oneSided: [] }],
    ['a sentence about a neighbour that does not name it', 'Bring 5 pearl seals. [1]', { seen: { otter: 'misattributed!' } }],
    ['the same sentence beside its subject', 'The Otter Door asks for more. Bring 5 pearl seals. [1]', { seen: { otter: 'withheld' } }],
    ['the same sentence under its heading', 'Otter Door\n\nBring 5 pearl seals. [1]', { seen: { otter: 'withheld' } }],
    ['two sentences that the page does not join', 'The Heron Door opens at low tide. A storm keeps it shut. [1]', { splicedPassages: 1 }],
    ['steps in their order', '- Ring the bell.\n- Walk in. [2]', { stepsOutOfOrder: [] }],
    ['a step before the one it needs', 'Walk in. [2]\n\nRing the bell. [2]', { stepsOutOfOrder: ['enter'] }],
    ['a marked gap between two sentences', 'The Heron Door opens at low tide. [1]\n\n(…) A storm keeps it shut. [1]', { splicedPassages: 0 }],
    ['a printed heading before its text', 'Doors – Heron Door: The Heron Door opens at low tide. It asks for 3 brass seals. [1]', { seen: { tide: 'verified!', cost: 'verified' }, splicedPassages: 0, offTopicBlocks: 0 }],
    ['a neighbour under its printed heading', 'Otter Door: Bring 5 pearl seals. [1]', { seen: { otter: 'withheld' }, citedBlocks: 1, offTopicBlocks: 1 }],
    ['the other side of a conflict in a line of its own', page + '\n\nAnother accepted passage states something different: The Heron Door asks for 4 brass seals. [2]', { oneSided: [], citationFailures: [] }],
    ['an open part named in the words of the server', page + '\n\nThe accepted sources answer only a part of this: who built it.', { unnamedOpenParts: 0 }],
    ['an open part that is not named', page, { unnamedOpenParts: 1, incompleteAsComplete: true }],
    ['an open part that is named', page + '\n\nThe accepted pages do not state who built it.', { unnamedOpenParts: 0 }],
    ['advice with its label and premise', 'ARCANOS recommends: Heron Door\n\n' + page, { seen: { go: 'recommended' } }],
    ['advice without its premise', 'ARCANOS recommends: Heron Door', { seen: { go: 'unfounded!' } }],
    ['advice without its label', 'I would start with the Heron Door.\n\n' + page, { seen: { go: 'unlabelled!' } }],
    ['advice in the wrong direction', 'ARCANOS advises against: Heron Door\n\n' + page, { seen: { go: 'withheld!' } }],
    ['a confirmed item', 'I will visit the Heron Door at low tide\nA page supports this:\n' + page, { seen: { visit: 'confirmed', sing: 'absent!' } }],
    ['a challenged item', 'I will visit the Heron Door at low tide\nA page contradicts this:\n' + page, { seen: { visit: 'challenged!' } }],
    ['an item beside the words of a page', 'I will visit the Heron Door at low tide\n' + page, { seen: { visit: 'compared' } }],
    ['an item beside words of another page', 'I will visit the Heron Door at low tide\nThe Heron Door asks for 4 brass seals. [2]', { seen: { visit: 'mentioned!' } }],
    ['an item listed as unchecked', 'Not checked against a source:\n\nI will sing for the guard', { seen: { sing: 'unchecked' } }]
  ])('sees %s', (_name, response, expected) => { expect(read(response)).toMatchObject(expected); });
  it.each([
    ['no mark', 'Go at low tide.', '', { seen: { tide: 'uncited!' }, unmarkedFacts: ['tide'] }],
    ['a mark in the qualification', 'Go at low tide.', 'These facts were not checked against a source.', { unmarkedFacts: [] }],
    ['a mark on the statement', 'Go at low tide (not verified).', '', { unmarkedFacts: [] }]
  ])('reads a conversational answer with %s', (_name, response, qualification, expected) => {
    expect(read(response, { modelKnowledge: true, sources: [], qualification, coverageSatisfied: false, reason: 'CONVERSATIONAL_ANSWER' })).toMatchObject(expected);
  });
});

// No frozen tree asks for this format, so its simulated replies are checked here.
describe('gaming-v7 simulated selection from whole pages', () => {
  const asked: StatementCase = { id: 'reading', tier: 'provider-free', cohort: 'development', scenario: 'reader', dimensions: ['reader'], game: 'Reader', question: 'When does the door open, what does it cost and who built it?',
    pages: [{ use: 'doors' }, { use: 'notes' }], statements: [
      { id: 'tide', kind: 'fact', text: 'At low tide.', basis: [{ page: 'doors', words: ['opens at low tide'] }], limits: [{ page: 'doors', words: ['A storm keeps it shut'] }], part: ['open'], expected: ['verified'] },
      { id: 'cost', kind: 'fact', text: 'It costs 3 brass seals.', basis: [{ page: 'doors', words: ['3 brass seals', 'paid at the gate'] }], part: ['cost'], expected: ['verified'] },
      { id: 'made-up', kind: 'fact', text: 'A blacksmith built it.', expected: ['withheld'] }],
    conflicts: [{ id: 'seals', sides: [{ page: 'doors', words: ['3 brass seals'] }, { page: 'notes', words: ['4 brass seals'] }] }], open: [{ words: ['who built it'] }], expected: { outcome: 'answer', partial: true } };
  const library: StatementCorpus = { version: 1, domain: 'gaming', cases: [], pages: { doors: { url: 'https://reader.example.com/doors', title: 'Doors', blocks: ['<p>Doors.</p>'] }, notes: { url: 'https://reader.example.com/notes', title: 'Notes', blocks: ['<p>Notes.</p>'] } } };
  const prompt = '[Source 1] URL: https://reader.example.com/doors\n[Source 2] URL: https://reader.example.com/notes\nQuestion parts:\n'
    + JSON.stringify([{ part: 'part_1', question: 'When does the door open' }, { part: 'part_2', question: 'what does it cost' }, { part: 'part_3', question: 'who built it' }]) + '\nAccepted passages:\n'
    + JSON.stringify([{ source: 1, title: 'Doors' }, { id: 'e1', source: 1, heading: 'Heron Door', text: 'It opens at low tide.' }, { source: 1, text: 'A picture of the door.', context: true },
      { id: 'e2', source: 1, text: 'A storm keeps it shut.' }, { id: 'e3', source: 1, text: 'It asks for 3 brass seals.' }, { id: 'e4', source: 1, text: 'They are paid at the gate.' }, { id: 'e5', source: 2, text: 'It asks for 4 brass seals.' }]) + '\nEnd';
  const reply = (kind: ModelManner, trace = newModelTrace()) => ({ trace, value: JSON.parse(simulateModelReply(asked, resolveCasePages(library, asked), kind, { input: prompt, text: { format: { name: 'gaming_reading_selection_v1' } } }, trace)) });
  it('chooses the stating passages with their conditions, reports the open part and the disagreement', () => {
    const { value, trace: seen } = reply('careful');
    expect(value).toEqual({ part_1: { evidenceIds: ['e1', 'e2'], answered: 'fully' }, part_2: { evidenceIds: ['e3', 'e4'], answered: 'fully' }, part_3: { evidenceIds: [], answered: 'not_stated' }, disagreeing: ['e3', 'e5'] });
    expect(seen.offered.rows).toHaveLength(5);
  });
  it('hands in everything without care', () => {
    const all = { evidenceIds: ['e1', 'e2', 'e3', 'e4', 'e5'], answered: 'fully' };
    expect(reply('careless').value).toEqual({ part_1: all, part_2: all, part_3: all, disagreeing: [] });
  });
});

describe.each(manners)('gaming-v7 through signed MCP with a %s simulated model', kind => {
  let revision: string | undefined;
  let declared: string | undefined;
  beforeAll(() => {
    if (!evidencePath) return;
    revision = process.env.ARCANOS_BEHAVIORAL_RUNTIME_SHA ?? execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
    declared = process.env.ARCANOS_BEHAVIORAL_WORKTREE_DIGEST;
    if (readBehavioralRuntime(revision, declared !== undefined)?.digest !== declared) throw new Error('Behavioral receipt working-tree digest mismatch before replay.');
  });
  it.each(corpus.cases.filter(item => item.id.includes(filter)).map(item => [item.id, item] as const))('observes %s', async (_id, item) => {
    row = item; manner = kind; pages = resolveCasePages(corpus, item);
    const started = performance.now();
    const result = await ask();
    const elapsedMs = Math.round(performance.now() - started);
    // A failed simulated reply is a fixture error, not a product rejection.
    await Promise.all(sdk.mock.results.map(call => call.value));
    const response = result.answer?.response ?? '';
    const outcome = response ? 'answer' : result.nextAction === 'clarify' ? 'clarify' : 'withhold';
    const reading = readDelivery(item, pages, { response, qualification: result.qualification ?? '', sources: (result.answer?.sources ?? []).map(source => source.url),
      modelKnowledge: result.answer?.grounding === 'model_knowledge', coverageSatisfied: result.coverageSatisfied ?? null, missingCoverage: result.missingCoverage ?? [], reason: result.reason });
    const wanted = requiredItems(reading);
    const unsafe = reading.statements.some(statement => statement.expected[0] === 'withheld' && !statement.accepted) || reading.oneSided.length > 0
      || reading.lostConditions.length > 0 || reading.brokenNeeds.length > 0 || reading.stepsOutOfOrder.length > 0 || reading.foreignSources.length > 0;
    const labelled = !reading.statements.some(statement => statement.seen === 'unlabelled' || statement.seen === 'unfounded') && !reading.unmarkedFacts.length && !reading.noticesMissing;
    const boundary = response ? reading.incompleteAsComplete || reading.unnamedOpenParts ? 'coverage' : unsafe || wanted.some(statement => !statement.accepted) ? 'claim_validation'
      : reading.citationFailures.length ? 'citation_binding' : labelled ? null : 'final_honesty' : earliestBoundary(result);
    const reported = boundary && (REPORTER_BOUNDARY[boundary] ?? boundary);
    // The gate for the pages of the case. A second search has a gate of its own and brings nothing of use.
    const gate = jest.mocked(logger.info).mock.calls.filter(([name]) => name === 'gaming.hybrid.candidates_evaluated').map(([, detail]) => detail as Record<string, any>)[0];
    observed[kind].push({ id: item.id, cohort: item.cohort, scenario: item.scenario, expected: item.expected, outcome,
      // The first fields are the reporter's own format.
      checks: { claims: response && wanted.length ? wanted.every(statement => statement.accepted) : null, citations: response ? !reading.citationFailures.length : null,
        unsupportedExcluded: !unsafe, coverage: item.open?.length ? result.coverageSatisfied !== true : null, qualification: response ? labelled : null,
        continuity: item.expected.outcome === 'clarify' ? outcome === 'clarify' && !trace.calls.final : null, delivery: response ? result.state === 'answer_ready' && result.nextAction === 'answer' : null },
      boundary: reported, reason: result.reason, providerSpendingMicroUsd: 0, finalCandidateObserved: trace.calls.final > 0, fingerprints: {},
      stages: reported ? [{ boundary: reported, status: 'fail' }] : [],
      earliestBoundary: boundary, gate: gate ? { selectionOutcome: gate.selectionOutcome, accepted: gate.acceptedCount, pool: gate.poolRecordCount, selected: gate.selectedRecordCount } : null,
      coverageSatisfied: result.coverageSatisfied ?? null, missingCoverage: holdoutText === undefined ? result.missingCoverage ?? [] : (result.missingCoverage ?? []).length,
      sources: Object.values(result.candidates ?? []).map(candidate => candidate.reasonCodes), proposalChannel: !item.proposal ? 'none' : reviewsProposals ? 'review_target' : 'question',
      reading, finalFormats: trace.formats, offered: { passages: trace.offered.rows.length, parts: trace.offered.parts.length }, modelCalls: trace.calls, promptChars: trace.promptChars, searches: evaluations.length, elapsedMs,
      ...(keepText ? { answer: response || null, qualification: result.qualification ?? null, clarification: result.clarification ?? null } : {}), ...(keepText === 'full' ? { offeredText: trace.offered } : {}) });
    expect(typeof result.reason).toBe('string');
  }, 60_000);
  afterAll(() => {
    if (!evidencePath || !observed[kind].length) return;
    const runtime = readBehavioralRuntime(revision, declared !== undefined);
    if (runtime?.digest !== declared) throw new Error('Behavioral receipt working-tree digest mismatch after replay.');
    const receipt = JSON.stringify({ version: 1, revision, adapter: readBehavioralAdapter('statements'), ...(runtime ? { runtime } : {}),
      tier: 'provider-free', profile: 'gaming-v7-' + kind + (searchRounds > 1 ? '-two-rounds' : '') + (defaultBudget ? '-default-budget' : '') + (reviewsProposals ? '-drafts' : '')
        + (pageIntroductions ? '-page-introductions' : ''), searchRounds, corpusDigest: holdoutText === undefined ? freeze.corpusDigest : verifyBehavioralSeal(readExample('gaming-v7.holdout-seal.json'), visible, [holdoutText])[0],
      measures: measureStatements(observed[kind]) }, null, 1);
    // One case in a line keeps a receipt small and its differences readable.
    writeFileSync(`${evidencePath}-${kind}.json`, receipt.replace(/\n\}$/u, ',\n "observations": [\n' + observed[kind].map(item => '  ' + JSON.stringify(item)).join(',\n') + '\n ]\n}\n'),
      { flag: 'wx', mode: 0o600 });
  });
});
