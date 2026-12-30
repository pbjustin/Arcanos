import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const CHECK = fileURLToPath(new URL('./live-validation-startup.mjs', import.meta.url));
/** The check itself needs a built checkout and two services, so it runs as the suite `startup`. Here it only has to refuse. */
function refusal(t, { built, database = 'postgresql://user:word@127.0.0.1:1/name', redis = 'redis://127.0.0.1:1' }) {
  const directory = mkdtempSync(path.join(tmpdir(), 'arcanos-startup-test-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  if (built) { mkdirSync(path.join(directory, 'dist')); writeFileSync(path.join(directory, 'dist/start-server.js'), 'throw new Error("started");'); }
  const environment = { ...process.env, ARCANOS_VALIDATION_STARTUP_DATABASE_URL: database, ARCANOS_VALIDATION_STARTUP_REDIS_URL: redis };
  delete environment.NODE_TEST_CONTEXT; // Otherwise Node.js takes the inner run for a part of this one and prints nothing readable.
  const result = spawnSync(process.execPath, ['--test', CHECK], { cwd: directory, encoding: 'utf8', timeout: 60_000, env: environment });
  assert.equal(result.status, 1);
  assert.match(result.stdout, /^\W pass 0$/mu);
  assert.deepEqual(readdirSync(directory), built ? ['dist'] : []);
  return result.stdout;
}

test('a checkout that is not built is refused with the way out', t => {
  assert.match(refusal(t, { built: false }), /This checkout is not built\. Run npm run build first\./u);
});

test('only a disposable service on loopback is used', t => {
  for (const database of ['postgresql://user:word@db.example.com:5432/live', 'postgresql://user:word@127.0.0.1/no-port', '']) {
    assert.match(refusal(t, { built: true, database }), /ARCANOS_VALIDATION_STARTUP_DATABASE_URL has to name a disposable service on 127\.0\.0\.1/u);
  }
  assert.match(refusal(t, { built: true, redis: 'redis://db.example.com:6379' }),
    /ARCANOS_VALIDATION_STARTUP_REDIS_URL has to name a disposable service on 127\.0\.0\.1/u);
});

test('a candidate missing IaC settings is refused before either disposable service is contacted', t => {
  assert.match(refusal(t, { built: true }), /Missing candidate IaC settings/u);
});
