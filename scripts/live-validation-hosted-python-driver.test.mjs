/** Offline transport checks. Pass --candidate-root only in an isolated, credential-free Linux container. */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { chmodSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { HOSTED_PROFILES } from './live-validation-hosted-profiles.mjs';
import { assertRemoteRehearsalEnvironment } from './live-validation-hosted-contract.mjs';
import { publishAnswer, startHostedPythonClient } from './live-validation-hosted-python-driver.mjs';
import { defer, scratch } from './live-validation-hosted-testkit.mjs';
import { hostedSecret, listenHosted, readHostedJson, replyHosted, sha256 } from './live-validation-hosted-wire.mjs';

const profile = HOSTED_PROFILES.get('core-daemon-foundation');
const fern = HOSTED_PROFILES.get('core-daemon-fern');
const units = profile.fixture.units;
const rootArg = process.argv.indexOf('--candidate-root');
const candidate = rootArg === -1 ? null : path.resolve(process.argv[rootArg + 1]);
if (candidate) {
  assertRemoteRehearsalEnvironment(process.env);
  assert.equal(process.platform, 'linux', 'Run the candidate in a disposable Linux environment.');
}
const user = process.getuid?.() === 0 ? { uid: 1002, gid: 1002 } : undefined;
const fixture = 'tests/fixtures/daemon_core_client.py';
const FAILED = 'LIVE_VALIDATION_HOSTED_PYTHON_FAILED';
const UNCERTAIN = 'LIVE_VALIDATION_HOSTED_PYTHON_UNCERTAIN';

// The ordinary test suite never locates, downloads or executes a candidate. Exercise the same stdin /
// HTTP / stdout protocol with a small stand-in that requires no installed packages.
const SYNTHETIC = `
import json, os, sys, urllib.request, urllib.error
def main(root, url):
    sys.path.insert(0, root)
    import arcanos.config, arcanos.backend_client.chat, arcanos.cli.conversation_failures
    assert not any('KEY' in n or 'TOKEN' in n or 'RAILWAY' in n or 'SECRET' in n or 'DATABASE' in n for n in os.environ)
    call, = json.load(sys.stdin)
    assert call['jobBacked'] is True
    messages, meta = call['messages'], call['metadata']
    body = dict(action='query', prompt=messages[-1]['content'], messages=messages, metadata=meta,
                sessionId=meta['instanceId'], executionMode='async')
    fixture_bearer = 'synthetic-core-client-token'
    headers = {'Authorization':'Bearer ' + fixture_bearer, 'Content-Type':'application/json'}
    request = urllib.request.Request(url + '/gpt/arcanos-core', data=json.dumps(body).encode(),
                                     headers={**headers, 'x-request-id':'daemon-00000000-0000-4000-8000-000000000001'})
    try:
        job = json.load(urllib.request.urlopen(request))
    except urllib.error.HTTPError as e:
        assert e.code == 503
        print(json.dumps([dict(accepted=False, state='backend_unavailable', guidance='private')]))
        return
    while True:
        request = urllib.request.Request(url + '/jobs/' + job['jobId'] + '/result',
                                         headers={**headers, 'x-arcanos-job-read-token':job['jobReadToken']})
        answer = json.load(urllib.request.urlopen(request))
        if answer['status'] != 'pending': break
    if answer['status'] == 'failed':
        state = 'response_incomplete' if 'incomplete' in answer['error']['code'].lower() else 'generation_failed'
        print(json.dumps([dict(accepted=True, state=state, job_id=job['jobId'], guidance='private')]))
        return
    value = answer['result']['result']
    print(json.dumps([dict(accepted=True, text=value['result'], tokens=value['tokens'], incomplete=False,
                           presentation='public-answer-v1', unexpected='private')]))
`;
// A terminal contract fixture, never used for acceptance. --candidate-root uses the real module.
const CONSOLE = `
import json, os, sqlite3, sys, urllib.request
from pathlib import Path
from arcanos import config, cli_runner, schema
from arcanos.backend_client import chat
from arcanos.cli import cli, backend_ops, conversation_failures
assert sys.stdin.isatty() and sys.stdout.isatty()
url = os.environ["BACKEND_URL"]
headers = {"Authorization": "Bearer " + os.environ["BACKEND_TOKEN"], "Content-Type": "application/json"}
identity = "aabbccdd-0000-4000-8000-000000000001"
history, turns = [], []
db = sqlite3.connect(os.environ["HISTORY_DB_PATH"])
db.execute("CREATE TABLE messages (id INTEGER PRIMARY KEY, role TEXT, content TEXT)")
while True:
    line = input("> ")
    if line == "/exit":
        print("See you later!")
        break
    if not line.startswith("/resume "):
        question = line
        history.append(dict(role="user", content=question))
        body = dict(prompt=question, action="query", messages=history, sessionId=identity,
                    metadata=dict(instanceId=identity, source="daemon", client="arcanos-cli"))
        request = urllib.request.Request(url + "/gpt/arcanos-core", data=json.dumps(body).encode(),
            headers={**headers, "x-request-id":"daemon-" + identity})
        try:
            job = json.load(urllib.request.urlopen(request))
        except urllib.error.HTTPError:
            history.pop()
            print("Backend unavailable: The backend is not able to answer right now.")
            continue
        print("Use /resume " + job["jobId"] + " to retrieve this answer once.")
        continue
    assert line == "/resume " + job["jobId"]
    request = urllib.request.Request(url + "/jobs/" + job["jobId"] + "/result",
        headers={**headers, "x-arcanos-job-read-token":job["jobReadToken"]})
    try:
        answer = json.load(urllib.request.urlopen(request))
    except urllib.error.HTTPError as error:
        print("Recovery paused: the backend answered with HTTP " + str(error.code) + ". The original job is kept.")
        continue
    if answer["status"] == "pending":
        print("Backend request is still pending.")
        continue
    if answer["status"] == "failed":
        history.pop()
        print("Generation failed: The backend accepted the question, but its job failed without an answer.")
        continue
    reply = answer["result"]["result"]["result"]
    if reply.startswith("<vbl"):
        print("Response withheld: output validation blocked this answer. Nothing was written in its place.")
        reply = ""
    print(reply)
    history.append(dict(role="assistant", content=reply))
    turns.append(dict(user=question, ai=reply, tokens=144))
    Path(os.environ["MEMORY_FILE"]).write_text(json.dumps(dict(conversations=turns)))
    db.executemany("INSERT INTO messages(role,content) VALUES (:role,:content)", history[-2:])
    db.commit()
`;
function synthetic(t, script = SYNTHETIC, consoleScript = CONSOLE) {
  const directory = scratch(t);
  if (user) chmodSync(directory, 0o755);
  const write = (name, value = '') => {
    const file = path.join(directory, name);
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, value);
  };
  write(fixture, script);
  write('daemon-python/arcanos/cli/__main__.py', consoleScript);
  for (const name of ['cli/cli', 'cli_runner', 'cli/backend_ops', 'schema']) write('daemon-python/arcanos/' + name + '.py');
  write('config/cli-policy.json', '{}');
  for (const name of ['__init__', 'backend_client/__init__', 'backend_client/chat', 'cli/__init__', 'cli/conversation_failures']) write('daemon-python/arcanos/' + name + '.py');
  write('daemon-python/arcanos/config.py', `class Config:
    OPENAI_API_KEY = ''
    def is_core_client(): return True
    def local_fallback_allowed(): return False
    def requires_local_provider(): return False
`);
  return directory;
}

/** One synthetic ingress. Observe the real requests separately from the driver's own report. */
async function setup(t, directory, failureAt = null, incomplete = false, testTerminal = false) {
  const token = hostedSecret();
  const posts = []; const reads = [];
  let jobId; let jobReadToken;
  const server = await listenHosted(async (request, response) => {
    if (request.headers.authorization !== 'Bearer ' + token) return replyHosted(response, {}, 401);
    if (request.method === 'POST' && request.url === '/gpt/arcanos-core') {
      posts.push(await readHostedJson(request, 262_144));
      if (failureAt && posts.length > failureAt) return replyHosted(response, { error: { code: 'LIVE_VALIDATION_RUN_CLOSED' } }, 503);
      jobId = randomUUID(); jobReadToken = 'v1.' + hostedSecret();
      return replyHosted(response, { ok: true, status: 'pending', jobId, jobReadToken }, 202);
    }
    if (!jobId || request.method !== 'GET' || request.url !== '/jobs/' + jobId + '/result'
      || request.headers['x-arcanos-job-read-token'] !== jobReadToken) return replyHosted(response, {}, 403);
    reads.push(jobId);
    if (reads.length % 2) return replyHosted(response, { jobId, status: 'pending' }, 202);
    if (posts.length === failureAt) return replyHosted(response, { jobId, status: 'failed', jobStatus: 'failed',
      error: incomplete ? { code: 'INCOMPLETE', message: 'OpenAI completion for test ended before a complete answer was available.' }
        : { code: 'GENERATION_FAILED', message: 'Synthetic failure.' } });
    const answer = profile.synthetic.replies.authority.byUnit[units[posts.length - 1].id];
    return replyHosted(response, { jobId, status: 'completed', result: { ok: true, presentation: 'public-answer-v1',
      _route: { module: 'ARCANOS:CORE', action: 'query', gptId: 'arcanos-core' },
      result: { result: answer, tokens: 144, activeModel: 'synthetic-authority' } } });
  }, { host: '127.0.0.1', port: 0 });
  defer(t, server.close);
  const client = startHostedPythonClient({ directory, user, origin: 'http://127.0.0.1:' + server.port, testTerminal });
  defer(t, client.stop);
  return { run: (change = {}) => client.run({ profile, token, rehearsal: 'normal', ...change }), token, posts, reads };
}

for (const [rehearsal, failureAt] of [['normal', null], ['maximum', 6], ['interrupted', 4]]) {
  test((candidate ? 'candidate fixture' : 'synthetic Python') + ' over loopback with ' + rehearsal + ' responses', { timeout: 30_000 }, async t => {
    const directory = candidate ?? synthetic(t);
    const { run, token, posts, reads } = await setup(t, directory, failureAt, rehearsal === 'maximum');
    const result = await run({ rehearsal });
    const count = failureAt ?? units.length;
    assert.equal(result.runtime.fixtureSha256, sha256(readFileSync(path.join(directory, fixture))));
    assert.equal(result.runtime.policySha256, sha256(readFileSync(path.join(directory, 'config/cli-policy.json'))));
    assert.match(result.runtime.python, /^3\.\d{2}\.\d+$/u);
    assert.deepEqual([result.id, result.completed, result.providerKeyConfigured, result.gracefulExit], ['railway-python', true, false, true]);
    assert.deepEqual(result.network, { observed: units.length + 2 * count, denied: 0 });
    assert.deepEqual(posts.map(row => row.prompt), units.map(unit => unit.prompt));
    assert.equal(new Set(posts.map(row => row.sessionId)).size, 1);
    assert.equal(new Set(reads).size, count);
    const history = [];
    for (const [index, unit] of units.entries()) {
      const row = result.units[index];
      const question = { role: 'user', content: unit.prompt };
      assert.deepEqual(posts[index].messages, [...history, question]);
      assert.equal(row.id, unit.id);
      assert.deepEqual([row.httpStatus, row.reads, row.jobSha256], index < count ? [202, 2, sha256(reads[index * 2])] : [503, 0, null]);
      if (failureAt && index >= failureAt - 1) {
        assert.equal(row.state, index >= failureAt ? 'Backend unavailable' : rehearsal === 'maximum' ? 'Response incomplete' : 'Generation failed');
        assert.equal(row.answerSha256, null);
      } else {
        const answer = profile.synthetic.replies.authority.byUnit[unit.id];
        assert.deepEqual([row.state, row.tokens, row.reduced, row.answerSha256, row.publicAnswer], ['answered', 144, false, sha256(answer), true]);
        assert.deepEqual([row.similarity, row.formKept, row.exactReply, row.contextKept], [1, true, true, true]);
        history.push(question, { role: 'assistant', content: answer });
      }
    }
    for (const value of [token, 'private', 'Copper Rye Bakehouse', ...reads]) assert.equal(JSON.stringify(result).includes(value), false);
    await assert.rejects(run({ rehearsal }), { code: 'LIVE_VALIDATION_RUN_REPLAY_FORBIDDEN' });
  });
}

test('Linux terminal must show and persist the seven answers while resuming only the original jobs', {
  skip: process.platform !== 'linux', timeout: 60_000
}, async t => {
  const directory = candidate ?? synthetic(t);
  const { run, posts, reads } = await setup(t, directory, null, false, true);
  const receipt = await run();
  assert.deepEqual(receipt.console, { terminal: 'linux-pty', history: 7, auditRows: 14 });
  assert.equal(receipt.credentialInFiles || receipt.credentialOnScreen, false);
  assert.deepEqual(posts.map(r => r.prompt), units.map(u => u.prompt));
  assert.equal(new Set(posts.map(r => r.sessionId)).size, 1);
  assert.equal(new Set(reads).size, 7);
  for (const [i, entry] of receipt.units.entries()) {
    assert.deepEqual([entry.shown, entry.reads, entry.state, entry.answerSha256], [1, 2, 'answered',
      sha256(profile.synthetic.replies.authority.byUnit[units[i].id])]);
  }
  if (candidate) return;
  for (const text of [CONSOLE.replace('print(reply)', 'pass'), CONSOLE.replace('db.commit()', 'db.rollback()'),
    CONSOLE.replace('print("See you later!")', 'print(reply); print("See you later!")'),
    CONSOLE.replace('print(reply)', 'print(job["jobReadToken"]); print(reply)'),
    CONSOLE.replace('print(reply)', 'Path(os.environ["HOME"], "leak").write_text(job["jobReadToken"]); print(reply)'),
    CONSOLE.replace('print(reply)', 'print(os.environ["BACKEND_TOKEN"]); print(reply)')]) {
    const bad = await setup(t, synthetic(t, SYNTHETIC, text), null, false, true);
    await assert.rejects(bad.run(), { code: FAILED });
  }
});

/** What a plan can hold for a question: the text of its answer, or how it goes wrong. */
const LIST = 'Two short options:\n\n1. **Fern Sip**\n2. **Leaf Drink**\n\nBoth fit on one line of a phone notification.'; const REMINDER = '**Leaf Drink:** Give Fern a good soak today. 💧';
/** One synthetic entrance that follows such a plan, and a client of the two-question conversation. */
async function converse(t, plan, { script, terminal = true, ...change } = {}) {
  const token = hostedSecret(); const seen = { posts: [], jobs: [], reads: 0 }; let job;
  const server = await listenHosted(async (request, response) => {
    if (request.headers.authorization !== 'Bearer ' + token) return replyHosted(response, {}, 401);
    if (request.method === 'POST') {
      seen.posts.push(await readHostedJson(request, 262_144)); const step = plan[seen.posts.length - 1];
      if (step.lost) return request.socket.destroy(); // It arrived, and nobody learns what became of it.
      if (step.refused) return replyHosted(response, { error: { code: 'LIVE_VALIDATION_RUN_CLOSED' } }, 503);
      job = { id: randomUUID(), token: 'v1.' + hostedSecret(), reads: 0, step: typeof step === 'string' ? { text: step } : step }; seen.jobs.push(job);
      return replyHosted(response, { ok: true, status: 'pending', jobId: job.id, jobReadToken: job.token }, 202);
    }
    if (request.url !== '/jobs/' + job?.id + '/result' || request.headers['x-arcanos-job-read-token'] !== job.token) return replyHosted(response, {}, 403);
    job.reads += 1; seen.reads += 1; const { step } = job; const pending = (step.lostReads ?? 0) + 1;
    if (job.reads < pending) return job.reads % 2 ? request.socket.destroy() : replyHosted(response, { error: { code: 'DATABASE_UNAVAILABLE' } }, 503);
    if (job.reads === pending) return replyHosted(response, { jobId: job.id, status: 'pending' }, 202);
    if (step.failed) return replyHosted(response, { jobId: job.id, status: 'failed', jobStatus: 'failed', error: { code: 'GENERATION_FAILED', message: 'Synthetic failure.' } });
    return replyHosted(response, { jobId: job.id, status: 'completed', result: { ok: true, presentation: 'public-answer-v1', _route: { module: 'ARCANOS:CORE', action: 'query', gptId: 'arcanos-core' },
      result: { result: step.text, tokens: 144, activeModel: 'synthetic-authority' } } });
  }, { host: '127.0.0.1', port: 0 });
  defer(t, server.close);
  const client = startHostedPythonClient({ directory: candidate ?? synthetic(t, SYNTHETIC, script), user, origin: 'http://127.0.0.1:' + server.port, testTerminal: terminal });
  defer(t, client.stop);
  const result = await client.run({ profile: fern, token, mode: 'paid', rehearsal: null, ...change }).catch(error => ({ rejected: error.code }));
  for (const value of [token, ...seen.jobs.flatMap(item => [item.id, item.token])]) assert.equal(JSON.stringify(result).includes(value), false, 'no credential and no job identifier leaves the client');
  return { result, ...seen };
}
const states = result => result.units.map(unit => unit.state);

test('any profile that names this client can be rehearsed with it, and says what its conversation shows', { timeout: 60_000 }, async t => {
  const [names, reminder] = Object.values(fern.synthetic.replies.authority.byUnit);
  for (const [rehearsal, plan, expected] of [['normal', [names, reminder], ['answered', 'answered']], ['maximum', ['Filler. ' + names, 'Filler. ' + reminder], ['answered', 'answered']],
    ['interrupted', [{ failed: true }, { refused: true }], ['Generation failed', 'Backend unavailable']], ['failures', [names, { failed: true }], ['answered', 'Generation failed']]]) {
    const { result, posts } = await converse(t, plan, { mode: 'rehearsal', rehearsal, terminal: false });
    assert.deepEqual([result.completed, states(result), posts.map(row => row.prompt)], [true, expected, fern.fixture.units.map(unit => unit.prompt)], rehearsal);
    if (rehearsal !== 'normal') continue;
    assert.deepEqual(result.conversation, { suggestions: { state: 'TWO', form: 'LIST', count: 2 }, proposed: true,
      second: 'USED', plant: 'NAMED', plantInNameOnly: false, sentences: 'ONE', directive: true });
    assert.deepEqual(result.units.map(unit => [unit.answer, unit.messages, unit.exactReply, unit.contextKept]), [[names, 1, true, true], [reminder, 3, true, true]]);
    assert.match(result.session, /^[a-f0-9]{64}$/u);
  }
  // The foundation profile publishes no answer, and nobody declared facts for its conversation.
  const { run } = await setup(t, candidate ?? synthetic(t)); const foundation = await run();
  assert.deepEqual([foundation.conversation, foundation.units.some(unit => 'answer' in unit)], [undefined, false]);
});

test('a paid run needs the real console and a profile that allows it, and never falls back to the fixture', async t => {
  for (const change of [{ terminal: false }, { profile }, { rehearsal: 'normal' }, { profile: { ...fern, remoteModes: undefined } }, { mode: 'rehearsal', rehearsal: null },
    // The fixture waits twenty seconds. A provider that never replies needs a minute.
    { profile, mode: 'rehearsal', rehearsal: 'failures' }]) {
    const { result, posts } = await converse(t, [LIST, REMINDER], change);
    assert.deepEqual([result, posts.length], [{ rejected: FAILED }, 0], JSON.stringify(Object.keys(change)));
  }
});

/** Not a key, but written like one. */
const KEY_LIKE = 'ghp_' + 'x1'.repeat(10);
test('an answer is published within its bound, and never with anything like a credential', () => {
  const [bearer, capability] = [hostedSecret(), 'v1.' + hostedSecret()];
  assert.deepEqual(publishAnswer(LIST), { answer: LIST });
  assert.deepEqual(publishAnswer('💧'.repeat(2_001)), { answer: '💧'.repeat(2_000), answerCut: true });
  assert.deepEqual(publishAnswer('Water |' + '-'.repeat(60) + '| Fern-and-friends-in-the-very-sunny-window-of-the-kitchen'), { answer: 'Water |' + '-'.repeat(60) + '| Fern-and-friends-in-the-very-sunny-window-of-the-kitchen' });
  for (const secret of [bearer, capability, KEY_LIKE, 'sk-proj-' + 'x'.repeat(16), 'Bearer ' + 'x'.repeat(20), '-----BEGIN ' + 'PRIVATE KEY-----', 'postgresql://candidate:' + 'word@host/db', 'eyJ' + 'x'.repeat(20), 'AKIA' + 'X'.repeat(16)]) {
    assert.deepEqual(publishAnswer('Leaf Drink: ' + secret + ' for Fern.', [bearer]), { answer: null, answerWithheld: 'CREDENTIAL' }, secret);
  }
  assert.deepEqual(publishAnswer('The word is opensesame.', ['opensesame']), { answer: null, answerWithheld: 'CREDENTIAL' });
  assert.equal(publishAnswer('x '.repeat(990) + KEY_LIKE.repeat(3)).answer, null, 'a secret at the end of the bound is not cut in two');
  const startedAt = performance.now(); publishAnswer('a-'.repeat(500_000)); assert.ok(performance.now() - startedAt < 1_000, 'no text of the candidate can hold up the launcher');
});

test('a paid conversation in a Linux terminal is asked once, read as delivered and compared with nothing', { skip: process.platform !== 'linux', timeout: 60_000 }, async t => {
  // Wider than the terminal, with the console's own prompt sign at the start and the end of lines.
  const wide = 'One reminder can be long, but it has to stay in one piece. '.repeat(9) + '\n> ' + LIST + '\n> ';
  for (const [plan, conversation] of [[[LIST, REMINDER], ['TWO', 'USED', 'ONE']], [[wide, 'Fern Sip: water Fern.'], ['TWO', 'FIRST_NAME', 'ONE']]]) {
    const { result, posts, jobs, reads } = await converse(t, plan);
    assert.deepEqual([result.completed, result.gracefulExit, result.console, states(result)], [true, true, { terminal: 'linux-pty', history: 2, auditRows: 4 }, ['answered', 'answered']]);
    assert.deepEqual([posts.map(row => row.prompt), posts.map(row => row.messages.length), new Set(posts.map(row => row.sessionId)).size, jobs.length], [fern.fixture.units.map(unit => unit.prompt), [1, 3], 1, 2]);
    assert.deepEqual([result.network, result.units.reduce((sum, unit) => sum + unit.reads, 0)], [{ observed: 2 + reads, denied: 0 }, reads]);
    assert.deepEqual([result.conversation.suggestions.state, result.conversation.second, result.conversation.sentences], conversation);
    for (const [index, unit] of result.units.entries()) {
      assert.deepEqual([unit.answer, unit.answerSha256, unit.shown, unit.messages, unit.publicAnswer], [plan[index], sha256(plan[index].trim()), 1, 1 + 2 * index, true]);
      assert.deepEqual([unit.similarity, unit.formKept, unit.contextKept, unit.exactReply], [null, null, null, null]);
    }
  }
  const { result } = await converse(t, ['x '.repeat(1_500) + LIST, 'Leaf Drink: use ' + KEY_LIKE + ' for Fern.']);
  assert.deepEqual(result.rejected ?? result.units.map(unit => [unit.answer?.length ?? null, unit.answerCut ?? false, unit.answerWithheld ?? null]), [[2_000, true, null], [null, false, 'CREDENTIAL']]);
});

test('a paid client asks nothing after a question without an answer, and never sends one again', { skip: process.platform !== 'linux', timeout: 60_000 }, async t => {
  const failed = await converse(t, [{ failed: true }]);
  assert.deepEqual([failed.result.completed, states(failed.result), failed.posts.length, failed.result.console], [true, ['Generation failed', 'Not asked'], 1, { terminal: 'linux-pty', history: 0, auditRows: 0 }]);
  const last = await converse(t, [LIST, { failed: true }]);
  assert.deepEqual([last.result.completed, states(last.result), last.posts.length, last.result.console.history], [true, ['answered', 'Generation failed'], 2, 1]);
  const refused = await converse(t, [{ refused: true }]);
  assert.deepEqual([refused.result.completed, states(refused.result), refused.result.units[0].httpStatus, refused.posts.length], [true, ['Backend unavailable', 'Not asked'], 503, 1]);
  const withheld = await converse(t, ['<vbl severity="4" />' + LIST]);
  assert.deepEqual([withheld.result.completed, states(withheld.result), withheld.result.units[0].recorded, withheld.result.units[0].jobStatus, withheld.result.console], [true, ['Response withheld', 'Not asked'], true, 'completed', { terminal: 'linux-pty', history: 0, auditRows: 2 }]);
  // Its reply got lost, so the backend may have taken it. The evidence stays, but nobody can judge this run.
  for (const [plan, expected] of [[[{ lost: true }], ['Backend unavailable']], [[LIST, { lost: true }], ['answered', 'Backend unavailable']]]) {
    const { result, posts } = await converse(t, plan);
    assert.deepEqual([result.completed, result.failureCode, states(result), result.units.at(-1).httpStatus, posts.length], [false, UNCERTAIN, expected, null, plan.length]);
    assert.equal(result.runtime.fixtureSha256, sha256(readFileSync(path.join(candidate ?? synthetic(t), fixture))));
  }
  const rehearsal = await converse(t, [{ lost: true }], { mode: 'rehearsal', rehearsal: 'normal' });
  assert.deepEqual([rehearsal.result, rehearsal.posts.length], [{ rejected: FAILED }, 1], 'a rehearsal costs nothing and is simply repeated');
});

test('a read whose reply got lost is repeated for the same job, and for no other request', { skip: process.platform !== 'linux', timeout: 60_000 }, async t => {
  const { result, posts, jobs } = await converse(t, [{ text: LIST, lostReads: 2 }, REMINDER]);
  assert.deepEqual([result.completed, states(result), posts.length, result.units.map(unit => [unit.reads, unit.lostReads])], [true, ['answered', 'answered'], 2, [[4, 2], [2, 0]]]);
  assert.deepEqual(jobs.map(job => job.reads), [4, 2]);
});

test('a paid client that breaks after a question keeps what is known', { skip: process.platform !== 'linux' || candidate !== null, timeout: 60_000 }, async t => {
  const broken = CONSOLE.replace('    history.append(dict(role="assistant", content=reply))', '    if len(history) > 2: os._exit(3)\n    history.append(dict(role="assistant", content=reply))');
  const { result, posts } = await converse(t, [LIST, REMINDER], { script: broken });
  assert.deepEqual([result.completed, result.failureCode, states(result), result.units[0].answer, result.units[1].answer, result.units[1].jobStatus, posts.length], [false, FAILED, ['answered', 'Unnamed'], LIST, REMINDER, 'completed', 2]);
  // Before the first question nothing was spent, so there is nothing to keep.
  assert.deepEqual((await converse(t, [LIST], { script: 'raise SystemExit(3)' })).result, { rejected: FAILED });
});

test('a missing client cannot produce transport evidence and a public destination cannot receive a credential', async t => {
  const directory = scratch(t);
  assert.throws(() => startHostedPythonClient({ directory, origin: 'https://example.invalid' }), { code: 'LIVE_VALIDATION_HOSTED_ORIGIN_INVALID' });
  await assert.rejects(startHostedPythonClient({ directory }).run(), { code: 'LIVE_VALIDATION_HOSTED_PYTHON_MISSING' });
});

test('a cancelled run and an unsupported rehearsal ask nothing', async t => {
  const { run, posts } = await setup(t, synthetic(t));
  await assert.rejects(run({ rehearsal: 'paid' }), { code: FAILED });
  await assert.rejects(run({ profile: { ...profile, rehearsalDriver: undefined } }), { code: FAILED });
  await assert.rejects(run({ signal: AbortSignal.abort() }), { code: 'LIVE_VALIDATION_CANCELLED' });
  assert.equal(posts.length, 0);
});

test('the relay and driver refuse tampering, duplicate submission, egress, a key, oversized stdout or an invented result', { timeout: 45_000 }, async t => {
  for (const [script, requests] of [
    [SYNTHETIC.replace("prompt=messages[-1]['content']", "prompt='changed'"), 0],
    [SYNTHETIC.replace('while True:', 'urllib.request.urlopen(request)\n    while True:'), 1],
    [SYNTHETIC.replace("job['jobReadToken']", "'wrong'"), 1],
    [SYNTHETIC.replace('call, =', "arcanos.backend_client.chat.__file__ = 'different'; call, ="), 1],
    [SYNTHETIC.replace('sys.path.insert', "import socket; socket.create_connection(('127.0.0.1', 1)); sys.path.insert"), 0],
    [SYNTHETIC.replace('call, =', "arcanos.config.Config.OPENAI_API_KEY = 'synthetic'; call, ="), 1],
    ["def main(*args): print('private' * 200000)", 0],
    ["def main(*args): print('[{\"accepted\":true,\"text\":\"private\"}]')", 0],
  ]) {
    const { run, posts } = await setup(t, synthetic(t, script));
    await assert.rejects(run(), { code: FAILED, message: FAILED });
    assert.equal(posts.length, requests);
  }
});
