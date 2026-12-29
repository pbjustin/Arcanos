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
export const HOSTED_SERVICE_NAMES = Object.freeze({ guard: 'provider-guard', ingress: 'validation-ingress', candidate: 'candidate-backend', postgres: 'candidate-postgres',
  redis: 'candidate-redis' });
/**
 * A project may lack this service, and a target file that names four services stays valid as it is. The complete
 * environment is compared with the target in any case, so a service that the file does not name is refused.
 */
const OPTIONAL_SERVICES = ['redis'];
/** Where the guard's volume has to be mounted. Anywhere else, the ledger would end with the container. */
export const HOSTED_LEDGER_PATH = '/data';
/** The reviewed database image. The operator command `--connect` and the container check use the same one. */
export const HOSTED_POSTGRES_IMAGE = 'postgres:18.6-alpine@sha256:9ba53c7d41ea093baf5c1ba635ba5434c4f979880527d49bb7d9237d3193085b';
/** The Redis line that CI uses. The digest names the index of every architecture. */
export const HOSTED_REDIS_IMAGE = 'redis:7.4.12-alpine@sha256:7f7d30b7fdd09467bac58198a1f166dd69789d348d4fe859cccb20e0cf287fbe';
/** Services that run a reviewed image and no code of this repository. Nothing is built for them, and they have no commit. */
export const HOSTED_SERVICE_IMAGES = Object.freeze({ postgres: HOSTED_POSTGRES_IMAGE, redis: HOSTED_REDIS_IMAGE });
export const isHostedImage = role => Object.hasOwn(HOSTED_SERVICE_IMAGES, role);
/**
 * How the infrastructure file builds and starts each service. The timer ends a database if nobody else does. Redis
 * gets its generated password through a shell, because Railway starts an image without one, and writes nothing to disk.
 */
export const HOSTED_SERVICE_BUILDS = Object.freeze({
  guard: { dockerfilePath: 'infra/live-validation/hosted/trusted.Dockerfile' },
  ingress: { dockerfilePath: 'infra/live-validation/hosted/trusted.Dockerfile' },
  candidate: { dockerfilePath: 'infra/live-validation/hosted/candidate.Dockerfile' },
  postgres: { startCommand: 'timeout -s INT 3600 docker-entrypoint.sh postgres' },
  redis: { startCommand: '/bin/sh -c "exec timeout -s TERM 3600 docker-entrypoint.sh redis-server --save \'\' --appendonly no --requirepass $REDIS_PASSWORD"' }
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
    && exact(value.services, Object.keys(HOSTED_SERVICE_NAMES).filter(role => !OPTIONAL_SERVICES.includes(role) || Object.hasOwn(value.services ?? {}, role))), invalid);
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
/**
 * The same target without the signing key of one session. A person can approve a plan that names this one before the
 * controller that will execute it has started and created its key.
 */
export const hostedSessionTargetSha256 = target => validationHash({ ...target, controllerPublicKey: null });
/** The services whose identifiers a reviewed digest pins. See the Railway adapter for how the optional one is verified instead. */
export const hostedPinnedServices = services => Object.fromEntries(Object.entries(services).filter(([role]) => !OPTIONAL_SERVICES.includes(role)));
/** What a cleanup has to find again. A rule that somebody has reviewed in the meantime changes nothing about it. */
export const hostedResourcesSha256 = ({ projectId, environmentId, services }) => validationHash({ projectId, environmentId, services });
