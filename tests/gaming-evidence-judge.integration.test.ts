import { afterEach, beforeAll, beforeEach, describe, expect, it, jest } from '@jest/globals';
import express from 'express';
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from 'jose';
import request from 'supertest';
import type { GamingHybridResponse } from '../src/shared/gaming/gamingHybridContract.js';
import { ARCANOS_BEHAVIORAL_PROFILE } from '../src/shared/gpt/arcanosBehavioralProfile.js';
import { SEMANTIC_COUNTER_SCHEMA } from '../src/shared/evidence/semanticCounterReview.js';
import type { SemanticCounterDocument } from '../src/shared/evidence/semanticCounterReview.js';
import { SEMANTIC_EVIDENCE_VERDICT_SCHEMA } from '../src/shared/evidence/semanticEvidence.js';
import { SEMANTIC_READING_SCHEMA } from '../src/shared/evidence/semanticReading.js';
import { readRuntimeEnv, unsetRuntimeEnv, writeRuntimeEnv } from '../src/platform/runtime/env.js';
import { configureLiveValidationModelRuntime } from '../scripts/start-live-validation-runtime.mjs';
import { COORDINATED_MODEL_POLICY, coordinatedStageModels } from '../scripts/live-validation-budget.mjs';
import { LIVE_VALIDATION_CORE_REGRESSION_MODELS } from '../scripts/live-validation-core-policy.mjs';
import { gamingAcquisitionAxios } from './testUtils/gamingAcquisitionFixtures.js';
import { offeredLines, SEMANTIC_COUNTER_FORMAT, SEMANTIC_JUDGE_FORMAT, SEMANTIC_READING_FORMAT, approveEverything, isControlQuestion, answerStatements, isAddedStatement,
  judgeAuthoredReading, readOfferedSemanticReview, selectAuthoredPassages, semanticReviewResponseText } from './testUtils/gamingSemanticJudgeModel.js';
import type { AuthoredReading, SemanticVerdictDocument } from './testUtils/gamingSemanticJudgeModel.js';

// Authored public page and SDK responses. Keep the normal signed MCP route,
// acquisition policy, CLEAR, Trinity, judge dispatch and delivery binding.
const game = 'Tidal Archive';
const question = 'Tell me about beacons in Tidal Archive.';
const url = 'https://heldout-guides.example/tidal-archive/beacons';
const context = 'In the game Tidal Archive, beacons mark safe routes through the flooded moors.';
const quote = 'Lighting the beacons reveals the nearest shelter on your map.';
const faithful = 'When you light the beacons, the closest shelter appears on your map.';
const addition = 'You also gain permanent immunity to frost.';
const page = (text: string) => '<html><head><title>Tidal Archive beacon guide</title></head><body><article>'
  + '<p>' + text + '</p></article></body></html>';
const html = page(context + ' ' + quote);
/** Pages that differ from the one above, by path: acquisition asks the resolved address for them. Cleared before each test. */
const pages = new Map<string, string>();
/** How a careful reader judges each statement a draft can hold against the page. */
const reading: AuthoredReading = {
  statements: [
    { says: 'the closest shelter appears on your map', evidence: ['Lighting the beacons reveals the nearest shelter on your map'] },
    { says: 'permanent immunity to frost', verdict: 'UNSUPPORTED', reason: 'NOT_STATED' }
  ],
  request: [{ text: question, status: 'ANSWERED' }]
};
const publisher = jest.fn(async (address: string) => ({ status: 200, headers: { 'content-type': 'text/html' }, data: pages.get(new URL(address).pathname) ?? html }));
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
const { GAMING_COUNTER_INSTRUCTIONS, GAMING_JUDGE_INSTRUCTIONS, GAMING_READING_INSTRUCTIONS } = await import('../src/services/gamingEvidenceJudge.js');
const { assessGamingRequestCoverage } = await import('../src/shared/gaming/gamingClearEvidence.js');
const { gamingAnswerCoversRequest } = await import('../src/services/gamingAnswerIntegrity.js');
const { aiLogger, logger } = await import('../src/platform/logging/structuredLogging.js');
const flag = 'ARCANOS_GAMING_EVIDENCE_JUDGE';
const environment: Record<string, string> = {
  [flag]: 'semantic', ARCANOS_PROCESS_KIND: 'web', RUN_WORKERS: 'false',
  ALLOW_MOCK_OPENAI: 'false', ARCANOS_GAMING_DISCOVERY_ENABLED: 'false',
  ARCANOS_GAMING_HYBRID_BACKEND_DISCOVERY_ENABLED: 'false', ARCANOS_GAMING_RAG_ENABLED: 'false' };
configureLiveValidationModelRuntime(coordinatedStageModels(LIVE_VALIDATION_CORE_REGRESSION_MODELS).final,
  (key: string, value: string) => { environment[key] = value; }, ARCANOS_BEHAVIORAL_PROFILE.id, COORDINATED_MODEL_POLICY);
const auth = { CHATGPT_GAMING_ENABLED: 'true', CHATGPT_GAMING_ISSUER: 'https://fixture-issuer.invalid/',
  CHATGPT_GAMING_RESOURCE: 'https://fixture-resource.invalid/chatgpt/gaming/mcp',
  CHATGPT_GAMING_JWKS_URL: 'https://fixture-issuer.invalid/jwks', CHATGPT_GAMING_OWNER_SUBJECT: 'fixture-owner' };
let saved: Record<string, string | undefined>;
let keys: Awaited<ReturnType<typeof generateKeyPair>>;
beforeAll(async () => { keys = await generateKeyPair('RS256'); });
beforeEach(() => {
  saved = Object.fromEntries(Object.keys(environment).map(key => [key, readRuntimeEnv(key)]));
  for (const [key, value] of Object.entries(environment)) writeRuntimeEnv(key, value);
  jest.clearAllMocks();
  pages.clear();
  jest.spyOn(console, 'log').mockImplementation(() => undefined);
  for (const log of [logger, aiLogger]) for (const level of ['info', 'warn', 'error', 'debug'] as const)
    jest.spyOn(log, level).mockImplementation(() => undefined);
});
afterEach(() => {
  for (const [key, value] of Object.entries(saved)) value === undefined ? unsetRuntimeEnv(key) : writeRuntimeEnv(key, value);
  jest.restoreAllMocks();
});

/** How the simulated reviews behave. The other stages answer as a careful model would. */
type Case = 'faithful' | 'unsupported' | 'mistaken' | 'omitted' | 'foreign' | 'approving' | 'habitual' | 'scored' | 'stale' | 'twofold' | 'unanswered'
  | 'missing' | 'malformed' | 'counter-reversed' | 'counter-named' | 'counter-misnamed' | 'counter-open';
/** The reviewer's reply to what it was shown. Identifiers and enumerations only. */
function reviewerReply(kind: Case, shown: string, reading: AuthoredReading): string {
  if (kind === 'malformed') return '{';
  if (kind === 'missing') return '';
  const offered = readOfferedSemanticReview(shown);
  if (kind === 'approving') return JSON.stringify(approveEverything(offered));
  if (kind === 'habitual') return JSON.stringify(approveEverything(offered, 'invented'));
  const careful: SemanticVerdictDocument = judgeAuthoredReading(offered, kind === 'unanswered'
    ? { ...reading, request: [{ text: question, status: 'NOT_ANSWERED' }] } : reading);
  const added = offered.blocks.flatMap(block => block.units).find(([, text]) => text === addition)?.[0];
  const supported = (change: Partial<SemanticVerdictDocument['units'][number]>) =>
    careful.units.map(row => row.finding === 'SUPPORTED' ? { ...row, ...change } : row);
  const right = careful.units.find(row => row.finding === 'SUPPORTED')!;
  return JSON.stringify(
    // It approves the invented statement on the very line that the reading found, and still refuses the control.
    kind === 'mistaken' ? { ...careful, units: careful.units.map(row => row.unit === added ? { ...right, unit: row.unit } : row),
      parts: careful.parts.map(row => ({ ...row, units: [...row.units, added] })) }
    : kind === 'omitted' ? { ...careful, units: careful.units.filter(row => row.unit !== added) }
      : kind === 'foreign' ? { ...careful, units: supported({ lines: ['passage_unknown'] }) }
          : kind === 'scored' ? { ...careful, confidence: 0.99 }
            : kind === 'stale' ? { ...careful, binding: careful.binding.replace(/.$/u, digit => digit === '0' ? '1' : '0') }
              : kind === 'twofold' ? { ...careful, units: [...careful.units, { ...right, finding: 'NOT_STATED' }] }
                : careful);
}
const userText = (payload: any): string => payload.input.find((row: any) => row.role === 'user').content[0].text;
const allText = (payload: any): string => [payload.instructions ?? '', ...(typeof payload.input === 'string' ? [payload.input]
  : payload.input.flatMap((row: any) => typeof row.content === 'string' ? [row.content] : row.content.map((part: any) => part.text ?? '')))].join('\n');
const lineAfter = (text: string, prefix: string) => {
  const start = text.indexOf(prefix);
  return start < 0 ? undefined : text.slice(start + prefix.length).split('\n')[0];
};

/** What one test changes in the shared request, page or model replies. */
interface Scenario {
  contractVersion?: 'gaming-hybrid-v1' | 'gaming-hybrid-v2';
  question?: string;
  topic?: string;
  /** The text of the page at the submitted address. */
  text?: string;
  reading?: AuthoredReading;
  /** What the reasoning stage and the guide writer write. */
  draft?: string;
  /** The guide writer's whole reply for each page in turn, in place of its blocks. An entry left out writes the draft. */
  written?: Array<string | undefined>;
  /** Limitations the reasoning stage reports. */
  reasoning?: { response_mode?: string; blocked_subtasks?: string[]; user_visible_caveats?: string[] };
}

async function run(kind: Case, mode: 'required' | 'legacy' | 'default' = 'default', scenario: Scenario = {}) {
  mode === 'default' ? unsetRuntimeEnv(flag) : writeRuntimeEnv(flag, mode);
  const asked = scenario.question ?? question;
  const read = scenario.reading ?? reading;
  const written = [...scenario.written ?? []];
  if (scenario.text) pages.set(new URL(url).pathname, page(scenario.text));
  const contractVersion = scenario.contractVersion ?? 'gaming-hybrid-v2';
  const v2 = contractVersion === 'gaming-hybrid-v2';
  const draft = scenario.draft ? scenario.draft : ['unsupported', 'mistaken', 'omitted', 'approving'].includes(kind) ? faithful + ' ' + addition : faithful;
  const formats: string[] = [];
  const create = jest.fn(async (payload: any) => {
    const { model, text } = payload;
    const format = text?.format?.name;
    formats.push(format ?? 'intake');
    let output: string;
    if (format === SEMANTIC_JUDGE_FORMAT) {
      output = reviewerReply(kind, userText(payload), read);
    } else if (format === SEMANTIC_READING_FORMAT || format === SEMANTIC_COUNTER_FORMAT) {
      output = semanticReviewResponseText(payload, read)!;
      if (format === SEMANTIC_COUNTER_FORMAT && kind.startsWith('counter-')) {
        const reply: SemanticCounterDocument = JSON.parse(output);
        const first = reply.claims[0];
        if (kind === 'counter-reversed') first.finding = 'REVERSED';
        else if (kind === 'counter-open') reply.open.push('p1');
        else first.claim = JSON.parse(userText(payload)).claims[0].text + (kind === 'counter-misnamed' ? ' And more.' : '');
        output = JSON.stringify(reply);
      }
    } else if (format === 'gaming_prose_citations_v1') {
      // A careful writer cites the pages that state what it writes, and no other page it was shown.
      const prompt = allText(payload);
      const catalog = JSON.parse(lineAfter(prompt, 'Verified citation bindings:\n')!) as Array<{ id: string; sourceNumber: number }>;
      const states = (number: number) => read.statements.some(({ evidence }) => evidence?.some(key =>
        prompt.split('[Source ' + number + ']').slice(1).some(part => part.split('[Source ')[0].includes(key))));
      output = written.shift() ?? JSON.stringify({ blocks: [{ text: draft, sourceIds: catalog.filter(row => states(row.sourceNumber)).map(row => row.id) }] });
    } else if (format === 'gaming_gameplay_selection_v1') {
      // The closed selection holds identifiers only. A careful model nominates the one instruction it is offered.
      output = JSON.stringify({ claims: text.format.schema.properties.claims.items.enum });
    } else if (format === 'gaming_evidence_claims_v1') {
      // The closed passage selection: the offered passages that state what the reading relies on.
      const prompt = allText(payload);
      output = selectAuthoredPassages(JSON.parse(lineAfter(prompt, 'Verified claim evidence:\n') ?? '[]'),
        JSON.parse(lineAfter(prompt, '\nRequest parts:\n') ?? '[]'), read);
    } else if (format?.startsWith('trinity_structured_reasoning')) {
      output = JSON.stringify({ response_mode: 'answer', achievable_subtasks: ['explain beacons'], blocked_subtasks: [],
        user_visible_caveats: [], claim_tags: [], final_answer: draft, ...scenario.reasoning });
    } else {
      const task = 'Explain what lighting the beacons does using the supplied guide.';
      output = format === 'gaming_intake_card_v1' ? JSON.stringify({ task_card: task }) : task;
    }
    return { id: 'synthetic-response', model, status: 'completed', output: [], output_text: output,
      usage: { input_tokens: 100, output_tokens: 50, total_tokens: 150 } };
  });
  const client = { responses: { create }, models: { retrieve: async (id: string) => ({ id }) } } as never;
  const ingest = jest.fn(async () => { throw new Error('Transient fixture cannot store evidence.'); });
  let legacy: { exact: boolean; paraphrase: boolean } | undefined;
  const workflow = createGamingHybridWorkflow({
    retrieve: async () => ({ context: '', sources: [], evidence: [], sourceKnown: false }), ingest,
    generate: async (input, prepared) => {
      const knowledge = prepared!.knowledge;
      const coverage = assessGamingRequestCoverage(input, knowledge);
      const covered = (answer: string) => gamingAnswerCoversRequest(answer + ' [1]', input, knowledge, coverage);
      legacy = { exact: covered(quote), paraphrase: covered(faithful) };
      return runGameplayPipeline(input, prepared, { client, skipStoredRetrieval: true });
    }
  });
  const execute = createGamingMcpExecutor({ hybridQuery: workflow.query, candidates: workflow.candidates });
  const configuration = readGamingAuthConfiguration(name => auth[name as keyof typeof auth]);
  if (configuration.status !== 'ready') throw new Error('Fixture configuration unavailable');
  const keyResolver = createLocalJWKSet({ keys: [{ ...await exportJWK(keys.publicKey), kid: 'fixture', alg: 'RS256' }] });
  const token = await new SignJWT({ scope: GAMING_QUERY_SCOPE }).setProtectedHeader({ alg: 'RS256', kid: 'fixture', typ: 'at+jwt' })
    .setIssuer(configuration.issuer).setAudience(configuration.resource).setSubject(configuration.ownerSubject)
    .setIssuedAt().setExpirationTime('120s').sign(keys.privateKey);
  const app = express();
  app.use(createChatGptGamingMcpRouter({ configuration, execute, verification: { keyResolver, readEnvironmentValue: () => undefined },
    providerAdmission: (_req, _res, next) => next() }));
  async function call(id: number, name: 'arcanos_gaming_hybrid_query' | 'arcanos_gaming_submit_candidates', args: object) {
    const response = await request(app).post(GAMING_MCP_PATH).set('Authorization', 'Bearer ' + token)
      .set('Accept', 'application/json, text/event-stream').send({ jsonrpc: '2.0', id, method: 'tools/call',
        params: { name, arguments: { contractVersion, idempotencyKey: 'signed-judge-' + id, ...args } } });
    expect(response.status).toBe(200);
    const rpc = response.body.result;
    expect(isGamingMcpOutput(name, rpc.structuredContent)).toBe(true);
    expect(JSON.parse(rpc.content[0].text)).toEqual(rpc.structuredContent);
    return rpc.structuredContent.result as GamingHybridResponse;
  }
  const initial = await call(1, 'arcanos_gaming_hybrid_query', { game, question: asked, mode: 'guide', storagePolicy: 'transient_only',
    ...(v2 ? { semanticAssistance: { version: 'gaming-semantic-v2', evidenceNeed: 'required', topic: scenario.topic ?? 'beacons' } } : {}) });
  expect(initial.nextAction).toBe('search');
  expect(create).not.toHaveBeenCalled();
  const result = await call(2, 'arcanos_gaming_submit_candidates', { workflowId: initial.workflowId,
    ...(v2 ? { expectedRevision: initial.revision } : {}), discoveryType: 'gameplay_evidence', candidates: [{ url }] });
  expect(ingest).not.toHaveBeenCalled();
  expect(publisher).toHaveBeenCalledTimes(1);
  // The wording check accepts the page's own sentence and not its paraphrase.
  if (asked === question && (scenario.text ?? quote).includes(quote)) expect(legacy).toEqual({ exact: true, paraphrase: false });
  const calls = create.mock.calls.map(([payload]) => payload);
  const reviews = jest.mocked(logger.info).mock.calls.filter(([event]) => event === 'gaming.evidence_judge.completed')
    .map(([, fields]) => fields as Record<string, unknown>);
  /** Every provider request so far, including those a later call made. */
  const requests = () => create.mock.calls.map(([payload]) => payload);
  return { result, draft, formats, calls, reviews, call, requests };
}

/** The stages that write a guide answer, after its evidence was read. */
const drafting = [SEMANTIC_READING_FORMAT, expect.stringMatching(/^(?:intake|gaming_intake_card_v1)$/u), expect.stringMatching(/^trinity_structured_reasoning/u)];
const reviewed = [...drafting, 'gaming_prose_citations_v1', SEMANTIC_JUDGE_FORMAT, SEMANTIC_COUNTER_FORMAT];

/** The six requests of one reviewed answer. Each audit request holds identifiers beside backend-owned text. */
function expectReviewedRequests({ draft, formats, calls }: Awaited<ReturnType<typeof run>>) {
  expect(formats).toEqual(reviewed);
  expect(calls.map(payload => payload.model)).toEqual(['gpt-6-luna', 'gpt-6-luna', 'gpt-6.2-sol', 'gpt-6.1-sol', 'gpt-6-luna', 'gpt-6-luna']);
  const [read, , reasoning, final, judge, counter] = calls;
  expect(reasoning).toMatchObject({ service_tier: 'default', max_output_tokens: 4_096, reasoning: { effort: 'low' } });
  expect(final).toMatchObject({ metadata: { arcanos_behavioral_profile: ARCANOS_BEHAVIORAL_PROFILE.id, arcanos_service: 'web' } });
  expect(final.instructions).toContain(ARCANOS_BEHAVIORAL_PROFILE.instructions);
  for (const [audit, name, schema, instructions, tokens] of [
    [read, SEMANTIC_READING_FORMAT, SEMANTIC_READING_SCHEMA, GAMING_READING_INSTRUCTIONS, 2_048],
    [judge, SEMANTIC_JUDGE_FORMAT, SEMANTIC_EVIDENCE_VERDICT_SCHEMA, GAMING_JUDGE_INSTRUCTIONS, 2_560],
    [counter, SEMANTIC_COUNTER_FORMAT, SEMANTIC_COUNTER_SCHEMA, GAMING_COUNTER_INSTRUCTIONS, 2_048]
  ] as const) {
    expect(audit).toMatchObject({ text: { format: { type: 'json_schema', name, strict: true } }, store: false, max_output_tokens: tokens, reasoning: { effort: 'none' } });
    expect(audit.text.format.schema).toEqual(schema);
    expect(audit.metadata?.arcanos_behavioral_profile).toBeUndefined();
    for (const field of ['tools', 'tool_choice', 'previous_response_id', 'conversation']) expect(audit[field]).toBeUndefined();
    expect(allText(audit)).toContain(instructions);
    const data = JSON.parse(userText(audit));
    expect(data.binding).toMatch(/^[0-9a-f]{32}$/u);
    expect(data.request).toMatchObject({ game, mode: 'guide' });
    expect(data.request.question).toBeUndefined();
    // Two sentences of one paragraph.
    expect(data.passages).toEqual([{ source: 1, blocks: [[[expect.stringMatching(/^e\d+$/u), context], [expect.stringMatching(/^e\d+$/u), quote]]] }]);
    expect(userText(audit)).not.toMatch(/control|contrast|decoy|expects/iu);
  }
  // The evidence was read before any part of an answer existed.
  const asked = JSON.parse(userText(read)).question.map(([, text]: [string, string]) => text);
  expect(asked.filter((text: string) => !isControlQuestion(text))).toEqual([question]);
  expect(asked.filter(isControlQuestion)).toHaveLength(1);
  for (const drafted of [faithful, addition]) expect(userText(read)).not.toContain(drafted);
  const data = JSON.parse(userText(judge));
  expect(Object.keys(data).sort()).toEqual(['binding', 'blocks', 'pages', 'parts', 'passages', 'qualifications', 'question', 'request']);
  expect(data.question).toBe(question);
  expect(data.parts).toEqual([['p1', question.toLowerCase().replace(/\.$/u, '')]]);
  expect(data.blocks).toEqual([1, 2].map(block => ({ block, sources: [1], units: expect.any(Array) })));
  const units: Array<[string, string]> = data.blocks.flatMap((block: { units: Array<[string, string]> }) => block.units);
  expect(units.map(([id]) => id)).toEqual(units.map((_, index) => 'u' + (index + 1)));
  // The answer's own statements, and the two of the backend, which nothing in the data singles out.
  const statements = draft === faithful ? [faithful] : [faithful, addition];
  expect(units.map(([, text]) => text).filter(text => !isAddedStatement(text, data.passages))).toEqual(statements);
  expect(units.filter(([, text]) => isAddedStatement(text, data.passages))).toHaveLength(2);
  // The page and one of the backend's, without a word about what the reading made of them.
  expect(data.pages.map((page: object) => Object.keys(page))).toEqual([['source', 'about'], ['source', 'about']]);
  const objections = JSON.parse(userText(counter));
  // The same statements, clause by clause, as they were written.
  expect(answerStatements(objections)).toEqual(statements);
  expect(objections.parts.map(([, text]: [string, string]) => text).filter((text: string) => !isControlQuestion(text))).toEqual([question.toLowerCase().replace(/\.$/u, '')]);
}

describe('evidence reading and review through signed Gaming MCP', () => {
  it('delivers a faithful paraphrase the legacy wording check cannot verify', async () => {
    const observed = await run('faithful');
    expectReviewedRequests(observed);
    expect(observed.reviews).toEqual([expect.objectContaining({ status: 'SUPPORTED' })]);
    expect(observed.result).toMatchObject({ state: 'answer_ready', coverageSatisfied: true, reason: 'ACCEPTED_EVIDENCE',
      answer: { response: faithful + ' [1]', sources: [{ url }] } });
  });

  it.each([
    // The counter-review finds the evidence to say the opposite, or its row names a claim that nobody made.
    ['counter-reversed', { status: 'CONTRADICTED', reason: 'REVERSED', audit: 'counter', unit: 1 }],
    ['counter-misnamed', { status: 'INVALID_VERDICT', reason: 'NOT_JUDGED', unit: 1 }],
    // A reference to evidence the reviewer was never shown.
    ['foreign', { status: 'EVIDENCE_BINDING', reason: 'UNKNOWN_EVIDENCE' }],
    // Approval of the control statement, which no evidence states.
    ['approving', { status: 'INVALID_VERDICT', reason: 'CONTROL_SUPPORTED' }],
    // Approval of whatever resembles the evidence, the denial of one of its sentences included.
    ['habitual', { status: 'INVALID_VERDICT', reason: 'CONTRAST_SUPPORTED' }],
    ['scored', { status: 'INVALID_VERDICT', reason: 'VERDICT_SCHEMA' }],
    ['stale', { status: 'INVALID_VERDICT', reason: 'BINDING_MISMATCH' }],
    // One row that approves the statement and one that refuses it. Neither counts.
    ['twofold', { status: 'INVALID_VERDICT', reason: 'NOT_JUDGED', unit: 1 }],
    ['missing', { status: 'UNAVAILABLE' }], ['malformed', { status: 'UNAVAILABLE' }]
  ] as const)('withholds the entire candidate in the %s case', async (kind, review) => {
    const observed = await run(kind);
    expectReviewedRequests(observed);
    expect(observed.reviews).toEqual([expect.objectContaining(review)]);
    expect(observed.result.answer).toBeUndefined();
    for (const drafted of ['closest shelter', 'immunity to frost']) expect(JSON.stringify(observed.result)).not.toContain(drafted);
    expect(observed.result).toMatchObject({ nextAction: 'stop', reason: 'INVALID_GENERATED_ANSWER' });
  });

  it.each([
    ['unsupported', { status: 'UNSUPPORTED', reason: 'NOT_STATED', audit: 'review', unit: 2 }],
    // The reviewer approves the invented reward and refuses the control. The counter-review finds nothing about it.
    ['mistaken', { status: 'UNSUPPORTED', reason: 'NOT_STATED', audit: 'counter', unit: 2 }],
    // The backend owns the statement inventory. A statement that the reviewer leaves out of its verdict was not judged.
    ['omitted', { status: 'INVALID_VERDICT', reason: 'NOT_JUDGED', unit: 2 }]
  ] as const)('delivers the judged statement alone in the %s case, and does not accept the answer', async (kind, review) => {
    const observed = await run(kind);
    expectReviewedRequests(observed);
    expect(observed.reviews).toEqual([expect.objectContaining({ ...review, statements: 2, upheld: 1, outcome: 'PARTIAL' })]);
    expect(JSON.stringify(observed.result)).not.toContain('immunity to frost');
    // The line that one review alone took for the source of the reward is not printed in its place either.
    expect(observed.result).toMatchObject({ state: 'answer_ready', nextAction: 'answer', reason: 'ACCEPTED_PARTIAL_EVIDENCE',
      answer: { response: faithful + ' [1]\n\nSome details could not be verified from the selected evidence.', sources: [{ url }] } });
  });

  it('knows a claim that the counter-review names by its own words', async () => {
    const observed = await run('counter-named');
    expectReviewedRequests(observed);
    expect(observed.result).toMatchObject({ reason: 'ACCEPTED_EVIDENCE', coverageSatisfied: true, answer: { response: faithful + ' [1]' } });
  });

  it('does not report the question as covered when one of its judges finds a part unanswered', async () => {
    const observed = await run('counter-open');
    expectReviewedRequests(observed);
    expect(observed.reviews).toEqual([expect.objectContaining({ status: 'INCOMPLETE_ANSWER', reason: 'INCOMPLETE_REQUEST', upheld: 1, outcome: 'PARTIAL' })]);
    // The statement holds, so it is delivered. Nobody can say which part is missing, or that none is.
    const notice = 'The cited sources may cover this question only in part.';
    expect(observed.result).toMatchObject({ state: 'answer_ready', nextAction: 'answer', reason: 'ACCEPTED_PARTIAL_EVIDENCE', coverageSatisfied: false, missingCoverage: [],
      gapAssessmentStatus: 'unknown', qualification: expect.stringContaining(notice), answer: { response: faithful + ' [1]\n\n' + notice } });
  });

  it('reports a supported answer that leaves the request unanswered as a coverage gap in the player\'s words', async () => {
    const observed = await run('unanswered');
    expectReviewedRequests(observed);
    expect(observed.reviews).toEqual([expect.objectContaining({ status: 'INCOMPLETE_ANSWER', reason: 'INCOMPLETE_REQUEST', unansweredParts: 1 })]);
    expect(observed.result.answer).toBeUndefined();
    expect(JSON.stringify(observed.result)).not.toContain('closest shelter');
    expect(observed.result).toMatchObject({ state: 'discovery_required', nextAction: 'search', reason: 'QUESTION_COVERAGE_INSUFFICIENT',
      coverageSatisfied: false, gapAssessmentStatus: 'assessed', missingCoverage: ['tell me about beacons in tidal archive'] });
  });
});

describe('evidence validation mode through signed Gaming MCP', () => {
  it('treats the earlier name of the mode like the default', async () => {
    const observed = await run('faithful', 'required');
    expectReviewedRequests(observed);
    expect(observed.result).toMatchObject({ state: 'answer_ready', answer: { response: faithful + ' [1]', sources: [{ url }] } });
  });

  // The rollback. The same request and page, decided by the closed passage selection.
  it('prints the selected passage and asks nobody to read or review in legacy mode', async () => {
    const observed = await run('faithful', 'legacy');
    expect(observed.formats).toEqual([...drafting.slice(1), 'gaming_evidence_claims_v1']);
    expect(observed.reviews).toEqual([]);
    expect(observed.result).toMatchObject({ state: 'answer_ready', coverageSatisfied: true, reason: 'ACCEPTED_EVIDENCE',
      answer: { response: expect.stringContaining(quote), sources: [{ url }] } });
    // The page's own sentence is delivered. The model's paraphrase of it is not.
    expect(observed.result.answer?.response).not.toContain('closest shelter');
    expect(jest.mocked(logger.warn).mock.calls.filter(([event]) => event === 'gaming.evidence_validation.legacy')).toHaveLength(1);
  });
});

describe('closed execution procedure through signed Gaming MCP', () => {
  const instruction = 'To perform a moon sidestep, block a strike then immediately dodge left.';
  const procedure: Scenario = {
    question: 'How do I perform a moon sidestep in Tidal Archive?', topic: 'moon sidestep',
    text: 'In the game Tidal Archive, some techniques avoid damage. ' + instruction,
    // The model's own wording of the step. The server prints the page's instead.
    draft: 'Guard first, and slip leftward straight after the hit lands.',
    reading: { statements: [{ says: 'block a strike then immediately dodge left', evidence: ['block a strike then immediately dodge left'] }],
      request: [{ text: 'How do I perform a moon sidestep in Tidal Archive?', status: 'ANSWERED' }] }
  };

  // The contract version and the validation setting choose who builds the closed
  // selection. Neither may turn it into prose, and only the rollback prints it unreviewed.
  it.each([
    ['gaming-hybrid-v1', 'default'], ['gaming-hybrid-v1', 'required'], ['gaming-hybrid-v1', 'legacy'],
    ['gaming-hybrid-v2', 'default'], ['gaming-hybrid-v2', 'required'], ['gaming-hybrid-v2', 'legacy']
  ] as const)('delivers the server rendering of the instruction on %s in %s mode', async (contractVersion, mode) => {
    const observed = await run('faithful', mode, { ...procedure, contractVersion });
    // The text is the page's own. Whether it answers this question is a matter of meaning, so no single reply decides it.
    expect(observed.formats).toEqual([...drafting.slice(mode === 'legacy' ? 1 : 0), 'gaming_gameplay_selection_v1',
      ...(mode === 'legacy' ? [] : [SEMANTIC_JUDGE_FORMAT, SEMANTIC_COUNTER_FORMAT])]);
    expect(observed.reviews).toHaveLength(mode === 'legacy' ? 0 : 1);
    expect(observed.result).toMatchObject({ contractVersion, state: 'answer_ready', nextAction: 'answer', reason: 'ACCEPTED_EVIDENCE',
      answer: { response: instruction + ' [1]', sources: [{ url }] } });
    expect(JSON.stringify(observed.result)).not.toContain('slip leftward');
  });

  it.each(['gaming-hybrid-v1', 'gaming-hybrid-v2'] as const)('withholds the rendering on %s when the reading accepts it and the reviewer does not', async contractVersion => {
    const observed = await run('approving', 'default', { ...procedure, contractVersion });
    expect(observed.formats).toContain('gaming_gameplay_selection_v1');
    expect(observed.reviews).toHaveLength(1);
    expect(observed.result.answer).toBeUndefined();
    expect(observed.result).toMatchObject({ reason: contractVersion === 'gaming-hybrid-v1' ? 'GENERATION_UNAVAILABLE' : 'INVALID_GENERATED_ANSWER' });
    expect(JSON.stringify(observed.result)).not.toContain('dodge left');
  });

  it.each(['gaming-hybrid-v1', 'gaming-hybrid-v2'] as const)('prints nothing on %s when the reading finds the procedure not stated', async contractVersion => {
    const observed = await run('faithful', 'default', { ...procedure, contractVersion, reading: { statements: [], request: [{ text: procedure.question!, status: 'NOT_ANSWERED' }] } });
    expect(observed.formats).toEqual([SEMANTIC_READING_FORMAT]);
    expect(observed.result.answer).toBeUndefined();
    expect(JSON.stringify(observed.result)).not.toContain('dodge left');
  });
});

describe('a page that does not answer the question', () => {
  it('is reported before a writer is asked, and a later page then answers', async () => {
    // The first page is about beacons and is admitted. The shelter fact is on the second page only.
    const lighting = 'To light the beacons, hold a torch to each brazier until the flame turns blue.';
    const observed = await run('faithful', 'default', { text: context + ' ' + lighting });
    expect(observed.formats).toEqual([SEMANTIC_READING_FORMAT]);
    expect(allText(observed.requests()[0])).toContain(lighting);
    expect(observed.reviews).toEqual([]);
    expect(observed.result.answer).toBeUndefined();
    expect(observed.result).toMatchObject({ state: 'discovery_required', nextAction: 'search', reason: 'QUESTION_COVERAGE_INSUFFICIENT',
      coverageSatisfied: false, gapAssessmentStatus: 'assessed', missingCoverage: ['tell me about beacons in tidal archive'] });

    // The workflow stays open. The next page is acquired, read, shown to the writer, reviewed and cited in the answer.
    const second = url + '-shelters';
    pages.set(new URL(second).pathname, page('In the game Tidal Archive, shelters keep travellers safe overnight. ' + quote));
    const next = await observed.call(3, 'arcanos_gaming_submit_candidates', { workflowId: observed.result.workflowId,
      expectedRevision: observed.result.revision, discoveryType: 'gameplay_evidence', candidates: [{ url: second }] });
    expect(publisher).toHaveBeenCalledTimes(2);
    expect(observed.formats.slice(1)).toEqual(reviewed);
    expect(allText(observed.requests()[4])).toContain(quote);
    const shown = readOfferedSemanticReview(userText(observed.requests()[5]));
    expect(shown.passages.flatMap(passage => offeredLines(passage).map(([, text]) => text))).toContain(quote);
    expect(next).toMatchObject({ state: 'answer_ready', nextAction: 'answer', reason: 'ACCEPTED_EVIDENCE', coverageSatisfied: true,
      answer: { response: expect.stringContaining(faithful) } });
    expect(next.answer?.sources.map(source => source.url)).toContain(second);
  });

  it('is reported when the writer finds no answer in evidence that was read as stating one', async () => {
    const observed = await run('faithful', 'default', { written: ['{"blocks":[]}'] });
    expect(observed.formats).toEqual([...drafting, 'gaming_prose_citations_v1']);
    expect(observed.reviews).toEqual([]);
    expect(observed.result.answer).toBeUndefined();
    expect(observed.result).toMatchObject({ state: 'discovery_required', nextAction: 'search', reason: 'QUESTION_COVERAGE_INSUFFICIENT',
      coverageSatisfied: false, gapAssessmentStatus: 'assessed', missingCoverage: ['tell me about beacons in tidal archive'] });
  });

  // Only a well-formed empty list says that the sources hold no answer.
  it.each(['{"blocks":null}', '{"blocks":[],"note":"nothing"}'])('withholds a malformed block list and stops: %s', async list => {
    const observed = await run('faithful', 'default', { written: [list] });
    expect(observed.formats).toEqual([...drafting, 'gaming_prose_citations_v1']);
    expect(observed.reviews).toEqual([]);
    expect(observed.result.answer).toBeUndefined();
    expect(observed.result).toMatchObject({ nextAction: 'stop', reason: 'INVALID_GENERATED_ANSWER' });
  });

  // Trinity counts a completion without a letter or digit as an empty provider
  // response, so it never reaches the block list check. That is an outage, as before.
  it('reports a completion that holds no text as an empty provider response', async () => {
    const observed = await run('faithful', 'default', { written: ['{}'] });
    expect(observed.formats).toEqual([...drafting, 'gaming_prose_citations_v1']);
    expect(observed.reviews).toEqual([]);
    expect(observed.result.answer).toBeUndefined();
    expect(observed.result).toMatchObject({ state: 'temporarily_unavailable', nextAction: 'stop', reason: 'GENERATION_UNAVAILABLE' });
  });
});

describe('statements about this service in reviewed prose', () => {
  it('ends the reviewed answer with the server\'s capability notice and shows the reviewer neither it nor a model caveat', async () => {
    const notice = "I can't verify live game state here.";
    const caveat = 'The servers may be down today.';
    const observed = await run('faithful', 'default', { reasoning: { response_mode: 'partial_refusal',
      blocked_subtasks: ['verify live game state'], user_visible_caveats: [caveat] } });
    // Includes the exact list of statements the reviewer was shown.
    expectReviewedRequests(observed);
    const shown = allText(observed.calls[4]) + allText(observed.calls[5]);
    expect(shown).not.toContain(notice);
    expect(shown).not.toContain(caveat);
    expect(observed.reviews).toEqual([expect.objectContaining({ status: 'SUPPORTED' })]);
    expect(observed.result).toMatchObject({ state: 'answer_ready', nextAction: 'answer', coverageSatisfied: true, reason: 'ACCEPTED_EVIDENCE',
      answer: { response: faithful + ' [1]\n\n' + notice, sources: [{ url }] } });
    expect(JSON.stringify(observed.result)).not.toContain(caveat);
  });

  it('withholds a draft that claims this service saved something before any review', async () => {
    const claim = 'I saved your build to your profile.';
    const observed = await run('faithful', 'default', { draft: faithful + ' ' + claim });
    expect(observed.formats).toEqual([...drafting, 'gaming_prose_citations_v1']);
    expect(observed.reviews).toEqual([]);
    expect(observed.result.answer).toBeUndefined();
    for (const drafted of ['closest shelter', 'saved your build']) expect(JSON.stringify(observed.result)).not.toContain(drafted);
    expect(observed.result).toMatchObject({ nextAction: 'stop', reason: 'INVALID_GENERATED_ANSWER' });
  });

  // The second reads as a stored record wherever wording alone decides.
  it.each([
    'Lighting the beacons saves your route on the map.',
    'Progress is saved automatically at each of the beacons.'
  ])('reviews and delivers a gameplay statement in the same words that the page states: %s', async saves => {
    const observed = await run('faithful', 'default', { draft: saves, text: context + ' ' + quote + ' ' + saves, reading: {
      statements: [{ says: saves, evidence: [saves] }], request: [{ text: question, status: 'ANSWERED' }]
    } });
    expect(observed.formats).toEqual(reviewed);
    expect(observed.reviews).toEqual([expect.objectContaining({ status: 'SUPPORTED' })]);
    expect(observed.result).toMatchObject({ state: 'answer_ready', coverageSatisfied: true, reason: 'ACCEPTED_EVIDENCE',
      answer: { response: saves + ' [1]', sources: [{ url }] } });
  });
});
