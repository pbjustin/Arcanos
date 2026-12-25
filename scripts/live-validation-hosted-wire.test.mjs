import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { request as httpRequest } from 'node:http';
import { createServer as createTcpServer } from 'node:net';
import test from 'node:test';
import { createHostedSyntheticReply, hostedFiller } from './live-validation-hosted-synthetic.mjs';
import { defer, lessonDefinition, registryOf } from './live-validation-hosted-testkit.mjs';
import { assertHostedInternalOrigin, callHosted, createHostedControllerKey, hostedCode, HOSTED_CLOCK_SKEW_MS, HOSTED_COMMAND, hostedPublicKeyOf, hostedSecret, listenHosted, matchesHostedBearer, openHostedCommand,
  openHostedMessage, readHostedJson, readHostedPrivateKey, readHostedPublicKey, replyHosted, sealHostedCommand, sealHostedMessage, sha256 } from './live-validation-hosted-wire.mjs';

const refused = code => ({ code });
const SIGNATURE = 'LIVE_VALIDATION_HOSTED_SIGNATURE_INVALID';
const keys = createHostedControllerKey(); const privateKey = readHostedPrivateKey(keys.privateKey); const publicKey = readHostedPublicKey(keys.publicKey);

test('a controller key is an Ed25519 pair, and nothing else is read as one', () => {
  assert.equal(hostedPublicKeyOf(privateKey), keys.publicKey);
  assert.notEqual(createHostedControllerKey().publicKey, keys.publicKey);
  const { publicKey: other } = generateKeyPairSync('x25519');
  for (const value of ['', 'AAAA', keys.privateKey, other.export({ format: 'der', type: 'spki' }).toString('base64'), undefined, null]) assert.throws(() => readHostedPublicKey(value), refused('LIVE_VALIDATION_HOSTED_CONTROLLER_KEY_INVALID'));
  assert.throws(() => readHostedPrivateKey(keys.publicKey), refused('LIVE_VALIDATION_HOSTED_CONTROLLER_KEY_INVALID'));
});

test('a message opens only with its exact content, its version and its own key', () => {
  const envelope = sealHostedMessage(privateKey, { version: HOSTED_COMMAND, limit: 1, nested: { b: 2, a: 1 } });
  assert.deepEqual(openHostedMessage(publicKey, JSON.parse(JSON.stringify(envelope)), HOSTED_COMMAND), envelope.message);
  assert.equal(openHostedMessage(publicKey, { signature: envelope.signature, message: { nested: { a: 1, b: 2 }, limit: 1, version: HOSTED_COMMAND } }, HOSTED_COMMAND).limit, 1, 'the order of keys is no content');
  for (const changed of [{ ...envelope, message: { ...envelope.message, limit: 2 } }, { ...envelope, message: { ...envelope.message, extra: true } }, { ...envelope, signature: 'A'.repeat(86) }, { ...envelope, signature: envelope.signature + '=' }, { ...envelope, note: 1 },
    { message: envelope.message }, null, [], 'text']) assert.throws(() => openHostedMessage(publicKey, changed, HOSTED_COMMAND), refused(SIGNATURE));
  assert.throws(() => openHostedMessage(publicKey, envelope, 'arcanos-hosted-authorization/v1'), refused(SIGNATURE), 'a command is no authorization');
  assert.throws(() => openHostedMessage(readHostedPublicKey(createHostedControllerKey().publicKey), envelope, HOSTED_COMMAND), refused(SIGNATURE));
});

test('a command is valid for its action and for a short time', () => {
  const now = 1_000_000_000; const command = sealHostedCommand(privateKey, 'close', { runId: 'run', now });
  assert.equal(openHostedCommand(publicKey, command, 'close', now + HOSTED_CLOCK_SKEW_MS).runId, 'run');
  for (const [action, time] of [['usage', now], ['close', now + HOSTED_CLOCK_SKEW_MS + 1], ['close', now - HOSTED_CLOCK_SKEW_MS - 1]]) assert.throws(() => openHostedCommand(publicKey, command, action, time), refused('LIVE_VALIDATION_HOSTED_COMMAND_INVALID'));
  assert.notEqual(sealHostedCommand(privateKey, 'close', { runId: 'run', now }).signature, command.signature, 'each command is unique');
});

test('exactly one well-formed bearer credential matches', () => {
  const token = hostedSecret(); const expected = sha256(token);
  const matches = (...headers) => matchesHostedBearer({ rawHeaders: headers.flat(), headers: Object.fromEntries(headers.map(([name, value]) => [name.toLowerCase(), value])) }, expected);
  assert.equal(matches(['Authorization', 'Bearer ' + token]), true);
  for (const headers of [[], [['Authorization', 'bearer ' + token]], [['Authorization', 'Bearer  ' + token]], [['Authorization', token]], [['Authorization', 'Bearer ' + token], ['authorization', 'Bearer ' + token]], [['Authorization', 'Bearer ' + token.slice(1)]], [['X-Authorization', 'Bearer ' + token]]]) {
    assert.equal(matches(...headers), false, JSON.stringify(headers));
  }
  assert.equal(matchesHostedBearer({ rawHeaders: ['Authorization', 'Bearer ' + token], headers: { authorization: 'Bearer ' + token } }, undefined), false);
});

test('roles call each other only on the private network or on loopback', () => {
  for (const origin of ['http://provider-guard.railway.internal:8081', 'http://127.0.0.1:65535']) assert.equal(assertHostedInternalOrigin(origin), origin);
  for (const origin of ['https://provider-guard.railway.internal:8081', 'http://provider-guard.railway.internal', 'http://api.openai.com:80', 'http://railway.internal:80', 'http://x.railway.internal.example.com:80', 'http://127.0.0.1:80/', 'http://[::1]:80', 'http://localhost:80', '', undefined]) {
    assert.throws(() => assertHostedInternalOrigin(origin), refused('LIVE_VALIDATION_HOSTED_ORIGIN_INVALID'), String(origin));
  }
});

test('a call is bounded, follows no redirect and keeps only a safe code', async t => {
  let handled = 0;
  const server = await listenHosted(async (request, response) => {
    if (request.url === '/redirect') { response.writeHead(302, { location: '/ok' }); return response.end(); }
    if (request.url === '/large') return replyHosted(response, { text: 'x'.repeat(5_000) });
    if (request.url === '/text') return response.end('private text');
    if (request.url === '/refused') return replyHosted(response, { error: { code: 'LIVE_VALIDATION_RUN_CLOSED', message: 'private text' } }, 403);
    if (request.url === '/unsafe') return replyHosted(response, { error: { code: 'private text' } }, 500);
    if (request.url === '/throws') throw new Error('private text');
    if (request.url === '/gateway') { response.writeHead(502, { 'content-type': 'text/html' }); return response.end('<html>private text</html>'); }
    if (request.url === '/closed') return replyHosted(response, { error: { code: 'LIVE_VALIDATION_RUN_CLOSED' } }, 503);
    if (request.url === '/missing') return replyHosted(response, { error: { code: 'private text' } }, 404);
    if (request.url === '/slow') return undefined;
    if (request.url === '/read') { const value = await readHostedJson(request); handled += 1; return replyHosted(response, { length: value.text.length }); }
    return replyHosted(response, { ok: true });
  }, { port: 0, host: '127.0.0.1' });
  defer(t, server.close);
  const call = (path, options) => callHosted(`http://127.0.0.1:${server.port}`, path, { method: 'GET', ...options });
  assert.deepEqual(await call('/ok'), { ok: true });
  for (const [path, code, options] of [['/redirect', 'LIVE_VALIDATION_HOSTED_ROLE_UNREACHABLE'], ['/large', 'LIVE_VALIDATION_HOSTED_RESPONSE_LIMIT', { maximumBytes: 1_000 }], ['/text', 'LIVE_VALIDATION_HOSTED_RESPONSE_INVALID'],
    ['/refused', 'LIVE_VALIDATION_RUN_CLOSED'], ['/closed', 'LIVE_VALIDATION_RUN_CLOSED'], ['/missing', 'LIVE_VALIDATION_HOSTED_REQUEST_REFUSED'], ['/gateway', 'LIVE_VALIDATION_HOSTED_ROLE_UNREACHABLE'], ['/unsafe', 'LIVE_VALIDATION_HOSTED_ROLE_UNREACHABLE'], ['/throws', 'LIVE_VALIDATION_HOSTED_FAILED'], ['/slow', 'LIVE_VALIDATION_HOSTED_ROLE_UNREACHABLE', { timeoutMs: 100 }]]) {
    const error = await call(path, options).then(() => null, value => value);
    assert.deepEqual([error?.code, String(error?.message).includes('private')], [code, false], path);
  }
  // A message that is larger than a role accepts never reaches the code that would use it.
  const send = length => callHosted(`http://127.0.0.1:${server.port}`, '/read', { body: { text: 'x'.repeat(length) } }).then(value => value.length, error => error.code);
  assert.deepEqual([await send(16_000), await send(16_384), handled], [16_000, 'LIVE_VALIDATION_REQUEST_LIMIT', 1]);
  const post = (body, type = 'application/json') => new Promise((resolve, reject) => { const request = httpRequest(`http://127.0.0.1:${server.port}/ok`, { method: 'POST', headers: { 'content-type': type } }, reply => { reply.resume(); resolve(reply.statusCode); }); request.once('error', reject); request.end(body); });
  assert.equal(await post('{}'), 200);
  assert.equal(hostedCode({ code: 'ECONNREFUSED' }), 'LIVE_VALIDATION_HOSTED_FAILED');
  assert.equal(hostedCode({ code: 'LIVE_VALIDATION_X' }), 'LIVE_VALIDATION_X');
});

test('a call never travels on a connection that another role may have dropped', async t => {
  let connections = 0;
  // It keeps a connection open like a real server, and drops it when it is used again, as after a restart.
  const server = createTcpServer(socket => { connections += 1; let served = false; socket.on('error', () => {}); socket.on('data', () => {
    if (served) return socket.destroy();
    served = true; return socket.write('HTTP/1.1 200 OK\r\ncontent-type: application/json\r\ncontent-length: 11\r\nconnection: keep-alive\r\n\r\n{"ok":true}');
  }); });
  await new Promise(resolve => { server.listen(0, '127.0.0.1', resolve); });
  defer(t, () => new Promise(resolve => { server.close(resolve); }));
  for (let call = 0; call < 8; call += 1) assert.deepEqual(await callHosted(`http://127.0.0.1:${server.address().port}`, '/identity', { method: 'GET' }), { ok: true });
  assert.equal(connections, 8);
});

test('synthetic replies fill the reviewed length without repeating a sentence, and the same way each time', async () => {
  const text = hostedFiller(16_000, 'authority/first');
  assert.ok(text.length > 15_900 && text.length <= 16_000);
  const sentences = text.split('. '); assert.equal(new Set(sentences).size, sentences.length);
  assert.equal(hostedFiller(16_000, 'authority/first'), text); assert.notEqual(hostedFiller(16_000, 'authority/second'), text);
  const profile = registryOf(lessonDefinition()).get('synthetic-lesson'); const [stage] = profile.provider.stages;
  const reply = variant => createHostedSyntheticReply(profile, { stage, unit: 'sums', body: { model: 'model-a', max_output_tokens: 100, input: [{ role: 'user', content: 'Explain sums.' }] }, variant });
  const [normal, maximum] = [await reply('normal'), await reply('maximum')];
  assert.equal(normal.output[0].content[0].text, 'Add them.');
  assert.ok(maximum.output[0].content[0].text.endsWith('\n\nAdd them.') && maximum.output[0].content[0].text.length <= 400);
  assert.deepEqual([normal.usage.output_tokens, maximum.usage.output_tokens, maximum.status], [3, 100, 'completed']);
});
