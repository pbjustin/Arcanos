import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import {
  createDefaultTrinityReasoningHonesty, deriveTrinityCapabilityFlags, deriveTrinityOutputControls,
  enforceFinalStageHonestyAndMinimalism
} from '../src/core/logic/trinityHonesty.js';
import { assessGamingAnswerCoverage, checkGamingAnswerIntegrity, createGamingEvidenceClaims, gamingAnswerQualifications,
  hasGamingAnswerClaimCoverage, PARTIAL_EXTRACTION_QUALIFICATION }
  from '../src/services/gamingAnswerIntegrity.js';
import { assessGamingRequestCoverage } from '../src/shared/gaming/gamingClearEvidence.js';
import type { GamingHybridQuery, GamingSemanticAssistance } from '../src/shared/gaming/gamingHybridContract.js';
import type { GamingStoredKnowledgeContext } from '../src/shared/gaming/gamingStoredEvidenceCore.js';
import type { GamingClaimCounts } from '../src/shared/gaming/liveValidationObservation.js';
import { gamingAcquisitionAxios } from './testUtils/gamingAcquisitionFixtures.js';
import { judgeStubbedGamingAnswer } from './testUtils/gamingJudgedGeneration.js';
import { SEMANTIC_READING_FORMAT, type AuthoredReading } from './testUtils/gamingSemanticJudgeModel.js';

const game = 'Elden Ring';
const question = 'What are Sites of Grace used for in Elden Ring?';
const url = 'https://specialist.example/elden-ring/sites-of-grace';
const contractVersion = 'gaming-hybrid-v2';
const locations = 'In Elden Ring, Sites of Grace are located in Limgrave and near the main gate. The map displays the names and locations of Sites of Grace.';
const functionClaim = 'Sites of Grace restore health and replenish flasks.';
const now = Date.parse('2026-12-17T12:00:00Z');
const requestContext = { actorKey: 'synthetic-evidence-safeguards', requestId: 'evidence-safeguards' };

const http = jest.fn();
const forbidden = jest.fn(async () => { throw new Error('This acceptance fixture forbids generation, discovery, and durable writes.'); });
jest.unstable_mockModule('axios', () => ({ default: gamingAcquisitionAxios(http) }));
jest.unstable_mockModule('node:dns/promises', () => ({ Resolver: class {
  async resolve4() { return ['93.184.216.34']; }
  async resolve6() { return []; }
  cancel() {}
} }));

const { evaluateGamingHybridCandidates } = await import('../src/services/gamingHybridCandidates.js');
const { createGamingHybridWorkflow } = await import('../src/services/gamingHybridKnowledge.js');
const { logger } = await import('../src/platform/logging/structuredLogging.js');

beforeEach(() => {
  http.mockReset();
  forbidden.mockClear();
  jest.spyOn(logger, 'info').mockImplementation(() => undefined);
  jest.spyOn(logger, 'warn').mockImplementation(() => undefined);
});
afterEach(() => {
  expect(forbidden).not.toHaveBeenCalled();
  jest.restoreAllMocks();
});

/** What a careful reader finds in the page, for a question that reaches the evidence reading. */
interface Read { reading: AuthoredReading; formats: Array<string | undefined> }
// The publisher bytes are authored. Acquisition, CLEAR and the hybrid workflow are real.
// Without a reading the question must be settled before one is requested.
async function submitGuide(content: string, overrides: Partial<GamingHybridQuery> = {}, publicUrl = url, read?: Read) {
  const requestedGame = overrides.game ?? game;
  const title = requestedGame + ' mechanics guide';
  http.mockReturnValue({ status: 200, headers: { 'content-type': 'text/html' },
    data: '<title>' + title + '</title><article><h1>' + title + '</h1><p>Game: ' + requestedGame
      + '.</p>' + content + '</article>' });
  const evaluateCandidates = jest.fn<typeof evaluateGamingHybridCandidates>(evaluateGamingHybridCandidates);
  const workflow = createGamingHybridWorkflow({
    retrieve: async () => ({ context: '', sources: [], evidence: [], sourceKnown: false }),
    generate: read ? async (input, prepared) => await judgeStubbedGamingAnswer(input, prepared, { ok: true, route: 'gaming', mode: 'guide',
      data: { response: 'A drafted answer that nobody may see. [1]', sources: prepared!.knowledge.sources } } as never, { reading: read.reading,
      onReview: payload => { read.formats.push((payload as { text?: { format?: { name?: string } } }).text?.format?.name); } }) : forbidden,
    discover: forbidden, ingest: forbidden, evaluateCandidates, now: () => now
  });
  const first = await workflow.query({ contractVersion, game, question, mode: 'guide',
    idempotencyKey: 'safeguards-query', storagePolicy: 'transient_only', ...overrides }, requestContext);
  expect(first.body).toMatchObject({ nextAction: 'search' });
  const result = await workflow.candidates({ contractVersion, workflowId: first.body.workflowId,
    expectedRevision: first.body.revision, idempotencyKey: 'safeguards-candidates', candidates: [{ url: publicUrl }] }, requestContext);
  expect(http).toHaveBeenCalledTimes(1);
  expect(evaluateCandidates).toHaveBeenCalledTimes(1);
  return { response: result.body, evaluation: await evaluateCandidates.mock.results[0].value };
}

function selectedPassages(requestedGame: string, texts: string[]): GamingStoredKnowledgeContext {
  const fetchedAt = new Date(now).toISOString();
  const sources = texts.map((snippet, index) => ({ sourceId: 'source-' + index, game: requestedGame,
    url: url + '-' + index, sourceType: 'supplied', fetchedAt, snippet }));
  return { context: texts.join('\n\n'), sources, evidence: sources.map((source, index) => ({
    sourceId: source.sourceId, revisionId: 'revision-' + index, recordId: 'record-' + index, recordType: 'guide',
    publicUrl: source.url, text: source.snippet, lexicalScore: 1, combinedScore: 1, provenance: { fetchedAt }
  })) };
}

describe('evidence validation remediation safeguards', () => {
  const assistance: GamingSemanticAssistance = { version: 'gaming-semantic-v2', evidenceNeed: 'required',
    topic: 'Sites of Grace', evidenceRequirements: ['Health recovery and flask replenishment'],
    interpretation: functionClaim };

  it.each([
    ['location-only', locations],
    ['incidental', locations + ' An adjacent merchant restores health and replenishes flasks.']
  ])('withholds gameplay functions when acquisition establishes %s evidence', async (_kind, text) => {
    // Neither page says what a Site of Grace does. The merchant in the second one is another subject.
    const read: Read = { reading: { statements: [], request: [{ text: question, status: 'NOT_ANSWERED' }] }, formats: [] };
    const { response, evaluation } = await submitGuide('<p>' + text + '</p>', { semanticAssistance: assistance }, url, read);
    expect(evaluation.evaluations[0].stages.identity).toMatchObject({ status: 'passed' });
    // The host's own interpretation states the function. It is no evidence, so the question stays open.
    expect(response).toMatchObject({ coverageSatisfied: false, reason: 'QUESTION_COVERAGE_INSUFFICIENT', nextAction: 'search',
      missingCoverage: ['what are sites of grace used for in'], requirementSupport: [] });
    expect(response.answer).toBeUndefined();
    expect(read.formats).toEqual([SEMANTIC_READING_FORMAT]);
  });

  it('reports an incomplete guide when the source covers only one of two requested actions', async () => {
    const planks = 'repair the bridge by replacing the damaged planks';
    const read: Read = { reading: { statements: [{ says: planks, evidence: [planks] }], request: [
      { text: 'How do I repair the bridge?', status: 'ANSWERED' }, { text: 'Also tell me how to open the gate.', status: 'NOT_ANSWERED' }] }, formats: [] };
    const { response, evaluation } = await submitGuide(
      '<p>In Lantern Voyage, repair the bridge by replacing the damaged planks. Carry spares up from the harbor and fasten the new planks to the bridge.</p>',
      { game: 'Lantern Voyage', question: 'How do I repair the bridge? Also tell me how to open the gate.',
        semanticAssistance: { version: 'gaming-semantic-v2', evidenceNeed: 'required',
          topic: 'Bridge repair', evidenceRequirements: ['Replacing broken bridge planks'] } },
      'https://specialist.example/lantern-voyage/damaged-bridge', read
    );
    expect(evaluation.accepted[0]?.sourceAssessment.gates.identity).toBe('verified');
    expect(response).toMatchObject({ coverageSatisfied: false, reason: 'QUESTION_COVERAGE_INSUFFICIENT' });
    expect(response.missingCoverage).toEqual(['also tell me how to open the gate']);
    expect(response.answer).toBeUndefined();
    expect(read.formats).toEqual([SEMANTIC_READING_FORMAT]);
  });

  it('rejects an independently identified exact-source pre-release guide before generation', async () => {
    const { response, evaluation } = await submitGuide(
      '<p>Patch: 1.16. Effective from: 2027-01-12.</p><p>In Elden Ring, this guide describes a test build for an upcoming update. '
      + functionClaim + ' Resting at a Site of Grace refills your flasks. This preview may change before release.</p>',
      { requestedVersion: '1.16', semanticAssistance: { ...assistance, evidenceNeed: 'specific_source', requiredSourceUrl: url } }
    );
    expect(evaluation.evaluations[0].stages.identity).toMatchObject({ status: 'passed' });
    expect(response.candidates).toEqual([expect.objectContaining({ url, decision: 'rejected',
      reasonCodes: expect.arrayContaining(['NOT_YET_EFFECTIVE']) })]);
    expect(response).toMatchObject({ reason: 'REQUIRED_SUPPLIED_GUIDE_UNAVAILABLE', evidenceSelected: false });
    expect(response.answer).toBeUndefined();
  });

  it('withholds competing acquired unconditional counts for the same subject', () => {
    const input = { game: 'Tidal Archive', mode: 'guide' as const, prompt: 'How many stages does Night Circuit have?' };
    const count = 'Night Circuit has eight stages.';
    const render = (text: string) => {
      const knowledge = selectedPassages(input.game, [text]);
      const traces: GamingClaimCounts[] = [];
      const selector = createGamingEvidenceClaims(input, knowledge, assessGamingRequestCoverage(input, knowledge), [],
        () => undefined, result => traces.push(result), false)!;
      const [row] = JSON.parse(selector.sourceCatalog.split('\n')[1]) as Array<{ id: string; subjectId: string }>;
      const claims = [{ evidenceId: row.id, subjectId: row.subjectId, relation: 'count',
        unit: 'stage', value: '8', attribute: '', condition: '' }];
      return { traces, answer: () => selector.render(JSON.stringify({ claims })) };
    };
    expect(render(count).answer()).toMatch(/(?:eight|8) stages?\. \[1\]/iu);
    const conflicting = render(count + ' It has five stages.');
    expect(conflicting.answer).toThrow('Gaming evidence claims rejected');
    expect(conflicting.traces[0]).toMatchObject({ supported: 0, contradicted: 1, substantiveContentSurvived: false });
  });

  it('withholds a classification when different selected records disagree on the same subject and release', () => {
    const input = { game: 'Tidal Archive', mode: 'guide' as const, prompt: 'Explain Night Circuit.' };
    const knowledge = selectedPassages(input.game, ['Night Circuit has eight stages.', 'Night Circuit has five stages.',
      'Night Circuit primary categories are Rescue and Time Trials.']);
    knowledge.sources.forEach(source => { source.verifiedPatchVersion = '1.0'; });
    const selector = createGamingEvidenceClaims(input, knowledge, assessGamingRequestCoverage(input, knowledge), [],
      () => undefined, () => undefined, false)!;
    const [classification] = JSON.parse(selector.sourceCatalog.split('\n')[1]).filter((row: { sourceNumber: number }) => row.sourceNumber === 3);
    const claim = { evidenceId: classification.id, subjectId: classification.subjectId, relation: 'passage',
      unit: '', value: '', attribute: '', condition: '' };
    expect(() => selector.render(JSON.stringify({ claims: [claim] }))).toThrow('Gaming evidence claims rejected');
    expect(selector.delivery).toBe('WITHHELD');
  });

  it('marks independently sufficient intact claims from a truncated article as partial', () => {
    const input = { game: 'Tidal Archive', mode: 'guide' as const, prompt: 'How many stages does Night Circuit have?' };
    const knowledge = selectedPassages(input.game, ['Night Circuit has eight stages.']);
    knowledge.sources[0].freshnessMetadata = { partialExtraction: true };
    const qualifications = gamingAnswerQualifications(input, knowledge);
    expect(qualifications).toEqual([PARTIAL_EXTRACTION_QUALIFICATION]);
    const coverage = assessGamingRequestCoverage(input, knowledge);
    expect(coverage.coverageSatisfied).toBe(true);
    const selector = createGamingEvidenceClaims(input, knowledge, coverage, ['source-0'],
      () => undefined, () => undefined, true)!;
    const [record] = JSON.parse(selector.sourceCatalog.split('\n')[1]);
    const claim = { evidenceId: record.id, subjectId: record.subjectId, relation: 'count',
      unit: 'stage', value: '8', attribute: '', condition: '' };
    expect(selector.render(JSON.stringify({ claims: [claim] }))).toBe('Night Circuit has eight stages. [1]');
    expect(selector.delivery).toBe('PARTIAL');
    expect(() => selector.render(JSON.stringify({ claims: [{ ...claim, value: '90' }] }))).toThrow('Gaming evidence claims rejected');
    expect(selector.delivery).toBe('WITHHELD');
  });

  it('requires the citation to support the claim even when it resolves to another valid source', () => {
    const input = { game, mode: 'guide' as const, prompt: question };
    const knowledge = selectedPassages(game, [functionClaim, locations]);
    const coverage = assessGamingRequestCoverage(input, knowledge);
    expect(coverage.coverageSatisfied).toBe(true);
    const good = functionClaim + ' [1]';
    const wrong = functionClaim + ' [2]';
    expect(checkGamingAnswerIntegrity({ answer: wrong, prompt: question, knowledge, advisory: false })).toBeUndefined();
    expect(assessGamingAnswerCoverage(good, input, knowledge, coverage))
      .toEqual([expect.objectContaining({ accepted: true })]);
    expect(assessGamingAnswerCoverage(wrong, input, knowledge, coverage))
      .toEqual([expect.objectContaining({ accepted: false, reason: 'CITATION_MISMATCH' })]);
  });

  it.each(['', 'In SWTOR, '])('checks numbers for the actual topic of a broad one-word overview with scope %s', scope => {
    const input = { game: 'Star Wars: The Old Republic', mode: 'guide' as const, prompt: 'Tell me more about Ventures.' };
    const supported = 'Ventures have eight stages.';
    const knowledge = selectedPassages(input.game, [supported]);
    const coverage = assessGamingRequestCoverage(input, knowledge);
    expect(coverage.coverageSatisfied).toBe(true);
    expect(hasGamingAnswerClaimCoverage(assessGamingAnswerCoverage(scope + supported + ' [1]', input, knowledge, coverage))).toBe(true);
    expect(hasGamingAnswerClaimCoverage(assessGamingAnswerCoverage(scope + 'Ventures have 90 stages. [1]', input, knowledge, coverage))).toBe(false);
    expect(hasGamingAnswerClaimCoverage(assessGamingAnswerCoverage('In SWTOR 9.0, ' + supported + ' [1]',
      input, knowledge, coverage))).toBe(false);
  });

  it('keeps supported gameplay prose while Trinity withholds an unsupported live claim', () => {
    const supported = functionClaim + ' [1]';
    const overclaim = 'I verified in-game that Sites of Grace currently replenish 90 flasks.';
    const result = enforceFinalStageHonestyAndMinimalism({
      text: supported + '\n\n' + overclaim, userPrompt: question,
      capabilityFlags: deriveTrinityCapabilityFlags(), reasoningHonesty: createDefaultTrinityReasoningHonesty(),
      outputControls: deriveTrinityOutputControls(question, {}), preservePresentation: true, gamingClaimBlocks: []
    });
    expect(result.text).toContain(supported);
    expect(result.text).not.toContain('90 flasks');
    expect(result.blockedOrRewrittenClaims).toContain(overclaim);
  });
});
