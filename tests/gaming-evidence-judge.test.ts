import { afterEach, describe, expect, it, jest } from '@jest/globals';
import type OpenAI from 'openai';
import { assessGamingClearEvidence } from '../src/shared/gaming/gamingClearEvidence.js';
import { gamingCitedAnswerBlocks } from '../src/services/gamingAnswerIntegrity.js';
import { readRuntimeEnv, unsetRuntimeEnv, writeRuntimeEnv } from '../src/platform/runtime/env.js';

const dispatch = jest.fn<(...args: unknown[]) => Promise<unknown>>();
jest.unstable_mockModule('@services/gamingJudgeProvider.js', () => ({ requestGamingJudge: dispatch }));
const { checkGamingJudgment, prepareGamingJudgment, hasCurrentGamingJudgment, judgeGamingAnswer, gamingEvidenceJudgeRequired } =
  await import('../src/services/gamingEvidenceJudge.js');

const client = {} as OpenAI;
const flag = 'ARCANOS_GAMING_EVIDENCE_JUDGE';
const saved = readRuntimeEnv(flag);
const text = 'Meridian Reef guide. The floodgate opens only after both warning lights go dark. Rotate the brass wheel to raise it.';
const alt = 'Meridian Reef workshop. Turning a silver wheel lowers the service lift. The service lift cannot open a floodgate.';
function fixture() {
  const input = { game: 'Meridian Reef', mode: 'guide' as const, prompt: 'How do I open the floodgate?' };
  const sources = [text, alt].map((passage, i) => ({
    sourceId: 'guide-' + i, game: input.game, url: 'https://example.org/reef/' + i, sourceType: 'guide',
    fetchedAt: '2026-12-18T00:00:00.000Z', snippet: passage
  }));
  const knowledge = { context: '[Source 1]\n' + text + '\n[Source 2]\n' + alt, sources,
    evidence: sources.map((s, i) => ({ sourceId: s.sourceId, revisionId: 'revision-' + i, recordId: 'record-' + i,
      recordType: 'guide' as const, publicUrl: s.url, text: s.snippet, lexicalScore: 1, combinedScore: 1,
      provenance: { fetchedAt: s.fetchedAt } })) };
  const assessment = assessGamingClearEvidence(input, knowledge);
  return { knowledge, assessment, input, sources: structuredClone(sources),
    answer: 'Wait for both lamps to go out. Then turn the brass wheel to lift the gate. [1]',
    requiredSourceIds: ['guide-0'], qualifications: [] as string[] };
}

function setup() {
  const candidate = fixture();
  expect(candidate.assessment.decision).toBe('accept');
  const prepared = prepareGamingJudgment(candidate);
  expect(prepared).toBeDefined();
  const review = prepared!;
  const response = { binding: review.binding, answersRequest: true, preservesRequirements: true,
    claims: ['Wait for both lamps to go out.', 'Then turn the brass wheel to lift the gate.'].map((span, i) => ({
      block: 1, text: span, status: 'SUPPORTED', support: [{ passage: review.evidence[0].id,
        quote: i ? 'Rotate the brass wheel to raise it.' : 'The floodgate opens only after both warning lights go dark.' }]
    })) };
  return { candidate, review, response };
}

describe('Gaming semantic evidence authorization', () => {
  afterEach(() => {
    dispatch.mockReset();
    if (saved === undefined) unsetRuntimeEnv(flag);
    else writeRuntimeEnv(flag, saved);
  });

  it('has no implicit provider admission and the complete semantic decision can preserve a paraphrase', async () => {
    unsetRuntimeEnv(flag);
    expect(gamingEvidenceJudgeRequired()).toBe(false);
    writeRuntimeEnv(flag, 'required');
    expect(gamingEvidenceJudgeRequired()).toBe(true);
    const { candidate, review, response } = setup();
    expect(checkGamingJudgment(review, response)).toBe('SUPPORTED');
    dispatch.mockResolvedValue(response);
    const result = await judgeGamingAnswer(client, candidate, 500);
    expect(dispatch).toHaveBeenCalledTimes(1);
    expect(result.status).toBe('SUPPORTED');
    if (result.status !== 'SUPPORTED') throw new Error('wrong result');
    expect(hasCurrentGamingJudgment(result.proof, candidate)).toBe(true);
    expect(hasCurrentGamingJudgment(structuredClone(result.proof), candidate)).toBe(false);
    for (const mutate of [
      (c: ReturnType<typeof fixture>) => { c.answer += ' Plus a free boat. [1]'; },
      (c: ReturnType<typeof fixture>) => { c.input.prompt = 'Where is the lift?'; },
      (c: ReturnType<typeof fixture>) => { c.sources.reverse(); },
      (c: ReturnType<typeof fixture>) => { c.knowledge.evidence[0].revisionId = 'replaced'; },
      (c: ReturnType<typeof fixture>) => { c.knowledge.evidence[0].text = alt; },
      (c: ReturnType<typeof fixture>) => { c.assessment.contextFingerprint = 'a'.repeat(64); },
      (c: ReturnType<typeof fixture>) => { c.assessment.decision = 'reject'; }
    ]) {
      const edited = structuredClone(candidate);
      mutate(edited);
      expect(hasCurrentGamingJudgment(result.proof, edited)).toBe(false);
    }
  });

  it.each(['UNSUPPORTED', 'CONTRADICTED', 'INDETERMINATE', 'NOT_ASSESSED'])('withholds the whole bound answer on %s', async status => {
    const { candidate, response } = setup();
    response.claims[1].status = status;
    dispatch.mockResolvedValue(response);
    const observe = jest.fn();
    expect(await judgeGamingAnswer(client, candidate, 500, observe)).toEqual({ status });
    expect(observe.mock.calls).toEqual([[{ reason: status, claim: 2 }]]);
  });

  it('dispatches the same closed contract with explicit guidance for citation scope, context and omissions', async () => {
    const { candidate, response } = setup();
    dispatch.mockResolvedValue(response);
    const observe = jest.fn();
    const result = await judgeGamingAnswer(client, candidate, 500, observe);
    expect(result.status).toBe('SUPPORTED');
    expect(observe).not.toHaveBeenCalled();
    expect(dispatch).toHaveBeenCalledTimes(1);
    const { instructions, data } = dispatch.mock.calls[0][1] as { instructions: string; data: string };
    expect(instructions).toContain('UNSUPPORTED as cited');
    expect(instructions).toContain('dependent affirmation or denial');
    expect(instructions).toContain('independently testable alternatives');
    expect(instructions).toContain('SUPPORTED or CONTRADICTED');
    expect(instructions).toContain('antecedents');
    expect(instructions).toContain('omitted prerequisite');
    expect(instructions).toContain('independently of accuracy');
    expect(instructions).not.toContain(candidate.input.game);
    expect(JSON.parse(data)).toMatchObject({ binding: response.binding, blocks: [{ citations: [1] }] });
  });

  it('separates invalid schema, stale binding, coverage and incomplete answers without exposing raw fields', () => {
    const { review, response } = setup();
    const [first, second] = response.claims;
    for (const [change, status, diagnostic] of [
      [{ privateField: 'private-value' }, 'INVALID_VERDICT', { reason: 'VERDICT_SCHEMA' }],
      [{ claims: [first, { ...second, status: 'private-value' }] }, 'INVALID_VERDICT', { reason: 'VERDICT_SCHEMA', claim: 2 }],
      [{ binding: 'private-value' }, 'INVALID_VERDICT', { reason: 'BINDING_MISMATCH' }],
      [{ claims: [] }, 'INVALID_VERDICT', { reason: 'INVALID_CLAIM_COUNT' }],
      [{ claims: [first] }, 'INCOMPLETE_CLAIMS', { reason: 'INCOMPLETE_CLAIMS' }],
      [{ claims: [first, first] }, 'INCOMPLETE_CLAIMS', { reason: 'CLAIM_TEXT_MISMATCH', claim: 2 }],
      [{ claims: [first, second, { ...second, block: 2 }] }, 'INVALID_VERDICT', { reason: 'BLOCK_ORDER', claim: 3 }],
      [{ answersRequest: false }, 'INCOMPLETE_ANSWER', { reason: 'INCOMPLETE_REQUEST' }],
      [{ preservesRequirements: false }, 'INCOMPLETE_ANSWER', { reason: 'REQUIREMENTS_LOST' }]
    ] as const) {
      const observe = jest.fn();
      expect(checkGamingJudgment(review, { ...response, ...change }, observe)).toBe(status);
      expect(observe.mock.calls).toEqual([[diagnostic]]);
    }
  });

  it('distinguishes absent proof, source swaps and altered quotations at the first failing claim', () => {
    const { review, response } = setup();
    const [first, second] = response.claims;
    const { passage } = second.support[0];
    for (const [support, reason] of [
      [[], 'MISSING_PROOF'],
      [Array(9).fill(second.support[0]), 'REFERENCE_LIMIT'],
      [[{ passage: 'private-passage', quote: text }], 'UNKNOWN_PASSAGE'],
      [[{ passage: review.evidence[1].id, quote: alt }], 'WRONG_CITED_SOURCE'],
      [[{ passage, quote: '' }], 'MISSING_QUOTE'],
      [[{ passage, quote: 'private-altered-quote' }], 'QUOTE_MISMATCH']
    ] as const) {
      const observe = jest.fn();
      const changed = { ...response, claims: [first, { ...second, support }] };
      expect(checkGamingJudgment(review, changed, observe)).toBe('EVIDENCE_BINDING');
      expect(observe.mock.calls).toEqual([[{ reason, claim: 2 }]]);
    }
  });

  it('requires every cited source even when the first already substantiates the answer', () => {
    const { candidate, response } = setup();
    const review = prepareGamingJudgment({ ...candidate, answer: candidate.answer + '[2]' })!;
    const observe = jest.fn();
    expect(checkGamingJudgment(review, { ...response, binding: review.binding }, observe)).toBe('EVIDENCE_BINDING');
    expect(observe.mock.calls).toEqual([[{ reason: 'UNACCOUNTED_CITATION' }]]);
  });

  it('rejects missing or duplicated spans, false quotations, source swaps and a stale or incomplete verdict', () => {
    const { review, response } = setup();
    const [a, b] = response.claims;
    const other = review.evidence[1];
    for (const changed of [
      {}, { ...response, extra: true }, { ...response, binding: 'stale' },
      { ...response, answersRequest: false }, { ...response, preservesRequirements: false },
      ...[[], [a], [b], [b, a], [a, a, b], [a, { ...b, block: 2 }], [a, { ...b, support: [] }],
        [a, { ...b, support: [{ passage: other.id, quote: alt }] }],
        [a, { ...b, support: [{ passage: review.evidence[0].id, quote: alt }] }],
        [a, { ...b, support: [{ passage: 'forged', quote: text }] }]
      ].map(claims => ({ ...response, claims }))
    ]) expect(checkGamingJudgment(review, changed)).not.toBe('SUPPORTED');
  });

  it('gives no credit for unavailable, exhausted or late responses', async () => {
    const { candidate, response } = setup();
    expect(await judgeGamingAnswer(client, candidate, 0)).toEqual({ status: 'NOT_ASSESSED' });
    expect(dispatch).not.toHaveBeenCalled();
    dispatch.mockResolvedValue(undefined);
    expect(await judgeGamingAnswer(client, candidate, 500)).toEqual({ status: 'UNAVAILABLE' });
    const clock = jest.spyOn(Date, 'now').mockReturnValue(100);
    try {
      dispatch.mockImplementation(async () => { clock.mockReturnValue(600); return response; });
      expect(await judgeGamingAnswer(client, candidate, 500)).toEqual({ status: 'UNAVAILABLE' });
    } finally { clock.mockRestore(); }
  });

  it('rejects incomplete citations before dispatch and excludes only the actual leading notice', async () => {
    const { candidate } = setup();
    const notice = 'Source date only. No live patch verification.';
    expect(gamingCitedAnswerBlocks(notice + '\n\n' + candidate.answer, [notice])).toEqual([
      { block: 1, text: candidate.answer.slice(0, -4), citations: [1] }
    ]);
    expect(gamingCitedAnswerBlocks('One [1]. Two [2]', [])?.map(b => b.citations)).toEqual([[1], [2]]);
    for (const answer of ['[1]', 'Uncited.\n\nFact [1]', 'Fancy `[1]`', 'Fact [1] Another fact.',
      'Wrong [3]', 'Another guide [2]', notice + '\n\nFact [1]\n\nNo proof.']) {
      expect(await judgeGamingAnswer(client, { ...candidate, answer }, 500)).toEqual({ status: 'NOT_ASSESSED' });
    }
    expect(dispatch).not.toHaveBeenCalled();
  });
});
