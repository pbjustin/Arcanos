/**
 * What a validation run checks: a pull request, merged main, one commit, the current local commit or uncommitted work.
 *
 * Selecting a source never decides where it runs or whether it may spend anything. Every source ends as one exact
 * commit. Uncommitted work becomes a commit in the candidate's own repository, so the same work always gives the same
 * identifier, and nothing is written to the operator's checkout, index or branches.
 */
import { execFileSync } from 'node:child_process';
import { appendFileSync, copyFileSync, existsSync, lstatSync, mkdirSync, rmSync } from 'node:fs';
import path from 'node:path';
import { parseAddedLines, scanLineForSecretLeaks } from '../check-commit-guard.js';

const REPO_API = '/repos/pbjustin/Arcanos';
const ORIGIN = 'https://github.com/pbjustin/Arcanos.git';
const SHA = /^(?!0{40}$)[a-f0-9]{40}$/u;
const MAXIMUM_FILE_BYTES = 5 * 1024 * 1024;
export const LOCAL_SOURCES = Object.freeze(['local', 'commit']);
export const isValidationSource = value => value === 'main' || LOCAL_SOURCES.includes(value) || SHA.test(value ?? '');

function requireSource(condition, code, detail) {
  if (!condition) throw Object.assign(new Error(code), { code, ...(detail ? { detail } : {}) });
}

/** Files that belong to this computer or could hold a credential. Git already leaves out everything that is ignored. */
const PRIVATE_PATHS = [
  [/(?:^|\/)(?:\.env(?:[._-][^/]*)?|[^/]+\.env(?:\.[^/]*)?)(?<!\.example)$/iu, 'ENVIRONMENT_FILE'],
  [/(?:^|\/)(?:\.npmrc|\.netrc|\.pgpass|\.pypirc|\.git-credentials|\.envrc)$/iu, 'CREDENTIAL_FILE'],
  [/(?:^|\/)\.(?:aws|ssh|gnupg|azure|kube)\//iu, 'CREDENTIAL_FILE'],
  [/(?:^|\/)(?:id_(?:rsa|dsa|ecdsa|ed25519)(?:\.pub)?|(?:credentials?|secrets?)(?:\.(?:json|ya?ml|txt|toml|ini))?|service[-_]?account[^/]*\.(?:json|ya?ml|txt|toml|ini))$/iu, 'CREDENTIAL_FILE'],
  [/\.(?:pem|key|p12|pfx|jks|keystore|kdbx|ppk|asc|gpg)$/iu, 'CREDENTIAL_FILE'],
  [/\.(?:sqlite3?|db|dump|bak|rdb|aof|log|zip|tar|t?gz|7z|rar|dmp)$/iu, 'LOCAL_DATA'],
  [/(?:^|\/)(?:settings\.local\.json|node_modules\/.*|\.venv\/.*|local_artifacts\/.*)$/iu, 'LOCAL_DATA']
];
/** Why a changed file stays out of a snapshot, or nothing. */
export function snapshotExclusion(name, stat) {
  const reason = PRIVATE_PATHS.find(([pattern]) => pattern.test(name))?.[1];
  if (reason) return reason;
  if (!stat) return undefined; // It was deleted, and that belongs to the change.
  if (!stat.isFile()) return 'NOT_A_REGULAR_FILE';
  return stat.size > MAXIMUM_FILE_BYTES ? 'LARGER_THAN_5_MIB' : undefined;
}

/** Lookup names only. No credential, and none of the variables that redirect Git, reaches a Git process or a filter that it starts. */
const GIT_NAMES = /^(?:PATH|PATHEXT|SYSTEMROOT|SYSTEMDRIVE|WINDIR|COMSPEC|HOME|HOMEDRIVE|HOMEPATH|USERPROFILE|APPDATA|LOCALAPPDATA|XDG_CONFIG_HOME|PROGRAMDATA|PROGRAMFILES.*|TEMP|TMP|TMPDIR|LANG|LC_ALL)$/iu;
/** A candidate ignores personal and system settings. The operator's checkout needs them, for example for its line endings. */
const ISOLATED = Object.freeze({ GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: process.platform === 'win32' ? 'NUL' : '/dev/null' });
export function runGit(directory, args, { env = {}, input, encoding = 'utf8' } = {}) {
  const output = execFileSync('git', ['-c', 'core.fsmonitor=false', '-c', 'core.pager=cat', ...args], { cwd: directory, encoding, input,
    env: { ...Object.fromEntries(Object.entries(process.env).filter(([name]) => GIT_NAMES.test(name))), GIT_TERMINAL_PROMPT: '0', ...env },
    maxBuffer: 256 * 1024 * 1024, timeout: 120_000, windowsHide: true, stdio: [input === undefined ? 'ignore' : 'pipe', 'pipe', 'ignore'] });
  return encoding === 'utf8' ? output.trim() : output;
}
const hasCommit = (directory, sha) => { try { runGit(directory, ['cat-file', '-e', sha + '^{commit}']); return true; } catch { return false; } };

/** What a local source changes compared with main, so that it can be narrowed like a pull request. Without main, nothing can be narrowed. */
function changedSinceMain(root, headSha, { repository = root, commitSha = headSha } = {}) {
  try {
    const base = runGit(root, ['merge-base', 'refs/remotes/origin/main', headSha]);
    return runGit(repository, ['diff', '--name-only', '--no-renames', '-z', base, commitSha]).split('\0').filter(Boolean);
  } catch { return []; }
}

/**
 * GitHub answers for a commit of any fork as well. Only one that main contains, or that a branch of this repository
 * points to, belongs to it.
 */
export async function assertRepositoryCommit(github, commitSha, { signal } = {}) {
  const read = async route => { try { return await github.get(REPO_API + route, { signal }); } catch { return undefined; } };
  const commit = await read('/git/commits/' + commitSha);
  requireSource(!signal?.aborted, 'LIVE_VALIDATION_CANCELLED');
  requireSource(commit?.sha === commitSha && SHA.test(commit.tree?.sha ?? ''), 'LIVE_VALIDATION_SOURCE_UNAVAILABLE');
  // The second page leaves out the list of files, which can be very long.
  const compared = await read(`/compare/${commitSha}...main?per_page=1&page=2`);
  const contained = ['ahead', 'identical'].includes(compared?.status) && compared.merge_base_commit?.sha === commitSha;
  const heads = contained ? [] : await read(`/commits/${commitSha}/branches-where-head`);
  requireSource(!signal?.aborted, 'LIVE_VALIDATION_CANCELLED');
  requireSource(contained || Array.isArray(heads) && heads.some(branch => branch?.commit?.sha === commitSha), 'LIVE_VALIDATION_SOURCE_FOREIGN');
  return { treeSha: commit.tree.sha, containedIn: contained ? 'main' : 'branch' };
}
/** The newest commit of main, asked once. Whoever uses the answer keeps it, also when main moves on. */
async function lookUpMain(github, { signal } = {}) {
  let sha;
  try { sha = (await github.get(REPO_API + '/git/ref/heads/main', { signal })).object?.sha; } catch { /* The check below explains it. */ }
  requireSource(!signal?.aborted, 'LIVE_VALIDATION_CANCELLED');
  requireSource(SHA.test(sha ?? ''), 'LIVE_VALIDATION_SOURCE_UNAVAILABLE');
  return sha;
}

/**
 * Resolve a source without a pull request for this computer. `local` says that the commit's objects are already here,
 * so no network is needed for them. A named commit may therefore be one that was never pushed.
 */
export async function resolveLocalSubject(github, { source, candidateDirectory }, { root, signal } = {}) {
  const subject = (commitSha, extra) => ({ prNumber: null, baseSha: null, commitSha, changedFiles: [], source, ...extra });
  if (LOCAL_SOURCES.includes(source)) {
    const commitSha = runGit(root, ['rev-parse', 'HEAD']);
    // Uncommitted work gets its own identifier when the snapshot is taken.
    return subject(commitSha, { local: true, changedFiles: source === 'commit' ? changedSinceMain(root, commitSha) : [] });
  }
  const commitSha = source === 'main' ? await lookUpMain(github, { signal }) : source;
  if (candidateDirectory) return subject(commitSha, { local: false }); // A prepared checkout proves its own commit.
  if (hasCommit(root, commitSha)) return subject(commitSha, { local: true });
  if (source !== 'main') await assertRepositoryCommit(github, commitSha, { signal });
  return subject(commitSha, { local: false });
}

/** Resolve what Railway may build: a commit that this repository has on GitHub. A pull request keeps its own checks. */
export async function resolveHostedSubject(github, args, { signal, inspectUniversalPr }) {
  if (args.prNumber) {
    const { prNumber, commitSha, baseSha } = await inspectUniversalPr(github, args, { includeFiles: false, signal });
    const commit = await github.get(`${REPO_API}/commits/${commitSha}`, { signal });
    requireSource(commit?.sha === commitSha && SHA.test(commit.commit?.tree?.sha ?? ''), 'LIVE_VALIDATION_GITHUB_METADATA_UNAVAILABLE');
    return { source: 'pr', prNumber, commitSha, baseSha, treeSha: commit.commit.tree.sha };
  }
  requireSource(!LOCAL_SOURCES.includes(args.source), 'LIVE_VALIDATION_SOURCE_NOT_ON_GITHUB');
  requireSource(isValidationSource(args.source), 'LIVE_VALIDATION_SOURCE_INVALID');
  const main = args.source === 'main';
  const commitSha = main ? await lookUpMain(github, { signal }) : args.source;
  const { treeSha, containedIn } = await assertRepositoryCommit(github, commitSha, { signal });
  return { source: main ? 'main' : 'commit', prNumber: null, baseSha: null, commitSha, treeSha, containedIn };
}

/** An empty repository that reads the operator's objects and never writes to them. */
export function linkCandidate({ root, candidate }) {
  mkdirSync(candidate);
  runGit(candidate, ['init', '--quiet'], { env: ISOLATED });
  const common = path.resolve(root, runGit(root, ['rev-parse', '--git-common-dir']));
  const objects = path.join(common, 'objects').replaceAll('\\', '/');
  appendFileSync(path.join(candidate, '.git', 'objects', 'info', 'alternates'), objects + '\n');
  // A shallow checkout ends its history on purpose. The candidate has to know that, or Git reports missing commits.
  if (existsSync(path.join(common, 'shallow'))) copyFileSync(path.join(common, 'shallow'), path.join(candidate, '.git', 'shallow'));
  runGit(candidate, ['remote', 'add', 'origin', ORIGIN], { env: ISOLATED });
  return objects;
}
export function checkOutCandidate(candidate, commitSha) {
  runGit(candidate, ['-c', 'core.autocrlf=false', '-c', 'advice.detachedHead=false', 'checkout', '--quiet', '--no-overwrite-ignore', '--detach', commitSha], { env: ISOLATED });
}

/** Names of everything that differs from HEAD, without what Git ignores. A half-finished merge has no single content. */
function changedPaths(root) {
  const entries = runGit(root, ['status', '--porcelain=v1', '-z', '--untracked-files=all', '--no-renames'], { encoding: 'buffer' }).toString('utf8').split('\0').filter(Boolean);
  requireSource(entries.every(entry => !/^(?:DD|AU|UD|UA|DU|AA|UU) /u.test(entry)), 'LIVE_VALIDATION_SNAPSHOT_CONFLICTED');
  return entries.map(entry => entry.slice(3)).sort();
}

/**
 * Turn the uncommitted work of `root` into one commit inside `candidate`. The index, the new objects and the commit
 * live only there. The date is the one of HEAD and the author is fixed, so the same work gives the same commit. A
 * refused snapshot leaves nothing behind, because its objects could hold what it was refused for.
 */
export function createLocalSnapshot({ root, candidate }) {
  // Whatever is already there belongs to somebody, so it is never cleaned up here.
  requireSource(!existsSync(candidate), 'LIVE_VALIDATION_REPORT_DESTINATION_OCCUPIED');
  try { return takeSnapshot({ root, candidate }); } catch (error) {
    rmSync(candidate, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    throw error;
  }
}
function takeSnapshot({ root, candidate }) {
  const baseCommitSha = runGit(root, ['rev-parse', 'HEAD']);
  const objects = linkCandidate({ root, candidate });
  const own = path.join(candidate, '.git');
  const index = path.join(own, 'arcanos-snapshot-index');
  const env = { GIT_INDEX_FILE: index, GIT_OBJECT_DIRECTORY: path.join(own, 'objects'), GIT_ALTERNATE_OBJECT_DIRECTORIES: objects };
  const excluded = []; const included = [];
  for (const name of changedPaths(root)) {
    const reason = snapshotExclusion(name, lstatSync(path.join(root, name), { throwIfNoEntry: false }));
    if (reason) excluded.push({ path: name, reason }); else included.push(name);
  }
  const writeTree = () => {
    rmSync(index, { force: true });
    runGit(root, ['read-tree', 'HEAD'], { env });
    if (included.length) {
      // Without the LFS filter, because it would store objects in the operator's repository.
      runGit(root, ['-c', 'filter.lfs.clean=', '-c', 'filter.lfs.process=', '-c', 'filter.lfs.required=false', '--literal-pathspecs', 'add', '--all',
        '--pathspec-from-file=-', '--pathspec-file-nul'], { env, input: included.join('\0') });
    }
    return runGit(root, ['write-tree'], { env });
  };
  const treeSha = writeTree();
  // Every file is read as text, whatever it calls itself. PowerShell writes UTF-16, which has a NUL after each ordinary character.
  const added = runGit(root, ['diff', '--cached', '--text', '--unified=0', '--no-color', '--no-ext-diff', 'HEAD'], { env, encoding: 'buffer' }).toString('utf8').replaceAll('\0', '');
  const leaks = parseAddedLines(added).filter(line => scanLineForSecretLeaks(line).length > 0);
  // Name the place, never the text.
  requireSource(leaks.length === 0, 'LIVE_VALIDATION_SNAPSHOT_SECRET_FOUND', leaks.slice(0, 5).map(line => `${line.file}:${line.line}`).join(', '));
  // A file that was saved in the meantime would make a mixture that nobody ever had on disk.
  requireSource(writeTree() === treeSha && runGit(root, ['rev-parse', 'HEAD']) === baseCommitSha, 'LIVE_VALIDATION_SNAPSHOT_UNSTABLE');
  rmSync(index, { force: true });

  let commitSha = baseCommitSha;
  if (runGit(root, ['rev-parse', 'HEAD^{tree}']) !== treeSha) {
    const date = runGit(root, ['show', '-s', '--format=%cI', 'HEAD']);
    const person = { NAME: 'ARCANOS validation snapshot', EMAIL: 'snapshot@localhost.invalid', DATE: date };
    commitSha = runGit(root, ['commit-tree', treeSha, '-p', baseCommitSha, '-m', 'Uncommitted work for validation'], { env: { ...env,
      ...Object.fromEntries(['AUTHOR', 'COMMITTER'].flatMap(role => Object.entries(person).map(([key, value]) => [`GIT_${role}_${key}`, value]))) } });
  }
  checkOutCandidate(candidate, commitSha);
  return { commitSha, treeSha, baseCommitSha, changed: included, excluded, changedFiles: changedSinceMain(root, baseCommitSha, { repository: candidate, commitSha }) };
}
