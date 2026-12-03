import dotenv from 'dotenv';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const testEnvPath = path.join(projectRoot, '.env.test');

process.env.NODE_ENV = 'test';

dotenv.config({
  path: testEnvPath,
  override: true
});

const productionOnlyKeys = [
  'ARCANOS_GPT61_AUTHORITY_ENABLED',
  'ARCANOS_GPT61_AUTHORITY_MODEL',
  'ARCANOS_BEHAVIORAL_PROFILE_ID',
  'ARCANOS_PROCESS_KIND',
  'ARCANOS_QUERY_FINETUNE_ATTEMPT_LATENCY_BUDGET_MS',
  'DATABASE_PRIVATE_URL',
  'DATABASE_PUBLIC_URL',
  'DATABASE_URL',
  'GPT_ROUTE_HARD_TIMEOUT_MS',
  'PGDATABASE',
  'PGHOST',
  'PGPASSWORD',
  'PGPORT',
  'PGUSER',
  'POSTGRES_DATABASE',
  'POSTGRES_DB',
  'POSTGRES_HOST',
  'POSTGRES_PASSWORD',
  'POSTGRES_PORT',
  'POSTGRES_PRISMA_URL',
  'POSTGRES_URL',
  'POSTGRES_USER',
  'PUBLIC_PROVIDER_CLIENT_RATE_LIMIT_MAX',
  'PUBLIC_PROVIDER_RATE_LIMIT_MAX',
  'PUBLIC_PROVIDER_RATE_LIMIT_NAMESPACE',
  'PUBLIC_PROVIDER_RATE_LIMIT_STORE',
  'PUBLIC_PROVIDER_RATE_LIMIT_WINDOW_MS',
  'PUBLIC_PROVIDER_TRUST_RAILWAY_REAL_IP',
  'RAILWAY_API_TOKEN',
  'RAILWAY_DEPLOYMENT_ID',
  'RAILWAY_ENVIRONMENT',
  'RAILWAY_ENVIRONMENT_ID',
  'RAILWAY_PRIVATE_DOMAIN',
  'RAILWAY_PROJECT_ID',
  'RAILWAY_PUBLIC_DOMAIN',
  'RAILWAY_REPLICA_ID',
  'RAILWAY_SERVICE_ID',
  'RAILWAY_SERVICE_NAME',
  'RAILWAY_STATIC_URL',
  'RAILWAY_TOKEN',
  'REDIS_HOST',
  'REDIS_PASSWORD',
  'REDIS_PORT',
  'REDIS_URL',
  'REDIS_USER',
  'REDISHOST',
  'REDISPASSWORD',
  'REDISPORT',
  'REDISUSER',
  'SESSION_PERSISTENCE_CLIENT',
  'SESSION_PERSISTENCE_SQLITE_PATH',
  'SESSION_PERSISTENCE_URL',
  'TRINITY_PRIMARY_REASONING_MODEL'
];

for (const key of productionOnlyKeys) {
  process.env[key] = '';
}

const testDefaults = {
  AI_MODEL: 'ft:gpt-4.1-2025-04-14:arcanos-test:authority:offline',
  ALLOW_MOCK_OPENAI: 'true',
  ARCANOS_JOB_READ_CAPABILITY_SECRET:
    'test-job-read-capability-secret-for-local-workflows-only',
  DISABLE_EXTERNAL_CALLS: 'true',
  LOG_LEVEL: 'info',
  NODE_ENV: 'test',
  OPENAI_API_KEY: 'test-openai-api-key',
  REDIS_SHARED_METRICS_ENABLED: 'false',
  RUN_WORKERS: 'false',
  USE_MOCK_SERVICES: 'true'
};

for (const [key, value] of Object.entries(testDefaults)) {
  if (!process.env[key]) {
    process.env[key] = value;
  }
}
