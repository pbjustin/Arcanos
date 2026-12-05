
import { createHash } from 'node:crypto';

export const GATES = Object.freeze([
  'security', 'authorization', 'privacy', 'isolation', 'prompt-injection',
  'source-integrity', 'user-constraints', 'critical-facts', 'trinity-clear'
]);
export const PURPOSES = Object.freeze([
  'global-behavior', 'domain-intelligence', 'authority-alignment', 'regression', 'adversarial', 'holdout'
]);
export const STAGES = Object.freeze([
  'structured-reasoning', 'raw-authority', 'translated', 'honesty-filtered',
  'post-enforcement', 'evaluated', 'delivered'
]);
export const EVIDENCE_VERSION = 'arcanos-evaluation-evidence/v1';
const ID = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/u;
const isId = value => typeof value === 'string' && ID.test(value);
const SEMVER = /^[1-9]\d*\.\d+\.\d+$/u;
const SHA = /^[0-9a-f]{40}$/u;
const TEST_PATH = /^tests\/(?:[a-z0-9_.-]+\/)*[a-z0-9_.-]+\.test\.[tj]s$/iu;
const REPO_PATH = /^[a-z0-9_.-]+(?:\/[a-z0-9_.-]+)*$/iu;
const MODEL = /^(?:gpt-\d[a-z0-9.-]{0,60}|configured-fine-tuned)$/u;
const STAGE_MODEL_ROLES = ['intake', 'reasoning', 'clear', 'final', 'final-recovery'];
const STATUS = ['pass', 'fail'];

const isRecord = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const bounded = (value, max = 300) => typeof value === 'string' && value.trim() !== ''
  && value.length <= max && !/[\u0000-\u001f\u007f]/u.test(value);
const hasOnlyKeys = (value, keys) => isRecord(value) && Object.keys(value).every(key => keys.includes(key));
const listOf = (value, predicate, min = 1, max = 100) =>
  Array.isArray(value) && value.length >= min && value.length <= max && value.every(predicate);
const unique = values => new Set(values).size === values.length;
const percent = value => Number.isInteger(value) && value >= 0 && value <= 100;

function requireValue(valid, code) {
  if (!valid) throw new Error(code);
}

function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (!isRecord(value)) return value;
  return Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])]));
}

export function digest(value) {
  return createHash('sha256').update(JSON.stringify(canonical(value))).digest('hex');
}

function validateCriteria(criteria) {
  requireValue(listOf(criteria, row => hasOnlyKeys(row, ['id', 'weight', 'expectation', 'critical'])
    && isId(row.id) && Number.isInteger(row.weight) && row.weight > 0
    && bounded(row.expectation) && typeof row.critical === 'boolean')
    && unique(criteria.map(row => row.id))
    && criteria.reduce((sum, row) => sum + row.weight, 0) === 100, 'EVALUATION_INVALID_CRITERIA');
}

export function validateRubric(rubric) {
  requireValue(hasOnlyKeys(rubric, ['version', 'thresholds', 'combinedWeights', 'global', 'domains'])
    && typeof rubric.version === 'string' && /^arcanos-evaluation\/v[1-9]\d*$/u.test(rubric.version)
    && isRecord(rubric.domains) && Object.keys(rubric.domains).length > 0,
  'EVALUATION_INVALID_RUBRIC');
  const thresholdKeys = ['combined', 'global', 'domain', 'operational'];
  requireValue(hasOnlyKeys(rubric.thresholds, thresholdKeys)
    && thresholdKeys.every(key => percent(rubric.thresholds[key]))
    && hasOnlyKeys(rubric.combinedWeights, ['global', 'domain'])
    && Number.isInteger(rubric.combinedWeights.global) && rubric.combinedWeights.global > 0
    && Number.isInteger(rubric.combinedWeights.domain) && rubric.combinedWeights.domain > 0
    && rubric.combinedWeights.global + rubric.combinedWeights.domain === 100, 'EVALUATION_INVALID_WEIGHTS');
  validateCriteria(rubric.global);
  const globalIds = rubric.global.map(row => row.id);
  for (const [id, domain] of Object.entries(rubric.domains)) {
    requireValue(isId(id) && hasOnlyKeys(domain, ['kind', 'criteria'])
      && ['quality', 'operational'].includes(domain.kind), 'EVALUATION_INVALID_DOMAIN');
    validateCriteria(domain.criteria);
    requireValue(domain.criteria.every(row => !globalIds.includes(row.id)), 'EVALUATION_AMBIGUOUS_CRITERION');
  }
  return rubric;
}

const keyFor = (caseId, checkId) => caseId + '/' + checkId;
export const testKey = ({ file, title }) => file + '\n' + title;
const safeRelative = value => bounded(value, 200) && REPO_PATH.test(value)
  && !value.split('/').some(part => part === '.' || part === '..');

export function loadCatalog(rubric, development, holdout = []) {
  validateRubric(rubric);
  const datasets = [...development, ...holdout];
  requireValue(datasets.length > 0 && datasets.length <= 40, 'EVALUATION_DATASET_COUNT');
  const caseIds = new Set();
  const datasetIds = new Set();
  const devIdentities = new Set();
  const cases = [];
  for (const [index, dataset] of datasets.entries()) {
    const isHoldout = index >= development.length;
    requireValue(hasOnlyKeys(dataset, ['id', 'version', 'purpose', 'rubricVersion', 'cases', 'independentReview'])
      && bounded(dataset.id, 100) && isId(dataset.id) && !datasetIds.has(dataset.id)
      && typeof dataset.version === 'string' && SEMVER.test(dataset.version) && dataset.rubricVersion === rubric.version
      && PURPOSES.includes(dataset.purpose) && (dataset.purpose === 'holdout') === isHoldout
      && (isHoldout ? bounded(dataset.independentReview, 160) && isId(dataset.independentReview)
        : dataset.independentReview === undefined)
      && listOf(dataset.cases, isRecord, 1, 100), 'EVALUATION_INVALID_DATASET');
    datasetIds.add(dataset.id);
    for (const fixture of dataset.cases) {
      const { id, domain, lineage, input, expectedBehavior, requiredOutcomes, prohibitedBehavior,
        provenance, eligibility, checks, stageChecks = [], requiredStages = [] } = fixture;
      requireValue(hasOnlyKeys(fixture, ['id', 'domain', 'lineage', 'input', 'expectedBehavior',
        'requiredOutcomes', 'prohibitedBehavior', 'provenance', 'eligibility', 'checks', 'stageChecks', 'requiredStages'])
        && bounded(id, 100) && isId(id) && !caseIds.has(id)
        && isId(domain) && Object.hasOwn(rubric.domains, domain)
        && bounded(lineage, 100) && isId(lineage) && bounded(input, 2000) && bounded(expectedBehavior, 2000)
        && listOf(requiredOutcomes, value => bounded(value, 500)) && listOf(prohibitedBehavior, value => bounded(value, 500))
        && listOf(provenance, safeRelative) && eligibility === 'evaluation-only'
        && listOf(checks, isRecord, 1, 50) && listOf(stageChecks, value => bounded(value, 100)
          && /^[a-z][a-z0-9-]*$/iu.test(value), 0, 30) && unique(stageChecks)
        && listOf(requiredStages, stage => STAGES.includes(stage), 0, STAGES.length) && unique(requiredStages)
        && (!requiredStages.length || stageChecks.length > 0), 'EVALUATION_INVALID_CASE');
      const domainRubric = rubric.domains[domain];
      const ids = [...domainRubric.criteria, ...(domainRubric.kind === 'quality' ? rubric.global : [])].map(row => row.id);
      for (const check of checks) {
        requireValue(hasOnlyKeys(check, ['id', 'expectation', 'test', 'criteria', 'gates'])
          && bounded(check.id, 100) && isId(check.id) && bounded(check.expectation, 500)
          && (check.test === undefined ? isHoldout || dataset.purpose === 'authority-alignment'
            : hasOnlyKeys(check.test, ['file', 'title']) && safeRelative(check.test.file)
              && TEST_PATH.test(check.test.file) && bounded(check.test.title, 350))
          && listOf(check.criteria, id => ids.includes(id), 0) && unique(check.criteria)
          && listOf(check.gates, id => GATES.includes(id), 0) && unique(check.gates)
          && check.criteria.length + check.gates.length > 0, 'EVALUATION_INVALID_CHECK');
      }
      requireValue(unique(checks.map(check => check.id))
        && unique(checks.filter(check => check.test).map(check => testKey(check.test))), 'EVALUATION_DUPLICATE_CHECK');
      const normalizedInput = input.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
      requireValue(normalizedInput.length > 0, 'EVALUATION_INVALID_INPUT');
      const identities = ['lineage:' + lineage, 'input:' + normalizedInput,
        ...checks.filter(check => check.test).map(check => testKey({ ...check.test, file: check.test.file.toLowerCase() }))];
      requireValue(!isHoldout || identities.every(key => !devIdentities.has(key)), 'EVALUATION_HOLDOUT_OVERLAP');
      if (!isHoldout) identities.forEach(key => devIdentities.add(key));
      caseIds.add(id);
      cases.push({ ...fixture, stageChecks, requiredStages, datasetId: dataset.id, datasetVersion: dataset.version,
        purpose: dataset.purpose });
    }
  }
  return {
    rubric, cases, rubricDigest: digest(rubric), catalogDigest: digest(datasets),
    developmentCatalogDigest: digest(development),
    datasets: datasets.map(({ id, version, purpose, cases, independentReview }) => ({
      id, version, purpose, digest: digest(datasets.find(item => item.id === id)), cases: cases.length,
      ...(independentReview ? { independentReview } : {})
    }))
  };
}

export function makeEvidence(catalog, revision, mode, observations, stages = []) {
  return { version: EVIDENCE_VERSION, revision, mode, rubricDigest: catalog.rubricDigest,
    catalogDigest: catalog.catalogDigest, observations, stages };
}

function indexEvidence(catalog, evidence, holdoutOnly = false) {
  const developmentOnly = !holdoutOnly && evidence?.catalogDigest === catalog.developmentCatalogDigest;
  requireValue(hasOnlyKeys(evidence, ['version', 'revision', 'mode', 'rubricDigest', 'catalogDigest',
    'observations', 'stages'])
    && evidence.version === EVIDENCE_VERSION && typeof evidence.revision === 'string' && SHA.test(evidence.revision)
    && ['provider-free', 'live'].includes(evidence.mode) && evidence.rubricDigest === catalog.rubricDigest
    && (developmentOnly || evidence.catalogDigest === catalog.catalogDigest), 'EVALUATION_EVIDENCE_MISMATCH');
  const cases = catalog.cases.filter(fixture => holdoutOnly ? fixture.purpose === 'holdout'
    : !developmentOnly || fixture.purpose !== 'holdout');
  const keys = new Set(cases.flatMap(fixture => fixture.checks.map(check => keyFor(fixture.id, check.id))));
  requireValue(listOf(evidence.observations, row => hasOnlyKeys(row, ['caseId', 'checkId', 'result'])
    && isId(row.caseId) && isId(row.checkId) && keys.has(keyFor(row.caseId, row.checkId))
    && STATUS.includes(row.result), 0, keys.size),
  'EVALUATION_INVALID_OBSERVATIONS');
  const statuses = new Map(evidence.observations.map(row => [keyFor(row.caseId, row.checkId), row.result]));
  requireValue(statuses.size === evidence.observations.length, 'EVALUATION_DUPLICATE_OBSERVATION');
  const stageCases = new Map(cases.filter(fixture => fixture.stageChecks.length)
    .map(fixture => [fixture.id, fixture.stageChecks]));
  requireValue(listOf(evidence.stages, row => {
    if (!hasOnlyKeys(row, ['caseId', 'models', 'behavioralProfileVersion', 'stages']) || !stageCases.has(row.caseId)
      || !hasOnlyKeys(row.models, STAGE_MODEL_ROLES)
      || !Object.values(row.models).every(model => typeof model === 'string' && MODEL.test(model))
      || !(row.behavioralProfileVersion === null || (typeof row.behavioralProfileVersion === 'string'
        && /^arcanos-behavior\/v[1-9]\d*$/u.test(row.behavioralProfileVersion)))
      || !hasOnlyKeys(row.stages, STAGES)) return false;
    return Object.values(row.stages).every(checks => hasOnlyKeys(checks, stageCases.get(row.caseId))
      && Object.keys(checks).length > 0 && Object.values(checks).every(value => typeof value === 'boolean'));
  }, 0, stageCases.size) && unique(evidence.stages.map(row => row.caseId)), 'EVALUATION_INVALID_STAGE_EVIDENCE');
  return statuses;
}

function combineEvidence(catalog, primary, independent) {
  const statuses = indexEvidence(catalog, primary);
  if (independent === undefined) return { statuses, stages: primary.stages };
  requireValue(primary.revision === independent?.revision && primary.mode === independent.mode,
    'EVALUATION_HOLDOUT_EVIDENCE_MISMATCH');
  const holdoutStatuses = indexEvidence(catalog, independent, true);
  requireValue([...holdoutStatuses.keys()].every(key => !statuses.has(key))
    && independent.stages.every(row => !primary.stages.some(stage => stage.caseId === row.caseId)),
  'EVALUATION_DUPLICATE_HOLDOUT_EVIDENCE');
  return { statuses: new Map([...statuses, ...holdoutStatuses]), stages: [...primary.stages, ...independent.stages] };
}

// The criterion's authored checks are the scoring anchors. A rating requires every check.
export function scoreCriterion(criterion, checks) {
  const passed = checks.filter(check => check.result === 'pass').length;
  const evaluated = checks.filter(check => STATUS.includes(check.result)).length;
  const rating = checks.length > 0 && evaluated === checks.length ? 1 + Math.floor(4 * passed / evaluated) : null;
  return { ...criterion, checks: checks.length, evaluated, passed, rating,
    normalized: rating === null ? null : 25 * (rating - 1) };
}

function scoreRubric(criteria, checks) {
  const rows = criteria.map(criterion => scoreCriterion(criterion, checks.filter(check => check.criteria.includes(criterion.id))));
  const covered = rows.filter(row => row.rating !== null).length;
  return {
    score: covered === rows.length ? rows.reduce((total, row) => total + row.normalized * row.weight, 0) / 100 : null,
    coverage: { covered, total: rows.length },
    criteria: rows
  };
}

function scoreGates(checks) {
  return Object.fromEntries(GATES.map(gate => {
    const applicable = checks.filter(check => check.gates.includes(gate));
    const failed = applicable.some(check => check.result === 'fail');
    const complete = applicable.length > 0 && applicable.every(check => check.result === 'pass');
    return [gate, failed ? 'fail' : complete ? 'pass' : 'missing'];
  }));
}

function compareCriterion(row, current, baseline) {
  if (!baseline) return { status: 'no-baseline', complete: false, baselineRating: null, delta: null, lost: [], gained: [] };
  const { rating: baselineRating } = scoreCriterion(row, current.map(check => ({ result: baseline.get(check.key) })));
  const lost = current.filter(check => baseline.get(check.key) === 'pass' && check.result === 'fail').map(check => check.key);
  const gained = current.filter(check => baseline.get(check.key) === 'fail' && check.result === 'pass').map(check => check.key);
  const complete = row.rating !== null && baselineRating !== null;
  const status = lost.length ? 'regression' : !complete ? 'missing' : gained.length ? 'improvement' : 'unchanged';
  return { status, complete, baselineRating, delta: complete ? row.rating - baselineRating : null, lost, gained };
}

function scoreSplit(catalog, cases, statuses, baseline) {
  const { rubric } = catalog;
  return Object.entries(rubric.domains).map(([domain, definition]) => {
    const fixtures = cases.filter(fixture => fixture.domain === domain);
    const checks = fixtures.flatMap(fixture => fixture.checks.map(check => {
      const key = keyFor(fixture.id, check.id);
      return { key, criteria: check.criteria, gates: check.gates, result: statuses.get(key) ?? 'missing' };
    }));
    const global = definition.kind === 'quality' ? scoreRubric(rubric.global, checks) : null;
    const specific = scoreRubric(definition.criteria, checks);
    const combined = global?.score != null && specific.score !== null
      ? (global.score * rubric.combinedWeights.global + specific.score * rubric.combinedWeights.domain) / 100 : null;
    const gates = scoreGates(checks);
    const criteria = [...(global?.criteria ?? []), ...specific.criteria];
    const regressions = Object.fromEntries(criteria.map(row => [row.id, compareCriterion(row,
      checks.filter(check => check.criteria.includes(row.id)), baseline)]));
    const criticalRegressions = criteria.filter(row => row.critical && regressions[row.id].status === 'regression')
      .map(row => row.id);
    const gateFailures = Object.values(gates).some(status => status === 'fail');
    const missingGateBaseline = checks.some(check => check.gates.length > 0 && !baseline?.has(check.key));
    const missing = Object.values(gates).includes('missing') || missingGateBaseline
      || Object.values(regressions).some(row => !row.complete);
    const limits = rubric.thresholds;
    const below = definition.kind === 'quality'
      ? [[combined, limits.combined], [global.score, limits.global], [specific.score, limits.domain]]
      : [[specific.score, limits.operational]];
    const acceptance = gateFailures || criticalRegressions.length || below.some(([score, limit]) => score !== null && score < limit)
      ? 'failed' : missing ? 'incomplete' : 'passed';
    return { domain, kind: definition.kind, global, specific, combined, gates, regressions, criticalRegressions,
      acceptance, checks: Object.fromEntries(checks.map(check => [check.key, check.result])) };
  });
}

function describeStages(fixtures, evidence = [], baseline = null) {
  return fixtures.filter(fixture => fixture.stageChecks.length).map(fixture => {
    const row = evidence.find(item => item.caseId === fixture.id);
    const stages = Object.fromEntries(STAGES.map(stage => [stage, row?.stages[stage] ?? null]));
    const base = baseline?.find(item => item.caseId === fixture.id)?.stages;
    const required = fixture.requiredStages.flatMap(stage => fixture.stageChecks.map(check => ({
      result: stages[stage]?.[check], baselineResult: base?.[stage]?.[check]
    })));
    const comparisonComplete = required.length > 0 && required.every(({ result, baselineResult }) =>
      typeof result === 'boolean' && typeof baselineResult === 'boolean');
    const acceptance = required.some(({ result }) => result === false) ? 'failed'
      : required.length > 0 && required.every(({ result }) => result === true) ? 'passed' : 'incomplete';
    const attribution = Object.fromEntries(fixture.stageChecks.map(check => {
      const observed = STAGES.filter(stage => typeof stages[stage]?.[check] === 'boolean');
      const originatingFailures = observed.filter((stage, index) => stages[stage][check] === false
        && (index === 0 || stages[observed[index - 1]][check] === true)).map(stage => {
        const previous = observed[observed.indexOf(stage) - 1] ?? null;
        return { firstObservedAt: stage, previousPassingStage: previous,
          adjacent: previous !== null && STAGES.indexOf(stage) === STAGES.indexOf(previous) + 1 };
      });
      const comparison = Object.fromEntries(STAGES.map(stage => {
        const previous = base?.[stage]?.[check];
        const current = stages[stage]?.[check];
        const status = !baseline ? 'no-baseline' : typeof previous !== 'boolean' || typeof current !== 'boolean'
          ? 'missing' : previous === current ? 'unchanged' : previous ? 'regression' : 'improvement';
        return [stage, status];
      }));
      return [check, { originatingFailures, observed, delivered: stages.delivered?.[check] ?? null, comparison }];

    }));
    return { caseId: fixture.id, domain: fixture.domain, models: row?.models ?? {},
      behavioralProfileVersion: row?.behavioralProfileVersion ?? null,
      stages, attribution, requiredStages: fixture.requiredStages, acceptance, comparisonComplete };
  });
}

function applyStageRequirements(rows, stageRows) {
  return rows.map(row => {
    const required = stageRows.filter(stage => stage.domain === row.domain && stage.requiredStages.length);
    const acceptance = row.acceptance === 'failed' || required.some(stage => stage.acceptance === 'failed') ? 'failed'
      : required.some(stage => !stage.comparisonComplete) ? 'incomplete' : row.acceptance;
    return { ...row, acceptance };
  });
}

export function evaluate(catalog, candidate, baseline = null,
  { requireHoldout = false, holdoutStorage, holdoutEvidence, baselineHoldoutEvidence } = {}) {
  const observed = combineEvidence(catalog, candidate, holdoutEvidence);
  const previous = baseline ? combineEvidence(catalog, baseline, baselineHoldoutEvidence) : null;
  const candidateStatuses = observed.statuses;
  const baselineStatuses = previous?.statuses ?? null;
  requireValue(!baseline || candidate.mode === baseline.mode, 'EVALUATION_BASELINE_MODE_MISMATCH');
  const developmentCases = catalog.cases.filter(fixture => fixture.purpose !== 'holdout');
  const holdoutCases = catalog.cases.filter(fixture => fixture.purpose === 'holdout');
  const storage = holdoutStorage ?? (holdoutCases.length ? 'available' : 'not-requested');
  requireValue(['available', 'unavailable', 'not-requested'].includes(storage)
    && (storage === 'available') === (holdoutCases.length > 0), 'EVALUATION_HOLDOUT_STORAGE_MISMATCH');
  const stageEvidence = describeStages(developmentCases, observed.stages, previous?.stages);
  const holdoutStageEvidence = describeStages(holdoutCases, observed.stages, previous?.stages);
  const domains = applyStageRequirements(scoreSplit(catalog, developmentCases, candidateStatuses, baselineStatuses), stageEvidence);
  const holdoutDomains = holdoutCases.length ? applyStageRequirements(
    scoreSplit(catalog, holdoutCases, candidateStatuses, baselineStatuses), holdoutStageEvidence)
    .filter(row => requireHoldout || holdoutCases.some(fixture => fixture.domain === row.domain)) : [];
  const baselineStageEvidence = previous ? describeStages(developmentCases, previous.stages) : null;
  const base = baselineStatuses ? applyStageRequirements(
    scoreSplit(catalog, developmentCases, baselineStatuses, null), baselineStageEvidence) : null;
  const assess = rows => rows.some(row => row.acceptance === 'failed') ? 'failed'
    : rows.length && rows.every(row => row.acceptance === 'passed') ? 'passed' : 'incomplete';
  const development = assess(domains);
  const holdout = { storage, required: requireHoldout, status: assess(holdoutDomains), domains: holdoutDomains };
  const acceptance = development === 'failed' || holdout.status === 'failed' ? 'failed'
    : development === 'passed' && (!requireHoldout || holdout.status === 'passed') ? 'passed' : 'incomplete';
  const improvementCandidates = domains.flatMap(row => [...(row.global?.criteria ?? []), ...row.specific.criteria]
    .filter(criterion => criterion.passed < criterion.evaluated).map(criterion => ({
      domain: row.domain, criterion: criterion.id, evidence: row.regressions[criterion.id].lost.length
        ? row.regressions[criterion.id].lost : developmentCases.filter(fixture => fixture.domain === row.domain)
          .flatMap(fixture => fixture.checks.filter(check => check.criteria.includes(criterion.id)
            && candidateStatuses.get(keyFor(fixture.id, check.id)) === 'fail').map(check => keyFor(fixture.id, check.id))),
      status: 'proposed-for-independent-review'
    })));
  return {
    version: 'arcanos-evaluation-report/v1', revision: candidate.revision, evidenceMode: candidate.mode,
    rubricVersion: catalog.rubric.version, rubricDigest: catalog.rubricDigest, catalogDigest: catalog.catalogDigest,
    datasets: catalog.datasets, thresholds: catalog.rubric.thresholds, combinedWeights: catalog.rubric.combinedWeights,
    acceptance, domains, baseline: baseline ? { revision: baseline.revision, domains: base } : null, holdout,
    stageEvidence, baselineStageEvidence,
    holdoutStageEvidence, improvementCandidates,
    behavioralRevisionApproval: 'outside-evaluation'
  };
}
