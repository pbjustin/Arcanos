import { filterGamingDocumentInstructions } from '@services/gamingDocumentExtraction.js';
import { namedVersions } from '@shared/evidence/semanticFigures.js';
import { segmentSemanticText } from '@shared/evidence/semanticText.js';
import { GAMING_CLEAR_POLICY_VERSION, gamingClearHash } from './gamingClearPolicy.js';
import { normalizeGamingDocumentTextBlocks } from './gamingDocumentTextNormalization.js';
import type { GamingEvidenceUnit } from './gamingEvidenceUnits.js';
import { buildGamingRetrievalTerms, gamingAttributableClaimText, gamingBlockRestriction, gamingDetachedQualification, gamingLineDisavows,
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
// A page can qualify every sentence. Follow neighbouring qualifications only
// this far, so that one record cannot use up the room of the whole selection.
const maxDependentRows = 2;
const maxDependentChars = 600;
const intact = (text: string) => Boolean(text.trim()) && text.length <= maxPassage
  && filterGamingDocumentInstructions(text) === normalizeGamingDocumentTextBlocks(text.normalize('NFKC'));
const bind = (chunk: Chunk, span: Omit<Span, 'binding'>) => gamingClearHash([
  chunk.sourceId, chunk.publicUrl, chunk.revisionId, chunk.recordId, chunk.ordinal, chunk.startChar, chunk.endChar,
  chunk.headingPath, chunk.text, span
]);

/** The first place where a text holds the same words in the same order, whatever white space stands between them. */
const findWords = (source: string, text: string, from = 0): { start: number; end: number } | undefined => {
  const words = text.trim().split(/\s+/u).map(word => word.replace(/[\\^$.*+?()[\]{}|]/gu, '\\$&'));
  const pattern = new RegExp(words.join('\\s+'), 'gu');
  pattern.lastIndex = from;
  const match = pattern.exec(source);
  return match ? { start: match.index, end: match.index + match[0].length } : undefined;
};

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
  // A record can hold blank lines that the selected text has not.
  const whole = findWords(record, selected);
  const parts = whole ? [record.slice(whole.start, whole.end)] : selected.split(/(?<=[.!?])\s+/u);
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
  const step = (i: number) => /^(?:first|then|next)\b|^\d+[.)]\s+/iu.test(line(i));
  const dependent = (i: number) => gamingDetachedQualification(line(i)) || gamingBlockRestriction(line(i)) || step(i);
  const restricted = input.mode === 'guide' && input.spoilerMode !== 'full';
  const terms = requestsGamingGuideOverview(input) ? buildGamingRetrievalTerms(input).focusTerms : [];
  const topic = terms.length === 1 ? terms[0].replace(/(?<=[a-z]{4})s$/u, '') : undefined;
  // Some HTML projections preserve a label as its own line without a
  // Markdown marker. Keep it as scope, not the preceding section's limit.
  const label = topic && from < to && line(from).length <= 120 && !/[.!?]$/u.test(line(from))
    && !dependent(from) && gamingTermCoverage(line(from), terms) === 1 && !gamingAttributableClaimText(line(from), input.game);
  if (label) headingPath.push(line(from++));
  const adjacent = (i: number) => !restricted || dependent(i);
  // The row next to the excerpt is taken as before. Beyond it, the steps of one
  // procedure stay together and other qualifications are followed to the bound.
  let above = 0, below = 0, added = 0;
  if (!label && from > 0 && adjacent(from - 1)) { from--; above++; }
  if (to + 1 < rows.length && adjacent(to + 1)) { to++; below++; }
  const follow = (i: number, taken: number) => step(i) || dependent(i) && taken < maxDependentRows
    && added + line(i).length <= maxDependentChars;
  while (!label && from > 0 && follow(from - 1, above)) if (!step(--from)) { above++; added += line(from).length; }
  while (to + 1 < rows.length && follow(to + 1, below)) if (!step(++to)) { below++; added += line(to).length; }
  const start = rows[from].start;
  // The bound can stop just before a line that disavows the excerpt.
  let beyond = to;
  while (beyond + 1 < rows.length && dependent(beyond + 1)) beyond++;
  if (beyond > to && input.mode === 'guide' && !scopeGamingGuideBlocks(source.slice(start, rows[beyond].end), input, headingPath)) return null;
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

const recordNeighborhood = 2_000;
const maxJoinedRows = 4;
const maxUnsplitChars = 600;
const headingLine = /^ {0,3}#{1,6}[ \t]/u;
const itemMarker = /^\s*(?:[-+*\u2022]|\d{1,3}[.)])\s/u;
const leadInLine = /[:\uFF1A][*_"'\u201D\u2019)\]]*\s*$/u;
// An opening that forbids its items: "Never do any of the following:".
const forbiddingOpening = /\b(?:not|never|cannot|avoid)\b|n['\u2019]t\b/iu;

interface Range { start: number; end: number;
  /** Reaches up to the line that opens the list. */
  leadIn?: true;
  /** The line that opens the list limits its items, so every range of the record holds it. */
  governed?: true;
  /** Never shown: lines past the last bound, where one may take the record back. */
  lookAhead?: true }

/** A chunk can start or end inside a sentence, which may cut off the "never" or
 * the condition that governs the rest. The last range returned is the record's
 * own, widened to the sentences and lines that hold its two ends. Lines are
 * split as the reviewer reads them. A piece is joined to the one before it
 * when the split falls after a likely abbreviation ("Capt. Rime", "approx. 40")
 * or when a wrapped line goes on in lower case. At most `maxJoinedRows` pieces
 * are joined, so a longer wrapped sentence, or one whose next line starts with
 * a capital or a digit, can still be shown cut.
 *
 * The ranges before it are wider and optional: with the qualifications next to
 * the record in its own section, up to the bounds above, and with the line that
 * introduces the list the record starts in. That line is not optional when it
 * is itself a qualification ("Never do any of the following:"): each range then
 * starts there. Neither is a neighbour that takes the record back ("This is
 * outdated."): each range then holds it. Nothing is returned only when the ends themselves cannot be
 * completed within the neighborhood. */
function recordRanges(source: string, start: number, end: number): Range[] {
  const from = Math.max(0, start - recordNeighborhood);
  const to = Math.min(source.length, end + recordNeighborhood);
  const lines = [...source.slice(from, to).matchAll(/[^\n]+/gu)].filter(line => line[0].trim());
  const pieces = lines.flatMap((line, index) => segmentSemanticText(line[0])
    // Prose without capitals reaches this point as one long piece.
    .flatMap(piece => piece.text.length <= maxUnsplitChars ? [piece] : [...piece.text.matchAll(/\S.*?(?:[.!?]["'\u201D\u2019)\]]*(?=\s)|$)/gu)]
      .map(part => ({ text: part[0], start: piece.start + part.index, end: piece.start + part.index + part[0].length })))
    .map(piece => ({ line: index, text: piece.text, start: from + line.index + piece.start, end: from + line.index + piece.end })));
  const continues = (i: number) => {
    const [before, piece] = [pieces[i - 1], pieces[i]];
    if (before.line === piece.line) return /(?:^|[^\p{L}\p{N}])\p{Lu}\p{L}{2,3}\.$/u.test(before.text)
      || /^\d/u.test(piece.text) && /(?:^|[^\p{L}\p{N}])\p{L}{3,6}\.$/u.test(before.text);
    return /^\p{Ll}/u.test(piece.text) && !/[.!?:;\u3002\uFF01\uFF1F][*_"'\u201D\u2019)\]]*$/u.test(before.text)
      && !headingLine.test(lines[before.line][0]) && /^[ \t]*\n[ \t]*$/u.test(source.slice(before.end, piece.start));
  };
  // The outermost piece of a cut neighborhood may itself be incomplete.
  const cut = (i: number) => i === 0 && from > 0 || i === pieces.length - 1 && to < source.length;
  const rows: Array<Range & { line: number; pieces: number; cut: boolean }> = [];
  for (const [i, piece] of pieces.entries()) {
    const row = rows.at(-1);
    if (row && !row.cut && !cut(i) && row.pieces < maxJoinedRows && continues(i)) { row.end = piece.end; row.pieces++; }
    else rows.push({ start: piece.start, end: piece.end, line: piece.line, pieces: 1, cut: cut(i) });
  }
  const first = rows.findIndex(row => row.end > start);
  const last = rows.filter(row => row.start < end).length - 1;
  if (first < 0 || last < first || rows[first].cut || rows[last].cut) return [];
  const complete = { start: rows[first].start, end: rows[last].end };

  let added = 0;
  const qualifies = (row: typeof rows[number] | undefined): row is typeof rows[number] => {
    if (!row || row.cut || headingLine.test(lines[row.line][0])) return false;
    const text = source.slice(row.start, row.end);
    return gamingDetachedQualification(text) || gamingBlockRestriction(text);
  };
  const dependent = (row: typeof rows[number] | undefined) => {
    if (!qualifies(row) || added + row.end - row.start > maxDependentChars) return false;
    added += row.end - row.start;
    return true;
  };
  let above = first, below = last;
  while (first - above < maxDependentRows && !headingLine.test(lines[rows[above].line][0]) && dependent(rows[above - 1])) above--;
  while (below - last < maxDependentRows && dependent(rows[below + 1])) below++;
  const qualified = { start: rows[above].start, end: rows[below].end };
  if ([...rows.slice(above, first), ...rows.slice(last + 1, below + 1)].some(row => gamingLineDisavows(source.slice(row.start, row.end)))) Object.assign(complete, qualified);
  // The bound can stop just before a line that disavows the record.
  let beyond = below;
  while (qualifies(rows[beyond + 1])) beyond++;

  // An item of a list says little without the line that opens the list: "Never
  // do any of these:". Go up through lines that hold one item or one sentence
  // each. HTML lists reach this point without their markers. The lines between
  // are shown as well, so nothing is attributed to a list it is not part of.
  const sentences = new Map<number, number>();
  for (const row of rows) sentences.set(row.line, (sentences.get(row.line) ?? 0) + 1);
  const item = (i: number) => itemMarker.test(lines[i][0]) || (sentences.get(i) ?? 0) < 2;
  const joined = (i: number) => itemMarker.test(lines[i][0])
    || /^[^\n]*\n[^\n]*$/u.test(source.slice(from + lines[i - 1].index + lines[i - 1][0].length, from + lines[i].index + 1));
  let line = rows[first].line;
  while (line > 0 && !leadInLine.test(lines[line][0]) && !headingLine.test(lines[line][0]) && item(line) && joined(line)) line--;
  const leadIn = line < rows[first].line && leadInLine.test(lines[line][0]) && !headingLine.test(lines[line][0])
    ? rows.filter(row => row.start < from + lines[line].index + lines[line][0].length).at(-1) : undefined;
  // Without the line that forbids them, the items would read as plain advice.
  // Any other opening is offered with them and left out where there is no room.
  const governed = leadIn && !leadIn.cut && forbiddingOpening.test(source.slice(leadIn.start, leadIn.end))
    ? { governed: true as const } : {};
  if (leadIn && governed.governed) for (const range of [qualified, complete]) range.start = Math.min(range.start, leadIn.start);
  return [...(beyond > below ? [{ start: qualified.end, end: rows[beyond].end, lookAhead: true as const }] : []),
    ...(leadIn && !leadIn.cut && leadIn.start < qualified.start ? [{ start: leadIn.start, end: qualified.end, leadIn: true as const }] : []),
    ...(qualified.start < complete.start || qualified.end > complete.end ? [qualified] : []), { ...complete, ...governed }];
}

// Each witness of one record, the widest first. Keyed by the witness, so it
// stays server-side and follows a selected chunk through its copies.
const recordSpans = new WeakMap<Span, readonly Span[]>();

/** The other witnesses of the same record, the widest first and the shortest,
 * which is complete at both ends, last. Any other span is its only witness. */
export function gamingJudgeSpanChoices(span: Span): readonly Span[] {
  return recordSpans.get(span) ?? [span];
}

/** A whole admitted record is its own contiguous witness. Nothing is ranked,
 * excerpted or reassembled: the span is a range of the scoped acquisition that
 * holds the whole record. The widest is returned and a selection without the
 * room for it takes a shorter one. A record that scoping or filtering shortened
 * has no such witness and the caller falls back to the excerpt recovery above. */
export function gamingRecordJudgeSpan(chunk: Chunk, source: string, input: GamingRetrievalPolicyInput,
  sourceStart = 0): Chunk['judgeSpan'] {
  const witness = recordWitness(chunk, source, input, sourceStart);
  return witness === 'withheld' ? null : witness;
}

/** Whether the record has no whole-record witness because of the text next to
 * it: a line that disavows it, or a limiting list opening that cannot be shown
 * with it. The excerpt recovery may not see that text, so it must not stand in. */
export function gamingRecordWitnessWithheld(chunk: Chunk, source: string, input: GamingRetrievalPolicyInput, sourceStart = 0): boolean {
  return recordWitness(chunk, source, input, sourceStart) === 'withheld';
}

function recordWitness(chunk: Chunk, source: string, input: GamingRetrievalPolicyInput,
  sourceStart: number): Chunk['judgeSpan'] | 'withheld' {
  if (chunk.evidenceUnits?.length) return undefined;
  if (chunk.startChar === undefined || chunk.endChar === undefined || !source || source.length > 1_000_000) return null;
  const start = chunk.startChar - sourceStart;
  // The last record before a table can reach over the blank line that the scoped prose ends without.
  const end = Math.min(chunk.endChar - sourceStart, source.length);
  if (start < 0 || end <= start) return null;
  // A heading can state the fact itself. Records and scoped blocks keep its words without the Markdown marker.
  const unmarked = (value: string) => value.replace(/^ {0,3}#{1,6}[ \t]+/gmu, '');
  const flat = (value: string) => unmarked(value.normalize('NFKC')).replace(/\s+/gu, ' ').trim();
  const headingPath = [...(chunk.headingPath ?? [])];
  if (flat(source.slice(start, end)) !== flat(chunk.text) || headingPath.some(heading => !intact(heading) || heading.length > 160)) return null;
  const spans: Span[] = [];
  const ranges = recordRanges(source, start, end);
  for (const [i, range] of ranges.entries()) {
    const text = source.slice(range.start, range.end);
    if (range.lookAhead) {
      if (input.mode === 'guide' && text.split('\n').some(gamingLineDisavows)) return 'withheld';
    } else if (intact(text)) {
      const span = { text, startChar: sourceStart + range.start, endChar: sourceStart + range.end, ...(headingPath.length ? { headingPath } : {}) };
      spans.push({ ...span, binding: bind(chunk, span) });
    // The record itself must qualify.
    } else if (i === ranges.length - 1) return range.governed ? 'withheld' : null;
  }
  for (const span of spans) recordSpans.set(span, spans);
  return spans[0] ?? null;
}

/** Where a ranked excerpt stands in the page. Ranking flattens line breaks and can leave out sentences between the
 * first and the last one it keeps. The range runs from one to the other and holds everything between them. */
function excerptRange(source: string, excerpt: string): Range | undefined {
  const unique = (text: string) => {
    const range = findWords(source, text);
    return range && !findWords(source, text, range.start + 1) ? range : undefined;
  };
  const whole = unique(excerpt);
  if (whole) return whole;
  const sentences = excerpt.trim().split(/(?<=[.!?])\s+/u);
  const range = unique(sentences[0]);
  if (!range) return;
  for (const sentence of sentences.slice(1)) {
    const next = findWords(source, sentence, range.end);
    if (!next || next.end - range.start > maxPassage) return;
    range.end = next.end;
  }
  return range;
}

/** The witness of a ranked excerpt of a live page. The excerpt's own witness comes first. An excerpt that has none,
 * for example because it runs across a heading, is shown as the whole range of the page that it was taken from. */
export function gamingExcerptJudgeSpan(chunk: Chunk, source: string, input: GamingRetrievalPolicyInput,
  truncated = false): Chunk['judgeSpan'] {
  const span = gamingJudgeSpan(chunk, source, input, 0, truncated);
  if (span !== null || source.length > 1_000_000 || !chunk.text.trim() || chunk.text.length > maxPassage) return span;
  const range = excerptRange(source, chunk.text);
  if (!range) return null;
  const headingPath: string[] = [];
  for (const heading of source.matchAll(/^ {0,3}(#{1,6})[ \t]+([^\n]+)/gmu)) {
    if (heading.index >= range.start) break;
    headingPath.splice(heading[1].length - 1, headingPath.length, heading[2].trim());
  }
  const record = { ...chunk, text: source.slice(range.start, range.end), startChar: range.start, endChar: range.end,
    ...(headingPath.length ? { headingPath } : {}) };
  const whole = gamingRecordJudgeSpan(record, source, input);
  if (!whole) return null;
  // An acquisition that was cut off can end inside a sentence.
  const cut = (item: Span) => truncated && item.endChar === source.trimEnd().length && !/[.!?]$/u.test(item.text);
  const spans = gamingJudgeSpanChoices(whole).filter(item => !cut(item)).map(({ binding: _binding, ...item }) =>
    ({ ...item, binding: bind(chunk, item) }));
  for (const item of spans) recordSpans.set(item, spans);
  return spans[0] ?? null;
}

/** The text of a record as it is read. A list of questions and answers, or of terms that are explained in sentences, has one entry
 * a line, and a question stands above its answer. The record itself runs the entries together, which hides what an answer belongs
 * to. The short fields of one thing ("item: Lance; stat: bleed; value: 45") are one fact and stay on one line. The words and their
 * order are those of the record. */
function readableRecord(unit: GamingEvidenceUnit): string {
  if (unit.kind !== 'definition' || !unit.fields.some(({ label, value }) => label.endsWith('?') || /[.!?]["'\u201d\u2019)\]]*$/u.test(value))) return unit.text;
  const { heading, caption, attribution, qualifiers = [] } = unit.context;
  const lines = (entry: (field: GamingEvidenceUnit['fields'][number]) => string) =>
    [heading, caption, attribution && 'Reported by ' + attribution, ...unit.fields.map(entry), ...qualifiers].filter(Boolean);
  if (lines(({ label, value }) => label + ': ' + value).join('; ') !== unit.text) return unit.text;
  return lines(({ label, value }) => label + (label.endsWith('?') ? '\n' : ': ') + value).join('\n');
}

/** The most text of the pages beside their chosen records that a review is shown. */
export const GAMING_FURTHER_TEXT_CHARS = 8_000;

/** Whether the pages hold more than the reading and the reviews can be shown together. The answer then says so. */
export const gamingPagesReadInPart = ({ sources }: Pick<GamingStoredKnowledgeContext, 'sources'>): boolean =>
  sources.reduce((sum, { unshown = [] }) => unshown.reduce((size, { text }) => size + text.length, sum), 0) > GAMING_FURTHER_TEXT_CHARS;

/**
 * More text of the cited pages for the reviews: what no passage holds and what can still restrict the answer. No words choose it. Where
 * it does not fit, the end of each page comes first, which often limits the whole of it, and then what stands nearest to a passage.
 */
export function gamingFurtherText(knowledge: GamingStoredKnowledgeContext, cited: ReadonlySet<number>): Array<{ source: number; text: string[] }> {
  const records = knowledge.sources.flatMap(({ sourceId, unshown = [] }, index) => {
    if (!cited.has(index + 1)) return [];
    const offered = (knowledge.evidence ?? []).filter(chunk => chunk.sourceId === sourceId).map(chunk => chunk.ordinal ?? 0);
    return unshown.map((record, place) => ({ ...record, source: index + 1, distance: place === unshown.length - 1 && record.ordinal > Math.max(...offered) ? 0
      : Math.min(...offered.map(ordinal => Math.abs(ordinal - record.ordinal))) }));
  }).sort((left, right) => left.distance - right.distance || left.source - right.source || left.ordinal - right.ordinal);
  let room = GAMING_FURTHER_TEXT_CHARS;
  const kept = records.filter(({ text }) => text.length <= room && (room -= text.length) >= 0);
  return [...new Set(kept.map(({ source }) => source))].sort((left, right) => left - right).map(source => ({ source,
    text: kept.filter(record => record.source === source).sort((left, right) => left.ordinal - right.ordinal).map(({ text }) => text) }));
}

/** The publisher's notes that the reviews are shown, each whole or not at all, in the room that the pages of the answer leave. A notice may
 * say that these, and no others, were compared with the answer. */
export function gamingComparedReleaseNotes({ sources, releaseNotes = [] }: Pick<GamingStoredKnowledgeContext, 'sources' | 'releaseNotes'>) {
  let room = GAMING_FURTHER_TEXT_CHARS - sources.reduce((sum, { unshown = [] }) => unshown.reduce((size, { text }) => size + text.length, sum), 0);
  return releaseNotes.filter(({ text }) => text.length <= room && (room -= text.length) >= 0);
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
      || source.edition && !intact(source.edition)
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
      }
      // The rows of one table are one passage with a line for each.
      const [first] = units;
      append({ ...base, text: units.map(readableRecord).join('\n'), ...(units.length === 1
        ? { unitId: first.id, locator: first.provenance.locator, unit: structuredClone(first) } : {}),
        ...(chunk.headingPath?.length ? { headingPath: [...chunk.headingPath] } : {}) });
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

const maxScopeLines = 7;
const maxScopeLine = 300;
const maxVersionLines = 3;

/** What a page says it is about: its title, its first heading, its opening and
 * the sentences in which it names a version. A passage chosen for a question
 * often leaves these out, although only they show that a page describes another
 * game or version. They are untrusted page text for the evidence reading. They
 * support no statement, and each passes the instruction filter. */
export function gamingSourceScopeLines(document: { text: string; metadata: { title?: string; headings?: string } }): string[] {
  const title = document.metadata.title?.trim() ?? '';
  const heading = document.metadata.headings?.split(/\s+\|\s+/u, 1)[0]?.trim() ?? '';
  const sentences = segmentSemanticText(document.text.slice(0, 1_000_000)).map(segment => segment.text);
  const versions = sentences.filter(sentence => namedVersions(sentence).length);
  const seen = new Set<string>();
  const lines: string[] = [];
  const add = (text: string) => {
    const line = text.trim();
    const key = line.replace(/\s+/gu, ' ').toLowerCase();
    if (!line || line.length > maxScopeLine || seen.has(key) || !intact(line)) return false;
    seen.add(key);
    lines.push(line);
    return true;
  };
  for (const text of [title, heading]) add(text);
  let added = 0;
  for (const text of versions) if (added < maxVersionLines && add(text)) added++;
  for (const text of sentences.slice(0, 6)) if (lines.length < maxScopeLines) add(text);
  return lines;
}

/** The writer and the reviewer read the same contiguous evidence. Keep source
 * numbering stable and never silently clip off a qualifier to fit the prompt.
 * `excluded` holds the sources that the evidence reading found to be about
 * something else: the writer is not shown them. The caller places these records
 * inside the existing untrusted web data boundary. */
export function gamingJudgeGenerationContext(knowledge: GamingStoredKnowledgeContext, maximum: number,
  excluded: ReadonlySet<number> = new Set()): string | undefined {
  const evidence = buildGamingJudgeEvidence(knowledge)?.filter(p => !excluded.has(p.sourceNumber));
  if (!evidence?.length) return;
  const context = evidence.map(p => {
    const source = knowledge.sources[p.sourceNumber - 1];
    // Labels recorded for the source, and the page's own section headings under
    // headingPath. A heading, and an edition the page declares, is page text
    // that passed the instruction filter. It stays inside the untrusted
    // boundary. A page's title is left out: the reviewer does not read it.
    const metadata = { url: p.publicUrl, type: source.sourceType, edition: source.edition, patch: source.verifiedPatchVersion,
      publishedAt: source.publishedAt, headingPath: p.headingPath };
    return '[Source ' + p.sourceNumber + ']\n' + JSON.stringify(metadata) + '\n' + p.text;
  }).join('\n\n');
  return context.length <= maximum ? context : undefined;
}
