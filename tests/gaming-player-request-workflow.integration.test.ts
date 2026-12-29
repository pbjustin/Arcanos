import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { gamingAcquisitionAxios } from './testUtils/gamingAcquisitionFixtures.js';
import { gamingPassageClaim, quoteGamingEvidence, readOfferedGamingPassages, readOfferedGamingParts } from './testUtils/gamingEvidenceSelectionModel.js';
import type { GamingHybridResponse } from '../src/shared/gaming/gamingHybridContract.js';

// From the player's message to the delivered answer: what an answer may say about the player, and which parts of
// the message it has to account for. Routing, acquisition, extraction, selection, every Trinity stage, the honesty
// passes and the delivery check are real. The page server and the model SDK are controlled, so these tests show
// what the backend does with a reply and not what a model writes.
const http = jest.fn<any>();
const sdk = jest.fn<any>();
const write = jest.fn(async () => { throw new Error('This fixture forbids persistence.'); });
jest.unstable_mockModule('axios', () => ({ default: gamingAcquisitionAxios(http) }));
jest.unstable_mockModule('node:dns/promises', () => ({ Resolver: class {
  async resolve4() { return ['93.184.216.34']; }
  async resolve6() { return []; }
  cancel() {}
} }));
jest.unstable_mockModule('@services/openai/clientBridge.js', () => ({
  getOpenAIClientOrAdapter: () => ({ client: { responses: { create: sdk }, models: { retrieve: async (id: string) => ({ id }) } } })
}));
jest.unstable_mockModule('@services/memoryAware.js', () => ({ getMemoryContext: () => ({ relevantEntries: [], contextSummary: '', accessLog: [] }), storePattern: write }));
jest.unstable_mockModule('../src/core/logic/trinityJudgedFeedback.js', () => ({ recordTrinityJudgedFeedback: write }));
jest.unstable_mockModule('@services/selfImprove/controller.js', () => ({ runSelfImproveCycle: write }));
jest.unstable_mockModule('@services/selfImprove/selfHealingV2.js', () => ({
  getTrinitySelfHealingMitigation: () => ({ activeAction: null, stage: null, bypassFinalStage: false, forceDirectAnswer: false, verified: false }),
  noteTrinityMitigationOutcome: jest.fn(), recordTrinityStageFailure: jest.fn()
}));
const { createGamingHybridWorkflow } = await import('../src/services/gamingHybridKnowledge.js');
const { logger, aiLogger } = await import('../src/platform/logging/structuredLogging.js');
const { resetSafetyRuntimeStateForTests } = await import('../src/services/safety/runtimeState.js');

const game = 'Lantern Hollow';
const site = 'https://guides.example.org/';
const context = { actorKey: 'player-request-actor', requestId: 'player-request' };
const pages = new Map<string, string>();
/** The prose of a conversation. In research the final stage chooses passages instead. */
let reply = '';
let choose: (text: string) => boolean = () => false;
/** Words of a question part that the simulated reader reports as not stated. */
let open: string | undefined;
const messageText = (payload: any): string => typeof payload.input === 'string' ? payload.input : payload.input.map((message: any) => typeof message.content === 'string'
  ? message.content : message.content.map((part: any) => part.text ?? '').join('')).join('\n');

const environment = { ARCANOS_GAMING_RAG_ENABLED: 'false', ARCANOS_GAMING_DISCOVERY_ENABLED: 'false', ARCANOS_GAMING_CURATED_SOURCES_JSON: '[]' };
let saved: Record<string, string | undefined>;
beforeEach(() => {
  jest.clearAllMocks(); resetSafetyRuntimeStateForTests(); pages.clear(); reply = ''; choose = () => false; open = undefined;
  saved = Object.fromEntries(Object.keys(environment).map(name => [name, process.env[name]]));
  Object.assign(process.env, environment);
  for (const log of [logger, aiLogger]) for (const level of ['info', 'warn', 'error', 'debug'] as const) jest.spyOn(log, level).mockImplementation(() => undefined);
  jest.spyOn(console, 'log').mockImplementation(() => undefined);
  http.mockImplementation(async (url: string, options: any) => {
    const html = pages.get(`https://${options.headers.Host}${new URL(url).pathname}`);
    return html ? { status: 200, headers: { 'content-type': 'text/html' }, data: html } : { status: 404, headers: {}, data: 'No page.' };
  });
  sdk.mockImplementation(async (payload: any) => {
    const input = messageText(payload);
    const format: string = payload.text?.format?.name ?? '';
    let output = reply || 'Use the acquired passages.';
    if (format.startsWith('trinity_structured_reasoning')) output = JSON.stringify({ reasoning_steps: [], assumptions: [], constraints: [], tradeoffs: [], alternatives_considered: [],
      chosen_path_justification: '', response_mode: 'answer', achievable_subtasks: ['answer the question'], blocked_subtasks: [], user_visible_caveats: [], claim_tags: [], final_answer: reply || 'See the pages.', ...quoteGamingEvidence(payload) });
    else if (format === 'gaming_intake_card_v1') output = JSON.stringify({ task_card: output });
    else if (/^gaming_(?:reading_selection|evidence_claims)_v1$/u.test(format)) {
      const catalog = readOfferedGamingPassages(input);
      const parts = readOfferedGamingParts(input);
      const chosen = catalog.filter(row => choose(row.text));
      const unstated = parts.filter(part => open && (part.words ?? part.part).includes(open)).map(({ part }) => part);
      output = JSON.stringify(format === 'gaming_evidence_claims_v1' ? { claims: chosen.map(gamingPassageClaim), ...(parts.length ? { notStated: unstated } : {}) }
        : { ...Object.fromEntries(parts.map(({ part }) => [part, unstated.includes(part) || !chosen.length ? { evidenceIds: [], answered: 'not_stated' } : { evidenceIds: chosen.map(({ id }) => id), answered: 'fully' }])), disagreeing: [] });
    }
    return { id: 'player-request', model: payload.model, status: 'completed', output: [], output_text: output, usage: { input_tokens: 90, output_tokens: 45, total_tokens: 135 } };
  });
});
afterEach(() => {
  jest.restoreAllMocks();
  for (const [name, value] of Object.entries(saved)) if (value === undefined) delete process.env[name]; else process.env[name] = value;
});

const query = { contractVersion: 'gaming-hybrid-v2', idempotencyKey: 'player-request-query', mode: 'guide', storagePolicy: 'transient_only', game };
const newWorkflow = () => createGamingHybridWorkflow({ retrieve: async () => ({ context: '', sources: [], evidence: [] }) as any, ingest: write as any });

/** A conversational question, answered from general knowledge with the given prose. */
async function talk(question: string, answer: string, interpretation = 'Asks what to do next.', request: Record<string, unknown> = {}): Promise<GamingHybridResponse> {
  reply = answer;
  return (await newWorkflow().query({ ...query, question, semanticAssistance: { version: 'gaming-semantic-v1', interpretation }, ...request }, context)).body;
}

describe('what an answer says about the player', () => {
  const beaten = 'Since you beat the Marsh Hound, walk on to the mill.';
  const down = 'With the Marsh Hound down, walk on to the mill.';
  const withheld = { nextAction: 'stop', reason: 'INVALID_GENERATED_ANSWER' };

  it.each([
    ['the player denies it', 'I have not beaten the Marsh Hound yet. What should I do next?'],
    ['the player asks for the way there', 'How do I beat the Marsh Hound?'],
    ['the player only wants it', 'I want to beat the Marsh Hound tonight. What should I bring?'],
    ['the player tells it of a friend', 'My brother beat the Marsh Hound. What should I do next?'],
    ['the player says nothing about it', 'What should I do next?']
  ])('is withheld where %s', async (_name, question) => {
    for (const answer of [beaten, down]) {
      const result = await talk(question, answer);
      expect(result).toMatchObject(withheld);
      expect(result.answer).toBeUndefined();
    }
  });

  it.each([
    ['the player said it', 'I beat the Marsh Hound. What should I do next?', {}],
    ['the player said it in other words', 'The Marsh Hound is finally dead! What should I do next?', {}],
    ['a context field of the player says it', 'What should I do next?', { lastCompletedObjective: 'Marsh Hound' }]
  ])('is delivered where %s', async (_name, question, request) => {
    const result = await talk(question, beaten, undefined, request);
    expect(result).toMatchObject({ state: 'answer_ready', reason: 'CONVERSATIONAL_ANSWER' });
    expect(result.answer!.response).toBe(beaten);
  });

  it('may go on with what the player supposes and may not take it as done', async () => {
    const question = 'If I beat the Marsh Hound, what do I do next?';
    expect(await talk(question, beaten)).toMatchObject(withheld);
    expect((await talk(question, down)).answer?.response).toBe(down);
  });

  it('is not established by the reading of the frontend', async () => {
    expect(await talk('What should I do next?', beaten, 'The player has already beaten the Marsh Hound.')).toMatchObject(withheld);
    // The same reading beside the player's own words changes nothing either.
    expect((await talk('I beat the Marsh Hound. What should I do next?', beaten, 'The player has not beaten the Marsh Hound.')).answer?.response).toBe(beaten);
  });

  it.each([
    ['advice under a condition', 'If you have already beaten the Marsh Hound, walk on to the mill. If not, learn his bite first.'],
    ['the result of its own steps', 'Dodge to the left and beat the Marsh Hound with fire. With the hound down, walk on to the mill.'],
    ['what comes later', 'Learn his bite first. Once you have beaten the Marsh Hound, the mill opens.'],
    ['a rule of the game', 'You beat the Marsh Hound by staying behind him. The mill opens after that.']
  ])('can be %s', async (_name, answer) => {
    const result = await talk('I have not beaten the Marsh Hound yet. What should I do next?', answer);
    expect(result).toMatchObject({ state: 'answer_ready', reason: 'CONVERSATIONAL_ANSWER' });
    expect(result.answer!.response).toBe(answer);
  });
});

/** A researched question. The second round goes to a page that does not exist. */
async function research(question: string, page: string, body: string, pick: (text: string) => boolean, request: Record<string, unknown> = {}): Promise<GamingHybridResponse> {
  choose = pick;
  pages.set(site + 'page', `<html><head><title>${page} - ${game} guide</title></head><body><article><h1>${page}</h1><p>This ${game} guide covers the ${page}. In ${game}, every traveller can find it on the pier.</p>${body}</article></body></html>`);
  const workflow = newWorkflow();
  const submit = async (state: GamingHybridResponse, url: string, key: string) => (await workflow.candidates({ contractVersion: 'gaming-hybrid-v2', workflowId: state.workflowId,
    expectedRevision: state.revision, discoveryType: 'gameplay_evidence', idempotencyKey: key, candidates: [{ url }] }, context)).body;
  const { body: state } = await workflow.query({ ...query, question, ...request }, context);
  expect(state.nextAction).toBe('search');
  const first = await submit(state, site + 'page', 'player-request-first');
  return first.nextAction === 'search' ? submit(first, site + 'nowhere', 'player-request-second') : first;
}
/** The parts of the question as the last selection was asked for them. */
const offeredParts = () => sdk.mock.calls.map(([payload]) => messageText(payload)).filter(input => input.includes('Question parts:\n')).slice(-1).flatMap(input => readOfferedGamingParts(input).map(({ words }) => words));

describe('each request of a message', () => {
  const effect = '<h2>Effect</h2><p>The Tide Flask restores 40 health.</p>';
  const price = '<h2>Price</h2><p>The Tide Flask costs 9 pearls at the pier.</p>';

  it.each([
    ['a question of one word', 'What does the Tide Flask do? Cost?', 'Cost: Tide Flask'],
    ['an instruction', 'What does the Tide Flask do? Include its cost.', 'Include its cost: Tide Flask']
  ])('is answered or named as open, also %s', async (_name, question, part) => {
    open = 'ost';
    const partial = await research(question, 'Tide Flask', effect, text => text.includes('40 health'));
    expect(partial).toMatchObject({ state: 'answer_ready', reason: 'ACCEPTED_PARTIAL_EVIDENCE', coverageSatisfied: false, missingCoverage: [part] });
    expect(partial.answer!.response).toBe(`Effect: The Tide Flask restores 40 health. [1]\n\nThis answer does not cover this part of your question: ${part}.`);

    open = undefined;
    const complete = await research(question, 'Tide Flask', effect + price, text => /40 health|9 pearls/u.test(text));
    expect(complete).toMatchObject({ state: 'answer_ready', reason: 'ACCEPTED_EVIDENCE', coverageSatisfied: true, missingCoverage: [] });
    expect(complete.answer!.response).toBe('Effect: The Tide Flask restores 40 health. [1]\n\nPrice: The Tide Flask costs 9 pearls at the pier. [1]');
  });

  it('is answered under the strict rules for prerequisites as well', async () => {
    const steps = '<h2>Opening</h2><p>To unlock the Frost Gate, ring the bell twice and step on the plate.</p><h2>Prerequisites</h2><p>The Frost Gate requires the brass key.</p>';
    const rewards = '<h2>Rewards</h2><p>The rewards of the Frost Gate are 40 pearls and a lamp.</p>';
    const question = 'How do I unlock the Frost Gate? Prerequisites? Rewards?';
    const complete = await research(question, 'Frost Gate', steps + rewards, text => /bell|brass key|40 pearls/u.test(text));
    expect(complete).toMatchObject({ state: 'answer_ready', coverageSatisfied: true, missingCoverage: [] });
    for (const text of ['ring the bell twice', 'requires the brass key', '40 pearls and a lamp']) expect(complete.answer!.response).toContain(text);

    // Without the rewards the answer must not look complete.
    expect(await research(question, 'Frost Gate', steps, text => /bell|brass key/u.test(text))).toMatchObject({ coverageSatisfied: false });
  });

  it('keeps the condition that opens it and leaves out what tells of the player', async () => {
    const body = '<h2>Health</h2><p>The Marsh Hound has 900 health.</p><h2>Hard mode</h2><p>On hard mode the Marsh Hound has 1400 health.</p><h2>Reward</h2><p>The Marsh Hound drops the bent spear.</p>';
    const limited = await research('On hard mode, how much health does the Marsh Hound have?', 'Marsh Hound', body, text => text.includes('1400'));
    expect(offeredParts()).toEqual(['On hard mode, how much health does the Marsh Hound have']);
    expect(limited.answer!.response).toContain('1400 health');

    open = 'spear';
    const told = await research('I have the lamp but no spear, where do I find the bent spear?', 'Marsh Hound', body, () => false);
    expect(offeredParts()).toEqual(['where do I find the bent spear']);
    expect(JSON.stringify(told)).not.toContain('I have the lamp');
  });
});
