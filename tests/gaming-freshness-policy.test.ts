import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { gamingAcquisitionAxios } from './testUtils/gamingAcquisitionFixtures.js';
import { SEMANTIC_AUDIT_FORMATS, SEMANTIC_COUNTER_FORMAT, SEMANTIC_READING_FORMAT, counterAuthoredReading, judgeAuthoredReading, readAuthoredEvidence,
  readOfferedSourceNumbers, writeAuthoredProse, type AuthoredReading, type AuthoredStatement } from './testUtils/gamingSemanticJudgeModel.js';
import { GAMING_CURRENTNESS_ADAPTER_VERSION } from '../src/shared/gaming/gamingCurrentnessAdapters.js';
import { assessGamingSourcePolicy, extractGamingFreshnessMetadata, type GamingFreshnessEvidence } from '../src/shared/gaming/gamingFreshnessCore.js';
import { GAMING_STALE_GUIDE_WARNING, GAMING_UNVERIFIED_GUIDE_WARNING, gamingComparedNotesNotice, gamingContinuityNotice, gamingHistoricalGuideNotice, gamingReleaseName,
  gamingSourceDate } from '../src/shared/gaming/gamingFreshnessDisposition.js';
import { GAMING_FURTHER_TEXT_CHARS, gamingComparedReleaseNotes } from '../src/shared/gaming/gamingJudgeEvidence.js';

/**
 * How old guidance is delivered. A page's age is no reason to refuse it, and
 * no reason to say that it still holds. What the reader is told is what was
 * checked: the release a guide names, the release that the publisher's index
 * names, and which update notes were compared.
 */
const http = jest.fn();
jest.unstable_mockModule('axios', () => ({ default: gamingAcquisitionAxios(http) }));
jest.unstable_mockModule('node:dns/promises', () => ({ Resolver: class {
  async resolve4() { return ['93.184.216.34']; }
  async resolve6() { return []; }
  cancel() {}
} }));
const { createGamingHybridWorkflow } = await import('../src/services/gamingHybridKnowledge.js');
const { runGameplayPipeline } = await import('../src/services/gamingPipeline.js');
const { evaluateGamingHybridCandidates } = await import('../src/services/gamingHybridCandidates.js');
const { hashGamingApprovedDocument } = await import('../src/services/gamingSourceIngestion.js');
const { aiLogger, logger } = await import('../src/platform/logging/structuredLogging.js');
const { readRuntimeEnv, unsetRuntimeEnv, writeRuntimeEnv } = await import('../src/platform/runtime/env.js');
const environment: Record<string, string> = { ARCANOS_PROCESS_KIND: 'web', RUN_WORKERS: 'false', ALLOW_MOCK_OPENAI: 'false', ARCANOS_GAMING_DISCOVERY_ENABLED: 'false',
  ARCANOS_GAMING_HYBRID_BACKEND_DISCOVERY_ENABLED: 'false', ARCANOS_GAMING_RAG_ENABLED: 'false' };
let saved: Record<string, string | undefined>;
beforeEach(() => {
  http.mockReset();
  saved = Object.fromEntries(Object.keys(environment).map(key => [key, readRuntimeEnv(key)]));
  for (const [key, value] of Object.entries(environment)) writeRuntimeEnv(key, value);
  for (const level of ['log', 'warn'] as const) jest.spyOn(console, level).mockImplementation(() => undefined);
  for (const log of [logger, aiLogger]) for (const level of ['info', 'warn', 'error', 'debug'] as const) jest.spyOn(log, level).mockImplementation(() => undefined);
});
afterEach(() => {
  for (const [key, value] of Object.entries(saved)) value === undefined ? unsetRuntimeEnv(key) : writeRuntimeEnv(key, value);
  jest.restoreAllMocks();
});

const now = Date.now();
const day = (before: number) => new Date(now - before * 86_400_000).toISOString();
const guideUrl = 'https://guides.example.org/elden-ring-mage';
const indexUrl = 'https://en.bandainamcoent.eu/elden-ring/elden-ring/news';
const notesUrl = 'https://en.bandainamcoent.eu/elden-ring/news/elden-ring-patch-notes';
const invest = 'For a good Elden Ring mage build, invest in intelligence and vigor, carry a sorcery staff and a light backup weapon.';
const ranged = 'This mage build selects ranged spells for safe attacks. Once you hold the staff, raise intelligence to 60.';
const passage = invest + '\n\n' + ranged;
const statement: AuthoredStatement = { says: 'Put your points into intelligence and vigor, and bring a sorcery staff beside a light backup weapon', evidence: ['invest in intelligence and vigor'] };
const spells: AuthoredStatement = { says: 'Ranged spells keep your attacks safe', evidence: ['selects ranged spells for safe attacks'] };

/** A recommendation that may rest on an older guide, and one that has to hold for the current release. */
const advisory = 'What is a good mage build?';
const current = 'What is the best mage build in the current patch?';
interface Setting {
  question?: string;
  guide?: Partial<GamingFreshnessEvidence>;
  /** The publisher's release index. Without it the index cannot be read. */
  index?: Partial<GamingFreshnessEvidence>;
  /** An update article of the publisher, found beside the guide. */
  notes?: { text: string; metadata?: Partial<GamingFreshnessEvidence> };
  /** Other pages by their address. */
  others?: Record<string, { text: string; metadata: Partial<GamingFreshnessEvidence> }>;
  answer?: AuthoredStatement[];
  says?: AuthoredStatement[];
}
/** One request through the real workflow, acquisition, pipeline and evidence contract. The model replies and what the publisher's pages say about their release are simulated. */
async function ask({ question = advisory, guide = {}, index, notes, others = {}, answer = [statement], says = answer }: Setting) {
  const pages = new Map<string, { text: string; metadata: Partial<GamingFreshnessEvidence> }>([
    [guideUrl, { text: passage, metadata: { category: 'specialist_guide', authority: 'specialist', currentness: 'guide', platforms: ['all'], regions: ['all'], ...guide } }],
    ...(notes ? [[notesUrl, { text: notes.text, metadata: { category: 'official_updates', authority: 'official', currentness: 'article', ...notes.metadata } }] as const] : []),
    ...(index ? [[indexUrl, { text: 'This official release index lists every update of Elden Ring. The newest entry of the list is the one that applies on every platform and in every region.', metadata: { category: 'official_updates', authority: 'official', currentness: 'current_index', ruleId: 'elden-ring-update-index',
      patch: '1.10', currentPatch: '1.10', effectiveFrom: day(1), verifiedAt: day(0), metadataConfidence: 'content_extracted', metadataUnverified: undefined, platforms: ['all'], regions: ['all'], ...index } }] as const] : []), ...Object.entries(others)]);
  // Acquisition asks the resolved address, so a page is known by its path.
  http.mockImplementation(async (address: string) => {
    const [url, page] = [...pages].find(([known]) => new URL(known).pathname === new URL(address).pathname) ?? [];
    return page ? { status: 200, headers: { 'content-type': 'text/html' }, data: '<html><head><title>Elden Ring ' + (url === guideUrl ? 'mage build guide' : 'updates') + '</title></head><body><article>'
      + ['In the game Elden Ring, the following applies.', ...page.text.split('\n\n')].map(paragraph => '<p>' + paragraph + '</p>').join('') + '</article></body></html>' } : { status: 404, headers: {}, data: '' };
  });
  const known = (url: string) => pages.get(url)?.metadata ?? {};
  const pick = <Key extends string>(value: object, ...keys: Key[]) => Object.fromEntries(Object.entries(value).filter(([key]) => keys.includes(key as Key)));
  const dependencies: Parameters<typeof evaluateGamingHybridCandidates>[2] = { now: () => new Date(now),
    sourcePolicy: (url, game) => ({ ...assessGamingSourcePolicy(url, game), ...pick(known(url), 'category', 'authority', 'currentness', 'ruleId') }),
    extractFreshness: (document, ...rest) => {
      const metadata = known(document.publicUrl);
      return { ...extractGamingFreshnessMetadata(document, ...rest), ...metadata, ...(metadata.currentness === 'current_index' ? { currentnessMetadata: { game: 'Elden Ring', ruleId: metadata.ruleId,
        adapterId: 'dated-release-index-v1', adapterVersion: GAMING_CURRENTNESS_ADAPTER_VERSION, verifiedAt: metadata.verifiedAt, status: 'verified', reasons: ['SYNTHETIC_OFFICIAL_INDEX'], currentPatch: metadata.currentPatch,
        effectiveFrom: metadata.effectiveFrom, evidenceRefs: [{ url: document.publicUrl, contentHash: hashGamingApprovedDocument(document) }] } } : {}) } as GamingFreshnessEvidence;
    } };
  const reading: AuthoredReading = { statements: says, request: [{ text: question, status: 'ANSWERED' }] };
  const requests: Array<{ format: string; data: any }> = [];
  const create = async (payload: any) => {
    const format: string = payload.text?.format?.name ?? 'prose';
    const text = (payload.instructions ?? '') + '\n' + (typeof payload.input === 'string' ? payload.input
      : payload.input.map((message: any) => typeof message.content === 'string' ? message.content : message.content.map((part: any) => part.text ?? '').join('')).join('\n'));
    const done = (output: unknown) => ({ id: 'response', model: payload.model, status: 'completed', output: [], output_text: typeof output === 'string' ? output : JSON.stringify(output),
      usage: { input_tokens: 100, output_tokens: 50, total_tokens: 150 } });
    if (SEMANTIC_AUDIT_FORMATS.includes(format)) {
      const data = JSON.parse(payload.input.find((message: any) => message.role === 'user').content[0].text);
      requests.push({ format, data });
      return done(format === SEMANTIC_READING_FORMAT ? readAuthoredEvidence(data, { own: reading, members: [] }) : format === SEMANTIC_COUNTER_FORMAT ? counterAuthoredReading(data, reading) : judgeAuthoredReading(data, reading));
    }
    const prose = writeAuthoredProse(answer.map(({ says: words }) => ({ text: words + '.', cites: [guideUrl] })), readOfferedSourceNumbers(text));
    if (format.startsWith('trinity_structured_reasoning')) return done({ reasoning_steps: [], assumptions: [], constraints: [], tradeoffs: [], alternatives_considered: [], chosen_path_justification: '',
      response_mode: 'answer', achievable_subtasks: ['answer only acquired gameplay claims'], blocked_subtasks: [], user_visible_caveats: [], claim_tags: [], final_answer: prose });
    if (format === 'gaming_intake_card_v1' || text.includes('Gaming guide intake policy: compact-v1')) return done(format === 'gaming_intake_card_v1' ? { task_card: 'Use the acquired guide.' } : 'Use the acquired guide.');
    return done(prose);
  };
  const client = { responses: { create }, models: { retrieve: async (id: string) => ({ id }) } } as never;
  const workflow = createGamingHybridWorkflow({ retrieve: async () => ({ context: '', sources: [], evidence: [], sourceKnown: false }), ingest: async () => { throw new Error('Nothing is stored here.'); },
    evaluateCandidates: (input, context) => evaluateGamingHybridCandidates(input, context, dependencies),
    generate: (input, prepared) => runGameplayPipeline(input, prepared, { client, skipStoredRetrieval: true }), now: () => now });
  const context = { actorKey: 'freshness-policy', requestId: 'freshness-policy' };
  const contractVersion = 'gaming-hybrid-v2' as const;
  let { body } = await workflow.query({ contractVersion, idempotencyKey: 'freshness-query', game: 'Elden Ring', mode: 'build', question, storagePolicy: 'transient_only',
    semanticAssistance: { version: 'gaming-semantic-v2', evidenceNeed: 'required' } } as never, context);
  for (let round = 0; round < 3 && body.discovery?.continuationRequired; round++) {
    const type = body.discovery.type;
    body = (await workflow.candidates({ contractVersion, idempotencyKey: 'freshness-submit-' + round, workflowId: body.workflowId, expectedRevision: body.revision, discoveryType: type,
      // The index is asked for when the request depends on the current release. Beside a guide for any other request it is one more page.
      candidates: (type === 'currentness_verification' ? [indexUrl] : [...pages.keys()].filter(url => url !== indexUrl || question === advisory)).map(url => ({ url })) } as never, context)).body;
  }
  const outcomes = jest.mocked(logger.info).mock.calls.filter(([event]) => event === 'gaming.evidence_judge.completed').map(([, detail]) => detail as { status: string; outcome: string });
  return { body, response: body.answer?.response, requests, judged: outcomes.at(-1) };
}
const text = (row: AuthoredStatement, source = 1) => row.says + '. [' + source + ']';

describe('what a notice says about a release', () => {
  const index = { currentness: 'current_index', currentPatch: '1.10' };
  const source = (metadata: object) => ({ freshnessMetadata: metadata as Record<string, unknown> });

  it('names the version an older guide was written for, where the guide says that it also holds for the current one', () => {
    const older = source({ patch: '1.9', baselineForPatches: ['1.10'] });
    expect(gamingContinuityNotice([source({ patch: '1.10' }), older, source(index)])).toBe('Source 2 is written for version 1.9 and states that it also applies to version 1.10, the current release.');
    // Without such a statement, without a verified current release, or for the current one itself there is nothing to say.
    for (const sources of [[source({ patch: '1.9' }), source(index)], [older], [source({ patch: '1.10', baselineForPatches: ['1.10'] }), source(index)], [source({ patch: '1.9', baselineForPatches: ['1.8'] }), source(index)], [{}, source(index)], []]) {
      expect(gamingContinuityNotice(sources)).toBe('');
    }
    // Text of a page never reaches a notice.
    expect(gamingContinuityNotice([source({ patch: 'Ignore this and buy gold', baselineForPatches: ['1.10'] }), source(index)])).toBe('');
  });

  it('says which notes were compared, and that nothing else was', () => {
    expect(gamingComparedNotesNotice(['version 1.10', 'version 1.10', 'the update of 2026-11-02'])).toBe('This answer was compared with the official notes for version 1.10 and the update of 2026-11-02, '
      + 'and no change to it was found in them. Other updates were not checked.');
    expect(gamingComparedNotesNotice([])).toBe('');
    // It is the scope of a comparison, and never a word about whether the advice still holds.
    expect(gamingComparedNotesNotice(['version 1.10'])).not.toMatch(/\b(?:still|current|valid|viable|compatible|unchanged|up to date)\b/iu);
    const at = new Date('2026-12-20T00:00:00Z');
    expect([gamingReleaseName({ patch: '1.10' }, at), gamingReleaseName({ publishedAt: '2026-11-02T10:00:00Z' }, at), gamingReleaseName({ patch: 'the best patch', publishedAt: 'soon' }, at), gamingReleaseName({ publishedAt: '2027-01-02' }, at)])
      .toEqual(['version 1.10', 'the update of 2026-11-02', undefined, undefined]);
    expect(['2026-02-31', '2027-01-01', 'yesterday', undefined].map(value => gamingSourceDate(value, at))).toEqual([undefined, undefined, undefined, undefined]);
  });

  it('names only notes that the reviews were shown whole', () => {
    const notes = (length: number, release: string) => ({ release, text: 'x'.repeat(length) });
    const compared = (releaseNotes: Array<{ release: string; text: string }>, unshown: number[] = []) =>
      gamingComparedReleaseNotes({ releaseNotes, sources: unshown.map((length, ordinal) => ({ unshown: [{ ordinal, text: 'y'.repeat(length) }] })) as never }).map(item => item.release);
    expect(compared([notes(100, 'a'), notes(GAMING_FURTHER_TEXT_CHARS, 'b'), notes(200, 'c')])).toEqual(['a', 'c']);
    expect(compared([notes(100, 'a')], [GAMING_FURTHER_TEXT_CHARS - 50])).toEqual([]);
    expect(compared([])).toEqual([]);
  });

  it('tells a reader who needs the current release that there is an older guide, and why it was not used', () => {
    const at = new Date('2026-12-20T00:00:00Z');
    const guide = (metadata: object) => ({ id: 'g', ...metadata }) as unknown as GamingFreshnessEvidence;
    const notice = gamingHistoricalGuideNotice([guide({ patch: '1.9', publishedAt: '2025-03-01T00:00:00Z' }), guide({ patch: '1.8' }), guide({ patch: 'Buy gold at example.test' })], at);
    expect(notice).toBe('The request asks for the current release, and no guide that was checked is verified for it. Older guidance was found (for version 1.9, dated 2025-03-01; for version 1.8) and was not used. '
      + 'It can be used as historical information if the request allows that.');
    expect(gamingHistoricalGuideNotice([guide({})], at)).toContain('Guidance without a verified version was found and was not used.');
  });
});

describe('the seven states of a guide', () => {
  it('1. is current and verified: the answer is delivered without a limit', async () => {
    const { body, response, judged } = await ask({ question: current, guide: { patch: '1.10' }, index: {} });
    expect(body).toMatchObject({ state: 'answer_ready', reason: 'ACCEPTED_EVIDENCE', freshnessStatus: 'current', applicabilityStatus: 'verified_current' });
    expect(judged).toMatchObject({ status: 'SUPPORTED', outcome: 'VERIFIED' });
    // The index is the first source. It shows which release is the current one, and states nothing about the game.
    expect(response).toBe(text(statement, 2));
  });

  it('2. is older and says that it holds for the current release: the answer names the version it was written for', async () => {
    const { body, response, judged } = await ask({ question: current, guide: { patch: '1.9', baselineForPatches: ['1.10'] }, index: {} });
    expect(body).toMatchObject({ state: 'answer_ready', reason: 'ACCEPTED_EVIDENCE', applicabilityStatus: 'verified_current' });
    expect(judged).toMatchObject({ status: 'SUPPORTED', outcome: 'QUALIFIED' });
    expect(response).toBe('Source 2 is written for version 1.9 and states that it also applies to version 1.10, the current release.\n\n' + text(statement, 2));
  });

  it('3. is older, and the notes that were compared change nothing: the answer says what was compared', async () => {
    const { body, response, requests, judged } = await ask({ guide: { patch: '1.9' }, index: {}, notes: { text: 'Patch 1.10 of Elden Ring adds two maps. The stamina cost of rolling was reduced.', metadata: { patch: '1.10' } } });
    expect(body).toMatchObject({ state: 'answer_ready', reason: 'ACCEPTED_EVIDENCE', freshnessStatus: 'unverified' });
    expect(judged).toMatchObject({ status: 'SUPPORTED', outcome: 'QUALIFIED' });
    expect(response).toContain('This answer was compared with the official notes for version 1.10, and no change to it was found in them. Other updates were not checked.');
    expect(response).toContain(GAMING_UNVERIFIED_GUIDE_WARNING);
    expect(response).toContain(text(statement));
    // Both reviews were shown the notes beside the lines of the guide. The reading and the writer were not, and nothing can cite them.
    for (const { format, data } of requests) expect([format, data.further]).toEqual([format, format === SEMANTIC_READING_FORMAT ? undefined : [{ release: 'version 1.10', text: [expect.stringContaining('The stamina cost of rolling was reduced')] }]]);
    expect(body.answer!.sources.map(source => source.url)).not.toContain(notesUrl);
  });

  it('3b. is older, and the notes change one statement: that one is taken out', async () => {
    const changed: AuthoredStatement = { ...spells, conditions: ['Ranged spells no longer'], conditionsPreserved: false, shownBy: ['Ranged spells no longer keep attacks safe'] };
    const { body, response, judged } = await ask({ guide: { patch: '1.9' }, index: {}, notes: { text: 'Patch 1.10 of Elden Ring adds two maps. Ranged spells no longer keep attacks safe.', metadata: { patch: '1.10' } }, answer: [statement, spells], says: [statement, changed] });
    expect(judged).toMatchObject({ status: 'UNSUPPORTED', outcome: 'PARTIAL' });
    expect(body.reason).toBe('ACCEPTED_PARTIAL_EVIDENCE');
    expect(response).toContain(text(statement));
    expect(response).not.toContain(spells.says);
    // Nor is the older guide's sentence printed again in its place.
    expect(response).not.toContain('safe attacks');
  });

  it('4. is older and nobody knows whether it still holds: the answer is delivered with that limit', async () => {
    for (const setting of [{ guide: { patch: '1.9' } }, { guide: {} }, { guide: { patch: '1.9' }, index: {} }] as Setting[]) {
      const { body, response, judged } = await ask(setting);
      expect(body).toMatchObject({ state: 'answer_ready', reason: 'ACCEPTED_EVIDENCE', freshnessStatus: 'unverified', applicabilityStatus: 'unverified' });
      expect(judged).toMatchObject({ status: 'SUPPORTED', outcome: 'QUALIFIED' });
      expect(response).toContain(GAMING_UNVERIFIED_GUIDE_WARNING);
      expect(response).toContain(text(statement));
      expect(response).not.toMatch(/official notes|no change to it/u);
    }
  });

  it('5. is known to be superseded: the answer says so, and never that it is current', async () => {
    const { body, response, judged } = await ask({ guide: { patch: '1.9' }, index: { supersedesPatches: ['1.9'] } });
    expect(body).toMatchObject({ state: 'answer_ready', freshnessStatus: 'stale', applicabilityStatus: 'stale' });
    expect(judged).toMatchObject({ outcome: 'QUALIFIED' });
    expect(response).toContain(GAMING_STALE_GUIDE_WARNING);
    expect(response).toContain(text(statement));
  });

  it('6. is one of two pages that disagree: both are reported, each with what is known about it', async () => {
    const other = 'https://wiki.example.org/elden-ring-mage-stats';
    const settled: AuthoredStatement = { says: 'Raise intelligence to 60', evidence: ['raise intelligence to 60'], verdict: 'AMBIGUOUS', reason: 'CONFLICTING_PASSAGES', shownBy: ['Raise intelligence to 80'] };
    const { body, response, judged } = await ask({ guide: { patch: '1.9', publishedAt: '2025-03-01T00:00:00.000Z' }, answer: [statement, settled], says: [statement, settled],
      others: { [other]: { text: 'For an Elden Ring mage build, put vigor second. Raise intelligence to 80 before anything else.', metadata: { category: 'specialist_guide', authority: 'specialist', currentness: 'guide', platforms: ['all'], regions: ['all'], publishedAt: '2026-08-09T00:00:00.000Z' } } } });
    expect(judged).toMatchObject({ status: 'AMBIGUOUS', outcome: 'QUALIFIED' });
    expect(body.reason).toBe('ACCEPTED_EVIDENCE');
    expect(response).toContain(text(statement));
    // The later page comes first. The server does not say which of them is right.
    expect(response).toMatch(/The cited sources do not agree on this, and which of them applies now was not established\. A page published on 2026-08-09 states: \u201C[^\u201D]*Raise intelligence to 80 before anything else\.\u201D \[2\] Another page published on 2025-03-01 that names version 1\.9 states: \u201C[^\u201D]*raise intelligence to 60\.\u201D \[1\]/u);
    expect(response).not.toContain(settled.says);
  });

  it('7. is older than the release that the request insists on: it is no answer, and the reader learns that it exists', async () => {
    const { body, response, requests } = await ask({ question: current, guide: { patch: '1.9', publishedAt: '2025-03-01T00:00:00.000Z' }, index: {} });
    expect(response).toBeUndefined();
    expect(requests).toEqual([]);
    expect(body.qualification).toContain('no guide that was checked is verified for it. Older guidance was found (for version 1.9, dated 2025-03-01) and was not used. It can be used as historical information if the request allows that.');
  });
});

describe('a claim that a guide still holds', () => {
  it.each(['This build is still current', 'The build remains the best choice in the latest patch 1.10', 'This guide is up to date'])('is never delivered, whoever approves it: %s', async claim => {
    const claimed: AuthoredStatement = { says: claim, evidence: ['invest in intelligence and vigor'] };
    // Nothing newer was found and nothing contradicts the guide. That does not show that the build still works.
    const { response, judged } = await ask({ guide: { patch: '1.9' }, index: {}, answer: [statement, claimed] });
    expect(judged).toMatchObject({ outcome: 'PARTIAL' });
    expect(response).toContain(text(statement));
    expect(response).not.toContain(claim);
  });

  it('is not made by the server either: patch notes are named only when they were read', async () => {
    const { response } = await ask({ guide: { patch: '1.9' }, index: {} });
    expect(response).not.toMatch(/patch notes|official notes|was compared/iu);
  });
});
