import type { GamingKnowledgeProvenanceRecord } from '@core/db/repositories/gamingSourceRepository.js';
import { findActiveGamingSourceIdentities, searchActiveGamingKnowledge } from '@core/db/repositories/gamingSourceRepository.js';
import { logger } from '@platform/logging/structuredLogging.js';
import {
  MAX_STORED_GAMING_CANDIDATES,
  buildStoredGamingLexicalQuery,
  projectStoredGamingEvidenceCandidates,
  selectStoredGamingEvidence as selectStoredGamingEvidenceCore,
  formatStoredGamingEvidence as formatStoredGamingEvidenceCore,
  type GamingStoredEvidenceCandidate,
  type GamingStoredEvidenceLimits,
  type GamingStoredKnowledgeContext,
  type GamingStoredKnowledgeInput,
  type GamingStoredPatchResolver
} from '@shared/gaming/gamingStoredEvidenceCore.js';
import { GAMING_BUILD_RESOURCE_HARD_LIMITS } from './gamingBuildResourceSchema.js';
import { GAMING_DURABLE_DOCUMENT_LIMITS } from './gamingDurableDocumentChunks.js';
import { getGamingRagChunkChars, getGamingRagMaxChunks, getGamingRagMaxSources, getGamingReadingContextMaxChars, getGamingReadingMaxRecords,
  getGamingWebContextMaxChars } from './gamingConfig.js';
import { canonicalizeGamingGameName, detectGamingLeadingGameAlias } from './gamingGameDetection.js';
import { normalizeGamingGameIdentity } from '@shared/gaming/gamingGameIdentity.js';
import { gamingQuestionWords } from '@shared/gaming/gamingProgressionPolicy.js';
import { buildGamingRetrievalTerms, GAMING_RETRIEVAL_POLICY_VERSION } from '@shared/gaming/gamingRetrievalPolicy.js';
import { assessGamingClearEvidence, assessGamingRequestCoverage } from '@shared/gaming/gamingClearEvidence.js';
import { GAMING_CLEAR_POLICY_VERSION, parseGamingClearAssessment } from '@shared/gaming/gamingClearPolicy.js';
import { gamingSourceHasAuthorityRestriction } from '@shared/gaming/gamingSourceAuthority.js';
import { gamingJudgeSpan, gamingRecordJudgeSpan, gamingRecordWitnessWithheld, gamingSourceScopeLines } from '@shared/gaming/gamingJudgeEvidence.js';
import { FINAL_SELECTION_RESERVE_CHARS, selectGamingSemanticEvidence } from '@shared/gaming/gamingSemanticSelection.js';
import { selectGamingGameScopedDocument, selectGamingSourceEditionScopedEvidence } from '@shared/gaming/gamingStructuralEvidence.js';

export { buildStoredGamingLexicalQuery } from '@shared/gaming/gamingStoredEvidenceCore.js';
export type {
  GamingStoredEvidenceChunk,
  GamingStoredKnowledgeInput,
  GamingStoredKnowledgeSource,
  GamingStoredKnowledgeContext
} from '@shared/gaming/gamingStoredEvidenceCore.js';

type PatchResolver = GamingStoredPatchResolver<GamingKnowledgeProvenanceRecord>;
const MAX_CONCURRENT_LOOKUPS = 4;
/** Stored records that are read: the best matches, and the ones that stand nearest to them. The repository returns as many at once. */
const MAX_READ_RECORDS = 50;
/** The rank of a record that shares no word with the question, as for a submitted page. */
const MIN_READ_RELEVANCE = 0.01;
let activeLookups = 0;

function boundedInteger(value: number | undefined, fallback: number, min: number, max: number): number {
  return Number.isFinite(value) ? Math.max(min, Math.min(max, Math.trunc(value!))) : fallback;
}

/** Where a record stands on its page. One that holds a whole page has no place recorded. An unreadable place is none: that record
 * is left out later, and must not fail the lookup of the others. */
function pagePosition({ normalized }: GamingKnowledgeProvenanceRecord): number | undefined {
  const ordinal = (normalized?.chunk as { ordinal?: unknown } | undefined)?.ordinal ?? 0;
  return typeof ordinal === 'number' && Number.isInteger(ordinal) && ordinal >= 0 && ordinal < GAMING_DURABLE_DOCUMENT_LIMITS.maxChunks ? ordinal : undefined;
}

function getStoredGamingEvidenceLimits(reading = false): GamingStoredEvidenceLimits {
  return {
    chunkChars: getGamingRagChunkChars(),
    maxChunks: reading ? getGamingReadingMaxRecords() : getGamingRagMaxChunks(),
    maxSources: reading ? getGamingReadingMaxRecords() : getGamingRagMaxSources(),
    maxContextChars: reading ? getGamingReadingContextMaxChars() : getGamingWebContextMaxChars(),
    structuredEvidenceChars: GAMING_BUILD_RESOURCE_HARD_LIMITS.maxEvidenceChars
  };
}

/** Bind runtime configuration to the production-shared pure selection policy. */
export function selectStoredGamingEvidence(records: readonly GamingKnowledgeProvenanceRecord[], input: GamingStoredKnowledgeInput,
  resolvePatch: PatchResolver = () => undefined, openings: readonly GamingKnowledgeProvenanceRecord[] = []): GamingStoredEvidenceCandidate[] {
  const validatedRecords = records.slice(0, input.semanticEvidence ? MAX_READ_RECORDS : MAX_STORED_GAMING_CANDIDATES).map(record => {
    const assessment = parseGamingClearAssessment(record.provenance?.gamingClear);
    const bound = assessment?.profile === 'source'
      && assessment.subjectHash === (record.provenance?.approvedContentHash ?? record.revisionId);
    // An invalidated explicit approval cannot fall back to independently stored
    // applicability and regain its old identity authority. Keep its text and
    // restrictions readable, but require source reassessment before generation.
    const priorAssessmentInvalid = record.provenance?.gamingClear !== undefined && !bound;
    // An unassessed historical revision has no independent acquired-identity
    // proof. Keep its text readable, but do not let a complete old game snapshot
    // regain generation authority before a current server-owned reassessment.
    const identityProofMissing = !bound && record.provenance?.sourceIdentityPolicyVersion !== GAMING_CLEAR_POLICY_VERSION;
    const acquiredApplicability = record.provenance?.acquiredApplicability;
    const provenance = (priorAssessmentInvalid || identityProofMissing) && acquiredApplicability && typeof acquiredApplicability === 'object'
      && !Array.isArray(acquiredApplicability) ? { ...record.provenance,
        acquiredApplicability: { ...acquiredApplicability, metadataUnverified: true } } : record.provenance;
    return { ...record, provenance, ...(input.semanticEvidence ? { relevance: Math.max(record.relevance, MIN_READ_RELEVANCE) } : {}),
      ...(bound ? { clearSourceAssessment: assessment } : {}) };
  });
  const limits = getStoredGamingEvidenceLimits(input.semanticEvidence);
  // Records that will be read are taken whole, like those of a submitted page. Shared words order them and refuse none.
  if (input.semanticEvidence) {
    const pool = projectStoredGamingEvidenceCandidates(validatedRecords, input, limits, resolvePatch);
    retainStoredJudgeSpans(pool, validatedRecords, input);
    retainStoredScopeLines(pool, [...openings, ...records]);
    return selectGamingSemanticEvidence(pool, input, limits, input.requiredSourceIds ?? [], FINAL_SELECTION_RESERVE_CHARS);
  }
  const selected = selectStoredGamingEvidenceCore(validatedRecords, input, limits, resolvePatch, assessGamingRequestCoverage);
  retainStoredJudgeSpans(selected, validatedRecords, input);
  return selected;
}

/** What each stored page says it is about, as for a submitted one: its beginning, and the sentences that name a version. */
function retainStoredScopeLines(pool: readonly GamingStoredEvidenceCandidate[], records: readonly GamingKnowledgeProvenanceRecord[]): void {
  for (const sourceId of new Set(pool.map(({ source }) => source.sourceId))) {
    const own = pool.filter(({ source }) => source.sourceId === sourceId);
    const opening = records.find(record => record.sourceId === sourceId && pagePosition(record) === 0);
    const spans = [...own].sort((left, right) => (left.evidence.ordinal ?? 0) - (right.evidence.ordinal ?? 0)).map(({ evidence }) => evidence.judgeSpan?.text);
    const scopeLines = gamingSourceScopeLines({ metadata: { title: opening?.title ?? undefined },
      text: [opening?.normalized?.text, ...spans].filter(text => typeof text === 'string').join('\n\n') });
    for (const { source } of own) source.scopeLines = scopeLines;
  }
}

/** Give each passage the range of its stored page that an answer is judged against. */
function retainStoredJudgeSpans(selected: readonly GamingStoredEvidenceCandidate[], validatedRecords: readonly GamingKnowledgeProvenanceRecord[],
  input: GamingStoredKnowledgeInput): void {
  for (const { evidence, source } of selected) {
    if (evidence.evidenceUnits?.length) continue;
    const records = validatedRecords.filter(record => record.sourceId === evidence.sourceId && record.publicUrl === evidence.publicUrl
      && record.revisionId === evidence.revisionId && !record.authorityReassessmentRequired
      && !gamingSourceHasAuthorityRestriction(record.provenance));
    const original = records.find(record => record.recordId === evidence.recordId);
    // A lexical search string can include the title, keywords and game name.
    // It is never substituted for the acquired text when judging an answer.
    evidence.judgeSpan = null;
    if (!original || typeof original.normalized?.text !== 'string') continue;
    let text = original.normalized.text;
    let start = evidence.startChar ?? 0;
    const end = start + text.length;
    if (evidence.ordinal !== undefined) {
      // Only join adjacent records whose original offsets and overlap agree.
      // Do not infer adjacency from relevance order or fill an unindexed gap.
      for (const delta of [-1, 1]) {
        const neighbors = records.filter(record => (record.normalized?.chunk as { ordinal?: number })?.ordinal === evidence.ordinal! + delta);
        if (neighbors.length !== 1) continue;
        const neighbor = neighbors[0];
        const other = neighbor.normalized.text;
        const bounds = neighbor.normalized.chunk as { startChar: number; endChar: number; totalChunks: number };
        if (neighbor.normalized.evidenceUnits !== undefined || neighbor.contentHash !== original.contentHash
          || neighbor.gameName !== original.gameName || neighbor.recordType !== original.recordType
          || bounds.totalChunks !== (original.normalized.chunk as { totalChunks: number }).totalChunks
          || typeof other !== 'string' || other.length > 2_000 || !Number.isSafeInteger(bounds.startChar)
          || !Number.isSafeInteger(bounds.endChar) || bounds.startChar < 0 || bounds.endChar > 1_000_000
          || bounds.endChar - bounds.startChar !== other.length) continue;
        const overlap = delta < 0 ? bounds.endChar - start : end - bounds.startChar;
        if (overlap < 0 || overlap > 240 || overlap >= other.length) continue;
        if (delta < 0 && text.startsWith(other.slice(other.length - overlap))) {
          text = other.slice(0, other.length - overlap) + text;
          start = bounds.startChar;
        } else if (delta > 0 && text.endsWith(other.slice(0, overlap))) text += other.slice(overlap);
      }
    }
    const document = { text, publicUrl: evidence.publicUrl };
    if (selectGamingGameScopedDocument(document, input.game).status !== 'unchanged') continue;
    const scope = selectGamingSourceEditionScopedEvidence(document, input, source.edition);
    if (scope.status === 'conflict' || scope.status === 'unverified' && scope.reasonCodes.length
      || scope.status === 'verified' && scope.text !== text) continue;
    const whole = input.semanticEvidence ? gamingRecordJudgeSpan(evidence, text, input, start) : null;
    if (input.semanticEvidence && !whole && gamingRecordWitnessWithheld(evidence, text, input, start)) continue;
    const span = whole ?? gamingJudgeSpan(evidence, text, input, start);
    const metadata = original.normalized.chunk as { totalChunks: number } | undefined;
    // A table row or a list item is stored whole, so the prose beside one is not cut there.
    const besideRecord = (ordinal: number) => records.some(record => (record.normalized?.chunk as { ordinal?: number })?.ordinal === ordinal
      && Array.isArray(record.normalized.evidenceUnits));
    // A window that starts with the end of the sentence before it does not cut into the next one.
    const startsWhole = start === 0 || /^\s*[.!?]["'\u201D\u2019)\]]*\s/u.test(text) || besideRecord(evidence.ordinal! - 1);
    if (span && metadata && (span.startChar === start + text.length - text.trimStart().length && !startsWhole
      || span.endChar === start + text.trimEnd().length && start + text.length === end
        && evidence.ordinal! + 1 < metadata.totalChunks && !besideRecord(evidence.ordinal! + 1))) continue;
    evidence.judgeSpan = span;
  }
}

/** Preserve the service formatter API while keeping configuration outside the core. */
export function formatStoredGamingEvidence(candidates: readonly GamingStoredEvidenceCandidate[], input: Pick<GamingStoredKnowledgeInput, 'sourceIndexOffset' | 'maxContextChars' | 'spoilerMode' | 'semanticEvidence'>): GamingStoredKnowledgeContext {
  return formatStoredGamingEvidenceCore(candidates, input, getStoredGamingEvidenceLimits(input.semanticEvidence));
}

export async function retrieveStoredGamingKnowledge(input: GamingStoredKnowledgeInput,
  options: { resolveVerifiedPatch: PatchResolver }): Promise<GamingStoredKnowledgeContext> {
  const startedAt = Date.now();
  const lexical = buildStoredGamingLexicalQuery(input.prompt, input.game, input.mode === 'guide' ? input : undefined);
  // "How do I use the ring?" holds no word that says enough for a search by words, because one of them is part of the title. Where
  // the evidence is read, the words that the question has of its own find the page, and the reading decides.
  const query = lexical.query || (input.semanticEvidence ? gamingQuestionWords(input).slice(0, 16).map(term => `"${term}"`).join(' OR ') : '');
  if ((!query && input.mode !== 'guide') || input.maxContextChars === 0 || getGamingWebContextMaxChars() === 0) return { context: '', sources: [] };
  input.signal?.throwIfAborted();
  const preciseGameKey = normalizeGamingGameIdentity(input.game).slice(0, 120);
  const gameKey = input.mode === 'guide' || input.hybridRetrieval ? preciseGameKey
    : canonicalizeGamingGameName(input.game).normalize('NFKC').toLowerCase()
      .replace(/[^a-z0-9]+/gu, '-').replace(/^-+|-+$/gu, '').slice(0, 160);
  // Recognition may request the precise source lookup, but never replace the
  // requested title with a franchise parent or strip an unfamiliar subtitle.
  const recognizedParent = detectGamingLeadingGameAlias(input.game).game;
  const resolveSourceIdentity = input.mode === 'guide' || input.hybridRetrieval || preciseGameKey !== gameKey
    || Boolean(recognizedParent && normalizeGamingGameIdentity(recognizedParent) !== preciseGameKey);
  let sourceKnown = false;
  let lexicalCandidateCount = 0;
  const lexicalRecordIds = new Set<string>();
  const eligible: GamingKnowledgeProvenanceRecord[] = [];
  let openings: GamingKnowledgeProvenanceRecord[] = [];
  let refillDeadlineReached = false;
  let records: GamingKnowledgeProvenanceRecord[];
  try {
    if (activeLookups >= MAX_CONCURRENT_LOOKUPS) throw Object.assign(new Error('Stored Gaming knowledge lookup capacity is busy.'), { name: 'GamingStoredKnowledgeLookupBusyError' });
    activeLookups += 1;
    const queryTimeoutMs = boundedInteger(input.queryTimeoutMs, 1_000, 1, 1_000);
    const controller = new AbortController();
    const relayAbort = () => controller.abort(input.signal?.reason);
    input.signal?.addEventListener('abort', relayAbort, { once: true });
    const timer = setTimeout(() => controller.abort(Object.assign(new Error('Stored Gaming knowledge lookup timed out.'), { name: 'TimeoutError' })), queryTimeoutMs);
    let rejectAbort: (() => void) | undefined;
    const aborted = new Promise<never>((_resolve, reject) => {
      rejectAbort = () => reject(controller.signal.reason);
      controller.signal.addEventListener('abort', rejectAbort, { once: true });
    });
    try {
      // The caller may leave after the deadline, but admission stays charged until the
      // actual pool waiter/query settles. Its aborted signal forbids stale DB work.
      const pending = Promise.resolve().then(async () => {
        const lookupStartedAt = Date.now();
        const identityInput = { game: input.game, ...((input.mode === 'guide' || input.hybridRetrieval) && input.edition ? { edition: input.edition } : {}), mode: input.hybridRetrieval ? undefined : input.mode };
        const identities = resolveSourceIdentity
          ? await findActiveGamingSourceIdentities(identityInput, { queryTimeoutMs, signal: controller.signal })
          : undefined;
        // Newly ingested precise titles can differ from the historical build/meta
        // alias key. Prefer their exact catalog scope, retaining the legacy fallback.
        let sources = input.mode === 'guide' || input.hybridRetrieval || identities?.length ? identities : undefined;
        let identityOffset = 0;
        sourceKnown = (input.mode === 'guide' || input.hybridRetrieval === true) && Boolean(sources?.length);
        controller.signal.throwIfAborted();
        // Catalog presence never substitutes for positively relevant gameplay evidence.
        if (!query || (sources && !sources.length)) return [];
        const sourceRevisions = new Map<string, string>();
        const invalidatedSources = new Set<string>();
        const collect = (page: readonly GamingKnowledgeProvenanceRecord[]) => {
          for (const record of page) {
            const duplicate = lexicalRecordIds.has(record.recordId);
            lexicalRecordIds.add(record.recordId);
            // A refresh or hold may commit between pages. Once observed, discard
            // that source for this lookup, including previously collected rows.
            const observedRevision = sourceRevisions.get(record.sourceId);
            if (record.authorityReassessmentRequired === true || gamingSourceHasAuthorityRestriction(record.provenance)
              || observedRevision !== undefined && observedRevision !== record.revisionId) {
              invalidatedSources.add(record.sourceId);
              for (let index = eligible.length - 1; index >= 0; index -= 1) {
                if (eligible[index].sourceId === record.sourceId) eligible.splice(index, 1);
              }
              continue;
            }
            if (invalidatedSources.has(record.sourceId) || duplicate) continue;
            sourceRevisions.set(record.sourceId, record.revisionId);
            eligible.push(record);
          }
        };
        /** The active records nearest to these places, read in the time that is left. */
        const readNear = async (near: Array<{ sourceId: string; ordinal: number }>, limit: number) => {
          const nearMs = queryTimeoutMs - (Date.now() - lookupStartedAt);
          if (!near.length || nearMs <= 0) return [];
          const page = await searchActiveGamingKnowledge({ gameKey: sources?.length ? preciseGameKey : gameKey, query,
            mode: input.hybridRetrieval ? undefined : input.mode, limit, near }, { queryTimeoutMs: nearMs, signal: controller.signal });
          controller.signal.throwIfAborted();
          return page;
        };
        let offset = 0;
        // Retained rows stay available to raw owner inspection. Refill the
        // generation pool past them rather than treating one full held page as
        // exhausted knowledge. Every page shares the original lookup deadline.
        while (eligible.length < MAX_STORED_GAMING_CANDIDATES) {
          controller.signal.throwIfAborted();
          const remainingMs = queryTimeoutMs - (Date.now() - lookupStartedAt);
          if (remainingMs <= 0) throw Object.assign(new Error('Stored Gaming knowledge lookup timed out.'), { name: 'TimeoutError' });
          const page = await searchActiveGamingKnowledge({ gameKey: sources?.length ? preciseGameKey : gameKey, query,
            mode: input.hybridRetrieval ? undefined : input.mode, limit: MAX_STORED_GAMING_CANDIDATES,
            ...(offset ? { offset } : {}), ...(sources ? { sourceIds: sources.map(source => source.sourceId) } : {}) },
          { queryTimeoutMs: remainingMs, signal: controller.signal });
          controller.signal.throwIfAborted();
          lexicalCandidateCount += page.length;
          collect(page);
          if (page.length < MAX_STORED_GAMING_CANDIDATES) {
            if (sources?.length === MAX_STORED_GAMING_CANDIDATES && eligible.length < MAX_STORED_GAMING_CANDIDATES) {
              identityOffset += sources.length;
              const identityRemainingMs = queryTimeoutMs - (Date.now() - lookupStartedAt);
              if (identityRemainingMs <= 0) throw Object.assign(new Error('Stored Gaming knowledge lookup timed out.'), { name: 'TimeoutError' });
              sources = await findActiveGamingSourceIdentities({ ...identityInput, offset: identityOffset },
                { queryTimeoutMs: identityRemainingMs, signal: controller.signal });
              controller.signal.throwIfAborted();
              if (sources.length) { offset = 0; continue; }
            }
            break;
          }
          offset += page.length;
        }
        eligible.splice(MAX_STORED_GAMING_CANDIDATES);
        if (input.semanticEvidence) {
          // Words find the page, and a word of its title finds every record of it. The passage that answers may share none with the
          // question, and a record that begins within a sentence is only shown with the one before it. So the best matches are read
          // with the records that stand nearest to them on the same pages.
          collect(await readNear(eligible.flatMap(record => {
            const ordinal = pagePosition(record);
            return ordinal === undefined ? [] : [{ sourceId: record.sourceId, ordinal }];
          }), MAX_READ_RECORDS));
          // The beginning of a page says which version, platform or mode it is about. It may stand far from all of them.
          const pages = new Set(eligible.map(({ sourceId }) => sourceId));
          for (const record of eligible) if (pagePosition(record) === 0) pages.delete(record.sourceId);
          openings = (await readNear([...pages].map(sourceId => ({ sourceId, ordinal: 0 })), pages.size))
            .filter(record => record.revisionId === sourceRevisions.get(record.sourceId) && !record.authorityReassessmentRequired
              && !gamingSourceHasAuthorityRestriction(record.provenance));
        }
        return [...eligible];
      }).finally(() => { activeLookups -= 1; });
      try {
        records = await Promise.race([pending, aborted]);
      } catch (error) {
        const timedOut = error instanceof Error && error.name === 'TimeoutError'
          || error !== null && typeof error === 'object' && 'code' in error && error.code === '57014'
            && error instanceof Error && /statement timeout/iu.test(error.message);
        if (input.signal?.aborted || !timedOut || !eligible.length) throw error;
        // Preserve only records whose authority survived every completed page.
        // Late query results cannot mutate this snapshot after deadline abort.
        records = eligible.slice(0, input.semanticEvidence ? MAX_READ_RECORDS : MAX_STORED_GAMING_CANDIDATES);
        refillDeadlineReached = true;
      }
    } finally {
      clearTimeout(timer);
      input.signal?.removeEventListener('abort', relayAbort);
      if (rejectAbort) controller.signal.removeEventListener('abort', rejectAbort);
    }
    input.signal?.throwIfAborted();
  } catch (error) {
    if (input.signal?.aborted) throw error;
    if (input.failOnUnavailable) throw error;
    logger.warn('gaming.stored_retrieval_failed', { module: 'gaming-stored-knowledge', mode: input.mode, errorType: error instanceof Error ? error.name : 'unknown' });
    return { context: '', sources: [], ...(sourceKnown ? { sourceKnown } : {}) };
  }
  // A page whose beginning could not be read in time may be about something else, and nobody would tell the reading.
  const opened = new Set([...openings, ...records].filter(record => pagePosition(record) === 0).map(({ sourceId }) => sourceId));
  if (input.semanticEvidence) records = records.filter(({ sourceId }) => opened.has(sourceId));
  const candidates = selectStoredGamingEvidence(records, input, options.resolveVerifiedPatch, openings);
  const result = formatStoredGamingEvidence(candidates, input);
  // Assess only passages that survived formatting. The assembled live/stored
  // set is assessed again before generation, allowing complementary evidence.
  const clearEvidenceAssessment = assessGamingClearEvidence(input, result, { identityVerified: true,
    ...(input.semanticEvidence ? { evidenceReading: true } : {}) });
  if (result.evidence?.length) result.clearEvidenceAssessment = clearEvidenceAssessment;
  logger.info('gaming.clear.evidence.completed', {
    rubricVersion: clearEvidenceAssessment.rubricVersion, profile: clearEvidenceAssessment.profile,
    policyProfile: clearEvidenceAssessment.policyProfile, subjectHash: clearEvidenceAssessment.subjectHash,
    assessmentMethod: clearEvidenceAssessment.assessmentMethod, assessmentStatus: clearEvidenceAssessment.assessmentStatus,
    dimensionScores: Object.fromEntries(Object.entries(clearEvidenceAssessment.dimensionScores).map(([key, value]) => [key, value.score])),
    overall: clearEvidenceAssessment.overall, decision: clearEvidenceAssessment.decision,
    reasonCodes: clearEvidenceAssessment.findings.map(finding => finding.code),
    blockingFindingCount: clearEvidenceAssessment.blockingFindings.length,
    elapsedMs: Date.now() - startedAt, budgetOutcome: 'within_existing_selection_budget'
  });
  const retrievalTerms = buildGamingRetrievalTerms(input);
  logger.info('gaming.stored_retrieval.completed', {
    ...(input.mode === 'guide' ? { retrievalPolicyVersion: GAMING_RETRIEVAL_POLICY_VERSION,
      requestTermCount: retrievalTerms.requestTerms.length, playerContextTermCount: retrievalTerms.contextTerms.length,
      effectiveSpoilerMode: input.spoilerMode ?? 'none' } : {}),
    lexicalCandidateCount, semanticCandidateCount: 0,
    mergedCandidateCount: lexicalRecordIds.size,
    ...(refillDeadlineReached ? { refillDeadlineReached: true } : {}),
    selectedChunkCount: result.evidence?.length ?? 0, selectedContextChars: result.context.length,
    ...(input.mode === 'guide' ? { sourceKnown } : {}),
    retrievalElapsedMs: Date.now() - startedAt
  });
  return { ...result, ...(input.mode === 'guide' || input.hybridRetrieval ? { sourceKnown } : {}) };
}
