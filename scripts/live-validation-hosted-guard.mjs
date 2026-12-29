/**
 * Trusted provider guard (shared infrastructure). The only process that may hold the provider key.
 *
 * It is private: the ingress relays the controller, and only the candidate's launcher learns a credential for
 * `/v1`. The registered profile says what a run may ask for. The ledger says whether it still may. Every limit is
 * committed before a request leaves, and the first violation closes the run for good.
 */
import { createLiveValidationProviderTransport, LIVE_VALIDATION_MODEL_URL_PREFIX, LIVE_VALIDATION_RESPONSES_URL,
  validateLiveValidationProviderRequest } from './live-validation-egress.mjs';
import { LIVE_VALIDATION_INPUT_TOKEN_OVERHEAD } from './live-validation-budget.mjs';
import { validationHash } from './live-validation-bootstrap.mjs';
import { assertHostedAuthorization } from './live-validation-hosted-authorization.mjs';
import { HOSTED_CREDENTIAL_CHECK_TIMEOUT_MS, HostedContractError, requireHosted } from './live-validation-hosted-contract.mjs';
import { createHostedSyntheticReply } from './live-validation-hosted-synthetic.mjs';
import { HOSTED_AUTHORIZATION, hostedCode, matchesHostedBearer, openHostedCommand, openHostedMessage, readHostedJson,
  refuseHosted, replyHosted } from './live-validation-hosted-wire.mjs';

const REQUEST_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/u;
const HASH = /^[a-f0-9]{64}$/u;
/** Provider answers after which every later request would fail in the same way. */
const FATAL_STATUS = [401, 403, 404, 429];

export const isHostedProviderKey = value => typeof value === 'string' && /^sk-[A-Za-z0-9_-]{29,4093}$/u.test(value)
  && !/^sk-(?:test|mock|example|placeholder|change[-_]?me|replace)(?:[-_]|$)/iu.test(value);

/** Provider-reported identity: the approved model, or a dated snapshot of it. */
function matchesModel(expected, actual) {
  if (actual === expected) return true;
  const date = typeof actual === 'string' && actual.startsWith(expected + '-') ? actual.slice(expected.length + 1) : '';
  const time = /^20\d{2}-\d{2}-\d{2}$/u.test(date) ? Date.parse(date + 'T00:00:00Z') : Number.NaN;
  return !Number.isNaN(time) && new Date(time).toISOString().slice(0, 10) === date;
}
const contentText = content => typeof content === 'string' ? content : (content ?? []).map(part => part.text).join('\n');
function systemText(body) {
  const messages = Array.isArray(body.input) ? body.input : [];
  return [body.instructions ?? '', ...messages.filter(item => ['system', 'developer'].includes(item.role)).map(item => contentText(item.content))].join('\n');
}
/** The first reviewed stage that this request matches. */
function classifyHostedStage(profile, body) {
  const format = body.text?.format?.name ?? '';
  return profile.provider.stages.find(stage => stage.model === body.model && (!stage.formatPrefix || format.startsWith(stage.formatPrefix))
    && (!stage.systemIncludes || systemText(body).includes(stage.systemIncludes)));
}
/** The reviewed questions that this request shows to the model, in whichever part of it. */
function questionsIn(profile, body) {
  const text = JSON.stringify(body.input);
  return profile.fixture.units.filter(unit => text.includes(JSON.stringify(unit.prompt).slice(1, -1))).map(unit => unit.id);
}
/** How a finished response ended. The provider calls a refusal completed as well, but it is no answer. */
function outcomeOf({ status, incomplete_details: details, output }) {
  if (status === 'incomplete') return /^[a-z_]{1,40}$/u.test(details?.reason ?? '') ? details.reason : 'incomplete';
  return Array.isArray(output) && output.some(item => Array.isArray(item?.content) && item.content.some(part => part?.type === 'refusal')) ? 'refusal' : 'completed';
}
function operationOf(method, url) {
  if (method === 'POST' && url === '/v1/responses') return ['responses'];
  if (method === 'POST' && url === '/v1/embeddings') return ['embeddings'];
  if (method === 'GET' && url === '/v1/models') return ['modelList'];
  const model = method === 'GET' ? /^\/v1\/models\/([a-z0-9._-]{1,81})$/u.exec(url)?.[1] : undefined;
  return model ? ['modelLookup', model] : [];
}

export function createHostedGuard({ ledger, registry, publicKey, identity, apiKey, allowanceMicroUsd = 0, fetchImplementation = fetch,
  now = Date.now, onClose = () => {} }) {
  const credentialBound = isHostedProviderKey(apiKey);
  let run;

  function close(reason) {
    if (!run || run.closed) return;
    run.closed = true;
    clearTimeout(run.timer);
    for (const call of run.calls) call.abort();
    try { ledger.closeRun(run.authorization.runId, reason); } finally { onClose(reason); }
  }
  /** One metered provider call. The reservation is durable before the request leaves. */
  async function dispatch({ stage, unit, model, inputTokens, outputTokens, earlier, perform, usageOf, timeoutMs = run.profile.provider.requestTimeoutMs }) {
    const { runId } = run.authorization;
    const price = run.profile.provider.models.find(item => item.id === model);
    const cost = (input, output) => Math.ceil(input * price.inputMicroUsdPerToken + output * price.outputMicroUsdPerToken);
    requireHosted(!run.closed, 'LIVE_VALIDATION_RUN_CLOSED'); // It can have closed while the request was still being read.
    const reservation = { stage, unit, model, inputTokens, outputTokens, costMicroUsd: cost(inputTokens, outputTokens), earlier };
    let ordinal;
    try { ordinal = ledger.reserve(runId, reservation); }
    catch (error) {
      // Explain a synthetic stop without recording the prompt or adding a request to the ledger.
      if (run.authorization.rehearsal === 'maximum' && /^LIVE_VALIDATION_HOSTED_(SPEND|REQUEST|TOKEN)_LIMIT$/u.test(hostedCode(error))) {
        run.refusedReservation = reservation;
      }
      throw error;
    }
    const call = new AbortController();
    const active = run;
    active.calls.add(call);
    const timer = setTimeout(() => call.abort(), Math.min(timeoutMs, Math.max(1, active.deadlineMs - now())));
    try {
      const value = await perform(call);
      const { input, output, outcome } = usageOf(value);
      requireHosted([input, output].every(count => Number.isSafeInteger(count) && count >= 0), 'LIVE_VALIDATION_USAGE_INVALID');
      ledger.settle(runId, ordinal, { inputTokens: input, outputTokens: output, costMicroUsd: cost(input, output), outcome });
      return value;
    } catch (error) {
      // After a settled overrun the row is already final. In every other case the full reservation stays.
      ledger.abandon(runId, ordinal, call.signal.aborted ? 'LIVE_VALIDATION_PROVIDER_CANCELLED' : hostedCode(error, 'LIVE_VALIDATION_PROVIDER_FAILED'));
      throw error;
    } finally { clearTimeout(timer); active.calls.delete(call); }
  }
  async function callProvider(request, signal) {
    let status;
    const transport = createLiveValidationProviderTransport({ approvedModels: run.profile.provider.models.map(model => model.id),
      fetchImplementation: async (url, init) => { const reply = await fetchImplementation(url, init); status = reply.status; return reply; } });
    try { return (await transport({ ...request, signal, headers: { authorization: 'Bearer ' + apiKey } })).body; } catch (error) {
      if (FATAL_STATUS.includes(status)) throw new HostedContractError(`LIVE_VALIDATION_PROVIDER_HTTP_${status}`);
      throw error;
    }
  }

  async function admit(envelope) {
    const authorization = openHostedMessage(publicKey, envelope, HOSTED_AUTHORIZATION);
    const profile = assertHostedAuthorization(authorization, { registry, identity, now: now() });
    requireHosted(!run, 'LIVE_VALIDATION_RUN_REPLAY_FORBIDDEN'); // One process admits one run.
    const paid = authorization.mode === 'paid';
    // A rehearsal is only provider-free evidence if this process could not have paid.
    requireHosted(paid ? credentialBound : apiKey === undefined, paid ? 'LIVE_VALIDATION_PROVIDER_KEY_REQUIRED' : 'LIVE_VALIDATION_HOSTED_CREDENTIAL_PRESENT');
    const { runId, planSha256, mode } = authorization;
    const { admittedAtMs, deadlineMs } = ledger.admitRun({ runId, planSha256, mode, authorizationSha256: validationHash(authorization),
      limits: profile.limits, allowanceMicroUsd });
    run = { authorization, profile, deadlineMs, calls: new Set(), unit: undefined, closed: false,
      timer: setTimeout(() => close('DEADLINE'), profile.limits.durationMs) };
    run.timer.unref();
    if (paid) {
      // Free lookups, but they count like every other outbound request. One refusal ends the run before any generation.
      for (const model of profile.provider.credentialChecks) {
        try {
          await dispatch({ stage: 'credential-check', unit: model, model, inputTokens: 0, outputTokens: 0, timeoutMs: HOSTED_CREDENTIAL_CHECK_TIMEOUT_MS,
            perform: call => callProvider({ url: LIVE_VALIDATION_MODEL_URL_PREFIX + encodeURIComponent(model), method: 'GET' }, call.signal),
            usageOf: value => {
              requireHosted(value?.id === model && value.object === 'model', 'LIVE_VALIDATION_MODEL_VALIDATION_FAILED');
              return { input: 0, output: 0, outcome: 'completed' };
            } });
        } catch (error) {
          close('CREDENTIAL_REFUSED');
          throw new HostedContractError(hostedCode(error, 'LIVE_VALIDATION_MODEL_VALIDATION_FAILED'));
        }
      }
    }
    return { admitted: true, runId, admittedAtMs, deadlineMs };
  }

  async function generate(body, response) {
    const { profile, authorization } = run;
    validateLiveValidationProviderRequest({ url: LIVE_VALIDATION_RESPONSES_URL, method: 'POST', body },
      { approvedModels: profile.provider.models.map(model => model.id) });
    const stage = classifyHostedStage(profile, body);
    // Only reviewed settings: another effort, an unknown reasoning field or a silently shortened input is another test.
    requireHosted(stage && Object.keys(body.reasoning ?? {}).join() === 'effort' && stage.reasoningEfforts.includes(body.reasoning.effort)
      && body.temperature === stage.sampling?.temperature && body.top_p === stage.sampling?.topP && [undefined, 'disabled'].includes(body.truncation), 'LIVE_VALIDATION_STAGE_INVALID');
    requireHosted(Number.isSafeInteger(body.max_output_tokens) && body.max_output_tokens >= 1 && body.max_output_tokens <= stage.maxOutputTokens,
      'LIVE_VALIDATION_HOSTED_OUTPUT_LIMIT');
    // Every call belongs to the question that the entrance admitted last. The text cannot decide that: a model's own
    // draft may quote an earlier question. It only has to show that the model is really asked the admitted one.
    const { unit } = run;
    requireHosted(unit, 'LIVE_VALIDATION_HOSTED_UNIT_UNKNOWN');
    const asked = questionsIn(profile, body);
    requireHosted(!stage.bindsUnit || asked.includes(unit), 'LIVE_VALIDATION_HOSTED_UNIT_UNKNOWN');
    // Whatever the provider project's defaults are: nothing is stored or streamed, and the reviewed price applies.
    const { metadata: _metadata, ...rest } = body;
    const outgoing = { ...rest, store: false, stream: false, service_tier: 'default' };
    // A token is never shorter than a byte, so the byte count bounds the input tokens.
    const inputTokens = Buffer.byteLength(JSON.stringify(outgoing), 'utf8') + LIVE_VALIDATION_INPUT_TOKEN_OVERHEAD;
    requireHosted(inputTokens <= profile.limits.maxInputTokensPerRequest, 'LIVE_VALIDATION_INPUT_LIMIT');
    return dispatch({ stage: stage.id, unit, model: body.model, inputTokens, outputTokens: body.max_output_tokens, earlier: asked.filter(id => id !== unit).length,
      perform: call => {
        response.once('close', () => { if (!response.writableEnded) call.abort(); });
        return authorization.mode === 'paid' ? callProvider({ url: LIVE_VALIDATION_RESPONSES_URL, method: 'POST', body: outgoing }, call.signal)
          : createHostedSyntheticReply(profile, { stage, unit, body: outgoing, variant: authorization.rehearsal, signal: call.signal });
      },
      usageOf: value => {
        // A failed or cancelled response is a failed call, whatever usage it names. Its reservation stays.
        requireHosted(['completed', 'incomplete'].includes(value?.status), 'LIVE_VALIDATION_PROVIDER_FAILED');
        requireHosted(value.usage && matchesModel(body.model, value.model), 'LIVE_VALIDATION_PROVIDER_MODEL_MISMATCH');
        return { input: value.usage.input_tokens, output: value.usage.output_tokens, outcome: outcomeOf(value) };
      } });
  }

  async function provider(request, response) {
    const refuse = (code, { trip = true, status = 403 } = {}) => {
      let recorded = true;
      try { if (run) ledger.refuse(run.authorization.runId, code); } catch { recorded = false; }
      if (trip || !recorded) close(code); // A violation that cannot be written down ends the run all the more.
      request.resume();
      response.setHeader('x-should-retry', 'false');
      refuseHosted(response, { code }, status);
    };
    if (!run || run.closed || now() >= run.deadlineMs) { if (run) close('DEADLINE'); return refuse('LIVE_VALIDATION_RUN_CLOSED', { trip: false }); }
    // A candidate that restarted has another credential. Its first call ends the run instead of continuing it.
    if (!matchesHostedBearer(request, run.authorization.credentials.providerSha256)) return refuse('LIVE_VALIDATION_HOSTED_CALLER_UNKNOWN', { status: 401 });
    if ((request.headers['x-stainless-retry-count'] ?? '0') !== '0') return refuse('LIVE_VALIDATION_RETRIES_FORBIDDEN');
    const [operation, model] = operationOf(request.method, request.url);
    if (!operation) return refuse('LIVE_VALIDATION_PROVIDER_URL_FORBIDDEN');
    const { profile } = run;
    // A backend may try an operation that its profile leaves out, and take its own failure path. A suite asks no provider at all.
    if (profile.provider.operations[operation] === 'refuse') return refuse(`LIVE_VALIDATION_HOSTED_${operation.toUpperCase()}_NOT_IN_PROFILE`, { trip: profile.suite !== undefined });
    if (operation === 'modelList') return replyHosted(response, { object: 'list', data: [] });
    if (operation === 'modelLookup') {
      if (!profile.provider.models.some(item => item.id === model)) return refuse('LIVE_VALIDATION_MODEL_UNAPPROVED');
      return replyHosted(response, { id: model, object: 'model', created: 1, owned_by: 'arcanos-hosted-guard' });
    }
    try {
      const body = await readHostedJson(request, profile.limits.maxInputTokensPerRequest);
      const value = await generate(body, response);
      response.setHeader('x-should-retry', 'false');
      if (!response.destroyed) replyHosted(response, value);
    } catch (error) {
      const code = hostedCode(error, 'LIVE_VALIDATION_PROVIDER_FAILED');
      // A failed or cancelled call keeps its reservation, and the next unit may still run. Everything else is a violation.
      const survivable = ['LIVE_VALIDATION_PROVIDER_FAILED', 'LIVE_VALIDATION_PROVIDER_CANCELLED'].includes(code);
      refuse(code, { trip: !survivable, status: survivable ? 502 : 403 });
    }
  }

  async function handler(request, response) {
    const { method, url } = request;
    if (method === 'GET' && url === '/healthz') return replyHosted(response, { ok: true, role: 'guard' });
    if (method === 'GET' && url === '/identity') return replyHosted(response, { ...identity, credentialBound, credentialPresent: apiKey !== undefined,
      allowanceMicroUsd, paidCommitments: ledger.paidCommitments(), interruptedRuns: ledger.interrupted.length, timeMs: now() });
    if (url.startsWith('/v1/')) return provider(request, response);
    requireHosted(method === 'POST', 'LIVE_VALIDATION_ROUTE_DENIED');
    if (url === '/admission') return replyHosted(response, await admit(await readHostedJson(request)));
    if (url === '/submissions') {
      requireHosted(run && matchesHostedBearer(request, run.authorization.credentials.ingressSha256), 'LIVE_VALIDATION_HOSTED_CALLER_UNKNOWN');
      const { runId, requestId, bodySha256, unit } = await readHostedJson(request, 2_048);
      requireHosted(runId === run.authorization.runId && REQUEST_ID.test(requestId ?? '') && HASH.test(bodySha256 ?? '')
        && run.profile.fixture.units.some(item => item.id === unit), 'LIVE_VALIDATION_REQUEST_INVALID');
      try {
        const ordinal = ledger.admitSubmission(runId, { requestId, bodySha256, unit });
        run.unit = unit;
        return replyHosted(response, { ordinal });
      } catch (error) {
        ledger.refuse(runId, hostedCode(error));
        throw error;
      }
    }
    if (url === '/usage' || url === '/close') {
      const { runId } = openHostedCommand(publicKey, await readHostedJson(request), url.slice(1), now());
      if (url === '/close' && run?.authorization.runId === runId) close('CONTROLLER_CLOSED');
      return replyHosted(response, { bootId: identity.bootId, ...ledger.snapshot(runId),
        ...(run?.authorization.runId === runId && run.refusedReservation ? { refusedReservation: run.refusedReservation } : {}) });
    }
    requireHosted(false, 'LIVE_VALIDATION_ROUTE_DENIED');
  }
  return Object.freeze({ handler, close, credentialBound });
}
