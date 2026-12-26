/**
 * Test support for the shared hosted infrastructure: two synthetic profiles of unrelated domains, a small backend
 * and every trusted role in one process. No real profile, provider, database or Railway service is involved.
 */
import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { validationHash } from './live-validation-bootstrap.mjs';
import { createHostedAuthorization } from './live-validation-hosted-authorization.mjs';
import { createHostedCandidate, createHostedCandidateManifest, HOSTED_COMPILED_DIRECTORIES } from './live-validation-hosted-candidate.mjs';
import { createHostedProfileRegistry, defineHostedProfile } from './live-validation-hosted-contract.mjs';
import { createHostedGuard } from './live-validation-hosted-guard.mjs';
import { createHostedIngress } from './live-validation-hosted-ingress.mjs';
import { openHostedLedger } from './live-validation-hosted-ledger.mjs';
import { callHosted, createHostedControllerKey, hostedSecret, listenHosted, readHostedPrivateKey, readHostedPublicKey, sealHostedCommand,
  sealHostedMessage, sha256 } from './live-validation-hosted-wire.mjs';

export const CONTROLLER_SHA = 'c'.repeat(40);
export const CANDIDATE_SHA = 'a'.repeat(40);
export const TREE_SHA = 'd'.repeat(40);
export const PROVIDER_KEY = 'sk-unit-' + 'k'.repeat(40);

/** A lesson service: one model stage, direct replies, no database. */
export function lessonDefinition(change = {}) {
  return { contract: 'arcanos-hosted-profile/v1', id: 'synthetic-lesson', version: 1, domain: 'synthetic-school', covers: ['synthetic-school'], defaultForPullRequests: [11],
    targets: ['railway'], modes: ['rehearsal', 'paid'], infrastructure: { postgres: null, redis: null, workers: 0, nativeWindowsClient: false }, driver: 'http',
    fixture: { id: 'two-lessons', units: [{ id: 'sums', prompt: 'Explain sums.' }, { id: 'angles', prompt: 'Explain angles.' }] },
    candidate: { entry: 'dist/server.js', readinessPath: '/ready', environment: { NODE_ENV: 'test' }, generatedSecrets: ['SYNTHETIC_SESSION_SECRET'], databaseEvidence: [] },
    ingress: { routes: [{ id: 'lesson', method: 'POST', path: '/lesson', maxBodyBytes: 2_048, submission: true, promptPath: ['prompt'] }, { id: 'note', method: 'GET', path: '/notes/{uuid}', maxBodyBytes: 0, submission: false, answerPath: ['result', 'result', 'text'] }] },
    provider: { models: [{ id: 'model-a', inputMicroUsdPerToken: 1, outputMicroUsdPerToken: 2 }], operations: { responses: 'forward', modelList: 'local', modelLookup: 'local', embeddings: 'refuse' },
      credentialChecks: ['model-a'], stages: [{ id: 'answer', model: 'model-a', maxOutputTokens: 100, bindsUnit: true, reasoningEfforts: ['low'] }], requestTimeoutMs: 2_000 },
    limits: { maxSubmissions: 2, maxRequests: 4, maxSpendMicroUsd: 6_000, maxTotalTokens: 20_000, maxInputTokensPerRequest: 4_000, maxOutputTokensPerRequest: 100, maxConcurrency: 1, durationMs: 60_000 },
    retries: { provider: 0, job: 0, replacementGeneration: 0 },
    synthetic: { delayMs: {}, replies: { answer: { byUnit: { sums: 'Add them.', angles: 'Measure them.' } } } },
    acceptance: { evaluator: 'synthetic-lesson/v1', criteria: ['delivery'], mayReportIncomplete: [] },
    evidence: { sanitized: ['Counters'], private: [] }, cleanup: ['Stop the roles'], unsupported: [], limitations: [], ...change };
}
/** Another domain with other limits, two stages and two parallel requests. */
export function scoreDefinition(change = {}) {
  const base = lessonDefinition();
  return { ...base, id: 'synthetic-score', domain: 'synthetic-sports', covers: ['synthetic-sports'], defaultForPullRequests: [22], modes: ['rehearsal'],
    fixture: { id: 'one-score', units: [{ id: 'final', prompt: 'Who won the final?' }] },
    provider: { ...base.provider, credentialChecks: [], models: [...base.provider.models, { id: 'model-b', inputMicroUsdPerToken: 3, outputMicroUsdPerToken: 3 }],
      stages: [{ id: 'check', model: 'model-b', maxOutputTokens: 50, bindsUnit: false, reasoningEfforts: ['low'] }, { id: 'answer', model: 'model-a', maxOutputTokens: 100, bindsUnit: true, reasoningEfforts: ['low'] }] },
    limits: { ...base.limits, maxSubmissions: 1, maxRequests: 9, maxSpendMicroUsd: 90_000, maxConcurrency: 2 },
    synthetic: { delayMs: { answer: 150 }, replies: { answer: { byUnit: { final: 'The blue team.' } }, check: { text: 'Checked.' } } }, ...change };
}
export const registryOf = (...definitions) => createHostedProfileRegistry(definitions.map(definition => ({ definition, sha256: validationHash(defineHostedProfile(definition)) })));

/** Cleanup in reverse order: `t.after` runs hooks in the order of registration, and would remove a directory under an open ledger. */
const stacks = new WeakMap();
export function defer(t, work) {
  let stack = stacks.get(t);
  if (!stack) {
    stacks.set(t, stack = []);
    t.after(async () => { for (const item of stack.reverse()) await item(); });
  }
  stack.push(work);
}
export function scratch(t) {
  const directory = mkdtempSync(path.join(tmpdir(), 'arcanos-hosted-test-'));
  defer(t, () => rmSync(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));
  return directory;
}
/** Listen on a port of loopback, or learn that it is taken. */
const listenOn = port => new Promise(resolve => { const server = createServer().once('error', () => resolve(null)).listen(port, '127.0.0.1', () => resolve(server)); });
let block; let turn = 0;
/**
 * A port for a server that starts later, often in another process. One that the system picks by itself can be gone by
 * then, because it also gives it to others. So each test process takes fifty ports below that range, and keeps
 * listening on the first one to show the other test processes that they are taken.
 */
export async function freePort() {
  for (let first = 20_000; !block; first += 50) { const sign = await listenOn(first); if (sign) { sign.unref(); block = first; } }
  for (let tries = 1; tries < 50; tries += 1) {
    turn = turn % 49 + 1; const port = block + turn; const probe = await listenOn(port);
    if (probe) { await new Promise(resolve => { probe.close(resolve); }); return port; }
  }
  throw new Error('Every port of this test process is taken');
}
export const lessonBody = (prompt, change = {}) => ({ model: 'model-a', max_output_tokens: 100, reasoning: { effort: 'low' }, input: [{ role: 'user', content: prompt }], ...change });

/** A verdict on the only criterion that the synthetic profiles declare. */
export const judged = (met = true, fields = {}) => ({ status: met ? 'PASS' : 'FAILED', code: met ? 'LIVE_VALIDATION_HOSTED_CRITERIA_MET' : 'LIVE_VALIDATION_HOSTED_CRITERIA_FAILED', criteria: { delivery: { status: met ? 'PASS' : 'FAIL' } }, ...fields });

/** The candidate under test: it answers a lesson with one provider call, and keeps nothing. */
const BACKEND = `
import { createServer } from 'node:http';
import { connect } from 'node:net';
createServer(async (req, res) => {
  const send = (status, value) => { res.writeHead(status, { 'content-type': 'application/json', 'x-backend': 'synthetic' }); res.end(JSON.stringify(value)); };
  if (req.url === '/ready') return send(200, { ready: true });
  if (req.url === '/crash') process.exit(7);
  // Fixed identifiers with a behavior of their own. A random one can never be among them.
  const special = req.url.startsWith('/notes/00000000-0000-4000-8000-0000000000') ? req.url.slice(-2) : undefined;
  if (special === 'cc') return send(200, { status: 'completed', result: { result: { text: 'x'.repeat(900_000) } } });
  if (special === '77') return send(200, { status: 'completed', result: { _route: { module: 'SYNTHETIC:OTHER', action: 'teach' }, result: { text: ' Another module. ' } } });
  if (special === '88') return send(200, { status: 'failed', _route: { module: 'not a label!' } });
  if (special === '99') return req.socket.end('HTTP/1.1 099 Odd\\r\\ncontent-length: 2\\r\\n\\r\\n{}');
  if (special === 'aa') return req.socket.end('HTTP/1.1 200 OK\\r\\nx-backend: synthetic\\r\\nset-cookie: a=b\\r\\ntrailer: x-end\\r\\ncontent-length: 2\\r\\n\\r\\n{}');
  if (special === 'bb') return req.socket.end('HTTP/1.1 200 OK\\r\\ncontent-length: 100\\r\\n\\r\\n{');
  if (req.method === 'GET') return send(200, { status: 'completed', url: req.url });
  const chunks = []; for await (const chunk of req) chunks.push(chunk);
  const { prompt, elsewhere } = JSON.parse(Buffer.concat(chunks));
  if (elsewhere) { try { connect(9, '192.0.2.1'); } catch (error) { return send(200, { blocked: error.code }); } }
  const reply = await fetch(process.env.OPENAI_BASE_URL + '/responses', { method: 'POST', headers: { authorization: 'Bearer ' + process.env.OPENAI_API_KEY, 'content-type': 'application/json' },
    body: JSON.stringify({ model: 'model-a', max_output_tokens: 100, reasoning: { effort: 'low' }, input: [{ role: 'user', content: prompt }] }) }).catch(() => null);
  // A deliberately interrupted upstream fails the request. The same backend must still answer identity checks.
  if (!reply) return send(502, { status: 'failed' });
  const value = await reply.json();
  send(reply.status, reply.ok ? { answer: value.output[0].content[0].text, caller: req.headers.authorization, secret: Boolean(process.env.SYNTHETIC_SESSION_SECRET),
    names: Object.keys(process.env).sort(), _route: { module: 'SYNTHETIC:LESSON', action: 'teach' } } : value);
}).listen(Number(process.env.PORT), process.env.HOST);
`;
export function writeSyntheticCandidate(directory) {
  for (const name of HOSTED_COMPILED_DIRECTORIES) { mkdirSync(path.join(directory, name), { recursive: true }); writeFileSync(path.join(directory, name, 'index.js'), '// ' + name + '\n'); }
  writeFileSync(path.join(directory, 'package.json'), '{"type":"module"}');
  writeFileSync(path.join(directory, 'dist/server.js'), BACKEND);
  return directory;
}

export const roleIdentity = (role, change = {}) => ({ role, bootId: randomUUID(), projectId: randomUUID(), environmentId: randomUUID(), serviceId: randomUUID(),
  deploymentId: randomUUID(), controllerSha: CONTROLLER_SHA, sourceSha256: 'e'.repeat(64), ...change });

/**
 * What the end of its process does to a guard: nothing more is written, so an open run stays open in the file, and its
 * deadline never comes. A timer that was left behind would find the ledger gone, and fail a test that passed long ago.
 */
async function endGuard(server, guard, ledger) {
  await server.close(); ledger.dispose();
  try { guard.close('PROCESS_ENDED'); } catch { /* It could not write this down, just like a process that has gone. */ }
}

/** A guard on loopback with its own ledger, and a controller that can sign for it. */
export async function startGuard(t, { definition = lessonDefinition(), definitions = [definition], mode = 'rehearsal', rehearsal = mode === 'paid' ? null : 'normal', apiKey, allowanceMicroUsd = 0,
  fetchImplementation = () => { throw new Error('No provider call is expected.'); }, file = path.join(scratch(t), 'ledger.sqlite'), now, onClose, wrapLedger = value => value } = {}) {
  const keys = createHostedControllerKey(); const privateKey = readHostedPrivateKey(keys.privateKey); const publicKey = readHostedPublicKey(keys.publicKey);
  const registry = registryOf(...definitions); const profile = registry.get(definition.id);
  const identity = roleIdentity('guard');
  const ledger = wrapLedger(openHostedLedger({ file, bootId: identity.bootId, ...(now ? { now } : {}) }));
  const guard = createHostedGuard({ ledger, registry, publicKey, identity, apiKey, allowanceMicroUsd, fetchImplementation, ...(now ? { now } : {}), ...(onClose ? { onClose } : {}) });
  const server = await listenHosted(guard.handler, { port: 0, host: '127.0.0.1' });
  const origin = `http://127.0.0.1:${server.port}`;
  const stop = () => endGuard(server, guard, ledger);
  defer(t, stop);
  const secrets = { client: hostedSecret(), ingress: hostedSecret(), provider: hostedSecret() };
  const authorization = (change = {}) => ({ ...createHostedAuthorization({ runId: randomUUID(), attempt: 1, mode, rehearsal,
    pr: { prNumber: 11, baseSha: 'b'.repeat(40), commitSha: CANDIDATE_SHA }, controllerSha: CONTROLLER_SHA, planSha256: sha256(randomUUID()), profile, profileSha256: registry.digest(profile.id),
    targetSha256: sha256('target'), candidateManifestSha256: sha256('manifest'), roles: { guard: identity, ingress: roleIdentity('ingress'), candidate: roleIdentity('candidate') },
    credentials: { clientSha256: sha256(secrets.client), ingressSha256: sha256(secrets.ingress), providerSha256: sha256(secrets.provider) }, ...(now ? { now: now() } : {}) }), ...change });
  let runId;
  /** Admit a run and, like the entrance, its first question. `null` leaves the run without one. */
  const admit = async (value = authorization(), key = privateKey, unit = profile.fixture.units[0].id) => {
    const envelope = sealHostedMessage(key, value); const reply = await callHosted(origin, '/admission', { body: envelope }); runId = value.runId;
    if (unit) await (await submit(unit)).arrayBuffer();
    return { reply, value, envelope };
  };
  const command = (action, id = runId, key = privateKey) => callHosted(origin, '/' + action, { body: sealHostedCommand(key, action, { runId: id, ...(now ? { now: now() } : {}) }) });
  const respond = (body, { token = secrets.provider, url = '/v1/responses', method = 'POST', headers = {}, signal } = {}) => fetch(origin + url, { method, signal,
    headers: { ...(token ? { authorization: 'Bearer ' + token } : {}), ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...headers }, ...(body === undefined ? {} : { body: typeof body === 'string' ? body : JSON.stringify(body) }) });
  const submit = (unit, { token = secrets.ingress, ...change } = {}) => respond({ runId, requestId: randomUUID(), bodySha256: sha256(randomUUID()), unit, ...change }, { url: '/submissions', token });
  const codeOf = async response => (await response.json()).error?.code ?? null;
  return { origin, guard, ledger, registry, profile, identity, keys, privateKey, publicKey, secrets, authorization, admit, submit, command, respond, codeOf, stop, file };
}

/** A client that sends each prompt of the profile once, over the entrance that a real client uses. */
export const ask = (origin, token, body, { requestId = randomUUID(), headers = {}, method = 'POST', path: url = '/lesson', signal } = {}) => fetch(origin + url, { method, signal,
  headers: { ...(token ? { authorization: 'Bearer ' + token } : {}), ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...(requestId ? { 'x-request-id': requestId } : {}), ...headers },
  ...(body === undefined ? {} : { body: typeof body === 'string' ? body : JSON.stringify(body) }) });
export const createSyntheticDriver = (inspect = async () => {}) => ({ id: 'http', readPrivate: () => null, async run(context) {
  const units = [];
  for (const unit of context.profile.fixture.units) {
    const response = await ask(context.origin, context.token, { prompt: unit.prompt });
    units.push({ id: unit.id, status: response.status, value: await response.json() });
  }
  return { completed: true, units, inspected: await inspect(context, units) };
} });
export const evaluateSynthetic = ({ profile, rehearsal, summary }) => {
  const answered = summary.client.units.filter(unit => unit.status === 200).length;
  const met = rehearsal === 'interrupted' ? summary.closeReason === 'GUARD_RESTARTED' : answered === profile.fixture.units.length;
  return judged(met, { answered });
};

/** All three roles and the synthetic candidate process, in the arrangement that Railway hosts. */
export async function startRoles(t, { definitions = [lessonDefinition(), scoreDefinition()], profileId = 'synthetic-lesson', candidateSha = CANDIDATE_SHA, apiKey, allowanceMicroUsd, fetchImplementation, controllerPublicKey, createClient, ledgerFile = path.join(scratch(t), 'ledger.sqlite') } = {}) {
  const keys = createHostedControllerKey(); const publicKey = readHostedPublicKey(controllerPublicKey ?? keys.publicKey);
  const registry = registryOf(...definitions);
  const directory = writeSyntheticCandidate(path.join(scratch(t), 'app')); const state = path.join(scratch(t), 'state');
  const manifest = createHostedCandidateManifest({ directory, candidateSha, treeSha: TREE_SHA, controllerSha: CONTROLLER_SHA });
  const ports = { guard: await freePort(), backend: await freePort(), control: await freePort(), ingress: await freePort() };
  const origins = Object.fromEntries(Object.entries(ports).map(([name, port]) => [name, `http://127.0.0.1:${port}`]));
  const deployments = Object.fromEntries(['guard', 'ingress', 'candidate'].map(role => [role, roleIdentity(role)]));
  const running = {}; const changes = {}; const admissions = [];
  const identity = (role, change) => ({ ...deployments[role], bootId: randomUUID(), ...change });
  const build = {
    async guard() {
      const self = identity('guard', changes.guard); const ledger = openHostedLedger({ file: ledgerFile, bootId: self.bootId });
      const application = createHostedGuard({ ledger, registry, publicKey, identity: self, apiKey, allowanceMicroUsd, fetchImplementation });
      const server = await listenHosted(application.handler, { port: ports.guard, host: '127.0.0.1' });
      return () => endGuard(server, application, ledger);
    },
    async ingress() {
      const application = createHostedIngress({ registry, publicKey, identity: identity('ingress', changes.ingress), guardOrigin: origins.guard, candidateOrigin: origins.backend, candidateControlOrigin: origins.control, onAdmitted: deadlineMs => admissions.push(['ingress', deadlineMs]) });
      return (await listenHosted(application.handler, { port: ports.ingress, host: '127.0.0.1' })).close;
    },
    async candidate() {
      const application = createHostedCandidate({ registry, profileId, publicKey, identity: identity('candidate', { candidateSha, ...changes.candidate }), manifest, directory, state, guardOrigin: origins.guard,
        databaseUrl: 'postgresql://candidate@127.0.0.2:5432/candidate', // The project names it for every profile. These declare none, so their backend must not see it.
        backendHost: '127.0.0.1', backendPort: ports.backend, createClient, onAdmitted: deadlineMs => admissions.push(['candidate', deadlineMs]) });
      const server = await listenHosted(application.handler, { port: ports.control, host: '127.0.0.1' });
      await application.start().catch(async error => { await server.close(); throw error; });
      return async () => { await application.stop(); await server.close(); };
    }
  };
  const start = async role => { running[role] = await build[role](); };
  const stopRole = async role => { const end = running[role]; delete running[role]; await end?.(); };
  const stop = async () => { for (const role of ['ingress', 'candidate', 'guard']) await stopRole(role); return { status: 'PASS', stopped: ['guard', 'ingress', 'candidate'], failures: [] }; };
  defer(t, stop);
  return { registry, keys, privateKey: readHostedPrivateKey(keys.privateKey), origins, state, directory, ledgerFile, changes, admissions, start, stopRole, stop,
    topology: { kind: 'local', expected: { controllerSha: CONTROLLER_SHA, sourceSha256: 'e'.repeat(64) }, stop,
      async start() { await Promise.all(['guard', 'candidate', 'ingress'].map(start)); return { origin: origins.ingress }; },
      async restart(role) { await stopRole(role); await start(role); } } };
}
