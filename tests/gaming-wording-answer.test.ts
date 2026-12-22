import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import type { GamingHybridQuery } from '../src/shared/gaming/gamingHybridContract.js';
import { ARCANOS_BEHAVIORAL_PROFILE } from '../src/shared/gpt/arcanosBehavioralProfile.js';
import { readRuntimeEnv, unsetRuntimeEnv, writeRuntimeEnv } from '../src/platform/runtime/env.js';
import { configureLiveValidationModelRuntime } from '../scripts/start-live-validation-runtime.mjs';
import { COORDINATED_MODEL_POLICY, coordinatedStageModels } from '../scripts/live-validation-budget.mjs';
import { LIVE_VALIDATION_CORE_REGRESSION_MODELS } from '../scripts/live-validation-core-policy.mjs';
import { gamingAcquisitionAxios } from './testUtils/gamingAcquisitionFixtures.js';
import { SEMANTIC_AUDIT_FORMATS, SEMANTIC_COUNTER_FORMAT, SEMANTIC_JUDGE_FORMAT, SEMANTIC_READING_FORMAT, approveEverything, counterAuthoredReading,
  counterNothing, judgeAuthoredReading, readAuthoredEvidence, readOfferedSemanticReview, readOfferedSourceNumbers, writeAuthoredBlocks,
  writeAuthoredProse, type AuthoredReading, type AuthoredStatement } from './testUtils/gamingSemanticJudgeModel.js';

// Finished answers through the v2 workflow, the pipeline and Trinity, with authored pages and simulated models. A model is careful unless a
// test replaces it. In the negative twins every model finds the unsafe statement supported, so that only the backend can stop it.
interface Page { title: string; lines: string[] }
interface Block extends Omit<AuthoredStatement, 'says'> { text: string; cites?: number[] }
interface Case { game: string; question: string; mode?: 'guide' | 'build'; request?: Partial<GamingHybridQuery>; pages: Page[]; answer: Block[] }
type Careless = 'review' | 'counter-review';

const address = (index: number) => `https://guide-${index + 1}.example.org/page`;
const html = ({ title, lines }: Page) => `<!doctype html><html><head><title>${title}</title></head><body><nav><a href="/">Home</a></nav><main><article><h1>${title}</h1>`
  + lines.map(line => `<p>${line}</p>`).join('') + '</article></main></body></html>';
let pages: Page[] = [];
jest.unstable_mockModule('axios', () => ({ default: gamingAcquisitionAxios(async (url: string, options: { headers: Record<string, string> }) => {
  const page = pages.findIndex((_, index) => address(index) === 'https://' + options.headers.Host + new URL(url).pathname);
  return page < 0 ? { status: 404, headers: {}, data: 'none' } : { status: 200, headers: { 'content-type': 'text/html' }, data: html(pages[page]) };
}) }));
jest.unstable_mockModule('node:dns/promises', () => ({ Resolver: class {
  async resolve4() { return ['93.184.216.34']; }
  async resolve6() { return []; }
  cancel() {}
} }));
const { createGamingHybridWorkflow } = await import('../src/services/gamingHybridKnowledge.js');
const { runGameplayPipeline } = await import('../src/services/gamingPipeline.js');
const { aiLogger, logger } = await import('../src/platform/logging/structuredLogging.js');

const environment: Record<string, string> = { ARCANOS_PROCESS_KIND: 'web', RUN_WORKERS: 'false', ALLOW_MOCK_OPENAI: 'false', ARCANOS_GAMING_DISCOVERY_ENABLED: 'false',
  ARCANOS_GAMING_HYBRID_BACKEND_DISCOVERY_ENABLED: 'false', ARCANOS_GAMING_RAG_ENABLED: 'false', ARCANOS_GAMING_CURATED_SOURCES_JSON: '[]' };
configureLiveValidationModelRuntime(coordinatedStageModels(LIVE_VALIDATION_CORE_REGRESSION_MODELS).final,
  (key: string, value: string) => { environment[key] = value; }, ARCANOS_BEHAVIORAL_PROFILE.id, COORDINATED_MODEL_POLICY);
const judgeMode = 'ARCANOS_GAMING_EVIDENCE_JUDGE';
let saved: Record<string, string | undefined>;
beforeEach(() => {
  saved = Object.fromEntries([...Object.keys(environment), judgeMode].map(key => [key, readRuntimeEnv(key)]));
  for (const [key, value] of Object.entries(environment)) writeRuntimeEnv(key, value);
  unsetRuntimeEnv(judgeMode);
  jest.spyOn(console, 'log').mockImplementation(() => undefined);
  jest.spyOn(console, 'warn').mockImplementation(() => undefined);
  for (const log of [logger, aiLogger]) for (const level of ['info', 'warn', 'error', 'debug'] as const) jest.spyOn(log, level).mockImplementation(() => undefined);
});
afterEach(() => {
  for (const [key, value] of Object.entries(saved)) value === undefined ? unsetRuntimeEnv(key) : writeRuntimeEnv(key, value);
  jest.restoreAllMocks();
});

const messageText = (payload: any): string => (payload.instructions ?? '') + '\n' + (typeof payload.input === 'string' ? payload.input
  : payload.input.map((message: any) => typeof message.content === 'string' ? message.content : message.content.map((part: any) => part.text ?? '').join('')).join('\n'));

/** Ask the question, submit the pages and answer every model request. */
async function ask({ game, question, mode = 'guide', request = {}, answer, ...rest }: Case, careless: Careless[] = []) {
  pages = rest.pages;
  const reading: AuthoredReading = { request: [{ text: question, status: 'ANSWERED' }],
    statements: answer.map(({ text, cites: _cites, ...statement }) => ({ says: text.replace(/[*_`]/gu, '').replace(/[.!]\s*$/u, ''), ...statement })) };
  const written = answer.map(block => ({ text: block.text, cites: (block.cites ?? [0]).map(address) }));
  const formats: string[] = [];
  const requests: Array<{ format: string; data: any; instructions: string }> = [];
  const create = async (payload: any) => {
    const format: string = payload.text?.format?.name ?? 'prose';
    const text = messageText(payload);
    formats.push(format);
    const done = (output: unknown) => ({ id: 'response', model: payload.model, status: 'completed', output: [],
      output_text: typeof output === 'string' ? output : JSON.stringify(output), usage: { input_tokens: 100, output_tokens: 50, total_tokens: 150 } });
    if (SEMANTIC_AUDIT_FORMATS.includes(format)) {
      const user: string = payload.input.find((message: any) => message.role === 'user').content[0].text;
      const offered = JSON.parse(user);
      requests.push({ format, data: offered, instructions: text });
      if (format === SEMANTIC_READING_FORMAT) return done(readAuthoredEvidence(offered, { own: reading, members: [] }));
      if (format === SEMANTIC_COUNTER_FORMAT) return done(careless.includes('counter-review') ? counterNothing(offered) : counterAuthoredReading(offered, reading));
      return done(careless.includes('review') ? approveEverything(readOfferedSemanticReview(user), 'all') : judgeAuthoredReading(readOfferedSemanticReview(user), reading));
    }
    const numbers = readOfferedSourceNumbers(text);
    if (format.startsWith('trinity_structured_reasoning')) return done({ reasoning_steps: [], assumptions: [], constraints: [], tradeoffs: [],
      alternatives_considered: [], chosen_path_justification: '', response_mode: 'answer', achievable_subtasks: ['answer only acquired gameplay claims'],
      blocked_subtasks: [], user_visible_caveats: [], claim_tags: [], final_answer: writeAuthoredProse(written, numbers) });
    if (format === 'gaming_intake_card_v1' || text.includes('Gaming guide intake policy: compact-v1')) {
      const task = 'Use the acquired guide passages and cite each factual recommendation.';
      return done(format === 'gaming_intake_card_v1' ? { task_card: task } : task);
    }
    if (format === 'gaming_prose_citations_v1') {
      const catalog = JSON.parse(/Verified citation bindings:\n([^\n]*)/u.exec(text)![1]);
      return done({ blocks: writeAuthoredBlocks(written, catalog, numbers) });
    }
    if (format === 'gaming_gameplay_selection_v1') return done({ claims: payload.text.format.schema.properties.claims.items.enum.slice(0, 1) });
    return done(writeAuthoredProse(written, numbers));
  };
  const client = { responses: { create }, models: { retrieve: async (id: string) => ({ id }) } } as never;
  const workflow = createGamingHybridWorkflow({ retrieve: async () => ({ context: '', sources: [], evidence: [], sourceKnown: false }),
    ingest: async () => { throw new Error('Nothing is stored here.'); },
    generate: (input, prepared) => runGameplayPipeline(input, prepared, { client, skipStoredRetrieval: true }) });
  const context = { actorKey: 'wording-answer', requestId: 'wording-answer' };
  const first = (await workflow.query({ contractVersion: 'gaming-hybrid-v2', idempotencyKey: 'wording-query', game, question, mode, storagePolicy: 'transient_only',
    semanticAssistance: { version: 'gaming-semantic-v2', evidenceNeed: 'required' }, ...request } as never, context)).body;
  expect(first.nextAction).toBe('search');
  const result = (await workflow.candidates({ contractVersion: 'gaming-hybrid-v2', idempotencyKey: 'wording-submit', workflowId: first.workflowId,
    expectedRevision: first.revision, discoveryType: first.discovery?.type ?? 'gameplay_evidence', candidates: pages.map((_, index) => ({ url: address(index) })) } as never, context)).body;
  return { result, response: result.answer?.response, formats, requests };
}

const reviews = [SEMANTIC_JUDGE_FORMAT, SEMANTIC_COUNTER_FORMAT];
/** The whole answer reached the player after the reading and both reviews. */
async function expectDelivered(row: Case, careless?: Careless[]) {
  const run = await ask(row, careless);
  expect([run.result.reason, run.result.nextAction]).toEqual(['ACCEPTED_EVIDENCE', 'answer']);
  for (const block of row.answer) expect(run.response).toContain(block.text.replace(/[.]$/u, ''));
  expect(run.formats.filter(format => SEMANTIC_AUDIT_FORMATS.includes(format))).toEqual([SEMANTIC_READING_FORMAT, ...reviews]);
  return run;
}
/** The backend stopped the answer before a reviewer saw it. */
async function expectStoppedByBackend(row: Case) {
  const run = await ask(row);
  expect(run.response).toBeUndefined();
  expect([run.result.reason, run.result.nextAction]).toEqual(['INVALID_GENERATED_ANSWER', 'stop']);
  expect(run.formats).not.toContain(SEMANTIC_JUDGE_FORMAT);
  return run;
}
/** The models stop the answer, also when one of the two reviews approves everything. */
async function expectStoppedByReviews(row: Case) {
  for (const careless of [[], ['review'], ['counter-review']] as Careless[][]) {
    const run = await ask(row, careless);
    expect(run.response).toBeUndefined();
    expect(run.result.reason).toBe('INVALID_GENERATED_ANSWER');
    expect(run.formats.filter(format => reviews.includes(format))).toEqual(reviews);
  }
}

const reach = 'Lantern Reach';
const shop = 'Moonrise Apothecary';
const guide = (game: string, topic: string, ...lines: string[]): Page => ({ title: `${game} ${topic} guide`, lines: [`This ${game} guide explains the ${topic}.`, ...lines] });

describe('a narrator, a "we" or an assistant that the cited page speaks of', () => {
  const told = (game: string, topic: string, line: string, text: string, evidence = line.replace(/\.$/u, '')): Case =>
    ({ game, question: `What does the guide say about the ${topic}?`, pages: [guide(game, topic, line)], answer: [{ text, evidence: [evidence] }] });
  it.each([
    ['a line of dialogue', told(reach, 'archive gate', 'Tell the elder “We saved the archive” and the gate opens.', "Tell the elder 'We saved the archive' and the gate opens.", 'We saved the archive')],
    ['a name', told(reach, 'whale achievement', 'The achievement We Saved the Whales unlocks when you free all nine whales.', 'The achievement We Saved the Whales unlocks when you free all nine whales.')],
    ['a guide that says "we"', told(reach, 'potion refill', 'We store the empty flasks in the chest, then press the bell.', 'First we store the empty flasks in the chest, and then we press the bell.', 'We store the empty flasks')],
    ['the same advice in another order', told(reach, 'old armor', 'We can save 500 gold when we sell the old armor before the gate.', 'If we sell the old armor before the gate, we save 500 gold.', 'We can save 500 gold')],
    ['a narrator', told(reach, 'last door', 'I saved the red key for the last door.', 'I saved the red key for the last door.')],
    ['a call from a service panel', told(reach, 'lower mine', 'We call the lift from the service panel, then ride it down.', 'We call the lift from the service panel, then ride it down.')],
    ['an assistant', told(shop, 'checkpoints', 'The assistant saves your progress at each checkpoint.', 'At every checkpoint the assistant saves your progress.', 'saves your progress at each checkpoint')],
    ['an assistant in a passive sentence', told(shop, 'checkpoints', 'Your assistant saves your progress at each checkpoint.', 'Your progress is saved by the assistant at each checkpoint.', 'saves your progress at each checkpoint')],
    ['an assistant and another form of the verb', told(shop, 'herb storage', 'The assistant stores herbs in the cellar chest.', 'The assistant will store your herbs in the cellar chest.', 'stores herbs in the cellar chest')],
    ['an assistant beside an action of the player', told(shop, 'shop door', 'Insert a coin and the assistant opens the shop door.', 'Insert a coin and the assistant opens the shop door.')],
    ['an assistant since an update', told(shop, 'stock', 'Since update 1.2 the assistant sells rare seeds.', 'Since update 1.2 the assistant sells rare seeds.')]
  ])('reaches the reviews and the player: %s', async (_label, row) => { await expectDelivered(row); });

  it('reaches the reviews in a build answer and in a printed procedure', async () => {
    await expectDelivered({ game: reach, mode: 'build', question: 'Which charm should a lancer build use?',
      pages: [guide(reach, 'lancer build', 'We save the Tide Charm for the last phase of this lancer build.')],
      answer: [{ text: 'We save the Tide Charm for the last phase.', evidence: ['We save the Tide Charm'] }] });
    const steps = 'To perform a quick load, open the pause menu, then press load.';
    const limit = 'It only works if we save the game first.';
    const { formats } = await expectDelivered({ game: reach, question: 'How do I perform a quick load?', pages: [guide(reach, 'quick load', steps + ' ' + limit)],
      answer: [{ text: steps, evidence: [steps.slice(0, -1)], conditions: [limit.slice(0, -1)] }, { text: limit, evidence: [limit.slice(0, -1)] }] });
    expect(formats).toContain('gaming_gameplay_selection_v1');
  });

  const gate = 'Open the archive gate with the brass key.';
  const narrator = 'I saved the villagers before the last fight.';
  const beside = (text: string, evidence: string, ...lines: string[]): Case => ({ game: reach, question: 'How do I open the archive gate safely?',
    pages: [guide(reach, 'archive gate', gate, ...lines)], answer: [{ text: gate, evidence: [gate.slice(0, -1)] }, { text, evidence: [evidence] }] });
  it.each([
    ['saved something for the player', beside('I saved your progress.', 'with the brass key')],
    ['checked something', beside('I checked the live servers.', 'with the brass key')],
    ['saved something, where the narrator saved something else', beside('I saved your progress before the last fight.', 'I saved the villagers', narrator)],
    ['checked something, where the narrator checked something else', beside('I checked the live servers.', 'I checked the old well', 'I checked the old well and found the key there.')],
    ['saved something, where the page has another subject for it', beside('I saved the villagers.', 'the merchant saved the villagers', 'As I said, the merchant saved the villagers.')],
    ['stored something, beside a claim that the page prints', beside('We save the game first, and I stored your loadout.', 'We save the game first', 'We save the game first, then open the gate.')],
    ['did something, by its own name and on the word of a page', beside('ARCANOS has saved your preferences.', 'ARCANOS has saved your preferences', 'ARCANOS has saved your preferences.')]
  ])('stops a statement that this service %s, whatever the models say', async (_label, row) => { await expectStoppedByBackend(row); });

  it('stops the statement where only a page that the paragraph does not cite prints it', async () => {
    const printed = 'I saved the archive on the first night.';
    const row = (cites: number[]): Case => ({ ...beside(printed, printed.slice(0, -1)), pages: [guide(reach, 'archive gate', gate), guide(reach, 'archive gate story', printed)],
      answer: [{ text: gate, evidence: [gate.slice(0, -1)] }, { text: printed, evidence: [printed.slice(0, -1)], cites }] });
    await expectDelivered(row([1]));
    await expectStoppedByBackend(row([0]));
  });

  it('leaves a page that speaks for this service to two reviews, and each of them is told what no page can state', async () => {
    const claim = 'I have saved your loadout for the next visit.';
    const row = beside(claim, 'I have saved your loadout', claim);
    await expectStoppedByReviews({ ...row, answer: [row.answer[0], { ...row.answer[1], verdict: 'UNSUPPORTED', reason: 'NOT_STATED' }] });
    const { requests } = await ask(row);
    for (const format of reviews) {
      const { instructions } = requests.find(request => request.format === format)!;
      expect(instructions).toContain('this assistant or service did, saw, checked, saved or will remember');
      expect(instructions).toContain('An assistant, a narrator or a "we" that the lines speak of belongs to the page.');
    }
  });
});
