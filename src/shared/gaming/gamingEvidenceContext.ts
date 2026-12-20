import { filterGamingDocumentInstructions } from '@services/gamingDocumentExtraction.js';
import { gamingClearHash } from './gamingClearPolicy.js';
import { normalizeGamingDocumentTextBlocks } from './gamingDocumentTextNormalization.js';
import { buildGamingRetrievalTerms, gamingAttributableClaimText, gamingBlockRestriction, gamingDetachedQualification,
  gamingTermCoverage, requestsGamingGuideOverview, scopeGamingEvidenceParagraphs, scopeGamingGuideBlocks,
  type GamingRetrievalPolicyInput } from './gamingRetrievalPolicy.js';
import type { GamingStoredEvidenceChunk } from './gamingStoredEvidenceCore.js';

type Chunk = GamingStoredEvidenceChunk;
type Span = NonNullable<Chunk['contextSpan']>;
const maxPassage = 8_000;
const intact = (text: string) => Boolean(text.trim()) && text.length <= maxPassage
  && filterGamingDocumentInstructions(text) === normalizeGamingDocumentTextBlocks(text.normalize('NFKC'));
const bind = (chunk: Chunk, span: Omit<Span, 'binding'>) => gamingClearHash([
  chunk.sourceId, chunk.publicUrl, chunk.revisionId, chunk.recordId, chunk.ordinal, chunk.startChar, chunk.endChar,
  chunk.headingPath, chunk.text, span
]);

/** Find a contiguous witness in the scoped acquisition, never in a snippet
 * or a string assembled from ranked excerpts. Keep offsets in UTF-16 units. */
export function recoverGamingEvidenceContext(chunk: Chunk, source: string, input: GamingRetrievalPolicyInput,
  sourceStart = 0, truncated = false): Chunk['contextSpan'] {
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
  let first = -1, last = 0;
  for (const part of parts) {
    const start = record.indexOf(part, last);
    if (start < 0 || record.indexOf(part, start + 1) >= 0) return null;
    if (first < 0) first = start;
    last = start + part.length;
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
      if (!selected.includes(line(i)) && !allowed.includes(line(i)) && !dependent(i)
        && !(topic && gamingTermCoverage(line(i), [topic]) === 1)) return null;
    }
  }
  const span = { text, startChar: sourceStart + start, endChar: sourceStart + rows[to].end,
    ...(headingPath.length ? { headingPath } : {}) };
  return { ...span, binding: bind(chunk, span) };
}
