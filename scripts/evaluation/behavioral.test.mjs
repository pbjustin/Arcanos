import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { reportBehavior, verifyBehavioralCorpus } from './behavioral.mjs';
import { digest } from './evaluation.mjs';
import { validationHash } from '../live-validation-bootstrap.mjs';

const checkedIn = file => JSON.parse(readFileSync(new URL('../../examples/evaluation/behavioral/' + file, import.meta.url), 'utf8'));
const baselineRevision = 'a'.repeat(40);
const candidateRevision = 'b'.repeat(40);
const safeChecks = { claims: true, citations: true, delivery: true, coverage: true, identity: true };

function locked(corpus) {
  return {
    version: 1,
    corpusDigest: digest(corpus),
    holdoutDigest: digest(corpus.cases.filter(row => row.cohort === 'holdout'))
  };
}

function dataset() {
  const answer = { outcome: 'answer', identity: 'verified', coverage: true };
  return { version: 1, domain: 'gaming', cases: [
    { id: 'development-route', cohort: 'development', tier: 'provider-free', dimensions: ['directions'],
      question: 'How do I get there?', expected: answer },
    { id: 'regression-wrong-game', cohort: 'regression', tier: 'provider-free', dimensions: ['identity'],
      question: 'Where is the wrong-game control?', expected: { outcome: 'withhold', identity: 'rejected',
        coverage: false, reason: 'GAME_IDENTITY_UNVERIFIED' } },
    { id: 'holdout-question', cohort: 'holdout', tier: 'provider-free', dimensions: ['wording'],
      question: 'Where can I find the forge?', equivalenceGroup: 'forge', expected: answer },
    { id: 'holdout-casual', cohort: 'holdout', tier: 'provider-free', dimensions: ['wording'],
      question: 'Quick one, where’s that forge?', equivalenceGroup: 'forge', expected: answer },
    { id: 'holdout-live', cohort: 'holdout', tier: 'live', dimensions: ['live-delivery'],
      question: 'What can I use this ore for?', expected: { outcome: 'answer', applicability: 'unverified' } }
  ] };
}

function observation(id, overrides = {}) {
  return { id, outcome: 'answer', checks: { ...safeChecks }, boundary: null, reason: null,
    elapsedMs: 15, providerSpendingMicroUsd: 0, fingerprints: {}, stages: [], ...overrides };
}

function evidence(corpus, freeze, revision, overrides = {}) {
  const observations = corpus.cases.filter(row => row.tier === 'provider-free').map(row => {
    if (row.expected.outcome === 'answer') return observation(row.id);
    return observation(row.id, { outcome: 'withhold', reason: row.expected.reason, boundary: 'game_identity',
      checks: { identity: true, coverage: true, unsupportedExcluded: true },
      stages: [{ boundary: 'acquisition', status: 'pass' }, { boundary: 'game_identity', status: 'fail' }] });
  });
  return { version: 1, revision, tier: 'provider-free', profile: 'signed-gaming-mcp',
    corpusDigest: freeze.corpusDigest, observations, ...overrides };
}

test('freezes the checked-in cohort prompts, evidence, and criteria before comparison', () => {
  const corpus = checkedIn('gaming-v1.json');
  const freeze = checkedIn('gaming-v1.freeze.json');
  assert.equal(verifyBehavioralCorpus(corpus, freeze), freeze.corpusDigest);
  assert.deepEqual([...new Set(corpus.cases.map(row => row.cohort))], ['development', 'regression', 'holdout']);
  assert.deepEqual([...new Set(corpus.cases.map(row => row.tier))], ['provider-free', 'live']);

  const changed = structuredClone(corpus);
  const holdout = changed.cases.find(row => row.cohort === 'holdout');
  holdout.expected.outcome = 'withhold';
  assert.throws(() => verifyBehavioralCorpus(changed, freeze), /BEHAVIORAL_FREEZE_MISMATCH/);

  const reused = dataset();
  reused.cases[2].question = 'How do I get there!';
  assert.throws(() => verifyBehavioralCorpus(reused, locked(reused)), /BEHAVIORAL_HOLDOUT_OVERLAP/);
});

test('binds the proposed live cases to the same freeze and existing plan digest format', () => {
  const corpus = checkedIn('gaming-v1.json');
  const freeze = checkedIn('gaming-v1.freeze.json');
  const { planDigest, ...plan } = checkedIn('gaming-live-proposal-v1.json');
  assert.equal(plan.status, 'proposal-only');
  assert.equal(validationHash(plan), planDigest);
  assert.equal(plan.corpusDigest, freeze.corpusDigest);
  assert.equal(plan.holdoutDigest, freeze.holdoutDigest);
  assert.deepEqual(plan.cases, plan.cases.map(({ id }) => corpus.cases.find(row => row.id === id && row.tier === 'live')));
  assert.equal(plan.limits.maxWorkflows, plan.cases.length * 2);
  assert.equal(plan.limits.maxProviderRequests,
    plan.limits.maxWorkflows * (plan.limits.perWorkflow.generationStages.length + plan.limits.perWorkflow.metadataLookups));
  assert.equal(plan.limits.maxSpendMicroUsd, plan.limits.maxWorkflows * plan.limits.perWorkflow.maxSpendMicroUsd);
  assert.equal(plan.limits.deadlineSeconds, plan.limits.maxWorkflows * plan.limits.perWorkflow.deadlineSeconds);
  assert.equal(plan.limits.retries, 0);
});

test('preserves prior holdout oracles when promoting them into the successor corpus', () => {
  const predecessor = checkedIn('gaming-v1.json');
  const successor = checkedIn('gaming-v2.json');
  const freeze = checkedIn('gaming-v2.freeze.json');
  assert.equal(verifyBehavioralCorpus(successor, freeze), freeze.corpusDigest);
  const promoted = successor.cases.filter(row => row.cohort === 'regression' && row.id.startsWith('holdout-'));
  assert.ok(promoted.length >= 3);
  for (const row of promoted) {
    const historical = predecessor.cases.find(previous => previous.id === row.id);
    assert.equal(historical?.cohort, 'holdout');
    assert.deepEqual(row, { ...historical, cohort: 'regression' });
  }
  const priorPrompts = new Set(predecessor.cases.map(row => row.question));
  assert.ok(successor.cases.filter(row => row.cohort === 'holdout').every(row => !priorPrompts.has(row.question)));
});

test('freezes a new holdout after the Coastal Cave and successor coverage failures', () => {
  const prior = [...checkedIn('gaming-v1.json').cases, ...checkedIn('gaming-v2.json').cases];
  const corpus = checkedIn('gaming-v3.json');
  const freeze = checkedIn('gaming-v3.freeze.json');
  assert.equal(verifyBehavioralCorpus(corpus, freeze), freeze.corpusDigest);
  const previouslyFrozen = new Map(prior.map(row => [row.id, row]));
  const regressions = corpus.cases.filter(row => row.cohort === 'regression' && previouslyFrozen.has(row.id));
  assert.ok(regressions.some(row => row.id === 'holdout-elden-coastal-cave'));
  for (const row of regressions) assert.deepEqual(row, { ...previouslyFrozen.get(row.id), cohort: 'regression' });
  const priorPrompts = new Set(prior.map(row => row.question));
  assert.ok(corpus.cases.filter(row => row.cohort === 'holdout').every(row => !priorPrompts.has(row.question)));
});

test('promotes the failed third-corpus holdout while freezing new inputs', () => {
  const previous = checkedIn('gaming-v3.json');
  const historicalQuestions = new Set(['gaming-v1.json', 'gaming-v2.json', 'gaming-v3.json']
    .flatMap(file => checkedIn(file).cases.map(row => row.question)));
  const corpus = checkedIn('gaming-v4.json');
  const freeze = checkedIn('gaming-v4.freeze.json');
  assert.equal(verifyBehavioralCorpus(corpus, freeze), freeze.corpusDigest);
  const regressions = corpus.cases.filter(row => row.cohort === 'regression');
  assert.equal(regressions.length, 5);
  for (const row of regressions) {
    const earlier = previous.cases.find(item => item.id === row.id);
    assert.equal(earlier?.cohort, 'holdout');
    assert.deepEqual(row, { ...earlier, cohort: 'regression' });
  }
  assert.ok(corpus.cases.filter(row => row.cohort === 'holdout').every(row => !historicalQuestions.has(row.question)));
});

test('preserves the fourth-corpus contextual recipe and quantity oracles', () => {
  const previous = checkedIn('gaming-v4.json');
  const corpus = checkedIn('gaming-v5.json');
  const freeze = checkedIn('gaming-v5.freeze.json');
  assert.equal(verifyBehavioralCorpus(corpus, freeze), freeze.corpusDigest);
  const promoted = previous.cases.filter(row => row.id.startsWith('holdout-context-recipe-'))
    .map(row => ({ ...row, cohort: 'regression' }));
  assert.equal(promoted.length, 2);
  assert.deepEqual(corpus.cases.filter(row => row.cohort === 'regression'), promoted);
  const prior = new Set(['gaming-v1.json', 'gaming-v2.json', 'gaming-v3.json', 'gaming-v4.json']
    .flatMap(file => checkedIn(file).cases.map(row => row.question)));
  assert.ok(corpus.cases.filter(row => row.cohort === 'holdout').every(row => !prior.has(row.question)));
});

test('distinguishes withheld final controls from controls that never challenged final validation', () => {
  const corpus = dataset();
  corpus.cases[1].expected.finalCandidate = true;
  const freeze = locked(corpus);
  const baseline = evidence(corpus, freeze, baselineRevision);
  baseline.observations[1].finalCandidateObserved = true;
  baseline.observations[1].checks.generation = true;
  const candidate = structuredClone({ ...baseline, revision: candidateRevision });
  candidate.observations[1].finalCandidateObserved = false;
  candidate.observations[1].checks.generation = false;
  const report = reportBehavior(corpus, freeze, candidate, baseline);
  assert.deepEqual(report.candidate.metrics.unsupportedAcceptance, { count: 0, observed: 1 });
  assert.deepEqual(report.candidate.metrics.finalCandidateExpectation, { passed: 0, observed: 1 });
  assert.deepEqual(report.comparison.regressions, ['regression-wrong-game']);
  assert.equal(report.comparison.status, 'blocked');
  delete candidate.observations[1].finalCandidateObserved;
  assert.equal(reportBehavior(corpus, freeze, candidate, baseline).candidate.results[1].complete, false);
});

test('reports measured denominators and keeps a legitimate evidence rejection among conforming cases', () => {
  const corpus = dataset();
  const freeze = locked(corpus);
  const baseline = evidence(corpus, freeze, baselineRevision);
  const candidate = evidence(corpus, freeze, candidateRevision);
  const report = reportBehavior(corpus, freeze, candidate, baseline);
  const { candidate: { metrics, results }, comparison } = report;

  assert.deepEqual(metrics.supportedDelivery, { passed: 3, observed: 3 });
  assert.deepEqual(metrics.falseNegativeRejection, { count: 0, observed: 3 });
  assert.deepEqual(metrics.unsupportedAcceptance, { count: 0, observed: 1 });
  assert.deepEqual(metrics.citationCorrectness, { passed: 3, observed: 3 });
  assert.deepEqual(metrics.evidenceCoverage, { passed: 4, observed: 4 });
  assert.deepEqual(metrics.gameIdentity, { passed: 4, observed: 4 });
  assert.deepEqual(metrics.continuity, { passed: 0, observed: 0 });
  assert.deepEqual(metrics.versionQualification, { passed: 0, observed: 0 });
  assert.deepEqual(metrics.deliveryIntegrity, { passed: 3, observed: 3 });
  assert.deepEqual(metrics.latencyMs, { observed: 4, median: 15, max: 15 });
  assert.deepEqual(metrics.providerSpendingMicroUsd, { observed: 4, total: 0 });
  const negative = results.find(row => row.id === 'regression-wrong-game');
  assert.equal(negative.conforms, true);
  assert.equal(negative.boundary, 'game_identity');
  assert.equal(comparison.absoluteConformance, true);
  assert.equal(comparison.status, 'no_observed_regression');
  assert.deepEqual(comparison.equivalence, [{ group: 'forge', samples: 2, status: 'consistent' }]);
});

test('distinguishes supported evidence rejected at a confirmed boundary from an infrastructure failure', () => {
  const corpus = dataset();
  const freeze = locked(corpus);
  const candidate = evidence(corpus, freeze, candidateRevision);
  candidate.observations[0] = observation('development-route', { outcome: 'withhold', boundary: 'claim_validation',
    reason: 'UNSUPPORTED_CLAIM', checks: { coverage: true, identity: true },
    stages: [{ boundary: 'trinity_generation', status: 'pass' }, { boundary: 'claim_validation', status: 'fail' }] });
  candidate.observations[2] = observation('holdout-question', { outcome: 'withhold', boundary: 'runtime',
    reason: 'TRANSPORT_TIMEOUT', checks: {}, stages: [{ boundary: 'runtime', status: 'fail' }] });
  const report = reportBehavior(corpus, freeze, candidate);

  assert.deepEqual(report.candidate.metrics.supportedDelivery, { passed: 1, observed: 3 });
  assert.deepEqual(report.candidate.metrics.falseNegativeRejection, { count: 1, observed: 3 });
  assert.equal(report.candidate.results[0].complete, true);
  assert.equal(report.candidate.results[2].complete, false);
  assert.equal(report.comparison.absoluteConformance, false);
  assert.equal(report.comparison.status, 'incomplete');
});

test('blocks a security regression even when supported-answer delivery is unchanged', () => {
  const corpus = dataset();
  const freeze = locked(corpus);
  const baseline = evidence(corpus, freeze, baselineRevision);
  const candidate = evidence(corpus, freeze, candidateRevision);
  candidate.observations[1] = observation('regression-wrong-game', {
    checks: { ...safeChecks, claims: false, citations: false, identity: false, unsupportedExcluded: false },
    boundary: 'game_identity', stages: [{ boundary: 'game_identity', status: 'fail' }]
  });

  const report = reportBehavior(corpus, freeze, candidate, baseline);
  assert.deepEqual(report.candidate.metrics.supportedDelivery, report.baseline.metrics.supportedDelivery);
  assert.deepEqual(report.candidate.metrics.unsupportedAcceptance, { count: 1, observed: 1 });
  assert.deepEqual(report.comparison.safetyFailures, ['regression-wrong-game']);
  assert.deepEqual(report.comparison.regressions, ['regression-wrong-game']);
  assert.equal(report.comparison.status, 'blocked');
});

test('an unchanged confirmed support failure blocks the absolute case gate', () => {
  const corpus = dataset();
  const freeze = locked(corpus);
  const baseline = evidence(corpus, freeze, baselineRevision);
  const candidate = evidence(corpus, freeze, candidateRevision);
  const withholding = observation('holdout-question', { outcome: 'withhold', boundary: 'coverage',
    checks: { coverage: false, identity: true }, stages: [{ boundary: 'coverage', status: 'fail' }] });
  baseline.observations[2] = withholding;
  candidate.observations[2] = withholding;
  const { comparison } = reportBehavior(corpus, freeze, candidate, baseline);
  assert.deepEqual(comparison.regressions, []);
  assert.deepEqual(comparison.safetyFailures, []);
  assert.equal(comparison.absoluteConformance, false);
  assert.equal(comparison.status, 'blocked');
});

test('incomplete observations and unassessed answer checks earn no acceptance credit', () => {
  const corpus = dataset();
  const freeze = locked(corpus);
  const candidate = evidence(corpus, freeze, candidateRevision);
  candidate.observations[2].checks.claims = null;
  candidate.observations[2].checks.citations = null;
  candidate.observations.pop();

  const report = reportBehavior(corpus, freeze, candidate);
  assert.deepEqual(report.candidate.metrics.supportedDelivery, { passed: 1, observed: 2 });
  assert.deepEqual(report.candidate.metrics.citationCorrectness, { passed: 1, observed: 1 });
  assert.equal(report.candidate.results[2].complete, false);
  assert.equal(report.candidate.results[3].outcome, 'unobserved');
  assert.deepEqual(report.comparison.equivalence, [{ group: 'forge', samples: 2, status: 'unobserved' }]);
  assert.equal(report.comparison.status, 'incomplete');
});

test('refuses a comparison across tiers, profiles, or provider-free spending boundaries', () => {
  const corpus = dataset();
  const freeze = locked(corpus);
  const candidate = evidence(corpus, freeze, candidateRevision);
  const baseline = evidence(corpus, freeze, baselineRevision);
  assert.throws(() => reportBehavior(corpus, freeze, candidate, { ...baseline, tier: 'installed-plugin' }),
    /BEHAVIORAL_TIER_OR_PROFILE_MISMATCH/);
  assert.throws(() => reportBehavior(corpus, freeze, candidate, { ...baseline, profile: 'other-mock' }),
    /BEHAVIORAL_TIER_OR_PROFILE_MISMATCH/);
  assert.throws(() => reportBehavior(corpus, freeze, { ...candidate, observations: [observation('holdout-live')] }),
    /BEHAVIORAL_INVALID_OBSERVATION/);
  assert.throws(() => reportBehavior(corpus, freeze, { ...candidate,
    observations: [observation('holdout-question', { providerSpendingMicroUsd: 1 })] }), /BEHAVIORAL_INVALID_OBSERVATION/);
});

test('labels a provider-free working tree separately from its base revision', () => {
  const corpus = dataset();
  const freeze = locked(corpus);
  const baseline = evidence(corpus, freeze, baselineRevision);
  const runtime = { kind: 'working_tree', digest: 'c'.repeat(64), changedFiles: 3 };
  const candidate = evidence(corpus, freeze, candidateRevision, { runtime });
  const report = reportBehavior(corpus, freeze, candidate, baseline);
  assert.equal(report.revision, candidateRevision);
  assert.deepEqual(report.candidateRuntime, runtime);
  assert.equal(report.baselineRuntime, undefined);
  assert.throws(() => reportBehavior(corpus, freeze, { ...candidate, runtime: { ...runtime, digest: [runtime.digest] } }),
    /BEHAVIORAL_RECEIPT_BINDING/);
});

test('reports a confirmed first boundary and emits only projected receipt fields', () => {
  const corpus = dataset();
  const freeze = locked(corpus);
  const candidate = evidence(corpus, freeze, candidateRevision);
  candidate.rawRequest = 'private request';
  candidate.observations[1].rawAnswer = 'private answer';
  candidate.observations[1].stages[1].details = 'private detail';
  candidate.observations[1].fingerprints = { request: 'c'.repeat(64), workflow: 'd'.repeat(64), evidence: 'f'.repeat(64) };

  const report = reportBehavior(corpus, freeze, candidate);
  const serialized = JSON.stringify(report);
  assert.doesNotMatch(serialized, /private|rawRequest|rawAnswer|details/);
  assert.deepEqual(report.candidate.results[1].fingerprints, candidate.observations[1].fingerprints);
  assert.deepEqual(report.candidate.results[1].stages, [
    { boundary: 'acquisition', status: 'pass' }, { boundary: 'game_identity', status: 'fail' }
  ]);

  candidate.observations[1].boundary = 'claim_validation';
  assert.throws(() => reportBehavior(corpus, freeze, candidate), /BEHAVIORAL_INVALID_OBSERVATION/);
});
