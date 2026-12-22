import { GAMING_QUESTION_READ } from './gamingPlayerContext.js';
import { gamingApplicabilityScopeRequired } from './gamingGuideApplicability.js';
import { gamingPassageAddressesRequest, hasGamingProseConflict } from './gamingMaterialClaims.js';
import { gamingPlatformEvidenceMatchesRequest } from './gamingPlatformIdentity.js';
import { resolveGamingRequestEdition, gamingEditionEvidenceMatchesRequest, gamingRequestTargetsExtraContent } from './gamingGameIdentity.js';
import { createGamingClearAssessment, classifyGamingClearQuestion, gamingClearContextFingerprint, gamingClearHash,
  type GamingClearAssessment } from './gamingClearPolicy.js';
import { gamingEditionIdentitiesMatch, normalizeGamingEvidenceGameIdentity, resolveGamingGuideIdentity } from './gamingGameIdentity.js';
import { assessGamingProgressionRequest } from './gamingProgressionPolicy.js';
import { buildGamingClaimCoverageTerms, buildGamingRequestRequirements, gamingCoverageTermThreshold, gamingRequestRequirementLimitExceeded, gamingRequestScopeUnresolved, gamingRequirementSupported, gamingRecipeIdentity, gamingSubjectDetailSupportsRequirement, gamingObjectiveRowProcedure, hasGamingObjectiveQualificationField, gamingDisembarkationHandoffs, isGamingSemanticCoverageRequirement, gamingTermCoverage, gamingAttributableClaimText, gamingCoverageContainsRequiredCondition, resolveGamingUserDecisionGap, type GamingRetrievalPolicyInput } from './gamingRetrievalPolicy.js';
import { classifyGamingQuestionFreshness, evaluateGamingFreshness, type GamingFreshnessEvaluation, type GamingFreshnessEvidence } from './gamingFreshnessCore.js';
import { allowsGamingSourceScopedDelivery, type GamingFreshnessRequirement } from './gamingQuestionFreshnessPolicy.js';
import type { GamingStoredKnowledgeContext, GamingStoredKnowledgeSource } from './gamingStoredEvidenceCore.js';
import { assessGamingStructuralUsability, gamingCrossSourceStructuralConflict, gamingStructuralCoverageTerms, gamingSubjectRowValue, normalizeGamingStructuralFieldLabel } from './gamingStructuralEvidence.js';
import { gamingClearGuideTopicCoverageText, gamingClearIntactProseText } from './gamingClearSource.js';
import { isGamingDocumentOverviewOnly } from './gamingDocumentIngestionCore.js';
import { gamingSourceScopedEvidenceEligible, resolveGamingFreshnessDisposition } from './gamingFreshnessDisposition.js';

/** Internal marker: the source-role and overview filters left no gameplay passage. Word overlap was not the shortfall. */
export const GAMING_GAMEPLAY_EVIDENCE_MISSING = 'GAMEPLAY_EVIDENCE_MISSING';

export interface GamingClearEvidenceOptions {
  freshness?: GamingFreshnessEvaluation;
  freshnessEvidence?: readonly GamingFreshnessEvidence[];
  now?: Date;
  actorScopeHash?: string;
  /** Existing backend acquisition/catalog identity checks, never frontend labels. */
  identityVerified?: boolean;
  /** Internal workflow grant; never supplied through a public request. */
  allowAdvisoryFreshness?: boolean;
  /** Transient, attributed guide information. Does not establish version compatibility. */
  allowSourceScopedDelivery?: boolean;
  /** Recheck the exact documented patch of every retained source. */
  allowVersionScope?: boolean;
  /** Backend-only opt-in; explicit request requirements apply on every route. */
  requireRequestCoverage?: boolean;
  /** Backend-only: a reading of the whole evidence also decides whether passages contradict each other. Values and
   * instructions that contradict each other word for word still block, within one section or between two pages. The
   * comparison of recipes and of unassigned scopes is left to the reading. Conflicting typed records still block. */
  evidenceReading?: boolean;
}

function sourceMetadata(source: GamingStoredKnowledgeSource): GamingFreshnessEvidence | undefined {
  const value = source.freshnessMetadata;
  return value && typeof value.game === 'string' && typeof value.id === 'string'
    ? value as unknown as GamingFreshnessEvidence : undefined;
}

function safePublicUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password;
  } catch { return false; }
}

function chunkClaimText(chunk: NonNullable<GamingStoredKnowledgeContext['evidence']>[number], source: GamingStoredKnowledgeSource | undefined, game: string | undefined, completion = false): string {
  const prose = gamingClearIntactProseText({ text: chunk.text, evidenceUnits: chunk.evidenceUnits, metrics: { truncated: false } })
    .split(/\n\s*\n/u).map(paragraph => gamingAttributableClaimText(paragraph, game,
      { completion, title: source?.title, headings: chunk.headingPath?.at(-1),
        patchNotes: source?.clearSourceAssessment?.sourceRole === 'patch_authority' })).filter(Boolean).join('\n\n');
  const records = (chunk.evidenceUnits ?? []).filter(unit => assessGamingStructuralUsability({ units: [unit] }).hasIntactUsableUnit);
  return [prose, ...records.map(unit => unit.text)].filter(Boolean).join('\n');
}

/**
 * Whether a source can carry an answer that is limited to what the source says about itself. Where the evidence is read, a page
 * whose game or edition is still open can: the reading has to settle it on a line it cites, or the page supports nothing.
 */
export function gamingSourceSupportSettled(source: GamingStoredKnowledgeSource | undefined, evidenceReading: boolean): boolean {
  const gates = source?.clearSourceAssessment?.gates;
  return gates?.identity === 'verified' && gates.claimSupport === 'verified'
    || evidenceReading && gates?.identity === 'unknown' && Boolean(source?.scopePending?.length);
}

/**
 * Assess the actual bounded, formatted set, after lexical selection and acquisition.
 * This is deterministic topic/constraint coverage; semantic claim support is checked
 * against the composed answer. Source count never stands in for corroboration.
 */
export function assessGamingClearEvidence(
  input: GamingRetrievalPolicyInput & { game: string; requestedVersion?: string; region?: string; freshnessRequirement?: GamingFreshnessRequirement },
  knowledge: GamingStoredKnowledgeContext,
  options: GamingClearEvidenceOptions = {}
): GamingClearAssessment {
  input = { ...input, edition: resolveGamingRequestEdition(input) };
  // The hybrid workflow, which asks for the coverage of each request, leaves notes, columns and descriptions to its reading. The direct route reads its
  // evidence too and keeps its own rules for them.
  const readWhole = options.evidenceReading === true && options.requireRequestCoverage === true;
  // Explicit independent requests and atomic named targets need complete
  // coverage on every generation route, including legacy and hybrid v1.
  const requirements = buildGamingRequestRequirements(input);
  if (gamingRequestRequirementLimitExceeded(input) || gamingRequestScopeUnresolved(input) || requirements.length)
    options = { ...options, requireRequestCoverage: true };
  const chunks = knowledge.evidence ?? [];
  const bounded = chunks.length <= 8 && knowledge.sources.length <= 8
    && chunks.every(chunk => chunk.text.length <= 8_000) && knowledge.context.length <= 32_000;
  const selected = chunks.slice(0, 8);
  const sources = knowledge.sources.slice(0, 8);
  const refs = [...new Set(selected.flatMap(chunk => [chunk.sourceId, chunk.revisionId, chunk.recordId]))];
  const advisoryFreshness = options.allowAdvisoryFreshness === true && resolveGamingFreshnessDisposition(input) === 'ADVISORY';
  const questionProfile = classifyGamingClearQuestion({ ...input, allowAdvisoryFreshness: advisoryFreshness });
  const metadata = options.freshnessEvidence ?? sources.flatMap(source => {
    const value = sourceMetadata(source);
    return value ? [value] : [];
  });
  const relevantMetadata = metadata.filter(item => (options.requireRequestCoverage ? knowledge.sources : sources)
    .some(source => source.sourceId === item.id || source.url === item.url));
  const patchSensitive = classifyGamingQuestionFreshness(input) !== 'stable';
  const evaluatedNow = options.now ?? new Date();
  const freshness = options.freshness ?? (patchSensitive && relevantMetadata.length
    ? evaluateGamingFreshness({ question: input.prompt, game: input.game, mode: input.mode,
      freshnessRequirement: input.freshnessRequirement, allowVersionScope: options.allowVersionScope,
      requestedVersion: input.requestedVersion, edition: input.edition, platform: input.platform, region: input.region,
      evidence: relevantMetadata, now: evaluatedNow, ...(input[GAMING_QUESTION_READ] ? { [GAMING_QUESTION_READ]: true as const } : {}) }) : undefined);
  const freshnessCoversSet = freshness?.usable === true && sources.every(source =>
    freshness.selectedEvidenceIds.includes(source.sourceId)
      || relevantMetadata.some(item => item.url === source.url && freshness.selectedEvidenceIds.includes(item.id)));
  // A stable question does not need patch metadata, but explicit restrictions
  // still apply. Only verified historical-patch evidence may use an old interval.
  const historicalPatchVerified = freshnessCoversSet && Boolean(input.requestedVersion)
    && freshness?.effectivePatch === input.requestedVersion
    && freshness?.reasons.includes('HISTORICAL_PATCH_APPLICABILITY_VERIFIED') === true;
  const expected = new Set([input.game, resolveGamingGuideIdentity(input.game, input.edition)].map(normalizeGamingEvidenceGameIdentity));
  const identityConflict = sources.some(source => source.game && !expected.has(normalizeGamingEvidenceGameIdentity(source.game)))
    || relevantMetadata.some(item => !expected.has(normalizeGamingEvidenceGameIdentity(item.game)));
  const compatibilityConflict = relevantMetadata.some(item => item.metadataConflict
    || (item.effectiveFrom && Date.parse(item.effectiveFrom) > evaluatedNow.getTime())
    || (item.publishedAt && Date.parse(item.publishedAt) > evaluatedNow.getTime())
    || (!historicalPatchVerified && !advisoryFreshness && item.effectiveUntil && Date.parse(item.effectiveUntil) <= evaluatedNow.getTime())
    || (input.edition && item.edition && !gamingEditionEvidenceMatchesRequest(item.edition, input.edition, input))
    || (input.platform && item.platforms?.length && !gamingPlatformEvidenceMatchesRequest(item.platforms, input.platform))
    || (input.region && item.regions?.length && !item.regions.some(region => ['all', input.region!.toLowerCase()].includes(region.toLowerCase())))
    || (input.requestedVersion && item.patch && item.currentness !== 'current_index'
      && item.patch !== input.requestedVersion && !item.baselineForPatches?.includes(input.requestedVersion)))
    || sources.some(source => input.edition && source.edition && !gamingEditionEvidenceMatchesRequest(source.edition, input.edition, input));
  const otherScopeUnknown = gamingRequestTargetsExtraContent(input) || relevantMetadata.some(item => (!input.edition && item.edition && !gamingEditionEvidenceMatchesRequest(item.edition, undefined, input))
    || (!input.platform && gamingApplicabilityScopeRequired(input, 'platform') && item.platforms?.length && !gamingPlatformEvidenceMatchesRequest(item.platforms))
    || (!input.region && gamingApplicabilityScopeRequired(input, 'region') && item.regions?.length && !item.regions.some(region => region.toLowerCase() === 'all'))
    || [item.effectiveFrom, item.effectiveUntil, item.publishedAt].some(value => value && !Number.isFinite(Date.parse(value))))
    || sources.some(source => !input.edition && source.edition && !gamingEditionEvidenceMatchesRequest(source.edition, undefined, input))
    || Boolean(input.edition && input.edition !== 'base-game' && sources.some(source => !source.edition
      // The reading of the evidence settles an edition that the page names without a label.
      && !(options.evidenceReading && source.scopePending)
      && !relevantMetadata.some(item => (item.id === source.sourceId || item.url === source.url) && gamingEditionIdentitiesMatch(item.edition, input.edition))
      && normalizeGamingEvidenceGameIdentity(source.game ?? '') !== normalizeGamingEvidenceGameIdentity(resolveGamingGuideIdentity(input.game, input.edition))));
  const sourceScopedDelivery = options.allowSourceScopedDelivery === true && allowsGamingSourceScopedDelivery(input)
    && !otherScopeUnknown && sources.length > 0 && sources.every(source => {
      const assessment = source.clearSourceAssessment;
      const item = relevantMetadata.find(entry => entry.id === source.sourceId && entry.url === source.url);
      return item && assessment && assessment.subjectId === source.sourceId
        && gamingSourceSupportSettled(source, options.evidenceReading === true)
        && assessment.gates.provenance === 'verified' && assessment.gates.security === 'verified'
        && assessment.gates.compatibility !== 'conflict' && gamingSourceScopedEvidenceEligible(item, input, evaluatedNow);
    });
  // A later, smaller selection can lose the passage that restricts a page. A page that is already left out for that establishes nothing here either.
  const restrictionUnseen = relevantMetadata.some(item => item.restrictedBy?.some(id => !chunks.some(chunk => chunk.recordId === id))
    && !sources.find(source => source.sourceId === item.id)?.scopePending?.some(names => !names.length));
  const compatibilityUnknown = otherScopeUnknown || sourceScopedDelivery || restrictionUnseen
    || relevantMetadata.some(item => item.metadataUnverified || item.sourcePreview);
  const identityVerified = !identityConflict && (options.identityVerified === true
    || (sources.length > 0 && sources.every(source => source.game && expected.has(normalizeGamingEvidenceGameIdentity(source.game)))));
  const traceable = selected.length > 0 && selected.every(chunk => chunk.text.trim().length > 0
    && [chunk.sourceId, chunk.revisionId, chunk.recordId].every(id => typeof id === 'string' && id.length > 0 && id.length <= 240)
    && sources.some(source => source.sourceId === chunk.sourceId && source.url === chunk.publicUrl)
    && Number.isFinite(Date.parse(chunk.provenance.fetchedAt)));
  const focusTerms = buildGamingClaimCoverageTerms(input);
  const progress = assessGamingProgressionRequest(input);
  // Whether a publisher's page states what a guide question asks for is a matter of its text, and the reading decides it. Build and meta advice is not
  // taken from patch notes.
  const advises = ['current_build', 'advisory_recommendation'].includes(questionProfile) && !(readWhole && input.mode === 'guide');
  const gameplayChunks = selected.filter(chunk => {
    const source = sources.find(item => item.sourceId === chunk.sourceId);
    const item = relevantMetadata.find(entry => entry.id === chunk.sourceId || entry.url === chunk.publicUrl);
    const role = source?.clearSourceAssessment?.sourceRole;
    if (chunk.recordId.endsWith(':verification') || role === 'currentness_index' || item?.currentness === 'current_index') return false;
    // A description of the page can be what the question asks for. A reading takes it for no gameplay fact.
    if (!readWhole && isGamingDocumentOverviewOnly(chunk.text, { title: source?.title, headings: chunk.headingPath?.at(-1) }, input.game)) return false;
    return !advises || (role !== 'patch_authority' && source?.sourceType !== 'official_updates'
      && source?.sourceType !== 'patch_notes' && item?.category !== 'official_updates');
  });
  // A status page supports no recommendation either, whether its source type, freshness category or role says what it is.
  const gameplayEvidenceMissing = !gameplayChunks.some(chunk => {
    if (!['current_build', 'advisory_recommendation'].includes(questionProfile)) return true;
    const source = sources.find(item => item.sourceId === chunk.sourceId);
    return source?.sourceType !== 'official_status' && source?.clearSourceAssessment?.sourceRole !== 'live_status'
      && !relevantMetadata.some(item => (item.id === chunk.sourceId || item.url === chunk.publicUrl) && item.category === 'official_status');
  });
  const structuralUnits = gameplayChunks.flatMap(chunk => chunk.evidenceUnits ?? []);
  const proseText = gameplayChunks.map(chunk => chunkClaimText(chunk, sources.find(source => source.sourceId === chunk.sourceId), input.game)).join('\n');
  const coverageProseText = progress.progressionDependent && progress.hasProgressAnchor
    ? gamingClearGuideTopicCoverageText(proseText, input.game) : proseText;
  const coverage = gamingTermCoverage(coverageProseText, focusTerms);
  const structural = assessGamingStructuralUsability({ units: structuralUnits, ...input, proseText, compareAcrossSources: options.requireRequestCoverage, semanticEvidence: readWhole });
  const fullStructuralConflict = options.requireRequestCoverage ? gamingCrossSourceStructuralConflict({ ...input, semanticEvidence: readWhole,
    sources: knowledge.sources.map(source => ({ sourceUrl: source.url,
      units: chunks.filter(chunk => chunk.sourceId === source.sourceId && chunk.publicUrl === source.url)
        .flatMap(chunk => chunk.evidenceUnits ?? []) })) }) : structural.materialConflict;
  const structuralInspectionUnavailable = options.requireRequestCoverage === true
    && (knowledge.structuralConflictAssessmentUnavailable === true || fullStructuralConflict === undefined);
  const structuredClaim = structuralUnits.length > 0 && structural.claimShape !== 'none';
  const independentProse = !structural.hasRelevantClaimUnit && structural.hasIndependentProseAnchors
    && coverageProseText.length >= 120 && gamingTermCoverage(coverageProseText, focusTerms) >= 0.5;
  const requestCoverage = options.requireRequestCoverage ? assessGamingRequestCoverage(input, {
    context: knowledge.context, sources, evidence: gameplayChunks
  }) : undefined;
  // Independent explicit facts can each be grounded in their own intact row.
  // The legacy single-claim gate still applies when the request has no clauses.
  const explicitRequestSupported = requestCoverage?.coverageSatisfied === true && requirements.length > 0;
  const explicitSemanticSupport = explicitRequestSupported && requirements.some(isGamingSemanticCoverageRequirement);
  const hasSupport = gameplayChunks.length > 0 && focusTerms.length > 0
    && (structuredClaim ? structural.claimSupported || independentProse || explicitRequestSupported : coverage >= gamingCoverageTermThreshold(input) || explicitSemanticSupport)
    && !progress.clarificationNeeded
    && !structuralInspectionUnavailable && (!options.requireRequestCoverage || requestCoverage?.coverageSatisfied === true);
  const uniqueText = new Set(selected.map(chunk => gamingClearHash(chunk.text.normalize('NFKC').toLowerCase().replace(/\s+/gu, ' ').trim())));
  // Identical or syndicated text never earns independent-corroboration credit.
  const duplicate = uniqueText.size < selected.length;
  const claims = new Map<string, string>();
  const prose = chunks.filter(chunk => !chunk.recordId.endsWith(':verification') && !chunk.evidenceUnits?.length);
  // A passage and its enclosing context are two views of the same record.
  // Either view may expose a conflict, but they are not independent reports.
  let contradictory = fullStructuralConflict === true || knowledge.materialConflict === true
    || !options.evidenceReading && (requestCoverage?.materialConflict === true || hasGamingProseConflict(input, prose.map(chunk => chunk.text), true)
      || prose.some(chunk => chunk.judgeSpan && chunk.judgeSpan.text !== chunk.text)
        && hasGamingProseConflict(input, prose.map(chunk => chunk.judgeSpan?.text ?? chunk.text), true));
  for (const item of relevantMetadata) for (const [key, value] of Object.entries(item.mechanicValues ?? {}).slice(0, 16)) {
    if (claims.has(key) && claims.get(key) !== value) contradictory = true;
    claims.set(key, value);
  }
  const findings: Array<{ code: string; severity: 'blocking' | 'warning'; evidenceRefs: string[] }> = [];
  const finding = (code: string, blocking = true) => findings.push({ code, severity: blocking ? 'blocking' : 'warning', evidenceRefs: refs.slice(0, 8) });
  if (!bounded) finding('EVIDENCE_BUDGET_EXCEEDED');
  if (structuralInspectionUnavailable) finding('STRUCTURAL_CONFLICT_ASSESSMENT_UNVERIFIED');
  if (identityConflict) finding('GAME_MISMATCH');
  if (compatibilityConflict) finding('APPLICABILITY_CONFLICT');
  if (compatibilityUnknown) finding('APPLICABILITY_UNVERIFIED', !sourceScopedDelivery);
  if (contradictory) finding('CONTRADICTORY_EVIDENCE');
  if (progress.clarificationNeeded) finding('PROGRESS_POINT_REQUIRED');
  if (!hasSupport) finding('QUESTION_COVERAGE_INSUFFICIENT');
  // Where the evidence is read, a record is judged there with the prose beside it, also one that lacks an expected label. Its own
  // note ("unconfirmed on this patch") stands in the same line, and may belong to another row: the reading lists what it limits.
  // Records that contradict each other still support nothing.
  if (structuredClaim && !structural.claimSupported && !independentProse && !explicitRequestSupported) for (const reason of structural.reasonCodes)
    if (!options.evidenceReading || reason === 'CONTRADICTORY_STRUCTURAL_RECORDS' || reason === 'QUALIFIED_RECORD_NOT_AFFIRMATIVE' && !readWhole) finding(reason);
  if (!traceable) finding('CITATION_PROVENANCE_MISSING');
  if (patchSensitive && !freshnessCoversSet) finding(sourceScopedDelivery ? 'SOURCE_FRESHNESS_UNVERIFIED'
    : advisoryFreshness ? 'ADVISORY_FRESHNESS_UNVERIFIED' : 'REQUIRED_FRESHNESS_UNVERIFIED', !advisoryFreshness && !sourceScopedDelivery);
  if (patchSensitive && freshness?.status === 'conflicting') finding('CONFLICTING_CURRENTNESS');
  if (patchSensitive && !freshnessCoversSet) {
    for (const code of ['PATCH_MISMATCH', 'CURRENT_PATCH_COVERAGE_MISSING', 'CURRENT_BUILD_COVERAGE_MISSING', 'CURRENT_UPDATE_CHANGES_GUIDE_MECHANIC']) {
      if (freshness?.reasons.includes(code) || freshness?.guideApplicability?.some(item => item.reasons.includes(code))) {
        finding(code, code === 'CURRENT_UPDATE_CHANGES_GUIDE_MECHANIC'
          || !advisoryFreshness && (!sourceScopedDelivery || code === 'PATCH_MISMATCH'));
      }
    }
  }
  if (duplicate) finding('DUPLICATE_EVIDENCE', false);
  if (knowledge.claimCorroboration?.status === 'unverified'
    || knowledge.claimCorroboration?.claims.some(claim => claim.status === 'unverified')) finding('CLAIM_CORROBORATION_UNVERIFIED', false);
  if (knowledge.claimCorroboration?.claims.some(claim => claim.status === 'single_source')) finding('SINGLE_SOURCE_CLAIMS', false);
  // Optional reporting cannot override the existing full-pool conflict gate.
  if (knowledge.claimCorroboration?.claims.some(claim => claim.status === 'conflicting')) finding('CONFLICTING_CLAIM_REPORTS', false);
  if (sources.some(source => !source.clearSourceAssessment)) finding('LEGACY_SOURCE_NOT_PREVIOUSLY_ASSESSED', false);
  const dimension = (score: number | null, code: string, unresolvedFacts: string[] = []) => ({
    status: score === null || refs.length === 0 ? 'unknown' as const : 'evaluated' as const, score: refs.length ? score : null,
    reasonCodes: [code], evidenceRefs: refs.slice(0, 8), unresolvedFacts
  });
  const identity = identityConflict ? 'conflict' as const : identityVerified ? 'verified' as const : 'unknown' as const;
  const applicable = !compatibilityConflict && !contradictory && (!compatibilityUnknown || sourceScopedDelivery);
  return createGamingClearAssessment({ profile: 'evidence', allowSourceScopedDelivery: sourceScopedDelivery, questionProfile, subjectId: `evidence:${gamingClearHash(refs)}`,
    subjectHash: gamingClearHash(selected.map(chunk => [chunk.sourceId, chunk.revisionId, chunk.recordId, chunk.text,
      ...(chunk.evidenceUnits?.length ? [chunk.evidenceUnits] : []),
      ...(chunk.judgeSpan ? [chunk.judgeSpan] : [])])),
    contextFingerprint: gamingClearContextFingerprint({ input, actorScopeHash: options.actorScopeHash,
      freshness: freshness ? [freshness.policyVersion, freshness.status, freshness.effectivePatch, freshness.effectiveBuild, freshness.verifiedAsOf] : null,
      applicability: relevantMetadata, ...(sourceScopedDelivery ? { sourceScopedDelivery: true } : {}),
      ...(advisoryFreshness ? { freshnessDisposition: 'ADVISORY' } : {}) }), evidenceRefs: refs, assessmentMethod: 'deterministic', assessmentStatus: 'completed',
    ...(options.now ? { evaluatedAt: options.now.toISOString() } : {}),
    gates: { identity, compatibility: compatibilityConflict || contradictory ? 'conflict' : compatibilityUnknown ? 'unknown' : 'verified', claimSupport: hasSupport && bounded ? 'verified' : 'unknown',
      freshness: sourceScopedDelivery ? 'unknown' : !patchSensitive ? 'not_applicable' : freshnessCoversSet ? 'verified' : 'unknown',
      provenance: traceable ? 'verified' : 'unknown', security: sources.every(source => safePublicUrl(source.url)) && bounded ? 'verified' : 'conflict' },
    dimensions: {
      clarity: dimension(selected.length ? selected.every(chunk => chunk.evidenceUnits?.length
        ? assessGamingStructuralUsability({ units: chunk.evidenceUnits }).hasIntactUsableUnit : chunk.text.trim().length >= 40) ? 4.2 : 3.5 : null, 'INTACT_ATTRIBUTABLE_PASSAGES'),
      leverage: dimension(selected.length ? Math.min(4.5, 2.5 + 2 * coverage) : null, 'COMBINED_TOPIC_COVERAGE', hasSupport ? []
        : ['REQUEST_COVERAGE_INCOMPLETE', ...(gameplayEvidenceMissing ? [GAMING_GAMEPLAY_EVIDENCE_MISSING] : [])]),
      efficiency: dimension(selected.length ? duplicate ? 3 : 4.2 : null, 'BOUNDED_NONREDUNDANT_SELECTION'),
      alignment: dimension(identityVerified && applicable ? 4.5 : null, sourceScopedDelivery ? 'ATTRIBUTED_SOURCE_SCOPE' : 'REQUEST_APPLICABILITY', identityVerified ? [] : ['GAME_IDENTITY_UNVERIFIED']),
      resilience: dimension(traceable && applicable && (!patchSensitive || freshnessCoversSet || advisoryFreshness || sourceScopedDelivery) ? 3.8 : null, 'TRACEABLE_APPLICABLE_EVIDENCE', ['GENERATED_CLAIMS_NOT_EVALUATED'])
    }, findings });
}

export interface GamingRequestCoverageAssessment {
  coverageSatisfied: boolean;
  missingCoverage: string[];
  gapAssessmentStatus: 'assessed' | 'unknown' | 'not_assessed';
  requirementSupport: Array<{ requirement: string; candidateIds: string[]; evidenceIds: string[] }>;
  clarification?: string;
  materialConflict?: boolean;
  /** Internal exact tuple relationships; never copied into public diagnostics. */
  requirementUnitSupport?: Array<{ requirement: string; evidenceUnitIds: string[] }>;
}

/** Opaque backend evidence identities, never text or client-selected references. */
export function gamingSelectedEvidenceIds(knowledge: GamingStoredKnowledgeContext): string[] {
  // A selected passage is the bounded public evidence identity. Structural
  // tuple IDs remain on that passage internally, preserving exact provenance
  // without an unbounded diagnostic array for a rich table.
  return [...new Set((knowledge.evidence ?? []).map(chunk => chunk.recordId))];
}

/** The same topic/structural coverage adapter used by CLEAR, with honest bounded gaps. */
export function assessGamingRequestCoverage(input: GamingRetrievalPolicyInput,
  knowledge: GamingStoredKnowledgeContext): GamingRequestCoverageAssessment {
  if (gamingRequestScopeUnresolved(input)) return { coverageSatisfied: false, missingCoverage: [], gapAssessmentStatus: 'not_assessed',
    requirementSupport: [], clarification: 'Which gameplay topic or item should the guide cover?' };
  if (gamingRequestRequirementLimitExceeded(input)) return { coverageSatisfied: false, missingCoverage: [],
    gapAssessmentStatus: 'not_assessed', requirementSupport: [],
    clarification: 'Which requested topics should the bounded guide cover first?' };
  const questionProfile = classifyGamingClearQuestion(input);
  const chunks = (knowledge.evidence ?? []).filter(chunk => {
    const source = knowledge.sources.find(item => item.sourceId === chunk.sourceId && item.url === chunk.publicUrl);
    const role = source?.clearSourceAssessment?.sourceRole;
    // Stored passages must meet the same description-only boundary as fresh
    // acquisitions; display-redacted metadata cannot restore gameplay coverage.
    const overviewOnly = isGamingDocumentOverviewOnly(chunk.text,
      { title: source?.title, headings: chunk.headingPath?.at(-1) }, input.game);
    return Boolean(source) && !overviewOnly && !chunk.recordId.endsWith(':verification') && role !== 'currentness_index'
      && (!['current_build', 'advisory_recommendation'].includes(questionProfile)
        || role !== 'patch_authority' && !['official_updates', 'official_status', 'patch_notes'].includes(source!.sourceType));
  });
  const progression = assessGamingProgressionRequest(input);
  if (progression.clarificationNeeded) return { coverageSatisfied: false, missingCoverage: [], gapAssessmentStatus: 'not_assessed', requirementSupport: [] };
  const focusTerms = buildGamingClaimCoverageTerms(input);
  if (!focusTerms.length || input.mode === 'build' && focusTerms.every(term => ['best', 'good', 'build', 'recommend', 'recommended', 'recommendations'].includes(term))
    && !input.class && !input.role && !input.constraints?.length) return { coverageSatisfied: false, missingCoverage: [],
    gapAssessmentStatus: 'not_assessed', requirementSupport: [],
    clarification: input.mode === 'build' ? 'What play style or build constraints should the recommendation cover?' : 'Which topic or objective should the guide cover?' };
  const units = chunks.flatMap(chunk => chunk.evidenceUnits ?? []);
  const proseText = chunks.map(chunk => chunkClaimText(chunk, knowledge.sources.find(source => source.sourceId === chunk.sourceId), input.game)).join('\n');
  const filterProgressionTopicClaims = progression.progressionDependent && progression.hasProgressAnchor;
  const coverageProseText = filterProgressionTopicClaims
    ? gamingClearGuideTopicCoverageText(proseText, input.game) : proseText;
  const coverageUnitText = filterProgressionTopicClaims
    ? units.map(unit => gamingClearGuideTopicCoverageText(unit.text, input.game)) : units.map(unit => unit.text);
  const structural = assessGamingStructuralUsability({ units, ...input, proseText, compareAcrossSources: true });
  const structuredClaim = units.length > 0 && structural.claimShape !== 'none';
  const independentProse = !structural.hasRelevantClaimUnit && structural.hasIndependentProseAnchors
    && coverageProseText.length >= 120 && gamingTermCoverage(coverageProseText, focusTerms) >= 0.5;
  const requirements = buildGamingRequestRequirements(input);
  const topicSupport = chunks.length > 0 && focusTerms.length > 0 && gamingCoverageContainsRequiredCondition(input, coverageProseText)
    && (structuredClaim && !requirements.length ? structural.claimSupported || independentProse
      : gamingTermCoverage([coverageProseText, ...coverageUnitText].join('\n'), focusTerms) >= gamingCoverageTermThreshold(input))
    && !structural.materialConflict;
  const requirementUnitSupport: Array<{ requirement: string; evidenceUnitIds: string[] }> = [];
  let ambiguousDisembarkation = false;
  let conflictingRecipes = false;
  const support = requirements.map(requirement => {
    const handoffs = new Set<string>();
    const recipes = new Set<string>();
    const supportsRequirement = (claims: string, intactProse = '', headingPath?: readonly string[]) => {
      if (requirement.ingredientQuantities !== undefined) {
        const recipe = gamingRecipeIdentity(claims, requirement, input.game);
        if (recipe && recipes.size < 2) recipes.add(recipe);
        return recipe !== undefined;
      }
      if (!requirement.disembarkation) return gamingRequirementSupported(claims, requirement, intactProse || claims,
        input.game, input.requestedVersion, headingPath);
      const matching = gamingDisembarkationHandoffs(claims, requirement.disembarkation, intactProse);
      for (const handoff of matching) {
        if (handoffs.size >= 2) break;
        handoffs.add(handoff);
      }
      return matching.length > 0;
    };
    // A clause needs its own intact passage or record; words from unrelated rows
    // never fabricate the relationship requested by that clause.
    const supported = chunks.flatMap(chunk => {
      const source = knowledge.sources.find(item => item.sourceId === chunk.sourceId);
      if (requirement.relation === 'patch') {
        const metadata = source && sourceMetadata(source);
        if (metadata?.authority !== 'official' || metadata.currentness !== 'article' || !metadata.patch
          || source?.clearSourceAssessment?.sourceRole !== 'patch_authority') return [];
      }
      const claims = chunkClaimText(chunk, source, input.game, Boolean(requirement.completionTitle));
      const eligibleClaims = filterProgressionTopicClaims
        ? gamingClearGuideTopicCoverageText(claims, input.game) : claims;
      if (!chunk.evidenceUnits?.length) return supportsRequirement(eligibleClaims, chunk.text, chunk.headingPath) ? [chunk] : [];
      const supportingUnits = chunk.evidenceUnits.filter(unit => {
        // Do not let requirement-level lexical checks re-credit the original
        // row after checkpoint claim filtering removed its registered action.
        if (filterProgressionTopicClaims) {
          const claimLines = unit.text.split('\n').map(line => line.trim()).filter(Boolean).join('\n');
          if (gamingClearGuideTopicCoverageText(claimLines, input.game) !== claimLines) return false;
        }
        const assessment = assessGamingStructuralUsability({ units: [unit], ...input, prompt: requirement.terms.join(' ') });
        if (!(assessment.claimShape === 'none' ? assessment.hasIntactUsableUnit : assessment.claimSupported)) return false;
        if (requirement.completionTitle) {
          // A generic record can remain intact while qualifying the objective.
          // Never re-credit a detached instruction through the field fallback.
          if (assessment.reasonCodes.includes('QUALIFIED_RECORD_NOT_AFFIRMATIVE') || hasGamingObjectiveQualificationField(unit)) return false;
          if (gamingObjectiveRowProcedure(unit, requirement.completionTitle)) return true;
        }
        if (isGamingSemanticCoverageRequirement(requirement) && requirement.relation !== 'subject')
          return unit.fields.map(field => supportsRequirement(field.value)).some(Boolean);
        if (requirement.operationSetting) return unit.fields.some(field => gamingRequirementSupported(field.value, requirement));
        if (gamingTermCoverage(unit.text, gamingStructuralCoverageTerms(input, unit, requirement.terms)) !== 1) return false;
        if (!requirement.procedure && !requirement.relation) return true;
        const fields = new Map(unit.fields.map(field => [normalizeGamingStructuralFieldLabel(field.label), field.value]));
        const mechanic = fields.get('mechanic');
        const value = fields.get('value');
        if (requirement.relation === 'subject' && mechanic) {
          const detail = gamingSubjectRowValue(unit, requirement.terms);
          return !!detail && gamingSubjectDetailSupportsRequirement(detail, requirement, input.requestedVersion, chunk.headingPath);
        }
        // A field label or source heading cannot manufacture a procedure. Keep
        // explicit value claims and a same-row mechanic/predicate relationship;
        // do not attach an independently named subject to the mechanic.
        return unit.fields.some(field => gamingRequirementSupported(field.value, requirement, field.value, input.game, input.requestedVersion, chunk.headingPath))
          || Boolean(mechanic && value && /^(?:(?:begins?|starts?)\s+by\b|requires?\b|needs?\b)/iu.test(value.trim())
            && gamingRequirementSupported(`${mechanic} ${value}`, requirement));
      });
      return supportingUnits.length ? [{ ...chunk, evidenceUnits: supportingUnits }] : [];
    });
    if (handoffs.size > 1) ambiguousDisembarkation = true;
    if (recipes.size > 1) conflictingRecipes = true;
    requirementUnitSupport.push({ requirement: requirement.requirement,
      evidenceUnitIds: [...new Set(supported.flatMap(chunk => chunk.evidenceUnits?.map(unit => unit.id) ?? []))] });
    return { requirement: requirement.requirement,
      candidateIds: [...new Set(supported.filter(chunk => knowledge.sources.some(source => source.sourceId === chunk.sourceId && source.origin === 'live')).map(chunk => chunk.sourceId))],
      evidenceIds: gamingSelectedEvidenceIds({ context: '', sources: knowledge.sources, evidence: supported }) };
  });
  if (ambiguousDisembarkation) return { coverageSatisfied: false, missingCoverage: [], gapAssessmentStatus: 'not_assessed',
    requirementSupport: [], clarification: 'Where did you get off the boat?' };
  if (conflictingRecipes) return { coverageSatisfied: false, missingCoverage: [], gapAssessmentStatus: 'assessed',
    requirementSupport: [], materialConflict: true };
  const missingCoverage = support.filter(item => item.evidenceIds.length === 0).map(item => item.requirement);
  const explicitSemanticSupport = !structural.materialConflict && requirements.some((requirement, index) =>
    isGamingSemanticCoverageRequirement(requirement) && support[index].evidenceIds.length > 0);
  const coverageSatisfied = (topicSupport || explicitSemanticSupport) && missingCoverage.length === 0
    && gamingPassageAddressesRequest(input, chunks.map(chunk => chunk.text).join('\n'));
  // A named overview needs an owner, but the name alone does not tell us
  // which mechanic is missing during discovery.
  if (!coverageSatisfied && requirements[0]?.relation === 'subject' && !requirements[0].facet)
    return { coverageSatisfied, missingCoverage: [], gapAssessmentStatus: 'unknown', requirementSupport: [] };
  // With no explicit independently assessable request clauses, a lexical miss is
  // not proof of a particular missing mechanic. Keep the gap explicitly unknown.
  return { coverageSatisfied, missingCoverage, gapAssessmentStatus: coverageSatisfied || requirements.length ? 'assessed' : 'unknown',
    ...(coverageSatisfied && resolveGamingUserDecisionGap(input).clarification
      ? { clarification: resolveGamingUserDecisionGap(input).clarification } : {}),
    ...(requirementUnitSupport.length ? { requirementUnitSupport } : {}),
    requirementSupport: support.length ? support : coverageSatisfied ? [{ requirement: 'requested topic',
      candidateIds: [...new Set(chunks.filter(chunk => knowledge.sources.some(source => source.sourceId === chunk.sourceId && source.origin === 'live')).map(chunk => chunk.sourceId))],
      evidenceIds: gamingSelectedEvidenceIds({ context: '', sources: knowledge.sources, evidence: chunks }) }] : [] };
}
