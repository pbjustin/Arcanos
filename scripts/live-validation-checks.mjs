/**
 * One engine for every provider-free check, on this computer and in the hosted candidate container.
 *
 * A check is an existing command of this repository. The engine gives it an empty home and no credential, proves
 * before and after it that the candidate is still the selected revision, and never turns a skipped, empty, cancelled
 * or misattributed check into a passed one. It imports Node.js modules only, because the hosted image has no packages.
 */
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, lstatSync, mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { stripVTControlCharacters } from 'node:util';

const SAFE_CODE = /^LIVE_VALIDATION_[A-Z0-9_]+$/u;
export const PROCESS_TREE_STOP_FAILED = 'LIVE_VALIDATION_PROCESS_TREE_STOP_FAILED';
export const CANDIDATE_CHANGED = 'LIVE_VALIDATION_CANDIDATE_CHANGED';
export const CANCELLED = 'LIVE_VALIDATION_CANCELLED';
const OUTPUT_LIMIT = 2 * 1024 * 1024;

export function requireCheck(condition, code) {
  if (!condition) throw Object.assign(new Error(code), { code });
}
export const checkCode = (error, fallback = 'LIVE_VALIDATION_UNIVERSAL_BLOCKED') => SAFE_CODE.test(error?.code ?? '') ? error.code : fallback;

const OFFLINE_ENV_NAMES = new Set([
  'PATH', 'PATHEXT', 'SYSTEMROOT', 'SYSTEMDRIVE', 'WINDIR', 'COMSPEC', 'PROGRAMDATA', 'PROGRAMFILES', 'PROGRAMFILES(X86)',
  'PROGRAMW6432', 'TEMP', 'TMP', 'TMPDIR', 'LANG', 'LC_ALL', 'TZ', 'NUMBER_OF_PROCESSORS'
]);
export function universalOfflineEnvironment(source = process.env) {
  return { ...Object.fromEntries(Object.entries(source).filter(([key]) => OFFLINE_ENV_NAMES.has(key.toUpperCase()))), CI: 'true' };
}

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

/** Run one command. Its output is hashed. Only `captureJson` and `captureOutput` keep a bounded part of it in memory. */
export function runProcess(executable, args, { cwd, env, signal, captureJson = false, captureOutput = false }) {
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
    let tail = '';
    const keepTail = chunk => { if (captureOutput) tail = (tail + chunk).slice(-262_144); };
    child.stdout.on('data', chunk => {
      hash.update(chunk);
      keepTail(chunk);
      if (captureJson && (bytes += chunk.length) <= OUTPUT_LIMIT) output.push(chunk);
    });
    child.stderr.on('data', chunk => { hash.update(chunk); keepTail(chunk); });
    child.on('error', () => {});
    child.on('close', async (code, killedBy) => {
      signal?.removeEventListener('abort', abort);
      const treeStopped = await stopping;
      // Something else can end a command as well, for example the system when memory runs out. That is a failure.
      const cancelled = Boolean(signal?.aborted);
      let observation;
      if (captureJson && bytes <= OUTPUT_LIMIT) {
        try { observation = JSON.parse(Buffer.concat(output).toString('utf8')); } catch { /* Reject missing structured evidence. */ }
      }
      resolve({ status: code === 0 && !cancelled ? 'PASS' : 'FAILED', exitCode: code,
        cancelled, elapsedMs: Date.now() - started, evidenceSha256: hash.digest('hex'), ...(killedBy && !cancelled ? { killedBy } : {}),
        ...(treeStopped === false ? { code: PROCESS_TREE_STOP_FAILED } : {}),
        ...(observation ? { observation } : {}), ...(captureOutput ? { output: tail } : {}) });
    });
  });
}

export function npmInvocation(args, environment) {
  const bin = path.dirname(process.execPath);
  const cli = [environment.npm_execpath, path.join(bin, 'node_modules', 'npm', 'bin', 'npm-cli.js'),
    path.resolve(bin, '../lib/node_modules/npm/bin/npm-cli.js')].find(candidate => candidate && path.isAbsolute(candidate) && existsSync(candidate));
  requireCheck(cli, 'LIVE_VALIDATION_NPM_TOOLCHAIN_UNAVAILABLE');
  return [process.execPath, [cli, ...args]];
}

export function offlineScratchEnvironment(scratch) {
  return { HOME: scratch, USERPROFILE: scratch, LOCALAPPDATA: scratch, APPDATA: scratch, XDG_CONFIG_HOME: scratch,
    DATA_DIR: path.join(scratch, 'data'), TEMP: scratch, TMP: scratch, TMPDIR: scratch };
}

export function removeOfflineScratch(scratch, scratchRoot) {
  requireCheck(path.dirname(realpathSync(scratch)) === scratchRoot && !lstatSync(scratch).isSymbolicLink(),
    'LIVE_VALIDATION_OFFLINE_GATE_CLEANUP_FAILED');
  rmSync(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}

/** The commit, the tree, whether anything is changed, and how often HEAD has moved. A detour that ended where it began shows in the last one. */
export function readRevision(directory, execute = execFileSync) {
  const git = args => execute('git', ['-c', 'core.fsmonitor=false', '-c', 'core.pager=cat', ...args],
    { cwd: directory, encoding: 'utf8', env: { PATH: process.env.PATH }, timeout: 15_000, maxBuffer: 1_048_576, windowsHide: true }).trim();
  const log = path.resolve(directory, git(['rev-parse', '--git-path', 'logs/HEAD']));
  return { head: git(['rev-parse', 'HEAD']), tree: git(['rev-parse', 'HEAD^{tree}']),
    clean: git(['status', '--porcelain', '--untracked-files=all']) === '',
    moves: existsSync(log) ? createHash('sha256').update(readFileSync(log)).digest('hex') : null };
}

/**
 * Pin one checkout to the selected commit. `unchanged()` is asked before and after everything that produces evidence.
 * Once it has seen another commit, a change or a detour, it never says yes again, so nothing later can be attributed
 * to a revision that came back.
 */
export function createRevisionGuard({ directory, commitSha, readState = readRevision }) {
  const observe = () => { const { head, tree, clean, moves } = readState(directory); return { head, tree, clean, moves }; };
  const first = observe();
  requireCheck(first.head === commitSha && first.clean !== false, 'LIVE_VALIDATION_CANDIDATE_SHA_MISMATCH');
  let changed = false;
  return Object.freeze({
    treeSha: first.tree ?? null,
    unchanged() {
      let now;
      // Git can be too slow on a busy computer. A checkout that a check refuses, or that stays unreadable, is not the selected one.
      for (let tries = 0; !changed && !now && tries < 3; tries += 1) {
        try { now = observe(); } catch (error) { if (SAFE_CODE.test(error?.code ?? '')) break; }
      }
      changed ||= !now || now.clean === false || ['head', 'tree', 'moves'].some(key => now[key] !== first[key]);
      return !changed;
    }
  });
}

const counter = value => Number.isSafeInteger(value) && value >= 0;
const invalidCounts = () => ({ passed: null, failed: null, skipped: null });

/** If Jest supplied individual results, they must support the summary. Do not retain their names or messages. */
function agreesWithJestDetails(report) {
  const suites = report.testResults;
  if (suites === undefined) return true;
  if (!Array.isArray(suites) || suites.length !== report.numTotalTestSuites) return false;
  let passed = 0; let pending = 0; let todo = 0; let skippedFiles = 0;
  for (const suite of suites) {
    if (!['passed', 'focused', 'skipped'].includes(suite?.status) || suite.testExecError || !Array.isArray(suite.assertionResults)) return false;
    if (suite.status === 'skipped') skippedFiles += 1;
    for (const assertion of suite.assertionResults) {
      if (assertion?.status === 'passed' && suite.status !== 'skipped') passed += 1;
      else if (assertion?.status === 'todo') todo += 1;
      else if (['pending', 'skipped', 'disabled'].includes(assertion?.status)) pending += 1;
      else return false;
    }
  }
  return passed === report.numPassedTests && pending === report.numPendingTests && todo === report.numTodoTests
    && skippedFiles === report.numPendingTestSuites;
}

/** Read the one runner summary, without turning missing or malformed counters into successful zeros. */
export function readTestCounts(kind, { output = '', reportFile } = {}) {
  if (kind === 'jest') {
    try {
      const r = JSON.parse(readFileSync(reportFile, 'utf8'));
      if (![r.numPassedTests, r.numFailedTests, r.numRuntimeErrorTestSuites, r.numPendingTests, r.numTodoTests, r.numTotalTestSuites].every(counter)) return invalidCounts();
      const counts = { passed: r.numPassedTests, failed: r.numFailedTests + r.numRuntimeErrorTestSuites,
        skipped: r.numPendingTests + r.numTodoTests, files: r.numTotalTestSuites };
      // Still report the observed failures when a suite could not start and its totals are incomplete.
      if (counts.failed) return counts;
      if (r.success !== true || r.wasInterrupted || r.numFailedTestSuites !== 0 || ![r.numPassedTestSuites, r.numPendingTestSuites, r.numTotalTests].every(counter)
        || r.numPassedTestSuites + r.numPendingTestSuites !== counts.files || r.numPassedTestSuites < 1
        || r.numTotalTests !== counts.passed + counts.skipped || counts.files > r.numTotalTests || !agreesWithJestDetails(r)) return invalidCounts();
      return counts;
    } catch { return { passed: 0, failed: 0, skipped: 0 }; }
  }
  const text = stripVTControlCharacters(output);
  const fields = {};
  const record = (key, value) => {
    if (Object.hasOwn(fields, key) || !/^\d+$/u.test(value) || !counter(Number(value))) return false;
    fields[key] = Number(value);
    return true;
  };
  if (kind === 'node') {
    for (const [, key, value] of text.matchAll(/^[ℹ#] (tests|suites|pass|fail|skipped|todo|cancelled|errors?)\b(.*)$/gmu)) {
      if (!record(key, value.trim())) return invalidCounts();
    }
    const { pass, fail, skipped, todo, tests, cancelled } = fields;
    if (![pass, fail, skipped, todo].every(counter)) return invalidCounts();
    const failed = fail + (cancelled ?? 0) + (fields.errors ?? 0) + (fields.error ?? 0);
    if (!failed && (!counter(cancelled) || tests !== pass + skipped + todo)) return invalidCounts();
    return { passed: pass, failed, skipped: skipped + todo };
  }
  if (kind === 'pytest') {
    // pytest omits zero-valued fields. Parse whole comma-delimited entries, never a numeric suffix.
    const summaries = text.split(/\r?\n/u).filter(line => /\b(?:passed|failed|skipped|errors?|no tests ran)\b.* in \d/u.test(line));
    if (summaries.length !== 1) return invalidCounts();
    const summary = /^(?:=+\s*)?([^=]+?) in \d+(?:\.\d+)?s(?: \(\d+:\d+:\d+\))?(?:\s*=+)?\s*$/u.exec(summaries[0])?.[1];
    if (!summary) return invalidCounts();
    if (summary === 'no tests ran') return { passed: 0, failed: 0, skipped: 0 };
    for (const entry of summary.split(/,\s*/u)) {
      const match = /^(\d+) (passed|failed|skipped|errors?|warnings?|xfailed|xpassed|deselected|rerun)$/u.exec(entry);
      if (!match || !record(match[2], match[1])) return invalidCounts();
    }
    const collection = text.split(/\r?\n/u).filter(line => /^collected\b/u.test(line));
    if (collection.length) {
      const match = /^collected (\d+) items?\b/u.exec(collection[0]);
      const total = ['passed', 'skipped', 'failed', 'xfailed', 'xpassed', 'deselected'].reduce((n, key) => n + (fields[key] ?? 0), 0);
      if (collection.length !== 1 || !match || !counter(total) || total !== Number(match[1])) return invalidCounts();
    }
    return { passed: fields.passed ?? 0, failed: (fields.failed ?? 0) + (fields.error ?? 0) + (fields.errors ?? 0),
      skipped: (fields.skipped ?? 0) + (fields.xfailed ?? 0) };
  }
  return undefined;
}

/** The local runner and the controller each check the evidence before accepting a command. */
export function verifyCheckResult(result, kind) {
  if (result.status !== 'PASS') return result;
  const invalid = () => ({ ...result, status: 'BLOCKED', code: 'LIVE_VALIDATION_CHECK_EVIDENCE_INVALID' });
  if (result.cancelled) return { ...result, status: 'CANCELLED', code: CANCELLED };
  if (result.killedBy !== undefined || (Number.isInteger(result.exitCode) && result.exitCode !== 0)) return { ...result, status: 'FAILED' };
  if (result.exitCode !== 0 || result.code !== undefined) return invalid();
  const { tests } = result;
  if (!kind && tests === undefined) return result;
  if (!tests || ![tests.passed, tests.failed, tests.skipped].every(counter)
    || [tests.errors, tests.cancelled, tests.total].some(value => value !== undefined && !counter(value))
    || ((kind === 'jest' || tests.files !== undefined) && (!counter(tests.files) || tests.files === 0))) return invalid();
  if (tests.failed || tests.errors || tests.cancelled) return { ...result, status: 'FAILED', code: 'LIVE_VALIDATION_CHECK_TESTS_FAILED' };
  const total = tests.passed + tests.skipped;
  if (!counter(total) || (tests.total !== undefined && tests.total !== total) || tests.files > total) return invalid();
  return tests.passed ? result : { ...result, status: 'BLOCKED', code: 'LIVE_VALIDATION_CHECK_RAN_NO_TESTS' };
}

/** Why a check does not run here at all, or nothing. */
function reasonToSkip(check, { candidate, cwd, signal, changed }) {
  if (changed) return CANDIDATE_CHANGED;
  if (!candidate || !cwd) return 'LIVE_VALIDATION_CANDIDATE_REQUIRED';
  if (signal?.aborted) return CANCELLED;
  if (check.skipReason) return check.skipReason;
  if (check.nativeWindows && process.platform !== 'win32') return 'LIVE_VALIDATION_NATIVE_WINDOWS_REQUIRED';
  return undefined;
}

/**
 * Run the checks one after the other, each in its own empty home. `guard` proves the candidate's identity around each
 * one. `resourceEnvironment` adds the addresses of disposable services that a check has asked for.
 */
export async function runChecks({ checks, candidate, root, commitSha, environment, guard, signal, windowsPython, resourceEnvironment = () => ({}), run = runProcess }) {
  const results = [];
  for (const check of checks) {
    const cwd = check.cwd === 'trusted' ? root : candidate;
    const labels = { id: check.id, ...(check.optional ? { optional: true } : {}), ...(check.covers ? { covers: [...check.covers] } : {}) };
    // The last question of a loop is also the first one of the next, so a change between two checks stops the second.
    const reason = reasonToSkip(check, { candidate, cwd, signal, changed: candidate && guard ? !guard.unchanged() : false });
    if (reason) {
      results.push({ ...labels, status: 'NOT_RUN', code: reason });
      continue;
    }
    const scratchRoot = realpathSync(tmpdir());
    const scratch = mkdtempSync(path.join(scratchRoot, 'arcanos-offline-gate-'));
    const limit = check.timeoutMs ? AbortSignal.timeout(check.timeoutMs) : undefined;
    let retainScratch = false;
    try {
      const env = { ...universalOfflineEnvironment(environment), ...offlineScratchEnvironment(scratch), ...check.env, ...resourceEnvironment(check) };
      if (check.runner === 'python') Object.assign(env, { PYTHONPATH: path.join(candidate, 'daemon-python'), PYTHONNOUSERSITE: '1' });
      if (check.id === 'live-runtime-regressions' && process.platform === 'win32' && windowsPython) {
        env.ARCANOS_VALIDATION_WINDOWS_PYTHON = windowsPython;
      }
      const reportFile = path.join(scratch, 'jest-result.json');
      const jest = check.tests === 'jest' ? ['--json', '--outputFile=' + reportFile] : [];
      const args = [...check.args, ...(jest.length && check.runner === 'npm' ? ['--'] : []), ...jest];
      const invocation = check.runner === 'node' ? [process.execPath, args]
        : check.runner === 'npm' ? npmInvocation(args, environment)
          : [check.runner === 'python' ? env.PYTHON_EXECUTABLE ?? windowsPython ?? environment.ARCANOS_VALIDATION_PYTHON ?? 'python' : check.runner, args];
      const { observation, output, ...result } = await run(...invocation, { cwd, env,
        signal: limit && signal ? AbortSignal.any([signal, limit]) : limit ?? signal,
        captureJson: check.evidence === 'backend-evaluation', ...(check.tests && check.tests !== 'jest' ? { captureOutput: true } : {}) });
      retainScratch = result.code === PROCESS_TREE_STOP_FAILED;
      if (limit?.aborted && !signal?.aborted) Object.assign(result, { status: 'FAILED', cancelled: false, code: result.code ?? 'LIVE_VALIDATION_CHECK_TIMEOUT' });
      else if (result.cancelled && result.status === 'FAILED') result.status = 'CANCELLED';
      if (check.evidence === 'backend-evaluation' && !result.cancelled) {
        const acceptance = observation?.acceptance;
        requireCheck(observation?.revision === commitSha && observation.evidenceMode === 'provider-free'
          && ['passed', 'failed', 'incomplete'].includes(acceptance), 'LIVE_VALIDATION_EVALUATION_EVIDENCE_INVALID');
        if (result.status === 'PASS' && (acceptance === 'failed' || observation.runner?.status !== 'completed'
          || !counter(observation.runner.selectedTests) || observation.runner.selectedTests < 1 || observation.runner.observedTests !== observation.runner.selectedTests
          || observation.runner.failedTests !== 0 || (observation.runner.errors !== undefined && (!Array.isArray(observation.runner.errors) || observation.runner.errors.length)))) result.status = 'BLOCKED';
        result.evaluation = { acceptance, scope: 'SYNTHETIC_BACKEND_EVALUATION',
          selectedTests: Number.isSafeInteger(observation.runner?.selectedTests) ? observation.runner.selectedTests : null,
          observedTests: Number.isSafeInteger(observation.runner?.observedTests) ? observation.runner.observedTests : null,
          failedTests: Number.isSafeInteger(observation.runner?.failedTests) ? observation.runner.failedTests : null };
      }
      if (check.tests && !result.cancelled) {
        result.tests = readTestCounts(check.tests, { output, reportFile });
      }
      // Evidence that was produced while the candidate changed belongs to no revision that anybody selected.
      if (guard && !guard.unchanged()) Object.assign(result, { status: 'INVALIDATED', code: CANDIDATE_CHANGED });
      results.push({ ...labels, ...verifyCheckResult(result, check.tests) });
    } catch (error) {
      results.push({ ...labels, status: 'BLOCKED', code: checkCode(error) });
    } finally {
      try {
        requireCheck(!retainScratch, 'LIVE_VALIDATION_OFFLINE_GATE_CLEANUP_FAILED');
        removeOfflineScratch(scratch, scratchRoot);
      } catch {
        results.push({ id: check.id + '-cleanup', status: 'BLOCKED', code: 'LIVE_VALIDATION_OFFLINE_GATE_CLEANUP_FAILED' });
      }
    }
  }
  return results;
}

/** Count the mandatory checks by outcome, and name each optional one that did not run, with its reason. */
export function summarizeChecks(checks) {
  const count = { passed: 0, failed: 0, blocked: 0, cancelled: 0, notRun: 0 };
  const optionalNotRun = [];
  for (const check of checks) {
    // Internal steps such as resource cleanup have no process exit code.
    const { id, status, code, optional } = 'exitCode' in check || 'tests' in check ? verifyCheckResult(check) : check;
    if (status === 'PASS') count.passed += 1;
    else if (status === 'FAILED') count.failed += 1;
    else if (status === 'CANCELLED' || code === CANCELLED) count.cancelled += 1;
    else if (status === 'NOT_RUN' && optional) optionalNotRun.push({ id, code: code ?? null });
    else if (status === 'NOT_RUN') count.notRun += 1;
    else count.blocked += 1; // BLOCKED, INVALIDATED and anything that a later version might add.
  }
  return { ...count, optionalNotRun };
}

/**
 * The one verdict on a list of checks. Everything mandatory has to pass, and an optional check only may be absent.
 * `support` marks steps such as an installation, which are necessary and prove nothing by themselves.
 */
export function verdictOfChecks(checks) {
  const summary = summarizeChecks(checks);
  const proven = checks.some(({ status, support }) => status === 'PASS' && !support);
  const [status, code] = checks.some(({ status: state, code: reason }) => state === 'INVALIDATED' || reason === CANDIDATE_CHANGED) ? ['BLOCKED', CANDIDATE_CHANGED]
    : summary.cancelled ? ['CANCELLED', CANCELLED]
      : summary.failed ? ['FAILED', 'LIVE_VALIDATION_OFFLINE_GATE_FAILED']
        : summary.blocked ? ['BLOCKED', 'LIVE_VALIDATION_OFFLINE_GATE_BLOCKED']
          : summary.notRun || !proven ? ['INCOMPLETE', 'LIVE_VALIDATION_OFFLINE_INCOMPLETE']
            : ['PASS', 'LIVE_VALIDATION_OFFLINE_COMPLETE'];
  return { status, code, checks: summary };
}
