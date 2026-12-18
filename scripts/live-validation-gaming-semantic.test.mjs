import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import { createServer } from 'node:http';
import { existsSync, mkdtempSync, readFileSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import contract from '../packages/protocol/schemas/v1/tools/arcanos-gaming/contract.schema.json' with { type: 'json' };
import { canonicalLiveValidationJson, validationHash } from './live-validation-bootstrap.mjs';
import { LIVE_VALIDATION_SEMANTIC_LIMITS as limits, LIVE_VALIDATION_SEMANTIC_PROFILE as profile } from './live-validation-budget.mjs';
import { LIVE_VALIDATION_PROJECT_ID } from './live-validation-target.mjs';
import { readLiveValidationProfiles, scopedLiveValidationSuite } from './live-validation-profiles.mjs';
import { createLiveValidationProvider } from './live-validation-provider.mjs';
import { sanitizeLiveValidationObservation } from './live-validation-controller.mjs';
import { LIVE_VALIDATION_MODEL_URL_PREFIX, LIVE_VALIDATION_RESPONSES_URL } from './live-validation-egress.mjs';
import { createValidationRuntimeApplication } from './start-live-validation-runtime.mjs';
import { runLocalLiveValidation } from './live-validation-local.mjs';
import { runUniversalLiveValidation } from './validate-live.mjs';
import { verifyLivePreviewEvidence } from './live-pr-preview-verifier.mjs';
import { gamingFailureTextFilter } from './live-validation-gaming-failure.mjs';

const suite = readLiveValidationProfiles(path.resolve(import.meta.dirname, '..'), profile);
const versionCase = 'gaming-semantic-version';
const [versionProfile] = scopedLiveValidationSuite(suite, versionCase).profiles;
const versionNotice = 'This fixture covers version 8.0 only. Subsequent patches have not been verified.';

test('private receipts retain only allowlisted failure kinds for a failed Gaming intake or generation', () => {
  const project = (failureKind, status = 'failed', outcome = 'unavailable') => sanitizeLiveValidationObservation({
    schemaVersion: 2, contractVersion: 'gaming-hybrid-v2', outcome, semanticGap: 'UNOBSERVED', presentation: null,
    stages: Object.fromEntries(['generation', 'intake', 'reasoning', 'final', 'acquisition', 'selection', 'response']
      .map(stage => [stage, { status, elapsedMs: 1, failureKind, raw: 'PRIVATE_PROVIDER_DETAIL' }]))
  }).stages;
  for (const kind of ['invalid_card', 'empty', 'incomplete', 'conversion', 'refusal', 'tool_output', 'nonterminal_message',
    'commentary_only', 'unusable', 'unknown', 'timeout']) {
    const status = kind === 'timeout' ? 'timed_out' : 'failed';
    const stages = project(kind, status);
    assert.deepEqual(stages.intake, { status, elapsedMs: 1, failureKind: kind });
    assert.deepEqual(stages.reasoning, { status, elapsedMs: 1 });
    assert.equal(JSON.stringify(stages).includes('PRIVATE_PROVIDER_DETAIL'), false);
  }
  for (const invalid of ['PRIVATE_PROVIDER_DETAIL', 'timeout', 'refusal\n', ['empty'], { message: 'empty' }]) {
    assert.deepEqual(project(invalid).intake, { status: 'failed', elapsedMs: 1 });
  }
  assert.equal(project('invalid_card', 'passed').intake.failureKind, undefined);
  assert.equal(project('invalid_card', 'timed_out').intake.failureKind, undefined);
  assert.equal(project('invalid_card', 'failed', 'accepted').intake.failureKind, undefined);
  for (const kind of ['honesty_filtered', 'trinity_fallback', 'unusable_response', 'no_gameplay', 'citation_rejected', 'integrity_rejected']) {
    assert.deepEqual(project(kind).generation, { status: 'failed', elapsedMs: 1, failureKind: kind });
    assert.equal(project(kind).final.failureKind, undefined);
    assert.equal(project(kind, 'passed').generation.failureKind, undefined);
    assert.equal(project(kind, 'failed', 'accepted').generation.failureKind, undefined);
  }
  assert.equal(project('PRIVATE_PROVIDER_DETAIL').generation.failureKind, undefined);
  assert.equal(project('honesty_filtered', 'timed_out').generation.failureKind, undefined);
});

test('claim diagnostics retain only bounded generation counts and the matching rejection reason', () => {
  const counts = { supported: 1, unsupported: 2, indeterminate: 3, subjectBindingFailures: 1,
    citationBindingFailures: 0, qualifications: 'preserved' };
  const project = (failureKind, integrityFailure, claimCounts, status = 'failed', outcome = 'unavailable') =>
    sanitizeLiveValidationObservation({
      schemaVersion: 2, contractVersion: 'gaming-hybrid-v2', outcome, semanticGap: 'UNOBSERVED', presentation: null,
      stages: Object.fromEntries(['generation', 'intake', 'reasoning', 'final', 'acquisition', 'selection', 'response']
        .map(stage => [stage, { status, elapsedMs: 1, failureKind, integrityFailure, claimCounts }]))
    }).stages;
  const accepted = project(undefined, 'UNSUPPORTED_CLAIM', { ...counts, claim: 'PRIVATE_DETAIL' }, 'passed', 'accepted');
  assert.deepEqual(accepted.generation, { status: 'passed', elapsedMs: 1, claimCounts: counts });
  assert.deepEqual(accepted.final, { status: 'passed', elapsedMs: 1 });
  const dispositions = { contradicted: 1, notAssessed: 2, coverageGaps: 1, substantiveContentSurvived: false,
    rejectionReasons: ['CONTRADICTED', 'UNSUPPORTED', 'INDETERMINATE', 'NOT_ASSESSED',
      'SUBJECT_BINDING', 'EVIDENCE_BINDING', 'COVERAGE_GAP'] };
  const diagnostics = { ...counts, ...dispositions, qualifications: 'withheld' };
  assert.deepEqual(project('integrity_rejected', 'UNSUPPORTED_CLAIM', { ...diagnostics, rejectedText: 'PRIVATE_DETAIL' })
    .generation.claimCounts, diagnostics);
  const retained = { ...counts, ...dispositions, coverageGaps: 0, substantiveContentSurvived: true, rejectionReasons: ['CONTRADICTED'] };
  assert.deepEqual(project(undefined, undefined, { ...retained, rejectionReasons: ['CONTRADICTED', 'CONTRADICTED'] }, 'passed', 'accepted')
    .generation.claimCounts, retained);
  const withheld = { ...counts, qualifications: 'withheld' };
  for (const reason of ['UNSUPPORTED_CLAIM', 'UNSUPPORTED_CURRENTNESS_CLAIM', 'CONTRADICTORY_ACTION',
    'INVALID_ANSWER_LENGTH', 'UNSUPPORTED_VERIFICATION_CLAIM', 'FRESHNESS_WARNING_REQUIRED',
    'CITATION_NOT_FOUND', 'CITATION_SOURCE_MISMATCH', 'CITATION_PROVENANCE_MISSING']) {
    const kind = reason.startsWith('CITATION_') ? 'citation_rejected' : 'integrity_rejected';
    const filtered = project(kind, reason, { ...withheld, raw: 'PRIVATE_DETAIL' });
    assert.deepEqual(filtered.generation, { status: 'failed', elapsedMs: 1, failureKind: kind,
      integrityFailure: reason, claimCounts: withheld });
    assert.deepEqual(filtered.reasoning, { status: 'failed', elapsedMs: 1 });
    assert.equal(JSON.stringify(filtered).includes('PRIVATE_DETAIL'), false);
  }
  for (const invalid of [undefined, null, [], 1, {}, { ...counts, supported: -1 }, { ...counts, unsupported: 65 },
    { ...counts, indeterminate: 1.5 }, { ...counts, subjectBindingFailures: '1' }, { ...counts, citationBindingFailures: Infinity },
    { ...counts, qualifications: 'PRIVATE_DETAIL' }, { ...counts, contradicted: 65 }, { ...counts, notAssessed: -1 },
    { ...counts, coverageGaps: 0.5 }, { ...counts, substantiveContentSurvived: 'true' },
    { ...counts, rejectionReasons: 'CONTRADICTED' }, { ...counts, rejectionReasons: ['CONTRADICTED', 'PRIVATE_DETAIL'] },
    { ...counts, rejectionReasons: Array(8).fill('EVIDENCE_BINDING') }, { ...counts, rejectionReasons: Array(1) }]) {
    assert.equal(project('integrity_rejected', 'UNSUPPORTED_CLAIM', invalid).generation.claimCounts, undefined);
  }
  for (const filtered of [project('citation_rejected', 'UNSUPPORTED_CLAIM', counts),
    project('integrity_rejected', 'CITATION_NOT_FOUND', counts), project('integrity_rejected', 'PRIVATE_DETAIL', counts),
    project('honesty_filtered', 'UNSUPPORTED_CLAIM', counts), project('integrity_rejected', ['UNSUPPORTED_CLAIM'], counts),
    project('integrity_rejected', 'UNSUPPORTED_CLAIM', counts, 'timed_out'),
    project('integrity_rejected', 'UNSUPPORTED_CLAIM', counts, 'failed', 'accepted')]) {
    assert.equal(filtered.generation.integrityFailure, undefined);
    assert.equal(filtered.generation.claimCounts, undefined);
  }
});

test('citation diagnostics retain only closed resolution codes on terminal generation stages', () => {
  const project = (citationResolution, status, outcome = 'unavailable', schemaVersion = 2) => sanitizeLiveValidationObservation({
    schemaVersion, contractVersion: 'gaming-hybrid-v2', outcome, semanticGap: 'UNOBSERVED', presentation: null,
    stages: Object.fromEntries(['generation', 'intake', 'reasoning', 'final', 'acquisition', 'selection', 'response', 'answer_audit']
      .map(stage => [stage, { status, elapsedMs: 1, citationResolution, citationText: 'PRIVATE_DETAIL' }]))
  }).stages;

  for (const code of ['RESOLVED_ASSOCIATION', 'RESOLVED_ASSOCIATION_WITHOUT_MARKER', 'RESOLVED_VISIBLE_REFERENCE']) {
    for (const status of ['passed', 'failed']) {
      const stages = project(code, status, status === 'passed' ? 'accepted' : 'unavailable');
      assert.deepEqual(stages.generation, { status, elapsedMs: 1, citationResolution: code });
      assert.deepEqual(stages.final, { status, elapsedMs: 1 });
      assert.doesNotMatch(JSON.stringify(stages), /PRIVATE_DETAIL/u);
    }
  }
  for (const code of ['MISSING_VISIBLE_CITATION', 'MISSING_EVIDENCE_ASSOCIATION', 'UNKNOWN_SOURCE_IDENTIFIER',
    'UNKNOWN_EVIDENCE_IDENTIFIER', 'SOURCE_IDENTITY_MISMATCH', 'EVIDENCE_BINDING_CONFLICT', 'REFERENCE_LIMIT']) {
    assert.equal(project(code, 'failed').generation.citationResolution, code);
    assert.equal(project(code, 'passed', 'accepted').generation.citationResolution, undefined);
  }
  for (const invalid of [undefined, null, 'PRIVATE_DETAIL', 'RESOLVED_ASSOCIATION\n', ['RESOLVED_ASSOCIATION'], { code: 'RESOLVED_ASSOCIATION' }]) {
    assert.equal(project(invalid, 'failed').generation.citationResolution, undefined);
  }
  for (const status of ['not_run', 'started', 'timed_out']) {
    assert.equal(project('RESOLVED_ASSOCIATION', status).generation.citationResolution, undefined);
  }
  assert.equal(project('RESOLVED_ASSOCIATION', 'passed', 'accepted', 1).generation.citationResolution, undefined);
});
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
    resolveGamingSanitizer: () => text => text.replace('sensitive fixture', '[REDACTED]'),
    createProvider: options => createLiveValidationProvider({ ...options, fetchImplementation: async (_, init) => {
      state.transports++;
      if (init.method === 'GET') return Response.json({ id: models[0], object: 'model' });
      const { model } = JSON.parse(init.body);
      state.models.push(model);
      return Response.json({ status: 'completed', model,
        usage: { input_tokens: 2, output_tokens: 1, total_tokens: 3 } });
    } }),
    createAdapter: ({ provider, currentUrls }) => ({
      validateInput: input => ({ ok: true, input }),
      getLastObservation: () => observation,
      async execute({ query, candidateUrls }, observer, grounding, caseId, diagnostic) {
        const versioned = config.gamingCase === versionCase;
        const i = config.gamingCase ? suite.profiles.findIndex(entry => entry.id === config.gamingCase) : state.cases.length;
        const selected = versioned ? versionProfile : suite.profiles[i];
        assert.equal(caseId, selected.id);
        assert.deepEqual(query, selected.input.query);
        assert.deepEqual(candidateUrls, selected.input.candidateUrls);
        assert.deepEqual(currentUrls(), candidateUrls);
        state.budgets.push(provider.snapshot().limits);
        const conversation = i === 3;
        assert.equal(grounding, conversation ? 'model_knowledge' : undefined);
        const count = conversation ? 0 : 1;
        if (count) {
          observer.onSourceAcquisition('passed');
          observer.onSourceValidation('passed');
        }
        if (state.lookup) await provider.fetch(LIVE_VALIDATION_MODEL_URL_PREFIX + models[0], { method: 'GET' });
        for (const model of conversation ? models.slice(-1) : models) {
          await provider.fetch(LIVE_VALIDATION_RESPONSES_URL, { method: 'POST',
            body: JSON.stringify({ model, input: 'fixture', max_output_tokens: 1024 }) });
        }
        const presentation = { policyVersion: 'gaming-clear-presentation/v1', boundToFinalAnswer: true };
        const response = (versioned ? versionNotice + '\n\n' : '') + 'Operator-only synthetic answer' + (count ? ' [1]' : '');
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
          ...(versioned && { requestedVersion: query.version, effectivePatch: query.version, scopedNotice: versionNotice,
            freshnessStatus: 'unverified', applicabilityStatus: 'partially_verified' }),
          outcome: { status: 200, state: 'answer_ready', nextAction: 'answer', accepted: true,
            coverageSatisfied: !!count, evidenceSelected: !!count, answerCovered: !!count, clearDecision: count ? 'accept' : undefined,
            functionSupported: i === 2 },
          acquisition: candidateUrls.map((url, n) => ({ candidateId: 'id' + n, url, contentHash,
            ...(versioned && { identity: 'verified', compatibility: 'verified', patch: query.version }),
            acquiredTextHash: validationHash(url), reasonCodes: ['VALIDATED_RELEVANT_CONTENT'] })),
          records: sources.map(({ url }) => ({ recordId, sourceId: 'id0', contentHash, revisionId: contentHash,
            publicUrl: url, citation: 1, text, textHash: createHash('sha256').update(text).digest('hex'),
            identity: 'verified', compatibility: 'verified' })),
          answerUrls: sources.map(({ url }) => url) };
        state.mutate?.(privateSemantic, i);
        observation = { schemaVersion: 2, contractVersion: 'gaming-hybrid-v2', outcome: 'accepted', semanticGap: selected.expected.semanticGap,
          ...(versioned && { reason: 'ACCEPTED_EVIDENCE',
            qualification: { visible: true, patchCompatibility: 'unverified', claimsVerifiedCurrentness: false } }),
          coverage: { satisfied: !!count, assessmentStatus: count ? 'assessed' : 'not_assessed', missingCount: 0 },
          selectedCandidateCount: count, selectedEvidenceCount: count, presentation, candidates: [],
          stages: Object.fromEntries(['generation', 'intake', 'reasoning', 'final', 'acquisition', 'selection', 'response']
            .map(stage => [stage, count || stage === 'generation' || stage === 'response'
              ? { status: 'passed', elapsedMs: 1 } : { status: 'not_run', elapsedMs: null }])) };
        const output = { accepted: true, presentation, privateSemantic, answerGrounding: grounding,
          result: { ok: true, data: { response, sources: sources.map(({ url }) => ({ url, snippet: text })),
            grounding: { groundingStatus: count ? 'grounded' : 'unavailable', groundedInSuppliedEvidence: false,
              requestedSourceCount: 0, fetchedSourceCount: 0, fetchedSuppliedSourceCount: 0, suppliedEvidenceSourceCount: 0,
              usableSourceCount: count, citableSourceCount: count, selectedChunkCount: count } } },
          privateAnswer: { version: 2, response, sources, policyVersion: presentation.policyVersion,
            subjectHash: validationHash(response), contextFingerprint: validationHash(query) } };
        assert.equal(diagnostic?.captureGamingFailures, config.target.captureGamingFailures);
        state.reject?.(output, observation, diagnostic);
        return output;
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
      state.onClose?.();
    }
  };
}

function fixture(t, mutate, { hosted = true, probeIsolation = false, signal, prNumber = 1627 } = {}) {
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
    platform: 'linux', environment: { PATH: process.env.PATH }, signal,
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
      ...(probeIsolation || state.intercept ? { fetchImplementation: state.intercept ?? probe } : {}),
      startChild: config => loopback(config, state) })
  };
  const run = (extra, name = profile) => runUniversalLiveValidation(['--target', 'local', '--pr', String(prNumber), '--commit-sha', head,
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
  return { dir, keys, files, state, run, authorize, dispatch, dependencies };
}

const selectCase = index => ['--gaming-case', suite.profiles[index].id];
const caseMarker = (dir, entry) => path.join(dir, 'claims', 'gaming-1627-' + entry.id + '.claim');

const failureMode = ['--capture-gaming-failures', '--confirm-encrypted-24h-cleanup'];
const failureTarget = JSON.stringify({ ...target, captureGamingFailures: true });
const point = text => ({ sha256: createHash('sha256').update(text).digest('hex'), length: text.length });
function legacyVisibleCheckpoints(evaluated) {
  return Object.fromEntries(Object.entries({ generated: 'Synthetic generated instruction [1]',
    honestyFiltered: 'Synthetic filtered instruction [1]', evaluated })
    .map(([stage, visibleText]) => [stage, { ...point(visibleText), visibleText }]));
}
function rejectCoverage(output, observation, diagnostic) {
  output.accepted = false;
  delete output.presentation;
  delete output.privateAnswer;
  const trace = output.privateSemantic;
  trace.accepted = false;
  trace.checks = trace.checks.map(item => ({ ...item, status: 'BLOCKED' }));
  Object.assign(trace.outcome, { status: 503, nextAction: 'stop', reason: 'INVALID_GENERATED_ANSWER',
    accepted: false, coverageSatisfied: false });
  Object.assign(observation, { outcome: 'unavailable', reason: trace.outcome.reason, presentation: null });
  observation.coverage.satisfied = false;
  if (!diagnostic) return;
  assert.equal(diagnostic.isSafeText('sensitive fixture'), false);
  const sourceId = '11111111-1111-4111-8111-111111111111';
  const recordId = sourceId + ':0';
  trace.acquisition[0].candidateId = sourceId;
  const requirement = trace.caseId === 'gaming-semantic-mechanic' ? 'requested function' : 'mission or quest completion';
  Object.assign(trace.records[0], { sourceId, recordId, requirements: [requirement] });
  const decision = reason => [{ requirement, evidenceIds: [recordId], accepted: reason === 'COVERED', reason }];
  output.failureEvidence = { version: 'gaming-coverage-failure/v1', stages: {
    generated: point('Synthetic generated instruction [1]'), honestyFiltered: point('Synthetic filtered instruction [1]'),
    evaluated: point(output.result.data.response) },
    generatedRequirements: decision('COVERED'), honestyFilteredRequirements: decision('MISSING_CLAIM'),
    requirements: decision('MISSING_CLAIM') };
}

test('diagnostic capture requires matching target, storage attestation and a scoped plan and cannot renew a claimed case', async t => {
  const f = fixture(t, undefined, { hosted: false });
  const invalid = { code: 'LIVE_VALIDATION_GAMING_FAILURE_CAPTURE_NOT_AUTHORIZED' };
  const args = [...selectCase(0), ...failureMode];
  const { report } = await f.run(['--plan-only', ...selectCase(0)]);
  await assert.rejects(f.run(['--plan-only', ...args]), invalid);
  f.files.target = failureTarget;
  for (const flags of [selectCase(0), [...selectCase(0), failureMode[0]], [...selectCase(0), failureMode[1]],
    failureMode, [...selectCase(3), ...failureMode]]) await assert.rejects(f.run(['--plan-only', ...flags]), invalid);
  const changed = await f.authorize(report.planSha256, args);
  assert.equal(changed.report.code, 'LIVE_VALIDATION_AGGREGATE_AUTHORIZATION_REQUIRED');
  assert.deepEqual([f.state.credentials, f.state.transports], [0, 0]);
  f.files.target = JSON.stringify(target);
  f.state.reject = rejectCoverage;
  const ordinary = await f.dispatch(selectCase(0));
  assert.equal(ordinary.report.executions[0].receipt.cases[0].failureCapture, undefined);
  const marker = caseMarker(f.dir, suite.profiles[0]);
  const before = readFileSync(marker);
  f.files.target = failureTarget;
  const replay = await f.dispatch(args);
  assert.equal(replay.report.code, 'LIVE_VALIDATION_RUN_REPLAY_FORBIDDEN');
  assert.deepEqual(readFileSync(marker), before);
  assert.equal(f.state.transports, 3);
});

test('a completed coverage rejection retains only screened stages, decisions and selected records without acceptance credit', async t => {
  const f = fixture(t, undefined, { hosted: false });
  f.files.target = failureTarget;
  f.state.reject = rejectCoverage;
  f.state.lookup = true;
  f.state.intercept = async (url, init) => {
    if (url.pathname === '/runs') {
      const body = JSON.parse(init.body);
      delete body.captureGamingFailures;
      assert.equal((await fetch(url, { ...init, body: JSON.stringify(body) })).status, 403);
    }
    return fetch(url, init);
  };
  const { report, jsonFile, markdownFile } = await f.dispatch([...selectCase(1), ...failureMode]);
  const { receipt } = report.executions[0];
  const [row] = receipt.cases;
  assert.equal(receipt.status, 'FAILED');
  assert.equal(receipt.code, 'LIVE_VALIDATION_PROFILE_FAILED');
  assert.equal(row.failureCapture.status, 'RETAINED');
  assert.equal(row.deliveryHash, undefined);
  assert.equal(row.answerArtifactSha256, undefined);
  assert.equal(receipt.checks[4].status, 'FAIL');
  assert.equal(receipt.checks[7].status, 'BLOCKED');
  assert.equal(f.state.transports, 4);
  assert.equal(receipt.actualUsage.metadataRequests, 1);
  assert.equal(receipt.actualUsage.generationCalls, 3);
  assert.equal(receipt.actualUsage.auditCalls, 0);
  assert.doesNotMatch(readFileSync(jsonFile, 'utf8') + readFileSync(markdownFile, 'utf8'),
    /Operator-only|Synthetic (generated|filtered)|Private synthetic passage|MISSING_CLAIM|visibleText|failureEvidence/u);
  const raw = readFileSync(path.join(path.dirname(jsonFile), 'local-' + profile, 'private-' + row.caseId, 'semantic-evidence.json'));
  assert.equal(createHash('sha256').update(raw).digest('hex'), row.failureCapture.sha256);
  const capture = JSON.parse(raw);
  assert.equal(Date.parse(capture.deleteAfterUtc) - Date.parse(capture.retainedAtUtc), 86_400_000);
  assert.equal(capture.reason, 'INVALID_GENERATED_ANSWER');
  assert.equal(capture.selected[0].passage.visibleText, 'Private synthetic passage.');
  assert.equal(capture.failureEvidence.generatedRequirements[0].accepted, true);
  assert.equal(capture.failureEvidence.honestyFilteredRequirements[0].reason, 'MISSING_CLAIM');
  assert.equal(capture.failureEvidence.requirements[0].accepted, false);
  assert.deepEqual(capture.failureEvidence.requirements[0].evidenceIds, [capture.selected[0].recordId]);
  assert.deepEqual(capture.failureEvidence.stages.evaluated, point(f.state.cases[0].mcpResponse));
  assert.doesNotMatch(raw.toString(), /Operator-only|Synthetic (generated|filtered)|How do I complete|semanticAssistance|privateAnswer|https:|sk-offline/u);
});

test('the private filter blocks credentials, privileged wording, prompt echoes and overlong text', () => {
  const entry = suite.profiles[0];
  const filter = gamingFailureTextFilter(entry, ['secret-token']);
  for (const unsafe of ['SEcret-TOKEN', '**System prompt**: do this', 'Internal reasoning: private',
    'Authorization: example', 'fixture@example.test', '## Analysis\nsecret text', 'Chain-of-thought details', '<think>secret',
    'Session ID: fixture-only', 'session_id=fixture-only', '{"sessionId":"fixture-only"}', '{"password":"fixture-only"}',
    '## **Reasoning**\nFixture. [1]', '**Analysis**\nFixture. [1]', '{"role":"developer","content":"Fixture."}',
    entry.input.query.question.replace('opening mission', '**opening mission**'),
    entry.input.query.question.replace(/[“”]/gu, '"'),
    entry.input.query.semanticAssistance.interpretation.replace('opening mission', '_opening mission_'),
    entry.input.query.question.replaceAll(' ', '\n'), 'a'.repeat(4_097)]) {
    assert.equal(filter(unsafe), false);
  }
  assert.equal(filter('Follow the route on the minimap [1].'), true);
  assert.equal(filter('Find the secret entrance before the session ends. [1]'), true);
});

test('a diagnostic rehearsal stays provider-free and an approved response never becomes a failure checkpoint', async t => {
  const f = fixture(t, undefined, { hosted: false });
  f.files.target = failureTarget;
  const args = [...selectCase(0), ...failureMode];
  const rehearsal = await f.run(['--offline-only', '--rehearse', ...args]);
  assert.equal(rehearsal.report.executions[0].status, 'REHEARSED');
  assert.deepEqual([f.state.credentials, f.state.transports], [0, 0]);
  assert.equal(existsSync(caseMarker(f.dir, suite.profiles[0])), false);
  const { report, jsonFile } = await f.dispatch(args);
  const [row] = report.executions[0].receipt.cases;
  assert.equal(row.status, 'PASS');
  assert.equal(row.failureCapture, undefined);
  const raw = readFileSync(path.join(path.dirname(jsonFile), 'local-' + profile, 'private-' + row.caseId, 'semantic-evidence.json'), 'utf8');
  assert.match(raw, /Operator-only synthetic answer/u);
  assert.doesNotMatch(raw, /failureEvidence|visibleText|generatedRequirements/u);
});

test('unsafe passages and withheld stages retain only hashes and reasons, never unfiltered semantic traces', async t => {
  const f = fixture(t, undefined, { hosted: false });
  f.files.target = failureTarget;
  f.state.reject = (output, observation, diagnostic) => {
    rejectCoverage(output, observation, diagnostic);
    const record = output.privateSemantic.records[0];
    record.text = 'sensitive fixture';
    record.textHash = point(record.text).sha256;
  };
  f.state.intercept = async (url, init) => {
    const response = await fetch(url, init);
    if (url.pathname === '/acceptance') {
      assert.doesNotMatch(await response.clone().text(), /Operator-only|sensitive fixture|How do |visibleText|Private synthetic/u);
    }
    return response;
  };
  const { report, jsonFile } = await f.dispatch([...selectCase(2), ...failureMode]);
  const [row] = report.executions[0].receipt.cases;
  assert.equal(row.failureCapture.status, 'RETAINED');
  const raw = readFileSync(path.join(path.dirname(jsonFile), 'local-' + profile, 'private-' + row.caseId, 'semantic-evidence.json'), 'utf8');
  assert.doesNotMatch(raw, /Operator-only|visibleText|sensitive fixture/u);
  assert.match(raw, /MISSING_CLAIM/u);
});

test('malformed, premature or substituted failure evidence is withheld in the runtime and checked again by the controller', async t => {
  const f = fixture(t, undefined, { hosted: false });
  f.files.target = failureTarget;
  for (const i of [0, 1, 2]) {
    f.state.reject = (output, observation, diagnostic) => {
      rejectCoverage(output, observation, diagnostic);
      if (i === 0) output.failureEvidence.stages = legacyVisibleCheckpoints(output.result.data.response);
      if (i === 1) observation.stages.final.status = 'failed';
    };
    f.state.intercept = async (url, init) => {
      const response = await fetch(url, init);
      if (url.pathname !== '/acceptance') return response;
      const body = await response.json();
      if (i < 2) assert.equal(body.gamingFailure, undefined);
      else body.gamingFailure.failureEvidence.requirements[0].evidenceIds = ['unselected'];
      return Response.json(body);
    };
    const { report, jsonFile } = await f.dispatch([...selectCase(i), ...failureMode]);
    const [row] = report.executions[0].receipt.cases;
    assert.deepEqual(row.failureCapture, { status: 'WITHHELD' });
    assert.equal(row.status, 'FAILED');
    assert.equal(existsSync(path.join(path.dirname(jsonFile), 'local-' + profile, 'private-' + row.caseId)), false);
  }
});

test('the controller withholds a diagnostic when transported checkpoints add answer text', async t => {
  const f = fixture(t, undefined, { hosted: false });
  f.files.target = failureTarget;
  f.state.reject = rejectCoverage;
  f.state.intercept = async (url, init) => {
    const response = await fetch(url, init);
    if (url.pathname !== '/acceptance') return response;
    const body = await response.json();
    body.gamingFailure.failureEvidence.stages = legacyVisibleCheckpoints(f.state.cases[0].mcpResponse);
    return Response.json(body);
  };
  const { report, jsonFile } = await f.dispatch([...selectCase(0), ...failureMode]);
  const [row] = report.executions[0].receipt.cases;
  assert.deepEqual(row.failureCapture, { status: 'WITHHELD' });
  assert.equal(row.status, 'FAILED');
  assert.equal(existsSync(path.join(path.dirname(jsonFile), 'local-' + profile, 'private-' + row.caseId)), false);
});

const versionArgs = ['--gaming-case', versionCase];
const versionLimits = { maxSpendMicroUsd: 600_000, maxRequests: 4, maxWorkflows: 1, durationMs: 180_000 };
const runVersion = (f, digest, extra = []) => f.run([...versionArgs, ...extra, '--authorize-plan', digest,
  '--max-spend-micro-usd', '600000', '--max-provider-requests', '4', '--local-key-stdin']);

async function supplementFixture(t) {
  const f = fixture(t, undefined, { hosted: false, prNumber: 1628 });
  const { report } = await f.run([...versionArgs, '--plan-only']);
  const planSha256 = 'e'.repeat(64);
  const original = { ...report.executions[0], status: 'FAILED', receipt: {
    scope: 'LOCAL_LIVE_OPENAI', status: 'FAILED',
    checks: Array.from({ length: 9 }, (_, i) => ({ check: i + 1, status: i === 8 ? 'FAIL' : 'NOT_RUN' })),
    cases: [{ caseId: versionCase, observation: { reason: 'GENERATION_UNAVAILABLE' } }], cleanup: { status: 'PASS' },
    actualUsage: { observedSpendMicroUsd: 100, reservedSpendMicroUsd: 200 }
  } };
  f.files.failure = JSON.stringify({ prNumber: 1628, planSha256, baseSha: report.baseSha,
    commitSha: 'd'.repeat(40), executions: [original] });
  f.dependencies.versionFailureSha256 = createHash('sha256').update(f.files.failure).digest('hex');
  const directory = mkdtempSync(path.join(f.dir, 'ledger-'));
  f.dependencies.claimDirectory = directory;
  const prefix = path.join(directory, 'gaming-1628-');
  const mechanic = prefix + suite.profiles[2].id;
  const ledger = [
    [path.join(directory, planSha256 + '.claim'), ''], [mechanic + '.claim', planSha256],
    [mechanic + '.usage', JSON.stringify({ planSha256, observed: 100, reserved: 200 })]
  ];
  for (const [file, content] of ledger) writeFileSync(file, content, { flag: 'wx' });
  const extra = ['--gaming-version-supplement', path.join(f.dir, 'failure')];
  return { ...f, prefix, ledger, extra, ordinary: report.planSha256,
    plan: () => f.run([...versionArgs, ...extra, '--plan-only']), pay: digest => runVersion(f, digest, extra) };
}

test('one supplemental check 9 keeps the original failure, binds a new plan and counts both ceilings across later cases', async t => {
  const f = await supplementFixture(t);
  const { report } = await f.plan();
  assert.equal(report.code, 'LIVE_VALIDATION_PLAN_READY');
  assert.notEqual(report.planSha256, f.ordinary);
  assert.deepEqual(report.envelope, versionLimits);
  assert.equal(report.executions[0].supplement.priorReportSha256, f.dependencies.versionFailureSha256);
  assert.equal(report.executions[0].supplement.prCeilingMicroUsd, 2_600_000);
  const rehearsal = await f.run([...versionArgs, ...f.extra, '--offline-only', '--rehearse']);
  assert.equal(rehearsal.report.planSha256, report.planSha256);
  assert.equal(rehearsal.report.executions[0].status, 'REHEARSED');
  assert.equal((await f.pay(f.ordinary)).report.code, 'LIVE_VALIDATION_AGGREGATE_AUTHORIZATION_REQUIRED');
  assert.deepEqual([f.state.credentials, f.state.transports], [0, 0]);
  f.state.lookup = true;
  const result = await f.pay(report.planSha256);
  const { receipt } = result.report.executions[0];
  assert.equal(receipt.checks[8].status, 'PASS');
  assert.deepEqual(receipt.aggregate, { claimed: [suite.profiles[2].id, versionCase], committedMicroUsd: 1_200_000,
    remainingMicroUsd: 1_400_000, observedMicroUsd: 100 + receipt.actualUsage.observedSpendMicroUsd,
    reservedMicroUsd: 200 + receipt.actualUsage.reservedSpendMicroUsd, unknown: [] });
  assert.equal(readFileSync(f.prefix + versionCase + '.claim', 'utf8'), report.planSha256);
  assert.match(readFileSync(result.markdownFile, 'utf8'), /One-time supplement for failed plan/u);
  for (const [file, content] of f.ledger) assert.equal(readFileSync(file, 'utf8'), content);
  const replay = 'LIVE_VALIDATION_RUN_REPLAY_FORBIDDEN';
  assert.equal((await f.pay(report.planSha256)).report.code, replay);
  assert.deepEqual([f.state.credentials, f.state.transports], [1, 4]);
  assert.equal((await runVersion(f, f.ordinary)).report.code, replay);
  assert.equal((await f.dispatch(selectCase(2))).report.code, replay);
  assert.equal((await f.dispatch()).report.code, replay);
  assert.equal(f.state.transports, 4);
  assert.equal((await f.dispatch(selectCase(0))).report.executions[0].receipt.aggregate.committedMicroUsd, 1_800_000);
  assert.equal((await f.dispatch(selectCase(1))).report.executions[0].receipt.aggregate.committedMicroUsd, 2_400_000);
  const last = (await f.dispatch(selectCase(3))).report.executions[0].receipt.aggregate;
  assert.equal(last.committedMicroUsd, 2_600_000);
  assert.equal(last.remainingMicroUsd, 0);
  assert.equal((await f.dispatch(selectCase(0))).report.code, replay);
  assert.equal(f.state.transports, 14);
});

test('a supplement rejects other PRs, different cases, changed inputs and stale controllers before credential access', async t => {
  const f = await supplementFixture(t);
  const invalid = { code: 'LIVE_VALIDATION_VERSION_SUPPLEMENT_INVALID' };
  await assert.rejects(fixture(t, undefined, { hosted: false }).run([...versionArgs, ...f.extra, '--plan-only']), invalid);
  for (const other of [[], selectCase(2)]) await assert.rejects(f.run([...other, ...f.extra, '--plan-only']), invalid);
  const { report } = await f.plan();
  const original = { ...f.files };
  const caps = { code: 'LIVE_VALIDATION_AGGREGATE_AUTHORIZATION_REQUIRED' };
  await assert.rejects(f.run([...versionArgs, ...f.extra, '--authorize-plan', report.planSha256,
    '--max-spend-micro-usd', '2600000', '--max-provider-requests', '4', '--local-key-stdin']), caps);
  f.dependencies.createManifest = () => ({ ...manifest, compiledSha256: 'f'.repeat(64) });
  assert.equal((await f.pay(report.planSha256)).report.code, caps.code);
  f.dependencies.createManifest = () => manifest;
  f.files.failure += '\n';
  await assert.rejects(f.pay(report.planSha256), invalid);
  f.files.failure = original.failure;
  const repriced = structuredClone(target);
  repriced.models[0].inputMicroUsdPerToken++;
  f.files.target = JSON.stringify(repriced);
  await assert.rejects(f.pay(report.planSha256), invalid);
  f.files.target = original.target;
  f.state.controller = 'c'.repeat(40);
  await assert.rejects(f.pay(report.planSha256), invalid);
  assert.deepEqual([f.state.credentials, f.state.transports], [0, 0]);
});

test('supplement requires the original permanent claims, matching usage and an idle lock', async t => {
  const f = await supplementFixture(t);
  const { report } = await f.plan();
  const attempt = async () => (await f.pay(report.planSha256)).report.code;
  for (const [file, content] of f.ledger) {
    unlinkSync(file);
    assert.equal(await attempt(), 'LIVE_VALIDATION_VERSION_PREDECESSOR_UNVERIFIED');
    writeFileSync(file, content + 'x');
    assert.equal(await attempt(), 'LIVE_VALIDATION_VERSION_PREDECESSOR_UNVERIFIED');
    writeFileSync(file, content);
  }
  writeFileSync(f.prefix + 'active', 'concurrent');
  assert.equal(await attempt(), 'LIVE_VALIDATION_CONCURRENCY_LIMIT');
  unlinkSync(f.prefix + 'active');
  writeFileSync(f.prefix + versionCase + '.usage', 'occupied');
  assert.equal(await attempt(), 'LIVE_VALIDATION_RUN_REPLAY_FORBIDDEN');
  assert.deepEqual([f.state.credentials, f.state.transports], [0, 0]);
  assert.equal(existsSync(f.prefix + versionCase + '.claim'), false);
});

test('the locked supplement rechecks the ledger and a failed dispatch permanently consumes the new slot', async t => {
  const f = await supplementFixture(t);
  const { report } = await f.plan();
  const read = f.dependencies.readCredential;
  const [file, content] = f.ledger[2];
  f.dependencies.readCredential = () => { unlinkSync(file); return read(); };
  assert.equal((await f.pay(report.planSha256)).report.code, 'LIVE_VALIDATION_VERSION_PREDECESSOR_UNVERIFIED');
  assert.equal(f.state.transports, 0);
  writeFileSync(file, content);
  f.dependencies.readCredential = read;
  f.state.mutate = trace => { trace.effectivePatch = '7.0'; };
  assert.equal((await f.pay(report.planSha256)).report.executions[0].receipt.checks[8].status, 'FAIL');
  assert.equal((await f.pay(report.planSha256)).report.code, 'LIVE_VALIDATION_RUN_REPLAY_FORBIDDEN');
  assert.equal(f.state.transports, 3);
});

test('an interrupted supplemental run keeps its claim even without usage and cannot use an ordinary allocation', async t => {
  const f = await supplementFixture(t);
  const { report } = await f.plan();
  const local = f.dependencies.runLocal;
  f.dependencies.runLocal = async () => { throw new Error('interrupted'); };
  assert.equal((await f.pay(report.planSha256)).report.executions[0].status, 'BLOCKED');
  f.dependencies.runLocal = local;
  assert.equal((await f.pay(report.planSha256)).report.code, 'LIVE_VALIDATION_RUN_REPLAY_FORBIDDEN');
  assert.equal((await runVersion(f, f.ordinary)).report.code, 'LIVE_VALIDATION_RUN_REPLAY_FORBIDDEN');
  assert.equal(f.state.transports, 0);
  const { aggregate } = (await f.dispatch(selectCase(3))).report.executions[0].receipt;
  assert.deepEqual(aggregate.unknown, [versionCase]);
  assert.equal(aggregate.committedMicroUsd, 1_400_000);
  assert.equal(aggregate.remainingMicroUsd, 1_200_000);
});

async function finalVersionFixture(t) {
  const f = await supplementFixture(t);
  const { report } = await f.plan();
  const previous = await f.pay(report.planSha256);
  assert.equal(previous.report.executions[0].receipt.checks[8].status, 'PASS');
  const delivered = { ...previous.report, commitSha: '1'.repeat(40) };
  f.files.delivered = JSON.stringify(delivered);
  f.dependencies.versionDeliverySha256 = createHash('sha256').update(f.files.delivered).digest('hex');
  const extra = [...f.extra, '--gaming-version-final', path.join(f.dir, 'delivered')];
  const ledger = [...f.ledger, ...[path.join(f.dependencies.claimDirectory, report.planSha256 + '.claim'),
    f.prefix + versionCase + '.claim', f.prefix + versionCase + '.usage'].map(file => [file, readFileSync(file, 'utf8')])];
  return { ...f, ledger, delivered, finalSlot: f.prefix + versionCase + '-final', extra,
    planFinal: () => f.run([...versionArgs, ...extra, '--plan-only']), payFinal: digest => runVersion(f, digest, extra) };
}

test('final PR 1628 check binds both prior allocations and only adds one $0.60 version workflow', async t => {
  const f = await finalVersionFixture(t);
  const { report } = await f.planFinal();
  assert.equal(report.code, 'LIVE_VALIDATION_PLAN_READY');
  assert.notEqual(report.planSha256, f.delivered.planSha256);
  assert.deepEqual(report.envelope, versionLimits);
  assert.equal(report.executions[0].supplement.delivery.priorReportSha256, f.dependencies.versionDeliverySha256);
  const rehearsal = await f.run([...versionArgs, ...f.extra, '--offline-only', '--rehearse']);
  assert.equal(rehearsal.report.planSha256, report.planSha256);
  assert.equal(rehearsal.report.executions[0].status, 'REHEARSED');
  assert.equal(existsSync(f.finalSlot + '.claim'), false);
  const before = f.state.transports;
  f.state.lookup = true;
  const paid = await f.payFinal(report.planSha256);
  const receipt = paid.report.executions[0].receipt;
  assert.equal(receipt.aggregate.committedMicroUsd, 1_800_000);
  assert.equal(receipt.aggregate.remainingMicroUsd, 1_400_000);
  assert.equal(receipt.aggregate.observedMicroUsd,
    f.delivered.executions[0].receipt.aggregate.observedMicroUsd + receipt.actualUsage.observedSpendMicroUsd);
  assert.equal(readFileSync(f.finalSlot + '.claim', 'utf8'), report.planSha256);
  assert.match(readFileSync(paid.markdownFile, 'utf8'), /One-time subject verification/u);
  for (const [file, content] of f.ledger) assert.equal(readFileSync(file, 'utf8'), content);
  for (const result of [await f.payFinal(report.planSha256), await f.pay(f.delivered.planSha256),
    await runVersion(f, f.ordinary), await f.dispatch(selectCase(2)), await f.dispatch()])
    assert.equal(result.report.code, 'LIVE_VALIDATION_RUN_REPLAY_FORBIDDEN');
  assert.equal(f.state.transports, before + 4);
  const later = (await f.dispatch(selectCase(3))).report.executions[0].receipt.aggregate;
  assert.equal(later.committedMicroUsd, 2_000_000);
  assert.equal(later.remainingMicroUsd, 1_200_000);
});

test('final allocation denies a missing, substituted or consumed predecessor before reading a credential', async t => {
  const f = await finalVersionFixture(t);
  const { report } = await f.planFinal();
  const before = [f.state.credentials, f.state.transports];
  const invalid = { code: 'LIVE_VALIDATION_VERSION_SUPPLEMENT_INVALID' };
  await assert.rejects(f.run([...versionArgs, ...f.extra.slice(2), '--plan-only']), invalid);
  await assert.rejects(f.run([...selectCase(1), ...f.extra, '--plan-only']), invalid);
  f.files.delivered += '\n';
  await assert.rejects(f.payFinal(report.planSha256), invalid);
  f.files.delivered = JSON.stringify(f.delivered);
  for (const [file, content] of f.ledger) {
    writeFileSync(file, content + 'x');
    assert.equal((await f.payFinal(report.planSha256)).report.code, 'LIVE_VALIDATION_VERSION_PREDECESSOR_UNVERIFIED');
    writeFileSync(file, content);
  }
  writeFileSync(f.finalSlot + '.usage', 'occupied');
  assert.equal((await f.payFinal(report.planSha256)).report.code, 'LIVE_VALIDATION_RUN_REPLAY_FORBIDDEN');
  assert.deepEqual([f.state.credentials, f.state.transports], before);
});

test('final check revalidates under lock and an interrupted dispatch is never refunded', async t => {
  const f = await finalVersionFixture(t);
  const { report } = await f.planFinal();
  const [file, content] = f.ledger.at(-1);
  const read = f.dependencies.readCredential;
  f.dependencies.readCredential = () => { unlinkSync(file); return read(); };
  assert.equal((await f.payFinal(report.planSha256)).report.code, 'LIVE_VALIDATION_VERSION_PREDECESSOR_UNVERIFIED');
  assert.equal(existsSync(f.finalSlot + '.claim'), false);
  writeFileSync(file, content);
  f.dependencies.readCredential = read;
  const local = f.dependencies.runLocal;
  f.dependencies.runLocal = async () => { throw new Error('interrupted'); };
  assert.equal((await f.payFinal(report.planSha256)).report.executions[0].status, 'BLOCKED');
  f.dependencies.runLocal = local;
  assert.equal((await f.payFinal(report.planSha256)).report.code, 'LIVE_VALIDATION_RUN_REPLAY_FORBIDDEN');
  const { aggregate } = (await f.dispatch(selectCase(3))).report.executions[0].receipt;
  assert.deepEqual(aggregate.unknown, [versionCase + '-final']);
  assert.equal(aggregate.committedMicroUsd, 2_000_000);
});

async function after401Fixture(t) {
  const f = await finalVersionFixture(t);
  const { report } = await f.planFinal();
  const run = f.dependencies.runLocal;
  f.dependencies.runLocal = async () => ({
    scope: 'LOCAL_LIVE_OPENAI', status: 'FAILED', code: 'LIVE_VALIDATION_PROFILE_FAILED',
    checks: Array.from({ length: 9 }, (_, i) => ({ check: i + 1, status: i === 8 ? 'FAIL' : 'NOT_RUN' })),
    cases: [{ caseId: versionCase, observation: { reason: 'GENERATION_UNAVAILABLE' } }], cleanup: { status: 'PASS' },
    actualUsage: { requests: 1, metadataRequests: 1, providerCalls: 0, generationCalls: 0, auditCalls: 0,
      observedSpendMicroUsd: 0, reservedSpendMicroUsd: 0,
      modelValidation: [{ stage: 'metadata', outcome: 'failed', code: 'LIVE_VALIDATION_METADATA_UNAUTHORIZED' }] }
  });
  const failure = { ...(await f.payFinal(report.planSha256)).report, commitSha: '2'.repeat(40) };
  f.dependencies.runLocal = run;
  const pin = () => {
    f.files.unauthorized = JSON.stringify(failure);
    f.dependencies.versionUnauthorizedSha256 = createHash('sha256').update(f.files.unauthorized).digest('hex');
  };
  pin();
  const extra = [...f.extra, '--gaming-version-after-401', path.join(f.dir, 'unauthorized')];
  const ledger = [...f.ledger, ...[path.join(f.dependencies.claimDirectory, report.planSha256 + '.claim'),
    f.finalSlot + '.claim', f.finalSlot + '.usage'].map(file => [file, readFileSync(file, 'utf8')])];
  return { ...f, ledger, failure, pin, extra, slot: f.prefix + versionCase + '-after-401',
    planOnce: () => f.run([...versionArgs, ...extra, '--plan-only']), payOnce: digest => runVersion(f, digest, extra) };
}

test('PR 1628 grants exactly one additional version workflow after the pinned metadata 401', async t => {
  const f = await after401Fixture(t);
  const { report } = await f.planOnce();
  assert.deepEqual(report.envelope, versionLimits);
  assert.equal(report.executions[0].supplement.unauthorized.priorReportSha256, f.dependencies.versionUnauthorizedSha256);
  assert.equal(report.executions[0].supplement.prCeilingMicroUsd, 3_800_000);
  assert.notEqual(report.planSha256, f.failure.planSha256);
  assert.equal((await f.run([...versionArgs, ...f.extra, '--offline-only', '--rehearse'])).report.planSha256, report.planSha256);
  assert.equal(existsSync(f.slot + '.claim'), false);
  f.state.lookup = true;
  const before = f.state.transports;
  const paid = await f.payOnce(report.planSha256);
  const { aggregate } = paid.report.executions[0].receipt;
  assert.equal(aggregate.committedMicroUsd, 2_400_000);
  assert.equal(aggregate.remainingMicroUsd, 1_400_000);
  assert.match(readFileSync(paid.markdownFile, 'utf8'), /metadata 401/u);
  for (const [file, content] of f.ledger) assert.equal(readFileSync(file, 'utf8'), content);
  assert.equal(readFileSync(f.slot + '.claim', 'utf8'), report.planSha256);
  for (const result of [await f.payOnce(report.planSha256), await f.payFinal(f.failure.planSha256),
    await f.dispatch(selectCase(2)), await f.dispatch()])
    assert.equal(result.report.code, 'LIVE_VALIDATION_RUN_REPLAY_FORBIDDEN');
  assert.equal(f.state.transports, before + 4);
  assert.equal((await f.dispatch(selectCase(3))).report.executions[0].receipt.aggregate.remainingMicroUsd, 1_200_000);
});

test('after-401 admission requires all three claims and a matching zero-spend unauthorized lookup', async t => {
  const f = await after401Fixture(t);
  const before = [f.state.credentials, f.state.transports];
  const invalid = { code: 'LIVE_VALIDATION_VERSION_SUPPLEMENT_INVALID' };
  await assert.rejects(f.run([...versionArgs, ...f.extra.slice(-2), '--plan-only']), invalid);
  await assert.rejects(f.run([...selectCase(1), ...f.extra, '--plan-only']), invalid);
  f.files.unauthorized += '\n';
  await assert.rejects(f.planOnce(), invalid);
  const usage = f.failure.executions[0].receipt.actualUsage;
  for (const [obj, key, value] of [[usage, 'observedSpendMicroUsd', 1], [usage, 'generationCalls', 1],
    [usage.modelValidation[0], 'code', 'LIVE_VALIDATION_METADATA_FORBIDDEN'],
    [f.failure.executions[0].supplement, 'priorPlanSha256', '0'.repeat(64)]]) {
    const previous = obj[key];
    obj[key] = value;
    f.pin();
    await assert.rejects(f.planOnce(), invalid);
    obj[key] = previous;
  }
  f.pin();
  const { report } = await f.planOnce();
  for (const [file, content] of f.ledger) {
    writeFileSync(file, content + 'x');
    assert.equal((await f.payOnce(report.planSha256)).report.code, 'LIVE_VALIDATION_VERSION_PREDECESSOR_UNVERIFIED');
    writeFileSync(file, content);
  }
  assert.deepEqual([f.state.credentials, f.state.transports], before);
});

test('after-401 dispatch rechecks under lock and consumes the claim even on interruption', async t => {
  const f = await after401Fixture(t);
  const { report } = await f.planOnce();
  const [file, content] = f.ledger.at(-1);
  const read = f.dependencies.readCredential;
  f.dependencies.readCredential = () => { unlinkSync(file); return read(); };
  assert.equal((await f.payOnce(report.planSha256)).report.code, 'LIVE_VALIDATION_VERSION_PREDECESSOR_UNVERIFIED');
  assert.equal(existsSync(f.slot + '.claim'), false);
  writeFileSync(file, content);
  f.dependencies.readCredential = read;
  f.dependencies.runLocal = async () => { throw new Error('interrupted'); };
  assert.equal((await f.payOnce(report.planSha256)).report.executions[0].status, 'BLOCKED');
  assert.equal((await f.payOnce(report.planSha256)).report.code, 'LIVE_VALIDATION_RUN_REPLAY_FORBIDDEN');
});

async function afterCitationFixture(t) {
  const f = await after401Fixture(t);
  const { report } = await f.planOnce();
  const run = f.dependencies.runLocal;
  const stages = { intake: { status: 'passed' }, reasoning: { status: 'passed' }, final: { status: 'passed' },
    generation: { status: 'failed', failureKind: 'citation_rejected' } };
  f.dependencies.runLocal = async () => ({
    ...f.failure.executions[0].receipt,
    cases: [{ caseId: versionCase, observation: { reason: 'GENERATION_UNAVAILABLE', stages } }],
    actualUsage: { requests: 4, metadataRequests: 1, providerCalls: 3, generationCalls: 3, auditCalls: 0,
      observedSpendMicroUsd: 100, reservedSpendMicroUsd: 300, modelValidation: [{ stage: 'metadata', outcome: 'completed' }] }
  });
  const previous = { ...(await f.payOnce(report.planSha256)).report, commitSha: '3'.repeat(40) };
  f.dependencies.runLocal = run;
  const pin = () => {
    f.files.rejected = JSON.stringify(previous);
    f.dependencies.versionCitationSha256 = createHash('sha256').update(f.files.rejected).digest('hex');
  };
  pin();
  const extra = [...f.extra, '--gaming-version-after-citation', path.join(f.dir, 'rejected')];
  const ledger = [...f.ledger, ...[path.join(f.dependencies.claimDirectory, report.planSha256 + '.claim'),
    f.slot + '.claim', f.slot + '.usage'].map(file => [file, readFileSync(file, 'utf8')])];
  return { ...f, previous, pin, ledger, extra, citationSlot: f.prefix + versionCase + '-after-citation',
    planCitation: () => f.run([...versionArgs, ...extra, '--plan-only']), payCitation: digest => runVersion(f, digest, extra) };
}

test('one PR 1628 citation check preserves all four claims and cannot transfer its $0.60', async t => {
  const f = await afterCitationFixture(t);
  const { report } = await f.planCitation();
  assert.deepEqual(report.envelope, versionLimits);
  const proof = report.executions[0].supplement;
  assert.equal(proof.citation.priorReportSha256, f.dependencies.versionCitationSha256);
  assert.equal(proof.prCeilingMicroUsd, 4_400_000);
  assert.equal((await f.run([...versionArgs, ...f.extra, '--offline-only', '--rehearse'])).report.planSha256, report.planSha256);
  assert.equal(existsSync(f.citationSlot + '.claim'), false);
  f.state.lookup = true;
  const before = f.state.transports;
  const paid = await f.payCitation(report.planSha256);
  const receipt = paid.report.executions[0].receipt;
  assert.equal(receipt.aggregate.committedMicroUsd, 3_000_000);
  assert.equal(receipt.aggregate.remainingMicroUsd, 1_400_000);
  assert.equal(receipt.aggregate.observedMicroUsd,
    f.previous.executions[0].receipt.aggregate.observedMicroUsd + receipt.actualUsage.observedSpendMicroUsd);
  assert.match(readFileSync(paid.markdownFile, 'utf8'), /citation rejection/u);
  for (const [file, content] of f.ledger) assert.equal(readFileSync(file, 'utf8'), content);
  assert.equal(readFileSync(f.citationSlot + '.claim', 'utf8'), report.planSha256);
  for (const result of [await f.payCitation(report.planSha256), await f.payOnce(f.previous.planSha256),
    await f.dispatch(selectCase(2)), await f.dispatch()])
    assert.equal(result.report.code, 'LIVE_VALIDATION_RUN_REPLAY_FORBIDDEN');
  assert.equal(f.state.transports, before + 4);
  assert.equal((await f.dispatch(selectCase(3))).report.executions[0].receipt.aggregate.remainingMicroUsd, 1_200_000);
});

test('citation check rejects a different scope, substituted receipt, incomplete run or broken ledger before credential access', async t => {
  const f = await afterCitationFixture(t);
  const before = [f.state.credentials, f.state.transports];
  const invalid = { code: 'LIVE_VALIDATION_VERSION_SUPPLEMENT_INVALID' };
  await assert.rejects(f.run([...versionArgs, ...f.extra.slice(-2), '--plan-only']), invalid);
  await assert.rejects(f.run([...selectCase(1), ...f.extra, '--plan-only']), invalid);
  f.files.rejected += '\n';
  await assert.rejects(f.planCitation(), invalid);
  const job = f.previous.executions[0];
  const stages = job.receipt.cases[0].observation.stages;
  for (const [obj, key, value] of [[stages.generation, 'failureKind', 'integrity_rejected'],
    [stages.final, 'status', 'failed'], [job.receipt.actualUsage, 'generationCalls', 2],
    [job.supplement.unauthorized, 'priorPlanSha256', '0'.repeat(64)]]) {
    const original = obj[key];
    obj[key] = value;
    f.pin();
    await assert.rejects(f.planCitation(), invalid);
    obj[key] = original;
  }
  f.pin();
  const { report } = await f.planCitation();
  for (const [file, content] of f.ledger) {
    writeFileSync(file, content + 'x');
    assert.equal((await f.payCitation(report.planSha256)).report.code, 'LIVE_VALIDATION_VERSION_PREDECESSOR_UNVERIFIED');
    writeFileSync(file, content);
  }
  assert.deepEqual([f.state.credentials, f.state.transports], before);
});

test('citation check revalidates prior usage under lock and never refunds a failed dispatch', async t => {
  const f = await afterCitationFixture(t);
  const { report } = await f.planCitation();
  const [file, content] = f.ledger.at(-1);
  const read = f.dependencies.readCredential;
  f.dependencies.readCredential = () => { unlinkSync(file); return read(); };
  assert.equal((await f.payCitation(report.planSha256)).report.code, 'LIVE_VALIDATION_VERSION_PREDECESSOR_UNVERIFIED');
  assert.equal(existsSync(f.citationSlot + '.claim'), false);
  writeFileSync(file, content);
  f.dependencies.readCredential = read;
  f.dependencies.runLocal = async () => { throw new Error('interrupted'); };
  assert.equal((await f.payCitation(report.planSha256)).report.executions[0].status, 'BLOCKED');
  assert.equal((await f.payCitation(report.planSha256)).report.code, 'LIVE_VALIDATION_RUN_REPLAY_FORBIDDEN');
});

async function afterIntegrityFixture(t) {
  const f = await afterCitationFixture(t);
  const { report } = await f.planCitation();
  const run = f.dependencies.runLocal;
  const rejected = structuredClone(f.previous.executions[0].receipt);
  rejected.cases[0].observation.stages.generation.failureKind = 'integrity_rejected';
  f.dependencies.runLocal = async () => rejected;
  const last = { ...(await f.payCitation(report.planSha256)).report, commitSha: '4'.repeat(40) };
  f.dependencies.runLocal = run;
  const pin = () => {
    f.files.integrity = JSON.stringify(last);
    f.dependencies.versionIntegritySha256 = createHash('sha256').update(f.files.integrity).digest('hex');
  };
  pin();
  const extra = [...f.extra, '--gaming-version-after-integrity', path.join(f.dir, 'integrity')];
  const ledger = [...f.ledger, ...[path.join(f.dependencies.claimDirectory, report.planSha256 + '.claim'),
    f.citationSlot + '.claim', f.citationSlot + '.usage'].map(file => [file, readFileSync(file, 'utf8')])];
  return { ...f, last, pin, ledger, extra, integritySlot: f.prefix + versionCase + '-after-integrity',
    planCheck: () => f.run([...versionArgs, ...extra, '--plan-only']), payCheck: digest => runVersion(f, digest, extra) };
}

test('post-integrity allocation preserves five claims and grants one $0.60 version check only', async t => {
  const f = await afterIntegrityFixture(t);
  const { report } = await f.planCheck();
  assert.deepEqual(report.envelope, versionLimits);
  const proof = report.executions[0].supplement;
  assert.equal(proof.integrity.priorReportSha256, f.dependencies.versionIntegritySha256);
  assert.equal(proof.prCeilingMicroUsd, 5_000_000);
  assert.equal((await f.run([...versionArgs, ...f.extra, '--offline-only', '--rehearse'])).report.planSha256, report.planSha256);
  assert.equal(existsSync(f.integritySlot + '.claim'), false);
  f.state.lookup = true;
  const before = f.state.transports;
  const paid = await f.payCheck(report.planSha256);
  const receipt = paid.report.executions[0].receipt;
  assert.equal(receipt.aggregate.committedMicroUsd, 3_600_000);
  assert.equal(receipt.aggregate.remainingMicroUsd, 1_400_000);
  assert.equal(receipt.aggregate.observedMicroUsd,
    f.last.executions[0].receipt.aggregate.observedMicroUsd + receipt.actualUsage.observedSpendMicroUsd);
  assert.match(readFileSync(paid.markdownFile, 'utf8'), /integrity rejection/u);
  for (const [file, content] of f.ledger) assert.equal(readFileSync(file, 'utf8'), content);
  assert.equal(readFileSync(f.integritySlot + '.claim', 'utf8'), report.planSha256);
  for (const result of [await f.payCheck(report.planSha256), await f.payCitation(f.last.planSha256),
    await f.dispatch(selectCase(2)), await f.dispatch()])
    assert.equal(result.report.code, 'LIVE_VALIDATION_RUN_REPLAY_FORBIDDEN');
  assert.equal(f.state.transports, before + 4);
});

test('post-integrity allocation rejects changed scope, substituted proof and tampered usage before credentials', async t => {
  const f = await afterIntegrityFixture(t);
  const before = [f.state.credentials, f.state.transports];
  const invalid = { code: 'LIVE_VALIDATION_VERSION_SUPPLEMENT_INVALID' };
  await assert.rejects(f.run([...versionArgs, ...f.extra.slice(-2), '--plan-only']), invalid);
  await assert.rejects(f.run([...selectCase(1), ...f.extra, '--plan-only']), invalid);
  f.files.integrity += '\n';
  await assert.rejects(f.planCheck(), invalid);
  const job = f.last.executions[0];
  const stages = job.receipt.cases[0].observation.stages;
  for (const [obj, key, value] of [[stages.generation, 'failureKind', 'citation_rejected'],
    [stages.final, 'status', 'failed'], [job.receipt.actualUsage, 'generationCalls', 2],
    [job.supplement.citation, 'priorPlanSha256', '0'.repeat(64)]]) {
    const original = obj[key];
    obj[key] = value;
    f.pin();
    await assert.rejects(f.planCheck(), invalid);
    obj[key] = original;
  }
  f.pin();
  const { report } = await f.planCheck();
  for (const [file, content] of f.ledger) {
    writeFileSync(file, content + 'x');
    assert.equal((await f.payCheck(report.planSha256)).report.code, 'LIVE_VALIDATION_VERSION_PREDECESSOR_UNVERIFIED');
    writeFileSync(file, content);
  }
  assert.deepEqual([f.state.credentials, f.state.transports], before);
});

test('post-integrity allocation rechecks under lock and permanently consumes an interrupted attempt', async t => {
  const f = await afterIntegrityFixture(t);
  const { report } = await f.planCheck();
  const [file, content] = f.ledger.at(-1);
  const read = f.dependencies.readCredential;
  f.dependencies.readCredential = () => { unlinkSync(file); return read(); };
  assert.equal((await f.payCheck(report.planSha256)).report.code, 'LIVE_VALIDATION_VERSION_PREDECESSOR_UNVERIFIED');
  assert.equal(existsSync(f.integritySlot + '.claim'), false);
  writeFileSync(file, content);
  f.dependencies.readCredential = read;
  f.dependencies.runLocal = async () => { throw new Error('interrupted'); };
  assert.equal((await f.payCheck(report.planSha256)).report.executions[0].status, 'BLOCKED');
  assert.equal((await f.payCheck(report.planSha256)).report.code, 'LIVE_VALIDATION_RUN_REPLAY_FORBIDDEN');
});


async function afterRefactorFixture(t) {
  const f = await afterIntegrityFixture(t);
  const { report } = await f.planCheck();
  const run = f.dependencies.runLocal;
  const rejected = structuredClone(f.last.executions[0].receipt);
  f.dependencies.runLocal = async () => rejected;
  const sixth = { ...(await f.payCheck(report.planSha256)).report, commitSha: '5'.repeat(40) };
  f.dependencies.runLocal = run;
  const pin = () => {
    f.files.afterIntegrity = JSON.stringify(sixth);
    f.dependencies.versionAfterIntegritySha256 = createHash('sha256').update(f.files.afterIntegrity).digest('hex');
  };
  pin();
  const extra = [...f.extra, '--gaming-version-after-refactor', path.join(f.dir, 'afterIntegrity')];
  const ledger = [...f.ledger, ...[path.join(f.dependencies.claimDirectory, report.planSha256 + '.claim'),
    f.integritySlot + '.claim', f.integritySlot + '.usage'].map(file => [file, readFileSync(file, 'utf8')])];
  return { ...f, sixth, pin, extra, ledger, refactorSlot: f.prefix + versionCase + '-after-refactor',
    planRefactor: () => f.run([...versionArgs, ...extra, '--plan-only']), payRefactor: digest => runVersion(f, digest, extra) };
}

test('post-refactor allocation preserves six claims and authorizes one unchanged $0.60 version check', async t => {
  const f = await afterRefactorFixture(t);
  const before = [f.state.credentials, f.state.transports];
  const { report } = await f.planRefactor();
  const job = report.executions[0];
  const prior = f.sixth.executions[0];
  assert.equal(report.code, 'LIVE_VALIDATION_PLAN_READY');
  assert.notEqual(report.planSha256, f.sixth.planSha256);
  assert.deepEqual(report.envelope, versionLimits);
  assert.deepEqual(job.caseLimits, versionLimits);
  assert.equal(job.gamingCase, versionCase);
  for (const key of ['profileHash', 'targetHash', 'tokenLimits']) assert.deepEqual(job[key], prior[key]);
  assert.deepEqual(job.supplement.afterIntegrity, {
    priorReportSha256: f.dependencies.versionAfterIntegritySha256,
    priorPlanSha256: f.sixth.planSha256,
    observed: prior.receipt.actualUsage.observedSpendMicroUsd,
    reserved: prior.receipt.actualUsage.reservedSpendMicroUsd
  });
  assert.equal(job.supplement.prCeilingMicroUsd, 5_600_000);
  const rehearsal = await f.run([...versionArgs, ...f.extra, '--offline-only', '--rehearse']);
  assert.equal(rehearsal.report.planSha256, report.planSha256);
  assert.equal(rehearsal.report.executions[0].status, 'REHEARSED');
  assert.equal(existsSync(f.refactorSlot + '.claim'), false);
  assert.equal(existsSync(f.refactorSlot + '.usage'), false);
  for (const [spend, requests] of [['600001', '4'], ['600000', '5']]) {
    const args = [...versionArgs, ...f.extra, '--authorize-plan', report.planSha256,
      '--max-spend-micro-usd', spend, '--max-provider-requests', requests, '--local-key-stdin'];
    await assert.rejects(f.run(args), { code: 'LIVE_VALIDATION_AGGREGATE_AUTHORIZATION_REQUIRED' });
  }
  assert.deepEqual([f.state.credentials, f.state.transports], before);

  f.state.lookup = true;
  const { report: executed, markdownFile } = await f.payRefactor(report.planSha256);
  const { receipt } = executed.executions[0];
  assert.equal(receipt.checks[8].status, 'PASS');
  assert.equal(receipt.actualUsage.metadataRequests, 1);
  assert.equal(receipt.actualUsage.generationCalls, 3);
  assert.equal(receipt.actualUsage.requests, 4);
  assert.equal(receipt.aggregate.committedMicroUsd, 4_200_000);
  assert.equal(receipt.aggregate.remainingMicroUsd, 1_400_000);
  assert.equal(receipt.aggregate.observedMicroUsd, prior.receipt.aggregate.observedMicroUsd + receipt.actualUsage.observedSpendMicroUsd);
  assert.equal(receipt.aggregate.reservedMicroUsd, prior.receipt.aggregate.reservedMicroUsd + receipt.actualUsage.reservedSpendMicroUsd);
  const markdown = readFileSync(markdownFile, 'utf8');
  assert.ok(markdown.includes('One-time Expert Venture verification after the evidence-first refactor. Prior plan ' + f.sixth.planSha256));
  assert.match(markdown, /5600000 microUSD/u);
  for (const [file, content] of f.ledger) assert.equal(readFileSync(file, 'utf8'), content);
  assert.equal(readFileSync(f.refactorSlot + '.claim', 'utf8'), report.planSha256);
  for (const replay of [await f.payRefactor(report.planSha256), await f.payCheck(f.sixth.planSha256)]) {
    assert.equal(replay.report.code, 'LIVE_VALIDATION_RUN_REPLAY_FORBIDDEN');
  }
  assert.deepEqual([f.state.credentials, f.state.transports], [before[0] + 1, before[1] + 4]);
  for (const replay of [await f.dispatch(selectCase(2)), await f.dispatch()]) {
    assert.equal(replay.report.code, 'LIVE_VALIDATION_RUN_REPLAY_FORBIDDEN');
  }
  assert.equal(f.state.transports, before[1] + 4);
});

test('post-refactor allocation rejects missing proof, another case, and all corrupted predecessor records before credentials', async t => {
  const f = await afterRefactorFixture(t);
  const before = [f.state.credentials, f.state.transports];
  const invalid = { code: 'LIVE_VALIDATION_VERSION_SUPPLEMENT_INVALID' };
  await assert.rejects(f.run([...versionArgs, ...f.extra.slice(-2), '--plan-only']), invalid);
  await assert.rejects(f.run([...versionArgs, ...f.extra.toSpliced(-4, 2), '--plan-only']), invalid);
  await assert.rejects(f.run([...selectCase(1), ...f.extra, '--plan-only']), invalid);
  f.files.afterIntegrity += '\n';
  await assert.rejects(f.planRefactor(), invalid);
  const job = f.sixth.executions[0];
  const stages = job.receipt.cases[0].observation.stages;
  const usage = job.receipt.actualUsage;
  for (const [obj, key, value] of [[stages.generation, 'failureKind', 'citation_rejected'],
    [stages.intake, 'status', 'failed'], [usage, 'generationCalls', 2], [usage, 'reservedSpendMicroUsd', 600_001],
    [job.receipt.checks[8], 'status', 'PASS'], [job.receipt.cleanup, 'status', 'FAIL'],
    [job.supplement.integrity, 'priorPlanSha256', '0'.repeat(64)], [job, 'targetHash', 'e'.repeat(64)]]) {
    const original = obj[key];
    obj[key] = value;
    f.pin();
    await assert.rejects(f.planRefactor(), invalid);
    obj[key] = original;
  }
  f.pin();
  const { report } = await f.planRefactor();
  assert.equal(f.ledger.length, 18);
  for (const [file, content] of f.ledger) {
    writeFileSync(file, content + 'x');
    assert.equal((await f.payRefactor(report.planSha256)).report.code, 'LIVE_VALIDATION_VERSION_PREDECESSOR_UNVERIFIED');
    writeFileSync(file, content);
  }
  assert.equal(existsSync(f.refactorSlot + '.claim'), false);
  assert.deepEqual([f.state.credentials, f.state.transports], before);
});

test('post-refactor allocation revalidates the sixth slot under lock and consumes an interrupted attempt', async t => {
  const f = await afterRefactorFixture(t);
  const { report } = await f.planRefactor();
  const before = f.state.transports;
  const [usage, content] = f.ledger.at(-1);
  const read = f.dependencies.readCredential;
  f.dependencies.readCredential = () => { unlinkSync(usage); return read(); };
  assert.equal((await f.payRefactor(report.planSha256)).report.code, 'LIVE_VALIDATION_VERSION_PREDECESSOR_UNVERIFIED');
  assert.equal(existsSync(f.refactorSlot + '.claim'), false);
  assert.equal(f.state.transports, before);
  writeFileSync(usage, content);
  f.dependencies.readCredential = read;
  f.dependencies.runLocal = async () => { throw new Error('fixture interrupted'); };
  assert.equal((await f.payRefactor(report.planSha256)).report.executions[0].status, 'BLOCKED');
  assert.equal(readFileSync(f.refactorSlot + '.claim', 'utf8'), report.planSha256);
  assert.equal((await f.payRefactor(report.planSha256)).report.code, 'LIVE_VALIDATION_RUN_REPLAY_FORBIDDEN');
  assert.equal(f.state.transports, before);
});


async function afterCitationBindingFixture(t) {
  const f = await afterRefactorFixture(t);
  const { report } = await f.planRefactor();
  const run = f.dependencies.runLocal;
  const rejected = structuredClone(f.sixth.executions[0].receipt);
  Object.assign(rejected.cases[0].observation.stages.generation, {
    failureKind: 'citation_rejected', integrityFailure: 'CITATION_NOT_FOUND'
  });
  f.dependencies.runLocal = async () => rejected;
  const seventh = { ...(await f.payRefactor(report.planSha256)).report,
    commitSha: '0cf8a08864491b60214f80e81ae6c31dbe423393' };
  f.dependencies.runLocal = run;
  const pin = () => {
    f.files.afterRefactor = JSON.stringify(seventh);
    f.dependencies.versionAfterRefactorSha256 = createHash('sha256').update(f.files.afterRefactor).digest('hex');
  };
  pin();
  const extra = [...f.extra, '--gaming-version-after-citation-binding', path.join(f.dir, 'afterRefactor')];
  const ledger = [...f.ledger, ...[path.join(f.dependencies.claimDirectory, report.planSha256 + '.claim'),
    f.refactorSlot + '.claim', f.refactorSlot + '.usage'].map(file => [file, readFileSync(file, 'utf8')])];
  return { ...f, seventh, pin, extra, ledger, citationBindingSlot: f.prefix + versionCase + '-after-citation-binding',
    planCitationBinding: () => f.run([...versionArgs, ...extra, '--plan-only']),
    payCitationBinding: digest => runVersion(f, digest, extra) };
}

test('citation-binding allocation preserves seven claims and authorizes one unchanged version check', async t => {
  const f = await afterCitationBindingFixture(t);
  const before = [f.state.credentials, f.state.transports];
  const { report } = await f.planCitationBinding();
  const [job] = report.executions;
  const [prior] = f.seventh.executions;
  assert.equal(report.code, 'LIVE_VALIDATION_PLAN_READY');
  assert.notEqual(report.planSha256, f.seventh.planSha256);
  assert.equal(report.controllerRevision, report.commitSha);
  assert.deepEqual(report.envelope, versionLimits);
  assert.deepEqual(job.caseLimits, versionLimits);
  assert.equal(job.gamingCase, versionCase);
  for (const key of ['profileHash', 'targetHash', 'tokenLimits']) assert.deepEqual(job[key], prior[key]);
  assert.deepEqual(job.supplement.afterRefactor, {
    priorReportSha256: f.dependencies.versionAfterRefactorSha256,
    priorPlanSha256: f.seventh.planSha256,
    observed: prior.receipt.actualUsage.observedSpendMicroUsd,
    reserved: prior.receipt.actualUsage.reservedSpendMicroUsd
  });
  assert.equal(job.supplement.prCeilingMicroUsd, 6_200_000);
  const rehearsal = await f.run([...versionArgs, ...f.extra, '--offline-only', '--rehearse']);
  assert.equal(rehearsal.report.planSha256, report.planSha256);
  assert.equal(rehearsal.report.executions[0].status, 'REHEARSED');
  assert.equal(existsSync(f.citationBindingSlot + '.claim'), false);
  assert.equal(existsSync(f.citationBindingSlot + '.usage'), false);
  assert.deepEqual([f.state.credentials, f.state.transports], before);

  f.state.lookup = true;
  const { report: executed, markdownFile } = await f.payCitationBinding(report.planSha256);
  const { receipt } = executed.executions[0];
  assert.equal(receipt.checks[8].status, 'PASS');
  assert.equal(receipt.actualUsage.metadataRequests, 1);
  assert.equal(receipt.actualUsage.generationCalls, 3);
  assert.equal(receipt.actualUsage.requests, 4);
  assert.equal(f.state.budgets.at(-1).maxRetries, 0);
  assert.equal(receipt.aggregate.committedMicroUsd, 4_800_000);
  assert.equal(receipt.aggregate.remainingMicroUsd, 1_400_000);
  assert.equal(receipt.aggregate.observedMicroUsd, prior.receipt.aggregate.observedMicroUsd + receipt.actualUsage.observedSpendMicroUsd);
  assert.equal(receipt.aggregate.reservedMicroUsd, prior.receipt.aggregate.reservedMicroUsd + receipt.actualUsage.reservedSpendMicroUsd);
  const markdown = readFileSync(markdownFile, 'utf8');
  assert.ok(markdown.includes(f.seventh.planSha256));
  assert.match(markdown, /6200000 microUSD/u);
  for (const [file, content] of f.ledger) assert.equal(readFileSync(file, 'utf8'), content);
  assert.equal(readFileSync(f.citationBindingSlot + '.claim', 'utf8'), report.planSha256);
  assert.equal((await f.payCitationBinding(report.planSha256)).report.code, 'LIVE_VALIDATION_RUN_REPLAY_FORBIDDEN');
  assert.equal((await f.payRefactor(f.seventh.planSha256)).report.code, 'LIVE_VALIDATION_RUN_REPLAY_FORBIDDEN');
  assert.deepEqual([f.state.credentials, f.state.transports], [before[0] + 1, before[1] + 4]);
  assert.equal((await f.dispatch(selectCase(2))).report.code, 'LIVE_VALIDATION_RUN_REPLAY_FORBIDDEN');
  assert.equal(f.state.transports, before[1] + 4);
});

test('citation-binding allocation rejects the wrong citation failure and unverifiable predecessor claims', async t => {
  const f = await afterCitationBindingFixture(t);
  const before = [f.state.credentials, f.state.transports];
  const invalid = { code: 'LIVE_VALIDATION_VERSION_SUPPLEMENT_INVALID' };
  await assert.rejects(f.run([...versionArgs, ...f.extra.toSpliced(-4, 2), '--plan-only']), invalid);
  await assert.rejects(f.run([...selectCase(1), ...f.extra, '--plan-only']), invalid);
  f.state.controller = 'f'.repeat(40);
  await assert.rejects(f.planCitationBinding(), invalid);
  f.state.controller = head;
  f.files.afterRefactor += '\n';
  await assert.rejects(f.planCitationBinding(), invalid);
  const [prior] = f.seventh.executions;
  const stage = prior.receipt.cases[0].observation.stages.generation;
  for (const [record, key, value] of [[stage, 'integrityFailure', 'CITATION_SOURCE_MISMATCH'],
    [stage, 'integrityFailure', undefined], [stage, 'failureKind', 'integrity_rejected'],
    [prior.receipt.actualUsage, 'metadataRequests', 0], [prior.supplement.afterIntegrity, 'priorPlanSha256', '0'.repeat(64)]]) {
    const original = record[key];
    record[key] = value;
    f.pin();
    await assert.rejects(f.planCitationBinding(), invalid);
    record[key] = original;
  }
  f.pin();
  const { report } = await f.planCitationBinding();
  assert.equal(f.ledger.length, 21);
  for (const [file, content] of f.ledger) {
    writeFileSync(file, content + 'x');
    assert.equal((await f.payCitationBinding(report.planSha256)).report.code, 'LIVE_VALIDATION_VERSION_PREDECESSOR_UNVERIFIED');
    writeFileSync(file, content);
  }
  assert.equal(existsSync(f.citationBindingSlot + '.claim'), false);
  assert.deepEqual([f.state.credentials, f.state.transports], before);
});

async function afterEvidenceIntegrityFixture(t) {
  const f = await afterCitationBindingFixture(t);
  const { report } = await f.planCitationBinding();
  const run = f.dependencies.runLocal;
  const rejected = structuredClone(f.seventh.executions[0].receipt);
  const { stages } = rejected.cases[0].observation;
  stages.acquisition = { status: 'passed' };
  stages.selection = { status: 'passed' };
  Object.assign(stages.generation, {
    failureKind: 'integrity_rejected', integrityFailure: 'UNSUPPORTED_CLAIM',
    citationResolution: 'RESOLVED_ASSOCIATION_WITHOUT_MARKER',
    claimCounts: { supported: 0, unsupported: 12, indeterminate: 0, notAssessed: 12,
      subjectBindingFailures: 12, citationBindingFailures: 0, coverageGaps: 1, qualifications: 'withheld',
      substantiveContentSurvived: false, rejectionReasons: ['SUBJECT_BINDING', 'COVERAGE_GAP'] }
  });
  f.dependencies.runLocal = async () => rejected;
  const historicalHead = '0b44dbe3ae57f88c560caf671415bb847aa9ab07';
  const eighth = { ...(await f.payCitationBinding(report.planSha256)).report, commitSha: historicalHead, controllerRevision: historicalHead };
  f.dependencies.runLocal = run;
  const pin = () => {
    f.files.afterCitationBinding = JSON.stringify(eighth);
    f.dependencies.versionAfterEvidenceIntegritySha256 = createHash('sha256').update(f.files.afterCitationBinding).digest('hex');
  };
  pin();
  const extra = [...f.extra, '--gaming-version-after-evidence-integrity', path.join(f.dir, 'afterCitationBinding')];
  const ledger = [...f.ledger, ...[path.join(f.dependencies.claimDirectory, report.planSha256 + '.claim'),
    f.citationBindingSlot + '.claim', f.citationBindingSlot + '.usage'].map(file => [file, readFileSync(file, 'utf8')])];
  return { ...f, eighth, pin, extra, ledger, evidenceIntegritySlot: f.prefix + versionCase + '-after-evidence-integrity',
    planEvidenceIntegrity: () => f.run([...versionArgs, ...extra, '--plan-only']),
    payEvidenceIntegrity: digest => runVersion(f, digest, extra) };
}

test('evidence-integrity allocation preserves eight claims and authorizes one unchanged version workflow', async t => {
  const f = await afterEvidenceIntegrityFixture(t);
  const before = [f.state.credentials, f.state.transports];
  const { report } = await f.planEvidenceIntegrity();
  const [job] = report.executions;
  const [prior] = f.eighth.executions;
  assert.equal(report.code, 'LIVE_VALIDATION_PLAN_READY');
  assert.notEqual(report.planSha256, f.eighth.planSha256);
  assert.equal(report.controllerRevision, report.commitSha);
  assert.deepEqual(report.envelope, versionLimits);
  assert.deepEqual(job.caseLimits, versionLimits);
  assert.equal(job.gamingCase, versionCase);
  for (const key of ['profileHash', 'targetHash', 'tokenLimits']) assert.deepEqual(job[key], prior[key]);
  assert.deepEqual(job.supplement.afterCitationBinding, {
    priorReportSha256: f.dependencies.versionAfterEvidenceIntegritySha256,
    priorPlanSha256: f.eighth.planSha256,
    observed: prior.receipt.actualUsage.observedSpendMicroUsd,
    reserved: prior.receipt.actualUsage.reservedSpendMicroUsd
  });
  assert.equal(job.supplement.prCeilingMicroUsd, 6_800_000);
  const rehearsal = await f.run([...versionArgs, ...f.extra, '--offline-only', '--rehearse']);
  assert.equal(rehearsal.report.planSha256, report.planSha256);
  assert.equal(rehearsal.report.executions[0].status, 'REHEARSED');
  assert.equal(existsSync(f.evidenceIntegritySlot + '.claim'), false);
  assert.equal(existsSync(f.evidenceIntegritySlot + '.usage'), false);
  assert.deepEqual([f.state.credentials, f.state.transports], before);

  for (const [spend, requests] of [['599999', '4'], ['600001', '4'], ['600000', '5']]) {
    await assert.rejects(f.run([...versionArgs, ...f.extra, '--authorize-plan', report.planSha256,
      '--max-spend-micro-usd', spend, '--max-provider-requests', requests, '--local-key-stdin']),
    { code: 'LIVE_VALIDATION_AGGREGATE_AUTHORIZATION_REQUIRED' });
  }
  assert.deepEqual([f.state.credentials, f.state.transports], before);

  f.state.lookup = true;
  const { report: executed, markdownFile } = await f.payEvidenceIntegrity(report.planSha256);
  const { receipt } = executed.executions[0];
  assert.equal(receipt.checks[8].status, 'PASS');
  assert.equal(receipt.actualUsage.metadataRequests, 1);
  assert.equal(receipt.actualUsage.generationCalls, 3);
  assert.equal(receipt.actualUsage.requests, 4);
  assert.equal(f.state.budgets.at(-1).maxRetries, 0);
  assert.equal(receipt.aggregate.committedMicroUsd, 5_400_000);
  assert.equal(receipt.aggregate.remainingMicroUsd, 1_400_000);
  assert.equal(receipt.aggregate.observedMicroUsd, prior.receipt.aggregate.observedMicroUsd + receipt.actualUsage.observedSpendMicroUsd);
  assert.equal(receipt.aggregate.reservedMicroUsd, prior.receipt.aggregate.reservedMicroUsd + receipt.actualUsage.reservedSpendMicroUsd);
  const markdown = readFileSync(markdownFile, 'utf8');
  assert.ok(markdown.includes(f.eighth.planSha256));
  assert.match(markdown, /6800000 microUSD/u);
  for (const [file, content] of f.ledger) assert.equal(readFileSync(file, 'utf8'), content);
  assert.equal(readFileSync(f.evidenceIntegritySlot + '.claim', 'utf8'), report.planSha256);
  assert.equal((await f.payEvidenceIntegrity(report.planSha256)).report.code, 'LIVE_VALIDATION_RUN_REPLAY_FORBIDDEN');
  assert.equal((await f.payCitationBinding(f.eighth.planSha256)).report.code, 'LIVE_VALIDATION_RUN_REPLAY_FORBIDDEN');
  assert.deepEqual([f.state.credentials, f.state.transports], [before[0] + 1, before[1] + 4]);
});

test('evidence-integrity allocation rejects a changed eighth receipt or unverified predecessor ledger', async t => {
  const f = await afterEvidenceIntegrityFixture(t);
  const before = [f.state.credentials, f.state.transports];
  const invalid = { code: 'LIVE_VALIDATION_VERSION_SUPPLEMENT_INVALID' };
  await assert.rejects(f.run([...versionArgs, ...f.extra.toSpliced(-4, 2), '--plan-only']), invalid);
  await assert.rejects(f.run([...selectCase(1), ...f.extra, '--plan-only']), invalid);
  f.state.controller = 'f'.repeat(40);
  await assert.rejects(f.planEvidenceIntegrity(), invalid);
  f.state.controller = head;
  f.files.afterCitationBinding += '\n';
  await assert.rejects(f.planEvidenceIntegrity(), invalid);
  const [prior] = f.eighth.executions;
  const { stages } = prior.receipt.cases[0].observation;
  const generation = stages.generation;
  for (const [record, key, value] of [[f.eighth, 'baseSha', 'f'.repeat(40)],
    [stages.acquisition, 'status', undefined], [stages.selection, 'status', 'failed'],
    [stages.final, 'status', 'failed'], [generation, 'failureKind', 'citation_rejected'],
    [generation, 'integrityFailure', 'CITATION_NOT_FOUND'], [generation, 'citationResolution', 'RESOLVED_VISIBLE_REFERENCE'],
    [generation.claimCounts, 'supported', 1], [generation.claimCounts, 'subjectBindingFailures', 11],
    [generation.claimCounts, 'notAssessed', 0], [generation.claimCounts, 'substantiveContentSurvived', true],
    [prior.receipt.actualUsage, 'metadataRequests', 0],
    [prior.supplement.afterRefactor, 'priorPlanSha256', '0'.repeat(64)]]) {
    const original = record[key];
    record[key] = value;
    f.pin();
    await assert.rejects(f.planEvidenceIntegrity(), invalid);
    record[key] = original;
  }
  f.pin();
  const { report } = await f.planEvidenceIntegrity();
  assert.equal(f.ledger.length, 24);
  for (const [file, content] of f.ledger) {
    writeFileSync(file, content + 'x');
    assert.equal((await f.payEvidenceIntegrity(report.planSha256)).report.code, 'LIVE_VALIDATION_VERSION_PREDECESSOR_UNVERIFIED');
    writeFileSync(file, content);
  }
  assert.equal(existsSync(f.evidenceIntegritySlot + '.claim'), false);
  assert.deepEqual([f.state.credentials, f.state.transports], before);
});

test('evidence-integrity allocation rechecks the eighth slot under lock and consumes an interrupted dispatch', async t => {
  const f = await afterEvidenceIntegrityFixture(t);
  const { report } = await f.planEvidenceIntegrity();
  const before = f.state.transports;
  const [usage, content] = f.ledger.at(-1);
  const read = f.dependencies.readCredential;
  f.dependencies.readCredential = () => { unlinkSync(usage); return read(); };
  assert.equal((await f.payEvidenceIntegrity(report.planSha256)).report.code, 'LIVE_VALIDATION_VERSION_PREDECESSOR_UNVERIFIED');
  assert.equal(existsSync(f.evidenceIntegritySlot + '.claim'), false);
  assert.equal(f.state.transports, before);
  writeFileSync(usage, content);
  f.dependencies.readCredential = read;
  f.dependencies.runLocal = async () => { throw new Error('fixture interrupted'); };
  assert.equal((await f.payEvidenceIntegrity(report.planSha256)).report.executions[0].status, 'BLOCKED');
  assert.equal(readFileSync(f.evidenceIntegritySlot + '.claim', 'utf8'), report.planSha256);
  assert.equal(existsSync(f.evidenceIntegritySlot + '.usage'), false);
  assert.equal((await f.payEvidenceIntegrity(report.planSha256)).report.code, 'LIVE_VALIDATION_RUN_REPLAY_FORBIDDEN');
  assert.equal(f.state.transports, before);
});

async function afterOverviewFixture(t) {
  const f = await afterEvidenceIntegrityFixture(t);
  const { report: plan } = await f.planEvidenceIntegrity();
  f.state.lookup = true;
  const { report: completed } = await f.payEvidenceIntegrity(plan.planSha256);
  assert.equal(completed.executions[0].receipt.status, 'PASS');
  const historicalHead = 'a8e2758aeaaf6fde5905e42cd1068c5ec7e81593';
  const ninth = { ...completed, commitSha: historicalHead, controllerRevision: historicalHead,
    executions: completed.executions.map(job => ({ ...job, receipt: { ...job.receipt, commitSha: historicalHead } })) };
  const pinNinth = () => {
    f.files.afterEvidenceIntegrity = JSON.stringify(ninth);
    f.dependencies.versionAfterOverviewSha256 = createHash('sha256').update(f.files.afterEvidenceIntegrity).digest('hex');
  };
  pinNinth();
  const extra = [...f.extra, '--gaming-version-after-overview', path.join(f.dir, 'afterEvidenceIntegrity')];
  const ninthLedger = [path.join(f.dependencies.claimDirectory, plan.planSha256 + '.claim'),
    f.evidenceIntegritySlot + '.claim', f.evidenceIntegritySlot + '.usage']
    .map(file => [file, readFileSync(file, 'utf8')]);
  return { ...f, ninth, pinNinth, extra, ninthLedger, overviewSlot: f.prefix + versionCase + '-after-overview',
    planOverview: () => f.run([...versionArgs, ...extra, '--plan-only']),
    payOverview: digest => runVersion(f, digest, extra) };
}

test('overview allocation rehearses without credentials and dispatches one unchanged Expert Venture workflow', async t => {
  const f = await afterOverviewFixture(t);
  const before = [f.state.credentials, f.state.transports, f.state.cases.length];
  const { report } = await f.planOverview();
  const [job] = report.executions;
  const [prior] = f.ninth.executions;
  assert.equal(report.code, 'LIVE_VALIDATION_PLAN_READY');
  assert.equal(report.controllerRevision, report.commitSha);
  assert.notEqual(report.planSha256, f.ninth.planSha256);
  assert.equal(report.executions.length, 1);
  assert.equal(job.gamingCase, versionCase);
  assert.deepEqual(report.envelope, versionLimits);
  assert.deepEqual(job.caseLimits, versionLimits);
  for (const key of ['profileHash', 'targetHash', 'tokenLimits']) assert.deepEqual(job[key], prior[key]);
  assert.deepEqual(job.supplement.afterEvidenceIntegrity, {
    priorReportSha256: f.dependencies.versionAfterOverviewSha256, priorPlanSha256: f.ninth.planSha256,
    observed: prior.receipt.actualUsage.observedSpendMicroUsd, reserved: prior.receipt.actualUsage.reservedSpendMicroUsd
  });
  assert.equal(job.supplement.prCeilingMicroUsd, 7_400_000);

  const rehearsal = await f.run([...versionArgs, ...f.extra, '--offline-only', '--rehearse']);
  assert.equal(rehearsal.report.planSha256, report.planSha256);
  assert.equal(rehearsal.report.executions[0].status, 'REHEARSED');
  assert.equal(existsSync(f.overviewSlot + '.claim'), false);
  assert.equal(existsSync(f.overviewSlot + '.usage'), false);
  assert.deepEqual([f.state.credentials, f.state.transports, f.state.cases.length], before);

  const result = await f.payOverview(report.planSha256);
  const { receipt } = result.report.executions[0];
  assert.equal(receipt.checks[8].status, 'PASS');
  const markdown = readFileSync(result.markdownFile, 'utf8');
  assert.match(markdown, /One-time Expert Venture check 9\. Guide completeness requires a separate private verdict/u);
  assert.doesNotMatch(markdown, /Operator-only synthetic answer/u);
  assert.equal(receipt.actualUsage.requests, 4);
  assert.equal(receipt.actualUsage.metadataRequests, 1);
  assert.equal(receipt.actualUsage.generationCalls, 3);
  assert.equal(receipt.actualUsage.auditCalls, 0);
  assert.equal(f.state.budgets.at(-1).maxRetries, 0);
  assert.equal(receipt.aggregate.committedMicroUsd, 6_000_000);
  assert.equal(receipt.aggregate.remainingMicroUsd, 1_400_000);
  assert.equal(receipt.aggregate.observedMicroUsd, prior.receipt.aggregate.observedMicroUsd + receipt.actualUsage.observedSpendMicroUsd);
  assert.equal(receipt.aggregate.reservedMicroUsd, prior.receipt.aggregate.reservedMicroUsd + receipt.actualUsage.reservedSpendMicroUsd);
  assert.equal(readFileSync(f.overviewSlot + '.claim', 'utf8'), report.planSha256);
  for (const [file, content] of [...f.ledger, ...f.ninthLedger]) assert.equal(readFileSync(file, 'utf8'), content);
  assert.equal((await f.payOverview(report.planSha256)).report.code, 'LIVE_VALIDATION_RUN_REPLAY_FORBIDDEN');
  assert.equal((await f.payEvidenceIntegrity(f.ninth.planSha256)).report.code, 'LIVE_VALIDATION_RUN_REPLAY_FORBIDDEN');
  assert.deepEqual([f.state.credentials, f.state.transports, f.state.cases.length], [before[0] + 1, before[1] + 4, before[2] + 1]);
});

test('overview allocation requires the exact successful ninth receipt and its intact ledger before dispatch', async t => {
  const f = await afterOverviewFixture(t);
  const before = [f.state.credentials, f.state.transports];
  const invalid = { code: 'LIVE_VALIDATION_VERSION_SUPPLEMENT_INVALID' };
  await assert.rejects(f.run([...versionArgs, ...f.extra.toSpliced(-4, 2), '--plan-only']), invalid);
  await assert.rejects(f.run([...selectCase(1), ...f.extra, '--plan-only']), invalid);
  f.files.afterEvidenceIntegrity += '\n';
  await assert.rejects(f.planOverview(), invalid);
  const [prior] = f.ninth.executions;
  const { observation } = prior.receipt.cases[0];
  const { stages } = observation;
  for (const [record, key, value] of [[f.ninth, 'baseSha', 'f'.repeat(40)],
    [prior, 'status', 'FAILED'], [prior.receipt.checks[8], 'status', 'FAIL'],
    [observation, 'reason', 'GENERATION_UNAVAILABLE'],
    [stages.acquisition, 'status', 'failed'], [stages.final, 'status', 'not_run'], [stages.generation, 'status', 'failed'],
    [prior.receipt.actualUsage, 'requests', 5], [prior.receipt.actualUsage, 'auditCalls', 1],
    [prior.supplement.afterCitationBinding, 'priorPlanSha256', '0'.repeat(64)]]) {
    const original = record[key];
    record[key] = value;
    f.pinNinth();
    await assert.rejects(f.planOverview(), invalid);
    record[key] = original;
  }
  f.pinNinth();

  const { report } = await f.planOverview();
  assert.equal(f.ninthLedger.length, 3);
  for (const [file, content] of f.ninthLedger) {
    writeFileSync(file, content + 'x');
    assert.equal((await f.payOverview(report.planSha256)).report.code, 'LIVE_VALIDATION_VERSION_PREDECESSOR_UNVERIFIED');
    writeFileSync(file, content);
  }
  const [usage, content] = f.ninthLedger.at(-1);
  const read = f.dependencies.readCredential;
  f.dependencies.readCredential = () => { unlinkSync(usage); return read(); };
  assert.equal((await f.payOverview(report.planSha256)).report.code, 'LIVE_VALIDATION_VERSION_PREDECESSOR_UNVERIFIED');
  writeFileSync(usage, content);
  assert.equal(existsSync(f.overviewSlot + '.claim'), false);
  assert.equal(existsSync(f.overviewSlot + '.usage'), false);
  assert.deepEqual([f.state.credentials, f.state.transports], [before[0] + 1, before[1]]);
});

test('version case binds only the exact original question, both official leads and a single $0.60 authorization', async t => {
  const f = fixture(t, undefined, { hosted: false, probeIsolation: true });
  const { report } = await f.run([...versionArgs, '--plan-only']);
  assert.deepEqual(report.envelope, versionLimits);
  assert.deepEqual(report.executions[0].caseLimits, versionLimits);
  assert.equal(report.executions[0].profileHash, validationHash({ ...suite, profiles: [versionProfile] }));
  assert.equal(f.state.credentials, 0);
  await assert.rejects(() => f.authorize(report.planSha256, versionArgs), { code: 'LIVE_VALIDATION_AGGREGATE_AUTHORIZATION_REQUIRED' });
  assert.equal(f.state.credentials, 0);
  f.state.lookup = true;
  const result = await runVersion(f, report.planSha256);
  const [job] = result.report.executions;
  assert.equal(job.status, 'PASS', job.code);
  assert.equal(job.receipt.checks[8].status, 'PASS');
  assert.match(readFileSync(result.markdownFile, 'utf8'), /9\. Version applicability and visible currentness warning \*\*PASS\*\*/u);
  assert.deepEqual(job.receipt.caseLimits, versionLimits);
  assert.equal(job.receipt.aggregate.committedMicroUsd, 600_000);
  assert.equal(f.state.budgets[0].maxRetries, 0);
  assert.equal(f.state.transports, 4);
  assert.deepEqual(f.state.models, models);
  assert.equal(f.state.cases.length, 1);
  const [{ query }] = f.state.cases;
  assert.equal(query.question, 'Tell me more about these expert venture mode in Star Wars Zero Republic 8.0');
  assert.equal(query.game, 'Star Wars: The Old Republic');
  assert.equal(query.version, '8.0');
  assert.equal(query.storagePolicy, 'transient_only');
  assert.equal(query.semanticAssistance.topic, 'Expert Venture');
  assert.equal(query.semanticAssistance.evidenceNeed, 'required');
  assert.deepEqual(versionProfile.input.candidateUrls, [
    'https://www.swtor.com/info/news/game-update-8-0-features-difficulty-modes-and-two-new-ventures/',
    'https://www.swtor.com/patchnotes/game-update-8-0-masters-of-the-force/'
  ]);
  for (const other of [selectCase(2), []]) {
    const blocked = await f.dispatch(other);
    assert.equal(blocked.report.executions[0].code, 'LIVE_VALIDATION_RUN_REPLAY_FORBIDDEN');
    assert.equal(f.state.transports, 4);
  }
});

test('standalone version evidence requires a visible warning, scoped decision and two verified sources', async t => {
  for (const mutate of [trace => { trace.freshnessStatus = 'current'; }, trace => { trace.applicabilityStatus = 'verified_current'; },
    trace => { delete trace.freshnessStatus; }, trace => { delete trace.applicabilityStatus; },
    trace => { trace.scopedNotice = 'Missing notice for 8.0'; },
    trace => { trace.effectivePatch = '7.0'; }, trace => { trace.acquisition[1].identity = 'unverified'; }]) {
    const f = fixture(t, mutate, { hosted: false });
    const { report } = await f.run([...versionArgs, '--plan-only']);
    const result = await runVersion(f, report.planSha256);
    assert.equal(result.report.executions[0].code, 'LIVE_VALIDATION_SEMANTIC_EVIDENCE_INVALID');
    assert.match(readFileSync(result.markdownFile, 'utf8'), /9\. Version applicability and visible currentness warning \*\*FAIL\*\*/u);
  }
});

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

test('cancellation while the semantic child closes withholds acceptance and preserves completed case evidence', async t => {
  const abort = new AbortController();
  const f = fixture(t, undefined, { hosted: false, signal: abort.signal });
  f.state.onClose = () => abort.abort();
  const { report } = await f.dispatch(selectCase(1));
  const { receipt } = report.executions[0];
  assert.equal(receipt.status, 'BLOCKED');
  assert.equal(receipt.code, 'LIVE_VALIDATION_LOCAL_CANCELLED');
  assert.equal(receipt.cleanup.status, 'PASS');
  assert.equal(receipt.cases[0].status, 'PASS');
  assert.equal(receipt.checks[4].status, 'PASS');
  assert.equal(receipt.actualUsage.generationCalls, 3);
  assert.equal(readFileSync(caseMarker(f.dir, suite.profiles[1]), 'utf8'), report.planSha256);
});

test('semantic cleanup fails without a confirmed stop even when all other cleanup completes', async t => {
  const f = fixture(t, undefined, { hosted: false });
  f.state.intercept = (url, init) => url.pathname === '/stop' ? Response.json({ stopped: false }) : fetch(url, init);
  const { report, markdownFile } = await f.dispatch(selectCase(2));
  const { receipt } = report.executions[0];
  assert.equal(receipt.status, 'BLOCKED');
  assert.equal(receipt.code, 'LIVE_VALIDATION_LOCAL_CLEANUP_FAILED');
  assert.deepEqual(receipt.cleanup, { status: 'FAIL', stopped: false, processClosed: true, listenerClosed: true, scratchRemoved: true });
  assert.match(readFileSync(markdownFile, 'utf8'), /Cleanup \*\*FAIL\*\*/u);
});

for (const failure of ['USAGE_WRITE', 'USAGE_READBACK', 'LOCK_RELEASE']) {
  test('a post-run ' + failure + ' failure blocks acceptance without discarding the completed receipt', async t => {
    const f = fixture(t, undefined, { hosted: false });
    const prefix = path.join(f.dir, 'claims', 'gaming-1627-');
    const entry = suite.profiles[1];
    f.state.onClose = () => {
      // Only the throwaway fixture claim directory is affected.
      if (failure === 'USAGE_WRITE') writeFileSync(prefix + entry.id + '.usage', 'occupied', { flag: 'wx' });
      if (failure === 'USAGE_READBACK') {
        writeFileSync(caseMarker(f.dir, suite.profiles[0]), 'fixture', { flag: 'wx' });
        writeFileSync(prefix + suite.profiles[0].id + '.usage', 'invalid', { flag: 'wx' });
      }
      if (failure === 'LOCK_RELEASE') unlinkSync(prefix + 'active');
    };
    const { report, jsonFile, markdownFile } = await f.dispatch(selectCase(1));
    const job = report.executions[0];
    const expected = 'LIVE_VALIDATION_GAMING_' + failure + '_FAILED';
    assert.equal(report.code, expected);
    assert.equal(job.status, 'BLOCKED');
    assert.deepEqual(job.receipt.accountingFailures, [expected]);
    assert.equal(job.receipt.status, 'PASS');
    assert.equal(job.receipt.cases[0].status, 'PASS');
    assert.equal(job.receipt.actualUsage.generationCalls, 3);
    assert.deepEqual(JSON.parse(readFileSync(jsonFile, 'utf8')).executions[0].receipt.actualUsage,
      JSON.parse(JSON.stringify(job.receipt.actualUsage)));
    assert.ok(readFileSync(markdownFile, 'utf8').includes(expected));
    assert.equal(readFileSync(caseMarker(f.dir, entry), 'utf8'), report.planSha256);
    assert.equal(existsSync(path.join(f.dir, 'claims', report.planSha256 + '.claim')), true);
    assert.equal((await f.dispatch(selectCase(1))).report.code, 'LIVE_VALIDATION_RUN_REPLAY_FORBIDDEN');
    assert.equal(f.state.transports, 3);
  });
}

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
  assert.match(readFileSync(final.markdownFile, 'utf8'), /8\. Hosted MCP delivery \*\*PASS\*\*/u);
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
