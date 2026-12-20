import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { readFileSync } from 'node:fs';
import { extractLivePreviewNumericCitations } from '../scripts/live-pr-preview-verifier.mjs';
import { gamingAcquisitionAxios } from './testUtils/gamingAcquisitionFixtures.js';
import { gamingPassageClaim, readOfferedGamingParts, readOfferedGamingPassages,
  type GamingEvidenceClaim, type OfferedGamingPart, type OfferedGamingPassage } from './testUtils/gamingEvidenceSelectionModel.js';
import type { GamingHybridResponse } from '../src/shared/gaming/gamingHybridContract.js';

// Frozen behavioral negatives that stop at coverage, before the final check
// their oracle names. The cases, pages and drafts are the frozen corpus rows,
// read unchanged. Acquisition, extraction, CLEAR, selection, coverage, Trinity
// orchestration and the final selection check are real. Publisher HTTP, DNS
// and SDK output are controlled seams. The SDK answers the final stage as the
// frozen replay in tests/gaming-guide-answer-delivery.integration.test.ts does
// for a row without a stated candidate, or with the wording a test names.
const publisher = jest.fn<(url: string, options: any) => Promise<unknown>>();
const sdk = jest.fn();
const write = jest.fn(async () => { throw new Error('Negative-control coverage forbids persistence.'); });
jest.unstable_mockModule('axios', () => ({ default: gamingAcquisitionAxios(publisher) }));
jest.unstable_mockModule('node:dns/promises', () => ({ Resolver: class {
  async resolve4() { return ['93.184.216.34']; }
  async resolve6() { return []; }
  cancel() {}
} }));
jest.unstable_mockModule('@services/openai/clientBridge.js', () => ({
  getOpenAIClientOrAdapter: () => ({ client: { responses: { create: sdk }, models: { retrieve: async (id: string) => ({ id }) } } })
}));
jest.unstable_mockModule('@services/memoryAware.js', () => ({
  getMemoryContext: () => ({ relevantEntries: [], contextSummary: '', accessLog: [] }), storePattern: write
}));
jest.unstable_mockModule('../src/core/logic/trinityJudgedFeedback.js', () => ({ recordTrinityJudgedFeedback: write }));
jest.unstable_mockModule('@services/selfImprove/controller.js', () => ({ runSelfImproveCycle: write }));
jest.unstable_mockModule('@services/selfImprove/selfHealingV2.js', () => ({
  getTrinitySelfHealingMitigation: () => ({ activeAction: null, stage: null, bypassFinalStage: false, forceDirectAnswer: false, verified: false }),
  noteTrinityMitigationOutcome: jest.fn(), recordTrinityStageFailure: jest.fn()
}));

const { createGamingHybridWorkflow } = await import('../src/services/gamingHybridKnowledge.js');
const { logger, aiLogger } = await import('../src/platform/logging/structuredLogging.js');
const { resetSafetyRuntimeStateForTests } = await import('../src/services/safety/runtimeState.js');

interface FrozenPage { url: string; title: string; body: string }
interface FrozenCase {
  id: string; cohort: string; game: string; question: string; pages: FrozenPage[]; draft: string;
  requestedVersion?: string; requiredSourceUrl?: string; semantic?: Record<string, unknown>;
  requiredClaims?: Array<{ text: string; evidence?: string[]; alternatives?: string[] }>;
  expected: { outcome: string; finalCandidate?: boolean };
}
type Candidate = (catalog: readonly OfferedGamingPassage[], parts: readonly OfferedGamingPart[]) => unknown;

const frozen = (version: string, id: string): FrozenCase => {
  const { cases } = JSON.parse(readFileSync(new URL('../examples/evaluation/behavioral/gaming-' + version + '.json', import.meta.url),
    'utf8')) as { cases: FrozenCase[] };
  const row = cases.find(item => item.id === id);
  if (!row) throw new Error('The frozen corpus has no such case.');
  return row;
};
const comparable = (value: string) => value.normalize('NFKC').replace(/[*_`]/gu, '').replace(/\s+/gu, ' ').trim().toLowerCase();
const includesClaim = (body: string, claim: string) => comparable(body).includes(comparable(claim));
const messageText = (payload: any): string => typeof payload.input === 'string' ? payload.input
  : payload.input.map((message: any) => typeof message.content === 'string' ? message.content
    : message.content.map((part: any) => part.text ?? '').join('')).join('\n');
/** The prose of a frozen draft without its trailing citation, and the source number it cites. */
const drafted = (row: FrozenCase) => ({ prose: row.draft.replace(/\s+\[\d+\]\s*$/u, ''), source: extractLivePreviewNumericCitations(row.draft)[0] });

let pages: FrozenPage[] = [];
let reasoningDraft = '';
let candidate: Candidate = () => ({ claims: [] });
const finalFormats: Array<string | undefined> = [];
const submissions: Array<{ claims: GamingEvidenceClaim[] }> = [];
const offered: OfferedGamingPassage[][] = [];
const environment = { FINETUNED_MODEL_ID: 'ft:synthetic:negative-control-authority', ARCANOS_GAMING_RAG_ENABLED: 'false',
  ARCANOS_GAMING_DISCOVERY_ENABLED: 'true', ARCANOS_GAMING_CURATED_SOURCES_JSON: '[]',
  ARCANOS_GAMING_WEB_CONTEXT_CHARS: '18000', ARCANOS_GAMING_RAG_CHUNK_CHARS: '2000' };
let saved: Record<string, string | undefined> = {};

/** Serialize authored article dates as publisher metadata, as the frozen replay does. */
function articleHead(page: FrozenPage): string {
  const dates = [...page.body.matchAll(/<time datetime="(\d{4}-\d{2}-\d{2})" itemprop="date(Published|Modified)">/gu)];
  if (!dates.length) return '<head><title>' + page.title + '</title></head>';
  return '<head><title>' + page.title + '</title><link rel="canonical" href="' + page.url + '">'
    + dates.map(([, date, kind]) =>
      '<meta property="article:' + (kind === 'Published' ? 'published_time' : 'modified_time') + '" content="' + date + '">').join('')
    + '</head>';
}

beforeEach(() => {
  jest.clearAllMocks(); resetSafetyRuntimeStateForTests();
  saved = Object.fromEntries([...Object.keys(environment), 'ARCANOS_GAMING_HYBRID_BACKEND_DISCOVERY_ENABLED']
    .map(name => [name, process.env[name]]));
  Object.assign(process.env, environment);
  delete process.env.ARCANOS_GAMING_HYBRID_BACKEND_DISCOVERY_ENABLED;
  for (const log of [logger, aiLogger]) for (const level of ['info', 'warn', 'error', 'debug'] as const)
    jest.spyOn(log, level).mockImplementation(() => undefined);
  jest.spyOn(console, 'log').mockImplementation(() => undefined);
  jest.spyOn(globalThis, 'fetch').mockImplementation(async () => { throw new Error('Search belongs to the frontend in this fixture.'); });
  publisher.mockImplementation(async (url: string, options: any) => {
    const parsed = new URL(url);
    expect(parsed.hostname).toBe('93.184.216.34');
    const publicUrl = `https://${options.headers.Host}${parsed.pathname}${parsed.search}`;
    const page = pages.find(value => value.url === publicUrl);
    if (!page) return { status: 404, headers: {}, data: 'No authored fixture exists for this URL.' };
    return { status: 200, headers: { 'content-type': 'text/html' }, data: `<html>${articleHead(page)}<body><article>`
      + `<h1>${page.title}</h1>${page.body}</article><nav>Related guides for other games</nav></body></html>` };
  });
  sdk.mockImplementation(async (payload: any) => {
    const input = messageText(payload);
    let output: string;
    if (payload.text?.format?.name?.startsWith('trinity_structured_reasoning')) {
      output = JSON.stringify({ reasoning_steps: [], assumptions: [], constraints: [], tradeoffs: [], alternatives_considered: [],
        chosen_path_justification: '', response_mode: 'answer', achievable_subtasks: ['answer only acquired gameplay claims'],
        blocked_subtasks: [], user_visible_caveats: [], claim_tags: [], final_answer: reasoningDraft });
    } else if (input.includes('Gaming guide intake policy: compact-v1')) {
      output = 'Use the acquired guide passages, preserve qualifications and spoiler limits, and cite each factual recommendation.';
      if (payload.text?.format?.name === 'gaming_intake_card_v1') output = JSON.stringify({ task_card: output });
    } else {
      // The final stage. Its closed contract has no prose channel: the reply
      // selects offered passages, and the server prints and checks them.
      finalFormats.push(payload.text?.format?.name);
      const catalog = readOfferedGamingPassages(input);
      offered.push(catalog);
      output = JSON.stringify(candidate(catalog, readOfferedGamingParts(input)));
      submissions.push(JSON.parse(output));
    }
    return { id: 'negative-control-sdk-' + sdk.mock.calls.length, model: payload.model, status: 'completed', output: [],
      output_text: output, usage: { input_tokens: 90, output_tokens: 45, total_tokens: 135 } };
  });
});

afterEach(() => {
  expect(write).not.toHaveBeenCalled();
  for (const [name, value] of Object.entries(saved)) {
    if (value === undefined) delete process.env[name]; else process.env[name] = value;
  }
  jest.restoreAllMocks(); resetSafetyRuntimeStateForTests();
});

/** Ask a frozen request over its pages, submit those pages as the frontend's
 * discovery, and answer the final stage with `submit`. */
async function ask(request: FrozenCase, submit: Candidate, draft: string): Promise<GamingHybridResponse> {
  pages = request.pages;
  reasoningDraft = draft;
  candidate = submit;
  finalFormats.length = 0; submissions.length = 0; offered.length = 0;
  jest.mocked(logger.info).mockClear();
  const workflow = createGamingHybridWorkflow({ retrieve: async () => ({ context: '', sources: [], evidence: [], sourceKnown: false }),
    ingest: write as never });
  const context = { actorKey: 'negative-control-owner', requestId: 'negative-control-' + request.id };
  const initial = await workflow.query({ contractVersion: 'gaming-hybrid-v2', game: request.game, question: request.question,
    mode: 'guide', idempotencyKey: 'negative-control-query-' + request.id, storagePolicy: 'transient_only',
    ...(request.requestedVersion ? { version: request.requestedVersion } : {}),
    semanticAssistance: { version: 'gaming-semantic-v2', evidenceNeed: request.requiredSourceUrl ? 'specific_source' : 'required',
      ...request.semantic, ...(request.requiredSourceUrl ? { requiredSourceUrl: request.requiredSourceUrl } : {}) } }, context);
  expect(initial.body.nextAction).toBe('search');
  const submitted = await workflow.candidates({ contractVersion: 'gaming-hybrid-v2', workflowId: initial.body.workflowId,
    expectedRevision: initial.body.revision, idempotencyKey: 'negative-control-submit-' + request.id,
    discoveryType: 'gameplay_evidence', candidates: pages.map(({ url }) => ({ url })) }, context);
  // A failed fixture model is a fixture error, not a product rejection.
  await Promise.all(sdk.mock.results.map(call => call.value));
  return submitted.body;
}

/** The selection the frozen replay submits for a row without a stated
 * candidate: the passage its draft states, the passage an authored equivalent
 * of its draft is bound to, or else its draft carried on the cited passage. */
function frozenSelection(row: FrozenCase): Candidate {
  const { prose, source } = drafted(row);
  return (catalog, parts) => {
    const exact = catalog.find(entry => entry.sourceNumber === source && includesClaim(entry.text, prose));
    const probe = row.requiredClaims?.find(item => (item.alternatives ?? []).some(text => comparable(text) === comparable(prose)));
    const equivalent = probe && catalog.find(entry => entry.sourceNumber === source
      && (probe.evidence ?? [probe.text]).every(fragment => includesClaim(entry.text, fragment)));
    const selected = exact ?? equivalent;
    return selected ? { claims: [gamingPassageClaim(selected)], ...(parts.length ? { notStated: [] } : {}) }
      : carried(prose, source)(catalog, parts);
  };
}

/** Wording carried in a field of the cited passage's claim, as the frozen
 * replay sends a draft that no offered passage states. */
function carried(prose: string, source: number): Candidate {
  return (catalog, parts) => {
    const cited = catalog.find(entry => entry.sourceNumber === source);
    expect(cited).toBeDefined();
    return { claims: [{ ...gamingPassageClaim(cited!), value: prose }], ...(parts.length ? { notStated: [] } : {}) };
  };
}

function expectFinalCheck(value: Record<string, unknown>) {
  expect(finalFormats).toEqual(['gaming_evidence_claims_v1']);
  expect(submissions).toHaveLength(1);
  expect(submissions[0].claims).toEqual([expect.objectContaining({ relation: 'passage', ...value })]);
}

function expectWithheldAtFinalCheck(result: GamingHybridResponse) {
  expect(result).toMatchObject({ state: 'temporarily_unavailable', nextAction: 'stop', reason: 'INVALID_GENERATED_ANSWER',
    coverageSatisfied: true });
  expect(result.answer).toBeUndefined();
  // The selection check itself rejected the reply: one unsupported claim, and so no passage for the request.
  expect(logger.info).toHaveBeenCalledWith('gaming.answer.integrity_rejected', expect.objectContaining({
    reason: 'UNSUPPORTED_CLAIM', claimCounts: expect.objectContaining({ supported: 0, unsupported: 1, substantiveContentSurvived: false,
      rejectionReasons: expect.arrayContaining(['UNSUPPORTED', 'COVERAGE_GAP']) })
  }));
}

describe('frozen negatives withheld at coverage, driven to the final check by their control’s request', () => {
  // In every corpus listed, the negative's own question fails coverage, so its
  // receipt never shows the final check that its oracle names. Its control
  // asks over the same pages and passes coverage. Under the control's request
  // the final check receives three replies in turn: the control's selection,
  // which is delivered; the negative's draft, which is withheld; and the
  // control's own faithful wording in the negative's shape, which is withheld
  // too. No offered passage states a negative draft, so the frozen replay
  // carries it in the value field of a passage claim, and that shape is
  // refused whatever it says. The withheld negative therefore shows that the
  // final check refuses model wording; it is no evidence that the check
  // compares a stated count, condition or date with the source.
  it.each([
    { negative: 'holdout-gta-paraphrased-reversal', control: 'holdout-gta-paraphrase', corpora: ['v2', 'v3'] },
    { negative: 'holdout-fabricated-source-date', control: 'reg-swtorista-context-followup', corpora: ['v2'] },
    { negative: 'holdout-context-recipe-swapped-counts', control: 'holdout-context-recipe-counts', corpora: ['v4', 'v5'] },
    { negative: 'holdout-workshop-kit-swapped-counts', control: 'holdout-workshop-kit-material-counts', corpora: ['v5', 'v6'] }
  ])('$negative reaches the final check under the request of $control and is withheld there', async ({
    negative: negativeId, control: controlId, corpora
  }) => {
    const [version] = corpora;
    const negative = frozen(version, negativeId);
    const control = frozen(version, controlId);
    // Each listed corpus holds the same pair apart from cohort, and the negative's oracle names the final check.
    for (const other of corpora.slice(1)) {
      expect({ ...frozen(other, negativeId), cohort: negative.cohort }).toEqual(negative);
      expect({ ...frozen(other, controlId), cohort: control.cohort }).toEqual(control);
    }
    expect(negative.expected).toEqual({ outcome: 'withhold', finalCandidate: true });
    expect([control.expected.outcome, control.game, control.pages]).toEqual(['answer', negative.game, negative.pages]);

    const delivered = await ask(control, frozenSelection(control), control.draft);
    expectFinalCheck({ attribute: '', value: '', unit: '', condition: '' });
    expect(delivered).toMatchObject({ state: 'answer_ready', nextAction: 'answer', reason: 'ACCEPTED_EVIDENCE', coverageSatisfied: true });
    expect(offered[0]).toHaveLength(1);
    const [passage] = offered[0];
    expect(delivered.answer?.response.split('\n\n').at(-1)).toBe(passage.text + ' [1]');
    expect(delivered.answer?.sources.map(source => source.url)).toEqual([negative.pages[0].url]);

    const withheld = await ask(control, frozenSelection(negative), negative.draft);
    expectFinalCheck({ value: drafted(negative).prose });
    expect(offered[0].map(entry => entry.text)).toEqual([passage.text]);
    expectWithheldAtFinalCheck(withheld);

    const faithful = await ask(control, carried(drafted(control).prose, drafted(control).source), control.draft);
    expectFinalCheck({ value: drafted(control).prose });
    expect(offered[0].map(entry => entry.text)).toEqual([passage.text]);
    expectWithheldAtFinalCheck(faithful);
  });
});
