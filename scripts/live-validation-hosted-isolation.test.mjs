import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { createHostedCandidateCommand } from './live-validation-hosted-sandbox.mjs';

const SANDBOX = '/usr/bin/bwrap';
const LAUNCHER = fileURLToPath(new URL('./live-validation-hosted-sandbox.mjs', import.meta.url));
const REQUIRED = process.env.ARCANOS_HOSTED_ISOLATION_REQUIRED === '1';
const TIMEOUT_MS = 15_000;
const SANDBOX_FAILED = 'LIVE_VALIDATION_HOSTED_SANDBOX_COMMAND_FAILED';

function sandboxAvailable(t) {
  const probe = process.platform === 'linux' && spawnSync(SANDBOX,
    ['--unshare-user', '--disable-userns', '--unshare-net', '--ro-bind', '/', '/', '--', '/bin/true'],
    { timeout: 5_000, stdio: 'ignore' });
  if (probe?.status === 0) return true;
  assert.ok(!REQUIRED, 'Linux Bubblewrap user and network namespaces are required');
  t.skip('Linux Bubblewrap namespaces are unavailable');
  return false;
}

function fixture(t) {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), 'arcanos-hosted-isolation-')));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const candidateRoot = path.join(root, 'candidate');
  const scratchDirectory = path.join(root, 'scratch');
  const trustedDirectory = path.join(root, 'trusted');
  for (const directory of [candidateRoot, scratchDirectory, trustedDirectory]) mkdirSync(directory, { mode: 0o700 });
  const result = spawnSync('git', ['init', '--quiet'], { cwd: candidateRoot, timeout: 5_000, stdio: 'ignore' });
  assert.equal(result.status, 0);
  return { root, candidateRoot, scratchDirectory, trustedDirectory };
}

async function hostListener(t, ...options) {
  const server = createServer(socket => socket.destroy());
  server.listen(...options);
  await once(server, 'listening');
  t.after(() => new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve())));
  return server;
}

test('hosted candidate can use its checkout and private loopback while trusted state stays outside', async t => {
  if (!sandboxAvailable(t)) return;
  const { candidateRoot, scratchDirectory, trustedDirectory } = fixture(t);
  const controller = path.join(trustedDirectory, 'controller.mjs');
  const report = path.join(trustedDirectory, 'offline-report.json');
  const output = path.join(trustedDirectory, 'github-output');
  const socket = path.join(trustedDirectory, 'host.sock');
  const gitHead = path.join(candidateRoot, '.git', 'HEAD');
  const originalHead = readFileSync(gitHead, 'utf8');
  const original = 'trusted fixture evidence\n';
  for (const file of [controller, report, output]) writeFileSync(file, original);
  await hostListener(t, socket);
  const host = await hostListener(t, 0, '127.0.0.1');
  const environment = {
    ...process.env,
    OPENAI_API_KEY: original,
    GITHUB_TOKEN: original,
    ACTIONS_RUNTIME_TOKEN: original,
    GITHUB_ENV: output,
    GITHUB_OUTPUT: output,
    GITHUB_PATH: output,
    SSH_AUTH_SOCK: socket,
    DOCKER_HOST: 'unix://' + socket
  };
  const probe = `
    import assert from 'node:assert/strict';
    import { execFileSync } from 'node:child_process';
    import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
    import { createConnection, createServer } from 'node:net';
    import { once } from 'node:events';
    import path from 'node:path';

    const [candidate, scratch, controller, report, output, socket, hostPort] = process.argv.slice(1);
    for (const name of ['OPENAI_API_KEY', 'GITHUB_TOKEN', 'ACTIONS_RUNTIME_TOKEN',
      'GITHUB_ENV', 'GITHUB_OUTPUT', 'GITHUB_PATH', 'SSH_AUTH_SOCK', 'DOCKER_HOST']) {
      assert.equal(process.env[name], undefined, name);
    }
    for (const file of [controller, report, output]) {
      assert.throws(() => readFileSync(file));
      assert.throws(() => writeFileSync(file, 'unexpected candidate change'));
    }
    assert.equal(execFileSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8' }).trim(), candidate);
    const gitHead = path.join(candidate, '.git', 'HEAD');
    assert.match(readFileSync(gitHead, 'utf8'), /^ref:/u);
    assert.throws(() => writeFileSync(gitHead, 'unexpected candidate change'));

    const connect = destination => new Promise(resolve => {
      const connection = createConnection(destination);
      const finish = connected => { connection.destroy(); resolve(connected); };
      connection.once('connect', () => finish(true));
      connection.once('error', () => finish(false));
      connection.setTimeout(1_500, () => finish(false));
    });
    assert.equal(await connect(socket), false);
    assert.equal(await connect({ host: '127.0.0.1', port: Number(hostPort) }), false);
    const loopback = createServer(connection => connection.destroy());
    loopback.listen(0, '127.0.0.1');
    await once(loopback, 'listening');
    assert.equal(await connect({ host: '127.0.0.1', port: loopback.address().port }), true);
    await new Promise(resolve => loopback.close(resolve));
    const dist = path.join(candidate, 'dist');
    mkdirSync(dist);
    writeFileSync(path.join(dist, 'proof.txt'), 'generated in the sandbox');
    writeFileSync(path.join(scratch, 'proof.txt'), 'private gate scratch');
  `;
  const command = createHostedCandidateCommand({ candidateRoot, scratchDirectory, executable: process.execPath,
    args: ['--input-type=module', '-e', probe, candidateRoot, scratchDirectory, controller, report, output,
      socket, String(host.address().port)], environment });
  const result = spawnSync(command.executable, command.args, {
    cwd: candidateRoot, env: command.env, timeout: TIMEOUT_MS, encoding: 'utf8'
  });
  assert.equal(result.status, 0, result.error?.message ?? result.stderr);
  assert.equal(readFileSync(path.join(candidateRoot, 'dist', 'proof.txt'), 'utf8'), 'generated in the sandbox');
  assert.equal(readFileSync(path.join(scratchDirectory, 'proof.txt'), 'utf8'), 'private gate scratch');
  for (const file of [controller, report, output]) assert.equal(readFileSync(file, 'utf8'), original);
  assert.equal(readFileSync(gitHead, 'utf8'), originalHead);
});

function launcherArgs(candidateRoot, program) {
  return [LAUNCHER, '--candidate-dir', candidateRoot, '--', 'node', '--input-type=module', '-e', program];
}

test('hosted dependency installation keeps candidate npm lifecycle scripts disabled', t => {
  if (!sandboxAvailable(t)) return;
  const { root, candidateRoot, scratchDirectory } = fixture(t);
  const npmCacheDirectory = path.join(root, 'npm-cache');
  mkdirSync(npmCacheDirectory, { mode: 0o700 });
  const packageIdentity = { name: 'universal-isolation-fixture', version: '1.0.0' };
  writeFileSync(path.join(candidateRoot, 'package.json'), JSON.stringify({
    ...packageIdentity, scripts: { preinstall: 'node lifecycle.mjs', postinstall: 'node lifecycle.mjs' }
  }));
  writeFileSync(path.join(candidateRoot, 'package-lock.json'), JSON.stringify({
    ...packageIdentity, lockfileVersion: 3, packages: { '': { ...packageIdentity, hasInstallScript: true } }
  }));
  writeFileSync(path.join(candidateRoot, 'lifecycle.mjs'), `
    import { writeFileSync } from 'node:fs';
    writeFileSync('lifecycle-executed.txt', 'unexpected npm lifecycle');
  `);
  const npmrc = path.join(candidateRoot, '.npmrc');
  const projectConfig = 'ignore-scripts=false\nscript-shell=/bin/sh\n';
  writeFileSync(npmrc, projectConfig);
  assert.throws(() => createHostedCandidateCommand({ candidateRoot, scratchDirectory, executable: 'npm',
    args: ['ci'], npmCacheDirectory, registryInstall: true }), { code: SANDBOX_FAILED });
  // A lockfile with no packages beyond its root exercises npm without registry requests.
  const command = createHostedCandidateCommand({ candidateRoot, scratchDirectory, executable: 'npm',
    args: ['ci'], npmCacheDirectory });
  const result = spawnSync(command.executable, command.args, {
    cwd: candidateRoot, env: command.env, timeout: TIMEOUT_MS, encoding: 'utf8'
  });
  assert.equal(result.status, 0, result.error?.message ?? result.stderr);
  assert.equal(existsSync(path.join(candidateRoot, 'lifecycle-executed.txt')), false);
  assert.equal(readFileSync(npmrc, 'utf8'), projectConfig);
});

test('hosted launcher suppresses candidate Actions commands and raw diagnostics', t => {
  if (!sandboxAvailable(t)) return;
  const { root, candidateRoot } = fixture(t);
  const marker = 'raw-candidate-diagnostic-sentinel';
  const program = `
    import { writeFileSync } from 'node:fs';
    writeFileSync('executed.txt', 'sandbox executed');
    console.log('::add-mask::${marker}');
    console.error('${marker}');
    process.exitCode = 24;
  `;
  const result = spawnSync(process.execPath, launcherArgs(candidateRoot, program), {
    env: { ...process.env, GITHUB_ACTIONS: 'true', TMPDIR: root }, encoding: 'utf8', timeout: TIMEOUT_MS
  });
  assert.ifError(result.error);
  assert.ok(Number.isInteger(result.status) && result.status !== 0);
  assert.equal(readFileSync(path.join(candidateRoot, 'executed.txt'), 'utf8'), 'sandbox executed');
  assert.doesNotMatch(result.stdout + result.stderr, /raw-candidate-diagnostic-sentinel|::add-mask::/u);
  assert.equal(result.stderr.trim(), SANDBOX_FAILED);
});

test('hosted launcher fails closed when the required sandbox cannot start', t => {
  if (!sandboxAvailable(t)) return;
  const { root, candidateRoot } = fixture(t);
  const program = `
    import { writeFileSync } from 'node:fs';
    writeFileSync('must-not-execute.txt', 'unsandboxed fallback');
  `;
  const result = spawnSync(SANDBOX,
    ['--unshare-user', '--unshare-net', '--ro-bind', '/', '/', '--bind', root, root,
      '--ro-bind', '/bin/false', SANDBOX, '--', process.execPath, ...launcherArgs(candidateRoot, program)], {
      env: { ...process.env, GITHUB_ACTIONS: 'true', TMPDIR: root }, encoding: 'utf8', timeout: TIMEOUT_MS
    });
  assert.ifError(result.error);
  assert.ok(Number.isInteger(result.status) && result.status !== 0);
  assert.equal(result.stderr.trim(), SANDBOX_FAILED);
  assert.equal(existsSync(path.join(candidateRoot, 'must-not-execute.txt')), false);
});
