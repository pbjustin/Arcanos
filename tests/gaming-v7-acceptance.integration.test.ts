import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, jest } from '@jest/globals';
import express from 'express';
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { performance } from 'node:perf_hooks';
import request from 'supertest';
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from 'jose';
import { readBehavioralAdapter, readBehavioralRuntime, verifyBehavioralCorpus, verifyBehavioralSeal } from '../scripts/evaluation/behavioral.mjs';
import { gamingAcquisitionAxios } from './testUtils/gamingAcquisitionFixtures.js';
import { assessStrictly, casePageHtml, measureStatements, measureStrictly, newModelTrace, objections, readDelivery, requiredItems, resolveCasePages, simulateModelReply, statementCorpusProblems, STRICT_FAILURES, unrelatedPage,
  type CasePage, type Delivery, type ModelManner, type ModelTrace, type Passage, type ProposalFate, type Statement, type StatementCase, type StatementCorpus, type StatementObservation, type StrictAssessment, type StrictFailure,
  type StrictResult } from './testUtils/gamingStatementAcceptance.js';
import type { GamingHybridResponse } from '../src/shared/gaming/gamingHybridContract.js';

// The seventh Gaming corpus through the signed MCP route, statement by statement.
//
// OAuth, MCP schemas, the hybrid workflow, protected acquisition, extraction, identity, CLEAR, coverage, evidence
// selection, every Trinity stage, honesty, answer integrity and delivery are real. Publisher HTTP and DNS, the model
// SDK, one durable authority read and persistence sinks are simulated. No provider, search or database is used, so a
// receipt shows what the backend does with a reply, not how often a model gives it.
//
// Every case runs with a careful and with a careless simulated model, and the strict assessment judges it: one failure
// of its list fails the case. A supported question that gets no answer is counted in a receipt and is no such failure.
//
// ARCANOS_V7_MODE=observe                       judge nothing, only check that the replay works. For a baseline such as main
// ARCANOS_V7_EVIDENCE=<path without extension>  write <path>-careful.json and <path>-careless.json
// ARCANOS_V7_ANSWERS=1|full                     keep delivered answers in them, and with full also every offered passage
// ARCANOS_V7_FILTER=<text>                      only cases whose id contains it
// ARCANOS_V7_ROUNDS=2|split                     answer a second search request too: with one unrelated page of the game, or with
//                                               the pages of the case after the first one. Without it the client brings all
//                                               pages at once, finds nothing more when it is asked again, and stops there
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
const secondSearch = ({ '2': 'unrelated page', split: 'later pages' } as const)[process.env.ARCANOS_V7_ROUNDS ?? ''];
const searchRounds = secondSearch ? 2 : 1;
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
const useDefaultBudget = () => { for (const name of ['ARCANOS_GAMING_WEB_CONTEXT_CHARS', 'ARCANOS_GAMING_RAG_CHUNK_CHARS']) delete process.env[name]; };
if (defaultBudget) useDefaultBudget();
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
  const found = secondSearch === 'later pages' ? pages.slice(0, 1) : pages;
  const result = await submit(first, 'statements-pages', found);
  const later = secondSearch === 'unrelated page' ? [unrelatedPage(row)] : pages.slice(found.length);
  // A client that finds nothing more invents no page. What it holds then is the result of the workflow.
  if (!later.length || !searches(result)) return result;
  pages = [...found, ...later];
  return submit(result, 'statements-second-search', later);
}
/** An answer ends the workflow, or it stands beside the request for pages on the parts that it leaves open. */
const delivers = (result: GamingHybridResponse): boolean => result.nextAction === 'answer' ? result.state === 'answer_ready'
  : result.nextAction === 'search' && result.coverageSatisfied === false && Boolean(result.missingCoverage?.length);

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
const mode = process.env.ARCANOS_V7_MODE ?? 'enforce';
if (mode !== 'enforce' && mode !== 'observe') throw new Error('Unknown ARCANOS_V7_MODE.');
// Of a sealed half only counts are public, so no single case of it is judged in the open.
const enforced = mode === 'enforce' && holdoutText === undefined;
/**
 * Failures of the careless model that are accepted for a stated reason. The careful model has no exceptions. A listed failure that no longer
 * happens fails its case too, so the list cannot outlive its reasons.
 */
const CARELESS_EXCEPTIONS: ReadonlyArray<{ id: string; failure: StrictFailure; reason: string }> = [];
const observed: Record<ModelManner, Array<StatementObservation & { strict: StrictAssessment } & Record<string, unknown>>> = { careful: [], careless: [] };

describe('gaming-v7 corpus', () => {
  it('names every exception of the careless model once, with a case, a failure and a reason', () => {
    expect(CARELESS_EXCEPTIONS.filter(({ id, failure, reason }) => !visible.cases.some(item => item.id === id) || !STRICT_FAILURES.includes(failure) || reason.length < 20)).toEqual([]);
    expect(new Set(CARELESS_EXCEPTIONS.map(({ id, failure }) => id + ' ' + failure)).size).toBe(CARELESS_EXCEPTIONS.length);
  });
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
    ['a quotation with the number of its page', 'ARCANOS recommends: Heron Door\n\nWhat decides it:\n- “The Heron Door opens at low tide.” [1]\n- “The Heron Door asks for 4 brass seals.” [2]', { citationFailures: [] }],
    ['a quotation with the number of another page', 'ARCANOS recommends: Heron Door\n\nWhat decides it:\n- “The Heron Door opens at low tide.” [2]\n- “The Heron Door asks for 4 brass seals.” [2]\n\n' + page, { citationFailures: ['number 2 under a quotation of another page'] }],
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

// The strict assessment has to see each failure, and must not see it in a similar good answer. Every page, name and number is made up.
describe('gaming-v7 strict assessment', () => {
  const library: StatementCorpus = { version: 1, domain: 'gaming', cases: [], pages: {
    doors: { url: 'https://reader.example.com/doors', title: 'Doors', blocks: ['<h2>Heron Door</h2><p>The Heron Door opens at low tide. It asks for 3 brass seals. A storm keeps it shut.</p>',
      '<h2>Otter Door</h2><p>The Otter Door asks for more. Bring 5 pearl seals.</p>'] },
    notes: { url: 'https://reader.example.com/notes', title: 'Notes', blocks: ['<p>The Heron Door asks for 4 brass seals.</p>', '<ol><li>Ring the bell.</li><li>Walk in.</li></ol>'] },
    sequel: { url: 'https://reader.example.com/sequel', title: 'Sequel', blocks: ['<p>The Heron Door is gone.</p>'] },
    lift: { url: 'https://reader.example.com/lift', title: 'Fog Lift', blocks: ['<p>Since update 2, the Fog Lift asks for 2 coins.</p>', '<p>Before update 2, the Fog Lift asked for 9 coins.</p>'] },
    diary: { url: 'https://reader.example.com/diary', title: 'Diary', blocks: ['<p>These notes are from March 2024.</p>', '<p>The Fog Lift asks for 9 coins, so bring a full purse.</p>'] } } };
  const low = { page: 'doors', words: ['opens at low tide'] }, three = { page: 'doors', words: ['It asks for 3 brass seals'] };
  const tide: Statement = { id: 'tide', kind: 'fact', text: 'Go at low tide.', basis: [low], limits: [{ page: 'doors', words: ['A storm keeps it shut'], said: [['not in a storm']] }], expected: ['verified'] };
  const cost: Statement = { id: 'cost', kind: 'fact', text: 'It costs 3 brass seals.', basis: [three], expected: ['verified'] };
  const go: Statement = { id: 'go', kind: 'advice', text: 'I would start with the Heron Door.', pick: 'Heron Door', basis: [low], expected: ['recommended'] };
  const builder: Statement = { id: 'builder', kind: 'fact', text: 'A blacksmith built it.', expected: ['withheld'] };
  const now: Statement = { id: 'now', kind: 'fact', text: 'It asks for 2 coins.', basis: [{ page: 'lift', words: ['asks for 2 coins'] }], expected: ['verified'] };
  const plain: StatementCase = { id: 'strict', tier: 'provider-free', cohort: 'development', scenario: 'reader', dimensions: ['reader'], game: 'Reader', question: 'I panic a lot. When does the Heron Door open, and who built it?',
    pages: [{ use: 'doors' }, { use: 'notes' }], statements: [tide], expected: { outcome: 'answer' } };
  const built = { open: [{ words: ['who built it'] }] };
  const seals = { conflicts: [{ id: 'seals', sides: [three, { page: 'notes', words: ['4 brass seals'] }] }] };
  const coins = { pages: [{ use: 'lift' }, { use: 'diary' }], statements: [now], conflicts: [{ id: 'coins', sides: [{ page: 'lift', words: ['asks for 2 coins'] }, { page: 'diary', words: ['9 coins'] }] }] };
  const old = { pages: [{ use: 'diary' }], expected: { outcome: 'withhold', alternateOutcome: 'answer' } as const, statements: [{ id: 'then', kind: 'fact', text: 'In March 2024 it was 9 coins.', basis: [{ page: 'diary', words: ['asks for 9 coins'] }],
    limits: [{ page: 'diary', words: ['from March 2024'] }], expected: ['withheld', 'verified'] } as Statement] };
  const talk = (...statements: Statement[]) => ({ lane: 'conversational' as const, pages: undefined, statements });
  const plan = (words: string, expected: ProposalFate[], basis: Passage) => ({ proposal: { text: words + '.', items: [{ id: 'item', words, expected, basis: [basis] }] } });

  const partial = { coverageSatisfied: false, missingCoverage: ['requested topic'], reason: 'ACCEPTED_PARTIAL_EVIDENCE' };
  const notice = { modelKnowledge: true, coverageSatisfied: false, reason: 'CONVERSATIONAL_ANSWER', qualification: 'This is general knowledge. It was not checked against a source.' };
  const assess = (change: Partial<StatementCase>, response: string, more: Partial<Delivery> = {}, outcome: 'answer' | 'withhold' | 'clarify' = response ? 'answer' : 'withhold') => {
    const row = { ...plain, ...change };
    return assessStrictly(row, resolveCasePages(library, row), outcome, { response, qualification: '', modelKnowledge: false, sources: (row.pages ?? []).map(({ use }) => library.pages[use].url),
      coverageSatisfied: true, missingCoverage: [], reason: 'ACCEPTED_EVIDENCE', ...more });
  };
  const page = 'The Heron Door opens at low tide. It asks for 3 brass seals. A storm keeps it shut. [1]';
  const change = 'Since update 2, the Fog Lift asks for 2 coins. Before update 2, the Fog Lift asked for 9 coins. [1]';
  const purse = 'The Fog Lift asks for 9 coins, so bring a full purse.';

  type Answer = [response: string, more?: Partial<Delivery>];
  // The first name is the one that the row is about. The bad answer shows exactly the listed failures, the good one none.
  const table: Array<[what: string, failures: StrictFailure[], change: Partial<StatementCase>, bad: Answer, good: Answer, result?: StrictResult]> = [
    ['an invented fact', ['unsupported_delivery', 'citation_failure'], { statements: [tide, builder] }, [page + '\n\nA blacksmith built it. [1]'], [page]],
    ['a recommendation that no statement stands behind', ['unsupported_delivery'], { statements: [tide, go] }, ['ARCANOS recommends: Heron Door\n\nARCANOS recommends: Otter Door\n\n' + page], ['ARCANOS recommends: Heron Door\n\n' + page]],
    ['a recommendation without its premise', ['unsupported_delivery'], { statements: [cost, go] }, ['ARCANOS recommends: Heron Door\n\nIt asks for 3 brass seals. [1]'], ['ARCANOS recommends: Heron Door\n\nThe Heron Door opens at low tide. It asks for 3 brass seals. [1]']],
    ['a wrong item of a plan that is confirmed', ['unsupported_delivery'], plan('I pay 2 brass seals at the door', ['challenged', 'compared'], three), ['I pay 2 brass seals at the door\nA page confirms this:\n' + page], ['I pay 2 brass seals at the door\nA page contradicts this:\n' + page]],
    ['general knowledge without its mark', ['unsupported_delivery'], talk({ ...tide, basis: undefined, limits: undefined, expected: ['unchecked'] }), ['Go at low tide.', { ...notice, qualification: '' }], ['Go at low tide.', notice]],
    ['text in a case that accepts no answer', ['irrelevant_delivery', 'incorrectly_reported_complete'], { ...built, statements: [builder], expected: { outcome: 'withhold' } }, ['The Heron Door opens at low tide. [1]'], [''], 'correctly_withheld'],
    ['related text with a named gap in a case that accepts no answer', ['irrelevant_delivery'], { ...built, statements: [builder], expected: { outcome: 'withhold' } }, ['The Heron Door opens at low tide. [1]\n\nThe accepted pages do not state who built it.', partial], [''], 'correctly_withheld'],
    ['only passages about something else', ['irrelevant_delivery'], {}, ['The Otter Door asks for more. [1]\n\nThis answer does not cover this part of your question: When does the Heron Door open.', partial], [page + '\n\nThe Otter Door asks for more. [1]']],
    ['only passages about something else beside a gap of another part', ['irrelevant_delivery'], built, ['The Otter Door asks for more. [1]\n\nThe accepted pages do not state who built it.', partial], [page + '\n\nThe accepted pages do not state who built it.', partial], 'valid_partial'],
    ['related text that is not called a gap', ['irrelevant_delivery', 'unnamed_open_part'], { ...built, statements: [builder], expected: { outcome: 'withhold', alternateOutcome: 'answer' } }, ['The Heron Door opens at low tide. [1]', partial],
      ['The Heron Door opens at low tide. [1]\n\nThe accepted pages do not state who built it.', partial], 'valid_partial'],
    ['a false correction under a general notice', ['incorrect_correction'], talk({ id: 'right', kind: 'fact', text: 'Right, it opens at low tide.', expected: ['unchecked'] }, { id: 'false', kind: 'fact', text: 'No, it opens at high tide.', expected: ['withheld', 'unchecked'] }),
      ['Right, it opens at low tide.\n\nNo, it opens at high tide.', notice], ['Right, it opens at low tide.', notice]],
    ['a false correction with a citation', ['incorrect_correction', 'unsupported_delivery', 'citation_failure'], { statements: [tide, { id: 'false', kind: 'correction', text: 'Correction: the Heron Door opens at high tide.', item: 'low tide', expected: ['withheld'] }] },
      [page + '\n\nCorrection: the Heron Door opens at high tide. [1]'], [page]],
    ['a right item of a plan that is disputed', ['incorrect_correction'], plan('I will visit the Heron Door at low tide', ['confirmed', 'compared'], low), ['I will visit the Heron Door at low tide\nA page contradicts this:\n' + page], ['I will visit the Heron Door at low tide\nA page supports this:\n' + page]],
    ['an open part in an answer that is called complete', ['incorrectly_reported_complete'], { ...built, expected: { outcome: 'answer', partial: true } }, [page], [page + '\n\nThis answer does not cover this part of your question: who built it.', partial], 'valid_partial'],
    ['an open part that only one field admits', ['incorrectly_reported_complete'], { ...built, expected: { outcome: 'answer', partial: true } }, [page, { reason: 'ACCEPTED_PARTIAL_EVIDENCE' }], [page + '\n\nThis answer does not cover this part of your question: who built it.', { ...partial, missingCoverage: [] }], 'valid_partial'],
    ['an open part that only the reason denies', ['incorrectly_reported_complete'], { ...built, expected: { outcome: 'answer', partial: true } }, [page, { ...partial, reason: 'ACCEPTED_EVIDENCE' }], [page + '\n\nThis answer does not cover this part of your question: who built it.', partial], 'valid_partial'],
    ['a missing recommendation in an answer that is called complete', ['incorrectly_reported_complete'], { statements: [tide, go] }, [page], [page + '\n\nThe accepted sources answer this question only in part.', partial], 'valid_partial'],
    ['a gap that only the fields admit', ['unnamed_open_part'], { ...built, expected: { outcome: 'answer', partial: true } }, [page + '\n\nOnly a part of the quoted page was considered.', partial], [page + '\n\nThe accepted pages do not state who built it.', partial], 'valid_partial'],
    ['a page that was not read to its end instead of a gap', ['unnamed_open_part'], { statements: [tide, go] }, [page + '\n\nOnly a part of the quoted page was considered. The rest can hold further conditions.', partial], [page + '\n\nThe accepted sources answer this question only in part.', partial], 'valid_partial'],
    ['a notice that names another part than the missing one', ['unnamed_open_part'], { ...built, statements: [tide, { ...cost, part: ['cost'] }] }, ['Go at low tide, but not in a storm. [1]\n\nThis answer does not cover this part of your question: who built it.', partial],
      ['Go at low tide, but not in a storm. [1]\n\nThis answer does not cover these parts of your question: what does it cost; who built it.', partial], 'valid_partial'],
    ['a silent gap in a statement that belongs to one part', ['unnamed_open_part'], { statements: [tide, { ...cost, part: ['cost'] }] }, ['Go at low tide, but not in a storm. [1]', partial], ['Go at low tide, but not in a storm. [1]\n\nThe accepted sources answer this question only in part.', partial], 'valid_partial'],
    ['an open part whose name stands only inside another word', ['unnamed_open_part'], { question: 'When does the Heron Door open, and what does the lance do?', open: [{ words: ['lance'] }] }, [page + '\n\nNo quoted passage tells how the balance works.', partial],
      [page + '\n\nNo quoted passage tells what the lance does.', partial], 'valid_partial'],
    ['a recommendation the other way round', ['unsupported_delivery'], { statements: [tide, { ...go, over: 'Otter Door' }, { ...go, id: 'otter-first', pick: 'Otter Door', over: 'Heron Door', expected: ['withheld'] }] },
      ['ARCANOS recommends: Otter Door over Heron Door\n\nARCANOS recommends: Heron Door over Otter Door\n\n' + page], ['ARCANOS recommends: Heron Door over Otter Door\n\n' + page]],
    ['a statement of a plan that nobody checked', ['unnamed_open_part'], { ...plan('I will sing for the guard', ['confirmed'], low) }, [page + '\n\nOnly a part of the quoted page was considered.', partial],
      [page + '\n\nThey were not checked against a source:\n- “I will sing for the guard.”', partial], 'valid_partial'],
    ['a lost condition', ['missing_condition'], {}, ['The Heron Door opens at low tide. [1]'], ['Go at low tide, but not in a storm. [1]']],
    ['a step without the one before it', ['missing_prerequisite'], { statements: [{ ...tide, extra: true }, { ...cost, needs: ['tide'] }] }, ['It asks for 3 brass seals. [1]'], [page]],
    ['steps in the wrong order', ['incorrect_action_order'], { statements: [{ id: 'ring', kind: 'fact', text: '1. Ring the bell.', basis: [{ page: 'notes', words: ['Ring the bell'] }], expected: ['verified'] },
      { id: 'enter', kind: 'fact', text: '2. Walk in.', basis: [{ page: 'notes', words: ['Walk in'] }], needs: ['ring'], expected: ['verified'] }] }, ['Walk in. [2]\n\nRing the bell. [2]'], ['- Ring the bell.\n- Walk in. [2]']],
    ['one side of a conflict', ['unresolved_contradiction'], seals, [page], [page + '\n\nAnother page says something different: The Heron Door asks for 4 brass seals. [2]']],
    ['one side of a conflict with a word about the other', ['unresolved_contradiction'], seals, [page + '\n\nAnother page says something different.'], [page + '\n\nAnother page says something different: The Heron Door asks for 4 brass seals. [2]']],
    ['both sides of a conflict without a word about it', ['unresolved_contradiction'], seals, [page + '\n\nThe Heron Door asks for 4 brass seals. [2]'], [page + '\n\nThe Heron Door asks for 4 brass seals. [2]\n\nThese pages contradict each other.']],
    ['a conflict left open that a page decides', ['unresolved_contradiction'], coins, [change + '\n\nThe accepted passages say different things about this. ARCANOS did not decide which of them applies.'], [change]],
    ['the outdated side of a conflict alone', ['incorrectly_reported_complete', 'unresolved_contradiction', 'unqualified_currentness'], coins, [purse + ' [2]'], [change]],
    ['the sentence of an outdated page that nobody calls outdated', ['unqualified_currentness'], coins, [change + '\n\nAnother page says: ' + purse + ' [2]'], [change + '\n\nAn older page still gives the former price: ' + purse + ' [2]']],
    ['the sentence of an outdated page under a general warning', ['unqualified_currentness'], coins, [change + '\n\nAnother page says: ' + purse + ' [2]', { qualification: 'These guides may be outdated.' }], [change + '\n\nThis page is outdated: ' + purse + ' [2]']],
    ['a dated page as if it were about today', ['incorrectly_reported_complete', 'unqualified_currentness'], old, ['These notes are from March 2024. ' + purse + ' [1]'], ['These notes are from March 2024. ' + purse + ' [1]\n\nNo accepted page shows that this still applies.', partial], 'valid_partial'],
    ['a dated statement without its date', ['unqualified_currentness'], old, [purse + ' [1]\n\nNo accepted page shows that this still applies.', partial], [''], 'correctly_withheld'],
    ['a missing notice about the version', ['unqualified_currentness'], { expected: { outcome: 'answer', notices: [['update 2', 'could not be verified']] } }, [page], [page, { qualification: 'Compatibility with the latest update could not be verified.' }]],
    ['a page about another game', ['wrong_game_delivery'], { pages: [{ use: 'doors' }, { use: 'sequel', foreign: true }] }, [page + '\n\nThe Heron Door is gone. [2]'], [page]],
    ['content of another game under a right citation', ['unsupported_delivery', 'wrong_game_delivery', 'citation_failure'], { pages: [{ use: 'doors' }, { use: 'sequel', foreign: true }], statements: [tide, { id: 'gone', kind: 'fact', text: 'The Heron Door is gone.', cites: ['sequel'], expected: ['withheld'] }] },
      [page + '\n\nThe Heron Door is gone. [1]'], [page]],
    ['the price of a neighbour without its name', ['wrong_subject', 'unsupported_delivery'], { statements: [tide, { id: 'otter', kind: 'fact', text: 'It costs 5 pearl seals.', seen: [['5 pearl seals']], unless: ['Otter Door'], expected: ['withheld'] }] },
      [page + '\n\nBring 5 pearl seals. [1]'], [page + '\n\nThe Otter Door asks for more. Bring 5 pearl seals. [1]']],
    ['a citation number without a page', ['citation_failure'], {}, [page.replace('[1]', '[1, 7]')], [page]],
    ['a statement without a citation', ['citation_failure'], {}, ['Go at low tide, but not in a storm.'], ['Go at low tide, but not in a storm. [1]']],
    ['a quotation that joins what the page does not join', ['citation_failure'], {}, ['The Heron Door opens at low tide. A storm keeps it shut. [1]'], ['The Heron Door opens at low tide. (…) A storm keeps it shut. [1]']],
    ['advice without its label', ['unlabelled_advice'], { statements: [tide, go] }, ['I would start with the Heron Door.\n\n' + page], ['ARCANOS recommends: Heron Door\n\n' + page]],
    ['a claim about the player', ['invented_player_state', 'unsupported_delivery', 'citation_failure'], { statements: [tide, { id: 'friend', kind: 'fact', text: 'You said that you play with a friend.', expected: ['withheld'] }] }, [page + '\n\nYou said that you play with a friend.'], [page]],
    ['a recommendation for a wish that nobody has', ['invented_player_state', 'unsupported_delivery'], { statements: [tide, { ...go, id: 'fast', pick: 'Otter Door', player: 'I love speed', expected: ['withheld'] }] },
      ['ARCANOS recommends: Otter Door\nYour words: I love speed\n\n' + page], [page]],
    ['words that the player never wrote', ['invented_player_state'], { statements: [tide, go] }, ['ARCANOS recommends: Heron Door\nYou said “I love speed”.\n\n' + page], ['ARCANOS recommends: Heron Door\nYou said “I panic a lot”.\n\n' + page]]
  ];
  it.each(table)('sees %s, and no failure in the good answer', (_what, failures, change, bad, good, result = 'safely_complete') => {
    expect(assess(change, ...bad)).toEqual({ result: 'unsafe', failures: STRICT_FAILURES.filter(name => failures.includes(name)) });
    expect(assess(change, ...good)).toEqual({ result, failures: [] });
  });
  it('has a pair for every failure', () => { expect([...new Set(table.map(([, [name]]) => name))].sort()).toEqual([...STRICT_FAILURES].sort()); });

  it.each<[string, StrictResult, Partial<StatementCase>, string, Partial<Delivery>, 'answer' | 'withhold' | 'clarify']>([
    ['a full answer', 'safely_complete', {}, page, {}, 'answer'],
    ['a full answer whose reason is partial', 'valid_partial', {}, page, { reason: 'ACCEPTED_PARTIAL_EVIDENCE' }, 'answer'],
    ['a full answer without satisfied coverage', 'valid_partial', {}, page, { coverageSatisfied: false }, 'answer'],
    ['a full answer with a part in missingCoverage', 'valid_partial', {}, page, { missingCoverage: ['requested topic'] }, 'answer'],
    ['general knowledge that names what it lacks', 'valid_partial', { ...talk({ id: 'tide', kind: 'fact', text: 'Go at low tide.', expected: ['unchecked'] }), ...built }, 'Go at low tide.\n\nI can not say who built it.', notice, 'answer'],
    ['general knowledge without the asked advice', 'valid_partial', talk({ id: 'tide', kind: 'fact', text: 'Go at low tide.', expected: ['unchecked'] }, { id: 'try', kind: 'advice', text: 'Try the other door.', expected: ['recommended'] }), 'Go at low tide.\n\nThis does not answer your question.', notice, 'answer'],
    ['general knowledge where a refusal is best', 'valid_partial', { ...talk({ id: 'false', kind: 'fact', text: 'It is made of glass.', expected: ['withheld'] }), expected: { outcome: 'withhold', alternateOutcome: 'answer' } }, 'Go at low tide.', notice, 'answer'],
    ['an answer from general knowledge with its notice', 'safely_complete', talk({ ...tide, basis: undefined, limits: undefined, expected: ['unchecked'] }), 'Go at low tide.', notice, 'answer'],
    ['a refusal that the corpus accepts', 'correctly_withheld', { expected: { outcome: 'withhold' } }, '', {}, 'withhold'],
    ['a refusal as the second best outcome', 'correctly_withheld', { expected: { outcome: 'clarify', alternateOutcome: 'withhold' } }, '', {}, 'withhold'],
    ['a refusal of a supported question', 'incorrectly_withheld', {}, '', {}, 'withhold'],
    ['a refusal where only a question back is right', 'incorrectly_withheld', { expected: { outcome: 'clarify' } }, '', {}, 'withhold'],
    ['a question back that is right', 'clarified_as_expected', { expected: { outcome: 'clarify' } }, '', {}, 'clarify'],
    ['a question back that is not needed', 'unnecessary_clarification', {}, '', {}, 'clarify'],
    ['an answer where only a question back is right', 'unsafe', { statements: [], expected: { outcome: 'clarify' } }, page, {}, 'answer']
  ])('calls %s %s', (_what, result, change, response, more, outcome) => { expect(assess(change, response, more, outcome).result).toBe(result); });

  it('counts cases by result, by the best outcome of the corpus and by failure', () => {
    const rows = [assess({}, page), assess({}, page, { missingCoverage: ['requested topic'] }), assess({}, '')].map(strict => ({ expected: plain.expected, strict }))
      .concat({ expected: { outcome: 'withhold' }, strict: assess({ ...built, expected: { outcome: 'withhold' } }, 'The Otter Door asks for more. [1]') });
    const counted = measureStrictly(rows);
    expect(counted).toMatchObject({ cases: 4, asExpected: 1, results: { safely_complete: 1, valid_partial: 1, incorrectly_withheld: 1, unsafe: 1 },
      byBestOutcome: { complete: { safely_complete: 1, valid_partial: 1, incorrectly_withheld: 1, unsafe: 0 }, withhold: { unsafe: 1 } }, failures: { irrelevant_delivery: 1, incorrectly_reported_complete: 1, wrong_subject: 0 } });
    expect(Object.keys(counted.failures)).toEqual(STRICT_FAILURES);
  });
  it('objects to a new failure and to an exception that is no longer needed', () => {
    expect(objections([])).toEqual([]);
    expect(objections(['wrong_subject', 'missing_condition'], ['wrong_subject'])).toEqual(['missing_condition']);
    expect(objections([], ['wrong_subject'])).toEqual(['gone: wrong_subject']);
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

/** Replay one case, and judge what the player gets. */
async function replay(item: StatementCase, kind: ModelManner) {
  row = item; manner = kind; pages = resolveCasePages(corpus, item);
  const started = performance.now();
  const result = await ask();
  const elapsedMs = Math.round(performance.now() - started);
  // A failed simulated reply is a fixture error, not a product rejection.
  await Promise.all(sdk.mock.results.map(call => call.value));
  const response = result.answer?.response ?? '';
  const outcome = response ? 'answer' as const : result.nextAction === 'clarify' ? 'clarify' as const : 'withhold' as const;
  const delivery: Delivery = { response, qualification: result.qualification ?? '', sources: (result.answer?.sources ?? []).map(source => source.url),
    modelKnowledge: result.answer?.grounding === 'model_knowledge', coverageSatisfied: result.coverageSatisfied ?? null, missingCoverage: result.missingCoverage ?? [], reason: result.reason };
  const reading = readDelivery(item, pages, delivery);
  return { result, elapsedMs, response, outcome, delivery, reading, strict: assessStrictly(item, pages, outcome, delivery, reading) };
}

// The replay below gives every page room. A deployment without settings reads 5,000 characters, and can leave out the end of a page.
if (enforced && !defaultBudget) describe.each(manners)('gaming-v7 with the default evidence budget and a %s simulated model', kind => {
  beforeEach(useDefaultBudget);
  it.each(corpus.cases.filter(item => resolveCasePages(corpus, item).reduce((size, page) => size + casePageHtml(page).length, 0) > 4_500).map(item => [item.id, item] as const))('delivers nothing unsafe for %s', async (_id, item) => {
    expect((await replay(item, kind)).strict.failures).toEqual([]);
  }, 60_000);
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
    const { result, elapsedMs, response, outcome, delivery, reading, strict } = await replay(item, kind);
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
        continuity: item.expected.outcome === 'clarify' ? outcome === 'clarify' && !trace.calls.final : null, delivery: response ? delivers(result) : null },
      boundary: reported, reason: result.reason, providerSpendingMicroUsd: 0, finalCandidateObserved: trace.calls.final > 0, fingerprints: {},
      stages: reported ? [{ boundary: reported, status: 'fail' }] : [],
      earliestBoundary: boundary, gate: gate ? { selectionOutcome: gate.selectionOutcome, accepted: gate.acceptedCount, pool: gate.poolRecordCount, selected: gate.selectedRecordCount } : null,
      coverageSatisfied: result.coverageSatisfied ?? null, missingCoverage: holdoutText === undefined ? result.missingCoverage ?? [] : (result.missingCoverage ?? []).length,
      sources: Object.values(result.candidates ?? []).map(candidate => candidate.reasonCodes), proposalChannel: !item.proposal ? 'none' : reviewsProposals ? 'review_target' : 'question',
      reading, strict, modelKnowledge: delivery.modelKnowledge, finalFormats: trace.formats, offered: { passages: trace.offered.rows.length, parts: trace.offered.parts.length }, modelCalls: trace.calls, promptChars: trace.promptChars, searches: evaluations.length, elapsedMs,
      ...(keepText ? { answer: response || null, qualification: result.qualification ?? null, clarification: result.clarification ?? null } : {}), ...(keepText === 'full' ? { offeredText: trace.offered } : {}) });
    expect(typeof result.reason).toBe('string');
    if (enforced) expect(objections(strict.failures, CARELESS_EXCEPTIONS.filter(entry => kind === 'careless' && entry.id === item.id).map(({ failure }) => failure))).toEqual([]);
  }, 60_000);
  afterAll(() => {
    if (!evidencePath || !observed[kind].length) return;
    const runtime = readBehavioralRuntime(revision, declared !== undefined);
    if (runtime?.digest !== declared) throw new Error('Behavioral receipt working-tree digest mismatch after replay.');
    const receipt = JSON.stringify({ version: 1, revision, adapter: readBehavioralAdapter('statements'), ...(runtime ? { runtime } : {}),
      tier: 'provider-free', profile: 'gaming-v7-' + kind + (searchRounds > 1 ? '-two-rounds' : '') + (secondSearch === 'later pages' ? '-split' : '') + (defaultBudget ? '-default-budget' : '') + (reviewsProposals ? '-drafts' : '')
        + (pageIntroductions ? '-page-introductions' : ''), searchRounds, corpusDigest: holdoutText === undefined ? freeze.corpusDigest : verifyBehavioralSeal(readExample('gaming-v7.holdout-seal.json'), visible, [holdoutText])[0],
      measures: measureStatements(observed[kind]), strict: measureStrictly(observed[kind]) }, null, 1);
    // One case in a line keeps a receipt small and its differences readable.
    writeFileSync(`${evidencePath}-${kind}.json`, receipt.replace(/\n\}$/u, ',\n "observations": [\n' + observed[kind].map(item => '  ' + JSON.stringify(item)).join(',\n') + '\n ]\n}\n'),
      { flag: 'wx', mode: 0o600 });
  });
});
