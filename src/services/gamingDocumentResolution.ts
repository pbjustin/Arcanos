import {
  GamingDocumentAcquisitionError, GAMING_DOCUMENT_ACQUISITION_POLICY_VERSION, GAMING_DOCUMENT_ACQUISITION_LIMITS,
  isGamingDocumentRedirectStatus,
  requireGamingHttpsSourceAdmission, resolveGamingDocumentRedirect, type GamingDocumentAcquisition
} from "@shared/gaming/gamingSourceAcquisitionCore.js";
export { GamingDocumentAcquisitionError, GAMING_DOCUMENT_ACQUISITION_POLICY_VERSION, GAMING_DOCUMENT_ACQUISITION_LIMITS }
  from "@shared/gaming/gamingSourceAcquisitionCore.js";
export type { GamingDocumentAcquisition } from "@shared/gaming/gamingSourceAcquisitionCore.js";
import { createHash } from "node:crypto";
import { getEnv } from "@platform/runtime/env.js";
import * as webFetcher from "@shared/webFetcher.js";
import {
  type FetchAndCleanExtractionMetrics,
  type FetchAndCleanOptions,
  type FetchAndCleanRawDocument
} from "@shared/webFetcher.js";
import {
  GAMING_BUILD_RESOURCE_HARD_LIMITS,
  classifyGamingResource,
  inspectGamingBuildResourceSourceUse,
  prepareGamingResourceUrl
} from "@services/gamingBuildResources.js";
import {
  GAMING_ARCHIVE_RESOLVER_VERSION,
  recognizeGamingArchiveItem,
  resolveGamingArchiveResource,
  type GamingArchiveResolutionTelemetry
} from "@services/gamingArchiveResources.js";
import { filterGamingDocumentInstructionLine, filterGamingDocumentInstructions, gamingDocumentFetchOptions } from "@services/gamingDocumentExtraction.js";
import { projectGamingDocumentText } from "@shared/gaming/gamingDocumentProjectionCore.js";
import { gamingArticleContinuationIsRetained, normalizeGamingDocumentInstructionCharacters,
  normalizeGamingDocumentTextBlocks } from '@shared/gaming/gamingDocumentTextNormalization.js';
import { detectGamingRegistryAlias, GAMING_GAME_REGISTRY, gamingApplicabilityAssertionContext, gamingApplicabilityAssertionText,
  normalizeGamingRegistryIdentity, readGamingRegistryEditionScope } from '@shared/gaming/gamingGameRegistry.js';
import { detectGamingDocumentGame } from '@shared/gaming/gamingDocumentIngestionCore.js';
import { classifyGamingEditionRequirements, gamingPrimarySourceDeclarationPattern } from '@shared/gaming/gamingStructuralEvidence.js';
import { gamingAcquiredGameDeclarationPattern, hasStandaloneGamingArticleAssertion } from '@shared/gaming/gamingGameDeclaration.js';
import { sanitizeGamingDiscoveryCandidateUrl, sanitizeGamingStructuredDocumentUrl } from "@services/gamingSourceDiscovery.js";
import type { GamingEvidenceUnit, GamingStructureDiagnostics } from '@shared/gaming/gamingEvidenceUnits.js';
import { extractGamingDocumentEvidence } from './gamingDocumentEvidence.js';
import { isGamingArticlePlatformUnit } from './gamingHtmlEvidence.js';
import { extractGamingCurrentnessDocument } from './gamingCurrentnessDocument.js';
import type { GamingCurrentnessDocumentMetadata } from '@shared/gaming/gamingCurrentnessAdapters.js';
import type { GamingAcquiredSourceDates } from '@shared/gaming/gamingFreshnessCore.js';

export const GAMING_DOCUMENT_RESOLVER_VERSION = "gaming-document-v19";
/**
 * Whether lines by themselves say which game or edition they are about, in one of the forms that the identity and edition rules read
 * from the text of a page: a label, "This guide is for ...", "in the game ...", "in" before a known name, the title of a guide before a
 * colon, and what the topic of the page is in or of. The rules read lines as one run, and each as a sentence.
 */
const statesScope = (lines: readonly string[], pageTitle: string): boolean => [lines.join('\n'), lines.join('.\n')].some(text =>
  gamingAcquiredGameDeclarationPattern().test(text.replace(/:(?=\s*game\s*:)/giu, ';')) || gamingPrimarySourceDeclarationPattern().test(text)
  || [...text.matchAll(/(?:^|[.!?,;\n])\s*([^.!?,;\n]{1,120}?)\s+is\s+(?:an?|the)\s+[^.!?,;\n]{1,120}?\s(?:in|of)\s/giu)].some(([, topic]) =>
    `-${normalizeGamingRegistryIdentity(pageTitle)}-`.includes(`-${normalizeGamingRegistryIdentity(topic)}-`))
  || [...text.matchAll(/\bin(?:(\s+the\s+game)\b|\s+)/giu)].some(({ 0: words, 1: named, index }) => {
    const subject = text.slice(index + words.length, index + words.length + 160);
    return named !== undefined || detectGamingRegistryAlias(subject, true) !== undefined || /^[^,;.!?\n]*\b(?:guide|build|walkthrough|wiki)\b/iu.test(subject);
  })
  || text.split(/\n+|(?<=[.!?])\s+/u).some(line => /\b(?:guide|build|walkthrough)\s*:/iu.test(line)
    && detectGamingDocumentGame({ canonicalUrl: '', pageTitle: line.slice(0, 240) }).game !== undefined)
  || classifyGamingEditionRequirements(text) !== 'clear'
  || GAMING_GAME_REGISTRY.games.some(game => game.editions.length > 0 && readGamingRegistryEditionScope({ text, metadata: {} }, game.name).status !== 'none'));
const acquisitionAttestations = new WeakMap<GamingDocumentAcquisition, string>();
const documentBinding = (document: ResolvedGamingDocument): string => createHash("sha256")
  .update(JSON.stringify({ requestedUrl: document.requestedUrl, canonicalUrl: document.canonicalUrl,
    publicUrl: document.publicUrl, host: document.host, text: document.text, metadata: document.metadata,
    contentType: document.contentType, resolution: document.resolution, metrics: document.metrics,
    acquisition: document.acquisition, evidenceUnits: document.evidenceUnits,
    ...(document.currentnessDocument ? { currentnessDocument: document.currentnessDocument } : {}),
    sourceUseRestricted: document.sourceUseRestricted,
    decodedSourceUseRestricted: document.decodedSourceUseRestricted }), "utf8").digest("hex");

/** Preserve article selectors; only structured URL payloads need a separate citation projection. */
export function projectGamingDocumentPublicUrl(url: string): string {
  if (classifyGamingResource({ url }).extractionStrategy !== "url_payload") return url;
  const prepared = prepareGamingResourceUrl(url);
  if (!prepared) throw new GamingDocumentAcquisitionError("URL_BLOCKED", "extraction", "INVALID_PUBLIC_IDENTITY");
  return prepared.publicUrl;
}

/** Only this resolver can attest a changed identity; plain records cannot grant redirect permission. */
export function isResolvedGamingDocumentIdentityVerified(document: ResolvedGamingDocument, requestedUrl: string): boolean {
  try {
    const description = describeGamingDocumentSource(requestedUrl);
    if (document.acquisition) return document.acquisition.requestedUrl === description.publicUrl
      && document.requestedUrl === description.publicUrl && document.canonicalUrl === document.acquisition.finalUrl
      && document.publicUrl === projectGamingDocumentPublicUrl(document.canonicalUrl)
      && acquisitionAttestations.get(document.acquisition) === documentBinding(document);
    // Specialized Archive and the unchanged legacy HTTP transport have their own deny-redirect policy.
    const legacyIdentity = new URL(requestedUrl).protocol === "http:"
      || (description.resolverId === "archive-org" && document.resolution.resolverId === "archive-org");
    return legacyIdentity && document.requestedUrl === description.publicUrl && document.publicUrl === description.publicUrl
      && document.canonicalUrl === description.publicUrl && document.host === new URL(description.publicUrl).hostname;
  } catch { return false; }
}
export const GAMING_DOCUMENT_LIMITS = Object.freeze({ textChars: 100_000, timeoutMs: 30_000 });
// Matches the existing revision ceiling; article text is independent of the page's byte allowance.
export const GAMING_DURABLE_DOCUMENT_MAX_CHARS = 1_000_000;
export interface GamingDocumentResolutionOptions extends FetchAndCleanOptions {
  documentPurpose?: 'durable';
}

/** Internal acquired document. Requested/canonical URLs retain private payload identity; only publicUrl is a citation. */
export interface ResolvedGamingDocument {
  requestedUrl: string;
  canonicalUrl: string;
  publicUrl: string;
  host: string;
  text: string;
  contentType?: string;
  rawDocument?: FetchAndCleanRawDocument;
  metadata: { title?: string; headings?: string; articleScope?: FetchAndCleanExtractionMetrics['articleScope']; applicabilityUnverified?: true;
    articleDates?: GamingAcquiredSourceDates;
    articlePreview?: true;
    /** Original article declarations are eligible only for contradiction checks. */
    articleScopeAssertions?: string[];
    localTopicReferences?: Array<{ start: number; length: number; contentHash: string; gameHash: string }> };
  extraction: FetchAndCleanExtractionMetrics;
  resolution: {
    resolverId: string;
    resolverVersion: string;
    strategy: string;
    documentType: "html" | "text" | "json" | "unknown";
    supportsStructuredExtraction: boolean;
  };
  metrics: {
    rawTextLength: number;
    cleanedTextLength: number;
    truncated: boolean;
    instructionFiltered: boolean;
  };
  archiveResolution?: GamingArchiveResolutionTelemetry;
  acquisition?: GamingDocumentAcquisition;
  evidenceUnits?: GamingEvidenceUnit[];
  structureDiagnostics?: GamingStructureDiagnostics;
  sourceUseRestricted?: boolean;
  /** Internal origin only; sourceUseRestricted remains the permission fence. */
  decodedSourceUseRestricted?: true;
  currentnessDocument?: GamingCurrentnessDocumentMetadata;
}

interface GamingDocumentResolver {
  id: string;
  version: string;
  canHandle: (url: URL) => boolean;
  supportsUrlPayload: boolean;
  publicUrl: (url: string) => string | undefined;
  acquire: (url: string, maxChars: number, options: GamingDocumentResolutionOptions) => Promise<{
    text: string;
    strategy?: string;
    archiveResolution?: GamingArchiveResolutionTelemetry;
    supportsStructuredExtraction: boolean;
    finalUrl?: string;
    transitions?: GamingDocumentAcquisition["transitions"];
    structure?: ReturnType<typeof extractGamingDocumentEvidence>;
    decodedSourceUseRestricted?: true;
  } | null>;
}

// Ordered and bounded. Future source types add one adapter; every caller uses the same acquisition entry.
const DOCUMENT_RESOLVERS: readonly GamingDocumentResolver[] = [
  {
    id: "archive-org",
    supportsUrlPayload: false,
    version: GAMING_ARCHIVE_RESOLVER_VERSION,
    canHandle: (url) => ["archive.org", "www.archive.org"].includes(url.hostname.toLowerCase()),
    publicUrl: (url) => {
      const identifier = recognizeGamingArchiveItem(url);
      return identifier ? `https://archive.org/details/${identifier}` : undefined;
    },
    acquire: async (url, maxChars, options) => {
      const archive = await resolveGamingArchiveResource(url, maxChars, options);
      return archive ? {
        text: archive.text,
        strategy: archive.resolution.archiveSelectionReason,
        archiveResolution: archive.resolution,
        supportsStructuredExtraction: false
      } : null;
    }
  },
  {
    id: "generic-web",
    supportsUrlPayload: true,
    version: GAMING_DOCUMENT_RESOLVER_VERSION,
    canHandle: () => true,
    publicUrl: () => undefined,
    acquire: acquireGenericGamingDocument
  }
];

/** Safe identity and resolver policy for caller-owned deduplication/caches, without fetching. */
export function describeGamingDocumentSource(url: string): {
  publicUrl: string;
  resolverId: string;
  resolverVersion: string;
  supportsUrlPayload: boolean;
} {
  const parsed = new URL(url);
  if (!["http:", "https:"].includes(parsed.protocol)) throw new Error("Only HTTP/HTTPS URLs are supported");
  // prepareGamingResourceUrl intentionally redacts credentials; acquisition must reject them before that step.
  if (parsed.username || parsed.password) throw new Error("Source URL credentials are not supported");
  const prepared = prepareGamingResourceUrl(url);
  if (!prepared) throw new Error("Invalid source URL");
  const resolver = DOCUMENT_RESOLVERS.find((entry) => entry.canHandle(parsed))!;
  if (resolver.id === "archive-org" && recognizeGamingArchiveItem(url)) {
    const admission = sanitizeGamingDiscoveryCandidateUrl(url);
    // Archive's reviewed metadata/derivative resolver can turn an item PDF view into public OCR.
    // That content-type exception cannot erase credentials or bypass other admission categories.
    if (admission.rejected && admission.rejection?.subreason !== "unsupported_document_type") {
      throw new GamingDocumentAcquisitionError("URL_BLOCKED", "admission", admission.rejection?.subreason ?? "URL_REJECTED");
    }
  }
  return {
    publicUrl: resolver.publicUrl(url) ?? describeGenericGamingUrl(url),
    resolverId: resolver.id,
    resolverVersion: resolver.version,
    supportsUrlPayload: resolver.supportsUrlPayload
  };
}

function describeGenericGamingUrl(rawUrl: string): string {
  const parsed = new URL(rawUrl);
  if (parsed.protocol === "http:") {
    // Legacy local-development fixtures retain the existing server-owned transport opt-in.
    // No redirect session is reachable here, and redaction must not change the requested resource.
    if (["localhost", "127.0.0.1", "[::1]"].includes(parsed.hostname)) {
      const prepared = prepareGamingResourceUrl(rawUrl);
      if (parsed.hash) throw new GamingDocumentAcquisitionError("URL_BLOCKED", "admission", "UNSAFE_LEGACY_LOCAL_URL");
      parsed.hash = "";
      if (/[\u0000-\u0020\u007f-\u009f\\]/u.test(rawUrl) || !prepared || prepared.publicUrl !== parsed.toString()) {
        throw new GamingDocumentAcquisitionError("URL_BLOCKED", "admission", "UNSAFE_LEGACY_LOCAL_URL");
      }
      return parsed.toString();
    }
    const admission = sanitizeGamingDiscoveryCandidateUrl(rawUrl);
    if (admission.url && !admission.rejected) return admission.url;
    throw new GamingDocumentAcquisitionError("URL_BLOCKED", "admission", admission.rejection?.subreason ?? "URL_REJECTED");
  }
  return admitGenericGamingUrl(rawUrl, 0, true);
}

function admitGenericGamingUrl(rawUrl: string, redirectCount = 0, initialDocument = false): string {
  // This allowance belongs to existing internal structured acquisition only. Public candidates
  // have already passed their stricter admission, and every redirect destination keeps that bound.
  const structuredInitial = initialDocument && classifyGamingResource({ url: rawUrl }).extractionStrategy === "url_payload";
  const admission = structuredInitial ? sanitizeGamingStructuredDocumentUrl(rawUrl) : sanitizeGamingDiscoveryCandidateUrl(rawUrl);
  return requireGamingHttpsSourceAdmission(admission, redirectCount);
}

async function acquireGenericGamingDocument(url: string, maxChars: number, options: GamingDocumentResolutionOptions) {
  if (new URL(url).protocol === "http:") {
    const legacyUrl = describeGenericGamingUrl(url);
    return { text: await webFetcher.fetchAndClean(legacyUrl, maxChars, options), supportsStructuredExtraction: true };
  }
  let currentUrl = admitGenericGamingUrl(url, 0, true);
  const seen = new Set([currentUrl]);
  const transitions: GamingDocumentAcquisition["transitions"][number][] = [];
  const session = webFetcher.createProtectedDocumentFetchSession(options, GAMING_DOCUMENT_ACQUISITION_LIMITS);
  const startedAt = Date.now();
  try {
    for (;;) {
      session.assertActive();
      const response = await session.fetch(currentUrl);
      session.assertActive();
      if (!isGamingDocumentRedirectStatus(response.status)) {
        if (response.status < 200 || response.status >= 300) throw new GamingDocumentAcquisitionError(
          response.status === 401 || response.status === 403 ? "SOURCE_INACCESSIBLE" : "SOURCE_FETCH_FAILED",
          "transport", response.status === 304 ? "CONDITIONAL_CONTENT_UNAVAILABLE" : "HTTP_RESPONSE_UNUSABLE", transitions.length, response.status);
        if (response.contentType && !["text/html", "text/plain", "application/xhtml+xml", "application/json"].includes(response.contentType)) {
          throw new GamingDocumentAcquisitionError("UNSUPPORTED_SOURCE_FORMAT", "extraction", "UNSUPPORTED_CONTENT_TYPE", transitions.length);
        }
        let extracted: webFetcher.FetchAndCleanDocument;
        let structure: ReturnType<typeof extractGamingDocumentEvidence>;
        let decodedSourceUseRestricted = false;
        try {
          webFetcher.assertSupportedFetchAndCleanBody(response.body, response.contentType);
          structure = extractGamingDocumentEvidence({ body: response.body, contentType: response.contentType,
            // The passages of a durable document are cut from it later, for a reading or for storage. No other caller, and no
            // request under the rollback setting, is given text that only a reading may use.
            ...(options.documentPurpose === 'durable' && getEnv('ARCANOS_GAMING_EVIDENCE_JUDGE') !== 'legacy' ? { reading: { statesScope } } : {}),
            sourceUrl: projectGamingDocumentPublicUrl(currentUrl), deadlineAt: options.deadlineAt,
            receivedBytes: response.receivedBytes, acceptedBytes: response.acceptedBytes, declaredBytes: response.declaredBytes });
          // Observe decoded supported fields on the complete accepted response,
          // before a raw preview or selected prose can omit their restrictions.
          if (!structure.sourceUseRestricted) {
            decodedSourceUseRestricted = inspectGamingBuildResourceSourceUse({ url: currentUrl, contentType: response.contentType,
              ...(["application/json", "text/plain"].includes(response.contentType) ? { text: response.body } : { html: response.body }),
              signal: options.signal });
            if (decodedSourceUseRestricted) structure.sourceUseRestricted = true;
          }
          // Raw diagnostic/build preview describes the original response, not the
          // structural projection. Extraction sees the entire accepted body above.
          const rawLimit = Math.min(options.rawDocumentMaxChars ?? GAMING_BUILD_RESOURCE_HARD_LIMITS.maxHtmlChars,
            GAMING_BUILD_RESOURCE_HARD_LIMITS.maxHtmlChars);
          options.onRawDocument?.({ body: response.body.slice(0, rawLimit), contentType: response.contentType,
            truncated: response.body.length > rawLimit });
          const selectedTextChars = options.retainFullSelectedText && structure.localTopicReferences?.length
            ? options.maxSelectedTextChars ?? maxChars : maxChars;
          extracted = webFetcher.extractFetchAndCleanDocument(currentUrl, structure.proseBody, response.contentType, selectedTextChars,
            gamingDocumentFetchOptions(currentUrl, { ...options, onRawDocument: undefined,
              originalArticleScope: structure.originalArticleScope ?? null,
              originalArticleHeading: structure.articleScopeHeading }), Date.now() - startedAt);
        } catch {
          session.assertActive();
          throw new GamingDocumentAcquisitionError("SOURCE_EXTRACTION_FAILED", "extraction", "DOCUMENT_EXTRACTION_FAILED", transitions.length);
        }
        session.assertActive();
        return { text: extracted.combined, finalUrl: currentUrl, transitions, supportsStructuredExtraction: true, structure,
          ...(decodedSourceUseRestricted ? { decodedSourceUseRestricted: true as const } : {}) };
      }
      const transition = resolveGamingDocumentRedirect({
        currentUrl, status: response.status, location: response.location, redirectCount: transitions.length, seen
      }, admitGenericGamingUrl);
      transitions.push(transition);
      seen.add(transition.toUrl);
      currentUrl = transition.toUrl;
    }
  } catch (error) {
    options.signal?.throwIfAborted();
    if (error instanceof webFetcher.ProtectedDocumentFetchError) throw new GamingDocumentAcquisitionError(
      error.code === "NETWORK_DESTINATION_BLOCKED" || error.code === "INVALID_TARGET" ? "URL_BLOCKED"
        : error.code === "REDIRECT_LOCATION_INVALID" ? "REDIRECT_NOT_ALLOWED"
          : error.code === "DEADLINE_EXCEEDED" ? "SOURCE_TIMEOUT"
            : error.code === "TRANSFER_LIMIT" || error.code === "DECODED_LIMIT" ? "SOURCE_TOO_LARGE"
              : error.code === "UNSUPPORTED_ENCODING" ? "UNSUPPORTED_SOURCE_FORMAT" : "SOURCE_FETCH_FAILED",
      "transport", error.code, transitions.length, error.status, undefined, error.byteDiagnostics);
    throw error;
  } finally { session.dispose(); }
}

/** Resolve once before live ranking or durable normalization; retain the pinned fetcher's security controls. */
export async function resolveGamingDocument(
  url: string,
  maxDocumentChars: number = GAMING_DOCUMENT_LIMITS.textChars,
  options: GamingDocumentResolutionOptions = {}
): Promise<ResolvedGamingDocument> {
  const description = describeGamingDocumentSource(url);
  const parsed = new URL(url);
  const documentCeiling = options.documentPurpose === 'durable'
    ? GAMING_DURABLE_DOCUMENT_MAX_CHARS : GAMING_DOCUMENT_LIMITS.textChars;
  const maxChars = Math.min(documentCeiling, Math.max(0,
    Number.isFinite(maxDocumentChars) ? Math.trunc(maxDocumentChars) : GAMING_DOCUMENT_LIMITS.textChars));
  const timeoutMs = Math.min(GAMING_DOCUMENT_LIMITS.timeoutMs, Math.max(1,
    Number.isFinite(options.timeoutMs) ? Math.trunc(options.timeoutMs!) : webFetcher.getConfiguredFetchTimeoutMs()));
  const deadlineAt = Math.min(
    Number.isFinite(options.deadlineAt) ? options.deadlineAt! : Number.POSITIVE_INFINITY,
    Date.now() + timeoutMs
  );
  let extraction: FetchAndCleanExtractionMetrics | undefined;
  let rawDocument: FetchAndCleanRawDocument | undefined;
  const fetchOptions = gamingDocumentFetchOptions(url, {
    ...options,
    // Acquisition/extraction identity never depends on a caller's question terms.
    // Relevance selection belongs to the live and stored retrieval consumers.
    preferredContentTerms: [],
    timeoutMs,
    deadlineAt,
    retainFullSelectedText: true,
    maxSelectedTextChars: documentCeiling,
    rawDocumentMaxChars: Math.min(options.rawDocumentMaxChars ?? GAMING_BUILD_RESOURCE_HARD_LIMITS.maxHtmlChars,
      GAMING_BUILD_RESOURCE_HARD_LIMITS.maxHtmlChars),
    onExtraction: (metrics) => { extraction = metrics; },
    onRawDocument: (document) => { rawDocument = document; }
  });
  for (const resolver of DOCUMENT_RESOLVERS) {
    if (!resolver.canHandle(parsed)) continue;
    const acquired = await resolver.acquire(url, maxChars, { ...fetchOptions, documentPurpose: options.documentPurpose });
    if (!acquired) continue;
    const effectiveExtraction: FetchAndCleanExtractionMetrics = extraction ?? {
      strategy: "body", rawTextLength: acquired.text.length, cleanedTextLength: acquired.text.length
    };
    const { articleRestrictionsBound } = effectiveExtraction;
    const projectedUnits = articleRestrictionsBound ? acquired.structure?.units
      : acquired.structure?.units.filter(unit => !isGamingArticlePlatformUnit(unit));
    const projection = projectGamingDocumentText({
      acquiredText: acquired.text,
      maxChars,
      selectedTextLength: effectiveExtraction.cleanedTextLength,
      evidenceUnits: projectedUnits
    });
    const contentType = rawDocument?.contentType;
    const boundedRaw = rawDocument ? {
      ...rawDocument,
      body: rawDocument.body.slice(0, GAMING_BUILD_RESOURCE_HARD_LIMITS.maxHtmlChars),
      truncated: rawDocument.truncated || rawDocument.body.length > GAMING_BUILD_RESOURCE_HARD_LIMITS.maxHtmlChars
    } : undefined;
    const projectedReferences: NonNullable<ResolvedGamingDocument['metadata']['localTopicReferences']> = [];
    if (acquired.structure?.localTopicReferences?.length) {
      // Bind occurrences in the full selected prose before its context ceiling.
      // Only exact spans that survive projection may become local references.
      const selectedProse = filterGamingDocumentInstructions(acquired.text);
      const paragraphLocations = new Map<string, number[]>();
      for (const reference of acquired.structure.localTopicReferences.slice(0, 64)) {
        if (Date.now() >= deadlineAt) break;
        let locations = paragraphLocations.get(reference.paragraphText);
        if (!locations) {
          locations = []; let from = 0; let index: number;
          while (locations.length <= reference.paragraphCount
            && (index = selectedProse.indexOf(reference.paragraphText, from)) >= 0) {
            locations.push(index); from = index + reference.paragraphText.length;
          }
          paragraphLocations.set(reference.paragraphText, locations);
        }
        if (locations.length !== reference.paragraphCount) continue;
        const paragraphStart = locations[reference.paragraphOccurrence];
        const start = paragraphStart + reference.frameStart;
        if (paragraphStart === undefined || reference.frameStart < 0
          || selectedProse.slice(start, start + reference.text.length) !== reference.text
          || projection.text.slice(start, start + reference.text.length) !== reference.text) continue;
        projectedReferences.push({ start, length: reference.text.length, gameHash: reference.gameHash,
          contentHash: createHash('sha256').update(reference.text).digest('hex') });
      }
    }
    const safeMetadata = {
      ...(effectiveExtraction.documentTitle ? { title: filterGamingDocumentInstructionLine(effectiveExtraction.documentTitle).slice(0, 240) } : {}),
      ...(effectiveExtraction.headingText ? { headings: filterGamingDocumentInstructionLine(effectiveExtraction.headingText).slice(0, 240) } : {}),
      ...(acquired.structure?.applicabilityUnverified || articleRestrictionsBound && acquired.structure?.articleScopeUnverified
        ? { applicabilityUnverified: true as const } : {}),
      ...(projectedReferences.length ? { localTopicReferences: projectedReferences } : {})
    };
    const { articleScope, ...ordinaryExtraction } = effectiveExtraction;
    const metadataInstructionFiltered = [effectiveExtraction.documentTitle, effectiveExtraction.headingText,
      articleScope?.label, articleScope?.heading, articleScope?.lead,
      articleScope?.continuation?.heading, articleScope?.continuation?.text]
      .some(value => value !== undefined && filterGamingDocumentInstructions(value)
        !== normalizeGamingDocumentTextBlocks(normalizeGamingDocumentInstructionCharacters(value)));
    // Specialized resolvers can return selected prose shorter than their fully
    // acquired raw document. Inspect that accepted body before an omitted tail
    // can become a clean source merely through the selected-text ceiling.
    // Structured acquisition already scanned the full accepted body; a legacy
    // raw preview alone cannot attest inspection of its truncated tail.
    const incompleteRawInspection = !acquired.structure && rawDocument?.truncated === true;
    const rawEvidence = !acquired.structure && rawDocument && !incompleteRawInspection
      ? extractGamingDocumentEvidence({ body: rawDocument.body, contentType: rawDocument.contentType,
          sourceUrl: description.publicUrl, deadlineAt }) : undefined;
    if (incompleteRawInspection || rawEvidence?.diagnostics.budgetOutcome === 'exhausted') {
      options.signal?.throwIfAborted();
      if (Date.now() >= deadlineAt) throw new GamingDocumentAcquisitionError('SOURCE_TIMEOUT', 'extraction', 'DEADLINE_EXCEEDED');
      // An incomplete security scan cannot attest a clean selected prefix. Do
      // not claim that instructions were found when their inspection was cut off.
      throw new GamingDocumentAcquisitionError('SOURCE_EXTRACTION_FAILED', 'extraction', 'EXTRACTION_BUDGET_EXHAUSTED');
    }
    const rawInstructionFiltered = rawEvidence?.instructionFiltered ?? false;
    const decodedSourceUseRestricted = acquired.decodedSourceUseRestricted === true || (!acquired.structure
      && !rawEvidence?.sourceUseRestricted && inspectGamingBuildResourceSourceUse({ url: acquired.finalUrl ?? url,
        contentType: rawDocument?.contentType,
        ...(rawDocument ? ["application/json", "text/plain"].includes(rawDocument.contentType)
          ? { text: rawDocument.body } : { html: rawDocument.body } : { text: acquired.text }),
        metadata: safeMetadata, signal: options.signal }));
    const instructionFiltered = projection.instructionFiltered || acquired.structure?.instructionFiltered === true
      || metadataInstructionFiltered || rawInstructionFiltered;
    const documentTruncated = projection.truncated || acquired.structure?.diagnostics.truncationStages.includes('extraction') === true;
    const sourceUseRestricted = acquired.structure?.sourceUseRestricted || rawEvidence?.sourceUseRestricted || decodedSourceUseRestricted;
    const earlyProse = projection.text.slice(0, 2_048);
    // Dates are acquired article attribution. A preview notice must also survive
    // in selected prose with its full wording and opening boundary intact.
    const articleMetadata = acquired.finalUrl && !instructionFiltered && !sourceUseRestricted ? acquired.structure : undefined;
    const previewStart = articleMetadata?.articlePreviewNotice ? earlyProse.indexOf(articleMetadata.articlePreviewNotice) : -1;
    const articlePreview = previewStart >= 0 && (previewStart === 0 || /\s/u.test(earlyProse[previewStart - 1]));
    const leadStart = articleScope?.lead ? earlyProse.indexOf(articleScope.lead) : -1;
    const leadRetained = leadStart >= 0 && (leadStart === 0 || /\s/u.test(earlyProse[leadStart - 1]));
    // The protected structural scan covers the full accepted body. Only actual
    // acquisition or selected-text truncation invalidates the original article witness.
    const completeArticle = acquired.finalUrl && acquired.structure && !instructionFiltered && !sourceUseRestricted && !documentTruncated;
    const retainedArticleScope = completeArticle && articleScope
      ? { label: articleScope.label, heading: articleScope.heading,
          ...(leadRetained ? { lead: articleScope.lead,
            ...(gamingArticleContinuationIsRetained(articleScope, projection.text) ? { continuation: articleScope.continuation } : {}) } : {}) }
      : undefined;
    const articleAssertions = completeArticle && articleRestrictionsBound ? acquired.structure?.articleScopeAssertions : undefined;
    const selectedScope = articleAssertions?.length
      ? gamingApplicabilityAssertionText(normalizeGamingDocumentInstructionCharacters(acquired.text)) : undefined;
    const selectedProse = selectedScope?.complete ? selectedScope.text.replace(/\s+/gu, ' ').trim() : '';
    const heading = acquired.structure?.articleScopeHeading;
    // The acquisition flattens a verified article's h1 into the selected text.
    const articleBody = heading && selectedProse.startsWith(heading + ' ')
      && !/\b(?:unlike|compared|comparison|contrast|similar|like|without|excluding|not)\b/iu.test(heading)
      && !gamingApplicabilityAssertionContext(selectedProse, heading.length + 1).reference
      ? selectedProse.slice(heading.length + 1) : selectedProse;
    const retainedArticleAssertions = articleAssertions?.filter(assertion => !hasStandaloneGamingArticleAssertion(articleBody, assertion));
    const safeExtraction = retainedArticleScope ? { ...ordinaryExtraction, articleScope: retainedArticleScope } : ordinaryExtraction;
    options.onExtraction?.(safeExtraction);
    if (boundedRaw) options.onRawDocument?.(boundedRaw);
    const canonicalUrl = resolver.publicUrl(url) ?? acquired.finalUrl ?? description.publicUrl;
    const publicUrl = acquired.finalUrl ? projectGamingDocumentPublicUrl(canonicalUrl) : canonicalUrl;
    const relatedCards = new Map<string, number>();
    // A card's title and date can sit on separate lines. Match cards in the
    // flat view, which has the same offsets as the projected text.
    const flatView = () => projection.text.replace(/\n/gu, ' ');
    const flatProjection = flatView();
    const currentnessDocument = extractGamingCurrentnessDocument(canonicalUrl, boundedRaw, undefined, (title, date) => {
      const card = title + (flatProjection.includes(title + ' Video ' + date) ? ' Video ' : ' ') + date;
      relatedCards.set(card, (relatedCards.get(card) ?? 0) + 1);
    });
    // Keep offsets and full-body security inspection. Ambiguous repeats outside
    // the publisher's sibling cards must still reach the identity checks.
    for (const [card, count] of relatedCards) {
      const flat = flatView();
      if (flat.split(card).length !== count + 1) continue;
      for (let index = flat.indexOf(card); index >= 0; index = flat.indexOf(card, index + card.length))
        projection.text = projection.text.slice(0, index) + ' '.repeat(card.length) + projection.text.slice(index + card.length);
    }
    // Text that extraction took out of the prose and that no whole record shows stands behind all other text and spends none of
    // its room. Text, records and binding of the document cover it, so what is read is what was acquired.
    const readingUnits: GamingEvidenceUnit[] = [];
    let documentText = projection.text;
    for (const unit of acquired.structure?.readingUnits ?? []) {
      if (documentText.length + unit.text.length + 2 > maxChars) break;
      documentText += (documentText ? '\n\n' : '') + unit.text;
      readingUnits.push(unit);
    }
    const acquisition: GamingDocumentAcquisition | undefined = acquired.finalUrl ? {
      policyVersion: GAMING_DOCUMENT_ACQUISITION_POLICY_VERSION, requestedUrl: description.publicUrl,
      finalUrl: canonicalUrl, redirectCount: acquired.transitions?.length ?? 0,
      transitions: acquired.transitions ?? [], contentType: contentType ?? "unknown",
      coverage: { selectedTextChars: effectiveExtraction.cleanedTextLength, returnedTextChars: documentText.length,
        truncated: projection.truncated, instructionFiltered }
    } : undefined;
    const evidenceUnits = projectedUnits?.filter(unit => projection.text.includes(unit.text));
    const structureDiagnostics = acquired.structure ? { ...acquired.structure.diagnostics,
      extractedChars: projection.text.length,
      selectedUnits: evidenceUnits?.length ?? 0,
      unitKinds: [...new Set(evidenceUnits?.map(unit => unit.kind) ?? [])],
      completeUnits: evidenceUnits?.filter(unit => unit.integrity.status === 'complete').length ?? 0,
      partialUnits: evidenceUnits?.filter(unit => unit.integrity.status === 'partial').length ?? 0,
      ambiguousUnits: evidenceUnits?.filter(unit => unit.integrity.status === 'ambiguous').length ?? 0,
      truncationStages: [...new Set([...acquired.structure.diagnostics.truncationStages,
        ...(boundedRaw?.truncated ? ['raw_preview'] : []), ...(projection.truncated ? ['output'] : [])])]
    } : undefined;
    if (structureDiagnostics && !projection.text.trim() && !structureDiagnostics.subreasons.length) {
      structureDiagnostics.subreasons.push('no_primary_content');
    }
    const document: ResolvedGamingDocument = {
      requestedUrl: description.publicUrl,
      canonicalUrl,
      publicUrl,
      host: new URL(publicUrl).hostname,
      text: documentText,
      ...(contentType ? { contentType } : {}),
      ...(boundedRaw ? { rawDocument: boundedRaw } : {}),
      metadata: { ...safeMetadata, ...(retainedArticleScope ? { articleScope: retainedArticleScope } : {}),
        ...(articleMetadata?.articleDates ? { articleDates: articleMetadata.articleDates } : {}),
        ...(articlePreview ? { articlePreview: true } : {}),
        ...(retainedArticleAssertions?.length ? { articleScopeAssertions: retainedArticleAssertions } : {}) },
      ...(currentnessDocument ? { currentnessDocument } : {}),
      extraction: safeExtraction,
      resolution: {
        resolverId: resolver.id,
        resolverVersion: resolver.version,
        strategy: acquired.strategy ?? effectiveExtraction.strategy,
        documentType: contentType === "text/plain" ? "text" : contentType === "application/json" ? "json"
          : ["text/html", "application/xhtml+xml"].includes(contentType ?? "") ? "html" : "unknown",
        supportsStructuredExtraction: acquired.supportsStructuredExtraction
      },
      metrics: {
        rawTextLength: effectiveExtraction.rawTextLength,
        cleanedTextLength: projection.cleanedTextLength,
        truncated: documentTruncated,
        instructionFiltered
      },
      ...(acquired.archiveResolution ? { archiveResolution: acquired.archiveResolution } : {}),
      ...(acquisition ? { acquisition } : {}),
      // A broken record can stand word for word inside of its laid out text. The text goes first, so that it keeps its own range.
      ...(evidenceUnits?.length || readingUnits.length ? { evidenceUnits: [...readingUnits, ...(evidenceUnits ?? [])] } : {}),
      ...(structureDiagnostics ? { structureDiagnostics } : {}),
      ...(sourceUseRestricted ? { sourceUseRestricted: true } : {}),
      ...(decodedSourceUseRestricted ? { decodedSourceUseRestricted: true as const } : {})
    };
    if (acquisition) acquisitionAttestations.set(acquisition, documentBinding(document));
    if (Date.now() >= deadlineAt) throw new GamingDocumentAcquisitionError("SOURCE_TIMEOUT", "extraction", "DEADLINE_EXCEEDED", acquisition?.redirectCount);
    options.signal?.throwIfAborted();
    return document;
  }
  throw new Error("Source document could not be resolved");
}
