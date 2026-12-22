import { createHash } from 'node:crypto';
import { utf16MaxLength, utf16MinLength } from '@shared/validation/zodStringChecks.js';

import { z } from 'zod';
import { legacyInteger } from '@shared/validation/zodNumberChecks.js';
import { formatZodIssues } from '@shared/validation/zodIssues.js';

import {
  findOrCreateGptJob,
  getJobById,
  IdempotencyKeyConflictError,
  JobRepositoryUnavailableError
} from '@core/db/repositories/jobRepository.js';
import * as gamingSourceRepository from '@core/db/repositories/gamingSourceRepository.js';
import { logger } from '@platform/logging/structuredLogging.js';
import { buildQueuedGptJobInput } from '@shared/gpt/asyncGptJob.js';
import {
  buildGamingDocumentSearchText,
  classifyGamingDocumentQuality,
  classifyGamingStructuredExtractionQuality,
  selectGamingSourceAdmissionUrl,
  selectGamingSourcePublicUrl
} from '@shared/gaming/gamingDocumentIngestionCore.js';
import { normalizeGamingGameIdentity } from '@shared/gaming/gamingGameIdentity.js';
import { gamingSourceRequiresAuthorityReassessment } from '@shared/gaming/gamingSourceAuthority.js';
import { GAMING_STORED_APPLICABILITY_VERSION } from '@shared/gaming/gamingStoredEvidenceCore.js';
import { assessGamingSourcePolicy, evaluateGamingFreshness, extractGamingFreshnessMetadata, GAMING_FRESHNESS_POLICY_VERSION, GAMING_SOURCE_POLICY_VERSION, type GamingFreshnessEvidence } from '@shared/gaming/gamingFreshnessCore.js';
import { assessGamingClearSourceIdentity, GAMING_AMBIGUOUS_SCOPE_RULE, gamingClearHistoricalSourceVerified } from '@shared/gaming/gamingClearSource.js';
import { assessGamingStructuralUsability } from '@shared/gaming/gamingStructuralEvidence.js';
import { GAMING_EVIDENCE_UNIT_POLICY_VERSION } from '@shared/gaming/gamingEvidenceUnits.js';
import { isGamingApprovedArtifactCurrent } from '@shared/gaming/gamingHybridPolicyCore.js';
import { GAMING_CLEAR_VERSION, GAMING_CLEAR_POLICY_VERSION, GAMING_CLEAR_WEIGHTS,
  gamingClearAssessmentRecordSchema, parseGamingClearAssessment, type GamingClearAssessment } from '@shared/gaming/gamingClearPolicy.js';
import { GAMING_GAME_REGISTRY } from '@shared/gaming/gamingGameRegistry.js';
import { truncateTextByCharacters } from '@shared/http/clientResponseCommon.js';
import { planAutonomousWorkerJob } from '@services/workerAutonomyService.js';

import { ingestGamingBuildResource, inspectGamingBuildResourceSourceUse } from './gamingBuildResources.js';
import {
  GAMING_DOCUMENT_RESOLVER_VERSION,
  GamingDocumentAcquisitionError,
  describeGamingDocumentSource,
  isResolvedGamingDocumentIdentityVerified,
  projectGamingDocumentPublicUrl,
  resolveGamingDocument,
  type ResolvedGamingDocument
} from './gamingDocumentResolution.js';
import {
  chunkGamingDocument,
  GAMING_DOCUMENT_CHUNKING_VERSION,
  GAMING_DURABLE_DOCUMENT_LIMITS,
  hashGamingDocumentRevision
} from './gamingDurableDocumentChunks.js';

import {
  GAMING_BUILD_RESOURCE_SCHEMA_VERSION,
  GAMING_BUILD_RESOURCE_HARD_LIMITS,
  GAMING_RESOURCE_TYPES,
  type GamingResourceType
} from './gamingBuildResourceSchema.js';
import { sanitizeGamingDiscoveryCandidateUrl } from './gamingSourceDiscovery.js';
import { textContainsExactGamingVersion } from './gamingVersion.js';

import {
  retrieveStoredGamingKnowledge,
  type GamingStoredKnowledgeContext,
  type GamingStoredKnowledgeInput
} from './gamingStoredKnowledge.js';
const { GamingSourceRepositoryUnavailableError, getGamingSourceById, persistGamingSourceRevision } = gamingSourceRepository;
export type { GamingStoredKnowledgeContext } from './gamingStoredKnowledge.js';
export const GAMING_SOURCE_INGESTION_REQUEST_PATH = '/gpt-access/gaming/sources/ingestions';
export const GAMING_SOURCE_REFRESH_REQUEST_PATH = '/gpt-access/gaming/sources/refreshes';
export const GAMING_SOURCE_INGESTION_REASON = 'gaming_source_ingestion';
export const GAMING_SOURCE_INGESTION_GPT_ID = 'arcanos-gaming';

const MAX_SOURCE_URLS = 4;
const MAX_TITLE_CHARS = 240;
const MIN_USEFUL_TEXT_CHARS = 120;
const IDEMPOTENCY_KEY_MAX_CHARS = 240;
const GAMING_SOURCE_OPERATION_ERROR_MAX_CHARS = 240;
const GAMING_PATCH_VERSION_MAX_CHARS = 64;
const SOURCE_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const VERIFIED_PATCH_METHODS = new Set([
  'extractor',
  'fetched_content_exact_match'
]);

const allowedSourceTypeHints = GAMING_RESOURCE_TYPES.filter(
  (value): value is Exclude<GamingResourceType, 'unknown'> => value !== 'unknown'
);

const sourceTypeHintSchema = z.enum(
  allowedSourceTypeHints as [Exclude<GamingResourceType, 'unknown'>, ...Array<Exclude<GamingResourceType, 'unknown'>>]
);

const ingestPayloadSchema = z.object({
  game: z.string().trim().min(1).max(120).check(utf16MaxLength(120)),
  sourceUrls: z.array(z.string().min(1).max(2_048).check(utf16MaxLength(2_048))).min(1).max(MAX_SOURCE_URLS),
  sourceTypeHint: sourceTypeHintSchema.optional(),
  patchVersion: z.string().trim().min(1).max(64).check(utf16MaxLength(64)).optional(),
  origin: z.enum(['user_supplied', 'gpt_web_search']).optional().default('user_supplied'),
  idempotencyKey: z.string().trim().check(...utf16MinLength(8)).max(IDEMPOTENCY_KEY_MAX_CHARS).check(utf16MaxLength(IDEMPOTENCY_KEY_MAX_CHARS)).optional()
}).strict();

const ingestRequestSchema = z.object({
  action: z.enum(['ingest']),
  payload: ingestPayloadSchema
}).strict();

const refreshPayloadSchema = z.object({
  sourceIds: z.array(z.string().trim().regex(SOURCE_ID_PATTERN)).min(1).max(MAX_SOURCE_URLS),
  idempotencyKey: z.string().trim().check(...utf16MinLength(8)).max(IDEMPOTENCY_KEY_MAX_CHARS).check(utf16MaxLength(IDEMPOTENCY_KEY_MAX_CHARS)).optional(),
  reason: z.enum(['user_requested', 'stale', 'patch_update']).optional().default('user_requested')
}).strict();

const refreshRequestSchema = z.object({
  action: z.enum(['refresh']),
  payload: refreshPayloadSchema
}).strict();

const queuedSourceSchema = z.object({
  submittedIndex: z.number().check(...legacyInteger()).min(0).max(MAX_SOURCE_URLS - 1),
  canonicalUrl: z.string().url().max(2_048).check(utf16MaxLength(2_048)),
  // Server-owned refresh provenance; still admitted and fetched from scratch by the worker.
  acquisitionUrl: z.string().url().max(2_048).check(utf16MaxLength(2_048)).optional(),
  policyGame: z.string().trim().min(1).max(120).check(utf16MaxLength(120)).optional(),
  game: z.string().trim().min(1).max(120).check(utf16MaxLength(120)),
  gameKey: z.string().trim().min(1).max(160).check(utf16MaxLength(160)),
  sourceId: z.string().regex(SOURCE_ID_PATTERN).optional(),
  sourceTypeHint: sourceTypeHintSchema.optional(),
  sourceTrustType: z.enum(['official', 'patch_notes', 'wiki', 'curated', 'supplied']).optional(),
  trustScore: z.number().min(0).max(1).optional(),
  patchVersion: z.string().trim().min(1).max(64).check(utf16MaxLength(64)).optional(),
  origin: z.enum(['user_supplied', 'gpt_web_search', 'refresh']),
  // Generic refresh cannot erase prior quality authority into legacy acceptance.
  // Only a newly approved hybrid artifact may clear this server-owned restriction.
  clearReassessmentRequired: z.literal(true).optional(),
  // Server-owned content binding for explicit non-authoritative retention.
  retainedApproval: z.object({
    actorScopeHash: z.string().regex(/^[a-f0-9]{64}$/u),
    contentHash: z.string().regex(/^[a-f0-9]{64}$/u),
    policyVersion: z.literal('gaming-hybrid-candidates/v1'),
    recordType: z.enum(['guide', 'build', 'meta']).optional()
  }).strict().optional(),
  // Server-created only. The public ingest/refresh schemas deliberately cannot submit this authority.
  hybridApproval: z.object({
    actorScopeHash: z.string().regex(/^[a-f0-9]{64}$/u),
    contentHash: z.string().regex(/^[a-f0-9]{64}$/u),
    policyVersion: z.literal('gaming-hybrid-candidates/v1'),
    freshnessPolicyVersion: z.literal(GAMING_FRESHNESS_POLICY_VERSION),
    sourcePolicyVersion: z.literal(GAMING_SOURCE_POLICY_VERSION),
    recordType: z.enum(['guide', 'build', 'meta']),
    gamingClear: z.unknown().transform((value, context) => {
      const assessment = parseGamingClearAssessment(value);
      if (!assessment || assessment.profile !== 'source' || !assessment.qualityEligible
        || JSON.stringify(assessment).length > 12_000) {
        context.addIssue({ code: z.ZodIssueCode.custom, message: 'A current bounded source quality assessment is required.' });
        return z.NEVER;
      }
      return assessment;
    }).optional(),
    applicabilityContext: z.object({
      game: z.string().trim().min(1).max(120).check(utf16MaxLength(120)),
      mode: z.enum(['guide', 'build', 'meta']),
      classification: z.enum(['stable', 'patch_sensitive', 'seasonal', 'live_status']),
      seasonalPatchRequired: z.boolean(),
      historical: z.boolean(),
      requestedVersion: z.string().trim().min(1).max(64).check(utf16MaxLength(64)).optional(),
      contextFingerprint: z.string().regex(/^[a-f0-9]{64}$/u),
      edition: z.string().trim().min(1).max(120).check(utf16MaxLength(120)).optional(),
      platform: z.string().trim().min(1).max(80).check(utf16MaxLength(80)).optional(),
      region: z.string().trim().min(1).max(80).check(utf16MaxLength(80)).optional()
    }).strict().optional(),
    applicabilityBinding: z.string().regex(/^[a-f0-9]{64}$/u).optional(),
    authorityRestrictionCount: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER).optional(),
    freshness: z.record(z.string(), z.unknown()).refine(value => JSON.stringify(value).length <= 8_000)
  }).strict().optional()
}).strict();

const admissionErrorSchema = z.object({
  code: z.enum([
    'INVALID_URL',
    'UNSUPPORTED_SCHEME',
    'CREDENTIALS_NOT_ALLOWED',
    'URL_BLOCKED',
    'DUPLICATE_URL',
    'SOURCE_NOT_FOUND'
  ]),
  message: z.string().max(240).check(utf16MaxLength(240)),
  retryable: z.literal(false)
}).strict();

const rejectedSourceSchema = z.object({
  submittedIndex: z.number().check(...legacyInteger()).min(0).max(MAX_SOURCE_URLS - 1),
  status: z.literal('rejected'),
  recordsCreated: z.literal(0),
  recordsUpdated: z.literal(0),
  error: admissionErrorSchema
}).strict();

const queuedGamingIngestionBodySchema = z.object({
  action: z.enum(['ingest', 'refresh']),
  schemaVersion: z.literal('1'),
  sources: z.array(queuedSourceSchema).min(1).max(MAX_SOURCE_URLS),
  rejectedSources: z.array(rejectedSourceSchema).max(MAX_SOURCE_URLS),
  submittedCount: z.number().check(...legacyInteger()).min(1).max(MAX_SOURCE_URLS),
  refreshReason: z.enum(['user_requested', 'stale', 'patch_update']).optional()
}).strict();

const retainedGamingClearPolicies = new Set([
  'gaming-clear-policy/v1', 'gaming-clear-policy/v2', 'gaming-clear-policy/v3',
  'gaming-clear-policy/v4', 'gaming-clear-policy/v5', 'gaming-clear-policy/v6',
  'gaming-clear-policy/v7', 'gaming-clear-policy/v8', 'gaming-clear-policy/v9', 'gaming-clear-policy/v10', GAMING_CLEAR_POLICY_VERSION
]);
const retainedGamingSourceAssessmentSchema = gamingClearAssessmentRecordSchema.refine(assessment => {
  const [policy, questionProfile, profile, extra] = assessment.policyProfile.split(':');
  return assessment.profile === 'source' && assessment.qualityEligible && profile === 'source' && extra === undefined
    && retainedGamingClearPolicies.has(policy)
    && Object.hasOwn(GAMING_CLEAR_WEIGHTS, questionProfile)
    && JSON.stringify(assessment).length <= 12_000;
});
// Status projects an already retained operation. Strip its historical approval
// after validating the strict wire shape so this read cannot supply execution authority.
const retainedQueuedGamingSourceSchema = queuedSourceSchema.extend({
  hybridApproval: queuedSourceSchema.shape.hybridApproval.unwrap().extend({
    // Original retained v1 producers used source-policy v1; this is read-only compatibility.
    sourcePolicyVersion: z.enum(['gaming-hybrid-source-policy-v1', GAMING_SOURCE_POLICY_VERSION]),
    gamingClear: retainedGamingSourceAssessmentSchema.optional()
  }).optional()
}).transform(({ hybridApproval: _historicalApproval, ...source }) => source);
const retainedGamingIngestionBodySchema = queuedGamingIngestionBodySchema.extend({
  sources: z.array(retainedQueuedGamingSourceSchema).min(1).max(MAX_SOURCE_URLS)
});

type QueuedGamingSource = z.infer<typeof queuedSourceSchema>;
type RejectedGamingSource = z.infer<typeof rejectedSourceSchema>;
type QueuedGamingIngestionBody = z.infer<typeof queuedGamingIngestionBodySchema>;

export type GamingSourcePublicStatus =
  | 'queued'
  | 'running'
  | 'stored'
  | 'updated'
  | 'unchanged'
  | 'rejected'
  | 'failed';

/** Storage completion and eligibility for grounded generation are independent. */
export type GamingSourceClassification = 'verified' | 'stored_unverified' | 'reference_only' | 'needs_reassessment' | 'rejected';

export interface GamingSourcePublicError {
  code: string;
  message: string;
  retryable: boolean;
}

export interface GamingSourceIngestionItemResult {
  submittedIndex: number;
  status: GamingSourcePublicStatus;
  canonicalUrl?: string;
  sourceId?: string;
  sourceType?: string;
  patchVersion?: string;
  recordsCreated: number;
  recordsUpdated: number;
  fetchedAt?: string;
  completedAt?: string;
  warnings?: string[];
  error?: GamingSourcePublicError;
  classification?: GamingSourceClassification;
  generationEligible?: boolean;
  reasonCodes?: string[];
}

export interface GamingSourceIngestionOutput {
  ok: true;
  action: 'ingest' | 'refresh' | 'status';
  ingestionId: string;
  status: 'queued' | 'running' | 'completed' | 'completed_with_errors' | 'failed' | 'cancelled' | 'expired';
  counts: {
    total: number;
    queued: number;
    succeeded: number;
    rejected: number;
    failed: number;
    recordsCreated: number;
    recordsUpdated: number;
  };
  sources: GamingSourceIngestionItemResult[];
  createdAt: string;
  updatedAt: string;
  completedAt?: string;
  requestId?: string;
  traceId?: string;
}

export interface GamingSourceGatewayContext {
  actorKey: string;
  requestId?: string;
  traceId?: string;
  idempotencyKey?: string | null;
  logger?: {
    info?: (event: string, data?: Record<string, unknown>) => void;
    warn?: (event: string, data?: Record<string, unknown>) => void;
    error?: (event: string, data?: Record<string, unknown>) => void;
  };
}

function sha256(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex');
}

function gamingSourceActorScopeHash(actorKey: string): string {
  return sha256(`${actorKey}\ngaming-source-ingestion`);
}

function stableJson(value: unknown): string {
  if (Array.isArray(value)) {
    return `[${value.map(stableJson).join(',')}]`;
  }
  if (value && typeof value === 'object') {
    const record = value as Record<string, unknown>;
    return `{${Object.keys(record).sort().map((key) => `${JSON.stringify(key)}:${stableJson(record[key])}`).join(',')}}`;
  }
  return JSON.stringify(value) ?? 'null';
}

function approvalApplicabilityBinding(context: unknown, assessment: unknown, authorityRestrictionCount?: number): string {
  // The durable queue stores JSON. Absent optional fields must have the same
  // binding before persistence and after another process reads that JSON.
  return sha256(stableJson(JSON.parse(JSON.stringify({ context, assessment,
    ...(authorityRestrictionCount === undefined ? {} : { authorityRestrictionCount }) }))));
}

/** Capture before source CLEAR; unavailable history cannot clear a later hold. */
export async function captureGamingSourceAuthorityRestrictionCount(game: string, canonicalUrl: string,
  signal?: AbortSignal, timeoutMs = 1_000): Promise<number | undefined> {
  const budgetMs = Math.max(1, Math.min(1_000, Math.floor(timeoutMs)));
  const deadline = AbortSignal.timeout(budgetMs);
  const readSignal = signal ? AbortSignal.any([signal, deadline]) : deadline;
  let rejectAbort!: () => void;
  const aborted = new Promise<never>((_resolve, reject) => {
    rejectAbort = () => reject(readSignal.reason);
    if (readSignal.aborted) rejectAbort();
    else readSignal.addEventListener('abort', rejectAbort, { once: true });
  });
  try {
    return await Promise.race([gamingSourceRepository.readGamingSourceAuthorityRestrictionCount({ gameKey: canonicalGameKey(game), canonicalUrl },
      { queryTimeoutMs: budgetMs, signal: readSignal }), aborted]);
  } catch (error) {
    if (signal?.aborted) throw error;
    return undefined;
  } finally {
    readSignal.removeEventListener('abort', rejectAbort);
  }
}

function canonicalGameKey(game: string): string {
  return normalizeGamingGameIdentity(game).slice(0, 160);
}

function publicAdmissionError(
  code: RejectedGamingSource['error']['code'],
  message: string
): RejectedGamingSource['error'] {
  return { code, message, retryable: false };
}

function rejectAdmission(
  submittedIndex: number,
  code: RejectedGamingSource['error']['code'],
  message: string
): RejectedGamingSource {
  return {
    submittedIndex,
    status: 'rejected',
    recordsCreated: 0,
    recordsUpdated: 0,
    error: publicAdmissionError(code, message)
  };
}

function admitUrl(
  rawUrl: string,
  submittedIndex: number,
  seenCanonicalUrls: Set<string>
): { source?: string; rejection?: RejectedGamingSource } {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return {
      rejection: rejectAdmission(submittedIndex, 'INVALID_URL', 'The source URL is malformed.')
    };
  }

  if (parsed.protocol !== 'https:') {
    return {
      rejection: rejectAdmission(
        submittedIndex,
        'UNSUPPORTED_SCHEME',
        'Gaming source ingestion accepts public HTTPS URLs only.'
      )
    };
  }
  if (parsed.username || parsed.password) {
    return {
      rejection: rejectAdmission(
        submittedIndex,
        'CREDENTIALS_NOT_ALLOWED',
        'Credentials are not allowed in source URLs.'
      )
    };
  }

  const sanitized = sanitizeGamingDiscoveryCandidateUrl(rawUrl);
  if (sanitized.rejected || !sanitized.url) {
    return {
      rejection: rejectAdmission(
        submittedIndex,
        'URL_BLOCKED',
        'The source URL did not pass the public gaming-source policy.'
      )
    };
  }

  const description = describeGamingDocumentSource(sanitized.url);
  const canonicalUrl = selectGamingSourceAdmissionUrl(sanitized.url, description);
  if (seenCanonicalUrls.has(canonicalUrl)) {
    return {
      rejection: rejectAdmission(
        submittedIndex,
        'DUPLICATE_URL',
        'The canonical source URL is duplicated in this request.'
      )
    };
  }
  seenCanonicalUrls.add(canonicalUrl);
  return { source: canonicalUrl };
}

function resolveExplicitIdempotencyKey(
  bodyKey: string | undefined,
  headerKey: string | null | undefined
): { key?: string; error?: string } {
  const normalizedBodyKey = bodyKey?.trim();
  const normalizedHeaderKey = headerKey?.trim();
  if (normalizedHeaderKey && (normalizedHeaderKey.length < 8 || normalizedHeaderKey.length > IDEMPOTENCY_KEY_MAX_CHARS)) {
    return { error: `Idempotency-Key must be 8-${IDEMPOTENCY_KEY_MAX_CHARS} characters.` };
  }
  if (normalizedBodyKey && normalizedHeaderKey && normalizedBodyKey !== normalizedHeaderKey) {
    return { error: 'payload.idempotencyKey must match the Idempotency-Key header.' };
  }
  const key = normalizedHeaderKey ?? normalizedBodyKey;
  return key ? { key } : { error: 'An idempotencyKey or Idempotency-Key header is required.' };
}

function buildQueuedCounts(body: QueuedGamingIngestionBody) {
  return {
    total: body.submittedCount,
    queued: body.sources.length,
    succeeded: 0,
    rejected: body.rejectedSources.length,
    failed: 0,
    recordsCreated: 0,
    recordsUpdated: 0
  };
}

function queuedSourceResults(body: QueuedGamingIngestionBody): GamingSourceIngestionItemResult[] {
  return [
    ...body.sources.map((source) => ({
      submittedIndex: source.submittedIndex,
      status: 'queued' as const,
      canonicalUrl: source.canonicalUrl,
      ...(source.sourceId ? { sourceId: source.sourceId } : {}),
      recordsCreated: 0,
      recordsUpdated: 0
    })),
    ...body.rejectedSources
  ].map(source => projectGamingSourcePublicResult(source, false)).sort((left, right) => left.submittedIndex - right.submittedIndex);
}

function resolveVerifiedPatch(input: {
  claimedPatch?: string;
  extractedPatch?: string;
  fetchedEvidence: string;
}): { version: string; method: 'extractor' | 'fetched_content_exact_match' } | null {
  const extractedPatch = input.extractedPatch?.trim();
  if (extractedPatch) {
    if (extractedPatch.length > GAMING_PATCH_VERSION_MAX_CHARS) {
      return null;
    }
    return { version: extractedPatch, method: 'extractor' };
  }
  const claimedPatch = input.claimedPatch?.trim();
  if (
    claimedPatch
    && claimedPatch.length <= GAMING_PATCH_VERSION_MAX_CHARS
    && textContainsExactGamingVersion(input.fetchedEvidence, claimedPatch)
  ) {
    return {
      version: claimedPatch,
      method: 'fetched_content_exact_match'
    };
  }
  return null;
}

function readBoundedGamingPatchVersion(value: unknown): string | undefined {
  if (typeof value !== 'string') {
    return undefined;
  }
  const normalized = value.trim();
  return normalized.length > 0
    && normalized.length <= GAMING_PATCH_VERSION_MAX_CHARS
    ? normalized
    : undefined;
}

function equalPatchVersion(left: unknown, right: string): boolean {
  return typeof left === 'string'
    && left.trim().toLowerCase() === right.trim().toLowerCase();
}

function resolveVerifiedStoredPatch(record: {
  patch: string | null;
  revisionPatch: string | null;
  normalized?: Record<string, unknown>;
  provenance?: Record<string, unknown>;
}): string | undefined {
  const patchVersion = readBoundedGamingPatchVersion(
    record.patch ?? record.revisionPatch
  );
  if (!patchVersion) {
    return undefined;
  }
  const provenance = record.provenance ?? {};
  const provenanceMethod = provenance.patchVerificationMethod;
  if (
    typeof provenanceMethod === 'string'
    && VERIFIED_PATCH_METHODS.has(provenanceMethod)
    && equalPatchVersion(provenance.verifiedPatchVersion, patchVersion)
  ) {
    return patchVersion;
  }
  // Compatibility for revisions written before explicit verification metadata:
  // structured extractors already stored their independently parsed patch in
  // the normalized record, while caller-only generic records did not.
  return equalPatchVersion(record.normalized?.patch, patchVersion)
    ? patchVersion
    : undefined;
}

function projectGamingSourcePublicResult(
  source: GamingSourceIngestionItemResult,
  classify = true
): GamingSourceIngestionItemResult {
  const projectedSource = { ...source };
  if (classify && (source.status === 'rejected' || source.status === 'failed')) {
    projectedSource.classification = 'rejected';
    projectedSource.generationEligible = false;
    projectedSource.reasonCodes = [source.error?.code ?? 'SOURCE_PROCESSING_FAILED'];
  }
  if (source.canonicalUrl) {
    // Job/source identity stays exact internally; public results must not display planner payloads.
    try { projectedSource.canonicalUrl = projectGamingDocumentPublicUrl(source.canonicalUrl); }
    catch { delete projectedSource.canonicalUrl; }
  }
  delete projectedSource.patchVersion;
  const patchVersion = readBoundedGamingPatchVersion(source.patchVersion);
  if (patchVersion) {
    projectedSource.patchVersion = patchVersion;
  }
  return projectedSource;
}

function terminalSourceResults(
  body: QueuedGamingIngestionBody,
  status: 'cancelled' | 'expired' | 'failed'
): GamingSourceIngestionItemResult[] {
  const message = status === 'cancelled'
    ? 'The ingestion was cancelled before a source result was recorded.'
    : status === 'expired'
      ? 'The ingestion expired before a source result was recorded.'
      : 'The ingestion failed before a source result was recorded.';
  return [
    ...body.sources.map((source) => ({
      submittedIndex: source.submittedIndex,
      status: 'failed' as const,
      canonicalUrl: source.canonicalUrl,
      ...(source.sourceId ? { sourceId: source.sourceId } : {}),
      recordsCreated: 0,
      recordsUpdated: 0,
      error: {
        code: 'INTERNAL_ERROR',
        message,
        retryable: false
      }
    })),
    ...body.rejectedSources
  ].map(source => projectGamingSourcePublicResult(source)).sort((left, right) => left.submittedIndex - right.submittedIndex);
}

function mapStoredJobStatus(status: string): GamingSourceIngestionOutput['status'] {
  switch (status) {
    case 'pending':
      return 'queued';
    case 'running':
      return 'running';
    case 'cancelled':
      return 'cancelled';
    case 'expired':
      return 'expired';
    case 'completed':
      return 'completed';
    default:
      return 'failed';
  }
}

/** Read a known Gaming job envelope without treating a historical approval as current admission. */
function parseGamingIngestionStatusInput(input: unknown): {
  body: QueuedGamingIngestionBody;
  requestId?: string;
  traceId?: string;
} | null {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return null;
  }
  const record = input as Record<string, unknown>;
  if (record.gptId !== GAMING_SOURCE_INGESTION_GPT_ID || record.executionModeReason !== GAMING_SOURCE_INGESTION_REASON
    || record.requestPath !== GAMING_SOURCE_INGESTION_REQUEST_PATH && record.requestPath !== GAMING_SOURCE_REFRESH_REQUEST_PATH) return null;
  const parsed = retainedGamingIngestionBodySchema.safeParse(record.body);
  if (!parsed.success) return null;
  return { body: parsed.data,
    ...(typeof record.requestId === 'string' ? { requestId: record.requestId } : {}),
    ...(typeof record.traceId === 'string' ? { traceId: record.traceId } : {}) };
}

export function parseQueuedGamingSourceIngestionBody(body: unknown):
  | { ok: true; value: QueuedGamingIngestionBody }
  | { ok: false; error: string } {
  const parsed = queuedGamingIngestionBodySchema.safeParse(body);
  if (!parsed.success) {
    return {
      ok: false,
      error: formatZodIssues(parsed.error, body, queuedGamingIngestionBodySchema)
        .map((issue) => `${issue.path.join('.') || 'body'}: ${issue.message}`)
        .join('; ')
    };
  }
  return { ok: true, value: parsed.data };
}

export function isQueuedGamingSourceIngestion(input: {
  gptId: string;
  requestPath?: string;
  executionModeReason?: string;
  body: Record<string, unknown>;
}): boolean {
  return input.gptId === GAMING_SOURCE_INGESTION_GPT_ID
    && input.executionModeReason === GAMING_SOURCE_INGESTION_REASON
    && (input.requestPath === GAMING_SOURCE_INGESTION_REQUEST_PATH
      || input.requestPath === GAMING_SOURCE_REFRESH_REQUEST_PATH)
    && queuedGamingIngestionBodySchema.safeParse(input.body).success;
}

function buildGatewayValidationError(message: string, sources?: RejectedGamingSource[]) {
  const boundedMessage = truncateTextByCharacters(
    message,
    GAMING_SOURCE_OPERATION_ERROR_MAX_CHARS
  );
  return {
    statusCode: sources && sources.length > 0 ? 422 : 400,
    payload: {
      ok: false,
      error: {
        code: sources && sources.length > 0
          ? 'GAMING_SOURCE_ADMISSION_REJECTED'
          : 'GAMING_SOURCE_VALIDATION_ERROR',
        message: boundedMessage
      },
      ...(sources ? { sources } : {})
    }
  };
}

async function enqueueGamingIngestion(
  body: QueuedGamingIngestionBody,
  idempotencyKey: string,
  context: GamingSourceGatewayContext
) {
  const traceId = context.traceId ?? context.requestId ?? sha256(`${context.actorKey}:${Date.now()}`).slice(0, 24);
  const requestPath = body.action === 'refresh'
    ? GAMING_SOURCE_REFRESH_REQUEST_PATH
    : GAMING_SOURCE_INGESTION_REQUEST_PATH;
  const queuedInput = buildQueuedGptJobInput({
    gptId: GAMING_SOURCE_INGESTION_GPT_ID,
    body,
    bypassIntentRouting: true,
    requestId: context.requestId ?? traceId,
    traceId,
    correlationId: traceId,
    routeHint: body.action,
    requestPath,
    executionModeReason: GAMING_SOURCE_INGESTION_REASON
  });
  const fingerprintHash = sha256(stableJson({
    action: body.action,
    sources: [...body.sources]
      .map((source) => ({
        canonicalUrl: source.canonicalUrl,
        ...(source.acquisitionUrl && source.acquisitionUrl !== source.canonicalUrl
          ? { acquisitionUrl: source.acquisitionUrl } : {}),
        ...(source.policyGame ? { policyGame: source.policyGame } : {}),
        gameKey: source.gameKey,
        sourceId: source.sourceId ?? null,
        sourceTypeHint: source.sourceTypeHint ?? null,
        patchVersion: source.patchVersion ?? null,
        ...(source.hybridApproval ? { hybridApproval: source.hybridApproval } : {}),
        ...(source.retainedApproval ? { retainedApproval: source.retainedApproval } : {})
      }))
      .sort((left, right) => left.canonicalUrl.localeCompare(right.canonicalUrl)),
    rejected: body.rejectedSources.map((source) => ({
      submittedIndex: source.submittedIndex,
      code: source.error.code
    })),
    refreshReason: body.refreshReason ?? null
  }));
  const scopeHash = gamingSourceActorScopeHash(context.actorKey);

  try {
    const plannedJob = await planAutonomousWorkerJob('gpt', queuedInput, { maxRetries: 2 });
    const created = await findOrCreateGptJob({
      workerId: process.env.WORKER_ID || 'gpt-access',
      input: queuedInput,
      requestFingerprintHash: fingerprintHash,
      idempotencyScopeHash: scopeHash,
      idempotencyKeyHash: sha256(idempotencyKey),
      idempotencyOrigin: 'explicit',
      createOptions: {
        ...plannedJob,
        correlationId: traceId
      }
    });
    const parsedCreatedAt = new Date(created.job.created_at).toISOString();
    context.logger?.info?.('gaming.source_ingestion.enqueued', {
      traceId,
      ingestionId: created.job.id,
      action: body.action,
      acceptedSourceCount: body.sources.length,
      rejectedSourceCount: body.rejectedSources.length,
      deduplicated: created.deduped
    });
    return {
      statusCode: 202,
      payload: {
        ok: true,
        action: body.action,
        ingestionId: created.job.id,
        status: mapStoredJobStatus(created.job.status),
        deduplicated: created.deduped,
        statusUrl: `${GAMING_SOURCE_INGESTION_REQUEST_PATH}/${created.job.id}`,
        sources: queuedSourceResults(body),
        createdAt: parsedCreatedAt,
        requestId: context.requestId,
        traceId
      }
    };
  } catch (error: unknown) {
    if (error instanceof IdempotencyKeyConflictError) {
      return {
        statusCode: 409,
        payload: {
          ok: false,
          error: {
            code: 'GAMING_SOURCE_IDEMPOTENCY_CONFLICT',
            message: 'The idempotency key is already bound to a different ingestion request.'
          }
        }
      };
    }
    if (error instanceof JobRepositoryUnavailableError) {
      return {
        statusCode: 503,
        payload: {
          ok: false,
          error: {
            code: 'GAMING_SOURCE_JOBS_UNAVAILABLE',
            message: 'Durable gaming-source ingestion is unavailable.'
          }
        }
      };
    }
    context.logger?.error?.('gaming.source_ingestion.enqueue_failed', {
      traceId,
      action: body.action,
      errorType: error instanceof Error ? error.name : 'unknown'
    });
    return {
      statusCode: 500,
      payload: {
        ok: false,
        error: {
          code: 'GAMING_SOURCE_INTERNAL_ERROR',
          message: 'Failed to enqueue gaming-source ingestion.'
        }
      }
    };
  }
}

export async function createGamingSourceIngestion(
  requestBody: unknown,
  context: GamingSourceGatewayContext
) {
  const parsed = ingestRequestSchema.safeParse(requestBody);
  if (!parsed.success) {
    return buildGatewayValidationError(
      formatZodIssues(parsed.error, requestBody, ingestRequestSchema).map((issue) => `${issue.path.join('.')}: ${issue.message}`).join('; ')
    );
  }
  const idempotency = resolveExplicitIdempotencyKey(parsed.data.payload.idempotencyKey, context.idempotencyKey);
  if (!idempotency.key) {
    return buildGatewayValidationError(idempotency.error ?? 'An idempotency key is required.');
  }

  const game = parsed.data.payload.game;
  const gameKey = canonicalGameKey(game);
  const seenCanonicalUrls = new Set<string>();
  const sources: QueuedGamingSource[] = [];
  const rejectedSources: RejectedGamingSource[] = [];
  parsed.data.payload.sourceUrls.forEach((rawUrl, submittedIndex) => {
    const admission = admitUrl(rawUrl, submittedIndex, seenCanonicalUrls);
    if (admission.rejection) {
      rejectedSources.push(admission.rejection);
      return;
    }
    sources.push({
      submittedIndex,
      canonicalUrl: admission.source!,
      game,
      gameKey,
      sourceTypeHint: parsed.data.payload.sourceTypeHint,
      patchVersion: parsed.data.payload.patchVersion,
      origin: parsed.data.payload.origin
    });
  });
  if (sources.length === 0) {
    return buildGatewayValidationError('Every submitted source URL was rejected.', rejectedSources);
  }
  return enqueueGamingIngestion({
    action: 'ingest',
    schemaVersion: '1',
    sources,
    rejectedSources,
    submittedCount: parsed.data.payload.sourceUrls.length
  }, idempotency.key, context);
}

/** Full accepted text and interpretation metadata; never hash a preview or excerpt. */
export function hashGamingApprovedDocument(document: ResolvedGamingDocument): string {
  return sha256(stableJson({ text: document.text, metadata: document.metadata,
    ...(document.currentnessDocument ? { currentnessDocument: document.currentnessDocument } : {}),
    ...(document.sourceUseRestricted !== undefined ? { sourceUseRestricted: document.sourceUseRestricted } : {}),
    ...(document.evidenceUnits?.length ? { evidenceUnits: document.evidenceUnits, evidenceUnitPolicyVersion: GAMING_EVIDENCE_UNIT_POLICY_VERSION } : {}),
    requestedUrl: document.requestedUrl, canonicalUrl: document.canonicalUrl,
    publicUrl: document.publicUrl, resolution: document.resolution, contentType: document.contentType ?? null,
    acquisition: document.acquisition ?? null }));
}

/** Internal hybrid admission adapter; uses the same worker, job ownership, and idempotency lifecycle. */
export async function createApprovedGamingSourceIngestion(
  sources: readonly {
    url: string; game: string; contentHash: string; policyVersion: 'gaming-hybrid-candidates/v1';
    actorScopeHash: string; sourceTrustType: 'official' | 'patch_notes' | 'wiki' | 'curated' | 'supplied';
    recordType?: 'guide' | 'build' | 'meta';
    freshness: Record<string, unknown>;
    sourceAssessment?: GamingClearAssessment;
    retainUnverified?: boolean;
    authorityRestrictionCount?: number;
    applicabilityContext?: { game: string; mode: 'guide' | 'build' | 'meta'; classification: 'stable' | 'patch_sensitive' | 'seasonal' | 'live_status'; historical: boolean; seasonalPatchRequired: boolean;
      requestedVersion?: string; contextFingerprint: string; edition?: string; platform?: string; region?: string };
  }[],
  idempotencyKey: string,
  context: GamingSourceGatewayContext & { canStore: boolean }
) {
  if (!context.canStore) return { statusCode: 403, payload: { ok: false,
    error: { code: 'GAMING_HYBRID_STORAGE_FORBIDDEN', message: 'This caller cannot store discovered Gaming sources.' } } };
  if (sources.length < 1 || sources.length > 3 || sources.some(source => source.actorScopeHash !== sha256(context.actorKey))) {
    return buildGatewayValidationError('The approved candidate scope or count is invalid.');
  }
  const idempotency = resolveExplicitIdempotencyKey(idempotencyKey, context.idempotencyKey);
  if (!idempotency.key) return buildGatewayValidationError(idempotency.error ?? 'An idempotency key is required.');
  const seen = new Set<string>();
  const approved: QueuedGamingSource[] = [];
  for (const [submittedIndex, source] of sources.entries()) {
    if (!source.retainUnverified && (source.sourceAssessment?.subjectHash !== source.contentHash
      || (source.applicabilityContext && source.applicabilityContext.contextFingerprint !== source.sourceAssessment?.contextFingerprint))) {
      return buildGatewayValidationError('The source assessment is not bound to this approved content.');
    }
    const admission = admitUrl(source.url, submittedIndex, seen);
    if (!admission.source) return buildGatewayValidationError('An approved source no longer passes URL admission.');
    const parsedSource = queuedSourceSchema.safeParse({
      submittedIndex, canonicalUrl: admission.source, game: source.game, gameKey: canonicalGameKey(source.game),
      origin: 'gpt_web_search', sourceTrustType: source.sourceTrustType,
      trustScore: source.sourceTrustType === 'official' || source.sourceTrustType === 'patch_notes' ? 0.9 : 0.5,
      ...(source.retainUnverified ? { retainedApproval: { actorScopeHash: source.actorScopeHash, contentHash: source.contentHash,
        policyVersion: source.policyVersion, recordType: source.recordType ?? 'guide' } } : { hybridApproval: { actorScopeHash: source.actorScopeHash, contentHash: source.contentHash,
        policyVersion: source.policyVersion, freshness: source.freshness,
        gamingClear: source.sourceAssessment,
        authorityRestrictionCount: source.authorityRestrictionCount,
        applicabilityContext: source.applicabilityContext,
        freshnessPolicyVersion: GAMING_FRESHNESS_POLICY_VERSION, sourcePolicyVersion: GAMING_SOURCE_POLICY_VERSION,
        recordType: source.recordType ?? 'guide' } })
    });
    if (!parsedSource.success) return buildGatewayValidationError('The approved source artifact is invalid.');
    const approval = parsedSource.data.hybridApproval;
    if (approval && (approval.applicabilityContext || approval.authorityRestrictionCount !== undefined)) {
      approval.applicabilityBinding = approvalApplicabilityBinding(approval.applicabilityContext, approval.gamingClear, approval.authorityRestrictionCount);
    }
    approved.push(parsedSource.data);
  }
  return enqueueGamingIngestion({ action: 'ingest', schemaVersion: '1', sources: approved,
    rejectedSources: [], submittedCount: approved.length }, idempotency.key, context);
}

function gamingSourceRequiresClearReassessment(provenance: Record<string, unknown> | undefined): boolean {
  return gamingSourceRequiresAuthorityReassessment(provenance);
}

export async function refreshGamingSources(
  requestBody: unknown,
  context: GamingSourceGatewayContext
) {
  const parsed = refreshRequestSchema.safeParse(requestBody);
  if (!parsed.success) {
    return buildGatewayValidationError(
      formatZodIssues(parsed.error, requestBody, refreshRequestSchema).map((issue) => `${issue.path.join('.')}: ${issue.message}`).join('; ')
    );
  }
  const idempotency = resolveExplicitIdempotencyKey(parsed.data.payload.idempotencyKey, context.idempotencyKey);
  if (!idempotency.key) {
    return buildGatewayValidationError(idempotency.error ?? 'An idempotency key is required.');
  }

  const sources: QueuedGamingSource[] = [];
  const rejectedSources: RejectedGamingSource[] = [];
  const seenSourceIds = new Set<string>();
  try {
    for (let submittedIndex = 0; submittedIndex < parsed.data.payload.sourceIds.length; submittedIndex += 1) {
      const sourceId = parsed.data.payload.sourceIds[submittedIndex];
      if (seenSourceIds.has(sourceId)) {
        rejectedSources.push(rejectAdmission(
          submittedIndex,
          'DUPLICATE_URL',
          'The source identifier is duplicated in this request.'
        ));
        continue;
      }
      seenSourceIds.add(sourceId);
      const source = await getGamingSourceById(sourceId);
      if (!source) {
        rejectedSources.push(rejectAdmission(
          submittedIndex,
          'SOURCE_NOT_FOUND',
          'The gaming source was not found.'
        ));
        continue;
      }
      const refreshPatchVersion = readBoundedGamingPatchVersion(
        source.latestRevision?.patch
      );
      const priorRequestedUrl = source.latestRevision?.provenance?.requestedUrl;
      const acquisitionUrl = typeof priorRequestedUrl === 'string' && priorRequestedUrl.length <= 2_048
        ? priorRequestedUrl : source.canonicalUrl;
      const priorPolicyGame = source.latestRevision?.provenance?.policyGame;
      sources.push({
        submittedIndex,
        canonicalUrl: source.canonicalUrl,
        acquisitionUrl,
        ...(typeof priorPolicyGame === 'string' && priorPolicyGame.length > 0 && priorPolicyGame.length <= 120
          ? { policyGame: priorPolicyGame } : {}),
        game: source.game,
        gameKey: source.gameKey,
        sourceId: source.id,
        sourceTypeHint: source.sourceType === 'patch_notes' || source.sourceType === 'wiki'
          ? source.sourceType
          : 'article',
        sourceTrustType: source.sourceType,
        trustScore: source.trustScore,
        ...(refreshPatchVersion ? { patchVersion: refreshPatchVersion } : {}),
        ...(gamingSourceRequiresClearReassessment(source.latestRevision?.provenance)
          ? { clearReassessmentRequired: true as const } : {}),
        origin: 'refresh'
      });
    }
  } catch (error: unknown) {
    if (error instanceof GamingSourceRepositoryUnavailableError) {
      return {
        statusCode: 503,
        payload: {
          ok: false,
          error: {
            code: 'GAMING_SOURCE_STORAGE_UNAVAILABLE',
            message: 'Gaming-source refresh storage is unavailable.'
          }
        }
      };
    }
    logger.error('gaming.source_refresh.lookup_failed', {
      requestId: context.requestId,
      traceId: context.traceId,
      errorType: error instanceof Error ? error.name : 'unknown'
    });
    return {
      statusCode: 500,
      payload: {
        ok: false,
        error: {
          code: 'GAMING_SOURCE_INTERNAL_ERROR',
          message: 'Failed to refresh gaming sources.'
        }
      }
    };
  }
  if (sources.length === 0) {
    return buildGatewayValidationError('Every requested gaming source was rejected.', rejectedSources);
  }
  return enqueueGamingIngestion({
    action: 'refresh',
    schemaVersion: '1',
    sources,
    rejectedSources,
    submittedCount: parsed.data.payload.sourceIds.length,
    refreshReason: parsed.data.payload.reason
  }, idempotency.key, context);
}

function readHttpStatus(error: unknown): number | undefined {
  if (!error || typeof error !== 'object') {
    return undefined;
  }
  const response = (error as { response?: unknown }).response;
  if (!response || typeof response !== 'object') {
    return undefined;
  }
  const status = (response as { status?: unknown }).status;
  return typeof status === 'number' && Number.isInteger(status) ? status : undefined;
}

function classifySourceFailure(error: unknown, stage: 'fetch' | 'extract' | 'store'): GamingSourcePublicError {
  if (stage === 'store') return { code: 'STORAGE_FAILED', message: 'The source could not be stored.', retryable: true };
  const status = error instanceof GamingDocumentAcquisitionError ? error.status : readHttpStatus(error);
  if (error instanceof GamingDocumentAcquisitionError) {
    if (error.code === 'URL_BLOCKED') return { code: 'URL_BLOCKED', message: 'The source did not pass public acquisition policy.', retryable: false };
    if (error.code === 'REDIRECT_NOT_ALLOWED') return { code: 'REDIRECT_NOT_ALLOWED', message: 'The source does not satisfy the approved redirect policy.', retryable: false };
    if (error.code === 'SOURCE_TIMEOUT') return { code: 'FETCH_TIMEOUT', message: 'The source fetch timed out.', retryable: true };
    if (['TRANSFER_LIMIT', 'DECODED_LIMIT'].includes(error.acquisition.subreason)) {
      return { code: 'RESPONSE_TOO_LARGE', message: 'The source response exceeds the acquisition limit.', retryable: false };
    }
    if (['DOCUMENT_EXTRACTION_FAILED', 'EXTRACTION_BUDGET_EXHAUSTED'].includes(error.acquisition.subreason)) {
      return { code: 'EXTRACTION_FAILED', message: 'The public document could not be extracted.', retryable: false };
    }
    if (['UNSUPPORTED_ENCODING', 'UNSUPPORTED_CONTENT_TYPE'].includes(error.acquisition.subreason)) {
      return { code: 'UNSUPPORTED_CONTENT_TYPE', message: 'The source did not contain supported public document content.', retryable: false };
    }
    if (error.acquisition.subreason === 'CONDITIONAL_CONTENT_UNAVAILABLE') {
      return { code: 'FETCH_FAILED', message: 'The source response did not provide usable document content.', retryable: false };
    }
  }
  const message = error instanceof Error ? error.message.toLowerCase() : '';
  if (status === 401 || status === 403) {
    return {
      code: status === 401 ? 'AUTHENTICATION_REQUIRED' : 'ACCESS_DENIED',
      message: 'The source does not allow anonymous public fetching.',
      retryable: false
    };
  }
  if (status === 404 || status === 410) {
    return { code: 'SOURCE_NOT_FOUND', message: 'The source page was not found.', retryable: false };
  }
  if (status !== undefined && status >= 300 && status < 400) {
    return {
      code: 'REDIRECT_NOT_ALLOWED',
      message: 'The source response does not satisfy the approved redirect policy.',
      retryable: false
    };
  }
  if (status === 408 || status === 425 || status === 429 || (status !== undefined && status >= 500)) {
    return { code: 'FETCH_FAILED', message: 'The source fetch failed transiently.', retryable: true };
  }
  if (status !== undefined && status >= 400) {
    return { code: 'FETCH_FAILED', message: 'The source rejected the public fetch.', retryable: false };
  }
  if (message.includes('timeout') || message.includes('timed out') || message.includes('deadline')) {
    return { code: 'FETCH_TIMEOUT', message: 'The source fetch timed out.', retryable: true };
  }
  if (message.includes('content type')) {
    return {
      code: 'UNSUPPORTED_CONTENT_TYPE',
      message: 'The source returned an unsupported content type.',
      retryable: false
    };
  }
  if (message.includes('maxcontentlength') || message.includes('too large')) {
    return { code: 'RESPONSE_TOO_LARGE', message: 'The source response is too large.', retryable: false };
  }
  if (message.includes('private') || message.includes('reserved') || message.includes('internal')) {
    return {
      code: 'PRIVATE_NETWORK_BLOCKED',
      message: 'The source did not pass the public-network safety check.',
      retryable: false
    };
  }
  if (message.includes('redirect')) {
    return {
      code: 'REDIRECT_NOT_ALLOWED',
      message: 'The source response does not satisfy the approved redirect policy.',
      retryable: false
    };
  }
  return stage === 'extract'
    ? { code: 'EXTRACTION_FAILED', message: 'The public document could not be extracted.', retryable: false }
    : { code: 'FETCH_FAILED', message: 'The source could not be fetched.', retryable: true };
}

function sourceTypeToRecordType(sourceType: GamingResourceType): 'guide' | 'build' | 'meta' {
  if (['build_planner', 'loadout', 'skill_tree', 'character_profile', 'calculator'].includes(sourceType)) {
    return 'build';
  }
  if (sourceType === 'patch_notes') {
    return 'meta';
  }
  return 'guide';
}

function sourceTypeToTrustType(
  sourceType: GamingResourceType,
  queuedSource: QueuedGamingSource
): 'official' | 'patch_notes' | 'wiki' | 'curated' | 'supplied' {
  if (queuedSource.sourceTrustType) {
    return queuedSource.sourceTrustType;
  }
  if (sourceType === 'patch_notes' || sourceType === 'wiki') {
    return sourceType;
  }
  return 'supplied';
}

function pageLooksAuthenticationBlocked(text: string): boolean {
  if (text.length > 2_000) {
    return false;
  }
  return /\b(?:sign in|log in|login required|enable javascript|verify you are human|captcha|access denied)\b/iu.test(text);
}

async function ingestOneSource(
  source: QueuedGamingSource,
  signal?: AbortSignal,
  context: { requestId?: string; traceId?: string } = {}
): Promise<GamingSourceIngestionItemResult> {
  const startedAt = Date.now();
  const urlHash = sha256(source.canonicalUrl).slice(0, 16);
  const logContext = {
    module: 'gaming-source-ingestion',
    sourceHost: new URL(source.canonicalUrl).hostname,
    sourceUrlHash: urlHash,
    submittedIndex: source.submittedIndex,
    ...context,
    action: source.origin === 'refresh' ? 'refresh' : 'ingest'
  };
  logger.info('gaming.source.fetch_started', logContext);
  let failureStage: 'fetch' | 'extract' | 'store' = 'fetch';
  const holdRestrictedSource = async (canonicalUrl: string) => {
    signal?.throwIfAborted();
    failureStage = 'store';
    await gamingSourceRepository.recordGamingSourceAuthorityHold({ sourceId: source.sourceId, gameKey: source.gameKey,
      canonicalUrl, reason: 'SOURCE_USE_RESTRICTED' });
    signal?.throwIfAborted();
  };
  try {
    signal?.throwIfAborted();
    if (source.origin === 'refresh' && source.sourceId && !source.hybridApproval && !source.clearReassessmentRequired) {
      // A queue created by an older binary may predate the refresh restriction.
      // Recheck current source provenance before an unapproved worker refresh.
      const priorSource = await getGamingSourceById(source.sourceId);
      signal?.throwIfAborted();
      if (gamingSourceRequiresClearReassessment(priorSource?.latestRevision?.provenance)) {
        source = { ...source, clearReassessmentRequired: true };
      }
    }
    if (source.hybridApproval && !source.hybridApproval.gamingClear) {
      return { submittedIndex: source.submittedIndex, status: 'rejected', canonicalUrl: source.canonicalUrl,
        recordsCreated: 0, recordsUpdated: 0, completedAt: new Date().toISOString(),
        error: { code: 'APPROVED_ASSESSMENT_REQUIRED', message: 'Evaluate this legacy source approval with the current quality policy before storing.', retryable: false } };
    }
    const fetchedAt = new Date().toISOString();
    const acquisitionUrl = source.acquisitionUrl ?? source.canonicalUrl;
    const document = await resolveGamingDocument(acquisitionUrl, GAMING_DURABLE_DOCUMENT_LIMITS.documentChars, {
      signal,
      documentPurpose: 'durable',
      includeLinks: false,
      rawDocumentMaxChars: GAMING_BUILD_RESOURCE_HARD_LIMITS.maxHtmlChars
    });
    failureStage = 'extract';
    signal?.throwIfAborted();
    if (!isResolvedGamingDocumentIdentityVerified(document, acquisitionUrl)) {
      return { submittedIndex: source.submittedIndex, status: 'rejected', canonicalUrl: source.canonicalUrl,
        recordsCreated: 0, recordsUpdated: 0, completedAt: new Date().toISOString(),
        error: { code: 'RESOLVED_SOURCE_IDENTITY_MISMATCH', message: 'The acquired source identity could not be verified.', retryable: false } };
    }
    const storageCanonicalUrl = source.origin === 'refresh' ? source.canonicalUrl : document.canonicalUrl;
    const policyGame = source.hybridApproval?.applicabilityContext?.game ?? source.policyGame ?? source.game;
    const finalPolicy = assessGamingSourcePolicy(document.canonicalUrl, policyGame);
    if (!finalPolicy.durableAllowed || document.sourceUseRestricted && !document.decodedSourceUseRestricted
      || /\b(?:no (?:automated|machine) (?:access|use)|automated (?:access|use) (?:is )?prohibited|do not (?:store|redistribute) (?:this|our) content)\b/iu.test(document.text)) {
      await holdRestrictedSource(storageCanonicalUrl);
      return { submittedIndex: source.submittedIndex, status: 'rejected', canonicalUrl: source.canonicalUrl,
        recordsCreated: 0, recordsUpdated: 0, completedAt: new Date().toISOString(),
        error: { code: 'SOURCE_USE_RESTRICTED', message: 'The final source does not permit this durable source use.', retryable: false } };
    }
    // Permission observations are independent of artifact validity. Inspect only
    // bounded supported fields, without adapters, build admission or caching,
    // so even a stale queued approval cannot skip a newly observed restriction.
    const decodedSourceUseRestricted = document.decodedSourceUseRestricted === true || inspectGamingBuildResourceSourceUse({ url: document.canonicalUrl, requestedGame: source.game,
      contentType: document.contentType,
      html: document.rawDocument?.contentType.includes('html') ? document.rawDocument.body : undefined,
      text: document.rawDocument?.contentType.includes('json') ? document.rawDocument.body : document.text,
      metadata: { title: document.metadata.title, headings: document.metadata.headings }, signal });
    signal?.throwIfAborted();
    if (decodedSourceUseRestricted) await holdRestrictedSource(storageCanonicalUrl);
    // A queued worker has its own process/lifetime. Reacquire safely, then require the exact
    // complete artifact approved by the caller; a changed or newly truncated page
    // needs a new evaluation even when its retained prefix has the approved hash.
    if (source.hybridApproval && !isGamingApprovedArtifactCurrent({
      approvedContentHash: source.hybridApproval.contentHash, documentContentHash: hashGamingApprovedDocument(document),
      instructionFiltered: document.metrics.instructionFiltered, truncated: document.metrics.truncated })) {
      return { submittedIndex: source.submittedIndex, status: 'rejected', canonicalUrl: source.canonicalUrl,
        recordsCreated: 0, recordsUpdated: 0, completedAt: new Date().toISOString(),
        error: { code: 'APPROVED_CONTENT_CHANGED', message: 'The source changed after approval; evaluate it again before storing.', retryable: false } };
    }
    if (source.retainedApproval && (source.hybridApproval
      || source.retainedApproval.contentHash !== hashGamingApprovedDocument(document))) {
      return { submittedIndex: source.submittedIndex, status: 'rejected', canonicalUrl: source.canonicalUrl,
        recordsCreated: 0, recordsUpdated: 0, completedAt: new Date().toISOString(),
        error: { code: 'APPROVED_CONTENT_CHANGED', message: 'The retained source changed; evaluate it again before storing.', retryable: false } };
    }
    if (document.metrics.instructionFiltered) {
      return { submittedIndex: source.submittedIndex, status: 'rejected', canonicalUrl: source.canonicalUrl,
        recordsCreated: 0, recordsUpdated: 0, completedAt: new Date().toISOString(),
        error: { code: 'SOURCE_INSTRUCTIONS_REJECTED', message: 'Source instructions were rejected.', retryable: false } };
    }
    if (decodedSourceUseRestricted) {
      return { submittedIndex: source.submittedIndex, status: 'rejected', canonicalUrl: source.canonicalUrl,
        recordsCreated: 0, recordsUpdated: 0, completedAt: new Date().toISOString(),
        error: { code: 'SOURCE_USE_RESTRICTED', message: 'Source use is restricted.', retryable: false } };
    }
    const approvedAssessment = source.hybridApproval?.gamingClear;
    if (source.hybridApproval && (!approvedAssessment || approvedAssessment.subjectHash !== source.hybridApproval.contentHash
      || approvedAssessment.rubricVersion !== GAMING_CLEAR_VERSION
      || !approvedAssessment.policyProfile.startsWith(`${GAMING_CLEAR_POLICY_VERSION}:`))) {
      return { submittedIndex: source.submittedIndex, status: 'rejected', canonicalUrl: source.canonicalUrl,
        recordsCreated: 0, recordsUpdated: 0, completedAt: new Date().toISOString(),
        error: { code: 'APPROVED_CONTENT_CHANGED', message: 'The source assessment requires a new evaluation.', retryable: false } };
    }
    const approvalApplicable = (): boolean => {
      const approval = source.hybridApproval;
      if (!approval) return true;
      if (document.metadata.articlePreview) return false;
      const applicability = approval.applicabilityContext;
      if (applicability && (applicability.contextFingerprint !== approvedAssessment?.contextFingerprint
        || approval.applicabilityBinding !== approvalApplicabilityBinding(applicability, approvedAssessment, approval.authorityRestrictionCount))) return false;
      if (!applicability && approval.authorityRestrictionCount !== undefined
        && approval.applicabilityBinding !== approvalApplicabilityBinding(undefined, approvedAssessment, approval.authorityRestrictionCount)) return false;
      const freshness = approval.freshness as unknown as GamingFreshnessEvidence;
      if (document.acquisition && (freshness.url !== document.publicUrl || freshness.policyVersion !== finalPolicy.policyVersion
        || freshness.authority !== finalPolicy.authority || freshness.category !== finalPolicy.category
        || freshness.ruleId !== finalPolicy.ruleId)) return false;
      const at = new Date();
      const historical = applicability?.historical && gamingClearHistoricalSourceVerified({ ...applicability,
        prompt: 'historical patch' }, freshness, at);
      const until = approval?.freshness.effectiveUntil;
      if (until !== undefined && (typeof until !== 'string' || !Number.isFinite(Date.parse(until)))) return false;
      if (typeof until === 'string' && Date.parse(until) <= at.getTime() && !historical) return false;
      if (applicability?.historical) return Boolean(historical);
      if (approvedAssessment?.gates.freshness === 'not_applicable') return true;
      if (!applicability) return approvedAssessment?.policyProfile.endsWith(':walkthrough:source') === true
        || approvedAssessment?.policyProfile.endsWith(':explanation:source') === true;
      const verification = approval.freshness.currentVerification as { artifactHash?: string; indexHash?: string;
        evidence?: GamingFreshnessEvidence; snippet?: string } | undefined;
      const index = verification?.evidence;
      const boundIndex = index && verification?.artifactHash === approval.contentHash
        && /^[a-f0-9]{64}$/u.test(verification.indexHash ?? '') && (verification.snippet?.length ?? Infinity) <= 600
        && index.currentness === 'current_index' && Boolean(index.ruleId)
        && assessGamingSourcePolicy(index.url, applicability.game).ruleId === index.ruleId;
      const question = applicability.classification === 'seasonal'
        ? applicability.seasonalPatchRequired ? 'current seasonal build' : 'current season'
        : applicability.classification === 'patch_sensitive' ? 'current patch build'
          : applicability.classification === 'live_status' ? 'live server status' : 'explain the route';
      const checked = evaluateGamingFreshness({ ...applicability, question,
        evidence: [freshness, ...(boundIndex ? [index!] : [])], now: at });
      return checked.usable && checked.selectedEvidenceIds.includes(freshness.id);
    };
    const expiredApprovalResult = () => ({ submittedIndex: source.submittedIndex, status: 'rejected' as const,
      canonicalUrl: source.canonicalUrl, recordsCreated: 0, recordsUpdated: 0, completedAt: new Date().toISOString(),
      error: { code: 'APPROVED_APPLICABILITY_EXPIRED', message: 'The source applicability requires a new evaluation before storing.', retryable: false } });
    if (!approvalApplicable()) return expiredApprovalResult();
    const structural = assessGamingStructuralUsability({ units: document.evidenceUnits });
    const chunked = await chunkGamingDocument(document.text, { signal, evidenceUnits: document.evidenceUnits });
    const cleanedText = chunked.text;
    const documentTruncated = document.metrics.truncated || chunked.documentTruncated;
    const documentQuality = classifyGamingDocumentQuality({
      cleanedText,
      metadata: document.metadata,
      game: source.game,
      navigationDensity: document.extraction.navigationDensity,
      truncated: documentTruncated,
      minUsefulTextChars: MIN_USEFUL_TEXT_CHARS,
      evidenceUnits: document.evidenceUnits
    });
    const resolutionProvenance = {
      resolverId: document.resolution.resolverId,
      resolverVersion: document.resolution.resolverVersion,
      resolutionStrategy: document.resolution.strategy,
      requestedHost: new URL(document.requestedUrl).hostname,
      finalHost: document.host,
      ...(document.acquisition ? { acquisitionPolicyVersion: document.acquisition.policyVersion,
        redirectCount: document.acquisition.redirectCount } : {}),
      resolvedDocumentType: document.resolution.documentType,
      documentTruncated,
      rawTextLength: document.metrics.rawTextLength,
      cleanedTextLength: cleanedText.length,
      documentCharsResolved: document.extraction.cleanedTextLength,
      documentCharsIndexed: chunked.indexedChars,
      chunkCount: chunked.chunks.length,
      chunkingVersion: chunked.chunkingVersion,
      ...(document.evidenceUnits?.length ? { evidenceUnitPolicyVersion: GAMING_EVIDENCE_UNIT_POLICY_VERSION,
        evidenceUnitCount: document.evidenceUnits.length } : {}),
      coverageStatus: documentTruncated ? 'partial' : 'complete'
    };
    logger.info('gaming.source.resolution_completed', {
      ...logContext,
      ...resolutionProvenance,
      extraction: document.structureDiagnostics,
      documentQuality
    });
    // A short, readable reference can be retained without being promoted into
    // gameplay evidence. Empty/login responses still fail before persistence.
    if (!chunked.chunks.length || !structural.hasIntactUsableUnit && cleanedText.length < MIN_USEFUL_TEXT_CHARS
      && pageLooksAuthenticationBlocked(cleanedText)) {
      const code = pageLooksAuthenticationBlocked(cleanedText)
        ? 'AUTHENTICATION_REQUIRED'
        : 'EXTRACTION_EMPTY';
      return {
        submittedIndex: source.submittedIndex,
        status: 'rejected',
        canonicalUrl: source.canonicalUrl,
        ...(source.sourceId ? { sourceId: source.sourceId } : {}),
        recordsCreated: 0,
        recordsUpdated: 0,
        completedAt: new Date().toISOString(),
        error: {
          code,
          message: code === 'AUTHENTICATION_REQUIRED'
            ? 'The source requires an interactive or authenticated session.'
            : 'The source did not contain enough usable public text.',
          retryable: false
        }
      };
    }

    const pageTitle = document.metadata.title?.slice(0, MAX_TITLE_CHARS);
    const pageHeadings = document.metadata.headings?.slice(0, 1_000);
    // Approved artifacts already bind this exact acquired identity. Unapproved
    // acquisition needs the same independent proof, not another URL/title guess.
    const identity = source.hybridApproval ? undefined : assessGamingClearSourceIdentity(document,
      { game: policyGame, mode: 'guide', prompt: '' }, finalPolicy);
    const unapprovedGameIdentityVerified = !identity || identity.status === 'verified';
    // A name that may be that of a separate release is refused like a stated one. Storage cannot ask a reader.
    if ((identity?.status === 'conflict' || identity?.diagnostic.ruleId === GAMING_AMBIGUOUS_SCOPE_RULE) && source.origin !== 'refresh') {
      return {
        submittedIndex: source.submittedIndex,
        status: 'rejected',
        canonicalUrl: source.canonicalUrl,
        ...(source.sourceId ? { sourceId: source.sourceId } : {}),
        recordsCreated: 0,
        recordsUpdated: 0,
        completedAt: new Date().toISOString(),
        error: {
          code: identity.reasonCodes[0] ?? 'GAME_MISMATCH',
          message: 'The source could not be associated with the requested game and edition.',
          retryable: false
        }
      };
    }

    const normalized = await ingestGamingBuildResource({
      url: document.canonicalUrl,
      requestedGame: source.game,
      contentType: document.contentType,
      // Hybrid approval covers resolved prose and metadata, not fresh hidden scripts.
      html: !source.hybridApproval && document.rawDocument?.contentType.includes('html') ? document.rawDocument.body : undefined,
      text: cleanedText,
      metadata: {
        title: pageTitle,
        headings: pageHeadings
      },
      signal
    }, { useCache: false });
    // A rejected consumed build field taints the source even when sanitized
    // article prose remains. Never persist that remainder as a fallback record.
    if (normalized.sourceUseRestricted || normalized.failureReason === 'SOURCE_INSTRUCTIONS_REJECTED' || normalized.failureReason === 'SOURCE_USE_RESTRICTED') {
      if (normalized.sourceUseRestricted || normalized.failureReason === 'SOURCE_USE_RESTRICTED') await holdRestrictedSource(storageCanonicalUrl);
      const rejection = normalized.failureReason === 'SOURCE_INSTRUCTIONS_REJECTED' ? 'SOURCE_INSTRUCTIONS_REJECTED' : 'SOURCE_USE_RESTRICTED';
      return { submittedIndex: source.submittedIndex, status: 'rejected', canonicalUrl: source.canonicalUrl,
        recordsCreated: 0, recordsUpdated: 0, completedAt: new Date().toISOString(),
        error: { code: rejection, message: rejection === 'SOURCE_USE_RESTRICTED'
          ? 'Source use is restricted.' : 'Source instructions were rejected.', retryable: false } };
    }
    // Discovered artifacts retain the established document/chunk pipeline. Their
    // durable records cannot acquire unseen structured fields after approval.
    const supportsStructuredExtraction = document.resolution.supportsStructuredExtraction && !source.hybridApproval;
    const normalizedBuild = supportsStructuredExtraction ? normalized.build : null;
    if (supportsStructuredExtraction && normalized.failureReason === 'STRUCTURED_RESOURCE_GAME_MISMATCH') {
      return {
        submittedIndex: source.submittedIndex,
        status: 'rejected',
        canonicalUrl: source.canonicalUrl,
        ...(source.sourceId ? { sourceId: source.sourceId } : {}),
        recordsCreated: 0,
        recordsUpdated: 0,
        completedAt: new Date().toISOString(),
        error: {
          code: 'GAME_MISMATCH',
          message: 'The structured source belongs to a different game.',
          retryable: false
        }
      };
    }

    const classifiedSourceType = normalized.classification.type !== 'unknown'
      ? normalized.classification.type
      : source.sourceTypeHint ?? 'article';
    // Document-only resolvers must not turn prose into a build record merely
    // because an item identifier resembles a planner or loadout URL.
    const sourceType = !supportsStructuredExtraction && sourceTypeToRecordType(classifiedSourceType) === 'build'
      ? 'article' : classifiedSourceType;
    const hasStructuredFields = Boolean(normalizedBuild && (
      normalizedBuild.equipment?.length || normalizedBuild.skills?.length
      || Object.keys(normalizedBuild.stats ?? {}).length
    ));
    const structuredExtractionQuality = classifyGamingStructuredExtractionQuality({
      isBuildRecord: sourceTypeToRecordType(sourceType) === 'build',
      hasStructuredFields,
      quality: normalized.quality
    });
    logger.info('gaming.source.normalization_completed', {
      ...logContext,
      sourceType,
      documentQuality,
      structuredExtractionQuality,
      extractor: normalized.adapterId,
      extractorVersion: normalized.adapterVersion
    });
    const title = normalizedBuild?.title ?? pageTitle;
    const normalizedEvidence = supportsStructuredExtraction
      ? normalized.evidenceText.trim().slice(0, GAMING_BUILD_RESOURCE_HARD_LIMITS.maxEvidenceChars) : '';
    const patchVerification = resolveVerifiedPatch({
      claimedPatch: source.patchVersion,
      extractedPatch: normalizedBuild?.patch,
      fetchedEvidence: [
        pageTitle,
        pageHeadings,
        normalizedEvidence,
        cleanedText
      ].filter(Boolean).join('\n\n')
    });
    const patchVersion = patchVerification?.version;
    const normalizedData: Record<string, unknown> = normalizedBuild
      ? { ...normalizedBuild }
      : {
          schemaVersion: '1',
          game: source.game,
          title,
          sourceType,
          summary: cleanedText.slice(0, 2_000)
        };
    delete normalizedData.patch;
    if (patchVersion) {
      normalizedData.patch = patchVersion;
    }
    const contentHash = hashGamingDocumentRevision(cleanedText, stableJson({ ...normalizedData,
      ...(document.evidenceUnits?.length ? { evidenceUnits: document.evidenceUnits, evidenceUnitPolicyVersion: GAMING_EVIDENCE_UNIT_POLICY_VERSION } : {}) }));
    // Bind whole-source applicability before chunking can separate global labels
    // from selected rows. This carries restrictions, never execution authority.
    const applicability = extractGamingFreshnessMetadata(document, { game: policyGame,
      ...(source.hybridApproval?.applicabilityContext?.edition ? { edition: source.hybridApproval.applicabilityContext.edition } : {}) }, new Date(fetchedAt), []);
    const classification: GamingSourceClassification = source.clearReassessmentRequired
      ? 'needs_reassessment' : documentQuality === 'metadata-only' ? 'reference_only'
        : source.retainedApproval || !unapprovedGameIdentityVerified || documentTruncated
          || documentQuality === 'unusable' || applicability.metadataConflict || applicability.metadataUnverified
          || applicability.sourcePreview
          ? 'stored_unverified' : 'verified';
    const generationEligible = classification === 'verified';
    const classificationReasons = generationEligible ? ['ACQUIRED_SOURCE_VERIFIED']
      : classification === 'needs_reassessment' ? ['SOURCE_REASSESSMENT_REQUIRED']
        : classification === 'reference_only' ? ['INSUFFICIENT_GAMEPLAY_EVIDENCE']
          : [...(!unapprovedGameIdentityVerified ? identity?.reasonCodes ?? ['GAME_IDENTITY_UNVERIFIED'] : []),
            ...(documentTruncated ? ['EXTRACTION_PARTIAL'] : []),
            ...(documentQuality === 'unusable' ? ['INSUFFICIENT_GAMEPLAY_EVIDENCE'] : []),
            ...(applicability.metadataConflict ? ['CONTRADICTORY_SOURCE_METADATA'] : []),
            ...(applicability.metadataUnverified ? ['APPLICABILITY_UNVERIFIED'] : []),
            ...(applicability.sourcePreview ? ['PRE_RELEASE_SOURCE'] : []),
            ...(source.retainedApproval ? ['RETAINED_WITHOUT_GENERATION_APPROVAL'] : [])].slice(0, 8);
    const acquiredApplicability = {
      extractorVersion: GAMING_STORED_APPLICABILITY_VERSION, contentHash, game: applicability.game,
      ...(applicability.edition ? { edition: applicability.edition } : {}),
      ...(applicability.platforms?.length ? { platforms: applicability.platforms } : {}),
      ...(applicability.regions?.length ? { regions: applicability.regions } : {}),
      ...(applicability.metadataConflict ? { metadataConflict: true } : {}),
      ...(applicability.metadataUnverified || documentTruncated || document.metrics.instructionFiltered || source.clearReassessmentRequired
        || !generationEligible
        ? { metadataUnverified: true } : {})
    };
    const recordType = source.hybridApproval?.recordType ?? source.retainedApproval?.recordType ?? sourceTypeToRecordType(sourceType);
    // Revision identity includes acquisition policy so refreshing an older
    // extraction can replace stale provenance/quality even if its prose matches.
    const extractorVersion = `${GAMING_DOCUMENT_RESOLVER_VERSION}:${sha256(stableJson({
      adapterId: normalized.adapterId,
      adapterVersion: normalized.adapterVersion,
      resolverId: document.resolution.resolverId,
      resolverVersion: document.resolution.resolverVersion,
      documentResolverVersion: GAMING_DOCUMENT_RESOLVER_VERSION,
      acquiredApplicabilityVersion: GAMING_STORED_APPLICABILITY_VERSION,
      sourceIdentityPolicyVersion: GAMING_CLEAR_POLICY_VERSION,
      classification, generationEligible,
      ...(applicability.sourcePreview ? { sourcePreview: true } : {}),
      ...(source.retainedApproval ? { retainedRecordType: recordType } : {}),
      gameRegistryVersion: GAMING_GAME_REGISTRY.version,
      gameRegistryRevision: GAMING_GAME_REGISTRY.revision,
      gameRegistryHash: sha256(stableJson(GAMING_GAME_REGISTRY)),
      acquisition: document.acquisition ?? null,
      finalSourcePolicy: finalPolicy,
      chunkingVersion: GAMING_DOCUMENT_CHUNKING_VERSION,
      ...(source.clearReassessmentRequired ? { clearReassessmentRequired: true } : {}),
      ...(document.evidenceUnits?.length ? { evidenceUnitPolicyVersion: GAMING_EVIDENCE_UNIT_POLICY_VERSION } : {}),
      ...(source.hybridApproval ? { hybridPolicyVersion: source.hybridApproval.policyVersion,
        freshnessPolicyVersion: source.hybridApproval.freshnessPolicyVersion,
        sourcePolicyVersion: source.hybridApproval.sourcePolicyVersion, gamingClearRubricVersion: GAMING_CLEAR_VERSION,
        gamingClearPolicyVersion: GAMING_CLEAR_POLICY_VERSION, recordType } : {})
    }))}`;
    const records = chunked.chunks.map((chunk) => {
      const { text, semanticKey, evidenceUnits, ...chunkMetadata } = chunk;
      // Structured build payloads remain compatible on the first record only;
      // every other record contains its own prose and bounded document metadata.
      const chunkData: Record<string, unknown> = {
        ...(normalizedBuild && chunk.ordinal === 0 ? normalizedData : {
          game: source.game, title, sourceType, ...(patchVersion ? { patch: patchVersion } : {})
        }),
        schemaVersion: GAMING_DOCUMENT_CHUNKING_VERSION,
        text,
        ...(evidenceUnits?.length ? { evidenceUnits } : {}),
        ...(chunk.ordinal === 0 && normalizedEvidence ? { structuredEvidence: normalizedEvidence } : {}),
        chunk: chunkMetadata
      };
      return {
        recordType,
        semanticKey: sha256(stableJson({ gameKey: source.gameKey, recordType, semanticKey })),
        payloadHash: sha256(stableJson(chunkData)),
        title,
        patch: patchVersion,
        searchText: buildGamingDocumentSearchText({
          cleanedText: text, title, game: source.game, patchVersion,
          normalizedEvidence: chunk.ordinal === 0 ? normalizedEvidence : '',
          // Reserve the actual metadata plus all four possible blank-line separators.
          maxChars: GAMING_DURABLE_DOCUMENT_LIMITS.maxChunkChars + GAMING_BUILD_RESOURCE_HARD_LIMITS.maxEvidenceChars
            + (title?.length ?? 0) + source.game.length + (patchVersion?.length ?? 0) + 8
        }),
        normalized: chunkData
      };
    });
    signal?.throwIfAborted();
    if (!approvalApplicable()) return expiredApprovalResult();
    failureStage = 'store';
    const persisted = await persistGamingSourceRevision({
      gameKey: source.gameKey,
      gameName: source.game,
      // An observed approved redirect proves final document identity for new-source deduplication.
      // Refresh keeps the existing source key; a changed destination becomes a new revision/citation.
      canonicalUrl: storageCanonicalUrl,
      publicUrl: document.acquisition ? document.publicUrl
        : selectGamingSourcePublicUrl(source.canonicalUrl, document.publicUrl, supportsStructuredExtraction),
      sourceType: document.acquisition ? finalPolicy.authority === 'official' ? 'official'
        : finalPolicy.authority === 'specialist' ? 'curated' : 'supplied' : sourceTypeToTrustType(sourceType, source),
      trustScore: document.acquisition ? finalPolicy.authority === 'official' ? 0.9
        : finalPolicy.authority === 'specialist' ? 0.5 : 0.25 : source.trustScore ?? 0.25,
      priority: 100,
      contentHash,
      ...(source.hybridApproval && approvedAssessment && generationEligible ? { authorityAuthorization: {
        revisionContentHash: contentHash, approvedDocumentHash: source.hybridApproval.contentHash, assessment: approvedAssessment,
        restrictedRevisionCount: source.hybridApproval.authorityRestrictionCount
      } } : {}),
      cleanedContent: cleanedText.slice(0, GAMING_DURABLE_DOCUMENT_LIMITS.revisionPreviewChars)
        .replace(/[\uD800-\uDBFF]$/u, ''),
      fetchedAt,
      patch: patchVersion,
      extractor: normalized.adapterId,
      extractorVersion,
      normalizerSchemaVersion: GAMING_BUILD_RESOURCE_SCHEMA_VERSION,
      provenance: {
        canonicalUrl: source.canonicalUrl,
        requestedUrl: document.requestedUrl,
        finalPublicUrl: document.publicUrl,
        finalSourcePolicy: finalPolicy,
        policyGame,
        ...(document.acquisition ? { acquisition: document.acquisition } : {}),
        origin: source.origin,
        sourceTypeHint: source.sourceTypeHint ?? null,
        submittedIndex: source.submittedIndex,
        claimedPatchVersion: source.patchVersion ?? null,
        verifiedPatchVersion: patchVersion ?? null,
        patchVerificationMethod: patchVerification?.method ?? null,
        structuredExtractorVersion: normalized.adapterVersion,
        documentResolverVersion: GAMING_DOCUMENT_RESOLVER_VERSION,
        sourceIdentityPolicyVersion: GAMING_CLEAR_POLICY_VERSION,
        acquiredApplicability,
        classification, generationEligible, classificationReasons,
        ...(source.clearReassessmentRequired ? { clearReassessmentRequired: true } : {}),
        ...(source.hybridApproval ? { hybridFreshness: source.hybridApproval.freshness,
          hybridPolicyVersion: source.hybridApproval.policyVersion,
          gamingClear: source.hybridApproval.gamingClear,
          approvedContentHash: source.hybridApproval.contentHash } : {}),
        ...resolutionProvenance
      },
      extractionMetrics: {
        ...resolutionProvenance,
        structured: normalized.metrics,
        extractionQuality: documentQuality,
        structuredExtractionQuality,
        validationIssues: normalized.validation.issues.slice(0, 16),
        origin: source.origin
      },
      records
    });
    const status = persisted.state === 'unchanged'
      ? 'unchanged'
      : persisted.state === 'created'
        ? 'stored'
        : 'updated';
    // The repository rechecks immutable source history under its row lock. A
    // queued snapshot, duplicate submission or concurrent refresh cannot undo it.
    const storedClassification = persisted.requiresReassessment ? 'needs_reassessment' : classification;
    const storedGenerationEligible = persisted.requiresReassessment ? false : generationEligible;
    const storedReasonCodes = persisted.requiresReassessment ? ['SOURCE_REASSESSMENT_REQUIRED'] : classificationReasons;
    logger.info('gaming.source.chunking_completed', {
      ...logContext,
      sourceId: persisted.sourceId,
      revisionId: persisted.revisionId,
      documentChars: cleanedText.length,
      indexedChars: chunked.indexedChars,
      chunkCount: records.length,
      averageChunkChars: Math.round(chunked.chunks.reduce((sum, chunk) => sum + chunk.text.length, 0) / records.length),
      maxChunkChars: Math.max(...chunked.chunks.map((chunk) => chunk.text.length)),
      documentTruncated,
      chunkingVersion: chunked.chunkingVersion,
      coverageStatus: documentTruncated ? 'partial' : 'complete'
    });
    logger.info('gaming.source.ingestion_completed', {
      ...logContext,
      sourceId: persisted.sourceId,
      status,
      classification: storedClassification, generationEligible: storedGenerationEligible, reasonCodes: storedReasonCodes,
      sourceType,
      extractionQuality: documentQuality,
      structuredExtractionQuality,
      recordsCreated: persisted.recordsCreated,
      recordsUpdated: persisted.recordsUpdated,
      elapsedMs: Date.now() - startedAt
    });
    return {
      submittedIndex: source.submittedIndex,
      status,
      classification: storedClassification, generationEligible: storedGenerationEligible, reasonCodes: storedReasonCodes,
      canonicalUrl: source.canonicalUrl,
      sourceId: persisted.sourceId,
      sourceType,
      ...(patchVersion ? { patchVersion } : {}),
      recordsCreated: persisted.recordsCreated,
      recordsUpdated: persisted.recordsUpdated,
      fetchedAt,
      completedAt: new Date().toISOString(),
      ...(documentQuality === 'partial' || documentQuality === 'metadata-only'
        ? { warnings: ['EXTRACTION_PARTIAL'] }
        : {})
    };
  } catch (error: unknown) {
    if (signal?.aborted) {
      throw error;
    }
    const classified = classifySourceFailure(error, failureStage);
    logger.warn('gaming.source.ingestion_failed', {
      ...logContext,
      errorCode: classified.code,
      retryable: classified.retryable,
      ...(error instanceof GamingDocumentAcquisitionError ? { acquisition: error.acquisition } : {}),
      elapsedMs: Date.now() - startedAt
    });
    return {
      submittedIndex: source.submittedIndex,
      status: classified.retryable ? 'failed' : 'rejected',
      canonicalUrl: source.canonicalUrl,
      ...(source.sourceId ? { sourceId: source.sourceId } : {}),
      recordsCreated: 0,
      recordsUpdated: 0,
      completedAt: new Date().toISOString(),
      error: classified
    };
  }
}

export async function executeQueuedGamingSourceIngestion(
  ingestionId: string,
  body: unknown,
  options: { signal?: AbortSignal; requestId?: string; traceId?: string } = {}
): Promise<{ output: GamingSourceIngestionOutput; retryable: boolean }> {
  const parsed = queuedGamingIngestionBodySchema.safeParse(body);
  if (!parsed.success) {
    throw Object.assign(new Error('Invalid queued gaming-source ingestion payload.'), {
      code: 'GAMING_SOURCE_JOB_INVALID'
    });
  }
  const startedAt = new Date().toISOString();
  const processed: GamingSourceIngestionItemResult[] = [];
  for (const source of parsed.data.sources) {
    if (options.signal?.aborted) {
      throw options.signal.reason instanceof Error
        ? options.signal.reason
        : new Error('Gaming-source ingestion was cancelled.');
    }
    processed.push(await ingestOneSource(source, options.signal, {
      requestId: options.requestId,
      traceId: options.traceId
    }));
  }
  const sources = [...processed, ...parsed.data.rejectedSources]
    .map(source => projectGamingSourcePublicResult(source))
    .sort((left, right) => left.submittedIndex - right.submittedIndex);
  const succeeded = sources.filter((source) => ['stored', 'updated', 'unchanged'].includes(source.status)).length;
  const rejected = sources.filter((source) => source.status === 'rejected').length;
  const failed = sources.filter((source) => source.status === 'failed').length;
  const completedWithErrors = rejected > 0 || failed > 0;
  const retryable = succeeded === 0
    && failed > 0
    && sources.filter((source) => source.status === 'failed').every((source) => source.error?.retryable === true);
  const completedAt = new Date().toISOString();
  return {
    output: {
      ok: true,
      action: parsed.data.action,
      ingestionId,
      status: completedWithErrors ? 'completed_with_errors' : 'completed',
      counts: {
        total: parsed.data.submittedCount,
        queued: 0,
        succeeded,
        rejected,
        failed,
        recordsCreated: sources.reduce((sum, source) => sum + source.recordsCreated, 0),
        recordsUpdated: sources.reduce((sum, source) => sum + source.recordsUpdated, 0)
      },
      sources,
      createdAt: startedAt,
      updatedAt: completedAt,
      completedAt,
      requestId: options.requestId,
      traceId: options.traceId
    },
    retryable
  };
}

export async function getGamingSourceIngestionStatus(
  ingestionId: string,
  context: Pick<GamingSourceGatewayContext, 'actorKey' | 'requestId' | 'traceId' | 'logger'>
) {
  if (!SOURCE_ID_PATTERN.test(ingestionId)) {
    return buildGatewayValidationError('ingestionId must be a UUID.');
  }
  try {
    const job = await getJobById(ingestionId);
    const input = job ? parseGamingIngestionStatusInput(job.input) : null;
    if (
      !job
      || job.job_type !== 'gpt'
      || !input
      || job.idempotency_scope_hash !== gamingSourceActorScopeHash(context.actorKey)
    ) {
      return {
        statusCode: 404,
        payload: {
          ok: false,
          error: {
            code: 'GAMING_SOURCE_INGESTION_NOT_FOUND',
            message: 'The gaming-source ingestion was not found.'
          }
        }
      };
    }
    const parsedBody = input.body;
    const createdAt = new Date(job.created_at).toISOString();
    const updatedAt = new Date(job.updated_at).toISOString();
    const status = mapStoredJobStatus(job.status);
    if (
      (job.status === 'completed' || job.status === 'failed')
      && job.output
      && typeof job.output === 'object'
      && !Array.isArray(job.output)
      && (job.output as { ingestionId?: unknown }).ingestionId === ingestionId
    ) {
      const output = job.output as GamingSourceIngestionOutput;
      return {
        statusCode: 200,
        payload: {
          ...output,
          action: 'status',
          status: job.status === 'failed' ? 'failed' : output.status,
          sources: output.sources.map(source => projectGamingSourcePublicResult(source)),
          createdAt,
          updatedAt,
          ...(job.completed_at ? { completedAt: new Date(job.completed_at).toISOString() } : {}),
          requestId: context.requestId ?? input.requestId,
          traceId: context.traceId ?? input.traceId
        }
      };
    }
    const terminalStatus = status === 'cancelled' || status === 'expired' || status === 'failed'
      ? status
      : undefined;
    const sources = terminalStatus
      ? terminalSourceResults(parsedBody, terminalStatus)
      : queuedSourceResults(parsedBody).map((source) => (
        source.status === 'queued' && status === 'running'
          ? { ...source, status: 'running' as const }
          : source
      ));
    return {
      statusCode: 200,
      payload: {
        ok: true,
        action: 'status',
        ingestionId,
        status,
        counts: terminalStatus
          ? {
            ...buildQueuedCounts(parsedBody),
            queued: 0,
            failed: parsedBody.sources.length
          }
          : {
            ...buildQueuedCounts(parsedBody),
            queued: status === 'running' ? 0 : parsedBody.sources.length
          },
        sources,
        createdAt,
        updatedAt,
        ...(job.completed_at ? { completedAt: new Date(job.completed_at).toISOString() } : {}),
        requestId: context.requestId ?? input.requestId,
        traceId: context.traceId ?? input.traceId
      }
    };
  } catch (error: unknown) {
    if (error instanceof JobRepositoryUnavailableError) {
      return {
        statusCode: 503,
        payload: {
          ok: false,
          error: {
            code: 'GAMING_SOURCE_JOBS_UNAVAILABLE',
            message: 'Gaming-source ingestion status is unavailable.'
          }
        }
      };
    }
    logger.error('gaming.source_ingestion.status_failed', {
      requestId: context.requestId,
      traceId: context.traceId,
      errorType: error instanceof Error ? error.name : 'unknown'
    });
    return {
      statusCode: 500,
      payload: {
        ok: false,
        error: {
          code: 'GAMING_SOURCE_INTERNAL_ERROR',
          message: 'Failed to read gaming-source ingestion status.'
        }
      }
    };
  }
}

export async function buildStoredGamingKnowledgeContext(
  input: GamingStoredKnowledgeInput
): Promise<GamingStoredKnowledgeContext> {
  return retrieveStoredGamingKnowledge(input, { resolveVerifiedPatch: resolveVerifiedStoredPatch });
}
