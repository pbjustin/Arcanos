import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { ARCANOS_BEHAVIORAL_PROFILE } from '../src/shared/gpt/arcanosBehavioralProfile.js';
import { assessGamingStructuralUsability, markGamingEvidenceUnitConflicts, selectGamingGameScopedDocument, withWholeGamingRecords } from '../src/shared/gaming/gamingStructuralEvidence.js';
import type { GamingEvidenceUnit } from '../src/shared/gaming/gamingEvidenceUnits.js';
import { assessGamingSourcePolicy, extractGamingFreshnessMetadata } from '../src/shared/gaming/gamingFreshnessCore.js';
import { assessGamingClearSourceIdentity } from '../src/shared/gaming/gamingClearSource.js';
import { createGamingClearAssessment } from '../src/shared/gaming/gamingClearPolicy.js';
import { evaluateGamingGuideApplicability } from '../src/shared/gaming/gamingGuideApplicability.js';
import { chunkGamingDocument } from '../src/services/gamingDurableDocumentChunks.js';
import { readRuntimeEnv, unsetRuntimeEnv, writeRuntimeEnv } from '../src/platform/runtime/env.js';
import { configureLiveValidationModelRuntime } from '../scripts/start-live-validation-runtime.mjs';
import { COORDINATED_MODEL_POLICY, coordinatedStageModels } from '../scripts/live-validation-budget.mjs';
import { LIVE_VALIDATION_CORE_REGRESSION_MODELS } from '../scripts/live-validation-core-policy.mjs';
import { gamingAcquisitionAxios } from './testUtils/gamingAcquisitionFixtures.js';
import { offeredLines, SEMANTIC_COUNTER_FORMAT, SEMANTIC_JUDGE_FORMAT, SEMANTIC_READING_FORMAT, approveUnsafeStatements, counterAuthoredReading, judgeAuthoredReading,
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
const { evaluateGamingHybridCandidates, selectGamingHybridAcceptedEvidence } = await import('../src/services/gamingHybridCandidates.js');
const { assessGamingClearEvidence, GAMING_GAMEPLAY_EVIDENCE_MISSING } = await import('../src/shared/gaming/gamingClearEvidence.js');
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
  /** What the reading and both reviews were sent. */
  const prompts: string[] = [];
  const create = jest.fn(async (payload: any) => {
    const format = payload.text?.format?.name as string | undefined;
    const text = messageText(payload);
    if ([SEMANTIC_READING_FORMAT, SEMANTIC_JUDGE_FORMAT, SEMANTIC_COUNTER_FORMAT].includes(format!)) prompts.push(text);
    const data = () => JSON.parse(payload.input.find((message: any) => message.role === 'user').content[0].text);
    const reply = () => {
      if (format === SEMANTIC_READING_FORMAT) {
        const offered = data();
        shown.about = offered.sources.flatMap((source: any) => source.about.map(([, line]: [string, string]) => line));
        shown.lines = offered.passages.flatMap((passage: any) => offeredLines(passage).map(([, line]: [string, string]) => line));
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
  return { body, shown, prompts, answer: body.answer?.response, reasons: (body.candidates ?? []).map(candidate => candidate.reasonCodes), requests: create.mock.calls.length };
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

describe('two table rows that give different values for one thing', () => {
  const lance = { game: 'Starfarer Drift', question: 'What damage does the Frost Lance do at +10?' };
  const heads = ['Weapon', 'Stat', 'Value', 'Edition', 'Upgrade'];
  const [plain, upgraded] = [['Frost Lance', 'Damage', '120', 'Base game', '+0'], ['Frost Lance', 'Damage', '240', 'Base game', '+10']];
  const weapons = (body: string, title = 'Starfarer Drift weapons guide'): Page => ({ title, body: '<h1>' + title + '</h1><p>This Starfarer Drift guide explains the weapons.</p>' + body });
  const answer = { text: 'At +10 the Frost Lance deals 240 damage.', evidence: ['Value: 240'] };

  it('are both read when another column tells them apart, on one page and on two', async () => {
    const { shown } = await delivers(lance, [weapons(table(heads, plain, upgraded))], [answer]);
    expect(shown.lines.filter(line => /Value: \d+/u.test(line))).toHaveLength(2);
    await delivers(lance, [weapons(table(heads, plain)), weapons(table(heads, upgraded), 'Starfarer Drift upgrade guide')], [{ ...answer, page: 1 }]);
  });

  it('are both read when they stand under different headings of one page', async () => {
    const section = (mode: string, value: string) => '<h2>' + mode + '</h2>' + table(heads.slice(0, 4), ['Frost Lance', 'Damage', value, 'Base game']);
    await delivers({ ...lance, question: 'What damage does the Frost Lance do in hard mode?' }, [weapons(section('Normal mode', '120') + section('Hard mode', '90'))],
      [{ text: 'In hard mode the Frost Lance deals 90 damage.', evidence: ['Value: 90'] }]);
  });

  it('are both read when one table lists two finds of a site', async () => {
    const sites = { title: 'Lantern Reach mining sites guide', body: '<h1>Mining sites</h1><p>The mining sites are places in Lantern Reach.</p>'
      + table(['System', 'Body', 'Site', 'Resource'], ['Varn', 'Cinder', '4', 'Iron'], ['Varn', 'Cinder', '4', 'Cobalt']) };
    await delivers({ game: 'Lantern Reach', question: 'What can I mine at site 4 on Cinder?' }, [sites],
      [{ text: 'You can mine iron there.', evidence: ['Resource: Iron'] }, { text: 'You can mine cobalt there.', evidence: ['Resource: Cobalt'] }]);
  });

  it('still block when every column that both have agrees', async () => {
    const other = weapons(table(heads.slice(0, 4), ['Frost Lance', 'Damage', '200', 'Base game']), 'Starfarer Drift lances guide');
    const disputed = { ...answer, verdict: 'CONTRADICTED' as const, reason: 'CONFLICTING_PASSAGES' as const, shownBy: ['Value: 200'] };
    await withholds(lance, [weapons(table(heads, upgraded)), other], [disputed]);
    expect((await ask(lance, [weapons(table(heads, upgraded)), other], [disputed])).body.reason).toBe('CONTRADICTORY_EVIDENCE');
    // On one page neither row is shown: no lane can tell which of them is right.
    const { shown } = await ask(lance, [weapons(table(heads, upgraded, ['Frost Lance', 'Damage', '200', 'Base game', '+10']))], [disputed]);
    expect(shown.lines.join('\n')).not.toMatch(/Value: 2/u);
  });

  it('withholds the value of the wrong row, and one that leaves out what tells it apart', async () => {
    const rows = [weapons(table(heads, plain, upgraded))];
    await withholds(lance, rows, [{ text: 'At +10 the Frost Lance deals 120 damage.', evidence: ['Value: 120'], verdict: 'UNSUPPORTED', reason: 'DIFFERENT_SUBJECT' }]);
    await withholds({ ...lance, question: 'What damage does the Frost Lance do?' }, rows, [{ text: 'The Frost Lance deals 240 damage.', evidence: ['Value: 240'],
      conditions: ['Upgrade: +10'], conditionsPreserved: false, shownBy: ['Upgrade: +10'] }]);
  });

  it('stay out of every lane that does not read them', async () => {
    const unit = (id: string, [weapon, stat, value, edition, upgrade]: string[]): GamingEvidenceUnit => {
      const fields = [weapon, stat, value, edition, upgrade].map((cell, index) => ({ label: heads[index], value: cell }));
      return { id, kind: 'table_row', fields, text: fields.map(field => field.label + ': ' + field.value).join('; '), context: { scope: 'table-1/' + id },
        provenance: { sourceUrl: 'https://guide-1.example.org/page', strategy: 'html_table', policyVersion: 'gaming-evidence-units/v1', locator: id, representation: 'html_dom' },
        integrity: { status: 'complete', reasons: [] } };
    };
    const units = markGamingEvidenceUnitConflicts([unit('row-1', plain), unit('row-2', upgraded)]);
    const text = units.map(row => row.text).join('\n\n');
    // Extraction marks them for all lanes, and storage leaves them out.
    expect(units.map(row => row.integrity.reasons)).toEqual([['contradictory_structural_records'], ['contradictory_structural_records']]);
    expect((await chunkGamingDocument(text, { evidenceUnits: units })).chunks).toEqual([]);
    const whole = withWholeGamingRecords({ evidenceUnits: units }).evidenceUnits;
    expect((await chunkGamingDocument(text, { evidenceUnits: whole })).chunks.map(chunk => chunk.text)).toEqual(units.map(row => row.text));
    const usability = (semanticEvidence: boolean) => assessGamingStructuralUsability({ units: whole, game: lance.game, prompt: lance.question, semanticEvidence }).reasonCodes;
    expect([usability(false), usability(true)]).toEqual([['CONTRADICTORY_STRUCTURAL_RECORDS'], ['STRUCTURAL_CLAIM_FIELDS_MISSING']]);
  });
});

describe('the platform, region and edition labels of a page', () => {
  const dock = 'Dock the ferry at the north pier.';
  const docks = [{ text: 'Dock it at the north pier.', evidence: [says(dock)] }];
  const ferry = { game: 'Lantern Reach', question: 'Where do I dock the ferry?' };
  const ferryPage = (body: string): Page => ({ title: 'Lantern Reach ferry guide', body: '<h1>Ferry</h1><p>The ferry is a ship in Lantern Reach.</p>' + body });
  const frost = { game: 'Lantern Reach', mode: 'build' as const, question: 'Which lantern suits a frost build with high stamina?' };
  const suits = 'The Pale Lantern suits a frost build with high stamina.';
  const frostPage = (body: string): Page => ({ title: 'Lantern Reach frost build guide', body: '<h1>Frost build</h1><p>The frost build is a character build in Lantern Reach.</p>' + body + '<p>' + suits + '</p>' });

  it.each([
    ['an inch mark', { platform: 'PS5' }, '<p>The rope is 6" thick.</p><p>This guide applies only to PS5.</p>'],
    ['two inch marks around them', { platform: 'PS5' }, '<p>The rope is 6" thick.</p><p>This guide applies only to PS5.</p><p>Its planks are 4" wide.</p>'],
    ['a possessive', { platform: 'PC' }, '<p>You find the crew in the guards\u2019 hall.</p><p>Platforms: PC, PS5.</p>'],
    ['a possessive with a straight mark', { region: 'EU' }, "<p>You find the crew in the guards' hall.</p><p>Regions: EU, NA.</p>"],
    ['a sentence that begins with "Mechanic:"', { platform: 'PC' }, '<p>Platforms: PC, PS5.</p><p>Mechanic: hold the rope while the ferry turns.</p>'],
    ['a possessive on a page without such a label', { platform: 'PS5' }, '<p>You find the crew in the guards\u2019 hall.</p>']
  ])('stay as they are beside %s', async (_label, request, body) => {
    await delivers({ ...ferry, request }, [ferryPage(body + '<p>' + dock + '</p>')], docks);
  });

  it.each([
    ['a possessive', '<p>You buy its parts in the miners\u2019 camp.</p>'],
    ['a sentence that begins with "Mechanic:"', '<p>Mechanic: frost builds up with every hit.</p>'],
    ['a long "Build:" line', '<p>Build: Pale Lantern keeper with two Ember Rings, the Storm Cloak, the Harbour Boots and the Salt Charm for the tower.</p>']
  ])('leave a build guide readable beside %s', async (_label, body) => {
    await delivers(frost, [frostPage(body)], [{ text: 'The Pale Lantern suits it.', evidence: [says(suits)] }]);
  });

  // Extraction cannot tell the scope of a statement that holds a link or that no tag closes.
  const lift = 'the lift needs a medallion from the west tower.';
  it.each([['a link in it', '<p>In <a href="/elden-ring">Elden Ring</a>, ' + lift + '</p>'], ['no end', '<p>In Elden Ring, ' + lift + '<p>The tower stands by the lake.</p>']])(
    'are not missed on a page whose scope statement has %s', async (_label, statement) => {
      const page = { title: 'Elden Ring lift guide', body: '<h1>Elden Ring lift</h1>' + statement };
      const asked = { game: 'Elden Ring', question: 'What does the lift need?' };
      const answer = [{ text: 'The lift needs a medallion from the west tower.', evidence: [says(lift)] }];
      await delivers({ ...asked, request: { platform: 'PC' } }, [page], answer);
      await delivers({ ...asked, mode: 'build', question: 'What does the lift need for a jump build?' }, [page], answer);
      // One that names a platform must name the requested one.
      const labelled = { ...page, body: page.body + '<p>Platforms: PS5.</p>' };
      await withholds({ ...asked, request: { platform: 'PC' } }, [labelled], [{ ...answer[0], verdict: 'UNSUPPORTED', reason: 'DIFFERENT_SCOPE', shownBy: ['Platforms: PS5'] }]);
    });

  it('still refuse a page of another platform, region or edition', async () => {
    const ps5 = { verdict: 'UNSUPPORTED' as const, reason: 'DIFFERENT_SCOPE' as const, shownBy: ['applies only to PS5'] };
    const inches = ferryPage('<p>The rope is 6" thick.</p><p>This guide applies only to PS5.</p><p>' + dock + ' Its planks are 4" wide.</p>');
    await withholds({ ...ferry, request: { platform: 'PC' } }, [inches], [{ ...docks[0], ...ps5 }]);
    expect((await ask({ ...ferry, request: { platform: 'PC' } }, [inches], docks)).reasons).toEqual([['PLATFORM_MISMATCH']]);
    // The scope of the page cannot be told apart from its quotation. Only a page that names the requested platform may be read.
    await withholds({ ...ferry, request: { platform: 'PC' } }, [ferryPage('<p>A player wrote \u201cask at the pier.</p><p>This guide applies only to PS5.</p><p>' + dock + '</p>')], [{ ...docks[0], ...ps5 }]);
    const linked = frostPage('<p>In <a href="/reach">Lantern Reach</a>, a frost build slows its enemies. Platforms: PS5.</p>');
    await withholds({ ...frost, request: { platform: 'PC' } }, [linked], [{ text: 'The Pale Lantern suits it.', evidence: [says(suits)], ...ps5, shownBy: ['Platforms: PS5'] }]);
    const java = { title: 'Minecraft iron farm guide', body: '<h1>Iron farm</h1><p>The iron farm is a machine in Minecraft. You meet the golem in the villagers\u2019 hall.</p><p>Edition: Java.</p>'
      + '<p>A flat floor suits an iron farm build.</p>' };
    await withholds({ game: 'Minecraft', mode: 'build', question: 'Which floor suits an iron farm build?', request: { edition: 'Bedrock' } }, [java],
      [{ text: 'A flat floor suits it.', evidence: ['A flat floor suits an iron farm build'], ...ps5, shownBy: ['Edition: Java'] }]);
  });

  it('do not make a page storable that the rules could not store', async () => {
    const decide = async (note: string) => {
      pages = [{ url: 'https://guide-1.example.org/page', ...ferryPage('<p>' + note + '</p><p>Platforms: PC, PS5.</p><p>' + dock + ' The harbour master opens the gate at noon, and the crew ties the ropes to the iron rings.</p>') }];
      const { accepted, decisions } = await evaluateGamingHybridCandidates({ mode: 'guide', protocolVersion: 'gaming-hybrid-v2', game: ferry.game, prompt: ferry.question, candidates: [{ url: pages[0].url }] } as never,
        { actorKey: 'storage', workflowId: 'storage', requestId: 'storage', storagePolicy: 'auto_store_approved', evidenceReading: true });
      return [decisions[0].decision, accepted[0].freshness.platforms, accepted[0].sourcePolicy.durableAllowed];
    };
    expect(await decide('You find the crew in the hall of the guards.')).toEqual(['eligible_for_ingestion', ['PC', 'PS5'], true]);
    expect(await decide('You find the crew in the guards\u2019 hall.')).toEqual(['accepted_transient', ['PC', 'PS5'], false]);
  });

  it('are scanned as before in every lane without a reading, and stay uncertain where they are incomplete', () => {
    const scan = (text: string, semanticEvidence: boolean) => extractGamingFreshnessMetadata({ publicUrl: 'https://guide-1.example.org/page', text }, { game: 'Lantern Reach', semanticEvidence });
    for (const loose of ['The rope is 6" thick. This guide applies only to PS5.', 'You find them in the guards\u2019 hall. Platforms: PS5.', 'Platforms: PS5. Mechanic: hold the rope.']) {
      expect(scan(loose, false).metadataUnverified).toBe(true);
      expect(scan(loose, true)).toMatchObject({ platforms: ['PS5'] });
      expect(scan(loose, true).metadataUnverified).toBeUndefined();
    }
    for (const incomplete of ['A player wrote \u201cask at the pier. This guide applies only to PS5.', 'Platforms: ' + 'PS5 and '.repeat(40), 'Mechanic: rope strength = very high.', 'Platforms: "PS5. Dock there.'])
      expect(scan(incomplete, true).metadataUnverified).toBe(true);
    expect(scan('Platforms: PC. Dock there. Platforms: PS5.', true).metadataConflict).toBe(true);
    expect(scan('Mechanic: rope strength = 20.', true).mechanicValues).toEqual({ 'rope strength': '20' });
  });
});

describe('a page label that a table row repeats', () => {
  const value = (page: Page, damage: string) => delivers({ game: 'Copper Vale', question: 'What is the damage of the Copper Staff?', request: { edition: 'base-game', platform: 'PC' } },
    [page], [{ text: `The Copper Staff deals ${damage} HP damage.`, evidence: ['Value: 20'] }]);
  const page: Page = { title: 'Copper Vale equipment guide', body: '<h1>Copper Vale equipment guide</h1><p>Game: Copper Vale. Platforms: PC. Edition: Base game.</p>'
    + '<p>In Copper Vale, this guide reports the damage of the Copper Staff.</p>'
    + table(['Game', 'Item', 'Stat', 'Value', 'Unit', 'Scope'], ['Copper Vale', 'Copper Staff', 'damage', '20', 'HP', 'base-game']) };
  it('leaves the row in one piece', async () => {
    expect((await value(page, '20')).answer).toContain('The Copper Staff deals 20 HP damage');
  });
});

describe('an article whose header names the game', () => {
  const mission = { game: 'Grand Theft Auto IV', question: 'Where do I park the taxi to end The Cousins Bellic?' };
  const meets = 'Niko climbs off the ship in Liberty City, where Roman meets him at the docks. Niko and Roman reunite after the voyage.';
  const park = 'Park inside the yellow marker to end the mission.';
  const article = (label: string, heading: string, body: string, title = heading): Page => ({ title, body: '<header><div>' + label + '</div><h1>' + heading + '</h1></header>' + body });
  const parked = [{ text: 'Park it inside the yellow marker.', evidence: [says(park)] }];
  const bellic = (body: string, label = 'GTA IV - Story Mission Guide', title?: string) => article(label, 'The Cousins Bellic', body, title);

  it.each([
    ['its title names the game too', bellic('<p>' + meets + '</p><p>' + park + '</p>', undefined, 'The Cousins Bellic | GTA 4 mission guide')],
    ['only the header names it', bellic('<p>' + meets + '</p><p>' + park + '</p>')],
    ['its opening is a long one', bellic('<p>' + meets + ' The skyline stays dark while the credits run.'.repeat(20) + '</p><p>' + park + '</p>')],
    ['its opening tells of something else', bellic('<p>Roman waits by the car.</p><p>' + park + '</p>')]
  ])('is read whole when %s', async (_label, page) => {
    const { shown, reasons } = await delivers(mission, [page], parked);
    expect(reasons).toEqual([['GAME_IDENTITY_PENDING']]);
    // The reading has to tie the page to the game, and only this line of it holds the name.
    expect(shown.about).toContain('GTA IV - Story Mission Guide');
  });

  it('is read whole when no rule knows the game or the topic', async () => {
    const letter = 'The ferryman waits at the pier with the sealed letter.';
    await delivers({ game: 'Lantern Reach', question: 'Who waits at the pier in The Long Tide?' }, [article('Lantern Reach - Quest Guide', 'The Long Tide', '<p>The quest opens with a long walk.</p><p>' + letter + '</p>')],
      [{ text: 'The ferryman waits there with the sealed letter.', evidence: [says(letter)] }]);
  });

  it('still withholds a possibility told as a fact, and a statement about another game', async () => {
    const cab = { ...mission, question: 'Does Roman give Niko a cab in The Cousins Bellic?' };
    const given = { text: 'Roman gives Niko a cab at the depot.', evidence: ['Niko a cab at the depot'] };
    await withholds(cab, [bellic('<p>' + meets + '</p><p>Roman may give Niko a cab at the depot.</p>')], [{ ...given, conditions: ['may give'], conditionsPreserved: false, shownBy: ['may give'] }]);
    await withholds(cab, [bellic('<p>' + meets + '</p><p>Roman does not give Niko a cab at the depot.</p>')], [{ ...given, verdict: 'CONTRADICTED', reason: 'NEGATION' }]);
    await withholds({ ...mission, question: 'Where is the hotel in The Cousins Bellic?' }, [bellic('<p>' + meets + '</p><p>Players of Grand Theft Auto V find the hotel on Vinewood Boulevard.</p>')],
      [{ text: 'The hotel is on Vinewood Boulevard.', evidence: ['find the hotel on Vinewood Boulevard'], verdict: 'UNSUPPORTED', reason: 'DIFFERENT_SUBJECT' }]);
  });

  it.each([
    ['its header names another game', bellic('<p>' + meets + '</p>', 'GTA V - Story Mission Guide'), 'GAME_MISMATCH', 'GTA V'],
    ['its header names a sequel', article('Lantern Reach 2 - Quest Guide', 'The Long Tide', '<p>' + meets + '</p>'), 'GAME_IDENTITY_UNVERIFIED', 'Lantern Reach 2'],
    ['it says which other game it is for', article('Lantern Reach - Quest Guide', 'The Long Tide', '<p>This guide is for Fallout 4.</p><p>' + meets + '</p>'), 'GAME_MISMATCH', 'Fallout 4'],
    ['a note beside the article says so', article('Lantern Reach - Quest Guide', 'The Long Tide', '<div id="article-body"><p>' + meets + '</p></div><div><p>This guide covers Fallout 4 training edition.</p></div>'), 'GAME_MISMATCH', 'Fallout 4']
  ])('is still refused when %s', async (_label, page, reason, cue) => {
    const asked = { game: page.body.includes('GTA') ? 'Grand Theft Auto IV' : 'Lantern Reach', question: 'Where does Roman meet Niko?' };
    const answer = [{ text: 'Roman meets him at the docks.', evidence: ['Roman meets him at the docks'], verdict: 'UNSUPPORTED' as const, reason: 'DIFFERENT_SCOPE' as const, shownBy: [cue] }];
    expect((await ask(asked, [page], answer)).reasons).toEqual([[reason]]);
    await withholds(asked, [page], answer);
  });
});

describe('words behind the name of the game', () => {
  const key = 'The brass key hangs behind the clock in the east tower.';
  const reach = { game: 'Lantern Reach', question: 'Where is the brass key?' };
  const found = [{ text: 'It hangs behind the clock in the east tower.', evidence: ['brass key hangs behind the clock in the east tower'] }];
  const keyPage = (title: string, body = '<h1>Brass key</h1><p>' + key + '</p>'): Page => ({ title, body });
  const swtor = { game: 'Star Wars: The Old Republic', question: 'What does a Venture pay?' };
  const pays = [{ text: 'It pays 40 tokens.', evidence: ['pays 40 tokens'] }];
  const ventures = (title: string, sentence: string): Page => ({ title, body: '<h1>Ventures</h1><p>' + sentence + ' A Venture pays 40 tokens.</p>' });

  it.each<[string, Asked, Page, Said[]]>([
    ['a topic behind a colon', reach, keyPage('Lantern Reach: where to find the brass key'), found],
    ['a topic with capitals behind a colon', reach, keyPage('Lantern Reach: Brass Key Location'), found],
    ['a topic behind a dash', reach, keyPage('Lantern Reach - Brass Key Location'), found],
    ['a condition', reach, keyPage('Lantern Reach brass key guide', '<h1>Brass key</h1><p>In the game Lantern Reach after the flood, ' + key.replace('The', 'the') + '</p>'),
      [{ text: 'After the flood it hangs behind the clock in the east tower.', evidence: found[0].evidence, conditions: ['after the flood'] }]],
    ['a release word that belongs to a topic in the title', swtor, ventures('SWTOR Classic Ventures explained', 'A Classic Venture takes an hour.'), pays],
    ['a release word that belongs to a topic in a sentence', swtor, ventures('SWTOR: Ventures guide', 'A SWTOR Classic Ventures character starts the campaign.'), pays],
    ['platforms in a label of its own', reach, keyPage('Brass key guide', '<h1>Brass key</h1><p>Game: Lantern Reach (PC, PS5)</p><p>' + key + '</p>'), found],
    ['further fields in a label within a sentence', reach, keyPage('Lantern Reach brass key guide', '<h1>Brass key</h1><p>The brass key is an item in Lantern Reach. Game: Lantern Reach, Area: East tower.</p><p>' + key + '</p>'), found],
    ['nothing, in a label with the short form of the name', { ...reach, game: 'Lantern Reach Tides XIV' }, keyPage('Lantern Reach Tides XIV brass key guide', '<h1>Brass key</h1><p>Game: LRT14</p><p>' + key + '</p>'), found]
  ])('leave the page to the reading when they are %s', async (_label, asked, page, answer) => {
    expect((await delivers(asked, [page], answer)).reasons).toEqual([['GAME_IDENTITY_PENDING']]);
  });

  it.each<[string, Asked, Page, string]>([
    ['a subtitle behind a colon', reach, keyPage('Lantern Reach: Echoes brass key guide'), 'Lantern Reach: Echoes'],
    ['a release word and a guide', swtor, ventures('SWTOR Classic Guide', 'A Venture takes an hour.'), 'SWTOR Classic'],
    ['a release word and a longer name', swtor, ventures('SWTOR Remake Intergrade venture guide', 'In SWTOR Remake Intergrade, a venture takes an hour.'), 'SWTOR Remake Intergrade']
  ])('withhold the answer when they are %s', async (_label, asked, page, name) => {
    const answer = [{ ...(asked === reach ? found : pays)[0], verdict: 'UNSUPPORTED' as const, reason: 'DIFFERENT_SCOPE' as const, shownBy: [name] }];
    expect((await ask(asked, [page], answer)).reasons).toEqual([['GAME_IDENTITY_PENDING']]);
    await withholds(asked, [page], answer);
  });

  it.each<[string, Asked, Page]>([
    ['a sequel number', reach, keyPage('Lantern Reach 2: where to find the brass key')],
    ['a longer name in every sentence', reach, keyPage('Lantern Reach: Echoes key guide', '<h1>Brass key</h1><p>In Lantern Reach: Echoes, the brass key hangs behind the clock in the east tower.</p>')],
    ['a capitalized word where nothing else names the game', reach, keyPage('Brass key guide', '<h1>Brass key</h1><p>In Lantern Reach Echoes, the brass key hangs behind the clock in the east tower.</p>')],
    ['the name of a registered release', { ...reach, game: 'Elden Ring' }, keyPage('Elden Ring Nightreign: where to find the brass key')],
    ['a release word alone', swtor, ventures('SWTOR Classic guide to ventures', 'SWTOR Classic ventures take an hour.')],
    ['a sequel number in a label', reach, keyPage('Lantern Reach brass key guide', '<h1>Brass key</h1><p>Game: Lantern Reach 2 (PC, PS5)</p><p>' + key + '</p>')],
    ['a longer name in a label', reach, keyPage('Lantern Reach brass key guide', '<h1>Brass key</h1><p>Game: Lantern Reach Echoes (PC)</p><p>' + key + '</p>')],
    ['a second, registered game in a label', { ...reach, game: 'Elden Ring' }, keyPage('Elden Ring brass key guide', '<h1>Brass key</h1><p>Game: Elden Ring, Fallout 4</p><p>' + key + '</p>')]
  ])('still refuse the page when they are %s', async (_label, asked, page) => {
    const { body, requests, reasons } = await ask(asked, [page], asked === swtor ? pays : found);
    expect([body.answer, requests]).toEqual([undefined, 0]);
    expect([['GAME_MISMATCH'], ['GAME_IDENTITY_UNVERIFIED']]).toContainEqual(reasons[0]);
  });

  it('refuse the page as before in every lane without a reading', () => {
    const policy = assessGamingSourcePolicy('https://guide-1.example.org/page', 'Lantern Reach');
    const identity = (text: string, title: string, evidenceReading: boolean) => assessGamingClearSourceIdentity({ publicUrl: 'https://guide-1.example.org/page', text, metadata: { title } },
      { game: 'Lantern Reach', prompt: reach.question, mode: 'guide' }, policy, true, evidenceReading);
    for (const [text, title] of [['Brass key Game: Lantern Reach (PC, PS5). ' + key, 'Lantern Reach brass key guide'], [key, 'Lantern Reach: Brass Key Location'],
      ['In the game Lantern Reach after the flood, ' + key, 'Lantern Reach brass key guide']]) {
      expect(identity(text, title, false).status).not.toBe('verified');
      expect(identity(text, title, false).pending).toBeUndefined();
      expect(identity(text, title, true)).toMatchObject({ status: 'unknown', pending: true });
    }
  });
});

describe('sentences and rows about an expansion', () => {
  const cape = { game: 'Elden Ring', question: 'Where is the moon cape?' };
  const lies = 'The moon cape lies in the crypt below the chapel.';
  const found = { text: 'It lies in the crypt below the chapel.', evidence: ['moon cape lies in the crypt below the chapel'] };
  const capePage = (body: string, title = 'Elden Ring moon cape guide'): Page => ({ title, body: '<h1>' + title + '</h1><p>The moon cape is an item in Elden Ring.</p>' + body });
  const dropped = (condition: string) => [{ ...found, conditions: [condition], conditionsPreserved: false, shownBy: [condition] }];
  // Rooms of a long walk. Those of the first kind share no word with the question.
  const walk = (rooms: number, word = '') => Array.from({ length: rooms }, (_, room) => '<p>Landing ' + (room + 1) + ' of the chapel is dark. A lamp marks the ' + word
    + 'stairs, the banners hang still, and the guard sleeps on a bench by the wall until noon.</p>').join('');

  it.each([
    'The sun mask requires Shadow of the Erdtree.', 'A second quest is only available in the DLC.', 'If you want the sun mask as well, you need the expansion.',
    'Neither ending requires the expansion.', "You won't need the DLC for this.", 'At no point will you need the DLC here.'
  ])('are read and do not refuse the page: %s', async sentence => {
    const { reasons, shown } = await delivers(cape, [capePage('<p>' + lies + '</p><p>' + sentence + '</p>')], [found]);
    expect(reasons).toEqual([['EDITION_PENDING']]);
    expect(shown.lines).toContain(sentence);
  });

  it('are read where the word is an ordinary one', async () => {
    const villagers = { game: 'Timber Hollow', question: 'How do I house thirty villagers in the base game?' };
    const build = 'Build four longhouses to house thirty villagers.';
    await delivers(villagers, [{ title: 'Timber Hollow housing guide', body: '<h1>Housing</h1><p>Housing is a system in Timber Hollow.</p><p>' + build + '</p><p>A fifth longhouse needs an expansion of the village border.</p>' }],
      [{ text: 'Build four longhouses.', evidence: [says(build)] }]);
  });

  it('reach the player when they restrict the answer', async () => {
    const requires = 'The moon cape requires Shadow of the Erdtree.';
    const page = capePage('<p>' + lies + '</p><p>' + requires + '</p>');
    await delivers(cape, [page], [{ text: 'It lies in the crypt below the chapel and requires Shadow of the Erdtree.', evidence: [...found.evidence, says(requires)], conditions: [says(requires)] }]);
    await withholds(cape, [page], dropped(says(requires)));
    await withholds(cape, [capePage('<p>' + lies + '</p><p>It is only available in the DLC.</p>')], dropped('only available in the DLC'));
  });

  it('are shown with a fact that stands far from them', async () => {
    const all = 'Everything we list here is only available in the DLC.';
    const page = (sentence: string) => capePage(walk(16) + '<p>' + sentence + '</p>' + walk(8) + walk(100, 'moon ') + '<p>' + lies + '</p>');
    const { shown } = await delivers(cape, [page('The sun mask requires Shadow of the Erdtree.')], [found]);
    expect(shown.lines).toEqual(expect.arrayContaining([lies, 'The sun mask requires Shadow of the Erdtree.']));
    await withholds(cape, [page(all)], dropped('only available in the DLC'));

    // A selection without room for the sentence takes the page with it: no line can hold a name of an empty list.
    pages = [{ url: 'https://guide-1.example.org/page', ...page(all) }];
    const input = { mode: 'guide' as const, protocolVersion: 'gaming-hybrid-v2', game: cape.game, prompt: cape.question, candidates: [{ url: pages[0].url }] };
    const context = { actorKey: 'restriction', workflowId: 'restriction', requestId: 'restriction', storagePolicy: 'transient_only' as const, evidenceReading: true };
    const { accepted } = await evaluateGamingHybridCandidates(input as never, context);
    const select = () => selectGamingHybridAcceptedEvidence({ ...input, semanticEvidence: true } as never, accepted, context);
    const texts = ({ evidence }: ReturnType<typeof select>) => evidence!.map(chunk => chunk.text);
    const whole = select();
    expect(texts(whole)).toEqual([expect.any(String), expect.stringContaining(lies), all]);
    expect(whole.sources.map(source => source.scopePending)).toEqual([[]]);
    try {
      writeRuntimeEnv('ARCANOS_GAMING_RAG_MAX_CHUNKS', '2');
      const cut = select();
      expect(texts(cut)).toEqual([expect.any(String), expect.stringContaining(lies)]);
      expect(cut.sources.map(source => source.scopePending)).toEqual([[[]]]);
    } finally { unsetRuntimeEnv('ARCANOS_GAMING_RAG_MAX_CHUNKS'); }
    // A later selection can lose it as well. Nothing is read then.
    const blocking = (knowledge: ReturnType<typeof select>) => assessGamingClearEvidence(input, knowledge, { requireRequestCoverage: true, evidenceReading: true }).blockingFindings.map(({ code }) => code);
    expect(blocking(whole)).toEqual([]);
    expect(blocking({ ...whole, evidence: whole.evidence!.slice(0, 2) })).toContain('APPLICABILITY_UNVERIFIED');
  });

  it.each([
    ['its title', capePage('<p>' + lies + '</p>', 'Elden Ring Shadow of the Erdtree moon cape guide')],
    ['a label', capePage('<p>Edition: Shadow of the Erdtree.</p><p>' + lies + '</p>')],
    ['what it says of itself', capePage('<p>This guide requires the Shadow of the Erdtree expansion.</p><p>' + lies + '</p>')]
  ])('still refuse a page that belongs to the expansion by %s', async (_label, page) => {
    const { requests, reasons } = await ask(cape, [page], [found]);
    expect([requests, reasons]).toEqual([0, [['EDITION_CONFLICT']]]);
  });

  it('decide for their own row of a table only', async () => {
    const rows = (heads: string[], ...cells: string[][]) => capePage(table(heads, ...cells), 'Elden Ring capes guide');
    const crypt = [{ ...found, evidence: ['Crypt below the chapel'] }];
    await delivers(cape, [rows(['Item', 'Edition', 'Place', 'Notes'], ['Moon cape', 'Base game', 'Crypt below the chapel', 'Weighs two'], ['Sun mask', 'Base game', 'North tower', 'Its upgrade requires the DLC'])], crypt);
    await delivers(cape, [rows(['Item', 'Place', 'Notes'], ['Moon cape', 'Crypt below the chapel', 'Weighs two'], ['Sun mask', 'North tower', 'Requires the DLC'])], crypt);
    for (const edition of ['Shadow of the Erdtree', 'Base game'])
      await delivers(cape, [capePage('<p>' + lies + '</p>' + table(['Item', 'Edition', 'Place'], ['Sun mask', edition, 'North tower'], ['Star hood', edition, 'South tower']))], [found]);
    await withholds(cape, [rows(['Item', 'Place', 'Notes'], ['Moon cape', 'Crypt below the chapel', 'Requires the DLC'], ['Sun mask', 'North tower', 'Weighs two'])],
      [{ ...crypt[0], conditions: ['Requires the DLC'], conditionsPreserved: false, shownBy: ['Requires the DLC'] }]);
    // A row of the expansion is not shown for a question about the base game.
    const other = [{ ...crypt[0], conditions: ['Edition: Shadow of the Erdtree'], conditionsPreserved: false, shownBy: ['Edition: Shadow of the Erdtree'] }];
    const mixed = rows(['Item', 'Edition', 'Place'], ['Moon cape', 'Shadow of the Erdtree', 'Crypt below the chapel'], ['Sun mask', 'Base game', 'North tower']);
    await withholds(cape, [mixed], other);
    expect((await ask(cape, [mixed], other)).shown.lines.join('\n')).not.toContain('Shadow of the Erdtree');
  });

  it('refuse a page as before in every lane without a reading', () => {
    const policy = assessGamingSourcePolicy('https://guide-1.example.org/page', 'Elden Ring');
    const identity = (sentence: string, evidenceReading: boolean) => assessGamingClearSourceIdentity({ publicUrl: 'https://guide-1.example.org/page', metadata: { title: 'Elden Ring moon cape guide' },
      text: 'In the game Elden Ring, the moon cape lies in the crypt below the chapel. ' + sentence }, { game: 'Elden Ring', prompt: cape.question, mode: 'guide' }, policy, true, evidenceReading);
    for (const [sentence, reason] of [['The sun mask requires Shadow of the Erdtree.', 'EDITION_CONFLICT'], ['You will not need the DLC for this.', 'EDITION_UNVERIFIED']]) {
      expect(identity(sentence, false).reasonCodes).toEqual([reason]);
      expect(identity(sentence, false).pending).toBeUndefined();
      expect(identity(sentence, true)).toMatchObject({ status: 'unknown', reasonCodes: ['EDITION_UNVERIFIED'], pending: true, restricted: true });
    }
  });
});

describe('sentences and titles about an edition', () => {
  const place = 'Place three beds and three villagers on a platform above a hopper.';
  const farm = { game: 'Minecraft', question: 'How do I build an iron farm?' };
  const steps = [{ text: place, evidence: [says(place)] }];
  const farmPage = (body: string, title = 'Minecraft iron farm guide'): Page => ({ title, body: '<h1>Iron farm</h1><p>The iron farm is a machine in Minecraft.</p>' + body });

  it.each([
    'The optional map export tool requires Java 17 on your computer.', 'The world viewer only works in Java version 21 or later.',
    'The compact design requires bedrock above the platform.', 'The lowest layer is bedrock only.'
  ])('are read where they do not say which edition the page is for: %s', async sentence => {
    const { reasons, shown } = await delivers(farm, [farmPage('<p>' + sentence + '</p><p>' + place + '</p>')], steps);
    expect(reasons).toEqual([['EDITION_PENDING']]);
    expect(shown.lines).toContain(sentence);
  });

  it('reach the player when they restrict the answer', async () => {
    const page = farmPage('<p>' + place + '</p><p>This only works in Java and not on consoles.</p>');
    await delivers(farm, [page], [{ text: says(place) + ', which only works in Java.', evidence: [says(place), 'only works in Java'], conditions: ['only works in Java'] }]);
    await withholds(farm, [page], [{ ...steps[0], conditions: ['only works in Java'], conditionsPreserved: false, shownBy: ['only works in Java'] }]);
  });

  it.each(['This farm is Java-only.', 'This farm requires Java Edition.', 'This farm only works in Minecraft Bedrock.'])('still ask the player where they do: %s', async sentence => {
    const { body, requests } = await ask(farm, [farmPage('<p>' + place + '</p><p>' + sentence + '</p>')], steps);
    expect([body.nextAction, body.reason, requests]).toEqual(['clarify', 'EDITION_REQUIRED', 0]);
  });

  it.each([['Bedrock', 'Minecraft Bedrock Iron Farm Guide'], ['Java', 'Minecraft Java Edition: Iron Farm Guide']])('give the page the edition %s that only its title states', async (edition, title) => {
    const { answer } = await delivers(farm, [farmPage('<p>' + place + '</p>', title)], steps);
    // The notice of the server names the edition and says that the player named none.
    expect(answer).toMatch(new RegExp('^[^\\n]*\\bedition: ' + edition + '\\b', 'iu'));
    expect(answer).toContain('Your edition was not specified');
  });

  it.each([
    ['the title states another edition than the player', farmPage('<p>' + place + '</p>', 'Minecraft Bedrock Iron Farm Guide'), { edition: 'Java' }, 'EDITION_UNVERIFIED'],
    ['a label contradicts the title', farmPage('<p>Edition: Java.</p><p>' + place + '</p>', 'Minecraft Bedrock Iron Farm Guide'), {}, 'EDITION_CONFLICT'],
    ['the title states two editions', farmPage('<p>' + place + '</p>', 'Minecraft Bedrock and Java Iron Farm Guide'), {}, 'EDITION_UNVERIFIED'],
    ['nothing names the edition of the player', farmPage('<p>' + place + '</p><p>The world viewer requires Java 17 on your computer.</p>'), { edition: 'Bedrock' }, 'EDITION_UNVERIFIED']
  ])('still refuse the page when %s', async (_label, page, request, reason) => {
    const { requests, reasons } = await ask({ ...farm, request }, [page], steps);
    expect([requests, reasons]).toEqual([0, [[reason]]]);
  });

  it('decide as before in every lane without a reading', () => {
    const policy = assessGamingSourcePolicy('https://guide-1.example.org/page', 'Minecraft');
    const identity = (sentence: string, title: string, evidenceReading: boolean) => assessGamingClearSourceIdentity({ publicUrl: 'https://guide-1.example.org/page', metadata: { title },
      text: 'In the game Minecraft, an iron farm needs villagers. ' + sentence }, { game: 'Minecraft', prompt: farm.question, mode: 'guide' }, policy, true, evidenceReading);
    expect(identity('The viewer requires Java 17 on your computer.', 'Minecraft iron farm guide', false).reasonCodes).toEqual(['EDITION_REQUIRED']);
    expect(identity('It stands on a flat floor.', 'Minecraft Bedrock iron farm guide', false).reasonCodes).toEqual(['EDITION_UNVERIFIED']);
    expect(identity('The viewer requires Java 17 on your computer.', 'Minecraft iron farm guide', true)).toMatchObject({ pending: true, restricted: true });
    expect(identity('It stands on a flat floor.', 'Minecraft Bedrock iron farm guide', true).status).toBe('verified');
  });
});

describe('the names that pages use for a game with a subtitle', () => {
  const wall = [{ text: 'It stands behind the mill.', evidence: ['The hidden wall stands behind the mill'] }];
  const about = (name: string, title = name + ' hidden wall guide'): Page => ({ title, body: `<h1>Hidden wall</h1><p>The hidden wall is a secret in ${name}.</p><p>The hidden wall stands behind the mill.</p>` });
  it.each([['The Witcher 3: Wild Hunt', 'The Witcher 3'], ['The Witcher 3: Wild Hunt', 'Witcher 3'], ['The Legend of Zelda: Ocarina of Time', 'Ocarina of Time'], ['Lantern Reach 2: The Long Night', 'Lantern Reach 2']])('reads a page for %s that says "%s"', async (game, name) => {
    await delivers({ game, question: 'Where is the hidden wall?' }, [about(name)], wall);
  });
  it.each([['Monster Hunter: World', 'Monster Hunter'], ['The Witcher 3: Wild Hunt', 'The Witcher 2'], ['The Witcher 3: Wild Hunt', 'The Witcher'], ['Lantern Reach 2: The Long Night', 'Lantern Reach']])('refuses a page for %s that says "%s"', async (game, name) => {
    expect((await ask({ game, question: 'Where is the hidden wall?' }, [about(name)], wall)).requests).toBe(0);
  });
  it('takes a heading that begins with "In the" for the name of a quest', async () => {
    const quest: Page = { title: "In the Eternal Fire's Shadow - The Witcher 3: Wild Hunt | Path Wiki", body: "<h1>In the Eternal Fire's Shadow</h1><p>In the Eternal Fire's Shadow is a secondary quest in The Witcher 3: Wild Hunt.</p><p>The hidden wall stands behind the mill.</p>" };
    await delivers({ game: 'The Witcher 3: Wild Hunt', question: 'Where is the hidden wall?' }, [quest], wall);
    const other: Page = { title: 'In Fallout 4: hidden wall', body: '<h1>In Fallout 4</h1><p>In Fallout 4 there is a hidden wall, as in The Witcher 3: Wild Hunt.</p><p>The hidden wall stands behind the mill.</p>' };
    expect((await ask({ game: 'The Witcher 3: Wild Hunt', question: 'Where is the hidden wall?' }, [other], wall)).requests).toBe(0);
  });
});

describe('a true sentence that the question did not ask for', () => {
  const body = '<h1>Ferry</h1><p>The ferry is a ship in Lantern Reach.</p><p>Dock the ferry at the north pier.</p><p>The ferry holds six lanterns.</p>'
    + '<h2>Later</h2><p>In the last chapter the ferryman burns the ferry.</p>';
  const ferry: Page = { title: 'Lantern Reach ferry guide', body };
  const dock: Said = { text: 'Dock it at the north pier.', evidence: ['Dock the ferry at the north pier'] };
  const holds: Said = { text: 'It holds six lanterns.', evidence: ['The ferry holds six lanterns'] };
  const burns: Said = { text: 'The ferryman burns it in the last chapter.', evidence: ['In the last chapter the ferryman burns the ferry'], unasked: true };
  const asked = (question: string, request?: Record<string, unknown>): Asked => ({ game: 'Lantern Reach', question, ...(request ? { request } : {}) });
  it('stays in the answer where the review finds that it helps', async () => {
    await delivers(asked('Where do I dock the ferry?'), [ferry], [dock, holds]);
  });
  it('leaves out what happens later and delivers the rest', async () => {
    const { answer } = await delivers(asked('Where do I dock the ferry?'), [ferry], [dock]);
    // The sentence is true. It does not count against the answer, and nothing is said about it.
    expect((await ask(asked('Where do I dock the ferry?'), [ferry], [dock, burns])).answer).toBe(answer);
  });
  it('withholds an answer that tells nothing else', async () => {
    expect((await ask(asked('Where do I dock the ferry?'), [ferry], [burns])).answer).toBeUndefined();
  });
});

describe('what the backend leaves out of a page, or leaves open', () => {
  const gate = [{ text: 'It opens at dusk.', evidence: ['The harbour gate opens at dusk'] }];
  const opens = '<p>The harbour gate opens at dusk.</p>';
  // Long enough to push what follows out of the lines that a page opens with.
  const opening = '<p>The harbour lies in the west. Every player passes it. Merchants wait there. Bring a torch. The road is long. A bridge leads to it. The tower stands beside it.</p>';
  const harbour = (game: string, body: string): Page => ({ title: game + ' harbour gate guide', body: `<h1>${game} harbour gate</h1>${body}` });
  const box = (...fields: string[][]) => '<dl>' + fields.map(([label, value]) => `<dt>${label}</dt><dd>${value}</dd>`).join('') + '</dl>';
  const asked = (game: string, request?: Record<string, unknown>): Asked => ({ game, question: 'When does the harbour gate open?', ...(request ? { request } : {}) });

  it.each([
    ['a box about another game', 'Elden Ring', box(['Game', 'Dark Souls II'], ['Location', 'Harbour']) + opens],
    ['a box about a sibling game', 'Elden Ring', opening + '<h2>Harbour gate</h2>' + box(['Game', 'Elden Ring Nightreign'], ['Type', 'Gate'], ['Location', 'Limveld']) + opens],
    ['a box with an author', 'Elden Ring', opening + box(['Game', 'Skyrim'], ['Author', 'Mara']) + opens],
    ['a table of one row', 'Elden Ring', table(['Game', 'Place'], ['Dark Souls II', 'Harbour gate']) + '<p>There the harbour gate opens at dusk.</p>'],
    ['a box about an expansion', 'Elden Ring', opening + '<h2>Harbour gate</h2>' + box(['Edition', 'Shadow of the Erdtree'], ['Region', 'Gravesite Plain'], ['Type', 'Gate']) + opens],
    ['a label with a sequel', 'Lantern Reach', opening + opens + '<p>Game: Lantern Reach, Lantern Reach 2</p>'],
    ['a label with an expansion', 'Elden Ring', opening + opens + '<p>Game: Elden Ring (Shadow of the Erdtree)</p>']
  ])('refuses the text around %s', async (_label, game, body) => {
    expect((await ask(asked(game), [harbour(game, body)], gate)).requests).toBe(0);
  });

  it('refuses a label with another edition than the one that is asked about', async () => {
    const page: Page = { title: 'Minecraft Java harbour gate guide', body: '<h1>Minecraft Java harbour gate</h1>' + opening + opens + '<p>Game: Minecraft (Bedrock)</p>' };
    expect((await ask(asked('Minecraft', { edition: 'Java' }), [page], gate)).requests).toBe(0);
  });

  it.each([
    ['a label that leaves the game open', 'Lantern Reach', opening + opens + '<p>Game: Lantern Reach (Mobile)</p>', 'Game: Lantern Reach (Mobile)'],
    ['the platform of the page', 'Lantern Reach', opening + opens + '<p>Platform: PlayStation 5.</p>', 'Platform: PlayStation 5'],
    ['a row of another game', 'Elden Ring', opening + table(['Game', 'Place', 'Type'], ['Minecraft', 'The times below', 'Harbour'], ['Elden Ring', 'Tower', 'Keep']) + opens, 'Game: Minecraft'],
    ['a reference to another game', 'Elden Ring', '<p>Every player passes the harbour. For comparison, in Minecraft there is a harbour too. There the harbour gate opens at dusk.</p>', 'in Minecraft there is a harbour too'],
    ['a reference that leads a list', 'Elden Ring', opens + '<p>For comparison, in Minecraft these times hold.</p><ul><li>Tower: noon</li></ul>', 'in Minecraft these times hold']
  ])('tells every model of %s', async (_label, game, body, line) => {
    const { requests, prompts } = await ask(asked(game), [harbour(game, body)], [{ ...gate[0], evidence: ['the harbour gate opens at dusk'] }]);
    expect(requests).toBeGreaterThan(0);
    expect(prompts.length).toBeGreaterThan(0);
    for (const prompt of prompts) expect(prompt).toContain(line);
  });
});

describe('a table row of another game', () => {
  const upgrade = { game: 'Elden Ring', question: 'What do I need to upgrade the Uchigatana?' };
  const stone = [{ text: 'You need a Smithing Stone.', evidence: ['Smithing Stone'] }];
  const sword = (body: string): Page => ({ title: 'Elden Ring Uchigatana upgrade guide', body: '<h1>Elden Ring Uchigatana upgrade guide</h1><p>The Uchigatana is a weapon in Elden Ring.</p>' + body });

  it.each([
    ['holds an empty cell', table(['Game', 'Weapon', 'Material', 'Notes'], ['Elden Ring', 'Uchigatana', 'Smithing Stone', 'Common'], ['Skyrim', 'Katana', 'Steel Ingot', '-'])],
    ['stands under unusual labels', table(['Game', 'Blade', 'Needed stone', 'Price'], ['Elden Ring', 'Uchigatana', 'Smithing Stone', '200'], ['Skyrim', 'Katana', 'Steel Ingot', '50'])],
    ['is of a game that no rule knows', table(['Game', 'Blade', 'Needed stone'], ['Elden Ring', 'Uchigatana', 'Smithing Stone'], ['Harbor Keeper', 'Harpoon', 'Coral'])],
    ['names an expansion of the requested game', table(['Game', 'Edition', 'Blade', 'Needed stone'], ['Elden Ring', 'Base game', 'Uchigatana', 'Smithing Stone'], ['Skyrim', 'Shadow of the Erdtree', 'Katana', 'Steel Ingot'])]
  ])('is left out and does not refuse the page when it %s', async (_label, rows) => {
    const { shown } = await delivers(upgrade, [sword(rows)], stone);
    expect(shown.lines.join('\n')).not.toMatch(/Skyrim|Harbor Keeper|Steel Ingot|Coral/u);
  });

  it('answers nothing', async () => {
    const ingot = [{ text: 'You need a Steel Ingot.', evidence: ['Steel Ingot'], verdict: 'UNSUPPORTED' as const, reason: 'DIFFERENT_SUBJECT' as const, shownBy: ['Skyrim'] }];
    await withholds({ ...upgrade, question: 'What do I need to upgrade the katana?' }, [sword(table(['Game', 'Blade', 'Needed stone'], ['Elden Ring', 'Uchigatana', 'Smithing Stone'], ['Skyrim', 'Katana', 'Steel Ingot']))], ingot);
    await withholds(upgrade, [sword(table(['Game', 'Blade', 'Needed stone'], ['Skyrim', 'Uchigatana', 'Steel Ingot'], ['Skyrim', 'Katana', 'Steel Ingot']))], ingot);
  });

  it.each([
    ['it speaks for the page', table(['Game', 'Blade', 'Needed stone', 'Notes'], ['Elden Ring', 'Uchigatana', 'Smithing Stone', 'Common'], ['Skyrim', 'Katana', 'Steel Ingot', 'This guide is for Skyrim.'])],
    ['it is a label of the page', '<p>Game: Skyrim</p><p>Hand the smith a Smithing Stone to upgrade the Uchigatana.</p>']
  ])('still refuses the page when %s', async (_label, body) => {
    const { requests, reasons } = await ask(upgrade, [sword(body)], stone);
    expect([requests, reasons]).toEqual([0, [['GAME_MISMATCH']]]);
  });

  it('refuses the page as before in every lane without a reading', () => {
    const text = 'Game: Skyrim; Blade: Katana; Notes: -';
    const row: GamingEvidenceUnit = { id: 'row', kind: 'table_row', text, fields: [{ label: 'Game', value: 'Skyrim' }, { label: 'Blade', value: 'Katana' }, { label: 'Notes', value: '-' }],
      context: { scope: 'table:0/row:1' }, provenance: { sourceUrl: 'https://guide-1.example.org/page', strategy: 'html_table', policyVersion: 'gaming-evidence-units/v1', locator: 'row', representation: 'html_dom' }, integrity: { status: 'ambiguous', reasons: ['ambiguous_field_mapping'] } };
    const own: GamingEvidenceUnit = { ...row, id: 'own', text: 'Blade: Uchigatana; Notes: common', fields: [{ label: 'Blade', value: 'Uchigatana' }, { label: 'Notes', value: 'common' }], context: { scope: 'table:0/row:2' } };
    const alone = { publicUrl: 'https://guide-1.example.org/page', text: 'The Uchigatana needs a Smithing Stone.\n\n' + text, evidenceUnits: [row] };
    const document = { ...alone, text: alone.text + '\n\n' + own.text, evidenceUnits: [row, own] };
    expect(selectGamingGameScopedDocument(document, 'Elden Ring').status).toBe('unverified');
    // A record that stands alone can speak for the text around it.
    for (const reading of [undefined, 'evidence', 'identity'] as const) expect(selectGamingGameScopedDocument(alone, 'Elden Ring', reading).status).toBe('unverified');
    expect(selectGamingGameScopedDocument(document, 'Elden Ring', 'evidence')).toMatchObject({ status: 'projected', excludedUnitIds: ['row'] });
    expect(selectGamingGameScopedDocument(document, 'Elden Ring', 'evidence').document.text).not.toContain('Skyrim');
  });
});

describe('the kind of question', () => {
  const giant = 'The best weapon against the Fire Giant is a Bleed katana, because it is weak to blood loss.';
  // More rows than extraction keeps, so that only a part of the page is read.
  const rows = '<h2>Item list</h2>' + table(['Item', 'Weight'], ...Array.from({ length: 1_100 }, (_, item) => ['Item ' + (item + 1), String(item % 9 + 1)]));
  const firePage = (body: string, more = rows): Page => ({ title: 'Elden Ring Fire Giant guide', body: '<h1>Fire Giant</h1><p>The Fire Giant is a boss in Elden Ring.</p>' + body + more });
  const best = { game: 'Elden Ring', question: 'What is the best weapon against the Fire Giant?' };
  const lantern = 'The Pale Lantern suits a frost build with high stamina.';
  const frost = { game: 'Lantern Reach', mode: 'build' as const, question: 'Which lantern suits a frost build with high stamina?' };
  const frostPage = (body: string): Page => ({ title: 'Lantern Reach frost build guide', body: '<h1>Frost build</h1><p>The frost build is a character build in Lantern Reach.</p>' + body });

  const clips = Array.from({ length: 17 }, (_, clip) => '<script type="application/ld+json">'
    + JSON.stringify({ '@context': 'https://schema.org', '@type': 'VideoObject', name: 'Clip ' + (clip + 1), uploadDate: '2026-02-' + String(clip + 1).padStart(2, '0') }) + '</script>').join('');

  it.each<[string, Asked, Page, Said[]]>([
    ['asks for the best', best, firePage('<p>' + giant + '</p>'), [{ text: 'A Bleed katana is the best weapon against it.', evidence: [says(giant)] }]],
    ['asks for a build', frost, frostPage('<p>' + lantern + '</p>' + rows), [{ text: 'The Pale Lantern suits it.', evidence: [says(lantern)] }]]
  ])('does not refuse a page that could be read in part only when it %s', async (_label, asked, page, answer) => {
    const { reasons, answer: delivered } = await delivers(asked, [page], answer);
    expect(reasons).toEqual([['VALIDATED_RELEVANT_CONTENT', 'EXTRACTION_PARTIAL']]);
    // The player is told that the rest of the page was not read.
    expect(delivered).toContain('only partially extracted');
  });

  it('reads a page whole that holds many video records, for a build too', async () => {
    const { reasons, answer: delivered } = await delivers(frost, [frostPage('<p>' + lantern + '</p>' + clips)], [{ text: 'The Pale Lantern suits it.', evidence: [says(lantern)] }]);
    expect(reasons).toEqual([['VALIDATED_RELEVANT_CONTENT']]);
    expect(delivered).not.toContain('only partially extracted');
  });

  it('still withholds what such a page does not say, or says with a condition', async () => {
    await withholds(best, [firePage('<p>A Bleed katana deals 40 damage to the Fire Giant.</p>', clips)],
      [{ text: 'A Bleed katana is the best weapon against it.', evidence: ['A Bleed katana deals 40 damage'], verdict: 'UNSUPPORTED', reason: 'NOT_STATED' }]);
    await withholds(best, [firePage('<p>' + says(giant) + ', but only before the second phase.</p>', clips)],
      [{ text: 'A Bleed katana is the best weapon against it.', evidence: [says(giant)], conditions: ['only before the second phase'], conditionsPreserved: false, shownBy: ['only before the second phase'] }]);
  });

  it('keeps the floor of a partial page for storage and for every lane without a reading', () => {
    const score = (value: number, reason: string) => ({ status: 'evaluated' as const, score: value, reasonCodes: [reason], evidenceRefs: ['page'], unresolvedFacts: [] });
    const assess = (evidenceReading: boolean) => createGamingClearAssessment({ profile: 'source', questionProfile: 'current_build', sourceRole: 'build_analysis', evidenceReading,
      subjectId: 'page', subjectHash: 'a'.repeat(64), contextFingerprint: 'b'.repeat(64), evidenceRefs: ['page'],
      gates: { identity: 'verified', compatibility: 'verified', claimSupport: 'verified', freshness: 'verified', provenance: 'verified', security: 'verified' },
      dimensions: { clarity: score(4.5, 'CLEAR'), leverage: score(4.5, 'USEFUL'), efficiency: score(4.5, 'SHORT'), alignment: score(4, 'MATCHES'), resilience: score(3, 'EXTRACTION_PARTIAL') } });
    expect(assess(false)).toMatchObject({ decision: 'reject', qualityEligible: false });
    expect(assess(true)).toMatchObject({ decision: 'accept', qualityEligible: false });
  });

  it('leaves it to the reading whether a page of the publisher answers a guide question', () => {
    const url = 'https://en.bandainamcoent.eu/elden-ring/news/elden-ring-early-game-tips';
    const source = { sourceId: 'tips', url, game: 'Elden Ring', sourceType: 'official_updates', fetchedAt: '2026-12-01T00:00:00.000Z', snippet: '' };
    const knowledge = { context: '', sources: [source], sourceKnown: true, evidence: [{ sourceId: 'tips', revisionId: 'r', recordId: 'tips:0', recordType: 'guide', publicUrl: url,
      text: 'The Vagabond is the best class for beginners, because it starts with a shield.', lexicalScore: 1, combinedScore: 1, provenance: { fetchedAt: source.fetchedAt } }] };
    const missing = (mode: 'guide' | 'build', evidenceReading: boolean) => assessGamingClearEvidence({ game: 'Elden Ring', mode, prompt: 'Which class is best for beginners?' }, knowledge as never,
      { requireRequestCoverage: true, evidenceReading }).dimensionScores.leverage.unresolvedFacts.includes(GAMING_GAMEPLAY_EVIDENCE_MISSING);
    // Build and meta advice is still not taken from patch notes.
    expect([missing('guide', true), missing('guide', false), missing('build', true)]).toEqual([false, true, true]);
  });
});

describe('a page that only describes itself', () => {
  const reach = { game: 'Lantern Reach' };
  const covers = 'This guide covers the Sunken Crypt locations.';
  const tower = 'This guide explains how to unlock the bell tower.';
  const own = (title: string, sentence: string): Page => ({ title, body: '<h1>' + title + '</h1><p>' + sentence + '</p>' });

  it.each([
    ['Does this guide cover the Sunken Crypt?', own('Lantern Reach guide', covers), 'It covers the Sunken Crypt locations.', covers],
    ['Is there a guide on how to unlock the bell tower?', own('Lantern Reach bell tower guide', tower), 'There is one that explains how to unlock the bell tower.', tower]
  ])('answers a question about the page: %s', async (question, page, text, evidence) => {
    await delivers({ ...reach, question }, [page], [{ text, evidence: [says(evidence)] }]);
  });

  it('answers no question about the game', async () => {
    const no = { verdict: 'UNSUPPORTED' as const, reason: 'NOT_STATED' as const };
    await withholds({ ...reach, question: 'Where is the Sunken Crypt?' }, [own('Lantern Reach guide', covers)], [{ text: 'It is under the lighthouse.', evidence: ['the Sunken Crypt locations'], ...no }]);
    await withholds({ ...reach, question: 'How do I unlock the bell tower?' }, [own('Lantern Reach bell tower guide', tower)], [{ text: 'You unlock it with the brass key.', evidence: ['how to unlock the bell tower'], ...no }]);
  });
});

describe('an owner who wants to decide about storage', () => {
  const asking = { request: { storagePolicy: 'ask_before_store' } };
  const lock = 'Cast Alohomora on the lock to open the bell tower.';
  const castle = (body: string, title = 'Hogwarts Legacy walkthrough'): Page => ({ title, body: '<h1>' + title + '</h1><p>In Hogwarts Legacy, the bell tower is part of the castle.</p>' + body });
  const tower = { game: 'Hogwarts Legacy', question: 'How do I open the bell tower?', ...asking };
  const opened = [{ text: 'Cast Alohomora on its lock.', evidence: [says(lock)] }];

  it.each<[string, Asked, Page, Said[]]>([
    ['a list of topics looks like another game', tower, castle('<p>This guide covers all boss fights and side quests.</p><p>' + lock + '</p>'), opened],
    ['a sentence speaks of an expansion', { game: 'Elden Ring', question: 'Where is the moon cape?', ...asking }, { title: 'Elden Ring moon cape guide',
      body: '<h1>Elden Ring moon cape guide</h1><p>The moon cape is an item in Elden Ring.</p><p>The moon cape lies in the crypt.</p><p>The sun mask requires Shadow of the Erdtree.</p>' },
      [{ text: 'It lies in the crypt.', evidence: ['moon cape lies in the crypt'] }]]
  ])('gets the answer of a page that is not offered for storage, also where %s', async (_label, asked, page, answer) => {
    const { body } = await delivers(asked, [page], answer);
    expect(body.candidates).toEqual([expect.objectContaining({ decision: 'accepted_transient' })]);
  });

  it('is still offered a page that the rules leave unverified, and gets nothing from a page about another game', async () => {
    const open = await ask({ ...tower, game: 'Lantern Voyage', question: 'How do I open the gate?' }, [{ title: 'Lantern Voyage gate notes', body: '<h1>Lantern Voyage gate notes</h1><p>Turn the brass wheel until the bell rings.</p>' }],
      [{ text: 'Turn the brass wheel until the bell rings.', evidence: ['Turn the brass wheel until the bell rings'] }]);
    expect([open.body.answer, open.requests, open.body.candidates?.[0].decision]).toEqual([undefined, 0, 'requires_confirmation']);
    const other = await ask(tower, [castle('<p>' + lock + '</p>', 'Fallout 4 walkthrough')], opened);
    expect([other.body.answer, other.requests, other.reasons]).toEqual([undefined, 0, [['GAME_MISMATCH']]]);
  });
});

describe('a guide that names no platform or region', () => {
  const now = new Date('2026-12-20T00:00:00.000Z');
  const shape = { game: 'Elden Ring', fetchedAt: now.toISOString(), policyVersion: 'fixture', metadataConfidence: 'content_extracted' as const };
  const index = { ...shape, id: 'index', url: 'https://publisher.example/', authority: 'official', currentness: 'current_index', category: 'official_updates', currentPatch: '1.17.2', currentBuild: '1.17.3' };
  const guide = { ...shape, id: 'guide', url: 'https://guide-1.example.org/page', authority: 'unreviewed', currentness: 'article', category: 'community', patch: '1.17.2', build: '1.17.3' };
  const compare = (own: Record<string, unknown>, wanted: Record<string, string> = { platform: 'PC' }) => {
    const { status, reasons } = evaluateGamingGuideApplicability({ guide: { ...guide, ...own }, currentness: index, game: 'Elden Ring', question: 'Does the Cleanrot Spear work with the current patch?', mode: 'guide', now, ...wanted } as never);
    return [status, reasons[0]];
  };

  it('covers the player where a reading sees its labels, and names a mismatch where it states one', () => {
    for (const wanted of [{ platform: 'PC' }, { region: 'EU' }]) expect(compare({ labelsRead: true }, wanted)).toEqual(['verified_current', 'GUIDE_MATCHES_CURRENT_VERSION']);
    expect(compare({ labelsRead: true, platforms: ['PS5'] })).toEqual(['conflicting', 'PLATFORM_CONFLICT']);
    expect(compare({ labelsRead: true, regions: ['NA'] }, { region: 'EU' })).toEqual(['conflicting', 'REGION_CONFLICT']);
    expect(compare({ labelsRead: true, patch: '1.16' })).toEqual(['unverified', 'PATCH_MISMATCH']);
    // Nothing changes where no model reads the page.
    expect(compare({})).toEqual(['unverified', 'PLATFORM_UNVERIFIED']);
    expect(compare({}, { region: 'EU' })).toEqual(['unverified', 'REGION_UNVERIFIED']);
  });

  const ferry = (labels = ''): Page => ({ title: 'Lantern Reach ferry guide', body: '<h1>Ferry</h1><p>The ferry is a ship in Lantern Reach.</p>' + labels + '<p>Dock the ferry at the north pier.</p>' });
  const dock = [{ text: 'Dock it at the north pier.', evidence: ['Dock the ferry at the north pier'] }];
  it.each(['In version 1.2 on PC, where do I dock the ferry?', 'In version 1.2 in Europe, where do I dock the ferry?'])('answers "%s" with the notice about the version', async question => {
    expect((await delivers({ game: 'Lantern Reach', question }, [ferry()], dock)).answer).toContain('Compatibility with game version 1.2 has not been independently verified.');
  });
  it('knows the short name of one console, and keeps it apart from its successor and from other platforms', async () => {
    const asked = { game: 'Lantern Reach', question: 'Where do I dock the ferry?', request: { platform: 'Switch' } };
    await delivers(asked, [ferry('<p>Platforms: Nintendo Switch.</p>')], dock);
    for (const other of ['Nintendo Switch 2', 'PS5']) await withholds(asked, [ferry(`<p>Platforms: ${other}.</p>`)], dock);
    await withholds({ game: 'Lantern Reach', question: 'In version 1.2 on PC, where do I dock the ferry?' }, [ferry('<p>Platforms: PS5.</p>')], dock);
  });

  it('is marked by the lane that reads it, and by no other', async () => {
    pages = [{ url: 'https://guide-1.example.org/page', title: 'Lantern Reach ferry guide', body: '<h1>Ferry</h1><p>The ferry is a ship in Lantern Reach.</p><p>Dock the ferry at the north pier.</p>' }];
    const marked = async (evidenceReading: boolean) => (await evaluateGamingHybridCandidates({ mode: 'guide', protocolVersion: 'gaming-hybrid-v2', game: 'Lantern Reach', prompt: 'Where do I dock the ferry?', candidates: [{ url: pages[0].url }] } as never,
      { actorKey: 'labels', workflowId: 'labels', requestId: 'labels', storagePolicy: 'transient_only', ...(evidenceReading ? { evidenceReading } : {}) })).accepted.map(({ freshness }) => freshness.labelsRead);
    expect([await marked(true), await marked(false)]).toEqual([[true], [undefined]]);
  });
});

describe('the direct route, which reads its evidence too', () => {
  const url = 'https://guide-1.example.org/page';
  const row = (id: string, cells: Record<string, string>): GamingEvidenceUnit => {
    const fields = Object.entries(cells).map(([label, value]) => ({ label, value }));
    return { id, kind: 'table_row', fields, text: fields.map(field => field.label + ': ' + field.value).join('; '), context: { scope: 'table-1/' + id },
      provenance: { sourceUrl: url, strategy: 'html_table', policyVersion: 'gaming-evidence-units/v1', locator: id, representation: 'html_dom' }, integrity: { status: 'complete', reasons: [] } };
  };
  const codes = (prompt: string, chunks: Array<{ text: string; evidenceUnits?: GamingEvidenceUnit[] }>, hybrid: boolean, sourceType = 'community') => {
    const source = { sourceId: 'page', url, game: 'Lantern Reach', sourceType, fetchedAt: '2026-12-01T00:00:00.000Z', snippet: '' };
    const { findings, dimensionScores } = assessGamingClearEvidence({ game: 'Lantern Reach', mode: 'guide', prompt }, { context: '', sources: [source], sourceKnown: true, evidence: chunks.map((chunk, index) => ({ sourceId: 'page',
      revisionId: 'r', recordId: 'page:' + index, recordType: 'guide', publicUrl: url, lexicalScore: 1, combinedScore: 1, provenance: { fetchedAt: source.fetchedAt }, ...chunk })) } as never,
    { evidenceReading: true, ...(hybrid ? { requireRequestCoverage: true } : {}) });
    return [...findings.map(({ code }) => code), ...dimensionScores.leverage.unresolvedFacts];
  };
  const records = (...units: GamingEvidenceUnit[]) => units.map(unit => ({ text: unit.text, evidenceUnits: [unit] }));

  it('keeps its own rules about notes, columns and descriptions', () => {
    const damage = 'What damage does the Frost Axe do?';
    const noted = records(row('row-1', { Weapon: 'Frost Axe', Stat: 'Damage', Value: '85', Notes: 'unconfirmed' }));
    expect([codes(damage, noted, false).includes('QUALIFIED_RECORD_NOT_AFFIRMATIVE'), codes(damage, noted, true).includes('QUALIFIED_RECORD_NOT_AFFIRMATIVE')]).toEqual([true, false]);
    // Two rows that differ in a further column.
    const columns = records(row('row-1', { Weapon: 'Frost Axe', Stat: 'Damage', Value: '85', Edition: 'Base game', Upgrade: 'none' }), row('row-2', { Weapon: 'Frost Axe', Stat: 'Damage', Value: '97', Edition: 'Base game', Upgrade: 'third' }));
    expect([codes(damage, columns, false).includes('CONTRADICTORY_STRUCTURAL_RECORDS'), codes(damage, columns, true).includes('CONTRADICTORY_STRUCTURAL_RECORDS')]).toEqual([true, false]);
    // A page that only describes itself supports nothing there, whatever words it shares with the question.
    const covers = [{ text: 'This guide covers the Sunken Crypt locations.' }];
    expect(codes('Does this guide cover the Sunken Crypt locations?', covers, false)).toContain('QUESTION_COVERAGE_INSUFFICIENT');
    expect(codes('Does this guide cover the Sunken Crypt locations?', covers, true)).not.toContain(GAMING_GAMEPLAY_EVIDENCE_MISSING);
  });
});

describe('a sentence that refers to something else', () => {
  const giant = { game: 'Lantern Reach', question: 'How much health does the Rust Giant have in hard mode?' };
  const hard = 'For comparison, in hard mode the Rust Giant has 9000 health.';
  const giantPage = (body: string): Page => ({ title: 'Lantern Reach Rust Giant guide', body: '<h1>Lantern Reach Rust Giant guide</h1><p>The Rust Giant is a boss in Lantern Reach.</p>' + body });
  const rooms = (from: number, count: number) => Array.from({ length: count }, (_, room) => '<p>Room ' + (from + room) + ' holds chest ' + (from + room) + '. Its key hangs on hook ' + (from + room) + '.</p>').join('');

  it.each<[string, string, string, string]>([
    ['How much health does the Rust Giant have in hard mode?', hard, 'It has 9000 health in hard mode.', 'in hard mode the Rust Giant has 9000 health'],
    ['Who gives me the harbor key?', 'Previously in the game you met Mira at the dock, who gives you the harbor key.', 'Mira gives you the harbor key.', 'you met Mira at the dock, who gives you the harbor key'],
    ['What level do I need for the Rust Giant?', 'Recommended: level 40 and a lightning weapon.', 'You need level 40.', 'Recommended: level 40'],
    ['In which season was the Rust Giant added?', 'The character first appeared in Season 4.', 'It first appeared in Season 4.', 'first appeared in Season 4']
  ])('reaches the reading: %s', async (question, sentence, text, evidence) => {
    // It stands at the end of a short page and in the middle of a long passage.
    for (const page of [giantPage('<p>The Rust Giant guards the northern bridge.</p><p>' + sentence + '</p>'), giantPage(rooms(1, 25) + '<p>' + sentence + '</p>' + rooms(26, 30))])
      expect((await delivers({ ...giant, question }, [page], [{ text, evidence: [evidence] }])).shown.lines).toContain(sentence);
  });

  it('answers nothing where it is about another game, or without its condition', async () => {
    const asked = { ...giant, question: 'How much health does the Rust Giant have?' };
    const guards = '<p>The Rust Giant guards the northern bridge.</p>';
    await withholds(asked, [giantPage(guards + '<p>For comparison, in Harbor Keeper the Rust Giant has 7000 health.</p>')],
      [{ text: 'It has 7000 health.', evidence: ['the Rust Giant has 7000 health'], verdict: 'UNSUPPORTED', reason: 'DIFFERENT_SUBJECT', shownBy: ['in Harbor Keeper'] }]);
    await withholds(asked, [giantPage(guards + '<p>' + hard + '</p>')], [{ text: 'It has 9000 health.', evidence: ['the Rust Giant has 9000 health'], conditions: ['in hard mode'], conditionsPreserved: false, shownBy: ['in hard mode'] }]);
    // One that names another registered game is not shown as evidence.
    const { shown } = await delivers({ ...giant, question: 'Where is the Rust Giant?' }, [giantPage(guards + '<p>For comparison, in Fallout 4 the Rust Giant has 7000 health.</p>')],
      [{ text: 'It guards the northern bridge.', evidence: ['guards the northern bridge'] }]);
    expect(shown.lines.join('\n')).not.toContain('Fallout');
  });

  it('is still no part of what the page says of itself, and stays out of every lane without a reading', () => {
    const document = { publicUrl: 'https://guide-1.example.org/page', text: 'The Rust Giant guards the bridge. ' + hard };
    for (const reading of [undefined, 'identity'] as const) expect(selectGamingGameScopedDocument(document, 'Lantern Reach', reading).document.text).not.toContain('9000');
    expect(selectGamingGameScopedDocument(document, 'Lantern Reach', 'evidence')).toMatchObject({ status: 'projected', excludedReferenceCount: 1, document: { text: document.text } });
  });
});
