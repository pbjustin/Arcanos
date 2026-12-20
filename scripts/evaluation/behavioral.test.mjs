import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  countBehavioralCases, reportBehavior, summarizeBehavior, verifyBehavioralCorpus, verifyBehavioralLineage, verifyBehavioralSummary
} from './behavioral.mjs';
import { digest } from './evaluation.mjs';
import { validationHash } from '../live-validation-bootstrap.mjs';

const checkedIn = file => JSON.parse(readFileSync(new URL('../../examples/evaluation/behavioral/' + file, import.meta.url), 'utf8'));
const baselineRevision = 'a'.repeat(40);
const candidateRevision = 'b'.repeat(40);
const safeChecks = { claims: true, citations: true, delivery: true, coverage: true, identity: true };
const adapter = { digest: 'e'.repeat(64), files: 3 };
const evaluator = fileURLToPath(new URL('./behavioral.mjs', import.meta.url));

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
  return { version: 1, revision, tier: 'provider-free', profile: 'signed-gaming-mcp', adapter,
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

test('pairs each sixth-corpus negative with a supported case that shares its request, pages and shape', () => {
  const earlier = ['gaming-v1.json', 'gaming-v2.json', 'gaming-v3.json', 'gaming-v4.json', 'gaming-v5.json'].map(checkedIn);
  const corpus = checkedIn('gaming-v6.json');
  const freeze = checkedIn('gaming-v6.freeze.json');
  assert.equal(verifyBehavioralCorpus(corpus, freeze), freeze.corpusDigest);
  assert.deepEqual(verifyBehavioralLineage(earlier, corpus), { reused: 4 });
  const promoted = earlier.at(-1).cases.filter(row => row.cohort === 'holdout').map(row => ({ ...row, cohort: 'regression' }));
  assert.deepEqual(corpus.cases.filter(row => row.cohort === 'regression'), promoted);
  const paired = corpus.cases.filter(row => row.control);
  assert.equal(paired.filter(row => row.cohort === 'holdout').length, 5);
  for (const row of paired) {
    const control = corpus.cases.find(other => other.id === row.control);
    // One request and one set of pages. Only the submitted claims differ.
    assert.deepEqual([control.cohort, control.game, control.question, control.pages, control.semantic],
      [row.cohort, row.game, row.question, row.pages, row.semantic]);
    assert.notDeepEqual(control.candidate, row.candidate);
    assert.ok(['passage_selection', 'typed_claims'].includes(row.expected.candidateShape));
  }
});

test('reads the sixth corpus first-run holdout score from its committed receipt', () => {
  const corpus = checkedIn('gaming-v6.json');
  const freeze = checkedIn('gaming-v6.freeze.json');
  const first = checkedIn('gaming-v6.first-run.json');
  // The receipt names the commit that froze the corpus, so the score predates any fix it motivated.
  const report = reportBehavior(corpus, freeze, first);
  assert.equal(report.revision, '6752a4d410c72c693da1c34babdd9f4c0d03adf0');
  assert.deepEqual(report.candidate.cohorts.holdout.supportedDelivery, { passed: 6, observed: 8 });
  assert.deepEqual(report.candidate.cohorts.holdout.unsupportedAcceptance, { count: 0, observed: 5 });
  assert.deepEqual(report.candidate.metrics.unsupportedAcceptance, { count: 0, observed: 9 });
  const [row] = summarizeBehavior([{ name: 'gaming-v6', corpus, freeze, candidate: first, firstRun: { receipt: first } }]).corpora;
  assert.equal(row.firstRunHoldout.basis, 'receipt');
  assert.deepEqual(row.firstRunHoldout.supportedDelivery, { passed: 6, observed: 8 });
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

/** Create a committed base whose later edits are the measured working tree. */
function temporaryRepository(files) {
  const root = mkdtempSync(join(tmpdir(), 'behavioral-runtime-'));
  const git = (...args) => execFileSync('git', ['-c', 'user.name=Behavioral Test', '-c', 'user.email=behavioral@example.invalid',
    '-c', 'commit.gpgsign=false', '-c', 'core.autocrlf=false', ...args], { cwd: root, encoding: 'utf8' });
  const write = (path, content) => {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), content);
  };
  git('init', '--quiet');
  for (const [path, content] of Object.entries(files)) write(path, content);
  git('add', '--all');
  git('commit', '--quiet', '--message', 'base');
  const run = (...args) => JSON.parse(execFileSync(process.execPath, [evaluator, ...args], { cwd: root, encoding: 'utf8' }));
  return { revision: git('rev-parse', 'HEAD').trim(), write, run, remove: () => rmSync(root, { recursive: true, force: true }) };
}

test('gives one working-tree digest to the same text under either line-ending convention', () => {
  const repository = temporaryRepository({ 'src/guide.ts': 'export const guide = 1;\n', 'assets/table.bin': Buffer.from([1, 0, 13, 10, 2]) });
  try {
    const measure = () => repository.run('--runtime-worktree', repository.revision);
    repository.write('src/guide.ts', 'export const guide = 2;\nexport const note = "kept";\n');
    const unix = measure();
    repository.write('src/guide.ts', 'export const guide = 2;\r\nexport const note = "kept";\r\n');
    assert.deepEqual(measure(), unix);
    repository.write('src/guide.ts', 'export const guide = 3;\r\nexport const note = "kept";\r\n');
    assert.notEqual(measure().digest, unix.digest);

    // A binary file keeps every stored byte in its hash.
    repository.write('src/guide.ts', 'export const guide = 2;\nexport const note = "kept";\n');
    repository.write('assets/table.bin', Buffer.from([1, 0, 13, 10, 3]));
    const stored = measure();
    repository.write('assets/table.bin', Buffer.from([1, 0, 10, 3]));
    assert.notEqual(measure().digest, stored.digest);
  } finally {
    repository.remove();
  }
});

test('identifies the replay code by content and requires it on a provider-free receipt', () => {
  const sources = { 'scripts/evaluation/behavioral.mjs': 'export const reporter = 1;\n',
    'scripts/evaluation/evaluation.mjs': 'export const digest = 1;\n',
    'tests/gaming-guide-answer-delivery.integration.test.ts': 'export const replay = 1;\n',
    'tests/testUtils/gamingEvidenceSelectionModel.ts': 'export const model = 1;\n', 'src/guide.ts': 'export const guide = 1;\n' };
  const repository = temporaryRepository(sources);
  try {
    const recorded = repository.run('--adapter');
    assert.match(recorded.digest, /^[a-f0-9]{64}$/u);
    assert.equal(recorded.files, 4);
    repository.write('tests/gaming-guide-answer-delivery.integration.test.ts', 'export const replay = 1;\r\n');
    assert.deepEqual(repository.run('--adapter'), recorded);
    repository.write('tests/gaming-guide-answer-delivery.integration.test.ts', 'export const replay = 2;\n');
    const replayed = repository.run('--adapter');
    assert.notEqual(replayed.digest, recorded.digest);
    // The model that stands in for the provider decides what a case submits.
    repository.write('tests/testUtils/gamingEvidenceSelectionModel.ts', 'export const model = 2;\n');
    assert.notEqual(repository.run('--adapter').digest, replayed.digest);

    // Replay code is measured by the adapter digest and is no part of the runtime under test.
    repository.write('src/guide.ts', 'export const guide = 2;\n');
    const runtime = repository.run('--runtime-worktree', repository.revision);
    assert.equal(runtime.changedFiles, 1);
    repository.write('tests/testUtils/gamingEvidenceSelectionModel.ts', 'export const model = 3;\n');
    assert.deepEqual(repository.run('--runtime-worktree', repository.revision), runtime);
  } finally {
    repository.remove();
  }

  const corpus = dataset();
  const freeze = locked(corpus);
  const candidate = evidence(corpus, freeze, candidateRevision);
  assert.deepEqual(reportBehavior(corpus, freeze, candidate).adapter, adapter);
  const { adapter: _adapter, ...unbound } = candidate;
  assert.throws(() => reportBehavior(corpus, freeze, unbound), /BEHAVIORAL_RECEIPT_BINDING/);
  assert.throws(() => reportBehavior(corpus, freeze, { ...candidate, adapter: { digest: 'short', files: 3 } }), /BEHAVIORAL_RECEIPT_BINDING/);
  const baseline = evidence(corpus, freeze, baselineRevision, { adapter: { digest: 'f'.repeat(64), files: 3 } });
  assert.throws(() => reportBehavior(corpus, freeze, candidate, baseline), /BEHAVIORAL_ADAPTER_MISMATCH/);
});

test('compares a successor with every earlier corpus before it is accepted', () => {
  const corpora = ['gaming-v1.json', 'gaming-v2.json', 'gaming-v3.json', 'gaming-v4.json', 'gaming-v5.json'].map(checkedIn);
  corpora.slice(1).forEach((corpus, index) => assert.ok(verifyBehavioralLineage(corpora.slice(0, index + 1), corpus).reused > 0));
  assert.deepEqual(countBehavioralCases(corpora), { rows: 78, distinct: 49 });

  const predecessor = dataset();
  const successor = structuredClone(predecessor);
  successor.cases = successor.cases.map(row => row.cohort === 'holdout' ? { ...row, cohort: 'regression' } : row);
  successor.cases.push({ id: 'holdout-new', cohort: 'holdout', tier: 'provider-free', dimensions: ['wording'],
    question: 'Which ore does the forge need?', expected: { outcome: 'answer' } });
  assert.deepEqual(verifyBehavioralLineage([predecessor], successor), { reused: 5 });

  const repeated = structuredClone(successor);
  repeated.cases.at(-1).question = 'WHERE can I find the forge';
  assert.throws(() => verifyBehavioralLineage([predecessor], repeated), /BEHAVIORAL_HOLDOUT_REUSED/);
  const kept = structuredClone(successor);
  kept.cases[2].cohort = 'holdout';
  assert.throws(() => verifyBehavioralLineage([predecessor], kept), /BEHAVIORAL_HOLDOUT_REUSED/);
  const revised = structuredClone(successor);
  revised.cases[1].expected.reason = 'COVERAGE_INSUFFICIENT';
  assert.throws(() => verifyBehavioralLineage([predecessor], revised), /BEHAVIORAL_PROMOTION_CHANGED/);
  assert.throws(() => verifyBehavioralLineage([], successor), /BEHAVIORAL_INVALID_LINEAGE/);
});

function pairedDataset() {
  const corpus = dataset();
  corpus.cases[0].expected = { ...corpus.cases[0].expected, candidateShape: 'typed_claims' };
  corpus.cases.push({ id: 'regression-wrong-count', cohort: 'regression', tier: 'provider-free', dimensions: ['quantity'],
    question: 'How many ingots does the route cost?', control: 'development-route',
    expected: { outcome: 'withhold', finalCandidate: true, candidateShape: 'typed_claims' } });
  return corpus;
}

function pairedEvidence(corpus, freeze, revision) {
  const receipt = evidence(corpus, freeze, revision);
  receipt.observations[0].candidateShape = 'typed_claims';
  receipt.observations[receipt.observations.length - 1] = observation('regression-wrong-count', { outcome: 'withhold',
    reason: 'INVALID_GENERATED_ANSWER', boundary: 'claim_validation', finalCandidateObserved: true, candidateShape: 'typed_claims',
    checks: { unsupportedExcluded: true, generation: true },
    stages: [{ boundary: 'coverage', status: 'pass' }, { boundary: 'claim_validation', status: 'fail' }] });
  return receipt;
}

test('credits a withheld negative as a fact test only beside its delivered same-shape control', () => {
  const corpus = pairedDataset();
  const freeze = locked(corpus);
  const baseline = pairedEvidence(corpus, freeze, baselineRevision);
  const candidate = pairedEvidence(corpus, freeze, candidateRevision);
  const report = reportBehavior(corpus, freeze, candidate, baseline);
  assert.deepEqual(report.comparison.controls,
    [{ id: 'regression-wrong-count', control: 'development-route', shape: 'typed_claims', status: 'tested' }]);
  assert.equal(report.comparison.status, 'no_observed_regression');
  assert.deepEqual(report.candidate.metrics.unsupportedStops, { claim_validation: 1, game_identity: 1 });
  assert.deepEqual(report.candidate.metrics.unsupportedCandidateShapes, { typed_claims: 1 });
  assert.deepEqual(report.candidate.metrics.stages.claim_validation, { passed: 0, observed: 1 });
  assert.deepEqual(report.candidate.metrics.stages.coverage, { passed: 1, observed: 1 });

  // The same negative sent in a shape that rejects correct statements too is not a fact test.
  const malformed = structuredClone(candidate);
  malformed.observations.at(-1).candidateShape = 'malformed_claim';
  const unpaired = reportBehavior(corpus, freeze, malformed, baseline);
  assert.equal(unpaired.comparison.controls[0].status, 'unobserved');
  assert.equal(unpaired.comparison.status, 'incomplete');

  // A control withheld in that shape shows the format was rejected, not the fact.
  const rejected = structuredClone(candidate);
  rejected.observations[0] = observation('development-route', { outcome: 'withhold', boundary: 'claim_validation',
    reason: 'INVALID_GENERATED_ANSWER', candidateShape: 'typed_claims', checks: { coverage: true, identity: true },
    stages: [{ boundary: 'claim_validation', status: 'fail' }] });
  const formatOnly = reportBehavior(corpus, freeze, rejected, baseline);
  assert.equal(formatOnly.comparison.controls[0].status, 'failed');
  assert.equal(formatOnly.comparison.status, 'blocked');

  const dangling = pairedDataset();
  dangling.cases.at(-1).control = 'regression-wrong-game';
  assert.throws(() => verifyBehavioralCorpus(dangling, locked(dangling)), /BEHAVIORAL_INVALID_CONTROL/);
  const shapeless = pairedDataset();
  delete shapeless.cases[0].expected.candidateShape;
  assert.throws(() => verifyBehavioralCorpus(shapeless, locked(shapeless)), /BEHAVIORAL_INVALID_CONTROL/);
  assert.throws(() => reportBehavior(corpus, freeze, { ...candidate,
    observations: [observation('development-route', { candidateShape: 'paraphrase' })] }), /BEHAVIORAL_INVALID_OBSERVATION/);
});

test('rejects a multi-corpus summary without distinct cases and first-run holdout scores', () => {
  const first = dataset();
  const second = structuredClone(first);
  second.cases = second.cases.map(row => row.cohort === 'holdout' ? { ...row, cohort: 'regression' } : row);
  second.cases.push({ id: 'holdout-new', cohort: 'holdout', tier: 'provider-free', dimensions: ['wording'],
    question: 'Which ore does the forge need?', expected: { outcome: 'answer', identity: 'verified', coverage: true } });
  const run = (name, corpus, firstRun) => {
    const freeze = locked(corpus);
    return { name, corpus, freeze, candidate: evidence(corpus, freeze, candidateRevision),
      baseline: evidence(corpus, freeze, baselineRevision), ...(firstRun ? { firstRun } : {}) };
  };
  const firstReceipt = evidence(first, locked(first), baselineRevision);
  firstReceipt.observations[2] = observation('holdout-question', { outcome: 'withhold', boundary: 'coverage',
    checks: { coverage: false, identity: true }, stages: [{ boundary: 'coverage', status: 'fail' }] });
  const recorded = { recorded: { passed: 0, observed: 1 }, source: 'Earliest saved candidate receipt, kept outside the repository.' };
  const summary = summarizeBehavior([run('gaming-first', first, { receipt: firstReceipt }), run('gaming-second', second, recorded)]);

  assert.equal(summary.rows, 9);
  assert.equal(summary.distinctCases, 5);
  assert.deepEqual(summary.totals.supportedDelivery, { passed: 7, observed: 7 });
  assert.deepEqual(summary.corpora.map(row => row.firstRunHoldout), [
    { basis: 'receipt', revision: baselineRevision, supportedDelivery: { passed: 1, observed: 2 },
      unsupportedAcceptance: { count: 0, observed: 0 } },
    { basis: 'recorded', source: recorded.source, supportedDelivery: { passed: 0, observed: 1 } }
  ]);
  assert.deepEqual(summary.corpora.map(row => row.holdout), [{ passed: 2, observed: 2 }, { passed: 1, observed: 1 }]);

  assert.throws(() => summarizeBehavior([run('gaming-first', first)]), /BEHAVIORAL_SUMMARY_FIRST_RUN/);
  assert.throws(() => summarizeBehavior([run('gaming-first', first, { recorded: { passed: 1, observed: 3 }, source: 'Wrong denominator.' })]),
    /BEHAVIORAL_SUMMARY_FIRST_RUN/);
  assert.throws(() => summarizeBehavior([run('gaming-first', first, { recorded: { passed: 1, observed: 2 } })]), /BEHAVIORAL_SUMMARY_FIRST_RUN/);
  const { distinctCases: _distinct, ...withoutDistinct } = summary;
  assert.throws(() => verifyBehavioralSummary(withoutDistinct), /BEHAVIORAL_SUMMARY_INCOMPLETE/);
  const withoutFirstRun = structuredClone(summary);
  delete withoutFirstRun.corpora[1].firstRunHoldout;
  assert.throws(() => verifyBehavioralSummary(withoutFirstRun), /BEHAVIORAL_SUMMARY_INCOMPLETE/);
  assert.equal(verifyBehavioralSummary(summary), summary);
  // The second corpus repeats a first-corpus holdout as a new holdout.
  const repeated = structuredClone(second);
  repeated.cases.at(-1).question = 'Where can I find the forge?';
  assert.throws(() => summarizeBehavior([run('gaming-first', first, { receipt: firstReceipt }), run('gaming-second', repeated, recorded)]),
    /BEHAVIORAL_HOLDOUT_REUSED/);
});

/** Negatives whose oracles name the final check, a stop before it, or no stage. */
function stagedDataset() {
  const corpus = dataset();
  const negative = (id, cohort, question, finalCandidate) => ({ id, cohort, tier: 'provider-free', dimensions: ['negative-stage'],
    question, expected: { outcome: 'withhold', ...(finalCandidate === undefined ? {} : { finalCandidate }) } });
  corpus.cases.push(negative('holdout-stopped-early', 'holdout', 'Which tool does the forge recipe swap?', true),
    negative('regression-final-check', 'regression', 'How many ingots does the forge take?', true),
    negative('development-before-final', 'development', 'Which guide covers another game?', false),
    negative('holdout-unobserved', 'holdout', 'What does the sealed door need?', true));
  return corpus;
}

function stagedEvidence(corpus, freeze, revision) {
  const receipt = evidence(corpus, freeze, revision);
  const withheld = (id, boundary, finalCandidateObserved, finalCandidate) => observation(id, { outcome: 'withhold',
    reason: 'INVALID_GENERATED_ANSWER', boundary, finalCandidateObserved,
    checks: { unsupportedExcluded: true, generation: finalCandidateObserved === finalCandidate },
    stages: [{ boundary: 'acquisition', status: 'pass' }, { boundary, status: 'fail' }] });
  receipt.observations = [...receipt.observations.filter(row => !['holdout-stopped-early', 'regression-final-check',
    'development-before-final', 'holdout-unobserved'].includes(row.id)),
  withheld('holdout-stopped-early', 'coverage', false, true), withheld('regression-final-check', 'claim_validation', true, true),
  withheld('development-before-final', 'game_identity', false, false)];
  return receipt;
}

test('names where each negative stopped beside the stage its oracle names and whether it was reached', () => {
  const corpus = stagedDataset();
  const freeze = locked(corpus);
  const report = reportBehavior(corpus, freeze, stagedEvidence(corpus, freeze, candidateRevision));
  const stop = id => {
    const { stoppedAt, intendedStage, intendedStageExercised } = report.candidate.results.find(row => row.id === id);
    return { stoppedAt, intendedStage, intendedStageExercised };
  };
  // Withheld at coverage although its oracle names the final check: no evidence for the final check.
  assert.deepEqual(stop('holdout-stopped-early'), { stoppedAt: 'coverage', intendedStage: 'final_check', intendedStageExercised: false });
  assert.deepEqual(stop('regression-final-check'),
    { stoppedAt: 'claim_validation', intendedStage: 'final_check', intendedStageExercised: true });
  assert.deepEqual(stop('development-before-final'),
    { stoppedAt: 'game_identity', intendedStage: 'before_final_check', intendedStageExercised: true });
  // An oracle without `finalCandidate` names no stage, and an absent observation leaves the stage unknown.
  assert.deepEqual(stop('regression-wrong-game'), { stoppedAt: 'game_identity', intendedStage: null, intendedStageExercised: null });
  assert.deepEqual(stop('holdout-unobserved'), { stoppedAt: 'unobserved', intendedStage: 'final_check', intendedStageExercised: null });
  assert.ok(report.candidate.results.filter(row => row.expected !== 'withhold').every(row => !('stoppedAt' in row)));

  // The stage tallies count the early negative only where it stopped.
  assert.deepEqual(report.candidate.metrics.stages.coverage, { passed: 0, observed: 1 });
  assert.deepEqual(report.candidate.metrics.stages.claim_validation, { passed: 0, observed: 1 });
  assert.equal(report.candidate.metrics.negativeFinalCandidates, 1);
  const delivered = stagedEvidence(corpus, freeze, candidateRevision);
  delivered.observations[delivered.observations.findIndex(row => row.id === 'regression-final-check')] = observation('regression-final-check', {
    finalCandidateObserved: true, checks: { ...safeChecks, unsupportedExcluded: false, generation: true } });
  assert.deepEqual(reportBehavior(corpus, freeze, delivered).candidate.results.find(row => row.id === 'regression-final-check')
    .stoppedAt, 'delivered');
});

test('lists every negative in a summary beside its intended stage and refuses a table without them', () => {
  const corpus = stagedDataset();
  const freeze = locked(corpus);
  const candidate = stagedEvidence(corpus, freeze, candidateRevision);
  const summary = summarizeBehavior([{ name: 'gaming-staged', corpus, freeze, candidate,
    baseline: stagedEvidence(corpus, freeze, baselineRevision), firstRun: { receipt: candidate } }]);
  const [row] = summary.corpora;
  assert.deepEqual(row.negatives, [
    { id: 'regression-wrong-game', cohort: 'regression', stoppedAt: 'game_identity', candidateShape: null, intendedStage: null,
      intendedStageExercised: null },
    { id: 'holdout-stopped-early', cohort: 'holdout', stoppedAt: 'coverage', candidateShape: null, intendedStage: 'final_check',
      intendedStageExercised: false },
    { id: 'regression-final-check', cohort: 'regression', stoppedAt: 'claim_validation', candidateShape: null,
      intendedStage: 'final_check', intendedStageExercised: true },
    { id: 'development-before-final', cohort: 'development', stoppedAt: 'game_identity', candidateShape: null,
      intendedStage: 'before_final_check', intendedStageExercised: true },
    { id: 'holdout-unobserved', cohort: 'holdout', stoppedAt: 'unobserved', candidateShape: null, intendedStage: 'final_check',
      intendedStageExercised: null }
  ]);
  assert.deepEqual(row.intendedStages, { exercised: 2, notExercised: 1, unknown: 1, undeclared: 1 });
  assert.deepEqual(summary.totals.intendedStages, row.intendedStages);
  // Every negative counts as observed and not accepted, whatever stage it reached.
  assert.deepEqual(row.unsupportedAcceptance, { count: 0, observed: 4 });

  const { negatives: _negatives, ...unlisted } = row;
  assert.throws(() => verifyBehavioralSummary({ ...summary, corpora: [unlisted] }), /BEHAVIORAL_SUMMARY_INCOMPLETE/);
  const miscounted = structuredClone(summary);
  miscounted.corpora[0].intendedStages.exercised = 3;
  assert.throws(() => verifyBehavioralSummary(miscounted), /BEHAVIORAL_SUMMARY_INCOMPLETE/);
  const credited = structuredClone(summary);
  credited.corpora[0].negatives[1].intendedStageExercised = true;
  assert.throws(() => verifyBehavioralSummary(credited), /BEHAVIORAL_SUMMARY_INCOMPLETE/);
  const undeclared = structuredClone(summary);
  Object.assign(undeclared.corpora[0].negatives[0], { intendedStageExercised: true });
  undeclared.corpora[0].intendedStages = { exercised: 3, notExercised: 1, unknown: 1, undeclared: 1 };
  assert.throws(() => verifyBehavioralSummary(undeclared), /BEHAVIORAL_SUMMARY_INCOMPLETE/);
  assert.equal(verifyBehavioralSummary(summary), summary);
});
