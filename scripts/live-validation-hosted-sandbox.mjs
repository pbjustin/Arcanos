import { spawnSync } from 'node:child_process';
import { existsSync, lstatSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const BWRAP = '/usr/bin/bwrap';
const NPM_REGISTRY = 'https://registry.npmjs.org';
const TRUSTED_ROOT = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const SYSTEM_PATH = ['/usr/bin', '/bin'];
const TOOL_NAMES = new Set(['git', 'node', 'npm', 'python', 'python3']);
const OFFLINE_KEYS = new Set(['LANG', 'LC_ALL', 'TZ', 'PYTHONPATH', 'PYTHONNOUSERSITE', 'RAILWAY_GIT_COMMIT_SHA',
  'GIT_CONFIG_NOSYSTEM', 'GIT_CONFIG_GLOBAL', 'GIT_TERMINAL_PROMPT', 'GIT_OPTIONAL_LOCKS',
  'ARCANOS_EVALUATION_STAGE_OUTPUT', 'NODE_ENV', 'FORCE_MOCK', 'ALLOW_MOCK_OPENAI', 'DISABLE_EXTERNAL_CALLS',
  'USE_MOCK_SERVICES', 'RUN_WORKERS', 'AI_MODEL']);
const FAIL = 'LIVE_VALIDATION_HOSTED_SANDBOX_COMMAND_FAILED';

function requireSandbox(condition) {
  if (!condition) throw Object.assign(new Error(FAIL), { code: FAIL });
}

function within(root, entry) {
  const relative = path.relative(root, entry);
  return relative === '' || !path.isAbsolute(relative) && relative !== '..' && !relative.startsWith('../');
}

function directory(entry) {
  requireSandbox(typeof entry === 'string' && path.isAbsolute(entry) && !lstatSync(entry).isSymbolicLink());
  const resolved = realpathSync(entry);
  requireSandbox(resolved === entry && lstatSync(resolved).isDirectory());
  return resolved;
}

function toolchain(environment) {
  const nodeBin = path.dirname(realpathSync(process.execPath));
  const permittedCache = process.env.RUNNER_TOOL_CACHE ?? '/opt/hostedtoolcache';
  const extraBins = (environment.PATH ?? '').split(':').filter(entry => path.isAbsolute(entry)
    && path.basename(entry) === 'bin' && within(permittedCache, entry) && existsSync(entry))
    .map(entry => realpathSync(entry)).filter(entry => within(permittedCache, entry));
  const bins = [...new Set([nodeBin, ...extraBins, ...SYSTEM_PATH])];
  const mounts = [...new Set(bins.map(bin => path.dirname(bin)).filter(root => root !== '/' && root !== '/usr'))];
  return { bins, mounts };
}

/** Adapt one candidate subprocess. The reviewed caller retains its evidence paths and exit status. */
export function createHostedCandidateCommand({ candidateRoot, scratchDirectory, executable, args,
  environment = process.env, registryInstall = false, npmCacheDirectory }) {
  requireSandbox(process.platform === 'linux' && typeof executable === 'string' && Array.isArray(args)
    && args.every(arg => typeof arg === 'string'));
  const candidate = directory(candidateRoot);
  const scratch = directory(scratchDirectory);
  const git = directory(path.join(candidate, '.git'));
  const cache = npmCacheDirectory === undefined ? undefined : directory(npmCacheDirectory);
  const { bins, mounts } = toolchain(environment);
  const overlaps = (a, b) => within(a, b) || within(b, a);
  const protectedRoots = ['/usr', '/etc', '/dev', '/proc', '/sys', '/run', ...mounts];
  requireSandbox(!overlaps(candidate, scratch) && !protectedRoots.some(root =>
    overlaps(root, candidate) || overlaps(root, scratch) || cache && overlaps(root, cache))
    && (!cache || ![candidate, scratch, realpathSync(TRUSTED_ROOT)].some(root => overlaps(root, cache))));

  const tools = bins.flatMap(bin => [...TOOL_NAMES].map(name => path.join(bin, name))).filter(existsSync);
  const selected = path.isAbsolute(executable) ? realpathSync(executable)
    : tools.find(entry => path.basename(entry) === executable);
  requireSandbox(selected && tools.some(entry => realpathSync(entry) === realpathSync(selected))
    && lstatSync(realpathSync(selected)).isFile());
  if (registryInstall) requireSandbox(cache && candidate === realpathSync(TRUSTED_ROOT));
  if (cache) requireSandbox(executable === 'npm' && args.length === 1 && args[0] === 'ci');

  const childEnv = Object.fromEntries(Object.entries(environment).filter(([key]) => OFFLINE_KEYS.has(key)));
  Object.assign(childEnv, { PATH: bins.join(':'), CI: 'true', HOME: scratch, TMP: scratch, TEMP: scratch, TMPDIR: scratch,
    XDG_CONFIG_HOME: scratch, npm_config_cache: cache ?? path.join(scratch, 'npm-cache'),
    npm_config_userconfig: path.join(scratch, 'user.npmrc'), npm_config_globalconfig: path.join(scratch, 'global.npmrc') });
  if (cache) {
    // Pacote can invoke npm again when preparing a pinned Git dependency.
    // Inherit both controls so the nested npm process cannot execute lifecycle scripts.
    Object.assign(childEnv, { npm_config_ignore_scripts: 'true', npm_config_script_shell: '/bin/false',
      npm_config_registry: NPM_REGISTRY, npm_config_git: '/usr/bin/git', GIT_CONFIG_NOSYSTEM: '1',
      GIT_CONFIG_GLOBAL: '/dev/null', GIT_TERMINAL_PROMPT: '0', GIT_ALLOW_PROTOCOL: 'https' });
    args = [...args, '--ignore-scripts', '--script-shell=/bin/false', '--git=/usr/bin/git',
      '--registry=' + NPM_REGISTRY, '--no-audit', '--no-fund', ...(registryInstall ? [] : ['--offline'])];
  }
  const npmrc = path.join(candidate, '.npmrc');
  const maskProjectConfig = cache && lstatSync(npmrc, { throwIfNoEntry: false });
  if (maskProjectConfig) requireSandbox(maskProjectConfig.isFile());
  const links = ['/bin', '/sbin', '/lib', '/lib64'].flatMap(entry => {
    if (!existsSync(entry)) return [];
    return lstatSync(entry).isSymbolicLink() ? ['--symlink', realpathSync(entry), entry] : ['--ro-bind', entry, entry];
  });
  return {
    executable: BWRAP,
    args: [
      '--unshare-user', '--disable-userns', '--unshare-pid', '--unshare-ipc', '--unshare-uts',
      ...(registryInstall ? [] : ['--unshare-net']), '--new-session', '--die-with-parent', '--cap-drop', 'ALL',
      '--ro-bind', '/usr', '/usr', ...links, '--proc', '/proc', '--dev', '/dev', '--tmpfs', '/tmp',
      ...['/etc/ssl', '/etc/ld.so.cache', '/etc/hosts', '/etc/resolv.conf', '/etc/nsswitch.conf', '/etc/passwd',
        '/etc/group', '/etc/localtime', ...mounts].flatMap(entry => ['--ro-bind-try', entry, entry]),
      '--bind', candidate, candidate, '--ro-bind', git, git, '--bind', scratch, scratch,
      ...(cache ? ['--bind', cache, cache] : []),
      ...(maskProjectConfig ? ['--ro-bind', '/dev/null', npmrc] : []),
      '--clearenv', ...Object.entries(childEnv).flatMap(([key, value]) => ['--setenv', key, value]),
      '--chdir', candidate, '--', selected, ...args,
    ],
    env: { PATH: SYSTEM_PATH.join(':') },
  };
}

/** Run a trusted workflow step without allowing candidate stdout to issue GitHub Actions commands. */
function runWorkflowCommand(argv) {
  const boundary = argv.indexOf('--');
  const [flag, candidateRoot] = argv;
  requireSandbox(process.env.GITHUB_ACTIONS === 'true' && flag === '--candidate-dir' && boundary >= 2);
  let registryInstall = false;
  let npmCacheDirectory;
  for (let index = 2; index < boundary; index++) {
    if (argv[index] === '--registry-install' && !registryInstall) registryInstall = true;
    else if (argv[index] === '--npm-cache-dir' && !npmCacheDirectory && index + 1 < boundary) npmCacheDirectory = argv[++index];
    else requireSandbox(false);
  }
  const [executable, ...args] = argv.slice(boundary + 1);
  requireSandbox(TOOL_NAMES.has(executable));
  const scratch = mkdtempSync(path.join(realpathSync(tmpdir()), 'arcanos-hosted-command-'));
  try {
    const command = createHostedCandidateCommand({ candidateRoot, scratchDirectory: scratch, executable, args,
      registryInstall, npmCacheDirectory });
    const result = spawnSync(command.executable, command.args, { env: command.env, stdio: 'ignore' });
    requireSandbox(result.status === 0 && !result.error && !result.signal);
  } finally {
    rmSync(scratch, { recursive: true });
  }
}

if (import.meta.main) {
  try {
    runWorkflowCommand(process.argv.slice(2));
    console.log('LIVE_VALIDATION_HOSTED_SANDBOX_COMMAND_PASS');
  } catch {
    console.error(FAIL);
    process.exitCode = 1;
  }
}
