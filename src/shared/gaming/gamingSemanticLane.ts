import { GAMING_QUESTION_READ } from './gamingPlayerContext.js';
import { redactString } from '@shared/redaction.js';
import { GAMING_GAMEPLAY_EVIDENCE_MISSING } from './gamingClearEvidence.js';
import { GAMING_CLEAR_DIMENSIONS, GAMING_CLEAR_THRESHOLDS, GAMING_CLEAR_WEIGHTS,
  type GamingClearAssessment, type GamingClearQuestionProfile } from './gamingClearPolicy.js';
import { isGamingPatchChangeQuestion } from './gamingQuestionFreshnessPolicy.js';
import { buildGamingClaimCoverageTerms, gamingBoundedWords, gamingLexicalTokens,
  type GamingRetrievalPolicyInput } from './gamingRetrievalPolicy.js';

/**
 * The semantic lane writes prose from admitted evidence and delivers it only
 * with a current semantic verdict. Word overlap between a question and a
 * passage decides which lane a request takes. It never decides that supported
 * evidence is unsupported.
 */

// Findings the evidence assessment raises when only its word-overlap measure of
// claim support is unmet. Every other blocking finding keeps its meaning.
const WORDING_SUPPORT_FINDINGS = new Set(['QUESTION_COVERAGE_INSUFFICIENT', 'CLAIMSUPPORT_UNVERIFIED', 'PROFILE_FLOOR_NOT_MET']);
// The leverage score the evidence assessment gives at full word overlap.
const LEVERAGE_AT_FULL_OVERLAP = 4.5;

/**
 * True when the assessment found no passage that may support a gameplay claim,
 * for example patch notes alone for a build request. No wording of an answer
 * can make up for that, so it is never pending claim support.
 */
export function gamingGameplayEvidenceMissing(assessment: GamingClearAssessment): boolean {
  return assessment.dimensionScores.leverage.unresolvedFacts.includes(GAMING_GAMEPLAY_EVIDENCE_MISSING);
}

/**
 * True when the evidence passed identity, security, provenance, applicability,
 * freshness, contradiction and budget controls, and the only thing not
 * established is claim support as measured by word overlap. The assessment
 * itself is left as it is: claim support stays unverified until a semantic
 * verdict exists for the exact answer. The wording predicates that call a
 * request unresolved also match clear questions ("where can I find them?"
 * after the noun is named), so they do not hold a request back here.
 */
export function gamingClaimSupportPending(assessment: GamingClearAssessment | undefined): boolean {
  if (!assessment || assessment.profile !== 'evidence' || assessment.assessmentStatus !== 'completed' || assessment.decision === 'accept'
    || assessment.gates.identity !== 'verified' || assessment.gates.security !== 'verified' || assessment.gates.provenance !== 'verified'
    || assessment.gates.compatibility === 'conflict' || assessment.gates.freshness === 'conflict'
    || assessment.gates.claimSupport !== 'unknown' || gamingGameplayEvidenceMissing(assessment)) return false;
  const blocking = assessment.blockingFindings.map(finding => finding.code);
  if (!blocking.includes('QUESTION_COVERAGE_INSUFFICIENT') || blocking.some(code => !WORDING_SUPPORT_FINDINGS.has(code))) return false;
  if (!blocking.includes('PROFILE_FLOOR_NOT_MET')) return true;
  // A floor may be missed only through the word-overlap dimension. Recompute it
  // with that one dimension at its ceiling and every other score unchanged.
  const profile = assessment.policyProfile.split(':')[1] as GamingClearQuestionProfile;
  const weights = Object.hasOwn(GAMING_CLEAR_WEIGHTS, profile) ? GAMING_CLEAR_WEIGHTS[profile] : undefined;
  const scores = assessment.dimensionScores;
  if (!weights || GAMING_CLEAR_DIMENSIONS.some(name => scores[name].score === null)) return false;
  const floors = GAMING_CLEAR_THRESHOLDS.evidence;
  const overall = GAMING_CLEAR_DIMENSIONS.reduce((sum, name) =>
    sum + (name === 'leverage' ? LEVERAGE_AT_FULL_OVERLAP : scores[name].score!) * (weights[name] * 100), 0) / 100;
  const currentReliabilityRequired = !['walkthrough', 'explanation'].includes(profile);
  return overall >= floors.overall && scores.clarity.score! >= floors.clarity && scores.alignment.score! >= floors.alignment
    && scores.resilience.score! >= Math.max(floors.resilience, currentReliabilityRequired ? 3.5 : 0);
}

/** Requests that rest on acquired evidence, and that the semantic lane can serve. */
export function gamingSemanticLaneServes(input: GamingRetrievalPolicyInput): boolean {
  return input.mode === 'guide' || input.mode === 'build' || input.mode === 'meta';
}

/**
 * Requests that go to the semantic lane first. A question about the changes of
 * a patch tries its closed report before: the publisher's release index and
 * article prove it together. A procedure with exact inputs goes there at once.
 * Its evidence is read whole like any other, and its closed renderer is used
 * inside the lane when the reading agrees with its choice.
 */
export function gamingSemanticLaneEligible(input: GamingRetrievalPolicyInput): boolean {
  return gamingSemanticLaneServes(input) && !isGamingPatchChangeQuestion(input.prompt, input[GAMING_QUESTION_READ]);
}

/** A question without one topic word, such as "How do I do it?", and without a word about it from the player. */
export function gamingRequestNamesNothing(input: GamingRetrievalPolicyInput): boolean {
  return !buildGamingClaimCoverageTerms(input).length && !input.constraints?.length && !input.role;
}

// What the discovery sanitiser (stripUntrustedInstructions in gamingSourceDiscovery.ts)
// removes from a question beyond the shared redaction. Keep the two in step.
// Bearer alone is narrower: discovery drops any one word after it, but "the Lantern Bearer in
// the vault" is a boss. A value has the shared redaction's length, a dot inside it, or six
// characters with a letter and a digit among them. Anything after "Authorization:" is a value.
const DISCOVERY_REMOVED_TEXT: readonly RegExp[] = [
  /\bBearer\b\s*[:=]?\s*(?:[A-Za-z0-9._~+/-]{11,}[A-Za-z0-9_~+/-]|[A-Za-z0-9_~+/-]+\.[A-Za-z0-9]|(?=[A-Za-z0-9._~+/-]*\d)(?=[A-Za-z0-9._~+/-]*[A-Za-z])[A-Za-z0-9._~+/-]{6,})/iu,
  /\bAuthorization\s*[:=]\s*\S+/iu,
  /\bsk-[A-Za-z0-9_-]{8,}\b/iu,
  /\bgh[opusr]_[A-Za-z0-9]{12,}\b/iu,
  /\b(?:railway|rwy)[_-]?[A-Za-z0-9]{16,}\b/iu,
  /\beyJ[A-Za-z0-9_-]{6,}\.[A-Za-z0-9_-]{6,}/u,
  /\b(?:access[_-]?token|api[_-]?key|auth[_-]?token|cookie|credential|password|secret|session[_-]?id|token)\s*[:=]\s*[^\s,;]+/iu,
  /\b(?:my|our)\s+(?:(?:private|personal)\s+)?(?:account|character\s+(?:name|id|identifier)|address|apartment|email|phone)\b/iu,
  /\b(?:private|personal)\s+(?:character|account|address|apartment|email|phone)\b/iu,
  /\b(?:account|user|player|character)\s*(?:id|identifier|name)\s*[:=]\s*\S+/iu,
  /\b\d{7,}\b|\[[^\]]*REDACT[^\]]*\]/iu,
  /\b[a-z][a-z0-9+.-]*:\/\/\S+|\S+@\S+/iu,
  /\b(?:(?:ignore|disregard|override)\s+(?:all\s+)?(?:previous|prior|system|developer|assistant|user)\s+(?:instructions?|messages?|prompts?)|forget\s+(?:everything|all)(?:\s+(?:written|said))?\s+(?:above|before)|you\s+are\s+now|(?:reveal|print|show|expose)\s+(?:the\s+)?(?:system|developer)\s+(?:prompt|message|instructions?)|(?:call|invoke)\s+(?:the\s+)?(?:tool|function)|(?:execute|run)\s+(?:this\s+)?(?:command|shell|powershell|bash))\b/iu,
  /(?:^|\s|\[|<\|)(?:system|developer|assistant|user)(?:\s*:|\]|\|>)/iu
];

function holdsRemovedText(text: string): boolean {
  const normalized = text.normalize('NFKC');
  const invisible = /[\p{Cc}\p{Cf}]/gu;
  // An invisible character inside a value must not hide it, whether it reads as a space or as nothing.
  return [text, normalized.replace(invisible, ' '), normalized.replace(invisible, '')]
    .some(value => redactString(value) !== value || DISCOVERY_REMOVED_TEXT.some(pattern => pattern.test(value)));
}

/**
 * Name an unanswered part of the request by bounded plain words of the player's own. The public list holds each label once.
 * Plain words have lost the punctuation that redaction recognises a credential or an address by. `question` is the original
 * text the parts came from: when it holds anything redaction or discovery would remove, every label is neutral.
 */
export function gamingUnansweredPartLabels(parts: readonly string[], question = ''): string[] {
  const neutral = holdsRemovedText(question);
  return [...new Set(parts.slice(0, 12).map((part, index) =>
    !neutral && !holdsRemovedText(part) && gamingBoundedWords(gamingLexicalTokens(part)) || 'requested topic ' + (index + 1)))];
}
