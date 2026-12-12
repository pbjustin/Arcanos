import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { constants, existsSync, lstatSync, mkdirSync, openSync, closeSync, fstatSync, readFileSync,
  writeFileSync, fsyncSync, realpathSync, renameSync, linkSync, unlinkSync, readSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { extractLivePreviewNumericCitations, livePreviewSourceReferencesAbsent, sanitizeLivePreviewEvidence, sanitizeLiveValidationAuditProviderDiagnostic,
  sanitizeLiveValidationAuditRejection, LIVE_PREVIEW_CONVERSATIONAL_PROFILE, LIVE_PREVIEW_PRESENTATION_PROFILE, LIVE_PREVIEW_PRESENTATION_POLICY,
  sanitizeLivePreviewPresentation, verifyLivePreviewEvidence } from './live-pr-preview-verifier.mjs';
import { validateLiveValidationTarget, assertLiveValidationInventory,
  LIVE_VALIDATION_HARD_LIMITS } from './live-validation-target.mjs';
import { canonicalLiveValidationJson } from './live-validation-bootstrap.mjs';
import { isCoreLiveValidationSuite, isLiveValidationProfileSuite, isPairedLiveValidationSuite, LIVE_VALIDATION_CONVERSATIONAL_CASE_ID,
  LIVE_VALIDATION_PAIRED_PROFILE, LIVE_VALIDATION_ALL_PROFILE_NAMES, readLiveValidationProfiles } from './live-validation-profiles.mjs';
import { assertLiveValidationCoreBudget, liveValidationCoreCaseBounds, liveValidationCoreCaseIds,
  liveValidationCoreStageModels, projectLiveValidationCoreDiagnostic, projectLiveValidationCoreFailure, projectLiveValidationCoreObservation,
  LIVE_VALIDATION_CORE_DIAGNOSTIC_MAX_REQUESTS, LIVE_VALIDATION_CORE_FAILURE_CODES, LIVE_VALIDATION_CORE_PROFILE,
  LIVE_VALIDATION_CORE_PR_NUMBER, LIVE_VALIDATION_CORE_REPLACEMENT_PROFILE, liveValidationRequiredCoreLimits,
  isLiveValidationCoreDiagnosticProfile, liveValidationCoreAuthorityModel, liveValidationCorePrNumber,
  matchesLiveValidationCoreProviderModel, isLiveValidationSolAuthorityProfile,
  matchesLiveValidationDaemonApprovedAnswer, projectLiveValidationDaemonLongResponseEvidence,
  LIVE_VALIDATION_DAEMON_LIMITS, LIVE_VALIDATION_DAEMON_PROFILE, LIVE_VALIDATION_DAEMON_RESILIENCE_PROFILE } from './live-validation-core-policy.mjs';
import { LIVE_VALIDATION_METADATA_DIAGNOSTIC_CODES, LIVE_VALIDATION_METADATA_RESERVED_CODES } from './live-validation-provider.mjs';
import { execFileSync } from 'node:child_process';
import { exerciseLiveValidationDaemon, liveValidationDaemonFailureCode, resolveLiveValidationDaemonDriver,
  runNativeLiveValidationDaemon } from './live-validation-daemon-client.mjs';

export const liveValidationTargetSha256 = target => canonicalHash(validateLiveValidationTarget(target));
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SHA = /^[0-9a-f]{40}$/u;
const HASH = /^[0-9a-f]{64}$/u;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;
const MODEL_STAGES = ['intake', 'reasoning', 'final'];
const ANSWER_AUDIT_REASON_CODES = ['AUDIT_INPUT_UNAVAILABLE', 'AUDIT_BUDGET_EXHAUSTED',
  'AUDIT_PROVIDER_INCOMPLETE', 'AUDIT_MALFORMED', 'AUDIT_TIMEOUT', 'AUDIT_PROVIDER_ERROR'];
const ANSWER_AUDIT_PROVIDER_CODES = ['LIVE_VALIDATION_PROVIDER_TIMEOUT', 'LIVE_VALIDATION_PROVIDER_CANCELLED',
  'LIVE_VALIDATION_RUN_CLOSED', 'LIVE_VALIDATION_PROVIDER_MODEL_MISMATCH', 'LIVE_VALIDATION_PROVIDER_FAILED',
  'LIVE_VALIDATION_PROVIDER_RESPONSE_INVALID', 'LIVE_VALIDATION_PROVIDER_RESPONSE_LIMIT', 'LIVE_VALIDATION_USAGE_INVALID',
  'LIVE_VALIDATION_BUDGET_EXPIRED'];
const CORE_GENERATION_FAILURE_CODES = [...ANSWER_AUDIT_PROVIDER_CODES,
  'LIVE_VALIDATION_GENERATION_INCOMPLETE', 'LIVE_VALIDATION_BUDGET_CLOCK_INVALID'];
const RUNTIME_ADMISSION_CODES = new Set([
  'LIVE_VALIDATION_IDENTITY_UNAUTHORIZED', 'LIVE_VALIDATION_RUN_ALREADY_CLAIMED_OR_NOT_READY',
  'LIVE_VALIDATION_REQUEST_INVALID', 'LIVE_VALIDATION_REQUEST_LIMIT', 'LIVE_VALIDATION_RUN_IDENTITY_MISMATCH',
  'LIVE_VALIDATION_RUN_DEADLINE_INVALID', 'LIVE_VALIDATION_OPENAI_KEY_REQUIRED', 'LIVE_VALIDATION_RUN_EXPIRED',
  'LIVE_VALIDATION_CREDENTIAL_INVALID', 'LIVE_VALIDATION_DEPLOYMENT_MISMATCH', 'LIVE_VALIDATION_MODELS_INVALID',
  'LIVE_VALIDATION_BUDGET_CLOCK_INVALID', 'LIVE_VALIDATION_BUDGET_EXPIRED', 'LIVE_VALIDATION_BUDGET_LIMITS_INVALID',
  'LIVE_VALIDATION_BUDGET_MODELS_INVALID', 'LIVE_VALIDATION_CORE_BUDGET_INSUFFICIENT', 'LIVE_VALIDATION_REQUEST_FAILED'
]);
const MAX_RUNTIME_ADMISSION_ERROR_BYTES = 1_024;
const MAX_ANSWER_AUDIT_TIMEOUT_MS = 12_000;
const REPLACEMENT_CORE_CLEAR_MINIMUM = 3.4; // Fresh Trinity process threshold in analytics/clearAutoTuner.ts.
export const LIVE_VALIDATION_OPERATOR_GATE_IDS = Object.freeze(['type-check', 'lint', 'build', 'railway', 'workflow',
  'secret-scan', 'service-auth', 'egress', 'exact-sha', 'gaming']);
const SUMMARY_VERSION = 'arcanos-live-validation-evidence/v1';
const STATE_VERSION = 'arcanos-live-validation-controller-state/v1';
const MAX_JSON = 2 * 1024 * 1024;
export const LIVE_VALIDATION_ACCEPTANCE_TRANSPORT_TIMEOUT_MS = 315_000;
const CONTROL_TIMEOUT_MS = 60_000;
const CLEANUP_CONFIRMATION_TIMEOUT_MS = 60_000;
const digest = value => createHash('sha256').update(value).digest('hex');
const canonicalHash = value => digest(canonicalLiveValidationJson(value));
const record = value => value && typeof value === 'object' && !Array.isArray(value);
const exact = (value, keys) => record(value) && Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
const integer = (value, min = 0, max = Number.MAX_SAFE_INTEGER) => Number.isSafeInteger(value) && value >= min && value <= max;

export class LiveValidationControllerError extends Error {
  constructor(code) { super(code); this.name = 'LiveValidationControllerError'; this.code = code; }
}
function requireController(condition, code) { if (!condition) throw new LiveValidationControllerError(code); }
function safeCode(error) {
  return /^LIVE_(?:VALIDATION|PREVIEW)_[A-Z0-9_]{1,100}$/u.test(error?.code ?? '')
    ? error.code : 'LIVE_VALIDATION_CONTROLLER_BLOCKED';
}
function publicEvidenceContainsSession(value, secrets) {
  if (typeof value === 'string') return secrets.some(secret => value.toLowerCase().includes(secret.toLowerCase()));
  if (Array.isArray(value)) return value.some(item => publicEvidenceContainsSession(item, secrets));
  if (record(value)) return Object.values(value).some(item => publicEvidenceContainsSession(item, secrets));
  return false;
}
function json(text, code) { try { return JSON.parse(text); } catch { throw new LiveValidationControllerError(code); } }

/** Validate the exact delivered answer for the applicable private operator artifact version. */
export function validateLiveValidationPrivateAnswer(value, { evidence, observation, secrets = [] } = {}) {
  const code = 'LIVE_VALIDATION_PRIVATE_ANSWER_INVALID';
  const keys = ['version', 'response', 'subjectHash', 'contextFingerprint', 'sources'];
  const presented = value?.version === 2;
  const conversational = evidence?.acceptanceProfile === LIVE_PREVIEW_CONVERSATIONAL_PROFILE;
  requireController(exact(value, presented ? [...keys, 'policyVersion'] : keys)
    && (presented || value.version === 1) && typeof value.response === 'string' && value.response.trim().length > 0
    && value.response.length <= 65_536 && HASH.test(value.subjectHash ?? '') && HASH.test(value.contextFingerprint ?? '')
    && canonicalHash(value.response) === value.subjectHash && !publicEvidenceContainsSession(value, secrets)
    && evidence?.result?.acceptedAnswer === true
    && (conversational ? presented && evidence.result.answerGrounding === 'model_knowledge'
      && evidence.result.sourceReferencesAbsent === true && livePreviewSourceReferencesAbsent(value.response)
      && observation?.selectedEvidenceCount === 0 && observation.coverage?.satisfied === false
      : evidence.result.citationsResolved === true && observation?.coverage?.satisfied === true)
    && (presented ? value.policyVersion === LIVE_PREVIEW_PRESENTATION_POLICY
      && evidence.schemaVersion === 2 && (conversational || evidence.acceptanceProfile === LIVE_PREVIEW_PRESENTATION_PROFILE)
      && observation.schemaVersion === 2 && sanitizeLivePreviewPresentation(evidence.presentation) !== null
      && sanitizeLivePreviewPresentation(observation.presentation) !== null
      : evidence.schemaVersion === 1 && observation.schemaVersion === 1
        && evidence.audit?.assessmentStatus === 'completed' && evidence.audit.decision === 'accept' && evidence.audit.boundToFinalAnswer === true
        && observation.audit?.assessmentStatus === 'completed' && observation.audit.decision === 'accept' && observation.audit.boundToFinalAnswer === true)
    && Array.isArray(value.sources) && (conversational ? value.sources.length === 0 : value.sources.length > 0 && value.sources.length <= 8)
    && value.sources.length === evidence.result.sources.length, code);
  for (const [index, source] of value.sources.entries()) {
    requireController(exact(source, ['index', 'url']) && source.index === index + 1
      && typeof source.url === 'string' && source.url.length <= 2_048, code);
    let url;
    try { url = new URL(source.url); } catch { throw new LiveValidationControllerError(code); }
    requireController(url.protocol === 'https:' && !url.username && !url.password, code);
    url.search = ''; url.hash = '';
    requireController(evidence.result.sources.some(accepted => accepted.index === source.index && accepted.usable === true
      && accepted.documentUrlSha256 === digest(url.toString())), code);
  }
  if (conversational) return structuredClone(value);
  const references = extractLivePreviewNumericCitations(value.response);
  requireController(references.length > 0 && references.length <= 128
    && references.every(index => value.sources.some(source => source.index === index))
    && canonicalHash([...new Set(references)].sort((a, b) => a - b)) === canonicalHash(evidence.result.citationIndices), code);
  return structuredClone(value);
}

export function parseLiveValidationControllerArguments(argv) {
  const args = { command: argv[0] === 'cleanup' ? 'cleanup' : 'run', execute: false, allowPaidProvider: false, operatorBootstrap: false,
    profile: 'gaming-guide', limits: { ...LIVE_VALIDATION_HARD_LIMITS } };
  const fields = { '--target-file': 'targetFile', '--artifact-attestation-file': 'artifactFile', '--pr-number': 'prNumber',
    '--commit-sha': 'commitSha', '--expected-base-sha': 'expectedBaseSha', '--profile': 'profile', '--evidence-dir': 'evidenceDirectory',
    '--windows-python': 'windowsPython' };
  const caps = { '--max-spend-micro-usd': 'maxSpendMicroUsd', '--max-provider-requests': 'maxRequests',
    '--max-workflows': 'maxWorkflows', '--duration-ms': 'durationMs' };
  const seen = new Set();
  for (let i = args.command === 'cleanup' ? 1 : 0; i < argv.length; i++) {
    const flag = argv[i];
    requireController(!seen.has(flag), 'LIVE_VALIDATION_ARGUMENT_INVALID'); seen.add(flag);
    if (flag === '--execute') args.execute = true;
    else if (flag === '--allow-paid-provider') args.allowPaidProvider = true;
    else if (flag === '--operator-bootstrap') args.operatorBootstrap = true;
    else if (flag === '--restore-bindings') args.restoreBindings = true;
    else if (flag === '--capture-core-failures') args.captureCoreFailures = true;
    else {
      requireController(Object.hasOwn(fields, flag) || Object.hasOwn(caps, flag), 'LIVE_VALIDATION_ARGUMENT_INVALID');
      const value = argv[++i]; requireController(typeof value === 'string' && !value.startsWith('--'), 'LIVE_VALIDATION_ARGUMENT_INVALID');
      if (Object.hasOwn(caps, flag)) {
        requireController(/^[1-9][0-9]*$/u.test(value), 'LIVE_VALIDATION_ARGUMENT_INVALID'); args.limits[caps[flag]] = Number(value);
      } else args[fields[flag]] = value;
    }
  }
  requireController((args.prNumber !== undefined || args.commitSha !== undefined)
    && (args.prNumber === undefined || /^[1-9][0-9]*$/u.test(args.prNumber) && integer(Number(args.prNumber), 1))
    && (args.commitSha === undefined || SHA.test(args.commitSha) && args.commitSha !== '0'.repeat(40))
    && (args.expectedBaseSha === undefined || SHA.test(args.expectedBaseSha) && args.expectedBaseSha !== '0'.repeat(40))
    && LIVE_VALIDATION_ALL_PROFILE_NAMES.includes(args.profile)
    && path.isAbsolute(args.targetFile ?? '') && path.isAbsolute(args.evidenceDirectory ?? ''), 'LIVE_VALIDATION_ARGUMENT_INVALID');
  if (args.prNumber !== undefined) args.prNumber = Number(args.prNumber);
  const caseIds = liveValidationCoreCaseIds(args.profile);
  if (caseIds) {
    const historicalPr = liveValidationCorePrNumber(args.profile);
    requireController(args.commitSha && (historicalPr === undefined || args.prNumber === historicalPr
      && (args.command === 'cleanup' || args.operatorBootstrap))
      && args.limits.maxWorkflows === caseIds.length, 'LIVE_VALIDATION_CORE_SELECTION_INVALID');
  }
  requireController(!args.captureCoreFailures || args.profile === LIVE_VALIDATION_CORE_PROFILE
    && args.prNumber === LIVE_VALIDATION_CORE_PR_NUMBER && args.commitSha && (args.command === 'cleanup' || args.operatorBootstrap),
  'LIVE_VALIDATION_CORE_FAILURE_CAPTURE_NOT_AUTHORIZED');
  const limitCaps = { ...LIVE_VALIDATION_HARD_LIMITS, ...(caseIds ? { maxWorkflows: caseIds.length } : {}) };
  for (const [key, cap] of Object.entries(limitCaps)) {
    requireController(integer(args.limits[key], 1, cap), 'LIVE_VALIDATION_LIMIT_INVALID');
  }
  requireController(!isLiveValidationCoreDiagnosticProfile(args.profile)
    || args.limits.maxRequests === LIVE_VALIDATION_CORE_DIAGNOSTIC_MAX_REQUESTS, 'LIVE_VALIDATION_LIMIT_INVALID');
  const requiredLimits = liveValidationRequiredCoreLimits(args.profile);
  requireController(!requiredLimits || Object.entries(requiredLimits).every(([key, value]) => args.limits[key] === value),
    'LIVE_VALIDATION_LIMIT_INVALID');
  const daemon = args.profile === LIVE_VALIDATION_DAEMON_PROFILE;
  requireController(!daemon || args.command === 'cleanup' || args.operatorBootstrap, 'LIVE_VALIDATION_CORE_SELECTION_INVALID');
  requireController(args.windowsPython === undefined
    || daemon && args.command === 'run' && path.isAbsolute(args.windowsPython), 'LIVE_VALIDATION_DAEMON_PYTHON_REQUIRED');
  requireController(!daemon || Object.entries(LIVE_VALIDATION_DAEMON_LIMITS).every(([key, value]) => args.limits[key] === value),
    'LIVE_VALIDATION_LIMIT_INVALID');
  requireController(!daemon || !args.execute || path.isAbsolute(args.windowsPython ?? ''), 'LIVE_VALIDATION_DAEMON_PYTHON_REQUIRED');
  requireController(args.execute === args.allowPaidProvider && (args.command !== 'cleanup' || !args.execute),
    'LIVE_VALIDATION_PAID_AUTHORIZATION_REQUIRED');
  if (args.command === 'run') requireController(path.isAbsolute(args.artifactFile ?? ''), 'LIVE_VALIDATION_ARTIFACT_REQUIRED');
  return args;
}

function outsideCheckout(directory, root) {
  const resolved = realpathSync(directory); const relative = path.relative(realpathSync(root), resolved);
  requireController(relative !== '' && (relative === '..' || relative.startsWith('..' + path.sep) || path.isAbsolute(relative)),
    'LIVE_VALIDATION_OPERATOR_DIRECTORY_UNSAFE');
  const stat = lstatSync(directory);
  requireController(!stat.isSymbolicLink() && stat.isDirectory() && (stat.mode & 0o077) === 0
    && (typeof process.getuid !== 'function' || stat.uid === process.getuid()), 'LIVE_VALIDATION_OPERATOR_DIRECTORY_UNSAFE');
  return resolved;
}
function evidenceDirectory(directory, root) {
  // Never recursively create or remove an operator-selected tree.
  if (!existsSync(directory)) mkdirSync(directory, { mode: 0o700 });
  return outsideCheckout(directory, root);
}
/** Atomically publish private JSON, rejecting an existing state file on the first run claim. */
function protectedWrite(file, value, { exclusive = false } = {}) {
  const temporary = file + '.' + randomBytes(8).toString('hex') + '.tmp';
  if (!exclusive && existsSync(file)) {
    const stat = lstatSync(file);
    requireController(!stat.isSymbolicLink() && stat.isFile() && (stat.mode & 0o077) === 0
      && (typeof process.getuid !== 'function' || stat.uid === process.getuid()), 'LIVE_VALIDATION_STATE_UNSAFE');
  }
  const fd = openSync(temporary, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600);
  try {
    try { writeFileSync(fd, JSON.stringify(value) + '\n'); fsyncSync(fd); } finally { closeSync(fd); }
    // Publish the complete first state without replacing a competing claim.
    if (exclusive) linkSync(temporary, file); else renameSync(temporary, file);
  } catch (error) {
    if (exclusive && error.code === 'EEXIST') throw new LiveValidationControllerError('LIVE_VALIDATION_RUN_REPLAY_FORBIDDEN');
    throw error;
  } finally {
    if (exclusive) unlinkSync(temporary);
  }
  const parent = openSync(path.dirname(file), constants.O_RDONLY | constants.O_DIRECTORY);
  try { fsyncSync(parent); } finally { closeSync(parent); }
}
export function readTrustedOperatorFile(file, root) {
  requireController(path.isAbsolute(file), 'LIVE_VALIDATION_OPERATOR_PATH_REQUIRED');
  outsideCheckout(path.dirname(file), root);
  requireController(!lstatSync(file).isSymbolicLink(), 'LIVE_VALIDATION_OPERATOR_FILE_UNSAFE');
  const fd = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const stat = fstatSync(fd);
    requireController(stat.isFile() && (stat.mode & 0o077) === 0 && stat.size > 0 && stat.size <= MAX_JSON
      && (typeof process.getuid !== 'function' || stat.uid === process.getuid()), 'LIVE_VALIDATION_OPERATOR_FILE_UNSAFE');
    return readFileSync(fd, 'utf8');
  } finally { closeSync(fd); }
}
export function readTrustedRunnerGitState(root, executeGit = execFileSync) {
  const git = args => executeGit('git', ['-c', 'core.fsmonitor=false', '-c', 'core.pager=cat', ...args], {
    cwd: root, encoding: 'utf8', env: { PATH: process.env.PATH }, timeout: 5000, maxBuffer: 128 * 1024 }).trim();
  const head = git(['rev-parse', 'HEAD']);
  const origin = git(['config', '--get', 'remote.origin.url']);
  requireController(realpathSync(git(['rev-parse', '--show-toplevel'])) === realpathSync(root)
    && ['https://github.com/pbjustin/Arcanos', 'https://github.com/pbjustin/Arcanos.git'].includes(origin)
    && SHA.test(head) && git(['status', '--porcelain', '--untracked-files=all']) === '', 'LIVE_VALIDATION_TRUSTED_CHECKOUT_INVALID');
  return { root, head, clean: true, repository: 'pbjustin/Arcanos' };
}
function opaqueHash(file, maximum = 2 * 1024 * 1024 * 1024) {
  requireController(!lstatSync(file).isSymbolicLink(), 'LIVE_VALIDATION_ARTIFACT_INVALID');
  const fd = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const stat = fstatSync(fd);
    requireController(stat.isFile() && stat.size > 0 && stat.size <= maximum, 'LIVE_VALIDATION_ARTIFACT_INVALID');
    // Opaque bytes are hashed, never unpacked, executed or imported by this controller.
    const hash = createHash('sha256'); const buffer = Buffer.alloc(1024 * 1024);
    let offset = 0;
    while (offset < stat.size) {
      const bytes = readSync(fd, buffer, 0, buffer.length, offset); requireController(bytes > 0, 'LIVE_VALIDATION_ARTIFACT_INVALID');
      hash.update(buffer.subarray(0, bytes)); offset += bytes;
    }
    return hash.digest('hex');
  } finally { closeSync(fd); }
}

/** Recompute both opaque archives and their original manifest, rather than trusting a caller's digest. */
export function validateLiveValidationArtifact(binding, { args, git, directory, environment = {} }) {
  const keys = ['version', 'repository', 'sourceCommit', 'prNumber', 'profile', 'workflowRunId', 'workflowRunAttempt',
    'controllerRevision', 'treeSha', 'compiledSha256', 'files', 'artifactId', 'artifactDigest', 'attestationSha256'];
  requireController(exact(binding, keys) && binding.version === 1 && binding.repository === 'pbjustin/Arcanos'
    && binding.sourceCommit === args.commitSha && binding.prNumber === args.prNumber && binding.profile === args.profile
    && binding.controllerRevision === git.head && SHA.test(binding.treeSha ?? '') && HASH.test(binding.compiledSha256 ?? '') && binding.workflowRunAttempt === 1
    && /^[1-9][0-9]*$/u.test(binding.workflowRunId ?? '') && /^[1-9][0-9]*$/u.test(binding.artifactId ?? '')
    && /^sha256:[0-9a-f]{64}$/u.test(binding.artifactDigest ?? '') && HASH.test(binding.attestationSha256 ?? '')
    && exact(binding.files, ['source.tar', 'build.tar']) && Object.values(binding.files).every(value => HASH.test(value)),
  'LIVE_VALIDATION_ARTIFACT_BINDING_INVALID');
  if (environment.WORKFLOW_RUN_ID) requireController(binding.workflowRunId === environment.WORKFLOW_RUN_ID,
    'LIVE_VALIDATION_ARTIFACT_RUN_MISMATCH');
  if (environment.WORKFLOW_RUN_ATTEMPT) requireController(environment.WORKFLOW_RUN_ATTEMPT === '1', 'LIVE_VALIDATION_RERUN_FORBIDDEN');
  requireController(path.isAbsolute(directory ?? '') && !lstatSync(directory).isSymbolicLink()
    && lstatSync(directory).isDirectory(), 'LIVE_VALIDATION_ARTIFACT_INVALID');
  for (const name of ['source.tar', 'build.tar']) requireController(opaqueHash(path.join(directory, name)) === binding.files[name],
    'LIVE_VALIDATION_ARTIFACT_DIGEST_MISMATCH');
  const manifestFile = path.join(directory, 'candidate-attestation.json');
  requireController(!lstatSync(manifestFile).isSymbolicLink(), 'LIVE_VALIDATION_ARTIFACT_INVALID');
  const manifestFd = openSync(manifestFile, constants.O_RDONLY | constants.O_NOFOLLOW);
  let raw;
  try {
    const stat = fstatSync(manifestFd);
    requireController(stat.isFile() && stat.size > 0 && stat.size <= 16_384, 'LIVE_VALIDATION_ARTIFACT_INVALID');
    raw = readFileSync(manifestFd, 'utf8');
  } finally { closeSync(manifestFd); }
  requireController(Buffer.byteLength(raw) <= 16_384
    && digest(raw) === binding.attestationSha256, 'LIVE_VALIDATION_ARTIFACT_DIGEST_MISMATCH');
  const manifest = json(raw, 'LIVE_VALIDATION_ARTIFACT_INVALID');
  const candidateKeys = keys.filter(key => !['artifactId', 'artifactDigest', 'attestationSha256'].includes(key));
  requireController(exact(manifest, candidateKeys) && candidateKeys.every(key =>
    canonicalLiveValidationJson(manifest[key]) === canonicalLiveValidationJson(binding[key])), 'LIVE_VALIDATION_ARTIFACT_BINDING_INVALID');
  return Object.freeze(structuredClone(binding));
}

/** Initial premerge bootstrap is explicit operator authority, never a fallback from a failed workflow gate. */
export function validateLiveValidationOperatorArtifact(binding, { args, git, directory, raw }) {
  const profileGates = args.profile === LIVE_VALIDATION_DAEMON_PROFILE ? ['core', 'daemon']
    : liveValidationCoreCaseIds(args.profile) ? ['core'] : [];
  const gates = [...LIVE_VALIDATION_OPERATOR_GATE_IDS, ...profileGates];
  requireController(exact(binding, ['version', 'repository', 'sourceCommit', 'prNumber', 'profile', 'trustedControllerSha',
    'treeSha', 'compiledSha256', 'files', 'offlineGateRecords']) && binding.version === 'arcanos-live-validation-operator-bootstrap/v1'
    && binding.repository === 'pbjustin/Arcanos' && binding.sourceCommit === args.commitSha
    && binding.prNumber === args.prNumber && binding.profile === args.profile && binding.trustedControllerSha === git.head
    && SHA.test(binding.treeSha ?? '') && HASH.test(binding.compiledSha256 ?? '')
    && exact(binding.files, ['source.tar', 'build.tar']) && Object.values(binding.files).every(value => HASH.test(value))
    && Array.isArray(binding.offlineGateRecords) && binding.offlineGateRecords.length === gates.length,
  'LIVE_VALIDATION_OPERATOR_ATTESTATION_INVALID');
  for (const gate of gates) {
    const matches = binding.offlineGateRecords.filter(item => item?.gate === gate);
    requireController(matches.length === 1 && exact(matches[0], ['gate', 'status', 'commitSha', 'evidenceSha256'])
      && matches[0].status === 'PASS' && matches[0].commitSha === args.commitSha && HASH.test(matches[0].evidenceSha256 ?? '')
      && matches[0].evidenceSha256 !== '0'.repeat(64), 'LIVE_VALIDATION_OPERATOR_OFFLINE_GATE_FAILED');
  }
  requireController(path.isAbsolute(directory ?? '') && !lstatSync(directory).isSymbolicLink()
    && lstatSync(directory).isDirectory(), 'LIVE_VALIDATION_ARTIFACT_INVALID');
  for (const name of ['source.tar', 'build.tar']) requireController(opaqueHash(path.join(directory, name)) === binding.files[name],
    'LIVE_VALIDATION_ARTIFACT_DIGEST_MISMATCH');
  return Object.freeze({ ...structuredClone(binding), controllerRevision: binding.trustedControllerSha,
    artifactAuthority: 'operator_bootstrap', attestationSha256: digest(raw) });
}

async function boundedJson(response, code) {
  requireController(response.ok === true, code);
  const length = Number(response.headers?.get?.('content-length'));
  requireController(!length || length <= MAX_JSON, code);
  const raw = await response.text(); requireController(Buffer.byteLength(raw) <= MAX_JSON, code);
  return json(raw, code);
}
export function createLiveValidationGitHubApi({ token, fetchImplementation = globalThis.fetch }) {
  requireController(typeof token === 'string' && token.length > 10, 'LIVE_VALIDATION_GITHUB_CREDENTIAL_REQUIRED');
  return Object.freeze({
    async get(route, { signal } = {}) {
      requireController(route === '/user' || /^\/repos\/pbjustin\/Arcanos\/[a-zA-Z0-9/_.?=&%-]+$/u.test(route), 'LIVE_VALIDATION_GITHUB_ROUTE_INVALID');
      const timeout = AbortSignal.timeout(20_000);
      const response = await fetchImplementation('https://api.github.com' + route, {
        headers: { authorization: 'Bearer ' + token, accept: 'application/vnd.github+json', 'x-github-api-version': '2022-11-28' },
        redirect: 'error', signal: signal ? AbortSignal.any([signal, timeout]) : timeout
      });
      return boundedJson(response, 'LIVE_VALIDATION_GITHUB_METADATA_UNAVAILABLE');
    }
  });
}

/** Authoritative exact-head and artifact checks run twice, including immediately before admission. */
export async function assertLiveValidationGitHubGate({ github, args, artifact, environment, git }) {
  const base = '/repos/pbjustin/Arcanos';
  const pr = await github.get(`${base}/pulls/${args.prNumber}`);
  requireController(pr.state === 'open' && pr.head?.sha === args.commitSha
    && pr.head?.repo?.full_name === 'pbjustin/Arcanos' && pr.base?.repo?.full_name === 'pbjustin/Arcanos'
    && pr.base?.ref === 'main' && SHA.test(pr.base?.sha ?? '') && pr.base.sha !== '0'.repeat(40),
  'LIVE_VALIDATION_PR_HEAD_GATE_FAILED');
  requireController(args.expectedBaseSha === undefined || pr.base.sha === args.expectedBaseSha,
    'LIVE_VALIDATION_PR_BASE_MOVED');
  const actor = args.operatorBootstrap ? (await github.get('/user')).login : environment.GITHUB_ACTOR;
  requireController(/^[a-zA-Z0-9][a-zA-Z0-9-]{0,38}$/u.test(actor ?? ''), 'LIVE_VALIDATION_MAINTAINER_REQUIRED');
  const permission = await github.get(`${base}/collaborators/${actor}/permission`);
  requireController(['admin', 'maintain'].includes(permission.permission), 'LIVE_VALIDATION_MAINTAINER_REQUIRED');
  let offlineJobId; let workflowRunId;
  if (!args.operatorBootstrap) {
    requireController(environment.WORKFLOW_RUN_ATTEMPT === '1' && environment.WORKFLOW_RUN_ID === artifact.workflowRunId
      && environment.CONTROLLER_REVISION === git.head, 'LIVE_VALIDATION_RERUN_FORBIDDEN');
    const [run, uploaded, jobs] = await Promise.all([
      github.get(`${base}/actions/runs/${artifact.workflowRunId}`), github.get(`${base}/actions/artifacts/${artifact.artifactId}`),
      github.get(`${base}/actions/runs/${artifact.workflowRunId}/jobs?per_page=100`)
    ]);
    requireController(run.event === 'workflow_dispatch' && run.run_attempt === 1 && String(run.id) === artifact.workflowRunId
      && run.head_sha === git.head && run.head_branch === 'main' && run.path === '.github/workflows/live-pr-acceptance.yml'
      && run.repository?.full_name === 'pbjustin/Arcanos' && run.actor?.login === actor,
    'LIVE_VALIDATION_TRUSTED_WORKFLOW_REQUIRED');
    requireController(String(uploaded.id) === artifact.artifactId && uploaded.expired === false
      && uploaded.name === `live-validation-candidate-${artifact.workflowRunId}-1`
      && uploaded.digest === artifact.artifactDigest && String(uploaded.workflow_run?.id) === artifact.workflowRunId
      && uploaded.workflow_run?.head_sha === git.head, 'LIVE_VALIDATION_ARTIFACT_PROVENANCE_FAILED');
    requireController(Array.isArray(jobs.jobs) && jobs.total_count === jobs.jobs.length && jobs.total_count <= 100,
      'LIVE_VALIDATION_CHECKS_INCOMPLETE');
    const offline = jobs.jobs.filter(job => job.name === 'Validate exact candidate without live credentials');
    requireController(offline.length === 1 && offline[0].status === 'completed' && offline[0].conclusion === 'success'
      && offline[0].head_sha === git.head, 'LIVE_VALIDATION_OFFLINE_GATE_FAILED');
    offlineJobId = offline[0].id; workflowRunId = artifact.workflowRunId;
  } else {
    requireController(artifact.artifactAuthority === 'operator_bootstrap' && artifact.trustedControllerSha === git.head,
      'LIVE_VALIDATION_OPERATOR_ATTESTATION_INVALID');
    requireController(!environment.GITHUB_ACTIONS && (!environment.WORKFLOW_RUN_ATTEMPT || environment.WORKFLOW_RUN_ATTEMPT === '1'),
      'LIVE_VALIDATION_OPERATOR_BOOTSTRAP_WORKFLOW_FORBIDDEN');
  }
  const checks = await github.get(`${base}/commits/${args.commitSha}/check-runs?per_page=100`);
  requireController(Array.isArray(checks.check_runs) && checks.total_count === checks.check_runs.length
    && checks.total_count <= 100, 'LIVE_VALIDATION_CHECKS_INCOMPLETE');
  for (const name of ['All Checks Complete', 'docs:check']) {
    const matching = checks.check_runs.filter(check => check.name === name);
    requireController(matching.length > 0 && matching.every(check => check.head_sha === args.commitSha
      && check.status === 'completed' && check.conclusion === 'success' && check.app?.slug === 'github-actions'),
    'LIVE_VALIDATION_REQUIRED_CHECK_FAILED');
  }
  return { prNumber: args.prNumber, commitSha: args.commitSha, baseSha: pr.base.sha,
    controllerRevision: git.head, artifactAuthority: args.operatorBootstrap ? 'operator_bootstrap' : 'github_actions',
    artifactAttestationSha256: artifact.attestationSha256, maintainer: actor, requiredChecks: ['All Checks Complete', 'docs:check'],
    ...(args.operatorBootstrap ? { offlineGateRecordsSha256: canonicalHash(artifact.offlineGateRecords) } : { workflowRunId, offlineJobId }) };
}

// Railway documents commitSha on serviceInstanceDeployV2; no branch identity is used.
const INVENTORY_QUERY = `query LiveValidationInventory($environmentId:String!,$runtimeServiceId:String!){
 projectToken{projectId environmentId}
 environment(id:$environmentId){id name projectId deletedAt config(decryptVariables:false)
  serviceInstances(first:100){pageInfo{hasNextPage} edges{node{id serviceId environmentId deletedAt restartPolicyType numReplicas source{repo image}
   latestDeployment{id projectId environmentId serviceId status deploymentStopped meta}
   activeDeployments{id projectId environmentId serviceId status deploymentStopped meta}
   domains{serviceDomains{id domain deletedAt} customDomains{id domain deletedAt}}}}}
  deploymentTriggers(first:100){pageInfo{hasNextPage} edges{node{id projectId environmentId serviceId repository}}}
  volumeInstances(first:100){pageInfo{hasNextPage} edges{node{id environmentId serviceId volumeId mountPath deletedAt}}}
  variables(first:100){pageInfo{hasNextPage} edges{node{name serviceId environmentId}}}}
 privateNetworks(environmentId:$environmentId){publicId projectId environmentId deletedAt}
 runtimeTcp:tcpProxies(environmentId:$environmentId,serviceId:$runtimeServiceId){id serviceId environmentId deletedAt}
}`;
const DEPLOYMENT_QUERY = 'query LiveValidationDeployment($id:String!){deployment(id:$id){id projectId environmentId serviceId status deploymentStopped meta}}';
const BINDING_NAMES = ['ARCANOS_LIVE_VALIDATION_TARGET_JSON', 'ARCANOS_LIVE_VALIDATION_TEST_TOKEN'];
const VARIABLE_QUERY = 'query LiveValidationBindings($projectId:String!,$environmentId:String!,$serviceId:String!){variables(projectId:$projectId,environmentId:$environmentId,serviceId:$serviceId,unrendered:true)}';
const variableScope = target => ({ projectId: target.projectId, environmentId: target.environmentId, serviceId: target.runtimeServiceId });

export function createLiveValidationRailwayApi({ token, fetchImplementation = globalThis.fetch }) {
  requireController(typeof token === 'string' && token.length > 10, 'LIVE_VALIDATION_RAILWAY_CREDENTIAL_REQUIRED');
  async function graphql(query, variables) {
    const response = await fetchImplementation('https://backboard.railway.app/graphql/v2', {
      method: 'POST', headers: { 'content-type': 'application/json', 'Project-Access-Token': token },
      body: JSON.stringify({ query, variables }), redirect: 'error', signal: AbortSignal.timeout(20_000)
    });
    const result = await boundedJson(response, 'LIVE_VALIDATION_RAILWAY_METADATA_UNAVAILABLE');
    requireController(record(result.data) && !result.errors?.length, 'LIVE_VALIDATION_RAILWAY_METADATA_UNAVAILABLE');
    return result.data;
  }
  return Object.freeze({
    inventory: target => graphql(INVENTORY_QUERY, { environmentId: target.environmentId, runtimeServiceId: target.runtimeServiceId }),
    async deployment(id) { requireController(UUID.test(id), 'LIVE_VALIDATION_DEPLOYMENT_ID_INVALID'); return (await graphql(DEPLOYMENT_QUERY, { id })).deployment; },
    async deploy(target, role, commitSha) {
      requireController(role === 'runtime' && SHA.test(commitSha), 'LIVE_VALIDATION_DEPLOYMENT_INVALID');
      const result = await graphql('mutation LiveValidationDeploy($environmentId:String!,$serviceId:String!,$commitSha:String!){serviceInstanceDeployV2(environmentId:$environmentId,serviceId:$serviceId,commitSha:$commitSha)}',
        { environmentId: target.environmentId, serviceId: target.runtimeServiceId, commitSha });
      requireController(UUID.test(result.serviceInstanceDeployV2 ?? ''), 'LIVE_VALIDATION_DEPLOYMENT_ID_INVALID');
      return result.serviceInstanceDeployV2;
    },
    async bindTestToken(target, value) {
      validateLiveValidationTarget(target);
      requireController(typeof value === 'string' && /^[a-f0-9]{64}$/u.test(value), 'LIVE_VALIDATION_SERVICE_CREDENTIAL_REQUIRED');
      const result = await graphql('mutation LiveValidationTestToken($input:VariableUpsertInput!){variableUpsert(input:$input)}',
        { input: { projectId: target.projectId, environmentId: target.environmentId, serviceId: target.runtimeServiceId,
          name: 'ARCANOS_LIVE_VALIDATION_TEST_TOKEN', value, skipDeploys: true } });
      requireController(result.variableUpsert === true, 'LIVE_VALIDATION_SERVICE_CREDENTIAL_BINDING_FAILED');
    },
    async readBindings(target) {
      validateLiveValidationTarget(target);
      const result = await graphql(VARIABLE_QUERY, variableScope(target));
      requireController(record(result.variables), 'LIVE_VALIDATION_BINDING_READ_FAILED');
      requireController(result.variables.ARCANOS_LIVE_PREVIEW_OPENAI_API_KEY == null,
        'LIVE_VALIDATION_RAILWAY_PROVIDER_KEY_MUST_BE_SEALED');
      return Object.fromEntries(BINDING_NAMES.map(name => [name, result.variables[name] ?? null]));
    },
    async writeBindings(target, bindings) {
      validateLiveValidationTarget(target);
      requireController(exact(bindings, BINDING_NAMES) && BINDING_NAMES.every(name =>
        typeof bindings[name] === 'string' && bindings[name].length > 0), 'LIVE_VALIDATION_BINDING_WRITE_FAILED');
      const result = await graphql('mutation LiveValidationBindings($input:VariableCollectionUpsertInput!){variableCollectionUpsert(input:$input)}',
        { input: { ...variableScope(target), variables: bindings, replace: false, skipDeploys: true } });
      requireController(result.variableCollectionUpsert === true, 'LIVE_VALIDATION_BINDING_WRITE_FAILED');
    },
    async stop(id) {
      requireController(UUID.test(id), 'LIVE_VALIDATION_DEPLOYMENT_ID_INVALID');
      const result = await graphql('mutation LiveValidationStop($id:String!){deploymentStop(id:$id)}', { id });
      requireController(result.deploymentStop === true, 'LIVE_VALIDATION_CLEANUP_STOP_FAILED');
    },
    async cancel(id) {
      requireController(UUID.test(id), 'LIVE_VALIDATION_DEPLOYMENT_ID_INVALID');
      const result = await graphql('mutation LiveValidationCancel($id:String!){deploymentCancel(id:$id)}', { id });
      requireController(result.deploymentCancel === true, 'LIVE_VALIDATION_CLEANUP_CANCEL_FAILED');
    }
  });
}

function nodes(connection) {
  requireController(connection?.pageInfo?.hasNextPage === false && Array.isArray(connection.edges)
    && connection.edges.length <= 100 && connection.edges.every(edge => record(edge?.node)), 'LIVE_VALIDATION_INVENTORY_INCOMPLETE');
  return connection.edges.map(edge => edge.node);
}
function metadata(value) { return typeof value === 'string' ? json(value, 'LIVE_VALIDATION_DEPLOYMENT_METADATA_INVALID') : value; }
function hasOneRegionalReplica(regions) {
  return record(regions) && Object.keys(regions).length === 1
    && Object.values(regions).every(region => record(region) && region.numReplicas === 1);
}
function assertLiveValidationRuntimePolicy(deployment) {
  const deploy = metadata(deployment.meta)?.serviceManifest?.deploy;
  const regions = deploy?.multiRegionConfig;
  requireController(record(deploy) && deploy.restartPolicyType === 'NEVER' && deploy.numReplicas === 1
    && (regions == null || hasOneRegionalReplica(regions)),
  'LIVE_VALIDATION_RUNTIME_POLICY_INVALID');
}
export function normalizeLiveValidationInventory(target, raw, { phase = 'paid' } = {}) {
  const env = raw.environment;
  requireController(raw.projectToken?.projectId === target.projectId && raw.projectToken?.environmentId === target.environmentId,
    'LIVE_VALIDATION_RAILWAY_TOKEN_SCOPE_INVALID');
  requireController(env?.id === target.environmentId && env.projectId === target.projectId && !env.deletedAt,
    'LIVE_VALIDATION_INVENTORY_TARGET_MISMATCH');
  const config = typeof env.config === 'string' ? json(env.config, 'LIVE_VALIDATION_INVENTORY_INVALID') : env.config;
  requireController(record(config) && record(config.services) && record(config.sharedVariables)
    && config.privateNetworkDisabled === false, 'LIVE_VALIDATION_INVENTORY_INVALID');
  const instances = nodes(env.serviceInstances).filter(item => !item.deletedAt);
  const triggers = nodes(env.deploymentTriggers); const volumeInstances = nodes(env.volumeInstances).filter(item => !item.deletedAt);
  const variables = nodes(env.variables);
  requireController(instances.every(item => item.environmentId === target.environmentId)
    && variables.every(item => item.environmentId === target.environmentId)
    && triggers.every(item => item.environmentId === target.environmentId && item.projectId === target.projectId)
    && volumeInstances.every(item => item.environmentId === target.environmentId), 'LIVE_VALIDATION_INVENTORY_TARGET_MISMATCH');
  requireController(triggers.length === 0, 'LIVE_VALIDATION_AUTODEPLOY_FORBIDDEN');
  requireController(Object.keys(config.services).length === 1
    && Object.keys(config.services)[0] === target.runtimeServiceId,
    'LIVE_VALIDATION_INVENTORY_SERVICES_INVALID');
  requireController(instances.every(instance => {
    const deploy = config.services[instance.serviceId]?.deploy;
    const regions = deploy?.multiRegionConfig;
    // Railway may omit the legacy instance count when scaling is configured by region.
    const oneReplica = regions == null ? instance.numReplicas === 1
      : (instance.numReplicas == null || instance.numReplicas === 1) && hasOneRegionalReplica(regions);
    return instance.restartPolicyType === 'NEVER' && oneReplica
      && (deploy?.numReplicas == null || deploy.numReplicas === 1);
  }), 'LIVE_VALIDATION_RUNTIME_POLICY_INVALID');
  const networks = raw.privateNetworks;
  requireController(Array.isArray(networks) && networks.length === 1 && !networks[0].deletedAt
    && networks[0].environmentId === target.environmentId && networks[0].projectId === target.projectId,
    'LIVE_VALIDATION_PRIVATE_NETWORK_REQUIRED');
  const mounts = volumeInstances.map(volume => ({ id: volume.volumeId, serviceId: volume.serviceId,
    mountPath: volume.mountPath, purpose: 'quota_ledger' }));
  const observedInstances = instances.map(instance => {
    const latest = instance.latestDeployment;
    requireController(Array.isArray(instance.activeDeployments)
      && (latest || instance.activeDeployments.length === 0), 'LIVE_VALIDATION_DEPLOYMENT_METADATA_INVALID');
    const deployments = latest ? [latest, ...instance.activeDeployments] : instance.activeDeployments;
    requireController(deployments.every(deployment => record(deployment)
      && deployment.projectId === target.projectId && deployment.environmentId === target.environmentId
      && deployment.serviceId === instance.serviceId && UUID.test(deployment.id ?? '')),
    'LIVE_VALIDATION_DEPLOYMENT_TARGET_MISMATCH');
    // Railway can retain a stopped SUCCESS record in activeDeployments.
    const activeDeployments = instance.activeDeployments.filter(deployment => deployment.deploymentStopped !== true);
    requireController(activeDeployments.length <= 1, 'LIVE_VALIDATION_DEPLOYMENT_METADATA_INVALID');
    if (phase === 'paid') {
      if (latest) assertLiveValidationRuntimePolicy(latest);
      instance.activeDeployments.forEach(assertLiveValidationRuntimePolicy);
    }
    return { ...instance, activeDeployments };
  });
  const services = observedInstances.map(instance => {
    const role = instance.serviceId === target.runtimeServiceId ? 'runtime' : 'unknown';
    const service = config.services[instance.serviceId]; const source = service?.source;
    const tcp = raw.runtimeTcp;
    requireController(record(source) && Array.isArray(tcp) && tcp.every(item => item.environmentId === target.environmentId
      && item.serviceId === instance.serviceId), 'LIVE_VALIDATION_INVENTORY_INVALID');
    const latest = instance.latestDeployment;
    const observedCommitSha = latest ? metadata(latest.meta)?.commitHash : null;
    requireController(!latest || SHA.test(observedCommitSha ?? ''), 'LIVE_VALIDATION_DEPLOYMENT_SHA_MISMATCH');
    return { id: instance.serviceId, role,
      variableNames: [...new Set([...variables.filter(item => item.serviceId === instance.serviceId).map(item => item.name),
        ...Object.keys(service.variables ?? {})])],
      publicDomains: [...(instance.domains?.serviceDomains ?? []), ...(instance.domains?.customDomains ?? [])].filter(item => !item.deletedAt).map(item => item.domain),
      tcpProxyDomains: tcp.filter(item => !item.deletedAt).map(item => item.id),
      volumeMounts: mounts.filter(volume => volume.serviceId === instance.serviceId).map(({ serviceId, ...volume }) => volume),
      // Branch names and deployment messages are not source pin evidence.
      source: { repository: source.repo, commitSha: observedCommitSha, autoDeploy: false } };
  });
  const inventory = assertLiveValidationInventory(target, { projectId: env.projectId, environmentId: env.id, environmentName: env.name,
    sharedVariableNames: [...new Set([...variables.filter(item => !item.serviceId).map(item => item.name), ...Object.keys(config.sharedVariables)])],
    privateNetworkEnabled: true, volumes: mounts, services }, { phase });
  return { inventory, instances: observedInstances };
}

export function assertLiveValidationDeployment(deployment, target, role, commitSha, { successful = true } = {}) {
  requireController(record(deployment) && UUID.test(deployment.id ?? '') && deployment.projectId === target.projectId
    && deployment.environmentId === target.environmentId && deployment.serviceId === target[`${role}ServiceId`],
  'LIVE_VALIDATION_DEPLOYMENT_TARGET_MISMATCH');
  const meta = metadata(deployment.meta);
  requireController(record(meta) && meta.commitHash === commitSha && meta.repo === target.repository,
    'LIVE_VALIDATION_DEPLOYMENT_SHA_MISMATCH');
  if (successful) {
    requireController(deployment.status === 'SUCCESS' && deployment.deploymentStopped === false,
      'LIVE_VALIDATION_DEPLOYMENT_NOT_READY');
    assertLiveValidationRuntimePolicy(deployment);
  }
  return deployment;
}
function identityFields(value) {
  return Object.fromEntries(['role', 'sourceCommit', 'projectId', 'environmentId', 'serviceId', 'deploymentId',
    'buildManifestSha256'].map(key => [key, value?.[key]]));
}
function assertReady(value, target, role, commitSha, deploymentId, artifact) {
  requireController(value?.role === role && value.sourceCommit === commitSha && value.projectId === target.projectId
    && value.environmentId === target.environmentId && value.serviceId === target[`${role}ServiceId`]
    && value.deploymentId === deploymentId && HASH.test(value.buildManifestSha256 ?? '')
    && value.readiness?.providerCallsEnabled === false && value.readiness.modelCredentialBound === true
    && value.readiness.durableWritesEnabled === false,
  'LIVE_VALIDATION_PRIVATE_IDENTITY_MISMATCH');
  if (liveValidationCoreCaseIds(target.profile)) {
    requireController(value.readiness.targetHash === liveValidationTargetSha256(target)
      && canonicalHash(value.readiness.coreBudget ?? null) === canonicalHash(assertLiveValidationCoreBudget(target)),
    'LIVE_VALIDATION_CORE_TARGET_PROOF_MISMATCH');
  }
  const runtimeTimeMs = value.readiness.runtimeTimeMs;
  requireController(runtimeTimeMs === undefined || integer(runtimeTimeMs, 1, Number.MAX_SAFE_INTEGER - target.limits.durationMs),
    'LIVE_VALIDATION_RUNTIME_CLOCK_INVALID');
  const manifest = value.buildManifest;
  requireController(exact(manifest, ['version', 'repository', 'sourceCommit', 'role', 'treeSha', 'compiledSha256'])
    && manifest.version === 1 && manifest.repository === target.repository && manifest.sourceCommit === commitSha && manifest.role === role
    && manifest.treeSha === artifact.treeSha && manifest.compiledSha256 === artifact.compiledSha256
    && canonicalHash(manifest) === value.buildManifestSha256, 'LIVE_VALIDATION_BUILD_MANIFEST_MISMATCH');
  return identityFields(value);
}
async function readRuntimeAdmissionCode(response) {
  if (response.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/json') return undefined;
  try {
    const chunks = [];
    let size = 0;
    for await (const chunk of response.body ?? []) {
      size += chunk.byteLength;
      if (size > MAX_RUNTIME_ADMISSION_ERROR_BYTES) return undefined;
      chunks.push(chunk);
    }
    const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (exact(body, ['error']) && exact(body.error, ['code']) && RUNTIME_ADMISSION_CODES.has(body.error.code)) {
      return body.error.code;
    }
  } catch {
    // The status is still retained when the origin has no usable error code.
  }
  return undefined;
}
/** Service credentials only enter the approved managed HTTPS origin; never log response errors. */
export function createLiveValidationServiceClient({ origin, token, fetchImplementation = globalThis.fetch }) {
  requireController(typeof token === 'string' && token.length >= 32 && token.length <= 256
    && /^[A-Za-z0-9_-]+$/u.test(token), 'LIVE_VALIDATION_SERVICE_CREDENTIAL_REQUIRED');
  // Validate origin as part of the already protected target, then prohibit alternative destinations.
  const targetOrigin = new URL(origin);
  requireController(origin === targetOrigin.origin && targetOrigin.protocol === 'https:'
    && /^[a-z0-9-]+\.up\.railway\.app$/u.test(targetOrigin.hostname), 'LIVE_VALIDATION_PUBLIC_TARGET_INVALID');
  return Object.freeze({ async requestJSON(route, options = {}) {
    requireController(typeof route === 'string' && /^\/(?:ready|runs|acceptance|usage|stop)$/u.test(route), 'LIVE_VALIDATION_SERVICE_ROUTE_INVALID');
    const timeoutMs = options.timeoutMs ?? CONTROL_TIMEOUT_MS;
    requireController(integer(timeoutMs, 1, LIVE_VALIDATION_ACCEPTANCE_TRANSPORT_TIMEOUT_MS), 'LIVE_VALIDATION_SERVICE_TIMEOUT_INVALID');
    const signal = options.signal ? AbortSignal.any([options.signal, AbortSignal.timeout(timeoutMs)]) : AbortSignal.timeout(timeoutMs);
    const response = await fetchImplementation(new URL(route, origin), { method: options.method ?? 'GET',
      headers: { ...options.headers, authorization: 'Bearer ' + token, ...(options.body === undefined ? {} : { 'content-type': 'application/json' }) },
      ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }), signal, redirect: 'error' });
    if (route === '/runs' && options.method === 'POST' && [401, 403].includes(response.status)) {
      const runtimeCode = await readRuntimeAdmissionCode(response);
      return { status: response.status, body: null, ...(runtimeCode ? { runtimeCode } : {}) };
    }
    return { status: response.status, body: await boundedJson(response, 'LIVE_VALIDATION_SERVICE_REQUEST_FAILED') };
  } });
}
async function serviceJson(client, route, options = {}) {
  const result = await client.requestJSON(route, { timeoutMs: CONTROL_TIMEOUT_MS, ...options });
  if (result.status === 200 && record(result.body)) return result.body;
  const error = new LiveValidationControllerError('LIVE_VALIDATION_SERVICE_REQUEST_FAILED');
  if (route === '/runs' && [401, 403].includes(result.status)) {
    error.admissionFailure = { httpStatus: result.status,
      ...(RUNTIME_ADMISSION_CODES.has(result.runtimeCode) ? { code: result.runtimeCode } : {}) };
  }
  throw error;
}
function authHeaders(_run, runtime) {
  return { 'x-arcanos-source-commit': runtime.sourceCommit, 'x-arcanos-deployment-id': runtime.deploymentId };
}

export async function resolveLiveValidationSelection(github, selection, { signal } = {}) {
  const base = '/repos/pbjustin/Arcanos';
  let prNumber = selection.prNumber;
  if (prNumber === undefined) {
    const matches = await github.get(`${base}/commits/${selection.commitSha}/pulls?per_page=100`, { signal });
    requireController(Array.isArray(matches) && matches.length < 100, 'LIVE_VALIDATION_PR_SELECTION_AMBIGUOUS');
    const exactHeads = matches.filter(pr => pr.state === 'open' && pr.head?.sha === selection.commitSha
      && pr.head?.repo?.full_name === 'pbjustin/Arcanos' && pr.base?.ref === 'main');
    requireController(exactHeads.length === 1, 'LIVE_VALIDATION_PR_SELECTION_AMBIGUOUS');
    prNumber = exactHeads[0].number;
  }
  const pr = await github.get(`${base}/pulls/${prNumber}`, { signal });
  requireController(pr.state === 'open' && pr.head?.repo?.full_name === 'pbjustin/Arcanos'
    && pr.base?.repo?.full_name === 'pbjustin/Arcanos' && pr.base?.ref === 'main'
    && SHA.test(pr.head?.sha ?? '') && (!selection.commitSha || selection.commitSha === pr.head.sha), 'LIVE_VALIDATION_PR_HEAD_GATE_FAILED');
  return { prNumber, commitSha: pr.head.sha };
}

export function sanitizeLiveValidationObservation(value) {
  const presented = value?.schemaVersion === 2;
  const presentation = sanitizeLivePreviewPresentation(value?.presentation);
  requireController((presented || value?.schemaVersion === 1) && value.contractVersion === 'gaming-hybrid-v2'
    && (!presented || !Object.hasOwn(value, 'audit') && !Object.hasOwn(value, 'auditStartBudget')
      && (value.presentation === null || presentation !== null))
    && ['accepted', 'clarification_required', 'need_new_source', 'unavailable'].includes(value.outcome)
    && ['USER_DECISION_GAP', 'EVIDENCE_GAP', 'NONCRITICAL_GAP', 'CONFLICT', 'NONE', 'UNOBSERVED'].includes(value.semanticGap),
  'LIVE_VALIDATION_PROFILE_OBSERVATION_FAILED');
  const stages = ['acquisition', 'selection', 'generation', 'intake', 'reasoning', 'final', ...(presented ? [] : ['answer_audit']), 'response'];
  requireController(record(value.stages) && stages.every(stage => ['not_run', 'started', 'passed', 'failed', 'timed_out'].includes(value.stages[stage]?.status)
    && (value.stages[stage].elapsedMs === null || integer(value.stages[stage].elapsedMs, 0, 3_600_000))), 'LIVE_VALIDATION_PROFILE_OBSERVATION_FAILED');
  const budget = amount => integer(amount, 0, LIVE_VALIDATION_HARD_LIMITS.durationMs) ? amount : null;
  const count = amount => integer(amount, 0, 64) ? amount : null;
  const audit = value.audit;
  const auditProviderDiagnostic = sanitizeLiveValidationAuditProviderDiagnostic(audit?.providerDiagnostic, audit?.assessmentStatus);
  const auditRejection = audit?.assessmentStatus === 'completed' && audit.decision === 'reject'
    ? sanitizeLiveValidationAuditRejection(audit) : undefined;
  const trace = value.clarification;
  const clarification = record(trace) && trace.version === 1
    && ['submittedCount', 'completedCount', 'postAcquisitionCount'].every(key => integer(trace[key], 0, 8))
    && trace.completedCount <= trace.submittedCount && trace.postAcquisitionCount <= trace.completedCount
    && integer(trace.acquisitionCount, 0, 1)
    && ['sameWorkflow', 'revisionsAdvanced', 'retainedEvidence', 'budgetsPreserved'].every(key => typeof trace[key] === 'boolean')
    ? { version: 1, submittedCount: trace.submittedCount, completedCount: trace.completedCount,
      postAcquisitionCount: trace.postAcquisitionCount, sameWorkflow: trace.sameWorkflow,
      revisionsAdvanced: trace.revisionsAdvanced, retainedEvidence: trace.retainedEvidence,
      budgetsPreserved: trace.budgetsPreserved, acquisitionCount: trace.acquisitionCount } : undefined;
  return { schemaVersion: value.schemaVersion, contractVersion: 'gaming-hybrid-v2', outcome: value.outcome, semanticGap: value.semanticGap,
    reason: /^[A-Z][A-Z0-9_]{0,79}$/u.test(value.reason ?? '') ? value.reason : null,
    candidates: Array.isArray(value.candidates) ? value.candidates.slice(0, 8).map(item => ({
      decision: ['accepted_transient', 'eligible_for_ingestion', 'already_indexed', 'rejected', 'requires_confirmation'].includes(item?.decision) ? item.decision : 'unobserved',
      reasonCodes: Array.isArray(item?.reasonCodes) ? item.reasonCodes.filter(code => typeof code === 'string' && /^[A-Z][A-Z0-9_]{0,79}$/u.test(code)).slice(0, 8) : [] })) : [],
    coverage: { satisfied: value.coverage?.satisfied === true,
      assessmentStatus: ['assessed', 'unknown', 'not_assessed'].includes(value.coverage?.assessmentStatus)
        ? value.coverage.assessmentStatus : 'not_assessed', missingCount: count(value.coverage?.missingCount) },
    selectedCandidateCount: count(value.selectedCandidateCount), selectedEvidenceCount: count(value.selectedEvidenceCount),
    qualification: { visible: value.qualification?.visible === true,
      patchCompatibility: ['unverified', 'stale', 'not_required', 'verified', 'unobserved'].includes(value.qualification?.patchCompatibility)
        ? value.qualification.patchCompatibility : 'unobserved',
      claimsVerifiedCurrentness: value.qualification?.claimsVerifiedCurrentness === true },
    ...(presented ? { presentation } : {
      audit: !record(audit) ? null : {
        assessmentStatus: ['completed', 'not_run', 'unavailable'].includes(audit.assessmentStatus) ? audit.assessmentStatus : 'unobserved',
        decision: ['accept', 'reject', 'partial', 'unavailable'].includes(audit.decision) ? audit.decision : 'unobserved',
        boundToFinalAnswer: audit.boundToFinalAnswer === true,
        ...(audit.assessmentStatus === 'unavailable' && ANSWER_AUDIT_REASON_CODES.includes(audit.reasonCode)
          ? { reasonCode: audit.reasonCode } : {}),
        ...(integer(audit.effectiveTimeoutMs, 0, MAX_ANSWER_AUDIT_TIMEOUT_MS)
          ? { effectiveTimeoutMs: audit.effectiveTimeoutMs } : {}),
        ...(auditProviderDiagnostic ? { providerDiagnostic: auditProviderDiagnostic } : {}),
        ...auditRejection },
      auditStartBudget: { runtimeRemainingMs: budget(value.auditStartBudget?.runtimeRemainingMs),
        requestRemainingMs: budget(value.auditStartBudget?.requestRemainingMs) }
    }),
    ...(clarification ? { clarification } : {}),
    stages: Object.fromEntries(stages.map(stage => [stage, { status: value.stages[stage].status, elapsedMs: value.stages[stage].elapsedMs }])) };
}
export function assertProfileRequirements(expected) {
  requireController(record(expected), 'LIVE_VALIDATION_PROFILE_INVALID');
  if (Object.hasOwn(expected, 'requiredModelStages')) requireController(Array.isArray(expected.requiredModelStages)
    && expected.requiredModelStages.length > 0 && expected.requiredModelStages.length <= MODEL_STAGES.length
    && new Set(expected.requiredModelStages).size === expected.requiredModelStages.length
    && expected.requiredModelStages.every(stage => MODEL_STAGES.includes(stage)), 'LIVE_VALIDATION_PROFILE_INVALID');
  if (Object.hasOwn(expected, 'clarification')) requireController(exact(expected.clarification, ['completedCount', 'postAcquisitionCount'])
    && integer(expected.clarification.completedCount, 1, 8)
    && integer(expected.clarification.postAcquisitionCount, 0, expected.clarification.completedCount), 'LIVE_VALIDATION_PROFILE_INVALID');
}
function assertProfileObservation(value, expected, conversational) {
  requireController(value?.schemaVersion === 2 && value.outcome === expected.outcome && value.semanticGap === expected.semanticGap,
    'LIVE_VALIDATION_PROFILE_OBSERVATION_FAILED');
  const completed = stage => value.stages[stage]?.status === 'passed' && value.stages[stage].elapsedMs !== null;
  if (conversational) {
    requireController(value.presentation?.boundToFinalAnswer === true && !value.coverage.satisfied
      && value.coverage.assessmentStatus === 'not_assessed' && value.selectedEvidenceCount === 0
      && value.selectedCandidateCount === 0 && value.candidates.length === 0 && value.clarification === undefined,
    'LIVE_VALIDATION_PROFILE_OBSERVATION_FAILED');
    requireController(['acquisition', 'selection', ...MODEL_STAGES].every(stage => value.stages[stage].status === 'not_run')
      && ['generation', 'response'].every(completed), 'LIVE_VALIDATION_PROFILE_STAGE_FAILED');
    return;
  }
  if (expected.outcome === 'accepted') requireController(value.coverage.satisfied && value.selectedEvidenceCount > 0
    && value.presentation?.boundToFinalAnswer === true, 'LIVE_VALIDATION_PROFILE_OBSERVATION_FAILED');
  else requireController(value.presentation === null, 'LIVE_VALIDATION_PROFILE_OBSERVATION_FAILED');
  if (expected.outcome === 'accepted') requireController(['acquisition', 'selection', 'generation', 'response'].every(completed)
    && MODEL_STAGES.some(completed), 'LIVE_VALIDATION_PROFILE_STAGE_FAILED');
  if (Object.hasOwn(expected, 'requiredModelStages')) {
    requireController(expected.requiredModelStages.every(completed), 'LIVE_VALIDATION_PROFILE_STAGE_FAILED');
  }
  if (Object.hasOwn(expected, 'clarification')) {
    const required = expected.clarification;
    const trace = value.clarification;
    requireController(trace?.submittedCount === required.completedCount && trace.completedCount === required.completedCount
      && trace.postAcquisitionCount === required.postAcquisitionCount && trace.sameWorkflow && trace.revisionsAdvanced
      && trace.acquisitionCount === 1 && (required.postAcquisitionCount === 0 || trace.retainedEvidence && trace.budgetsPreserved),
    'LIVE_VALIDATION_PROFILE_CLARIFICATION_FAILED');
  }
  if (expected.providerCalls === 0) requireController(value.candidates.some(candidate => candidate.decision === 'rejected'
    && candidate.reasonCodes.some(code => /(?:MISMATCH|CONFLICT)/u.test(code))), 'LIVE_VALIDATION_NEGATIVE_REASON_MISSING');
  if (expected.qualifiedUnknownPatch) requireController(value.qualification.visible === true
    && value.qualification.patchCompatibility === 'unverified' && value.qualification.claimsVerifiedCurrentness === false,
  'LIVE_VALIDATION_FRESHNESS_QUALIFICATION_FAILED');
}

export function projectLiveValidationGamingEvidence(response, { sourceCommit, deploymentId }) {
  const projected = {};
  try { projected.evidence = sanitizeLivePreviewEvidence(response.evidence); } catch { projected.evidenceProjection = 'unavailable'; }
  try { projected.observation = sanitizeLiveValidationObservation(response.observation); } catch { projected.observationProjection = 'unavailable'; }
  if (projected.evidence) projected.verification = verifyLivePreviewEvidence(projected.evidence, {
    sourceCommit, approvedSourceCommit: sourceCommit, deploymentId, moduleId: 'gaming', mode: 'live-backend-v1' });
  return projected;
}

export function assertLiveValidationGamingEvidence({ evidence, verification, observation }, entry) {
  const conversational = entry.caseId === LIVE_VALIDATION_CONVERSATIONAL_CASE_ID;
  const evidenceProfile = conversational ? LIVE_PREVIEW_CONVERSATIONAL_PROFILE : LIVE_PREVIEW_PRESENTATION_PROFILE;
  requireController(evidence?.acceptanceProfile === evidenceProfile
    && evidence.caseId === entry.caseId && verification?.status === 'PASS', 'LIVE_VALIDATION_PROFILE_EVIDENCE_FAILED');
  if (!conversational && entry.expected.outcome === 'accepted') {
    const approvedSources = entry.input.candidateUrls.map(raw => {
      const url = new URL(raw); url.search = ''; url.hash = '';
      return digest(url.toString());
    });
    requireController(approvedSources.length > 0 && evidence.result.sources.some(source => source.usable === true
      && approvedSources.includes(source.documentUrlSha256)), 'LIVE_VALIDATION_SUPPLIED_SOURCE_BINDING_FAILED');
  }
  assertProfileObservation(observation, entry.expected, conversational);
}

export function projectLiveValidationGamingUsage(usage, previous, entry, profiles) {
  const providerCalls = usage.providerCalls - previous.providerCalls;
  const generationCalls = usage.generationCalls - previous.generationCalls;
  const auditCalls = usage.auditCalls - previous.auditCalls;
  const validCallCount = entry.caseId === LIVE_VALIDATION_CONVERSATIONAL_CASE_ID ? generationCalls === 1
    : isPairedLiveValidationSuite(profiles) ? generationCalls === MODEL_STAGES.length
      : entry.expected.providerCalls === 0 ? generationCalls === 0 : generationCalls > 0;
  requireController(auditCalls === 0 && providerCalls === generationCalls && validCallCount,
    'LIVE_VALIDATION_ACTUAL_PROVIDER_USAGE_FAILED');
  return { providerCalls, generationCalls, auditCalls };
}

/** Keep allowlisted lookup diagnostics whose reservations agree with the usage counters. */
function projectModelValidation(stages, metadataRequests, limits) {
  if (!Array.isArray(stages) || stages.length > limits.maxRequests + 1) return undefined;
  const modelValidation = [];
  let reservedCount = 0;
  let rejectedCount = 0;
  for (const entry of stages) {
    if (entry?.stage !== 'metadata') continue;
    const { outcome, elapsedMs, code } = entry;
    // Older runtimes only recorded metadata stages after a reservation.
    const reserved = Object.hasOwn(entry, 'reserved') ? entry.reserved : true;
    if (!integer(elapsedMs, 0, limits.durationMs) || typeof reserved !== 'boolean'
      || (outcome === 'completed' ? !reserved || code !== undefined
        : outcome !== 'failed' || !LIVE_VALIDATION_METADATA_DIAGNOSTIC_CODES.includes(code))) return undefined;
    if (!reserved && LIVE_VALIDATION_METADATA_RESERVED_CODES.includes(code)) return undefined;
    if (reserved ? ++reservedCount > metadataRequests : ++rejectedCount > 1) return undefined;
    modelValidation.push({ stage: 'metadata', outcome, elapsedMs, reserved, ...(code === undefined ? {} : { code }) });
  }
  return modelValidation.length ? modelValidation : undefined;
}

/** Audit provider stages are recorded only for reserved calls. */
function projectAnswerAuditProvider(stages, auditCalls, limits) {
  if (!Array.isArray(stages) || stages.length > limits.maxRequests + 1) return undefined;
  const answerAuditProvider = [];
  for (const entry of stages) {
    if (entry?.stage !== 'answer_audit') continue;
    const { outcome, elapsedMs, code } = entry;
    if (!['completed', 'failed'].includes(outcome) || !integer(elapsedMs, 0, limits.durationMs)
      || (code !== undefined && (outcome !== 'failed' || !ANSWER_AUDIT_PROVIDER_CODES.includes(code)))
      || answerAuditProvider.length >= auditCalls) return undefined;
    answerAuditProvider.push({ outcome, elapsedMs, ...(code === undefined ? {} : { code }) });
  }
  return answerAuditProvider.length ? answerAuditProvider : undefined;
}

/** Bind runtime usage to the admitted run and budget before projecting it into a receipt. */
export function sanitizeLiveValidationUsage(value, { plan, target }) {
  requireController(value?.runId === plan.runId && value.commitSha === plan.commitSha && value.prNumber === plan.prNumber
    && value.runtimeDeploymentId === plan.runtimeDeploymentId && value.profileHash === plan.profileHash
    && record(value.usage) && record(value.limits) && record(value.counts), 'LIVE_VALIDATION_USAGE_IDENTITY_MISMATCH');
  const keys = ['requests', 'metadataRequests', 'providerCalls', 'generationCalls', 'auditCalls',
    'reservedInputTokens', 'reservedOutputTokens', 'reservedTotalTokens', 'reservedSpendMicroUsd',
    'observedInputTokens', 'observedOutputTokens', 'observedTotalTokens', 'observedSpendMicroUsd'];
  requireController(keys.every(key => integer(value.usage[key])) && integer(value.counts.workflows)
    && value.limits.maxRequests <= target.limits.maxRequests && value.limits.maxWorkflows <= target.limits.maxWorkflows
    && value.limits.maxSpendMicroUsd <= target.limits.maxSpendMicroUsd && value.limits.maxConcurrency === 1
    && value.limits.maxRetries === 0 && value.usage.requests <= value.limits.maxRequests
    && value.counts.workflows <= value.limits.maxWorkflows && value.usage.reservedSpendMicroUsd <= value.limits.maxSpendMicroUsd
    && value.usage.observedSpendMicroUsd <= value.usage.reservedSpendMicroUsd
    && value.usage.providerCalls === value.usage.generationCalls + value.usage.auditCalls
    && value.usage.requests === value.usage.providerCalls + value.usage.metadataRequests,
  'LIVE_VALIDATION_USAGE_LIMIT_FAILED');
  const modelValidation = projectModelValidation(value.stages, value.usage.metadataRequests, target.limits);
  const answerAuditProvider = projectAnswerAuditProvider(value.stages, value.usage.auditCalls, target.limits);
  return { runId: plan.runId, status: ['active', 'stopped'].includes(value.status) ? value.status : 'unknown',
    workflows: value.counts.workflows, ...Object.fromEntries(keys.map(key => [key, value.usage[key]])),
    ...(modelValidation ? { modelValidation } : {}),
    ...(answerAuditProvider ? { answerAuditProvider } : {}) };
}

/** Report the validated generation prefix after a Core workflow stops. */
export function projectStoppedLiveValidationCoreStages({ entry, target, usageBefore, usageAfter, rawUsage }) {
  const count = usageAfter.generationCalls - usageBefore.generationCalls;
  const pending = rawUsage.counts.pendingRequests;
  const required = entry.expected.requiredModelStages;
  if (!integer(count, 1, required.length) || !integer(pending, 0, 1)
    || usageAfter.providerCalls - usageBefore.providerCalls !== count
    || !Array.isArray(rawUsage.stages) || rawUsage.stages.length > target.limits.maxRequests + 1) return undefined;

  const ledger = rawUsage.stages.filter(stage => stage?.stage === 'generation');
  const stages = ledger.slice(usageBefore.generationCalls);
  if (ledger.slice(0, usageBefore.generationCalls).some(stage => stage.caseId === entry.id)
    || stages.length === 0 || stages.length > count || stages.length < count - pending
    || (pending === 1 && stages.length === count && stages.at(-1).outcome !== 'failed')) return undefined;
  const assignedModels = liveValidationCoreStageModels(liveValidationCoreAuthorityModel(target), target.profile);
  const projected = [];
  for (const [index, stage] of stages.entries()) {
    const name = required[index];
    const model = assignedModels[name];
    const { actualModel, outcome, elapsedMs, code } = stage;
    const approvedActualModel = matchesLiveValidationCoreProviderModel(model, actualModel, target.profile);
    if (stage.caseId !== entry.id || !model || stage.model !== model
      || !integer(elapsedMs, 0, target.limits.durationMs)
      || (outcome === 'completed' ? !approvedActualModel || code !== undefined
        : outcome !== 'failed' || index !== count - 1)) return undefined;
    projected.push({ stage: name, model, outcome, elapsedMs,
      ...(outcome === 'completed' ? { actualModel } : {}),
      ...(outcome === 'failed' && CORE_GENERATION_FAILURE_CODES.includes(code) ? { code } : {}) });
  }
  return projected;
}

/** Keep answer material private while binding the Core semantic and provider receipts. */
export function projectLiveValidationCoreCase(response, { entry, target, usageBefore, usageAfter, rawUsage, secrets = [] }) {
  const { privateAnswer, providerDelta, profilePassed, failureCode } = response;
  const diagnostic = isLiveValidationCoreDiagnosticProfile(target.profile);
  const replacement = target.profile === LIVE_VALIDATION_CORE_REPLACEMENT_PROFILE;
  const localLong = target.profile === LIVE_VALIDATION_DAEMON_RESILIENCE_PROFILE;
  const { requiredModelStages, criteria } = entry.expected;
  const authority = liveValidationCoreAuthorityModel(target);
  const observation = projectLiveValidationCoreObservation(response.observation, entry, target);
  requireController(response.providerWorkflowPassed === true && observation?.criteriaChecks
    && observation.answerMode === entry.input.answerMode && observation.checks.authorityModel
    && observation.checks.requiredModelStages
    && (profilePassed === true && failureCode === null && observation.checks[criteria] === true
      || profilePassed === false && failureCode === 'CORE_VALIDATION_CRITERIA_FAILED' && observation.checks[criteria] === false),
  'LIVE_VALIDATION_CORE_SEMANTIC_EVIDENCE_FAILED');
  const deliverAnswer = !diagnostic && (localLong ? response.approvedAnswerAvailable === true : profilePassed);
  if (localLong) {
    const { stage, ...fields } = response.longResponseEvidence ?? {};
    const projected = projectLiveValidationDaemonLongResponseEvidence(fields);
    requireController(deliverAnswer && projected?.stage === 'case-criteria' && stage === projected.stage
      && (projected.criterion === 'PASSED') === profilePassed
      && canonicalHash(projected.approvedCriteriaChecks) === canonicalHash(observation.criteriaChecks),
    'LIVE_VALIDATION_DAEMON_LONG_EVIDENCE_INVALID');
    requireController(matchesLiveValidationDaemonApprovedAnswer(projected, privateAnswer),
      'LIVE_VALIDATION_APPROVED_ANSWER_INTEGRITY_FAILED');
  }
  requireController(deliverAnswer ? typeof privateAnswer === 'string' && privateAnswer.trim().length > 0
    && privateAnswer.length <= 64_000 && !publicEvidenceContainsSession(privateAnswer, secrets)
    : privateAnswer === undefined, 'LIVE_VALIDATION_PRIVATE_ANSWER_INVALID');
  const diagnosticEvidence = diagnostic
    ? projectLiveValidationCoreDiagnostic(response.diagnosticEvidence, entry, observation, undefined,
      { checkOnly: replacement, requireClearDimensions: replacement })
    : null;
  requireController(diagnostic ? diagnosticEvidence && !publicEvidenceContainsSession(diagnosticEvidence, secrets)
    : response.diagnosticEvidence === undefined, 'LIVE_VALIDATION_CORE_DIAGNOSTIC_EVIDENCE_INVALID');
  const checkpoints = diagnosticEvidence?.stages;
  const requiredCheckpointsPassed = !replacement || ['raw-authority', 'enforced', 'evaluated'].every(stage => {
    const checks = Object.values(checkpoints?.[stage]?.criteriaChecks ?? {});
    return checks.length > 0 && checks.every(Boolean);
  });
  const diagnosticContextPassed = checkpoints?.['authority-input']?.containsOriginalRequest === true
    && (entry.input.answerMode === 'direct' || checkpoints['reasoning-input']?.containsOriginalRequest === true)
    && requiredCheckpointsPassed;
  const clear = checkpoints?.['clear-outcome']?.clear;
  const replacementClearPassed = entry.input.answerMode === 'direct' ? null
    : clear?.escalated === false && clear.overall >= REPLACEMENT_CORE_CLEAR_MINIMUM;
  const retainFailure = target.captureCoreFailures === true && !profilePassed;
  const failureEvidence = retainFailure ? projectLiveValidationCoreFailure(response.failureEvidence, entry, observation) : null;
  requireController(retainFailure ? failureEvidence && !publicEvidenceContainsSession(failureEvidence, secrets)
    : response.failureEvidence === undefined, 'LIVE_VALIDATION_CORE_FAILURE_EVIDENCE_INVALID');
  const keys = ['requests', 'providerCalls', 'generationCalls', 'auditCalls', 'observedInputTokens', 'observedOutputTokens',
    'observedSpendMicroUsd', 'reservedSpendMicroUsd'];
  const usage = Object.fromEntries(keys.map(key => [key, usageAfter[key] - usageBefore[key]]));
  const bounds = liveValidationCoreCaseBounds(entry.id);
  requireController(bounds && Object.values(usage).every(value => integer(value))
    && usage.observedSpendMicroUsd <= usage.reservedSpendMicroUsd
    && usageBefore.status === 'active' && usageAfter.status === 'active' && rawUsage?.counts?.pendingRequests === 0
    && integer(usage.requests - usage.providerCalls, 0, bounds.metadata)
    && usageAfter.workflows === usageBefore.workflows + 1 && usage.auditCalls === 0
    && usage.providerCalls === requiredModelStages.length && usage.generationCalls === usage.providerCalls
    && providerDelta?.auditCalls === 0 && providerDelta.providerCalls === usage.providerCalls
    && providerDelta.generationCalls === usage.generationCalls && Array.isArray(rawUsage.stages)
    && rawUsage.stages.length <= target.limits.maxRequests, 'LIVE_VALIDATION_ACTUAL_PROVIDER_USAGE_FAILED');
  const assignedModels = liveValidationCoreStageModels(authority, target.profile);
  const paidStages = rawUsage.stages.filter(stage => stage?.caseId === entry.id && stage.stage !== 'metadata');
  requireController(paidStages.length === requiredModelStages.length, 'LIVE_VALIDATION_CORE_PROVIDER_EVIDENCE_FAILED');
  const providerStages = paidStages.map((stage, index) => {
    const model = target.models.find(candidate => candidate.id === stage?.model);
    const stageName = requiredModelStages[index];
    requireController(stage.outcome === 'completed' && stage.stage === 'generation' && model
      && stage.model === assignedModels[stageName]
      && (isLiveValidationSolAuthorityProfile(target.profile)
        ? matchesLiveValidationCoreProviderModel(stage.model, stage.actualModel, target.profile)
        : stage.model !== authority || stage.actualModel === authority)
      && typeof stage.actualModel === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,255}$/u.test(stage.actualModel)
      && integer(stage.inputTokens) && integer(stage.outputTokens) && integer(stage.elapsedMs, 0, target.limits.durationMs)
      && stage.estimatedCostMicroUsd === Math.ceil(stage.inputTokens * model.inputMicroUsdPerToken
        + stage.outputTokens * model.outputMicroUsdPerToken), 'LIVE_VALIDATION_CORE_PROVIDER_EVIDENCE_FAILED');
    return { stage: stageName, model: stage.model, actualModel: stage.actualModel, elapsedMs: stage.elapsedMs,
      inputTokens: stage.inputTokens, outputTokens: stage.outputTokens, estimatedCostMicroUsd: stage.estimatedCostMicroUsd };
  });
  requireController(!isLiveValidationSolAuthorityProfile(target.profile) || observation.model === providerStages.at(-1)?.actualModel,
    'LIVE_VALIDATION_CORE_PROVIDER_EVIDENCE_FAILED');
  for (const [counter, field] of [['observedInputTokens', 'inputTokens'], ['observedOutputTokens', 'outputTokens'],
    ['observedSpendMicroUsd', 'estimatedCostMicroUsd']]) {
    requireController(providerStages.reduce((sum, stage) => sum + stage[field], 0) === usage[counter],
      'LIVE_VALIDATION_CORE_PROVIDER_EVIDENCE_FAILED');
  }
  return { observation, actualUsage: usage, providerStages,
    ...(deliverAnswer ? { answerArtifactSha256: canonicalHash(privateAnswer), privateAnswer } : {}),
    ...(diagnosticEvidence ? { diagnosticArtifactSha256: canonicalHash(diagnosticEvidence), diagnosticContextPassed, diagnosticEvidence } : {}),
    ...(replacement ? { replacementClearPassed } : {}),
    ...(failureEvidence ? { failureEvidence } : {}) };
}

function validateState(state, { target, args }) {
  const keys = ['version', 'targetHash', 'prNumber', 'commitSha', 'runId', 'runtimeDeploymentId',
    'runtimeCreated', 'runStarted', 'completed', 'cleanupComplete'];
  requireController((exact(state, keys) || exact(state, [...keys, 'runtimeDeployAttempted'])) && state.version === STATE_VERSION
    && state.targetHash === liveValidationTargetSha256(target) && state.prNumber === args.prNumber && state.commitSha === args.commitSha
    && /^[0-9a-f]{32}$/u.test(state.runId ?? '') && (state.runtimeDeploymentId === null || UUID.test(state.runtimeDeploymentId))
    && ['runtimeCreated', 'runStarted', 'completed', 'cleanupComplete'].every(key => typeof state[key] === 'boolean')
    && (!state.runtimeCreated || UUID.test(state.runtimeDeploymentId ?? ''))
    && (!Object.hasOwn(state, 'runtimeDeployAttempted') || typeof state.runtimeDeployAttempted === 'boolean'
      && (state.runtimeDeployAttempted || !state.runtimeCreated && state.runtimeDeploymentId === null && !state.runStarted)),
  'LIVE_VALIDATION_CLEANUP_STATE_INVALID');
  return state;
}

function transactionKey(token, state) {
  requireController(typeof token === 'string' && token.length > 10, 'LIVE_VALIDATION_RAILWAY_CREDENTIAL_REQUIRED');
  return createHash('sha256').update('arcanos-live-validation-bindings/v1\0').update(token)
    .update('\0' + state.runId + '\0' + state.targetHash).digest();
}

function saveBindingTransaction(file, token, state, bindings, { exclusive = false } = {}) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', transactionKey(token, state), iv);
  const ciphertext = Buffer.concat([cipher.update(JSON.stringify(bindings)), cipher.final()]);
  protectedWrite(file, { iv: iv.toString('hex'), tag: cipher.getAuthTag().toString('hex'),
    ciphertext: ciphertext.toString('hex') }, { exclusive });
}

function openBindingTransaction(raw, token, state) {
  const { iv, tag, ciphertext } = json(raw, 'LIVE_VALIDATION_BINDING_JOURNAL_INVALID');
  requireController(/^[a-f0-9]{24}$/u.test(iv) && /^[a-f0-9]{32}$/u.test(tag)
    && /^(?:[a-f0-9]{2})+$/u.test(ciphertext), 'LIVE_VALIDATION_BINDING_JOURNAL_INVALID');
  const cipher = createDecipheriv('aes-256-gcm', transactionKey(token, state), Buffer.from(iv, 'hex'));
  cipher.setAuthTag(Buffer.from(tag, 'hex'));
  return json(Buffer.concat([cipher.update(Buffer.from(ciphertext, 'hex')), cipher.final()]).toString('utf8'),
    'LIVE_VALIDATION_BINDING_JOURNAL_INVALID');
}

async function assertIdleValidationService(railway, target) {
  const observed = normalizeLiveValidationInventory(target, await railway.inventory(target), { phase: 'predeploy' });
  requireController(observed.instances[0].activeDeployments.length === 0, 'LIVE_VALIDATION_RUNTIME_ALREADY_ACTIVE');
  return observed.inventory;
}

async function writeValidationBindings(railway, target, bindings) {
  try {
    await railway.writeBindings(target, bindings);
  } catch {
    throw new LiveValidationControllerError('LIVE_VALIDATION_BINDING_WRITE_OUTCOME_UNKNOWN');
  }
}

async function bindValidationRun(railway, target, testToken, journal) {
  const inventory = await assertIdleValidationService(railway, target);
  requireController(inventory.services[0].variableNames.includes('ARCANOS_LIVE_PREVIEW_OPENAI_API_KEY'),
    'LIVE_VALIDATION_PROVIDER_KEY_REQUIRED');
  const baseline = await railway.readBindings(target);
  requireController(exact(baseline, BINDING_NAMES) && BINDING_NAMES.every(name =>
    typeof baseline[name] === 'string' && baseline[name].length > 0 && !baseline[name].includes('${{')),
  'LIVE_VALIDATION_BINDING_BASELINE_UNAVAILABLE');
  const priorTarget = validateLiveValidationTarget(json(baseline[BINDING_NAMES[0]], 'LIVE_VALIDATION_BINDING_BASELINE_UNAVAILABLE'));
  requireController(Object.keys(variableScope(target)).every(key => variableScope(priorTarget)[key] === variableScope(target)[key])
    && priorTarget.publicOrigin === target.publicOrigin, 'LIVE_VALIDATION_BINDING_BASELINE_MISMATCH');
  const applied = { [BINDING_NAMES[0]]: canonicalLiveValidationJson(target), [BINDING_NAMES[1]]: testToken };
  await assertIdleValidationService(railway, target);
  requireController(canonicalHash(await railway.readBindings(target)) === canonicalHash(baseline), 'LIVE_VALIDATION_BINDING_DRIFT');
  journal({ baseline, applied, phase: 'apply-in-flight' }, { exclusive: true });
  await writeValidationBindings(railway, target, applied);
  journal({ baseline, applied, phase: 'apply-acknowledged' });
  requireController(canonicalHash(await railway.readBindings(target)) === canonicalHash(applied), 'LIVE_VALIDATION_BINDING_READBACK_FAILED');
  journal({ baseline, applied, phase: 'applied' });
  await assertIdleValidationService(railway, target);
}

async function restoreValidationRun({ cleanup, railway, target, state, root, file, token, read }) {
  const proof = path.join(path.dirname(file), 'binding-restored.json');
  try {
    if (!existsSync(file)) {
      if (!existsSync(proof)) return { ...cleanup, bindings: 'NOT_RUN' };
      if (cleanup.status !== 'PASS') return { ...cleanup, bindings: 'BLOCKED' };
      const restored = json(read(proof, root), 'LIVE_VALIDATION_BINDING_JOURNAL_INVALID');
      requireController(exact(restored, ['targetHash', 'runId', 'baselineSha256'])
        && restored.targetHash === state.targetHash && restored.runId === state.runId
        && HASH.test(restored.baselineSha256 ?? ''), 'LIVE_VALIDATION_BINDING_JOURNAL_INVALID');
      requireController(canonicalHash(await railway.readBindings(target)) === restored.baselineSha256,
        'LIVE_VALIDATION_BINDING_DRIFT');
      await assertIdleValidationService(railway, target);
      return { ...cleanup, bindings: 'RESTORED' };
    }
    if (cleanup.status !== 'PASS') return { ...cleanup, bindings: 'BLOCKED' };
    const transaction = openBindingTransaction(read(file, root), token, state);
    const { baseline, applied, phase } = transaction;
    // A previous baseline read cannot rule out a delayed write. Older journals lack write acknowledgement.
    requireController(['apply-acknowledged', 'applied', 'restore-acknowledged'].includes(phase),
      'LIVE_VALIDATION_BINDING_WRITE_OUTCOME_UNKNOWN');
    await assertIdleValidationService(railway, target);
    const expectedHash = canonicalHash(baseline);
    const observedHash = canonicalHash(await railway.readBindings(target));
    requireController(phase !== 'apply-acknowledged' || observedHash !== expectedHash,
      'LIVE_VALIDATION_BINDING_READBACK_FAILED');
    if (phase !== 'restore-acknowledged' && observedHash !== expectedHash) {
      requireController(observedHash === canonicalHash(applied), 'LIVE_VALIDATION_BINDING_DRIFT');
      const recordPhase = phase => saveBindingTransaction(file, token, state, { ...transaction, phase });
      recordPhase('restore-in-flight');
      await writeValidationBindings(railway, target, baseline);
      recordPhase('restore-acknowledged');
    }
    requireController(canonicalHash(await railway.readBindings(target)) === expectedHash, 'LIVE_VALIDATION_BINDING_READBACK_FAILED');
    await assertIdleValidationService(railway, target);
    protectedWrite(proof, { targetHash: state.targetHash, runId: state.runId, baselineSha256: expectedHash });
    unlinkSync(file);
    return { ...cleanup, bindings: 'RESTORED' };
  } catch (error) {
    return { ...cleanup, status: 'FAIL', code: 'LIVE_VALIDATION_CONFIG_RESTORATION_BLOCKED', bindings: 'BLOCKED',
      failures: [...cleanup.failures, safeCode(error)] };
  }
}

/** Stop only the deployment created by this run; retain the reusable environment and service. */
export async function cleanupLiveValidationRun({ target, args, state, railway, runtime, writeState,
  now = Date.now, sleep = ms => new Promise(resolve => setTimeout(resolve, ms)) }) {
  validateState(state, { target, args });
  const failures = []; let stopped = false; let runClosed = !state.runStarted;
  const inspectInventory = async ({ requireAbsent = false } = {}) => {
    try {
      const observed = normalizeLiveValidationInventory(target, await railway.inventory(target), { phase: 'predeploy' });
      if (requireAbsent) requireController(observed.instances.every(instance => instance.activeDeployments.length === 0),
        'LIVE_VALIDATION_CLEANUP_ACTIVE_DEPLOYMENT_REMAINS');
      return observed;
    }
    catch (error) { failures.push(safeCode(error)); }
  };
  const ownedDeployment = deployment => {
    assertLiveValidationDeployment(deployment, target, 'runtime', args.commitSha, { successful: false });
    requireController(deployment.id === state.runtimeDeploymentId, 'LIVE_VALIDATION_DEPLOYMENT_TARGET_MISMATCH');
    return deployment;
  };
  const terminated = deployment => {
    if (deployment.deploymentStopped === true || ['REMOVED', 'FAILED', 'SKIPPED'].includes(deployment.status)) return true;
    if (deployment.status === 'CRASHED') {
      try { assertLiveValidationRuntimePolicy(deployment); return true; } catch { /* Stop a crash that could restart. */ }
    }
    return false;
  };
  const terminationOperation = deployment => {
    if (['QUEUED', 'BUILDING', 'INITIALIZING', 'WAITING', 'NEEDS_APPROVAL'].includes(deployment.status)) return 'cancel';
    requireController(['DEPLOYING', 'SUCCESS', 'SLEEPING', 'CRASHED', 'REMOVING'].includes(deployment.status),
      'LIVE_VALIDATION_CLEANUP_DEPLOYMENT_STATUS_INVALID');
    return 'stop';
  };
  // Inventory drift still blocks a clean verdict, but cannot prevent closing an independently verified owned deployment.
  await inspectInventory({ requireAbsent: !state.runtimeCreated });
  // A lost deployment response can create a runtime after an empty snapshot. Do not adopt an unacknowledged ID.
  // Legacy no-ID states lack pre-request intent, so their deployment outcome is also unknown.
  if (!state.runtimeCreated && state.runtimeDeployAttempted !== false)
    failures.push('LIVE_VALIDATION_CLEANUP_DEPLOYMENT_OUTCOME_UNKNOWN');
  try {
    if (state.runtimeCreated) {
      let deployment = ownedDeployment(await railway.deployment(state.runtimeDeploymentId));
      if (!terminated(deployment) && state.runStarted && runtime) {
        try {
          const result = await serviceJson(runtime, '/stop', { method: 'POST', body: { runId: state.runId },
            headers: { 'x-arcanos-source-commit': args.commitSha, 'x-arcanos-deployment-id': state.runtimeDeploymentId } });
          requireController(result.stopped === true && result.runId === state.runId, 'LIVE_VALIDATION_CLEANUP_CLOSE_FAILED');
          runClosed = true;
        } catch { /* Stopping the exact deployment below closes all model execution even if the runtime is unavailable. */ }
      }
      const confirmationDeadline = now() + CLEANUP_CONFIRMATION_TIMEOUT_MS;
      const requested = new Set();
      while (true) {
        let operation; let rejection;
        if (!terminated(deployment)) {
          requireController(now() < confirmationDeadline, 'LIVE_VALIDATION_CLEANUP_STOP_READBACK_FAILED');
          operation = terminationOperation(deployment);
          if (!requested.has(operation)) {
            requested.add(operation);
            try { await railway[operation](state.runtimeDeploymentId); }
            catch (error) { rejection = error; }
          }
        }
        let after;
        try { after = ownedDeployment(await railway.deployment(state.runtimeDeploymentId)); }
        catch (error) { throw rejection ?? error; }
        if (terminated(after)) break;
        // A build may become running while cancellation is in flight. Change operation once, without retrying a rejection.
        if (rejection && terminationOperation(after) === operation) throw rejection;
        deployment = after;
        requireController(now() < confirmationDeadline, 'LIVE_VALIDATION_CLEANUP_STOP_READBACK_FAILED');
        if (rejection) continue;
        await sleep(Math.min(1_000, confirmationDeadline - now()));
      }
      stopped = true; runClosed = true;
    }
  } catch (error) { failures.push(safeCode(error)); }
  const finalInventory = await inspectInventory({ requireAbsent: true });
  if (!state.runtimeCreated && state.runtimeDeployAttempted === false && finalInventory) stopped = true;
  state.cleanupComplete = stopped && runClosed && failures.length === 0; writeState(state);
  return { version: SUMMARY_VERSION, status: state.cleanupComplete ? 'PASS' : 'FAIL',
    code: state.cleanupComplete ? 'LIVE_VALIDATION_CLEANUP_PASS' : 'LIVE_VALIDATION_CLEANUP_BLOCKED',
    ...(state.runtimeCreated ? { ownedDeployment: { id: state.runtimeDeploymentId, runId: state.runId,
      sourceCommit: state.commitSha, targetHash: state.targetHash } } : {}),
    runtimeDeploymentStopped: stopped, runClosed, definitionsRetained: failures.length === 0, failures };
}

/** Plan, execute, or clean up one exact-commit validation run with protected local state. */
export async function runLiveValidationController(argv, dependencies = {}) {
  const args = parseLiveValidationControllerArguments(argv);
  const root = dependencies.repositoryRoot ?? ROOT; const environment = dependencies.environment ?? process.env;
  const read = dependencies.readOperatorFile ?? readTrustedOperatorFile;
  const git = (dependencies.readGitState ?? readTrustedRunnerGitState)(root);
  requireController(git.clean === true && git.repository === 'pbjustin/Arcanos' && SHA.test(git.head ?? ''), 'LIVE_VALIDATION_TRUSTED_CHECKOUT_INVALID');
  let github;
  const createGitHub = () => github ??= (dependencies.createGitHubApi ?? createLiveValidationGitHubApi)({ token: environment.GITHUB_TOKEN,
    fetchImplementation: dependencies.fetchImplementation });
  if (args.prNumber === undefined || args.commitSha === undefined) {
    requireController(args.execute, 'LIVE_VALIDATION_OFFLINE_EXACT_SELECTION_REQUIRED');
    Object.assign(args, await resolveLiveValidationSelection(createGitHub(), args, { signal: dependencies.signal }));
  }
  const target = validateLiveValidationTarget(json(read(args.targetFile, root), 'LIVE_VALIDATION_TARGET_INVALID'));
  const core = Boolean(liveValidationCoreCaseIds(args.profile));
  const diagnostic = isLiveValidationCoreDiagnosticProfile(args.profile);
  const daemon = args.profile === LIVE_VALIDATION_DAEMON_PROFILE;
  requireController(core ? target.profile === args.profile : target.profile === undefined, 'LIVE_VALIDATION_PROFILE_TARGET_MISMATCH');
  const captureCoreFailures = args.captureCoreFailures === true;
  requireController(captureCoreFailures === (target.captureCoreFailures === true), 'LIVE_VALIDATION_CORE_FAILURE_CAPTURE_NOT_AUTHORIZED');
  const coreBudget = core && args.command === 'run' ? assertLiveValidationCoreBudget(target) : undefined;
  for (const [key, limit] of Object.entries(args.limits)) requireController(limit === target.limits[key], 'LIVE_VALIDATION_OPERATOR_LIMIT_MISMATCH');
  const directory = evidenceDirectory(args.evidenceDirectory, root); const stateFile = path.join(directory, 'controller-state.private.json');
  const bindingFile = path.join(directory, 'binding-recovery.private.json');
  const restoreBindings = (cleanup, state, railway) => restoreValidationRun({ cleanup, state, railway, target, root, file: bindingFile,
    token: environment.RAILWAY_LIVE_VALIDATION_TOKEN, read });
  const now = dependencies.now ?? Date.now; const sleep = dependencies.sleep ?? (ms => new Promise(resolve => setTimeout(resolve, ms)));
  const createRailway = () => (dependencies.createRailwayApi ?? createLiveValidationRailwayApi)({ token: environment.RAILWAY_LIVE_VALIDATION_TOKEN,
    fetchImplementation: dependencies.fetchImplementation });
  let testToken;
  const createRuntime = () => (dependencies.createServiceClient ?? createLiveValidationServiceClient)({ origin: target.publicOrigin,
    token: testToken, fetchImplementation: dependencies.fetchImplementation });
  if (args.command === 'cleanup') {
    if (!existsSync(stateFile)) {
      const summary = { version: SUMMARY_VERSION, status: 'PASS', code: 'LIVE_VALIDATION_CLEANUP_NO_RUN', definitionsRetained: true };
      protectedWrite(path.join(directory, 'cleanup-summary.json'), summary); return summary;
    }
    const state = validateState(json(read(stateFile, root), 'LIVE_VALIDATION_CLEANUP_STATE_INVALID'), { target, args });
    const railway = createRailway();
    let summary = await cleanupLiveValidationRun({ target, args, state, railway, runtime: undefined,
      writeState: value => protectedWrite(stateFile, value), now, sleep });
    if (args.restoreBindings || existsSync(bindingFile)) summary = await restoreBindings(summary, state, railway);
    protectedWrite(path.join(directory, 'cleanup-summary.json'), summary); return summary;
  }
  const artifactRaw = read(args.artifactFile, root); const binding = json(artifactRaw, 'LIVE_VALIDATION_ARTIFACT_INVALID');
  const artifact = args.operatorBootstrap
    ? validateLiveValidationOperatorArtifact(binding, { args, git, raw: artifactRaw, directory: environment.LIVE_VALIDATION_ARTIFACT_DIRECTORY })
    : validateLiveValidationArtifact(binding, { args, git, environment, directory: environment.LIVE_VALIDATION_ARTIFACT_DIRECTORY });
  const profiles = (dependencies.readProfiles ?? readLiveValidationProfiles)(root, args.profile);
  requireController(isLiveValidationProfileSuite(profiles)
    && (core ? isCoreLiveValidationSuite(profiles, args.profile) : !isCoreLiveValidationSuite(profiles))
    && isPairedLiveValidationSuite(profiles) === (args.profile === LIVE_VALIDATION_PAIRED_PROFILE), 'LIVE_VALIDATION_PROFILE_INVALID');
  if (!core) profiles.profiles.forEach(entry => assertProfileRequirements(entry.expected));
  const profileHash = canonicalHash(profiles);
  const localGate = { targetHash: liveValidationTargetSha256(target), artifactAttestationSha256: artifact.attestationSha256,
    profileHash, commitSha: args.commitSha, controllerRevision: git.head, limits: args.limits,
    profile: args.profile, modelIds: target.models.map(model => model.id), treeSha: artifact.treeSha, compiledSha256: artifact.compiledSha256,
    artifactAuthority: args.operatorBootstrap ? 'operator_bootstrap' : 'github_actions',
    ...(captureCoreFailures ? { captureCoreFailures } : {}),
    ...(core ? { coreBudget, executionPath: 'core-trinity-stateless', durableJobStatus: 'not_run' } : {}) };
  if (daemon) requireController(git.head === args.commitSha, 'LIVE_VALIDATION_DAEMON_CHECKOUT_MISMATCH');
  const daemonDriver = daemon
    ? (dependencies.resolveDaemonDriver ?? resolveLiveValidationDaemonDriver)({ root, python: args.windowsPython })
    : undefined;
  if (!args.execute) return { version: SUMMARY_VERSION, status: 'PASS', code: 'LIVE_VALIDATION_OFFLINE_PREFLIGHT_PASS',
    paidProviderEnabled: false, infrastructureMutation: false, ...localGate };
  if (!args.operatorBootstrap) requireController(environment.WORKFLOW_RUN_ATTEMPT === '1', 'LIVE_VALIDATION_RERUN_FORBIDDEN');
  const githubGate = await assertLiveValidationGitHubGate({ github: createGitHub(), args, artifact, environment, git });
  requireController(!existsSync(stateFile), 'LIVE_VALIDATION_RUN_REPLAY_FORBIDDEN');
  const railway = createRailway(); let runtime;
  const state = { version: STATE_VERSION, targetHash: localGate.targetHash, prNumber: args.prNumber, commitSha: args.commitSha,
    runId: canonicalHash({ targetHash: localGate.targetHash, artifactAttestationSha256: artifact.attestationSha256 }).slice(0, 32),
    runtimeDeploymentId: null, runtimeCreated: false, runtimeDeployAttempted: false,
    runStarted: false, completed: false, cleanupComplete: false };
  const writeState = value => protectedWrite(stateFile, value);
  protectedWrite(stateFile, state, { exclusive: true });
  const started = now(); let deadline = started + 1_200_000; // Deployment has a separate, unpaid deadline.
  const checkDeadline = () => requireController(now() < deadline && !dependencies.signal?.aborted, 'LIVE_VALIDATION_DEADLINE_EXCEEDED');
  const runJson = (route, options = {}) => { checkDeadline(); return serviceJson(runtime, route,
    { ...options, headers: { 'x-arcanos-source-commit': args.commitSha, 'x-arcanos-deployment-id': state.runtimeDeploymentId, ...options.headers },
      timeoutMs: Math.min(options.timeoutMs ?? CONTROL_TIMEOUT_MS, deadline - now()) }); };
  let summary; let cleanup; let runtimeIdentity; let plan; let actualUsage; const cases = [];
  try {
    checkDeadline(); const before = normalizeLiveValidationInventory(target, await railway.inventory(target), { phase: 'predeploy' });
    requireController(before.instances[0].activeDeployments?.length === 0, 'LIVE_VALIDATION_RUNTIME_ALREADY_ACTIVE');
    testToken = (dependencies.randomBytes ?? randomBytes)(32).toString('hex');
    if (args.restoreBindings) {
      await bindValidationRun(railway, target, testToken, (value, options) =>
        saveBindingTransaction(bindingFile, environment.RAILWAY_LIVE_VALIDATION_TOKEN, state, value, options));
    } else await railway.bindTestToken(target, testToken);
    checkDeadline();
    runtime = createRuntime();
    state.runtimeDeployAttempted = true; writeState(state); // Record intent before a request whose response can be lost.
    state.runtimeDeploymentId = await railway.deploy(target, 'runtime', args.commitSha); state.runtimeCreated = true; writeState(state);
    while (true) {
      checkDeadline(); const deployment = await railway.deployment(state.runtimeDeploymentId);
      assertLiveValidationDeployment(deployment, target, 'runtime', args.commitSha, { successful: false });
      if (deployment.status === 'SUCCESS') { assertLiveValidationDeployment(deployment, target, 'runtime', args.commitSha); break; }
      requireController(!['FAILED', 'CRASHED', 'REMOVED', 'CANCELED'].includes(deployment.status), 'LIVE_VALIDATION_DEPLOYMENT_FAILED');
      await sleep(Math.min(3_000, Math.max(1, deadline - now())));
    }
    const observed = normalizeLiveValidationInventory(target, await railway.inventory(target));
    requireController(observed.instances[0].activeDeployments?.length === 1
      && observed.instances[0].activeDeployments[0].id === state.runtimeDeploymentId, 'LIVE_VALIDATION_ACTIVE_DEPLOYMENT_MISMATCH');
    const ready = await runJson('/ready');
    runtimeIdentity = assertReady(ready, target, 'runtime', args.commitSha, state.runtimeDeploymentId, artifact);
    const freshGate = await assertLiveValidationGitHubGate({ github: createGitHub(), args, artifact, environment, git });
    requireController(freshGate.baseSha === githubGate.baseSha, 'LIVE_VALIDATION_PR_BASE_MOVED');
    checkDeadline(); const paidStarted = now(); deadline = paidStarted + args.limits.durationMs;
    // Use the authenticated runtime's clock for its deadline. Readiness and revalidation time
    // count against that window, while the controller still caps its own elapsed run time.
    const runtimeTimeMs = ready.readiness.runtimeTimeMs ?? paidStarted;
    plan = { runId: state.runId, prNumber: args.prNumber, commitSha: args.commitSha,
      runtimeDeploymentId: state.runtimeDeploymentId, profileHash,
      expiresAtMs: runtimeTimeMs + args.limits.durationMs, paidAuthorized: true,
      ...(captureCoreFailures ? { captureCoreFailures } : {}) };
    state.runStarted = true; writeState(state); // Cleanup covers a partially delivered activation.
    const admitted = await runJson('/runs', { method: 'POST', body: plan });
    requireController(admitted.admitted === true && admitted.runId === state.runId, 'LIVE_VALIDATION_RUNTIME_ADMISSION_FAILED');
    let priorUsage = sanitizeLiveValidationUsage(await runJson('/usage'), { plan, target }); actualUsage = priorUsage;
    if (core) requireController(priorUsage.status === 'active'
      && ['workflows', 'requests', 'providerCalls', 'generationCalls', 'auditCalls', 'reservedSpendMicroUsd']
        .every(key => priorUsage[key] === 0), 'LIVE_VALIDATION_ACTUAL_PROVIDER_USAGE_FAILED');
    const retainFailure = (entry, observedCase, failureEvidence) => {
      const failureArtifactSha256 = canonicalHash(failureEvidence);
      protectedWrite(path.join(directory, entry.id + '.failure.private.json'), { runId: state.runId, caseId: entry.id,
        sourceCommit: args.commitSha, runtimeIdentity, profileHash, failureCode: observedCase.failureCode, failureEvidence,
        failureArtifactSha256 }, { exclusive: true });
      observedCase.failureArtifactSha256 = failureArtifactSha256;
    };
    const executeCase = async (entry, signal = dependencies.signal) => {
      const response = await runJson('/acceptance', { method: 'POST', body: { runId: state.runId, caseId: entry.id, input: entry.input },
        headers: authHeaders(plan, runtimeIdentity), signal, timeoutMs: LIVE_VALIDATION_ACCEPTANCE_TRANSPORT_TIMEOUT_MS });
      const observedCase = { caseId: entry.id, status: 'FAILED', runtimeClaimedPass: response.profilePassed === true }; cases.push(observedCase);
      if (core) {
        requireController(response.caseId === entry.id && typeof response.profilePassed === 'boolean' && response.productionChanged === false
          && response.durableWrites === 0 && response.playerPersistence === 0
          && canonicalHash(identityFields(response.identity)) === canonicalHash(runtimeIdentity), 'LIVE_VALIDATION_PROFILE_FAILED');
        observedCase.failureCode = LIVE_VALIDATION_CORE_FAILURE_CODES.includes(response.failureCode) ? response.failureCode : null;
        observedCase.observation = projectLiveValidationCoreObservation(response.observation, entry, target);
        observedCase.providerWorkflowPassed = response.providerWorkflowPassed === true;
        requireController(captureCoreFailures || response.failureEvidence === undefined, 'LIVE_VALIDATION_CORE_FAILURE_EVIDENCE_INVALID');
        const completedSemantics = response.profilePassed || observedCase.providerWorkflowPassed
          && observedCase.failureCode === 'CORE_VALIDATION_CRITERIA_FAILED'
          && observedCase.observation?.checks.authorityModel && observedCase.observation?.checks.requiredModelStages;
        requireController(completedSemantics, 'LIVE_VALIDATION_PROFILE_FAILED');
        const rawUsage = await runJson('/usage');
        const usage = sanitizeLiveValidationUsage(rawUsage, { plan, target });
        const { privateAnswer, diagnosticEvidence, failureEvidence, ...caseEvidence } = projectLiveValidationCoreCase(response, { entry, target,
          usageBefore: priorUsage, usageAfter: usage, rawUsage, secrets: [testToken] });
        if (failureEvidence) retainFailure(entry, observedCase, failureEvidence);
        if (diagnostic) {
          protectedWrite(path.join(directory, entry.id + '.diagnostic.private.json'), { runId: state.runId, caseId: entry.id,
            sourceCommit: args.commitSha, runtimeIdentity, profileHash, diagnosticEvidence,
            diagnosticSha256: caseEvidence.diagnosticArtifactSha256 });
        } else if (response.profilePassed && !daemon) {
          protectedWrite(path.join(directory, entry.id + '.private.json'), { runId: state.runId, caseId: entry.id,
            sourceCommit: args.commitSha, runtimeIdentity, profileHash, answer: privateAnswer,
            answerSha256: caseEvidence.answerArtifactSha256 });
        }
        if (response.profilePassed && (!diagnostic || caseEvidence.diagnosticContextPassed)
          && caseEvidence.replacementClearPassed !== false) observedCase.status = 'PASS';
        Object.assign(observedCase, caseEvidence);
        priorUsage = usage; actualUsage = usage;
        if (daemon) requireController(observedCase.status === 'PASS', 'LIVE_VALIDATION_PROFILE_FAILED');
        return privateAnswer;
      }
      Object.assign(observedCase, projectLiveValidationGamingEvidence(response, runtimeIdentity));
      requireController(response.caseId === entry.id && response.profilePassed === true && response.productionChanged === false
        && response.durableWrites === 0 && canonicalHash(identityFields(response.identity)) === canonicalHash(runtimeIdentity), 'LIVE_VALIDATION_PROFILE_FAILED');
      assertLiveValidationGamingEvidence(observedCase, entry);
      const usage = sanitizeLiveValidationUsage(await runJson('/usage'), { plan, target });
      const actualCaseUsage = projectLiveValidationGamingUsage(usage, priorUsage, entry, profiles);
      if (entry.expected.outcome === 'accepted') {
        const answer = validateLiveValidationPrivateAnswer(response.privateAnswer,
          { evidence: observedCase.evidence, observation: observedCase.observation, secrets: [testToken] });
        const answerFile = entry.caseId === LIVE_VALIDATION_CONVERSATIONAL_CASE_ID
          ? 'conversational-answer.private.json' : 'accepted-answer.private.json';
        protectedWrite(path.join(directory, answerFile), { runId: state.runId,
          caseId: entry.id, sourceCommit: args.commitSha, runtimeIdentity, profileHash, ...answer });
        observedCase.answerArtifactSha256 = canonicalHash(answer);
      } else requireController(response.privateAnswer === undefined, 'LIVE_VALIDATION_PRIVATE_ANSWER_INVALID');
      Object.assign(observedCase, { status: 'PASS', actualUsage: actualCaseUsage }); priorUsage = usage; actualUsage = usage;
    };
    let daemonEvidence;
    if (daemon) {
      daemonEvidence = await exerciseLiveValidationDaemon({ profiles: profiles.profiles, executeCase, signal: dependencies.signal,
        runDriver: (input, options) => (dependencies.runDaemonDriver ?? runNativeLiveValidationDaemon)(daemonDriver, input, options) });
    } else {
      for (const entry of profiles.profiles) await executeCase(entry);
    }
    requireController(priorUsage.workflows === profiles.profiles.length, 'LIVE_VALIDATION_WORKFLOW_COUNT_FAILED'); state.completed = true; writeState(state);
    const passed = cases.every(entry => entry.status === 'PASS');
    const code = passed ? 'LIVE_VALIDATION_ACCEPTANCE_PASS'
      : diagnostic && cases.some(entry => entry.diagnosticContextPassed === false)
        ? 'LIVE_VALIDATION_CORE_DIAGNOSTIC_CONTEXT_FAILED' : 'LIVE_VALIDATION_CORE_SEMANTIC_CASE_FAILED';
    summary = { version: SUMMARY_VERSION, status: passed ? 'PASS' : 'FAILED', code, ...localGate,
      runId: state.runId, prNumber: args.prNumber, runtimeIdentity, cases, actualUsage, ...(daemonEvidence ? { daemonEvidence } : {}), productionChanged: false, durableWrites: 0,
      paidElapsedMs: Math.max(0, now() - paidStarted), elapsedMs: Math.max(0, now() - started) };
  } catch (error) {
    let usageReadback = 'unavailable';
    if (plan && state.runStarted) try { actualUsage = sanitizeLiveValidationUsage(await serviceJson(runtime, '/usage', { headers: authHeaders(plan, runtimeIdentity) }), { plan, target }); usageReadback = 'PASS'; } catch { /* Preserve original failure. */ }
    const driverFailureCode = daemon ? liveValidationDaemonFailureCode(error) : undefined;
    summary = { version: SUMMARY_VERSION, status: cases.length > 0 ? 'FAILED' : 'BLOCKED', code: safeCode(error), ...localGate,
      runId: state.runId, prNumber: args.prNumber, elapsedMs: Math.max(0, now() - started), observedCases: cases,
      ...(runtimeIdentity ? { runtimeIdentity } : {}), ...(actualUsage ? { actualUsage } : {}),
      ...(driverFailureCode ? { driverFailureCode } : {}),
      ...(error instanceof LiveValidationControllerError && error.admissionFailure ? { admissionFailure: error.admissionFailure } : {}),
      usageReadback };
  } finally {
    cleanup = await cleanupLiveValidationRun({ target, args, state, railway, runtime, writeState, now, sleep });
    if (args.restoreBindings) cleanup = await restoreBindings(cleanup, state, railway);
    protectedWrite(path.join(directory, 'cleanup-summary.json'), cleanup);
  }
  if (cleanup.status !== 'PASS' && summary.status === 'PASS') { summary.status = 'BLOCKED'; summary.code = 'LIVE_VALIDATION_CLEANUP_BLOCKED'; }
  if (args.restoreBindings) {
    summary.scope = 'RAILWAY_LIVE_OPENAI';
    if (githubGate.artifactAuthority === 'github_actions') summary.hostedOfflineGate = { status: 'PASS',
      workflowRunId: githubGate.workflowRunId, offlineJobId: githubGate.offlineJobId };
    try {
      const current = await createGitHub().get('/repos/pbjustin/Arcanos/pulls/' + args.prNumber);
      requireController(current.state === 'open' && current.head?.sha === args.commitSha
        && current.head?.repo?.full_name === 'pbjustin/Arcanos' && current.base?.repo?.full_name === 'pbjustin/Arcanos'
        && current.base?.ref === 'main', 'LIVE_VALIDATION_PR_HEAD_GATE_FAILED');
      requireController(current.base.sha === githubGate.baseSha, 'LIVE_VALIDATION_PR_BASE_MOVED');
      summary.currentHead = 'CURRENT';
    } catch (error) {
      summary.currentHead = ['LIVE_VALIDATION_PR_HEAD_GATE_FAILED', 'LIVE_VALIDATION_PR_BASE_MOVED'].includes(error.code) ? 'MOVED' : 'UNVERIFIED';
      if (summary.status === 'PASS') { summary.status = 'BLOCKED'; summary.code = safeCode(error); }
    }
  }
  summary.cleanup = cleanup;
  if (publicEvidenceContainsSession(summary, [testToken].filter(value => typeof value === 'string'))) {
    summary = { version: SUMMARY_VERSION, status: 'FAILED', code: 'LIVE_VALIDATION_EVIDENCE_SECRET_REJECTED', ...localGate, runId: state.runId, prNumber: args.prNumber, cleanup };
  }
  protectedWrite(path.join(directory, 'acceptance-summary.json'), summary); return { ...summary, evidenceSha256: canonicalHash(summary) };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const abort = new AbortController(); const cancel = () => abort.abort(); process.once('SIGINT', cancel); process.once('SIGTERM', cancel);
  try {
    const result = await runLiveValidationController(process.argv.slice(2), { signal: abort.signal });
    console.log(JSON.stringify({ status: result.status, code: result.code, evidenceSha256: result.evidenceSha256 ?? canonicalHash(result) }));
    if (result.status !== 'PASS') process.exitCode = 1;
  } catch (error) { console.error(JSON.stringify({ status: 'BLOCKED', code: safeCode(error) })); process.exitCode = 1; }
  finally { process.removeListener('SIGINT', cancel); process.removeListener('SIGTERM', cancel); }
}
