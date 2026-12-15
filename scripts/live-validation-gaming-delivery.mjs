/** Offline verification of a separately attested hosted delivery. No dispatch or signing. */
import { createHash, createPublicKey, verify } from 'node:crypto';
import gamingContract from '../packages/protocol/schemas/v1/tools/arcanos-gaming/contract.schema.json' with { type: 'json' };
import { canonicalLiveValidationJson, LiveValidationBootstrapError, validationHash } from './live-validation-bootstrap.mjs';
import { LIVE_VALIDATION_SEMANTIC_LIMITS, LIVE_VALIDATION_SEMANTIC_PROFILE } from './live-validation-budget.mjs';
import { isSemanticLiveValidationSuite } from './live-validation-profiles.mjs';
import { extractLivePreviewNumericCitations, livePreviewSourceReferencesAbsent } from './live-pr-preview-verifier.mjs';

const invalid = () => new LiveValidationBootstrapError('LIVE_VALIDATION_GAMING_DELIVERY_INVALID');
const requireProof = value => { if (!value) throw invalid(); };
const exact = (value, keys) => value && typeof value === 'object' && !Array.isArray(value)
  && Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));

function hostKey(pem) {
  try {
    requireProof(typeof pem === 'string' && pem.length <= 1_024 && pem.startsWith('-----BEGIN PUBLIC KEY-----'));
    const key = createPublicKey(pem);
    requireProof(key.asymmetricKeyType === 'ed25519'
      && key.export({ format: 'pem', type: 'spki' }).trim() === pem.replaceAll('\r\n', '\n').trim());
    return key;
  } catch { throw invalid(); }
}

export function gamingHostKeyDigest(pem) {
  return createHash('sha256').update(hostKey(pem).export({ format: 'der', type: 'spki' })).digest('hex');
}

function verifyCase(observed, approved, entry) {
  requireProof(exact(observed, ['caseId', 'query', 'mcpResponse', 'displayedResponse', 'mcpSources', 'displayedSources'])
    && observed.caseId === entry.id && approved.caseId === entry.id && approved.status === 'PASS'
    && validationHash(observed.query) === validationHash(entry.input.query));
  const { mcpResponse: response, mcpSources: sources } = observed;
  requireProof(typeof response === 'string' && response.trim() && response.length <= 65_536 && response.isWellFormed()
    && response === observed.displayedResponse && Array.isArray(sources) && sources.length <= 8
    && validationHash(sources) === validationHash(observed.displayedSources)
    && validationHash({ response, sources }) === approved.deliveryHash);
  if (!entry.input.candidateUrls.length) {
    requireProof(!sources.length && livePreviewSourceReferencesAbsent(response));
    return;
  }
  const indices = extractLivePreviewNumericCitations(response);
  requireProof(indices.length > 0 && indices.length <= 128 && indices.every(index => sources[index - 1]?.index === index)
    && sources.every((source, index) => exact(source, ['index', 'url']) && source.index === index + 1
      && entry.input.candidateUrls.includes(source.url)));
}

/** The caller pins the trusted operator key in the approved plan before execution. */
export function verifyGamingDelivery(options) {
  try {
    const { publicKey, signed, report, suite, planSha256, commitSha } = options;
    requireProof(Buffer.byteLength(canonicalLiveValidationJson(signed)) <= 2_097_152 && exact(signed, ['capture', 'signature']));
    const { capture, signature } = signed;
    requireProof(typeof signature === 'string' && signature.length === 88);
    const bytes = Buffer.from(signature, 'base64');
    requireProof(bytes.length === 64 && bytes.toString('base64') === signature
      && verify(null, Buffer.from(canonicalLiveValidationJson(capture)), hostKey(publicKey), bytes));

    requireProof(exact(capture, ['version', 'surface', 'path', 'authenticated', 'existingConnection', 'commitSha',
      'planSha256', 'reportSha256', 'runId', 'deploymentId', 'tools', 'extraProviderRequests', 'extraSpendMicroUsd',
      'negativeReplaysDelivered', 'cases']) && capture.version === 1 && capture.surface === 'chatgpt-hosted'
      && capture.path === '/chatgpt/gaming/mcp' && capture.authenticated === true && capture.existingConnection === true
      && capture.extraProviderRequests === 0 && capture.extraSpendMicroUsd === 0 && capture.negativeReplaysDelivered === false
      && Array.isArray(capture.tools) && capture.tools.length === 8
      && Object.keys(gamingContract.tools).every(name => capture.tools.includes(name)));
    requireProof(isSemanticLiveValidationSuite(suite) && capture.reportSha256 === validationHash(report)
      && typeof planSha256 === 'string' && /^[a-f0-9]{64}$/u.test(planSha256)
      && typeof commitSha === 'string' && /^[a-f0-9]{40}$/u.test(commitSha)
      && capture.planSha256 === planSha256 && report.planSha256 === planSha256
      && capture.commitSha === commitSha && report.commitSha === commitSha
      && report.currentHead === 'CURRENT' && report.code === 'LIVE_VALIDATION_EXECUTION_COMPLETE'
      && report.target === 'local' && validationHash(report.envelope) === validationHash(LIVE_VALIDATION_SEMANTIC_LIMITS)
      && report.offline.some(gate => gate.status === 'PASS')
      && report.offline.every(gate => gate.status === 'PASS' || gate.status === 'NOT_RUN' && gate.optional === true));
    const paid = report.executions.filter(job => job.profile === LIVE_VALIDATION_SEMANTIC_PROFILE);
    requireProof(paid.length === 1 && paid[0].status === 'PASS' && paid[0].hostKeyDigest === gamingHostKeyDigest(publicKey)
      && paid[0].target === 'local' && paid[0].profileHash === validationHash(suite)
      && paid[0].receipt.profile === LIVE_VALIDATION_SEMANTIC_PROFILE
      && paid[0].receipt.commitSha === commitSha && paid[0].receipt.profileHash === validationHash(suite)
      && report.executions.every(job => job === paid[0]
        || job.status === 'NOT_SUPPORTED' && job.reason === 'PROVIDER_FREE_PROFILE_ONLY' && !job.receipt));
    const { status, scope, runtimeIdentity, cleanup, actualUsage, cases, checks } = paid[0].receipt;
    requireProof(status === 'PASS' && scope === 'LOCAL_LIVE_OPENAI' && cleanup.status === 'PASS' && cleanup.stopped === true
      && runtimeIdentity.target === 'local' && runtimeIdentity.sourceCommit === commitSha && runtimeIdentity.deploymentId === capture.deploymentId
      && actualUsage.runId === capture.runId && [capture.deploymentId, capture.runId].every(id =>
        typeof id === 'string' && /^[A-Za-z0-9_-]{1,128}$/u.test(id)));
    const { requests, providerCalls, generationCalls, observedSpendMicroUsd, reservedSpendMicroUsd } = actualUsage;
    requireProof(providerCalls === 10 && generationCalls === 10 && Number.isSafeInteger(requests)
      && actualUsage.auditCalls === 0 && actualUsage.workflows === suite.profiles.length
      && actualUsage.metadataRequests === requests - providerCalls
      && requests >= providerCalls && requests <= LIVE_VALIDATION_SEMANTIC_LIMITS.maxRequests
      && Number.isSafeInteger(observedSpendMicroUsd) && Number.isSafeInteger(reservedSpendMicroUsd)
      && observedSpendMicroUsd >= 0 && observedSpendMicroUsd <= reservedSpendMicroUsd
      && reservedSpendMicroUsd > 0 && reservedSpendMicroUsd <= LIVE_VALIDATION_SEMANTIC_LIMITS.maxSpendMicroUsd);
    requireProof(Array.isArray(checks) && checks.length === 8 && checks.every((item, index) =>
      item.check === index + 1 && item.status === (index === 7 ? 'BLOCKED' : 'PASS'))
      && Array.isArray(cases) && cases.length === suite.profiles.length
      && Array.isArray(capture.cases) && capture.cases.length === cases.length);
    suite.profiles.forEach((entry, index) => verifyCase(capture.cases[index], cases[index], entry));
    return { check: 8, status: 'PASS' };
  } catch { throw invalid(); }
}
