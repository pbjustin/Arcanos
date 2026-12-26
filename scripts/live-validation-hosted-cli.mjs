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
import { cleanHostedClient, createHostedDriver, createRemoteRehearsalDriver, hostedEvaluator } from './live-validation-hosted-acceptance.mjs';
import { hostedTrustedSourceSha256 } from './live-validation-hosted-build.mjs';
import { assertRemoteRehearsalEnvironment, hostedPlanDigest, HOSTED_REHEARSAL_KINDS, HOSTED_REHEARSALS, requireHosted } from './live-validation-hosted-contract.mjs';
import { createLocalHostedTopology } from './live-validation-hosted-local.mjs';
import { HOSTED_PROFILES } from './live-validation-hosted-profiles.mjs';
import { assertHostedSandboxTarget, createHostedRailwayApi, createHostedSandboxOperator, createHostedServiceOperator, createRailwayHostedTopology,
  HOSTED_JOURNAL, readHostedJournal } from './live-validation-hosted-railway.mjs';
import { sandboxRequest } from './live-validation-hosted-sandbox.mjs';
import { runHostedValidation } from './live-validation-hosted-run.mjs';
import { HOSTED_ENVIRONMENT_NAME, HOSTED_PROJECT_NAME, HOSTED_SERVICE_NAMES, HOSTED_TARGET_VERSION, hostedTargetSha256, validateHostedTarget } from './live-validation-hosted-target.mjs';
import { callHosted, createHostedControllerKey, hostedCode, hostedPublicKeyOf, openHostedMessage, persistHosted, readHostedPrivateKey, readHostedPublicKey,
  sealHostedCommand, sealHostedMessage, sha256 } from './live-validation-hosted-wire.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SHA = /^(?!0{40}$)[a-f0-9]{40}$/u;
const HASH = /^[a-f0-9]{64}$/u;
const INVALID = 'LIVE_VALIDATION_UNIVERSAL_ARGUMENT_INVALID';
export const HOSTED_RECEIPT_FILE = 'hosted-run.json';
const SEAL_FILE = 'hosted-run.seal.json';
const RECEIPT_VERSION = 'arcanos-hosted-receipt/v1';
/** The version of Railway's package that this infrastructure file was checked with. It belongs to no workspace here. */
const RAILWAY_SDK_VERSION = '3.26.0';
/** Deliberately slow, so that a stolen key file does not give away its passphrase. */
const KEY_DERIVATION = { N: 2 ** 17, r: 8, p: 1, maxmem: 2 ** 28 };
const isOutside = (root, file) => { const relative = path.relative(root, file); return relative === '..' || relative.startsWith('..' + path.sep) || path.isAbsolute(relative); };
/** Published prices of December 2026 for the declared resource limits, as if a run used all of them. Railway bills the workspace: this is no limit. */
const HOSTED_RAILWAY_ESTIMATE = Object.freeze({ basis: 'prices of December 2026, not a limit', tenMinuteRunUsd: Object.freeze({ compute: 0.026, database: 0.007, network: 0.001 }),
  sixtyMinuteRunUsd: Object.freeze({ compute: 0.153, database: 0.042, network: 0.001 }), storageUsdPerMonth: 0.15 });

export function parseHostedArguments(argv) {
  const fields = { '--pr': 'prNumber', '--commit-sha': 'commitSha', '--target': 'target', '--domain': 'domain', '--profile': 'profile', '--attempt': 'attempt', '--rehearsal': 'rehearsal',
    '--candidate-dir': 'candidateDirectory', '--evidence-dir': 'evidenceDirectory', '--operator-dir': 'operatorDirectory', '--postgres-bin': 'postgresBin', '--windows-python': 'windowsPython', '--driver-python': 'driverPython',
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
  requireHosted(!args.sandboxId && !args.workspaceId || args.sandboxId && args.workspaceId && args.remotePython, INVALID, 'sandbox');
  requireHosted(args.prNumber && args.target === 'railway' && (!args.commitSha || SHA.test(args.commitSha)) && (!args.authorization || HASH.test(args.authorization))
    && [args.planOnly, args.offlineOnly, args.authorization, args.connect, args.inspect, args.cleanup].filter(Boolean).length <= 1, INVALID);
  requireHosted(Boolean(args.offlineOnly) === Boolean(args.rehearse) && (!args.rehearsal || args.rehearse && HOSTED_REHEARSAL_KINDS.includes(args.rehearsal)), INVALID, 'rehearse');
  requireHosted(args.authorization || !args.maxSpendMicroUsd && !args.maxRequests && !args.rehearsalReceipts, INVALID, 'authorization');
  requireHosted(!args.cleanup || args.evidenceDirectory && args.operatorDirectory, INVALID, 'cleanup');
  requireHosted(!(args.connect || args.inspect) || args.operatorDirectory, INVALID, 'operatorDirectory');
  requireHosted(!args.remotePython || args.commitSha && args.operatorDirectory && args.attempt <= 2 && !args.rehearse && !args.connect && !args.inspect && !args.cleanup
    && !args.candidateDirectory && !args.postgresBin && !args.driverPython && !args.windowsPython && !args.maxSpendMicroUsd && !args.maxRequests && !args.rehearsalReceipts, INVALID, 'remotePython');
  for (const name of ['candidateDirectory', 'evidenceDirectory', 'operatorDirectory', 'postgresBin', 'windowsPython', 'driverPython']) requireHosted(!args[name] || path.isAbsolute(args[name]), INVALID, name);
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
/** A paid run needs all three rehearsals of exactly the same candidate, controller, profile and target, signed by this controller. */
function assertHostedRehearsals(directories, { publicKey, commitSha, controllerSha, profileSha256, targetSha256 }) {
  const code = 'LIVE_VALIDATION_HOSTED_REHEARSALS_REQUIRED';
  requireHosted(Array.isArray(directories) && directories.length === HOSTED_REHEARSALS.length, code);
  const receipts = directories.map(directory => {
    let text; let seal;
    try { text = readFileSync(path.join(directory, HOSTED_RECEIPT_FILE), 'utf8'); seal = JSON.parse(readFileSync(path.join(directory, SEAL_FILE), 'utf8')); } catch { requireHosted(false, code); }
    requireHosted(openHostedMessage(publicKey, seal, RECEIPT_VERSION).sha256 === sha256(text), 'LIVE_VALIDATION_HOSTED_SIGNATURE_INVALID');
    return JSON.parse(text);
  });
  requireHosted(receipts.every(receipt => receipt.status === 'PASS' && receipt.scope === 'RAILWAY_PROVIDER_FREE_REHEARSAL' && receipt.paidProviderRequests === 0 && receipt.cleanup?.status === 'PASS'
    && receipt.commitSha === commitSha && receipt.controllerSha === controllerSha && receipt.profile?.sha256 === profileSha256 && receipt.targetSha256 === targetSha256)
    && HOSTED_REHEARSALS.every(kind => receipts.some(receipt => receipt.rehearsal === kind)), code);
  return { runIds: receipts.map(receipt => receipt.runId), envelopeCoversLongestAnswers: receipts.find(receipt => receipt.rehearsal === 'maximum').envelopeCoversLongestAnswers === true };
}

function markdownOf(report) {
  const usd = micro => (micro / 1_000_000).toFixed(2);
  return ['# ARCANOS hosted live validation', '', `PR #${report.prNumber} at \`${report.commitSha}\`, profile **${report.profile.id}** version ${report.profile.version}.`, '',
    `Result **${report.code}**. Recommendation **${report.mergeRecommendation}**. Production was not changed.`, '',
    '## Plans', '', ...report.plans.map(plan => `- ${plan.rehearsal ? 'Provider-free rehearsal "' + plan.rehearsal + '"' : 'Paid run, at most USD ' + usd(plan.maxSpendMicroUsd)}, attempt ${plan.attempt}: ${plan.planSha256 ? '`' + plan.planSha256 + '`' : 'no digest yet'}`), '',
    ...(report.missing.length ? ['Before a plan can be authorized:', '', ...report.missing.map(item => `- ${item}`), ''] : []),
    '## Executions', '', ...(report.executions.length ? report.executions.flatMap(job => [`- ${job.receipt?.scope ?? job.target} ${job.rehearsal ?? job.mode} **${job.status}** (${job.code})`,
      ...Object.entries(job.receipt?.criteria ?? {}).map(([id, item]) => `  - ${id} **${item.status}**`),
      ...(job.receipt?.finalUsage ? [`  - ${job.receipt.finalUsage.requests} provider requests, USD ${usd(job.receipt.finalUsage.committedMicroUsd)} committed${job.receipt.mode === 'paid' ? '' : ' (synthetic)'}.`] : []),
      ...(job.receipt?.headAfterRun && job.receipt.headAfterRun !== 'CURRENT' ? [`  - The pull request could not be confirmed after the run (${job.receipt.headAfterRun}).`] : []),
      ...(job.receipt?.cleanup ? [`  - Cleanup **${job.receipt.cleanup.status}**${job.receipt.cleanup.failures.length ? ' (' + job.receipt.cleanup.failures.join(', ') + ')' : ''}.`] : [])]) : ['None.']), '',
    '## Remaining acceptance', '', ...report.remaining.map(item => `- ${item}`), ''].join('\n');
}

/** `dependencies` brings the helpers of the universal controller. Its module waits for this one, so it cannot be imported here. */
export async function runHostedLiveValidation(argv, profile, dependencies) {
  const args = parseHostedArguments(argv);
  const service = dependencies.railwayController;
  requireHosted(!service || args.remotePython && !args.sandboxId && !args.workspaceId, 'LIVE_VALIDATION_CONTROLLER_IDENTITY_INVALID');
  const { repositoryRoot: root = ROOT, environment = process.env, signal, registry = HOSTED_PROFILES, assertCandidateHasNoLocalSettings, claimPaidPlan, evidenceDirectory,
    inspectUniversalPr, prepareCandidate, publicGitHub, askOperator = askSecrets, notify = text => console.error(text) } = dependencies;
  const execution = args.rehearse || args.authorization || args.connect || args.inspect || args.cleanup;
  requireHosted(!args.remotePython || profile.rehearsalDriver === 'railway-python', 'LIVE_VALIDATION_HOSTED_DRIVER_UNSUPPORTED');
  requireHosted(environment.GITHUB_ACTIONS !== 'true' || !execution, 'LIVE_VALIDATION_HOSTED_INVOCATION_INVALID');
  // Presence only. A provider key on this computer contradicts what every run has to show. Everything else stays possible.
  if (args.remotePython) assertRemoteRehearsalEnvironment(environment);
  else requireHosted(!(args.rehearse || args.authorization) || !Object.keys(environment).some(name => /OPENAI.*KEY/iu.test(name) && environment[name]), 'LIVE_VALIDATION_HOSTED_LOCAL_CREDENTIAL_FORBIDDEN');
  const github = dependencies.github ?? (environment.GITHUB_TOKEN ? createLiveValidationGitHubApi({ token: environment.GITHUB_TOKEN }) : publicGitHub());
  const gitState = dependencies.readGitState ?? readTrustedRunnerGitState;
  const git = dependencies.git ?? ((directory, parameters, encoding = 'utf8') => execFileSync('git', ['-C', directory, ...parameters], { encoding, windowsHide: true, maxBuffer: 16_777_216, env: { PATH: environment.PATH } }));
  const profileSha256 = registry.digest(profile.id);

  const createRailway = dependencies.createRailwayTopology ?? createRailwayHostedTopology; const createApi = dependencies.createApi ?? createHostedRailwayApi;
  const operation = (code, fields) => ({ report: { code, commitSha: null, baseSha: null, planSha256: null, envelope: null, offline: [], executions: [], ...fields } });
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
    requireHosted(journal.prNumber === args.prNumber && journal.profileId === profile.id
      && (!args.commitSha || args.commitSha === journal.candidateSha), 'LIVE_VALIDATION_CLEANUP_STATE_INVALID');
    const { runId = null } = journal;
    const { privateKey, token } = await readOperatorCredentials(args.operatorDirectory, [root], target, askOperator);
    const topology = createRailway({ api: createApi({ token }), target, profile, controllerSha: journal.controllerSha,
      prNumber: args.prNumber, recoveryJournal: journal,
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

  const inspected = await inspectUniversalPr(github, args, { includeFiles: false, signal });
  const commit = await github.get(`/repos/pbjustin/Arcanos/commits/${inspected.commitSha}`, { signal });
  const pr = { ...inspected, treeSha: commit?.commit?.tree?.sha };
  requireHosted(commit?.sha === pr.commitSha && SHA.test(pr.treeSha ?? ''), 'LIVE_VALIDATION_GITHUB_METADATA_UNAVAILABLE');
  let currentHead = 'CURRENT';
  /** One request. GitHub allows only 60 an hour without a credential, and a run asks three times. */
  const assertCurrentHead = async requestSignal => {
    currentHead = 'UNVERIFIED';
    const observed = await github.get(`/repos/pbjustin/Arcanos/pulls/${pr.prNumber}`, { signal: requestSignal });
    const [head, base] = [observed?.state === 'open' && observed.head?.sha === pr.commitSha, observed?.base?.sha === pr.baseSha];
    currentHead = head && base ? 'CURRENT' : 'MOVED';
    requireHosted(head, 'LIVE_VALIDATION_PR_HEAD_GATE_FAILED'); requireHosted(base, 'LIVE_VALIDATION_PR_BASE_MOVED');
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
  const targetSha256 = target ? hostedTargetSha256(target) : null;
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

  const { limits } = profile;
  const envelope = { maxSpendMicroUsd: limits.maxSpendMicroUsd, maxRequests: limits.maxRequests, maxWorkflows: limits.maxSubmissions, durationMs: limits.durationMs };
  const kinds = HOSTED_REHEARSAL_KINDS.filter(kind => kind !== 'failures' || profile.synthetic.failures);
  const stages = [...kinds.map(rehearsal => ({ mode: 'rehearsal', rehearsal })), { mode: 'paid', rehearsal: null }]
    .filter(stage => profile.modes.includes(stage.mode) && (!args.remotePython || HOSTED_REHEARSALS.includes(stage.rehearsal)));
  const missing = [...(trusted ? [] : ['Commit the controller checkout. A plan names one exact controller commit.']), ...(target ? [] : ['Name the operator directory with the target file of the isolated Railway project (--operator-dir).'])];
  const binding = service ? { controller: service.controller, workspaceId } : sandboxId ? { sandboxId, workspaceId } : {};
  const clientScope = args.remotePython ? { clientScope: profile.rehearsalDriver, ...binding } : {};
  const plans = stages.map(stage => ({ ...stage, ...clientScope, attempt: args.attempt, maxSpendMicroUsd: stage.mode === 'paid' ? limits.maxSpendMicroUsd : 0,
    planSha256: missing.length ? null : hostedPlanDigest({ pr, controllerSha: trusted.head, targetSha256, profile, profileSha256, attempt: args.attempt, stage, clientScope }) }));

  // Both report files are taken before anything runs. A result must not be lost because an earlier report is in its place.
  const jsonFile = path.join(directory, 'hosted-live-validation.json'); const markdownFile = path.join(directory, 'hosted-live-validation.md');
  requireHosted(!existsSync(jsonFile) && !existsSync(markdownFile), 'LIVE_VALIDATION_REPORT_DESTINATION_OCCUPIED');
  const reports = [jsonFile, markdownFile].map(file => openSync(file, 'wx', 0o600));

  const executions = []; const notes = [];
  let code = 'LIVE_VALIDATION_PLAN_READY'; let planSha256 = null;
  /** The client and the verdict of a run. Creating them checks the operator's paths. */
  const createClient = () => {
    const driver = args.remotePython
      ? createRemoteRehearsalDriver(profile, name => git(root, ['cat-file', 'blob', `${pr.commitSha}:${name}`], 'buffer'))
      : (dependencies.createDriver ?? createHostedDriver)(profile, { controllerRoot: root, candidateRoot: candidate, python: args.windowsPython, driverPython: args.driverPython });
    // Railway can need many minutes to build. The checkouts that give the client its code must still be the same then, and afterwards.
    const assertCheckouts = () => {
      if (!args.remotePython) assertCandidate();
      let head; try { ({ head } = trusted ? gitState(root) : { head: null }); } catch { /* It has uncommitted changes by now. */ }
      requireHosted(!trusted || head === trusted.head, 'LIVE_VALIDATION_HOSTED_CONTROLLER_CHANGED');
    };
    return { evaluate: (dependencies.evaluator ?? hostedEvaluator)(profile), driver: { ...driver, async run(input) { assertCheckouts(); const receipt = await driver.run(input); assertCheckouts(); return receipt; } } };
  };
  const directoryOf = (topologyKind, stage) => path.join(directory, `${topologyKind}-${stage.rehearsal ?? stage.mode}-${args.attempt}`);
  /** One run in its own directory, on whichever topology. */
  async function execute({ stage, plan, topologyKind, topology, privateKey, controllerSha, client: { driver, evaluate }, priorRuns }) {
    const runDirectory = directoryOf(topologyKind, stage); const client = path.join(runDirectory, 'client');
    mkdirSync(client, { recursive: true, mode: 0o700 });
    const receipt = await runHostedValidation({ topology, registry, profile, privateKey, pr, planSha256: plan, targetSha256: targetSha256 ?? validationHash({ topology: 'local' }),
      attempt: args.attempt, mode: stage.mode, rehearsal: stage.rehearsal, directory: client, driver, evaluate, signal, priorRuns, assertCurrentHead });
    writeHostedReceipt(runDirectory, receipt, privateKey);
    executions.push({ domain: profile.domain, profile: profile.id, target: 'railway', ...stage, controllerSha, status: topologyKind === 'local' && receipt.status === 'PASS' ? 'REHEARSED' : receipt.status, code: receipt.code, directory: runDirectory, receipt });
    return receipt;
  }

  try {
    if (args.rehearse) {
      requireHosted(!profile.infrastructure.postgres || args.postgresBin, 'LIVE_VALIDATION_HOSTED_POSTGRES_REQUIRED');
      if (!candidate) {
        ({ candidate } = await prepareCandidate({ pr, directory, environment, signal, documentationOnly: false }));
        assertCandidate();
      }
      const keys = createHostedControllerKey(); const controllerSha = trusted?.head ?? git(root, ['rev-parse', 'HEAD']).trim();
      if (!trusted) notes.push('The controller checkout had uncommitted changes. Its receipts describe the files on disk.');
      const client = createClient();
      requireHosted(!args.rehearsal || kinds.includes(args.rehearsal), 'LIVE_VALIDATION_HOSTED_MODE_UNSUPPORTED');
      for (const rehearsal of args.rehearsal ? [args.rehearsal] : kinds) {
        const stage = { mode: 'rehearsal', rehearsal };
        const topology = (dependencies.createLocalTopology ?? createLocalHostedTopology)({ controllerRoot: root, candidateRoot: candidate, controllerSha, candidateSha: pr.commitSha, treeSha: pr.treeSha, profile,
          publicKey: keys.publicKey, directory: path.join(directoryOf('local', stage), 'topology'), postgresBin: args.postgresBin });
        const receipt = await execute({ stage, plan: validationHash({ local: true, rehearsal, attempt: args.attempt, commitSha: pr.commitSha }), topologyKind: 'local', topology, client, privateKey: readHostedPrivateKey(keys.privateKey), controllerSha });
        requireHosted(receipt.code !== 'LIVE_VALIDATION_CANCELLED', 'LIVE_VALIDATION_CANCELLED');
      }
      code = executions.every(job => job.status === 'REHEARSED') ? 'LIVE_VALIDATION_OFFLINE_COMPLETE' : 'LIVE_VALIDATION_OFFLINE_GATE_FAILED';
    } else if (args.authorization) {
      const plan = plans.find(item => item.planSha256 === args.authorization);
      requireHosted(plan && (args.remotePython ? plan.mode === 'rehearsal' && HOSTED_REHEARSALS.includes(plan.rehearsal)
        : candidate && (args.windowsPython && args.driverPython || !profile.infrastructure.nativeWindowsClient)), plan ? 'LIVE_VALIDATION_PAID_PREREQUISITE_REQUIRED' : 'LIVE_VALIDATION_AGGREGATE_AUTHORIZATION_REQUIRED');
      if (args.remotePython) requireHosted(git(root, ['rev-parse', pr.commitSha + '^{tree}']).trim() === pr.treeSha, 'LIVE_VALIDATION_CANDIDATE_SHA_MISMATCH');
      const paid = plan.mode === 'paid';
      // Limits have to be repeated for a paid run, and make no sense for a run that cannot spend.
      requireHosted(paid ? args.maxSpendMicroUsd === limits.maxSpendMicroUsd && args.maxRequests === limits.maxRequests : !args.maxSpendMicroUsd && !args.maxRequests && !args.rehearsalReceipts,
        'LIVE_VALIDATION_AGGREGATE_AUTHORIZATION_REQUIRED');
      let priorRuns = [];
      if (paid) {
        const rehearsals = assertHostedRehearsals(args.rehearsalReceipts, { publicKey: readHostedPublicKey(target.controllerPublicKey), commitSha: pr.commitSha, controllerSha: trusted.head, profileSha256, targetSha256 });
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
      notify(JSON.stringify({ status: 'DEPLOYING', runDirectory, cleanup: service || sandboxId ? 'Continue signed operator steps through cleanup. Reconcile any missing replies against the deployment journal.'
        : 'If this command is interrupted, repeat it with --cleanup --evidence-dir and this directory.' }));
      const receipt = await execute({ stage, plan: planSha256, topologyKind: 'railway', topology, client, priorRuns, privateKey, controllerSha: trusted.head });
      code = receipt.status === 'BLOCKED' ? receipt.code : 'LIVE_VALIDATION_EXECUTION_COMPLETE';
    }
  } catch (error) { code = signal?.aborted ? 'LIVE_VALIDATION_CANCELLED' : hostedCode(error, 'LIVE_VALIDATION_UNIVERSAL_BLOCKED'); }

  if (executions.some(job => job.receipt.environment?.webhooks === 'REVIEWED_BY_OPERATOR')) notes.push('Railway did not let the project token read the notification rules. That none of them calls a webhook rests on the review that the operator recorded in target.json.');
  const reviewed = executions.some(job => job.mode === 'paid' && ['PASS', 'REVIEW_REQUIRED', 'PASS_WITH_REPORTED_INCOMPLETE'].includes(job.status));
  const remaining = [...notes, ...(args.remotePython ? ['Native Windows acceptance remains separate. Transport receipts cannot authorize a paid run.'] : []),
    ...(executions.some(job => job.receipt.scope === 'RAILWAY_PROVIDER_FREE_REHEARSAL' || job.receipt.scope === 'RAILWAY_PROVIDER_FREE_PYTHON_TRANSPORT') || reviewed ? [] : ['The profile has not run on Railway. A local rehearsal is not hosted acceptance.']),
    reviewed ? 'A person has to read the private answers and judge the reasoning.' : 'Paid acceptance needs its own authorization after three passed rehearsals on Railway.',
    ...(executions.some(job => job.receipt.cleanup?.status !== 'PASS') ? [args.rehearse ? 'Cleanup is incomplete. The receipt names what this computer still holds of the local rehearsal.' : 'Cleanup is incomplete. Repeat it with --cleanup and the directory of that run.'] : [])];
  const report = { version: 'arcanos-hosted-validation-report/v1', prNumber: pr.prNumber, commitSha: pr.commitSha, baseSha: pr.baseSha, treeSha: pr.treeSha, controllerRevision: trusted?.head ?? null, target: 'railway', currentHead, code,
    profile: { id: profile.id, version: profile.version, sha256: profileSha256, domain: profile.domain, covers: [...profile.covers] }, planSha256, envelope, estimatedRailwayCost: { ...HOSTED_RAILWAY_ESTIMATE }, plans, missing,
    offline: [], executions, remaining, unsupported: [...profile.unsupported], limitations: [...profile.limitations], productionChanged: false, mergeRecommendation: 'ACCEPTANCE_INCOMPLETE' };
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
