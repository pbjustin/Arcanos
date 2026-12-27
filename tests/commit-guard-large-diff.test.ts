import { afterEach, describe, expect, it } from '@jest/globals';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const temporaryRepositories: string[] = [];

function createTemporaryRepository(files: Record<string, string>): string {
  const temporaryRepository = mkdtempSync(
    path.join(tmpdir(), 'arcanos-commit-guard-')
  );
  temporaryRepositories.push(temporaryRepository);

  execFileSync('git', ['init', '--quiet'], {
    cwd: temporaryRepository,
    stdio: 'ignore',
  });
  for (const [fileName, content] of Object.entries(files)) {
    writeFileSync(path.join(temporaryRepository, fileName), content, 'utf8');
    execFileSync('git', ['add', '--', fileName], {
      cwd: temporaryRepository,
      stdio: 'ignore',
    });
  }

  return temporaryRepository;
}

function runCommitGuard(temporaryRepository: string) {
  return spawnSync(
    process.execPath,
    [path.join(process.cwd(), 'check-commit-guard.js')],
    {
      cwd: temporaryRepository,
      encoding: 'utf8',
      maxBuffer: 8 * 1024 * 1024,
    }
  );
}

afterEach(() => {
  for (const repositoryPath of temporaryRepositories.splice(0)) {
    rmSync(repositoryPath, { force: true, recursive: true });
  }
});

describe('commit guard large staged diff handling', () => {
  it('rejects force-staged private migration inputs even when their contents are benign', () => {
    const repository = createTemporaryRepository({ '.gitignore': '/.local-migration/\n' });
    mkdirSync(path.join(repository, '.local-migration/arcanos-tutor'), { recursive: true });
    const privateFile = '.local-migration/arcanos-tutor/mock-published-gpt.json';
    writeFileSync(path.join(repository, privateFile), '{"mock":"private fixture"}');
    execFileSync('git', ['add', '--force', '--', privateFile], { cwd: repository, stdio: 'ignore' });
    const result = runCommitGuard(repository);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('.local-migration/');
    expect(result.stderr).not.toContain('private fixture');
  });
  it('scans a clean staged diff larger than the child-process default buffer', () => {
    const temporaryRepository = createTemporaryRepository({
      'large-safe-diff.txt': 'bounded safe staged content\n'.repeat(60_000),
    });

    const result = runCommitGuard(temporaryRepository);

    expect(result.status).toBe(0);
    expect(result.stdout).toContain('guard:commit passed');
    expect(result.stderr).toBe('');
  });

  it('accepts runtime credential references in source code', () => {
    const temporaryRepository = createTemporaryRepository({
      'safe-reference.ts': [
        'const token = configuredValues.RUNTIME_TOKEN;',
        "const authorization = resolveHeader(request, 'authorization');",
      ].join('\n'),
    });

    const result = runCommitGuard(temporaryRepository);

    expect(result.status).toBe(0);
    expect(result.stdout).toContain('guard:commit passed');
    expect(result.stderr).toBe('');
  });

  it('accepts Swift named arguments that reference runtime credential fields', () => {
    const temporaryRepository = createTemporaryRepository({
      'safe-reference.swift': [
        'let wire = Configuration(token: configuration.token, runId: configuration.runId)',
        'let wire = Configuration(token: config.token, runId: config.runId)',
      ].join('\n'),
    });

    const result = runCommitGuard(temporaryRepository);

    expect(result.status).toBe(0);
    expect(result.stdout).toContain('guard:commit passed');
    expect(result.stderr).toBe('');
  });

  it.each(['"', '#"'])('still blocks a Swift %s literal passed to a sensitive named argument', (opener) => {
    const literal = ['production', 'credential-material', '1234567890'].join('-');
    const closer = opener === '#"' ? '"#' : '"';
    const temporaryRepository = createTemporaryRepository({
      'unsafe-literal.swift': `let wire = Configuration(token: ${opener}${literal}${closer}, runId: identifier)`,
    });

    const result = runCommitGuard(temporaryRepository);

    expect(result.status).toBe(1);
    expect(result.stderr).toContain(
      'sensitive assignment for "token" appears to contain a literal secret'
    );
    expect(result.stderr).not.toContain(literal);
  });

  it('still blocks literal token signatures in Swift code', () => {
    const literal = ['ghp', 'a'.repeat(24)].join('_');
    const temporaryRepository = createTemporaryRepository({
      'unsafe-signature.swift': `let value = "${literal}"`,
    });

    const result = runCommitGuard(temporaryRepository);

    expect(result.status).toBe(1);
    expect(result.stderr).toContain('potential GitHub token literal');
    expect(result.stderr).not.toContain(literal);
  });

  it('blocks the current shapes of provider keys, GitHub tokens and private keys', () => {
    const body = 'a1B2c3D4'.repeat(6);
    for (const literal of [`sk-proj-${body}`, `sk-ant-api03-${body}`, `github_pat_${body}`, ['-----BEGIN', 'PRIVATE KEY-----'].join(' ')]) {
      const result = runCommitGuard(createTemporaryRepository({ 'settings.ts': `export const value = '${literal}';` }));

      expect(result.status).toBe(1);
      expect(result.stderr).toContain('settings.ts:1');
      expect(result.stderr).not.toContain(body);
    }
  });

  it('blocks the address of a reachable service with its password, but not a disposable one', () => {
    const password = 'a1B2c3D4e5';
    const statusFor = (host: string) => runCommitGuard(createTemporaryRepository({ 'settings.txt': `postgresql://user:${password}@${host}/database` })).status;

    expect(['db.arcanos-production.com:5432', 'proxy.rlwy.net:41234'].map(statusFor)).toEqual([1, 1]);
    expect(['127.0.0.1:5432', 'localhost:5432', 'candidate-postgres.railway.internal:5432', 'database.invalid'].map(statusFor)).toEqual([0, 0, 0, 0]);
  });

  it('keeps unquoted sensitive values blocked outside source code', () => {
    const temporaryRepository = createTemporaryRepository({
      'unsafe-reference.txt': 'token: configuration.token',
    });

    const result = runCommitGuard(temporaryRepository);

    expect(result.status).toBe(1);
    expect(result.stderr).toContain(
      'sensitive assignment for "token" appears to contain a literal secret'
    );
  });

  it('still blocks a quoted literal assigned to a sensitive source field', () => {
    const sensitiveAssignment = [
      'const ',
      ['access', 'Token'].join(''),
      " = '",
      ['production', 'credential-material', '1234567890'].join('-'),
      "';\n",
    ].join('');
    const temporaryRepository = createTemporaryRepository({
      'unsafe-literal.ts': sensitiveAssignment,
    });

    const result = runCommitGuard(temporaryRepository);

    expect(result.status).toBe(1);
    expect(result.stderr).toContain(
      'sensitive assignment for "accessToken" appears to contain a literal secret'
    );
    expect(result.stderr).not.toContain('production-credential-material-1234567890');
  });
});
