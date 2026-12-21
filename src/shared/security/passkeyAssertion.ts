import { createHash, createPublicKey, timingSafeEqual, verify as verifySignature, type KeyObject } from 'node:crypto';
import { TextDecoder } from 'node:util';

/**
 * Passkey (WebAuthn) assertions that ARCANOS checks itself, with Node's own cryptography.
 *
 * A passkey signs a server challenge only after its authenticator has checked the person, for example with a
 * fingerprint, a face or a device PIN, and the signature covers the page origin and that challenge. A frontend, its
 * model, a hook or anyone holding a copied link therefore cannot produce one. ARCANOS relies on the authenticator's
 * report that it verified the person; it cannot tell which check the authenticator used.
 */

export const PASSKEY_ALGORITHMS = { ES256: -7, EdDSA: -8, RS256: -257 } as const;
export type PasskeyAlgorithm = keyof typeof PASSKEY_ALGORITHMS;

/** A passkey that the operator registered. ARCANOS knows only its public key. */
export interface PasskeyCredential {
  /** The credential ID as canonical unpadded base64url. */
  readonly id: string;
  readonly algorithm: PasskeyAlgorithm;
  readonly publicKey: KeyObject;
}

/** Where a passkey may be used: the exact page origin, and the relying party ID that the passkey was created for. */
export interface PasskeyRelyingParty {
  readonly origin: string;
  readonly rpId: string;
}

export type PasskeyRejection =
  | 'malformed' | 'unknown_credential' | 'client_data' | 'challenge' | 'origin' | 'relying_party'
  | 'user_presence' | 'user_verification' | 'signature';

export type PasskeyAssertionResult =
  | { readonly ok: true; readonly credentialId: string }
  | { readonly ok: false; readonly reason: PasskeyRejection };

const MAX_CREDENTIALS = 8;
const MAX_CREDENTIAL_ID_BYTES = 1_023;
const MAX_PUBLIC_KEY_BYTES = 2_048;
const MAX_CLIENT_DATA_BYTES = 4_096;
const MAX_AUTHENTICATOR_DATA_BYTES = 1_024;
const MAX_SIGNATURE_BYTES = 1_024;
const MAX_USER_HANDLE_BYTES = 64;
const MAX_CHALLENGE_BYTES = 64;
const FLAG_USER_PRESENT = 0x01;
const FLAG_USER_VERIFIED = 0x04;
const FLAG_BACKUP_ELIGIBLE = 0x08;
const FLAG_BACKED_UP = 0x10;
const base64urlPattern = /^[A-Za-z0-9_-]+$/u;
const fatalUtf8 = new TextDecoder('utf-8', { fatal: true });

/** Decode canonical unpadded base64url of at most `maxBytes` bytes, or return null. */
export function decodeBase64url(value: unknown, maxBytes: number): Buffer | null {
  if (typeof value !== 'string' || !value || value.length > Math.ceil(maxBytes * 4 / 3) || !base64urlPattern.test(value)) {
    return null;
  }
  const bytes = Buffer.from(value, 'base64url');
  return bytes.length > 0 && bytes.length <= maxBytes && bytes.toString('base64url') === value ? bytes : null;
}

function keyMatchesAlgorithm(key: KeyObject, algorithm: PasskeyAlgorithm): boolean {
  if (algorithm === 'ES256') return key.asymmetricKeyType === 'ec' && key.asymmetricKeyDetails?.namedCurve === 'prime256v1';
  if (algorithm === 'EdDSA') return key.asymmetricKeyType === 'ed25519';
  return key.asymmetricKeyType === 'rsa' && (key.asymmetricKeyDetails?.modulusLength ?? 0) >= 2_048;
}

/**
 * Read `ALGORITHM:credentialId:publicKey` entries separated by commas, where the public key is the
 * SubjectPublicKeyInfo that the browser reports when it creates the passkey, in base64url. Unset means no passkeys.
 * One malformed, repeated or unsupported entry rejects the whole list, so a typing error never leaves a different set
 * of passkeys active.
 */
export function readPasskeyCredentials(value: string | undefined): PasskeyCredential[] | null {
  if (value === undefined) return [];
  if (value.length > 32_768) return null;
  const credentials: PasskeyCredential[] = [];
  for (const entry of value.split(',')) {
    const parts = entry.trim().split(':');
    if (parts.length !== 3 || !Object.hasOwn(PASSKEY_ALGORITHMS, parts[0])) return null;
    const algorithm = parts[0] as PasskeyAlgorithm;
    const spki = decodeBase64url(parts[2], MAX_PUBLIC_KEY_BYTES);
    if (!decodeBase64url(parts[1], MAX_CREDENTIAL_ID_BYTES) || !spki || credentials.some(({ id }) => id === parts[1])) {
      return null;
    }
    let publicKey: KeyObject;
    try {
      publicKey = createPublicKey({ key: spki, format: 'der', type: 'spki' });
    } catch {
      return null;
    }
    if (!keyMatchesAlgorithm(publicKey, algorithm) || credentials.length === MAX_CREDENTIALS) return null;
    credentials.push(Object.freeze({ id: parts[1], algorithm, publicKey }));
  }
  return credentials;
}

/** Options for `navigator.credentials.get`, with binary values in base64url for the page to convert. */
export function passkeyRequestOptions(
  relyingParty: PasskeyRelyingParty, credentials: readonly PasskeyCredential[], challenge: Buffer, timeoutMs: number,
) {
  return {
    challenge: challenge.toString('base64url'),
    rpId: relyingParty.rpId,
    allowCredentials: credentials.map(({ id }) => ({ type: 'public-key' as const, id })),
    userVerification: 'required' as const,
    timeout: timeoutMs,
  };
}

const sha256 = (value: Buffer | string) => createHash('sha256').update(value).digest();
const equalBytes = (left: Buffer, right: Buffer) => left.length === right.length && timingSafeEqual(left, right);

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    && Object.getPrototypeOf(value) === Object.prototype;
}

/**
 * Check one assertion for one expected challenge, following the WebAuthn verification steps. The authenticator must
 * report both that a person was present and that it verified them: a passkey that only tests for a touch is refused.
 */
export function verifyPasskeyAssertion(
  submitted: unknown,
  expected: { readonly relyingParty: PasskeyRelyingParty; readonly credentials: readonly PasskeyCredential[]; readonly challenge: Buffer },
): PasskeyAssertionResult {
  const reject = (reason: PasskeyRejection) => ({ ok: false as const, reason });
  if (!isPlainObject(submitted) || submitted.type !== 'public-key' || typeof submitted.id !== 'string'
    || submitted.rawId !== submitted.id || !isPlainObject(submitted.response)
    || !decodeBase64url(submitted.id, MAX_CREDENTIAL_ID_BYTES)) return reject('malformed');
  const { response } = submitted;
  const clientDataBytes = decodeBase64url(response.clientDataJSON, MAX_CLIENT_DATA_BYTES);
  const authenticatorData = decodeBase64url(response.authenticatorData, MAX_AUTHENTICATOR_DATA_BYTES);
  const signature = decodeBase64url(response.signature, MAX_SIGNATURE_BYTES);
  if (!clientDataBytes || !authenticatorData || authenticatorData.length < 37 || !signature
    || (response.userHandle !== undefined && response.userHandle !== null
      && !decodeBase64url(response.userHandle, MAX_USER_HANDLE_BYTES))) return reject('malformed');
  const credential = expected.credentials.find(({ id }) => id === submitted.id);
  if (!credential) return reject('unknown_credential');

  let clientData: unknown;
  try {
    clientData = JSON.parse(fatalUtf8.decode(clientDataBytes));
  } catch {
    return reject('client_data');
  }
  if (!isPlainObject(clientData) || clientData.type !== 'webauthn.get') return reject('client_data');
  const challenge = decodeBase64url(clientData.challenge, MAX_CHALLENGE_BYTES);
  if (!challenge || !equalBytes(challenge, expected.challenge)) return reject('challenge');
  // A browser reports a top origin only for a frame inside another site's page, which the approval page never is.
  if (clientData.origin !== expected.relyingParty.origin || clientData.topOrigin !== undefined
    || (clientData.crossOrigin !== undefined && clientData.crossOrigin !== false)) return reject('origin');

  if (!equalBytes(authenticatorData.subarray(0, 32), sha256(expected.relyingParty.rpId))) return reject('relying_party');
  const flags = authenticatorData[32];
  if (!(flags & FLAG_BACKUP_ELIGIBLE) && flags & FLAG_BACKED_UP) return reject('malformed');
  if (!(flags & FLAG_USER_PRESENT)) return reject('user_presence');
  if (!(flags & FLAG_USER_VERIFIED)) return reject('user_verification');

  const signed = Buffer.concat([authenticatorData, sha256(clientDataBytes)]);
  let verified = false;
  try {
    verified = credential.algorithm === 'EdDSA'
      ? verifySignature(null, signed, credential.publicKey, signature)
      : verifySignature('sha256', signed,
        credential.algorithm === 'ES256' ? { key: credential.publicKey, dsaEncoding: 'der' } : credential.publicKey, signature);
  } catch {
    // A malformed signature can make OpenSSL throw rather than return false.
    verified = false;
  }
  return verified ? { ok: true, credentialId: credential.id } : reject('signature');
}
