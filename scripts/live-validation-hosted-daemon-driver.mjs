/**
 * Driver `native-windows-daemon`: the installed Windows console as the client of a hosted run (profile layer).
 *
 * The console code comes from the candidate, and so does its Python environment. Everything that starts, feeds,
 * observes and judges it comes from the controller's checkout, uses Python's own library only and runs in another
 * Python: files beside an interpreter decide what it loads. The child inherits operating system lookup only, so no
 * credential reaches the console through its environment. It still runs as the operator's own user and can read that
 * user's files, which is why the controller keeps no readable key or token in one.
 */
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { existsSync, lstatSync, readFileSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { requireHosted } from './live-validation-hosted-contract.mjs';
import { removeHostedDirectory } from './live-validation-hosted-local.mjs';

const FAILED = 'LIVE_VALIDATION_DAEMON_DRIVER_FAILED';
const OUTPUT_LIMIT = 65_536;
const INHERITED = /^(?:PATH|SYSTEMROOT|WINDIR|COMSPEC|PATHEXT|SYSTEMDRIVE|USERPROFILE|APPDATA|LOCALAPPDATA|NUMBER_OF_PROCESSORS|PROCESSOR_ARCHITECTURE)$/iu;
const HASH = /^[a-f0-9]{64}$/u;
const count = value => Number.isSafeInteger(value) && value >= 0 ? value : null;
const flag = value => typeof value === 'boolean' ? value : null;
const digest = value => HASH.test(value ?? '') ? value : null;
const word = (value, pattern) => typeof value === 'string' && pattern.test(value) ? value : null;
/** `-S` and `-E` keep installed packages and Python settings of this computer out of the trusted driver. */
const ISOLATED = ['-E', '-s', '-S', '-B', '-X', 'utf8'];

/** Keep only closed values, whatever the child printed. */
export function projectHostedDaemonReceipt(value) {
  requireHosted(value !== null && typeof value === 'object' && Array.isArray(value.units) && value.units.length <= 32, FAILED);
  const { restart, network, runtime } = value;
  return { completed: value.completed === true, failureCode: word(value.failureCode, /^[A-Z][A-Z0-9_]{1,80}$/u), errorType: word(value.errorType, /^[A-Za-z]{1,60}$/u),
    gracefulExit: flag(value.gracefulExit), protectedPendingObserved: flag(value.protectedPendingObserved),
    credentialInFiles: flag(value.credentialInFiles), credentialOnScreen: flag(value.credentialOnScreen), providerKeyConfigured: flag(value.providerKeyConfigured),
    runtime: runtime ? { driverPython: word(runtime.driverPython, /^\d+\.\d+\.\d+$/u), consolePython: word(runtime.consolePython, /^\d+\.\d+\.\d+$/u), packages: count(runtime.packages), packagesSha256: digest(runtime.packagesSha256) } : null,
    network: network ? { observed: count(network.observed), denied: count(network.denied), childProcesses: count(network.childProcesses) } : null,
    restart: restart ? { shownBefore: count(restart.shownBefore), shownAfter: count(restart.shownAfter), shownAgain: count(restart.shownAgain) } : null,
    units: value.units.map(unit => ({ id: word(unit.id, /^[a-z0-9-]{1,64}$/u), state: word(unit.state, /^[A-Za-z][A-Za-z ]{1,60}$/u), reduced: flag(unit.reduced), jobSha256: digest(unit.jobSha256),
      shown: count(unit.shown), persisted: count(unit.persisted), fullTextShown: flag(unit.fullTextShown), answerSha256: digest(unit.answerSha256),
      answerCharacters: count(unit.answerCharacters), tokens: count(unit.tokens), costMicroUsd: count(unit.costMicroUsd) })) };
}

/** Remove the isolated console settings that a client left behind. Tells whether they are gone. */
export const removeConsoleSettings = directory => removeHostedDirectory(path.join(directory, 'profile-case'));

const inherited = () => Object.fromEntries(Object.entries(process.env).filter(([name]) => INHERITED.test(name)));
/** Start the driver program with nothing to do. Its refusal shows that this interpreter can load all of it. */
function runsDriver(python, script) {
  const { stdout } = spawnSync(python, [...ISOLATED, script], { input: '{}\n', encoding: 'utf8', env: inherited(), windowsHide: true, timeout: 30_000, maxBuffer: OUTPUT_LIMIT });
  try { return JSON.parse(stdout).failureCode === 'DRIVER_INPUT_INVALID'; } catch { return false; }
}

/** `python` is the console's own environment, `driverPython` any other Python from 3.10 on. */
export function createNativeWindowsDaemonDriver({ controllerRoot, candidateRoot, python, driverPython, certificateAuthority = null, answerSeconds = 100, platform = process.platform, probe = runsDriver }) {
  requireHosted(platform === 'win32', 'LIVE_VALIDATION_DAEMON_WINDOWS_REQUIRED');
  for (const [name, file] of Object.entries({ python, driverPython })) {
    requireHosted(typeof file === 'string' && path.isAbsolute(file) && path.basename(file).toLowerCase() === 'python.exe' && existsSync(file)
      && lstatSync(realpathSync(file)).isFile(), 'LIVE_VALIDATION_DAEMON_PYTHON_REQUIRED', name);
  }
  // Neither the candidate's checkout nor the console's environment may contain the interpreter that judges the console.
  const parent = path.dirname(path.dirname(python));
  for (const folder of [candidateRoot, existsSync(path.join(parent, 'pyvenv.cfg')) ? parent : path.dirname(python)]) {
    const relative = path.relative(realpathSync(folder), realpathSync(driverPython));
    requireHosted(relative.startsWith('..') || path.isAbsolute(relative), 'LIVE_VALIDATION_DAEMON_PYTHON_REQUIRED', 'driverPython');
  }
  const script = path.join(controllerRoot, 'daemon-python/scripts/run_hosted_daemon_validation.py');
  // The embeddable package, for example, cannot run it. That has to show before an authorization is used up.
  requireHosted(probe(driverPython, script), 'LIVE_VALIDATION_DAEMON_PYTHON_REQUIRED', 'driverPython');
  return Object.freeze({
    id: 'native-windows-daemon',
    run({ profile, origin, token, directory, signal }) {
      const units = profile.fixture.units;
      const input = { origin, token, units, restartUnit: units.at(-1).id, daemonRoot: path.join(realpathSync(candidateRoot), 'daemon-python'),
        caseDirectory: directory, consolePython: python, certificateAuthority, answerSeconds };
      return new Promise((resolve, reject) => {
        const child = spawn(driverPython, [...ISOLATED, script], { cwd: directory, windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'],
          env: { ...inherited(), TEMP: directory, TMP: directory } });
        // The console is a grandchild. Its own job object ends it when this child ends.
        const abort = () => { try { execFileSync(path.join(process.env.SystemRoot, 'System32/taskkill.exe'), ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true }); } catch { child.kill('SIGKILL'); } };
        if (signal?.aborted) abort(); else signal?.addEventListener('abort', abort, { once: true });
        const chunks = []; let bytes = 0;
        child.stdout.on('data', chunk => { bytes += chunk.length; if (bytes <= OUTPUT_LIMIT) chunks.push(chunk); });
        child.once('error', () => {}); child.stdin.once('error', () => {});
        child.once('close', () => {
          signal?.removeEventListener('abort', abort);
          try {
            requireHosted(!signal?.aborted, 'LIVE_VALIDATION_CANCELLED');
            requireHosted(bytes > 0 && bytes <= OUTPUT_LIMIT, FAILED);
            resolve(projectHostedDaemonReceipt(JSON.parse(Buffer.concat(chunks).toString('utf8'))));
          } catch (error) { reject(Object.assign(new Error(FAILED), { code: error?.code === 'LIVE_VALIDATION_CANCELLED' ? error.code : FAILED })); }
        });
        child.stdin.end(JSON.stringify(input) + '\n');
      });
    },
    cleanup: removeConsoleSettings,
    /** Answers never leave this computer. The evaluator reads them for synthetic comparisons only. */
    readPrivate(directory) { try { return JSON.parse(readFileSync(path.join(directory, 'answers.private.json'), 'utf8')); } catch { return null; } }
  });
}
