/**
 * Spending limit and request guard for the live plan of pull request #1635.
 *
 * Every request is checked against the plan and its full price is reserved
 * before it leaves the process. A reservation is never returned, whether the
 * request succeeds, fails or is abandoned, so the sum of reservations is an
 * upper bound of what a stage can cost. The metered usage is reported beside it.
 */
import { isDeepStrictEqual } from 'node:util';
import { COORDINATED_MODEL_POLICY, LIVE_VALIDATION_INPUT_TOKEN_OVERHEAD } from './live-validation-budget.mjs';
import { matchesLiveValidationCoreProviderModel } from './live-validation-core-policy.mjs';
import { createLiveValidationProviderTransport, LIVE_VALIDATION_MODEL_URL_PREFIX, validateLiveValidationProviderRequest } from './live-validation-egress.mjs';
import { SEMANTIC_LIVE_MODELS, SEMANTIC_LIVE_ROLES } from './live-validation-semantic-evidence-policy.mjs';

/**
 * After this many failed requests in a row the provider is not answering, and more requests would only consume the allowance. The
 * circuit breaker of the backend opens at the same number. A stage has fewer requests than this under way at once, so that one short
 * network drop cannot end it.
 */
export const MAX_CONSECUTIVE_FAILURES = 5;
const REQUEST_LIMIT_BYTES = 4_000_000;

export class SemanticLiveError extends Error {
  constructor(code) { super(code); this.name = 'SemanticLiveError'; this.code = code; }
}
const requireLive = (condition, code) => { if (!condition) throw new SemanticLiveError(code); };
const integer = (value, minimum = 0) => Number.isSafeInteger(value) && value >= minimum;
const safeCode = (error, fallback) => /^LIVE_VALIDATION_[A-Z_]+$/u.test(error?.code ?? '') ? error.code : fallback;

function price(modelId, inputTokens, outputTokens) {
  const model = SEMANTIC_LIVE_MODELS.find(item => item.id === modelId);
  requireLive(model, 'LIVE_VALIDATION_MODEL_UNAPPROVED');
  return Math.ceil(inputTokens * model.inputMicroUsdPerToken + outputTokens * model.outputMicroUsdPerToken);
}

/** The allowance of one stage and, inside it, of each case. */
export function createSemanticLiveBudget({ stage, deadline, now = Date.now }) {
  requireLive(integer(deadline, now() + 1) && deadline <= now() + stage.durationMs, 'LIVE_VALIDATION_BUDGET_EXPIRED');
  const usage = { requests: 0, metadataRequests: 0, failedRequests: 0, reservedSpendMicroUsd: 0, meteredSpendMicroUsd: 0, unmeteredReservedMicroUsd: 0,
    inputTokens: 0, outputTokens: 0 };
  const cases = new Map();
  const pending = new Map();
  let sequence = 0;
  let closedBy;
  const close = code => { closedBy ??= code; };
  const stop = code => { close(code); throw new SemanticLiveError(code); };
  return Object.freeze({
    openCase(id) {
      requireLive(!closedBy, closedBy);
      requireLive(typeof id === 'string' && !cases.has(id), 'LIVE_VALIDATION_WORKFLOW_REPLAY');
      if (cases.size >= stage.cases) stop('LIVE_VALIDATION_WORKFLOW_LIMIT');
      cases.set(id, { requests: 0, reservedSpendMicroUsd: 0 });
    },
    reserve(caseId, { model, inputTokens, outputTokens, metadata = false }) {
      requireLive(!closedBy, closedBy);
      if (now() >= deadline) stop('LIVE_VALIDATION_BUDGET_EXPIRED');
      const own = cases.get(caseId);
      requireLive(own, 'LIVE_VALIDATION_WORKFLOW_REQUIRED');
      requireLive(metadata ? inputTokens === 0 && outputTokens === 0 : integer(inputTokens, 1) && integer(outputTokens, 1),
        'LIVE_VALIDATION_BUDGET_RESERVATION_INVALID');
      const amount = price(model, inputTokens, outputTokens);
      // A case that outgrows its share ends alone. A stage that outgrows its allowance ends the run.
      requireLive(own.requests < stage.caseRequests && own.reservedSpendMicroUsd + amount <= stage.caseSpendMicroUsd,
        'LIVE_VALIDATION_CASE_BUDGET_EXHAUSTED');
      if (usage.requests >= stage.maxRequests || usage.reservedSpendMicroUsd + amount > stage.maxSpendMicroUsd) stop('LIVE_VALIDATION_BUDGET_EXHAUSTED');
      own.requests++; own.reservedSpendMicroUsd += amount;
      usage.requests++; usage.metadataRequests += Number(metadata); usage.reservedSpendMicroUsd += amount;
      pending.set(++sequence, { model, inputTokens, outputTokens, amount });
      return sequence;
    },
    /** Record what the provider metered. Usage that cannot be right is refused, and the request stays open with its whole reservation. */
    settle(id, { inputTokens, outputTokens, totalTokens }) {
      const reserved = pending.get(id);
      // Only a model lookup reads no input.
      requireLive(reserved && integer(inputTokens, reserved.inputTokens ? 1 : 0) && integer(outputTokens) && totalTokens === inputTokens + outputTokens
        && inputTokens <= reserved.inputTokens && outputTokens <= reserved.outputTokens, 'LIVE_VALIDATION_USAGE_INVALID');
      pending.delete(id);
      const cost = price(reserved.model, inputTokens, outputTokens);
      usage.meteredSpendMicroUsd += cost; usage.inputTokens += inputTokens; usage.outputTokens += outputTokens;
      return cost;
    },
    /** A request without metered usage may have cost its whole reservation. */
    abandon(id) {
      const reserved = pending.get(id);
      if (!reserved) return;
      pending.delete(id);
      usage.failedRequests++; usage.unmeteredReservedMicroUsd += reserved.amount;
    },
    close, get closedBy() { return closedBy; },
    snapshot: () => ({ ...usage, cases: cases.size, pendingRequests: pending.size,
      // What the stage can have cost at most: metered requests at their usage, all others at their reservation.
      spendUpperBoundMicroUsd: usage.meteredSpendMicroUsd + usage.unmeteredReservedMicroUsd
        + [...pending.values()].reduce((sum, item) => sum + item.amount, 0) })
  });
}

/** The prose writer may only be offered the closed block schema with the backend's own source names. */
function isBoundProseFormat(format) {
  const ids = format.schema?.properties?.blocks?.items?.properties?.sourceIds?.items?.enum;
  return Array.isArray(ids) && ids.length > 0 && new Set(ids).size === ids.length && ids.every(id => /^source_[a-f0-9]{24}$/u.test(id))
    && isDeepStrictEqual(format.schema, { type: 'object', additionalProperties: false, required: ['blocks'], properties: { blocks: { type: 'array', items: {
      type: 'object', additionalProperties: false, required: ['text', 'sourceIds'], properties: {
        text: { type: 'string' }, sourceIds: { type: 'array', items: { type: 'string', enum: ids } } } } } } });
}

/** The role of a request by what it is, never by what the application says it is. */
export function semanticLiveRole(body) {
  const format = body.text?.format;
  const name = !format || format.type === 'text' ? null : format.type === 'json_schema' && format.strict === true ? format.name : undefined;
  const role = Object.keys(SEMANTIC_LIVE_ROLES).find(key => SEMANTIC_LIVE_ROLES[key].model === body.model && SEMANTIC_LIVE_ROLES[key].formats.includes(name));
  requireLive(role && (name !== 'gaming_prose_citations_v1' || isBoundProseFormat(format)), 'LIVE_VALIDATION_REQUEST_FORBIDDEN');
  return role;
}

function replyText(body) {
  if (!Array.isArray(body.output)) return undefined;
  const text = body.output.filter(item => item?.type === 'message').flatMap(item => Array.isArray(item.content) ? item.content : [])
    .filter(part => part?.type === 'output_text' && typeof part.text === 'string').map(part => part.text).join('');
  return text || undefined;
}

/**
 * One guarded client transport per case. `behavior` is the reviewed profile that
 * the final writer, and only it, must carry. `onUsage` is called when a request
 * was reserved, before it leaves, and again when it has ended. A stop by `signal`
 * ends the requests under way, and nothing more is sent.
 */
export function createSemanticLiveProvider({ stage, apiKey, behavior, assertModelIdentity, deadline, fetchImplementation = globalThis.fetch,
  now = Date.now, signal, onUsage = () => undefined }) {
  requireLive(/^sk-[A-Za-z0-9_-]{29,4093}$/u.test(apiKey ?? ''), 'LIVE_VALIDATION_CREDENTIAL_INVALID');
  requireLive(typeof behavior?.id === 'string' && typeof behavior.instructions === 'string' && typeof assertModelIdentity === 'function',
    'LIVE_VALIDATION_REQUEST_FORBIDDEN');
  const budget = createSemanticLiveBudget({ stage, deadline, now });
  const stopped = new AbortController();
  let credential = apiKey;
  let failures = 0;
  const close = code => { budget.close(code); credential = undefined; stopped.abort(); };
  const cancel = () => close('LIVE_VALIDATION_CANCELLED');
  signal?.addEventListener('abort', cancel, { once: true });
  if (signal?.aborted) cancel();

  function readRequest(input, init) {
    const url = input instanceof Request ? input.url : String(input);
    const method = init?.method ?? (input instanceof Request ? input.method : 'GET');
    const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined));
    requireLive((headers.get('x-stainless-retry-count') ?? '0') === '0', 'LIVE_VALIDATION_RETRIES_FORBIDDEN');
    if (method === 'GET') {
      const model = SEMANTIC_LIVE_MODELS.find(item => url === LIVE_VALIDATION_MODEL_URL_PREFIX + encodeURIComponent(item.id))?.id;
      requireLive(model && init?.body === undefined, 'LIVE_VALIDATION_PROVIDER_URL_FORBIDDEN');
      return { url, method, model, signal: init?.signal };
    }
    requireLive(typeof init?.body === 'string' && init.body.length <= REQUEST_LIMIT_BYTES, 'LIVE_VALIDATION_PROVIDER_PAYLOAD_FORBIDDEN');
    let body;
    try { body = JSON.parse(init.body); } catch { throw new SemanticLiveError('LIVE_VALIDATION_PROVIDER_PAYLOAD_FORBIDDEN'); }
    validateLiveValidationProviderRequest({ url, method, body }, { approvedModels: SEMANTIC_LIVE_MODELS });
    return { url, method, model: body.model, body, signal: init.signal };
  }

  /** A request must match its role in every bounded property. */
  function checkRole(role, body) {
    const expected = SEMANTIC_LIVE_ROLES[role];
    const profiled = body.metadata?.arcanos_behavioral_profile;
    const carries = typeof body.instructions === 'string'
      && (body.instructions === behavior.instructions || body.instructions.startsWith(behavior.instructions + '\n\n'));
    requireLive(body.reasoning?.effort === expected.effort && integer(body.max_output_tokens, 1) && body.max_output_tokens <= expected.outputTokens
      && (body.service_tier === undefined || body.service_tier === 'default') && (body.truncation === undefined || body.truncation === 'disabled')
      && (role === 'final' ? profiled === behavior.id && carries : profiled === undefined && !carries), 'LIVE_VALIDATION_REQUEST_FORBIDDEN');
    const bytes = Buffer.byteLength(JSON.stringify(body), 'utf8');
    requireLive(bytes <= expected.bytes, 'LIVE_VALIDATION_REQUEST_TOO_LARGE');
    // Profile metadata is local. It is checked here and not sent.
    const { metadata: _metadata, ...sent } = body;
    return { bytes, sent: { ...sent, store: false, stream: false, service_tier: 'default' } };
  }

  return Object.freeze({
    /** Everything one case may request, in the order the plan gives. */
    open(caseId) {
      budget.openCase(caseId);
      const requests = [];
      const replies = {};
      let position = -1;
      let ended = false;
      async function guardedFetch(input, init) {
        let reservation; let record; let status;
        try {
          requireLive(!budget.closedBy, budget.closedBy);
          requireLive(!ended, 'LIVE_VALIDATION_WORKFLOW_REQUIRED');
          const request = readRequest(input, init);
          const metadata = request.method === 'GET';
          const role = metadata ? 'metadata' : semanticLiveRole(request.body);
          const earlier = requests.filter(item => item.role === role).length;
          record = { role, model: request.model, outcome: 'refused' };
          requests.push(record);
          const group = stage.roles.findIndex(roles => roles.includes(role));
          requireLive(earlier < (metadata ? stage.metadata : 1) && (metadata || group >= Math.max(position, 0)), 'LIVE_VALIDATION_REQUEST_FORBIDDEN');
          if (!metadata) position = group;
          const shaped = metadata ? { bytes: 0 } : checkRole(role, request.body);
          Object.assign(record, { bytes: shaped.bytes, ...(role === 'final' ? { format: request.body.text?.format?.name ?? 'text' } : {}) });
          reservation = budget.reserve(caseId, { model: request.model, metadata,
            inputTokens: metadata ? 0 : shaped.bytes + LIVE_VALIDATION_INPUT_TOKEN_OVERHEAD, outputTokens: metadata ? 0 : request.body.max_output_tokens });
          onUsage();
          const started = now();
          try {
            const transport = createLiveValidationProviderTransport({ approvedModels: SEMANTIC_LIVE_MODELS,
              fetchImplementation: async (...args) => { const response = await fetchImplementation(...args); status = response?.status; return response; } });
            const signals = [stopped.signal, AbortSignal.timeout(Math.max(1, deadline - now())), ...(request.signal ? [request.signal] : [])];
            const { body } = await transport({ url: request.url, method: request.method, body: shaped.sent,
              headers: { authorization: 'Bearer ' + credential }, signal: AbortSignal.any(signals) });
            if (metadata) {
              requireLive(body?.id === request.model && body.object === 'model', 'LIVE_VALIDATION_MODEL_VALIDATION_FAILED');
              budget.settle(reservation, { inputTokens: 0, outputTokens: 0, totalTokens: 0 });
            } else {
              let actual;
              try { actual = assertModelIdentity(body, request.model); } catch { /* refused below */ }
              // Only usage of the requested model is counted at its price.
              requireLive(typeof actual === 'string' && matchesLiveValidationCoreProviderModel(request.model, actual, COORDINATED_MODEL_POLICY),
                'LIVE_VALIDATION_PROVIDER_MODEL_MISMATCH');
              const { input_tokens: inputTokens, output_tokens: outputTokens, total_tokens: totalTokens } = body.usage ?? {};
              record.costMicroUsd = budget.settle(reservation, { inputTokens, outputTokens, totalTokens });
              Object.assign(record, { inputTokens, outputTokens });
              record.providerStatus = body.status === 'completed' ? 'completed' : 'incomplete';
              replies[role] = replyText(body);
            }
            record.outcome = 'completed';
            failures = 0;
            return Response.json(metadata ? { id: request.model, object: 'model' } : body);
          } finally {
            record.elapsedMs = Math.max(0, now() - started);
          }
        } catch (error) {
          const code = safeCode(error, 'LIVE_VALIDATION_PROVIDER_FAILED');
          if (reservation !== undefined) budget.abandon(reservation);
          if (record) Object.assign(record, { outcome: reservation === undefined ? 'refused' : 'failed', code,
            ...(status && status !== 200 ? { httpStatus: status } : {}) });
          // One page can be too large for its case, which then ends. Anything else the plan did not foresee stops the run, as do a
          // refused credential, an unexpected model, wrong accounting and a provider that no longer answers.
          const ownCase = ended || ['LIVE_VALIDATION_REQUEST_TOO_LARGE', 'LIVE_VALIDATION_CASE_BUDGET_EXHAUSTED'].includes(code);
          const providerFailure = reservation !== undefined
            && !['LIVE_VALIDATION_PROVIDER_MODEL_MISMATCH', 'LIVE_VALIDATION_USAGE_INVALID', 'LIVE_VALIDATION_MODEL_VALIDATION_FAILED'].includes(code)
            && ![401, 403].includes(status);
          if (ownCase) ended = true;
          else if (!providerFailure) close(code);
          else if (++failures >= MAX_CONSECUTIVE_FAILURES) close('LIVE_VALIDATION_PROVIDER_UNSTABLE');
          throw new SemanticLiveError(code);
        } finally { onUsage(); }
      }
      return Object.freeze({ fetch: guardedFetch, requests, replies, end() { ended = true; } });
    },
    snapshot: budget.snapshot, close, get closedBy() { return budget.closedBy; }
  });
}
