/**
 * Infrastructure as Code of the isolated project "Arcanos Universal Validation".
 *
 * This file is not at the repository root on purpose: `railway config` looks for the nearest `.railway`
 * directory. The application and validation graphs reject each other's targets. This file refuses to be evaluated
 * for any other project or environment. Read docs/LIVE_VALIDATION.md before you run `plan` or `apply`.
 *
 * It declares no secret. The provider key is created on Railway by the operator, sealed, for the guard only.
 *
 * It also names no source. A service with a source would be deployed when this file is applied, and a branch would
 * decide what runs. The controller connects the reviewed commit and image afterwards, without a deployment (`--connect`).
 */
import { defineRailway, project, service, volume } from 'railway/iac';

const PROJECT = 'Arcanos Universal Validation';
const ENVIRONMENT = 'isolated-validation';
const PRODUCTION_PROJECT_ID = '7faf44e5-519c-4e73-8d7a-da9f389e6187';
const MEBIBYTE = 1024 * 1024;

/** One replica that Railway never restarts, with a ceiling on what it can cost if its own timer failed. */
const deploy = (cpu: number, mebibytes: number) => ({
  restartPolicyType: 'NEVER' as const, numReplicas: 1, sleepApplication: false, overlapSeconds: 0, drainingSeconds: 10,
  limitOverride: { containers: { cpu, memoryBytes: mebibytes * MEBIBYTE } },
});
const build = (name: string) => ({ builder: 'DOCKERFILE' as const, dockerfilePath: `infra/live-validation/hosted/${name}.Dockerfile` });

export default defineRailway(ctx => {
  if (ctx.projectName !== PROJECT || ctx.environmentName !== ENVIRONMENT || !ctx.projectId || ctx.projectId === PRODUCTION_PROJECT_ID) {
    throw new Error(`This file is only for the environment "${ENVIRONMENT}" of the project "${PROJECT}".`);
  }
  const controllerPublicKey = process.env.ARCANOS_VALIDATION_CONTROLLER_PUBLIC_KEY ?? '';
  if (!/^[A-Za-z0-9+/]{59}=$/u.test(controllerPublicKey)) throw new Error('Set ARCANOS_VALIDATION_CONTROLLER_PUBLIC_KEY to the public controller key.');
  const shared = { ARCANOS_VALIDATION_CONTROLLER_PUBLIC_KEY: controllerPublicKey };

  const ledger = volume('provider-guard-ledger', { sizeMB: 1024 });
  const guard = service('provider-guard', {
    build: build('trusted'), healthcheck: '/healthz', healthcheckTimeout: 120, deploy: deploy(1, 512),
    volumeMounts: { '/data': ledger },
    env: { ...shared, ARCANOS_VALIDATION_ROLE: 'guard', ARCANOS_VALIDATION_DATA_DIR: '/data', PORT: '8081' },
  });
  const postgres = service('candidate-postgres', {
    // No volume: the database ends with its container. The timer ends the container if nobody else does.
    start: 'timeout -s INT 3600 docker-entrypoint.sh postgres', deploy: deploy(1, 1024),
    env: { POSTGRES_USER: 'candidate', POSTGRES_DB: 'candidate', POSTGRES_PASSWORD: { generator: '${{secret(48, "abcdef0123456789")}}' } },
  });
  const redis = service('candidate-redis', {
    // No volume and nothing on disk. Only a shell can read the password, because Railway starts an image without one.
    start: '/bin/sh -c "exec timeout -s TERM 3600 docker-entrypoint.sh redis-server --save \'\' --appendonly no --requirepass $REDIS_PASSWORD"', deploy: deploy(1, 512),
    env: { REDIS_PASSWORD: { generator: '${{secret(48, "abcdef0123456789")}}' } },
  });
  const candidate = service('candidate-backend', {
    build: build('candidate'), healthcheck: '/healthz', healthcheckTimeout: 300, deploy: deploy(2, 2048),
    env: { ...shared, ARCANOS_VALIDATION_ROLE: 'candidate', PORT: '8090', ARCANOS_VALIDATION_BACKEND_PORT: '8080',
      ARCANOS_VALIDATION_GUARD_ORIGIN: 'http://provider-guard.railway.internal:8081',
      // The private network encrypts this traffic. The stock image offers no TLS, so the address has to say so.
      ARCANOS_VALIDATION_DATABASE_URL: 'postgresql://candidate:${{candidate-postgres.POSTGRES_PASSWORD}}@candidate-postgres.railway.internal:5432/candidate?sslmode=disable',
      ARCANOS_VALIDATION_REDIS_URL: 'redis://default:${{candidate-redis.REDIS_PASSWORD}}@candidate-redis.railway.internal:6379' },
  });
  const ingress = service('validation-ingress', {
    build: build('trusted'), healthcheck: '/healthz', healthcheckTimeout: 120, deploy: deploy(1, 512),
    env: { ...shared, ARCANOS_VALIDATION_ROLE: 'ingress', PORT: '8080', ARCANOS_VALIDATION_GUARD_ORIGIN: 'http://provider-guard.railway.internal:8081',
      ARCANOS_VALIDATION_CANDIDATE_ORIGIN: 'http://candidate-backend.railway.internal:8080',
      ARCANOS_VALIDATION_CANDIDATE_CONTROL_ORIGIN: 'http://candidate-backend.railway.internal:8090' },
  });

  return project(PROJECT, {
    resources: [ledger, guard, postgres, redis, candidate, ingress],
    // The operator owns the sealed key and the allowance. The controller sets the candidate before each run.
    variables: { ignore: ['RAILWAY_*', 'provider-guard/ARCANOS_VALIDATION_OPENAI_API_KEY', 'provider-guard/ARCANOS_VALIDATION_PAID_ALLOWANCE_MICRO_USD',
      'candidate-backend/ARCANOS_VALIDATION_CANDIDATE_SHA', 'candidate-backend/ARCANOS_VALIDATION_PROFILE'] },
  });
});
