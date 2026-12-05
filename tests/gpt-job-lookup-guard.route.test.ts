import express from 'express';
import request from 'supertest';
import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { parseNaturalLanguageJobLookup } from '../src/shared/gpt/naturalLanguageJobLookup.js';

const JOB_ID = 'a2548326-e697-4185-b369-071143d8104c';
const EXAMPLE_JOB_ID = 'b0206176-49f9-40d9-88e2-9a4038d8d2fc';

const mockRouteGptRequest = jest.fn();
const mockResolveGptRouting = jest.fn();
const findOrCreateGptJobMock = jest.fn();
const getJobByIdMock = jest.fn();
const planAutonomousWorkerJobMock = jest.fn();
const waitForQueuedGptJobCompletionMock = jest.fn();
const resolveAsyncGptPollIntervalMsMock = jest.fn(() => 250);
const resolveAsyncGptWaitForResultMsMock = jest.fn((requested?: number) => requested ?? 3500);
class MockIdempotencyKeyConflictError extends Error {}
class MockJobRepositoryUnavailableError extends Error {}

jest.unstable_mockModule('../src/routes/_core/gptDispatch.js', () => ({
  resolveGptRouting: mockResolveGptRouting,
  routeGptRequest: mockRouteGptRequest,
}));

jest.unstable_mockModule('../src/platform/logging/gptLogger.js', () => ({
  logGptConnection: jest.fn(),
  logGptConnectionFailed: jest.fn(),
  logGptAckSent: jest.fn(),
}));

jest.unstable_mockModule('../src/core/db/repositories/jobRepository.js', () => ({
  IdempotencyKeyConflictError: MockIdempotencyKeyConflictError,
  JobRepositoryUnavailableError: MockJobRepositoryUnavailableError,
  findOrCreateGptJob: findOrCreateGptJobMock,
  getJobById: getJobByIdMock,
  createJob: jest.fn(),
  createClaimedJobFence: jest.fn((workerId: string, claimGeneration: string) => ({
    workerId,
    claimGeneration
  })),
  normalizeJobClaimGeneration: jest.fn((claimGeneration: string) => claimGeneration),
  claimNextPendingJob: jest.fn(),
  claimNextPendingJobWithAdmission: jest.fn(),
  deferJobForProviderRecovery: jest.fn(),
  failPendingJobIfUnclaimed: jest.fn(),
  recordJobHeartbeat: jest.fn(),
  scheduleJobRetry: jest.fn(),
  recoverStaleJobs: jest.fn(),
  recoverStalledJobsForWorkers: jest.fn(async () => ({
    staleWorkerIds: [],
    stalledJobIds: [],
    requeuedJobIds: [],
    deadLetterJobIds: [],
    cancelledJobIds: []
  })),
  resolveJobWorkerStaleAfterMs: jest.fn(() => 45_000),
  updateJob: jest.fn(),
  getLatestJob: jest.fn(),
  listFailedJobs: jest.fn(async () => []),
  requeueFailedJob: jest.fn(),
  getJobQueueSummary: jest.fn(),
  getJobExecutionStatsSince: jest.fn(),
  requestJobCancellation: jest.fn(),
  updateClaimedJobTerminal: jest.fn(),
  cleanupExpiredGptJobs: jest.fn(async () => ({
    expiredPending: 0,
    expiredTerminal: 0,
    deletedExpired: 0
  }))
}));

jest.unstable_mockModule('../src/services/workerAutonomyService.js', () => ({
  planAutonomousWorkerJob: planAutonomousWorkerJobMock,
  getWorkerAutonomyHealthReport: jest.fn(async () => ({
    status: 'ok',
    workers: [],
  })),
  getWorkerAutonomySettings: jest.fn(() => ({
    enabled: false,
    mode: 'off',
  })),
}));

jest.unstable_mockModule('../src/services/queuedGptCompletionService.js', () => ({
  waitForQueuedGptJobCompletion: waitForQueuedGptJobCompletionMock,
  resolveAsyncGptPollIntervalMs: resolveAsyncGptPollIntervalMsMock,
  resolveAsyncGptWaitForResultMs: resolveAsyncGptWaitForResultMsMock
}));

const { default: requestContext } = await import('../src/middleware/requestContext.js');
const { default: gptRouter } = await import('../src/routes/gptRouter.js');

function buildApp() {
  const app = express();
  app.use(express.json());
  app.use(requestContext);
  app.use('/gpt', gptRouter);
  return app;
}

describe('natural-language job lookup guard on /gpt/:gptId', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockResolveGptRouting.mockImplementation(async (gptId: string) => ({
      ok: true,
      plan: {
        matchedId: gptId,
        module: 'ARCANOS:CORE',
        route: 'core',
        action: 'query',
        availableActions: ['query'],
        moduleVersion: null,
        moduleDescription: null,
        matchMethod: 'exact'
      },
      _route: {
        gptId,
        route: 'core',
        module: 'ARCANOS:CORE',
        action: 'query',
        timestamp: '2026-04-24T00:00:00.000Z'
      }
    }));
  });

  it('rejects result retrieval prompts and points callers to the canonical jobs result route', async () => {
    const response = await request(buildApp())
      .post('/gpt/arcanos-core')
      .send({
        prompt: `Pull result for job ${JOB_ID}.`
      });

    expect(response.status).toBe(400);
    expect(response.headers['x-response-bytes']).toBeTruthy();
    expect(response.body).toEqual(expect.objectContaining({
      ok: false,
      action: 'result_lookup',
      gptId: 'arcanos-core',
      route: '/gpt/:gptId',
      traceId: expect.any(String),
      error: {
        code: 'JOB_LOOKUP_REQUIRES_JOBS_API',
        message: 'Job retrieval requests must use the jobs API with the jobReadToken returned by creation in x-arcanos-job-read-token. Do not send result or status lookups through POST /gpt/{gptId}.'
      },
      canonical: {
        poll: `/jobs/${JOB_ID}/result`,
        result: `/jobs/${JOB_ID}/result`
      },
      _route: expect.objectContaining({
        gptId: 'arcanos-core',
        route: 'job_lookup_guard',
        action: 'result_lookup'
      })
    }));
    expect(getJobByIdMock).not.toHaveBeenCalled();
    expect(findOrCreateGptJobMock).not.toHaveBeenCalled();
    expect(planAutonomousWorkerJobMock).not.toHaveBeenCalled();
    expect(waitForQueuedGptJobCompletionMock).not.toHaveBeenCalled();
    expect(mockRouteGptRequest).not.toHaveBeenCalled();
  });

  it('rejects look-up phrasing that previously slipped through to the writing plane', async () => {
    const response = await request(buildApp())
      .post('/gpt/arcanos-core')
      .send({
        prompt: `Look up job id ${JOB_ID} and return its result.`
      });

    expect(response.status).toBe(400);
    expect(response.headers['x-response-bytes']).toBeTruthy();
    expect(response.body).toEqual(expect.objectContaining({
      ok: false,
      action: 'result_lookup',
      gptId: 'arcanos-core',
      route: '/gpt/:gptId',
      traceId: expect.any(String),
      error: {
        code: 'JOB_LOOKUP_REQUIRES_JOBS_API',
        message: 'Job retrieval requests must use the jobs API with the jobReadToken returned by creation in x-arcanos-job-read-token. Do not send result or status lookups through POST /gpt/{gptId}.'
      },
      canonical: {
        poll: `/jobs/${JOB_ID}/result`,
        result: `/jobs/${JOB_ID}/result`
      },
      _route: expect.objectContaining({
        gptId: 'arcanos-core',
        route: 'job_lookup_guard',
        action: 'result_lookup'
      })
    }));
    expect(getJobByIdMock).not.toHaveBeenCalled();
    expect(findOrCreateGptJobMock).not.toHaveBeenCalled();
    expect(planAutonomousWorkerJobMock).not.toHaveBeenCalled();
    expect(waitForQueuedGptJobCompletionMock).not.toHaveBeenCalled();
    expect(mockRouteGptRequest).not.toHaveBeenCalled();
  });

  it('rejects status polling prompts and points callers to the canonical jobs status route', async () => {
    const response = await request(buildApp())
      .post('/gpt/arcanos-core')
      .send({
        prompt: `Check status for job ${JOB_ID}`
      });

    expect(response.status).toBe(400);
    expect(response.headers['x-response-bytes']).toBeTruthy();
    expect(response.body).toEqual(expect.objectContaining({
      ok: false,
      action: 'status_lookup',
      gptId: 'arcanos-core',
      route: '/gpt/:gptId',
      traceId: expect.any(String),
      error: {
        code: 'JOB_LOOKUP_REQUIRES_JOBS_API',
        message: 'Job retrieval requests must use the jobs API with the jobReadToken returned by creation in x-arcanos-job-read-token. Do not send result or status lookups through POST /gpt/{gptId}.'
      },
      canonical: {
        poll: `/jobs/${JOB_ID}/result`,
        result: `/jobs/${JOB_ID}/result`
      },
      _route: expect.objectContaining({
        gptId: 'arcanos-core',
        route: 'job_lookup_guard',
        action: 'status_lookup'
      })
    }));
    expect(getJobByIdMock).not.toHaveBeenCalled();
    expect(findOrCreateGptJobMock).not.toHaveBeenCalled();
    expect(planAutonomousWorkerJobMock).not.toHaveBeenCalled();
    expect(waitForQueuedGptJobCompletionMock).not.toHaveBeenCalled();
    expect(mockRouteGptRequest).not.toHaveBeenCalled();
  });

  it('rejects question-style status prompts that include a concrete job id', async () => {
    const response = await request(buildApp())
      .post('/gpt/arcanos-core')
      .send({
        prompt: `What is the status of job ${JOB_ID}?`
      });

    expect(response.status).toBe(400);
    expect(response.headers['x-response-bytes']).toBeTruthy();
    expect(response.body).toEqual(expect.objectContaining({
      ok: false,
      action: 'status_lookup',
      gptId: 'arcanos-core',
      route: '/gpt/:gptId',
      traceId: expect.any(String),
      error: {
        code: 'JOB_LOOKUP_REQUIRES_JOBS_API',
        message: 'Job retrieval requests must use the jobs API with the jobReadToken returned by creation in x-arcanos-job-read-token. Do not send result or status lookups through POST /gpt/{gptId}.'
      },
      canonical: {
        poll: `/jobs/${JOB_ID}/result`,
        result: `/jobs/${JOB_ID}/result`
      },
      _route: expect.objectContaining({
        gptId: 'arcanos-core',
        route: 'job_lookup_guard',
        action: 'status_lookup'
      })
    }));
    expect(getJobByIdMock).not.toHaveBeenCalled();
    expect(findOrCreateGptJobMock).not.toHaveBeenCalled();
    expect(planAutonomousWorkerJobMock).not.toHaveBeenCalled();
    expect(waitForQueuedGptJobCompletionMock).not.toHaveBeenCalled();
    expect(mockRouteGptRequest).not.toHaveBeenCalled();
  });

  it.each([
    [`GET /jobs/${JOB_ID}/result`, 'result_lookup'],
    [`/jobs/${JOB_ID}`, 'status_lookup'],
    [`GET /jobs/${JOB_ID}/stream/`, 'status_lookup'],
    [`\`GET /jobs/${JOB_ID}/result?waitForResultMs=100\``, 'result_lookup'],
    [`"GET /jobs/${JOB_ID}/result"`, 'result_lookup'],
    [`Can you check whether job ${JOB_ID} has a result?`, 'result_lookup'],
    [`Can you check whether job ${JOB_ID} has a result yet?`, 'result_lookup'],
    [`Inspect if job ${JOB_ID} has finished.`, 'status_lookup'],
    [`Please use GET /jobs/${JOB_ID}/result to get the answer.`, 'result_lookup'],
    [`Please use \`GET /jobs/${JOB_ID}/result\` to get the answer.`, 'result_lookup'],
    [`Please use \`GET /jobs/${JOB_ID}/result?waitForResultMs=100\` to get the answer.`, 'result_lookup'],
    [`Please use "GET /jobs/${JOB_ID}/result" to get the answer.`, 'result_lookup'],
    [`Explain the workflow, then look up job ID ${JOB_ID} and return its result.`, 'result_lookup'],
    [`Explain how learning works, then check whether job ${JOB_ID} has a result.`, 'result_lookup'],
    [`Explain this example:\n\`\`\`http\nGET /jobs/${EXAMPLE_JOB_ID}/result\n\`\`\`\nThen, check status for job ${JOB_ID}.`, 'status_lookup'],
    [`Explain the example “Wait. GET /jobs/${EXAMPLE_JOB_ID}/result.”\nThen, check status for job ${JOB_ID}.`, 'status_lookup'],
    [`Explain the jobs' workflow.\nGET /jobs/${JOB_ID}/result`, 'result_lookup'],
    [`Explain the 6" screen.\nGET /jobs/${JOB_ID}/result`, 'result_lookup'],
  ])('recognizes %s as a control-plane lookup', async (prompt, action) => {
    const response = await request(buildApp())
      .post('/gpt/arcanos-core')
      .send({ prompt });

    expect(response.status).toBe(400);
    expect(response.body).toMatchObject({
      error: { code: 'JOB_LOOKUP_REQUIRES_JOBS_API' },
      action,
      canonical: { poll: `/jobs/${JOB_ID}/result`, result: `/jobs/${JOB_ID}/result` },
    });
    expect(getJobByIdMock).not.toHaveBeenCalled();
    expect(mockRouteGptRequest).not.toHaveBeenCalled();
  });

  it.each([
    'Check status for job ID records.',
    'Check status for job abc123',
    'Pull result for job "abc-123".',
    `Check status for job ${JOB_ID.slice(0, -1)}.`,
    'Can you inspect if job abc123 has finished?',
    'Pull result for job job-123.',
    'Pull result for job (job-123).',
    'Can you check whether job job-123 has a result?',
  ])('reports an invalid ID without constructing a jobs link (%s)', async (prompt) => {
    const response = await request(buildApp())
      .post('/gpt/arcanos-core')
      .send({ prompt });

    expect(response.status).toBe(400);
    expect(response.body).toMatchObject({
      error: { code: 'JOB_ID_REQUIRED' },
      canonical: { poll: null, result: null },
    });
    expect(getJobByIdMock).not.toHaveBeenCalled();
    expect(findOrCreateGptJobMock).not.toHaveBeenCalled();
    expect(mockRouteGptRequest).not.toHaveBeenCalled();
  });

  it.each([
    ['Fetch result for job please.', 'result_lookup'],
    ['Look up job', 'status_lookup'],
    ['Fetch job please.', 'status_lookup'],
    ['Retrieve my latest job', 'status_lookup'],
    ['Poll job', 'status_lookup'],
  ])('rejects %s as a lookup missing its job ID', async (prompt, action) => {
    const response = await request(buildApp())
      .post('/gpt/arcanos-core')
      .send({ prompt });

    expect(response.status).toBe(400);
    expect(response.headers['x-response-bytes']).toBeTruthy();
    expect(response.body).toEqual(expect.objectContaining({
      ok: false,
      action,
      gptId: 'arcanos-core',
      route: '/gpt/:gptId',
      traceId: expect.any(String),
      error: {
        code: 'JOB_ID_REQUIRED',
        message: 'Job retrieval prompts sent to /gpt/{gptId} must include a concrete job ID. Use the jobs API instead of prompting the GPT route.'
      },
      canonical: {
        poll: null,
        result: null
      },
      _route: expect.objectContaining({
        gptId: 'arcanos-core',
        route: 'job_lookup_guard',
        action
      })
    }));
    expect(getJobByIdMock).not.toHaveBeenCalled();
    expect(findOrCreateGptJobMock).not.toHaveBeenCalled();
    expect(planAutonomousWorkerJobMock).not.toHaveBeenCalled();
    expect(waitForQueuedGptJobCompletionMock).not.toHaveBeenCalled();
    expect(mockRouteGptRequest).not.toHaveBeenCalled();
  });

  it.each([
    'Inspect job records to understand the state of learning.',
    'Inspect job job-123 hiring plan.',
    'Inspect job abc123 hiring plan.',
    'Check whether job abc123 is a valid sample identifier for the docs.',
    'Retrieve job descriptions for a careers guide.',
    'Explain how to look up a job.',
    'Explain how ARCANOS learns from jobs and can inspect training-job records to describe the state of learning.',
    `Explain how to check whether job ${JOB_ID} has a result.`,
    `Explain when to use GET /jobs/${JOB_ID}/result.`,
    `Use GET /jobs/${JOB_ID}/result as an example in the docs.`,
    `Use GET /jobs/${JOB_ID}/result to show the result schema in the docs.`,
    `Check whether job ${JOB_ID} is a valid sample identifier for the docs.`,
    `Check whether job ${JOB_ID} has a result field in the sample JSON.`,
    `Explain how learning works, then explain when to use GET /jobs/${JOB_ID}/result.`,
    `Explain the example "Wait, then look up job ID ${JOB_ID} and return its result."`,
    `Explain this API example:\r\n\`\`\`http\r\nGET /jobs/${JOB_ID}/result\r\n\`\`\``,
    `Explain this API example:\n~~~http\nGET /jobs/${JOB_ID}/result\n~~~`,
    `Explain this API example:\n\`\`\`http\nGET /jobs/${JOB_ID}/result`,
    `Explain the example "Wait.\nGET /jobs/${JOB_ID}/result\nThen describe the response."`,
    `Explain the example "The word \\"wait\\" is a cue.\nGET /jobs/${JOB_ID}/result\nThen describe the response."`,
    `Explain the example “Wait. GET /jobs/${JOB_ID}/result. Then describe the response.”`,
    `Explain this API example:\n"GET /jobs/${JOB_ID}/result\nThen describe the response."`,
    `Explain this API example:\n'GET /jobs/${JOB_ID}/result is the example. Then describe the response.'`,
    `Don't check whether job ${JOB_ID} has a result.`,
  ])('keeps ordinary discussion of jobs out of the lookup guard (%s)', (prompt) => {
    expect(parseNaturalLanguageJobLookup(prompt)).toBeNull();
  });
});
