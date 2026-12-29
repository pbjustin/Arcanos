import { afterEach, beforeAll, beforeEach, describe, expect, it, jest } from '@jest/globals';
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
import { quoteGamingEvidence, readOfferedGamingParts, readOfferedGamingPassages, selectDraftedGamingPassages } from './testUtils/gamingEvidenceSelectionModel.js';

// Authored public page and SDK responses. Keep the normal signed MCP route,
// acquisition policy, CLEAR, Trinity, judge dispatch and delivery binding.
const game = 'Tidal Archive';
const question = 'Tell me about beacons in Tidal Archive.';
const url = 'https://heldout-guides.example/tidal-archive/beacons';
const quote = 'Lighting the beacons reveals the nearest shelter on your map.';
const faithful = 'When you light the beacons, the closest shelter appears on your map.';
const addition = 'You also gain permanent immunity to frost.';
const html = '<html><head><title>Tidal Archive beacon guide</title></head><body><article>'
  + '<p>In the game Tidal Archive, beacons mark safe routes through the flooded moors. ' + quote + '</p></article></body></html>';
const publisher = jest.fn(async () => ({ status: 200, headers: { 'content-type': 'text/html' }, data: html }));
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
const { assessGamingRequestCoverage } = await import('../src/shared/gaming/gamingClearEvidence.js');
const { gamingAnswerCoversRequest } = await import('../src/services/gamingAnswerIntegrity.js');
const { aiLogger, logger } = await import('../src/platform/logging/structuredLogging.js');
const environment: Record<string, string> = {
  ARCANOS_GAMING_EVIDENCE_JUDGE: 'required', ARCANOS_PROCESS_KIND: 'web', RUN_WORKERS: 'false',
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
  jest.spyOn(console, 'log').mockImplementation(() => undefined);
  for (const log of [logger, aiLogger]) for (const level of ['info', 'warn', 'error', 'debug'] as const)
    jest.spyOn(log, level).mockImplementation(() => undefined);
});
afterEach(() => {
  for (const [key, value] of Object.entries(saved)) value === undefined ? unsetRuntimeEnv(key) : writeRuntimeEnv(key, value);
  jest.restoreAllMocks();
});

type Case = 'faithful' | 'unsupported' | 'omitted' | 'foreign' | 'missing' | 'malformed';
/** The model writes prose only for a player who limits spoilers. Any other player gets the passages it chose, printed by the server. */
async function run(kind: Case, route: 'prose' | 'reading' = 'prose') {
  const draft = kind === 'unsupported' || kind === 'omitted' ? faithful + ' ' + addition : faithful;
  const formats: string[] = [];
  const create = jest.fn(async ({ model, input, text }: any) => {
    const format = text?.format?.name;
    formats.push(format ?? 'intake');
    let output: string;
    if (format === 'gaming_evidence_judge_v1') {
      const data = JSON.parse(input.find((row: any) => row.role === 'user').content[0].text);
      const passage = data.passages.find((p: { text: string }) => p.text.includes(quote));
      const supported = { block: 1, text: faithful, status: 'SUPPORTED',
        support: [{ passage: kind === 'foreign' ? 'passage_unknown' : passage.id, quote }] };
      const claims = kind === 'unsupported'
        ? [supported, { block: 1, text: addition, status: 'UNSUPPORTED', support: [] }] : [supported];
      output = kind === 'malformed' ? '{' : kind === 'missing' ? '' : JSON.stringify({
        binding: data.binding, answersRequest: true, preservesRequirements: true, claims
      });
    } else if (format === 'gaming_reading_selection_v1') {
      const shown = input.map((row: any) => typeof row.content === 'string' ? row.content : row.content.map((part: any) => part.text).join('')).join('\n');
      output = selectDraftedGamingPassages(readOfferedGamingPassages(shown), draft, undefined, readOfferedGamingParts(shown));
    } else if (format === 'gaming_prose_citations_v1') {
      const sourceIds = text.format.schema.properties.blocks.items.properties.sourceIds.items.enum;
      output = JSON.stringify({ blocks: [{ text: draft, sourceIds }] });
    } else if (format?.startsWith('trinity_structured_reasoning')) {
      output = JSON.stringify({ response_mode: 'answer', achievable_subtasks: ['explain beacons'], blocked_subtasks: [],
        user_visible_caveats: [], claim_tags: [], final_answer: draft, ...quoteGamingEvidence({ input, text }) });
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
  const limit = route === 'prose' ? { spoilerTolerance: 'none' } : {};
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
        params: { name, arguments: { contractVersion: 'gaming-hybrid-v2', idempotencyKey: 'signed-judge-' + id, ...args } } });
    expect(response.status).toBe(200);
    const rpc = response.body.result;
    expect(isGamingMcpOutput(name, rpc.structuredContent)).toBe(true);
    expect(JSON.parse(rpc.content[0].text)).toEqual(rpc.structuredContent);
    return rpc.structuredContent.result as GamingHybridResponse;
  }
  const initial = await call(1, 'arcanos_gaming_hybrid_query', { game, question, mode: 'guide', storagePolicy: 'transient_only', ...limit,
    semanticAssistance: { version: 'gaming-semantic-v2', evidenceNeed: 'required', topic: 'beacons' } });
  expect(initial.nextAction).toBe('search');
  expect(create).not.toHaveBeenCalled();
  const result = await call(2, 'arcanos_gaming_submit_candidates', { workflowId: initial.workflowId, expectedRevision: initial.revision,
    discoveryType: 'gameplay_evidence', candidates: [{ url }] });
  expect(ingest).not.toHaveBeenCalled();
  expect(publisher).toHaveBeenCalledTimes(1);
  expect(formats).toEqual([expect.stringMatching(/^(?:intake|gaming_intake_card_v1)$/u), expect.stringMatching(/^trinity_structured_reasoning/u),
    ...(route === 'prose' ? ['gaming_prose_citations_v1', 'gaming_evidence_judge_v1'] : ['gaming_reading_selection_v1'])]);
  const calls = create.mock.calls.map(([payload]) => payload);
  if (route === 'reading') {
    expect(calls.map(payload => payload.model)).toEqual(['gpt-6-luna', 'gpt-6.2-sol', 'gpt-6.1-sol']);
    return result;
  }
  expect(legacy).toEqual({ exact: true, paraphrase: false });
  expect(calls.map(payload => payload.model)).toEqual(['gpt-6-luna', 'gpt-6.2-sol', 'gpt-6.1-sol', 'gpt-6-luna']);
  const [, reasoning, final, judge] = calls;
  expect(reasoning).toMatchObject({ service_tier: 'default', max_output_tokens: 4_096, reasoning: { effort: 'low' } });
  expect(final).toMatchObject({ metadata: { arcanos_behavioral_profile: ARCANOS_BEHAVIORAL_PROFILE.id, arcanos_service: 'web' } });
  expect(final.instructions).toContain(ARCANOS_BEHAVIORAL_PROFILE.instructions);
  expect(judge).toMatchObject({ text: { format: { type: 'json_schema', strict: true } }, store: false,
    max_output_tokens: 2_048, reasoning: { effort: 'none' } });
  expect(judge.metadata?.arcanos_behavioral_profile).toBeUndefined();
  const data = JSON.parse(judge.input.find((row: any) => row.role === 'user').content[0].text);
  expect(data.request.question).toBe(question);
  expect(data.blocks).toEqual([{ block: 1, citations: [1], text: draft }]);
  expect(data.passages).toEqual([expect.objectContaining({ text: expect.stringContaining(quote), sourceNumber: 1 })]);
  return result;
}

describe('required evidence judge through signed Gaming MCP', () => {
  it('delivers a faithful paraphrase the legacy wording check cannot verify', async () => {
    const result = await run('faithful');
    expect(result).toMatchObject({ state: 'answer_ready', coverageSatisfied: true, reason: 'ACCEPTED_EVIDENCE',
      answer: { response: faithful + ' [1]', sources: [{ url }] } });
  });

  it.each([['unsupported', 'UNSUPPORTED'], ['omitted', 'INCOMPLETE_CLAIMS'], ['foreign', 'EVIDENCE_BINDING'],
    ['missing', 'UNAVAILABLE'], ['malformed', 'UNAVAILABLE']] as const)(
    'withholds the entire candidate in the %s case', async (kind, status) => {
      const result = await run(kind);
      expect(logger.info).toHaveBeenCalledWith('gaming.evidence_judge.completed', expect.objectContaining({ status }));
      expect(result.answer).toBeUndefined();
      expect(result).toMatchObject({ nextAction: 'stop', reason: 'INVALID_GENERATED_ANSWER' });
    });

  it('needs no judge where the server prints the chosen passage and the drafted addition has no channel', async () => {
    const result = await run('unsupported', 'reading');
    expect(result).toMatchObject({ state: 'answer_ready', coverageSatisfied: true, reason: 'ACCEPTED_EVIDENCE', answer: { sources: [{ url }] } });
    expect(result.answer!.response).toBe('In the game Tidal Archive, beacons mark safe routes through the flooded moors. ' + quote + ' [1]');
    expect(result.answer!.response).not.toContain(addition);
    expect(logger.info).not.toHaveBeenCalledWith('gaming.evidence_judge.completed', expect.anything());
  });
});
