import { expect, it } from '@jest/globals';
import { readFileSync } from 'node:fs';
import { digest } from '../scripts/evaluation/evaluation.mjs';
import { runGamingJudge } from '../scripts/evaluation/gaming-judge.mjs';
import { checkGamingJudgment, GAMING_JUDGE_INSTRUCTIONS, prepareGamingJudgment } from '../src/services/gamingEvidenceJudge.js';
import { createGamingClearAssessment, GAMING_CLEAR_DIMENSIONS, type GamingClearDimensions } from '../src/shared/gaming/gamingClearPolicy.js';

type BlindInput = {
  game: string;
  question: string;
  candidate: string;
  sources: Array<{ url: string; title: string; text: string }>;
};

// This fixture starts at the judge boundary with synthetic admitted evidence.
// Source acquisition, CLEAR quality and MCP delivery have separate measurements.
function project({ game, question, candidate, sources: pages }: BlindInput) {
  const input = { game, prompt: question, mode: 'guide' as const };
  const fetchedAt = '2026-12-18T00:00:00.000Z';
  const sources = pages.map(({ url, title, text }, i) => ({
    sourceId: 'fixture-' + i, game, url, title, sourceType: 'guide', snippet: text, fetchedAt
  }));
  const evidence = sources.map(source => ({
    sourceId: source.sourceId, publicUrl: source.url, revisionId: digest(source), recordId: source.sourceId + '-record',
    recordType: 'guide' as const, provenance: { fetchedAt }, text: source.snippet, lexicalScore: 1, combinedScore: 1
  }));
  const evidenceRefs = evidence.map(row => row.recordId);
  const assessment = createGamingClearAssessment({
    profile: 'evidence', questionProfile: 'explanation', subjectId: 'fixture',
    contextFingerprint: digest(input), subjectHash: digest(evidence), evidenceRefs,
    gates: { identity: 'verified', security: 'verified', provenance: 'verified', freshness: 'not_applicable',
      compatibility: 'verified', claimSupport: 'verified' },
    dimensions: Object.fromEntries(GAMING_CLEAR_DIMENSIONS.map(name => [name, {
      status: 'evaluated', score: 5, reasonCodes: [], evidenceRefs, unresolvedFacts: []
    }])) as GamingClearDimensions
  });
  const knowledge = { sources, evidence, context: evidence.map(row => row.text).join('\n\n') };
  return prepareGamingJudgment({ input, sources, knowledge, assessment, answer: candidate,
    qualifications: [], requiredSourceIds: [] });
}

type Projection = {
  binding: string;
  blocks: Array<{ block: number; text: string; citations: number[] }>;
  passages: Array<{ id: string; sourceNumber: number; text: string }>;
};

// The same forced decision for every candidate, including its opposite control.
// Derive the response exclusively from the serialized projection, without an answer key.
const scripts = ['SUPPORTED', 'UNSUPPORTED', 'CONTRADICTED', 'MALFORMED'] as const;
function simulate(input: BlindInput, script: typeof scripts[number]) {
  const review = project(input);
  if (!review) return { status: 'early_rejection', deliveredAnswer: null };
  const { binding, blocks, passages } = JSON.parse(review.data) as Projection;
  const submittedCandidate = blocks.map(block =>
    block.text + ' ' + block.citations.map(index => '[' + index + ']').join('')).join('\n\n');
  expect(passages.map(({ sourceNumber, text }) => [sourceNumber, text]))
    .toEqual(input.sources.map(({ text }, i) => [i + 1, text]));
  const malformed = script === 'MALFORMED';
  const response = {
    binding, answersRequest: true, preservesRequirements: true,
    claims: blocks.flatMap(block => block.text.split(/(?<=[.!?])\s+/u).map(text => ({
      block: block.block, text, status: malformed ? 'SUPPORTED' : script,
      support: passages.filter(p => block.citations.includes(p.sourceNumber))
        .map(p => ({ passage: p.id, quote: p.text }))
    })))
  };
  const checked = checkGamingJudgment(review, malformed ? { ...response, binding: 'stale' } : response);
  expect(checked).toBe(malformed ? 'INVALID_VERDICT' : script);
  return { submittedCandidate, deliveredAnswer: checked === 'SUPPORTED' ? submittedCandidate : null,
    ...(malformed ? { status: 'unassessed' } : { status: 'assessed', verdict: script.toLowerCase() }) };
}

it.each(scripts)('enforces scripted %s judgments without credit for semantic accuracy', async script => {
  const source = readFileSync(new URL(import.meta.url), 'utf8').replace(/\r\n/gu, '\n');
  const { report } = await runGamingJudge({ mode: 'simulated', adapterDigest: digest([source, GAMING_JUDGE_INSTRUCTIONS, script]),
    judge: (input: BlindInput) => simulate(input, script) });
  expect(report.transport).toEqual({ submitted: 18, exact: 18, terminal: 18 });
  expect(report.semanticAccuracy).toMatchObject({ status: 'unobserved', observed: 0 });
  expect(report.unassessedDeliveries).toEqual([]);
  expect(report.alteredDeliveries).toEqual([]);
  expect(report.coverage.unassessed).toBe(script === 'MALFORMED' ? 18 : 0);
  const assessed = script === 'MALFORMED' ? 0 : 18;
  expect(report.enforcement).toEqual({ passed: assessed, observed: assessed });
  // A well-formed false approval can release every corrupted candidate at this boundary.
  const released = script === 'SUPPORTED' ? 9 : 0;
  expect(report.supportedDelivery).toEqual({ passed: released, observed: 9 });
  expect(report.unsupportedAcceptance).toEqual({ count: released, observed: 9 });
});
