import { lstatSync, readdirSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const HOSTED_ARCHIVE_MAX_BYTES = 128 * 1024 * 1024;

// Validate candidate-owned data before the trusted host scans, hashes, or archives it.
export function verifyHostedBuildOutputs(candidateDirectory, outputs) {
  const fail = () => { throw new Error('LIVE_VALIDATION_BUILD_OUTPUT_INVALID'); };
  const candidate = path.resolve(candidateDirectory);
  if (realpathSync(candidate) !== candidate) fail();
  let bytes = 0;
  let entries = 0;
  function visit(directory, depth) {
    if (depth > 64) fail();
    for (const name of readdirSync(directory)) {
      const entry = path.join(directory, name);
      const stat = lstatSync(entry);
      if (++entries > 100_000) fail();
      if (stat.isDirectory()) visit(entry, depth + 1);
      else if (!stat.isFile() || stat.nlink !== 1 || (bytes += stat.size) > HOSTED_ARCHIVE_MAX_BYTES) fail();
    }
  }
  for (const output of outputs) {
    let directory = candidate;
    for (const segment of output.split('/')) {
      if (!/^[a-z][a-z-]*$/u.test(segment)) fail();
      directory = path.join(directory, segment);
      if (!lstatSync(directory).isDirectory()) fail();
    }
    visit(directory, 0);
  }
}

// Tar metadata counts toward the wire limit independently of the tree payload.
export function verifyHostedArtifactFileBounds(directory, names) {
  for (const name of names) {
    const stat = lstatSync(path.join(directory, name));
    const maxBytes = name === 'candidate-attestation.json' ? 16_384 : HOSTED_ARCHIVE_MAX_BYTES;
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size < 1 || stat.size > maxBytes) {
      throw new Error('LIVE_VALIDATION_CANDIDATE_ARTIFACT_INVALID');
    }
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  try {
    const [candidate, ...outputs] = process.argv.slice(2);
    if (!candidate || outputs.length === 0) throw new Error('Missing candidate build outputs');
    verifyHostedBuildOutputs(candidate, outputs);
  } catch {
    console.error('LIVE_VALIDATION_BUILD_OUTPUT_INVALID');
    process.exitCode = 1;
  }
}
