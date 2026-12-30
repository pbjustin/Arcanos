import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs, { mkdtempSync, mkdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it, jest } from '@jest/globals';
import {
  BUILD_IDENTITY_PATH, isProductionSourcePath, readProductionBuildIdentity, reportProductionBuildIdentity,
  writeProductionBuildIdentity,
} from '../scripts/production-build-identity.mjs';
import {
  GIT_SOURCE_PROOF_PATH, writeGitSourceProofFromRepository,
} from '../scripts/production-git-source-proof.mjs';

const roots = [];
function fixture() {
  const rootPath = mkdtempSync(join(tmpdir(), 'arcanos-build-identity-'));
  roots.push(rootPath);
  for (const path of ['src', 'scripts', 'packages', 'dist']) mkdirSync(join(rootPath, path));
  writeFileSync(join(rootPath, 'src/start-server.ts'), 'export const version = 1;\n');
  writeFileSync(join(rootPath, 'dist/start-server.js'), 'export const version = 1;\n');
  writeFileSync(join(rootPath, 'scripts/start.mjs'), 'export {};\n');
  writeFileSync(join(rootPath, '.gitignore'), 'dist/\nnode_modules/\n.env\n');
  return { rootPath, env: {} };
}
function initializeGitFixture(options) {
  const git = args => execFileSync('git', args, { cwd: options.rootPath, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  git(['init']);
  git(['config', 'core.autocrlf', 'false']);
  git(['config', 'core.hooksPath', '.unused-test-hooks']);
  git(['add', '.']);
  git(['-c', 'user.name=Offline fixture', '-c', 'user.email=fixture@example.invalid', '-c', 'commit.gpgsign=false', 'commit', '-m', 'synthetic build inputs']);
  return git;
}
afterEach(() => {
  for (const rootPath of roots.splice(0)) rmSync(rootPath, { recursive: true, force: true });
});

describe('production build identity', () => {
  it('reports unknown for old builds without a receipt, without trusting platform SHA', () => {
    const options = fixture();
    options.env.RAILWAY_GIT_COMMIT_SHA = 'a'.repeat(40);
    expect(readProductionBuildIdentity(options)).toMatchObject({
      status: 'unverified', gitSha: null, buildId: null, configuredGitSha: 'a'.repeat(40),
    });
  });

  it('measures reproducible source and emitted bytes independently of environment claims', () => {
    const options = fixture();
    const first = writeProductionBuildIdentity(options);
    expect(writeProductionBuildIdentity(options)).toEqual(first);
    expect(readProductionBuildIdentity(options)).toMatchObject({
      status: 'unverified', artifactStatus: 'matches_build_receipt', gitSha: null,
      buildId: first.buildId, sourceDigest: first.sourceDigest,
    });
    writeFileSync(join(options.rootPath, 'dist/start-server.js'), 'compiled mutation');
    expect(readProductionBuildIdentity(options)).toMatchObject({ status: 'mismatch', artifactStatus: 'mismatch', gitSha: null });
    const second = writeProductionBuildIdentity(options);
    expect(second.sourceDigest).toBe(first.sourceDigest);
    expect(second.artifactDigest).not.toBe(first.artifactDigest);
    expect(second.buildId).not.toBe(first.buildId);
  });

  it('measures the transitional root override while present and verifies an IaC-only build after removal', () => {
    const options = fixture();
    mkdirSync(join(options.rootPath, '.railway'));
    for (const file of ['settings.json', 'railway.ts']) writeFileSync(join(options.rootPath, '.railway', file), '{}');
    const legacy = join(options.rootPath, 'railway.json');
    writeFileSync(legacy, '{}');
    const before = writeProductionBuildIdentity(options);
    rmSync(legacy);
    expect(readProductionBuildIdentity(options).artifactStatus).toBe('mismatch');
    const after = writeProductionBuildIdentity(options);
    expect(after.sourceDigest).not.toBe(before.sourceDigest);
    expect(readProductionBuildIdentity(options).artifactStatus).toBe('matches_build_receipt');
    writeFileSync(legacy, '{}');
    expect(readProductionBuildIdentity(options).artifactStatus).toBe('mismatch');
  });

  it('detects changed source, runtime script and added executable files', () => {
    for (const path of ['src/start-server.ts', 'scripts/start.mjs', 'dist/injected.js']) {
      const options = fixture();
      writeProductionBuildIdentity(options);
      writeFileSync(join(options.rootPath, path), 'changed');
      expect(readProductionBuildIdentity(options)).toMatchObject({ status: 'mismatch' });
    }
  });

  it.each([
    '.railway/railway.ts', '.railway/settings.json',
    'prisma/schema.prisma',
    'vendor/minimatch-9.0.7/package.json',
    'vendor/minimatch-9.0.7/dist/commonjs/index.js',
    'vendor/cheerio-domutils/index.js',
    'arcanos-ai-runtime/src/compat/bullmq-cron-parser/index.cjs',
    'arcanos-ai-runtime/src/worker.ts',
    'arcanos-ai-runtime/package.json',
    'arcanos-ai-runtime/package-lock.json',
    'arcanos-ai-runtime/tsconfig.json'
  ])('measures the Docker build input %s and detects later source changes', path => {
    const options = fixture();
    const input = join(options.rootPath, path);
    mkdirSync(dirname(input), { recursive: true });
    writeFileSync(input, 'initial build input');
    const first = writeProductionBuildIdentity(options);
    expect(writeProductionBuildIdentity(options)).toEqual(first);
    expect(readProductionBuildIdentity(options)).toMatchObject({ artifactStatus: 'matches_build_receipt' });

    writeFileSync(input, 'modified build input');
    expect(readProductionBuildIdentity(options)).toMatchObject({ artifactStatus: 'mismatch', gitSha: null });
    const revised = writeProductionBuildIdentity(options);
    expect(revised.sourceDigest).not.toBe(first.sourceDigest);
    expect(revised.artifactDigest).toBe(first.artifactDigest);
    expect(revised.buildId).not.toBe(first.buildId);
  });

  it('excludes dotenv files, installed dependencies and runtime data from added source coverage', () => {
    const options = fixture();
    const first = writeProductionBuildIdentity(options);
    for (const path of [
      'prisma/.env', 'vendor/minimatch-9.0.7/.env.json',
      'vendor/minimatch-9.0.7/node_modules/private/index.js',
      'arcanos-ai-runtime/.env.production', 'arcanos-ai-runtime/data/credentials.json',
      'arcanos-ai-runtime/node_modules/private/index.js', 'arcanos-ai-runtime/dist/server.js',
      'dist/.env.production', 'dist/.env.json', 'packages/example/dist/.env'
    ]) {
      const excluded = join(options.rootPath, path);
      mkdirSync(dirname(excluded), { recursive: true });
      writeFileSync(excluded, 'test-private-material');
    }
    expect(writeProductionBuildIdentity(options)).toEqual(first);
    expect(readProductionBuildIdentity(options)).toMatchObject({ artifactStatus: 'matches_build_receipt' });
  });

  it.each(['vendor/minimatch-9.0.7', 'arcanos-ai-runtime/src'])(
    'rejects a linked newly covered source root %s', path => {
      const options = fixture();
      const external = fixture();
      const linked = join(options.rootPath, path);
      mkdirSync(dirname(linked), { recursive: true });
      symlinkSync(external.rootPath, linked, process.platform === 'win32' ? 'junction' : 'dir');
      expect(() => writeProductionBuildIdentity(options)).toThrow('BUILD_IDENTITY_LINK');
    }
  );

  it('rejects a junction or symlink ancestor outside the fixed code roots', () => {
    const options = fixture();
    const external = fixture();
    symlinkSync(external.rootPath, join(options.rootPath, 'workers'), 'junction');
    expect(() => writeProductionBuildIdentity(options)).toThrow('BUILD_IDENTITY_LINK');
  });

  it.each(['README.md', 'catalog.json'])('ignores the ordinary packages/%s file when discovering emitted workspace output', name => {
    const options = fixture();
    const output = join(options.rootPath, 'packages', 'example', 'dist');
    mkdirSync(output, { recursive: true });
    writeFileSync(join(output, 'index.js'), 'export const version = 1;\n');
    writeFileSync(join(options.rootPath, 'packages', name), 'ordinary workspace-root file');

    const identity = writeProductionBuildIdentity(options);
    expect(readProductionBuildIdentity(options)).toMatchObject({
      status: 'unverified', artifactStatus: 'matches_build_receipt', buildId: identity.buildId
    });
    writeFileSync(join(output, 'index.js'), 'compiled mutation');
    expect(readProductionBuildIdentity(options)).toMatchObject({ status: 'mismatch', artifactStatus: 'mismatch' });
  });

  it('continues rejecting linked workspace roots instead of skipping them as ordinary files', () => {
    const options = fixture();
    const external = fixture();
    symlinkSync(external.rootPath, join(options.rootPath, 'packages', 'linked'), process.platform === 'win32' ? 'junction' : 'dir');
    expect(() => writeProductionBuildIdentity(options)).toThrow('BUILD_IDENTITY_LINK');
  });

  it('ignores POSIX ENOTDIR for package files while preserving permission failures', async () => {
    const options = fixture();
    writeFileSync(join(options.rootPath, 'packages', 'catalog.json'), '{}');
    const fileDescendant = join(options.rootPath, 'packages', 'catalog.json', 'dist');
    let failure = Object.assign(new Error('test filesystem ENOTDIR'), { code: 'ENOTDIR' });
    let inspectedDescendant = false;
    await jest.isolateModulesAsync(async () => {
      jest.unstable_mockModule('node:fs', () => ({
        ...fs,
        lstatSync: path => {
          if (path === fileDescendant) {
            inspectedDescendant = true;
            throw failure;
          }
          return fs.lstatSync(path);
        }
      }));
      try {
        const isolated = await import('../scripts/production-build-identity.mjs');
        expect(() => isolated.writeProductionBuildIdentity(options)).not.toThrow();
        expect(isolated.readProductionBuildIdentity(options)).toMatchObject({ artifactStatus: 'matches_build_receipt' });
        expect(inspectedDescendant).toBe(true);
        failure = Object.assign(new Error('test filesystem EACCES'), { code: 'EACCES' });
        inspectedDescendant = false;
        expect(() => isolated.writeProductionBuildIdentity(options)).toThrow(failure);
        expect(inspectedDescendant).toBe(true);
      } finally {
        jest.unstable_unmockModule('node:fs');
      }
    });
  });

  it('distinguishes changed build/runtime commit references from proven commits', () => {
    const options = fixture();
    options.env.RAILWAY_GIT_COMMIT_SHA = 'a'.repeat(40);
    writeProductionBuildIdentity(options);
    options.env.RAILWAY_GIT_COMMIT_SHA = 'b'.repeat(40);
    expect(readProductionBuildIdentity(options)).toMatchObject({
      status: 'mismatch', gitSha: null, artifactStatus: 'matches_build_receipt', referenceStatus: 'mismatch',
      configuredGitSha: 'b'.repeat(40), buildConfiguredGitSha: 'a'.repeat(40),
    });
  });

  it('captures a valid full build SHA without promoting matching platform references to source proof', () => {
    const options = fixture();
    options.env.RAILWAY_GIT_COMMIT_SHA = 'ABCDEF0123456789ABCDEF0123456789ABCDEF01';
    const sha = options.env.RAILWAY_GIT_COMMIT_SHA.toLowerCase();
    expect(writeProductionBuildIdentity(options)).toMatchObject({ configuredGitSha: sha, gitSha: null });
    expect(readProductionBuildIdentity(options)).toMatchObject({
      status: 'unverified', gitSha: null, artifactStatus: 'matches_build_receipt',
      referenceStatus: 'matches_build_reference', configuredGitSha: sha, buildConfiguredGitSha: sha,
    });
  });

  it('reproduces a missing build SHA despite a valid runtime SHA', () => {
    const options = fixture();
    expect(writeProductionBuildIdentity(options)).toMatchObject({ configuredGitSha: null, gitSha: null });
    options.env.RAILWAY_GIT_COMMIT_SHA = 'a'.repeat(40);
    expect(readProductionBuildIdentity(options)).toMatchObject({
      status: 'unverified', buildConfiguredGitSha: null, configuredGitSha: 'a'.repeat(40),
      artifactStatus: 'matches_build_receipt', referenceStatus: 'unverified',
    });
  });

  it('includes direct vendor/dist inputs in both the inventory and Git source proof', () => {
    const options = fixture();
    const path = 'vendor/dist/index.js';
    mkdirSync(join(options.rootPath, 'vendor/dist'), { recursive: true });
    writeFileSync(join(options.rootPath, path), 'export const dependency = true;\n');
    // Generated root output is ignored; vendored output is a committed build input.
    writeFileSync(join(options.rootPath, '.gitignore'), '/dist/\nnode_modules/\n.env\n');
    const git = initializeGitFixture(options);
    const sha = git(['rev-parse', 'HEAD']).trim();
    const sourceFiles = ['scripts/start.mjs', 'src/start-server.ts', path].map(path => ({
      path, sha256: createHash('sha256').update(readFileSync(join(options.rootPath, path))).digest('hex'),
    }));
    expect(writeGitSourceProofFromRepository({
      rootPath: options.rootPath, gitDirectory: join(options.rootPath, '.git'), gitSha: sha,
      sourceFiles, isSourcePath: isProductionSourcePath,
    })).toBe(true);
    rmSync(join(options.rootPath, '.git'), { recursive: true });
    options.env.RAILWAY_GIT_COMMIT_SHA = sha;
    expect(writeProductionBuildIdentity(options).gitSha).toBe(sha);
    expect(readProductionBuildIdentity(options)).toMatchObject({
      status: 'verified_git_source', gitSha: sha, artifactStatus: 'matches_build_receipt',
    });
    writeFileSync(join(options.rootPath, path), 'changed dependency');
    expect(readProductionBuildIdentity(options)).toMatchObject({
      status: 'mismatch', gitSha: null, artifactStatus: 'mismatch',
    });
  });

  it('reports an invalid runtime reference as an error even when inventory fails', () => {
    const options = fixture();
    writeProductionBuildIdentity(options);
    const external = fixture();
    symlinkSync(external.rootPath, join(options.rootPath, 'src/linked'), process.platform === 'win32' ? 'junction' : 'dir');
    options.env.RAILWAY_GIT_COMMIT_SHA = 'invalid-reference-with-private-data';
    const error = jest.spyOn(console, 'error').mockImplementation(() => {});
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    expect(reportProductionBuildIdentity(options)).toMatchObject({
      status: 'mismatch', referenceStatus: 'invalid', artifactStatus: 'unknown', gitSha: null,
    });
    expect(error).toHaveBeenCalledWith('[railway-launcher] build.identity', expect.any(String));
    expect(warn).not.toHaveBeenCalled();
    expect(JSON.stringify(error.mock.calls)).not.toContain('invalid-reference-with-private-data');
  });

  it.each(['missing', 'corrupt'])('retains invalid runtime classification with a %s receipt', receiptState => {
    const options = fixture();
    if (receiptState === 'corrupt') writeFileSync(join(options.rootPath, BUILD_IDENTITY_PATH), '{incomplete');
    options.env.RAILWAY_GIT_COMMIT_SHA = 'invalid-reference-with-private-data';
    expect(readProductionBuildIdentity(options)).toMatchObject({
      status: 'mismatch', referenceStatus: 'invalid', artifactStatus: 'unknown', gitSha: null,
    });
  });

  it.each(['short', 'a'.repeat(39), 'a'.repeat(41), 'g'.repeat(40), ` ${'a'.repeat(40)}`, `${'a'.repeat(40)}\n`, null, 42])(
    'rejects malformed build SHA %p without writing a receipt', value => {
      const options = fixture();
      options.env.RAILWAY_GIT_COMMIT_SHA = value;
      expect(() => writeProductionBuildIdentity(options)).toThrow('BUILD_GIT_SHA_INVALID');
      expect(fs.existsSync(join(options.rootPath, BUILD_IDENTITY_PATH))).toBe(false);
    }
  );

  it('keeps a missing runtime SHA unverified and rejects malformed runtime metadata', () => {
    const options = fixture();
    options.env.RAILWAY_GIT_COMMIT_SHA = 'a'.repeat(40);
    writeProductionBuildIdentity(options);
    options.env = {};
    expect(readProductionBuildIdentity(options)).toMatchObject({
      status: 'unverified', configuredGitSha: null, buildConfiguredGitSha: 'a'.repeat(40), referenceStatus: 'unverified',
    });
    options.env.RAILWAY_GIT_COMMIT_SHA = 'private malformed runtime reference';
    expect(readProductionBuildIdentity(options)).toMatchObject({
      status: 'mismatch', configuredGitSha: null, referenceStatus: 'invalid', artifactStatus: 'matches_build_receipt',
    });
  });

  it('does not validate a Git claim manufactured by recomputing an unkeyed build receipt', () => {
    const options = fixture();
    const original = writeProductionBuildIdentity(options);
    const forged = { ...original, gitSha: 'a'.repeat(40) };
    const { sourceDigest, artifactDigest, gitSha, configuredGitSha } = forged;
    forged.buildId = createHash('sha256').update(JSON.stringify({ sourceDigest, artifactDigest, gitSha, configuredGitSha })).digest('hex');
    writeFileSync(join(options.rootPath, BUILD_IDENTITY_PATH), JSON.stringify(forged));
    expect(readProductionBuildIdentity(options)).toMatchObject({
      status: 'mismatch', gitSha: null, artifactStatus: 'matches_build_receipt',
    });
  });

  it('verifies real Git object source proof without .git and independently detects runtime or artifact mismatch', () => {
    const options = fixture();
    const git = initializeGitFixture(options);
    const sha = git(['rev-parse', 'HEAD']).trim();
    const sourceFiles = ['scripts/start.mjs', 'src/start-server.ts'].map(path => ({
      path, sha256: createHash('sha256').update(readFileSync(join(options.rootPath, path))).digest('hex'),
    }));
    expect(writeGitSourceProofFromRepository({
      rootPath: options.rootPath, gitDirectory: join(options.rootPath, '.git'), gitSha: sha,
      sourceFiles, isSourcePath: isProductionSourcePath,
    })).toBe(true);
    rmSync(join(options.rootPath, '.git'), { recursive: true });
    options.env.RAILWAY_GIT_COMMIT_SHA = sha;
    const receipt = writeProductionBuildIdentity(options);
    expect(receipt.gitSha).toBe(sha);
    expect(readProductionBuildIdentity(options)).toMatchObject({
      status: 'verified_git_source', gitSha: sha, referenceStatus: 'matches_verified_git_source',
      artifactStatus: 'matches_build_receipt',
    });
    for (const kind of ['web', 'worker']) {
      options.env.ARCANOS_PROCESS_KIND = kind;
      expect(readProductionBuildIdentity(options)).toMatchObject({ status: 'verified_git_source', buildId: receipt.buildId });
    }
    options.env.RAILWAY_GIT_COMMIT_SHA = 'b'.repeat(40);
    expect(readProductionBuildIdentity(options)).toMatchObject({
      status: 'mismatch', gitSha: sha, referenceStatus: 'mismatch', artifactStatus: 'matches_build_receipt',
    });
    delete options.env.RAILWAY_GIT_COMMIT_SHA;
    expect(readProductionBuildIdentity(options)).toMatchObject({ status: 'unverified', gitSha: sha });
    options.env.RAILWAY_GIT_COMMIT_SHA = sha;
    writeFileSync(join(options.rootPath, GIT_SOURCE_PROOF_PATH), '{}');
    expect(readProductionBuildIdentity(options)).toMatchObject({ status: 'mismatch', gitSha: null, artifactStatus: 'mismatch' });
  });

  it('establishes a Git SHA only for a complete clean checkout with matching blob bytes', () => {
    const options = fixture();
    const git = initializeGitFixture(options);
    const sha = git(['rev-parse', 'HEAD']).trim();
    expect(writeProductionBuildIdentity(options).gitSha).toBe(sha);
    expect(readProductionBuildIdentity(options)).toMatchObject({ status: 'verified_checkout', gitSha: sha });
    options.env.RAILWAY_GIT_COMMIT_SHA = 'a'.repeat(40);
    expect(readProductionBuildIdentity(options)).toMatchObject({ status: 'mismatch', referenceStatus: 'mismatch', gitSha: sha });
    writeProductionBuildIdentity(options);
    options.env = {};
    expect(readProductionBuildIdentity(options)).toMatchObject({ status: 'mismatch', referenceStatus: 'mismatch', gitSha: sha });
    writeFileSync(join(options.rootPath, 'src/start-server.ts'), 'dirty source');
    // Even a new receipt cannot claim the unchanged HEAD represents modified build inputs.
    expect(writeProductionBuildIdentity(options).gitSha).toBeNull();
    git(['update-index', '--assume-unchanged', 'src/start-server.ts']);
    expect(git(['status', '--porcelain']).trim()).toBe('');
    expect(writeProductionBuildIdentity(options).gitSha).toBeNull();
  });

  it('establishes the same clean-checkout identity through a junction or symlink alias', () => {
    const options = fixture();
    const git = initializeGitFixture(options);
    const sha = git(['rev-parse', 'HEAD']).trim();
    const aliases = mkdtempSync(join(tmpdir(), 'arcanos-build-identity-alias-'));
    roots.push(aliases);
    const alias = join(aliases, 'checkout');
    symlinkSync(options.rootPath, alias, process.platform === 'win32' ? 'junction' : 'dir');
    expect(realpathSync.native(alias)).toBe(realpathSync.native(options.rootPath));
    const physicalIdentity = writeProductionBuildIdentity(options);
    const aliasedOptions = { ...options, rootPath: alias };

    expect(writeProductionBuildIdentity(aliasedOptions)).toEqual(physicalIdentity);
    expect(readProductionBuildIdentity(aliasedOptions)).toMatchObject({ status: 'verified_checkout', gitSha: sha });
    writeFileSync(join(alias, 'src/start-server.ts'), 'dirty source through alias');
    expect(writeProductionBuildIdentity(aliasedOptions).gitSha).toBeNull();
  });

  it('does not verify substituted source from Git replacement refs as the original commit', () => {
    const options = fixture();
    const git = initializeGitFixture(options);
    const original = git(['rev-parse', 'HEAD']).trim();
    writeFileSync(join(options.rootPath, 'src/start-server.ts'), 'export const version = 2;\n');
    git(['add', 'src/start-server.ts']);
    git(['-c', 'user.name=Offline fixture', '-c', 'user.email=fixture@example.invalid', '-c', 'commit.gpgsign=false', 'commit', '-m', 'replacement source']);
    const replacement = git(['rev-parse', 'HEAD']).trim();
    git(['checkout', '--no-overwrite-ignore', '--detach', original]);
    git(['replace', original, replacement]);
    git(['checkout', 'HEAD', '--', 'src/start-server.ts']);
    // Ordinary Git commands now report a clean checkout through the substituted tree.
    expect(git(['status', '--porcelain']).trim()).toBe('');
    expect(readFileSync(join(options.rootPath, 'src/start-server.ts'), 'utf8')).not.toBe(
      git(['--no-replace-objects', 'show', `${original}:src/start-server.ts`])
    );
    expect(writeProductionBuildIdentity(options).gitSha).toBeNull();
    expect(readProductionBuildIdentity(options)).toMatchObject({
      status: 'unverified', gitSha: null, artifactStatus: 'matches_build_receipt',
    });
  });

  it('does not accept local Git metadata that names another physical worktree', () => {
    const checkout = fixture();
    const git = initializeGitFixture(checkout);
    git(['config', 'core.worktree', checkout.rootPath]);
    const snapshot = fixture();
    writeFileSync(join(snapshot.rootPath, '.git'), `gitdir: ${join(checkout.rootPath, '.git')}\n`);
    const discoveredRoot = execFileSync('git', ['rev-parse', '--show-toplevel'], {
      cwd: snapshot.rootPath, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe']
    }).trim();

    expect(realpathSync.native(discoveredRoot)).toBe(realpathSync.native(checkout.rootPath));
    expect(realpathSync.native(discoveredRoot)).not.toBe(realpathSync.native(snapshot.rootPath));
    expect(writeProductionBuildIdentity(snapshot).gitSha).toBeNull();
  });

  it('does not borrow an ancestor repository for a nested source snapshot without its own Git metadata', () => {
    const checkout = fixture();
    const snapshot = join(checkout.rootPath, 'snapshot');
    mkdirSync(snapshot);
    for (const path of ['src', 'scripts', 'packages', 'dist']) mkdirSync(join(snapshot, path));
    writeFileSync(join(snapshot, 'src/start-server.ts'), 'export const version = 1;\n');
    writeFileSync(join(snapshot, 'dist/start-server.js'), 'export const version = 1;\n');
    writeFileSync(join(checkout.rootPath, '.gitignore'), 'dist/\nnode_modules/\n.env\nsnapshot/\n');
    initializeGitFixture(checkout);

    expect(writeProductionBuildIdentity({ rootPath: snapshot, env: {} }).gitSha).toBeNull();
  });

  it('contains only validated identity fields and never logs credentials or arbitrary receipt fields', () => {
    const options = fixture();
    options.env.OPENAI_API_KEY = 'test-synthetic-private-key';
    writeFileSync(join(options.rootPath, '.env'), 'PRIVATE=synthetic-private-value');
    const receipt = writeProductionBuildIdentity(options);
    const path = join(options.rootPath, BUILD_IDENTITY_PATH);
    writeFileSync(path, JSON.stringify({ ...receipt, secret: 'test-synthetic-private-payload' }));
    options.env.RAILWAY_GIT_COMMIT_SHA = 'invalid-reference-with-private-data';
    const error = jest.spyOn(console, 'error').mockImplementation(() => {});
    const info = reportProductionBuildIdentity(options);
    expect(info.configuredGitSha).toBeNull();
    expect(info.status).toBe('mismatch');
    expect(JSON.stringify(error.mock.calls)).not.toContain('synthetic-private');
    expect(JSON.stringify(error.mock.calls)).not.toContain('invalid-reference-with-private-data');
    expect(readFileSync(path, 'utf8')).not.toContain('synthetic-private-key');
  });

  it('reports corrupt receipts unverified without reflecting their contents', () => {
    const options = fixture();
    writeFileSync(join(options.rootPath, BUILD_IDENTITY_PATH), '{private incomplete payload');
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    expect(reportProductionBuildIdentity(options).status).toBe('unverified');
    expect(JSON.stringify(warn.mock.calls)).not.toContain('private incomplete');
  });
});
