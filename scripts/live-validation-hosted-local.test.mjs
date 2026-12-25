import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { createLocalHostedTopology } from './live-validation-hosted-local.mjs';
import { HOSTED_PROFILES } from './live-validation-hosted-profiles.mjs';
import { CANDIDATE_SHA, CONTROLLER_SHA, defer, scratch, TREE_SHA, writeSyntheticCandidate } from './live-validation-hosted-testkit.mjs';
import { callHosted, createHostedControllerKey, readHostedPrivateKey, sealHostedCommand } from './live-validation-hosted-wire.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
/** Programs with the names of PostgreSQL's own. The server never listens, as if it had ended right away, and cannot be stopped. */
function writeDatabasePrograms(directory) {
  mkdirSync(directory, { recursive: true });
  const programs = { postgres: 'echo "postgres (PostgreSQL) 18.6"', initdb: 'mkdir -p "$2" && : > "$2/pg_hba.conf"', createdb: 'exit 0', psql: 'exit 1', pg_ctl: 'for word in "$@"; do last="$word"; done; [ "$last" = start ]' };
  for (const [name, text] of Object.entries(programs)) writeFileSync(path.join(directory, name), '#!/bin/sh\n' + text + '\n', { mode: 0o755 });
  return directory;
}

test('the local topology runs the real entry points, replaces only the guard, and leaves nothing but the ledger', { skip: process.platform === 'win32' && 'The stand-ins for PostgreSQL are shell scripts.', timeout: 60_000 }, async t => {
  const candidateRoot = writeSyntheticCandidate(path.join(scratch(t), 'candidate')); const directory = path.join(scratch(t), 'topology'); const keys = createHostedControllerKey(); const privateKey = readHostedPrivateKey(keys.privateKey);
  writeFileSync(path.join(candidateRoot, 'dist/start-server.js'), "import { createServer } from 'node:http'; createServer((_request, response) => response.end('{\"ready\":true}')).listen(Number(process.env.PORT), process.env.HOST);");
  const topology = createLocalHostedTopology({ controllerRoot: ROOT, candidateRoot, controllerSha: CONTROLLER_SHA, candidateSha: CANDIDATE_SHA, treeSha: TREE_SHA, profile: HOSTED_PROFILES.get('core-daemon-foundation'), publicKey: keys.publicKey, directory, postgresBin: writeDatabasePrograms(path.join(scratch(t), 'bin')) });
  assert.deepEqual(await topology.stop(), { status: 'PASS', stopped: [], failures: [] }, 'nothing has been started yet');
  defer(t, () => topology.stop());
  const { origin } = await topology.start(); const identity = () => callHosted(origin, '/validation/identity', { body: sealHostedCommand(privateKey, 'identity', { runId: randomUUID() }) });
  const before = await identity(); await topology.restart('guard'); const after = await identity();
  assert.deepEqual([before.candidate.ready, before.candidate.candidateSha, before.guard.sourceSha256], [true, CANDIDATE_SHA, topology.expected.sourceSha256]);
  assert.deepEqual(['guard', 'ingress', 'candidate'].map(role => [before[role].bootId === after[role].bootId, before[role].deploymentId === after[role].deploymentId]), [[false, true], [true, true], [true, true]]);
  // The database had ended by itself. That is no failure: only a port that still answers would be one.
  const cleanup = await topology.stop(); assert.deepEqual([cleanup.status, cleanup.failures, [...cleanup.stopped].sort()], ['PASS', [], ['candidate', 'candidateControl', 'guard', 'ingress', 'postgres']]);
  assert.deepEqual([readdirSync(directory), readdirSync(path.join(directory, 'guard')).some(name => name.endsWith('.sqlite'))], [['guard'], true]); assert.ok(existsSync(candidateRoot));
  await assert.rejects(callHosted(origin, '/healthz', { method: 'GET' }), { code: 'LIVE_VALIDATION_HOSTED_ROLE_UNREACHABLE' });
});
