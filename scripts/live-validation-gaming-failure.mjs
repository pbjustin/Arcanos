/** Private observations only. Never grant profile success or change the delivered answer. */
import { createHash } from 'node:crypto';
import { canonicalLiveValidationJson, validationHash } from './live-validation-bootstrap.mjs';
import { LIVE_VALIDATION_CONVERSATIONAL_CASE, LIVE_VALIDATION_SEMANTIC_CASES } from './live-validation-budget.mjs';
import { containsPrivilegedFailureWording } from './live-validation-core-policy.mjs';

const sha256 = value => createHash('sha256').update(value, 'utf8').digest('hex');
const hash = value => typeof value === 'string' && /^[a-f0-9]{64}$/u.test(value);
const reasons = new Set(['COVERED', 'DISCLAIMER', 'UNSUPPORTED_PATCH', 'NO_SUPPORT', 'CITATION_MISMATCH',
  'OBJECTIVE_MISMATCH', 'ACTION_MISMATCH', 'MISSING_RESTRICTION', 'RESTRICTION_MISMATCH',
  'UNSUPPORTED_CLAIM', 'UNSUPPORTED_LOCATION', 'MISSING_CLAIM']);
const stages = ['generated', 'honestyFiltered', 'evaluated'];
const decisions = ['generatedRequirements', 'honestyFilteredRequirements', 'requirements'];
const exact = (item, keys) => item && Object.getPrototypeOf(item) === Object.prototype
  && Object.keys(item).length === keys.length && keys.every(key => Object.hasOwn(item, key));

export function isGamingFailureCase(id) {
  return LIVE_VALIDATION_SEMANTIC_CASES.includes(id) && id !== LIVE_VALIDATION_CONVERSATIONAL_CASE;
}

/** Apply the Core wording guard and check privileged data even on the controller side. */
export function gamingFailureTextFilter(entry, secrets, sanitize = text => text) {
  const normalize = text => text.normalize('NFKC').toLowerCase().replace(/[“”]/gu, '"').replace(/[‘’]/gu, "'");
  const unformat = text => text.replace(/[*_\x60]/gu, '');
  const blocked = [...secrets, entry.input.query.question, entry.input.query.semanticAssistance.interpretation]
    .map(text => unformat(normalize(text)).replace(/\s+/gu, ' '));
  const sensitive = /\b(?:bearer\s+|sk-[\w-]{6}|(?:authorization|cookie|password|secret|session(?:[\s_-]*id)?|api[\s_-]*key|token)["']?\s*[:=]|(?:postgres(?:ql)?|mysql|mongodb|redis):\/\/)|private key---|@\S+\.\S+/u;
  return text => {
    if (typeof text !== 'string' || !text.trim() || text.length > 4_096 || !text.isWellFormed()) return false;
    const normalized = normalize(text);
    const plain = unformat(normalized);
    const joined = plain.replace(/\s+/gu, ' ');
    return !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\p{Cf}]/u.test(plain)
      && !containsPrivilegedFailureWording(plain) && !blocked.some(secret => joined.includes(secret))
      && !/\bchain[-\s]+of[-\s]+thought\b|<\|?(?:think|analysis|reasoning|developer|system)\b|^\s*#{0,6}\s*(?:analysis|reasoning|scratchpad|system|developer)\s*(?::|$)/mu.test(plain)
      && !/[{,]\s*["'](?:role|messages|choices|analysis|reasoning|outputtext)["']\s*:/u.test(plain)
      && !sensitive.test(normalized) && !sensitive.test(plain)
      && sanitize(text) === text;
  };
}

/** Stop at the same completed, grounded coverage rejection on both sides of the authenticated pipe. */
function eligible(entry, observation, evidence, ledger, identity) {
  const result = evidence?.result;
  const generation = ledger?.stages?.filter(stage => stage.stage === 'generation');
  return isGamingFailureCase(entry.id) && ledger?.counts?.pendingRequests === 0 && generation?.length === 3
    && generation.every(stage => stage.caseId === entry.id && stage.outcome === 'completed')
    && observation?.schemaVersion === 2 && observation.reason === 'INVALID_GENERATED_ANSWER'
    && observation.outcome !== 'accepted' && observation.presentation === null
    && observation.coverage?.satisfied === false && observation.coverage.assessmentStatus === 'assessed'
    && observation.coverage.missingCount === 0 && observation.selectedEvidenceCount > 0
    && ['acquisition', 'selection', 'generation', 'intake', 'reasoning', 'final']
      .every(stage => observation.stages?.[stage]?.status === 'passed')
    && evidence?.identity?.sourceCommit === identity.sourceCommit && evidence.identity.approvedSourceCommit === identity.sourceCommit
    && evidence.identity.deploymentId === identity.deploymentId && evidence.identity.moduleId === 'gaming'
    && evidence.caseId === entry.caseId && evidence.stages?.source_validation === 'passed'
    && evidence.stages.source_acquisition === 'passed' && evidence.stages.delivery === 'rejected'
    && result?.ok === true && result.answerPresent === true && result.grounding?.status === 'grounded'
    && result.acceptedAnswer === false && result.fallback === false && result.incomplete === false && result.dryRun === false;
}

/** Check acquisition provenance in the runtime, then omit raw trace, prompts, URLs and provider data. */
export function captureGamingFailure(moduleResult, context) {
  const { entry, isSafeText } = context;
  const { privateSemantic: trace, failureEvidence, result } = moduleResult;
  const outcome = trace?.outcome;
  const response = result?.data?.response;
  if (moduleResult.accepted !== false || moduleResult.privateAnswer !== undefined || trace?.accepted !== false
    || trace.caseId !== entry.id || trace.question !== entry.input.query.question || trace.game !== entry.input.query.game
    || outcome?.status !== 503 || outcome.reason !== 'INVALID_GENERATED_ANSWER' || outcome.nextAction !== 'stop'
    || outcome.clearDecision !== 'accept' || outcome.evidenceSelected !== true || outcome.coverageSatisfied !== false
    || outcome.accepted !== false || typeof response !== 'string'
    || failureEvidence?.stages?.evaluated?.sha256 !== sha256(response)
    || failureEvidence.stages.evaluated.length !== response.length || !Array.isArray(trace.records)) return null;
  const selected = [];
  for (const record of trace.records) {
    const { recordId, citation, contentHash, text, textHash, publicUrl } = record;
    if (record.identity !== 'verified' || record.compatibility !== 'verified' || record.revisionId !== contentHash
      || !recordId.startsWith(record.sourceId + ':') || !Array.isArray(record.requirements)
      || failureEvidence.requirements.some(row => row.evidenceIds.includes(recordId) !== record.requirements.includes(row.requirement))
      || !entry.input.candidateUrls.includes(publicUrl) || typeof text !== 'string' || textHash !== sha256(text)
      || !trace.acquisition?.some(item => item.candidateId === record.sourceId && item.contentHash === contentHash
        && item.url === publicUrl && hash(item.acquiredTextHash) && item.reasonCodes?.includes('VALIDATED_RELEVANT_CONTENT'))) return null;
    selected.push({ recordId, citation, contentHash, documentUrlSha256: sha256(publicUrl),
      passage: { sha256: textHash, length: text.length, ...(isSafeText(text) ? { visibleText: text } : {}) } });
  }
  return projectGamingFailure({ selected, failureEvidence }, context);
}

/** Validate a closed, bounded representation twice, including after transport and before writing. */
export function projectGamingFailure(value, { entry, observation, evidence, ledger, identity, isSafeText }) {
  if (!eligible(entry, observation, evidence, ledger, identity)) return null;
  const projected = JSON.parse(canonicalLiveValidationJson(value));
  if (!exact(projected, ['selected', 'failureEvidence'])) return null;
  const { selected, failureEvidence: failure } = projected;
  if (!exact(failure, ['version', 'stages', ...decisions]) || failure.version !== 'gaming-coverage-failure/v1'
    || !exact(failure.stages, stages) || !Array.isArray(selected) || selected.length !== observation.selectedEvidenceCount
    || selected.length > 64) return null;
  const validPoint = point => {
    const visible = point != null && Object.hasOwn(point, 'visibleText');
    return exact(point, ['sha256', 'length', ...(visible ? ['visibleText'] : [])]) && hash(point.sha256)
      && Number.isSafeInteger(point.length) && point.length > 0 && point.length <= 64_000
      && (!visible || isSafeText(point.visibleText) && point.visibleText.length === point.length && sha256(point.visibleText) === point.sha256);
  };
  const ids = new Set();
  for (const row of selected) {
    if (!exact(row, ['recordId', 'citation', 'contentHash', 'documentUrlSha256', 'passage'])
      || typeof row.recordId !== 'string' || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}:\d{1,8}$/u.test(row.recordId)
      || ids.has(row.recordId)
      || !hash(row.contentHash) || !validPoint(row.passage) || !Number.isSafeInteger(row.citation)
      || !entry.input.candidateUrls.some(url => sha256(url) === row.documentUrlSha256)
      || !evidence.result.sources.some(source => source.index === row.citation && source.usable === true
        && source.documentUrlSha256 === row.documentUrlSha256)) return null;
    ids.add(row.recordId);
  }
  if (!stages.every(name => validPoint(failure.stages[name]))) return null;
  const visible = stages.filter(name => Object.hasOwn(failure.stages[name], 'visibleText'));
  if (visible.length && visible.length !== stages.length) return null;
  const label = entry.id === 'gaming-semantic-mechanic' ? 'requested function' : 'mission or quest completion';
  let support;
  for (const name of decisions) {
    const rows = failure[name];
    if (!Array.isArray(rows) || rows.length !== 1) return null;
    const [row] = rows;
    if (!exact(row, ['requirement', 'accepted', 'reason', 'evidenceIds']) || row.requirement !== label
      || !reasons.has(row.reason) || row.accepted !== (row.reason === 'COVERED')
      || !Array.isArray(row.evidenceIds) || !row.evidenceIds.length || row.evidenceIds.some(id => !ids.has(id))
      || new Set(row.evidenceIds).size !== row.evidenceIds.length) return null;
    const digest = validationHash(row.evidenceIds);
    if (support && support !== digest) return null;
    support = digest;
  }
  return failure.requirements[0].accepted ? null : projected;
}
