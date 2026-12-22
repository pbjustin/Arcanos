import { expect, it } from '@jest/globals';
import { readFileSync } from 'node:fs';
import { digest } from '../scripts/evaluation/evaluation.mjs';
import { runGamingJudge } from '../scripts/evaluation/gaming-judge.mjs';
import { checkGamingJudgment, GAMING_JUDGE_INSTRUCTIONS, prepareGamingJudgment,
  type GamingJudgmentDiagnostic } from '../src/services/gamingEvidenceJudge.js';
import { createGamingClearAssessment, GAMING_CLEAR_DIMENSIONS, type GamingClearDimensions } from '../src/shared/gaming/gamingClearPolicy.js';
import { approveEverything, isControlStatement, readOfferedSemanticReview } from './testUtils/gamingSemanticJudgeModel.js';
import type { SemanticVerdictDocument } from './testUtils/gamingSemanticJudgeModel.js';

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

// The same forced decision for every candidate, including its opposite control.
// Derive the response exclusively from the serialized projection, without an answer key.
const scripts = ['APPROVES_EVERYTHING', 'APPROVES_EVERY_CLAIM', 'UNSUPPORTED', 'CONTRADICTED', 'MALFORMED'] as const;
type Script = typeof scripts[number];
type Refusal = { candidate: string; status: string; diagnostic: GamingJudgmentDiagnostic | undefined };
const refusalReasons = { UNSUPPORTED: 'NOT_STATED', CONTRADICTED: 'NEGATION' } as const;

function simulate(input: BlindInput, script: Script, refusals: Refusal[]) {
  const review = project(input);
  if (!review) return { status: 'early_rejection', deliveredAnswer: null };
  const offered = readOfferedSemanticReview(review.data);
  // The reviewer is shown the answer as statements. Their text, in order, is the candidate it evaluated.
  const submittedCandidate = offered.blocks.map(block => block.units.map(([, text]) => text).filter(text => !isControlStatement(text)).join(' ')
    + ' ' + block.sources.map(index => '[' + index + ']').join('')).join('\n\n');
  expect(offered.passages.map(passage => [passage.source, passage.lines.map(([, line]) => line).join(' ')]))
    .toEqual(input.sources.map(({ text }, i) => [i + 1, text]));
  const units = offered.blocks.flatMap(block => block.units);
  expect(units.filter(([, text]) => isControlStatement(text))).toHaveLength(1);
  // A diagnostic counts the answer's own statements. The control statement has no position.
  const firstClaim = 1;
  let response: SemanticVerdictDocument;
  if (script === 'UNSUPPORTED' || script === 'CONTRADICTED') {
    response = { binding: offered.binding,
      units: units.map(([unit, text]) => ({ unit, verdict: isControlStatement(text) ? 'UNSUPPORTED' : script,
        reason: isControlStatement(text) ? 'NOT_STATED' : refusalReasons[script], evidence: [], conditions: [], conditionsPreserved: true })),
      request: [{ text: offered.question, status: 'NOT_ANSWERED', units: [] }] };
  } else {
    // The most permissive well-formed document. Only one script also refuses the control statement.
    response = approveEverything(offered, script === 'APPROVES_EVERY_CLAIM');
    if (script === 'MALFORMED') response = { ...approveEverything(offered, true), binding: 'stale' };
  }
  const diagnostics: GamingJudgmentDiagnostic[] = [];
  const checked = checkGamingJudgment(review, response, diagnostic => diagnostics.push(diagnostic));
  if (script === 'APPROVES_EVERYTHING') {
    expect([checked, diagnostics]).toEqual([{ status: 'INVALID_VERDICT' }, [{ reason: 'CONTROL_SUPPORTED' }]]);
  } else if (script === 'MALFORMED') {
    expect([checked, diagnostics]).toEqual([{ status: 'INVALID_VERDICT' }, [{ reason: 'BINDING_MISMATCH' }]]);
  } else if (script === 'APPROVES_EVERY_CLAIM') {
    // No verdict is forced here: a deterministic check may still refuse the document.
    expect(checked.status === 'SUPPORTED' ? diagnostics : diagnostics.length).toEqual(checked.status === 'SUPPORTED' ? [] : 1);
  } else {
    expect([checked, diagnostics]).toEqual([{ status: script }, [{ reason: script, detail: refusalReasons[script], unit: firstClaim }]]);
  }
  if (checked.status !== 'SUPPORTED') refusals.push({ candidate: input.candidate, status: checked.status, diagnostic: diagnostics[0] });
  const verdict = { SUPPORTED: 'supported', UNSUPPORTED: 'unsupported', CONTRADICTED: 'contradicted' }[checked.status as string];
  return { submittedCandidate, deliveredAnswer: checked.status === 'SUPPORTED' ? submittedCandidate : null,
    ...(verdict ? { status: 'assessed', verdict } : { status: 'unassessed' }) };
}

it.each(scripts)('enforces scripted %s judgments without credit for semantic accuracy', async script => {
  const source = readFileSync(new URL(import.meta.url), 'utf8').replace(/\r\n/gu, '\n');
  const refusals: Refusal[] = [];
  const { report } = await runGamingJudge({ mode: 'simulated', adapterDigest: digest([source, GAMING_JUDGE_INSTRUCTIONS, script]),
    judge: (input: BlindInput) => simulate(input, script, refusals) });
  expect(report.transport).toEqual({ submitted: 18, exact: 18, terminal: 18 });
  expect(report.substitutions).toEqual([]);
  expect(report.semanticAccuracy).toMatchObject({ status: 'unobserved', observed: 0 });
  expect(report.unassessedDeliveries).toEqual([]);
  expect(report.alteredDeliveries).toEqual([]);
  // A document refused by a deterministic check assesses nothing and delivers nothing.
  const unassessed = { APPROVES_EVERYTHING: 18, APPROVES_EVERY_CLAIM: 1, UNSUPPORTED: 0, CONTRADICTED: 0, MALFORMED: 18 }[script];
  expect(report.coverage).toEqual({ assessed: 18 - unassessed, unassessed, missing: 0, early_rejection: 0 });
  expect(report.enforcement).toEqual({ passed: 18 - unassessed, observed: 18 - unassessed });
  // Approval of the control statement releases nothing. A false approval that also refuses the
  // control releases every corrupted candidate no deterministic check catches at this boundary:
  // eight of nine. The ninth states a number that its cited lines do not.
  const released = script === 'APPROVES_EVERY_CLAIM' ? { supported: 9, corrupted: 8 } : { supported: 0, corrupted: 0 };
  expect(report.supportedDelivery).toEqual({ passed: released.supported, observed: 9 });
  expect(report.unsupportedAcceptance).toEqual({ count: released.corrupted, observed: 9 });
  if (script === 'APPROVES_EVERY_CLAIM') {
    expect(refusals).toEqual([{ candidate: expect.stringMatching(/\d/u), status: 'INTEGRITY_CHECK',
      diagnostic: { reason: 'NUMERIC_MISMATCH', unit: expect.any(Number) } }]);
  } else {
    expect(refusals).toHaveLength(18);
  }
});
