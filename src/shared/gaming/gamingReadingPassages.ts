import { gamingLexicalTokens, gamingSourceTopicTerms } from './gamingRetrievalPolicy.js';

/** Heading titles with their level, outermost first. */
export type GamingHeadingPath = ReadonlyArray<readonly [title: string, level: number]>;

/** What a line of acquired text is on its page. Extraction gives each block a line of its own and drops the marks. */
export type GamingLineRole = 'heading' | 'item' | 'text' | 'caption';

/** One block of an acquired page. The path names the blocks that are the headings above it, with their levels. */
export interface GamingPageBlock {
  key: string;
  title: string;
  role: GamingLineRole;
  path: ReadonlyArray<readonly [block: number, level: number]>;
  /** The block stands in a cell or list item. */
  cell?: 'td' | 'th' | 'li' | 'dd';
  /** The table that the cell stands in. */
  table?: number;
  /** The block is a whole row of a table or list. */
  row?: true;
}

/** A line with its place on the page. */
export interface GamingLineMark {
  role: GamingLineRole | 'omission';
  /** Index of the headings in force. */
  section: number;
  /** A list or table before the line is not in the text. */
  after?: true;
  /** The line could not be found on the page again, so what stands above it is not known. */
  lost?: true;
}

/** Lines of acquired text with their marks, one for each line that is not empty. */
export interface GamingLineStructure { marks: readonly GamingLineMark[]; sections: readonly GamingHeadingPath[] }

/** The structure of one record cut from a page. */
export interface GamingRecordStructure extends GamingLineStructure {
  /** The whole sentences that this record adds to the records before it. */
  share: readonly [start: number, end: number];
  /** The share goes on in the paragraph of the record before it. */
  inline?: true;
  /** Text between the record before it and this share is in neither of them. */
  gap?: true;
  /** What follows the share in the next record corrects, limits or continues its end. */
  open?: true;
  /** A table after the last line of the page is not in the text. */
  tail?: true;
  /** How many records of its page there are to read. A table that could not be read counts as one more. */
  of?: number;
}

/** The structure of the text that a projection keeps from a record. */
export type GamingReadingStructure = Omit<GamingRecordStructure, 'share'>;

/** One block of acquired text: a heading, paragraph or list item, or a sentence of a long paragraph. */
export interface GamingReadingBlock {
  text: string;
  /** A lead ends in a colon. A label is a line without an end mark that is neither heading nor item. */
  kind: 'heading' | 'lead' | 'step' | 'item' | 'label' | 'prose';
  /** The block continues the paragraph of the block before it. */
  inline: boolean;
  /** Text of the page before this block was left out. */
  gap?: true;
  /** What belongs to the end of this block is not in the evidence. */
  open?: true;
  /** The headings above this block are not known. */
  lost?: true;
  path: GamingHeadingPath;
}

/** A contiguous run of blocks that can be quoted without losing what depends on it. */
export interface GamingReadingPassage { start: number; end: number }

const LONG_PARAGRAPH = 700;
const LABEL_CHARS = 80;
const LIST_CHARS = 6_000;
/** A section of this length is never taken apart. */
const SECTION_CHARS = 700;
const DEPENDENT_CHARS = 900;
/** A paragraph of this length after another one is read as a remark on it. */
const REMARK_CHARS = 80;
const SENTENCE_END = /[.!…]["'”’)\]]*$/u;
const SENTENCE_BREAK = /(?<=[.!?]["'”’)\]]?)\s+(?=["'“‘([]?[\p{Lu}\p{N}])/u;
/** An item of a list that was typed by hand. */
const TYPED_ITEM = /^[-–•*‣▪]\s+(?=\S)/u;
const STEP = /^(?:\d{1,2}[.)]|step \d{1,2}\b[.:)]?)\s+\S/iu;
/** Stands where text of the page was left out. */
const OMITTED = '(…)';
/** The link that a wiki puts beside its headings. */
export const GAMING_EDIT_MARK = /\[\s*edit[^\]]{0,20}\]/giu;
/** The words of a line without case, punctuation and spacing. */
export const gamingLineKey = (text: string) => gamingLexicalTokens(text.replace(GAMING_EDIT_MARK, ' ')).join(' ');
/** A heading without the marks that extraction and wikis add to it. */
const headingText = (line: string) => line.replace(/^#{1,6}\s+/u, '').replace(GAMING_EDIT_MARK, ' ').replace(/\s+/gu, ' ').trim();
const filledLines = (text: string) => text.split('\n').filter(line => line.trim());
/** Forms of one word, such as "venture" and "ventures", or "craft" and "crafting". */
export const gamingSameWord = (left: string, right: string) => left === right
  || Math.min(left.length, right.length) >= 4 && Math.abs(left.length - right.length) <= 3 && (left.startsWith(right) || right.startsWith(left));

/** Plain text as the blocks of a page. All that it marks are Markdown headings. */
export function readGamingTextStructure(text: string): GamingPageBlock[] {
  let path: GamingPageBlock['path'] = [];
  return filledLines(text).map((line, index) => {
    const level = /^\s*(#{1,6})\s+\S/u.exec(line)?.[1].length;
    if (level) path = [...path.filter(([, outer]) => outer < level), [index, level] as const];
    return { key: gamingLineKey(line), title: headingText(line), path, role: level ? 'heading' as const : 'text' as const };
  });
}

/** For each line the place of the same line in the other text, or -1. The longest common sequence, and of several the latest. */
function placeLines(lines: readonly string[], others: readonly string[]): number[] {
  const places = new Map<string, number[]>();
  others.forEach((key, place) => { const same = places.get(key); if (same) same.push(place); else places.set(key, [place]); });
  interface Match { line: number; place: number; next?: Match }
  const chains: Match[] = [];
  for (let line = lines.length - 1; line >= 0; line--) for (const place of (places.get(lines[line]) ?? []).slice(0, 200)) {
    let low = 0;
    let high = chains.length;
    while (low < high) { const middle = (low + high) >> 1; if (chains[middle].place > place) low = middle + 1; else high = middle; }
    chains[low] = { line, place, ...(low ? { next: chains[low - 1] } : {}) };
  }
  const found = Array<number>(lines.length).fill(-1);
  for (let match = chains.at(-1); match; match = match.next) found[match.line] = match.place;
  return found;
}

/** A cell or list item of the page that stands in no row and no line. */
const isUnread = ({ cell }: GamingPageBlock) => cell !== undefined && cell !== 'th';

/** What the page's structure means for each record that was cut from its text. */
export function gamingRecordStructures(source: string, records: ReadonlyArray<{ text: string; startChar: number; endChar: number }>,
  page: readonly GamingPageBlock[]): GamingRecordStructure[] {
  const lines = [...source.matchAll(/[^\n]*\S[^\n]*/gu)].map(match => ({ start: match.index, end: match.index + match[0].length, text: match[0].trim(), key: gamingLineKey(match[0]) }));
  const places = placeLines(lines.map(line => line.key), page.map(block => block.key));
  // A heading is named as the text gives it, where the text holds it.
  const titles = new Map(places.flatMap((place, index) => place < 0 ? [] : [[place, headingText(lines[index].text)] as const]));
  const sections: GamingHeadingPath[] = [[]];
  const known = new Map<string, number>([['', 0]]);
  const sectionOf = ({ path }: Pick<GamingPageBlock, 'path'>) => {
    const key = path.map(([block]) => block).join();
    if (!known.has(key)) { known.set(key, sections.length); sections.push(path.map(([block, level]) => [titles.get(block) ?? page[block].title, level] as const)); }
    return known.get(key)!;
  };
  const headings = new Set(page.filter(block => block.role === 'heading').map(block => block.key));
  let last = -1;
  let current = 0;
  let lost = false;
  const holds = (whole: string, part: string) => (' ' + whole + ' ').includes(' ' + part + ' ');
  const marks = lines.map<GamingLineMark>((line, index) => {
    const place = places[index];
    if (place < 0) {
      const next = places.slice(index + 1, index + 200).find(other => other >= 0) ?? page.length;
      const between = line.key ? page.slice(last + 1, Math.min(next, last + 400)) : [];
      // Extraction can keep a part of a block, or put several blocks on one line.
      const whole = between.findIndex(block => holds(block.key, line.key));
      const part = whole < 0 ? between.reduce((found, block, at) => holds(line.key, block.key) ? at : found, -1) : whole;
      if (part >= 0) {
        last += part + 1;
        lost = false;
        current = sectionOf(page[last]);
        return { role: whole >= 0 ? page[last].role : 'text', section: current };
      }
      // Between two known lines the text belongs to the headings of the blocks that it can stand for.
      if (headings.has(line.key) || next - last > 400 || page.slice(last + 1, next).some(block => sectionOf(block) !== current)) lost = true;
      return { role: 'text', section: current, ...(lost ? { lost: true as const } : {}) };
    }
    const after = last >= 0 && place - last < 5_000 && page.slice(last + 1, place).some(isUnread);
    last = place;
    lost = false;
    current = sectionOf(page[place]);
    return { role: page[place].role, section: current, ...(after ? { after: true as const } : {}) };
  });
  // Only a table under the last heading of the text belongs to it. The page can end in lists of its own.
  const owner = page[last]?.path.at(-1)?.[0];
  const tail = page.slice(last + 1).some(block => isUnread(block) && (owner === undefined || block.path.some(([heading]) => heading === owner)));
  const lineAt = (at: number) => { let low = 0; let high = lines.length; while (low < high) { const middle = (low + high) >> 1; if (lines[middle].end <= at) low = middle + 1; else high = middle; } return low; };
  // Every place where one whole sentence or line ends and the next one begins.
  const breaks = [0, ...[...source.matchAll(/\n\s*|(?<=[.!?]["'”’)\]]?)\s+(?=["'“‘([]?[\p{Lu}\p{N}])/gu)].map(match => match.index + match[0].length), source.length];
  /** The text after this place belongs to the text before it. */
  const divides = (at: number) => {
    const place = breaks.indexOf(at);
    const before = source.slice(breaks[place - 1] ?? 0, at).trim();
    const next = source.slice(at, breaks[place + 1] ?? at).trim();
    const line = lineAt(at);
    const mark = marks[line];
    const above = marks[lines[line] && source.slice(lines[line].start, at).trim() ? line : line - 1];
    return next !== '' && mark?.role !== 'heading' && above?.role !== 'heading'
      && (mark?.role === 'item' || STEP.test(next) || /[:：]$/u.test(before) || gamingBlockDependsOn(before, next));
  };
  let read = 0;
  return records.map(({ text, startChar, endChar }, index) => {
    const start = startChar <= read ? read : breaks.find(at => at >= startChar) ?? source.length;
    const gap = source.slice(read, start).trim() !== '';
    const possible = breaks.filter(at => at > start && at <= endChar);
    // Prefer an end that needs nothing from the next record, where that record repeats the text after it.
    const following = records[index + 1]?.startChar ?? source.length;
    const end = possible.filter(at => at === possible.at(-1) || at >= following).reverse().find(at => !divides(at)) ?? possible.at(-1) ?? start;
    if (end > start) read = end;
    const first = lineAt(startChar);
    const own = marks.slice(first, first + filledLines(text).length);
    const used = [...new Set(own.map(mark => mark.section))];
    return {
      marks: own.map(mark => ({ ...mark, section: used.indexOf(mark.section) })), sections: used.map(section => sections[section]),
      share: [start - startChar, end - startChar] as const,
      ...(!gap && start > 0 && !/\n\s*$/u.test(source.slice(Math.max(0, start - 16), start)) ? { inline: true as const } : {}),
      ...(gap ? { gap: true as const } : {}),
      ...(end > start && end < source.length && divides(end) ? { open: true as const } : {}),
      ...(tail && index === records.length - 1 ? { tail: true as const } : {})
    };
  });
}

/** A complete row of a table or list, as extraction read it. */
interface GamingPageRow { kind: string; fields: ReadonlyArray<{ label: string; value: string }>; context: { qualifiers?: readonly string[]; attribution?: string } }

/** A row as a line of text. What stands around its table is printed from the page itself. */
export function gamingRowText({ fields, context: { qualifiers = [], attribution } }: GamingPageRow, prose = ''): string {
  return [attribution && 'Reported by ' + attribution, ...fields.map(({ label, value }) => label + ': ' + value), ...qualifiers.filter(qualifier => !prose.includes(qualifier))]
    .filter(Boolean).join('; ');
}

/**
 * Put every row that extraction read in the place of its cells. Tables and lists
 * are each read in page order, so equal rows of two tables keep their own places.
 * A row stands only in a table with its own column names. Cells that no row covers
 * stay, and show that something is missing.
 */
export function placeGamingRows(page: readonly GamingPageBlock[], rows: readonly GamingPageRow[], prose: string): GamingPageBlock[] {
  const placed = new Map<number, GamingPageBlock>();
  const covered = new Set<number>();
  const heads = new Map<number | undefined, string>();
  for (const { cell, table, key } of page) if (cell === 'th') heads.set(table, (heads.get(table) ?? ' ') + key + ' ');
  for (const tabular of [true, false]) {
    const cells = page.flatMap((block, index) => block.cell && /^t/u.test(block.cell) === tabular ? [index] : []);
    let from = 0;
    rows.forEach((row, at) => {
      if ((row.kind === 'table_row') !== tabular) return;
      const said = (field: { label: string; value: string }) => gamingLineKey(row.kind === 'list_item' ? field.label + ' ' + field.value : field.value);
      const labels = tabular ? row.fields.flatMap(({ label }) => label.split(' / ')).map(gamingLineKey) : [];
      // A cell that spans several rows stands in the first of them.
      const spanned = row.fields.filter(({ label, value }) => !rows[at - 1]?.fields.some(before => before.label === label && before.value === value));
      const wanted = [...new Set([row.fields, spanned].map(fields => fields.map(said).join(' ')))].filter(Boolean);
      for (let first = from; first < Math.min(cells.length, from + 2_000); first++) {
        if (labels.some(label => !heads.get(page[cells[first]].table)?.includes(' ' + label + ' '))) continue;
        for (const words of wanted) for (const named of [true, false]) {
          let text = '';
          for (let next = first; next < cells.length && words.startsWith(text); next++) {
            const { cell, key } = page[cells[next]];
            if (!named && cell === 'th') { if (next === first) break; continue; }
            text += (text ? ' ' : '') + key;
            if (text !== words) continue;
            for (let index = first; index <= next; index++) covered.add(cells[index]);
            const line = gamingRowText(row, prose);
            // The first term of a definition list stands above its first definition only.
            placed.set(cells[first], { key: gamingLineKey(line), title: line, row: true, role: 'item', path: row.kind === 'definition' ? page[cells[first]].path.slice(0, -1) : page[cells[first]].path });
            from = next + 1;
            return;
          }
        }
      }
    });
  }
  // A path names its headings by their place, which must not change.
  return page.map((block, index) => placed.get(index) ?? (covered.has(index) ? { ...block, key: '', cell: undefined } : block));
}

/** The text of a page with the rows of its tables and lists at their own places. */
export function insertGamingRows(prose: string, page: readonly GamingPageBlock[]): string {
  const lines = filledLines(prose);
  const places = placeLines(lines.map(gamingLineKey), page.map(block => block.key));
  const rows = page.flatMap((block, index) => block.row && !places.includes(index) ? [index] : []);
  const text = lines.flatMap((line, index) => [...(places[index] < 0 ? [] : rows.splice(0, rows.filter(row => row < places[index]).length).map(row => page[row].title)), line]);
  return [...text, ...rows.map(row => page[row].title)].join('\n');
}

/** What a record still says about its own share of the page after other rules
 * took text out of it. Each omission leaves a mark. A sentence is not kept
 * without the one after it that corrects or limits it. */
export function keepGamingRecordShare(record: string, structure: GamingRecordStructure, kept: string): { text: string; structure: GamingReadingStructure } | undefined {
  const { share, marks, ...rest } = structure;
  let offset = 0;
  let filled = -1;
  const all = record.split('\n').flatMap(line => {
    if (line.trim()) filled++;
    let from = 0;
    const read = gamingReadingSentences(line).map((text, position) => {
      const at = line.indexOf(text, from);
      from = at + text.length;
      return { text, line: filled, mark: marks[filled], at: offset + at, item: marks[filled]?.role === 'item' || STEP.test(line.trim()), after: position === 0 && marks[filled]?.after === true };
    });
    offset += line.length + 1;
    return read;
  });
  const left = placeLines(all.map(sentence => gamingLineKey(sentence.text)), kept.split('\n').flatMap(gamingReadingSentences).map(gamingLineKey));
  const sentences = all.map((sentence, index) => ({ ...sentence, kept: left[index] >= 0 && sentence.mark !== undefined }))
    .filter(({ at }) => at >= share[0] && at < share[1]);
  for (let index = sentences.length - 1; index > 0; index--) {
    const [before, sentence] = [sentences[index - 1], sentences[index]];
    if (!sentence.kept && !sentence.item && sentence.mark?.role !== 'heading' && before.mark?.role !== 'heading' && gamingBlockDependsOn(before.text, sentence.text)) before.kept = false;
  }
  const lines: Array<{ text: string; mark: GamingLineMark }> = [];
  const omit = (text: string) => { if (lines.at(-1)?.text !== text) lines.push({ text, mark: { role: 'omission', section: lines.at(-1)?.mark.section ?? 0 } }); };
  let last = -1;
  let list = false;
  let omitted = false;
  for (const sentence of sentences) {
    // The headings above a passage are known without their own lines.
    if (!sentence.kept && sentence.mark?.role === 'heading') continue;
    if (!sentence.kept) {
      // An item is only missed in a list whose beginning is still there.
      list &&= sentence.item;
      if (!list) omitted = true; else omit('- ' + OMITTED);
      last = -1;
      continue;
    }
    if (omitted || sentence.after) { omit(OMITTED); omitted = false; last = -1; }
    if (sentence.line === last) lines.at(-1)!.text += ' ' + sentence.text; else lines.push({ text: sentence.text, mark: sentence.mark });
    last = sentence.line;
    list = sentence.item || /[:：]$/u.test(sentence.text);
  }
  if (omitted || structure.tail) omit(OMITTED);
  return sentences.some(sentence => sentence.kept) ? { text: lines.map(line => line.text).join('\n'), structure: { ...rest, marks: lines.map(line => line.mark) } } : undefined;
}

/** Read acquired text as blocks. The page's own marks decide what a line is and what stands above it. */
function readGamingBlocks(text: string, structure: GamingReadingStructure, missing: boolean): GamingReadingBlock[] {
  const lines = filledLines(text);
  let gap = missing;
  const blocks = lines.flatMap<GamingReadingBlock>((raw, index) => {
    const mark = structure.marks[index];
    if (raw === OMITTED) { gap = true; return []; }
    // The end mark of a removed label does not begin a block.
    const line = raw.trim().replace(/^[^\p{L}\p{N}#"'“‘([<]*[.!?]\s+/u, '');
    if (raw !== '- ' + OMITTED && !/[\p{L}\p{N}]/u.test(line)) return [];
    const place = { inline: index === 0 && structure.inline === true && !gap, ...(gap ? { gap: true as const } : {}),
      ...(!mark || mark.lost || structure.marks.length !== lines.length ? { lost: true as const } : {}), path: mark && structure.sections[mark.section] || [] };
    gap = false;
    if (raw === '- ' + OMITTED) return [{ ...place, text: OMITTED, kind: 'item' }];
    // A heading that is a whole sentence states something itself.
    if (mark?.role === 'heading') return [{ ...place, text: headingText(line),
      kind: /[.!]$/u.test(line) && gamingLexicalTokens(line).length > 3 ? 'prose' : 'heading' }];
    // The words under a picture name the picture and nothing after it.
    if (mark?.role === 'caption' && !SENTENCE_END.test(line)) { gap = true; return []; }
    if (TYPED_ITEM.test(line)) return [{ ...place, text: line.replace(TYPED_ITEM, ''), kind: 'item' }];
    const kind = mark?.role === 'item' ? 'item' : /[:：]$/u.test(line) ? 'lead' : STEP.test(line) ? 'step' : SENTENCE_END.test(line)
      // A field such as "Cost: 100 gold" is a fact although no full stop ends it.
      || line.length > LABEL_CHARS || /:\s+\S/u.test(line) ? 'prose' : 'label';
    return kind === 'prose' && line.length > LONG_PARAGRAPH
      ? line.split(SENTENCE_BREAK).map((sentence, at) => ({ ...place, ...(at ? { inline: true, gap: undefined } : {}), text: sentence, kind }))
      : [{ ...place, text: line, kind }];
  });
  if (gap && blocks.length) blocks.push({ text: '', kind: 'prose', inline: false, gap: true, path: blocks.at(-1)!.path });
  return blocks;
}

/** The records of one page as blocks, in page order. Where a record is missing between two others, the next block says so. */
export function readGamingRecords(records: ReadonlyArray<{ text: string; ordinal?: number; structure?: GamingReadingStructure }>): GamingReadingBlock[] {
  const blocks: GamingReadingBlock[] = [];
  // The same headings above two records are one section.
  const paths = new Map<string, GamingHeadingPath>();
  const samePath = (path: GamingHeadingPath) => {
    const key = JSON.stringify(path);
    if (!paths.has(key)) paths.set(key, path);
    return paths.get(key)!;
  };
  for (let index = 0; index < records.length; index++) {
    const { ordinal = 0, text } = records[index];
    const structure = records[index].structure ?? gamingRecordStructures(text, [{ text, startChar: 0, endChar: text.length }], readGamingTextStructure(text))[0];
    const follows = (at: number) => records[at]?.ordinal !== undefined && records[at - 1]?.ordinal === records[at].ordinal! - 1;
    let missing = structure.gap === true || ordinal > 0 && !follows(index);
    // The mark at the end of a record stands before the next one.
    if (blocks.at(-1)?.text === '') { blocks.pop(); missing = true; }
    blocks.push(...readGamingBlocks(text, structure, missing).map(block => ({ ...block, path: samePath(block.path) })));
    if (structure.open && !follows(index + 1) && blocks.at(-1)?.text) {
      const last = blocks.at(-1)!;
      if (last.kind === 'item' || last.kind === 'step') blocks.push({ text: OMITTED, kind: 'item', inline: false, path: last.path });
      else last.open = true;
    }
  }
  return blocks;
}

/** Keep the sections of a page that may be read. A section whose heading says
 * that it does not apply is left out up to its end. Given the words of a question
 * whose player has not allowed spoilers, a section on something else keeps only
 * its heading. */
export function scopeGamingReadingSections(text: string, record: { text: string; structure: GamingLineStructure },
  applies: (heading: string, level: number) => boolean, words?: readonly string[], isNeeded?: (section: string) => boolean): string {
  const { marks, sections } = record.structure;
  const lines = filledLines(text);
  // Other rules can have taken lines out. A line that is not in the record any more belongs to no section.
  const places = text === record.text ? lines.map((_line, index) => index) : placeLines(lines.map(gamingLineKey), filledLines(record.text).map(gamingLineKey));
  // A section has many lines, and its headings say the same for each of them.
  const allowed = sections.map(path => path.every(([title, level]) => applies(title, level)));
  const kept = lines.flatMap((line, index) => {
    const mark = marks[places[index]];
    return mark && allowed[mark.section] ? [{ line, ...mark }] : [];
  });
  const foreign = new Set((words || isNeeded) && sections.flatMap((path, section) => {
    const own = kept.filter(item => item.section === section), lines = own.map(({ line }) => line);
    // Without its heading, the section began in the record before. What a page says first tells what it is about.
    if (own[0]?.role !== 'heading') return [];
    return words && !gamingSectionRelates(path, lines, words) && !lines.some(gamingGoverns) || isNeeded && !gamingSectionRelates(path, [], []) && !isNeeded(lines.join('\n')) ? [section] : [];
  }));
  return kept.filter(({ role, section }) => role === 'heading' || !foreign.has(section)).map(({ line }) => line).join('\n');
}

/** A section that is headed as a warning can govern the answer, whatever words it uses: "Danger: Smoked fish kills it." */
const WARNING_TITLE = /^\P{L}*(?:warnings?|dangers?|caution|beware|attention|important|limitations?|restrictions?|drawbacks?)\b/iu;

/** Whether a section shares a word with the question, stands under a heading that does or that warns, or says what the page is about. */
function gamingSectionRelates(path: GamingHeadingPath, texts: readonly string[], words: readonly string[]): boolean {
  const shares = (value: string) => gamingSourceTopicTerms(value).some(word => words.some(wanted => gamingSameWord(word, wanted)));
  return path.every(([, level]) => level === 1) || path.some(([title, level]) => level > 1 && (WARNING_TITLE.test(title) || shares(title))) || texts.some(shares);
}

const STATES_AMOUNT = /\d|\b(?:half|halves|halved|doubles?|doubled|twice|triples?|tripled|all|every|always)\b/iu;

// "Drain the water." The first word is no small word, and what follows it is its object or direction.
const INSTRUCTION = new RegExp(String.raw`(?:^|[.!?]\s+|\n)(?:(?:Then|Next|First|Now|Finally),? )?(?!(?:the|an?|it|he|she|they|you|we|i|this|that|these|those|there|here|in|on|at|by|from|with|without|after|before|during`
  + String.raw`|while|when|if|as|for|to|of|inside|outside|behind|beside|under|over|near|once|until|since|because|but|and|or|so|not|no|all|both|each|every|some|many|most|any|its|his|her|their|your|our|my)\b)\p{L}+ `
  + String.raw`(?:the|an?|your|his|her|its|their|it|them|this|that|these|those|both|all|each|every|two|three|\d+|to|into|through|under|over|across|behind|past|on|off|up|down|at|around|along|until|for|with|back|out|left|right|north|south|east|west)\b`, 'iu');

/** Whether a text tells somebody to do something. */
export const gamingInstructs = (text: string): boolean => INSTRUCTION.test(text);

/** Whether a text limits, changes, counts or instructs. Without it, an answer can be wrong. */
export const gamingGoverns = (text: string): boolean => RESTRICTION.test(text) || CHANGE.test(text) || STATES_AMOUNT.test(text) || INSTRUCTION.test(text);

/**
 * Whether a passage can be shown to a player who has not allowed spoilers. Its
 * section shares a word with the question, stands under a heading that does, or
 * says what the page is about. From any other section only a limit, a change, an
 * amount or an instruction can be shown: it can govern or complete the answer,
 * and it tells no story. The page's own title says nothing about a single section.
 */
export function gamingPassageRelates(blocks: readonly GamingReadingBlock[], { start, end }: GamingReadingPassage, words: readonly string[]): boolean {
  const { path } = blocks[start];
  return gamingSectionRelates(path, blocks.filter(block => block.path === path && block.kind !== 'heading').map(block => block.text), words) || gamingGoverns(blocks.slice(start, end).map(block => block.text).join(' '));
}

/** One sentence of a page by its place. The same words can stand elsewhere on the page, also at the end of another sentence. */
export interface GamingSentencePlace { text: string; block: number; sentence: number; /** What is still printed where the sentence is shortened. */ left?: string }

/**
 * The sentences of a passage that nothing explains: no word of the question, no
 * limit, change, amount or instruction. No rule about wording can tell which of
 * them give the story away. One that the next sentence says more about is not
 * among them, because that sentence would seem to speak about something else.
 * Those that hang together are one entry.
 */
export function gamingStorySentences(blocks: readonly GamingReadingBlock[], { start, end }: GamingReadingPassage, words: readonly string[]): GamingSentencePlace[][] {
  // The items below "The harbor quest has three rewards." are what was asked for.
  const intro = blocks.slice(start, end).find((_block, at) => blocks[start + at + 1]?.kind === 'item');
  const told = intro && intro.kind !== 'item' && gamingSourceTopicTerms(intro.text).some(word => words.some(wanted => gamingSameWord(word, wanted)));
  const kinds = ['prose', 'label', ...(told ? [] : ['item'])];
  const sentences = blocks.slice(start, end).flatMap(({ kind, text }, at) => (kind === 'prose' || kind === 'label' ? gamingReadingSentences(text) : [text])
    .map((sentence, position) => ({ text: sentence, block: start + at, sentence: position, story: kinds.includes(kind) && SENTENCE_END.test(sentence) && /\p{L}/u.test(sentence) && !gamingGoverns(sentence)
      && !gamingSourceTopicTerms(sentence).some(word => words.some(wanted => gamingSameWord(word, wanted))) })));
  // "Two valves on the wall control the pumps. Open the red valve first." The step needs what stands before it.
  for (let at = sentences.length - 2; at >= 0; at--) if (!sentences[at + 1].story && (gamingNeedsSentenceBefore(sentences[at + 1].text) || gamingInstructs(sentences[at + 1].text) && gamingSourceTopicTerms(sentences[at + 1].text).some(word => gamingSourceTopicTerms(sentences[at].text).some(other => gamingSameWord(word, other))))) sentences[at].story = false;
  const entries: GamingSentencePlace[][] = [];
  sentences.forEach(({ story, ...place }, at) => {
    if (!story) return;
    if (sentences[at - 1]?.story && gamingBlockDependsOn(sentences[at - 1].text, place.text)) entries.at(-1)!.push(place); else entries.push([place]);
  });
  return entries;
}

/** A sentence with a mark in the place of a part that stands between commas, brackets or dashes. "Talk to Dorin, who betrays you later, at the pier." can lose the middle. */
export function gamingSentenceWithout(sentence: string, part: string): string | undefined {
  const at = part ? sentence.indexOf(part) : -1;
  const [before, after] = [sentence.slice(0, Math.max(at, 0)).trimEnd(), sentence.slice(at + part.length).trimStart()];
  return at > 0 && /[,(–—-]$/u.test(before) && /^(?:[,)–—-]|[.!?]?$)/u.test(after) ? (before.slice(0, -1).trimEnd() + ' ' + OMITTED + after.replace(/^[,)–—-]\s*/u, ' ')).trim() : undefined;
}

/** The blocks of a page with a mark in the place of each of these sentences. */
export function hideGamingSentences(blocks: readonly GamingReadingBlock[], hidden: readonly GamingSentencePlace[]): readonly GamingReadingBlock[] {
  const places = new Map(hidden.map(({ block, sentence, left }) => [block + ':' + sentence, !left ? OMITTED : left.includes(OMITTED) ? left : left + ' ' + OMITTED]));
  return !places.size ? blocks : blocks.map((block, index) => {
    let from = 0;
    let text = '';
    (block.kind === 'prose' || block.kind === 'label' ? gamingReadingSentences(block.text) : [block.text]).forEach((sentence, position) => {
      const at = block.text.indexOf(sentence, from);
      text += block.text.slice(from, at) + (places.get(index + ':' + position) ?? sentence);
      from = at + sentence.length;
    });
    return { ...block, text: text + block.text.slice(from) };
  });
}

/**
 * Take single sentences out of blocks. Each omission leaves a mark, and a sentence goes with the one after it that corrects or limits it.
 * One about something `foreign` takes along what refers to it in the same paragraph, and nothing before it.
 */
export function omitGamingSentences(blocks: readonly GamingReadingBlock[], keep: (sentence: string) => boolean, foreign: (sentence: string) => boolean = () => false): GamingReadingBlock[] {
  const read = blocks.map(block => ({ block, sentences: gamingReadingSentences(block.text).map(text => ({ text, kept: block.text === OMITTED || block.kind === 'heading' || keep(text) })) }));
  const all = read.flatMap(({ block, sentences }) => block.kind === 'heading' ? [] : sentences);
  for (let index = all.length - 1; index > 0; index--)
    if (!all[index].kept && all[index - 1].kept && gamingBlockDependsOn(all[index - 1].text, all[index].text)) all[index - 1].kept = false;
  for (const { block, sentences } of read) if (block.kind !== 'heading') sentences.reduce((other, sentence) => {
    const left = foreign(sentence.text) || other && OPENS_WITH_PRONOUN.test(sentence.text);
    if (left) sentence.kept = false;
    return left;
  }, false);
  let gap = false;
  const left = read.flatMap(({ block, sentences }) => {
    if (sentences.every(({ kept }) => kept)) { const next = gap ? { ...block, gap: true as const } : block; gap = false; return [next]; }
    if (block.kind === 'item') return [{ ...block, text: OMITTED }];
    return sentences.flatMap<GamingReadingBlock>(({ text, kept }, index) => {
      if (!kept) { gap = true; return []; }
      const next = { ...block, text, inline: index > 0 || block.inline, ...(gap || index === 0 && block.gap ? { gap: true as const } : { gap: undefined }) };
      gap = false;
      return [next];
    });
  });
  return gap && left.length ? [...left, { text: '', kind: 'prose', inline: false, gap: true, path: left.at(-1)!.path }] : left;
}

/** Words that stand for something named before. */
const PRONOUN = 'it|its|they|their|them|this|that|these|those|such|both|neither|either|he|she|his|her|all of (?:them|these|this)|the (?:same|latter|former|rest|others?)';
const OPENS_WITH_PRONOUN = new RegExp(`^(?:${PRONOUN})\\b`, 'iu');
// The opening refers back to what stands before it.
const BACK_REFERENCE = new RegExp(`^(?:${PRONOUN}|doing (?:so|this|that)|if (?:so|not)|once (?:done|there|inside)`
  + '|however|but|yet|though|although|still|instead|otherwise|unless|until|except|only|also|additionally|then|afterwards?|after (?:that|this)'
  + '|before (?:that|this|you do)|in (?:that|this|which) case|note|warning|caution|important|remember|keep in mind|be careful|careful)\\b', 'iu');
/** "Feed it once" and "A friend can keep them out" need the sentence that names the gull and the fires. In "Light the lamp, because it is dark" the sentence names the thing itself. */
export function gamingNeedsSentenceBefore(text: string): boolean {
  const pronoun = /\b(?:(it|its|he|him|his|she|her)|they|them|their)\b/iu.exec(text);
  const before = gamingSourceTopicTerms(text.slice(0, pronoun?.index ?? 0));
  return BACK_REFERENCE.test(text) || pronoun !== null && (pronoun[1] ? before.length < 2 : !before.some(word => /[^s]s$/u.test(word)));
}
const REFERS_BACK = new RegExp(BACK_REFERENCE.source + String.raw`|^[^.!?]{0,120}\b(?:lowered|raised|reduced|increased|changed|replaced|removed)\s+(?:this|that|it|them)\b`, 'iu');
const RESTRICTION = /\b(?:not|no|none|nobody|nothing|neither|nor|never|cannot|unless|except|must|only|if|until|without|before|requires?|required|needs?|needed|have to|has to|prerequisites?)\b|n['’]t\b/iu;
/** Whether a sentence denies, demands or limits something. */
export const gamingRestricts = (text: string): boolean => RESTRICTION.test(text);
// A prohibition or a duty governs what stands before it even when it names something else.
const DUTY = /^(?:never|do not|don['’]t|avoid|stop|always|make sure|be sure|be careful)\b|\b(?:must|never|cannot|can['’]t)\b/iu;
// A sentence that reports a change of something is read with what it changes.
export const GAMING_CHANGE_CAUSE = String.raw`(?:patch|update|updates|hotfix|version|rework|expansion|season(?= \d)|release|dlc|balance (?:pass|change|patch))`;
export const GAMING_CHANGE_VERB = String.raw`(?:chang|lower|rais|reduc|increas|remov|add|rework|replac|nerf|buff|fix|halv|doubl|cut|disabl|patch)\p{L}*`;
const CHANGE = new RegExp(String.raw`\b(?:now|nowadays|today|no longer|formerly|previously|originally|earlier|older|former|used to|as of|(?:since|after|with) (?:the )?(?:[\p{L}\d.,]+ ){0,4}${GAMING_CHANGE_CAUSE})\b`
  + String.raw`|\b${GAMING_CHANGE_CAUSE}\b[^.!?]{0,80}\b${GAMING_CHANGE_VERB}`
  + String.raw`|\b(?:was|were|has been|have been|is now|are now|got)\s+(?:\p{L}+\s+)?${GAMING_CHANGE_VERB}|\bwent (?:up|down|from)\b|\bfrom \d[\d.,]*%? to \d`, 'iu');
const REFERS = /\b(?:this|that|it|its|these|those|them|they|the (?:value|amount|cost|price|number|effect|damage|limit|cap|reward|requirement|duration|cooldown|chance|rate|old|new|previous))\b/iu;

export const gamingReportsChange = (text: string): boolean => CHANGE.test(text);

/** Whether both name the same thing. A shared "only" or "must" is no such thing. */
function sharesTopic(left: string, right: string): boolean {
  const topics = (text: string) => gamingSourceTopicTerms(text).filter(word => word.length > 2 && !RESTRICTION.test(word));
  const words = topics(left);
  return topics(right).some(word => words.includes(word));
}

/** Whether a block cannot be read, or would mislead, without the block before it or that block without it. */
export function gamingBlockDependsOn(previous: string, text: string): boolean {
  return BACK_REFERENCE.test(text) || DUTY.test(text) || CHANGE.test(text) && (REFERS.test(text) || sharesTopic(previous, text))
    || RESTRICTION.test(text) && sharesTopic(previous, text);
}

/**
 * Every passage that acquired text offers for quotation, in source order.
 *
 * Together they hold each sentence below a heading, so nothing the page says
 * between two passages is missing from the choice. A short section is one
 * passage: what comes first, what limits it and what follows stay together. In
 * a longer one a list belongs to the line that introduces it, numbered steps are
 * one passage, and a block that depends on the one before it is never offered
 * without it.
 */
export function gamingReadingPassages(blocks: readonly GamingReadingBlock[]): GamingReadingPassage[] {
  const passages: GamingReadingPassage[] = [];
  const size = (start: number, end: number) => blocks.slice(start, end).reduce((sum, block) => sum + block.text.length + 1, 0);
  const prose = (index: number) => blocks[index]?.kind === 'prose';
  const dangling = (index: number) => blocks[index].gap === true && REFERS_BACK.test(blocks[index].text);
  // A short paragraph before a list introduces the list. Elsewhere it is a remark on what stands before it.
  const remark = (index: number) => !blocks[index].inline && blocks[index].text.length <= REMARK_CHARS && blocks[index - 1].path === blocks[index].path
    && !['heading', 'label'].includes(blocks[index - 1].kind) && !dangling(index - 1) && !['lead', 'item', 'step'].includes(blocks[index + 1]?.kind);
  const dependent = (index: number) => prose(index) && !blocks[index].gap && (gamingBlockDependsOn(blocks[index - 1].text, blocks[index].text) || remark(index));
  const states = (index: number) => ['prose', 'item', 'step'].includes(blocks[index].kind) && blocks[index].text !== OMITTED;
  for (let index = 0; index < blocks.length;) {
    const { kind, text, path } = blocks[index];
    let start = index;
    let end = index + 1;
    let next = end;
    if (kind === 'heading') { index++; continue; }
    if (blocks[index - 1]?.path !== path || blocks[index - 1].kind === 'heading') {
      let last = index;
      while (blocks[last + 1]?.path === path && blocks[last + 1].kind !== 'heading' && blocks[last + 1].text) last++;
      const section = blocks.slice(index, last + 1);
      // Several lists in one section usually describe several things.
      const lists = section.filter((block, at) => ['item', 'step'].includes(block.kind) && section[at - 1]?.kind !== block.kind).length;
      if (size(index, last + 1) <= SECTION_CHARS && lists < 2 && section.some((_block, at) => states(index + at)) && !section.some(block => block.open || block.lost)
        && !dangling(index)) {
        passages.push({ start, end: last + 1 });
        index = last + 1;
        continue;
      }
    }
    if (kind === 'label') { index++; continue; }
    if (kind !== 'prose') {
      // A list belongs to the line that introduces it, and a remark between two numbered steps to them.
      for (let at = end; at <= end + (kind === 'step' ? 2 : 0) && at < blocks.length && blocks[at].path === path && size(index, at + 1) <= LIST_CHARS; at++)
        if (['item', 'step'].includes(blocks[at].kind)) end = at + 1;
      // Without a list, the line announces the paragraph after it.
      if (kind === 'lead' && end === index + 1 && prose(end) && !blocks[end].gap) end++;
      while (dependent(end) && size(index, end + 1) <= LIST_CHARS) end++;
      next = end;
      if (kind === 'lead' && end === index + 1) { index = next; continue; }
      if (kind === 'item' && prose(index - 1) && !blocks[index].gap && blocks[index - 1].text.length <= 240) start--;
    } else {
      while (start > 0 && index - start < 2 && prose(start - 1) && dependent(start)) start--;
      while (dependent(end) && size(index + 1, end + 1) <= DEPENDENT_CHARS) end++;
      next = end;
      if (!text) { index = next; continue; }
    }
    // A short line without a role can name what follows it.
    if (blocks[start - 1]?.kind === 'label' && blocks[start - 1].path === path && !blocks[start].gap) start--;
    index = next;
    // What a sentence refers to, or what corrects it, was left out. A paragraph
    // that begins with a reference below its heading stays readable through it.
    // Nor is text offered whose heading is not known.
    if (dangling(start) || blocks.slice(start, end).some(block => block.open || block.lost)) continue;
    passages.push({ start, end });
  }
  return passages;
}

const TITLE_SCOPE = /\b[\p{L}\d]+ (?:mode|difficulty|edition)\b|\b(?:pvp|pve|beta|hardcore)\b/iu;

/** The headings above a passage that it does not name itself. The page title
 * counts where it limits the whole page ("... on Nightmare difficulty"), or where
 * no other heading stands and the passage shares no word with it. */
export function gamingPassageLabel(blocks: readonly GamingReadingBlock[], passage: GamingReadingPassage): string | undefined {
  const { path } = blocks[passage.start];
  const inner = path.filter(([, level]) => level > 1);
  const body = [...new Set(gamingLexicalTokens(blocks.slice(passage.start, passage.end).map(block => block.text).join(' ')))];
  const named = (title: string) => {
    const words = gamingSourceTopicTerms(title);
    // "Before" or "Hard" names nothing that the passage could repeat.
    const repeated = words.filter(word => body.some(other => gamingSameWord(word, other))).length;
    return repeated > 0 && (!inner.length || repeated === words.length);
  };
  const unnamed = (inner.length ? path.filter(([title, level]) => level > 1 || TITLE_SCOPE.test(title)) : path).filter(([title]) => !named(title)).map(([title]) => title.replace(/[\s.:!]+$/u, ''));
  return unnamed.length ? unnamed.join(' – ') : undefined;
}

/** Print a passage as acquired. Where text of its section was left out before or after it, a mark says so. A list that goes on
 * outside of it says so too, and the rest of a long list is not shown without the line that introduces it. */
export function printGamingPassage(blocks: readonly GamingReadingBlock[], { start, end }: GamingReadingPassage): string {
  const listed = (index: number) => blocks[index] !== undefined && ['item', 'step'].includes(blocks[index].kind);
  const same = (index: number) => listed(index) && listed(index + 1) && blocks[index].path === blocks[index + 1].path;
  let first = start;
  while (same(first - 1)) first--;
  const lead = first < start && blocks[first - 1]?.path === blocks[first].path && blocks[first - 1].kind !== 'heading' ? blocks[first - 1].text + '\n' : '';
  const separator = (index: number) => listed(index) ? '\n' : ' ';
  return (first < start ? lead + '- ' + OMITTED + '\n' : blocks[start].gap ? OMITTED + separator(start) : '') + printGamingBlocks(blocks.slice(start, end))
    + (same(end - 1) && blocks[end].text !== OMITTED ? '\n- ' + OMITTED
      : blocks[end]?.gap && (blocks[end].path === blocks[end - 1].path || blocks[end].kind === 'heading') ? separator(end - 1) + OMITTED : '');
}

/** Print consecutive blocks as acquired. List items keep their own lines. */
export function printGamingBlocks(blocks: readonly GamingReadingBlock[]): string {
  const own = ({ kind }: GamingReadingBlock) => ['item', 'step', 'label'].includes(kind);
  return blocks.reduce((text, block, index) => {
    const line = (block.kind === 'item' ? '- ' : '') + block.text;
    if (!index) return line;
    const separator = own(block) || own(blocks[index - 1]) || blocks[index - 1].kind === 'lead' ? '\n' : ' ';
    return text + separator + (block.gap ? OMITTED + separator : '') + line;
  }, '');
}

/** The sentences of a block, each on its own. */
export function gamingReadingSentences(text: string): string[] {
  return text.split(SENTENCE_BREAK).map(line => line.trim()).filter(Boolean);
}
