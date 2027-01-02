import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from '@jest/globals';
import yaml from 'js-yaml';

const CHECKOUT_ACTION =
  'actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1';
const SETUP_NODE_ACTION =
  'actions/setup-node@949feb2413d6458794dcd2491c4babbbce0c15c1';
const UPLOAD_ARTIFACT_ACTION =
  'actions/upload-artifact@cf430e030ddbb5b0abf93d22962f4752f3646cd9';
const RAILWAY_CLI_VERSION = '4.30.2';
const RAILWAY_CLI_ARCHIVE_SHA256 =
  'e8bd57fd6517b5cf387a9c072ce79fdc069fc0b877c171b58e325b22e96c9000';
const RAILWAY_PROJECT_TOKEN_SECRET =
  '${{ secrets.RAILWAY_PRODUCTION_PROJECT_TOKEN }}';
const RAILWAY_DATABASE_CERTIFICATE_SECRET =
  '${{ secrets.RAILWAY_PRODUCTION_DATABASE_CERTIFICATE }}';
const RAILWAY_TOKEN_STEPS = [
  'Verify paired Railway targets',
  'Deploy and verify Railway worker',
  'Deploy and verify Railway web pair',
  'Post-deploy web watchdog/budget regression check',
];
// Freeze the complete security-critical step bodies and checked-in executors
// so appended behavior cannot inherit the project token without review.
const INSTALL_STEP_RUN_SHA256 =
  '6eab131a43da49cf62f45780558cb138190c5e3566cd430d36a0713abef6c509';
const DEPLOYMENT_OBSERVER_SOURCE_SHA256 =
  '9af50cc6dcf98a5bf1f4efe7ec6b6fcea15b1b16f69e7adf30660c3865ac8998';
const DEPLOYMENT_METADATA_SHA256 =
  'c4cb28900cbf1ff3c8049a85ebb48948b2110a9c43a92c1f90024c53b222684f';
const DEPLOYMENT_SETTINGS_SHA256 =
  '6b72e2be3bb8d11433a0cc2b4ff331868757780e9919b3acf7a2f33d6c5c9f7d';
const TIMEOUT_WATCHDOG_SOURCE_SHA256 =
  '717a6cda82721d2eb53d6099f462c8738212785e288fbebc3d6855d222bd11e4';
const READINESS_VERIFIER_SOURCE_SHA256 =
  'a7ca9d9fb04dd15eb5901765cb311ff003d302d834619ef487e7cbd177b688c9';
const READ_ONLY_INSPECTION_SOURCE_SHA256 =
  '5c4144e41b036116195b08f4c69d13ac0d167ba4a3f2382f941e8b0b6a7627aa';
const TOKEN_STEP_RUN_SHA256 = {
  'Verify paired Railway targets':
    '8a590ff65e95c557a5fcd2b5daad65ce3ea51d3d228f55ed7ccf24449b256ec9',
  'Deploy and verify Railway worker':
    'c201922bfc44f403375254ba14395d12f1569a08a3aed357a956308391354103',
  'Deploy and verify Railway web pair':
    '53603cd9ee0d5cf6781e544624dfb786d4d002b1cf2b6be347846be0ce87dc78',
  'Post-deploy web watchdog/budget regression check':
    '0b3aa83aede25811a0a0a99eedd7e61ea4b5554f8f14c26368a7961ce62f3c96',
};
const TOKEN_STEP_REQUIRED_COMMAND = {
  'Verify paired Railway targets':
    'node scripts/railway-auto-deploy-observer.mjs active-id',
  'Deploy and verify Railway worker':
    'node scripts/railway-auto-deploy-observer.mjs enqueue',
  'Deploy and verify Railway web pair':
    'node scripts/railway-auto-deploy-observer.mjs enqueue',
  'Post-deploy web watchdog/budget regression check':
    'node scripts/check-railway-timeout-regressions.js',
};

const workflowText = readFileSync(
  '.github/workflows/railway-auto-deploy.yml',
  'utf8',
).replaceAll('\r\n', '\n');
const workflow = yaml.load(workflowText);
const deploymentObserverSource = readFileSync(
  'scripts/railway-auto-deploy-observer.mjs',
  'utf8',
).replaceAll('\r\n', '\n');
const timeoutWatchdogSource = readFileSync(
  'scripts/check-railway-timeout-regressions.js',
  'utf8',
).replaceAll('\r\n', '\n');
const readinessVerifierSource = readFileSync(
  'scripts/verify-railway-readiness-activation.mjs',
  'utf8',
).replaceAll('\r\n', '\n');

function job(name) {
  const value = workflow.jobs?.[name];
  expect(value).toBeDefined();
  return value ?? {};
}

function namedStep(jobName, stepName) {
  const value = job(jobName).steps?.find(step => step.name === stepName);
  expect(value).toBeDefined();
  return value ?? {};
}

function collectSecretReferences(value, references = []) {
  if (typeof value === 'string') {
    if (/\bsecrets\b/u.test(value)) {
      references.push(value);
    }
    return references;
  }

  if (Array.isArray(value)) {
    for (const item of value) {
      collectSecretReferences(item, references);
    }
    return references;
  }

  if (value && typeof value === 'object') {
    for (const child of Object.values(value)) {
      collectSecretReferences(child, references);
    }
  }

  return references;
}

function sha256(value) {
  return createHash('sha256').update(value).digest('hex');
}

describe('Railway auto-deploy supply-chain containment', () => {
  it('uses only the reviewed immutable Action commits', () => {
    const actionReferences = Object.values(workflow.jobs ?? {}).flatMap(
      workflowJob =>
        (workflowJob.steps ?? [])
          .map(step => step.uses)
          .filter(reference => reference !== undefined),
    );

    expect(actionReferences).toEqual([
      CHECKOUT_ACTION,
      SETUP_NODE_ACTION,
      CHECKOUT_ACTION,
      SETUP_NODE_ACTION,
      CHECKOUT_ACTION,
      SETUP_NODE_ACTION,
      UPLOAD_ARTIFACT_ACTION,
    ]);
    for (const reference of actionReferences) {
      expect(reference).toMatch(/^[^@\s]+@[0-9a-f]{40}$/u);
    }
  });

  it('verifies the exact Railway CLI archive before executing it', () => {
    const installStep = namedStep(
      'deploy-production',
      'Install verified Railway CLI',
    );
    const script = installStep.run ?? '';

    expect(installStep.shell).toBe('bash');
    expect(installStep.env).toEqual({
      RAILWAY_CLI_VERSION,
      RAILWAY_CLI_ARCHIVE_SHA256,
    });
    expect(script.split('\n').find(line => line.trim() !== '')).toBe(
      'set -euo pipefail',
    );
    expect(script).not.toMatch(/(?:\|\||;)\s*true/u);
    expect(script).toContain(
      'https://github.com/railwayapp/cli/releases/download/v${RAILWAY_CLI_VERSION}/railway-v${RAILWAY_CLI_VERSION}-x86_64-unknown-linux-gnu.tar.gz',
    );
    expect(script).toContain("curl --fail --silent --show-error --location");
    expect(script).toContain("--proto '=https'");
    expect(script).toContain('--tlsv1.2');
    expect(script).toMatch(
      /curl[\s\S]*"\$\{download_url\}" \\\n\s+--output "\$\{archive\}"/u,
    );
    expect(script).toContain(
      `printf '%s  %s\\n' "\${RAILWAY_CLI_ARCHIVE_SHA256}" "\${archive}" |`,
    );
    expect(script.split('\n')).toContain('  sha256sum --check --strict');
    expect(script).toContain('tar -xzf "${archive}" -C "${bin_dir}"');
    expect(script).toContain('"${bin_dir}/railway" --version');
    expect(script).toContain(
      'expected_version="railway ${RAILWAY_CLI_VERSION}"',
    );
    expect(script).toContain('test "${actual_version}" = "${expected_version}"');
    expect(script).toContain('echo "${bin_dir}" >> "${GITHUB_PATH}"');
    expect(script).not.toMatch(/npm|@railway\/cli/u);

    const downloadIndex = script.indexOf('curl ');
    const checksumIndex = script.indexOf('sha256sum --check --strict');
    const extractionIndex = script.indexOf('tar -xzf');
    const executionIndex = script.indexOf('"${bin_dir}/railway" --version');
    const versionCheckIndex = script.indexOf(
      'test "${actual_version}" = "${expected_version}"',
    );
    const pathPublicationIndex = script.indexOf(
      'echo "${bin_dir}" >> "${GITHUB_PATH}"',
    );
    expect(downloadIndex).toBeGreaterThanOrEqual(0);
    expect(checksumIndex).toBeGreaterThan(downloadIndex);
    expect(extractionIndex).toBeGreaterThan(checksumIndex);
    expect(executionIndex).toBeGreaterThan(extractionIndex);
    expect(versionCheckIndex).toBeGreaterThan(executionIndex);
    expect(pathPublicationIndex).toBeGreaterThan(versionCheckIndex);
    expect(sha256(script)).toBe(INSTALL_STEP_RUN_SHA256);
  });

  it('freezes the repository-owned executors that receive the project token', () => {
    expect(sha256(deploymentObserverSource)).toBe(
      DEPLOYMENT_OBSERVER_SOURCE_SHA256,
    );
    expect(sha256(readFileSync('.railway/settings.json', 'utf8').replaceAll('\r\n', '\n')))
      .toBe(DEPLOYMENT_SETTINGS_SHA256);
    expect(sha256(readFileSync('scripts/railway-deployment-metadata.mjs', 'utf8').replaceAll('\r\n', '\n')))
      .toBe(DEPLOYMENT_METADATA_SHA256);
    expect(sha256(timeoutWatchdogSource)).toBe(
      TIMEOUT_WATCHDOG_SOURCE_SHA256,
    );
    expect(sha256(readinessVerifierSource)).toBe(
      READINESS_VERIFIER_SOURCE_SHA256,
    );
    expect(sha256(readFileSync('scripts/railway-production-readonly-inspection.mjs', 'utf8')
      .replaceAll('\r\n', '\n'))).toBe(READ_ONLY_INSPECTION_SOURCE_SHA256);
  });

  it('exposes one project token only to the four paired Railway steps', () => {
    const deployJob = job('deploy-production');
    const deploySteps = deployJob.steps ?? [];
    const validationStep = namedStep(
      'deploy-production',
      'Validate deploy configuration',
    );

    expect(deployJob.env?.RAILWAY_TOKEN).toBeUndefined();
    expect(deployJob.env?.RAILWAY_API_TOKEN).toBeUndefined();
    expect(workflowText).not.toContain('RAILWAY_API_TOKEN');
    expect(workflowText).not.toContain('secrets.RAILWAY_TOKEN');

    expect(validationStep.env).toEqual({
      RAILWAY_PROJECT_TOKEN_CONFIGURED:
        "${{ secrets.RAILWAY_PRODUCTION_PROJECT_TOKEN != '' }}",
    });
    expect(validationStep.run).toContain(
      '"${RAILWAY_PROJECT_TOKEN_CONFIGURED}" != "true"',
    );
    expect(validationStep.run).not.toContain('${RAILWAY_TOKEN');

    const tokenSteps = deploySteps.filter(step =>
      Object.hasOwn(step.env ?? {}, 'RAILWAY_TOKEN'),
    );
    expect(tokenSteps.map(step => step.name)).toEqual(RAILWAY_TOKEN_STEPS);
    for (const step of tokenSteps) {
      expect(step.env).toEqual({
        RAILWAY_TOKEN: RAILWAY_PROJECT_TOKEN_SECRET,
      });
      expect(step.run).toContain(TOKEN_STEP_REQUIRED_COMMAND[step.name]);
      expect(step.run).not.toMatch(/(^|\s)npm(?:\s|$)/u);
      expect(sha256(step.run ?? '')).toBe(TOKEN_STEP_RUN_SHA256[step.name]);
    }

    expect(
      collectSecretReferences(workflow).sort(),
    ).toEqual(
      [
        "${{ secrets.RAILWAY_PRODUCTION_PROJECT_TOKEN != '' }}",
        ...RAILWAY_TOKEN_STEPS.map(() => RAILWAY_PROJECT_TOKEN_SECRET),
        RAILWAY_PROJECT_TOKEN_SECRET,
        RAILWAY_DATABASE_CERTIFICATE_SECRET,
      ].sort(),
    );

    expect(
      namedStep(
        'deploy-production',
        'Post-deploy web watchdog/budget regression check',
      ).run,
    ).toContain('node scripts/check-railway-timeout-regressions.js');
    expect(
      namedStep(
        'deploy-production',
        'Post-deploy web watchdog/budget regression check',
      ).run,
    ).not.toContain('npm run');

    const workerScript = namedStep(
      'deploy-production',
      'Deploy and verify Railway worker',
    ).run;
    expect(workerScript).toContain(
      '| env -u RAILWAY_TOKEN RAILWAY_SERVICE_ID="${RAILWAY_WORKER_SERVICE_ID}"',
    );
  });

  it('contains the read-only project token in one inspection step after token-free setup', () => {
    const inspectJob = job('inspect-production');
    const steps = inspectJob.steps;
    expect(inspectJob.env?.RAILWAY_TOKEN).toBeUndefined();
    expect(inspectJob.permissions).toEqual({ contents: 'read' });
    const privileged = steps.filter(step => Object.hasOwn(step.env ?? {}, 'RAILWAY_TOKEN'));
    expect(privileged.map(step => step.name)).toEqual(['Collect bounded read-only production receipt']);
    expect(privileged[0].env).toEqual({ RAILWAY_TOKEN: RAILWAY_PROJECT_TOKEN_SECRET,
      RAILWAY_PRODUCTION_DATABASE_CERTIFICATE: RAILWAY_DATABASE_CERTIFICATE_SECRET });
    expect(privileged[0].run).toBe('node scripts/railway-production-readonly-inspection.mjs');
    expect(collectSecretReferences(inspectJob)).toEqual([RAILWAY_PROJECT_TOKEN_SECRET, RAILWAY_DATABASE_CERTIFICATE_SECRET]);
    const install = namedStep('inspect-production', 'Install verified Railway CLI');
    expect(sha256(install.run)).toBe(INSTALL_STEP_RUN_SHA256);
    expect(install.env).toEqual({ RAILWAY_CLI_VERSION, RAILWAY_CLI_ARCHIVE_SHA256 });
    const dependencies = namedStep('inspect-production', 'Install inspection dependencies');
    expect(dependencies.run).toBe('npm ci --ignore-scripts --no-audit --no-fund');
    expect(dependencies.env).toBeUndefined();
    expect(steps.indexOf(dependencies)).toBeLessThan(steps.indexOf(privileged[0]));
    const artifact = namedStep('inspect-production', 'Preserve sanitized inspection receipt');
    expect(privileged[0].id).toBe('inspection');
    expect(artifact.if).toBe("always() && steps.inspection.outputs.inspection_receipt_written == 'true'");
    expect(artifact.uses).toBe(UPLOAD_ARTIFACT_ACTION);
    expect(artifact.with.path).toBe('${{ runner.temp }}/production-readonly-inspection.json');
    expect(artifact.env).toBeUndefined();
  });
});
