/**
 * Python client next to the candidate, for each profile that names it (profile layer). A normal rehearsal and a paid
 * run exercise the CLI in a Linux pseudo-terminal. The other scenarios drive the transport fixture one turn at a time
 * with the answers actually returned. Its fixed synthetic bearer works only on a single-use loopback relay. The real
 * ingress bearer stays here, outside the Python process. No candidate package is imported by the launcher or the
 * controller, and every fact about the conversation comes from this process, never from the candidate's own code.
 */
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { allowsRemoteClient, HostedContractError, hostedRehearsalKindsOf, requireHosted } from './live-validation-hosted-contract.mjs';
import { keepsForm, similarity } from './live-validation-hosted-core-daemon.mjs';
import { DAEMON_FERN_EVALUATOR, describeFernConversation } from './live-validation-hosted-daemon-fern.mjs';
import { hostedCode, hostedSecret, listenHosted, matchesHostedBearer, readHostedJson, refuseHosted, sha256 } from './live-validation-hosted-wire.mjs';

const FAILED = 'LIVE_VALIDATION_HOSTED_PYTHON_FAILED';
const MISSING = 'LIVE_VALIDATION_HOSTED_PYTHON_MISSING';
/** Nobody knows whether the backend took this question. It is never sent again, and nothing is asked after it. */
const UNCERTAIN = 'LIVE_VALIDATION_HOSTED_PYTHON_UNCERTAIN';
const INGRESS = 'http://validation-ingress.railway.internal:8080';
// The loopback-only constant from tests/fixtures/daemon_core_client.py is never a valid ingress credential.
const FIXTURE_BEARER_HASH = sha256('synthetic-core-client-token');
const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/u;
export const PYTHON_CLIENT_FILES = Object.freeze({
  fixtureSha256: 'tests/fixtures/daemon_core_client.py', transportSha256: 'daemon-python/arcanos/backend_client/__init__.py',
  chatSha256: 'daemon-python/arcanos/backend_client/chat.py', failuresSha256: 'daemon-python/arcanos/cli/conversation_failures.py',
  policySha256: 'config/cli-policy.json', entrySha256: 'daemon-python/arcanos/cli/__main__.py',
  cliSha256: 'daemon-python/arcanos/cli/cli.py', runnerSha256: 'daemon-python/arcanos/cli_runner.py',
  backendOpsSha256: 'daemon-python/arcanos/cli/backend_ops.py', memorySha256: 'daemon-python/arcanos/schema.py'
});
const STATES = {
  authentication_rejected: 'Authentication rejected', backend_unavailable: 'Backend unavailable', generation_failed: 'Generation failed',
  invalid_configuration: 'Invalid configuration', request_rejected: 'Request rejected', rate_limited: 'Request rejected',
  response_incomplete: 'Response incomplete', response_withheld: 'Response withheld', result_unavailable: 'Result unavailable', interrupted: 'Stopped waiting', stopped_waiting: 'Stopped waiting'
};
/** What a profile wants to know about its conversation as a whole. */
const CONVERSATIONS = { [DAEMON_FERN_EVALUATOR]: describeFernConversation };
const PUBLIC_ANSWER_CHARACTERS = 2_000;
/** Keys, tokens, signed-in addresses and long random words, which no answer to a harmless question contains. */
const CREDENTIAL = /-----BEGIN |\bBearer\s+[\w-]{16}|\b(?:sk|pk|gh[a-z]|xox[a-z])[-_][\w-]{12}|\beyJ[\w-]{16}|\b(?:AKIA|AIza)[\w-]{12}|:\/\/[^\s/@]+:[^\s/@]+@|\b(?=[\w-]*\d)(?=[\w-]*[a-z])[\w-]{40}/iu;

// Start before the launcher drops privileges, but don't load any candidate code until signed admission.
// The fixture uses Requests directly for POST and same-job GET. It needs no subprocess or other socket.
const BOOTSTRAP = String.raw`
import io, json, os, pathlib, runpy, sys, tempfile, threading
pipe = sys.stdin
port, prefix, uid, gid, terminal = json.loads(pipe.readline())  # The last one is empty, or how often and how long to ask for an answer.
if os.name == 'posix':
    if os.geteuid() == 0 or os.getegid() == 0:
        raise PermissionError()
    if uid is not None and ((os.geteuid(), os.getegid()) != (uid, gid) or set(os.getgroups()) - {gid}):
        raise PermissionError()
    if set(os.environ) - {'NO_PROXY', 'BACKEND_FALLBACK_TO_LOCAL', 'LC_CTYPE'}:
        raise PermissionError()
denied = False
def guard(event, args):
    global denied
    if ((event == 'socket.connect' and args[1] != ('127.0.0.1', port))
            or (event == 'socket.getaddrinfo' and args[:2] != ('127.0.0.1', port))
            or event in ('socket.sendto', 'subprocess.Popen', 'os.system', 'os.exec', 'os.fork', 'os.forkpty', 'os.posix_spawn')):
        denied = True
        raise PermissionError()
def isolate():
    timer = threading.Timer(165, os._exit, args=(1,))
    timer.daemon = True
    timer.start()
    sys.addaudithook(guard)
def verify(names, paths):
    for name, file in zip(names, paths, strict=True):
        if pathlib.Path(sys.modules[name].__file__).resolve() != pathlib.Path(file).resolve():
            raise RuntimeError()
    config = sys.modules['arcanos.config'].Config
    if denied or config.OPENAI_API_KEY or not config.is_core_client() or config.requires_local_provider() or config.local_fallback_allowed():
        raise RuntimeError()
def drive_terminal(home, pause, patience):
    import errno, re, select, sqlite3, termios, time
    # One trusted PTY fork after admission, before importing the candidate. Both sides lose subprocess access.
    bearer = "synthetic-core-client-token"
    memory, database = home / "memory.json", home / "history.db"
    settings = home / ".local/share/ARCANOS/.env"
    settings.parent.mkdir(parents=True)
    settings.touch()
    pid, tty = os.forkpty()
    if pid == 0:
        try:
            isolate()
            termios.tcsetwinsize(0, (50, 320))
            os.chdir(home)
            os.environ.update(BACKEND_URL=url, BACKEND_TOKEN=bearer, HISTORY_DB_PATH=str(database), MEMORY_FILE=str(memory),
                              TERM="dumb", COLUMNS="320", NO_COLOR="1", SHOW_WELCOME="false", REPO_INDEX_ENABLED="false",
                              SPEAK_RESPONSES="false", BACKEND_SEND_UPDATES="false", AGENTIC_ENABLED="false")
            sys.path[:0] = [sys.argv[2], "/opt/console-libs"]
            sys.argv = ["arcanos.cli"]
            if not sys.stdin.isatty() or not sys.stdout.isatty():
                raise RuntimeError()
            module = runpy.run_module("arcanos.cli", run_name="__main__", alter_sys=True)
            if pathlib.Path(module["__file__"]).resolve() != pathlib.Path(paths[3]).resolve():
                raise RuntimeError()
            verify(common + ["arcanos.cli.cli", "arcanos.cli_runner", "arcanos.cli.backend_ops", "arcanos.schema"], paths[:3] + paths[4:])
        except BaseException:
            os._exit(1)
        os._exit(0)
    isolate()
    seen = bytearray()
    def prompt(line=None, *, closing=False):
        if line is not None:
            os.write(tty, (line + "\n").encode())
        start = len(seen)
        # An answer can contain the prompt sign too. It ends the output only if nothing follows it.
        while closing or len(seen) == start or not seen.endswith(b"> ") or select.select([tty], [], [], pause / 2)[0]:
            try:
                chunk = os.read(tty, 8192)
            except OSError as error:
                if closing and error.errno == errno.EIO:
                    break
                raise
            if closing and not chunk:
                break
            if not chunk or len(seen) + len(chunk) > 1048576:
                raise RuntimeError()
            seen.extend(chunk)
        return bytes(seen[start:]).decode().replace("\r", "")
    def saved():
        if not memory.exists() and not memory.is_symlink():
            return []
        if memory.is_symlink() or memory.stat().st_size > 1048576:
            raise RuntimeError()
        return json.loads(memory.read_text(encoding="utf8"))["conversations"]
    # A terminal may break a long line. Every word and its place count, blanks and line breaks do not.
    def folded(text):
        return " ".join(text.split())
    expected, rests = [], []
    def without(output, text):
        rests.append(folded(output).replace(folded(text), "", 1))
    try:
        prompt()
        for line in pipe:
            question = json.loads(line)
            output = prompt(question)
            without(output, question)
            jobs = re.findall(r"Use /resume ([0-9a-f-]{36}) to retrieve this answer once\.", output)
            job, = jobs or [None]
            late, limit = False, time.monotonic() + patience
            for _ in range(420 if job else 0):
                output = prompt("/resume " + job)
                # Reading the original job again is safe, whatever the last read ended with.
                if len(saved()) > len(expected) or not ("Backend request is still pending." in output or "Recovery paused: " in output):
                    break
                without(output, "")
                late = time.monotonic() > limit
                if late:
                    break
                time.sleep(pause)
            else:
                if job:
                    raise RuntimeError()
            rows = saved()
            row = rows[-1] if len(rows) == len(expected) + 1 else None
            if row is None and len(rows) != len(expected) or row and row["user"] != question:
                raise RuntimeError()
            if row:
                expected.append(row)
            answer = row["ai"] if row else ""
            if answer.strip():
                shown = folded(output).count(folded(answer))
                if shown != 1:
                    raise RuntimeError()
                # Only the local relay sees the answer. It exports a digest, counts and flags, or what the profile makes public.
                turn = dict(accepted=True, job_id=job, text=answer, tokens=row["tokens"], incomplete="Response incomplete:" in output, shown=shown)
            else:
                # No answer. Keep only the name that the console has for that, and never ask a second time.
                name, = ["stopped waiting"] if late else re.findall(r"^[> ]*(Authentication rejected|Backend unavailable|Generation failed|Invalid configuration"
                    r"|Request rejected|Response incomplete|Response withheld|Result unavailable|Stopped waiting): ", output, re.MULTILINE)
                turn = dict(accepted=job is not None, job_id=job, state=name.lower().replace(" ", "_"), recorded=row is not None)
            without(output, answer)
            print(json.dumps([turn]))
        goodbye = prompt("/exit", closing=True)
        without(goodbye, "")
        if os.waitpid(pid, 0)[1] != 0 or "See you later!" not in goodbye or saved() != expected or database.is_symlink():
            raise RuntimeError()
        answers = [folded(r["ai"]) for r in expected if r["ai"].strip()]
        if any(answer in rest for answer in answers for rest in rests):
            raise RuntimeError()
        messages = []
        if expected:
            with sqlite3.connect(database.as_uri() + "?mode=ro", uri=True) as db:
                messages = db.execute("SELECT role,content FROM messages ORDER BY id LIMIT 65").fetchall()
        if messages != [pair for r in expected for pair in (("user", r["user"]), ("assistant", r["ai"]))]:
            raise RuntimeError()
        # Job-read capabilities are credentials too, even though this run has no provider key.
        def exposed(data):
            return bearer.encode() in data or re.search(rb"v1\.[A-Za-z0-9_-]{43}", data)
        if exposed(seen) or any(p.is_symlink() or (p.is_file() and
                (p.stat().st_size > 4194304 or exposed(p.read_bytes()))) for p in home.rglob("*")):
            raise RuntimeError()
        print(json.dumps(dict(terminal="linux-pty", history=len(answers), auditRows=len(messages))))
    finally:
        os.close(tty)
common = ['arcanos.backend_client', 'arcanos.backend_client.chat', 'arcanos.cli.conversation_failures']
url = 'http://127.0.0.1:' + str(port) + prefix
paths = sys.argv[3:]
print(json.dumps('.'.join(map(str, sys.version_info[:3]))))
with tempfile.TemporaryDirectory() as home:
    os.environ.update(DATA_DIR=home, HOME=home, USERPROFILE=home, LOCALAPPDATA=home)
    if terminal:
        drive_terminal(pathlib.Path(home), *terminal)
        sys.exit(0)
    isolate()
    main = runpy.run_path(sys.argv[1])['main']
    for line in pipe:
        sys.stdin = io.StringIO(line)
        main(sys.argv[2], url)
        verify(common, paths[:3])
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
async function relay(request, response, turn, { origin, token, prefix, signal, answerPath }) {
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
    if (turn.console) {
      // The CLI generates its own session. Inspect it once, then require that exact identity and full context.
      const instanceId = value?.metadata?.instanceId;
      requireHosted(typeof instanceId === 'string' && UUID.test(instanceId), FAILED);
      turn.console.instanceId ??= instanceId;
      turn.expected.metadata = { source: 'daemon', client: 'arcanos-cli', instanceId: turn.console.instanceId };
      turn.expected.sessionId = turn.console.instanceId;
    }
    requireHosted(isDeepStrictEqual(value, turn.expected), FAILED);
    headers['x-request-id'] = id;
    body = JSON.stringify(value);
  } else {
    requireHosted(request.method === 'GET' && turn.jobId && turn.reads < 420
      && request.headers['x-arcanos-job-read-token'] === turn.capability, FAILED);
    headers['x-arcanos-job-read-token'] = turn.capability;
    turn.reads += 1;
  }
  let upstream; let value; let raw; const chunks = []; let bytes = 0;
  try {
    upstream = await fetch(origin + route, { method: request.method, headers, body, redirect: 'error', signal });
    for await (const chunk of upstream.body) {
      bytes += chunk.byteLength;
      requireHosted(bytes <= 1_048_576, FAILED);
      chunks.push(chunk);
    }
    raw = Buffer.concat(chunks);
    value = JSON.parse(raw.toString('utf8'));
  } catch (error) {
    // The console can read an accepted job again. Whether a lost question was accepted, nobody knows.
    requireHosted(turn.console && !signal.aborted && error?.name !== 'HostedContractError', FAILED);
    if (post) turn.terminal = turn.uncertain = true; else turn.lost += 1;
    turn.busy = false;
    return refuseHosted(response, { code: UNCERTAIN }, 502);
  }
  if (post) {
    turn.httpStatus = upstream.status;
    if (upstream.status === 202) {
      requireHosted(UUID.test(value.jobId) && /^v1\.[a-zA-Z0-9_-]{43}$/u.test(value.jobReadToken), FAILED);
      turn.jobId = value.jobId;
      turn.capability = value.jobReadToken;
    } else turn.terminal = true;
  } else if (turn.console && value?.jobId !== turn.jobId) turn.lost += 1; // An error instead of a result. The console keeps the job and reads it again.
  else {
    requireHosted(value.jobId === turn.jobId && ['pending', 'completed', 'failed'].includes(value.status), FAILED);
    turn.jobStatus = value.status;
    turn.terminal = value.status !== 'pending';
    if (value.status === 'completed') {
      turn.presentation = value.result?.presentation;
      turn.answer = answerPath?.reduce((item, key) => item?.[key], value);
    }
  }
  turn.busy = false;
  response.writeHead(upstream.status, { 'content-type': upstream.headers.get('content-type') ?? 'application/json' });
  return response.end(raw);
}

/** The words of a reviewed harmless conversation may be read by everybody who may read the receipt, a credential by nobody. */
export function publishAnswer(text, secrets = []) {
  // Only the beginning can be published. The search goes a little further, so that no secret is cut in two at its end.
  if (CREDENTIAL.test(text.slice(0, 3 * PUBLIC_ANSWER_CHARACTERS)) || secrets.some(secret => text.includes(secret))) return { answer: null, answerWithheld: 'CREDENTIAL' };
  const characters = [...text];
  return { answer: characters.slice(0, PUBLIC_ANSWER_CHARACTERS).join(''), ...(characters.length > PUBLIC_ANSWER_CHARACTERS ? { answerCut: true } : {}) };
}

/** What this process itself saw of one question. Its text and the job capability stay in the container. */
const observeTurn = ({ id }, turn) => ({ id, accepted: Boolean(turn?.jobId), httpStatus: turn?.httpStatus ?? null, jobSha256: turn?.jobId ? sha256(turn.jobId) : null,
  reads: turn?.reads ?? 0, lostReads: turn?.lost ?? 0, jobStatus: turn?.jobStatus ?? null, messages: turn?.submitted ? turn.expected.messages.length : null, state: turn ? 'Unnamed' : 'Not asked',
  answerSha256: null, tokens: null, reduced: null, publicAnswer: null, similarity: null, formKept: null, contextKept: null, exactReply: null });

/** Add how the client ended this question. The controller compares the hashes to ingress. */
function projectTurn(unit, turn, outcome, { profile, mode, rehearsal, token }) {
  const { id } = unit;
  const answered = typeof outcome?.text === 'string' && outcome.text.trim().length > 0;
  requireHosted(turn.submitted && !turn.busy && outcome?.accepted === Boolean(turn.jobId)
    && (!turn.jobId || turn.reads > 0) && (answered
      ? turn.jobStatus === 'completed' && typeof turn.answer === 'string' && !Object.hasOwn(outcome, 'state') && typeof outcome.incomplete === 'boolean'
        && Number.isSafeInteger(outcome.tokens) && outcome.tokens >= 0
      : !Object.hasOwn(outcome, 'text') && typeof outcome.state === 'string' && Object.hasOwn(STATES, outcome.state)
        && (!turn.jobId || outcome.job_id === turn.jobId)), FAILED);
  const row = observeTurn(unit, turn);
  if (!answered) return { ...row, state: STATES[outcome.state], ...(outcome.recorded ? { recorded: true } : {}) };
  Object.assign(row, { state: 'answered', answerSha256: sha256(outcome.text.trim()), tokens: outcome.tokens, reduced: outcome.incomplete, publicAnswer: turn.presentation === 'public-answer-v1',
    ...(profile.evidence.publicAnswers ? publishAnswer(turn.answer, [token, turn.capability]) : {}) });
  // Nobody has reviewed the words of a real answer, so there is nothing to compare them with.
  if (mode === 'paid') return row;
  const reply = Object.values(profile.synthetic.replies).find(item => item.byUnit).byUnit[id];
  const context = profile.synthetic.contextUnit;
  const normalize = text => text.split('\n').map(line => line.trim()).filter(Boolean).join('\n');
  return Object.assign(row, { similarity: similarity(reply, outcome.text), formKept: keepsForm(reply, outcome.text),
    contextKept: context?.unit !== id || !outcome.text.includes(context.otherwise),
    exactReply: rehearsal === 'maximum' ? normalize(outcome.text).endsWith(normalize(reply)) : normalize(outcome.text) === normalize(reply) });
}

/** A launcher may serve profiles without this fixture. No Python or candidate code runs for those. */
export function startHostedPythonClient({ directory, user, origin = INGRESS, testTerminal = false }) {
  requireHosted(origin === INGRESS || /^http:\/\/127\.0\.0\.1:[1-9][0-9]{1,4}$/u.test(origin), 'LIVE_VALIDATION_HOSTED_ORIGIN_INVALID');
  const files = Object.values(PYTHON_CLIENT_FILES).map(name => path.join(directory, name));
  if (!files.every(file => existsSync(file) && realpathSync(file) === file)) {
    return { run: async () => { throw new HostedContractError(MISSING); }, stop() {} };
  }
  requireHosted((origin !== INGRESS && process.getuid?.() !== 0) || (user?.uid > 0 && user.gid > 0), FAILED);
  const runtime = Object.fromEntries(Object.keys(PYTHON_CLIENT_FILES).map((key, i) => [key, sha256(readFileSync(files[i]))]));
  const windows = process.platform === 'win32';
  const child = spawn(windows ? 'python.exe' : '/usr/bin/python3', ['-I', '-B', '-u', '-X', 'utf8', '-c', BOOTSTRAP, files[0],
    path.join(directory, 'daemon-python'), ...files.slice(1, 4), ...files.slice(5)], { windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'],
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
  async function run({ profile, token, signal, mode = 'rehearsal', rehearsal = null }) {
    requireHosted(!used && !lifetime.signal.aborted, 'LIVE_VALIDATION_RUN_REPLAY_FORBIDDEN');
    const paid = mode === 'paid'; const realConsole = origin === INGRESS || testTerminal;
    requireHosted(profile.rehearsalDriver === 'railway-python' && allowsRemoteClient(profile, mode) && /^[A-Za-z0-9_-]{43}$/u.test(token)
      // A paid run without the real console would pay for less than it claims.
      && (paid ? rehearsal === null && realConsole : hostedRehearsalKindsOf(profile).includes(rehearsal))
      // The transport fixture gives up on an answer after twenty seconds, long before the backend does.
      && !(rehearsal === 'failures' && Object.values(profile.synthetic.failures).some(failure => failure.timeout)), FAILED);
    used = true;
    const deadline = AbortSignal.any([lifetime.signal, AbortSignal.timeout(170_000), ...(signal ? [signal] : [])]);
    deadline.addEventListener('abort', stop, { once: true });
    const prefix = '/' + hostedSecret();
    const network = { observed: 0, denied: 0 };
    const { answerPath } = profile.ingress.routes.find(route => route.answerPath) ?? {};
    const units = []; const answers = {}; const consoleSession = {}; const sessionId = randomUUID();
    let turn; let server; let python; let current;
    const evidence = () => ({ id: 'railway-python', providerKeyConfigured: false, runtime: { ...runtime, python }, network, session: sha256(consoleSession.instanceId ?? sessionId), units });
    try {
      deadline.throwIfAborted();
      server = await listenHosted(async (request, response) => {
        network.observed += 1;
        try { await relay(request, response, turn, { origin, token, prefix, signal: deadline, answerPath }); }
        catch { network.denied += 1; throw new HostedContractError(FAILED); }
      }, { host: '127.0.0.1', port: 0 });
      const output = results(child.stdout);
      const terminal = paid || rehearsal === 'normal' && realConsole;
      // A real answer takes seconds, so ask for it less often. Each question gets as long as the backend may work on it, and some seconds more.
      const patience = Math.ceil(Number(profile.candidate.environment.GPT_ROUTE_HARD_TIMEOUT_MS ?? 60_000) / 1_000) + 15;
      child.stdin.write(JSON.stringify([server.port, prefix, user?.uid ?? null, user?.gid ?? null, terminal ? [paid ? 0.5 : 0.1, patience] : null]) + '\n');
      const version = (await output.next()).value;
      requireHosted(typeof version === 'string' && /^3\.\d{2}\.\d+$/u.test(version), FAILED);
      python = version;
      const history = []; let recorded = 0;
      for (const unit of profile.fixture.units) {
        // A rehearsal goes on and shows how a closed run is reported. A paid one asks nothing that builds on a missing answer.
        if (paid && units.length > 0 && units.at(-1).state !== 'answered') { units.push(observeTurn(unit)); continue; }
        const messages = [...history, { role: 'user', content: unit.prompt }];
        const metadata = { instanceId: sessionId };
        current = unit;
        turn = { expected: { action: 'query', prompt: unit.prompt, messages }, reads: 0, lost: 0 };
        if (terminal) turn.console = consoleSession;
        else Object.assign(turn.expected, { metadata, sessionId, executionMode: 'async' });
        child.stdin.write(JSON.stringify(terminal ? unit.prompt : [{ messages, metadata, jobBacked: true }]) + '\n');
        const values = (await output.next()).value;
        requireHosted(Array.isArray(values) && values.length === 1 && network.denied === 0, FAILED);
        const [outcome] = values;
        // The console prints no presentation, and the fixture prints what it received. In both cases the relay has seen the real one.
        if (terminal) requireHosted((outcome?.job_id ?? undefined) === turn.jobId && (!Object.hasOwn(outcome, 'text') || outcome.shown === 1 && turn.presentation === 'public-answer-v1'), FAILED);
        else requireHosted(!Object.hasOwn(outcome ?? {}, 'text') || outcome.presentation === turn.presentation, FAILED);
        const row = projectTurn(unit, turn, outcome, { profile, mode, rehearsal, token });
        if (terminal && row.state === 'answered') row.shown = outcome.shown;
        units.push(row); recorded += row.state === 'answered' || row.recorded ? 1 : 0;
        requireHosted(!turn.uncertain, UNCERTAIN);
        if (row.state === 'answered') { history.push(messages.at(-1), { role: 'assistant', content: outcome.text }); answers[unit.id] = turn.answer; }
        turn = null;
      }
      child.stdin.end();
      const proof = terminal ? (await output.next()).value : null;
      if (terminal) requireHosted(isDeepStrictEqual(proof, { terminal: 'linux-pty', history: Object.keys(answers).length, auditRows: 2 * recorded }), FAILED);
      requireHosted((await output.next()).done && (await exit) === 0 && !deadline.aborted && network.denied === 0, FAILED);
      const describe = CONVERSATIONS[profile.acceptance.evaluator];
      return { ...evidence(), completed: true, gracefulExit: true, ...(describe ? { conversation: describe(answers) } : {}),
        ...(terminal ? { console: proof, credentialOnScreen: false, credentialInFiles: false } : {}) };
    } catch (error) {
      const code = signal?.aborted ? 'LIVE_VALIDATION_CANCELLED' : paid && hostedCode(error) === UNCERTAIN ? UNCERTAIN : FAILED;
      // Money may be gone. Whatever is known by now must not get lost together with the client.
      if (paid && turn?.submitted && units.at(-1)?.id !== current.id) {
        units.push({ ...observeTurn(current, turn), ...(profile.evidence.publicAnswers && typeof turn.answer === 'string' ? publishAnswer(turn.answer, [token, turn.capability]) : {}) });
      }
      if (paid && units.length > 0) return { ...evidence(), completed: false, gracefulExit: false, failureCode: code };
      throw new HostedContractError(code);
    }
    finally { deadline.removeEventListener('abort', stop); stop(); await server?.close(); }
  }
  return Object.freeze({ run, stop });
}
