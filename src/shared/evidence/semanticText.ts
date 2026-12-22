/**
 * Text split on structure, for the shared evidence contract. Nothing here
 * reads the meaning or the wording of a text: it splits on line breaks and
 * sentence punctuation, joins neighbours, and compares words one by one.
 */
export interface SemanticSegment { text: string; start: number; end: number }
export const LETTER = /\p{L}/u;
export const WORD = /[\p{L}\p{N}]/u;
// A period after one or two letters, or after "ver", is usually an abbreviation, and
// one after a bare leading token is a list marker. Neither ends a sentence.
const ABBREVIATION_BEFORE = /(?:^|[^\p{L}\p{N}])(?:\p{L}{1,2}|[Vv]er)$/u;
const MARKER_BEFORE = /^\s*\(?[\p{L}\p{N}]{1,3}$/u;
// The Markdown list, quote, heading and emphasis characters that may precede a marker.
export const MARKER_LEAD = '^(?:[^\\S\\n]|[>#*_\u2022]|[-+\u2013\u2014](?=\\s))*';
const STEP_BEFORE = new RegExp(MARKER_LEAD + 'step\\s+#?\\d{1,3}$', 'iu');
const LEAD_IN = /^\s*#{1,6}\s|^\s*\*\*[^*\n]+\*\*:?\s*$|:\s*$/u;

/** Split on line breaks and sentence-final punctuation. Offsets index the input. A period inside one of the
 * given names ("Super Smash Bros. Ultimate") ends no sentence. */
export function segmentSemanticText(text: string, names: readonly string[] = []): SemanticSegment[] {
  const raw: SemanticSegment[] = [];
  let lineStart = 0;
  const dotted = names.filter(name => /[.!?]\s/u.test(name)).map(name => name.trim().split(/\s+/u)
    .map(part => part.replace(/[\\^$.*+?()[\]{}|]/gu, '\\$&')).join('\\s+'));
  for (const line of text.split('\n')) {
    let start = 0;
    const kept = dotted.length ? [...line.matchAll(new RegExp(dotted.join('|'), 'giu'))] : [];
    const boundary = /[.!?]+["'”’)\]]*(?=\s+["'“‘(\[]?[\p{Lu}\p{N}])|[。！？]+/gu;
    for (let match = boundary.exec(line); match; match = boundary.exec(line)) {
      const end = match.index + match[0].length;
      const before = line.slice(start, match.index);
      if (kept.some(name => name.index < end && end < name.index + name[0].length)) continue;
      if (match[0][0] === '.' && (ABBREVIATION_BEFORE.test(before) || MARKER_BEFORE.test(before) || STEP_BEFORE.test(before))) continue;
      raw.push({ text: line.slice(start, end), start: lineStart + start, end: lineStart + end });
      start = end;
    }
    if (start < line.length) raw.push({ text: line.slice(start), start: lineStart + start, end: lineStart + line.length });
    lineStart += line.length + 1;
  }
  const trimmed = raw.flatMap(segment => {
    const lead = segment.text.length - segment.text.trimStart().length;
    const body = segment.text.trim();
    return body ? [{ text: body, start: segment.start + lead, end: segment.start + lead + body.length }] : [];
  });
  // A fragment with no letters, a heading or a lead-in says nothing on its own.
  const merged: SemanticSegment[] = [];
  let carry: SemanticSegment | undefined;
  for (const segment of trimmed) {
    const current: SemanticSegment = carry
      ? { text: text.slice(carry.start, segment.end), start: carry.start, end: segment.end } : segment;
    carry = undefined;
    if (!LETTER.test(segment.text) || LEAD_IN.test(segment.text)) { carry = current; continue; }
    merged.push(current);
  }
  if (carry) {
    const previous = merged.pop();
    merged.push(previous ? { text: text.slice(previous.start, carry.end), start: previous.start, end: carry.end } : carry);
  }
  return merged;
}

/** Join the shortest neighbours that share an owner until the count fits. */
export function capSegments<T extends { owner: number; text: string }>(items: T[], maximum: number,
  join: (left: T, right: T) => T): T[] | undefined {
  const result = [...items];
  while (result.length > maximum) {
    let best = -1;
    let size = Infinity;
    for (let index = 0; index + 1 < result.length; index++) {
      const combined = result[index].text.length + result[index + 1].text.length;
      if (result[index].owner === result[index + 1].owner && combined < size) { best = index; size = combined; }
    }
    if (best < 0) return undefined;
    result.splice(best, 2, join(result[best], result[best + 1]));
  }
  return result;
}

/** The words of a text, folded to one spelling. Punctuation, spacing and case are immaterial. */
export const semanticWords = (value: string): string[] => value.normalize('NFKC').toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];

/**
 * Every place where the words of a part stand in the words of a whole in the
 * same order, each as the positions it takes. Other words may stand between
 * them: "when does it open" stands in "when and where does it open". Places
 * with the fewest words between come first.
 */
export function wordPlaces(whole: readonly string[], part: readonly string[]): number[][] {
  if (!part.length) return [];
  return whole.flatMap((first, start) => {
    if (first !== part[0]) return [];
    const place = [start];
    for (const word of part.slice(1)) {
      const next = whole.indexOf(word, place[place.length - 1] + 1);
      if (next < 0) return [];
      place.push(next);
    }
    return [place];
  }).sort((left, right) => left[left.length - 1] - left[0] - (right[right.length - 1] - right[0]) || left[0] - right[0]);
}

/** Whether the words of a part stand together, in order, somewhere in the words of a whole. */
export function holdsWordSequence(whole: readonly string[], part: readonly string[]): boolean {
  if (!part.length || part.length > whole.length) return false;
  for (let start = 0; start + part.length <= whole.length; start++) {
    if (part.every((word, index) => whole[start + index] === word)) return true;
  }
  return false;
}
