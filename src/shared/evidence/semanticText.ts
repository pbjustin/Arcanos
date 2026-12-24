/**
 * Text split on structure, for the shared evidence contract. Nothing here
 * reads the meaning or the wording of a text: it splits on line breaks and
 * sentence punctuation, joins neighbours, and compares words one by one.
 */
export interface SemanticSegment { text: string; start: number; end: number }
export const LETTER = /\p{L}/u;
export const WORD = /[\p{L}\p{N}]/u;
// A period after a single letter, after "ver" or "vs", and after two consonants with a capital ("Dr", "St", "Lv") is usually an
// abbreviation, and one after a bare leading token is a list marker. Neither ends a sentence. Words such as "it", "Ox" and "kW" do.
const ABBREVIATION_BEFORE = /(?:^|[^\p{L}\p{N}])(?:\p{L}|[Vv](?:er|s)|(?![AEIOUY])\p{Lu}(?![aeiouy])\p{Ll})$/u;
/** Before a number any two letters may abbreviate: "No. 5", "Ep. 4". */
const NUMBERED_BEFORE = /(?:^|[^\p{L}\p{N}])\p{Lu}\p{Ll}$/u;
const MARKER_BEFORE = /^\s*\(?[\p{L}\p{N}]{1,3}$/u;
// The Markdown list, quote, heading and emphasis characters that may precede a marker.
export const MARKER_LEAD = '^(?:[^\\S\\n]|[>#*_\u2022]|[-+\u2013\u2014](?=\\s))*';
const STEP_BEFORE = new RegExp(MARKER_LEAD + 'step\\s+#?\\d{1,3}$', 'iu');
const LEAD_IN = /^\s*#{1,6}\s|^\s*\*\*[^*\n]+\*\*:?\s*$|:\s*$/u;
/** The line of dashes that a Markdown table has below its column names. Without a bar it only separates two parts of a text. */
const TABLE_RULE = /^(?=.*\|)\|?\s*:?-{2,}:?\s*(?:\|\s*:?-{2,}:?\s*)*\|?$/u;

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
      if (match[0][0] === '.' && (ABBREVIATION_BEFORE.test(before) || MARKER_BEFORE.test(before) || STEP_BEFORE.test(before)
        || NUMBERED_BEFORE.test(before) && /^\s+\d/u.test(line.slice(end)))) continue;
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
  // A fragment with no letters, a heading, a lead-in or the column names of a table say nothing on their own.
  const merged: SemanticSegment[] = [];
  let carry: SemanticSegment | undefined;
  for (const [index, segment] of trimmed.entries()) {
    const current: SemanticSegment = carry
      ? { text: text.slice(carry.start, segment.end), start: carry.start, end: segment.end } : segment;
    carry = undefined;
    if (!LETTER.test(segment.text) || LEAD_IN.test(segment.text) || TABLE_RULE.test(trimmed[index + 1]?.text ?? '')) { carry = current; continue; }
    merged.push(current);
  }
  if (carry) {
    const previous = merged.pop();
    merged.push(previous ? { text: text.slice(previous.start, carry.end), start: previous.start, end: carry.end } : carry);
  }
  return merged;
}

// A comma or semicolon before a space, a dash between words, and either end of a bracket. A comma inside a number has no space after it.
const CLAUSE_BREAK = /[,;](?=\s)|[\uFF0C\uFF1B]|\s[\u2013\u2014](?=\s)|\u2014(?=\S)|[)\uFF09](?=\s)|(?<=\S)(?=\s[(\uFF08])/gu;
const MIN_CLAUSE_WORDS = 4;

/**
 * The parts of one statement between its punctuation marks. A statement can join a true assertion to one that belongs to something
 * else, and a part read by itself shows which evidence it has. Punctuation offers the places, and no word is read. Every character
 * of the statement is in exactly one part, in order. A part of a few words stays with its neighbour.
 */
export function splitSemanticClauses(statement: string): string[] {
  const parts: string[] = [];
  let start = 0;
  const cut = (end: number) => {
    if (semanticWords(statement.slice(start, end)).length < MIN_CLAUSE_WORDS) return;
    parts.push(statement.slice(start, end));
    start = end;
  };
  for (const match of statement.matchAll(CLAUSE_BREAK)) cut(match.index + match[0].length);
  if (start < statement.length) {
    const rest = statement.slice(start);
    if (parts.length && semanticWords(rest).length < MIN_CLAUSE_WORDS) parts[parts.length - 1] += rest;
    else parts.push(rest);
  }
  return parts.map(part => part.trim()).filter(Boolean);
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
