import type { ServiceConfigInput } from 'railway/iac';

// Service options for separately authorized disposable targets. No project, service,
// source, credentials or deployment is selected by importing this module.
export const backstageHeavy = {
  deploy: { startCommand: 'node scripts/railway-backstage-heavy-proof-supervisor.mjs' },
} satisfies ServiceConfigInput;

export const selfHealPreview = {
  build: { builder: 'DOCKERFILE', dockerfilePath: 'Dockerfile' },
  deploy: { startCommand: backstageHeavy.deploy.startCommand + ' --self-heal-preview-v1' },
} satisfies ServiceConfigInput;

export const liveValidation = {
  build: { builder: 'DOCKERFILE', dockerfilePath: 'infra/live-validation/runtime.railway.Dockerfile' },
  deploy: {
    startCommand: 'node /app/scripts/start-live-validation-runtime.mjs',
    healthcheckPath: '/healthz', healthcheckTimeout: 30, numReplicas: 1, restartPolicyType: 'NEVER',
  },
} satisfies ServiceConfigInput;

function validator(operation: string, dockerfilePath = 'Dockerfile.phase2e-validator'): ServiceConfigInput {
  return {
    build: { builder: 'DOCKERFILE', dockerfilePath },
    deploy: { startCommand: '/app/scripts/phase2e-validator-entrypoint.sh --' + operation, restartPolicyType: 'NEVER' },
  };
}

export const phase2e = {
  plan: validator('plan'),
  apply: validator('apply'),
  verify: validator('verify'),
  'verify-runtime': validator('verify-runtime'),
  drain: validator('drain'),
  'pg18-integration': validator('pg18-integration', 'Dockerfile.phase2e-postgres18-integration'),
};
