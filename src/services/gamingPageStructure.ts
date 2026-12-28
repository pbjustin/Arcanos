import { GAMING_EDIT_MARK, gamingLineKey, type GamingPageBlock } from '@shared/gaming/gamingReadingPassages.js';
import { loadDocumentWithoutFurniture, type FetchAndCleanOptions } from '@shared/webFetcher.js';

const BLOCKS = new Set(('address article aside blockquote body br caption center dd details dialog div dl dt fieldset figcaption figure footer form h1 h2 h3 h4 h5 h6 '
  + 'header hgroup hr legend li main menu nav ol p pre section summary table tbody td tfoot th thead tr ul').split(' '));
/** A heading inside one of these says nothing about the text after it. */
const CLOSED = new Set('aside nav footer details dialog dl fieldset figure form li table td th'.split(' '));
/** Headings below the numbered levels: a term, a caption or a line that is bold as a whole. */
const MINOR = new Set(['dt', 'summary', 'legend', 'caption']);
const OWNERS = new Set([...MINOR, 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'li', 'td', 'th', 'dd', 'figcaption']);
const MINOR_LEVEL = 7;
const MAX_BLOCKS = 30_000;
const MAX_TITLE_CHARS = 160;

interface Frame { node: cheerio.TagElement; next: number; path: GamingPageBlock['path']; blocks: number; table?: number }

/**
 * The blocks of an acquired page in document order, with the headings above
 * each one. This only says how lines of the already extracted text belong
 * together. It adds no text and accepts no page. What extraction removes is
 * removed here too.
 */
export function readGamingPageStructure(html: string, text: string, options: FetchAndCleanOptions = {}): GamingPageBlock[] {
  const body = loadDocumentWithoutFurniture(html, options)('body').get(0);
  const acquired = new Set(text.split('\n').map(gamingLineKey));
  const blocks: GamingPageBlock[] = [];
  if (!body) return blocks;
  const frames: Frame[] = [];
  const owners: string[] = [];
  let path: GamingPageBlock['path'] = [];
  let words = '';
  let bold = '';
  let picture = '';
  let boldDepth = 0;
  let lastText = -1;
  let lastAcquired = -1;
  let titleAt = 0;
  const finish = () => {
    const title = words.replace(GAMING_EDIT_MARK, ' ').normalize('NFKC').replace(/\s+/gu, ' ').trim();
    const key = gamingLineKey(title);
    if (key && blocks.length < MAX_BLOCKS) {
      const owner = owners.at(-1) ?? '';
      const wholeBold = ['p', 'div'].includes(frames.at(-1)?.node.name ?? '') && title.length <= MAX_TITLE_CHARS && gamingLineKey(bold) === key;
      // Where the end tag of a heading is missing, only its first line is the title.
      const level = /^h[1-6]$/u.test(owner) ? blocks.length > titleAt ? 0 : Number(owner[1]) : MINOR.has(owner) || wholeBold && !owner ? MINOR_LEVEL : 0;
      const heading = level > 0 && title.length <= 400;
      if (heading) path = [...path.filter(([, outer]) => outer < level), [blocks.length, level]]; else lastText = blocks.length;
      if (acquired.has(key)) lastAcquired = blocks.length;
      blocks.push({ key, title: title.slice(0, 400), path, role: heading ? 'heading' : owner === 'li' ? 'item' : owner === 'figcaption' ? 'caption' : 'text',
        ...(/^(?:li|t[dh]|dd)$/u.test(owner) ? { cell: owner as GamingPageBlock['cell'], table: frames.at(-1)?.table } : {}) });
    }
    words = '';
    bold = '';
  };
  // A line break inside a heading does not make two headings of it.
  const divides = (name: string) => BLOCKS.has(name) && !(name === 'br' && (/^h[1-6]$/u.test(owners.at(-1) ?? '') || MINOR.has(owners.at(-1) ?? '')));
  const enter = (node: cheerio.TagElement) => {
    if (divides(node.name)) finish(); else if (node.name === 'br') words += ' ';
    if (OWNERS.has(node.name)) owners.push(node.name);
    if (/^h[1-6]$/u.test(node.name)) { titleAt = blocks.length; picture = ''; }
    if (node.name === 'img') picture += ' ' + (node.attribs.alt ?? '');
    if (node.name === 'b' || node.name === 'strong') boldDepth++;
    frames.push({ node, next: 0, path, blocks: blocks.length, table: node.name === 'table' ? blocks.length : frames.at(-1)?.table });
  };
  enter(body as cheerio.TagElement);
  // An explicit stack, because a hostile page can nest as deep as it likes.
  while (frames.length) {
    const frame = frames.at(-1)!;
    const child = frame.node.children[frame.next++];
    if (!child) {
      const { name } = frame.node;
      if (divides(name)) finish();
      // A heading can consist of a picture alone. It ends the section above it too.
      if (/^h[1-6]$/u.test(name) && blocks.length === titleAt) { words = picture; finish(); }
      frames.pop();
      if (OWNERS.has(name)) owners.pop();
      if (name === 'b' || name === 'strong') boldDepth--;
      // A section that holds more than its own title owns that title alone. A box
      // that extraction left out says nothing about the text after it.
      if (CLOSED.has(name) || /^(?:section|article)$/u.test(name) && lastText >= frame.blocks
        || BLOCKS.has(name) && !OWNERS.has(name) && lastAcquired < frame.blocks) path = frame.path;
    } else if (child.type === 'text') {
      const { data } = child as unknown as { data: string };
      words += data;
      if (boldDepth) bold += data;
    } else if (child.type === 'tag' && !/^(?:script|style|template|noscript|svg)$/u.test((child as cheerio.TagElement).name)) enter(child as cheerio.TagElement);
  }
  return blocks;
}
