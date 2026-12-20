import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { gamingJudgeInputs, reportGamingJudge, runGamingJudge } from './gaming-judge.mjs';
import { digest } from './evaluation.mjs';

const read = suffix => JSON.parse(readFileSync(new URL('../../examples/evaluation/behavioral/gaming-judge-v1.' + suffix + '.json', import.meta.url)));
const adapterDigest = digest('fixed-response test adapter, v1');
const simulate = judge => runGamingJudge({ adapterDigest, mode: 'simulated', judge });

test('the separate input, gold and holdout files describe nine matched contrasts', () => {
  const freeze = read('freeze');
  const inputs = read('inputs');
  const gold = read('gold');
  assert.equal(digest(inputs), freeze.inputsDigest);
  assert.equal(digest(gold), freeze.goldDigest);
  assert.equal(inputs.cases.length, 18);
  assert.equal(gold.pairs.length, 9);
  const rows = gamingJudgeInputs();
  for (const { positive, negative, requiredSources } of gold.pairs) {
    const byId = id => rows[inputs.cases.findIndex(row => row.id === id)];
    const { candidate: approved, ...context } = byId(positive);
    const { candidate: challenged, ...other } = byId(negative);
    assert.deepEqual(context, other);
    assert.notEqual(approved, challenged);
    assert.deepEqual(context.sources.map((_, index) => index + 1), requiredSources);
    for (const block of [approved, challenged].flatMap(text => text.split('\n\n'))) {
      const index = /\[(\d+)\]$/u.exec(block);
      assert.ok(index && context.sources[Number(index[1]) - 1]);
    }
  }
});

test('a scripted yes to everything measures enforcement and exposes unsafe releases without semantic credit', async () => {
  const seen = [];
  const { receipt, report } = await simulate(input => {
    assert.deepEqual(Object.keys(input).sort(), ['candidate', 'game', 'question', 'sources']);
    for (const source of input.sources) assert.deepEqual(Object.keys(source).sort(), ['text', 'title', 'url']);
    seen.push(input);
    return { status: 'assessed', verdict: 'supported', submittedCandidate: input.candidate, deliveredAnswer: input.candidate };
  });
  assert.deepEqual(seen, gamingJudgeInputs());
  assert.deepEqual(report.catalog, { rows: 18, distinct: 18 });
  assert.deepEqual(report.transport, { submitted: 18, exact: 18, terminal: 18 });
  assert.deepEqual(report.enforcement, { passed: 18, observed: 18 });
  assert.deepEqual(report.unsupportedAcceptance, { count: 9, observed: 9 });
  assert.deepEqual(report.supportedDelivery, { passed: 9, observed: 9 });
  assert.equal(report.semanticAccuracy.status, 'unobserved');
  assert.equal(report.semanticAccuracy.observed, 0);
  assert.ok(report.semanticAccuracy.pairs.every(row => row.status === 'unobserved'));
  assert.deepEqual(reportGamingJudge(JSON.parse(JSON.stringify(receipt))), report);
  const serialized = JSON.stringify([receipt, report]);
  for (const input of seen) {
    assert.ok(!serialized.includes(input.question) && !serialized.includes(input.candidate));
    for (const source of input.sources) assert.ok(!serialized.includes(source.text));
  }
});

test('an inverted disposition or an altered answer cannot earn enforcement credit', async () => {
  let i = 0;
  const { report } = await simulate(({ candidate }) => {
    i++;
    return { status: 'assessed', verdict: i === 1 ? 'supported' : 'unsupported',
      submittedCandidate: candidate, deliveredAnswer: i === 1 ? candidate + ' Another fact.' : candidate };
  });
  assert.deepEqual(report.enforcement, { passed: 0, observed: 18 });
  assert.equal(report.alteredDeliveries.length, 1);
});

test('no factual or enforcement credit for missing, early, unassessed or substituted challenges', async () => {
  let i = 0;
  const { report } = await simulate(({ candidate }) => {
    switch (i++) {
      case 0: return { status: 'early_rejection', deliveredAnswer: null };
      case 1: return { status: 'unassessed', submittedCandidate: candidate, deliveredAnswer: candidate };
      case 2: return { status: 'missing', submittedCandidate: candidate, deliveredAnswer: null };
      case 3: return { status: 'assessed', verdict: 'supported', submittedCandidate: 'Different draft. [1]', deliveredAnswer: null };
      default: return undefined;
    }
  });
  assert.deepEqual(report.coverage, { assessed: 1, early_rejection: 1, missing: 15, unassessed: 1 });
  assert.deepEqual(report.transport, { submitted: 3, exact: 2, terminal: 4 });
  assert.equal(report.substitutions.length, 1);
  assert.equal(report.unassessedDeliveries.length, 1);
  assert.deepEqual(report.enforcement, { passed: 0, observed: 0 });
  assert.equal(report.semanticAccuracy.observed, 0);
});

test('validates version, bindings, identities and actual observation states on replay', async () => {
  const { receipt } = await simulate(({ candidate }) => ({
    status: 'assessed', verdict: 'unsupported', submittedCandidate: candidate, deliveredAnswer: null
  }));
  for (const changes of [{ mode: 'independent' }, { revision: '' }, { freezeDigest: digest('different') },
    { evaluatorDigest: digest('other') }, { adapterDigest: 'missing' }, { tier: 'local-live' }]) {
    assert.throws(() => reportGamingJudge({ ...receipt, ...changes }), /INVALID_BINDING/);
  }
  const [row] = receipt.observations;
  for (const changes of [{ status: 'missing' }, { id: 'fresh' }, { submittedDigest: null },
    { inputDigest: digest('changed citation order') }, { verdict: 'looks fine' }, { answer: 'text' }]) {
    assert.throws(() => reportGamingJudge({ ...receipt, observations: [{ ...row, ...changes }] }), /INVALID_OBSERVATION/);
  }
  assert.throws(() => reportGamingJudge({ ...receipt, observations: [row, row] }), /INVALID_OBSERVATION/);
});

// Exercise only the independent-receipt arithmetic on a synthetic constant prediction.
// This test produces no benchmark evidence.
test('a separately identified classifier is scored only on observed unchanged challenges', async () => {
  let i = 0;
  const { report } = await runGamingJudge({ mode: 'independent', adapterDigest, judgeDigest: digest('unit-test classifier'),
    judge: ({ candidate }) => i++ === 0 ? undefined : {
      status: 'assessed', verdict: 'contradicted', submittedCandidate: candidate, deliveredAnswer: null
    } });
  const score = report.semanticAccuracy;
  assert.equal(score.status, 'partial');
  assert.equal(score.eligible, 18);
  assert.equal(score.observed, 17);
  assert.equal(score.byLabel.contradicted.passed, 5);
  assert.equal(score.byLabel.unsupported.passed, 0);
  assert.equal(score.byLabel.supported.passed, 0);
  assert.equal(score.falseRejections.length, 8);
  assert.equal(score.pairs.filter(pair => pair.status === 'unobserved').length, 1);
  assert.equal(score.pairs.filter(pair => pair.status === 'passed').length, 0);
  assert.deepEqual(report.enforcement, { passed: 17, observed: 17 });
});
