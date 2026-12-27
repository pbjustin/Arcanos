/**
 * First-party Core client acceptance.
 *
 * Real: the daemon's transport or its native CLI, HTTP, GPT router, dispatcher, operator
 * dispatcher, CORE, Trinity, job execution and job reads. Windows cases add a real console,
 * protected storage, SQLite and process restarts.
 * Synthetic: provider transport, job rows and optional side effects.
 * This proves routing, contracts and delivery. It says nothing about model quality,
 * PostgreSQL, a deployed backend or production.
 */
import express from 'express';
import { spawn, spawnSync } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import type { AddressInfo, Socket } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import type { JobData } from '../src/core/db/schema.js';
import type { FindOrCreateGptJobOptions, UpdateClaimedJobTerminalOptions } from '../src/core/db/repositories/jobRepository.js';
import { PURPOSE_BOUND_CREDENTIAL_ENV_NAMES } from '../src/shared/security/purposeBoundCredential.js';
import {
  createSessionContextScenario,
  createSyntheticDurableMemory,
  respondFromObservedInput,
  type SyntheticResponsesRequest,
} from './fixtures/session-context-e2e.js';

const environment: Record<string, string | undefined> = {
  ...Object.fromEntries(PURPOSE_BOUND_CREDENTIAL_ENV_NAMES.map(name => [name, undefined])),
  ARCANOS_JOB_READ_CAPABILITY_SECRET: randomBytes(32).toString('hex'),
  FINETUNED_MODEL_ID: 'ft:synthetic:core-client-authority',
  GPT_ACCESS_NL_DISPATCH_MODE: 'rules',
  GPT_ASYNC_WAIT_POLL_MS: '50',
  GPT_DIRECT_EXECUTION_THRESHOLD_MS: '250',
  // These are the backend's own defaults, so the client cannot rely on special configuration.
  GPT_MODULE_MAP: undefined, GPTID_CORE: undefined, GPT_ROUTE_ASYNC_CORE_DEFAULT: undefined,
  GPT_FAST_PATH_ENABLED: undefined, GPT_ROUTE_HARD_TIMEOUT_MS: undefined, PRIORITY_QUEUE_ENABLED: undefined,
  OPENAI_STORE: 'false',
  PUBLIC_PROVIDER_CLIENT_RATE_LIMIT_MAX: '999', PUBLIC_PROVIDER_RATE_LIMIT_MAX: '1000',
  SAFETY_EXPECTED_HASH_GPT_ROUTER_CONFIG: undefined,
};
const originalEnvironment = Object.fromEntries(Object.keys(environment).map(name => [name, process.env[name]]));
function applyEnvironment(values: Record<string, string | undefined>) {
  for (const [name, value] of Object.entries(values)) {
    if (value === undefined) delete process.env[name]; else process.env[name] = value;
  }
}
applyEnvironment(environment);

const durableMemory = createSyntheticDurableMemory();
type Reply = ReturnType<typeof respondFromObservedInput> & Record<string, unknown>;
let respond: (request: SyntheticResponsesRequest) => Reply | Promise<Reply> = respondFromObservedInput;
const provider = jest.fn(async (request: SyntheticResponsesRequest) => respond(request));
const forbiddenIO = jest.fn(() => { throw new Error('Unexpected external or queue I/O in this fixture'); });
const modelClient = { models: { retrieve: async (id: string) => ({ id }) }, responses: { create: provider } };

/** Forbid every export of a real module, then allow only what this fixture implements. */
const exportNames = {
  database: Object.entries(await import('../src/core/db/index.js')),
  jobs: Object.entries(await import('../src/core/db/repositories/jobRepository.js')),
  jobEvents: Object.entries(await import('../src/core/db/repositories/jobEventRepository.js')),
  webRag: Object.entries(await import('../src/services/webRag.js')),
  workerAutonomy: Object.entries(await import('../src/services/workerAutonomyService.js')),
};
jest.resetModules();
const forbidExcept = (exports: Array<[string, unknown]>, allowed: Record<string, unknown>) => ({
  ...Object.fromEntries(exports.map(([name, value]) => [name, typeof value === 'function' ? forbiddenIO : value])),
  ...allowed,
});

/** Store a value as PostgreSQL's JSONB does: keys by length, then by bytes. Readers must not rely on their order. */
const jsonb = (value: unknown): unknown => (Array.isArray(value) ? value.map(jsonb)
  : value && typeof value === 'object' ? Object.fromEntries(Object.entries(JSON.parse(JSON.stringify(value)) as object)
    .sort(([a], [b]) => a.length - b.length || (a < b ? -1 : 1)).map(([key, item]) => [key, jsonb(item)])) : value);
const jobs = new Map<string, JobData>();
const jobIds: string[] = [];
let jobStorageAvailable = true;
let jobStorageDelayMs = 0;
class JobRepositoryUnavailableError extends Error {}
jest.unstable_mockModule('@core/db/index.js', () => forbidExcept(exportNames.database, {
  loadMemory: durableMemory.load, saveMemory: durableMemory.save,
  getStatus: () => ({ connected: false, hasPool: false, error: null }),
  isDatabaseConnected: () => false, isDatabaseSchemaReady: () => false, isTransactionCommitAmbiguousError: () => false,
  loadAllRagDocs: async () => [], loadRagDocsByIds: async () => [],
}));
jest.unstable_mockModule('@core/db/repositories/jobRepository.js', () => forbidExcept(exportNames.jobs, {
  IdempotencyKeyConflictError: class extends Error {}, JobRepositoryUnavailableError,
  findOrCreateGptJob: async (options: FindOrCreateGptJobOptions) => {
    if (!jobStorageAvailable) throw new JobRepositoryUnavailableError('Synthetic job storage outage');
    await new Promise(resolve => setTimeout(resolve, jobStorageDelayMs));
    const now = new Date();
    const job: JobData = {
      id: randomUUID(), worker_id: options.workerId, job_type: 'gpt', claim_generation: '1',
      status: options.createOptions.status ?? 'pending', input: structuredClone(options.input), output: null,
      created_at: now, updated_at: now, last_worker_id: options.createOptions.lastWorkerId,
      lease_expires_at: new Date(Date.now() + 30_000), idempotency_scope_hash: options.idempotencyScopeHash,
      retention_until: new Date(Date.now() + 60_000),
    };
    jobs.set(job.id, job); jobIds.push(job.id);
    return { job, created: true, deduped: false, dedupeReason: 'new_job' };
  },
  getJobById: async (id: string) => structuredClone(jobs.get(id) ?? null),
  createClaimedJobFence: (workerId: string, claimGeneration: string) => ({ workerId, claimGeneration }),
  recordJobHeartbeat: async (id: string) => jobs.get(id) ?? null,
  normalizeJobClaimGeneration: (value: string) => value,
  updateClaimedJobTerminal: async (id: string, status: string, options: UpdateClaimedJobTerminalOptions) => {
    const job = jobs.get(id);
    if (!job || job.last_worker_id !== options.fence.workerId || job.claim_generation !== options.fence.claimGeneration) return null;
    Object.assign(job, { status, output: jsonb(options.output), completed_at: new Date(), updated_at: new Date() });
    if (options.errorMessage) job.error_message = options.errorMessage;
    return job;
  },
}));
const credentialProvider = await import('../src/services/openai/credentialProvider.js');
jest.unstable_mockModule('@services/openai/credentialProvider.js', () => ({
  ...credentialProvider, resolveOpenAIBaseURL: () => undefined, resolveOpenAIKey: () => null,
  getOpenAIKeySource: () => 'synthetic', resetCredentialCache: jest.fn(), hasValidAPIKey: () => true,
}));
jest.unstable_mockModule('@services/openai/clientBridge.js', () => ({
  getOpenAIClientOrAdapter: () => ({ client: modelClient }), requireOpenAIClientOrAdapter: () => ({ client: modelClient }),
}));
jest.unstable_mockModule('@services/webRag.js', () => forbidExcept(exportNames.webRag, {
  recordConversationSnippet: async () => undefined,
}));
jest.unstable_mockModule('@core/db/repositories/jobEventRepository.js', () => forbidExcept(exportNames.jobEvents, {
  recordJobEvent: async () => undefined,
}));
jest.unstable_mockModule('@services/workerAutonomyService.js', () => forbidExcept(exportNames.workerAutonomy, {
  planAutonomousWorkerJob: async () => ({ status: 'pending', planningReasons: ['controlled-http-fixture'] }),
}));

const { default: requestContext } = await import('../src/middleware/requestContext.js');
const { default: gptRouter } = await import('../src/routes/gptRouter.js');
const { default: jobsRouter } = await import('../src/routes/jobs.js');
const { default: errorHandler } = await import('../src/transport/http/middleware/errorHandler.js');
const { configureArcanosCoreOperatorDispatch } = await import('../src/services/arcanosCoreOperatorDispatchPort.js');
const { configureDefaultArcanosCoreRuntimeProviders } = await import('../src/services/arcanosCoreRuntimeProviders.js');
// The real operator dispatcher. Other daemon suites replace it, so its replies were never exercised over HTTP.
configureDefaultArcanosCoreRuntimeProviders();

const daemonRoot = fileURLToPath(new URL('../daemon-python', import.meta.url));
const python = process.env.PYTHON_EXECUTABLE || 'python';

interface ObservedRequest {
  method: string; path: string; body?: Record<string, unknown>; status?: number;
  headers?: Record<string, unknown>; sent?: Record<string, any>;
}
let observed: ObservedRequest[] = [];

function backend(before: express.RequestHandler = (_req, _res, next) => next()) {
  const app = express();
  app.use(requestContext); app.use(express.json({ limit: '10mb' }));
  app.use((req, res, next) => {
    const row: ObservedRequest = { method: req.method, path: req.path, body: req.body };
    observed.push(row);
    const json = res.json.bind(res);
    res.json = body => { row.sent = structuredClone(body); return json(body); };
    res.once('finish', () => { row.status = res.statusCode; row.headers = { ...res.getHeaders() }; });
    next();
  });
  app.use(before); app.use('/gpt', gptRouter); app.use(jobsRouter); app.use(errorHandler);
  return app;
}

async function withBackend<T>(run: (baseUrl: string) => Promise<T>, before?: express.RequestHandler): Promise<T> {
  const server = backend(before).listen(0, '127.0.0.1');
  await new Promise<void>((resolve, reject) => { server.once('listening', resolve); server.once('error', reject); });
  try {
    return await run(`http://127.0.0.1:${(server.address() as AddressInfo).port}`);
  } finally {
    server.closeAllConnections();
    await new Promise<void>(resolve => { server.close(() => resolve()); });
  }
}

interface Turn { role: 'user' | 'assistant'; content: string }
interface Call { messages: Turn[]; metadata?: Record<string, unknown>; jobBacked?: boolean; inline?: boolean }
interface Outcome {
  accepted: boolean; text?: string; incomplete?: boolean; tokens?: number; model?: string; presentation?: string;
  state?: string; code?: string; status?: number; guidance?: string; request_id?: string; job_id?: string;
}
const ask = (content: string): Turn[] => [{ role: 'user', content }];

/** Run the daemon's real Core transport in a separate Python process. */
async function converse(calls: Call[], before?: express.RequestHandler): Promise<Outcome[]> {
  const profile = mkdtempSync(path.join(tmpdir(), 'arcanos-core-transport-'));
  try {
    return await withBackend(baseUrl => new Promise<Outcome[]>((resolve, reject) => {
      const child = spawn(python, ['-B', fileURLToPath(new URL('./fixtures/daemon_core_client.py', import.meta.url)), daemonRoot, baseUrl], {
        cwd: profile, windowsHide: true, timeout: 40_000,
        env: {
          ...Object.fromEntries(['SystemRoot', 'PATH', 'LD_LIBRARY_PATH'].filter(name => process.env[name]).map(name => [name, process.env[name]!])),
          DATA_DIR: profile, HOME: profile, USERPROFILE: profile, LOCALAPPDATA: profile,
          PYTHONIOENCODING: 'utf-8', BACKEND_ALLOW_HTTP: 'true', NO_PROXY: '*',
        },
      });
      let stdout = '', stderr = '';
      child.stdout.on('data', chunk => { stdout += chunk; });
      child.stderr.on('data', chunk => { stderr += chunk; });
      child.once('error', reject);
      child.once('close', code => (code === 0
        ? resolve(JSON.parse(stdout.trim().split('\n').at(-1)!) as Outcome[])
        : reject(new Error(`Core transport child exited ${code}: ${stderr.slice(-2000)}`))));
      child.stdin.end(JSON.stringify(calls));
    }), before);
  } finally {
    rmSync(profile, { recursive: true, force: true });
  }
}

/** Shape one synthetic provider reply for whichever Trinity stage asked for it. */
function reply(request: SyntheticResponsesRequest, answer: string, overrides: Record<string, unknown> = {}): Reply {
  const base = respondFromObservedInput(request);
  const structured = request.text?.format?.name?.startsWith('trinity_structured_reasoning');
  const clear = request.instructions?.includes('CLEAR principles');
  const text = structured ? JSON.stringify({ ...JSON.parse(base.output_text), final_answer: answer }) : clear ? base.output_text : answer;
  return { ...base, output_text: text, ...overrides };
}
const conversations = () => observed.filter(row => row.path.startsWith('/gpt/'));
const jobReads = () => observed.filter(row => row.path.startsWith('/jobs/'));
const providerInputs = () => provider.mock.calls.map(([request]) => JSON.stringify(request.input));

beforeEach(() => {
  observed = []; jobs.clear(); jobIds.length = 0; jobStorageAvailable = true; jobStorageDelayMs = 0; durableMemory.reset();
  respond = respondFromObservedInput; provider.mockClear(); forbiddenIO.mockClear();
});
afterEach(() => { expect(forbiddenIO).not.toHaveBeenCalled(); });
afterAll(() => { applyEnvironment(originalEnvironment); });

const modes = [['direct', false], ['job-backed', true]] as const;
const COMPLEX_QUESTION = 'Compare three database indexing strategies for a write-heavy ledger, reason through the '
  + 'tradeoffs step by step, and recommend one with justification.';
const distinctParagraphs = (count: number) =>
  Array.from({ length: count }, (_, index) => `Paragraph ${index} covers a distinct point about topic ${index * 7}.`).join('\n\n');
const MAY_BE_ACCEPTED = 'The question may already have been accepted, so asking again can generate a second answer.';
const PRIVATE_DRAFT = '<analysis_output>private working notes</analysis_output>';
const cutOff = (reason: string) => (request: SyntheticResponsesRequest) =>
  reply(request, 'Only the first half of an', { status: 'incomplete', incomplete_details: { reason } });
const cutShort = cutOff('max_output_tokens');
/** Never finish the reasoning stage, so that Core falls back to a short direct answer and says so. */
const stallReasoning = (otherwise: (request: SyntheticResponsesRequest) => Reply | Promise<Reply>) =>
  async (request: SyntheticResponsesRequest) =>
    (request.text?.format?.name?.startsWith('trinity_structured_reasoning') ? new Promise<Reply>(() => {}) : otherwise(request));

describe('Core conversation contract', () => {
  it.each(modes)('answers ordinary wording in Core, whatever the words are (%s)', async (_label, jobBacked) => {
    const questions = [
      'Why is my display flickering?', 'Where is my notebook file located?', 'Teach me how photosynthesis works.',
      'Book a match for my AEW roster.', 'Remember that my sister is called Ana.', 'Which git command undoes a commit?',
      'What game should I play tonight?', 'Can you research this storyline for my lesson?',
    ];
    respond = request => {
      const seen = JSON.stringify(request.input);
      return reply(request, `Answer ${questions.findIndex(question => seen.includes(question))}.`);
    };
    const outcomes = await converse(questions.map(question => ({ messages: ask(question), jobBacked })));
    expect(outcomes.map(outcome => outcome.text)).toEqual(questions.map((_, index) => `Answer ${index}.`));
    expect(outcomes.every(outcome => outcome.incomplete === false && outcome.presentation === 'public-answer-v1')).toBe(true);
    expect(conversations().map(row => [row.method, row.path, row.body?.prompt]))
      .toEqual(questions.map(question => ['POST', '/gpt/arcanos-core', question]));
    expect(conversations().every(row => row.sent?._route.module === 'ARCANOS:CORE')).toBe(true);
  }, 60_000);

  it.each(modes)('C03 C07: a follow-up keeps its subject from earlier turns (%s)', async (_label, jobBacked) => {
    const scenario = createSessionContextScenario();
    const [answered, forgotten] = await converse([
      { messages: [...ask(scenario.firstPrompt), { role: 'assistant', content: 'Noted.' }, ...ask(scenario.secondPrompt)], jobBacked },
      { messages: ask(scenario.secondPrompt), jobBacked },
    ]);
    expect(answered.text).toBe(`Your selected palette code is ${scenario.marker}.`);
    // The same question without its history proves that the answer came from the transmitted turns.
    expect(forgotten.text).toBe('No earlier palette code is available in this conversation.');
  }, 60_000);

  it.each(modes)('delivers suggested names and a reminder complete (%s)', async (_label, jobBacked) => {
    const suggest = 'My plant is named Fern. Suggest two short names for its watering reminder.';
    const compose = "Use the second suggestion in a one-sentence reminder, and include my plant's name.";
    const names = 'Two short names:\n\n1. Fern Sip\n2. Fern Check\n\nWant me to write the reminder text too?';
    const reminder = 'Fern Check: Time to give Fern some water.';
    respond = request => reply(request, JSON.stringify(request.input).includes('second suggestion') ? reminder : names);
    const outcomes = await converse([
      { messages: ask(suggest), jobBacked },
      { messages: [...ask(suggest), { role: 'assistant', content: names }, ...ask(compose)], jobBacked },
    ]);
    expect(outcomes.map(outcome => outcome.text)).toEqual([names, reminder]);
    expect(outcomes.every(outcome => outcome.incomplete === false)).toBe(true);
  }, 60_000);

  it.each(modes)('C04: a complex request runs the full Core pipeline with its context (%s)', async (_label, jobBacked) => {
    respond = request => reply(request, 'The second strategy fits this ledger best.');
    const history: Turn[] = [...ask('My ledger is called Quillfeather.'), { role: 'assistant', content: 'Understood.' }];
    const [outcome] = await converse([{ messages: [...history, ...ask(COMPLEX_QUESTION)], jobBacked }]);
    expect(outcome).toMatchObject({ text: 'The second strategy fits this ledger best.', incomplete: false });
    const stages = provider.mock.calls.map(([request]) => request);
    expect(stages.filter(stage => stage.text?.format?.name?.startsWith('trinity_structured_reasoning'))).toHaveLength(1);
    expect(stages.length).toBeGreaterThanOrEqual(3);
    // The backend chooses its own model. The first and final stages both see the whole conversation.
    expect(stages.at(-1)?.model).toBe('ft:synthetic:core-client-authority');
    for (const input of [providerInputs()[0], providerInputs().at(-1)!]) {
      expect(input).toContain('Quillfeather');
      expect(input).toContain('write-heavy ledger');
    }
  }, 60_000);

  it.each(modes.flatMap(([label, jobBacked]) => ([
    ['cut short by the provider', 'What is gravity?', cutShort, 'response_incomplete'],
    // The backend reports a content filter with the same sentence as a length limit.
    ['stopped by a content filter', 'What is gravity?', cutOff('content_filter'), 'response_incomplete'],
    ['empty after the full pipeline', COMPLEX_QUESTION, (request: SyntheticResponsesRequest) => reply(request, ''), 'response_incomplete'],
    ['private by the backend\'s own rules', 'What is gravity?', (request: SyntheticResponsesRequest) => reply(request, PRIVATE_DRAFT), 'response_withheld'],
    ['over the session token limit', 'What is gravity?', (request: SyntheticResponsesRequest) => reply(request, 'Discarded.',
      { usage: { input_tokens: 299_000, output_tokens: 1_000, total_tokens: 300_000 } }), 'generation_failed'],
    ['lost to a provider error', 'What is gravity?', () => { throw new Error('synthetic provider failure'); }, 'generation_failed'],
  ] as const).map(row => [label, ...row, jobBacked] as const)))(
    'C14 C15: names an answer that was %s: %s', async (_label, _case, question, behaviour, state, jobBacked) => {
      respond = behaviour;
      const [outcome] = await converse([{ messages: ask(question), metadata: { instanceId: randomUUID() }, jobBacked }]);
      expect(outcome).toMatchObject({ state, code: jobBacked ? 'ASYNC_GPT_JOB_FAILED' : 'MODULE_ERROR' });
      expect(outcome.text).toBeUndefined();
      expect(conversations()).toHaveLength(1);
    }, 60_000);

  it('reports what the backend handles as an operation instead of conversation', async () => {
    // These are genuine operational requests. The first is refused; the others arrive as HTTP 200 without a model answer.
    const outcomes = await converse([
      { messages: ask('Show me the worker queue status.') }, { messages: ask('Is the job queue backed up?') }, { messages: ask('ping') },
    ]);
    expect(outcomes.map(outcome => [outcome.state, outcome.status])).toEqual([
      ['request_rejected', 400], ['request_rejected', 200], ['request_rejected', 200],
    ]);
    expect(conversations().map(row => row.sent?.activeModel)).toEqual([undefined, undefined, undefined]);
    expect(provider).not.toHaveBeenCalled();
    // The second one makes the real operator dispatcher try to read the queue.
    expect(forbiddenIO).toHaveBeenCalledTimes(1);
    forbiddenIO.mockClear();
  }, 60_000);

  it('marks a direct answer above the size limit, and reports one from a job, whose origin the cut hides', async () => {
    const long = distinctParagraphs(700);
    respond = async request => {
      if (conversations().length === 3) await new Promise(resolve => setTimeout(resolve, 900));
      return reply(request, long);
    };
    const [direct, jobBacked, unreadable] = await converse([
      { messages: ask('What is gravity?') }, { messages: ask('What is light?'), jobBacked: true },
      { messages: ask('What is magnetism?'), jobBacked: true },
    ]);
    expect(direct).toMatchObject({ accepted: false, incomplete: true });
    expect(long.startsWith(direct.text!.slice(0, 5_000))).toBe(true);
    // In time or later, a job's cut reply is reported the same way, and nothing polls for a better one.
    expect(jobBacked).toMatchObject({ accepted: false, state: 'result_unavailable', job_id: jobIds[0] });
    expect(unreadable).toMatchObject({ accepted: true, state: 'result_unavailable', job_id: jobIds[1] });
    expect([jobBacked.text, unreadable.text]).toEqual([undefined, undefined]);
    expect(provider).toHaveBeenCalledTimes(3);
  }, 60_000);

  it.each(modes)('keeps an answer that quotes operational text, because wording is not evidence (%s)', async (_label, jobBacked) => {
    const quoted = [
      'A notice looks like this: {"ok":true,"handledBy":"gpt-access-dispatch","statusCode":200}.',
      'The console prints "Request rejected" when the backend read a message as a system operation and refused it.',
    ];
    respond = request => reply(request, quoted[JSON.stringify(request.input).includes('second') ? 1 : 0]);
    const outcomes = await converse(['What does the first notice look like?', 'What does the second notice say?']
      .map(question => ({ messages: ask(question), jobBacked })));
    expect(outcomes.map(outcome => [outcome.text, outcome.incomplete])).toEqual(quoted.map(text => [text, false]));
  }, 60_000);

  it('gets an inline answer for a caller that cannot use a job, even from a backend that prefers jobs', async () => {
    process.env.GPT_ROUTE_ASYNC_CORE_DEFAULT = 'true';
    respond = async request => { await new Promise(resolve => setTimeout(resolve, 900)); return reply(request, 'Answered in this reply.'); };
    try {
      const [preferred, inline] = await converse([{ messages: ask('What is gravity?') }, { messages: ask('What is light?'), inline: true }]);
      expect(preferred.accepted).toBe(true);
      expect(inline).toMatchObject({ accepted: false, text: 'Answered in this reply.', incomplete: false });
      expect(conversations().map(row => row.status)).toEqual([202, 200]);
    } finally {
      delete process.env.GPT_ROUTE_ASYNC_CORE_DEFAULT;
    }
  }, 60_000);

  it.each([
    ['direct', false, 0], ['from a job in time', true, 0], ['from a job that is read later', true, 900],
  ] as const)('never shows operator output as an answer, whatever its size or wording is (%s)', async (_label, jobBacked, delay) => {
    // The size limit cuts the larger replies and removes every marker that the client reads in the smaller ones.
    const areas = (count: number) => Object.fromEntries(Array.from({ length: count }, (_, index) => [`area${index}`, 'private observation '.repeat(300)]));
    const payloads: Array<Record<string, unknown>> = [
      areas(1), { message: 'Everything is running normally.', ...areas(1) },
      areas(12), { message: 'Everything is running normally.', ...areas(12) },
      // The keys of a genuine dispatch result, whose plan precedes the handler's name in stored JSON.
      { ok: true, plan: { action: 'queue.inspect', reason: 'private observation '.repeat(20) }, policy: { status: 'allowed' }, result: areas(12) },
    ];
    try {
      for (const payload of payloads) {
        configureArcanosCoreOperatorDispatch(async () => {
          await new Promise(resolve => setTimeout(resolve, delay));
          return { statusCode: 200, plan: { action: 'synthetic.inspect', source: 'rules' }, policy: { status: 'allowed' }, payload };
        });
        const [outcome] = await converse([{ messages: ask('What is gravity?'), jobBacked }]);
        const cut = Object.keys(payload).length > 5 || 'result' in payload;
        // A direct notice stays recognizable when it is cut. One from a job does not, so its origin is reported as unknown.
        expect(outcome).toMatchObject({ accepted: delay > 0, state: cut && jobBacked ? 'result_unavailable' : 'request_rejected' });
        expect(outcome.text).toBeUndefined();
      }
      expect(provider).not.toHaveBeenCalled();
      expect(conversations()).toHaveLength(payloads.length);
    } finally {
      configureDefaultArcanosCoreRuntimeProviders();
    }
  }, 60_000);

  it('does not call a question failed when its job is stored after the backend stopped waiting', async () => {
    jobStorageDelayMs = 7_000;
    respond = request => reply(request, 'Finished after the notice.');
    const [outcome] = await converse([{ messages: ask('What is gravity?'), jobBacked: true }]);
    const storedInTime = jobs.size;
    while (jobs.size === 0) await new Promise(resolve => setTimeout(resolve, 50)); // It must not arrive in the next case.
    expect(storedInTime).toBe(0);
    expect(conversations()).toMatchObject([{ status: 200, sent: { result: { fallbackFlag: true } } }]);
    expect(conversations()[0].sent).not.toHaveProperty('jobId');
    expect(outcome).toMatchObject({ state: 'backend_unavailable', guidance: MAY_BE_ACCEPTED });
  }, 60_000);

  it('warns about a second answer when the connection drops after the question was accepted', async () => {
    let connection: Socket | undefined;
    respond = request => { connection?.destroy(); return reply(request, 'Never delivered.'); };
    const [outcome] = await converse([{ messages: ask('What is gravity?'), jobBacked: true }],
      (req, _res, next) => { connection = req.socket; next(); });
    expect(jobs.size).toBe(1);
    expect(outcome).toMatchObject({ state: 'backend_unavailable', guidance: MAY_BE_ACCEPTED });
  }, 60_000);

  it('does not call a question refused when a gateway sends 503 for a job that the backend accepted', async () => {
    respond = request => reply(request, 'Never delivered.');
    const [outcome] = await converse([{ messages: ask('What is gravity?'), jobBacked: true }], (_req, res, next) => {
      res.json = () => res.status(503).type('html').send('<h1>Service Unavailable</h1>');
      next();
    });
    expect(jobs.size).toBe(1);
    expect(outcome).toMatchObject({
      state: 'backend_unavailable', status: 503, request_id: expect.stringMatching(/^daemon-/u), guidance: MAY_BE_ACCEPTED,
    });
    expect(conversations()).toHaveLength(1);
  }, 60_000);

  it.each(modes)('C15: marks the reduced answer that Core gives after one stage ran out of time (%s)', async (_label, jobBacked) => {
    respond = stallReasoning(request => reply(request, 'The second strategy, in short.'));
    const [outcome] = await converse([{ messages: ask(COMPLEX_QUESTION), jobBacked }]);
    expect(outcome).toMatchObject({ accepted: jobBacked, text: 'The second strategy, in short.', incomplete: true });
    expect(conversations()).toHaveLength(1);
  }, 60_000);

  it('reports a missed backend deadline, using markers that the backend really sends', async () => {
    respond = () => new Promise<Reply>(() => {});
    const [outcome] = await converse([{ messages: ask('What is gravity?') }]);
    expect(outcome).toMatchObject({ state: 'generation_failed', status: 200 });
    expect(conversations()[0].headers).toMatchObject({
      'x-ai-timeout-kind': 'pipeline_timeout', 'x-ai-degraded-reason': expect.any(String), 'x-request-id': outcome.request_id,
    });
  }, 60_000);

  it('recovers an accepted job with its own credential and no second generation', async () => {
    respond = async request => { await new Promise(resolve => setTimeout(resolve, 900)); return reply(request, 'The original answer.'); };
    const [outcome] = await converse([{ messages: ask('What is gravity?'), jobBacked: true }]);
    expect(outcome).toMatchObject({
      accepted: true, text: 'The original answer.', incomplete: false, tokens: 144, presentation: 'public-answer-v1',
    });
    expect(conversations().map(row => row.status)).toEqual([202]);
    expect(new Set(jobReads().map(row => row.path))).toEqual(new Set([`/jobs/${jobIds[0]}/result`]));
    expect(provider).toHaveBeenCalledTimes(1);
  }, 60_000);

  it('does not ask again when the backend cannot store a job', async () => {
    jobStorageAvailable = false;
    const [outcome] = await converse([{ messages: ask('What is gravity?'), jobBacked: true }]);
    expect(outcome).toMatchObject({ state: 'backend_unavailable', code: 'ASYNC_GPT_JOBS_UNAVAILABLE', status: 503 });
    expect(conversations()).toHaveLength(1);
    expect(provider).not.toHaveBeenCalled();
  }, 60_000);
});

// ---------------------------------------------------------------------------------------------
// The installed console on Windows: a real pseudo-console, DPAPI, SQLite and separate processes.
// ---------------------------------------------------------------------------------------------

const TOKEN = 'mock-core-client-writing-token-0123456789';
const WAIT_FOR_JOB = 'Reference: job ';

/** Launch the public CLI with the shipped Core defaults, no provider key and no daemon credentials. */
async function runConsole(baseUrl: string, sandbox: string, label: string, scenario: Record<string, unknown>) {
  const scenarioPath = path.join(sandbox, `${label}-scenario.json`);
  const receiptPath = path.join(sandbox, `${label}-receipt.json`);
  writeFileSync(scenarioPath, JSON.stringify({
    name: label, tty: true, heartbeat: false, credentials: { daemon: '', control: '', gpt: TOKEN }, persistentProfile: 'core-client',
    extraEnv: {
      BACKEND_ROUTING_MODE: '', OPENAI_API_KEY: '', OPENAI_BASE_URL: '', FORCE_MOCK: 'false', BACKEND_FALLBACK_TO_LOCAL: 'true',
      BACKEND_SEND_UPDATES: 'true', REPO_INDEX_ENABLED: 'true', CONVERSATION_RECOVERY_ENABLED: 'true',
    },
    ...scenario,
  }));
  const userSite = spawnSync(python, ['-c', 'import site; print(site.getusersitepackages())'], { encoding: 'utf8', windowsHide: true, timeout: 10_000 });
  const result = await new Promise<{ code: number | null; stderr: string }>((resolve, reject) => {
    const child = spawn(python, ['-B', fileURLToPath(new URL('./fixtures/daemon_registry_client.py', import.meta.url)),
      '--native', daemonRoot, baseUrl, scenarioPath, receiptPath], {
      cwd: sandbox, windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'], timeout: 55_000,
      env: {
        ...Object.fromEntries(['SystemRoot', 'WINDIR', 'PATH', 'PATHEXT', 'ACCEPTANCE_EXTRA_PYTHON_SITE']
          .filter(name => process.env[name] !== undefined).map(name => [name, process.env[name]!])),
        PYTHONIOENCODING: 'utf-8', ACCEPTANCE_PYTHON_USER_SITE: userSite.stdout.trim(),
      },
    });
    let stderr = '';
    child.stderr.on('data', chunk => { stderr += chunk; });
    child.once('error', reject); child.once('close', code => resolve({ code, stderr }));
  });
  const receipt = JSON.parse(readFileSync(receiptPath, 'utf8'));
  const screen = receipt.failure ? receipt.rendered_terminal.slice(-3_000) : null;
  expect({ label, ...result, failure: receipt.failure, exit: receipt.exit_code, screen })
    .toEqual({ label, code: 0, stderr: '', failure: null, exit: 0, screen: null });
  expect(receipt.transport).toBe('Windows ConPTY');
  expect(receipt.leaks).toEqual(Object.fromEntries(Object.keys(receipt.leaks).map(sink => [sink, false])));
  // C17: a Python audit hook recorded every connection and name lookup made in the console process. Recovery
  // reads run in a helper process that receives only the backend's address; the backend's own log shows them.
  const port = Number(new URL(baseUrl).port);
  const network = receipt.network as Array<{ event: string; host?: string; port?: number; purpose?: string }>;
  expect(network.filter(row => row.event === 'socket.getaddrinfo' && row.host !== '127.0.0.1')).toEqual([]);
  expect(network.filter(row => row.event === 'socket.connect' && row.purpose !== 'asyncio_wakeup' && row.port !== port)).toEqual([]);
  expect(receipt.observations.filter((row: { event: string }) => row.event === 'local_generation_attempt')).toEqual([]);
  return receipt;
}

/** One disposable profile and one backend that a case may stop and restart. */
async function withConsole(run: (tools: {
  launch: (label: string, scenario: Record<string, unknown>) => Promise<any>;
  signal: (name: string) => void; stop: () => Promise<void>; start: () => Promise<void>; sandbox: string;
}) => Promise<void>, before?: express.RequestHandler) {
  const sandbox = mkdtempSync(path.join(tmpdir(), 'arcanos core client '));
  const app = backend(before);
  let server = app.listen(0, '127.0.0.1');
  await new Promise<void>(resolve => server.once('listening', resolve));
  const { port } = server.address() as AddressInfo;
  const stop = () => new Promise<void>(resolve => { server.closeAllConnections(); server.close(() => resolve()); });
  try {
    await run({
      sandbox,
      launch: (label, scenario) => runConsole(`http://127.0.0.1:${port}`, sandbox, label, scenario),
      signal: name => writeFileSync(path.join(sandbox, name), name),
      stop,
      start: () => new Promise<void>(resolve => { server = app.listen(port, '127.0.0.1', () => resolve()); }),
    });
  } finally {
    await stop();
    rmSync(sandbox, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
}

const events = (receipt: any, event: string) => receipt.audits.filter((row: { event: string; command?: string }) =>
  row.event === event && ['ask', 'conversation_recovery'].includes(row.command ?? ''));
const saved = (receipt: any) => receipt.history.map((turn: { user: string; ai: string }) => [turn.user, turn.ai]);
/** The text the backend itself approved, taken from its own HTTP reply. */
const approved = (row: ObservedRequest) => {
  let value: any = row.sent?.result;
  while (value && typeof value === 'object') value = value.result;
  return value as string;
};

(process.platform === 'win32' ? describe : describe.skip)('Core client in the installed Windows console', () => {
  it('C01 C02 C03 C05 C06 C07 C16 C17: a keyless console talks to Core and keeps its context across a restart', async () => {
    const scenario = createSessionContextScenario();
    const answers: Record<string, (seen: string) => string> = {
      'Why is my display flickering?': () => 'A loose cable is the usual reason.',
      'Where is my notebook file located?': () => 'Notebook files often sit in the Documents folder.',
      [scenario.firstPrompt]: () => 'That is a pleasant colour.',
      [scenario.secondPrompt]: seen => (seen.includes(scenario.marker) ? `Earlier you chose ${scenario.marker}.` : 'No earlier choice is available.'),
      'And before that?': seen => (seen.includes('display flickering') ? 'Before that you asked about a display.' : 'I cannot see earlier questions.'),
    };
    respond = request => {
      const seen = JSON.stringify(request.input);
      const latest = Object.keys(answers).reduce((last, question) => (seen.lastIndexOf(question) > seen.lastIndexOf(last) ? question : last));
      return reply(request, answers[latest](seen));
    };
    await withConsole(async ({ launch }) => {
      const first = await launch('first', { steps: [
        { input: 'Why is my display flickering?' },
        { input: 'Where is my notebook file located?', waitForText: 'A loose cable is the usual reason.' },
        { input: scenario.firstPrompt, waitForText: 'Notebook files often sit in the Documents folder.' },
        { input: scenario.secondPrompt, waitForText: 'That is a pleasant colour.' },
        { input: '/exit', waitForText: `Earlier you chose ${scenario.marker}.` },
      ] });
      const second = await launch('second', { steps: [
        { input: 'And before that?' }, { input: '/exit', waitForText: 'Before that you asked about a display.' },
      ] });
      const questions = Object.keys(answers);
      expect(saved(second).map(([user]: [string]) => user)).toEqual(questions);
      expect(conversations().map(row => [row.path, row.status, row.body?.prompt]))
        .toEqual(questions.map(question => ['/gpt/arcanos-core', 200, question]));
      expect(conversations().every(row => row.sent?._route.module === 'ARCANOS:CORE')).toBe(true);
      expect(new Set(conversations().map(row => row.body?.sessionId)).size).toBe(1);
      expect(events(first, 'execute_success')).toHaveLength(4);
      expect(first.rendered_terminal).not.toMatch(/API key|falling back|ARCANOS Statistics/u);
      expect(JSON.stringify(conversations().map(row => row.body))).not.toContain('repoIndex');
    });
  }, 120_000);

  it('C08 C09: long Markdown, Unicode and code reach the screen and history exactly as the backend approved them', async () => {
    const report = Array.from({ length: 24 }, (_, index) => [
      `## Section ${index}: überprüft ✅ 雪`, '', `Point ${index} is **likely**, but not certain [${index}](https://example.test/a?b=${index}#c).`, '',
      `- outer ${index}`, `  - inner café ${index}`, '', '| key | value |', '|---|---|', `| ${index} | naïve ${index * 3} |`, '',
      '```python', `def step_${index}():`, `    return "雪 ${index}"`, '```',
    ].join('\n')).join('\n\n');
    respond = request => reply(request, report);
    await withConsole(async ({ launch }) => {
      const receipt = await launch('delivery', { steps: [
        { input: 'What is gravity?' }, { input: '/exit', waitForText: 'def step_23():' },
      ] });
      const text = approved(conversations()[0]);
      expect(text).toBe(report);
      expect(receipt.rendered_terminal).toContain(text);
      expect(saved(receipt)).toEqual([['What is gravity?', text]]);
      // An answer that contains code does not open an approval prompt or ask Core a second question.
      expect(receipt.rendered_terminal).not.toMatch(/PROPOSAL|Apply|approve/iu);
      expect(conversations()).toHaveLength(1);
    });
  }, 90_000);

  it('C10 C11: a restart recovers the original job once, and later launches repeat nothing', async () => {
    process.env.GPT_ROUTE_HARD_TIMEOUT_MS = '60000'; // Lets the provider outlast the first console.
    let release = () => {};
    const gate = new Promise<void>(resolve => { release = resolve; });
    respond = async request => { await gate; return reply(request, 'The answer to the original question.'); };
    try {
      await withConsole(async ({ launch }) => {
        const before = await launch('before', { steps: [
          { input: 'What is gravity?' }, { input: '/exit', waitForText: WAIT_FOR_JOB },
        ] });
        expect(before.rendered_terminal).toContain(`${WAIT_FOR_JOB}${jobIds[0]}`);
        expect(saved(before)).toEqual([]);
        release();
        while (jobs.get(jobIds[0])?.status !== 'completed') await new Promise(resolve => setTimeout(resolve, 20));
        const after = await launch('after', { steps: [{ input: '/exit', waitForText: 'The answer to the original question.' }] });
        expect(after.rendered_terminal).toContain('Answer for: What is gravity?');
        const reads = jobReads().length;
        const later = await launch('later', { steps: [{ input: '/resume' }, { input: '/exit', waitBeforeMs: 1_500 }] });
        expect(later.rendered_terminal).toContain('Pending conversations: none.');
        expect(later.rendered_terminal).not.toContain('The answer to the original question.');
        for (const receipt of [after, later]) {
          expect(saved(receipt)).toEqual([['What is gravity?', 'The answer to the original question.']]);
          expect(receipt.final_state.statistics.total_requests).toBe(1);
          expect(receipt.final_state.statistics.total_tokens).toBe(144);
        }
        expect(events(after, 'execute_success')).toHaveLength(1);
        expect(events(later, 'execute_success')).toHaveLength(0);
        expect(jobReads()).toHaveLength(reads);
        expect(new Set(jobReads().map(row => row.path))).toEqual(new Set([`/jobs/${jobIds[0]}/result`]));
        expect(conversations()).toHaveLength(1);
        expect(provider).toHaveBeenCalledTimes(1);
      });
    } finally {
      release();
      delete process.env.GPT_ROUTE_HARD_TIMEOUT_MS;
    }
  }, 150_000);

  it('C12: an outage is reported as an outage, and the next question works when the backend returns', async () => {
    respond = request => reply(request, JSON.stringify(request.input).includes('tides') ? 'The moon causes tides.' : 'Mass attracts mass.');
    await withConsole(async ({ launch, signal, stop, start }) => {
      const console_ = launch('outage', { steps: [
        { input: 'What is gravity?' },
        { input: 'What is magnetism?', waitForText: 'Mass attracts mass.', waitForFile: 'backend-offline' },
        { input: 'What are tides?', waitForText: 'Backend unavailable:', waitForFile: 'backend-online' },
        { input: '/exit', waitForText: 'The moon causes tides.' },
      ] });
      while (conversations()[0]?.status !== 200) await new Promise(resolve => setTimeout(resolve, 20));
      await stop(); signal('backend-offline');
      await new Promise(resolve => setTimeout(resolve, 6_000));
      await start(); signal('backend-online');
      const receipt = await console_;
      expect(receipt.rendered_terminal).toContain('No other model answered in its place.');
      expect(saved(receipt)).toEqual([['What is gravity?', 'Mass attracts mass.'], ['What are tides?', 'The moon causes tides.']]);
      expect(events(receipt, 'execute_failed').map((row: { reason: string }) => row.reason)).toEqual(['backend_unavailable']);
    });
  }, 90_000);

  it('C13: a rejected credential is reported once, without a prompt, a replay or the credential itself', async () => {
    // The backend's own GPT route does not authenticate this credential, so a gateway in front of it stands in.
    await withConsole(async ({ launch }) => {
      const receipt = await launch('rejected', { steps: [
        { input: 'What is gravity?' }, { input: '/exit', waitForText: 'Authentication rejected:' },
      ] });
      expect(receipt.rendered_terminal).toContain('Check BACKEND_TOKEN in');
      expect(receipt.rendered_terminal).not.toMatch(/OpenAI API key:|falling back/u);
      expect(saved(receipt)).toEqual([]);
      expect(events(receipt, 'execute_failed').map((row: { reason: string }) => row.reason)).toEqual(['authentication_rejected']);
    }, (req, res, next) => (req.path.startsWith('/gpt/') ? res.status(401).json({ error: 'invalid token' }) : next()));
    expect(conversations()).toHaveLength(1);
    expect(provider).not.toHaveBeenCalled();
  }, 90_000);

  it('C14 C15: withheld and incomplete answers are named, and no replacement or draft is shown', async () => {
    const long = distinctParagraphs(700);
    respond = stallReasoning(async request => {
      const seen = JSON.stringify(request.input);
      const latest = ['What is gravity?', 'What is magnetism?', COMPLEX_QUESTION, 'What is inertia?', 'What is light?']
        .reduce((last, question) => (seen.lastIndexOf(question) > seen.lastIndexOf(last) ? question : last));
      if (latest === 'What is gravity?') return reply(request, PRIVATE_DRAFT);
      if (latest === 'What is magnetism?') return cutShort(request);
      if (latest === 'What is light?') { await new Promise(resolve => setTimeout(resolve, 1_200)); return cutShort(request); }
      return reply(request, latest === COMPLEX_QUESTION ? 'The second strategy, in short.' : long);
    });
    await withConsole(async ({ launch }) => {
      const receipt = await launch('undelivered', { steps: [
        { input: 'What is gravity?' },
        { input: 'What is magnetism?', waitForText: 'Response withheld:' },
        { input: COMPLEX_QUESTION, waitForText: 'The answer was cut off before it was complete' },
        { input: 'What is inertia?', waitForText: 'shortened or reduced' },
        { input: 'What is light?', waitForText: 'its size limit cut the reply' },
        { input: '/exit', waitForText: 'No answer for: What is light?' },
      ] });
      const screen: string = receipt.rendered_terminal;
      expect(screen).not.toMatch(/private working notes|Only the first half of an|Paragraph 0 covers/u);
      expect(saved(receipt)).toEqual([[COMPLEX_QUESTION, 'The second strategy, in short.']]);
      expect(events(receipt, 'execute_failed').map((row: { reason: string }) => row.reason))
        .toEqual(['response_withheld', 'response_incomplete', 'result_unavailable', 'response_incomplete']);
      expect(events(receipt, 'execute_unconfirmed').map((row: { reason: string }) => row.reason)).toContain('response_incomplete');
      expect(events(receipt, 'execute_success')).toEqual([]);
      expect(conversations()).toHaveLength(5);
    });
  }, 90_000);

  it('C14: an answer that this client withholds reaches neither the debug server, a file, a log nor speech', async () => {
    respond = request => reply(request, 'Stack trace: private working notes');
    await withConsole(async ({ launch }) => {
      // The launch helper fails when a sensitive marker appears in any sink, including the debug reply and SQLite.
      const receipt = await launch('disclosure', { speak: true, sensitiveMarkers: ['private working notes'],
        debugRequest: { message: 'What is gravity?' },
        steps: [{ input: 'What is magnetism?' }, { input: '/speak', waitForText: 'Response withheld:' }, { input: '/exit', waitForText: 'Nothing to speak yet.' }],
      });
      expect(receipt.debug_response).toMatchObject({ status: 200, payload: { ok: false, withheld: true, response_text: '' } });
      expect(receipt.rendered_terminal.match(/Response withheld:/gu)).toHaveLength(1);
      expect(receipt.rendered_terminal).not.toContain('No displayable response');
      expect(receipt.speech).toEqual([]);
      expect(provider).toHaveBeenCalledTimes(2);
    });
  }, 90_000);

  it('C11: every turn is exported once, and /clear removes the text but keeps the audit records', async () => {
    respond = request => reply(request, JSON.stringify(request.input).includes('light') ? 'Light is a wave and a particle.' : 'Mass attracts mass.');
    await withConsole(async ({ launch, sandbox }) => {
      const receipt = await launch('clear', { debugRequest: { message: 'What is gravity?' }, steps: [
        { input: 'What is light?' },
        { input: '/audit export ../before.json', waitForText: 'Light is a wave and a particle.' },
        { input: '/clear', waitForText: 'Audit exported to' },
        { input: '/audit export ../after.json', waitForText: 'Conversation history cleared' },
        { input: 'What did I ask?', waitBeforeMs: 500 },
        { input: '/exit', waitBeforeMs: 1_500 },
      ] });
      const [before, after] = ['before', 'after'].map(name => JSON.parse(readFileSync(path.join(sandbox, `${name}.json`), 'utf8')));
      const text = (audit: any) => audit.messages.map((row: unknown[]) => row.slice(1));
      expect(text(before)).toEqual([
        ['user', 'What is gravity?'], ['assistant', 'Mass attracts mass.'], ['user', 'What is light?'], ['assistant', 'Light is a wave and a particle.'],
      ]);
      expect(text(after)).toEqual([['user', ''], ['assistant', ''], ['user', ''], ['assistant', '']]);
      expect(after.policyEvents).toEqual(before.policyEvents);
      expect(after.policyEvents.map((row: unknown[]) => row[2])).toEqual(['conversation.completed', 'conversation.completed']);
      expect(conversations().at(-1)?.body?.messages).toEqual(ask('What did I ask?'));
      expect(saved(receipt)).toEqual([['What did I ask?', 'Mass attracts mass.']]);
    });
  }, 90_000);

  it('answers a typed job route with /resume guidance instead of sending it to Core', async () => {
    const job = randomUUID();
    await withConsole(async ({ launch }) => {
      const receipt = await launch('route', { steps: [
        { input: `GET /jobs/${job}/result` }, { input: `/jobs/${job}/result`, waitForText: `Use /resume ${job}` }, { input: '/exit', waitBeforeMs: 500 },
      ] });
      expect(receipt.rendered_terminal.split(`Use /resume ${job} to read`)).toHaveLength(3);
      expect(observed.filter(row => row.path.startsWith('/gpt/') || row.path.startsWith('/jobs/'))).toEqual([]);
      expect(saved(receipt)).toEqual([]);
    });
  }, 60_000);
});
