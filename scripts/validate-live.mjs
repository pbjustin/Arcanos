import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { closeSync, existsSync, lstatSync, mkdirSync, mkdtempSync, openSync, readFileSync, realpathSync, rmSync,
  unlinkSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { createValidationBuildManifest, validationHash } from './live-validation-bootstrap.mjs';
import { createLiveValidationGitHubApi, readTrustedOperatorFile, readTrustedRunnerGitState,
  resolveLiveValidationSelection } from './live-validation-controller.mjs';
import { validateLiveValidationTarget } from './live-validation-target.mjs';
import { readLiveValidationCredential } from './live-validation-credential.mjs';
import { isLiveValidationDaemonProfile } from './live-validation-core-policy.mjs';
import { resolveLiveValidationDaemonDriver } from './live-validation-daemon-client.mjs';
import { coordinatedLimits, coordinatedStageModels, coordinatedUsageComplete, COORDINATED_CASES, COORDINATED_LIMITS, COORDINATED_PROFILE,
  COORDINATED_SLOT, COORDINATED_STAGES, COORDINATED_SWTOR_CASE,
  LIVE_VALIDATION_SEMANTIC_PROFILE, LIVE_VALIDATION_SEMANTIC_LIMITS, LIVE_VALIDATION_SEMANTIC_CASES, LIVE_VALIDATION_CONVERSATIONAL_CASE,
  gamingClaimSlot, SELECTABLE_GAMING_CASES, VERSION_CASE, semanticGamingCaseLimits, semanticGamingTokenLimits } from './live-validation-budget.mjs';
import { gamingHostKeyDigest, verifyGamingDelivery } from './live-validation-gaming-delivery.mjs';
import { selectHostedProfile } from './live-validation-hosted-acceptance.mjs';
import { readLiveValidationProfiles, scopedLiveValidationSuite } from './live-validation-profiles.mjs';
import { LIVE_VALIDATION_METADATA_DIAGNOSTIC_CODES } from './live-validation-provider.mjs';
import { selectUniversalValidation, universalOfflineEnvironment, UNIVERSAL_DOMAINS, UNIVERSAL_PROFILES } from './live-validation-universal-policy.mjs';
import { readProductionBuildIdentity } from './production-build-identity.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SEMANTIC_CHECKS = ['Original mission request', 'Natural acquired walkthrough', 'Wrong objective and polarity rejection',
  'Source restriction preservation', 'Independent quest', 'Mechanic function', 'Source-free conversation', 'Hosted MCP delivery'];
const REPO_API = '/repos/pbjustin/Arcanos';
const SHA = /^(?!0{40}$)[a-f0-9]{40}$/u;
const HASH = /^[a-f0-9]{64}$/u;
const SAFE_CODE = /^LIVE_VALIDATION_[A-Z0-9_]+$/u;
// Only the reviewed failed check 9 receipt qualifies, never an arbitrary failed run.
const VERSION_SUPPLEMENT_PR = 1628;
const VERSION_SUPPLEMENT_PR_CEILING = 2_600_000;
const VERSION_FAILURE_SHA256 = '610953d21152fd9da647adedaf9165afde2ff68af6a7d9d9f642998d66fbc528';
// This delivery passed check 9 but failed independent factual review. The
// final allocation is a ledger entry only, never another selectable case.
const VERSION_DELIVERY_SHA256 = '00159d2b9e987cb4ceb8f1a857d5fe2fbf366ec85aa0729906100a32d0836d76';
const VERSION_UNAUTHORIZED_SHA256 = 'd34c8ac803394a1dd97b7950dcf9d5cbc6d160aeb7e0fe4bd875840850d3f986';
const VERSION_CITATION_SHA256 = '0a11470a4b5a1773104700b0a3f28d3d53439b1e1715175b5ecc3616ec488927';
const VERSION_INTEGRITY_SHA256 = '5ef2771837e1a7837ee222d607bc84b963276c61193474ae763e5bf001fed115';
const VERSION_AFTER_INTEGRITY_SHA256 = '2ba94f6bb4deb791762527e15d0c324f5ba138efc801849364f86c00cc86f4a9';
const VERSION_AFTER_CITATION_BINDING_SHA256 = 'baa450a8054f054ca2b3619630bd38c7c83bc77383b5c08f077afd5b926e9e39';
const VERSION_AFTER_EVIDENCE_INTEGRITY_SHA256 = '21fda6ed541555862e85cca70ba5abc5c9ed71b531516d630d57992c4478a289';
const VERSION_AFTER_REFACTOR_SHA256 = '1f5898d24c3f60dcfcad5e349fc2ba7aa54a309967e600eb830a95152414d69f';
const VERSION_FINAL_SLOT = VERSION_CASE + '-final';
const VERSION_AFTER_401_SLOT = VERSION_CASE + '-after-401';
const VERSION_AFTER_CITATION_SLOT = VERSION_CASE + '-after-citation';
const VERSION_AFTER_INTEGRITY_SLOT = VERSION_CASE + '-after-integrity';
const VERSION_AFTER_REFACTOR_SLOT = VERSION_CASE + '-after-refactor';
const VERSION_AFTER_CITATION_BINDING_SLOT = VERSION_CASE + '-after-citation-binding';
const VERSION_AFTER_EVIDENCE_INTEGRITY_SLOT = VERSION_CASE + '-after-evidence-integrity';
const VERSION_AFTER_OVERVIEW_SLOT = VERSION_CASE + '-after-overview';
const VERSION_EXTRA_SLOTS = [VERSION_CASE, VERSION_FINAL_SLOT, VERSION_AFTER_401_SLOT, VERSION_AFTER_CITATION_SLOT,
  VERSION_AFTER_INTEGRITY_SLOT, VERSION_AFTER_REFACTOR_SLOT, VERSION_AFTER_CITATION_BINDING_SLOT,
  VERSION_AFTER_EVIDENCE_INTEGRITY_SLOT, VERSION_AFTER_OVERVIEW_SLOT];
const SWTOR_ALLOCATION = COORDINATED_PROFILE + '-' + COORDINATED_SWTOR_CASE;
function allocationLimit(slot) {
  if (slot === COORDINATED_PROFILE) return COORDINATED_LIMITS.maxSpendMicroUsd;
  if (slot === SWTOR_ALLOCATION) return COORDINATED_SLOT.maxSpendMicroUsd;
  return semanticGamingCaseLimits(VERSION_EXTRA_SLOTS.includes(slot) ? VERSION_CASE : slot).maxSpendMicroUsd;
}
const VERSION_FINAL_PR_CEILING = VERSION_SUPPLEMENT_PR_CEILING + allocationLimit(VERSION_FINAL_SLOT);
const VERSION_AFTER_401_PR_CEILING = VERSION_FINAL_PR_CEILING + allocationLimit(VERSION_AFTER_401_SLOT);
const VERSION_AFTER_CITATION_PR_CEILING = VERSION_AFTER_401_PR_CEILING + allocationLimit(VERSION_AFTER_CITATION_SLOT);
const VERSION_AFTER_INTEGRITY_PR_CEILING = VERSION_AFTER_CITATION_PR_CEILING + allocationLimit(VERSION_AFTER_INTEGRITY_SLOT);
const VERSION_AFTER_REFACTOR_PR_CEILING = VERSION_AFTER_INTEGRITY_PR_CEILING + allocationLimit(VERSION_AFTER_REFACTOR_SLOT);
const VERSION_AFTER_CITATION_BINDING_PR_CEILING = VERSION_AFTER_REFACTOR_PR_CEILING
  + allocationLimit(VERSION_AFTER_CITATION_BINDING_SLOT);
const VERSION_AFTER_EVIDENCE_INTEGRITY_PR_CEILING = VERSION_AFTER_CITATION_BINDING_PR_CEILING
  + allocationLimit(VERSION_AFTER_EVIDENCE_INTEGRITY_SLOT);
const VERSION_AFTER_OVERVIEW_PR_CEILING = VERSION_AFTER_EVIDENCE_INTEGRITY_PR_CEILING
  + allocationLimit(VERSION_AFTER_OVERVIEW_SLOT);

// Each of these belongs to one named PR, so --source never runs it.
const PR_BOUND_PROFILES = Object.keys(UNIVERSAL_PROFILES).filter(name =>
  name === COORDINATED_PROFILE || UNIVERSAL_PROFILES[name].historicalPrNumber !== undefined);
/** Why --source was refused, in plain words. The CLI prints this next to the code. */
const SOURCE_REFUSALS = Object.freeze({
  LIVE_VALIDATION_SOURCE_INVALID: '--source takes main or one full 40-character commit SHA.',
  LIVE_VALIDATION_SOURCE_WITH_PR: '--source checks one commit without a PR. Use it without --pr and --commit-sha.',
  LIVE_VALIDATION_SOURCE_LOCAL_ONLY: '--source works only with --target local. Railway needs an open PR.',
  LIVE_VALIDATION_SOURCE_PAID_FORBIDDEN: '--source is for free checks only. A paid run needs --pr and a plan made for that PR.',
  LIVE_VALIDATION_SOURCE_MODE_REQUIRED: '--source needs --plan-only, or --offline-only with or without --rehearse.',
  LIVE_VALIDATION_SOURCE_PR_BOUND: 'These belong to one specific PR and need --pr: ' + PR_BOUND_PROFILES.join(', ')
    + ' and the --gaming-version options.',
  LIVE_VALIDATION_SOURCE_UNAVAILABLE: 'GitHub did not return this commit of pbjustin/Arcanos. Check your connection, and that a SHA is complete and pushed.',
});

function requireUniversal(condition, code) {
  if (!condition) throw Object.assign(new Error(SOURCE_REFUSALS[code] ?? code), { code });
}

const errorCode = error => SAFE_CODE.test(error?.code ?? '') ? error.code : 'LIVE_VALIDATION_UNIVERSAL_BLOCKED';
const isPositiveInteger = value => /^[1-9][0-9]*$/u.test(value ?? '') && Number.isSafeInteger(Number(value));

// Existing suite plans retain their original aggregate authorization. The
// standalone version case must only ever authorize its one non-transferable share.
const semanticEnvelope = id => id === VERSION_CASE ? semanticGamingCaseLimits(id) : LIVE_VALIDATION_SEMANTIC_LIMITS;

/** --source names one commit without a PR. It must never lead to Railway, a key or a paid run. */
function requireFreeSource(argv) {
  if (!argv.includes('--source')) return;
  const valueOf = flag => argv[argv.indexOf(flag) + 1];
  const uses = (...flags) => flags.some(flag => argv.includes(flag));
  requireUniversal(valueOf('--source') === 'main' || SHA.test(valueOf('--source')), 'LIVE_VALIDATION_SOURCE_INVALID');
  requireUniversal(!uses('--pr', '--commit-sha'), 'LIVE_VALIDATION_SOURCE_WITH_PR');
  requireUniversal(valueOf('--target') === 'local', 'LIVE_VALIDATION_SOURCE_LOCAL_ONLY');
  requireUniversal(!uses('--authorize-plan', '--local-key-stdin', '--max-spend-micro-usd', '--max-provider-requests'),
    'LIVE_VALIDATION_SOURCE_PAID_FORBIDDEN');
  requireUniversal(uses('--offline-only', '--plan-only'), 'LIVE_VALIDATION_SOURCE_MODE_REQUIRED');
}

export function parseUniversalLiveArguments(argv) {
  requireFreeSource(argv);
  const args = { domains: [], profiles: [] };
  const fields = { '--pr': 'prNumber', '--source': 'source', '--commit-sha': 'commitSha', '--target': 'target', '--domain': 'domains',
    '--profile': 'profiles', '--candidate-dir': 'candidateDirectory', '--evidence-dir': 'evidenceDirectory',
    '--gaming-case': 'gamingCase', '--gaming-host-key': 'gamingHostKey', '--gaming-run-report': 'gamingRunReport', '--verify-gaming-delivery': 'gamingDelivery',
    '--gaming-version-supplement': 'versionSupplement', '--gaming-version-final': 'versionFinal',
    '--gaming-version-after-401': 'versionAfter401',
    '--gaming-version-after-citation': 'versionAfterCitation',
    '--gaming-version-after-integrity': 'versionAfterIntegrity',
    '--gaming-version-after-refactor': 'versionAfterRefactor',
    '--gaming-version-after-citation-binding': 'versionAfterCitationBinding',
    '--gaming-version-after-evidence-integrity': 'versionAfterEvidenceIntegrity',
    '--gaming-version-after-overview': 'versionAfterOverview',
    '--target-file': 'targetFile', '--windows-python': 'windowsPython', '--authorize-plan': 'authorization',
    '--max-spend-micro-usd': 'maxSpendMicroUsd', '--max-provider-requests': 'maxRequests' };
  const switches = { '--offline-only': 'offlineOnly', '--plan-only': 'planOnly', '--rehearse': 'rehearse',
    '--local-key-stdin': 'localKeyStdin', '--capture-gaming-failures': 'captureGamingFailures',
    '--confirm-encrypted-24h-cleanup': 'confirmEncryptedCleanup' };
  const seen = new Set();
  for (let index = 0; index < argv.length; index++) {
    const flag = argv[index];
    requireUniversal(!seen.has(flag) && (Object.hasOwn(fields, flag) || Object.hasOwn(switches, flag)),
      'LIVE_VALIDATION_UNIVERSAL_ARGUMENT_INVALID');
    seen.add(flag);
    if (Object.hasOwn(switches, flag)) args[switches[flag]] = true;
    else {
      const value = argv[++index];
      requireUniversal(typeof value === 'string' && value.length > 0 && !value.startsWith('--'), 'LIVE_VALIDATION_UNIVERSAL_ARGUMENT_INVALID');
      args[fields[flag]] = value;
    }
  }
  requireUniversal(!['railway', 'both'].includes(args.target), 'LIVE_VALIDATION_RAILWAY_DEFERRED');
  requireUniversal((args.source || isPositiveInteger(args.prNumber)) && args.target === 'local'
    && (!args.commitSha || SHA.test(args.commitSha)) && (!args.authorization || HASH.test(args.authorization))
    && !(args.offlineOnly && args.planOnly) && !(args.authorization && (args.offlineOnly || args.planOnly))
    && (!args.rehearse || args.offlineOnly) && (!args.localKeyStdin || args.authorization), 'LIVE_VALIDATION_UNIVERSAL_ARGUMENT_INVALID');
  args.prNumber = args.source ? null : Number(args.prNumber);
  for (const field of ['domains', 'profiles']) {
    if (typeof args[field] === 'string') args[field] = args[field].split(',');
    requireUniversal(args[field].every(value => /^[a-z][a-z0-9-]*$/u.test(value))
      && new Set(args[field]).size === args[field].length, 'LIVE_VALIDATION_UNIVERSAL_ARGUMENT_INVALID');
  }
  requireUniversal(!args.source || !args.versionSupplement && !args.profiles.some(name => PR_BOUND_PROFILES.includes(name)),
    'LIVE_VALIDATION_SOURCE_PR_BOUND');
  const semantic = args.profiles.includes(LIVE_VALIDATION_SEMANTIC_PROFILE);
  if (args.profiles.includes(COORDINATED_PROFILE)) {
    const limits = coordinatedLimits(args.gamingCase);
    requireUniversal(args.profiles.length === 1 && args.prNumber === 1631
      && args.commitSha && args.candidateDirectory && args.targetFile && (args.rehearse || args.authorization)
      && (!args.authorization || args.localKeyStdin && Number(args.maxSpendMicroUsd) === limits.maxSpendMicroUsd
        && Number(args.maxRequests) === limits.maxRequests), 'LIVE_VALIDATION_COORDINATED_INVALID');
  } else if (args.gamingCase !== undefined) {
    requireUniversal(semantic && SELECTABLE_GAMING_CASES.includes(args.gamingCase)
      && !args.gamingHostKey && !args.gamingRunReport && !args.gamingDelivery, 'LIVE_VALIDATION_GAMING_CASE_INVALID');
  }
  if (args.versionSupplement) requireUniversal(args.prNumber === VERSION_SUPPLEMENT_PR && args.commitSha
    && args.profiles.length === 1 && args.gamingCase === VERSION_CASE && args.targetFile && path.isAbsolute(args.versionSupplement),
  'LIVE_VALIDATION_VERSION_SUPPLEMENT_INVALID');
  if (args.versionFinal) requireUniversal(args.versionSupplement && path.isAbsolute(args.versionFinal),
    'LIVE_VALIDATION_VERSION_SUPPLEMENT_INVALID');
  if (args.versionAfter401) requireUniversal(args.versionFinal && path.isAbsolute(args.versionAfter401),
    'LIVE_VALIDATION_VERSION_SUPPLEMENT_INVALID');
  if (args.versionAfterCitation) requireUniversal(args.versionAfter401 && path.isAbsolute(args.versionAfterCitation),
    'LIVE_VALIDATION_VERSION_SUPPLEMENT_INVALID');
  if (args.versionAfterIntegrity) requireUniversal(args.versionAfterCitation && path.isAbsolute(args.versionAfterIntegrity),
    'LIVE_VALIDATION_VERSION_SUPPLEMENT_INVALID');
  if (args.versionAfterRefactor) requireUniversal(args.versionAfterIntegrity && path.isAbsolute(args.versionAfterRefactor),
    'LIVE_VALIDATION_VERSION_SUPPLEMENT_INVALID');
  if (args.versionAfterCitationBinding) requireUniversal(args.versionAfterRefactor && path.isAbsolute(args.versionAfterCitationBinding),
    'LIVE_VALIDATION_VERSION_SUPPLEMENT_INVALID');
  if (args.versionAfterEvidenceIntegrity) requireUniversal(args.versionAfterCitationBinding && path.isAbsolute(args.versionAfterEvidenceIntegrity),
    'LIVE_VALIDATION_VERSION_SUPPLEMENT_INVALID');
  if (args.versionAfterOverview) requireUniversal(args.versionAfterEvidenceIntegrity && path.isAbsolute(args.versionAfterOverview),
    'LIVE_VALIDATION_VERSION_SUPPLEMENT_INVALID');
  if (args.captureGamingFailures || args.confirmEncryptedCleanup) {
    requireUniversal(semantic && args.captureGamingFailures && args.confirmEncryptedCleanup && args.targetFile && args.evidenceDirectory
      && args.gamingCase && args.gamingCase !== LIVE_VALIDATION_CONVERSATIONAL_CASE && args.gamingCase !== VERSION_CASE,
    'LIVE_VALIDATION_GAMING_FAILURE_CAPTURE_NOT_AUTHORIZED');
  }
  requireUniversal(!(args.gamingHostKey || args.gamingRunReport || args.gamingDelivery) || semantic,
    'LIVE_VALIDATION_GAMING_ONLY');
  if (args.gamingRunReport || args.gamingDelivery) {
    requireUniversal(args.gamingRunReport && args.gamingDelivery && args.gamingHostKey && args.commitSha
      && args.targetFile && args.candidateDirectory && !args.authorization && !args.localKeyStdin
      && !args.offlineOnly && !args.planOnly, 'LIVE_VALIDATION_GAMING_DELIVERY_INVALID');
  }
  if (semantic && args.authorization) requireUniversal(args.commitSha
    && Number(args.maxSpendMicroUsd) === semanticEnvelope(args.gamingCase).maxSpendMicroUsd
    && Number(args.maxRequests) === semanticEnvelope(args.gamingCase).maxRequests,
  'LIVE_VALIDATION_AGGREGATE_AUTHORIZATION_REQUIRED');
  for (const field of ['targetFile', 'candidateDirectory', 'evidenceDirectory', 'windowsPython',
    'gamingHostKey', 'gamingRunReport', 'gamingDelivery']) {
    requireUniversal(!args[field] || path.isAbsolute(args[field]), 'LIVE_VALIDATION_UNIVERSAL_ARGUMENT_INVALID');
  }
  const capsProvided = args.maxSpendMicroUsd || args.maxRequests;
  requireUniversal(!args.authorization && !capsProvided || isPositiveInteger(args.maxSpendMicroUsd) && isPositiveInteger(args.maxRequests),
    'LIVE_VALIDATION_AGGREGATE_AUTHORIZATION_REQUIRED');
  if (capsProvided) {
    args.maxSpendMicroUsd = Number(args.maxSpendMicroUsd);
    args.maxRequests = Number(args.maxRequests);
  }
  return args;
}

export function publicGitHub(fetchImplementation = globalThis.fetch) {
  return {
    async get(route, { signal } = {}) {
      const timeout = AbortSignal.timeout(20_000);
      const response = await fetchImplementation('https://api.github.com' + route, {
        headers: { accept: 'application/vnd.github+json' }, redirect: 'error',
        signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      });
      requireUniversal(response.ok, 'LIVE_VALIDATION_GITHUB_METADATA_UNAVAILABLE');
      const body = await response.text();
      requireUniversal(Buffer.byteLength(body) <= 16 * 1024 * 1024, 'LIVE_VALIDATION_GITHUB_METADATA_UNAVAILABLE');
      return JSON.parse(body);
    },
  };
}

export async function inspectUniversalPr(github, selection, { includeFiles = true, signal } = {}) {
  const get = async route => {
    requireUniversal(!signal?.aborted, 'LIVE_VALIDATION_CANCELLED');
    try { return await github.get(route, { signal }); }
    finally { requireUniversal(!signal?.aborted, 'LIVE_VALIDATION_CANCELLED'); }
  };
  const exact = await resolveLiveValidationSelection({ get }, selection, { signal });
  const route = `${REPO_API}/pulls/${exact.prNumber}`;
  const read = async () => {
    const pr = await get(route);
    requireUniversal(pr.state === 'open' && pr.head?.sha === exact.commitSha
      && pr.head?.repo?.full_name === 'pbjustin/Arcanos' && pr.base?.repo?.full_name === 'pbjustin/Arcanos'
      && pr.base?.ref === 'main' && SHA.test(pr.base?.sha ?? ''), 'LIVE_VALIDATION_PR_HEAD_GATE_FAILED');
    return pr;
  };
  const before = await read();
  if (!includeFiles) return { ...exact, baseSha: before.base.sha };
  requireUniversal(Number.isSafeInteger(before.changed_files) && before.changed_files > 0 && before.changed_files <= 3000,
    'LIVE_VALIDATION_PR_FILES_INCOMPLETE');
  const files = [];
  for (let page = 1; files.length < before.changed_files; page++) {
    const rows = await get(`${route}/files?per_page=100&page=${page}`);
    requireUniversal(Array.isArray(rows) && rows.length === Math.min(100, before.changed_files - files.length)
      && rows.every(row => typeof row.filename === 'string' && row.filename.length > 0
        && (!row.previous_filename || typeof row.previous_filename === 'string')), 'LIVE_VALIDATION_PR_FILES_INCOMPLETE');
    files.push(...rows);
  }
  const after = await read();
  requireUniversal(before.base.sha === after.base.sha && before.changed_files === after.changed_files
    && new Set(files.map(file => file.filename)).size === before.changed_files, 'LIVE_VALIDATION_PR_FILES_INCOMPLETE');
  return { ...exact, baseSha: before.base.sha,
    changedFiles: [...new Set(files.flatMap(file => [file.filename, file.previous_filename].filter(Boolean)))].sort() };
}

/** Look the commit of --source up once. The result has the shape of a PR, without its number, base and changed files. */
async function inspectUniversalSource(github, { source, candidateDirectory, domains, profiles }, { signal } = {}) {
  const main = source === 'main';
  let commitSha = source;
  // A prepared checkout proves its own commit, even one that is not pushed yet.
  if (main || !candidateDirectory) {
    let found;
    try { found = await github.get(REPO_API + (main ? '/git/ref/heads/main' : '/git/commits/' + source), { signal }); }
    catch { /* An unknown commit and an unreachable GitHub get the same explanation below. */ }
    requireUniversal(!signal?.aborted, 'LIVE_VALIDATION_CANCELLED');
    commitSha = main ? found?.object?.sha : found?.sha;
    requireUniversal(SHA.test(commitSha ?? '') && (main || commitSha === source), 'LIVE_VALIDATION_SOURCE_UNAVAILABLE');
  }
  // No list of changes can narrow the check. Without a selection it covers every domain.
  return { prNumber: null, commitSha, baseSha: null, changedFiles: [],
    ...(domains.length || profiles.length ? {} : { domains: UNIVERSAL_DOMAINS }) };
}

export function aggregateLiveLimits(executions) {
  return executions.filter(job => job.status === 'PLANNED').reduce((total, job) => {
    for (const key of Object.keys(total)) {
      requireUniversal(Number.isSafeInteger(job.limits?.[key]) && job.limits[key] > 0
        && Number.isSafeInteger(total[key] + job.limits[key]), 'LIVE_VALIDATION_AGGREGATE_LIMIT_INVALID');
      total[key] += job.limits[key];
    }
    return total;
  }, { maxSpendMicroUsd: 0, maxRequests: 0, maxWorkflows: 0, durationMs: 0 });
}

function relativeIsOutside(root, directory) {
  const relative = path.relative(root, directory);
  return relative === '..' || relative.startsWith('..' + path.sep) || path.isAbsolute(relative);
}

function evidenceDirectory(requested, root, candidate) {
  const directory = requested ?? mkdtempSync(path.join(tmpdir(), 'arcanos-validation-evidence-'));
  if (!existsSync(directory)) mkdirSync(directory, { mode: 0o700 });
  const stat = lstatSync(directory);
  const resolved = realpathSync(directory);
  requireUniversal(stat.isDirectory() && !stat.isSymbolicLink()
    && (process.platform === 'win32' || (stat.mode & 0o077) === 0 && stat.uid === process.getuid())
    && relativeIsOutside(realpathSync(root), resolved) && (!candidate || relativeIsOutside(realpathSync(candidate), resolved)),
  'LIVE_VALIDATION_OPERATOR_DIRECTORY_UNSAFE');
  return resolved;
}

const PROCESS_TREE_STOP_FAILED = 'LIVE_VALIDATION_PROCESS_TREE_STOP_FAILED';

async function stopProcessTree(child, env) {
  if (!child.pid) return true;
  if (process.platform === 'win32') {
    const taskkill = path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'taskkill.exe');
    const result = spawnSync(taskkill, ['/PID', String(child.pid), '/T', '/F'],
      { env, windowsHide: true, timeout: 10_000, stdio: 'ignore' });
    if (result.status === 0) return true;
    child.kill('SIGKILL');
    return false;
  }

  try {
    process.kill(-child.pid, 'SIGKILL');
  } catch (error) {
    if (error.code === 'ESRCH') return true;
    child.kill('SIGKILL');
    return false;
  }
  // A group signal is not a wait. Do not release the gate scratch while a
  // group member can still run. A zombie has exited even if not yet reaped.
  const deadline = Date.now() + 10_000;
  while (Date.now() < deadline) {
    const snapshot = spawnSync('/bin/ps', ['-A', '-o', 'pgid=', '-o', 'stat='],
      { env, encoding: 'utf8', timeout: 1_000 });
    if (snapshot.status !== 0) return false;
    const liveMember = snapshot.stdout.split('\n').some(line => {
      const [group, state] = line.trim().split(/\s+/u);
      return Number(group) === child.pid && !/^[ZX]/u.test(state);
    });
    if (!liveMember) return true;
    await delay(25);
  }
  return false;
}

export function runProcess(executable, args, { cwd, env, signal, captureJson = false }) {
  return new Promise(resolve => {
    const started = Date.now();
    const hash = createHash('sha256');
    if (signal?.aborted) {
      resolve({ status: 'FAILED', exitCode: null, cancelled: true, elapsedMs: 0, evidenceSha256: hash.digest('hex') });
      return;
    }
    const child = spawn(executable, args, { cwd, env, detached: process.platform !== 'win32',
      windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    let stopping;
    const abort = () => { stopping = stopProcessTree(child, env).catch(() => false); };
    signal?.addEventListener('abort', abort, { once: true });
    const output = [];
    let bytes = 0;
    child.stdout.on('data', chunk => {
      hash.update(chunk);
      if (captureJson && (bytes += chunk.length) <= 2 * 1024 * 1024) output.push(chunk);
    });
    child.stderr.on('data', chunk => hash.update(chunk));
    child.on('error', () => {});
    child.on('close', async (code, killedBy) => {
      signal?.removeEventListener('abort', abort);
      const treeStopped = await stopping;
      const cancelled = Boolean(killedBy || signal?.aborted);
      let observation;
      if (captureJson && bytes <= 2 * 1024 * 1024) {
        try { observation = JSON.parse(Buffer.concat(output).toString('utf8')); } catch { /* Reject missing structured evidence. */ }
      }
      resolve({ status: code === 0 && !cancelled ? 'PASS' : 'FAILED', exitCode: code,
        cancelled, elapsedMs: Date.now() - started, evidenceSha256: hash.digest('hex'),
        ...(treeStopped === false ? { code: PROCESS_TREE_STOP_FAILED } : {}),
        ...(observation ? { observation } : {}) });
    });
  });
}

function npmInvocation(args, environment) {
  const bin = path.dirname(process.execPath);
  const cli = [environment.npm_execpath, path.join(bin, 'node_modules', 'npm', 'bin', 'npm-cli.js'),
    path.resolve(bin, '../lib/node_modules/npm/bin/npm-cli.js')].find(candidate => candidate && path.isAbsolute(candidate) && existsSync(candidate));
  requireUniversal(cli, 'LIVE_VALIDATION_NPM_TOOLCHAIN_UNAVAILABLE');
  return [process.execPath, [cli, ...args]];
}

function offlineScratchEnvironment(scratch) {
  return { HOME: scratch, USERPROFILE: scratch, LOCALAPPDATA: scratch, APPDATA: scratch, XDG_CONFIG_HOME: scratch,
    DATA_DIR: path.join(scratch, 'data'), TEMP: scratch, TMP: scratch, TMPDIR: scratch };
}

function removeOfflineScratch(scratch, scratchRoot) {
  requireUniversal(path.dirname(realpathSync(scratch)) === scratchRoot && !lstatSync(scratch).isSymbolicLink(),
    'LIVE_VALIDATION_OFFLINE_GATE_CLEANUP_FAILED');
  rmSync(scratch, { recursive: true, force: true });
}

async function runOfflineGates({ gates, candidate, root, commitSha, environment, signal, windowsPython, run = runProcess }) {
  const results = [];
  for (const gate of gates) {
    const cwd = gate.cwd === 'trusted' ? root : candidate;
    if (!candidate || !cwd || signal?.aborted || gate.skipReason || gate.nativeWindows && process.platform !== 'win32') {
      results.push({ id: gate.id, status: 'NOT_RUN', ...(gate.optional ? { optional: true } : {}),
        code: !candidate || !cwd ? 'LIVE_VALIDATION_CANDIDATE_REQUIRED' : signal?.aborted ? 'LIVE_VALIDATION_CANCELLED'
          : gate.skipReason ?? 'LIVE_VALIDATION_NATIVE_WINDOWS_REQUIRED' });
      continue;
    }
    const scratchRoot = realpathSync(tmpdir());
    const scratch = mkdtempSync(path.join(scratchRoot, 'arcanos-offline-gate-'));
    const env = { ...universalOfflineEnvironment(environment), ...offlineScratchEnvironment(scratch) };
    if (gate.runner === 'python') Object.assign(env, { PYTHONPATH: path.join(candidate, 'daemon-python'), PYTHONNOUSERSITE: '1' });
    if (gate.id === 'live-runtime-regressions' && process.platform === 'win32' && windowsPython) {
      env.ARCANOS_VALIDATION_WINDOWS_PYTHON = windowsPython;
    }
    let retainScratch = false;
    try {
      const invocation = gate.runner === 'node' ? [process.execPath, gate.args]
        : gate.runner === 'npm' ? npmInvocation(gate.args, environment)
          : [gate.runner === 'python' ? windowsPython ?? 'python' : gate.runner, gate.args];
      const { observation, ...result } = await run(...invocation, { cwd, env, signal,
        captureJson: gate.evidence === 'backend-evaluation' });
      retainScratch = result.code === PROCESS_TREE_STOP_FAILED;
      if (gate.evidence === 'backend-evaluation' && !result.cancelled) {
        const acceptance = observation?.acceptance;
        requireUniversal(observation?.revision === commitSha && observation.evidenceMode === 'provider-free'
          && ['passed', 'failed', 'incomplete'].includes(acceptance),
          'LIVE_VALIDATION_EVALUATION_EVIDENCE_INVALID');
        if (result.status === 'PASS' && (acceptance === 'failed' || observation.runner?.status !== 'completed'
          || observation.runner.selectedTests < 1 || observation.runner.observedTests !== observation.runner.selectedTests
          || observation.runner.failedTests !== 0)) result.status = 'BLOCKED';
        result.evaluation = { acceptance, scope: 'SYNTHETIC_BACKEND_EVALUATION',
          selectedTests: Number.isSafeInteger(observation.runner?.selectedTests) ? observation.runner.selectedTests : null,
          observedTests: Number.isSafeInteger(observation.runner?.observedTests) ? observation.runner.observedTests : null,
          failedTests: Number.isSafeInteger(observation.runner?.failedTests) ? observation.runner.failedTests : null };
      }
      results.push({ id: gate.id, ...result });
    } catch (error) {
      results.push({ id: gate.id, status: 'BLOCKED', code: errorCode(error) });
    } finally {
      try {
        requireUniversal(!retainScratch, 'LIVE_VALIDATION_OFFLINE_GATE_CLEANUP_FAILED');
        removeOfflineScratch(scratch, scratchRoot);
      } catch {
        results.push({ id: gate.id + '-cleanup', status: 'BLOCKED', code: 'LIVE_VALIDATION_OFFLINE_GATE_CLEANUP_FAILED' });
      }
    }
  }
  return results;
}

function executionTarget(base, job) {
  const policy = UNIVERSAL_PROFILES[job.profile];
  if (policy?.models) return { profile: job.profile, models: policy.models, limits: job.limits };
  if (!base) return undefined;
  if ([job.profile, base.profile].some(name => name === LIVE_VALIDATION_SEMANTIC_PROFILE || name === COORDINATED_PROFILE)) {
    requireUniversal(base.profile === job.profile, 'LIVE_VALIDATION_SEMANTIC_TARGET_REQUIRED');
    return base;
  }
  const { profile: _profile, captureCoreFailures: _capture, ...coordinates } = base;
  return validateLiveValidationTarget({ ...coordinates, limits: job.limits });
}

function assertCandidateHasNoLocalSettings(candidate) {
  const configNames = ['.env', '.env.local', '.env.test', '.env.test.local', '.env.development',
    '.env.development.local', '.env.production', '.env.production.local', '.envrc'];
  requireUniversal(['', 'daemon-python', 'workers', 'arcanos-ai-runtime'].every(directory =>
    configNames.every(name => !existsSync(path.join(candidate, directory, name)))), 'LIVE_VALIDATION_CANDIDATE_LOCAL_SETTINGS_FORBIDDEN');
}

function readLocalArtifact(candidate, commitSha) {
  const build = readProductionBuildIdentity({ rootPath: candidate, env: { RAILWAY_GIT_COMMIT_SHA: commitSha } });
  // Filtered files can leave the production Git proof unset. The validation
  // manifest independently verifies the exact checkout and Git tree.
  requireUniversal(build.status !== 'mismatch' && build.buildConfiguredGitSha === commitSha
    && build.artifactStatus === 'matches_build_receipt', 'LIVE_VALIDATION_LOCAL_BUILD_MISMATCH');
  return { ...createValidationBuildManifest(candidate, commitSha, 'runtime'), workspaceArtifactSha256: build.artifactDigest };
}

async function prepareCandidate({ pr, directory, environment, signal, documentationOnly, run = runProcess }) {
  const candidate = path.join(directory, 'candidate');
  const env = universalOfflineEnvironment(environment, { commitSha: pr.commitSha });
  Object.assign(env, { GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: process.platform === 'win32' ? 'NUL' : '/dev/null',
    GIT_TERMINAL_PROMPT: '0' });
  const git = [
    ['clone', '--no-checkout', '--depth=1', '--single-branch', '--no-tags', 'https://github.com/pbjustin/Arcanos.git', candidate],
    ['-C', candidate, 'fetch', '--depth=1', '--no-tags', 'origin', pr.commitSha],
    ['-C', candidate, '-c', 'core.autocrlf=false', 'checkout', '--no-overwrite-ignore', '--detach', pr.commitSha],
  ];
  for (const args of git) {
    const result = await run('git', args, { cwd: directory, env, signal });
    requireUniversal(result.status === 'PASS', 'LIVE_VALIDATION_CANDIDATE_PREPARATION_FAILED');
  }
  assertCandidateHasNoLocalSettings(candidate);
  const evidence = [];
  if (!documentationOnly) {
    const scratchRoot = realpathSync(tmpdir());
    const scratch = mkdtempSync(path.join(scratchRoot, 'arcanos-candidate-npm-'));
    const npmEnv = { ...env, ...offlineScratchEnvironment(scratch), RAILWAY_GIT_COMMIT_SHA: pr.commitSha,
      npm_config_userconfig: path.join(scratch, 'user.npmrc'), npm_config_globalconfig: path.join(scratch, 'global.npmrc') };
    let retainScratch = false;
    try {
      for (const [id, args] of [['candidate-install', ['ci', '--include=dev', '--no-audit', '--no-fund']],
        ['candidate-build', ['run', 'build']]]) {
        const result = await run(...npmInvocation(args, environment), { cwd: candidate, env: npmEnv, signal });
        evidence.push({ id, ...result });
        retainScratch = result.code === PROCESS_TREE_STOP_FAILED;
        requireUniversal(!retainScratch, PROCESS_TREE_STOP_FAILED);
        requireUniversal(result.status === 'PASS', 'LIVE_VALIDATION_CANDIDATE_PREPARATION_FAILED');
      }
    } finally {
      if (!retainScratch) removeOfflineScratch(scratch, scratchRoot);
    }
  }
  return { candidate, evidence };
}

const DEFAULT_CLAIM_DIRECTORY = path.join(homedir(), '.arcanos-live-validation-claims');
function assertClaimDirectory(directory) {
  const stat = lstatSync(directory);
  requireUniversal(stat.isDirectory() && !stat.isSymbolicLink()
    && (process.platform === 'win32' || (stat.mode & 0o077) === 0 && stat.uid === process.getuid()),
  'LIVE_VALIDATION_CLAIM_DIRECTORY_UNSAFE');
}

function ensureClaimDirectory(directory) {
  try { mkdirSync(directory, { mode: 0o700 }); } catch (error) { if (error.code !== 'EEXIST') throw error; }
  assertClaimDirectory(directory);
}

function claimPaidPlan(planSha256, directory = DEFAULT_CLAIM_DIRECTORY) {
  ensureClaimDirectory(directory);
  // The digest in the marker name is sufficient, so exclusive creation needs no payload write.
  try { writeFileSync(path.join(directory, planSha256 + '.claim'), '', { flag: 'wx', mode: 0o600 }); }
  catch (error) {
    requireUniversal(error.code !== 'EEXIST', 'LIVE_VALIDATION_RUN_REPLAY_FORBIDDEN');
    throw error;
  }
}

function versionSupplement(raw, expectedHash, pr, controllerRevision, job, predecessor) {
  const priorReportSha256 = createHash('sha256').update(raw).digest('hex');
  const invalid = 'LIVE_VALIDATION_VERSION_SUPPLEMENT_INVALID';
  requireUniversal(priorReportSha256 === expectedHash, invalid);
  const prior = JSON.parse(raw);
  const original = prior.executions.find(entry => entry.profile === LIVE_VALIDATION_SEMANTIC_PROFILE);
  const receipt = original?.receipt;
  requireUniversal(prior.prNumber === pr.prNumber && prior.baseSha === pr.baseSha && prior.commitSha !== pr.commitSha
    && controllerRevision === pr.commitSha && job.gamingCase === VERSION_CASE
    && original?.gamingCase === VERSION_CASE && original.profileHash === job.profileHash && original.targetHash === job.targetHash
    && validationHash(original.tokenLimits) === validationHash(job.tokenLimits)
    && receipt?.scope === 'LOCAL_LIVE_OPENAI' && receipt.checks[8]?.check === 9 && receipt.cases[0]?.caseId === VERSION_CASE
    && receipt.cleanup.status === 'PASS' && HASH.test(prior.planSha256), invalid);
  const { observedSpendMicroUsd: observed, reservedSpendMicroUsd: reserved } = receipt.actualUsage;
  const proof = { priorReportSha256, priorPlanSha256: prior.planSha256, observed, reserved };
  if (predecessor) {
    requireUniversal(prior.planSha256 !== predecessor.priorPlanSha256 && original.supplement
      && validationHash(original.supplement) === validationHash(predecessor), invalid);
    if (predecessor.afterCitationBinding) {
      const stages = receipt.cases[0].observation?.stages;
      const usage = receipt.actualUsage;
      const lookup = usage.modelValidation?.[0];
      const usedPlan = Object.values(predecessor).some(item => item?.priorPlanSha256 === prior.planSha256);
      requireUniversal(!usedPlan && prior.controllerRevision === prior.commitSha
        && validationHash(prior.envelope) === validationHash(semanticEnvelope(VERSION_CASE))
        && original.status === 'PASS' && receipt.status === 'PASS' && receipt.checks[8].status === 'PASS'
        && receipt.cases[0].status === 'PASS' && receipt.cases[0].observation?.reason === 'ACCEPTED_EVIDENCE'
        && ['acquisition', 'selection', 'intake', 'reasoning', 'final', 'generation', 'response']
          .every(stage => stages?.[stage]?.status === 'passed')
        && usage.workflows === 1 && usage.requests === 4 && usage.metadataRequests === 1 && usage.providerCalls === 3
        && usage.generationCalls === 3 && usage.auditCalls === 0 && usage.modelValidation?.length === 1
        && lookup?.stage === 'metadata' && lookup.outcome === 'completed'
        && observed > 0 && observed <= reserved && reserved <= allocationLimit(VERSION_AFTER_EVIDENCE_INTEGRITY_SLOT), invalid);
      return { ...predecessor, afterEvidenceIntegrity: proof, prCeilingMicroUsd: VERSION_AFTER_OVERVIEW_PR_CEILING };
    }
    if (!predecessor.delivery) {
      requireUniversal(original.status === 'PASS' && receipt.status === 'PASS' && receipt.checks[8].status === 'PASS', invalid);
      return { ...predecessor, delivery: proof, prCeilingMicroUsd: VERSION_FINAL_PR_CEILING };
    }
  }
  requireUniversal(original.status === 'FAILED' && receipt.status === 'FAILED' && receipt.checks[8].status === 'FAIL'
    && receipt.cases[0].observation?.reason === 'GENERATION_UNAVAILABLE', invalid);
  if (!predecessor) return { ...proof, prCeilingMicroUsd: VERSION_SUPPLEMENT_PR_CEILING };
  const usage = receipt.actualUsage;
  const lookup = usage.modelValidation?.[0];
  if (predecessor.unauthorized) {
    const stages = receipt.cases[0].observation.stages;
    const afterCitation = predecessor.citation;
    const afterIntegrity = predecessor.integrity;
    const afterRefactor = predecessor.afterIntegrity;
    const afterCitationBinding = predecessor.afterRefactor;
    const generation = stages?.generation;
    requireUniversal(prior.planSha256 !== predecessor.unauthorized.priorPlanSha256
      && prior.planSha256 !== predecessor.delivery.priorPlanSha256
      && prior.planSha256 !== afterCitation?.priorPlanSha256
      && prior.planSha256 !== afterIntegrity?.priorPlanSha256
      && prior.planSha256 !== afterRefactor?.priorPlanSha256
      && prior.planSha256 !== afterCitationBinding?.priorPlanSha256
      && generation?.status === 'failed'
      && generation.failureKind === (afterCitationBinding || afterCitation && !afterRefactor ? 'integrity_rejected' : 'citation_rejected')
      && (!afterRefactor || afterCitationBinding || generation.integrityFailure === 'CITATION_NOT_FOUND')
      && ['intake', 'reasoning', 'final'].every(stage => stages[stage]?.status === 'passed')
      && usage.requests === 4 && usage.metadataRequests === 1 && usage.providerCalls === 3
      && usage.generationCalls === 3 && usage.auditCalls === 0 && usage.modelValidation?.length === 1
      && lookup?.stage === 'metadata' && lookup.outcome === 'completed'
      && observed > 0 && observed <= reserved
      && reserved <= allocationLimit(afterCitationBinding ? VERSION_AFTER_CITATION_BINDING_SLOT
        : afterRefactor ? VERSION_AFTER_REFACTOR_SLOT : afterIntegrity ? VERSION_AFTER_INTEGRITY_SLOT
        : afterCitation ? VERSION_AFTER_CITATION_SLOT : VERSION_AFTER_401_SLOT), invalid);
    if (afterCitationBinding) {
      const counts = generation.claimCounts;
      requireUniversal(stages.acquisition?.status === 'passed' && stages.selection?.status === 'passed'
        && generation.integrityFailure === 'UNSUPPORTED_CLAIM' && generation.citationResolution === 'RESOLVED_ASSOCIATION_WITHOUT_MARKER'
        && counts?.supported === 0 && counts.unsupported === 12 && counts.notAssessed === 12
        && counts.subjectBindingFailures === 12 && counts.citationBindingFailures === 0
        && counts.substantiveContentSurvived === false, invalid);
      return { ...predecessor, afterCitationBinding: proof, prCeilingMicroUsd: VERSION_AFTER_EVIDENCE_INTEGRITY_PR_CEILING };
    }
    if (afterRefactor) return { ...predecessor, afterRefactor: proof, prCeilingMicroUsd: VERSION_AFTER_CITATION_BINDING_PR_CEILING };
    if (afterIntegrity) return { ...predecessor, afterIntegrity: proof, prCeilingMicroUsd: VERSION_AFTER_REFACTOR_PR_CEILING };
    if (afterCitation) return { ...predecessor, integrity: proof, prCeilingMicroUsd: VERSION_AFTER_INTEGRITY_PR_CEILING };
    return { ...predecessor, citation: proof, prCeilingMicroUsd: VERSION_AFTER_CITATION_PR_CEILING };
  }
  requireUniversal(prior.planSha256 !== predecessor.delivery.priorPlanSha256 && observed === 0 && reserved === 0
    && usage.requests === 1 && usage.metadataRequests === 1 && usage.providerCalls === 0
    && usage.generationCalls === 0 && usage.auditCalls === 0 && usage.modelValidation?.length === 1
    && lookup?.stage === 'metadata' && lookup.outcome === 'failed' && lookup.code === 'LIVE_VALIDATION_METADATA_UNAUTHORIZED', invalid);
  return { ...predecessor, unauthorized: proof, prCeilingMicroUsd: VERSION_AFTER_401_PR_CEILING };
}

// Check the original ledger without creating or repairing anything, including
// during rehearsal. The same check runs under the PR lock before dispatch.
function checkGamingAllocation(directory, prNumber, gamingCase, supplement) {
  const prefix = path.join(directory, 'gaming-' + prNumber + '-');
  const marker = id => prefix + id + '.claim';
  if (gamingCase === COORDINATED_PROFILE || gamingCase === SWTOR_ALLOCATION) {
    // Both scopes share the PR lock. Each consumes its own permanent claim even on interruption.
    const ceiling = allocationLimit(gamingCase);
    requireUniversal(prNumber === 1631 && !supplement && !lstatSync(marker(gamingCase), { throwIfNoEntry: false })
      && !lstatSync(prefix + gamingCase + '.usage', { throwIfNoEntry: false }), 'LIVE_VALIDATION_RUN_REPLAY_FORBIDDEN');
    return { prefix, marker, slot: gamingCase, ids: [gamingCase], slots: [gamingCase], claimed: [gamingCase],
      committed: ceiling, ceiling };
  }
  const slot = supplement?.afterEvidenceIntegrity ? VERSION_AFTER_OVERVIEW_SLOT
    : supplement?.afterCitationBinding ? VERSION_AFTER_EVIDENCE_INTEGRITY_SLOT
    : supplement?.afterRefactor ? VERSION_AFTER_CITATION_BINDING_SLOT
    : supplement?.afterIntegrity ? VERSION_AFTER_REFACTOR_SLOT : supplement?.integrity ? VERSION_AFTER_INTEGRITY_SLOT
    : supplement?.citation ? VERSION_AFTER_CITATION_SLOT : supplement?.unauthorized ? VERSION_AFTER_401_SLOT
    : supplement?.delivery ? VERSION_FINAL_SLOT : supplement ? VERSION_CASE : gamingClaimSlot(gamingCase);
  const ids = slot ? [slot] : LIVE_VALIDATION_SEMANTIC_CASES;
  const present = file => Boolean(lstatSync(file, { throwIfNoEntry: false }));
  const verifyPrior = (id, { priorPlanSha256: planSha256, observed, reserved }) => {
    const original = prefix + id;
    const matches = (file, content) => {
      const stat = lstatSync(file, { throwIfNoEntry: false });
      return stat?.isFile() && stat.size === content.length && readFileSync(file, 'utf8') === content;
    };
    requireUniversal(matches(path.join(directory, planSha256 + '.claim'), '')
      && matches(original + '.claim', planSha256)
      && matches(original + '.usage', JSON.stringify({ planSha256, observed, reserved })),
    'LIVE_VALIDATION_VERSION_PREDECESSOR_UNVERIFIED');
  };
  if (supplement) {
    verifyPrior(gamingClaimSlot(VERSION_CASE), supplement);
    if (supplement.delivery) verifyPrior(VERSION_CASE, supplement.delivery);
    if (supplement.unauthorized) verifyPrior(VERSION_FINAL_SLOT, supplement.unauthorized);
    if (supplement.citation) verifyPrior(VERSION_AFTER_401_SLOT, supplement.citation);
    if (supplement.integrity) verifyPrior(VERSION_AFTER_CITATION_SLOT, supplement.integrity);
    if (supplement.afterIntegrity) verifyPrior(VERSION_AFTER_INTEGRITY_SLOT, supplement.afterIntegrity);
    if (supplement.afterRefactor) verifyPrior(VERSION_AFTER_REFACTOR_SLOT, supplement.afterRefactor);
    if (supplement.afterCitationBinding) verifyPrior(VERSION_AFTER_CITATION_BINDING_SLOT, supplement.afterCitationBinding);
    if (supplement.afterEvidenceIntegrity) verifyPrior(VERSION_AFTER_EVIDENCE_INTEGRITY_SLOT, supplement.afterEvidenceIntegrity);
    requireUniversal(!present(prefix + slot + '.usage'), 'LIVE_VALIDATION_RUN_REPLAY_FORBIDDEN');
  }
  requireUniversal(ids.every(id => !present(marker(id))), 'LIVE_VALIDATION_RUN_REPLAY_FORBIDDEN');
  // Each extra share increases the ceiling only alongside its own full
  // commitment. No ordinary case can use it, even after an interruption.
  const slots = [...LIVE_VALIDATION_SEMANTIC_CASES];
  let ceiling = LIVE_VALIDATION_SEMANTIC_LIMITS.maxSpendMicroUsd;
  if (prNumber === VERSION_SUPPLEMENT_PR) {
    let previous = gamingClaimSlot(VERSION_CASE);
    for (const id of VERSION_EXTRA_SLOTS) {
      if (id === slot || present(marker(id))) {
        requireUniversal(present(marker(previous)), 'LIVE_VALIDATION_VERSION_PREDECESSOR_UNVERIFIED');
        slots.push(id);
        ceiling += allocationLimit(id);
      }
      previous = id;
    }
  }
  const claimed = slots.filter(id => ids.includes(id) || present(marker(id)));
  const committed = claimed.reduce((n, id) => n + allocationLimit(id), 0);
  requireUniversal(committed <= ceiling, 'LIVE_VALIDATION_AGGREGATE_LIMIT_INVALID');
  return { prefix, marker, slot, ids, slots, claimed, committed, ceiling };
}

// Each reviewed slot is exclusive across revisions, prices, controllers
// and output directories. A full run occupies every slot. Never reconstruct
// remaining authority from a possibly missing or incomplete usage receipt.
async function runGamingClaimed(directory, prNumber, planSha256, gamingCase, run, supplement) {
  ensureClaimDirectory(directory);
  const lock = path.join(directory, 'gaming-' + prNumber + '-active');
  try { writeFileSync(lock, planSha256, { flag: 'wx', mode: 0o600, flush: true }); }
  catch (error) {
    requireUniversal(error.code !== 'EEXIST', 'LIVE_VALIDATION_CONCURRENCY_LIMIT');
    throw error;
  }
  let receipt;
  let accountingCode = 'LIVE_VALIDATION_GAMING_USAGE_WRITE_FAILED';
  const accountingFailures = [];
  try {
    const { prefix, marker, slot, ids, slots, claimed, committed, ceiling } =
      checkGamingAllocation(directory, prNumber, gamingCase, supplement);
    claimPaidPlan(planSha256, directory);
    for (const id of ids) writeFileSync(marker(id), planSha256, { flag: 'wx', mode: 0o600, flush: true });
    receipt = await run();
    const usage = receipt.actualUsage;
    const known = usage && !receipt.usageReadback && Number.isSafeInteger(usage.observedSpendMicroUsd)
      && Number.isSafeInteger(usage.reservedSpendMicroUsd) && usage.observedSpendMicroUsd >= 0
      && usage.observedSpendMicroUsd <= usage.reservedSpendMicroUsd
      && usage.reservedSpendMicroUsd <= (gamingCase ? allocationLimit(gamingCase) : LIVE_VALIDATION_SEMANTIC_LIMITS.maxSpendMicroUsd);
    // Diagnostics only. An interrupted dispatch consumes the entire slot
    // even if the process never got a usage readback.
    if (known) writeFileSync(prefix + (slot ?? 'suite') + '.usage', JSON.stringify({
      planSha256, observed: usage.observedSpendMicroUsd, reserved: usage.reservedSpendMicroUsd
    }), { flag: 'wx', mode: 0o600, flush: true });
    accountingCode = 'LIVE_VALIDATION_GAMING_USAGE_READBACK_FAILED';
    requireUniversal(slots.every(id => existsSync(marker(id)) === claimed.includes(id)), accountingCode);
    const aggregate = { claimed, committedMicroUsd: committed,
      remainingMicroUsd: ceiling - committed,
      observedMicroUsd: 0, reservedMicroUsd: 0, unknown: [] };
    for (const id of gamingCase ? claimed : ['suite']) {
      const file = prefix + id + '.usage';
      if (!existsSync(file)) { aggregate.unknown.push(id); continue; }
      const stat = lstatSync(file);
      requireUniversal(stat.isFile() && !stat.isSymbolicLink() && stat.size < 512, 'LIVE_VALIDATION_USAGE_LIMIT_FAILED');
      const item = JSON.parse(readFileSync(file, 'utf8'));
      requireUniversal(item.planSha256 === readFileSync(marker(id === 'suite' ? ids[0] : id), 'utf8')
        && Number.isSafeInteger(item.observed) && Number.isSafeInteger(item.reserved)
        && item.observed >= 0 && item.observed <= item.reserved
        && item.reserved <= (id === 'suite' ? LIVE_VALIDATION_SEMANTIC_LIMITS.maxSpendMicroUsd : allocationLimit(id)),
      'LIVE_VALIDATION_USAGE_LIMIT_FAILED');
      aggregate.observedMicroUsd += item.observed;
      aggregate.reservedMicroUsd += item.reserved;
    }
    receipt = { ...receipt, aggregate };
  } catch (error) {
    if (!receipt) throw error;
    accountingFailures.push(error.code === 'LIVE_VALIDATION_USAGE_LIMIT_FAILED' ? error.code : accountingCode);
  } finally {
    try { unlinkSync(lock); }
    catch {
      // A pre-dispatch failure already propagates. Never replace completed
      // provider evidence with a lock error or remove the permanent claims.
      if (receipt) accountingFailures.push('LIVE_VALIDATION_GAMING_LOCK_RELEASE_FAILED');
    }
  }
  return accountingFailures.length ? { ...receipt, accountingFailures } : receipt;
}

function reserveReport(directory) {
  const jsonFile = path.join(directory, 'universal-live-validation.json');
  const markdownFile = path.join(directory, 'universal-live-validation.md');
  let jsonFd;
  try {
    jsonFd = openSync(jsonFile, 'wx', 0o600);
    const markdownFd = openSync(markdownFile, 'wx', 0o600);
    return { jsonFile, markdownFile, jsonFd, markdownFd };
  } catch (error) {
    if (jsonFd !== undefined) {
      closeSync(jsonFd);
      unlinkSync(jsonFile);
    }
    requireUniversal(false, error.code === 'EEXIST' ? 'LIVE_VALIDATION_REPORT_DESTINATION_OCCUPIED'
      : 'LIVE_VALIDATION_REPORT_DESTINATION_UNAVAILABLE');
  }
}

function publishReport(report, { jsonFile, markdownFile, jsonFd, markdownFd }, write = writeFileSync) {
  const markdown = ['# ARCANOS live validation', '', report.source
    ? `No PR was involved. Commit \`${report.commitSha}\`, selected with \`--source ${report.source}\`.`
    : `PR #${report.prNumber} at \`${report.commitSha}\`.`, '',
    `Target **${report.target}**. Recommendation **${report.mergeRecommendation}**.`, '',
    report.planSha256 ? `Plan SHA-256 \`${report.planSha256}\`.` : 'Approval digest withheld.', '',
    `Aggregate ceiling ${report.envelope.maxSpendMicroUsd} microUSD, ${report.envelope.maxRequests} provider requests, ${report.envelope.maxWorkflows} workflows.`, '',
    '## Offline checks', '', ...report.offline.map(result => `- ${result.id} **${result.status}**`), '',
    '## Profile results', '', ...report.executions.flatMap(job => {
      const receipt = job.receipt;
      const usage = receipt?.actualUsage;
      const metadataFailures = usage?.modelValidation?.filter(({ outcome, code }) =>
        outcome === 'failed' && LIVE_VALIDATION_METADATA_DIAGNOSTIC_CODES.includes(code)) ?? [];
      const cases = receipt?.cases ?? receipt?.observedCases ?? [];
      const models = job.modelIds?.length ? job.modelIds.join(', ') : undefined;
      return [
        `- ${job.domain} / ${job.profile} / ${job.target} **${job.status}**${job.code || job.reason ? ' (' + (job.code ?? job.reason) + ')' : ''}`,
        ...(models ? [`  - Models ${models}.`] : []),
        ...(receipt?.accountingFailures ? ['  - Run receipt **' + receipt.status + '** (' + receipt.code
          + '). Accounting failures ' + receipt.accountingFailures.join(', ') + '.'] : []),
        ...(job.gamingCase ? ['  - Reviewed case ' + job.gamingCase + ', ceiling ' + job.caseLimits.maxSpendMicroUsd + ' microUSD.'] : []),
        ...(job.supplement ? [(job.supplement.afterEvidenceIntegrity
          ? '  - One-time Expert Venture check 9. Guide completeness requires a separate private verdict. Prior plan ' + job.supplement.afterEvidenceIntegrity.priorPlanSha256
          : job.supplement.afterCitationBinding
          ? '  - One-time Expert Venture verification of evidence-bound delivery. Prior plan ' + job.supplement.afterCitationBinding.priorPlanSha256
          : job.supplement.afterRefactor
          ? '  - One-time Expert Venture verification of authoritative citation binding. Prior plan ' + job.supplement.afterRefactor.priorPlanSha256
          : job.supplement.afterIntegrity
          ? '  - One-time Expert Venture verification after the evidence-first refactor. Prior plan ' + job.supplement.afterIntegrity.priorPlanSha256
          : job.supplement.integrity
          ? '  - One-time subject verification after integrity rejection on plan ' + job.supplement.integrity.priorPlanSha256
          : job.supplement.citation
          ? '  - One-time subject verification after citation rejection on plan ' + job.supplement.citation.priorPlanSha256
          : job.supplement.unauthorized
          ? '  - One-time subject verification after metadata 401 on plan ' + job.supplement.unauthorized.priorPlanSha256
          : job.supplement.delivery
          ? '  - One-time subject verification after delivered plan ' + job.supplement.delivery.priorPlanSha256
          : '  - One-time supplement for failed plan ' + job.supplement.priorPlanSha256)
          + '. Cumulative PR ceiling ' + job.supplement.prCeilingMicroUsd + ' microUSD.'] : []),
        ...(receipt?.aggregate ? ['  - Aggregate committed ' + receipt.aggregate.committedMicroUsd + ' microUSD, '
          + receipt.aggregate.remainingMicroUsd + ' microUSD unclaimed. Known observed usage '
          + receipt.aggregate.observedMicroUsd + ' microUSD. Unknown receipts ' + receipt.aggregate.unknown.length + '.'] : []),
        ...(receipt?.scope ? [`  - Evidence scope ${receipt.scope}.`] : []),
        ...(Number.isFinite(receipt?.elapsedMs) ? [`  - Elapsed ${receipt.elapsedMs} ms.`] : []),
        ...(usage ? [`  - Usage ${usage.requests ?? 'unavailable'} requests, ${usage.observedSpendMicroUsd ?? 'unavailable'} microUSD estimated.`] : []),
        ...(job.semanticChecks ?? []).map((name, index) => {
          const number = job.gamingCase === VERSION_CASE ? 9 : index + 1;
          return `  - ${number}. ${name} **${receipt?.checks?.[number - 1]?.status ?? 'NOT_RUN'}**`;
        }),
        ...metadataFailures.map(({ code }) => `  - Model metadata lookup failed (${code}).`),
        ...(receipt?.driverFailureCode ? [`  - Native daemon driver failed (${receipt.driverFailureCode}).`] : []),
        ...(receipt?.daemonCaseRevisionFailureCode ? [`  - Daemon case revision check failed (${receipt.daemonCaseRevisionFailureCode}).`] : []),
        ...cases.map(item => {
          const outcome = item.observation?.outcome;
          const criteria = item.observation?.criteriaChecks;
          const raw = item.observation?.rawCriteriaChecks;
          const stoppedStages = item.providerStages?.filter(stage => stage.outcome).map(({ stage, outcome, code }) =>
            stage + ' ' + outcome + (code ? ' (' + code + ')' : '')) ?? [];
          const checks = value => Object.values(value).filter(Boolean).length + '/' + Object.keys(value).length;
          return `  - ${item.caseId} **${item.status}**${outcome ? ', ' + outcome : ''}`
            + (item.failureCode ? ', ' + item.failureCode : '')
            + (raw ? ', raw criteria ' + checks(raw) : '') + (criteria ? ', approved criteria ' + checks(criteria) : '')
            + (item.observation?.clear?.overall != null ? ', CLEAR ' + item.observation.clear.overall : '')
            + (stoppedStages.length ? ', provider stages ' + stoppedStages.join(', ') : '') + '.';
        }),
        ...(receipt?.cleanup ? [`  - Cleanup **${receipt.cleanup.status}**${receipt.cleanup.bindings ? ', bindings ' + receipt.cleanup.bindings : ''}.`] : []),
      ];
    }), '',
    '## Remaining acceptance', '', ...report.remaining.map(item => `- ${item}`), ''].join('\n');
  const failedFiles = [];
  for (const [file, fd, content] of [[jsonFile, jsonFd, JSON.stringify(report, null, 2) + '\n'],
    [markdownFile, markdownFd, markdown]]) {
    try {
      try { write(fd, content); } finally { closeSync(fd); }
    } catch {
      failedFiles.push(file);
    }
  }
  if (failedFiles.length > 0) {
    throw Object.assign(new Error('LIVE_VALIDATION_REPORT_WRITE_FAILED'), {
      code: 'LIVE_VALIDATION_REPORT_WRITE_FAILED', jsonFile, markdownFile, failedFiles,
      ...(failedFiles.includes(jsonFile) ? { recoveryReport: report } : {}),
    });
  }
  return { jsonFile, markdownFile };
}

export async function runUniversalLiveValidation(argv, dependencies = {}) {
  requireFreeSource(argv); // Before a hosted profile can be selected.
  // Only a registered hosted profile leaves this path. The parser below still blocks every other Railway request.
  const hostedProfile = selectHostedProfile(argv);
  if (hostedProfile) {
    const { runHostedLiveValidation } = await import('./live-validation-hosted-cli.mjs');
    return runHostedLiveValidation(argv, hostedProfile, { assertCandidateHasNoLocalSettings, claimPaidPlan, evidenceDirectory,
      inspectUniversalPr, prepareCandidate, publicGitHub, ...dependencies });
  }
  // Named first, so that a misspelled profile or an option of the hosted path does not hide what is refused here.
  requireUniversal(!['railway', 'both'].includes(argv[argv.indexOf('--target') + 1]), 'LIVE_VALIDATION_RAILWAY_DEFERRED');
  const args = parseUniversalLiveArguments(argv);
  const root = dependencies.repositoryRoot ?? ROOT;
  const environment = dependencies.environment ?? process.env;
  requireUniversal(environment.GITHUB_ACTIONS !== 'true' || !(args.offlineOnly || args.authorization),
    'LIVE_VALIDATION_HOSTED_INVOCATION_INVALID');
  const github = dependencies.github ?? (environment.GITHUB_TOKEN
    ? createLiveValidationGitHubApi({ token: environment.GITHUB_TOKEN }) : publicGitHub());
  const pr = await (args.source ? inspectUniversalSource : inspectUniversalPr)(github, args, { signal: dependencies.signal });
  let currentHead = 'UNVERIFIED';
  const assertCurrentHead = async (requestSignal = dependencies.signal) => {
    // A commit from --source stays fixed for the whole run, also when main moves on.
    if (args.source) return requireUniversal(!requestSignal?.aborted, 'LIVE_VALIDATION_CANCELLED');
    currentHead = 'UNVERIFIED';
    const signal = dependencies.signal && requestSignal !== dependencies.signal
      ? AbortSignal.any([dependencies.signal, requestSignal]) : requestSignal;
    try {
      const observed = await inspectUniversalPr(github, pr, { includeFiles: false, signal });
      requireUniversal(pr.baseSha === observed.baseSha, 'LIVE_VALIDATION_PR_BASE_MOVED');
      currentHead = 'CURRENT';
    } catch (error) {
      if (['LIVE_VALIDATION_PR_HEAD_GATE_FAILED', 'LIVE_VALIDATION_PR_BASE_MOVED'].includes(error?.code)) currentHead = 'MOVED';
      throw error;
    }
  };
  let candidate = args.candidateDirectory;
  const gitState = dependencies.readGitState ?? readTrustedRunnerGitState;
  let controllerRevision = null;
  try { controllerRevision = gitState(root).head; } catch { /* A dirty controller can only plan provider-free. */ }
  if (candidate) {
    requireUniversal(gitState(candidate).head === pr.commitSha, 'LIVE_VALIDATION_CANDIDATE_SHA_MISMATCH');
    assertCandidateHasNoLocalSettings(candidate);
  }
  const directory = (dependencies.evidenceDirectory ?? evidenceDirectory)(args.evidenceDirectory, root, candidate);
  const select = () => selectUniversalValidation({ ...args, ...pr, checkout: candidate, platform: dependencies.platform ?? process.platform,
    ...(args.windowsPython && environment.WSL_INTEROP ? { nativeWindows: true } : {}) });
  const preparation = [];
  let preparationCode;
  if (!candidate && args.offlineOnly) {
    try {
      const prepared = await (dependencies.prepareCandidate ?? prepareCandidate)({ pr, directory, environment, signal: dependencies.signal,
        documentationOnly: select().documentationOnly, run: dependencies.runProcess });
      candidate = prepared.candidate;
      requireUniversal(gitState(candidate).head === pr.commitSha, 'LIVE_VALIDATION_CANDIDATE_SHA_MISMATCH');
      preparation.push(...prepared.evidence);
    } catch (error) {
      preparationCode = errorCode(error);
      preparation.push({ id: 'candidate-preparation', status: 'FAILED', code: preparationCode });
      candidate = undefined;
    }
  }
  const selection = select();
  const readLocalFile = process.platform === 'win32'
    ? (file, checkout) => {
      const stat = lstatSync(file);
      requireUniversal(stat.isFile() && !stat.isSymbolicLink() && stat.size > 0 && stat.size <= 2 * 1024 * 1024
        && relativeIsOutside(realpathSync(checkout), realpathSync(file)), 'LIVE_VALIDATION_OPERATOR_FILE_UNSAFE');
      return readFileSync(file, 'utf8');
    } : readTrustedOperatorFile;
  const readConfiguration = dependencies.readOperatorFile ?? readLocalFile;
  const semantic = args.profiles.includes(LIVE_VALIDATION_SEMANTIC_PROFILE);
  const coordinated = args.profiles.includes(COORDINATED_PROFILE);
  const swtorOnly = coordinated && args.gamingCase === COORDINATED_SWTOR_CASE;
  const coordinatedClaim = swtorOnly ? SWTOR_ALLOCATION : COORDINATED_PROFILE;
  const hostKey = args.gamingHostKey ? readConfiguration(args.gamingHostKey, root) : undefined;
  const hostKeyDigest = hostKey === undefined ? null : gamingHostKeyDigest(hostKey);
  const baseTarget = args.targetFile ? validateLiveValidationTarget(JSON.parse(readConfiguration(args.targetFile, root)), { local: semantic || coordinated }) : undefined;
  requireUniversal(args.captureGamingFailures === baseTarget?.captureGamingFailures,
    'LIVE_VALIDATION_GAMING_FAILURE_CAPTURE_NOT_AUTHORIZED');
  const offlineRequested = args.offlineOnly || !!args.authorization;
  const createManifest = dependencies.createManifest ?? readLocalArtifact;
  const offline = offlineRequested
    ? await runOfflineGates({ gates: selection.offlineGates, candidate, root, commitSha: pr.commitSha, environment,
      windowsPython: args.windowsPython,
      signal: dependencies.signal, run: dependencies.runProcess })
    : selection.offlineGates.map(gate => ({ id: gate.id, status: 'NOT_RUN', code: 'LIVE_VALIDATION_PLAN_ONLY',
      requirements: gate.prerequisites }));
  offline.unshift(...preparation);
  const verifiesLocal = candidate && selection.executions.some(job => job.status === 'PLANNED');
  let localArtifact;
  let artifactCode;
  if (verifiesLocal && (dependencies.createManifest || existsSync(path.join(candidate, 'dist')))) {
    try { localArtifact = createManifest(candidate, pr.commitSha); }
    catch (error) { artifactCode = errorCode(error); }
  }
  const planned = selection.executions.map(job => {
    if (job.status !== 'PLANNED') return job;
    const target = executionTarget(baseTarget, job);
    const profileHash = validationHash(scopedLiveValidationSuite(readLiveValidationProfiles(root, job.profile), args.gamingCase));
    return { ...job, requirements: [...job.requirements, 'clean-candidate-build', 'dedicated-key-stdin'],
      ...(job.profile === COORDINATED_PROFILE ? {
        caseIds: swtorOnly ? [COORDINATED_SWTOR_CASE] : COORDINATED_CASES, caseLimits: COORDINATED_SLOT,
        generationStages: COORDINATED_STAGES.map(stage => ({ ...stage, model: coordinatedStageModels(target.models)[stage.stage] })),
        processKind: 'web', metadataPerWorkflow: 1, retries: 0, concurrency: 1,
        transport: 'signed-loopback-gaming-mcp', signer: 'ephemeral-RS256', storage: 'transient_only',
        tokenLimits: semanticGamingTokenLimits(target.models, COORDINATED_CASES[0]) } : {}),
      ...(job.profile === LIVE_VALIDATION_SEMANTIC_PROFILE ? {
        // A later observer cannot convert a local plan into a hosted delivery receipt.
        ...(args.gamingCase === VERSION_CASE
          ? { limits: semanticEnvelope(args.gamingCase), semanticChecks: ['Version applicability and visible currentness warning'] }
          : { semanticChecks: hostKeyDigest ? SEMANTIC_CHECKS : SEMANTIC_CHECKS.slice(0, 7) }),
        ...(args.gamingCase ? { gamingCase: args.gamingCase, caseLimits: semanticGamingCaseLimits(args.gamingCase) } : {}),
        ...(args.captureGamingFailures ? { captureGamingFailures: true, confirmEncryptedCleanup: true } : {}),
        hostKeyDigest, tokenLimits: target ? semanticGamingTokenLimits(target.models, args.gamingCase) : null
      } : {}),
      profileHash, artifactSha256: localArtifact ? validationHash(localArtifact) : null,
      targetHash: target ? validationHash(target) : null, modelIds: target ? target.models.map(model => model.id) : [] };
  });
  const envelope = aggregateLiveLimits(planned);
  if (coordinated) requireUniversal(controllerRevision === pr.commitSha && gitState(root).clean && gitState(candidate).clean
    && localArtifact && validationHash(envelope) === validationHash(coordinatedLimits(args.gamingCase))
    && planned.filter(job => job.status === 'PLANNED').length === 1, 'LIVE_VALIDATION_COORDINATED_INVALID');
  if (semantic) requireUniversal(validationHash(envelope) === validationHash(semanticEnvelope(args.gamingCase))
    && planned.filter(job => job.status === 'PLANNED').length === 1, 'LIVE_VALIDATION_AGGREGATE_LIMIT_INVALID');
  const semanticJob = planned.find(job => job.profile === LIVE_VALIDATION_SEMANTIC_PROFILE && job.status === 'PLANNED');
  if (args.versionSupplement && !preparationCode) {
    requireUniversal(semanticJob?.artifactSha256, artifactCode ?? 'LIVE_VALIDATION_LOCAL_BUILD_MISMATCH');
    semanticJob.supplement = versionSupplement(readConfiguration(args.versionSupplement, root),
      dependencies.versionFailureSha256 ?? VERSION_FAILURE_SHA256, pr, controllerRevision, semanticJob);
    if (args.versionFinal) semanticJob.supplement = versionSupplement(readConfiguration(args.versionFinal, root),
      dependencies.versionDeliverySha256 ?? VERSION_DELIVERY_SHA256, pr, controllerRevision, semanticJob, semanticJob.supplement);
    if (args.versionAfter401) semanticJob.supplement = versionSupplement(readConfiguration(args.versionAfter401, root),
      dependencies.versionUnauthorizedSha256 ?? VERSION_UNAUTHORIZED_SHA256, pr, controllerRevision, semanticJob, semanticJob.supplement);
    if (args.versionAfterCitation) semanticJob.supplement = versionSupplement(readConfiguration(args.versionAfterCitation, root),
      dependencies.versionCitationSha256 ?? VERSION_CITATION_SHA256, pr, controllerRevision, semanticJob, semanticJob.supplement);
    if (args.versionAfterIntegrity) semanticJob.supplement = versionSupplement(readConfiguration(args.versionAfterIntegrity, root),
      dependencies.versionIntegritySha256 ?? VERSION_INTEGRITY_SHA256, pr, controllerRevision, semanticJob, semanticJob.supplement);
    if (args.versionAfterRefactor) semanticJob.supplement = versionSupplement(readConfiguration(args.versionAfterRefactor, root),
      dependencies.versionAfterIntegritySha256 ?? VERSION_AFTER_INTEGRITY_SHA256, pr, controllerRevision, semanticJob, semanticJob.supplement);
    if (args.versionAfterCitationBinding) semanticJob.supplement = versionSupplement(readConfiguration(args.versionAfterCitationBinding, root),
      dependencies.versionAfterRefactorSha256 ?? VERSION_AFTER_REFACTOR_SHA256, pr, controllerRevision, semanticJob, semanticJob.supplement);
    if (args.versionAfterEvidenceIntegrity) semanticJob.supplement = versionSupplement(readConfiguration(args.versionAfterEvidenceIntegrity, root),
      dependencies.versionAfterEvidenceIntegritySha256 ?? VERSION_AFTER_CITATION_BINDING_SHA256, pr, controllerRevision, semanticJob, semanticJob.supplement);
    if (args.versionAfterOverview) semanticJob.supplement = versionSupplement(readConfiguration(args.versionAfterOverview, root),
      dependencies.versionAfterOverviewSha256 ?? VERSION_AFTER_EVIDENCE_INTEGRITY_SHA256, pr, controllerRevision, semanticJob, semanticJob.supplement);
  }
  const planSha256 = validationHash({ prNumber: pr.prNumber, commitSha: pr.commitSha, baseSha: pr.baseSha,
    controllerRevision, target: args.target, domains: selection.domains, executions: planned, envelope });
  const claimRoot = dependencies.claimDirectory ?? DEFAULT_CLAIM_DIRECTORY;
  const semanticReceipt = path.join(claimRoot, planSha256 + '.gaming-result');
  const results = planned.map(job => job.status === 'PLANNED'
    ? { ...job, status: 'NOT_RUN', code: artifactCode || 'LIVE_VALIDATION_PAID_NOT_AUTHORIZED' } : { ...job });
  // Reconcile a separately captured hosted turn without starting another
  // runtime, acquiring sources, reading a credential or claiming the plan.
  if (args.gamingDelivery) {
    requireUniversal(localArtifact && baseTarget && controllerRevision && gitState(root).clean,
      'LIVE_VALIDATION_PAID_PREREQUISITE_REQUIRED');
    const report = JSON.parse(readConfiguration(args.gamingRunReport, root));
    // Bind check eight to the successful one-shot run on this controller.
    // Even a valid observer signature cannot invent the backend receipt.
    requireUniversal(existsSync(semanticReceipt) && existsSync(path.join(claimRoot, planSha256 + '.claim'))
      && readLocalFile(semanticReceipt, root) === validationHash(report),
    'LIVE_VALIDATION_GAMING_RUN_UNVERIFIED');
    const delivery = verifyGamingDelivery({ publicKey: hostKey, signed: JSON.parse(readConfiguration(args.gamingDelivery, root)),
      report, suite: readLiveValidationProfiles(root, LIVE_VALIDATION_SEMANTIC_PROFILE), planSha256, commitSha: pr.commitSha });
    await assertCurrentHead();
    const reconciled = { ...report, code: 'LIVE_VALIDATION_DELIVERY_VERIFIED',
      executions: report.executions.map(job => job.profile !== LIVE_VALIDATION_SEMANTIC_PROFILE ? job
        : { ...job, receipt: { ...job.receipt, checks: [...job.receipt.checks.slice(0, 7), delivery] } }),
      remaining: report.remaining.filter(item => !item.startsWith('Check 8 ') && !item.startsWith('Installed-plugin ')
        && !item.startsWith('Durable-worker execution and MCP delivery')).concat('Durable-worker execution remains unverified.'),
      mergeRecommendation: 'READY_FOR_REQUIRED_REVIEW' };
    return { report: reconciled, ...publishReport(reconciled, reserveReport(directory), dependencies.writeReportFile) };
  }
  const rehearsalSupported = !args.rehearse || planned.some(job => job.status === 'PLANNED');
  let code = 'LIVE_VALIDATION_PLAN_READY';
  let credential;
  let rehearsed = false;
  let allocationConsumed = false;
  // Keep both exclusive handles so a concurrent run cannot take either report path.
  const reportFiles = reserveReport(directory);
  try {
    await assertCurrentHead();
    requireUniversal(!preparationCode, preparationCode);
    if (semanticJob?.supplement) {
      assertClaimDirectory(claimRoot);
      requireUniversal(!existsSync(path.join(claimRoot, 'gaming-' + pr.prNumber + '-active')), 'LIVE_VALIDATION_CONCURRENCY_LIMIT');
      checkGamingAllocation(claimRoot, pr.prNumber, args.gamingCase, semanticJob.supplement);
    }
    if (offlineRequested) code = offline.length > 0 && offline.some(gate => gate.status === 'PASS')
      ? 'LIVE_VALIDATION_OFFLINE_COMPLETE' : 'LIVE_VALIDATION_OFFLINE_GATE_FAILED';
    if (coordinated) {
      requireUniversal(offline.some(gate => gate.status === 'PASS') && offline.every(gate => gate.status === 'PASS'
        || gate.status === 'NOT_RUN' && gate.optional), 'LIVE_VALIDATION_OFFLINE_GATE_FAILED');
      // A permanent claim prevents another authorization. Permit diagnostics
      // only under the explicit offline flags, without issuing a spend digest.
      try { checkGamingAllocation(claimRoot, pr.prNumber, coordinatedClaim); }
      catch (error) {
        if (error?.code !== 'LIVE_VALIDATION_RUN_REPLAY_FORBIDDEN' || !args.offlineOnly || !args.rehearse || args.authorization) throw error;
        allocationConsumed = true;
      }
      requireUniversal(!existsSync(path.join(claimRoot, 'gaming-' + pr.prNumber + '-active')), 'LIVE_VALIDATION_CONCURRENCY_LIMIT');
    }
    if (args.rehearse || coordinated) {
      requireUniversal(rehearsalSupported, 'LIVE_VALIDATION_REHEARSAL_LOCAL_JOB_REQUIRED');
      for (const [index, job] of planned.entries()) {
        if (job.status !== 'PLANNED') continue;
        const target = executionTarget(baseTarget, job);
        requireUniversal(target && localArtifact, 'LIVE_VALIDATION_REHEARSAL_PREREQUISITE_REQUIRED');
        const jobDirectory = path.join(directory, job.target + '-' + job.profile + (coordinated ? '-rehearsal' : ''));
        mkdirSync(jobDirectory, { mode: 0o700 });
        const local = dependencies.runLocal ?? (await import('./live-validation-local.mjs')).runLocalLiveValidation;
        const receipt = await local({ repositoryRoot: candidate, controllerRoot: root, commitSha: pr.commitSha,
          prNumber: pr.prNumber, target, profile: job.profile, gamingCase: job.gamingCase, artifact: localArtifact, profileHash: job.profileHash,
          ...(job.captureGamingFailures ? { captureGamingFailures: true, confirmEncryptedCleanup: job.confirmEncryptedCleanup } : {}),
          evidenceDirectory: jobDirectory, windowsPython: args.windowsPython, rehearse: true, signal: dependencies.signal });
        results[index] = { ...results[index], status: receipt.status === 'PASS' ? 'REHEARSED' : receipt.status, code: receipt.code, receipt };
        if (coordinated) {
          requireUniversal(receipt.status === 'PASS' && receipt.cleanup?.status === 'PASS'
            && receipt.scope === 'LOCAL_PROVIDER_FREE_REHEARSAL' && receipt.unauthenticatedAdmissionDenied === true
            && receipt.profileHash === job.profileHash && receipt.gamingCase === job.gamingCase
            && (!swtorOnly || validationHash(receipt.caseLimits ?? null) === validationHash(job.limits))
            && receipt.cases?.length === job.caseIds.length
            && receipt.cases.every((item, i) => item.caseId === job.caseIds[i] && item.status === 'PASS')
            && coordinatedUsageComplete(receipt.syntheticUsage, job.limits)
            && !receipt.actualUsage && validationHash(createManifest(candidate, pr.commitSha)) === job.artifactSha256,
          'LIVE_VALIDATION_COORDINATED_REHEARSAL_FAILED');
          await assertCurrentHead();
          rehearsed = true;
        }
      }
    }
    if (args.authorization) {
      if (semantic) requireUniversal(baseTarget, 'LIVE_VALIDATION_SEMANTIC_TARGET_REQUIRED');
      requireUniversal(planned.some(job => job.status === 'PLANNED') && args.authorization === planSha256
        && args.maxSpendMicroUsd >= envelope.maxSpendMicroUsd && args.maxRequests >= envelope.maxRequests,
      'LIVE_VALIDATION_AGGREGATE_AUTHORIZATION_REQUIRED');
      requireUniversal(offline.some(gate => gate.status === 'PASS') && offline.every(gate => gate.status === 'PASS'
        || gate.status === 'NOT_RUN' && gate.optional), 'LIVE_VALIDATION_OFFLINE_GATE_FAILED');
      const trusted = gitState(root);
      requireUniversal(trusted.clean === true && trusted.head === controllerRevision && SHA.test(trusted.head ?? ''),
        'LIVE_VALIDATION_TRUSTED_CHECKOUT_INVALID');
      requireUniversal(candidate && localArtifact && args.localKeyStdin, 'LIVE_VALIDATION_LOCAL_CREDENTIAL_REQUIRED');
      const jobs = [];
      for (const [index, job] of planned.entries()) {
        if (job.status !== 'PLANNED') continue;
        const target = executionTarget(baseTarget, job);
        requireUniversal(target && job.artifactSha256, 'LIVE_VALIDATION_PAID_PREREQUISITE_REQUIRED');
        const jobDirectory = path.join(directory, job.target + '-' + job.profile);
        mkdirSync(jobDirectory, { mode: 0o700 });
        const windowsPython = isLiveValidationDaemonProfile(job.profile)
          ? resolveLiveValidationDaemonDriver({ root: realpathSync(candidate), python: args.windowsPython }).interpreter
          : args.windowsPython;
        const local = dependencies.runLocal ?? (await import('./live-validation-local.mjs')).runLocalLiveValidation;
        jobs.push({
          index,
          assertArtifact: () => requireUniversal(validationHash(createManifest(candidate, pr.commitSha)) === job.artifactSha256,
            'LIVE_VALIDATION_ARTIFACT_DIGEST_MISMATCH'),
          run: () => local({ repositoryRoot: candidate, controllerRoot: root, commitSha: pr.commitSha,
            prNumber: pr.prNumber, target, profile: job.profile, gamingCase: job.gamingCase, artifact: localArtifact, profileHash: job.profileHash,
            ...(job.captureGamingFailures ? { captureGamingFailures: true, confirmEncryptedCleanup: job.confirmEncryptedCleanup } : {}),
            evidenceDirectory: jobDirectory, windowsPython, paidAuthorized: true,
            signal: dependencies.signal, assertCurrentHead,
            readCredential: () => Buffer.isBuffer(credential) ? Buffer.from(credential) : credential }),
        });
      }
      credential = await (dependencies.readCredential ?? readLiveValidationCredential)({
        signal: dependencies.signal, maximumBytes: 512, allowTrailingNewline: true,
      });
      for (const [dispatchIndex, { index, assertArtifact, run }] of jobs.entries()) {
        await assertCurrentHead();
        try {
          assertArtifact();
        } catch (error) {
          const receipt = { status: 'BLOCKED', code: errorCode(error) };
          results[index] = { ...results[index], ...receipt, receipt };
          break;
        }
        if (!semantic && !coordinated && dispatchIndex === 0) (dependencies.claimPaidPlan ?? claimPaidPlan)(planSha256, dependencies.claimDirectory);
        let receipt;
        try {
          receipt = semantic || coordinated ? await runGamingClaimed(claimRoot, pr.prNumber, planSha256,
            coordinated ? coordinatedClaim : args.gamingCase, run, semanticJob?.supplement) : await run();
        } catch (error) {
          receipt = { status: 'BLOCKED', code: errorCode(error) };
        }
        const outcome = (semantic || coordinated) && receipt.accountingFailures?.length
          ? { status: 'BLOCKED', code: receipt.accountingFailures[0] } : receipt;
        results[index] = { ...results[index], status: outcome.status, code: outcome.code, receipt };
        if (coordinated && outcome.status !== 'PASS' || semantic && outcome.status === 'BLOCKED') requireUniversal(false, outcome.code);
        if (outcome.status !== 'PASS') break;
      }
      code = 'LIVE_VALIDATION_EXECUTION_COMPLETE';
    }
    await assertCurrentHead();
  } catch (error) {
    code = errorCode(error);
    if (dependencies.signal?.aborted) currentHead = 'UNVERIFIED';
  } finally { if (Buffer.isBuffer(credential)) credential.fill(0); }
  const offlinePassed = offlineRequested && offline.some(gate => gate.status === 'PASS')
    && offline.every(gate => gate.status === 'PASS' || gate.status === 'NOT_RUN' && gate.optional);
  const paidPassed = results.some(job => job.receipt) && results.every(job => job.status === 'PASS'
    || job.status === 'NOT_SUPPORTED' && job.reason === 'PROVIDER_FREE_PROFILE_ONLY');
  const remaining = ['Installed-plugin acceptance requires separate host evidence.', 'Production integration requires separate authorization and evidence.'];
  if (semantic) remaining.unshift(hostKeyDigest
    ? 'Check 8 requires an independent signed, zero-additional-cost hosted delivery capture.'
    : 'Check 8 is blocked for this local-only plan. No observer key was bound.');
  if (offline.some(gate => gate.evaluation?.acceptance === 'incomplete')) {
    remaining.unshift('The provider-free backend evaluation reports incomplete acceptance beyond its observed assertions.');
  }
  if (offline.some(gate => gate.status === 'NOT_RUN' && gate.optional)) remaining.unshift('Some offline checks require a different host.');
  if (results.some(job => job.status === 'PASS' && /stateless/u.test(job.receipt?.executionPath ?? ''))) {
    remaining.unshift('Durable-worker execution and MCP delivery require independent evidence.');
  }
  if (swtorOnly) remaining.unshift('Only SWTOR Ventures is in scope. The other five workflows remain unverified by this run.');
  if (allocationConsumed) remaining.unshift(swtorOnly
    ? 'The SWTOR Ventures allocation has been consumed. This rehearsal cannot authorize another run.'
    : 'The six-workflow allocation has been consumed. This rehearsal cannot authorize another run.');
  if (!offlinePassed) remaining.unshift('Complete the applicable offline checks.');
  if (!selection.documentationOnly && !paidPassed) remaining.unshift('Review failed, pending or unsupported profile and target coverage.');
  if (args.source) remaining.unshift('No PR was involved. This result cannot authorize a paid run or support a merge.');
  else if (currentHead !== 'CURRENT') remaining.unshift('Revalidate acceptance against the current PR head.');
  const report = { version: 'arcanos-universal-live-validation/v1', ...(args.source ? { source: args.source } : {}),
    prNumber: pr.prNumber, commitSha: pr.commitSha, baseSha: pr.baseSha,
    controllerRevision, target: args.target, currentHead: args.source ? 'NO_PR' : currentHead, code, domains: selection.domains, documentationOnly: selection.documentationOnly,
    ...(allocationConsumed ? { allocationConsumed: true } : {}),
    planSha256: args.source || coordinated && (allocationConsumed || !rehearsed || currentHead !== 'CURRENT') ? null : planSha256,
    envelope, offline, executions: results, remaining,
    mergeRecommendation: args.source ? 'NOT_APPLICABLE_NO_PR' : currentHead !== 'CURRENT' ? 'WITHHOLD_CURRENT_HEAD_ACCEPTANCE'
      : rehearsalSupported && offlinePassed && (selection.documentationOnly || paidPassed && !semantic && !swtorOnly)
        ? 'READY_FOR_REQUIRED_REVIEW' : 'ACCEPTANCE_INCOMPLETE' };
  const files = publishReport(report, reportFiles, dependencies.writeReportFile);
  if (semantic && hostKeyDigest && paidPassed && offlinePassed && currentHead === 'CURRENT' && code === 'LIVE_VALIDATION_EXECUTION_COMPLETE') {
    // Keep the permanent replay marker unchanged, including on write failure.
    writeFileSync(semanticReceipt, validationHash(JSON.parse(JSON.stringify(report))), { flag: 'wx', mode: 0o600 });
  }
  return { report, ...(candidate ? { candidateDirectory: candidate } : {}), ...files };
}

/** Whether the command has to end with an error code. */
export function isFailedUniversalReport(report) {
  return !['LIVE_VALIDATION_PLAN_READY', 'LIVE_VALIDATION_OFFLINE_COMPLETE', 'LIVE_VALIDATION_EXECUTION_COMPLETE', 'LIVE_VALIDATION_DELIVERY_VERIFIED',
    'LIVE_VALIDATION_HOSTED_CLEANUP_COMPLETE', 'LIVE_VALIDATION_HOSTED_ENVIRONMENT_READY'].includes(report.code)
    || report.offline.some(gate => ['FAILED', 'BLOCKED'].includes(gate.status))
    || report.executions.some(job => job.receipt && !['PASS', 'REHEARSED',
      // Hosted runs only: a person still has to read the answers, or an incomplete answer was reported correctly.
      'REVIEW_REQUIRED', 'PASS_WITH_REPORTED_INCOMPLETE'].includes(job.status));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const abort = new AbortController();
  const cancel = () => abort.abort();
  process.once('SIGINT', cancel);
  process.once('SIGTERM', cancel);
  try {
    const { report, jsonFile, markdownFile, candidateDirectory } = await runUniversalLiveValidation(process.argv.slice(2), { signal: abort.signal });
    console.log(JSON.stringify({ code: report.code, source: report.source, commitSha: report.commitSha, baseSha: report.baseSha, planSha256: report.planSha256,
      envelope: report.envelope, jsonFile, markdownFile, candidateDirectory, plans: report.plans, missing: report.missing, inspection: report.inspection, cleanup: report.cleanup,
      runs: report.plans && report.executions.map(({ mode, rehearsal, status, code, directory }) => ({ mode, rehearsal, status, code, directory })) }));
    if (isFailedUniversalReport(report)) process.exitCode = 1;
  } catch (error) {
    const code = errorCode(error);
    if (code === 'LIVE_VALIDATION_REPORT_WRITE_FAILED') {
      console.error(JSON.stringify({ status: 'BLOCKED', code, jsonFile: error.jsonFile, markdownFile: error.markdownFile,
        failedFiles: error.failedFiles }));
      if (error.recoveryReport) console.log(JSON.stringify({ status: 'BLOCKED', code, recoveryReport: error.recoveryReport }));
    } else console.error(JSON.stringify({ status: 'BLOCKED', code, message: SOURCE_REFUSALS[code] }));
    process.exitCode = 1;
  }
}
