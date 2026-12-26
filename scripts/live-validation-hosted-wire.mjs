/**
 * Signed messages and bounded HTTP between the trusted hosted roles (shared infrastructure).
 *
 * Only the controller holds the Ed25519 private key. The hosted roles hold its public key, so nothing that is
 * stored on Railway can create or widen an authorization.
 */
import { createHash, createPrivateKey, createPublicKey, generateKeyPairSync, randomBytes, sign, verify } from 'node:crypto';
import { createServer } from 'node:http';
import { setTimeout as delay } from 'node:timers/promises';
import { canonicalLiveValidationJson, readValidationJson, validationJson, validationOpaqueEqual } from './live-validation-bootstrap.mjs';
import { HostedContractError, requireHosted } from './live-validation-hosted-contract.mjs';

export const HOSTED_AUTHORIZATION = 'arcanos-hosted-authorization/v1';
export const HOSTED_COMMAND = 'arcanos-hosted-command/v1';
/** Clock difference that is tolerated between the operator's computer and a hosted role. */
export const HOSTED_CLOCK_SKEW_MS = 120_000;
const MESSAGE_LIMIT = 16_384;
const SAFE_CODE = /^LIVE_VALIDATION_[A-Z0-9_]{1,100}$/u;

export const sha256 = value => createHash('sha256').update(value).digest('hex');
export const hostedSecret = () => randomBytes(32).toString('base64url');
export const hostedCode = (error, fallback = 'LIVE_VALIDATION_HOSTED_FAILED') => SAFE_CODE.test(error?.code ?? '') ? error.code : fallback;

export function createHostedControllerKey() {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  return { privateKey: privateKey.export({ format: 'der', type: 'pkcs8' }).toString('base64'),
    publicKey: publicKey.export({ format: 'der', type: 'spki' }).toString('base64') };
}
function readKey(create, value, type) {
  try {
    const key = create({ key: Buffer.from(value, 'base64'), format: 'der', type });
    if (key.asymmetricKeyType === 'ed25519') return key;
  } catch { /* Report one code for every malformed key. */ }
  throw new HostedContractError('LIVE_VALIDATION_HOSTED_CONTROLLER_KEY_INVALID');
}
export const readHostedPrivateKey = value => readKey(createPrivateKey, value, 'pkcs8');
export const readHostedPublicKey = value => readKey(createPublicKey, value, 'spki');
export const hostedPublicKeyOf = privateKey => createPublicKey(privateKey).export({ format: 'der', type: 'spki' }).toString('base64');

const signedBytes = message => Buffer.from('arcanos-hosted-message\0' + canonicalLiveValidationJson(message));
export function sealHostedMessage(privateKey, message) {
  return { message, signature: sign(null, signedBytes(message), privateKey).toString('base64url') };
}
/** Return the message only if this controller signed exactly these bytes for this purpose. */
export function openHostedMessage(publicKey, envelope, version) {
  const invalid = 'LIVE_VALIDATION_HOSTED_SIGNATURE_INVALID';
  requireHosted(envelope && typeof envelope === 'object' && Object.keys(envelope).sort().join() === 'message,signature'
    && /^[A-Za-z0-9_-]{86}$/u.test(envelope.signature) && envelope.message?.version === version, invalid);
  let valid = false;
  try { valid = verify(null, signedBytes(envelope.message), publicKey, Buffer.from(envelope.signature, 'base64url')); } catch { /* Not signable. */ }
  requireHosted(valid, invalid);
  return envelope.message;
}

export function sealHostedCommand(privateKey, action, { runId = null, detail = null, now = Date.now() } = {}) {
  return sealHostedMessage(privateKey, { version: HOSTED_COMMAND, action, runId, detail, issuedAtMs: now, nonce: hostedSecret() });
}
/** A command is fresh, names one action and, except for identity reads, one run. Every action is idempotent. */
export function openHostedCommand(publicKey, envelope, action, now = Date.now()) {
  const command = openHostedMessage(publicKey, envelope, HOSTED_COMMAND);
  requireHosted(command.action === action && Number.isSafeInteger(command.issuedAtMs)
    && Math.abs(now - command.issuedAtMs) <= HOSTED_CLOCK_SKEW_MS, 'LIVE_VALIDATION_HOSTED_COMMAND_INVALID');
  return command;
}

/** Hosted roles call each other only on Railway's private network, or on loopback during a local rehearsal. */
export function assertHostedInternalOrigin(value) {
  requireHosted(typeof value === 'string' && /^http:\/\/(?:127\.0\.0\.1|[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.railway\.internal):[1-9][0-9]{1,4}$/u.test(value),
    'LIVE_VALIDATION_HOSTED_ORIGIN_INVALID');
  return value;
}

/** Exactly one bearer credential, compared by digest so that no hosted role stores the credential itself. */
export function matchesHostedBearer(request, expectedSha256) {
  const count = request.rawHeaders.filter((value, index) => index % 2 === 0 && value.toLowerCase() === 'authorization').length;
  const token = count === 1 ? /^Bearer ([^\s]{16,512})$/u.exec(request.headers.authorization ?? '')?.[1] : undefined;
  return typeof expectedSha256 === 'string' && validationOpaqueEqual(sha256(token ?? ''), expectedSha256) && token !== undefined;
}

export const readHostedJson = (request, maximumBytes = MESSAGE_LIMIT) => readValidationJson(request, maximumBytes);
export const replyHosted = validationJson;
export const refuseHosted = (response, error, status = 403) => {
  if (!response.headersSent && !response.destroyed) validationJson(response, { error: { code: hostedCode(error) } }, status);
};

/** Listen on every interface of the private network. Loopback is used by local rehearsals. */
export async function listenHosted(handler, { port, host = '::' }) {
  const server = createServer({ requestTimeout: 30_000, headersTimeout: 10_000, keepAliveTimeout: 5_000 }, (request, response) => {
    Promise.resolve().then(() => handler(request, response)).catch(error => refuseHosted(response, error));
  });
  server.maxHeadersCount = 64;
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(port, host, resolve); });
  return { port: server.address().port, close: () => new Promise(resolve => { server.close(() => resolve()); server.closeAllConnections(); }) };
}

/**
 * Repeat what cannot start any work while its connection fails: signed reads, the closing of a run, and requests that
 * have to be refused. A short outage must not cost the evidence of a run, least of all of a paid one.
 */
export async function persistHosted(work, { attempts = 8, intervalMs = 250 } = {}) {
  for (let tries = 1; ; tries += 1) {
    try { return await work(); } catch (error) {
      if (tries >= attempts || error.code !== 'LIVE_VALIDATION_HOSTED_ROLE_UNREACHABLE') throw error;
      await delay(Math.min(8_000, intervalMs * 2 ** (tries - 1)));
    }
  }
}
/** A server error without a code of ours comes from something in front of the role: the role did not get the request, or its reply was lost. */
export const isHostedGatewayError = (status, value) => status >= 500 && !SAFE_CODE.test(value?.error?.code ?? '');

/**
 * One bounded JSON call without redirects or retries. A refusal keeps only the other role's safe code. Between the
 * roles each call opens its own connection, because a role that restarts leaves dead ones in the caller's pool.
 */
export async function callHosted(origin, path, { body, headers = {}, method = 'POST', timeoutMs = 15_000, maximumBytes = 1_048_576, signal, fetchImplementation = fetch } = {}) {
  const deadline = AbortSignal.timeout(timeoutMs);
  let response;
  try {
    response = await fetchImplementation(origin + path, { method, redirect: 'error', signal: signal ? AbortSignal.any([signal, deadline]) : deadline,
      headers: { ...headers, ...(origin.startsWith('http:') ? { connection: 'close' } : {}), ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  } catch { throw new HostedContractError('LIVE_VALIDATION_HOSTED_ROLE_UNREACHABLE'); }
  const chunks = [];
  let bytes = 0;
  try {
    for await (const chunk of response.body ?? []) {
      bytes += chunk.byteLength;
      requireHosted(bytes <= maximumBytes, 'LIVE_VALIDATION_HOSTED_RESPONSE_LIMIT');
      chunks.push(chunk);
    }
  } catch (error) { throw new HostedContractError(hostedCode(error, 'LIVE_VALIDATION_HOSTED_ROLE_UNREACHABLE')); }
  let value;
  try { value = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { /* Refused below. */ }
  requireHosted(!isHostedGatewayError(response.status, value), 'LIVE_VALIDATION_HOSTED_ROLE_UNREACHABLE');
  requireHosted(value !== undefined, 'LIVE_VALIDATION_HOSTED_RESPONSE_INVALID');
  if (response.status !== 200) throw new HostedContractError(hostedCode(value?.error, 'LIVE_VALIDATION_HOSTED_REQUEST_REFUSED'));
  return value;
}
