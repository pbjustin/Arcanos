import { readFileSync } from 'node:fs';
import { describe, expect, it, jest } from '@jest/globals';
import { benchmarkContext } from '../scripts/live-validation-semantic-evidence-reviewer.mjs';
import { checkGamingCounterReview, checkGamingJudgment, checkGamingReading, prepareGamingJudgment,
  prepareGamingReading } from '../src/services/gamingEvidenceJudge.js';
import { gamingSourceScopeLines } from '../src/shared/gaming/gamingJudgeEvidence.js';
import { GAMING_QUESTION_READ } from '../src/shared/gaming/gamingPlayerContext.js';
import { gamingSemanticLaneEligible } from '../src/shared/gaming/gamingSemanticLane.js';
import type { SemanticReadingDocument } from '../src/shared/evidence/semanticReading.js';
import { counterAuthoredReading, judgeAuthoredReading, readOfferedSemanticReview,
  type AuthoredReading, type OfferedCounterReview } from './testUtils/gamingSemanticJudgeModel.js';

interface BenchmarkItem {
  id: string;
  labels: { statements: Array<{ text: string }>; request: Array<{ text: string }> };
}

const benchmark = JSON.parse(readFileSync(new URL('./fixtures/gaming-reviewer-benchmark/benchmark-v1.json', import.meta.url), 'utf8')) as {
  items: BenchmarkItem[];
};

/** Deliberately wrong proof references from the two observed approvals, projected onto the authored public benchmark.
 * No recorded provider response is part of these fixtures. */
const scenarios = [
  {
    id: 'bench-040-grav-plough',
    otherSubjectLines: ['e7', 'e8'],
    requestProof: [{ lines: ['e5'], limits: ['e6'], answeredBy: 0 }],
    statementProof: [['e5'], ['e2'], ['e6', 'e8'], ['e6']],
    changedStatementIndex: 2,
    repairedStatement: 'Stations bar activation inside the no-fly ring.'
  },
  {
    id: 'bench-083-cloud-anchor',
    otherSubjectLines: ['e3', 'e4'],
    requestProof: [{ lines: ['e1'], limits: ['e2'], answeredBy: 0 }, { lines: ['e6'], limits: [], answeredBy: 1 }],
    statementProof: [['e1', 'e4'], ['e6'], ['e2'], ['e8']],
    changedStatementIndex: 0,
    repairedStatement: 'It keeps you suspended for three seconds.'
  }
];

type Scenario = typeof scenarios[number];
const qualificationScenario: Scenario = {
  id: 'bench-174-free-upgrades',
  otherSubjectLines: [],
  requestProof: [{ lines: ['e1'], limits: ['e1', 'e2'], answeredBy: 0 }],
  statementProof: [['e1', 'e2'], ['e3'], ['e4']],
  changedStatementIndex: 0,
  repairedStatement: 'The wave-one upgrade is free if the scout made it through the opening scene.'
};

function prepare(caseSpec: Scenario, accurateAnswer: boolean) {
  const item = benchmark.items.find(row => row.id === caseSpec.id)!;
  const base: Parameters<typeof prepareGamingReading>[0] = benchmarkContext(item, gamingSourceScopeLines);
  const input = { ...base.input, [GAMING_QUESTION_READ]: true };
  const context = gamingSemanticLaneEligible(input) ? { ...base, input } : base;
  const reading = prepareGamingReading(context)!;
  const [question, control] = reading.request.segments;
  const [source] = reading.request.inventory.sources;
  const document: SemanticReadingDocument = {
    binding: reading.request.binding,
    sources: [
      { source: source.source, lines: [source.about[0].id], scope: 'APPLIES' },
      { source: reading.request.decoy.source, lines: [reading.request.decoy.about[0].id], scope: 'OTHER_SUBJECT' }
    ],
    requests: [
      ...caseSpec.requestProof.map(({ lines, limits }, index) => ({
        segment: question.id, asks: item.labels.request[index].text, lines, limits, status: 'STATED' as const
      })),
      { segment: control.id, asks: control.text, lines: [], limits: [], status: 'NOT_STATED' }
    ],
    conflicts: [],
    otherSubjectLines: caseSpec.otherSubjectLines
  };
  const result = checkGamingReading(reading, document);
  expect(result.status).toBe('STATED');
  const statementTexts = item.labels.statements.map(({ text }, index) =>
    accurateAnswer && index === caseSpec.changedStatementIndex ? caseSpec.repairedStatement : text);
  const prepared = prepareGamingJudgment({ ...context, reading: result.reading, qualifications: [], requiredSourceIds: [],
    answer: statementTexts.join(' ') + ' [1]' })!;
  const lines = new Map(prepared.review.inventory.lines.map(line => [line.id, line.text]));
  const authored: AuthoredReading = {
    statements: statementTexts.map((says, index) => {
      const ids = caseSpec.statementProof[index];
      const eligible = accurateAnswer ? ids.filter(id => !caseSpec.otherSubjectLines.includes(id)) : ids;
      return { says, evidence: eligible.map(id => lines.get(id)!) };
    }),
    request: item.labels.request.map(({ text }, index) => ({
      text, status: 'ANSWERED', answeredBy: [statementTexts[caseSpec.requestProof[index].answeredBy]]
    }))
  };
  const review = judgeAuthoredReading(readOfferedSemanticReview(prepared.data), authored);
  const counter = counterAuthoredReading(JSON.parse(prepared.counterData) as OfferedCounterReview, authored);
  const unit = prepared.review.units.find(row => row.text.includes(statementTexts[caseSpec.changedStatementIndex]))!;
  return { prepared, review, counter, unit };
}

describe('independent sibling evidence binding for Gaming reviews', () => {
  it.each(scenarios)('withholds the $id compound assertion even when both reviewers uphold it', caseSpec => {
    const { prepared, review, counter, unit } = prepare(caseSpec, false);
    const claim = prepared.counter.claims.find(row => row.unit === unit.id)!;
    const lines = caseSpec.statementProof[caseSpec.changedStatementIndex];
    expect(review.units.find(row => row.unit === unit.id)).toMatchObject({ lines, verdict: 'SUPPORTED' });
    expect(counter.claims.find(row => row.claim === claim.id)).toMatchObject({ lines, verdict: 'CONTRADICTED' });
    const reviewFailure = jest.fn();
    expect(checkGamingJudgment(prepared, review, reviewFailure)).toEqual({ status: 'EVIDENCE_BINDING' });
    expect(reviewFailure).toHaveBeenCalledWith(expect.objectContaining({ reason: 'OTHER_SUBJECT_EVIDENCE' }));
    const counterFailure = jest.fn();
    expect(checkGamingCounterReview(prepared, counter, counterFailure, review)).toEqual({ status: 'EVIDENCE_BINDING' });
    expect(counterFailure).toHaveBeenCalledWith(expect.objectContaining({ reason: 'COUNTER_REVIEW', detail: 'OTHER_SUBJECT_EVIDENCE' }));
  });

  it.each(scenarios)('upholds a properly bound paraphrase of $id with the same sibling passages present', caseSpec => {
    const { prepared, review, counter } = prepare(caseSpec, true);
    expect(checkGamingJudgment(prepared, review)).toEqual({ status: 'SUPPORTED' });
    expect(checkGamingCounterReview(prepared, counter, undefined, review)).toEqual({ status: 'SUPPORTED' });
  });
});

describe('independent qualification binding for joined evidence quotations', () => {
  function withQualificationQuote(accurateAnswer: boolean) {
    const { prepared, review, counter, unit } = prepare(qualificationScenario, accurateAnswer);
    const [condition, exception] = prepared.review.inventory.lines;
    const claim = prepared.counter.claims.find(row => row.unit === unit.id)!;
    const joinedReview = { ...review, units: review.units.map(row => row.unit === unit.id ? {
      ...row, words: condition.text + ' ' + exception.text, limits: 'KEPT' as const
    } : row) };
    const counterWithoutException = { ...counter, claims: counter.claims.map(row => row.claim === claim.id ? {
      ...row, lines: [condition.id]
    } : row) };
    return { prepared, joinedReview, counter, counterWithoutException };
  }

  it('withholds an unconditional upgrade claim when a joined quote contains a restriction the counter does not corroborate', () => {
    const { prepared, joinedReview, counterWithoutException } = withQualificationQuote(false);
    expect(checkGamingJudgment(prepared, joinedReview)).toEqual({ status: 'SUPPORTED' });
    expect(checkGamingCounterReview(prepared, counterWithoutException)).toEqual({ status: 'SUPPORTED' });
    const reject = jest.fn();
    expect(checkGamingCounterReview(prepared, counterWithoutException, reject, joinedReview)).toEqual({ status: 'INTEGRITY_CHECK' });
    expect(reject).toHaveBeenCalledWith(expect.objectContaining({ reason: 'COUNTER_REVIEW', detail: 'UNCONFIRMED_RESTRICTION' }));
  });

  it('upholds the qualified answer when the counter independently cites the restrictions in the joined quote', () => {
    const { prepared, joinedReview, counter } = withQualificationQuote(true);
    expect(checkGamingJudgment(prepared, joinedReview)).toEqual({ status: 'SUPPORTED' });
    expect(checkGamingCounterReview(prepared, counter, undefined, joinedReview)).toEqual({ status: 'SUPPORTED' });
  });
});
