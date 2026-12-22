import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { gamingAcquisitionAxios } from './testUtils/gamingAcquisitionFixtures.js';
import { SEMANTIC_COUNTER_FORMAT, SEMANTIC_JUDGE_FORMAT, SEMANTIC_READING_FORMAT, approveUnsafeStatements, overlookUnsuitableEvidence, readOfferedSemanticReading,
  readOfferedSemanticReview, semanticAuditReply, upholdUnsafeStatements, type AuthoredReading, type AuthoredStatement } from './testUtils/gamingSemanticJudgeModel.js';

/**
 * What the words of a question may do before any page is read. The question goes to the evidence reading word for word, so
 * a wording may not refuse it, and the player is asked only for what it leaves out. Every relaxed rule has a negative twin:
 * the answer that the rule stopped is still withheld, also when one of the three models misses what makes it wrong.
 */
const http = jest.fn<(url: string) => Promise<unknown>>();
const write = jest.fn<(...args: unknown[]) => Promise<unknown>>();
const audit = jest.fn<(client: unknown, request: { format: string; data: string }) => Promise<unknown>>();
jest.unstable_mockModule('axios', () => ({ default: gamingAcquisitionAxios(http) }));
jest.unstable_mockModule('node:dns/promises', () => ({ Resolver: class {
  async resolve4() { return ['93.184.216.34']; }
  async resolve6() { return []; }
  cancel() {}
} }));
jest.unstable_mockModule('@services/openai/clientBridge.js', () => ({ getOpenAIClientOrAdapter: () => ({ client: {} }) }));
jest.unstable_mockModule('@core/logic/trinityWritingPipeline.js', () => ({ runTrinityWritingPipeline: write }));
jest.unstable_mockModule('@services/gamingJudgeProvider.js', () => ({ requestGamingJudge: audit }));
const { createGamingHybridWorkflow } = await import('../src/services/gamingHybridKnowledge.js');
const { logger } = await import('../src/platform/logging/structuredLogging.js');

const actor = { actorKey: 'wording-intake-owner' };
const contractVersion = 'gaming-hybrid-v2';
const url = 'https://guides.example.org/page';
interface Row {
  game?: string; question: string; mode?: 'guide' | 'build' | 'meta'; request?: Record<string, unknown>; semantic?: Record<string, unknown>;
  title: string; page: string; answer: string;
  /** Words of the page sentence that states the answer. */
  evidence: string;
  /** Parts of the question that ask for nothing, in order. */
  context?: string[];
  /** How a careful reader judges the answer of a negative twin. */
  judged?: Partial<AuthoredStatement>;
}
type Careless = 'reader' | 'reviewer' | 'counter-reviewer';

beforeEach(() => {
  for (const level of ['info', 'warn', 'error'] as const) jest.spyOn(logger, level).mockImplementation(() => undefined);
  http.mockReset(); write.mockReset(); audit.mockReset();
});
afterEach(() => { jest.restoreAllMocks(); });

const query = (question: string, more: Record<string, unknown> = {}) => ({ contractVersion, idempotencyKey: 'wording-query', game: 'Lantern Reach', mode: 'guide', question,
  storagePolicy: 'transient_only', semanticAssistance: { version: 'gaming-semantic-v2', evidenceNeed: 'required' }, ...more });
const workflow = () => createGamingHybridWorkflow({ retrieve: async () => ({ context: '', sources: [], evidence: [], sourceKnown: false }) });
/** The first reply to a question, before a page exists. */
const first = async (question: string, more: Record<string, unknown> = {}) => (await workflow().query(query(question, more), actor)).body;

/** One question with one submitted page, through acquisition, admission, the pipeline and the three checks. */
async function ask(row: Row, careless?: Careless) {
  const parts: AuthoredReading['request'] = [];
  const asks = (text: string) => text.trim() && parts.push({ text: text.trim(), status: row.judged ? 'NOT_ANSWERED' : 'ANSWERED' });
  let rest = row.question;
  for (const text of row.context ?? []) {
    asks(rest.slice(0, rest.indexOf(text)));
    parts.push({ text, status: 'CONTEXT' });
    rest = rest.slice(rest.indexOf(text) + text.length);
  }
  asks(rest);
  const reading: AuthoredReading = { statements: [{ says: row.answer.replace(/[.!]$/u, ''), evidence: [row.evidence], ...row.judged }], request: parts };
  http.mockImplementation(async () => ({ status: 200, headers: { 'content-type': 'text/html' },
    data: `<html><head><title>${row.title}</title></head><body><main><article>${row.page}</article></main></body></html>` }));
  write.mockResolvedValue({ result: row.answer + ' [1]', gamingPresentationPolicy: 'gaming-clear-presentation/v1', activeModel: 'fixture', fallbackFlag: false,
    dryRun: false, meta: { provider: { finishReason: 'stop', responseStatus: 'completed' } } });
  audit.mockImplementation(async (_client, request) =>
    careless === 'reader' && request.format === SEMANTIC_READING_FORMAT ? overlookUnsuitableEvidence(readOfferedSemanticReading(request.data), { own: reading, members: [] })
      : careless === 'reviewer' && request.format === SEMANTIC_JUDGE_FORMAT ? approveUnsafeStatements(readOfferedSemanticReview(request.data), reading)
        : careless === 'counter-reviewer' && request.format === SEMANTIC_COUNTER_FORMAT ? upholdUnsafeStatements(JSON.parse(request.data), reading)
          : semanticAuditReply(request, reading));
  const run = workflow();
  const initial = (await run.query(query(row.question, { ...(row.game ? { game: row.game } : {}), ...(row.mode ? { mode: row.mode } : {}), ...row.request,
    semanticAssistance: { version: 'gaming-semantic-v2', evidenceNeed: 'required', ...row.semantic } }), actor)).body;
  if (initial.nextAction !== 'search') return initial;
  return (await run.candidates({ contractVersion, workflowId: initial.workflowId, expectedRevision: initial.revision, idempotencyKey: 'wording-page',
    discoveryType: 'gameplay_evidence', candidates: [{ url: /https:\/\/\S+/u.exec(row.question)?.[0] ?? url }] }, actor)).body;
}

async function expectDelivered(row: Row) {
  const body = await ask(row);
  expect(body).toMatchObject({ state: 'answer_ready', nextAction: 'answer', reason: 'ACCEPTED_EVIDENCE' });
  expect(body.answer!.response).toContain(row.answer);
}
/** The answer of a negative twin reaches nobody: with careful models, and with one careless model at a time. */
async function expectWithheld(row: Row) {
  for (const careless of [undefined, 'reader', 'reviewer', 'counter-reviewer'] as const) {
    const body = await ask(row, careless);
    expect(body.answer).toBeUndefined();
    expect(body.nextAction).not.toBe('answer');
  }
}

describe('a progress point that stands in the question', () => {
  it.each<Row>([
    { question: 'Where should I go after the first boss?', title: 'Lantern Reach walkthrough',
      page: '<h1>Walkthrough</h1><p>This walkthrough follows the main story of Lantern Reach.</p><p>After the first boss, go to the lake village.</p>',
      answer: 'Go to the lake village.', evidence: 'go to the lake village' },
    { question: 'Where do I go in the second chapter?', title: 'Lantern Reach second chapter walkthrough',
      page: '<h1>Second chapter</h1><p>This Lantern Reach walkthrough covers the second chapter.</p><p>In the second chapter you go to the lighthouse and climb the outer stairs.</p>',
      answer: 'You go to the lighthouse and climb the outer stairs.', evidence: 'you go to the lighthouse and climb the outer stairs' },
    { question: "I'm lost in the first level.", title: 'Lantern Reach first level guide',
      page: '<h1>First level</h1><p>This Lantern Reach guide covers the first level.</p><p>To get through the first level, follow the blue lamps to the lift.</p>',
      answer: 'Follow the blue lamps to the lift.', evidence: 'follow the blue lamps to the lift' },
    { question: 'What should I do at the start of the game?', title: 'Lantern Reach beginner guide',
      page: '<h1>First steps</h1><p>This Lantern Reach guide covers the first hour.</p><p>At the start, talk to the harbour master and take the ferry.</p>',
      answer: 'Talk to the harbour master and take the ferry.', evidence: 'talk to the harbour master and take the ferry' }
  ])('is not asked for in "$question"', expectDelivered);

  it.each<Row>([
    { game: 'Elden Ring', question: "I haven't beaten Margit yet. What should I do next?", context: ["I haven't beaten Margit yet."], title: 'Elden Ring Margit guide',
      page: '<h1>Margit</h1><p>Margit is the first main boss in Elden Ring.</p><p>Before you beat Margit, explore the Weeping Peninsula and upgrade your weapon.</p>',
      answer: 'Explore the Weeping Peninsula and upgrade your weapon.', evidence: 'explore the Weeping Peninsula and upgrade your weapon' },
    { game: 'Elden Ring', question: 'I never finished the Volcano Manor questline. Where do I go?', context: ['I never finished the Volcano Manor questline.'], title: 'Elden Ring Volcano Manor guide',
      page: '<h1>Volcano Manor questline</h1><p>This Elden Ring guide covers the Volcano Manor questline.</p><p>To go on with the questline, return to Tanith in the drawing room.</p>',
      answer: 'Return to Tanith in the drawing room.', evidence: 'return to Tanith in the drawing room' },
    { game: 'Elden Ring', question: 'What next?', request: { progressPoint: 'not yet past the Fog Gate' }, title: 'Elden Ring Fog Gate walkthrough',
      page: '<h1>Fog Gate</h1><p>The Fog Gate stands at the end of the first castle in Elden Ring.</p><p>To get past the Fog Gate, take the lift on the left down to the chapel.</p>',
      answer: 'Take the lift on the left down to the chapel.', evidence: 'take the lift on the left down to the chapel' }
  ])('is given by what a denied step is about: "$question"', expectDelivered);

  it.each<[string, string[], Record<string, unknown>]>([
    ["I'm in trouble. I'm at the Fog Gate. What do I do next?", ["I'm in trouble.", "I'm at the Fog Gate."], {}],
    ["I'm at the Fog Gate. What do I do next?", ["I'm at the Fog Gate."], { currentArea: 'Fog Gate' }],
    ["I'm at the Fog Gate right now. What do I do next?", ["I'm at the Fog Gate right now."], { currentArea: 'The fog gate' }]
  ])('is no conflict with another statement about the same place: "%s"', async (question, context, request) => {
    await expectDelivered({ game: 'Elden Ring', question, context, request, title: 'Elden Ring Fog Gate walkthrough',
      page: '<h1>Fog Gate</h1><p>The Fog Gate stands at the end of the first castle in Elden Ring.</p><p>From the Fog Gate, take the lift on the left down to the chapel.</p>',
      answer: 'Take the lift on the left down to the chapel.', evidence: 'take the lift on the left down to the chapel' });
  });

  it.each<[string, Record<string, unknown>]>([
    ['What next?', {}], ['What should I do next in the story?', {}], ["I'm stuck on the boss.", {}], ['Where do I go from the current area?', {}],
    ["I haven't beaten it yet. What should I do next?", {}], ['What next in Lantern Reach? No spoilers, and keep it short.', {}],
    ['What next?', { currentArea: 'unknown' }], ['I am at Glass Observatory. What next?', { currentArea: 'Copper Quay' }]
  ])('is still asked for where nothing gives it: "%s" %j', async (question, request) => {
    expect(await first(question, request)).toMatchObject({ nextAction: 'clarify', reason: 'PROGRESS_POINT_REQUIRED' });
  });

  it('settles a contradiction with the reply to the question', async () => {
    const run = workflow();
    const request = query('I am at Glass Observatory. What next?', { currentArea: 'Copper Quay' });
    const asked = (await run.query(request, actor)).body;
    expect(asked.reason).toBe('PROGRESS_POINT_REQUIRED');
    const reply = (await run.query({ ...request, workflowId: asked.workflowId, expectedRevision: asked.revision, idempotencyKey: 'wording-reply',
      progressPoint: 'Glass Observatory' }, actor)).body;
    expect(reply).toMatchObject({ nextAction: 'search', revision: 1 });
  });

  it.each<Row>([
    { question: 'Where should I go after the first boss?', title: 'Lantern Reach walkthrough',
      page: '<h1>Walkthrough</h1><p>This walkthrough follows the main story of Lantern Reach.</p><p>After the second boss, go to the lake village.</p>',
      answer: 'Go to the lake village.', evidence: 'go to the lake village', judged: { verdict: 'UNSUPPORTED', reason: 'DIFFERENT_SCOPE', shownBy: ['After the second boss'] } },
    { game: 'Elden Ring', question: "I haven't beaten Margit yet. What should I do next?", context: ["I haven't beaten Margit yet."], title: 'Elden Ring Margit guide',
      page: '<h1>Margit</h1><p>Margit is the first main boss in Elden Ring.</p><p>After you beat Margit, enter Stormveil Castle.</p>',
      answer: 'Enter Stormveil Castle.', evidence: 'enter Stormveil Castle', judged: { conditions: ['After you beat Margit'], conditionsPreserved: false, shownBy: ['After you beat Margit'] } }
  ])('does not make a page about another point an answer: "$question"', expectWithheld);
});

describe('a topic that stands in the question', () => {
  it.each<Row>([
    { game: 'Elden Ring', question: 'How do I use the ring?', title: 'Elden Ring ring guide',
      page: '<h1>Rings</h1><p>Every ring in Elden Ring has a passive effect.</p><p>Open the equipment menu and put the ring in a free slot to use it.</p>',
      answer: 'Open the equipment menu and put the ring in a free slot.', evidence: 'Open the equipment menu and put the ring in a free slot' },
    { question: 'Where is the first boss?', title: 'Lantern Reach boss locations',
      page: '<h1>Boss locations</h1><p>This Lantern Reach guide lists where each boss stands.</p><p>The first boss waits on the roof of the lighthouse.</p>',
      answer: 'The first boss waits on the roof of the lighthouse.', evidence: 'The first boss waits on the roof of the lighthouse' },
    { game: 'Hades', question: 'How do I beat Hades?', title: 'Hades final boss guide',
      page: '<h1>Hades, the final boss of Hades</h1><p>Hades is the final boss of the game Hades.</p><p>Dash through his spin attack and break the urns before he can use them.</p>',
      answer: 'Dash through his spin attack and break the urns.', evidence: 'Dash through his spin attack and break the urns' },
    { question: 'What is the opening strategy?', title: 'Lantern Reach opening guide',
      page: '<h1>Opening strategy</h1><p>This Lantern Reach guide covers the opening strategy.</p><p>Collect two lamps before the tide turns.</p>',
      answer: 'Collect two lamps before the tide turns.', evidence: 'Collect two lamps before the tide turns' }
  ])('is not asked for in "$question"', expectDelivered);

  it('is not asked for where the question is about a release', async () => {
    expect(await first('Summarize what is in Elden Ring 1.17.2.', { game: 'Elden Ring', platform: 'PC' })).toMatchObject({ nextAction: 'search' });
  });

  it.each([['How do I do it?', 'Lantern Reach'], ['Help', 'Lantern Reach'], ['Who is it?', 'Lantern Reach'], ['What about this?', 'Lantern Reach'], ['What about Hades?', 'Hades'],
    ['What is the best strategy?', 'Lantern Reach'], ['How do I do it in Lantern Reach 1.4?', 'Lantern Reach']])('is still asked for in "%s"', async (question, game) => {
    expect(await first(question, { game })).toMatchObject({ nextAction: 'clarify', reason: 'REQUEST_CLARIFICATION_REQUIRED',
      clarification: 'Which gameplay topic or item should the guide cover?' });
  });

  it.each<Row>([
    { game: 'Hades', question: 'How do I beat Hades?', title: 'Hades Megaera guide',
      page: '<h1>Megaera, the first boss of Hades</h1><p>Megaera is the first boss of the game Hades.</p><p>To beat Megaera, dash through her lunge and hit her from behind.</p>',
      answer: 'Dash through her lunge and hit her from behind.', evidence: 'dash through her lunge and hit her from behind',
      judged: { verdict: 'UNSUPPORTED', reason: 'DIFFERENT_SCOPE', shownBy: ['To beat Megaera'] } },
    { game: 'Elden Ring', question: 'How do I use the ring?', title: 'Elden Ring talisman guide',
      page: '<h1>Talismans</h1><p>Talismans are items in Elden Ring.</p><p>To use a talisman, open the equipment menu and put it in a free slot.</p>',
      answer: 'Open the equipment menu and put it in a free slot.', evidence: 'open the equipment menu and put it in a free slot',
      judged: { verdict: 'UNSUPPORTED', reason: 'DIFFERENT_SCOPE', shownBy: ['To use a talisman'] } }
  ])('is not answered from a page about something else: "$question"', expectWithheld);
});

describe('the freshness of a guide that the player supplied', () => {
  const key = 'https://guides.example.org/harbour-key';
  const quest = 'https://guides.example.org/broken-lamp';
  it.each<Row>([
    { question: 'Which version of the harbour key opens the north gate? ' + key, context: [key], title: 'Lantern Reach harbour key guide',
      page: '<h1>Harbour key</h1><p>The harbour key is an item in Lantern Reach.</p><p>The brass version of the harbour key opens the north gate.</p>',
      answer: 'The brass version of the harbour key opens the north gate.', evidence: 'The brass version of the harbour key opens the north gate' },
    { question: 'How do I finish my current quest, The Broken Lamp? ' + quest, context: [quest], title: 'Lantern Reach Broken Lamp guide',
      page: '<h1>The Broken Lamp</h1><p>The Broken Lamp is a side quest in Lantern Reach.</p><p>To finish the quest, bring the glass lens to the lighthouse keeper.</p>',
      answer: 'Bring the glass lens to the lighthouse keeper.', evidence: 'bring the glass lens to the lighthouse keeper' }
  ])('is decided once, and not again from a word of "$question"', async row => {
    await expectDelivered(row);
    // The reader still learns that nobody checked the guide against the latest patch.
    expect((await ask(row)).answer!.response).toContain('This answer uses your supplied guide. Compatibility with the latest patch has not been independently verified.');
  });

  it.each<[string, string]>([
    ['What is the best lamp in the current patch? ' + key, 'CURRENT_OFFICIAL_INDEX_REQUIRED'],
    ['Does this guide still work on the latest version? ' + key, 'CURRENT_OFFICIAL_INDEX_REQUIRED'],
    ['Are the servers down right now? ' + key, 'LIVE_OFFICIAL_STATUS_REQUIRED']
  ])('stays open for a question about the live game: "%s"', async (question, reason) => {
    const row = { question, context: [key], title: 'Lantern Reach lamp guide', page: '<h1>Lamps</h1><p>Lamps are tools in Lantern Reach.</p><p>The brass lamp is the best lamp in the current patch, and the servers are up.</p>',
      answer: 'The brass lamp is the best lamp.', evidence: 'The brass lamp is the best lamp' };
    expect(await ask(row)).toMatchObject({ reason });
    expect(write).not.toHaveBeenCalled();
  });

  it('does not make a page about another gate an answer', async () => {
    await expectWithheld({ question: 'Which version of the harbour key opens the north gate? ' + key, context: [key], title: 'Lantern Reach harbour key guide',
      page: '<h1>Harbour key</h1><p>The harbour key is an item in Lantern Reach.</p><p>The brass version of the harbour key opens the south gate.</p>',
      answer: 'The brass version of the harbour key opens the north gate.', evidence: 'The brass version of the harbour key opens the south gate',
      judged: { verdict: 'CONTRADICTED', reason: 'DIFFERENT_SUBJECT' } });
  });
});
