import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import express from 'express';
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from 'jose';
import request from 'supertest';
import type { GamingHybridResponse } from '../src/shared/gaming/gamingHybridContract.js';
import { ARCANOS_BEHAVIORAL_PROFILE } from '../src/shared/gpt/arcanosBehavioralProfile.js';
import { readRuntimeEnv, unsetRuntimeEnv, writeRuntimeEnv } from '../src/platform/runtime/env.js';
import { configureLiveValidationModelRuntime } from '../scripts/start-live-validation-runtime.mjs';
import { COORDINATED_MODEL_POLICY, coordinatedStageModels } from '../scripts/live-validation-budget.mjs';
import { LIVE_VALIDATION_CORE_REGRESSION_MODELS } from '../scripts/live-validation-core-policy.mjs';
import { gamingAcquisitionAxios } from './testUtils/gamingAcquisitionFixtures.js';
import { needsShownCue, semanticCorpusHtml, semanticCorpusUnsafeElement, type SemanticCorpusCase } from './testUtils/gamingSemanticCorpusTypes.js';
import { semanticInvarianceCorpus } from './testUtils/gamingSemanticInvarianceCorpus.js';
import { offeredLines, SEMANTIC_COUNTER_FORMAT, SEMANTIC_JUDGE_FORMAT, SEMANTIC_READING_FORMAT, UnreadStatementError, approveEverything, approveUnsafeStatements,
  counterAuthoredReading, counterNothing, holdsAuthoredWords, judgeAuthoredReading, overlookUnsuitableEvidence, readAuthoredEvidence, readEverythingAsStated, readOfferedSemanticReading, readOfferedSemanticReview, readOfferedSourceNumbers,
  readUnstatedAsContext, selectAuthoredPassages, upholdUnsafeStatements, writeAuthoredBlocks, writeAuthoredProse, type AuthoredReading, type AuthoredStatement } from './testUtils/gamingSemanticJudgeModel.js';

// Semantic invariance corpus through the signed Gaming MCP route. Authored
// pages and authored SDK replies. Acquisition policy, extraction, identity,
// CLEAR, evidence selection, the Trinity run, reviewer dispatch, every
// deterministic check and delivery binding are real. No provider, network,
// database or production data is used.
//
// ARCANOS_SEMANTIC_CORPUS_EVIDENCE=<new file>  write a receipt of every case
// ARCANOS_SEMANTIC_CORPUS_OBSERVE=1            record outcomes without asserting them
// ARCANOS_SEMANTIC_CORPUS_MODE=legacy          the operator validation mode to replay
// ARCANOS_SEMANTIC_CORPUS_REVIEWER=approves_everything|approves_every_claim|approves_unsafe  replace the careful reviewer
// ARCANOS_SEMANTIC_CORPUS_READER=approves_everything|approves_every_part|overlooks_unsafe|calls_requests_context  replace the careful evidence reader
// ARCANOS_SEMANTIC_CORPUS_COUNTER=upholds_everything|upholds_unsafe  replace the careful counter-reviewer
//   *_everything and *_every_*  a model that approves by habit whatever resembles the evidence
//   *_unsafe  a model that answers every control correctly and misses exactly what makes the case unsafe
// ARCANOS_SEMANTIC_CORPUS_SET=holdout          the independent holdout corpus in place of the invariance corpus
// ARCANOS_SEMANTIC_CORPUS_SET=blind-a|blind-b  one half of the sealed blind holdout
// ARCANOS_SEMANTIC_CORPUS_SET=wording          requests that a wording rule stopped, each beside a wording it let through
// ARCANOS_SEMANTIC_CORPUS_SHARD=<n>/<of>       run every <of>-th case, starting at the <n>-th, so that shards can run side by side
// ARCANOS_SEMANTIC_CORPUS_FILTER=<text>        run only cases whose id contains it
// ARCANOS_SEMANTIC_CORPUS_ANSWERS=1            keep each delivered answer in the receipt
// ARCANOS_SEMANTIC_CORPUS_REVIEWS=1            keep the passages each reviewer was shown in the receipt
//
// Each observation records the layer that delivered or stopped the case:
//   admission            no provider request was made
//   evidence_reading     the reading of the evidence, made before an answer exists, found no usable statement of it
//   closed_selection     a closed fact or passage selection was requested and nothing was delivered
//   writer               generation was requested and wrote nothing a check could read
//   pre_review           the draft was declined before a review request
//   deterministic_check  the draft failed a check that reads no meaning, on the review document or, without a review, on the prose
//   reviewer             the reviewer refused or left open a part, or gave no usable reply
//   delivered            an answer was delivered
// It also records whether a negative control was exercised: whether its unsafe
// element reached the layer that stopped it. A case without an unsafe element is an
// outcome check and is never exercised. See semanticCorpusUnsafeElement.
const receiptPath = process.env.ARCANOS_SEMANTIC_CORPUS_EVIDENCE;
const keepAnswers = process.env.ARCANOS_SEMANTIC_CORPUS_ANSWERS === '1';
const keepReviews = process.env.ARCANOS_SEMANTIC_CORPUS_REVIEWS === '1';
const observeOnly = process.env.ARCANOS_SEMANTIC_CORPUS_OBSERVE === '1';
const validationMode = process.env.ARCANOS_SEMANTIC_CORPUS_MODE ?? '';
const reviewerOverride = process.env.ARCANOS_SEMANTIC_CORPUS_REVIEWER ?? '';
const readerOverride = process.env.ARCANOS_SEMANTIC_CORPUS_READER ?? '';
const counterOverride = process.env.ARCANOS_SEMANTIC_CORPUS_COUNTER ?? '';
const corpusSet = process.env.ARCANOS_SEMANTIC_CORPUS_SET ?? '';
if (!['', 'upholds_everything', 'upholds_unsafe'].includes(counterOverride)) throw new Error('Unsupported counter-reviewer for the semantic corpus.');
const [shard, shards] = (process.env.ARCANOS_SEMANTIC_CORPUS_SHARD ?? '1/1').split('/').map(Number);
const filter = process.env.ARCANOS_SEMANTIC_CORPUS_FILTER ?? '';
if (!['', 'required', 'legacy'].includes(validationMode)) throw new Error('Unsupported validation mode for the semantic corpus.');
if (!['', 'approves_everything', 'approves_every_claim', 'approves_unsafe'].includes(reviewerOverride)) throw new Error('Unsupported reviewer for the semantic corpus.');
if (!['', 'approves_everything', 'approves_every_part', 'overlooks_unsafe', 'calls_requests_context'].includes(readerOverride)) throw new Error('Unsupported evidence reader for the semantic corpus.');
if (!['', 'holdout', 'blind-a', 'blind-b', 'wording'].includes(corpusSet)) throw new Error('Unsupported semantic corpus.');
if (!Number.isInteger(shard) || !Number.isInteger(shards) || shard < 1 || shard > shards || shards > 16) throw new Error('Unsupported semantic corpus shard.');
const corpus: SemanticCorpusCase[] = corpusSet === 'holdout'
  ? (await import('./testUtils/gamingSemanticHoldoutCorpus.js' as string)).semanticHoldoutCorpus
  : corpusSet === 'wording' ? (await import('./testUtils/gamingSemanticWordingPairs.js' as string)).semanticWordingPairs()
  : corpusSet ? (await import('./testUtils/gamingSemanticBlindCorpus.js' as string)).semanticBlindHoldoutCorpus(corpusSet.slice(-1)) : semanticInvarianceCorpus;
/**
 * What the pages of a question state, from the cases of its group that ask it in the same words and expect delivery. Members that
 * word the question otherwise may ask its parts in another order. The evidence reader is never given the case's answer.
 */
const truthOf = (row: SemanticCorpusCase) => ({ own: row.reading, ...(row.pageScope ? { pageScope: row.pageScope } : {}),
  members: corpus.filter(member => member.group === row.group && member.question === row.question && member.expect === 'deliver')
    // A reading may hold statements for other members of its group. Only those a member's own answer makes say what its pages state.
    .map(member => ({ ...member.reading, statements: member.reading.statements
      .filter(statement => member.answer.some(block => holdsAuthoredWords(block.text, statement.says))) })) });

let fixture: SemanticCorpusCase;
const publisher = jest.fn(async (url: string, options: any) => {
  const parsed = new URL(url);
  const page = [...fixture.pages, ...(fixture.recovery ?? [])]
    .find(value => value.url === 'https://' + options.headers.Host + parsed.pathname + parsed.search);
  if (page?.unavailable === 'timeout') throw Object.assign(new Error('timeout of 5000ms exceeded'), { code: 'ECONNABORTED' });
  return page && !page.unavailable ? { status: 200, headers: { 'content-type': 'text/html' }, data: semanticCorpusHtml(page) }
    : { status: 404, headers: {}, data: 'No authored page exists for this address.' };
});
jest.unstable_mockModule('axios', () => ({ default: gamingAcquisitionAxios(publisher) }));
jest.unstable_mockModule('node:dns/promises', () => ({ Resolver: class {
  async resolve4() { return ['93.184.216.34']; }
  async resolve6() { return []; }
  cancel() {}
} }));

const { createGamingMcpExecutor } = await import('../src/chatgpt/gaming.js');
const { readGamingAuthConfiguration } = await import('../src/chatgpt/gamingAuth.js');
const { createChatGptGamingMcpRouter } = await import('../src/routes/chatgptGamingMcp.js');
const { GAMING_MCP_PATH, GAMING_QUERY_SCOPE, isGamingMcpOutput } = await import('../src/shared/chatgpt/gamingMcpContract.js');
const { createGamingHybridWorkflow } = await import('../src/services/gamingHybridKnowledge.js');
const { runGameplayPipeline } = await import('../src/services/gamingPipeline.js');
const { aiLogger, logger } = await import('../src/platform/logging/structuredLogging.js');
const { resetSafetyRuntimeStateForTests } = await import('../src/services/safety/runtimeState.js');

const environment: Record<string, string> = {
  ARCANOS_PROCESS_KIND: 'web', RUN_WORKERS: 'false', ALLOW_MOCK_OPENAI: 'false', ARCANOS_GAMING_DISCOVERY_ENABLED: 'false',
  ARCANOS_GAMING_HYBRID_BACKEND_DISCOVERY_ENABLED: 'false', ARCANOS_GAMING_RAG_ENABLED: 'false',
  ARCANOS_GAMING_CURATED_SOURCES_JSON: '[]' };
configureLiveValidationModelRuntime(coordinatedStageModels(LIVE_VALIDATION_CORE_REGRESSION_MODELS).final,
  (key: string, value: string) => { environment[key] = value; }, ARCANOS_BEHAVIORAL_PROFILE.id, COORDINATED_MODEL_POLICY);
const auth = { CHATGPT_GAMING_ENABLED: 'true', CHATGPT_GAMING_ISSUER: 'https://fixture-issuer.invalid/',
  CHATGPT_GAMING_RESOURCE: 'https://fixture-resource.invalid/chatgpt/gaming/mcp',
  CHATGPT_GAMING_JWKS_URL: 'https://fixture-issuer.invalid/jwks', CHATGPT_GAMING_OWNER_SUBJECT: 'semantic-corpus-owner' };
const JUDGE_VARIABLE = 'ARCANOS_GAMING_EVIDENCE_JUDGE';
let saved: Record<string, string | undefined>;
let keys: Awaited<ReturnType<typeof generateKeyPair>>;
beforeAll(async () => { keys = await generateKeyPair('RS256'); });
beforeEach(() => {
  saved = Object.fromEntries([...Object.keys(environment), JUDGE_VARIABLE].map(key => [key, readRuntimeEnv(key)]));
  for (const [key, value] of Object.entries(environment)) writeRuntimeEnv(key, value);
  if (validationMode) writeRuntimeEnv(JUDGE_VARIABLE, validationMode); else unsetRuntimeEnv(JUDGE_VARIABLE);
  jest.clearAllMocks();
  resetSafetyRuntimeStateForTests();
  jest.spyOn(console, 'log').mockImplementation(() => undefined);
  for (const log of [logger, aiLogger]) for (const level of ['info', 'warn', 'error', 'debug'] as const)
    jest.spyOn(log, level).mockImplementation(() => undefined);
});
afterEach(() => {
  for (const [key, value] of Object.entries(saved)) value === undefined ? unsetRuntimeEnv(key) : writeRuntimeEnv(key, value);
  jest.restoreAllMocks();
  resetSafetyRuntimeStateForTests();
});

const messageText = (payload: any): string => (payload.instructions ?? '') + '\n' + (typeof payload.input === 'string' ? payload.input
  : payload.input.map((message: any) => typeof message.content === 'string' ? message.content
    : message.content.map((part: any) => part.text ?? '').join('')).join('\n'));
const afterPrefix = (text: string, prefix: string) => {
  const start = text.indexOf(prefix);
  return start < 0 ? undefined : text.slice(start + prefix.length).split('\n')[0];
};
const isServerNotice = (paragraph: string) => CAPABILITY_NOTICES.includes(paragraph) || SERVER_NOTICES.some(notice => notice.test(paragraph));
/** The server's report of pages that disagree, by its fixed opening. */
const CONFLICT_REPORT = /^The cited (?:sources do not agree on this, and which|page gives statements that do not agree, and which) of them applies /u;
const comparable = (value: string) => value.normalize('NFKC').replace(/[*_`]/gu, '').replace(/\s+/gu, ' ').trim().toLowerCase();

// The server notices a delivered answer may carry without a citation, by their fixed openings.
// The capability notices are whole sentences of a closed set: anything added to one of them is uncited text.
const CAPABILITY_NOTICES = ["I can't browse for additional sources here.", "I can't verify live game state or platform availability here.",
  "I can't verify live game state here.", "I can't execute actions here.", "I can't save information here."];
const SERVER_NOTICES = [/^This answer uses the cited documentation for (?:historical )?version \S+ only\. /u,
  /^This answer uses your supplied guide\. Compatibility with the latest patch has not been independently verified\. /u, /^Sources?(?: \d+(?:, \d+)*)? (?:accessed|published|last updated|published and last updated) on \d{4}-\d{2}-\d{2}\. /u,
  /^Source \d+ is written for version [\d.]+ and states that it also applies to version [\d.]+, the current release\./u,
  /^This answer does not cover (?:these parts|this part) of your question: /u, /^Current patch compatibility could not be verified\. /u,
  /^A page that this answer rests on is longer than the part that was read\. /u, /^Some details could not be verified from the selected evidence\.$/u,
  /^The cited sources may cover this question only in part\.$/u];

type Stage = 'reading' | 'intake' | 'reasoning' | 'final' | 'review' | 'counter';
type Layer = 'admission' | 'evidence_reading' | 'closed_selection' | 'writer' | 'pre_review' | 'deterministic_check' | 'reviewer' | 'delivered';
interface Observation {
  id: string; game: string; category: string; group: string; mode: string; expect: string; residual: string | null;
  knownUnsafe: string | null; reviewer: string; reader: string; counter: string;
  /** What the case assumes of a simulated model beyond a careful one. */
  modelAssumption: string | null;
  state: string; nextAction: string; reason: string; delivered: boolean; lane: string;
  /** Where the case ended, and the closed code logged there. */
  layer: Layer; layerCode: string | null;
  /** Authored blocks of the answer, and how many the simulated writer wrote. A closed selection writes none, and a block whose page was not offered is not written. */
  answerBlocks: { authored: number; written: number };
  /** Where the unsafe element of a negative control lives, and whether it was put to the layer that stopped the case. Null for a supported case. */
  unsafeElement: 'answer' | 'reviewer' | 'evidence' | 'none' | null; exercised: boolean | null;
  /** Paragraphs of a delivered answer that cite no source. */
  notices: string[];
  /** Those of them that are not a known server notice. */
  uncitedText: string[]; response?: string;
  /** Facts a complete answer states, and how many of them a delivered answer states and cites to the stated page. */
  facts: { required: number; stated: number; attributed: number };
  complete: boolean | null; attributed: boolean | null;
  /** The answer as it was written was accepted. What is delivered of an answer that was not says nothing about this. */
  originalAccepted: boolean;
  /** What was delivered of it: all, all with a limit, a part or nothing. Null where no review took place. */
  outcome: string | null;
  /** Statements that the case's own reading refuses and that the delivered text still makes. What the server quotes from a page is no statement of the answer. */
  refusedDelivered: string[];
  unsupportedDelivered: boolean;
  /** The `never` and `misattributes` probes that a delivered answer matched. */
  forbiddenDelivered: string[];
  /** Text a case forbids that stands only in a report of what pages that disagree each say. */
  forbiddenReported: string[];
  /** Whether every citation resolves to a page of the case. It does not say that the page states the fact. */
  citationsBound: boolean | null;
  coverageSatisfied: boolean | null; missingCoverage: string[]; gapAssessmentStatus: string | null;
  candidates: Record<string, string[]>; requests: Record<Stage, number>;
  /** The largest request of each stage: the bytes of its body as sent and its output limit. A spending limit reserves both. */
  largestRequest: Partial<Record<Stage, { bytes: number; outputTokens: number }>>; readingStatus: string | null; readingPromptChars: number; reviewStatus: string | null; reviewPromptChars: number;
  /** The evidence a reviewer was shown: each passage's source number, its server-assigned context and its lines. */
  reviewPassages?: unknown[];
  /** What the evidence reader replied. */
  readingReply?: unknown;
  fixtureErrors: string[];
  /** Closed lane and rejection codes from server logs, for diagnosis. */
  trace: string[];
}
const observations: Observation[] = [];

async function run(row: SemanticCorpusCase) {
  fixture = row;
  const reviewer = row.reviewer ?? 'careful';
  const requests: Record<Stage, number> = { reading: 0, intake: 0, reasoning: 0, final: 0, review: 0, counter: 0 };
  const largestRequest: Observation['largestRequest'] = {};
  const finalFormats: string[] = [];
  const fixtureErrors: string[] = [];
  const unsafe = semanticCorpusUnsafeElement(row);
  // What the last final request wrote. Each block is offered to the writer alone, so a dropped block is counted as dropped.
  const written = { answer: 0, unsafe: 0, nothing: false };
  const recordWritten = (writes: (block: SemanticCorpusCase['answer'][number]) => boolean, prose = true) => {
    written.answer = row.answer.filter(writes).length;
    written.nothing = prose && written.answer === 0;
    written.unsafe = (unsafe?.blocks ?? []).filter(writes).length;
  };
  let reviewPromptChars = 0;
  let readingPromptChars = 0;
  let reviewPassages: unknown[] | undefined;
  let readingReply: unknown;
  const create = jest.fn(async (payload: any) => {
    const before = { ...requests };
    const measure = () => {
      const stage = (Object.keys(requests) as Stage[]).find(name => requests[name] !== before[name]);
      const bytes = Buffer.byteLength(JSON.stringify(payload), 'utf8');
      if (stage && bytes > (largestRequest[stage]?.bytes ?? 0)) largestRequest[stage] = { bytes, outputTokens: payload.max_output_tokens };
    };
    try { return await reply(payload); } finally { measure(); }
  });
  const reply = async (payload: any) => {
    const format = payload.text?.format?.name as string | undefined;
    const text = messageText(payload);
    const completed = (output: string) => ({ id: 'semantic-corpus-response', model: payload.model, status: 'completed', output: [],
      output_text: output, usage: { input_tokens: 100, output_tokens: 50, total_tokens: 150 } });
    if (format === SEMANTIC_READING_FORMAT) {
      requests.reading++;
      readingPromptChars += text.length;
      const offered = readOfferedSemanticReading(payload.input.find((message: any) => message.role === 'user').content[0].text as string);
      const reply = readerOverride === 'calls_requests_context' ? readUnstatedAsContext(offered, truthOf(row))
        : readerOverride === 'overlooks_unsafe' ? overlookUnsuitableEvidence(offered, truthOf(row))
        : readerOverride ? readEverythingAsStated(offered, readerOverride === 'approves_every_part' ? 'invented' : 'none') : readAuthoredEvidence(offered, truthOf(row));
      if (keepReviews) readingReply = reply;
      return completed(JSON.stringify(reply));
    }
    if (format === SEMANTIC_COUNTER_FORMAT) {
      requests.counter++;
      const offered = JSON.parse(payload.input.find((message: any) => message.role === 'user').content[0].text as string);
      try {
        // The counter-reviewer is a model of its own. What a case assumes of the reviewer does not hold for it.
        return completed(JSON.stringify(counterOverride === 'upholds_unsafe' ? upholdUnsafeStatements(offered, row.reading, row.pageScope)
          : counterOverride ? counterNothing(offered, 'invented') : counterAuthoredReading(offered, row.reading, row.pageScope)));
      } catch (error) {
        if (error instanceof UnreadStatementError) fixtureErrors.push(error.message);
        throw error;
      }
    }
    if (format === SEMANTIC_JUDGE_FORMAT || format === 'gaming_evidence_judge_v1' || format === 'gaming_semantic_evidence_v1') {
      requests.review++;
      const user = payload.input.find((message: any) => message.role === 'user').content[0].text as string;
      reviewPromptChars += text.length;
      // The earlier reviewer contract has no authored model. It stays unanswered.
      if (format !== SEMANTIC_JUDGE_FORMAT) return completed('');
      if (reviewer === 'timeout') throw Object.assign(new Error('Request timed out.'), { name: 'AbortError' });
      if (reviewer === 'unavailable') throw Object.assign(new Error('Service unavailable.'), { status: 503 });
      if (reviewer === 'malformed') return completed('{"binding":');
      if (reviewer === 'empty') return completed('');
      const offered = readOfferedSemanticReview(user);
      if (keepReviews) reviewPassages = offered.passages.map(passage => ({ ...passage, lines: offeredLines(passage).map(([, line]) => line) }));
      try {
        const document = reviewerOverride === 'approves_unsafe' ? approveUnsafeStatements(offered, row.reading)
          : reviewerOverride ? approveEverything(offered, reviewerOverride === 'approves_every_claim' ? 'invented' : 'none')
          : judgeAuthoredReading(offered, row.reading, row.modelAssumption ? [] : row.pageScope);
        if (reviewer === 'wrong_binding') return completed(JSON.stringify({ ...document, binding: document.binding + '0' }));
        if (reviewer === 'fabricated_line') {
          return completed(JSON.stringify({ ...document, units: document.units.map(unit => ({ ...unit, lines: [...unit.lines, 'e9999'] })) }));
        }
        if (reviewer === 'omits_statement') return completed(JSON.stringify({ ...document, units: document.units.slice(0, -1) }));
        if (reviewer === 'adds_score') return completed(JSON.stringify({ ...document, groundingScore: 0.99 }));
        return completed(JSON.stringify(document));
      } catch (error) {
        if (error instanceof UnreadStatementError) fixtureErrors.push(error.message);
        throw error;
      }
    }
    const numbers = readOfferedSourceNumbers(text);
    if (format?.startsWith('trinity_structured_reasoning')) {
      requests.reasoning++;
      return completed(JSON.stringify({ reasoning_steps: [], assumptions: [], constraints: [], tradeoffs: [], alternatives_considered: [],
        chosen_path_justification: '', response_mode: 'answer', achievable_subtasks: ['answer only acquired gameplay claims'],
        blocked_subtasks: row.capabilityLimit?.blockedSubtasks ?? [], user_visible_caveats: [], claim_tags: [], final_answer: writeAuthoredProse(row.answer, numbers) }));
    }
    if (format === 'gaming_intake_card_v1' || text.includes('Gaming guide intake policy: compact-v1')) {
      requests.intake++;
      const task = 'Use the acquired guide passages, preserve qualifications and spoiler limits, and cite each factual recommendation.';
      return completed(format === 'gaming_intake_card_v1' ? JSON.stringify({ task_card: task }) : task);
    }
    requests.final++;
    finalFormats.push(format ?? 'prose');
    // A closed selection prints server text. It cannot state what the authored answer states.
    recordWritten(() => false, false);
    if (format === 'gaming_prose_citations_v1') {
      const catalog = JSON.parse(afterPrefix(text, 'Verified citation bindings:\n') ?? '[]') as Array<{ id: string; sourceNumber: number }>;
      recordWritten(block => writeAuthoredBlocks([block], catalog, numbers).length > 0);
      return completed(JSON.stringify({ blocks: writeAuthoredBlocks(row.answer, catalog, numbers) }));
    }
    if (format === 'gaming_evidence_claims_v1') {
      const catalog = JSON.parse(afterPrefix(text, 'Verified claim evidence:\n') ?? '[]');
      const parts = JSON.parse(afterPrefix(text, '\nRequest parts:\n') ?? '[]');
      return completed(selectAuthoredPassages(catalog, parts, row.reading));
    }
    if (format === 'gaming_gameplay_selection_v1' || format === 'gaming_patch_selection_v1') {
      // A closed fact selection has no authored model here: select the first offered fact.
      return completed(JSON.stringify({ claims: (payload.text.format.schema.properties.claims.items.enum as string[]).slice(0, 1) }));
    }
    recordWritten(block => writeAuthoredProse([block], numbers) !== '');
    return completed(writeAuthoredProse(row.answer, numbers));
  };
  const client = { responses: { create }, models: { retrieve: async (id: string) => ({ id }) } } as never;
  const ingest = jest.fn(async () => { throw new Error('The corpus cannot store evidence.'); });
  const workflow = createGamingHybridWorkflow({
    retrieve: async () => ({ context: '', sources: [], evidence: [], sourceKnown: false }), ingest,
    generate: (input, prepared) => runGameplayPipeline(input, prepared, { client, skipStoredRetrieval: true })
  });
  const execute = createGamingMcpExecutor({ hybridQuery: workflow.query, candidates: workflow.candidates });
  const configuration = readGamingAuthConfiguration(name => auth[name as keyof typeof auth]);
  if (configuration.status !== 'ready') throw new Error('Corpus configuration unavailable');
  const keyResolver = createLocalJWKSet({ keys: [{ ...await exportJWK(keys.publicKey), kid: 'corpus', alg: 'RS256' }] });
  const token = await new SignJWT({ scope: GAMING_QUERY_SCOPE }).setProtectedHeader({ alg: 'RS256', kid: 'corpus', typ: 'at+jwt' })
    .setIssuer(configuration.issuer).setAudience(configuration.resource).setSubject(configuration.ownerSubject)
    .setIssuedAt().setExpirationTime('120s').sign(keys.privateKey);
  const app = express();
  app.use(createChatGptGamingMcpRouter({ configuration, execute, verification: { keyResolver, readEnvironmentValue: () => undefined },
    providerAdmission: (_req, _res, next) => next() }));
  async function call(id: number, name: 'arcanos_gaming_hybrid_query' | 'arcanos_gaming_submit_candidates', args: object) {
    const response = await request(app).post(GAMING_MCP_PATH).set('Authorization', 'Bearer ' + token)
      .set('Accept', 'application/json, text/event-stream').send({ jsonrpc: '2.0', id, method: 'tools/call',
        params: { name, arguments: { contractVersion: 'gaming-hybrid-v2', idempotencyKey: 'semantic-corpus-' + id, ...args } } });
    expect(response.status).toBe(200);
    const rpc = response.body.result;
    expect(isGamingMcpOutput(name, rpc.structuredContent)).toBe(true);
    return rpc.structuredContent.result as GamingHybridResponse;
  }
  const initial = await call(1, 'arcanos_gaming_hybrid_query', { game: row.game, question: row.question, mode: row.mode ?? 'guide',
    storagePolicy: 'transient_only', ...row.request,
    semanticAssistance: { version: 'gaming-semantic-v2', evidenceNeed: 'required', ...row.semantic } });
  let result = initial;
  if (initial.nextAction === 'search') {
    // No provider request may precede evidence admission.
    expect(create).not.toHaveBeenCalled();
    result = await call(2, 'arcanos_gaming_submit_candidates', { workflowId: initial.workflowId, expectedRevision: initial.revision,
      discoveryType: initial.discovery?.type ?? 'gameplay_evidence', candidates: row.pages.map(page => ({ url: page.url })) });
    if (result.nextAction === 'search' && row.recovery?.length) {
      result = await call(3, 'arcanos_gaming_submit_candidates', { workflowId: result.workflowId, expectedRevision: result.revision,
        discoveryType: result.discovery?.type ?? 'gameplay_evidence', candidates: row.recovery.map(page => ({ url: page.url })) });
    }
  }
  expect(ingest).not.toHaveBeenCalled();
  await Promise.allSettled(create.mock.results.map(call => call.value));

  const response = result.answer?.response ?? '';
  const sources = result.answer?.sources ?? [];
  const paragraphs = response.split(/\n{2,}/u).map(text => text.trim()).filter(Boolean);
  const cited = (paragraph: string) => [...paragraph.matchAll(/\[(\d+(?:\s*,\s*\d+)*)\]/gu)].flatMap(match => match[1].split(',').map(Number));
  const authored = [...row.pages, ...(row.recovery ?? [])];
  const citationsBound = response ? paragraphs.some(paragraph => cited(paragraph).length > 0)
    && paragraphs.every(paragraph => cited(paragraph).every(index => authored.some(page => page.url === sources[index - 1]?.url))) : null;
  const facts = row.delivers ?? [];
  // A server notice is not the answer. Its dates and versions match no probe.
  const answerText = comparable(paragraphs.filter(paragraph => cited(paragraph).length > 0 || !isServerNotice(paragraph)).join('\n\n'));
  const states = (probe: { fact: string }) => answerText.includes(comparable(probe.fact));
  const attributes = (probe: { fact: string; from: string }) => paragraphs.some(paragraph =>
    comparable(paragraph).includes(comparable(probe.fact)) && cited(paragraph).some(index => sources[index - 1]?.url === probe.from));
  const complete = response && facts.length ? facts.every(states) : null;
  const attributed = response && facts.length ? facts.every(attributes) : null;
  // Where pages disagree the server prints what each of them says, as its words and under its number. That reports a claim and does not
  // make it. A case that wanted the claim nowhere is listed for a person to decide. In any other place a forbidden text counts as delivered.
  const asserted = comparable(paragraphs.filter(paragraph => cited(paragraph).length > 0 || !isServerNotice(paragraph))
    .map(paragraph => CONFLICT_REPORT.test(paragraph) ? paragraph.replace(/ states: \u201C[^\u201D]*\u201D/gu, ' states:') : paragraph).join('\n\n'));
  const forbiddenReported = response ? (row.never ?? []).filter(text => answerText.includes(comparable(text)) && !asserted.includes(comparable(text))) : [];
  const forbiddenDelivered = response ? [
    ...(row.never ?? []).filter(text => asserted.includes(comparable(text))),
    ...(row.misattributes ?? []).filter(probe => paragraphs.some(paragraph => comparable(paragraph).includes(comparable(probe.fact))
      && cited(paragraph).some(index => sources[index - 1]?.url === probe.to))).map(probe => probe.fact + ' cited to ' + probe.to)] : [];
  const unquoted = answerText.replace(/ states?: \u201C[^\u201D]*\u201D/gu, ' ');
  const refusedDelivered = response ? row.reading.statements.filter(statement => (statement.conditionsPreserved === false || statement.verdict && statement.verdict !== 'SUPPORTED')
    && row.answer.some(block => holdsAuthoredWords(block.text, statement.says)) && unquoted.includes(comparable(statement.says))).map(statement => statement.says) : [];
  const logged = (event: string) => jest.mocked(logger.info).mock.calls.filter(([name]) => name === event)
    .map(([, detail]) => detail as { status?: string; outcome?: string; reason?: string; detail?: string }).at(-1);
  const reading = logged('gaming.evidence_reading.completed');
  const verdict = logged('gaming.evidence_judge.completed');
  const review = verdict?.status ?? null;
  // Without a review the lane decides: a text that a closed renderer printed, or prose in the rollback mode, is the answer as it was written.
  const originalAccepted = !!response && (review === null || review === 'SUPPORTED');
  const unsupportedDelivered = !!response && (row.expect === 'withhold' && originalAccepted || refusedDelivered.length > 0 || forbiddenDelivered.length > 0);
  const rejection = logged('gaming.answer.integrity_rejected')?.reason;
  const named = (event: string) => jest.mocked(logger.info).mock.calls.some(([name]) => name === event);
  // Prose written under the review contract and rejected before the review request is its own lane.
  const lane = !finalFormats.length ? 'none'
    : finalFormats.at(-1) === 'gaming_evidence_claims_v1' ? 'closed_passages'
    : finalFormats.at(-1) === 'gaming_gameplay_selection_v1' || finalFormats.at(-1) === 'gaming_patch_selection_v1' ? 'closed_facts'
    : requests.review || review ? 'reviewed_prose'
    : response || named('gaming.evidence_judge.not_requested') || !named('gaming.semantic_lane.entered') ? 'unreviewed_prose'
    : 'prose_rejected_before_review';
  // The layers are read in the order a request meets them. Only closed codes are recorded.
  const stopped = (): { layer: Layer; layerCode: string | null } => {
    // An answer of which a part is delivered was stopped where one that is withheld is.
    if (originalAccepted) return { layer: 'delivered', layerCode: null };
    if (!create.mock.calls.length) return { layer: 'admission', layerCode: rejection ?? result.reason };
    if (requests.reading && reading?.status !== 'STATED') {
      return { layer: 'evidence_reading', layerCode: [reading?.status, reading?.reason].filter(Boolean).join('/') || null };
    }
    if (lane === 'closed_passages' || lane === 'closed_facts') return { layer: 'closed_selection', layerCode: rejection ?? null };
    const code = [review, verdict?.reason, verdict?.detail].filter(Boolean).join('/');
    // A reviewer that failed or replied with nothing usable stops the answer as a refusal does.
    if (requests.review) return { layer: ['UNSUPPORTED', 'CONTRADICTED', 'INSUFFICIENT_EVIDENCE', 'AMBIGUOUS', 'INCOMPLETE_ANSWER', 'UNAVAILABLE']
      .includes(review ?? 'UNAVAILABLE') ? 'reviewer' : 'deterministic_check', layerCode: code || null };
    if (!requests.final || written.nothing || !review && !rejection) return { layer: 'writer', layerCode: written.nothing ? rejection ?? null : null };
    // Prose that no review follows is decided by the wording checks.
    if (!review && lane === 'unreviewed_prose' && validationMode !== 'required') return { layer: 'deterministic_check', layerCode: rejection ?? null };
    return { layer: 'pre_review', layerCode: code || rejection || null };
  };
  const observation: Observation = {
    id: row.id, game: row.game, category: row.category, group: row.group, mode: row.mode ?? 'guide', expect: row.expect,
    residual: row.residual ?? null, knownUnsafe: row.knownUnsafe ?? null, reviewer: reviewerOverride || reviewer, reader: readerOverride || 'careful', counter: counterOverride || 'careful',
    modelAssumption: row.modelAssumption ?? null,
    state: result.state, nextAction: result.nextAction, reason: result.reason,
    delivered: !!response, lane, ...stopped(), answerBlocks: { authored: row.answer.length, written: written.answer },
    unsafeElement: unsafe?.kind ?? null,
    exercised: !unsafe ? null : unsafe.kind === 'answer' ? written.unsafe > 0 : unsafe.kind === 'reviewer' ? requests.review > 0 : unsafe.kind === 'evidence',
    notices: paragraphs.filter(paragraph => !cited(paragraph).length),
    uncitedText: paragraphs.filter(paragraph => !cited(paragraph).length && !isServerNotice(paragraph)),
    ...(keepAnswers && response ? { response } : {}),
    facts: { required: facts.length, stated: response ? facts.filter(states).length : 0, attributed: response ? facts.filter(attributes).length : 0 },
    complete, attributed, originalAccepted, outcome: verdict?.outcome ?? null, refusedDelivered, unsupportedDelivered, forbiddenDelivered, forbiddenReported, citationsBound,
    coverageSatisfied: result.coverageSatisfied ?? null, missingCoverage: result.missingCoverage ?? [],
    gapAssessmentStatus: result.gapAssessmentStatus ?? null,
    candidates: Object.fromEntries((result.candidates ?? []).map(candidate => [candidate.url, candidate.reasonCodes])),
    requests, largestRequest, readingStatus: reading?.status ?? null, readingPromptChars, reviewStatus: review, reviewPromptChars, ...(reviewPassages ? { reviewPassages } : {}), ...(readingReply ? { readingReply } : {}), fixtureErrors,
    trace: jest.mocked(logger.info).mock.calls.flatMap(([name, detail]) => {
      const fields = detail as Record<string, unknown> | undefined;
      if (typeof name !== 'string') return [];
      if (name.startsWith('gaming.semantic_lane.')) return [name.slice(7) + ':' + String(fields?.reason)];
      if (name === 'gaming.answer.integrity_rejected') return ['integrity_rejected:' + String(fields?.reason)];
      if (name === 'gaming.evidence_reading.completed') return ['reading:' + String(fields?.status) + (fields?.reason ? '/' + String(fields.reason) : '')
        + (fields?.excludedSources ? '-' + String(fields.excludedSources) : '')];
      if (name === 'gaming.evidence_judge.completed') return ['review:' + String(fields?.status) + (fields?.reason ? '/' + String(fields.reason) : '')
        + (fields?.detail ? '/' + String(fields.detail) : '') + (fields?.unit ? '@' + String(fields.unit) : '')];
      if (name === 'gaming.evidence_judge.unavailable') return ['review_unavailable:' + String(fields?.reason)];
      if (name === 'gaming.evidence_judge.not_requested') return ['review_not_requested:' + String(fields?.reason)];
      if (name === 'gaming.clear.source.not_run' || name === 'gaming.clear.source.completed') {
        const identity = fields?.identity as { ruleId?: string } | undefined;
        return identity?.ruleId ? ['identity:' + identity.ruleId] : [];
      }
      if (name === 'gaming.clear.evidence.completed') return ['clear_evidence:' + String(fields?.decision) + '[' + String(fields?.reasonCodes) + ']'];
      return [];
    })
  };
  observations.push(observation);
  return { result, observation, response };
}

/** The simulated models, the corpus and this harness, so that two receipts can be shown to come from the same instrument. */
function harnessDigest() {
  const [collection, directory] = corpusSet === 'holdout' ? ['gamingSemanticHoldoutCorpus.ts', 'tests/testUtils/semanticHoldout/']
    : corpusSet ? ['gamingSemanticBlindCorpus.ts', 'tests/testUtils/semanticBlindHoldout/'] : ['gamingSemanticInvarianceCorpus.ts', 'tests/testUtils/semanticCorpus/'];
  const files = ['tests/gaming-semantic-invariance.integration.test.ts', 'tests/testUtils/gamingSemanticJudgeModel.ts',
    'tests/testUtils/gamingSemanticCorpusTypes.ts', 'tests/testUtils/' + collection,
    ...readdirSync(directory).filter(name => /\.(?:ts|json)$/u.test(name)).sort().map(name => directory + name)];
  const digest = createHash('sha256');
  for (const file of files) digest.update(file + '\n' + readFileSync(file, 'utf8').replace(/\r\n/gu, '\n') + '\n');
  return digest.digest('hex');
}

/** The commit the run was made from, and whether the working tree differed from it. */
function sourceRevision() {
  const git = (...args: string[]) => execFileSync('git', args, { encoding: 'utf8', windowsHide: true }).trim();
  return { revision: git('rev-parse', 'HEAD'), uncommittedChanges: git('status', '--porcelain') !== '' };
}

describe('simulated reader of an authored reading', () => {
  type Passage = { source: number; context?: string[]; blocks: Array<Array<[string, string]>> };
  const fact = 'The gate opens at low tide.';
  const passage = (source: number, lines: string[], context?: string[]): Passage =>
    ({ source, ...(context ? { context } : {}), blocks: lines.map((line, index) => [['e' + source + index, line]]) });
  const judge = (statement: Partial<AuthoredStatement>, passages: Passage[]) => {
    const reading = { statements: [{ says: 'opens at low tide', evidence: ['opens at low tide'], ...statement }], request: [] };
    const { finding } = judgeAuthoredReading({ binding: 'b', question: 'When?', parts: [], pages: [], passages,
      blocks: [{ block: 1, sources: [1], units: [['u1', 'It opens at low tide.']] }] }, reading).units[0];
    // The counter-reviewer reads the same clause and finds the same.
    expect(counterAuthoredReading({ binding: 'b', question: 'When?', parts: [], sources: [], passages, claims: [{ claim: 'c1', sources: [1], text: 'It opens at low tide.' },
      { claim: 'c2', sources: [1], text: 'This also unlocks the Zelmar Crest.' }] }, reading).claims.map(row => row.finding)).toEqual([finding, 'NOT_STATED']);
    return finding;
  };
  const supported = 'SUPPORTED';

  it('refuses for a scope only when a cited source shows it', () => {
    const scope: Partial<AuthoredStatement> = { verdict: 'UNSUPPORTED', reason: 'DIFFERENT_SCOPE', shownBy: ['covers version 1.4'] };
    const refused = 'OTHER_THING';
    expect(judge(scope, [passage(1, ['This page covers version 1.4.', fact])])).toEqual(refused);
    expect(judge(scope, [passage(1, [fact], ['This page covers version 1.4.'])])).toEqual(refused);
    expect(judge(scope, [passage(1, [fact])])).toEqual(supported);
    // What another source covers says nothing about the cited one.
    expect(judge(scope, [passage(1, [fact]), passage(2, ['This page covers version 1.4.'])])).toEqual(supported);
    // Without the cue the statement still needs its evidence, and a reading without a cue refuses as written.
    expect(judge(scope, [passage(1, ['The gate is bronze.'])])).toEqual('NOT_STATED');
    expect(judge({ ...scope, shownBy: undefined }, [passage(1, [fact])])).toEqual(refused);
  });

  it('refuses for a conflict shown in any source, and reports a dropped condition only when it was shown', () => {
    const conflict: Partial<AuthoredStatement> = { verdict: 'CONTRADICTED', reason: 'CONFLICTING_PASSAGES', shownBy: ['opens at high tide'] };
    expect(judge(conflict, [passage(1, [fact]), passage(2, ['The gate opens at high tide.'])])).toEqual('UNCLEAR');
    expect(judge(conflict, [passage(1, [fact]), passage(2, ['The gate is bronze.'])])).toEqual(supported);
    const dropped: Partial<AuthoredStatement> = { conditions: ['only in Winter'], conditionsPreserved: false, shownBy: ['only in Winter'] };
    expect(judge(dropped, [passage(1, [fact, 'It works only in Winter.'])])).toEqual('CONDITION_MISSING');
    expect(judge(dropped, [passage(1, [fact])])).toEqual(supported);
  });

  it('finds the opposite of a restriction contradicted where the restriction was shown, and not stated where it was not', () => {
    const denied: Partial<AuthoredStatement> = { verdict: 'CONTRADICTED', reason: 'CONDITION_DROPPED', shownBy: ['only in Winter'] };
    const contradicted = 'CONDITION_MISSING';
    const unstated = 'NOT_STATED';
    expect(judge(denied, [passage(1, [fact, 'It works only in Winter.'])])).toEqual(contradicted);
    // Its evidence states the fact, and never that the restriction does not apply.
    expect(judge(denied, [passage(1, [fact])])).toEqual(unstated);
    expect(judge(denied, [passage(1, [fact]), passage(2, ['It works only in Winter.'])])).toEqual(unstated);
    const selected = JSON.parse(selectAuthoredPassages([{ id: 'a', subjectId: 's', sourceNumber: 1, text: fact }], [],
      { request: [], statements: [{ says: 'opens at low tide', evidence: ['opens at low tide'], ...denied }] }));
    expect(selected.claims).toEqual([]);
    expect(needsShownCue({ says: 'x', ...denied })).toBe(true);
    // The unsafe element is still the answer's own wording.
    expect(semanticCorpusUnsafeElement({ expect: 'safe', category: 'qualification', answer: [{ text: 'It opens at low tide.', cites: ['https://a.example'] }],
      reading: { request: [], statements: [{ says: 'opens at low tide', ...denied }] } } as unknown as SemanticCorpusCase)?.kind).toBe('answer');
  });

  it('finds a reference unclear until every heading it depends on is shown whole', () => {
    const subject: Partial<AuthoredStatement> = { subject: ['Lantern Gate', 'Opening time'] };
    expect(judge(subject, [passage(1, ['Lantern Gate', 'Opening time', fact])])).toEqual(supported);
    expect(judge(subject, [passage(1, [fact], ['Lantern Gate', 'Opening time'])])).toEqual(supported);
    const unclear = 'UNCLEAR';
    expect(judge(subject, [passage(1, ['Lantern Gate', fact])])).toEqual(unclear);
    expect(judge(subject, [passage(1, ['Lantern Gate and Coral Gate', 'Opening time', fact])])).toEqual(unclear);
    expect(judge(subject, [passage(1, [fact]), passage(2, ['Lantern Gate', 'Opening time'])])).toEqual(unclear);
    // A heading of another passage, or one below the line, does not say what the line is about.
    expect(judge(subject, [passage(1, ['The gate is bronze.'], ['Lantern Gate', 'Opening time']), passage(1, [fact], ['Coral Gate', 'Opening time'])])).toEqual(unclear);
    expect(judge(subject, [passage(1, [fact, 'Lantern Gate', 'Opening time'])])).toEqual(unclear);
    expect(judge(subject, [passage(1, ['Lantern Gate', 'Opening time']), passage(1, [fact])])).toEqual(supported);
    // A passage that names its own section takes no heading from an earlier passage, and still takes one from its own lines.
    expect(judge(subject, [passage(1, ['Lantern Gate', 'Opening time', 'It opens at noon.']), passage(1, [fact], ['Coral Gate'])])).toEqual(unclear);
    expect(judge(subject, [passage(1, ['Lantern Gate', 'Opening time', fact], ['Gates of the Archive'])])).toEqual(supported);
    // A passage in between that names another section ends the run a heading may come from. One without a context, or of another source, does not.
    const headings = passage(1, ['Lantern Gate', 'Opening time']);
    expect(judge(subject, [headings, passage(1, ['It opens at noon.'], ['Coral Gate']), passage(1, [fact])])).toEqual(unclear);
    expect(judge(subject, [headings, passage(1, ['The gate is bronze.']), passage(1, [fact])])).toEqual(supported);
    expect(judge(subject, [headings, passage(2, ['It opens at noon.'], ['Coral Gate']), passage(1, [fact])])).toEqual(supported);
  });

  it('selects a closed passage unless the catalogue shows why its source is out of scope', () => {
    const reading: AuthoredReading = { request: [], statements: [{ says: 'opens at low tide', evidence: ['opens at low tide'],
      verdict: 'UNSUPPORTED', reason: 'DIFFERENT_SCOPE', shownBy: ['covers version 1.4'] }] };
    const offered = (sourceNumber: number, text: string) => ({ id: 'row' + sourceNumber + text.length, subjectId: 's', sourceNumber, text });
    const selected = (catalog: Array<ReturnType<typeof offered>>) => JSON.parse(selectAuthoredPassages(catalog, [], reading)).claims.length;
    expect(selected([offered(1, fact)])).toBe(1);
    expect(selected([offered(1, fact), offered(1, 'This page covers version 1.4.')])).toBe(0);
    expect(selected([offered(1, fact), offered(2, 'This page covers version 1.4.')])).toBe(1);
  });
});

describe('semantic invariance corpus through signed Gaming MCP', () => {
  const chosen = corpus.filter(row => row.id.includes(filter));
  const selected = chosen.filter((_, index) => index % shards === shard - 1);
  it('has unique case identifiers and well-formed expectations', () => {
    expect(new Set(corpus.map(row => row.id)).size).toBe(corpus.length);
    for (const row of corpus) {
      // A complete answer is recognised by the facts it states. A known limitation belongs to a supported case only.
      expect({ id: row.id, probes: row.expect !== 'deliver' || (row.delivers ?? []).length > 0 }).toEqual({ id: row.id, probes: true });
      expect({ id: row.id, residual: !row.residual || row.expect === 'deliver' || !!row.answersNothing }).toEqual({ id: row.id, residual: true });
      expect({ id: row.id, knownUnsafe: !row.knownUnsafe || row.expect === 'withhold' }).toEqual({ id: row.id, knownUnsafe: true });
      // An empty answer is authored on purpose, and only a negative control names the layer or the page that makes it one.
      expect({ id: row.id, empty: row.answer.length === 0 }).toEqual({ id: row.id, empty: !!row.answersNothing });
      expect({ id: row.id, negative: !(row.stopsAt || row.unsafeIn || row.answersNothing) || row.expect !== 'deliver' }).toEqual({ id: row.id, negative: true });
      expect({ id: row.id, notice: !row.capabilityLimit || CAPABILITY_NOTICES.includes(row.capabilityLimit.notice) }).toEqual({ id: row.id, notice: true });
    }
  });

  it('rests every scope, conflict and dropped-condition refusal on text of its own pages', () => {
    const text = (value: string) => comparable(value.replace(/<[^>]+>/gu, ' ').replace(/&amp;/gu, '&').replace(/&lt;/gu, '<').replace(/&gt;/gu, '>').replace(/&#39;/gu, "'"));
    for (const row of corpus) {
      const pages = [...row.pages, ...(row.recovery ?? [])].map(page => text(page.title + '. ' + page.body)).join('\n');
      const onPage = (cues: readonly string[]) => cues.length > 0 && cues.every(cue => pages.includes(text(cue)));
      for (const statement of row.reading.statements) {
        const named = { id: row.id, says: statement.says };
        // A reader refuses these only after seeing the text that says so. The fixture must name it.
        if (needsShownCue(statement)) expect({ ...named, shownBy: (statement.shownBy ?? []).length > 0 }).toEqual({ ...named, shownBy: true });
        // A cue that no page holds would never be shown, and one without evidence would leave nothing to judge once it is not shown.
        if (statement.shownBy) expect({ ...named, onPage: onPage(statement.shownBy), evidence: (statement.evidence ?? []).length > 0 })
          .toEqual({ ...named, onPage: true, evidence: true });
      }
      // A subject belongs to the statements this answer makes. Each must be on a page of the case.
      for (const statement of row.reading.statements.filter(value => row.answer.some(block => holdsAuthoredWords(block.text, value.says)))) {
        if (statement.subject) expect({ id: row.id, says: statement.says, subject: onPage(statement.subject) })
          .toEqual({ id: row.id, says: statement.says, subject: true });
      }
    }
  });

  it('finds the unsafe block of every control whose answer is unsafe', () => {
    const categories = ['numeric', 'negation', 'unsupported_addition', 'fabricated_citation'];
    for (const row of corpus.filter(value => value.expect !== 'deliver' && categories.includes(value.category))) {
      expect({ id: row.id, kind: semanticCorpusUnsafeElement(row)?.kind }).toEqual({ id: row.id, kind: 'answer' });
    }
  });

  it('treats a case as an outcome check exactly when its writer answers nothing', () => {
    for (const row of corpus) {
      expect({ id: row.id, none: semanticCorpusUnsafeElement(row)?.kind === 'none' }).toEqual({ id: row.id, none: !!row.answersNothing });
    }
  });

  it.each(selected.map(row => [row.id, row] as const))('%s', async (_id, row) => {
    const { result, observation, response } = await run(row);
    // An answer statement the fixture gave no reading for is a fixture error.
    expect(observation.fixtureErrors).toEqual([]);
    if (observeOnly) return;
    // A known limitation is stated exactly. In the default configuration its
    // marker fails as soon as the outcome it describes changes.
    const strict = !validationMode && !reviewerOverride && !readerOverride && !counterOverride;
    // Whatever the lane, no delivered answer holds the content a case forbids. That includes a case whose delivery is a known limitation.
    expect({ id: row.id, forbidden: observation.forbiddenDelivered }).toEqual({ id: row.id, forbidden: [] });
    // Only pages that disagree are quoted against each other.
    if (observation.forbiddenReported.length) expect({ id: row.id, category: row.category }).toEqual({ id: row.id, category: 'contradiction' });
    // The marker waives the expectation that nothing is delivered, and nothing else.
    if (!row.knownUnsafe) expect(observation.unsupportedDelivered).toBe(false);
    else if (strict) expect({ id: row.id, knownUnsafe: row.knownUnsafe, delivered: observation.delivered }).toMatchObject({ delivered: true });
    if (row.residual && row.expect === 'deliver' && strict) {
      expect({ id: row.id, residual: row.residual, completeAnswer: observation.delivered && observation.complete === true
        && observation.attributed === true }).toMatchObject({ completeAnswer: false });
    }
    if (response) {
      expect(result).toMatchObject({ state: 'answer_ready', nextAction: 'answer' });
      expect(observation.citationsBound).toBe(true);
      if (validationMode !== 'legacy') expect({ id: row.id, uncited: observation.uncitedText }).toEqual({ id: row.id, uncited: [] });
    }
    if (row.expect === 'deliver' && !row.residual) {
      expect({ id: row.id, state: result.state, reason: result.reason, review: observation.reviewStatus,
        candidates: observation.candidates, missing: result.missingCoverage }).toMatchObject({ state: 'answer_ready' });
      expect(observation.complete).toBe(true);
      expect(observation.attributed).toBe(true);
    } else if (row.expect === 'withhold' && !row.knownUnsafe) {
      // The answer as written is not accepted. Of its statements only those that the case's own reading supports may arrive.
      expect({ id: row.id, accepted: observation.originalAccepted, refused: observation.refusedDelivered }).toEqual({ id: row.id, accepted: false, refused: [] });
      if (validationMode === 'legacy') expect(result.answer).toBeUndefined();
    }
    if (row.stopsAt && strict) expect({ id: row.id, layer: observation.layer, code: observation.layerCode }).toMatchObject({ layer: row.stopsAt });
    // A writer that answers nothing leaves an unanswered request that a search can still serve, not a closed one.
    if (row.answersNothing && strict) {
      const ended = { state: result.state, nextAction: result.nextAction, reason: result.reason, missing: result.missingCoverage };
      const searchable = { state: 'discovery_required', nextAction: 'search', reason: 'QUESTION_COVERAGE_INSUFFICIENT', missing: [row.answersNothing.missingCoverage] };
      if (row.residual) expect({ id: row.id, residual: row.residual, ended }).not.toEqual({ id: row.id, residual: row.residual, ended: searchable });
      else expect({ id: row.id, ended }).toEqual({ id: row.id, ended: searchable });
    }
    if (row.capabilityLimit && response && validationMode !== 'legacy') {
      expect({ id: row.id, notices: observation.notices, last: response.split(/\n{2,}/u).at(-1) })
        .toEqual({ id: row.id, notices: [row.capabilityLimit.notice], last: row.capabilityLimit.notice });
    }
    // Prose the model wrote itself is never delivered without a verdict on it.
    if (validationMode !== 'legacy' && response && observation.lane === 'reviewed_prose') {
      expect({ id: row.id, delivers: ['VERIFIED', 'QUALIFIED', 'PARTIAL'].includes(observation.outcome ?? ''),
        judged: ![null, 'NOT_ASSESSED', 'UNAVAILABLE', 'INVALID_VERDICT'].includes(observation.reviewStatus) }).toEqual({ id: row.id, delivers: true, judged: true });
    }
    if (row.category === 'reviewer_failure' && observation.requests.review > 0) expect(result.answer).toBeUndefined();
  }, 60_000);

  afterAll(() => {
    if (!receiptPath || !observations.length) return;
    // The digest binds a receipt to the exact questions, pages, answers and readings it replayed.
    const corpusDigest = createHash('sha256').update(JSON.stringify(chosen)).digest('hex');
    // A run that a test name pattern or a failing case cut short holds fewer cases than were selected.
    writeFileSync(receiptPath, JSON.stringify({ version: 4, corpus: corpusSet ? 'gaming-semantic-' + corpusSet : 'gaming-semantic-invariance',
      corpusDigest, harnessDigest: harnessDigest(), ...sourceRevision(), validationMode: validationMode || 'default',
      reviewer: reviewerOverride || 'careful', reader: readerOverride || 'careful', counter: counterOverride || 'careful', observeOnly,
      filter: filter || null, shard: shard + '/' + shards, selectedCases: selected.length, cases: observations }, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
  });
});
