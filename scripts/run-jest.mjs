import { spawnSync } from 'node:child_process';
import process from 'node:process';

function makeJestArgs(forwardedArgs, env) {
  const hasWorkerOverride = forwardedArgs.some((arg) =>
    arg === '--runInBand'
    || arg === '-i'
    || arg === '--maxWorkers'
    || arg.startsWith('--maxWorkers=')
    || arg === '--workerIdleMemoryLimit'
    || arg.startsWith('--workerIdleMemoryLimit=')
  );
  const boundedWorkerArgs = hasWorkerOverride
    ? []
    : [
        `--maxWorkers=${env.JEST_MAX_WORKERS?.trim() || '50%'}`,
        `--workerIdleMemoryLimit=${env.JEST_WORKER_IDLE_MEMORY_LIMIT?.trim() || '768MB'}`
      ];

  return [
    '--disable-warning=ExperimentalWarning',
    '--experimental-vm-modules',
    'node_modules/jest/bin/jest.js',
    ...boundedWorkerArgs,
    ...forwardedArgs
  ];
}

export function runScopedJest(checkout, args, env, timeout = 240_000, launch = spawnSync) {
  // The deadline belongs to Jest itself so it has exited before the caller removes evidence.
  return launch(process.execPath, [
    '--import', './scripts/test-env.mjs',
    ...makeJestArgs(['--runInBand', ...args], env)
  ], {
    cwd: checkout, env, windowsHide: true, stdio: 'ignore', timeout, killSignal: 'SIGKILL'
  });
}

if (import.meta.main) {
  await import('./test-env.mjs');
  const result = spawnSync(process.execPath, makeJestArgs(process.argv.slice(2), process.env), {
    env: process.env,
    stdio: 'inherit'
  });
  process.exit(result.status ?? 1);
}
