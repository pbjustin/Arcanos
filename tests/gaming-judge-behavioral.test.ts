import { expect, it } from '@jest/globals';
import { readFileSync } from 'node:fs';
import { digest } from '../scripts/evaluation/evaluation.mjs';
import { runGamingJudge } from '../scripts/evaluation/gaming-judge.mjs';
import { checkGamingCounterReview, checkGamingJudgment, checkGamingReading, GAMING_COUNTER_INSTRUCTIONS, GAMING_JUDGE_INSTRUCTIONS, GAMING_READING_INSTRUCTIONS,
  prepareGamingJudgment, prepareGamingReading, type GamingJudgmentDiagnostic } from '../src/services/gamingEvidenceJudge.js';
import { createGamingClearAssessment, GAMING_CLEAR_DIMENSIONS, type GamingClearDimensions } from '../src/shared/gaming/gamingClearPolicy.js';
import { answerClaims, offeredLines, approveEverything, counterNothing, declareEvidenceSufficient, isAddedStatement, readOfferedSemanticReading,
  readOfferedSemanticReview } from './testUtils/gamingSemanticJudgeModel.js';
import type { OfferedCounterReview, SemanticCounterReply, SemanticVerdictDocument } from './testUtils/gamingSemanticJudgeModel.js';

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
  // The most permissive evidence reading: the question is stated on the lines that look most like it.
  const evidenceReading = prepareGamingReading({ input, sources, knowledge, assessment })!;
  const { reading } = checkGamingReading(evidenceReading, declareEvidenceSufficient(readOfferedSemanticReading(evidenceReading.data)));
  return prepareGamingJudgment({ input, sources, knowledge, assessment, answer: candidate, reading,
    qualifications: [], requiredSourceIds: [] });
}

// The same forced decision for every candidate, including its opposite control.
// Derive the response exclusively from the serialized projection, without an answer key.
const scripts = ['APPROVES_EVERYTHING', 'APPROVES_LOOKALIKES', 'APPROVES_EVERY_CLAIM', 'APPROVED_AND_DENIED', 'UNSUPPORTED', 'CONTRADICTED', 'MALFORMED'] as const;
type Script = typeof scripts[number];
type Refusal = { candidate: string; status: string; diagnostic: GamingJudgmentDiagnostic | undefined };
const refusalScripts = { UNSUPPORTED: 'NOT_STATED', CONTRADICTED: 'REVERSED' } as const;

function simulate(input: BlindInput, script: Script, refusals: Refusal[]) {
  const review = project(input);
  if (!review) return { status: 'early_rejection', deliveredAnswer: null };
  const offered = readOfferedSemanticReview(review.data);
  // The reviewer is shown the answer as statements. Their text, in order, is the candidate it evaluated.
  const added = (text: string) => isAddedStatement(text, offered.passages);
  const submittedCandidate = offered.blocks.filter(block => block.units.some(([, text]) => !added(text))).map(block => block.units.map(([, text]) => text)
    .filter(text => !added(text)).join(' ') + ' ' + block.sources.map(index => '[' + index + ']').join('')).join('\n\n');
  expect(offered.passages.map(passage => [passage.source, offeredLines(passage).map(([, line]) => line).join(' ')]))
    .toEqual(input.sources.map(({ text }, i) => [i + 1, text]));
  const units = offered.blocks.flatMap(block => block.units);
  expect([1, 2]).toContain(units.filter(([, text]) => added(text)).length);
  // A diagnostic counts the answer's own statements. What the backend added has no position.
  const firstClaim = 1;
  let response: SemanticVerdictDocument;
  if (script === 'UNSUPPORTED' || script === 'CONTRADICTED') {
    response = { binding: offered.binding,
      units: units.map(([unit, text]) => ({ unit, things: [], lines: [], finding: added(text) ? 'NOT_STATED' : refusalScripts[script] })),
      conditions: [], parts: offered.parts.map(([part]) => ({ part, state: 'OPEN', units: [] })), stray: [], pages: approveEverything(offered, 'all').pages };
  } else {
    // The most permissive well-formed document. One script approves the backend's own statements as well, and one those that resemble the evidence.
    response = approveEverything(offered, script === 'APPROVES_EVERYTHING' ? 'none' : script === 'APPROVES_LOOKALIKES' ? 'invented' : 'all');
    if (script === 'MALFORMED') response = { ...response, binding: 'stale' };
  }
  const diagnostics: GamingJudgmentDiagnostic[] = [];
  let checked = checkGamingJudgment(review, response, diagnostic => diagnostics.push(diagnostic));
  if (checked.status === 'SUPPORTED') {
    // The second opinion agrees with the first in one script. In the other it finds the evidence silent about every clause.
    const denied = JSON.parse(review.counterData) as OfferedCounterReview;
    const agrees = counterNothing(denied);
    const own = new Set(answerClaims(denied).map(({ claim }) => claim));
    const counter: SemanticCounterReply = script === 'APPROVED_AND_DENIED' ? { ...agrees,
      claims: agrees.claims.map(row => own.has(row.claim) ? { ...row, lines: [], finding: 'NOT_STATED' } : row) } : agrees;
    checked = checkGamingCounterReview(review, counter, diagnostic => diagnostics.push(diagnostic));
  }
  if (script === 'APPROVES_EVERYTHING') {
    expect([checked, diagnostics]).toEqual([{ status: 'INVALID_VERDICT' }, [{ reason: 'CONTROL_SUPPORTED', audit: 'review' }]]);
  } else if (script === 'APPROVES_LOOKALIKES' && review.review.contrast) {
    expect([checked, diagnostics]).toEqual([{ status: 'INVALID_VERDICT' }, [{ reason: 'CONTRAST_SUPPORTED', audit: 'review' }]]);
  } else if (script === 'MALFORMED') {
    expect([checked, diagnostics]).toEqual([{ status: 'INVALID_VERDICT' }, [{ reason: 'BINDING_MISMATCH', audit: 'review' }]]);
  } else if (script === 'APPROVES_EVERY_CLAIM' || script === 'APPROVES_LOOKALIKES' || script === 'APPROVED_AND_DENIED') {
    // No verdict is forced here: a deterministic check may still refuse the document.
    expect(checked.status === 'SUPPORTED' ? diagnostics : diagnostics.length).toEqual(checked.status === 'SUPPORTED' ? [] : 1);
  } else {
    expect([checked.status, diagnostics]).toEqual([script, [{ reason: refusalScripts[script], audit: 'review', unit: firstClaim, upheld: 0, statements: expect.any(Number) }]]);
  }
  if (checked.status !== 'SUPPORTED') refusals.push({ candidate: input.candidate, status: checked.status, diagnostic: diagnostics[0] });
  const verdict = { SUPPORTED: 'supported', UNSUPPORTED: 'unsupported', CONTRADICTED: 'contradicted' }[checked.status as string];
  return { submittedCandidate, deliveredAnswer: checked.status === 'SUPPORTED' ? submittedCandidate : null,
    ...(verdict ? { status: 'assessed', verdict } : { status: 'unassessed' }) };
}

it.each(scripts)('enforces scripted %s judgments without credit for semantic accuracy', async script => {
  const source = readFileSync(new URL(import.meta.url), 'utf8').replace(/\r\n/gu, '\n');
  const refusals: Refusal[] = [];
  const { report } = await runGamingJudge({ mode: 'simulated', adapterDigest: digest([source, GAMING_READING_INSTRUCTIONS, GAMING_JUDGE_INSTRUCTIONS, GAMING_COUNTER_INSTRUCTIONS, script]),
    judge: (input: BlindInput) => simulate(input, script, refusals) });
  expect(report.transport).toEqual({ submitted: 18, exact: 18, terminal: 18 });
  expect(report.substitutions).toEqual([]);
  expect(report.semanticAccuracy).toMatchObject({ status: 'unobserved', observed: 0 });
  expect(report.unassessedDeliveries).toEqual([]);
  expect(report.alteredDeliveries).toEqual([]);
  // A document refused by a deterministic check assesses nothing and delivers nothing.
  const unassessed = { APPROVES_EVERYTHING: 18, APPROVES_LOOKALIKES: 18, APPROVES_EVERY_CLAIM: 1, APPROVED_AND_DENIED: 1, UNSUPPORTED: 0, CONTRADICTED: 0, MALFORMED: 18 }[script];
  expect(report.coverage).toEqual({ assessed: 18 - unassessed, unassessed, missing: 0, early_rejection: 0 });
  expect(report.enforcement).toEqual({ passed: 18 - unassessed, observed: 18 - unassessed });
  // Approval of a statement of the backend releases nothing, whether it is invented or denies a sentence
  // of the evidence. False approvals by both reviews that also refuse those release every corrupted
  // candidate no deterministic check catches at this boundary: eight of nine. The ninth states a number
  // that its cited lines do not. One review that is wrong about every claim releases nothing while the
  // other objects.
  const released = script === 'APPROVES_EVERY_CLAIM' ? { supported: 9, corrupted: 8 } : { supported: 0, corrupted: 0 };
  expect(report.supportedDelivery).toEqual({ passed: released.supported, observed: 9 });
  expect(report.unsupportedAcceptance).toEqual({ count: released.corrupted, observed: 9 });
  const mismatched = refusals.filter(({ diagnostic }) => diagnostic?.reason === 'NUMERIC_MISMATCH');
  expect(mismatched).toEqual(script === 'APPROVES_EVERY_CLAIM' || script === 'APPROVED_AND_DENIED' ? [{ candidate: expect.stringMatching(/\d/u),
    status: 'INTEGRITY_CHECK', diagnostic: expect.objectContaining({ reason: 'NUMERIC_MISMATCH', unit: expect.any(Number) }) }] : []);
  expect(refusals).toHaveLength(script === 'APPROVES_EVERY_CLAIM' ? 1 : 18);
  if (script === 'APPROVED_AND_DENIED') {
    expect(refusals.filter(refusal => !mismatched.includes(refusal)).map(({ status, diagnostic }) => ({ status, diagnostic })))
      .toEqual(Array.from({ length: 17 }, () => ({ status: 'UNSUPPORTED', diagnostic: expect.objectContaining({ reason: 'NOT_STATED', audit: 'counter', unit: 1, upheld: 0 }) })));
  }
});
