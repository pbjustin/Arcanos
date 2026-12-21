import { createHash, generateKeyPairSync, randomBytes, sign } from 'node:crypto';
import type { OwnerApprovals, OwnerApprovalVerification } from '@services/ownerApprovals.js';

/** The Core fixture resource's origin, and the relying party ID that its approval passkeys belong to. */
export const FIXTURE_APPROVAL_ORIGIN = 'https://core-resource.invalid';
export const FIXTURE_RELYING_PARTY = 'core-resource.invalid';

export const USER_PRESENT = 0x01;
export const USER_VERIFIED = 0x04;
export const BACKUP_ELIGIBLE = 0x08;
export const BACKED_UP = 0x10;

export type FixtureAlgorithm = 'ES256' | 'EdDSA' | 'RS256';

/** What a browser and authenticator would put in an assertion. Each option creates one deliberate defect. */
export interface FixtureAssertionOptions {
  readonly origin?: string;
  readonly rpId?: string;
  readonly flags?: number;
  readonly type?: string;
  readonly crossOrigin?: unknown;
  readonly topOrigin?: string;
  /** Sign this challenge text instead of the one the assertion names. */
  readonly signedChallenge?: string;
}

export interface FixturePasskey {
  readonly id: string;
  readonly algorithm: FixtureAlgorithm;
  /** The line that the setup page shows for the operator to configure. */
  readonly line: string;
  /** The JSON that the approval page posts after `navigator.credentials.get` answers this challenge. */
  assert(challenge: string, options?: FixtureAssertionOptions): {
    id: string; rawId: string; type: string;
    response: { clientDataJSON: string; authenticatorData: string; signature: string; userHandle: string | null };
  };
}

const sha256 = (value: Buffer | string) => createHash('sha256').update(value).digest();

/** A software passkey that signs exactly as a platform authenticator does, for synthetic tests only. */
export function createFixturePasskey(algorithm: FixtureAlgorithm = 'ES256'): FixturePasskey {
  const { publicKey, privateKey } = algorithm === 'ES256'
    ? generateKeyPairSync('ec', { namedCurve: 'prime256v1' })
    : algorithm === 'EdDSA' ? generateKeyPairSync('ed25519') : generateKeyPairSync('rsa', { modulusLength: 2_048 });
  const id = randomBytes(16).toString('base64url');
  const spki = publicKey.export({ format: 'der', type: 'spki' }).toString('base64url');
  return {
    id,
    algorithm,
    line: `${algorithm}:${id}:${spki}`,
    assert(challenge, options = {}) {
      const clientData = Buffer.from(JSON.stringify({
        type: options.type ?? 'webauthn.get',
        challenge: options.signedChallenge ?? challenge,
        origin: options.origin ?? FIXTURE_APPROVAL_ORIGIN,
        crossOrigin: Object.hasOwn(options, 'crossOrigin') ? options.crossOrigin : false,
        ...(options.topOrigin ? { topOrigin: options.topOrigin } : {}),
      }), 'utf8');
      const authenticatorData = Buffer.concat([
        sha256(options.rpId ?? FIXTURE_RELYING_PARTY), Buffer.from([options.flags ?? USER_PRESENT | USER_VERIFIED]), Buffer.alloc(4),
      ]);
      const signed = Buffer.concat([authenticatorData, sha256(clientData)]);
      const signature = sign(algorithm === 'EdDSA' ? null : 'sha256', signed, privateKey);
      return {
        id, rawId: id, type: 'public-key',
        response: {
          clientDataJSON: clientData.toString('base64url'),
          authenticatorData: authenticatorData.toString('base64url'),
          signature: signature.toString('base64url'),
          userHandle: null,
        },
      };
    },
  };
}

/** The owner's side of the approval page, through the service calls that its endpoints make. */
export function ownerSide(approvals: OwnerApprovals, passkey: FixturePasskey, verification: OwnerApprovalVerification) {
  const challenge = (id: string, intent: 'review' | 'approve', review?: string) => {
    const result = approvals.challenge(id, intent, review);
    if (!result.ok) throw new Error(`No ${intent} challenge: ${result.error}`);
    return result.challenge.toString('base64url');
  };
  const review = (id: string, options?: FixtureAssertionOptions) => {
    const issued = challenge(id, 'review');
    return approvals.review(id, issued, passkey.assert(issued, options), verification);
  };
  const reviewToken = (id: string) => {
    const reviewed = review(id);
    if (!reviewed.ok) throw new Error('Review refused.');
    return reviewed.review;
  };
  return {
    challenge, review, reviewToken,
    async approve(id: string, options?: FixtureAssertionOptions) {
      const token = reviewToken(id);
      const issued = challenge(id, 'approve', token);
      return approvals.decide(id, { decision: 'approve', review: token, challenge: issued, credential: passkey.assert(issued, options) },
        verification);
    },
    deny: (id: string) => approvals.decide(id, { decision: 'deny', review: reviewToken(id) }, verification),
  };
}
