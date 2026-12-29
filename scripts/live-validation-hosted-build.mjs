/**
 * Build identity of the hosted roles (shared infrastructure).
 *
 * The trusted image holds exactly these files and no installed package. The controller hashes the same list from
 * its own reviewed commit, so it can tell which code is running without trusting a tag or a log line.
 */
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { createHostedCandidateManifest } from './live-validation-hosted-candidate.mjs';
import { requireHosted } from './live-validation-hosted-contract.mjs';

/** Every file that a hosted role imports, and the one that a suite starts as a program. A test derives the same list from the import statements. */
export const HOSTED_TRUSTED_FILES = Object.freeze([
  'examples/live-validation/hosted-core-daemon-foundation.json', 'examples/live-validation/hosted-core-daemon-fern.json',
  'scripts/live-validation-bootstrap.mjs', 'scripts/live-validation-budget.mjs', 'scripts/live-validation-checks.mjs', 'scripts/live-validation-core-policy.mjs',
  'scripts/live-validation-egress.mjs', 'scripts/live-validation-startup.mjs', 'scripts/live-validation-suites.mjs', 'scripts/live-validation-hosted-suite.mjs',
  'scripts/live-validation-hosted-authorization.mjs', 'scripts/live-validation-hosted-build.mjs',
  'scripts/live-validation-hosted-candidate.mjs', 'scripts/live-validation-hosted-contract.mjs', 'scripts/live-validation-hosted-egress.mjs',
  'scripts/live-validation-hosted-core-daemon.mjs', 'scripts/live-validation-hosted-daemon-fern.mjs', 'scripts/live-validation-hosted-python-driver.mjs',
  'scripts/live-validation-hosted-guard.mjs', 'scripts/live-validation-hosted-ingress.mjs', 'scripts/live-validation-hosted-ledger.mjs',
  'scripts/live-validation-hosted-profiles.mjs', 'scripts/live-validation-hosted-synthetic.mjs', 'scripts/live-validation-hosted-wire.mjs',
  'scripts/live-validation-target.mjs', 'scripts/start-live-validation-hosted.mjs',
  'src/liveValidationCoreHonestyContract.json', 'src/liveValidationDaemonDeliveryContract.json'
]);
const SHA = /^(?!0{40}$)[a-f0-9]{40}$/u;

export function hostedTrustedSourceSha256(readFile) {
  const hash = createHash('sha256');
  for (const name of HOSTED_TRUSTED_FILES) {
    const bytes = readFile(name);
    hash.update(JSON.stringify([name, bytes.length]) + '\n');
    hash.update(bytes);
  }
  return hash.digest('hex');
}
export const readHostedSource = root => name => readFileSync(path.join(root, name));

export function createHostedTrustedManifest({ root, controllerSha }) {
  requireHosted(SHA.test(controllerSha ?? ''), 'DEPLOYMENT_BUILD_SHA_INVALID');
  return { version: 'arcanos-hosted-trusted/v1', repository: 'pbjustin/Arcanos', controllerSha, sourceSha256: hostedTrustedSourceSha256(readHostedSource(root)) };
}
export function assertHostedTrustedManifest(manifest, { root, controllerSha }) {
  requireHosted(manifest?.version === 'arcanos-hosted-trusted/v1' && manifest.repository === 'pbjustin/Arcanos'
    && SHA.test(manifest.controllerSha ?? '') && manifest.controllerSha === controllerSha
    && manifest.sourceSha256 === hostedTrustedSourceSha256(readHostedSource(root)), 'LIVE_VALIDATION_BUILD_MANIFEST_MISMATCH');
  return { controllerSha, sourceSha256: manifest.sourceSha256 };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [kind, output, controllerSha, directory, candidateSha, treeSha] = process.argv.slice(2);
  try {
    const manifest = kind === 'trusted' ? createHostedTrustedManifest({ root: directory, controllerSha })
      : createHostedCandidateManifest({ directory, candidateSha, treeSha, controllerSha });
    writeFileSync(output, JSON.stringify(manifest) + '\n', { flag: 'wx', mode: 0o444 });
  } catch (error) {
    console.error(error?.code ?? 'LIVE_VALIDATION_BUILD_MANIFEST_MISMATCH');
    process.exitCode = 1;
  }
}
