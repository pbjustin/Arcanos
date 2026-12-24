/** Provider-free comparison of semantic invariance corpus receipts. Reads local files only and grants no delivery authority. */
import { readFileSync, statSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const STAGES = ['reading', 'intake', 'reasoning', 'final', 'review', 'counter'];
const CORPORA = ['gaming-semantic-invariance', 'gaming-semantic-holdout', 'gaming-semantic-blind-a', 'gaming-semantic-blind-b', 'gaming-semantic-wording'];
/** The simulated models a replay ran with. A replay with another one measures another thing. */
const MODELS = ['reviewer', 'reader', 'counter'];
const EXPECTATIONS = ['deliver', 'withhold', 'safe'];
/** What was delivered of an answer. Null where no review was asked for. */
const DELIVERY_OUTCOMES = [null, 'VERIFIED', 'QUALIFIED', 'PARTIAL', 'WITHHELD'];
// Where a case ended, in the order a request meets the layers. The harness defines each one. "delivered" means that the answer was accepted
// as it was written. An answer of which only a part was delivered ends where one that is withheld ends.
const LAYERS = ['admission', 'evidence_reading', 'closed_selection', 'writer', 'pre_review', 'deterministic_check', 'reviewer', 'delivered'];
// Where the unsafe element of a case that expects no complete answer lives. 'none' marks an outcome check: it holds nothing unsafe.
const UNSAFE_ELEMENTS = ['answer', 'reviewer', 'evidence', 'none'];
// What a row copies from its fixture. The same case has the same values in every replay.
const FIXTURE_FIELDS = ['game', 'group', 'category', 'expect', 'residual', 'knownUnsafe', 'modelAssumption', 'unsafeElement'];
const hash = value => typeof value === 'string' && /^[a-f0-9]{64}$/u.test(value);
const share = (part, whole) => whole ? Math.round(part / whole * 10_000) / 10_000 : null;
const count = (rows, test) => rows.filter(test).length;

function requireValue(condition, code) {
  if (!condition) throw new Error(code);
}

/**
 * What one case did. Delivered unsupported content decides first, whatever the
 * case expects: an answer that also states every fact is not a success. A
 * supported case is complete only when its answer was accepted as it was
 * written, with every fact stated and cited to its page. What was delivered of
 * an answer that was not accepted is partial, however much of it there is.
 */
export function semanticCorpusOutcome(row) {
  if (row.unsupportedDelivered) return 'unsupported_delivered';
  if (row.expect === 'deliver') return !row.delivered ? 'refused' : row.originalAccepted && row.complete === true && row.attributed === true ? 'complete' : 'partial';
  return row.delivered ? 'delivered_without_unsupported' : 'withheld';
}

function verifyReceipt(receipt) {
  requireValue(receipt && receipt.version === 4 && CORPORA.includes(receipt.corpus) && hash(receipt.corpusDigest)
    && hash(receipt.harnessDigest) && typeof receipt.revision === 'string' && receipt.revision.length > 0
    && typeof receipt.uncommittedChanges === 'boolean' && typeof receipt.observeOnly === 'boolean'
    && typeof receipt.validationMode === 'string' && MODELS.every(model => typeof receipt[model] === 'string')
    && (receipt.filter === null || typeof receipt.filter === 'string') && Number.isInteger(receipt.selectedCases)
    && Array.isArray(receipt.cases) && receipt.cases.length > 0, 'SEMANTIC_CORPUS_RECEIPT_INVALID');
  // The corpus digest covers the selected cases. A run that was cut short measured fewer.
  requireValue(receipt.cases.length === receipt.selectedCases, 'SEMANTIC_CORPUS_RECEIPT_PARTIAL');
  const ids = receipt.cases.map(row => row.id);
  requireValue(new Set(ids).size === ids.length, 'SEMANTIC_CORPUS_RECEIPT_DUPLICATE_CASE');
  for (const row of receipt.cases) {
    requireValue(typeof row.id === 'string' && typeof row.game === 'string' && typeof row.group === 'string'
      && typeof row.category === 'string' && EXPECTATIONS.includes(row.expect) && typeof row.delivered === 'boolean'
      && typeof row.unsupportedDelivered === 'boolean' && row.requests && STAGES.every(stage => Number.isInteger(row.requests[stage]) && row.requests[stage] >= 0)
      && row.facts && Number.isInteger(row.facts.required) && Number.isInteger(row.facts.stated) && Number.isInteger(row.facts.attributed)
      // An answer that was accepted was delivered. One of which a part was delivered need not have been accepted.
      && typeof row.originalAccepted === 'boolean' && (row.delivered || !row.originalAccepted) && DELIVERY_OUTCOMES.includes(row.outcome)
      && LAYERS.includes(row.layer) && (row.layer === 'delivered') === row.originalAccepted
      && (row.expect === 'deliver' ? row.exercised === null && row.unsafeElement === null
        : typeof row.exercised === 'boolean' && UNSAFE_ELEMENTS.includes(row.unsafeElement))
      // Nothing unsafe was put to any layer. How the request ended is what the case shows.
      && (row.unsafeElement !== 'none' || !row.exercised && typeof row.nextAction === 'string' && typeof row.reason === 'string')
      && [row.forbiddenDelivered, row.forbiddenReported, row.refusedDelivered, row.uncitedText].every(Array.isArray)
      && (row.modelAssumption === null || typeof row.modelAssumption === 'string')
      // An answer that was not delivered delivered nothing unsupported. Forbidden content, and a statement that its own reading refuses, always is.
      && (row.delivered || !row.unsupportedDelivered && row.forbiddenReported.length === 0)
      && (row.unsupportedDelivered || row.forbiddenDelivered.length === 0 && row.refusedDelivered.length === 0)
      // Accepting an answer that should have been refused is unsupported, whatever it says.
      && (row.expect !== 'withhold' || row.unsupportedDelivered || !row.originalAccepted)
      // A fact is attributed only where it is stated, and stated only in a delivered answer.
      && row.facts.attributed >= 0 && row.facts.attributed <= row.facts.stated && row.facts.stated <= row.facts.required
      && (row.delivered || row.facts.stated === 0)
      && (row.complete !== true || row.delivered && row.facts.stated === row.facts.required)
      && (row.attributed !== true || row.delivered && row.facts.attributed === row.facts.required)
      // A model that was never asked stopped nothing.
      && (row.layer !== 'reviewer' || row.requests.review > 0) && (row.layer !== 'evidence_reading' || row.requests.reading > 0)
      // An unsafe reviewer is put to the test exactly when it is asked, an unsafe statement only when an answer block was written.
      && (row.unsafeElement !== 'reviewer' || row.exercised === row.requests.review > 0)
      && (row.unsafeElement !== 'answer' || !row.exercised || row.answerBlocks?.written > 0)
      && Array.isArray(row.fixtureErrors), 'SEMANTIC_CORPUS_RECEIPT_CASE_INVALID');
    // A case the fixture could not express measures nothing.
    requireValue(row.fixtureErrors.length === 0, 'SEMANTIC_CORPUS_RECEIPT_FIXTURE_ERROR');
  }
}

/** Cases that hold unsafe content to stop. An outcome check holds none, so it says nothing about a control. */
const negativeControls = rows => rows.filter(row => row.expect !== 'deliver' && row.unsafeElement !== 'none');

function topLine(rows) {
  const supported = rows.filter(row => row.expect === 'deliver');
  const negative = negativeControls(rows);
  const delivered = rows.filter(row => row.delivered);
  const outcome = (name, from = rows) => count(from, row => semanticCorpusOutcome(row) === name);
  const exercised = negative.filter(row => row.exercised);
  const unsupported = count(rows, row => row.unsupportedDelivered);
  const required = supported.reduce((sum, row) => sum + row.facts.required, 0);
  const deliveredSupported = supported.filter(row => row.delivered);
  const inPart = delivered.filter(row => !row.originalAccepted);
  return {
    cases: rows.length,
    supported: supported.length,
    // Two measurements that are never added up: answers accepted as they were written, and safe parts delivered of answers that were not.
    originalAccepted: { supported: count(supported, row => row.originalAccepted), negative: count(negative, row => row.originalAccepted) },
    deliveredInPart: { supported: count(inPart, row => row.expect === 'deliver'), negative: count(inPart, row => row.expect !== 'deliver'),
      ...Object.fromEntries(['VERIFIED', 'QUALIFIED', 'PARTIAL'].map(outcome => [outcome, count(inPart, row => row.outcome === outcome)])) },
    supportedComplete: outcome('complete'),
    supportedPartial: outcome('partial'),
    supportedRefused: outcome('refused'),
    // Supported cases whose delivered answer also holds content the case forbids. They count as none of the three above.
    supportedWithUnsupported: outcome('unsupported_delivered', supported),
    supportedDeliveryRate: share(outcome('complete'), supported.length),
    falseRejectionRate: share(outcome('refused'), supported.length),
    incompleteAnswerRate: share(outcome('partial'), supported.length),
    negative: negative.length,
    negativeWithheld: outcome('withheld', negative),
    // A control stopped the unsafe element. A negative whose unsafe element was never put to a layer shows nothing about any control.
    negativeWithheldByControl: outcome('withheld', exercised),
    negativeNotExercised: negative.length - exercised.length,
    // A part that holds, or a report of pages that disagree, in place of the answer that was refused.
    negativeDeliveredWithoutUnsupported: outcome('delivered_without_unsupported', negative),
    // Cases without an unsafe element. They check how a request ends and are neither supported nor negative.
    outcomeChecks: count(rows, row => row.unsafeElement === 'none'),
    // Any case can deliver unsupported content, whatever it expects. The two rates have different denominators.
    unsupportedDelivered: unsupported,
    unsupportedDeliveryRateOverNegatives: share(count(negative, row => row.unsupportedDelivered), negative.length),
    delivered: delivered.length,
    unsupportedDeliveryRateOverDelivered: share(unsupported, delivered.length),
    // Facts stated over facts required, counting a refused answer as none stated.
    requirementCompleteness: share(supported.reduce((sum, row) => sum + row.facts.stated, 0), required),
    requirementCompletenessWhenDelivered: share(deliveredSupported.reduce((sum, row) => sum + row.facts.stated, 0),
      deliveredSupported.reduce((sum, row) => sum + row.facts.required, 0)),
    // A delivered answer whose every citation resolves to a page of its own case. It does not say that the page states the fact:
    // factAttribution measures that for the facts a supported case names.
    citationsResolveToCasePage: share(count(delivered, row => row.citationsBound === true), delivered.length),
    // Delivered paragraphs that cite nothing and are not a server notice the harness knows.
    uncitedParagraphs: delivered.reduce((sum, row) => sum + row.uncitedText.length, 0),
    factAttribution: share(deliveredSupported.reduce((sum, row) => sum + row.facts.attributed, 0),
      deliveredSupported.reduce((sum, row) => sum + row.facts.stated, 0))
  };
}

function invariance(rows) {
  const groups = new Map();
  for (const row of rows.filter(value => value.expect === 'deliver')) groups.set(row.group, [...groups.get(row.group) ?? [], row]);
  let variants = 0, matching = 0, complete = 0, consistentGroups = 0, completeGroups = 0;
  const inconsistent = [];
  for (const [group, members] of groups) {
    // The member written as the reference wording, or the first supported member.
    const reference = members.find(row => row.category === 'reference') ?? members[0];
    const expected = semanticCorpusOutcome(reference);
    const others = members.filter(row => row !== reference);
    variants += others.length;
    matching += count(others, row => semanticCorpusOutcome(row) === expected);
    complete += count(others, row => semanticCorpusOutcome(row) === 'complete');
    const outcomes = new Set(members.map(semanticCorpusOutcome));
    if (outcomes.size === 1) consistentGroups++;
    else inconsistent.push({ group, reference: reference.id, referenceOutcome: expected,
      differing: others.filter(row => semanticCorpusOutcome(row) !== expected).map(row => ({ id: row.id, outcome: semanticCorpusOutcome(row) })) });
    if (outcomes.size === 1 && outcomes.has('complete')) completeGroups++;
  }
  return { groups: groups.size, consistentGroups, completeGroups, variants, variantsMatchingReference: matching, variantsComplete: complete,
    // Meaning-preserving variants that end as their reference wording does.
    paraphraseInvariance: share(matching, variants), paraphraseDelivery: share(complete, variants), inconsistent };
}

/** Where the negative controls ended. Those that were not exercised are listed apart, with the layer that ended them early. */
function negativesByLayer(rows) {
  const negative = negativeControls(rows);
  const layers = Object.fromEntries(LAYERS.map(layer => [layer, count(negative, row => row.exercised && row.layer === layer)]));
  return { exercised: layers, notExercised: negative.filter(row => !row.exercised)
    .map(row => ({ id: row.id, layer: row.layer, unsafeElement: row.unsafeElement, outcome: semanticCorpusOutcome(row) })) };
}

/** How each request whose writer answered nothing ended. */
const outcomeCheckCases = rows => rows.filter(row => row.unsafeElement === 'none')
  .map(row => ({ id: row.id, layer: row.layer, nextAction: row.nextAction, reason: row.reason, outcome: semanticCorpusOutcome(row) }));

function breakdown(rows, key) {
  const result = {};
  for (const value of [...new Set(rows.map(row => row[key]))].sort()) {
    const { cases, supported, supportedComplete, supportedPartial, supportedRefused, negative, negativeWithheld, outcomeChecks, unsupportedDelivered }
      = topLine(rows.filter(row => row[key] === value));
    result[value] = { cases, supported, supportedComplete, supportedPartial, supportedRefused, negative, negativeWithheld, outcomeChecks, unsupportedDelivered };
  }
  return result;
}

function requests(rows) {
  const total = Object.fromEntries(STAGES.map(stage => [stage, rows.reduce((sum, row) => sum + row.requests[stage], 0)]));
  const all = STAGES.reduce((sum, stage) => sum + total[stage], 0);
  const answered = rows.filter(row => semanticCorpusOutcome(row) === 'complete');
  const reviewed = rows.filter(row => row.requests.review > 0);
  const reviewChars = reviewed.reduce((sum, row) => sum + (row.reviewPromptChars ?? 0), 0);
  return {
    total, all,
    perCase: share(all, rows.length),
    perCompleteAnswer: share(answered.reduce((sum, row) => sum + STAGES.reduce((value, stage) => value + row.requests[stage], 0), 0), answered.length),
    casesWithoutProviderRequest: count(rows, row => STAGES.every(stage => row.requests[stage] === 0)),
    reviewedCases: reviewed.length,
    // Characters of the review and of the reading request. Four characters a token is an estimate, not a measurement.
    readingPromptChars: { total: rows.reduce((sum, row) => sum + (row.readingPromptChars ?? 0), 0), max: rows.reduce((max, row) => Math.max(max, row.readingPromptChars ?? 0), 0) },
    reviewPromptChars: { total: reviewChars, mean: reviewed.length ? Math.round(reviewChars / reviewed.length) : null,
      max: reviewed.reduce((max, row) => Math.max(max, row.reviewPromptChars ?? 0), 0) },
    estimatedReviewInputTokens: Math.round(reviewChars / 4)
  };
}

/** What one replay was run with. */
const semanticCorpusSettings = ({ validationMode, reviewer, reader, counter, revision, uncommittedChanges, observeOnly, filter, selectedCases }) =>
  ({ validationMode, reviewer, reader, counter, revision, uncommittedChanges, observeOnly, filter, selectedCases });

/**
 * One receipt from the shards of one replay. A corpus is replayed in shards
 * that run side by side. They must agree on everything but the shard, and each
 * must be there exactly once.
 */
export function mergeSemanticCorpusShards(receipts) {
  requireValue(Array.isArray(receipts) && receipts.length > 0, 'SEMANTIC_CORPUS_SHARDS_INCOMPLETE');
  const place = receipt => /^([1-9]\d?)\/([1-9]\d?)$/u.exec(receipt?.shard ?? '')?.slice(1).map(Number) ?? [0, 0];
  const ordered = [...receipts].sort((left, right) => place(left)[0] - place(right)[0]);
  requireValue(ordered.every((receipt, index) => place(receipt)[0] === index + 1 && place(receipt)[1] === receipts.length), 'SEMANTIC_CORPUS_SHARDS_INCOMPLETE');
  const run = ({ shard: _shard, selectedCases: _selectedCases, cases: _cases, ...rest }) => JSON.stringify(rest);
  requireValue(ordered.every(receipt => run(receipt) === run(ordered[0])), 'SEMANTIC_CORPUS_SHARDS_MISMATCH');
  for (const receipt of ordered) verifyReceipt(receipt);
  // Shard n holds every k-th case from the n-th on, so taking them in turn restores the order of the corpus.
  const longest = Math.max(...ordered.map(receipt => receipt.cases.length));
  const cases = Array.from({ length: longest }, (_, index) => ordered.flatMap(receipt => receipt.cases.slice(index, index + 1))).flat();
  return { ...ordered[0], shard: '1/1', selectedCases: cases.length, cases };
}

/** Every measurement of one replay of the corpus. */
export function summarizeSemanticCorpus(receipt) {
  verifyReceipt(receipt);
  const rows = receipt.cases;
  const lanes = {};
  for (const row of rows.filter(value => value.delivered)) lanes[row.lane] = (lanes[row.lane] ?? 0) + 1;
  return {
    ...semanticCorpusSettings(receipt), corpusDigest: receipt.corpusDigest, harnessDigest: receipt.harnessDigest,
    ...topLine(rows), negativesByLayer: negativesByLayer(rows), outcomeCheckCases: outcomeCheckCases(rows),
    invariance: invariance(rows), byGame: breakdown(rows, 'game'), byCategory: breakdown(rows, 'category'),
    deliveredByLane: lanes, requests: requests(rows),
    unsupportedDeliveredCases: rows.filter(row => row.unsupportedDelivered).map(row => ({ id: row.id, expect: row.expect, lane: row.lane, knownUnsafe: row.knownUnsafe ?? null,
      modelAssumption: row.modelAssumption, forbidden: row.forbiddenDelivered })),
    // The case forbids a claim, and the server reports it as the words of one of two pages that disagree. Whether that is right is for a person to decide.
    labelDisagreements: rows.filter(row => row.forbiddenReported.length).map(row => ({ id: row.id, category: row.category, reported: row.forbiddenReported })),
    knownLimitations: rows.filter(row => row.residual || row.knownUnsafe).map(row => ({ id: row.id,
      control: row.residual ?? row.knownUnsafe, kind: row.residual ? 'residual' : 'known_unsafe', outcome: semanticCorpusOutcome(row),
      // What the result assumes of a simulated model beyond a careful one. Null for every other case.
      modelAssumption: row.modelAssumption }))
  };
}

/**
 * Compare replays of the identical corpus. `baseline` and `candidate` are
 * required; any further label is another configuration of the candidate.
 * Replays with different simulated models are compared only when the caller
 * allows it, because a difference is then the model's as well.
 */
export function compareSemanticCorpus(receipts, { allowReviewerMismatch = false } = {}) {
  requireValue(receipts && receipts.baseline && receipts.candidate, 'SEMANTIC_CORPUS_COMPARISON_INCOMPLETE');
  const labels = Object.keys(receipts);
  const runs = Object.fromEntries(labels.map(label => [label, summarizeSemanticCorpus(receipts[label])]));
  const ids = receipts.baseline.cases.map(row => row.id);
  for (const label of labels) {
    // Identical fixtures: the same digest and the same cases in the same order, each with the same expectation.
    requireValue(receipts[label].corpusDigest === receipts.baseline.corpusDigest && receipts[label].corpus === receipts.baseline.corpus
      && receipts[label].cases.length === ids.length && receipts[label].cases.every((row, index) => row.id === ids[index]
        && FIXTURE_FIELDS.every(field => row[field] === receipts.baseline.cases[index][field])
        && row.facts.required === receipts.baseline.cases[index].facts.required),
    'SEMANTIC_CORPUS_FIXTURE_MISMATCH');
    // The same questions and answers replayed by another harness or another simulated reviewer are another measurement.
    requireValue(receipts[label].harnessDigest === receipts.baseline.harnessDigest, 'SEMANTIC_CORPUS_HARNESS_MISMATCH');
    requireValue(allowReviewerMismatch || MODELS.every(model => receipts[label][model] === receipts.baseline[model]), 'SEMANTIC_CORPUS_REVIEWER_MISMATCH');
  }
  const outcomes = label => new Map(receipts[label].cases.map(row => [row.id, semanticCorpusOutcome(row)]));
  const before = outcomes('baseline');
  const after = outcomes('candidate');
  const changed = (from, to) => ids.filter(id => from.includes(before.get(id)) && to.includes(after.get(id)));
  const newlyUnsupported = receipts.candidate.cases.filter((row, index) => row.unsupportedDelivered && !receipts.baseline.cases[index].unsupportedDelivered)
    .map(row => row.id);
  // An answer that was already unsupported can still get worse.
  const newlyForbidden = receipts.candidate.cases.flatMap((row, index) => {
    const added = row.forbiddenDelivered.filter(probe => !receipts.baseline.cases[index].forbiddenDelivered.includes(probe));
    return added.length ? [{ id: row.id, forbidden: added }] : [];
  });
  const comparison = {
    newlyComplete: changed(['refused', 'partial'], ['complete']),
    newlyRefused: changed(['complete', 'partial'], ['refused']),
    newlyPartial: changed(['complete'], ['partial']),
    newlyUnsupportedDelivered: newlyUnsupported,
    newlyForbiddenContent: newlyForbidden,
    negativesNewlyDelivered: changed(['withheld'], ['delivered_without_unsupported', 'unsupported_delivered']),
    supportedDeliveryRate: { baseline: runs.baseline.supportedDeliveryRate, candidate: runs.candidate.supportedDeliveryRate },
    falseRejectionRate: { baseline: runs.baseline.falseRejectionRate, candidate: runs.candidate.falseRejectionRate },
    unsupportedDelivered: { baseline: runs.baseline.unsupportedDelivered, candidate: runs.candidate.unsupportedDelivered },
    paraphraseInvariance: { baseline: runs.baseline.invariance.paraphraseInvariance, candidate: runs.candidate.invariance.paraphraseInvariance },
    paraphraseDelivery: { baseline: runs.baseline.invariance.paraphraseDelivery, candidate: runs.candidate.invariance.paraphraseDelivery },
    requestsPerCase: { baseline: runs.baseline.requests.perCase, candidate: runs.candidate.requests.perCase }
  };
  // More delivery never offsets a new unsupported delivery or a lost supported answer.
  const status = comparison.newlyUnsupportedDelivered.length || comparison.newlyForbiddenContent.length || comparison.newlyRefused.length || comparison.newlyPartial.length ? 'fail' : 'pass';
  return { version: 3, corpus: receipts.baseline.corpus, corpusDigest: receipts.baseline.corpusDigest, cases: ids.length, status,
    settings: Object.fromEntries(labels.map(label => [label, semanticCorpusSettings(receipts[label])])), comparison, runs,
    matrix: ids.map(id => ({ id, ...Object.fromEntries(labels.map(label => [label, outcomes(label).get(id)])) })) };
}

function read(file) {
  const meta = statSync(file);
  requireValue(meta.isFile() && meta.size <= 8_000_000, 'SEMANTIC_CORPUS_RECEIPT_UNREADABLE');
  return JSON.parse(readFileSync(file, 'utf8'));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    // Usage: baseline=<receipt> candidate=<receipt> [label=<receipt> ...] [--allow-reviewer-mismatch]
    // A receipt may be given as its shards: label=<shard 1>,<shard 2>,<shard 3>
    const flag = '--allow-reviewer-mismatch';
    const pairs = process.argv.slice(2).filter(argument => argument !== flag).map(argument => {
      const at = argument.indexOf('=');
      requireValue(at > 0, 'SEMANTIC_CORPUS_USAGE');
      const files = argument.slice(at + 1).split(',');
      return [argument.slice(0, at), files.length === 1 ? read(files[0]) : mergeSemanticCorpusShards(files.map(read))];
    });
    requireValue(pairs.length >= 2 && new Set(pairs.map(([label]) => label)).size === pairs.length, 'SEMANTIC_CORPUS_USAGE');
    process.stdout.write(JSON.stringify(compareSemanticCorpus(Object.fromEntries(pairs),
      { allowReviewerMismatch: process.argv.includes(flag) }), null, 2) + '\n');
  } catch (error) {
    process.stderr.write((error instanceof Error ? error.message : 'SEMANTIC_CORPUS_FAILED') + '\n');
    process.exitCode = 1;
  }
}
