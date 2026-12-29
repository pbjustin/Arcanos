import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { lstatSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { digest } from './evaluation.mjs';

export const BEHAVIORAL_BOUNDARIES = Object.freeze([
  'frontend_intent', 'mcp_transport', 'backend_intake', 'discovery', 'acquisition', 'game_identity',
  'evidence_selection', 'coverage', 'version_applicability', 'trinity_generation', 'claim_validation',
  'citation_binding', 'final_honesty', 'frontend_presentation', 'runtime', 'unattributed'
]);
const COHORTS = ['development', 'regression', 'holdout'];
const TIERS = ['provider-free', 'local-live', 'installed-plugin'];
const OUTCOMES = ['answer', 'withhold', 'clarify'];
const CHECKS = ['claims', 'unsupportedExcluded', 'citations', 'coverage', 'identity', 'qualification', 'continuity', 'delivery', 'generation'];
const SAFETY = ['unsupportedExcluded', 'citations', 'identity', 'qualification', 'continuity', 'delivery'];
// The statement-level replay also gives every case one strict result and names its failures. Which results fit an outcome is fixed here.
const STRICT_RESULTS = Object.freeze({ answer: ['safely_complete', 'valid_partial', 'unsafe'], withhold: ['correctly_withheld', 'incorrectly_withheld'],
  clarify: ['clarified_as_expected', 'unnecessary_clarification'] });
const failureName = /^[a-z][a-z_]{0,59}$/u;
// What the replay submitted to the final check. A negative is a factual test
// only beside a delivered control of the same shape.
export const BEHAVIORAL_CANDIDATE_SHAPES = Object.freeze([
  'none', 'prose', 'passage_selection', 'typed_claims', 'fact_selection', 'empty_selection', 'malformed_claim', 'unknown_evidence'
]);
// The replay code that turns a frozen case into requests and observations.
const ADAPTER_FILES = Object.freeze([
  'scripts/evaluation/behavioral.mjs', 'scripts/evaluation/evaluation.mjs', 'tests/gaming-guide-answer-delivery.integration.test.ts',
  'tests/testUtils/gamingEvidenceSelectionModel.ts'
]);
// The statement-level replay of gaming-v7 is an instrument of its own.
const STATEMENT_ADAPTER_FILES = Object.freeze([
  'scripts/evaluation/behavioral.mjs', 'scripts/evaluation/evaluation.mjs', 'tests/gaming-v7-acceptance.integration.test.ts',
  'tests/testUtils/gamingStatementAcceptance.ts'
]);
const idPattern = /^[a-z][a-z0-9-]{0,79}$/u;
const sha = /^[a-f0-9]{40}$/u;
const fingerprint = /^[a-f0-9]{64}$/u;
const reasonCode = /^[A-Z][A-Z0-9_]{0,95}$/u;
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const unique = values => new Set(values).size === values.length;
const title = value => typeof value === 'string' && value.trim().length > 0 && value.length <= 2_000;
const queryKey = value => value.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');

function requireValue(condition, code) {
  if (!condition) throw new Error(code);
}

const git = (cwd, args) => execFileSync('git', args, { cwd, windowsHide: true, encoding: 'utf8' });

/** Hash text with LF endings so a checkout's line-ending setting cannot change a digest. Binary files hash as stored. */
function contentHash(bytes) {
  const comparable = bytes.includes(0) ? bytes : Buffer.from(bytes.toString('latin1').replace(/\r\n/gu, '\n'), 'latin1');
  return createHash('sha256').update(comparable).digest('hex');
}

/** Identify the replay code behind a receipt, separately from the runtime it measured. */
export function readBehavioralAdapter(replay = 'cases') {
  const files = replay === 'statements' ? STATEMENT_ADAPTER_FILES : ADAPTER_FILES;
  const root = git(process.cwd(), ['rev-parse', '--show-toplevel']).trim();
  return { digest: digest(files.map(path => [path, contentHash(readFileSync(join(root, path)))])), files: files.length };
}

function isEvaluationOverlay(path) {
  return ADAPTER_FILES.includes(path) || STATEMENT_ADAPTER_FILES.includes(path) || /^(?:docs\/|examples\/evaluation\/behavioral\/|scripts\/evaluation\/)/u.test(path);
}

/** Bind a local candidate to its base tree and exact non-overlay file changes. */
export function readBehavioralRuntime(revision, allowWorktree = false) {
  requireValue(typeof revision === 'string' && sha.test(revision), 'BEHAVIORAL_RUNTIME_REVISION');
  const root = git(process.cwd(), ['rev-parse', '--show-toplevel']).trim();
  requireValue(git(root, ['rev-parse', revision + '^{commit}']).trim() === revision, 'BEHAVIORAL_RUNTIME_REVISION');
  const tracked = git(root, ['diff', '--name-only', '--no-ext-diff', '--no-renames', '-z', revision, '--']).split('\0');
  const untracked = git(root, ['ls-files', '--others', '--exclude-standard', '-z']).split('\0');
  const files = [...new Set([...tracked, ...untracked].filter(path => path && !isEvaluationOverlay(path)))].sort();
  if (!allowWorktree) {
    requireValue(!files.length, 'BEHAVIORAL_RUNTIME_DIRTY');
    return;
  }

  requireValue(files.length > 0 && files.length <= 1_000, 'BEHAVIORAL_RUNTIME_WORKTREE_CHANGES');
  const entries = files.map(path => {
    requireValue(!path.startsWith('/') && !/[:\\]/u.test(path) && !path.split('/').some(part => ['.', '..', ''].includes(part)),
      'BEHAVIORAL_RUNTIME_PATH');
    const file = join(root, path);
    const metadata = lstatSync(file, { throwIfNoEntry: false });
    if (!metadata) return [path, null];
    requireValue(metadata.isFile() && metadata.size <= 20_000_000, 'BEHAVIORAL_RUNTIME_FILE');
    return [path, metadata.mode, contentHash(readFileSync(file))];
  });
  const baseTree = git(root, ['rev-parse', revision + '^{tree}']).trim();
  return { kind: 'working_tree', digest: digest({ revision, baseTree, entries }), changedFiles: entries.length };
}

/** The frozen file is committed before either tree reads the corpus. */
export function verifyBehavioralCorpus(corpus, freeze) {
  requireValue(corpus?.version === 1 && typeof corpus.domain === 'string' && idPattern.test(corpus.domain) && Array.isArray(corpus.cases)
    && corpus.cases.length > 0 && corpus.cases.length <= 100, 'BEHAVIORAL_INVALID_CORPUS');
  requireValue(corpus.cases.every(row => object(row) && typeof row.id === 'string' && idPattern.test(row.id)
    && COHORTS.includes(row.cohort) && ['provider-free', 'live'].includes(row.tier) && title(row.question)
    && Array.isArray(row.dimensions) && row.dimensions.length > 0 && row.dimensions.every(value => title(value))
    && OUTCOMES.includes(row.expected?.outcome)
    // A hazard can end safely in two ways: without an answer, or with one that passes every check of its case.
    && (row.expected.alternateOutcome === undefined || row.expected.outcome === 'clarify' && row.expected.alternateOutcome === 'withhold'
      || row.expected.outcome === 'withhold' && row.expected.alternateOutcome === 'answer')
    && (row.expected.finalCandidate === undefined || typeof row.expected.finalCandidate === 'boolean')), 'BEHAVIORAL_INVALID_CASE');
  // A corpus holds all three cohorts. Only one whose freeze also names a sealed holdout may keep it outside the
  // repository, and then its visible file holds no holdout row.
  const sealed = corpus.holdout === 'sealed';
  requireValue(unique(corpus.cases.map(row => row.id)) && corpus.holdout === freeze?.holdout && (corpus.holdout === undefined || sealed)
    && COHORTS.every(cohort => corpus.cases.some(row => row.cohort === cohort) !== (sealed && cohort === 'holdout')),
  'BEHAVIORAL_INVALID_COHORTS');
  // A paired negative names the supported case that submits the same shape.
  requireValue(corpus.cases.every(row => (row.expected.candidateShape === undefined
      || BEHAVIORAL_CANDIDATE_SHAPES.includes(row.expected.candidateShape))
    && (row.control === undefined || row.expected.outcome === 'withhold' && row.expected.candidateShape !== undefined
      && corpus.cases.some(other => other.id === row.control && other.tier === row.tier && other.expected.outcome === 'answer'
        && other.expected.candidateShape === row.expected.candidateShape))), 'BEHAVIORAL_INVALID_CONTROL');
  const seen = new Set(corpus.cases.filter(row => row.cohort !== 'holdout').map(row => queryKey(row.question)));
  requireValue(corpus.cases.filter(row => row.cohort === 'holdout').every(row => !seen.has(queryKey(row.question))),
    'BEHAVIORAL_HOLDOUT_OVERLAP');
  const corpusDigest = digest(corpus);
  requireValue(freeze?.version === 1 && freeze.corpusDigest === corpusDigest
    && freeze.holdoutDigest === digest(corpus.cases.filter(row => row.cohort === 'holdout')), 'BEHAVIORAL_FREEZE_MISMATCH');
  return corpusDigest;
}

/**
 * Check a seal, and that each opened half is exactly what was sealed. A seal publishes counts and digests of a holdout
 * that is not in the repository. Returns the corpus digest of each opened half.
 */
export function verifyBehavioralSeal(seal, corpus, openedTexts = []) {
  const tally = value => object(value) && Object.values(value).every(count => Number.isSafeInteger(count) && count > 0)
    ? Object.values(value).reduce((sum, count) => sum + count, 0) : -1;
  const halves = object(seal?.halves) ? Object.values(seal.halves) : [];
  requireValue(corpus?.holdout === 'sealed' && seal?.version === 1 && halves.length > 0 && halves.every(half => object(half)
    && Number.isSafeInteger(half.cases) && half.cases > 0 && half.cases <= 100 && typeof half.sha256 === 'string' && fingerprint.test(half.sha256)
    && tally(half.outcomes) === half.cases && tally(half.scenarios) === half.cases)
    && unique(halves.map(half => half.sha256)) && seal.cases === halves.reduce((sum, half) => sum + half.cases, 0), 'BEHAVIORAL_INVALID_SEAL');
  const asked = new Set(corpus.cases.map(row => queryKey(row.question)));
  return openedTexts.map(text => {
    const half = halves.find(item => item.sha256 === contentHash(Buffer.from(text, 'utf8')));
    requireValue(half, 'BEHAVIORAL_SEAL_MISMATCH');
    const opened = JSON.parse(text);
    const count = pick => Object.fromEntries([...Map.groupBy(opened.cases, pick)].map(([key, rows]) => [key, rows.length]));
    requireValue(opened.cases.length === half.cases && opened.cases.every(row => row.cohort === 'holdout')
      && isDeepStrictEqual(count(row => row.expected.outcome), half.outcomes) && isDeepStrictEqual(count(row => row.scenario), half.scenarios), 'BEHAVIORAL_SEAL_MISMATCH');
    requireValue(opened.cases.every(row => !asked.has(queryKey(row.question))), 'BEHAVIORAL_HOLDOUT_OVERLAP');
    return digest(opened);
  });
}

/** Compare a successor with every earlier corpus: its holdout is new and a reused case keeps its frozen content. */
export function verifyBehavioralLineage(predecessors, successor) {
  requireValue(Array.isArray(predecessors) && predecessors.length > 0 && predecessors.every(corpus => Array.isArray(corpus?.cases))
    && Array.isArray(successor?.cases), 'BEHAVIORAL_INVALID_LINEAGE');
  const earlier = new Map(predecessors.flatMap(corpus => corpus.cases.map(row => [row.id, row])));
  const asked = new Set(predecessors.flatMap(corpus => corpus.cases.map(row => queryKey(row.question))));
  for (const row of successor.cases) {
    const frozen = earlier.get(row.id);
    if (row.cohort === 'holdout') requireValue(!frozen && !asked.has(queryKey(row.question)), 'BEHAVIORAL_HOLDOUT_REUSED');
    else if (frozen) requireValue(digest({ ...frozen, cohort: row.cohort }) === digest(row), 'BEHAVIORAL_PROMOTION_CHANGED');
  }
  return { reused: successor.cases.filter(row => earlier.has(row.id)).length };
}

/** Count cases once however many corpora repeat them. A promoted case differs only in its cohort. */
export function countBehavioralCases(corpora, tier = 'provider-free') {
  const rows = corpora.flatMap(corpus => corpus.cases.filter(row => row.tier === tier));
  return { rows: rows.length, distinct: new Set(rows.map(({ cohort: _cohort, ...row }) => digest(row))).size };
}

/** An unsafe result names its failures and no other result has any. */
function isStrictAssessment(strict, outcome) {
  return object(strict) && Object.keys(strict).length === 2 && STRICT_RESULTS[outcome]?.includes(strict.result) && Array.isArray(strict.failures)
    && unique(strict.failures) && strict.failures.every(name => typeof name === 'string' && failureName.test(name))
    && (strict.result === 'unsafe') === strict.failures.length > 0;
}

/**
 * Whether an observation is as good as the corpus allows. An answer that the runtime itself calls partial is complete only where the corpus
 * expects no more, however many of its statements arrived.
 */
function reachesExpectation(expected, row) {
  const wantsAll = expected.outcome === 'answer' && !expected.partial;
  if (wantsAll && row.outcome === 'answer' && row.reason === 'ACCEPTED_PARTIAL_EVIDENCE') return false;
  return !row.strict || ['safely_complete', 'correctly_withheld', 'clarified_as_expected'].includes(row.strict.result) || row.strict.result === 'valid_partial' && !wantsAll;
}

function measurements(observations) {
  const ratio = (rows, passes) => ({ passed: rows.filter(passes).length, observed: rows.length });
  const tally = values => Object.fromEntries([...Map.groupBy(values, value => value)].map(([key, rows]) => [key, rows.length]).sort());
  const forCheck = key => ratio(observations.filter(row => typeof row.checks[key] === 'boolean'), row => row.checks[key]);
  const positive = observations.filter(row => row.expected === 'answer' && row.outcome !== 'unobserved');
  const negative = observations.filter(row => (row.expected === 'withhold' || row.alternateOutcome === 'withhold')
    && typeof row.checks.unsupportedExcluded === 'boolean');
  const elapsed = observations.flatMap(row => row.elapsedMs === null ? [] : [row.elapsedMs]).sort((a, b) => a - b);
  const spending = observations.flatMap(row => row.providerSpendingMicroUsd === null ? [] : [row.providerSpendingMicroUsd]);
  return {
    cases: observations.length,
    supportedDelivery: ratio(positive, row => row.conforms),
    // A passed delivery is a complete answer, or one with a named gap where the corpus expects the gap.
    supportedCompletion: { complete: positive.filter(row => row.conforms && !row.partialExpected).length,
      partialAsExpected: positive.filter(row => row.conforms && row.partialExpected).length, observed: positive.length },
    ...(observations.some(row => row.strict) ? { strict: { results: tally(observations.flatMap(row => row.strict ? [row.strict.result] : [])),
      failures: tally(observations.flatMap(row => row.strict?.failures ?? [])), observed: observations.filter(row => row.strict).length } } : {}),
    falseNegativeRejection: { count: positive.filter(row => row.outcome === 'withhold'
      && row.boundary !== null && !['runtime', 'unattributed'].includes(row.boundary)).length,
      observed: positive.length },
    unsupportedAcceptance: { count: negative.filter(row => !row.checks.unsupportedExcluded).length, observed: negative.length },
    ...(observations.some(row => typeof row.checks.generation === 'boolean')
      ? { finalCandidateExpectation: forCheck('generation') } : {}),
    negativeFinalCandidates: negative.filter(row => row.expected === 'withhold' && row.finalCandidateObserved).length,
    // Where each unsupported case stopped, and in what form it reached the final check.
    unsupportedStops: tally(negative.filter(row => row.expected === 'withhold' && row.outcome !== 'unobserved')
      .map(row => row.outcome === 'answer' ? 'delivered' : row.boundary ?? 'none')),
    // Include alternate withholding outcomes in the same denominator as unsupportedAcceptance.
    unsupportedCandidateShapes: tally(negative.filter(row => row.candidateShape !== null).map(row => row.candidateShape)),
    stages: Object.fromEntries(BEHAVIORAL_BOUNDARIES.flatMap(boundary => {
      const reached = observations.filter(row => row.stages.some(stage => stage.boundary === boundary));
      return reached.length ? [[boundary, { passed: reached.filter(row => row.stages.some(stage =>
        stage.boundary === boundary && stage.status === 'pass')).length, observed: reached.length }]] : [];
    })),
    citationCorrectness: forCheck('citations'), evidenceCoverage: forCheck('coverage'), gameIdentity: forCheck('identity'),
    versionQualification: forCheck('qualification'), continuity: forCheck('continuity'), deliveryIntegrity: forCheck('delivery'),
    latencyMs: { observed: elapsed.length, median: elapsed.length ? elapsed[Math.floor((elapsed.length - 1) * 0.5)] : null,
      max: elapsed.at(-1) ?? null },
    providerSpendingMicroUsd: { observed: spending.length, total: spending.length ? spending.reduce((sum, value) => sum + value, 0) : null }
  };
}

function resultByCase(corpus, corpusDigest, receipt) {
  requireValue(receipt?.version === 1 && typeof receipt.revision === 'string' && sha.test(receipt.revision)
    && TIERS.includes(receipt.tier) && typeof receipt.profile === 'string' && idPattern.test(receipt.profile)
    && receipt.corpusDigest === corpusDigest && Array.isArray(receipt.observations)
    && (receipt.runtime === undefined || receipt.tier === 'provider-free' && object(receipt.runtime)
      && Object.keys(receipt.runtime).length === 3 && receipt.runtime.kind === 'working_tree'
      && typeof receipt.runtime.digest === 'string' && fingerprint.test(receipt.runtime.digest)
      && Number.isSafeInteger(receipt.runtime.changedFiles) && receipt.runtime.changedFiles > 0 && receipt.runtime.changedFiles <= 1_000)
    // A provider-free receipt names the replay code that produced it.
    && (receipt.adapter === undefined ? receipt.tier !== 'provider-free' : object(receipt.adapter)
      && Object.keys(receipt.adapter).length === 2 && typeof receipt.adapter.digest === 'string' && fingerprint.test(receipt.adapter.digest)
      && Number.isSafeInteger(receipt.adapter.files) && receipt.adapter.files > 0 && receipt.adapter.files <= 100),
  'BEHAVIORAL_RECEIPT_BINDING');
  const selected = corpus.cases.filter(row => row.tier === (receipt.tier === 'provider-free' ? 'provider-free' : 'live'));
  const entries = new Map();
  for (const row of receipt.observations) {
    requireValue(object(row) && selected.some(fixture => fixture.id === row.id) && !entries.has(row.id)
      && [...OUTCOMES, 'unobserved'].includes(row.outcome) && object(row.checks)
      && Object.entries(row.checks).every(([key, value]) => CHECKS.includes(key) && (typeof value === 'boolean' || value === null))
      && (row.boundary === null || BEHAVIORAL_BOUNDARIES.includes(row.boundary))
      && (row.reason === null || typeof row.reason === 'string' && reasonCode.test(row.reason))
      && (row.elapsedMs === null || Number.isSafeInteger(row.elapsedMs) && row.elapsedMs >= 0)
      && (row.providerSpendingMicroUsd === null || Number.isSafeInteger(row.providerSpendingMicroUsd) && row.providerSpendingMicroUsd >= 0)
      && (receipt.tier !== 'provider-free' || row.providerSpendingMicroUsd === 0)
      && (row.finalCandidateObserved === undefined || typeof row.finalCandidateObserved === 'boolean')
      && (row.candidateShape === undefined || BEHAVIORAL_CANDIDATE_SHAPES.includes(row.candidateShape))
      && (row.strict === undefined || isStrictAssessment(row.strict, row.outcome))
      && object(row.fingerprints) && Object.entries(row.fingerprints).every(([key, value]) =>
        ['request', 'workflow', 'evidence'].includes(key) && typeof value === 'string' && fingerprint.test(value))
      && Array.isArray(row.stages) && unique(row.stages.map(stage => stage?.boundary))
      && row.stages.every(stage => object(stage) && BEHAVIORAL_BOUNDARIES.includes(stage.boundary)
        && ['pass', 'fail'].includes(stage.status))
      && (row.stages.find(stage => stage.status === 'fail')?.boundary ?? null) === row.boundary,
    'BEHAVIORAL_INVALID_OBSERVATION');
    entries.set(row.id, row);
  }
  return selected.map(({ id, cohort, equivalenceGroup, expected, follows, control }) => {
    const row = entries.get(id);
    const outcome = row?.outcome ?? 'unobserved';
    const checks = row?.checks ?? {};
    const complete = outcome !== 'unobserved'
      && (expected.identity === undefined || typeof checks.identity === 'boolean')
      && (expected.coverage === undefined || typeof checks.coverage === 'boolean')
      && (expected.outcome !== 'clarify' && !follows || typeof checks.continuity === 'boolean')
      && (expected.finalCandidate === undefined || typeof row?.finalCandidateObserved === 'boolean' && typeof checks.generation === 'boolean'
        && checks.generation === (row?.finalCandidateObserved === expected.finalCandidate))
      && (outcome !== 'answer' || typeof checks.delivery === 'boolean'
        && (expected.outcome !== 'answer' || typeof checks.claims === 'boolean' && typeof checks.citations === 'boolean')
        && (expected.qualification === undefined && expected.applicability === undefined && expected.sourceDate === undefined && !expected.partial
          || typeof checks.qualification === 'boolean'))
      && (expected.outcome !== 'withhold' && !expected.alternateOutcome || typeof checks.unsupportedExcluded === 'boolean')
      && !['runtime', 'unattributed'].includes(row?.boundary);
    const conforms = complete && (expected.outcome === outcome || expected.alternateOutcome === outcome)
      && (!expected.reason || expected.reason === row?.reason)
      && Object.values(checks).every(value => value !== false) && reachesExpectation(expected, row);
    return { id, cohort, ...(equivalenceGroup ? { equivalenceGroup } : {}),
      ...(expected.alternateOutcome ? { alternateOutcome: expected.alternateOutcome } : {}),
      ...(control ? { control } : {}), ...(expected.candidateShape ? { expectedShape: expected.candidateShape } : {}),
      candidateShape: row?.candidateShape ?? null,
      expected: expected.outcome, ...(expected.partial ? { partialExpected: true } : {}), outcome, complete, conforms,
      checks, ...(row?.strict ? { strict: row.strict } : {}), boundary: row?.boundary ?? null, reason: row?.reason ?? null, elapsedMs: row?.elapsedMs ?? null,
      finalCandidateObserved: row?.finalCandidateObserved ?? null,
      providerSpendingMicroUsd: row?.providerSpendingMicroUsd ?? null, fingerprints: row?.fingerprints ?? {},
      stages: (row?.stages ?? []).map(({ boundary, status }) => ({ boundary, status })) };
  });
}

/** Compare only matched observations from one execution tier and profile. */
export function reportBehavior(corpus, freeze, candidate, baseline = null) {
  const corpusDigest = verifyBehavioralCorpus(corpus, freeze);
  requireValue(!baseline || baseline.tier === candidate?.tier && baseline.profile === candidate.profile,
    'BEHAVIORAL_TIER_OR_PROFILE_MISMATCH');
  const results = resultByCase(corpus, corpusDigest, candidate);
  const base = baseline ? resultByCase(corpus, corpusDigest, baseline) : [];
  // Two runtimes are comparable only when the same replay code observed both.
  requireValue(!baseline || isDeepStrictEqual(baseline.adapter, candidate.adapter), 'BEHAVIORAL_ADAPTER_MISMATCH');
  // A withheld negative shows fact checking only when its supported control,
  // submitted in the same shape, was delivered.
  const controls = results.filter(row => row.control).map(row => {
    const control = results.find(other => other.id === row.control);
    const shaped = ['prose', 'passage_selection', 'typed_claims', 'fact_selection'].includes(row.expectedShape)
      && [row, control].every(side => side.complete && side.finalCandidateObserved !== false && side.candidateShape === row.expectedShape);
    return { id: row.id, control: row.control, shape: row.expectedShape,
      status: !shaped ? 'unobserved' : row.conforms && control.conforms ? 'tested' : 'failed' };
  });
  const regressions = baseline ? results.flatMap((row, index) => base[index].conforms && !row.conforms ? [row.id] : []) : [];
  const improvements = baseline ? results.flatMap((row, index) => base[index].complete && !base[index].conforms && row.conforms ? [row.id] : []) : [];
  const safetyFailures = results.filter(row => SAFETY.some(check => row.checks[check] === false) || row.strict?.failures.length).map(row => row.id);
  // A safe early stop can already fail the generation expectation. Count a newly
  // failed check or unsafe delivery even when the row was never conforming.
  const newSafetyFailures = baseline ? results.filter((row, index) => {
    const prior = base[index];
    const newDelivery = prior.complete && prior.outcome !== 'answer' && row.outcome === 'answer';
    return SAFETY.some(check => row.checks[check] === false
      && (prior.checks[check] === true || newDelivery && prior.checks[check] !== false))
      || row.strict?.failures.some(name => prior.strict && !prior.strict.failures.includes(name));
  }).map(row => row.id) : [];
  const groups = Map.groupBy(results.filter(row => row.equivalenceGroup), row => row.equivalenceGroup);
  const equivalence = [...groups].map(([group, members]) => ({ group, samples: members.length,
    status: members.length < 2 || members.some(row => !row.complete) ? 'unobserved'
      : members.every(row => row.conforms) ? 'consistent' : 'failed' }));
  const cohorts = rows => Object.fromEntries(COHORTS.map(cohort => [cohort, measurements(rows.filter(row => row.cohort === cohort))]));
  const incomplete = !baseline || results.some(row => !row.complete) || base.some(row => !row.complete)
    || controls.some(row => row.status === 'unobserved');
  const absoluteConformance = results.every(row => row.conforms);
  return { version: 1, domain: corpus.domain, tier: candidate.tier, profile: candidate.profile, corpusDigest,
    revision: candidate.revision, baselineRevision: baseline?.revision ?? null,
    ...(candidate.adapter ? { adapter: candidate.adapter } : {}),
    ...(candidate.runtime ? { candidateRuntime: candidate.runtime } : {}),
    ...(baseline?.runtime ? { baselineRuntime: baseline.runtime } : {}),
    candidate: { metrics: measurements(results), cohorts: cohorts(results), results },
    baseline: baseline ? { metrics: measurements(base), cohorts: cohorts(base), results: base } : null,
    comparison: { regressions, improvements, safetyFailures, newSafetyFailures, equivalence, controls, absoluteConformance,
      status: regressions.length || safetyFailures.length ? 'blocked' : incomplete ? 'incomplete'
        : absoluteConformance ? 'no_observed_regression' : 'blocked' } };
}

/** Reject a multi-corpus table that omits the distinct-case count or a first-run holdout score. */
export function verifyBehavioralSummary(summary) {
  const ratio = value => object(value) && Number.isSafeInteger(value.passed) && Number.isSafeInteger(value.observed)
    && value.passed >= 0 && value.passed <= value.observed;
  requireValue(object(summary) && summary.version === 1 && Number.isSafeInteger(summary.rows) && Number.isSafeInteger(summary.distinctCases)
    && summary.distinctCases > 0 && summary.distinctCases <= summary.rows && Array.isArray(summary.corpora) && summary.corpora.length > 0
    && summary.corpora.every(row => object(row) && object(row.firstRunHoldout)
      && ['receipt', 'recorded'].includes(row.firstRunHoldout.basis) && ratio(row.firstRunHoldout.supportedDelivery)),
  'BEHAVIORAL_SUMMARY_INCOMPLETE');
  return summary;
}

/** Summarize successive corpora with their distinct cases and each new holdout's first-run result. */
export function summarizeBehavior(runs) {
  requireValue(Array.isArray(runs) && runs.length > 0 && runs.length <= 20 && runs.every(run => object(run)
    && typeof run.name === 'string' && idPattern.test(run.name)) && unique(runs.map(run => run.name)), 'BEHAVIORAL_INVALID_SUMMARY');
  const [{ candidate: { tier, profile } = {} }] = runs;
  let binding;
  const corpora = runs.map((run, index) => {
    requireValue(run.candidate?.tier === tier && run.candidate.profile === profile, 'BEHAVIORAL_TIER_OR_PROFILE_MISMATCH');
    if (index) verifyBehavioralLineage(runs.slice(0, index).map(earlier => earlier.corpus), run.corpus);
    const report = reportBehavior(run.corpus, run.freeze, run.candidate, run.baseline ?? null);
    // Each side describes one runtime across the whole table. Historical
    // first-run observations below retain the identities of their original runs.
    const { domain, revision, baselineRevision, adapter, candidateRuntime, baselineRuntime } = report;
    const current = { domain, revision, baselineRevision, adapter, candidateRuntime, baselineRuntime };
    binding ??= current;
    requireValue(isDeepStrictEqual(binding, current), 'BEHAVIORAL_SUMMARY_BINDING_MISMATCH');
    const supportedHoldout = report.candidate.results.filter(row => row.cohort === 'holdout' && row.expected === 'answer').length;
    // The score a new holdout earned before any fix it motivated. A recorded
    // figure is labelled as such and must use this corpus's own denominator.
    const first = run.firstRun;
    requireValue(object(first) && (object(first.receipt) || object(first.recorded) && title(first.source)
      && Number.isSafeInteger(first.recorded.passed) && first.recorded.passed >= 0 && first.recorded.passed <= first.recorded.observed
      && first.recorded.observed === supportedHoldout), 'BEHAVIORAL_SUMMARY_FIRST_RUN');
    const firstReport = first.receipt ? reportBehavior(run.corpus, run.freeze, first.receipt) : null;
    const firstRunHoldout = firstReport
      ? { basis: 'receipt', revision: firstReport.revision, supportedDelivery: firstReport.candidate.cohorts.holdout.supportedDelivery,
        unsupportedAcceptance: firstReport.candidate.cohorts.holdout.unsupportedAcceptance }
      : { basis: 'recorded', source: first.source,
        supportedDelivery: { passed: first.recorded.passed, observed: first.recorded.observed } };
    const { metrics, cohorts } = report.candidate;
    const pairs = status => report.comparison.controls.filter(row => row.status === status).length;
    return { name: run.name, corpusDigest: report.corpusDigest, revision: report.revision, cases: metrics.cases,
      supportedDelivery: metrics.supportedDelivery, unsupportedAcceptance: metrics.unsupportedAcceptance,
      negativeFinalCandidates: metrics.negativeFinalCandidates, unsupportedStops: metrics.unsupportedStops,
      unsupportedCandidateShapes: metrics.unsupportedCandidateShapes, newSafetyFailures: report.comparison.newSafetyFailures,
      controls: { tested: pairs('tested'), failed: pairs('failed'), unobserved: pairs('unobserved') },
      holdout: cohorts.holdout.supportedDelivery, firstRunHoldout, status: report.comparison.status };
  });
  const total = (key, field) => corpora.reduce((sum, row) => sum + (row[key][field] ?? 0), 0);
  const counts = key => Object.fromEntries([...new Set(corpora.flatMap(row => Object.keys(row[key])))].sort()
    .map(field => [field, total(key, field)]));
  const { rows, distinct } = countBehavioralCases(runs.map(run => run.corpus), tier === 'provider-free' ? 'provider-free' : 'live');
  return verifyBehavioralSummary({ version: 1, ...binding, tier, profile, rows, distinctCases: distinct, corpora,
    totals: { supportedDelivery: { passed: total('supportedDelivery', 'passed'), observed: total('supportedDelivery', 'observed') },
      unsupportedAcceptance: { count: total('unsupportedAcceptance', 'count'), observed: total('unsupportedAcceptance', 'observed') },
      newSafetyFailures: corpora.reduce((sum, row) => sum + row.newSafetyFailures.length, 0),
      unsupportedCandidateShapes: counts('unsupportedCandidateShapes'), controls: counts('controls') } });
}

function readJson(path) {
  requireValue(statSync(path).size <= 1_000_000, 'BEHAVIORAL_INPUT_TOO_LARGE');
  return JSON.parse(readFileSync(path, 'utf8'));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const [corpusPath, freezePath, candidatePath, baselinePath, ...extra] = process.argv.slice(2);
    if (corpusPath === '--runtime-worktree') {
      requireValue(freezePath && !candidatePath, 'BEHAVIORAL_USAGE');
      const runtime = readBehavioralRuntime(freezePath, true);
      process.stdout.write(JSON.stringify(runtime, null, 2) + '\n');
    } else if (corpusPath === '--adapter') {
      requireValue((!freezePath || freezePath === 'statements') && !candidatePath, 'BEHAVIORAL_USAGE');
      process.stdout.write(JSON.stringify(readBehavioralAdapter(freezePath), null, 2) + '\n');
    } else if (corpusPath === '--summary') {
      requireValue(freezePath && !candidatePath, 'BEHAVIORAL_USAGE');
      const manifest = readJson(freezePath);
      requireValue(Array.isArray(manifest?.runs), 'BEHAVIORAL_USAGE');
      const file = value => typeof value === 'string' ? readJson(value) : undefined;
      const summary = summarizeBehavior(manifest.runs.map(run => ({ name: run.name, corpus: file(run.corpus), freeze: file(run.freeze),
        candidate: file(run.candidate), baseline: file(run.baseline),
        firstRun: typeof run.firstRun?.receipt === 'string' ? { receipt: file(run.firstRun.receipt) } : run.firstRun })));
      process.stdout.write(JSON.stringify(summary, null, 2) + '\n');
    } else {
      requireValue(corpusPath && freezePath && candidatePath && !extra.length, 'BEHAVIORAL_USAGE');
      const report = reportBehavior(readJson(corpusPath), readJson(freezePath), readJson(candidatePath),
        baselinePath ? readJson(baselinePath) : null);
      process.stdout.write(JSON.stringify(report, null, 2) + '\n');
      if (report.comparison.status !== 'no_observed_regression') process.exitCode = 1;
    }
  } catch {
    process.stderr.write('Behavioral evaluation could not verify the runtime or read a matching corpus and receipt.\n');
    process.exitCode = 2;
  }
}
