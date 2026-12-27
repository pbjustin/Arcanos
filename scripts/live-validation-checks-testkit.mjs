import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

/**
 * What a finished check leaves behind, for tests that replace the real commands. A check counts only if it says how many
 * tests it ran, so a stand-in has to say that as well.
 */
export function completedCheck(args, { captureJson, captureOutput } = {}, { revision, passed = 1, failed = 0, skipped = 0, observedTests = 1 } = {}) {
  const report = args?.find(arg => arg.startsWith('--outputFile='));
  if (report) writeFileSync(report.slice('--outputFile='.length), JSON.stringify({ numPassedTests: passed, numFailedTests: failed,
    numRuntimeErrorTestSuites: 0, numPendingTests: skipped, numTodoTests: 0, numTotalTestSuites: 1 }));
  return { status: failed ? 'FAILED' : 'PASS', exitCode: failed ? 1 : 0,
    ...(captureOutput ? { output: `\u2139 pass ${passed}\n\u2139 fail ${failed}\n\u2139 skipped ${skipped}\n${failed} failed, ${passed} passed, ${skipped} skipped in 0.10s\n` } : {}),
    ...(captureJson ? { observation: { revision, evidenceMode: 'provider-free', acceptance: 'incomplete',
      runner: { status: 'completed', selectedTests: observedTests, observedTests, failedTests: 0 } } } : {}) };
}

/** A small repository of its own, with one commit. It ignores the settings of the person who runs the tests. */
export function temporaryRepository(t, files = { 'source.txt': 'selected revision' }) {
  const directory = mkdtempSync(path.join(tmpdir(), 'arcanos-validation-repository-'));
  t.after(() => rmSync(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
  const git = (...args) => execFileSync('git', args, { cwd: directory, encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'],
    env: { PATH: process.env.PATH, SYSTEMROOT: process.env.SYSTEMROOT ?? '', GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: process.platform === 'win32' ? 'NUL' : '/dev/null',
      GIT_AUTHOR_NAME: 'Test', GIT_AUTHOR_EMAIL: 'test@localhost.invalid', GIT_COMMITTER_NAME: 'Test', GIT_COMMITTER_EMAIL: 'test@localhost.invalid' } }).trim();
  const write = contents => {
    for (const [name, text] of Object.entries(contents)) {
      mkdirSync(path.dirname(path.join(directory, name)), { recursive: true });
      writeFileSync(path.join(directory, name), text);
    }
  };
  const commit = contents => { write(contents); git('add', '--all', '--force'); git('commit', '--quiet', '--message', 'test'); return git('rev-parse', 'HEAD'); };
  git('init', '--quiet', '--initial-branch=main');
  git('config', 'core.autocrlf', 'false');
  return { directory, git, write, commit, head: commit(files), checkOut: sha => { git('checkout', '--quiet', '--force', '--detach', sha); } };
}
