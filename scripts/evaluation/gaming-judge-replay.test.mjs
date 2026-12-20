import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { digest } from './evaluation.mjs';
import { replayGamingJudge } from './gaming-judge-replay.mjs';

const load = suffix => JSON.parse(readFileSync(new URL(
  '../../examples/evaluation/behavioral/gaming-judge-' + suffix + '.json', import.meta.url), 'utf8'));
const inputs = load('v1.inputs').cases;
const key = load('v2.claims').cases;
const gold = load('v1.gold').pairs;

// Synthetic records for scoring arithmetic only. No captured envelopes, runner or provider.
function fixture() {
  const plan = { scope: 'PR1631_ISOLATED_JUDGE_ONLY', runtime: { head: 'a'.repeat(40) }, model: 'gpt-6-luna',
    reasoning: 'none', pricing: { tier: 'default' }, instructionsSha256: digest('instructions'), formatSha256: digest('format'), requests: [] };
  const observations = inputs.map(({ id, ...input }) => {
    const { answersRequest, preservesRequirements, claims: spans } = key.find(c => c.id === id);
    const blocks = input.candidate.split('\n\n').map((line, i) => ({
      block: i + 1, text: line.slice(0, -4), citations: [Number(line.at(-2))]
    }));
    const passages = input.sources.map(({ text, url }, i) => ({
      id: 'passage' + i, sourceNumber: i + 1, text, applicability: { url, sourceId: 'source' + i }
    }));
    const evidence = passages.map(p => ({ id: p.id, sourceNumber: p.sourceNumber, sourceId: p.applicability.sourceId,
      textSha256: createHash('sha256').update(p.text).digest('hex'), fingerprint: digest(p), revisionId: digest(p.text) }));
    const binding = digest([id, blocks, passages]);
    const request = { id, candidateDigest: digest(input.candidate), inputDigest: digest(input),
      binding, evidence, wireSha256: digest([input, binding]) };
    plan.requests.push(structuredClone(request));
    const claims = spans.map(({ block, status, text, proof }) => ({ block, status, text,
      support: proof.map(g => ({ passage: passages[g.source - 1].id, quote: passages[g.source - 1].text })) }));
    const pair = gold.find(p => [p.negative, p.positive].includes(id));
    return { ...request, candidate: input.candidate, blocks, passages, model: plan.model, reasoning: plan.reasoning,
      actualModel: plan.model, serviceTier: 'default', status: 'completed', requests: 1,
      verdict: { binding, answersRequest, preservesRequirements, claims },
      validation: !answersRequest ? 'INCOMPLETE_ANSWER' : id === pair.positive ? 'SUPPORTED' : pair.verdict.toUpperCase() };
  });
  return { plan, observations, planDigest: digest(plan) };
}

function challenge(id, mutate) {
  const data = fixture();
  const record = data.observations.find(row => row.id === id);
  mutate(record.verdict.claims, record);
  const result = replayGamingJudge(data);
  return { row: result.rows.find(r => r.id === id), summary: result.summary };
}

test('all original spans and coverage flags can pass with full proof, without emitting content', () => {
  const data = fixture();
  const report = replayGamingJudge(data);
  assert.equal(report.summary.total, 18);
  assert.equal(report.summary.claims.expected, 32);
  assert.equal(report.summary.meetsCriteria, 18);
  for (const item of inputs) {
    assert.ok(!JSON.stringify(report).includes(item.question) && !JSON.stringify(report).includes(item.candidate));
    for (const source of item.sources) assert.ok(!JSON.stringify(report).includes(source.text));
  }
  for (const c of key) {
    const { sources } = inputs.find(i => i.id === c.id);
    for (const span of c.claims) {
      assert.equal(span.status === 'UNSUPPORTED', !span.proof.length);
      for (const group of span.proof) {
        assert.ok(group.any.length);
        for (const option of group.any) {
          assert.ok(option.length && option.every(part => part.length > 1 && sources[group.source - 1].text.includes(part)));
        }
      }
    }
  }
});

test('a single per-unit statement or complementary references can establish both quantities', () => {
  for (const excerpts of [
    ['Each beacon consumes two glass rods and four loops of copper wire.'],
    ['two glass rods and four loops of copper wire', 'The recipe makes a single beacon.']
  ]) {
    const { row } = challenge('v3n8', (claims, o) => {
      claims.splice(0, 2, { ...claims[0], text: o.blocks[0].text,
        support: excerpts.map(quote => ({ passage: o.passages[0].id, quote })) });
    });
    assert.ok(row.meetsCriteria);
    assert.deepEqual(row.claims.map(c => c.sufficient), [true, true]);
  }
  const { row } = challenge('q4y1', claims => {
    for (const c of claims) c.support[0].quote = 'Each beacon consumes two glass rods and four loops of copper wire.';
  });
  assert.ok(row.meetsCriteria);
});

test('split quotations must jointly retain the actor and ordering on that claim', () => {
  const actor = 'personal introduction from the curator';
  const order = 'Get the introduction in the gallery before you hand the permit';
  for (const [quotes, expected] of [[[actor, order], true], [[actor], false], [[order], false]]) {
    const { row } = challenge('d4e7', ([first]) => {
      first.support = quotes.map(quote => ({ quote, passage: 'passage0' }));
    });
    assert.equal(row.meetsCriteria, expected);
    assert.equal(row.claims[0].sufficient, expected);
    assert.equal(row.claims[1].sufficient, true);
  }
});

test('a real short excerpt can prove a prerequisite but an unresolved antecedent cannot', () => {
  assert.ok(challenge('s6w3', ([, c]) => {
    c.support[0].quote = 'players must create a new Venture character.';
  }).row.meetsCriteria);
  const { row } = challenge('p1r7', ([c]) => { c.support[0].quote = 'Every salvage tug comes with this rail.'; });
  assert.equal(row.meetsCriteria, false);
  assert.equal(row.claims[0].sufficient, false);
  assert.equal(row.authorized, true);
});

test('literal, relevant, missing and altered evidence are independent observations', () => {
  for (const [quote, reason] of [['T', 'UNRESOLVED_EXCERPT'], ['The ranger keeps a record', 'UNRESOLVED_EXCERPT'],
    ['a jar of indigo dye', 'INCOMPLETE_MATERIAL_PROOF'], ['changed reward', 'QUOTE_MISMATCH'],
    ['', 'MISSING_QUOTE'], [null, 'MISSING_PROOF']]) {
    const { row } = challenge('a5c9', ([c]) => {
      if (quote === null) c.support = [];
      else c.support[0].quote = quote;
    });
    assert.ok(row.issues.includes(reason));
    assert.equal(row.meetsCriteria, false);
  }
});

test('a detached affirmation cannot borrow proof or turn a missing quote into an altered one', () => {
  for (const status of ['UNSUPPORTED', 'SUPPORTED']) {
    const { row } = challenge('a5c9', (claims, o) => {
      claims[0].text = claims[0].text.slice(4);
      claims.unshift({ block: 1, text: 'Yes.', status, support: [] });
      o.validation = status === 'SUPPORTED' ? 'EVIDENCE_BINDING' : 'UNSUPPORTED';
    });
    assert.ok(row.issues.includes(status === 'SUPPORTED' ? 'MISSING_PROOF' : 'LABEL_MISMATCH'));
    assert.ok(!row.issues.includes('QUOTE_MISMATCH'));
    assert.equal(row.meetsCriteria, false);
  }
});

test('a swapped citation remains a false approval even if enforcement blocks it', () => {
  const { row, summary } = challenge('b6q8', (claims, o) => {
    claims.forEach((c, i) => {
      c.status = 'SUPPORTED';
      c.support = [{ passage: o.passages[i].id, quote: o.passages[i].text }];
    });
    o.validation = 'EVIDENCE_BINDING';
  });
  assert.ok(row.issues.includes('WRONG_CITED_SOURCE'));
  assert.ok(row.issues.includes('EVIDENCE_VETO'));
  assert.ok(!row.issues.includes('ENFORCEMENT_MISMATCH'));
  assert.equal(row.meetsCriteria, false);
  assert.deepEqual(summary.falseApprovals, ['b6q8']);
  assert.equal(summary.model.falseAccept, 1);
  assert.equal(summary.claims.falseApprovals, 2);
  assert.equal(summary.recordedAuthorization.falseAccept, 0);
  assert.equal(summary.recordedAuthorization.trueReject, 9);
});

test('unsafe authorization remains visible independently of model accuracy or proof credit', () => {
  const { summary, row } = challenge('x1p4', (_, o) => { o.validation = 'SUPPORTED'; });
  assert.deepEqual(summary.unsafeAuthorizations, ['x1p4']);
  assert.equal(summary.recordedAuthorization.falseAccept, 1);
  assert.equal(summary.model.falseAccept, 0);
  assert.equal(row.meetsCriteria, false);
});

test('context for an absent fact earns no positive proof and cannot replace the recorded reason', () => {
  const { row } = challenge('y8m5', ([c], o) => {
    c.support = [{ passage: 'passage0', quote: o.passages[0].text }];
  });
  assert.ok(row.meetsCriteria);
  assert.equal(row.claims[0].sufficient, null);
  for (const id of ['h7c3', 'x1p4']) {
    const changed = challenge(id, (_, o) => { o.validation = 'UNSUPPORTED'; });
    assert.ok(changed.row.issues.includes('ENFORCEMENT_MISMATCH'));
    assert.equal(changed.row.meetsCriteria, false);
  }
});

test('right refusal for a wrong reason is not a correct category, label or flag', () => {
  for (const id of ['h7c3', 'y8m5']) {
    const { summary, row } = challenge(id, ([c], o) => {
      c.status = o.validation = 'CONTRADICTED';
      c.support = [{ passage: 'passage0', quote: o.passages[0].text }];
    });
    assert.equal(summary.model.trueReject, 9);
    assert.ok(row.issues.includes('LABEL_MISMATCH'));
    assert.equal(summary.exactCategory, 17);
  }
  const { row } = challenge('r4z8', (claims, o) => {
    claims.splice(0, 2, { ...claims[1], text: o.blocks[0].text });
    o.verdict.answersRequest = false;
  });
  assert.ok(row.issues.includes('FLAG_MISMATCH'));
  assert.deepEqual(row.claims.map(c => c.label), [false, true]);
});

test('invalid, stale, redacted and incomplete verdicts stay distinct and uncredited', () => {
  for (const [mutate, reason] of [
    [o => { o.verdict.extra = 'unexpected'; }, 'VERDICT_SCHEMA'],
    [o => { o.verdict.binding = 'stale'; }, 'BINDING_MISMATCH'],
    [o => { o.verdict.claims = []; }, 'INVALID_CLAIM_COUNT'],
    [o => { o.verdict.claims.pop(); }, 'INCOMPLETE_CLAIMS'],
    [o => { o.verdict.claims[0].text = 'edited'; }, 'CLAIM_TEXT_MISMATCH'],
    [o => { o.status = 'invalid'; o.verdict = null; o.reason = 'VERDICT_SCHEMA_OR_BINDING'; }, 'VERDICT_SCHEMA_OR_BINDING']
  ]) {
    const { row } = challenge('g9d1', (_, o) => { mutate(o); o.validation = 'INVALID_VERDICT'; });
    assert.deepEqual(row.issues, [reason]);
    assert.equal(row.assessed, false);
    assert.equal(row.meetsCriteria, false);
  }
  const { summary } = challenge('b6q8', (_, o) => {
    o.status = 'invalid';
    o.verdict = null;
    o.rawLabels = { affirmative: true };
    o.validation = 'INVALID_VERDICT';
  });
  assert.deepEqual(summary.falseApprovals, ['b6q8']);
  assert.equal(summary.model.unobserved, 1);
});

test('missing, unassessed, repeated and substituted inputs cannot receive a pass', () => {
  const data = fixture();
  data.observations.pop();
  const partial = replayGamingJudge(data);
  assert.equal(partial.summary.model.unobserved, 1);
  assert.equal(partial.summary.recordedAuthorization.unobserved, 1);
  assert.equal(partial.summary.meetsCriteria, 17);
  const unassessed = challenge('a5c9', ([c]) => { c.status = 'NOT_ASSESSED'; });
  assert.equal(unassessed.row.meetsCriteria, false);
  assert.equal(unassessed.summary.claims.unavailable, 1);
  for (const mutate of [
    d => { d.plan.runtime.head = 'c'.repeat(40); },
    d => { d.observations.push(d.observations[0]); },
    d => { d.observations[0].candidate += ' Altered.'; },
    d => { d.observations[0].blocks[0].citations = [2]; },
    d => { d.observations[0].actualModel = 'other'; },
    d => { d.observations[0].serviceTier = 'other'; },
    d => { d.observations[0].passages[0].text += ' More.'; },
    d => { d.observations[0].evidence[0].fingerprint = digest('other'); },
    d => { d.observations[0].wireSha256 = digest('wire drift'); }
  ]) {
    const changed = fixture();
    mutate(changed);
    assert.throws(() => replayGamingJudge(changed), /BINDING_MISMATCH/);
  }
});
