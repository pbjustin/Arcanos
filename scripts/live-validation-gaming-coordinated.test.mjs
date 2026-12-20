import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { createConnection } from 'node:net';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { LIVE_VALIDATION_CORE_REGRESSION_MODELS } from './live-validation-core-policy.mjs';
import { validationHash } from './live-validation-bootstrap.mjs';
import { COORDINATED_CASES as ids, COORDINATED_LIMITS as limits, COORDINATED_PROFILE as profile,
  COORDINATED_SLOT as slot, COORDINATED_SWTOR_CASE as swtor, COORDINATED_RELEASE_PR as stablePr, coordinatedLimits, createLiveValidationBudget } from './live-validation-budget.mjs';
import { checkedGamingResult, firstCoordinatedFailure, matchesCoordinatedOracle, projectCoordinatedPipelineStage,
  runCoordinatedGaming } from './live-validation-gaming-coordinated.mjs';
import { localValidationChildEnvironment } from './live-validation-local.mjs';
import { LIVE_VALIDATION_RESPONSES_URL } from './live-validation-egress.mjs';
import { createLiveValidationProvider } from './live-validation-provider.mjs';
import { readLiveValidationProfiles, scopedLiveValidationSuite } from './live-validation-profiles.mjs';
import { LIVE_VALIDATION_PROJECT_ID, LIVE_VALIDATION_TARGET_VERSION, validateLiveValidationTarget } from './live-validation-target.mjs';
import { selectUniversalValidation } from './live-validation-universal-policy.mjs';
import { parseUniversalLiveArguments, runUniversalLiveValidation } from './validate-live.mjs';

const root = path.resolve(import.meta.dirname, '..');
const head = 'a'.repeat(40);
const target = { version: LIVE_VALIDATION_TARGET_VERSION, repository: 'pbjustin/Arcanos', projectId: LIVE_VALIDATION_PROJECT_ID,
  environmentId: randomUUID(), environmentName: 'live-validation', runtimeServiceId: randomUUID(), writes: false,
  publicOrigin: 'https://offline-fixture.up.railway.app', profile, limits,
  models: LIVE_VALIDATION_CORE_REGRESSION_MODELS };
const behavior = 'ARCANOS Behavioral Profile arcanos-behavior/v1\nFixture instructions';
const suite = readLiveValidationProfiles(root, profile);
const singleSuite = { ...suite, profiles: [suite.profiles[0]] };
const singleArgs = ['--gaming-case', swtor];
const offline = ['--offline-only', '--rehearse'];
const authorization = (hash, caps) => ['--authorize-plan', hash, '--max-provider-requests', String(caps.maxRequests),
  '--max-spend-micro-usd', String(caps.maxSpendMicroUsd), '--local-key-stdin'];

if (process.argv[2] === '--fixture-child' && process.send) {
  const gamingCase = process.argv[3] === swtor ? swtor : undefined;
  const result = await runCoordinatedGaming({ target, gamingCase, identity: { target: 'local', role: 'runtime',
    sourceCommit: head, deploymentId: randomUUID() }, profileHash: validationHash(gamingCase ? singleSuite : suite),
    signal: process.argv[3] === '--cancelled' ? AbortSignal.abort() : AbortSignal.timeout(60_000),
    deadline: Date.now() + 90_000 });
  await new Promise(resolve => process.send(result, resolve));
  process.exit(0);
}

test('six-case Gaming admission is explicit, isolated and fixed to the reviewed proposal', () => {
  const proposal = JSON.parse(readFileSync(path.join(root, 'examples/live-validation/gaming-coordinated-1631.proposal.json')));
  assert.equal(suite.profiles.length, 6);
  for (const [index, entry] of suite.profiles.entries()) {
    const original = proposal.cases[index];
    assert.equal(entry.id, ids[index]);
    assert.equal(entry.id, original.id);
    assert.equal(entry.oracle, original.oracle);
    assert.equal(entry.input.query.question, index === 1 ? proposal.cases[0].question : original.question);
    assert.equal(entry.input.query.storagePolicy, 'transient_only');
    assert.equal(entry.input.query.semanticAssistance.version, 'gaming-semantic-v2');
    assert.equal(entry.input.query.semanticAssistance.requiredSourceUrl, original.requiredSourceUrl);
    assert.deepEqual(entry.input.candidateUrls, original.sourceUrls);
  }
  assert.equal(suite.profiles[1].clarification, proposal.cases[1].question);
  const select = options => selectUniversalValidation({ changedFiles: ['src/services/gamingPipeline.ts'],
    profiles: [profile], target: 'local', prNumber: 1631, ...options });
  assert.deepEqual(select().executions[0].limits, limits);
  assert.ok(!select({ profiles: [] }).executions.some(item => item.profile === profile));
  assert.deepEqual(select({ prNumber: stablePr }).executions[0].limits, limits);
  assert.throws(() => select({ prNumber: stablePr, gamingCase: swtor }), { code: 'LIVE_VALIDATION_SELECTION_INVALID' });
  for (const changes of [{ target: 'railway' }, { profiles: [profile, 'gaming-guide'] }, { prNumber: 1628 }])
    assert.throws(() => select(changes), { code: 'LIVE_VALIDATION_SELECTION_INVALID' });
  assert.throws(() => validateLiveValidationTarget(target), { code: 'LIVE_VALIDATION_LOCAL_ONLY_PROFILE' });
  for (const key of Object.keys(limits)) assert.throws(() => validateLiveValidationTarget({
    ...target, limits: { ...limits, [key]: limits[key] + 1 } }, { local: true }), { code: 'LIVE_VALIDATION_TARGET_LIMITS_INVALID' });
  assert.throws(() => parseUniversalLiveArguments(['--pr', '1631', '--target', 'local', '--profile', profile, '--plan-only']),
    { code: 'LIVE_VALIDATION_COORDINATED_INVALID' });
});

test('only the reviewed Ventures question can use the single-case allowance', () => {
  assert.equal(swtor, 'swtor-ventures');
  assert.deepEqual(coordinatedLimits(), limits);
  assert.deepEqual(coordinatedLimits(swtor), slot);
  assert.deepEqual(scopedLiveValidationSuite(suite, swtor), singleSuite);
  assert.throws(() => scopedLiveValidationSuite(suite, ids[1]), { code: 'LIVE_VALIDATION_GAMING_CASE_INVALID' });
  assert.throws(() => scopedLiveValidationSuite(singleSuite, swtor), { code: 'LIVE_VALIDATION_PROFILE_INVALID' });
  assert.throws(() => validateLiveValidationTarget({ ...target, limits: slot }, { local: true }),
    { code: 'LIVE_VALIDATION_TARGET_LIMITS_INVALID' });
  const parse = (extra, pr = '1631') => parseUniversalLiveArguments(['--pr', pr, '--target', 'local',
    '--profile', profile, '--commit-sha', head, '--candidate-dir', root, '--target-file', path.join(tmpdir(), 'target.json'),
    '--evidence-dir', tmpdir(), ...extra]);
  const hash = 'a'.repeat(64);
  const approve = authorization(hash, slot);
  assert.equal(parse([...singleArgs, ...offline]).gamingCase, swtor);
  assert.equal(parse([...singleArgs, ...approve]).authorization, hash);
  assert.throws(() => parse([...singleArgs, ...offline], String(stablePr)), { code: 'LIVE_VALIDATION_COORDINATED_INVALID' });
  assert.equal(parse(offline, String(stablePr)).prNumber, stablePr);
  for (const id of [...ids.slice(1), 'gaming-semantic-version', 'swtor-ventures,swtorista-followup']) {
    assert.throws(() => parse(['--gaming-case', id, ...offline]), { code: 'LIVE_VALIDATION_GAMING_CASE_INVALID' });
  }
  for (const misuse of [authorization(hash, limits), authorization(hash, { ...slot, maxRequests: 5 }),
    authorization(hash, { ...slot, maxSpendMicroUsd: 600_001 }), approve.slice(0, -1),
    [...offline, '--capture-gaming-failures', '--confirm-encrypted-24h-cleanup'], ['--plan-only']]) {
    assert.throws(() => parse([...singleArgs, ...misuse]));
  }
  assert.throws(() => parse(approve));
});

test('the coordinated target rejects legacy authorities, duplicate roles and pricing drift', () => {
  const good = validateLiveValidationTarget(target, { local: true });
  assert.deepEqual(good.models.map(m => m.id).sort(), ['gpt-6-luna', 'gpt-6.1-sol', 'gpt-6.2-sol']);
  for (const change of [{ id: 'ft:legacy' }, { id: 'gpt-6.1-sol' }, { outputMicroUsdPerToken: 1 }]) {
    const models = target.models.map(m => m.id === 'gpt-6.2-sol' ? { ...m, ...change } : m);
    assert.throws(() => validateLiveValidationTarget({ ...target, models }, { local: true }),
      { code: 'LIVE_VALIDATION_TARGET_MODELS_INVALID' });
    assert.throws(() => createLiveValidationBudget({ ...target, models, gamingCase: ids[0] }),
      { code: 'LIVE_VALIDATION_BUDGET_MODELS_INVALID' });
  }
});

test('a slot cannot borrow money, time, requests or authorization from a neighboring workflow', () => {
  assert.deepEqual(limits, { maxSpendMicroUsd: 3_600_000, maxRequests: 24, maxWorkflows: 6, durationMs: 1_080_000 });
  assert.deepEqual(slot, { maxSpendMicroUsd: 600_000, maxRequests: 4, maxWorkflows: 1, durationMs: 180_000 });
  let now = 10;
  const create = options => createLiveValidationBudget({ ...target, now: () => now, gamingCase: ids[0], ...options });
  assert.throws(() => create({ gamingCase: 'gaming-semantic-version' }), { code: 'LIVE_VALIDATION_GAMING_CASE_INVALID' });
  assert.throws(() => create({ expiresAtMs: now + slot.durationMs + 1 }), { code: 'LIVE_VALIDATION_BUDGET_EXPIRED' });
  const budget = create();
  assert.throws(() => budget.beginWorkflow(ids[1]), { code: 'LIVE_VALIDATION_CASE_FORBIDDEN' });
  budget.beginWorkflow(ids[0]);
  const meta = { stage: 'metadata', model: 'gpt-6-luna', inputTokens: 0, outputTokens: 0 };
  const reservation = budget.reserve(meta);
  assert.throws(() => budget.reserve(meta), { code: 'LIVE_VALIDATION_CONCURRENCY_LIMIT' });
  budget.settle(reservation, { model: meta.model, inputTokens: 0, outputTokens: 0 });
  assert.throws(() => budget.reserve(meta), { code: 'LIVE_VALIDATION_SEMANTIC_REQUEST_LIMIT' });
  const interrupted = create();
  interrupted.beginWorkflow(ids[0]);
  interrupted.reserve({ ...meta, stage: 'generation', inputTokens: 100, outputTokens: 20 });
  now += slot.durationMs;
  assert.throws(() => interrupted.remainingMs(), { code: 'LIVE_VALIDATION_BUDGET_EXPIRED' });
  assert.equal(interrupted.snapshot().usage.reservedSpendMicroUsd, 35);
  assert.equal(interrupted.snapshot().counts.pendingRequests, 1);
});

test('the six representative oracles reject missing qualifications, timing, order and counts', () => {
  const invalid = ['Ventures are character challenges. [1]', 'This guide was published on 2026-10-01. Ventures have stages. [1]',
    'Use a heavy attack, then block the enemy. [1]', "Drive into Pay 'n' Spray to clear the wanted level. [1]",
    'Iron ore turns into silver ore. [1]', 'Craft a spyglass from two amethyst shards and a copper ingot. [1]'];
  for (const [index, id] of ids.entries()) assert.equal(matchesCoordinatedOracle(id, { answer: { response: invalid[index] } }), false);
  for (const [index, response] of [
    [2, 'Block, then immediately avoid a heavy attack. [1]'],
    [3, "Drive into Pay 'n' Spray to clear the wanted level even if the police cannot see you enter. [1]"],
    [4, 'Transmute Mineral Ore converts iron ore to silver ore first. [1]'],
    [5, 'The spyglass does not require two copper ingots and one amethyst shard. [1]'],
    [5, 'To craft the spyglass, use two copper ingots and one amethyst shard. Actually use three copper ingots. [1]']
  ]) assert.equal(matchesCoordinatedOracle(ids[index], { answer: { response } }), false);
});

test('the workflow scores require actual gameplay details and reject reversed actions and added quantities', () => {
  const score = (index, response, fields = {}) => matchesCoordinatedOracle(ids[index], { answer: { response }, ...fields });
  assert.equal(score(0, 'This answer uses the cited documentation for version 8.0 only.\n\nVentures are not challenges. [1]',
    { effectivePatch: '8.0', applicabilityStatus: 'partially_verified' }), false);
  assert.equal(score(1, 'Source published on 2026-01-01. This is pre-release documentation. Compatibility with 8.0 has not been independently verified.\n\nVentures. [1]',
    { applicabilityStatus: 'unverified' }), false);
  assert.equal(score(2, 'Block a hit, then immediately use a strong attack. This move always grants 99 souls. [1]'), false);
  assert.equal(score(3, "Do not drive into Pay 'n' Spray to lose your wanted level if the police cannot see you enter. [1]"), false);
  const recipe = 'To craft a spyglass, use two copper ingots and one amethyst shard';
  assert.equal(score(5, recipe + ' and three diamonds. [1]'), false);
  assert.equal(score(5, recipe + '. You can do this without a furnace. [1]'), true);
});

test('the guarded SDK denies unreviewed models, effort, output bounds and retries before transport', async () => {
  const identity = { sourceCommit: head, deploymentId: randomUUID() };
  let calls = 0;
  for (const [change, headers] of [[{ model: 'gpt-6.1-sol' }], [{ reasoning: { effort: 'high' } }],
    [{ metadata: { arcanos_behavioral_profile: 'arcanos-behavior/v1' }, instructions: behavior }],
    [{ max_output_tokens: 501 }], [{}, { 'x-stainless-retry-count': '1' }]]) {
    const provider = createLiveValidationProvider({ target, identity, gamingCase: ids[0], generationOnly: true,
      replacementProfileInstructions: behavior, apiKey: 'sk-unit-test-fixture-' + 'x'.repeat(40), fetchImplementation: async () => { calls++; throw new Error(); } });
    provider.beginWorkflow(ids[0]);
    const body = JSON.stringify({ input: 'fixture', model: 'gpt-6-luna', reasoning: { effort: 'none' },
      max_output_tokens: 500, ...change });
    await assert.rejects(provider.fetch(LIVE_VALIDATION_RESPONSES_URL, { method: 'POST', body, headers }));
    assert.equal(provider.snapshot().closed, true);
    assert.equal(provider.snapshot().usage.requests, 0);
  }
  assert.equal(calls, 0);
});

test('coordinated stage projection retains existing failure reasons and drops raw event content',
  { skip: !existsSync(path.join(root, 'dist/shared/gaming/liveValidationObservation.js')) }, async () => {
    const observed = await import('../dist/shared/gaming/liveValidationObservation.js');
    const claimCounts = { supported: 0, unsupported: 1, indeterminate: 0, subjectBindingFailures: 0,
      citationBindingFailures: 0, qualifications: 'withheld', rejectionReasons: ['UNSUPPORTED'] };
    const event = { stage: 'generation', phase: 'failed', elapsedMs: 8, generationFailure: 'integrity_rejected',
      integrityFailure: 'UNSUPPORTED_CLAIM', citationResolution: 'RESOLVED_VISIBLE_REFERENCE', claimCounts };
    assert.deepEqual(projectCoordinatedPipelineStage({ ...event, answer: 'raw answer', sourceText: 'raw source' }, observed), {
      status: 'failed', elapsedMs: 8, failureKind: 'integrity_rejected', integrityFailure: 'UNSUPPORTED_CLAIM',
      citationResolution: 'RESOLVED_VISIBLE_REFERENCE', claimCounts });
    assert.deepEqual(projectCoordinatedPipelineStage({ ...event, generationFailure: 'raw',
      integrityFailure: 'raw', citationResolution: 'raw', elapsedMs: Infinity }, observed), { status: 'failed' });
  });

test('coordinated failure projection preserves the first authoritative boundary', () => {
  const failure = 'LIVE_VALIDATION_GAMING_INVALID_GENERATED_ANSWER';
  const integrity = { stage: 'generation', status: 'failed', failureKind: 'integrity_rejected', integrityFailure: 'UNSUPPORTED_CLAIM' };
  const preflight = { stage: 'reasoning', code: 'LIVE_VALIDATION_BUDGET_EXHAUSTED' };
  assert.deepEqual(firstCoordinatedFailure('candidate_submission', failure, integrity, preflight, []), preflight);
  assert.deepEqual(firstCoordinatedFailure('candidate_submission', failure, integrity, undefined, [
    { stage: 'metadata', outcome: 'completed' }, { stage: 'generation', outcome: 'completed' },
    { stage: 'generation', outcome: 'completed' }, { stage: 'generation', outcome: 'failed', code: 'LIVE_VALIDATION_PROVIDER_TIMEOUT' }
  ]), { stage: 'final', code: 'LIVE_VALIDATION_PROVIDER_TIMEOUT' });
  assert.deepEqual(firstCoordinatedFailure('candidate_submission', failure, integrity, undefined, []),
    { ...integrity, code: 'UNSUPPORTED_CLAIM' });
  const coverage = 'LIVE_VALIDATION_GAMING_QUESTION_COVERAGE_INSUFFICIENT';
  assert.deepEqual(firstCoordinatedFailure('candidate_submission', coverage, undefined, undefined, []),
    { stage: 'selection', code: coverage });
  const oracle = 'LIVE_VALIDATION_GAMING_ORACLE_FAILED';
  assert.deepEqual(firstCoordinatedFailure('delivery_verification', oracle, undefined, undefined, []),
    { stage: 'delivery_verification', code: oracle });
});

test('valid tool failures retain safe categories while malformed replies stay invalid', () => {
  const check = (result, http = 200) => checkedGamingResult(http, { id: 1, result }, 1, 'tool',
    (_name, output) => output?.statusCode === 503 || output?.statusCode === 200);
  const error = { statusCode: 503, result: { reason: 'GENERATION_UNAVAILABLE' } };
  const packet = output => ({ isError: true, structuredContent: output, content: [{ type: 'text', text: JSON.stringify(output) }] });
  const invalid = { code: 'LIVE_VALIDATION_GAMING_MCP_INVALID' };
  assert.throws(() => check(packet(error)), { code: 'LIVE_VALIDATION_GAMING_GENERATION_UNAVAILABLE' });
  assert.throws(() => check(packet(error), 403), invalid);
  assert.throws(() => check({ ...packet(error), content: [{ type: 'text', text: '{}' }] }), invalid);
  assert.throws(() => check({ ...packet(error), content: [{ type: 'text', text: 'bad JSON' }] }), invalid);
  assert.throws(() => check({ ...packet(error), isError: false }), invalid);
  assert.throws(() => check(packet({ ...error, result: { reason: 'private assertion' } })),
    { code: 'LIVE_VALIDATION_GAMING_TOOL_ERROR' });
  assert.throws(() => check({ isError: true, content: [{ type: 'text', text: 'private assertion' }] }),
    { code: 'LIVE_VALIDATION_GAMING_TOOL_ERROR' });
});

test('only a reviewed profile, model, effort and bound schema can authorize a final Sol request', async () => {
  const identity = { sourceCommit: head, deploymentId: randomUUID() };
  const metadata = { arcanos_behavioral_profile: 'arcanos-behavior/v1', arcanos_service: 'web' };
  const schema = name => ({ format: { name, type: 'json_schema', strict: true, schema: { type: 'object' } } });
  const prose = (values, strict = true, open = false) => ({ format: {
    type: 'json_schema', name: 'gaming_prose_citations_v1', strict, schema: {
      type: 'object', additionalProperties: false, required: ['blocks'], properties: { blocks: { type: 'array', items: {
        type: 'object', additionalProperties: open, required: ['text', 'sourceIds'], properties: {
          text: { type: 'string' }, sourceIds: { type: 'array', items: { type: 'string', enum: values } }
        }
      } } }
    }
  } });
  const alias = 'source_' + 'a'.repeat(24);
  for (const change of [{ text: schema('gaming_prose_citations_v1') }, { text: prose([]) }, { text: prose(['forged']) },
    { text: prose([alias, alias]) }, { text: prose([alias], false) }, { text: prose([alias], true, true) },
    { text: schema('unreviewed_format') }, { metadata: undefined }, { metadata: { ...metadata, arcanos_service: 'worker' } },
    { instructions: behavior + ' changed' }, { reasoning: { effort: 'medium' } }, { model: 'gpt-6.2-sol' }]) {
    const sent = [];
    const provider = createLiveValidationProvider({ target, identity, gamingCase: ids[0], generationOnly: true,
      apiKey: 'sk-unit-test-fixture-' + 'x'.repeat(40), replacementProfileInstructions: behavior,
      fetchImplementation: async (_url, init) => {
        const { model } = JSON.parse(init.body);
        sent.push(model);
        return Response.json({ model, status: 'completed', usage: { input_tokens: 1, output_tokens: 1, total_tokens: 2 } });
      } });
    const send = body => provider.fetch(LIVE_VALIDATION_RESPONSES_URL, { method: 'POST',
      body: JSON.stringify({ input: 'fixture', max_output_tokens: 100, service_tier: 'default', ...body }) });
    provider.beginWorkflow(ids[0]);
    await send({ model: 'gpt-6-luna', reasoning: { effort: 'none' } });
    await send({ model: 'gpt-6.2-sol', reasoning: { effort: 'low' }, text: schema('trinity_structured_reasoning_compact') });
    await assert.rejects(send({ model: 'gpt-6.1-sol', reasoning: { effort: 'low' }, text: schema('gaming_evidence_claims_v1'),
      instructions: behavior, metadata, ...change }));
    assert.deepEqual(sent, ['gpt-6-luna', 'gpt-6.2-sol']);
    const snapshot = provider.snapshot();
    assert.equal(snapshot.closed, true);
    assert.equal(snapshot.usage.requests, 2);
    assert.equal(snapshot.stages.length, 2);
    assert.deepEqual(snapshot.preflightFailure, { stage: 'final', code: change.model
      ? 'LIVE_VALIDATION_SEMANTIC_MODEL_STAGE_MISMATCH' : 'LIVE_VALIDATION_COORDINATED_STAGE_INVALID' });
    if (change.text) assert.equal(snapshot.finalFormat,
      change.text.format.name === 'gaming_prose_citations_v1' ? 'gaming_prose_citations_v1' : 'unknown');
    assert.ok(!JSON.stringify(snapshot).includes('forged'));
  }
});

function controllerFixture(t, { prNumber = 1631, readCredential, runLocal, observedTests = () => 66 }) {
  const directory = mkdtempSync(path.join(tmpdir(), 'arcanos-coordinated-test-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const candidate = path.join(directory, 'candidate');
  mkdirSync(candidate);
  const claimDirectory = path.join(directory, 'claims');
  const args = ['--pr', String(prNumber), '--target', 'local', '--profile', profile, '--commit-sha', head,
    '--candidate-dir', candidate, '--target-file', path.join(directory, 'target.json')];
  const repo = { full_name: target.repository };
  const run = extra => runUniversalLiveValidation([...args, ...extra, '--evidence-dir', mkdtempSync(path.join(directory, 'report-'))], {
    environment: {}, claimDirectory, github: { get: async route => route.includes('/files?') ? [{ filename: 'src/services/gamingPipeline.ts' }]
      : { state: 'open', head: { sha: head, repo }, base: { repo, ref: 'main', sha: 'b'.repeat(40) }, changed_files: 1 } },
    readGitState: () => ({ clean: true, head }), readOperatorFile: () => JSON.stringify(target),
    createManifest: () => ({ sourceCommit: head, compiledSha256: 'c'.repeat(64), workspaceArtifactSha256: 'd'.repeat(64) }),
    runProcess: async () => ({ status: 'PASS', observation: { revision: head, evidenceMode: 'provider-free', acceptance: 'incomplete',
      runner: { status: 'completed', selectedTests: 66, observedTests: observedTests(), failedTests: 0 } } }),
    readCredential, runLocal
  });
  return { run, claimDirectory };
}

function rehearsalReceipt(job) {
  const single = job.gamingCase === swtor;
  return { scope: 'LOCAL_PROVIDER_FREE_REHEARSAL', status: 'PASS', cleanup: { status: 'PASS' },
    ...(single ? { gamingCase: swtor, caseLimits: slot } : {}), profileHash: job.profileHash, unauthenticatedAdmissionDenied: true,
    syntheticUsage: single
      ? { providerCalls: 3, requests: 4, metadataRequests: 1, reservedSpendMicroUsd: 300_000, observedSpendMicroUsd: 1_000 }
      : { providerCalls: 18, requests: 24, metadataRequests: 6, reservedSpendMicroUsd: 1_800_000, observedSpendMicroUsd: 6_000 },
    cases: (single ? [swtor] : ids).map(caseId => ({ caseId, status: 'PASS' })) };
}

test('the controller withholds unproved plans and consumes a coordinated allocation permanently on interruption', async t => {
  let driver = false, incomplete = true, reads = 0, executions = 0;
  const { run } = controllerFixture(t, {
    observedTests: () => incomplete ? 65 : 66,
    readCredential: () => { reads++; return Buffer.from('synthetic'); },
    runLocal: async job => {
      if (job.rehearse) {
        const receipt = rehearsalReceipt(job);
        if (!driver) receipt.cases.shift();
        return receipt;
      }
      executions++;
      assert.equal(job.paidAuthorized, true);
      throw new Error('simulated interruption before transport');
    }
  });
  assert.equal((await run(offline)).report.planSha256, null);
  incomplete = false;
  assert.equal((await run(offline)).report.planSha256, null);
  assert.equal(reads, 0);
  driver = true;
  const { report } = await run(offline);
  const hash = report.planSha256;
  const job = report.executions.find(entry => entry.profile === profile);
  assert.equal(job.processKind, 'web');
  assert.deepEqual(job.generationStages.map(s => [s.model, s.effort, s.maxOutputTokens, s.behavioralProfile]), [
    ['gpt-6-luna', 'none', 500, undefined], ['gpt-6.2-sol', 'low', 4096, undefined],
    ['gpt-6.1-sol', 'low', 1000, 'arcanos-behavior/v1']
  ]);
  assert.match(hash, /^[0-9a-f]{64}$/u);
  const authorize = authorization(hash, limits);
  assert.equal((await run(authorize)).report.executions[0].status, 'BLOCKED');
  assert.equal((await run(authorize)).report.code, 'LIVE_VALIDATION_RUN_REPLAY_FORBIDDEN');
  const diagnostic = (await run(offline)).report;
  assert.equal(diagnostic.executions[0].status, 'REHEARSED');
  assert.equal(diagnostic.allocationConsumed, true);
  assert.equal(diagnostic.planSha256, null);
  assert.equal((await run(authorize)).report.code, 'LIVE_VALIDATION_RUN_REPLAY_FORBIDDEN');
  assert.equal(executions, 1);
  assert.equal(reads, 1);
});

test('the stable release admits only the six-case rehearsal and retains its own one-shot claim', async t => {
  let executions = 0;
  const { run, claimDirectory } = controllerFixture(t, {
    prNumber: stablePr,
    readCredential: () => Buffer.from('synthetic'),
    runLocal: async job => {
      const receipt = rehearsalReceipt(job);
      if (job.rehearse) return receipt;
      executions++;
      assert.equal(job.paidAuthorized, true);
      assert.deepEqual(receipt.cases.map(entry => entry.caseId), ids);
      const { syntheticUsage, ...proof } = receipt;
      return { ...proof, scope: 'LOCAL_LIVE_OPENAI', code: 'LIVE_VALIDATION_LOCAL_ACCEPTANCE_PASS', actualUsage: syntheticUsage };
    }
  });
  await assert.rejects(run([...singleArgs, ...offline]), { code: 'LIVE_VALIDATION_COORDINATED_INVALID' });
  const { report } = await run(offline);
  assert.deepEqual(report.envelope, limits);
  assert.match(report.planSha256, /^[0-9a-f]{64}$/u);
  const approved = authorization(report.planSha256, limits);
  assert.equal((await run(approved)).report.code, 'LIVE_VALIDATION_EXECUTION_COMPLETE');
  const marker = 'gaming-' + stablePr + '-' + profile;
  assert.equal(readFileSync(path.join(claimDirectory, marker + '.claim'), 'utf8'), report.planSha256);
  assert.ok(existsSync(path.join(claimDirectory, marker + '.usage')));
  assert.equal((await run(approved)).report.code, 'LIVE_VALIDATION_RUN_REPLAY_FORBIDDEN');
  const diagnostic = (await run(offline)).report;
  assert.equal(diagnostic.allocationConsumed, true);
  assert.equal(diagnostic.planSha256, null);
  assert.equal(executions, 1);
});

test('a failed or out-of-scope Ventures rehearsal cannot read a credential or consume the allowance', async t => {
  let reads = 0, dispatches = 0;
  let alter;
  const { run, claimDirectory } = controllerFixture(t, {
    readCredential: () => { reads++; return Buffer.from('synthetic'); },
    runLocal: async job => {
      if (!job.rehearse) { dispatches++; throw new Error('Unexpected dispatch'); }
      const receipt = rehearsalReceipt(job);
      alter?.(receipt);
      return receipt;
    }
  });
  const { report } = await run([...singleArgs, ...offline]);
  assert.match(report.planSha256, /^[0-9a-f]{64}$/u);
  for (const invalidate of [
    receipt => { receipt.cases[0].caseId = ids[1]; },
    receipt => { receipt.gamingCase = ids[1]; },
    receipt => { receipt.caseLimits = limits; },
    receipt => { receipt.syntheticUsage.metadataRequests = 2; },
    receipt => { receipt.profileHash = validationHash(suite); },
    receipt => { receipt.cleanup.status = 'FAILED'; },
    receipt => { receipt.unauthenticatedAdmissionDenied = false; },
    receipt => { receipt.syntheticUsage.requests++; },
    receipt => { receipt.syntheticUsage.providerCalls--; },
    receipt => { receipt.syntheticUsage.reservedSpendMicroUsd = slot.maxSpendMicroUsd + 1; }
  ]) {
    alter = invalidate;
    const failed = (await run([...singleArgs, ...authorization(report.planSha256, slot)])).report;
    assert.equal(failed.code, 'LIVE_VALIDATION_COORDINATED_REHEARSAL_FAILED', String(invalidate));
    assert.equal(failed.planSha256, null);
  }
  assert.equal(reads, 0);
  assert.equal(dispatches, 0);
  assert.deepEqual(existsSync(claimDirectory) ? readdirSync(claimDirectory) : [], []);
});

for (const first of ['single', 'six']) test('Ventures and the six-case plan have independent one-shot claims, ' + first + ' first', async t => {
  const dispatches = [];
  let reads = 0;
  const { run, claimDirectory } = controllerFixture(t, {
    readCredential: () => { reads++; return Buffer.from('synthetic'); },
    runLocal: async job => {
      const receipt = rehearsalReceipt(job);
      if (job.rehearse) return receipt;
      dispatches.push([job.gamingCase, job.profileHash, job.paidAuthorized]);
      const { syntheticUsage, ...proof } = receipt;
      return { ...proof, scope: 'LOCAL_LIVE_OPENAI', code: 'LIVE_VALIDATION_LOCAL_ACCEPTANCE_PASS', actualUsage: syntheticUsage };
    }
  });
  const plans = [
    { args: singleArgs, gamingCase: swtor, caps: slot, selected: singleSuite },
    { args: [], gamingCase: undefined, caps: limits, selected: suite }
  ];
  if (first === 'six') plans.reverse();
  for (const plan of plans) {
    const { report } = await run([...plan.args, ...offline]);
    const job = report.executions.find(entry => entry.profile === profile);
    assert.equal(job.status, 'REHEARSED');
    assert.deepEqual(report.envelope, plan.caps);
    assert.deepEqual(job.limits, plan.caps);
    assert.deepEqual(job.caseIds, plan.selected.profiles.map(item => item.id));
    assert.equal(job.gamingCase, plan.gamingCase);
    assert.equal(job.profileHash, validationHash(plan.selected));
    assert.equal(job.targetHash, validationHash(target));
    assert.equal(job.metadataPerWorkflow, 1);
    assert.equal(job.retries, 0);
    assert.equal(job.concurrency, 1);
    assert.equal(job.generationStages.length, 3);
    assert.match(report.planSha256, /^[0-9a-f]{64}$/u);
    plan.hash = report.planSha256;
  }
  assert.notEqual(plans[0].hash, plans[1].hash);
  for (const [index, plan] of plans.entries()) {
    const wrong = await run([...plan.args, ...authorization(plans[1 - index].hash, plan.caps)]);
    assert.equal(wrong.report.code, 'LIVE_VALIDATION_AGGREGATE_AUTHORIZATION_REQUIRED');
  }
  assert.equal(reads, 0);
  assert.deepEqual(dispatches, []);
  const ledger = () => new Map(readdirSync(claimDirectory).map(file => [file, readFileSync(path.join(claimDirectory, file), 'utf8')]));
  let previous = new Map();
  for (const [index, plan] of plans.entries()) {
    const approved = [...plan.args, ...authorization(plan.hash, plan.caps)];
    const { report } = await run(approved);
    assert.equal(report.code, 'LIVE_VALIDATION_EXECUTION_COMPLETE');
    if (plan.gamingCase === swtor) assert.equal(report.mergeRecommendation, 'ACCEPTANCE_INCOMPLETE');
    const aggregate = report.executions.find(entry => entry.profile === profile).receipt.aggregate;
    assert.equal(aggregate.committedMicroUsd, plan.caps.maxSpendMicroUsd);
    assert.equal(aggregate.remainingMicroUsd, 0);
    assert.equal(aggregate.observedMicroUsd, plan.caps.maxWorkflows * 1_000);
    assert.equal(aggregate.reservedMicroUsd, plan.caps.maxWorkflows * 300_000);
    assert.deepEqual(aggregate.unknown, []);
    const current = ledger();
    for (const [file, contents] of previous) assert.equal(current.get(file), contents);
    assert.ok(current.has(plan.hash + '.claim'));
    assert.equal([...current.keys()].filter(file => file.endsWith('.usage')).length, index + 1);
    assert.equal((await run(approved)).report.code, 'LIVE_VALIDATION_RUN_REPLAY_FORBIDDEN');
    const diagnostic = (await run([...plan.args, ...offline])).report;
    assert.equal(diagnostic.allocationConsumed, true);
    assert.equal(diagnostic.planSha256, null);
    assert.deepEqual(ledger(), current);
    previous = current;
  }
  assert.equal(reads, 2);
  assert.deepEqual(dispatches, plans.map(plan => [plan.gamingCase, validationHash(plan.selected), true]));
});

for (const [mode, title] of [
  ['--success', 'compiled signed MCP rehearsal exercises all six workflows and stops its credential-free child'],
  [swtor, 'compiled signed MCP rehearsal runs only the reviewed Ventures workflow in one slot'],
  ['--cancelled', 'cancelled rehearsal grants no authentication, case or usage credit']
]) test(title,
  { skip: !existsSync(path.join(root, 'dist/routes/chatgptGamingMcp.js')), timeout: 90_000 }, async t => {
    const directory = mkdtempSync(path.join(tmpdir(), 'arcanos-coordinated-child-'));
    const child = fork(import.meta.filename, ['--fixture-child', mode], { cwd: directory,
      env: localValidationChildEnvironment(process.env, directory), windowsHide: true, execArgv: [],
      stdio: ['ignore', 'ignore', 'ignore', 'ipc'] });
    t.after(() => { if (child.exitCode === null) child.kill(); rmSync(directory, { recursive: true, force: true }); });
    const closed = once(child, 'close');
    const [receipt] = await Promise.race([once(child, 'message'), closed.then(() => { throw new Error('No child receipt'); })]);
    const [exitCode] = await closed;
    assert.equal(exitCode, 0);
    const socket = createConnection({ host: '127.0.0.1', port: Number(new URL(receipt.origin).port) });
    try { await assert.rejects(once(socket, 'connect'), { code: 'ECONNREFUSED' }); }
    finally { socket.destroy(); }
    if (mode === '--cancelled') {
      assert.equal(receipt.status, 'FAILED');
      assert.deepEqual(receipt.firstFailure, { stage: 'signed_admission', code: 'LIVE_VALIDATION_LOCAL_CANCELLED' });
      assert.equal(receipt.unauthenticatedAdmissionDenied, false);
      assert.deepEqual(receipt.cases, []);
      assert.equal(receipt.syntheticUsage.requests, 0);
      return;
    }
    assert.equal(receipt.status, 'PASS', receipt.code);
    assert.equal(receipt.unauthenticatedAdmissionDenied, true);
    assert.equal(receipt.listenerClosed, true);
    assert.equal(receipt.actualUsage, undefined);
    assert.equal(receipt.cases[0].finalFormat, 'gaming_prose_citations_v1');
    assert.equal(receipt.cases[0].pipeline.final, 'completed');
    assert.equal(receipt.cases[0].pipeline.generation, 'completed');
    assert.equal(receipt.cases[0].preflightFailure, undefined);
    const single = mode === swtor;
    if (single) {
      assert.equal(receipt.gamingCase, swtor);
      assert.deepEqual(receipt.caseLimits, slot);
    } else assert.equal(receipt.cases[1].clarification, true);
    assert.equal(receipt.profileHash, validationHash(single ? singleSuite : suite));
    assert.deepEqual(receipt.cases.map(item => item.caseId), single ? [swtor] : ids);
    for (const item of receipt.cases) {
      assert.equal(item.status, 'PASS');
      assert.equal(item.usage.generationCalls, 3);
      assert.deepEqual(item.providerStages.filter(s => s.stage === 'generation').map(s => s.actualModel),
        ['gpt-6-luna', 'gpt-6.2-sol', 'gpt-6.1-sol']);
      assert.equal(item.usage.auditCalls, 0);
      assert.ok(item.usage.metadataRequests <= 1 && item.usage.reservedSpendMicroUsd <= slot.maxSpendMicroUsd);
      assert.ok(item.elapsedMs <= slot.durationMs);
      for (const field of ['deliveryHash', 'evidenceHash', 'outputHash', 'citationHash', 'selectedEvidenceHash',
        'evidenceContextFingerprint']) assert.match(item[field], /^[a-f0-9]{64}$/u, field);
      assert.equal(item.pipelineDetails.final.status, 'completed');
      assert.equal(item.firstFailure, undefined);
    }
    const caps = single ? slot : limits;
    assert.equal(receipt.syntheticUsage.providerCalls, 3 * caps.maxWorkflows);
    assert.ok(receipt.syntheticUsage.metadataRequests <= caps.maxWorkflows);
    assert.ok(receipt.syntheticUsage.requests <= caps.maxRequests);
    assert.ok(receipt.syntheticUsage.reservedSpendMicroUsd <= caps.maxSpendMicroUsd);
    assert.ok(!JSON.stringify(receipt).includes('Source accessed'));
  });
