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

function safeDriverEnv() {
  const platformKeys = /^(?:APPDATA|LOCALAPPDATA|PATH|SYSTEMROOT|WINDIR|COMSPEC|PATHEXT|SYSTEMDRIVE|USERPROFILE|TEMP|TMP|WSL_INTEROP)$/iu;
  return Object.fromEntries(Object.entries(process.env).filter(([key]) => platformKeys.test(key)));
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
    windowsPath = execFileSync('/usr/bin/wslpath', ['-w', script], { encoding: 'utf8', timeout: 5_000,
      env: safeDriverEnv(), maxBuffer: 4_096 }).trim();
    requireValidation(/^[A-Za-z]:\\/u.test(windowsPath), 'LIVE_VALIDATION_DAEMON_WINDOWS_CHECKOUT_REQUIRED');
  }
  return { interpreter, windowsPath, root };
}

export function runNativeLiveValidationDaemon(driver, input, { signal, includeFailureReceipt = false } = {}) {
  return new Promise((resolve, reject) => {
    const abort = signal ? AbortSignal.any([signal, AbortSignal.timeout(DRIVER_TIMEOUT_MS)])
      : AbortSignal.timeout(DRIVER_TIMEOUT_MS);
    const child = spawn(driver.interpreter, ['-B', driver.windowsPath], { cwd: driver.root,
      env: safeDriverEnv(), windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'], signal: abort });
    let output = Buffer.alloc(0);
    let tooLarge = false;
    const fail = () => reject(Object.assign(new Error(DRIVER_ERROR), { code: DRIVER_ERROR }));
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
      if (childError || tooLarge || code !== 0 && !includeFailureReceipt) return fail();
      try {
        const receipt = JSON.parse(output.toString('utf8'));
        if (code !== 0 && (code !== 1 || receipt?.passed !== false)) return fail();
        resolve(receipt);
      } catch { fail(); }
    });
    child.stdin.end(JSON.stringify(input) + '\n');
  });
}

function projectClientReceipt(report) {
  const flags = ['passed', 'directDisplayed', 'asyncDisplayed', 'protectedPendingObserved', 'pendingCleared', 'gracefulExit'];
  const counts = ['directTurns', 'recoveredTurns', 'unexpectedEgress'];
  requireValidation(report && Object.keys(report).length === flags.length + counts.length + 1
    && flags.every(key => report[key] === true) && report.directTurns === 1 && report.recoveredTurns === 1
    && report.unexpectedEgress === 0 && report.failureCode === null, DRIVER_ERROR);
  return Object.fromEntries([...flags, ...counts].map(key => [key, report[key]]));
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
