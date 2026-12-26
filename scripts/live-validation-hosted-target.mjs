/**
 * The one Railway project that hosted validation may use (shared infrastructure).
 *
 * An operator file names every resource by its identifier. The production project, its environment and every
 * protected resource are refused here, before any request is made. No value in this file is a secret.
 */
import { validationHash } from './live-validation-bootstrap.mjs';
import { LIVE_VALIDATION_PRODUCTION_ENVIRONMENT_ID, LIVE_VALIDATION_PROJECT_ID, LIVE_VALIDATION_PROTECTED_RESOURCE_IDS,
  validateLiveValidationPublicOrigin } from './live-validation-target.mjs';
import { requireHosted } from './live-validation-hosted-contract.mjs';
import { readHostedPublicKey } from './live-validation-hosted-wire.mjs';

export const HOSTED_TARGET_VERSION = 'arcanos-hosted-target/v1';
export const HOSTED_PROJECT_NAME = 'Arcanos Universal Validation';
export const HOSTED_ENVIRONMENT_NAME = 'isolated-validation';
/** Service names as the infrastructure file declares them. They are also the names on the private network. */
export const HOSTED_SERVICE_NAMES = Object.freeze({ guard: 'provider-guard', ingress: 'validation-ingress', candidate: 'candidate-backend', postgres: 'candidate-postgres' });
/** Where the guard's volume has to be mounted. Anywhere else, the ledger would end with the container. */
export const HOSTED_LEDGER_PATH = '/data';
/** The reviewed database image. The operator command `--connect` and the container check use the same one. */
export const HOSTED_POSTGRES_IMAGE = 'postgres:18.6-alpine@sha256:9ba53c7d41ea093baf5c1ba635ba5434c4f979880527d49bb7d9237d3193085b';
/** How the infrastructure file builds and starts each service. The timer ends the database if nobody else does. */
export const HOSTED_SERVICE_BUILDS = Object.freeze({
  guard: { dockerfilePath: 'infra/live-validation/hosted/trusted.Dockerfile' },
  ingress: { dockerfilePath: 'infra/live-validation/hosted/trusted.Dockerfile' },
  candidate: { dockerfilePath: 'infra/live-validation/hosted/candidate.Dockerfile' },
  postgres: { startCommand: 'timeout -s INT 3600 docker-entrypoint.sh postgres' }
});
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;
const PROTECTED = new Set([LIVE_VALIDATION_PROJECT_ID, LIVE_VALIDATION_PRODUCTION_ENVIRONMENT_ID, ...LIVE_VALIDATION_PROTECTED_RESOURCE_IDS]);
const PRODUCTION_HOSTS = ['acranos-production.up.railway.app', 'arcanos-worker-production.up.railway.app', 'arcanos-v2-validation.up.railway.app'];
const exact = (value, keys) => value !== null && typeof value === 'object' && !Array.isArray(value)
  && Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));

export function validateHostedTarget(value) {
  const invalid = 'LIVE_VALIDATION_TARGET_INVALID';
  requireHosted(exact(value, ['version', 'repository', 'projectId', 'projectName', 'environmentId', 'environmentName', 'services', 'ledgerVolumeId',
    'publicOrigin', 'controllerPublicKey', 'reviewedNotificationRuleIds']) && value.version === HOSTED_TARGET_VERSION && value.repository === 'pbjustin/Arcanos'
    && value.projectName === HOSTED_PROJECT_NAME && value.environmentName === HOSTED_ENVIRONMENT_NAME
    && exact(value.services, Object.keys(HOSTED_SERVICE_NAMES)), invalid);
  const ids = [value.projectId, value.environmentId, value.ledgerVolumeId, ...Object.values(value.services)];
  requireHosted(ids.every(id => typeof id === 'string' && UUID.test(id)) && new Set(ids).size === ids.length, invalid);
  requireHosted(ids.every(id => !PROTECTED.has(id)), 'LIVE_VALIDATION_TARGET_PROTECTED');
  // Workspace-wide rules that the operator has looked at on Railway: they send e-mail or in-app messages, and call no webhook.
  // An empty list says that there was none, and `null` that nobody has looked yet.
  const rules = value.reviewedNotificationRuleIds;
  requireHosted(rules === null || Array.isArray(rules) && rules.length <= 50 && rules.every(id => typeof id === 'string' && UUID.test(id)) && new Set(rules).size === rules.length, invalid);
  requireHosted(validateLiveValidationPublicOrigin(value.publicOrigin) && !PRODUCTION_HOSTS.includes(new URL(value.publicOrigin).hostname),
    'LIVE_VALIDATION_PUBLIC_TARGET_INVALID');
  readHostedPublicKey(value.controllerPublicKey);
  return Object.freeze({ ...value, services: Object.freeze({ ...value.services }), reviewedNotificationRuleIds: rules && Object.freeze([...rules]) });
}
export const hostedTargetSha256 = target => validationHash(target);
/** What a cleanup has to find again. A rule that somebody has reviewed in the meantime changes nothing about it. */
export const hostedResourcesSha256 = ({ projectId, environmentId, services }) => validationHash({ projectId, environmentId, services });
