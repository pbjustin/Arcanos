import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { readFileSync } from 'node:fs';
import { gamingAcquisitionAxios } from './testUtils/gamingAcquisitionFixtures.js';
import { gamingNamePage } from './testUtils/gamingNamePage.js';
import { quoteGamingEvidence, readOfferedGamingParts, readOfferedGamingPassages, selectDraftedGamingPassages } from './testUtils/gamingEvidenceSelectionModel.js';

// Authored synthetic material: neither the game nor its pages exist. The workflow, discovery, the Tavily
// adapter, protected acquisition, evidence selection and generation are real. Only the search request, the
// publisher's HTTP and DNS and the model are replaced, so nothing here shows how Tavily itself behaves.
const publisher = jest.fn<(url: string, options: any) => Promise<unknown>>();
const model = jest.fn<(payload: any) => Promise<unknown>>();
const write = jest.fn(async () => { throw new Error('This fixture allows no durable write.'); });
jest.unstable_mockModule('axios', () => ({ default: gamingAcquisitionAxios(publisher as never) }));
jest.unstable_mockModule('node:dns/promises', () => ({ Resolver: class {
  async resolve4() { return ['93.184.216.34']; }
  async resolve6() { return []; }
  cancel() {}
} }));
jest.unstable_mockModule('@services/openai/clientBridge.js', () => ({
  getOpenAIClientOrAdapter: () => ({ client: { responses: { create: model }, models: { retrieve: async (id: string) => ({ id }) } } })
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
const { clearGamingDiscoveryCache } = await import('../src/services/gamingSourceDiscovery.js');
const { logger, aiLogger } = await import('../src/platform/logging/structuredLogging.js');
const { resetSafetyRuntimeStateForTests } = await import('../src/services/safety/runtimeState.js');

const game = 'Lantern Voyage';
const credential = 'synthetic-search-fixture-only';
const environment: Record<string, string> = { FINETUNED_MODEL_ID: 'ft:gpt-4.1:synthetic:tavily-fixture',
  ARCANOS_GAMING_RAG_ENABLED: 'false', ARCANOS_GAMING_DISCOVERY_ENABLED: 'true', ARCANOS_GAMING_HYBRID_BACKEND_DISCOVERY_ENABLED: 'true',
  ARCANOS_GAMING_DISCOVERY_PROVIDER: 'tavily', TAVILY_API_KEY: credential, ARCANOS_GAMING_CURATED_SOURCES_JSON: '[]',
  ARCANOS_GAMING_WEB_CONTEXT_CHARS: '18000', ARCANOS_GAMING_RAG_CHUNK_CHARS: '2000' };
const context = { actorKey: 'tavily-fixture-actor-key', requestId: 'tavily-fixture-request' };
const gate = { url: 'https://guides.example.org/copper-gate', title: `${game} copper gate guide`,
  text: `In the game ${game}, open the copper gate by turning the bronze wheel twice. The copper gate opens only while the harbour bell rings, so ring the harbour bell first.` };
const handle = { url: 'https://second.example.org/brass-handle', title: `${game} brass handle guide`,
  text: `In the game ${game}, find the brass handle in the drowned chapel. The brass handle lies in the drowned chapel behind the third pew, below the broken window.` };

let saved: Record<string, string | undefined>;
let pages: Array<{ url: string; title: string; text: string; html?: string }>;
let searches: any[];
let acquired: string[];
/** What Tavily returns for a query. */
let tavily: (query: string) => Record<string, unknown>;
/** What the model wants to say, whatever it was shown. */
let draft: string;
/** Words of the question part that the model reports as not stated. */
let open: string | undefined;
/** Addresses that lead to another one. */
let redirects: Record<string, string>;
const result = (page: { url: string; title: string }, content: string, extra = {}) => ({ url: page.url, title: page.title, content, score: 0.97, ...extra });
const logged = () => [logger, aiLogger].flatMap(log => (['info', 'warn', 'error', 'debug'] as const).flatMap(level => jest.mocked(log[level]).mock.calls));
const searchRecords = () => logged().flatMap(([event, data]: any[]) => event === 'gaming.discovery.search' ? [data] : []);

beforeEach(() => {
  jest.clearAllMocks(); resetSafetyRuntimeStateForTests(); clearGamingDiscoveryCache();
  saved = Object.fromEntries(Object.keys(environment).map(name => [name, process.env[name]]));
  Object.assign(process.env, environment);
  pages = [gate, handle]; searches = []; acquired = []; draft = ''; open = undefined; redirects = {};
  for (const log of [logger, aiLogger]) for (const level of ['info', 'warn', 'error', 'debug'] as const)
    jest.spyOn(log, level).mockImplementation(() => undefined);
  jest.spyOn(console, 'log').mockImplementation(() => undefined);
  jest.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) => {
    expect(String(url)).toBe('https://api.tavily.com/search');
    const body = JSON.parse(String(init!.body));
    searches.push(body);
    return new Response(JSON.stringify(tavily(body.query)), { headers: { 'content-type': 'application/json' } });
  });
  publisher.mockImplementation(async (url, options) => {
    const { pathname, hostname } = new URL(url);
    expect(hostname).toBe('93.184.216.34');
    expect(JSON.stringify(options.headers)).not.toContain(credential);
    const publicUrl = `https://${options.headers.Host}${pathname}`;
    acquired.push(publicUrl);
    if (redirects[publicUrl]) return { status: 302, headers: { location: redirects[publicUrl] }, data: '' };
    const page = pages.find(item => item.url === publicUrl);
    if (!page) return { status: 404, headers: {}, data: '' };
    return { status: 200, headers: { 'content-type': 'text/html' },
      data: page.html ?? `<html><title>${page.title}</title><body><article><h1>${page.title}</h1><p>${page.text}</p></article></body></html>` };
  });
  model.mockImplementation(async payload => {
    const input = JSON.stringify(payload.input);
    const text = typeof payload.input === 'string' ? payload.input : payload.input.map((message: any) => typeof message.content === 'string'
      ? message.content : message.content.map((part: any) => part.text ?? '').join('')).join('\n');
    const output = payload.text?.format?.name?.startsWith('trinity_structured_reasoning')
      ? JSON.stringify({ reasoning_steps: [], assumptions: [], constraints: [], tradeoffs: [], alternatives_considered: [],
        chosen_path_justification: '', response_mode: 'answer', achievable_subtasks: [], blocked_subtasks: [],
        user_visible_caveats: [], claim_tags: [], final_answer: draft, ...quoteGamingEvidence(payload) })
      : input.includes('Gaming guide intake policy: compact-v1') ? 'Answer from the acquired passages.'
        // Build advice has no closed reply format, so there the model answers in prose.
        : payload.text?.format?.type === 'json_schema' ? selectDraftedGamingPassages(readOfferedGamingPassages(text), draft, undefined,
          ...(open ? [readOfferedGamingParts(text), readOfferedGamingParts(text).filter(item => item.words?.includes(open!)).map(item => item.part)] as const : [])) : draft;
    return { id: 'tavily-fixture', model: payload.model, status: 'completed', output: [], output_text: output,
      usage: { input_tokens: 90, output_tokens: 45, total_tokens: 135 } };
  });
});
afterEach(() => {
  expect(write).not.toHaveBeenCalled();
  for (const [name, value] of Object.entries(saved)) {
    if (value === undefined) delete process.env[name]; else process.env[name] = value;
  }
  jest.restoreAllMocks(); resetSafetyRuntimeStateForTests(); clearGamingDiscoveryCache();
});
// Without the stored page nobody could tell that the names are public, and nothing would be searched.
const names = gamingNamePage(game, ['Copper Gate', 'Brass Handle']);
const start = () => createGamingHybridWorkflow({ ingest: write as never, retrieve: async () => names });
const ask = (question: string, more: Record<string, unknown> = {}, workflow = start()) => workflow
  .query({ contractVersion: 'gaming-hybrid-v2', idempotencyKey: 'tavily-fixture-idempotency-key', game, question,
    semanticAssistance: { version: 'gaming-semantic-v2', evidenceNeed: 'required', topic: 'Copper gate and brass handle' }, ...more }, context);

describe('Tavily names pages, and only an acquired page can answer', () => {
  it('delivers an answer from the page that Tavily named, never from its excerpt', async () => {
    tavily = () => ({ answer: 'EXCERPT-ONLY generated answer', results: [result(gate, 'EXCERPT-ONLY words about the Lantern Voyage copper gate.'),
      result({ url: 'http://169.254.169.254/copper-gate', title: gate.title }, 'Lantern Voyage copper gate.')] });
    draft = 'Open the copper gate by turning the bronze wheel twice. Ring the harbour bell first.';
    const { status, body } = await ask('How do I open the copper gate?');
    expect({ status, state: body.state, reason: body.reason }).toEqual({ status: 200, state: 'answer_ready', reason: 'ACCEPTED_EVIDENCE' });
    expect(body.answer!.response).toContain('turning the bronze wheel twice');
    expect(body.answer!.sources.map(source => source.url)).toEqual([gate.url]);
    expect(acquired).toEqual([gate.url]);
    expect(searches).toHaveLength(2);
    expect(JSON.stringify([body, model.mock.calls, logged()])).not.toMatch(/EXCERPT-ONLY|synthetic-search|0\.97/u);
  });

  it('delivers nothing when only the excerpt, the title and the generated answer state the answer', async () => {
    const claim = 'Blow the silver whistle three times beside the copper gate.';
    const marked = `EXCERPT-ONLY ${claim}`;
    pages = [{ ...gate, title: `${game} north quay guide`,
      text: `In the game ${game}, the copper gate stands at the north quay. Merchants meet there each evening before the tide turns.` }];
    tavily = () => ({ answer: marked, results: [result({ url: gate.url, title: `${game} copper gate guide: ${marked}` }, `${game}: ${marked}`, { raw_content: marked })] });
    // The model makes the same claim on its own. No acquired passage states it.
    draft = claim;
    const { body } = await ask('How do I open the copper gate?');
    expect(acquired).toEqual([gate.url]);
    expect(body.answer).toBeUndefined();
    expect(body.nextAction).not.toBe('answer');
    expect(JSON.stringify([body, logged()])).not.toMatch(/whistle/iu);
    expect(JSON.stringify(model.mock.calls)).not.toContain('EXCERPT-ONLY');
  });

  it('asks in the second round only for the part that the first pages leave open', async () => {
    open = 'brass handle';
    tavily = query => {
      if (query.includes('gate')) return { results: [result(gate, `${game} copper gate.`)] };
      open = undefined;
      return { results: [result(handle, `${game} brass handle.`)] };
    };
    draft = 'Open the copper gate by turning the bronze wheel twice. Find the brass handle in the drowned chapel.';
    const { body } = await ask('How do I open the copper gate, and where do I find the brass handle?');
    expect(searches.map(search => search.query)).toEqual(['"Lantern Voyage" copper gate brass handle guide',
      '"Lantern Voyage" copper gate brass handle mechanics guide', '"Lantern Voyage" brass handle guide']);
    expect(acquired).toEqual([gate.url, handle.url]);
    expect(body).toMatchObject({ state: 'answer_ready', coverageSatisfied: true });
    expect(body.answer!.response).toMatch(/bronze wheel twice[\s\S]*drowned chapel/u);
    expect(searchRecords().map((record: any) => [record.searchProvider, record.round, record.openPartCount, record.providerRequests, record.credits,
      record.submittedCandidateCount, record.outcome])).toEqual([['tavily', 1, 2, 2, 2, 1, 'ok'], ['tavily', 2, 1, 1, 1, 1, 'ok']]);
  });

  describe('when its search finds only a part', () => {
    const question = 'How do I open the copper gate, and where do I find the brass handle?';
    const submit = (workflow: ReturnType<typeof start>, previous: Awaited<ReturnType<typeof ask>>, urls: string[], idempotencyKey = 'tavily-host-submission') =>
      workflow.candidates({ contractVersion: 'gaming-hybrid-v2', workflowId: previous.body.workflowId, expectedRevision: previous.body.revision,
        idempotencyKey, discoveryType: 'gameplay_evidence', candidates: urls.map(url => ({ url })) }, context);
    beforeEach(() => {
      // The search knows one page only. It answers half of the question.
      tavily = () => ({ results: [result(gate, `${game} copper gate.`)] });
      draft = 'Open the copper gate by turning the bronze wheel twice. Find the brass handle in the drowned chapel.';
    });

    it('answers from the page that it has, and names the part that stays open', async () => {
      open = 'brass handle';
      const { status, body } = await ask(question);
      expect({ status, reason: body.reason }).toEqual({ status: 200, reason: 'ACCEPTED_PARTIAL_EVIDENCE' });
      expect(body.answer!.response).toMatch(/bronze wheel twice[\s\S]*does not cover this part of your question: where do I find the brass handle/u);
      expect(body.candidates!.map(item => [item.url, item.decision === 'rejected'])).toEqual([[gate.url, false]]);
      expect(acquired).toEqual([gate.url]);
      expect(searches).toHaveLength(3);
    });

    it('answers from it also when the next search fails', async () => {
      open = 'brass handle';
      tavily = () => { if (searches.length > 2) throw new Error('search is down'); return { results: [result(gate, `${game} copper gate.`)] }; };
      const { body } = await ask(question);
      expect(body.reason).toBe('ACCEPTED_PARTIAL_EVIDENCE');
      expect(searchRecords().map((record: any) => record.outcome)).toEqual(['ok', 'failed']);
    });

    it('answers from it also when the allowance of the search is spent', async () => {
      open = 'brass handle';
      // Every search for the open part fails, and a failed search costs its request.
      tavily = () => { if (searches.length > 2) throw new Error('search is down'); return { results: [result(gate, `${game} copper gate.`)] }; };
      const answers = [], workflow = start();
      // Other sentences with the same topic are the same search. They share its four requests.
      for (const [index, wording] of [question, 'Tell me how I open the copper gate, and where I find the brass handle.', 'I want to open the copper gate. How do I do it, and where is the brass handle?'].entries())
        answers.push((await ask(wording, { idempotencyKey: `tavily-shared-allowance-${index}` }, workflow)).body);
      // Nothing is left for the last round, so only the cache is asked there.
      expect(searchRecords().map((record: any) => [record.round, record.providerRequests, record.outcome]))
        .toEqual([[1, 2, 'ok'], [2, 1, 'failed'], [1, 0, 'ok'], [2, 1, 'failed'], [1, 0, 'ok'], [2, 0, 'ok']]);
      expect(searches).toHaveLength(4);
      expect(answers.at(-1)).toMatchObject({ nextAction: 'search', reason: 'ACCEPTED_PARTIAL_EVIDENCE', discovery: { continuationRequired: true } });
      expect(answers.at(-1)!.answer!.response).toMatch(/bronze wheel twice/u);
    });

    it('asks the frontend to search when the page states nothing, and does not read it again', async () => {
      open = 'the';
      const workflow = start(); const first = await ask(question, {}, workflow);
      expect(first.body).toMatchObject({ nextAction: 'search', reason: 'QUESTION_COVERAGE_INSUFFICIENT', discovery: { round: 1, recoveryRemaining: 1 },
        missingCoverage: ['How do I open the copper gate', 'where do I find the brass handle'] });
      const requests = model.mock.calls.length;
      expect(requests).toBeGreaterThan(0);
      // The same page under a tracking address is the same page.
      const { status, body } = await submit(workflow, first, [`${gate.url}?utm_source=chat`]);
      expect({ status, action: body.nextAction, reason: body.reason }).toEqual({ status: 200, action: 'stop', reason: 'QUESTION_COVERAGE_INSUFFICIENT' });
      expect(body.candidates!.map(item => [item.url, item.decision === 'rejected', item.reasonCodes.includes('DUPLICATE_URL')]))
        .toEqual([[gate.url, false, false], [gate.url, true, true]]);
      expect(acquired).toEqual([gate.url]);
      expect(model).toHaveBeenCalledTimes(requests);
      expect(body.discovery?.recoveryRemaining ?? 0).toBe(0);
    });

    it('says only of a page that the frontend named that it was not used', async () => {
      const unclear = { url: 'https://third.example.org/copper-gate', title: 'Copper gate', text: 'Open the copper gate by turning the bronze wheel four times. The wheel is heavy.' };
      pages = [gate, handle, unclear];
      tavily = () => ({ results: [result(gate, `${game} copper gate.`), result(unclear, `${game} copper gate.`)] });
      open = 'brass handle';
      const found = await ask(question);
      expect(found.body.candidates!.flatMap(item => item.reasonCodes)).toContain('GAME_IDENTITY_UNVERIFIED');
      expect(found.body.reason).toBe('ACCEPTED_PARTIAL_EVIDENCE');
      expect(JSON.stringify(found.body)).not.toContain('was not used');
      // The strict contract prints nothing but its facts, so the notice stands beside the answer.
      clearGamingDiscoveryCache();
      tavily = () => ({ results: [] });
      open = undefined;
      const workflow = start(); const first = await ask('How do I open the copper gate? No spoilers please.', { idempotencyKey: 'tavily-strict-idempotency-key' }, workflow);
      const { body } = await submit(workflow, first, [gate.url, unclear.url]);
      expect(body.answer!.response).toContain('bronze wheel twice');
      expect(body.answer!.response).not.toContain('was not used');
      // It says four times instead of twice, and nobody could tell whose page it is. So the answer is not complete.
      expect(body.qualification).toContain('Another submitted page was not used, because ARCANOS could not confirm that it is about this game and edition. It says something that is not in this answer, so this stays open.');
      expect(body).toMatchObject({ reason: 'ACCEPTED_PARTIAL_EVIDENCE', coverageSatisfied: false, missingCoverage: ['How do I open the copper gate'] });
    });

    it('takes no page while it reads, and stays open', async () => {
      open = 'the';
      const workflow = start();
      const reply = model.getMockImplementation()!;
      let early: Awaited<ReturnType<typeof ask>> | undefined;
      model.mockImplementation(async payload => {
        if (!early) {
          const handoff = logged().find(([event]) => event === 'gaming.discovery.search')?.[1] as any;
          early = await submit(workflow, { body: { workflowId: handoff.workflowId, revision: 1 } } as any, [handle.url], 'tavily-early-submission');
        }
        return reply(payload);
      });
      const first = await ask(question, {}, workflow);
      expect(early!.body.reason).toBe('SUBMISSION_IN_PROGRESS');
      expect(first.body).toMatchObject({ nextAction: 'search', discovery: { recoveryRemaining: 1 } });
      open = undefined;
      const { body } = await submit(workflow, first, [handle.url]);
      expect(body).toMatchObject({ state: 'answer_ready', coverageSatisfied: true });
    });

    it('knows a page also by the address that a redirect led to', async () => {
      const short = 'https://guides.example.org/g';
      redirects = { [short]: gate.url };
      tavily = () => ({ results: [result({ url: short, title: gate.title }, `${game} copper gate.`)] });
      open = 'the';
      const workflow = start(); const first = await ask(question, {}, workflow);
      const { body } = await submit(workflow, first, [gate.url]);
      expect(acquired).toEqual([short, gate.url]);
      expect(body.candidates!.map(item => item.reasonCodes.includes('DUPLICATE_URL'))).toEqual([false, true]);
    });

    it('acquires only the page that is new', async () => {
      open = 'the';
      const workflow = start(); const first = await ask(question, {}, workflow);
      open = undefined;
      const { body } = await submit(workflow, first, [gate.url, handle.url]);
      expect(acquired).toEqual([gate.url, handle.url]);
      expect(body).toMatchObject({ state: 'answer_ready', coverageSatisfied: true });
      expect(body.answer!.response).toMatch(/bronze wheel twice[\s\S]*drowned chapel/u);
      expect(body.candidates!.map(item => [item.url, item.decision === 'rejected'])).toEqual([[gate.url, false], [gate.url, true], [handle.url, false]]);
    });

    it('does not try a page again that the backend could not acquire, and says so', async () => {
      pages = [];
      const workflow = start(); const first = await ask(question, {}, workflow);
      const { body } = await submit(workflow, first, [gate.url]);
      expect(acquired).toEqual([gate.url]);
      expect(body).toMatchObject({ nextAction: 'stop', reason: 'SOURCE_ACQUISITION_UNVERIFIED' });
      expect(body.answer).toBeUndefined(); expect(model).not.toHaveBeenCalled();
    });
  });

  it('sends four requests at most in a workflow with a clarification before and after its searches', async () => {
    const title = 'Elden Ring early Samurai katana build guide';
    const guide = { url: 'https://guides.example.org/elden-ring/early-samurai', title, text: '',
      html: readFileSync(new URL('./fixtures/gaming-samurai-guide.html', import.meta.url), 'utf8').replace('Edition: base game.</p>',
        'Edition: base game. Platforms: PC.</p><p>PC Samurai katana keybindings use keyboard and mouse controls for movement and Unsheathe.</p>') };
    pages = [guide];
    // The first page is gone, so the granted recovery asks again and finds the guide.
    tavily = () => ({ results: [result(searches.length <= 2 ? { url: 'https://gone.example.org/samurai', title } : guide, 'Elden Ring Samurai katana keybindings.')] });
    const workflow = start();
    // The registry knows the game, and the topic holds general words only. This search needs no page.
    const request = { game: 'Elden Ring', mode: 'build', class: 'Samurai', progressPoint: 'just exited the tutorial',
      semanticAssistance: { version: 'gaming-semantic-v2', evidenceNeed: 'required', topic: 'Early game Samurai katana build' } };
    const question = 'Recommend an early-game Samurai katana build. Include keybindings. I am undecided between bleed and pure Dexterity.';
    const reply = (previous: Awaited<ReturnType<typeof ask>>, idempotencyKey: string, more: Record<string, unknown>) => ask(question, { ...request, ...more,
      idempotencyKey, workflowId: previous.body.workflowId, expectedRevision: previous.body.revision }, workflow);

    const first = await ask(question, request, workflow);
    expect(first.body).toMatchObject({ nextAction: 'clarify', reason: 'PLATFORM_REQUIRED' });
    expect(searches).toHaveLength(0);
    const second = await reply(first, 'tavily-platform-reply', { platform: 'PC' });
    expect(second.body).toMatchObject({ nextAction: 'clarify', clarification: 'Do you prefer bleed or pure Dexterity?', discovery: { round: 2, recoveryRemaining: 0 } });
    expect(acquired).toEqual(['https://gone.example.org/samurai', guide.url]);
    expect(searches).toHaveLength(4);
    const third = await reply(second, 'tavily-preference-reply', { platform: 'PC', constraints: ['pure Dexterity'] });
    expect(third.body.workflowId).toBe(first.body.workflowId);
    expect(third.body.nextAction).not.toBe('search');
    expect(searches).toHaveLength(4);
    expect(searchRecords().map((record: any) => [record.round, record.providerRequests, record.credits])).toEqual([[1, 2, 2], [2, 2, 2]]);
  });

  it('sends the public question and nothing about the player, the session or the conversation', async () => {
    tavily = () => ({ results: [] });
    await ask('Hi, I\'m Thorgrim Bloodfist (thor.grim@example.test), account Thorgrim#1234, session 7f3a9c. Yesterday we talked about my divorce. '
      + 'How do I open the copper gate?', { platform: 'PC', requestedVersion: '1.2', role: 'healer for Annabel', progressPoint: 'waiting for Annabel at the pier',
      lastCompletedObjective: 'told Annabel about Contoso', constraints: ['my guild leader Annabel hates archers'],
      semanticAssistance: { version: 'gaming-semantic-v2', topic: 'copper gate', evidenceNeed: 'required',
        interpretation: 'Thorgrim wants to open the copper gate after the divorce.' } });
    expect(searches).toEqual(['latest patch', 'latest patch notes'].map(ending => ({ query: `"Lantern Voyage" PC 1.2 copper gate ${ending}`,
      max_results: 4, search_depth: 'basic', include_answer: false, include_raw_content: false })));
    expect(JSON.stringify(logged())).not.toMatch(/thorgrim|annabel|divorce|contoso|7f3a9c|copper/iu);
  });

  it.each(['ARCANOS_GAMING_DISCOVERY_ENABLED', 'ARCANOS_GAMING_HYBRID_BACKEND_DISCOVERY_ENABLED'])
  ('sends nothing while %s is unset, even with a key and the provider selected', async flag => {
    delete process.env[flag];
    const { body } = await ask('How do I open the copper gate?');
    expect(body).toMatchObject({ nextAction: 'search', discovery: { continuationRequired: true } });
    expect(searches).toEqual([]); expect(acquired).toEqual([]);
  });
});
