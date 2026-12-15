import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import { createServer } from 'node:http';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import contract from '../packages/protocol/schemas/v1/tools/arcanos-gaming/contract.schema.json' with { type: 'json' };
import { canonicalLiveValidationJson, validationHash } from './live-validation-bootstrap.mjs';
import { LIVE_VALIDATION_SEMANTIC_LIMITS as limits, LIVE_VALIDATION_SEMANTIC_PROFILE as profile } from './live-validation-budget.mjs';
import { LIVE_VALIDATION_PROJECT_ID } from './live-validation-target.mjs';
import { readLiveValidationProfiles } from './live-validation-profiles.mjs';
import { createLiveValidationProvider } from './live-validation-provider.mjs';
import { LIVE_VALIDATION_RESPONSES_URL } from './live-validation-egress.mjs';
import { createValidationRuntimeApplication } from './start-live-validation-runtime.mjs';
import { runLocalLiveValidation } from './live-validation-local.mjs';
import { runUniversalLiveValidation } from './validate-live.mjs';
import { verifyLivePreviewEvidence } from './live-pr-preview-verifier.mjs';

const suite = readLiveValidationProfiles(path.resolve(import.meta.dirname, '..'), profile);
const head = 'a'.repeat(40);
const repo = { full_name: 'pbjustin/Arcanos' };
const manifest = { version: 1, role: 'runtime', repository: repo.full_name, sourceCommit: head, treeSha: 'b'.repeat(40),
  compiledSha256: 'c'.repeat(64), workspaceArtifactSha256: 'd'.repeat(64) };
const models = ['gpt-6-luna', 'gpt-6.1-sol', 'ft:gaming:fixture'];
const target = { profile, limits, version: 'arcanos-live-validation-target/v2', repository: repo.full_name,
  projectId: LIVE_VALIDATION_PROJECT_ID, environmentId: '11111111-1111-4111-8111-111111111111',
  runtimeServiceId: '22222222-2222-4222-8222-222222222222', environmentName: 'live-validation',
  publicOrigin: 'https://fixture-validation.up.railway.app', writes: false,
  models: models.map(id => ({ id, inputMicroUsdPerToken: 1, outputMicroUsdPerToken: 3 })) };

// Use the real authenticated controller, loopback runtime, reservation ledger,
// private writer and delivery verifier. The transport never leaves this test.
function loopback(config, state) {
  let observation;
  const application = createValidationRuntimeApplication({
    target: config.target, identity: config.identity, profiles: suite, buildManifest: config.manifest, gamingCase: config.gamingCase,
    apiKey: config.credential, testToken: config.token, resolveResponseModelIdentity: () => body => body.model,
    createProvider: options => createLiveValidationProvider({ ...options, fetchImplementation: async (_, init) => {
      state.transports++;
      const { model } = JSON.parse(init.body);
      state.models.push(model);
      return Response.json({ status: 'completed', model,
        usage: { input_tokens: 2, output_tokens: 1, total_tokens: 3 } });
    } }),
    createAdapter: ({ provider, currentUrls }) => ({
      validateInput: input => ({ ok: true, input }),
      getLastObservation: () => observation,
      async execute({ query, candidateUrls }, observer, grounding, caseId) {
        const i = config.gamingCase ? suite.profiles.findIndex(entry => entry.id === config.gamingCase) : state.cases.length;
        assert.equal(caseId, suite.profiles[i].id);
        assert.deepEqual(query, suite.profiles[i].input.query);
        assert.deepEqual(candidateUrls, suite.profiles[i].input.candidateUrls);
        assert.deepEqual(currentUrls(), candidateUrls);
        state.budgets.push(provider.snapshot().limits);
        const conversation = i === 3;
        assert.equal(grounding, conversation ? 'model_knowledge' : undefined);
        const count = conversation ? 0 : 1;
        if (count) {
          observer.onSourceAcquisition('passed');
          observer.onSourceValidation('passed');
        }
        for (const model of conversation ? models.slice(-1) : models) {
          await provider.fetch(LIVE_VALIDATION_RESPONSES_URL, { method: 'POST',
            body: JSON.stringify({ model, input: 'fixture', max_output_tokens: 1024 }) });
        }
        const presentation = { policyVersion: 'gaming-clear-presentation/v1', boundToFinalAnswer: true };
        const response = 'Operator-only synthetic answer' + (count ? ' [1]' : '');
        const text = 'Private synthetic passage.';
        const sources = candidateUrls.slice(0, 1).map(url => ({ index: 1, url }));
        state.cases.push({ caseId, query, mcpResponse: response, displayedResponse: response, mcpSources: sources, displayedSources: sources });
        const contentHash = validationHash(text);
        const recordId = 'chunk';
        const checks = i === 0 ? [{ check: 2, status: 'PASS', passage: text, recordId },
          { check: 3, status: 'PASS', recordId, command: 'finish', replays: { control: true, original: true,
            forOtherMission: false, leadingOtherMission: false, trailingOtherMission: false, negative: false } }]
          : i === 1 ? [{ check: 4, status: 'PASS', recordId, command: 'restricted',
            replays: { control: true, original: true, omitted: false, reversed: false } }] : [];
        const privateSemantic = { ...query, version: 1, caseId, accepted: true, checks,
          outcome: { status: 200, state: 'answer_ready', nextAction: 'answer', accepted: true,
            coverageSatisfied: !!count, evidenceSelected: !!count, answerCovered: !!count, clearDecision: count ? 'accept' : undefined,
            functionSupported: i === 2 },
          acquisition: candidateUrls.map((url, n) => ({ candidateId: 'id' + n, url, contentHash,
            acquiredTextHash: validationHash(url), reasonCodes: ['VALIDATED_RELEVANT_CONTENT'] })),
          records: sources.map(({ url }) => ({ recordId, sourceId: 'id0', contentHash, revisionId: contentHash,
            publicUrl: url, citation: 1, text, textHash: createHash('sha256').update(text).digest('hex'),
            identity: 'verified', compatibility: 'verified' })),
          answerUrls: sources.map(({ url }) => url) };
        state.mutate?.(privateSemantic, i);
        observation = { schemaVersion: 2, contractVersion: 'gaming-hybrid-v2', outcome: 'accepted', semanticGap: 'NONE',
          coverage: { satisfied: !!count, assessmentStatus: count ? 'assessed' : 'not_assessed', missingCount: 0 },
          selectedCandidateCount: count, selectedEvidenceCount: count, presentation, candidates: [],
          stages: Object.fromEntries(['generation', 'intake', 'reasoning', 'final', 'acquisition', 'selection', 'response']
            .map(stage => [stage, count || stage === 'generation' || stage === 'response'
              ? { status: 'passed', elapsedMs: 1 } : { status: 'not_run', elapsedMs: null }])) };
        return { accepted: true, presentation, privateSemantic, answerGrounding: grounding,
          result: { ok: true, data: { response, sources: sources.map(({ url }) => ({ url, snippet: text })),
            grounding: { groundingStatus: count ? 'grounded' : 'unavailable', groundedInSuppliedEvidence: false,
              requestedSourceCount: 0, fetchedSourceCount: 0, fetchedSuppliedSourceCount: 0, suppliedEvidenceSourceCount: 0,
              usableSourceCount: count, citableSourceCount: count, selectedChunkCount: count } } },
          privateAnswer: { version: 2, response, sources, policyVersion: presentation.policyVersion,
            subjectHash: validationHash(response), contextFingerprint: validationHash(query) } };
      }
    })
  });
  const server = createServer(application.handler);
  return {
    async start() {
      await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
      return { origin: 'http://127.0.0.1:' + server.address().port };
    },
    async close() {
      application.close();
      await new Promise(resolve => { server.close(resolve); server.closeAllConnections(); });
    }
  };
}

function fixture(t, mutate, { hosted = true, probeIsolation = false } = {}) {
  const dir = mkdtempSync(path.join(tmpdir(), 'semantic-offline-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const candidate = mkdtempSync(path.join(dir, 'candidate-'));
  const keys = generateKeyPairSync('ed25519');
  const files = { target: JSON.stringify(target), key: keys.publicKey.export({ type: 'spki', format: 'pem' }) };
  const state = { transports: 0, credentials: 0, cases: [], models: [], budgets: [], denied: [], controller: head, mutate };
  // The child must enforce scope independently of the controller loop.
  async function probe(url, init) {
    const endpoint = new URL(url);
    assert.equal(endpoint.hostname, '127.0.0.1');
    if (endpoint.pathname !== '/acceptance') return fetch(url, init);
    const original = JSON.parse(init.body);
    const other = suite.profiles[original.caseId === suite.profiles[0].id ? 1 : 0];
    const deny = async body => {
      const response = await fetch(url, { ...init, body: JSON.stringify(body) });
      assert.equal(response.status, 403);
      assert.equal((await response.json()).error.code, 'LIVE_VALIDATION_PROFILE_OR_REPLAY_DENIED');
      state.denied.push(body.caseId);
    };
    const foreign = { ...original, caseId: other.id, input: other.input };
    await deny(foreign);
    await deny({ ...original, input: other.input });
    const result = await fetch(url, init);
    await deny(foreign);
    await deny(original);
    return result;
  }
  const dependencies = {
    platform: 'linux', environment: { PATH: process.env.PATH },
    github: { get: async route => route.includes('files?') ? [{ filename: 'src/services/gamingHybridKnowledge.ts' }]
      : { state: 'open', changed_files: 1, head: { sha: head, repo }, base: { sha: 'b'.repeat(40), ref: 'main', repo } } },
    readGitState: root => ({ head: root === candidate ? head : state.controller, clean: true }),
    readOperatorFile: file => files[path.basename(file)],
    createManifest: () => manifest, claimDirectory: path.join(dir, 'claims'),
    readCredential: () => { state.credentials++; return Buffer.from('sk-offline-fixture-' + 'z'.repeat(36)); },
    runProcess: async (_exe, _args, options) => ({ status: 'PASS', ...(options.captureJson ? { observation: {
      revision: head, evidenceMode: 'provider-free', acceptance: 'incomplete', runner: {
        status: 'completed', selectedTests: 1, observedTests: 1, failedTests: 0 } } } : {}) }),
    runLocal: args => runLocalLiveValidation(args, { createBuildManifest: () => manifest,
      ...(probeIsolation ? { fetchImplementation: probe } : {}),
      startChild: config => loopback(config, state) })
  };
  const run = (extra, name = profile) => runUniversalLiveValidation(['--target', 'local', '--pr', '1627', '--commit-sha', head,
    '--candidate-dir', candidate, '--profile', name, '--target-file', path.join(dir, 'target'),
    ...(hosted ? ['--gaming-host-key', path.join(dir, 'key')] : []),
    '--evidence-dir', mkdtempSync(path.join(dir, 'results-')), ...extra], dependencies);
  const authorize = (digest, extra = []) => run([...extra, '--authorize-plan', digest,
    '--max-spend-micro-usd', '2000000', '--max-provider-requests', '14', '--local-key-stdin']);
  const dispatch = async (extra = []) => {
    const before = state.credentials;
    const { report } = await run([...extra, '--plan-only']);
    assert.deepEqual(report.envelope, limits);
    assert.equal(state.credentials, before);
    return authorize(report.planSha256, extra);
  };
  return { dir, keys, files, state, run, authorize, dispatch };
}

const selectCase = index => ['--gaming-case', suite.profiles[index].id];
const caseMarker = (dir, entry) => path.join(dir, 'claims', 'gaming-1627-' + entry.id + '.claim');

test('independent B, C, D, A runs bind their own input, transport and checks under one family ceiling', async t => {
  const { dir, state, dispatch } = fixture(t, undefined, { hosted: false, probeIsolation: true });
  const digests = new Set();
  let totalCap = 0;
  let observed = 0;
  let reserved = 0;
  let totalRequests = 0;
  for (const i of [1, 2, 3, 0]) {
    const entry = suite.profiles[i];
    const start = state.transports;
    const { report } = await dispatch(selectCase(i));
    const job = report.executions[0];
    assert.equal(job.status, 'PASS', job.code);
    assert.equal(report.mergeRecommendation, 'ACCEPTANCE_INCOMPLETE');
    assert.equal(job.gamingCase, entry.id);
    assert.equal(job.hostKeyDigest, null);
    assert.equal(job.profileHash, validationHash({ ...suite, profiles: [entry] }));
    assert.equal(job.caseLimits.maxSpendMicroUsd, i === 3 ? 200_000 : 600_000);
    assert.equal(job.caseLimits.maxRequests, i === 3 ? 2 : 4);
    assert.equal(job.caseLimits.maxWorkflows, 1);
    assert.deepEqual(job.receipt.caseLimits, job.caseLimits);
    const budget = state.budgets.at(-1);
    assert.equal(budget.maxSpendMicroUsd, job.caseLimits.maxSpendMicroUsd);
    assert.equal(budget.maxRequests, job.caseLimits.maxRequests);
    assert.equal(budget.maxWorkflows, 1);
    assert.equal(budget.maxRetries, 0);
    assert.equal(budget.maxConcurrency, 1);
    assert.deepEqual(state.models.slice(start), i === 3 ? models.slice(-1) : models);
    assert.deepEqual(job.receipt.cases.map(row => row.caseId), [entry.id]);
    assert.deepEqual(state.cases.at(-1).query, entry.input.query);
    const usage = job.receipt.actualUsage;
    assert.equal(usage.workflows, 1);
    assert.equal(usage.generationCalls, i === 3 ? 1 : 3);
    assert.equal(usage.auditCalls, 0);
    assert.ok(usage.reservedSpendMicroUsd > 0 && usage.reservedSpendMicroUsd <= job.caseLimits.maxSpendMicroUsd);
    const passed = [[1, 2, 3], [4, 5], [6], [7]][i];
    assert.deepEqual(job.receipt.checks.map(check => [check.check, check.status]),
      Array.from({ length: 8 }, (_, n) => [n + 1, n === 7 ? 'BLOCKED' : passed.includes(n + 1) ? 'PASS' : 'NOT_RUN']));
    assert.equal(job.receipt.cleanup.stopped, true);
    assert.equal(existsSync(caseMarker(dir, entry)), true);
    assert.equal(existsSync(path.join(dir, 'claims', report.planSha256 + '.gaming-result')), false);
    digests.add(report.planSha256);
    totalCap += job.caseLimits.maxSpendMicroUsd;
    observed += usage.observedSpendMicroUsd;
    reserved += usage.reservedSpendMicroUsd;
    assert.deepEqual(job.receipt.aggregate, { claimed: suite.profiles.filter(e => existsSync(caseMarker(dir, e))).map(e => e.id),
      remainingMicroUsd: 2_000_000 - totalCap, committedMicroUsd: totalCap,
      observedMicroUsd: observed, reservedMicroUsd: reserved, unknown: [] });
    totalRequests += job.caseLimits.maxRequests;
  }
  assert.equal(digests.size, 4);
  assert.deepEqual([totalCap, totalRequests], [2_000_000, 14]);
  assert.deepEqual([state.credentials, state.transports, state.cases.length, state.denied.length], [4, 10, 4, 16]);
});

test('a case plan cannot switch its case, profile, host binding or target before authorization', async t => {
  const f = fixture(t, undefined, { hosted: false });
  const invalid = { code: 'LIVE_VALIDATION_GAMING_CASE_INVALID' };
  await assert.rejects(() => f.run(['--plan-only', '--gaming-case', 'gaming-guide-positive']), invalid);
  await assert.rejects(() => f.run(['--plan-only', ...selectCase(0)], 'gaming-gta-iv'), invalid);
  await assert.rejects(() => f.run(['--plan-only', ...selectCase(0), '--gaming-host-key', path.join(f.dir, 'key')]), invalid);
  const { report } = await f.run(['--plan-only', ...selectCase(0)]);
  for (const args of [selectCase(1), []]) {
    const denied = await f.authorize(report.planSha256, args);
    assert.equal(denied.report.code, 'LIVE_VALIDATION_AGGREGATE_AUTHORIZATION_REQUIRED');
  }
  const changed = structuredClone(target);
  changed.models[0].outputMicroUsdPerToken++;
  f.files.target = JSON.stringify(changed);
  const denied = await f.authorize(report.planSha256, selectCase(0));
  assert.equal(denied.report.code, 'LIVE_VALIDATION_AGGREGATE_AUTHORIZATION_REQUIRED');
  assert.deepEqual([f.state.credentials, f.state.transports], [0, 0]);
  assert.equal(existsSync(caseMarker(f.dir, suite.profiles[0])), false);
});

test('a consumed case blocks replay under a different digest and prevents overlapping full runs', async t => {
  const f = fixture(t, undefined, { hosted: false });
  const args = selectCase(1);
  const { report } = await f.dispatch(args);
  assert.equal(report.executions[0].status, 'PASS');
  const replay = 'LIVE_VALIDATION_RUN_REPLAY_FORBIDDEN';
  assert.equal((await f.authorize(report.planSha256, args)).report.code, replay);
  f.state.controller = 'c'.repeat(40);
  const changed = await f.dispatch(args);
  assert.notEqual(changed.report.planSha256, report.planSha256);
  assert.equal(changed.report.code, replay);
  const alternate = structuredClone(target);
  alternate.models[0].inputMicroUsdPerToken++;
  f.files.target = JSON.stringify(alternate);
  const repriced = await f.dispatch(args);
  assert.notEqual(repriced.report.planSha256, changed.report.planSha256);
  assert.equal(repriced.report.code, replay);
  assert.equal((await f.dispatch()).report.code, replay);
  assert.equal((await f.dispatch(['--gaming-host-key', path.join(f.dir, 'key')])).report.code, replay);
  assert.equal(f.state.transports, 3);
  assert.deepEqual(suite.profiles.map(entry => existsSync(caseMarker(f.dir, entry))), [false, true, false, false]);
});

test('a failed scoped replay still consumes the case and cannot run another workflow', async t => {
  const f = fixture(t, trace => { trace.checks[0].replays.reversed = true; }, { hosted: false });
  const { report } = await f.dispatch(selectCase(1));
  assert.equal(report.executions[0].code, 'LIVE_VALIDATION_SEMANTIC_EVIDENCE_INVALID');
  assert.equal(existsSync(caseMarker(f.dir, suite.profiles[1])), true);
  f.state.controller = 'f'.repeat(40);
  assert.equal((await f.dispatch(selectCase(1))).report.code, 'LIVE_VALIDATION_RUN_REPLAY_FORBIDDEN');
  assert.equal(f.state.transports, 3);
  assert.equal(f.state.cases.length, 1);
});

test('local checks use one claim without an observer and cannot attest hosted delivery', async t => {
  const { dir, run, state, dispatch, files } = fixture(t, undefined, { hosted: false });
  const { report, jsonFile } = await dispatch();
  const job = report.executions[0];
  assert.equal(job.status, 'PASS', job.code);
  assert.equal(job.hostKeyDigest, null);
  assert.equal(job.semanticChecks.length, 7);
  assert.deepEqual(job.receipt.checks.map(item => item.status), [...Array(7).fill('PASS'), 'BLOCKED']);
  assert.equal(report.mergeRecommendation, 'ACCEPTANCE_INCOMPLETE');
  assert.equal(job.receipt.actualUsage.workflows, 4);
  assert.ok(job.receipt.actualUsage.reservedSpendMicroUsd <= 2_000_000);
  const marker = path.join(dir, 'claims', report.planSha256);
  assert.equal(existsSync(marker + '.claim'), true);
  assert.equal(existsSync(marker + '.gaming-result'), false);
  files.run = readFileSync(jsonFile, 'utf8');
  const reconcile = ['--verify-gaming-delivery', path.join(dir, 'proof'), '--gaming-run-report', path.join(dir, 'run')];
  await assert.rejects(() => run(reconcile), { code: 'LIVE_VALIDATION_GAMING_DELIVERY_INVALID' });
  await assert.rejects(() => run([...reconcile, '--gaming-host-key', path.join(dir, 'key')]),
    { code: 'LIVE_VALIDATION_GAMING_RUN_UNVERIFIED' });
  const retry = await run(['--authorize-plan', report.planSha256, '--max-spend-micro-usd', '2000000',
    '--max-provider-requests', '14', '--local-key-stdin']);
  assert.equal(retry.report.code, 'LIVE_VALIDATION_RUN_REPLAY_FORBIDDEN');
  assert.ok(suite.profiles.every(entry => existsSync(caseMarker(dir, entry))));
  assert.equal((await dispatch(selectCase(0))).report.code, 'LIVE_VALIDATION_RUN_REPLAY_FORBIDDEN');
  assert.equal(state.transports, 10);
});

test('a stopped local case retains safe diagnostics without any hosted credit or further dispatch', async t => {
  const f = fixture(t, trace => {
    trace.accepted = false;
    trace.checks[0].status = 'BLOCKED';
  }, { hosted: false });
  const { report } = await f.dispatch();
  const { receipt } = report.executions[0];
  assert.equal(receipt.status, 'FAILED');
  assert.equal(receipt.checks[1].status, 'BLOCKED');
  assert.equal(receipt.checks[7].status, 'BLOCKED');
  assert.equal(receipt.cases[0].observation.selectedEvidenceCount, 1);
  assert.equal(receipt.cases[0].verification.status, 'FAIL');
  assert.doesNotMatch(JSON.stringify(report), /Operator-only|Private synthetic passage|sk-offline/u);
  assert.equal(f.state.transports, 3);
});

test('local-only authorization cannot use an observer-bound plan or a different spending cap', async t => {
  const { dir, run, state } = fixture(t, undefined, { hosted: false });
  const { report } = await run(['--plan-only', '--gaming-host-key', path.join(dir, 'key')]);
  const authorize = cap => run(['--authorize-plan', report.planSha256, '--max-spend-micro-usd', cap,
    '--max-provider-requests', '14', '--local-key-stdin']);
  await assert.rejects(() => authorize('2000001'), { code: 'LIVE_VALIDATION_AGGREGATE_AUTHORIZATION_REQUIRED' });
  assert.equal((await authorize('2000000')).report.code, 'LIVE_VALIDATION_AGGREGATE_AUTHORIZATION_REQUIRED');
  assert.deepEqual([state.credentials, state.transports], [0, 0]);
});

test('a single synthetic run covers seven checks, then only signed delivery evidence completes check eight', async t => {
  const { dir, keys, files, state, run, dispatch } = fixture(t);
  const { report, jsonFile } = await dispatch();
  const job = report.executions[0];
  const receipt = job.receipt;
  assert.equal(job.status, 'PASS', job.code);
  assert.equal(report.mergeRecommendation, 'ACCEPTANCE_INCOMPLETE');
  assert.deepEqual(receipt.checks.map(item => item.status), [...Array(7).fill('PASS'), 'BLOCKED']);
  assert.equal(receipt.actualUsage.workflows, 4);
  assert.equal(receipt.actualUsage.generationCalls, 10);
  assert.ok(receipt.actualUsage.reservedSpendMicroUsd <= 2_000_000);
  assert.equal(receipt.cleanup.stopped, true);
  const evidence = receipt.cases[0].evidence;
  assert.equal(verifyLivePreviewEvidence(evidence, evidence.identity).status, 'FAIL', 'supplied-only verifier must stay strict');
  files.run = readFileSync(jsonFile, 'utf8');
  assert.doesNotMatch(files.run, /Operator-only|Private synthetic passage|sk-offline|How do I complete/u);
  for (const item of receipt.cases) {
    const bytes = readFileSync(path.join(path.dirname(jsonFile), 'local-' + profile, 'private-' + item.caseId, 'semantic-evidence.json'));
    assert.equal(createHash('sha256').update(bytes).digest('hex'), item.privateEvidence.sha256);
    assert.match(JSON.parse(bytes).answer.response, /Operator-only/u);
  }
  const capture = { version: 1, surface: 'chatgpt-hosted', path: '/chatgpt/gaming/mcp', authenticated: true, existingConnection: true,
    commitSha: head, planSha256: report.planSha256, reportSha256: validationHash(JSON.parse(files.run)),
    runId: receipt.actualUsage.runId, deploymentId: receipt.runtimeIdentity.deploymentId,
    tools: Object.keys(contract.tools), extraProviderRequests: 0, extraSpendMicroUsd: 0, negativeReplaysDelivered: false, cases: state.cases };
  files.proof = JSON.stringify({ capture, signature: sign(null, Buffer.from(canonicalLiveValidationJson(capture)), keys.privateKey).toString('base64') });
  const verify = () => run(['--verify-gaming-delivery', path.join(dir, 'proof'), '--gaming-run-report', path.join(dir, 'run')]);
  const final = await verify();
  assert.equal(final.report.code, 'LIVE_VALIDATION_DELIVERY_VERIFIED');
  assert.equal(final.report.executions[0].receipt.checks[7].status, 'PASS');
  assert.doesNotMatch(readFileSync(final.jsonFile, 'utf8'), /Operator-only|Private synthetic passage|sk-offline/u);
  files.proof = files.proof.replace('Operator-only', 'altered');
  await assert.rejects(verify, { code: 'LIVE_VALIDATION_GAMING_DELIVERY_INVALID' });
  files.run = files.run.replace('LOCAL_LIVE_OPENAI', 'LOCAL_PROVIDER_FREE_REHEARSAL');
  await assert.rejects(verify, { code: 'LIVE_VALIDATION_GAMING_RUN_UNVERIFIED' });
  assert.deepEqual([state.transports, state.credentials], [10, 1]);
});

test('a false replay verdict stops before the next workflow and is never counted as a pass', async t => {
  const f = fixture(t, (trace, index) => { if (index === 0) trace.checks[1].replays.negative = true; });
  const { report } = await f.dispatch();
  assert.equal(report.executions[0].code, 'LIVE_VALIDATION_SEMANTIC_EVIDENCE_INVALID');
  assert.equal(f.state.transports, 3);
  assert.equal(report.mergeRecommendation, 'ACCEPTANCE_INCOMPLETE');
});

test('semantic plans cannot stack jobs, inflate authorization, or substitute an unbound target', async t => {
  const f = fixture(t);
  await assert.rejects(() => f.run(['--plan-only'], profile + ',gaming-guide'), { code: 'LIVE_VALIDATION_SELECTION_INVALID' });
  for (const [usd, requests] of [['2000001', '14'], ['2000000', '15']]) {
    await assert.rejects(() => f.run(['--authorize-plan', 'a'.repeat(64), '--max-spend-micro-usd', usd,
      '--max-provider-requests', requests, '--local-key-stdin']), { code: 'LIVE_VALIDATION_AGGREGATE_AUTHORIZATION_REQUIRED' });
  }
  const { report } = await f.run(['--plan-only']);
  const changed = structuredClone(target);
  changed.models[0].outputMicroUsdPerToken++;
  f.files.target = JSON.stringify(changed);
  const denied = await f.run(['--authorize-plan', report.planSha256, '--max-spend-micro-usd', '2000000',
    '--max-provider-requests', '14', '--local-key-stdin']);
  assert.equal(denied.report.code, 'LIVE_VALIDATION_AGGREGATE_AUTHORIZATION_REQUIRED');
  assert.equal(f.state.credentials, 0);
  assert.equal(f.state.transports, 0);
});
