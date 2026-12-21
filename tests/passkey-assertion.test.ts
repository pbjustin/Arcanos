import { describe, expect, it } from '@jest/globals';
import { createHash, generateKeyPairSync } from 'node:crypto';
import {
  decodeBase64url, passkeyRequestOptions, readPasskeyCredentials, verifyPasskeyAssertion,
} from '@shared/security/passkeyAssertion.js';
import {
  BACKED_UP, BACKUP_ELIGIBLE, FIXTURE_APPROVAL_ORIGIN, FIXTURE_RELYING_PARTY, USER_PRESENT, USER_VERIFIED, createFixturePasskey,
  type FixturePasskey,
} from './helpers/fixturePasskey.js';

/**
 * ARCANOS checks passkey assertions itself. These cases follow the WebAuthn assertion steps: a signature by a
 * registered passkey, over this challenge, made on this origin for this relying party, with the person both present
 * and verified.
 */
const relyingParty = { origin: FIXTURE_APPROVAL_ORIGIN, rpId: FIXTURE_RELYING_PARTY };
const challenge = createHash('sha256').update('fixture challenge').digest();
const encoded = challenge.toString('base64url');
const [es256, eddsa, rs256] = (['ES256', 'EdDSA', 'RS256'] as const).map(algorithm => createFixturePasskey(algorithm));
const credentials = readPasskeyCredentials([es256, eddsa, rs256].map(({ line }) => line).join(','))!;
const verify = (submitted: unknown) => verifyPasskeyAssertion(submitted, { relyingParty, credentials, challenge });
const spki = (key: ReturnType<typeof generateKeyPairSync>['publicKey']) => key.export({ format: 'der', type: 'spki' }).toString('base64url');

/** An assertion with one field of its response replaced after signing. */
function changed(passkey: FixturePasskey, field: 'clientDataJSON' | 'authenticatorData' | 'signature' | 'userHandle', value: unknown) {
  const assertion = passkey.assert(encoded);
  return { ...assertion, response: { ...assertion.response, [field]: value } };
}
const clientData = (data: unknown) => Buffer.from(typeof data === 'string' ? data : JSON.stringify(data)).toString('base64url');

describe('registered approval passkeys', () => {
  it('reads each supported algorithm and treats an unset list as empty', () => {
    expect(readPasskeyCredentials(undefined)).toEqual([]);
    expect(credentials.map(({ id, algorithm, publicKey }) => [id, algorithm, publicKey.asymmetricKeyType])).toEqual([
      [es256.id, 'ES256', 'ec'], [eddsa.id, 'EdDSA', 'ed25519'], [rs256.id, 'RS256', 'rsa'],
    ]);
    expect(readPasskeyCredentials(` ${es256.line} , ${eddsa.line} `)?.map(({ id }) => id)).toEqual([es256.id, eddsa.id]);
    expect(Object.isFrozen(credentials[0])).toBe(true);
  });

  it('rejects the whole list when any entry is wrong', () => {
    const [, id, key] = es256.line.split(':');
    const ed25519 = spki(generateKeyPairSync('ed25519').publicKey);
    const p384 = spki(generateKeyPairSync('ec', { namedCurve: 'secp384r1' }).publicKey);
    const rsa1024 = spki(generateKeyPairSync('rsa', { modulusLength: 1_024 }).publicKey);
    for (const value of [
      '', ' ', 'ES256', `ES256:${id}`, `${es256.line}:extra`, `PS256:${id}:${key}`, `es256:${id}:${key}`, `ES256::${key}`,
      `ES256:${id}:`, `ES256:not base64!:${key}`, `ES256:${id}=:${key}`, `ES256:AB:${key}`, `ES256:${id}:${key}=`,
      `ES256:${id}:${Buffer.from('not a key').toString('base64url')}`, `ES256:${id}:${ed25519}`, `EdDSA:${id}:${key}`,
      `ES256:${id}:${p384}`, `RS256:${id}:${rsa1024}`, `${es256.line},${es256.line}`, `${es256.line},`, `${es256.line},,${eddsa.line}`,
      Array.from({ length: 9 }, () => createFixturePasskey().line).join(','), `ES256:${'A'.repeat(32_768)}:${key}`,
    ]) {
      expect([value.slice(0, 60), readPasskeyCredentials(value)]).toEqual([value.slice(0, 60), null]);
    }
    expect(readPasskeyCredentials(Array.from({ length: 8 }, () => createFixturePasskey().line).join(','))).toHaveLength(8);
  });

  it('decodes only canonical unpadded base64url within its size limit', () => {
    expect(decodeBase64url('AQID', 3)).toEqual(Buffer.from([1, 2, 3]));
    for (const value of [undefined, 1, '', 'AQID=', 'AQ+D', 'AQ/D', 'AQ D', 'AB', 'AQIDBA', '\u0410QID']) {
      expect([value, decodeBase64url(value, 3)]).toEqual([value, null]);
    }
  });

  it('asks the browser for a verified person and only the registered passkeys', () => {
    expect(passkeyRequestOptions(relyingParty, credentials, challenge, 120_000)).toEqual({
      challenge: encoded, rpId: FIXTURE_RELYING_PARTY, userVerification: 'required', timeout: 120_000,
      allowCredentials: [es256, eddsa, rs256].map(({ id }) => ({ type: 'public-key', id })),
    });
  });
});

describe('passkey assertion verification', () => {
  it.each([['ES256', es256], ['EdDSA', eddsa], ['RS256', rs256]])('accepts a verified %s assertion', (_algorithm, passkey) => {
    expect(verify(passkey.assert(encoded))).toEqual({ ok: true, credentialId: passkey.id });
    expect(verify(passkey.assert(encoded, { flags: USER_PRESENT | USER_VERIFIED | BACKUP_ELIGIBLE | BACKED_UP })))
      .toEqual({ ok: true, credentialId: passkey.id });
    expect(verify(changed(passkey, 'userHandle', Buffer.from('owner').toString('base64url')))).toMatchObject({ ok: true });
    expect(verify(changed(passkey, 'userHandle', undefined))).toMatchObject({ ok: true });
  });

  it.each([
    ['no person present', { flags: USER_VERIFIED }, 'user_presence'],
    ['a person present but not verified', { flags: USER_PRESENT }, 'user_verification'],
    ['no flags at all', { flags: 0 }, 'user_presence'],
    ['a backup state without backup eligibility', { flags: USER_PRESENT | USER_VERIFIED | BACKED_UP }, 'malformed'],
    ['another origin', { origin: 'https://claude.ai' }, 'origin'],
    ['the same host over HTTP', { origin: 'http://core-resource.invalid' }, 'origin'],
    ['another port', { origin: `${FIXTURE_APPROVAL_ORIGIN}:8443` }, 'origin'],
    ['a subdomain', { origin: 'https://evil.core-resource.invalid' }, 'origin'],
    ['a frame in another site', { topOrigin: 'https://claude.ai' }, 'origin'],
    ['a cross-origin frame', { crossOrigin: true }, 'origin'],
    ['a cross-origin claim as text', { crossOrigin: 'false' }, 'origin'],
    ['another relying party', { rpId: 'claude.ai' }, 'relying_party'],
    ['a parent domain', { rpId: 'invalid' }, 'relying_party'],
    ['a registration ceremony', { type: 'webauthn.create' }, 'client_data'],
    ['another challenge', { signedChallenge: Buffer.alloc(32, 7).toString('base64url') }, 'challenge'],
    ['a padded challenge', { signedChallenge: `${encoded}=` }, 'challenge'],
    ['a longer challenge', { signedChallenge: `${encoded}AAAA` }, 'challenge'],
  ] as const)('refuses an assertion with %s', (_case, options, reason) => {
    expect(verify(es256.assert(encoded, options))).toEqual({ ok: false, reason });
  });

  it('refuses a passkey that is not registered, even with a valid signature', () => {
    expect(verify(createFixturePasskey().assert(encoded))).toEqual({ ok: false, reason: 'unknown_credential' });
  });

  it('refuses signatures that do not cover exactly what was sent', () => {
    const assertion = es256.assert(encoded);
    const data = Buffer.from(assertion.response.authenticatorData, 'base64url');
    data[33] ^= 1;
    expect(verify(changed(es256, 'authenticatorData', data.toString('base64url')))).toEqual({ ok: false, reason: 'signature' });
    expect(verify({ ...assertion, response: { ...assertion.response, signature: rs256.assert(encoded).response.signature } }))
      .toEqual({ ok: false, reason: 'signature' });
    // Client data that passes every check, but that the authenticator did not sign.
    const unsigned = clientData({ type: 'webauthn.get', challenge: encoded, origin: FIXTURE_APPROVAL_ORIGIN, crossOrigin: false, note: 1 });
    expect(verify({ ...assertion, response: { ...assertion.response, clientDataJSON: unsigned } }))
      .toEqual({ ok: false, reason: 'signature' });
    for (const passkey of [es256, eddsa, rs256]) {
      expect(verify(changed(passkey, 'signature', Buffer.alloc(64, 1).toString('base64url')))).toEqual({ ok: false, reason: 'signature' });
    }
  });

  it('refuses client data that is not a browser assertion', () => {
    for (const data of ['not json', '[]', 'null', '"text"', { challenge: encoded, origin: FIXTURE_APPROVAL_ORIGIN }]) {
      expect(verify(changed(es256, 'clientDataJSON', clientData(data)))).toEqual({ ok: false, reason: 'client_data' });
    }
    expect(verify(changed(es256, 'clientDataJSON', Buffer.from([0x7b, 0xff, 0x7d]).toString('base64url'))))
      .toEqual({ ok: false, reason: 'client_data' });
    expect(verify(changed(es256, 'clientDataJSON', clientData({ type: 'webauthn.get', origin: FIXTURE_APPROVAL_ORIGIN }))))
      .toEqual({ ok: false, reason: 'challenge' });
  });

  it('refuses malformed submissions before any cryptography', () => {
    const assertion = es256.assert(encoded);
    const { response } = assertion;
    for (const submitted of [
      undefined, null, 'assertion', [assertion], Object.assign(Object.create(null), assertion), { ...assertion, type: 'password' },
      { ...assertion, rawId: rs256.id }, { ...assertion, id: 1 }, { ...assertion, id: `${assertion.id}=` },
      { ...assertion, response: undefined }, { ...assertion, response: [response] },
      changed(es256, 'clientDataJSON', undefined), changed(es256, 'clientDataJSON', 'not base64url!'),
      changed(es256, 'clientDataJSON', 'A'.repeat(6_000)), changed(es256, 'authenticatorData', Buffer.alloc(36).toString('base64url')),
      changed(es256, 'authenticatorData', 'A'.repeat(2_000)), changed(es256, 'signature', ''), changed(es256, 'signature', 'A'.repeat(2_000)),
      changed(es256, 'userHandle', 'A'.repeat(100)), changed(es256, 'userHandle', 7),
    ]) {
      expect(verify(submitted)).toEqual({ ok: false, reason: 'malformed' });
    }
  });
});
