/**
 * Controller of hosted validation (shared infrastructure). `validate:live` hands over here for a registered hosted
 * profile, and for nothing else.
 *
 * The default is a provider-free plan: it creates, deploys and spends nothing. Each execution needs the digest of
 * exactly that plan, which works once. No path here reads, asks for or forwards a provider key.
 */
import { execFileSync } from 'node:child_process';
import { createCipheriv, createDecipheriv, randomBytes, scryptSync } from 'node:crypto';
import { closeSync, copyFileSync, constants, existsSync, lstatSync, mkdirSync, openSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { Writable } from 'node:stream';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { validationHash } from './live-validation-bootstrap.mjs';
import { createLiveValidationGitHubApi, readTrustedRunnerGitState } from './live-validation-controller.mjs';
import { cleanHostedClient, createHostedDriver, createRemoteHostedDriver, hostedEvaluator, selectRemoteClient } from './live-validation-hosted-acceptance.mjs';
import { hostedTrustedSourceSha256 } from './live-validation-hosted-build.mjs';
import { allowsRemoteClient, assertNoProviderCredential, assertRemoteRehearsalEnvironment, hostedPlanDigest, HOSTED_REHEARSAL_KINDS, hostedRehearsalKindsOf, hostedRehearsalsOf,
  isHostedSubject, requireHosted } from './live-validation-hosted-contract.mjs';
import { createLocalHostedTopology } from './live-validation-hosted-local.mjs';
import { HOSTED_PROFILES } from './live-validation-hosted-profiles.mjs';
import { assertHostedSandboxTarget, createHostedRailwayApi, createHostedSandboxOperator, createHostedServiceOperator, createRailwayHostedTopology,
  HOSTED_JOURNAL, readHostedJournal } from './live-validation-hosted-railway.mjs';
import { hostedOperatorScope, sandboxRequest } from './live-validation-hosted-sandbox.mjs';
import { compareWithProduction, hostedProfileSettings, readProductionExpectations, startupCheckSettings, STARTUP_CHECK } from './live-validation-parity.mjs';
import { hostedRehearsalScope, isHostedHeadSettled, runHostedValidation } from './live-validation-hosted-run.mjs';
import { HOSTED_ENVIRONMENT_NAME, HOSTED_PROJECT_NAME, HOSTED_SERVICE_NAMES, HOSTED_TARGET_VERSION, hostedSessionTargetSha256, hostedTargetSha256, validateHostedTarget } from './live-validation-hosted-target.mjs';
import { callHosted, createHostedControllerKey, hostedCode, hostedPublicKeyOf, openHostedMessage, persistHosted, readHostedPrivateKey, readHostedPublicKey,
  sealHostedCommand, sealHostedMessage, sha256 } from './live-validation-hosted-wire.mjs';
import { isValidationSource, linkCandidate, LOCAL_SOURCES, resolveHostedSubject, runGit } from './live-validation-source.mjs';
import { selectSuites } from './live-validation-suites.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SHA = /^(?!0{40}$)[a-f0-9]{40}$/u;
const HASH = /^[a-f0-9]{64}$/u;
const INVALID = 'LIVE_VALIDATION_UNIVERSAL_ARGUMENT_INVALID';
export const HOSTED_RECEIPT_FILE = 'hosted-run.json';
const SEAL_FILE = 'hosted-run.seal.json';
const RECEIPT_VERSION = 'arcanos-hosted-receipt/v1';
const REHEARSALS_VERSION = 'arcanos-hosted-rehearsals/v1';
const REHEARSALS_REQUIRED = 'LIVE_VALIDATION_HOSTED_REHEARSALS_REQUIRED';
const CANCELLED = 'LIVE_VALIDATION_CANCELLED';
/** What a command says about itself when nothing stopped it. Whether its runs have passed is another question. */
const FINISHED = ['LIVE_VALIDATION_OFFLINE_COMPLETE', 'LIVE_VALIDATION_EXECUTION_COMPLETE'];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;
/** The version of Railway's package that this infrastructure file was checked with. It belongs to no workspace here. */
const RAILWAY_SDK_VERSION = '3.26.0';
/** Deliberately slow, so that a stolen key file does not give away its passphrase. */
const KEY_DERIVATION = { N: 2 ** 17, r: 8, p: 1, maxmem: 2 ** 28 };
const isOutside = (root, file) => { const relative = path.relative(root, file); return relative === '..' || relative.startsWith('..' + path.sep) || path.isAbsolute(relative); };
/** Published prices of December 2026 for the declared resource limits, as if a run used all of them. Railway bills the workspace: this is no limit. */
const HOSTED_RAILWAY_ESTIMATE = Object.freeze({ basis: 'prices of December 2026, not a limit', tenMinuteRunUsd: Object.freeze({ compute: 0.026, database: 0.007, redis: 0.006, network: 0.001 }),
  sixtyMinuteRunUsd: Object.freeze({ compute: 0.153, database: 0.042, redis: 0.035, network: 0.001 }), storageUsdPerMonth: 0.15 });

export function parseHostedArguments(argv) {
  const fields = { '--pr': 'prNumber', '--commit-sha': 'commitSha', '--source': 'source', '--target': 'target', '--domain': 'domain', '--profile': 'profile', '--suite': 'suite', '--attempt': 'attempt', '--rehearsal': 'rehearsal',
    '--candidate-dir': 'candidateDirectory', '--evidence-dir': 'evidenceDirectory', '--operator-dir': 'operatorDirectory', '--postgres-bin': 'postgresBin', '--redis-bin': 'redisBin', '--windows-python': 'windowsPython', '--driver-python': 'driverPython',
    '--controller-sandbox': 'sandboxId', '--operator-workspace': 'workspaceId',
    '--authorize-plan': 'authorization', '--max-spend-micro-usd': 'maxSpendMicroUsd', '--max-provider-requests': 'maxRequests', '--rehearsal-receipts': 'rehearsalReceipts' };
  const switches = { '--plan-only': 'planOnly', '--offline-only': 'offlineOnly', '--rehearse': 'rehearse', '--connect': 'connect', '--inspect': 'inspect', '--cleanup': 'cleanup',
    '--remote-python': 'remotePython' };
  const args = {};
  const seen = new Set();
  // The one option of the local target that hands over a provider key. Here it would bring the key to this computer.
  requireHosted(!argv.includes('--local-key-stdin'), 'LIVE_VALIDATION_HOSTED_LOCAL_CREDENTIAL_FORBIDDEN');
  for (let index = 0; index < argv.length; index += 1) {
    const flag = argv[index];
    requireHosted(!seen.has(flag) && (Object.hasOwn(fields, flag) || Object.hasOwn(switches, flag)), INVALID, flag);
    seen.add(flag);
    if (Object.hasOwn(switches, flag)) { args[switches[flag]] = true; continue; }
    const value = argv[index += 1];
    requireHosted(typeof value === 'string' && value.length > 0 && !value.startsWith('--'), INVALID, flag);
    args[fields[flag]] = value;
  }
  const count = (name, maximum) => {
    if (args[name] === undefined) return;
    requireHosted(/^[1-9][0-9]*$/u.test(args[name]) && Number(args[name]) <= maximum, INVALID, name);
    args[name] = Number(args[name]);
  };
  count('prNumber', 1_000_000_000); count('attempt', 100); count('maxSpendMicroUsd', 1_000_000_000); count('maxRequests', 1_000);
  args.attempt ??= 1;
  // One source, and one that Railway can fetch. A source without a pull request names its exact commit itself.
  requireHosted(!args.source || !args.prNumber && !args.commitSha, 'LIVE_VALIDATION_SOURCE_WITH_PR');
  requireHosted(!args.source || isValidationSource(args.source), 'LIVE_VALIDATION_SOURCE_INVALID');
  requireHosted(!LOCAL_SOURCES.includes(args.source), 'LIVE_VALIDATION_SOURCE_NOT_ON_GITHUB');
  requireHosted(!args.sandboxId && !args.workspaceId || args.sandboxId && args.workspaceId && args.operatorDirectory && args.attempt <= 2 && args.target === 'railway' && (args.remotePython || args.source)
    && !args.rehearse && !args.connect && !args.inspect && !args.cleanup, INVALID, 'sandbox');
  requireHosted((args.prNumber || args.source) && ['railway', 'hybrid'].includes(args.target) && (!args.commitSha || SHA.test(args.commitSha)) && (!args.authorization || HASH.test(args.authorization))
    && [args.planOnly, args.offlineOnly, args.authorization, args.connect, args.inspect, args.cleanup].filter(Boolean).length <= 1, INVALID);
  requireHosted(Boolean(args.offlineOnly) === Boolean(args.rehearse) && (!args.rehearsal || args.rehearse && HOSTED_REHEARSAL_KINDS.includes(args.rehearsal)), INVALID, 'rehearse');
  requireHosted(args.authorization || !args.maxSpendMicroUsd && !args.maxRequests && !args.rehearsalReceipts, INVALID, 'authorization');
  requireHosted(!args.cleanup || args.evidenceDirectory && args.operatorDirectory, INVALID, 'cleanup');
  requireHosted(!(args.connect || args.inspect) || args.operatorDirectory, INVALID, 'operatorDirectory');
  requireHosted(!args.remotePython || (args.commitSha || args.source) && args.operatorDirectory && args.attempt <= 2 && !args.rehearse && !args.connect && !args.inspect && !args.cleanup
    && !args.candidateDirectory && !args.postgresBin && !args.redisBin && !args.driverPython && !args.windowsPython, INVALID, 'remotePython');
  for (const name of ['candidateDirectory', 'evidenceDirectory', 'operatorDirectory', 'postgresBin', 'redisBin', 'windowsPython', 'driverPython']) requireHosted(!args[name] || path.isAbsolute(args[name]), INVALID, name);
  args.rehearsalReceipts = args.rehearsalReceipts?.split(',');
  requireHosted(!args.rehearsalReceipts || args.rehearsalReceipts.every(item => path.isAbsolute(item)), INVALID, 'rehearsalReceipts');
  return args;
}

/** A small regular file of the operator, outside every checkout. Its content is never printed. */
function readOperatorFile(directory, name, checkouts, maximumBytes = 65_536) {
  const file = path.join(directory, name);
  const stat = lstatSync(file, { throwIfNoEntry: false });
  requireHosted(stat?.isFile() && !stat.isSymbolicLink() && stat.size > 0 && stat.size <= maximumBytes
    && checkouts.every(root => isOutside(realpathSync(root), realpathSync(file))), 'LIVE_VALIDATION_OPERATOR_FILE_UNSAFE', name);
  return readFileSync(file, 'utf8');
}
function readTarget(directory, checkouts) {
  let value;
  try { value = JSON.parse(readOperatorFile(directory, 'target.json', checkouts)); } catch (error) { requireHosted(error?.name === 'HostedContractError', 'LIVE_VALIDATION_TARGET_INVALID'); throw error; }
  return validateHostedTarget(value);
}
/**
 * Ask the operator without showing what is typed. Piped input gives one line for each question. The answers stay in
 * memory. A provider key must never be typed on this computer, so anything that looks like one is refused.
 */
async function askSecrets(questions, { input = process.stdin, output = process.stderr } = {}) {
  const silent = new Writable({ write(_chunk, _encoding, done) { done(); } }); // A terminal would repeat every character here.
  const reader = createInterface({ input, output: silent, terminal: Boolean(input.isTTY) });
  reader.on('SIGINT', () => reader.close());
  const lines = reader[Symbol.asyncIterator](); const answers = [];
  try {
    for (const question of questions) {
      if (input.isTTY) output.write(question + ' (hidden): ');
      const answer = ((await lines.next()).value ?? '').trim();
      if (input.isTTY) output.write('\n');
      requireHosted(!answer.startsWith('sk-'), 'LIVE_VALIDATION_HOSTED_LOCAL_CREDENTIAL_FORBIDDEN');
      requireHosted(answer.length >= 12 && answer.length <= 512, 'LIVE_VALIDATION_HOSTED_OPERATOR_SECRET_REQUIRED', question);
      answers.push(answer);
    }
  } finally { reader.close(); }
  return answers;
}
/** What the operator is asked for. */
const ASK_KEY = 'Passphrase of the controller key'; const ASK_RAILWAY = 'Railway project token';
/**
 * The controller key at rest. The candidate's console runs as the same Windows user and could read any plain file, and
 * with this key it could authorize itself.
 */
export function lockControllerKey(key, passphrase) {
  const [salt, nonce] = [randomBytes(16), randomBytes(12)];
  const cipher = createCipheriv('aes-256-gcm', scryptSync(passphrase, salt, 32, KEY_DERIVATION), nonce);
  const data = Buffer.concat([cipher.update(key, 'utf8'), cipher.final()]);
  return JSON.stringify({ version: 'arcanos-hosted-key/v1', ...Object.fromEntries(Object.entries({ salt, nonce, tag: cipher.getAuthTag(), data }).map(([name, value]) => [name, value.toString('base64')])) });
}
export function unlockControllerKey(text, passphrase) {
  try {
    const { salt, nonce, tag, data } = Object.fromEntries(Object.entries(JSON.parse(text)).map(([name, value]) => [name, Buffer.from(value, 'base64')]));
    const decipher = createDecipheriv('aes-256-gcm', scryptSync(passphrase, salt, 32, KEY_DERIVATION), nonce, { authTagLength: 16 });
    decipher.setAuthTag(tag);
    return readHostedPrivateKey(Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8'));
  } catch { return requireHosted(false, 'LIVE_VALIDATION_HOSTED_CONTROLLER_KEY_INVALID'); }
}
/** The controller's own key and the environment-scoped Railway token. Neither can read or create a provider key. */
async function readOperatorCredentials(directory, checkouts, target, ask, separateConnection) {
  const locked = readOperatorFile(directory, 'controller.key', checkouts);
  const [passphrase, token] = await ask(separateConnection ? [ASK_KEY] : [ASK_KEY, ASK_RAILWAY]);
  requireHosted(!separateConnection || token === undefined, 'LIVE_VALIDATION_SANDBOX_SCOPE_INVALID');
  const privateKey = unlockControllerKey(locked, passphrase);
  requireHosted(hostedPublicKeyOf(privateKey) === target.controllerPublicKey, 'LIVE_VALIDATION_HOSTED_CONTROLLER_KEY_INVALID');
  return { privateKey, token };
}
/**
 * Create the operator's directory: a new controller key, a target file that still has to be filled in, and a copy
 * of the infrastructure file. Railway's CLI keeps its link for each directory, so it runs there and never here,
 * where a link could lead to production.
 */
export function initializeHostedOperatorDirectory(directory, passphrase, root = ROOT) {
  requireHosted(path.isAbsolute(directory ?? '') && isOutside(realpathSync(root), path.resolve(directory)), 'LIVE_VALIDATION_OPERATOR_DIRECTORY_UNSAFE');
  requireHosted(typeof passphrase === 'string' && passphrase.length >= 12, 'LIVE_VALIDATION_HOSTED_OPERATOR_SECRET_REQUIRED');
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const { privateKey, publicKey } = createHostedControllerKey();
  const write = (name, text) => writeFileSync(path.join(directory, name), text + '\n', { flag: 'wx', mode: 0o600 });
  write('controller.key', lockControllerKey(privateKey, passphrase)); // Exclusive: an existing key is never replaced.
  write('target.json', JSON.stringify({ version: HOSTED_TARGET_VERSION, repository: 'pbjustin/Arcanos', projectId: null, projectName: HOSTED_PROJECT_NAME, environmentId: null, environmentName: HOSTED_ENVIRONMENT_NAME,
    services: Object.fromEntries(Object.keys(HOSTED_SERVICE_NAMES).map(role => [role, null])), ledgerVolumeId: null, publicOrigin: null, controllerPublicKey: publicKey, reviewedNotificationRuleIds: null }, null, 2));
  write('package.json', JSON.stringify({ private: true, type: 'module', dependencies: { railway: RAILWAY_SDK_VERSION } }, null, 2));
  mkdirSync(path.join(directory, '.railway'));
  copyFileSync(path.join(root, 'infra/live-validation/hosted/.railway/railway.ts'), path.join(directory, '.railway/railway.ts'), constants.COPYFILE_EXCL);
  return { directory, controllerPublicKey: publicKey };
}

export function writeHostedReceipt(directory, summary, privateKey) {
  const text = JSON.stringify(summary, null, 2) + '\n';
  writeFileSync(path.join(directory, HOSTED_RECEIPT_FILE), text, { flag: 'wx', mode: 0o600 });
  writeFileSync(path.join(directory, SEAL_FILE), JSON.stringify(sealHostedMessage(privateKey, { version: RECEIPT_VERSION, sha256: sha256(text) })) + '\n', { flag: 'wx', mode: 0o600 });
}
/** A paid run needs every rehearsal of exactly the same source, controller, profile, target and client, signed by this controller. */
function assertHostedRehearsals(directories, { publicKey, pr, controllerSha, profile, profileSha256, targetSha256, remote }) {
  const kinds = hostedRehearsalsOf(profile);
  requireHosted(Array.isArray(directories) && directories.length === kinds.length, REHEARSALS_REQUIRED);
  const receipts = directories.map(directory => {
    let text; let seal;
    try { text = readFileSync(path.join(directory, HOSTED_RECEIPT_FILE), 'utf8'); seal = JSON.parse(readFileSync(path.join(directory, SEAL_FILE), 'utf8')); } catch { requireHosted(false, REHEARSALS_REQUIRED); }
    requireHosted(openHostedMessage(publicKey, seal, RECEIPT_VERSION).sha256 === sha256(text), 'LIVE_VALIDATION_HOSTED_SIGNATURE_INVALID');
    return JSON.parse(text);
  });
  requireHosted(receipts.every(receipt => receipt.status === 'PASS' && receipt.scope === hostedRehearsalScope(profile, remote) && receipt.paidProviderRequests === 0 && receipt.cleanup?.status === 'PASS'
    && receipt.prNumber === pr.prNumber && receipt.commitSha === pr.commitSha && receipt.controllerSha === controllerSha && receipt.profile?.sha256 === profileSha256 && receipt.targetSha256 === targetSha256)
    && kinds.every(kind => receipts.some(receipt => receipt.rehearsal === kind)), REHEARSALS_REQUIRED);
  return { runIds: receipts.map(receipt => receipt.runId), envelopeCoversLongestAnswers: receipts.find(receipt => receipt.rehearsal === 'maximum').envelopeCoversLongestAnswers === true };
}

const rehearsalKinds = (profile, remote) => remote ? hostedRehearsalsOf(profile) : hostedRehearsalKindsOf(profile);
/** What a request can plan. The client next to the candidate has its own modes, and a controller in a sandbox never pays. */
export const hostedStagesOf = (profile, { remote, sandboxId } = {}) => [...rehearsalKinds(profile, remote).map(rehearsal => ({ mode: 'rehearsal', rehearsal })), { mode: 'paid', rehearsal: null }]
  .filter(({ mode }) => profile.modes.includes(mode) && (!remote || allowsRemoteClient(profile, mode)) && !(mode === 'paid' && sandboxId));

/** What one set of rehearsals was about. The resources are named without the signing key, because each session has its own. */
const rehearsedSubject = ({ pr, controllerSha, profile, profileSha256, target }) => ({ subject: { prNumber: pr.prNumber, baseSha: pr.baseSha, commitSha: pr.commitSha, treeSha: pr.treeSha },
  controllerSha, profile: { id: profile.id, sha256: profileSha256 }, clientScope: profile.rehearsalDriver, resourcesSha256: hostedSessionTargetSha256(target) });
/**
 * One compact signed statement that every rehearsal of a set has passed, for a controller whose files end with it. It
 * holds no answer and no secret. `openHostedRehearsals` decides later what it is worth.
 */
export function sealHostedRehearsals(receipts, { privateKey, ...set }) {
  const kinds = hostedRehearsalsOf(set.profile);
  requireHosted(receipts.length === kinds.length && kinds.every((kind, index) => receipts[index].rehearsal === kind && receipts[index].status === 'PASS'), REHEARSALS_REQUIRED);
  return sealHostedMessage(privateKey, { version: REHEARSALS_VERSION, ...rehearsedSubject(set), status: 'PASS', runs: Object.fromEntries(receipts.map(receipt => [receipt.rehearsal, receipt.runId])),
    envelopeCoversLongestAnswers: receipts.find(receipt => receipt.rehearsal === 'maximum')?.envelopeCoversLongestAnswers === true });
}
/**
 * Accept such a statement only for exactly the same source, controller, profile, client and resources. The signature
 * shows that nobody has changed it. That those runs really happened, the durable ledger has to confirm before a paid
 * run is admitted, because the key of an earlier session is known only from the person who approves this one.
 */
export function openHostedRehearsals({ attestation, publicKey } = {}, set) {
  requireHosted(attestation && typeof publicKey === 'string', REHEARSALS_REQUIRED);
  const { version: _version, status, runs, envelopeCoversLongestAnswers, ...about } = openHostedMessage(readHostedPublicKey(publicKey), attestation, REHEARSALS_VERSION);
  const kinds = hostedRehearsalsOf(set.profile); const runIds = kinds.map(kind => runs?.[kind]);
  requireHosted(status === 'PASS' && typeof envelopeCoversLongestAnswers === 'boolean' && validationHash(about) === validationHash(rehearsedSubject(set))
    && Object.keys(runs ?? {}).length === kinds.length && runIds.every(id => UUID.test(id ?? '')) && new Set(runIds).size === kinds.length, REHEARSALS_REQUIRED);
  return { runIds, envelopeCoversLongestAnswers };
}

/**
 * The one verdict of this command, which its report, the console line and the exit code share. A person still has to
 * judge the answers of a real provider, so such a run never ends as a plain PASS.
 */
export function verdictOfHosted(code, executions) {
  if (code === 'LIVE_VALIDATION_PLAN_READY') return { status: 'PLANNED', code };
  if (code === CANCELLED || executions.some(job => job.code === CANCELLED)) return { status: 'CANCELLED', code: CANCELLED };
  const having = status => executions.find(job => job.status === status);
  const failed = having('FAILED');
  if (failed) {
    const suite = failed.receipt.suiteVerdict;
    // A different mandatory criterion can fail after every command passed.
    const code = suite?.status === 'PASS' ? failed.receipt.code : suite?.code;
    return { status: 'FAILED', code: code ?? (failed.mode === 'paid' ? 'LIVE_VALIDATION_EXECUTION_FAILED' : 'LIVE_VALIDATION_REHEARSAL_FAILED') };
  }
  if (!FINISHED.includes(code) || having('BLOCKED')) return { status: 'BLOCKED', code: FINISHED.includes(code) ? having('BLOCKED').code : code };
  return { status: ['REVIEW_REQUIRED', 'PASS_WITH_REPORTED_INCOMPLETE'].find(having) ?? 'PASS', code };
}

/** Tracked files of this controller against what the profile really runs with. Nothing here asks Railway. */
function compareProfile(profile) {
  const read = name => readFileSync(path.join(ROOT, name), 'utf8');
  const effective = hostedProfileSettings(profile, read);
  const starts = profile.suite && selectSuites([profile.suite]).checks.some(check => check.id === STARTUP_CHECK);
  return compareWithProduction(readProductionExpectations(read), starts ? { ...startupCheckSettings(read), build: effective.build } : effective);
}

function markdownOf(report) {
  const usd = micro => (micro / 1_000_000).toFixed(2);
  const subject = report.prNumber === null
    ? `Commit \`${report.commitSha}\`, selected as ${report.source === 'main' ? 'merged main' : 'one named commit'} and ${report.containedIn === 'main' ? 'contained in main' : 'the head of a branch'}. No pull request is involved`
    : `PR #${report.prNumber} at \`${report.commitSha}\``;
  return ['# ARCANOS hosted live validation', '', `${subject}, profile **${report.profile.id}** version ${report.profile.version}. The client runs ${report.client === 'remote' ? 'next to the candidate on Railway' : 'on the operator\'s computer'}.`, '',
    `Result **${report.status}** (${report.code}). Recommendation **${report.mergeRecommendation}**. Production was not changed.`, '',
    `Spending authorized by this command: USD ${usd(report.spending.authorizedMicroUsd)}.${report.futurePaidRun
      ? ` A later paid run needs its own approval and could reserve at most USD ${usd(report.futurePaidRun.ceiling.maxSpendMicroUsd)}.` : ''}`, '',
    '## Plans', '', ...report.plans.map(plan => `- ${plan.rehearsal ? 'Provider-free rehearsal "' + plan.rehearsal + '"' : 'Paid run, at most USD ' + usd(plan.maxSpendMicroUsd)}, attempt ${plan.attempt}: ${plan.planSha256 ? '`' + plan.planSha256 + '`' : 'no digest yet'}`), '',
    ...(report.missing.length ? ['Before a plan can be authorized:', '', ...report.missing.map(item => `- ${item}`), ''] : []),
    '## Executions', '', ...(report.executions.length ? report.executions.flatMap(job => [`- ${job.receipt?.scope ?? job.target} ${job.rehearsal ?? job.mode} **${job.status}** (${job.code})`,
      ...Object.entries(job.receipt?.criteria ?? {}).map(([id, item]) => `  - ${id} **${item.status}**`),
      ...(job.receipt?.finalUsage ? [`  - ${job.receipt.finalUsage.requests} provider requests, USD ${usd(job.receipt.finalUsage.committedMicroUsd)} committed${job.receipt.mode === 'paid' ? '' : ' (synthetic)'}.`] : []),
      ...(job.receipt?.headAfterRun && !isHostedHeadSettled(job.receipt.headAfterRun) ? [`  - The pull request could not be confirmed after the run (${job.receipt.headAfterRun}).`] : []),
      ...(job.receipt?.cleanup ? [`  - Cleanup **${job.receipt.cleanup.status}**${job.receipt.cleanup.failures.length ? ' (' + job.receipt.cleanup.failures.join(', ') + ')' : ''}.`] : [])]) : ['None.']), '',
    '## Compared with production', '', `Production was not read. ${report.parity.same} settings agree with the files that this repository tracks, ${report.parity.different} differ and ${report.parity.notVerified} could not be verified. That is no proof of parity.`, '',
    ...report.parity.rows.filter(row => row.status === 'DIFFERENT').map(row => `- ${row.setting}: ${row.expected} in the files, ${row.effective ?? 'not set'} here. ${row.reason}`), '',
    '## Remaining acceptance', '', ...report.remaining.map(item => `- ${item}`), ''].join('\n');
}

/** One public commit without its history, in an empty repository of this run. Git itself proves that the content belongs to its name. */
function fetchCandidateObjects({ root, store, commitSha }) {
  linkCandidate({ root, candidate: store });
  runGit(store, ['fetch', '--quiet', '--depth=1', '--no-tags', 'origin', commitSha]);
}

/** `dependencies` brings the helpers of the universal controller. Its module waits for this one, so it cannot be imported here. */
export async function runHostedLiveValidation(argv, profile, dependencies) {
  const args = parseHostedArguments(argv);
  const service = dependencies.railwayController;
  /**
   * Whether the client runs next to the candidate. Every combination that this profile cannot serve has ended here. The
   * other three operations run no client, and above all a cleanup must never be refused because of one.
   */
  const remote = !(args.connect || args.inspect || args.cleanup) && selectRemoteClient(args, profile, dependencies.createDriver ? { native: true } : {});
  requireHosted(!service || remote && !args.sandboxId && !args.workspaceId, 'LIVE_VALIDATION_CONTROLLER_IDENTITY_INVALID');
  const { repositoryRoot: root = ROOT, environment = process.env, signal, registry = HOSTED_PROFILES, assertCandidateHasNoLocalSettings, claimPaidPlan, evidenceDirectory,
    inspectUniversalPr, prepareCandidate, publicGitHub, askOperator = askSecrets, notify = text => console.error(text) } = dependencies;
  const execution = args.rehearse || args.authorization || args.connect || args.inspect || args.cleanup;
  requireHosted(environment.GITHUB_ACTIONS !== 'true' || !execution, 'LIVE_VALIDATION_HOSTED_INVOCATION_INVALID');
  // Presence only. A provider key on this computer contradicts what every run has to show. Everything else stays possible.
  if (args.remotePython || service || args.sandboxId) assertRemoteRehearsalEnvironment(environment);
  else if (remote && (args.rehearse || args.authorization)) assertNoProviderCredential(environment);
  else requireHosted(!(args.rehearse || args.authorization) || !Object.keys(environment).some(name => /OPENAI.*KEY/iu.test(name) && environment[name]), 'LIVE_VALIDATION_HOSTED_LOCAL_CREDENTIAL_FORBIDDEN');
  const github = dependencies.github ?? (environment.GITHUB_TOKEN ? createLiveValidationGitHubApi({ token: environment.GITHUB_TOKEN }) : publicGitHub());
  const gitState = dependencies.readGitState ?? readTrustedRunnerGitState;
  const git = dependencies.git ?? ((directory, parameters, encoding = 'utf8') => execFileSync('git', ['-C', directory, ...parameters], { encoding, windowsHide: true, maxBuffer: 16_777_216, env: { PATH: environment.PATH } }));
  const profileSha256 = registry.digest(profile.id);

  const createRailway = dependencies.createRailwayTopology ?? createRailwayHostedTopology; const createApi = dependencies.createApi ?? createHostedRailwayApi;
  const operation = (code, fields) => ({ report: { status: ['LIVE_VALIDATION_HOSTED_ENVIRONMENT_READY', 'LIVE_VALIDATION_HOSTED_CLEANUP_COMPLETE'].includes(code) ? 'PASS' : 'BLOCKED', code, commitSha: null, baseSha: null, planSha256: null, envelope: null, offline: [], executions: [], ...fields } });
  /** Railway builds the commit from GitHub, so it has to be there. */
  const assertPushed = async head => {
    const pushed = await github.get(`/repos/pbjustin/Arcanos/commits/${head}`, { signal }).catch(() => null);
    requireHosted(pushed?.sha === head, 'LIVE_VALIDATION_HOSTED_CONTROLLER_NOT_PUSHED');
  };

  if (args.connect || args.inspect) {
    // Reads only, and needs no plan: it shows what would refuse a run, before an authorization is used up for that.
    // `--connect` first gives the services the sources of this controller commit, which the infrastructure file leaves out.
    const target = readTarget(args.operatorDirectory, [root]); let controllerSha = null; let connectedCommitSha = null;
    if (args.connect) {
      try { ({ head: controllerSha } = gitState(root)); } catch { requireHosted(false, 'LIVE_VALIDATION_TRUSTED_CHECKOUT_INVALID'); }
      await assertPushed(controllerSha);
    }
    const [token] = await askOperator([ASK_RAILWAY]);
    const topologyFor = credential => createRailway({ api: createApi({ token }), target, profile, controllerSha, credential, directory: args.operatorDirectory });
    const inspect = credential => topologyFor(credential).inspect({}).then(inventory => ({ usableFor: credential === 'sealed' ? 'paid' : 'rehearsal', ...inventory }));
    const look = async () => {
      if (args.connect) { await topologyFor('absent').connect(); connectedCommitSha = controllerSha; }
      return inspect('absent').catch(error => error?.code === 'LIVE_VALIDATION_HOSTED_CREDENTIAL_PRESENT' ? inspect('sealed') : Promise.reject(error));
    };
    const inspection = await look().catch(error => ({ usableFor: null, code: hostedCode(error), field: error?.field ?? null, ...error?.inspection }));
    return operation(inspection.usableFor ? 'LIVE_VALIDATION_HOSTED_ENVIRONMENT_READY' : inspection.code, { inspection: { ...(args.connect ? { connectedCommitSha } : {}), ...inspection } });
  }
  if (args.cleanup) {
    requireHosted(existsSync(path.join(args.evidenceDirectory, HOSTED_JOURNAL)), 'LIVE_VALIDATION_CLEANUP_STATE_INVALID');
    const target = readTarget(args.operatorDirectory, [root]);
    // Pin the same authenticated snapshot for close, stop and reporting, even if the file changes.
    const journal = readHostedJournal(args.evidenceDirectory, target);
    // Main may have moved on since the run, so its name selects nothing here. The signed journal names the commit.
    const commitSha = args.commitSha ?? (args.source === 'main' ? undefined : args.source);
    requireHosted(journal.prNumber === (args.prNumber ?? null) && journal.profileId === profile.id
      && (!commitSha || commitSha === journal.candidateSha), 'LIVE_VALIDATION_CLEANUP_STATE_INVALID');
    const { runId = null } = journal; const { prNumber } = journal;
    const { privateKey, token } = await readOperatorCredentials(args.operatorDirectory, [root], target, askOperator);
    const topology = createRailway({ api: createApi({ token }), target, profile, controllerSha: journal.controllerSha,
      prNumber, recoveryJournal: journal,
      candidateSha: journal.candidateSha, credential: journal.inventory?.sealedProviderKey ? 'sealed' : 'absent', directory: args.evidenceDirectory });
    // The address may have moved since the run. Then a stranger would get the signed command, and the answer would be
    // reported as what this run had spent. So nothing is sent before Railway has confirmed that the address is still ours.
    const refusal = runId ? await topology.assertOwnEntrance().then(() => null, error => hostedCode(error)) : null;
    // While the services still run, close the run of the controller that disappeared, and read what it had spent.
    // This is the last chance to ask, so a short outage is waited for.
    const { usage } = runId && !refusal ? await persistHosted(() => callHosted(target.publicOrigin, '/validation/close', { body: sealHostedCommand(privateKey, 'close', { runId }) }), dependencies.persistence).catch(() => ({})) : {};
    notify(JSON.stringify({ status: 'STOPPING', note: 'If Railway does not answer, this waits three minutes for each service.' }));
    const stopped = await topology.stop();
    const clientGone = await (dependencies.cleanClient ?? cleanHostedClient)(profile, path.join(args.evidenceDirectory, 'client'));
    const failures = [...stopped.failures, ...(clientGone ? [] : ['client:LIVE_VALIDATION_HOSTED_CLIENT_FILES_LEFT'])]; const status = failures.length ? 'FAIL' : stopped.status;
    return operation(status === 'PASS' ? 'LIVE_VALIDATION_HOSTED_CLEANUP_COMPLETE' : 'LIVE_VALIDATION_CLEANUP_BLOCKED',
      { commitSha: journal.candidateSha, cleanup: { ...stopped, status, failures, runId, ...(refusal ? { closeNotSent: refusal } : {}), ...(runId && !usage ? { usageReadback: 'unavailable' } : {}), closeReason: usage?.closeReason ?? null, usage: usage?.usage ?? null } });
  }

  // One exact commit, whatever selected it. A pull request also has a number and a base, and a commit without one has neither.
  const pr = await (dependencies.resolveSubject ?? resolveHostedSubject)(github, args, { signal, inspectUniversalPr });
  requireHosted(isHostedSubject(pr) && SHA.test(pr.commitSha ?? '') && SHA.test(pr.treeSha ?? ''), 'LIVE_VALIDATION_GITHUB_METADATA_UNAVAILABLE');
  const pinned = pr.prNumber === null;
  let currentHead = pinned ? 'NO_PR' : 'CURRENT';
  /**
   * One request. GitHub allows only 60 an hour without a credential, and a run asks three times. A commit without a pull
   * request was pinned when it was looked up. It cannot change, so main may move on without ending a run.
   */
  const assertCurrentHead = async requestSignal => {
    if (pinned) { requestSignal?.throwIfAborted(); return 'NO_PR'; }
    currentHead = 'UNVERIFIED';
    const observed = await github.get(`/repos/pbjustin/Arcanos/pulls/${pr.prNumber}`, { signal: requestSignal });
    const [head, base] = [observed?.state === 'open' && observed.head?.sha === pr.commitSha, observed?.base?.sha === pr.baseSha];
    currentHead = head && base ? 'CURRENT' : 'MOVED';
    requireHosted(head, 'LIVE_VALIDATION_PR_HEAD_GATE_FAILED'); requireHosted(base, 'LIVE_VALIDATION_PR_BASE_MOVED');
    return currentHead;
  };

  let trusted = null;
  try { trusted = gitState(root); } catch { /* A changed controller can plan and rehearse here, but it cannot deploy. */ }
  let candidate = args.candidateDirectory;
  const assertCandidate = () => {
    requireHosted(gitState(candidate).head === pr.commitSha && git(candidate, ['rev-parse', 'HEAD^{tree}']).trim() === pr.treeSha, 'LIVE_VALIDATION_CANDIDATE_SHA_MISMATCH');
    assertCandidateHasNoLocalSettings(candidate);
  };
  if (candidate) assertCandidate();
  const checkouts = [root, ...(candidate ? [candidate] : [])];
  const target = args.operatorDirectory ? readTarget(args.operatorDirectory, checkouts) : null;
  const { sandboxId } = args; const workspaceId = service?.workspaceId ?? args.workspaceId;
  if (service) {
    assertHostedSandboxTarget(target, workspaceId, service.controller.serviceId);
    requireHosted(environment.RAILWAY_PROJECT_ID === target.projectId && environment.RAILWAY_ENVIRONMENT_ID === target.environmentId
      && environment.RAILWAY_SERVICE_ID === service.controller.serviceId && environment.RAILWAY_DEPLOYMENT_ID === service.controller.deploymentId
      && environment.RAILWAY_GIT_COMMIT_SHA === trusted?.head && trusted.head === service.controller.controllerSha,
    'LIVE_VALIDATION_CONTROLLER_IDENTITY_INVALID');
  }
  if (sandboxId) {
    assertHostedSandboxTarget(target, workspaceId, sandboxId);
    requireHosted(environment.RAILWAY_SANDBOX_ID === sandboxId && environment.RAILWAY_PROJECT_ID === target.projectId
      && environment.RAILWAY_ENVIRONMENT_ID === target.environmentId, 'LIVE_VALIDATION_SANDBOX_SCOPE_INVALID');
  }
  const directory = evidenceDirectory(args.evidenceDirectory, root, candidate);
  /**
   * Where the objects of the candidate commit can be read as data. If this checkout does not have them, they are fetched
   * into an own empty repository of this run, so that the operator's checkout, branches and history stay as they are.
   */
  const candidateObjects = () => {
    if (candidate) return candidate;
    try { git(root, ['cat-file', '-e', pr.commitSha + '^{commit}']); return root; } catch { /* It was never fetched here. */ }
    const store = path.join(directory, 'candidate-objects');
    try { (dependencies.fetchCandidateObjects ?? fetchCandidateObjects)({ root, store, commitSha: pr.commitSha }); } catch { requireHosted(false, 'LIVE_VALIDATION_SOURCE_UNAVAILABLE'); }
    return store;
  };

  const { limits } = profile;
  const envelope = { maxSpendMicroUsd: limits.maxSpendMicroUsd, maxRequests: limits.maxRequests, maxWorkflows: limits.maxSubmissions, durationMs: limits.durationMs };
  const kinds = rehearsalKinds(profile, remote);
  const stages = hostedStagesOf(profile, { remote, sandboxId: args.sandboxId });
  const lacksRedis = Boolean(target && profile.infrastructure.redis && !target.services.redis);
  const missing = [...(trusted ? [] : ['Commit the controller checkout. A plan names one exact controller commit.']), ...(target ? [] : ['Name the operator directory with the target file of the isolated Railway project (--operator-dir).']),
    ...(lacksRedis ? ['Add the service candidate-redis to the isolated Railway project and to its target file. This profile needs it.'] : [])];
  const binding = service ? { controller: service.controller, workspaceId } : sandboxId ? { sandboxId, workspaceId } : {};
  const scopeOf = mode => remote ? hostedOperatorScope({ target, profile, mode, ...binding }) : { targetSha256: hostedTargetSha256(target), clientScope: {} };
  const plans = stages.map(stage => {
    const scope = target ? scopeOf(stage.mode) : remote ? { clientScope: { clientScope: profile.rehearsalDriver } } : {};
    return { ...stage, ...scope.clientScope, attempt: args.attempt, maxSpendMicroUsd: stage.mode === 'paid' ? limits.maxSpendMicroUsd : 0,
      planSha256: missing.length ? null : hostedPlanDigest({ pr, controllerSha: trusted.head, profile, profileSha256, attempt: args.attempt, stage, ...scope }) };
  });

  // Both report files are taken before anything runs. A result must not be lost because an earlier report is in its place.
  const jsonFile = path.join(directory, 'hosted-live-validation.json'); const markdownFile = path.join(directory, 'hosted-live-validation.md');
  requireHosted(!existsSync(jsonFile) && !existsSync(markdownFile), 'LIVE_VALIDATION_REPORT_DESTINATION_OCCUPIED');
  const reports = [jsonFile, markdownFile].map(file => openSync(file, 'wx', 0o600));

  const executions = []; const notes = [];
  if (args.source === 'main') notes.push(`Main was looked up once. Name this commit with --source ${pr.commitSha} in the following commands, and main may move on.`);
  let authorizedMicroUsd = 0;
  let code = 'LIVE_VALIDATION_PLAN_READY'; let planSha256 = null;
  /** The client and the verdict of a run. Creating them checks the operator's paths. */
  const createClient = () => {
    const objects = remote && !profile.suite ? candidateObjects() : undefined;
    // The tree that GitHub names, that the image measures and that the client's files are read from has to be the same one.
    if (objects) requireHosted(git(objects, ['rev-parse', pr.commitSha + '^{tree}']).trim() === pr.treeSha, 'LIVE_VALIDATION_CANDIDATE_SHA_MISMATCH');
    const driver = remote
      ? (dependencies.createRemoteDriver ?? createRemoteHostedDriver)(profile, name => git(objects, ['cat-file', 'blob', `${pr.commitSha}:${name}`], 'buffer'))
      : (dependencies.createDriver ?? createHostedDriver)(profile, { controllerRoot: root, candidateRoot: candidate, python: args.windowsPython, driverPython: args.driverPython });
    // Railway can need many minutes to build. The checkouts that give the client its code must still be the same then, and afterwards.
    const assertCheckouts = () => {
      if (candidate || !remote) assertCandidate();
      let head; try { ({ head } = trusted ? gitState(root) : { head: null }); } catch { /* It has uncommitted changes by now. */ }
      requireHosted(!trusted || head === trusted.head, 'LIVE_VALIDATION_HOSTED_CONTROLLER_CHANGED');
    };
    return { evaluate: (dependencies.evaluator ?? hostedEvaluator)(profile), driver: { ...driver, async run(input) { assertCheckouts(); const receipt = await driver.run(input); input.keep?.(receipt); assertCheckouts(); return receipt; } } };
  };
  const directoryOf = (topologyKind, stage) => path.join(directory, `${topologyKind}-${stage.rehearsal ?? stage.mode}-${args.attempt}`);
  /** One run in its own directory, on whichever topology. */
  async function execute({ stage, plan, targetSha256, topologyKind, topology, privateKey, controllerSha, client: { driver, evaluate }, priorRuns }) {
    const runDirectory = directoryOf(topologyKind, stage); const client = path.join(runDirectory, 'client');
    mkdirSync(client, { recursive: true, mode: 0o700 });
    const receipt = await runHostedValidation({ topology, registry, profile, privateKey, pr, planSha256: plan, targetSha256,
      attempt: args.attempt, mode: stage.mode, rehearsal: stage.rehearsal, directory: client, driver, evaluate, signal, endsAtMs: service?.expiresAtMs, priorRuns, assertCurrentHead });
    writeHostedReceipt(runDirectory, receipt, privateKey);
    executions.push({ domain: profile.domain, profile: profile.id, target: args.target, ...stage, controllerSha, status: topologyKind === 'local' && receipt.status === 'PASS' ? 'REHEARSED' : receipt.status, code: receipt.code, directory: runDirectory, receipt });
    return receipt;
  }

  try {
    if (args.rehearse) {
      requireHosted(!profile.infrastructure.postgres || args.postgresBin, 'LIVE_VALIDATION_HOSTED_POSTGRES_REQUIRED');
      requireHosted(!profile.infrastructure.redis || args.redisBin, 'LIVE_VALIDATION_HOSTED_REDIS_REQUIRED');
      if (!candidate) {
        ({ candidate } = await prepareCandidate({ pr, directory, environment, signal, documentationOnly: false }));
        assertCandidate();
      }
      const keys = createHostedControllerKey(); const controllerSha = trusted?.head ?? git(root, ['rev-parse', 'HEAD']).trim();
      if (!trusted) notes.push('The controller checkout had uncommitted changes. Its receipts describe the files on disk.');
      const client = createClient();
      for (const rehearsal of args.rehearsal ? [args.rehearsal] : kinds) {
        const stage = { mode: 'rehearsal', rehearsal };
        const topology = (dependencies.createLocalTopology ?? createLocalHostedTopology)({ controllerRoot: root, candidateRoot: candidate, controllerSha, candidateSha: pr.commitSha, treeSha: pr.treeSha, profile,
          publicKey: keys.publicKey, directory: path.join(directoryOf('local', stage), 'topology'), postgresBin: args.postgresBin, redisBin: args.redisBin });
        const receipt = await execute({ stage, plan: validationHash({ local: true, rehearsal, attempt: args.attempt, commitSha: pr.commitSha }), targetSha256: target ? hostedTargetSha256(target) : validationHash({ topology: 'local' }),
          topologyKind: 'local', topology, client, privateKey: readHostedPrivateKey(keys.privateKey), controllerSha });
        requireHosted(receipt.code !== CANCELLED, CANCELLED);
      }
      code = 'LIVE_VALIDATION_OFFLINE_COMPLETE';
    } else if (args.authorization) {
      requireHosted(!lacksRedis, 'LIVE_VALIDATION_HOSTED_REDIS_REQUIRED');
      const plan = plans.find(item => item.planSha256 === args.authorization);
      requireHosted(plan, 'LIVE_VALIDATION_AGGREGATE_AUTHORIZATION_REQUIRED');
      requireHosted(remote || candidate && (args.windowsPython && args.driverPython || !profile.infrastructure.nativeWindowsClient), 'LIVE_VALIDATION_PAID_PREREQUISITE_REQUIRED');
      const paid = plan.mode === 'paid'; const { targetSha256 } = scopeOf(plan.mode);
      // Limits have to be repeated for a paid run, and make no sense for a run that cannot spend.
      requireHosted(paid ? args.maxSpendMicroUsd === limits.maxSpendMicroUsd && args.maxRequests === limits.maxRequests : !args.maxSpendMicroUsd && !args.maxRequests && !args.rehearsalReceipts,
        'LIVE_VALIDATION_AGGREGATE_AUTHORIZATION_REQUIRED');
      let priorRuns = [];
      if (paid) {
        const set = { pr, controllerSha: trusted.head, profile, profileSha256, target };
        // The files of an earlier session of the private service are gone. It left one signed statement about them instead.
        const rehearsals = service ? openHostedRehearsals(service.rehearsals, set)
          : assertHostedRehearsals(args.rehearsalReceipts, { ...set, publicKey: readHostedPublicKey(target.controllerPublicKey), targetSha256, remote });
        priorRuns = rehearsals.runIds;
        if (!rehearsals.envelopeCoversLongestAnswers) notes.push('The rehearsals showed that the limits do not cover the longest possible answers. The guard may stop this run before the last question.');
      }
      await assertPushed(trusted.head);
      // The files are hashed as Git stores them, because that is what Railway builds.
      const sourceSha256 = hostedTrustedSourceSha256(name => git(root, ['cat-file', 'blob', `${trusted.head}:${name}`], 'buffer'));
      const client = createClient(); const stage = { mode: plan.mode, rehearsal: plan.rehearsal }; const runDirectory = directoryOf('railway', stage);
      const { privateKey, token } = await readOperatorCredentials(args.operatorDirectory, checkouts, target, askOperator, service || sandboxId);
      const options = { target, profile, privateKey, prNumber: pr.prNumber, controllerSha: trusted.head, sourceSha256,
        candidateSha: pr.commitSha, credential: paid ? 'sealed' : 'absent', directory: runDirectory };
      const topology = service ? createHostedServiceOperator({ ...options, ...binding,
        request: service.open({ plan, pr, profile, profileSha256, privateKey }) }) : sandboxId ? createHostedSandboxOperator({ ...options, sandboxId, workspaceId,
        request: sandboxRequest({ directory, privateKey, planSha256: plan.planSha256 }) }) : createRailway({ ...options, api: createApi({ token }) });
      // Reads only. Whatever is wrong with the environment, or with the arguments above, must not use up the authorization.
      await topology.inspect({});
      await assertCurrentHead(signal);
      planSha256 = plan.planSha256;
      claimPaidPlan(planSha256, dependencies.claimDirectory);
      if (paid) authorizedMicroUsd = limits.maxSpendMicroUsd;
      notify(JSON.stringify({ status: 'DEPLOYING', runDirectory, cleanup: service || sandboxId ? 'Continue signed operator steps through cleanup. Reconcile any missing replies against the deployment journal.'
        : 'If this command is interrupted, repeat it with --cleanup --evidence-dir and this directory.' }));
      await execute({ stage, plan: planSha256, targetSha256, topologyKind: 'railway', topology, client, priorRuns, privateKey, controllerSha: trusted.head });
      code = 'LIVE_VALIDATION_EXECUTION_COMPLETE';
    }
  } catch (error) { code = signal?.aborted ? CANCELLED : hostedCode(error, 'LIVE_VALIDATION_UNIVERSAL_BLOCKED'); }
  const verdict = verdictOfHosted(code, executions);

  if (executions.some(job => job.receipt.environment?.webhooks === 'REVIEWED_BY_OPERATOR')) notes.push('Railway did not let the project token read the notification rules. That none of them calls a webhook rests on the review that the operator recorded in target.json.');
  const reviewed = executions.some(job => job.mode === 'paid' && ['PASS', 'REVIEW_REQUIRED', 'PASS_WITH_REPORTED_INCOMPLETE'].includes(job.status));
  const paidStage = stages.some(stage => stage.mode === 'paid');
  const remaining = [...notes, ...(remote && profile.infrastructure.nativeWindowsClient ? ['Native Windows acceptance remains separate. '
      + (paidStage ? 'These rehearsals can open a paid run of the same remote client only.' : 'Transport receipts cannot authorize a paid run.')] : []),
    ...(executions.some(job => job.receipt.scope === hostedRehearsalScope(profile, remote)) || reviewed ? [] : ['The profile has not run on Railway. A local rehearsal is not hosted acceptance.']),
    profile.suite ? 'A suite shows that existing checks pass for this commit. It is no acceptance of a provider, a conversation or a running backend.'
      : reviewed ? `A person has to read the ${remote && profile.evidence.publicAnswers ? 'answers in the signed receipt' : 'private answers'} and judge the reasoning.`
        : paidStage ? 'Paid acceptance needs its own authorization after three passed rehearsals on Railway.'
          : args.sandboxId ? 'A sandbox can only rehearse. A paid run needs the private controller or a project token.'
            : profile.modes.includes('paid') ? 'Paid acceptance needs the native client of this profile (--target hybrid) and its own authorization.' : 'This profile can only rehearse, so it is no acceptance of a provider.',
    ...(executions.some(job => job.receipt.cleanup?.status !== 'PASS') ? [args.rehearse ? 'Cleanup is incomplete. The receipt names what this computer still holds of the local rehearsal.' : 'Cleanup is incomplete. Repeat it with --cleanup and the directory of that run.'] : [])];
  const report = { version: 'arcanos-hosted-validation-report/v1', status: verdict.status, source: pr.source ?? 'pr', ...(pr.containedIn ? { containedIn: pr.containedIn } : {}),
    prNumber: pr.prNumber, commitSha: pr.commitSha, baseSha: pr.baseSha, treeSha: pr.treeSha, controllerRevision: trusted?.head ?? null, target: args.target, client: remote ? 'remote' : 'native', currentHead, code: verdict.code,
    profile: { id: profile.id, version: profile.version, sha256: profileSha256, domain: profile.domain, covers: [...profile.covers] }, planSha256, envelope,
    // What this command itself was allowed to spend, and separately the most that a later paid run could reserve.
    spending: { mode: authorizedMicroUsd ? 'PAID' : 'PROVIDER_FREE', authorizedMicroUsd, authorizedRequests: authorizedMicroUsd ? limits.maxRequests : 0 },
    futurePaidRun: authorizedMicroUsd || !paidStage ? null : { authorized: false, ceiling: envelope, requirements: ['approved-plan-digest', 'passed-railway-rehearsals', 'sealed-provider-key-in-guard', 'guard-allowance'] }, estimatedRailwayCost: { ...HOSTED_RAILWAY_ESTIMATE }, parity: compareProfile(profile), plans, missing,
    offline: [], executions, remaining, unsupported: [...profile.unsupported], limitations: [...profile.limitations], productionChanged: false, mergeRecommendation: pinned ? 'NOT_APPLICABLE_NO_PR' : 'ACCEPTANCE_INCOMPLETE' };
  try {
    for (const [index, text] of [JSON.stringify(report, null, 2) + '\n', markdownOf(report)].entries()) { writeFileSync(reports[index], text); closeSync(reports[index]); }
  } catch { throw Object.assign(new Error('report'), { code: 'LIVE_VALIDATION_REPORT_WRITE_FAILED', jsonFile, markdownFile, failedFiles: [jsonFile, markdownFile], recoveryReport: report }); }
  return { report, jsonFile, markdownFile, ...(candidate ? { candidateDirectory: candidate } : {}) };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    requireHosted(process.argv[2] === 'init' && process.argv.length === 4, INVALID);
    const [passphrase, repeated] = await askSecrets(['New passphrase of the controller key, at least 12 characters', 'The same passphrase again']);
    requireHosted(passphrase === repeated, 'LIVE_VALIDATION_HOSTED_OPERATOR_SECRET_REQUIRED');
    console.log(JSON.stringify(initializeHostedOperatorDirectory(process.argv[3], passphrase)));
  } catch (error) {
    console.error(JSON.stringify({ status: 'BLOCKED', code: error?.code === 'EEXIST' ? 'LIVE_VALIDATION_HOSTED_OPERATOR_DIRECTORY_OCCUPIED' : hostedCode(error) }));
    process.exitCode = 1;
  }
}
