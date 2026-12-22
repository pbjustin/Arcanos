import { GAMING_QUESTION_READ } from '../src/shared/gaming/gamingPlayerContext.js';
import { resolveGamingRequestEdition } from '../src/shared/gaming/gamingGameIdentity.js';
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
const { readRuntimeEnv, unsetRuntimeEnv, writeRuntimeEnv } = await import('../src/platform/runtime/env.js');
const { resolveGamingFreshnessDisposition } = await import('../src/shared/gaming/gamingQuestionFreshnessPolicy.js');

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
const ask = async (row: Row, careless?: Careless) => (await submit(row, careless)).body;
async function submit(row: Row, careless?: Careless) {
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
  if (initial.nextAction !== 'search') return { run, body: initial };
  return { run, body: (await run.candidates({ contractVersion, workflowId: initial.workflowId, expectedRevision: initial.revision, idempotencyKey: 'wording-page',
    discoveryType: 'gameplay_evidence', candidates: [{ url: /https:\/\/[^\s)]+/u.exec(row.question)?.[0] ?? url }] }, actor)).body };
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
    { game: 'Hollow Knight', question: 'Who is the Hollow Knight?', title: 'Hollow Knight characters guide',
      page: '<h1>The Hollow Knight, a boss of Hollow Knight</h1><p>The Hollow Knight is a boss in the game Hollow Knight.</p><p>The Hollow Knight is the vessel that seals the Radiance inside the Black Egg.</p>',
      answer: 'The Hollow Knight is the vessel that seals the Radiance inside the Black Egg.', evidence: 'The Hollow Knight is the vessel that seals the Radiance inside the Black Egg' },
    { question: 'What is the opening strategy?', title: 'Lantern Reach opening guide',
      page: '<h1>Opening strategy</h1><p>This Lantern Reach guide covers the opening strategy.</p><p>Collect two lamps before the tide turns.</p>',
      answer: 'Collect two lamps before the tide turns.', evidence: 'Collect two lamps before the tide turns' }
  ])('is not asked for in "$question"', expectDelivered);

  it('is not asked for where the question is about a release', async () => {
    expect(await first('Summarize what is in Elden Ring 1.17.2.', { game: 'Elden Ring', platform: 'PC' })).toMatchObject({ nextAction: 'search' });
  });

  it.each([['How do I do it?', 'Lantern Reach'], ['Help', 'Lantern Reach'], ['Who is it?', 'Lantern Reach'], ['What about this?', 'Lantern Reach'], ['What about Hades?', 'Hades'], ['What about the Hollow Knight?', 'Hollow Knight'],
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

describe('a release word that belongs to something else', () => {
  it.each<Row>([
    { question: 'How do I upgrade my current two-handed weapon?', title: 'Lantern Reach weapon upgrade guide',
      page: '<h1>Weapon upgrades</h1><p>Two-handed weapons are a weapon type in Lantern Reach.</p><p>To upgrade a two-handed weapon, bring three iron bars to the harbour smith.</p>',
      answer: 'Bring three iron bars to the harbour smith.', evidence: 'bring three iron bars to the harbour smith' },
    { question: 'How do I upgrade the two-handed weapon that I currently use?', title: 'Lantern Reach weapon upgrade guide',
      page: '<h1>Weapon upgrades</h1><p>Two-handed weapons are a weapon type in Lantern Reach.</p><p>To upgrade a two-handed weapon, bring three iron bars to the harbour smith.</p>',
      answer: 'Bring three iron bars to the harbour smith.', evidence: 'bring three iron bars to the harbour smith' },
    { question: 'How do I get the latest version of the grappling hook?', title: 'Lantern Reach grappling hook guide',
      page: '<h1>Grappling hook</h1><p>The grappling hook is a tool in Lantern Reach.</p><p>The latest version of the grappling hook is a reward for winning the regatta.</p>',
      answer: 'It is a reward for winning the regatta.', evidence: 'The latest version of the grappling hook is a reward for winning the regatta' },
    { game: 'Stardew Valley', question: 'How do I water a new patch of pumpkins?', title: 'Stardew Valley pumpkin guide',
      page: '<h1>Pumpkins</h1><p>The pumpkin is a crop in Stardew Valley.</p><p>Water a new patch of pumpkins once a day with the watering can.</p>',
      answer: 'Water it once a day with the watering can.', evidence: 'Water a new patch of pumpkins once a day with the watering can' },
    { question: 'How do I fix the power outage in the lab?', title: 'Lantern Reach lab guide',
      page: '<h1>Lab</h1><p>This Lantern Reach guide covers the lab.</p><p>To end the power outage in the lab, put three fuses into the breaker box.</p>',
      answer: 'Put three fuses into the breaker box.', evidence: 'put three fuses into the breaker box' },
    { game: 'Stardew Valley', question: 'Is the Flower Dance event available in the first year?', title: 'Stardew Valley Flower Dance guide',
      page: '<h1>Flower Dance</h1><p>The Flower Dance is a spring festival in Stardew Valley.</p><p>You can attend the Flower Dance from the first year on.</p>',
      answer: 'You can attend it from the first year on.', evidence: 'attend the Flower Dance from the first year on' },
    { question: 'Where is the historical museum?', title: 'Lantern Reach museum guide',
      page: '<h1>Historical museum</h1><p>The historical museum is a building in Lantern Reach.</p><p>The historical museum stands behind the customs house.</p>',
      answer: 'It stands behind the customs house.', evidence: 'The historical museum stands behind the customs house' },
    { question: 'Which harbour quests are open as of chapter 3?', title: 'Lantern Reach harbour quest guide',
      page: '<h1>Harbour quests</h1><p>This Lantern Reach guide lists the harbour quests.</p><p>As of chapter 3 the harbour quests The Lost Net and The Quiet Bell are open.</p>',
      answer: 'The Lost Net and The Quiet Bell are open.', evidence: 'the harbour quests The Lost Net and The Quiet Bell are open' },
    { question: 'Does the lift that I repaired still work after the flood?', title: 'Lantern Reach lift guide',
      page: '<h1>Lift</h1><p>The lift is a machine in Lantern Reach.</p><p>A repaired lift keeps working after the flood.</p>',
      answer: 'It keeps working after the flood.', evidence: 'A repaired lift keeps working after the flood' },
    { question: 'Which lever must be pulled to trigger the release?', title: 'Lantern Reach cage guide',
      page: '<h1>Cage</h1><p>The cage is a puzzle in Lantern Reach.</p><p>Pull the left lever to trigger the release of the cage door.</p>',
      answer: 'Pull the left lever.', evidence: 'Pull the left lever' },
    { game: 'Monster Hunter: World', question: 'Which tribe guards the Plunderblade, and where do they live?', title: 'Monster Hunter: World Plunderblade guide',
      page: '<h1>Plunderblade</h1><p>The Plunderblade is a weapon in Monster Hunter: World.</p><p>The Gajalaka tribe guards the Plunderblade and lives in the Wildspire Waste.</p>',
      answer: 'The Gajalaka tribe guards it and lives in the Wildspire Waste.', evidence: 'The Gajalaka tribe guards the Plunderblade and lives in the Wildspire Waste' }
  ])('asks for no release index in "$question"', expectDelivered);

  it.each<Row>([
    { game: 'Stardew Valley', question: 'Which crops grow in the spring season?', request: { version: '1.6' }, title: 'Stardew Valley spring crops guide',
      page: '<h1>Spring crops</h1><p>This Stardew Valley guide covers the farm.</p><p>Parsnips and potatoes grow in the spring season.</p>',
      answer: 'Parsnips and potatoes grow in the spring season.', evidence: 'Parsnips and potatoes grow in the spring season' },
    { game: 'Stardew Valley', question: 'Which season do parsnips grow in?', request: { version: '1.6' }, title: 'Stardew Valley parsnip guide',
      page: '<h1>Parsnip</h1><p>The parsnip is a crop in Stardew Valley.</p><p>Parsnips grow in spring and are ready after four days.</p>',
      answer: 'Parsnips grow in spring.', evidence: 'Parsnips grow in spring' },
    { question: 'As of patch 1.2, how many keys did the vendor sell?', title: 'Lantern Reach vendor guide',
      page: '<h1>Vendor stock</h1><p>The harbour vendor trades in Lantern Reach.</p><p>In patch 1.2 the vendor sold three keys.</p>',
      answer: 'In patch 1.2 the vendor sold three keys.', evidence: 'In patch 1.2 the vendor sold three keys' },
    { question: 'In patch 1.2, how many keys did the vendor sell?', title: 'Lantern Reach vendor guide',
      page: '<h1>Vendor stock</h1><p>The harbour vendor trades in Lantern Reach.</p><p>In patch 1.2 the vendor sold three keys.</p>',
      answer: 'In patch 1.2 the vendor sold three keys.', evidence: 'In patch 1.2 the vendor sold three keys' }
  ])('leaves the notice about the named release to "$question"', async row => {
    await expectDelivered(row);
    expect((await ask(row)).answer!.response).toMatch(/Compatibility with game version 1\.[26] has not been independently verified\./u);
  });

  // The page says itself that its patch has ended.
  const ended = { title: 'Lantern Reach harbour vendor guide', page: '<h1>Harbour vendor</h1><p>The harbour vendor is a merchant in Lantern Reach.</p><p>Patch: 1.2.</p><p>Effective until: 2024-06-01.</p>'
    + '<p>The vendor restocks every morning and sells three lanterns a day.</p>', answer: 'The vendor restocked every morning and sold three lanterns a day.',
    evidence: 'The vendor restocks every morning and sells three lanterns a day' };
  it('answers from a page about the ended patch that the question names, in whatever words', () =>
    expectDelivered({ ...ended, question: 'How did the vendor work back in patch 1.2?' }));
  it.each(['How did the vendor work back in patch 1.3?', 'How does the vendor work in the current patch 1.2?', 'How does the vendor work?'])('leaves the page of an ended patch out of "%s"', async question => {
    const body = await ask({ ...ended, question });
    expect(body.answer).toBeUndefined();
    expect(body.candidates!.flatMap(candidate => candidate.reasonCodes)).toContain('NO_LONGER_EFFECTIVE');
  });

  it.each<[string, 'NOT_REQUIRED' | 'ADVISORY']>([
    ['How do I upgrade my current winter coat?', 'NOT_REQUIRED'], ['I currently carry the rusty axe. How do I sharpen it?', 'NOT_REQUIRED'],
    ['How do I clear the old patch of weeds behind the barn?', 'NOT_REQUIRED'], ['Why has the color of my last pumpkin patch changed?', 'ADVISORY'],
    ['Where is the newest version of the map sold?', 'NOT_REQUIRED'], ['Where is the fuse for the power outage?', 'NOT_REQUIRED'], ['How do I finish the Power Outage quest?', 'NOT_REQUIRED'],
    ['Which fish appear in the rainy season?', 'NOT_REQUIRED'], ['Is the egg event available before year 2?', 'NOT_REQUIRED'], ['How do I join the historical society?', 'NOT_REQUIRED'],
    ['What can I build as of the second year?', 'NOT_REQUIRED'], ['Does this lever still work if I leave the room?', 'NOT_REQUIRED'],
    ['What must I do to unlock the release?', 'NOT_REQUIRED'], ['What is the name of the village where the smiths live?', 'NOT_REQUIRED']
  ])('"%s" is %s', (prompt, disposition) => {
    expect(resolveGamingFreshnessDisposition({ prompt, mode: 'guide', game: 'Lantern Reach', [GAMING_QUESTION_READ]: true })).toBe(disposition);
  });

  it.each<[string, string?]>([
    ['What is the best current weapon?'], ['What is my current best weapon?'], ['Which build should I currently play?'], ['What is the strongest weapon right now?'], ['What is the current meta?'],
    ['What is the current season?'], ['What is the latest patch?'], ['What did the last patch change about lamps?'], ['On the current patch, how do I open the return route?'],
    ['I am on the latest patch. How do I craft a table?'], ['What is the latest patch of WoW?', 'World of Warcraft'], ['what is the latest patch of wow?', 'World of Warcraft'],
    ['what is the newest version of elden ring?', 'Elden Ring'], ['what is the latest version of the witcher 3?', 'The Witcher 3'], ['what did the latest patch of the witcher 3 change?', 'The Witcher 3'],
    ['Does this guide work on the latest version of the base game?'], ['Are the servers down right now?'], ['Is there a major outage?'], ['Outage?'], ['What is causing the PSN outage?'],
    ['When does the network outage end?'], ['Is the event available now in year 2?'], ['Is the event active in season 2?'], ['Is the new raid live?'], ['Which patch is live?'],
    ['Does the harpoon build still work?'], ['Does that still work?'], ['Does it still work after the nerf?'], ['Does the trick that I saw still work after the update?'], ['Is that guide still accurate?'], ['How did it work in the old patch of the game?'], ['How did it work in the previous patch of Elden Ring?', 'Elden Ring'],
    ['How did it work as of last year?'], ['How did it work as of March 3?'], ['What was open as of season 2?'], ['Explain the historical dagger build.'],
    ['Only use information verified for this version. Where is the key?'], ['It must work on the released version. Where is the key?'], ['You must verify this for the release. Where is the key?']
  ])('still asks for the release in "%s"', (prompt, game = 'Lantern Reach') => {
    expect(resolveGamingFreshnessDisposition({ prompt, mode: 'guide', game, [GAMING_QUESTION_READ]: true })).toBe('REQUIRED');
  });

  it.each<[string, string]>([
    ['What is the best current weapon?', 'CURRENT_OFFICIAL_INDEX_REQUIRED'], ['Does the harpoon build still work?', 'CURRENT_OFFICIAL_INDEX_REQUIRED'],
    ['Are the servers down right now?', 'LIVE_OFFICIAL_STATUS_REQUIRED'], ['Is there a major outage?', 'LIVE_OFFICIAL_STATUS_REQUIRED'], ['As of 2024-01-15, where is the harpoon?', 'HISTORICAL_AS_OF_UNSUPPORTED']
  ])('gives no answer from an ordinary page to "%s"', async (question, reason) => {
    const body = await ask({ question, title: 'Lantern Reach harpoon guide', page: '<h1>Harpoon</h1><p>The harpoon is a weapon in Lantern Reach.</p>'
      + '<p>The harpoon is the best current weapon, the harpoon build still works, and there is no outage: the servers are up.</p>', answer: 'The harpoon is the best current weapon.', evidence: 'The harpoon is the best current weapon' });
    expect(body).toMatchObject({ reason });
    expect(body.answer).toBeUndefined();
    expect(write).not.toHaveBeenCalled();
  });

  it.each<Row>([
    { question: 'As of patch 1.2, how many keys did the vendor sell?', title: 'Lantern Reach vendor guide',
      page: '<h1>Vendor stock</h1><p>The harbour vendor trades in Lantern Reach.</p><p>Since patch 1.3 the vendor sells five keys.</p>',
      answer: 'The vendor sold five keys.', evidence: 'the vendor sells five keys', judged: { verdict: 'UNSUPPORTED', reason: 'DIFFERENT_SCOPE', shownBy: ['Since patch 1.3'] } },
    { question: 'Which harbour quests are open as of chapter 3?', title: 'Lantern Reach harbour quest guide',
      page: '<h1>Harbour quests</h1><p>This Lantern Reach guide lists the harbour quests.</p><p>As of chapter 5 the harbour quest The Quiet Bell is open.</p>',
      answer: 'The Quiet Bell is open.', evidence: 'the harbour quest The Quiet Bell is open', judged: { verdict: 'UNSUPPORTED', reason: 'DIFFERENT_SCOPE', shownBy: ['As of chapter 5'] } },
    { game: 'Stardew Valley', question: 'Which crops grow in the spring season?', title: 'Stardew Valley crops guide',
      page: '<h1>Crops</h1><p>This Stardew Valley guide covers the farm.</p><p>In the summer season you can grow melons and blueberries.</p>',
      answer: 'You can grow melons and blueberries.', evidence: 'you can grow melons and blueberries', judged: { verdict: 'UNSUPPORTED', reason: 'DIFFERENT_SCOPE', shownBy: ['In the summer season'] } },
    { question: 'How do I upgrade my current two-handed weapon?', title: 'Lantern Reach weapon upgrade guide',
      page: '<h1>Weapon upgrades</h1><p>This Lantern Reach guide covers weapon upgrades.</p><p>To upgrade a one-handed weapon, bring a whetstone to the harbour smith.</p>',
      answer: 'Bring a whetstone to the harbour smith.', evidence: 'bring a whetstone to the harbour smith', judged: { verdict: 'UNSUPPORTED', reason: 'DIFFERENT_SCOPE', shownBy: ['To upgrade a one-handed weapon'] } },
    { question: 'How do I fix the power outage in the lab?', title: 'Lantern Reach harbour guide',
      page: '<h1>Harbour</h1><p>This Lantern Reach guide covers the harbour.</p><p>To end the power outage in the harbour, pull the red switch.</p>',
      answer: 'Pull the red switch.', evidence: 'pull the red switch', judged: { verdict: 'UNSUPPORTED', reason: 'DIFFERENT_SCOPE', shownBy: ['To end the power outage in the harbour'] } }
  ])('does not make a page about something else an answer: "$question"', expectWithheld);
});

describe('a platform or a region that stands in the question', () => {
  const controls = (platform: string, button: string) => ({ title: 'Lantern Reach controls guide',
    page: `<h1>Controls</h1><p>This Lantern Reach guide lists the default controls.</p><p>${platform}, the default control for a parry is ${button}.</p>` });
  it.each<Row>([
    { question: 'What are the default controls for a parry on Xbox?', ...controls('On Xbox', 'the left bumper'), answer: 'On Xbox, the default control for a parry is the left bumper.',
      evidence: 'On Xbox, the default control for a parry is the left bumper' },
    { question: 'Which controls on PC should I use for a parry instead of the mouse?', ...controls('On PC', 'the Q key'), answer: 'On PC, the default control for a parry is the Q key.',
      evidence: 'On PC, the default control for a parry is the Q key' },
    { question: 'What are the parry controls on PS5 or Xbox?', ...controls('On PS5 and Xbox', 'the left bumper'), answer: 'On PS5 and Xbox, the default control for a parry is the left bumper.',
      evidence: 'On PS5 and Xbox, the default control for a parry is the left bumper' },
    { question: 'When is the regional release time in Europe or Asia?', title: 'Lantern Reach release times', page: '<h1>Release times</h1><p>This page lists the release times of Lantern Reach.</p>'
      + '<p>In Europe the game opens at 18:00 and in Asia at 02:00.</p>', answer: 'In Europe the game opens at 18:00 and in Asia at 02:00.', evidence: 'In Europe the game opens at 18:00 and in Asia at 02:00' }
  ])('is not asked for in "$question"', expectDelivered);

  it.each<Row>([
    { question: 'Which lever controls the drawbridge?', title: 'Lantern Reach drawbridge guide', page: '<h1>Drawbridge</h1><p>The drawbridge is a place in Lantern Reach.</p><p>The left lever controls the drawbridge.</p>',
      answer: 'The left lever controls it.', evidence: 'The left lever controls the drawbridge' },
    { question: 'How do I repair the crane controller?', title: 'Lantern Reach crane controller guide', page: '<h1>Crane controller</h1><p>The crane controller is an item in Lantern Reach.</p>'
      + '<p>To repair the crane controller, solder two copper wires.</p>', answer: 'Solder two copper wires.', evidence: 'solder two copper wires' },
    { question: 'Where is the broken controller item in the factory level?', title: 'Lantern Reach factory guide', page: '<h1>Factory level</h1><p>This Lantern Reach guide covers the factory level.</p>'
      + '<p>The broken controller item lies under the conveyor belt.</p>', answer: 'It lies under the conveyor belt.', evidence: 'The broken controller item lies under the conveyor belt' },
    { question: 'What does the regional governor give me for the seal?', title: 'Lantern Reach governor guide', page: '<h1>Regional governor</h1><p>The regional governor is a character in Lantern Reach.</p>'
      + '<p>The regional governor gives you a lantern for the seal.</p>', answer: 'He gives you a lantern.', evidence: 'The regional governor gives you a lantern for the seal' },
    { question: 'Where do I sell regional spices?', title: 'Lantern Reach spice guide', page: '<h1>Regional spices</h1><p>Regional spices are trade goods in Lantern Reach.</p><p>Sell regional spices to the cook at the inn.</p>',
      answer: 'Sell them to the cook at the inn.', evidence: 'Sell regional spices to the cook at the inn' }
  ])('is not asked for where the words name a thing in the game: "$question"', expectDelivered);

  it('is as good as the field where a page is labelled for that platform', async () => {
    const row: Row = { question: 'What are the default controls for a parry on my PS4?', title: 'Lantern Reach controls guide', page: '<h1>Controls</h1><p>Platform: PS4</p>'
      + '<p>This Lantern Reach guide lists the default controls.</p><p>The default control for a parry is the L1 button.</p>', answer: 'The default control for a parry is the L1 button.',
      evidence: 'The default control for a parry is the L1 button' };
    await expectDelivered(row);
    const other = await ask({ ...row, question: 'What are the default controls for a parry on Xbox One?' });
    expect(other.answer).toBeUndefined();
    expect(other.candidates).toEqual([expect.objectContaining({ reasonCodes: expect.arrayContaining(['PLATFORM_MISMATCH']) })]);
  });

  it.each<[string, string]>([
    ['What are the default controls?', 'PLATFORM_REQUIRED'], ['What keybindings should I use for a parry?', 'PLATFORM_REQUIRED'], ['Can I use a controller?', 'PLATFORM_REQUIRED'], ['What is the default controller layout?', 'PLATFORM_REQUIRED'],
    ['Which controls switch weapons?', 'PLATFORM_REQUIRED'], ['What are the controls of the steam engine?', 'PLATFORM_REQUIRED'], ['Can I use a controller on an unknown platform?', 'PLATFORM_REQUIRED'],
    ['What controls should I use? https://guides.example.org/on-PC', 'PLATFORM_REQUIRED'], ['What is the regional release time?', 'REGION_REQUIRED'], ['Tell us the regional prices.', 'REGION_REQUIRED'], ['When does server maintenance end?', 'REGION_REQUIRED']
  ])('is still asked for where nothing names it: "%s"', async (question, reason) => {
    expect(await first(question)).toMatchObject({ nextAction: 'clarify', reason });
  });

  it('is still asked for before the closed report on a patch, which no reading sees', async () => {
    expect(await first('What did the latest Elden Ring patch change about the controls on Xbox?', { game: 'Elden Ring' })).toMatchObject({ nextAction: 'clarify', reason: 'PLATFORM_REQUIRED' });
  });

  it('is asked for later where only a page makes it matter', async () => {
    const run = workflow();
    const request = query('Which lever controls the drawbridge?');
    const initial = (await run.query(request, actor)).body;
    expect(initial.nextAction).toBe('search');
    http.mockImplementation(async () => ({ status: 200, headers: { 'content-type': 'text/html' }, data: '<html><head><title>Lantern Reach drawbridge guide</title></head><body><main><article>'
      + '<h1>Drawbridge</h1><p>Platform: PC</p><p>The drawbridge is a place in Lantern Reach.</p><p>The left lever controls the drawbridge.</p></article></main></body></html>' }));
    const labelled = (await run.candidates({ contractVersion, workflowId: initial.workflowId, expectedRevision: initial.revision, idempotencyKey: 'wording-labelled',
      discoveryType: 'gameplay_evidence', candidates: [{ url }] }, actor)).body;
    expect(labelled).toMatchObject({ nextAction: 'clarify', reason: 'PLATFORM_REQUIRED' });
    const reply = (await run.query({ ...request, platform: 'PC', workflowId: labelled.workflowId, expectedRevision: labelled.revision, idempotencyKey: 'wording-labelled-reply' }, actor)).body;
    expect(reply.nextAction).toBe('search');
  });

  it.each<Row>([
    { question: 'What are the default controls for a parry on Xbox?', ...controls('On PC', 'the Q key'), answer: 'The default control for a parry is the Q key.',
      evidence: 'the default control for a parry is the Q key', judged: { verdict: 'UNSUPPORTED', reason: 'DIFFERENT_SCOPE', shownBy: ['On PC'] } },
    { question: 'What are the parry controls on PS5 or PC?', ...controls('On PS5', 'the L1 button'), answer: 'The default control for a parry is the L1 button.',
      evidence: 'the default control for a parry is the L1 button', judged: { conditions: ['On PS5'], conditionsPreserved: false, shownBy: ['On PS5'] } },
    { question: 'Which lever controls the drawbridge?', title: 'Lantern Reach crane guide', page: '<h1>Crane</h1><p>The crane is a machine in Lantern Reach.</p><p>The right lever controls the crane.</p>',
      answer: 'The right lever controls the drawbridge.', evidence: 'The right lever controls the crane', judged: { verdict: 'CONTRADICTED', reason: 'DIFFERENT_SUBJECT' } }
  ])('does not let a page about another one answer: "$question"', expectWithheld);
});

describe('a version in the question', () => {
  const smith = { title: 'Lantern Reach blacksmith guide', page: '<h1>Blacksmith</h1><p>This Lantern Reach guide covers version 1.4.</p><p>Since version 1.4 the blacksmith stands beside the north well.</p>',
    answer: 'The blacksmith stands beside the north well.', evidence: 'the blacksmith stands beside the north well' };
  const parry = { title: 'Lantern Reach buckler parry guide', page: '<h1>Buckler parry</h1><p>The buckler is a shield in Lantern Reach.</p>'
    + '<p>The buckler parry window is 8 frames in patch 1.09 and 10 frames in patch 1.10.</p>', evidence: 'The buckler parry window is 8 frames in patch 1.09 and 10 frames in patch 1.10' };
  it.each<Row>([
    { question: 'I last played version 1.2. Where is the blacksmith in version 1.4?', context: ['I last played version 1.2.'], ...smith },
    { question: 'I finished it in patch 1.2, where is the blacksmith in version 1.4?', context: ['I finished it in patch 1.2,'], ...smith },
    { question: 'I last played version 1.2. Where is the blacksmith now?', context: ['I last played version 1.2.'], ...smith },
    { question: 'I last played version 1.2. Where is the blacksmith?', context: ['I last played version 1.2.'], request: { version: '1.4' }, ...smith }
  ])('is context where it only tells about the player: "$question"', expectDelivered);

  it.each<Row>([
    { question: 'How long is the buckler parry window in patch 1.09 and in patch 1.10?', ...parry, answer: 'The window is 8 frames in patch 1.09 and 10 frames in patch 1.10.' },
    { question: 'Did the buckler parry window change between version 1.09 and 1.10?', ...parry, answer: 'It is 8 frames in patch 1.09 and 10 frames in patch 1.10.' }
  ])('may be one of several that the reading compares: "$question"', expectDelivered);

  it.each<Row>([
    { question: 'Where is the lever in puzzle (1.2)?', title: 'Lantern Reach puzzle 1.2 guide', page: '<h1>Puzzle 1.2</h1><p>Puzzle 1.2 is the second puzzle of Lantern Reach.</p><p>The lever is behind the left statue.</p>',
      answer: 'The lever is behind the left statue.', evidence: 'The lever is behind the left statue' },
    { question: 'Which key opens door (2.14) in the mill?', title: 'Lantern Reach mill guide', page: '<h1>Mill</h1><p>The mill is a place in Lantern Reach.</p><p>The iron key opens door 2.14 in the mill.</p>',
      answer: 'The iron key opens door 2.14.', evidence: 'The iron key opens door 2.14 in the mill' }
  ])('is no decimal in brackets: "$question"', async row => {
    await expectDelivered(row);
    expect((await ask(row)).answer!.response).not.toContain('version');
  });

  it.each<[string, Record<string, unknown>, string | undefined]>([
    ['Where is the blacksmith in version 1.4?', {}, '1.4'], ['I play on version 1.2. Where is the blacksmith?', {}, '1.2'], ['Lantern Reach (1.2): where is the blacksmith?', {}, '1.2'], ['Where is the blacksmith (v1.2)?', {}, '1.2'],
    ['Where is the blacksmith in version 1.4? I finished it in version 1.2.', {}, '1.4'], ['How long is the parry window in patch 1.09 and in patch 1.10?', {}, undefined], ['Compare the smith in version 1.2 with version 1.4.', { version: '1.4' }, '1.4']
  ])('is handed on as the requested one in "%s" %j: %s', async (question, request, version) => {
    const retrieve = jest.fn(async () => ({ context: '', sources: [], evidence: [], sourceKnown: false }));
    // No hint about evidence: a question about releases is never answered from memory.
    const body = (await createGamingHybridWorkflow({ retrieve }).query(query(question, { ...request, semanticAssistance: { version: 'gaming-semantic-v2' } }), actor)).body;
    expect(body).toMatchObject({ nextAction: 'search' });
    expect((retrieve.mock.calls as unknown as Array<[{ requestedVersion?: string }]>)[0][0].requestedVersion).toBe(version);
  });

  it('still contradicts another version in the field', async () => {
    expect(await first('Where is the blacksmith in version 1.2?', { version: '1.4' })).toMatchObject({ nextAction: 'stop', reason: 'VERSION_CONTEXT_CONFLICT' });
    expect(await first('How long is the parry window in patch 1.09 and in patch 1.10?', { version: '1.4' })).toMatchObject({ nextAction: 'stop', reason: 'VERSION_CONTEXT_CONFLICT' });
  });

  it.each<Row>([
    { question: 'I last played version 1.2. Where is the blacksmith in version 1.4?', context: ['I last played version 1.2.'], title: 'Lantern Reach blacksmith guide',
      page: '<h1>Blacksmith</h1><p>The blacksmith is a merchant in Lantern Reach.</p><p>In version 1.2 the blacksmith stands beside the south gate.</p>', answer: 'The blacksmith stands beside the south gate.',
      evidence: 'the blacksmith stands beside the south gate', judged: { verdict: 'UNSUPPORTED', reason: 'DIFFERENT_SCOPE', shownBy: ['In version 1.2'] } },
    { question: 'How long is the buckler parry window in patch 1.09 and in patch 1.10?', title: 'Lantern Reach buckler parry guide',
      page: '<h1>Buckler parry</h1><p>The buckler is a shield in Lantern Reach.</p><p>In patch 1.10 the buckler parry window is 10 frames.</p>', answer: 'The buckler parry window is 10 frames.',
      evidence: 'the buckler parry window is 10 frames', judged: { conditions: ['In patch 1.10'], conditionsPreserved: false, shownBy: ['In patch 1.10'] } },
    { question: 'Where is the lever in puzzle (1.2)?', title: 'Lantern Reach puzzle 1.3 guide', page: '<h1>Puzzle 1.3</h1><p>Puzzle 1.3 is the third puzzle of Lantern Reach.</p><p>In puzzle 1.3 the lever is behind the right statue.</p>',
      answer: 'The lever is behind the right statue.', evidence: 'the lever is behind the right statue', judged: { verdict: 'UNSUPPORTED', reason: 'DIFFERENT_SCOPE', shownBy: ['In puzzle 1.3'] } }
  ])('does not make a page about another one an answer: "$question"', expectWithheld);
});

describe('an edition or an expansion that stands in the question', () => {
  const katana = { title: 'Elden Ring Uchigatana guide', page: '<h1>Uchigatana</h1><p>The Uchigatana is a katana in Elden Ring.</p><p>You find the Uchigatana in the Deathtouched Catacombs in Limgrave.</p>',
    answer: 'It is in the Deathtouched Catacombs in Limgrave.', evidence: 'You find the Uchigatana in the Deathtouched Catacombs in Limgrave' };
  it.each<Row>([
    { game: 'Elden Ring', question: 'I do not own Shadow of the Erdtree. Where do I find the Uchigatana?', context: ['I do not own Shadow of the Erdtree.'], ...katana },
    { game: 'Elden Ring', question: "I haven't bought the DLC yet. Where do I find the Uchigatana?", context: ["I haven't bought the DLC yet."], ...katana },
    { game: 'World of Warcraft', question: "I don't own the expansion, where do I level?", title: 'World of Warcraft levelling guide',
      page: '<h1>Levelling</h1><p>Levelling zones are areas in World of Warcraft.</p><p>Level in Westfall first and then in Redridge.</p>', answer: 'Level in Westfall first and then in Redridge.', evidence: 'Level in Westfall first and then in Redridge' }
  ])('is given by saying that the player does not have it: "$question"', expectDelivered);

  it.each<Row>([
    { game: 'Elden Ring', question: 'How do I start the DLC?', title: 'Elden Ring Mohgwyn Palace guide', page: '<h1>Mohgwyn Palace</h1><p>Mohgwyn Palace is a location in Elden Ring.</p>'
      + '<p>To start the DLC, defeat Radahn and Mohg, then touch the withered arm.</p>', answer: 'Defeat Radahn and Mohg, then touch the withered arm.', evidence: 'To start the DLC, defeat Radahn and Mohg, then touch the withered arm' },
    { question: 'What level should I be for the DLC?', title: 'Lantern Reach level guide', page: '<h1>Player level</h1><p>The player level is a statistic in Lantern Reach.</p><p>For the DLC you should be level 40.</p>',
      answer: 'You should be level 40.', evidence: 'For the DLC you should be level 40' },
    { game: 'World of Warcraft', question: 'Do I keep my mount if I buy the expansion later?', title: 'World of Warcraft mounts guide', page: '<h1>Mounts</h1><p>Mounts are companions in World of Warcraft.</p>'
      + '<p>You keep every mount when you buy the expansion later.</p>', answer: 'You keep every mount when you buy the expansion later.', evidence: 'You keep every mount when you buy the expansion later' }
  ])('is given in the word that the question uses for it, and the page must hold it: "$question"', async row => {
    await expectDelivered(row);
    const silent = await ask({ ...row, page: row.page.replace(/DLC|expansion/gu, 'last chapter') });
    expect(silent.answer).toBeUndefined();
    expect(silent.candidates).toEqual([expect.objectContaining({ reasonCodes: expect.arrayContaining(['EDITION_UNVERIFIED']) })]);
  });

  const barrier = { game: 'Civilization VI', title: 'Flood Barrier', page: '<h1>Flood Barrier</h1><p>The Flood Barrier is a City Center building in Civ 6. It was added by the Gathering Storm expansion and is missing from every game without it.</p>'
    + '<p>The Flood Barrier protects every coastal lowland tile of its city.</p>', answer: 'You need the Gathering Storm expansion for it.',
    evidence: 'It was added by the Gathering Storm expansion and is missing from every game without it' };
  it.each<Row>([
    { question: 'Do I need an expansion for the Flood Barrier in Civ 6?', ...barrier }, { question: 'Is the expansion required to build the Flood Barrier in Civ 6?', ...barrier }
  ])('is not chosen by asking whether one is needed: "$question"', expectDelivered);

  it.each<Row>([
    { question: 'Where is the lever for the anniversary quest?', title: 'Lantern Reach anniversary quest guide', page: '<h1>Anniversary quest</h1><p>The anniversary quest is a side quest in Lantern Reach.</p><p>Edition: base game.</p>'
      + '<p>The lever for the anniversary quest is behind the clock tower.</p>', answer: 'The lever is behind the clock tower.', evidence: 'The lever for the anniversary quest is behind the clock tower' },
    { game: 'Minecraft', question: 'What is the definitive way to build an iron farm?', title: 'Minecraft Java Iron Farm Guide', page: '<h1>Iron farm</h1><p>The iron farm is a machine in Minecraft.</p>'
      + '<p>This guide covers Minecraft Java Edition. To build an iron farm, place three beds and three villagers on a platform above a hopper.</p>', answer: 'Place three beds and three villagers on a platform above a hopper.',
      evidence: 'place three beds and three villagers on a platform above a hopper' }
  ])('is not named by an ordinary word, and the notice still tells the edition of the page: "$question"', async row => {
    await expectDelivered(row);
    expect((await ask(row)).answer!.response).toMatch(/The cited guide reports edition: (?:base-game|java)\. Your edition was not specified/u);
  });

  it.each(['Where is the lever in the Anniversary Edition?', 'Where is the lever in Lantern Reach Anniversary?', 'Where is the lever in the remaster?'])('is not that of a page for another one: "%s"', async question => {
    const body = await ask({ question, title: 'Lantern Reach lever guide', page: '<h1>Lever</h1><p>The lever is a machine in Lantern Reach.</p><p>Edition: base game.</p><p>The lever is behind the clock tower.</p>',
      answer: 'The lever is behind the clock tower.', evidence: 'The lever is behind the clock tower' });
    expect(body.answer).toBeUndefined();
    expect(write).not.toHaveBeenCalled();
  });

  it.each(['Recommend a Samurai DLC build.', 'Recommend a base game build with Shadow of the Erdtree content.', 'Where do I find DLC weapons?'])('is still asked for where the choice is open: "%s"', async question => {
    expect(await first(question, { game: 'Elden Ring' })).toMatchObject({ nextAction: 'clarify', reason: 'EDITION_REQUIRED' });
  });

  it.each<Row>([
    { game: 'Elden Ring', question: 'I do not own Shadow of the Erdtree. Where do I find a great katana?', context: ['I do not own Shadow of the Erdtree.'], title: 'Great Katana - Elden Ring Wiki',
      page: '<h1>Great Katana</h1><p>The Great Katana is a weapon in Elden Ring. It is part of Shadow of the Erdtree.</p><p>You find the Great Katana in the Gravesite Plain.</p>',
      answer: 'You find it in the Gravesite Plain.', evidence: 'You find the Great Katana in the Gravesite Plain', judged: { verdict: 'UNSUPPORTED', reason: 'DIFFERENT_SCOPE', shownBy: ['It is part of Shadow of the Erdtree'] } },
    { game: 'World of Warcraft', question: "I don't own the expansion, where do I level?", title: 'World of Warcraft levelling guide',
      page: '<h1>Levelling</h1><p>Levelling zones are areas in World of Warcraft.</p><p>Owners of the expansion level on the Isle of Dorn.</p>', answer: 'Level on the Isle of Dorn.',
      evidence: 'level on the Isle of Dorn', judged: { verdict: 'UNSUPPORTED', reason: 'DIFFERENT_SCOPE', shownBy: ['Owners of the expansion'] } },
    { ...barrier, question: 'Do I need an expansion for the Flood Barrier in Civ 6?', page: barrier.page.replace('It was added by the Gathering Storm expansion and is missing from every game without it.', 'Rivers need a Dam instead.'),
      answer: 'You need no expansion for it.', evidence: 'The Flood Barrier is a City Center building in Civ 6', judged: { verdict: 'UNSUPPORTED', reason: 'NOT_STATED' } },
    { game: 'Elden Ring', question: 'How do I start the DLC?', title: 'Elden Ring endgame guide', page: '<h1>Endgame</h1><p>This Elden Ring guide covers the endgame and names the DLC.</p>'
      + '<p>To start New Game Plus, defeat the Elden Beast and rest at the Roundtable.</p>', answer: 'Defeat the Elden Beast and rest at the Roundtable.', evidence: 'defeat the Elden Beast and rest at the Roundtable',
      judged: { verdict: 'UNSUPPORTED', reason: 'DIFFERENT_SCOPE', shownBy: ['To start New Game Plus'] } }
  ])('does not let a page about another one answer: "$question"', expectWithheld);
});

describe('words that look like a request for a guide or another game', () => {
  const guide = 'https://guides.example.org/margit';
  const phases = { game: 'Elden Ring', title: 'Elden Ring Margit guide', page: '<h1>Margit</h1><p>Margit is the first main boss in Elden Ring.</p><p>To beat Margit without summons, roll into his left side and hit him after the hammer slam.</p>',
    answer: 'Roll into his left side and hit him after the hammer slam.', evidence: 'roll into his left side and hit him after the hammer slam' };
  it.each<Row>([
    { question: 'Where do I read that article in the library quest?', title: 'Lantern Reach library quest guide', page: '<h1>Library quest</h1><p>The library quest is a side quest in Lantern Reach.</p>'
      + '<p>Read the article at the desk beside the globe.</p>', answer: 'Read it at the desk beside the globe.', evidence: 'Read the article at the desk beside the globe' },
    { question: 'When can I read that article about the tide?', title: 'Lantern Reach library guide', page: '<h1>Library</h1><p>The library is a building in Lantern Reach.</p>'
      + '<p>You can read the article about the tide after sunset.</p>', answer: 'You can read it after sunset.', evidence: 'You can read the article about the tide after sunset' },
    { question: 'Based on the heat source in the boiler room, which valve should I open?', title: 'Lantern Reach boiler room guide', page: '<h1>Boiler room</h1><p>The boiler room is a place in Lantern Reach.</p>'
      + '<p>With the coal stove as the heat source, open the red valve.</p>', answer: 'With the coal stove as the heat source, open the red valve.', evidence: 'With the coal stove as the heat source, open the red valve' }
  ])('ask for no link where they are about the game: "$question"', expectDelivered);

  it.each<Row>([
    { question: `[Beating Margit without summons](${guide})`, ...phases }, { question: `[Margit without any summons](${guide})`, ...phases }
  ])('may stand in the label of a link: "$question"', expectDelivered);

  it.each<Row>([
    { game: 'Elden Ring Nightreign', question: 'Does the Wylder parry work the same way as in the game Elden Ring?', title: 'Elden Ring Nightreign Wylder guide', page: '<h1>Wylder</h1><p>Wylder is a Nightfarer in Elden Ring Nightreign.</p>'
      + '<p>The Wylder parry works the same way as in Elden Ring.</p>', answer: 'It works the same way as in Elden Ring.', evidence: 'The Wylder parry works the same way as in Elden Ring' },
    { game: 'Elden Ring Nightreign', question: 'Is the Wylder parry faster than in the game Elden Ring?', title: 'Elden Ring Nightreign Wylder guide', page: '<h1>Wylder</h1><p>Wylder is a Nightfarer in Elden Ring Nightreign.</p>'
      + '<p>The Wylder parry is faster than the parry in Elden Ring.</p>', answer: 'It is faster than the parry in Elden Ring.', evidence: 'The Wylder parry is faster than the parry in Elden Ring' }
  ])('may compare with another game: "$question"', expectDelivered);

  it.each<[string, string, Record<string, unknown>?]>([
    ['According to that guide, where is the key?', 'SOURCE_LINK_REQUIRED'], ['Based on the linked source, where is the key?', 'SOURCE_LINK_REQUIRED'], ['Read that article. Where is the key?', 'SOURCE_LINK_REQUIRED'], ['Can you use that guide?', 'SOURCE_LINK_REQUIRED'],
    [`[Lantern Reach Key Guide](${guide})`, 'GUIDE_GAMEPLAY_QUESTION_REQUIRED'], [`[Margit](${guide})`, 'GUIDE_GAMEPLAY_QUESTION_REQUIRED'], [`[click here](${guide})`, 'GUIDE_GAMEPLAY_QUESTION_REQUIRED'], [`[guides.example.org](${guide})`, 'GUIDE_GAMEPLAY_QUESTION_REQUIRED'], [guide, 'GUIDE_GAMEPLAY_QUESTION_REQUIRED'],
    ['How do talismans work in the game Elden Ring?', 'GAME_CONTEXT_CONFLICT'], ['Where is the key? I only ask for the game Elden Ring.', 'GAME_CONTEXT_CONFLICT']
  ])('are still asked about where something is missing: "%s"', async (question, reason) => {
    expect(await first(question)).toMatchObject({ reason });
  });

  it.each<Row>([
    { question: 'Based on the heat source in the boiler room, which valve should I open?', title: 'Lantern Reach boiler room guide', page: '<h1>Boiler room</h1><p>The boiler room is a place in Lantern Reach.</p>'
      + '<p>While the stove is cold, open the blue valve.</p>', answer: 'Open the blue valve.', evidence: 'open the blue valve', judged: { conditions: ['While the stove is cold'], conditionsPreserved: false, shownBy: ['While the stove is cold'] } },
    { question: `[Beating Margit without summons](${guide})`, ...phases, page: phases.page.replace('without summons', 'with a summon'),
      judged: { verdict: 'UNSUPPORTED', reason: 'DIFFERENT_SCOPE', shownBy: ['To beat Margit with a summon'] } },
    { game: 'Elden Ring Nightreign', question: 'Is the Wylder parry faster than in the game Elden Ring?', title: 'Elden Ring Nightreign Wylder guide', page: '<h1>Wylder</h1><p>Wylder is a Nightfarer in Elden Ring Nightreign.</p>'
      + '<p>In Elden Ring the parry takes ten frames.</p>', answer: 'The Wylder parry takes ten frames.', evidence: 'the parry takes ten frames', judged: { verdict: 'UNSUPPORTED', reason: 'DIFFERENT_SCOPE', shownBy: ['In Elden Ring'] } }
  ])('do not make a page about something else an answer: "$question"', expectWithheld);
});

describe('the reply to an open choice', () => {
  const smith: Row = { question: 'I am undecided between melee and magic. Which starter weapon should I buy from the harbour smith?', context: ['I am undecided between melee and magic.'], title: 'Lantern Reach harbour smith guide',
    page: '<h1>Harbour smith</h1><p>The harbour smith is a merchant in Lantern Reach.</p><p>For melee, buy the harbour sabre from the harbour smith.</p><p>For magic, buy the ash wand from the harbour smith.</p>',
    answer: 'For melee, buy the harbour sabre.', evidence: 'For melee, buy the harbour sabre from the harbour smith' };
  /** The page makes the workflow ask. The same workflow then gets the reply. */
  async function reply(row: Row, constraints: string[], careless?: Careless) {
    const { run, body } = await submit(row, careless);
    expect(body).toMatchObject({ nextAction: 'clarify', reason: 'REQUEST_CLARIFICATION_REQUIRED', clarification: 'Do you prefer melee or magic?' });
    return (await run.query({ ...query(row.question), constraints, workflowId: body.workflowId, expectedRevision: body.revision, idempotencyKey: 'wording-choice' }, actor)).body;
  }

  it.each([['melee'], ["I'd go with melee"], ['Melee, please.'], ['melee, not magic'], ['close combat with a sword'], ['I like to fight up close']])('may be in any words: "%s"', async constraint => {
    const body = await reply(smith, [constraint]);
    expect(body).toMatchObject({ state: 'answer_ready', reason: 'ACCEPTED_EVIDENCE' });
    expect(body.answer!.response).toContain(smith.answer);
  });

  it('is not needed where the request says what the player likes', async () => {
    await expectDelivered({ ...smith, request: { constraints: ['I like close combat with a sword'] } });
  });

  it.each([[['melee', 'magic']], [['not melee']], [['melee or magic']], [['No spoilers']], [['Keep it short']], [["I don't know"]], [['maybe magic']], [['Which one is stronger?']],
    [['dunno']], [['whichever']], [['you choose']], [['neither appeals to me']], [['melee is boring']], [['anything but magic']]])('settles nothing with %j', async constraints => {
    expect(await reply(smith, constraints)).toMatchObject({ reason: 'CLARIFICATION_UNRESOLVED' });
    expect(write).not.toHaveBeenCalled();
  });

  it('does not make advice for the other choice an answer', async () => {
    const row: Row = { ...smith, answer: 'Buy the harbour sabre.', evidence: 'buy the harbour sabre from the harbour smith', judged: { conditions: ['For melee'], conditionsPreserved: false, shownBy: ['For melee'] } };
    for (const careless of [undefined, 'reader', 'reviewer', 'counter-reviewer'] as const) for (const constraint of ['magic', 'casting spells from afar']) {
      const body = await reply(row, [constraint], careless);
      expect(body.answer).toBeUndefined();
      expect(body.nextAction).not.toBe('answer');
    }
  });
});

describe('a word that may be about the live game', () => {
  const disposition = (prompt: string, read = true, mode = 'guide') => resolveGamingFreshnessDisposition({ prompt, mode, game: 'Lantern Reach', ...(read ? { [GAMING_QUESTION_READ]: true as const } : {}) });
  it.each(['Which mode is currently live?', 'Which raids are currently live?', 'Which mode is live right now?', 'How long will the psn outage last?', 'Is the matchmaking outage fixed?',
    'Is the lantern event still active until week 3?', 'I found a duplication glitch. Tell me whether it still works before I buy the game.', 'Does it still work when I play online?',
    'What did the developers change in their latest big update?', 'What was in the latest update of this mmo?', 'What was in the latest update of the expansion?', 'What is the latest version of the tier list?',
    'What are your current weapon recommendations?', 'What are your current top picks for weapons?', 'What is the best weapon we currently have in the game?', 'What did the devs change with their newest content patch?',
    'As of week 40, what does the lantern cost?', 'As of episode 9, which agent is the strongest pick?', 'What was the historical cost of the lantern?'])('needs official proof in "%s"', prompt => {
    expect(disposition(prompt)).toBe('REQUIRED');
  });
  it.each(['When does the ongoing season end?', 'When does the upcoming season start?', 'What are the rewards of the pvp season?', 'What are the rewards of the fourth season?', 'What season does the game have at the moment?'])('keeps the notice about the live season in "%s"', prompt => {
    expect(disposition(prompt)).not.toBe('NOT_REQUIRED');
  });
  it.each(['How do I upgrade my current winter coat?', 'Which fish appear in the rainy season?', 'Where is the fuse for the power outage?', 'What can I build as of the second year?', 'Is the egg event available before year 2?',
    'Does this lever still work if I leave the room?'])('is read as before on every route without a reading in "%s"', prompt => {
    expect(disposition(prompt)).toBe('NOT_REQUIRED');
    expect(disposition(prompt, false)).not.toBe('NOT_REQUIRED');
  });
});

describe('what the player says they have', () => {
  const smith = { title: 'Lantern Reach smith guide', page: '<h1>Smith</h1><p>The smith is a merchant in Lantern Reach.</p><p>Version: 1.4</p><p>The smith stands beside the north well.</p>',
    answer: 'The smith stands beside the north well.', evidence: 'The smith stands beside the north well' };
  it.each([['I last updated to version 1.2. Where is the smith?', 'I last updated to version 1.2.'], ['I last patched to version 1.2 and I cannot update. Where is the smith?', 'I last patched to version 1.2 and I cannot update.'],
    ['Where is the smith? (1.2)'], ['I play on version 1.2. My friend says the smith moved in version 1.4. Where is the smith?', 'I play on version 1.2.', 'My friend says the smith moved in version 1.4.']])('keeps the version of "%s" beside a page for another one', async (question, ...context) => {
    const body = await ask({ ...smith, question, ...(context.length ? { context } : {}) });
    if (body.answer) expect(body.answer.response).toContain('Compatibility with game version 1.2 has not been independently verified.');
    else expect(body.nextAction).not.toBe('answer');
  });

  const edition = (question: string, game = 'Lantern Reach') => resolveGamingRequestEdition({ question, game, [GAMING_QUESTION_READ]: true });
  it.each(["I can't beat the DLC boss. How do I dodge his slam?", "I can't find the DLC entrance. Where is it?", "I haven't finished the DLC. Where do I go?", "We can't enter the expansion. What is missing?"])('takes nobody out of the expansion they are in: "%s"', question => {
    expect(edition(question)).toBe(/expansion/u.test(question) ? 'expansion' : 'DLC');
    expect(edition(question.replace(/the (?:DLC|expansion)/u, 'Shadow of the Erdtree'), 'Elden Ring')?.toLowerCase()).toBe('shadow of the erdtree');
  });
  it.each(['The DLC is not installed. Where is the best sword?', 'I own everything except the DLC. Where is the best sword?', 'I have no access to the DLC. Where is the best sword?', 'I skipped the DLC. Where is the best sword?',
    'I never bought any of the DLCs. Where is the best sword?', "I don't mind the DLC. Where is the best sword?"])('sends nobody into an expansion that a sentence denies: "%s"', question => {
    expect(['base-game', undefined]).toContain(edition(question));
  });
  it.each(["I don't own the DLC. Where is the best sword?", 'I never bought the DLC. Where is the best sword?', "I don't want the DLC. Where is the best sword?"])('still excludes the expansion in "%s"', question => {
    expect(edition(question)).toBe('base-game');
  });

  it.each([['What are the controls for the map? I do not play on PC.', 'PLATFORM_REQUIRED'], ['What are the controls for the map? My brother plays on a PC, I use something else.', 'PLATFORM_REQUIRED'],
    ['What are the regional prices? I am not in Europe.', 'REGION_REQUIRED']])('asks where the question names only the platform or region of somebody else: "%s"', async (question, reason) => {
    expect(await first(question)).toMatchObject({ nextAction: 'clarify', reason });
  });
});

describe('the legacy mode, where nobody reads the evidence', () => {
  const mode = 'ARCANOS_GAMING_EVIDENCE_JUDGE';
  let saved: string | undefined;
  beforeEach(() => { saved = readRuntimeEnv(mode); writeRuntimeEnv(mode, 'legacy'); });
  afterEach(() => { if (saved === undefined) unsetRuntimeEnv(mode); else writeRuntimeEnv(mode, saved); });

  it.each<[string, string, string?]>([
    ['Where should I go after the first boss?', 'PROGRESS_POINT_REQUIRED'], ['What are the default controls on Xbox?', 'PLATFORM_REQUIRED'], ['Which lever controls the drawbridge?', 'PLATFORM_REQUIRED'],
    ['How long is the parry window in patch 1.09 and in patch 1.10?', 'MULTI_VERSION_SCOPE_UNSUPPORTED'], ['I do not own Shadow of the Erdtree. Where do I find the Uchigatana?', 'EDITION_REQUIRED', 'Elden Ring'],
    ['Based on the heat source in the boiler room, which valve should I open?', 'SOURCE_LINK_REQUIRED'], ['[Beating Margit without summons](https://guides.example.org/margit)', 'GUIDE_GAMEPLAY_QUESTION_REQUIRED'],
    ['Does the parry work the same way as in the game Elden Ring?', 'GAME_CONTEXT_CONFLICT']
  ])('keeps its old question for "%s"', async (question, reason, game = 'Lantern Reach') => {
    expect(await first(question, { game })).toMatchObject({ reason });
  });

  it('keeps its second look at the words of a question about a supplied guide', async () => {
    const link = 'https://guides.example.org/harbour-key';
    const body = await ask({ question: 'Which version of the harbour key opens the north gate? ' + link, context: [link], title: 'Lantern Reach harbour key guide',
      page: '<h1>Harbour key</h1><p>The harbour key is an item in Lantern Reach.</p><p>The brass version of the harbour key opens the north gate.</p>',
      answer: 'The brass version of the harbour key opens the north gate.', evidence: 'The brass version of the harbour key opens the north gate' });
    expect(body).toMatchObject({ nextAction: 'stop', reason: 'GENERATION_UNAVAILABLE' });
    expect(write).not.toHaveBeenCalled();
  });
});
