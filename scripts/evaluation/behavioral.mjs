import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { lstatSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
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
// The replay code that turns a frozen case into requests and observations.
const ADAPTER_FILES = Object.freeze([
  'scripts/evaluation/behavioral.mjs', 'scripts/evaluation/evaluation.mjs', 'tests/gaming-guide-answer-delivery.integration.test.ts'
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
export function readBehavioralAdapter() {
  const root = git(process.cwd(), ['rev-parse', '--show-toplevel']).trim();
  return { digest: digest(ADAPTER_FILES.map(path => [path, contentHash(readFileSync(join(root, path)))])), files: ADAPTER_FILES.length };
}

function isEvaluationOverlay(path) {
  return path === 'tests/gaming-guide-answer-delivery.integration.test.ts'
    || /^(?:docs\/|examples\/evaluation\/behavioral\/|scripts\/evaluation\/)/u.test(path);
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
    && (row.expected.alternateOutcome === undefined || row.expected.outcome === 'clarify' && row.expected.alternateOutcome === 'withhold')
    && (row.expected.finalCandidate === undefined || typeof row.expected.finalCandidate === 'boolean')), 'BEHAVIORAL_INVALID_CASE');
  requireValue(unique(corpus.cases.map(row => row.id)) && COHORTS.every(cohort => corpus.cases.some(row => row.cohort === cohort)),
    'BEHAVIORAL_INVALID_COHORTS');
  const seen = new Set(corpus.cases.filter(row => row.cohort !== 'holdout').map(row => queryKey(row.question)));
  requireValue(corpus.cases.filter(row => row.cohort === 'holdout').every(row => !seen.has(queryKey(row.question))),
    'BEHAVIORAL_HOLDOUT_OVERLAP');
  const corpusDigest = digest(corpus);
  requireValue(freeze?.version === 1 && freeze.corpusDigest === corpusDigest
    && freeze.holdoutDigest === digest(corpus.cases.filter(row => row.cohort === 'holdout')), 'BEHAVIORAL_FREEZE_MISMATCH');
  return corpusDigest;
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

function measurements(observations) {
  const ratio = (rows, passes) => ({ passed: rows.filter(passes).length, observed: rows.length });
  const forCheck = key => ratio(observations.filter(row => typeof row.checks[key] === 'boolean'), row => row.checks[key]);
  const positive = observations.filter(row => row.expected === 'answer' && row.outcome !== 'unobserved');
  const negative = observations.filter(row => (row.expected === 'withhold' || row.alternateOutcome === 'withhold')
    && typeof row.checks.unsupportedExcluded === 'boolean');
  const elapsed = observations.flatMap(row => row.elapsedMs === null ? [] : [row.elapsedMs]).sort((a, b) => a - b);
  const spending = observations.flatMap(row => row.providerSpendingMicroUsd === null ? [] : [row.providerSpendingMicroUsd]);
  return {
    cases: observations.length,
    supportedDelivery: ratio(positive, row => row.conforms),
    falseNegativeRejection: { count: positive.filter(row => row.outcome === 'withhold'
      && row.boundary !== null && !['runtime', 'unattributed'].includes(row.boundary)).length,
      observed: positive.length },
    unsupportedAcceptance: { count: negative.filter(row => !row.checks.unsupportedExcluded).length, observed: negative.length },
    ...(observations.some(row => typeof row.checks.generation === 'boolean')
      ? { finalCandidateExpectation: forCheck('generation') } : {}),
    negativeFinalCandidates: negative.filter(row => row.expected === 'withhold' && row.finalCandidateObserved).length,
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
      && object(row.fingerprints) && Object.entries(row.fingerprints).every(([key, value]) =>
        ['request', 'workflow', 'evidence'].includes(key) && typeof value === 'string' && fingerprint.test(value))
      && Array.isArray(row.stages) && unique(row.stages.map(stage => stage?.boundary))
      && row.stages.every(stage => object(stage) && BEHAVIORAL_BOUNDARIES.includes(stage.boundary)
        && ['pass', 'fail'].includes(stage.status))
      && (row.stages.find(stage => stage.status === 'fail')?.boundary ?? null) === row.boundary,
    'BEHAVIORAL_INVALID_OBSERVATION');
    entries.set(row.id, row);
  }
  return selected.map(({ id, cohort, equivalenceGroup, expected, follows }) => {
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
      && Object.values(checks).every(value => value !== false);
    return { id, cohort, ...(equivalenceGroup ? { equivalenceGroup } : {}),
      ...(expected.alternateOutcome ? { alternateOutcome: expected.alternateOutcome } : {}),
      expected: expected.outcome, outcome, complete, conforms,
      checks, boundary: row?.boundary ?? null, reason: row?.reason ?? null, elapsedMs: row?.elapsedMs ?? null,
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
  requireValue(!baseline || baseline.adapter?.digest === candidate.adapter?.digest, 'BEHAVIORAL_ADAPTER_MISMATCH');
  const regressions = baseline ? results.flatMap((row, index) => base[index].conforms && !row.conforms ? [row.id] : []) : [];
  const improvements = baseline ? results.flatMap((row, index) => base[index].complete && !base[index].conforms && row.conforms ? [row.id] : []) : [];
  const safetyFailures = results.filter(row => SAFETY.some(check => row.checks[check] === false)).map(row => row.id);
  const groups = Map.groupBy(results.filter(row => row.equivalenceGroup), row => row.equivalenceGroup);
  const equivalence = [...groups].map(([group, members]) => ({ group, samples: members.length,
    status: members.length < 2 || members.some(row => !row.complete) ? 'unobserved'
      : members.every(row => row.conforms) ? 'consistent' : 'failed' }));
  const cohorts = rows => Object.fromEntries(COHORTS.map(cohort => [cohort, measurements(rows.filter(row => row.cohort === cohort))]));
  const incomplete = !baseline || results.some(row => !row.complete) || base.some(row => !row.complete);
  const absoluteConformance = results.every(row => row.conforms);
  return { version: 1, domain: corpus.domain, tier: candidate.tier, profile: candidate.profile, corpusDigest,
    revision: candidate.revision, baselineRevision: baseline?.revision ?? null,
    ...(candidate.adapter ? { adapter: candidate.adapter } : {}),
    ...(candidate.runtime ? { candidateRuntime: candidate.runtime } : {}),
    ...(baseline?.runtime ? { baselineRuntime: baseline.runtime } : {}),
    candidate: { metrics: measurements(results), cohorts: cohorts(results), results },
    baseline: baseline ? { metrics: measurements(base), cohorts: cohorts(base), results: base } : null,
    comparison: { regressions, improvements, safetyFailures, equivalence, absoluteConformance,
      status: regressions.length || safetyFailures.length ? 'blocked' : incomplete ? 'incomplete'
        : absoluteConformance ? 'no_observed_regression' : 'blocked' } };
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
      requireValue(!freezePath, 'BEHAVIORAL_USAGE');
      process.stdout.write(JSON.stringify(readBehavioralAdapter(), null, 2) + '\n');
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
