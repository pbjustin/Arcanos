import type { GamingHybridResponse } from './gamingHybridContract.js';
import type { GAMING_CLEAR_PRESENTATION_POLICY_VERSION } from './gamingPromptCore.js';
import { GAMING_STALE_GUIDE_WARNING, GAMING_UNVERIFIED_GUIDE_WARNING, GAMING_SUPPLIED_GUIDE_WARNING, GAMING_VERSION_WARNING,
  gamingAnswerClaimsVerifiedCurrentness } from './gamingFreshnessDisposition.js';

export const LIVE_VALIDATION_STAGES = ['acquisition', 'selection', 'generation', 'intake', 'reasoning', 'final', 'response'] as const;
export type LiveValidationStage = typeof LIVE_VALIDATION_STAGES[number];
/** Closed diagnostic categories. The standalone controller rechecks this
 * list before retaining a private receipt, independently of the candidate. */
export const GAMING_INTAKE_FAILURES = Object.freeze(['invalid_card', 'empty', 'incomplete', 'conversion', 'refusal',
  'tool_output', 'nonterminal_message', 'commentary_only', 'unusable', 'timeout', 'unknown'] as const);
export type GamingIntakeFailure = typeof GAMING_INTAKE_FAILURES[number];
export const GAMING_GENERATION_FAILURES = Object.freeze(['honesty_filtered', 'trinity_fallback', 'unusable_response',
  'no_gameplay', 'citation_rejected', 'integrity_rejected'] as const);
export type GamingGenerationFailure = typeof GAMING_GENERATION_FAILURES[number];
const GAMING_INTEGRITY_FAILURES = ['INVALID_ANSWER_LENGTH', 'CONTRADICTORY_ACTION', 'UNSUPPORTED_CURRENTNESS_CLAIM',
  'FRESHNESS_WARNING_REQUIRED', 'UNSUPPORTED_VERIFICATION_CLAIM', 'UNSUPPORTED_CLAIM', 'PLAYER_STATE_NOT_STATED',
  'CITATION_NOT_FOUND', 'CITATION_SOURCE_MISMATCH', 'CITATION_PROVENANCE_MISSING'] as const;
export type GamingIntegrityFailure = typeof GAMING_INTEGRITY_FAILURES[number];
const GAMING_CITATION_RESOLUTIONS = ['RESOLVED_ASSOCIATION', 'RESOLVED_ASSOCIATION_WITHOUT_MARKER', 'RESOLVED_VISIBLE_REFERENCE',
  'MISSING_VISIBLE_CITATION', 'MISSING_EVIDENCE_ASSOCIATION', 'UNKNOWN_SOURCE_IDENTIFIER', 'UNKNOWN_EVIDENCE_IDENTIFIER', 'SOURCE_IDENTITY_MISMATCH',
  'EVIDENCE_BINDING_CONFLICT', 'REFERENCE_LIMIT'] as const;
export type GamingCitationResolution = typeof GAMING_CITATION_RESOLUTIONS[number];
const GAMING_CLAIM_REJECTION_REASONS = ['CONTRADICTED', 'INDETERMINATE', 'SUBJECT_BINDING', 'EVIDENCE_BINDING',
  'COVERAGE_GAP', 'UNSUPPORTED', 'NOT_ASSESSED'] as const;
export type GamingClaimRejectionReason = typeof GAMING_CLAIM_REJECTION_REASONS[number];
export interface GamingClaimCounts {
  supported: number;
  unsupported: number;
  indeterminate: number;
  subjectBindingFailures: number;
  citationBindingFailures: number;
  qualifications: 'none' | 'preserved' | 'withheld';
  contradicted?: number;
  notAssessed?: number;
  coverageGaps?: number;
  substantiveContentSurvived?: boolean;
  rejectionReasons?: readonly GamingClaimRejectionReason[];
}

export function gamingIntegrityFailure(value: unknown, kind: unknown): GamingIntegrityFailure | undefined {
  return GAMING_INTEGRITY_FAILURES.find(code => code === value
    && kind === (code.startsWith('CITATION_') ? 'citation_rejected' : 'integrity_rejected'));
}

/** A resolved citation can precede a later claim rejection. */
export function projectGamingCitationResolution(value: unknown, status: LiveValidationStageTiming['status']): GamingCitationResolution | undefined {
  if (status !== 'passed' && status !== 'failed') return;
  return GAMING_CITATION_RESOLUTIONS.find(code => code === value && (status === 'failed' || code.startsWith('RESOLVED_')));
}

/** Retain only bounded counters, never the validator's per-claim details. */
export function projectGamingClaimCounts(value?: GamingClaimCounts): GamingClaimCounts | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return;
  const { supported, unsupported, indeterminate, subjectBindingFailures, citationBindingFailures, qualifications,
    contradicted, notAssessed, coverageGaps, substantiveContentSurvived, rejectionReasons } = value;
  const bounded = (count: number) => Number.isSafeInteger(count) && count >= 0 && count <= 64;
  if (![supported, unsupported, indeterminate, subjectBindingFailures, citationBindingFailures]
    .every(bounded) || !['none', 'preserved', 'withheld'].includes(qualifications)
    || ![contradicted, notAssessed, coverageGaps].every(count => count === undefined || bounded(count))
    || substantiveContentSurvived !== undefined && typeof substantiveContentSurvived !== 'boolean'
    || rejectionReasons !== undefined && (!Array.isArray(rejectionReasons)
      || rejectionReasons.length > GAMING_CLAIM_REJECTION_REASONS.length
      || ![...rejectionReasons].every(reason => GAMING_CLAIM_REJECTION_REASONS.includes(reason)))) return;
  return { supported, unsupported, indeterminate, subjectBindingFailures, citationBindingFailures, qualifications,
    ...(contradicted !== undefined ? { contradicted } : {}), ...(notAssessed !== undefined ? { notAssessed } : {}),
    ...(coverageGaps !== undefined ? { coverageGaps } : {}),
    ...(substantiveContentSurvived !== undefined ? { substantiveContentSurvived } : {}),
    ...(rejectionReasons !== undefined ? { rejectionReasons: [...new Set(rejectionReasons)] } : {}) };
}

/** Server-owned events contain timing and failure metadata, never model content. */
export interface LiveValidationStageEvent {
  stage: LiveValidationStage;
  phase: 'started' | 'completed' | 'failed';
  elapsedMs?: number;
  remainingBudgetMs?: number | null;
  requestRemainingMs?: number | null;
  timedOut?: boolean;
  intakeFailure?: GamingIntakeFailure;
  generationFailure?: GamingGenerationFailure;
  integrityFailure?: GamingIntegrityFailure;
  citationResolution?: GamingCitationResolution;
  claimCounts?: GamingClaimCounts;
}
export interface LiveValidationStageTiming {
  status: 'not_run' | 'started' | 'passed' | 'failed' | 'timed_out';
  elapsedMs: number | null;
  failureKind?: GamingIntakeFailure | GamingGenerationFailure;
  integrityFailure?: GamingIntegrityFailure;
  citationResolution?: GamingCitationResolution;
  claimCounts?: GamingClaimCounts;
}
export interface LiveValidationAuditProviderDiagnostic {
  resultClass: 'complete' | 'provider_incomplete' | 'unexpected_finish' | 'commentary_only' | 'unsupported_output'
    | 'missing_content' | 'oversized_content' | 'malformed_json' | 'invalid_schema';
  providerStatus?: 'completed' | 'incomplete' | 'failed' | 'cancelled' | 'queued' | 'in_progress' | 'unknown';
  finishReason?: 'stop' | 'length' | 'tool_calls' | 'content_filter' | 'function_call' | 'unknown';
  incompleteReason?: 'max_output_tokens' | 'content_filter' | 'none' | 'unknown';
  truncated?: boolean;
  contentFiltered?: boolean;
  contentLengthClass?: 'missing' | 'empty' | 'bounded' | 'oversized';
  outputKind?: 'refusal' | 'tool_output';
  messageStatus?: 'in_progress' | 'incomplete';
}

interface LiveValidationPresentation {
  policyVersion: typeof GAMING_CLEAR_PRESENTATION_POLICY_VERSION;
  boundToFinalAnswer: true;
}
/** Counts and invariants only; workflow IDs, context replies and evidence text stay private. */
export interface LiveValidationClarification {
  version: 1;
  submittedCount: number;
  completedCount: number;
  postAcquisitionCount: number;
  sameWorkflow: boolean;
  revisionsAdvanced: boolean;
  retainedEvidence: boolean;
  budgetsPreserved: boolean;
  acquisitionCount: number;
}
export interface LiveValidationObservation {
  schemaVersion: 2;
  contractVersion: 'gaming-hybrid-v2';
  outcome: 'accepted' | 'clarification_required' | 'need_new_source' | 'unavailable';
  reason: string | null;
  semanticGap: 'USER_DECISION_GAP' | 'EVIDENCE_GAP' | 'NONCRITICAL_GAP' | 'CONFLICT' | 'NONE' | 'UNOBSERVED';
  coverage: { satisfied: boolean; assessmentStatus: 'assessed' | 'unknown' | 'not_assessed'; missingCount: number };
  selectedCandidateCount: number;
  selectedEvidenceCount: number;
  candidates: Array<{ decision: string; reasonCodes: string[] }>;
  qualification: { patchCompatibility: 'unverified' | 'stale' | 'not_required' | 'verified' | 'unobserved';
    visible: boolean; claimsVerifiedCurrentness: boolean };
  presentation: LiveValidationPresentation | null;
  clarification?: LiveValidationClarification;
  stages: Record<LiveValidationStage, LiveValidationStageTiming>;
}
const reasonCode = (value: unknown): string | null => typeof value === 'string' && /^[A-Z][A-Z0-9_]{0,79}$/u.test(value) ? value : null;
export const liveValidationDuration = (value: unknown): number | null => typeof value === 'number'
  && Number.isFinite(value) && value >= 0 ? Math.floor(value) : null;
export function emptyLiveValidationStages(): LiveValidationObservation['stages'] {
  return Object.fromEntries(LIVE_VALIDATION_STAGES.map(stage => [stage, { status: 'not_run', elapsedMs: null }])) as LiveValidationObservation['stages'];
}

function clarificationProjection(value: LiveValidationClarification | undefined): LiveValidationClarification | undefined {
  if (!value || value.version !== 1
    || ![value.submittedCount, value.completedCount, value.postAcquisitionCount].every(count => Number.isSafeInteger(count) && count >= 0 && count <= 8)
    || value.completedCount > value.submittedCount || value.postAcquisitionCount > value.completedCount
    || !Number.isSafeInteger(value.acquisitionCount) || value.acquisitionCount < 0 || value.acquisitionCount > 1
    || ![value.sameWorkflow, value.revisionsAdvanced, value.retainedEvidence, value.budgetsPreserved].every(flag => typeof flag === 'boolean')) return undefined;
  return { version: 1, submittedCount: value.submittedCount, completedCount: value.completedCount,
    postAcquisitionCount: value.postAcquisitionCount, sameWorkflow: value.sameWorkflow,
    revisionsAdvanced: value.revisionsAdvanced, retainedEvidence: value.retainedEvidence,
    budgetsPreserved: value.budgetsPreserved, acquisitionCount: value.acquisitionCount };
}

/** Diagnostic projection of existing policy outcomes; it never grants acceptance or changes CLEAR. */
export function createLiveValidationObservation(input: {
  body?: GamingHybridResponse;
  accepted: boolean;
  presentation?: LiveValidationPresentation;
  clarification?: LiveValidationClarification;
  stages: LiveValidationObservation['stages'];
}): LiveValidationObservation {
  const { body, accepted } = input;
  const response = body?.answer?.response ?? '';
  // A stable supplied-guide explanation has no missing gameplay requirement.
  // Report its scope notice independently of a patch-sensitive evidence gap.
  const patchWarning = [GAMING_UNVERIFIED_GUIDE_WARNING, GAMING_STALE_GUIDE_WARNING, GAMING_VERSION_WARNING]
    .some(warning => response.includes(warning));
  const qualification = { patchCompatibility: body?.freshnessStatus === 'unverified' ? 'unverified' as const
    : body?.freshnessStatus === 'stale' ? 'stale' as const : body?.freshnessStatus === 'not_applicable' ? 'not_required' as const
      : body?.freshnessStatus === 'current' ? 'verified' as const : 'unobserved' as const,
  visible: patchWarning || response.includes(GAMING_SUPPLIED_GUIDE_WARNING),
  claimsVerifiedCurrentness: gamingAnswerClaimsVerifiedCurrentness(response) };
  const candidates = (body?.candidates ?? []).slice(0, 8).map(candidate => ({
    decision: ['accepted_transient', 'eligible_for_ingestion', 'already_indexed', 'rejected', 'requires_confirmation'].includes(candidate.decision)
      ? candidate.decision : 'unobserved',
    reasonCodes: candidate.reasonCodes.map(reasonCode).filter((value): value is string => value !== null).slice(0, 8)
  }));
  const reason = reasonCode(body?.reason);
  const codes = [reason, ...candidates.flatMap(candidate => candidate.reasonCodes)].filter((value): value is string => value !== null);
  const conflict = body?.freshnessStatus === 'conflicting' || body?.applicabilityStatus === 'conflicting'
    || codes.some(code => /(?:CONFLICT|CONTRADICTORY|MISMATCH)/u.test(code));
  const outcome = accepted ? 'accepted' : body?.state === 'clarification_required' && body.nextAction === 'clarify'
    ? 'clarification_required' : body?.state === 'discovery_required' ? 'need_new_source' : 'unavailable';
  const semanticGap = conflict ? 'CONFLICT' : outcome === 'clarification_required' ? 'USER_DECISION_GAP'
    : accepted && patchWarning && ['unverified', 'stale'].includes(qualification.patchCompatibility) ? 'NONCRITICAL_GAP'
      : accepted ? 'NONE' : outcome === 'need_new_source' ? 'EVIDENCE_GAP' : 'UNOBSERVED';
  const clarification = clarificationProjection(input.clarification);
  return { schemaVersion: 2, contractVersion: 'gaming-hybrid-v2', outcome, reason, semanticGap,
    coverage: { satisfied: body?.coverageSatisfied === true,
      assessmentStatus: body?.gapAssessmentStatus ?? 'not_assessed', missingCount: Math.min(body?.missingCoverage?.length ?? 0, 64) },
    selectedCandidateCount: body?.selectedCandidateIds?.length ?? 0, selectedEvidenceCount: body?.selectedEvidenceIds?.length ?? 0,
    candidates, qualification, presentation: input.presentation ? { ...input.presentation } : null,
    ...(clarification ? { clarification } : {}),
    stages: structuredClone(input.stages) };
}
