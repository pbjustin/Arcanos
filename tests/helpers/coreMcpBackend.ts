import { randomBytes, randomUUID } from 'node:crypto';
import express, { type RequestHandler } from 'express';
import { jest } from '@jest/globals';
import { SignJWT, createLocalJWKSet, exportJWK, generateKeyPair, type JWTPayload } from 'jose';
import type { FindOrCreateGptJobOptions } from '@core/db/repositories/jobRepository.js';
import type { JobData } from '@core/db/schema.js';
import { CORE_MCP_PATH, CORE_SCOPES } from '@shared/chatgpt/coreMcpContract.js';

export { approvalIdOf, approvalPage } from './approvalPage.js';

/**
 * The real Core route, OAuth verifier, executor, job, session, confirmation, approval page and redaction code over
 * in-memory storage. Only persistence, the model provider and host observations are replaced, so every
 * provider call or stored record a test observes was caused by the code under test.
 */
interface StoredSession { owner: string; revision: string; envelope: string }

export const PRIVATE_DETAIL = 'fixture-private-detail';
export const GENERATED_AT = '2026-11-27T14:30:00.000Z';
export const coreEnvironment: Record<string, string> = {
  CHATGPT_CORE_ENABLED: 'true',
  CHATGPT_CORE_ISSUER: 'https://core-issuer.invalid/',
  CHATGPT_CORE_RESOURCE: 'https://core-resource.invalid' + CORE_MCP_PATH,
  CHATGPT_CORE_JWKS_URL: 'https://core-issuer.invalid/jwks',
  CHATGPT_CORE_OWNER_SUBJECT: 'core-fixture-owner',
  CHATGPT_CORE_OAUTH_CLIENT_ID: 'core-fixture-client',
};
const productivityEnvironment = {
  CHATGPT_CORE_PRODUCTIVITY_PRINCIPAL_ID: 'owner-principal',
  CHATGPT_CORE_PRODUCTIVITY_WORKSPACE_ID: 'owner-workspace',
};

export const backend = {
  jobs: new Map<string, JobData>(),
  sessions: new Map<string, StoredSession>(),
  /** One entry per model execution, with the session history sent beside the request. */
  providerCalls: [] as Record<string, unknown>[],
  /** One entry per request admitted to the paid-provider budget. */
  providerAdmissions: 0,
  productivityCalls: [] as unknown[],
  /** Structured request-log events, in order. */
  events: [] as { level: string; event: string; data?: Record<string, unknown> }[],
  queueAvailable: true,
  providerOutcome: undefined as undefined | (() => Promise<unknown>),
  /** What the host's safety state reports to code that reads it directly, such as an approved operation. */
  unsafe: false,
  reset() {
    this.jobs.clear();
    this.sessions.clear();
    this.providerCalls.length = 0;
    this.providerAdmissions = 0;
    this.productivityCalls.length = 0;
    this.events.length = 0;
    this.queueAvailable = true;
    this.providerOutcome = undefined;
    this.unsafe = false;
    process.env.ARCANOS_CHATGPT_CORE_STORAGE_KEY = storageKey;
    Object.assign(process.env, productivityEnvironment);
  },
  disconnectProductivity() {
    for (const name of Object.keys(productivityEnvironment)) delete process.env[name];
  },
  /** Everything an unauthorized request must leave untouched. */
  effects() {
    return { jobs: this.jobs.size, sessions: this.sessions.size, providerAdmissions: this.providerAdmissions,
      providerCalls: this.providerCalls.length, productivityCalls: this.productivityCalls.length };
  },
};
export const NO_EFFECTS = { jobs: 0, sessions: 0, providerAdmissions: 0, providerCalls: 0, productivityCalls: 0 };
const storageKey = randomBytes(32).toString('base64url');
backend.reset();

class IdempotencyKeyConflictError extends Error {}
const queueSummary = {
  pending: 4, running: 2, completed: 12, failed: 3, delayed: 1, stalledRunning: 1,
  oldestPendingJobAgeMs: 1_500, recentFailureReasons: [{ reason: PRIVATE_DETAIL }],
};
const recommendation = {
  item: { id: PRIVATE_DETAIL, title: 'Rotate Bearer syntheticcredential', dueAt: null, details: PRIVATE_DETAIL },
  project: { id: PRIVATE_DETAIL, title: 'Maintenance' }, reasonCodes: ['active_project'],
};
const readonlyAction = { risk: 'readonly', requiresConfirmation: false };
const unavailable = (reason: string) => ({ status: 'unavailable', reason });
const learning = {
  reinforcement: { source: 'current_process', mode: 'off', retainedContexts: 0, retainedAudits: 0, judgedAttempts: 0,
    persistedJudgments: { status: 'available', count: 2 } },
  datasets: { harvestedReferences: unavailable('memory_index_not_loaded'),
    trainingCandidates: { status: 'available', count: 1 }, approvedTrainingExamples: unavailable('storage_unavailable') },
  inference: { privateCoreDatasetContext: 'disabled', sessionScopedReferenceRetrieval: 'supported',
    observedDatasetInfluence: unavailable('no_execution_evidence') },
  adaptiveUpdates: { feedbackDrivenPolicyUpdates: unavailable('no_adaptive_update_evidence'), behavioralProfile: 'disabled' },
  fineTuning: { localDatasetPreparation: 'supported', backendAutomaticSubmission: 'unsupported',
    submission: unavailable('no_training_job_registry'), completion: unavailable('no_training_job_registry') },
  trainedModelAssignments: { source: 'current_process_configuration', processKind: 'web', final: 'base_model',
    finalEscalation: 'unavailable', observedExecution: unavailable('no_execution_evidence') },
};

jest.unstable_mockModule('@core/db/repositories/jobRepository.js', () => ({
  IdempotencyKeyConflictError,
  getJobById: async (id: string) => backend.jobs.get(id) ?? null,
  getJobQueueSummary: async () => backend.queueAvailable ? queueSummary : null,
  findOrCreateGptJob: async (input: FindOrCreateGptJobOptions) => {
    const prior = [...backend.jobs.values()].find(job => job.idempotency_scope_hash === input.idempotencyScopeHash
      && job.idempotency_key_hash === input.idempotencyKeyHash);
    if (prior) {
      if (prior.request_fingerprint_hash !== input.requestFingerprintHash) throw new IdempotencyKeyConflictError();
      return { job: prior };
    }
    const job = {
      id: randomUUID(), job_type: 'gpt', status: 'pending', output: null, input: input.input,
      idempotency_scope_hash: input.idempotencyScopeHash, idempotency_key_hash: input.idempotencyKeyHash,
      request_fingerprint_hash: input.requestFingerprintHash,
    } as JobData;
    backend.jobs.set(job.id, job);
    return { job };
  },
  readRecentCompletedCoreGptJobs: async (scopeHash: string, sessionReference: string) =>
    [...backend.jobs.values()].filter(job => {
      const input = job.input as { protectedCore?: { sessionReference?: unknown } };
      return job.status === 'completed' && job.idempotency_scope_hash === scopeHash
        && input.protectedCore?.sessionReference === sessionReference;
    }).reverse().slice(0, 8),
}));
jest.unstable_mockModule('@core/db/repositories/memoryRepository.js', () => ({
  loadChatGptCoreSessionMemory: async (id: string) => backend.sessions.get(id) ?? null,
  saveChatGptCoreSessionMemory: async (id: string, value: StoredSession, revision: string) => {
    const prior = backend.sessions.get(id);
    if (prior && BigInt(prior.revision) >= BigInt(revision)) return null;
    backend.sessions.set(id, value);
    return value;
  },
}));
// The real safety state is loaded from a file that other suites write, so it must not decide these results.
jest.unstable_mockModule('@services/safety/runtimeState.js', () => ({ hasUnsafeBlockingConditions: () => backend.unsafe }));
jest.unstable_mockModule('@services/openai/clientBridge.js', () => ({ getOpenAIClientOrAdapter: () => ({ client: {} }) }));
jest.unstable_mockModule('@services/arcanos-core.js', () => ({
  runArcanosCoreQuery: async ({ client: _client, ...input }: Record<string, unknown>) => {
    backend.providerCalls.push({ ...input, sessionContext: readSessionContext() ?? null });
    return backend.providerOutcome
      ? backend.providerOutcome()
      : { result: 'A backend-generated fixture answer.', fallbackFlag: false, dryRun: false };
  },
}));
jest.unstable_mockModule('@services/workerAutonomyService.js', () => ({
  getWorkerAutonomyHealthReport: async () => ({
    overallStatus: 'degraded', queueSummary: backend.queueAvailable ? queueSummary : null,
    workers: [{ workerId: PRIVATE_DETAIL, currentJobId: PRIVATE_DETAIL }], alerts: [PRIVATE_DETAIL],
  }),
}));
jest.unstable_mockModule('@services/runtimeDiagnosticsService.js', () => ({
  runtimeDiagnosticsService: { getHealthSnapshot: () => ({ status: 'ok', uptime: 30, memory: PRIVATE_DETAIL }) },
}));
jest.unstable_mockModule('@services/chatgptCoreLearning.js', () => ({ inspectChatGptCoreLearning: async () => learning }));
jest.unstable_mockModule('@services/arcanos-productivity.js', () => ({
  ArcanosProductivity: {
    actionMetadata: { 'context.summary': readonlyAction, 'focus.today': readonlyAction },
    actions: {
      'context.summary': async (_input: unknown, context: unknown) => {
        backend.productivityCalls.push(context);
        return { ok: true, action: 'context.summary', persisted: false, data: {
          generatedAt: GENERATED_AT, warnings: [PRIVATE_DETAIL], focus: [recommendation],
          summary: {
            tasks: { open: 1, inbox: 0, next: 1, scheduled: 0, waiting: 0, overdue: 0, completed: 0 },
            projects: { active: 1, blocked: 0, onHold: 0, missingNextAction: 0 },
            knowledge: { notes: 3 }, reviews: { dailyDue: false, weeklyDue: true },
          },
        } };
      },
      'focus.today': async (_input: unknown, context: unknown) => {
        backend.productivityCalls.push(context);
        return { ok: true, action: 'focus.today', persisted: false,
          data: { generatedAt: GENERATED_AT, recommended: [recommendation], candidateCount: 1 } };
      },
    },
  },
}));

const { readSessionContext } = await import('@platform/runtime/sessionContext.js');
const { createChatGptCoreMcpRouter } = await import('../../src/routes/chatgptCoreMcp.js');
const { createChatGptCoreApprovalRouter } = await import('../../src/routes/chatgptCoreApproval.js');
export const coreAuth = await import('../../src/chatgpt/coreAuth.js');
const { executeCoreQueuedJob } = await import('../../src/services/chatgptCoreJobs.js');
export type CoreConfiguration = NonNullable<NonNullable<Parameters<typeof createChatGptCoreMcpRouter>[0]>['configuration']>;

const signingKeys = await generateKeyPair('ES256');
export const signingKeySet = { keys: [{ ...await exportJWK(signingKeys.publicKey), kid: 'core-fixture', alg: 'ES256' }] };
const keyResolver = createLocalJWKSet(signingKeySet);

/** Read settings as production does, where a blank value is unset, with the fixture owner and ChatGPT client. */
export function coreConfiguration(overrides: Record<string, string | undefined> = {}): CoreConfiguration {
  const environment: Record<string, string | undefined> = { ...coreEnvironment, ...overrides };
  return coreAuth.readCoreAuthConfiguration(name => environment[name]?.trim() ? environment[name] : undefined);
}

/** A correctly signed access token for the fixture owner; overrides create one deliberate defect. */
export async function coreToken(claims: JWTPayload = {}, typ = 'at+jwt') {
  const iat = Math.floor(Date.now() / 1_000);
  return new SignJWT({
    iss: coreEnvironment.CHATGPT_CORE_ISSUER, aud: coreEnvironment.CHATGPT_CORE_RESOURCE,
    sub: coreEnvironment.CHATGPT_CORE_OWNER_SUBJECT, client_id: coreEnvironment.CHATGPT_CORE_OAUTH_CLIENT_ID,
    iat, exp: iat + 300, scope: CORE_SCOPES.join(' '), ...claims,
  }).setProtectedHeader({ alg: 'ES256', typ, kid: 'core-fixture' }).sign(signingKeys.privateKey);
}

/** Pending reads return after about half of this operation limit instead of the production 1 to 20 seconds. */
const FIXTURE_OPERATION_TIMEOUT_MS = 1_000;

const recordEvents: RequestHandler = (req, _res, next) => {
  const write = (level: string) => (event: string, data?: Record<string, unknown>) => {
    backend.events.push({ level, event, ...(data ? { data } : {}) });
  };
  req.logger = { debug: write('debug'), info: write('info'), warn: write('warn'), error: write('error') };
  next();
};

/** The Core routes as the application mounts them: the owner's approval page, then the MCP resource. */
export function coreApp(options: Parameters<typeof createChatGptCoreMcpRouter>[0] = {}) {
  const application = express();
  application.use(recordEvents);
  const configuration = options.configuration ?? coreConfiguration();
  const isUnsafe = options.isUnsafe ?? (() => false);
  application.use(createChatGptCoreApprovalRouter({
    configuration, isUnsafe, ...(options.approvals ? { approvals: options.approvals } : {}),
  }));
  application.use(createChatGptCoreMcpRouter({
    verification: { keyResolver, readEnvironmentValue: () => undefined },
    providerAdmission: (_req, _res, next) => { backend.providerAdmissions += 1; next(); },
    timeoutMs: FIXTURE_OPERATION_TIMEOUT_MS,
    ...options,
    configuration,
    isUnsafe,
  }));
  return application;
}

/** Run one stored job with the real Core worker branch and commit its terminal result. */
export async function settleCoreJob(jobId: string) {
  const job = backend.jobs.get(jobId);
  if (!job) throw new Error('Fixture job missing.');
  const result = await executeCoreQueuedJob(jobId, job.input);
  Object.assign(job, { status: result.status, output: result.output, error_message: 'errorMessage' in result ? result.errorMessage ?? null : null });
  return result;
}

export const toolCall = (name: string, args: unknown, id = 3) => ({
  jsonrpc: '2.0', id, method: 'tools/call', params: { name, arguments: args },
});
export const toolsList = { jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} };
export const initializeRequest = { jsonrpc: '2.0', id: 1, method: 'initialize', params: {
  protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'core-fixture', version: '1.0.0' },
} };
