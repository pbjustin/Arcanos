/**
 * The npm audit policy of CI as one command: ask the npm registry about the production dependencies of the lockfile in
 * the working directory, and let the repository's own policy judge the report. It sends package names and versions only.
 */
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { npmInvocation } from './live-validation-checks.mjs';

const directory = mkdtempSync(path.join(tmpdir(), 'arcanos-npm-audit-'));
try {
  const report = path.join(directory, 'npm-audit.json');
  const [program, args] = npmInvocation(['audit', '--omit=dev', '--json'], process.env);
  // The exit code of npm only repeats that something was found. The policy also refuses an incomplete report.
  const { stdout } = spawnSync(program, args, { encoding: 'utf8', windowsHide: true, maxBuffer: 67_108_864, stdio: ['ignore', 'pipe', 'inherit'] });
  writeFileSync(report, stdout ?? '');
  process.exitCode = spawnSync(process.execPath, ['scripts/check-npm-audit.js', report], { windowsHide: true, stdio: 'inherit' }).status ?? 1;
} finally { rmSync(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); }
