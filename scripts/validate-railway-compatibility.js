#!/usr/bin/env node
/** Dependency-free checks for the application settings and Docker image. CI also evaluates the SDK graph. */

import fs from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const PROJECT_ROOT = process.cwd();
const RAILWAY_CONFIG_PATH = path.join(PROJECT_ROOT, '.railway/settings.json');
const ENV_TEMPLATE_PATH = path.join(PROJECT_ROOT, '.env.example');
const DOCKERFILE_PATH = path.join(PROJECT_ROOT, 'Dockerfile');
const RAILWAYIGNORE_PATH = path.join(PROJECT_ROOT, '.railwayignore');
const EXPECTED_START_COMMAND =
  'node scripts/start-railway-service-with-integrity.mjs';
const EXPECTED_PR_START_COMMAND =
  'node scripts/start-railway-service-with-integrity.mjs --pr-preview-app-safe-v1';
const EXPECTED_HEALTHCHECK_PATH = '/readyz';
const EXPECTED_HEALTHCHECK_TIMEOUT_SECONDS = 300;
const EXPECTED_DRAINING_SECONDS = 60;
const RAILWAY_DRAINING_SECONDS_VARIABLE = 'RAILWAY_DEPLOYMENT_DRAINING_SECONDS';
const EXPECTED_DOCKERFILE_CMD =
  'CMD ["node", "scripts/start-railway-service-with-integrity.mjs"]';
const EXPECTED_DOCKERFILE_NODE_VERSION_SMOKE_TEST =
  'test "$(node -p \'process.versions.node\')" = "24.18.1"';
const EXPECTED_DOCKERFILE_NPM_VERSION_SMOKE_TEST =
  'test "$(npm --version)" = "11.16.0"';
const EXPECTED_DOCKERFILE_PRISMA_COPY = 'COPY prisma/ ./prisma/';
const EXPECTED_DOCKERFILE_VENDOR_COPY = 'COPY vendor/ ./vendor/';
const EXPECTED_DOCKERFILE_PRISMA_GENERATE = 'npx --yes prisma@5.22.0 generate --schema ./prisma/schema.prisma';
const EXPECTED_DOCKERFILE_RAILWAY_CLI_BIN_ENV = 'ENV RAILWAY_CLI_BIN=/usr/local/bin/railway-native';
const FORBIDDEN_DOCKERFILE_RAILWAY_CLI_NPM_PACKAGE = '@railway/cli';
const EXPECTED_DOCKERFILE_RAILWAY_CLI_MUSL_BINARY = 'railway-v4.30.2-x86_64-unknown-linux-musl.tar.gz';
const EXPECTED_DOCKERFILE_RAILWAY_CLI_MUSL_SHA256 = 'railway_cli_sha256=7dd6633ced5c0ac579cbeb1842bc7e4bc14cfd2d43ea2e3a00b376320f80d1ce';
const EXPECTED_DOCKERFILE_RAILWAY_CLI_RETRY_LOOP = 'for attempt in 1 2 3 4 5; do';
const EXPECTED_DOCKERFILE_RAILWAY_CLI_DOWNLOAD = 'wget -qO "${railway_cli_archive}" "${railway_cli_url}"';
const EXPECTED_DOCKERFILE_RAILWAY_CLI_CHECKSUM = "printf '%s  %s\\n' \"${railway_cli_sha256}\" \"${railway_cli_archive}\" | sha256sum -c -";
const EXPECTED_DOCKERFILE_RAILWAY_CLI_RETRY_END = 'done; \\';
const EXPECTED_DOCKERFILE_RAILWAY_CLI_DOWNLOAD_SUCCESS = 'test "${railway_cli_downloaded}" = true;';
const EXPECTED_DOCKERFILE_RAILWAY_CLI_EXTRACT = 'tar -xzf /tmp/railway-cli.tar.gz';
const EXPECTED_DOCKERFILE_RAILWAY_CLI_SYMLINK = 'ln -s /usr/local/bin/railway-native /usr/local/bin/railway';
const EXPECTED_DOCKERFILE_RAILWAY_CLI_SMOKE_TEST = 'test "$(/usr/local/bin/railway-native --version)" = "railway 4.30.2"';
const EXPECTED_DOCKERFILE_RAILWAY_CLI_BARE_SMOKE_TEST = 'test "$(railway --version)" = "railway 4.30.2"';
const PROCESS_KIND_ENV = 'ARCANOS_PROCESS_KIND';
const REQUIRED_PRODUCTION_VARIABLES = [
  'NODE_ENV',
  'PORT',
  'DATABASE_URL',
  'REDIS_URL',
  'OPENAI_API_KEY',
  'ARCANOS_GPT_ACCESS_TOKEN',
  'ARCANOS_GPT_ACCESS_BASE_URL',
  'ARCANOS_GPT_ACCESS_SCOPES',
  'RAILWAY_ENVIRONMENT',
  PROCESS_KIND_ENV,
];
const DOCUMENTED_PRODUCTION_VARIABLES = [
  ...REQUIRED_PRODUCTION_VARIABLES,
  'RUN_WORKERS',
  'OPENAI_API_KEY_REQUIRED',
  'OPENAI_BASE_URL',
  'AI_MODEL',
  'GPT51_MODEL',
  'GPT5_MODEL',
  'WORKER_API_TIMEOUT_MS',
  'JOB_WORKER_CONCURRENCY',
  'JOB_WORKER_HEARTBEAT_MS',
  'JOB_WORKER_STALE_AFTER_MS',
  'JOB_WORKER_WATCHDOG_MS',
  'JOB_WORKER_WATCHDOG_IDLE_MS',
  'JOB_WORKER_MAX_RETRIES',
  'JOB_WORKER_RETRY_BASE_MS',
  'JOB_WORKER_RETRY_MAX_MS',
  'QUEUE_FAILED_JOB_CLEANUP_ENABLED',
  'QUEUE_FAILED_JOB_RETENTION_COUNT',
  'QUEUE_FAILED_JOB_CLEANUP_MIN_AGE_MS',
  'ARC_LOG_PATH',
  'ENABLE_ACTION_PLANS',
  'ENABLE_CLEAR_2',
];

/**
 * Read a project file as UTF-8 text.
 *
 * @param {string} filePath - Absolute file path to read.
 * @returns {Promise<string>} File contents.
 */
async function readProjectFile(filePath) {
  return fs.readFile(filePath, 'utf8');
}

/**
 * Read data only. This check also runs before npm install on the promotion runner.
 *
 * @returns {Promise<Record<string, unknown>>} Parsed configuration object.
 */
async function readRailwayConfig() {
  await fs.access(path.join(PROJECT_ROOT, '.railway/railway.ts'));
  const raw = await readProjectFile(RAILWAY_CONFIG_PATH);
  return JSON.parse(raw);
}

/**
 * Read the root environment template.
 *
 * @returns {Promise<string>} Raw environment template text.
 */
async function readEnvTemplate() {
  return readProjectFile(ENV_TEMPLATE_PATH);
}

async function readDockerfile() {
  return readProjectFile(DOCKERFILE_PATH);
}

async function readRailwayIgnore() {
  return readProjectFile(RAILWAYIGNORE_PATH);
}

/**
 * Validate a string-backed boolean environment value.
 *
 * @param {unknown} value - Raw environment value candidate.
 * @returns {boolean} `true` when the value is one of the accepted boolean literals.
 */
export function isBooleanEnvironmentValue(value) {
  if (typeof value !== 'string') {
    return false;
  }

  const normalizedValue = value.trim().toLowerCase();

  //audit Assumption: Railway env values are string-backed even for boolean-like flags; risk: malformed literals bypass deploy intent and silently flip worker topology; invariant: boolean feature flags use an accepted string literal; handling: reject any non-boolean-like value.
  return normalizedValue === 'true' || normalizedValue === 'false' || normalizedValue === '1' || normalizedValue === '0';
}

/**
 * Validate the explicit process kind runtime contract.
 *
 * @param {unknown} value - Raw environment value candidate.
 * @returns {boolean} `true` when the value is an accepted explicit process kind or Railway pass-through.
 */
export function isProcessKindEnvironmentValue(value) {
  if (typeof value !== 'string') {
    return false;
  }

  const normalizedValue = value.trim().toLowerCase();
  return (
    normalizedValue === 'web'
    || normalizedValue === 'worker'
    || normalizedValue === `$${PROCESS_KIND_ENV.toLowerCase()}`
  );
}

/**
 * Check the data read by both railway.ts and the credential-free verifier.
 * No environment can inject additional SDK fields through the shared data.
 */
export function validateConfig(config) {
  const errors = [];
  const record = value => value !== null && typeof value === 'object' && !Array.isArray(value);
  const only = (name, value, allowed) => {
    if (!record(value)) {
      errors.push(`${name} must be an object`);
      return;
    }
    for (const key of Object.keys(value)) {
      if (!allowed.includes(key)) errors.push(`${name}.${key} is not a supported setting`);
    }
  };
  const exact = (name, value, required) => {
    only(name, value, Object.keys(required));
    for (const [key, expected] of Object.entries(required)) {
      if (value?.[key] !== expected) errors.push(`${name}.${key} must be ${JSON.stringify(expected)}`);
    }
  };

  only('settings', config, ['build', 'deploy', 'preview', 'validation']);
  exact('build', config?.build, {
    builder: 'DOCKERFILE', dockerfilePath: 'Dockerfile',
    buildCommand: 'npm ci --include=dev --no-audit --no-fund && npm run build',
  });
  exact('deploy', config?.deploy, {
    startCommand: EXPECTED_START_COMMAND, healthcheckPath: EXPECTED_HEALTHCHECK_PATH,
    healthcheckTimeout: EXPECTED_HEALTHCHECK_TIMEOUT_SECONDS, drainingSeconds: EXPECTED_DRAINING_SECONDS,
    restartPolicyType: 'ON_FAILURE', restartPolicyMaxRetries: 10,
  });
  // PRs inherit readiness and drain, and cannot gain variables, cron, retries or a pre-deploy command.
  exact('preview', config?.preview, {
    startCommand: EXPECTED_PR_START_COMMAND, preDeployCommand: null, cronSchedule: null,
    restartPolicyType: 'NEVER', restartPolicyMaxRetries: null,
  });

  only('validation', config?.validation, ['buildEnv', 'variables']);
  exact('validation.buildEnv', config?.validation?.buildEnv, {
    NODE_ENV: 'production', NODE_OPTIONS: '--max_old_space_size=2048',
  });
  const variables = config?.validation?.variables;
  if (!record(variables)) return [...errors, 'validation.variables must be an object'];
  for (const key of REQUIRED_PRODUCTION_VARIABLES) {
    if (!Object.hasOwn(variables, key)) errors.push(`validation.variables missing ${key}`);
  }
  for (const [key, value] of Object.entries(variables)) {
    if (key === RAILWAY_DRAINING_SECONDS_VARIABLE) errors.push(`${key} must be omitted, use deploy.drainingSeconds`);
    if (typeof value !== 'string' || !value.length || (value.startsWith('$') && value !== '$' + key)
        || (/(?:_KEY|_SECRET|_TOKEN|_URL|_PASSWORD)$/u.test(key) && value !== '$' + key)) {
      errors.push(`Invalid validation placeholder for ${key}`);
    }
  }
  if (variables[PROCESS_KIND_ENV] !== '$' + PROCESS_KIND_ENV) errors.push('ARCANOS_PROCESS_KIND must be service-specific');
  if (variables.NODE_ENV !== 'production' || variables.RAILWAY_ENVIRONMENT !== 'production') {
    errors.push('The production startup check requires production mode');
  }
  return errors;
}

/**
 * Extract all declared environment keys from the root example template.
 *
 * @param {string} templateRaw - Raw `.env.example` contents.
 * @returns {Set<string>} Declared environment keys.
 */
export function extractEnvTemplateKeys(templateRaw) {
  const environmentKeys = new Set();

  for (const rawLine of templateRaw.split(/\r?\n/u)) {
    const trimmedLine = rawLine.trim();
    if (trimmedLine.length === 0 || trimmedLine.startsWith('##')) {
      continue;
    }

    const normalizedLine = trimmedLine.startsWith('#') ? trimmedLine.slice(1).trim() : trimmedLine;
    const match = /^([A-Z0-9_]+)\s*=/.exec(normalizedLine);
    if (match) {
      environmentKeys.add(match[1]);
    }
  }

  return environmentKeys;
}

/**
 * Validate that the local environment template documents the Railway contract.
 *
 * @param {Set<string>} documentedKeys - Keys found in `.env.example`.
 * @returns {string[]} Validation failures.
 */
export function validateEnvTemplate(documentedKeys) {
  const errors = [];
  const missingTemplateKeys = DOCUMENTED_PRODUCTION_VARIABLES.filter((key) => !documentedKeys.has(key));

  //audit Assumption: local operators use `.env.example` as the canonical runtime surface; risk: undocumented keys cause hard-to-reproduce prod/local drift; invariant: all high-impact Railway variables are documented; handling: fail validation when template keys are missing.
  if (missingTemplateKeys.length > 0) {
    errors.push(`.env.example missing documented keys: ${missingTemplateKeys.join(', ')}`);
  }

  return errors;
}

export function validateDockerfile(dockerfileRaw) {
  const errors = [];
  const dockerfileNonCommentText = dockerfileRaw
    .split(/\r?\n/u)
    .filter((line) => !/^\s*#/u.test(line))
    .join('\n');
  const dockerfileTokenText = dockerfileNonCommentText.replace(
    /\\\r?\n[ \t]*/gu,
    ''
  );

  //audit Assumption: Dockerfile-backed Railway deploys must boot through the same launcher as the IaC graph; risk: image CMD bypasses service-role logic and starts web instances with worker settings; invariant: Dockerfile CMD points at the shared Railway launcher; handling: fail validation when the launcher command is absent.
  if (!dockerfileNonCommentText.includes(EXPECTED_DOCKERFILE_CMD)) {
    errors.push(`Dockerfile must include ${EXPECTED_DOCKERFILE_CMD}`);
  }

  if (!dockerfileNonCommentText.includes('COPY .railway/railway.ts .railway/settings.json ./.railway/')) {
    errors.push('Dockerfile must copy both reviewed IaC inputs');
  }

  //audit Assumption: the Dockerfile-backed Railway preview must build and run with the same exact toolchain selected by the manifest; risk: a mutable or mistagged base image silently changes Node or bundled npm; invariant: the image fails before dependency installation unless both runtime versions match; handling: reject Dockerfiles without both exact smoke tests.
  if (!dockerfileNonCommentText.includes(EXPECTED_DOCKERFILE_NODE_VERSION_SMOKE_TEST)) {
    errors.push(`Dockerfile must verify the exact Node version with ${EXPECTED_DOCKERFILE_NODE_VERSION_SMOKE_TEST}`);
  }
  if (!dockerfileNonCommentText.includes(EXPECTED_DOCKERFILE_NPM_VERSION_SMOKE_TEST)) {
    errors.push(`Dockerfile must verify the exact npm version with ${EXPECTED_DOCKERFILE_NPM_VERSION_SMOKE_TEST}`);
  }

  //audit Assumption: Railway images that expose Prisma-backed routes must include the schema during build and generate the client before pruning dev tooling; risk: routes importing @prisma/client fail at runtime even though the service boots successfully; invariant: Dockerfile copies prisma/ and runs Prisma client generation; handling: fail validation when either build step is absent.
  if (!dockerfileNonCommentText.includes(EXPECTED_DOCKERFILE_PRISMA_COPY)) {
    errors.push(`Dockerfile must include ${EXPECTED_DOCKERFILE_PRISMA_COPY}`);
  }

  //audit Assumption: npm lockfile file: dependencies under vendor/ must be present before npm ci; risk: Railway image builds fail even though local installs pass; invariant: Dockerfile copies vendor before dependency install; handling: fail validation when the copy is absent.
  if (!dockerfileNonCommentText.includes(EXPECTED_DOCKERFILE_VENDOR_COPY)) {
    errors.push(`Dockerfile must include ${EXPECTED_DOCKERFILE_VENDOR_COPY}`);
  }

  if (!dockerfileNonCommentText.includes(EXPECTED_DOCKERFILE_PRISMA_GENERATE)) {
    errors.push(`Dockerfile must include ${EXPECTED_DOCKERFILE_PRISMA_GENERATE}`);
  }

  //audit Assumption: the secure control-plane Railway adapter and the legacy self-improve loop execute the Railway CLI inside the runtime image; risk: an unverified postinstall download can fail or replace the CLI while a missing bare command breaks the legacy consumer; invariant: Dockerfile installs one checksum-pinned native CLI with bounded retries, exposes the explicit binary path, preserves the bare command, and verifies the exact version before use; handling: reject the npm installer and fail when any native-install contract is absent or ordered after extraction.
  if (!dockerfileNonCommentText.includes(EXPECTED_DOCKERFILE_RAILWAY_CLI_BIN_ENV)) {
    errors.push(`Dockerfile must include ${EXPECTED_DOCKERFILE_RAILWAY_CLI_BIN_ENV}`);
  }

  if (dockerfileTokenText.includes(FORBIDDEN_DOCKERFILE_RAILWAY_CLI_NPM_PACKAGE)) {
    errors.push(`Dockerfile must not use the unverified Railway CLI npm postinstall package ${FORBIDDEN_DOCKERFILE_RAILWAY_CLI_NPM_PACKAGE}`);
  }

  if (!dockerfileNonCommentText.includes(EXPECTED_DOCKERFILE_RAILWAY_CLI_MUSL_BINARY)) {
    errors.push(`Dockerfile must install the pinned musl Railway CLI binary ${EXPECTED_DOCKERFILE_RAILWAY_CLI_MUSL_BINARY}`);
  }

  if (!dockerfileNonCommentText.includes(EXPECTED_DOCKERFILE_RAILWAY_CLI_MUSL_SHA256)) {
    errors.push(`Dockerfile must pin Railway CLI SHA-256 with ${EXPECTED_DOCKERFILE_RAILWAY_CLI_MUSL_SHA256}`);
  }

  const retryLoopIndex = dockerfileNonCommentText.indexOf(EXPECTED_DOCKERFILE_RAILWAY_CLI_RETRY_LOOP);
  const downloadIndex = dockerfileNonCommentText.indexOf(EXPECTED_DOCKERFILE_RAILWAY_CLI_DOWNLOAD);
  const checksumIndex = dockerfileNonCommentText.indexOf(EXPECTED_DOCKERFILE_RAILWAY_CLI_CHECKSUM);
  const retryEndIndex = dockerfileNonCommentText.indexOf(
    EXPECTED_DOCKERFILE_RAILWAY_CLI_RETRY_END,
    retryLoopIndex === -1 ? 0 : retryLoopIndex
  );
  const downloadSuccessIndex = dockerfileNonCommentText.indexOf(EXPECTED_DOCKERFILE_RAILWAY_CLI_DOWNLOAD_SUCCESS);
  if (retryLoopIndex === -1) {
    errors.push(`Dockerfile must use the bounded Railway CLI download loop ${EXPECTED_DOCKERFILE_RAILWAY_CLI_RETRY_LOOP}`);
  }

  const extractionIndex = dockerfileNonCommentText.indexOf(EXPECTED_DOCKERFILE_RAILWAY_CLI_EXTRACT);
  if (downloadIndex === -1) {
    errors.push(`Dockerfile must download the Railway CLI archive with ${EXPECTED_DOCKERFILE_RAILWAY_CLI_DOWNLOAD}`);
  }
  if (checksumIndex === -1) {
    errors.push(`Dockerfile must verify the Railway CLI archive with ${EXPECTED_DOCKERFILE_RAILWAY_CLI_CHECKSUM}`);
  }
  if (retryEndIndex === -1) {
    errors.push('Dockerfile must close the bounded Railway CLI download loop before extraction');
  }
  if (downloadSuccessIndex === -1) {
    errors.push(`Dockerfile must fail closed after Railway CLI retries with ${EXPECTED_DOCKERFILE_RAILWAY_CLI_DOWNLOAD_SUCCESS}`);
  }
  if (extractionIndex === -1) {
    errors.push(`Dockerfile must extract the verified Railway CLI archive with ${EXPECTED_DOCKERFILE_RAILWAY_CLI_EXTRACT}`);
  }
  if (
    retryLoopIndex !== -1 &&
    downloadIndex !== -1 &&
    checksumIndex !== -1 &&
    retryEndIndex !== -1 &&
    downloadSuccessIndex !== -1 &&
    extractionIndex !== -1 &&
    !(
      retryLoopIndex < downloadIndex &&
      downloadIndex < checksumIndex &&
      checksumIndex < retryEndIndex &&
      retryEndIndex < downloadSuccessIndex &&
      downloadSuccessIndex < extractionIndex
    )
  ) {
    errors.push('Dockerfile must retry and checksum the Railway CLI download before fail-closed extraction');
  }

  if (!dockerfileNonCommentText.includes(EXPECTED_DOCKERFILE_RAILWAY_CLI_SYMLINK)) {
    errors.push(`Dockerfile must preserve the bare Railway CLI command with ${EXPECTED_DOCKERFILE_RAILWAY_CLI_SYMLINK}`);
  }

  const smokeTestIndex = dockerfileNonCommentText.indexOf(EXPECTED_DOCKERFILE_RAILWAY_CLI_SMOKE_TEST);
  if (smokeTestIndex === -1) {
    errors.push(`Dockerfile must verify the exact Railway CLI version with ${EXPECTED_DOCKERFILE_RAILWAY_CLI_SMOKE_TEST}`);
  } else if (extractionIndex !== -1 && smokeTestIndex < extractionIndex) {
    errors.push('Dockerfile must verify the exact Railway CLI version after extraction');
  }

  if (!dockerfileNonCommentText.includes(EXPECTED_DOCKERFILE_RAILWAY_CLI_BARE_SMOKE_TEST)) {
    errors.push(`Dockerfile must verify the bare Railway CLI command with ${EXPECTED_DOCKERFILE_RAILWAY_CLI_BARE_SMOKE_TEST}`);
  }

  return errors;
}

export function validateRailwayIgnore(railwayIgnoreRaw) {
  const errors = [];
  const ignoredVendor = railwayIgnoreRaw
    .split(/\r?\n/u)
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !line.startsWith('#'))
    .some((line) => line === 'vendor/' || line === '/vendor/' || line === 'vendor' || line === '/vendor');

  //audit Assumption: Railway build context must include vendored npm file dependencies referenced by package-lock; risk: deploy build fails before app startup; invariant: .railwayignore does not exclude vendor/; handling: fail validation when vendor is ignored.
  if (ignoredVendor) {
    errors.push('.railwayignore must not exclude vendor/ because package-lock references vendored npm file dependencies');
  }

  return errors;
}

async function main() {
  try {
    const [config, envTemplateRaw, dockerfileRaw, railwayIgnoreRaw] = await Promise.all([
      readRailwayConfig(),
      readEnvTemplate(),
      readDockerfile(),
      readRailwayIgnore(),
    ]);
    const errors = [
      ...validateConfig(config),
      ...validateEnvTemplate(extractEnvTemplateKeys(envTemplateRaw)),
      ...validateDockerfile(dockerfileRaw),
      ...validateRailwayIgnore(railwayIgnoreRaw),
    ];

    //audit Assumption: any compatibility error should block CI/deploy; risk: shipping invalid platform config; invariant: zero validation errors required; handling: print all errors and exit 1.
    if (errors.length > 0) {
      console.error('Railway compatibility validation failed:');
      for (const error of errors) {
        console.error(`- ${error}`);
      }
      process.exitCode = 1;
      return;
    }

    console.log('Railway compatibility validation passed.');
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`Railway compatibility validation crashed: ${message}`);
    process.exitCode = 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main();
}
