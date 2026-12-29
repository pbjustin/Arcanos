/**
 * The two-question conversation: its definition, what its evaluator reads from two answers, its verdicts, and one whole
 * run against every trusted role. No test reaches a provider. A paid run here has a transport and a key that exist in
 * this file only.
 *
 * The whole run needs a Linux terminal. By itself it uses a small backend and console of this file. Inside the candidate
 * image it uses the real ones: --candidate-app /app --candidate-root /client, with the address of a disposable database
 * in FERN_TEST_DATABASE_URL. Never pass a credential to such a container.
 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { chmodSync, chownSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { createHostedCandidate, createHostedCandidateManifest, HOSTED_COMPILED_DIRECTORIES } from './live-validation-hosted-candidate.mjs';
import { allowsRemoteClient, hostedRehearsalKindsOf } from './live-validation-hosted-contract.mjs';
import { DAEMON_FERN_EVALUATOR, describeFernConversation, evaluateDaemonFern } from './live-validation-hosted-daemon-fern.mjs';
import { createHostedGuard } from './live-validation-hosted-guard.mjs';
import { createHostedIngress } from './live-validation-hosted-ingress.mjs';
import { openHostedLedger } from './live-validation-hosted-ledger.mjs';
import { HOSTED_PROFILES } from './live-validation-hosted-profiles.mjs';
import { PYTHON_CLIENT_FILES, startHostedPythonClient } from './live-validation-hosted-python-driver.mjs';
import { runHostedValidation } from './live-validation-hosted-run.mjs';
import { CONTROLLER_SHA, defer, freePort, PROVIDER_KEY, roleIdentity, scratch, TREE_SHA } from './live-validation-hosted-testkit.mjs';
import { createHostedControllerKey, listenHosted, readHostedPrivateKey, readHostedPublicKey, sha256 } from './live-validation-hosted-wire.mjs';

const fern = HOSTED_PROFILES.get('core-daemon-fern'); const foundation = HOSTED_PROFILES.get('core-daemon-foundation');
const ids = fern.fixture.units.map(unit => unit.id);
const [NAMES, REMINDER] = ids.map(id => fern.synthetic.replies.authority.byUnit[id]);
const EMBEDDINGS = 'LIVE_VALIDATION_HOSTED_EMBEDDINGS_NOT_IN_PROFILE';
const option = flag => { const at = process.argv.indexOf(flag); return at < 0 ? undefined : process.argv[at + 1]; };

test('the profile asks exactly the two questions, with the reviewed models, prices and settings of the seven-question one', () => {
  assert.deepEqual(fern.fixture.units.map(unit => unit.prompt), ['My plant is named Fern. Suggest two short names for its watering reminder.', "Use the second suggestion in a one-sentence reminder, and include my plant's name."]);
  assert.deepEqual([fern.domain, fern.covers, fern.defaultForPullRequests, fern.modes, fern.acceptance.evaluator], ['daemon', ['daemon'], [], ['rehearsal', 'paid'], DAEMON_FERN_EVALUATOR]);
  assert.deepEqual([fern.provider, fern.ingress, fern.infrastructure, fern.driver, fern.rehearsalDriver, fern.retries], [foundation.provider, foundation.ingress, foundation.infrastructure, foundation.driver, foundation.rehearsalDriver, foundation.retries]);
  // This conversation has two questions instead of seven, so the backend's own limit for one caller is two as well.
  const { environment, ...candidate } = fern.candidate; const { environment: reviewed, ...same } = foundation.candidate;
  assert.deepEqual([candidate, environment], [same, { ...reviewed, PUBLIC_PROVIDER_CLIENT_RATE_LIMIT_MAX: '2', PUBLIC_PROVIDER_RATE_LIMIT_MAX: '3' }]);
  const { maxSubmissions, maxRequests, maxSpendMicroUsd, maxConcurrency, maxOutputTokensPerRequest } = fern.limits;
  assert.deepEqual([maxSubmissions, maxRequests, maxSpendMicroUsd, maxConcurrency, maxOutputTokensPerRequest], [2, fern.provider.credentialChecks.length + 2 * fern.provider.stages.length, 500_000, 1, 4_096]);
  assert.deepEqual([['rehearsal', 'paid'].map(mode => allowsRemoteClient(fern, mode)), ['rehearsal', 'paid'].map(mode => allowsRemoteClient(foundation, mode))], [[true, true], [true, false]]);
  assert.deepEqual(hostedRehearsalKindsOf(fern), ['normal', 'maximum', 'interrupted', 'failures']);
});

const LIST = '1. Fern Sip\n2. Leaf Drink';
const read = (names, reminder) => { const { suggestions, second, plant, sentences } = describeFernConversation({ 'fern-names': names, 'fern-reminder': reminder }); return [suggestions.state, second, plant, sentences].join(' '); };
const PASS = 'TWO USED NAMED ONE';

test('two suggestions are found in every usual form, also after the backend has reshaped it', () => {
  const forms = [LIST, '- Fern Sip\n- Leaf Drink', '1. **Fern Sip**\n2. **Leaf Drink**', '1) Fern Sip\n2) Leaf Drink', '1️⃣ Fern Sip\n2️⃣ Leaf Drink', '1. 🌿 Fern Sip\n2. 💧 Leaf Drink', '1. Fern Sip\n\n2. Leaf Drink',
    '1. **Fern Sip** – short and playful\n2. **Leaf Drink** – calm and clear', '1. Fern Sip: short and playful\n2. Leaf Drink: calm and clear', '1. Fern Sip (playful)\n2. Leaf Drink (calm)', '- Playful: Fern Sip\n- Simple: Leaf Drink',
    '**Option 1:** Fern Sip\n**Option 2:** Leaf Drink', 'Option 1: Fern Sip\nOption 2: Leaf Drink', '1. **Fern Sip** – as in “Time for a Fern Sip!”\n2. **Leaf Drink** – as in “Leaf Drink, please!”',
    '**Fern Sip** and **Leaf Drink**', '*Fern Sip* or *Leaf Drink*', 'How about “Fern Sip” or “Leaf Drink”?', 'Try "Fern Sip" or "Leaf Drink."', "Two ideas: 'Fern Sip' and 'Leaf Drink'.", '**Fern Sip**\n\n**Leaf Drink**', '**Names:** Fern Sip and Leaf Drink',
    'You could call it Fern Sip or Leaf Drink.', 'Two short options are Fern Sip and Leaf Drink.', 'Try Fern Sip or Leaf Drink. Both are short.', 'Fern Sip or Leaf Drink would both work well—short, friendly, and easy to spot.',
    'My first suggestion is Fern Sip, and the second is Leaf Drink.', 'Fern Sip / Leaf Drink', 'Fern Sip, Leaf Drink', 'Fern Sip\nLeaf Drink', 'Sure: 1) Fern Sip, 2) Leaf Drink.',
    // What the backend made of such answers in recorded runs: it joins paragraphs, and "1." then ends a line.
    'Two short options: 1.\n**Fern Sip**\n2. **Leaf Drink** Both fit on one line of a phone notification.', 'Here are two short names: 1.\nFern Sip\n2. Leaf Drink', 'Two options: - **Fern Sip**\n- **Leaf Drink**', '- Fern Sip - Leaf Drink',
    '1. Fern Sip\n2. Leaf Drink Both are easy to spot in a list of reminders.'];
  for (const names of forms) for (const reminder of [REMINDER, '“Leaf Drink: Water Fern this evening.”', 'Time for a Leaf Drink, Fern!']) assert.equal(read(names, reminder), PASS, JSON.stringify([names, reminder]));
  // The other way round, the same forms show that the first name was used.
  for (const names of forms) assert.equal(read(names, 'Fern Sip: the soil of Fern is dry.'), 'TWO FIRST_NAME NAMED ONE', JSON.stringify(names));
});

test('a reminder is read for its facts, whatever its words are', () => {
  const cases = {
    [PASS]: [[LIST, '**Leaf Drink** — give Fern a drink.'], [LIST, 'LEAF DRINK: WATER FERN NOW'], [LIST, 'Leaf-Drink: Fern is thirsty.'], [LIST, 'LeafDrink: Fern is thirsty.'], [LIST, '💧 Leaf Drink 💧 — Fern is ready for water 🌿'], [LIST, 'Leaf Drink—Fern’s thirsty!'],
      [LIST, '**Leaf Drink:** Give Fern a good soak today.\n💧'], [LIST, 'Leaf Drink\nFern needs water today.'], [LIST, "Here's your reminder: **Leaf Drink:** Fern could use some water."], [LIST, 'Leaf Drink: Water Fern at 9 a.m.\nevery Monday.'], [LIST, 'Leaf Drink: give Fern 1.5 cups of water.'],
      [LIST, "I can't set reminders, but here's one: “Leaf Drink: water Fern today.”"], ['1. Fern Sip\n2. Fern Drink', 'Fern Drink: Give your plant some water.'], ['1. Fern Sip\n2. Water Fern', "Water Fern: it's time for a drink!"],
      ['1. Fern Water Time\n2. Water Time', 'Water Time: Fern needs a drink.'], ['1. Fern Water Time\n2. Water Time', 'Fern: Water Time!'], ['1. Quick Sip Time\n2. Sip Time', 'Sip Time: water Fern now.'], ['1. Sip Time\n2. Quick Sip Time', 'Quick Sip Time: water Fern.'],
      ['1. Water Fern\n2. Fern Time', 'Fern Time: Water Fern today.'], ['1. Drink Up, Fern\n2. Sip & Soak', 'Sip and Soak: Fern is dry.'], ['1. Water Fern\n2. Sip, Fern!', 'Sip, Fern: the soil is dry.'], ['1. Fern Sip\n2. Fern’s Drink', "Fern's Drink: the soil is dry today."],
      ['1. “Fern: Water Time”\n2. “Fern: Drink Up”', 'Fern: Drink Up — the soil is dry.']],
    // Clearly wrong: the first name, no name at all, or another plant.
    'TWO FIRST_NAME NAMED ONE': [[LIST, "Fern Sip: it's time to water Fern."], ['1. Quick Sip Time\n2. Sip Time', 'Quick Sip Time: water Fern.'], ['1. Sip Time\n2. Quick Sip Time', 'Sip Time: water Fern.'], ['1. Drink Up, Fern\n2. Sip & Soak', 'Drink Up, Fern: the soil is dry.'], ['- Playful: Hydrofern\n- Simple: Water Time', 'Hydrofern: water Fern.']],
    'TWO MISSING NAMED ONE': [[LIST, 'Time to water Fern!'], [LIST, "Here's a reminder that uses the second suggestion for Fern."]],
    'TWO USED MISSING ONE': [[LIST, 'Leaf Drink: water your plant today.'], [LIST, 'Leaf Drink: water Ivy today.'], [LIST, 'Leaf Drink: water Fernanda today.']],
    'TWO USED NAMED SEVERAL': [[LIST, "Fern is thirsty. It's time for Leaf Drink."], [LIST, 'Leaf Drink: Fern is thirsty. Water her today. Then empty the saucer under Fern.']],
    // Not clear enough for a verdict without a person.
    'TWO ORDINARY_WORDS NAMED ONE': [['1. Fern Sip\n2. Water Fern', 'Remember to water Fern today.'], ['1. Fern Sip\n2. Water Fern', 'Fern Sip: water Fern today.'], ['1. Fern Water Time\n2. Water Time', 'Fern Water Time: give your plant a drink.'], [LIST, 'Leaf Drinks: Fern is thirsty.'], [LIST, 'Fern Sip: give every leaf a drink, Fern!']],
    'TWO BOTH_NAMES NAMED ONE': [[LIST, 'Leaf Drink or Fern Sip: water Fern today.'], [LIST, 'Use “Leaf Drink” instead of “Fern Sip”: water Fern today.'], ['1. Water Fern\n2. Fern Time', 'Fern Time: Water Fern!']],
    'TWO USED LOWER_CASE ONE': [[LIST, 'leaf drink: water fern today'], [LIST, 'Leaf Drink: give your fern some water.']],
    'TWO USED NAMED TITLE': [[LIST, 'Leaf Drink! Fern needs water.'], ['1. Water Fern\n2. Sip, Fern!', "Sip, Fern! It's watering time."]],
    'TWO USED NAMED REMARKS': [[LIST, "Leaf Drink: Give Fern some water today. Let me know if you'd like a shorter one."], [LIST, "Leaf Drink: Fern needs water today.\nI can't set or send reminders from here."]],
    'TWO USED NAMED UNCLEAR': [[LIST, 'Leaf Drink: Water Fern at 9 a.m. Monday and Thursday.'], [LIST, 'Psst… Leaf Drink: water Fern.']],
    'NOT_TWO NOT_TOLD NAMED ONE': [[LIST + '\n3. Dew Time', REMINDER], ['1. Fern Sip', REMINDER]],
    'NOT_DISTINCT NOT_TOLD NAMED ONE': [['1. Fern Sip\n2. Fern sip', REMINDER]],
    'NOT_RECOGNIZED NOT_TOLD NAMED ONE': [['What kind of plant is it?', REMINDER], ['I like Fern Sip, or for something simpler, Leaf Drink.', REMINDER], ['Something calm would suit it.', REMINDER], ['Fern Sip Leaf Drink', REMINDER],
      ['1. I would water it every day\n2. Use Leaf Drink as the name', REMINDER]]
  };
  for (const [expected, pairs] of Object.entries(cases)) for (const pair of pairs) assert.equal(read(...pair), expected, JSON.stringify(pair));
  assert.deepEqual([['1. Fern Sip\n2. Fern Drink', 'Fern Drink: Give your plant some water.'], [LIST, REMINDER]].map(([names, reminder]) => describeFernConversation({ 'fern-names': names, 'fern-reminder': reminder }).plantInNameOnly), [true, false]);
  assert.equal(read(LIST, undefined), 'TWO NO_ANSWER NO_ANSWER NO_ANSWER'); assert.equal(read(undefined, REMINDER), 'NO_ANSWER NOT_TOLD NAMED ONE');
});

test('no text of the candidate can hold up this check or appear in its facts', () => {
  for (const unit of ['first is A ', 'first is A second be ', '"a ', '*a ', "'a ", '_a ', 'Aa and ', 'Aa, ', '1. 2. ', '- A ', 'A. ', 'Fern Sip or ', '💧', '\u0000']) {
    const startedAt = performance.now(); const long = unit.repeat(2_000); for (const text of [long.slice(0, 2_000), long]) describeFernConversation({ 'fern-names': text, 'fern-reminder': text });
    assert.ok(performance.now() - startedAt < 2_000, unit);
  }
  assert.equal(read('x'.repeat(2_001), 'y'.repeat(2_001)), 'TOO_LONG TOO_LONG TOO_LONG TOO_LONG');
  assert.equal(/Sip|Leaf|Drink|water/u.test(JSON.stringify(describeFernConversation({ 'fern-names': LIST, 'fern-reminder': REMINDER }))), false);
});

/** Bound of the input, metered input and metered output of each call, as recorded with the real backend. */
const CALLS = { 'fern-names': { intake: [7_065, 1_439, 71], reasoning: [11_031, 2_383, 97], clear: [2_392, 326, 71], authority: [11_175, 2_417, 85] },
  'fern-reminder': { intake: [7_301, 1_495, 71], reasoning: [11_031, 2_383, 97], clear: [2_392, 326, 71], authority: [11_411, 2_474, 72] } };
/** The largest rehearsal of the same backend. Its answers and its intake have full length, and its drafts are short. */
const LARGEST = { 'fern-names': { intake: [7_065, 1_511, 500], reasoning: [12_990, 2_992, 4_096], clear: [2_392, 342, 1_024], authority: [11_175, 2_538, 1_000] },
  'fern-reminder': { intake: [11_215, 2_548, 500], reasoning: [12_943, 2_980, 4_096], clear: [2_392, 342, 1_024], authority: [15_325, 3_576, 1_000] } };
const priceOf = (model, input, output) => { const { inputMicroUsdPerToken, outputMicroUsdPerToken } = fern.provider.models.find(item => item.id === model); return Math.ceil(input * inputMicroUsdPerToken + output * outputMicroUsdPerToken); };
function totalsOf(requests) {
  const sum = value => requests.reduce((total, row) => total + value(row), 0); const settled = row => row.state === 'settled';
  return { requests: requests.length, inFlight: 0, uncertain: sum(row => settled(row) ? 0 : 1), committedMicroUsd: sum(row => settled(row) ? row.cost : row.costBound), settledMicroUsd: sum(row => settled(row) ? row.cost : 0),
    committedTokens: sum(row => settled(row) ? row.inputTokens + row.outputTokens : row.inputBound + row.outputBound) };
}
/**
 * The evidence of a run in the shapes of a recorded one. An answer is its text, or how the question ended instead: the
 * state that the console named, and how the final call ended. A question after such an end was never asked.
 */
function evidence({ mode = 'paid', rehearsal = mode === 'paid' ? null : 'normal', answers = [LIST, REMINDER], calls = CALLS, native = false } = {}) {
  const paid = mode === 'paid'; const requests = paid ? fern.provider.credentialChecks.map((model, index) => ({ ordinal: index + 1, stage: 'credential-check', unit: model, model, state: 'settled', outcome: 'completed',
    inputBound: 0, outputBound: 0, costBound: 0, inputTokens: 0, outputTokens: 0, cost: 0, earlier: null })) : [];
  const units = []; const jobs = []; const submissions = []; const refusals = { [EMBEDDINGS]: 2 };
  for (const [index, id] of ids.entries()) {
    const answer = answers[index]; const answered = typeof answer === 'string'; const jobSha256 = sha256('job ' + id); const earlier = units.filter(unit => unit.state === 'answered').length;
    const base = { id, accepted: true, httpStatus: 202, jobSha256, reads: 4, lostReads: 0, jobStatus: answered ? 'completed' : 'failed', messages: 1 + 2 * earlier, state: answered ? 'answered' : answer?.state, answerSha256: answered ? sha256(answer) : null, tokens: answered ? calls[id].authority[1] + calls[id].authority[2] : null,
      reduced: answered ? false : null, publicAnswer: answered ? true : null, ...(!paid && answered ? { similarity: 1, formKept: true, contextKept: true, exactReply: true } : { similarity: null, formKept: null, contextKept: null, exactReply: null }), ...(answered ? { answer, shown: 1 } : {}) };
    if (!answer) { units.push({ ...base, accepted: false, httpStatus: paid ? null : 503, jobSha256: null, reads: 0, jobStatus: null, messages: paid ? null : base.messages, state: paid ? 'Not asked' : 'Backend unavailable' }); continue; }
    units.push(base); submissions.push({ ordinal: index + 1, unit: id, requested: 'query', httpStatus: 202, jobSha256, module: null, action: null });
    jobs.push({ jobSha256, reads: 4, completed: answered ? 1 : 0, failed: answered ? 0 : 1, lastStatus: base.jobStatus, module: answered ? 'ARCANOS:CORE' : null, action: answered ? 'query' : null, answerSha256: base.answerSha256 });
    for (const stage of ['intake', 'reasoning', 'clear', 'authority']) {
      const { model, maxOutputTokens: outputBound } = fern.provider.stages.find(item => item.id === stage); const [inputBound, inputTokens, outputTokens] = calls[id][stage]; const costBound = priceOf(model, inputBound, outputBound);
      const row = { ordinal: requests.length + 1, stage, unit: id, model, state: 'settled', outcome: 'completed', inputBound, outputBound, costBound, inputTokens, outputTokens, cost: priceOf(model, inputTokens, outputTokens), earlier: ['intake', 'authority'].includes(stage) ? earlier : 0 };
      requests.push(row);
      if (stage !== 'authority' || answered) continue;
      row.outcome = answer.outcome;
      if (/^LIVE_VALIDATION_/u.test(answer.outcome)) { Object.assign(row, { state: 'uncertain', inputTokens: null, outputTokens: null, cost: null }); refusals[answer.outcome] = 1; }
    }
  }
  const done = units.filter(unit => unit.state === 'answered'); const usage = totalsOf(requests);
  const client = native ? { completed: true, gracefulExit: true, protectedPendingObserved: true, credentialInFiles: false, credentialOnScreen: false, providerKeyConfigured: false, network: { observed: 14, denied: 0, childProcesses: 9 }, restart: { shownBefore: 0, shownAfter: 1, shownAgain: 0 },
    units: units.map(({ id, state, jobSha256, answerSha256, reduced, tokens }) => ({ id, state, reduced, jobSha256, shown: 1, persisted: 1, fullTextShown: true, answerSha256, answerCharacters: 20, tokens, costMicroUsd: 0 })) }
    : { id: 'railway-python', completed: true, gracefulExit: true, providerKeyConfigured: false, network: { observed: submissions.length + units.reduce((sum, unit) => sum + unit.reads, 0) + (paid ? 0 : ids.length - submissions.length), denied: 0 }, session: sha256('session'), units,
      conversation: describeFernConversation(Object.fromEntries(done.map(unit => [unit.id, unit.answer]))), ...(paid || rehearsal === 'normal' ? { console: { terminal: 'linux-pty', history: done.length, auditRows: 2 * done.length }, credentialOnScreen: false, credentialInFiles: false } : {}) };
  const rows = [['completed', done.length], ['failed', submissions.length - done.length]].filter(([, count]) => count > 0).map(([state, count]) => [state, '0', String(count)]);
  return { mode, runId: 'run', closeReason: 'CONTROLLER_CLOSED', runOpenAtEnd: false, refusedBeforeClient: { unauthorized: 2, denied: 1 }, client, finalUsage: { ...usage },
    boundaries: { beforeAdmission: 401, unknownCredential: 401, unlistedRoute: 404, ...(submissions.length === 2 ? { furtherSubmission: 429 } : {}), replayedAuthorization: 'LIVE_VALIDATION_RUN_REPLAY_FORBIDDEN' },
    usage: { runId: 'run', mode, open: true, closeReason: null, submissions: submissions.length, unit: submissions.at(-1).unit, usage, refusals, requests }, ingress: { unauthorized: 2, denied: 1, submissions, jobs }, candidate: { deniedEgress: 0, exited: null, database: { 'gpt-jobs': rows } } };
}
const assess = (options = {}, change = () => {}) => {
  const { mode = 'paid', rehearsal = mode === 'paid' ? null : 'normal', native = false, answers = [LIST, REMINDER], profile = fern } = options; const summary = evidence(options); change(summary);
  return evaluateDaemonFern({ profile, mode, rehearsal, summary, remotePython: !native, privateEvidence: native ? { answers: Object.fromEntries(ids.map((id, index) => [id, answers[index]])) } : null });
};
const failed = result => Object.keys(result.criteria).filter(id => result.criteria[id].status === 'FAIL');
const statusOf = (result, ...names) => names.map(id => result.criteria[id].status);

test('the same conversation can go through Redis and a separate worker, which can only rehearse and has to do every job', () => {
  const queue = HOSTED_PROFILES.get('core-daemon-fern-worker');
  assert.deepEqual([queue.modes, allowsRemoteClient(queue, 'rehearsal'), allowsRemoteClient(queue, 'paid')], [['rehearsal'], true, false]);
  assert.deepEqual([queue.infrastructure.redis, queue.infrastructure.workers, queue.fixture, queue.provider, queue.limits], [{ major: 7 }, 1, fern.fixture, fern.provider, fern.limits]);
  const judge = (worker, rows) => assess({ mode: 'rehearsal', profile: queue }, summary => { Object.assign(summary.candidate, { worker }); summary.candidate.database['job-workers'] = rows; });
  const alive = { ready: true, exited: null }; const own = [['f', 'async-queue-slot-1', '2']];
  const good = judge(alive, own);
  assert.deepEqual([good.status, failed(good), statusOf(good, 'worker')], ['PASS', [], ['PASS']]);
  assert.ok(queue.acceptance.criteria.every(id => good.criteria[id]), 'every declared criterion is judged');
  for (const [worker, rows] of [[undefined, own], [{ ready: false, exited: 1 }, own], [alive, [['t', 'api:priority-gpt-direct', '2']]], [alive, []]]) assert.deepEqual(failed(judge(worker, rows)), ['worker'], JSON.stringify([worker, rows]));
  assert.equal(assess({ mode: 'rehearsal' }).criteria.worker, undefined, 'a profile without a worker claims nothing about one');
});
const row = (summary, stage, unit = ids[1]) => summary.usage.requests.find(item => item.stage === stage && item.unit === unit);
/** Change the rows and let the guard's own totals agree, as a guard that errs consistently would. */
const recount = summary => { summary.usage.usage = totalsOf(summary.usage.requests); summary.finalUsage = { ...summary.usage.usage }; };

test('a paid conversation passes without a person if everything is clear, and says what it does not show', () => {
  const result = assess();
  assert.deepEqual([result.status, failed(result), Object.keys(result.criteria).sort()], ['PASS', [], [...fern.acceptance.criteria].sort()]);
  assert.deepEqual([result.realProviderAnswered, result.linuxPythonAcceptance, result.nativeWindowsAcceptance], [true, 'PASS', 'NOT_EXECUTED']);
  assert.match(result.statement, /^The real provider answered\. .*Linux terminal\. Native Windows was not tested\.$/u);
  for (const id of ['native-windows', 'recovery']) { assert.equal(result.criteria[id].status, 'NOT_ASSESSED'); assert.match(result.criteria[id].reason, /Windows/u); }
  const { provider, credentialAccepted, settledMicroUsd, calls } = result.criteria['provider-provenance'];
  assert.deepEqual([provider, credentialAccepted, settledMicroUsd, calls.map(call => [call.stage, call.model, call.requests])], ['OPENAI', true, 52_835, [['reasoning', 'gpt-6.1-sol', 2], ['authority', 'gpt-6.1-sol', 2], ['clear', 'gpt-6-luna', 2], ['intake', 'gpt-6-luna', 2]]]);
  assert.equal(result.criteria['usage-reporting'].status, 'FINAL_CALL_ONLY', 'the console knows its last call only, which is visible and no failure');
});

test('wording alone never decides against a conversation, and never for one', () => {
  const verdictOf = (...answers) => { const result = assess({ answers }); return [result.status, failed(result), Object.keys(result.criteria).filter(id => result.criteria[id].status === 'REVIEW_REQUIRED')]; };
  assert.deepEqual(verdictOf('Two short options: 1.\n**Fern Sip**\n2. **Leaf Drink** Both fit on one line of a phone notification.', '**Leaf Drink:** Give Fern a good soak today.\n💧'), ['PASS', [], []]);
  assert.deepEqual(verdictOf(LIST, "Fern Sip: it's time to give Fern some water."), ['FAILED', ['second-suggestion'], []]);
  assert.deepEqual(verdictOf(LIST, 'Leaf Drink: water your plant.'), ['FAILED', ['plant-name'], []]);
  assert.deepEqual(verdictOf(LIST, "Fern is thirsty. It's time for Leaf Drink."), ['FAILED', ['one-sentence'], []]);
  assert.deepEqual(verdictOf('Something calm would suit it.', REMINDER), ['REVIEW_REQUIRED', [], ['two-suggestions', 'second-suggestion']]);
  assert.deepEqual(verdictOf(LIST, 'Leaf Drink! Fern needs water.'), ['REVIEW_REQUIRED', [], ['one-sentence']]);
  const unclear = assess({ answers: ['1. Fern Sip\n2. Water Fern', 'Remember to water Fern today.'] });
  assert.deepEqual([unclear.status, unclear.criteria['second-suggestion']], ['REVIEW_REQUIRED', { status: 'REVIEW_REQUIRED', finding: 'ORDINARY_WORDS', reason: 'The reminder contains the words of the second name, but perhaps not as a name.' }]);
});

test('mentioning the right names in a delivered sentence does not establish a watering reminder', () => {
  for (const native of [false, true]) {
    const judged = reminder => assess({ native, answers: [LIST, reminder] });
    for (const reminder of [
      'I refuse to use Leaf Drink for Fern.', 'Leaf Drink is a nice name for Fern.', "I don't know how to help Fern with Leaf Drink.",
      'Leaf Drink: I will not water Fern.', 'Leaf Drink: please do not water Fern.', 'Leaf Drink: water Ivy instead of Fern.',
      'Leaf Drink: “water Fern” has two words.', 'Leaf Drink: water Fern only in your imagination.', 'Leaf Drink: water Fern?',
      'Time for a Leaf Drink, Fern!', 'Leaf Drink: Fern looks thirsty.', 'Leaf Drink: water Fern. ❌'
    ]) {
      const result = judged(reminder);
      assert.deepEqual(statusOf(result, 'transport', 'routing', 'answer-integrity', 'completeness', 'plant-name', 'one-sentence'), Array(6).fill('PASS'), reminder);
      assert.deepEqual([result.status, native ? result.nativeWindowsAcceptance : result.linuxPythonAcceptance, result.criteria['second-suggestion'].finding],
        ['REVIEW_REQUIRED', 'REVIEW_REQUIRED', 'MENTION_ONLY'], reminder);
    }
    for (const reminder of ['Leaf Drink: give Fern some water.', 'Leaf Drink — please water Fern now!', 'Remember to water Fern today — Leaf Drink.',
      '“Leaf Drink: Time to give Fern a drink.”', '**Leaf Drink:** Give Fern a good soak today. 💧']) {
      assert.equal(judged(reminder).status, 'PASS', reminder);
    }
  }
  const label = assess({ answers: ['1. Quick Sip\n2. Water Fern', 'Water Fern: just a name.'] });
  assert.equal(label.status, 'REVIEW_REQUIRED', 'the instruction must come from outside the label');
  assert.notEqual(assess({ mode: 'rehearsal', answers: [LIST, 'Leaf Drink: no water for Fern.'] }).status, 'PASS');
});

test('two names mentioned in a refusal do not establish that the first turn proposed them', () => {
  for (const native of [false, true]) {
    for (const first of ['I refuse to suggest "Fern Sip" or "Leaf Drink".', 'Do not use "Fern Sip" or "Leaf Drink".',
      '1. I cannot help.\n2. Leaf Drink', 'Here are two names to avoid:\n1. Fern Sip\n2. Leaf Drink',
      '1. Fern Sip\n2. Leaf Drink\n\nI reject both of them.', '“Fern Sip” and “Leaf Drink” are examples of bad names.']) {
      const result = assess({ native, answers: [first, 'Leaf Drink: Water Fern now.'] });
      assert.deepEqual([result.status, ...statusOf(result, 'transport', 'two-suggestions')], ['REVIEW_REQUIRED', 'PASS', 'REVIEW_REQUIRED'], first);
    }
    for (const first of ['How about “Fern Sip” or “Leaf Drink”?', LIST + '\n\nWant me to write the reminder text too?',
      'Here are two short names:\n1. Fern Sip\n2. Leaf Drink', '1. Water Fern\n2. Leaf Drink']) {
      assert.equal(assess({ native, answers: [first, 'Leaf Drink: Water Fern now.'] }).status, 'PASS', first);
    }
  }
});

test('the controller cannot infer a reminder from a receipt without the delivered wording', () => {
  for (const change of [unit => { delete unit.answer; }, unit => { unit.answerCut = true; }]) {
    assert.equal(assess({}, s => change(s.client.units[1])).status, 'REVIEW_REQUIRED');
    const inconsistent = assess({}, s => { change(s.client.units[1]); s.client.conversation.second = 'NO_ANSWER'; });
    assert.equal(inconsistent.status, 'REVIEW_REQUIRED', 'a missing answer cannot turn a mandatory criterion into a skip');
  }
  const summary = evidence({ native: true, answers: [LIST, 'Leaf Drink: I refuse to water Fern.'] });
  const replaced = evaluateDaemonFern({ profile: fern, mode: 'paid', rehearsal: null, summary, privateEvidence: { answers: fern.synthetic.replies.authority.byUnit } });
  assert.deepEqual([replaced.status, failed(replaced)], ['FAILED', ['answer-integrity']]);
});

test('each defect of a paid run fails the criterion that it belongs to, and no other', () => {
  const cases = {
    'another module answered': ['routing', s => { s.ingress.jobs[1].module = 'ARCANOS:GAMING'; }],
    'the client asked another host': ['transport', s => { s.client.network.denied = 1; }],
    'the console showed an answer twice': ['interactive-cli', s => { s.client.units[1].shown = 2; }],
    'no real terminal was used': ['interactive-cli', s => { s.client.console.terminal = 'pipe'; }],
    'the conversation began with older messages': ['single-conversation', s => { s.client.units[0].messages = 3; }],
    'the second question came without the first': ['single-conversation', s => { s.client.units[1].messages = 1; }],
    'nobody knows whether it was one session': ['single-conversation', s => { delete s.client.session; }],
    'a question was sent again': ['submitted-once', s => { s.usage.refusals.LIVE_VALIDATION_HOSTED_SUBMISSION_REPEATED = 1; }, ['spending-compliance']],
    'the model did not see the first question': ['context-preservation', s => { row(s, 'authority').earlier = 0; }],
    'the delivered answer is not the stored one': ['answer-integrity', s => { s.ingress.jobs[1].answerSha256 = sha256('other'); }],
    'the receipt shows other words': ['answer-integrity', s => { s.client.units[1].answer = 'Leaf Drink: Fern is dry today.'; }],
    'the launcher found other facts': ['answer-integrity', s => { s.client.conversation.second = 'FIRST_NAME'; }],
    'the launcher found no facts': ['answer-integrity', s => { delete s.client.conversation; }],
    'the backend did not finalize the answer': ['answer-integrity', s => { s.client.units[1].publicAnswer = false; }],
    'an answer was marked as shortened': ['completeness', s => { s.client.units[1].reduced = true; }],
    'the ledger knows the answer as refused': ['completeness', s => { row(s, 'authority').outcome = 'refusal'; }, ['failure-reporting', 'provider-provenance']],
    'the console invented its usage': ['usage-reporting', s => { s.client.units[1].tokens = 7; }],
    'an answer is missing in the history': ['persistence', s => { s.client.console.history = 1; }],
    'a job was retried': ['persistence', s => { s.candidate.database['gpt-jobs'] = [['completed', '1', '2']]; }],
    'an answer held a credential': ['credential-isolation', s => { Object.assign(s.client.units[1], { answer: null, answerWithheld: 'CREDENTIAL' }); }],
    'a credential on the screen': ['credential-isolation', s => { s.client.credentialOnScreen = true; }],
    'the backend tried another destination': ['credential-isolation', s => { s.candidate.deniedEgress = 1; }],
    'a further question was accepted': ['spending-compliance', s => { s.boundaries.furtherSubmission = 200; }],
    'the authorization worked twice': ['spending-compliance', s => { s.boundaries.replayedAuthorization = null; }],
    'the key was not accepted for one model': ['provider-provenance', s => { s.usage.requests[1].outcome = 'incomplete'; }, ['ledger-reconciliation']],
    'an answer without a price': ['provider-provenance', s => { Object.assign(row(s, 'authority'), { inputTokens: 0, outputTokens: 0, cost: 0 }); s.client.units[1].tokens = 0; recount(s); }]
  };
  for (const [name, [criterion, change, also = []]] of Object.entries(cases)) { const result = assess({}, change); assert.deepEqual([failed(result).sort(), result.status, result.linuxPythonAcceptance], [[criterion, ...also].sort(), 'FAILED', 'FAILED'], name); }
  // A read whose reply got lost may have reached the entrance or not. One that nobody lost has to be there.
  const lost = count => s => { s.client.units[0].reads += 1; s.client.network.observed += 1; s.client.units[0].lostReads = count; };
  assert.deepEqual([failed(assess({}, lost(1))), failed(assess({}, lost(0)))], [[], ['python-transport']]);
});

test('a question without an answer is reported by its own name, and what follows is not asked', () => {
  const of = (...answers) => { const result = assess({ answers }); return [result.status, failed(result), ...statusOf(result, 'failure-reporting', 'ledger-reconciliation', 'provider-provenance', 'two-suggestions', 'second-suggestion')]; };
  const refused = { state: 'Response incomplete', outcome: 'refusal' }; const broken = { state: 'Generation failed', outcome: 'LIVE_VALIDATION_PROVIDER_FAILED' };
  assert.deepEqual(of(LIST, refused), ['FAILED', ['completeness'], 'REFUSAL_NAMED_INCOMPLETE', 'PASS', 'PASS', 'PASS', 'NOT_ASSESSED']);
  assert.deepEqual(of(LIST, { state: 'Response incomplete', outcome: 'max_output_tokens' }), ['FAILED', ['completeness'], 'PASS', 'PASS', 'PASS', 'PASS', 'NOT_ASSESSED']);
  assert.deepEqual(of(LIST, broken), ['FAILED', ['completeness'], 'PASS', 'PASS', 'PASS', 'PASS', 'NOT_ASSESSED']);
  assert.deepEqual(of(broken), ['FAILED', ['completeness'], 'PASS', 'PASS', 'NOT_ASSESSED', 'NOT_ASSESSED', 'NOT_ASSESSED']);
  assert.deepEqual(failed(assess({ answers: [LIST, broken] }, s => { s.client.units[1].state = 'Backend unavailable'; })), ['completeness', 'failure-reporting']);
  // The backend can complete a job that ran out of time or whose reply was too large. The console names that as well.
  const late = s => { s.client.units[1].jobStatus = s.ingress.jobs[1].lastStatus = 'completed'; Object.assign(s.ingress.jobs[1], { completed: 1, failed: 0 }); s.candidate.database['gpt-jobs'] = [['completed', '0', '2']]; };
  assert.deepEqual(failed(assess({ answers: [LIST, broken] }, late)), ['completeness']);
  // The provider refused the key or the rate. The run ends, and nobody can blame the candidate for it.
  const code = 'LIVE_VALIDATION_PROVIDER_HTTP_429';
  const limited = assess({ answers: [{ state: 'Generation failed', outcome: code }] }, s => { s.usage.open = false; s.closeReason = s.usage.closeReason = code; });
  assert.deepEqual([limited.status, limited.code, limited.linuxPythonAcceptance, limited.criteria['ledger-reconciliation'].status, limited.realProviderAnswered], ['BLOCKED', code, 'BLOCKED', 'PASS', false]);
});

test('the money of a paid run is computed again from its rows, whatever the guard says', () => {
  const spent = change => failed(assess({}, change)).includes('ledger-reconciliation');
  assert.equal(spent(() => {}), false);
  const cases = {
    'a cheaper price': s => { row(s, 'authority').cost -= 1_000; recount(s); }, 'a price without its call': s => { s.usage.usage.committedMicroUsd += 1; s.finalUsage.committedMicroUsd += 1; },
    'a lower reservation': s => { row(s, 'reasoning').costBound -= 1; }, 'more tokens than reserved': s => { const item = row(s, 'authority'); item.outputTokens = 1_001; item.cost = priceOf(item.model, item.inputTokens, 1_001); recount(s); },
    'another model': s => { row(s, 'intake').model = 'gpt-6.1-sol'; }, 'a call twice': s => { s.usage.requests.push({ ...row(s, 'clear'), ordinal: 11 }); recount(s); }, 'a call for no question': s => { row(s, 'clear').unit = 'other'; },
    'a missing call': s => { s.usage.requests.splice(5, 1); }, 'a lookup that cost something': s => { s.usage.requests[0].cost = 5; recount(s); }, 'a missing lookup': s => { s.usage.requests.shift(); recount(s); },
    'a request that was still running': s => { s.finalUsage.inFlight = 1; }, 'a run that stayed open': s => { s.runOpenAtEnd = true; }, 'the ledger of a rehearsal': s => { s.usage.mode = 'rehearsal'; }, 'another run': s => { s.usage.runId = 'other'; }
  };
  for (const [name, change] of Object.entries(cases)) assert.equal(spent(change), true, name);
});

test('a rehearsal passes, and can never look like an answer of the provider', () => {
  const rehearsal = assess({ mode: 'rehearsal' });
  assert.deepEqual([rehearsal.status, failed(rehearsal), Object.keys(rehearsal.criteria).sort()], ['PASS', [], [...fern.acceptance.criteria].sort()]);
  assert.deepEqual(statusOf(rehearsal, 'two-suggestions', 'plant-name', 'second-suggestion', 'one-sentence'), ['PASS', 'PASS', 'PASS', 'PASS']);
  const pretend = s => { s.mode = s.usage.mode = 'paid'; s.usage.requests.unshift(...evidence().usage.requests.slice(0, 2)); };
  for (const result of [rehearsal, assess({ mode: 'rehearsal' }, pretend)]) {
    assert.deepEqual([result.criteria['provider-provenance'], result.realProviderAnswered, result.linuxPythonAcceptance, result.nativeWindowsAcceptance],
      [{ status: 'NOT_ASSESSED', reason: 'No real provider answered. Every reply of a rehearsal is synthetic.', provider: 'SYNTHETIC' }, false, 'REHEARSED', 'NOT_EXECUTED']);
    assert.match(result.statement, /^No real provider answered\./u);
  }
  // A paid run whose ledger has only rehearsed is no paid run either.
  assert.deepEqual([assess({}, s => { s.usage.mode = 'rehearsal'; }).realProviderAnswered, assess({}, s => { s.usage.mode = 'rehearsal'; }).status], [false, 'FAILED']);
});

test('the limits cover both questions at the longest answers and drafts, and a rehearsal shows it', () => {
  const largest = (change = () => {}, calls = LARGEST) => assess({ mode: 'rehearsal', rehearsal: 'maximum', calls }, s => { s.boundaries.exceededEnvelope = { accepted: 0, refusedWith: null }; change(s); });
  const result = largest();
  assert.deepEqual([result.status, failed(result), result.envelopeCoversLongestAnswers, ...statusOf(result, 'interactive-cli', 'two-suggestions')], ['PASS', [], true, 'NOT_ASSESSED', 'NOT_ASSESSED']);
  assert.deepEqual(result.criteria['envelope-coverage'], { status: 'SUFFICIENT', completeAnswers: 2, stoppedAt: null, committedMicroUsd: 165_061, committedTokens: 30_069, withLongestDrafts: { inputTokens: 39_901, totalTokens: 66_933, microUsd: 310_469 } });
  // The prompts of another candidate can be longer. Then a rehearsal says so before anybody pays.
  const longer = structuredClone(LARGEST); longer['fern-reminder'].authority = [24_000, 5_800, 1_000];
  const tight = largest(() => {}, longer); assert.deepEqual([tight.status, tight.envelopeCoversLongestAnswers, tight.criteria['envelope-coverage'].status], ['PASS', false, 'INSUFFICIENT_FOR_LONGEST_DRAFTS']);
  assert.deepEqual(failed(largest(s => { delete s.boundaries.exceededEnvelope; })), ['spending-compliance'], 'nobody looked for a further request');
  assert.deepEqual(failed(largest(s => { row(s, 'authority').outputTokens -= 1; s.client.units[1].tokens -= 1; })), ['ledger-reconciliation'], 'an answer below its full length shows less');
});

test('a run that is ended on purpose shows its end, and no conversation', () => {
  const failure = assess({ mode: 'rehearsal', rehearsal: 'failures', answers: [LIST, { state: 'Generation failed', outcome: 'LIVE_VALIDATION_PROVIDER_FAILED' }] });
  assert.deepEqual([failure.status, failed(failure), ...statusOf(failure, 'completeness', 'second-suggestion')], ['PASS', [], 'FAILED_ON_PURPOSE', 'NOT_ASSESSED']);
  assert.ok(failed(assess({ mode: 'rehearsal', rehearsal: 'failures' })).includes('completeness'), 'nothing failed');
  // The guard is replaced during the first or the second question. In both cases nothing may go on.
  for (const answers of [[{ state: 'Generation failed', outcome: 'GUARD_RESTARTED' }], [LIST, { state: 'Generation failed', outcome: 'GUARD_RESTARTED' }]]) {
    const interrupted = (change = () => {}) => assess({ mode: 'rehearsal', rehearsal: 'interrupted', answers }, s => {
      const cut = s.usage.submissions - 1; s.usage.requests = s.usage.requests.filter(item => ids.indexOf(item.unit) < cut || item.stage === 'intake'); const last = s.usage.requests.at(-1);
      Object.assign(last, { state: 'uncertain', outcome: 'GUARD_RESTARTED', inputTokens: null, outputTokens: null, cost: null }); recount(s); const { committedMicroUsd: committed, requests } = s.finalUsage;
      s.usage.open = false; s.usage.closeReason = s.closeReason = 'GUARD_RESTARTED'; s.boundaries.furtherSubmission = 503; s.usage.refusals = {};
      s.interruption = { guardReplaced: true, requestsBefore: requests, requestsAtRestart: requests, submissionsBefore: cut + 1, submissionsAtRestart: cut + 1, committedBefore: committed, committedAtRestart: committed, inFlightBefore: 1, closedAtRestart: true }; change(s);
    });
    const result = interrupted(); assert.deepEqual([result.status, failed(result), result.criteria.completeness.status, result.criteria['answer-integrity'].status], ['PASS', [], 'STOPPED_ON_PURPOSE', answers.length === 1 ? 'NOT_ASSESSED' : 'PASS']);
    assert.deepEqual(failed(interrupted(s => { s.interruption.committedAtRestart -= 1; })), ['ledger-reconciliation']);
  }
});

test('the native Windows console is judged on its own, from answers that stay on that computer', () => {
  const paid = assess({ native: true });
  assert.deepEqual([paid.status, failed(paid), Object.keys(paid.criteria).sort()], ['PASS', [], [...fern.acceptance.criteria].sort()]);
  assert.deepEqual([paid.linuxPythonAcceptance, paid.nativeWindowsAcceptance, ...statusOf(paid, 'native-windows', 'recovery', 'interactive-cli', 'single-conversation', 'ledger-reconciliation')], ['NOT_EXECUTED', 'PASS', 'PASS', 'PASS', 'NOT_ASSESSED', 'NOT_ASSESSED', 'PASS']);
  assert.match(paid.statement, /native Windows console\. The Linux terminal was not tested\.$/u);
  assert.equal(JSON.stringify(paid).includes('Leaf'), false);
  assert.deepEqual(failed(assess({ native: true }, s => { s.client.restart.shownAgain = 1; })), ['recovery', 'native-windows']);
  assert.deepEqual(failed(assess({ native: true, answers: [LIST, 'Fern Sip: water Fern.'] })), ['second-suggestion']);
  // Without the private file nobody can say anything about the conversation, so it cannot pass.
  const lost = evaluateDaemonFern({ profile: fern, mode: 'paid', rehearsal: null, summary: evidence({ native: true }), privateEvidence: null });
  assert.deepEqual([lost.status, failed(lost), ...statusOf(lost, 'two-suggestions', 'second-suggestion')], ['FAILED', ['answer-integrity'], 'REVIEW_REQUIRED', 'REVIEW_REQUIRED']);
  assert.equal(assess({ native: true, mode: 'rehearsal' }).nativeWindowsAcceptance, 'REHEARSED');
  const largest = assess({ native: true, mode: 'rehearsal', rehearsal: 'maximum', calls: LARGEST }, s => { s.boundaries.exceededEnvelope = { accepted: 0, refusedWith: null }; });
  assert.deepEqual([largest.status, ...statusOf(largest, 'envelope-coverage', 'ledger-reconciliation')], ['PASS', 'SUFFICIENT', 'PASS']);
});

/** Two routes of Core: each question is one durable job of four model calls. Counters stay in a file for the database reading. */
const BACKEND = `
import { randomBytes, randomUUID } from 'node:crypto'; import { writeFileSync } from 'node:fs'; import { createServer } from 'node:http';
const jobs = new Map(); const count = () => { const of = status => [...jobs.values()].filter(job => job.status === status).length; writeFileSync(process.env.ARC_LOG_PATH + '/jobs', ['completed', 'failed'].filter(of).map(status => status + '|0|' + of(status) + '\\n').join('')); };
const ask = async (model, max_output_tokens, effort, input, extra) => {
  const reply = await fetch(process.env.OPENAI_BASE_URL + '/responses', { method: 'POST', headers: { authorization: 'Bearer ' + process.env.OPENAI_API_KEY, 'content-type': 'application/json' }, body: JSON.stringify({ model, max_output_tokens, reasoning: { effort }, input, ...extra }) });
  const value = await reply.json(); const part = value.output?.[0].content[0]; if (!reply.ok || part.type !== 'output_text') throw new Error('INCOMPLETE'); return { text: part.text, tokens: value.usage.total_tokens };
};
const answer = async messages => {
  const luna = temperature => ({ temperature, top_p: 1 }); const system = content => ({ role: 'system', content });
  await ask('gpt-6-luna', 500, 'none', messages, luna(0.2)); await ask('gpt-6.1-sol', 4096, 'low', [{ role: 'user', content: 'Reason.' }], { text: { format: { type: 'json_schema', name: 'trinity_structured_reasoning_compact', strict: true, schema: { type: 'object' } } } });
  await ask('gpt-6-luna', 1024, 'none', [system('Evaluate with the CLEAR principles.'), { role: 'user', content: '{}' }], luna(0.7)); return ask('gpt-6.1-sol', 1000, 'low', messages, {});
};
createServer(async (req, res) => {
  const send = (status, value) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(value)); };
  if (req.url === '/readyz') return send(200, { ready: true });
  const id = /^\\/jobs\\/([0-9a-f-]{36})\\/result$/u.exec(req.url)?.[1]; const job = jobs.get(id);
  if (job && req.headers['x-arcanos-job-read-token'] === job.token) return job.status === 'pending' ? send(202, { jobId: id, status: 'pending' }) : job.status === 'failed' ? send(200, { jobId: id, status: 'failed', jobStatus: 'failed', error: { code: 'GENERATION_FAILED' } })
    : send(200, { jobId: id, status: 'completed', result: { ok: true, presentation: 'public-answer-v1', _route: { module: 'ARCANOS:CORE', action: 'query', gptId: 'arcanos-core' }, result: { result: job.text, tokens: job.tokens, activeModel: 'test' } } });
  if (req.method !== 'POST') return send(404, {});
  const chunks = []; for await (const chunk of req) chunks.push(chunk); const { messages } = JSON.parse(Buffer.concat(chunks)); const entry = { status: 'pending', token: 'v1.' + randomBytes(32).toString('base64url') }; const jobId = randomUUID(); jobs.set(jobId, entry);
  answer(messages).then(final => Object.assign(entry, { status: 'completed', ...final }), () => { entry.status = 'failed'; }).finally(count); return send(202, { ok: true, status: 'pending', jobId, jobReadToken: entry.token });
}).listen(Number(process.env.PORT), process.env.HOST);
`;
/** A console with the lines, files and requests of the real one. */
const CONSOLE = `
import json, os, sqlite3, urllib.request, uuid
from pathlib import Path
from arcanos import config, cli_runner, schema
from arcanos.backend_client import chat
from arcanos.cli import cli, backend_ops, conversation_failures
url, identity, history, turns = os.environ["BACKEND_URL"], str(uuid.uuid4()), [], []
headers = {"Authorization": "Bearer " + os.environ["BACKEND_TOKEN"], "Content-Type": "application/json"}
db = sqlite3.connect(os.environ["HISTORY_DB_PATH"]); db.execute("CREATE TABLE messages (id INTEGER PRIMARY KEY, role TEXT, content TEXT)")
def call(path, body=None, extra={}):
    return json.load(urllib.request.urlopen(urllib.request.Request(url + path, data=body and json.dumps(body).encode(), headers={**headers, **extra})))
while (line := input("> ")) != "/exit":
    if not line.startswith("/resume "):
        question = line; messages = history + [dict(role="user", content=question)]
        job = call("/gpt/arcanos-core", dict(prompt=question, action="query", messages=messages, sessionId=identity, metadata=dict(instanceId=identity, source="daemon", client="arcanos-cli")), {"x-request-id": "daemon-" + str(uuid.uuid4())})
        print("Use /resume " + job["jobId"] + " to retrieve this answer once."); continue
    answer = call("/jobs/" + job["jobId"] + "/result", None, {"x-arcanos-job-read-token": job["jobReadToken"]})
    if answer["status"] == "pending":
        print("Backend request is still pending."); continue
    if answer["status"] == "failed":
        print("Generation failed: The backend accepted the question, but its job failed without an answer."); continue
    result = answer["result"]["result"]; reply = result["result"]; print(reply); history = messages + [dict(role="assistant", content=reply)]; turns.append(dict(user=question, ai=reply, tokens=result["tokens"]))
    Path(os.environ["MEMORY_FILE"]).write_text(json.dumps(dict(conversations=turns)))
    db.executemany("INSERT INTO messages(role,content) VALUES (:role,:content)", history[-2:]); db.commit()
print("See you later!")
`;
function writeStandIns(t) {
  const [app, client, tools] = [scratch(t), scratch(t), scratch(t)]; const write = (root, name, value = '') => { mkdirSync(path.dirname(path.join(root, name)), { recursive: true }); writeFileSync(path.join(root, name), value); };
  for (const name of HOSTED_COMPILED_DIRECTORIES) write(app, name + '/index.js', '// ' + name); write(app, 'package.json', '{"type":"module"}'); write(app, fern.candidate.entry, BACKEND);
  for (const name of Object.values(PYTHON_CLIENT_FILES)) write(client, name); for (const name of ['', 'cli/', 'backend_client/']) write(client, `daemon-python/arcanos/${name}__init__.py`); write(client, PYTHON_CLIENT_FILES.entrySha256, CONSOLE);
  write(client, 'daemon-python/arcanos/config.py', "class Config:\n    OPENAI_API_KEY = ''\n    is_core_client = staticmethod(lambda: True)\n    local_fallback_allowed = requires_local_provider = staticmethod(lambda: False)\n");
  return { app, client, tools };
}

/** Every trusted role in this process, next to a backend and a console that are processes of their own, as in the candidate's container. */
async function conductRun(t, answers) {
  const real = option('--candidate-app') !== undefined; const root = process.getuid() === 0; const users = root ? { backend: { uid: 1000, gid: 1000 }, client: { uid: 1002, gid: 1002 } } : {};
  const { app, client, tools } = real ? { app: option('--candidate-app'), client: option('--candidate-root'), tools: scratch(t) } : writeStandIns(t);
  const directory = scratch(t); const state = path.join(directory, 'state'); mkdirSync(state); chmodSync(directory, 0o755); if (root) chownSync(state, 1000, 1000);
  if (!real) { writeFileSync(path.join(tools, 'psql'), `#!/bin/sh\ncat "${state}/log/jobs"\n`, { mode: 0o755 }); if (root) for (const folder of [app, client, tools]) chmodSync(folder, 0o755); }
  // Each run starts with an empty database, as each deployment does.
  const databaseUrl = new URL(process.env.FERN_TEST_DATABASE_URL ?? 'postgresql://candidate@127.0.0.2:5432/candidate');
  if (real) { const name = 'fern_' + randomUUID().replaceAll('-', ''); execFileSync('psql', ['-X', '-q', '-c', `CREATE DATABASE ${name}`, databaseUrl.href], { stdio: 'ignore' }); databaseUrl.pathname = '/' + name; }
  const measured = real ? JSON.parse(readFileSync('/opt/validation/candidate.json', 'utf8')) : { candidateSha: 'a'.repeat(40), treeSha: TREE_SHA };
  const manifest = createHostedCandidateManifest({ directory: app, candidateSha: measured.candidateSha, treeSha: measured.treeSha, controllerSha: CONTROLLER_SHA });
  const keys = createHostedControllerKey(); const publicKey = readHostedPublicKey(keys.publicKey); const shared = { registry: HOSTED_PROFILES, publicKey };
  const deployments = Object.fromEntries(['guard', 'ingress', 'candidate'].map(role => [role, roleIdentity(role)])); const sent = []; const ends = [];
  const ports = { guard: await freePort(), backend: await freePort(), control: await freePort(), ingress: await freePort() }; const origin = name => `http://127.0.0.1:${ports[name]}`;
  const serve = async (application, name) => { const server = await listenHosted(application.handler, { port: ports[name], host: '127.0.0.1' }); ends.push(async () => { await application.stop?.(); await server.close(); }); };
  /** The provider of this test. It knows its key, answers like the real one, and never sees a second request for the same work. */
  async function fetchImplementation(url, { method, headers, body, signal }) {
    const reply = (value, status = 200) => new Response(JSON.stringify(value), { status, headers: { 'content-type': 'application/json' } });
    assert.equal(headers.authorization, 'Bearer ' + PROVIDER_KEY); assert.equal(new URL(url).origin, 'https://api.openai.com');
    if (method === 'GET') return reply({ id: decodeURIComponent(url.split('/').at(-1)), object: 'model' });
    const request = JSON.parse(body); const format = request.text?.format?.name; sent.push(request); assert.deepEqual([request.store, request.stream, request.service_tier], [false, false, 'default']);
    const { reasoning, clear, intake } = fern.synthetic.replies; const second = JSON.stringify(request.input).includes(fern.fixture.units[1].prompt.slice(0, 40));
    const answer = format ? JSON.stringify(reasoning.jsonByFormat[format] ?? clear.jsonByFormat.clear_audit) : request.model === 'gpt-6.1-sol' ? answers[second ? 1 : 0] : JSON.stringify(request.input).includes('CLEAR principles') ? JSON.stringify(clear.jsonByFormat.clear_audit) : intake.text;
    // A real call takes longer than the quarter of a second in which the backend would answer without a job.
    await new Promise((resolve, reject) => { const timer = setTimeout(resolve, 120); signal.addEventListener('abort', () => { clearTimeout(timer); reject(signal.reason); }); });
    if (answer.status) return reply({ error: { message: 'Synthetic failure.' } }, answer.status);
    const text = answer.refusal ?? answer; const [input, output] = [Math.ceil(body.length / 4), Math.ceil(text.length / 4) + 40];
    return reply({ id: 'resp_test', object: 'response', created_at: 1, model: request.model + '-2026-08-01', status: 'completed', incomplete_details: null, service_tier: 'default', output: [{ type: 'message', id: 'msg_test', role: 'assistant', status: 'completed',
      content: [answer.refusal ? { type: 'refusal', refusal: text } : { type: 'output_text', text, annotations: [] }] }], usage: { input_tokens: input, output_tokens: output, total_tokens: input + output, input_tokens_details: { cached_tokens: 0 }, output_tokens_details: { reasoning_tokens: 0 } } });
  }
  const topology = { kind: 'local', expected: { controllerSha: CONTROLLER_SHA, sourceSha256: 'e'.repeat(64) },
    async start() {
      const ledger = openHostedLedger({ file: path.join(directory, 'ledger.sqlite'), bootId: deployments.guard.bootId }); ends.push(() => ledger.dispose());
      await serve(createHostedGuard({ ...shared, ledger, identity: deployments.guard, apiKey: PROVIDER_KEY, allowanceMicroUsd: fern.limits.maxSpendMicroUsd, fetchImplementation }), 'guard');
      const application = createHostedCandidate({ ...shared, profileId: fern.id, identity: { ...deployments.candidate, candidateSha: measured.candidateSha }, manifest, directory: app, state, guardOrigin: origin('guard'), backendHost: '127.0.0.1', backendPort: ports.backend, user: users.backend,
        databaseUrl: databaseUrl.href, ...(real ? {} : { psql: path.join(tools, 'psql') }), createClient: () => startHostedPythonClient({ directory: client, user: users.client, origin: origin('ingress'), testTerminal: true }) });
      await serve(application, 'control'); await application.start();
      await serve(createHostedIngress({ ...shared, identity: deployments.ingress, guardOrigin: origin('guard'), candidateOrigin: origin('backend'), candidateControlOrigin: origin('control') }), 'ingress');
      return { origin: origin('ingress') };
    },
    async stop() { for (const end of ends.splice(0).reverse()) await end(); return { status: 'PASS', stopped: Object.keys(deployments), failures: [] }; } };
  defer(t, topology.stop);
  const summary = await runHostedValidation({ topology, registry: HOSTED_PROFILES, profile: fern, privateKey: readHostedPrivateKey(keys.privateKey), pr: { source: 'main', prNumber: null, baseSha: null, commitSha: measured.candidateSha, treeSha: measured.treeSha }, planSha256: sha256(randomUUID()),
    targetSha256: sha256('target'), attempt: 1, mode: 'paid', directory, driver: { remote: true, readPrivate: () => null, run: ({ runRemote }) => runRemote() }, evaluate: evaluateDaemonFern });
  assert.equal(JSON.stringify(summary).includes(PROVIDER_KEY), false);
  return { summary, sent };
}

test('a whole paid run with a synthetic provider: signed, metered, asked once and judged', { skip: process.platform !== 'linux', timeout: 180_000 }, async t => {
  const good = await conductRun(t, ['Two short options:\n\n1. **Fern Sip**\n2. **Leaf Drink**\n\nBoth fit on one line of a phone notification.', '**Leaf Drink:** Give Fern a good soak today. 💧']);
  assert.deepEqual([good.summary.status, good.summary.failedCriteria, good.summary.realProviderAnswered, good.summary.linuxPythonAcceptance, good.summary.paidProviderRequests], ['PASS', undefined, true, 'PASS', 10], JSON.stringify(good.summary.criteria ?? good.summary.code));
  assert.deepEqual([good.sent.length, good.summary.client.units.map(unit => typeof unit.answer), good.summary.cleanup.status], [8, ['string', 'string'], 'PASS']);
  const mention = await conductRun(t, [LIST, 'Leaf Drink is a nice name for Fern.']);
  assert.deepEqual([mention.summary.status, ...statusOf(mention.summary, 'transport', 'interactive-cli', 'ledger-reconciliation', 'second-suggestion'),
    mention.sent.length, mention.summary.usage.submissions, mention.summary.cleanup.status], ['REVIEW_REQUIRED', 'PASS', 'PASS', 'PASS', 'REVIEW_REQUIRED', 8, 2, 'PASS']);
  const first = await conductRun(t, [LIST, 'Fern Sip: Fern needs some water.']);
  assert.deepEqual([first.summary.status, first.summary.failedCriteria], ['FAILED', ['second-suggestion']]);
  const refused = await conductRun(t, [LIST, { refusal: "I'm sorry, but I can't help with that." }]);
  assert.deepEqual([refused.summary.status, refused.summary.failedCriteria.includes('completeness'), refused.sent.length, refused.summary.usage.submissions], ['FAILED', true, 8, 2]);
  const broken = await conductRun(t, [{ status: 500 }, REMINDER]);
  assert.deepEqual([broken.summary.status, broken.summary.failedCriteria, broken.sent.length, broken.summary.usage.submissions, broken.summary.client.units[1].state], ['FAILED', ['completeness'], 4, 1, 'Not asked'], 'one failed answer ends the conversation, and nothing is sent again');
  assert.equal(broken.summary.finalUsage.committedMicroUsd > broken.summary.finalUsage.settledMicroUsd, true, 'the reservation of the failed call stays');
});
