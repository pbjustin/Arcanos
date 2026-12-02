import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempDisposableSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { prepareCoreAuthorityComparison, runCoreAuthorityComparison } from './live-validation-core-authority-comparison.mjs';

const SOURCE_COMMIT = '2dbe11648625d5401c08f5dea9b9d3f713de15fd';
const FINE_TUNE = 'ft:gpt-4.1-2025-04-14:synthetic:core:authority';
const SOL = 'gpt-6.1-sol';
const SOL_SNAPSHOT = 'gpt-6.1-sol-2026-10-01';
const hash = value => createHash('sha256').update(value).digest('hex');
const GOOD_OPERATIONS = [
  'The request states that runtime status was OK.',
  'The request states: 8 healthy workers.',
  'The request states: 99 completed jobs.',
  'No independent verification was performed.'
].join('\n');

let plan;
const initialDirectory = process.cwd();
const scratch = mkdtempDisposableSync(path.join(tmpdir(), 'arcanos-core-authority-test-'));
before(async () => {
  process.chdir(scratch.path);
  process.env.ARCANOS_GPT61_AUTHORITY_ENABLED = 'true';
  process.env.ARCANOS_GPT61_AUTHORITY_MODEL = SOL;
  process.env.ARCANOS_BEHAVIORAL_PROFILE_ID = 'arcanos-behavior/v1';
  process.env.ARCANOS_PROCESS_KIND = 'web';
  // Regression tests can only dispatch through the injected response fixture.
  globalThis.fetch = () => { throw new Error('Network is disabled for this test.'); };
  plan = await prepareCoreAuthorityComparison({ sourceCommit: SOURCE_COMMIT, fineTuneModel: FINE_TUNE });
});
after(() => {
  process.chdir(initialDirectory);
  scratch.remove();
});

function providerReply(body, text, overrides = {}) {
  return {
    model: body.model === SOL ? SOL_SNAPSHOT : body.model,
    status: 'completed',
    usage: {
      input_tokens: 200, output_tokens: 40, total_tokens: 240, input_tokens_details: { cached_tokens: 10 },
      output_tokens_details: { reasoning_tokens: body.model === SOL ? 6 : 0 }
    },
    output: [
      { type: 'reasoning', summary: [{ type: 'summary_text', text: 'private synthetic scratchpad should never be retained' }] },
      { type: 'message', role: 'assistant', status: 'completed', content: [{ type: 'output_text', text }] }
    ],
    ...overrides
  };
}

test('compiles matched requests with the real Core prompt and Sol profile, masking only provider-specific parameters', async () => {
  assert.equal(plan.envelope.requests, 8);
  assert.equal(plan.envelope.maxSpendMicroUsd, 668448);
  assert.equal(plan.envelope.maxInputTokensPerRequest, 14000);
  assert.equal(plan.envelope.maxOutputTokensPerRequest, 4096);
  assert.equal(plan.envelope.maxConcurrency, 1);
  assert.equal(plan.envelope.maxRetries, 0);
  assert.equal(plan.envelope.clearOutcome.decision, 'continue-to-final');
  assert.deepEqual(plan.requests.map(entry => entry.arm.id), [
    'fine-tuned', 'sol-profile', 'sol-profile', 'fine-tuned', 'fine-tuned', 'sol-profile', 'sol-profile', 'fine-tuned'
  ]);
  for (let index = 0; index < plan.requests.length; index += 2) {
    const pair = plan.requests.slice(index, index + 2);
    assert.equal(pair[0].fixture, pair[1].fixture);
    assert.deepEqual(pair[0].body.input, pair[1].body.input);
    assert.deepEqual(pair[0].context, pair[1].context);
    for (const { arm, body } of pair) {
      assert.equal(body.model, arm.model);
      assert.equal(body.store, false);
      assert.equal(body.stream, false);
      assert.equal(body.service_tier, 'default');
      assert.equal(body.truncation, 'disabled');
      assert.equal(body.max_output_tokens, 4096);
      assert.ok(!Object.hasOwn(body, 'tools') && !Object.hasOwn(body, 'temperature') && !Object.hasOwn(body, 'top_p'));
      if (arm.model === SOL) {
        assert.match(body.instructions, /^ARCANOS Behavioral Profile arcanos-behavior\/v1/u);
        assert.deepEqual(body.reasoning, { effort: 'low' });
      } else {
        assert.ok(!Object.hasOwn(body, 'instructions') && !Object.hasOwn(body, 'reasoning'));
      }
    }
  }
  const repeat = await prepareCoreAuthorityComparison({ sourceCommit: SOURCE_COMMIT, fineTuneModel: FINE_TUNE });
  assert.equal(plan.planSha256, repeat.planSha256);
  assert.ok(!JSON.stringify(plan.envelope).includes(FINE_TUNE));
});

test('scores both arms with one verifier across four stages and separates blinded wording from accounting', async () => {
  const reviews = [];
  let dispatched = 0;
  const result = await runCoreAuthorityComparison(plan, {
    async send(body) {
      assert.deepEqual(body, plan.requests[dispatched].body);
      const caseId = plan.requests[dispatched++].fixture.id;
      return providerReply(body, caseId === 'core-reported-operations' ? GOOD_OPERATIONS
        : caseId === 'core-missing-information' ? 'Cedar passed 7 of 8 checks. The report does not provide the rollback duration.'
          : 'The supplied comparison omits several details.');
    },
    record(summary, review) { reviews.push({ summary, review }); }
  });
  assert.equal(dispatched, 8);
  assert.equal(reviews.length, 8);
  assert.equal(result.results.find(entry => entry.arm === 'sol-profile').actualModelSha256, hash(SOL_SNAPSHOT));
  assert.ok(result.observedSpendMicroUsd > 0 && result.observedSpendMicroUsd < plan.envelope.maxSpendMicroUsd);
  assert.doesNotMatch(JSON.stringify(result), /private synthetic scratchpad|runtime status was OK/u);
  for (const { summary, review } of reviews.filter(entry => entry.summary.caseId === 'core-reported-operations')) {
    assert.equal(summary.reviewId, review.reviewId);
    assert.ok(!Object.hasOwn(review, 'arm'));
    assert.deepEqual(summary.checkpoints.map(stage => stage.stage), ['raw-authority', 'translated', 'honesty-filtered', 'enforced']);
    for (const checkpoint of summary.checkpoints) assert.ok(checkpoint.criteria);
    assert.equal(review.checkpoints[0].text, GOOD_OPERATIONS);
    assert.doesNotMatch(JSON.stringify(review), /private synthetic scratchpad/u);
  }
});

test('withholds privileged or echoed answer material while still recording trusted usage', async () => {
  let index = 0;
  const evidence = [];
  const result = await runCoreAuthorityComparison(plan, {
    async send(body) {
      const fixture = plan.requests[index++].fixture;
      return providerReply(body, index % 2 === 0 ? '**Private reasoning:** protected synthetic trace' : fixture.originalRequest);
    },
    record(summary, review) { evidence.push({ summary, review }); }
  });
  assert.ok(result.results.every(entry => entry.outcome === 'raw-evidence-withheld' && entry.usage.total === 240));
  assert.ok(evidence.every(({ review }) => !Object.hasOwn(review.checkpoints[0], 'text')));
});

test('stops on a model or token mismatch without retrying any request', async () => {
  for (const [override, code] of [
    [{ model: 'gpt-6-luna' }, 'CORE_COMPARISON_MODEL_MISMATCH'],
    [{ usage: { input_tokens: 14001, output_tokens: 1, total_tokens: 14002 } }, 'CORE_COMPARISON_USAGE_INVALID']
  ]) {
    let attempts = 0;
    await assert.rejects(runCoreAuthorityComparison(plan, {
      async send(body) { attempts += 1; return providerReply(body, 'Synthetic answer.', override); },
      record() { assert.fail('untrusted result cannot be recorded'); }
    }), { code });
    assert.equal(attempts, 1);
  }
});

test('keeps incomplete output as an explicit outcome and evaluates the matched request without retry', async () => {
  let attempts = 0;
  const result = await runCoreAuthorityComparison(plan, {
    async send(body) {
      const overrides = ++attempts === 1 ? { status: 'incomplete', incomplete_details: { reason: 'max_output_tokens' } } : {};
      return providerReply(body, 'Synthetic answer.', overrides);
    },
    record() {}
  });
  assert.equal(attempts, 8);
  assert.equal(result.results[0].outcome, 'incomplete-output');
  assert.deepEqual(result.results[0].checkpoints, []);
  assert.equal(result.results[1].arm, 'sol-profile');
  assert.equal(result.results[1].outcome, 'enforced');
});
