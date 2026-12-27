import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { LIVE_VALIDATION_DAEMON_MODELS } from './live-validation-core-policy.mjs';
import { assertHostedAuthorization, createHostedAuthorization } from './live-validation-hosted-authorization.mjs';
import { HOSTED_TRUSTED_FILES, hostedTrustedSourceSha256, readHostedSource } from './live-validation-hosted-build.mjs';
import { allowsRemoteClient, createHostedProfileRegistry, defineHostedProfile, HOSTED_CREDENTIAL_CHECK_TIMEOUT_MS, HOSTED_PLATFORM_CAPS, hostedAdmissionTimeoutMs, hostedPlanDigest, hostedRehearsalKindsOf,
  hostedRehearsalsOf, isHostedEnvironmentNameAllowed, isHostedSubject } from './live-validation-hosted-contract.mjs';
import { HOSTED_PROFILES } from './live-validation-hosted-profiles.mjs';
import { CANDIDATE_SHA, CONTROLLER_SHA, lessonDefinition, registryOf, roleIdentity, scoreDefinition, TREE_SHA } from './live-validation-hosted-testkit.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const invalid = { code: 'LIVE_VALIDATION_HOSTED_PROFILE_INVALID' };
const read = name => readFileSync(path.join(ROOT, name), 'utf8');

test('unrelated domains share one registry and keep their own limits, stages and infrastructure', () => {
  const registry = registryOf(lessonDefinition(), scoreDefinition({ infrastructure: { ...scoreDefinition().infrastructure, postgres: { major: 18 } } }));
  assert.deepEqual(registry.ids, ['synthetic-lesson', 'synthetic-score']);
  const [lesson, score] = registry.ids.map(id => registry.get(id));
  assert.equal(lesson.limits.maxSpendMicroUsd, 6_000);
  assert.equal(score.limits.maxSpendMicroUsd, 90_000);
  assert.deepEqual([lesson.limits.maxConcurrency, score.limits.maxConcurrency], [1, 2]);
  assert.deepEqual([lesson, score].map(profile => profile.infrastructure.postgres), [null, { major: 18 }]);
  assert.deepEqual(registry.forDomain('synthetic-sports').map(profile => profile.id), ['synthetic-score']);
  assert.deepEqual(registry.forPullRequest(11).map(profile => profile.id), ['synthetic-lesson']);
  assert.deepEqual(registry.forPullRequest(9910), []);
  assert.throws(() => { lesson.limits.maxRequests = 64; }, TypeError);
});

test('an unregistered, edited or duplicated profile cannot be used', () => {
  const registry = registryOf(lessonDefinition());
  for (const id of ['gaming-guide', '__proto__', 'constructor', undefined, {}]) assert.throws(() => registry.get(id), { code: 'LIVE_VALIDATION_HOSTED_PROFILE_UNREGISTERED' });
  const edited = lessonDefinition(); edited.limits = { ...edited.limits, maxRequests: 5 };
  assert.throws(() => createHostedProfileRegistry([{ definition: edited, sha256: registry.digest('synthetic-lesson') }]), { code: 'LIVE_VALIDATION_HOSTED_PROFILE_UNREVIEWED' });
  assert.throws(() => registryOf(lessonDefinition(), lessonDefinition()), { code: 'LIVE_VALIDATION_HOSTED_PROFILE_DUPLICATE' });
  assert.throws(() => registryOf(lessonDefinition(), scoreDefinition({ defaultForPullRequests: [11] })), { code: 'LIVE_VALIDATION_HOSTED_PROFILE_DUPLICATE' });
});

test('no profile can exceed a platform ceiling, enable a retry or add a field', () => {
  for (const [name, cap] of Object.entries(HOSTED_PLATFORM_CAPS)) {
    for (const value of [cap + 1, 0, -1, 1.5, '4', null]) {
      assert.throws(() => defineHostedProfile(lessonDefinition({ limits: { ...lessonDefinition().limits, [name]: value } })), invalid, `${name}=${value}`);
    }
  }
  for (const name of ['provider', 'job', 'replacementGeneration']) {
    assert.throws(() => defineHostedProfile(lessonDefinition({ retries: { ...lessonDefinition().retries, [name]: 1 } })), { ...invalid, field: `profile.retries.${name}` });
  }
  for (const change of [{ apiKey: 'x' }, { targets: ['production'] }, { modes: ['paid', 'free'] }, { contract: 'arcanos-hosted-profile/v2' }]) {
    assert.throws(() => defineHostedProfile(lessonDefinition(change)), invalid);
  }
  const { evidence: _evidence, ...missing } = lessonDefinition();
  assert.throws(() => defineHostedProfile(missing), { ...invalid, field: 'profile.evidence' });
});

test('a profile cannot set a credential, a destination or another setting that the launcher owns', () => {
  const names = ['OPENAI_API_KEY', 'OPENAI_BASE_URL', 'DATABASE_URL', 'NODE_OPTIONS', 'RAILWAY_TOKEN', 'PORT', 'HOST', 'PATH', 'PGHOST', 'NOTION_TOKEN', 'SOME_SECRET', 'REDIS_URL',
    'ARCANOS_VALIDATION_PROFILE', 'STATUS_ENDPOINT', 'lower_case'];
  for (const name of names) {
    assert.equal(isHostedEnvironmentNameAllowed(name), false, name);
    assert.throws(() => defineHostedProfile(lessonDefinition({ candidate: { ...lessonDefinition().candidate, environment: { [name]: 'x' } } })), invalid, name);
  }
  for (const name of ['NODE_ENV', 'OPENAI_MAX_RETRIES', 'RUN_WORKERS']) assert.equal(isHostedEnvironmentNameAllowed(name), true, name);
  // The name can look harmless. Its value still must not be an address, a credential or a retry.
  const define = environment => defineHostedProfile(lessonDefinition({ candidate: { ...lessonDefinition().candidate, environment } }));
  for (const [name, value] of [['STATUS_PAGE', 'https://example.com'], ['CACHE', 'redis://cache:6379'], ['HTTPS_PROXY', 'proxy.example.com:3128'], ['WEBHOOK', '//example.com/collect'], ['DATABASE_DSN', 'host=production-db.example.com user=postgres'], ['MODE', 'a,b'], ['MODE', 'x'.repeat(41)], ['MODE', 'AKIA' + 'X'.repeat(16)], ['MODE', 'AIza' + 'x'.repeat(30)], ['MODE', 'xoxb-' + '1'.repeat(12)], ['MODE', 'sk-' + 'x'.repeat(20)], ['MODE', 'ghp_' + 'x'.repeat(20)], ['MODE', 'eyJ' + 'x'.repeat(30)], ['OPENAI_MAX_RETRIES', '1'], ['JOB_MAX_RETRIES', '5'], ['RETRY_COUNT', '2'], ['MAX_ATTEMPTS', '5'], ['JOB_TRIES', '2']]) {
    assert.throws(() => define({ [name]: value }), { ...invalid, field: `profile.candidate.environment.${name}` }, `${name}=${value}`);
  }
  assert.equal(define({ JOB_MAX_RETRIES: '0', MAX_ATTEMPTS: '1', MODE: 'rules' }).candidate.environment.MODE, 'rules');
});

test('a synthetic failure names one call of the profile and one way to fail', () => {
  const define = failures => defineHostedProfile(lessonDefinition({ synthetic: { ...lessonDefinition().synthetic, failures } }));
  for (const failure of [{ error: true }, { timeout: true }, { refusal: 'No.' }, { incomplete: 'max_output_tokens' }, { text: 'It stops in the' }]) assert.deepEqual(define({ 'answer/sums': failure }).synthetic.failures['answer/sums'], failure);
  for (const failures of [{ 'answer/history': { error: true } }, { 'reasoning/sums': { error: true } }, { 'answer/sums': {} }, { 'answer/sums': { error: true, timeout: true } }, { 'answer/sums': { incomplete: 'tired' } }, { 'answer/sums': { delay: 1 } }, { sums: { error: true } }]) assert.throws(() => define(failures), invalid, JSON.stringify(failures));
});

test('questions that could overlap are refused, because each call is booked to the last admitted one', () => {
  const limits = { ...lessonDefinition().limits, maxConcurrency: 2 };
  assert.throws(() => defineHostedProfile(lessonDefinition({ limits })), { ...invalid, field: 'profile.limits.maxConcurrency' });
  assert.equal(defineHostedProfile(scoreDefinition()).limits.maxConcurrency, 2, 'one question may still need two calls at once');
});

test('nobody gives up on an admission before all of its credential checks could have ended', () => {
  for (const profile of [HOSTED_PROFILES.get('core-daemon-foundation'), defineHostedProfile(lessonDefinition())]) {
    assert.ok(hostedAdmissionTimeoutMs(profile) > profile.provider.credentialChecks.length * HOSTED_CREDENTIAL_CHECK_TIMEOUT_MS, profile.id);
  }
});

/** A pull request, a commit without one, and everything in between. */
const PULL = { prNumber: 11, baseSha: 'b'.repeat(40) }; const NONE = { prNumber: null, baseSha: null };
const HALF = [{ prNumber: null }, { baseSha: null }, { ...PULL, prNumber: null }, { ...PULL, baseSha: null }, { ...NONE, prNumber: undefined }, { ...NONE, baseSha: undefined }, { ...PULL, prNumber: 0 }, { ...PULL, prNumber: '11' },
  { ...PULL, baseSha: '0'.repeat(40) }, { ...PULL, baseSha: 'main' }, {}];

test('a plan of a pull request keeps the digest that it always had, and a commit without one gets its own', () => {
  const plan = { controllerSha: CONTROLLER_SHA, targetSha256: 'e'.repeat(64), profile: { id: 'synthetic-lesson', version: 1, limits: { maxRequests: 4, maxSpendMicroUsd: 6_000 } }, profileSha256: 'f'.repeat(64), attempt: 1,
    stage: { mode: 'paid', rehearsal: null }, clientScope: {} };
  const digest = pr => hostedPlanDigest({ ...plan, pr: { commitSha: CANDIDATE_SHA, treeSha: TREE_SHA, ...pr } });
  // Computed with the formula of PR 1638. An approval that somebody has already given must not silently mean another plan.
  assert.equal(digest(PULL), 'f2da8619ff641bfba464394d76fc1fe376bdea04cc7c53d8fde9416ff5028713');
  assert.match(digest(NONE), /^[a-f0-9]{64}$/u);
  assert.equal(new Set([digest(PULL), digest(NONE), digest({ ...PULL, prNumber: 12 }), digest({ ...NONE, commitSha: '1'.repeat(40) }), digest({ ...NONE, treeSha: '1'.repeat(40) })]).size, 5);
  // How the commit was selected is no part of it. A plan for main stays valid under the commit's own name when main moves on.
  assert.equal(digest({ ...NONE, source: 'main', containedIn: 'main' }), digest({ ...NONE, source: 'commit' }));
  for (const half of HALF) {
    assert.equal(isHostedSubject(half), false, JSON.stringify(half));
    assert.throws(() => digest(half), { code: 'LIVE_VALIDATION_HOSTED_SUBJECT_INVALID' }, JSON.stringify(half));
  }
});

test('an authorization names a pull request with its base or a commit without both, and nothing in between', () => {
  const registry = registryOf(lessonDefinition()); const profile = registry.get('synthetic-lesson');
  const roles = Object.fromEntries(['guard', 'ingress', 'candidate'].map(role => [role, roleIdentity(role)]));
  const grant = (pr, change = {}) => ({ ...createHostedAuthorization({ runId: randomUUID(), attempt: 1, mode: 'rehearsal', rehearsal: 'normal', pr: { commitSha: CANDIDATE_SHA, ...pr }, controllerSha: CONTROLLER_SHA, planSha256: '1'.repeat(64), profile,
    profileSha256: registry.digest(profile.id), targetSha256: '2'.repeat(64), candidateManifestSha256: '3'.repeat(64), roles, credentials: { clientSha256: '4'.repeat(64), ingressSha256: '5'.repeat(64), providerSha256: '6'.repeat(64) } }), ...change });
  const check = value => assertHostedAuthorization(value, { registry, identity: roles.guard });
  for (const pr of [PULL, NONE]) assert.equal(check(grant(pr)), profile);
  assert.deepEqual([grant(NONE).prNumber, grant(NONE).baseSha], [null, null]);
  for (const half of HALF) assert.throws(() => check(grant(half)), { code: 'LIVE_VALIDATION_HOSTED_AUTHORIZATION_INVALID' }, JSON.stringify(half));
  // The kinds of a profile decide, and this one declares no failing calls.
  assert.throws(() => check(grant(NONE, { rehearsal: 'failures' })), { code: 'LIVE_VALIDATION_HOSTED_MODE_UNSUPPORTED' });
});

/** Existing checks instead of a conversation, as the suite catalog declares them. */
const suiteDefinition = (change = {}) => { const base = lessonDefinition(); return { ...base, id: 'suite-synthetic', domain: 'synthetic-school', defaultForPullRequests: [], modes: ['rehearsal'], suite: 'synthetic', rehearsalDriver: 'railway-suite', driver: 'railway-suite',
  fixture: { id: 'suite-synthetic', units: [] }, ingress: { routes: [] }, candidate: { ...base.candidate, generatedSecrets: [] },
  provider: { models: [], operations: { responses: 'refuse', modelList: 'refuse', modelLookup: 'refuse', embeddings: 'refuse' }, credentialChecks: [], stages: [], requestTimeoutMs: 1_000 },
  limits: { maxSubmissions: 0, maxRequests: 0, maxSpendMicroUsd: 0, maxTotalTokens: 0, maxInputTokensPerRequest: 0, maxOutputTokensPerRequest: 0, maxConcurrency: 1, durationMs: 60_000 },
  synthetic: { delayMs: {}, replies: {} }, acceptance: { evaluator: 'repository-suite/v1', criteria: ['checks'], mayReportIncomplete: [] }, ...change }; };

test('a suite can neither ask nor spend, and a conversation cannot declare that it needs no limit', () => {
  const suite = defineHostedProfile(suiteDefinition()); const lesson = defineHostedProfile(lessonDefinition());
  assert.deepEqual([hostedRehearsalsOf(suite), hostedRehearsalKindsOf(suite)], [['normal'], ['normal']]);
  assert.deepEqual([hostedRehearsalsOf(lesson), hostedRehearsalKindsOf(lesson)], [['normal', 'maximum', 'interrupted'], ['normal', 'maximum', 'interrupted']]);
  const base = lessonDefinition(); const { limits, provider } = suiteDefinition();
  for (const change of [{ modes: ['rehearsal', 'paid'] }, { fixture: base.fixture }, { ingress: base.ingress }, { provider: { ...provider, models: base.provider.models } }, { provider: { ...provider, operations: { ...provider.operations, modelList: 'local' } } },
    { provider: { ...provider, operations: { ...provider.operations, responses: 'forward' } } }, { synthetic: base.synthetic }, { rehearsalDriver: 'railway-python' }, { suite: undefined }, { acceptance: { ...base.acceptance, mayReportIncomplete: ['sums'] } },
    ...['maxSubmissions', 'maxRequests', 'maxSpendMicroUsd', 'maxTotalTokens', 'maxInputTokensPerRequest', 'maxOutputTokensPerRequest'].map(name => ({ limits: { ...limits, [name]: 1 } })), { limits: { ...limits, maxConcurrency: 2 } }]) {
    assert.throws(() => defineHostedProfile(suiteDefinition(change)), invalid, JSON.stringify(change));
  }
});

test('the client next to the candidate may rehearse, and may be paid only if the profile says so', () => {
  const define = change => defineHostedProfile(lessonDefinition(change));
  const allowed = profile => ['rehearsal', 'paid'].filter(mode => allowsRemoteClient(profile, mode));
  assert.deepEqual([allowed(define({})), allowed(define({ rehearsalDriver: 'railway-python' })), allowed(define({ rehearsalDriver: 'railway-python', remoteModes: ['rehearsal', 'paid'] })), allowed(defineHostedProfile(suiteDefinition()))],
    [[], ['rehearsal'], ['rehearsal', 'paid'], ['rehearsal']]);
  for (const change of [{ remoteModes: ['rehearsal'] }, { rehearsalDriver: 'railway-python', modes: ['rehearsal'], remoteModes: ['rehearsal', 'paid'] }, { rehearsalDriver: 'railway-python', remoteModes: [] }, { rehearsalDriver: 'railway-suite' }]) {
    assert.throws(() => define(change), invalid, JSON.stringify(change));
  }
});

test('unsupported infrastructure and provider operations fail explicitly', () => {
  const infrastructure = lessonDefinition().infrastructure;
  const define = change => defineHostedProfile(lessonDefinition({ infrastructure: { ...infrastructure, ...change } }));
  // A worker without the database that holds its jobs would only look like a tested one.
  for (const change of [{ redis: { major: 8 } }, { workers: 1 }, { postgres: { major: 18 }, workers: 2 }, { postgres: { major: 17 } }]) {
    assert.throws(() => define(change), { code: 'LIVE_VALIDATION_HOSTED_INFRASTRUCTURE_UNSUPPORTED' });
  }
  assert.deepEqual(define({ postgres: { major: 18 }, redis: { major: 7 }, workers: 1 }).infrastructure, { postgres: { major: 18 }, redis: { major: 7 }, workers: 1, nativeWindowsClient: false });
  const { provider } = lessonDefinition();
  for (const operations of [{ ...provider.operations, embeddings: 'forward' }, { ...provider.operations, modelLookup: 'forward' }, { ...provider.operations, files: 'forward' }]) {
    assert.throws(() => defineHostedProfile(lessonDefinition({ provider: { ...provider, operations } })), invalid);
  }
  // A paid profile has to check its credential for every model, inside its own request limit.
  assert.throws(() => defineHostedProfile(lessonDefinition({ provider: { ...provider, credentialChecks: [] } })), { ...invalid, field: 'profile.provider.credentialChecks' });
});

test('routes stay closed: no wildcard, no unlisted method and no submission without a bounded body', () => {
  const route = { id: 'lesson', method: 'POST', path: '/lesson', maxBodyBytes: 10, submission: true, promptPath: ['prompt'] };
  defineHostedProfile(lessonDefinition({ ingress: { routes: [route] } }));
  for (const change of [{ path: '/lesson.*' }, { path: '/lesson/{any}' }, { path: '/%2e%2e' }, { path: 'lesson' }, { method: 'DELETE' }, { submission: false }, { maxBodyBytes: 0 }, { maxBodyBytes: 2_000_000 }, { promptPath: [] }, { promptPath: ['a.b'] }]) {
    assert.throws(() => defineHostedProfile(lessonDefinition({ ingress: { routes: [{ ...route, ...change }] } })), invalid, JSON.stringify(change));
  }
});

test('a question is recognizable: it has its place in the request, and is no part of another one', () => {
  const [{ promptPath: _omitted, ...route }] = lessonDefinition().ingress.routes;
  assert.throws(() => defineHostedProfile(lessonDefinition({ ingress: { routes: [route] } })), { ...invalid, field: 'profile.ingress.routes' });
  const units = [{ id: 'sums', prompt: 'Explain sums.' }, { id: 'angles', prompt: 'Explain sums. Then explain angles.' }];
  assert.throws(() => defineHostedProfile(lessonDefinition({ fixture: { id: 'two-lessons', units } })), { ...invalid, field: 'profile.fixture.units' });
});

test('the registered Core profile keeps the approved envelope, questions, prices and candidate', () => {
  const profile = HOSTED_PROFILES.get('core-daemon-foundation');
  assert.deepEqual(HOSTED_PROFILES.forPullRequest(1637), [profile]);
  const { maxSubmissions, maxRequests, maxSpendMicroUsd, durationMs, maxConcurrency } = profile.limits;
  assert.deepEqual({ maxSubmissions, maxRequests, maxSpendMicroUsd, durationMs, maxConcurrency },
    { maxSubmissions: 7, maxRequests: 28, maxSpendMicroUsd: 500_000, durationMs: 900_000, maxConcurrency: 1 });
  assert.deepEqual(profile.retries, { provider: 0, job: 0, replacementGeneration: 0 });
  assert.deepEqual(profile.provider.models, LIVE_VALIDATION_DAEMON_MODELS.map(model => ({ ...model })));
  assert.deepEqual(profile.fixture.units.map(unit => unit.prompt), ['Why is my display flickering?', 'Where is my notebook file located?',
    'Suggest one name for a small bakery that sells rye bread.', 'Make it shorter and say why it fits.',
    'I can visit only two of three suppliers on Friday. A is cheap but far away, B is close but slow, C is fast but expensive. Which two should I visit, and what are you unsure about?',
    'Write a guide to sharpening kitchen knives with five headed sections, one table and one fenced checklist. End with the line END-OF-GUIDE.',
    'Explain how tides form, in three paragraphs.']);
  assert.equal(profile.candidate.environment.GPT_ROUTE_HARD_TIMEOUT_MS, '60000');
  assert.equal(profile.candidate.environment.GPT_ROUTE_ASYNC_CORE_DEFAULT, 'true');
  assert.deepEqual([profile.infrastructure.postgres, profile.infrastructure.nativeWindowsClient], [{ major: 18 }, true]);
});

test('the shared layer names no domain, no pull request and no question', () => {
  // Layer B files and their tests may. This list is what a new profile must not have to change.
  const layerB = /hosted-(?:profiles|acceptance|core-daemon|daemon-fern|daemon-driver|python-driver|containers)\.mjs$|\.test\.mjs$/u;
  const shared = readdirSync(path.join(ROOT, 'scripts')).filter(name => /^(?:live-validation-hosted-|start-live-validation-hosted)/u.test(name) && !layerB.test(name));
  assert.ok(shared.length >= 14, shared.join());
  const words = /\b(?:1637|gaming|tutor|booker|backstage|trinity|core|daemon|bakery|tides|knife)\b/iu;
  for (const name of shared) {
    const text = read('scripts/' + name).split('\n').filter(line => !/\.(?:mjs|json)'/u.test(line)).join('\n'); // Imports, and the file list of the image.
    assert.doesNotMatch(text, words, name);
  }
});

test('the trusted image holds exactly the files that the roles import, and nothing from npm', () => {
  // The preload is named on a command line, and so is the check that the suite "startup" starts as a program.
  const found = new Set(); const queue = ['scripts/start-live-validation-hosted.mjs', 'scripts/live-validation-hosted-egress.mjs', 'scripts/live-validation-startup.mjs'];
  while (queue.length) {
    const name = queue.pop();
    if (found.has(name)) continue;
    found.add(name);
    if (!name.endsWith('.mjs')) continue;
    for (const [, specifier] of read(name).matchAll(/^(?:import '|(?:import|export) [^;='"]*? from ')([^']+)'/gmu)) {
      if (specifier.startsWith('.')) queue.push(path.posix.join(path.posix.dirname(name), specifier));
      else assert.match(specifier, /^node:/u, `${name} imports ${specifier}`);
    }
  }
  assert.deepEqual([...found].sort(), [...HOSTED_TRUSTED_FILES].sort());
  for (const file of ['trusted', 'candidate']) {
    const text = read(`infra/live-validation/hosted/${file}.Dockerfile`);
    for (const name of HOSTED_TRUSTED_FILES) assert.ok(text.includes(name), `${file}.Dockerfile lacks ${name}`);
    assert.equal((text.match(/scripts\/[a-z-]+\.mjs/gu) ?? []).filter(name => !HOSTED_TRUSTED_FILES.includes(name)).length, 0);
  }
});

test('the source digest changes with any trusted file', () => {
  const source = readHostedSource(ROOT); const digest = hostedTrustedSourceSha256(source);
  assert.match(digest, /^[a-f0-9]{64}$/u);
  for (const changed of HOSTED_TRUSTED_FILES) {
    assert.notEqual(hostedTrustedSourceSha256(name => name === changed ? Buffer.concat([source(name), Buffer.from(' ')]) : source(name)), digest, changed);
  }
});
