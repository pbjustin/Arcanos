/** Offline transport checks. Pass --candidate-root only in an isolated, credential-free Linux container. */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { chmodSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { HOSTED_PROFILES } from './live-validation-hosted-profiles.mjs';
import { assertRemoteRehearsalEnvironment } from './live-validation-hosted-contract.mjs';
import { startHostedPythonClient } from './live-validation-hosted-python-driver.mjs';
import { defer, scratch } from './live-validation-hosted-testkit.mjs';
import { hostedSecret, listenHosted, readHostedJson, replyHosted, sha256 } from './live-validation-hosted-wire.mjs';

const profile = HOSTED_PROFILES.get('core-daemon-foundation');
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
        job = json.load(urllib.request.urlopen(request))
        print("Use /resume " + job["jobId"] + " to retrieve this answer once.")
        continue
    assert line == "/resume " + job["jobId"]
    request = urllib.request.Request(url + "/jobs/" + job["jobId"] + "/result",
        headers={**headers, "x-arcanos-job-read-token":job["jobReadToken"]})
    answer = json.load(urllib.request.urlopen(request))
    if answer["status"] == "pending":
        print("Backend request is still pending.")
        continue
    reply = answer["result"]["result"]["result"]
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
