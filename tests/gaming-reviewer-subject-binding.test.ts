import { readFileSync } from 'node:fs';
import { describe, expect, it, jest } from '@jest/globals';
import { benchmarkContext } from '../scripts/live-validation-semantic-evidence-reviewer.mjs';
import { checkGamingCounterReview, checkGamingJudgment, checkGamingReading, prepareGamingJudgment,
  prepareGamingReading } from '../src/services/gamingEvidenceJudge.js';
import { gamingSourceScopeLines } from '../src/shared/gaming/gamingJudgeEvidence.js';
import { GAMING_QUESTION_READ } from '../src/shared/gaming/gamingPlayerContext.js';
import { gamingSemanticLaneEligible } from '../src/shared/gaming/gamingSemanticLane.js';
import { quotesLine } from '../src/shared/evidence/semanticEvidence.js';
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

interface Scenario {
  id: string;
  otherSubjectLines: string[];
  requestProof: Array<{ lines: string[]; limits: string[]; answeredBy: number }>;
  statementProof: string[][];
  changedStatementIndex: number;
  repairedStatement?: string;
}

/** Deliberately wrong proof references from the two observed approvals, projected onto the authored public benchmark.
 * No recorded provider response is part of these fixtures. */
const scenarios: Array<Scenario & { interveningLines: string[] }> = [
  {
    id: 'bench-040-grav-plough',
    otherSubjectLines: ['e7', 'e8'],
    requestProof: [{ lines: ['e5'], limits: ['e6'], answeredBy: 0 }],
    statementProof: [['e5'], ['e2'], ['e6', 'e8'], ['e6']],
    changedStatementIndex: 2,
    interveningLines: ['e7'],
    repairedStatement: 'Stations bar activation inside the no-fly ring.'
  },
  {
    id: 'bench-083-cloud-anchor',
    otherSubjectLines: ['e3', 'e4'],
    requestProof: [{ lines: ['e1'], limits: ['e2'], answeredBy: 0 }, { lines: ['e6'], limits: [], answeredBy: 1 }],
    statementProof: [['e1', 'e4'], ['e6'], ['e2'], ['e8']],
    changedStatementIndex: 0,
    interveningLines: ['e2', 'e3'],
    repairedStatement: 'It keeps you suspended for three seconds.'
  }
];

const qualificationScenario: Scenario = {
  id: 'bench-174-free-upgrades',
  otherSubjectLines: [],
  requestProof: [{ lines: ['e1'], limits: ['e1', 'e2'], answeredBy: 0 }],
  statementProof: [['e1', 'e2'], ['e3'], ['e4']],
  changedStatementIndex: 0,
  repairedStatement: 'The wave-one upgrade is free if the scout made it through the opening scene.'
};

const twinsScenario: Omit<Scenario, 'id'> = {
  otherSubjectLines: [],
  requestProof: [{ lines: ['e2', 'e4', 'e5'], limits: [], answeredBy: 0 }],
  statementProof: [['e2'], ['e4'], ['e5'], ['e6']],
  changedStatementIndex: 0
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
    accurateAnswer && index === caseSpec.changedStatementIndex ? caseSpec.repairedStatement ?? text : text);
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

function quotedSiblingReply(caseSpec: Scenario, otherSubjectLines: string[]) {
  const { prepared, review, counter, unit } = prepare({ ...caseSpec, otherSubjectLines }, false);
  const claim = prepared.counter.claims.find(row => row.unit === unit.id)!;
  const lines = caseSpec.statementProof[caseSpec.changedStatementIndex];
  const siblingLine = prepared.review.inventory.lines.find(line =>
    lines.includes(line.id) && caseSpec.otherSubjectLines.includes(line.id))!;
  const words = siblingLine.text;
  expect(quotesLine(siblingLine.text, words)).toBe(true);
  const reviewReply = { ...review, units: review.units.map(row => row.unit === unit.id ? { ...row, words } : row) };
  const counterReply = { ...counter, claims: counter.claims.map(row => row.claim === claim.id ? { ...row, words } : row) };
  expect(reviewReply.units.find(row => row.unit === unit.id)).toMatchObject({ lines, verdict: 'SUPPORTED', words });
  expect(counterReply.claims.find(row => row.claim === claim.id)).toMatchObject({ lines, verdict: 'CONTRADICTED', words });
  return { prepared, reviewReply, counterReply, unit, claim };
}

describe('independent sibling evidence binding for Gaming reviews', () => {
  it.each(scenarios)('withholds the $id compound assertion even when both reviewers uphold it', caseSpec => {
    const { prepared, reviewReply, counterReply } = quotedSiblingReply(caseSpec, caseSpec.otherSubjectLines);
    const reviewFailure = jest.fn();
    expect(checkGamingJudgment(prepared, reviewReply, reviewFailure)).toEqual({ status: 'EVIDENCE_BINDING' });
    expect(reviewFailure).toHaveBeenCalledWith(expect.objectContaining({ reason: 'OTHER_SUBJECT_EVIDENCE' }));
    const counterFailure = jest.fn();
    expect(checkGamingCounterReview(prepared, counterReply, counterFailure, reviewReply)).toEqual({ status: 'EVIDENCE_BINDING' });
    expect(counterFailure).toHaveBeenCalledWith(expect.objectContaining({ reason: 'COUNTER_REVIEW', detail: 'OTHER_SUBJECT_EVIDENCE' }));
  });

  it.each(scenarios)('withholds the $id mixed proof even when the reader omitted its sibling scope', caseSpec => {
    const { prepared, reviewReply, counterReply, unit, claim } = quotedSiblingReply(caseSpec, []);
    for (const intervening of [[], caseSpec.interveningLines]) {
      const addIntervening = (lines: string[]) => [...new Set([...lines, ...intervening])];
      const reviewed = { ...reviewReply, units: reviewReply.units.map(row => row.unit === unit.id
        ? { ...row, lines: addIntervening(row.lines) } : row) };
      const countered = { ...counterReply, claims: counterReply.claims.map(row => row.claim === claim.id
        ? { ...row, lines: addIntervening(row.lines) } : row) };
      const reviewFailure = jest.fn();
      expect(checkGamingJudgment(prepared, reviewed, reviewFailure)).toEqual({ status: 'EVIDENCE_BINDING' });
      expect(reviewFailure).toHaveBeenCalledWith(expect.objectContaining({ reason: 'UNANCHORED_EVIDENCE_JOIN' }));
      const counterFailure = jest.fn();
      expect(checkGamingCounterReview(prepared, countered, counterFailure, reviewed)).toEqual({ status: 'EVIDENCE_BINDING' });
      expect(counterFailure).toHaveBeenCalledWith(expect.objectContaining({ reason: 'COUNTER_REVIEW', detail: 'UNANCHORED_EVIDENCE_JOIN' }));
    }
  });

  it('composes nonadjacent sources of support when each line of the compound claim was independently read', () => {
    const { prepared, review, counter } = prepare({
      id: 'bench-126-walking-bowguns',
      otherSubjectLines: [],
      requestProof: [{ lines: ['e1', 'e2', 'e3', 'e4'], limits: [], answeredBy: 0 }],
      statementProof: [['e1', 'e3'], ['e2', 'e4'], ['e5']],
      changedStatementIndex: 0
    }, false);
    expect(checkGamingJudgment(prepared, review)).toEqual({ status: 'SUPPORTED' });
    expect(checkGamingCounterReview(prepared, counter, undefined, review)).toEqual({ status: 'SUPPORTED' });
  });

  it.each(scenarios)('upholds a properly bound paraphrase of $id with the same sibling passages present', caseSpec => {
    const { prepared, review, counter } = prepare(caseSpec, true);
    expect(checkGamingJudgment(prepared, review)).toEqual({ status: 'SUPPORTED' });
    expect(checkGamingCounterReview(prepared, counter, undefined, review)).toEqual({ status: 'SUPPORTED' });
  });

  it('upholds a shared comparison alongside a multipart answer while excluding the other item’s own recipe and yield', () => {
    const { prepared, review, counter } = prepare({
      id: 'bench-024-ember-trellis-a',
      otherSubjectLines: ['e3', 'e4'],
      requestProof: [{ lines: ['e1'], limits: [], answeredBy: 0 }, { lines: ['e2'], limits: [], answeredBy: 1 }],
      statementProof: [['e1'], ['e2'], ['e5']],
      changedStatementIndex: 2
    }, false);
    expect(checkGamingJudgment(prepared, review)).toEqual({ status: 'SUPPORTED' });
    expect(checkGamingCounterReview(prepared, counter, undefined, review)).toEqual({ status: 'SUPPORTED' });
  });

  it('upholds the shared weakness of a requested pair without treating it as evidence of which member heals', () => {
    const supported = prepare({ ...twinsScenario, id: 'bench-076-pale-twins-a' }, false);
    expect(checkGamingJudgment(supported.prepared, supported.review)).toEqual({ status: 'SUPPORTED' });
    expect(checkGamingCounterReview(supported.prepared, supported.counter, undefined, supported.review)).toEqual({ status: 'SUPPORTED' });

    const swapped = prepare({ ...twinsScenario, id: 'bench-077-pale-twins-b' }, false);
    const claim = swapped.prepared.counter.claims.find(row => row.unit === swapped.unit.id)!;
    const denial = { ...swapped.counter, claims: swapped.counter.claims.map(row => row.claim === claim.id
      ? { ...row, verdict: 'SUPPORTED' as const } : row) };
    expect(checkGamingJudgment(swapped.prepared, swapped.review)).toEqual({ status: 'SUPPORTED' });
    const observe = jest.fn();
    expect(checkGamingCounterReview(swapped.prepared, denial, observe, swapped.review)).toEqual({ status: 'CONTRADICTED' });
    expect(observe).toHaveBeenCalledWith(expect.objectContaining({ reason: 'COUNTER_REVIEW', detail: 'DENIAL_SUPPORTED', unit: 1 }));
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
