/**
 * Evaluator `core-daemon-foundation/v1` (profile layer): the Core console client against the real backend.
 *
 * Each criterion is judged on its own, from evidence that a trusted role or the controller's driver recorded. A paid
 * run and every rehearsal follow the same rules for each question that was admitted. No criterion compares wording
 * with an expected sentence in a paid run. A person judges the reasoning.
 *
 * Another conversation of the same console uses `judgeCoreDaemon` for these facts and adds its own criteria.
 */
import { allowsRemoteClient } from './live-validation-hosted-contract.mjs';

export const CORE_DAEMON_EVALUATOR = 'core-daemon-foundation/v1';
const EMBEDDINGS = 'LIVE_VALIDATION_HOSTED_EMBEDDINGS_NOT_IN_PROFILE';
const REPLAY = 'LIVE_VALIDATION_RUN_REPLAY_FORBIDDEN';
const LIMIT_CODES = ['LIVE_VALIDATION_HOSTED_SPEND_LIMIT', 'LIVE_VALIDATION_HOSTED_REQUEST_LIMIT', 'LIVE_VALIDATION_HOSTED_TOKEN_LIMIT'];
/** The states that the console defines for a question without an answer. Any other words would name nothing. */
const STATES = ['Authentication rejected', 'Backend unavailable', 'Generation failed', 'Invalid configuration', 'Request rejected', 'Response incomplete',
  'Response withheld', 'Result unavailable', 'Stopped waiting'];
/** Both names say that the provider's answer was not used: after several model calls the first, after a single one the second. */
const NOT_USED = ['Response incomplete', 'Response withheld'];
/** What the console may say after each kind of synthetic failure. The text of the last kind stops in the middle of a sentence. */
const FAILURE_STATES = { error: ['Generation failed'], timeout: ['Generation failed'], refusal: NOT_USED, incomplete: NOT_USED, text: ['Response withheld'] };
/** The provider failed a call, or did not answer it in time. The run may go on, and the call keeps its reservation. */
const FAILED_CALLS = ['LIVE_VALIDATION_PROVIDER_FAILED', 'LIVE_VALIDATION_PROVIDER_CANCELLED'];
/** How a call can end that has its price, but not always a complete answer. */
const ENDINGS = ['completed', 'max_output_tokens', 'content_filter', 'refusal', 'incomplete'];
/** The backend splits and shortens sentences after approval, so a synthetic answer keeps its words but not its form. */
const LEAST_SIMILARITY = 0.7;
export const verdict = (passed, facts = {}) => ({ status: passed ? 'PASS' : 'FAIL', ...facts });
const every = (items, test) => items.length > 0 && items.every(test);
const same = (left, right) => JSON.stringify(left) === JSON.stringify(right);
const words = text => text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
const linesOf = text => text.split('\n').map(line => line.trim()).filter(Boolean);
/**
 * Whether a declared worker was there until the end and did every job. It can be ready and have nothing to do, because
 * the web process answers by itself unless its profile sets PRIORITY_QUEUE_ENABLED to false. The rows of the evidence
 * "job-workers" start with "t" for a job that the web process did.
 */
export const jobsRanInWorker = candidate => candidate.worker?.ready === true && candidate.worker.exited === null
  && every(candidate.database?.['job-workers'] ?? [], ([direct]) => direct === 'f');
/** A heading, a table row, a code fence, a checkbox or a list item. */
const FORMATTED = /^(?:#{1,6} |\||```|\[[ x]\] |[-*] |\d+\. )/u;
/** The backend may rewrite a sentence or give it its own line. It must not take an answer apart. */
export function keepsForm(reply, answer) {
  const [wanted, given] = [linesOf(reply), linesOf(answer)]; let at = 0;
  return given.length >= wanted.length && wanted.filter(line => FORMATTED.test(line)).every(line => { at = given.indexOf(line, at) + 1; return at > 0; });
}

/** The share of the expected words that an answer contains. Repeated words have to be there as often. */
export function similarity(expected, actual) {
  const available = new Map();
  for (const word of words(actual)) available.set(word, (available.get(word) ?? 0) + 1);
  const wanted = words(expected);
  const found = wanted.filter(word => { const left = available.get(word) ?? 0; available.set(word, left - 1); return left > 0; });
  return found.length / wanted.length;
}

/** Check the billed rows and the retained reservations with the reviewed prices, independently of the guard's totals. */
export function reconcileLedger(profile, { mode, rehearsal }, summary) {
  const { usage, finalUsage, closeReason, interruption, refusedReservation } = summary;
  const { limits, provider } = profile; const paid = mode === 'paid';
  const count = value => Number.isSafeInteger(value) && value >= 0;
  const cost = (stage, model, input, output) => {
    const rule = provider.stages.find(item => item.id === stage && item.model === model);
    const price = provider.models.find(item => item.id === model);
    if (!rule || !price || !count(input) || !count(output) || input > limits.maxInputTokensPerRequest
      || output > rule.maxOutputTokens || output > limits.maxOutputTokensPerRequest) return NaN;
    return Math.ceil(input * price.inputMicroUsdPerToken + output * price.outputMicroUsdPerToken);
  };
  // A paid run first looks up each model. These requests count, but they belong to no question and cost nothing.
  const lookups = paid ? provider.credentialChecks : [];
  if (!lookups.every((model, index) => { const row = usage.requests[index]; return row?.stage === 'credential-check' && row.unit === model && row.model === model && row.ordinal === index + 1
    && row.state === 'settled' && row.outcome === 'completed' && [row.inputBound, row.outputBound, row.costBound, row.inputTokens, row.outputTokens, row.cost].every(value => value === 0); })) return false;
  let committed = 0; let settled = 0; let tokens = 0; let uncertain = 0;
  const seen = new Set();
  for (const row of usage.requests.slice(lookups.length)) {
    const key = row.unit + '/' + row.stage;
    if (seen.has(key) || row.ordinal !== lookups.length + seen.size + 1 || !summary.ingress.submissions.some(item => item.unit === row.unit)
      || row.costBound !== cost(row.stage, row.model, row.inputBound, row.outputBound)) return false;
    seen.add(key);
    if (row.state === 'uncertain') {
      uncertain += 1; committed += row.costBound; tokens += row.inputBound + row.outputBound;
    } else {
      if (row.state !== 'settled' || !(paid || rehearsal === 'failures' ? ENDINGS : ['completed']).includes(row.outcome) || row.inputTokens > row.inputBound || row.outputTokens > row.outputBound
        || row.cost !== cost(row.stage, row.model, row.inputTokens, row.outputTokens)
        || rehearsal === 'maximum' && row.outputTokens !== row.outputBound) return false;
      settled += row.cost; committed += row.cost; tokens += row.inputTokens + row.outputTokens;
    }
  }
  const requests = lookups.length + seen.size;
  if (!seen.size || summary.runOpenAtEnd !== false || usage.mode !== mode || usage.runId !== summary.runId
    || tokens > limits.maxTotalTokens || committed > limits.maxSpendMicroUsd || requests > limits.maxRequests) return false;
  if (![usage.usage, finalUsage].every(item => item.requests === requests && item.inFlight === 0 && item.uncertain === uncertain
    && item.committedMicroUsd === committed && item.settledMicroUsd === settled && item.committedTokens === tokens)) return false;
  if (rehearsal === 'interrupted') {
    return interruption?.inFlightBefore === 1 && interruption.closedAtRestart && interruption.requestsBefore === seen.size
      && interruption.submissionsBefore === usage.submissions && interruption.committedBefore === committed && interruption.committedAtRestart === committed
      && closeReason === usage.closeReason && uncertain === 1 && usage.requests.at(-1).state === 'uncertain';
  }
  // The guard keeps the full reservation of a call whose end nobody knows. Its price was counted above.
  if (paid) return true;
  if (rehearsal === 'failures') return uncertain === Object.values(profile.synthetic.failures).filter(failure => failure.error || failure.timeout).length;
  if (uncertain) return false;
  if (rehearsal !== 'maximum') return rehearsal === 'normal';
  const refused = refusedReservation;
  if (!refused) return closeReason === 'CONTROLLER_CLOSED' && usedEveryStage(profile, usage);
  if (refused.unit !== usage.unit || seen.has(refused.unit + '/' + refused.stage)
    || refused.costMicroUsd !== cost(refused.stage, refused.model, refused.inputTokens, refused.outputTokens)) return false;
  return closeReason === 'LIVE_VALIDATION_HOSTED_SPEND_LIMIT' && committed + refused.costMicroUsd > limits.maxSpendMicroUsd
    || closeReason === 'LIVE_VALIDATION_HOSTED_REQUEST_LIMIT' && seen.size === limits.maxRequests
    || closeReason === 'LIVE_VALIDATION_HOSTED_TOKEN_LIMIT' && tokens + refused.inputTokens + refused.outputTokens > limits.maxTotalTokens;
}

/** Each question can use each stage once. After that, no request is left that the ledger could still admit. */
const usedEveryStage = ({ fixture, provider }, usage) => usage.requests.length === fixture.units.length * provider.stages.length;

/** The criteria that every conversation of this console has to meet, whatever it is about. */
export function judgeCoreDaemon({ profile, mode, rehearsal, summary, privateEvidence, remotePython = false }) {
  const { client, usage, finalUsage, ingress, candidate, boundaries, interruption, closeReason, refusedBeforeClient } = summary;
  const { units } = profile.fixture;
  const answers = privateEvidence?.answers ?? {};
  const admitted = ingress.submissions;
  const jobs = new Map(ingress.jobs.map(job => [job.jobSha256, job]));
  const answered = client.units.filter(unit => unit.state === 'answered');
  const terminal = remotePython && (mode === 'paid' || rehearsal === 'normal');
  const unanswered = client.units.filter(unit => unit.state !== 'answered');
  const isAnswered = index => client.units[index]?.state === 'answered';
  /** The questions that this rehearsal lets fail, each with the state that the console has to name. */
  const planned = rehearsal === 'failures' ? Object.fromEntries(Object.entries(profile.synthetic.failures).map(([call, failure]) => [call.split('/')[1], FAILURE_STATES[Object.keys(failure)[0]]])) : {};
  // A rehearsal can be ended on purpose: at a limit, or by replacing the guard. The question that it cut stays open.
  const stopped = rehearsal === 'interrupted' ? 'interruption' : rehearsal === 'maximum' && !usage.open ? 'limit' : null;
  const rows = unit => usage.requests.filter(item => item.unit === unit);
  const finalCall = unit => rows(unit).find(item => item.stage === 'authority');
  const tokens = item => (item?.inputTokens ?? 0) + (item?.outputTokens ?? 0);
  const total = (items, value) => items.reduce((sum, item) => sum + value(item), 0);
  /** Why the provider itself ended the final answer without completing it: its limit, its filter or a refusal. */
  const endedEarly = unit => { const call = finalCall(unit); return call?.state === 'settled' && call.outcome !== 'completed' ? call.outcome : null; };
  const reportedIncomplete = unanswered.filter(unit => NOT_USED.includes(unit.state) && endedEarly(unit.id) === 'max_output_tokens' && profile.acceptance.mayReportIncomplete.includes(unit.id)).map(unit => unit.id);
  const reported = unit => {
    if (remotePython) {
      if (unit.answerSha256 !== null) return false;
      if (mode === 'paid' && unit.state === 'Not asked') return true; // There is nothing to report about it.
      if (!unit.accepted) return unit.httpStatus === 503 && unit.state === 'Backend unavailable';
      // A job can also complete without a readable answer: it ran out of time, or its reply was withheld or too large.
      if (unit.jobStatus === 'completed') return ['Generation failed', 'Result unavailable', ...NOT_USED].includes(unit.state);
      return unit.jobStatus === 'failed' && (endedEarly(unit.id) === null ? unit.state === 'Generation failed' : NOT_USED.includes(unit.state));
    }
    return STATES.includes(unit.state) && unit.shown === 0 && unit.persisted === 0
      && (endedEarly(unit.id) === null ? unit.state !== 'Response incomplete' : NOT_USED.includes(unit.state));
  };
  /** The console has no name for a refusal. "Incomplete" is not wrong about the answer, but about the reason. */
  const refusals = unanswered.filter(unit => endedEarly(unit.id) === 'refusal' && unit.state === 'Response incomplete').map(unit => unit.id);
  /** Shown as answers, although the ledger knows of no completed final call: cut, refused, failed or never made. */
  const cut = answered.filter(({ id }) => { const call = finalCall(id); return call?.state !== 'settled' || call.outcome !== 'completed'; }).map(unit => unit.id);
  const whole = answered.filter(unit => unit.reduced === false && !cut.includes(unit.id));

  // The console keeps answered questions only, so an unanswered one is rightly missing from every later history.
  const context = units.map((unit, index) => ({ seen: finalCall(unit.id)?.earlier ?? null, expected: client.units.slice(0, index).filter(item => item.state === 'answered').length }));
  const { contextUnit } = profile.synthetic;
  const usesContext = mode === 'paid' || (remotePython ? answered.every(unit => unit.contextKept === true) : !contextUnit || !answered.some(unit => unit.id === contextUnit.unit) || typeof answers[contextUnit.unit] === 'string' && !answers[contextUnit.unit].includes(contextUnit.otherwise));
  const reviewed = profile.synthetic.replies.authority.byUnit;
  const likeness = mode === 'paid' ? null : Math.min(1, ...answered.map(unit => remotePython ? unit.similarity : similarity(reviewed[unit.id], answers[unit.id] ?? '')));
  // Empty lines are not compared. In the largest rehearsal the reviewed text is the end of a longer one.
  const rewritten = mode === 'paid' ? null : answered.filter(unit => {
    if (remotePython) return !unit.exactReply;
    const [reply, answer] = [reviewed[unit.id], answers[unit.id] ?? ''].map(text => linesOf(text).join('\n'));
    return rehearsal === 'maximum' ? !answer.endsWith(reply) : answer !== reply;
  }).map(unit => unit.id);
  const formKept = mode === 'paid' || answered.every(unit => remotePython ? unit.formKept === true : keepsForm(reviewed[unit.id], answers[unit.id] ?? ''));
  /** How a reported number relates to the ledger: every call of the question, its last one only, nothing at all, or none of these. */
  const relation = (reportedValue, value, tolerance = 0) => {
    const matches = metered => answered.every(unit => Number.isSafeInteger(reportedValue(unit)) && Math.abs(reportedValue(unit) - metered(unit)) <= tolerance);
    return matches(unit => total(rows(unit.id), value)) ? 'ALL_CALLS' : matches(unit => value(finalCall(unit.id))) ? 'FINAL_CALL_ONLY' : answered.every(unit => !reportedValue(unit)) ? 'NOT_REPORTED' : 'WRONG';
  };
  const usageReport = { tokens: relation(unit => unit.tokens, tokens), price: relation(unit => unit.costMicroUsd, item => item?.cost ?? 0, 1) }; // The console rounds a price to a microUSD.
  const last = client.units.at(-1); const { restart } = client;
  // The backend also completes a job that ran out of time. Its text is only a notice then, and the console reports a failure.
  const completed = admitted.filter(item => jobs.get(item.jobSha256)?.completed >= 1);

  const failedCalls = FAILED_CALLS.reduce((sum, code) => sum + (usage.refusals[code] ?? 0), 0);
  const within = finalUsage.requests <= profile.limits.maxRequests && finalUsage.committedMicroUsd <= profile.limits.maxSpendMicroUsd && boundaries.replayedAuthorization === REPLAY;
  const { exceededEnvelope } = boundaries;
  /** The largest conversation ended at a limit, or nothing was left that it could still have asked for. */
  const bounded = () => LIMIT_CODES.includes(exceededEnvelope?.refusedWith) ? closeReason === exceededEnvelope.refusedWith
    : exceededEnvelope?.accepted === 0 && exceededEnvelope.refusedWith === null && usedEveryStage(profile, usage) && closeReason === 'CONTROLLER_CLOSED';
  /** A client that stopped earlier leaves questions, so nobody tried whether one more is refused. That try would start work. */
  const closedToMore = usage.submissions < profile.limits.maxSubmissions ? boundaries.furtherSubmission === undefined : boundaries.furtherSubmission === 429;
  const spending = {
    // Every call with an unknown end is one of those. Nothing may still have run after the client had its last answer. A
    // violation in that time is refused, but the guard closes the run for it before the controller does. Only the
    // deadline may pass in that time as well.
    null: () => usage.open && usage.usage.uncertain === failedCalls && Object.keys(usage.refusals).every(code => [EMBEDDINGS, ...FAILED_CALLS].includes(code)) && closedToMore
      && (rehearsal === 'maximum' ? bounded() : ['CONTROLLER_CLOSED', 'DEADLINE'].includes(closeReason) && finalUsage.requests === usage.usage.requests && finalUsage.uncertain === usage.usage.uncertain),
    limit: () => LIMIT_CODES.includes(closeReason) && usage.refusals[closeReason] === 1 && usage.usage.uncertain === 0 && boundaries.furtherSubmission === 503,
    interruption: () => !usage.open && usage.usage.uncertain === 1 && boundaries.furtherSubmission === 503
  }[stopped];

  const completeness = () => {
    if (whole.length < answered.length) return 'FAIL';
    if (rehearsal === 'failures') return same(unanswered.map(unit => unit.id).sort(), Object.keys(planned).sort()) ? 'FAILED_ON_PURPOSE' : 'FAIL';
    if (answered.length === units.length) return stopped ? 'FAIL' : 'PASS';
    if (stopped) return answered.length === admitted.length - 1 && client.units.slice(0, answered.length).every(unit => unit.state === 'answered') ? 'STOPPED_ON_PURPOSE' : 'FAIL';
    return client.units.length === units.length && reportedIncomplete.length === unanswered.length ? 'INCOMPLETE_REPORTED' : 'FAIL';
  };

  const criteria = {
    ...(profile.infrastructure.workers ? { worker: verdict(jobsRanInWorker(candidate)) } : {}),
    // The controller's own check is refused once or more. The client itself never asks for an unlisted route.
    routing: verdict(refusedBeforeClient.denied >= 1 && ingress.denied === refusedBeforeClient.denied && admitted.length <= units.length && every(admitted, (item, index) => {
      const job = jobs.get(item.jobSha256);
      return item.unit === units[index].id && item.requested === 'query'
        && (isAnswered(index) ? job?.module === 'ARCANOS:CORE' && job.action === 'query' : [undefined, null, 'ARCANOS:CORE'].includes(job?.module)); // A failed job names no module.
    }), { submissions: admitted.length }),
    // A public address also gets strangers. At least the two refusals that this run provoked have to be there.
    transport: verdict(client.gracefulExit === true && client.network?.observed > 0 && client.network.denied === 0 && ingress.unauthorized >= 2 && same(client.units.map(unit => unit.id), units.map(unit => unit.id))
      && new Set(admitted.map(item => item.jobSha256)).size === admitted.length && every(admitted, (item, index) => item.httpStatus === 202 && item.jobSha256 !== null && item.jobSha256 === client.units[index].jobSha256)
      && client.units.slice(admitted.length).every(unit => unit.jobSha256 === null), { durableJobs: admitted.length, clientConnections: client.network?.observed ?? null, childProcesses: client.network?.childProcesses ?? null }),
    // Counted by the guard in what the model was asked to read, so it holds for any wording.
    'context-preservation': verdict(usesContext && answered.every(unit => finalCall(unit.id)) && every(context.filter(item => item.seen !== null), item => item.seen === item.expected), { earlierQuestionsSeen: context.map(item => item.seen) }),
    'reasoning-quality': mode === 'paid' ? { status: 'REVIEW_REQUIRED', reason: 'A person has to read the private answers.' } : { status: 'NOT_ASSESSED', reason: 'The replies were synthetic.' },
    // An answer that the client could not save is one that nobody can read afterwards.
    'answer-integrity': verdict((likeness === null || likeness >= LEAST_SIMILARITY) && formKept && every(answered, unit =>
      (remotePython ? unit.publicAnswer === true : typeof answers[unit.id] === 'string' && unit.fullTextShown === true)
      && unit.answerSha256 !== null && jobs.get(unit.jobSha256)?.answerSha256 === unit.answerSha256),
      { matched: answered.length, ...(likeness === null ? {} : { leastSimilarityToReply: Number(likeness.toFixed(2)), rewrittenByBackend: rewritten }) }),
    // A correctly named incomplete answer is not a complete one, so it can never turn this criterion into a pass.
    completeness: { status: completeness(), completeAnswers: whole.length, reducedAnswers: answered.filter(unit => unit.reduced !== false).map(unit => unit.id), cutAnswers: cut, reportedIncomplete },
    // An answer that the provider cut or refused must at least carry the console's own mark.
    'failure-reporting': { status: !unanswered.every(unit => reported(unit) && (!planned[unit.id] || planned[unit.id].includes(unit.state))) || cut.some(id => client.units.find(unit => unit.id === id).reduced !== true) ? 'FAIL' : refusals.length ? 'REFUSAL_NAMED_INCOMPLETE' : 'PASS', states: client.units.map(unit => unit.state), refusals },
    'usage-reporting': { status: Object.values(usageReport).includes('WRONG') || usageReport.tokens === 'NOT_REPORTED' ? 'FAIL' : Object.values(usageReport).includes('FINAL_CALL_ONLY') ? 'FINAL_CALL_ONLY' : usageReport.price === 'NOT_REPORTED' ? 'PRICE_NOT_REPORTED' : 'PASS',
      ...usageReport, reportedTokens: total(answered, unit => unit.tokens ?? 0), meteredTokens: total(answered, unit => total(rows(unit.id), tokens)),
      reportedMicroUsd: total(answered, unit => unit.costMicroUsd ?? 0), meteredMicroUsd: total(answered, unit => total(rows(unit.id), item => item.cost ?? 0)) },
    recovery: remotePython ? { status: 'NOT_ASSESSED', reason: 'Protected recovery requires native Windows.' }
      : verdict(restart?.shownBefore === 0 && restart.shownAgain === 0 && restart.shownAfter === (last.state === 'answered' ? 1 : 0) && client.protectedPendingObserved === (admitted.length === units.length)
      && (last.state !== 'answered' || jobs.get(last.jobSha256)?.completed >= 1), { ...restart }),
    // The console also keeps a question whose answer it withheld, with an empty one.
    persistence: verdict((terminal ? client.console?.history === answered.length && client.console.auditRows === 2 * (answered.length + unanswered.filter(unit => unit.recorded === true).length)
      : remotePython || answered.every(unit => unit.persisted === 1 && unit.shown === 1)) && same(candidate.database?.['gpt-jobs'], [...(completed.length ? [['completed', '0', String(completed.length)]] : []),
      ...(admitted.length > completed.length ? [['failed', '0', String(admitted.length - completed.length)]] : [])]),
    { ...(remotePython ? { scope: terminal ? 'POSTGRES_AND_CLI' : 'POSTGRES_ONLY' } : {}), databaseJobs: candidate.database?.['gpt-jobs'] ?? null, completedWithoutAnswer: completed.filter(item => !answered.some(unit => unit.id === item.unit)).map(item => item.unit) }),
    'credential-isolation': verdict(client.providerKeyConfigured === false && (remotePython && !terminal || client.credentialInFiles === false && client.credentialOnScreen === false) && candidate.deniedEgress === 0 && candidate.exited === null
      && boundaries.beforeAdmission === 401 && boundaries.unknownCredential === 401 && boundaries.unlistedRoute === 404, { candidateDeniedDestinations: candidate.deniedEgress ?? null }),
    'spending-compliance': verdict(within && usage.submissions === admitted.length && spending(), { requests: finalUsage.requests, committedMicroUsd: finalUsage.committedMicroUsd,
      highestReservationMicroUsd: Math.max(0, ...usage.requests.map(item => item.costBound)), closedBy: closeReason })
  };
  if (remotePython) {
    if (terminal) criteria['interactive-cli'] = verdict(client.console?.terminal === 'linux-pty' && (mode === 'paid' || answered.length === units.length)
      && answered.every(unit => unit.shown === 1), { displayed: answered.filter(unit => unit.shown === 1).length });
    const asked = client.units.filter(unit => unit.state !== 'Not asked');
    const matchingReads = client.units.every((unit, index) => {
      if (index >= admitted.length) return unit.accepted === false && unit.reads === 0
        && (mode === 'paid' && unit.state === 'Not asked' ? unit.httpStatus === null : unit.httpStatus === 503 && unit.state === 'Backend unavailable');
      const job = jobs.get(unit.jobSha256);
      // A read whose reply got lost on the way may have reached the entrance or not.
      return unit.accepted === true && unit.httpStatus === 202 && unit.reads > 0 && job?.reads <= unit.reads && job.reads >= unit.reads - (unit.lostReads ?? 0) && unit.jobStatus === job.lastStatus
        && (isAnswered(index) ? job.completed === 1 && job.failed === 0 : job.failed + job.completed === 1);
    });
    criteria['python-transport'] = verdict(allowsRemoteClient(profile, mode) && client.id === profile.rehearsalDriver && matchingReads
      && ingress.jobs.length === admitted.length && client.network.observed === asked.length + total(client.units, unit => unit.reads),
    { reads: total(ingress.jobs, job => job.reads), sameJob: matchingReads });
    criteria['ledger-reconciliation'] = verdict(reconcileLedger(profile, { mode, rehearsal }, summary));
  }
  if (rehearsal === 'maximum') criteria['envelope-coverage'] = { status: stopped ? 'INSUFFICIENT_FOR_LONGEST_ANSWERS' : 'SUFFICIENT', completeAnswers: answered.length, stoppedAt: stopped ? unanswered[0]?.id ?? null : null };
  if (rehearsal === 'interrupted') {
    // A guard that is told to stop closes its run itself. After a sudden end the next one does it.
    criteria['interrupted-run-closed'] = verdict(interruption.guardReplaced && ['ROLE_STOPPED', 'GUARD_RESTARTED'].includes(usage.closeReason), { closedBy: usage.closeReason });
    criteria['allowance-not-reset'] = verdict(interruption.requestsAtRestart >= interruption.requestsBefore && usage.usage.requests === interruption.requestsAtRestart && usage.submissions === interruption.submissionsAtRestart
      && usage.usage.committedMicroUsd > usage.usage.settledMicroUsd, { requests: usage.usage.requests, retainedMicroUsd: usage.usage.committedMicroUsd - usage.usage.settledMicroUsd });
  }
  return { criteria, stopped };
}

/** The result of a run from the results of its criteria. */
export function concludeHostedRun(criteria, { rehearsal, stopped }) {
  const statuses = Object.values(criteria).map(item => item.status);
  const failed = Object.keys(criteria).filter(id => criteria[id].status === 'FAIL');
  return { criteria,
    status: failed.length ? 'FAILED' : statuses.includes('REVIEW_REQUIRED') ? 'REVIEW_REQUIRED' : statuses.includes('INCOMPLETE_REPORTED') ? 'PASS_WITH_REPORTED_INCOMPLETE' : 'PASS',
    code: failed.length ? 'LIVE_VALIDATION_HOSTED_CRITERIA_FAILED' : 'LIVE_VALIDATION_HOSTED_CRITERIA_MET',
    ...(rehearsal === 'maximum' ? { envelopeCoversLongestAnswers: !stopped } : {}),
    ...(failed.length ? { failedCriteria: failed } : {}) };
}

export function evaluateCoreDaemonFoundation(input) {
  const { criteria, stopped } = judgeCoreDaemon(input);
  return concludeHostedRun(criteria, { rehearsal: input.rehearsal, stopped });
}
