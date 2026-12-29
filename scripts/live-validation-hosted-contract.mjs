/**
 * Registration contract for hosted validation profiles (shared infrastructure).
 *
 * A profile is reviewed data. It declares what it needs and what it accepts. It never contains code, a
 * destination, a credential or an authorization, so registering one cannot widen the shared guard.
 */
import { assertValidationRoleCredentials, validationHash } from './live-validation-bootstrap.mjs';

const HOSTED_PROFILE_CONTRACT = 'arcanos-hosted-profile/v1';

/** Ceilings that no profile may exceed. A profile's own reviewed limits are usually far lower. */
export const HOSTED_PLATFORM_CAPS = Object.freeze({
  maxSubmissions: 32, maxRequests: 64, maxSpendMicroUsd: 2_000_000, maxTotalTokens: 1_000_000,
  maxInputTokensPerRequest: 128_000, maxOutputTokensPerRequest: 8_192, maxConcurrency: 4, durationMs: 1_800_000
});
/** The provider-free rehearsals that a paid run needs. */
export const HOSTED_REHEARSALS = Object.freeze(['normal', 'maximum', 'interrupted']);
/** `failures` is available for a profile that declares which synthetic calls fail, and how. */
export const HOSTED_REHEARSAL_KINDS = Object.freeze([...HOSTED_REHEARSALS, 'failures']);
export const HOSTED_MODES = Object.freeze(['rehearsal', 'paid']);
/** The provider answers a free lookup of a model at once, or something is wrong. */
export const HOSTED_CREDENTIAL_CHECK_TIMEOUT_MS = 15_000;
/** Admission of a paid run includes those lookups, one after the other. Whoever waits for it must not give up earlier. */
export const hostedAdmissionTimeoutMs = profile => 30_000 + HOSTED_CREDENTIAL_CHECK_TIMEOUT_MS * profile.provider.credentialChecks.length;
/** Provider operations that candidate code can attempt. Everything else closes the run. */
const HOSTED_PROVIDER_OPERATIONS = Object.freeze({
  responses: ['forward', 'refuse'], modelList: ['local', 'refuse'], modelLookup: ['local', 'refuse'], embeddings: ['refuse']
});
/** What the shared topology can start next to a candidate, isolated and disposable. Nothing else may be declared. */
const SUPPORTED_POSTGRES = [18];
const SUPPORTED_REDIS = [7];
const SUPPORTED_WORKERS = 1;
/** Limits that let a run ask or spend something. A suite has to declare all of them as zero. */
const SPENDING_LIMITS = Object.freeze(['maxSubmissions', 'maxRequests', 'maxSpendMicroUsd', 'maxTotalTokens', 'maxInputTokensPerRequest', 'maxOutputTokensPerRequest']);
/** The rehearsals of a profile. A suite has one kind, because it holds no conversation that could be cut or grow long. */
export const hostedRehearsalsOf = profile => profile.suite ? Object.freeze(['normal']) : HOSTED_REHEARSALS;
export const hostedRehearsalKindsOf = profile => profile.suite ? Object.freeze(['normal'])
  : HOSTED_REHEARSAL_KINDS.filter(kind => kind !== 'failures' || profile.synthetic.failures);
/** Whether the client of this profile may run next to the candidate, without the operator's computer, in this mode. */
export const allowsRemoteClient = (profile, mode) => profile.rehearsalDriver !== undefined && (profile.remoteModes ?? ['rehearsal']).includes(mode);

/**
 * @typedef {object} HostedProfile
 * @property {string} contract Contract version, `arcanos-hosted-profile/v1`.
 * @property {string} id Stable identifier. @property {number} version Reviewed revision of this profile.
 * @property {string} domain Primary domain. @property {string[]} covers Domains whose hosted coverage it provides.
 * @property {number[]} defaultForPullRequests PRs that select it without an explicit --profile.
 * @property {string[]} targets Execution targets. @property {string[]} modes `rehearsal` and, if reviewed, `paid`.
 * @property {{postgres: {major: number}|null, redis: {major: number}|null, workers: number, nativeWindowsClient: boolean}} infrastructure
 * @property {string} driver Name of the client in the controller's own registry. @property {{id: string, units: {id: string, prompt: string}[]}} fixture
 * @property {string} [rehearsalDriver] Optional client in the candidate container. It needs no computer of the operator.
 * @property {string[]} [remoteModes] Modes in which that client may run. Without this entry, rehearsals only.
 * @property {string} [suite] Existing repository checks to run instead of a conversation. Such a profile can neither ask nor spend.
 * @property {object} candidate Entry point, reviewed non-secret settings and read-only database evidence.
 * @property {{routes: object[]}} ingress The only backend routes that an authenticated client can reach.
 * @property {object} provider Models, prices, operations and model stages. @property {object} limits Hard limits of one run.
 * @property {{provider: 0, job: 0, replacementGeneration: 0}} retries Always zero.
 * @property {object} synthetic Replies for provider-free rehearsals, and optionally the calls that fail in one of them.
 * @property {{evaluator: string, criteria: string[]}} acceptance Every criterion named here has to get a result.
 * @property {{sanitized: string[], private: string[], publicAnswers?: boolean}} evidence For the reader. `publicAnswers` lets the
 *   bounded answers of a harmless fixture into the signed receipt, so that a person can read them without this computer.
 * @property {string[]} cleanup For the reader.
 * @property {string[]} unsupported For the reader. @property {string[]} limitations For the reader.
 */

export class HostedContractError extends Error {
  constructor(code, field) { super(field ? `${code} (${field})` : code); this.name = 'HostedContractError'; this.code = code; this.field = field; }
}
export function requireHosted(condition, code, field) { if (!condition) throw new HostedContractError(code, field); }

/** No provider key may be where a run is controlled. Only names are inspected, and no value is read. */
export function assertNoProviderCredential(environment) {
  requireHosted(!Object.keys(environment).some(name => /(?:OPENAI|ANTHROPIC|GEMINI|MISTRAL|COHERE|GROQ|AZURE_AI|BEDROCK).*KEY/iu.test(name)),
    'LIVE_VALIDATION_HOSTED_LOCAL_CREDENTIAL_FORBIDDEN');
}
/** A dedicated remote controller uses only protected input, so it may not hold any other credential either. */
export function assertRemoteRehearsalEnvironment(environment) {
  requireHosted(!environment.GITHUB_ACTIONS, 'LIVE_VALIDATION_HOSTED_INVOCATION_INVALID');
  assertNoProviderCredential(environment);
  assertValidationRoleCredentials('hosted', Object.fromEntries(Object.keys(environment).map(name => [name.toUpperCase(), ''])));
}

const SHA = /^(?!0{40}$)[a-f0-9]{40}$/u;
/**
 * What a run checks. A pull request names its number and its base. A commit of this repository without one names
 * neither, and both are null. Anything in between is no subject.
 */
export const isHostedSubject = ({ prNumber, baseSha }) => prNumber === null ? baseSha === null
  : Number.isSafeInteger(prNumber) && prNumber > 0 && SHA.test(baseSha ?? '');

/** The controller and an external connection must agree on the same one-shot plan. */
export function hostedPlanDigest({ pr, controllerSha, targetSha256, profile, profileSha256, attempt, stage, clientScope }) {
  requireHosted(isHostedSubject(pr), 'LIVE_VALIDATION_HOSTED_SUBJECT_INVALID');
  return validationHash({ version: 'arcanos-hosted-plan/v1', prNumber: pr.prNumber, commitSha: pr.commitSha, baseSha: pr.baseSha, treeSha: pr.treeSha,
    controllerRevision: controllerSha, target: 'railway', targetSha256, profile: { id: profile.id, version: profile.version, sha256: profileSha256 },
    limits: { ...profile.limits }, attempt, ...stage, ...clientScope });
}

const INVALID = 'LIVE_VALIDATION_HOSTED_PROFILE_INVALID';
const plain = value => value !== null && typeof value === 'object' && Object.getPrototypeOf(value) === Object.prototype;
// Each check receives the value and its path, and throws the path of the first field that does not match.
const rule = test => (value, path) => requireHosted(test(value), INVALID, path);
const text = (maximum, pattern) => rule(value => typeof value === 'string' && value.length > 0 && value.length <= maximum
  && value === value.trim() && (!pattern || pattern.test(value)));
const integer = (minimum, maximum) => rule(value => Number.isSafeInteger(value) && value >= minimum && value <= maximum);
const oneOf = (...items) => rule(value => items.includes(value));
const flag = rule(value => typeof value === 'boolean');
const share = maximum => rule(value => typeof value === 'number' && value >= 0 && value <= maximum);
const rate = rule(value => typeof value === 'number' && Number.isFinite(value) && value > 0 && value <= 1_000);
const list = (item, minimum, maximum, unique) => (value, path) => {
  requireHosted(Array.isArray(value) && value.length >= minimum && value.length <= maximum, INVALID, path);
  value.forEach((entry, index) => item(entry, `${path}[${index}]`));
  if (unique) requireHosted(new Set(value.map(unique)).size === value.length, INVALID, path);
};
const shape = (required, optional = {}) => (value, path) => {
  requireHosted(plain(value), INVALID, path);
  for (const key of Object.keys(required)) requireHosted(Object.hasOwn(value, key), INVALID, `${path}.${key}`);
  for (const key of Object.keys(value)) {
    const check = Object.hasOwn(required, key) ? required[key] : Object.hasOwn(optional, key) ? optional[key] : undefined;
    requireHosted(check, INVALID, `${path}.${key}`);
    check(value[key], `${path}.${key}`);
  }
};
const map = (keyPattern, item, maximum) => (value, path) => {
  requireHosted(plain(value) && Object.keys(value).length <= maximum, INVALID, path);
  for (const [key, entry] of Object.entries(value)) {
    requireHosted(keyPattern.test(key), INVALID, `${path}.${key}`);
    item(entry, `${path}.${key}`);
  }
};
const same = value => value;
const SLUG = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/u;
const slug = text(64, SLUG);
const sentence = text(400);
const ENVIRONMENT_NAME = /^[A-Z][A-Z0-9_]{1,80}$/u;
const MODEL = /^[a-z0-9][a-z0-9._-]{1,80}$/u;

/** Names that only the trusted launcher may set, and anything that looks like a credential or a destination. */
const LAUNCHER_OWNED = /^(?:PORT|HOST|PATH|HOME|TMPDIR|TEMP|TMP|DATABASE_URL|ARC_LOG_PATH|ARC_MEMORY_PATH)$|^(?:NODE_|OPENAI_|RAILWAY_|PG|ARCANOS_VALIDATION_)|(?:_URL|_ORIGIN|_HOST|_ENDPOINT|_KEY|_TOKEN|_SECRET|_PASSWORD|_CREDENTIALS?)$/u;
const LAUNCHER_EXCEPTIONS = new Set(['NODE_ENV', 'OPENAI_MAX_RETRIES', 'OPENAI_STORE']);
export const isHostedEnvironmentNameAllowed = name => ENVIRONMENT_NAME.test(name)
  && (LAUNCHER_EXCEPTIONS.has(name) || !LAUNCHER_OWNED.test(name));
/**
 * A reviewed setting is one short word. That leaves no room for a URL, a host with a port, a connection string or a
 * list, and the usual kinds of keys are refused as well. A reviewer still has to read every value: a short password
 * looks like any other word.
 */
const isHostedEnvironmentValueAllowed = (name, value) => /^[A-Za-z0-9][A-Za-z0-9._/-]{0,39}$/u.test(value) && !/^(?:(?:sk|pk|gh[a-z]|xox[a-z])[-_]|ey[A-Za-z0-9_-]{20}|AKIA|AIza)/u.test(value)
  && (/RETR(?:Y|IES)/u.test(name) ? value === '0' : !/ATTEMPT|TRIES/u.test(name) || value === '1');

const stage = shape({ id: slug, model: text(81, MODEL), maxOutputTokens: integer(1, HOSTED_PLATFORM_CAPS.maxOutputTokensPerRequest), bindsUnit: flag,
  reasoningEfforts: list(oneOf('none', 'low', 'medium', 'high'), 1, 4, same) }, { formatPrefix: text(80), systemIncludes: text(200),
  // The sampling settings that this stage sends. Without this entry it may send none.
  sampling: shape({ temperature: share(2), topP: share(1) }) });
const syntheticReply = shape({}, { text: text(8_000), jsonByFormat: map(/^[a-z0-9_]{1,80}$/u, rule(plain), 8), byUnit: map(SLUG, text(8_000), 64) });
/** Where a value is in a JSON body, for example ["result", "text"]. */
const KEYS = list(text(40, /^[a-zA-Z]+$/u), 1, 6);
const PROFILE = shape({
  contract: oneOf(HOSTED_PROFILE_CONTRACT), id: slug, version: integer(1, 1_000), domain: slug, covers: list(slug, 1, 16, same),
  defaultForPullRequests: list(integer(1, 1_000_000_000), 0, 16, same),
  targets: list(oneOf('railway'), 1, 1, same), modes: list(oneOf(...HOSTED_MODES), 1, 2, same),
  infrastructure: shape({
    postgres: (value, path) => value === null || shape({ major: integer(1, 99) })(value, path),
    redis: (value, path) => value === null || shape({ major: integer(1, 99) })(value, path), workers: integer(0, 16), nativeWindowsClient: flag
  }),
  driver: slug,
  fixture: shape({ id: slug, units: list(shape({ id: slug, prompt: text(1_536) }), 0, HOSTED_PLATFORM_CAPS.maxSubmissions, item => item.id) }),
  candidate: shape({
    entry: text(120, /^dist\/[a-z0-9-]+\.js$/u), readinessPath: text(120, /^\/[a-z0-9/-]*$/u),
    environment: map(ENVIRONMENT_NAME, text(200), 64), generatedSecrets: list(text(81, ENVIRONMENT_NAME), 0, 8, same),
    databaseEvidence: list(shape({ id: slug, sql: text(600, /^SELECT [^;]+$/u) }), 0, 8, item => item.id)
  }),
  ingress: shape({ routes: list(shape({ id: slug, method: oneOf('GET', 'POST'), path: text(120, /^\/[a-z0-9{}/_-]*$/u),
    maxBodyBytes: integer(0, 1_048_576), submission: flag }, { promptPath: KEYS, answerPath: KEYS }), 0, 16, item => item.id) }),
  provider: shape({
    models: list(shape({ id: text(81, MODEL), inputMicroUsdPerToken: rate, outputMicroUsdPerToken: rate }), 0, 8, item => item.id),
    operations: shape(Object.fromEntries(Object.entries(HOSTED_PROVIDER_OPERATIONS).map(([name, policies]) => [name, oneOf(...policies)]))),
    credentialChecks: list(text(81, MODEL), 0, 8, same), stages: list(stage, 0, 16, item => item.id),
    requestTimeoutMs: integer(1_000, 120_000)
  }),
  limits: shape(Object.fromEntries(Object.entries(HOSTED_PLATFORM_CAPS).map(([name, cap]) => [name, integer(SPENDING_LIMITS.includes(name) ? 0 : 1, cap)]))),
  // Declared so that a reviewer sees them. No profile can turn a retry on.
  retries: shape({ provider: oneOf(0), job: oneOf(0), replacementGeneration: oneOf(0) }),
  synthetic: shape({ delayMs: map(/^[a-z0-9-]+(?:\/[a-z0-9-]+)?$/u, integer(0, 30_000), 32), replies: map(SLUG, syntheticReply, 16) }, {
    contextUnit: shape({ unit: slug, requires: text(400), otherwise: text(400) }),
    // How one call fails: with an error, without an answer in time, refused, cut off, or with a text that the backend itself has to reject.
    failures: map(/^[a-z0-9-]+\/[a-z0-9-]+$/u, shape({}, { error: oneOf(true), timeout: oneOf(true), refusal: text(400), incomplete: oneOf('max_output_tokens', 'content_filter'), text: text(400) }), 16)
  }),
  acceptance: shape({ evaluator: text(80, /^[a-z0-9-]+\/v[1-9]$/u), criteria: list(slug, 1, 24, same), mayReportIncomplete: list(slug, 0, 8, same) }),
  evidence: shape({ sanitized: list(sentence, 1, 24), private: list(sentence, 0, 24) }, { publicAnswers: flag }),
  cleanup: list(sentence, 1, 24), unsupported: list(sentence, 0, 24), limitations: list(sentence, 0, 24)
}, { rehearsalDriver: oneOf('railway-python', 'railway-suite'), remoteModes: list(oneOf(...HOSTED_MODES), 1, 2, same), suite: slug });

function freeze(value) {
  if (value && typeof value === 'object') { Object.values(value).forEach(freeze); Object.freeze(value); }
  return value;
}

/** Validate one definition, including every relation between its parts, and return an independent frozen copy. */
export function defineHostedProfile(definition) {
  PROFILE(definition, 'profile');
  const profile = structuredClone(definition);
  const check = (condition, field) => requireHosted(condition, INVALID, `profile.${field}`);
  const { infrastructure, limits, provider, fixture, ingress, candidate, synthetic } = profile;
  const models = new Set(provider.models.map(model => model.id));
  const stages = new Set(provider.stages.map(item => item.id));
  const units = new Set(fixture.units.map(item => item.id));

  requireHosted((infrastructure.postgres === null || SUPPORTED_POSTGRES.includes(infrastructure.postgres.major))
    && (infrastructure.redis === null || SUPPORTED_REDIS.includes(infrastructure.redis.major))
    // A worker takes its jobs from the database, so without one it would only look like a tested worker.
    && infrastructure.workers <= SUPPORTED_WORKERS && (infrastructure.workers === 0 || infrastructure.postgres !== null),
  'LIVE_VALIDATION_HOSTED_INFRASTRUCTURE_UNSUPPORTED', 'profile.infrastructure');
  check(profile.covers.includes(profile.domain), 'covers');
  check(!profile.remoteModes || profile.rehearsalDriver && profile.remoteModes.every(mode => profile.modes.includes(mode)), 'remoteModes');
  check((profile.rehearsalDriver === 'railway-suite') === (profile.suite !== undefined), 'suite');
  if (profile.suite) {
    // A suite runs commands that the candidate already has. It has no question, no route, no model and nothing to spend.
    check(units.size === 0 && ingress.routes.length === 0 && models.size === 0 && stages.size === 0 && provider.credentialChecks.length === 0
      && Object.values(provider.operations).every(policy => policy === 'refuse') && profile.modes.join() === 'rehearsal' && !infrastructure.nativeWindowsClient
      && SPENDING_LIMITS.every(name => limits[name] === 0) && limits.maxConcurrency === 1 && candidate.databaseEvidence.length === 0
      && Object.keys(synthetic.replies).length === 0 && Object.keys(synthetic.delayMs).length === 0 && !synthetic.contextUnit && !synthetic.failures
      && profile.acceptance.mayReportIncomplete.length === 0, 'suite');
    for (const [name, value] of Object.entries(candidate.environment)) check(isHostedEnvironmentNameAllowed(name) && isHostedEnvironmentValueAllowed(name, value), `candidate.environment.${name}`);
    return freeze(profile);
  }
  check(units.size > 0 && ingress.routes.length > 0 && models.size > 0 && stages.size > 0 && provider.operations.responses === 'forward', 'provider');
  check(SPENDING_LIMITS.every(name => limits[name] >= 1), 'limits');
  // The guard recognizes a question inside a longer text, so none may be a part of another one.
  check(fixture.units.every(item => fixture.units.every(other => other === item || !item.prompt.includes(other.prompt))), 'fixture.units');
  check(limits.maxSubmissions === units.size, 'limits.maxSubmissions');
  // Every call is booked to the question that was admitted last, so questions come one after the other.
  check(limits.maxConcurrency === 1 || units.size === 1, 'limits.maxConcurrency');
  check(limits.maxInputTokensPerRequest + limits.maxOutputTokensPerRequest <= limits.maxTotalTokens, 'limits.maxTotalTokens');
  check(provider.stages.every(item => models.has(item.model) && item.maxOutputTokens <= limits.maxOutputTokensPerRequest), 'provider.stages');
  check(provider.stages.some(item => item.bindsUnit), 'provider.stages');
  check(provider.credentialChecks.every(id => models.has(id)), 'provider.credentialChecks');
  check(provider.credentialChecks.length < limits.maxRequests, 'provider.credentialChecks');
  check(!profile.modes.includes('paid') || provider.credentialChecks.length === models.size, 'provider.credentialChecks');
  check(ingress.routes.some(route => route.submission)
    && ingress.routes.every(route => route.submission === (route.method === 'POST') && (route.maxBodyBytes > 0) === route.submission
      && (route.promptPath !== undefined) === route.submission)
    && new Set(ingress.routes.map(route => route.method + route.path)).size === ingress.routes.length
    && ingress.routes.every(route => /^(?:[^{}]|\{uuid\})*$/u.test(route.path)), 'ingress.routes');
  for (const [name, value] of Object.entries(candidate.environment)) check(isHostedEnvironmentNameAllowed(name) && isHostedEnvironmentValueAllowed(name, value), `candidate.environment.${name}`);
  check(candidate.generatedSecrets.every(name => !Object.hasOwn(candidate.environment, name)), 'candidate.generatedSecrets');
  check(candidate.databaseEvidence.length === 0 || infrastructure.postgres !== null, 'candidate.databaseEvidence');
  check(Object.keys(synthetic.replies).length === stages.size && Object.keys(synthetic.replies).every(id => stages.has(id))
    && Object.keys(synthetic.delayMs).every(key => {
      const [stageId, unitId] = key.split('/');
      return stages.has(stageId) && (unitId === undefined || units.has(unitId));
    }), 'synthetic.replies');
  for (const [id, reply] of Object.entries(synthetic.replies)) {
    check(Object.keys(reply).length === 1 && (!reply.byUnit || Object.keys(reply.byUnit).every(unit => units.has(unit))
      && Object.keys(reply.byUnit).length === units.size), `synthetic.replies.${id}`);
  }
  check(!synthetic.contextUnit || units.has(synthetic.contextUnit.unit), 'synthetic.contextUnit');
  check(Object.entries(synthetic.failures ?? {}).every(([key, failure]) => { const [stageId, unitId] = key.split('/'); return stages.has(stageId) && units.has(unitId) && Object.keys(failure).length === 1; }), 'synthetic.failures');
  check(profile.acceptance.mayReportIncomplete.every(id => units.has(id)), 'acceptance.mayReportIncomplete');
  return freeze(profile);
}

/**
 * The reviewed set of profiles. Each entry pins the digest of its definition, so any edit to a definition,
 * its limits or its fixture has to be repeated in the trusted registry before the profile is usable.
 */
export function createHostedProfileRegistry(entries) {
  const profiles = new Map(entries.map(({ definition, sha256 }) => {
    const profile = defineHostedProfile(definition);
    requireHosted(validationHash(profile) === sha256, 'LIVE_VALIDATION_HOSTED_PROFILE_UNREVIEWED', profile.id);
    return [profile.id, { profile, sha256 }];
  }));
  requireHosted(profiles.size === entries.length, 'LIVE_VALIDATION_HOSTED_PROFILE_DUPLICATE');
  const pullRequests = [...profiles.values()].flatMap(({ profile }) => profile.defaultForPullRequests);
  requireHosted(new Set(pullRequests).size === pullRequests.length, 'LIVE_VALIDATION_HOSTED_PROFILE_DUPLICATE');
  const find = test => [...profiles.values()].map(entry => entry.profile).filter(test);
  const read = id => {
    const entry = typeof id === 'string' ? profiles.get(id) : undefined;
    requireHosted(entry, 'LIVE_VALIDATION_HOSTED_PROFILE_UNREGISTERED', typeof id === 'string' ? id.slice(0, 64) : undefined);
    return entry;
  };
  return Object.freeze({
    ids: Object.freeze([...profiles.keys()]), has: id => profiles.has(id),
    get: id => read(id).profile, digest: id => read(id).sha256,
    forDomain: domain => find(profile => profile.covers.includes(domain)),
    forPullRequest: number => find(profile => profile.defaultForPullRequests.includes(number))
  });
}
