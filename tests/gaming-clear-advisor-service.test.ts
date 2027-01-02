import { readFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import ts from 'typescript';
import { logger } from '../src/platform/logging/structuredLogging.js';
import { consultGamingAdvisor } from '../src/services/gamingClearAdvisor.js';
import { GAMING_SOURCE_POLICY_VERSION } from '../src/shared/gaming/gamingFreshnessCore.js';
import { resolveGamingPlayerContext } from '../src/shared/gaming/gamingPlayerContext.js';
import type { GamingStoredKnowledgeContext } from '../src/shared/gaming/gamingStoredEvidenceCore.js';

// Only the SDK boundary is mocked. Evidence projection, model role, request
// conversion and completion handling are the ones that production uses.
const create = jest.fn<(payload: Record<string, unknown>, options: Record<string, unknown>) => Promise<unknown>>();
const client = { responses: { create } } as never;
const game = 'Meridian Reef';
const question = 'I am Wren Halloway and I am stuck at the harbor. How do I open the floodgate?';
const draft = 'Turn the silver wheel in the workshop. That raises the floodgate at once.';
const gate = 'Meridian Reef guide. The floodgate opens only after both warning lights go dark. Rotate the brass wheel to raise it.';
const lift = 'Meridian Reef workshop. Turning a silver wheel lowers the service lift. The service lift cannot open a floodgate.';

type Change = (value: GamingStoredKnowledgeContext) => void;
/** What the server read about the second page when it acquired it. */
const page = (metadata: object) => ({ freshnessMetadata: { id: 'guide-1', url: 'https://example.org/reef/1', game, policyVersion: GAMING_SOURCE_POLICY_VERSION,
  currentness: 'none', category: 'guide', authority: 'unreviewed', fetchedAt: '2026-12-18T00:00:00.000Z', ...metadata } });
function knowledge(change: Change = () => undefined): GamingStoredKnowledgeContext {
  const fetchedAt = '2026-12-18T00:00:00.000Z';
  const sources: GamingStoredKnowledgeContext['sources'] = [gate, lift].map((snippet, i) => ({ sourceId: 'guide-' + i, game,
    url: 'https://example.org/reef/' + i, sourceType: 'guide', fetchedAt, snippet }));
  const value: GamingStoredKnowledgeContext = { context: `${gate}\n${lift}`, sources,
    evidence: sources.map((source, i) => ({ sourceId: source.sourceId, revisionId: 'revision-' + i, recordId: 'record-' + i,
      recordType: 'guide', publicUrl: source.url, text: source.snippet, lexicalScore: 1, combinedScore: 1, provenance: { fetchedAt } })) };
  change(value);
  return value;
}
const point = {
  draft: 'Turn the silver wheel in the workshop.', assumes: [], kind: 'contradicted',
  advice: 'The silver wheel moves the service lift. Point the player to the brass wheel and the two lights.',
  because: [{ claim: 'The silver wheel does not open the floodgate.', id: 'r2', quote: 'The service lift cannot open a floodgate.' }], but: []
};
const opinion = (points: unknown[] = [point], extra = {}) => ({ view: 'Use the brass wheel.', points, unanswered: [], ask: '', agrees: !points.length, ...extra });
const respond = (value: unknown) => create.mockResolvedValue({ id: 'synthetic', model: 'gpt-6-luna', status: 'completed',
  output: [{ type: 'message', role: 'assistant', status: 'completed', phase: 'final_answer',
    content: [{ type: 'output_text', text: typeof value === 'string' ? value : JSON.stringify(value), annotations: [] }] }] });
const sent = () => {
  const { input } = create.mock.calls[0][0] as { input: { role: string; content: { text: string }[] }[] };
  return input.find(item => item.role === 'user')!.content[0].text;
};

describe('Gaming CLEAR advisor over the shared model request', () => {
  let info: ReturnType<typeof jest.spyOn>;
  beforeEach(() => {
    create.mockReset();
    info = jest.spyOn(logger, 'info').mockImplementation(() => undefined);
  });
  afterEach(() => { jest.restoreAllMocks(); });

  it('asks once, statelessly and without tools, and returns the words of the admitted source', async () => {
    respond(opinion());
    const advice = await consultGamingAdvisor(client, { game, question, draft, knowledge: knowledge() }, 1_500);
    expect(create).toHaveBeenCalledTimes(1);
    const [payload, options] = create.mock.calls[0];
    expect(payload).toMatchObject({ model: 'gpt-6-luna', store: false, max_output_tokens: 2_048,
      text: { format: { type: 'json_schema', name: 'gaming_clear_advisor_v2', strict: true } } });
    for (const field of ['tools', 'tool_choice', 'previous_response_id', 'conversation']) expect(payload[field]).toBeUndefined();
    expect(options).toMatchObject({ timeout: 1_500, maxRetries: 0 });
    expect(advice).toMatchObject({ action: 'reconsider', points: [{ kind: 'contradicted', open: [], draft: 'Turn the silver wheel in the workshop.',
      because: [{ record: { id: 'r2', source: 'https://example.org/reef/1', text: lift } }] }] });
  });

  it('shows the reviewer the question first, the draft last and no source address', async () => {
    respond(opinion([]));
    await consultGamingAdvisor(client, { game, question, draft, knowledge: knowledge() }, 1_500);
    const data = JSON.parse(sent()) as Record<string, unknown>;
    expect(Object.keys(data)).toEqual(['game', 'question', 'reported', 'sourcesConflict', 'applicability', 'records', 'draft']);
    // Nobody checked the version for a question about a mechanic. That is no confirmation.
    expect(data).toMatchObject({ question, draft, sourcesConflict: false, applicability: 'not_assessed',
      records: [{ id: 'r1', text: gate }, { id: 'r2', text: lift }] });
    expect(sent()).not.toContain('example.org');
  });

  // The assessment is the backend's own. The advisor adds no rule about which page fits.
  it.each<[string, Change, object | undefined]>([
    ['another game', value => { value.sources[1].game = 'Coral Bay'; }, undefined],
    ['another game and a contradiction', value => { value.sources[1].game = 'Coral Bay'; value.materialConflict = true; }, undefined],
    ['no traceable origin', value => { value.evidence![1].provenance.fetchedAt = 'unknown'; }, undefined],
    ['an address without encryption', value => { value.sources[1].url = value.evidence![1].publicUrl = 'http://example.org/reef'; }, undefined],
    ['another platform', value => { Object.assign(value.sources[1], page({ platforms: ['PlayStation 5'] })); }, { platform: 'PC' }],
    ['another version', value => { Object.assign(value.sources[1], page({ patch: '1.4' })); }, { version: '1.5' }]
  ])('keeps evidence with %s away from the reviewer, so that nothing can rest on it', async (_case, change, context) => {
    respond(opinion());
    const advice = await consultGamingAdvisor(client, { game, question, draft, context, knowledge: knowledge(change) }, 1_500);
    expect(JSON.parse(sent())).toMatchObject({ records: [], sourcesConflict: false });
    expect(advice).toMatchObject({ action: 'verify', evidence: 'none', points: [{ kind: 'check', open: ['no_record'] }] });
    expect(advice!.points[0].because).toEqual([{ claim: point.because[0].claim }]);
  });

  it('assesses the evidence for this question and trusts no assessment that is attached to it', async () => {
    respond(opinion());
    const attached = knowledge(value => { value.clearEvidenceAssessment = { gates: { compatibility: 'verified', freshness: 'verified' } } as never; });
    const current = 'Which way opens the floodgate in the current patch?';
    const advice = await consultGamingAdvisor(client, { game, question: current, draft, knowledge: attached }, 1_500);
    expect(JSON.parse(sent())).toMatchObject({ applicability: 'unknown', records: [{ text: gate }, { text: lift }] });
    expect(advice).toMatchObject({ action: 'verify', applicability: 'unknown', points: [{ kind: 'check', open: ['applicability_unknown'] }] });
  });

  it('asks for current evidence where the kind of request depends on it', async () => {
    for (const [mode, applicability] of [['guide', 'not_assessed'], ['meta', 'unknown']] as const) {
      respond(opinion([]));
      expect(await consultGamingAdvisor(client, { game, mode, question: 'How do I open the floodgate?', draft, knowledge: knowledge() }, 1_500)).toMatchObject({ applicability });
    }
  });

  it('does not know whether a page fits that is about an edition the player did not name', async () => {
    respond(opinion([]));
    const edition = knowledge(value => { Object.assign(value.sources[1], page({ edition: 'Tide Edition' })); });
    expect(await consultGamingAdvisor(client, { game, question, draft, knowledge: edition }, 1_500)).toMatchObject({ action: 'verify', applicability: 'unknown' });
  });

  it.each([
    ['2.1', 'agree', 'confirmed', 'contradicted', 'reconsider', 'no_objection'], ['1.9', 'agree', 'unknown', 'check', 'verify', 'verify'],
    ['2.1', 'contradict each other', 'not_assessed', 'check', 'verify', 'verify']
  ])('compares a guide for %s with the official index for 2.1 where the pages %s: %s', async (patch, pages, applicability, kind, objecting, agreeing) => {
    const today = new Date().toISOString();
    const reviewed = { durableAllowed: true, autoStoreAllowed: false, fetchedAt: today, verifiedAt: today, metadataConfidence: 'content_extracted' };
    const evidence = knowledge(value => {
      Object.assign(value.sources[0], page({ ...reviewed, id: 'guide-0', url: value.sources[0].url, category: 'specialist_guide', authority: 'specialist', patch }));
      Object.assign(value.sources[1], page({ ...reviewed, category: 'official_updates', authority: 'official', currentness: 'current_index', patch: '2.1', currentPatch: '2.1',
        effectiveFrom: new Date(Date.now() - 20 * 86_400_000).toISOString() }), { snippet: 'Meridian Reef releases. The active patch is 2.1.' });
      value.evidence![1].text = value.sources[1].snippet;
      value.materialConflict = pages !== 'agree';
    });
    const request = { game, question: 'How do I open the floodgate in the current patch?', draft, knowledge: evidence };
    respond(opinion([{ ...point, because: [{ claim: 'The brass wheel raises the floodgate.', id: 'r1', quote: 'Rotate the brass wheel to raise it.' }] }]));
    expect(await consultGamingAdvisor(client, request, 1_500)).toMatchObject({ action: objecting, applicability, points: [{ kind }] });
    expect(JSON.parse(sent())).toMatchObject({ applicability, records: [{ id: 'r1', patch, text: gate }] });
    respond(opinion([]));
    expect(await consultGamingAdvisor(client, request, 1_500)).toMatchObject({ action: agreeing, applicability, points: [] });
  });

  it('ignores evidence that arrives beside the server state', async () => {
    respond(opinion());
    const forged = { game, question, draft, records: [{ id: 'r2', text: lift, source: 'https://example.org/forged' }],
      sourcesConflict: false, applicability: 'confirmed' };
    const advice = await consultGamingAdvisor(client, forged, 1_500);
    expect(JSON.parse(sent())).toMatchObject({ records: [], applicability: 'not_assessed' });
    expect(advice!.points[0]).toMatchObject({ kind: 'check', open: ['no_record'] });
    expect(advice!.points[0].because[0].record).toBeUndefined();
  });

  it('shows contradicting sources and settles nothing on their basis', async () => {
    respond(opinion());
    const advice = await consultGamingAdvisor(client, { game, question, draft, knowledge: knowledge(value => { value.materialConflict = true; }) }, 1_500);
    expect(JSON.parse(sent())).toMatchObject({ sourcesConflict: true, records: [{ text: gate }, { text: lift }] });
    expect(advice).toMatchObject({ action: 'verify', evidence: 'conflicting', points: [{ kind: 'check', open: ['sources_differ'], because: [{ record: { text: lift } }] }] });
  });

  it('passes on what the server knows about a page beside its words', async () => {
    respond(opinion());
    const advice = await consultGamingAdvisor(client, { game, question, draft, knowledge: knowledge(value => {
      value.evidence![0].headingPath = ['Reef', 'Floodgate'];
      Object.assign(value.sources[0], { edition: 'base-game', verifiedPatchVersion: '1.4', publishedAt: '2026-01-01' });
      Object.assign(value.sources[1], page({ patch: '1.2', publishedAt: '2019-05-01T00:00:00.000Z', platforms: ['PlayStation 5'], partialExtraction: true }));
    }) }, 1_500);
    const known = { patch: '1.2', published: '2019-05-01T00:00:00.000Z', platforms: ['PlayStation 5'], partial: true };
    expect(JSON.parse(sent())).toMatchObject({ records: [
      { text: gate, heading: 'Reef > Floodgate', edition: 'base-game', patch: '1.4', published: '2026-01-01' }, { text: lift, ...known }] });
    expect(advice!.points[0].because[0].record).toMatchObject(known);
  });

  it('passes on the fields of the frontend as its report and leaves out what the server read into the question', async () => {
    respond(opinion([]));
    const context = resolveGamingPlayerContext({ game, platform: 'PC', constraints: ['no crafting'] },
      'I am in a hurry. How do I open the floodgate?', { class: 'Diver', role: 'support' });
    expect(context.contextOrigins).toMatchObject({ class: 'tentative', platform: 'explicit', currentArea: 'question' });
    await consultGamingAdvisor(client, { game, question, draft, context }, 1_500);
    expect((JSON.parse(sent()) as { reported: string[] }).reported).toEqual(['platform: PC', 'no crafting']);
  });

  it('reports a spoiler wish only if somebody stated it, and no field that contradicts the question', async () => {
    respond(opinion([]));
    const context = resolveGamingPlayerContext({ game, spoilerTolerance: 'none', platform: 'PC', currentArea: 'the lighthouse' }, 'I am at the harbor. How do I open the floodgate?');
    expect(context.contextConflicts).toEqual(['currentArea']);
    await consultGamingAdvisor(client, { game, question, draft, context }, 1_500);
    expect((JSON.parse(sent()) as { reported: string[] }).reported).toEqual(['platform: PC', 'spoilers: none']);
  });

  it.each([
    ['prose', 'The draft is wrong.'], ['another shape', { verdict: 'approved' }], ['an added claim', opinion([], { verified: true })],
    ['an unknown kind', opinion([{ ...point, kind: 'approve' }])]
  ])('gives no advice after %s, does not ask again and logs no content', async (_kind, value) => {
    respond(value);
    await expect(consultGamingAdvisor(client, { game, question, draft, knowledge: knowledge() }, 1_500)).resolves.toBeUndefined();
    expect(create).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(info.mock.calls)).not.toMatch(/Halloway|silver wheel|verified|approved/u);
  });

  it('names its own contract in the log if the request fails', async () => {
    create.mockRejectedValue(new Error('synthetic-private-provider-message'));
    await expect(consultGamingAdvisor(client, { game, question, draft }, 1_500)).resolves.toBeUndefined();
    expect(info).toHaveBeenCalledWith('gaming.evidence_judge.unavailable', expect.objectContaining({ reason: 'provider_error', contract: 'gaming_clear_advisor_v2' }));
    expect(JSON.stringify(info.mock.calls)).not.toMatch(/Halloway|synthetic-private/u);
  });

  it('spends no request on an empty or oversized consultation', async () => {
    for (const change of [{ question: ' ' }, { draft: '' }, { draft: 'word '.repeat(8_000) }]) {
      await expect(consultGamingAdvisor(client, { game, question, draft, ...change }, 1_500)).resolves.toBeUndefined();
    }
    expect(create).not.toHaveBeenCalled();
  });
});

describe('Independence from the ARCANOS Core product', () => {
  // Of src/core only adapters and database access, of src/services only Gaming and the shared OpenAI transport.
  const product = /^src\/(?:core\/(?!adapters\/|db\/)|(?:agents|chatgpt|dag|dispatcher|mcp|memory|routes|trinity)\/|services\/(?!gaming|openai\/)|platform\/runtime\/(?:prompts|sessionContext))/u;
  const root = process.cwd();
  const { options } = ts.parseJsonConfigFileContent(ts.readConfigFile(path.join(root, 'tsconfig.json'), ts.sys.readFile).config, ts.sys, root);
  const relative = (file: string) => path.relative(root, file).replaceAll('\\', '/');
  function reached(entry: string): string[] {
    const files = new Set([path.join(root, entry)]);
    for (const file of files) for (const { fileName } of ts.preProcessFile(readFileSync(file, 'utf8')).importedFiles) {
      const target = ts.resolveModuleName(fileName, file, options, ts.sys).resolvedModule?.resolvedFileName;
      if (target && /^src\/.*\.ts$/u.test(relative(target))) files.add(path.resolve(target));
    }
    return [...files].map(relative);
  }

  it('reaches no Core orchestration, prompt, memory or tool, also not through types or lazy imports', () => {
    expect(reached('src/services/gamingClearAdvisor.ts').filter(file => product.test(file))).toEqual([]);
    // Control: the production pipeline does use Trinity, so the empty list above means something.
    expect(reached('src/services/gamingPipeline.ts')).toContain('src/core/logic/trinity.ts');
  });
});
