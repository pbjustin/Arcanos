import { createHash, createHmac, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { createServer } from 'node:http';
import daemonDeliveryContract from '../src/liveValidationDaemonDeliveryContract.json' with { type: 'json' };
import { LIVE_VALIDATION_DAEMON_RESILIENCE_CASE } from './live-validation-core-policy.mjs';
import { readValidationJson, validationHash, validationJson } from './live-validation-bootstrap.mjs';

const CHAT = '/gpt/arcanos-daemon';
const RESULT = /^\/jobs\/([\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12})\/result$/u;
const INSTANCE_ID = /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/u;
const COMMANDS = /^\/api\/daemon\/commands\?instance_id=([\da-f-]{36})$/u;
const SYSTEM_STATE = /^\/system-state(?:\?sessionId=([\da-f-]{36}))?$/u;
const BODY_LIMIT = 32_768;
const CASE_DEADLINE_MS = 300_000;
const SHUTDOWN_DRAIN_MS = 2_000;
const RELAY_DEADLINE_MS = 600_000;
const ROUTE = Object.freeze({ gptId: 'arcanos-daemon', module: 'ARCANOS:CORE', action: 'query' });
const CHAT_FIELDS = new Set(['prompt', 'messages', 'stream', 'temperature', 'metadata', 'sessionId']);
const JOB_HEADER = 'x-arcanos-job-read-token';
const DAEMON_HEADER = 'x-arcanos-daemon-token';

const sha256 = value => createHash('sha256').update(value).digest();
const nowIso = () => new Date().toISOString();
const reply = (response, status, code) => validationJson(response, { error: { code } }, status);

function matchesHeader(request, name, expectedDigest) {
  const count = request.rawHeaders.filter((value, index) => index % 2 === 0 && value.toLowerCase() === name).length;
  const value = request.headers[name];
  return count === 1 && typeof value === 'string' && timingSafeEqual(sha256(value), expectedDigest);
}

function localWritingToken() {
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  const claims = Buffer.from(JSON.stringify({
    sub: 'live-validation-daemon-relay',
    exp: Math.ceil((Date.now() + RELAY_DEADLINE_MS) / 1000),
  })).toString('base64url');
  const unsigned = header + '.' + claims;
  const signature = createHmac('sha256', randomBytes(32)).update(unsigned).digest('base64url');
  return unsigned + '.' + signature;
}

function freeze(value) {
  if (value && typeof value === 'object') {
    for (const child of Object.values(value)) freeze(child);
    Object.freeze(value);
  }
  return value;
}

function boundedProfiles(profiles) {
  if (!Array.isArray(profiles) || (profiles.length !== 2
    && !(profiles.length === 1 && profiles[0]?.id === LIVE_VALIDATION_DAEMON_RESILIENCE_CASE))) {
    throw new Error('LIVE_VALIDATION_DAEMON_PROFILES_INVALID');
  }
  validationHash(profiles);
  const entries = structuredClone(profiles);
  if (entries.some(entry => typeof entry?.id !== 'string' || !entry.id
    || typeof entry?.input?.prompt !== 'string' || !entry.input.prompt.trim()
    || entry.input.prompt.trim() !== entry.input.prompt || Buffer.byteLength(entry.input.prompt) > 1_536)
    || (entries.length === 2 && (entries[0].id === entries[1].id || entries[0].input.prompt === entries[1].input.prompt))) {
    throw new Error('LIVE_VALIDATION_DAEMON_PROFILES_INVALID');
  }
  return freeze(entries);
}

function matchConversation(body, prompts, second, directAnswer) {
  if (!body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).some(key => !CHAT_FIELDS.has(key))
    || body.prompt !== prompts[Number(second)] || body.stream !== false || !Array.isArray(body.messages)) return false;
  const messages = body.messages[0]?.role === 'system' ? body.messages.slice(1) : body.messages;
  const expected = second
    ? [['user', prompts[0]], ['assistant', directAnswer], ['user', prompts[1]]]
    : [['user', prompts[0]]];
  return messages.length === expected.length && expected.every(([role, text], index) => {
    const message = messages[index];
    return message?.role === role && typeof message.content === 'string'
      && timingSafeEqual(sha256(message.content.trim()), sha256(text));
  });
}

function registry() {
  return { version: 1, updatedAt: nowIso(),
    endpoints: [{ method: 'POST', path: CHAT, description: 'Validation conversation' }],
    modules: [],
    daemonTools: [{ name: 'validation-status', description: 'Read fixture status', sensitive: false }],
    core: [{ id: 'validation', description: 'Bounded validation conversation' }],
  };
}

function systemState(hasRegistry, lastHeartbeatAt) {
  return { mode: 'system_state', intent: { intentId: null }, routing: { preferred: 'backend' },
    backend: { connected: true, registryAvailable: hasRegistry, lastHeartbeatAt },
    stateFreshness: { intent: 'unknown', backend: 'fresh' }, generatedAt: nowIso() };
}

/**
 * Run the real CLI against a local, finite HTTP relay. The only upstream input
 * is the controller-owned immutable profile entry. CLI text and auth never
 * cross that boundary, and polling an accepted job never starts execution.
 */
export async function startLiveValidationDaemonRelay({ profiles, executeCase }) {
  const entries = boundedProfiles(profiles);
  if (typeof executeCase !== 'function') throw new Error('LIVE_VALIDATION_DAEMON_EXECUTOR_INVALID');
  const restartOnly = entries.length === 1;
  const prompts = Object.freeze(entries.map(entry => entry.input.prompt));
  const writingToken = localWritingToken();
  const daemonToken = randomBytes(32).toString('base64url');
  const controlPlaneToken = randomBytes(32).toString('base64url');
  const capability = 'v1.' + randomBytes(32).toString('base64url');
  const writingDigest = sha256('Bearer ' + writingToken);
  const daemonDigest = sha256(daemonToken);
  const controlDigest = sha256('Bearer ' + controlPlaneToken);
  const capabilityDigest = sha256(capability);
  const jobId = randomUUID();
  const poll = `/jobs/${jobId}/result`;
  const stream = `/jobs/${jobId}/stream`;
  const secrets = [writingToken, daemonToken, controlPlaneToken, capability];
  const counts = { directRequests: 0, asyncRequests: 0, resultReads: 0, pendingReads: 0, completedReads: 0,
    failedReads: 0, registryReads: 0, systemStateReads: 0, heartbeatRequests: 0, commandPolls: 0,
    rejectedRequests: 0, continuityVerified: false };
  let duplicateGenerationAttempts = 0;
  let directAnswer; let conversationSessionId; let asyncResult; let closed = false; let closePromise; let lastHeartbeatAt = null;
  let daemonInstanceId;
  let cancelActiveCase;
  let activeSettlement;

  function reject(response, status, code) {
    counts.rejectedRequests++;
    return reply(response, status, code);
  }

  async function runCase(entry) {
    let timer;
    const controller = new AbortController();
    try {
      const deadline = new Promise((_, reject) => {
        cancelActiveCase = () => {
          controller.abort();
          reject(new Error('LIVE_VALIDATION_DAEMON_CASE_CLOSED'));
        };
        timer = setTimeout(cancelActiveCase, CASE_DEADLINE_MS);
        timer.unref();
      });
      const execution = Promise.resolve().then(() => {
        controller.signal.throwIfAborted();
        return executeCase(entry, controller.signal);
      });
      activeSettlement = execution.then(() => undefined, () => undefined);
      const result = await Promise.race([execution, deadline]);
      if (restartOnly && (Object.keys(result ?? {}).sort().join(',') !== 'answer,costMicroUsd,model,tokens'
        || !Number.isSafeInteger(result.tokens) || result.tokens <= 0 || result.tokens > 18_096
        || !Number.isSafeInteger(result.costMicroUsd) || result.costMicroUsd <= 0 || result.costMicroUsd > 2_000_000
        || typeof result.model !== 'string' || !/^gpt-6\.1-sol(?:-20\d{2}-\d{2}-\d{2})?$/u.test(result.model))) {
        throw new Error('LIVE_VALIDATION_DAEMON_USAGE_INVALID');
      }
      const answer = restartOnly ? result.answer : result;
      if (typeof answer !== 'string' || !answer.trim()
        || Buffer.byteLength(answer, 'utf8') > daemonDeliveryContract.maxAnswerUtf8Bytes
        || secrets.some(secret => answer.includes(secret))) throw new Error('LIVE_VALIDATION_DAEMON_ANSWER_INVALID');
      return restartOnly ? result : answer.trim();
    } finally {
      clearTimeout(timer);
      cancelActiveCase = undefined;
    }
  }

  function dispatchAnswer(answer) {
    return restartOnly
      ? { ok: true, result: answer.answer, tokens: answer.tokens, cost: answer.costMicroUsd / 1_000_000,
        model: answer.model, _route: ROUTE, presentation: 'public-answer-v1' }
      : { ok: true, result: answer, _route: ROUTE };
  }

  async function handle(request, response) {
    const { method, url } = request;
    const writeAuth = () => matchesHeader(request, 'authorization', writingDigest);
    const daemonAuth = () => matchesHeader(request, DAEMON_HEADER, daemonDigest);
    if (method === 'POST' && url === CHAT) {
      if (!writeAuth()) return reject(response, 401, 'LIVE_VALIDATION_DAEMON_AUTH_REQUIRED');
      const body = await readValidationJson(request, BODY_LIMIT);
      if (closed || counts.asyncRequests > 0 || counts.directRequests > 0 && !directAnswer) {
        if (restartOnly && counts.asyncRequests > 0) duplicateGenerationAttempts++;
        return reject(response, 409, 'LIVE_VALIDATION_DAEMON_CASE_UNAVAILABLE');
      }
      const second = counts.directRequests > 0;
      if (!matchConversation(body, prompts, second, directAnswer) || typeof body.sessionId !== 'string'
        || !INSTANCE_ID.test(body.sessionId) || (second && body.sessionId !== conversationSessionId)) {
        return reject(response, 400, 'LIVE_VALIDATION_DAEMON_CASE_MISMATCH');
      }
      if (!second && !restartOnly) {
        counts.directRequests++;
        conversationSessionId = body.sessionId;
        try {
          directAnswer = await runCase(entries[0]);
          return validationJson(response, dispatchAnswer(directAnswer));
        } catch {
          return reply(response, 502, 'LIVE_VALIDATION_DAEMON_CASE_FAILED');
        }
      }
      counts.asyncRequests++;
      counts.continuityVerified = second;
      validationJson(response, { ok: true, action: 'query', jobId, status: 'queued',
        jobStatus: 'pending', lifecycleStatus: 'queued', poll, stream,
        jobReadToken: capability, jobReadTokenHeader: JOB_HEADER, _route: ROUTE }, 202);
      void runCase(entries[Number(second)]).then(answer => {
        if (!closed) asyncResult = { status: 'completed', result: dispatchAnswer(answer), error: null };
      }, () => {
        if (!closed) asyncResult = { status: 'failed', result: null, error: { code: 'JOB_FAILED' } };
      });
      return;
    }
    const lookup = method === 'GET' && RESULT.exec(url);
    if (lookup) {
      if (!counts.asyncRequests || url !== poll || !writeAuth() || !matchesHeader(request, JOB_HEADER, capabilityDigest)) {
        counts.rejectedRequests++;
        return validationJson(response, { jobId: lookup[1], status: 'not_found', result: null });
      }
      counts.resultReads++;
      // Let the restart fixture persist and interrupt the original client
      // before either an already-completed answer or a failure can be delivered.
      const pending = !asyncResult
        || (counts.resultReads === 1 && (restartOnly || asyncResult.status === 'completed'));
      const value = pending ? { status: 'pending', result: null, error: null } : asyncResult;
      if (value.status === 'completed') counts.completedReads++;
      else if (value.status === 'failed') counts.failedReads++;
      else counts.pendingReads++;
      return validationJson(response, { jobId, ...value, jobStatus: value.status,
        lifecycleStatus: value.status === 'pending' ? 'queued' : value.status, poll, stream });
    }
    const commands = method === 'GET' && COMMANDS.exec(url);
    if (method === 'GET' && url === '/api/daemon/registry' || method === 'POST' && url === '/api/daemon/heartbeat' || commands) {
      if (!daemonAuth()) return reject(response, 401, 'LIVE_VALIDATION_DAEMON_AUTH_REQUIRED');
      if (url === '/api/daemon/registry') {
        counts.registryReads++;
        return validationJson(response, registry());
      }
      if (commands) {
        if (!INSTANCE_ID.test(commands[1]) || (daemonInstanceId && commands[1] !== daemonInstanceId)) {
          return reject(response, 400, 'LIVE_VALIDATION_DAEMON_INSTANCE_INVALID');
        }
        counts.commandPolls++;
        return validationJson(response, { commands: [] });
      }
      const body = await readValidationJson(request, 2_048);
      if (body?.clientId !== 'arcanos-cli' || !INSTANCE_ID.test(body?.instanceId ?? '')
        || (daemonInstanceId && body.instanceId !== daemonInstanceId)) {
        return reject(response, 400, 'LIVE_VALIDATION_DAEMON_INSTANCE_INVALID');
      }
      daemonInstanceId = body.instanceId;
      counts.heartbeatRequests++;
      lastHeartbeatAt = nowIso();
      return validationJson(response, { pong: true, timestamp: lastHeartbeatAt });
    }
    const systemQuery = method === 'GET' && SYSTEM_STATE.exec(url);
    if (systemQuery) {
      if (!matchesHeader(request, 'authorization', controlDigest)) {
        return reject(response, 401, 'LIVE_VALIDATION_DAEMON_AUTH_REQUIRED');
      }
      if (systemQuery[1] && (!INSTANCE_ID.test(systemQuery[1]) || (daemonInstanceId && systemQuery[1] !== daemonInstanceId))) {
        return reject(response, 400, 'LIVE_VALIDATION_DAEMON_INSTANCE_INVALID');
      }
      counts.systemStateReads++;
      return validationJson(response, systemState(counts.registryReads > 0, lastHeartbeatAt));
    }
    return reject(response, 404, 'LIVE_VALIDATION_DAEMON_ROUTE_DENIED');
  }

  const server = createServer({ requestTimeout: 10_000, headersTimeout: 5_000, connectionsCheckingInterval: 1_000 },
    (request, response) => {
      void handle(request, response).catch(() => {
        if (!response.headersSent && !response.destroyed) reject(response, 400, 'LIVE_VALIDATION_DAEMON_REQUEST_INVALID');
      });
    });
  server.maxHeadersCount = 32;
  server.maxConnections = 16;
  server.keepAliveTimeout = 1_000;
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => { server.off('error', reject); resolve(); });
  });

  const expiry = setTimeout(() => { void close(); }, RELAY_DEADLINE_MS);
  expiry.unref();
  async function drain() {
    if (!activeSettlement) return;
    let timer;
    try {
      await Promise.race([activeSettlement, new Promise(resolve => { timer = setTimeout(resolve, SHUTDOWN_DRAIN_MS); })]);
    } finally {
      clearTimeout(timer);
    }
  }
  function close() {
    if (!closePromise) {
      closed = true;
      clearTimeout(expiry);
      const serverClosed = new Promise(resolve => server.close(resolve));
      server.closeAllConnections();
      cancelActiveCase?.();
      closePromise = Promise.all([serverClosed, drain()]).then(() => undefined);
    }
    return closePromise;
  }
  const origin = 'http://127.0.0.1:' + server.address().port;
  const input = Object.freeze({ origin, writingToken, daemonToken, controlPlaneToken, prompts });
  const jobFingerprint = sha256(jobId).toString('hex');
  const recoveryBinding = sha256('arcanos-conversation-recovery-v1\0' + origin + '\0' + writingToken).toString('hex');
  const deliveryFingerprint = sha256(recoveryBinding + '\0' + jobId).toString('hex');
  return { input, snapshot: () => Object.freeze({ ...counts,
    ...(restartOnly ? { jobFingerprint, deliveryFingerprint, duplicateGenerationAttempts } : {}) }), close };
}
