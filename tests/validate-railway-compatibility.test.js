import { describe, expect, it } from '@jest/globals';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  extractEnvTemplateKeys,
  validateConfig,
  validateDockerfile,
  validateEnvTemplate,
  validateRailwayIgnore,
} from '../scripts/validate-railway-compatibility.js';

const repositoryRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '..',
);
const expectedNodeVersion = '24.18.1';
const expectedNpmVersion = '11.16.0';

function readRepositoryFile(relativePath) {
  return fs.readFileSync(path.join(repositoryRoot, relativePath), 'utf8');
}

function readRepositoryJson(relativePath) {
  return JSON.parse(readRepositoryFile(relativePath));
}

function normalizeYamlScalar(value) {
  return value.trim().replace(/^['"]|['"]$/gu, '');
}

function buildMinimalDockerfile() {
  return [
    'RUN test "$(node -p \'process.versions.node\')" = "24.18.1" && \\',
    '    test "$(npm --version)" = "11.16.0"',
    'ENV RAILWAY_CLI_BIN=/usr/local/bin/railway-native',
    'RUN railway_cli_url=https://github.com/railwayapp/cli/releases/download/v4.30.2/railway-v4.30.2-x86_64-unknown-linux-musl.tar.gz',
    'railway_cli_sha256=7dd6633ced5c0ac579cbeb1842bc7e4bc14cfd2d43ea2e3a00b376320f80d1ce',
    'for attempt in 1 2 3 4 5; do',
    'wget -qO "${railway_cli_archive}" "${railway_cli_url}"',
    'printf \'%s  %s\\n\' "${railway_cli_sha256}" "${railway_cli_archive}" | sha256sum -c -',
    'done; \\',
    'test "${railway_cli_downloaded}" = true;',
    'tar -xzf /tmp/railway-cli.tar.gz',
    'ln -s /usr/local/bin/railway-native /usr/local/bin/railway',
    'test "$(/usr/local/bin/railway-native --version)" = "railway 4.30.2"',
    'test "$(railway --version)" = "railway 4.30.2"',
    'COPY .railway/railway.ts .railway/settings.json ./.railway/',
    'COPY prisma/ ./prisma/',
    'COPY vendor/ ./vendor/',
    'RUN npm install --include=dev --no-audit --no-fund && \\',
    '    npx --yes prisma@5.22.0 generate --schema ./prisma/schema.prisma && \\',
    '    npm run build',
    'CMD ["node", "scripts/start-railway-service-with-integrity.mjs"]',
  ].join('\n');
}

describe('validate-railway-compatibility', () => {
  it('pins the supported Node and bundled npm versions across Railpack, CI, containers, workspaces, and maintained guidance', () => {
    const expectedEngines = {
      node: expectedNodeVersion,
      npm: expectedNpmVersion,
    };
    const rootManifest = readRepositoryJson('package.json');
    const workersManifest = readRepositoryJson('workers/package.json');
    const runtimeManifest = readRepositoryJson('arcanos-ai-runtime/package.json');
    const rootLock = readRepositoryJson('package-lock.json');
    const workersLock = readRepositoryJson('workers/package-lock.json');
    const runtimeLock = readRepositoryJson('arcanos-ai-runtime/package-lock.json');

    expect(readRepositoryFile('.nvmrc').trim()).toBe(expectedNodeVersion);
    for (const manifest of [rootManifest, workersManifest, runtimeManifest]) {
      expect(manifest.engines).toEqual(expectedEngines);
      expect(manifest.packageManager).toBeUndefined();
    }
    expect(rootLock.packages[''].engines).toEqual(expectedEngines);
    expect(rootLock.packages.workers.engines).toEqual(expectedEngines);
    expect(rootLock.packages['arcanos-ai-runtime'].engines).toEqual(expectedEngines);
    expect(workersLock.packages[''].engines).toEqual(expectedEngines);
    expect(runtimeLock.packages[''].engines).toEqual(expectedEngines);

    expect(rootManifest.devDependencies['@types/node']).toBe('^24.3.0');
    expect(workersManifest.devDependencies['@types/node']).toBe('^24.3.0');
    expect(runtimeManifest.devDependencies['@types/node']).toBe('^24.3.0');
    expect(rootManifest.overrides.router['path-to-regexp']).toBe('8.4.0');
    expect(rootManifest.allowScripts).toEqual({
      '@prisma/client@5.22.0': true,
      'msgpackr-extract@3.0.3': true,
      'unrs-resolver@1.11.1': true,
    });
    for (const lock of [rootLock, workersLock, runtimeLock]) {
      const nodeTypeVersions = Object.entries(lock.packages)
        .filter(([packagePath]) => packagePath.endsWith('node_modules/@types/node'))
        .map(([, metadata]) => metadata.version);
      expect(nodeTypeVersions).not.toHaveLength(0);
      expect(nodeTypeVersions.every(version => version.startsWith('24.'))).toBe(true);
    }

    const workflowDirectory = path.join(repositoryRoot, '.github', 'workflows');
    const workflowNames = fs.readdirSync(workflowDirectory)
      .filter(name => /\.ya?ml$/u.test(name));
    let setupNodeStepCount = 0;
    for (const workflowName of workflowNames) {
      const workflow = readRepositoryFile(path.join('.github', 'workflows', workflowName));
      const lines = workflow.split(/\r?\n/u);
      for (let index = 0; index < lines.length; index += 1) {
        if (!/uses:\s*actions\/setup-node@/u.test(lines[index])) {
          continue;
        }
        setupNodeStepCount += 1;
        const selectorLine = lines.slice(index + 1, index + 8)
          .find(line => /^\s*node-version:\s*/u.test(line));
        expect(selectorLine).toBeDefined();
        const selector = normalizeYamlScalar(
          selectorLine.replace(/^\s*node-version:\s*/u, ''),
        );
        expect([
          expectedNodeVersion,
          '${{ env.NODE_VERSION }}',
          '${{ matrix.node-version }}',
        ]).toContain(selector);
      }
      if (workflow.includes('${{ env.NODE_VERSION }}')) {
        expect(workflow).toMatch(/^\s*NODE_VERSION:\s*['"]?24\.18\.1['"]?\s*$/mu);
      }
      if (workflow.includes('${{ matrix.node-version }}')) {
        expect(workflow).toMatch(/^\s*node-version:\s*\[\s*['"]?24\.18\.1['"]?\s*\]\s*$/mu);
      }
    }
    expect(setupNodeStepCount).toBeGreaterThan(0);

    for (const [dockerfilePath, expectedStageCount] of [
      ['Dockerfile', 1],
      ['Dockerfile.phase2e-postgres18-integration', 1],
      ['Dockerfile.phase2e-validator', 2],
    ]) {
      const baseImages = readRepositoryFile(dockerfilePath)
        .split(/\r?\n/u)
        .filter(line => /^FROM\s+/u.test(line));
      expect(baseImages).toHaveLength(expectedStageCount);
      expect(baseImages.every(line =>
        line === `FROM node:${expectedNodeVersion}-alpine` ||
        line === `FROM node:${expectedNodeVersion}-alpine AS runtime-verifier-build`
      )).toBe(true);
    }
    expect(readRepositoryFile('daemon-python/Dockerfile.local-agent-tests')).toContain(
      'FROM node:24.18.1-bookworm-slim@sha256:235600a8101ab264e117b1768e925532262668dc9b581ef1dd7d96ced463b8e7',
    );

    for (const guidancePath of [
      'AGENTS.md',
      'README.md',
      'CONTRIBUTING.md',
      'docs/RUN_LOCAL.md',
      'docs/WORKSPACE_PACKAGES.md',
      'docs/RAILWAY_DEPLOYMENT.md',
      'docs/CI_CD.md',
      'scripts/README.md',
    ]) {
      const guidance = readRepositoryFile(guidancePath);
      expect(guidance).toContain(expectedNodeVersion);
      expect(guidance).toContain(expectedNpmVersion);
      expect(guidance).not.toMatch(/Node(?:\.js)?\s+20(?:\.18\.1|\.19\.0|\b)/u);
    }
  });

  it('accepts the deployed Dockerfile contract and requires service-specific runtime variables', () => {
    const config = readRepositoryJson('.railway/settings.json');
    expect(validateConfig(config)).toEqual([]);
    delete config.validation.variables.REDIS_URL;
    expect(validateConfig(config)).toContain('validation.variables missing REDIS_URL');
    for (const role of ['sometimes', 'web', 'worker', undefined]) {
      config.validation.variables.ARCANOS_PROCESS_KIND = role;
      expect(validateConfig(config)).toContain('ARCANOS_PROCESS_KIND must be service-specific');
    }
  });

  it.each([
    ['build', 'builder', ['RAILPACK', null]],
    ['build', 'dockerfilePath', ['/other']],
    ['build', 'buildCommand', ['npm start', 'npm run build', '']],
    ['deploy', 'startCommand', ['node scripts/start-railway-service.mjs', 'npm start']],
    ['deploy', 'healthcheckPath', ['/health', '/healthz']],
    ['deploy', 'healthcheckTimeout', [null, 299, 301, '300']],
    ['deploy', 'drainingSeconds', [null, 0, 59, 61, '60', -1]],
    ['deploy', 'restartPolicyType', ['ALWAYS', 'NEVER']],
    ['deploy', 'restartPolicyMaxRetries', ['10', 0, 9, 11]],
    ['preview', 'startCommand', [
      'node scripts/start-railway-service.mjs --pr-preview-app-safe-v1',
      'node scripts/start-railway-service-with-integrity.mjs',
      'node scripts/start-railway-service-with-integrity.mjs --pr-preview-safe',
      'node scripts/start-railway-service-with-integrity.mjs --pr-preview-app-safe-v1 --extra',
    ]],
    ['preview', 'restartPolicyType', ['ON_FAILURE', 'ALWAYS']],
    ['preview', 'restartPolicyMaxRetries', [0, 10]],
    ['preview', 'preDeployCommand', ['node scripts/action-plan-execution-migration.mjs --apply']],
    ['preview', 'cronSchedule', ['*/5 * * * *']],
  ])('rejects missing or changed %s.%s', (group, name, changes) => {
    for (const value of [undefined, ...changes]) {
      const config = readRepositoryJson('.railway/settings.json');
      if (value === undefined) delete config[group][name];
      else config[group][name] = value;
      expect(validateConfig(config)).toContainEqual(expect.stringContaining(group + '.' + name));
    }
  });

  it('forbids environment overrides, preview variables and any shadow readiness or drain policy', () => {
    const variables = { RAILWAY_DEPLOYMENT_DRAINING_SECONDS: '60' };
    for (const group of ['build', 'deploy', 'preview']) {
      for (const extra of [{ env: variables }, { variables }, { source: {} }, { volumeMounts: {} }]) {
        const config = readRepositoryJson('.railway/settings.json');
        Object.assign(config[group], extra);
        expect(validateConfig(config)).toContainEqual(expect.stringContaining(group + '.' + Object.keys(extra)[0]));
      }
    }
    for (const extra of [
      { healthcheckPath: '/health' }, { healthcheckPath: '/readyz' },
      ...[0, 60, '60', 61, null].map(drainingSeconds => ({ drainingSeconds })),
      ...[299, 300, 301, '300', null].map(healthcheckTimeout => ({ healthcheckTimeout })),
    ]) {
      const config = readRepositoryJson('.railway/settings.json');
      Object.assign(config.preview, extra);
      expect(validateConfig(config)).toContainEqual(expect.stringContaining('preview.' + Object.keys(extra)[0]));
      config.environments = { staging: { deploy: extra, variables } };
      expect(validateConfig(config)).toContainEqual(expect.stringContaining('settings.environments'));
    }
    const config = readRepositoryJson('.railway/settings.json');
    delete config.preview;
    expect(validateConfig(config)).toContain('preview must be an object');
    Object.assign(config.validation.variables, variables);
    expect(validateConfig(config)).toContainEqual(expect.stringContaining('RAILWAY_DEPLOYMENT_DRAINING_SECONDS'));
  });

  it('rejects inline credential values and references to another variable without echoing them', () => {
    for (const key of ['OPENAI_API_KEY', 'DATABASE_URL', 'REDIS_URL', 'ARCANOS_GPT_ACCESS_TOKEN', 'OPENAI_ACTION_SHARED_SECRET']) {
      const config = readRepositoryJson('.railway/settings.json');
      for (const value of ['unexpected-literal', '$OTHER_VARIABLE']) {
        config.validation.variables[key] = value;
        expect(validateConfig(config)).toEqual(['Invalid validation placeholder for ' + key]);
      }
    }
  });

  it('still requires documentation coverage for optional production settings', () => {
    const documentedKeys = extractEnvTemplateKeys(`
# NODE_ENV=production
# PORT=$PORT
# DATABASE_URL=$DATABASE_URL
# REDIS_URL=$REDIS_URL
# OPENAI_API_KEY=$OPENAI_API_KEY
# ARCANOS_GPT_ACCESS_TOKEN=$ARCANOS_GPT_ACCESS_TOKEN
# ARCANOS_GPT_ACCESS_BASE_URL=$ARCANOS_GPT_ACCESS_BASE_URL
# ARCANOS_GPT_ACCESS_SCOPES=$ARCANOS_GPT_ACCESS_SCOPES
# RAILWAY_ENVIRONMENT=production
# ARCANOS_PROCESS_KIND=web
# RUN_WORKERS=false
`);

    const validationErrors = validateEnvTemplate(documentedKeys);

    expect(validationErrors).toEqual([
      expect.stringContaining('OPENAI_BASE_URL'),
    ]);
    expect(validationErrors[0]).toContain('GPT5_MODEL');
    expect(validationErrors[0]).toContain('JOB_WORKER_HEARTBEAT_MS');
    expect(validationErrors[0]).toContain('JOB_WORKER_STALE_AFTER_MS');
    expect(validationErrors[0]).toContain('JOB_WORKER_WATCHDOG_MS');
    expect(validationErrors[0]).toContain('JOB_WORKER_WATCHDOG_IDLE_MS');
    expect(validationErrors[0]).toContain('ENABLE_CLEAR_2');
  });

  it('requires Dockerfile to boot through the Railway launcher', () => {
    expect(
      validateDockerfile('CMD ["sh", "-c", "NODE_OPTIONS=\'--max-old-space-size=7168\' npm start"]')
    ).toEqual([
      expect.stringContaining(
        'CMD ["node", "scripts/start-railway-service-with-integrity.mjs"]'
      ),
      expect.stringContaining('Dockerfile must copy both reviewed IaC inputs'),
      expect.stringContaining('test "$(node -p \'process.versions.node\')" = "24.18.1"'),
      expect.stringContaining('test "$(npm --version)" = "11.16.0"'),
      expect.stringContaining('COPY prisma/ ./prisma/'),
      expect.stringContaining('COPY vendor/ ./vendor/'),
      expect.stringContaining('npx --yes prisma@5.22.0 generate --schema ./prisma/schema.prisma'),
      expect.stringContaining('ENV RAILWAY_CLI_BIN=/usr/local/bin/railway-native'),
      expect.stringContaining('railway-v4.30.2-x86_64-unknown-linux-musl.tar.gz'),
      expect.stringContaining('railway_cli_sha256=7dd6633ced5c0ac579cbeb1842bc7e4bc14cfd2d43ea2e3a00b376320f80d1ce'),
      expect.stringContaining('for attempt in 1 2 3 4 5; do'),
      expect.stringContaining('wget -qO "${railway_cli_archive}" "${railway_cli_url}"'),
      expect.stringContaining('sha256sum -c -'),
      expect.stringContaining('close the bounded Railway CLI download loop'),
      expect.stringContaining('test "${railway_cli_downloaded}" = true;'),
      expect.stringContaining('tar -xzf /tmp/railway-cli.tar.gz'),
      expect.stringContaining('ln -s /usr/local/bin/railway-native /usr/local/bin/railway'),
      expect.stringContaining('test "$(/usr/local/bin/railway-native --version)" = "railway 4.30.2"'),
      expect.stringContaining('test "$(railway --version)" = "railway 4.30.2"'),
    ]);

    expect(validateDockerfile(buildMinimalDockerfile())).toEqual([]);
  });

  it('requires exact Node and npm smoke tests in the Railway Docker image', () => {
    expect(
      validateDockerfile(
        buildMinimalDockerfile().replace(
          'test "$(node -p \'process.versions.node\')" = "24.18.1"',
          'test "$(node -p \'process.versions.node\')" = "24.19.0"'
        )
      )
    ).toEqual([
      expect.stringContaining('must verify the exact Node version'),
    ]);

    expect(
      validateDockerfile(
        buildMinimalDockerfile().replace(
          'test "$(npm --version)" = "11.16.0"',
          'test "$(npm --version)" = "11.17.0"'
        )
      )
    ).toEqual([
      expect.stringContaining('must verify the exact npm version'),
    ]);
  });

  it('rejects unverified Railway CLI installation and post-extraction verification', () => {
    expect(
      validateDockerfile(
        `  # Do not restore @railway/cli; use the verified native binary.\r\n${buildMinimalDockerfile()}`
      )
    ).toEqual([]);

    expect(
      validateDockerfile(
        buildMinimalDockerfile().replace(
          'RUN railway_cli_url=',
          'RUN npm i -g @railway/cli@4.30.2\nRUN railway_cli_url='
        )
      )
    ).toEqual([
      expect.stringContaining('must not use the unverified Railway CLI npm postinstall'),
    ]);

    expect(
      validateDockerfile(
        buildMinimalDockerfile().replace(
          'RUN railway_cli_url=',
          'RUN npm i -g @railway/\\\n    cli@4.30.2\nRUN railway_cli_url='
        )
      )
    ).toEqual([
      expect.stringContaining('must not use the unverified Railway CLI npm postinstall'),
    ]);

    expect(
      validateDockerfile(
        buildMinimalDockerfile().replace(
          'ln -s /usr/local/bin/railway-native /usr/local/bin/railway',
          '# ln -s /usr/local/bin/railway-native /usr/local/bin/railway'
        )
      )
    ).toEqual([
      expect.stringContaining('must preserve the bare Railway CLI command'),
    ]);

    expect(
      validateDockerfile(
        buildMinimalDockerfile().replace(
          'test "${railway_cli_downloaded}" = true;\ntar -xzf /tmp/railway-cli.tar.gz',
          'tar -xzf /tmp/railway-cli.tar.gz\ntest "${railway_cli_downloaded}" = true;'
        )
      )
    ).toEqual([
      expect.stringContaining('retry and checksum the Railway CLI download before fail-closed extraction'),
    ]);

    expect(
      validateDockerfile(
        buildMinimalDockerfile().replace(
          'for attempt in 1 2 3 4 5; do\nwget -qO "${railway_cli_archive}" "${railway_cli_url}"\nprintf \'%s  %s\\n\' "${railway_cli_sha256}" "${railway_cli_archive}" | sha256sum -c -\ndone; \\',
          'for attempt in 1 2 3 4 5; do\ndone; \\\nwget -qO "${railway_cli_archive}" "${railway_cli_url}"\nprintf \'%s  %s\\n\' "${railway_cli_sha256}" "${railway_cli_archive}" | sha256sum -c -'
        )
      )
    ).toEqual([
      expect.stringContaining('retry and checksum the Railway CLI download before fail-closed extraction'),
    ]);

    expect(
      validateDockerfile(
        buildMinimalDockerfile().replace('tar -xzf /tmp/railway-cli.tar.gz\n', '')
      )
    ).toEqual([
      expect.stringContaining('must extract the verified Railway CLI archive'),
    ]);
  });

  it('rejects Railway build contexts that omit vendored npm file dependencies', () => {
    expect(validateRailwayIgnore('node_modules/\nvendor/\n')).toEqual([
      expect.stringContaining('vendor/')
    ]);

    expect(validateRailwayIgnore('node_modules/\nlogs/\n')).toEqual([]);
  });
});
