import assert from 'node:assert/strict';
import { PassThrough, Readable } from 'node:stream';
import test from 'node:test';
import { readLiveValidationCredential } from './live-validation-credential.mjs';

const key = 'sk-' + 'x'.repeat(40);

test('the protected reader accepts EOF and an explicitly enabled line ending', async () => {
  for (const ending of ['', '\n', '\r\n']) {
    const input = Buffer.from(key + ending);
    const credential = await readLiveValidationCredential({ input: Readable.from([input]), allowTrailingNewline: Boolean(ending) });
    assert.equal(credential.toString('ascii'), key);
    assert.ok(input.every(value => value === 0));
    credential.fill(0);
  }
});

test('cancellation destroys an open credential pipe and clears bytes already read', { timeout: 2_000 }, async () => {
  const abort = new AbortController();
  const input = new PassThrough();
  const partial = Buffer.from(key);
  const reading = readLiveValidationCredential({ signal: abort.signal, input });
  input.write(partial);
  await new Promise(resolve => setImmediate(resolve));
  assert.ok(partial.every(value => value === 0));
  abort.abort();
  await assert.rejects(reading, { code: 'LIVE_VALIDATION_CANCELLED' });
  assert.equal(input.destroyed, true);
  assert.equal(input.readableEnded, false);
});

test('a failed credential pipe clears the input and reports a sanitized read failure', async () => {
  const partial = Buffer.from(key);
  const input = Readable.from((async function* () {
    yield partial;
    throw Object.assign(new Error('private pipe details'), { code: 'EIO' });
  })());
  await assert.rejects(readLiveValidationCredential({ input }), {
    code: 'LIVE_VALIDATION_LOCAL_CREDENTIAL_READ_FAILED',
    message: 'LIVE_VALIDATION_LOCAL_CREDENTIAL_READ_FAILED'
  });
  assert.ok(partial.every(value => value === 0));
});

test('oversized, non-ASCII and unapproved credential input is cleared and rejected without echo', async () => {
  for (const bytes of [Buffer.from(key + '\n'), Buffer.from('sk-example-' + 'x'.repeat(40)),
    Buffer.from(key.replace('s', '\u00f3'), 'latin1'), Buffer.alloc(513, 65)]) {
    await assert.rejects(readLiveValidationCredential({ input: Readable.from([bytes]), maximumBytes: 512 }),
      { code: 'LIVE_VALIDATION_LOCAL_CREDENTIAL_REQUIRED' });
    assert.ok(bytes.every(value => value === 0));
  }
});
