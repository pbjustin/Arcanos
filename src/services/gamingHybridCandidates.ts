import { gamingApplicabilityScopeRequired } from '@shared/gaming/gamingGuideApplicability.js';
import { resolveGamingRequestEdition, gamingEditionEvidenceMatchesRequest } from '@shared/gaming/gamingGameIdentity.js';
import { gamingRegistryRecognizesEdition } from '@shared/gaming/gamingGameRegistry.js';
import { createHash, randomUUID } from 'node:crypto';
import { logger } from '@platform/logging/structuredLogging.js';
import { normalizeGamingGameIdentity, resolveGamingGuideIdentity } from '@shared/gaming/gamingGameIdentity.js';
import { gamingSourceAuthorityGameKeys, sameGamingSourceAuthoritySnapshot } from '@shared/gaming/gamingSourceAuthority.js';
import { readGamingSourceAuthoritySnapshot, type GamingSourceAuthoritySnapshot } from '@core/db/repositories/gamingSourceRepository.js';
import { classifyGamingDocumentQuality, isGamingDocumentOverviewOnly, selectGamingSourceAdmissionUrl } from '@shared/gaming/gamingDocumentIngestionCore.js';
import { buildGamingRetrievalTerms, buildGamingRequestRequirements, hasGamingRelevantGuideContribution, gamingTermCoverage, resolveGamingUserDecisionGap } from '@shared/gaming/gamingRetrievalPolicy.js';
import {
  assessGamingSourcePolicy, extractGamingFreshnessMetadata, statesGamingScopeLabel, classifyGamingQuestionFreshness, gamingSeasonalPatchRequired, gamingReviewedPatchPlatforms,
  type GamingFreshnessEvidence
} from '@shared/gaming/gamingFreshnessCore.js';
import {
  selectStoredGamingEvidence, projectStoredGamingEvidenceCandidates, selectGamingCoverageEvidence, formatStoredGamingEvidence,
  type GamingStoredEvidenceCandidate, type GamingStoredEvidenceRecord, type GamingStoredEvidenceChunk,
  type GamingStoredKnowledgeContext, type GamingStoredKnowledgeInput, type GamingStoredKnowledgeSource
} from '@shared/gaming/gamingStoredEvidenceCore.js';
import { filterGamingDocumentInstructions } from './gamingDocumentExtraction.js';
import { normalizeGamingDocumentTextBlocks } from '@shared/gaming/gamingDocumentTextNormalization.js';
import { gamingExcerptJudgeSpan, gamingJudgeSpan, gamingJudgeSpanChoices, gamingRecordJudgeSpan,
  gamingRecordWitnessWithheld, gamingSourceScopeLines } from '@shared/gaming/gamingJudgeEvidence.js';
import { FINAL_SELECTION_RESERVE_CHARS, selectGamingSemanticEvidence } from '@shared/gaming/gamingSemanticSelection.js';
import { describeGamingDocumentSource, resolveGamingDocument, isResolvedGamingDocumentIdentityVerified, projectGamingDocumentPublicUrl,
  GamingDocumentAcquisitionError, GAMING_DOCUMENT_ACQUISITION_POLICY_VERSION, type ResolvedGamingDocument } from './gamingDocumentResolution.js';
import { chunkGamingDocument, joinGamingTableRows, normalizeGamingDocumentChunkText, GAMING_DURABLE_DOCUMENT_LIMITS } from './gamingDurableDocumentChunks.js';
import { sanitizeGamingDiscoveryCandidateUrl } from './gamingSourceDiscovery.js';
import { getGamingRagChunkChars, getGamingRagMaxChunks, getGamingRagMaxSources, getGamingReadingContextMaxChars, getGamingReadingMaxRecords, getGamingWebContextMaxChars, getGamingWebContextFetchTimeoutMs } from './gamingConfig.js';
import { createApprovedGamingSourceIngestion, hashGamingApprovedDocument, captureGamingSourceAuthorityRestrictionCount,
  type GamingSourceGatewayContext } from './gamingSourceIngestion.js';
import { gamingNamePlaces, gamingTitledEdition, withoutOpenEditionClaims } from '@shared/gaming/gamingAcquiredIdentity.js';
import { assessGamingClearSource, assessGamingClearSourceIdentity, gamingClearEditionReadable, gamingClearScopeNames, GAMING_AMBIGUOUS_SCOPE_RULE, GAMING_RELEVANCE_DEFERRED, gamingClearScopedArticleText, gamingClearHistoricalSourceVerified, gamingClearIntactSourceText, gamingClearIntactProseText,
  type GamingSourceIdentityDiagnostic } from '@shared/gaming/gamingClearSource.js';
import { GAMING_CLEAR_VERSION, gamingClearHash, type GamingClearAssessment } from '@shared/gaming/gamingClearPolicy.js';
import { GAMING_HYBRID_LIMITS } from '@shared/gaming/gamingHybridContract.js';
import { pickGamingPlayerContext } from '@shared/gaming/gamingPlayerContext.js';
import type { GamingFreshnessRequirement } from '@shared/gaming/gamingQuestionFreshnessPolicy.js';
import { gamingPlatformEvidenceMatchesRequest, gamingPlatformNames } from '@shared/gaming/gamingPlatformIdentity.js';
import { assessGamingStructuralUsability, gamingEditionRequirements, isGamingDocumentMetadataUnit, selectGamingSourceEditionScopedEvidence, selectGamingGameScopedDocument, withWholeGamingRecords } from '@shared/gaming/gamingStructuralEvidence.js';
import type { GamingStructureDiagnostics } from '@shared/gaming/gamingEvidenceUnits.js';
import { GAMING_CURRENTNESS_ADAPTER_VERSION } from '@shared/gaming/gamingCurrentnessAdapters.js';
import { assessGamingClearEvidence, assessGamingRequestCoverage, gamingSelectedEvidenceIds, type GamingRequestCoverageAssessment } from '@shared/gaming/gamingClearEvidence.js';
import { createGamingSourceEvaluation, updateGamingSourceEvaluation, rejectGamingSourceEvaluation,
  projectGamingSourceEvaluation, type GamingSourceEvaluation } from '@shared/gaming/gamingSourceEvaluation.js';

export const GAMING_HYBRID_CANDIDATE_POLICY_VERSION = 'gaming-hybrid-candidates/v1';
export const GAMING_HYBRID_CANDIDATE_LIMITS = Object.freeze({ count: GAMING_HYBRID_LIMITS.candidates,
  artifactTtlMs: GAMING_HYBRID_LIMITS.workflowTtlMs, totalFetchMs: GAMING_HYBRID_LIMITS.candidateTimeoutMs });
export type GamingHybridStoragePolicy = 'transient_only' | 'ask_before_store' | 'auto_store_approved';

/** Every frontend field is only a hint. Only url is used to acquire evidence. */
export interface GamingHybridCandidateInput {
  url: string;
  title?: string;
  discoveredAt?: string;
  discoveryMethod?: string;
  claimedGame?: string;
  claimedPatch?: string;
  claimedPublisher?: string;
  claimedCategory?: string;
}

export interface GamingHybridCandidateDecision {
  submittedIndex: number;
  origin?: 'submitted' | 'required_official_article';
  candidateId?: string;
  url?: string;
  decision: 'accepted_transient' | 'eligible_for_ingestion' | 'already_indexed' | 'rejected' | 'requires_confirmation';
  reasonCodes: string[];
  sourceCategory?: string;
  contentHash?: string;
  classification?: 'verified' | 'stored_unverified' | 'reference_only';
  generationEligible?: boolean;
}

/** Retained solely for an explicit owner storage decision; never an evidence candidate. */
export interface GamingHybridRetainedCandidate {
  candidateId: string;
  actorScopeHash: string;
  workflowId?: string;
  contentHash: string;
  policyVersion: typeof GAMING_HYBRID_CANDIDATE_POLICY_VERSION;
  expiresAt: number;
  game: string;
  recordType: 'guide' | 'build' | 'meta';
  publicUrl: string;
  document: ResolvedGamingDocument;
  sourcePolicy: ReturnType<typeof assessGamingSourcePolicy>;
  classification: 'stored_unverified' | 'reference_only';
  retentionBinding: string;
}

const retainedCandidateBinding = (candidate: Omit<GamingHybridRetainedCandidate, 'retentionBinding'>) =>
  gamingClearHash({ candidateId: candidate.candidateId, actorScopeHash: candidate.actorScopeHash,
    workflowId: candidate.workflowId, contentHash: candidate.contentHash, policyVersion: candidate.policyVersion,
    expiresAt: candidate.expiresAt, game: candidate.game, recordType: candidate.recordType,
    publicUrl: candidate.publicUrl, sourcePolicy: candidate.sourcePolicy, classification: candidate.classification });

/** Internal request artifact. Never serialize this object into an Action response. */
export interface GamingHybridAcceptedCandidate {
  candidateId: string;
  actorScopeHash: string;
  workflowId?: string;
  contentHash: string;
  policyVersion: typeof GAMING_HYBRID_CANDIDATE_POLICY_VERSION;
  expiresAt: number;
  game: string;
  recordType: 'guide' | 'build' | 'meta';
  publicUrl: string;
  document: ResolvedGamingDocument;
  freshness: GamingFreshnessEvidence;
  sourcePolicy: ReturnType<typeof assessGamingSourcePolicy>;
  sourceAssessment: GamingClearAssessment;
  assessmentBinding: string;
  /** Server snapshot captured before source assessment, never a caller hint. */
  authorityRestrictionCount?: number;
  /** The game or edition is unresolved, and only a reading of the evidence can settle it on a line that holds one of
   * the names of each entry. Set with durable storage disallowed. */
  scopePending?: ReadonlyArray<readonly string[]>;
  /** The page was admitted for a reading, which is shown it as `readablePage` makes it. */
  evidenceReading?: true;
  sourceContext: GamingStoredKnowledgeInput & { freshnessRequirement?: GamingFreshnessRequirement };
  sourceMetadataBinding: string;
  /** Server-created content-bound records retained for v2 recovery selection. */
  evidenceRecords?: GamingStoredEvidenceRecord[];
}

interface GamingHybridCandidateDependencies {
  resolveDocument?: typeof resolveGamingDocument;
  selectEvidence?: typeof selectStoredGamingEvidence;
  sourcePolicy?: typeof assessGamingSourcePolicy;
  extractFreshness?: typeof extractGamingFreshnessMetadata;
  now?: () => Date;
}

const actorHash = (actorKey: string) => createHash('sha256').update(actorKey, 'utf8').digest('hex');
const acceptedAuthorityRestrictions = new WeakMap<GamingHybridAcceptedCandidate,
  { count: number | undefined; game: string; canonicalUrl: string }>();
const sourceAssessmentBinding = (sourceAssessment: GamingClearAssessment, sourceContext: unknown, authorityRestrictionCount?: number) =>
  gamingClearHash({ sourceAssessment, sourceContext, ...(authorityRestrictionCount === undefined ? {} : { authorityRestrictionCount }) });
const authorityRestrictionBound = (candidate: GamingHybridAcceptedCandidate) => {
  const snapshot = acceptedAuthorityRestrictions.get(candidate);
  return snapshot !== undefined && snapshot.count === candidate.authorityRestrictionCount
    && snapshot.game === candidate.game && snapshot.canonicalUrl === candidate.document.canonicalUrl;
};

/** Small server-owned receipts survive artifact eviction without retaining document bytes. */
export interface GamingHybridAuthorityBinding { readonly candidateId: string }
type AuthorityObservation = { input: { gameKey: string; gameKeys: string[]; canonicalUrl: string }; snapshot: GamingSourceAuthoritySnapshot };
const authorityObservations = new WeakMap<object, readonly AuthorityObservation[]>();
const authorityBindings = new WeakMap<GamingHybridAcceptedCandidate, GamingHybridAuthorityBinding>();
const authorityInvalid = () => Object.assign(new Error('Source authority must be revalidated.'), { code: 'EVIDENCE_REVALIDATION_REQUIRED' });
export function gamingHybridAuthorityBindings(candidates: readonly GamingHybridAcceptedCandidate[]): GamingHybridAuthorityBinding[] {
  return candidates.map(candidate => {
    const binding = authorityBindings.get(candidate);
    if (!binding) throw authorityInvalid();
    return binding;
  });
}

/** One shared deadline bounds all independent reads, including late pool waiters. */
export async function assertGamingHybridAuthorityCurrent(bindings: readonly GamingHybridAuthorityBinding[], signal?: AbortSignal): Promise<void> {
  signal?.throwIfAborted();
  const deadline = AbortSignal.timeout(1_000);
  const readSignal = signal ? AbortSignal.any([signal, deadline]) : deadline;
  await Promise.all(bindings.map(async binding => {
    const observations = authorityObservations.get(binding);
    if (!observations) throw authorityInvalid();
    for (const observation of observations) {
      const current = await readGamingSourceAuthoritySnapshot(observation.input, { signal: readSignal, queryTimeoutMs: 1_000 });
      if (!sameGamingSourceAuthoritySnapshot(observation.snapshot, current)) throw authorityInvalid();
    }
  }));
  readSignal.throwIfAborted();
}
const sourceMetadataBinding = (freshness: GamingFreshnessEvidence, policy: ReturnType<typeof assessGamingSourcePolicy>): string => {
  const metadata = { ...freshness } as Record<string, unknown>;
  // Only the workflow's separately artifact-bound official index attestation is additive.
  delete metadata.currentVerification;
  return gamingClearHash({ freshness: metadata, policy });
};

/** What a stored page keeps of its labels. That a reading saw them holds for the request that read the page. */
const storedFreshness = ({ labelsRead: _labelsRead, ...freshness }: GamingFreshnessEvidence) => freshness;

function isReviewedOfficialCurrentnessSource(policy: ReturnType<typeof assessGamingSourcePolicy>): boolean {
  return Boolean(policy.ruleId && policy.authority === 'official'
    && (policy.category === 'official_updates' && ['current_index', 'article'].includes(policy.currentness)
      || policy.category === 'official_status' && policy.currentness === 'live_status'));
}

/** The page as its evidence is taken from it. A reading is shown each record with all its columns. */
const readablePage = (document: ResolvedGamingDocument, evidenceReading: boolean): ResolvedGamingDocument => evidenceReading ? withWholeGamingRecords(document) : document;

function unsafeHints(candidate: GamingHybridCandidateInput): boolean {
  return Object.entries(candidate).some(([key, value]) => key !== 'url' && value !== undefined
    && (typeof value !== 'string' || value.length > 240
      || filterGamingDocumentInstructions(value) !== normalizeGamingDocumentTextBlocks(value.normalize('NFKC'))));
}

/** Safe acquisition happens once. Full documents stay internal; existing chunks and selection bound context. */
export async function evaluateGamingHybridCandidates(
  submission: GamingStoredKnowledgeInput & { candidates: readonly GamingHybridCandidateInput[];
    freshnessRequirement?: GamingFreshnessRequirement; discoveryType?: 'gameplay_evidence' | 'currentness_verification'; protocolVersion?: 'gaming-hybrid-v1' | 'gaming-hybrid-v2' },
  context: { actorKey: string; requestId?: string; traceId?: string; workflowId?: string; signal?: AbortSignal; maxElapsedMs?: number;
    /** Negative deduplication only; invoked by protected acquisition after hop admission. */
    onRequestUrl?: (url: string) => void;
    /** Owned workflow intent; an absent policy stays transient and database-free. */
    storagePolicy?: GamingHybridStoragePolicy;
    /** Server-derived from the owned workflow's explicit storage policy. */
    retainUnverified?: boolean;
    /** Server-derived: a reading of the evidence will decide what the sources are about and whether they answer the
     * question. Word overlap then ranks, and an unresolved identity stays open. Transient evidence only. */
    evidenceReading?: boolean },
  dependencies: GamingHybridCandidateDependencies = {}
): Promise<{ decisions: GamingHybridCandidateDecision[]; accepted: GamingHybridAcceptedCandidate[]; knowledge: GamingStoredKnowledgeContext;
  retained?: GamingHybridRetainedCandidate[];
  currentnessEvidence?: GamingFreshnessEvidence[]; currentnessFailureBlocksAdvisory?: boolean; acquisitionWorkMs?: number;
  evaluations: GamingSourceEvaluation[] }> {
  // Keep discovery hints outside the evidence request. Acquisition alone establishes
  // document identity; no frontend label enters CLEAR, applicability or selection.
  const { candidates: submittedCandidates, ...request } = submission;
  const input = { ...request, edition: resolveGamingRequestEdition(request) };
  if (!context.actorKey || submittedCandidates.length < 1 || submittedCandidates.length > GAMING_HYBRID_CANDIDATE_LIMITS.count) {
    throw Object.assign(new Error('Submit one to three candidate URLs within an authenticated workflow.'), { code: 'GAMING_HYBRID_CANDIDATE_LIMIT' });
  }
  const now = dependencies.now ?? (() => new Date());
  const acquisitionStartedAt = Date.now();
  const allowedMs = context.maxElapsedMs === undefined ? GAMING_HYBRID_CANDIDATE_LIMITS.totalFetchMs
    : Math.max(0, Math.min(GAMING_HYBRID_CANDIDATE_LIMITS.totalFetchMs, context.maxElapsedMs));
  const deadlineAt = acquisitionStartedAt + allowedMs;
  const v2 = input.protocolVersion === 'gaming-hybrid-v2';
  const readingPath = v2 && context.evidenceReading === true;
  const evidenceReading = readingPath && input.discoveryType !== 'currentness_verification';
  const selectionInput = v2 ? { ...input, requireRequestCoverage: true } : input;
  const callerSignal = context.signal ?? input.signal;
  // The same absolute acquisition deadline also bounds extraction/chunking,
  // while external cancellation retains its distinct workflow failure meaning.
  const acquisitionSignal = v2 ? AbortSignal.timeout(Math.max(0, Math.ceil(allowedMs))) : undefined;
  const signal = acquisitionSignal && callerSignal ? AbortSignal.any([callerSignal, acquisitionSignal]) : acquisitionSignal ?? callerSignal;
  const seen = new Set<string>();
  const accepted: GamingHybridAcceptedCandidate[] = [];
  const retained: GamingHybridRetainedCandidate[] = [];
  const decisions: GamingHybridCandidateDecision[] = [];
  const evaluations: GamingSourceEvaluation[] = [];
  const evaluationCandidateIds = new Map<GamingSourceEvaluation, string>();
  const currentnessEvidence: GamingFreshnessEvidence[] = [];
  let currentnessFailureBlocksAdvisory = false;
  const allRecords: GamingStoredEvidenceRecord[] = [];
  const terms = buildGamingRetrievalTerms(input).focusTerms;
  let requirements: ReturnType<typeof buildGamingRequestRequirements> | undefined;
  const queue: Array<{ candidate: GamingHybridCandidateInput; submittedIndex: number; origin?: 'required_official_article' }> =
    submittedCandidates.map((candidate, submittedIndex) => ({ candidate, submittedIndex }));
  try {
  for (const { candidate, submittedIndex, origin } of queue) {
    callerSignal?.throwIfAborted();
    let publicUrl: string | undefined;
    let sourceAssessed = false;
    const sourceStartedAt = Date.now();
    const candidateReference = randomUUID();
    const evaluation = createGamingSourceEvaluation({ ...context, submittedIndex, candidateReference });
    evaluations.push(evaluation);
    let extractionDiagnostic: GamingStructureDiagnostics | undefined;
    let missingClaimFields: string[] = [];
    let identityDiagnostic: GamingSourceIdentityDiagnostic | undefined;
    let acquisitionDiagnostic: Record<string, unknown> = {
      stage: 'admission', policyVersion: GAMING_DOCUMENT_ACQUISITION_POLICY_VERSION, redirectCount: 0, failingHop: 0
    };
    const reject = (reason: string) => {
      rejectGamingSourceEvaluation(evaluation, reason, {
        ...(typeof acquisitionDiagnostic.stage === 'string' ? { acquisitionStage: acquisitionDiagnostic.stage } : {}),
        ...(identityDiagnostic ? { identityRuleId: identityDiagnostic.ruleId, identityCategory: identityDiagnostic.evidenceCategory,
          identitySubjectKind: identityDiagnostic.subjectKind, identityScope: identityDiagnostic.scope,
          identityDetermination: identityDiagnostic.determination } : {}),
        ...(typeof acquisitionDiagnostic.httpStatus === 'number' ? { httpStatus: acquisitionDiagnostic.httpStatus } : {})
      });
      if (!sourceAssessed) logger.info('gaming.clear.source.not_run', { requestId: context.requestId, traceId: context.traceId,
        workflowId: context.workflowId, submittedIndex, origin: origin ?? 'submitted', candidateReference, acquisition: acquisitionDiagnostic,
        rubricVersion: GAMING_CLEAR_VERSION, profile: 'source', assessmentStatus: 'not_run', reasonCodes: [reason],
        extraction: extractionDiagnostic, missingClaimFields, identity: identityDiagnostic,
        elapsedMs: Date.now() - sourceStartedAt });
      decisions.push({ submittedIndex, ...(origin ? { origin } : {}), ...(publicUrl ? { url: projectGamingDocumentPublicUrl(publicUrl) } : {}), decision: 'rejected', reasonCodes: [reason] });
    };
    if (unsafeHints(candidate)) { reject('UNTRUSTED_METADATA_INVALID'); continue; }
    try {
      if (typeof candidate.url !== 'string' || candidate.url.length > 2_048) { reject('INVALID_URL'); continue; }
      const admission = sanitizeGamingDiscoveryCandidateUrl(candidate.url);
      if (!admission.url || admission.rejected) {
        if (admission.rejection) acquisitionDiagnostic = { ...acquisitionDiagnostic, ...admission.rejection };
        reject(v2 && ['unsupported_document_type', 'source_category_excluded'].includes(admission.rejection?.subreason ?? '')
          ? 'UNSUPPORTED_SOURCE_FORMAT' : 'URL_BLOCKED'); continue;
      }
      if (new URL(admission.url).protocol !== 'https:') {
        acquisitionDiagnostic = { ...acquisitionDiagnostic, category: 'security', subreason: 'unsupported_scheme', ruleId: 'gaming.https_required' };
        reject('URL_BLOCKED'); continue;
      }
      const description = describeGamingDocumentSource(admission.url);
      publicUrl = selectGamingSourceAdmissionUrl(admission.url, description);
      // An unavailable or unreadable arbitrary URL is not an official currentness
      // attempt. Review the admitted identity before acquisition, then recheck the
      // trusted resolver's final identity below; frontend hints grant no authority.
      if (input.discoveryType === 'currentness_verification'
        && !isReviewedOfficialCurrentnessSource((dependencies.sourcePolicy ?? assessGamingSourcePolicy)(publicUrl, input.game))) {
        reject('REVIEWED_OFFICIAL_CURRENTNESS_SOURCE_REQUIRED'); continue;
      }
      if (seen.has(publicUrl)) { reject('DUPLICATE_URL'); continue; }
      seen.add(publicUrl);
      if (Date.now() >= deadlineAt) { reject('FETCH_BUDGET_EXHAUSTED'); continue; }
      const gameKeys = gamingSourceAuthorityGameKeys(input.game, input.edition);
      const observeAuthority = async (canonicalUrl: string): Promise<AuthorityObservation> => {
        const authorityInput = { gameKey: gameKeys[0], gameKeys, canonicalUrl };
        try {
          const snapshot = await readGamingSourceAuthoritySnapshot(authorityInput,
            { signal, queryTimeoutMs: Math.max(1, Math.min(1_000, deadlineAt - Date.now())) });
          return { input: authorityInput, snapshot };
        } catch { callerSignal?.throwIfAborted(); throw authorityInvalid(); }
      };
      const initialAuthority = await observeAuthority(publicUrl);
      const document = await (dependencies.resolveDocument ?? resolveGamingDocument)(publicUrl,
        GAMING_DURABLE_DOCUMENT_LIMITS.documentChars, { documentPurpose: 'durable', signal, deadlineAt,
          ...(context.onRequestUrl ? { onRequestUrl: context.onRequestUrl } : {}),
          timeoutMs: Math.min(5_000, getGamingWebContextFetchTimeoutMs(), Math.max(1, deadlineAt - Date.now())), includeLinks: false });
      callerSignal?.throwIfAborted();
      if (v2 && (acquisitionSignal?.aborted || Date.now() >= deadlineAt)) { reject('SOURCE_TIMEOUT'); continue; }
      extractionDiagnostic = document.structureDiagnostics;
      acquisitionDiagnostic = { stage: 'extraction', policyVersion: document.acquisition?.policyVersion ?? GAMING_DOCUMENT_ACQUISITION_POLICY_VERSION,
        redirectCount: document.acquisition?.redirectCount ?? 0, failingHop: document.acquisition?.redirectCount ?? 0 };
      if (!isResolvedGamingDocumentIdentityVerified(document, publicUrl)) { reject('RESOLVED_SOURCE_IDENTITY_MISMATCH'); continue; }
      const observations = [initialAuthority];
      if (document.canonicalUrl !== publicUrl) {
        const destination = await observeAuthority(document.canonicalUrl);
        // A newly discovered held destination has no pre-acquisition witness.
        if (destination.snapshot.status === 'available' && destination.snapshot.requiresReassessment) {
          reject('EVIDENCE_REVALIDATION_REQUIRED'); continue;
        }
        observations.push(destination);
      }
      updateGamingSourceEvaluation(evaluation, 'acquisition', 'passed', 'SOURCE_ACQUIRED');
      // Only the trusted resolver can establish the final publisher and citation identity.
      publicUrl = document.publicUrl;
      if (document.metrics.instructionFiltered) { reject('SOURCE_INSTRUCTIONS_REJECTED'); continue; }
      updateGamingSourceEvaluation(evaluation, 'extraction', 'unknown', 'EXTRACTION_UNVERIFIED', {
        extractedChars: document.metrics.cleanedTextLength, truncated: document.metrics.truncated,
        completeRecords: extractionDiagnostic?.completeUnits, partialRecords: extractionDiagnostic?.partialUnits,
        ambiguousRecords: extractionDiagnostic?.ambiguousUnits
      });
      const gameScoped = selectGamingGameScopedDocument(readablePage(document, evidenceReading), input.game, evidenceReading ? 'evidence' : undefined);
      if (gameScoped.status === 'conflict') {
        identityDiagnostic = { ruleId: gameScoped.status === 'conflict' ? 'gaming.identity.structured_game_conflict' : 'gaming.identity.structured_game_scope_unverified', evidenceCategory: 'structured_field' };
        reject(gameScoped.status === 'conflict' ? 'GAME_MISMATCH' : 'GAME_IDENTITY_UNVERIFIED'); continue;
      }
      const evidenceDocument = gameScoped.document;
      const intactText = gamingClearIntactSourceText(evidenceDocument, evidenceReading);
      const grade = (reading: boolean) => classifyGamingDocumentQuality({ cleanedText: reading ? intactText : gamingClearIntactSourceText(evidenceDocument),
        metadata: document.metadata, game: input.game,
        navigationDensity: document.extraction.navigationDensity, truncated: document.metrics.truncated, minUsefulTextChars: 120,
        evidenceUnits: evidenceDocument.evidenceUnits, ...(reading ? { evidenceReading: true } : {}) });
      const quality = grade(false);
      const structural = assessGamingStructuralUsability({ units: evidenceDocument.evidenceUnits, ...input });
      missingClaimFields = structural.missingFields;
      updateGamingSourceEvaluation(evaluation, 'extraction', 'passed', document.metrics.truncated ? 'EXTRACTION_PARTIAL' : 'EXTRACTION_INTACT', {
        extractedChars: document.metrics.cleanedTextLength, truncated: document.metrics.truncated,
        completeRecords: extractionDiagnostic?.completeUnits, partialRecords: extractionDiagnostic?.partialUnits,
        ambiguousRecords: extractionDiagnostic?.ambiguousUnits, excludedRecords: gameScoped.excludedUnitIds.length,
        excludedReferences: gameScoped.excludedReferenceCount
      });
      if (document.sourceUseRestricted || /\b(?:no (?:automated|machine) (?:access|use)|automated (?:access|use) (?:is )?prohibited|do not (?:store|redistribute) (?:this|our) content)\b/iu.test(document.text)) {
        reject('SOURCE_USE_RESTRICTED'); continue;
      }
      const reviewedPolicy = (dependencies.sourcePolicy ?? assessGamingSourcePolicy)(document.publicUrl, input.game);
      // Frontend role/publisher hints and an acquired canonical tag cannot create authority.
      if (input.discoveryType === 'currentness_verification' && !isReviewedOfficialCurrentnessSource(reviewedPolicy)) {
        reject('REVIEWED_OFFICIAL_CURRENTNESS_SOURCE_REQUIRED'); continue;
      }
      let policy = classifyGamingQuestionFreshness(input) === 'live_status'
        ? { ...reviewedPolicy, durableAllowed: false, autoStoreAllowed: false } : reviewedPolicy;
      updateGamingSourceEvaluation(evaluation, 'provenance', 'passed', 'PROVENANCE_ACQUIRED', {
        authority: policy.authority === 'official' ? 'official' : policy.authority === 'unreviewed' ? 'unknown' : 'reviewed_secondary'
      });
      // The reading sees the labels themselves. Only a reviewed publisher's labels are also authority. Their scan passes over unrelated wording
      // on the whole path, also on an index that proves a release and that no model reads.
      // An owner who wants to decide about storage is offered a page that the rules leave unverified, and nothing is read from it. A page that the rules
      // turn away is never offered. It is read for this request as under every other storage policy.
      const offered = context.retainUnverified === true && assessGamingClearSourceIdentity(document, input, policy, v2).status !== 'conflict';
      const labelsRead = evidenceReading && !offered && reviewedPolicy.authority !== 'official';
      const readLabels = (local: boolean, semanticEvidence: boolean) => (dependencies.extractFreshness ?? extractGamingFreshnessMetadata)(document,
        { ...input, semanticEvidence }, now(), undefined, local);
      const freshness = { ...readLabels(labelsRead, readingPath), ...(labelsRead ? { labelsRead } : {}) };
      if (policy.authority === 'official' && (policy.category === 'official_updates'
        || policy.category === 'official_status' && policy.currentness === 'live_status')) {
        logger.info('gaming.currentness.candidate_evaluated', {
          requestId: context.requestId, workflowId: context.workflowId, origin: origin ?? 'submitted', gameIdentityHash: gamingClearHash(input.game),
          ruleId: policy.ruleId, adapterVersion: freshness.currentnessMetadata?.adapterVersion,
          sourceRole: policy.currentness === 'current_index' ? 'currentness_index' : policy.currentness === 'live_status' ? 'live_status' : 'patch_authority',
          adapterStatus: freshness.currentnessMetadata?.status ?? (policy.currentness === 'live_status' ? undefined : 'incomplete'),
          reasonCodes: freshness.currentnessMetadata?.reasons.slice(0, 8) ?? (policy.currentness === 'live_status' ? [] : ['OFFICIAL_ARTICLE_APPLICABILITY_ONLY']),
          contentHash: hashGamingApprovedDocument(document), policyVersion: policy.policyVersion,
          effectivePatchHash: freshness.currentPatch || freshness.patch ? gamingClearHash(freshness.currentPatch ?? freshness.patch) : undefined,
          effectiveBuildHash: freshness.currentBuild || freshness.build ? gamingClearHash(freshness.currentBuild ?? freshness.build) : undefined,
          cacheStatus: 'acquired', elapsedMs: Math.max(0, Date.now() - sourceStartedAt)
        });
      }
      policy.autoStoreAllowed = policy.autoStoreAllowed && freshness.autoStoreAllowed;
      const retainOfficialMetadataConflict = () => {
        // Identity rejection cannot erase acquired negative applicability facts
        // that previously prevented an accepted index appearing unanimous.
        if (freshness.metadataConflict && policy.authority === 'official' && policy.ruleId
          && (policy.category === 'official_updates' || policy.category === 'official_status' && policy.currentness === 'live_status')) {
          currentnessEvidence.push({ ...freshness, id: candidateReference });
        }
      };
      const contentHash = hashGamingApprovedDocument(document);
      // An owner who asked to decide about storage keeps that separate path for a page whose subject is open.
      const readable = evidenceReading && !offered;
      // Inspect the original acquired source before narrower applicability exits.
      // Edition outcomes retain only explicit independent acquired game proof.
      const acquiredIdentity = assessGamingClearSourceIdentity(document, { ...input, semanticEvidence: readingPath }, policy, v2, readable);
      identityDiagnostic = acquiredIdentity.diagnostic;
      const requiresArticleScope = acquiredIdentity.reasonCodes.includes('ACQUIRED_ARTICLE_SCOPE_IDENTITY');
      const openingOnly = requiresArticleScope && !evidenceReading;
      // Passage-scoped corroboration does not attest the complete article for ingestion or publisher authority.
      if (requiresArticleScope) policy = { ...policy, durableAllowed: false, autoStoreAllowed: false };
      // Storage-only artifacts are kept outside the accepted evidence collection.
      // They share acquisition, owner, TTL, hash and source-use controls, while
      // explicit consent is checked again by the ingestion operation.
      const retainForInspection = (reason: string) => {
        if (!v2 || context.retainUnverified !== true || input.discoveryType === 'currentness_verification' || !policy.durableAllowed
          || document.sourceUseRestricted || !document.text.trim()
          || acquiredIdentity.status === 'conflict' || acquiredIdentity.diagnostic.ruleId === GAMING_AMBIGUOUS_SCOPE_RULE
          || ['GAME_MISMATCH', 'EDITION_CONFLICT', 'PLATFORM_MISMATCH', 'CONTRADICTORY_SOURCE_METADATA'].includes(reason)
          || /\b(?:sign in|log in|login required|enable javascript|verify you are human|captcha|access denied)\b/iu.test(document.text.slice(0, 2_000))) {
          reject(reason); return;
        }
        const observedAt = now();
        const regionConflict = input.region && freshness.regions?.length
          && !freshness.regions.some(region => ['all', input.region!.normalize('NFKC').trim().toLowerCase()]
            .includes(region.normalize('NFKC').trim().toLowerCase()));
        const patchConflict = input.requestedVersion && freshness.patch
          && normalizeGamingGameIdentity(input.requestedVersion) !== normalizeGamingGameIdentity(freshness.patch)
          && !freshness.baselineForPatches?.some(patch => patch.normalize('NFKC').trim().toLowerCase()
            === input.requestedVersion!.normalize('NFKC').trim().toLowerCase());
        const future = [freshness.effectiveFrom, freshness.publishedAt].some(value => value && Date.parse(value) > observedAt.getTime());
        const expired = !gamingClearHistoricalSourceVerified(input, freshness, observedAt)
          && freshness.effectiveUntil && Date.parse(freshness.effectiveUntil) <= observedAt.getTime();
        const conflict = freshness.metadataConflict ? 'CONTRADICTORY_SOURCE_METADATA'
          : normalizeGamingGameIdentity(freshness.game) !== normalizeGamingGameIdentity(input.game) ? 'GAME_MISMATCH'
          : input.edition && freshness.edition && !gamingEditionEvidenceMatchesRequest(freshness.edition, input.edition, input) ? 'EDITION_CONFLICT'
          : input.platform && freshness.platforms?.length && !gamingPlatformEvidenceMatchesRequest(freshness.platforms, input.platform) ? 'PLATFORM_MISMATCH'
          : regionConflict ? 'REGION_MISMATCH' : patchConflict ? 'PATCH_MISMATCH'
          : future ? 'NOT_YET_EFFECTIVE' : expired ? 'NO_LONGER_EFFECTIVE' : undefined;
        // Compatibility still forbids retention, but cannot replace the
        // independently established identity outcome with a freshness label.
        const identityOutcome = ['GAME_MISMATCH', 'GAME_IDENTITY_UNVERIFIED', 'EDITION_CONFLICT', 'EDITION_UNVERIFIED', 'EDITION_REQUIRED'].includes(reason);
        reject(identityOutcome ? reason : conflict ?? reason);
        if (conflict) return;
        const item: Omit<GamingHybridRetainedCandidate, 'retentionBinding'> = {
          candidateId: randomUUID(), actorScopeHash: actorHash(context.actorKey),
          ...(context.workflowId ? { workflowId: context.workflowId } : {}), contentHash,
          policyVersion: GAMING_HYBRID_CANDIDATE_POLICY_VERSION,
          expiresAt: now().getTime() + GAMING_HYBRID_CANDIDATE_LIMITS.artifactTtlMs,
          game: input.game, recordType: input.mode, publicUrl: document.publicUrl,
          document: { ...document, rawDocument: undefined }, sourcePolicy: policy,
          classification: quality === 'metadata-only' ? 'reference_only' : 'stored_unverified'
        };
        retained.push({ ...item, retentionBinding: retainedCandidateBinding(item) });
        Object.assign(decisions[decisions.length - 1], { candidateId: item.candidateId,
          decision: 'requires_confirmation', classification: item.classification, generationEligible: false,
          reasonCodes: [reason, item.classification === 'reference_only' ? 'REFERENCE_ONLY_REQUIRES_CONFIRMATION' : 'UNVERIFIED_RETENTION_REQUIRES_CONFIRMATION'] });
      };
      // The page names the requested game, and no rule confirms or states otherwise that it is about it. The label above the heading of an article
      // confirms its opening only, so the reading that is shown the rest has to settle the page as well.
      const identityPending = acquiredIdentity.pending === true && !acquiredIdentity.reasonCodes.includes('EDITION_UNVERIFIED') || evidenceReading && requiresArticleScope;
      // Its own game label passed those rules. What stays open is the subject of the page, not how the label is written.
      if (identityPending) freshness.game = input.game;
      if (evidenceReading && !input.edition) freshness.edition ??= gamingTitledEdition(document, input.game);
      // Labels that contradict each other, or that cannot be told apart, say nothing the backend could decide by. A page that
      // disagrees with itself is no source for one exact version, though. A guide question without a scope of its own keeps
      // the notice that such a page was not verified. Build and meta advice has no such notice, so the reading must settle it.
      const labelsPending = labelsRead && (freshness.metadataConflict === true && !input.requestedVersion
        || freshness.metadataUnverified === true && (input.mode !== 'guide' || Boolean(input.edition || input.platform || input.region)));
      if (labelsPending) for (const label of PAGE_LABELS) delete freshness[label];
      const editionNamed = readable && acquiredIdentity.status !== 'conflict' && gamingClearEditionReadable(document, input, freshness.edition);
      const editionPending = editionNamed || acquiredIdentity.restricted === true;
      const scopePending = identityPending || editionPending || labelsPending ? [...(identityPending ? [gamingClearScopeNames(input.game)] : []),
        ...(editionNamed ? [gamingClearScopeNames(input.game, input.edition)] : []),
        // A page that carries no platform or region label restricts neither, whatever else is wrong with its labels.
        ...(labelsPending ? [...(input.platform && statesGamingScopeLabel(document, 'platform') ? [gamingPlatformNames(input.platform)] : []),
          ...(input.region && statesGamingScopeLabel(document, 'region') ? [[input.region]] : []),
          ...(input.requestedVersion ? [[input.requestedVersion]] : [])] : [])] : undefined;
      // Whatever a reading finds, a page of unresolved scope is never stored.
      if (scopePending) policy = { ...policy, durableAllowed: false, autoStoreAllowed: false };
      const editionOnlyIdentityOutcome = acquiredIdentity.reasonCodes.length > 0
        && acquiredIdentity.reasonCodes.every(reason => reason.startsWith('EDITION_'));
      const gameIdentityVerified = acquiredIdentity.status === 'verified' || acquiredIdentity.gameIdentityVerified === true;
      updateGamingSourceEvaluation(evaluation, 'identity', gameIdentityVerified ? 'passed' : 'unknown',
        gameIdentityVerified ? 'ACQUIRED_IDENTITY_VERIFIED' : 'GAME_IDENTITY_UNVERIFIED', {
        identityRuleId: identityDiagnostic.ruleId, identityCategory: identityDiagnostic.evidenceCategory,
        identitySubjectKind: identityDiagnostic.subjectKind, identityScope: identityDiagnostic.scope,
        identityDetermination: identityDiagnostic.determination, contentHash
      });
      // Reviewed official applicability sources need not contain gameplay claims.
      // Their existing identity, adapter and CLEAR role gates still apply; the
      // evidence selector cannot use an index/status role as gameplay support.
      const officialApplicability = isReviewedOfficialCurrentnessSource(policy) && gameIdentityVerified
        && (freshness.metadataConflict === true || freshness.currentnessMetadata?.status === 'verified'
          || Boolean(freshness.currentnessMetadata?.requiredArticlePatch)
          || policy.currentness !== 'current_index' && Boolean(freshness.patch || freshness.sourceUpdatedAt));
      // An official listing whose adapter found no release links is unreadable
      // for this role. A nominal news heading supplies neither gameplay nor a
      // contrary identity claim; other accepted guides retain qualified advice.
      if (isReviewedOfficialCurrentnessSource(policy) && policy.currentness === 'current_index'
        && acquiredIdentity.status !== 'conflict' && !freshness.metadataConflict
        && freshness.currentnessMetadata?.status === 'incomplete'
        && freshness.currentnessMetadata.reasons.includes('OFFICIAL_INDEX_LINKS_REQUIRED')) {
        reject('INSUFFICIENT_EXTRACTION'); continue;
      }
      if (!officialApplicability && acquiredIdentity.status !== 'conflict'
        && !structural.hasIntactUsableUnit && (quality === 'unusable' || quality === 'metadata-only')) {
        // The rules recognize no gameplay statement in this text. A reading may.
        if (!readable || grade(true) === 'unusable' || grade(true) === 'metadata-only') {
          retainOfficialMetadataConflict();
          retainForInspection(quality === 'metadata-only' ? 'INSUFFICIENT_GAMEPLAY_EVIDENCE' : 'INSUFFICIENT_EXTRACTION'); continue;
        }
      }
      if (acquiredIdentity.status !== 'verified' && !editionOnlyIdentityOutcome && !identityPending) {
        retainOfficialMetadataConflict();
        retainForInspection(acquiredIdentity.reasonCodes.includes('GAME_MISMATCH') ? 'GAME_MISMATCH' : 'GAME_IDENTITY_UNVERIFIED');
        continue;
      }

      if (gameScoped.status === 'unverified') { retainForInspection('GAME_IDENTITY_UNVERIFIED'); continue; }
      if (editionOnlyIdentityOutcome && acquiredIdentity.status === 'conflict') {
        retainOfficialMetadataConflict();
        reject('EDITION_CONFLICT'); continue;
      }
      if (normalizeGamingGameIdentity(freshness.game) !== normalizeGamingGameIdentity(input.game)) {
        identityDiagnostic = { ruleId: 'gaming.identity.freshness_game_conflict', evidenceCategory: 'acquired_anchors' };
        reject('GAME_MISMATCH'); continue;
      }
      const scoped = selectGamingSourceEditionScopedEvidence(evidenceDocument, { ...input, semanticEvidence: evidenceReading }, freshness.edition);
      if (scoped.reasonCodes.includes('GAME_MISMATCH')) {
        identityDiagnostic = { ruleId: 'gaming.identity.structured_game_conflict', evidenceCategory: 'structured_field' };
        reject('GAME_MISMATCH'); continue;
      }
      if (scoped.status === 'conflict') {
        identityDiagnostic = { ruleId: 'gaming.identity.edition_scope_conflict', evidenceCategory: 'edition_scope' };
        reject('EDITION_CONFLICT'); continue;
      }
      if (scoped.status === 'unverified' && scoped.reasonCodes.length && !editionPending) {
        identityDiagnostic = { ruleId: 'gaming.identity.edition_scope_unverified', evidenceCategory: 'edition_scope' };
        retainForInspection('EDITION_UNVERIFIED'); continue;
      }
      if (input.edition && !editionPending && !gamingEditionEvidenceMatchesRequest(freshness.edition, input.edition, input)) {
        identityDiagnostic = { ruleId: 'gaming.identity.edition_applicability', evidenceCategory: 'edition_scope' };
        retainForInspection(freshness.edition ? 'EDITION_CONFLICT' : 'EDITION_UNVERIFIED'); continue;
      }
      if (!input.edition && freshness.edition && !gamingEditionEvidenceMatchesRequest(freshness.edition, undefined, input)
        && !gamingRegistryRecognizesEdition(input.game, freshness.edition)) {
        identityDiagnostic = { ruleId: 'gaming.identity.edition_scope_unverified', evidenceCategory: 'edition_scope' };
        retainForInspection('EDITION_UNVERIFIED'); continue;
      }
      const applies = (values: string[] | undefined, wanted: string | undefined) => !values?.length
        || values.some(value => value.toLowerCase() === 'all' || value.toLowerCase() === wanted?.toLowerCase());
      if (freshness.platforms?.length && !gamingPlatformEvidenceMatchesRequest(freshness.platforms, input.platform)) {
        if (input.platform || gamingApplicabilityScopeRequired(input, 'platform')) {
          reject(input.platform ? 'PLATFORM_MISMATCH' : 'PLATFORM_UNVERIFIED'); continue;
        }
        if (input.discoveryType === 'currentness_verification') {
          if (!v2 || !gamingReviewedPatchPlatforms(freshness, input.prompt)) {
            reject('PLATFORM_UNVERIFIED'); continue;
          }
          // Reporting the publisher's listed platforms grants no durable source approval.
          policy = { ...policy, durableAllowed: false, autoStoreAllowed: false };
        }
      }
      if (!applies(freshness.regions, input.region) && (input.region || gamingApplicabilityScopeRequired(input, 'region')
        || input.discoveryType === 'currentness_verification')) { reject(input.region ? 'REGION_MISMATCH' : 'REGION_UNVERIFIED'); continue; }
      if (freshness.metadataConflict) {
        // A rejected, scoped official contradiction remains negative evidence. Dropping
        // it would let another accepted index falsely appear unanimous.
        retainOfficialMetadataConflict();
        reject('CONTRADICTORY_SOURCE_METADATA'); continue;
      }
      const candidateId = randomUUID();
      freshness.id = candidateId;
      const storageGame = input.edition && resolveGamingGuideIdentity(input.game, input.edition) !== normalizeGamingGameIdentity(input.game)
        ? `${input.game} ${input.edition}` : input.game;
      const remainingMs = deadlineAt - Date.now();
      const authorityRestrictionCount = remainingMs > 0
        && (context.storagePolicy === 'ask_before_store' || context.storagePolicy === 'auto_store_approved')
        ? await captureGamingSourceAuthorityRestrictionCount(storageGame, document.canonicalUrl, signal, remainingMs) : undefined;
      const assessed = { subjectId: candidateId, subjectHash: contentHash, actorScopeHash: actorHash(context.actorKey), sourcePolicy: policy, now: now(),
        ...(v2 ? { allowPartialCoverage: true, allowSourceScopedDelivery: input.discoveryType !== 'currentness_verification' } : {}) };
      const sourceAssessment = assessGamingClearSource({ ...input, semanticEvidence: readingPath }, document, { ...assessed, freshness,
        onIdentityAssessment: identity => { identityDiagnostic = identity.diagnostic; }, ...(evidenceReading ? { evidenceReading } : {}),
        ...(labelsPending ? { labelsPending } : {}) });
      sourceAssessed = true;
      // Storage never follows from a reading. A page that the rules by themselves would refuse, or whose labels they could not tell apart, serves this
      // request only.
      if (evidenceReading && policy.durableAllowed && (readLabels(labelsRead, false).metadataUnverified && !freshness.metadataUnverified
        || !['accept', 'partial'].includes(assessGamingClearSource(input, document, { ...assessed, freshness: readLabels(false, false) }).decision)))
        policy = { ...policy, durableAllowed: false, autoStoreAllowed: false };
      if (sourceAssessment.gates.identity === 'verified') updateGamingSourceEvaluation(evaluation, 'identity', 'passed', 'ACQUIRED_IDENTITY_VERIFIED', {
        identityRuleId: identityDiagnostic?.ruleId, identityCategory: identityDiagnostic?.evidenceCategory,
        identitySubjectKind: identityDiagnostic?.subjectKind, identityScope: identityDiagnostic?.scope,
        identityDetermination: identityDiagnostic?.determination, contentHash
      });
      updateGamingSourceEvaluation(evaluation, 'applicability', sourceAssessment.gates.compatibility === 'verified' ? 'passed' : 'unknown', 'APPLICABILITY_EVALUATED');
      const freshnessGate = sourceAssessment.gates.freshness;
      updateGamingSourceEvaluation(evaluation, 'freshness', freshnessGate === 'verified' ? 'passed' : freshnessGate === 'not_applicable' ? 'not_applicable' : 'unknown',
        freshnessGate === 'verified' ? 'FRESHNESS_VERIFIED' : freshnessGate === 'not_applicable' ? 'FRESHNESS_NOT_APPLICABLE' : 'FRESHNESS_UNVERIFIED');
      logger.info('gaming.clear.source.completed', { requestId: context.requestId, traceId: context.traceId,
        rubricVersion: sourceAssessment.rubricVersion, profile: sourceAssessment.profile, policyProfile: sourceAssessment.policyProfile,
        workflowId: context.workflowId, submittedIndex, candidateReference, acquisition: acquisitionDiagnostic,
        extraction: extractionDiagnostic, missingClaimFields, identity: identityDiagnostic,
        sourceRole: sourceAssessment.sourceRole, subjectHash: contentHash, assessmentMethod: sourceAssessment.assessmentMethod,
        assessmentStatus: sourceAssessment.assessmentStatus, dimensionScores: sourceAssessment.dimensionScores,
        overall: sourceAssessment.overall, decision: sourceAssessment.decision, blockingFindingCount: sourceAssessment.blockingFindings.length,
        elapsedMs: Date.now() - sourceStartedAt, budgetOutcome: 'within_existing_acquisition_budget' });
      const identityReasons = sourceAssessment.dimensionScores.alignment.reasonCodes;
      if (!['accept', 'partial'].includes(sourceAssessment.decision)
        || identityReasons.some(reason => ['GAME_MISMATCH', 'GAME_IDENTITY_UNVERIFIED', 'EDITION_CONFLICT', 'EDITION_UNVERIFIED', 'EDITION_REQUIRED'].includes(reason)
          && !(identityPending && reason === 'GAME_IDENTITY_UNVERIFIED') && !(editionPending && reason === 'EDITION_UNVERIFIED'))) {
        // Unknown applicability can be retained for later owner reassessment;
        // every other required gate and all acquired conflict guards still pass.
        if (sourceAssessment.gates.compatibility === 'unknown'
          && Object.entries(sourceAssessment.gates).every(([gate, state]) => gate === 'compatibility' || state === 'verified' || gate === 'freshness' && state === 'not_applicable')
          && sourceAssessment.blockingFindings.every(finding => finding.code === 'COMPATIBILITY_UNVERIFIED')) {
          retainForInspection('COMPATIBILITY_UNVERIFIED'); continue;
        }
        reject(identityReasons.find(reason => ['GAME_MISMATCH', 'EDITION_CONFLICT'].includes(reason))
          ?? identityReasons.find(reason => ['GAME_IDENTITY_UNVERIFIED', 'EDITION_UNVERIFIED', 'EDITION_REQUIRED'].includes(reason))
          ?? sourceAssessment.dimensionScores.leverage.reasonCodes.find(reason => reason === 'QUESTION_COVERAGE_INSUFFICIENT')
          ?? sourceAssessment.blockingFindings.find(finding => ['PATCH_MISMATCH', 'NOT_YET_EFFECTIVE', 'NO_LONGER_EFFECTIVE'].includes(finding.code))?.code
          ?? sourceAssessment.blockingFindings[0]?.code ?? 'GAMING_CLEAR_SOURCE_REJECTED'); continue;
      }
      const applicableDocument = scoped.status === 'verified' ? { ...evidenceDocument, text: scoped.text, evidenceUnits: scoped.units } : evidenceDocument;
      const applicableText = scoped.status !== 'verified' ? intactText : evidenceReading ? gamingClearIntactSourceText(applicableDocument, true) : scoped.text;
      const applicableProse = openingOnly ? gamingClearIntactProseText(applicableDocument) : undefined;
      const chunks = await chunkGamingDocument(applicableProse === undefined ? applicableText
        : gamingClearScopedArticleText(document, applicableProse, input.game),
        // The text of a page that is read leaves its labels out. One that a row repeats would be found there, and cut that row in two.
        { signal, evidenceUnits: openingOnly ? [] : applicableDocument.evidenceUnits?.filter(unit => !evidenceReading || !isGamingDocumentMetadataUnit(unit)) });
      callerSignal?.throwIfAborted();
      if (v2 && (acquisitionSignal?.aborted || Date.now() >= deadlineAt)) { reject('SOURCE_TIMEOUT'); continue; }
      // Use the original acquired headings before display metadata is redacted.
      // Overview-only prose cannot supply claim coverage; intact records and
      // independently stated gameplay facts retain their existing selection.
      // A suggested page/section title can only prioritize an acquired match
      // after identity, applicability, CLEAR and the relevance floor. Never
      // copy a submitted label into source metadata or evidence.
      const suggested = v2 && candidate.title ? terms.filter(term => gamingTermCoverage(candidate.title!, [term]) === 1) : [];
      const requestRequirements = v2 ? (requirements ??= buildGamingRequestRequirements(input)) : [];
      const overviewOnly = (chunk: { text: string; evidenceUnits?: readonly unknown[] }) => !chunk.evidenceUnits?.length
        && isGamingDocumentOverviewOnly(chunk.text, document.metadata, input.game);
      // A release article that verification brings in can be read as well, when the closed report cannot print the answer.
      const readsRecords = evidenceReading || v2 && context.evidenceReading === true && policy.currentness === 'article';
      const passages = readsRecords ? joinGamingTableRows(chunks.text, chunks.chunks) : chunks.chunks;
      let records = passages.filter(chunk => readsRecords || !overviewOnly(chunk)).map(chunk => ({
        recordId: `${candidateId}:${chunk.ordinal}`, recordType: input.mode === 'guide' ? 'guide' as const : input.mode === 'build' ? 'build' as const : 'meta' as const,
        title: document.metadata.title ?? null, searchText: chunk.text,
        normalized: { text: chunk.text, ...(chunk.evidenceUnits?.length ? { evidenceUnits: chunk.evidenceUnits } : {}), chunk: { ordinal: chunk.ordinal, totalChunks: chunk.totalChunks,
          startChar: chunk.startChar, endChar: chunk.endChar, headingPath: chunk.headingPath } },
        sourceId: candidateId, publicUrl: publicUrl!, sourceType: policy.category, revisionId: contentHash, contentHash,
        clearSourceAssessment: sourceAssessment, transientSourceEvidence: true as const,
        fetchedAt: now(), publishedAt: null, provenance: { resolverId: document.resolution.resolverId,
          resolverVersion: document.resolution.resolverVersion, resolutionStrategy: document.resolution.strategy,
          // A page whose edition only a reading can settle is not labelled with the requested one.
          gameName: input.game, edition: freshness.edition ?? (editionPending ? undefined : input.edition), gamingClear: sourceAssessment,
          approvedContentHash: contentHash, hybridFreshness: { ...freshness } },
        relevance: overviewOnly(chunk) ? 0 : Math.max(gamingTermCoverage(chunk.text, terms), v2 && (hasGamingRelevantGuideContribution(chunk.text, input, requestRequirements)
          || requestRequirements.some(requirement => gamingTermCoverage(chunk.text, requirement.terms) === 1)) ? 0.25 : 0)
      }));
      // Shared words order the records of a source whose evidence is read. They refuse none: a page that answers
      // in other words is still read, from its beginning when nothing ranks higher.
      records = readsRecords ? records.map(record => ({ ...record, relevance: Math.max(record.relevance, MIN_READ_RELEVANCE) }))
        .sort((left, right) => right.relevance - left.relevance || left.normalized.chunk.ordinal - right.normalized.chunk.ordinal)
        .slice(0, MAX_READ_RECORDS) : records.filter(record => record.relevance >= 0.25);
      if (acquiredIdentity.restricted) {
        const restricted = keepRestrictingBlocks(records, chunks.text, block => gamingEditionRequirements(block, false, !input.edition).length > 0
          || withoutOpenEditionClaims(block, input.game) !== block);
        if (!restricted) { retainForInspection('EDITION_UNVERIFIED'); continue; }
        ({ records, restrictedBy: freshness.restrictedBy } = restricted);
      }
      if (suggested.length) for (const record of records)
        record.relevance = Math.min(1, record.relevance + 0.04 * gamingTermCoverage(record.searchText, suggested));
      // An official index/status page can verify applicability even when it does not cover the gameplay anchor.
      if (!records.length && !['current_index', 'live_status'].includes(policy.currentness)
        && input.discoveryType !== 'currentness_verification') { reject('QUESTION_COVERAGE_INSUFFICIENT'); continue; }
      updateGamingSourceEvaluation(evaluation, 'relevance', records.length ? 'passed' : 'not_applicable', 'GAMEPLAY_CONTRIBUTION_VERIFIED');
      updateGamingSourceEvaluation(evaluation, 'generation', 'not_run', 'GENERATION_NOT_EVALUATED');
      const sourceContext = { ...pickGamingPlayerContext(input), game: input.game, prompt: input.prompt, mode: input.mode,
        // Membership reprojects the exact same independently owned passage.
        ...(input.procedureFocus ? { procedureFocus: input.procedureFocus } : {}),
        ...(input.coverageIntent ? { coverageIntent: input.coverageIntent } : {}),
        requestedVersion: input.requestedVersion, region: input.region,
        ...(input.freshnessRequirement ? { freshnessRequirement: input.freshnessRequirement } : {}) };
      const artifact: GamingHybridAcceptedCandidate = { candidateId, actorScopeHash: actorHash(context.actorKey),
        ...(context.workflowId ? { workflowId: context.workflowId } : {}), contentHash,
        policyVersion: GAMING_HYBRID_CANDIDATE_POLICY_VERSION, expiresAt: now().getTime() + GAMING_HYBRID_CANDIDATE_LIMITS.artifactTtlMs,
        game: storageGame,
        recordType: input.mode,
        publicUrl, document: { ...document, rawDocument: undefined }, freshness, sourcePolicy: policy,
        sourceAssessment, assessmentBinding: sourceAssessmentBinding(sourceAssessment, sourceContext, authorityRestrictionCount), sourceContext,
        ...(authorityRestrictionCount === undefined ? {} : { authorityRestrictionCount }),
        sourceMetadataBinding: sourceMetadataBinding(freshness, policy), ...(v2 ? { evidenceRecords: records } : {}),
        ...(evidenceReading ? { evidenceReading } : {}), ...(scopePending ? { scopePending } : {}) };
      const binding = Object.freeze({ candidateId });
      authorityObservations.set(binding, observations);
      await assertGamingHybridAuthorityCurrent([binding], signal);
      authorityBindings.set(artifact, binding);
      acceptedAuthorityRestrictions.set(artifact, { count: authorityRestrictionCount, game: storageGame, canonicalUrl: document.canonicalUrl });
      accepted.push(artifact);
      evaluationCandidateIds.set(evaluation, candidateId);
      allRecords.push(...records);
      decisions.push({ submittedIndex, ...(origin ? { origin } : {}), candidateId, url: publicUrl,
        decision: policy.durableAllowed && sourceAssessment.qualityEligible && !document.metrics.truncated ? 'eligible_for_ingestion' : 'accepted_transient',
        reasonCodes: [identityPending ? 'GAME_IDENTITY_PENDING' : editionPending ? 'EDITION_PENDING' : labelsPending ? 'APPLICABILITY_PENDING' : records.length ? 'VALIDATED_RELEVANT_CONTENT' : 'VALIDATED_APPLICABILITY_SOURCE',
          ...(document.metrics.truncated ? ['EXTRACTION_PARTIAL'] : [])], sourceCategory: policy.category, contentHash });
      // A reviewed index may require one exact article. Complete that relationship inside
      // this operation's existing document/time budget; arbitrary links and articles cannot recurse.
      const currentness = freshness.currentnessMetadata;
      const requiredUrl = currentness?.requiredArticleUrl;
      if (input.discoveryType === 'currentness_verification' && !origin
        && policy.authority === 'official' && policy.category === 'official_updates' && policy.currentness === 'current_index'
        && currentness?.adapterVersion === GAMING_CURRENTNESS_ADAPTER_VERSION && currentness.ruleId === policy.ruleId
        && currentness.status === 'incomplete' && currentness.requiredArticlePatch && requiredUrl
        && queue.length < GAMING_HYBRID_CANDIDATE_LIMITS.count) {
        const admission = sanitizeGamingDiscoveryCandidateUrl(requiredUrl);
        const companionPolicy = (dependencies.sourcePolicy ?? assessGamingSourcePolicy)(requiredUrl, input.game);
        if (admission.url === requiredUrl && !admission.rejected && new URL(requiredUrl).protocol === 'https:'
          && companionPolicy.authority === 'official' && companionPolicy.category === 'official_updates'
          && companionPolicy.currentness === 'article' && currentness.requiredArticleRuleIds?.includes(companionPolicy.ruleId ?? '')
          && !seen.has(requiredUrl) && !queue.some(item => sanitizeGamingDiscoveryCandidateUrl(item.candidate.url).url === requiredUrl)) {
          queue.push({ candidate: { url: requiredUrl }, submittedIndex, origin: 'required_official_article' });
        }
      }
    } catch (error) {
      if (callerSignal?.aborted) throw error;
      if (error instanceof GamingDocumentAcquisitionError) acquisitionDiagnostic = { ...error.acquisition };
      if (acquisitionSignal?.aborted) { reject('SOURCE_TIMEOUT'); continue; }
      if (typeof error === 'object' && error !== null && 'code' in error && error.code === 'EVIDENCE_REVALIDATION_REQUIRED') {
        currentnessFailureBlocksAdvisory = true;
        reject('EVIDENCE_REVALIDATION_REQUIRED'); continue;
      }
      if (error instanceof GamingDocumentAcquisitionError) {
        // Public acquisition reasons remain bounded. Preserve the internal
        // integrity/security distinction so an unavailable index cannot hide it.
        const unavailable = ['DNS_FAILED', 'FETCH_FAILED', 'CONNECTION_FAILED', 'DEADLINE_EXCEEDED', 'HTTP_RESPONSE_UNUSABLE', 'CONDITIONAL_CONTENT_UNAVAILABLE'];
        if (!unavailable.includes(error.acquisition.subreason) || error.status === 401 || error.status === 403)
          currentnessFailureBlocksAdvisory = true;
        reject(error.code); continue;
      }
      const status = (error as { response?: { status?: number } })?.response?.status;
      reject(status === 401 || status === 403 ? 'SOURCE_INACCESSIBLE' : status && [301, 302, 303, 307, 308].includes(status)
        ? 'REDIRECT_NOT_ALLOWED' : error instanceof Error && /(?:timeout|deadline|abort)/iu.test(error.name + error.message)
          ? 'SOURCE_TIMEOUT' : 'SOURCE_FETCH_FAILED');
    }
  }
  const limits = { chunkChars: getGamingRagChunkChars(), maxChunks: getGamingRagMaxChunks(),
    maxSources: Math.min(3, getGamingRagMaxSources()), maxContextChars: getGamingWebContextMaxChars(), structuredEvidenceChars: 8_000 };
  // Rank the complete bounded document before the existing selector's top-20 bound.
  allRecords.sort((a, b) => b.relevance - a.relevance || a.recordId.localeCompare(b.recordId));
  const selected = (dependencies.selectEvidence ?? selectStoredGamingEvidence)(allRecords, v2 ? { ...selectionInput,
    requiredSourceIds: requiredGamingHybridSourceIds(input, accepted) } : selectionInput, limits, undefined, assessGamingRequestCoverage);
  const knowledge = formatStoredGamingEvidence(selected, input, limits);
  retainHybridJudgeSpans(knowledge.evidence, accepted, false, context.evidenceReading === true);
  if (context.evidenceReading) retainHybridSourceScope(knowledge.sources, accepted, knowledge.evidence);
  knowledge.context = knowledge.context.replaceAll('Origin: stored gaming knowledge;', 'Origin: backend-validated transient Gaming evidence;');
  const selectedIds = new Set(knowledge.sources.map(source => source.sourceId));
  for (const evaluation of evaluations) {
    const candidateId = evaluationCandidateIds.get(evaluation);
    if (candidateId) {
      const selectedRecords = knowledge.evidence?.filter(chunk => chunk.sourceId === candidateId).length ?? 0;
      updateGamingSourceEvaluation(evaluation, 'selection', selectedIds.has(candidateId) ? 'passed' : 'unknown',
        selectedIds.has(candidateId) ? 'EVIDENCE_SELECTED' : 'EVIDENCE_NOT_SELECTED', { selectedRecords });
    }
  }
  logger.info('gaming.hybrid.candidates_evaluated', { requestId: context.requestId, traceId: context.traceId,
    policyVersion: GAMING_HYBRID_CANDIDATE_POLICY_VERSION, candidateCount: submittedCandidates.length,
    evaluatedCandidateCount: queue.length, requiredArticleCount: queue.filter(item => item.origin === 'required_official_article').length,
    acceptedCount: accepted.length, rejectedCount: decisions.filter(decision => decision.decision === 'rejected').length,
    poolRecordCount: allRecords.length, selectedRecordCount: selected.length,
    formattedOutRecordCount: selected.length - (knowledge.evidence?.length ?? 0),
    selectionOutcome: !allRecords.length ? 'NO_ACCEPTED_GAMEPLAY_RECORDS' : !selected.length ? 'NO_COVERAGE_SET'
      : !knowledge.evidence?.length ? 'FORMATTING_BUDGET_EXHAUSTED' : 'EVIDENCE_SELECTED',
    selectedChunkCount: knowledge.evidence?.length ?? 0, selectedContextChars: knowledge.context.length,
    decisions: decisions.map(decision => ({ candidateId: decision.candidateId, decision: decision.decision, reasons: decision.reasonCodes })) });
  return { decisions, accepted, ...(retained.length ? { retained } : {}), knowledge, evaluations: evaluations.map(projectGamingSourceEvaluation), acquisitionWorkMs: Math.max(0, Date.now() - acquisitionStartedAt), ...(currentnessEvidence.length ? { currentnessEvidence } : {}),
    ...(currentnessFailureBlocksAdvisory ? { currentnessFailureBlocksAdvisory } : {}) };
  } catch (error) {
    for (const evaluation of evaluations) if (evaluation.outcome !== 'rejected') {
      rejectGamingSourceEvaluation(evaluation, callerSignal?.aborted ? 'REQUEST_CANCELLED' : 'EVIDENCE_SELECTION_FAILED');
    }
    throw error;
  } finally {
    for (const evaluation of evaluations) logger.info('gaming.source.evaluation', { ...projectGamingSourceEvaluation(evaluation) });
  }
}

/** Artifact validity never comes from discovery hints or caller-selected IDs. */
function validGamingHybridArtifact(candidate: GamingHybridAcceptedCandidate,
  context: { actorKey: string; workflowId: string; now?: number }): boolean {
  return candidate.actorScopeHash === actorHash(context.actorKey) && candidate.workflowId === context.workflowId
    && candidate.expiresAt > (context.now ?? Date.now()) && candidate.policyVersion === GAMING_HYBRID_CANDIDATE_POLICY_VERSION
    && candidate.publicUrl === candidate.document.publicUrl
    && isResolvedGamingDocumentIdentityVerified(candidate.document, candidate.document.requestedUrl)
    && candidate.contentHash === hashGamingApprovedDocument(candidate.document)
    && candidate.sourceAssessment?.rubricVersion === GAMING_CLEAR_VERSION
    && candidate.sourceAssessment.subjectHash === candidate.contentHash
    && authorityRestrictionBound(candidate)
    && candidate.assessmentBinding === sourceAssessmentBinding(candidate.sourceAssessment, candidate.sourceContext, candidate.authorityRestrictionCount)
    && candidate.sourceMetadataBinding === sourceMetadataBinding(candidate.freshness, candidate.sourcePolicy);
}

/** The admitted request identity excludes only what source acquisition itself excludes. */
export function gamingHybridAdmittedSourceIdentity(url: string): string | undefined {
  const admission = sanitizeGamingDiscoveryCandidateUrl(url);
  if (!admission.url || admission.rejected || new URL(admission.url).protocol !== 'https:') return undefined;
  try { return describeGamingDocumentSource(admission.url).publicUrl; }
  catch { return undefined; }
}

/** Original supplied URL identity is backend-intake data, never a publisher/ranking hint. */
function requiredGamingHybridSourceIds(input: GamingStoredKnowledgeInput,
  accepted: readonly GamingHybridAcceptedCandidate[]): string[] {
  const requiredUrls = new Set((input.guideUrls ?? []).map(gamingHybridAdmittedSourceIdentity));
  return accepted.filter(candidate => requiredUrls.has(candidate.document.requestedUrl)).map(candidate => candidate.candidateId);
}

/** Rebuild the record's text boundary from acquisition and the bound source assessment. */
function gamingHybridRecordTextBinding(candidate: GamingHybridAcceptedCandidate): { text: string; articleScoped: boolean; prose?: string } {
  const articleScoped = candidate.evidenceReading !== true && candidate.sourceAssessment.dimensionScores.alignment.reasonCodes.includes('ACQUIRED_ARTICLE_SCOPE_IDENTITY');
  const { sourceContext, freshness } = candidate;
  const document = readablePage(candidate.document, candidate.evidenceReading === true);
  const gameScoped = selectGamingGameScopedDocument(document, sourceContext.game, candidate.evidenceReading ? 'evidence' : undefined);
  if (gameScoped.status === 'conflict' || gameScoped.status === 'unverified') return { text: '', articleScoped: true };
  const selected = gameScoped.status === 'projected' ? gameScoped.document : document;
  const scoped = selectGamingSourceEditionScopedEvidence(selected, { ...sourceContext, semanticEvidence: true }, freshness.edition);
  if (scoped.status === 'conflict' || scoped.status === 'unverified' && scoped.reasonCodes.length) return { text: '', articleScoped: true };
  const prose = gamingClearIntactProseText(scoped.status === 'verified'
    ? { ...selected, text: scoped.text, evidenceUnits: scoped.units } : selected);
  // Records are cut from the acquired page, or from what is left of it without the sentences that belong to another game.
  if (!articleScoped) return { text: [...new Set([document, selected])].map(item => gamingClearIntactSourceText(item, true)).join('\n\n'), articleScoped, prose };
  const text = normalizeGamingDocumentChunkText(gamingClearScopedArticleText(document, prose, sourceContext.game)).text;
  return { text, articleScoped, prose: text };
}

/** Retain governing context from the same assessed acquisition, including
 * neighbors without query hits. Neither submitted labels nor snippets qualify. */
function retainHybridJudgeSpans(chunks: readonly GamingStoredEvidenceChunk[] | undefined,
  accepted: readonly GamingHybridAcceptedCandidate[], semantic = false, evidenceReading = semantic) {
  for (const candidate of accepted) {
    const selected = chunks?.filter(chunk => chunk.sourceId === candidate.candidateId
      && chunk.publicUrl === candidate.publicUrl && chunk.revisionId === candidate.contentHash && !chunk.evidenceUnits?.length);
    if (!selected?.length) continue;
    const { prose } = gamingHybridRecordTextBinding(candidate);
    for (const chunk of selected) chunk.judgeSpan = hybridJudgeSpan(chunk, prose ?? '', candidate.sourceContext, semantic, evidenceReading);
  }
}

/** The labels of a page that are no part of its evidence, and the rows that belong to something else, as the page prints them. */
function scopeLabels({ document, sourceContext, evidenceReading, freshness }: GamingHybridAcceptedCandidate): string[] {
  if (!evidenceReading) return [];
  const scoped = selectGamingGameScopedDocument(document, sourceContext.game, 'evidence');
  const edition = selectGamingSourceEditionScopedEvidence(scoped.document, { ...sourceContext, semanticEvidence: true }, freshness.edition);
  const left = (document.evidenceUnits ?? []).filter(unit => scoped.excludedUnitIds.includes(unit.id)
    || edition.reasonCodes.includes('OTHER_EDITION_RECORDS_EXCLUDED') && !edition.units.some(kept => kept.id === unit.id));
  // "In Minecraft these times hold. The gate opens at dusk." The second sentence depends on the first, which is no evidence for this game.
  const leads = scoped.leftOut.filter(reference => {
    const behind = document.text.slice(document.text.indexOf(reference) + reference.length);
    return /^[ \t]+\S/u.test(behind) || /\b(?:these|this|those|following|below|here)\b/iu.test(reference);
  });
  return [...document.evidenceUnits?.filter(isGamingDocumentMetadataUnit) ?? [], ...left].map(unit => unit.text).concat(leads).map(line => line.replace(/\s+/gu, ' ').trim())
    .filter(line => line && line.length <= 300).slice(0, 12);
}

/** What each page says it is about, and the names that a reading has to find there where the backend could not settle its
 * game or edition. Every lane needs both: without them a page of unresolved scope would pass for an established one. */
function retainHybridSourceScope(sources: readonly GamingStoredKnowledgeSource[], accepted: readonly GamingHybridAcceptedCandidate[],
  selected?: readonly GamingStoredEvidenceChunk[]) {
  for (const candidate of accepted) {
    const own = sources.filter(source => source.sourceId === candidate.candidateId);
    if (!own.length) continue;
    // Read a page once, however many of its records are offered.
    const page = gamingGameScopedText(candidate.document, candidate.sourceContext.game, candidate.evidenceReading);
    const label = page.metadata.articleScope?.label;
    // A label by itself is no evidence, and a row of another game or edition is left out. Every model is told of both here.
    const labels = scopeLabels(candidate);
    const scopeLines = [...labels, ...(label ? gamingSourceScopeLines({ text: '', metadata: { title: label } }) : []), ...gamingSourceScopeLines(page)].filter((line, index, all) => all.indexOf(line) === index);
    // Where the reading has to find the name of the game, the lines that hold it come first.
    const named = candidate.scopePending ? scopeLines.filter(line => gamingNamePlaces(line, candidate.sourceContext.game).length) : [];
    scopeLines.splice(0, scopeLines.length, ...named, ...scopeLines.filter(line => !named.includes(line)));
    // Where a passage that restricts the page is not shown, no line can settle the page: an empty list of names is held by none.
    const unseen = selected && candidate.freshness.restrictedBy?.some(id => !selected.some(chunk => chunk.recordId === id));
    const scopePending = unseen ? [[]] : candidate.scopePending;
    for (const source of own) Object.assign(source, { scopeLines }, scopePending ? { scopePending } : {});
  }
}

/** The semantic lane's evidence is an admitted record read whole, so its
 * witness is a range that holds the whole record. Otherwise recover the
 * excerpt's witness, except where the page's own text rules the record out.
 * Ranked excerpts are read before delivery too unless the wording checks
 * decide, so there each one falls back to the range it was taken from. */
function hybridJudgeSpan(chunk: GamingStoredEvidenceChunk, prose: string, input: GamingHybridAcceptedCandidate['sourceContext'],
  semantic: boolean, evidenceReading: boolean): GamingStoredEvidenceChunk['judgeSpan'] {
  if (!semantic) return evidenceReading ? gamingExcerptJudgeSpan(chunk, prose, input) : gamingJudgeSpan(chunk, prose, input);
  const whole = gamingRecordJudgeSpan(chunk, prose, input);
  if (whole !== null) return whole;
  return gamingRecordWitnessWithheld(chunk, prose, input) ? null : gamingJudgeSpan(chunk, prose, input);
}

/** What a page's own labels say about the release it describes. */
const PAGE_LABELS = ['metadataConflict', 'metadataUnverified', 'edition', 'platforms', 'regions', 'patch', 'build', 'season', 'mechanicValues',
  'effectiveFrom', 'effectiveUntil', 'baselineForPatches', 'baselineForBuilds'] as const satisfies ReadonlyArray<keyof GamingFreshnessEvidence>;

/** The rank of a record that shares no word with the question, and how many records of one source are kept to choose from. */
const MIN_READ_RELEVANCE = 0.01;
const MAX_READ_RECORDS = 96;

/**
 * A sentence about what needs an expansion or an edition can restrict any fact of its page. Every paragraph or row that holds one stays with the page: in a record that
 * is kept, or as a record of its own. Beside them stand the best records that a reading surely has room for. Nothing of the page is used without them, and
 * nothing is returned where one cannot be shown.
 */
function keepRestrictingBlocks<R extends { recordId: string; searchText: string; relevance: number; normalized: { text: string; evidenceUnits?: unknown;
  chunk: { ordinal: number; totalChunks: number; startChar: number; endChar: number } } }>(records: readonly R[], text: string,
  restricts: (block: string) => boolean): { records: R[]; restrictedBy: string[] } | undefined {
  const blocks = [...text.matchAll(/[^\n]+/gu)].filter(block => restricts(block[0])).map(block => ({ start: block.index, end: block.index + block[0].length }));
  // A restriction that runs across blocks would be lost.
  if (!blocks.length || restricts(blocks.reduceRight((rest, { start, end }) => rest.slice(0, start) + '.' + rest.slice(end), text).replace(/\n+/gu, ' '))) return;
  // Each passage is shown behind its address and labels. The last selection before the answer has room for them less the notices of the page.
  const cost = (length: number) => length + 180;
  let room = getGamingWebContextMaxChars() - FINAL_SELECTION_RESERVE_CHARS / 2 - blocks.reduce((sum, { start, end }) => sum + cost(end - start), 0);
  if (room <= 0 || blocks.some(({ start, end }) => end - start > 2_000)) return;
  const kept = records.filter(({ searchText }) => cost(searchText.length) <= room && (room -= cost(searchText.length)) >= 0).slice(0, Math.max(1, getGamingRagMaxChunks() - blocks.length));
  const restrictedBy = blocks.map(({ start, end }, index) => {
    const holds = ({ normalized: { chunk } }: R) => chunk.startChar <= start && end <= chunk.endChar;
    const holder = kept.find(holds) ?? records.find(record => record.normalized.evidenceUnits && holds(record));
    const ordinal = records.length + index;
    const { evidenceUnits: _units, ...normalized } = records[0].normalized;
    const record = holder ?? { ...records[0], recordId: records[0].recordId.replace(/\d+$/u, 'r' + index), searchText: text.slice(start, end),
      normalized: { ...normalized, text: text.slice(start, end), chunk: { ordinal, totalChunks: ordinal + 1, startChar: start, endChar: end } } };
    if (!kept.includes(record)) kept.push(record);
    return record.recordId;
  });
  return { records: kept, restrictedBy };
}

function isGamingHybridRecordTextBound(record: GamingStoredEvidenceRecord,
  binding: ReturnType<typeof gamingHybridRecordTextBinding>): boolean {
  const text = typeof record.normalized.text === 'string' ? record.normalized.text : record.searchText;
  if (!binding.articleScoped) return binding.text.includes(text);
  const chunk = record.normalized.chunk;
  if (typeof record.normalized.text !== 'string' || text !== record.searchText || !chunk || typeof chunk !== 'object'
    || Array.isArray(chunk) || !('startChar' in chunk) || !('endChar' in chunk)) return false;
  const { startChar, endChar } = chunk;
  if (typeof startChar !== 'number' || typeof endChar !== 'number' || !Number.isSafeInteger(startChar)
    || !Number.isSafeInteger(endChar) || startChar < 0 || endChar <= startChar || endChar - startChar !== text.length) return false;
  return endChar <= binding.text.length && text === binding.text.slice(startChar, endChar)
    && !/^[\uDC00-\uDFFF]|[\uD800-\uDBFF]$/u.test(text);
}

/** Reuse the existing record selector over every still-valid accepted artifact. */
export function selectGamingHybridAcceptedEvidence(input: GamingStoredKnowledgeInput,
  accepted: readonly GamingHybridAcceptedCandidate[], context: { actorKey: string; workflowId: string; now?: number; evidenceReading?: boolean }): GamingStoredKnowledgeContext {
  if (accepted.some(candidate => !validGamingHybridArtifact(candidate, context)
    || candidate.sourceContext.prompt !== input.prompt || candidate.sourceContext.mode !== input.mode
    || normalizeGamingGameIdentity(candidate.sourceContext.game) !== normalizeGamingGameIdentity(input.game))) {
    throw Object.assign(new Error('Accepted evidence does not belong to this valid workflow.'), { code: 'EVIDENCE_MEMBERSHIP_INVALID' });
  }
  const records = accepted.flatMap(candidate => {
    const textBinding = gamingHybridRecordTextBinding(candidate);
    return (candidate.evidenceRecords ?? []).filter(record => record.sourceId === candidate.candidateId
      && record.revisionId === candidate.contentHash && record.publicUrl === candidate.publicUrl
      && isGamingHybridRecordTextBound(record, textBinding))
      // Rebuild applicability only from the artifact just verified above. A
      // retained record's metadata cannot replace its acquired source proof.
      .map(record => ({ ...record, contentHash: candidate.contentHash, clearSourceAssessment: candidate.sourceAssessment, transientSourceEvidence: true as const,
        provenance: { ...record.provenance, approvedContentHash: candidate.contentHash,
          hybridFreshness: { ...candidate.freshness } } }));
  });
  const limits = input.semanticEvidence ? hybridReadingLimits() : hybridEvidenceLimits();
  const fullPool: GamingStoredKnowledgeContext = { context: '', sources: accepted.map(candidate => ({
    sourceId: candidate.candidateId, game: candidate.sourceContext.game,
    edition: candidate.freshness.edition ?? (candidate.scopePending ? undefined : candidate.sourceContext.edition),
    ...(candidate.scopePending ? { scopePending: candidate.scopePending } : {}), url: candidate.publicUrl, sourceType: candidate.sourcePolicy.category, origin: 'live',
    fetchedAt: candidate.freshness.fetchedAt, snippet: '', clearSourceAssessment: candidate.sourceAssessment,
    freshnessMetadata: { ...candidate.freshness }
  })), evidence: records.map(record => ({ sourceId: record.sourceId, revisionId: record.revisionId, recordId: record.recordId,
    recordType: record.recordType, publicUrl: record.publicUrl, text: record.searchText,
    ...(Array.isArray(record.normalized.evidenceUnits) ? { evidenceUnits: record.normalized.evidenceUnits as ResolvedGamingDocument['evidenceUnits'] } : {}),
    lexicalScore: record.relevance, combinedScore: record.relevance, provenance: { fetchedAt: record.fetchedAt.toISOString() }
  })) };
  const fullAssessment = assessGamingClearEvidence(input, fullPool, { requireRequestCoverage: true, now: new Date(context.now ?? Date.now()),
    ...(input.semanticEvidence ? { evidenceReading: true } : {}) });
  const selectionInput = { ...input, requireRequestCoverage: true, requiredSourceIds: requiredGamingHybridSourceIds(input, accepted) };
  let selected: GamingStoredEvidenceCandidate[];
  if (input.semanticEvidence) {
    const pool = projectStoredGamingEvidenceCandidates(records, selectionInput, limits);
    retainHybridJudgeSpans(pool.map(candidate => candidate.evidence), accepted, true);
    // The later passes measure a live source's longer header. Measure it here too.
    for (const { source } of pool) source.origin = 'live';
    retainHybridSourceScope(pool.map(candidate => candidate.source), accepted);
    selected = selectGamingSemanticEvidence(pool, input, limits, selectionInput.requiredSourceIds, FINAL_SELECTION_RESERVE_CHARS);
  } else selected = selectStoredGamingEvidence(records, selectionInput, limits, undefined, assessGamingRequestCoverage);
  const knowledge = formatStoredGamingEvidence(selected, input, limits);
  if (!input.semanticEvidence) retainHybridJudgeSpans(knowledge.evidence, accepted, false, context.evidenceReading === true);
  if (context.evidenceReading) retainHybridSourceScope(knowledge.sources, accepted, knowledge.evidence);
  knowledge.materialConflict = hasGamingMaterialConflict(fullAssessment);
  knowledge.structuralConflictAssessmentUnavailable = fullAssessment.blockingFindings
    .some(finding => finding.code === 'STRUCTURAL_CONFLICT_ASSESSMENT_UNVERIFIED');
  for (const source of knowledge.sources) source.origin = 'live';
  return knowledge;
}

function hasGamingMaterialConflict(assessment: GamingClearAssessment): boolean {
  return assessment.blockingFindings.some(finding => ['CONTRADICTORY_EVIDENCE', 'CONTRADICTORY_STRUCTURAL_RECORDS',
    'APPLICABILITY_CONFLICT', 'CONFLICTING_CURRENTNESS'].includes(finding.code));
}

function hybridEvidenceLimits() {
  return { chunkChars: getGamingRagChunkChars(), maxChunks: getGamingRagMaxChunks(),
    maxSources: Math.min(3, getGamingRagMaxSources()), maxContextChars: getGamingWebContextMaxChars(), structuredEvidenceChars: 8_000 };
}

/** The limits of evidence that a model reads. A question of several parts can need a guide for each, so the number of records
 * and the room bound the sources, not a separate number of them, as in the selection by coverage below. */
function hybridReadingLimits(): ReturnType<typeof hybridEvidenceLimits> {
  return { ...hybridEvidenceLimits(), maxChunks: getGamingReadingMaxRecords(), maxSources: getGamingReadingMaxRecords(),
    maxContextChars: getGamingReadingContextMaxChars() };
}

/** The page as its evidence was taken from it: sentences that the identity check gave to another game are left out. */
function gamingGameScopedText(document: ResolvedGamingDocument, game: string, evidenceReading?: boolean): ResolvedGamingDocument {
  const scoped = selectGamingGameScopedDocument(document, game, evidenceReading ? 'identity' : undefined);
  return scoped.status === 'projected' ? { ...document, text: scoped.document.text } : document;
}

/**
 * Compact the already-admissible pool using the existing selector and coverage
 * adapter. Contradictions are assessed by CLEAR on the full pool before this
 * projection, so removing redundant chunks never adjudicates a material conflict.
 */
export interface GamingHybridEvidenceSelection extends GamingRequestCoverageAssessment {
  knowledge: GamingStoredKnowledgeContext;
  selectedCandidateIds: string[];
  selectedEvidenceIds: string[];
  materialConflict: boolean;
  inspectionUnavailable?: boolean;
}

export function selectGamingHybridEvidence(input: GamingStoredKnowledgeInput,
  knowledge: GamingStoredKnowledgeContext, context: { requiredSourceIds?: readonly string[] } = {}): GamingHybridEvidenceSelection {
  const limits = hybridEvidenceLimits();
  const fullAssessment = assessGamingClearEvidence({ ...input, game: input.game }, knowledge, { requireRequestCoverage: true });
  const materialConflict = knowledge.materialConflict === true || hasGamingMaterialConflict(fullAssessment);
  const inspectionUnavailable = knowledge.structuralConflictAssessmentUnavailable === true || fullAssessment.blockingFindings
    .some(finding => finding.code === 'STRUCTURAL_CONFLICT_ASSESSMENT_UNVERIFIED');
  if (inspectionUnavailable) return { knowledge: { context: '', sources: [], evidence: [], sourceKnown: knowledge.sourceKnown,
    structuralConflictAssessmentUnavailable: true }, selectedCandidateIds: [], selectedEvidenceIds: [], coverageSatisfied: false,
    missingCoverage: [], gapAssessmentStatus: 'unknown' as const, requirementSupport: [], materialConflict, inspectionUnavailable: true };
  if (materialConflict) return { knowledge: { context: '', sources: [], evidence: [], sourceKnown: knowledge.sourceKnown },
    selectedCandidateIds: [], selectedEvidenceIds: [], coverageSatisfied: false, missingCoverage: [],
    gapAssessmentStatus: 'unknown' as const, requirementSupport: [], materialConflict: true };
  const records: GamingStoredEvidenceRecord[] = (knowledge.evidence ?? []).flatMap(chunk => {
    const source = knowledge.sources.find(item => item.sourceId === chunk.sourceId && item.url === chunk.publicUrl);
    if (!source || !hasGamingFetchProvenance(chunk)) return [];
    const fetchedAt = new Date(chunk.provenance.fetchedAt);
    return [{ recordId: chunk.recordId, recordType: chunk.recordType, title: source.title ?? null, gameName: source.game,
      searchText: chunk.text, normalized: { text: chunk.text, ...(chunk.evidenceUnits?.length ? { evidenceUnits: chunk.evidenceUnits } : {}) },
      sourceId: chunk.sourceId, publicUrl: chunk.publicUrl, sourceType: source.sourceType, revisionId: chunk.revisionId,
      fetchedAt, publishedAt: source.publishedAt ? new Date(source.publishedAt) : null,
      clearSourceAssessment: source.clearSourceAssessment, provenance: {}, relevance: Math.max(0.01, chunk.lexicalScore) }];
  });
  const proofs = knowledge.sources.flatMap(source => {
    if (!context.requiredSourceIds?.includes(source.sourceId)
      || !(['currentness_index', 'live_status'].includes(source.clearSourceAssessment?.sourceRole ?? '')
        || ['current_index', 'live_status'].includes(String(source.freshnessMetadata?.currentness ?? '')))) return [];
    const passages = (knowledge.evidence ?? []).filter(chunk => chunk.sourceId === source.sourceId && chunk.publicUrl === source.url
      && chunk.text.length > 0 && chunk.text.length <= 8_000);
    const evidence = passages.find(chunk => chunk.recordId === `${source.sourceId}:verification`) ?? passages[0];
    return evidence ? [{ evidence, source }] : [];
  });
  const proofIds = new Set(proofs.map(proof => proof.source.sourceId));
  // Admission still uses the established bounded record projection. Selection
  // costs the original intact passages and required proof together, including
  // their headers, rather than imposing a separate source-identity ceiling.
  const projected = projectStoredGamingEvidenceCandidates(records.filter(record => !proofIds.has(record.sourceId)),
    { ...input, requireRequestCoverage: true, requiredSourceIds: context.requiredSourceIds }, limits,
    record => knowledge.sources.find(source => source.sourceId === record.sourceId)?.patchVersion);
  // Preserve server-owned metadata/provenance and intact original passages rather
  // than introducing a second excerpt or rewriting citation identity.
  const candidates = projected.flatMap(candidate => {
    const original = knowledge.evidence?.find(chunk => chunk.recordId === candidate.evidence.recordId && chunk.sourceId === candidate.evidence.sourceId);
    const source = knowledge.sources.find(item => item.sourceId === candidate.source.sourceId && item.url === candidate.source.url);
    return original && source ? [{ evidence: original, source }] : [];
  });
  const selected = selectGamingCoverageEvidence([...candidates, ...proofs],
    { ...input, requireRequestCoverage: true, requiredSourceIds: context.requiredSourceIds }, limits, assessGamingRequestCoverage);
  const compact = formatStoredGamingEvidence(selected, input, limits);
  compact.sourceKnown = knowledge.sourceKnown;
  const coverage = assessGamingRequestCoverage(input, compact);
  return { knowledge: compact, selectedCandidateIds: [...new Set(compact.sources.filter(source => source.origin === 'live').map(source => source.sourceId))],
    selectedEvidenceIds: gamingSelectedEvidenceIds(compact), ...coverage, materialConflict };
}

/** Stored evidence is citable only with the time it was fetched. Both lanes drop a passage that lacks it. */
export function hasGamingFetchProvenance(chunk: GamingStoredEvidenceChunk): boolean {
  return Number.isFinite(new Date(chunk.provenance.fetchedAt).getTime());
}

/**
 * The semantic lane's counterpart of the selection above. The same conflict
 * and inspection gates and the same limits apply. It reports no coverage:
 * whether the evidence answers the request is assessed from the answer's
 * meaning, never from the words the two share. A choice the player left open
 * is theirs to settle before an answer is written, whatever words the
 * evidence uses.
 */
export function selectGamingHybridSemanticEvidence(input: GamingStoredKnowledgeInput,
  knowledge: GamingStoredKnowledgeContext, context: { requiredSourceIds?: readonly string[] } = {}): GamingHybridEvidenceSelection {
  const limits = hybridReadingLimits();
  const fullAssessment = assessGamingClearEvidence({ ...input, game: input.game }, knowledge, { requireRequestCoverage: true, evidenceReading: true });
  const materialConflict = knowledge.materialConflict === true || hasGamingMaterialConflict(fullAssessment);
  const inspectionUnavailable = knowledge.structuralConflictAssessmentUnavailable === true || fullAssessment.blockingFindings
    .some(finding => finding.code === 'STRUCTURAL_CONFLICT_ASSESSMENT_UNVERIFIED');
  const unassessed = { selectedCandidateIds: [] as string[], selectedEvidenceIds: [] as string[], coverageSatisfied: false,
    missingCoverage: [] as string[], gapAssessmentStatus: 'not_assessed' as const, requirementSupport: [] };
  if (inspectionUnavailable) return { ...unassessed, knowledge: { context: '', sources: [], evidence: [], sourceKnown: knowledge.sourceKnown,
    structuralConflictAssessmentUnavailable: true }, materialConflict, inspectionUnavailable: true };
  if (materialConflict) return { ...unassessed, knowledge: { context: '', sources: [], evidence: [], sourceKnown: knowledge.sourceKnown },
    materialConflict: true };
  const candidates = (knowledge.evidence ?? []).flatMap(chunk => {
    const source = knowledge.sources.find(item => item.sourceId === chunk.sourceId && item.url === chunk.publicUrl);
    return source && hasGamingFetchProvenance(chunk) ? [{ evidence: chunk, source }] : [];
  });
  const selected = selectGamingSemanticEvidence(candidates, input, limits, context.requiredSourceIds ?? []);
  const compact = formatStoredGamingEvidence(selected, input, limits);
  compact.sourceKnown = knowledge.sourceKnown;
  const decision = compact.evidence?.length ? resolveGamingUserDecisionGap(input).clarification : undefined;
  return { ...unassessed, knowledge: compact,
    selectedCandidateIds: [...new Set(compact.sources.filter(source => source.origin === 'live').map(source => source.sourceId))],
    selectedEvidenceIds: gamingSelectedEvidenceIds(compact), materialConflict, ...(decision ? { clarification: decision } : {}) };
}

/** Match the established source-bound projection, which may select disjoint intact sentences.
 * The semantic lane's projection is the admitted record read whole. A chunk
 * belongs only when it is exactly what its own lane's projection yields. */
function isGamingHybridChunkBound(chunk: GamingStoredEvidenceChunk, candidate: GamingHybridAcceptedCandidate, semantic: boolean,
  evidenceReading: boolean): boolean {
  const record = candidate.evidenceRecords?.find(item => item.recordId === chunk.recordId
    && item.sourceId === candidate.candidateId && item.revisionId === candidate.contentHash && item.publicUrl === candidate.publicUrl);
  if (!record) return false;
  const binding = gamingHybridRecordTextBinding(candidate);
  if (!isGamingHybridRecordTextBound(record, binding)) return false;
  const projected = projectStoredGamingEvidenceCandidates([record], { ...candidate.sourceContext, requireRequestCoverage: true,
    ...(semantic ? { semanticEvidence: true } : {}) }, hybridEvidenceLimits())[0]?.evidence;
  if (!projected || projected.text !== chunk.text
    || gamingClearHash(projected.evidenceUnits ?? []) !== gamingClearHash(chunk.evidenceUnits ?? [])) return false;
  const span = hybridJudgeSpan(projected, binding.prose ?? '', candidate.sourceContext, semantic, evidenceReading);
  return (span ? gamingJudgeSpanChoices(span) : [span]).some(choice => gamingClearHash([chunk.judgeSpan]) === gamingClearHash([choice]));
}

/** Defense in depth at both generation and citation return boundaries. */
export function assertGamingHybridEvidenceMembership(knowledge: GamingStoredKnowledgeContext,
  accepted: readonly GamingHybridAcceptedCandidate[],
  context: { actorKey: string; workflowId: string; now?: number; semanticEvidence?: boolean; evidenceReading?: boolean }): void {
  const invalid = accepted.some(candidate => !validGamingHybridArtifact(candidate, context));
  const live = knowledge.sources.filter(source => source.origin === 'live');
  const missing = live.some(source => !accepted.some(candidate => candidate.candidateId === source.sourceId && candidate.publicUrl === source.url))
    || (knowledge.evidence ?? []).some(chunk => !knowledge.sources.some(source => source.sourceId === chunk.sourceId && source.url === chunk.publicUrl)
      || live.some(source => source.sourceId === chunk.sourceId) && !accepted.some(candidate => candidate.candidateId === chunk.sourceId
        && candidate.publicUrl === chunk.publicUrl && candidate.contentHash === chunk.revisionId
        && (chunk.recordId === `${candidate.candidateId}:verification` && candidate.freshness.currentness === 'current_index'
          || isGamingHybridChunkBound(chunk, candidate, context.semanticEvidence === true, context.evidenceReading === true))));
  if (invalid || missing) throw Object.assign(new Error('Selected evidence does not belong to this valid workflow.'), { code: 'EVIDENCE_MEMBERSHIP_INVALID' });
}

/** Storage eligibility, actor permission, and consent are independent of answer sufficiency. */
export async function createApprovedGamingHybridIngestion(input: {
  candidates: readonly (GamingHybridAcceptedCandidate | GamingHybridRetainedCandidate)[];
  storagePolicy: GamingHybridStoragePolicy;
  confirmed: boolean;
  idempotencyKey: string;
}, context: GamingSourceGatewayContext & { canStore: boolean; canAutoStore: boolean }) {
  const denied = (code: string, message: string) => ({ statusCode: 403, payload: { ok: false, error: { code, message } } });
  if (!context.canStore || input.storagePolicy === 'transient_only') return denied('GAMING_HYBRID_STORAGE_FORBIDDEN', 'Storage is not authorized for this request.');
  if (input.storagePolicy === 'ask_before_store' && !input.confirmed) return denied('GAMING_HYBRID_CONFIRMATION_REQUIRED', 'Confirm storage before requesting ingestion.');
  if (input.storagePolicy === 'auto_store_approved' && !context.canAutoStore) return denied('GAMING_HYBRID_AUTO_STORAGE_FORBIDDEN', 'Automatic storage requires configured standing permission.');
  if (input.candidates.length < 1 || input.candidates.length > 3) return denied('GAMING_HYBRID_CANDIDATE_LIMIT', 'Select one to three approved candidates.');
  for (const candidate of input.candidates) {
    if ('retentionBinding' in candidate) {
      if (input.storagePolicy !== 'ask_before_store' || !input.confirmed) {
        return denied('GAMING_HYBRID_CONFIRMATION_REQUIRED', 'Non-authoritative retention requires explicit storage confirmation.');
      }
      if (candidate.actorScopeHash !== actorHash(context.actorKey) || candidate.expiresAt <= Date.now()
        || candidate.policyVersion !== GAMING_HYBRID_CANDIDATE_POLICY_VERSION
        || candidate.publicUrl !== candidate.document.publicUrl
        || !isResolvedGamingDocumentIdentityVerified(candidate.document, candidate.document.requestedUrl)
        || candidate.contentHash !== hashGamingApprovedDocument(candidate.document)
        || candidate.retentionBinding !== retainedCandidateBinding(candidate)
        || !assessGamingSourcePolicy(candidate.publicUrl, candidate.game).durableAllowed
        || !candidate.sourcePolicy.durableAllowed || candidate.document.sourceUseRestricted || candidate.document.metrics.instructionFiltered) {
        return denied('GAMING_HYBRID_APPROVAL_INVALID', 'The retention approval expired or does not belong to this caller.');
      }
      continue;
    }
    if (candidate.actorScopeHash !== actorHash(context.actorKey) || candidate.expiresAt <= Date.now()
      || candidate.policyVersion !== GAMING_HYBRID_CANDIDATE_POLICY_VERSION
      || candidate.publicUrl !== candidate.document.publicUrl
      || !isResolvedGamingDocumentIdentityVerified(candidate.document, candidate.document.requestedUrl)
      || candidate.contentHash !== hashGamingApprovedDocument(candidate.document)
      || candidate.sourceAssessment?.rubricVersion !== GAMING_CLEAR_VERSION
      || candidate.sourceAssessment.subjectHash !== candidate.contentHash
      || !authorityRestrictionBound(candidate)
      || candidate.assessmentBinding !== sourceAssessmentBinding(candidate.sourceAssessment, candidate.sourceContext, candidate.authorityRestrictionCount)
      || candidate.sourceMetadataBinding !== sourceMetadataBinding(candidate.freshness, candidate.sourcePolicy)) {
      return denied('GAMING_HYBRID_APPROVAL_INVALID', 'The source approval expired or does not belong to this caller.');
    }
    // A storage-ineligible source still belongs to the transient workflow.
    // A denied storage request must not replace its scoped source assessment.
    // Neither is a page stored that only a reading could tie to the question.
    if (!candidate.sourcePolicy.durableAllowed || candidate.sourceAssessment.dimensionScores.leverage.reasonCodes.includes(GAMING_RELEVANCE_DEFERRED)) {
      return denied('GAMING_HYBRID_SOURCE_STORAGE_DISALLOWED', 'The selected source category does not qualify for this storage policy.');
    }
    // Applicability can expire inside the artifact TTL; recheck every bound source
    // at the storage decision. Combined currentness may also close earlier uncertainty.
    const reassessed = assessGamingClearSource(candidate.sourceContext, candidate.document, { subjectId: candidate.candidateId,
      subjectHash: candidate.contentHash, actorScopeHash: candidate.actorScopeHash, sourcePolicy: candidate.sourcePolicy,
      freshness: candidate.freshness, now: new Date() });
    // Retain the same logical approval identity when revalidation changes only its
    // check time, so retrying an unchanged enqueue keeps existing idempotency.
    if (gamingClearHash({ ...reassessed, evaluatedAt: candidate.sourceAssessment.evaluatedAt }) !== gamingClearHash(candidate.sourceAssessment)) {
      candidate.sourceAssessment = reassessed;
      candidate.assessmentBinding = sourceAssessmentBinding(reassessed, candidate.sourceContext, candidate.authorityRestrictionCount);
    }
    if (!candidate.sourceAssessment.qualityEligible || candidate.document.metrics.truncated
      || (input.storagePolicy === 'auto_store_approved' && !candidate.sourcePolicy.autoStoreAllowed)) {
      return denied('GAMING_HYBRID_SOURCE_STORAGE_DISALLOWED', 'The selected source category does not qualify for this storage policy.');
    }
  }
  return createApprovedGamingSourceIngestion(input.candidates.map(candidate => 'retentionBinding' in candidate ? {
    url: candidate.document.requestedUrl, game: candidate.game, contentHash: candidate.contentHash,
    actorScopeHash: candidate.actorScopeHash, policyVersion: candidate.policyVersion,
    recordType: candidate.recordType, sourceTrustType: candidate.sourcePolicy.authority === 'official' ? 'official' as const
      : candidate.sourcePolicy.authority === 'specialist' ? 'curated' as const : 'supplied' as const,
    freshness: {}, retainUnverified: true
  } : ({
    url: candidate.document.requestedUrl, game: candidate.game, contentHash: candidate.contentHash,
    actorScopeHash: candidate.actorScopeHash, policyVersion: candidate.policyVersion,
    recordType: candidate.recordType,
    sourceTrustType: candidate.sourcePolicy.authority === 'official' ? 'official' as const
      : candidate.sourcePolicy.authority === 'specialist' ? 'curated' as const : 'supplied' as const,
    freshness: storedFreshness(candidate.freshness), sourceAssessment: candidate.sourceAssessment,
    authorityRestrictionCount: candidate.authorityRestrictionCount,
    applicabilityContext: { game: candidate.sourceContext.game, mode: candidate.sourceContext.mode,
      classification: classifyGamingQuestionFreshness(candidate.sourceContext),
      seasonalPatchRequired: gamingSeasonalPatchRequired({ ...candidate.sourceContext, question: candidate.sourceContext.prompt }),
      historical: gamingClearHistoricalSourceVerified(candidate.sourceContext, candidate.freshness, new Date()),
      requestedVersion: candidate.sourceContext.requestedVersion, contextFingerprint: candidate.sourceAssessment.contextFingerprint,
      edition: candidate.sourceContext.edition, platform: candidate.sourceContext.platform, region: candidate.sourceContext.region }
  })), input.idempotencyKey, { ...context, canStore: true });
}
