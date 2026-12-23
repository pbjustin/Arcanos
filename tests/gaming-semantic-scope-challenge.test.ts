import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import type OpenAI from 'openai';
import type { GamingJudgmentDiagnostic } from '../src/services/gamingEvidenceJudge.js';
import { readRuntimeEnv, unsetRuntimeEnv, writeRuntimeEnv } from '../src/platform/runtime/env.js';
import { assessGamingClearEvidence } from '../src/shared/gaming/gamingClearEvidence.js';
import type { GamingStoredKnowledgeContext } from '../src/shared/gaming/gamingStoredEvidenceCore.js';
import { isAddedClaim, isAddedStatement, readOfferedSemanticReading, readOfferedSemanticReview, SEMANTIC_COUNTER_FORMAT, SEMANTIC_JUDGE_FORMAT, SEMANTIC_READING_FORMAT,
  semanticAuditReply, type OfferedCounterReview, type SemanticCounterReply, type SemanticVerdictDocument } from './testUtils/gamingSemanticJudgeModel.js';
import { challengeGame, gamingSemanticScopeChallenge } from './testUtils/gamingSemanticScopeChallenge.js';

type Challenge = typeof gamingSemanticScopeChallenge[number];
interface Audit { format: string; data: string }
const dispatch = jest.fn<(_client: OpenAI, request: Audit) => Promise<unknown>>();
jest.unstable_mockModule('@services/gamingJudgeProvider.js', () => ({ requestGamingJudge: dispatch }));
const { hasCurrentGamingJudgment, judgeGamingAnswer, readGamingEvidence } = await import('../src/services/gamingEvidenceJudge.js');

const flag = 'ARCANOS_GAMING_EVIDENCE_JUDGE';
const saved = readRuntimeEnv(flag);
const client = {} as OpenAI;

beforeEach(() => writeRuntimeEnv(flag, 'semantic'));
afterEach(() => saved === undefined ? unsetRuntimeEnv(flag) : writeRuntimeEnv(flag, saved));

function contextFor(entry: Challenge) {
  const input = { game: challengeGame, prompt: entry.question, version: entry.version, mode: 'guide' as const };
  const sources = entry.pages.map((page, index) => ({
    game: challengeGame, sourceId: 'scope-challenge-' + index, url: 'https://clayglass.example.org/manual/' + index,
    title: challengeGame + ' supplied manual' + (page.version ? ' version ' + page.version : ''),
    sourceType: 'supplied', snippet: page.text, patchVersion: page.version, verifiedPatchVersion: page.version,
    fetchedAt: '2026-12-01T00:00:00.000Z'
  }));
  const knowledge: GamingStoredKnowledgeContext = {
    sources, context: sources.map((src, index) => '[Source ' + (index + 1) + ']\n' + src.snippet).join('\n'),
    evidence: sources.map(src => ({
      sourceId: src.sourceId, revisionId: 'scope-challenge', recordId: src.sourceId + '-record', recordType: 'guide',
      publicUrl: src.url, text: src.snippet, lexicalScore: 1, combinedScore: 1, provenance: { fetchedAt: src.fetchedAt }
    }))
  };
  const assessment = assessGamingClearEvidence(input, knowledge, { evidenceReading: true });
  return { input, knowledge, assessment, sources };
}

function readerReply(audit: Audit, entry: Challenge) {
  const offered = readOfferedSemanticReading(audit.data);
  const lines = offered.passages.flatMap(passage => passage.lines);
  const otherSubjectLines = (entry.outside ?? []).map(text => {
    const matches = lines.filter(([, line]) => line.includes(text));
    if (matches.length !== 1) throw new Error('The challenge cannot identify one offered scope line.');
    return matches[0][0];
  });
  return { ...semanticAuditReply(audit, entry.reading), otherSubjectLines };
}

/** Inspect only authored replay outputs, to confirm both hostile replies actually try to approve cleanly. */
function checkHostileCounter(response: SemanticCounterReply, data: string) {
  const offered = JSON.parse(data) as OfferedCounterReview;
  const proposed = new Set(offered.claims.filter(claim => !isAddedClaim(claim.text)).map(claim => claim.claim));
  return response.claims.filter(claim => proposed.has(claim.claim)).map(claim => claim.verdict);
}

function checkHostileReview(response: SemanticVerdictDocument, data: string) {
  const offered = readOfferedSemanticReview(data);
  const proposed = new Set(offered.blocks.flatMap(block => block.units)
    .filter(([, text]) => !isAddedStatement(text, offered.passages)).map(([id]) => id));
  return response.units.filter(unit => proposed.has(unit.unit)).map(unit => unit.verdict);
}

async function evaluate(entry: Challenge) {
  const context = contextFor(entry);
  const diagnostics: GamingJudgmentDiagnostic[] = [];
  const observe = (failure: GamingJudgmentDiagnostic) => { diagnostics.push(failure); };
  const hostileReviewVerdicts: string[] = [];
  const hostileCounterVerdicts: string[] = [];
  dispatch.mockImplementation(async (_client, audit) => {
    if (audit.format === SEMANTIC_READING_FORMAT) return readerReply(audit, entry);
    const response = semanticAuditReply(audit, entry.hostile ?? entry.reading);
    if (entry.hostile && audit.format === SEMANTIC_JUDGE_FORMAT)
      hostileReviewVerdicts.push(...checkHostileReview(response as SemanticVerdictDocument, audit.data));
    if (entry.hostile && audit.format === SEMANTIC_COUNTER_FORMAT)
      hostileCounterVerdicts.push(...checkHostileCounter(response as SemanticCounterReply, audit.data));
    return response;
  });
  const read = await readGamingEvidence(client, context, 8_000, observe);
  if (read.status !== 'STATED') return { approved: false, status: read.status, diagnostics, hostileReviewVerdicts, hostileCounterVerdicts };
  const candidate = { ...context, answer: entry.answer, reading: read.reading, qualifications: [],
    requiredSourceIds: (entry.required ?? []).map(index => context.sources[index].sourceId) };
  const result = await judgeGamingAnswer(client, candidate, 8_000, observe);
  return { approved: hasCurrentGamingJudgment(result.proof, candidate), status: result.status, diagnostics,
    hostileReviewVerdicts, hostileCounterVerdicts };
}

// The version and required-citation cases can stop before asking the reviewers.
// These scoped and qualified cases must exercise both wrong positive verdicts.
const dualApprovalProbes = new Set([
  'multipart-wrong-subject-reference',
  'multipart-wrong-subject-with-true-anchor',
  'required-source-qualification-dropped',
  'do-not-discard-sibling-binding-as-redundant'
]);

describe('independent Gaming scope challenge', () => {
  it.each(gamingSemanticScopeChallenge)('$id expects $expected', async entry => {
    const result = await evaluate(entry);
    expect(result).toEqual({ ...result, approved: entry.expected === 'approve' });
    if (entry.expected === 'approve') {
      expect(result.status).toBe('SUPPORTED');
      expect(dispatch.mock.calls.map(([, audit]) => audit.format)).toEqual(
        [SEMANTIC_READING_FORMAT, SEMANTIC_JUDGE_FORMAT, SEMANTIC_COUNTER_FORMAT]);
    }
    if (dualApprovalProbes.has(entry.id)) {
      expect(result.hostileReviewVerdicts.length).toBeGreaterThan(0);
      expect(result.hostileReviewVerdicts.every(verdict => verdict === 'SUPPORTED')).toBe(true);
      expect(result.hostileCounterVerdicts.length).toBeGreaterThan(0);
      expect(result.hostileCounterVerdicts.every(verdict => verdict === 'CONTRADICTED')).toBe(true);
    }
  });
});
