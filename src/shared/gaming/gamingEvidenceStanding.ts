import { detectGamingRegistryAlias, gamingRegistryLiteralPattern, normalizeGamingRegistryEdition, resolveGamingRegistryGame } from './gamingGameRegistry.js';
import { gamingBlockDependsOn, GAMING_CHANGE_CAUSE, gamingInstructs, gamingSameWord } from './gamingReadingPassages.js';
import { gamingAsksForAmount, gamingReportedChange, gamingStatementsDisagree, gamingStatementUnder, type gamingQuestionSubject, type GamingReadingStatement } from './gamingReadingQuestion.js';
import { gamingLexicalTokens, gamingSourceTopicTerms } from './gamingRetrievalPolicy.js';
import { GAMING_DOCUMENT_WORDS, gamingKindWords, gamingLimitFits, gamingSceneBefore, gamingScopeFit, readGamingLimits, type GamingPlayerCase, type GamingScopeFit } from './gamingStatementScope.js';
import { GAMING_MOMENT, GAMING_MONTH, gamingSameMeasure, gamingStatementTense, readGamingAmounts, type GamingAmount } from './gamingStatedAmounts.js';

/**
 * What accepted statements are worth for a question about how the game is now.
 *
 * A page speaks about the day on which it was written. What it says can have been
 * changed since, and only a page that reports the change shows that. A newer page
 * alone does not. Nothing here knows a game: the rules read amounts, dates, names
 * and headings. Where they cannot tell, two statements stay side by side.
 */

/** A page is called old after the same time everywhere: by discovery, by the reading of dates, and here. */
export const GAMING_STALE_AFTER_MS = 540 * 24 * 60 * 60_000;

/** A sentence of an accepted page with what stands above it. The headings leave out the title. */
export interface GamingPageStatement extends GamingReadingStatement {
  title?: string;
  /** The line that introduces the list, the table or the paragraph. */
  intro?: string;
}

/** What is known about a page apart from its text. */
export interface GamingPageRecord {
  title?: string;
  /** The day on which it was last changed or published. */
  day?: string;
  platforms: readonly string[];
  edition?: string;
  release?: string;
  /** A reviewed page of the publisher about its own game. */
  official: boolean;
  /** An official index showed that the page fits the release that is live. */
  verified: boolean;
}

export function gamingPageRecord({ title, publishedAt, edition, patchVersion, freshnessMetadata = {} }: { title?: string; publishedAt?: string; edition?: string; patchVersion?: string;
  freshnessMetadata?: Record<string, unknown> }): GamingPageRecord {
  const text = (value: unknown) => typeof value === 'string' && value ? value : undefined;
  const dates = (freshnessMetadata.sourceDates ?? {}) as Record<string, unknown>;
  const day = [dates.sourceUpdatedAt, freshnessMetadata.sourceUpdatedAt, dates.publishedAt, freshnessMetadata.publishedAt, publishedAt].map(text).find(value => /^\d{4}-\d{2}-\d{2}/u.test(value ?? ''));
  const platforms = Array.isArray(freshnessMetadata.platforms) ? freshnessMetadata.platforms.filter((value): value is string => typeof value === 'string' && value.toLowerCase() !== 'all') : [];
  const [scope, release] = [text(edition) ?? text(freshnessMetadata.edition), text(freshnessMetadata.patch) ?? text(patchVersion)];
  return { ...(title ? { title } : {}), ...(day ? { day: day.slice(0, 10) } : {}), platforms, ...(scope ? { edition: scope } : {}), ...(release ? { release } : {}),
    official: freshnessMetadata.authority === 'official', verified: Boolean(freshnessMetadata.currentVerification) };
}

interface Span { from: number; to: number; words: string }
const MONTHS = 'jan feb mar apr may jun jul aug sep oct nov dec'.split(' ');
const DATES = new RegExp(String.raw`(?<![\p{L}\p{N}])(?:(?<iso>\d{4}-\d{2}-\d{2})|(?<month>${GAMING_MONTH})\.? (?:(?<date>\d{1,2})(?:st|nd|rd|th)?,? )?(?<year>\d{4})`
  + String.raw`|(?<=\b(?:in|since|until|before|after|as of) |\()(?<alone>(?:19|20)\d{2})(?!\.\d))(?![\p{L}\p{N}%])`, 'giu');
const MOMENTS = new RegExp(GAMING_MOMENT, 'giu');
const DAY_MS = 24 * 60 * 60_000;

/** The days, months and years that a text names. */
function datesIn(text: string): Span[] {
  return [...text.matchAll(DATES)].flatMap(({ 0: words, groups }) => {
    const { iso, date, month, year, alone } = groups!;
    const day = Number(date ?? 0);
    const index = month ? MONTHS.indexOf(month.slice(0, 3).toLowerCase()) : 0;
    const from = iso ? Date.parse(iso) : Date.UTC(Number(year ?? alone), index, day || 1);
    const to = iso || day ? from + DAY_MS : Date.UTC(Number(year ?? alone), month ? index + 1 : 12, 1);
    return Number.isFinite(from) ? [{ from, to: to - 1, words }] : [];
  });
}

// "These tips were written in March 2024", "Last updated: 3 May 2019". A skill that was updated is no page.
const DATES_ITSELF = /^\W*(?:(?:this|these|the|our|my|all) )?(?:\p{L}+ ){0,3}?(?:guide|page|article|post|tips|notes|text|walkthrough|list|table)s?\b[^.!?]{0,40}\b(?:written|published|posted|updated|revised|checked|from|as of)\b|^\W*(?:last |first )?(?:written|published|posted|updated|revised|checked)\b/iu;

/** Cases that a page can tell apart in its own words. Two amounts for two cases do not contradict each other. */
const CASES: ReadonlyArray<readonly [kind: string, pattern: RegExp]> = [
  ['mode', /\b([\p{L}\d]+) (?:mode|difficulty)\b|\b(pvp|pve)\b/giu], ['edition', /\b([\p{L}\d]+) edition\b/giu],
  ['platform', /\b(PC|PS ?[1-5]|PlayStation(?: \d)?|Xbox(?: One| 360| Series [XS])?|Nintendo Switch|[Mm]obile)\b/gu],
  ['level', /\b((?:level|tier|rank|phase|stage|act|chapter):? \d+)\b/giu], ['release', /\b((?:patch|update|version|hotfix|season) \d[\d.]*)\b/giu]];
/** Names in a text, in small letters. The first word of a sentence is only one where another capital follows. A month, a release or a platform names no thing. */
const NAMES = /(?:(?<=[\p{L}\p{N},'’"“] )\p{Lu}[\p{L}\p{N}'’-]+(?: (?:(?:of|the|and|in|to) ){0,2}\p{Lu}[\p{L}\p{N}'’-]+)*|\p{Lu}[\p{L}\p{N}'’-]+(?: (?:(?:of|the|and|in|to) ){0,2}\p{Lu}[\p{L}\p{N}'’-]+)+)/gu;
const NO_THING = new RegExp(String.raw`^(?:${GAMING_MONTH}|pc|ps ?\d|playstation|xbox|nintendo|mobile)\b|\b(?:patch|updates?|hotfix|version|release|season|expansion)\b`, 'u');
const namesIn = (text: string) => (text.match(NAMES) ?? []).map(name => name.toLowerCase().replace(/^(?:(?:since|after|before|until|as|with|in|on|at|for|from|by|if|when|while|the|an?|of|and) )+/u, '').replace(/['’]s$/u, ''))
  .filter(name => name && !NO_THING.test(name));

const PRICE = /\b(?:costs?|prices?|pays?|paid|sells?|sold|worth|fees?)\b/iu;
/** A report that something is more or less than before. A fixed error or a new item says nothing about an amount. */
const ALTERS = /\b(?:chang|lower|rais|reduc|increas|rework|nerf|buff|halv|doubl|cut)\p{L}*\b/iu;
const CAUSE = new RegExp(`^(?:since|${GAMING_CHANGE_CAUSE})$`, 'iu');
const EXISTS = /\bthere (?:is|are)\b|\b(?:has|have|contains?|consists? of|stands?|lies?|hides?)\b/iu;
// "Does the ring heal?", "What does the flask do?" and "whether it kills him" ask how something is. "Where is", "Who" and "How do I" do not.
const ASKS_STATE = /^(?:does|do|is|are|can|will|has|have)\s+(?!(?:i|we|you|one|there)\b)|\b(?:what|how) (?:does|do|will|can) (?!(?:i|we|you|one)\b)|\b(?:whether|if) (?!(?:i|we|you|one|there)\b)|\bwhat happens (?:to|when|if)\b/iu;
const ASKS_PAST = /\b(?:did|was|were|had|used to)\b/iu;
const ASKS_PRESENT = /\b(?:now|today|still|currently|does|do|is|are)\b/iu;

/** Whether a part of a question asks how much something is or what it does, as it is now. Places, persons, stories and ways through the game do not change with a patch in this sense. */
export function gamingAsksForPresentState(part: string): boolean {
  return (gamingAsksForAmount(part) || ASKS_STATE.test(part)) && (!ASKS_PAST.test(part) || ASKS_PRESENT.test(part.replace(ASKS_PAST, ' ')));
}

export interface GamingReplacement<Statement> {
  /** The statement that reports the change. */
  by: Statement;
  /** Whether an accepted page says how it is since then. */
  present: boolean;
  /** That statement, where the report does not give the new amount itself. */
  now?: Statement;
  /** No change was reported, but an official page says it. */
  official?: true;
  /** The report stands below a heading that can limit it, such as "Arena". Whether it changed the statement is not known. */
  unsure?: true;
}

const compareReleases = (left: string, right: string): number => {
  const [one, other] = [left, right].map(value => (value.match(/\d+/gu) ?? []).map(Number));
  return Array.from({ length: Math.max(one.length, other.length) }, (_value, at) => (one[at] ?? 0) - (other[at] ?? 0)).find(difference => difference !== 0) ?? 0;
};

/** What a passage is worth as a reason: as it is, from an old page, disputed by another statement, or replaced since. */
export type GamingPassageStanding = 'usable' | 'dated' | 'contested' | 'superseded';

export interface GamingEvidenceStanding<Statement> {
  /** What replaced a statement, where an accepted page reports the change and nothing speaks against the order of the two. */
  replacement(statement: Statement): GamingReplacement<Statement> | undefined;
  /** Whether two statements about the same thing cannot both hold as they stand, or only give two cases. On one page, a denial in other words `limits` the other statement. Nothing here says which one is right. */
  relation(left: Statement, right: Statement): 'opposite' | 'rules_out' | 'other_case' | 'limits' | undefined;
  /** Whether a statement gives an amount that patches change and only old pages give it. */
  outdated(statement: Statement, part: string): boolean;
  /** Whether the page of a statement is old, whatever it says. */
  aged(statement: Statement): boolean;
  /** Whether a statement of an old page gives an amount that patches change, asked for or not. */
  changeable(statement: Statement): boolean;
  /** Whether a statement gives an amount of the same thing as one of the others. */
  sameAmount(statement: Statement, others: readonly Statement[]): boolean;
  /** Whether the first of two statements comes from an official page that is not older than the other page. */
  outranks(left: Statement, right: Statement): boolean;
  /** The worst that is true of one of the statements of a passage. What stands in the passage itself explains it. */
  passage(own: readonly Statement[]): GamingPassageStanding;
  /** Whether a statement only says when its page was written. */
  datesPage(statement: Statement): boolean;
  /** Whether a statement tells how it was, in the words of its own page. */
  past(statement: Statement): boolean;
  /** What accepted pages say since the change that a statement looks back to. */
  since(statement: Statement): Statement | undefined;
  /** The day on which a statement was written, in the words of its page, and whether only the entry around it has that day. */
  dated(statement: Statement): { day: string; entry: boolean } | undefined;
  /** The day of a page, in its own words or as a date. */
  day(source: number): string | undefined;
}

export function createGamingEvidenceStanding<Statement extends GamingPageStatement>({ statements, records, subject, now, player = { words: [...subject.words], limits: [], denied: [] }, release: askedRelease }: {
  statements: readonly Statement[]; records: readonly GamingPageRecord[]; subject: ReturnType<typeof gamingQuestionSubject>; now?: number;
  /** What the player says about the own case, such as a mode or a class. */
  player?: GamingPlayerCase;
  /** The release that the question is about. */
  release?: string }): GamingEvidenceStanding<Statement> {
  const remember = <Value>(read: (item: Statement) => Value) => {
    const known = new Map<Statement, Value>();
    return (item: Statement): Value => { if (!known.has(item)) known.set(item, read(item)); return known.get(item)!; };
  };
  const tense = remember(({ text }) => gamingStatementTense(text));
  const read = remember(item => readGamingAmounts(item.text, tense(item)));
  const amounts = (item: Statement) => read(item).amounts;
  const above = remember(item => [item.intro ?? '', ...item.headings]);
  const whole = remember(item => [item.text, ...above(item), item.title ?? ''].join('\n').toLowerCase());

  // The names in the question. Where the player writes none in capitals, the pages do.
  const asked = [...subject.words];
  const names = subject.names.length ? subject.names : [...new Set(statements.flatMap(({ text }) => namesIn(text)))].filter(name => name.includes(' ') && gamingSourceTopicTerms(name).every(word => asked.some(other => gamingSameWord(word, other))));
  const named = (text: string) => names.filter(name => text.toLowerCase().includes(name));
  const about = remember(item => [item.text, item.intro ?? '', ...[...item.headings].reverse(), item.title ?? ''].map(named).find(list => list.length) ?? []);
  const askedWords = remember(item => { const words = gamingSourceTopicTerms(whole(item)); return asked.filter(word => words.some(other => gamingSameWord(word, other))); });
  const ownNames = remember(({ text }) => namesIn(text));
  /** Whether a change is about the thing of another statement. A log names many things, and a cork is not its flask. Where the question names neither, the statement says what it is about. */
  const sameThing = (change: Statement, other: Statement) => {
    const things = about(other).length ? about(other) : ownNames(other);
    if (things.length ? !things.every(name => whole(change).includes(name)) : !askedWords(other).length || !askedWords(other).every(word => askedWords(change).includes(word))) return false;
    return ownNames(change).every(name => named(name).length > 0 || whole(other).includes(name));
  };

  const cases = remember(item => {
    const own = [item.text, ...above(item)].join('\n');
    return new Map(CASES.map(([kind, pattern]) => [kind, new Set([...own.matchAll(pattern)].map(match => (match[1] ?? match[2]).toLowerCase()))]));
  });
  const recorded = (item: Statement, kind: string) => {
    const record = records[item.source - 1];
    return kind === 'platform' ? record?.platforms ?? [] : kind === 'edition' && record?.edition ? [record.edition] : kind === 'release' && record?.release ? [record.release] : [];
  };
  /** Whether the report of a change is about the case of another statement and of the player. "Arena" above it leaves that open, unless other sentences use the word for the thing itself. */
  const kinds = remember(item => gamingKindWords(statements.map(({ text }) => text), about(item).length ? about(item) : ownNames(item)));
  /** The statements that stand under the same headings before and after another one. */
  const beside = remember(item => { const at = statements.indexOf(item); const own = (other?: Statement) => other?.source === item.source && other.headings.join('\n') === item.headings.join('\n');
    return { before: statements.slice(Math.max(0, at - 3), at).filter(own).map(({ text }) => text), next: own(statements[at + 1]) && gamingBlockDependsOn(item.text, statements[at + 1].text) ? statements[at + 1].text : '' }; });
  const wholePage = (source: number) => statements.filter(item => item.source === source).map(({ text }) => text).join('\n');
  const caseOf = (change: Statement, other: Statement): GamingScopeFit => {
    const names = [...new Set([...about(change), ...about(other), ...ownNames(change)])];
    const fit = gamingScopeFit({ text: change.text + ' ' + beside(change).next, above: [...above(change), gamingSceneBefore(beside(change).before, change.text) ?? ''].filter(Boolean), titles: change.title ? [change.title] : [], names, page: wholePage(change.source) }, player, [...gamingSourceTopicTerms(whole(other)), ...kinds(other)]);
    // "Since the June update it costs 60" says nothing about "In the Arena it costs 100".
    return fit === 'same' && readGamingLimits(other.text, names.flatMap(gamingLexicalTokens)).some(limit => !gamingLimitFits(limit, [...player.words, ...gamingSourceTopicTerms(whole(change))])) ? 'unknown' : fit;
  };
  const words = (heading: string) => gamingLexicalTokens(heading).filter(word => word.length > 1 || /\d/u.test(word));
  const differentCase = (left: Statement, right: Statement, kinds = CASES.map(([kind]) => kind)) => kinds.some(kind => {
    const [one, other] = [left, right].map(item => { const own = cases(item).get(kind)!; return own.size ? own : new Set(recorded(item, kind).map(value => value.toLowerCase())); });
    if (one.size && other.size) return ![...one].some(value => [...other].some(known => known.includes(value) || value.includes(known)));
    // A page that does not name its release can still speak about the same one.
    return kind !== 'release' && [left, right].some(item => cases(item).get(kind)!.size > 0) && one.size + other.size > 0;
  }) || (() => {
    // "Harbor shop" and "Isle shop" are two cases. The days or releases of a log are none.
    const [one, other] = [left, right].map(item => words((item.headings.at(-1) ?? '').replace(MOMENTS, ' ')).filter(word => !asked.some(known => gamingSameWord(word, known))));
    return one.some(word => other.includes(word)) && one.some(word => !other.includes(word)) && other.some(word => !one.includes(word));
  })();

  // The day of each page: its own words count more than its metadata, and a page is not older than the last change that it reports.
  const pages = new Map<number, Span>();
  records.forEach(({ day }, index) => { if (day) pages.set(index + 1, { from: Date.parse(day), to: Date.parse(day) + DAY_MS - 1, words: day }); });
  const reported = new Map<number, Span>();
  const written = new Map<number, Span>();
  for (const item of statements) {
    const dates = DATES_ITSELF.test(item.text) ? datesIn(item.text) : [];
    if (dates.length) written.set(item.source, dates.at(-1)!);
    if (tense(item) !== 'since') continue;
    for (const date of datesIn([item.text, ...above(item)].join('\n'))) if (date.to > (reported.get(item.source)?.to ?? 0)) reported.set(item.source, date);
  }
  for (const [source, date] of written) { const known = pages.get(source); if (!known || known.from < date.from || known.to > date.to) pages.set(source, date); }
  for (const [source, date] of reported) { const known = pages.get(source); if (known && !written.has(source) && known.to < date.from) pages.set(source, date); }
  const datesPage = ({ text }: Statement) => DATES_ITSELF.test(text) && datesIn(text).length > 0;
  /** The day that a statement itself names, or the entry of a change log that it stands in. */
  const ownDate = remember(item => datesPage(item) ? undefined : datesIn(item.text)[0] ?? above(item).flatMap(datesIn).at(-1));
  const timeOf = (item: Statement) => ownDate(item) ?? pages.get(item.source);
  const isAfter = (left: Span | undefined, right: Span | undefined) => Boolean(left && right && left.from > right.to);

  const reports = statements.filter(item => tense(item));
  const reportsNaming = new Map<string, Statement[]>();
  /** The reports of a change that can be about a statement. A log of patches holds hundreds. */
  const changesOf = (item: Statement): readonly Statement[] => {
    const [name] = about(item).length ? about(item) : ownNames(item);
    if (!name) return reports;
    if (!reportsNaming.has(name)) reportsNaming.set(name, reports.filter(change => whole(change).includes(name)));
    return reportsNaming.get(name)!;
  };
  const same = (left: GamingAmount, right: GamingAmount) => left.value === right.value && gamingSameMeasure(left, right) !== false;
  const statesPresent = (change: Statement, other: Statement) => tense(change) !== 'before' && (!amounts(other).length
    || amounts(change).some(amount => amount.role === 'is' && amounts(other).some(said => gamingSameMeasure(amount, said) !== false)));
  const nameWords = new Set(names.flatMap(gamingLexicalTokens));
  /** What a statement measures: its words without names, numbers and the change itself. */
  const measures = remember(({ text }) => gamingSourceTopicTerms(text.replace(MOMENTS, ' ')).filter(word => !/\d/u.test(word) && !nameWords.has(word) && !ALTERS.test(word) && !CAUSE.test(word)));
  /** Whether a report of a change is about the amount of another page and does not say how much it is now. */
  const altersAmount = (change: Statement, other: Statement) => tense(change) === 'since' && change.source !== other.source && ALTERS.test(change.text) && !amounts(change).some(({ role }) => role === 'is')
    && amounts(other).some(({ role }) => role !== 'was') && (PRICE.test(change.text) && PRICE.test(other.text) || measures(change).some(word => !PRICE.test(word) && measures(other).some(known => gamingSameWord(word, known))));
  /** Whether a report comes from a later update than another one and gives another amount since. */
  const isLaterReport = (change: Statement, other: Statement) => tense(change) === 'since' && tense(other) === 'since' && isAfter(ownDate(change), ownDate(other));
  const differs = (change: Statement, other: Statement) => amounts(change).some(amount => amount.role === 'is' && amounts(other).some(said => said.role === 'is' && amount.value !== said.value && gamingSameMeasure(amount, said) !== false))
    && measures(change).some(word => measures(other).some(known => gamingSameWord(word, known)));
  /** A change of a later release says nothing about the one that the question names. */
  const isAfterAsked = (change: Statement) => { const [own] = [...cases(change).get('release')!].flatMap(value => /\d[\d.]*/u.exec(value) ?? []); return askedRelease !== undefined && own !== undefined && compareReleases(own, askedRelease) > 0; };
  const replacement = remember((other): GamingReplacement<Statement> | undefined => {
    if (tense(other) === 'before') return;
    const changes = changesOf(other);
    const reported = changes.filter(change => {
      if (change === other || !sameThing(change, other)) return false;
      const how = gamingReportedChange(change, other, names) ?? (altersAmount(change, other) || isLaterReport(change, other) && differs(change, other) ? 'covered' as const : undefined);
      // A change holds since its release, not only in it.
      if (!how || differentCase(change, other, ['mode', 'edition', 'platform', 'level']) || caseOf(change, other) === 'other' || isAfterAsked(change)) return false;
      // "The gate no longer opens" can also be a part of the story.
      if (tense(change) === 'now' && how === 'covered' && !amounts(change).some(amount => amount.role === 'is')) return false;
      const [then, since] = [timeOf(other), ownDate(change)];
      if (change.source === other.source) return !tense(other) || isAfter(since, ownDate(other));
      if (isAfter(then, since ?? pages.get(change.source))) return false;
      return how === 'named' || isAfter(since ?? pages.get(change.source), then);
    }).sort((left, right) => (ownDate(right)?.to ?? 0) - (ownDate(left)?.to ?? 0));
    const sure = reported.filter(change => caseOf(change, other) === 'same');
    const found = sure.length ? sure : reported;
    // A later change can have brought the old amount back.
    if (!found.length || changes.some(change => isAfter(ownDate(change), ownDate(found[0])) && sameThing(change, other)
      && amounts(change).some(amount => amount.role === 'is' && amounts(other).some(said => same(amount, said))))) return;
    const present = found.find(change => statesPresent(change, other))
      ?? changes.find(change => change !== other && found.some(({ source }) => source === change.source) && statesPresent(change, other) && amounts(change).some(({ role }) => role === 'is') && sameThing(change, other));
    const unsure = sure.length ? {} : { unsure: true as const };
    if (present) return { by: present, present: true, ...unsure };
    const since = timeOf(found[0]);
    const [stated] = statements.filter(item => item !== other && tense(item) !== 'before' && isAfter(timeOf(item), since)
      && amounts(item).some(amount => amounts(other).some(said => gamingSameMeasure(amount, said) && amount.value !== said.value)) && sameThing(item, other) && !differentCase(item, other))
      .sort((left, right) => timeOf(right)!.to - timeOf(left)!.to);
    return { by: found[0], present: stated !== undefined, ...(stated ? { now: stated } : {}), ...unsure };
  });
  /** What a page itself puts into the past: the state before a change, or an entry of its log that a later one replaced. */
  const history = (item: Statement) => { const change = tense(item) !== undefined && tense(item) !== 'before' ? replacement(item) : undefined; return tense(item) === 'before' || change !== undefined && !change.unsure && change.by.source === item.source; };
  const since = (item: Statement) => (amounts(item).length ? statements : changesOf(item)).filter(other => !history(other) && sameThing(other, item) && !differentCase(other, item) && (!amounts(item).length
    || amounts(other).some(amount => amounts(item).some(said => gamingSameMeasure(amount, said) && amount.value !== said.value)))).sort((left, right) => (timeOf(right)?.to ?? 0) - (timeOf(left)?.to ?? 0))[0];

  // "Has five stages" and "spans seven stages", "costs 40" and "the price is 25" say the same with two amounts.
  const wording = remember(item => gamingLexicalTokens(read(item).rest).filter(word => !/^(?:an?|the|is|are|it|its|of|has|have|for|contains?|spans?|consists?)$/u.test(word))
    .map(word => /^(?:costs?|priced?|prices)$/u.test(word) ? 'cost' : word).sort().join(' '));
  const neutral = (heading: string) => words(heading).every(word => GAMING_DOCUMENT_WORDS.has(word) || asked.some(known => gamingSameWord(word, known)));
  /** Two amounts for one thing on one page. Only equal wording under headings that name no case shows that, or a field whose text the question repeats. */
  const twoAmountsOnPage = (left: Statement, right: Statement): 'opposite' | 'rules_out' | undefined => {
    const [one, other] = [amounts(left), amounts(right)];
    if (!one.length || !other.length) return;
    const special = [[left, right], [right, left]].filter(([item, beside]) => above(item).some(heading => !above(beside).includes(heading) && !neutral(heading))).length;
    const alike = wording(left) !== '' && wording(left) === wording(right);
    if (special > 1 || special && (!alike || differentCase(left, right))) return;
    if (names.length ? !about(left).length || about(left).join() !== about(right).join() : askedWords(left).length < (alike ? 1 : 2)) return;
    // Under one heading that says nothing known, the second amount can be another case.
    if (alike && one.length === other.length && one.every((amount, at) => gamingSameMeasure(amount, other[at]) !== false))
      return one.filter((amount, at) => amount.value !== other[at].value).length !== 1 ? undefined : special ? 'rules_out' : 'opposite';
    const [row, prose] = one.some(({ field }) => field) ? [left, right] : [right, left];
    const field = amounts(row).filter(amount => amount.field && amounts(prose).length === 1 && gamingSameMeasure(amount, amounts(prose)[0]) === true);
    const known = [...asked, ...gamingLexicalTokens(row.text)];
    return field.length === 1 && !special && amounts(prose).every(amount => !amount.field && amount.value !== field[0].value)
      && wording(prose).split(' ').every(word => known.some(other => gamingSameWord(word, other)))
      && row.text.split(/[;|]/u).every(cell => /\d/u.test(cell) || !/:/u.test(cell) || named(cell).length > 0) ? 'opposite' : undefined;
  };
  const titled = remember(item => gamingStatementUnder(item, item.title ?? ''));
  const recordedTitle = remember(item => { const title = records[item.source - 1]?.title ?? ''; return title === (item.title ?? '') ? titled(item) : gamingStatementUnder(item, title); });
  const relation = (left: Statement, right: Statement) => {
    if (history(left) || history(right)) return;
    if (left.source === right.source) {
      const found = gamingStatementsDisagree(titled(left), titled(right), subject);
      return twoAmountsOnPage(left, right) ?? (found === 'rules_out' || found && !amounts(left).length && !amounts(right).length ? 'limits' as const : undefined);
    }
    const overridden = [[left, right], [right, left]].some(([change, other]) => tense(change) && gamingReportedChange(change, other, names) && sameThing(change, other));
    // The first heading of a page tells what "it" is where the wording is the same. A denial in other words needs more than that.
    const found = overridden || gamingStatementsDisagree(titled(left), titled(right), subject) === 'opposite' ? 'opposite' as const
      : gamingStatementsDisagree(recordedTitle(left), recordedTitle(right), subject) ? 'rules_out' as const : undefined;
    return found && (differentCase(left, right) || overridden && [[left, right], [right, left]].some(([change, other]) => tense(change) && caseOf(change, other) === 'other')) ? 'other_case' as const : found;
  };

  const isOld = (span: Span | undefined) => now !== undefined && span !== undefined && now - span.to > GAMING_STALE_AFTER_MS;
  /** An entry can have a day of its own. A reported change is not older than the page that still reports it. */
  const writtenAt = (item: Statement) => tense(item) === 'since' ? pages.get(item.source) ?? reported.get(item.source) : timeOf(item);
  const aged = (item: Statement) => !records[item.source - 1]?.verified && isOld(writtenAt(item));
  /** An amount that sets how strong, how long, how likely or how expensive something is. Levers, chapters and the steps of a riddle are no such amounts. */
  const tuned = (item: Statement, part: string) => amounts(item).filter(amount => amount.role !== 'was' && !amount.whole && (amount.kind === 'percent' || amount.kind === 'sum'
    || (amount.field ? true : PRICE.test(item.text) || amount.kind !== 'count' || gamingAsksForAmount(part) && !EXISTS.test(item.text)) && !gamingInstructs(item.text)));
  const outdated = (item: Statement, part: string) => gamingAsksForPresentState(part) && aged(item) && tuned(item, part).some(amount =>
    // Any page that is not old and gives the same amount shows that it still applies.
    !statements.some(other => other !== item && !aged(other) && !history(other) && amounts(other).some(said => said.role !== 'was' && same(said, amount)) && sameThing(other, item)));

  const sameAmount = (item: Statement, others: readonly Statement[]) => others.some(other => sameThing(item, other) && amounts(item).some(amount => amounts(other).some(said => gamingSameMeasure(amount, said))));

  const changeable = (item: Statement) => aged(item) && tuned(item, '').length > 0;
  const passage = (own: readonly Statement[]): GamingPassageStanding => own.some(item => { const change = replacement(item); return change && !change.unsure && !own.includes(change.by); }) ? 'superseded'
    : own.some(item => statements.some(other => !own.includes(other) && !replacement(other) && relation(item, other) === 'opposite')) ? 'contested' : own.some(changeable) ? 'dated' : 'usable';

  const dated = (item: Statement) => { const at = writtenAt(item); return at && { day: at.words, entry: at !== pages.get(item.source) }; };
  return { replacement, relation, outdated, aged, sameAmount, changeable, passage, datesPage, past: history, since, dated, day: source => pages.get(source)?.words,
    outranks: (left, right) => records[left.source - 1]?.official === true && !records[right.source - 1]?.official && timeOf(left) !== undefined && timeOf(right) !== undefined && !isAfter(timeOf(right), timeOf(left)) };
}

/** Where a name says what the whole sentence is about: "In X, the flask ...", "X's flask ...", "X: ...", "The flask of X ...", "... in X.", "... (X)." */
const OWNS_SENTENCE: ReadonlyArray<readonly [before: RegExp, after: RegExp]> = [
  [/^\W*(?:(?:but|and|while|whereas|meanwhile|only),? )?(?:in|on|for|with) (?:the (?:game )?)?$/iu, /^/u], [/^\W*$/u, /^(?:['’]s\b|:)/u],
  [/^\W*(?:the|an?|every|each) (?:[\p{L}'’-]+ ){1,3}of (?:the )?$/iu, /^/u], [/ (?:in|on) (?:the (?:game )?)?$/iu, /^(?: only)?\W*$/iu], [/\($/u, /^(?: only)?\)\W*$/iu]];

/**
 * Whether a sentence is about another registered game than the asked one, or
 * about another edition than the requested one. "Unlike in X" says something
 * about the asked game, and a sentence that names both is left as it is. A name
 * of one word can also be a place or a thing of the asked game.
 */
export function gamingIsAboutOtherGame(text: string, game = '', edition?: string): boolean {
  const own = resolveGamingRegistryGame(game);
  const place = (names: readonly string[], within: string) => [...names].sort((left, right) => right.length - left.length)
    .map(name => new RegExp(`(?<![\\p{L}\\p{N}])${gamingRegistryLiteralPattern(name)}(?![\\p{L}\\p{N}])`, 'iu').exec(within)).find(Boolean) ?? undefined;
  const owned = (names: readonly string[], ours: readonly string[]) => {
    const found = place(names.filter(name => /\s/u.test(name)), text);
    return found !== undefined && !place(ours, text.replace(found[0], ' ')) && !/\b(?:here|this game)\b/iu.test(text)
      // The name of a first part can be short for the second one.
      && !ours.some(name => name.toLowerCase().includes(found[0].toLowerCase()))
      && OWNS_SENTENCE.some(([before, after]) => before.test(text.slice(0, found.index)) && after.test(text.slice(found.index + found[0].length)));
  };
  const other = detectGamingRegistryAlias(text);
  if (other && other !== own && owned([other.name, ...other.aliases], [game, ...(own ? [own.name, ...own.aliases] : [])].filter(Boolean))) return true;
  const requested = normalizeGamingRegistryEdition(game, edition);
  const names = (matches: boolean) => own!.editions.filter(item => item.kind === 'edition' && (item.name === requested) === matches).flatMap(item => [item.name, ...item.aliases]);
  return requested !== undefined && owned(names(false), names(true));
}

const FOLLOWS = /^(?:and )?(?:so|thus|therefore|as a result|(?:this|that) (?:means|is why|makes|forces|leaves))\b/iu;
const TELLS_PLAYER = /\b(?:you|players?)\b[^.!?]{0,20}\b(?:have to|must|needs?|should|will have to)\b|^(?:always|never|make sure|be sure|be careful|do not|don['’]t)\b/iu;
/** "Bring a second hound" makes up for a loss. "Hold the button" is how something is used, whatever its amount is. */
const MAKES_UP = /\b(?:another|second|new|more|extra|spare|several|enough|two|three|four|five|\d+)\b/iu;

/**
 * Whether a sentence only tells what to do or what follows because of the one
 * before it. "So bring a second one" does not hold without the old amount.
 */
export function gamingFollowsFrom(previous: string, text: string): boolean {
  const topics = gamingSourceTopicTerms(previous);
  const related = gamingSourceTopicTerms(text).some(word => topics.some(other => gamingSameWord(word, other)));
  return FOLLOWS.test(text) || TELLS_PLAYER.test(text) && (related || /\b(?:it|this|that|them|these|those)\b/iu.test(text))
    || related && gamingInstructs(text) && MAKES_UP.test(text);
}
