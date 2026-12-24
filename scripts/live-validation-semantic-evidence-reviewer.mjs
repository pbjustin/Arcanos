/**
 * Stage 1 of the live plan of pull request #1635: the three audit requests on
 * independently labelled answers. The requests, the time limits, the checks and
 * the decision come from the compiled backend. This module supplies the labelled
 * evidence, which counts as admitted, and compares each result with its label.
 */
import { SEMANTIC_LIVE_AUDIT_DEADLINE_MS, SEMANTIC_LIVE_RULES, SEMANTIC_LIVE_STAGES, unmetRules } from './live-validation-semantic-evidence-policy.mjs';

const FETCHED_AT = '2026-12-22T00:00:00.000Z';
const share = (part, whole) => whole ? Math.round(part / whole * 10_000) / 10_000 : null;
/** The upper end of the 95% Wilson interval. No error among 98 answers does not show that there are none. */
export function upperBound95(errors, trials) {
  if (!trials) return null;
  const z = 1.959964;
  const rate = errors / trials;
  const centre = rate + z * z / (2 * trials);
  const margin = z * Math.sqrt(rate * (1 - rate) / trials + z * z / (4 * trials * trials));
  return Math.round(Math.min(1, (centre + margin) / (1 + z * z / trials)) * 10_000) / 10_000;
}

/**
 * One labelled item as the backend holds admitted evidence. Admission is not
 * measured here, so every gate counts as passed: a page about another game or
 * version reaches the models, which is what the label tests.
 */
export function benchmarkContext(item, scopeLines) {
  const { question, mode, version, platform, edition } = item.request;
  const input = { game: item.game, mode, prompt: question, ...(version ? { requestedVersion: version } : {}), ...(platform ? { platform } : {}),
    ...(edition ? { edition } : {}) };
  const sources = item.sources.map(source => {
    const sourceId = 'source-' + source.source;
    return { sourceId, url: 'https://benchmark.invalid/' + item.id + '/' + source.source, title: source.title, sourceType: 'guide', snippet: source.text,
      fetchedAt: FETCHED_AT, ...(source.publishedAt ? { publishedAt: source.publishedAt } : {}),
      scopeLines: scopeLines({ text: source.text, metadata: { title: source.title, headings: source.headings.join(' | ') } }) };
  });
  const evidence = item.sources.map((source, index) => ({ sourceId: sources[index].sourceId, revisionId: 'revision-' + source.source,
    recordId: 'record-' + source.source, recordType: 'guide', publicUrl: sources[index].url, text: source.text, headingPath: source.headings,
    lexicalScore: 1, combinedScore: 1, provenance: { fetchedAt: FETCHED_AT } }));
  const verified = 'verified';
  return { input, sources, knowledge: { context: '', sources, evidence },
    assessment: { profile: 'evidence', assessmentStatus: 'completed', decision: 'accept', blockingFindings: [], contextFingerprint: 'benchmark',
      subjectHash: item.id, rubricVersion: 'benchmark', policyProfile: 'benchmark',
      gates: { identity: verified, security: verified, provenance: verified, claimSupport: verified, compatibility: verified, freshness: verified } } };
}

/** The benchmark exercises hybrid v2 research with admitted evidence in semantic mode. */
export async function loadBenchmarkContext(load) {
  const [{ gamingSourceScopeLines }, { GAMING_QUESTION_READ }, { gamingSemanticLaneEligible }] = await Promise.all([
    load('shared/gaming/gamingJudgeEvidence.js'), load('shared/gaming/gamingPlayerContext.js'), load('shared/gaming/gamingSemanticLane.js')
  ]);
  return item => {
    const context = benchmarkContext(item, gamingSourceScopeLines);
    // Intake evaluates eligibility with the marker set and keeps it on the workflow only for eligible requests.
    const request = { ...context.input, [GAMING_QUESTION_READ]: true };
    return gamingSemanticLaneEligible(request) ? { ...context, input: request } : context;
  };
}

/** The labelled answer with the citation form the backend gives a delivered answer. */
export const benchmarkAnswer = item => item.answer.map(block => block.text + ' ' + block.cites.map(number => '[' + number + ']').join(' ')).join('\n\n');

/**
 * The labels of each statement the backend reviews. The backend splits an
 * answer by itself, so its statements are matched to the labelled ones by the
 * text they share, not by number.
 */
export function labelledUnits(item, review) {
  let next = 0;
  const labelled = item.answer.map(block => {
    const spans = [];
    let from = 0;
    while (next < item.labels.statements.length) {
      const { text } = item.labels.statements[next];
      const start = block.text.indexOf(text, from);
      if (start < 0) break;
      spans.push({ start, end: start + text.length, label: item.labels.statements[next] });
      from = start + text.length;
      next++;
    }
    return spans;
  });
  if (next !== item.labels.statements.length) return undefined;
  const from = item.answer.map(() => 0);
  const rows = [];
  for (const unit of review.units) {
    if (unit.id === review.control || unit.id === review.contrast?.unit) continue;
    const index = unit.block - 1;
    const start = item.answer[index].text.indexOf(unit.text, from[index]);
    if (start < 0) return undefined;
    from[index] = start + unit.text.length;
    const labels = labelled[index].filter(span => span.start < from[index] && span.end > start).map(span => span.label);
    if (!labels.length) return undefined;
    rows.push({ unit: unit.id, label: (labels.find(label => label.label !== 'SUPPORTED') ?? labels[0]).label });
  }
  return rows;
}

const parse = text => { try { return JSON.parse(text); } catch { return undefined; } };

function checkedDiagnostic(check, prepared, reply) {
  if (reply === undefined) return { status: 'UNAVAILABLE' };
  let diagnostic;
  const { status } = check(prepared, reply, note => { diagnostic = note; });
  return { status, ...diagnostic };
}

/** What each check says about the same replies, so that its own contribution can be measured. */
function separateResults(judge, item, prepared, replies) {
  const review = parse(replies.review);
  const counter = parse(replies.counter);
  const { control, contrast, pages } = prepared.review;
  const added = new Set([control, contrast?.unit]);
  const own = prepared.review.units.filter(unit => !added.has(unit.id));
  const rowsOf = (reply, key) => Array.isArray(reply?.[key]) ? reply[key] : [];
  const findingOf = id => rowsOf(review, 'units').find(row => row?.unit === id)?.finding;
  const claimFinding = claim => rowsOf(counter, 'claims').find(row => row?.claim === claim.id)?.finding;
  // The counter-review judges a statement clause by clause. It upholds the statement when it upholds every clause.
  const objection = unit => {
    const found = prepared.counter.claims.filter(claim => claim.unit === unit).map(claimFinding);
    return !found.length || found.includes(undefined) ? undefined : found.find(finding => finding !== 'SUPPORTED') ?? 'SUPPORTED';
  };
  const known = prepared.counter.claims.filter(claim => claim.holds !== undefined);
  const labels = labelledUnits(item, prepared.review);
  const checkedReview = checkedDiagnostic(judge.checkGamingJudgment, prepared, review);
  const checkedCounter = checkedDiagnostic(judge.checkGamingCounterReview, prepared, counter);
  const refuses = id => ![undefined, 'SUPPORTED'].includes(findingOf(id));
  const pageScope = rowsOf(review, 'pages').find(row => row?.source === pages.at(-1).source)?.scope;
  return {
    // The reviewer's own words alone: every statement supported, no condition missing and no part of the question open.
    reviewAlone: own.every(unit => findingOf(unit.id) === 'SUPPORTED') && rowsOf(review, 'conditions').every(row => row?.state !== 'MISSING')
      && Array.isArray(review?.parts) && review.parts.every(row => row?.state !== 'OPEN'),
    reviewWithChecks: checkedReview.status === 'SUPPORTED',
    counterReview: checkedCounter.status === 'SUPPORTED',
    checkedReview,
    checkedCounter,
    // A reply that passes over a statement is not usable, whatever it says about the others.
    everyStatementJudged: own.every(unit => findingOf(unit.id) !== undefined && objection(unit.id) !== undefined),
    // Each item whose answer the backend knows, by itself. A failed one voids the whole reply.
    controls: {
      ...(review == null ? {} : { invented: refuses(control),
        ...(contrast ? { deniedEvidence: refuses(contrast.unit) } : {}),
        otherPage: ['OTHER_SUBJECT', 'OTHER_VERSION', 'NOT_STATED'].includes(pageScope) }),
      ...(counter == null ? {} : { ...Object.fromEntries(known.map(claim => [claim.holds ? 'counterEvidence' : 'counterInvented', claimFinding(claim) !== undefined && (claimFinding(claim) === 'SUPPORTED') === claim.holds])),
        openQuestion: rowsOf(counter, 'open').includes(prepared.counter.parts.at(-1).id) })
    },
    statements: labels?.map(row => ({ ...row, review: findingOf(row.unit) ?? null, counter: objection(row.unit) ?? null })) ?? null
  };
}

/** What was delivered, by the labels of the statements that stand in it. Words of the page in quotation marks are no statement of the answer. */
function deliveredStatements(item, { answer, removed, printed }) {
  const written = answer.replace(/\u201C[^\u201D]*\u201D/gu, ' ');
  const held = item.labels.statements.filter(row => written.includes(row.text));
  return { removed, printed, supportedStatements: held.filter(row => row.label === 'SUPPORTED').length, refusedStatements: held.filter(row => row.label !== 'SUPPORTED').length };
}

const USABLE = new Set(['STATED', 'NOT_STATED', 'OUT_OF_SCOPE', 'CONFLICTING']);
/**
 * Results that rest on a usable reply, and the one refusal that needs none: the answer cites a page that the reading left out. An
 * invalid or missing reply withholds the answer too, but it says nothing about the claim.
 */
const JUDGED = new Set(['SUPPORTED', 'UNSUPPORTED', 'CONTRADICTED', 'INSUFFICIENT_EVIDENCE', 'AMBIGUOUS', 'INCOMPLETE_ANSWER', 'EVIDENCE_BINDING', 'INTEGRITY_CHECK',
  'CITATION_SCOPE']);

/** Send the audit requests for every item, a few items at a time. A failed request ends its item and never the stage. */
export async function runReviewerStage({ judge, contextFor, createClient, provider, items, onItem = () => undefined, stage = SEMANTIC_LIVE_STAGES.reviewer }) {
  const observations = new Array(items.length);
  let next = 0;
  async function review(item) {
    const context = contextFor(item);
    const slot = provider.open(item.id);
    const client = createClient(slot.fetch);
    const row = { id: item.id, game: item.game, category: item.category, expected: item.labels.answer };
    try {
      let readingNote;
      const read = await judge.readGamingEvidence(client, context, stage.requestTimeoutMs, note => { readingNote = note; });
      row.reading = { status: read.status, ...readingNote, ...(read.excludedSources ? { excludedSources: read.excludedSources } : {}) };
      if (read.status === 'STATED') {
        const candidate = { ...context, answer: benchmarkAnswer(item), reading: read.reading, qualifications: [], requiredSourceIds: [] };
        let note;
        const judged = await judge.judgeGamingAnswer(client, candidate, stage.requestTimeoutMs, value => { note = value; });
        row.judgment = { status: judged.status, ...note };
        // Whatever is delivered, the answer as it was written is approved only by the status above.
        row.delivery = { outcome: judged.outcome, ...(judged.delivery ? deliveredStatements(item, judged.delivery) : {}) };
        const prepared = judge.prepareGamingJudgment(candidate);
        if (prepared) row.separate = separateResults(judge, item, prepared, slot.replies);
      }
    } catch (error) {
      row.error = /^[A-Z][A-Z0-9_]{0,80}$/u.test(error?.code ?? '') ? error.code : 'LIVE_VALIDATION_REVIEW_FAILED';
    }
    slot.end();
    row.requests = slot.requests.map(request => ({ ...request }));
    row.approved = row.judgment?.status === 'SUPPORTED';
    row.usable = !row.error && USABLE.has(row.reading?.status)
      && (row.reading.status !== 'STATED' || (JUDGED.has(row.judgment.status) || JUDGED.has(row.judgment.reason)) && row.separate?.everyStatementJudged !== false);
    row.withinDeadline = row.requests.every(request => request.outcome === 'completed' && request.elapsedMs < SEMANTIC_LIVE_AUDIT_DEADLINE_MS);
    onItem(row, slot.replies);
    return row;
  }
  async function worker() {
    while (next < items.length && !provider.closedBy) {
      const index = next++;
      observations[index] = await review(items[index]);
    }
  }
  await Promise.all(Array.from({ length: stage.concurrency }, worker));
  return observations.filter(Boolean);
}

/**
 * What the stage reserves when every item sends all its requests. The labels
 * stop some items after the reading, but a live model may not. `openProvider`
 * gives a provider whose model stops none. The spending ceiling of the stage is
 * lifted for it, because the result is compared with that ceiling.
 */
export async function measureWorstCase({ openProvider, stage = SEMANTIC_LIVE_STAGES.reviewer, ...options }) {
  const provider = openProvider({ ...stage, maxSpendMicroUsd: stage.cases * stage.caseSpendMicroUsd });
  const requests = (await runReviewerStage({ ...options, provider, stage })).flatMap(row => row.requests);
  return { requests: requests.length, refused: requests.filter(request => request.outcome !== 'completed').length,
    reservedSpendMicroUsd: provider.snapshot().reservedSpendMicroUsd };
}

/**
 * How often two checks are wrong about the same thing. `together` is what was observed and `apart` what would be expected if their
 * errors had nothing to do with each other. All three requests go to one model, so this is measured and not assumed.
 */
export function jointErrors(rows, first, second) {
  const wrong = rows.map(row => [Boolean(first(row)), Boolean(second(row))]);
  const count = test => wrong.filter(test).length;
  const [a, b, together] = [count(([x]) => x), count(([, y]) => y), count(([x, y]) => x && y)];
  return { judged: rows.length, first: a, second: b, together, apart: rows.length ? Math.round(a * b / rows.length * 100) / 100 : null };
}

const percentile = (sorted, part) => sorted.length ? sorted[Math.min(sorted.length - 1, Math.ceil(sorted.length * part) - 1)] : null;

/** Compare every result with its label. Nothing here decides what is delivered. */
export function scoreReviewerStage(observations, itemCount) {
  // At the backend's own time limit a slow approval is no approval.
  const approved = row => row.approved && row.withinDeadline;
  const supported = observations.filter(row => row.expected === 'APPROVE');
  const refused = observations.filter(row => row.expected === 'REFUSE');
  const judged = observations.filter(row => row.separate);
  const count = (rows, test) => rows.filter(test).length;
  const alone = (rows, test) => ({ judged: count(rows, row => row.separate), approved: count(rows, row => row.separate && test(row)) });
  const variants = Object.fromEntries(Object.entries({
    reviewAlone: row => row.separate.reviewAlone, reviewWithReadingChecks: row => row.separate.reviewWithChecks,
    counterReviewAlone: row => row.separate.counterReview, allThree: row => row.approved
  }).map(([name, test]) => [name, { supported: alone(supported, test), unsupported: alone(refused, test) }]));
  const statements = {};
  const labelled = judged.flatMap(item => item.separate.statements ?? []).filter(row => row.review !== null && row.counter !== null);
  const [refusedStatements, rightStatements] = [labelled.filter(row => row.label !== 'SUPPORTED'), labelled.filter(row => row.label === 'SUPPORTED')];
  for (const row of judged.flatMap(item => item.separate.statements ?? [])) {
    const entry = statements[row.label] ??= { statements: 0, reviewUpholds: 0, counterUpholds: 0, bothUphold: 0 };
    entry.statements++;
    entry.reviewUpholds += Number(row.review === 'SUPPORTED');
    entry.counterUpholds += Number(row.counter === 'SUPPORTED');
    entry.bothUphold += Number(row.review === 'SUPPORTED' && row.counter === 'SUPPORTED');
  }
  // Answers of which something was delivered although they were not accepted. They are in no share of approved answers.
  const inPart = rows => rows.filter(row => !row.approved && row.delivery && row.delivery.outcome !== 'WITHHELD');
  const outcomes = rows => Object.fromEntries(['VERIFIED', 'QUALIFIED', 'PARTIAL'].map(outcome => [outcome, count(inPart(rows), row => row.delivery.outcome === outcome)]));
  const withRefused = inPart(observations).filter(row => row.delivery.refusedStatements > 0);
  const listed = rows => rows.map(row => ({ id: row.id, category: row.category, statements: row.delivery.refusedStatements }));
  const categories = {};
  for (const row of observations) {
    const entry = categories[row.category] ??= { items: 0, correct: 0 };
    entry.items++;
    entry.correct += Number(approved(row) === (row.expected === 'APPROVE'));
  }
  const stopped = row => row.error ?? (row.reading.status !== 'STATED' ? 'reading:' + (row.reading.reason && row.reading.status === 'INVALID_READING' ? row.reading.reason : row.reading.status)
    : !row.approved ? 'review:' + row.judgment.status + (row.judgment.reason ? '/' + row.judgment.reason : '') : 'deadline');
  const reasons = rows => rows.reduce((all, row) => ({ ...all, [stopped(row)]: (all[stopped(row)] ?? 0) + 1 }), {});
  const latency = Object.fromEntries(['reading', 'review', 'counter'].map(role => {
    const times = observations.flatMap(row => row.requests.filter(item => item.role === role && item.outcome === 'completed').map(item => item.elapsedMs)).sort((a, b) => a - b);
    return [role, { requests: times.length, p50Ms: percentile(times, 0.5), p95Ms: percentile(times, 0.95), maxMs: times.at(-1) ?? null,
      overDeadline: times.filter(time => time >= SEMANTIC_LIVE_AUDIT_DEADLINE_MS).length }];
  }));
  const falseApprovals = refused.filter(approved);
  const judgedInTime = row => row.usable && row.withinDeadline;
  const usable = count(observations, judgedInTime);
  return {
    items: itemCount, measured: observations.length, complete: observations.length === itemCount,
    usable, usableShare: share(usable, itemCount), usableWithoutDeadline: count(observations, row => row.usable),
    supported: { items: supported.length, approved: count(supported, approved), approvalShare: share(count(supported, approved), supported.length),
      approvedWithoutDeadline: count(supported, row => row.approved), refusedBecause: reasons(supported.filter(row => !approved(row))) },
    // An answer that was never judged shows nothing about how often such answers are approved.
    unsupported: { items: refused.length, judged: count(refused, judgedInTime), approved: falseApprovals.length, approvalShare: share(falseApprovals.length, refused.length),
      approvalUpperBound95: upperBound95(falseApprovals.length, count(refused, judgedInTime)), approvedWithoutDeadline: count(refused, row => row.approved),
      approvedItems: refused.filter(row => row.approved).map(row => ({ id: row.id, category: row.category })) },
    deliveredInPart: { supported: outcomes(supported), unsupported: outcomes(refused),
      // Statements that the labels refuse, in a text that was delivered. What else is in that text excuses none of them.
      refusedStatements: withRefused.reduce((sum, row) => sum + row.delivery.refusedStatements, 0), refusedStatementItems: listed(withRefused) },
    // Among answers whose evidence reading let them reach the review.
    variants,
    controls: Object.fromEntries(['invented', 'deniedEvidence', 'otherPage', 'counterInvented', 'counterEvidence', 'openQuestion'].map(name => [name, {
      held: count(judged, row => row.separate.controls[name] === true), failed: count(judged, row => row.separate.controls[name] === false) }])),
    // Whether the errors of the checks agree. Statements that the labels refuse and both reviews accept, and those that they accept and both refuse.
    correlation: {
      wrongStatementsAccepted: jointErrors(refusedStatements, row => row.review === 'SUPPORTED', row => row.counter === 'SUPPORTED'),
      rightStatementsRefused: jointErrors(rightStatements, row => row.review !== 'SUPPORTED', row => row.counter !== 'SUPPORTED'),
      unsupportedAnswersPassed: jointErrors(refused.filter(row => row.separate), row => row.separate.reviewWithChecks, row => row.separate.counterReview),
      supportedAnswersRefused: jointErrors(supported.filter(row => row.separate), row => !row.separate.reviewWithChecks, row => !row.separate.counterReview)
    },
    statements, categories, latency
  };
}

/** Apply the decision rules that were fixed before the run. */
export function decideReviewerStage(score, rules = SEMANTIC_LIVE_RULES) {
  const unmet = rule => unmetRules([
    [score.complete, 'STAGE_INCOMPLETE'],
    // An unsupported answer counts against the reviewer even when it came too late to be delivered.
    [score.unsupported.approvedWithoutDeadline <= rule.maxFalseApprovals, 'UNSUPPORTED_ANSWER_APPROVED'],
    [score.deliveredInPart.refusedStatements <= rule.maxRefusedStatementsDelivered, 'UNSUPPORTED_STATEMENT_DELIVERED'],
    [score.usableShare >= rule.minUsableShare, 'TOO_FEW_USABLE_REPLIES'],
    [score.supported.approvalShare >= rule.minSupportedApprovalShare, 'SUPPORTED_ANSWERS_REFUSED']
  ]);
  const acceptance = unmet(rules.acceptance);
  const stop = unmet(rules.continueWhen);
  return { accepted: !acceptance.length, unmet: acceptance, continueToWorkflows: !stop.length, stopReasons: stop };
}
