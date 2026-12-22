import { createHash } from 'node:crypto';
import { load } from 'cheerio';
import { normalizeGamingDocumentTextBlocks, preservePrimaryContentSidebarLayouts, readGamingArticleOwner, readGamingArticleScope,
  type GamingArticleScope } from '@shared/gaming/gamingDocumentTextNormalization.js';
import { detectGamingRegistryAlias, GAMING_GAME_REGISTRY, gamingApplicabilityAssertionText, gamingRegistryExpansionNames,
  normalizeGamingComparableIdentity, normalizeGamingRegistryIdentity, resolveGamingRegistryGame } from '@shared/gaming/gamingGameRegistry.js';
import { readGamingAuthoredReleasePreview } from '@shared/gaming/gamingAcquiredIdentity.js';
import { gamingAcquiredGameDeclarationPattern } from '@shared/gaming/gamingGameDeclaration.js';
import { GAMING_STRUCTURAL_EVIDENCE_LIMITS, gamingPrimarySourceDeclarationPattern, isGamingReadableUnit,
  selectGamingGameScopedDocument } from '@shared/gaming/gamingStructuralEvidence.js';
import { gamingProsePlatformDeclarationPattern } from '@shared/gaming/gamingPlatformIdentity.js';
import { gamingAttributableClaimText } from '@shared/gaming/gamingRetrievalPolicy.js';
import type { GamingAcquiredSourceDates } from '@shared/gaming/gamingFreshnessCore.js';
import { parseGamingCurrentnessDate } from '@shared/gaming/gamingCurrentnessAdapters.js';
import { countGamingHtmlElements, filterGamingDocumentInstructions, hasGamingActionableProse, GAMING_DOCUMENT_FURNITURE_SELECTOR,
  gamingDocumentExtractionProfile, gamingDocumentFetchOptions } from '@services/gamingDocumentExtraction.js';
import {
  GAMING_EVIDENCE_UNIT_POLICY_VERSION,
  type GamingEvidenceExtractionInput,
  type GamingEvidenceExtractionResult,
  type GamingEvidenceUnit
} from '@shared/gaming/gamingEvidenceUnits.js';

/** Separate from transport limits: no caller can enlarge structural parsing work. */
export const GAMING_HTML_EVIDENCE_LIMITS = Object.freeze({
  htmlChars: 5_000_000, elements: 30_000, tables: 128, rowsPerTable: 1_024,
  columns: 32, span: 64, expandedCells: 32_768, lists: 256, units: 2_048,
  fields: 32, fieldChars: 1_024, contextChars: 512, unitChars: 4_096, outputChars: 1_000_000
});
export const GAMING_SOURCE_USE_RESTRICTION = /\b(?:no (?:automated|machine) (?:access|use)|automated (?:access|use) (?:is )?prohibited|do not (?:store|redistribute) (?:this|our) content)\b/iu;
type Element = cheerio.Element;
type CheerioAPI = ReturnType<typeof load>;
type Fields = GamingEvidenceUnit['fields'];
interface SourceLocation { startOffset: number; endOffset: number; endTag?: { endOffset: number } }
type LocatedElement = Element & { sourceCodeLocation?: SourceLocation };
export interface GamingHtmlLocalTopicReference {
  text: string; paragraphText: string; gameHash: string;
  paragraphOccurrence: number; paragraphCount: number; frameStart: number;
}
/** Given where the document can serve a reading of the evidence. The text that no whole record shows is then laid out for it. */
export interface GamingReadingLayout {
  /** Whether lines by themselves say which game or which edition they are about, or to which game the topic of a page with this title belongs. */
  statesScope(lines: readonly string[], pageTitle: string): boolean;
}
/** Records in the data of a page of which no whole unit is made, by the place where their script begins in the source. */
export interface GamingEmbeddedRows { scriptAt: number; rows: string[]; scope: string; strategy: 'json_ld' | 'application_json' }
export interface GamingHtmlEvidenceExtractionResult extends GamingEvidenceExtractionResult {
  /** Text taken out of the prose that no whole record shows. See placeGamingText. */
  readingUnits?: GamingEvidenceUnit[];
  /** The page prints text of its own. */
  printsText?: true;
  /** Original accepted HTML with structural candidates removed from the prose fallback. */
  proseBody?: string;
  originalArticleScope?: GamingArticleScope;
  articleDates?: GamingAcquiredSourceDates;
  articlePreviewNotice?: string;
  /** Acquired blocks checked for source-wide contradictions only. */
  articleScopeAssertions?: string[];
  articleScopeHeading?: string;
  articleScopeUnverified?: true;
  /** Parser-owned local article references; the resolver retains only bound spans. */
  localTopicReferences?: GamingHtmlLocalTopicReference[];
  /** Layout search exhaustion cannot establish unrestricted source scope. */
  applicabilityUnverified?: true;
  sourceUseRestricted?: true;
}
const EXCLUDED = `aside,[role="menu"],${GAMING_DOCUMENT_FURNITURE_SELECTOR}`;
const DISCUSSION = '[itemtype="https://schema.org/DiscussionForumPosting"],[itemtype="http://schema.org/DiscussionForumPosting"]';
const UNRELATED_DISCUSSION = '.comments,#comments,[class*="comment-list"],[itemtype="https://schema.org/Comment"],[itemtype="http://schema.org/Comment"]';
const QUALIFIER = /\b(?:not|no longer|deplet\w*|unconfirmed|old patch|example only|correction|corrected|outdated|unavailable|obsolete|previously|before|after|patch|version)\b/i;
const COMPARISON_PROSE = /^(?:unlike|compare(?:d)?|(?:for\s+)?comparison|contrast|rather\s+than|instead\s+of)\b/iu;
// A comparison lead-in cannot erase an explicit qualification of the primary
// record. Compared equipment alone remains unrelated context.
const PRIMARY_RECORD_QUALIFICATION = /\b(?:this|these|the)\s+(?:records?|equipment|builds?|sources?|entry|entries|sites?|statistics?|resources?|weapons?|items?|stats?|routes?)\s+(?:(?:(?:is|are|was|were|remains?|may|might|can|could|would|should|must|will|be|been|being|has|have|had|now|still|also|already|yet|perhaps|requires?|needs?|a)|[\p{L}-]+ly)\s+)*(?:not|no longer|deplet\w*|unconfirmed|old patch|example only|outdated|unavailable|obsolete|correction|corrected)\b/iu;
const LABELLED_FIELD = /^([^:;|\n]{1,80}):\s*(.*)$/;
// These labels explicitly assert record fields. A complete sentence in a field
// value cannot turn a partial tuple back into unrestricted prose.
const RECORD_FIELD_LABEL = /^(?:game|edition|scope|applicability|patch|version|system|star system|body|planet|moon|site(?: number| identifier|[ _-]?id)?|pml(?:\/site)?|resource|material|mineral|item|equipment|weapon|armou?r|stat(?:istic)?|attribute|value|units?|mechanic|change|before|after|skill|build|notes?|requirements?|compatibility|description)$/iu;
const PARAGRAPH_IDENTITY_FIELD = /^(Game|Edition)\s*:\s*([^;.!?\n]*?)(?=\s+(?:Game|Edition)\s*:|[;.!?]|$)/iu;
const APPLICABILITY_LIST_LABEL = /^(Platforms?|Regions?|Editions?|Patch(?:es)?|Versions?|Source use|Usage restrictions)\s*:?$/iu;
interface ApplicabilityListLabel { label: string; complete: boolean; preserveOnly: boolean; exhausted?: true }
const APPLICABILITY_LAYOUT_LIMITS = Object.freeze({ ancestors: 16, siblings: 32 });
/** Words that make a sentence stand beside the rows of its page. They decide nothing. */
const RESTRICTS = new RegExp(`${QUALIFIER.source}|\\b(?:only|unless|except|requires?|must|hold|apply|applies)\\b`, 'iu');
const INLINE_TEXT = 'a,abbr,b,bdi,br,cite,code,em,i,img,kbd,mark,q,s,small,span,strong,sub,sup,time,u,var';
const STRUCTURED_BLOCKS = 'h1,h2,h3,h4,h5,h6,table,ul,ol,dl';
const EMPTY_CELL = '\u2013';
const ARTICLE_SCOPE_BLOCKS = 'article,section,header,footer,nav,main,p,div,aside,h1,h2,h3,h4,h5,h6,blockquote,figure,ul,ol,li,table';
const ARTICLE_SCOPE_INLINE = 'span,b,strong,em,i,small';
const ARTICLE_INLINE_VISIBILITY = /(?:^|;)\s*(display|visibility|content-visibility)\s*:\s*([^;!]+?)(?:\s*(!\s*important))?\s*(?=;|$)/giu;
const ARTICLE_PLATFORM_SCOPE_PREFIX = 'paragraph:article-platform:';
const ARTICLE_PLATFORM_FIELD = /^Platforms?\s*:\s*([^.!?;|]{1,256})\.?$/iu;
export const isGamingArticlePlatformUnit = (unit: GamingEvidenceUnit): boolean =>
  unit.context.scope.startsWith(ARTICLE_PLATFORM_SCOPE_PREFIX);
const ARTICLE_NAMED_GAME_SCOPE = /(?:^|[.!?;]\s+)In the game\s+/iu;

const MAX_ARTICLE_ASSERTION_CHARS = 512;

function hasArticleGameAssertion(value: string): boolean {
  if (gamingAcquiredGameDeclarationPattern().test(value) || gamingPrimarySourceDeclarationPattern().test(value)
    || ARTICLE_NAMED_GAME_SCOPE.test(value)) return true;
  return [...value.matchAll(/(?:^|[.!?;]\s+)In\s+([^,.!?;]{1,160}),/giu)]
    .some(([, subject]) => resolveGamingRegistryGame(subject.trim()) !== undefined);
}

/** Preserve affirmative statement boundaries without applying an assertion size cap to entire guide paragraphs. */
function readArticleGameAssertions(value: string): { statements: string[]; complete: boolean } {
  if (!hasArticleGameAssertion(value)) return { statements: [], complete: true };
  if (value.length <= MAX_ARTICLE_ASSERTION_CHARS) return { statements: [value], complete: true };
  const owned = gamingApplicabilityAssertionText(value);
  const statements: string[] = [];
  let start = 0;
  const readUntil = (end: number) => {
    if (hasArticleGameAssertion(owned.text.slice(start, end).trim())) statements.push(value.slice(start, end).trim());
  };
  for (const boundary of owned.text.matchAll(/(?<=[.!?;])\s+/gu)) {
    readUntil(boundary.index);
    start = boundary.index + boundary[0].length;
  }
  readUntil(owned.text.length);
  return { statements, complete: owned.complete };
}

function readArticlePlatforms(value: string, proseOnly = false): { platforms: Set<string>; complete: boolean } {
  const declaration = gamingProsePlatformDeclarationPattern();
  const platforms = new Set<string>();
  const prose = proseOnly ? value.replace(/\n/gu, ' ') : value;
  if (!declaration.test(prose)) {
    const field = proseOnly ? undefined : ARTICLE_PLATFORM_FIELD.exec(value)?.[1].trim();
    if (field) platforms.add(field);
    return { platforms, complete: true };
  }
  const owned = gamingApplicabilityAssertionText(prose);
  const firstUnpairedQuote = owned.text.search(/["“‘`]|(?<![\p{L}\p{N}])'(?=\S)/u);
  let complete = true;
  declaration.lastIndex = 0;
  for (const match of prose.matchAll(declaration)) {
    const end = match.index + match[0].length;
    // Ignore declarations already read in their own intact line. Only a
    // declaration interrupted by a soft break needs the joined witness.
    if (proseOnly && !value.slice(match.index, end).includes('\n')) continue;
    complete &&= owned.complete;
    // Preserve the original sentence boundary and skip masked quotation text.
    if (owned.text.slice(match.index, end) !== match[0]) continue;
    if (firstUnpairedQuote >= 0 && firstUnpairedQuote < match.index) complete = false;
    else platforms.add(match[1]);
  }
  return { platforms, complete };
}

// One reviewed React transport form, interpreted as static DOM relationships,
// never JavaScript. Other renderers/helper revisions remain unsupported.
const STATIC_STREAM_HELPER_SHA256 = '7a3c441a297b4368e7168f53d44323873b11a160d3567f2d4695187785c22646';
const STATIC_STREAM_SEGMENTS = 32;

export function restoreGamingStaticStream($: CheerioAPI, deadlineExpired: () => boolean): 'absent' | 'restored' | 'unsupported' {
  const slots = $('template[id^="B:"]').toArray();
  const buckets = $('div[hidden][id^="S:"]').toArray();
  if (!slots.length && !buckets.length) return 'absent';
  if (!slots.length || slots.length !== buckets.length || slots.length > STATIC_STREAM_SEGMENTS) return 'unsupported';
  let scanSteps = 0;
  const inertAncestor = (element: Element): boolean => {
    // Template contents have a parser-owned document-fragment parent, which
    // Cheerio's element-only parents() traversal does not cross.
    for (let ancestor: Element | null = element.parent; ancestor; ancestor = ancestor.parent) {
      if (++scanSteps > GAMING_HTML_EVIDENCE_LIMITS.elements || deadlineExpired()
        || $(ancestor).is('template,noscript')) return true;
    }
    return false;
  };
  const ids = new Map<string, Element[]>();
  for (const element of $('[id]').toArray()) {
    if (deadlineExpired()) return 'unsupported';
    const id = $(element).attr('id')!;
    const matches = ids.get(id);
    if (!matches) ids.set(id, [element]);
    else if (matches.length < 2) matches.push(element);
  }
  const calls: { slot: Element; bucket: Element }[] = [];
  let initialized = false;
  for (const script of $('script').toArray()) {
    if (deadlineExpired()) return 'unsupported';
    const source = $(script).html() ?? '';
    if (!/\$(?:RC|RV|RB)\b/u.test(source)) continue;
    if (!closed(script) || inertAncestor(script) || $(script).attr('nomodule') !== undefined
      || $(script).attr('src') !== undefined
      || !['', 'text/javascript', 'application/javascript'].includes($(script).attr('type') ?? '')) return 'unsupported';
    const call = /\$RC\("(B:[0-9a-f]{1,8})","(S:[0-9a-f]{1,8})"\);?$/u.exec(source);
    if (!call || calls.length >= STATIC_STREAM_SEGMENTS) return 'unsupported';
    const prefix = source.slice(0, call.index);
    if (!initialized) {
      if (createHash('sha256').update(prefix).digest('hex') !== STATIC_STREAM_HELPER_SHA256) return 'unsupported';
      initialized = true;
    } else if (prefix) return 'unsupported';
    const [slot] = ids.get(call[1]) ?? [];
    const [bucket] = ids.get(call[2]) ?? [];
    const callStart = (script as LocatedElement).sourceCodeLocation?.startOffset;
    if (ids.get(call[1])?.length !== 1 || ids.get(call[2])?.length !== 1
      || !slots.includes(slot) || !buckets.includes(bucket)
      || calls.some(previous => previous.slot === slot || previous.bucket === bucket)) return 'unsupported';
    // The reviewed helper cannot resolve IDs supplied later in the response.
    if (callStart === undefined || [(slot as LocatedElement), (bucket as LocatedElement)]
      .some(element => !element.sourceCodeLocation || element.sourceCodeLocation.endOffset > callStart)) return 'unsupported';
    calls.push({ slot, bucket });
  }
  if (!initialized || calls.length !== slots.length) return 'unsupported';
  const plans: { start: Element; removed: Element[]; bucket: Element }[] = [];
  const availableBuckets = new Set<Element>();
  const removed = new Set<Element>();
  for (const { slot, bucket } of calls) {
    if (deadlineExpired()) return 'unsupported';
    if (!closed(slot) || $(slot).html() !== '' || inertAncestor(slot) || !closed(bucket)
      || !$(bucket).parent().is('body') || Object.keys($(bucket).attr() ?? {}).some(key => !['hidden', 'id'].includes(key))) return 'unsupported';
    // A later slot may be supplied by an already planned bucket, but never by
    // itself, an unavailable bucket, or fallback content removed by another slot.
    for (let ancestor: Element | null = slot.parent; ancestor; ancestor = ancestor.parent) {
      if (++scanSteps > GAMING_HTML_EVIDENCE_LIMITS.elements || deadlineExpired()) return 'unsupported';
      if (removed.has(ancestor) || buckets.includes(ancestor) && !availableBuckets.has(ancestor)) return 'unsupported';
    }
    const start = slot.prev;
    if (!start || start.type !== 'comment' || start.data !== '$?' || removed.has(slot)) return 'unsupported';
    const discarded: Element[] = [];
    const nested: string[] = [];
    let end: Element | null = slot;
    for (; end; end = end.next) {
      if (++scanSteps > GAMING_HTML_EVIDENCE_LIMITS.elements || deadlineExpired()) return 'unsupported';
      if (end.type === 'comment') {
        const marker = end.data ?? '';
        if (marker === '/$' || marker === '/&') {
          if (!nested.length) { if (marker !== '/$') return 'unsupported'; break; }
          if (nested.pop() !== marker) return 'unsupported';
        } else if (['$', '$?', '$~', '$!', '&'].includes(marker)) nested.push(marker === '&' ? '/&' : '/$');
      }
      discarded.push(end);
      if (discarded.length > GAMING_HTML_EVIDENCE_LIMITS.elements) return 'unsupported';
    }
    if (!end) return 'unsupported';
    // Validate the complete plan before moving any nodes. A nested slot inside
    // a fallback is not interchangeable with a slot supplied in its bucket.
    const discardedSet = new Set(discarded);
    for (const candidate of slots) {
      if (candidate === slot) continue;
      for (let ancestor: Element | null = candidate; ancestor; ancestor = ancestor.parent) {
        if (++scanSteps > GAMING_HTML_EVIDENCE_LIMITS.elements || deadlineExpired()) return 'unsupported';
        if (discardedSet.has(ancestor)) return 'unsupported';
      }
    }
    for (const element of discarded) removed.add(element);
    plans.push({ start, removed: discarded, bucket });
    availableBuckets.add(bucket);
  }
  if (deadlineExpired()) return 'unsupported';
  for (const plan of plans) {
    // Consume only the protocol's hidden transport wrapper. Destination
    // ancestry and hidden/restricted descendants remain under normal policy.
    $(plan.removed[0]).before($(plan.bucket).contents());
    $(plan.removed).remove();
    $(plan.bucket).remove();
    plan.start.data = '$';
  }
  return 'restored';
}

function characters(value: string): string {
  return value.normalize('NFKC').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2060\u2066-\u2069\ufeff]/g, ' ');
}
function text(value: string): string {
  return characters(value).replace(/\s+/g, ' ').trim();
}
/** The instruction filter's comparison view: the same characters and the shared block whitespace. */
function blockText(value: string): string {
  return normalizeGamingDocumentTextBlocks(characters(value));
}
function closed(element: Element): boolean {
  return Boolean((element as LocatedElement).sourceCodeLocation?.endTag);
}
function hasArticleInlineHidingStyle($: CheerioAPI, element: Element): boolean {
  const style = $(element).attr('style');
  if (!style) return false;
  const winning = new Map<string, { value: string; important: boolean }>();
  for (const [, property, value, priority] of style.matchAll(ARTICLE_INLINE_VISIBILITY)) {
    const key = property.toLowerCase();
    if (priority || !winning.get(key)?.important) {
      winning.set(key, { value: value.trim().toLowerCase(), important: Boolean(priority) });
    }
  }
  const visibility = winning.get('visibility')?.value;
  return winning.get('display')?.value === 'none' || winning.get('content-visibility')?.value === 'hidden'
    || visibility === 'hidden' || visibility === 'collapse';
}
function cleanElementText($: CheerioAPI, element: Element): string {
  const copy = $(element).clone();
  copy.find('script,style,template,table,ul,ol,dl').remove();
  copy.find('blockquote').prepend(' ').append(' ');
  copy.find('br').replaceWith('\n');
  return text(copy.text());
}
/** Retain source-owned text runs separated by actual HTML block boundaries. */
function articleScopeTextRuns($: CheerioAPI, element: Element, excluded: string): Array<{ value: string; intact: boolean; platformProseOnly?: true }> {
  const runs: Array<{ value: string; intact: boolean; platformProseOnly?: true }> = [];
  let adjacentLines: Array<{ value: string; intact: boolean }> = [];
  const closedBlock = closed(element);
  let fragments: string[] = [];
  let intact = closedBlock;
  let authored = false;
  const finish = (lineBreak = false) => {
    const value = text(fragments.join(''));
    if (authored) {
      const run = { value, intact };
      runs.push(run);
      adjacentLines.push(run);
    }
    // A line break may continue a prose platform declaration, but separate
    // lines still bound labelled fields. Never join across another HTML block.
    if (!lineBreak || value && !authored) {
      if (adjacentLines.length > 1) runs.push({ value: adjacentLines.map(run => run.value).join('\n'),
        intact: adjacentLines.every(run => run.intact), platformProseOnly: true });
      adjacentLines = [];
    }
    fragments = [];
    intact = closedBlock;
    authored = false;
  };
  for (const child of $(element).contents().toArray()) {
    if (child.type === 'comment' || hasArticleInlineHidingStyle($, child)) continue;
    const node = $(child);
    if (node.is('br')) {
      finish(true);
      continue;
    }
    if (node.is(ARTICLE_SCOPE_BLOCKS)) {
      finish();
      continue;
    }
    // Project visibility only for this attribution scan. The complete source
    // and its parser locations stay available for later extraction checks.
    const inlineHidden = (_index: number, inline: Element) => hasArticleInlineHidingStyle($, inline);
    const needsProjection = node.find('[style]').filter(inlineHidden).length > 0;
    const visible = needsProjection ? node.clone() : node;
    if (needsProjection) visible.find('[style]').filter(inlineHidden).remove();
    if (visible.is('q')) {
      fragments.push('"', visible.text(), '"');
      continue;
    }
    const value = visible.text();
    const authoredNode = child.type === 'text' || visible.is(ARTICLE_SCOPE_INLINE) && closed(child) && !visible.is(excluded)
      && visible.find('*').toArray().every(inline => $(inline).is(ARTICLE_SCOPE_INLINE) && closed(inline) && !$(inline).is(excluded));
    fragments.push(value);
    intact &&= authoredNode;
    // A scope statement carried only by a link is a reference, not a publisher assertion.
    authored ||= authoredNode && Boolean(value.trim());
  }
  finish();
  return runs;
}

/** Accept article-specific publisher tags only for the exact acquired article. */
function readGamingArticleDates($: CheerioAPI, sourceUrl: string): GamingAcquiredSourceDates | undefined {
  const canonical = $('head > link[rel="canonical"]');
  if (canonical.length !== 1) return;
  try {
    const href = canonical.attr('href');
    if (!href?.trim() || new URL(href, sourceUrl).href !== sourceUrl) return;
  } catch { return; }
  const read = (field: 'published_time' | 'modified_time') => {
    const tags = $('head > meta[property="article:' + field + '"]');
    if (tags.length !== 1) return;
    const value = tags.attr('content')?.trim();
    if (!value) return;
    const calendar = /^(\d{4}-\d{2}-\d{2})(?:T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,3})?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d))?$/u.exec(value)?.[1];
    if (!calendar || !parseGamingCurrentnessDate(calendar, 'year-month-day')) return;
    const instant = Date.parse(value);
    if (!Number.isFinite(instant)) return;
    return new Date(instant).toISOString();
  };
  const publishedAt = read('published_time');
  const sourceUpdatedAt = read('modified_time');
  if (publishedAt || sourceUpdatedAt) return { ...(publishedAt ? { publishedAt } : {}), ...(sourceUpdatedAt ? { sourceUpdatedAt } : {}) };
}

const ARTICLE_PREVIEW_NOTICE = /^(?:(?:update|note):\s*)?(?:this|the) (?:guide|article|walkthrough) (?:covers|describes|is based on) (?:the )?(?:(?:public )?test server|(?:pre-release|preview)(?: build| documentation| gameplay| information| version)?)[.!]?$/iu;
const ARTICLE_PLANNED_RELEASE = /^(?:(?:update|note):\s*)?[\p{L}\p{N}'’ -]{1,80} (?:is|are) (?:set to release|scheduled for release|planned for release)(?: in [\p{L} -]{1,40})? on (?:\d{4}-\d{2}-\d{2}|(?:January|February|March|April|May|June|July|August|September|October|November|December) (?:[1-9]|[12]\d|3[01]), \d{4})[.!]?$/iu;

const ARTICLE_DATE_DISPLAY = new Intl.DateTimeFormat('en-US', {
  dateStyle: 'long', timeZone: 'UTC'
});

/** Keep bare publisher timestamps as attribution and inline dates in their authored prose. */
function removeDuplicateArticleDateLabels($: CheerioAPI, article: Element, dates: GamingAcquiredSourceDates): void {
  const siblings = $(article).contents().toArray()
    .filter(node => node.type !== 'comment' && (node.type !== 'text' || $(node).text().trim()));
  const isSeparate = (node: typeof siblings[number] | undefined) => !node
    || $(node).is('time,p,h1,h2,h3,h4,h5,h6,header,section,div');
  siblings.forEach((node, index) => {
    if (!$(node).is('time[datetime]') || !isSeparate(siblings[index - 1]) || !isSeparate(siblings[index + 1])) return;
    const label = $(node);
    const property = label.attr('itemprop');
    const verified = property === 'datePublished' ? dates.publishedAt : property === 'dateModified' ? dates.sourceUpdatedAt : undefined;
    if (!verified || label.children().length) return;
    const day = verified.slice(0, 10);
    if (label.attr('datetime') === day && [day, ARTICLE_DATE_DISPLAY.format(new Date(verified))].includes(text(label.text())))
      label.replaceWith(' ');
  });
}

/** A detached related guide must declare its own recognized game in both its heading and lead. */
function hasSeparateArticleGuideScope($: CheerioAPI, aside: Element, excluded: string): boolean {
  const element = $(aside);
  const [heading, paragraph] = element.children().toArray();
  if (!heading || !paragraph || !closed(aside) || !closed(heading) || !$(heading).is('h2,h3,h4,h5,h6')
    || !$(paragraph).is('p') || $([heading, paragraph]).closest(excluded).length) return false;
  const opening = element.contents().toArray();
  if (opening.slice(0, opening.indexOf(heading)).some(node => node.type !== 'comment'
    && !(node.type === 'text' && !$(node).text().trim()))) return false;
  const title = text($(heading).text());
  const game = title.length <= 160 && /\b(?:guide|walkthrough)$/iu.test(title) && detectGamingRegistryAlias(title);
  if (!game) return false;
  const lead = articleScopeTextRuns($, paragraph, excluded)[0];
  const declaration = lead?.intact && /^In(?: the game)?\s+([^,.!?;]{1,160}),/iu.exec(lead.value);
  return Boolean(declaration && resolveGamingRegistryGame(declaration[1].trim())?.id === game.id);
}

function listElementText($: CheerioAPI, element: Element): string {
  const copy = $(element).clone();
  copy.find('script,style,template,table,ul,ol,dl').remove();
  copy.find('blockquote').prepend('\n').append('\n');
  copy.find('br').replaceWith('\n');
  copy.find('p,div').append('\n');
  return copy.text().split('\n').map(text).filter(Boolean).join('\n');
}
/** The whole text of an element on one line, with what stands in the lists and tables inside it. */
function wholeText($: CheerioAPI, element: Element): string {
  const joint = $(element).is('li') ? '; ' : ', ';
  if (!$(element).children().length) return text($(element).text());
  const copy = $(element).clone();
  copy.find(`script,style,template,${EXCLUDED}`).remove();
  copy.find('br').replaceWith('\n');
  copy.find('p,div,table,caption,tr,td,th,ul,ol,li,dl,dt,dd,h1,h2,h3,h4,h5,h6').prepend('\n').append('\n');
  copy.find('blockquote').each((_, quote) => {
    $(quote).text('\n\u201c' + $(quote).text().split('\n').map(text).filter(Boolean).join(' ') + '\u201d\n');
  });
  return copy.text().split('\n').map(text).filter(Boolean)
    .reduce((line, part) => line + (!line ? '' : /[:;,.!?]$/u.test(line) ? ' ' : joint) + part, '');
}
/** Editions and expansions by the names that say so. One word alone ("Bedrock") can also be a thing in the game. */
const RELEASE_IDENTITIES = [...gamingRegistryExpansionNames(), ...GAMING_GAME_REGISTRY.games.flatMap(game => game.editions.flatMap(edition => edition.aliases))]
  .map(normalizeGamingRegistryIdentity);
/** Whether a text names a registered game, edition or expansion. */
function namesKnownRelease(value: string): boolean {
  const identity = `-${normalizeGamingRegistryIdentity(value)}-`;
  return detectGamingRegistryAlias(value) !== undefined || RELEASE_IDENTITIES.some(name => identity.includes(`-${name}-`));
}
function eligible($: CheerioAPI, element: Element): boolean {
  const node = $(element);
  if (node.closest(EXCLUDED).length || node.closest('blockquote').length) return false;
  const discussion = node.closest(DISCUSSION);
  // Schema is only a bounded selection hint. It never establishes authority or freshness.
  const unrelated = node.closest(UNRELATED_DISCUSSION);
  if (unrelated.length && (!discussion.length || (!discussion.is('article') && !discussion.closest('main,[role="main"]').length)
    || !discussion.parents().toArray().includes(unrelated.get(0)!))) return false;
  return true;
}
function unique(values: string[]): string[] { return [...new Set(values.filter(Boolean))]; }
const sentencesOf = (value: string): string[] => value.split(/(?<=[.!?])\s+/u);

/** Rows and lists are packed as densely as the whole rows of one table are, and a page keeps this many such texts. */
export const GAMING_PLACED_TEXT_LIMITS = Object.freeze({ rowChars: 900, besideChars: 400, noteChars: 1_500, texts: 64 });

/** One table or list of a page, as it stands there. */
export interface GamingPlacedText {
  /** Its rows or items. `shown` marks one that a whole record or the prose shows already. It is laid out beside the others only. */
  rows: readonly { text: string; shown?: boolean }[];
  /** A row does not say by itself what it is about, as in a table without headers. The rows are laid out all together or not at all. */
  together?: boolean;
  caption?: string; footer?: string;
  /** What it stands under: headings, a reporter. And where the nearest of these headings stands. */
  under?: readonly string[]; underAt?: number;
  /** The text right above and right below. */
  above?: string; below?: string;
  /** The sentences that may restrict it, and where each stands. */
  notes?: readonly { text: string; at: number }[];
  /** Where it begins and ends on the page. */
  at: number; end: number;
  scope: string; provenance: Omit<GamingEvidenceUnit['provenance'], 'policyVersion'>;
}

/**
 * Text that extraction takes out of the prose and shows in no whole record: a row without a header, a bullet with two parts, a
 * list of names. The lanes that match words must not take a piece of it for a fact, so it never returns to the prose. It becomes a
 * record without fields, which only a reading of the evidence is shown: those lanes use a record by its fields.
 *
 * It is laid out as it stands on the page, a line for each row, below its headings and between the text beside it. The sentences
 * that may restrict it are added in their place, the nearest first, as far as there is room. A row that cannot be shown whole, or
 * not with its caption, footer and headings, is left out. So are rows that say which game or edition they are about: every lane reads the scope of a page from its text, and
 * what no lane had seen must not decide that. Small tables and lists share one text, because a reading is shown only a few. One
 * without a heading or a lead-in of its own never stands under those of another.
 */
export function placeGamingText(blocks: readonly GamingPlacedText[], { statesScope }: GamingReadingLayout, pageTitle = ''): GamingEvidenceUnit[] {
  const { rowChars, noteChars, texts } = GAMING_PLACED_TEXT_LIMITS;
  interface Piece { block: GamingPlacedText; under: string[]; head: string[]; rows: string[]; tail: string[]; size: number }
  const whole = GAMING_STRUCTURAL_EVIDENCE_LIMITS.usableUnitChars;
  const packs: Array<{ pieces: Piece[]; size: number }> = [];
  const known = new Set<string>();
  for (const block of [...blocks].sort((left, right) => left.at - right.at)) {
    const groups: Array<{ rows: string[]; size: number; shown: boolean }> = [];
    for (const { text: row, shown = false } of block.rows) {
      const last = groups.at(-1);
      if (last && (block.together || last.size + row.length < rowChars)) { last.rows.push(row); last.size += row.length + 1; last.shown &&= shown; }
      else groups.push({ rows: [row], size: row.length, shown });
    }
    for (const group of groups) {
      if (group.shown || group.size >= whole || statesScope([block.caption ?? '', ...group.rows, block.footer ?? ''].filter(Boolean), pageTitle)) continue;
      let room = whole - group.size;
      // What stands over or under the rows can restrict them. Rows for which it has no room are not laid out without it.
      const lines = (wanted: ReadonlyArray<string | undefined>) => wanted.filter((line): line is string => Boolean(line) && !group.rows.includes(line!));
      const under = lines(block.under ?? []);
      const head = lines([block.caption, block.above]);
      const tail = lines([block.footer, block.below]);
      room -= [...under, ...head, ...tail].reduce((size, line) => size + line.length + 1, 0);
      if (room < 0) continue;
      const piece = { block, under, head, rows: group.rows, tail, size: whole - room };
      // Pages print the same list twice, for a wide and for a narrow screen.
      const text = [...under, ...head, ...group.rows, ...tail].join('\n');
      if (known.has(text)) continue;
      known.add(text);
      const pack = packs.at(-1);
      const led = (part: Piece) => part.under.length + part.head.length > 0;
      if (pack && (piece.under.length > 0 || !pack.pieces.some(part => part.under.length)) && (led(piece) || !pack.pieces.some(led)) && pack.size + piece.size < rowChars) { pack.pieces.push(piece); pack.size += piece.size + 1; }
      else packs.push({ pieces: [piece], size: piece.size });
    }
  }
  return packs.slice(0, texts).flatMap(({ pieces, size }) => {
    let room = noteChars - size;
    const away = ({ at }: { at: number }) => Math.min(...pieces.map(({ block }) => at < block.at ? block.at - at : Math.max(0, at - block.end)));
    const beside = pieces.flatMap(piece => [...piece.under, ...piece.head, ...piece.rows, ...piece.tail]);
    const notes = [...new Map(pieces.flatMap(({ block }) => block.notes ?? []).map(note => [note.text, note])).values()]
      .filter(note => !beside.some(line => line.includes(note.text))).sort((left, right) => away(left) - away(right))
      .filter(note => note.text.length < room && (room -= note.text.length + 1) > 0).sort((left, right) => left.at - right.at);
    const lines: string[] = [];
    const upTo = (at: number) => { while (notes.length && notes[0].at < at) lines.push(notes.shift()!.text); };
    for (const [index, { block, under, head, rows, tail }] of pieces.entries()) {
      const previous = pieces[index - 1];
      upTo(block.underAt ?? block.at);
      lines.push(...under.filter(line => line !== previous?.under[0]));
      upTo(block.at);
      lines.push(...head.filter(line => line !== previous?.tail.at(-1)), ...rows, ...tail);
    }
    upTo(Infinity);
    const value = lines.join('\n');
    // Never filter a malicious clause and show what is left as the whole text.
    if (filterGamingDocumentInstructions(value) !== blockText(value)) return [];
    const [{ block }] = pieces;
    return [{ id: createHash('sha256').update(`${GAMING_EVIDENCE_UNIT_POLICY_VERSION}\n${block.provenance.sourceUrl}\ntext\n${value}`).digest('hex').slice(0, 24),
      kind: 'paragraph' as const, text: value, fields: [], context: { scope: block.scope },
      provenance: { ...block.provenance, policyVersion: GAMING_EVIDENCE_UNIT_POLICY_VERSION }, integrity: { status: 'complete' as const, reasons: [] } }];
  });
}

/** A closed source label owns its following list, including bounded layout
 * wrappers. Independent sections and intervening headings are scope boundaries. */
function applicabilityListLabel($: CheerioAPI, list: Element): ApplicabilityListLabel | undefined {
  let current = $(list);
  let complete = true;
  const exhausted = (): ApplicabilityListLabel => ({ label: '', complete: false, preserveOnly: true, exhausted: true });
  for (let depth = 0; depth < APPLICABILITY_LAYOUT_LIMITS.ancestors && current.length; depth++, current = current.parent()) {
    if (depth > 0 && current.is('article,main,figure,body,html')) return undefined;
    const previous = current.prevAll().toArray();
    for (const sibling of previous.slice(0, APPLICABILITY_LAYOUT_LIMITS.siblings)) {
      // A heading can own the following section, but a separate sibling section
      // cannot lend its internal label to another independent section/list.
      if ($(sibling).is('section,article,main,figure,ul,ol,dl,table')) return undefined;
      const value = cleanElementText($, sibling);
      if (!value) continue;
      const match = APPLICABILITY_LIST_LABEL.exec(value);
      if (match) {
        const sourceLabel = match[1].toLowerCase();
        return { label: /^platforms?$/u.test(sourceLabel) ? 'Platforms'
          : /^regions?$/u.test(sourceLabel) ? 'Regions' : /^editions?$/u.test(sourceLabel) ? 'Edition'
            // The structural evidence vocabulary already maps Version to Patch.
            : /^(?:versions?|patch(?:es)?)$/u.test(sourceLabel) ? 'Patch' : 'Source use',
          complete: complete && closed(sibling), preserveOnly: /^(?:source use|usage restrictions)$/u.test(sourceLabel) };
      }
      if ($(sibling).is('h1,h2,h3,h4,h5,h6,section,article,main,figure,ul,ol,dl,table')) return undefined;
      complete = false;
    }
    if (previous.length > APPLICABILITY_LAYOUT_LIMITS.siblings) return exhausted();
    if (depth > 0 && current.is('section')) return undefined;
  }
  return current.length ? exhausted() : undefined;
}

/** Parse only the already acquired HTML. There is no fetch, script evaluation, or question input. */
export function extractGamingHtmlEvidence(input: GamingEvidenceExtractionInput & { reading?: GamingReadingLayout },
  embeddedRows: readonly GamingEmbeddedRows[] = []): GamingHtmlEvidenceExtractionResult {
  const result: GamingHtmlEvidenceExtractionResult = {
    units: [], attempts: [], subreasons: [], truncated: Boolean(input.transportTruncated),
    inputBytes: Buffer.byteLength(input.body, 'utf8'), outputChars: 0
  };
  const htmlContent = ['text/html', 'application/xhtml+xml'].includes(input.contentType);
  // The downstream prose extractor parses accepted plaintext and responses
  // without a media type as HTML too. Inspect that same DOM interpretation
  // before selectors can omit a tainted block; retain their prose-only contract.
  if (!htmlContent && !['text/plain', ''].includes(input.contentType)) return result;
  const limit = GAMING_HTML_EVIDENCE_LIMITS;
  const fail = (reason: string) => { if (!result.subreasons.includes(reason)) result.subreasons.push(reason); };
  const deadlineExpired = () => {
    if (input.deadlineAt === undefined || Date.now() < input.deadlineAt) return false;
    result.truncated = true; result.proseBody = '';
    fail('extraction_budget_exhausted');
    return true;
  };
  if (deadlineExpired()) return result;
  if (input.body.length > limit.htmlChars || countGamingHtmlElements(input.body, limit.elements) > limit.elements) {
    result.truncated = true; result.proseBody = ''; fail('extraction_budget_exhausted'); return result;
  }
  if (deadlineExpired()) return result;
  // Plain text without tag/entity openers has no DOM-only interpretation to
  // inspect. Scan the complete accepted body while avoiding a second large OCR
  // parse; any possible markup or entity still takes the parser-owned path.
  if (!htmlContent && !/[<&]/u.test(input.body)) {
    const visibleText = text(input.body);
    if (GAMING_SOURCE_USE_RESTRICTION.test(visibleText)) result.sourceUseRestricted = true;
    if (filterGamingDocumentInstructions(input.body) !== blockText(input.body)) fail('source_instruction_filtered');
    deadlineExpired();
    return result;
  }
  // Runtime Cheerio uses parse5; the repository's legacy ambient types omit its location option.
  const parseOptions = { sourceCodeLocationInfo: true };
  const $ = load(input.body, parseOptions as Parameters<typeof load>[1]);
  preservePrimaryContentSidebarLayouts($, gamingDocumentFetchOptions(input.sourceUrl).primaryContentSelectors);
  const extractionProfile = gamingDocumentExtractionProfile(input.sourceUrl);
  const articleNodeDenied = (element: Element) => !eligible($, element)
    || (extractionProfile?.removeSelectors ?? []).some(selector => $(element).closest(selector).length > 0);
  const articleOwner = htmlContent && !input.transportTruncated ? readGamingArticleOwner($, articleNodeDenied) : undefined;
  const originalArticleScope = articleOwner ? readGamingArticleScope($, articleNodeDenied, articleOwner) : undefined;
  if (deadlineExpired()) return result;
  const articlePlatforms = new Map<string, { node: Element; platform: string }>();
  const articleScopeAssertions = new Set<string>();
  let articlePreviewNotice: string | undefined;
  let articleScopeUnverified = false;
  if (articleOwner) {
    // An article-wide restriction still binds the opening when a sibling note
    // is removed or its heading loses the original block boundary in prose.
    const excluded = `blockquote,q,code,pre,[role="menu"],.d-none,.visually-hidden,.sr-only,${GAMING_DOCUMENT_FURNITURE_SELECTOR},${UNRELATED_DISCUSSION}`;
    const { article } = articleOwner;
    const openingParagraphs = new Set($(article).find('p').slice(0, 8).toArray());
    const detachedGuides = new Set($(article).find('aside').toArray()
      .filter(aside => hasSeparateArticleGuideScope($, aside, excluded)));
    for (const node of [article, ...$(article).find('p,div,section,aside,h2,h3,h4,h5,h6,li').toArray()]) {
      if (deadlineExpired()) return result;
      const element = $(node);
      if (element.closest(excluded).length || element.parents('[style]').addBack('[style]').toArray()
        .some(ancestor => hasArticleInlineHidingStyle($, ancestor))) continue;
      for (const { value, intact, platformProseOnly } of articleScopeTextRuns($, node, excluded)) {
        if (!articlePreviewNotice && intact && !platformProseOnly && openingParagraphs.has(node)
          && !element.closest('aside').length && (ARTICLE_PREVIEW_NOTICE.test(value) || ARTICLE_PLANNED_RELEASE.test(value) || readGamingAuthoredReleasePreview(value))
          && !/\b(?:unlike|comparison|contrast|if|would|could|not)\b/iu.test(value)) articlePreviewNotice = value;
        const { statements, complete: gameScopeComplete } = platformProseOnly
          ? { statements: [], complete: true } : readArticleGameAssertions(value);
        const { platforms, complete: platformScopeComplete } = readArticlePlatforms(value, platformProseOnly);
        const complete = gameScopeComplete && platformScopeComplete;
        if (complete && !statements.length && !platforms.size) continue;
        if (detachedGuides.size && $(node).parents('aside').addBack('aside').toArray().some(aside => detachedGuides.has(aside)))
          continue;
        if (!intact || !complete) {
          articleScopeUnverified = true;
          continue;
        }
        for (const statement of statements) {
          if (statement.length > MAX_ARTICLE_ASSERTION_CHARS || articleScopeAssertions.size >= 128 && !articleScopeAssertions.has(statement))
            articleScopeUnverified = true;
          else articleScopeAssertions.add(statement);
        }
        for (const platform of platforms) {
          if (articlePlatforms.has(platform.toLowerCase())) continue;
          if (articlePlatforms.size >= 32) articleScopeUnverified = true;
          else articlePlatforms.set(platform.toLowerCase(), { node, platform });
        }
      }
    }
  }
  const inspectVisibleResponse = (): string => {
    const visibleBody = $('body').clone();
    visibleBody.find('script,style,template,noscript').remove();
    // Match visible block separation before normalization: adjacent paragraphs
    // cannot join "previous" and "instructions" into a different word and evade
    // the full-response security scan after the context ceiling.
    visibleBody.find('br').replaceWith('\n');
    visibleBody.find('p,div,section,article,main,header,footer,nav,aside,li,dt,dd,table,tr,td,th,h1,h2,h3,h4,h5,h6')
      .prepend('\n').append('\n');
    const raw = visibleBody.text();
    const normalized = text(raw);
    if (GAMING_SOURCE_USE_RESTRICTION.test(normalized)) result.sourceUseRestricted = true;
    if (filterGamingDocumentInstructions(raw) !== blockText(raw)) fail('source_instruction_filtered');
    return normalized;
  };
  let visibleText = inspectVisibleResponse();
  // The context projection can omit a long article's tail or its title. Scan the
  // entire bounded visible response before selection so omitted instructions
  // cannot make a partially sanitized document eligible for grounding.
  const rawTitle = $('title').first().text();
  // Cheerio preserves adjacent inline text and decodes entities. Inspect the
  // full visible response before source furniture or navigation can disappear.
  if (GAMING_SOURCE_USE_RESTRICTION.test(text(rawTitle)))
    result.sourceUseRestricted = true;
  if (filterGamingDocumentInstructions(rawTitle) !== blockText(rawTitle)) fail('source_instruction_filtered');
  if (deadlineExpired()) return result;
  if (!htmlContent) return result;
  const stream = restoreGamingStaticStream($, deadlineExpired);
  if (deadlineExpired()) return result;
  if (stream === 'unsupported' || stream === 'restored' && input.transportTruncated) {
    result.proseBody = ''; fail('unsupported_streamed_html'); return result;
  }
  // Relocation can assemble a directive/restriction from separated fragments.
  // Inspect the complete restored view before navigation or hidden furniture
  // disappears, retaining every finding from the original response scan.
  if (stream === 'restored') visibleText = inspectVisibleResponse();
  if (deadlineExpired()) return result;
  const applicabilityLists = new Map<Element, ApplicabilityListLabel | undefined>();
  for (const list of $('ul,ol').toArray().slice(0, limit.lists)) {
    if (deadlineExpired()) return result;
    const applicability = eligible($, list) ? applicabilityListLabel($, list) : undefined;
    applicabilityLists.set(list, applicability);
    if (applicability?.exhausted) { result.applicabilityUnverified = true; fail('applicability_scope_unverified'); }
  }
  // In the body of the article a list of linked names is content: ingredients, drops, places. Like every label-only link they leave
  // the prose below, and they are laid out in their place with the other text that no whole record shows. A list that only leads to
  // places on this page is its table of contents. One that names a known release is left out: a page is identified by its text.
  const articleBody = gamingDocumentFetchOptions(input.sourceUrl).primaryContentSelectors!.join(',');
  const contentRegion = $(articleBody).length ? articleBody : 'body';
  const contentLists = new Map<Element, boolean>();
  const isContentList = (list: Element): boolean => {
    const known = contentLists.get(list);
    if (known !== undefined) return known;
    const content = eligible($, list) && $(list).closest(contentRegion).length > 0
      && $(list).find('a[href]').toArray().some(anchor => !$(anchor).attr('href')!.startsWith('#')) && !namesKnownRelease(wholeText($, list));
    contentLists.set(list, content);
    return content;
  };
  /** The whole text of what held a name of such a list, and the items of the list, as they stood before the names left. */
  const linkedTexts = new Map<Element, string>();
  const linkedItems = new Map<Element, Element[]>();
  const whole = (element: Element): string => linkedTexts.get(element) ?? wholeText($, element);
  // A label-only linked article is catalog navigation, not a source-wide game
  // declaration or a structured gameplay record. Inspect the complete response
  // above first; omission cannot erase source instructions or use restrictions.
  for (const item of $('li').toArray()) {
    if (deadlineExpired()) return result;
    const node = $(item);
    const parentList = node.closest('ul,ol').get(0);
    // Unknown/exhausted list layouts remain visible; a labelled applicability
    // value cannot become disposable navigation merely because it is linked.
    if (!parentList || !applicabilityLists.has(parentList) || applicabilityLists.get(parentList)) continue;
    if (!closed(item) || node.children('ul,ol,dl,table').length || node.find('ul,ol,dl,table').length) continue;
    const anchors = node.find('a[href]');
    if (!anchors.length || anchors.length > 16 || anchors.toArray().some(anchor => !closed(anchor))) continue;
    const structuredLabel = listElementText($, item);
    const label = text(structuredLabel);
    if (!label || label.length > GAMING_HTML_EVIDENCE_LIMITS.unitChars
      || [...structuredLabel.matchAll(/(?:^|[;|\n])\s*([^:;|\n]{1,80}):/gu)].some(match => RECORD_FIELD_LABEL.test(match[1])
        || /^(?:platforms?|regions?|effective(?: from| until)?|published(?: at)?|source updated(?: at)?|last updated|season|current (?:patch|build|season)|valid (?:from|until))$/iu.test(match[1]))
      // Linked facts, short steps and version/date-bearing release entries are
      // authored evidence even if their entire visible text is a single link.
      || /[.!?](?:\s|$)|\p{N}/u.test(label)
      || /\b(?:patch(?:es)?|builds?|updates?|releases?|versions?|seasons?|platforms?|effective|published|updated|baseline|supersedes)\b/iu.test(label)
      || /^(?:(?:first|next|then)[,:]?\s+)?(?:to\s+|attack\b|avoid\b|block\b|collect\b|defeat\b|dodge\b|equip\b|explore\b|follow\b|gather\b|heal\b|jump\b|move\b|open\b|press\b|restore\b|save\b|select\b|spend\b|upgrade\b|use\b|wait\b|this\s+(?:guide|article|page|document|source)\b)/iu.test(label)
      || /\b(?:is|are|was|were|has|have|only|not|no|without|except|requires?|costs?|grants?|unlocks?|available|must|should)\b/iu.test(label)
      || hasGamingActionableProse(label) || gamingAttributableClaimText(label)) continue;
    const remainder = node.clone();
    remainder.find('a[href]').remove();
    if (!/^[\s|/,:;.!?()[\]{}•–—-]*$/u.test(remainder.text())) continue;
    if (input.reading && isContentList(parentList)) {
      if (!linkedItems.has(parentList)) linkedItems.set(parentList, $(parentList).children('li').toArray());
      for (const holder of [item, ...node.parents('li,dt,dd,td,th').toArray()]) if (!linkedTexts.has(holder)) linkedTexts.set(holder, wholeText($, holder));
    }
    node.remove();
  }
  if (deadlineExpired()) return result;
  // Inspect the complete visible response above before omitting existing
  // publisher furniture from either structured records or the prose fallback.
  for (const selector of gamingDocumentExtractionProfile(input.sourceUrl)?.removeSelectors ?? []) $(selector).remove();
  if (deadlineExpired()) return result;
  // A named article topic linked after a spaced editorial separator is a local
  // reference, rather than a new source-wide game title. Preserve the paragraph
  // here; request projection can exclude only that frame after matching game
  // identity. Never annotate declarations, requirements, edition or record fields.
  const localTopicReferences: NonNullable<GamingHtmlEvidenceExtractionResult['localTopicReferences']> = [];
  const referenceAnchors = $('p > a[href]').toArray().slice(0, 256);
  const paragraphTexts = new Map<Element, string>();
  const paragraphTextFor = (paragraph: Element): string => {
    let value = paragraphTexts.get(paragraph);
    if (value === undefined) { value = text($(paragraph).text()); paragraphTexts.set(paragraph, value); }
    return value;
  };
  const matchingParagraphs = new Map<string, Element[]>();
  for (const anchor of referenceAnchors) {
    const value = paragraphTextFor($(anchor).parent().get(0)!);
    if (value.length <= 512) matchingParagraphs.set(value, []);
  }
  // Count plain as well as linked equal paragraphs. A textual copy cannot move
  // a parser annotation onto an unlinked scope at an earlier occurrence.
  for (const paragraph of matchingParagraphs.size ? $('p').toArray() : []) {
    if (deadlineExpired()) return result;
    const matches = matchingParagraphs.get(paragraphTextFor(paragraph));
    if (matches && eligible($, paragraph)) matches.push(paragraph);
  }
  const paragraphOccurrences = new Map<Element, { occurrence: number; count: number }>();
  for (const matches of matchingParagraphs.values()) for (const [occurrence, paragraph] of matches.entries())
    paragraphOccurrences.set(paragraph, { occurrence, count: matches.length });
  for (const anchor of referenceAnchors) {
    if (deadlineExpired()) return result;
    const paragraph = $(anchor).parent().get(0)!;
    const paragraphText = paragraphTextFor(paragraph);
    const topic = text($(anchor).text());
    const preceding = anchor.prev?.type === 'text' ? text($(anchor.prev).text()) : '';
    if (!closed(anchor) || !closed(paragraph) || !eligible($, paragraph)
      || paragraphText.length > 512 || !topic || topic.length > 120
      || /\bthis\s+(?:guide|build|walkthrough|article|source|page|document)\s+(?:covers|is\s+(?:for|about)|requires?|needs?|only\s+works)\b/iu.test(paragraphText)
      || /\b(?:game|edition|scope|applicability|patch|platforms?)\s*:/iu.test(paragraphText)
      || /\b(?:only|requires?|needs?|exclusiv\w*|not|never|without|except|edition|dlc|expansion|remake|remaster(?:ed)?)\b/iu.test(paragraphText)
      || hasGamingActionableProse(paragraphText)
      || /\b(?:attack|avoid|block|collect|defeat|dodge|equip|explore|follow|gather|heal|jump|move|open|press|restore|save|select|spend|upgrade|use|wait|costs?|grants?|unlocks?|deals?|inflicts?)\b/iu.test(paragraphText)
      || /^(?:ii|iii|iv|\d+|classic)\b/iu.test(topic)) continue;
    const scopes = [...preceding.matchAll(/\bin\s+/giu)];
    const scope = scopes.at(-1);
    const match = scope && /^in\s+(?!the\s+game\b)([^.!?;,\n]{1,120}?)\s+[-–—]$/iu.exec(preceding.slice(scope.index));
    if (!match || `${match[1]} - ${topic}`.length > 160) continue;
    // Only the linked nominal frame is projected. Other sentences, named-game
    // scopes and contradictory assertions in the paragraph remain inspectable.
    const framePrefix = preceding.slice(scope!.index);
    const frame = `${framePrefix} ${topic}`;
    const occurrence = paragraphOccurrences.get(paragraph);
    const children = $(paragraph).contents().toArray();
    const prefix = text(children.slice(0, children.indexOf(anchor)).map(child => $(child).text()).join(''));
    const frameStart = prefix.length - framePrefix.length;
    if (!occurrence || frameStart < 0 || paragraphText.slice(frameStart, frameStart + frame.length) !== frame) continue;
    // What a reading is shown keeps the linked name, which says where or what. The name of the game is all that has to go.
    const reference = { text: input.reading ? framePrefix.replace(/\s+[-–—]$/u, '') : frame, paragraphText, paragraphOccurrence: occurrence.occurrence,
      paragraphCount: occurrence.count, frameStart, gameHash: createHash('sha256')
      .update(normalizeGamingComparableIdentity(match[1].trim())).digest('hex') };
    localTopicReferences.push(reference);
    if (localTopicReferences.length >= 64) break;
  }
  if (localTopicReferences.length) result.localTopicReferences = localTopicReferences;
  if (visibleText.length <= 300 && /\b(?:verify (?:that )?you are human|checking your browser|enable javascript and cookies to continue|sign in to continue|log in to continue)\b/iu.test(visibleText)) {
    result.proseBody = ''; fail('access_challenge'); return result;
  }
  if (visibleText) result.printsText = true;
  const carriesData = $('script[type="application/json"],script[type="application/ld+json"]').length > 0;
  // A page that prints nothing can still carry its records as data. They are read on their own, and need the title that says what they
  // are about.
  if (!visibleText && !(input.reading && carriesData) && $('noscript').text().match(/\b(?:enable|requires?|needs?)\b.{0,40}\bjavascript\b/iu)) {
    result.proseBody = ''; fail('script_rendering_required'); return result;
  }
  if (!visibleText && $('body img,body canvas').length && !carriesData) {
    result.proseBody = ''; fail('image_only_content'); return result;
  }
  const elementIndex = new Map<Element, number>();
  const idElements = new Map<string, Element[]>();
  $('*').each((index, node) => {
    elementIndex.set(node, index);
    const id = $(node).attr('id');
    if (id) idElements.set(id, [...(idElements.get(id) ?? []), node]);
  });
  const contextReasons = new Map<string, string[]>();
  const markContext = (scope: string, reason: string) => contextReasons.set(scope, unique([...(contextReasons.get(scope) ?? []), reason]));
  const removedProseElements = new Set<Element>();
  const intactTransportScope = (element: Element) => !input.transportTruncated
    || $(element).parents('section,article,figure').toArray().some(closed);
  const exhausted = () => {
    const stopped = result.units.length >= limit.units || result.outputChars >= limit.outputChars
      || (input.deadlineAt !== undefined && Date.now() >= input.deadlineAt);
    if (stopped) { result.truncated = true; fail('extraction_budget_exhausted'); }
    return stopped;
  };
  const identities = new Map<string, GamingEvidenceUnit>();
  const qualifierValues = new Map<Element, string>();
  const qualifierSelector = 'p,figcaption,small,[role="note"],div,span';
  const standaloneSpans = new Map<Element, Set<Element>>();
  function standaloneSpan(element: Element): boolean {
    const parent = $(element).parent();
    if (!parent.is('body,main,article,section,div')) return false;
    const parentElement = parent.get(0)!;
    let spans = standaloneSpans.get(parentElement);
    if (!spans) {
      spans = new Set<Element>();
      const siblings = parent.contents().toArray().filter(sibling => sibling.type !== 'comment'
        && (sibling.type !== 'text' || text($(sibling).text())));
      const boundary = (sibling: Element | undefined) => !sibling
        || $(sibling).is('p,div,main,article,section,figure,table,ul,ol,dl,h1,h2,h3,h4,h5,h6,script');
      for (const [index, sibling] of siblings.entries()) {
        if ($(sibling).is('span') && boundary(siblings[index - 1]) && boundary(siblings[index + 1])) spans.add(sibling);
      }
      standaloneSpans.set(parentElement, spans);
    }
    return spans.has(element);
  }
  const qualifierBlockEligibility = new Map<Element, boolean>();
  const formattedQualifierBlocks = new Map<Element, boolean>();
  const inlineQualifierSelector = 'span,b,strong,em,i,small,br';
  function formattedQualifierBlock(element: Element): boolean {
    const cached = formattedQualifierBlocks.get(element);
    if (cached !== undefined) return cached;
    const node = $(element);
    const inlineOnly = node.is('div,span') && !node.closest('aside').length && node.children().length > 0
      && (!node.is('span') || standaloneSpan(element))
      && node.children().toArray().every(child => $(child).is(inlineQualifierSelector))
      && node.find('*').toArray().every(child => $(child).is(inlineQualifierSelector));
    const value = inlineOnly ? text(node.text()) : '';
    const formatted = inlineOnly && (QUALIFIER.exec(value)?.index === 0
      || COMPARISON_PROSE.test(value) && PRIMARY_RECORD_QUALIFICATION.test(value));
    formattedQualifierBlocks.set(element, formatted);
    return formatted;
  }
  const qualifierBlock = (_: number, element: Element) => {
    const cached = qualifierBlockEligibility.get(element);
    if (cached !== undefined) return cached;
    const eligible = !$(element).parents('div,span').toArray().some(formattedQualifierBlock)
      && (!$(element).is('div,span') || $(element).is('[role="note"]') || formattedQualifierBlock(element)
        || !$(element).closest('aside').length && !$(element).children().length && (!$(element).is('span') || standaloneSpan(element)));
    qualifierBlockEligibility.set(element, eligible);
    return eligible;
  };
  function nearbyQualifiers(node: cheerio.Cheerio): cheerio.Cheerio {
    const nearby = node.prevAll('p,aside,div,span,small').slice(0, 2).add(node.nextAll('p,aside,div,span,small').slice(0, 2));
    return nearby.add(nearby.find(qualifierSelector).filter(qualifierBlock));
  }
  /** A block's own text, without the blocks inside it that are notes of their own. */
  function qualifierText(block: Element): string {
    let value = qualifierValues.get(block);
    if (value === undefined) {
      const copy = $(block).clone();
      // Nested blocks are discovered separately; plain wrappers must not count them again.
      copy.find(qualifierSelector).filter(qualifierBlock).remove();
      copy.find(`script,style,template,table,ul,ol,dl,blockquote,section,article,main,figure,${GAMING_DOCUMENT_FURNITURE_SELECTOR},${UNRELATED_DISCUSSION}`).remove();
      value = text(copy.text());
      qualifierValues.set(block, value);
    }
    return value;
  }
  function context(element: Element, scope: string, caption?: string, ancestorLimit = 6): GamingEvidenceUnit['context'] {
    const node = $(element);
    let heading: string | undefined;
    let current = node;
    for (let level = 0; level < ancestorLimit && current.length && !heading; level++, current = current.parent()) {
      const candidate = current.prevAll('h1,h2,h3,h4,h5,h6').first();
      if (candidate.length) heading = text(candidate.text());
      if (!heading && current.is('section,article,main')) heading = text(current.children('h1,h2,h3,h4,h5,h6').add(current.children('header').find('h1,h2,h3,h4,h5,h6')).first().text()) || undefined;
    }
    const qualifiers: string[] = [];
    const post = node.closest(DISCUSSION).first();
    const container = node.closest('section,article,main,figure').first();
    const ancestors = node.parents().toArray();
    // The nearest whole-article scope already supplies its bounded notes below.
    // Plain publisher wrappers do not imply that an unseen semantic scope exists.
    const wholeArticleContext = container.is('article,main') && !node.parents('section,figure').length;
    if (!heading && wholeArticleContext) heading = text(container.children('h1,h2,h3,h4,h5,h6')
      .add(container.children('header').find('h1,h2,h3,h4,h5,h6')).first().text()) || undefined;
    let relevant = nearbyQualifiers(node);
    let ancestor = node.parent();
    for (let depth = 0; depth < ancestorLimit && ancestor.length && !ancestor.is('html'); depth++, ancestor = ancestor.parent()) {
      relevant = relevant.add(ancestor.children(qualifierSelector).filter(qualifierBlock)).add(nearbyQualifiers(ancestor));
    }
    if (ancestor.length && !ancestor.is('html') && wholeArticleContext) {
      const enclosingScopes = container.parents('article,main');
      if (enclosingScopes.length > ancestorLimit) markContext(scope, 'required_context_missing');
      // Plain wrappers must not hide notes in an enclosing article/main scope.
      // The candidate-scope check below still excludes independent sibling scopes.
      relevant = relevant.add(enclosingScopes.slice(0, ancestorLimit).find(qualifierSelector).filter(qualifierBlock));
    }
    if (ancestor.length && !ancestor.is('html') && !wholeArticleContext) markContext(scope, 'required_context_missing');
    if (container.length) relevant = relevant.add(container.find(qualifierSelector).filter(qualifierBlock));
    let qualifierElements = 0;
    relevant.each((_, sibling) => {
      if (deadlineExpired()) { markContext(scope, 'required_context_missing'); return false; }
      const selected = $(sibling);
      if (selected.is('span') && !qualifierBlock(0, sibling)) return;
      if (selected.closest(`${GAMING_DOCUMENT_FURNITURE_SELECTOR},blockquote,table:not([role="presentation"]),ul,ol,dl`).length) return;
      const candidateScope = selected.closest('section,article,main,figure').get(0);
      if (candidateScope && candidateScope !== container.get(0) && !ancestors.includes(candidateScope)) return;
      if (selected.closest(UNRELATED_DISCUSSION).length && (!post.length || selected.closest(DISCUSSION).get(0) !== post.get(0))) return;
      // Container wrappers must not import a sibling record or a quoted correction.
      const value = qualifierText(sibling);
      // Nearby wrappers must obey the same comparison boundary as discovered blocks.
      if (selected.is('div,span') && COMPARISON_PROSE.test(value) && !PRIMARY_RECORD_QUALIFICATION.test(value)) return;
      if (QUALIFIER.test(value)) {
        if (++qualifierElements > 64) { markContext(scope, 'required_context_missing'); return false; }
        qualifiers.push(value);
        if (!closed(sibling) || formattedQualifierBlock(sibling)
          && selected.find('*').toArray().some(child => !$(child).is('br') && !closed(child))) markContext(scope, 'content_truncated');
      }
    });
    const attribution = post.length
      ? text(post.find('[itemprop="author"]').first().text()).slice(0, 160) : undefined;
    if ([heading, caption, ...qualifiers].some((value) => value && value.length > limit.contextChars)) markContext(scope, 'content_truncated');
    return { scope, ...(heading ? { heading: heading.slice(0, limit.contextChars) } : {}), ...(caption ? { caption: caption.slice(0, limit.contextChars) } : {}),
      ...(qualifiers.length ? { qualifiers: unique(qualifiers).map((value) => value.slice(0, limit.contextChars)) } : {}), ...(attribution ? { attribution } : {}) };
  }
  function addUnit(kind: GamingEvidenceUnit['kind'], fields: Fields, node: Element,
    strategy: GamingEvidenceUnit['provenance']['strategy'], unitContext: GamingEvidenceUnit['context'], reasons: string[] = []): GamingEvidenceUnit | undefined {
    if (exhausted() || !fields.length) return;
    const integrityReasons = [...reasons, ...(contextReasons.get(unitContext.scope.split('/')[0]) ?? [])];
    if ($(node).find('blockquote').length) integrityReasons.push('ambiguous_field_mapping', 'quoted_content_ambiguous');
    if ((unitContext.qualifiers?.length ?? 0) > 16) {
      integrityReasons.push('content_truncated');
      unitContext = { ...unitContext, qualifiers: unitContext.qualifiers!.slice(0, 16) };
    }
    if (fields.length > limit.fields || fields.some((field) => field.value.length > limit.fieldChars || field.label.length > 160)) integrityReasons.push('content_truncated');
    fields = fields.slice(0, limit.fields).map((field) => ({ label: field.label.slice(0, 160), value: field.value.slice(0, limit.fieldChars) }));
    if (fields.some((field) => !field.label || !field.value)) integrityReasons.push('incomplete_record');
    const labels = fields.map((field) => field.label.toLowerCase());
    if (new Set(labels).size !== labels.length) integrityReasons.push('ambiguous_field_mapping');
    const parts = [unitContext.heading, unitContext.caption, unitContext.attribution ? `Reported by ${unitContext.attribution}` : undefined,
      fields.map((field) => `${field.label}: ${field.value}`).join('; '), ...(unitContext.qualifiers ?? [])].filter(Boolean);
    const fullText = parts.join('; ');
    // Do not filter a malicious clause and then advertise the remaining record as intact.
    if (filterGamingDocumentInstructions(fullText) !== blockText(fullText)) { fail('source_instruction_filtered'); return; }
    if (fullText.length > limit.unitChars) integrityReasons.push('content_truncated');
    if (result.outputChars + Math.min(fullText.length, limit.unitChars) > limit.outputChars) { result.truncated = true; fail('extraction_budget_exhausted'); return; }
    const serialized = fullText.slice(0, limit.unitChars);
    const status = integrityReasons.includes('ambiguous_field_mapping') ? 'ambiguous' : integrityReasons.length ? 'partial' : 'complete';
    const identity = JSON.stringify({ kind, fields, heading: unitContext.heading, caption: unitContext.caption,
      qualifiers: unitContext.qualifiers, attribution: unitContext.attribution });
    const known = identities.get(identity);
    if (known) return known;
    const locator = `${strategy}:element:${elementIndex.get(node) ?? 0}`;
    const id = createHash('sha256').update(`${GAMING_EVIDENCE_UNIT_POLICY_VERSION}\n${input.sourceUrl}\n${unitContext.scope}\n${identity}`).digest('hex').slice(0, 24);
    const unit: GamingEvidenceUnit = { id, kind, text: serialized, fields, context: unitContext,
      provenance: { sourceUrl: input.sourceUrl, strategy, policyVersion: GAMING_EVIDENCE_UNIT_POLICY_VERSION, locator, representation: 'html_dom' },
      integrity: { status, reasons: unique(integrityReasons) } };
    identities.set(identity, unit);
    result.units.push(unit);
    result.outputChars += serialized.length;
    for (const reason of integrityReasons) fail(reason);
    return unit;
  }

  /** The tables and lists with text that no whole record shows. */
  const blocks: GamingPlacedText[] = [];
  /** A whole record is shown as it is. One that names the game and nothing else is a label of the page and no gameplay. */
  const isShown = (unit: GamingEvidenceUnit | undefined): boolean => unit !== undefined
    && (isGamingReadableUnit(unit) || unit.fields.every(field => /^Game$/iu.test(field.label)));
  /** A paragraph that is bold as a whole is set like a heading. It stands below every real one. */
  const boldLine = (element: Element) => { const own = text($(element).text()); return own.length > 0 && own.length <= 80 && text($(element).children('b,strong').text()) === own; };
  const pageHeadings = $(input.reading ? 'h1,h2,h3,h4,h5,h6,[role="heading"],p,div' : 'h1,h2,h3,h4,h5,h6').toArray()
    .filter(heading => ($(heading).is('h1,h2,h3,h4,h5,h6,[role="heading"]') || boldLine(heading) && !$(heading).closest('table,ul,ol,dl').length) && eligible($, heading));
  const headingPlaces = pageHeadings.map(heading => {
    const level = $(heading).is('h1,h2,h3,h4,h5,h6') ? Number((heading as cheerio.TagElement).name.slice(1)) : Number($(heading).attr('aria-level')) || ($(heading).is('[role="heading"]') ? 2 : 6.5);
    return { heading, at: elementIndex.get(heading)!, level, highest: level, owner: $(heading).closest('section,article,main,figure').get(0) };
  });
  // The highest level up to each heading: above it nothing is left to find.
  headingPlaces.forEach((place, index) => { place.highest = Math.min(place.level, headingPlaces[index - 1]?.highest ?? 7); });
  const pageTitle = pageHeadings.filter(heading => $(heading).is('h1'));
  /** The headings an element stands under, and where the nearest stands. The one title of a page is left out: every source is shown with it. */
  function headingsAbove(element: Element): { path: string; at?: number } {
    const start = elementIndex.get(element)!;
    const around = new Set($(element).parents().toArray());
    const path: string[] = [];
    let at: number | undefined;
    let level = 7;
    let last = headingPlaces.length;
    for (let low = 0; low < last;) { const middle = (low + last) >> 1; if (headingPlaces[middle].at < start) low = middle + 1; else last = middle; }
    for (let index = last - 1; index >= 0 && headingPlaces[index].highest < level; index--) {
      const { heading, level: depth, owner } = headingPlaces[index];
      if (depth >= level || owner && !around.has(owner)) continue;
      level = depth;
      if (pageTitle.length === 1 && heading === pageTitle[0]) continue;
      path.unshift(text($(heading).text()));
      at ??= elementIndex.get(heading);
    }
    return { path: path.join(' > '), at };
  }
  /** The text right beside a table or list, up to the next block. Plain wrappers around it are looked through. */
  function textBeside(element: Element, side: 'prev' | 'next'): string {
    for (let node: Element | null = element; node && !$(node).is('body,article,main,section,figure,li,dd,dt,td,th'); node = node.parent) {
      const run: string[] = [];
      let block = '';
      let beside = 0;
      for (let sibling = node[side]; sibling && !block; sibling = sibling[side]) {
        // More than this is no text beside a list. It stays in the prose.
        if (++beside > 200) return '';
        const own = $(sibling);
        if (sibling.type === 'comment' || own.is(`script,style,template,noscript,${EXCLUDED}`)) continue;
        if (sibling.type === 'text' || own.is(INLINE_TEXT)) { run.push(own.is('br') ? ' ' : own.text()); continue; }
        if (run.join('').trim()) break;
        if (own.is(STRUCTURED_BLOCKS) || own.find(STRUCTURED_BLOCKS).length) return '';
        block = text(own.text());
      }
      const sentences = sentencesOf(text((side === 'prev' ? run.reverse() : run).join('')) || block).filter(Boolean);
      let size = 0;
      const near = (side === 'prev' ? sentences.reverse() : sentences).filter(sentence => (size += sentence.length + 1) <= GAMING_PLACED_TEXT_LIMITS.besideChars);
      if (near.length) return (side === 'prev' ? near.reverse() : near).join(' ');
      if (sentences.length) return '';
    }
    return '';
  }
  /** The sentences outside of tables and lists that may restrict a record, with the section and the discussion post that hold them. */
  let restrictions: Array<{ at: number; text: string; section?: Element; post?: Element | null }> | undefined;
  const readRestrictions = () => restrictions ??= $(qualifierSelector).toArray().flatMap(block => {
    if (!qualifierBlock(0, block)) return [];
    const footnote = /^[*\u2020\u2021\u00a7]/u.test(qualifierText(block));
    if (!footnote && !RESTRICTS.test(qualifierText(block))) return [];
    const node = $(block);
    if (node.closest(`${GAMING_DOCUMENT_FURNITURE_SELECTOR},blockquote,table:not([role="presentation"]),ul,ol,dl`).length) return [];
    const place = { at: elementIndex.get(block)!, section: node.closest('section,article,main,figure').get(0),
      ...(node.closest(UNRELATED_DISCUSSION).length ? { post: node.closest(DISCUSSION).get(0) ?? null } : {}) };
    return sentencesOf(qualifierText(block)).filter(sentence => footnote || RESTRICTS.test(sentence))
      .map(sentence => ({ ...place, text: sentence }));
  });
  const sourceEnd = input.body.trimEnd().length;
  /** What an element stands under, where it stands, and the sentences that may restrict it. */
  function placeOf(element: Element): Pick<GamingPlacedText, 'under' | 'underAt' | 'notes' | 'at' | 'end'> {
    const around = new Set($(element).parents().toArray());
    const post = $(element).closest(DISCUSSION).get(0);
    const at = elementIndex.get(element)!;
    const attribution = post ? text($(post).find('[itemprop="author"]').first().text()).slice(0, 160) : '';
    const headings = headingsAbove(element);
    return { under: [headings.path, attribution ? `Reported by ${attribution}` : ''], underAt: headings.at, at, end: at + $(element).find('*').length,
      notes: readRestrictions().filter(note => (!note.section || around.has(note.section)) && (note.post === undefined || note.post === post)) };
  }
  type PlacedRow = { text: () => string; shown?: boolean };
  /** Keep the rows or items of a table or list to lay them out where no whole record shows them. See placeGamingText. */
  function showInPlace(element: Element, rows: PlacedRow[], unitContext: GamingEvidenceUnit['context'],
    strategy: GamingEvidenceUnit['provenance']['strategy'], caption = '', footer = '', together = false) {
    // Where the source ends inside of it, its last row or what follows may be missing.
    const cutOff = !closed(element) && ((element as LocatedElement).sourceCodeLocation?.endOffset ?? 0) >= sourceEnd;
    if (!input.reading || rows.every(row => row.shown) || cutOff || !intactTransportScope(element) || $(element).closest('header').length
      // A list inside of a definition is laid out with the term that it describes.
      || $(element).is('ul,ol') && $(element).closest('dl').length
      || blocks.length >= limit.lists || deadlineExpired()) return;
    const place = placeOf(element);
    blocks.push({ rows: rows.map(row => ({ text: row.text(), shown: row.shown })).filter(row => /[\p{L}\p{N}]/u.test(row.text)),
      caption, footer, together, above: textBeside(element, 'prev'), below: textBeside(element, 'next'), ...place, scope: unitContext.scope,
      provenance: { sourceUrl: input.sourceUrl, strategy, locator: `${strategy}:element:${place.at}`, representation: 'html_dom' } });
  }

  // Keep the scope assertion as metadata, outside gameplay claims and passage selection.
  for (const { node, platform } of articlePlatforms.values()) {
    if (exhausted()) break;
    addUnit('paragraph', [{ label: 'Platform', value: platform }], node, 'prose',
      { scope: `${ARTICLE_PLATFORM_SCOPE_PREFIX}${elementIndex.get(node) ?? 0}` });
  }

  // DOM block boundaries survive text flattening through parser-owned metadata.
  // These paragraph units never establish gameplay facts or structural support.
  for (const [index, paragraph] of $('p,div,span').toArray().entries()) {
    if (exhausted()) break;
    if (!eligible($, paragraph) || $(paragraph).closest('table:not([role="presentation"]),ul,ol,dl').length) continue;
    const metadataBlock = !$(paragraph).is('p');
    const inlineSelector = 'span,b,strong,em,i,small,br';
    if (metadataBlock && ($(paragraph).children().toArray().some(element => !$(element).is(inlineSelector))
      || $(paragraph).is('span') && !standaloneSpan(paragraph))) continue;
    const inlineMetadata = metadataBlock ? $(paragraph).find('*').toArray() : [];
    // Only harmless inline formatting can extend a metadata block; records and wrappers cannot.
    if (metadataBlock && (inlineMetadata.some(element => !$(element).is(inlineSelector))
      || $(paragraph).find(GAMING_DOCUMENT_FURNITURE_SELECTOR).length)) continue;
    const paragraphText = cleanElementText($, paragraph);
    if (!PARAGRAPH_IDENTITY_FIELD.test(paragraphText)) continue;
    if (filterGamingDocumentInstructions(paragraphText) !== paragraphText) { fail('source_instruction_filtered'); continue; }
    const fields: Fields = [];
    let remaining = paragraphText;
    while (fields.length <= limit.fields) {
      const declaration = remaining.match(PARAGRAPH_IDENTITY_FIELD);
      if (!declaration) break;
      fields.push({ label: declaration[1], value: declaration[2].trim() });
      remaining = remaining.slice(declaration[0].length).replace(/^\s*;\s*/u, '').trimStart();
    }
    const reasons = !closed(paragraph) || !intactTransportScope(paragraph) ? ['content_truncated'] : [];
    if (inlineMetadata.some(element => !$(element).is('br') && !closed(element))) reasons.push('content_truncated');
    if ($(paragraph).find('table,ul,ol,dl,blockquote').length) reasons.push('required_context_missing');
    addUnit('paragraph', fields, paragraph, 'prose',
      { scope: `paragraph:${index}` }, reasons);
  }

  // A reading must not take for the page what its reader does not see or what is struck out. The checks of the whole page are done.
  if (input.reading) {
    $('template,tr[hidden],li[hidden],dt[hidden],dd[hidden],td[hidden],th[hidden],tr[aria-hidden="true"],li[aria-hidden="true"],td[aria-hidden="true"],del,s,strike').remove();
    $('table [style],li[style],p[style],tr[style]').filter((_, element) => /(?:^|;)\s*(?:display\s*:\s*none|visibility\s*:\s*hidden)\b/iu.test($(element).attr('style') ?? '')).remove();
    // "120" with a note 2 is not 1202.
    $('sup').prepend(' ');
  }
  result.attempts.push('html_table');
  const tables = $('table').toArray();
  for (const table of tables) {
    // Explicit layout tables may wrap primary prose. Their nested data tables
    // still follow the normal record-removal and integrity policy.
    if ($(table).attr('role') !== 'presentation' || !closed(table) || !intactTransportScope(table)) removedProseElements.add(table);
  }
  if (tables.length > limit.tables) { result.truncated = true; fail('extraction_budget_exhausted'); }
  let expandedCells = 0;
  for (const [tableIndex, table] of tables.slice(0, limit.tables).entries()) {
    if (exhausted()) break;
    // Bare values in a layout table leave the prose below. Where it holds nothing else, they are laid out, and no record is made of them.
    const bare = $(table).attr('role') === 'presentation';
    if (!eligible($, table) || bare && $(table).find('p,h1,h2,h3,h4,h5,h6,li,dt,dd,blockquote,table').length || $(table).closest('tfoot').length) continue;
    const scope = `table:${tableIndex}`;
    const caption = text($(table).children('caption').first().text());
    const unitContext = context(table, scope, caption);
    const footer = $(table).children('tfoot').clone();
    footer.find('br').replaceWith(' ');
    footer.find('p,div,section,article,li,dt,dd,tr,td,th').prepend(' ').append(' ');
    const footerText = text(footer.text());
    if (footerText) {
      unitContext.qualifiers = unique([...(unitContext.qualifiers ?? []), footerText.slice(0, limit.contextChars)]);
      if (footerText.length > limit.contextChars || !closed($(table).children('tfoot').first().get(0)!)) markContext(scope, 'content_truncated');
    }
    // Footer content qualifies body records; it cannot supply record fields or headers.
    const rows = $(table).find('tr').toArray().filter((row) => $(row).closest('table').get(0) === table && !$(row).closest('tfoot').length);
    const grid: Array<Array<{ element: Element; row: number; column: number; colSpan: number } | undefined>> = [];
    const rowReasons: string[][] = [];
    const headers = new Map<string, Element[]>();
    $(table).find('th[id]').each((_, th) => {
      if ($(th).closest('table').get(0) !== table || $(th).closest('tfoot').length) return;
      const id = $(th).attr('id')!;
      headers.set(id, [...(headers.get(id) ?? []), th]);
    });
    if (rows.length > limit.rowsPerTable) { result.truncated = true; fail('extraction_budget_exhausted'); }
    let invalidSpan = false;
    // A cell whose place is not certain can put a value under the wrong header. Such a table is not laid out.
    let uncertainSpan = false;
    for (const [rowIndex, row] of rows.slice(0, limit.rowsPerTable).entries()) {
      grid[rowIndex] ??= [];
      rowReasons[rowIndex] = [];
      if (!closed(row) || !closed(table) || !intactTransportScope(table)) rowReasons[rowIndex].push('content_truncated');
      let column = 0;
      for (const cell of $(row).children('td,th').toArray()) {
        while (grid[rowIndex][column]) column++;
        const span = (attribute: string) => {
          const raw = $(cell).attr(attribute);
          return raw === undefined ? 1 : /^\d{1,3}$/.test(raw) ? Number(raw) : 0;
        };
        let rowSpan = span('rowspan'); let colSpan = span('colspan');
        if (input.reading && (rowSpan < 1 || colSpan < 1 || rowSpan > 1 && rows.slice(rowIndex, rowIndex + rowSpan).some(other => $(other).parent().get(0) !== $(row).parent().get(0)))) invalidSpan = uncertainSpan = true;
        if (rowSpan < 1 || colSpan < 1 || rowSpan > limit.span || colSpan > limit.span || column + colSpan > limit.columns
          || rowIndex + rowSpan > Math.min(rows.length, limit.rowsPerTable) || expandedCells + rowSpan * colSpan > limit.expandedCells) {
          invalidSpan = true;
          // Such a span ends at the edge of the table. No record is made of these rows. They are only laid out side by side.
          rowSpan = Math.max(1, Math.min(rowSpan, Math.min(rows.length, limit.rowsPerTable) - rowIndex));
          colSpan = Math.max(1, Math.min(colSpan, limit.columns - column));
          if (expandedCells + rowSpan * colSpan > limit.expandedCells) break;
        }
        if (!closed(cell)) rowReasons[rowIndex].push('content_truncated');
        if ($(cell).find('table').length || ($(cell).is('td') && colSpan > 1)) rowReasons[rowIndex].push('ambiguous_field_mapping');
        for (let down = 0; down < rowSpan; down++) {
          grid[rowIndex + down] ??= [];
          for (let across = 0; across < colSpan; across++) {
            if (grid[rowIndex + down][column + across]) invalidSpan = uncertainSpan = true;
            grid[rowIndex + down][column + across] = { element: cell, row: rowIndex, column, colSpan };
            expandedCells++;
          }
        }
        column += colSpan;
      }
      if (invalidSpan && expandedCells >= limit.expandedCells) break;
    }
    const printed = (cell: Element | undefined) => cell && whole(cell) || EMPTY_CELL;
    const sideBySide = () => Array.from(grid, cells => ({ text: () => Array.from(cells ?? [], cell => printed(cell?.element)).join(' | ') }));
    if (invalidSpan || bare) {
      if (invalidSpan) fail('ambiguous_field_mapping');
      if (!uncertainSpan) showInPlace(table, sideBySide(), unitContext, 'html_table', caption, footerText, true);
      continue;
    }
    // A header across the whole width is a title of the table, not of a column.
    const width = Math.max(0, ...grid.map(cells => cells?.length ?? 0));
    let headerRows = 0;
    while (headerRows < grid.length && grid[headerRows]?.length && grid[headerRows].every((cell) => cell && $(cell.element).is('th') && $(cell.element).attr('scope') !== 'row')) headerRows++;
    // A line across the whole width opens a section: "Hard mode". Each row below it is shown with it. Another row of headers
    // in the middle changes what the columns mean, and no record is made of such a table.
    const across = (cells: typeof grid[number] | undefined) => input.reading && width > 1 && cells?.[0] && cells[0].colSpan >= width ? cells[0] : undefined;
    let titleRows = 0;
    while (titleRows < headerRows && across(grid[titleRows])) titleRows++;
    let section = grid.slice(titleRows, headerRows).map(cells => across(cells)).filter(Boolean).map(cell => whole(cell!.element)).join(' > ');
    const columnHeaderRows = grid.slice(0, headerRows).filter((cells, index) => index < titleRows || !across(cells));
    if (input.reading && headerRows && grid.slice(headerRows).some(cells => cells && cells.length > 1 && !across(cells)
      && cells.every(cell => cell && $(cell.element).is('th') && $(cell.element).attr('scope') !== 'row'))) {
      fail('ambiguous_field_mapping');
      showInPlace(table, sideBySide(), unitContext, 'html_table', caption, footerText, true);
      continue;
    }
    // Without column-record boundaries, an omitted property row can qualify
    // the entire table. Explicit headers cannot make its inspected prefix whole.
    if (!headerRows && rows.length > limit.rowsPerTable) markContext(scope, 'required_context_missing');
    // A property table, like a definition list, explicitly binds labels and
    // values inside one record container. Never combine independent row groups,
    // mixed column tables or spanning cells into an inferred tuple.
    const propertyTable = !headerRows && grid.length > 0 && rows.length === grid.length
      && new Set(rows.map(row => $(row).parent().get(0))).size === 1
      && grid.every((cells, rowIndex) => cells.length === 2 && cells.every(cell => cell && cell.row === rowIndex
        && cell.colSpan === 1 && Number($(cell.element).attr('rowspan') ?? 1) === 1)
        && $(cells[0]!.element).is('th[scope="row"]') && $(cells[1]!.element).is('td'));
    const propertyFields: Fields = [];
    const propertyReasons: string[] = [];
    const propertyQualifiers: string[] = [];
    // The text of each row with its headers, and whether a whole record shows it.
    const placed: PlacedRow[] = [];
    for (let rowIndex = headerRows; rowIndex < grid.length && !exhausted(); rowIndex++) {
      const cells = grid[rowIndex];
      if (!cells?.length) continue;
      const fields: Fields = [];
      const reasons = [...(rowReasons[rowIndex] ?? [])];
      if (headerRows && cells.length < Math.max(...grid.slice(0, headerRows).map((headerRow) => headerRow.length))) reasons.push('incomplete_record');
      const opens = across(cells);
      if (opens) section = '';
      const qualifiers = [...(unitContext.qualifiers ?? []), ...(section ? [section] : [])];
      const shownCells: Array<() => string> = [];
      const footnotes: string[] = [];
      const visited = new Set<Element>();
      const rowHeader = propertyTable ? cells[0]!.element : undefined;
      for (const [column, cell] of cells.entries()) {
        if (!cell) { reasons.push('incomplete_record'); continue; }
        if (cell.element === rowHeader) continue;
        if (visited.has(cell.element)) continue;
        visited.add(cell.element);
        if (!closed(cell.element)) reasons.push('content_truncated');
        const explicit = ($(cell.element).attr('headers') ?? '').split(/\s+/).filter(Boolean);
        const columnHeaders = explicit.length ? explicit.map((id) => headers.get(id)?.length === 1 ? headers.get(id)![0] : undefined)
          : rowHeader ? [rowHeader] : columnHeaderRows.map((headerRow) => headerRow[column]?.element);
        if (explicit.length && columnHeaders.some((header) => !header)) reasons.push('ambiguous_field_mapping');
        if ($(cell.element).find('table,ul,ol,dl').length || columnHeaders.some((header) => header && $(header).find('table,ul,ol,dl').length)) reasons.push('required_context_missing');
        if (columnHeaders.some((header) => header && $(header).find('blockquote').length)) reasons.push('ambiguous_field_mapping', 'quoted_content_ambiguous');
        const labelOf = (cells: Array<Element | undefined>) => unique(cells.filter((header): header is Element => Boolean(header)).map((header) => cleanElementText($, header))).join(' / ');
        const label = labelOf(columnHeaders);
        if (!label) reasons.push('ambiguous_field_mapping');
        fields.push({ label, value: cleanElementText($, cell.element) });
        shownCells.push(() => {
          // A cell across several columns has the headers of each. One across the whole row is a line between the rows.
          const headed = explicit.length || rowHeader ? label : cell.colSpan >= width ? ''
            : unique(Array.from({ length: cell.colSpan }, (_, offset) => labelOf(columnHeaderRows.map(headerRow => headerRow[column + offset])
              .filter(header => header && header.colSpan < width).map(header => header!.element)))).join(', ');
          return (headed && `${headed}: `) + printed(cell.element);
        });
        const footnoteLinks = (rowHeader ? $(cell.element).add(rowHeader) : $(cell.element)).find('a[href^="#"]');
        if (footnoteLinks.length > 8) reasons.push('required_context_missing');
        footnoteLinks.slice(0, 8).each((_, link) => {
          const targetId = $(link).attr('href')!.slice(1);
          const targets = idElements.get(targetId) ?? [];
          if (targets.length !== 1 || !closed(targets[0])) { reasons.push('required_context_missing'); return; }
          const qualifier = text($(targets[0]).text());
          if (qualifier.length > limit.contextChars) reasons.push('content_truncated');
          qualifiers.push(qualifier.slice(0, limit.contextChars));
          footnotes.push(qualifier);
        });
      }
      const opened = section;
      if (opens) section = whole(opens.element);
      const row: PlacedRow = { text: () => (opened ? `${opened}: ` : '') + [...shownCells.map(cell => cell()), ...unique(footnotes)].join(headerRows || rowHeader ? '; ' : ' | ') };
      placed.push(row);
      if (propertyTable) {
        propertyFields.push(...fields); propertyReasons.push(...reasons); propertyQualifiers.push(...qualifiers);
      } else row.shown = isShown(addUnit('table_row', fields, rows[rowIndex], 'html_table', { ...unitContext, scope: `${scope}/row:${rowIndex}`, ...(qualifiers.length ? { qualifiers: unique(qualifiers) } : {}) }, reasons));
    }
    if (propertyTable) {
      const shown = isShown(addUnit('table_row', propertyFields, table, 'html_table',
        { ...unitContext, scope: `${scope}/properties`, ...(propertyQualifiers.length ? { qualifiers: unique(propertyQualifiers) } : {}) }, unique(propertyReasons)));
      for (const row of placed) row.shown = shown;
    }
    // A table of header cells alone has no record.
    const titles = grid.slice(0, input.reading ? titleRows : headerRows).flatMap(([cell]) => cell && cell.colSpan >= width && placed.length ? [whole(cell.element)] : []);
    showInPlace(table, placed.length ? placed : sideBySide(), unitContext, 'html_table', [caption, ...titles].filter(Boolean).join(' > '), footerText, !headerRows && !propertyTable);
  }

  result.attempts.push('html_list', 'html_definition');
  const lists = $('ul,ol,dl').toArray();
  const consumedNestedLists = new Set<Element>();
  if (lists.length > limit.lists) {
    result.truncated = true; result.applicabilityUnverified = true;
    fail('extraction_budget_exhausted'); fail('applicability_scope_unverified');
  }
  function parseFields(value: string): Fields {
    const fields: Fields = [];
    for (const part of value.split(/[;|\n]+/).map((part) => part.trim()).filter(Boolean)) {
      const match = part.match(LABELLED_FIELD);
      if (match) fields.push({ label: text(match[1]), value: text(match[2]) });
      else if (fields.length) fields[fields.length - 1].value += `; ${text(part)}`;
      else fields.push({ label: '', value: text(part) });
    }
    return fields;
  }
  for (const [listIndex, list] of lists.slice(0, limit.lists).entries()) {
    if (exhausted()) break;
    if (!eligible($, list) || $(list).closest('table:not([role="presentation"])').length || consumedNestedLists.has(list)) continue;
    const scope = `list:${listIndex}`;
    const applicability = applicabilityLists.get(list);
    // Metadata association and its qualifier inspection share one bound. Other
    // structural records retain their established context limit.
    const unitContext = context(list, scope, undefined,
      applicability && !applicability.exhausted ? APPLICABILITY_LAYOUT_LIMITS.ancestors : 6);
    if (applicability && !applicability.preserveOnly) {
      const items = $(list).find('li').toArray().filter(item => !$(item).find('ul,ol,dl,table').length);
      const repeatedLabel = new RegExp(`^(?:${applicability.label === 'Platforms' ? 'Platforms?' : applicability.label === 'Regions' ? 'Regions?'
        : applicability.label === 'Patch' ? 'Patch|Version' : applicability.label}):\\s*`, 'iu');
      const values = items.slice(0, limit.fields).map(item => listElementText($, item).replace(repeatedLabel, ''));
      const reasons = !applicability.complete || !closed(list) || !intactTransportScope(list)
        || items.some(item => !closed(item) || $(item).find('*').toArray().some(child => !$(child).is('br,img') && !closed(child)))
        ? ['content_truncated'] : [];
      if (!values.length || values.some(value => !value)) reasons.push('incomplete_record');
      if (items.length > limit.fields) reasons.push('content_truncated');
      if ($(list).find('ul,ol,dl,table').length
        || !['Platforms', 'Regions'].includes(applicability.label) && values.length !== 1) reasons.push('ambiguous_field_mapping');
      const explicitFields = values.some(value => value.split(/[;|\n]+/u).some(part => LABELLED_FIELD.test(part.trim())));
      // Other explicit fields retain the ordinary record parser and its Game/
      // Edition vetoes. Their surrounding applicability cannot become absent.
      addUnit('paragraph', [{ label: applicability.label, value: explicitFields ? '' : values.join(', ') }], list, 'html_list',
        { ...unitContext, scope: `${scope}/applicability` }, [...reasons, ...(explicitFields ? ['incomplete_record'] : [])]);
      if (!explicitFields) {
        removedProseElements.add(list);
        for (const nestedList of $(list).find('ul,ol,dl').toArray()) consumedNestedLists.add(nestedList);
        // The label says what the page applies to only where the page means it so. "Regions" can also be places in the game.
        showInPlace(list, $(list).children('li').toArray().map(item => ({ text: () => whole(item) })), unitContext, 'html_list');
        continue;
      }
    }
    if ($(list).is('dl')) {
      removedProseElements.add(list);
      // The text of each entry, and whether a whole record shows it.
      const placed: PlacedRow[] = [];
      let fields: Fields = []; let reasons: string[] = []; let first: Element = list;
      let recordParent: Element | undefined;
      let pairs: PlacedRow[] = [];
      const flush = () => {
        const shown = isShown(addUnit('definition', fields, first, 'html_definition', { ...unitContext, scope: `${scope}/record:${elementIndex.get(first)}` }, reasons));
        placed.push(...pairs.map(pair => ({ shown, ...pair })));
        fields = []; reasons = []; pairs = [];
      };
      const entries = $(list).find('dt,dd').toArray().filter((entry) => $(entry).closest('dl').get(0) === list);
      for (let index = 0; index < entries.length && index < limit.units * 2; index++) {
        const entry = entries[index];
        if (!$(entry).is('dt')) { pairs.push({ text: () => whole(entry), shown: false }); continue; }
        const parent = $(entry).parent().get(0)!;
        // Explicit wrapper boundaries define separate records, even when their labels would form a tuple.
        if (recordParent && parent !== recordParent) flush();
        recordParent = parent;
        const label = cleanElementText($, entry);
        if (fields.some((field) => field.label.toLowerCase() === label.toLowerCase())) flush();
        if (!fields.length) first = entry;
        const next = entries[index + 1];
        if (!next || !$(next).is('dd') || $(next).parent().get(0) !== parent) {
          fields.push({ label, value: '' }); reasons.push('ambiguous_field_mapping');
          pairs.push({ text: () => `${whole(entry)}:` });
          continue;
        }
        if (!closed(list) || !closed(parent) || !closed(entry) || !closed(next) || !intactTransportScope(list)) reasons.push('content_truncated');
        if ($(entry).find('table,ul,ol,dl').length || $(next).find('table,ul,ol,dl').length) reasons.push('required_context_missing');
        if ($(entry).find('blockquote').length || $(next).find('blockquote').length) reasons.push('ambiguous_field_mapping', 'quoted_content_ambiguous');
        const values = [cleanElementText($, next)];
        const described = [next];
        pairs.push({ text: () => `${whole(entry)}: ${described.map(whole).join('; ')}` });
        index++;
        while (entries[index + 1] && $(entries[index + 1]).is('dd') && $(entries[index + 1]).parent().get(0) === parent) {
          index++;
          if (!closed(entries[index])) reasons.push('content_truncated');
          if ($(entries[index]).find('table,ul,ol,dl').length) reasons.push('required_context_missing');
          if ($(entries[index]).find('blockquote').length) reasons.push('ambiguous_field_mapping', 'quoted_content_ambiguous');
          values.push(cleanElementText($, entries[index]));
          described.push(entries[index]);
        }
        fields.push({ label, value: values.join('; ') });
      }
      flush();
      showInPlace(list, placed, unitContext, 'html_definition');
      continue;
    }
    // Each list item is its own record. Only an explicit nested field list inherits its parent item's fields.
    // The text of each item, and whether the prose or a whole record shows it.
    const rowOf = new Map<Element, PlacedRow>();
    for (const [itemIndex, item] of $(list).children('li').toArray().slice(0, limit.units).entries()) {
      const ownText = listElementText($, item);
      const row: PlacedRow = { text: () => whole(item), shown: !linkedTexts.has(item) };
      rowOf.set(item, row);
      let fields = parseFields(ownText);
      const nested = $(item).children('ul,ol').first();
      if (nested.length) {
        fields = fields.concat(nested.children('li').toArray().flatMap((child) => parseFields(listElementText($, child))));
        consumedNestedLists.add(nested.get(0)!);
        for (const descendant of nested.find('ul,ol,dl').toArray()) consumedNestedLists.add(descendant);
      }
      if (!fields.some((field) => field.label)) continue;
      // A topic-prefixed walkthrough step is still prose, not a one-column
      // record. Retain only independently complete authored sentences; nested,
      // incomplete and explicitly labelled record fields keep structural checks.
      if (fields.length === 1 && !RECORD_FIELD_LABEL.test(fields[0].label)
        && !nested.length && !$(item).find('table,ul,ol,dl,blockquote').length
        && closed(item) && closed(list) && intactTransportScope(list)
        && $(item).find('*').toArray().every(child => $(child).is('br') || closed(child))
        && hasGamingActionableProse(fields[0].value)) {
        fail('narrative_list_prose_retained');
        continue;
      }
      removedProseElements.add(item);
      const reasons = !closed(item) || !closed(list) || !intactTransportScope(list) ? ['content_truncated'] : [];
      // A leading unlabelled line cannot invalidate and erase later explicit
      // scope fields. Preserve it under a non-semantic parser label while the
      // incomplete integrity flag prevents any promotion to gameplay evidence.
      if (fields.some(field => !field.label)) {
        reasons.push('incomplete_record');
        if (fields.some(field => /^(?:game|edition|scope|applicability|patch|version|platforms?|regions?)$/iu.test(field.label))) {
          result.applicabilityUnverified = true;
          fail('applicability_scope_unverified');
        }
        fields = fields.map(field => field.label ? field : { label: 'Unlabelled content', value: field.value });
      }
      if ($(item).find('table,ul,ol,dl').length > (nested.length ? 1 : 0)) reasons.push('ambiguous_field_mapping', 'required_context_missing');
      if (nested.children('li').toArray().some((child) => !closed(child))) reasons.push('content_truncated');
      const record = addUnit('list_item', fields, item, 'html_list', { ...unitContext, scope: `${scope}/item:${itemIndex}` }, reasons);
      row.shown &&= isShown(record);
    }
    const items = (linkedItems.get(list) ?? $(list).children('li').toArray()).filter(item => !$(item).is('[hidden],[aria-hidden="true"]'));
    showInPlace(list, items.slice(0, limit.units).map(item => rowOf.get(item) ?? { text: () => whole(item) }), unitContext, 'html_list');
  }
  const scripts = new Map(embeddedRows.length ? $('script').toArray().map(script => [(script as LocatedElement).sourceCodeLocation?.startOffset, script]) : []);
  for (const { scriptAt, rows, scope, strategy } of embeddedRows) {
    const script = scripts.get(scriptAt);
    // The place of a script says nothing about its data: the last heading of the page is not theirs.
    if (script) blocks.push({ rows: rows.map(row => ({ text: row })), ...placeOf(script), under: [], underAt: undefined, scope,
      provenance: { sourceUrl: input.sourceUrl, strategy, locator: scope, representation: 'json_pointer', jsonOnly: true } });
  }
  if (input.reading && blocks.length) result.readingUnits = placeGamingText(blocks, input.reading, [rawTitle, ...pageTitle.map(heading => $(heading).text())].join('\n'));
  for (const element of removedProseElements) $(element).remove();
  // Layout cells themselves cannot be laundered into unstructured assertions.
  // Retain authored prose blocks, not bare tabular values or column headings.
  if (deadlineExpired()) return result;
  const visitedLayoutNodes = new Set<unknown>();
  $('table[role="presentation"] td,table[role="presentation"] th').each((_, cell) => {
    if (deadlineExpired()) return false;
    if (visitedLayoutNodes.has(cell)) return;
    visitedLayoutNodes.add(cell);
    $(cell).find('*').addBack().contents().each((__, child) => {
      if (deadlineExpired()) return false;
      if (visitedLayoutNodes.has(child)) return;
      visitedLayoutNodes.add(child);
      if (child.type === 'text' && !$(child).parent().closest('p,h1,h2,h3,h4,h5,h6,li,dt,dd,blockquote').length) $(child).remove();
    });
  });
  if (deadlineExpired()) return result;
  $(EXCLUDED).remove();
  $(UNRELATED_DISCUSSION).each((_, node) => {
    if (deadlineExpired()) return false;
    if ($(node).is(DISCUSSION)) return;
    const primaryPosts = $(node).find(DISCUSSION).filter((__, post) => eligible($, post));
    if (!primaryPosts.length) { $(node).remove(); return; }
    // A recognized primary post does not grant its surrounding comments trust.
    // Keep outermost eligible posts once, excluding every unrelated sibling.
    const selected = new Set(primaryPosts.toArray());
    $(node).replaceWith(primaryPosts.filter((__, post) => !$(post).parents().toArray().some(parent => selected.has(parent))));
  });
  if (deadlineExpired()) return result;
  if (stream !== 'restored' && articleOwner) {
    const articleDates = readGamingArticleDates($, input.sourceUrl);
    if (articleDates) {
      result.articleDates = articleDates;
      removeDuplicateArticleDateLabels($, articleOwner.article, articleDates);
    }
    if (articlePreviewNotice) result.articlePreviewNotice = articlePreviewNotice;
    if (originalArticleScope) result.originalArticleScope = originalArticleScope.metadata;
    if (articleScopeAssertions.size || articlePlatforms.size || articleScopeUnverified) result.articleScopeHeading = articleOwner.heading;
    if (articleScopeAssertions.size) result.articleScopeAssertions = [...articleScopeAssertions];
    if (articleScopeUnverified) result.articleScopeUnverified = true;
  }
  result.proseBody = $.html();
  if (!result.units.length) fail('no_supported_structured_records');
  return result;
}
