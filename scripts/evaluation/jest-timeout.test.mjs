import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout } from 'node:timers/promises';
import { test } from 'node:test';
import { runScopedJest } from '../run-jest.mjs';

test('scoped Jest timeout waits for the test process to stop writing', { timeout: 5_000 }, async () => {
  const checkout = mkdtempSync(join(tmpdir(), 'arcanos-jest-timeout-'));
  try {
    const jestDirectory = join(checkout, 'node_modules', 'jest', 'bin');
    const scriptDirectory = join(checkout, 'scripts');
    mkdirSync(jestDirectory, { recursive: true });
    mkdirSync(scriptDirectory);
    writeFileSync(join(scriptDirectory, 'test-env.mjs'), "process.env.NODE_ENV = 'test';");
    writeFileSync(join(jestDirectory, 'jest.js'), `
      const { appendFileSync } = require('node:fs');
      if (process.env.NODE_ENV !== 'test' || process.argv[2] !== '--runInBand') process.exit(2);
      const evidence = process.argv[3];
      // Ignore a graceful stop to exercise the deadline's forced termination.
      process.on('SIGTERM', () => {});
      appendFileSync(evidence, 'started');
      const writes = setInterval(() => appendFileSync(evidence, '.'), 25);
      setTimeout(() => clearInterval(writes), 2_000);
    `);
    const output = join(checkout, 'test-evidence.txt');
    const env = process.platform === 'win32' ? { SystemRoot: process.env.SystemRoot } : {};
    const child = runScopedJest(checkout, [output], env, 800);

    assert.equal(child.error?.code, 'ETIMEDOUT');
    assert.equal(child.signal, 'SIGKILL');
    const written = readFileSync(output, 'utf8');
    assert.match(written, /^started\.+$/u);
    await setTimeout(150);
    assert.equal(readFileSync(output, 'utf8'), written);
  } finally {
    rmSync(checkout, { recursive: true, force: true });
  }
});
