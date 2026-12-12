/** Native Windows client for the existing isolated validation controller. */
import { execFileSync, spawn } from 'node:child_process';
import { lstatSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { requireValidation } from './live-validation-bootstrap.mjs';
import { startLiveValidationDaemonRelay } from './live-validation-daemon-relay.mjs';

const DRIVER = 'daemon-python/scripts/run_windows_daemon_live_validation.py';
const OUTPUT_LIMIT = 4_096;
const DRIVER_TIMEOUT_MS = 540_000;
const DRIVER_ERROR = 'LIVE_VALIDATION_DAEMON_DRIVER_FAILED';
const WINDOWS_DRIVE_PATH = /^[A-Za-z]:\\/u;
const CLIENT_FLAGS = ['passed', 'directDisplayed', 'asyncDisplayed', 'protectedPendingObserved', 'pendingCleared', 'gracefulExit'];
const CLIENT_COUNTS = ['directTurns', 'recoveredTurns', 'unexpectedEgress'];
const RESTART_FLAGS = ['restartObserved', 'terminalFailureDisplayed', 'fixtureProcessesStopped', 'finalMarkerVerified', 'fullAnswerDisplayed'];
const RESTART_COUNTS = ['answerBytes', 'sectionCount', 'retrievedTokens', 'retrievedCostMicroUsd', 'durableTokens', 'durableCostMicroUsd'];
const RESTART_FINGERPRINTS = ['retrievedJobFingerprint', 'retrievedAnswerFingerprint', 'answerFingerprint',
  'deliveryFingerprint', 'terminalRenderFingerprint'];
const DRIVER_FAILURE_CODES = new Set([
  'DRIVER_FAILED', 'NATIVE_WINDOWS_REQUIRED', 'DRIVER_INPUT_INVALID', 'SCRATCH_PROFILE_FAILED', 'SCRATCH_CLEANUP_FAILED',
  'CONSOLE_STARTUP_FAILED', 'DIRECT_DELIVERY_FAILED', 'ASYNC_DELIVERY_FAILED', 'PENDING_STATE_NOT_CLEARED',
  'CONSOLE_EXIT_FAILED', 'NETWORK_OBSERVATION_UNAVAILABLE', 'NONFIXTURE_EGRESS_OBSERVED', 'HISTORY_OBSERVATION_UNAVAILABLE',
  'RESTART_ORIGINAL_ADMISSION_FAILED', 'RESTART_ORIGINAL_PROCESS_STILL_RUNNING', 'RESTART_PENDING_STATE_MISSING',
  'RESTART_DELIVERY_FAILED', 'RESTART_FAILED_JOB_PERSISTED_ANSWER', 'RESTART_FIXTURE_PROCESS_STILL_RUNNING',
  'RESTART_RETRIEVAL_OBSERVATION_FAILED', 'RESTART_FULL_TERMINAL_TEXT_MISSING'
]);

class NativeDaemonDriverError extends Error {
  constructor(driverFailureCode) {
    super(DRIVER_ERROR);
    this.code = DRIVER_ERROR;
    this.driverFailureCode = driverFailureCode;
  }
}

export const isLiveValidationDaemonFailureCode = code => DRIVER_FAILURE_CODES.has(code);

export function liveValidationDaemonFailureCode(error) {
  return error instanceof NativeDaemonDriverError && isLiveValidationDaemonFailureCode(error.driverFailureCode)
    ? error.driverFailureCode : undefined;
}

function isDriverFailureReceipt(receipt, restart) {
  if (receipt?.passed !== false || !isLiveValidationDaemonFailureCode(receipt.failureCode)) return false;
  const count = value => Number.isSafeInteger(value) && value >= 0;
  return CLIENT_FLAGS.every(key => typeof receipt[key] === 'boolean') && CLIENT_COUNTS.every(key => count(receipt[key]))
    && Object.entries(receipt).every(([key, value]) => key === 'failureCode' || CLIENT_FLAGS.includes(key)
      || CLIENT_COUNTS.includes(key) || restart && (RESTART_FLAGS.includes(key) && typeof value === 'boolean'
        || RESTART_COUNTS.includes(key) && count(value)
        || RESTART_FINGERPRINTS.includes(key) && typeof value === 'string' && /^[a-f0-9]{64}$/u.test(value)));
}

function wslPath(direction, location, env) {
  return execFileSync('/usr/bin/wslpath', [direction, location], {
    encoding: 'utf8', timeout: 5_000, env, maxBuffer: 4_096
  }).trim();
}

function safeDriverEnv(tempDirectory) {
  const platformKeys = /^(?:APPDATA|LOCALAPPDATA|PATH|SYSTEMROOT|WINDIR|COMSPEC|PATHEXT|SYSTEMDRIVE|USERPROFILE|TEMP|TMP|WSL_INTEROP)$/iu;
  const inherited = Object.fromEntries(Object.entries(process.env).filter(([key]) => platformKeys.test(key)
    && (tempDirectory === undefined || !/^(?:TEMP|TMP)$/iu.test(key))));
  if (tempDirectory === undefined) return inherited;
  const wsl = process.platform === 'linux' && Boolean(inherited.WSL_INTEROP);
  const windowsTemp = wsl ? wslPath('-w', tempDirectory, inherited) : tempDirectory;
  requireValidation(path.win32.isAbsolute(windowsTemp), DRIVER_ERROR);
  return { ...inherited, TEMP: windowsTemp, TMP: windowsTemp, TMPDIR: windowsTemp,
    // Override the interop allowlist only for the three run-owned temp variables.
    ...(wsl ? { WSLENV: 'TEMP/w:TMP/w:TMPDIR/w' } : {}) };
}

export function resolveLiveValidationDaemonDriver({ root, python }) {
  requireValidation(typeof python === 'string' && path.isAbsolute(python), 'LIVE_VALIDATION_DAEMON_PYTHON_REQUIRED');
  const interpreter = realpathSync(python);
  requireValidation(lstatSync(interpreter).isFile() && path.basename(interpreter).toLowerCase() === 'python.exe',
    'LIVE_VALIDATION_DAEMON_PYTHON_REQUIRED');
  const script = path.join(root, DRIVER);
  let windowsPath = script;
  if (process.platform !== 'win32') {
    // Keep the controller's POSIX evidence permissions while starting the
    // native Windows process. No remote launcher or extra service is needed.
    requireValidation(process.platform === 'linux' && process.env.WSL_INTEROP,
      'LIVE_VALIDATION_DAEMON_WINDOWS_REQUIRED');
    windowsPath = wslPath('-w', script, safeDriverEnv());
    requireValidation(WINDOWS_DRIVE_PATH.test(windowsPath), 'LIVE_VALIDATION_DAEMON_WINDOWS_CHECKOUT_REQUIRED');
  }
  return { interpreter, windowsPath, root };
}

export function resolveLiveValidationDaemonScratchRoot(driver, directory) {
  if (process.platform !== 'linux' || !process.env.WSL_INTEROP) return directory;
  const env = safeDriverEnv();
  const code = 'LIVE_VALIDATION_DAEMON_WINDOWS_SCRATCH_REQUIRED';
  try {
    if (WINDOWS_DRIVE_PATH.test(wslPath('-w', directory, env))) return directory;
    // Native SQLite cannot lock its history database on the WSL UNC share.
    // Read Windows TEMP without translating the controller's temp overrides.
    const windowsTemp = execFileSync(driver.interpreter, ['-I', '-B', '-X', 'utf8', '-c',
      'import os; print(os.environ.get("TEMP") or os.environ.get("TMP") or "")'],
    { cwd: driver.root, env: { ...env, WSLENV: '' }, stdio: ['ignore', 'pipe', 'ignore'],
      encoding: 'utf8', timeout: 5_000, maxBuffer: 4_096 }).trim();
    requireValidation(WINDOWS_DRIVE_PATH.test(windowsTemp), code);
    const scratchRoot = realpathSync(wslPath('-u', windowsTemp, env));
    requireValidation(lstatSync(scratchRoot).isDirectory() && WINDOWS_DRIVE_PATH.test(wslPath('-w', scratchRoot, env)), code);
    return scratchRoot;
  } catch {
    requireValidation(false, code);
  }
}

export function runNativeLiveValidationDaemon(driver, input, { signal, includeFailureReceipt = false, tempDirectory } = {}) {
  return new Promise((resolve, reject) => {
    const abort = signal ? AbortSignal.any([signal, AbortSignal.timeout(DRIVER_TIMEOUT_MS)])
      : AbortSignal.timeout(DRIVER_TIMEOUT_MS);
    const child = spawn(driver.interpreter, ['-B', driver.windowsPath], { cwd: driver.root,
      env: safeDriverEnv(tempDirectory), windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'], signal: abort });
    let output = Buffer.alloc(0);
    let tooLarge = false;
    const fail = driverFailureCode => reject(new NativeDaemonDriverError(driverFailureCode));
    let childError = false;
    // The abort signal can report an error before Windows has closed the
    // child and its pipes. Let the close event finish that cleanup first.
    child.on('error', () => { childError = true; });
    child.stdin.on('error', () => { childError = true; child.kill(); });
    child.stdout.on('data', chunk => {
      if (tooLarge) return;
      if (output.length + chunk.length > OUTPUT_LIMIT) {
        tooLarge = true; child.kill();
        return;
      }
      output = Buffer.concat([output, chunk]);
    });
    child.on('close', code => {
      if (abort.aborted || childError || tooLarge || code !== 0 && code !== 1) return fail();
      try {
        const receipt = JSON.parse(output.toString('utf8'));
        if (code === 1) {
          if (!isDriverFailureReceipt(receipt, input?.prompts?.length === 1)) return fail();
          if (!includeFailureReceipt) return fail(receipt.failureCode);
        } else if (receipt?.passed !== true || receipt.failureCode !== null) return fail();
        resolve(receipt);
      } catch { fail(); }
    });
    child.stdin.end(JSON.stringify(input) + '\n');
  });
}

function projectClientReceipt(report) {
  requireValidation(report && Object.keys(report).length === CLIENT_FLAGS.length + CLIENT_COUNTS.length + 1
    && CLIENT_FLAGS.every(key => report[key] === true) && report.directTurns === 1 && report.recoveredTurns === 1
    && report.unexpectedEgress === 0 && report.failureCode === null, DRIVER_ERROR);
  return Object.fromEntries([...CLIENT_FLAGS, ...CLIENT_COUNTS].map(key => [key, report[key]]));
}

/** Judge native restart evidence without conflating the backend verdict, recovery, and delivery. */
export function assessLiveValidationDaemonRestart(client, transport, { approved, serialized, usage, calls }) {
  const status = passed => passed ? 'PASS' : 'FAIL';
  const fingerprint = value => typeof value === 'string' && /^[a-f0-9]{64}$/u.test(value);
  const originalJob = fingerprint(transport.jobFingerprint) && client.retrievedJobFingerprint === transport.jobFingerprint;
  const accepted = transport.directRequests === 0 && transport.asyncRequests === 1 && transport.pendingReads >= 1;
  const restarted = accepted && client.protectedPendingObserved === true && client.restartObserved === true && originalJob;
  const recovered = restarted && transport.completedReads === 1 && transport.failedReads === 0
    && fingerprint(client.retrievedAnswerFingerprint) && client.terminalFailureDisplayed === false;
  const failed = restarted && transport.completedReads === 0 && transport.failedReads === 1
    && client.terminalFailureDisplayed === true;
  const oneTurn = recovered && client.recoveredTurns === 1 && client.directTurns === 0
    && fingerprint(transport.deliveryFingerprint) && client.deliveryFingerprint === transport.deliveryFingerprint;
  const persistedMatches = oneTurn && client.answerFingerprint === client.retrievedAnswerFingerprint;
  const durable = persistedMatches && client.answerFingerprint === approved;
  const usageMatches = recovered && oneTurn && Number.isSafeInteger(usage?.observedTotalTokens)
    && Number.isSafeInteger(usage?.observedSpendMicroUsd) && client.retrievedTokens === usage.observedTotalTokens
    && client.durableTokens === usage.observedTotalTokens && client.retrievedCostMicroUsd === usage.observedSpendMicroUsd
    && client.durableCostMicroUsd === usage.observedSpendMicroUsd;
  const terminal = client.asyncDisplayed === true && client.fullAnswerDisplayed === true
    && fingerprint(client.terminalRenderFingerprint);
  const serializedMatches = fingerprint(approved) && serialized === approved;
  const retrievedMatches = recovered && serializedMatches && client.retrievedAnswerFingerprint === serialized;
  const attemptedCompletion = approved !== undefined || transport.completedReads > 0;
  return {
    asyncAdmission: status(accepted),
    originalJobPreserved: status(originalJob),
    protectedPendingState: status(client.protectedPendingObserved === true),
    successfulRestartRecovery: attemptedCompletion ? status(recovered) : 'NOT_RUN',
    terminalFailureRecovery: transport.failedReads > 0 ? status(failed) : 'NOT_RUN',
    approvedToSerialized: attemptedCompletion ? status(serializedMatches) : 'NOT_RUN',
    serializedToRetrieved: attemptedCompletion ? status(retrievedMatches) : 'NOT_RUN',
    retrievedToPersisted: attemptedCompletion ? status(persistedMatches) : 'NOT_RUN',
    terminalPresentation: attemptedCompletion ? status(terminal) : 'NOT_RUN',
    approvedAnswerDelivery: attemptedCompletion ? status(retrievedMatches && durable && terminal && usageMatches) : 'NOT_RUN',
    exactlyOncePersistence: attemptedCompletion ? status(oneTurn) : 'NOT_RUN',
    durableAnswerIntegrity: attemptedCompletion ? status(durable) : 'NOT_RUN',
    usageIntegrity: attemptedCompletion ? status(usageMatches) : 'NOT_RUN',
    failedJobLeftNoConversation: transport.failedReads > 0
      ? status(failed && client.recoveredTurns === 0 && client.directTurns === 0 && client.asyncDisplayed === false) : 'NOT_RUN',
    duplicateGenerationPrevention: status(accepted && calls === 1 && transport.duplicateGenerationAttempts === 0
      && transport.rejectedRequests === 0),
    pendingCleanup: status(client.pendingCleared === true),
    processCleanup: status(client.gracefulExit === true && client.fixtureProcessesStopped === true && client.unexpectedEgress === 0),
  };
}

/** Exercise transport and one-shot semantics without handing the CLI runtime credentials. */
export async function exerciseLiveValidationDaemon({ profiles, executeCase, runDriver, signal }) {
  const abort = new AbortController();
  const groupSignal = signal ? AbortSignal.any([signal, abort.signal]) : abort.signal;
  const relay = await startLiveValidationDaemonRelay({ profiles,
    executeCase: (entry, caseSignal) => executeCase(entry, AbortSignal.any([groupSignal, caseSignal])) });
  try {
    const client = projectClientReceipt(await runDriver(relay.input, { signal: groupSignal }));
    const transport = relay.snapshot();
    requireValidation(transport.directRequests === 1 && transport.asyncRequests === 1
      && transport.pendingReads >= 1 && transport.completedReads >= 1 && transport.failedReads === 0
      && transport.rejectedRequests === 0 && transport.continuityVerified, 'LIVE_VALIDATION_DAEMON_TRANSPORT_FAILED');
    return { client, transport };
  } finally {
    abort.abort();
    await relay.close();
  }
}
