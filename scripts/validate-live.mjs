import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { closeSync, existsSync, lstatSync, mkdirSync, mkdtempSync, openSync, readFileSync, realpathSync, rmSync,
  unlinkSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { createValidationBuildManifest, validationHash } from './live-validation-bootstrap.mjs';
import { createLiveValidationGitHubApi, liveValidationTargetSha256, readTrustedOperatorFile, readTrustedRunnerGitState,
  resolveLiveValidationSelection, runLiveValidationController } from './live-validation-controller.mjs';
import { validateLiveValidationTarget } from './live-validation-target.mjs';
import { readLiveValidationCredential } from './live-validation-credential.mjs';
import { isLiveValidationDaemonProfile } from './live-validation-core-policy.mjs';
import { resolveLiveValidationDaemonDriver } from './live-validation-daemon-client.mjs';
import { createHostedCandidateCommand } from './live-validation-hosted-sandbox.mjs';
import { readLiveValidationProfiles } from './live-validation-profiles.mjs';
import { LIVE_VALIDATION_METADATA_DIAGNOSTIC_CODES } from './live-validation-provider.mjs';
import { selectUniversalValidation, universalOfflineEnvironment, UNIVERSAL_PROFILES } from './live-validation-universal-policy.mjs';
import { readProductionBuildIdentity } from './production-build-identity.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const REPO_API = '/repos/pbjustin/Arcanos';
const SHA = /^(?!0{40}$)[a-f0-9]{40}$/u;
const HASH = /^[a-f0-9]{64}$/u;
const SAFE_CODE = /^LIVE_VALIDATION_[A-Z0-9_]+$/u;

function requireUniversal(condition, code) {
  if (!condition) throw Object.assign(new Error(code), { code });
}

const errorCode = error => SAFE_CODE.test(error?.code ?? '') ? error.code : 'LIVE_VALIDATION_UNIVERSAL_BLOCKED';
const isPositiveInteger = value => /^[1-9][0-9]*$/u.test(value ?? '') && Number.isSafeInteger(Number(value));
const bytesHash = bytes => createHash('sha256').update(bytes).digest('hex');

export function parseUniversalLiveArguments(argv) {
  const args = { domains: [], profiles: [] };
  const fields = { '--pr': 'prNumber', '--commit-sha': 'commitSha', '--target': 'target', '--domain': 'domains',
    '--profile': 'profiles', '--candidate-dir': 'candidateDirectory', '--evidence-dir': 'evidenceDirectory',
    '--target-file': 'targetFile', '--windows-python': 'windowsPython', '--authorize-plan': 'authorization',
    '--max-spend-micro-usd': 'maxSpendMicroUsd', '--max-provider-requests': 'maxRequests',
    '--operator-artifacts-dir': 'operatorArtifactsDirectory', '--hosted-artifact': 'hostedArtifact' };
  const switches = { '--offline-only': 'offlineOnly', '--plan-only': 'planOnly', '--rehearse': 'rehearse',
    '--local-key-stdin': 'localKeyStdin', '--hosted-offline-sandbox': 'hostedOfflineSandbox' };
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
  requireUniversal(isPositiveInteger(args.prNumber) && ['local', 'railway', 'both'].includes(args.target)
    && (!args.commitSha || SHA.test(args.commitSha)) && (!args.authorization || HASH.test(args.authorization))
    && !(args.offlineOnly && args.planOnly) && !(args.authorization && (args.offlineOnly || args.planOnly))
    && (!args.rehearse || args.offlineOnly) && (!args.localKeyStdin || args.authorization && args.target !== 'railway')
    && !(args.hostedArtifact && args.operatorArtifactsDirectory), 'LIVE_VALIDATION_UNIVERSAL_ARGUMENT_INVALID');
  args.prNumber = Number(args.prNumber);
  for (const field of ['domains', 'profiles']) {
    if (typeof args[field] === 'string') args[field] = args[field].split(',');
    requireUniversal(args[field].every(value => /^[a-z][a-z0-9-]*$/u.test(value))
      && new Set(args[field]).size === args[field].length, 'LIVE_VALIDATION_UNIVERSAL_ARGUMENT_INVALID');
  }
  for (const field of ['targetFile', 'candidateDirectory', 'evidenceDirectory', 'windowsPython', 'operatorArtifactsDirectory', 'hostedArtifact']) {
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

function publicGitHub(fetchImplementation = globalThis.fetch) {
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

async function runOfflineGates({ gates, candidate, root, commitSha, environment, signal, windowsPython, hostedSandbox, run = runProcess }) {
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
      let invocation = gate.runner === 'node' ? [process.execPath, gate.args]
        : gate.runner === 'npm' ? npmInvocation(gate.args, environment)
          : [gate.runner === 'python' ? windowsPython ?? 'python' : gate.runner, gate.args];
      let commandEnv = env;
      if (hostedSandbox) {
        if (gate.cwd === 'trusted') {
          requireUniversal(gate.id === 'backend-evaluation', 'LIVE_VALIDATION_HOSTED_INVOCATION_INVALID');
          Object.assign(env, { ARCANOS_HOSTED_OFFLINE_SANDBOX: '1',
            ...(environment.RUNNER_TOOL_CACHE ? { RUNNER_TOOL_CACHE: environment.RUNNER_TOOL_CACHE } : {}) });
        } else {
          const command = createHostedCandidateCommand({ candidateRoot: candidate, scratchDirectory: scratch,
            executable: invocation[0], args: invocation[1], environment: env });
          invocation = [command.executable, command.args];
          commandEnv = command.env;
        }
      }
      const { observation, ...result } = await run(...invocation, { cwd, env: commandEnv, signal,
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
  if (job.target === 'local' && policy?.models) return { profile: job.profile, models: policy.models, limits: job.limits };
  if (!base) return undefined;
  const { profile: _profile, captureCoreFailures: _capture, ...coordinates } = base;
  return validateLiveValidationTarget(policy?.models
    ? { ...coordinates, profile: job.profile, models: policy.models, limits: job.limits }
    : { ...coordinates, ...(job.domain === 'core' ? { profile: job.profile } : {}), limits: job.limits });
}

function assertCandidateHasNoLocalSettings(candidate) {
  const configNames = ['.env', '.env.local', '.env.test', '.env.test.local', '.env.development',
    '.env.development.local', '.env.production', '.env.production.local', '.envrc'];
  requireUniversal(['', 'daemon-python', 'workers', 'arcanos-ai-runtime'].every(directory =>
    configNames.every(name => !existsSync(path.join(candidate, directory, name)))), 'LIVE_VALIDATION_CANDIDATE_LOCAL_SETTINGS_FORBIDDEN');
}

function readHostedCandidateGitState(candidate, environment) {
  const scratch = mkdtempSync(path.join(realpathSync(tmpdir()), 'arcanos-hosted-git-'));
  try {
    return readTrustedRunnerGitState(candidate, (executable, args, options) => {
      const command = createHostedCandidateCommand({ candidateRoot: candidate, scratchDirectory: scratch, executable,
        args: ['--no-optional-locks', '--no-replace-objects', '-c', 'core.hooksPath=/dev/null', ...args],
        environment: { ...environment, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null', GIT_TERMINAL_PROMPT: '0' } });
      const result = spawnSync(command.executable, command.args, { ...options, cwd: scratch, env: command.env,
        stdio: ['ignore', 'pipe', 'ignore'] });
      requireUniversal(result.status === 0 && !result.error, 'LIVE_VALIDATION_TRUSTED_CHECKOUT_INVALID');
      return result.stdout;
    });
  } finally {
    rmSync(scratch, { recursive: true });
  }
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

function railwayArguments(args, job, pr, targetFile, artifactFile, directory) {
  const { maxSpendMicroUsd, maxRequests, maxWorkflows, durationMs } = job.limits;
  return [
    ...(args.hostedArtifact ? [] : ['--operator-bootstrap']),
    '--restore-bindings', '--target-file', targetFile, '--artifact-attestation-file', artifactFile,
    '--pr-number', String(pr.prNumber), '--commit-sha', pr.commitSha, '--expected-base-sha', pr.baseSha, '--profile', job.profile,
    '--max-spend-micro-usd', String(maxSpendMicroUsd), '--max-provider-requests', String(maxRequests),
    '--max-workflows', String(maxWorkflows), '--duration-ms', String(durationMs), '--evidence-dir', directory,
    ...(args.windowsPython && job.profile === 'daemon-windows' ? ['--windows-python', args.windowsPython] : []),
  ];
}

function claimPaidPlan(planSha256, directory = path.join(homedir(), '.arcanos-live-validation-claims')) {
  try { mkdirSync(directory, { mode: 0o700 }); } catch (error) { if (error.code !== 'EEXIST') throw error; }
  const stat = lstatSync(directory);
  requireUniversal(stat.isDirectory() && !stat.isSymbolicLink()
    && (process.platform === 'win32' || (stat.mode & 0o077) === 0 && stat.uid === process.getuid()),
  'LIVE_VALIDATION_CLAIM_DIRECTORY_UNSAFE');
  // The digest in the marker name is sufficient, so exclusive creation needs no payload write.
  try { writeFileSync(path.join(directory, planSha256 + '.claim'), '', { flag: 'wx', mode: 0o600 }); }
  catch (error) {
    requireUniversal(error.code !== 'EEXIST', 'LIVE_VALIDATION_RUN_REPLAY_FORBIDDEN');
    throw error;
  }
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
  const markdown = ['# ARCANOS live validation', '', `PR #${report.prNumber} at \`${report.commitSha}\`.`, '',
    `Target **${report.target}**. Recommendation **${report.mergeRecommendation}**.`, '',
    `Plan SHA-256 \`${report.planSha256}\`.`, '',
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
        ...(receipt?.scope ? [`  - Evidence scope ${receipt.scope}.`] : []),
        ...(Number.isFinite(receipt?.elapsedMs) ? [`  - Elapsed ${receipt.elapsedMs} ms.`] : []),
        ...(usage ? [`  - Usage ${usage.requests ?? 'unavailable'} requests, ${usage.observedSpendMicroUsd ?? 'unavailable'} microUSD estimated.`] : []),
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
  const args = parseUniversalLiveArguments(argv);
  const root = dependencies.repositoryRoot ?? ROOT;
  const environment = dependencies.environment ?? process.env;
  const hosted = Boolean(args.hostedArtifact);
  requireUniversal(!hosted || environment.GITHUB_ACTIONS === 'true' && environment.WORKFLOW_RUN_ATTEMPT === '1'
    && args.target === 'railway' && !!args.commitSha && args.profiles.length === 1 && !args.candidateDirectory
    && !args.offlineOnly, 'LIVE_VALIDATION_HOSTED_INVOCATION_INVALID');
  requireUniversal(Boolean(environment.GITHUB_ACTIONS === 'true' && args.offlineOnly) === Boolean(args.hostedOfflineSandbox)
    && (!args.hostedOfflineSandbox || process.platform === 'linux' && args.candidateDirectory
      && args.commitSha && !args.rehearse && !args.windowsPython), 'LIVE_VALIDATION_HOSTED_INVOCATION_INVALID');
  const readFile = dependencies.readOperatorFile ?? readTrustedOperatorFile;
  const github = dependencies.github ?? (environment.GITHUB_TOKEN
    ? createLiveValidationGitHubApi({ token: environment.GITHUB_TOKEN }) : publicGitHub());
  const pr = await inspectUniversalPr(github, args, { signal: dependencies.signal });
  let currentHead = 'UNVERIFIED';
  const assertCurrentHead = async (requestSignal = dependencies.signal) => {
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
  const candidateGitState = dependencies.readGitState ?? (args.hostedOfflineSandbox
    ? directory => readHostedCandidateGitState(directory, environment) : readTrustedRunnerGitState);
  let controllerRevision = null;
  try { controllerRevision = gitState(root).head; } catch { /* A dirty controller can only plan provider-free. */ }
  if (candidate) {
    requireUniversal(candidateGitState(candidate).head === pr.commitSha, 'LIVE_VALIDATION_CANDIDATE_SHA_MISMATCH');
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
  const readConfiguration = dependencies.readOperatorFile ?? (process.platform === 'win32'
    ? (file, checkout) => {
      const stat = lstatSync(file);
      requireUniversal(stat.isFile() && !stat.isSymbolicLink() && stat.size > 0 && stat.size <= 2 * 1024 * 1024
        && relativeIsOutside(realpathSync(checkout), realpathSync(file)), 'LIVE_VALIDATION_OPERATOR_FILE_UNSAFE');
      return readFileSync(file, 'utf8');
    } : readTrustedOperatorFile);
  const baseTarget = args.targetFile ? validateLiveValidationTarget(JSON.parse(readConfiguration(args.targetFile, root))) : undefined;
  const offlineRequested = args.offlineOnly || !!args.authorization && !hosted;
  const createManifest = dependencies.createManifest ?? readLocalArtifact;
  const railwayRunner = dependencies.runRailway ?? runLiveValidationController;
  const offline = hosted ? [{ id: 'github-exact-candidate-offline', status: 'NOT_RUN', code: 'LIVE_VALIDATION_AWAITING_HOSTED_PROVENANCE' }]
    : offlineRequested
    ? await runOfflineGates({ gates: selection.offlineGates, candidate, root, commitSha: pr.commitSha, environment,
      windowsPython: args.windowsPython, hostedSandbox: args.hostedOfflineSandbox,
      signal: dependencies.signal, run: dependencies.runProcess })
    : selection.offlineGates.map(gate => ({ id: gate.id, status: 'NOT_RUN', code: 'LIVE_VALIDATION_PLAN_ONLY',
      requirements: gate.prerequisites }));
  offline.unshift(...preparation);
  const verifiesLocal = candidate && !args.hostedOfflineSandbox
    && selection.executions.some(job => job.status === 'PLANNED' && job.target === 'local');
  let localArtifact;
  let artifactCode;
  if (verifiesLocal && (dependencies.createManifest || existsSync(path.join(candidate, 'dist')))) {
    try { localArtifact = createManifest(candidate, pr.commitSha); }
    catch (error) { artifactCode = errorCode(error); }
  }
  const planned = selection.executions.map(selected => {
    if (selected.status !== 'PLANNED') return selected;
    const job = hosted && baseTarget ? { ...selected, limits: baseTarget.limits } : selected;
    const target = executionTarget(baseTarget, job);
    const profileHash = validationHash(readLiveValidationProfiles(root, job.profile));
    const artifactFile = job.target === 'railway' ? args.hostedArtifact ?? (args.operatorArtifactsDirectory
      ? path.join(args.operatorArtifactsDirectory, job.profile + '.json') : undefined) : undefined;
    const artifactSha256 = artifactFile ? bytesHash(readFile(artifactFile, root))
      : job.target === 'local' && localArtifact ? validationHash(localArtifact) : null;
    return { ...job, requirements: [...job.requirements, ...(job.target === 'railway'
      ? ['posix-controller', 'sealed-validation-provider-key', hosted ? 'protected-workflow-artifact' : 'operator-bootstrap-attestation']
      : ['clean-candidate-build', 'dedicated-key-stdin'])], profileHash, artifactSha256,
      targetHash: target ? (job.target === 'local' ? validationHash(target) : liveValidationTargetSha256(target)) : null,
      modelIds: target ? target.models.map(model => model.id) : [] };
  });
  const envelope = aggregateLiveLimits(planned);
  const planSha256 = validationHash({ prNumber: pr.prNumber, commitSha: pr.commitSha, baseSha: pr.baseSha,
    controllerRevision, target: args.target, domains: selection.domains, executions: planned, envelope });
  const results = planned.map(job => job.status === 'PLANNED'
    ? { ...job, status: 'NOT_RUN', code: job.target === 'local' && artifactCode || 'LIVE_VALIDATION_PAID_NOT_AUTHORIZED' } : { ...job });
  const rehearsalSupported = !args.rehearse || planned.some(job => job.status === 'PLANNED' && job.target === 'local');
  let code = 'LIVE_VALIDATION_PLAN_READY';
  let credential;
  // Keep both exclusive handles so a concurrent run cannot take either report path.
  const reportFiles = reserveReport(directory);
  try {
    await assertCurrentHead();
    requireUniversal(!preparationCode, preparationCode);
    if (offlineRequested) code = offline.length > 0 && offline.some(gate => gate.status === 'PASS')
      ? 'LIVE_VALIDATION_OFFLINE_COMPLETE' : 'LIVE_VALIDATION_OFFLINE_GATE_FAILED';
    if (args.rehearse) {
      requireUniversal(rehearsalSupported, 'LIVE_VALIDATION_REHEARSAL_LOCAL_JOB_REQUIRED');
      for (const [index, job] of planned.entries()) {
        if (job.status !== 'PLANNED' || job.target !== 'local') continue;
        const target = executionTarget(baseTarget, job);
        requireUniversal(target && localArtifact, 'LIVE_VALIDATION_REHEARSAL_PREREQUISITE_REQUIRED');
        const jobDirectory = path.join(directory, job.target + '-' + job.profile);
        mkdirSync(jobDirectory, { mode: 0o700 });
        const local = dependencies.runLocal ?? (await import('./live-validation-local.mjs')).runLocalLiveValidation;
        const receipt = await local({ repositoryRoot: candidate, controllerRoot: root, commitSha: pr.commitSha,
          prNumber: pr.prNumber, target, profile: job.profile, artifact: localArtifact, profileHash: job.profileHash,
          evidenceDirectory: jobDirectory, windowsPython: args.windowsPython, rehearse: true, signal: dependencies.signal });
        results[index] = { ...results[index], status: receipt.status === 'PASS' ? 'REHEARSED' : receipt.status, code: receipt.code, receipt };
      }
    }
    if (args.authorization) {
      requireUniversal(planned.some(job => job.status === 'PLANNED') && args.authorization === planSha256
        && args.maxSpendMicroUsd >= envelope.maxSpendMicroUsd && args.maxRequests >= envelope.maxRequests,
      'LIVE_VALIDATION_AGGREGATE_AUTHORIZATION_REQUIRED');
      requireUniversal(hosted || offline.some(gate => gate.status === 'PASS') && offline.every(gate => gate.status === 'PASS'
        || gate.status === 'NOT_RUN' && gate.optional), 'LIVE_VALIDATION_OFFLINE_GATE_FAILED');
      const trusted = gitState(root);
      requireUniversal(trusted.clean === true && trusted.head === controllerRevision && (environment.GITHUB_ACTIONS
        ? environment.WORKFLOW_RUN_ATTEMPT === '1' && trusted.head === environment.CONTROLLER_REVISION
        : SHA.test(trusted.head ?? '')), 'LIVE_VALIDATION_TRUSTED_CHECKOUT_INVALID');
      const jobs = [];
      for (const [index, job] of planned.entries()) {
        if (job.status !== 'PLANNED') continue;
        const target = executionTarget(baseTarget, job);
        requireUniversal(target && job.artifactSha256, 'LIVE_VALIDATION_PAID_PREREQUISITE_REQUIRED');
        const jobDirectory = path.join(directory, job.target + '-' + job.profile);
        mkdirSync(jobDirectory, { mode: 0o700 });
        if (job.target === 'local') {
          requireUniversal(candidate && localArtifact && !environment.GITHUB_ACTIONS && args.localKeyStdin,
            'LIVE_VALIDATION_LOCAL_CREDENTIAL_REQUIRED');
          const windowsPython = isLiveValidationDaemonProfile(job.profile)
            ? resolveLiveValidationDaemonDriver({ root: realpathSync(candidate), python: args.windowsPython }).interpreter
            : args.windowsPython;
          const local = dependencies.runLocal ?? (await import('./live-validation-local.mjs')).runLocalLiveValidation;
          jobs.push({
            index,
            assertArtifact: () => requireUniversal(validationHash(createManifest(candidate, pr.commitSha)) === job.artifactSha256,
              'LIVE_VALIDATION_ARTIFACT_DIGEST_MISMATCH'),
            run: () => local({ repositoryRoot: candidate, controllerRoot: root, commitSha: pr.commitSha,
              prNumber: pr.prNumber, target, profile: job.profile, artifact: localArtifact, profileHash: job.profileHash,
              evidenceDirectory: jobDirectory, windowsPython, paidAuthorized: true,
              signal: dependencies.signal, assertCurrentHead,
              readCredential: () => Buffer.isBuffer(credential) ? Buffer.from(credential) : credential }),
          });
        } else {
          requireUniversal((dependencies.platform ?? process.platform) !== 'win32', 'LIVE_VALIDATION_RAILWAY_POSIX_CONTROLLER_REQUIRED');
          requireUniversal(typeof environment.RAILWAY_LIVE_VALIDATION_TOKEN === 'string' && typeof environment.GITHUB_TOKEN === 'string'
            && (!!args.hostedArtifact === !!environment.GITHUB_ACTIONS), 'LIVE_VALIDATION_RAILWAY_PREREQUISITE_REQUIRED');
          const targetFile = path.join(jobDirectory, 'target.private.json');
          writeFileSync(targetFile, JSON.stringify(target), { flag: 'wx', mode: 0o600 });
          const artifactFile = args.hostedArtifact ?? path.join(args.operatorArtifactsDirectory, job.profile + '.json');
          const command = railwayArguments(args, job, pr, targetFile, artifactFile, jobDirectory);
          const settings = { environment: { ...environment,
            LIVE_VALIDATION_ARTIFACT_DIRECTORY: args.operatorArtifactsDirectory ?? environment.LIVE_VALIDATION_ARTIFACT_DIRECTORY },
          repositoryRoot: root, signal: dependencies.signal };
          const assertArtifact = () => requireUniversal(bytesHash(readFile(artifactFile, root)) === job.artifactSha256,
            'LIVE_VALIDATION_ARTIFACT_DIGEST_MISMATCH');
          assertArtifact();
          const preflight = await railwayRunner(command, settings);
          requireUniversal(preflight.status === 'PASS' && preflight.profileHash === job.profileHash
            && preflight.targetHash === job.targetHash, 'LIVE_VALIDATION_ARTIFACT_PREFLIGHT_FAILED');
          jobs.push({ index, assertArtifact,
            run: () => railwayRunner([...command, '--execute', '--allow-paid-provider'], settings) });
        }
      }
      if (args.localKeyStdin) credential = await (dependencies.readCredential ?? readLiveValidationCredential)({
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
        if (dispatchIndex === 0) (dependencies.claimPaidPlan ?? claimPaidPlan)(planSha256, dependencies.claimDirectory);
        let receipt;
        try {
          receipt = await run();
        } catch (error) {
          receipt = { status: 'BLOCKED', code: errorCode(error) };
        }
        results[index] = { ...results[index], status: receipt.status, code: receipt.code, receipt };
        if (hosted && receipt.hostedOfflineGate?.status === 'PASS') offline[0] = {
          id: 'github-exact-candidate-offline', ...receipt.hostedOfflineGate,
        };
        if (receipt.status !== 'PASS') break;
      }
      code = 'LIVE_VALIDATION_EXECUTION_COMPLETE';
    }
    await assertCurrentHead();
  } catch (error) {
    code = errorCode(error);
    if (dependencies.signal?.aborted) currentHead = 'UNVERIFIED';
  } finally { if (Buffer.isBuffer(credential)) credential.fill(0); }
  const offlinePassed = (offlineRequested || hosted) && offline.some(gate => gate.status === 'PASS')
    && offline.every(gate => gate.status === 'PASS' || gate.status === 'NOT_RUN' && gate.optional);
  const paidPassed = results.some(job => job.receipt) && results.every(job => job.status === 'PASS'
    || job.status === 'NOT_SUPPORTED' && job.reason === 'PROVIDER_FREE_PROFILE_ONLY');
  const remaining = ['Installed-plugin acceptance requires separate host evidence.', 'Production integration requires separate authorization and evidence.'];
  if (offline.some(gate => gate.evaluation?.acceptance === 'incomplete')) {
    remaining.unshift('The provider-free backend evaluation reports incomplete acceptance beyond its observed assertions.');
  }
  if (offline.some(gate => gate.status === 'NOT_RUN' && gate.optional)) remaining.unshift('Some offline checks require a different host.');
  if (results.some(job => job.status === 'PASS' && /stateless/u.test(job.receipt?.executionPath ?? ''))) {
    remaining.unshift('Durable-worker execution and MCP delivery require independent evidence.');
  }
  if (!offlinePassed) remaining.unshift('Complete the applicable offline checks.');
  if (!selection.documentationOnly && !paidPassed) remaining.unshift('Review failed, pending or unsupported profile and target coverage.');
  if (currentHead !== 'CURRENT') remaining.unshift('Revalidate acceptance against the current PR head.');
  const report = { version: 'arcanos-universal-live-validation/v1', prNumber: pr.prNumber, commitSha: pr.commitSha, baseSha: pr.baseSha,
    controllerRevision, target: args.target, currentHead, code, domains: selection.domains, documentationOnly: selection.documentationOnly,
    planSha256, envelope, offline, executions: results, remaining,
    mergeRecommendation: currentHead !== 'CURRENT' ? 'WITHHOLD_CURRENT_HEAD_ACCEPTANCE'
      : rehearsalSupported && offlinePassed && (selection.documentationOnly || paidPassed)
        ? 'READY_FOR_REQUIRED_REVIEW' : 'ACCEPTANCE_INCOMPLETE' };
  return { report, ...(candidate ? { candidateDirectory: candidate } : {}),
    ...publishReport(report, reportFiles, dependencies.writeReportFile) };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const abort = new AbortController();
  const cancel = () => abort.abort();
  process.once('SIGINT', cancel);
  process.once('SIGTERM', cancel);
  try {
    const { report, jsonFile, markdownFile, candidateDirectory } = await runUniversalLiveValidation(process.argv.slice(2), { signal: abort.signal });
    console.log(JSON.stringify({ code: report.code, commitSha: report.commitSha, baseSha: report.baseSha, planSha256: report.planSha256,
      envelope: report.envelope, jsonFile, markdownFile, candidateDirectory }));
    if (!['LIVE_VALIDATION_PLAN_READY', 'LIVE_VALIDATION_OFFLINE_COMPLETE', 'LIVE_VALIDATION_EXECUTION_COMPLETE'].includes(report.code)
      || report.offline.some(gate => ['FAILED', 'BLOCKED'].includes(gate.status))
      || report.executions.some(job => job.receipt && !['PASS', 'REHEARSED'].includes(job.status))) process.exitCode = 1;
  } catch (error) {
    const code = errorCode(error);
    if (code === 'LIVE_VALIDATION_REPORT_WRITE_FAILED') {
      console.error(JSON.stringify({ status: 'BLOCKED', code, jsonFile: error.jsonFile, markdownFile: error.markdownFile,
        failedFiles: error.failedFiles }));
      if (error.recoveryReport) console.log(JSON.stringify({ status: 'BLOCKED', code, recoveryReport: error.recoveryReport }));
    } else console.error(JSON.stringify({ status: 'BLOCKED', code }));
    process.exitCode = 1;
  }
}
