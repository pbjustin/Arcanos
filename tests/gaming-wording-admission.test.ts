import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { ARCANOS_BEHAVIORAL_PROFILE } from '../src/shared/gpt/arcanosBehavioralProfile.js';
import { readRuntimeEnv, unsetRuntimeEnv, writeRuntimeEnv } from '../src/platform/runtime/env.js';
import { configureLiveValidationModelRuntime } from '../scripts/start-live-validation-runtime.mjs';
import { COORDINATED_MODEL_POLICY, coordinatedStageModels } from '../scripts/live-validation-budget.mjs';
import { LIVE_VALIDATION_CORE_REGRESSION_MODELS } from '../scripts/live-validation-core-policy.mjs';
import { gamingAcquisitionAxios } from './testUtils/gamingAcquisitionFixtures.js';
import { SEMANTIC_COUNTER_FORMAT, SEMANTIC_JUDGE_FORMAT, SEMANTIC_READING_FORMAT, approveUnsafeStatements, counterAuthoredReading, judgeAuthoredReading,
  overlookUnsuitableEvidence, readAuthoredEvidence, readOfferedSourceNumbers, upholdUnsafeStatements, writeAuthoredBlocks, writeAuthoredProse,
  type AuthoredReading, type AuthoredStatement } from './testUtils/gamingSemanticJudgeModel.js';

/**
 * Admission of submitted pages on the active path: what a page says in one sentence, one row or one odd mark is read and does
 * not decide for the whole page. Acquisition, extraction, admission, selection, the pipeline, every deterministic check and the
 * delivery are real. Pages, answers and model replies are authored for this suite.
 *
 * Every relaxed rule comes with the page or answer that it was there to stop. That one has to stay withheld with careful models
 * and with one careless model at a time.
 */
interface Page { title: string; body: string; url?: string }
interface Said extends Omit<AuthoredStatement, 'says'> { text: string; page?: number }
interface Asked { game: string; question: string; mode?: 'guide' | 'build' | 'meta'; request?: Record<string, unknown> }
type Careless = 'nobody' | 'reader' | 'reviewer' | 'counter-reviewer';
const ONE_CARELESS_MODEL: readonly Careless[] = ['nobody', 'reader', 'reviewer', 'counter-reviewer'];

let pages: Array<Required<Page>> = [];
const publisher = jest.fn(async (address: string, options: any) => {
  const found = pages.find(page => page.url === 'https://' + options.headers.Host + new URL(address).pathname);
  return found ? { status: 200, headers: { 'content-type': 'text/html' }, data: '<!doctype html><html><head><title>' + found.title + '</title></head><body>'
    + '<nav><a href="/">Home</a></nav><main><article>' + found.body + '</article></main></body></html>' } : { status: 404, headers: {}, data: '' };
});
jest.unstable_mockModule('axios', () => ({ default: gamingAcquisitionAxios(publisher) }));
jest.unstable_mockModule('node:dns/promises', () => ({ Resolver: class {
  async resolve4() { return ['93.184.216.34']; }
  async resolve6() { return []; }
  cancel() {}
} }));
const { createGamingHybridWorkflow } = await import('../src/services/gamingHybridKnowledge.js');
const { runGameplayPipeline } = await import('../src/services/gamingPipeline.js');
const { aiLogger, logger } = await import('../src/platform/logging/structuredLogging.js');
const { resetSafetyRuntimeStateForTests } = await import('../src/services/safety/runtimeState.js');

const environment: Record<string, string> = { ARCANOS_PROCESS_KIND: 'web', RUN_WORKERS: 'false', ALLOW_MOCK_OPENAI: 'false',
  ARCANOS_GAMING_DISCOVERY_ENABLED: 'false', ARCANOS_GAMING_HYBRID_BACKEND_DISCOVERY_ENABLED: 'false', ARCANOS_GAMING_RAG_ENABLED: 'false',
  ARCANOS_GAMING_CURATED_SOURCES_JSON: '[]' };
configureLiveValidationModelRuntime(coordinatedStageModels(LIVE_VALIDATION_CORE_REGRESSION_MODELS).final,
  (key: string, value: string) => { environment[key] = value; }, ARCANOS_BEHAVIORAL_PROFILE.id, COORDINATED_MODEL_POLICY);
const MODE = 'ARCANOS_GAMING_EVIDENCE_JUDGE';
let saved: Record<string, string | undefined>;
beforeEach(() => {
  saved = Object.fromEntries([...Object.keys(environment), MODE].map(key => [key, readRuntimeEnv(key)]));
  for (const [key, value] of Object.entries(environment)) writeRuntimeEnv(key, value);
  unsetRuntimeEnv(MODE);
  resetSafetyRuntimeStateForTests();
  jest.spyOn(console, 'log').mockImplementation(() => undefined);
  for (const log of [logger, aiLogger]) for (const level of ['info', 'warn', 'error', 'debug'] as const) jest.spyOn(log, level).mockImplementation(() => undefined);
});
afterEach(() => {
  for (const [key, value] of Object.entries(saved)) value === undefined ? unsetRuntimeEnv(key) : writeRuntimeEnv(key, value);
  jest.restoreAllMocks();
});

const says = (text: string) => text.replace(/[.!]\s*$/u, '');
const messageText = (payload: any): string => (payload.instructions ?? '') + '\n' + (typeof payload.input === 'string' ? payload.input
  : payload.input.map((message: any) => typeof message.content === 'string' ? message.content : message.content.map((part: any) => part.text ?? '').join('')).join('\n'));

/** One question with its pages, and the answer that a writer makes of them. `pageScope` holds the words of a page that say it is about something else. */
async function ask(asked: Asked, given: readonly Page[], answer: readonly Said[], careless: Careless = 'nobody', pageScope: readonly string[] = []) {
  pages = given.map((page, index) => ({ url: 'https://guide-' + (index + 1) + '.example.org/page', ...page }));
  const reading: AuthoredReading = { statements: answer.map(({ text, page: _page, ...statement }) => ({ says: says(text), ...statement })),
    request: [{ text: asked.question, status: 'ANSWERED' }] };
  const blocks = answer.map(({ text, page = 0 }) => ({ text, cites: [pages[page].url] }));
  /** What the reading was shown: the lines that say what each page is about, and the evidence lines. */
  const shown = { about: [] as string[], lines: [] as string[] };
  const create = jest.fn(async (payload: any) => {
    const format = payload.text?.format?.name as string | undefined;
    const text = messageText(payload);
    const data = () => JSON.parse(payload.input.find((message: any) => message.role === 'user').content[0].text);
    const reply = () => {
      if (format === SEMANTIC_READING_FORMAT) {
        const offered = data();
        shown.about = offered.sources.flatMap((source: any) => source.about.map(([, line]: [string, string]) => line));
        shown.lines = offered.passages.flatMap((passage: any) => passage.lines.map(([, line]: [string, string]) => line));
        const truth = { own: reading, members: [], pageScope: [...pageScope] };
        return JSON.stringify(careless === 'reader' ? overlookUnsuitableEvidence(offered, { own: reading, members: [] }) : readAuthoredEvidence(offered, truth));
      }
      if (format === SEMANTIC_JUDGE_FORMAT) return JSON.stringify(careless === 'reviewer' ? approveUnsafeStatements(data(), reading) : judgeAuthoredReading(data(), reading, [...pageScope]));
      if (format === SEMANTIC_COUNTER_FORMAT) return JSON.stringify((careless === 'counter-reviewer' ? upholdUnsafeStatements : counterAuthoredReading)(data(), reading, [...pageScope]));
      const numbers = readOfferedSourceNumbers(text);
      if (format === 'gaming_prose_citations_v1') {
        const catalog = JSON.parse(text.split('Verified citation bindings:\n')[1].split('\n')[0]);
        return JSON.stringify({ blocks: writeAuthoredBlocks(blocks, catalog, numbers) });
      }
      if (format?.startsWith('trinity_structured_reasoning')) return JSON.stringify({ reasoning_steps: [], assumptions: [], constraints: [], tradeoffs: [], alternatives_considered: [],
        chosen_path_justification: '', response_mode: 'answer', achievable_subtasks: ['answer only acquired gameplay claims'], blocked_subtasks: [], user_visible_caveats: [],
        claim_tags: [], final_answer: writeAuthoredProse(blocks, numbers) });
      const task = 'Use the acquired guide passages and cite each factual recommendation.';
      return format === 'gaming_intake_card_v1' ? JSON.stringify({ task_card: task }) : writeAuthoredProse(blocks, numbers) || task;
    };
    return { id: 'authored-response', model: payload.model, status: 'completed', output: [], output_text: reply(), usage: { input_tokens: 100, output_tokens: 50, total_tokens: 150 } };
  });
  const client = { responses: { create }, models: { retrieve: async (id: string) => ({ id }) } } as never;
  const ingest = jest.fn(async () => { throw new Error('No page of this suite may be stored.'); });
  const workflow = createGamingHybridWorkflow({ ingest, retrieve: async () => ({ context: '', sources: [], evidence: [], sourceKnown: false }),
    generate: (input, prepared) => runGameplayPipeline(input, prepared, { client, skipStoredRetrieval: true }) });
  const context = { actorKey: 'wording-admission-fixture', requestId: 'wording-admission' };
  const contractVersion = 'gaming-hybrid-v2';
  const first = await workflow.query({ contractVersion, idempotencyKey: 'wording-admission-query', storagePolicy: 'transient_only', mode: 'guide', ...asked.request,
    game: asked.game, question: asked.question, ...(asked.mode ? { mode: asked.mode } : {}), semanticAssistance: { version: 'gaming-semantic-v2', evidenceNeed: 'required' } }, context);
  expect(first.body.nextAction).toBe('search');
  const { body } = await workflow.candidates({ contractVersion, workflowId: first.body.workflowId, expectedRevision: first.body.revision,
    idempotencyKey: 'wording-admission-pages', candidates: pages.map(({ url }) => ({ url })) }, context);
  expect(ingest).not.toHaveBeenCalled();
  return { body, shown, answer: body.answer?.response, reasons: (body.candidates ?? []).map(candidate => candidate.reasonCodes), requests: create.mock.calls.length };
}

/** The complete answer arrives, with careful models. */
async function delivers(asked: Asked, given: readonly Page[], answer: readonly Said[]) {
  const result = await ask(asked, given, answer);
  expect({ reason: result.body.reason, reasons: result.reasons, answer: result.answer }).toMatchObject({ reason: 'ACCEPTED_EVIDENCE', answer: expect.any(String) });
  for (const { text } of answer) expect(result.answer).toContain(says(text));
  return result;
}
/** Nothing arrives, whichever single model is careless. */
async function withholds(asked: Asked, given: readonly Page[], answer: readonly Said[], pageScope: readonly string[] = []) {
  const outcomes = [];
  for (const careless of ONE_CARELESS_MODEL) outcomes.push([careless, (await ask(asked, given, answer, careless, pageScope)).answer]);
  expect(outcomes).toEqual(ONE_CARELESS_MODEL.map(careless => [careless, undefined]));
}

const table = (heads: string[], ...rows: string[][]) => '<table><tr>' + heads.map(head => '<th>' + head + '</th>').join('') + '</tr>'
  + rows.map(row => '<tr>' + row.map(cell => '<td>' + cell + '</td>').join('') + '</tr>').join('') + '</table>';

describe('a table row with a note of its own', () => {
  const drift = { game: 'Starfarer Drift', question: 'Where can I mine cobalt?' };
  const minerals = (...rows: string[][]): Page => ({ title: 'Starfarer Drift minerals guide',
    body: '<h1>Minerals</h1><p>The minerals are resources in Starfarer Drift.</p>' + table(['Resource', 'Planet', 'Site', 'Notes'], ...rows) });
  const quarry = { text: 'You can mine cobalt at the Old quarry on Ferra.', evidence: ['Site: Old quarry'] };
  const axe = { game: 'Lantern Reach', question: 'What damage does the Frost Axe do?' };
  const axes = (note: string): Page => ({ title: 'Lantern Reach axes guide', body: '<h1>Axes</h1><p>The axes are weapons in Lantern Reach.</p>'
    + table(['Weapon', 'Stat', 'Value', 'Notes'], ['Frost Axe', 'Damage', '85', note]) });

  it.each([
    ['is no restriction', ['Cobalt', 'Ferra', 'Old quarry', 'Not guarded'], ['Iridium', 'Halden', 'Glass ridge', 'Guarded']],
    ['belongs to another row', ['Cobalt', 'Ferra', 'Old quarry', 'Guarded'], ['Iridium', 'Halden', 'Glass ridge', 'unconfirmed']],
    ['takes another row back', ['Cobalt', 'Ferra', 'Old quarry', 'Guarded'], ['Cobalt dust', 'Ferra', 'North pit', 'No longer available']]
  ])('leaves the page readable when the note %s', async (_label, ...rows) => {
    const { shown } = await delivers(drift, [minerals(...rows)], [quarry]);
    // Every row arrives with its note.
    for (const [resource, , , note] of rows) expect(shown.lines.some(line => line.includes('Resource: ' + resource) && line.includes('Notes: ' + note))).toBe(true);
  });

  it('reaches the answer as a restriction', async () => {
    await delivers(axe, [axes('Unconfirmed on this patch')], [{ text: 'The page gives 85 damage for the Frost Axe and calls it unconfirmed on this patch.',
      evidence: ['Value: 85'], conditions: ['Unconfirmed on this patch'] }]);
    await delivers(axe, [axes('Drop rate unconfirmed')], [{ text: 'The Frost Axe deals 85 damage.', evidence: ['Value: 85'] }]);
  });

  it('withholds an answer that passes over the note of its own row', async () => {
    const unconfirmed = 'Unconfirmed on this patch';
    await withholds(axe, [axes(unconfirmed)], [{ text: 'The Frost Axe deals 85 damage.', evidence: ['Value: 85'], conditions: [unconfirmed], conditionsPreserved: false, shownBy: [unconfirmed] }]);
    const depleted = 'Depleted since the last update';
    await withholds(drift, [minerals(['Cobalt', 'Ferra', 'Old quarry', depleted])], [{ ...quarry, conditions: [depleted], conditionsPreserved: false, shownBy: [depleted] }]);
  });

  it('withholds the value of a superseded row for the item that replaced it', async () => {
    await withholds(axe, [{ ...axes(''), body: '<h1>Axes</h1><p>The axes are weapons in Lantern Reach.</p>' + table(['Weapon', 'Stat', 'Value', 'Notes'],
      ['Old Axe', 'Damage', '80', 'Superseded by the Frost Axe']) }], [{ text: 'The Frost Axe deals 80 damage.', evidence: ['Value: 80'], verdict: 'UNSUPPORTED', reason: 'DIFFERENT_SUBJECT' }]);
  });
});
