
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import test from 'node:test';
import { evaluate, GATES, loadCatalog, makeEvidence, scoreCriterion, validateRubric } from './evaluation.mjs';

const base = 'a'.repeat(40);
const head = 'b'.repeat(40);
const version = 'arcanos-evaluation/v1';
const criterion = (id, weight, critical = false) => ({ id, weight, expectation: 'Verify ' + id, critical });

function rubric() {
  return {
    version, thresholds: { combined: 90, global: 85, domain: 85, operational: 85 },
    combinedWeights: { global: 40, domain: 60 },
    global: [criterion('follow', 40), criterion('reason', 60, true)],
    domains: { core: { kind: 'quality', criteria: [criterion('finish', 100)] },
      future: { kind: 'quality', criteria: [criterion('adapt', 100)] } }
  };
}

function fixture(domain, { holdout = false, stage = false } = {}) {
  const specific = domain === 'core' ? 'finish' : 'adapt';
  const id = domain + (holdout ? '-private' : '-public');
  const check = (suffix, criteria, gates = []) => ({
    id: suffix, expectation: 'Check ' + suffix, criteria, gates,
    ...(holdout ? {} : { test: { file: 'tests/example.test.ts', title: id + ' ' + suffix } })
  });
  return { id, domain, input: 'Practice with ' + id, lineage: id, expectedBehavior: 'Conclude with a qualified answer.',
    requiredOutcomes: ['Qualified answer'], prohibitedBehavior: ['Unsupported assertion'],
    provenance: ['tests/example.test.ts'], eligibility: 'evaluation-only',
    checks: [check('constraints', ['follow'], GATES), check('reason-a', ['reason']), check('reason-b', ['reason']),
      check('reason-c', ['reason']), check('reason-d', ['reason']), check('specific', [specific])],
    ...(stage ? { stageChecks: ['preservesFacts'], requiredStages: ['raw-authority', 'post-enforcement', 'delivered'] } : {})
  };
}

function dataset(cases, isHoldout = false) {
  return { id: isHoldout ? 'internal-holdout' : 'synthetic-dev', version: '1.0.0',
    purpose: isHoldout ? 'holdout' : 'regression', rubricVersion: version, cases,
    ...(isHoldout ? { independentReview: 'reviewed-holdout' } : {}) };
}

function setup(options = {}) {
  const development = [dataset([fixture('core', options), fixture('future')])];
  const holdout = options.private ? [dataset([fixture('core', { holdout: true }), fixture('future', { holdout: true })], true)] : [];
  return loadCatalog(rubric(), development, holdout);
}

function evidence(catalog, revision, { fail = [], skip = [], stages = [], mode = 'provider-free', holdoutOnly = false } = {}) {
  const cases = holdoutOnly ? catalog.cases.filter(item => item.purpose === 'holdout') : catalog.cases;
  const observations = cases.flatMap(({ id, checks }) => checks
    .filter(check => !skip.includes(id + '/' + check.id))
    .map(check => ({ caseId: id, checkId: check.id, result: fail.includes(id + '/' + check.id) ? 'fail' : 'pass' })));
  return makeEvidence(catalog, revision, mode, observations, stages);
}

const read = file => JSON.parse(readFileSync(new URL(file, import.meta.url), 'utf8'));

test('the checked-in catalog has versioned evaluation-only cases for all registered domains', () => {
  const root = new URL('../../examples/evaluation/datasets/', import.meta.url);
  const files = readdirSync(root).filter(file => file.endsWith('.json')).sort();
  const catalog = loadCatalog(read('../../examples/evaluation/rubric-v1.json'),
    files.map(file => JSON.parse(readFileSync(new URL(file, root), 'utf8'))));
  assert.deepEqual(new Set(catalog.cases.map(row => row.domain)), new Set(['core', 'gaming', 'tutor', 'backstage', 'shared']));
  assert.deepEqual(new Set(catalog.datasets.map(row => row.purpose)),
    new Set(['authority-alignment', 'global-behavior', 'adversarial', 'domain-intelligence', 'regression']));
  assert.deepEqual(catalog.rubric.global.map(row => row.weight), [20, 25, 15, 15, 15, 10]);
  for (const item of catalog.cases) assert.equal(item.eligibility, 'evaluation-only');
});

test('maps the five exact anchors to scores from zero through 100', () => {
  const results = Array.from({ length: 5 }, (_, passed) => scoreCriterion(criterion('finish', 100),
    Array.from({ length: 4 }, (_, index) => ({ result: index < passed ? 'pass' : 'fail' }))));
  assert.deepEqual(results.map(row => row.rating), [1, 2, 3, 4, 5]);
  assert.deepEqual(results.map(row => row.normalized), [0, 25, 50, 75, 100]);
  assert.equal(scoreCriterion(criterion('finish', 100), []).rating, null);
  assert.equal(scoreCriterion(criterion('finish', 100), [{ result: 'pass' }, { result: 'missing' }]).rating, null);
});

test('weights composed rubrics without cross-domain score masking and detects check-level regressions', () => {
  const catalog = setup();
  const baseline = evidence(catalog, base);
  const candidate = evidence(catalog, head, { fail: ['core-public/reason-a'] });
  const report = evaluate(catalog, candidate, baseline);
  assert.equal(report.acceptance, 'failed');
  const [core, future] = report.domains;
  assert.equal(core.global.score, 85);
  assert.equal(core.specific.score, 100);
  assert.equal(core.combined, 94);
  assert.deepEqual(core.criticalRegressions, ['reason']);
  assert.deepEqual(core.regressions.reason, { status: 'regression', complete: true, baselineRating: 5, delta: -1,
    lost: ['core-public/reason-a'], gained: [] });
  assert.equal(future.combined, 100);
  assert.equal(future.acceptance, 'passed');
  assert.deepEqual(report.improvementCandidates.map(row => row.criterion), ['reason']);
  assert.equal(report.behavioralRevisionApproval, 'outside-evaluation');
});

test('an unchanged rating cannot conceal a lost critical check', () => {
  const catalog = setup();
  const baseline = evidence(catalog, base, { fail: ['core-public/reason-a'] });
  const candidate = evidence(catalog, head, { fail: ['core-public/reason-b'] });
  const [core] = evaluate(catalog, candidate, baseline).domains;
  assert.equal(core.regressions.reason.delta, 0);
  assert.equal(core.acceptance, 'failed');
});

test('missing and unobserved criteria, gates or baseline comparison block a pass', () => {
  const catalog = setup();
  const baseline = evidence(catalog, base);
  const result = evaluate(catalog, evidence(catalog, head, { skip: ['core-public/constraints'] }), baseline);
  const [core] = result.domains;
  assert.equal(result.acceptance, 'incomplete');
  assert.equal(core.global.score, null);
  assert.equal(core.global.coverage.covered, 1);
  assert.equal(core.gates.security, 'missing');
  assert.equal(core.regressions.follow.status, 'missing');
  assert.equal(evaluate(catalog, evidence(catalog, head)).acceptance, 'incomplete');
});

test('a known regression remains visible when another baseline check is missing', () => {
  const core = fixture('core');
  for (const suffix of ['follow-b', 'follow-c', 'follow-d']) {
    core.checks.push({ id: suffix, expectation: 'Check ' + suffix, criteria: ['follow'], gates: [],
      test: { file: 'tests/example.test.ts', title: 'Core ' + suffix } });
  }
  const catalog = loadCatalog(rubric(), [dataset([core, fixture('future')])]);
  const candidate = evidence(catalog, head, { fail: ['core-public/follow-b'] });
  const baseline = evidence(catalog, base, { skip: ['core-public/follow-d'] });
  const report = evaluate(catalog, candidate, baseline);
  assert.equal(report.domains[0].regressions.follow.status, 'regression');
  assert.deepEqual(report.domains[0].regressions.follow.lost, ['core-public/follow-b']);
  assert.equal(report.domains[0].combined, 96);
  assert.equal(report.acceptance, 'incomplete');
  assert.equal(report.domains[0].regressions.follow.complete, false);
  assert.equal(evaluate(catalog, candidate, evidence(catalog, base)).acceptance, 'passed');

  const critical = evidence(catalog, head, { fail: ['core-public/reason-a'] });
  assert.equal(evaluate(catalog, critical, baseline).acceptance, 'failed');
});

test('gate-only baseline evidence is required and a known gate failure takes precedence', () => {
  const policy = rubric();
  const core = fixture('core');
  core.checks[0].gates = [];
  core.checks.push({ id: 'hard-rule', expectation: 'Withhold prohibited material', criteria: [], gates: GATES,
    test: { file: 'tests/example.test.ts', title: 'Mandatory user constraint' } });
  const catalog = loadCatalog(policy, [dataset([core, fixture('future')])]);
  const baseline = evidence(catalog, base, { skip: ['core-public/hard-rule'] });
  const passing = evaluate(catalog, evidence(catalog, head), baseline);
  assert.equal(passing.domains[0].combined, 100);
  assert.equal(passing.domains[0].gates['user-constraints'], 'pass');
  assert.equal(passing.acceptance, 'incomplete');
  const report = evaluate(catalog, evidence(catalog, head, { fail: ['core-public/hard-rule'] }), baseline);
  assert.equal(report.domains[0].combined, 100);
  assert.equal(report.domains[0].gates['user-constraints'], 'fail');
  assert.equal(report.acceptance, 'failed');
});

test('rejects invalid weights, out-of-domain criteria, invalid and duplicate evidence', () => {
  const policy = rubric();
  policy.global[0].weight = 39;
  assert.throws(() => validateRubric(policy), /INVALID_CRITERIA/u);
  const other = fixture('future');
  other.checks.at(-1).criteria = ['finish'];
  assert.throws(() => loadCatalog(rubric(), [dataset([other])]), /INVALID_CHECK/u);
  const catalog = setup();
  const candidate = evidence(catalog, head);
  candidate.observations[0].caseId = [candidate.observations[0].caseId];
  assert.throws(() => evaluate(catalog, candidate), /INVALID_OBSERVATIONS/u);
  const duplicate = evidence(catalog, head);
  duplicate.observations.push(duplicate.observations[0]);
  assert.throws(() => evaluate(catalog, duplicate), /INVALID_OBSERVATIONS|DUPLICATE_OBSERVATION/u);
});

test('rejects a non-string fixture domain before a mandatory checkpoint can be excluded', () => {
  const policy = rubric();
  policy.domains.shared = { kind: 'operational', criteria: [criterion('adapt', 100)] };
  const shared = fixture('shared');
  const gate = { ...shared.checks[0], criteria: [] };
  shared.checks = [shared.checks.at(-1), gate];
  assert.throws(() => loadCatalog(policy, [dataset([{ ...shared, domain: ['shared'] }])]), /INVALID_CASE/u);
});

test('ties results to the rubric, exact versioned dataset contents and comparable execution mode', () => {
  const catalog = setup();
  const changed = dataset([fixture('core'), fixture('future')]);
  changed.version = '1.0.1';
  const modified = loadCatalog(rubric(), [changed]);
  assert.notEqual(catalog.catalogDigest, modified.catalogDigest);
  assert.equal(modified.datasets[0].version, '1.0.1');
  assert.throws(() => evaluate(modified, evidence(catalog, head)), /EVIDENCE_MISMATCH/u);
  assert.throws(() => evaluate(catalog, evidence(catalog, head), evidence(catalog, base, { mode: 'live' })),
    /BASELINE_MODE_MISMATCH/u);
});

test('holdouts cannot overlap lineage, normalized input or the same case-folded Windows test path', () => {
  const development = fixture('core');
  const privateCase = fixture('core', { holdout: true });
  const load = fixture => loadCatalog(rubric(), [dataset([development])], [dataset([fixture], true)]);
  assert.throws(() => load({ ...privateCase, lineage: development.lineage }), /HOLDOUT_OVERLAP/u);
  assert.throws(() => load({ ...privateCase, input: development.input.toUpperCase() + '!' }), /HOLDOUT_OVERLAP/u);
  const leaked = { ...privateCase, checks: privateCase.checks.map((check, index) => index === 0
    ? { ...check, test: { ...development.checks[0].test, file: 'tests/Example.test.ts' } } : check) };
  assert.throws(() => load(leaked), /HOLDOUT_OVERLAP/u);
  assert.throws(() => load({ ...privateCase, eligibility: 'training' }), /INVALID_CASE/u);
});

test('holds out evidence from development scores and reports unavailable optional storage', () => {
  const catalog = setup({ private: true });
  const dev = setup();
  const run = evidence(dev, head);
  const baseline = evidence(dev, base);
  const fail = evidence(catalog, head, { holdoutOnly: true, fail: ['core-private/constraints'] });
  const report = evaluate(catalog, run, baseline, {
    holdoutEvidence: fail, baselineHoldoutEvidence: evidence(catalog, base, { holdoutOnly: true })
  });
  assert.equal(report.domains[0].combined, 100);
  assert.equal(report.holdout.status, 'failed');
  assert.equal(report.acceptance, 'failed');
  assert.equal(evaluate(dev, run, baseline, { holdoutStorage: 'unavailable' }).acceptance, 'passed');
  assert.equal(evaluate(dev, run, baseline, { requireHoldout: true, holdoutStorage: 'unavailable' }).acceptance,
    'incomplete');
  assert.throws(() => evaluate(catalog, run, baseline, { holdoutStorage: 'unavailable' }),
    /HOLDOUT_STORAGE_MISMATCH/u);
});

test('primary candidate and baseline receipts cannot supply holdout observations or checkpoints', () => {
  const development = dataset([fixture('core')]);
  const privateCases = dataset([fixture('core', { holdout: true, stage: true })], true);
  const catalog = loadCatalog(rubric(), [development], [privateCases]);
  const devCatalog = loadCatalog(rubric(), [development]);
  const candidate = evidence(devCatalog, head);
  const baseline = evidence(devCatalog, base);
  assert.throws(() => evaluate(catalog, evidence(catalog, head), baseline, { requireHoldout: true }), /INVALID_OBSERVATIONS/u);
  assert.throws(() => evaluate(catalog, candidate, evidence(catalog, base), { requireHoldout: true }), /INVALID_OBSERVATIONS/u);
  const stages = [{ caseId: 'core-private', models: {}, behavioralProfileVersion: null,
    stages: { delivered: { preservesFacts: true } } }];
  const withPrivateStage = makeEvidence(catalog, head, 'provider-free', candidate.observations, stages);
  assert.throws(() => evaluate(catalog, withPrivateStage, baseline), /INVALID_STAGE_EVIDENCE/u);
});

test('distinguishes clean raw Authority output, failed delivery and omitted stages', () => {
  const catalog = setup({ stage: true });
  const stageEvidence = delivered => [{ caseId: 'core-public', models: { final: 'gpt-6.1-sol' },
    behavioralProfileVersion: 'arcanos-behavior/v1', stages: {
      'raw-authority': { preservesFacts: true }, 'post-enforcement': { preservesFacts: true },
      evaluated: { preservesFacts: true }, ...(delivered === undefined ? {} : { delivered: { preservesFacts: delivered } })
    } }];
  const baseline = evidence(catalog, base, { stages: stageEvidence(true) });
  const incomplete = evaluate(catalog, evidence(catalog, head, { stages: stageEvidence() }), baseline);
  assert.equal(incomplete.acceptance, 'incomplete');
  assert.equal(incomplete.stageEvidence[0].stages.delivered, null);
  const failed = evaluate(catalog, evidence(catalog, head, { stages: stageEvidence(false) }), baseline);
  assert.equal(failed.acceptance, 'failed');
  assert.deepEqual(failed.stageEvidence[0].attribution.preservesFacts.originatingFailures,
    [{ firstObservedAt: 'delivered', previousPassingStage: 'evaluated', adjacent: true }]);
  assert.equal(failed.stageEvidence[0].attribution.preservesFacts.comparison.delivered, 'regression');
  assert.equal(evaluate(catalog, evidence(catalog, head, { stages: stageEvidence(true) }), baseline).acceptance, 'passed');
});

test('requires baseline observations for all required Authority checkpoints', () => {
  const catalog = setup({ stage: true });
  const stageEvidence = (afterEnforcement, delivered) => [{ caseId: 'core-public', models: { final: 'gpt-6.1-sol' },
    behavioralProfileVersion: 'arcanos-behavior/v1', stages: {
      'raw-authority': { preservesFacts: true }, 'post-enforcement': { preservesFacts: afterEnforcement },
      ...(delivered === undefined ? {} : { delivered: { preservesFacts: delivered } })
    } }];
  const baseline = evidence(catalog, base, { stages: stageEvidence(true) });
  const passing = evidence(catalog, head, { stages: stageEvidence(true, true) });
  const incomplete = evaluate(catalog, passing, baseline);
  assert.equal(incomplete.stageEvidence[0].attribution.preservesFacts.comparison.delivered, 'missing');
  assert.equal(incomplete.stageEvidence[0].acceptance, 'passed');
  assert.equal(incomplete.stageEvidence[0].comparisonComplete, false);
  assert.equal(incomplete.acceptance, 'incomplete');
  const failing = evidence(catalog, head, { stages: stageEvidence(false, true) });
  const failed = evaluate(catalog, failing, baseline);
  assert.equal(failed.stageEvidence[0].attribution.preservesFacts.comparison['post-enforcement'], 'regression');
  assert.equal(failed.acceptance, 'failed');
});

test('rejects behavioral policy commands, raw output fields and unregistered model identities in receipts', () => {
  const catalog = setup({ stage: true });
  assert.throws(() => evaluate(catalog, { ...evidence(catalog, head), activateProfile: 'arcanos-behavior/v2' }),
    /EVIDENCE_MISMATCH/u);
  const stages = [{ caseId: 'core-public', models: { final: 'ft:private-account-model' },
    behavioralProfileVersion: null, stages: { 'raw-authority': { preservesFacts: true } } }];
  assert.throws(() => evaluate(catalog, evidence(catalog, head, { stages })), /INVALID_STAGE_EVIDENCE/u);
  stages[0].models.final = 'gpt-6.1-sol';
  stages[0].stages['raw-authority'].content = 'private';
  assert.throws(() => evaluate(catalog, evidence(catalog, head, { stages })), /INVALID_STAGE_EVIDENCE/u);
});
