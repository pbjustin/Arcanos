/**
 * The one document that lets a hosted run start (shared infrastructure).
 *
 * The controller signs it after every role has started. It names the exact candidate, profile, limits, plan and
 * the running instance of each role. A role that restarts has another boot identifier and other credentials,
 * so an old authorization can never be used again, by anyone.
 */
import { validationHash } from './live-validation-bootstrap.mjs';
import { HOSTED_MODES, HOSTED_REHEARSAL_KINDS, hostedRehearsalKindsOf, isHostedSubject, requireHosted } from './live-validation-hosted-contract.mjs';
import { HOSTED_AUTHORIZATION, HOSTED_CLOCK_SKEW_MS } from './live-validation-hosted-wire.mjs';

export const HOSTED_ROLES = Object.freeze(['guard', 'ingress', 'candidate']);
/** The time between signing and admission. The run's own deadline starts at admission, on the guard's clock. */
const HOSTED_ADMISSION_WINDOW_MS = 300_000;
const SHA = /^(?!0{40}$)[a-f0-9]{40}$/u;
const HASH = /^[a-f0-9]{64}$/u;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;
const exact = (value, keys) => value !== null && typeof value === 'object' && !Array.isArray(value)
  && Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));

export function createHostedAuthorization({ runId, attempt, mode, rehearsal = null, pr, controllerSha, planSha256, profile, profileSha256,
  targetSha256, candidateManifestSha256, roles, credentials, now = Date.now() }) {
  return { version: HOSTED_AUTHORIZATION, repository: 'pbjustin/Arcanos', runId, attempt, mode, rehearsal,
    prNumber: pr.prNumber, baseSha: pr.baseSha, candidateSha: pr.commitSha, controllerSha, planSha256,
    profile: { id: profile.id, version: profile.version, sha256: profileSha256 }, limits: { ...profile.limits }, targetSha256, candidateManifestSha256,
    roles: Object.fromEntries(HOSTED_ROLES.map(role => [role, { bootId: roles[role].bootId, deploymentId: roles[role].deploymentId }])),
    credentials: { clientSha256: credentials.clientSha256, ingressSha256: credentials.ingressSha256, providerSha256: credentials.providerSha256 },
    issuedAtMs: now, expiresAtMs: now + HOSTED_ADMISSION_WINDOW_MS };
}

/** Check a signed authorization against this role's own registry, build and running instance. */
export function assertHostedAuthorization(value, { registry, identity, now = Date.now() }) {
  const check = (condition, code = 'LIVE_VALIDATION_HOSTED_AUTHORIZATION_INVALID') => requireHosted(condition, code);
  check(exact(value, ['version', 'repository', 'runId', 'attempt', 'mode', 'rehearsal', 'prNumber', 'baseSha', 'candidateSha', 'controllerSha',
    'planSha256', 'profile', 'limits', 'targetSha256', 'candidateManifestSha256', 'roles', 'credentials', 'issuedAtMs', 'expiresAtMs'])
    && value.version === HOSTED_AUTHORIZATION && value.repository === 'pbjustin/Arcanos' && UUID.test(value.runId)
    && Number.isSafeInteger(value.attempt) && value.attempt >= 1 && value.attempt <= 100
    && isHostedSubject(value) && [value.candidateSha, value.controllerSha].every(item => SHA.test(item))
    && [value.planSha256, value.targetSha256, value.candidateManifestSha256].every(item => HASH.test(item))
    && exact(value.profile, ['id', 'version', 'sha256']) && exact(value.credentials, ['clientSha256', 'ingressSha256', 'providerSha256'])
    && Object.values(value.credentials).every(item => HASH.test(item)) && new Set(Object.values(value.credentials)).size === 3
    && exact(value.roles, HOSTED_ROLES) && Object.values(value.roles).every(role => exact(role, ['bootId', 'deploymentId'])
      && UUID.test(role.bootId) && UUID.test(role.deploymentId)));
  check(HOSTED_MODES.includes(value.mode) && (value.mode === 'paid' ? value.rehearsal === null : HOSTED_REHEARSAL_KINDS.includes(value.rehearsal)));
  // The registry of the running role decides, never the message. A controller cannot raise a reviewed limit.
  const profile = registry.get(value.profile.id);
  check(value.profile.version === profile.version && value.profile.sha256 === registry.digest(profile.id)
    && validationHash(value.limits) === validationHash(profile.limits), 'LIVE_VALIDATION_HOSTED_PROFILE_MISMATCH');
  check(profile.modes.includes(value.mode) && (value.mode === 'paid' || hostedRehearsalKindsOf(profile).includes(value.rehearsal)), 'LIVE_VALIDATION_HOSTED_MODE_UNSUPPORTED');
  check(value.controllerSha === identity.controllerSha && value.roles[identity.role].bootId === identity.bootId
    && value.roles[identity.role].deploymentId === identity.deploymentId, 'LIVE_VALIDATION_DEPLOYMENT_MISMATCH');
  check(Number.isSafeInteger(value.issuedAtMs) && value.expiresAtMs === value.issuedAtMs + HOSTED_ADMISSION_WINDOW_MS
    && value.issuedAtMs <= now + HOSTED_CLOCK_SKEW_MS && now < value.expiresAtMs, 'LIVE_VALIDATION_RUN_EXPIRED');
  return profile;
}
