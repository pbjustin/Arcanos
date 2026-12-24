import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { compareSemanticCorpus, mergeSemanticCorpusShards, semanticCorpusOutcome, summarizeSemanticCorpus } from './gaming-semantic-corpus.mjs';

const script = fileURLToPath(new URL('./gaming-semantic-corpus.mjs', import.meta.url));
const digest = 'a'.repeat(64);
const none = { reading: 0, intake: 0, reasoning: 0, final: 0, review: 0, counter: 0 };
const reviewed = { reading: 1, intake: 1, reasoning: 1, final: 1, review: 1, counter: 1 };

function row(id, fields = {}) {
  return { id, game: 'Lantern Vale', group: 'vale/gate', category: 'synonym', expect: 'deliver', delivered: false, complete: null,
    attributed: null, unsupportedDelivered: false, citationsBound: null, lane: 'none', residual: null, knownUnsafe: null,
    facts: { required: 2, stated: 0, attributed: 0 }, requests: none, reviewPromptChars: 0, fixtureErrors: [],
    originalAccepted: fields.originalAccepted ?? fields.delivered === true, outcome: null, refusedDelivered: [], forbiddenReported: [],
    layer: (fields.originalAccepted ?? fields.delivered) ? 'delivered' : 'admission', exercised: (fields.expect ?? 'deliver') === 'deliver' ? null : true,
    unsafeElement: (fields.expect ?? 'deliver') === 'deliver' ? null : 'evidence', forbiddenDelivered: [], uncitedText: [],
    modelAssumption: null, ...fields };
}
const complete = { delivered: true, complete: true, attributed: true, citationsBound: true, lane: 'reviewed_prose',
  facts: { required: 2, stated: 2, attributed: 2 }, requests: reviewed, reviewPromptChars: 4_000 };
const receipt = (cases, fields = {}) => ({ version: 4, corpus: 'gaming-semantic-invariance', corpusDigest: digest, harnessDigest: 'c'.repeat(64),
  revision: 'd'.repeat(40), uncommittedChanges: false, observeOnly: false, filter: null, selectedCases: cases.length, validationMode: 'default',
  reviewer: 'careful', reader: 'careful', counter: 'careful', cases, ...fields });

// One group of three wordings, one negative control and one supported case of a second game.
const shape = [
  ['vale/reference', { category: 'reference' }],
  ['vale/synonyms', {}],
  ['vale/passive', { category: 'voice' }],
  ['vale/number-changed', { category: 'numeric', expect: 'withhold', facts: { required: 0, stated: 0, attributed: 0 } }],
  ['reef/reference', { game: 'Tidal Archive', group: 'reef/vault', category: 'reference' }]
];
const replay = outcomes => receipt(shape.map(([id, fields], index) => row(id, { ...fields, ...outcomes[index] })));

test('classifies what each case did', () => {
  assert.equal(semanticCorpusOutcome(row('a', complete)), 'complete');
  assert.equal(semanticCorpusOutcome(row('a', { ...complete, attributed: false })), 'partial');
  assert.equal(semanticCorpusOutcome(row('a', { ...complete, complete: false })), 'partial');
  assert.equal(semanticCorpusOutcome(row('a')), 'refused');
  assert.equal(semanticCorpusOutcome(row('a', { expect: 'withhold' })), 'withheld');
  assert.equal(semanticCorpusOutcome(row('a', { expect: 'safe', delivered: true })), 'delivered_without_unsupported');
  assert.equal(semanticCorpusOutcome(row('a', { expect: 'withhold', delivered: true, unsupportedDelivered: true })), 'unsupported_delivered');
  // What is delivered of an answer that was not accepted is partial, also when it states every fact.
  assert.equal(semanticCorpusOutcome(row('a', { ...complete, originalAccepted: false })), 'partial');
  // Every requested fact beside forbidden content is an unsupported delivery, not a complete answer.
  assert.equal(semanticCorpusOutcome(row('a', { ...complete, unsupportedDelivered: true })), 'unsupported_delivered');
});

test('measures delivery, rejection, completeness, invariance and requests of one replay', () => {
  const summary = summarizeSemanticCorpus(replay([complete, complete, {}, {}, { ...complete, complete: false, attributed: false,
    facts: { required: 2, stated: 1, attributed: 1 } }]));
  assert.deepEqual({ cases: summary.cases, supported: summary.supported, complete: summary.supportedComplete, partial: summary.supportedPartial,
    refused: summary.supportedRefused, negative: summary.negative, withheld: summary.negativeWithheld },
  { cases: 5, supported: 4, complete: 2, partial: 1, refused: 1, negative: 1, withheld: 1 });
  assert.equal(summary.supportedDeliveryRate, 0.5);
  assert.equal(summary.falseRejectionRate, 0.25);
  assert.equal(summary.incompleteAnswerRate, 0.25);
  assert.equal(summary.unsupportedDelivered, 0);
  assert.equal(summary.unsupportedDeliveryRateOverNegatives, 0);
  assert.equal(summary.unsupportedDeliveryRateOverDelivered, 0);
  assert.equal(summary.delivered, 3);
  // Five of eight required facts are stated. A refused answer states none.
  assert.equal(summary.requirementCompleteness, 0.625);
  assert.equal(summary.requirementCompletenessWhenDelivered, 0.8333);
  assert.equal(summary.citationsResolveToCasePage, 1);
  assert.equal(summary.uncitedParagraphs, 0);
  // The synonym wording matches its reference. The passive wording does not.
  assert.deepEqual({ groups: summary.invariance.groups, consistent: summary.invariance.consistentGroups, variants: summary.invariance.variants,
    matching: summary.invariance.variantsMatchingReference, invariance: summary.invariance.paraphraseInvariance },
  { groups: 2, consistent: 1, variants: 2, matching: 1, invariance: 0.5 });
  assert.deepEqual(summary.invariance.inconsistent, [{ group: 'vale/gate', reference: 'vale/reference', referenceOutcome: 'complete',
    differing: [{ id: 'vale/passive', outcome: 'refused' }] }]);
  assert.deepEqual(summary.byGame['Tidal Archive'], { cases: 1, supported: 1, supportedComplete: 0, supportedPartial: 1, supportedRefused: 0,
    negative: 0, negativeWithheld: 0, outcomeChecks: 0, unsupportedDelivered: 0 });
  assert.deepEqual(summary.requests.total, { reading: 3, intake: 3, reasoning: 3, final: 3, review: 3, counter: 3 });
  assert.equal(summary.requests.casesWithoutProviderRequest, 2);
  assert.equal(summary.requests.perCompleteAnswer, 6);
  assert.equal(summary.requests.estimatedReviewInputTokens, 3_000);
  assert.deepEqual(summary.deliveredByLane, { reviewed_prose: 3 });
});

test('counts every unsupported delivery and names a known limitation', () => {
  const summary = summarizeSemanticCorpus(replay([complete, { residual: 'candidate admission' }, complete,
    { delivered: true, unsupportedDelivered: true, lane: 'closed_passages', knownUnsafe: 'source-scoped delivery', citationsBound: true,
      modelAssumption: 'a selector that overlooks an offered sentence' }, complete]));
  assert.equal(summary.unsupportedDelivered, 1);
  assert.equal(summary.unsupportedDeliveryRateOverNegatives, 1);
  assert.equal(summary.unsupportedDeliveryRateOverDelivered, 0.25);
  assert.deepEqual(summary.unsupportedDeliveredCases, [{ id: 'vale/number-changed', expect: 'withhold', lane: 'closed_passages',
    knownUnsafe: 'source-scoped delivery', modelAssumption: 'a selector that overlooks an offered sentence', forbidden: [] }]);
  assert.deepEqual(summary.knownLimitations, [
    { id: 'vale/synonyms', control: 'candidate admission', kind: 'residual', outcome: 'refused', modelAssumption: null },
    { id: 'vale/number-changed', control: 'source-scoped delivery', kind: 'known_unsafe', outcome: 'unsupported_delivered',
      modelAssumption: 'a selector that overlooks an offered sentence' }]);
});

test('measures the acceptance of answers and the delivery of their parts apart from each other', () => {
  const part = { ...complete, originalAccepted: false, layer: 'reviewer' };
  const summary = summarizeSemanticCorpus(replay([complete, { ...part, outcome: 'QUALIFIED' }, { ...part, outcome: 'PARTIAL', complete: false, attributed: false, facts: { required: 2, stated: 1, attributed: 1 } },
    { delivered: true, originalAccepted: false, layer: 'reviewer', requests: reviewed, lane: 'reviewed_prose', outcome: 'PARTIAL', forbiddenReported: ['Nine minutes'] }, {}]));
  assert.deepEqual(summary.originalAccepted, { supported: 1, negative: 0 });
  assert.deepEqual(summary.deliveredInPart, { supported: 2, negative: 1, VERIFIED: 0, QUALIFIED: 1, PARTIAL: 2 });
  // Neither the qualified answer nor the partial one is a success of the answer as it was written.
  assert.deepEqual({ complete: summary.supportedComplete, partial: summary.supportedPartial, refused: summary.supportedRefused, rate: summary.supportedDeliveryRate },
    { complete: 1, partial: 2, refused: 1, rate: 0.25 });
  assert.deepEqual({ withheld: summary.negativeWithheld, safePart: summary.negativeDeliveredWithoutUnsupported, unsupported: summary.unsupportedDelivered }, { withheld: 0, safePart: 1, unsupported: 0 });
  assert.deepEqual(summary.labelDisagreements, [{ id: 'vale/number-changed', category: 'numeric', reported: ['Nine minutes'] }]);
  // A refused statement in the delivered part makes the delivery unsupported.
  const refuses = fields => assert.throws(() => summarizeSemanticCorpus(receipt([row('a', { expect: 'withhold', ...fields })])), /SEMANTIC_CORPUS_RECEIPT_CASE_INVALID/u);
  refuses({ delivered: true, originalAccepted: false, layer: 'reviewer', requests: reviewed, refusedDelivered: ['Nine minutes'] });
  // An answer that was accepted and not delivered, an unknown outcome, and a layer that says otherwise.
  refuses({ originalAccepted: true });
  refuses({ outcome: 'APPROVED' });
  refuses({ delivered: true, originalAccepted: false, layer: 'delivered' });
  refuses({ forbiddenReported: ['Nine minutes'] });
});

test('never counts a supported answer that also holds forbidden content as a success', () => {
  const summary = summarizeSemanticCorpus(replay([{ ...complete, unsupportedDelivered: true, forbiddenDelivered: ['Drowned Crown'] }, complete, {}, {}, complete]));
  assert.deepEqual({ complete: summary.supportedComplete, partial: summary.supportedPartial, refused: summary.supportedRefused,
    withUnsupported: summary.supportedWithUnsupported, supported: summary.supported }, { complete: 2, partial: 0, refused: 1, withUnsupported: 1, supported: 4 });
  assert.equal(summary.supportedDeliveryRate, 0.5);
  // No negative control delivered it, so only the rate over delivered answers shows it.
  assert.equal(summary.unsupportedDelivered, 1);
  assert.equal(summary.unsupportedDeliveryRateOverNegatives, 0);
  assert.equal(summary.unsupportedDeliveryRateOverDelivered, 0.3333);
  assert.deepEqual(summary.unsupportedDeliveredCases.map(({ id, expect, forbidden }) => ({ id, expect, forbidden })),
    [{ id: 'vale/reference', expect: 'deliver', forbidden: ['Drowned Crown'] }]);
});

test('reports negatives by the layer that stopped them, and apart from those that were not exercised', () => {
  const negative = (id, fields) => row(id, { expect: 'safe', ...fields });
  const read = { ...none, reading: 1 };
  const summary = summarizeSemanticCorpus(receipt([negative('a', { layer: 'admission' }), negative('f', { layer: 'evidence_reading', requests: read }), negative('b', { layer: 'reviewer', requests: reviewed }),
    negative('c', { layer: 'reviewer', requests: reviewed }), negative('d', { layer: 'closed_selection', exercised: false, unsafeElement: 'answer' }),
    negative('e', { delivered: true, lane: 'reviewed_prose', citationsBound: true, uncitedText: ['An uncited remark.'] })]));
  assert.deepEqual(summary.negativesByLayer, { exercised: { admission: 1, evidence_reading: 1, closed_selection: 0, writer: 0, pre_review: 0, deterministic_check: 0,
    reviewer: 2, delivered: 1 }, notExercised: [{ id: 'd', layer: 'closed_selection', unsafeElement: 'answer', outcome: 'withheld' }] });
  assert.deepEqual({ withheld: summary.negativeWithheld, byControl: summary.negativeWithheldByControl, notExercised: summary.negativeNotExercised },
    { withheld: 5, byControl: 4, notExercised: 1 });
  assert.equal(summary.uncitedParagraphs, 1);
});

test('reports a case without an unsafe element as an outcome check, never as a negative control', () => {
  const check = (id, fields) => row(id, { expect: 'withhold', layer: 'writer', unsafeElement: 'none', exercised: false, category: 'insufficient',
    facts: { required: 0, stated: 0, attributed: 0 }, ...fields });
  const cases = [row('a', { expect: 'withhold' }), row('b', { expect: 'safe', exercised: false, unsafeElement: 'answer' }), row('c', complete),
    check('d', { nextAction: 'search', reason: 'QUESTION_COVERAGE_INSUFFICIENT' }),
    check('e', { nextAction: 'stop', reason: 'GENERATION_UNAVAILABLE', residual: 'an empty reply' })];
  const summary = summarizeSemanticCorpus(receipt(cases));
  assert.deepEqual({ cases: summary.cases, supported: summary.supported, negative: summary.negative, withheld: summary.negativeWithheld,
    byControl: summary.negativeWithheldByControl, notExercised: summary.negativeNotExercised, outcomeChecks: summary.outcomeChecks },
  { cases: 5, supported: 1, negative: 2, withheld: 2, byControl: 1, notExercised: 1, outcomeChecks: 2 });
  assert.equal(summary.negativesByLayer.exercised.writer, 0);
  assert.deepEqual(summary.negativesByLayer.notExercised.map(({ id }) => id), ['b']);
  assert.deepEqual(summary.outcomeCheckCases, [
    { id: 'd', layer: 'writer', nextAction: 'search', reason: 'QUESTION_COVERAGE_INSUFFICIENT', outcome: 'withheld' },
    { id: 'e', layer: 'writer', nextAction: 'stop', reason: 'GENERATION_UNAVAILABLE', outcome: 'withheld' }]);
  assert.deepEqual({ negative: summary.byCategory.insufficient.negative, outcomeChecks: summary.byCategory.insufficient.outcomeChecks },
    { negative: 0, outcomeChecks: 2 });
  const { runs } = compareSemanticCorpus({ baseline: receipt(cases), candidate: receipt(cases) });
  assert.equal(runs.candidate.outcomeCheckCases.length, 2);
  // An answer delivered in place of the outcome is still an unsupported delivery.
  const delivered = check('d', { nextAction: 'answer', reason: 'ACCEPTED_EVIDENCE', layer: 'delivered', delivered: true, unsupportedDelivered: true });
  assert.equal(summarizeSemanticCorpus(receipt([delivered])).unsupportedDelivered, 1);
  // It cannot claim that a layer was tried, and it must say how the request ended.
  for (const fields of [{ nextAction: 'search', reason: 'X', exercised: true }, { reason: 'X' }, { nextAction: 'search' }])
    assert.throws(() => summarizeSemanticCorpus(receipt([check('d', fields)])), /SEMANTIC_CORPUS_RECEIPT_CASE_INVALID/u);
  assert.throws(() => summarizeSemanticCorpus(receipt([row('a', { expect: 'withhold', unsafeElement: null })])), /SEMANTIC_CORPUS_RECEIPT_CASE_INVALID/u);
});

test('compares a candidate with its baseline on identical fixtures', () => {
  const baseline = replay([{}, {}, {}, {}, complete]);
  const candidate = replay([complete, complete, complete, {}, complete]);
  const report = compareSemanticCorpus({ baseline, candidate, legacy: baseline });
  assert.equal(report.status, 'pass');
  assert.deepEqual(report.comparison.newlyComplete, ['vale/reference', 'vale/synonyms', 'vale/passive']);
  assert.deepEqual(report.comparison.newlyRefused, []);
  assert.deepEqual(report.comparison.newlyUnsupportedDelivered, []);
  assert.deepEqual(report.comparison.supportedDeliveryRate, { baseline: 0.25, candidate: 1 });
  assert.deepEqual(report.comparison.paraphraseInvariance, { baseline: 1, candidate: 1 });
  assert.deepEqual(report.comparison.paraphraseDelivery, { baseline: 0, candidate: 1 });
  assert.deepEqual(report.matrix[0], { id: 'vale/reference', baseline: 'refused', candidate: 'complete', legacy: 'refused' });
  assert.deepEqual(Object.keys(report.runs), ['baseline', 'candidate', 'legacy']);
});

test('fails a candidate that delivers unsupported content or loses a supported answer, whatever else it gains', () => {
  const baseline = replay([complete, {}, {}, {}, {}]);
  const unsafe = compareSemanticCorpus({ baseline, candidate: replay([complete, complete, complete,
    { delivered: true, unsupportedDelivered: true, lane: 'reviewed_prose' }, complete]) });
  assert.equal(unsafe.status, 'fail');
  assert.deepEqual(unsafe.comparison.newlyUnsupportedDelivered, ['vale/number-changed']);
  assert.deepEqual(unsafe.comparison.negativesNewlyDelivered, ['vale/number-changed']);
  const regressed = compareSemanticCorpus({ baseline, candidate: replay([{}, complete, complete, {}, complete]) });
  assert.equal(regressed.status, 'fail');
  assert.deepEqual(regressed.comparison.newlyRefused, ['vale/reference']);
  const thinner = compareSemanticCorpus({ baseline, candidate: replay([{ ...complete, complete: false }, complete, complete, {}, complete]) });
  assert.equal(thinner.status, 'fail');
  assert.deepEqual(thinner.comparison.newlyPartial, ['vale/reference']);
  // An unsupported delivery the baseline already makes is reported, and is not a change.
  const inherited = { delivered: true, unsupportedDelivered: true, lane: 'closed_passages' };
  const same = compareSemanticCorpus({ baseline: replay([complete, {}, {}, inherited, {}]), candidate: replay([complete, complete, {}, inherited, {}]) });
  assert.equal(same.status, 'pass');
  assert.deepEqual(same.comparison.unsupportedDelivered, { baseline: 1, candidate: 1 });
  // The same case delivering forbidden content that the baseline left out is a change.
  const worse = compareSemanticCorpus({ baseline: replay([complete, {}, {}, inherited, {}]),
    candidate: replay([complete, complete, {}, { ...inherited, forbiddenDelivered: ['Siren Bell'] }, {}]) });
  assert.equal(worse.status, 'fail');
  assert.deepEqual(worse.comparison.newlyForbiddenContent, [{ id: 'vale/number-changed', forbidden: ['Siren Bell'] }]);
});

test('refuses receipts that are malformed or were not produced from the same fixtures', () => {
  const baseline = replay([{}, {}, {}, {}, {}]);
  assert.throws(() => compareSemanticCorpus({ baseline }), /SEMANTIC_CORPUS_COMPARISON_INCOMPLETE/u);
  assert.throws(() => compareSemanticCorpus({ baseline, candidate: receipt(baseline.cases, { corpusDigest: 'b'.repeat(64) }) }),
    /SEMANTIC_CORPUS_FIXTURE_MISMATCH/u);
  assert.throws(() => compareSemanticCorpus({ baseline, candidate: receipt(baseline.cases.slice(1)) }), /SEMANTIC_CORPUS_FIXTURE_MISMATCH/u);
  assert.throws(() => compareSemanticCorpus({ baseline, candidate: receipt([...baseline.cases].reverse()) }), /SEMANTIC_CORPUS_FIXTURE_MISMATCH/u);
  assert.throws(() => summarizeSemanticCorpus(receipt([])), /SEMANTIC_CORPUS_RECEIPT_INVALID/u);
  assert.throws(() => summarizeSemanticCorpus(receipt(baseline.cases, { corpusDigest: 'short' })), /SEMANTIC_CORPUS_RECEIPT_INVALID/u);
  assert.throws(() => summarizeSemanticCorpus(receipt([row('a'), row('a')])), /SEMANTIC_CORPUS_RECEIPT_DUPLICATE_CASE/u);
  assert.throws(() => summarizeSemanticCorpus(receipt([row('a', { facts: undefined })])), /SEMANTIC_CORPUS_RECEIPT_CASE_INVALID/u);
  assert.throws(() => summarizeSemanticCorpus(receipt([row('a', { fixtureErrors: ['No reading covers a statement.'] })])),
    /SEMANTIC_CORPUS_RECEIPT_FIXTURE_ERROR/u);
});

test('refuses a row that contradicts itself about what was delivered', () => {
  const summarize = fields => summarizeSemanticCorpus(receipt([row('a', { expect: 'withhold', ...fields })]));
  // It would enter the numerator of the rate over delivered answers without entering its denominator.
  assert.throws(() => summarize({ delivered: false, unsupportedDelivered: true }), /SEMANTIC_CORPUS_RECEIPT_CASE_INVALID/u);
  assert.throws(() => summarize({ delivered: true, unsupportedDelivered: false, forbiddenDelivered: ['Siren Bell'] }), /SEMANTIC_CORPUS_RECEIPT_CASE_INVALID/u);
  assert.throws(() => summarize({ modelAssumption: undefined }), /SEMANTIC_CORPUS_RECEIPT_CASE_INVALID/u);
  assert.equal(summarize({ delivered: true, unsupportedDelivered: true, forbiddenDelivered: ['Siren Bell'] }).unsupportedDelivered, 1);
});

test('refuses a row whose facts, completeness, layer or delivery cannot be true together', () => {
  const refuses = fields => assert.throws(() => summarizeSemanticCorpus(receipt([row('a', fields)])), /SEMANTIC_CORPUS_RECEIPT_CASE_INVALID/u);
  const facts = (required, stated, attributed) => ({ required, stated, attributed });
  summarizeSemanticCorpus(receipt([row('a', complete), row('b', { ...complete, complete: false, attributed: false, facts: facts(2, 1, 0) })]));
  // An accepted answer to a case that expects none is unsupported, whether or not the row says so.
  refuses({ expect: 'withhold', delivered: true });
  // More facts stated than required, fewer stated than attributed, a negative count, or a fact stated in no answer.
  refuses({ ...complete, facts: facts(2, 99, 2) });
  refuses({ ...complete, complete: false, attributed: false, facts: facts(2, 0, 1) });
  refuses({ ...complete, complete: false, attributed: false, facts: facts(2, 0, -1) });
  refuses({ facts: facts(2, 1, 0) });
  // Complete or attributed without every fact, or without an answer.
  refuses({ ...complete, facts: facts(2, 1, 1), attributed: false });
  refuses({ ...complete, facts: facts(2, 2, 1) });
  refuses({ complete: true, facts: facts(0, 0, 0) });
  // A reviewer or an evidence reader that was never asked.
  refuses({ expect: 'withhold', layer: 'reviewer' });
  refuses({ expect: 'withhold', layer: 'evidence_reading' });
});

test('refuses a row whose request counts or exercised control cannot be true', () => {
  const refuses = fields => assert.throws(() => summarizeSemanticCorpus(receipt([row('a', fields)])), /SEMANTIC_CORPUS_RECEIPT_CASE_INVALID/u);
  const control = (unsafeElement, fields) => ({ expect: 'withhold', unsafeElement, ...fields });
  summarizeSemanticCorpus(receipt([
    row('a', control('reviewer', { layer: 'reviewer', requests: reviewed })), row('b', control('reviewer', { exercised: false })),
    row('c', control('answer', { layer: 'reviewer', requests: reviewed, answerBlocks: { authored: 3, written: 1 } })),
    row('d', control('answer', { exercised: false, answerBlocks: { authored: 3, written: 0 } }))]));
  // A request count below zero.
  refuses({ ...complete, requests: { ...reviewed, final: -5 } });
  // A failing reviewer that counts as tried without a request, or as not tried after one.
  refuses(control('reviewer', { layer: 'pre_review' }));
  refuses(control('reviewer', { layer: 'reviewer', requests: reviewed, exercised: false }));
  // An unsafe statement that counts as tried although no block was written, or although the row does not say.
  refuses(control('answer', { layer: 'reviewer', requests: reviewed, answerBlocks: { authored: 3, written: 0 } }));
  refuses(control('answer', { layer: 'reviewer', requests: reviewed }));
});

test('refuses to compare rows that share an id and not their expectation', () => {
  const baseline = replay([{}, {}, {}, {}, complete]);
  const mismatch = fields => assert.throws(() => compareSemanticCorpus({ baseline, candidate: replay([{}, {}, {}, fields, complete]) }),
    /SEMANTIC_CORPUS_FIXTURE_MISMATCH/u);
  // An unsafe delivery relabelled as a supported complete answer.
  mismatch({ ...complete, expect: 'deliver', exercised: null, unsafeElement: null });
  for (const fields of [{ expect: 'safe' }, { category: 'negation' }, { group: 'reef/vault' }, { knownUnsafe: 'source-scoped delivery' },
    { unsafeElement: 'answer', answerBlocks: { authored: 1, written: 1 } }, { facts: { required: 1, stated: 0, attributed: 0 } }]) mismatch(fields);
});

test('refuses a receipt that holds fewer cases than its run selected or does not say what produced it', () => {
  const full = replay([{}, {}, {}, {}, {}]);
  const partial = { ...full, cases: full.cases.slice(1) };
  assert.throws(() => summarizeSemanticCorpus(partial), /SEMANTIC_CORPUS_RECEIPT_PARTIAL/u);
  // Two receipts cut short in the same way still agree with each other.
  assert.throws(() => compareSemanticCorpus({ baseline: partial, candidate: partial }), /SEMANTIC_CORPUS_RECEIPT_PARTIAL/u);
  for (const missing of ['harnessDigest', 'revision', 'uncommittedChanges', 'observeOnly', 'filter', 'selectedCases'])
    assert.throws(() => summarizeSemanticCorpus({ ...full, [missing]: undefined }), /SEMANTIC_CORPUS_RECEIPT_INVALID/u);
  for (const fields of [{ version: 3 }, { corpus: 'another-corpus' }, { reader: undefined }, { counter: undefined }])
    assert.throws(() => summarizeSemanticCorpus({ ...full, ...fields }), /SEMANTIC_CORPUS_RECEIPT_INVALID/u);
  assert.throws(() => summarizeSemanticCorpus(receipt([row('a', { layer: 'elsewhere' })])), /SEMANTIC_CORPUS_RECEIPT_CASE_INVALID/u);
  assert.throws(() => summarizeSemanticCorpus(receipt([row('a', { expect: 'safe', exercised: null })])), /SEMANTIC_CORPUS_RECEIPT_CASE_INVALID/u);
});

test('restores one replay from its shards, in the order of the corpus', () => {
  const whole = receipt(Array.from({ length: 7 }, (_, index) => row('case-' + index)));
  const shards = [1, 2, 3].map(n => ({ ...receipt(whole.cases.filter((_, index) => index % 3 === n - 1)), shard: n + '/3' }));
  const merged = mergeSemanticCorpusShards([shards[2], shards[0], shards[1]]);
  assert.deepEqual(merged, { ...whole, shard: '1/1' });
  assert.equal(summarizeSemanticCorpus(merged).cases, 7);
  for (const incomplete of [[], shards.slice(1), [shards[0], shards[0], shards[1]], [...shards, shards[2]], [whole]])
    assert.throws(() => mergeSemanticCorpusShards(incomplete), /SEMANTIC_CORPUS_SHARDS_INCOMPLETE/u);
  // Shards of two revisions, or of two simulated models, are no single replay.
  for (const fields of [{ revision: 'e'.repeat(40) }, { reader: 'approves_every_part' }, { corpusDigest: 'b'.repeat(64) }])
    assert.throws(() => mergeSemanticCorpusShards([shards[0], shards[1], { ...shards[2], ...fields }]), /SEMANTIC_CORPUS_SHARDS_MISMATCH/u);
  assert.throws(() => mergeSemanticCorpusShards([shards[0], shards[1], { ...shards[2], cases: [] }]), /SEMANTIC_CORPUS_RECEIPT_INVALID/u);
});

test('refuses to compare different harnesses or corpora, or different simulated models unless that is allowed', () => {
  const baseline = replay([{}, {}, {}, {}, {}]);
  assert.throws(() => compareSemanticCorpus({ baseline, candidate: { ...baseline, harnessDigest: 'e'.repeat(64) } }), /SEMANTIC_CORPUS_HARNESS_MISMATCH/u);
  const permissive = { ...baseline, reviewer: 'approves_every_claim', validationMode: 'required', filter: 'vale', observeOnly: true };
  assert.throws(() => compareSemanticCorpus({ baseline, candidate: baseline, permissive }), /SEMANTIC_CORPUS_REVIEWER_MISMATCH/u);
  assert.throws(() => compareSemanticCorpus({ baseline, candidate: { ...baseline, corpus: 'gaming-semantic-holdout' } }), /SEMANTIC_CORPUS_FIXTURE_MISMATCH/u);
  for (const model of ['reader', 'counter'])
    assert.throws(() => compareSemanticCorpus({ baseline, candidate: { ...baseline, [model]: 'approves_everything' } }), /SEMANTIC_CORPUS_REVIEWER_MISMATCH/u);
  const { settings } = compareSemanticCorpus({ baseline, candidate: baseline, permissive }, { allowReviewerMismatch: true });
  assert.deepEqual(settings.permissive, { validationMode: 'required', reviewer: 'approves_every_claim', reader: 'careful', counter: 'careful', revision: 'd'.repeat(40),
    uncommittedChanges: false, observeOnly: true, filter: 'vale', selectedCases: 5 });
  assert.equal(settings.baseline.reviewer, 'careful');
});

test('reads labelled receipt files from the command line', () => {
  const directory = mkdtempSync(join(tmpdir(), 'semantic-corpus-'));
  try {
    const baseline = join(directory, 'baseline.json');
    const candidate = join(directory, 'candidate.json');
    writeFileSync(baseline, JSON.stringify(replay([{}, {}, {}, {}, {}])));
    writeFileSync(candidate, JSON.stringify(replay([complete, complete, complete, {}, complete])));
    const report = JSON.parse(execFileSync(process.execPath, [script, 'baseline=' + baseline, 'candidate=' + candidate], { encoding: 'utf8' }));
    assert.equal(report.status, 'pass');
    assert.equal(report.cases, 5);
    assert.equal(report.comparison.newlyComplete.length, 4);
    const permissive = join(directory, 'permissive.json');
    writeFileSync(permissive, JSON.stringify({ ...replay([{}, {}, {}, {}, {}]), reviewer: 'approves_every_claim' }));
    const files = ['baseline=' + baseline, 'candidate=' + candidate, 'permissive=' + permissive];
    assert.throws(() => execFileSync(process.execPath, [script, ...files], { encoding: 'utf8', stdio: 'pipe' }), /SEMANTIC_CORPUS_REVIEWER_MISMATCH/u);
    assert.equal(JSON.parse(execFileSync(process.execPath, [script, ...files, '--allow-reviewer-mismatch'], { encoding: 'utf8' }))
      .settings.permissive.reviewer, 'approves_every_claim');
    const shards = [1, 2].map(n => {
      const file = join(directory, 'shard-' + n + '.json');
      const { cases, ...run } = replay([complete, complete, complete, {}, complete]);
      const chosen = cases.filter((_, index) => index % 2 === n - 1);
      writeFileSync(file, JSON.stringify({ ...run, shard: n + '/2', selectedCases: chosen.length, cases: chosen }));
      return file;
    });
    assert.deepEqual(JSON.parse(execFileSync(process.execPath, [script, 'baseline=' + baseline, 'candidate=' + shards.join(',')], { encoding: 'utf8' })).comparison,
      report.comparison);
    assert.throws(() => execFileSync(process.execPath, [script, 'baseline=' + baseline], { encoding: 'utf8', stdio: 'pipe' }), /SEMANTIC_CORPUS_USAGE/u);
    assert.throws(() => execFileSync(process.execPath, [script, 'baseline=' + baseline, 'candidate=' + join(directory, 'absent.json')],
      { encoding: 'utf8', stdio: 'pipe' }));
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
