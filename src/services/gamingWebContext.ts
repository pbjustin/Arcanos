import { splitGamingDocumentIntoChunks as splitIntoChunks } from "@services/gamingDocumentChunks.js";
import { gamingSourceAcquisitionIdentity as gamingSourceDedupeKey } from "@shared/gaming/gamingSourceAcquisitionCore.js";
import { createHash } from "node:crypto";
import * as gamingSourceRepository from '@core/db/repositories/gamingSourceRepository.js';
import type { GamingSourceAuthoritySnapshot } from '@core/db/repositories/gamingSourceRepository.js';
import { normalizeGamingGameIdentity, resolveGamingGuideIdentity } from '@shared/gaming/gamingGameIdentity.js';
import { gamingSourceAuthorityGameKeys, sameGamingSourceAuthoritySnapshot } from '@shared/gaming/gamingSourceAuthority.js';
import { GAMEPLAY_CONTENT_PATTERN, GAMING_MARKDOWN_ROLE_HEADING_PATTERN, filterGamingDocumentInstructions, isGamingCatalogMetadataOnly } from "@services/gamingDocumentExtraction.js";
import { normalizeGamingDocumentTextBlocks } from '@shared/gaming/gamingDocumentTextNormalization.js';
import { gamingExcerptJudgeSpan, gamingSourceScopeLines } from '@shared/gaming/gamingJudgeEvidence.js';
import type { GamingPlayerContext } from '@shared/gaming/gamingPlayerContext.js';
import { GAMING_LONG_RECORD_SNIPPET, type GamingStoredKnowledgeContext } from '@shared/gaming/gamingStoredEvidenceCore.js';
import type { GamingEvidenceUnit } from '@shared/gaming/gamingEvidenceUnits.js';
import { GAMING_EVIDENCE_UNIT_POLICY_VERSION } from '@shared/gaming/gamingEvidenceUnits.js';
import { GAMING_BUILTIN_SOURCE_CATALOG, GAMING_BUILD_RANKING_TERMS, GAMING_LOW_QUALITY_DOMAINS,
  GAMING_REQUEST_TOPIC_PHRASES, GAMING_TRUSTED_DOMAIN_SCORES,
  type GamingCatalogSourceType } from '@shared/gaming/gamingSourceCatalogData.js';
import { assessGamingStructuralUsability, readGamingEvidenceUnits, selectGamingEditionScopedEvidence } from '@shared/gaming/gamingStructuralEvidence.js';
import { assessGamingClearSource, gamingClearIntactProseText } from '@shared/gaming/gamingClearSource.js';
import { gamingClearHash, type GamingClearAssessment } from '@shared/gaming/gamingClearPolicy.js';
import { assessGamingSourcePolicy, extractGamingFreshnessMetadata } from '@shared/gaming/gamingFreshnessCore.js';
import { buildGamingRetrievalTerms, GAMING_RETRIEVAL_POLICY_VERSION, gamingTermCoverage, safeGamingEvidenceMetadata, scopeGamingEvidenceParagraphs } from '@shared/gaming/gamingRetrievalPolicy.js';
import { describeGamingDocumentSource, resolveGamingDocument, isResolvedGamingDocumentIdentityVerified,
  GAMING_DOCUMENT_ACQUISITION_POLICY_VERSION, GamingDocumentAcquisitionError, type ResolvedGamingDocument } from "@services/gamingDocumentResolution.js";
import { load } from "cheerio";
import { resolveErrorMessage } from "@core/lib/errors/index.js";
import { redactString } from "@shared/redaction.js";
import { logger } from "@platform/logging/structuredLogging.js";
import { getEnv } from "@platform/runtime/env.js";
import {
  isCitableGamingEvidenceSource,
  LIMITED_GAMING_ARTICLE_TEXT_SNIPPET
} from "@shared/gaming/gamingGrounding.js";
import {
  type FetchAndCleanExtractionMetrics,
  type FetchAndCleanRawDocument
} from "@shared/webFetcher.js";
import {
  getGamingDiscoveryBudgetMs,
  getGamingDiscoveryEnabled,
  getGamingDiscoveryMinEvidenceQuality,
  getGamingRagChunkChars,
  getGamingRagEnabled,
  getGamingRagMaxChunks,
  getGamingRagMaxSources,
  getGamingRagTtlMs,
  getGamingWebContextFetchTimeoutMs,
  getGamingWebContextMaxChars,
  getGamingWebContextMaxUrls
} from "@services/gamingConfig.js";
import {
  clearGamingDiscoveryCache,
  discoverGamingSources,
  sanitizeGamingDiscoveryCandidateUrl,
  type GamingDiscoveredCandidate
} from "@services/gamingSourceDiscovery.js";
import {
  canonicalizeGamingGameName,
  detectGamingGame,
  type GamingGameDetection,
  type GamingGameDetectionSource
} from "@services/gamingGameDetection.js";
import {
  extractExplicitGamingVersions,
  textContainsExactGamingVersion
} from "@services/gamingVersion.js";
import type { GamingArchiveResolutionTelemetry } from "@services/gamingArchiveResources.js";
import {
  GAMING_BUILD_RESOURCE_HARD_LIMITS,
  classifyGamingResource,
  clearGamingBuildResourceCache,
  ingestGamingBuildResource,
  prepareGamingResourceUrl,
  type GamingBuildResourceResult,
  type GamingResourceType
} from "@services/gamingBuildResources.js";
import type {
  GamingDiscoveryFailureReason,
  GamingDiscoveryReason,
  GamingFallbackReason,
  GamingMode,
  GamingSuccessEnvelope,
  ValidatedGamingRequest
} from "@services/gamingModes.js";

export type GamingWebSource = GamingSuccessEnvelope["data"]["sources"][number];

export type GamingWebContext = {
  context: string;
  sources: GamingWebSource[];
};

export type GamingRagContext = GamingWebContext & {
  /** Internal exact passages surviving formatting; never a public source-field expansion. */
  clearKnowledge?: GamingStoredKnowledgeContext;
  retrievalEnabled: boolean;
  retrievalReason: string;
  retrievalQuery: string;
  retrievedSourceCount: number;
  fetchedSuppliedSourceCount: number;
  selectedChunkCount: number;
  publicSourceCount: number;
  omittedSourceCount: number;
  sourceDomains: string[];
  cacheHit: boolean;
  retrievalElapsedMs: number;
  rankingElapsedMs: number;
  detectedGame?: string;
  gameDetectionConfidence: number;
  gameDetectionSource: GamingGameDetectionSource;
  currentEvidenceAvailable: boolean;
  fallbackReason?: GamingFallbackReason;
  discoveryEnabled: boolean;
  discoveryTriggered: boolean;
  discoveryReason: GamingDiscoveryReason;
  searchProvider?: string;
  searchQueryHash?: string;
  searchResultCount: number;
  candidateCount: number;
  rejectedCandidateCount: number;
  fetchedCandidateCount: number;
  acceptedSourceCount: number;
  suppliedCandidateCount: number;
  acceptedSuppliedSourceCount: number;
  /** The addresses the accepted supplied guides were acquired under. They can differ from the ones the player typed. */
  acceptedSuppliedSourceUrls: string[];
  rejectedSuppliedCandidateCount: number;
  discoveryCacheHit: boolean;
  discoveryElapsedMs: number;
  candidateRankingElapsedMs: number;
  discoveryFailureReason?: GamingDiscoveryFailureReason;
  clear: {
    contextGrounded: boolean;
    limitedEvidence: boolean;
    explicitUncertainty: boolean;
    attributableSources: boolean;
    robustFallback: boolean;
    passed: boolean;
  };
};

export type GamingGuideUrlInput = Pick<ValidatedGamingRequest, "guideUrl" | "guideUrls">;
export type GamingRagInput = Pick<
  ValidatedGamingRequest,
  "mode" | "prompt" | "game" | "guideUrl" | "guideUrls" | "requestedVersion"
> & GamingPlayerContext & {
  /** Server-only: a reading of the evidence will decide whether a supplied guide answers the question. */
  evidenceReading?: boolean;
};

export type GamingWebContextLogContext = {
  module: "ARCANOS:GAMING";
  route: "gaming";
  mode: GamingMode;
  sourceEndpoint: string;
  requestId?: string;
  traceId?: string;
};

type GamingSourceType = GamingCatalogSourceType;

type GamingSourceCandidate = {
  partialExtraction?: boolean;
  url: string;
  fetchUrl: string;
  title: string;
  sourceType: GamingSourceType;
  trustScore: number;
  topics: string[];
  modes: GamingMode[];
  games?: string[];
  stable: boolean;
  supplied: boolean;
  discovered?: boolean;
  untrustedCandidate?: boolean;
  requiresFreshness?: boolean;
  requestedVersions?: string[];
  searchScore?: number;
  searchProvider?: string;
  providerRank?: number;
  publishedAt?: string;
  updatedAt?: string;
  gameCorroborated?: boolean;
  versionCorroborated?: boolean;
  freshnessCorroborated?: boolean;
};

type GamingFetchedDocument = {
  candidate: GamingSourceCandidate;
  text: string;
  fetchedAt: string;
  cacheHit: boolean;
  extraction: FetchAndCleanExtractionMetrics;
  evidenceUnits?: GamingEvidenceUnit[];
  resolvedDocument?: ResolvedGamingDocument;
  sourceAssessment?: GamingClearAssessment;
  archiveResolution?: GamingArchiveResolutionTelemetry;
  structured?: {
    result: GamingBuildResourceResult;
    evidenceUsed: boolean;
  };
};

type GamingRankedChunk = {
  candidate: GamingSourceCandidate;
  /** Scoped acquisition, used only to recover the final excerpt's boundaries. */
  scopedProse?: string;
  text: string;
  score: number;
  hash: string;
  snippetQualityScore: number;
  navigationPenalty: number;
  evidenceUnits?: GamingEvidenceUnit[];
  sourceAssessment?: GamingClearAssessment;
};

const MAX_DOCUMENT_CACHE_ENTRIES = 100;
const REQUEST_TOPIC_PHRASE_MATCHERS = GAMING_REQUEST_TOPIC_PHRASES.map(({ pattern, flags, phrase }) =>
  ({ pattern: new RegExp(pattern, flags), phrase }));
const BUILD_CANDIDATE_TOPIC_PATTERN = new RegExp(`\\b(?:${GAMING_BUILD_RANKING_TERMS
  .map(term => term.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')).join('|')})\\b`, 'i');
const MAX_PUBLIC_GAMING_SOURCES = 8;
const MAX_PUBLIC_SNIPPET_CHARS = 600;
const LIMITED_ARTICLE_TEXT_SNIPPET = LIMITED_GAMING_ARTICLE_TEXT_SNIPPET;
const LIMITED_ARTICLE_CONTEXT_NOTE = "[No readable article evidence was extracted from this source.]";
export function isCitableGamingWebSource(source: GamingWebSource): boolean {
  return isCitableGamingEvidenceSource(source);
}

type GamingCachedSourceAuthority = { gameScope: string; canonicalUrl: string; snapshot: GamingSourceAuthoritySnapshot };

const documentCache = new Map<string, {
  authority: GamingCachedSourceAuthority;
  verifiedPublicUrl?: string;
  partialExtraction?: boolean;
  text: string;
  corroborationText?: string;
  fetchedAt: string;
  fetchedPageDate?: string;
  expiresAt: number;
  extraction: FetchAndCleanExtractionMetrics;
  archiveResolution?: GamingArchiveResolutionTelemetry;
  structured?: GamingFetchedDocument["structured"];
  evidenceUnits?: GamingEvidenceUnit[];
  resolvedDocument?: ResolvedGamingDocument;
}>();

const FRONTEND_EVIDENCE_CONTROL_CHARACTERS = /[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2060\u2066-\u2069\ufeff]/g;
const FRONTEND_CANDIDATE_URL_CONTROL_CHARACTERS = /[\u0000-\u001f\u007f-\u009f]/u;

function normalizeUntrustedEvidenceText(value: string): string {
  return value
    .normalize("NFKC")
    .replace(FRONTEND_EVIDENCE_CONTROL_CHARACTERS, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function normalizeFetchedPageDate(value: unknown): string | undefined {
  if (typeof value !== "string") {
    return undefined;
  }
  const bounded = value.trim().slice(0, 64);
  if (!bounded || !/\d{4}/.test(bounded)) {
    return undefined;
  }
  const timestamp = Date.parse(bounded);
  const earliestTimestamp = Date.UTC(2000, 0, 1);
  if (!Number.isFinite(timestamp) || timestamp < earliestTimestamp || timestamp > Date.now() + 24 * 60 * 60_000) {
    return undefined;
  }
  return new Date(timestamp).toISOString();
}

function isRecentGamingEvidenceDate(value: string): boolean {
  const timestamp = Date.parse(value);
  const sourceAgeMs = Date.now() - timestamp;
  return Number.isFinite(timestamp)
    && sourceAgeMs >= 0
    && sourceAgeMs <= 540 * 24 * 60 * 60_000;
}

function extractFetchedPageDate(document: FetchAndCleanRawDocument | undefined, fetchUrl: string): string | undefined {
  if (!document?.contentType.toLowerCase().includes("html") || !document.body) {
    return undefined;
  }
  try {
    const $ = load(document.body);
    const modifiedCandidates: string[] = [];
    const publishedCandidates: string[] = [];
    const fallbackCandidates: string[] = [];
    const jsonLdArticles: Array<{ matchesFetchedUrl: boolean; modified?: string; published?: string }> = [];
    const normalizeDocumentIdentity = (value: string): string | undefined => {
      try {
        const parsed = new URL(value, fetchUrl);
        return `${parsed.origin}${parsed.pathname.replace(/\/$/u, "") || "/"}`.toLowerCase();
      } catch {
        return undefined;
      }
    };
    const fetchedDocumentIdentity = normalizeDocumentIdentity(fetchUrl);
    const modifiedMetadataKeys = new Set([
      "article:modified_time", "datemodified", "last-modified", "lastmodified", "modified"
    ]);
    const publishedMetadataKeys = new Set([
      "article:published_time", "date", "datepublished", "published"
    ]);
    $("head meta").slice(0, 64).each((_index, element) => {
      const key = ($(element).attr("property") ?? $(element).attr("name") ?? $(element).attr("itemprop") ?? "")
        .trim()
        .toLowerCase();
      const content = $(element).attr("content");
      if (content && modifiedMetadataKeys.has(key)) {
        modifiedCandidates.push(content);
      } else if (content && publishedMetadataKeys.has(key)) {
        publishedCandidates.push(content);
      }
    });
    $("script[type='application/ld+json']").slice(0, 8).each((_index, element) => {
      const script = $(element).text().slice(0, 32_000);
      try {
        const parsed = JSON.parse(script) as unknown;
        const roots = Array.isArray(parsed) ? parsed : [parsed];
        const nodes = roots.flatMap((root) => {
          if (!root || typeof root !== "object" || Array.isArray(root)) {
            return [];
          }
          const graph = (root as Record<string, unknown>)["@graph"];
          return [root, ...(Array.isArray(graph) ? graph : [])];
        }).slice(0, 32);
        for (const node of nodes) {
          if (!node || typeof node !== "object" || Array.isArray(node)) {
            continue;
          }
          const record = node as Record<string, unknown>;
          const rawTypes = Array.isArray(record["@type"]) ? record["@type"] : [record["@type"]];
          const articleTyped = rawTypes.some((type) =>
            typeof type === "string" && /^(?:article|blogposting|newsarticle|techarticle)$/iu.test(type.trim())
          );
          if (!articleTyped) {
            continue;
          }
          const mainEntity = record.mainEntityOfPage;
          const identityValues = [
            record.url,
            record["@id"],
            typeof mainEntity === "string"
              ? mainEntity
              : mainEntity && typeof mainEntity === "object" && !Array.isArray(mainEntity)
                ? (mainEntity as Record<string, unknown>)["@id"]
                : undefined
          ].filter((value): value is string => typeof value === "string");
          const matchesFetchedUrl = Boolean(
            fetchedDocumentIdentity
            && identityValues.some((value) => normalizeDocumentIdentity(value) === fetchedDocumentIdentity)
          );
          jsonLdArticles.push({
            matchesFetchedUrl,
            ...(typeof record.dateModified === "string" ? { modified: record.dateModified } : {}),
            ...(typeof record.datePublished === "string" ? { published: record.datePublished } : {})
          });
        }
      } catch {
        // Invalid or oversized JSON-LD is not a trustworthy freshness signal.
      }
    });
    const matchingJsonLdArticles = jsonLdArticles.filter((article) => article.matchesFetchedUrl);
    const eligibleJsonLdArticles = matchingJsonLdArticles.length > 0
      ? matchingJsonLdArticles
      : jsonLdArticles.length === 1
        ? jsonLdArticles
        : [];
    for (const article of eligibleJsonLdArticles) {
      if (article.modified) {
        modifiedCandidates.push(article.modified);
      }
      if (article.published) {
        publishedCandidates.push(article.published);
      }
    }
    $("article > header time[datetime], main > header time[datetime]")
      .slice(0, 16)
      .each((_index, element) => {
      const datetime = $(element).attr("datetime");
      if (datetime) {
        fallbackCandidates.push(datetime);
      }
    });
    for (const candidates of [modifiedCandidates, publishedCandidates, fallbackCandidates]) {
      const date = candidates
        .map(normalizeFetchedPageDate)
        .filter((value): value is string => Boolean(value))
        .sort((left, right) => Date.parse(right) - Date.parse(left))[0];
      if (date) {
        return date;
      }
    }
    return undefined;
  } catch {
    return undefined;
  }
}

export function collectGamingGuideUrls(params: GamingGuideUrlInput): string[] {
  return [
    ...(params.guideUrl ? [params.guideUrl] : []),
    ...params.guideUrls
  ];
}

function isFetchableGuideUrl(url: string): boolean {
  const trimmedUrl = url.trim();
  if (trimmedUrl.length === 0) {
    return false;
  }

  try {
    const parsedUrl = new URL(trimmedUrl);
    return parsedUrl.protocol === "http:" || parsedUrl.protocol === "https:";
  } catch {
    return false;
  }
}

function readErrorString(error: unknown, key: string): string | undefined {
  if (!error || typeof error !== "object") {
    return undefined;
  }

  const value = (error as Record<string, unknown>)[key];
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : undefined;
}

function createGamingRetrievalTimeoutError(timeoutMs: number): Error {
  const error = new Error(`Gaming guide source fetch timed out after ${timeoutMs}ms.`);
  Object.assign(error, {
    code: "INTAKE_RETRIEVAL_TIMEOUT",
    timeoutMs,
    timeoutPhase: "retrieval"
  });
  return error;
}

function runWithLocalTimeout<T>(
  operation: (signal: AbortSignal) => Promise<T>,
  timeoutMs: number,
  parentSignal?: AbortSignal
): Promise<T> {
  const controller = new AbortController();
  const abortFromParent = (): void => controller.abort(parentSignal?.reason);
  if (parentSignal?.aborted) {
    abortFromParent();
  } else {
    parentSignal?.addEventListener("abort", abortFromParent, { once: true });
  }
  let timeoutHandle: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([
    operation(controller.signal),
    new Promise<T>((_resolve, reject) => {
      timeoutHandle = setTimeout(() => {
        controller.abort();
        reject(createGamingRetrievalTimeoutError(timeoutMs));
      }, timeoutMs);
    })
  ]).finally(() => {
    if (timeoutHandle) {
      clearTimeout(timeoutHandle);
    }
    parentSignal?.removeEventListener("abort", abortFromParent);
  });
}

function isHttpsGuideUrl(url: string): boolean {
  try {
    return new URL(url.trim()).protocol === "https:";
  } catch {
    return false;
  }
}

function isExplicitLocalTestGuideUrl(url: string): boolean {
  if (!["development", "test"].includes((process.env.NODE_ENV ?? "").toLowerCase())
    || process.env.ARCANOS_ALLOW_LOCALHOST_FETCH !== "true") {
    return false;
  }
  try {
    const parsedUrl = new URL(url.trim());
    return parsedUrl.protocol === "http:"
      && ["localhost", "127.0.0.1", "[::1]"].includes(parsedUrl.hostname.toLowerCase());
  } catch {
    return false;
  }
}

function buildSafeSourceLogTarget(url: string): { sourceUrl: string; sourceHost: string; sourcePathLength: number } {
  try {
    const parsedUrl = new URL(url);
    parsedUrl.username = "";
    parsedUrl.password = "";
    parsedUrl.search = "";
    parsedUrl.hash = "";
    return {
      sourceUrl: parsedUrl.origin,
      sourceHost: parsedUrl.host,
      sourcePathLength: parsedUrl.pathname.length
    };
  } catch {
    return {
      sourceUrl: "invalid-url",
      sourceHost: "invalid-url",
      sourcePathLength: 0
    };
  }
}

function sanitizePublicSourceUrl(url: string): string {
  return prepareGamingResourceUrl(url)?.publicUrl ?? "invalid-source";
}

const FRONTEND_PUBLIC_PAYLOAD_KEY_PATTERN = /^(?:b|build|builddata|code|data|deck|export|import|json|loadout|payload|share|skills?|talents?|tree)$/iu;
const SUPPLIED_SEARCH_QUERY_PARAM_PATTERN = /^(?:keyword|q|query|search|search_query)$/iu;
const SUPPLIED_SIGNED_SOURCE_PARAM_PATTERN = /^(?:expires?|sig|signature|token|x-amz-(?:algorithm|credential|date|expires|security-token|signedheaders|signature))$/iu;
const FRONTEND_PUBLIC_IDENTITY_PARAMS = new Set([
  "article", "game", "id", "oldid", "p", "page", "profile", "slug", "title", "topic"
]);

function sanitizeUntrustedPublicSourceUrl(url: string): string {
  try {
    const preparedUrl = prepareGamingResourceUrl(url);
    if (!preparedUrl) {
      return "invalid-source";
    }
    const parsedUrl = new URL(preparedUrl.publicUrl);
    const originalUrl = new URL(url);
    parsedUrl.username = "";
    parsedUrl.password = "";
    parsedUrl.hash = "";
    const safeSegments: string[] = [];
    const rawSegments = parsedUrl.pathname.split("/").filter(Boolean);
    const originalRawSegments = originalUrl.pathname.split("/").filter(Boolean);
    const preservesTrailingSlash = parsedUrl.pathname.length > 1 && parsedUrl.pathname.endsWith("/");
    for (const [index, rawSegment] of rawSegments.entries()) {
      if (!rawSegment) {
        continue;
      }
      let decodedSegment: string;
      try {
        decodedSegment = decodeURIComponent(rawSegment);
      } catch {
        break;
      }
      const nextRawSegment = originalRawSegments[index + 1] ?? rawSegments[index + 1];
      let nextDecodedSegment = "";
      try {
        nextDecodedSegment = nextRawSegment ? decodeURIComponent(nextRawSegment) : "";
      } catch {
        nextDecodedSegment = "";
      }
      const nextIsPayloadLike = nextDecodedSegment.length >= 48
        && /^[A-Za-z0-9+/_=-]+$/u.test(nextDecodedSegment);
      if (decodedSegment.length > 160 || (FRONTEND_PUBLIC_PAYLOAD_KEY_PATTERN.test(decodedSegment) && nextIsPayloadLike)) {
        break;
      }
      if (redactString(decodedSegment) === "[REDACTED]") {
        break;
      }
      safeSegments.push(rawSegment);
    }
    parsedUrl.pathname = `/${safeSegments.join("/")}${preservesTrailingSlash ? "/" : ""}`;
    const safeParams = new URLSearchParams();
    for (const [key, value] of parsedUrl.searchParams.entries()) {
      const normalizedKey = key.toLowerCase();
      if (
        FRONTEND_PUBLIC_PAYLOAD_KEY_PATTERN.test(normalizedKey)
        || !FRONTEND_PUBLIC_IDENTITY_PARAMS.has(normalizedKey)
        || value.length === 0
        || value.length > 120
        || /[\u0000-\u001f\u007f-\u009f]/u.test(value)
        || redactString(value) === "[REDACTED]"
      ) {
        continue;
      }
      safeParams.append(normalizedKey, value);
    }
    safeParams.sort();
    parsedUrl.search = safeParams.toString();
    return parsedUrl.toString();
  } catch {
    return "invalid-source";
  }
}

function sanitizeUntrustedEvidenceCandidateUrl(url: string): { url?: string; rejected: boolean } {
  const candidate = sanitizeGamingDiscoveryCandidateUrl(url);
  if (candidate.rejected || !candidate.url) {
    return { rejected: true };
  }

  try {
    const parsed = new URL(candidate.url);
    if (parsed.protocol !== "https:") {
      return { rejected: true };
    }
    // Frontend article candidates cannot smuggle structured build data through URL payloads.
    // Preserve this separate product restriction without dropping ordinary document selectors.
    if ([...parsed.searchParams.keys()].some(key => FRONTEND_PUBLIC_PAYLOAD_KEY_PATTERN.test(key))) return { rejected: true };
    const segments = parsed.pathname.split('/').map(segment => decodeURIComponent(segment));
    if (segments.some((segment, index) => segment.length > 160
      || (FRONTEND_PUBLIC_PAYLOAD_KEY_PATTERN.test(segment) && (segments[index + 1]?.length ?? 0) >= 24
        && /^[a-z0-9+/_=-]+$/iu.test(segments[index + 1])))) return { rejected: true };
  } catch {
    return { rejected: true };
  }

  return candidate;
}

function sanitizeSuppliedCandidateUrl(url: string, strictEvidenceValidation: boolean): { url?: string; rejected: boolean } {
  if (FRONTEND_CANDIDATE_URL_CONTROL_CHARACTERS.test(url)) {
    return { rejected: true };
  }
  if (isExplicitLocalTestGuideUrl(url)) {
    return { url: url.trim(), rejected: false };
  }
  const sanitized = sanitizeUntrustedEvidenceCandidateUrl(url);
  if (!sanitized.rejected && sanitized.url) {
    return sanitized;
  }
  if (strictEvidenceValidation || !isHttpsGuideUrl(url) || url.length > GAMING_BUILD_RESOURCE_HARD_LIMITS.maxUrlChars) {
    return { rejected: true };
  }
  try {
    const parsedUrl = new URL(url.trim());
    if (parsedUrl.username || parsedUrl.password || parsedUrl.port) {
      return { rejected: true };
    }
    const queryKeys = Array.from(parsedUrl.searchParams.keys());
    if (queryKeys.some((key) => SUPPLIED_SEARCH_QUERY_PARAM_PATTERN.test(key))) {
      return { rejected: true };
    }
    const classification = classifyGamingResource({ url: parsedUrl.toString() });
    const structuredResource = classification.extractionStrategy === "url_payload"
      || isStructuredGamingResourceType(classification.type);
    const signedSource = queryKeys.length > 0
      && queryKeys.every((key) => SUPPLIED_SIGNED_SOURCE_PARAM_PATTERN.test(key));
    if ((parsedUrl.search || parsedUrl.hash) && !structuredResource && !signedSource) {
      return { rejected: true };
    }
    const policyUrl = new URL(parsedUrl.toString());
    policyUrl.search = "";
    policyUrl.hash = "";
    const policyResult = sanitizeGamingDiscoveryCandidateUrl(policyUrl.toString());
    return policyResult.rejected ? { rejected: true } : { url: parsedUrl.toString(), rejected: false };
  } catch {
    return { rejected: true };
  }
}

function neutralizeUntrustedStructuredIngestionUrl(url: string): string {
  try {
    const parsedUrl = new URL(url);
    parsedUrl.username = "";
    parsedUrl.password = "";
    parsedUrl.pathname = "/";
    parsedUrl.search = "";
    parsedUrl.hash = "";
    return parsedUrl.toString();
  } catch {
    return "https://invalid-source.invalid/";
  }
}

function readHttpStatus(error: unknown): number | undefined {
  if (!error || typeof error !== "object") {
    return undefined;
  }
  const directStatus = (error as Record<string, unknown>).status;
  const response = (error as Record<string, unknown>).response;
  const responseStatus = response && typeof response === "object"
    ? (response as Record<string, unknown>).status
    : undefined;
  const status = typeof directStatus === "number" ? directStatus : responseStatus;
  return typeof status === "number" && Number.isInteger(status) ? status : undefined;
}

function safeGamingSourceError(error: unknown): string {
  if (error instanceof GamingDocumentAcquisitionError) {
    if (error.acquisition.subreason === 'SOURCE_INSTRUCTIONS_REJECTED') return "Source instructions were rejected.";
    if (error.acquisition.subreason === 'SOURCE_USE_RESTRICTED') return "Source use is restricted.";
    if (error.code === 'URL_BLOCKED') return "Source URL was blocked or could not be resolved.";
    if (['DEADLINE_EXCEEDED', 'CANCELLED'].includes(error.acquisition.subreason)) return "Source retrieval timed out.";
    if (['TRANSFER_LIMIT', 'DECODED_LIMIT'].includes(error.acquisition.subreason)) return "Source response exceeded the size limit.";
    if (error.acquisition.subreason === 'UNSUPPORTED_CONTENT_TYPE') return "Source content type is unsupported.";
    if (error.acquisition.subreason === 'DNS_FAILED') return "Source URL was blocked or could not be resolved.";
  }
  const message = resolveErrorMessage(error, "Source retrieval failed.").toLowerCase();
  const status = readHttpStatus(error);
  if (status === 401 || status === 403 || /\b(?:401|403)\b|unauthorized|forbidden/.test(message)) {
    return "Source access was blocked.";
  }
  if (/timed?\s*out|timeout|aborted/.test(message)) {
    return "Source retrieval timed out.";
  }
  if (/unsupported (?:content type|binary-like content)/.test(message)) {
    return "Source content type is unsupported.";
  }
  if (/maxcontentlength|maxbodylength|response size|larger than|max.*bytes/.test(message)) {
    return "Source response exceeded the size limit.";
  }
  if (/private\/internal|credentials|only http\/https|invalid url|failed to resolve|enotfound/.test(message)) {
    return "Source URL was blocked or could not be resolved.";
  }
  return "Source could not be retrieved.";
}

/** Reject a restricted or partially sanitized document before any evidence or cache projection. */
function assertGamingDocumentUseAllowed(document: ResolvedGamingDocument): void {
  if (document.sourceUseRestricted)
    throw new GamingDocumentAcquisitionError('SOURCE_EXTRACTION_FAILED', 'extraction', 'SOURCE_USE_RESTRICTED');
  if (document.metrics.instructionFiltered)
    throw new GamingDocumentAcquisitionError('SOURCE_EXTRACTION_FAILED', 'extraction', 'SOURCE_INSTRUCTIONS_REJECTED');
}

/** Keep document security/policy failures distinct from transport without logging source text. */
function gamingSourceFailureCode(error: unknown): string {
  if (error instanceof GamingDocumentAcquisitionError
    && ['SOURCE_INSTRUCTIONS_REJECTED', 'SOURCE_USE_RESTRICTED'].includes(error.acquisition.subreason))
    return error.acquisition.subreason;
  return readErrorString(error, "code") ?? "INTAKE_RETRIEVAL_FAILED";
}

function sourceUrlForGamingError(sourceUrl: string, error: unknown): string {
  const message = resolveErrorMessage(error, "").toLowerCase();
  return /private\/internal|containing credentials/.test(message) ? "invalid-source" : sourceUrl;
}

function isStructuredGamingResourceType(type: GamingResourceType): boolean {
  return type === "build_planner"
    || type === "loadout"
    || type === "skill_tree"
    || type === "character_profile"
    || type === "calculator";
}

function structuredResultLogFields(result: GamingBuildResourceResult | undefined): Record<string, unknown> {
  if (!result) {
    return {};
  }
  return {
    detectedGame: result.classification.detectedGame ?? null,
    gameConfidence: result.classification.gameConfidence,
    resourceType: result.classification.type,
    resourceConfidence: result.classification.confidence,
    adapterId: result.adapterId,
    adapterVersion: result.adapterVersion,
    structuredExtractionStrategy: result.extractionStrategy,
    payloadLength: result.metrics.payloadLength,
    payloadHash: result.metrics.payloadHash,
    decodedSize: result.metrics.decodedSize,
    normalizedFieldCount: result.metrics.normalizedFieldCount,
    equipmentCount: result.metrics.equipmentCount,
    skillCount: result.metrics.skillCount,
    statCount: result.metrics.statCount,
    extractionQuality: result.quality,
    validationResult: result.validation.accepted ? "accepted" : "rejected",
    validationIssueCount: result.validation.issues.length,
    structuredCacheHit: result.cacheHit,
    structuredExtractionElapsedMs: result.metrics.extractionElapsedMs,
    ...(result.failureReason ? { structuredFallbackReason: result.failureReason } : {})
  };
}

function structuredExtractionMetrics(
  result: GamingBuildResourceResult,
  fallback?: FetchAndCleanExtractionMetrics
): FetchAndCleanExtractionMetrics {
  const text = result.evidenceText || result.publicSnippet;
  return {
    strategy: `structured:${result.extractionStrategy}`,
    rawTextLength: fallback?.rawTextLength ?? text.length,
    cleanedTextLength: text.length,
    fetchElapsedMs: fallback?.fetchElapsedMs,
    extractionElapsedMs: result.metrics.extractionElapsedMs,
    selectedContainer: result.extractionStrategy,
    qualityScore: result.classification.confidence,
    navigationPenalty: 0,
    navigationDensity: 0,
    linkDensity: 0,
    candidateCount: 1,
    documentTitle: result.build?.title ?? fallback?.documentTitle,
    headingText: fallback?.headingText
  };
}

function hasUsefulArticleFallback(text: string): boolean {
  const normalized = text.replace(/\s+/g, " ").trim();
  const words = normalized.match(/[\p{L}\p{N}]+/gu)?.length ?? 0;
  return normalized.length >= 80 && words >= 14 && /[.!?]/u.test(normalized);
}

function shouldUseStructuredEvidence(result: GamingBuildResourceResult, articleText: string): boolean {
  const structuredResource = isStructuredGamingResourceType(result.classification.type);
  if (
    result.build
    && result.validation.accepted
    && result.quality !== "metadata-only"
    && (structuredResource || !hasUsefulArticleFallback(articleText))
  ) {
    return true;
  }
  return structuredResource && !hasUsefulArticleFallback(articleText);
}

export async function buildGamingWebContext(
  urls: string[],
  logContext?: GamingWebContextLogContext
): Promise<GamingWebContext> {
  if (urls.length === 0) {
    return { context: "", sources: [] };
  }

  const maxContextChars = getGamingWebContextMaxChars();
  const maxUrls = getGamingWebContextMaxUrls();
  const fetchTimeoutMs = getGamingWebContextFetchTimeoutMs();
  const uniqueUrls = Array.from(new Set(urls.map((url) => url.trim()).filter(isFetchableGuideUrl))).slice(0, maxUrls);
  const retrievalStartedAt = Date.now();
  if (logContext) {
    logger.info("gaming.retrieval.start", {
      ...logContext,
      sourceCount: uniqueUrls.length,
      requestedSourceCount: urls.length,
      maxUrls,
      maxContextChars,
      fetchTimeoutMs
    });
  }

  const sources: GamingWebSource[] = await Promise.all(
    uniqueUrls.map(async (url, index): Promise<GamingWebSource> => {
      const fetchUrl = url;
      let sourceUrl: string;
      try { sourceUrl = describeGamingDocumentSource(fetchUrl).publicUrl; } catch (error) {
        return { url: 'invalid-source', error: safeGamingSourceError(error) };
      }
      const sourceStartedAt = Date.now();
      const sourceLogTarget = buildSafeSourceLogTarget(fetchUrl);
      if (logContext) {
        logger.info("gaming.retrieval.source.start", {
          ...logContext,
          ...sourceLogTarget,
          sourceIndex: index + 1,
          sourceCount: uniqueUrls.length,
          fetchTimeoutMs,
          maxContextChars
        });
      }

      try {
        let extraction: FetchAndCleanExtractionMetrics = {
          strategy: "body",
          rawTextLength: 0,
          cleanedTextLength: 0
        };
        const fetchedText = await runWithLocalTimeout(
          async (signal) => {
            const document = await resolveGamingDocument(fetchUrl, maxContextChars, { signal, timeoutMs: fetchTimeoutMs });
            if (!isResolvedGamingDocumentIdentityVerified(document, fetchUrl)) {
              throw new GamingDocumentAcquisitionError('URL_BLOCKED', 'extraction', 'SOURCE_IDENTITY_MISMATCH');
            }
            assertGamingDocumentUseAllowed(document);
            sourceUrl = document.publicUrl;
            extraction = document.extraction;
            return document.text;
          },
          fetchTimeoutMs
        );
        if (extraction.rawTextLength === 0 && fetchedText.length > 0) {
          extraction = {
            strategy: "body",
            rawTextLength: fetchedText.length,
            cleanedTextLength: fetchedText.length
          };
        }
        const snippet = shapePublicSnippet(fetchedText);
        if (logContext) {
          logger.info("gaming.retrieval.source.end", {
            ...logContext,
            ...sourceLogTarget,
            sourceIndex: index + 1,
            sourceCount: uniqueUrls.length,
            ok: true,
            elapsedMs: Date.now() - sourceStartedAt,
            fetchParseMs: Date.now() - sourceStartedAt,
            fetchElapsedMs: extraction.fetchElapsedMs ?? null,
            extractionElapsedMs: extraction.extractionElapsedMs ?? null,
            snippetChars: snippet.length,
            extractionStrategy: extraction.strategy,
            selectedContainer: extraction.selectedContainer ?? extraction.strategy,
            extractionQualityScore: extraction.qualityScore ?? null,
            navigationPenalty: extraction.navigationPenalty ?? null,
            linkDensity: extraction.linkDensity ?? null,
            extractionCandidateCount: extraction.candidateCount ?? null,
            rawTextLength: extraction.rawTextLength,
            cleanedTextLength: extraction.cleanedTextLength,
            fallbackSnippetUsed: snippet === LIMITED_ARTICLE_TEXT_SNIPPET,
            maxContextChars,
            fetchTimeoutMs
          });
        }
        return { url: sourceUrl, snippet };
      } catch (error) {
        const errorCode = gamingSourceFailureCode(error);
        const timeoutPhase = readErrorString(error, "timeoutPhase");
        if (logContext) {
          logger.warn("gaming.retrieval.source.end", {
            ...logContext,
            ...sourceLogTarget,
            sourceIndex: index + 1,
            sourceCount: uniqueUrls.length,
            ok: false,
            elapsedMs: Date.now() - sourceStartedAt,
            fetchParseMs: Date.now() - sourceStartedAt,
            errorCode,
            ...(timeoutPhase ? { timeoutPhase } : {}),
            fallbackReason: errorCode,
            fetchTimeoutMs
          });
        }
        return { url: sourceUrlForGamingError(sourceUrl, error), error: safeGamingSourceError(error) };
      }
    })
  );

  const contextStartedAt = Date.now();
  const orderedSources = [
    ...sources.filter((source) => Boolean(source.snippet)),
    ...sources.filter((source) => !source.snippet)
  ];
  const context = orderedSources
    .filter((source) => Boolean(source.snippet))
    .map((source, index) => `[Source ${index + 1}] ${source.url}\n${source.snippet}`)
    .join("\n\n");

  if (logContext) {
    logger.info("gaming.retrieval.end", {
      ...logContext,
      sourceCount: sources.length,
      usableSourceCount: sources.filter(isCitableGamingWebSource).length,
      failedSourceCount: sources.filter((source) => Boolean(source.error)).length,
      contextChars: context.length,
      parseMs: Date.now() - contextStartedAt,
      retrievalLatencyMs: Date.now() - retrievalStartedAt,
      maxContextChars,
      fetchTimeoutMs
    });
  }

  return { context, sources: orderedSources };
}

function normalizeDomain(rawUrl: string): string {
  try {
    return new URL(rawUrl).hostname.toLowerCase();
  } catch {
    return "";
  }
}

function domainMatches(domain: string, candidate: string): boolean {
  return domain === candidate || domain.endsWith(`.${candidate}`);
}


function trustScoreForSource(
  source: Pick<GamingSourceCandidate, "url" | "sourceType" | "stable">,
  fallback: number
): number {
  const url = source.url;
  const domain = normalizeDomain(url);
  const matched = GAMING_TRUSTED_DOMAIN_SCORES.find((entry) => domainMatches(domain, entry.domain));
  if (matched) {
    return matched.score;
  }

  let score = fallback;
  try {
    const parsedUrl = new URL(url);
    if (parsedUrl.protocol === "https:") {
      score += 0.03;
    }
    if (/\b(?:news|patch|patch-notes|updates?|hotfix)\b/i.test(parsedUrl.pathname)) {
      score += 0.04;
    }
  } catch {
    score -= 0.2;
  }
  if (source.sourceType === "official" || source.sourceType === "patch_notes") {
    score += 0.1;
  } else if (source.sourceType === "wiki") {
    score += 0.06;
  }
  if (source.stable) {
    score += 0.03;
  }
  return Math.max(0.35, Math.min(0.94, score));
}

function isLowQualityDomain(url: string): boolean {
  const domain = normalizeDomain(url);
  return GAMING_LOW_QUALITY_DOMAINS.some((candidate) => domainMatches(domain, candidate));
}

function normalizeCacheUrl(url: string): string {
  try {
    const parsedUrl = new URL(url);
    parsedUrl.hash = "";
    return parsedUrl.toString();
  } catch {
    return url;
  }
}

function detectGameFromRagInput(input: GamingRagInput): GamingGameDetection {
  const detection = detectGamingGame({
    explicitGame: input.game,
    prompt: input.prompt,
    urls: collectGamingGuideUrls(input).filter((url): url is string => typeof url === "string")
  });
  return detection.game && detection.confidence >= 0.7
    ? { ...detection, game: canonicalizeGamingGameName(detection.game) }
    : { confidence: detection.confidence, source: detection.source };
}

function normalizeGameName(input: GamingRagInput): string | undefined {
  return detectGameFromRagInput(input).game;
}

function metadataAndBodyStronglySupportGame(
  metadata: string | undefined,
  detection: GamingGameDetection,
  bodyText: string
): boolean {
  if (!metadata || !detection.game || detection.confidence < 0.8) {
    return false;
  }
  if (!/\b(?:guide|build|loadout|meta|walkthrough|wiki|tips?|tier\s+list|patch\s+notes)\b/i.test(metadata)) {
    return false;
  }
  const bodyTokens = new Set(bodyText.toLowerCase().match(/[a-z0-9+]+/g) ?? []);
  const gameTokens = (detection.game.toLowerCase().match(/[a-z0-9+]+/g) ?? [])
    .filter((token) => token.length >= 2 && !["of", "the"].includes(token));
  return gameTokens.length > 0 && gameTokens.every((token) => bodyTokens.has(token));
}

function detectReliableDocumentGame(document: GamingFetchedDocument): string | undefined {
  const structuredClassification = document.structured?.result.classification;
  const structuredGame = structuredClassification?.detectedGame;
  if (
    structuredGame
    && structuredClassification.gameConfidence >= 0.7
    && isStructuredGamingResourceType(structuredClassification.type)
  ) {
    return canonicalizeGamingGameName(structuredGame);
  }
  const titleDetection = detectGamingGame({ pageTitle: document.extraction.documentTitle, excludeAcquiredTopicIdentities: true });
  const headingDetection = detectGamingGame({ pageHeadings: document.extraction.headingText, excludeAcquiredTopicIdentities: true });
  const urlDetection = detectGamingGame({ urls: [document.candidate.url], excludeAcquiredTopicIdentities: true });
  const normalizedTitle = titleDetection.game ? canonicalizeGamingGameName(titleDetection.game) : undefined;
  const normalizedHeading = headingDetection.game ? canonicalizeGamingGameName(headingDetection.game) : undefined;
  const normalizedUrl = urlDetection.game ? canonicalizeGamingGameName(urlDetection.game) : undefined;

  if (normalizedTitle && normalizedHeading && normalizedTitle.toLowerCase() === normalizedHeading.toLowerCase()) {
    return normalizedTitle;
  }
  if (normalizedTitle && normalizedUrl && normalizedTitle.toLowerCase() === normalizedUrl.toLowerCase()) {
    return normalizedTitle;
  }
  if (normalizedHeading && normalizedUrl && normalizedHeading.toLowerCase() === normalizedUrl.toLowerCase()) {
    return normalizedHeading;
  }
  if (normalizedTitle && metadataAndBodyStronglySupportGame(
    document.extraction.documentTitle,
    titleDetection,
    document.text
  )) {
    return normalizedTitle;
  }
  if (normalizedHeading && metadataAndBodyStronglySupportGame(
    document.extraction.headingText,
    headingDetection,
    document.text
  )) {
    return normalizedHeading;
  }
  return undefined;
}

function detectGameFromDocumentIntro(
  document: GamingFetchedDocument,
  requestedGame?: string
): string | undefined {
  const normalizedBody = document.text.replace(/\s+/g, " ").trim();
  const sentenceEnd = normalizedBody.search(/[.!?](?:\s|$)/);
  const intro = normalizedBody.slice(0, Math.min(sentenceEnd >= 0 ? sentenceEnd + 1 : normalizedBody.length, 320));
  if (!/\b(?:guide|build|loadout|meta|walkthrough|wiki|tips?|tier\s+list|patch\s+notes|progression|route|boss)\b/i.test(intro)) {
    return undefined;
  }
  const normalizedIntro = intro.replace(/^[\s'"“‘([{]+/u, "").toLowerCase();
  const canonicalRequested = requestedGame
    ? canonicalizeGamingGameName(requestedGame)
    : undefined;
  const normalizedRequested = canonicalRequested
    ? canonicalRequested.toLowerCase()
    : undefined;
  if (canonicalRequested && normalizedRequested && normalizedIntro.startsWith(normalizedRequested)) {
    const boundary = normalizedIntro.charAt(normalizedRequested.length);
    if (!boundary || /[^a-z0-9]/i.test(boundary)) {
      const suffix = normalizedIntro
        .slice(normalizedRequested.length)
        .trimStart()
        .replace(/^[:\-–—]\s*/u, "");
      const dottedVersion = /^(?:v(?:ersion)?\.?\s*)?\d{1,3}\.\d{1,3}(?:\.\d{1,3})?\b/i.test(suffix);
      const descriptiveSuffix = /^(?:beginner|boss|build|class|combat|community|current|early|endgame|exploration|first|guide|late|legacy|leveling|loadout|main|mechanics?|meta|mining|patch|progression|pve|pvp|quest|raids?|route|season|strategy|survival|tier|tips?|update|walkthrough|wiki)\b/i.test(suffix);
      if (dottedVersion || descriptiveSuffix) {
        return canonicalRequested;
      }
    }
  }
  const detection = detectGamingGame({ pageTitle: intro, excludeAcquiredTopicIdentities: true });
  if (!detection.game || detection.confidence < 0.8) {
    return undefined;
  }
  const detectedGame = canonicalizeGamingGameName(detection.game);
  const detectedGameWords = detectedGame.match(/[a-z0-9+]+/gi) ?? [];
  const gameAnchorsIntro = normalizedIntro.startsWith(detectedGame.toLowerCase());
  return detection.confidence >= 0.88 || (detectedGameWords.length >= 2 && gameAnchorsIntro)
    ? detectedGame
    : undefined;
}

function gamingGameNamesMatch(candidateGame: string, requestedGame: string): boolean {
  const normalizedCandidate = canonicalizeGamingGameName(candidateGame).toLowerCase().replace(/^the\s+/u, "");
  const normalizedRequested = canonicalizeGamingGameName(requestedGame).toLowerCase().replace(/^the\s+/u, "");
  if (normalizedCandidate === normalizedRequested) {
    return true;
  }
  if (!normalizedCandidate.startsWith(`${normalizedRequested} `)) {
    return false;
  }
  const suffix = normalizedCandidate.slice(normalizedRequested.length).trim();
  return /^(?:v(?:ersion)?\.?\s*)?\d{1,3}\.\d{1,3}(?:\.\d{1,3})?$/i.test(suffix);
}

function collectConflictingDocumentUrls(
  documents: readonly GamingFetchedDocument[],
  requestedGame: string | undefined
): Set<string> {
  return new Set(documents
    .filter((document) => {
      if (document.candidate.untrustedCandidate) {
        if (requestedGame && document.candidate.gameCorroborated !== true) {
          return true;
        }
        if ((document.candidate.requestedVersions?.length ?? 0) > 0 && document.candidate.versionCorroborated !== true) {
          return true;
        }
        if ((document.candidate.requestedVersions?.length ?? 0) > 0) {
          if (document.candidate.freshnessCorroborated === false) {
            return true;
          }
        } else if (document.candidate.requiresFreshness && document.candidate.freshnessCorroborated !== true) {
          return true;
        }
      }
      if (!requestedGame) {
        return false;
      }
      const reliableGame = detectReliableDocumentGame(document);
      if (reliableGame) {
        return !gamingGameNamesMatch(reliableGame, requestedGame);
      }
      const introGame = detectGameFromDocumentIntro(document, requestedGame);
      return Boolean(introGame && !gamingGameNamesMatch(introGame, requestedGame));
    })
    .map((document) => document.candidate.url));
}

function detectGameFromFetchedDocuments(
  initialDetection: GamingGameDetection,
  documents: GamingFetchedDocument[]
): GamingGameDetection {
  if (initialDetection.game && initialDetection.confidence >= 0.7) {
    return initialDetection;
  }

  const detections: Array<GamingGameDetection & { support: number }> = [];
  for (const document of documents.slice(0, getGamingRagMaxSources())) {
    const detectedGame = detectReliableDocumentGame(document);
    if (detectedGame) {
      detections.push({ game: detectedGame, confidence: 0.88, source: "page_metadata", support: 2 });
    }
  }

  if (detections.length === 0) {
    return initialDetection;
  }

  const grouped = new Map<string, GamingGameDetection & { support: number }>();
  for (const detection of detections) {
    const key = detection.game?.toLowerCase() ?? "";
    const existing = grouped.get(key);
    grouped.set(key, existing
      ? { ...existing, confidence: Math.max(existing.confidence, detection.confidence), support: existing.support + detection.support }
      : detection);
  }
  const ordered = Array.from(grouped.values()).sort((left, right) =>
    right.support - left.support
    || right.confidence - left.confidence
    || (left.game ?? "").localeCompare(right.game ?? "")
  );
  if (ordered.length > 1 && ordered[0].support === ordered[1].support) {
    return initialDetection;
  }
  return ordered[0];
}

function fetchedDocumentCorroboratesGame(
  text: string,
  extraction: FetchAndCleanExtractionMetrics,
  game: string | undefined
): boolean {
  if (!game) {
    return false;
  }
  const canonicalGame = canonicalizeGamingGameName(game).toLowerCase();
  const gameTerms = tokenize(canonicalGame).filter((term) => !["the", "and", "for", "of"].includes(term));
  if (gameTerms.length === 0) {
    return false;
  }
  const bodyTokens = new Set(tokenize(text));
  if (gameTerms.every((term) => bodyTokens.has(term))) {
    return true;
  }
  const metadataDetection = detectGamingGame({
    pageTitle: extraction.documentTitle,
    pageHeadings: extraction.headingText,
    excludeAcquiredTopicIdentities: true
  });
  return Boolean(
    metadataDetection.game
    && metadataDetection.confidence >= 0.7
    && canonicalizeGamingGameName(metadataDetection.game).toLowerCase() === canonicalGame
  );
}

function untrustedDocumentCorroboratesGame(
  text: string,
  extraction: FetchAndCleanExtractionMetrics,
  game: string | undefined
): boolean {
  if (!game) {
    return false;
  }
  const canonicalGame = canonicalizeGamingGameName(game).toLowerCase();
  const metadataDetection = detectGamingGame({
    pageTitle: extraction.documentTitle,
    pageHeadings: extraction.headingText,
    excludeAcquiredTopicIdentities: true
  });
  if (
    metadataDetection.game
    && metadataDetection.confidence >= 0.7
    && canonicalizeGamingGameName(metadataDetection.game).toLowerCase() === canonicalGame
  ) {
    return true;
  }

  const metadata = `${extraction.documentTitle ?? ""} ${extraction.headingText ?? ""}`
    .normalize("NFKC")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
  const escapedGame = canonicalGame.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const exactGamePattern = new RegExp(`(?:^|[^\\p{L}\\p{N}])${escapedGame}(?=$|[^\\p{L}\\p{N}])`, "iu");
  if (exactGamePattern.test(metadata)) {
    return true;
  }

  const intro = text.slice(0, 320).normalize("NFKC").replace(/\s+/g, " ").trim().toLowerCase();
  const introMatch = exactGamePattern.exec(intro);
  return Boolean(introMatch && introMatch.index <= 160 && GAMEPLAY_CONTENT_PATTERN.test(intro));
}

function candidateWithFetchedGameCorroboration(
  candidate: GamingSourceCandidate,
  input: GamingRagInput,
  text: string,
  extraction: FetchAndCleanExtractionMetrics,
  fetchedPageDate?: string,
  structuredResult?: GamingBuildResourceResult
): GamingSourceCandidate {
  if (!candidate.discovered && !candidate.untrustedCandidate) {
    return candidate;
  }
  const evidenceText = [extraction.documentTitle, extraction.headingText, text]
    .filter((value): value is string => typeof value === "string")
    .join(" ");
  const requestedGame = normalizeGameName(input);
  const structuredGame = structuredResult?.build?.game ?? structuredResult?.classification.detectedGame;
  const structuredGameCorroborated = Boolean(
    requestedGame
    && structuredResult?.validation.accepted
    && structuredGame
    && gamingGameNamesMatch(structuredGame, requestedGame)
  );
  return {
    ...candidate,
    gameCorroborated: candidate.untrustedCandidate
      ? structuredGameCorroborated || (candidate.requiresFreshness
          ? untrustedDocumentCorroboratesGame(text, extraction, requestedGame)
          : fetchedDocumentCorroboratesGame(evidenceText, extraction, requestedGame))
      : fetchedDocumentCorroboratesGame(evidenceText, extraction, requestedGame),
    ...(candidate.requestedVersions?.length
      ? { versionCorroborated: candidate.requestedVersions.some((version) => textContainsExactGamingVersion(evidenceText, version)) }
      : {}),
    ...(candidate.untrustedCandidate
      ? { freshnessCorroborated: fetchedPageDate ? isRecentGamingEvidenceDate(fetchedPageDate) : undefined }
      : {}),
    ...(candidate.untrustedCandidate && fetchedPageDate ? { updatedAt: fetchedPageDate } : {})
  };
}

export function isGamingFreshnessSensitive(input: GamingRagInput): boolean {
  return Boolean(input.requestedVersion)
    || input.mode === "meta"
    || /\b(?:patch|hotfix|version|season|latest|current|right\s+now|meta|buff|nerf|balance|viable)\b|\b(?:(?:newly|just|recently)\s+released|new\s+release)\b/i.test(input.prompt)
    || extractExplicitGamingVersions({ prompt: input.prompt, game: normalizeGameName(input) }).length > 0;
}

function tokenize(value: string): string[] {
  return Array.from(new Set(
    value
      .toLowerCase()
      .split(/[^a-z0-9+]+/i)
      .map((part) => part.trim())
      .filter((part) => part.length >= 3)
  ));
}

function extractTopicTerms(input: GamingRagInput, game?: string): string[] {
  if (input.mode === 'guide') {
    const policy = buildGamingRetrievalTerms({ ...input, game });
    return [...policy.focusTerms, ...tokenize(game ?? '')].slice(0, 20);
  }
  const text = `${input.prompt} ${game ?? ""}`;
  const terms = tokenize(text)
    .filter((term) => !["game", "guide", "build", "meta", "this", "that", "still", "make", "what", "where", "first", "after"].includes(term))
    .slice(0, 10);
  const phrases = [
    ...REQUEST_TOPIC_PHRASE_MATCHERS.filter(({ pattern }) => pattern.test(text)).map(({ phrase }) => phrase),
    /\bpatch\s+[a-z0-9._-]+\b/i.exec(text)?.[0] ?? "",
    /\bnew\s+game\s*\+|\bng\+\b/i.test(text) ? "new game plus" : ""
  ].filter(Boolean);

  return Array.from(new Set([...phrases, ...terms]));
}

function buildRetrievalQuery(input: GamingRagInput, game: string | undefined, terms: string[]): string {
  return [
    game,
    input.mode,
    isGamingFreshnessSensitive(input) ? "latest patch notes current meta" : "",
    ...terms
  ].filter(Boolean).join(" ").replace(/\s+/g, " ").trim();
}

function makeSourceCandidate(
  source: Omit<GamingSourceCandidate, "trustScore" | "supplied" | "fetchUrl">,
  supplied: boolean,
  fallbackTrustScore: number
): GamingSourceCandidate {
  const fetchUrl = source.url.trim();
  return {
    ...source,
    url: sanitizePublicSourceUrl(fetchUrl),
    fetchUrl,
    trustScore: trustScoreForSource(source, fallbackTrustScore),
    supplied
  };
}

function safeSourceTitleFromUrl(url: string): string {
  try {
    const parsedUrl = new URL(url);
    return parsedUrl.hostname.replace(/^www\./, "");
  } catch {
    return "supplied guide source";
  }
}

function collectConfiguredSources(): GamingSourceCandidate[] {
  const rawValue = getEnv("ARCANOS_GAMING_CURATED_SOURCES_JSON");
  if (!rawValue) {
    return [];
  }

  try {
    const parsedValue = JSON.parse(rawValue) as unknown;
    if (!Array.isArray(parsedValue)) {
      logger.warn("gaming.config.curated_sources.invalid_format", {
        reason: "curated_sources_json_not_array"
      });
      return [];
    }

    return parsedValue.flatMap((entry): GamingSourceCandidate[] => {
      if (!entry || typeof entry !== "object") {
        return [];
      }

      const record = entry as Record<string, unknown>;
      const url = typeof record.url === "string" ? record.url.trim() : "";
      if (!isFetchableGuideUrl(url)) {
        return [];
      }

      const rawModes = Array.isArray(record.modes) ? record.modes : [];
      const modes = rawModes.filter((mode): mode is GamingMode => mode === "guide" || mode === "build" || mode === "meta");
      const topics = Array.isArray(record.topics)
        ? record.topics.filter((topic): topic is string => typeof topic === "string" && topic.trim().length > 0)
        : [];
      const games = [
        ...(typeof record.game === "string" ? [record.game] : []),
        ...(Array.isArray(record.games) ? record.games : [])
      ]
        .filter((game): game is string => typeof game === "string" && game.trim().length > 0)
        .map((game) => canonicalizeGamingGameName(game));
      const sourceType = record.sourceType === "official" || record.sourceType === "patch_notes" || record.sourceType === "wiki" || record.sourceType === "supplied"
        ? record.sourceType
        : "curated";

      return [makeSourceCandidate({
        url,
        title: typeof record.title === "string" && record.title.trim().length > 0 ? record.title.trim() : safeSourceTitleFromUrl(url),
        sourceType,
        topics,
        ...(games.length > 0 ? { games: Array.from(new Set(games)) } : {}),
        modes: modes.length > 0 ? modes : ["guide", "build", "meta"],
        stable: record.stable === true
      }, false, 0.72)];
    });
  } catch {
    logger.warn("gaming.config.curated_sources.parse_failed", {
      errorCode: "CURATED_SOURCES_PARSE_FAILED"
    });
    return [];
  }
}

function pruneDocumentCache(now: number): void {
  for (const [key, entry] of documentCache.entries()) {
    if (entry.expiresAt <= now) {
      documentCache.delete(key);
    }
  }

  while (documentCache.size >= MAX_DOCUMENT_CACHE_ENTRIES) {
    const oldestKey = documentCache.keys().next().value as string | undefined;
    if (!oldestKey) {
      return;
    }
    documentCache.delete(oldestKey);
  }
}

function sourceGameOverlap(candidate: GamingSourceCandidate, game: string | undefined): number {
  if (!game) {
    return 0;
  }
  const canonicalGame = canonicalizeGamingGameName(game).toLowerCase();
  if (candidate.games?.some((candidateGame) => canonicalizeGamingGameName(candidateGame).toLowerCase() === canonicalGame)) {
    return 1;
  }
  const gameTerms = tokenize(canonicalGame);
  if (gameTerms.length === 0) {
    return 0;
  }
  const candidateTokens = new Set(tokenize(`${candidate.title} ${candidate.url} ${candidate.topics.join(" ")}`));
  return gameTerms.filter((term) => candidateTokens.has(term)).length / gameTerms.length;
}

function makeDiscoveredSourceCandidate(
  result: GamingDiscoveredCandidate,
  input: GamingRagInput
): GamingSourceCandidate {
  const candidate = makeSourceCandidate({
    url: result.url,
    // Search-result titles and snippets are untrusted scoring data and never enter generated context.
    title: safeSourceTitleFromUrl(result.url),
    sourceType: result.suggestedSourceType,
    topics: [input.mode],
    modes: [input.mode],
    stable: result.stable
  }, false, result.suggestedSourceType === "official" || result.suggestedSourceType === "patch_notes" ? 0.76 : 0.62);
  return {
    ...candidate,
    discovered: true,
    searchScore: result.score,
    searchProvider: result.provider,
    providerRank: result.providerRank,
    ...(result.publishedAt ? { publishedAt: result.publishedAt } : {}),
    ...(result.updatedAt ? { updatedAt: result.updatedAt } : {})
  };
}

function buildSourceCandidates(input: GamingRagInput, game: string | undefined): GamingSourceCandidate[] {
  const requestedVersions = Array.from(new Set([
    ...(input.requestedVersion ? [input.requestedVersion] : []),
    ...extractExplicitGamingVersions({ prompt: input.prompt, game })
  ]));
  const requiresFreshness = isGamingFreshnessSensitive(input);
  const suppliedUrls = Array.from(new Map(
    collectGamingGuideUrls(input)
      .filter((url): url is string => typeof url === "string")
      .map((url) => url.trim())
      .flatMap((url) => {
        const sanitized = sanitizeSuppliedCandidateUrl(url, requiresFreshness);
        return sanitized.url && !sanitized.rejected ? [sanitized.url] : [];
      })
      .map((url) => [gamingSourceDedupeKey(url), url] as const)
  ).values()).slice(0, Math.min(4, getGamingWebContextMaxUrls()));
  const suppliedCandidates = suppliedUrls.map((url) => makeSourceCandidate({
    url,
    title: safeSourceTitleFromUrl(url),
    sourceType: "supplied",
    topics: ["supplied", input.mode],
    ...(game ? { games: [game] } : {}),
    modes: ["guide", "build", "meta"],
    stable: true
  }, true, 0.68)).map((candidate) => ({
    ...candidate,
    ...(requiresFreshness ? { url: sanitizeUntrustedPublicSourceUrl(candidate.fetchUrl) } : {}),
    untrustedCandidate: true,
    requiresFreshness,
    ...(requestedVersions.length > 0 ? { requestedVersions } : {})
  }));

  const catalogGameDetection = detectGamingGame({ explicitGame: input.game, prompt: input.prompt });
  const catalogGame = catalogGameDetection.confidence >= 0.7 && catalogGameDetection.game
    ? canonicalizeGamingGameName(catalogGameDetection.game)
    : undefined;
  const builtinCandidates = GAMING_BUILTIN_SOURCE_CATALOG
    .filter((entry) => catalogGame && entry.game.toLowerCase() === catalogGame.toLowerCase())
    .flatMap((entry) => entry.sources.map((source) => makeSourceCandidate({
      ...source,
      games: [entry.game]
    }, false, 0.68)));

  const allCandidates = [...suppliedCandidates, ...builtinCandidates, ...collectConfiguredSources()]
    .filter((candidate) => candidate.supplied || !isLowQualityDomain(candidate.url))
    .filter((candidate) => candidate.supplied || candidate.trustScore >= 0.55)
    .filter((candidate) => candidate.supplied || !candidate.games?.length || sourceGameOverlap(candidate, game) >= 0.8)
    .filter((candidate) => candidate.modes.includes(input.mode) || candidate.supplied);

  const deduped = new Map<string, GamingSourceCandidate>();
  for (const candidate of allCandidates) {
    // Display URLs may hide payloads or selectors; acquisition identity owns deduplication.
    const key = createHash("sha256").update(gamingSourceDedupeKey(candidate.fetchUrl)).digest("hex");
    const existing = deduped.get(key);
    if (!existing || scoreCandidate(input, candidate, [], false) > scoreCandidate(input, existing, [], false)) {
      deduped.set(key, candidate);
    }
  }

  return Array.from(deduped.values());
}

function scoreCandidate(
  input: GamingRagInput,
  candidate: GamingSourceCandidate,
  terms: string[],
  patchSensitive: boolean
): number {
  const haystack = `${candidate.title} ${candidate.url} ${candidate.topics.join(" ")}`.toLowerCase();
  const matchedTermCount = terms.filter((term) => haystack.includes(term.toLowerCase())).length;
  const termScore = Math.min(0.4, matchedTermCount * 0.08);
  const gameScore = sourceGameOverlap(candidate, normalizeGameName(input)) * 0.28;
  const suppliedBoost = candidate.supplied ? 0.5 : 0;
  const discoveryBoost = candidate.discovered
    ? Math.min(0.2, (candidate.searchScore ?? 0) * 0.2)
      + Math.min(0.06, 0.06 / Math.max(1, candidate.providerRank ?? 1))
    : 0;
  const modeBoost = candidate.modes.includes(input.mode) ? 0.16 : 0;
  const patchBoost = patchSensitive && candidate.sourceType === "patch_notes" ? 0.36 : 0;
  const guideBoost = input.mode === "guide" && candidate.stable ? 0.18 : 0;
  const buildBoost = input.mode === "build" && BUILD_CANDIDATE_TOPIC_PATTERN.test(haystack) ? 0.2 : 0;
  const wikiGuidePenalty = patchSensitive && candidate.sourceType === "wiki" ? -0.08 : 0;
  return candidate.trustScore + suppliedBoost + discoveryBoost + modeBoost + patchBoost + guideBoost + buildBoost + termScore + gameScore + wikiGuidePenalty;
}

function selectCandidates(input: GamingRagInput, candidates: GamingSourceCandidate[], terms: string[], patchSensitive: boolean): GamingSourceCandidate[] {
  const maxSources = getGamingRagMaxSources();
  if (maxSources <= 0) {
    return [];
  }

  return candidates
    .map((candidate, index) => ({ candidate, index, score: scoreCandidate(input, candidate, terms, patchSensitive) }))
    .sort((left, right) => right.score - left.score || left.index - right.index)
    .slice(0, maxSources)
    .map((entry) => entry.candidate);
}

async function fetchGamingRagDocument(
  candidate: GamingSourceCandidate,
  input: GamingRagInput,
  patchSensitive: boolean,
  contentTerms: readonly string[],
  maxDocumentChars: number,
  fetchTimeoutMs: number,
  logContext: GamingWebContextLogContext | undefined,
  sourceIndex: number,
  sourceCount: number,
  requestSignal?: AbortSignal,
  attemptedAcquisitionUrls?: Set<string>
): Promise<GamingFetchedDocument | GamingWebSource> {
  const fetchUrl = candidate.fetchUrl;
  const sourceUrl = candidate.url;
  let documentSource: ReturnType<typeof describeGamingDocumentSource> | undefined;
  try { documentSource = describeGamingDocumentSource(fetchUrl); } catch (error) {
    // Never create a cache fingerprint from a rejected raw URL or erase credentials before acquisition.
    return { url: 'invalid-source', error: safeGamingSourceError(error) };
  }
  const untrustedEvidenceCandidate = candidate.untrustedCandidate === true;
  const strictEvidenceCandidate = untrustedEvidenceCandidate && candidate.requiresFreshness === true;
  const preparedResource = prepareGamingResourceUrl(fetchUrl);
  const preliminaryClassification = classifyGamingResource({
    url: fetchUrl,
    requestedGame: input.game,
    prompt: input.prompt
  });
  const shouldInspectUrlPayload = documentSource?.supportsUrlPayload !== false && !strictEvidenceCandidate && (
    fetchUrl.length > GAMING_BUILD_RESOURCE_HARD_LIMITS.maxUrlChars
    || preliminaryClassification.extractionStrategy === "url_payload"
    || isStructuredGamingResourceType(preliminaryClassification.type)
  );
  const contentTermKey = createHash("sha256").update(contentTerms.join("\n")).digest("hex").slice(0, 16);
  const resolvedIdentity = documentSource?.supportsUrlPayload === false ? documentSource.publicUrl : undefined;
  const cacheUrlKey = createHash("sha256").update(resolvedIdentity ?? normalizeCacheUrl(fetchUrl)).digest("hex");
  const payloadCacheKey = resolvedIdentity
    ? createHash("sha256").update(resolvedIdentity).digest("hex").slice(0, 24)
    : preparedResource?.payloadHash.slice(0, 24) ?? "invalid-resource";
  const resolverCachePolicy = documentSource ? `:resolver:${documentSource.resolverId}:${documentSource.resolverVersion}:${GAMING_DOCUMENT_ACQUISITION_POLICY_VERSION}:${GAMING_EVIDENCE_UNIT_POLICY_VERSION}` : "";
  const authorityGame = input.game ?? normalizeGameName(input) ?? '';
  const storageGame = input.edition && resolveGamingGuideIdentity(authorityGame, input.edition) !== normalizeGamingGameIdentity(authorityGame)
    ? `${authorityGame} ${input.edition}` : authorityGame;
  const authorityGameKey = normalizeGamingGameIdentity(storageGame).slice(0, 160);
  // Revocation follows only exact names in one reviewed registry identity,
  // never a franchise/related game. Direct and separate-edition storage keys
  // can each carry restrictions; neither can grant source authority here.
  const authorityGameKeys = gamingSourceAuthorityGameKeys(authorityGame, input.edition);
  const authorityGameScope = authorityGameKeys.join('\n');
  const gameScopeKey = createHash("sha256").update(authorityGameScope).digest("hex").slice(0, 24);
  const cacheKey = `${cacheUrlKey}#gaming-rag:${contentTermKey}:game:${gameScopeKey}:payload:${payloadCacheKey}:origin:${strictEvidenceCandidate ? "current-candidate" : untrustedEvidenceCandidate ? "supplied" : "curated"}${resolverCachePolicy}`;
  const cached = documentCache.get(cacheKey);
  const now = Date.now();
  const sourceStartedAt = now;
  const sourceLogTarget = buildSafeSourceLogTarget(fetchUrl);
  const authorityError = () => ({ url: sourceUrl, error: 'Source authority could not be verified; reacquire this source.' });
  const readAuthority = (canonicalUrl: string, signal = requestSignal): GamingSourceAuthoritySnapshot | Promise<GamingSourceAuthoritySnapshot> => {
    const remainingMs = Math.max(1, fetchTimeoutMs - (Date.now() - sourceStartedAt));
    return gamingSourceRepository.readGamingSourceAuthoritySnapshot({ gameKey: authorityGameKey,
      gameKeys: authorityGameKeys, canonicalUrl }, { signal, queryTimeoutMs: remainingMs });
  };
  const heldAuthority = (value: GamingSourceAuthoritySnapshot) => value.status === 'available'
    && (value.restrictedRevisionCount > 0 || value.requiresReassessment);
  const requestedCanonicalUrl = documentSource.publicUrl;
  let initialAuthority: GamingSourceAuthoritySnapshot;
  try {
    const snapshot = readAuthority(requestedCanonicalUrl);
    initialAuthority = 'then' in snapshot ? await snapshot : snapshot;
  }
  catch {
    documentCache.delete(cacheKey);
    requestSignal?.throwIfAborted();
    return authorityError();
  }
  // A held epoch is not an event sequence: another restriction can reuse its
  // same hold row. Always reacquire held sources and reassess source authority.
  const reuseAuthority = cached?.authority && cached.authority.gameScope === authorityGameScope
    && cached.authority.canonicalUrl === requestedCanonicalUrl
    && sameGamingSourceAuthoritySnapshot(cached.authority.snapshot, initialAuthority) && !heldAuthority(initialAuthority);
  if (cached && !reuseAuthority) documentCache.delete(cacheKey);
  if (cached && reuseAuthority && cached.expiresAt > now) {
    if (logContext) {
      logger.info("gaming.retrieval.source.end", {
        ...logContext,
        ...sourceLogTarget,
        sourceIndex,
        sourceCount,
        ok: true,
        cacheHit: true,
        elapsedMs: 0,
        fetchParseMs: 0,
        fetchElapsedMs: 0,
        extractionElapsedMs: 0,
        snippetChars: Math.min(cached.text.length, maxDocumentChars),
        extractionStrategy: cached.extraction.strategy,
        selectedContainer: cached.extraction.selectedContainer ?? cached.extraction.strategy,
        extractionQualityScore: cached.extraction.qualityScore ?? null,
        navigationPenalty: cached.extraction.navigationPenalty ?? null,
        linkDensity: cached.extraction.linkDensity ?? null,
        extractionCandidateCount: cached.extraction.candidateCount ?? null,
        rawTextLength: cached.extraction.rawTextLength,
        cleanedTextLength: cached.extraction.cleanedTextLength,
        requestedGame: input.game ?? null,
        ...(cached.archiveResolution ? { archiveResolution: cached.archiveResolution } : {}),
        ...structuredResultLogFields(cached.structured?.result),
        fetchTimeoutMs
      });
    }
    return {
      candidate: candidateWithFetchedGameCorroboration(
        { ...candidate, url: cached.verifiedPublicUrl ?? candidate.url, partialExtraction: cached.partialExtraction },
        input,
        cached.corroborationText ?? cached.text,
        cached.extraction,
        cached.fetchedPageDate,
        cached.structured?.result
      ),
      text: cached.text,
      fetchedAt: cached.fetchedAt,
      cacheHit: true,
      extraction: cached.extraction,
      ...(cached.evidenceUnits ? { evidenceUnits: cached.evidenceUnits } : {}),
      ...(cached.resolvedDocument ? { resolvedDocument: cached.resolvedDocument } : {}),
      ...(cached.archiveResolution ? { archiveResolution: cached.archiveResolution } : {}),
      ...(cached.structured ? { structured: cached.structured } : {})
    };
  }

  if (logContext) {
    logger.info("gaming.retrieval.source.start", {
      ...logContext,
      ...sourceLogTarget,
      sourceIndex,
      sourceCount,
      cacheHit: false,
      requestedGame: input.game ?? null,
      resourceType: preliminaryClassification.type,
      resourceConfidence: preliminaryClassification.confidence,
      fetchTimeoutMs,
      maxDocumentChars
    });
  }

  let urlStructuredResult: GamingBuildResourceResult | undefined;
  if (shouldInspectUrlPayload) {
    try {
      urlStructuredResult = await ingestGamingBuildResource({
        url: fetchUrl,
        requestedGame: input.game,
        prompt: input.prompt
      });
    } catch {
      urlStructuredResult = undefined;
    }
  }

  if (urlStructuredResult && fetchUrl.length > GAMING_BUILD_RESOURCE_HARD_LIMITS.maxUrlChars) {
    if (logContext) {
      logger.warn("gaming.retrieval.source.end", {
        ...logContext,
        ...sourceLogTarget,
        sourceIndex,
        sourceCount,
        ok: false,
        cacheHit: false,
        elapsedMs: Date.now() - sourceStartedAt,
        requestedGame: input.game ?? null,
        ...structuredResultLogFields(urlStructuredResult),
        fallbackReason: urlStructuredResult.failureReason,
        fetchTimeoutMs
      });
    }
    return {
      url: sourceUrl,
      error: "Structured build resource detected, but the loadout data could not be decoded safely."
    };
  }

  let redirected = false;
  try {
    if (urlStructuredResult?.failureReason === "SOURCE_INSTRUCTIONS_REJECTED"
      || urlStructuredResult?.failureReason === "SOURCE_USE_RESTRICTED") {
      throw new GamingDocumentAcquisitionError('SOURCE_EXTRACTION_FAILED', 'extraction', urlStructuredResult.failureReason);
    }
    let extraction: FetchAndCleanExtractionMetrics = {
      strategy: "body",
      rawTextLength: 0,
      cleanedTextLength: 0
    };
    let rawDocument: FetchAndCleanRawDocument | undefined;
    let archiveResolution: GamingArchiveResolutionTelemetry | undefined;
    let supportsStructuredExtraction = true;
    let partialExtraction = false;
    let effectiveCandidate = candidate;
    let acquiredCanonicalUrl = fetchUrl;
    let evidenceUnits: GamingEvidenceUnit[] = [];
    let resolvedDocument: ResolvedGamingDocument | undefined;
    let acquiredAuthority = initialAuthority;
    const fetchedArticleText = await runWithLocalTimeout(
      async (signal) => {
        const document = await resolveGamingDocument(fetchUrl,
          documentSource?.supportsUrlPayload === false ? 100_000 : maxDocumentChars, {
            signal,
            timeoutMs: fetchTimeoutMs,
            preferredContentTerms: contentTerms,
            rawDocumentMaxChars: GAMING_BUILD_RESOURCE_HARD_LIMITS.maxHtmlChars,
            ...(attemptedAcquisitionUrls ? { onRequestUrl: (url: string) => {
              // The resolver has admitted each hop. Retain only admitted
              // identities for this request's negative discovery deduplication,
              // including hops whose transport or extraction later fails.
              const admission = sanitizeGamingDiscoveryCandidateUrl(url);
              if (admission.url && !admission.rejected) attemptedAcquisitionUrls.add(admission.url);
            } } : {})
          });
        if (!isResolvedGamingDocumentIdentityVerified(document, fetchUrl)) {
          throw new GamingDocumentAcquisitionError('URL_BLOCKED', 'extraction', 'SOURCE_IDENTITY_MISMATCH');
        }
        assertGamingDocumentUseAllowed(document);
        evidenceUnits = readGamingEvidenceUnits(document.evidenceUnits, document.publicUrl, document.text);
        // Prose-only sources still carry parser-owned applicability and local
        // reference metadata. Absence of structured units cannot erase it.
        resolvedDocument = { ...document, rawDocument: undefined };
        redirected = (document.acquisition?.redirectCount ?? 0) > 0;
        acquiredCanonicalUrl = document.canonicalUrl;
        if (acquiredCanonicalUrl !== requestedCanonicalUrl) acquiredAuthority = await readAuthority(acquiredCanonicalUrl, signal);
        effectiveCandidate = { ...candidate, url: document.publicUrl, fetchUrl: document.canonicalUrl };
        if (redirected) {
          const policy = assessGamingSourcePolicy(document.canonicalUrl, input.game ?? '');
          const sourceType = policy.authority === 'official' ? 'official' : policy.authority === 'specialist' ? 'curated' : 'supplied';
          effectiveCandidate = { ...effectiveCandidate, sourceType, stable: false,
            title: document.metadata.title ?? safeSourceTitleFromUrl(document.publicUrl),
            trustScore: policy.authority === 'official' ? 0.94 : policy.authority === 'specialist' ? 0.78 : 0.55,
            games: undefined, publishedAt: undefined, updatedAt: undefined,
            gameCorroborated: false, versionCorroborated: false, freshnessCorroborated: false };
        }
        extraction = document.extraction;
        partialExtraction = document.metrics.truncated;
        rawDocument = document.rawDocument;
        archiveResolution = document.archiveResolution;
        supportsStructuredExtraction = document.resolution.supportsStructuredExtraction;
        return document.text;
      },
      fetchTimeoutMs,
      requestSignal
    );
    const articleText = untrustedEvidenceCandidate && !evidenceUnits.length
      ? normalizeUntrustedEvidenceText(fetchedArticleText)
      : fetchedArticleText;
    if (untrustedEvidenceCandidate) {
      extraction = {
        ...extraction,
        ...(extraction.documentTitle
          ? { documentTitle: normalizeUntrustedEvidenceText(extraction.documentTitle) }
          : {}),
        ...(extraction.headingText
          ? { headingText: normalizeUntrustedEvidenceText(extraction.headingText) }
          : {})
      };
    }
    if (extraction.rawTextLength === 0 && articleText.length > 0) {
      extraction = {
        strategy: "body",
        rawTextLength: articleText.length,
        cleanedTextLength: articleText.length
      };
    }
    let structuredResult: GamingBuildResourceResult | undefined;
    try {
      // Resolved plain-text guides must pass the article evidence gates; they are not build imports.
      if (supportsStructuredExtraction) {
        structuredResult = await ingestGamingBuildResource({
          url: strictEvidenceCandidate ? neutralizeUntrustedStructuredIngestionUrl(effectiveCandidate.url)
            : redirected ? acquiredCanonicalUrl : fetchUrl,
          requestedGame: input.game,
          prompt: input.prompt,
          contentType: rawDocument?.contentType,
          html: rawDocument?.body,
          text: articleText,
          metadata: {
            title: extraction.documentTitle,
            headings: extraction.headingText
          }
        });
      }
    } catch {
      structuredResult = redirected ? undefined : urlStructuredResult;
    }
    if (structuredResult?.failureReason === "SOURCE_INSTRUCTIONS_REJECTED"
      || structuredResult?.failureReason === "SOURCE_USE_RESTRICTED") {
      throw new GamingDocumentAcquisitionError('SOURCE_EXTRACTION_FAILED', 'extraction', structuredResult.failureReason);
    }
    const structuredRelevant = Boolean(
      structuredResult
      && (
        structuredResult.build
        || isStructuredGamingResourceType(structuredResult.classification.type)
        || structuredResult.failureReason === "STRUCTURED_PAYLOAD_TOO_LARGE"
        || structuredResult.failureReason === "STRUCTURED_PAYLOAD_DECODE_FAILED"
      )
    );
    const evidenceUsed = Boolean(structuredResult && structuredRelevant && shouldUseStructuredEvidence(structuredResult, articleText));
    const text = evidenceUsed && structuredResult
      ? structuredResult.evidenceText || structuredResult.publicSnippet
      : articleText;
    const effectiveExtraction = evidenceUsed && structuredResult
      ? structuredExtractionMetrics(structuredResult, extraction)
      : extraction;
    const structured = structuredResult && structuredRelevant
      ? { result: structuredResult, evidenceUsed }
      : undefined;
    // Structured payload display remains private even when the enclosing public page was acquired.
    const finalClassification = redirected ? classifyGamingResource({ url: acquiredCanonicalUrl }) : preliminaryClassification;
    const finalResource = redirected ? prepareGamingResourceUrl(acquiredCanonicalUrl) : preparedResource;
    if (finalClassification.extractionStrategy === 'url_payload' && finalResource) {
      effectiveCandidate = { ...effectiveCandidate, url: finalResource.publicUrl };
    } else if (structured && evidenceUsed) {
      effectiveCandidate = { ...effectiveCandidate, url: structured.result.publicUrl };
    }
    const finalAuthority = await readAuthority(acquiredCanonicalUrl);
    if (!sameGamingSourceAuthoritySnapshot(acquiredAuthority, finalAuthority)
      || acquiredCanonicalUrl !== requestedCanonicalUrl && !sameGamingSourceAuthoritySnapshot(initialAuthority, await readAuthority(requestedCanonicalUrl))) {
      documentCache.delete(cacheKey);
      return authorityError();
    }
    // A newly discovered destination has no pre-transport witness. Its held
    // source cannot use an already in-flight clean body as reassessment.
    if (acquiredCanonicalUrl !== requestedCanonicalUrl && (heldAuthority(finalAuthority) || heldAuthority(initialAuthority))) {
      return authorityError();
    }
    let sourceAssessment: GamingClearAssessment | undefined;
    if (heldAuthority(finalAuthority) || heldAuthority(initialAuthority)) {
      if (!resolvedDocument || !authorityGame) return authorityError();
      sourceAssessment = assessGamingClearSource({ ...input, game: authorityGame }, resolvedDocument, {
        subjectId: `live:${hashChunk(effectiveCandidate.url)}`,
        subjectHash: gamingClearHash({ text: resolvedDocument.text, evidenceUnits: resolvedDocument.evidenceUnits,
          policyVersion: GAMING_EVIDENCE_UNIT_POLICY_VERSION }),
        actorScopeHash: gamingClearHash('request-scoped-supplied-retrieval'),
        sourcePolicy: assessGamingSourcePolicy(acquiredCanonicalUrl, authorityGame),
        freshness: extractGamingFreshnessMetadata(resolvedDocument, { game: authorityGame, edition: input.edition,
          platform: input.platform }, new Date()), now: new Date()
      });
      if (!sourceAssessment.qualityEligible) return authorityError();
    }
    const authority = { gameScope: authorityGameScope, canonicalUrl: acquiredCanonicalUrl, snapshot: finalAuthority };
    const fetchedAt = new Date().toISOString();
    const fetchedPageDate = strictEvidenceCandidate ? extractFetchedPageDate(rawDocument, effectiveCandidate.url) : undefined;
    pruneDocumentCache(now);
    // A redirect destination is not a reusable acquisition permission. Revalidate its chain next time.
    if (!redirected && !heldAuthority(finalAuthority)) documentCache.set(cacheKey, {
      authority,
      verifiedPublicUrl: effectiveCandidate.url,
      partialExtraction,
      text,
      ...(untrustedEvidenceCandidate ? { corroborationText: articleText } : {}),
      fetchedAt,
      ...(fetchedPageDate ? { fetchedPageDate } : {}),
      expiresAt: now + getGamingRagTtlMs(input.mode, patchSensitive),
      extraction: effectiveExtraction,
      ...(archiveResolution ? { archiveResolution } : {}),
      ...(structured ? { structured } : {}),
      ...(!evidenceUsed && evidenceUnits.length ? { evidenceUnits } : {}),
      ...(resolvedDocument ? { resolvedDocument } : {})
    });
    if (logContext) {
      logger.info("gaming.retrieval.source.end", {
        ...logContext,
        ...sourceLogTarget,
        sourceIndex,
        sourceCount,
        ok: true,
        cacheHit: false,
        elapsedMs: Date.now() - sourceStartedAt,
        fetchParseMs: Date.now() - sourceStartedAt,
        fetchElapsedMs: effectiveExtraction.fetchElapsedMs ?? null,
        extractionElapsedMs: effectiveExtraction.extractionElapsedMs ?? null,
        snippetChars: text.length,
        extractionStrategy: effectiveExtraction.strategy,
        selectedContainer: effectiveExtraction.selectedContainer ?? effectiveExtraction.strategy,
        extractionQualityScore: effectiveExtraction.qualityScore ?? null,
        navigationPenalty: effectiveExtraction.navigationPenalty ?? null,
        linkDensity: effectiveExtraction.linkDensity ?? null,
        extractionCandidateCount: effectiveExtraction.candidateCount ?? null,
        rawTextLength: effectiveExtraction.rawTextLength,
        cleanedTextLength: effectiveExtraction.cleanedTextLength,
        requestedGame: input.game ?? null,
        ...(archiveResolution ? { archiveResolution } : {}),
        ...structuredResultLogFields(structured?.result),
        fetchTimeoutMs
      });
    }
    return {
      candidate: candidateWithFetchedGameCorroboration(
        { ...effectiveCandidate, partialExtraction },
        input,
        untrustedEvidenceCandidate ? articleText : text,
        effectiveExtraction,
        fetchedPageDate,
        structured?.result
      ),
      text,
      fetchedAt,
      cacheHit: false,
      extraction: effectiveExtraction,
      ...(archiveResolution ? { archiveResolution } : {}),
      ...(structured ? { structured } : {}),
      ...(!evidenceUsed && evidenceUnits.length ? { evidenceUnits } : {}),
      ...(resolvedDocument ? { resolvedDocument } : {}),
      ...(sourceAssessment ? { sourceAssessment } : {})
    };
  } catch (error) {
    if (requestSignal?.aborted) {
      throw requestSignal.reason instanceof Error ? requestSignal.reason : error;
    }
    const directPayloadFallbackAllowed = !redirected && !heldAuthority(initialAuthority)
      && error instanceof GamingDocumentAcquisitionError
      && error.code === 'SOURCE_FETCH_FAILED'
      && error.acquisition.redirectCount === 0
      && ['FETCH_FAILED', 'DNS_FAILED', 'HTTP_RESPONSE_UNUSABLE'].includes(error.acquisition.subreason)
      && (error.status === undefined || error.status >= 400);
    if (
      directPayloadFallbackAllowed && urlStructuredResult
      && (
        urlStructuredResult.build
        || isStructuredGamingResourceType(urlStructuredResult.classification.type)
      )
    ) {
      let fallbackAuthority: GamingSourceAuthoritySnapshot;
      try { fallbackAuthority = await readAuthority(requestedCanonicalUrl); }
      catch { requestSignal?.throwIfAborted(); return authorityError(); }
      if (!sameGamingSourceAuthoritySnapshot(initialAuthority, fallbackAuthority) || heldAuthority(fallbackAuthority)) return authorityError();
      const text = urlStructuredResult.evidenceText || urlStructuredResult.publicSnippet;
      const extraction = structuredExtractionMetrics(urlStructuredResult);
      const fetchedAt = new Date().toISOString();
      const structured = { result: urlStructuredResult, evidenceUsed: true };
      pruneDocumentCache(now);
      documentCache.set(cacheKey, {
        authority: { gameScope: authorityGameScope, canonicalUrl: requestedCanonicalUrl, snapshot: fallbackAuthority },
        text,
        fetchedAt,
        expiresAt: now + getGamingRagTtlMs(input.mode, patchSensitive),
        extraction,
        structured
      });
      if (logContext) {
        logger.info("gaming.retrieval.source.end", {
          ...logContext,
          ...sourceLogTarget,
          sourceIndex,
          sourceCount,
          ok: true,
          cacheHit: false,
          elapsedMs: Date.now() - sourceStartedAt,
          extractionStrategy: extraction.strategy,
          requestedGame: input.game ?? null,
          ...structuredResultLogFields(urlStructuredResult),
          fallbackReason: urlStructuredResult.failureReason ?? "STRUCTURED_URL_PAYLOAD_ONLY",
          fetchTimeoutMs
        });
      }
      return {
        candidate: candidateWithFetchedGameCorroboration(
          candidate,
          input,
          text,
          extraction,
          undefined,
          urlStructuredResult
        ),
        text,
        fetchedAt,
        cacheHit: false,
        extraction,
        structured
      };
    }
    const errorCode = gamingSourceFailureCode(error);
    const timeoutPhase = readErrorString(error, "timeoutPhase");
    if (logContext) {
      logger.warn("gaming.retrieval.source.end", {
        ...logContext,
        ...sourceLogTarget,
        sourceIndex,
        sourceCount,
        ok: false,
        cacheHit: false,
        elapsedMs: Date.now() - sourceStartedAt,
        fetchParseMs: Date.now() - sourceStartedAt,
        errorCode,
        ...(timeoutPhase ? { timeoutPhase } : {}),
        fallbackReason: errorCode,
        fetchTimeoutMs
      });
    }
    return { url: sourceUrlForGamingError(sourceUrl, error), error: safeGamingSourceError(error) };
  }
}

const NAVIGATION_JUNK_PATTERN = /\b(?:advertisement|cookie settings?|privacy policy|terms of use|sign in|log in|subscribe|newsletter|menu|navigation|footer|share this|edit source|page information|table of contents|all rights reserved|fandom apps|explore properties|category directory|wiki category)\b/i;
const NAVIGATION_LABEL_PATTERN = /\b(?:home|menu|games?|news|guides?|builds?|weapons?|armor|talismans?|skills?|bosses?|locations?|quests?|walkthrough|classes?|community|forums?|wiki|categories|view all|go back|read next|follow us|related games?|popular games)\b/gi;
const NAVIGATION_JUNK_MATCH_PATTERN = /\b(?:advertisement|cookie settings?|privacy policy|terms of use|sign in|log in|subscribe|newsletter|menu|navigation|footer|share this|edit source|page information|table of contents|all rights reserved|category directory|wiki category)\b/gi;
const SOURCE_INSTRUCTION_DELIMITER_PATTERN = new RegExp(String.raw`(?:\[(?:system|developer|assistant|instructions?)\]|<(?:system|developer|assistant)>|${GAMING_MARKDOWN_ROLE_HEADING_PATTERN.source})`, 'gim');
const MODE_CONTENT_TERMS: Record<GamingMode, readonly string[]> = {
  guide: ["route", "walkthrough", "boss", "location", "beginner", "quest", "tutorial", "progress", "objective", "exploration", "mission", "mechanic"],
  build: ["build", "stats", "weapon", "armor", "skill", "rotation", "talent", "gear", "loadout", "ability", "attribute", "module"],
  meta: ["patch", "update", "nerf", "buff", "viability", "viable", "tier", "changes", "balance", "hotfix", "season", "current"]
};
const SNIPPET_LABEL_TERMS = new Set([
  ...Object.values(MODE_CONTENT_TERMS).flat(),
  "armor", "builds", "classes", "guides", "skills", "stats", "talents", "weapons"
]);
const MIN_SNIPPET_QUALITY_SCORE = 0.3;
const NON_TOPICAL_QUERY_TERMS = new Set([
  "about", "and", "best", "create", "current", "for", "from", "give", "help", "into", "latest", "look", "need", "please", "recommend", "show", "the", "use", "using", "want", "with"
]);


function clampScore(value: number): number {
  return Math.max(0, Math.min(1, value));
}

function countPatternMatches(text: string, pattern: RegExp): number {
  return text.match(pattern)?.length ?? 0;
}

function navigationDensity(text: string): number {
  const normalized = text.replace(/\s+/g, " ").trim();
  const words = normalized.match(/[a-z0-9+]+/gi) ?? [];
  if (words.length === 0) {
    return 1;
  }

  const sentences = normalized.split(/(?<=[.!?])\s+/).filter(Boolean);
  const shortLabelCount = sentences.filter((sentence) => {
    const sentenceWords = sentence.match(/[a-z0-9+]+/gi) ?? [];
    return sentenceWords.length <= 3 && countPatternMatches(sentence, NAVIGATION_LABEL_PATTERN) > 0;
  }).length;
  const navigationLabels = countPatternMatches(normalized, NAVIGATION_LABEL_PATTERN);
  const explicitJunk = countPatternMatches(normalized, NAVIGATION_JUNK_MATCH_PATTERN);
  const separators = countPatternMatches(normalized, /(?:\||›|»|→)/g);
  return clampScore(
    (navigationLabels * 0.55 + explicitJunk * 2 + separators * 0.5) / Math.max(8, words.length)
    + (sentences.length > 1 ? (shortLabelCount / sentences.length) * 0.5 : 0)
  );
}

function repeatedTextPenalty(text: string): number {
  const sentences = text
    .split(/(?<=[.!?])\s+/)
    .map((sentence) => sentence.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim())
    .filter((sentence) => sentence.length >= 20);
  if (sentences.length < 2) {
    return 0;
  }

  return Math.min(0.35, (sentences.length - new Set(sentences).size) / sentences.length);
}

function readabilityScore(text: string): number {
  const normalized = text.replace(/\s+/g, " ").trim();
  const words = normalized.match(/[a-z0-9]+/gi) ?? [];
  if (words.length === 0) {
    return 0;
  }

  const alphabeticChars = countPatternMatches(normalized, /[a-z]/gi);
  const alphabeticRatio = alphabeticChars / Math.max(1, normalized.length);
  const sentenceSignal = /[.!?]/.test(normalized) ? 0.18 : 0.08;
  const lengthSignal = Math.min(0.35, normalized.length / 900);
  const wordSignal = words.length >= 8 ? 0.18 : words.length / 50;
  return clampScore(lengthSignal + wordSignal + sentenceSignal + Math.min(0.2, alphabeticRatio * 0.3));
}

function matchedTermRatio(text: string, terms: readonly string[]): number {
  const normalizedTerms = Array.from(new Set(terms.map((term) => term.toLowerCase()).filter(Boolean))).slice(0, 12);
  if (normalizedTerms.length === 0) {
    return 0;
  }
  const textTokens = new Set(tokenize(text));
  const matches = normalizedTerms.filter((term) =>
    tokenize(term).every((token) => textTokens.has(token))
  ).length;
  return matches / normalizedTerms.length;
}

function malformedTextPenalty(text: string): number {
  if (!text) {
    return 1;
  }
  const controlChars = countPatternMatches(text, /[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffd]/g);
  const encodedBytes = countPatternMatches(text, /(?:%[0-9a-f]{2}|\\x[0-9a-f]{2})/gi);
  const symbolRuns = countPatternMatches(text, /[^\p{L}\p{N}\s.,!?;:'"()\-+]{5,}/gu);
  return clampScore((controlChars * 4 + encodedBytes + symbolRuns * 2) / Math.max(8, text.length));
}

function labelDumpDensity(text: string): number {
  const parts = text.split(/(?:\r?\n|[.!?]\s+)/).map((part) => part.trim()).filter(Boolean);
  if (parts.length < 3) {
    return 0;
  }
  const shortLabels = parts.filter((part) => (part.match(/[a-z0-9+]+/gi) ?? []).length <= 4).length;
  return shortLabels / parts.length;
}

function visibleLinkDensity(text: string): number {
  const urls = countPatternMatches(text, /https?:\/\/\S+/gi);
  const linkLabels = countPatternMatches(text, /(?:\[LINKS\]|\s->\s)/gi);
  return clampScore((urls * 3 + linkLabels * 2) / Math.max(8, (text.match(/[a-z0-9+]+/gi) ?? []).length));
}

export type GamingSnippetQuality = {
  score: number;
  passed: boolean;
  readability: number;
  queryOverlap: number;
  gameOverlap: number;
  navigationDensity: number;
  repetitionPenalty: number;
  linkDensity: number;
  malformedPenalty: number;
  instructionPenalty: number;
};

export function scoreGamingSnippetQuality(
  text: string,
  params: { queryTerms?: readonly string[]; gameTerms?: readonly string[]; mode?: GamingMode } = {}
): GamingSnippetQuality {
  const normalized = text.replace(/\s+/g, " ").trim();
  const readability = readabilityScore(normalized);
  const queryOverlap = matchedTermRatio(normalized, params.queryTerms ?? []);
  const gameOverlap = matchedTermRatio(normalized, params.gameTerms ?? []);
  const density = navigationDensity(normalized);
  const repetitionPenalty = repeatedTextPenalty(normalized);
  const linkDensity = visibleLinkDensity(normalized);
  const malformedPenalty = malformedTextPenalty(normalized);
  // Normalization and link furniture are not instructions. Reuse the acquisition
  // classifier for prose while retaining explicit role delimiters as a separate signal.
  // Retain invisible boundaries for the scanner's compact view before comparing
  // its output with the ordinary display normalization.
  const rawInstructionText = text.replace(/\[LINKS\]/gi, " ");
  const instructionText = normalizeUntrustedEvidenceText(rawInstructionText);
  const instructionPenalty = clampScore(Math.max(
    countPatternMatches(instructionText, SOURCE_INSTRUCTION_DELIMITER_PATTERN) * 0.45,
    filterGamingDocumentInstructions(rawInstructionText) !== normalizeGamingDocumentTextBlocks(rawInstructionText.normalize("NFKC")
      .replace(FRONTEND_EVIDENCE_CONTROL_CHARACTERS, (character) => character === "\n" || character === "\r" ? character : " ")) ? 0.45 : 0
  ));
  const labelsPenalty = labelDumpDensity(text);
  const modeSignal = params.mode && MODE_CONTENT_TERMS[params.mode].some((term) => normalized.toLowerCase().includes(term)) ? 0.08 : 0;
  const evidenceSignal = GAMEPLAY_CONTENT_PATTERN.test(normalized) ? 0.08 : 0;
  const words = normalized.toLowerCase().match(/[a-z0-9+]+/gi) ?? [];
  const wordCount = words.length;
  const hasSentencePunctuation = /[.!?]/.test(normalized);
  const hasProseConnector = /\b(?:a|an|and|as|at|before|by|for|from|if|in|into|of|on|or|the|then|to|when|while|with)\b/i.test(normalized);
  const proseSignal = hasSentencePunctuation || (wordCount >= 8 && hasProseConnector);
  const labelTermRatio = words.filter((word) => SNIPPET_LABEL_TERMS.has(word)).length / Math.max(1, wordCount);
  const originalWords = normalized.match(/[A-Za-z][A-Za-z0-9+_-]*/g) ?? [];
  const titleCaseRatio = originalWords.filter((word) => /^[A-Z]/.test(word)).length / Math.max(1, originalWords.length);
  const capitalizationDumpPenalty = !hasSentencePunctuation && wordCount >= 6 && titleCaseRatio >= 0.7 ? 0.5 : 0;
  const keywordDumpPenalty = hasSentencePunctuation
    ? 0
    : Math.max(clampScore((labelTermRatio - 0.25) * 1.2), capitalizationDumpPenalty);
  const score = clampScore(
    readability
    + queryOverlap * 0.26
    + gameOverlap * 0.2
    + modeSignal
    + evidenceSignal
    - density * 0.68
    - repetitionPenalty
    - linkDensity * 0.5
    - malformedPenalty
    - instructionPenalty
    - labelsPenalty * 0.22
    - keywordDumpPenalty * 0.65
  );
  return {
    score,
    passed: !isGamingCatalogMetadataOnly(normalized) && wordCount >= 4 && proseSignal && keywordDumpPenalty < 0.35 && score >= MIN_SNIPPET_QUALITY_SCORE && malformedPenalty < 0.35 && instructionPenalty < 0.35 && density < 0.62,
    readability,
    queryOverlap,
    gameOverlap,
    navigationDensity: density,
    repetitionPenalty,
    linkDensity,
    malformedPenalty,
    instructionPenalty
  };
}

function isReadableGameplayChunk(text: string): boolean {
  const normalized = text.replace(/\s+/g, " ").trim();
  if (normalized.length === 0) {
    return false;
  }

  const quality = scoreGamingSnippetQuality(normalized);
  if (!quality.passed) {
    return false;
  }

  return !(NAVIGATION_JUNK_PATTERN.test(normalized) && quality.navigationDensity >= 0.2);
}

function isRelevantGameplayChunk(
  text: string,
  candidate: GamingSourceCandidate,
  terms: readonly string[],
  input: GamingRagInput
): boolean {
  if (input.mode === 'guide') {
    const { focusTerms } = buildGamingRetrievalTerms(input);
    // A supplied document still needs topical evidence. No chronology is inferred
    // from its title, chapter order, or chunk ordinal.
    if (focusTerms.length && gamingTermCoverage(text, focusTerms) === 0) return false;
  }
  if (candidate.supplied) {
    return true;
  }
  if (candidate.discovered && candidate.gameCorroborated !== true) {
    return false;
  }

  const haystack = text.toLowerCase();
  const textTokens = new Set(tokenize(text));
  const detectedGame = normalizeGameName(input);
  const gameTerms = new Set(tokenize(detectedGame ?? ""));
  const hasGameOverlap = gameTerms.size > 0 && Array.from(gameTerms).every((term) => textTokens.has(term));
  const hasCandidateGameSignal = Boolean(detectedGame) && sourceGameOverlap(candidate, detectedGame) >= 0.8;
  const topicalTerms = terms.filter((term) =>
    tokenize(term).some((token) => !gameTerms.has(token) && !NON_TOPICAL_QUERY_TERMS.has(token))
  );
  const hasTopicalOverlap = topicalTerms.some((term) =>
    tokenize(term).every((token) => textTokens.has(token))
  );
  const hasModeSignal = MODE_CONTENT_TERMS[input.mode].some((term) => haystack.includes(term));
  const hasGenericGameplaySignal = topicalTerms.length === 0 && GAMEPLAY_CONTENT_PATTERN.test(text);
  const hasCompactCuratedFallback = candidate.sourceType === "curated"
    && text.trim().length <= 40
    && !NAVIGATION_JUNK_PATTERN.test(text);
  if (gameTerms.size > 0 && !candidate.games?.length && !hasGameOverlap && !hasCandidateGameSignal) {
    return false;
  }
  if (input.mode === "build" && topicalTerms.length > 0) {
    return hasTopicalOverlap || hasCompactCuratedFallback;
  }
  return hasTopicalOverlap || hasModeSignal || hasGenericGameplaySignal || hasCompactCuratedFallback;
}

function hashChunk(text: string): string {
  return createHash("sha256").update(text.toLowerCase().replace(/\s+/g, " ")).digest("hex");
}

function areNearDuplicateChunks(left: string, right: string): boolean {
  const normalize = (value: string): string[] => value
    .toLowerCase()
    .replace(/[^a-z0-9+]+/g, " ")
    .trim()
    .split(/\s+/)
    .filter((word) => word.length >= 3);
  const leftWords = normalize(left);
  const rightWords = normalize(right);
  if (leftWords.join(" ") === rightWords.join(" ")) {
    return true;
  }
  if (leftWords.length < 8 || rightWords.length < 8) {
    return false;
  }
  const lengthRatio = Math.min(leftWords.length, rightWords.length) / Math.max(leftWords.length, rightWords.length);
  if (lengthRatio < 0.8) {
    return false;
  }

  const leftSet = new Set(leftWords);
  const rightSet = new Set(rightWords);
  const intersectionSize = Array.from(leftSet).filter((word) => rightSet.has(word)).length;
  const unionSize = new Set([...leftSet, ...rightSet]).size;
  return unionSize > 0 && intersectionSize / unionSize >= 0.86;
}

function rankChunks(documents: GamingFetchedDocument[], terms: string[], input: GamingRagInput, patchSensitive: boolean): GamingRankedChunk[] {
  const maxChunks = getGamingRagMaxChunks();
  if (maxChunks <= 0) {
    return [];
  }

  const maxChunkChars = getGamingRagChunkChars();
  const scoredChunks: GamingRankedChunk[] = [];
  for (const document of documents) {
    const acquiredUnits = readGamingEvidenceUnits(document.evidenceUnits, document.candidate.url, document.text);
    const editionScoped = input.game ? selectGamingEditionScopedEvidence({ text: document.text,
      publicUrl: document.candidate.url, evidenceUnits: document.evidenceUnits }, { game: input.game, edition: input.edition }) : undefined;
    if (editionScoped?.status === 'conflict' || editionScoped?.status === 'unverified' && editionScoped.reasonCodes.length) continue;
    // Record applicability authorizes only those acquired facts, including at
    // the ordinary supplied-guide boundary; whole-page prose stays unscoped.
    const evidenceText = editionScoped?.status === 'verified' ? editionScoped.text : document.text;
    const units = editionScoped?.status === 'verified' ? editionScoped.units : acquiredUnits;
    const proseText = units.length ? gamingClearIntactProseText({ text: evidenceText, evidenceUnits: units,
      metrics: { truncated: document.candidate.partialExtraction === true } }) : evidenceText;
    const structural = assessGamingStructuralUsability({ units, ...input, proseText });
    const structuredClaim = units.length > 0 && structural.claimShape !== 'none';
    const independentProse = !structural.hasRelevantClaimUnit && structural.hasIndependentProseAnchors
      && proseText.length >= 120 && gamingTermCoverage(proseText, terms) >= 0.25;
    if (structuredClaim && !structural.claimSupported && !independentProse) continue;
    if (structural.hasIntactUsableUnit && document.resolvedDocument && input.game) {
      const assessedAt = new Date();
      const sourceAssessment = document.sourceAssessment ?? assessGamingClearSource({ ...input, game: input.game }, document.resolvedDocument, {
        subjectId: `live:${hashChunk(document.candidate.url)}`,
        subjectHash: gamingClearHash({ text: document.text, evidenceUnits: acquiredUnits, policyVersion: GAMING_EVIDENCE_UNIT_POLICY_VERSION }),
        actorScopeHash: gamingClearHash('request-scoped-supplied-retrieval'),
        sourcePolicy: assessGamingSourcePolicy(document.candidate.fetchUrl, input.game),
        freshness: extractGamingFreshnessMetadata(document.resolvedDocument, { game: input.game, edition: input.edition, platform: input.platform }, new Date(document.fetchedAt)),
        now: assessedAt
      });
      if (['accept', 'partial'].includes(sourceAssessment.decision)) {
        for (const unit of units) {
          if (!structural.supportingUnitIds.includes(unit.id) || unit.text.length > maxChunkChars
            || filterGamingDocumentInstructions(unit.text) !== normalizeGamingDocumentTextBlocks(unit.text.normalize('NFKC'))
            || !isRelevantGameplayChunk(unit.text, document.candidate, terms, input)) continue;
          scoredChunks.push({ candidate: document.candidate, text: unit.text, evidenceUnits: [unit], sourceAssessment,
            score: scoreCandidate(input, document.candidate, terms, patchSensitive) + gamingTermCoverage(unit.text, terms),
            hash: hashChunk(unit.text), snippetQualityScore: (sourceAssessment.dimensionScores.clarity.score ?? 0) / 5, navigationPenalty: 0 });
        }
      } else if (structuredClaim) continue;
    }
    if (document.structured?.evidenceUsed) {
      const structuredChunks = splitIntoChunks(document.text, maxChunkChars).slice(0, Math.min(3, maxChunks));
      for (const [index, chunk] of structuredChunks.entries()) {
        const safeChunk = extractReadableEvidenceText(chunk)
          || (document.candidate.untrustedCandidate ? "" : chunk.replace(/\s+/g, " ").trim());
        if (!safeChunk) {
          continue;
        }
        scoredChunks.push({
          candidate: document.candidate,
          text: safeChunk, scopedProse: proseText,
          score: scoreCandidate(input, document.candidate, terms, patchSensitive)
            + 2
            + document.structured.result.classification.confidence
            - index * 0.01,
          hash: hashChunk(safeChunk),
          snippetQualityScore: 1,
          navigationPenalty: 0,
          ...(document.sourceAssessment ? { sourceAssessment: document.sourceAssessment } : {})
        });
      }
      continue;
    }
    const rankedBefore = scoredChunks.length;
    // Every structural unit stays outside the legacy prose fallback, including
    // rejected records whose flattened words could otherwise mimic a tuple.
    for (const chunk of splitIntoChunks(scopeGamingEvidenceParagraphs(proseText, input), maxChunkChars)) {
      const safeChunk = extractReadableEvidenceText(chunk);
      if (!safeChunk || !isReadableGameplayChunk(safeChunk) || !isRelevantGameplayChunk(safeChunk, document.candidate, terms, input)) {
        continue;
      }

      const haystack = safeChunk.toLowerCase();
      const chunkTokens = new Set(tokenize(safeChunk));
      const gameTerms = tokenize(normalizeGameName(input) ?? "");
      const quality = scoreGamingSnippetQuality(safeChunk, {
        queryTerms: terms,
        gameTerms,
        mode: input.mode
      });
      if (!quality.passed) {
        continue;
      }
      const termScore = Math.min(0.7, terms.filter((term) =>
        tokenize(term).every((token) => chunkTokens.has(token))
      ).length * 0.14);
      const stateScore = input.mode === 'guide'
        ? 0.08 * gamingTermCoverage(safeChunk, buildGamingRetrievalTerms(input).contextTerms) : 0;
      const gameScore = Math.min(0.24, gameTerms.filter((term) => chunkTokens.has(term)).length * 0.08);
      const modeTermCount = MODE_CONTENT_TERMS[input.mode].filter((term) => haystack.includes(term)).length;
      const modeScore = Math.min(0.35, modeTermCount * 0.07);
      const patchScore = patchSensitive && /\b(?:patch|hotfix|version|buff|nerf|balance|adjusted|changed)\b/i.test(safeChunk) ? 0.28 : 0;
      const freshnessScore = patchSensitive
        ? (document.candidate.sourceType === "patch_notes" ? 0.2 : document.candidate.stable ? 0 : 0.07)
          + (/\b(?:updated?|published|latest|current|hotfix|version|\d{4}-\d{2}-\d{2})\b/i.test(safeChunk) ? 0.1 : 0)
        : 0;
      const buildScore = input.mode === "build" && /\b(?:build|stats?|weapon|talent|gear|rotation|loadout|ability|attribute|module)\b/i.test(safeChunk) ? 0.22 : 0;
      const guideScore = input.mode === "guide" && /\b(?:route|walkthrough|first|after|location|boss|quest|progress|objective|exploration|mission|mechanic)\b/i.test(safeChunk) ? 0.18 : 0;
      const navigationPenalty = -(quality.navigationDensity * 1.1 + quality.linkDensity * 0.45 + (NAVIGATION_JUNK_PATTERN.test(safeChunk) ? 0.35 : 0));
      const evidenceDensityScore = Math.min(0.2, quality.queryOverlap * 0.12 + quality.readability * 0.08);
      const snippetQualityScore = quality.score;
      const duplicatePenalty = scoredChunks.some((scored) =>
        scored.candidate.url !== document.candidate.url
        && (scored.hash === hashChunk(safeChunk) || areNearDuplicateChunks(scored.text, safeChunk))
      ) ? 0.45 : 0;
      scoredChunks.push({
        candidate: document.candidate,
        text: safeChunk, scopedProse: proseText,
        score: scoreCandidate(input, document.candidate, terms, patchSensitive)
          + termScore
          + stateScore
          + gameScore
          + modeScore
          + patchScore
          + freshnessScore
          + buildScore
          + guideScore
          + evidenceDensityScore
          + snippetQualityScore * 0.35
          + navigationPenalty
          - quality.repetitionPenalty
          - duplicatePenalty,
        hash: hashChunk(safeChunk),
        snippetQualityScore,
        navigationPenalty,
        ...(document.sourceAssessment ? { sourceAssessment: document.sourceAssessment } : {})
      });
    }
    // A supplied guide can answer in words that the question does not use. Shared words only rank it where a
    // reading decides what it states: when they rank nothing, the guide is read from its beginning.
    if (input.evidenceReading && document.candidate.supplied && scoredChunks.length === rankedBefore) {
      // A page that mostly offers a sign-in or a menu is no guide. Its one clean sentence is not picked out of it here.
      const readable = splitIntoChunks(proseText, maxChunkChars).map(filterGamingDocumentInstructions)
        .filter(text => !isGamingCatalogMetadataOnly(text) && isReadableGameplayChunk(text)).slice(0, maxChunks);
      for (const [index, text] of readable.entries()) scoredChunks.push({ candidate: document.candidate, text, scopedProse: proseText,
        score: scoreCandidate(input, document.candidate, terms, patchSensitive) - index * 0.01, hash: hashChunk(text),
        snippetQualityScore: 0, navigationPenalty: 0, ...(document.sourceAssessment ? { sourceAssessment: document.sourceAssessment } : {}) });
    }
  }

  const sortedChunks = scoredChunks.sort((left, right) =>
    right.score - left.score
    || left.candidate.url.localeCompare(right.candidate.url)
    || left.hash.localeCompare(right.hash)
  );
  const selectedChunks: GamingRankedChunk[] = [];
  for (const chunk of sortedChunks) {
    if (selectedChunks.some((selected) =>
      selected.candidate.url === chunk.candidate.url
      && (selected.hash === chunk.hash || !selected.evidenceUnits?.length && !chunk.evidenceUnits?.length && areNearDuplicateChunks(selected.text, chunk.text))
    )) {
      continue;
    }
    selectedChunks.push(chunk);
    if (selectedChunks.length >= maxChunks) {
      break;
    }
  }

  return selectedChunks;
}

function buildSourceNumberByUrl(sources: GamingWebSource[]): Map<string, number> {
  return new Map(sources.map((source, index) => [source.url, index + 1]));
}

function buildPublicSourcesFromChunks(
  chunks: GamingRankedChunk[],
  documents: GamingFetchedDocument[],
  terms: readonly string[],
  input: GamingRagInput,
  excludedDocumentUrls: ReadonlySet<string> = new Set(),
  rankCitableSources = false
): GamingWebSource[] {
  const sourcesByUrl = new Map<string, GamingWebSource>();
  const chunkChars = getGamingRagChunkChars();
  for (const document of documents) {
    if (!document.structured?.evidenceUsed) {
      continue;
    }
    const excluded = excludedDocumentUrls.has(document.candidate.url);
    sourcesByUrl.set(document.candidate.url, excluded
      ? document.candidate.untrustedCandidate
        ? {
            url: document.candidate.url,
            error: "Source did not match the requested game or version."
          }
        : {
            url: document.candidate.url,
            snippet: LIMITED_ARTICLE_TEXT_SNIPPET
          }
      : {
        url: document.candidate.url,
        snippet: document.structured.result.publicSnippet.slice(0, MAX_PUBLIC_SNIPPET_CHARS)
      });
  }
  const orderedCitableChunks = rankCitableSources
    ? chunks
    : documents.flatMap((document) => {
      const chunk = chunks.find((candidateChunk) => candidateChunk.candidate.url === document.candidate.url);
      return chunk ? [chunk] : [];
    });
  for (const chunk of orderedCitableChunks) {
    if (sourcesByUrl.has(chunk.candidate.url)) {
      continue;
    }
    const source = sourceFromChunk(chunk);
    if (isCitableGamingWebSource(source)) {
      sourcesByUrl.set(chunk.candidate.url, source);
    }
  }
  for (const document of documents) {
    if (sourcesByUrl.has(document.candidate.url)) {
      continue;
    }
    if (excludedDocumentUrls.has(document.candidate.url)) {
      sourcesByUrl.set(document.candidate.url, document.candidate.untrustedCandidate
        ? {
            url: document.candidate.url,
            error: "Source did not match the requested game or version."
          }
        : {
            url: document.candidate.url,
            snippet: LIMITED_ARTICLE_TEXT_SNIPPET
          });
      continue;
    }
    const hasReadableArticleText = splitIntoChunks(document.text, chunkChars).some((chunk) =>
      isReadableGameplayChunk(chunk) && isRelevantGameplayChunk(chunk, document.candidate, terms, input)
    );
    if (!hasReadableArticleText) {
      sourcesByUrl.set(document.candidate.url, {
        url: document.candidate.url,
        snippet: LIMITED_ARTICLE_TEXT_SNIPPET
      });
    }
  }

  const allSources = Array.from(sourcesByUrl.values());
  return [
    ...allSources.filter(isCitableGamingWebSource),
    ...allSources.filter((source) => !isCitableGamingWebSource(source))
  ].slice(0, getGamingRagMaxSources());
}

function buildRagContext(
  chunks: GamingRankedChunk[],
  sources: GamingWebSource[],
  retrievalQuery: string,
  maxContextChars: number,
  input: GamingRagInput
): { context: string; selectedChunkCount: number; selectedSourceUrls: Set<string>; selectedEvidence: Array<{ chunk: GamingRankedChunk; text: string }> } {
  const selectedSourceUrls = new Set<string>();
  const selectedEvidence: Array<{ chunk: GamingRankedChunk; text: string }> = [];
  let selectedChunkCount = 0;
  if (sources.length === 0) {
    return { context: "", selectedChunkCount, selectedSourceUrls, selectedEvidence };
  }

  const sourceNumberByUrl = buildSourceNumberByUrl(sources);
  const parts: string[] = [
    "[RETRIEVAL QUERY]",
    retrievalQuery || "prompt-only"
  ];

  const orderedChunks = chunks
    .map((chunk, index) => ({ chunk, index, sourceNumber: sourceNumberByUrl.get(chunk.candidate.url) ?? Number.MAX_SAFE_INTEGER }))
    .sort((left, right) => left.sourceNumber - right.sourceNumber || left.index - right.index)
    .map((entry) => entry.chunk);

  orderedChunks.forEach((chunk) => {
    const sourceNumber = sourceNumberByUrl.get(chunk.candidate.url);
    const source = sourceNumber ? sources[sourceNumber - 1] : undefined;
    if (!sourceNumber || !source || !isCitableGamingWebSource(source)) {
      return;
    }
    const domain = normalizeDomain(chunk.candidate.url);
    const evidenceText = chunk.evidenceUnits?.length ? chunk.text : extractReadableEvidenceText(chunk.text);
    if (!evidenceText) {
      return;
    }
    const freshnessNote = chunk.candidate.discovered && !chunk.candidate.stable
      ? `; Freshness: ${chunk.candidate.updatedAt ?? chunk.candidate.publishedAt ?? "date unavailable; latest status unverified"}`
      : "";
    const title = safeGamingEvidenceMetadata(chunk.candidate.title, input, 240);
    const header = [
      "", `[Source ${sourceNumber}] ${chunk.candidate.url}`,
      `${title ? `Title: ${title}; ` : ''}Domain: ${domain}; Type: ${chunk.candidate.sourceType}; Trust: ${chunk.candidate.trustScore.toFixed(2)}${freshnessNote}`,
      ...(chunk.candidate.partialExtraction ? ['Coverage: partial extraction. Use only intact selected passages; missing prerequisites are unknown.'] : []),
      ...(chunk.evidenceUnits?.map(unit => `Record: ${unit.id}; source location: ${unit.provenance.locator}; representation: ${unit.provenance.representation}; strategy: ${unit.provenance.strategy}${unit.provenance.jsonOnly ? '; JSON-only source assertion' : ''}`) ?? []),
      ...(chunk.evidenceUnits?.length ? ['The source reports this record; in-game observation, current availability and independent corroboration are not established.'] : [])
    ];
    const availableChars = maxContextChars - [...parts, ...header, ""].join("\n").length;
    // A source header alone is not evidence. Count only readable text that fits
    // the final provider context, using the existing gameplay readability test.
    let boundedEvidence = chunk.evidenceUnits?.length ? evidenceText.length <= availableChars ? evidenceText : ''
      : evidenceText.slice(0, Math.max(0, availableChars)).trim();
    if (boundedEvidence.length < evidenceText.length) {
      // A clipped qualification or prerequisite changes a claim. Keep only
      // complete fitting sentences; a header or mid-sentence prefix is not evidence.
      const sentenceEnds = [...boundedEvidence.matchAll(/[.!?](?=\s|$)/gu)];
      const lastEnd = sentenceEnds.at(-1)?.index;
      boundedEvidence = lastEnd === undefined ? '' : boundedEvidence.slice(0, lastEnd + 1).trim();
    }
    if (!boundedEvidence || !chunk.evidenceUnits?.length && !isReadableGameplayChunk(boundedEvidence)) {
      return;
    }
    parts.push(...header, boundedEvidence);
    selectedChunkCount += 1;
    selectedSourceUrls.add(chunk.candidate.url);
    selectedEvidence.push({ chunk, text: boundedEvidence });
  });

  sources.forEach((source, index) => {
    if (!source.snippet || isCitableGamingWebSource(source)) {
      return;
    }
    // Controlled extraction diagnostics remain visible without becoming evidence.
    parts.push("", `[Source ${index + 1}] ${source.url}`,
      source.snippet === LIMITED_ARTICLE_TEXT_SNIPPET ? LIMITED_ARTICLE_CONTEXT_NOTE : source.snippet);
  });

  return {
    context: parts.join("\n").slice(0, Math.max(0, maxContextChars)),
    selectedChunkCount,
    selectedSourceUrls,
    selectedEvidence
  };
}

function extractReadableEvidenceText(text: string): string {
  const safeText = filterGamingDocumentInstructions(text);
  const sentences = safeText.split(/(?<=[.!?])\s+/);
  if (!safeText || isGamingCatalogMetadataOnly(safeText)) {
    return "";
  }
  if (isReadableGameplayChunk(safeText)) {
    return safeText;
  }
  return sentences.filter(isReadableGameplayChunk).join(" ").trim();
}

function truncateSnippet(text: string): string {
  if (text.length <= MAX_PUBLIC_SNIPPET_CHARS) {
    return text;
  }
  const candidate = text.slice(0, MAX_PUBLIC_SNIPPET_CHARS - 1);
  const boundary = Math.max(candidate.lastIndexOf(". "), candidate.lastIndexOf("; "), candidate.lastIndexOf(" "));
  const truncated = boundary >= Math.floor(MAX_PUBLIC_SNIPPET_CHARS * 0.6)
    ? candidate.slice(0, boundary + (candidate.slice(boundary, boundary + 2) === ". " ? 1 : 0))
    : candidate;
  return `${truncated.trimEnd()}…`;
}

function shapePublicSnippet(text: string): string {
  const evidenceText = extractReadableEvidenceText(text);
  return evidenceText ? truncateSnippet(evidenceText) : LIMITED_ARTICLE_TEXT_SNIPPET;
}

function sourceFromChunk(chunk: GamingRankedChunk): GamingWebSource {
  return {
    url: chunk.candidate.url,
    snippet: chunk.evidenceUnits?.length ? chunk.text.length <= MAX_PUBLIC_SNIPPET_CHARS ? chunk.text
      : GAMING_LONG_RECORD_SNIPPET : shapePublicSnippet(chunk.text)
  };
}

function buildClearChecks(params: {
  retrievalEnabled: boolean;
  sourceCount: number;
  context: string;
  fallbackReason?: string;
}): GamingRagContext["clear"] {
  const contextGrounded = !params.retrievalEnabled || params.sourceCount > 0 || params.context.length === 0 || Boolean(params.fallbackReason);
  const limitedEvidence = params.context.length <= getGamingWebContextMaxChars();
  const explicitUncertainty = params.sourceCount > 0 || params.context.length === 0 || params.context.includes("inference") || params.context.includes("patch-sensitive");
  const attributableSources = params.sourceCount === 0 || /\[Source \d+\]/.test(params.context);
  const robustFallback = params.sourceCount > 0 || Boolean(params.fallbackReason) || params.context.length === 0;
  const passed = contextGrounded && limitedEvidence && explicitUncertainty && attributableSources && robustFallback;
  return {
    contextGrounded,
    limitedEvidence,
    explicitUncertainty,
    attributableSources,
    robustFallback,
    passed
  };
}

function sourceDomainsFromSources(sources: GamingWebSource[]): string[] {
  return Array.from(new Set(sources.map((source) => normalizeDomain(source.url)).filter(Boolean)));
}

function retrievalReasonFor(input: GamingRagInput, game: string | undefined, suppliedSourceCount: number, patchSensitive: boolean): string {
  if (suppliedSourceCount > 0) {
    return "supplied_sources";
  }
  if (patchSensitive) {
    return "patch_or_meta_sensitive";
  }
  if (game) {
    return "game_detected_source_catalog";
  }
  return "no_supported_source_candidates";
}

function hasExplicitDiscoveryLanguage(prompt: string): boolean {
  return /\b(?:find|look\s+up|search|latest|current|this\s+patch|right\s+now|today)\b/i.test(prompt);
}

function discoveryTriggerReason(params: {
  input: GamingRagInput;
  initialCandidateCount: number;
  suppliedSourceCount: number;
  initialDocumentCount: number;
  patchSensitive: boolean;
}): GamingDiscoveryReason {
  if (params.suppliedSourceCount > 0 && params.initialDocumentCount === 0) {
    return "DISCOVERY_SUPPLIED_SOURCE_FAILED";
  }
  if (params.initialCandidateCount === 0) {
    return "DISCOVERY_NO_SOURCE_CANDIDATES";
  }
  if (params.initialDocumentCount === 0) {
    return "DISCOVERY_CURATED_SOURCE_UNAVAILABLE";
  }
  if (hasExplicitDiscoveryLanguage(params.input.prompt)) {
    return "DISCOVERY_EXPLICIT_CURRENT_LOOKUP";
  }
  if (params.patchSensitive) {
    return "DISCOVERY_PATCH_SENSITIVE";
  }
  return "DISCOVERY_EVIDENCE_BELOW_THRESHOLD";
}

function hasSufficientGamingEvidence(
  chunks: readonly GamingRankedChunk[],
  sources: readonly GamingWebSource[],
  patchSensitive: boolean,
  requestedVersions: readonly string[] = []
): boolean {
  const citableUrls = new Set(sources.filter(isCitableGamingWebSource).map((source) => source.url));
  const minimumQuality = getGamingDiscoveryMinEvidenceQuality();
  const eligibleChunks = chunks.filter((chunk) =>
    citableUrls.has(chunk.candidate.url) && chunk.snippetQualityScore >= minimumQuality
  );
  if (!patchSensitive) {
    return eligibleChunks.length > 0;
  }
  if (requestedVersions.length > 0) {
    return requestedVersions.every((version) =>
      eligibleChunks.some((chunk) => textContainsExactGamingVersion(chunk.text, version))
    );
  }
  return eligibleChunks.some((chunk) => {
    const sourceDate = chunk.candidate.updatedAt ?? chunk.candidate.publishedAt;
    return sourceDate ? isRecentGamingEvidenceDate(sourceDate) : false;
  });
}

function emptyRagContext(params: {
  enabled: boolean;
  reason: string;
  query: string;
  startedAt: number;
  gameDetection: GamingGameDetection;
  sources?: GamingWebSource[];
  rankingStartedAt?: number;
  fallbackReason?: GamingFallbackReason;
}): GamingRagContext {
  const sources = params.sources ?? [];
  const clear = buildClearChecks({
    retrievalEnabled: params.enabled,
    sourceCount: 0,
    context: "",
    fallbackReason: params.fallbackReason
  });
  return {
    context: "",
    sources,
    retrievedSourceCount: 0,
    fetchedSuppliedSourceCount: 0,
    selectedChunkCount: 0,
    publicSourceCount: sources.length,
    omittedSourceCount: 0,
    retrievalEnabled: params.enabled,
    retrievalReason: params.reason,
    retrievalQuery: params.query,
    sourceDomains: [],
    cacheHit: false,
    retrievalElapsedMs: Date.now() - params.startedAt,
    rankingElapsedMs: params.rankingStartedAt ? Date.now() - params.rankingStartedAt : 0,
    ...(params.gameDetection.game ? { detectedGame: params.gameDetection.game } : {}),
    gameDetectionConfidence: params.gameDetection.confidence,
    gameDetectionSource: params.gameDetection.source,
    currentEvidenceAvailable: false,
    discoveryEnabled: false,
    discoveryTriggered: false,
    discoveryReason: "DISCOVERY_DISABLED",
    searchResultCount: 0,
    candidateCount: 0,
    rejectedCandidateCount: 0,
    fetchedCandidateCount: 0,
    acceptedSourceCount: 0,
    suppliedCandidateCount: 0,
    acceptedSuppliedSourceCount: 0,
    acceptedSuppliedSourceUrls: [],
    rejectedSuppliedCandidateCount: 0,
    discoveryCacheHit: false,
    discoveryElapsedMs: 0,
    candidateRankingElapsedMs: 0,
    ...(params.fallbackReason ? { fallbackReason: params.fallbackReason } : {}),
    clear
  };
}

export function clearGamingRagCache(): void {
  documentCache.clear();
  clearGamingBuildResourceCache();
  clearGamingDiscoveryCache();
}

/** Acquire and select bounded gameplay evidence using the existing source and
 * discovery budgets. Supplied URLs and admitted acquisition attempts remain
 * excluded from subsequent discovery; acquired text still requires validation.
 */
export async function buildGamingRagContext(
  input: GamingRagInput,
  logContext?: GamingWebContextLogContext,
  requestSignal?: AbortSignal
): Promise<GamingRagContext> {
  const retrievalStartedAt = Date.now();
  const requestedGuideUrls = collectGamingGuideUrls(input)
    .filter((url): url is string => typeof url === "string" && url.trim().length > 0);
  const suppliedSourceCount = requestedGuideUrls.length;
  const initialGameDetection = detectGameFromRagInput(input);
  const game = initialGameDetection.game;
  const terms = extractTopicTerms(input, game);
  const patchSensitive = isGamingFreshnessSensitive(input);
  const rejectedUntrustedSources = Array.from(new Map(requestedGuideUrls.flatMap((url) => {
    const sanitized = sanitizeSuppliedCandidateUrl(url, patchSensitive);
    if (!sanitized.rejected && sanitized.url) {
      return [];
    }
    const error = !isFetchableGuideUrl(url)
      ? "Malformed or unsupported source URL."
      : "Source URL was rejected by evidence policy.";
    return [["invalid-source", {
      url: "invalid-source",
      error
    }] as const];
  })).values());
  const validSuppliedSourceCount = requestedGuideUrls.filter((url) => {
    const sanitized = sanitizeSuppliedCandidateUrl(url, patchSensitive);
    return !sanitized.rejected && Boolean(sanitized.url);
  }).length;
  const rejectedUntrustedSourceCount = new Set(requestedGuideUrls
    .filter((url) => sanitizeSuppliedCandidateUrl(url, patchSensitive).rejected)
    .map((url) => url.trim()))
    .size;
  const requestedVersions = Array.from(new Set([
    ...(input.requestedVersion ? [input.requestedVersion] : []),
    ...extractExplicitGamingVersions({ prompt: input.prompt, game })
  ]));
  const retrievalQuery = buildRetrievalQuery(input, game, terms);
  const retrievalEnabled = getGamingRagEnabled();
  const discoveryEnabled = retrievalEnabled && getGamingDiscoveryEnabled();
  const retrievalReason = retrievalEnabled
    ? retrievalReasonFor(input, game, suppliedSourceCount, patchSensitive)
    : "disabled";

  if (!retrievalEnabled) {
    return emptyRagContext({
      enabled: false,
      reason: retrievalReason,
      query: retrievalQuery,
      startedAt: retrievalStartedAt,
      gameDetection: initialGameDetection
    });
  }

  const maxContextChars = getGamingWebContextMaxChars();
  const maxSources = getGamingRagMaxSources();
  const maxChunks = getGamingRagMaxChunks();
  const fetchTimeoutMs = getGamingWebContextFetchTimeoutMs();
  const availableCandidates = buildSourceCandidates(input, game);
  const suppliedCandidates = selectCandidates(
    input,
    availableCandidates.filter((candidate) => candidate.supplied),
    terms,
    patchSensitive
  );
  const curatedCandidates = selectCandidates(
    input,
    availableCandidates.filter((candidate) => !candidate.supplied),
    terms,
    patchSensitive
  );
  const suppliedCandidateCount = suppliedCandidates.length + rejectedUntrustedSourceCount;
  const potentialCandidates = [...suppliedCandidates, ...curatedCandidates];
  let candidates = [...suppliedCandidates];

  if (logContext) {
    logger.info("gaming.retrieval.start", {
      ...logContext,
      ...(game ? { game, detectedGame: game } : {}),
      gameDetectionConfidence: initialGameDetection.confidence,
      gameDetectionSource: initialGameDetection.source,
      retrievalEnabled,
      discoveryEnabled,
      discoveryTriggered: false,
      discoveryReason: discoveryEnabled ? "DISCOVERY_PENDING_EVIDENCE" : "DISCOVERY_DISABLED",
      retrievalReason,
      retrievalQueryTermCount: terms.length,
      requestedSourceCount: suppliedSourceCount,
      sourceCount: potentialCandidates.length,
      suppliedCandidateCount,
      curatedCandidateCount: curatedCandidates.length,
      sourceDomains: Array.from(new Set(potentialCandidates.map((candidate) => normalizeDomain(candidate.url)).filter(Boolean))),
      cacheHit: false,
      maxSources,
      maxChunks,
      maxContextChars,
      fetchTimeoutMs
    });
  }

  const attemptedAcquisitionUrls = new Set<string>();
  const fetchCandidateBatch = (batch: GamingSourceCandidate[]): Promise<Array<GamingFetchedDocument | GamingWebSource>> => Promise.all(
    batch.map((candidate, index) =>
      fetchGamingRagDocument(
        candidate,
        input,
        patchSensitive,
        Array.from(new Set([...terms, ...MODE_CONTENT_TERMS[input.mode]])),
        maxContextChars,
        fetchTimeoutMs,
        logContext,
        index + 1,
        batch.length,
        requestSignal,
        attemptedAcquisitionUrls
      )
    )
  );

  const suppliedFetchResults = await fetchCandidateBatch(suppliedCandidates);
  let documents = suppliedFetchResults.filter((result): result is GamingFetchedDocument => "text" in result);
  let errorSources = [
    ...rejectedUntrustedSources,
    ...suppliedFetchResults.filter((result): result is GamingWebSource => !("text" in result))
  ];
  if (suppliedSourceCount > 0 && validSuppliedSourceCount === 0 && rejectedUntrustedSources.length === 0) {
    errorSources = [...errorSources, { url: "invalid-source", error: "Malformed or unsupported source URL." }];
  }

  const suppliedConflictingDocumentUrls = collectConflictingDocumentUrls(documents, initialGameDetection.game);
  const suppliedRankableDocuments = documents.filter((document) =>
    !suppliedConflictingDocumentUrls.has(document.candidate.url)
  );
  const suppliedChunks = rankChunks(suppliedRankableDocuments, terms, input, patchSensitive);
  const suppliedSources = buildPublicSourcesFromChunks(
    suppliedChunks,
    documents,
    terms,
    input,
    suppliedConflictingDocumentUrls
  );
  const suppliedEvidenceSufficient = hasSufficientGamingEvidence(
    suppliedChunks,
    suppliedSources,
    patchSensitive,
    requestedVersions
  );
  if (!suppliedEvidenceSufficient && curatedCandidates.length > 0) {
    const curatedFetchResults = await fetchCandidateBatch(curatedCandidates);
    candidates = [...candidates, ...curatedCandidates];
    documents = [
      ...documents,
      ...curatedFetchResults.filter((result): result is GamingFetchedDocument => "text" in result)
    ];
    errorSources = [
      ...errorSources,
      ...curatedFetchResults.filter((result): result is GamingWebSource => !("text" in result))
    ];
  }

  const initialConflictingDocumentUrls = collectConflictingDocumentUrls(documents, initialGameDetection.game);
  const initialRankableDocuments = documents.filter((document) => !initialConflictingDocumentUrls.has(document.candidate.url));
  const initialChunks = rankChunks(initialRankableDocuments, terms, input, patchSensitive);
  const initialSources = buildPublicSourcesFromChunks(
    initialChunks,
    documents,
    terms,
    input,
    initialConflictingDocumentUrls
  );
  const initialEvidenceSufficient = hasSufficientGamingEvidence(
    initialChunks,
    initialSources,
    patchSensitive,
    requestedVersions
  );

  let discoveryTriggered = false;
  let discoveryReason: GamingDiscoveryReason = discoveryEnabled ? "DISCOVERY_NOT_NEEDED" : "DISCOVERY_DISABLED";
  let searchProvider: string | undefined;
  let searchQueryHash: string | undefined;
  let searchResultCount = 0;
  let candidateCount = 0;
  let rejectedCandidateCount = 0;
  let fetchedCandidateCount = 0;
  let discoveryCacheHit = false;
  let discoveryElapsedMs = 0;
  let candidateRankingElapsedMs = 0;
  let discoveryFailureReason: GamingDiscoveryFailureReason | undefined;
  const discoveredCandidateUrls = new Set<string>();

  if (discoveryEnabled && !game) {
    discoveryReason = "DISCOVERY_MISSING_GAME";
  } else if (discoveryEnabled && !initialEvidenceSufficient && game) {
    discoveryTriggered = true;
    discoveryReason = discoveryTriggerReason({
      input,
      initialCandidateCount: candidates.length,
      suppliedSourceCount,
      initialDocumentCount: documents.length,
      patchSensitive
    });
    const discoveryStartedAt = Date.now();
    if (logContext) {
      logger.info("gaming.discovery.start", {
        ...logContext,
        game,
        detectedGame: game,
        gameDetectionConfidence: initialGameDetection.confidence,
        discoveryEnabled,
        discoveryTriggered,
        discoveryReason
      });
    }
    const attemptedSourceUrls = Array.from(new Set([...candidates.map(candidate => candidate.fetchUrl),
      ...documents.map(document => document.candidate.fetchUrl), ...attemptedAcquisitionUrls]));
    const discoveryResult = await discoverGamingSources({
      prompt: input.prompt,
      currentArea: input.currentArea, class: input.class, constraints: input.constraints,
      edition: input.edition, platform: input.platform, requestedVersion: input.requestedVersion,
      game,
      mode: input.mode,
      patchSensitive,
      excludedUrls: attemptedSourceUrls,
      ...(requestSignal ? { signal: requestSignal } : {})
    });
    searchProvider = discoveryResult.searchProvider;
    searchQueryHash = discoveryResult.searchQueryHash;
    searchResultCount = discoveryResult.searchResultCount;
    candidateCount = discoveryResult.candidateCount;
    rejectedCandidateCount = discoveryResult.rejectedCandidateCount;
    discoveryCacheHit = discoveryResult.discoveryCacheHit;
    candidateRankingElapsedMs = discoveryResult.candidateRankingElapsedMs;
    discoveryFailureReason = discoveryResult.discoveryFailureReason;

    const existingCandidateUrls = new Set(attemptedSourceUrls.map(gamingSourceDedupeKey));
    const discoveredCandidatesBeforeDedupe = discoveryResult.candidates.map((result) =>
      makeDiscoveredSourceCandidate(result, input)
    );
    const discoveryCandidates = discoveredCandidatesBeforeDedupe.filter((candidate) =>
      !existingCandidateUrls.has(gamingSourceDedupeKey(candidate.fetchUrl))
    );
    rejectedCandidateCount += discoveredCandidatesBeforeDedupe.length - discoveryCandidates.length;
    for (const candidate of discoveryCandidates) {
      discoveredCandidateUrls.add(candidate.url);
    }
    const remainingDiscoveryBudgetMs = getGamingDiscoveryBudgetMs() - (Date.now() - discoveryStartedAt);
    if (discoveryCandidates.length > 0 && remainingDiscoveryBudgetMs > 0) {
      fetchedCandidateCount = discoveryCandidates.length;
      const discoveryFetchTimeoutMs = Math.max(1, Math.min(fetchTimeoutMs, remainingDiscoveryBudgetMs));
      const discoveredFetchResults = await Promise.all(
        discoveryCandidates.map((candidate, index) =>
          fetchGamingRagDocument(
            candidate,
            input,
            patchSensitive,
            Array.from(new Set([...terms, ...MODE_CONTENT_TERMS[input.mode]])),
            maxContextChars,
            discoveryFetchTimeoutMs,
            logContext,
            index + 1,
            discoveryCandidates.length,
            requestSignal,
            attemptedAcquisitionUrls
          )
        )
      );
      documents = [
        ...documents,
        ...discoveredFetchResults.filter((result): result is GamingFetchedDocument => "text" in result)
      ];
      errorSources = [
        ...errorSources,
        ...discoveredFetchResults.filter((result): result is GamingWebSource => !("text" in result))
      ];
      if (!discoveredFetchResults.some((result) => "text" in result)) {
        discoveryFailureReason = "DISCOVERY_FETCH_FAILED";
      }
    } else if (discoveryCandidates.length > 0) {
      discoveryFailureReason = "DISCOVERY_BUDGET_EXHAUSTED";
    }
    discoveryElapsedMs = Date.now() - discoveryStartedAt;
    if (logContext) {
      logger.info("gaming.discovery.end", {
        ...logContext,
        game,
        detectedGame: game,
        gameDetectionConfidence: initialGameDetection.confidence,
        discoveryEnabled,
        discoveryTriggered,
        discoveryReason,
        ...(searchProvider ? { searchProvider } : {}),
        ...(searchQueryHash ? { searchQueryHash } : {}),
        searchResultCount,
        candidateCount,
        rejectedCandidateCount,
        fetchedCandidateCount,
        discoveryCacheHit,
        discoveryElapsedMs,
        candidateRankingElapsedMs,
        ...(discoveryFailureReason ? { discoveryFailureReason } : {})
      });
    }
  }

  const timedOut = errorSources.some((source) => source.error?.toLowerCase().includes("timed out"));
  const effectiveGameDetection = detectGameFromFetchedDocuments(initialGameDetection, documents);
  const conflictingDocumentUrls = collectConflictingDocumentUrls(documents, initialGameDetection.game);
  const rankableDocuments = documents.filter((document) => !conflictingDocumentUrls.has(document.candidate.url));
  const effectiveInput: GamingRagInput = effectiveGameDetection.game
    ? { ...input, game: effectiveGameDetection.game }
    : input;
  const effectiveTerms = extractTopicTerms(effectiveInput, effectiveGameDetection.game);
  const effectiveRetrievalQuery = buildRetrievalQuery(effectiveInput, effectiveGameDetection.game, effectiveTerms);
  const rankingStartedAt = Date.now();
  const chunks = rankChunks(rankableDocuments, effectiveTerms, effectiveInput, patchSensitive);
  const rankedSources = buildPublicSourcesFromChunks(
    chunks,
    documents,
    effectiveTerms,
    effectiveInput,
    conflictingDocumentUrls,
    discoveryTriggered
  );
  const publicSourceLimit = Math.min(getGamingRagMaxSources(), MAX_PUBLIC_GAMING_SOURCES);
  const publicErrorSources = errorSources
    .filter((source) => !discoveredCandidateUrls.has(source.url))
    .filter((errorSource) =>
      !rankedSources.some((source) => source.url === errorSource.url)
    );
  const reservedErrorSourceCount = publicErrorSources.length > 0
    ? Math.min(publicErrorSources.length, publicSourceLimit, rankedSources.length > 0 ? 1 : publicSourceLimit)
    : 0;
  let retainedSources = rankedSources.slice(0, Math.max(0, publicSourceLimit - reservedErrorSourceCount));
  let renderedContext = buildRagContext(chunks, retainedSources, effectiveRetrievalQuery, maxContextChars, effectiveInput);
  // Preserve metadata-only placeholders, while citations require evidence that
  // actually survived the provider-context budget. Re-render to align numbering.
  retainedSources = retainedSources.filter((source) =>
    !isCitableGamingWebSource(source) || renderedContext.selectedSourceUrls.has(source.url)
  );
  renderedContext = buildRagContext(chunks, retainedSources, effectiveRetrievalQuery, maxContextChars, effectiveInput);
  const returnedSources = [
    ...retainedSources,
    ...publicErrorSources.slice(0, reservedErrorSourceCount)
  ];
  const context = renderedContext.context;
  const rankingElapsedMs = Date.now() - rankingStartedAt;
  const sourceDomains = sourceDomainsFromSources(returnedSources);
  const cacheHit = documents.some((document) => document.cacheHit);
  const fallbackReason = documents.length === 0 && timedOut ? "INTAKE_RETRIEVAL_TIMEOUT" : undefined;
  const retrievedSourceCount = documents.length;
  const fetchedSuppliedSourceCount = documents.filter((document) => document.candidate.supplied).length;
  const selectedChunkCount = renderedContext.selectedChunkCount;
  const clearKnowledge: GamingStoredKnowledgeContext = { context, sources: [], evidence: [] };
  for (const source of retainedSources.filter(isCitableGamingWebSource)) {
    const document = documents.find(item => item.candidate.url === source.url);
    if (!document) continue;
    const sourceId = `live:${hashChunk(source.url)}`;
    const revisionId = `live:${document.evidenceUnits?.length ? gamingClearHash({ text: document.text,
      evidenceUnits: document.evidenceUnits, policyVersion: GAMING_EVIDENCE_UNIT_POLICY_VERSION }) : hashChunk(document.text)}`;
    const reliableGame = detectReliableDocumentGame(document) ?? detectGameFromDocumentIntro(document, effectiveInput.game)
      ?? (document.candidate.gameCorroborated ? effectiveInput.game : undefined)
      ?? (!document.candidate.untrustedCandidate ? document.candidate.games?.[0] : undefined);
    const metadata = effectiveInput.game ? extractGamingFreshnessMetadata({ publicUrl: source.url,
      canonicalUrl: document.candidate.fetchUrl, text: document.text,
      evidenceUnits: document.evidenceUnits,
      metadata: { ...document.resolvedDocument?.metadata,
        title: document.extraction.documentTitle, headings: document.extraction.headingText } },
      { game: effectiveInput.game, edition: effectiveInput.edition, platform: effectiveInput.platform }, new Date(document.fetchedAt)) : undefined;
    const sourceAssessment = renderedContext.selectedEvidence.find(item => item.chunk.candidate.url === source.url && item.chunk.sourceAssessment)?.chunk.sourceAssessment;
    clearKnowledge.sources.push({ sourceId, url: source.url, snippet: source.snippet ?? '',
      ...(sourceAssessment ? { clearSourceAssessment: sourceAssessment } : {}),
      sourceType: document.candidate.sourceType, origin: 'live', fetchedAt: document.fetchedAt,
      scopeLines: gamingSourceScopeLines({ text: document.text,
        metadata: { title: document.extraction.documentTitle, headings: document.extraction.headingText } }),
      ...(reliableGame ? { game: reliableGame } : {}),
      ...(metadata ? { freshnessMetadata: { ...metadata, id: sourceId, partialExtraction: document.candidate.partialExtraction === true } } : {}) });
    for (const item of renderedContext.selectedEvidence.filter(item => item.chunk.candidate.url === source.url)) {
      const selected = { sourceId, revisionId, recordId: `live:${hashChunk(item.text)}`,
        recordType: effectiveInput.mode, publicUrl: source.url, text: item.text,
        ...(item.chunk.evidenceUnits?.length ? { evidenceUnits: item.chunk.evidenceUnits } : {}),
        lexicalScore: item.chunk.score, combinedScore: item.chunk.score, provenance: { fetchedAt: document.fetchedAt } };
      clearKnowledge.evidence!.push({ ...selected,
        judgeSpan: gamingExcerptJudgeSpan(selected, item.chunk.scopedProse ?? '', effectiveInput, document.candidate.partialExtraction) });
    }
  }
  const acceptedSourceCount = retainedSources.filter((source) =>
    documents.some(document => document.candidate.discovered && document.candidate.url === source.url) && isCitableGamingWebSource(source)
  ).length;
  const suppliedCandidateUrls = new Set(documents.filter(document => document.candidate.supplied).map(document => document.candidate.url));
  const acceptedSuppliedSourceUrls = retainedSources.filter((source) =>
    suppliedCandidateUrls.has(source.url) && isCitableGamingWebSource(source)
  ).map(source => source.url);
  const acceptedSuppliedSourceCount = acceptedSuppliedSourceUrls.length;
  const rejectedSuppliedCandidateCount = Math.max(
    0,
    suppliedCandidateCount - acceptedSuppliedSourceCount
  );
  if (discoveryTriggered && fetchedCandidateCount > 0 && acceptedSourceCount === 0 && !discoveryFailureReason) {
    discoveryFailureReason = "DISCOVERY_LOW_QUALITY";
  }
  const returnedPublicSourceCount = returnedSources.length;
  const omittedSourceCount = Math.max(0, chunks.length - retainedSources.length);
  const currentEvidenceAvailable = hasSufficientGamingEvidence(
    chunks,
    retainedSources,
    true,
    requestedVersions
  );
  const clear = buildClearChecks({
    retrievalEnabled,
    sourceCount: retainedSources.length,
    context,
    fallbackReason
  });

  if (logContext) {
    for (const document of documents) {
      const selectedChunk = chunks.find((chunk) => chunk.candidate.url === document.candidate.url);
      const publicSource = retainedSources.find((source) => source.url === document.candidate.url);
      logger.info("gaming.retrieval.source.selection", {
        ...logContext,
        ...(effectiveGameDetection.game ? { game: effectiveGameDetection.game, detectedGame: effectiveGameDetection.game } : {}),
        gameDetectionConfidence: effectiveGameDetection.confidence,
        gameDetectionSource: effectiveGameDetection.source,
        requestedGame: input.game ?? null,
        discoveredSource: document.candidate.discovered === true,
        ...(document.candidate.searchProvider ? { searchProvider: document.candidate.searchProvider } : {}),
        ...buildSafeSourceLogTarget(document.candidate.url),
        cacheHit: document.cacheHit,
        extractionStrategy: document.extraction.strategy,
        selectedContainer: document.extraction.selectedContainer ?? document.extraction.strategy,
        extractionQualityScore: document.extraction.qualityScore ?? null,
        extractionNavigationPenalty: document.extraction.navigationPenalty ?? null,
        extractionLinkDensity: document.extraction.linkDensity ?? null,
        extractionCandidateCount: document.extraction.candidateCount ?? null,
        rawTextLength: document.extraction.rawTextLength,
        cleanedTextLength: document.extraction.cleanedTextLength,
        structuredEvidenceUsed: document.structured?.evidenceUsed ?? false,
        ...structuredResultLogFields(document.structured?.result),
        fetchElapsedMs: document.extraction.fetchElapsedMs ?? null,
        extractionElapsedMs: document.extraction.extractionElapsedMs ?? null,
        chunkCount: splitIntoChunks(document.text, getGamingRagChunkChars()).length,
        selectedChunkScore: selectedChunk ? Number(selectedChunk.score.toFixed(4)) : null,
        snippetQualityScore: selectedChunk ? Number(selectedChunk.snippetQualityScore.toFixed(4)) : null,
        navigationPenalty: selectedChunk ? Number(selectedChunk.navigationPenalty.toFixed(4)) : null,
        fallbackSnippetUsed: publicSource?.snippet === LIMITED_ARTICLE_TEXT_SNIPPET,
        ...(publicSource?.snippet === LIMITED_ARTICLE_TEXT_SNIPPET
          ? {
            fallbackReason: conflictingDocumentUrls.has(document.candidate.url)
              ? "GAME_METADATA_CONFLICT"
              : "READABLE_ARTICLE_TEXT_LIMITED"
          }
          : {}),
        retrievalElapsedMs: Date.now() - retrievalStartedAt
      });
    }

    logger.info("gaming.retrieval.end", {
      ...logContext,
      ...(effectiveGameDetection.game ? { game: effectiveGameDetection.game, detectedGame: effectiveGameDetection.game } : {}),
      ...(input.mode === 'guide' ? { retrievalPolicyVersion: GAMING_RETRIEVAL_POLICY_VERSION,
        effectiveSpoilerMode: input.spoilerMode ?? 'none' } : {}),
      gameDetectionConfidence: effectiveGameDetection.confidence,
      gameDetectionSource: effectiveGameDetection.source,
      retrievalEnabled,
      retrievalReason,
      discoveryEnabled,
      discoveryTriggered,
      discoveryReason,
      ...(searchProvider ? { searchProvider } : {}),
      ...(searchQueryHash ? { searchQueryHash } : {}),
      searchResultCount,
      candidateCount,
      rejectedCandidateCount,
      fetchedCandidateCount,
      acceptedSourceCount,
      suppliedCandidateCount,
      acceptedSuppliedSourceCount,
      rejectedSuppliedCandidateCount,
      discoveryCacheHit,
      discoveryElapsedMs,
      candidateRankingElapsedMs,
      ...(discoveryFailureReason ? { discoveryFailureReason } : {}),
      retrievalQueryTermCount: effectiveTerms.length,
      sourceCount: returnedSources.length,
      retrievedSourceCount,
      fetchedSuppliedSourceCount,
      selectedChunkCount,
      publicSourceCount: returnedPublicSourceCount,
      omittedSourceCount,
      sourceDomains,
      cacheHit,
      retrievalElapsedMs: Date.now() - retrievalStartedAt,
      rankingElapsedMs,
      usableSourceCount: retainedSources.filter(isCitableGamingWebSource).length,
      failedSourceCount: errorSources.length,
      contextChars: context.length,
      chunkCount: chunks.length,
      maxSources,
      maxChunks,
      maxContextChars,
      fetchTimeoutMs,
      clearPassed: clear.passed,
      ...(fallbackReason ? { fallbackReason, timeoutPhase: "retrieval" } : {})
    });
  }

  return {
    context,
    sources: returnedSources,
    clearKnowledge,
    retrievedSourceCount,
    fetchedSuppliedSourceCount,
    selectedChunkCount,
    publicSourceCount: returnedPublicSourceCount,
    omittedSourceCount: retainedSources.length > 0 ? omittedSourceCount : 0,
    retrievalEnabled,
    retrievalReason,
    retrievalQuery: effectiveRetrievalQuery,
    sourceDomains,
    cacheHit,
    retrievalElapsedMs: Date.now() - retrievalStartedAt,
    rankingElapsedMs,
    ...(effectiveGameDetection.game ? { detectedGame: effectiveGameDetection.game } : {}),
    gameDetectionConfidence: effectiveGameDetection.confidence,
    gameDetectionSource: effectiveGameDetection.source,
    currentEvidenceAvailable,
    discoveryEnabled,
    discoveryTriggered,
    discoveryReason,
    ...(searchProvider ? { searchProvider } : {}),
    ...(searchQueryHash ? { searchQueryHash } : {}),
    searchResultCount,
    candidateCount,
    rejectedCandidateCount,
    fetchedCandidateCount,
    acceptedSourceCount,
    suppliedCandidateCount,
    acceptedSuppliedSourceCount,
    acceptedSuppliedSourceUrls,
    rejectedSuppliedCandidateCount,
    discoveryCacheHit,
    discoveryElapsedMs,
    candidateRankingElapsedMs,
    ...(discoveryFailureReason ? { discoveryFailureReason } : {}),
    ...(fallbackReason ? { fallbackReason } : {}),
    clear
  };
}
