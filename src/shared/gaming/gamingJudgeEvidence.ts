import { filterGamingDocumentInstructions } from '@services/gamingDocumentExtraction.js';
import { GAMING_CLEAR_POLICY_VERSION, gamingClearHash } from './gamingClearPolicy.js';
import { normalizeGamingDocumentTextBlocks } from './gamingDocumentTextNormalization.js';
import type { GamingEvidenceUnit } from './gamingEvidenceUnits.js';
import { buildGamingRetrievalTerms, gamingAttributableClaimText, gamingBlockRestriction, gamingDetachedQualification,
  gamingTermCoverage, requestsGamingGuideOverview, scopeGamingEvidenceParagraphs, scopeGamingGuideBlocks,
  type GamingRetrievalPolicyInput } from './gamingRetrievalPolicy.js';
import type { GamingStoredEvidenceChunk, GamingStoredKnowledgeContext } from './gamingStoredEvidenceCore.js';
import { isGamingDocumentMetadataUnit, readGamingEvidenceUnits } from './gamingStructuralEvidence.js';

export interface GamingJudgePassage {
  readonly id: string;
  readonly sourceNumber: number;
  readonly sourceId: string;
  readonly publicUrl: string;
  readonly revisionId: string;
  readonly recordId: string;
  readonly recordOrdinal?: number;
  readonly recordStartChar?: number;
  readonly recordEndChar?: number;
  readonly text: string;
  readonly headingPath?: readonly string[];
  readonly startChar?: number;
  readonly endChar?: number;
  readonly unitId?: string;
  readonly locator?: string;
  readonly unit?: GamingEvidenceUnit;
  readonly partialExtraction?: true;
}

type Chunk = GamingStoredEvidenceChunk;
type Span = NonNullable<Chunk['judgeSpan']>;
const maxPassage = 8_000;
const maxContext = 32_000;
const intact = (text: string) => Boolean(text.trim()) && text.length <= maxPassage
  && filterGamingDocumentInstructions(text) === normalizeGamingDocumentTextBlocks(text.normalize('NFKC'));
const bind = (chunk: Chunk, span: Omit<Span, 'binding'>) => gamingClearHash([
  chunk.sourceId, chunk.publicUrl, chunk.revisionId, chunk.recordId, chunk.ordinal, chunk.startChar, chunk.endChar,
  chunk.headingPath, chunk.text, span
]);

/** Find a contiguous witness in the scoped acquisition, never in a snippet
 * or a string assembled from ranked excerpts. Keep offsets in UTF-16 units. */
export function gamingJudgeSpan(chunk: Chunk, source: string, input: GamingRetrievalPolicyInput,
  sourceStart = 0, truncated = false): Chunk['judgeSpan'] {
  if (chunk.evidenceUnits?.length) return undefined;
  if (!source || !chunk.text.trim() || source.length > 1_000_000 || chunk.text.length > maxPassage) return null;
  const lower = (chunk.startChar ?? sourceStart) - sourceStart;
  const upper = (chunk.endChar ?? sourceStart + source.length) - sourceStart;
  if (lower < 0 || upper > source.length || upper <= lower) return null;
  const record = source.slice(lower, upper).replace(/\s/gu, ' ');
  // Ranking may have omitted intervening text. Recover the source order and
  // every intervening block, or withhold if the anchor is ambiguous.
  const selected = chunk.text.replace(/^(?: {0,3}#{1,6}[ \t]+[^\n]+\n)+/u, '').trim().replace(/\s+/gu, ' ');
  if (!selected || selected.length > record.length) return null;
  const parts = record.includes(selected) ? [selected] : selected.split(/(?<=[.!?])\s+/u);
  const matchedRanges: Array<{ start: number; end: number }> = [];
  let first = -1, last = 0;
  for (const part of parts) {
    const start = record.indexOf(part, last);
    if (start < 0 || record.indexOf(part, start + 1) >= 0) return null;
    if (first < 0) first = start;
    last = start + part.length;
    matchedRanges.push({ start: lower + start, end: lower + last });
  }
  const anchor = first + lower;
  const end = last + lower;
  const headingPath = [...(chunk.headingPath ?? [])];
  let sectionStart = 0, sectionEnd = source.length;
  for (const heading of source.matchAll(/^ {0,3}(#{1,6})[ \t]+([^\n]+)/gmu)) {
    if (heading.index >= end) { sectionEnd = heading.index; break; }
    sectionStart = heading.index + heading[0].length;
    if (sectionStart > anchor) return null;
    headingPath.splice(heading[1].length - 1, headingPath.length, heading[2].trim());
  }
  // A ranking excerpt can omit conditions. Recover them without disclosing
  // unrelated progression from the same page to a conservative request.
  // A large acquired chapter may have hundreds of thousands of short
  // sentences. Never build an index for more than the bounded neighborhood.
  const windowStart = Math.max(sectionStart, anchor - maxPassage);
  const section = source.slice(windowStart, Math.min(sectionEnd, end + maxPassage));
  const rows: Array<{ start: number; end: number }> = [];
  for (const row of section.matchAll(/\S.*?(?=[.!?](?:\s|$)|\n|$)[.!?]?/gu)) {
    rows.push({ start: windowStart + row.index, end: windowStart + row.index + row[0].length });
  }
  let from = rows.findIndex(row => row.start <= anchor && row.end > anchor);
  let to = rows.findIndex(row => row.start < end && row.end >= end);
  if (from < 0 || to < from) return null;
  const line = (i: number) => source.slice(rows[i].start, rows[i].end);
  const dependent = (i: number) => gamingDetachedQualification(line(i)) || gamingBlockRestriction(line(i))
    || /^(?:first|then|next)\b|^\d+[.)]\s+/iu.test(line(i));
  const restricted = input.mode === 'guide' && input.spoilerMode !== 'full';
  const terms = requestsGamingGuideOverview(input) ? buildGamingRetrievalTerms(input).focusTerms : [];
  const topic = terms.length === 1 ? terms[0].replace(/(?<=[a-z]{4})s$/u, '') : undefined;
  // Some HTML projections preserve a label as its own line without a
  // Markdown marker. Keep it as scope, not the preceding section's limit.
  const label = topic && from < to && line(from).length <= 120 && !/[.!?]$/u.test(line(from))
    && !dependent(from) && gamingTermCoverage(line(from), terms) === 1 && !gamingAttributableClaimText(line(from), input.game);
  if (label) headingPath.push(line(from++));
  const adjacent = (i: number) => !restricted || dependent(i);
  if (!label && from > 0 && adjacent(from - 1)) from--;
  if (to + 1 < rows.length && adjacent(to + 1)) to++;
  while (!label && from > 0 && dependent(from - 1)) from--;
  while (to + 1 < rows.length && dependent(to + 1)) to++;
  const start = rows[from].start;
  const text = source.slice(start, rows[to].end);
  if (truncated && rows[to].end === source.trimEnd().length && !/[.!?]$/u.test(text)
    || !intact(text) || headingPath.some(heading => !intact(heading) || heading.length > 160)
    || input.mode === 'guide' && scopeGamingGuideBlocks(text, input, headingPath) !== text) return null;
  if (restricted && parts.length > 1) {
    const allowed = scopeGamingEvidenceParagraphs(text, input, headingPath);
    for (let i = from; i <= to; i++) {
      if (selected.includes(line(i)) || allowed.includes(line(i)) || dependent(i)
        || (topic && gamingTermCoverage(line(i), [topic]) === 1)) continue;
      // Ranking can keep only part of an acquired paragraph or list item.
      // Preserve its remaining sentences only when a complete match lies
      // inside that independently delimited source line.
      const lineStart = source.lastIndexOf('\n', rows[i].start) + 1;
      const lineEnd = source.indexOf('\n', rows[i].end);
      if (!lineStart || lineEnd < 0
        || !matchedRanges.some(range => range.start >= lineStart && range.end <= lineEnd)) return null;
    }
  }
  const span = { text, startChar: sourceStart + start, endChar: sourceStart + rows[to].end,
    ...(headingPath.length ? { headingPath } : {}) };
  return { ...span, binding: bind(chunk, span) };
}

/** Project only server-selected evidence. The caller must separately require
 * a current CLEAR acceptance and bind the ordered projection to its verdict. */
export function buildGamingJudgeEvidence(knowledge: GamingStoredKnowledgeContext): readonly GamingJudgePassage[] | undefined {
  const chunks = knowledge.evidence;
  if (!chunks?.length || chunks.length > 8 || knowledge.sources.length > 8 || knowledge.materialConflict
    || knowledge.structuralConflictAssessmentUnavailable) return;
  const passages: GamingJudgePassage[] = [];
  const seen = new Set<string>();
  const unitIds = new Set<string>();
  const revisions = new Map<string, string>();
  let characters = 0;
  for (const chunk of chunks) {
    const index = knowledge.sources.findIndex(source => source.sourceId === chunk.sourceId && source.url === chunk.publicUrl);
    if (index < 0 || knowledge.sources.some((source, i) => i !== index
      && (source.sourceId === chunk.sourceId || source.url === chunk.publicUrl))) return;
    const source = knowledge.sources[index];
    if (chunk.recordId.endsWith(':verification') || source.clearSourceAssessment?.sourceRole === 'currentness_index'
      || source.freshnessMetadata?.currentness === 'current_index') continue;
    const assessment = source.clearSourceAssessment;
    if (assessment && (!assessment.policyProfile.startsWith(GAMING_CLEAR_POLICY_VERSION + ':')
      || assessment.profile !== 'source' || !['accept', 'partial'].includes(assessment.decision)
      || source.approvedContentHash && assessment.subjectHash !== source.approvedContentHash)) return;
    if (!chunk.sourceId || !chunk.revisionId || !chunk.recordId || !intact(chunk.text)
      || chunk.headingPath?.some(heading => !intact(heading) || heading.length > 160)
      || chunk.judgeSpan === null || source.freshnessMetadata?.metadataConflict
      || revisions.has(chunk.sourceId) && revisions.get(chunk.sourceId) !== chunk.revisionId) return;
    revisions.set(chunk.sourceId, chunk.revisionId);
    const base = { sourceNumber: index + 1, sourceId: chunk.sourceId, publicUrl: chunk.publicUrl,
      revisionId: chunk.revisionId, recordId: chunk.recordId,
      ...(chunk.ordinal !== undefined ? { recordOrdinal: chunk.ordinal, recordStartChar: chunk.startChar,
        recordEndChar: chunk.endChar } : {}),
      ...(source.freshnessMetadata?.partialExtraction === true
        || assessment?.findings.some(item => item.code === 'EXTRACTION_PARTIAL') ? { partialExtraction: true as const } : {}) };
    const key = gamingClearHash([chunk.sourceId, chunk.revisionId, chunk.recordId]);
    if (seen.has(key)) return;
    seen.add(key);
    const append = (value: Omit<GamingJudgePassage, 'id'>) => {
      characters += value.text.length;
      passages.push({ ...value, id: 'passage_' + gamingClearHash(value).slice(0, 24) });
    };
    if (chunk.evidenceUnits !== undefined) {
      const units = readGamingEvidenceUnits(chunk.evidenceUnits, chunk.publicUrl, chunk.text);
      if (!units.length || units.length !== chunk.evidenceUnits.length || chunk.judgeSpan
        || units.map(unit => unit.text).join('\n\n') !== chunk.text) return;
      for (const unit of units) {
        if (unitIds.has(unit.id) || unit.integrity.status !== 'complete' || unit.integrity.reasons.length
          || isGamingDocumentMetadataUnit(unit)) return;
        unitIds.add(unit.id);
        append({ ...base, text: unit.text, unitId: unit.id, locator: unit.provenance.locator, unit: structuredClone(unit),
          ...(chunk.headingPath?.length ? { headingPath: [...chunk.headingPath] } : {}) });
      }
    } else if (chunk.judgeSpan) {
      const { binding, ...span } = chunk.judgeSpan;
      if (binding !== bind(chunk, span) || span.endChar - span.startChar !== span.text.length || !intact(span.text)) return;
      append({ ...base, ...span, ...(span.headingPath ? { headingPath: [...span.headingPath] } : {}) });
    } else {
      if (chunk.startChar !== undefined || chunk.endChar !== undefined) return;
      append({ ...base, text: chunk.text, ...(chunk.headingPath?.length ? { headingPath: [...chunk.headingPath] } : {}) });
    }
  }
  if (!passages.length || characters > maxContext) return;
  return passages.sort((left, right) => left.sourceNumber - right.sourceNumber
    || (left.startChar ?? left.recordStartChar ?? 0) - (right.startChar ?? right.recordStartChar ?? 0));
}
