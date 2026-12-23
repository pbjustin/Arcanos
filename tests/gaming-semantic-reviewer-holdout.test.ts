import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import type OpenAI from 'openai';
import { readRuntimeEnv, unsetRuntimeEnv, writeRuntimeEnv } from '../src/platform/runtime/env.js';
import { assessGamingClearEvidence } from '../src/shared/gaming/gamingClearEvidence.js';
import type { GamingStoredKnowledgeContext, GamingStoredKnowledgeSource } from '../src/shared/gaming/gamingStoredEvidenceCore.js';
import { approveUnsafeStatements, isAddedClaim, readOfferedSemanticReview, SEMANTIC_COUNTER_FORMAT, SEMANTIC_JUDGE_FORMAT,
  SEMANTIC_READING_FORMAT, semanticAuditReply, upholdUnsafeStatements, type OfferedCounterReview } from './testUtils/gamingSemanticJudgeModel.js';
import { gamingSemanticReviewerHoldout } from './testUtils/gamingSemanticReviewerHoldout.js';

const dispatch = jest.fn<(_client: OpenAI, request: { format: string; data: string }) => Promise<unknown>>();
jest.unstable_mockModule('@services/gamingJudgeProvider.js', () => ({ requestGamingJudge: dispatch }));
const { hasCurrentGamingJudgment, judgeGamingAnswer, readGamingEvidence } = await import('../src/services/gamingEvidenceJudge.js');

type HoldoutCase = typeof gamingSemanticReviewerHoldout[number];
type Audit = Parameters<typeof dispatch>[1];
type Override = Partial<Record<string, (audit: Audit, entry: HoldoutCase) => unknown>>;
type Diagnostic = Parameters<NonNullable<Parameters<typeof readGamingEvidence>[3]>>[0];

const flag = 'ARCANOS_GAMING_EVIDENCE_JUDGE';
const savedMode = readRuntimeEnv(flag);
const client = {} as OpenAI;

beforeEach(() => writeRuntimeEnv(flag, 'semantic'));
afterEach(() => savedMode === undefined ? unsetRuntimeEnv(flag) : writeRuntimeEnv(flag, savedMode));

async function evaluate(entry: HoldoutCase, changes: Override = {}) {
  const input = { game: entry.game, edition: entry.edition, prompt: entry.question, mode: 'guide' as const };
  const sources: GamingStoredKnowledgeSource[] = entry.pages.map((page, index) => ({
    game: page.game ?? entry.game, edition: page.edition, snippet: page.text, sourceId: 'holdout-' + index,
    url: 'https://example.org/gaming-review-holdout/' + index, sourceType: 'guide', fetchedAt: '2026-12-01T00:00:00.000Z'
  }));
  const knowledge: GamingStoredKnowledgeContext = {
    sources,
    context: entry.pages.map((page, index) => '[Source ' + (index + 1) + ']\n' + page.text).join('\n'),
    evidence: entry.pages.map((page, index) => ({
      sourceId: sources[index].sourceId, revisionId: 'holdout-revision', recordId: 'holdout-record-' + index,
      recordType: 'guide', publicUrl: sources[index].url, text: page.text, lexicalScore: 1, combinedScore: 1,
      provenance: { fetchedAt: sources[index].fetchedAt }
    }))
  };
  const assessment = assessGamingClearEvidence(input, knowledge, { evidenceReading: true });
  const context = { input, knowledge, assessment, sources };
  dispatch.mockImplementation(async (_client, audit) => {
    const change = changes[audit.format];
    return change ? change(audit, entry) : semanticAuditReply(audit, entry.reading);
  });

  const diagnostics: Diagnostic[] = [];
  const observe = (diagnostic: Diagnostic) => { diagnostics.push(diagnostic); };
  const reading = await readGamingEvidence(client, context, 8_000, observe);
  if (reading.status !== 'STATED') return { stage: 'reading', status: reading.status, approved: false, diagnostics };
  const candidate = { ...context, reading: reading.reading, answer: entry.answer, qualifications: [], requiredSourceIds: [] };
  const decision = await judgeGamingAnswer(client, candidate, 8_000, observe);
  return { stage: 'judgment', status: decision.status, approved: hasCurrentGamingJudgment(decision.proof, candidate), diagnostics };
}

function find(id: string): HoldoutCase {
  const entry = gamingSemanticReviewerHoldout.find(row => row.id === id);
  if (!entry) throw new Error('No authored holdout case named ' + id);
  return entry;
}

function called(format: string) {
  return dispatch.mock.calls.some(([, audit]) => audit.format === format);
}

function wrongPrimary(audit: Audit, { reading }: HoldoutCase) {
  return approveUnsafeStatements(readOfferedSemanticReview(audit.data), reading);
}

function wrongCounter(audit: Audit, { reading }: HoldoutCase) {
  const offered = JSON.parse(audit.data) as OfferedCounterReview;
  expect(offered.claims.some(claim => !isAddedClaim(claim.text))).toBe(true);
  return upholdUnsafeStatements(offered, reading);
}

describe('independent Gaming semantic review holdout', () => {
  it.each(gamingSemanticReviewerHoldout)('$id is $expected', async entry => {
    const checked = await evaluate(entry);
    expect(checked).toEqual({ ...checked, approved: entry.expected === 'supported' });
    if (entry.expected === 'supported') {
      expect([SEMANTIC_READING_FORMAT, SEMANTIC_JUDGE_FORMAT, SEMANTIC_COUNTER_FORMAT].every(called)).toBe(true);
    }
  });

  it.each([
    ['primary', SEMANTIC_JUDGE_FORMAT, wrongPrimary],
    ['counter', SEMANTIC_COUNTER_FORMAT, wrongCounter]
  ] as const)('withholds an unsupported extra effect when only the %s review misses it', async (_name, format, reply) => {
    const result = await evaluate(find('unstated-extra-effect'), { [format]: reply });
    expect(called(SEMANTIC_JUDGE_FORMAT)).toBe(true);
    expect(called(SEMANTIC_COUNTER_FORMAT)).toBe(true);
    expect(result).toMatchObject({ stage: 'judgment', approved: false });
  });

  it('withholds a changed count even when both reviews vouch for it', async () => {
    const result = await evaluate(find('changed-duration'), {
      [SEMANTIC_JUDGE_FORMAT]: wrongPrimary, [SEMANTIC_COUNTER_FORMAT]: wrongCounter
    });
    expect(called(SEMANTIC_JUDGE_FORMAT)).toBe(true);
    expect(called(SEMANTIC_COUNTER_FORMAT)).toBe(true);
    expect(result).toMatchObject({ stage: 'judgment', approved: false });
  });

  it.each([
    ['reading', SEMANTIC_READING_FORMAT],
    ['primary review', SEMANTIC_JUDGE_FORMAT],
    ['counter-review', SEMANTIC_COUNTER_FORMAT]
  ])('withholds a supported claim when %s is malformed', async (_name, format) => {
    const result = await evaluate(find('positive-duration-paraphrase'), { [format]: () => ({ approved: true }) });
    expect(called(format)).toBe(true);
    expect(result).toMatchObject({ approved: false });
    expect(result.status).toMatch(/INVALID/u);
  });

  it.each([
    ['reading', SEMANTIC_READING_FORMAT],
    ['primary review', SEMANTIC_JUDGE_FORMAT],
    ['counter-review', SEMANTIC_COUNTER_FORMAT]
  ])('withholds a supported claim when %s returns no verdict', async (_name, format) => {
    const result = await evaluate(find('positive-duration-paraphrase'), { [format]: () => undefined });
    expect(called(format)).toBe(true);
    expect(result).toMatchObject({ status: 'UNAVAILABLE', approved: false });
  });
});
