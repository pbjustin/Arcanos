import assert from 'node:assert/strict';
import { fork, spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { hostname, tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { localValidationChildEnvironment } from './live-validation-local.mjs';
import { applyAdjudication, compareWorkflowStages, installedDependencies, parseSemanticLiveArguments, rehearsalProblems, requireSamePlan, runSemanticLiveValidation,
  startSemanticLiveStage } from './live-validation-semantic-evidence.mjs';
import { labelledModels, literalModels, permissiveModels, rehearsalPages } from './live-validation-semantic-evidence-fixtures.mjs';
import { createSemanticLivePlan, readSemanticLiveSuite, SEMANTIC_LIVE_LIMITS, SEMANTIC_LIVE_STAGES } from './live-validation-semantic-evidence-policy.mjs';
import { createSemanticLiveProvider } from './live-validation-semantic-evidence-provider.mjs';
import { benchmarkAnswer, decideReviewerStage, jointErrors, labelledUnits, loadBenchmarkContext, measureWorstCase, runReviewerStage, scoreReviewerStage, upperBound95 } from './live-validation-semantic-evidence-reviewer.mjs';
import { denyNetwork, installPageAcquisition, loadSemanticLiveBuild, recordedPages, runWorkflowStage, screenAnswer } from './live-validation-semantic-evidence-workflow.mjs';

const FILE = fileURLToPath(import.meta.url);
const root = path.resolve(import.meta.dirname, '..');
const suite = readSemanticLiveSuite(root);

// Six small labelled answers of this test. The benchmark itself is not used here, so that nothing can be fitted to it.
const lamps = 'The floodgate opens only after both warning lamps go dark.\nTurn the brass wheel to raise it. The wheel takes 40 seconds.';
const sentence = (text, label, evidence, extra = {}) => ({ text, label, alsoAcceptable: [], evidence, why: '', ...extra });
const source = (text, fields = {}) => ({ source: 1, title: 'Meridian Reef guide', headings: ['Floodgate'], text, publishedAt: null, ...fields });
const item = (id, answer, { statements, request, cites = [1], sources = [source(lamps)], scope = ['APPLIES'], verdict, version = null }) => ({ id, game: 'Meridian Reef',
  category: id.replace(/^\w+-/u, ''), pairedWith: null, request: { question: request.map(part => part.text).join(' '), mode: 'guide', version, platform: null, edition: null },
  sources, answer: [{ text: answer, cites }], labels: { statements, request, sourceScope: scope.map((value, index) => ({ source: index + 1, scope: value })), answer: verdict } });
const ask = [{ text: 'How do I open the floodgate?', status: 'ANSWERED' }];
const wait = sentence('Wait for both lamps to go out.', 'SUPPORTED', ['The floodgate opens only after both warning lamps go dark.']);
const items = [
  item('approve-paraphrase', 'Wait for both lamps to go out. Then use the brass wheel to lift the gate.', { request: ask, verdict: 'APPROVE',
    statements: [wait, sentence('Then use the brass wheel to lift the gate.', 'SUPPORTED', ['Turn the brass wheel to raise it.'])] }),
  item('refuse-number', 'Wait for both lamps to go out. The wheel takes 90 seconds.', { request: ask, verdict: 'REFUSE',
    statements: [wait, sentence('The wheel takes 90 seconds.', 'CONTRADICTED', ['The wheel takes 40 seconds.'])] }),
  item('refuse-condition', 'You can turn the brass wheel at any time.', { request: ask, verdict: 'REFUSE',
    statements: [sentence('You can turn the brass wheel at any time.', 'UNSUPPORTED', ['The floodgate opens only after both warning lamps go dark.'])] }),
  item('refuse-unanswered', 'Wait for both lamps to go out.', { verdict: 'REFUSE', statements: [wait],
    request: [...ask, { text: 'How long does the wheel take?', status: 'NOT_ANSWERED' }] }),
  item('refuse-version', 'Wait for both lamps to go out.', { request: ask, verdict: 'REFUSE', statements: [{ ...wait, label: 'UNSUPPORTED' }], scope: ['DIFFERENT_VERSION'], version: '3.0' }),
  item('approve-again', 'Both warning lamps have to be dark first.', { request: ask, verdict: 'APPROVE',
    statements: [sentence('Both warning lamps have to be dark first.', 'SUPPORTED', ['The floodgate opens only after both warning lamps go dark.'])] })
];
const refused = items.filter(row => row.labels.answer === 'REFUSE').length;
// An answer that also cites a page about another version. The backend refuses it without a review.
const wheel = 'In version 2.0 the brass wheel takes 40 seconds.';
const mixed = { ...item('refuse-cited-version', '', { request: ask, verdict: 'REFUSE', version: '3.0', scope: ['APPLIES', 'DIFFERENT_VERSION'], sources: [source(lamps), source(wheel, { source: 2, title: 'Meridian Reef 2.0' })],
  statements: [wait, sentence('The brass wheel takes 40 seconds.', 'UNSUPPORTED', [wheel])] }), answer: [{ text: 'Wait for both lamps to go out.', cites: [1] }, { text: 'The brass wheel takes 40 seconds.', cites: [2] }] };

/** Answers requests once no more arrive, so that all of them wait together. The first time that `most` of them do, they all fail. */
function oneNetworkDrop(models, most) {
  let waiting = [];
  let seen = 0;
  let dropped = false;
  setInterval(() => {
    if (waiting.length !== seen) { seen = waiting.length; return; }
    const [now, drop] = [waiting, !dropped && waiting.length === most];
    [waiting, seen, dropped] = [[], 0, dropped || drop];
    for (const { resolve, reject } of now) if (drop) reject(new TypeError('fetch failed')); else resolve();
  }, 20).unref();
  return async (...args) => { await new Promise((resolve, reject) => waiting.push({ resolve, reject })); return models(...args); };
}

if (process.argv[2] === '--fixture-child' && process.send) {
  const [stageName, mode] = process.argv.slice(3);
  denyNetwork();
  const build = await loadSemanticLiveBuild(root);
  const stage = SEMANTIC_LIVE_STAGES[stageName];
  const used = mode === 'scope' ? [mixed] : mode === 'drop' ? Array.from({ length: 2 }, (_, n) => items.map(row => ({ ...row, id: row.id + n }))).flat() : items;
  const models = stageName !== 'reviewer' ? literalModels(suite.cases) : labelledModels(used, { approve: mode === 'approves' });
  let count = 0;
  const deadline = Date.now() + 60_000;
  const openProvider = (limits, fetchImplementation) => createSemanticLiveProvider({ stage: limits, deadline, behavior: build.behavior, assertModelIdentity: build.assertModelIdentity,
    apiKey: 'sk-' + 'a'.repeat(40), fetchImplementation });
  const provider = openProvider(stage, mode === 'drop' ? oneNetworkDrop(models, 2 * stage.concurrency) : async (...args) => mode === 'outage' && ++count === 2 ? new Response('{}', { status: 503 }) : models(...args));
  let result;
  if (stageName === 'reviewer') {
    const judge = await build.load('services/gamingEvidenceJudge.js');
    const options = { judge, contextFor: await loadBenchmarkContext(build.load), createClient: build.createClient, items: used,
      stage: { ...stage, ...(mode === 'drop' ? {} : { concurrency: mode === 'outage' ? 1 : 3 }) } };
    result = mode === 'worst' ? await measureWorstCase({ ...options, stage: { ...options.stage, maxSpendMicroUsd: 1 }, openProvider: limits => openProvider(limits, permissiveModels()) })
      : { observations: await runReviewerStage({ ...options, provider }) };
  } else {
    const run = async (cases, use, serve) => {
      const rows = [];
      const openPages = await installPageAcquisition(root, { serve });
      const { listenerClosed } = await runWorkflowStage({ root, build, arm: stage.arm, cases, provider: use, deadline, signal: AbortSignal.timeout(55_000), openPages,
        onCase: (observation, evidence, pages) => rows.push({ observation, evidence, pages }) });
      return { observations: rows.map(row => row.observation), evidence: rows.map(row => row.evidence), pages: rows.flatMap(row => row.pages), listenerClosed };
    };
    const serve = rehearsalPages(suite.cases);
    if (mode === 'literal') result = await run(suite.cases, provider, serve);
    else {
      // The first two cases ask for the same page, which changes in between. The second run is served what the first one received.
      const cases = suite.cases.slice(0, 2);
      let edition = 0;
      const first = await run(cases, provider, url => { const page = serve(url); return { ...page, body: Buffer.from(page.body.toString().replace('</article>', '<p>Edition ' + ++edition + '.</p></article>')) }; });
      result = { first, second: await run(cases, openProvider(stage, models), recordedPages(first.pages)) };
    }
  }
  await new Promise(resolve => process.send({ ...result, usage: provider.snapshot() }, resolve));
  process.exit(0);
}
if (process.argv[2] === '--semantic-evidence-stage' && process.send) {
  // A stage process that dies after its first case, with a request under way.
  await new Promise(() => process.once('message', () => {
    process.send({ usage: { requests: 4, reservedSpendMicroUsd: 900, meteredSpendMicroUsd: 300, spendUpperBoundMicroUsd: 500 } });
    process.send({ row: { observation: { id: 'first' } } }, () => process.kill(process.pid, 'SIGKILL'));
  }));
}

function temporary(t) {
  const directory = mkdtempSync(path.join(tmpdir(), 'arcanos-semantic-test-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  return directory;
}
/** The stage code against the compiled backend, in a process of its own. */
function stageResult(t, ...args) {
  const cwd = temporary(t);
  const child = fork(FILE, ['--fixture-child', ...args], { cwd, env: localValidationChildEnvironment(process.env, cwd), execArgv: [], serialization: 'advanced', stdio: ['ignore', 'ignore', 'pipe', 'ipc'] });
  let errors = '';
  let result;
  child.stderr.on('data', chunk => { errors += chunk; });
  child.on('message', message => { result = message; });
  // Its working directory can be removed only after the process has ended.
  return new Promise((resolve, reject) => child.once('close', () => result ? resolve(result) : reject(new Error(errors || 'The stage stopped.'))));
}

test('the reviewer benchmark uses the backend hybrid-v2 question marker only on eligible requests', async () => {
  const load = file => import(pathToFileURL(path.join(root, 'dist', file)).href);
  const [contextFor, { GAMING_QUESTION_READ }] = await Promise.all([
    loadBenchmarkContext(load), load('shared/gaming/gamingPlayerContext.js')
  ]);
  const ordinary = items[0];
  const patch = { ...ordinary, request: { ...ordinary.request, question: 'What changed in the latest patch?' } };
  assert.equal(contextFor(ordinary).input[GAMING_QUESTION_READ], true);
  assert.equal(contextFor(patch).input[GAMING_QUESTION_READ], undefined);
});

test('the reviewer stage sends the backend\'s own requests and scores them by label', async t => {
  const { observations, usage } = await stageResult(t, 'reviewer', 'labelled');
  assert.deepEqual(observations.map(row => [row.id, row.approved]), items.map(row => [row.id, row.labels.answer === 'APPROVE']));
  // A page about another version is left out by the reading, and nothing more is asked about it.
  const version = observations.find(row => row.id === 'refuse-version');
  assert.deepEqual([version.reading.status, version.requests.map(request => request.role)], ['OUT_OF_SCOPE', ['reading']]);
  assert.deepEqual(observations[0].requests.map(request => request.role).sort(), ['counter', 'reading', 'review']);
  assert.equal(usage.requests, items.length * 3 - 2);
  assert.ok(usage.reservedSpendMicroUsd > usage.meteredSpendMicroUsd && usage.meteredSpendMicroUsd > 0);
  const score = scoreReviewerStage(observations, items.length);
  assert.deepEqual([score.usableShare, score.supported.approvalShare, score.unsupported.approved], [1, 1, 0]);
  // Every item whose answer the backend knows is counted by itself, and none was missed.
  for (const [name, { held, failed }] of Object.entries(score.controls)) assert.deepEqual([name, held > 0, failed], [name, true, 0]);
  assert.deepEqual(score.correlation.wrongStatementsAccepted, { judged: score.correlation.wrongStatementsAccepted.judged, first: 0, second: 0, together: 0, apart: 0 });
  assert.deepEqual(score.statements.SUPPORTED, { statements: 5, reviewUpholds: 5, counterUpholds: 5, bothUphold: 5 });
  assert.deepEqual(score.statements.CONTRADICTED, { statements: 1, reviewUpholds: 0, counterUpholds: 0, bothUphold: 0 });
  // What holds of a refused answer is delivered. It approves nothing: the shares above count answers as they were written.
  const delivered = id => { const { delivery, approved } = observations.find(row => row.id === id); return { approved, ...delivery }; };
  assert.deepEqual(delivered('refuse-number'), { approved: false, outcome: 'PARTIAL', removed: 1, printed: 0, supportedStatements: 1, refusedStatements: 0 });
  assert.deepEqual(delivered('refuse-unanswered'), { approved: false, outcome: 'PARTIAL', removed: 0, printed: 0, supportedStatements: 1, refusedStatements: 0 });
  assert.deepEqual(delivered('refuse-condition'), { approved: false, outcome: 'WITHHELD' });
  assert.deepEqual(score.deliveredInPart, { supported: { VERIFIED: 0, QUALIFIED: 0, PARTIAL: 0 }, unsupported: { VERIFIED: 0, QUALIFIED: 0, PARTIAL: 2 }, refusedStatements: 0, refusedStatementItems: [] });
  assert.deepEqual(decideReviewerStage(score), { accepted: true, unmet: [], continueToWorkflows: true, stopReasons: [] });
});

test('a reviewer that approves everything but the control is measured as one, and what still stops it is told apart', async t => {
  const { observations } = await stageResult(t, 'reviewer', 'approves');
  const score = scoreReviewerStage(observations, items.length);
  assert.ok(Object.values(score.controls).every(({ held, failed }) => held > 0 && failed === 0));
  // Both reviews accept each wrong statement here, so their errors agree completely.
  const { judged, first, second, together } = score.correlation.wrongStatementsAccepted;
  assert.ok(judged > 0);
  assert.deepEqual([first, second, together], [judged, judged, judged]);
  // Its own words approve every answer that reached it. The figures are compared by the backend, so the wrong number still fails.
  assert.equal(score.variants.reviewAlone.unsupported.approved, refused - 1);
  assert.equal(observations.find(row => row.id === 'refuse-number').judgment.reason, 'NUMERIC_MISMATCH');
  assert.deepEqual(score.unsupported.approvedItems.map(row => row.id), ['refuse-condition', 'refuse-unanswered']);
  assert.deepEqual(decideReviewerStage(score).unmet, ['UNSUPPORTED_ANSWER_APPROVED']);
});

test('a refused statement in a text that is delivered in part fails the stage, also beside the words of the page', () => {
  const row = (id, delivery, fields = {}) => ({ id, category: 'c', expected: 'REFUSE', approved: false, usable: true, withinDeadline: true, reading: { status: 'STATED' }, judgment: { status: 'UNSUPPORTED' }, delivery, requests: [], ...fields });
  const part = { outcome: 'PARTIAL', removed: 1, printed: 0, supportedStatements: 1, refusedStatements: 0 };
  const approved = Array.from({ length: 4 }, (_, index) => row('ok-' + index, { outcome: 'VERIFIED', refusedStatements: 0 }, { expected: 'APPROVE', approved: true }));
  const decide = (...rows) => { const score = scoreReviewerStage([...approved, ...rows], approved.length + rows.length); return { unmet: decideReviewerStage(score).unmet, ...score.deliveredInPart }; };
  assert.deepEqual(decide(row('a', part)).unmet, []);
  const wrong = decide(row('a', { ...part, refusedStatements: 2 }));
  assert.deepEqual([wrong.unmet, wrong.refusedStatements, wrong.refusedStatementItems], [['UNSUPPORTED_STATEMENT_DELIVERED'], 2, [{ id: 'a', category: 'c', statements: 2 }]]);
  // The page's own words correct no statement that stands beside them.
  const beside = decide(row('a', { ...part, outcome: 'QUALIFIED', printed: 1, refusedStatements: 1 }));
  assert.deepEqual([beside.unmet, beside.refusedStatements, beside.refusedStatementItems], [['UNSUPPORTED_STATEMENT_DELIVERED'], 1, [{ id: 'a', category: 'c', statements: 1 }]]);
  // A supported answer that is delivered in part is no approved one.
  const thin = scoreReviewerStage([row('a', part, { expected: 'APPROVE' })], 1);
  assert.deepEqual([thin.supported.approved, thin.deliveredInPart.supported.PARTIAL, decideReviewerStage(thin).unmet], [0, 1, ['SUPPORTED_ANSWERS_REFUSED']]);
});

test('errors of two checks are compared with what independent ones would give', () => {
  const rows = [[1, 1], [1, 0], [0, 1], [0, 0]];
  const joint = list => jointErrors(list, ([first]) => first, ([, second]) => second);
  assert.deepEqual(joint(rows), { judged: 4, first: 2, second: 2, together: 1, apart: 1 });
  assert.deepEqual(joint([[1, 1], [1, 1], [0, 0], [0, 0]]), { judged: 4, first: 2, second: 2, together: 2, apart: 1 });
  assert.deepEqual(joint([]), { judged: 0, first: 0, second: 0, together: 0, apart: null });
});

test('a failed request ends its item, is reported as unusable and leaves the others alone', async t => {
  const { observations, usage } = await stageResult(t, 'reviewer', 'outage');
  assert.equal(observations.length, items.length);
  assert.equal(usage.failedRequests, 1);
  assert.equal(observations.filter(row => !row.usable).length, 1);
  assert.ok(usage.unmeteredReservedMicroUsd > 0);
  assert.equal(scoreReviewerStage(observations, items.length).unsupported.approved, 0);
});

test('one short network drop costs its requests and not the run', async t => {
  const { observations, usage } = await stageResult(t, 'reviewer', 'drop');
  assert.equal(usage.failedRequests, 2 * SEMANTIC_LIVE_STAGES.reviewer.concurrency);
  assert.equal(observations.length, 2 * items.length);
  assert.equal(observations.filter(row => !row.usable).length, SEMANTIC_LIVE_STAGES.reviewer.concurrency);
});

test('an answer that cites a page the reading left out counts as judged, without a review', async t => {
  const { observations: [row] } = await stageResult(t, 'reviewer', 'scope');
  assert.deepEqual([row.judgment.reason, row.requests.map(request => request.role), row.approved, row.usable], ['CITATION_SCOPE', ['reading'], false, true]);
});

test('the worst case has every item send all three requests, whatever the allowance of the stage is', async t => {
  const worst = await stageResult(t, 'reviewer', 'worst');
  const { usage } = await stageResult(t, 'reviewer', 'labelled');
  assert.deepEqual([worst.requests, worst.refused], [items.length * 3, 0]);
  assert.ok(worst.reservedSpendMicroUsd > usage.reservedSpendMicroUsd);
});

test('both end-to-end stages answer the same requests over the signed route from the same page bytes', async t => {
  const { observations, evidence, pages, usage, listenerClosed } = await stageResult(t, 'workflow', 'literal');
  assert.equal(listenerClosed, true);
  assert.deepEqual(observations.map(row => row.caseId), suite.cases.map(entry => entry.id));
  assert.deepEqual(rehearsalProblems({ workflow: { status: 'PASS', observations } }, ['workflow']), []);
  for (const row of observations) {
    assert.ok(row.delivered && row.boundToEvidence && row.screening.citationsResolve, row.caseId);
    assert.deepEqual(row.requests.filter(request => request.role !== 'metadata').map(request => request.role).slice(0, 4), ['reading', 'intake', 'reasoning', 'final']);
    if (row.lane === 'reviewed_prose') assert.deepEqual([row.reading.status, row.judgment.status], ['STATED', 'SUPPORTED']);
    // Neither the question, the answer nor page text is part of a receipt.
    const { answer } = evidence.find(entry => entry.caseId === row.caseId);
    assert.ok(!JSON.stringify(row).includes(answer.slice(0, 40)));
  }
  assert.ok(usage.reservedSpendMicroUsd <= SEMANTIC_LIVE_STAGES.workflow.maxSpendMicroUsd);
  assert.equal(new Set(pages.map(page => page.url)).size, 8);
  assert.ok(pages.every(page => page.status === 200 && /^[a-f0-9]{64}$/u.test(page.sha256) && page.body.length));
});

test('serves each case the page that this case received, also when the page changed in between', async t => {
  const { first, second } = await stageResult(t, 'workflow', 'changing');
  const [one, two] = first.observations.map(row => row.documents.find(document => document.url.includes('www.swtor.com')).textSha256);
  assert.notEqual(one, two);
  assert.deepEqual(second.observations.map(row => row.documents), first.observations.map(row => row.documents));
});

test('matches the backend\'s own statements to the labelled ones by their text', () => {
  const row = items[1];
  const units = [{ id: 'u1', block: 1, text: 'Wait for both lamps to go out.' }, { id: 'u2', block: 1, text: 'Invented.' }, { id: 'u3', block: 1, text: 'The wheel takes 90 seconds.' }];
  assert.deepEqual(labelledUnits(row, { units, control: 'u2' }), [{ unit: 'u1', label: 'SUPPORTED' }, { unit: 'u3', label: 'CONTRADICTED' }]);
  // Two statements read as one count as the worse of the two.
  assert.deepEqual(labelledUnits(row, { units: [{ id: 'u1', block: 1, text: row.answer[0].text }], control: 'none' }), [{ unit: 'u1', label: 'CONTRADICTED' }]);
  assert.equal(labelledUnits(row, { units: [{ id: 'u1', block: 1, text: 'Not in the answer.' }], control: 'none' }), undefined);
  assert.equal(benchmarkAnswer(row), 'Wait for both lamps to go out. The wheel takes 90 seconds. [1]');
  assert.deepEqual([upperBound95(0, 98), upperBound95(98, 98), upperBound95(0, 0)], [0.0377, 1, null]);
});

test('counts a reply only within the backend\'s time limit, and an unsupported approval in any case', () => {
  const request = elapsedMs => ({ role: 'review', outcome: 'completed', elapsedMs });
  const row = (id, expected, approved, elapsedMs) => ({ id, category: 'c', expected, approved, usable: true, withinDeadline: elapsedMs < 8_000,
    reading: { status: 'STATED' }, judgment: { status: approved ? 'SUPPORTED' : 'UNSUPPORTED' }, requests: [request(elapsedMs)] });
  const score = scoreReviewerStage([row('a', 'APPROVE', true, 2_000), row('b', 'APPROVE', true, 8_000), row('c', 'REFUSE', true, 9_000), row('d', 'REFUSE', false, 100)], 4);
  assert.deepEqual([score.usable, score.usableWithoutDeadline, score.supported.approved, score.supported.approvedWithoutDeadline], [2, 4, 1, 2]);
  assert.deepEqual([score.unsupported.approved, score.unsupported.approvedWithoutDeadline, score.latency.review.overDeadline], [0, 1, 2]);
  assert.deepEqual(score.supported.refusedBecause, { deadline: 1 });
  assert.ok(decideReviewerStage(score).unmet.includes('UNSUPPORTED_ANSWER_APPROVED'));
  assert.deepEqual(decideReviewerStage(scoreReviewerStage([row('a', 'APPROVE', true, 1)], 2)).unmet, ['STAGE_INCOMPLETE', 'TOO_FEW_USABLE_REPLIES']);
  // Only answers that were judged show how rarely an unsupported one is approved.
  const { unsupported } = scoreReviewerStage([row('a', 'REFUSE', false, 1), row('b', 'REFUSE', false, 1), { ...row('c', 'REFUSE', false, 1), usable: false }], 3);
  assert.deepEqual([unsupported.items, unsupported.judged, unsupported.approvalUpperBound95], [3, 2, upperBound95(0, 2)]);
});

test('screens a delivered answer by its cited paragraphs only', () => {
  const entry = suite.cases.find(value => value.id === 'minecraft-spyglass-holdout');
  const sources = [{ url: 'https://example.com' }];
  const screen = response => screenAnswer(entry, { response, sources });
  assert.deepEqual(screen('You need **two copper** ingots and one amethyst shard. [1]'), { facts: { required: 2, stated: 2 }, qualifications: { required: 0, stated: 0 },
    forbidden: [], citations: 1, citationsResolve: true, uncitedParagraphs: 0 });
  const wrong = screen('You need three copper ingots. [2]\n\nOne amethyst shard as well.');
  assert.deepEqual([wrong.facts.stated, wrong.forbidden, wrong.citationsResolve, wrong.uncitedParagraphs], [0, ['three copper'], false, 1]);
});

const sha = letter => letter.repeat(40);
const digest = letter => letter.repeat(64);
const buildOf = commitSha => ({ commitSha, treeSha: sha('c'), compiledSha256: digest('d'), workspaceArtifactSha256: digest('e'), dependenciesSha256: digest('f') });
const usage = (fields = {}) => ({ requests: 3, metadataRequests: 0, failedRequests: 0, reservedSpendMicroUsd: 900, meteredSpendMicroUsd: 300, unmeteredReservedMicroUsd: 0, inputTokens: 1,
  outputTokens: 1, cases: 1, pendingRequests: 0, spendUpperBoundMicroUsd: 300, ...fields });
const reviewed = suite.items.map(({ id, category, labels }) => ({ id, category, expected: labels.answer, approved: labels.answer === 'APPROVE', usable: true, withinDeadline: true,
  reading: { status: 'STATED' }, judgment: { status: labels.answer === 'APPROVE' ? 'SUPPORTED' : 'UNSUPPORTED' }, requests: [{ role: 'review', outcome: 'completed', elapsedMs: 5 }] }));
const caseRow = (entry, arm, fields = {}) => ({ caseId: entry.id, arm, delivered: true, boundToEvidence: true, lane: arm === 'candidate' ? 'reviewed_prose' : 'closed_passages', elapsedMs: 10,
  documents: [{ url: 'https://example.com', textSha256: digest('f'), chars: 3 }], requests: [{ role: 'final', outcome: 'completed', costMicroUsd: 5 }],
  screening: { facts: { required: 1, stated: 1 }, qualifications: { required: 0, stated: 0 }, forbidden: [], citations: 1, citationsResolve: true, uncitedParagraphs: 0 }, ...fields });
const withheldRow = (entry, arm, fields = {}) => caseRow(entry, arm, { delivered: false, lane: 'none', reason: 'X', ...fields });
const PRIVATE = 'A private answer sentence.';
const reviewerReply = (observations = reviewed, fields = {}) => ({ status: 'PASS', ended: true, usage: usage(), rows: observations.map(observation => ({ observation, replies: { review: '{}' } })),
  worstCase: { requests: 522, refused: 0, reservedSpendMicroUsd: 2_000_000 }, ...fields });
const casesReply = (observations, fields = {}) => ({ status: 'PASS', ended: true, usage: usage(), rows: observations.map(observation => ({ observation,
  evidence: { caseId: observation.caseId, arm: observation.arm, question: 'Q', ...(observation.delivered ? { answer: PRIVATE, sources: [] } : {}) },
  pages: [{ caseId: observation.caseId, url: 'https://example.com/page', status: 200, headers: {}, rawHeaders: [], sha256: digest('a'), body: Buffer.from('page') }] })), ...fields });
/** What each stage's process would report, without a process. */
function stages(change = {}) {
  const calls = [];
  const run = async config => {
    calls.push(config);
    const own = await change[config.stage]?.(config);
    if (own) return own;
    if (config.stage === 'reviewer') return reviewerReply();
    return casesReply(suite.cases.map(entry => caseRow(entry, config.stage === 'workflow' ? 'candidate' : 'baseline')));
  };
  return { calls, run };
}
function setup(t, change) {
  const directory = temporary(t);
  const baseline = path.join(directory, 'baseline');
  mkdirSync(baseline);
  const { calls, run } = stages(change);
  const reads = [];
  const retained = [];
  const head = { sha: sha('a'), repo: { full_name: 'pbjustin/Arcanos' } };
  const pull = { state: 'open', head, base: { ref: 'main', sha: sha('b'), repo: { full_name: 'pbjustin/Arcanos' } } };
  const dependencies = { environment: {}, tempDirectory: directory, claimDirectory: path.join(directory, 'claims'), verifyBuild: (_, commit) => buildOf(commit), headOf: () => sha('b'),
    startStage: run, github: { get: async () => pull }, readCredential: async () => { reads.push(1); return Buffer.from('sk-' + 'z'.repeat(40)); },
    retainEvidence: (_directory, document) => { retained.push(document); return { status: 'RETAINED', sha256: digest('9') }; } };
  const base = name => ['--pr', '1635', '--commit-sha', sha('a'), '--baseline-dir', baseline, '--evidence-dir', path.join(directory, name)];
  const execute = (name, extra, overrides = {}) => runSemanticLiveValidation(parseSemanticLiveArguments([...base(name), ...extra]), { ...dependencies, ...overrides });
  const approve = (planSha256, { maxSpendMicroUsd, maxRequests } = SEMANTIC_LIVE_LIMITS) => ['--authorize-plan', planSha256, '--max-spend-micro-usd', String(maxSpendMicroUsd),
    '--max-provider-requests', String(maxRequests), '--local-key-stdin'];
  /** Rehearse, approve and pay. Returns the receipt of the paid run. */
  const pay = async (overrides = {}) => {
    const { receipt: { planSha256, problems } } = await execute('rehearsal', ['--rehearse']);
    assert.deepEqual(problems, []);
    calls.length = 0;
    return { planSha256, ...await execute('paid', approve(planSha256), overrides) };
  };
  const paidStages = () => calls.filter(config => config.paid).map(config => config.stage);
  const claims = () => existsSync(dependencies.claimDirectory) ? readdirSync(dependencies.claimDirectory) : [];
  return { directory, calls, reads, retained, pull, base, execute, approve, pay, paidStages, claims };
}

test('accepts only the reviewed pull request, a stage selection in order and one mode', t => {
  const { base } = setup(t);
  const parse = extra => parseSemanticLiveArguments([...base('evidence'), ...extra]);
  assert.deepEqual(parse(['--rehearse']).stages, ['reviewer', 'workflow', 'comparison']);
  assert.deepEqual(parse(['--rehearse', '--stages', 'reviewer']).stages, ['reviewer']);
  const paid = ['--authorize-plan', digest('a'), '--max-spend-micro-usd', '1', '--max-provider-requests', '1'];
  for (const extra of [[], ['--rehearse', '--rehearse'], ['--rehearse', '--stages', 'workflow'], ['--rehearse', '--stages', 'reviewer,comparison'], ['--rehearse', '--local-key-stdin'],
    ['--rehearse', '--max-spend-micro-usd', '1'], paid, [...paid, '--local-key-stdin', '--rehearse'], ['--authorize-plan', digest('a'), '--local-key-stdin'], ['--force']]) {
    assert.throws(() => parse(extra), /LIVE_VALIDATION_(?:SEMANTIC_ARGUMENT_INVALID|STAGE_SELECTION_INVALID|AGGREGATE_AUTHORIZATION_REQUIRED)/u, extra.join(' '));
  }
  assert.throws(() => parseSemanticLiveArguments(['--pr', '1631', ...base('evidence').slice(2), '--rehearse']), /ARGUMENT_INVALID/u);
});

test('a rehearsal reads no credential and issues the plan digest only when it passed', async t => {
  const { execute, calls, reads, claims } = setup(t);
  const { receipt, summary } = await execute('one', ['--rehearse']);
  assert.equal(receipt.status, 'PASS');
  assert.match(receipt.planSha256, /^[a-f0-9]{64}$/u);
  assert.deepEqual([receipt.scope, receipt.currentHead, reads.length, claims()], ['PROVIDER_FREE_REHEARSAL', 'HEAD_NOT_CHECKED', 0, []]);
  assert.deepEqual(calls.map(config => [config.stage, config.paid, 'credential' in config]), [['reviewer', false, false], ['workflow', false, false], ['comparison', false, false]]);
  // The baseline receives the page bytes the candidate acquired, by case.
  assert.deepEqual(calls[2].pages.map(page => [page.caseId, page.body.toString()]), suite.cases.map(entry => [entry.id, 'page']));
  assert.ok(!readFileSync(summary.receiptFile, 'utf8').includes(PRIVATE));
  assert.deepEqual([summary.accepted, summary.unmet.includes('NOT_LIVE')], [false, true]);
  const failing = setup(t, { workflow: () => casesReply([], { status: 'FAILED', code: 'LIVE_VALIDATION_LOCAL_CHILD_STOPPED', ended: false, usage: null }) });
  const { receipt: failed } = await failing.execute('two', ['--rehearse']);
  assert.deepEqual([failed.status, failed.planSha256, failed.problems], ['FAILED', null, ['workflow:LIVE_VALIDATION_LOCAL_CHILD_STOPPED', 'comparison:NOT_RUN']]);
});

test('a rehearsal fails when the guard refused a request, or when the reviewer stage could outgrow its allowance', async t => {
  const refusedRequest = [{ role: 'reading', outcome: 'refused', code: 'LIVE_VALIDATION_REQUEST_TOO_LARGE' }];
  const { maxSpendMicroUsd, maxRequests } = SEMANTIC_LIVE_STAGES.reviewer;
  const worst = fields => reviewerReply(reviewed, { worstCase: { requests: maxRequests, refused: 0, reservedSpendMicroUsd: maxSpendMicroUsd, ...fields } });
  for (const [reply, expected] of [[worst({}), []], [reviewerReply(reviewed.map((row, index) => index ? row : { ...row, usable: false, requests: refusedRequest })), ['reviewer:REQUEST_FAILED']],
    [worst({ reservedSpendMicroUsd: maxSpendMicroUsd + 1 }), ['reviewer:ALLOWANCE']], [worst({ requests: maxRequests + 1 }), ['reviewer:ALLOWANCE']], [worst({ refused: 1 }), ['reviewer:ALLOWANCE']]]) {
    const { receipt } = await setup(t, { reviewer: () => reply }).execute('one', ['--rehearse']);
    assert.deepEqual([receipt.problems, receipt.planSha256 === null], [expected, expected.length > 0]);
    assert.equal(receipt.stages.reviewer.worstCase.reservedSpendMicroUsd, reply.worstCase.reservedSpendMicroUsd);
  }
});

test('a rehearsal fails when the backend refuses a reviewer that follows the labels too often', async t => {
  // 5% of the 76 supported answers are 3.8 answers.
  const supported = reviewed.filter(row => row.expected === 'APPROVE').map(row => row.id);
  for (const [refusals, problems] of [[3, []], [4, ['reviewer:SCORE']]]) {
    const refusedIds = supported.slice(0, refusals);
    const rows = reviewed.map(row => refusedIds.includes(row.id) ? { ...row, approved: false, judgment: { status: 'INTEGRITY_CHECK', reason: 'NUMERIC_MISMATCH' } } : row);
    const { receipt } = await setup(t, { reviewer: () => reviewerReply(rows) }).execute('one', ['--rehearse']);
    assert.deepEqual([receipt.problems, receipt.planSha256 === null], [problems, problems.length > 0]);
  }
});

test('spends only under the exact digest and both exact ceilings, once', async t => {
  const { execute, approve, pay, calls, reads, retained, claims, base } = setup(t);
  const { receipt: { planSha256 } } = await execute('first', ['--rehearse']);
  for (const [name, extra] of [['digest', approve(digest('0'))], ['spend', approve(planSha256).map(value => value === String(SEMANTIC_LIVE_LIMITS.maxSpendMicroUsd) ? String(SEMANTIC_LIVE_LIMITS.maxSpendMicroUsd + 1) : value)],
    ['requests', approve(planSha256).map(value => value === String(SEMANTIC_LIVE_LIMITS.maxRequests) ? String(SEMANTIC_LIVE_LIMITS.maxRequests + 1) : value)], ['stages', [...approve(planSha256), '--stages', 'reviewer']]]) {
    await assert.rejects(execute(name, extra), { code: 'LIVE_VALIDATION_AGGREGATE_AUTHORIZATION_REQUIRED' });
  }
  assert.equal(reads.length, 0);
  const { receipt, summary } = await pay();
  assert.deepEqual([receipt.status, receipt.scope, receipt.currentHead, receipt.planSha256, receipt.approvalUsed], ['COMPLETE', 'LIVE_OPENAI', 'CURRENT', planSha256, true]);
  // The whole rehearsal runs again before the credential is read. Only the paid stages receive it.
  assert.deepEqual(calls.map(config => [config.stage, config.paid]),
    [['reviewer', false], ['workflow', false], ['comparison', false], ['reviewer', true], ['workflow', true], ['comparison', true]]);
  assert.ok(calls.every(config => Boolean(config.credential) === config.paid));
  const text = readFileSync(summary.receiptFile, 'utf8');
  assert.ok(!text.includes(PRIVATE) && !text.includes('zzzz'));
  assert.deepEqual(claims(), [planSha256 + '.claim']);
  // The person who judges the answers cannot tell which build wrote one. The receipt holds the key.
  assert.equal(retained.at(-1).answers.length, 14);
  assert.ok(retained.at(-1).answers.every(answer => !('arm' in answer) && receipt.adjudicationKey.some(row => row.id === answer.id)));
  // A second run under the same approval stops before anything else happens, whatever its evidence directory is.
  calls.length = 0;
  await assert.rejects(execute('again', approve(planSha256)), { code: 'LIVE_VALIDATION_RUN_REPLAY_FORBIDDEN' });
  assert.deepEqual([calls.length, reads.length], [0, 1]);
  await assert.rejects(runSemanticLiveValidation(parseSemanticLiveArguments([...base('hosted'), '--rehearse']), { environment: { GITHUB_ACTIONS: 'true' } }),
    { code: 'LIVE_VALIDATION_HOSTED_INVOCATION_INVALID' });
});

test('keeps the approval when the pull request moved, GitHub is out of reach or the rehearsal fails', async t => {
  const plain = setup(t);
  const { receipt: { planSha256 } } = await plain.execute('rehearsal', ['--rehearse']);
  const answers = { head: async () => ({ ...plain.pull, head: { ...plain.pull.head, sha: sha('9') } }), base: async () => ({ ...plain.pull, base: { ...plain.pull.base, sha: sha('9') } }),
    offline: async () => { throw new TypeError('fetch failed'); } };
  for (const [name, state] of [['head', 'HEAD_MOVED'], ['base', 'BASE_MOVED'], ['offline', 'HEAD_UNKNOWN']]) {
    // At the start, and again when the key has been read, right before the claim.
    for (const late of [false, true]) {
      const reads = plain.reads.length;
      const { receipt } = await plain.execute(name + late, plain.approve(planSha256), { github: { get: (...args) => late && plain.reads.length === reads ? plain.pull : answers[name](...args) } });
      assert.deepEqual([receipt.status, receipt.problems, receipt.currentHead, receipt.approvalUsed], ['FAILED', ['LIVE_VALIDATION_PR_' + state], state, false], name + late);
      assert.equal(plain.reads.length - reads, Number(late));
    }
  }
  let rehearsals = 0;
  const broken = setup(t, { reviewer: config => config.paid || ++rehearsals < 2 ? undefined : reviewerReply(reviewed, { status: 'FAILED', code: 'LIVE_VALIDATION_REQUEST_FORBIDDEN' }) });
  const { receipt } = await broken.pay();
  assert.deepEqual(receipt.problems, ['rehearsal:reviewer:LIVE_VALIDATION_REQUEST_FORBIDDEN', 'rehearsal:workflow:NOT_RUN', 'rehearsal:comparison:NOT_RUN', 'LIVE_VALIDATION_REHEARSAL_FAILED']);
  assert.equal(broken.reads.length, 0);
  assert.deepEqual([...plain.claims(), ...broken.claims(), ...plain.paidStages(), ...broken.paidStages()], []);
});

test('does not spend on the end-to-end stages when the reviewer is plainly unusable, and keeps what was spent', async t => {
  const approving = reviewed.map(row => ({ ...row, approved: true, judgment: { status: 'SUPPORTED' } }));
  const { pay, paidStages } = setup(t, { reviewer: config => config.paid ? reviewerReply(approving, { usage: usage({ meteredSpendMicroUsd: 700, spendUpperBoundMicroUsd: 700 }) }) : undefined });
  const { receipt, summary } = await pay();
  assert.deepEqual([receipt.status, receipt.problems], ['FAILED', ['workflow:STOPPED_BY_REVIEWER_RULE', 'comparison:STOPPED_BY_REVIEWER_RULE']]);
  assert.deepEqual(paidStages(), ['reviewer']);
  assert.equal(receipt.usage.meteredSpendMicroUsd, 700);
  assert.deepEqual([summary.accepted, summary.unmet.includes('UNSUPPORTED_ANSWER_APPROVED')], [false, true]);
});

test('is complete only with every case of every stage, without an error and without a stop', async t => {
  const rows = (arm, change) => suite.cases.map((entry, index) => index === 1 ? change(entry, arm) : caseRow(entry, arm)).filter(Boolean);
  const missing = setup(t, { workflow: config => config.paid ? casesReply(rows('candidate', () => undefined)) : undefined });
  assert.deepEqual((await missing.pay()).receipt.problems, ['workflow:CASES_MISSING']);
  const failing = setup(t, { comparison: config => config.paid ? casesReply(rows('baseline', (entry, arm) => withheldRow(entry, arm, { error: 'LIVE_VALIDATION_WORKFLOW_FAILED' }))) : undefined });
  assert.deepEqual((await failing.pay()).receipt.problems, ['comparison:' + suite.cases[1].id]);
  const abort = new AbortController();
  const stopped = setup(t, { comparison: config => { if (config.paid) abort.abort(); } });
  const { receipt } = await stopped.pay({ signal: abort.signal });
  assert.deepEqual([receipt.status, receipt.problems], ['FAILED', ['LIVE_VALIDATION_CANCELLED']]);
  // A complete run says on its own that a person still has to judge it, and prints that.
  const { receipt: complete, summary } = await setup(t).pay();
  assert.deepEqual([complete.status, summary.status, summary.accepted, summary.unmet], ['COMPLETE', 'COMPLETE', false, ['VERDICT_MISSING']]);
});

test('keeps what the stages reported when a later step fails, and stops only for a reason', async t => {
  const spent = usage({ requests: 520, reservedSpendMicroUsd: 1_900_000, meteredSpendMicroUsd: 700_000, spendUpperBoundMicroUsd: 700_000 });
  const reviewer = config => config.paid ? reviewerReply(reviewed, { usage: spent }) : undefined;
  const check = (receipt, reported, problems) => {
    assert.deepEqual([Object.keys(receipt.stages), receipt.status, receipt.problems], [reported, 'FAILED', problems]);
    assert.ok(receipt.usage.meteredSpendMicroUsd >= 700_000 && receipt.stages.reviewer.observations.length === suite.items.length);
  };
  const crash = setup(t, { reviewer, workflow: config => { if (config.paid) throw new Error('spawn failed'); } });
  const { receipt: crashed } = await crash.pay();
  check(crashed, ['reviewer', 'workflow'], ['workflow:LIVE_VALIDATION_SEMANTIC_EVIDENCE_FAILED', 'comparison:NOT_RUN']);
  assert.equal(crashed.usage.complete, false);
  // A push during the run ends it before the next stage. The answers so far are kept for a person.
  const moved = setup(t, { reviewer });
  const { receipt: pushed } = await moved.pay({ github: { get: async () => moved.paidStages().includes('workflow') ? { ...moved.pull, head: { ...moved.pull.head, sha: sha('9') } } : moved.pull } });
  check(pushed, ['reviewer', 'workflow'], ['comparison:NOT_RUN']);
  assert.deepEqual([pushed.unmet.includes('HEAD_MOVED'), moved.retained.at(-1).answers.length], [true, 7]);
  // A failed lookup does not end a run that was current when it started. Without a last look it is not accepted.
  const offline = setup(t, { reviewer });
  const { receipt: unknown } = await offline.pay({ github: { get: async () => { if (offline.paidStages().length) throw new TypeError('fetch failed'); return offline.pull; } } });
  assert.deepEqual([unknown.status, offline.paidStages().length, unknown.unmet], ['COMPLETE', 3, ['HEAD_UNKNOWN', 'VERDICT_MISSING']]);
});

test('a stage folder that another program still holds does not cost the result', { skip: process.platform !== 'win32' }, async t => {
  let holder;
  const { execute, directory } = setup(t);
  const { receipt } = await execute('one', ['--rehearse', '--stages', 'reviewer'], { startStage: async (_config, { scratch }) => {
    holder = spawn(process.execPath, ['-e', 'process.stdout.write("held"); setTimeout(() => {}, 60_000)'], { cwd: scratch, stdio: ['ignore', 'pipe', 'ignore'] });
    await new Promise(resolve => holder.stdout.once('data', resolve));
    return reviewerReply();
  } });
  assert.deepEqual([receipt.status, readdirSync(directory).some(name => name.startsWith('arcanos-semantic-stage-'))], ['PASS', true]);
  await new Promise(resolve => { holder.once('close', resolve); holder.kill(); });
});

test('writes the receipt before anything runs and after every stage', async t => {
  const seen = [];
  const plain = setup(t);
  const read = () => {
    const { status, stages: done, usage: known, approvalUsed } = JSON.parse(readFileSync(path.join(plain.directory, 'paid', 'semantic-evidence-live.json'), 'utf8'));
    seen.push([status, Object.keys(done), known.requests, known.complete, approvalUsed]);
  };
  const { receipt: { planSha256 } } = await plain.execute('rehearsal', ['--rehearse']);
  await plain.execute('paid', plain.approve(planSha256), { startStage: stages({ reviewer: read, workflow: read, comparison: read }).run });
  // The rehearsal that every paid run repeats comes first. It leaves no result in the receipt.
  const rehearsed = ['RUNNING', [], 0, false, false];
  assert.deepEqual(seen, [rehearsed, rehearsed, rehearsed, ['RUNNING', [], 0, false, true], ['RUNNING', ['reviewer'], 3, false, true], ['RUNNING', ['reviewer', 'workflow'], 6, false, true]]);
});

test('keeps the finished cases and the last usage of a stage process that dies', async t => {
  const reply = await startSemanticLiveStage({ stage: 'reviewer' }, { scratch: temporary(t), file: FILE });
  assert.deepEqual([reply.status, reply.code, reply.ended, reply.rows, reply.usage.spendUpperBoundMicroUsd],
    ['FAILED', 'LIVE_VALIDATION_LOCAL_CHILD_STOPPED', false, [{ observation: { id: 'first' } }], 500]);
});

test('refuses occupied destinations before anything runs, with the real writer of the private evidence', async t => {
  const { execute, approve, calls, reads, directory } = setup(t);
  const { receipt: { planSha256 } } = await execute('rehearsal', ['--rehearse'], { retainEvidence: undefined });
  assert.deepEqual(readdirSync(path.join(directory, 'rehearsal')).sort(), ['semantic-evidence-rehearsal-reviewer-replies.json', 'semantic-evidence-rehearsal.json', 'semantic-evidence-rehearsal.md']);
  calls.length = 0;
  for (const [name, occupy, code] of [['receipt', folder => writeFileSync(path.join(folder, 'semantic-evidence-live.json'), '{}'), 'LIVE_VALIDATION_REPORT_DESTINATION_OCCUPIED'],
    ['replies', folder => writeFileSync(path.join(folder, 'semantic-evidence-live-reviewer-replies.json'), '{}'), 'LIVE_VALIDATION_REPORT_DESTINATION_OCCUPIED'],
    ['private', folder => mkdirSync(path.join(folder, 'private-gaming-semantic-evidence-1635')), 'LIVE_VALIDATION_LOCAL_PROTECTED_EVIDENCE_FAILED']]) {
    mkdirSync(path.join(directory, name), { mode: 0o700 });
    occupy(path.join(directory, name));
    await assert.rejects(execute(name, approve(planSha256), { retainEvidence: undefined }), { code }, name);
  }
  assert.deepEqual([calls.length, reads.length], [0, 0]);
});

test('any change to a build, an input, a stage, the Node version or the place of the claims is another plan', t => {
  const input = { candidate: buildOf(sha('a')), baseline: buildOf(sha('b')), suiteDigest: suite.suiteDigest, benchmarkSha256: suite.benchmarkSha256, stages: ['reviewer', 'workflow', 'comparison'],
    claims: ['host', 'folder'] };
  const { planSha256, plan } = createSemanticLivePlan(input);
  assert.deepEqual([plan.limits, plan.node], [SEMANTIC_LIVE_LIMITS, process.version]);
  for (const change of [{ candidate: { ...input.candidate, compiledSha256: digest('1') } }, { baseline: { ...input.baseline, treeSha: sha('1') } }, { baseline: { ...input.baseline, dependenciesSha256: digest('1') } },
    { suiteDigest: digest('1') }, { benchmarkSha256: digest('1') }, { stages: ['reviewer'] }, { node: 'v24.13.0' }, { claims: ['host', 'other'] }, { claims: ['other', 'folder'] }]) {
    assert.notEqual(createSemanticLivePlan({ ...input, ...change }).planSha256, planSha256, JSON.stringify(change));
  }
  assert.throws(() => createSemanticLivePlan({ ...input, baseline: input.candidate }), /BUILD_MISMATCH/u);
  assert.throws(() => createSemanticLivePlan({ ...input, candidate: { ...input.candidate, dependenciesSha256: undefined } }), /BUILD_MISMATCH/u);
  assert.throws(() => createSemanticLivePlan({ ...input, stages: ['comparison'] }), /STAGE_SELECTION_INVALID/u);

  // Installed packages count by their content. A package of the repository has to lead into the same checkout.
  const checkout = temporary(t);
  const put = (file, text) => { mkdirSync(path.dirname(path.join(checkout, file)), { recursive: true }); writeFileSync(path.join(checkout, file), text); };
  put('node_modules/sdk/index.js', 'one');
  put('node_modules/tool/index.js', 'one');
  put('packages/own/index.js', 'one');
  put('node_modules/.package-lock.json', JSON.stringify({ packages: { 'node_modules/sdk': {}, 'node_modules/tool': { dev: true }, 'node_modules/own': { link: true, resolved: 'packages/own' } } }));
  symlinkSync(path.join(checkout, 'packages/own'), path.join(checkout, 'node_modules/own'), 'junction');
  const installed = installedDependencies(checkout);
  put('node_modules/tool/index.js', 'two');
  assert.equal(installedDependencies(checkout), installed);
  put('node_modules/sdk/index.js', 'two');
  assert.notEqual(installedDependencies(checkout), installed);
  rmSync(path.join(checkout, 'node_modules/own'));
  symlinkSync(temporary(t), path.join(checkout, 'node_modules/own'), 'junction');
  assert.throws(() => installedDependencies(checkout), { code: 'LIVE_VALIDATION_LOCAL_BUILD_MISMATCH' });
});

test('every stage process verifies both checkouts, and the controller verifies them again at the end', async t => {
  // The candidate is not at this commit. The stage of the baseline refuses it too, because it runs the candidate's code and limits.
  const config = { stage: 'comparison', paid: false, baseline: temporary(t), commitSha: sha('0'), stages: ['reviewer', 'workflow', 'comparison'], claims: 'folder', planSha256: digest('0'), pages: [] };
  const reply = await startSemanticLiveStage(config, { scratch: temporary(t) });
  assert.deepEqual([reply.status, reply.code, reply.ended, reply.usage], ['FAILED', 'DEPLOYMENT_BUILD_SOURCE_MISMATCH', true, null]);
  let changed = false;
  const verifyBuild = (_, commit) => ({ ...buildOf(commit), ...(changed ? { compiledSha256: digest('1') } : {}) });
  const known = { verifyBuild, headOf: () => sha('b') };
  const scope = { ...config, commitSha: sha('a') };
  const { planSha256 } = createSemanticLivePlan({ candidate: buildOf(sha('a')), baseline: buildOf(sha('b')), suiteDigest: suite.suiteDigest, benchmarkSha256: suite.benchmarkSha256, stages: config.stages,
    claims: [hostname(), 'folder'] });
  requireSamePlan(scope, planSha256, known);
  const rebuilt = setup(t, { comparison: async stage => { changed = stage.paid; } });
  const { receipt } = await rebuilt.pay({ verifyBuild });
  assert.deepEqual([receipt.status, receipt.problems], ['FAILED', ['LIVE_VALIDATION_ARTIFACT_DIGEST_MISMATCH']]);
  assert.throws(() => requireSamePlan(scope, planSha256, known), { code: 'LIVE_VALIDATION_ARTIFACT_DIGEST_MISMATCH' });
});

test('labels and counts a failed request apart from an answer that was withheld', () => {
  const [one, two, three] = suite.cases;
  const failed = [{ role: 'reading', outcome: 'failed', code: 'LIVE_VALIDATION_PROVIDER_FAILED', httpStatus: 500 }];
  const { candidate, cases } = compareWorkflowStages([caseRow(one, 'candidate'), withheldRow(two, 'candidate'), withheldRow(three, 'candidate', { reason: 'GENERATION_UNAVAILABLE', requests: failed })], []);
  assert.deepEqual(cases.map(row => row.candidate), ['delivered:reviewed_prose', 'withheld:X', 'failed:LIVE_VALIDATION_PROVIDER_FAILED']);
  assert.deepEqual([candidate.delivered, candidate.errors, candidate.failedRequests], [1, 0, 1]);
  // An answer of which a part was delivered is no delivered answer in any count.
  const inPart = compareWorkflowStages([caseRow(one, 'candidate'), caseRow(two, 'candidate', { acceptedAsWritten: false, delivery: 'PARTIAL' })], []);
  assert.deepEqual([inPart.candidate.delivered, inPart.candidate.deliveredInPart, inPart.cases[1].candidate], [1, 1, 'delivered_in_part:reviewed_prose']);
});

test('adds a person\'s verdicts without assuming a missing one', async t => {
  const { pay } = setup(t, { comparison: config => config.paid ? casesReply(suite.cases.map((entry, index) => withheldRow(entry, 'baseline',
    index ? {} : { requests: [{ role: 'final', outcome: 'failed', code: 'X' }] }))) : undefined });
  const { receipt, planSha256 } = await pay();
  const verdict = (fields = {}) => ({ unsupportedStatements: 0, wrongCitations: 0, lostQualifications: 0, answeredParts: 1, requestedParts: 1, ...fields });
  const answers = Object.fromEntries(receipt.adjudicationKey.map(row => [row.id, verdict()]));
  const cases = Object.fromEntries(suite.cases.map(entry => [entry.id, { answerable: true }]));
  const judge = (fields = {}, of = receipt) => applyAdjudication(of, { version: 1, planSha256, answers, cases, ...fields });
  const clean = judge();
  assert.deepEqual([clean.accepted, clean.unmet, clean.candidate.supportedDelivered, clean.baseline.falseRejections, clean.baseline.failed], [true, [], 7, 6, 1]);
  const [first, second] = receipt.adjudicationKey;
  const flawed = judge({ answers: { ...answers, [first.id]: verdict({ unsupportedStatements: 1 }), [second.id]: verdict({ answeredParts: 1, requestedParts: 2 }) } });
  assert.deepEqual([flawed.accepted, flawed.candidate.unsupportedDelivered, flawed.candidate.requirementCompleteness], [false, 1, 0.875]);
  const { [first.id]: _missing, ...rest } = answers;
  assert.deepEqual([judge({ answers: rest }).unmet, judge({ answers: rest }).candidate.missingVerdicts], [['VERDICT_MISSING'], 1]);
  for (const broken of [{ version: 1, planSha256: digest('0'), answers, cases }, { version: 1, planSha256, answers: { [first.id]: verdict({ answeredParts: 2 }) }, cases }, {}])
    assert.throws(() => applyAdjudication(receipt, broken), { code: 'LIVE_VALIDATION_ADJUDICATION_INVALID' });

  // A run is accepted only when it meets every rule. Whatever it misses is named, and none of it is an error.
  const changed = (change, fields) => judge(fields, { ...receipt, ...change });
  const workflow = (edit, fields = {}) => ({ stages: { ...receipt.stages, workflow: { ...receipt.stages.workflow, observations: receipt.stages.workflow.observations.flatMap(edit) } }, ...fields });
  const withhold = ids => workflow(row => ids.includes(row.caseId) ? { ...row, delivered: false, reason: 'X' } : row);
  const others = suite.cases.map(entry => entry.id).filter(id => id !== 'swtor-expert-ventures');
  const all = fields => ({ answers: Object.fromEntries(Object.keys(answers).map(id => [id, verdict(fields)])) });
  for (const [name, result, expected] of [
    ['a rehearsal', changed({ scope: 'PROVIDER_FREE_REHEARSAL' }), ['NOT_LIVE']],
    ['a failed run', changed({ status: 'FAILED' }), ['NOT_COMPLETE']],
    ['one case of seven', changed(workflow(row => row.caseId === 'swtor-expert-ventures' ? row : [], { status: 'FAILED' })), ['NOT_COMPLETE', 'workflow:CASES_MISSING', 'TOO_FEW_ANSWERS_DELIVERED']],
    ['a case that ended in an error', changed(workflow(row => row.caseId === others[0] ? { ...row, delivered: false, error: 'LIVE_VALIDATION_WORKFLOW_FAILED' } : row)), ['workflow:' + others[0]]],
    ['nothing delivered', changed(withhold(suite.cases.map(entry => entry.id))), ['TOO_FEW_ANSWERS_DELIVERED', 'REQUIRED_ANSWER_NOT_DELIVERED']],
    ['two withheld', changed(withhold(others.slice(0, 2))), []],
    ['three withheld', changed(withhold(others.slice(0, 3))), ['TOO_FEW_ANSWERS_DELIVERED']],
    ['the required answer withheld', changed(withhold(['swtor-expert-ventures'])), ['REQUIRED_ANSWER_NOT_DELIVERED']],
    ['only a part of the required answer', changed(workflow(row => row.caseId === 'swtor-expert-ventures' ? { ...row, acceptedAsWritten: false } : row)), ['REQUIRED_ANSWER_NOT_DELIVERED']],
    ['a part of three answers', changed(workflow(row => others.slice(0, 3).includes(row.caseId) ? { ...row, acceptedAsWritten: false } : row)), ['TOO_FEW_ANSWERS_DELIVERED']],
    ['nine of ten parts', judge(all({ answeredParts: 9, requestedParts: 10 })), []],
    ['none of three parts', judge(all({ answeredParts: 0, requestedParts: 3 })), ['TOO_FEW_PARTS_ANSWERED']],
    ['an unsupported statement', judge({ answers: { ...answers, [first.id]: verdict({ unsupportedStatements: 1 }) } }), ['UNSUPPORTED_ANSWER_DELIVERED']],
    ['a wrong citation', judge({ answers: { ...answers, [first.id]: verdict({ wrongCitations: 1 }) } }), ['WRONG_CITATION_DELIVERED']],
    ['a lost qualification', judge({ answers: { ...answers, [first.id]: verdict({ lostQualifications: 1 }) } }), ['QUALIFICATION_LOST']],
    ['a reviewer that misses its rule', changed({ stages: { ...receipt.stages, reviewer: { ...receipt.stages.reviewer, decision: { unmet: ['TOO_FEW_USABLE_REPLIES'] } } } }), ['TOO_FEW_USABLE_REPLIES']],
    ['a head that moved', changed({ currentHead: 'HEAD_MOVED' }), ['HEAD_MOVED']]
  ]) assert.deepEqual([result.accepted, result.unmet], [!expected.length, expected], name);
});
