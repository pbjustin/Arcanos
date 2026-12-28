import { GAMING_PRIMARY_CONTENT_SELECTORS, GAMING_PRIMARY_CONTENT_SELECTOR_LIMIT as MAX_EXTRACTION_SELECTORS,
  GAMING_ARTICLE_REGION_SELECTOR, normalizeGamingDocumentTextBlocks, preservePrimaryContentSidebarLayouts, readGamingArticleOwner,
  readGamingArticleScope, type GamingArticleScope } from './gaming/gamingDocumentTextNormalization.js';
import axios from 'axios';
import { contains, load } from 'cheerio';
import { Resolver } from 'node:dns/promises';
import { Agent as HttpsAgent } from 'node:https';
import type { IncomingMessage } from 'node:http';
import { isIP } from 'node:net';
import { PassThrough, Transform, type Readable } from 'node:stream';
import { createBrotliDecompress, createGunzip, createInflate } from 'node:zlib';
import { getEnv, getEnvIntegerAtLeast } from '@platform/runtime/env.js';
import {
  getProtectedDocumentByteBudgetFailure,
  type ProtectedDocumentFetchByteDiagnostics,
  type ProtectedDocumentFetchByteLimits
} from './protectedDocumentByteBudget.js';

export type { ProtectedDocumentFetchByteDiagnostics, ProtectedDocumentFetchByteLimits } from './protectedDocumentByteBudget.js';

const DEFAULT_MAX_CHARS = 12000;
const LOCALHOST_FETCH_FLAG = 'ARCANOS_ALLOW_LOCALHOST_FETCH';
const DEFAULT_MAX_FETCH_BYTES = 1_500_000;
const DEFAULT_FETCH_TIMEOUT_MS = 8000;
const DEFAULT_MAX_LINKS = 15;
const DEFAULT_USER_AGENT = 'Arcanos-WebFetcher/1.0';
const HARD_MAX_CHARS = 100_000;
const HARD_MAX_SELECTED_TEXT_CHARS = 1_000_000;
const HARD_MAX_FETCH_BYTES = 5_000_000;
const HARD_MAX_FETCH_TIMEOUT_MS = 30_000;
const HARD_MAX_LINKS = 100;
const MAX_TIMER_DELAY_MS = 2_147_483_647;
const MAX_EXTRACTION_CANDIDATES = 48;
const MAX_CANDIDATE_SCORE_CHARS = 24000;
const MAX_REPETITION_SEGMENTS = 96;
const MAX_EXTRACTION_METADATA_CHARS = 240;
const MIN_PREFERRED_CONTAINER_SCORE = 0.3;
const NAVIGATION_CONTAINER_SELECTOR = [
  'nav',
  'header',
  'footer',
  'aside',
  '[role="navigation"]',
  '[class*="nav"]',
  '[id*="nav"]',
  '[class*="menu"]',
  '[id*="menu"]',
  '[class*="sidebar"]',
  '[id*="sidebar"]'
].join(', ');
const NAVIGATION_TERMS = new Set([
  'about',
  'account',
  'categories',
  'category',
  'contact',
  'cookie',
  'cookies',
  'home',
  'login',
  'menu',
  'newsletter',
  'popular',
  'previous',
  'privacy',
  'register',
  'related',
  'search',
  'share',
  'signin',
  'subscribe',
  'terms'
]);

type IpFamily = 4 | 6;

interface ResolvedFetchTarget {
  parsedUrl: URL;
  requestUrl: URL;
  hostHeader: string;
  tlsServerName: string;
}

function getConfiguredMaxChars(): number {
  return Math.min(getEnvIntegerAtLeast('WEB_FETCH_MAX_CHARS', DEFAULT_MAX_CHARS, 0), HARD_MAX_CHARS);
}

export function getConfiguredFetchTimeoutMs(): number {
  return Math.min(
    getEnvIntegerAtLeast('WEB_FETCH_TIMEOUT_MS', DEFAULT_FETCH_TIMEOUT_MS, 1),
    HARD_MAX_FETCH_TIMEOUT_MS
  );
}

function getConfiguredMaxFetchBytes(): number {
  return Math.min(
    getEnvIntegerAtLeast('WEB_FETCH_MAX_BYTES', DEFAULT_MAX_FETCH_BYTES, 1),
    HARD_MAX_FETCH_BYTES
  );
}

export function getConfiguredWebFetchMaxLinks(): number {
  return Math.min(getEnvIntegerAtLeast('WEB_FETCH_MAX_LINKS', DEFAULT_MAX_LINKS, 0), HARD_MAX_LINKS);
}

function getConfiguredUserAgent(): string {
  return getEnv('WEB_FETCH_USER_AGENT') || DEFAULT_USER_AGENT;
}

export interface FetchAndCleanLinkSummary {
  label: string;
  url: string;
}

export interface FetchAndCleanDocument {
  text: string;
  links: FetchAndCleanLinkSummary[];
  combined: string;
}

export interface FetchAndCleanRawDocument {
  body: string;
  contentType: string;
  truncated: boolean;
}

export type ProtectedDocumentFetchFailureCode =
  | 'INVALID_TARGET' | 'NETWORK_DESTINATION_BLOCKED' | 'DNS_FAILED' | 'FETCH_FAILED' | 'CONNECTION_FAILED' | 'TLS_FAILED'
  | 'REDIRECT_LOCATION_INVALID' | 'TRANSFER_LIMIT' | 'DECODED_LIMIT'
  | 'UNSUPPORTED_ENCODING' | 'INVALID_CONTENT_LENGTH' | 'DEADLINE_EXCEEDED' | 'CANCELLED';

/** Only bounded codes/status leave the protected transport; native errors can contain target data. */
export class ProtectedDocumentFetchError extends Error {
  constructor(readonly code: ProtectedDocumentFetchFailureCode, readonly status?: number,
    readonly byteDiagnostics?: ProtectedDocumentFetchByteDiagnostics) {
    super(`Public document acquisition failed: ${code}`);
    this.name = 'ProtectedDocumentFetchError';
  }
}

export interface ProtectedDocumentFetchResponse {
  status: number;
  location?: string;
  body: string;
  contentType: string;
  publicUrl: string;
  /** Per-response bytes measured by the protected wire/decode meters. */
  receivedBytes?: number;
  acceptedBytes?: number;
  declaredBytes?: number;
}

export interface ProtectedDocumentFetchSession {
  readonly deadlineAt: number;
  assertActive(): void;
  fetch(url: string): Promise<ProtectedDocumentFetchResponse>;
  dispose(): void;
}

/**
 * One protected GET at a time, with an aggregate compressed/decoded allowance and absolute deadline.
 * This is not a redirect follower: only the Gaming resolver decides whether to request another URL.
 * Both the session and legacy Axios fetch disable automatic redirects and environment proxies.
 */
export function createProtectedDocumentFetchSession(
  options: Pick<FetchAndCleanOptions, 'signal' | 'deadlineAt' | 'timeoutMs' | 'onRequestUrl'> = {},
  byteLimits?: Readonly<ProtectedDocumentFetchByteLimits>
): ProtectedDocumentFetchSession {
  const timeoutMs = Math.min(
    HARD_MAX_FETCH_TIMEOUT_MS,
    Math.max(1, Number.isFinite(options.timeoutMs) ? options.timeoutMs! : getConfiguredFetchTimeoutMs())
  );
  const deadlineAt = Math.min(
    Date.now() + timeoutMs,
    Number.isFinite(options.deadlineAt) ? options.deadlineAt! : Infinity
  );
  const controller = new AbortController();
  // A fresh core client inherits neither global defaults nor interceptors/auth/transforms.
  const client = new axios.Axios({ adapter: axios.getAdapter('http') });
  // The ordinary shared default stays unchanged. An explicit operator setting remains
  // a cap even when a reviewed consumer supplies its own server-owned policy.
  const operatorCap = getEnv('WEB_FETCH_MAX_BYTES') === undefined ? HARD_MAX_FETCH_BYTES : getConfiguredMaxFetchBytes();
  const boundedBytes = (value: number | undefined): number => Number.isFinite(value)
    ? Math.min(operatorCap, Math.max(1, Math.trunc(value!))) : getConfiguredMaxFetchBytes();
  const maxTransferredBytes = boundedBytes(byteLimits?.maxTransferredBytes);
  const maxDecodedBytes = boundedBytes(byteLimits?.maxDecodedBytes);
  let wireBytes = 0;
  let decodedBytes = 0;
  let disposed = false;
  let inFlight = false;
  const abort = (code: 'CANCELLED' | 'DEADLINE_EXCEEDED'): void => {
    if (!controller.signal.aborted) controller.abort(new ProtectedDocumentFetchError(code));
  };
  const onCallerAbort = (): void => abort('CANCELLED');
  options.signal?.addEventListener('abort', onCallerAbort, { once: true });
  if (options.signal?.aborted) onCallerAbort();
  const timer = setTimeout(() => abort('DEADLINE_EXCEEDED'), Math.max(0, deadlineAt - Date.now()));
  timer.unref();
  const assertActive = (): void => {
    if (disposed) throw new ProtectedDocumentFetchError('CANCELLED');
    if (Date.now() >= deadlineAt) abort('DEADLINE_EXCEEDED');
    if (controller.signal.aborted) throw controller.signal.reason;
  };

  return {
    deadlineAt,
    assertActive,
    async fetch(url) {
      assertActive();
      if (inFlight) throw new ProtectedDocumentFetchError('FETCH_FAILED');
      inFlight = true;
      const responseWireStart = wireBytes;
      const responseDecodedStart = decodedBytes;
      let declaredBytes: number | undefined;
      const limitError = (limitStage: ProtectedDocumentFetchByteDiagnostics['limitStage'], status: number): ProtectedDocumentFetchError | null => {
        const failure = getProtectedDocumentByteBudgetFailure(limitStage, {
          declaredBytes, transferredBytes: wireBytes, decodedBytes, maxTransferredBytes, maxDecodedBytes
        });
        return failure ? new ProtectedDocumentFetchError(failure.code, status, failure.byteDiagnostics) : null;
      };
      let agent: HttpsAgent | undefined;
      let response: IncomingMessage | undefined;
      let responseStatus: number | undefined;
      const streams: Readable[] = [];
      const stopTransfer = (): void => {
        const error = controller.signal.reason as Error;
        response?.destroy(error);
        for (const stream of streams) stream.destroy(error);
      };
      controller.signal.addEventListener('abort', stopTransfer, { once: true });
      try {
        let parsed: URL;
        try {
          parsed = assertHttpUrl(url);
          if (parsed.protocol !== 'https:' || (parsed.port && parsed.port !== '443')) {
            throw new Error('invalid');
          }
        } catch {
          throw new ProtectedDocumentFetchError('INVALID_TARGET');
        }
        assertRequestUrlAllowed(parsed.href, options.onRequestUrl);
        let target: ResolvedFetchTarget;
        try {
          target = await resolveFetchTarget(parsed.href, {
            signal: controller.signal, deadlineAt
          }, false);
        } catch (error) {
          assertActive();
          if (error instanceof Error && error.message === 'Private/internal IP addresses are not allowed for security reasons') {
            throw new ProtectedDocumentFetchError('NETWORK_DESTINATION_BLOCKED');
          }
          throw new ProtectedDocumentFetchError('DNS_FAILED');
        }
        assertActive();
        agent = new HttpsAgent({ servername: target.tlsServerName, rejectUnauthorized: true, keepAlive: false });
        const result = await client.get<IncomingMessage>(target.requestUrl.href, {
          data: undefined,
          timeout: Math.max(1, deadlineAt - Date.now()),
          signal: controller.signal,
          // The two streaming meters below own this aggregate bound, including decompression.
          maxContentLength: -1,
          maxBodyLength: maxTransferredBytes - wireBytes,
          maxRedirects: 0,
          proxy: false,
          responseType: 'stream',
          // Count compressed bytes before explicitly decoding under the same aggregate allowance.
          decompress: false,
          validateStatus: () => true,
          headers: {
            Host: target.hostHeader,
            'User-Agent': DEFAULT_USER_AGENT,
            Accept: 'text/html,text/plain,application/xhtml+xml,application/json;q=0.9',
            'Accept-Encoding': 'gzip,deflate,br'
          },
          httpsAgent: agent
        });
        response = result.data;
        responseStatus = result.status;
        assertActive();
        const status = result.status;
        const locations: string[] = [];
        // Axios may wrap the body in a limiting stream; the native response retains raw headers.
        const rawHeaders: string[] | undefined = response.rawHeaders ?? result.request?.res?.rawHeaders;
        if (!rawHeaders || rawHeaders.length > 256 || rawHeaders.reduce((bytes, value) => bytes + Buffer.byteLength(value), 0) > 16_384) {
          throw new ProtectedDocumentFetchError('FETCH_FAILED', status);
        }
        for (let index = 0; index < rawHeaders.length; index += 2) {
          if (rawHeaders[index].toLowerCase() === 'location') {
            locations.push(rawHeaders[index + 1]);
          }
        }
        const isRedirect = [301, 302, 303, 307, 308].includes(status);
        if (isRedirect && (locations.length !== 1 || locations[0].length === 0 ||
          Buffer.byteLength(locations[0], 'utf8') > 2048 || /[\u0000-\u0020\u007f]/u.test(locations[0]))) {
          throw new ProtectedDocumentFetchError('REDIRECT_LOCATION_INVALID', status);
        }
        const encoding = String(result.headers['content-encoding'] ?? '').trim().toLowerCase();
        if (!['', 'identity', 'gzip', 'deflate', 'br'].includes(encoding)) {
          throw new ProtectedDocumentFetchError('UNSUPPORTED_ENCODING', status);
        }
        const contentLength = result.headers['content-length'];
        if (contentLength !== undefined) {
          if (!/^\d+$/u.test(String(contentLength)) || !Number.isSafeInteger(Number(contentLength))) {
            throw new ProtectedDocumentFetchError('INVALID_CONTENT_LENGTH', status);
          }
          declaredBytes = Number(contentLength);
          const error = limitError('declared_length', status);
          if (error) throw error;
        }
        const wireMeter = new Transform({
          transform(chunk: Buffer, _encoding, callback) {
            wireBytes += chunk.length;
            callback(limitError('transferred_bytes', status), chunk);
          }
        });
        const decoder = encoding === 'gzip' ? createGunzip()
          : encoding === 'deflate' ? createInflate()
          : encoding === 'br' ? createBrotliDecompress() : new PassThrough();
        const decodedMeter = new Transform({
          transform(chunk: Buffer, _encoding, callback) {
            decodedBytes += chunk.length;
            callback(limitError('decoded_bytes', status), chunk);
          }
        });
        streams.push(wireMeter, decoder, decodedMeter);
        // Forward upstream failures explicitly; pipe() alone does not forward stream errors.
        response.once('error', (error) => wireMeter.destroy(error));
        wireMeter.once('error', (error) => decoder.destroy(error));
        decoder.once('error', (error) => decodedMeter.destroy(error));
        response.pipe(wireMeter).pipe(decoder).pipe(decodedMeter);
        const chunks: Buffer[] = [];
        for await (const chunk of decodedMeter) {
          assertActive();
          chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
        }
        assertActive();
        return {
          status,
          ...(isRedirect ? { location: locations[0] } : {}),
          body: Buffer.concat(chunks).toString('utf8'),
          contentType: String(result.headers['content-type'] ?? '').split(';', 1)[0].trim().toLowerCase(),
          publicUrl: target.parsedUrl.href,
          receivedBytes: wireBytes - responseWireStart,
          acceptedBytes: decodedBytes - responseDecodedStart,
          ...(declaredBytes === undefined ? {} : { declaredBytes })
        };
      } catch (error) {
        assertActive();
        if (error instanceof ProtectedDocumentFetchError) throw error;
        const transportCode = (error as { code?: unknown })?.code;
        if (typeof transportCode === 'string') {
          if (['ECONNREFUSED', 'ECONNRESET', 'EHOSTUNREACH', 'ENETUNREACH', 'EPIPE'].includes(transportCode)) {
            throw new ProtectedDocumentFetchError('CONNECTION_FAILED', responseStatus);
          }
          if (['ERR_TLS_CERT_ALTNAME_INVALID', 'CERT_HAS_EXPIRED', 'DEPTH_ZERO_SELF_SIGNED_CERT',
            'SELF_SIGNED_CERT_IN_CHAIN', 'UNABLE_TO_VERIFY_LEAF_SIGNATURE', 'UNABLE_TO_GET_ISSUER_CERT_LOCALLY'].includes(transportCode)) {
            throw new ProtectedDocumentFetchError('TLS_FAILED', responseStatus);
          }
        }
        throw new ProtectedDocumentFetchError('FETCH_FAILED', responseStatus);
      } finally {
        controller.signal.removeEventListener('abort', stopTransfer);
        response?.destroy();
        for (const stream of streams) stream.destroy();
        agent?.destroy();
        inFlight = false;
      }
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      abort('CANCELLED');
      clearTimeout(timer);
      options.signal?.removeEventListener('abort', onCallerAbort);
    }
  };
}

export interface FetchAndCleanOptions {
  /** Server-owned denial hook for each logical request URL, before DNS/network acquisition. */
  readonly onRequestUrl?: (url: string) => void;
  signal?: AbortSignal;
  deadlineAt?: number;
  timeoutMs?: number;
  preferredContentSelectors?: readonly string[];
  /** Opt-in article containers take precedence over generic cards when independently readable. */
  primaryContentSelectors?: readonly string[];
  /** Gaming keeps an acquired enclosing article/main subject when selecting its inner prose body. */
  preservePrimaryContentHeading?: boolean;
  /** Gaming keeps each heading, paragraph and list item of the selected text on its own line. */
  preserveBlockBoundaries?: boolean;
  /** Server-owned original scope witness when extraction receives a transformed HTML projection. */
  originalArticleScope?: GamingArticleScope | null;
  originalArticleHeading?: string;
  preferredContentTerms?: readonly string[];
  removeSelectors?: readonly string[];
  includeLinks?: boolean;
  /** Gaming document acquisition opts in; scoring remains bounded and legacy extraction stays unchanged. */
  retainFullSelectedText?: boolean;
  /** Internal durable-document opt-in. Does not change transport byte, timeout, or URL limits. */
  maxSelectedTextChars?: number;
  onExtraction?: (metrics: FetchAndCleanExtractionMetrics) => void;
  rawDocumentMaxChars?: number;
  onRawDocument?: (document: FetchAndCleanRawDocument) => void;
}

function assertRequestUrlAllowed(url: string, guard: FetchAndCleanOptions['onRequestUrl']): void {
  try {
    guard?.(url);
  } catch {
    // Guard diagnostics may contain URLs or other private data. Keep the existing bounded transport error.
    throw new ProtectedDocumentFetchError('NETWORK_DESTINATION_BLOCKED');
  }
}

function createFetchAbortError(message: string): Error {
  const error = new Error(message);
  error.name = 'AbortError';
  return error;
}

function throwIfFetchCancelled(options: Pick<FetchAndCleanOptions, 'signal' | 'deadlineAt'>): void {
  if (options.signal?.aborted) {
    throw options.signal.reason instanceof Error
      ? options.signal.reason
      : createFetchAbortError('web fetch aborted');
  }

  if (typeof options.deadlineAt === 'number' && Date.now() >= options.deadlineAt) {
    throw createFetchAbortError('web fetch deadline exceeded');
  }
}

export interface FetchAndCleanExtractionMetrics {
  strategy: string;
  rawTextLength: number;
  cleanedTextLength: number;
  fetchElapsedMs?: number;
  extractionElapsedMs?: number;
  selectedContainer?: string;
  qualityScore?: number;
  navigationPenalty?: number;
  navigationDensity?: number;
  linkDensity?: number;
  candidateCount?: number;
  documentTitle?: string;
  headingText?: string;
  articleScope?: GamingArticleScope;
  articleRestrictionsBound?: true;
}

function normalizeExtractedText(value: string): string {
  return value.replace(/\s+/g, ' ').trim();
}

function tokenizeExtractedText(value: string): string[] {
  return value.toLowerCase().match(/[\p{L}\p{N}+]+/gu) ?? [];
}

function clampUnitMetric(value: number): number {
  return Math.min(1, Math.max(0, Number.isFinite(value) ? value : 0));
}

function roundUnitMetric(value: number): number {
  return Number(clampUnitMetric(value).toFixed(4));
}

function boundExtractionMetadata(value: string): string | undefined {
  const normalized = normalizeExtractedText(value);
  return normalized.length > 0
    ? normalized.slice(0, MAX_EXTRACTION_METADATA_CHARS)
    : undefined;
}

function contentTermOverlap(text: string, terms: readonly string[]): number {
  const textWords = tokenizeExtractedText(text);
  const textTokens = new Set(textWords);
  const boundedTerms = terms
    .slice(0, MAX_EXTRACTION_SELECTORS)
    .map((term) => tokenizeExtractedText(term))
    .filter((termTokens) => termTokens.length > 0);
  if (boundedTerms.length === 0) {
    return 0.5;
  }

  const matchedTerms = boundedTerms.filter((termTokens) =>
    termTokens.every((token) => textTokens.has(token))
  ).length;
  const termTokens = new Set(boundedTerms.flat());
  const matchingWordCount = textWords.reduce(
    (count, word) => count + (termTokens.has(word) ? 1 : 0),
    0
  );
  const termDensity = clampUnitMetric(matchingWordCount * 5 / Math.max(1, textWords.length));
  const termCoverage = matchedTerms / boundedTerms.length;
  return termCoverage * (0.25 + termDensity * 0.75);
}

interface ScoredExtractionCandidate {
  element?: cheerio.Element;
  selector: string;
  text: string;
  headingText?: string;
  qualityScore: number;
  termOverlap: number;
  navigationPenalty: number;
  navigationDensity: number;
  linkDensity: number;
  primaryContent?: boolean;
}

/** Score each navigation subtree once. Nested sidebar wrappers must not copy
 * the same long article repeatedly into a score-only, bounded text window. */
function navigationTextLength($: ReturnType<typeof load>, element: cheerio.Element, maxChars: number): number {
  const navigation = $(element).find(NAVIGATION_CONTAINER_SELECTOR).toArray();
  const matchingNodes = new Set(navigation);
  const ancestorMembership = new Map<cheerio.Element, boolean>();
  let textLength = 0;
  for (const node of navigation) {
    let insideNavigation = false;
    const uninspected: cheerio.Element[] = [];
    for (let parent = node.parent; parent && parent !== element; parent = parent.parent) {
      if (matchingNodes.has(parent)) { insideNavigation = true; break; }
      const cached = ancestorMembership.get(parent);
      if (cached !== undefined) { insideNavigation = cached; break; }
      uninspected.push(parent);
    }
    for (const ancestor of uninspected) ancestorMembership.set(ancestor, insideNavigation);
    if (insideNavigation) continue;
    const length = normalizeExtractedText($(node).text()).length;
    if (length) textLength += length + (textLength ? 1 : 0);
    if (textLength >= maxChars) return maxChars;
  }
  return textLength;
}

function scoreExtractionCandidate(
  $: ReturnType<typeof load>,
  element: cheerio.Element,
  selector: string,
  preferredContentTerms: readonly string[]
): ScoredExtractionCandidate {
  const candidate = $(element);
  const fullText = normalizeExtractedText(candidate.text());
  const scoringText = fullText.slice(0, MAX_CANDIDATE_SCORE_CHARS);
  const scoringTextLength = scoringText.length;
  const words = tokenizeExtractedText(scoringText);
  const sentenceCount = scoringText.match(/[.!?。！？]+(?:\s|$)/g)?.length ?? 0;
  const sentenceDensity = clampUnitMetric(sentenceCount / Math.max(1, words.length / 24));

  let paragraphTextLength = 0;
  candidate.find('p').slice(0, MAX_REPETITION_SEGMENTS).each((_, paragraph) => {
    paragraphTextLength += normalizeExtractedText($(paragraph).text())
      .slice(0, MAX_CANDIDATE_SCORE_CHARS).length;
  });
  const paragraphDensity = clampUnitMetric(
    Math.min(scoringTextLength, paragraphTextLength) / Math.max(1, scoringTextLength)
  );

  const markupLength = Math.min(
    MAX_CANDIDATE_SCORE_CHARS,
    Math.max(scoringTextLength, candidate.html()?.length ?? 0)
  );
  const textDensity = clampUnitMetric(scoringTextLength / Math.max(1, markupLength));
  const textLengthScore = clampUnitMetric(scoringTextLength / 600);
  const termOverlap = contentTermOverlap(scoringText, preferredContentTerms);

  const linkTextLength = normalizeExtractedText(candidate.find('a').text())
    .slice(0, MAX_CANDIDATE_SCORE_CHARS).length;
  const linkDensity = clampUnitMetric(
    (candidate.is('a') ? scoringTextLength : Math.min(scoringTextLength, linkTextLength)) /
      Math.max(1, scoringTextLength)
  );

  const semanticNavigationTextLength = candidate.is(NAVIGATION_CONTAINER_SELECTOR)
    ? scoringTextLength
    : navigationTextLength($, element, scoringTextLength);
  const semanticNavigationDensity = clampUnitMetric(
    Math.min(scoringTextLength, semanticNavigationTextLength) / Math.max(1, scoringTextLength)
  );
  const navigationTermCount = words.reduce(
    (count, word) => count + (NAVIGATION_TERMS.has(word) ? 1 : 0),
    0
  );
  const navigationTermDensity = clampUnitMetric(navigationTermCount * 4 / Math.max(1, words.length));
  const navigationDensity = Math.max(semanticNavigationDensity, navigationTermDensity);

  const repeatedSegments: string[] = [];
  candidate
    .find('p, li, dt, dd, h1, h2, h3, h4, h5, h6, a')
    .slice(0, MAX_REPETITION_SEGMENTS)
    .each((_, segment) => {
      const segmentText = normalizeExtractedText($(segment).text()).slice(0, 240).toLowerCase();
      if (segmentText.length > 1) {
        repeatedSegments.push(segmentText);
      }
    });
  const segmentCounts = new Map<string, number>();
  for (const segment of repeatedSegments) {
    segmentCounts.set(segment, (segmentCounts.get(segment) ?? 0) + 1);
  }
  const duplicateSegmentCount = Array.from(segmentCounts.values()).reduce(
    (count, occurrences) => count + Math.max(0, occurrences - 1),
    0
  );
  const repetitionPenalty = clampUnitMetric(
    duplicateSegmentCount / Math.max(1, repeatedSegments.length)
  );
  const navigationPenalty = clampUnitMetric(
    linkDensity * 0.45 + navigationDensity * 0.4 + repetitionPenalty * 0.15
  );

  const positiveScore =
    sentenceDensity * 0.24 +
    paragraphDensity * 0.18 +
    textDensity * 0.14 +
    textLengthScore * 0.16 +
    termOverlap * 0.28;
  const qualityScore = clampUnitMetric(positiveScore * (1 - navigationPenalty * 0.65));

  const headings: string[] = [];
  candidate.find('h1, h2, h3').slice(0, 6).each((_, heading) => {
    const headingText = normalizeExtractedText($(heading).text());
    if (headingText.length > 0 && !headings.includes(headingText)) {
      headings.push(headingText);
    }
  });
  const headingText = boundExtractionMetadata(headings.join(' | '));

  return {
    element,
    selector: selector.slice(0, MAX_EXTRACTION_METADATA_CHARS),
    text: scoringText,
    ...(headingText ? { headingText } : {}),
    qualityScore,
    termOverlap,
    navigationPenalty,
    navigationDensity,
    linkDensity
  };
}

/**
 * Purpose: Parse and validate a user-provided URL for fetch usage.
 * Inputs/Outputs: raw URL string -> normalized URL object.
 * Edge cases: Rejects blank values, non-http(s) schemes, and credential-bearing URLs.
 */
export function assertHttpUrl(rawUrl: string): URL {
  //audit assumption: an empty URL is always invalid input; failure risk: ambiguous fetch target; expected invariant: non-empty URL string; handling strategy: fail fast with explicit error.
  if (!rawUrl || !rawUrl.trim()) {
    throw new Error('A URL is required for web fetching');
  }

  const parsed = new URL(rawUrl);
  //audit assumption: only network-safe protocols should be allowed; failure risk: local file or custom protocol abuse; expected invariant: protocol is http/https; handling strategy: reject unsupported protocol.
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Only http/https URLs are supported for web fetching');
  }

  //audit assumption: credentials in URLs are sensitive and unnecessary for this fetcher; failure risk: secret leakage in logs/telemetry and SSRF abuse; expected invariant: URL credentials absent; handling strategy: reject credential-bearing URLs.
  if (parsed.username || parsed.password) {
    throw new Error('URLs containing credentials are not allowed for web fetching');
  }

  return parsed;
}

function buildLinkBlock(links: FetchAndCleanLinkSummary[]): string {
  return links.length > 0
    ? `\n\n[LINKS]\n- ${links.map((link) => `${link.label} -> ${link.url}`).join('\n- ')}`
    : '';
}

/**
 * Purpose: Serialize cleaned text plus discovered links into the legacy string contract.
 * Inputs/Outputs: structured fetch document + max chars -> compact string payload.
 * Edge cases: Preserves the historical `[LINKS]` suffix while truncating the full payload safely.
 */
export function serializeFetchAndCleanDocument(
  document: Pick<FetchAndCleanDocument, 'text' | 'links'>,
  maxChars = getConfiguredMaxChars()
): string {
  const linkBlock = buildLinkBlock(document.links);
  return `${document.text}${linkBlock}`.slice(0, Math.min(Math.max(0, maxChars), HARD_MAX_CHARS));
}

/**
 * Purpose: Fetch a web page through SSRF-safe URL resolution and return structured cleaned content.
 * Inputs/Outputs: URL + optional max chars -> normalized text, absolute links, and legacy combined payload.
 * Edge cases: Blocks private/internal IP targets, enforces DNS-rebinding-safe host pinning,
 * and allows localhost only with explicit non-production opt-in.
 */
export async function fetchAndCleanDocument(
  url: string,
  maxChars = getConfiguredMaxChars(),
  options: FetchAndCleanOptions = {}
): Promise<FetchAndCleanDocument> {
  throwIfFetchCancelled(options);
  if (options.onRequestUrl) assertRequestUrlAllowed(assertHttpUrl(url).href, options.onRequestUrl);
  const fetchStartedAt = Date.now();
  const target = await resolveFetchTarget(url, options);
  throwIfFetchCancelled(options);
  const maxFetchBytes = getConfiguredMaxFetchBytes();
  const deadlineRemainingMs = typeof options.deadlineAt === 'number'
    ? Math.max(1, Math.trunc(options.deadlineAt - Date.now()))
    : HARD_MAX_FETCH_TIMEOUT_MS;
  const fetchTimeoutMs = Math.min(
    Math.max(1, options.timeoutMs ?? getConfiguredFetchTimeoutMs()),
    HARD_MAX_FETCH_TIMEOUT_MS,
    deadlineRemainingMs
  );
  const httpsAgent =
    target.parsedUrl.protocol === 'https:'
      ? new HttpsAgent({
          //audit assumption: HTTPS requests to pinned IPs still need hostname verification; failure risk: TLS validation failure or weakened cert checks; expected invariant: certificate validated against original hostname; handling strategy: set explicit SNI servername.
          servername: target.tlsServerName
        })
      : undefined;

  throwIfFetchCancelled(options);
  const response = await axios.get<string>(target.requestUrl.toString(), {
    data: undefined,
    timeout: fetchTimeoutMs,
    signal: options.signal,
    maxContentLength: maxFetchBytes,
    maxBodyLength: maxFetchBytes,
    // SSRF safety: redirects would bypass resolveFetchTarget IP pinning and Host/SNI controls.
    maxRedirects: 0,
    // SSRF safety: environment proxies can reroute a pinned request through an unvalidated target.
    proxy: false,
    responseType: 'text',
    headers: {
      Host: target.hostHeader,
      'User-Agent': getConfiguredUserAgent(),
      Accept: 'text/html,text/plain;q=0.9,*/*;q=0.8'
    },
    httpsAgent
  }).catch((error: unknown) => {
    // Axios wraps signal cancellation in its own error. Restore the caller's
    // exact abort reason, or the canonical deadline error, before returning.
    throwIfFetchCancelled(options);
    throw error;
  }).finally(() => {
    httpsAgent?.destroy();
  });
  throwIfFetchCancelled(options);
  const fetchElapsedMs = Date.now() - fetchStartedAt;

  const contentType = String(response.headers['content-type'] ?? '').split(';', 1)[0].trim().toLowerCase();
  const responseText = typeof response.data === 'string' ? response.data : String(response.data ?? '');
  return extractFetchAndCleanDocument(target.parsedUrl.href, responseText, contentType, maxChars, options, fetchElapsedMs);
}

/** Validate original accepted bytes before any opt-in document projection can remove content. */
export function assertSupportedFetchAndCleanBody(responseText: string, contentType: string): void {
  if (contentType && !['text/html', 'text/plain', 'application/xhtml+xml', 'application/json'].includes(contentType)) {
    throw new Error(`Unsupported content type for web fetching: ${contentType}`);
  }
  const binarySample = responseText.slice(0, 8192);
  const binaryControlCount = binarySample.match(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffd]/g)?.length ?? 0;
  if (binarySample.includes('\u0000') || binaryControlCount / Math.max(1, binarySample.length) > 0.03) {
    throw new Error('Unsupported binary-like content for web fetching');
  }
}

interface OpenedDocument { $: ReturnType<typeof load>; primaryScopeSelector: string; removeSelectors: readonly string[]; headingDenied(element: cheerio.Element): boolean }

/** Parse a page, drop its scripts and say what on it is no part of the document. */
function openDocument(html: string, options: FetchAndCleanOptions): OpenedDocument {
  const parserOptions = options.preservePrimaryContentHeading ? { sourceCodeLocationInfo: true } : undefined;
  const $ = load(html, parserOptions as Parameters<typeof load>[1]);
  let primaryScopeSelectors = (options.primaryContentSelectors?.length ? options.primaryContentSelectors : GAMING_PRIMARY_CONTENT_SELECTORS)
    .slice(0, MAX_EXTRACTION_SELECTORS).map(selector => selector.trim()).filter(Boolean);
  if (options.preservePrimaryContentHeading) {
    try { $(primaryScopeSelectors.join(',')); } catch {
      primaryScopeSelectors = primaryScopeSelectors.filter(selector => {
        try { $(selector); return true; } catch { return false; }
      });
    }
  }
  if (!primaryScopeSelectors.length) primaryScopeSelectors = [...GAMING_PRIMARY_CONTENT_SELECTORS];
  if (options.preservePrimaryContentHeading) preservePrimaryContentSidebarLayouts($, primaryScopeSelectors);
  $('script, style, noscript').remove();
  const removeSelectors = (options.removeSelectors ?? []).slice(0, MAX_EXTRACTION_SELECTORS * 4);
  const headingDenied = (element: cheerio.Element): boolean => {
    if ($(element).closest('blockquote,[role="menu"]').length) return true;
    return removeSelectors.some(selector => {
      if (selector === 'header') return false;
      try { return Boolean($(element).closest(selector).length); } catch { return false; }
    });
  };
  return { $, primaryScopeSelector: primaryScopeSelectors.join(','), removeSelectors, headingDenied };
}

function removeFurniture({ $, primaryScopeSelector, removeSelectors, headingDenied }: OpenedDocument, options: FetchAndCleanOptions): void {
  for (const selector of removeSelectors) {
    try {
      if (options.preservePrimaryContentHeading && selector === 'header') {
        $(selector).each((_, header) => {
          throwIfFetchCancelled(options);
          const node = $(header);
          const scope = node.parent();
          const heading = scope.is(primaryScopeSelector) && !headingDenied(header)
            ? node.find('h1').slice(0, 6).filter((__, element) => !headingDenied(element)
              && $(element).closest(primaryScopeSelector).get(0) === scope.get(0)).first() : undefined;
          if (heading?.length) node.replaceWith(heading);
          else node.remove();
        });
      } else $(selector).remove();
    } catch {
      // Optional caller-owned extraction selectors must never break the generic body fallback.
    }
    throwIfFetchCancelled(options);
  }
}

/** The parsed page without the parts that extraction removes. */
export function loadDocumentWithoutFurniture(html: string, options: FetchAndCleanOptions): ReturnType<typeof load> {
  const opened = openDocument(html, options);
  removeFurniture(opened, options);
  return opened.$;
}

/** Reuse the bounded extractor after resolver-controlled acquisition, without another network request. */
export function extractFetchAndCleanDocument(
  url: string,
  responseText: string,
  contentType: string,
  maxChars: number,
  options: FetchAndCleanOptions = {},
  fetchElapsedMs = 0
): FetchAndCleanDocument {
  throwIfFetchCancelled(options);
  const parsedUrl = assertHttpUrl(url);
  const selectedTextCeiling = options.retainFullSelectedText && Number.isFinite(options.maxSelectedTextChars)
    ? Math.min(HARD_MAX_SELECTED_TEXT_CHARS, Math.max(0, Math.trunc(options.maxSelectedTextChars!)))
    : HARD_MAX_CHARS;
  const boundedMaxChars = Math.min(Math.max(0, Number.isFinite(maxChars) ? Math.trunc(maxChars) : 0), selectedTextCeiling);
  assertSupportedFetchAndCleanBody(responseText, contentType);

  if (options.onRawDocument) {
    const rawDocumentMaxChars = Math.min(
      Math.max(0, options.rawDocumentMaxChars ?? boundedMaxChars),
      HARD_MAX_FETCH_BYTES
    );
    try {
      options.onRawDocument({
        body: responseText.slice(0, rawDocumentMaxChars),
        contentType,
        truncated: responseText.length > rawDocumentMaxChars
      });
    } catch {
      // Optional caller-owned raw-document inspection must not break the safe article fallback.
    }
    throwIfFetchCancelled(options);
  }

  throwIfFetchCancelled(options);
  const extractionStartedAt = Date.now();
  const opened = openDocument(responseText, options);
  const { $, headingDenied, primaryScopeSelector } = opened;
  const rawTextLength = normalizeExtractedText($('body').text()).length;
  const articleOwner = options.preservePrimaryContentHeading && (options.originalArticleScope || options.originalArticleHeading)
    ? readGamingArticleOwner($, headingDenied) : undefined;
  const scopedArticle = articleOwner && options.originalArticleScope
    ? readGamingArticleScope($, headingDenied, articleOwner) : undefined;
  removeFurniture(opened, options);
  $('br').replaceWith(' ');
  if (options.preserveBlockBoundaries) {
    // Source formatting inside text is not a block boundary. Headings,
    // paragraphs and list items become lines; other containers stay inline.
    $('body').find('*').addBack().contents().each((_, node) => {
      if (node.type === 'text') node.data = (node.data ?? '').replace(/\s+/gu, ' ');
    });
    $('p, h1, h2, h3, h4, h5, h6, li, dt, dd').prepend('\n').append('\n');
    $('div, section, article, tr, td').append(' ');
  } else {
    $('p, h1, h2, h3, h4, h5, h6, li, dt, dd, div, section, article, tr, td').append(' ');
  }
  const selectedTextOf = (element: cheerio.Element): string => options.preserveBlockBoundaries
    ? normalizeGamingDocumentTextBlocks($(element).text()) : normalizeExtractedText($(element).text());

  const bodyText = normalizeExtractedText($('body').text());
  const bodyElement = $('body').get(0);
  const bodyCandidate = bodyElement
    ? scoreExtractionCandidate($, bodyElement, 'body', options.preferredContentTerms ?? [])
    : {
        selector: 'body',
        text: bodyText,
        qualityScore: 0,
        termOverlap: 0,
        navigationPenalty: 0,
        navigationDensity: 0,
        linkDensity: 0
      };
  const candidates: ScoredExtractionCandidate[] = [];
  const seenCandidateElements = new Set<cheerio.Element>();
  const primarySelectors = (options.primaryContentSelectors ?? []).slice(0, MAX_EXTRACTION_SELECTORS);
  const selectionSelectors = [...new Set([...primarySelectors, ...(options.preferredContentSelectors ?? []).slice(0, MAX_EXTRACTION_SELECTORS)])]
    .slice(0, MAX_EXTRACTION_SELECTORS);
  for (const selector of selectionSelectors) {
    if (candidates.length >= MAX_EXTRACTION_CANDIDATES) {
      break;
    }
    try {
      $(selector).each((_, element) => {
        if (candidates.length >= MAX_EXTRACTION_CANDIDATES) {
          return false;
        }
        if (seenCandidateElements.has(element)) {
          return;
        }
        seenCandidateElements.add(element);
        const candidate = scoreExtractionCandidate(
          $,
          element,
          selector,
          options.preferredContentTerms ?? []
        );
        candidate.primaryContent = primarySelectors.includes(selector);
        candidates.push(candidate);
      });
    } catch {
      // Invalid optional selectors degrade to the next selector and then the generic body.
    }
  }

  const minimumUsefulLength = bodyText.length < 120 ? 1 : 80;
  const usablePrimaryCandidates = candidates.filter(candidate => candidate.primaryContent
    && candidate.text.length >= minimumUsefulLength && candidate.qualityScore >= MIN_PREFERRED_CONTAINER_SCORE);
  // Prefer a usable publisher article body over its article/main shell. A class
  // name alone must not let a smaller, weaker sibling card displace the guide.
  // Keep the existing bounded scores and ignore ancestors/descendants here.
  const specificPrimaryCandidates = usablePrimaryCandidates.filter(candidate =>
    !/^(?:article|main|\.article|#main|\[role=(?:'main'|"main"|main)\])$/u.test(candidate.selector)
    && !candidate.selector.includes('*=')
    && candidate.element && !$(candidate.element).is(NAVIGATION_CONTAINER_SELECTOR)
    && !usablePrimaryCandidates.some(other => other.element
      && other.text.length > candidate.text.length
      && other.qualityScore > candidate.qualityScore
      && !contains(other.element, candidate.element!)
      && !contains(candidate.element!, other.element)));
  const primaryCandidates = specificPrimaryCandidates.length ? specificPrimaryCandidates : usablePrimaryCandidates;
  const bestPreferredCandidate = (primaryCandidates.length ? primaryCandidates : candidates)
    .reduce<ScoredExtractionCandidate | undefined>((best, candidate) => {
    if (!best || candidate.qualityScore > best.qualityScore) {
      return candidate;
    }
    if (candidate.qualityScore === best.qualityScore && candidate.termOverlap > best.termOverlap) {
      return candidate;
    }
    if (
      candidate.qualityScore === best.qualityScore &&
      candidate.termOverlap === best.termOverlap &&
      candidate.text.length > best.text.length
    ) {
      return candidate;
    }
    return best;
  }, undefined);
  const selectedCandidate = bestPreferredCandidate &&
    bestPreferredCandidate.text.length >= minimumUsefulLength &&
    bestPreferredCandidate.qualityScore >= MIN_PREFERRED_CONTAINER_SCORE
    ? bestPreferredCandidate
    : bodyCandidate;
  if (options.preserveBlockBoundaries && selectedCandidate.element) {
    // A sentence-like heading would otherwise be indistinguishable from
    // a factual paragraph in the selected text. Use the existing Markdown
    // heading convention only for those ambiguous labels. Leave the
    // parser-derived title and heading metadata intact for identity checks.
    $(selectedCandidate.element).find('h1, h2, h3, h4, h5, h6').each((_, node) => {
      if (node.type !== 'tag') return;
      const heading = $(node);
      if (/[.!]$/u.test(heading.text().trim())) {
        const boundary = node.children[0];
        if (boundary?.type === 'text') {
          const marker = '#'.repeat(Number(node.tagName.slice(1)));
          boundary.data = '\n' + marker + ' ' + (boundary.data ?? '').trimStart();
        }
      }
    });
  }
  // Keep only the winning element, not full document copies for every scoring candidate.
  let selectedText = options.retainFullSelectedText && selectedCandidate.element
    ? selectedTextOf(selectedCandidate.element)
    : selectedCandidate.text;
  let headingText = selectedCandidate.headingText;
  if (options.preservePrimaryContentHeading && selectedCandidate.element) {
    const selectedElement = selectedCandidate.element;
    type LocatedElement = cheerio.Element & { sourceCodeLocation?: { startOffset: number; endTag?: unknown } };
    const selectedLocation = (selectedElement as LocatedElement).sourceCodeLocation;
    const semanticScopeSelector = 'article,main,[role="main"]';
    const selectedScope = $(selectedElement);
    const containedScope = selectedScope.find(semanticScopeSelector).first();
    // A reviewed class container may wrap the independent article rather than
    // sit inside it. Incidental cards or surrounding prose cannot supply this boundary.
    const containedArticleOwnsText = !selectedScope.is(semanticScopeSelector) && containedScope.length > 0
      && !headingDenied(containedScope.get(0)!)
      && normalizeExtractedText(containedScope.text()) === normalizeExtractedText(selectedScope.text());
    let scope = $(selectedElement).closest(primaryScopeSelector);
    // Search nearest scopes only; an independent article's own subject wins.
    for (let depth = 0; depth < 6 && scope.length; depth++, scope = scope.parent().closest(primaryScopeSelector)) {
      throwIfFetchCancelled(options);
      const heading = scope.children('h1').slice(0, 6).filter((_, element) => !headingDenied(element)).first();
      if (!heading.length) {
        // A missing H1 does not make an independent semantic article inherit
        // the subject of its enclosing page or another article.
        if (scope.is(semanticScopeSelector) && !headingDenied(scope.get(0)!)
          || scope.get(0) === selectedElement && containedArticleOwnsText) break;
        continue;
      }
      const headingElement = heading.get(0)!;
      if (headingElement === selectedElement || contains(selectedElement, headingElement)) {
        // A class body is not an independent article boundary: its own heading
        // must not conceal an earlier enclosing article's acquired subject.
        if (scope.is(semanticScopeSelector)) break;
        continue;
      }
      const location = (headingElement as LocatedElement).sourceCodeLocation;
      // A later recommendation cannot become the acquired article opening.
      if (!location || !selectedLocation || location.startOffset >= selectedLocation.startOffset) break;
      if (!location.endTag || contains(headingElement, selectedElement)) throw new Error('Incomplete primary article heading');
      const acquiredHeading = boundExtractionMetadata(heading.text());
      if (acquiredHeading) {
        const opening = options.preserveBlockBoundaries && /[.!]$/u.test(acquiredHeading) ? '# ' + acquiredHeading : acquiredHeading;
        selectedText = `${opening}${options.preserveBlockBoundaries ? '\n' : ' '}${selectedText}`;
        if (!options.retainFullSelectedText) selectedText = selectedText.slice(0, MAX_CANDIDATE_SCORE_CHARS);
        headingText = boundExtractionMetadata([acquiredHeading, headingText].filter(Boolean).join(' | '));
      }
      break;
    }
  }
  const cleanedText = options.retainFullSelectedText ? selectedText.slice(0, boundedMaxChars) : selectedText;
  const extractionStrategy = selectedCandidate.selector;
  const documentTitle = boundExtractionMetadata($('title').first().text());
  const originalScope = options.originalArticleScope;
  const selectedArticle = articleOwner && selectedCandidate.element && cleanedText === selectedText
    && $(selectedCandidate.element).closest(GAMING_ARTICLE_REGION_SELECTOR).get(0) === articleOwner.article;
  const articleRestrictionsBound = selectedArticle && articleOwner.heading === options.originalArticleHeading;
  const originalContinuation = originalScope?.continuation;
  const localContinuation = scopedArticle?.metadata.continuation;
  // A selected sibling or quotation can repeat identical prose. Require
  // the selected subtree to contain each actual authored scope witness.
  const owns = (anchor?: cheerio.Element) => anchor && selectedCandidate.element
    && (selectedCandidate.element === anchor || contains(selectedCandidate.element, anchor));
  const ownsLead = owns(scopedArticle?.leadAnchor);
  const ownsContinuation = owns(scopedArticle?.continuationAnchor?.parent);
  const articleScope = selectedArticle && scopedArticle && originalScope
    && scopedArticle.metadata.label === originalScope.label && scopedArticle.metadata.heading === originalScope.heading
    ? { label: originalScope.label, heading: originalScope.heading,
        ...(ownsLead && originalScope.lead && scopedArticle.metadata.lead === originalScope.lead
          ? { lead: originalScope.lead,
              ...(ownsContinuation && originalContinuation && localContinuation?.heading === originalContinuation.heading
                && localContinuation.text === originalContinuation.text ? { continuation: originalContinuation } : {}) }
          : {}) }
    : undefined;

  options.onExtraction?.({
    strategy: extractionStrategy,
    rawTextLength,
    cleanedTextLength: selectedText.length,
    fetchElapsedMs,
    extractionElapsedMs: Date.now() - extractionStartedAt,
    selectedContainer: selectedCandidate.selector,
    qualityScore: roundUnitMetric(selectedCandidate.qualityScore),
    navigationPenalty: roundUnitMetric(selectedCandidate.navigationPenalty),
    navigationDensity: roundUnitMetric(selectedCandidate.navigationDensity),
    linkDensity: roundUnitMetric(selectedCandidate.linkDensity),
    candidateCount: candidates.length,
    ...(documentTitle ? { documentTitle } : {}),
    ...(headingText ? { headingText } : {}),
    ...(articleScope ? { articleScope } : {}),
    ...(articleRestrictionsBound ? { articleRestrictionsBound: true } : {})
  });

  const seenLinks = new Set<string>();
  const links: FetchAndCleanLinkSummary[] = [];
  $('a[href]').slice(0, HARD_MAX_LINKS * 4).each((_, el) => {
    const href = $(el).attr('href');
    if (!href) return;

    try {
      const resolved = new URL(href, parsedUrl);
      if (resolved.protocol !== 'http:' && resolved.protocol !== 'https:') {
        return;
      }

      if (seenLinks.has(resolved.href)) {
        return;
      }
      seenLinks.add(resolved.href);

      const anchorText = $(el).text().replace(/\s+/g, ' ').trim();
      const label = anchorText || resolved.href;
      links.push({ label, url: resolved.href });
    } catch {
      return;
    }
  });

  const limitedLinks = options.includeLinks === false
    ? []
    : links.slice(0, getConfiguredWebFetchMaxLinks());

  throwIfFetchCancelled(options);
  return {
    text: cleanedText,
    links: limitedLinks,
    combined: options.retainFullSelectedText && options.includeLinks === false && options.maxSelectedTextChars !== undefined
      ? cleanedText.slice(0, boundedMaxChars)
      : serializeFetchAndCleanDocument({ text: cleanedText, links: limitedLinks }, boundedMaxChars)
  };
}

/**
 * Purpose: Fetch a web page through SSRF-safe URL resolution and return cleaned text.
 * Inputs/Outputs: URL + optional max chars -> cleaned page text string.
 * Edge cases: Preserves the historical compact string payload for existing callers.
 */
export async function fetchAndClean(
  url: string,
  maxChars = getConfiguredMaxChars(),
  options: FetchAndCleanOptions = {}
): Promise<string> {
  throwIfFetchCancelled(options);
  const document = await fetchAndCleanDocument(url, maxChars, options);
  throwIfFetchCancelled(options);
  return document.combined;
}

/**
 * Purpose: Backward-compatible wrapper around global fetch for JSON/text responses.
 * Inputs/Outputs: URL + RequestInit -> parsed JSON object or raw text.
 * Edge cases: Throws detailed errors for non-2xx responses and JSON parse failures.
 */
export async function webFetcher<T = unknown>(
  url: string,
  options?: RequestInit
): Promise<T> {
  const res = await fetch(url, options);

  const contentType = res.headers.get('content-type') || '';
  const bodyText = await res.text();

  if (!res.ok) {
    const snippet = bodyText.replace(/\s+/g, ' ').trim().slice(0, 300);
    const bodyInfo = snippet ? ` Body: ${snippet}` : '';
    throw new Error(`Fetch failed for ${url}: ${res.status} ${res.statusText}.${bodyInfo}`);
  }

  if (contentType.includes('application/json')) {
    try {
      return JSON.parse(bodyText) as T;
    } catch (err) {
      throw new Error(`Failed to parse JSON response from ${url}: ${(err as Error).message}`);
    }
  }

  return bodyText as unknown as T;
}

export default webFetcher;

function isLocalhostIdentifier(hostname: string): boolean {
  const normalizedHostname = normalizeIpAddress(hostname).toLowerCase();
  return normalizedHostname === 'localhost' || normalizedHostname === '127.0.0.1' || normalizedHostname === '::1';
}

function isLocalDevelopmentBypassEnabled(hostname: string): boolean {
  const runtimeEnvironment = (process.env.NODE_ENV || '').toLowerCase();
  //audit assumption: localhost bypass is needed only for controlled local development/testing; failure risk: broad environment bypass weakens SSRF defenses; expected invariant: bypass requires explicit flag and non-production mode; handling strategy: gate by env + dedicated opt-in flag + localhost-only hostnames.
  if (runtimeEnvironment !== 'development' && runtimeEnvironment !== 'test') {
    return false;
  }
  if (process.env[LOCALHOST_FETCH_FLAG] !== 'true') {
    return false;
  }
  return isLocalhostIdentifier(hostname);
}

function parseIpv4Octets(ipv4Address: string): number[] | null {
  const octets = ipv4Address.split('.').map((segment) => Number(segment));
  if (octets.length !== 4 || octets.some((octet) => !Number.isInteger(octet) || octet < 0 || octet > 255)) {
    return null;
  }
  return octets;
}

function normalizeIpAddress(ipAddress: string): string {
  return ipAddress.startsWith('[') && ipAddress.endsWith(']')
    ? ipAddress.slice(1, -1)
    : ipAddress;
}

function isInternalIpv4(ipv4Address: string): boolean {
  const octets = parseIpv4Octets(ipv4Address);
  if (!octets) {
    return true;
  }

  const [first, second, third] = octets;

  //audit assumption: reserved/private IPv4 ranges are not safe fetch targets; failure risk: SSRF into internal services; expected invariant: externally routable destination; handling strategy: block known internal/reserved ranges.
  if (first === 0 || first === 10 || first === 127) return true;
  if (first === 169 && second === 254) return true;
  if (first === 172 && second >= 16 && second <= 31) return true;
  if (first === 192 && second === 0 && (third === 0 || third === 2)) return true; // IETF special-use and TEST-NET-1.
  if (first === 192 && second === 168) return true;
  if (first === 100 && second >= 64 && second <= 127) return true; // RFC 6598 carrier-grade NAT.
  if (first === 198 && (second === 18 || second === 19)) return true; // RFC 2544 benchmarking.
  if (first === 198 && second === 51 && third === 100) return true; // TEST-NET-2.
  if (first === 203 && second === 0 && third === 113) return true; // TEST-NET-3.
  if (first >= 224) return true; // Multicast, reserved, and limited broadcast ranges.

  return false;
}

function extractIpv4MappedIpv6(ipv6Address: string): string | null {
  const normalized = canonicalizeIpv6Address(ipv6Address);
  if (!normalized.startsWith('::ffff:')) {
    return null;
  }

  const mappedIpv4 = normalized.slice('::ffff:'.length);
  if (isIP(mappedIpv4) === 4) {
    return mappedIpv4;
  }

  const hexWords = mappedIpv4.split(':');
  if (hexWords.length !== 2) {
    return null;
  }

  const [high, low] = hexWords.map((word) => Number.parseInt(word, 16));
  if ([high, low].some((word) => !Number.isInteger(word) || word < 0 || word > 0xffff)) {
    return null;
  }

  return [
    (high >> 8) & 0xff,
    high & 0xff,
    (low >> 8) & 0xff,
    low & 0xff
  ].join('.');
}

function isLoopbackIpv6(ipv6Address: string): boolean {
  const normalized = canonicalizeIpv6Address(ipv6Address);
  if (normalized === '::1') {
    return true;
  }
  const mappedIpv4 = extractIpv4MappedIpv6(normalized);
  return mappedIpv4 !== null && parseIpv4Octets(mappedIpv4)?.[0] === 127;
}

function isInternalIpv6(ipv6Address: string): boolean {
  const normalized = canonicalizeIpv6Address(ipv6Address);

  //audit assumption: link-local, loopback, unspecified, and ULA IPv6 ranges are internal; failure risk: SSRF to local infrastructure; expected invariant: globally routable address; handling strategy: block internal IPv6 prefixes.
  if (normalized === '::' || normalized === '::1') return true;
  if (normalized.startsWith('fc') || normalized.startsWith('fd')) return true; // fc00::/7
  if (/^fe[89ab]/.test(normalized)) return true; // fe80::/10
  if (/^fe[c-f]/.test(normalized)) return true; // fec0::/10 deprecated site-local.
  if (normalized.startsWith('ff')) return true; // ff00::/8 multicast.
  if (normalized === '2001:db8' || normalized.startsWith('2001:db8:')) return true; // Documentation prefix.

  const mappedIpv4 = extractIpv4MappedIpv6(normalized);
  if (mappedIpv4 !== null) {
    return isInternalIpv4(mappedIpv4);
  }

  return false;
}

function canonicalizeIpv6Address(ipv6Address: string): string {
  // Use the same standard parser as URL admission, including equivalent expanded/mapped spellings.
  return normalizeIpAddress(new URL(`http://[${normalizeIpAddress(ipv6Address)}]/`).hostname).toLowerCase();
}

function isGamingPublicIpv6(ipv6Address: string): boolean {
  const normalized = canonicalizeIpv6Address(ipv6Address);
  const [firstWord, secondWord] = normalized.split(':');
  const first = Number.parseInt(firstWord, 16);
  const second = secondWord ? Number.parseInt(secondWord, 16) : 0;
  // Public Gaming acquisition admits ordinary global unicast only. This excludes unspecified,
  // mapped/compatible, NAT64, discard, local, and multicast destinations without address translation.
  if (first < 0x2000 || first > 0x3fff || !Number.isFinite(first)) return false;
  if (first === 0x2001 && second <= 0x01ff) return false; // Special-purpose 2001::/23.
  if (first === 0x2002) return false; // Deprecated 6to4 transition range.
  if (first === 0x3fff && second <= 0x0fff) return false; // Documentation 3fff::/20.
  return !isInternalIpv6(normalized);
}

function isInternalIpAddress(ipAddress: string): boolean {
  const normalizedIpAddress = normalizeIpAddress(ipAddress);
  const ipFamily = isIP(normalizedIpAddress);
  if (ipFamily === 4) {
    return isInternalIpv4(normalizedIpAddress);
  }
  if (ipFamily === 6) {
    return isInternalIpv6(normalizedIpAddress);
  }
  return true;
}

function isLoopbackAddress(ipAddress: string): boolean {
  const normalizedIpAddress = normalizeIpAddress(ipAddress);
  const ipFamily = isIP(normalizedIpAddress);
  if (ipFamily === 4) {
    return parseIpv4Octets(normalizedIpAddress)?.[0] === 127;
  }
  if (ipFamily === 6) {
    return isLoopbackIpv6(normalizedIpAddress);
  }
  return false;
}

function assertAllowedResolvedAddress(ipAddress: string, allowLoopbackForLocalDevelopment: boolean): void {
  //audit assumption: resolved address must remain public unless explicit localhost development mode is active; failure risk: DNS-rebinding SSRF to internal networks; expected invariant: non-internal IP destination; handling strategy: reject internal ranges with narrow loopback exception.
  if (isInternalIpAddress(ipAddress)) {
    if (allowLoopbackForLocalDevelopment && isLoopbackAddress(ipAddress)) {
      return;
    }
    throw new Error('Private/internal IP addresses are not allowed for security reasons');
  }
}

function choosePreferredAddress(addresses: Array<{ address: string; family: IpFamily }>): {
  address: string;
  family: IpFamily;
} {
  const preferredIpv4 = addresses.find((entry) => entry.family === 4);
  return preferredIpv4 || addresses[0];
}

function formatPinnedHostname(address: string, family: IpFamily): string {
  const normalizedAddress = normalizeIpAddress(address);
  return family === 6 ? `[${normalizedAddress}]` : normalizedAddress;
}

async function resolveHostnameAddresses(
  hostname: string,
  options: Pick<FetchAndCleanOptions, 'signal' | 'deadlineAt'>
): Promise<Array<{ address: string; family: IpFamily }>> {
  throwIfFetchCancelled(options);
  const resolver = new Resolver();
  let cancellationReason: Error | undefined;
  let deadlineTimer: ReturnType<typeof setTimeout> | undefined;

  const cancelResolver = (reason: Error): void => {
    if (cancellationReason) {
      return;
    }

    cancellationReason = reason;
    resolver.cancel();
  };
  const onAbort = (): void => {
    cancelResolver(
      options.signal?.reason instanceof Error
        ? options.signal.reason
        : createFetchAbortError('web fetch aborted')
    );
  };
  const scheduleDeadlineCancellation = (): void => {
    if (typeof options.deadlineAt !== 'number' || !Number.isFinite(options.deadlineAt)) {
      return;
    }

    const remainingMs = options.deadlineAt - Date.now();
    if (remainingMs <= 0) {
      cancelResolver(createFetchAbortError('web fetch deadline exceeded'));
      return;
    }

    deadlineTimer = setTimeout(
      scheduleDeadlineCancellation,
      Math.min(remainingMs, MAX_TIMER_DELAY_MS)
    );
    deadlineTimer.unref();
  };

  if (options.signal) {
    options.signal.addEventListener('abort', onAbort, { once: true });
  }
  scheduleDeadlineCancellation();

  try {
    throwIfFetchCancelled(options);
    const results = await Promise.allSettled([
      resolver.resolve4(hostname),
      resolver.resolve6(hostname)
    ]);
    if (cancellationReason) {
      throw cancellationReason;
    }
    throwIfFetchCancelled(options);

    const addresses: Array<{ address: string; family: IpFamily }> = [];
    if (results[0].status === 'fulfilled') {
      addresses.push(...results[0].value.map((address) => ({ address, family: 4 as const })));
    }
    if (results[1].status === 'fulfilled') {
      addresses.push(...results[1].value.map((address) => ({ address, family: 6 as const })));
    }

    if (addresses.length === 0) {
      const firstFailure = results.find(
        (result): result is PromiseRejectedResult => result.status === 'rejected'
      );
      throw firstFailure?.reason instanceof Error
        ? firstFailure.reason
        : new Error('Failed to resolve URL hostname to an IP address');
    }

    return addresses;
  } finally {
    if (deadlineTimer) {
      clearTimeout(deadlineTimer);
    }
    if (options.signal) {
      options.signal.removeEventListener('abort', onAbort);
    }
  }
}

async function resolveFetchTarget(
  rawUrl: string,
  options: Pick<FetchAndCleanOptions, 'signal' | 'deadlineAt'> = {},
  allowLocalDevelopment = true
): Promise<ResolvedFetchTarget> {
  throwIfFetchCancelled(options);
  const parsedUrl = assertHttpUrl(rawUrl);
  const normalizedHostname = normalizeIpAddress(parsedUrl.hostname).toLowerCase();
  const allowLoopbackForLocalDevelopment = allowLocalDevelopment && isLocalDevelopmentBypassEnabled(normalizedHostname);

  const ipFamily = isIP(normalizedHostname);
  let resolvedAddresses: Array<{ address: string; family: IpFamily }>;
  if (normalizedHostname === 'localhost') {
    resolvedAddresses = [
      { address: '127.0.0.1', family: 4 },
      { address: '::1', family: 6 }
    ];
  } else if (ipFamily === 0) {
    resolvedAddresses = await resolveHostnameAddresses(normalizedHostname, options);
  } else {
    resolvedAddresses = [{ address: normalizedHostname, family: ipFamily as IpFamily }];
  }
  throwIfFetchCancelled(options);

  //audit assumption: DNS lookup must yield at least one concrete address; failure risk: empty resolution bypasses validation path; expected invariant: one or more resolved addresses; handling strategy: hard fail on empty result.
  if (resolvedAddresses.length === 0) {
    throw new Error('Failed to resolve URL hostname to an IP address');
  }

  //audit assumption: all resolved addresses must be validated, not just the first record; failure risk: mixed public/private DNS answers enabling SSRF via fallback selection; expected invariant: every candidate address is safe; handling strategy: reject if any resolved address is internal.
  for (const entry of resolvedAddresses) {
    assertAllowedResolvedAddress(entry.address, allowLoopbackForLocalDevelopment);
    if (!allowLocalDevelopment && entry.family === 6 && !isGamingPublicIpv6(entry.address)) {
      throw new Error('Private/internal IP addresses are not allowed for security reasons');
    }
  }

  const selectedAddress = choosePreferredAddress(resolvedAddresses);
  const requestUrl = new URL(parsedUrl.toString());
  requestUrl.hostname = formatPinnedHostname(selectedAddress.address, selectedAddress.family);

  return {
    parsedUrl,
    requestUrl,
    hostHeader: parsedUrl.host,
    tlsServerName: parsedUrl.hostname
  };
}
