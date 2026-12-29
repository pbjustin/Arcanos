import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { temporaryRepository } from './live-validation-checks-testkit.mjs';
import { checkOutCandidate, createLocalSnapshot, isValidationSource, linkCandidate, resolveHostedSubject, resolveLocalSubject, runGit,
  snapshotExclusion } from './live-validation-source.mjs';

const API = '/repos/pbjustin/Arcanos';
const sha = character => character.repeat(40);
/** GitHub as the source module sees it. Every other route fails the test. */
function gitHub({ main = sha('a'), known = [], heads = [], contained = [] } = {}) {
  const asked = [];
  return { asked, async get(route) {
    asked.push(route.slice(API.length));
    const [, kind, commit] = /^\/repos\/pbjustin\/Arcanos\/(git\/ref\/heads\/main|git\/commits\/|compare\/|commits\/)([a-f0-9]{40})?/u.exec(route) ?? assert.fail(route);
    if (kind === 'git/ref/heads/main') return { object: { sha: typeof main === 'function' ? main() : main } };
    if (kind === 'git/commits/') { if (!known.includes(commit)) throw new Error('HTTP 404'); return { sha: commit, tree: { sha: sha('7') } }; }
    if (kind === 'compare/') return { status: contained.includes(commit) ? 'ahead' : 'diverged', merge_base_commit: { sha: contained.includes(commit) ? commit : sha('0') } };
    if (route.endsWith('/branches-where-head')) return heads.includes(commit) ? [{ name: 'a-branch', commit: { sha: commit } }] : [];
    return { sha: commit, commit: { tree: { sha: sha('7') } } };
  } };
}
function snapshotOf(t, repository) {
  const directory = mkdtempSync(path.join(tmpdir(), 'arcanos-snapshot-test-'));
  t.after(() => rmSync(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
  const candidate = path.join(directory, 'candidate');
  return { candidate, take: () => createLocalSnapshot({ root: repository.directory, candidate }) };
}

test('uncommitted work becomes one reproducible commit and the checkout stays as it is', t => {
  const repository = temporaryRepository(t, { 'kept.txt': 'kept', 'edited.txt': 'old', 'removed.txt': 'gone soon', '.gitignore': 'ignored/\n', 'line-endings.txt': 'one\r\ntwo\r\n' });
  repository.write({ 'edited.txt': 'new', 'folder/added name.txt': 'added', 'ignored/private.txt': 'private', 'staged.txt': 'staged' });
  repository.git('add', 'staged.txt');
  rmSync(path.join(repository.directory, 'removed.txt'));
  const fingerprint = () => [repository.git('status', '--porcelain=v1'), repository.git('rev-parse', 'HEAD'), repository.git('for-each-ref'), repository.git('count-objects', '-v'),
    createHash('sha256').update(readFileSync(path.join(repository.directory, '.git', 'index'))).digest('hex')];
  const before = fingerprint();
  const first = snapshotOf(t, repository); const snapshot = first.take();
  const second = snapshotOf(t, repository).take();
  assert.deepEqual(fingerprint(), before);
  assert.deepEqual([second.commitSha, second.treeSha], [snapshot.commitSha, snapshot.treeSha], 'the same work gives the same commit');
  assert.equal(snapshot.baseCommitSha, repository.head);
  assert.notEqual(snapshot.commitSha, repository.head);
  assert.deepEqual(snapshot.changed, ['edited.txt', 'folder/added name.txt', 'removed.txt', 'staged.txt']);
  assert.deepEqual(snapshot.excluded, []);
  const read = name => readFileSync(path.join(first.candidate, name), 'utf8');
  assert.deepEqual([read('kept.txt'), read('edited.txt'), read('folder/added name.txt'), read('line-endings.txt')], ['kept', 'new', 'added', 'one\r\ntwo\r\n']);
  assert.deepEqual(['removed.txt', 'ignored', 'ignored/private.txt'].map(name => existsSync(path.join(first.candidate, name))), [false, false, false]);

  repository.write({ 'edited.txt': 'newer' });
  assert.notEqual(snapshotOf(t, repository).take().commitSha, snapshot.commitSha, 'other work gives another commit');
});

test('without uncommitted work the snapshot is the current commit itself', t => {
  const repository = temporaryRepository(t);
  const { commitSha, treeSha, changed } = snapshotOf(t, repository).take();
  assert.deepEqual([commitSha, treeSha, changed], [repository.head, repository.git('rev-parse', 'HEAD^{tree}'), []]);
});

test('credentials, local data and foreign files stay out of a snapshot and are named', t => {
  const repository = temporaryRepository(t);
  repository.write({ '.env': 'NAME=value', 'service/.env.local': 'NAME=value', '.env.example': 'NAME=', 'certificate.pem': 'text', 'local.sqlite': 'data', 'nested/settings.local.json': '{}', 'source.txt': 'edited' });
  writeFileSync(path.join(repository.directory, 'large.bin'), Buffer.alloc(5 * 1024 * 1024 + 1));
  const { candidate, take } = snapshotOf(t, repository); const { changed, excluded } = take();
  assert.deepEqual(changed, ['.env.example', 'source.txt']);
  assert.deepEqual(Object.fromEntries(excluded.map(item => [item.path, item.reason])), { '.env': 'ENVIRONMENT_FILE', 'service/.env.local': 'ENVIRONMENT_FILE',
    'certificate.pem': 'CREDENTIAL_FILE', 'local.sqlite': 'LOCAL_DATA', 'nested/settings.local.json': 'LOCAL_DATA', 'large.bin': 'LARGER_THAN_5_MIB' });
  assert.ok(excluded.every(item => !existsSync(path.join(candidate, item.path))));
  for (const [name, reason] of [['.npmrc', 'CREDENTIAL_FILE'], ['home/.aws/config', 'CREDENTIAL_FILE'], ['keys/id_ed25519', 'CREDENTIAL_FILE'], ['a/credentials.json', 'CREDENTIAL_FILE'],
    ['.ENV.PRODUCTION', 'ENVIRONMENT_FILE'], ['prod.env', 'ENVIRONMENT_FILE'], ['config/railway.env', 'ENVIRONMENT_FILE'], ['.env-production', 'ENVIRONMENT_FILE'], ['aws/credentials', 'CREDENTIAL_FILE'], ['service-account-key.json', 'CREDENTIAL_FILE'],
    ['dump.log', 'LOCAL_DATA'], ['src/environment.ts', undefined], ['docs/secrets-policy.md', undefined], ['config/env/railway.env.example', undefined], ['src/serviceAccountResolver.ts', undefined]]) {
    assert.equal(snapshotExclusion(name, { isFile: () => true, size: 1 }), reason, name);
  }
});

test('a link is never followed out of the checkout', { skip: process.platform === 'win32' && 'needs the right to create links' }, t => {
  const repository = temporaryRepository(t);
  symlinkSync('/etc/passwd', path.join(repository.directory, 'link'));
  assert.deepEqual(snapshotOf(t, repository).take().excluded, [{ path: 'link', reason: 'NOT_A_REGULAR_FILE' }]);
});

test('a snapshot with a credential in its text is refused, names only the place and leaves nothing behind', t => {
  const repository = temporaryRepository(t);
  const secret = ['sk', 'proj', 'a1B2c3D4'.repeat(6)].join('-');
  repository.write({ 'src/settings.ts': `// first line\nexport const key = '${secret}';\n` });
  const { candidate, take } = snapshotOf(t, repository);
  assert.throws(take, error => {
    assert.deepEqual([error.code, error.detail], ['LIVE_VALIDATION_SNAPSHOT_SECRET_FOUND', 'src/settings.ts:2']);
    assert.ok(!JSON.stringify({ ...error, message: error.message }).includes(secret));
    return true;
  });
  assert.equal(existsSync(candidate), false);
});

test('a credential is found in every encoding, and also in a file that calls itself binary', t => {
  const secret = ['sk', 'proj', 'a1B2c3D4'.repeat(6)].join('-');
  const line = `export const value = '${secret}';\n`;
  for (const [name, files] of Object.entries({
    'UTF-16, as Windows PowerShell writes it': { 'notes.txt': Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(line, 'utf16le')]) },
    'one NUL byte': { 'notes.txt': Buffer.from(`\0${line}`) },
    'marked as binary': { '.gitattributes': 'notes.txt binary\n', 'notes.txt': line },
    'the address of a database': { 'notes.txt': `postgresql://user:${'a1B2c3D4'}@db.arcanos-production.com/main\n` }
  })) {
    const repository = temporaryRepository(t);
    repository.write(files);
    assert.throws(snapshotOf(t, repository).take, error => error.code === 'LIVE_VALIDATION_SNAPSHOT_SECRET_FOUND' && error.detail === 'notes.txt:1', name);
  }
});

test('files that change while the snapshot is taken make no mixture', t => {
  const repository = temporaryRepository(t);
  repository.write({ 'source.txt': 'first', '.gitattributes': 'source.txt filter=moving\n' });
  // Git runs this filter each time it reads the file, so the second reading finds another content than the first.
  repository.git('config', 'filter.moving.clean', `"${process.execPath.replaceAll('\\', '/')}" -e "process.stdin.resume();process.stdin.on('end',()=>process.stdout.write(String(process.hrtime.bigint())))"`);
  const { candidate, take } = snapshotOf(t, repository);
  assert.throws(take, { code: 'LIVE_VALIDATION_SNAPSHOT_UNSTABLE' });
  assert.equal(existsSync(candidate), false);
});

test('a directory that is already there is refused and stays as it is', t => {
  const repository = temporaryRepository(t);
  const { candidate, take } = snapshotOf(t, repository);
  mkdirSync(candidate);
  writeFileSync(path.join(candidate, 'important.txt'), 'kept');
  assert.throws(take, { code: 'LIVE_VALIDATION_REPORT_DESTINATION_OCCUPIED' });
  assert.equal(readFileSync(path.join(candidate, 'important.txt'), 'utf8'), 'kept');
});

test('no credential of this process reaches Git or a filter that Git starts', t => {
  const repository = temporaryRepository(t);
  const names = ['OPENAI_API_KEY', 'GITHUB_TOKEN', 'DATABASE_URL', 'GIT_DIR'];
  const before = names.map(name => process.env[name]);
  t.after(() => names.forEach((name, index) => { if (before[index] === undefined) delete process.env[name]; else process.env[name] = before[index]; }));
  for (const name of names) process.env[name] = 'visible';
  // An alias that starts with "!" is a shell command, so it shows what Git hands on.
  const seen = runGit(repository.directory, ['-c', 'alias.show-environment=!env', 'show-environment']);
  assert.ok(/^PATH=/imu.test(seen) && !/visible/u.test(seen));
});

test('an unfinished merge has no single content to check', t => {
  const repository = temporaryRepository(t);
  repository.git('checkout', '--quiet', '-b', 'other');
  repository.commit({ 'source.txt': 'theirs' });
  repository.git('checkout', '--quiet', 'main');
  repository.commit({ 'source.txt': 'ours' });
  assert.throws(() => repository.git('merge', 'other'));
  const { candidate, take } = snapshotOf(t, repository);
  assert.throws(take, { code: 'LIVE_VALIDATION_SNAPSHOT_CONFLICTED' });
  assert.equal(existsSync(candidate), false);
});

test('a local commit is checked from its own objects, also when it was never pushed', async t => {
  const repository = temporaryRepository(t);
  const root = repository.directory;
  const offline = { get: () => assert.fail('the commit is already here') };
  const unpushed = repository.commit({ 'source.txt': 'never pushed' });
  repository.write({ 'source.txt': 'and not committed' });
  assert.deepEqual(await resolveLocalSubject(offline, { source: 'commit' }, { root }), { prNumber: null, baseSha: null, commitSha: unpushed, changedFiles: [], source: 'commit', local: true });
  assert.equal((await resolveLocalSubject(offline, { source: repository.head }, { root })).commitSha, repository.head);
  // With main known, the work can be narrowed like a pull request.
  repository.git('update-ref', 'refs/remotes/origin/main', repository.head);
  assert.deepEqual((await resolveLocalSubject(offline, { source: 'commit' }, { root })).changedFiles, ['source.txt']);

  const candidate = path.join(mkdtempSync(path.join(tmpdir(), 'arcanos-snapshot-test-')), 'candidate');
  t.after(() => rmSync(path.dirname(candidate), { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
  linkCandidate({ root, candidate });
  checkOutCandidate(candidate, unpushed);
  assert.equal(readFileSync(path.join(candidate, 'source.txt'), 'utf8'), 'never pushed', 'uncommitted edits stay out');
  assert.equal(statSync(path.join(candidate, '.git')).isDirectory(), true, 'it has its own index and branches');
});

test('main is looked up once and stays the selected commit when it moves on', async t => {
  const { directory: root } = temporaryRepository(t);
  let asked = 0;
  const github = gitHub({ main: () => sha(++asked === 1 ? 'a' : 'b') });
  assert.deepEqual(await resolveLocalSubject(github, { source: 'main' }, { root }), { prNumber: null, baseSha: null, commitSha: sha('a'), changedFiles: [], source: 'main', local: false });
  assert.deepEqual(github.asked, ['/git/ref/heads/main']);
  await assert.rejects(resolveLocalSubject({ get: async () => ({}) }, { source: 'main' }, { root }), { code: 'LIVE_VALIDATION_SOURCE_UNAVAILABLE' });
  await assert.rejects(resolveLocalSubject(gitHub(), { source: 'main' }, { root, signal: AbortSignal.abort() }), { code: 'LIVE_VALIDATION_CANCELLED' });
});

test('a commit has to belong to this repository, because GitHub also answers for forks', async t => {
  const { directory: root } = temporaryRepository(t);
  const local = (commit, options) => resolveLocalSubject(gitHub(options), { source: commit }, { root });
  const known = [sha('c')];
  assert.equal((await local(sha('c'), { known, contained: known })).commitSha, sha('c'));
  assert.equal((await local(sha('c'), { known, heads: known })).local, false);
  await assert.rejects(local(sha('c'), { known }), { code: 'LIVE_VALIDATION_SOURCE_FOREIGN' });
  await assert.rejects(local(sha('c')), { code: 'LIVE_VALIDATION_SOURCE_UNAVAILABLE' });
  assert.deepEqual(['main', 'commit', 'local', sha('c'), 'HEAD', 'origin/main', sha('0'), sha('c').slice(1), undefined].map(isValidationSource),
    [true, true, true, true, false, false, false, false, false]);
});

test('Railway gets a pull request, main or a pushed commit, and never work that is only here', async () => {
  const known = [sha('a'), sha('c')];
  const inspectUniversalPr = async (_github, { prNumber }, options) => { assert.equal(options.includeFiles, false); return { prNumber, commitSha: sha('d'), baseSha: sha('b'), changedFiles: [] }; };
  const resolve = (args, options = { known, contained: known }) => resolveHostedSubject(gitHub(options), args, { inspectUniversalPr });
  assert.deepEqual(await resolve({ prNumber: 1640 }), { source: 'pr', prNumber: 1640, commitSha: sha('d'), baseSha: sha('b'), treeSha: sha('7') });
  assert.deepEqual(await resolve({ source: 'main' }), { source: 'main', prNumber: null, baseSha: null, commitSha: sha('a'), treeSha: sha('7'), containedIn: 'main' });
  assert.deepEqual(await resolve({ source: sha('c') }, { known, heads: known }), { source: 'commit', prNumber: null, baseSha: null, commitSha: sha('c'), treeSha: sha('7'), containedIn: 'branch' });
  await assert.rejects(resolve({ source: sha('c') }, { known }), { code: 'LIVE_VALIDATION_SOURCE_FOREIGN' });
  for (const source of ['local', 'commit']) await assert.rejects(resolve({ source }), { code: 'LIVE_VALIDATION_SOURCE_NOT_ON_GITHUB' });
  await assert.rejects(resolve({ source: 'HEAD' }), { code: 'LIVE_VALIDATION_SOURCE_INVALID' });
});
