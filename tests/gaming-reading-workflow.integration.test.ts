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
const messageText = (payload: any): string => typeof payload.input === 'string' ? payload.input : payload.input.map((message: any) => typeof message.content === 'string'
  ? message.content : message.content.map((part: any) => part.text ?? '').join('')).join('\n');
const after = (text: string, prefix: string) => JSON.parse(text.slice(text.indexOf(prefix) + prefix.length).split('\n')[0]);

const environment = { ARCANOS_GAMING_RAG_ENABLED: 'false', ARCANOS_GAMING_DISCOVERY_ENABLED: 'false', ARCANOS_GAMING_CURATED_SOURCES_JSON: '[]' };
let saved: Record<string, string | undefined>;
beforeEach(() => {
  jest.clearAllMocks(); resetSafetyRuntimeStateForTests(); pages.clear(); prompts = []; rows = []; choose = () => false; open = undefined; read = undefined;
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
    let output = 'Use the acquired passages.';
    if (format.startsWith('trinity_structured_reasoning')) output = JSON.stringify({ reasoning_steps: [], assumptions: [], constraints: [], tradeoffs: [], alternatives_considered: [],
      chosen_path_justification: '', response_mode: 'answer', achievable_subtasks: ['answer from the pages'], blocked_subtasks: [], user_visible_caveats: [], claim_tags: [], final_answer: 'See the pages.',
      ...(read ? { question_parts: Object.fromEntries(gamingPartsToRead(payload).map((part, index) => [part, read![index]])) } : quoteGamingEvidence(payload)) });
    else if (format === 'gaming_intake_card_v1') output = JSON.stringify({ task_card: output });
    else if (format === 'gaming_reading_selection_v1') {
      rows = after(input, '\nAccepted passages:\n');
      const evidenceIds = rows.filter(row => row.id && choose(row)).map(row => row.id!);
      output = JSON.stringify({ ...Object.fromEntries((after(input, 'Question parts:\n') as Array<{ part: string; question: string }>).map(({ part, question }) =>
        [part, open && question.includes(open) || !evidenceIds.length ? { evidenceIds: [], answered: 'not_stated' } : { evidenceIds, answered: 'fully' }])),
        disagreeing: [], ...(rows.some(row => row.shown_if_kept) ? { keep: [] } : {}) });
    }
    return { id: 'reading-workflow', model: payload.model, status: 'completed', output: [], output_text: output, usage: { input_tokens: 90, output_tokens: 45, total_tokens: 135 } };
  });
});
afterEach(() => {
  jest.restoreAllMocks();
  for (const [name, value] of Object.entries(saved)) if (value === undefined) delete process.env[name]; else process.env[name] = value;
});

/** Ask, submit the pages, and spend the second round on a page about something else. */
async function ask(question: string, bodies: Record<string, string>, pick: (text: string) => boolean, request: Record<string, unknown> = {}): Promise<GamingHybridResponse> {
  choose = row => pick((row.heading ?? '') + '\n' + row.text);
  for (const [title, body] of Object.entries(bodies)) pages.set(site + title.toLowerCase().replaceAll(' ', '-'),
    `<html><head><title>${title} - ${game} guide</title></head><body><article><h1>${title}</h1><p>This ${game} guide covers the ${title}. In ${game}, every traveller can find it on the pier.</p>${body}</article></body></html>`);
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

  it('shows an old value together with the entry of the version history that changed it', async () => {
    const result = await ask('How much health does Wailing Grasp sacrifice?', { 'Wailing Grasp': '<h2>Effect</h2><p>Wailing Grasp sacrifices 100% of the health of the Bone Hound.</p>'
      + '<h2>Version history</h2><ul><li>July 15, 2026: health sacrifice reduced from 100% to 50%.</li><li>March 3, 2024: cooldown raised to 20 seconds.</li></ul>' }, text => text.includes('Bone Hound'));
    expect(result.reason).toBe('ACCEPTED_PARTIAL_EVIDENCE');
    expect(result.answer!.response).toContain('sacrifices 100% of the health');
    expect(result.answer!.response).toContain('July 15, 2026: health sacrifice reduced from 100% to 50%.');
    expect(result.answer!.response).toContain('The accepted passages say different things about this. ARCANOS did not decide which of them applies.');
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
      + 'Another submitted page was not used, because ARCANOS could not confirm that it is about this game and edition. It can say something different.');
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
});
