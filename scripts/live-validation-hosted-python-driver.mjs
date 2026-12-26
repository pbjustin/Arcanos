/**
 * Railway rehearsal client for the Core profile. The candidate fixture accepts one JSON list on stdin.
 * Give it one turn at a time so the next question uses the answers actually returned by the candidate.
 * Its fixed synthetic bearer works only on a single-use loopback relay. The real ingress bearer stays
 * here, outside the Python process. No candidate package is imported by the launcher or the controller.
 */
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { HostedContractError, HOSTED_REHEARSALS, requireHosted } from './live-validation-hosted-contract.mjs';
import { keepsForm, similarity } from './live-validation-hosted-core-daemon.mjs';
import { hostedSecret, listenHosted, matchesHostedBearer, readHostedJson, sha256 } from './live-validation-hosted-wire.mjs';

const FAILED = 'LIVE_VALIDATION_HOSTED_PYTHON_FAILED';
const MISSING = 'LIVE_VALIDATION_HOSTED_PYTHON_MISSING';
const INGRESS = 'http://validation-ingress.railway.internal:8080';
// The loopback-only constant from tests/fixtures/daemon_core_client.py is never a valid ingress credential.
const FIXTURE_BEARER_HASH = sha256('synthetic-core-client-token');
const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/u;
export const PYTHON_CLIENT_FILES = Object.freeze({
  fixtureSha256: 'tests/fixtures/daemon_core_client.py', transportSha256: 'daemon-python/arcanos/backend_client/__init__.py',
  chatSha256: 'daemon-python/arcanos/backend_client/chat.py', failuresSha256: 'daemon-python/arcanos/cli/conversation_failures.py',
  policySha256: 'config/cli-policy.json'
});
const STATES = {
  authentication_rejected: 'Authentication rejected', backend_unavailable: 'Backend unavailable', generation_failed: 'Generation failed',
  invalid_configuration: 'Invalid configuration', request_rejected: 'Request rejected', rate_limited: 'Request rejected',
  response_incomplete: 'Response incomplete', response_withheld: 'Response withheld', result_unavailable: 'Result unavailable', interrupted: 'Stopped waiting'
};

// Start before the launcher drops privileges, but don't load any candidate code until signed admission.
// The fixture uses Requests directly for POST and same-job GET. It needs no subprocess or other socket.
const BOOTSTRAP = `
import io, json, os, pathlib, runpy, sys, tempfile, threading
pipe = sys.stdin
port, prefix, uid, gid = json.loads(pipe.readline())
if os.name == 'posix':
    if os.geteuid() == 0 or os.getegid() == 0:
        raise PermissionError()
    if uid is not None and ((os.geteuid(), os.getegid()) != (uid, gid) or set(os.getgroups()) - {gid}):
        raise PermissionError()
    if set(os.environ) - {'NO_PROXY', 'BACKEND_FALLBACK_TO_LOCAL', 'LC_CTYPE'}:
        raise PermissionError()
timer = threading.Timer(165, os._exit, args=(1,))
timer.daemon = True
timer.start()
denied = False
def guard(event, args):
    global denied
    if ((event == 'socket.connect' and args[1] != ('127.0.0.1', port))
            or (event == 'socket.getaddrinfo' and args[:2] != ('127.0.0.1', port))
            or event in ('socket.sendto', 'subprocess.Popen', 'os.system', 'os.exec', 'os.fork', 'os.posix_spawn')):
        denied = True
        raise PermissionError()
sys.addaudithook(guard)
print(json.dumps('.'.join(map(str, sys.version_info[:3]))))
with tempfile.TemporaryDirectory() as home:
    os.environ.update(DATA_DIR=home, HOME=home, USERPROFILE=home, LOCALAPPDATA=home)
    main = runpy.run_path(sys.argv[1])['main']
    for line in pipe:
        sys.stdin = io.StringIO(line)
        main(sys.argv[2], 'http://127.0.0.1:' + str(port) + prefix)
        for name, file in zip(('arcanos.backend_client', 'arcanos.backend_client.chat', 'arcanos.cli.conversation_failures'), sys.argv[3:]):
            if pathlib.Path(sys.modules[name].__file__).resolve() != pathlib.Path(file).resolve():
                raise RuntimeError()
        config = sys.modules['arcanos.config'].Config
        if denied or config.OPENAI_API_KEY or not config.is_core_client() or config.requires_local_provider() or config.local_fallback_allowed():
            raise RuntimeError()
`;

/** Bound all stdout including unexpected diagnostics. Nothing printed by Python is copied into errors. */
async function* results(stream) {
  let pending = ''; let bytes = 0;
  for await (const chunk of stream.setEncoding('utf8')) {
    bytes += Buffer.byteLength(chunk);
    requireHosted(bytes <= 1_048_576, FAILED);
    pending += chunk;
    for (let end; (end = pending.indexOf('\n')) !== -1;) {
      yield JSON.parse(pending.slice(0, end));
      pending = pending.slice(end + 1);
    }
  }
  requireHosted(!pending, FAILED);
}

/** Exactly one reviewed submission followed by bounded reads with the capability received for that job. */
async function relay(request, response, turn, { origin, token, prefix, signal }) {
  requireHosted(turn && !turn.busy && !turn.terminal && matchesHostedBearer(request, FIXTURE_BEARER_HASH), FAILED);
  turn.busy = true;
  const post = request.method === 'POST';
  const route = post ? '/gpt/arcanos-core' : '/jobs/' + turn.jobId + '/result';
  requireHosted(request.url === prefix + route, FAILED);
  const headers = { authorization: 'Bearer ' + token, 'content-type': 'application/json' };
  let body;
  if (post) {
    const id = request.headers['x-request-id'];
    requireHosted(!turn.submitted && id?.startsWith('daemon-') && UUID.test(id.slice(7)), FAILED);
    turn.submitted = true;
    const value = await readHostedJson(request, 262_144);
    requireHosted(isDeepStrictEqual(value, turn.expected), FAILED);
    headers['x-request-id'] = id;
    body = JSON.stringify(value);
  } else {
    requireHosted(request.method === 'GET' && turn.jobId && turn.reads < 420
      && request.headers['x-arcanos-job-read-token'] === turn.capability, FAILED);
    headers['x-arcanos-job-read-token'] = turn.capability;
    turn.reads += 1;
  }
  const upstream = await fetch(origin + route, { method: request.method, headers, body, redirect: 'error', signal });
  const chunks = []; let bytes = 0;
  for await (const chunk of upstream.body) {
    bytes += chunk.byteLength;
    requireHosted(bytes <= 1_048_576, FAILED);
    chunks.push(chunk);
  }
  const raw = Buffer.concat(chunks);
  const value = JSON.parse(raw.toString('utf8'));
  if (post) {
    turn.httpStatus = upstream.status;
    if (upstream.status === 202) {
      requireHosted(UUID.test(value.jobId) && /^v1\.[a-zA-Z0-9_-]{43}$/u.test(value.jobReadToken), FAILED);
      turn.jobId = value.jobId;
      turn.capability = value.jobReadToken;
    } else turn.terminal = true;
  } else {
    requireHosted(value.jobId === turn.jobId && ['pending', 'completed', 'failed'].includes(value.status), FAILED);
    turn.jobStatus = value.status;
    turn.terminal = value.status !== 'pending';
  }
  turn.busy = false;
  response.writeHead(upstream.status, { 'content-type': upstream.headers.get('content-type') ?? 'application/json' });
  response.end(raw);
}

/** Keep text and the job capability inside the container. The controller compares the hashes to ingress. */
function projectTurn({ id }, turn, outcome, profile, rehearsal) {
  const answered = typeof outcome?.text === 'string' && outcome.text.trim().length > 0;
  requireHosted(turn.submitted && !turn.busy && outcome?.accepted === Boolean(turn.jobId)
    && (!turn.jobId || turn.reads > 0) && (answered
      ? turn.jobStatus === 'completed' && !Object.hasOwn(outcome, 'state') && typeof outcome.incomplete === 'boolean'
        && Number.isSafeInteger(outcome.tokens) && outcome.tokens >= 0
      : !Object.hasOwn(outcome, 'text') && typeof outcome.state === 'string' && Object.hasOwn(STATES, outcome.state)
        && (!turn.jobId || outcome.job_id === turn.jobId)), FAILED);
  const reply = profile.synthetic.replies.authority.byUnit[id];
  const context = profile.synthetic.contextUnit;
  const normalize = text => text.split('\n').map(line => line.trim()).filter(Boolean).join('\n');
  return { id, accepted: outcome.accepted, httpStatus: turn.httpStatus, jobSha256: turn.jobId ? sha256(turn.jobId) : null,
    reads: turn.reads, jobStatus: turn.jobStatus ?? null, state: answered ? 'answered' : STATES[outcome.state],
    answerSha256: answered ? sha256(outcome.text.trim()) : null, tokens: answered ? outcome.tokens : null,
    reduced: answered ? outcome.incomplete : null, publicAnswer: answered ? outcome.presentation === 'public-answer-v1' : null,
    similarity: answered ? similarity(reply, outcome.text) : null, formKept: answered ? keepsForm(reply, outcome.text) : null,
    contextKept: answered ? context?.unit !== id || !outcome.text.includes(context.otherwise) : null,
    exactReply: answered ? (rehearsal === 'maximum' ? normalize(outcome.text).endsWith(normalize(reply)) : normalize(outcome.text) === normalize(reply)) : null };
}

/** A launcher may serve profiles without this fixture. No Python or candidate code runs for those. */
export function startHostedPythonClient({ directory, user, origin = INGRESS }) {
  requireHosted(origin === INGRESS || /^http:\/\/127\.0\.0\.1:[1-9][0-9]{1,4}$/u.test(origin), 'LIVE_VALIDATION_HOSTED_ORIGIN_INVALID');
  const files = Object.values(PYTHON_CLIENT_FILES).map(name => path.join(directory, name));
  if (!files.every(file => existsSync(file) && realpathSync(file) === file)) {
    return { run: async () => { throw new HostedContractError(MISSING); }, stop() {} };
  }
  requireHosted((origin !== INGRESS && process.getuid?.() !== 0) || (user?.uid > 0 && user.gid > 0), FAILED);
  const runtime = Object.fromEntries(Object.keys(PYTHON_CLIENT_FILES).map((key, i) => [key, sha256(readFileSync(files[i]))]));
  const windows = process.platform === 'win32';
  const child = spawn(windows ? 'python.exe' : '/usr/bin/python3', ['-I', '-B', '-u', '-X', 'utf8', '-c', BOOTSTRAP, files[0],
    path.join(directory, 'daemon-python'), ...files.slice(1, 4)], { windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'],
    ...(user ? { uid: user.uid, gid: user.gid } : {}), env: { NO_PROXY: '*', BACKEND_FALLBACK_TO_LOCAL: 'false',
      ...(windows ? { SystemRoot: process.env.SystemRoot, TEMP: process.env.TEMP } : {}) } });
  child.on('error', () => {}); child.stdin.on('error', () => {});
  const exit = new Promise(resolve => child.once('close', resolve));
  const lifetime = new AbortController();
  const stop = () => {
    lifetime.abort(); child.stdin.destroy(); child.stdout.destroy();
    // After dropping privileges the launcher may only close the pipes. The child has its own deadline.
    if (child.exitCode === null) { try { child.kill('SIGKILL'); } catch { /* Another user. */ } }
  };
  let used = false;
  async function run({ profile, token, signal, rehearsal }) {
    requireHosted(!used && !lifetime.signal.aborted, 'LIVE_VALIDATION_RUN_REPLAY_FORBIDDEN');
    requireHosted(HOSTED_REHEARSALS.includes(rehearsal) && profile.id === 'core-daemon-foundation' && profile.rehearsalDriver === 'railway-python'
      && /^[A-Za-z0-9_-]{43}$/u.test(token), FAILED);
    used = true;
    const deadline = AbortSignal.any([lifetime.signal, AbortSignal.timeout(170_000), ...(signal ? [signal] : [])]);
    deadline.addEventListener('abort', stop, { once: true });
    const prefix = '/' + hostedSecret();
    const network = { observed: 0, denied: 0 };
    let turn; let server;
    try {
      deadline.throwIfAborted();
      server = await listenHosted(async (request, response) => {
        network.observed += 1;
        try { await relay(request, response, turn, { origin, token, prefix, signal: deadline }); }
        catch { network.denied += 1; throw new HostedContractError(FAILED); }
      }, { host: '127.0.0.1', port: 0 });
      const output = results(child.stdout);
      child.stdin.write(JSON.stringify([server.port, prefix, user?.uid ?? null, user?.gid ?? null]) + '\n');
      const python = (await output.next()).value;
      requireHosted(typeof python === 'string' && /^3\.\d{2}\.\d+$/u.test(python), FAILED);
      const sessionId = randomUUID(); const units = []; const history = [];
      for (const unit of profile.fixture.units) {
        const messages = [...history, { role: 'user', content: unit.prompt }];
        const metadata = { instanceId: sessionId };
        turn = { expected: { action: 'query', prompt: unit.prompt, messages, metadata, sessionId, executionMode: 'async' }, reads: 0 };
        child.stdin.write(JSON.stringify([{ messages, metadata, jobBacked: true }]) + '\n');
        const values = (await output.next()).value;
        requireHosted(Array.isArray(values) && values.length === 1 && network.denied === 0, FAILED);
        const row = projectTurn(unit, turn, values[0], profile, rehearsal);
        units.push(row);
        if (row.state === 'answered') history.push(messages.at(-1), { role: 'assistant', content: values[0].text });
        turn = null;
      }
      child.stdin.end();
      requireHosted((await output.next()).done && (await exit) === 0 && !deadline.aborted && network.denied === 0, FAILED);
      return { id: 'railway-python', completed: true, gracefulExit: true, providerKeyConfigured: false, runtime: { ...runtime, python }, network, units };
    } catch { throw new HostedContractError(signal?.aborted ? 'LIVE_VALIDATION_CANCELLED' : FAILED); }
    finally { deadline.removeEventListener('abort', stop); stop(); await server?.close(); }
  }
  return Object.freeze({ run, stop });
}
