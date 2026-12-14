import { z } from 'zod';
import { legacyInteger } from '@shared/validation/zodNumberChecks.js';
import { legacyUuid, utf16MaxLength } from '@shared/validation/zodStringChecks.js';

/** Explicit protocol binding; legacy Gaming dispatch and source Actions keep their shapes. */
export const GAMING_HYBRID_CONTRACT_VERSION = 'gaming-hybrid-v1' as const;
export const GAMING_HYBRID_V2_CONTRACT_VERSION = 'gaming-hybrid-v2' as const;
/** Normal released guide/build/meta traffic selects v2; explicit v1 remains compatible. */
export const GAMING_HYBRID_RELEASED_CONTRACT_VERSION = GAMING_HYBRID_V2_CONTRACT_VERSION;
/** Recover a recognized discriminator for validation errors without changing workflow protocol. */
export function gamingHybridRequestedContractVersion(payload: unknown): GamingHybridContractVersion | undefined {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return undefined;
  const requested = (payload as { contractVersion?: unknown }).contractVersion;
  return requested === GAMING_HYBRID_CONTRACT_VERSION || requested === GAMING_HYBRID_V2_CONTRACT_VERSION ? requested : undefined;
}
export type GamingHybridContractVersion = typeof GAMING_HYBRID_CONTRACT_VERSION | typeof GAMING_HYBRID_V2_CONTRACT_VERSION;
export const GAMING_HYBRID_LIMITS = {
  // Gameplay discovery and official corroboration are distinct, non-renewable operations.
  discoveryRounds: 1, currentnessRounds: 1, candidates: 3, workflowTtlMs: 10 * 60_000,
  workflows: 128, workflowsPerActor: 8, operationsPerActor: 24,
  rateWindowMs: 5 * 60_000, candidateTimeoutMs: 12_000, polls: 3
} as const;
// V1 limits remain unchanged. Gameplay recovery is an explicit v2 opt-in.
export const GAMING_HYBRID_V2_LIMITS = {
  ...GAMING_HYBRID_LIMITS, discoveryRounds: 2, totalCandidateUrls: 6, totalCandidateTimeoutMs: 24_000
} as const;
export const gamingHybridLimitsForVersion = (version: GamingHybridContractVersion) =>
  version === GAMING_HYBRID_V2_CONTRACT_VERSION ? GAMING_HYBRID_V2_LIMITS : GAMING_HYBRID_LIMITS;
const version = z.enum([GAMING_HYBRID_CONTRACT_VERSION, GAMING_HYBRID_V2_CONTRACT_VERSION]);
const idempotencyKey = z.string().trim().min(8).max(120).check(utf16MaxLength(120)).regex(/^[a-zA-Z0-9._:-]+$/u);
export const gamingHybridStoragePolicySchema = z.enum(['transient_only', 'ask_before_store', 'auto_store_approved']);
const gamingHybridQueryFields = {
  idempotencyKey,
  question: z.string().regex(/\S/u).max(4_000).check(utf16MaxLength(4_000)), game: z.string().trim().min(1).max(120).check(utf16MaxLength(120)),
  mode: z.enum(['guide', 'build', 'meta']).default('guide'),
  storagePolicy: gamingHybridStoragePolicySchema.default('transient_only'),
  platform: z.string().trim().min(1).max(64).check(utf16MaxLength(64)).optional(), edition: z.string().trim().min(1).max(120).check(utf16MaxLength(120)).optional(),
  version: z.string().trim().min(1).max(64).check(utf16MaxLength(64)).optional(), requestedVersion: z.string().trim().min(1).max(64).check(utf16MaxLength(64)).optional(),
  region: z.string().trim().min(1).max(64).check(utf16MaxLength(64)).optional(), difficulty: z.string().trim().min(1).max(64).check(utf16MaxLength(64)).optional(),
  currentArea: z.string().trim().min(1).max(160).check(utf16MaxLength(160)).optional(), lastCompletedObjective: z.string().trim().min(1).max(240).check(utf16MaxLength(240)).optional(),
  progressPoint: z.string().trim().min(1).max(160).check(utf16MaxLength(160)).optional(), class: z.string().trim().min(1).max(64).check(utf16MaxLength(64)).optional(),
  role: z.string().trim().min(1).max(64).check(utf16MaxLength(64)).optional(), constraints: z.array(z.string().trim().min(1).max(160).check(utf16MaxLength(160))).max(8).optional(),
  spoilerTolerance: z.enum(['none', 'light', 'full', 'avoid', 'allowed', 'unknown', 'no spoilers', 'ok', 'spoilers ok']).optional(),
  answerDepth: z.enum(['auto', 'concise', 'standard', 'detailed']).optional()
};
const semanticText = z.string().regex(/^(?![\s\S]*[\p{Cc}\p{Cf}\p{Zl}\p{Zp}])[\s\S]*\S/u);
const semanticTerm = semanticText.max(120);
const gamingSemanticFields = {
  interpretation: semanticText.max(400).optional(),
  evidenceNeed: z.enum(['required', 'specific_source', 'current_patch', 'live_status']).optional(),
  requiredSourceUrl: z.string().max(2_048).check(utf16MaxLength(2_048))
    .regex(/^https?:\/\/[^/\s\p{Cc}\p{Cf}\\][^\s\p{Cc}\p{Cf}\\]*$/iu).pipe(z.url()).optional()
};
const gamingSemanticAssistanceSchema = z.discriminatedUnion('version', [
  z.object({ version: z.literal('gaming-semantic-v1'), ...gamingSemanticFields }).strict(),
  z.object({ version: z.literal('gaming-semantic-v2'), ...gamingSemanticFields,
    topic: semanticTerm.optional(), evidenceRequirements: z.array(semanticTerm).min(1).max(6).optional() }).strict()
]);
export type GamingSemanticAssistance = z.infer<typeof gamingSemanticAssistanceSchema>;

export const gamingHybridQuerySchema = z.discriminatedUnion('contractVersion', [
  z.object({ contractVersion: z.literal(GAMING_HYBRID_CONTRACT_VERSION), ...gamingHybridQueryFields }).strict(),
  z.object({ contractVersion: z.literal(GAMING_HYBRID_V2_CONTRACT_VERSION), ...gamingHybridQueryFields,
    semanticAssistance: gamingSemanticAssistanceSchema.optional(),
    workflowId: z.string().check(legacyUuid()).optional(), expectedRevision: z.number().check(...legacyInteger()).min(0).max(1_000_000).optional() }).strict()
]).superRefine((query, context) => {
  if (query.contractVersion === GAMING_HYBRID_V2_CONTRACT_VERSION
    && (query.workflowId === undefined) !== (query.expectedRevision === undefined)) {
    context.addIssue({ code: z.ZodIssueCode.custom, message: 'workflowId and expectedRevision are required together',
      path: [query.workflowId === undefined ? 'workflowId' : 'expectedRevision'] });
  }
});
export const gamingHybridCandidateSchema = z.object({
  url: z.string().min(1).max(2_048).check(utf16MaxLength(2_048)), title: z.string().max(240).check(utf16MaxLength(240)).optional(),
  discoveredAt: z.string().max(64).check(utf16MaxLength(64)).optional(), discoveryMethod: z.string().max(64).check(utf16MaxLength(64)).optional(),
  claimedGame: z.string().max(120).check(utf16MaxLength(120)).optional(), claimedPatch: z.string().max(64).check(utf16MaxLength(64)).optional(),
  claimedPublisher: z.string().max(120).check(utf16MaxLength(120)).optional(), claimedCategory: z.string().max(64).check(utf16MaxLength(64)).optional()
}).strict();
const gamingHybridCandidatesFields = {
  workflowId: z.string().check(legacyUuid()), idempotencyKey,
  discoveryType: z.enum(['gameplay_evidence', 'currentness_verification']).optional(),
  candidates: z.array(gamingHybridCandidateSchema).min(1).max(GAMING_HYBRID_LIMITS.candidates)
};
export const gamingHybridCandidatesSchema = z.discriminatedUnion('contractVersion', [
  z.object({ contractVersion: z.literal(GAMING_HYBRID_CONTRACT_VERSION), ...gamingHybridCandidatesFields }).strict(),
  z.object({ contractVersion: z.literal(GAMING_HYBRID_V2_CONTRACT_VERSION), ...gamingHybridCandidatesFields,
    expectedRevision: z.number().check(...legacyInteger()).min(0).max(1_000_000) }).strict()
]);
export const gamingHybridIngestionSchema = z.object({
  contractVersion: version, workflowId: z.string().check(legacyUuid()), idempotencyKey,
  candidateIds: z.array(z.string().check(legacyUuid())).min(1).max(GAMING_HYBRID_LIMITS.candidates),
  storagePolicy: gamingHybridStoragePolicySchema, confirmStore: z.boolean().default(false)
}).strict();
export type GamingHybridQuery = z.infer<typeof gamingHybridQuerySchema>;
export type GamingHybridState = 'answer_ready' | 'clarification_required' | 'discovery_required' | 'temporarily_unavailable' | 'ingestion_pending';
export type GamingGuideOutcome = 'answer_ready' | 'need_new_source' | 'clarification_required' | 'temporarily_unavailable';
export interface GamingHybridResponse {
  /** Additive frontend projection; legacy state/nextAction still govern authority and budgets. */
  frontendOutcome?: GamingGuideOutcome;
  searchHint?: string;
  contractVersion: GamingHybridContractVersion;
  requestId: string;
  revision?: number;
  selectedCandidateIds?: string[];
  selectedEvidenceIds?: string[];
  coverageSatisfied?: boolean;
  missingCoverage?: string[];
  gapAssessmentStatus?: 'assessed' | 'unknown' | 'not_assessed';
  requirementSupport?: Array<{ requirement: string; candidateIds: string[]; evidenceIds: string[] }>;
  workflowId?: string;
  state: GamingHybridState;
  nextAction: 'answer' | 'clarify' | 'search' | 'verify_currentness' | 'retry_later' | 'poll_ingestion' | 'stop';
  reason: string;
  sourceKnown: boolean;
  evidenceSelected: boolean;
  freshnessStatus: 'current' | 'stale' | 'unverified' | 'not_applicable' | 'conflicting';
  verifiedAsOf?: string;
  effectivePatch?: string;
  effectiveBuild?: string;
  applicabilityStatus?: 'verified_current' | 'partially_verified' | 'stale' | 'conflicting' | 'unverified';
  gameplayEvidenceStatus?: 'accepted_transient' | 'currentness_pending' | 'freshness_verified' | 'stale' | 'unverified';
  acceptedGameplayCandidateCount?: number;
  currentnessRequirements?: Array<'official_source_required' | 'current_patch_or_build_required' | 'hotfix_check_required_if_supported' | 'official_live_status_required'>;
  qualification?: string;
  clarification?: string;
  discovery?: { type?: 'gameplay_evidence' | 'currentness_verification'; round: number; maxRounds: number; maxCandidates: number; searchQueries: string[];
    continuationRequired?: boolean; replacementAllowed?: boolean; recoveryRemaining?: number;
    nextSubmissionCandidateLimit?: number; remainingTotalAcquisitionMs?: number; remainingCandidateUrls?: number;
    acquisitionHints?: Array<{ scope: 'url' | 'domain'; target: string; reasonCode: string; observedAt: string; expiresAt: string }>;
    reviewedSources?: Array<{ url: string; ruleId: string; role: 'current_index' | 'live_status' }> };
  candidates?: Array<{ candidateId?: string; url?: string; decision: string; reasonCodes: string[]; sourceCategory?: string;
    origin?: 'submitted' | 'required_official_article' }>;
  answer?: { response: string; sources: Array<{ url: string; title?: string; sourceId?: string; patchVersion?: string; fetchedAt?: string }>;
    grounding?: 'model_knowledge'; provenance: 'arcanos-trinity'; requestId: string };
  ingestion?: { ingestionId: string; status: string; statusUrl: string; maxPolls: number };
}
