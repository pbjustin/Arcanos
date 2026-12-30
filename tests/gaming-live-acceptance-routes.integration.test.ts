import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { gamingAcquisitionAxios } from './testUtils/gamingAcquisitionFixtures.js';
import { quoteGamingEvidence } from './testUtils/gamingEvidenceSelectionModel.js';

// Which way each question of the live acceptance plan takes, and how many model requests that costs. The page server and the model SDK
// are controlled, so nothing is sent. The pages here only name the subject: whether real ones hold the answer is what the live run is for.
interface Question { id: string; route: 'research' | 'conversation'; stages: string[]; game: string; mode: 'guide' | 'build'; topic: string; question: string; pages: string[]; spoilerTolerance?: 'none'; class?: string; goals?: string[] }
const { questions } = JSON.parse(readFileSync(new URL('./fixtures/gaming-live-acceptance-questions.json', import.meta.url), 'utf8')) as { questions: Question[] };

const http = jest.fn<any>(), sdk = jest.fn<any>();
const write = jest.fn(async () => { throw new Error('This fixture forbids persistence.'); });
jest.unstable_mockModule('axios', () => ({ default: gamingAcquisitionAxios(http) }));
jest.unstable_mockModule('node:dns/promises', () => ({ Resolver: class { async resolve4() { return ['93.184.216.34']; } async resolve6() { return []; } cancel() {} } }));
jest.unstable_mockModule('@services/openai/clientBridge.js', () => ({ getOpenAIClientOrAdapter: () => ({ client: { responses: { create: sdk }, models: { retrieve: async (id: string) => ({ id }) } } }) }));
jest.unstable_mockModule('@services/memoryAware.js', () => ({ getMemoryContext: () => ({ relevantEntries: [], contextSummary: '', accessLog: [] }), storePattern: write }));
jest.unstable_mockModule('../src/core/logic/trinityJudgedFeedback.js', () => ({ recordTrinityJudgedFeedback: write }));
jest.unstable_mockModule('@services/selfImprove/controller.js', () => ({ runSelfImproveCycle: write }));
jest.unstable_mockModule('@services/selfImprove/selfHealingV2.js', () => ({
  getTrinitySelfHealingMitigation: () => ({ activeAction: null, stage: null, bypassFinalStage: false, forceDirectAnswer: false, verified: false }), noteTrinityMitigationOutcome: jest.fn(), recordTrinityStageFailure: jest.fn() }));
const { createGamingHybridWorkflow } = await import('../src/services/gamingHybridKnowledge.js');
const { logger, aiLogger } = await import('../src/platform/logging/structuredLogging.js');
const { resetSafetyRuntimeStateForTests } = await import('../src/services/safety/runtimeState.js');

/** Stand-ins, written for this file. They say nothing about what the real pages hold. */
const STAND_INS: Record<string, string> = {
  'gw2-necromancer-plan': 'A minion Necromancer build takes Blood Is Power for might. Blood Is Power puts bleeding on you and does not break stuns. Minions cannot be summoned from Death Shroud. Death Nova leaves a cloud of poison.',
  'elden-mimic-tear': 'It costs 660 HP to summon the Mimic Tear. The patch 1.03 decreased the damage of the Mimic Tear.',
  'swtor-ventures': 'You start a Venture by creating a new Venture character. There are two kinds: Classic Ventures and Expert Ventures.',
  'gta-pay-n-spray': "The Pay 'n' Spray in Broker is at Gibson Street in Outlook. Before you drive in, no police officer may see you."
};
let stages: string[] = [], shown: Question;
const environment = { ARCANOS_GAMING_RAG_ENABLED: 'false', ARCANOS_GAMING_DISCOVERY_ENABLED: 'false', ARCANOS_GAMING_CURATED_SOURCES_JSON: '[]' };
let saved: Record<string, string | undefined>;
beforeEach(() => {
  jest.clearAllMocks(); resetSafetyRuntimeStateForTests(); stages = [];
  saved = Object.fromEntries(Object.keys(environment).map(name => [name, process.env[name]])); Object.assign(process.env, environment);
  for (const log of [logger, aiLogger]) for (const level of ['info', 'warn', 'error', 'debug'] as const) jest.spyOn(log, level).mockImplementation(() => undefined);
  jest.spyOn(console, 'log').mockImplementation(() => undefined);
  http.mockImplementation(async () => ({ status: 200, headers: { 'content-type': 'text/html' }, data: `<html><head><title>${shown.topic} - ${shown.game} Wiki</title></head><body><article><h1>${shown.topic}</h1>`
    + `<p>This ${shown.game} guide is about ${shown.topic}.</p><h2>${shown.topic}</h2><p>${STAND_INS[shown.id]}</p></article></body></html>` }));
  sdk.mockImplementation(async (payload: any) => {
    const format: string = payload.text?.format?.name ?? '';
    stages.push(format === 'gaming_intake_card_v1' ? 'intake' : format.startsWith('trinity_structured_reasoning') ? 'reasoning' : /^gaming_\w*selection/u.test(format) ? 'final' : format || (shown.route === 'research' ? 'intake' : 'conversation'));
    const output = format === 'gaming_intake_card_v1' ? { task_card: 'Use the acquired passages.' }
      : format.startsWith('trinity_structured_reasoning') ? { reasoning_steps: [], assumptions: [], constraints: [], tradeoffs: [], alternatives_considered: [], chosen_path_justification: '', response_mode: 'answer',
        achievable_subtasks: ['answer from the pages'], blocked_subtasks: [], user_visible_caveats: [], claim_tags: [], final_answer: 'See the pages.', ...quoteGamingEvidence(payload) } : undefined;
    return { id: 'routes', model: payload.model, status: 'completed', output: [], output_text: output ? JSON.stringify(output) : 'Start with the first marker on your map.', usage: { input_tokens: 90, output_tokens: 45, total_tokens: 135 } };
  });
});
afterEach(() => { jest.restoreAllMocks(); for (const [name, value] of Object.entries(saved)) if (value === undefined) delete process.env[name]; else process.env[name] = value; });

async function run(item: Question, spoilerTolerance = item.spoilerTolerance) {
  shown = item;
  const context = { actorKey: 'routes-actor-' + item.id, requestId: 'routes-' + item.id };
  const workflow = createGamingHybridWorkflow({ retrieve: async () => ({ context: '', sources: [], evidence: [] }) as any, ingest: write as any });
  const first = (await workflow.query({ contractVersion: 'gaming-hybrid-v2', idempotencyKey: 'routes-query-' + item.id, mode: item.mode, storagePolicy: 'transient_only', ...(spoilerTolerance ? { spoilerTolerance } : {}), game: item.game, question: item.question, ...(item.class ? { class: item.class } : {}),
    semanticAssistance: { version: 'gaming-semantic-v2', interpretation: item.question.split('\n')[0].slice(0, 200), topic: item.topic, ...(item.goals ? { evidenceRequirements: item.goals } : {}), ...(item.route === 'research' ? { evidenceNeed: 'required' as const } : {}) } }, context)).body;
  const before = [...stages];
  if (first.nextAction === 'search') await workflow.candidates({ contractVersion: 'gaming-hybrid-v2', workflowId: first.workflowId, expectedRevision: first.revision, discoveryType: 'gameplay_evidence',
    idempotencyKey: 'routes-submit-' + item.id, candidates: item.pages.map(url => ({ url })) }, context);
  return { first, before };
}

describe('the live acceptance plan', () => {
  it.each(questions.map(item => [item.id, item] as const))('takes the documented way with the documented requests: %s', async (_id, item) => {
    const { first, before } = await run(item);
    // Research asks for pages before any model is paid, and a conversation needs none.
    expect({ nextAction: first.nextAction, before }).toEqual(item.route === 'research' ? { nextAction: 'search', before: [] } : { nextAction: 'answer', before: item.stages });
    expect(stages).toEqual(item.stages);
    expect(write).not.toHaveBeenCalled();
  });

  // An explicit "none" keeps the strict route. A plan that sets it everywhere, as the older live profile does, never reaches the reading of whole pages.
  it('would not read a page whole with spoilers ruled out', async () => {
    await run(questions[0], 'none');
    expect(stages).toEqual([]);
  });

  it('stays within the 14 requests of Stage 1', () => {
    expect(questions.flatMap(({ stages: planned }) => planned)).toHaveLength(14);
    expect(questions.filter(({ game, class: role }) => game === 'Guild Wars 2' && role === 'Necromancer')).toHaveLength(1);
  });
});
