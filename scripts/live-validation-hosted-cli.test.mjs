import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { createHostedDriver, createRemoteRehearsalDriver, HOSTED_EXPLANATIONS, hostedEvaluator, selectHostedProfile } from './live-validation-hosted-acceptance.mjs';
import { PYTHON_CLIENT_FILES } from './live-validation-hosted-python-driver.mjs';
import { validationHash } from './live-validation-bootstrap.mjs';
import { sealHostedMessage, sha256 } from './live-validation-hosted-wire.mjs';
import { HOSTED_RECEIPT_FILE, hostedStagesOf, initializeHostedOperatorDirectory, lockControllerKey, parseHostedArguments, runHostedLiveValidation, unlockControllerKey, writeHostedReceipt, verdictOfHosted } from './live-validation-hosted-cli.mjs';
import { HOSTED_PROFILES } from './live-validation-hosted-profiles.mjs';
import { HOSTED_JOURNAL } from './live-validation-hosted-railway.mjs';
import { HOSTED_SUITE_DEFINITIONS } from './live-validation-hosted-suite.mjs';
import { ask, CANDIDATE_SHA, CONTROLLER_SHA, createSyntheticDriver, defer, evaluateSynthetic, lessonDefinition, PROVIDER_KEY, registryOf, scoreDefinition, scratch, startRoles, TREE_SHA } from './live-validation-hosted-testkit.mjs';
import { hostedResourcesSha256, hostedTargetSha256 } from './live-validation-hosted-target.mjs';
import { createHostedControllerKey, hostedPublicKeyOf, openHostedCommand, readHostedPrivateKey, readHostedPublicKey } from './live-validation-hosted-wire.mjs';
import { explainValidationCode } from './live-validation-messages.mjs';
import { selectSuites } from './live-validation-suites.mjs';
import { inspectUniversalPr, isFailedUniversalReport, parseUniversalLiveArguments, runUniversalLiveValidation, universalSummary } from './validate-live.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BASE_SHA = 'b'.repeat(40);
const refused = code => ({ code });
const forbidden = name => () => assert.fail(name + ' must not be used');
const PASSPHRASE = 'test passphrase of the operator'; const TOKEN = 'test-project-token-of-the-operator';
const createGitHub = ({ number = 11, head = () => CANDIDATE_SHA, base = () => BASE_SHA, pushed = true, main = () => CANDIDATE_SHA, inMain = () => true, heads = () => [] } = {}) => ({ async get(route) {
  // Lookups without a pull request: main, a commit of this repository or of a fork, and what main contains.
  if (route === '/repos/pbjustin/Arcanos/git/ref/heads/main') return { object: { sha: main() } };
  const [, kind, named] = /\/(git\/commits|compare|commits)\/([a-f0-9]{40})(?:$|\.\.\.main\?|\/branches-where-head$)/u.exec(route) ?? [];
  if (kind === 'git/commits') return { sha: named, tree: { sha: TREE_SHA } };
  if (kind === 'compare') return inMain(named) ? { status: named === main() ? 'identical' : 'ahead', merge_base_commit: { sha: named } } : { status: 'diverged', merge_base_commit: { sha: BASE_SHA } };
  if (route.endsWith('/branches-where-head')) return heads(named).map(sha => ({ name: 'feature', commit: { sha } }));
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

test('one domain prefers its own conversation, then the suite of that module, and nothing is chosen by default', () => {
  const [suite] = HOSTED_SUITE_DEFINITIONS; const lesson = lessonDefinition({ covers: ['synthetic-school', 'synthetic-sports', 'synthetic-music'] });
  const suiteOf = module => ({ ...suite, id: 'suite-' + module, suite: module, domain: module, covers: [module] });
  const registry = registryOf(lesson, scoreDefinition(), suiteOf('synthetic-school'), suiteOf('synthetic-music'), suiteOf('synthetic-art'));
  const select = (...argv) => selectHostedProfile([...argv, '--source', 'main', '--target', 'railway'], registry)?.id;
  assert.deepEqual([['--domain', 'synthetic-school'], ['--domain', 'synthetic-sports'], ['--domain', 'synthetic-music'], ['--domain', 'synthetic-art'], ['--domain', 'synthetic-school,synthetic-sports'], ['--suite', 'synthetic-school'], ['--profile', 'suite-synthetic-art']].map(argv => select(...argv)),
    ['synthetic-lesson', 'synthetic-score', 'suite-synthetic-music', 'suite-synthetic-art', 'synthetic-lesson', 'suite-synthetic-school', 'suite-synthetic-art']);
  for (const argv of [[], ['--domain', 'synthetic-dance'], ['--domain', 'synthetic-art,synthetic-school'], ['--profile', 'synthetic-lesson,synthetic-score']]) assert.equal(select(...argv), undefined, argv.join(' '));
  assert.equal(selectHostedProfile(['--domain', 'synthetic-school', '--source', 'main', '--target', 'local'], registry), undefined);
  // The profiles that really are registered.
  const real = domain => selectHostedProfile(['--domain', domain, '--source', 'main', '--target', 'railway'])?.id;
  assert.deepEqual([real('core'), real('daemon'), real('core,daemon'), selectHostedProfile(['--suite', 'docs', '--pr', '1640', '--target', 'railway']).id], ['core-daemon-foundation', 'core-daemon-fern', 'core-daemon-foundation', 'suite-docs']);
});

test('a combination that cannot run is refused with its own reason, before anything is read or asked', async t => {
  const untouched = { ...inert, environment: {}, github: { get: forbidden('GitHub') }, readGitState: forbidden('Git'), git: forbidden('Git'), evidenceDirectory: forbidden('a directory') };
  const place = path.resolve('/operator'); const plan = ['--authorize-plan', 'f'.repeat(64)]; const rehearse = ['--offline-only', '--rehearse'];
  const main = ['--source', 'main', '--target', 'railway']; const docs = ['--suite', 'docs']; const fern = ['--profile', 'core-daemon-fern']; const foundation = ['--profile', 'core-daemon-foundation'];
  const paid = [...plan, '--max-spend-micro-usd', '500000', '--max-provider-requests', '10'];
  const cases = [
    ['LIVE_VALIDATION_SOURCE_WITH_PR', [...main, ...docs, '--pr', '11']], ['LIVE_VALIDATION_SOURCE_WITH_PR', [...main, ...fern, '--commit-sha', CANDIDATE_SHA]],
    ['LIVE_VALIDATION_SOURCE_INVALID', ['--source', 'origin/main', '--target', 'railway', ...docs]],
    ...['local', 'commit'].flatMap(source => ['railway', 'hybrid'].map(target => ['LIVE_VALIDATION_SOURCE_NOT_ON_GITHUB', ['--source', source, '--target', target, ...fern]])),
    ['LIVE_VALIDATION_RAILWAY_DEFERRED', main], ['LIVE_VALIDATION_RAILWAY_DEFERRED', ['--source', 'main', '--target', 'both', ...docs]], ['LIVE_VALIDATION_RAILWAY_DEFERRED', [...main, '--profile', 'core-daemon-fren']],
    ['LIVE_VALIDATION_HOSTED_ONE_SUITE_PER_RUN', [...main, '--suite', 'docs,types']], ['LIVE_VALIDATION_SUITE_UNKNOWN', [...main, '--suite', 'nonsense']], ['LIVE_VALIDATION_SUITE_SELECTION_CONFLICT', [...main, ...docs, '--domain', 'core']],
    ['LIVE_VALIDATION_HOSTED_SUITE_HYBRID_UNSUPPORTED', ['--source', 'main', '--target', 'hybrid', ...docs]], ['LIVE_VALIDATION_HOSTED_SUITE_UNPAID', [...main, ...docs, ...paid]],
    ['LIVE_VALIDATION_HOSTED_REMOTE_PAID_UNAVAILABLE', [...main, ...foundation, ...paid]],
    ['LIVE_VALIDATION_HOSTED_CLIENT_CONFLICT', [...main, ...fern, '--candidate-dir', place]], ['LIVE_VALIDATION_HOSTED_CLIENT_CONFLICT', [...main, ...fern, ...rehearse, '--windows-python', place]], ['LIVE_VALIDATION_HOSTED_CLIENT_CONFLICT', [...main, ...docs, '--postgres-bin', place]],
    ['LIVE_VALIDATION_HOSTED_CLIENT_CONFLICT', ['--source', 'main', '--target', 'hybrid', ...fern, '--remote-python', '--operator-dir', place]],
    ['LIVE_VALIDATION_HOSTED_CONTAINER_CLIENT_REQUIRED', [...main, ...fern, ...rehearse, '--postgres-bin', place]], ['LIVE_VALIDATION_HOSTED_MODE_UNSUPPORTED', [...main, ...docs, ...rehearse, '--rehearsal', 'maximum']],
    ['LIVE_VALIDATION_HOSTED_LOCAL_CREDENTIAL_FORBIDDEN', [...main, ...fern, ...paid, '--local-key-stdin']]
  ];
  for (const [code, argv] of cases) await assert.rejects(runUniversalLiveValidation(argv, untouched), refused(code), argv.join(' '));
  // A profile without one of the two clients, and a suite that only this computer can run.
  const registry = registryOf(lessonDefinition()); const { createDriver: _native, ...own } = untouched;
  const hosted = argv => runHostedLiveValidation(argv, registry.get('synthetic-lesson'), { ...own, registry });
  await assert.rejects(hosted(main), refused('LIVE_VALIDATION_HOSTED_REMOTE_CLIENT_UNAVAILABLE'));
  await assert.rejects(hosted(['--source', 'main', '--target', 'hybrid']), refused('LIVE_VALIDATION_HOSTED_NATIVE_CLIENT_UNAVAILABLE'));
  assert.throws(() => selectHostedProfile([...main, ...docs], registry), refused('LIVE_VALIDATION_HOSTED_SUITE_LOCAL_ONLY'));
  // The command prints a reason next to every one of these codes.
  for (const code of [...cases.map(([name]) => name), 'LIVE_VALIDATION_HOSTED_REMOTE_CLIENT_UNAVAILABLE', 'LIVE_VALIDATION_HOSTED_NATIVE_CLIENT_UNAVAILABLE', 'LIVE_VALIDATION_HOSTED_SUITE_LOCAL_ONLY', 'LIVE_VALIDATION_HOSTED_REDIS_REQUIRED']) {
    assert.match(HOSTED_EXPLANATIONS[code] ?? explainValidationCode(code) ?? '', /^[-A-Z].{20,}\.$/u, code);
  }
  assert.ok(Object.values(HOSTED_EXPLANATIONS).every(text => text.length <= 330));
  assert.equal(existsSync(place), false);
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
  for (const extra of [['--offline-only', '--rehearse'], ['--candidate-dir', operator], ['--windows-python', operator], ['--attempt', '3']]) {
    assert.throws(() => parseHostedArguments([...remote, ...extra]), refused('LIVE_VALIDATION_UNIVERSAL_ARGUMENT_INVALID'));
  }
  // The remote client of this profile may only rehearse. A request to pay for it is refused before anything is read.
  const untouched = { ...inert, environment: {}, github: { get: forbidden('GitHub') }, readGitState: forbidden('Git') };
  for (const extra of [['--max-spend-micro-usd', '500000'], ['--max-provider-requests', '28'], ['--rehearsal-receipts', operator]]) {
    await assert.rejects(runUniversalLiveValidation([...remote, '--authorize-plan', native.at(-1).planSha256, ...extra], untouched), refused('LIVE_VALIDATION_HOSTED_REMOTE_PAID_UNAVAILABLE'), extra[0]);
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

/** The client that the launcher starts next to the synthetic candidate. It asks the entrance with the credential of the run. */
const askEverything = async ({ profile, token }, origin) => { const units = [];
  for (const unit of profile.fixture.units) { const reply = await ask(origin, token, { prompt: unit.prompt }); units.push({ id: unit.id, status: reply.status, value: await reply.json() }); }
  return { id: 'railway-python', completed: true, units }; };
/** A profile whose client may run next to the candidate, also in a paid run, and the operator's command for it. */
const REMOTE = { definition: lessonDefinition({ rehearsalDriver: 'railway-python', remoteModes: ['rehearsal', 'paid'], synthetic: { ...lessonDefinition().synthetic, delayMs: { answer: 700 } } }), select: ['--source', 'main', '--target', 'railway'], client: askEverything };
const answer = init => Response.json(init.method === 'GET' ? { id: 'model-a', object: 'model' } : { id: 'r', model: 'model-a', status: 'completed', output: [{ type: 'message', content: [{ type: 'output_text', text: 'Real words.' }] }], usage: { input_tokens: 20, output_tokens: 5 } });

/** An operator with a filled target, both secrets and a checkout state, and Railway played by the in-process roles on one ledger. */
async function createOperator(t, change = {}) {
  const definition = change.definition ?? lessonDefinition({ synthetic: { ...lessonDefinition().synthetic, delayMs: { answer: 700 } } });
  const registry = registryOf(definition); const operator = path.join(scratch(t), 'operator'); const candidate = scratch(t); const claims = new Set(); const started = []; const asked = []; const messages = []; const notes = [];
  const { controllerPublicKey } = initializeHostedOperatorDirectory(operator, PASSPHRASE); const ledgerFile = path.join(scratch(t), 'ledger.sqlite');
  const target = { ...JSON.parse(readFileSync(path.join(operator, 'target.json'), 'utf8')), projectId: randomUUID(), environmentId: randomUUID(), ledgerVolumeId: randomUUID(), publicOrigin: 'https://validation-ingress-isolated.up.railway.app',
    services: { guard: randomUUID(), ingress: randomUUID(), candidate: randomUUID(), postgres: randomUUID() } };
  writeFileSync(path.join(operator, 'target.json'), JSON.stringify(target));
  const state = { select: change.select ?? ['--pr', '11', '--target', 'railway'], main: CANDIDATE_SHA, inMain: true, heads: [], head: CANDIDATE_SHA, base: BASE_SHA, pushed: true, controller: CONTROLLER_SHA, checkout: CANDIDATE_SHA, passphrase: PASSPHRASE, inspection: null, webhooks: 'NONE', evidence: 0 };
  const { client } = change; let entrance;
  const dependencies = { ...inert, registry, environment: {}, github: { get: route => createGitHub({ head: () => state.head, base: () => state.base, pushed: state.pushed, main: () => state.main, inMain: () => state.inMain, heads: () => state.heads }).get(route) },
    readGitState: directory => { if (directory === candidate) return { head: state.checkout }; if (!state.controller) throw new Error('dirty'); return { head: state.controller }; },
    git: (directory, parameters) => parameters[1] === '-e' ? '' : parameters[0] === 'cat-file' ? readFileSync(path.join(ROOT, parameters[2].split(':')[1])) : TREE_SHA + '\n',
    askOperator: async questions => { asked.push(...questions); return questions.map(question => /passphrase/iu.test(question) ? state.passphrase : TOKEN); }, notify: text => messages.push(JSON.parse(text)),
    claimPaidPlan: plan => { if (claims.has(plan)) throw Object.assign(new Error('claimed'), { code: 'LIVE_VALIDATION_RUN_REPLAY_FORBIDDEN' }); claims.add(plan); }, createApi: ({ token }) => { assert.equal(token, TOKEN); return {}; },
    createRailwayTopology: options => ({ kind: 'railway', expected: { controllerSha: CONTROLLER_SHA, sourceSha256: 'e'.repeat(64) }, note: value => notes.push(value),
      async inspect() { if (state.inspection) throw Object.assign(new Error('refused'), { code: state.inspection }); return { services: 4, sealedProviderKey: options.credential === 'sealed', webhooks: state.webhooks, unreviewedNotificationRuleIds: [] }; },
      async start() { const roles = await startRoles(t, { definitions: [definition], profileId: definition.id, controllerPublicKey: options.target.controllerPublicKey, ledgerFile, ...(client ? { createClient: () => ({ stop() {}, run: input => client(input, entrance) }) } : {}), ...(options.credential === 'sealed' ? change.paid : {}) }); entrance = roles.origins.ingress; started.push({ options, roles }); Object.assign(this, { roles }); return { ...await roles.topology.start(), environment: await this.inspect() }; },
      restart(role) { return this.roles.topology.restart(role); }, async stop() { await this.roles?.stop(); return { status: 'PASS', stopped: ['guard'], failures: [] }; } }),
    createDriver: () => createSyntheticDriver(change.inspect), createRemoteDriver: () => ({ remote: true, readPrivate: () => null, run: ({ runRemote }) => runRemote() }), evaluator: () => input => ({ ...evaluateSynthetic(input), ...(input.rehearsal === 'maximum' ? { envelopeCoversLongestAnswers: false } : {}) }), ...change.dependencies };
  const root = path.join(scratch(t), 'evidence');
  const run = (...extra) => runHostedLiveValidation([...state.select, '--operator-dir', operator, ...(client ? [] : ['--candidate-dir', candidate]), '--evidence-dir', path.join(root, String(state.evidence += 1)), ...extra], registry.get(definition.id), dependencies);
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

test('a plan for merged main authorizes nothing, and keeps working by its commit when main moves on', { timeout: 60_000 }, async t => {
  const operator = await createOperator(t, REMOTE); const { state } = operator; const { report, markdownFile } = await operator.run();
  assert.deepEqual([report.code, report.source, report.containedIn, report.prNumber, report.baseSha, report.commitSha, report.treeSha, report.currentHead, report.mergeRecommendation, report.target, report.client],
    ['LIVE_VALIDATION_PLAN_READY', 'main', 'main', null, null, CANDIDATE_SHA, TREE_SHA, 'NO_PR', 'NOT_APPLICABLE_NO_PR', 'railway', 'remote']);
  assert.deepEqual([report.spending, report.futurePaidRun.authorized, report.futurePaidRun.ceiling, report.missing, report.executions], [{ mode: 'PROVIDER_FREE', authorizedMicroUsd: 0, authorizedRequests: 0 }, false, { maxSpendMicroUsd: 6_000, maxRequests: 4, maxWorkflows: 2, durationMs: 60_000 }, [], []]);
  assert.deepEqual(report.plans.map(plan => [plan.mode, plan.rehearsal, plan.clientScope, plan.maxSpendMicroUsd]), [['rehearsal', 'normal', 'railway-python', 0], ['rehearsal', 'maximum', 'railway-python', 0], ['rehearsal', 'interrupted', 'railway-python', 0], ['paid', null, 'railway-python', 6_000]]);
  assert.equal(new Set(report.plans.map(plan => plan.planSha256)).size, 4);
  const text = readFileSync(markdownFile, 'utf8');
  assert.match(text, /selected as merged main and contained in main\. No pull request is involved/u); assert.match(text, /next to the candidate on Railway/u); assert.match(text, /authorized by this command: USD 0\.00\. A later paid run needs its own approval/u);
  assert.ok(report.remaining.some(item => item.includes('--source ' + CANDIDATE_SHA)));
  assert.deepEqual([operator.started.length, operator.claims.size, operator.asked.length], [0, 0, 0]);

  // The commit's own name gives the same plan. Afterwards main has a newer commit, which nobody has planned.
  const named = ['--source', CANDIDATE_SHA, '--target', 'railway']; state.select = named;
  assert.deepEqual((await operator.run()).report.plans, report.plans);
  Object.assign(state, { select: REMOTE.select, main: '1'.repeat(40) }); const [normal] = report.plans;
  assert.equal((await operator.run('--authorize-plan', normal.planSha256)).report.code, 'LIVE_VALIDATION_AGGREGATE_AUTHORIZATION_REQUIRED');
  assert.deepEqual([operator.started.length, operator.claims.size, operator.asked.length], [0, 0, 0]);
  state.select = named; const { report: rehearsed } = await operator.run('--authorize-plan', normal.planSha256); const [{ receipt }] = rehearsed.executions;
  assert.deepEqual([rehearsed.code, receipt.status, receipt.scope, receipt.source, receipt.containedIn, receipt.prNumber, receipt.headAfterRun, receipt.paidProviderRequests, rehearsed.spending.authorizedMicroUsd],
    ['LIVE_VALIDATION_EXECUTION_COMPLETE', 'PASS', 'RAILWAY_PROVIDER_FREE_PYTHON_TRANSPORT', 'commit', 'main', null, 'NO_PR', 0, 0]);
  assert.equal(rehearsed.mergeRecommendation, 'NOT_APPLICABLE_NO_PR');
});

test('a commit that only a fork has is refused, and one that a branch of this repository points to is not', async t => {
  const operator = await createOperator(t, REMOTE); const { state } = operator; state.inMain = false;
  for (const source of ['main', CANDIDATE_SHA]) { state.select = ['--source', source, '--target', 'railway']; await assert.rejects(operator.run(), refused('LIVE_VALIDATION_SOURCE_FOREIGN')); }
  assert.equal(existsSync(operator.root), false, 'not even a report directory is made');
  state.heads = [CANDIDATE_SHA]; const { report, markdownFile } = await operator.run();
  assert.deepEqual([report.code, report.source, report.containedIn], ['LIVE_VALIDATION_PLAN_READY', 'commit', 'branch']);
  assert.match(readFileSync(markdownFile, 'utf8'), /one named commit and the head of a branch/u);
});

test('three rehearsals next to the candidate open one paid run of the same client, without a computer for the client', { timeout: 90_000 }, async t => {
  const calls = []; const fetchImplementation = async (_url, init) => { calls.push(init.method); assert.equal(init.headers.authorization, 'Bearer ' + PROVIDER_KEY); return answer(init); };
  const operator = await createOperator(t, { ...REMOTE, paid: { apiKey: PROVIDER_KEY, allowanceMicroUsd: 6_000, fetchImplementation } });
  const { report } = await operator.run(); const paidPlan = report.plans.at(-1).planSha256; const caps = ['--max-spend-micro-usd', '6000', '--max-provider-requests', '4']; const receipts = [];
  const codeOf = async (...extra) => (await operator.run('--authorize-plan', paidPlan, ...extra)).report.code;
  assert.equal(await codeOf(), 'LIVE_VALIDATION_AGGREGATE_AUTHORIZATION_REQUIRED', 'without repeated limits');
  assert.equal(await codeOf(...caps), 'LIVE_VALIDATION_HOSTED_REHEARSALS_REQUIRED');
  for (const plan of report.plans.slice(0, 3)) {
    const { report: rehearsed } = await operator.run('--authorize-plan', plan.planSha256); const [execution] = rehearsed.executions; receipts.push(execution.directory);
    assert.deepEqual([execution.status, execution.receipt.scope, execution.receipt.rehearsal], ['PASS', 'RAILWAY_PROVIDER_FREE_PYTHON_TRANSPORT', plan.rehearsal]);
  }
  const all = ['--rehearsal-receipts', receipts.join()];
  assert.equal(await codeOf('--max-spend-micro-usd', '6001', '--max-provider-requests', '4', ...all), 'LIVE_VALIDATION_AGGREGATE_AUTHORIZATION_REQUIRED');
  assert.equal(await codeOf(...caps, '--rehearsal-receipts', receipts.slice(1).join()), 'LIVE_VALIDATION_HOSTED_REHEARSALS_REQUIRED');
  assert.deepEqual([calls.length, operator.claims.size, operator.started.length], [0, 3, 3]);
  const { report: paid } = await operator.run('--authorize-plan', paidPlan, ...caps, ...all); const [{ receipt }] = paid.executions;
  assert.deepEqual([paid.code, receipt.status, receipt.scope, receipt.clientScope, receipt.prNumber, receipt.paidProviderRequests, calls, operator.started.at(-1).options.credential], ['LIVE_VALIDATION_EXECUTION_COMPLETE', 'PASS', 'RAILWAY_LIVE_OPENAI', 'railway-python', null, 3, ['GET', 'POST', 'POST'], 'sealed']);
  assert.deepEqual([paid.spending, paid.futurePaidRun], [{ mode: 'PAID', authorizedMicroUsd: 6_000, authorizedRequests: 4 }, null]);
  assert.equal(await codeOf(...caps, ...all), 'LIVE_VALIDATION_RUN_REPLAY_FORBIDDEN');
  for (const secret of [PROVIDER_KEY, PASSPHRASE, TOKEN]) assert.equal(JSON.stringify([paid, operator.messages, operator.notes]).includes(secret), false);
});

test('a paid run next to the candidate accepts only receipts of that client and that source', async t => {
  const operator = await createOperator(t, REMOTE); const paid = (await operator.run()).report.plans.at(-1).planSha256;
  const privateKey = unlockControllerKey(readFileSync(path.join(operator.operator, 'controller.key'), 'utf8'), PASSPHRASE);
  const right = { status: 'PASS', scope: 'RAILWAY_PROVIDER_FREE_PYTHON_TRANSPORT', paidProviderRequests: 0, cleanup: { status: 'PASS' }, prNumber: null, commitSha: CANDIDATE_SHA, controllerSha: CONTROLLER_SHA, profile: { sha256: operator.registry.digest('synthetic-lesson') }, targetSha256: hostedTargetSha256(operator.target) };
  const code = async change => { const directories = ['normal', 'maximum', 'interrupted'].map(rehearsal => { const directory = scratch(t); writeHostedReceipt(directory, { ...right, rehearsal, runId: randomUUID(), ...change }, privateKey); return directory; });
    return (await operator.run('--authorize-plan', paid, '--max-spend-micro-usd', '6000', '--max-provider-requests', '4', '--rehearsal-receipts', directories.join())).report.code; };
  operator.state.inspection = 'LIVE_VALIDATION_PROVIDER_KEY_REQUIRED'; // The step after the receipts. It shows that they were accepted.
  assert.equal(await code({}), 'LIVE_VALIDATION_PROVIDER_KEY_REQUIRED');
  for (const change of [{ scope: 'RAILWAY_PROVIDER_FREE_REHEARSAL' }, { scope: 'LOCAL_HOSTED_TOPOLOGY_PROVIDER_FREE' }, { prNumber: 11 }, { prNumber: undefined }, { commitSha: '1'.repeat(40) }]) assert.equal(await code(change), 'LIVE_VALIDATION_HOSTED_REHEARSALS_REQUIRED', JSON.stringify(change));
  assert.deepEqual([operator.started.length, operator.claims.size], [0, 0]);
});

test('a provider key on the controlling computer blocks every run on Railway, but no plan', async t => {
  const operator = await createOperator(t, REMOTE); const [normal] = (await operator.run()).report.plans; const { dependencies } = operator;
  for (const name of ['OPENAI_API_KEY', 'ARCANOS_VALIDATION_OPENAI_API_KEY', 'OpenAI_Key', 'ANTHROPIC_API_KEY', 'GEMINI_API_KEY']) {
    dependencies.environment = { [name]: PROVIDER_KEY }; await assert.rejects(operator.run('--authorize-plan', normal.planSha256), refused('LIVE_VALIDATION_HOSTED_LOCAL_CREDENTIAL_FORBIDDEN'), name);
    assert.equal((await operator.run()).report.code, 'LIVE_VALIDATION_PLAN_READY');
  }
  dependencies.environment = { GITHUB_ACTIONS: 'true' }; await assert.rejects(operator.run('--authorize-plan', normal.planSha256), refused('LIVE_VALIDATION_HOSTED_INVOCATION_INVALID'));
  assert.deepEqual([operator.started.length, operator.claims.size, operator.asked.length], [0, 0, 0]);
});

test('hybrid is the client on this computer, for a pull request and for a commit without one', { timeout: 60_000 }, async t => {
  const operator = await createOperator(t, { definition: REMOTE.definition, select: ['--pr', '11', '--target', 'hybrid'] }); const { state } = operator;
  const digests = async (...select) => { state.select = select; const { report } = await operator.run(); assert.equal(report.client, 'native'); return report.plans.map(plan => plan.planSha256); };
  // For a pull request it is another word for what `railway` has always meant, so both give the same plans.
  assert.deepEqual(await digests('--pr', '11', '--target', 'hybrid'), await digests('--pr', '11', '--target', 'railway'));
  const pinned = await digests('--source', 'main', '--target', 'hybrid'); const { report } = await operator.run('--authorize-plan', pinned[0]);
  assert.deepEqual([report.target, report.executions[0].target, report.executions[0].receipt.scope, report.executions[0].receipt.clientScope, report.executions[0].receipt.prNumber, report.executions[0].status], ['hybrid', 'hybrid', 'RAILWAY_PROVIDER_FREE_REHEARSAL', undefined, null, 'PASS']);
  state.select = REMOTE.select; const other = await runHostedLiveValidation([...state.select, '--operator-dir', operator.operator, '--evidence-dir', path.join(scratch(t), 'e')], operator.registry.get('synthetic-lesson'), operator.dependencies);
  assert.equal(other.report.client, 'remote'); assert.ok(other.report.plans.every(plan => !pinned.includes(plan.planSha256)), 'another client is another plan');
});

/** What the suite client reports about the catalog's own commands. */
const suiteClient = (change = {}) => async ({ profile }) => ({ id: 'railway-suite', suite: profile.suite, completed: true, commitSha: CANDIDATE_SHA, treeSha: TREE_SHA, unchanged: true, preparedMs: 5,
  checks: selectSuites([profile.suite]).checks.map(({ id }) => ({ id, status: 'PASS', exitCode: 0, elapsedMs: 5, evidenceSha256: 'e'.repeat(64), ...change })) });
const SUITE = { definition: HOSTED_SUITE_DEFINITIONS.find(item => item.suite === 'docs'), select: ['--suite', 'docs', '--source', 'main', '--target', 'railway'], client: suiteClient(), dependencies: { createRemoteDriver: undefined, evaluator: undefined } };

test('a suite has one free plan, runs next to the candidate and is judged from its own list of checks', { timeout: 60_000 }, async t => {
  const operator = await createOperator(t, SUITE); const { report } = await operator.run();
  assert.deepEqual([report.plans.map(plan => [plan.mode, plan.rehearsal, plan.maxSpendMicroUsd]), report.spending.authorizedMicroUsd, report.futurePaidRun, report.envelope.maxSpendMicroUsd, report.envelope.maxRequests, report.client], [[['rehearsal', 'normal', 0]], 0, null, 0, 0, 'remote']);
  const { report: passed } = await operator.run('--authorize-plan', report.plans[0].planSha256); const [{ receipt }] = passed.executions;
  assert.deepEqual([passed.code, receipt.status, receipt.scope, receipt.clientScope, receipt.finalUsage.requests, receipt.source, Object.values(receipt.criteria).map(item => item.status)], ['LIVE_VALIDATION_EXECUTION_COMPLETE', 'PASS', 'RAILWAY_PROVIDER_FREE_SUITE', 'railway-suite', 0, 'main', ['PASS', 'PASS', 'PASS', 'PASS']]);
  assert.ok(passed.remaining.some(item => /no acceptance of a provider/u.test(item)) && !passed.remaining.some(item => /[Pp]aid acceptance|Windows/u.test(item)), passed.remaining.join());
  assert.equal(isFailedUniversalReport(passed), false);
  // The same suite for a pull request needs no other client either.
  operator.state.select = ['--suite', 'docs', '--pr', '11', '--target', 'railway']; const pull = (await operator.run()).report;
  assert.deepEqual([pull.client, pull.prNumber, pull.source, pull.mergeRecommendation, pull.plans[0].planSha256 === report.plans[0].planSha256], ['remote', 11, 'pr', 'ACCEPTANCE_INCOMPLETE', false]);

  const failing = await createOperator(t, { ...SUITE, client: suiteClient({ status: 'FAILED', exitCode: 1 }) });
  const { report: failed } = await failing.run('--authorize-plan', await failing.planOf('normal'));
  assert.deepEqual([failed.executions[0].status, failed.executions[0].receipt.failedCriteria, isFailedUniversalReport(failed)], ['FAILED', ['checks'], true]);
});

test('a contradictory hosted receipt fails the controller, both reports, console and exit decision', { timeout: 60_000 }, async t => {
  const operator = await createOperator(t, { ...SUITE, definition: HOSTED_SUITE_DEFINITIONS.find(item => item.suite === 'core'),
    select: ['--suite', 'core', '--source', 'main', '--target', 'railway'], client: suiteClient({ tests: { passed: 1, failed: 1, skipped: 0, files: 1 } }) });
  const result = await operator.run('--authorize-plan', await operator.planOf('normal'));
  const { report, jsonFile, markdownFile } = result;
  const { receipt } = report.executions[0];
  assert.deepEqual([receipt.client.checks[0].status, receipt.suiteVerdict.status, receipt.criteria.checks.status], ['FAILED', 'FAILED', 'FAIL']);
  for (const view of [report, JSON.parse(readFileSync(jsonFile, 'utf8')), universalSummary(result)]) {
    assert.deepEqual([view.status, view.code, isFailedUniversalReport(view)], ['FAILED', 'LIVE_VALIDATION_OFFLINE_GATE_FAILED', true]);
  }
  assert.match(readFileSync(markdownFile, 'utf8'), /Result \*\*FAILED\*\* \(LIVE_VALIDATION_OFFLINE_GATE_FAILED\)/u);
  assert.equal(receipt.finalUsage.requests, 0);
});

test('a suite can also be rehearsed on this computer, and that is never called hosted', { timeout: 60_000 }, async t => {
  const made = []; const createLocalTopology = options => { let roles; made.push(options); return { kind: 'local', expected: { controllerSha: CONTROLLER_SHA, sourceSha256: 'e'.repeat(64) }, stop: async () => { await roles?.stop(); return { status: 'PASS', stopped: [], failures: [] }; },
    async start() { roles = await startRoles(t, { definitions: [SUITE.definition], profileId: SUITE.definition.id, controllerPublicKey: options.publicKey, createClient: () => ({ stop() {}, run: SUITE.client }) }); return roles.topology.start(); } }; };
  const operator = await createOperator(t, { ...SUITE, dependencies: { ...SUITE.dependencies, createRailwayTopology: forbidden('a Railway deployment'), claimPaidPlan: forbidden('a claim'), createLocalTopology } });
  const { report } = await operator.run('--offline-only', '--rehearse', '--candidate-dir', operator.candidate);
  assert.deepEqual([report.code, report.client, report.executions.map(job => [job.rehearsal, job.status, job.receipt.scope])], ['LIVE_VALIDATION_OFFLINE_COMPLETE', 'remote', [['normal', 'REHEARSED', 'LOCAL_HOSTED_TOPOLOGY_PROVIDER_FREE']]]);
  assert.ok(report.remaining.some(item => /has not run on Railway/u.test(item)) && made.length === 1 && made[0].profile.suite === 'docs');
});

test('the client files of a commit that this checkout lacks are fetched beside it, never into it', async t => {
  const fetched = []; const read = []; const operator = await createOperator(t, { ...REMOTE, dependencies: { fetchCandidateObjects: ({ root, store, commitSha }) => { fetched.push([root === ROOT, path.relative(operator.root, store), commitSha]); },
    git: (directory, parameters) => { read.push([directory === ROOT, parameters[0], parameters[1]]); if (parameters[1] === '-e') throw new Error('unknown object'); return parameters[0] === 'cat-file' ? readFileSync(path.join(ROOT, parameters[2].split(':')[1])) : TREE_SHA + '\n'; } } });
  assert.equal((await operator.run('--authorize-plan', await operator.planOf('normal'))).report.code, 'LIVE_VALIDATION_EXECUTION_COMPLETE');
  assert.deepEqual(fetched, [[true, path.join('2', 'candidate-objects'), CANDIDATE_SHA]]);
  assert.deepEqual(read.filter(([, , parameter]) => parameter.startsWith(CANDIDATE_SHA)), [[false, 'rev-parse', CANDIDATE_SHA + '^{tree}']], 'its tree is compared with the one that GitHub names');
  operator.dependencies.fetchCandidateObjects = () => { throw new Error('offline'); };
  assert.equal((await operator.run('--authorize-plan', await operator.planOf('maximum'))).report.code, 'LIVE_VALIDATION_SOURCE_UNAVAILABLE');
  assert.equal(operator.claims.size, 1, 'the authorization is still unused');
});

test('a profile that needs Redis gets no digest before the target names it', async t => {
  const infrastructure = { postgres: { major: 18 }, redis: { major: 7 }, workers: 1, nativeWindowsClient: false }; const operator = await createOperator(t, { ...REMOTE, definition: { ...REMOTE.definition, infrastructure } });
  const { report } = await operator.run();
  assert.deepEqual([report.missing.length, report.plans.every(plan => plan.planSha256 === null)], [1, true]); assert.match(report.missing[0], /candidate-redis/u);
  assert.equal((await operator.run('--authorize-plan', 'f'.repeat(64))).report.code, 'LIVE_VALIDATION_HOSTED_REDIS_REQUIRED');
  writeFileSync(path.join(operator.operator, 'target.json'), JSON.stringify({ ...operator.target, services: { ...operator.target.services, redis: randomUUID() } }));
  const complete = (await operator.run()).report; assert.deepEqual([complete.missing, complete.plans.every(plan => /^[a-f0-9]{64}$/u.test(plan.planSha256))], [[], true]);
  // A local rehearsal of the native client needs the program instead.
  operator.state.select = ['--source', 'main', '--target', 'hybrid', '--offline-only', '--rehearse', '--candidate-dir', operator.candidate]; assert.equal((await operator.run('--postgres-bin', ROOT)).report.code, 'LIVE_VALIDATION_HOSTED_REDIS_REQUIRED');
  assert.deepEqual([operator.started.length, operator.claims.size], [0, 0]);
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

test('a plan offers only what the same controller could execute', () => {
  const [fern, foundation, worker] = ['core-daemon-fern', 'core-daemon-foundation', 'core-daemon-fern-worker'].map(id => HOSTED_PROFILES.get(id));
  const names = (profile, options) => hostedStagesOf(profile, options).map(stage => stage.rehearsal ?? stage.mode);
  assert.deepEqual(names(fern, { remote: true }), ['normal', 'maximum', 'interrupted', 'paid']);
  assert.deepEqual(names(fern, { remote: true, sandboxId: 'sandbox' }), ['normal', 'maximum', 'interrupted'], 'a sandbox never deploys next to a key');
  assert.deepEqual(names(fern), ['normal', 'maximum', 'interrupted', 'failures', 'paid']);
  assert.deepEqual([names(foundation, { remote: true }).includes('paid'), names(foundation).includes('paid'), names(worker).includes('paid')], [false, true, false]);
});

test('the report, the exit code and the summary share one verdict, and a failed run never reads like a complete one', () => {
  const job = (status, code = null, extra = {}) => ({ status, code, mode: 'rehearsal', receipt: {}, ...extra });
  const verdict = (code, ...jobs) => { const { status, code: reason } = verdictOfHosted('LIVE_VALIDATION_' + code, jobs); return [status, reason.replace('LIVE_VALIDATION_', ''), isFailedUniversalReport({ status })]; };
  for (const [actual, expected] of [
    [verdict('PLAN_READY'), ['PLANNED', 'PLAN_READY', false]],
    [verdict('OFFLINE_COMPLETE', job('REHEARSED'), job('REHEARSED')), ['PASS', 'OFFLINE_COMPLETE', false]],
    [verdict('EXECUTION_COMPLETE', job('PASS')), ['PASS', 'EXECUTION_COMPLETE', false]],
    [verdict('EXECUTION_COMPLETE', job('REVIEW_REQUIRED', null, { mode: 'paid' })), ['REVIEW_REQUIRED', 'EXECUTION_COMPLETE', false]],
    [verdict('EXECUTION_COMPLETE', job('PASS_WITH_REPORTED_INCOMPLETE')), ['PASS_WITH_REPORTED_INCOMPLETE', 'EXECUTION_COMPLETE', false]],
    [verdict('EXECUTION_COMPLETE', job('FAILED')), ['FAILED', 'REHEARSAL_FAILED', true]],
    [verdict('EXECUTION_COMPLETE', job('FAILED', null, { mode: 'paid' })), ['FAILED', 'EXECUTION_FAILED', true]],
    [verdict('EXECUTION_COMPLETE', job('FAILED', null, { receipt: { suiteVerdict: { code: 'LIVE_VALIDATION_OFFLINE_INCOMPLETE' } } })), ['FAILED', 'OFFLINE_INCOMPLETE', true]],
    [verdict('EXECUTION_COMPLETE', job('FAILED', null, { receipt: { code: 'LIVE_VALIDATION_HOSTED_CRITERIA_FAILED', suiteVerdict: { status: 'PASS', code: 'LIVE_VALIDATION_OFFLINE_COMPLETE' } } })), ['FAILED', 'HOSTED_CRITERIA_FAILED', true]],
    [verdict('OFFLINE_COMPLETE', job('REHEARSED'), job('FAILED')), ['FAILED', 'REHEARSAL_FAILED', true]],
    [verdict('OFFLINE_COMPLETE', job('REHEARSED'), job('BLOCKED', 'LIVE_VALIDATION_HOSTED_CLIENT_INCOMPLETE')), ['BLOCKED', 'HOSTED_CLIENT_INCOMPLETE', true]],
    [verdict('HOSTED_REDIS_REQUIRED'), ['BLOCKED', 'HOSTED_REDIS_REQUIRED', true]],
    [verdict('EXECUTION_COMPLETE', job('BLOCKED', 'LIVE_VALIDATION_CANCELLED')), ['CANCELLED', 'CANCELLED', true]],
    [verdict('CANCELLED'), ['CANCELLED', 'CANCELLED', true]]
  ]) assert.deepEqual(actual, expected);
});

test('a run counts only if both checkouts stayed the same while the client ran', { timeout: 60_000 }, async t => {
  for (const [change, code] of [[{ checkout: '1'.repeat(40) }, 'LIVE_VALIDATION_CANDIDATE_SHA_MISMATCH'], [{ controller: '1'.repeat(40) }, 'LIVE_VALIDATION_HOSTED_CONTROLLER_CHANGED'], [{ controller: null }, 'LIVE_VALIDATION_HOSTED_CONTROLLER_CHANGED']]) {
    const operator = await createOperator(t, { inspect: async () => { Object.assign(operator.state, change); } });
    const { report } = await operator.run('--authorize-plan', await operator.planOf('normal'));
    assert.deepEqual([report.code, report.executions[0].status, report.executions[0].receipt.cleanup.status], [code, 'BLOCKED', 'PASS']);
    // The run does not count, but what the client has seen may have cost money, so it stays readable.
    assert.equal(report.executions[0].receipt.client?.completed, true);
  }
});

test('a paid run accepts only passed rehearsals of exactly the same candidate, controller, profile and target', async t => {
  const operator = await createOperator(t); const { report } = await operator.run(); const paid = report.plans.at(-1).planSha256;
  const privateKey = unlockControllerKey(readFileSync(path.join(operator.operator, 'controller.key'), 'utf8'), PASSPHRASE);
  const right = { status: 'PASS', scope: 'RAILWAY_PROVIDER_FREE_REHEARSAL', paidProviderRequests: 0, cleanup: { status: 'PASS' }, prNumber: 11, commitSha: CANDIDATE_SHA, controllerSha: CONTROLLER_SHA, profile: { sha256: operator.registry.digest('synthetic-lesson') }, targetSha256: hostedTargetSha256(operator.target) };
  const code = async (change, key = privateKey) => {
    const directories = ['normal', 'maximum', 'interrupted'].map(rehearsal => { const directory = scratch(t); writeHostedReceipt(directory, { ...right, rehearsal, runId: randomUUID(), ...(rehearsal === 'maximum' ? change : {}) }, key); return directory; });
    return (await operator.run('--authorize-plan', paid, '--max-spend-micro-usd', '6000', '--max-provider-requests', '4', '--rehearsal-receipts', directories.join())).report.code;
  };
  operator.state.inspection = 'LIVE_VALIDATION_PROVIDER_KEY_REQUIRED'; // The step after the receipts. It shows that they were accepted.
  assert.equal(await code({}), 'LIVE_VALIDATION_PROVIDER_KEY_REQUIRED');
  for (const change of [{ status: 'FAILED' }, { status: 'BLOCKED' }, { cleanup: { status: 'FAIL' } }, { cleanup: undefined }, { scope: 'LOCAL_HOSTED_TOPOLOGY_PROVIDER_FREE' }, { paidProviderRequests: 1 }, { paidProviderRequests: null }, { commitSha: '1'.repeat(40) }, { prNumber: 12 }, { prNumber: null }, { controllerSha: '1'.repeat(40) },
    { scope: 'RAILWAY_PROVIDER_FREE_PYTHON_TRANSPORT' }, { scope: 'RAILWAY_PROVIDER_FREE_SUITE' }, { profile: { sha256: '1'.repeat(64) } }, { targetSha256: '1'.repeat(64) }, { rehearsal: 'failures' }, { rehearsal: 'normal' }]) assert.equal(await code(change), 'LIVE_VALIDATION_HOSTED_REHEARSALS_REQUIRED', JSON.stringify(change));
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

  // A run without a pull request says so in its journal. Its commit selects it, and so does main, wherever main is by now.
  const cleanupOf = (...source) => runHostedLiveValidation([...source, '--target', 'railway', '--cleanup', '--operator-dir', operator.operator, '--evidence-dir', directory], operator.registry.get('synthetic-lesson'), operator.dependencies);
  await assert.rejects(cleanupOf('--source', CANDIDATE_SHA), refused('LIVE_VALIDATION_CLEANUP_STATE_INVALID'), 'this journal belongs to a pull request');
  journal({ prNumber: null });
  for (const source of [CANDIDATE_SHA, 'main']) assert.deepEqual([(await cleanupOf('--source', source)).report.code, made.at(-1).prNumber], ['LIVE_VALIDATION_HOSTED_CLEANUP_COMPLETE', null]);
  for (const source of [['--source', '1'.repeat(40)], ['--pr', '11']]) await assert.rejects(cleanupOf(...source), refused('LIVE_VALIDATION_CLEANUP_STATE_INVALID'));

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
