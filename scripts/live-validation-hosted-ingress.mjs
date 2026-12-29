/**
 * Authenticated public entrance of a hosted run (shared infrastructure). The only role with a public address.
 *
 * It holds no provider key and no Railway credential. A client reaches only the backend routes that the reviewed
 * profile names, and only with the credential of the admitted run. Each submission is admitted by the guard's
 * ledger before the backend sees it, so restarting the backend cannot reset the number of submissions.
 */
import { request as httpRequest } from 'node:http';
import { pipeline } from 'node:stream';
import { assertHostedAuthorization } from './live-validation-hosted-authorization.mjs';
import { allowsRemoteClient, hostedAdmissionTimeoutMs, requireHosted } from './live-validation-hosted-contract.mjs';
import { assertHostedInternalOrigin, callHosted, HOSTED_AUTHORIZATION, hostedCode, hostedSecret, matchesHostedBearer, openHostedCommand, openHostedMessage, persistHosted, readHostedJson, refuseHosted, replyHosted, sha256 } from './live-validation-hosted-wire.mjs';

const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const FORWARDED = ['accept', 'content-type', 'x-request-id', 'x-arcanos-job-read-token'];
const REQUEST_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/u;
/** What a backend reply may bring to the client besides its body. The candidate chose the names and the values. */
const REPLY_HEADER = /^(?:content-(?:type|length|language)|retry-after|x-[a-z0-9-]{1,60})$/u;
const replyHeaders = headers => Object.fromEntries(Object.entries(headers).filter(([name, value]) => REPLY_HEADER.test(name) && typeof value === 'string' && /^[ -~]{0,1024}$/u.test(value)));
const REFUSAL_STATUS = { LIVE_VALIDATION_HOSTED_SUBMISSION_LIMIT: 429, LIVE_VALIDATION_HOSTED_SUBMISSION_REPEATED: 409 };
const OBSERVED_BYTES = 1_048_576;
const label = value => typeof value === 'string' && /^[A-Za-z0-9:_-]{1,80}$/u.test(value) ? value : null;
/** Which module the backend says has answered. An accepted job names it only once it has finished. */
const reportedRoute = value => ({ module: label(value?._route?.module), action: label(value?._route?.action) });
const parse = bytes => { try { return JSON.parse(bytes.toString('utf8')); } catch { return undefined; } };

export function createHostedIngress({ registry, publicKey, identity, guardOrigin, candidateOrigin, candidateControlOrigin,
  now = Date.now, onAdmitted = () => {} }) {
  for (const origin of [guardOrigin, candidateOrigin, candidateControlOrigin]) assertHostedInternalOrigin(origin);
  const token = hostedSecret();
  const self = Object.freeze({ ...identity, ingressSha256: sha256(token) });
  let run; let admitting = false;
  const observed = { unauthorized: 0, denied: 0, submissions: [], jobs: new Map() };
  // One lost connection must not end a run that is about to be admitted.
  const read = origin => persistHosted(() => callHosted(origin, '/identity', { method: 'GET', timeoutMs: 5_000 }), { attempts: 3 }).catch(() => null);

  async function admit(envelope) {
    const authorization = openHostedMessage(publicKey, envelope, HOSTED_AUTHORIZATION);
    // First of all: a second use is refused as a replay, however old the authorization is by then.
    requireHosted(!run && !admitting, 'LIVE_VALIDATION_RUN_REPLAY_FORBIDDEN');
    const profile = assertHostedAuthorization(authorization, { registry, identity: self, now: now() });
    admitting = true; // Only the call that took this lock releases it.
    try {
      const { roles, credentials, candidateManifestSha256, candidateSha } = authorization;
      const [guard, candidate] = await Promise.all([read(guardOrigin), read(candidateControlOrigin)]);
      requireHosted(credentials.ingressSha256 === self.ingressSha256 && guard?.bootId === roles.guard.bootId
        && candidate?.bootId === roles.candidate.bootId && candidate.deploymentId === roles.candidate.deploymentId && candidate.ready === true
        && candidate.providerSha256 === credentials.providerSha256 && candidate.candidateSha === candidateSha
        && candidate.manifestSha256 === candidateManifestSha256, 'LIVE_VALIDATION_DEPLOYMENT_MISMATCH');
      await callHosted(candidateControlOrigin, '/admission', { body: envelope });
      const admitted = await callHosted(guardOrigin, '/admission', { body: envelope, timeoutMs: hostedAdmissionTimeoutMs(profile) });
      run = { authorization, profile, closed: false, deadlineMs: admitted.deadlineMs, units: profile.fixture.units,
        // The backend sees one stable caller for the whole run, but not the credential that opens this entrance.
        caller: 'Bearer ' + sha256('arcanos-hosted-caller\0' + authorization.credentials.clientSha256),
        routes: profile.ingress.routes.map(route => ({ ...route, pattern: new RegExp('^' + route.path.replaceAll('{uuid}', UUID) + '$', 'u') })) };
      onAdmitted(admitted.deadlineMs);
      return admitted;
    } finally { admitting = false; }
  }
  const evidence = () => ({ bootId: self.bootId, unauthorized: observed.unauthorized, denied: observed.denied,
    submissions: observed.submissions.map(item => ({ ...item })), jobs: [...observed.jobs].map(([jobSha256, item]) => ({ jobSha256, ...item })) });

  /** Status and body of the backend pass through unchanged. Only identifiers and states are remembered, once. */
  function forward(request, response, body, remember) {
    const { hostname, port } = new URL(candidateOrigin);
    const headers = Object.fromEntries(FORWARDED.filter(name => request.headers[name]).map(name => [name, request.headers[name]]));
    let settled = false; let answered = false;
    const settle = (status, value) => { if (!settled) { settled = true; remember(status, value); } };
    /** The backend broke off or sent something that is no reply. The client learns it at once, as it would without this door. */
    const fail = () => {
      if (settled) return;
      settle(null, {});
      if (response.headersSent) response.destroy(); else refuseHosted(response, { code: 'LIVE_VALIDATION_HOSTED_CANDIDATE_UNREACHABLE' }, 502);
      upstream.destroy();
    };
    const upstream = httpRequest({ hostname, port, method: request.method, path: request.url, agent: false,
      headers: { ...headers, authorization: run.caller, ...(body ? { 'content-length': body.length } : {}) } }, reply => {
      answered = true; // From here on the pipeline below notices a reply that breaks off.
      if (!(reply.statusCode >= 200 && reply.statusCode <= 599)) return fail();
      const chunks = []; let bytes = 0;
      reply.on('data', chunk => { bytes += chunk.length; if (bytes <= OBSERVED_BYTES) chunks.push(chunk); });
      reply.once('end', () => { const value = bytes <= OBSERVED_BYTES ? parse(Buffer.concat(chunks)) : undefined; settle(reply.statusCode, value !== null && typeof value === 'object' ? value : {}); });
      try { response.writeHead(reply.statusCode, replyHeaders(reply.headers)); } catch { return fail(); }
      return pipeline(reply, response, error => { if (error) fail(); });
    });
    // A complete reply closes this connection too, while a slow client may still be reading the rest of it.
    upstream.once('error', fail); upstream.once('close', () => { if (!answered) fail(); });
    response.once('close', () => upstream.destroy()); // The backend learns that its caller has gone.
    upstream.end(body);
  }

  async function client(request, response) {
    const refuse = (code, status) => { request.resume(); refuseHosted(response, { code }, status); };
    if (!run || !matchesHostedBearer(request, run.authorization.credentials.clientSha256)) {
      observed.unauthorized += 1;
      return refuse('LIVE_VALIDATION_IDENTITY_UNAUTHORIZED', 401);
    }
    const route = run.routes.find(item => item.method === request.method && item.pattern.test(request.url));
    if (!route) { observed.denied += 1; return refuse('LIVE_VALIDATION_ROUTE_DENIED', 404); }
    if (run.closed || now() >= run.deadlineMs) return refuse('LIVE_VALIDATION_RUN_CLOSED', 503);
    if (!route.submission) {
      return forward(request, response, undefined, (status, value) => {
        const id = new RegExp(UUID, 'u').exec(request.url)?.[0];
        if (!id) return;
        const job = observed.jobs.get(sha256(id)) ?? { reads: 0, completed: 0, failed: 0, lastStatus: null, module: null, action: null, answerSha256: null };
        job.reads += 1; job.lastStatus = label(value.status);
        if (value.status === 'completed') {
          job.completed += 1;
          Object.assign(job, reportedRoute(value.result));
          const answer = route.answerPath?.reduce((item, key) => item?.[key], value);
          if (typeof answer === 'string') job.answerSha256 = sha256(answer.trim());
        }
        if (value.status === 'failed') { job.failed += 1; Object.assign(job, reportedRoute(value.result ?? value)); }
        observed.jobs.set(sha256(id), job);
      });
    }
    const requestId = request.headers['x-request-id'];
    if (!REQUEST_ID.test(requestId ?? '') || request.headers['content-type']?.split(';')[0].trim() !== 'application/json' || request.headers['content-encoding']) {
      return refuse('LIVE_VALIDATION_REQUEST_INVALID', 400);
    }
    const chunks = []; let bytes = 0;
    for await (const chunk of request) {
      bytes += chunk.length;
      if (bytes > route.maxBodyBytes) return refuse('LIVE_VALIDATION_REQUEST_LIMIT', 413);
      chunks.push(chunk);
    }
    const body = Buffer.concat(chunks); const question = parse(body);
    // Only a reviewed question can be asked, and only word for word.
    const unit = run.units.find(item => item.prompt === route.promptPath.reduce((value, key) => value?.[key], question))?.id;
    if (!unit) return refuse('LIVE_VALIDATION_HOSTED_UNIT_UNKNOWN', 400);
    let ordinal;
    try {
      ({ ordinal } = await callHosted(guardOrigin, '/submissions', { headers: { authorization: 'Bearer ' + token },
        body: { runId: run.authorization.runId, requestId, bodySha256: sha256(body), unit } }));
    } catch (error) {
      const code = hostedCode(error);
      return refuse(code, REFUSAL_STATUS[code] ?? 503);
    }
    const startedAt = now();
    const entry = { ordinal, unit, requested: label(question.action), httpStatus: null, jobSha256: null, module: null, action: null, elapsedMs: null };
    observed.submissions.push(entry);
    if (response.destroyed) return undefined; // The caller left in the meantime. Nobody would read the answer, so none is generated.
    return forward(request, response, body, (status, value) => Object.assign(entry, { httpStatus: status, elapsedMs: now() - startedAt,
      jobSha256: typeof value.jobId === 'string' ? sha256(value.jobId) : null, ...reportedRoute(value) }));
  }

  async function controller(request, response) {
    const action = request.url.slice('/validation/'.length);
    requireHosted(request.method === 'POST', 'LIVE_VALIDATION_ROUTE_DENIED');
    const envelope = await readHostedJson(request);
    if (action === 'admission') return replyHosted(response, await admit(envelope));
    requireHosted(['identity', 'usage', 'close', 'evidence', 'probe', 'client', 'result'].includes(action), 'LIVE_VALIDATION_ROUTE_DENIED');
    const command = openHostedCommand(publicKey, envelope, action, now());
    if (action === 'identity') {
      const [guard, candidate] = await Promise.all([read(guardOrigin), read(candidateControlOrigin)]);
      return replyHosted(response, { ingress: { ...self, timeMs: now() }, guard, candidate });
    }
    // The guard keeps every run that it ever admitted, also one whose reply never arrived here.
    const own = run && command.runId === run.authorization.runId;
    requireHosted(own || ['usage', 'close'].includes(action), 'LIVE_VALIDATION_HOSTED_RUN_UNKNOWN');
    if (own && action === 'close') run.closed = true;
    // Only a client that the profile allows in this mode, and only while the run can still ask something.
    requireHosted(action !== 'client' || !run.closed && now() < run.deadlineMs && allowsRemoteClient(run.profile, run.authorization.mode), 'LIVE_VALIDATION_HOSTED_CLIENT_FORBIDDEN');
    // The other role verifies the same signature itself. This role cannot create or change a command. The result of a
    // client stays readable after the run has closed, because a run that stopped early still has to say why.
    if (['evidence', 'probe', 'client', 'result'].includes(action)) return replyHosted(response, await callHosted(candidateControlOrigin, '/' + action, { body: envelope, timeoutMs: 60_000 }));
    const usage = await callHosted(guardOrigin, '/' + action, { body: envelope });
    return replyHosted(response, { usage, ingress: evidence() });
  }

  async function handler(request, response) {
    if (request.method === 'GET' && request.url === '/healthz') return replyHosted(response, { ok: true, role: 'ingress' });
    return request.url.startsWith('/validation/') ? controller(request, response) : client(request, response);
  }
  return Object.freeze({ handler, identity: self });
}
