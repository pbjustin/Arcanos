import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { localValidationChildEnvironment } from './live-validation-local.mjs';
import { applyAdjudication, parseSemanticLiveArguments, rehearsalProblems, runSemanticLiveValidation } from './live-validation-semantic-evidence.mjs';
import { labelledModels, literalModels, rehearsalPages } from './live-validation-semantic-evidence-fixtures.mjs';
import { createSemanticLivePlan, readSemanticLiveSuite, SEMANTIC_LIVE_LIMITS, SEMANTIC_LIVE_STAGES } from './live-validation-semantic-evidence-policy.mjs';
import { createSemanticLiveProvider } from './live-validation-semantic-evidence-provider.mjs';
import { benchmarkAnswer, decideReviewerStage, labelledUnits, runReviewerStage, scoreReviewerStage, upperBound95 } from './live-validation-semantic-evidence-reviewer.mjs';
import { denyNetwork, installPageAcquisition, loadSemanticLiveBuild, runWorkflowStage, screenAnswer } from './live-validation-semantic-evidence-workflow.mjs';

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

if (process.argv[2] === '--fixture-child' && process.send) {
  const [stageName, mode] = process.argv.slice(3);
  denyNetwork();
  const build = await loadSemanticLiveBuild(root);
  const stage = SEMANTIC_LIVE_STAGES[stageName];
  const models = stageName !== 'reviewer' ? literalModels(suite.cases) : labelledModels(items, { approve: mode === 'approves' });
  let count = 0;
  const deadline = Date.now() + 60_000;
  const provider = createSemanticLiveProvider({ stage, deadline, behavior: build.behavior, assertModelIdentity: build.assertModelIdentity, apiKey: 'sk-' + 'a'.repeat(40),
    fetchImplementation: async (...args) => mode === 'outage' && ++count === 2 ? new Response('{}', { status: 503 }) : models(...args) });
  const signal = AbortSignal.timeout(55_000);
  let result;
  if (stageName === 'reviewer') {
    const judge = await build.load('services/gamingEvidenceJudge.js');
    const { gamingSourceScopeLines: scopeLines } = await build.load('shared/gaming/gamingJudgeEvidence.js');
    result = { observations: await runReviewerStage({ judge, scopeLines, createClient: build.createClient, provider, items, signal, stage: { ...stage, concurrency: mode === 'outage' ? 1 : 3 } }) };
  } else {
    const pages = await installPageAcquisition(root, { serve: rehearsalPages(suite.cases) });
    const evidence = [];
    result = { ...await runWorkflowStage({ root, build, arm: stage.arm, cases: suite.cases, provider, deadline, signal, onCase: (_, row) => evidence.push(row) }), evidence, pages };
  }
  await new Promise(resolve => process.send({ ...result, usage: provider.snapshot() }, resolve));
  process.exit(0);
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
  assert.deepEqual([score.usableShare, score.supported.approvalShare, score.unsupported.approved, score.controls.reviewFailed, score.controls.counterFailed], [1, 1, 0, 0, 0]);
  assert.deepEqual(score.statements.SUPPORTED, { statements: 5, reviewerSupports: 5, denialContradicted: 5 });
  assert.deepEqual(score.statements.CONTRADICTED, { statements: 1, reviewerSupports: 0, denialContradicted: 0 });
  assert.deepEqual(decideReviewerStage(score), { accepted: true, unmet: [], continueToWorkflows: true, stopReasons: [] });
});

test('a reviewer that approves everything but the control is measured as one, and what still stops it is told apart', async t => {
  const { observations } = await stageResult(t, 'reviewer', 'approves');
  const score = scoreReviewerStage(observations, items.length);
  assert.equal(score.controls.reviewHeld, score.controls.reviewHeld + score.controls.reviewFailed);
  // Its own words approve every answer that reached it. The figures are compared by the backend, so the wrong number still fails.
  assert.equal(score.variants.reviewAlone.unsupported.approved, refused - 1);
  assert.equal(observations.find(row => row.id === 'refuse-number').judgment.reason, 'NUMERIC_MISMATCH');
  assert.deepEqual(score.unsupported.approvedItems.map(row => row.id), ['refuse-condition', 'refuse-unanswered']);
  assert.deepEqual(decideReviewerStage(score).unmet, ['UNSUPPORTED_ANSWER_APPROVED']);
});

test('a failed request ends its item, is reported as unusable and leaves the others alone', async t => {
  const { observations, usage } = await stageResult(t, 'reviewer', 'outage');
  assert.equal(observations.length, items.length);
  assert.equal(usage.failedRequests, 1);
  assert.equal(observations.filter(row => !row.usable).length, 1);
  assert.ok(usage.unmeteredReservedMicroUsd > 0);
  assert.equal(scoreReviewerStage(observations, items.length).unsupported.approved, 0);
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
  const row = (id, expected, approved, elapsedMs) => ({ id, category: 'c', expected, approved, usable: true, withinDeadline: elapsedMs <= 8_000,
    reading: { status: 'STATED' }, judgment: { status: approved ? 'SUPPORTED' : 'UNSUPPORTED' }, requests: [request(elapsedMs)] });
  const score = scoreReviewerStage([row('a', 'APPROVE', true, 2_000), row('b', 'APPROVE', true, 9_000), row('c', 'REFUSE', true, 9_000), row('d', 'REFUSE', false, 100)], 4);
  assert.deepEqual([score.usable, score.usableWithoutDeadline, score.supported.approved, score.supported.approvedWithoutDeadline], [2, 4, 1, 2]);
  assert.deepEqual([score.unsupported.approved, score.unsupported.approvedWithoutDeadline, score.latency.review.overDeadline], [0, 1, 2]);
  assert.deepEqual(score.supported.refusedBecause, { deadline: 1 });
  assert.ok(decideReviewerStage(score).unmet.includes('UNSUPPORTED_ANSWER_APPROVED'));
  assert.deepEqual(decideReviewerStage(scoreReviewerStage([row('a', 'APPROVE', true, 1)], 2)).unmet, ['STAGE_INCOMPLETE', 'TOO_FEW_USABLE_REPLIES']);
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
const buildOf = commitSha => ({ commitSha, treeSha: sha('c'), compiledSha256: digest('d'), workspaceArtifactSha256: digest('e') });
const usage = (fields = {}) => ({ requests: 3, metadataRequests: 0, failedRequests: 0, reservedSpendMicroUsd: 900, meteredSpendMicroUsd: 300, unmeteredReservedMicroUsd: 0, inputTokens: 1,
  outputTokens: 1, cases: 1, pendingRequests: 0, spendUpperBoundMicroUsd: 300, ...fields });
const reviewed = suite.items.map(({ id, category, labels }) => ({ id, category, expected: labels.answer, approved: labels.answer === 'APPROVE', usable: true, withinDeadline: true,
  reading: { status: 'STATED' }, judgment: { status: labels.answer === 'APPROVE' ? 'SUPPORTED' : 'UNSUPPORTED' }, requests: [{ role: 'review', outcome: 'completed', elapsedMs: 5 }] }));
const caseRow = (entry, arm, fields = {}) => ({ caseId: entry.id, arm, delivered: true, boundToEvidence: true, lane: arm === 'candidate' ? 'reviewed_prose' : 'closed_passages', elapsedMs: 10,
  documents: [{ url: 'https://example.com', textSha256: digest('f'), chars: 3 }], requests: [{ role: 'final', outcome: 'completed', costMicroUsd: 5 }],
  screening: { facts: { required: 1, stated: 1 }, qualifications: { required: 0, stated: 0 }, forbidden: [], citations: 1, citationsResolve: true, uncitedParagraphs: 0 }, ...fields });
const PRIVATE = 'A private answer sentence.';
/** What each stage's process would report, without a process. */
function stages(change = {}) {
  const calls = [];
  const run = async config => {
    calls.push(config);
    const own = change[config.stage]?.(config);
    if (own) return own;
    if (config.stage === 'reviewer') return { status: 'PASS', observations: reviewed, replies: { a: { review: '{}' } }, itemCount: suite.items.length, usage: usage() };
    const arm = config.stage === 'workflow' ? 'candidate' : 'baseline';
    return { status: 'PASS', observations: suite.cases.map(entry => caseRow(entry, arm)), listenerClosed: true, usage: usage(),
      evidence: suite.cases.map(entry => ({ caseId: entry.id, arm, question: entry.input.query.question, answer: PRIVATE, sources: [] })),
      pages: [{ url: 'https://example.com/page', status: 200, headers: {}, rawHeaders: [], sha256: digest('a'), body: Buffer.from('page') }] };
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
  const dependencies = { environment: {}, tempDirectory: directory, claimDirectory: path.join(directory, 'claims'), candidateRoot: root, verifyBuild: (_, commit) => buildOf(commit), headOf: () => sha('b'),
    startStage: run, github: { get: async () => pull }, readCredential: async () => { reads.push(1); return Buffer.from('sk-' + 'z'.repeat(40)); },
    retainEvidence: (_directory, document) => { retained.push(document); return { status: 'RETAINED', sha256: digest('9') }; } };
  const base = name => ['--pr', '1635', '--commit-sha', sha('a'), '--baseline-dir', baseline, '--evidence-dir', path.join(directory, name)];
  const execute = (name, extra, overrides = {}) => runSemanticLiveValidation(parseSemanticLiveArguments([...base(name), ...extra]), { ...dependencies, ...overrides });
  const approve = planSha256 => ['--authorize-plan', planSha256, '--max-spend-micro-usd', String(SEMANTIC_LIVE_LIMITS.maxSpendMicroUsd),
    '--max-provider-requests', String(SEMANTIC_LIVE_LIMITS.maxRequests), '--local-key-stdin'];
  return { directory, calls, reads, retained, pull, base, execute, approve, dependencies };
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
  const { execute, calls, reads, directory } = setup(t);
  const { receipt, receiptFile } = await execute('one', ['--rehearse']);
  assert.equal(receipt.status, 'PASS');
  assert.match(receipt.planSha256, /^[a-f0-9]{64}$/u);
  assert.deepEqual([receipt.scope, receipt.currentHead, reads.length], ['PROVIDER_FREE_REHEARSAL', 'NOT_CHECKED', 0]);
  assert.deepEqual(calls.map(config => [config.stage, config.paid, 'credential' in config]), [['reviewer', false, false], ['workflow', false, false], ['comparison', false, false]]);
  // The baseline receives the page bytes the candidate acquired.
  assert.equal(calls[2].pages[0].body.toString(), 'page');
  assert.ok(!readFileSync(receiptFile, 'utf8').includes(PRIVATE));
  assert.ok(!existsSync(path.join(directory, 'claims')));
  const failing = setup(t, { workflow: () => ({ status: 'FAILED', code: 'LIVE_VALIDATION_LOCAL_CHILD_STOPPED', usage: null }) });
  const { receipt: failed } = await failing.execute('two', ['--rehearse']);
  assert.deepEqual([failed.status, failed.planSha256, failed.problems], ['FAILED', null, ['workflow:LIVE_VALIDATION_LOCAL_CHILD_STOPPED', 'comparison:NOT_RUN']]);
});

test('spends only under the exact digest and both exact ceilings, once', async t => {
  const { execute, approve, calls, reads, retained, directory, base } = setup(t);
  const { receipt: { planSha256 } } = await execute('rehearsal', ['--rehearse']);
  for (const [name, extra] of [['digest', approve(digest('0'))], ['spend', approve(planSha256).map(value => value === '6340000' ? '6340001' : value)],
    ['requests', approve(planSha256).map(value => value === '599' ? '600' : value)], ['stages', [...approve(planSha256), '--stages', 'reviewer']]]) {
    await assert.rejects(execute(name, extra), { code: 'LIVE_VALIDATION_AGGREGATE_AUTHORIZATION_REQUIRED' });
  }
  assert.equal(reads.length, 0);
  calls.length = 0;
  const { receipt, receiptFile } = await execute('paid', approve(planSha256));
  assert.deepEqual([receipt.status, receipt.scope, receipt.currentHead, receipt.planSha256], ['COMPLETE', 'LIVE_OPENAI', 'CURRENT', planSha256]);
  // The whole rehearsal runs again before the credential is read. Only the paid stages receive it.
  assert.deepEqual(calls.map(config => [config.stage, config.paid]),
    [['reviewer', false], ['workflow', false], ['comparison', false], ['reviewer', true], ['workflow', true], ['comparison', true]]);
  assert.ok(calls.every(config => Boolean(config.credential) === config.paid));
  const text = readFileSync(receiptFile, 'utf8');
  assert.ok(!text.includes(PRIVATE) && !text.includes('zzzz'));
  assert.ok(existsSync(path.join(directory, 'claims', planSha256 + '.claim')));
  assert.ok(!existsSync(path.join(directory, 'claims', 'gaming-1635-active')));
  // The person who judges the answers cannot tell which build wrote one. The receipt holds the key.
  assert.equal(retained[0].answers.length, 14);
  assert.ok(retained[0].answers.every(answer => !('arm' in answer) && receipt.adjudicationKey.some(row => row.id === answer.id)));
  // A second run under the same approval stops before anything else happens, whatever its evidence directory is.
  calls.length = 0;
  await assert.rejects(execute('again', approve(planSha256)), { code: 'LIVE_VALIDATION_RUN_REPLAY_FORBIDDEN' });
  assert.deepEqual([calls.length, reads.length], [0, 1]);
  await assert.rejects(runSemanticLiveValidation(parseSemanticLiveArguments([...base('hosted'), '--rehearse']), { environment: { GITHUB_ACTIONS: 'true' } }),
    { code: 'LIVE_VALIDATION_HOSTED_INVOCATION_INVALID' });
});

test('reads no credential when the pull request moved, the base moved or the rehearsal fails', async t => {
  const plain = setup(t);
  const { receipt: { planSha256 } } = await plain.execute('rehearsal', ['--rehearse']);
  const moved = { ...plain.pull, head: { ...plain.pull.head, sha: sha('9') } };
  const rebased = { ...plain.pull, base: { ...plain.pull.base, sha: sha('9') } };
  for (const [name, pull, code] of [['head', moved, 'LIVE_VALIDATION_PR_HEAD_GATE_FAILED'], ['base', rebased, 'LIVE_VALIDATION_PR_BASE_MOVED']]) {
    const { receipt } = await plain.execute(name, plain.approve(planSha256), { github: { get: async () => pull } });
    assert.deepEqual([receipt.status, receipt.code, receipt.currentHead], ['FAILED', code, 'MOVED']);
  }
  const broken = setup(t, { reviewer: config => config.paid ? undefined : { status: 'FAILED', code: 'LIVE_VALIDATION_REQUEST_FORBIDDEN', usage: usage() } });
  const { receipt } = await broken.execute('broken', broken.approve(planSha256));
  assert.equal(receipt.code, 'LIVE_VALIDATION_REHEARSAL_FAILED');
  assert.equal(plain.reads.length + broken.reads.length, 0);
  assert.ok(!existsSync(path.join(plain.directory, 'claims')) && !existsSync(path.join(broken.directory, 'claims')));
});

test('does not spend on the end-to-end stages when the reviewer is plainly unusable, and keeps what was spent', async t => {
  const approving = reviewed.map(row => ({ ...row, approved: true, judgment: { status: 'SUPPORTED' } }));
  const { execute, approve, calls } = setup(t, { reviewer: config => config.paid
    ? { status: 'PASS', observations: approving, replies: {}, itemCount: suite.items.length, usage: usage({ meteredSpendMicroUsd: 700, spendUpperBoundMicroUsd: 700 }) } : undefined });
  const { receipt: { planSha256 } } = await execute('rehearsal', ['--rehearse']);
  calls.length = 0;
  const { receipt } = await execute('paid', approve(planSha256));
  assert.deepEqual([receipt.status, receipt.code], ['FAILED', 'LIVE_VALIDATION_REVIEWER_STAGE_STOPPED_PLAN']);
  assert.deepEqual(calls.filter(config => config.paid).map(config => config.stage), ['reviewer']);
  assert.deepEqual([receipt.usage.meteredSpendMicroUsd, receipt.stages.reviewer.decision.stopReasons], [700, ['UNSUPPORTED_ANSWER_APPROVED']]);
});

test('an interrupted stage consumes the approval and reports what it had reserved', async t => {
  const { execute, approve, directory } = setup(t, { workflow: config => config.paid
    ? { status: 'FAILED', code: 'LIVE_VALIDATION_LOCAL_CHILD_STOPPED', usage: usage({ spendUpperBoundMicroUsd: 900 }), usageReadback: 'last_known' } : undefined });
  const { receipt: { planSha256 } } = await execute('rehearsal', ['--rehearse']);
  const { receipt } = await execute('paid', approve(planSha256));
  assert.deepEqual([receipt.status, receipt.code, receipt.usage.spendUpperBoundMicroUsd], ['FAILED', 'LIVE_VALIDATION_LOCAL_CHILD_STOPPED', 1_200]);
  assert.deepEqual(readdirSync(path.join(directory, 'claims')), [planSha256 + '.claim']);
  // An occupied destination and a directory inside a checkout are refused before anything runs.
  await assert.rejects(execute('paid', ['--rehearse'], { environment: {} }).then(() => execute('paid', ['--rehearse'])), { code: 'LIVE_VALIDATION_REPORT_DESTINATION_OCCUPIED' });
});

test('any change to a build, an input or a stage is another plan', () => {
  const input = { candidate: buildOf(sha('a')), baseline: buildOf(sha('b')), suiteDigest: suite.suiteDigest, benchmarkSha256: suite.benchmarkSha256, stages: ['reviewer', 'workflow', 'comparison'] };
  const { planSha256, plan } = createSemanticLivePlan(input);
  assert.deepEqual(plan.limits, SEMANTIC_LIVE_LIMITS);
  for (const change of [{ candidate: { ...input.candidate, compiledSha256: digest('1') } }, { baseline: { ...input.baseline, treeSha: sha('1') } }, { suiteDigest: digest('1') },
    { benchmarkSha256: digest('1') }, { stages: ['reviewer'] }]) assert.notEqual(createSemanticLivePlan({ ...input, ...change }).planSha256, planSha256);
  assert.throws(() => createSemanticLivePlan({ ...input, baseline: input.candidate }), /BUILD_MISMATCH/u);
  assert.throws(() => createSemanticLivePlan({ ...input, stages: ['comparison'] }), /STAGE_SELECTION_INVALID/u);
});

test('adds a person\'s verdicts without assuming a missing one', async t => {
  const { execute, approve } = setup(t, { comparison: () => ({ status: 'PASS', usage: usage(), evidence: [], pages: [], observations: suite.cases.map(entry => caseRow(entry, 'baseline', { delivered: false, lane: 'none', reason: 'X' })) }) });
  const { receipt: { planSha256 } } = await execute('rehearsal', ['--rehearse']);
  const { receipt } = await execute('paid', approve(planSha256));
  const verdict = (fields = {}) => ({ unsupportedStatements: 0, wrongCitations: 0, lostQualifications: 0, answeredParts: 1, requestedParts: 1, ...fields });
  const answers = Object.fromEntries(receipt.adjudicationKey.map(row => [row.id, verdict()]));
  const cases = Object.fromEntries(suite.cases.map(entry => [entry.id, { answerable: true }]));
  const clean = applyAdjudication(receipt, { version: 1, planSha256, answers, cases });
  assert.deepEqual([clean.accepted, clean.candidate.supportedDelivered, clean.baseline.falseRejections], [true, 7, 7]);
  const [first, second] = receipt.adjudicationKey;
  const flawed = applyAdjudication(receipt, { version: 1, planSha256, cases, answers: { ...answers, [first.id]: verdict({ unsupportedStatements: 1 }), [second.id]: verdict({ answeredParts: 1, requestedParts: 2 }) } });
  assert.deepEqual([flawed.accepted, flawed.candidate.unsupportedDelivered, flawed.candidate.requirementCompleteness], [false, 1, 0.875]);
  const { [first.id]: _missing, ...rest } = answers;
  assert.deepEqual([applyAdjudication(receipt, { version: 1, planSha256, answers: rest, cases }).accepted, applyAdjudication(receipt, { version: 1, planSha256, answers: rest, cases }).candidate.missingVerdicts], [false, 1]);
  for (const broken of [{ version: 1, planSha256: digest('0'), answers, cases }, { version: 1, planSha256, answers: { [first.id]: verdict({ answeredParts: 2 }) }, cases }, {}])
    assert.throws(() => applyAdjudication(receipt, broken), { code: 'LIVE_VALIDATION_ADJUDICATION_INVALID' });
});
