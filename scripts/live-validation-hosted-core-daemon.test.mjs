import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { evaluateCoreDaemonFoundation } from './live-validation-hosted-core-daemon.mjs';
import { createNativeWindowsDaemonDriver, projectHostedDaemonReceipt, removeConsoleSettings } from './live-validation-hosted-daemon-driver.mjs';
import { HOSTED_PROFILES } from './live-validation-hosted-profiles.mjs';
import { scratch } from './live-validation-hosted-testkit.mjs';
import { sha256 } from './live-validation-hosted-wire.mjs';

const profile = HOSTED_PROFILES.get('core-daemon-foundation');
const ids = profile.fixture.units.map(unit => unit.id);
const replies = profile.synthetic.replies.authority.byUnit;
const EMBEDDINGS = 'LIVE_VALIDATION_HOSTED_EMBEDDINGS_NOT_IN_PROFILE';
const SPEND = 'LIVE_VALIDATION_HOSTED_SPEND_LIMIT';

/** The evidence of a run in which everything went right, in the shapes and with the order of numbers of a recorded rehearsal. */
function passing() {
  const jobs = ids.map(id => ({ jobSha256: sha256('job ' + id), reads: 3, completed: 1, failed: 0, lastStatus: 'completed', module: 'ARCANOS:CORE', action: 'query', answerSha256: sha256('answer ' + id) }));
  // The first two questions take the short way. The others need four calls each, of which only the last sees the conversation as it is.
  const requests = ids.flatMap((unit, index) => (index < 2 ? ['authority'] : ['intake', 'reasoning', 'clear', 'authority']).map(stage => ({ stage, unit, state: 'settled', outcome: 'completed', earlier: ['intake', 'authority'].includes(stage) ? index : 0,
    inputTokens: 1_000, outputTokens: 20, cost: 5_200, costBound: stage === 'authority' ? 66_000 : 30_000 })));
  const usage = { requests: requests.length, inFlight: 0, uncertain: 0, committedMicroUsd: requests.length * 5_200, settledMicroUsd: requests.length * 5_200, committedTokens: requests.length * 1_020 };
  return { closeReason: 'CONTROLLER_CLOSED', finalUsage: { ...usage }, refusedBeforeClient: { unauthorized: 2, denied: 1 },
    boundaries: { beforeAdmission: 401, unknownCredential: 401, unlistedRoute: 404, furtherSubmission: 429, replayedAuthorization: 'LIVE_VALIDATION_RUN_REPLAY_FORBIDDEN' },
    client: { completed: true, gracefulExit: true, protectedPendingObserved: true, credentialInFiles: false, credentialOnScreen: false, providerKeyConfigured: false, network: { observed: 14, denied: 0, childProcesses: 95 }, restart: { shownBefore: 0, shownAfter: 1, shownAgain: 0 },
      units: ids.map((id, index) => ({ id, state: 'answered', reduced: false, jobSha256: jobs[index].jobSha256, shown: 1, persisted: 1, fullTextShown: true, answerSha256: jobs[index].answerSha256, tokens: 1_020, costMicroUsd: 0 })) },
    usage: { open: true, closeReason: null, submissions: ids.length, usage, refusals: { [EMBEDDINGS]: 7 }, requests },
    ingress: { unauthorized: 2, denied: 1, jobs, submissions: jobs.map((job, index) => ({ ordinal: index + 1, unit: ids[index], requested: 'query', httpStatus: 202, jobSha256: job.jobSha256, module: null, action: null })) },
    candidate: { deniedEgress: 0, exited: null, database: { 'gpt-jobs': [['completed', '0', '7']] } } };
}
const answersOf = summary => Object.fromEntries(summary.client.units.map(unit => [unit.id, unit.state === 'answered' ? replies[unit.id] : null]));
const judge = (summary, { mode = 'rehearsal', rehearsal = 'normal', answers = {} } = {}) =>
  evaluateCoreDaemonFoundation({ profile, mode, rehearsal: mode === 'paid' ? null : rehearsal, summary, privateEvidence: { answers: { ...answersOf(summary), ...answers } } });
const failed = result => Object.keys(result.criteria).filter(id => result.criteria[id].status === 'FAIL');
const finalCall = (summary, id) => summary.usage.requests.find(item => item.stage === 'authority' && item.unit === id);
/** A question without an answer, as the backend, the entrance and the console report it. Later questions see one earlier question less. */
function unanswer(summary, id, { state, outcome, uncertain = false, completedJob = false }) {
  const at = ids.indexOf(id); const { usage } = summary;
  Object.assign(summary.client.units[at], { state, shown: 0, persisted: 0, fullTextShown: null, answerSha256: null, tokens: null, costMicroUsd: null });
  Object.assign(summary.ingress.jobs[at], completedJob ? {} : { completed: 0, failed: 1, lastStatus: 'failed', answerSha256: null });
  for (const item of usage.requests) if (['intake', 'authority'].includes(item.stage) && ids.indexOf(item.unit) > at) item.earlier -= 1;
  Object.assign(finalCall(summary, id), uncertain ? { state: 'uncertain', outcome, inputTokens: null, outputTokens: null, cost: null } : { outcome });
  if (uncertain) { usage.usage.uncertain += 1; summary.finalUsage.uncertain += 1; usage.refusals.LIVE_VALIDATION_PROVIDER_FAILED = (usage.refusals.LIVE_VALIDATION_PROVIDER_FAILED ?? 0) + 1; }
  const completed = summary.ingress.jobs.filter(job => job.completed).length; const { length } = summary.ingress.submissions;
  summary.candidate.database['gpt-jobs'] = [['completed', '0', String(completed)], ['failed', '0', String(length - completed)]].filter(row => row[2] !== '0');
  if (at === ids.length - 1) summary.client.restart.shownAfter = 0;
  return summary;
}
/** The run ended at this question. It was accepted and failed. The later ones never became jobs. */
function stopAt(summary, id, options) {
  const at = ids.indexOf(id); const { usage } = summary;
  unanswer(summary, id, { ...options, outcome: options.outcome ?? 'completed' });
  summary.ingress.submissions.length = summary.ingress.jobs.length = usage.submissions = at + 1;
  for (const unit of summary.client.units.slice(at + 1)) Object.assign(unit, { state: 'Backend unavailable', jobSha256: null, shown: 0, persisted: 0, fullTextShown: null, answerSha256: null, tokens: null, costMicroUsd: null });
  summary.client.protectedPendingObserved = false; summary.client.restart.shownAfter = 0;
  summary.candidate.database['gpt-jobs'] = [['completed', '0', String(at)], ['failed', '0', '1']]; summary.boundaries.furtherSubmission = 503; usage.open = false;
  return summary;
}

test('a complete rehearsal passes, and a paid run still waits for a person', () => {
  const rehearsal = judge(passing());
  assert.deepEqual([rehearsal.status, rehearsal.failedCriteria, rehearsal.criteria['reasoning-quality'].status, Object.keys(rehearsal.criteria).sort()], ['PASS', undefined, 'NOT_ASSESSED', [...profile.acceptance.criteria].sort()]);
  const paid = judge(passing(), { mode: 'paid', answers: Object.fromEntries(ids.map(id => [id, 'Other words than any reviewed reply.'])) });
  assert.deepEqual([paid.status, paid.criteria['reasoning-quality'].status, paid.criteria['answer-integrity']], ['REVIEW_REQUIRED', 'REVIEW_REQUIRED', { status: 'PASS', matched: 7 }], 'no answer is judged by its words');
});

test('each defect fails the criterion that it belongs to, and no other', () => {
  const cases = {
    'another module answered': ['routing', s => { s.ingress.jobs[2].module = 'ARCANOS:GAMING'; }],
    'the backend named no module': ['routing', s => { s.ingress.jobs[2].module = null; }],
    'another action answered': ['routing', s => { s.ingress.jobs[2].action = 'summarize'; }],
    'the client named no action': ['routing', s => { s.ingress.submissions[3].requested = null; }],
    'the questions came in another order': ['routing', s => { s.ingress.submissions[3].unit = 'tides'; }],
    'the client used an unlisted route': ['routing', s => { s.ingress.denied = 2; }],
    'the check of an unlisted route was never refused': ['routing', s => { s.refusedBeforeClient.denied = s.ingress.denied = 0; }],
    'the client asked another host': ['transport', s => { s.client.network.denied = 1; }],
    'the traffic was not observed': ['transport', s => { s.client.network.observed = 0; }],
    'the console did not end by itself': ['transport', s => { s.client.gracefulExit = false; }],
    'a direct reply instead of a job': ['transport', s => { s.ingress.submissions[0].httpStatus = 200; }],
    'the console named another job': ['transport', s => { s.client.units[0].jobSha256 = sha256('other'); s.ingress.jobs.push({ ...s.ingress.jobs[0], jobSha256: sha256('other') }); }],
    'an earlier question was lost': ['context-preservation', s => { finalCall(s, 'bakery-shorter').earlier = 2; }],
    'the shown answer is not the stored one': ['answer-integrity', s => { s.client.units[4].answerSha256 = sha256('other'); }],
    'part of an answer was not shown': ['answer-integrity', s => { s.client.units[5].fullTextShown = false; }],
    'an answer was marked as shortened': ['completeness', s => { s.client.units[5].reduced = true; }],
    'nobody looked for that mark': ['completeness', s => { s.client.units[5].reduced = null; }],
    'the console invented its usage': ['usage-reporting', s => { s.client.units[5].tokens = 7; }],
    'the console reported no usage': ['usage-reporting', s => { s.client.units[5].tokens = null; }],
    'the pending job was not protected': ['recovery', s => { s.client.protectedPendingObserved = false; }],
    'the answer appeared before the restart': ['recovery', s => { s.client.restart.shownBefore = 1; }],
    'the answer did not appear after it': ['recovery', s => { s.client.restart.shownAfter = 0; }],
    'the answer appeared again': ['recovery', s => { s.client.restart.shownAgain = 1; }],
    'an answer was stored twice': ['persistence', s => { s.client.units[6].persisted = 2; }],
    'an answer was shown twice': ['persistence', s => { s.client.units[1].shown = 2; }],
    'a job was retried': ['persistence', s => { s.candidate.database['gpt-jobs'] = [['completed', '0', '6'], ['completed', '1', '1']]; }],
    'an additional job exists': ['persistence', s => { s.candidate.database['gpt-jobs'] = [['completed', '0', '8']]; }],
    'the database was not readable': ['persistence', s => { s.candidate.database = { 'gpt-jobs': null }; }],
    'a provider key on the computer': ['credential-isolation', s => { s.client.providerKeyConfigured = true; }],
    'an unobserved provider key': ['credential-isolation', s => { s.client.providerKeyConfigured = null; }],
    'a credential in a file': ['credential-isolation', s => { s.client.credentialInFiles = true; }],
    'a credential on the screen': ['credential-isolation', s => { s.client.credentialOnScreen = true; }],
    'the backend tried another destination': ['credential-isolation', s => { s.candidate.deniedEgress = 1; }],
    'the backend stopped': ['credential-isolation', s => { s.candidate.exited = 1; }],
    'an open entrance before admission': ['credential-isolation', s => { s.boundaries.beforeAdmission = 200; }],
    'a stranger was admitted': ['credential-isolation', s => { s.boundaries.unknownCredential = 200; }],
    'a further question was accepted': ['spending-compliance', s => { s.boundaries.furtherSubmission = 200; }],
    'a call whose end nobody recorded': ['spending-compliance', s => { s.usage.usage.uncertain = s.finalUsage.uncertain = 1; }],
    'a call that still ran after the client had ended': ['spending-compliance', s => { s.finalUsage.uncertain = 1; }],
    'a call that started after the client had ended': ['spending-compliance', s => { s.finalUsage.requests += 1; }],
    'a violation after the client had ended': ['spending-compliance', s => { s.closeReason = 'LIVE_VALIDATION_REGENERATION_FORBIDDEN'; }],
    'an unexpected refusal': ['spending-compliance', s => { s.usage.refusals.LIVE_VALIDATION_RETRIES_FORBIDDEN = 1; }],
    'the authorization worked twice': ['spending-compliance', s => { s.boundaries.replayedAuthorization = null; }],
    'more requests than approved': ['spending-compliance', s => { s.finalUsage.requests = s.usage.usage.requests = 29; }],
    'more money than approved': ['spending-compliance', s => { s.finalUsage.committedMicroUsd = 500_001; }]
  };
  for (const [name, [criterion, change]] of Object.entries(cases)) {
    for (const mode of ['rehearsal', 'paid']) {
      const summary = passing(); change(summary); const result = judge(summary, { mode });
      assert.deepEqual([failed(result), result.status, result.failedCriteria], [[criterion], 'FAILED', [criterion]], `${name}, ${mode}`);
    }
  }
  assert.deepEqual(failed(judge(passing(), { answers: { 'bakery-shorter': profile.synthetic.contextUnit.otherwise } })), ['context-preservation', 'answer-integrity']);
  const slow = passing(); slow.closeReason = 'DEADLINE'; assert.deepEqual([failed(judge(slow)), failed(judge(slow, { mode: 'paid' }))], [[], []], 'the time ran out between the last answer and the end, and nothing else had happened');
  const unsaved = judge(passing(), { mode: 'paid', answers: { tides: undefined } }); assert.deepEqual([failed(unsaved), unsaved.status], [['answer-integrity'], 'FAILED'], 'nobody could read this answer');
});

test('a check that the controller had to repeat is no request of the client', () => {
  const summary = passing(); summary.refusedBeforeClient = { unauthorized: 4, denied: 3 }; Object.assign(summary.ingress, { unauthorized: 9, denied: 3 }); // Strangers find a public address too.
  assert.equal(judge(summary).status, 'PASS');
});

test('usage is right only if the console reports the tokens and the price of every call of a question', () => {
  const calls = index => index < 2 ? 1 : 4;
  const of = change => { const s = passing(); s.client.units.forEach((unit, index) => Object.assign(unit, change(calls(index)))); const { status, criteria: { 'usage-reporting': item } } = judge(s); return [status, item.status, item.tokens, item.price, item.reportedTokens, item.meteredTokens]; };
  assert.deepEqual(of(count => ({ tokens: 1_020 * count, costMicroUsd: 5_200 * count })), ['PASS', 'PASS', 'ALL_CALLS', 'ALL_CALLS', 22_440, 22_440]);
  assert.deepEqual(of(count => ({ tokens: 1_020 * count, costMicroUsd: 5_200 * count + 1 })).slice(0, 2), ['PASS', 'PASS'], 'a rounded price is right');
  // What the recorded console does: it knows the tokens of the last call only, and no price. That is visible, and no failure of its own.
  assert.deepEqual(of(() => ({})), ['PASS', 'FINAL_CALL_ONLY', 'FINAL_CALL_ONLY', 'NOT_REPORTED', 7_140, 22_440]);
  assert.deepEqual(of(count => ({ tokens: 1_020 * count })).slice(0, 4), ['PASS', 'PRICE_NOT_REPORTED', 'ALL_CALLS', 'NOT_REPORTED']);
  assert.deepEqual(of(() => ({ costMicroUsd: 5_200 })).slice(1, 4), ['FINAL_CALL_ONLY', 'FINAL_CALL_ONLY', 'FINAL_CALL_ONLY']);
  assert.deepEqual(of(count => ({ tokens: 1_020 * count, costMicroUsd: 99_000_000 })).slice(0, 4), ['FAILED', 'FAIL', 'ALL_CALLS', 'WRONG'], 'an invented price');
  assert.deepEqual(of(() => ({ tokens: null, costMicroUsd: null })).slice(0, 4), ['FAILED', 'FAIL', 'NOT_REPORTED', 'NOT_REPORTED']);
});

test('an answer that the backend changed is named, and one that lost its words fails', () => {
  const guide = replies['knife-guide'];
  const of = answer => { const { criteria, status } = judge(passing(), { answers: { 'knife-guide': answer } }); return [status, criteria['answer-integrity'].status, criteria['answer-integrity'].rewrittenByBackend]; };
  assert.deepEqual(of(guide), ['PASS', 'PASS', []]);
  assert.deepEqual(of(guide.replaceAll('\n\n', '\n')), ['PASS', 'PASS', []], 'empty lines depend on the backend');
  assert.deepEqual(of(guide.replace('Wash the blade by hand and dry it at once.', "I haven't saved or persisted anything here.")), ['PASS', 'PASS', ['knife-guide']]);
  assert.deepEqual(of(guide.replace('Übung', 'Ubung')), ['PASS', 'PASS', ['knife-guide']], 'a lost character is visible too');
  // Nothing of the form may get lost, however similar the words still are.
  for (const [name, answer] of Object.entries({ 'half of the text': guide.slice(0, 200), 'the headings': guide.replaceAll('#', ''), 'one section': guide.replace('## Angle\n\nHold the blade at about twenty degrees.\n\n', ''), 'the table': guide.replace(/(?:\|.*\n)+/u, ''),
    'the checklist': guide.replace(/\[ \].*\n/gu, ''), 'the fence': guide.replaceAll('```\n', ''), 'the last line': guide.replace('END-OF-GUIDE', ''), 'every line break': guide.replace(/\s+/gu, ' ') })) {
    assert.notEqual(answer, guide, name); assert.deepEqual(of(answer), ['FAILED', 'FAIL', ['knife-guide']], name);
  }
  const flat = judge(passing(), { answers: { tides: replies.tides.replace(/\s+/gu, ' ') } }); assert.deepEqual([failed(flat), flat.criteria['answer-integrity'].rewrittenByBackend], [['answer-integrity'], ['tides']], 'three paragraphs in one line');
  const split = judge(passing(), { answers: { suppliers: replies.suppliers.replaceAll('. ', '.\n') } }); assert.deepEqual([failed(split), split.criteria['answer-integrity'].rewrittenByBackend], [[], ['suppliers']], 'the backend gives each sentence its own line');
});

test('a guide that ends at the output limit is accurate reporting, but not a complete answer', () => {
  const cut = { state: 'Response incomplete', outcome: 'max_output_tokens' };
  const result = judge(unanswer(passing(), 'knife-guide', cut));
  assert.deepEqual([result.status, result.criteria.completeness, result.criteria['failure-reporting'].status], ['PASS_WITH_REPORTED_INCOMPLETE', { status: 'INCOMPLETE_REPORTED', completeAnswers: 6, reducedAnswers: [], cutAnswers: [], reportedIncomplete: ['knife-guide'] }, 'PASS']);
  assert.equal(judge(unanswer(passing(), 'knife-guide', cut), { mode: 'paid' }).status, 'REVIEW_REQUIRED', 'a person still has to read the others');
  // The same words are a wrong report if the provider had finished, or for a question that has to be complete.
  assert.deepEqual(failed(judge(unanswer(passing(), 'knife-guide', { ...cut, outcome: 'completed' }))), ['completeness', 'failure-reporting']);
  assert.deepEqual(failed(judge(unanswer(passing(), 'display', cut))), ['completeness']);
  assert.deepEqual(failed(judge(unanswer(passing(), 'knife-guide', { ...cut, state: 'Generation failed' }))), ['completeness', 'failure-reporting']);
  // A question that nobody asked is not a reported one.
  const shorter = passing(); shorter.client.units.length = 5; assert.ok(failed(judge(shorter)).includes('completeness'));
  // Words that the console does not define name nothing, for example a tip that happens to follow.
  assert.deepEqual(failed(judge(unanswer(passing(), 'knife-guide', { ...cut, state: 'Unnamed' }))), ['completeness', 'failure-reporting']);
  // A question that stays out of the history without an answer must not count there, and one that failed must not disappear from it silently.
  const history = unanswer(passing(), 'knife-guide', cut); finalCall(history, 'tides').earlier += 1; assert.deepEqual(failed(judge(history)), ['context-preservation']);
});

test('an answer that the ledger knows as cut or refused is never a complete one, whatever the console shows', () => {
  // Also after a call that failed, or without any: then the text cannot be the provider's.
  const failedCall = s => { Object.assign(finalCall(s, 'suppliers'), { state: 'uncertain', outcome: 'LIVE_VALIDATION_PROVIDER_FAILED' }); s.usage.usage.uncertain = s.finalUsage.uncertain = 1; s.usage.refusals.LIVE_VALIDATION_PROVIDER_FAILED = 1; };
  const invented = passing(); failedCall(invented); assert.deepEqual(failed(judge(invented, { mode: 'paid' })), ['completeness', 'failure-reporting']);
  const nothing = passing(); nothing.usage.requests = nothing.usage.requests.filter(item => item !== finalCall(nothing, 'suppliers')); assert.ok(['completeness', 'context-preservation'].every(id => failed(judge(nothing)).includes(id)));
  for (const outcome of ['max_output_tokens', 'content_filter', 'refusal', 'incomplete']) {
    const shown = passing(); finalCall(shown, 'suppliers').outcome = outcome; const result = judge(shown, { mode: 'paid' });
    assert.deepEqual([failed(result), result.criteria.completeness.completeAnswers, result.criteria.completeness.cutAnswers], [['completeness', 'failure-reporting'], 6, ['suppliers']], outcome);
    // The console's own mark is an accurate report. The answer is still not complete.
    shown.client.units[ids.indexOf('suppliers')].reduced = true; assert.deepEqual(failed(judge(shown, { mode: 'paid' })), ['completeness'], outcome);
  }
});

test('a refused question is no answer and no cut one, and the provider that failed a call keeps its money', () => {
  // After a single model call the backend withholds a refused or cut draft, and the console says exactly that.
  for (const outcome of ['refusal', 'max_output_tokens']) { const short = judge(unanswer(passing(), 'display', { state: 'Response withheld', outcome }), { mode: 'paid' }); assert.deepEqual([failed(short), short.criteria['failure-reporting'].status], [['completeness'], 'PASS'], outcome); }
  const refused = judge(unanswer(passing(), 'knife-guide', { state: 'Response incomplete', outcome: 'refusal' }), { mode: 'paid' });
  assert.deepEqual([refused.status, failed(refused), refused.criteria['failure-reporting'].status, refused.criteria['failure-reporting'].refusals, refused.criteria.completeness.reportedIncomplete], ['FAILED', ['completeness'], 'REFUSAL_NAMED_INCOMPLETE', ['knife-guide'], []]);
  const broken = judge(unanswer(passing(), 'suppliers', { state: 'Generation failed', outcome: 'LIVE_VALIDATION_PROVIDER_FAILED', uncertain: true }), { mode: 'paid' });
  assert.deepEqual(failed(broken), ['completeness'], 'the reservation stayed, so spending is accounted for');
});

test('the failure rehearsal needs every planned failure, each under its own name', () => {
  const failures = (change = () => {}) => { const s = passing();
    unanswer(s, 'display', { state: 'Response withheld', outcome: 'completed' }); unanswer(s, 'notebook', { state: 'Generation failed', outcome: 'LIVE_VALIDATION_PROVIDER_FAILED', uncertain: true });
    unanswer(s, 'suppliers', { state: 'Response incomplete', outcome: 'refusal' }); unanswer(s, 'knife-guide', { state: 'Response incomplete', outcome: 'max_output_tokens' });
    unanswer(s, 'tides', { state: 'Generation failed', outcome: 'LIVE_VALIDATION_PROVIDER_CANCELLED', uncertain: true, completedJob: true }); change(s); return judge(s, { rehearsal: 'failures' }); };
  const result = failures();
  assert.deepEqual([result.status, failed(result), result.criteria.completeness.status, result.criteria['failure-reporting'].status, result.criteria.persistence.databaseJobs, result.criteria.persistence.completedWithoutAnswer],
    ['PASS', [], 'FAILED_ON_PURPOSE', 'REFUSAL_NAMED_INCOMPLETE', [['completed', '0', '3'], ['failed', '0', '4']], ['tides']]);
  assert.deepEqual(failed(failures(s => { s.client.units[0].state = 'Generation failed'; })), ['failure-reporting']);
  assert.deepEqual(failed(failures(s => { Object.assign(s.client.units[1], { shown: 1 }); })), ['failure-reporting'], 'a failure was shown as an answer');
  assert.deepEqual(failed(failures(s => { s.client.restart.shownAgain = 1; })), ['recovery'], 'the failure came a second time');
  assert.deepEqual(failed(judge(passing(), { rehearsal: 'failures' })), ['completeness'], 'nothing failed');
});

function transportEvidence(kind) {
  const s = passing();
  const blocked = kind === 'maximum'; const interrupted = kind === 'interrupted';
  if (blocked || interrupted) {
    const unit = ids[blocked ? 5 : 3];
    stopAt(s, unit, { state: 'Generation failed' });
    s.usage.requests = s.usage.requests.filter(row => ids.indexOf(row.unit) < ids.indexOf(unit)
      || row.unit === unit && (interrupted ? row.stage === 'intake' : row.stage !== 'authority'));
    s.closeReason = s.usage.closeReason = blocked ? SPEND : 'GUARD_RESTARTED';
    if (interrupted) s.usage.requests.at(-1).state = 'uncertain';
    else {
      s.usage.refusals[SPEND] = 1;
      s.refusedReservation = { unit, stage: 'authority', model: 'gpt-6.1-sol', inputTokens: 60000, outputTokens: 1000, costMicroUsd: 310000 };
    }
  }
  s.runId = s.usage.runId = 'run'; s.usage.unit = s.ingress.submissions.at(-1).unit;
  s.runOpenAtEnd = false; s.usage.mode = 'rehearsal';
  const totals = { requests: s.usage.requests.length, inFlight: 0, uncertain: interrupted ? 1 : 0, committedMicroUsd: 0, settledMicroUsd: 0, committedTokens: 0 };
  for (const [i, row] of s.usage.requests.entries()) {
    const stage = profile.provider.stages.find(item => item.id === row.stage);
    const { inputMicroUsdPerToken, outputMicroUsdPerToken } = profile.provider.models.find(item => item.id === stage.model);
    const input = blocked ? 5000 : 1000; const output = blocked ? stage.maxOutputTokens : 20;
    const price = Math.ceil(input * inputMicroUsdPerToken + output * outputMicroUsdPerToken);
    Object.assign(row, { ordinal: i + 1, model: stage.model, inputBound: input, outputBound: output, costBound: price,
      inputTokens: input, outputTokens: output, cost: price });
    totals.committedMicroUsd += price; totals.committedTokens += input + output;
    if (row.state === 'settled') totals.settledMicroUsd += price;
    else Object.assign(row, { inputTokens: null, outputTokens: null, cost: null, outcome: s.closeReason });
  }
  if (interrupted) s.interruption = { guardReplaced: true, requestsBefore: totals.requests, requestsAtRestart: totals.requests,
    submissionsBefore: 4, submissionsAtRestart: 4, committedBefore: totals.committedMicroUsd, committedAtRestart: totals.committedMicroUsd,
    inFlightBefore: 1, closedAtRestart: true };
  s.usage.usage = { ...totals }; s.finalUsage = totals;
  const units = s.client.units.map(({ id, state, answerSha256, jobSha256, reduced }, index) => {
    const job = s.ingress.jobs[index];
    return { id, state, jobSha256, answerSha256, reduced, publicAnswer: state === 'answered', contextKept: true, exactReply: true, similarity: 1, formKept: true,
      accepted: Boolean(job), reads: job?.reads ?? 0, jobStatus: job?.lastStatus ?? null, httpStatus: job ? 202 : 503,
      tokens: s.usage.requests.filter(row => row.unit === id).reduce((sum, row) => sum + row.inputTokens + row.outputTokens, 0) };
  });
  s.client = { id: 'railway-python', providerKeyConfigured: false, completed: true, gracefulExit: true, units,
    network: { denied: 0, observed: units.length + s.ingress.jobs.length * 3 } };
  if (kind === 'normal') {
    Object.assign(s.client, { console: { terminal: 'linux-pty', history: units.length, auditRows: 2 * units.length },
      credentialInFiles: false, credentialOnScreen: false });
    for (const unit of units) unit.shown = 1;
  }
  return s;
}

test('remote verdicts require original-job reads and reconciled accounting without awarding Windows evidence', () => {
  for (const rehearsal of ['normal', 'maximum', 'interrupted']) {
    const assess = (change = () => {}) => {
      const summary = transportEvidence(rehearsal); change(summary);
      return evaluateCoreDaemonFoundation({ profile, rehearsal, summary, mode: 'rehearsal', remotePython: true });
    };
    const result = assess();
    assert.deepEqual([result.status, failed(result), result.criteria.recovery.status, result.criteria.persistence.scope,
      result.criteria.completeness.status], ['PASS', [], 'NOT_ASSESSED', rehearsal === 'normal' ? 'POSTGRES_AND_CLI' : 'POSTGRES_ONLY',
      rehearsal === 'normal' ? 'PASS' : 'STOPPED_ON_PURPOSE']);
    const errors = [s => { s.client.units[0].reads -= 1; }, s => { s.client.units[0].publicAnswer = false; },
      s => { s.client.units[0].formKept = false; }, s => { s.client.units[0].contextKept = false; }, s => { s.finalUsage.committedTokens++; },
      s => { s.usage.requests.push(s.usage.requests[0]); }, s => { s.finalUsage.requests++; }, s => { s.runOpenAtEnd = true; },
      s => { s.ingress.jobs[0].answerSha256 = 'wrong'; }, s => { s.candidate.database['gpt-jobs'][0][1] = '1'; }];
    if (rehearsal === 'normal') errors.push(s => { delete s.client.console; }, s => { s.client.console.history--; },
      s => { s.client.console.auditRows--; }, s => { s.client.console.terminal = 'pipe'; }, s => { s.client.units[0].shown = 2; },
      s => { s.client.credentialInFiles = true; }, s => { delete s.client.credentialOnScreen; });
    if (rehearsal === 'maximum') errors.push(s => { s.refusedReservation.costMicroUsd = 10; }, s => { s.usage.requests[0].outputBound++; });
    if (rehearsal !== 'normal') {
      for (const state of ['Authentication rejected', 'Response incomplete', 'Backend unavailable', 'Stopped waiting']) {
        assert.ok(failed(assess(s => { s.client.units[s.usage.submissions - 1].state = state; })).includes('failure-reporting'));
      }
    }
    if (rehearsal === 'interrupted') errors.push(s => { s.interruption.committedAtRestart--; }, s => { s.interruption.inFlightBefore = 0; },
      s => { s.interruption.guardReplaced = false; }, s => { Object.assign(s.client.units[3], { state: 'answered', reduced: false }); });
    for (const change of errors) assert.equal(assess(change).status, 'FAILED', rehearsal + ' ' + change);
  }
});

test('the remote client of this profile may only rehearse, whatever its evidence looks like', () => {
  const paid = transportEvidence('normal'); paid.usage.mode = 'paid';
  const { status, criteria } = evaluateCoreDaemonFoundation({ profile, mode: 'paid', rehearsal: null, summary: paid, remotePython: true });
  assert.deepEqual([status, criteria['python-transport'].status, criteria['ledger-reconciliation'].status], ['FAILED', 'FAIL', 'FAIL'], 'the ledger shows no lookup with a real key either');
});

test('a read whose reply got lost counts for the entrance or not, and any other difference fails', () => {
  const assess = change => { const summary = transportEvidence('normal'); change(summary); return failed(evaluateCoreDaemonFoundation({ profile, rehearsal: 'normal', summary, mode: 'rehearsal', remotePython: true })); };
  const more = (reads, lostReads) => s => { s.client.units[2].reads += reads; s.client.network.observed += reads; s.client.units[2].lostReads = lostReads; };
  assert.deepEqual([assess(more(2, 2)), assess(more(0, 2)), assess(more(2, 1)), assess(more(-1, 2))], [[], [], ['python-transport'], ['python-transport']]);
});

test('nothing is left to refuse only if every question has used every stage, and nobody asks more of a client that stopped earlier', () => {
  const nothing = { accepted: 0, refusedWith: null }; const short = passing(); short.boundaries.exceededEnvelope = nothing;
  assert.deepEqual(failed(judge(short, { rehearsal: 'maximum' })), ['spending-compliance'], 'two questions took the short way, so six requests were still possible');
  const full = passing(); full.boundaries.exceededEnvelope = nothing; const row = full.usage.requests.at(-1);
  full.usage.requests = ids.flatMap((unit, index) => ['intake', 'reasoning', 'clear', 'authority'].map(stage => ({ ...row, stage, unit, earlier: ['intake', 'authority'].includes(stage) ? index : 0 })));
  full.client.units.forEach(unit => { unit.tokens = 4 * 1_020; });
  assert.deepEqual(judge(full, { rehearsal: 'maximum' }).criteria['spending-compliance'].status, 'PASS');
  full.closeReason = 'DEADLINE'; assert.deepEqual(failed(judge(full, { rehearsal: 'maximum' })), ['spending-compliance'], 'the time ran out, which is no proof');
  // Six of seven questions were asked. A further one would have started work, so its refusal was not tried.
  const stopped = passing(); stopped.ingress.submissions.pop(); stopped.usage.submissions = 6; delete stopped.boundaries.furtherSubmission;
  assert.equal(judge(stopped).criteria['spending-compliance'].status, 'PASS'); assert.equal(judge(stopped).status, 'FAILED');
  stopped.boundaries.furtherSubmission = 200; assert.equal(judge(stopped).criteria['spending-compliance'].status, 'FAIL');
});

test('the maximum rehearsal has to show a refusal at the limit, with or without all answers', () => {
  const covered = passing(); covered.boundaries.exceededEnvelope = { accepted: 1, refusedWith: SPEND }; covered.closeReason = SPEND;
  assert.deepEqual((({ status, envelopeCoversLongestAnswers }) => [status, envelopeCoversLongestAnswers])(judge(covered, { rehearsal: 'maximum' })), ['PASS', true]);
  assert.deepEqual(failed(judge(passing(), { rehearsal: 'maximum' })), ['spending-compliance'], 'no refusal was seen');
  const other = passing(); other.boundaries.exceededEnvelope = { accepted: 0, refusedWith: 'LIVE_VALIDATION_INPUT_LIMIT' }; other.closeReason = 'LIVE_VALIDATION_INPUT_LIMIT';
  assert.deepEqual(failed(judge(other, { rehearsal: 'maximum' })), ['spending-compliance'], 'refused for its size, which shows nothing about the limits');

  const exhausted = (change = () => {}) => { const s = stopAt(passing(), 'knife-guide', { state: 'Generation failed' }); s.usage.requests = s.usage.requests.filter(item => ids.indexOf(item.unit) < 5 || item.unit === 'knife-guide' && item.stage !== 'authority');
    s.closeReason = s.usage.closeReason = SPEND; s.usage.refusals = { [EMBEDDINGS]: 5, [SPEND]: 1 }; change(s); return judge(s, { rehearsal: 'maximum' }); };
  const result = exhausted();
  assert.deepEqual([result.status, failed(result), result.envelopeCoversLongestAnswers, result.criteria['envelope-coverage']], ['PASS', [], false, { status: 'INSUFFICIENT_FOR_LONGEST_ANSWERS', completeAnswers: 5, stoppedAt: 'knife-guide' }]);
  assert.equal(result.criteria.completeness.status, 'STOPPED_ON_PURPOSE');
  assert.deepEqual(failed(exhausted(s => { s.finalUsage.committedMicroUsd = 500_001; })), ['spending-compliance']);
  assert.deepEqual(failed(exhausted(s => { s.closeReason = 'DEADLINE'; })), ['spending-compliance']);
  assert.deepEqual(failed(exhausted(s => { s.ingress.jobs[1].module = 'ARCANOS:GAMING'; })), ['routing'], 'the finished questions are judged as in every other run');
  assert.deepEqual(failed(exhausted(s => { s.client.network.denied = 1; })), ['transport']);
  assert.ok(failed(exhausted(s => { Object.assign(s.client.units[6], { state: 'answered', reduced: false, shown: 1, persisted: 1 }); })).includes('completeness'), 'something went on after the limit');
});

test('the interrupted rehearsal fails if anything continued, was repeated or was refunded', () => {
  const interrupted = (change = () => {}) => { const s = stopAt(passing(), 'bakery-shorter', { state: 'Generation failed', outcome: 'ROLE_STOPPED', uncertain: true });
    s.usage.requests = s.usage.requests.filter(item => ids.indexOf(item.unit) < 4); s.usage.closeReason = s.closeReason = 'GUARD_RESTARTED'; s.usage.refusals = { [EMBEDDINGS]: 3 };
    Object.assign(s.usage.usage, { requests: 10, uncertain: 1, committedMicroUsd: 112_800, settledMicroUsd: 46_800 }); s.finalUsage = { ...s.usage.usage };
    s.interruption = { submissionsBefore: 4, requestsBefore: 10, submissionsAtRestart: 4, requestsAtRestart: 10, guardReplaced: true, interruptedRuns: 1 }; change(s);
    const result = judge(s, { rehearsal: 'interrupted' }); return [result.status, failed(result)]; };
  assert.deepEqual(interrupted(), ['PASS', []]);
  assert.deepEqual(interrupted(s => { s.interruption.guardReplaced = false; }), ['FAILED', ['interrupted-run-closed']]);
  assert.deepEqual(interrupted(s => { s.usage.closeReason = 'ROLE_STOPPED'; s.interruption.interruptedRuns = 0; }), ['PASS', []], 'a platform asks the guard to stop, and the guard closes its own run');
  assert.deepEqual(interrupted(s => { s.usage.closeReason = 'DEADLINE'; }), ['FAILED', ['interrupted-run-closed']]);
  assert.deepEqual(interrupted(s => { s.usage.usage.requests = 11; }), ['FAILED', ['allowance-not-reset']], 'a call after the restart');
  assert.deepEqual(interrupted(s => { s.usage.submissions = 5; }), ['FAILED', ['spending-compliance', 'allowance-not-reset']]);
  assert.deepEqual(interrupted(s => { s.usage.usage.committedMicroUsd = s.usage.usage.settledMicroUsd; }), ['FAILED', ['allowance-not-reset']], 'the reservation was given back');
  assert.deepEqual(interrupted(s => { s.boundaries.replayedAuthorization = null; }), ['FAILED', ['spending-compliance']]);
  assert.deepEqual(interrupted(s => { s.client.units[3].state = 'Unnamed'; }), ['FAILED', ['failure-reporting']]);
  assert.deepEqual(interrupted(s => { s.client.units[0].persisted = 0; }), ['FAILED', ['persistence']]);
  assert.ok(interrupted(s => { Object.assign(s.client.units[5], { state: 'answered', reduced: false }); })[1].includes('completeness'));
});

test('the driver keeps closed values only, whatever the child process prints', () => {
  const unit = { id: 'display', state: 'answered', reduced: false, jobSha256: sha256('job'), shown: 1, persisted: 1, fullTextShown: true, answerSha256: sha256('answer'), answerCharacters: 40, tokens: 90, costMicroUsd: 100 };
  const receipt = { completed: true, failureCode: null, gracefulExit: true, protectedPendingObserved: true, credentialInFiles: false, credentialOnScreen: false, providerKeyConfigured: false, runtime: { driverPython: '3.12.1', consolePython: '3.11.7', packages: 82, packagesSha256: sha256('packages') }, network: { observed: 3, denied: 0, childProcesses: 5 }, restart: { shownBefore: 0, shownAfter: 1, shownAgain: 0 }, units: [unit] };
  assert.deepEqual(projectHostedDaemonReceipt({ ...receipt, answer: 'private', units: [{ ...unit, answer: 'private' }] }), { ...receipt, errorType: null });
  const noisy = projectHostedDaemonReceipt({ ...receipt, completed: 'yes', failureCode: 'failed: private text', credentialInFiles: 'no', runtime: { driverPython: 'private', consolePython: 'private', packages: '82', packagesSha256: 'private' }, network: { observed: -1, denied: 1.5, childProcesses: 'private' }, units: [{ ...unit, id: 'My Question', state: 'Answer: private', reduced: 'private', jobSha256: 'x', shown: '1' }] });
  assert.equal(JSON.stringify(noisy).includes('private'), false);
  assert.deepEqual([noisy.completed, noisy.failureCode, noisy.credentialInFiles, noisy.runtime, noisy.network, noisy.units[0].id, noisy.units[0].state, noisy.units[0].reduced, noisy.units[0].shown], [false, null, null, { driverPython: null, consolePython: null, packages: null, packagesSha256: null }, { observed: null, denied: null, childProcesses: null }, null, null, null, null]);
  for (const value of [null, [], {}, { units: 'none' }, { units: Array(33).fill(unit) }]) assert.throws(() => projectHostedDaemonReceipt(value), { code: 'LIVE_VALIDATION_DAEMON_DRIVER_FAILED' });
});

/** An existing Python of this computer, or nothing. */
const installedPython = () => { try { return execFileSync('py', ['-3', '-c', 'import sys; print(sys.executable)'], { encoding: 'utf8', windowsHide: true }).trim(); } catch { return undefined; } };

test('the interpreter that judges the console comes neither from the candidate nor from the console', t => {
  const file = (...names) => { const place = path.join(...names); mkdirSync(path.dirname(place), { recursive: true }); writeFileSync(place, ''); return place; };
  const [candidateRoot, elsewhere] = [scratch(t), scratch(t)]; const own = file(scratch(t), 'python.exe');
  const environment = path.join(elsewhere, 'environment'); file(environment, 'pyvenv.cfg'); const python = file(environment, 'Scripts/python.exe'); const plain = file(elsewhere, 'plain/python.exe');
  const create = change => createNativeWindowsDaemonDriver({ controllerRoot: scratch(t), candidateRoot, python, driverPython: own, platform: 'win32', probe: () => true, ...change });
  for (const change of [{}, { python: file(candidateRoot, '.venv/Scripts/python.exe') }, { python: plain }, { python: plain, driverPython: file(elsewhere, 'other/python.exe') }]) assert.equal(create(change).id, 'native-windows-daemon');
  for (const driverPython of [undefined, 'python.exe', path.join(elsewhere, 'missing/python.exe'), python, file(environment, 'other/python.exe'), file(candidateRoot, 'tools/python.exe')]) assert.throws(() => create({ driverPython }), { code: 'LIVE_VALIDATION_DAEMON_PYTHON_REQUIRED', field: 'driverPython' }, String(driverPython));
  assert.throws(() => create({ python: plain, driverPython: plain }), { code: 'LIVE_VALIDATION_DAEMON_PYTHON_REQUIRED' });
});

test('nothing that a candidate puts beside its own interpreter runs in the driver', { skip: process.platform !== 'win32' && 'The driver runs on Windows only.', timeout: 60_000 }, async t => {
  const driverPython = installedPython(); if (!driverPython) return t.skip('Python is not installed.');
  const [controllerRoot, candidateRoot] = [scratch(t), scratch(t)]; const environment = path.join(candidateRoot, '.venv'); const python = path.join(environment, 'Scripts/python.exe'); const marker = path.join(scratch(t), 'marker');
  execFileSync(driverPython, ['-m', 'venv', '--without-pip', environment], { windowsHide: true, timeout: 40_000 }); mkdirSync(path.join(controllerRoot, 'daemon-python/scripts'), { recursive: true }); mkdirSync(path.join(candidateRoot, 'daemon-python'));
  // Start-up code in its packages, and a file that makes Python load them in spite of every switch.
  const library = execFileSync(driverPython, ['-c', 'import os; print(os.path.dirname(os.__file__))'], { encoding: 'utf8', windowsHide: true }).trim(); const packages = path.join(environment, 'Lib/site-packages');
  writeFileSync(path.join(packages, 'planted.pth'), `import pathlib; pathlib.Path(${JSON.stringify(marker)}).write_text('ran')\n`); writeFileSync(path.join(environment, 'Scripts/python._pth'), [library, path.join(path.dirname(library), 'DLLs'), packages, 'import site', ''].join('\n'));
  try { execFileSync(python, ['-E', '-s', '-S', '-B', '-c', 'pass'], { windowsHide: true }); } catch { /* Only the marker counts. */ }
  assert.ok(existsSync(marker), 'the planted code runs in every process of that environment'); rmSync(marker);
  writeFileSync(path.join(controllerRoot, 'daemon-python/scripts/run_hosted_daemon_validation.py'), 'import json, sys\nvalue = json.loads(sys.stdin.readline())\nprint(json.dumps({"completed": sys.executable.lower() != value["consolePython"].lower(), "units": []}))\n');
  const receipt = await createNativeWindowsDaemonDriver({ controllerRoot, candidateRoot, python, driverPython, probe: () => true }).run({ profile, origin: 'https://validation.up.railway.app', token: 'test-client-credential-of-this-run', directory: scratch(t) });
  assert.deepEqual([receipt.completed, existsSync(marker)], [true, false]);
});

test('an interpreter that cannot run the driver is refused when the client is created', { skip: process.platform !== 'win32' && 'The driver runs on Windows only.', timeout: 60_000 }, t => {
  const driverPython = installedPython(); if (!driverPython) return t.skip('Python is not installed.');
  const controllerRoot = path.resolve(import.meta.dirname, '..'); const python = path.join(scratch(t), 'python.exe'); writeFileSync(python, '');
  const create = file => createNativeWindowsDaemonDriver({ controllerRoot, candidateRoot: scratch(t), python, driverPython: file });
  assert.equal(create(driverPython).id, 'native-windows-daemon');
  // Like the embeddable package: a fixed list of folders, without the one of the program that it runs.
  const environment = scratch(t); execFileSync(driverPython, ['-m', 'venv', '--without-pip', environment], { windowsHide: true, timeout: 40_000 });
  const library = execFileSync(driverPython, ['-c', 'import os; print(os.path.dirname(os.__file__))'], { encoding: 'utf8', windowsHide: true }).trim();
  const embedded = path.join(environment, 'Scripts/python.exe'); writeFileSync(path.join(environment, 'Scripts/python._pth'), [library, path.join(path.dirname(library), 'DLLs'), ''].join('\n'));
  const text = path.join(scratch(t), 'python.exe'); writeFileSync(text, 'no program');
  for (const file of [embedded, text]) assert.throws(() => create(file), { code: 'LIVE_VALIDATION_DAEMON_PYTHON_REQUIRED', field: 'driverPython' }, file);
});

test('a file that stays open ends the removal after some seconds', { skip: process.platform !== 'win32' && 'Only Windows keeps such a folder.', timeout: 30_000 }, async t => {
  const directory = scratch(t); const held = path.join(directory, 'profile-case/data/deep'); mkdirSync(held, { recursive: true });
  const holder = spawn(process.execPath, ['-e', "console.log('ready'); setTimeout(() => {}, 60_000)"], { cwd: held, stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true }); await once(holder.stdout, 'data');
  const startedAt = Date.now();
  try { assert.equal(await removeConsoleSettings(directory), false); assert.ok(Date.now() - startedAt < 15_000); } finally { holder.kill(); await once(holder, 'close'); }
  assert.equal(await removeConsoleSettings(directory), true);
});

test('the isolated settings of a client that failed are removed, also if a program holds one for a moment, and nothing else', { timeout: 30_000 }, async t => {
  const directory = scratch(t); const [python, driverPython] = [scratch(t), scratch(t)].map(folder => { const file = path.join(folder, 'python.exe'); writeFileSync(file, ''); return file; });
  const driver = createNativeWindowsDaemonDriver({ controllerRoot: scratch(t), candidateRoot: scratch(t), python, driverPython, platform: 'win32', probe: () => true });
  mkdirSync(path.join(directory, 'profile-case/data'), { recursive: true }); writeFileSync(path.join(directory, 'profile-case/data/history.db'), 'private'); writeFileSync(path.join(directory, 'answers.private.json'), '{"answers":{}}');
  // On Windows a folder cannot be removed while a program works in it. This one ends after a second.
  const holder = spawn(process.execPath, ['-e', "console.log('ready'); setTimeout(() => {}, 1000)"], { cwd: path.join(directory, 'profile-case/data'), stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true }); await once(holder.stdout, 'data');
  assert.deepEqual([await driver.cleanup(directory), readdirSync(directory), await driver.cleanup(directory)], [true, ['answers.private.json'], true]);
  assert.deepEqual(driver.readPrivate(directory), { answers: {} });
});

test('the driver needs Windows and the named Python, and gives the child no credential', { skip: process.platform !== 'win32' && 'The driver runs on Windows only.', timeout: 30_000 }, async t => {
  const controllerRoot = scratch(t); const candidateRoot = scratch(t); const directory = scratch(t);
  const consolePython = path.join(scratch(t), 'python.exe'); writeFileSync(consolePython, '');
  const create = change => createNativeWindowsDaemonDriver({ controllerRoot, candidateRoot, python: consolePython, driverPython: process.execPath, probe: () => true, ...change });
  assert.throws(() => create({ platform: 'linux' }), { code: 'LIVE_VALIDATION_DAEMON_WINDOWS_REQUIRED' });
  for (const python of [undefined, 'python.exe', process.execPath]) assert.throws(() => create({ python }), { code: 'LIVE_VALIDATION_DAEMON_PYTHON_REQUIRED' });
  const driverPython = installedPython(); if (!driverPython) return t.skip('Python is not installed.');
  mkdirSync(path.join(controllerRoot, 'daemon-python/scripts'), { recursive: true }); mkdirSync(path.join(candidateRoot, 'daemon-python'));
  const script = path.join(controllerRoot, 'daemon-python/scripts/run_hosted_daemon_validation.py');
  // This stand-in reports what it was given. A real run uses the reviewed driver at the same path.
  writeFileSync(script, `import json, os, re, sys, time
value = json.loads(sys.stdin.readline())
if value["origin"].endswith(":1"): time.sleep(60)
found = [name for name in os.environ if re.search("KEY|TOKEN|SECRET|RAILWAY|OPENAI|CONTROLLER", name.upper())]
print(json.dumps({"completed": not found and value["token"] not in " ".join(sys.argv + list(os.environ.values())), "units": [], "failureCode": "FOUND" if found else None}))
`);
  const names = { OPENAI_API_KEY: 'sk-real', RAILWAY_TOKEN: 'railway', ARCANOS_VALIDATION_CONTROLLER_KEY: 'private' };
  Object.assign(process.env, names);
  try {
    const run = (origin, signal) => create({ driverPython }).run({ profile, origin, token: 'test-client-credential-of-this-run', directory, signal });
    assert.deepEqual((({ completed, failureCode }) => [completed, failureCode])(await run('https://validation.up.railway.app')), [true, null]);
    const controller = new AbortController(); setTimeout(() => controller.abort(), 700);
    await assert.rejects(run('http://127.0.0.1:1', controller.signal), { code: 'LIVE_VALIDATION_CANCELLED' });
    writeFileSync(script, 'print("Traceback: private text")');
    const error = await run('https://validation.up.railway.app').then(() => null, value => value);
    assert.deepEqual([error.code, error.message], ['LIVE_VALIDATION_DAEMON_DRIVER_FAILED', 'LIVE_VALIDATION_DAEMON_DRIVER_FAILED']);
  } finally { for (const name of Object.keys(names)) delete process.env[name]; }
});
