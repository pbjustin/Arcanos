import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { createHostedDriver, createRemoteRehearsalDriver, hostedEvaluator, selectHostedProfile } from './live-validation-hosted-acceptance.mjs';
import { PYTHON_CLIENT_FILES } from './live-validation-hosted-python-driver.mjs';
import { validationHash } from './live-validation-bootstrap.mjs';
import { sealHostedMessage, sha256 } from './live-validation-hosted-wire.mjs';
import { HOSTED_RECEIPT_FILE, initializeHostedOperatorDirectory, lockControllerKey, parseHostedArguments, runHostedLiveValidation, unlockControllerKey, writeHostedReceipt } from './live-validation-hosted-cli.mjs';
import { HOSTED_PROFILES } from './live-validation-hosted-profiles.mjs';
import { HOSTED_JOURNAL } from './live-validation-hosted-railway.mjs';
import { CANDIDATE_SHA, CONTROLLER_SHA, createSyntheticDriver, defer, evaluateSynthetic, lessonDefinition, PROVIDER_KEY, registryOf, scoreDefinition, scratch, startRoles, TREE_SHA } from './live-validation-hosted-testkit.mjs';
import { hostedResourcesSha256, hostedTargetSha256 } from './live-validation-hosted-target.mjs';
import { createHostedControllerKey, hostedPublicKeyOf, openHostedCommand, readHostedPrivateKey, readHostedPublicKey } from './live-validation-hosted-wire.mjs';
import { inspectUniversalPr, isFailedUniversalReport, parseUniversalLiveArguments, runUniversalLiveValidation } from './validate-live.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BASE_SHA = 'b'.repeat(40);
const refused = code => ({ code });
const forbidden = name => () => assert.fail(name + ' must not be used');
const PASSPHRASE = 'test passphrase of the operator'; const TOKEN = 'test-project-token-of-the-operator';
const createGitHub = ({ number = 11, head = () => CANDIDATE_SHA, base = () => BASE_SHA, pushed = true } = {}) => ({ async get(route) {
  if (route === `/repos/pbjustin/Arcanos/pulls/${number}`) return { number, state: 'open', changed_files: 1, head: { sha: head(), repo: { full_name: 'pbjustin/Arcanos' } }, base: { sha: base(), ref: 'main', repo: { full_name: 'pbjustin/Arcanos' } } };
  const sha = /\/commits\/([a-f0-9]{40})$/u.exec(route)?.[1];
  if (sha === CONTROLLER_SHA && !pushed) throw Object.assign(new Error('404'), { code: 'LIVE_VALIDATION_GITHUB_METADATA_UNAVAILABLE' });
  if (sha) return { sha, commit: { tree: { sha: TREE_SHA } } };
  return assert.fail(route);
} });
/** Nothing here may change a thing: a plan has to work with all of it forbidden. */
const inert = { inspectUniversalPr, publicGitHub: forbidden('the public GitHub client'), assertCandidateHasNoLocalSettings: () => {}, evidenceDirectory: directory => { mkdirSync(directory, { recursive: true }); return directory; },
  claimPaidPlan: forbidden('a claim'), prepareCandidate: forbidden('a candidate build'), createApi: forbidden('the Railway API'), createRailwayTopology: forbidden('a Railway deployment'), createLocalTopology: forbidden('a local topology'), createDriver: forbidden('a client'), askOperator: forbidden('a question to the operator'), notify: forbidden('a message') };

test('only one registered profile that covers the request selects hosted validation', () => {
  // Only the first profile, so that a later one does not change what is shown here.
  const first = registryOf(JSON.parse(readFileSync(path.join(ROOT, 'examples/live-validation/hosted-core-daemon-foundation.json'), 'utf8')));
  const select = (...argv) => selectHostedProfile(argv, first)?.id;
  const core = 'core-daemon-foundation';
  for (const argv of [['--pr', '1637'], ['--pr', '1637', '--profile', core], ['--pr', '9910', '--profile', core], ['--pr', '9910', '--domain', 'core'], ['--pr', '9910', '--domain', 'core,daemon'], ['--pr', '1637', '--domain', 'daemon', '--profile', core]]) {
    assert.equal(select(...argv, '--target', 'railway'), core, argv.join(' '));
  }
  for (const argv of [['--pr', '9910'], ['--pr', '1637', '--profile', 'gaming-guide-semantic'], ['--pr', '1637', '--profile', core + ',other'], ['--pr', '1637', '--domain', 'gaming'], ['--pr', '1637', '--domain', 'core,gaming'],
    ['--pr', '1637', '--profile', core, '--domain', 'tutor'], ['--pr', '1637', '--profile', '__proto__'], ['--pr'], []]) assert.equal(select(...argv, '--target', 'railway'), undefined, argv.join(' '));
  for (const target of ['local', 'both', 'railway,local']) assert.equal(select('--pr', '1637', '--target', target), undefined, target);
  const registry = registryOf(lessonDefinition(), scoreDefinition());
  assert.equal(selectHostedProfile(['--pr', '22', '--target', 'railway'], registry).id, 'synthetic-score', 'a new profile needs no change of the selection');
});

test('every other Railway request stays blocked before any input or output', async () => {
  const dependencies = { github: { get: forbidden('GitHub') }, readGitState: forbidden('Git'), evidenceDirectory: forbidden('a directory'), claimPaidPlan: forbidden('a claim') };
  for (const argv of [['--pr', '9910', '--target', 'railway'], ['--pr', '1637', '--target', 'both'], ['--pr', '1637', '--target', 'railway', '--profile', 'gaming-guide-semantic'], ['--pr', '1637', '--target', 'railway', '--domain', 'backstage'], ['--pr', '1637', '--target', 'both', '--profile', 'core-daemon-foundation'],
    // An option of the hosted path must not turn a wrong profile or target into a question about arguments.
    ['--pr', '1637', '--target', 'railway', '--profile', 'core-daemon-fundation', '--operator-dir', path.resolve('/operator'), '--authorize-plan', 'f'.repeat(64)], ['--pr', '1637', '--target', 'both', '--offline-only', '--rehearse']]) {
    await assert.rejects(runUniversalLiveValidation(argv, dependencies), refused('LIVE_VALIDATION_RAILWAY_DEFERRED'), argv.join(' '));
  }
  assert.throws(() => parseUniversalLiveArguments(['--pr', '1637', '--target', 'railway']), refused('LIVE_VALIDATION_RAILWAY_DEFERRED'), 'the parser of the local target is unchanged');
});

test('arguments are closed, and no option can bring a provider key to this computer', () => {
  const base = ['--pr', '11', '--target', 'railway']; const plan = 'f'.repeat(64);
  assert.deepEqual(parseHostedArguments([...base, '--plan-only']), { prNumber: 11, target: 'railway', planOnly: true, attempt: 1, rehearsalReceipts: undefined });
  for (const extra of [[], ['--authorize-plan', plan]]) assert.throws(() => parseHostedArguments([...base, ...extra, '--local-key-stdin']), refused('LIVE_VALIDATION_HOSTED_LOCAL_CREDENTIAL_FORBIDDEN'));
  assert.deepEqual([parseHostedArguments([...base, '--offline-only', '--rehearse', '--rehearsal', 'failures']).rehearsal, ...['connect', 'inspect'].map(name => parseHostedArguments([...base, '--' + name, '--operator-dir', path.resolve('/a')])[name])], ['failures', true, true]);
  for (const extra of [['--connect'], ['--connect', '--inspect', '--operator-dir', path.resolve('/a')], ['--connect', '--authorize-plan', plan, '--operator-dir', path.resolve('/a')], ['--inspect'], ['--inspect', '--cleanup', '--operator-dir', path.resolve('/a'), '--evidence-dir', path.resolve('/b')], ['--openai-key', 'x'], ['--plan-only', '--authorize-plan', plan], ['--offline-only'], ['--rehearse'], ['--rehearsal', 'normal'], ['--offline-only', '--rehearse', '--rehearsal', 'free'], ['--cleanup'], ['--attempt', '0'], ['--attempt', '101'],
    ['--max-spend-micro-usd', '1'], ['--rehearsal-receipts', path.resolve('/a')], ['--authorize-plan', 'x'], ['--commit-sha', 'main'], ['--candidate-dir', 'relative'], ['--plan-only', '--plan-only'], ['--profile'], ['--profile', '--plan-only'], ['--gaming-case', 'x']]) {
    assert.throws(() => parseHostedArguments([...base, ...extra]), refused('LIVE_VALIDATION_UNIVERSAL_ARGUMENT_INVALID'), extra.join(' '));
  }
});

test('the default command only plans: it creates, deploys, claims and spends nothing', async t => {
  const directory = path.join(scratch(t), 'evidence');
  const { report, jsonFile, markdownFile } = await runUniversalLiveValidation(['--pr', '1637', '--target', 'railway', '--evidence-dir', directory], { ...inert, github: createGitHub({ number: 1637 }), environment: { OPENAI_API_KEY: PROVIDER_KEY },
    readGitState: () => { throw new Error('dirty'); } });
  assert.deepEqual([report.code, report.planSha256, report.executions, report.productionChanged, report.mergeRecommendation], ['LIVE_VALIDATION_PLAN_READY', null, [], false, 'ACCEPTANCE_INCOMPLETE']);
  assert.deepEqual([report.commitSha, report.profile.id, report.envelope], [CANDIDATE_SHA, 'core-daemon-foundation', { maxSpendMicroUsd: 500_000, maxRequests: 28, maxWorkflows: 7, durationMs: 900_000 }]);
  assert.deepEqual(report.plans.map(plan => [plan.mode, plan.rehearsal, plan.maxSpendMicroUsd, plan.planSha256]), [['rehearsal', 'normal', 0, null], ['rehearsal', 'maximum', 0, null], ['rehearsal', 'interrupted', 0, null], ['rehearsal', 'failures', 0, null], ['paid', null, 500_000, null]]);
  assert.equal(report.missing.length, 2);
  assert.match(readFileSync(markdownFile, 'utf8'), /A local rehearsal is not hosted acceptance/u);
  assert.equal(readFileSync(jsonFile, 'utf8').includes(PROVIDER_KEY), false);
  await assert.rejects(runUniversalLiveValidation(['--pr', '1637', '--target', 'railway', '--evidence-dir', directory], { ...inert, github: createGitHub({ number: 1637 }), environment: {}, readGitState: () => ({ head: CONTROLLER_SHA }) }), refused('LIVE_VALIDATION_REPORT_DESTINATION_OCCUPIED'));
});

test('a provider key in the environment, or a GitHub runner, blocks every run', async t => {
  const directory = scratch(t); const untouched = { ...inert, github: { get: forbidden('GitHub') }, readGitState: forbidden('Git') };
  const attempt = (mode, environment) => runUniversalLiveValidation(['--pr', '1637', '--target', 'railway', ...mode], { ...untouched, environment });
  const runs = [['--offline-only', '--rehearse'], ['--authorize-plan', 'f'.repeat(64)]]; const operations = [['--cleanup', '--evidence-dir', directory, '--operator-dir', directory], ['--inspect', '--operator-dir', directory], ['--connect', '--operator-dir', directory]];
  // Also under the name that the guard uses, for example while the operator prepares the sealed variable.
  for (const name of ['OPENAI_API_KEY', 'ARCANOS_VALIDATION_OPENAI_API_KEY', 'OpenAI_Key', 'OPENAI_ADMIN_KEY']) for (const mode of runs) await assert.rejects(attempt(mode, { [name]: PROVIDER_KEY }), refused('LIVE_VALIDATION_HOSTED_LOCAL_CREDENTIAL_FORBIDDEN'), name);
  for (const mode of [...runs, ...operations]) await assert.rejects(attempt(mode, { GITHUB_ACTIONS: 'true' }), refused('LIVE_VALIDATION_HOSTED_INVOCATION_INVALID'), mode[0]);
  // Reading and stopping have to stay possible, so they go on to the next check.
  for (const [mode, code] of [[operations[0], 'LIVE_VALIDATION_CLEANUP_STATE_INVALID'], [operations[1], 'LIVE_VALIDATION_OPERATOR_FILE_UNSAFE'], [operations[2], 'LIVE_VALIDATION_OPERATOR_FILE_UNSAFE']]) await assert.rejects(attempt(mode, { OPENAI_API_KEY: PROVIDER_KEY }), refused(code), mode[0]);
});

test('remote transport plans bind the driver and permit only the three provider-free scenarios', async t => {
  const { operator } = await createOperator(t);
  const args = ['--pr', '1637', '--commit-sha', CANDIDATE_SHA, '--target', 'railway', '--operator-dir', operator];
  const remote = [...args, '--remote-python'];
  const plan = (argv, environment = {}) => runUniversalLiveValidation([...argv, '--evidence-dir', scratch(t)], {
    ...inert, environment, github: createGitHub({ number: 1637 }), readGitState: () => ({ head: CONTROLLER_SHA })
  });
  const { report } = await plan(remote);
  assert.deepEqual(report.plans.map(p => p.rehearsal), ['normal', 'maximum', 'interrupted']);
  const native = (await plan(args)).report.plans;
  assert.ok(report.plans.every(p => p.mode === 'rehearsal' && p.maxSpendMicroUsd === 0 && p.clientScope === 'railway-python'
    && p.planSha256 && !native.some(n => n.planSha256 === p.planSha256)));
  for (const extra of [['--offline-only', '--rehearse'], ['--candidate-dir', operator], ['--windows-python', operator], ['--attempt', '3'],
    ['--authorize-plan', native.at(-1).planSha256, '--max-spend-micro-usd', '500000']]) {
    assert.throws(() => parseHostedArguments([...remote, ...extra]), refused('LIVE_VALIDATION_UNIVERSAL_ARGUMENT_INVALID'));
  }
  for (const item of native) assert.equal((await plan([...remote, '--authorize-plan', item.planSha256])).report.code, 'LIVE_VALIDATION_AGGREGATE_AUTHORIZATION_REQUIRED');
  const run = env => plan([...remote, '--authorize-plan', report.plans[0].planSha256], env);
  await assert.rejects(run({ GITHUB_ACTIONS: 'true' }), refused('LIVE_VALIDATION_HOSTED_INVOCATION_INVALID'));
  for (const name of ['OPENAI_API_KEY', 'OpenAI_Key', 'OPENAI_ADMIN_KEY', 'ANTHROPIC_API_KEY']) {
    await assert.rejects(run({ [name]: PROVIDER_KEY }), refused('LIVE_VALIDATION_HOSTED_LOCAL_CREDENTIAL_FORBIDDEN'));
  }
  for (const name of ['RAILWAY_TOKEN', 'DATABASE_URL', 'GITHUB_TOKEN']) {
    await assert.rejects(run({ [name]: 'unrelated' }), refused('LIVE_VALIDATION_UNRELATED_CREDENTIAL_FORBIDDEN'));
  }
});

test('a generic HTTP receipt or altered candidate file cannot prove Python transport', async () => {
  const driver = createRemoteRehearsalDriver(HOSTED_PROFILES.get('core-daemon-foundation'), file => Buffer.from(file));
  const expected = Object.fromEntries(Object.entries(PYTHON_CLIENT_FILES).map(([key, name]) => [key, sha256(name)]));
  const valid = { id: 'railway-python', runtime: { ...expected, python: '3.11.0' } };
  assert.equal(await driver.run({ runRemote: async () => valid }), valid);
  for (const receipt of [{ completed: true }, { ...valid, id: 'http' }, ...Object.keys(expected).map(key => ({ ...valid, runtime: { ...valid.runtime, [key]: 'wrong' } }))]) {
    await assert.rejects(driver.run({ runRemote: async () => receipt }), refused('LIVE_VALIDATION_HOSTED_PYTHON_MISMATCH'));
  }
});

test('the operator directory gets a new locked key once, outside every checkout', t => {
  const directory = path.join(scratch(t), 'operator');
  const { controllerPublicKey } = initializeHostedOperatorDirectory(directory, PASSPHRASE);
  const locked = readFileSync(path.join(directory, 'controller.key'), 'utf8');
  assert.equal(hostedPublicKeyOf(unlockControllerKey(locked, PASSPHRASE)), controllerPublicKey);
  for (const [text, passphrase] of [[locked, PASSPHRASE + '!'], [locked.replace(/"tag":"./u, value => value.slice(0, -1) + (value.endsWith('A') ? 'B' : 'A')), PASSPHRASE], ['{}', PASSPHRASE], ['text', PASSPHRASE]]) assert.throws(() => unlockControllerKey(text, passphrase), refused('LIVE_VALIDATION_HOSTED_CONTROLLER_KEY_INVALID'));
  const { privateKey } = createHostedControllerKey(); const again = lockControllerKey(privateKey, PASSPHRASE);
  assert.ok(!again.includes(privateKey) && !Object.values(JSON.parse(again)).some(value => Buffer.from(value, 'base64').equals(Buffer.from(privateKey))), 'the key itself is nowhere in the file');
  const target = JSON.parse(readFileSync(path.join(directory, 'target.json'), 'utf8')); assert.deepEqual([target.controllerPublicKey, target.reviewedNotificationRuleIds], [controllerPublicKey, null], 'nobody has looked at the notification rules yet');
  assert.deepEqual([readFileSync(path.join(directory, '.railway/railway.ts'), 'utf8') === readFileSync(path.join(ROOT, 'infra/live-validation/hosted/.railway/railway.ts'), 'utf8'),
    JSON.parse(readFileSync(path.join(directory, 'package.json'), 'utf8')), readdirSync(directory).sort()], [true, { private: true, type: 'module', dependencies: { railway: '3.26.0' } }, ['.railway', 'controller.key', 'package.json', 'target.json']]);
  assert.throws(() => initializeHostedOperatorDirectory(directory, PASSPHRASE), { code: 'EEXIST' });
  assert.throws(() => initializeHostedOperatorDirectory(path.join(ROOT, 'operator'), PASSPHRASE), refused('LIVE_VALIDATION_OPERATOR_DIRECTORY_UNSAFE'));
  for (const weak of [undefined, 'short']) assert.throws(() => initializeHostedOperatorDirectory(path.join(scratch(t), 'weak'), weak), refused('LIVE_VALIDATION_HOSTED_OPERATOR_SECRET_REQUIRED'));
});

test('the passphrase is read from the operator, shown nowhere, and a provider key is refused as one', t => {
  const init = (directory, input) => spawnSync(process.execPath, [path.join(ROOT, 'scripts/live-validation-hosted-cli.mjs'), 'init', directory], { encoding: 'utf8', input });
  const directory = path.join(scratch(t), 'operator'); const { stdout, stderr } = init(directory, PASSPHRASE + '\n' + PASSPHRASE + '\n');
  const { controllerPublicKey } = JSON.parse(stdout);
  assert.equal(hostedPublicKeyOf(unlockControllerKey(readFileSync(path.join(directory, 'controller.key'), 'utf8'), PASSPHRASE)), controllerPublicKey);
  assert.equal((stdout + stderr).includes(PASSPHRASE), false);
  const other = path.join(scratch(t), 'other');
  for (const [place, input, code] of [[directory, PASSPHRASE + '\n' + PASSPHRASE + '\n', 'LIVE_VALIDATION_HOSTED_OPERATOR_DIRECTORY_OCCUPIED'], [other, PASSPHRASE + '\nanother passphrase\n', 'LIVE_VALIDATION_HOSTED_OPERATOR_SECRET_REQUIRED'], [other, 'short\nshort\n', 'LIVE_VALIDATION_HOSTED_OPERATOR_SECRET_REQUIRED'],
    [other, '', 'LIVE_VALIDATION_HOSTED_OPERATOR_SECRET_REQUIRED'], [other, PROVIDER_KEY + '\n' + PROVIDER_KEY + '\n', 'LIVE_VALIDATION_HOSTED_LOCAL_CREDENTIAL_FORBIDDEN']]) {
    const result = init(place, input); assert.deepEqual([result.status, JSON.parse(result.stderr), result.stdout], [1, { status: 'BLOCKED', code }, '']);
  }
  assert.equal(existsSync(other), false);
});

/** An operator with a filled target, both secrets and a checkout state, and Railway played by the in-process roles on one ledger. */
async function createOperator(t, change = {}) {
  const definition = change.definition ?? lessonDefinition({ synthetic: { ...lessonDefinition().synthetic, delayMs: { answer: 700 } } });
  const registry = registryOf(definition); const operator = path.join(scratch(t), 'operator'); const candidate = scratch(t); const claims = new Set(); const started = []; const asked = []; const messages = []; const notes = [];
  const { controllerPublicKey } = initializeHostedOperatorDirectory(operator, PASSPHRASE); const ledgerFile = path.join(scratch(t), 'ledger.sqlite');
  const target = { ...JSON.parse(readFileSync(path.join(operator, 'target.json'), 'utf8')), projectId: randomUUID(), environmentId: randomUUID(), ledgerVolumeId: randomUUID(), publicOrigin: 'https://validation-ingress-isolated.up.railway.app',
    services: { guard: randomUUID(), ingress: randomUUID(), candidate: randomUUID(), postgres: randomUUID() } };
  writeFileSync(path.join(operator, 'target.json'), JSON.stringify(target));
  const state = { head: CANDIDATE_SHA, base: BASE_SHA, pushed: true, controller: CONTROLLER_SHA, checkout: CANDIDATE_SHA, passphrase: PASSPHRASE, inspection: null, webhooks: 'NONE', evidence: 0 };
  const dependencies = { ...inert, registry, environment: {}, github: { get: route => createGitHub({ head: () => state.head, base: () => state.base, pushed: state.pushed }).get(route) },
    readGitState: directory => { if (directory === candidate) return { head: state.checkout }; if (!state.controller) throw new Error('dirty'); return { head: state.controller }; },
    git: (directory, parameters) => parameters[0] === 'cat-file' ? readFileSync(path.join(ROOT, parameters[2].split(':')[1])) : TREE_SHA + '\n',
    askOperator: async questions => { asked.push(...questions); return questions.map(question => /passphrase/iu.test(question) ? state.passphrase : TOKEN); }, notify: text => messages.push(JSON.parse(text)),
    claimPaidPlan: plan => { if (claims.has(plan)) throw Object.assign(new Error('claimed'), { code: 'LIVE_VALIDATION_RUN_REPLAY_FORBIDDEN' }); claims.add(plan); }, createApi: ({ token }) => { assert.equal(token, TOKEN); return {}; },
    createRailwayTopology: options => ({ kind: 'railway', expected: { controllerSha: CONTROLLER_SHA, sourceSha256: 'e'.repeat(64) }, note: value => notes.push(value),
      async inspect() { if (state.inspection) throw Object.assign(new Error('refused'), { code: state.inspection }); return { services: 4, sealedProviderKey: options.credential === 'sealed', webhooks: state.webhooks, unreviewedNotificationRuleIds: [] }; },
      async start() { const roles = await startRoles(t, { definitions: [definition], controllerPublicKey: options.target.controllerPublicKey, ledgerFile, ...(options.credential === 'sealed' ? change.paid : {}) }); started.push({ options, roles }); Object.assign(this, { roles }); return { ...await roles.topology.start(), environment: await this.inspect() }; },
      restart(role) { return this.roles.topology.restart(role); }, async stop() { await this.roles?.stop(); return { status: 'PASS', stopped: ['guard'], failures: [] }; } }),
    createDriver: () => createSyntheticDriver(change.inspect), evaluator: () => input => ({ ...evaluateSynthetic(input), ...(input.rehearsal === 'maximum' ? { envelopeCoversLongestAnswers: false } : {}) }), ...change.dependencies };
  const root = path.join(scratch(t), 'evidence');
  const run = (...extra) => runHostedLiveValidation(['--pr', '11', '--target', 'railway', '--operator-dir', operator, '--candidate-dir', candidate, '--evidence-dir', path.join(root, String(state.evidence += 1)), ...extra], registry.get('synthetic-lesson'), dependencies);
  const planOf = async (kind, ...extra) => (await run(...extra)).report.plans.find(plan => (plan.rehearsal ?? plan.mode) === kind).planSha256;
  return { run, planOf, claims, started, asked, messages, notes, state, operator, candidate, target, root, registry, dependencies, controllerPublicKey };
}

test('three rehearsals, then one paid run: each digest works once, and no step can be skipped', { timeout: 90_000 }, async t => {
  const calls = [];
  const fetchImplementation = async (url, init) => { calls.push(url); assert.equal(init.headers.authorization, 'Bearer ' + PROVIDER_KEY);
    return Response.json(init.method === 'GET' ? { id: 'model-a', object: 'model' } : { id: 'r', model: 'model-a', status: 'completed', output: [{ type: 'message', content: [{ type: 'output_text', text: 'Real words.' }] }], usage: { input_tokens: 20, output_tokens: 5 } }); };
  const operator = await createOperator(t, { paid: { apiKey: PROVIDER_KEY, allowanceMicroUsd: 6_000, fetchImplementation } });
  const { report } = await operator.run();
  assert.deepEqual([new Set(report.plans.map(plan => plan.planSha256)).size, report.missing], [4, []]);
  assert.deepEqual((await operator.run()).report.plans, report.plans, 'the same inputs give the same plan');
  const paidPlan = report.plans.at(-1).planSha256; const caps = ['--max-spend-micro-usd', '6000', '--max-provider-requests', '4'];
  const codeOf = async (...extra) => (await operator.run('--authorize-plan', ...extra)).report.code;
  assert.equal(await codeOf(paidPlan), 'LIVE_VALIDATION_AGGREGATE_AUTHORIZATION_REQUIRED', 'without repeated limits');
  assert.equal(await codeOf(paidPlan, ...caps), 'LIVE_VALIDATION_HOSTED_REHEARSALS_REQUIRED', 'without rehearsals');
  assert.equal(await codeOf(report.plans[0].planSha256, ...caps), 'LIVE_VALIDATION_AGGREGATE_AUTHORIZATION_REQUIRED', 'a rehearsal cannot be given a spending limit');
  assert.deepEqual([operator.started.length, operator.claims.size, operator.asked.length], [0, 0, 0], 'no secret is asked for a refused command');

  const receipts = [];
  for (const plan of report.plans.slice(0, 3)) {
    const { report: rehearsed } = await operator.run('--authorize-plan', plan.planSha256);
    const [execution] = rehearsed.executions;
    assert.deepEqual([rehearsed.code, execution.status, execution.receipt.scope, execution.receipt.rehearsal, execution.receipt.paidProviderRequests, rehearsed.planSha256], ['LIVE_VALIDATION_EXECUTION_COMPLETE', 'PASS', 'RAILWAY_PROVIDER_FREE_REHEARSAL', plan.rehearsal, 0, plan.planSha256]);
    receipts.push(execution.directory);
    assert.deepEqual([operator.messages.at(-1).status, operator.messages.at(-1).runDirectory], ['DEPLOYING', execution.directory], 'an interrupted command has already said what to clean up');
    assert.equal(operator.notes.at(-1).runId, execution.receipt.runId);
  }
  assert.ok(operator.started.every(({ options }) => options.credential === 'absent' && options.controllerSha === CONTROLLER_SHA && options.candidateSha === CANDIDATE_SHA));
  assert.equal(calls.length, 0);
  assert.equal(await codeOf(report.plans[0].planSha256), 'LIVE_VALIDATION_RUN_REPLAY_FORBIDDEN');
  assert.equal(operator.started.length, 3, 'a used digest deploys nothing');

  const all = ['--rehearsal-receipts', receipts.join()];
  assert.equal(await codeOf(paidPlan, ...caps, '--rehearsal-receipts', receipts.slice(0, 2).join()), 'LIVE_VALIDATION_HOSTED_REHEARSALS_REQUIRED');
  assert.equal(await codeOf(paidPlan, ...caps, '--rehearsal-receipts', [receipts[0], receipts[0], receipts[1]].join()), 'LIVE_VALIDATION_HOSTED_REHEARSALS_REQUIRED');
  assert.equal(await codeOf(paidPlan, '--max-spend-micro-usd', '6001', '--max-provider-requests', '4', ...all), 'LIVE_VALIDATION_AGGREGATE_AUTHORIZATION_REQUIRED');
  const edited = path.join(scratch(t), 'edited'); cpSync(receipts[2], edited, { recursive: true });
  writeFileSync(path.join(edited, HOSTED_RECEIPT_FILE), readFileSync(path.join(edited, HOSTED_RECEIPT_FILE), 'utf8').replace('"elapsedMs"', '"elapsedMS"'));
  assert.equal(await codeOf(paidPlan, ...caps, '--rehearsal-receipts', [receipts[0], receipts[1], edited].join()), 'LIVE_VALIDATION_HOSTED_SIGNATURE_INVALID');
  assert.deepEqual([calls.length, operator.claims.size], [0, 3], 'nothing was paid or claimed by a refused authorization');

  const { report: paid } = await operator.run('--authorize-plan', paidPlan, ...caps, ...all);
  assert.deepEqual([paid.code, paid.executions[0].status, paid.executions[0].receipt.scope, paid.executions[0].receipt.paidProviderRequests], ['LIVE_VALIDATION_EXECUTION_COMPLETE', 'PASS', 'RAILWAY_LIVE_OPENAI', 3]);
  assert.deepEqual([calls.length, operator.started.at(-1).options.credential], [3, 'sealed']);
  assert.match(paid.remaining[0], /do not cover the longest possible answers/u);
  const everything = JSON.stringify([paid, operator.messages, operator.notes]);
  for (const secret of [PROVIDER_KEY, PASSPHRASE, TOKEN]) assert.equal(everything.includes(secret), false);
  assert.notEqual(await operator.planOf('paid', '--attempt', '2'), paidPlan, 'another attempt needs another authorization');
});

test('a deployment is refused if the plan no longer describes what would run', { timeout: 60_000 }, async t => {
  const operator = await createOperator(t); const plan = await operator.planOf('normal'); const { state } = operator;
  const attempt = async change => { const earlier = { ...state }; Object.assign(state, change); try { return (await operator.run('--authorize-plan', plan)).report.code; } catch (error) { return error.code; } finally { Object.assign(state, earlier, { evidence: state.evidence }); } };
  assert.equal(await attempt({ controller: '1'.repeat(40) }), 'LIVE_VALIDATION_AGGREGATE_AUTHORIZATION_REQUIRED');
  assert.equal(await attempt({ controller: null }), 'LIVE_VALIDATION_AGGREGATE_AUTHORIZATION_REQUIRED');
  assert.equal(await attempt({ base: '1'.repeat(40) }), 'LIVE_VALIDATION_AGGREGATE_AUTHORIZATION_REQUIRED');
  assert.equal(await attempt({ head: '1'.repeat(40) }), 'LIVE_VALIDATION_CANDIDATE_SHA_MISMATCH');
  assert.equal(await attempt({ pushed: false }), 'LIVE_VALIDATION_HOSTED_CONTROLLER_NOT_PUSHED');
  // The pull request moves after the plan was matched, right before the deployment.
  let reads = 0; const { get } = operator.dependencies.github;
  operator.dependencies.github = { get: route => { if (/\/pulls\//u.test(route) && (reads += 1) === 3) state.head = '1'.repeat(40); return get(route); } };
  assert.equal((await operator.run('--authorize-plan', plan)).report.code, 'LIVE_VALIDATION_PR_HEAD_GATE_FAILED');
  assert.deepEqual([operator.started.length, operator.claims.size], [0, 0]);
});

test('operator files are refused inside a checkout, without content or with another passphrase', async t => {
  const operator = await createOperator(t); const plan = await operator.planOf('normal'); const file = path.join(operator.operator, 'controller.key'); const own = readFileSync(file, 'utf8');
  const code = async () => (await operator.run('--authorize-plan', plan)).report.code;
  writeFileSync(file, ''); assert.equal(await code(), 'LIVE_VALIDATION_OPERATOR_FILE_UNSAFE');
  writeFileSync(file, lockControllerKey(createHostedControllerKey().privateKey, PASSPHRASE)); assert.equal(await code(), 'LIVE_VALIDATION_HOSTED_CONTROLLER_KEY_INVALID', 'a key that Railway does not know');
  writeFileSync(file, own); operator.state.passphrase = 'another passphrase'; assert.equal(await code(), 'LIVE_VALIDATION_HOSTED_CONTROLLER_KEY_INVALID');
  const inside = path.join(ROOT, 'infra/live-validation/hosted');
  await assert.rejects(runHostedLiveValidation(['--pr', '11', '--target', 'railway', '--operator-dir', inside, '--evidence-dir', path.join(scratch(t), 'e')], operator.registry.get('synthetic-lesson'), operator.dependencies), refused('LIVE_VALIDATION_OPERATOR_FILE_UNSAFE'));
  assert.deepEqual([operator.started.length, operator.claims.size], [0, 0]);
});

test('nothing that can be seen in advance uses an authorization up', { timeout: 60_000 }, async t => {
  const operator = await createOperator(t); const plan = await operator.planOf('normal'); const { dependencies, state } = operator;
  const code = async () => (await operator.run('--authorize-plan', plan)).report.code;
  state.inspection = 'LIVE_VALIDATION_RUNTIME_ALREADY_ACTIVE'; assert.equal(await code(), 'LIVE_VALIDATION_RUNTIME_ALREADY_ACTIVE'); state.inspection = null;
  const { createDriver } = dependencies; dependencies.createDriver = () => { throw Object.assign(new Error('path'), { code: 'LIVE_VALIDATION_DAEMON_PYTHON_REQUIRED' }); };
  assert.equal(await code(), 'LIVE_VALIDATION_DAEMON_PYTHON_REQUIRED'); dependencies.createDriver = createDriver;
  // The report of an earlier command is still in its place. The result of a run would have nowhere to go.
  const directory = path.join(operator.root, String(state.evidence + 1)); mkdirSync(directory, { recursive: true }); writeFileSync(path.join(directory, 'hosted-live-validation.md'), 'earlier');
  await assert.rejects(operator.run('--authorize-plan', plan), refused('LIVE_VALIDATION_REPORT_DESTINATION_OCCUPIED'));
  assert.deepEqual([operator.started.length, operator.claims.size, readFileSync(path.join(directory, 'hosted-live-validation.md'), 'utf8')], [0, 0, 'earlier']);
  assert.equal(await code(), 'LIVE_VALIDATION_EXECUTION_COMPLETE', 'the same digest still works');
});

test('a report names what a person still has to settle, for a hosted run and for a local one', { timeout: 60_000 }, async t => {
  const stop = async roles => { await roles?.stop(); return { status: 'FAIL', stopped: [], failures: ['guard:LIVE_VALIDATION_CLEANUP_STOP_READBACK_FAILED'] }; };
  const operator = await createOperator(t); const { createRailwayTopology } = operator.dependencies; const plan = await operator.planOf('normal'); operator.state.webhooks = 'REVIEWED_BY_OPERATOR';
  operator.dependencies.createRailwayTopology = options => { const topology = createRailwayTopology(options); return { ...topology, stop() { return stop(this.roles); } }; };
  const { report: hosted } = await operator.run('--authorize-plan', plan); const [execution] = hosted.executions;
  assert.deepEqual([execution.receipt.environment.webhooks, execution.receipt.cleanup.status], ['REVIEWED_BY_OPERATOR', 'FAIL']);
  assert.ok(hosted.remaining.some(item => /notification rules.*rests on the review that the operator recorded/u.test(item)) && hosted.remaining.some(item => /Repeat it with --cleanup/u.test(item)), hosted.remaining.join());
  // A local rehearsal has no journal, so that advice would lead nowhere.
  operator.dependencies.createLocalTopology = options => { let roles; return { kind: 'local', expected: { controllerSha: CONTROLLER_SHA, sourceSha256: 'e'.repeat(64) }, async start() { roles = await startRoles(t, { definitions: [lessonDefinition({ synthetic: { ...lessonDefinition().synthetic, delayMs: { answer: 700 } } })], controllerPublicKey: options.publicKey }); return roles.topology.start(); }, restart: role => roles.topology.restart(role), stop: () => stop(roles) }; };
  const { report: local } = await operator.run('--offline-only', '--rehearse', '--rehearsal', 'normal');
  assert.ok(local.remaining.some(item => /Cleanup is incomplete/u.test(item)) && !local.remaining.some(item => /--cleanup/u.test(item)), local.remaining.join());
});

test('the command ends with an error for a failed or blocked run only', () => {
  const report = (code, ...statuses) => ({ code, offline: [], executions: statuses.map(status => ({ status, receipt: {} })) });
  for (const [code, ...statuses] of [['LIVE_VALIDATION_PLAN_READY'], ['LIVE_VALIDATION_HOSTED_ENVIRONMENT_READY'], ['LIVE_VALIDATION_HOSTED_CLEANUP_COMPLETE'], ['LIVE_VALIDATION_OFFLINE_COMPLETE', 'REHEARSED'], ['LIVE_VALIDATION_EXECUTION_COMPLETE', 'PASS'], ['LIVE_VALIDATION_EXECUTION_COMPLETE', 'REVIEW_REQUIRED'],
    ['LIVE_VALIDATION_EXECUTION_COMPLETE', 'PASS_WITH_REPORTED_INCOMPLETE']]) assert.equal(isFailedUniversalReport(report(code, ...statuses)), false, code + statuses);
  for (const [code, ...statuses] of [['LIVE_VALIDATION_CLEANUP_BLOCKED'], ['LIVE_VALIDATION_AUTODEPLOY_FORBIDDEN'], ['LIVE_VALIDATION_EXECUTION_COMPLETE', 'FAILED'], ['LIVE_VALIDATION_EXECUTION_COMPLETE', 'PASS', 'BLOCKED']]) assert.equal(isFailedUniversalReport(report(code, ...statuses)), true, code + statuses);
  assert.equal(isFailedUniversalReport({ ...report('LIVE_VALIDATION_OFFLINE_COMPLETE'), offline: [{ status: 'FAILED' }] }), true);
});

test('a run counts only if both checkouts stayed the same while the client ran', { timeout: 60_000 }, async t => {
  for (const [change, code] of [[{ checkout: '1'.repeat(40) }, 'LIVE_VALIDATION_CANDIDATE_SHA_MISMATCH'], [{ controller: '1'.repeat(40) }, 'LIVE_VALIDATION_HOSTED_CONTROLLER_CHANGED'], [{ controller: null }, 'LIVE_VALIDATION_HOSTED_CONTROLLER_CHANGED']]) {
    const operator = await createOperator(t, { inspect: async () => { Object.assign(operator.state, change); } });
    const { report } = await operator.run('--authorize-plan', await operator.planOf('normal'));
    assert.deepEqual([report.code, report.executions[0].status, report.executions[0].receipt.cleanup.status], [code, 'BLOCKED', 'PASS']);
  }
});

test('a paid run accepts only passed rehearsals of exactly the same candidate, controller, profile and target', async t => {
  const operator = await createOperator(t); const { report } = await operator.run(); const paid = report.plans.at(-1).planSha256;
  const privateKey = unlockControllerKey(readFileSync(path.join(operator.operator, 'controller.key'), 'utf8'), PASSPHRASE);
  const right = { status: 'PASS', scope: 'RAILWAY_PROVIDER_FREE_REHEARSAL', paidProviderRequests: 0, cleanup: { status: 'PASS' }, commitSha: CANDIDATE_SHA, controllerSha: CONTROLLER_SHA, profile: { sha256: operator.registry.digest('synthetic-lesson') }, targetSha256: hostedTargetSha256(operator.target) };
  const code = async (change, key = privateKey) => {
    const directories = ['normal', 'maximum', 'interrupted'].map(rehearsal => { const directory = scratch(t); writeHostedReceipt(directory, { ...right, rehearsal, runId: randomUUID(), ...(rehearsal === 'maximum' ? change : {}) }, key); return directory; });
    return (await operator.run('--authorize-plan', paid, '--max-spend-micro-usd', '6000', '--max-provider-requests', '4', '--rehearsal-receipts', directories.join())).report.code;
  };
  operator.state.inspection = 'LIVE_VALIDATION_PROVIDER_KEY_REQUIRED'; // The step after the receipts. It shows that they were accepted.
  assert.equal(await code({}), 'LIVE_VALIDATION_PROVIDER_KEY_REQUIRED');
  for (const change of [{ status: 'FAILED' }, { status: 'BLOCKED' }, { cleanup: { status: 'FAIL' } }, { cleanup: undefined }, { scope: 'LOCAL_HOSTED_TOPOLOGY_PROVIDER_FREE' }, { paidProviderRequests: 1 }, { paidProviderRequests: null }, { commitSha: '1'.repeat(40) }, { controllerSha: '1'.repeat(40) },
    { profile: { sha256: '1'.repeat(64) } }, { targetSha256: '1'.repeat(64) }, { rehearsal: 'failures' }, { rehearsal: 'normal' }]) assert.equal(await code(change), 'LIVE_VALIDATION_HOSTED_REHEARSALS_REQUIRED', JSON.stringify(change));
  assert.equal(await code({}, readHostedPrivateKey(createHostedControllerKey().privateKey)), 'LIVE_VALIDATION_HOSTED_SIGNATURE_INVALID');
  assert.deepEqual([operator.started.length, operator.claims.size], [0, 0]);
});

test('an inspection reads only, and says what the environment could run', async t => {
  const operator = await createOperator(t); const { dependencies, state } = operator; Object.assign(dependencies, { github: { get: forbidden('GitHub') }, readGitState: forbidden('Git'), evidenceDirectory: forbidden('a directory') });
  const inspect = async () => { const { report } = await runHostedLiveValidation(['--pr', '11', '--target', 'railway', '--inspect', '--operator-dir', operator.operator], operator.registry.get('synthetic-lesson'), dependencies); return [report.code, report.inspection]; };
  const facts = { services: 4, webhooks: 'NONE', unreviewedNotificationRuleIds: [] };
  assert.deepEqual(await inspect(), ['LIVE_VALIDATION_HOSTED_ENVIRONMENT_READY', { usableFor: 'rehearsal', sealedProviderKey: false, ...facts }]);
  state.inspection = 'LIVE_VALIDATION_AUTODEPLOY_FORBIDDEN'; assert.deepEqual(await inspect(), ['LIVE_VALIDATION_AUTODEPLOY_FORBIDDEN', { usableFor: null, code: 'LIVE_VALIDATION_AUTODEPLOY_FORBIDDEN', field: null }]);
  const { createRailwayTopology } = dependencies; state.inspection = null;
  dependencies.createRailwayTopology = options => ({ async inspect() { if (options.credential === 'absent') throw Object.assign(new Error('key'), { code: 'LIVE_VALIDATION_HOSTED_CREDENTIAL_PRESENT' }); return createRailwayTopology(options).inspect(); } });
  assert.deepEqual(await inspect(), ['LIVE_VALIDATION_HOSTED_ENVIRONMENT_READY', { usableFor: 'paid', sealedProviderKey: true, ...facts }]);
  // Rules that nobody has looked at are named, although the environment cannot be used before somebody has.
  const found = { services: 4, webhooks: 'UNREVIEWED', unreviewedNotificationRuleIds: [randomUUID()] }; const code = 'LIVE_VALIDATION_HOSTED_WEBHOOKS_UNVERIFIED';
  dependencies.createRailwayTopology = () => ({ async inspect() { throw Object.assign(new Error('rules'), { code, inspection: found }); } });
  assert.deepEqual(await inspect(), [code, { usableFor: null, code, field: null, ...found }]); assert.equal(isFailedUniversalReport((await runHostedLiveValidation(['--pr', '11', '--target', 'railway', '--inspect', '--operator-dir', operator.operator], operator.registry.get('synthetic-lesson'), dependencies)).report), true);
  assert.deepEqual([operator.started.length, new Set(operator.asked)], [0, new Set(['Railway project token'])], 'the controller key is not needed for reading');
});

test('connecting needs a committed and pushed controller, asks for the project token only and ends with an inspection', async t => {
  const operator = await createOperator(t); const { asked, dependencies, state } = operator; const done = []; dependencies.evidenceDirectory = forbidden('a directory'); const { createRailwayTopology } = dependencies;
  dependencies.createRailwayTopology = options => ({ ...createRailwayTopology(options), async connect() { if (state.refusal) throw Object.assign(new Error('refused'), state.refusal); done.push([options.controllerSha, options.directory]); } });
  const connect = async () => { const { report } = await runHostedLiveValidation(['--pr', '11', '--target', 'railway', '--connect', '--operator-dir', operator.operator], operator.registry.get('synthetic-lesson'), dependencies); return [report.code, report.inspection]; };
  state.controller = null; await assert.rejects(connect(), refused('LIVE_VALIDATION_TRUSTED_CHECKOUT_INVALID')); state.controller = CONTROLLER_SHA;
  state.pushed = false; await assert.rejects(connect(), refused('LIVE_VALIDATION_HOSTED_CONTROLLER_NOT_PUSHED')); state.pushed = true;
  assert.deepEqual([asked, done], [[], []], 'no secret is asked for a refused command');
  const facts = { services: 4, sealedProviderKey: false, webhooks: 'NONE', unreviewedNotificationRuleIds: [] };
  assert.deepEqual(await connect(), ['LIVE_VALIDATION_HOSTED_ENVIRONMENT_READY', { connectedCommitSha: CONTROLLER_SHA, usableFor: 'rehearsal', ...facts }]);
  assert.deepEqual([asked, done], [['Railway project token'], [[CONTROLLER_SHA, operator.operator]]]);
  // The sources are connected, but something else is still missing. Or nothing was connected at all.
  state.inspection = 'LIVE_VALIDATION_INVENTORY_PUBLIC_ROUTE_FORBIDDEN'; assert.deepEqual(await connect(), [state.inspection, { connectedCommitSha: CONTROLLER_SHA, usableFor: null, code: state.inspection, field: null }]);
  state.refusal = { code: 'LIVE_VALIDATION_HOSTED_DEPLOYMENT_UNEXPECTED', field: 'guard' }; assert.deepEqual(await connect(), [state.refusal.code, { connectedCommitSha: null, usableFor: null, ...state.refusal }]);
  assert.deepEqual([operator.started.length, operator.claims.size], [0, 0]);
});

test('a local rehearsal runs all three kinds, and is never reported as hosted', { timeout: 60_000 }, async t => {
  const definition = lessonDefinition({ synthetic: { ...lessonDefinition().synthetic, delayMs: { answer: 700 } } }); const made = [];
  const operator = await createOperator(t, { dependencies: { createRailwayTopology: forbidden('a Railway deployment'), createApi: forbidden('the Railway API'), claimPaidPlan: forbidden('a claim'),
    createLocalTopology: options => { let roles; made.push(options); return { kind: 'local', expected: { controllerSha: CONTROLLER_SHA, sourceSha256: 'e'.repeat(64) }, async start() { roles = await startRoles(t, { definitions: [definition], controllerPublicKey: options.publicKey }); return roles.topology.start(); }, restart: role => roles.topology.restart(role),
      async stop() { await roles?.stop(); return { status: 'PASS', stopped: [], failures: [] }; } }; } } });
  const { report } = await operator.run('--offline-only', '--rehearse');
  assert.deepEqual([report.code, report.executions.map(job => [job.rehearsal, job.status, job.code, job.receipt.scope])],
    ['LIVE_VALIDATION_OFFLINE_COMPLETE', ['normal', 'maximum', 'interrupted'].map(kind => [kind, 'REHEARSED', 'LIVE_VALIDATION_HOSTED_CRITERIA_MET', 'LOCAL_HOSTED_TOPOLOGY_PROVIDER_FREE'])]);
  assert.ok(report.remaining.some(item => /has not run on Railway/u.test(item)));
  assert.ok(!report.remaining.some(item => /Cleanup/u.test(item)));
  assert.ok(made.every(options => options.publicKey !== operator.controllerPublicKey), "the operator's key is not used for a local rehearsal");
  assert.deepEqual((await operator.run('--offline-only', '--rehearse', '--rehearsal', 'normal')).report.executions.length, 1);
  // Those receipts cannot open a paid run.
  const paid = await operator.planOf('paid');
  assert.equal((await operator.run('--authorize-plan', paid, '--max-spend-micro-usd', '6000', '--max-provider-requests', '4', '--rehearsal-receipts', report.executions.map(job => job.directory).join())).report.code, 'LIVE_VALIDATION_HOSTED_SIGNATURE_INVALID');
});

test('cleanup closes the interrupted run first, uses its journal and starts nothing', async t => {
  const operator = await createOperator(t); const directory = scratch(t); const made = []; const closed = []; let clean = true; const cleaned = [];
  Object.assign(operator.dependencies, { persistence: { attempts: 3, intervalMs: 1 }, cleanClient: async (profile, place) => { cleaned.push([profile.id, place]); closed.push('files'); return clean; } });
  let entrance = async () => {}; operator.dependencies.createRailwayTopology = options => { made.push(options); return { assertOwnEntrance: () => entrance(), stop: async () => { closed.push('stop'); return { status: 'PASS', stopped: ['guard'], failures: [] }; } }; };
  const cleanup = () => runHostedLiveValidation(['--pr', '11', '--target', 'railway', '--cleanup', '--operator-dir', operator.operator, '--evidence-dir', directory], operator.registry.get('synthetic-lesson'), operator.dependencies);
  await assert.rejects(cleanup(), refused('LIVE_VALIDATION_CLEANUP_STATE_INVALID'));
  const privateKey = unlockControllerKey(readFileSync(path.join(operator.operator, 'controller.key'), 'utf8'), PASSPHRASE);
  const journal = change => {
    const message = { version: 'arcanos-hosted-deployments/v1', controllerSha: CONTROLLER_SHA, candidateSha: CANDIDATE_SHA,
      prNumber: 11, profileId: 'synthetic-lesson', directorySha256: validationHash(realpathSync.native(directory)),
      resourcesSha256: hostedResourcesSha256(operator.target), inventory: { sealedProviderKey: false },
      attempts: { guard: { before: null, atMs: 0 } }, deployments: { guard: randomUUID() }, ...change };
    const { signature } = sealHostedMessage(privateKey, message);
    writeFileSync(path.join(directory, HOSTED_JOURNAL), JSON.stringify({ ...message, signature }));
  };
  for (const mismatch of [{ prNumber: 12 }, { profileId: 'other' }]) {
    journal(mismatch);
    await assert.rejects(cleanup(), refused('LIVE_VALIDATION_CLEANUP_STATE_INVALID'));
  }
  assert.deepEqual([made, closed, operator.asked], [[], [], []]);
  journal({});
  const { report } = await cleanup();
  assert.deepEqual([report.code, report.cleanup.stopped, report.cleanup.runId, report.cleanup.usage, made[0].controllerSha, made[0].credential, made[0].directory], ['LIVE_VALIDATION_HOSTED_CLEANUP_COMPLETE', ['guard'], null, null, CONTROLLER_SHA, 'absent', directory]);
  assert.deepEqual([readdirSync(directory), cleaned], [[HOSTED_JOURNAL], [['synthetic-lesson', path.join(directory, 'client')]]]);
  clean = false; const left = (await cleanup()).report; clean = true;
  assert.deepEqual([left.code, left.cleanup.status, left.cleanup.failures], ['LIVE_VALIDATION_CLEANUP_BLOCKED', 'FAIL', ['client:LIVE_VALIDATION_HOSTED_CLIENT_FILES_LEFT']]);

  // The services still run and know the run. Its spending is read before they are stopped.
  const runId = randomUUID(); const usage = { requests: 5, committedMicroUsd: 40 };
  let busy = 2; // The edge answers the first requests itself.
  const server = createServer(async (request, response) => { if (busy > 0) { busy -= 1; request.resume(); response.writeHead(502); return response.end('Bad gateway'); } const chunks = []; for await (const chunk of request) chunks.push(chunk);
    closed.push([request.url, openHostedCommand(readHostedPublicKey(operator.controllerPublicKey), JSON.parse(Buffer.concat(chunks)), 'close').runId]); response.setHeader('content-type', 'application/json'); return response.end(JSON.stringify({ usage: { closeReason: 'CONTROLLER_CLOSED', usage } })); });
  await new Promise(resolve => { server.listen(0, '127.0.0.1', resolve); }); defer(t, () => new Promise(resolve => { server.close(resolve); server.closeAllConnections(); }));
  const { fetch: original } = globalThis; t.mock.method(globalThis, 'fetch', (url, init) => original(String(url).replace(operator.target.publicOrigin, `http://127.0.0.1:${server.address().port}`), init));
  journal({ runId }); closed.length = 0; const second = await cleanup();
  assert.deepEqual([second.report.cleanup.runId, second.report.cleanup.closeReason, second.report.cleanup.usage, second.report.cleanup.usageReadback, closed], [runId, 'CONTROLLER_CLOSED', usage, undefined, [['/validation/close', runId], 'stop', 'files']]);
  // Nobody answers any more. The services are stopped all the same, and the report says what is missing.
  busy = 100; const silent = (await cleanup()).report; assert.deepEqual([silent.code, silent.cleanup.usage, silent.cleanup.usageReadback, 100 - busy], ['LIVE_VALIDATION_HOSTED_CLEANUP_COMPLETE', null, 'unavailable', 3]);
  // Railway does not confirm the address. Then nobody is asked, the report says so, and the services are stopped all the same.
  busy = 0; closed.length = 0; const code = 'LIVE_VALIDATION_HOSTED_ENTRANCE_NOT_OWNED'; entrance = async () => { throw Object.assign(new Error('moved'), { code }); };
  const { cleanup: unsent } = (await cleanup()).report; assert.deepEqual([unsent.status, unsent.closeNotSent, unsent.usageReadback, unsent.usage, closed], ['PASS', code, 'unavailable', null, ['stop', 'files']]);
});

test('each registered profile has its driver and evaluator, and an unknown one is refused', () => {
  for (const id of HOSTED_PROFILES.ids) assert.equal(typeof hostedEvaluator(HOSTED_PROFILES.get(id)), 'function');
  const profile = registryOf(lessonDefinition()).get('synthetic-lesson');
  assert.throws(() => hostedEvaluator(profile), refused('LIVE_VALIDATION_HOSTED_EVALUATOR_UNSUPPORTED'));
  // An unknown client, and one whose needs the profile does not declare.
  for (const driver of ['http', 'ios-simulator', '__proto__', 'native-windows-daemon']) assert.throws(() => createHostedDriver({ ...profile, driver }, {}), refused('LIVE_VALIDATION_HOSTED_DRIVER_UNSUPPORTED'), driver);
  assert.ok(existsSync(path.join(ROOT, 'daemon-python/scripts/run_hosted_daemon_validation.py')));
  assert.equal(execFileSync('git', ['-C', ROOT, 'ls-files', '.env', '*.key', '*.token'], { encoding: 'utf8' }), '');
});
