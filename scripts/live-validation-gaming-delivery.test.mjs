import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import test from 'node:test';
import gamingContract from '../packages/protocol/schemas/v1/tools/arcanos-gaming/contract.schema.json' with { type: 'json' };
import { canonicalLiveValidationJson, validationHash } from './live-validation-bootstrap.mjs';
import { LIVE_VALIDATION_SEMANTIC_LIMITS } from './live-validation-budget.mjs';
import { gamingHostKeyDigest, verifyGamingDelivery } from './live-validation-gaming-delivery.mjs';
import { readLiveValidationProfiles } from './live-validation-profiles.mjs';

const keys = generateKeyPairSync('ed25519');
const publicKey = keys.publicKey.export({ type: 'spki', format: 'pem' });
const code = 'LIVE_VALIDATION_GAMING_DELIVERY_INVALID';
const denied = action => assert.throws(action, { code, message: code });
const suite = readLiveValidationProfiles(import.meta.dirname + '/..', 'gaming-semantic-v2');
const commitSha = 'a'.repeat(40);
const planSha256 = 'b'.repeat(64);

function fixture() {
  const cases = suite.profiles.map(({ id, input }) => {
    const sources = input.candidateUrls.map((url, index) => ({ index: index + 1, url }));
    const response = sources.length ? sources.map(({ index }) => `Synthetic **cited** step. [${index}]`).join('\n') : 'Synthetic next step.';
    return { caseId: id, query: structuredClone(input.query), mcpResponse: response, displayedResponse: response,
      mcpSources: sources, displayedSources: structuredClone(sources) };
  });
  const runId = 'fixture-run';
  const deploymentId = 'fixture-deployment';
  const receipt = { status: 'PASS', scope: 'LOCAL_LIVE_OPENAI', profile: 'gaming-semantic-v2', commitSha,
    profileHash: validationHash(suite), runtimeIdentity: { target: 'local', sourceCommit: commitSha, deploymentId },
    cleanup: { status: 'PASS', stopped: true },
    actualUsage: { runId, requests: 14, generationCalls: 10, providerCalls: 10, observedSpendMicroUsd: 970_000,
      reservedSpendMicroUsd: 2_000_000, workflows: 4, metadataRequests: 4, auditCalls: 0 },
    cases: cases.map(({ caseId, mcpResponse: response, mcpSources: sources }) =>
      ({ caseId, status: 'PASS', deliveryHash: validationHash({ response, sources }) })),
    checks: Array.from({ length: 8 }, (_, index) => ({ check: index + 1, status: index === 7 ? 'BLOCKED' : 'PASS' })) };
  const report = { commitSha, planSha256, currentHead: 'CURRENT', code: 'LIVE_VALIDATION_EXECUTION_COMPLETE',
    target: 'local', envelope: LIVE_VALIDATION_SEMANTIC_LIMITS, offline: [{ status: 'PASS' }],
    executions: [{ target: 'local', profile: 'gaming-semantic-v2', status: 'PASS', hostKeyDigest: gamingHostKeyDigest(publicKey),
      profileHash: validationHash(suite), receipt }] };
  const capture = { version: 1, surface: 'chatgpt-hosted', path: '/chatgpt/gaming/mcp', authenticated: true,
    existingConnection: true, commitSha, planSha256, reportSha256: validationHash(report), runId, deploymentId,
    tools: Object.keys(gamingContract.tools), extraProviderRequests: 0, extraSpendMicroUsd: 0, negativeReplaysDelivered: false, cases };
  const signed = () => ({ capture,
    signature: sign(null, Buffer.from(canonicalLiveValidationJson(capture)), keys.privateKey).toString('base64') });
  const check = overrides => verifyGamingDelivery({ publicKey, signed: signed(), report, suite, planSha256, commitSha, ...overrides });
  return { report, receipt, capture, signed, check };
}

test('the key digest binds only a single public Ed25519 SPKI, independent of PEM line endings', () => {
  const digest = createHash('sha256').update(keys.publicKey.export({ format: 'der', type: 'spki' })).digest('hex');
  assert.equal(gamingHostKeyDigest(publicKey.replaceAll('\n', '\r\n')), digest);
  for (const key of [publicKey + publicKey, 'malformed', keys.privateKey.export({ type: 'pkcs8', format: 'pem' }),
    generateKeyPairSync('x25519').publicKey.export({ type: 'spki', format: 'pem' })]) denied(() => gamingHostKeyDigest(key));
});

test('only a signed capture for the same approved report can produce a sanitized check 8 verdict', () => {
  const { report, receipt, signed, check, capture } = fixture();
  assert.deepEqual(check(), { check: 8, status: 'PASS' });
  assert.equal(receipt.checks[7].status, 'BLOCKED');
  const prior = signed();
  denied(() => check({ publicKey: generateKeyPairSync('ed25519').publicKey.export({ type: 'spki', format: 'pem' }) }));
  denied(() => check({ signed: { ...prior, signature: prior.signature.slice(0, -2) } }));
  denied(() => check({ commitSha: 'c'.repeat(40) }));
  denied(() => check({ planSha256: 'd'.repeat(64) }));
  prior.capture.tools.reverse();
  denied(() => check({ signed: prior }));
  report.executions.push({ profile: 'cross-domain-regression', status: 'NOT_SUPPORTED', reason: 'PROVIDER_FREE_PROFILE_ONLY' });
  denied(() => check());
  capture.reportSha256 = validationHash(report);
  assert.deepEqual(check(), { check: 8, status: 'PASS' });
});

test('even newly signed captures must show all tools, exact queries, delivery, citations and zero extra spend', () => {
  for (const alter of [
    c => { c.path = '/acceptance'; }, c => { c.surface = 'loopback'; }, c => { c.authenticated = false; },
    c => { c.existingConnection = false; }, c => { c.tools[1] = c.tools[0]; }, c => c.tools.pop(),
    c => { c.runId = 'other'; }, c => { c.deploymentId = 'other'; }, c => { c.negativeReplaysDelivered = true; },
    c => { c.extraProviderRequests = 1; }, c => { c.extraSpendMicroUsd = 1; }, c => c.cases.reverse(), c => c.cases.pop(),
    c => { c.cases[0].query.semanticAssistance.interpretation = 'Other'; },
    c => { c.cases[1].displayedResponse += ' '; }, c => { c.cases[2].mcpResponse += ' '; },
    c => { c.cases[3].query.spoilerTolerance = 'full'; }, c => c.cases[0].displayedSources.reverse(),
    c => { c.cases[1].mcpSources[0].url = c.cases[0].mcpSources[0].url; },
    c => { c.cases[2].mcpResponse = c.cases[2].displayedResponse = 'Matching substitute text. [1]'; },
    c => { c.unexpected = 'private text'; }
  ]) {
    const { check, capture } = fixture();
    alter(capture);
    denied(() => check());
  }
});

test('out-of-range citations fail even with matching delivery and report hashes and a fresh signature', () => {
  const { check, capture, receipt, report } = fixture();
  assert.deepEqual(check(), { check: 8, status: 'PASS' });
  const item = capture.cases[0];
  const sources = item.mcpSources;
  const response = 'Synthetic cited step. [' + (sources.length + 1) + ']';
  item.mcpResponse = item.displayedResponse = response;
  receipt.cases[0].deliveryHash = validationHash({ response, sources });
  capture.reportSha256 = validationHash(report);
  denied(() => check());
});

test('signed acknowledgements cannot upgrade a failed, over-budget or incomplete run', () => {
  for (const alter of [
    (r, report) => { report.executions[0].hostKeyDigest = 'e'.repeat(64); },
    (r, report) => { delete report.offline; }, (r, report) => { delete report.envelope; },
    (r, report) => { report.offline[0].status = 'FAILED'; }, (r, report) => { report.target = 'railway'; },
    (r, report) => { report.currentHead = 'MOVED'; }, (r, report) => report.executions.push(report.executions[0]),
    r => { r.scope = 'LOCAL_PROVIDER_FREE_REHEARSAL'; }, r => { r.cleanup.stopped = false; },
    r => { r.checks[2].status = 'BLOCKED'; }, r => { r.cases[1].status = 'FAILED'; },
    r => { r.actualUsage.generationCalls++; }, r => { r.actualUsage.requests++; },
    r => { r.actualUsage.reservedSpendMicroUsd++; }, r => { r.actualUsage.observedSpendMicroUsd = 2_000_001; }
  ]) {
    const { report, receipt, check, capture } = fixture();
    alter(receipt, report);
    capture.reportSha256 = validationHash(report);
    denied(() => check());
  }
});
