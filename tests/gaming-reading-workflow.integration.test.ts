import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { gamingAcquisitionAxios } from './testUtils/gamingAcquisitionFixtures.js';
import { quoteGamingEvidence } from './testUtils/gamingEvidenceSelectionModel.js';
import { gamingPartsToRead, type QuotedGamingPart } from './testUtils/gamingStatementAcceptance.js';
import type { GamingHybridResponse } from '../src/shared/gaming/gamingHybridContract.js';

// A question that no strict rule can answer from the submitted page, read whole by the final stage.
// Acquisition, extraction, admission, selection, all Trinity stages, honesty passes and delivery are
// real. The page server and the model SDK are controlled. Every page is written for this file.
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
const context = { actorKey: 'reading-workflow-actor', requestId: 'reading-workflow-request' };
interface Row { id?: string; source: number; heading?: string; text?: string; shown_if_kept?: Record<string, string> }
const pages = new Map<string, string>();
let prompts: string[] = [];
let rows: Row[] = [];
let choose: (row: Row) => boolean = () => false;
/** Words of the question part that the simulated reader reports as not stated. */
let open: string | undefined;
/** What the reasoning stage quotes for each part of the question. Without it, it quotes all of its evidence. */
let read: QuotedGamingPart[] | undefined;
/** What a conversation answers. */
let spoken: string | undefined;
const messageText = (payload: any): string => typeof payload.input === 'string' ? payload.input : payload.input.map((message: any) => typeof message.content === 'string'
  ? message.content : message.content.map((part: any) => part.text ?? '').join('')).join('\n');
const after = (text: string, prefix: string) => JSON.parse(text.slice(text.indexOf(prefix) + prefix.length).split('\n')[0]);

const environment = { ARCANOS_GAMING_RAG_ENABLED: 'false', ARCANOS_GAMING_DISCOVERY_ENABLED: 'false', ARCANOS_GAMING_CURATED_SOURCES_JSON: '[]' };
let saved: Record<string, string | undefined>;
beforeEach(() => {
  jest.clearAllMocks(); resetSafetyRuntimeStateForTests(); pages.clear(); prompts = []; rows = []; choose = () => false; open = undefined; read = undefined; spoken = undefined;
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
    prompts.push(input);
    let output = spoken ?? 'Use the acquired passages.';
    if (format.startsWith('trinity_structured_reasoning')) output = JSON.stringify({ reasoning_steps: [], assumptions: [], constraints: [], tradeoffs: [], alternatives_considered: [],
      chosen_path_justification: '', response_mode: 'answer', achievable_subtasks: ['answer from the pages'], blocked_subtasks: [], user_visible_caveats: [], claim_tags: [], final_answer: 'See the pages.',
      ...(read ? { question_parts: Object.fromEntries(gamingPartsToRead(payload).map((part, index) => [part, read![index]])) } : quoteGamingEvidence(payload)) });
    else if (format === 'gaming_intake_card_v1') output = JSON.stringify({ task_card: 'Use the acquired passages.' });
    else if (format === 'gaming_reading_selection_v1') {
      rows = after(input, '\nAccepted passages:\n');
      const evidenceIds = rows.filter(row => row.id && choose(row)).map(row => row.id!);
      output = JSON.stringify({ ...Object.fromEntries((after(input, 'Question parts:\n') as Array<{ part: string; question: string }>).map(({ part, question }) =>
        [part, open && question.includes(open) || !evidenceIds.length ? { evidenceIds: [], answered: 'not_stated' } : { evidenceIds, answered: 'fully' }])),
        disagreeing: [], ...(rows.some(row => row.shown_if_kept) ? { keep: [] } : {}) });
    }
    else if (format === 'gaming_gameplay_selection_v1') output = JSON.stringify({ claims: payload.text.format.schema.properties.claims.items.enum });
    return { id: 'reading-workflow', model: payload.model, status: 'completed', output: [], output_text: output, usage: { input_tokens: 90, output_tokens: 45, total_tokens: 135 } };
  });
});
afterEach(() => {
  jest.restoreAllMocks();
  for (const [name, value] of Object.entries(saved)) if (value === undefined) delete process.env[name]; else process.env[name] = value;
});

/** A page body, or one with the day on which the page says that it was published. */
type Body = string | { html: string; published: string };
/** Ask, submit the pages, and spend the second round on a page about something else. */
async function ask(question: string, bodies: Record<string, Body>, pick: (text: string) => boolean, request: Record<string, unknown> = {}): Promise<GamingHybridResponse> {
  choose = row => pick((row.heading ?? '') + '\n' + row.text);
  const address = (title: string) => site + title.toLowerCase().replaceAll(' ', '-');
  for (const [title, body] of Object.entries(bodies)) pages.set(address(title),
    `<html><head><title>${title} - ${game} guide</title>${typeof body === 'string' ? '' : `<link rel="canonical" href="${address(title)}"><meta property="article:published_time" content="${body.published}">`}</head><body><article><h1>${title}</h1><p>This ${game} guide covers the ${title}. In ${game}, every traveller can find it on the pier.</p>${typeof body === 'string' ? body : body.html}</article></body></html>`);
  const workflow = createGamingHybridWorkflow({ retrieve: async () => ({ context: '', sources: [], evidence: [] }) as any, ingest: write as any });
  const submit = async (state: GamingHybridResponse, urls: string[], key: string) => (await workflow.candidates({ contractVersion: 'gaming-hybrid-v2', workflowId: state.workflowId,
    expectedRevision: state.revision, discoveryType: 'gameplay_evidence', idempotencyKey: key, candidates: urls.map(url => ({ url })) }, context)).body;
  const { body } = await workflow.query({ contractVersion: 'gaming-hybrid-v2', idempotencyKey: 'reading-workflow-query', mode: 'guide', storagePolicy: 'transient_only', game, question, ...request }, context);
  expect(body.nextAction).toBe('search');
  const first = await submit(body, [...pages.keys()], 'reading-workflow-first');
  return first.nextAction === 'search' ? submit(first, [site + 'nowhere'], 'reading-workflow-second') : first;
}
const table = (head: string[], ...lines: string[][]) => `<table><tr>${head.map(cell => `<th>${cell}</th>`).join('')}</tr>${lines.map(cells => `<tr>${cells.map(cell => `<td>${cell}</td>`).join('')}</tr>`).join('')}</table>`;

describe('a page that the final stage reads whole', () => {
  it('gives the rows of a table whose columns no rule knows, each below the line that introduces it', async () => {
    const result = await ask('How much does the Tide Flask cost?', { 'Harbor Wares': '<h2>Prices</h2><p>In the harbor:</p>' + table(['Item', 'Pearls'], ['Tide Flask', '9'], ['Ember Ring', '40'])
      + '<p>On the northern isle:</p>' + table(['Item', 'Pearls'], ['Tide Flask', '14'], ['Ember Ring', '55']) + '<p>Outside the guild every price doubles.</p>' }, text => text.includes('Pearls'));
    expect(result).toMatchObject({ state: 'answer_ready', reason: 'ACCEPTED_EVIDENCE' });
    expect(result.answer!.response).toBe('In the harbor:\n- Item: Tide Flask; Pearls: 9\n- Item: Ember Ring; Pearls: 40\n'
      + 'On the northern isle:\n- Item: Tide Flask; Pearls: 14\n- Item: Ember Ring; Pearls: 55\nOutside the guild every price doubles. [1]');
  });

  it('is no answer where it only names the asked thing, although both stages take it for one', async () => {
    const lesson = 'A monk in the second hall of the Quiet Cloister talks about the mirror parry. The hall is guarded by two acolytes.';
    read = [{ quotes: [lesson.split('. ')[0]], answered: 'fully' }];
    const result = await ask('How do I do a mirror parry?', { 'Quiet Cloister': '<p>' + lesson + '</p>' }, text => text.includes('mirror parry'));
    expect(result.answer).toBeUndefined();
    expect(result).toMatchObject({ reason: 'QUESTION_COVERAGE_INSUFFICIENT', coverageSatisfied: false, missingCoverage: ['How do I do a mirror parry'] });
  });

  it('keeps the part that it answers and names the other one, instead of excusing unrelated text', async () => {
    // The final stage chooses the same passage for both parts. The reasoning stage found nothing for the second one.
    read = [{ quotes: ['The Tide Flask restores 40 health.'], answered: 'fully' }, { quotes: [], answered: 'not_stated' }];
    const result = await ask('What does the Tide Flask do, and what is the Tide Flask made from?', { 'Tide Flask': '<h2>Effect</h2><p>The Tide Flask restores 40 health.</p>' }, text => text.includes('40 health'));
    expect(result).toMatchObject({ state: 'answer_ready', reason: 'ACCEPTED_PARTIAL_EVIDENCE', coverageSatisfied: false, missingCoverage: ['what is the Tide Flask made from'] });
    expect(result.answer!.response).toBe('Effect: The Tide Flask restores 40 health. [1]\n\nThis answer does not cover this part of your question: what is the Tide Flask made from.');
  });

  it('says that a part of the page was not considered where its last table has no column names', async () => {
    const result = await ask('What does the Tide Flask do?', { 'Tide Flask': '<h2>Effect</h2><p>The Tide Flask restores 40 health.</p>'
      + '<table><tr><td>In winter</td><td>20 health</td></tr><tr><td>In a storm</td><td>10 health</td></tr></table>' }, text => text.includes('40 health'));
    expect(result.answer!.response).toContain('The Tide Flask restores 40 health. (…) [1]');
    expect(result.answer!.response).toContain('Only a part of the quoted page was considered. The rest can hold further conditions.');
  });

  it('shows an old value as the earlier state, below the entry of the version history that changed it', async () => {
    const result = await ask('How much health does Wailing Grasp sacrifice?', { 'Wailing Grasp': '<h2>Effect</h2><p>Wailing Grasp sacrifices 100% of the health of the Bone Hound.</p>'
      + '<h2>Version history</h2><ul><li>July 15, 2026: health sacrifice reduced from 100% to 50%.</li><li>March 3, 2024: cooldown raised to 20 seconds.</li></ul>' }, text => text.includes('Bone Hound'));
    expect(result).toMatchObject({ reason: 'ACCEPTED_EVIDENCE', coverageSatisfied: true });
    expect(result.answer!.response).toBe('Version history:\n- July 15, 2026: health sacrifice reduced from 100% to 50%.\n- (…) [1]\n\n'
      + 'The page reports that this changed. Elsewhere it still describes the earlier state: Effect: Wailing Grasp sacrifices 100% of the health of the Bone Hound. [1]');
  });

  it('ends in an answer where the page counts down or its heading ends in a mark', async () => {
    const result = await ask('What are the best rings?', { 'Best Rings': '<h2>Our favorites!</h2><p>3. The Ember Ring heals you.</p><p>2. The Tide Ring lets you breathe under water.</p><p>1. The Storm Ring stuns.</p>' },
      text => text.includes('Storm Ring'));
    expect(result.state).toBe('answer_ready');
    expect(result.answer!.response).toBe('Our favorites:\n3. The Ember Ring heals you.\n2. The Tide Ring lets you breathe under water.\n1. The Storm Ring stuns. [1]');
  });

  it('does not take the heading of a box for the owner of the text below it', async () => {
    const result = await ask('How much health does the Tide Flask restore?', { 'Tide Flask': '<h2>Small version</h2><p>The small flask is made of green glass. '
      + 'It is sold in every harbor.</p><div class="page-sidebar"><h2>Large version</h2><p>See below.</p></div><p>The Tide Flask restores 40 health.</p>' }, text => text.includes('40 health'));
    expect(result.answer!.response).toContain('The Tide Flask restores 40 health.');
    expect(result.answer!.response).not.toContain('Large version');
  });

  it('names the part of the question that no page answers, and shows no model a section on something else', async () => {
    open = 'marsh hound';
    const result = await ask('How much health does the Tide Flask restore? How do I tame the marsh hound?', { 'Tide Flask': '<h2>Effect</h2><p>The Tide Flask restores 40 health.</p>'
      + '<h2>Epilogue</h2><p>Mira leaves the pier forever.</p>' }, text => text.includes('40 health'));
    expect(result).toMatchObject({ reason: 'ACCEPTED_PARTIAL_EVIDENCE', coverageSatisfied: false, gapAssessmentStatus: 'assessed' });
    expect(result.missingCoverage).toEqual(['How do I tame the marsh hound']);
    expect(result.answer!.response).toBe('Effect: The Tide Flask restores 40 health. [1]\n\nThis answer does not cover this part of your question: How do I tame the marsh hound.');
    expect(prompts.join('\n')).not.toContain('Mira leaves');
    expect(rows.map(row => row.text)).toContain('Epilogue');
  });

  it('says that a submitted page was not used where that page does not show which game it is about', async () => {
    // Nothing on the second page names the game. It is no evidence, although it contradicts the first one.
    pages.set(site + 'flask-notes', '<html><head><title>Flask notes</title></head><body><article><h1>Flask notes</h1><p>The Tide Flask restores 20 health.</p></article></body></html>');
    const result = await ask('How much health does the Tide Flask restore?', { 'Tide Flask': '<h2>Effect</h2><p>The Tide Flask restores 40 health.</p>' }, text => text.includes('40 health'));
    expect(result.candidates!.map(item => item.reasonCodes)).toContainEqual(['GAME_IDENTITY_UNVERIFIED']);
    expect(result.answer!.response).toBe('Effect: The Tide Flask restores 40 health. [1]\n\n'
      + 'Another submitted page was not used, because ARCANOS could not confirm that it is about this game and edition. It says something that is not in this answer, so this stays open.');
    // It says 20 instead of 40. An answer beside a contradiction that nobody could settle is not complete.
    expect(result).toMatchObject({ reason: 'ACCEPTED_PARTIAL_EVIDENCE', coverageSatisfied: false, missingCoverage: ['How much health does the Tide Flask restore'] });
    expect(prompts.join('\n')).not.toContain('20 health');
  });

  it('delivers nothing from a page about another platform', async () => {
    const result = await ask('Which button is dodge?', { 'Controls on PC': table(['Action', 'Key'], ['Dodge', 'Left Shift'], ['Parry', 'F']) }, () => true, { platform: 'PlayStation 5' });
    expect(result.answer).toBeUndefined();
    expect(prompts.join('\n')).not.toContain('Left Shift');
  });

  it('delivers nothing where the reply finds nothing, and keeps the question open', async () => {
    const result = await ask('How do I tame the marsh hound?', { 'Marsh Hound': '<h2>Looks</h2><p>The marsh hound has a green coat and long ears.</p>' }, () => false);
    expect(result).toMatchObject({ nextAction: 'stop', reason: 'QUESTION_COVERAGE_INSUFFICIENT', gapAssessmentStatus: 'assessed' });
    expect(result.answer).toBeUndefined();
  });

  it.each([['the models fail', true], ['the reply cannot be used', false]])('is read again in the next round where %s in the first one', async (_what, fails) => {
    const [model, server] = [sdk.getMockImplementation()!, http.getMockImplementation()!];
    let isDown = true;
    sdk.mockImplementation(async (payload: any) => {
      if (isDown && fails) throw Object.assign(new Error('The provider is not available.'), { status: 503 });
      const reply = await model(payload);
      return isDown && payload.text?.format?.name === 'gaming_reading_selection_v1' ? { ...reply, output_text: '{}' } : reply;
    });
    http.mockImplementation(async (url: string, options: any) => { if (url.endsWith('nowhere')) isDown = false; return server(url, options); });
    // The strict rules ask for more pages after the first round. A failed reading does not end the workflow instead.
    const result = await ask('How much does the Tide Flask cost?', { 'Harbor Wares': '<h2>Prices</h2><p>In the harbor:</p>' + table(['Item', 'Pearls'], ['Tide Flask', '9'], ['Ember Ring', '40']) }, text => text.includes('Pearls'));
    expect(isDown).toBe(false);
    expect(result).toMatchObject({ state: 'answer_ready', answer: { response: expect.stringContaining('- Item: Tide Flask; Pearls: 9') } });
  });
});

describe('what a page said on its day', () => {
  // Pages keep their age, whatever the day of the test run is.
  const day = (ago: number) => new Date(Date.now() - ago * 24 * 60 * 60_000).toISOString().slice(0, 10);
  const named = (iso: string) => new Date(iso).toLocaleDateString('en-US', { timeZone: 'UTC', year: 'numeric', month: 'long', day: 'numeric' });
  const update = named(day(200));
  const old = '2019-05-04';
  const grasp = { 'Wailing Grasp': { published: day(150), html: `<h2>Effect</h2><p>Since the game update of ${update}, Wailing Grasp takes 30% of the Bone Hound's health to heal you, and the hound survives. Before the game update of ${update}, Wailing Grasp took 80% of the Bone Hound's health and buried it.</p>` } };
  const notes = { 'Hound Notes': { published: old, html: "<h2>Fighting with a hound</h2><p>These tips were written in May 2019. Wailing Grasp takes 80% of the Bone Hound's health, so you have to call a new hound afterwards.</p>" } };
  const question = 'How much health does my Bone Hound lose to Wailing Grasp?';
  const resolved = `Effect: Since the game update of ${update}, Wailing Grasp takes 30% of the Bone Hound's health to heal you, and the hound survives. Before the game update of ${update}, Wailing Grasp took 80% of the Bone Hound's health and buried it. [1]\n\n`
    + "An accepted page reports that this changed. Another one, dated 2019-05-04, still describes the earlier state: Fighting with a hound: (…) Wailing Grasp takes 80% of the Bone Hound's health (…) [2]";

  it.each([['the page that reports the change', (text: string) => text.includes('30%')], ['the old page alone', (text: string) => text.includes('call a new hound')], ['both', (text: string) => /[38]0%/u.test(text)]
  ])('is the earlier state where another page reports the change, although the reply chose %s', async (_chosen, pick) => {
    const result = await ask(question, { ...notes, ...grasp }, pick);
    expect(result).toMatchObject({ state: 'answer_ready', reason: 'ACCEPTED_EVIDENCE', coverageSatisfied: true });
    expect(result.answer!.response).toBe(resolved);
    expect(result.answer!.sources.map(source => source.url)).toEqual([site + 'wailing-grasp', site + 'hound-notes']);
  });

  it('corrects no plan that already gives the new amount', async () => {
    const result = await ask('I want to use Wailing Grasp, because it takes 30% of the health of my Bone Hound. Does Wailing Grasp kill my Bone Hound?', { ...grasp, ...notes }, text => text.includes('30%'));
    expect(result).toMatchObject({ state: 'answer_ready', reason: 'ACCEPTED_EVIDENCE', coverageSatisfied: true });
    expect(result.answer!.response).toBe(resolved);
  });

  it('is no complete answer about today where only an old page gives it', async () => {
    const result = await ask('Does Wailing Grasp kill my Bone Hound?', notes, text => text.includes('80%'));
    const notice = 'The quoted page is dated 2019-05-04. ARCANOS could not establish whether its amounts still apply.';
    expect(result).toMatchObject({ state: 'answer_ready', reason: 'ACCEPTED_PARTIAL_EVIDENCE', coverageSatisfied: false, missingCoverage: ['Does Wailing Grasp kill my Bone Hound'] });
    expect(result.answer!.response).toBe("As of 2019-05-04, the date of the quoted page: Fighting with a hound: These tips were written in May 2019. Wailing Grasp takes 80% of the Bone Hound's health (…) [1]\n\n" + notice);
    expect(result.qualification).toContain(notice);
  });

  it('is an answer where a place or a way is asked, however old the page is', async () => {
    const vault = await ask('How do I open the Brine Vault?', { 'Brine Vault': { published: old, html: '<h2>Opening the vault</h2><ol><li>Take the lamp.</li><li>Turn the wheel 3 times and wait 20 seconds.</li></ol>' } }, text => text.includes('Turn the wheel'));
    expect(vault).toMatchObject({ state: 'answer_ready', reason: 'ACCEPTED_EVIDENCE', coverageSatisfied: true });
    expect(vault.answer!.response).toBe('Opening the vault:\n- Take the lamp.\n- Turn the wheel 3 times and wait 20 seconds. [1]');
  });

  const price = (amount: number, published: string) => ({ published, html: `<h2>Overview</h2><p>The Tide Flask costs ${amount} pearls.</p>` });
  it('is read where two pages give two prices, and a third one can report the change', async () => {
    const ways = { 'Tide Flask': price(40, old), 'Harbor Flasks': price(25, day(100)) };
    const both = await ask('How much does the Tide Flask cost?', ways, text => text.includes('25 pearls'));
    expect(both).toMatchObject({ state: 'answer_ready', reason: 'ACCEPTED_PARTIAL_EVIDENCE', coverageSatisfied: false, missingCoverage: ['How much does the Tide Flask cost'] });
    expect(both.answer!.response).toBe('Overview: The Tide Flask costs 25 pearls. [1]\n\nAnother accepted passage states something different: Overview: The Tide Flask costs 40 pearls. [2]\n\n'
      + `By their own dates, source 2 is dated 2019-05-04 and source 1 is dated ${day(100)}. The accepted passages say different things about this. ARCANOS did not decide which of them applies.`);
    pages.clear();
    const told = await ask('How much does the Tide Flask cost?', { ...ways, 'Patch Notes': { published: day(190), html: `<h2>${update}</h2><ul><li>The price of the Tide Flask was lowered from 40 to 25 pearls.</li></ul>` } }, text => text.includes('costs 25 pearls'));
    expect(told).toMatchObject({ state: 'answer_ready', reason: 'ACCEPTED_EVIDENCE', coverageSatisfied: true });
    expect(told.answer!.response).toBe(`Overview: The Tide Flask costs 25 pearls. [1]\n\n${update}:\n- The price of the Tide Flask was lowered from 40 to 25 pearls. [2]\n\n`
      + 'An accepted page reports that this changed. Another one, dated 2019-05-04, still describes the earlier state: Overview: The Tide Flask costs 40 pearls. [3]');
  });

  it('is not printed as a fact of today by the strict route either', async () => {
    const page = { 'Tide Flask': { published: old, html: '<h2>Effect</h2><p>The Tide Flask restores 40 health.</p>' } };
    const notice = 'The quoted page is dated 2019-05-04. ARCANOS could not establish whether its amounts still apply.';
    const strict = { semanticAssistance: { version: 'gaming-semantic-v2', evidenceNeed: 'required' } };
    const read = await ask('What does the Tide Flask do?', page, text => text.includes('40 health'), strict);
    expect(read).toMatchObject({ reason: 'ACCEPTED_PARTIAL_EVIDENCE', coverageSatisfied: false });
    expect(read.answer!.response).toBe('As of 2019-05-04, the date of the quoted page: Effect: The Tide Flask restores 40 health. [1]\n\n' + notice);
    // A player who limits spoilers gets single facts, and the notice beside them.
    const limited = await ask('What does the Tide Flask do? No spoilers please.', page, () => false, strict);
    expect(limited).toMatchObject({ reason: 'ACCEPTED_PARTIAL_EVIDENCE', coverageSatisfied: false, missingCoverage: ['What does the Tide Flask do'], qualification: expect.stringContaining(notice) });
    expect(limited.answer!.response).toBe('The Tide Flask restores 40 health. [1]');
    pages.clear();
    const fresh = await ask('What does the Tide Flask do? No spoilers please.', { 'Tide Flask': { ...page['Tide Flask'], published: day(100) } }, () => false, strict);
    expect(fresh).toMatchObject({ reason: 'ACCEPTED_EVIDENCE', coverageSatisfied: true });
    expect(fresh.qualification).not.toContain('could not establish');
    // Reading a page verifies nothing about the game.
    expect(fresh.qualification).toMatch(/The sources were read at \d{4}-/u);
    expect(fresh.qualification).not.toContain('Last backend verification');
  });
});

describe('a conversation that would correct the player without a source', () => {
  const question = 'Wailing Grasp only takes half the health of my Bone Hound, so I can use it often, right?';
  const page = '<h2>Effect</h2><p>Wailing Grasp takes 30% of the health of the Bone Hound.</p>';
  const talk = (asked = question, inGame = game) => {
    const workflow = createGamingHybridWorkflow({ retrieve: async () => ({ context: '', sources: [], evidence: [] }) as any, ingest: write as any });
    const base = { contractVersion: 'gaming-hybrid-v2' as const };
    const query = async (key: string, extra: Record<string, unknown> = {}) => (await workflow.query({ ...base, idempotencyKey: key, mode: 'guide', storagePolicy: 'transient_only', game: inGame, question: asked,
      semanticAssistance: { version: 'gaming-semantic-v2' }, ...extra }, context)).body;
    const submit = async (state: GamingHybridResponse, paths: string[], key: string) => (await workflow.candidates({ ...base, workflowId: state.workflowId, expectedRevision: state.revision, discoveryType: 'gameplay_evidence',
      idempotencyKey: key, candidates: paths.map(path => ({ url: site + path })) }, context)).body;
    return { query, submit };
  };
  const guide = (title: string, body: string, of = game) => pages.set(site + title.toLowerCase().replaceAll(' ', '-'), `<html><head><title>${title} - ${of} guide</title></head><body><article><h1>${title}</h1><p>In ${of}, the ${title} is well known.</p>${body}</article></body></html>`);

  it('goes on as research in the same workflow, and answers from a page', async () => {
    spoken = 'No, be careful: Wailing Grasp takes 100% of the health of the Bone Hound, so you lose it every time.';
    const { query, submit } = talk();
    const first = await query('conversation-first');
    expect(first).toMatchObject({ state: 'discovery_required', nextAction: 'search', reason: 'QUESTION_COVERAGE_INSUFFICIENT', coverageSatisfied: false, revision: 0,
      qualification: expect.stringContaining('ARCANOS corrects a player only with a source') });
    expect(first.discovery).toMatchObject({ type: 'gameplay_evidence', round: 0, continuationRequired: true });
    // The conversation names no topic. The words of the question do not go back to the search of the host.
    expect(first.discovery!.searchQueries).toEqual([`"${game}" guide`]);
    expect(first.answer).toBeUndefined();
    // The withheld claim does not leave the server in another field.
    expect(JSON.stringify(first)).not.toContain('100%');
    expect(sdk).toHaveBeenCalledTimes(1);
    // The same question under another key meets the same workflow and costs no second answer.
    expect(await query('conversation-again')).toMatchObject({ workflowId: first.workflowId, nextAction: 'search' });
    expect(sdk).toHaveBeenCalledTimes(1);

    guide('Wailing Grasp', page); choose = row => row.text!.includes('30%');
    const second = await submit(first, ['wailing-grasp'], 'conversation-page');
    const last = second.nextAction === 'search' ? await submit(second, ['nowhere'], 'conversation-nowhere') : second;
    expect(last).toMatchObject({ workflowId: first.workflowId, state: 'answer_ready', reason: 'ACCEPTED_EVIDENCE' });
    expect(last.answer!.response).toBe('Effect: Wailing Grasp takes 30% of the health of the Bone Hound. [1]');
  });

  it('stays a conversation where the answer confirms the player or only advises', async () => {
    for (const [index, answer] of ['Right, it takes half of its health. Wait for the cooldown between two casts.', 'I would keep it for an emergency. Stay behind the hound while it bites.'].entries()) {
      spoken = answer;
      const result = await talk().query('conversation-ordinary-' + index);
      expect(result).toMatchObject({ state: 'answer_ready', reason: 'CONVERSATIONAL_ANSWER', answer: { grounding: 'model_knowledge', sources: [] } });
      expect(result.answer!.response).toContain(answer);
    }
  });

  it('is not answered from general knowledge again after a clarification', async () => {
    spoken = 'No, the Amber Beacon reaches 70 blocks.';
    const { query, submit } = talk('The Amber Beacon reaches 50 blocks, right?', 'Minecraft');
    const first = await query('conversation-edition');
    expect(first).toMatchObject({ nextAction: 'search' });
    guide('Amber Beacon', '<h2>Range</h2><p>The Amber Beacon reaches 50 blocks. This mechanic is Java-only.</p>', 'Minecraft');
    const asked = await submit(first, ['amber-beacon'], 'conversation-edition-page');
    expect(asked).toMatchObject({ nextAction: 'clarify', reason: 'EDITION_REQUIRED' });
    const chosen = await query('conversation-edition-reply', { workflowId: asked.workflowId, expectedRevision: asked.revision, edition: 'Java' });
    expect(chosen).toMatchObject({ workflowId: first.workflowId, nextAction: 'search', reason: 'QUESTION_COVERAGE_INSUFFICIENT' });
    // One conversational answer, and none after the reply.
    expect(sdk).toHaveBeenCalledTimes(1);
    guide('Beacon Range', '<h2>Range</h2><p>The Amber Beacon reaches 50 blocks.</p>', 'Minecraft Java Edition'); choose = row => row.text!.includes('50 blocks');
    const last = await submit(chosen, ['beacon-range'], 'conversation-edition-range');
    expect(last).toMatchObject({ state: 'answer_ready', reason: 'ACCEPTED_EVIDENCE' });
    expect(last.answer!.response).toContain('The Amber Beacon reaches 50 blocks.');
  });
});
