import { gamingBeginsWithName, gamingHoldsQuotation } from './gamingAnswerFit.js';
import { gamingBlockDependsOn, gamingReadingSentences, gamingReportsChange, gamingSameWord } from './gamingReadingPassages.js';
import { gamingFunctionWord, gamingStatementsEqual } from './gamingReadingQuestion.js';
import { gamingLexicalTokens, gamingSourceTopicTerms } from './gamingRetrievalPolicy.js';
import { gamingSameMeasure, gamingStatedSince, readGamingAmounts, type GamingAmount } from './gamingStatedAmounts.js';
import { gamingLimitFits, gamingSceneBefore, gamingScopeFit, readGamingLimits, type GamingPlayerCase, type GamingScopeFit } from './gamingStatementScope.js';

/**
 * What a sentence of a page is about, and whether it says the same as a statement.
 *
 * A model never proves anything here. It names a sentence, and the server prints the
 * sentence as the page has it. The rules below decide whose the sentence is, and call a
 * statement right or wrong only where both say the same apart from one number or a denial.
 */
export interface GamingPageText {
  /** The sentences of a passage in page order. */
  sentences: readonly string[];
  /** Which of them are items of a list. The lead before them speaks only for these. */
  items?: readonly boolean[];
  /** The headings above it, innermost first. */
  above: readonly string[];
  /** The titles of its page, without the name of the game. */
  titles?: readonly string[];
  /** Sentences in which the page limits all that it says: "The numbers below hold without upgrades." */
  limits?: readonly string[];
  /** All of its text. */
  whole?: string;
}

// ---------------------------------------------------------------- names

const nameTokens = (text: string): string[] => text.normalize('NFKC').toLowerCase().replace(/[’‘]/gu, "'").replace(/'s\b|(?<=s)'(?![\p{L}])/gu, '').match(/[\p{L}\p{N}]+|[,&/]/gu) ?? [];
const sameForm = (left: string, right: string) => gamingSameWord(left, right) || left + 's' === right || right + 's' === left;
// "Gate Shield II" is another shield.
const VARIANT = /^(?:i{2,3}|iv|vi{1,3}|ix)$/u;
const JOINS_NAMES = /^(?:,|&|\/|and|or|vs|versus)$/u;

/** Where a text holds a name as it is written, in any form of its words. */
function placeOf(tokens: readonly string[], name: string): { at: number; end: number } | undefined {
  const words = nameTokens(name).filter((word, at) => at > 0 || !/^(?:an?|the)$/u.test(word));
  const at = words.length ? tokens.findIndex((_token, from) => words.every((word, index) => sameForm(word, tokens[from + index] ?? '')) && !VARIANT.test(tokens[from + words.length] ?? '')) : -1;
  return at < 0 ? undefined : { at, end: at + words.length };
}
/** "The ward of the tower" does not name the "Tower Ward". */
export const gamingNamesThing = (text: string, name: string): boolean => placeOf(nameTokens(text), name) !== undefined;

const NAME = /\p{Lu}[\p{L}\p{N}'’-]+(?: (?:(?:of|the|in|to) ){0,2}\p{Lu}[\p{L}\p{N}'’-]+)*/gu;
/** The things that a text names. The first word of a sentence is capitalised whatever it is: "For the Tower Ward" names the ward. */
export function gamingNamesIn(text: string): string[] {
  return [...new Set([...text.matchAll(NAME)].flatMap(({ 0: name, index }) => {
    if (!/(?:^|[.!?:]\s*|\n(?:- )?)$/u.test(text.slice(0, index))) return [name];
    const [first] = name.split(' ');
    if (first === name) return [];
    return gamingFunctionWord(first.toLowerCase()) ? [name.slice(first.length + 1).replace(/^(?:(?:of|the|in|to) )+/u, '')] : [name];
  }))];
}

const isSame = (left: string, right: string) => gamingNamesThing(left, right) && gamingNamesThing(right, left);
/** The names of a text that hold a thing, each as long as it goes: "Greater Tower Ward", "Tower Ward Mk2" and "Tower Ward of Kings" are other things. */
const namesWith = (text: string, thing: string) => gamingNamesIn(text).flatMap(name => name.split(/ (?:in|to|the)(?: the)? /u)).filter(name => gamingNamesThing(name, thing));
/** Whether a sentence names a thing itself. "Take Tower Ward" does, because the first word of a sentence is capitalised whatever it is. */
function namesItself(text: string, thing: string): boolean {
  const names = namesWith(text, thing);
  return gamingNamesThing(text, thing) && (!names.length || names.some(name => isSame(name, thing) || text.startsWith(name) && isSame(name.slice(name.indexOf(' ') + 1), thing)));
}

/** Of "Shoulder" and "EX Shoulder" a sentence about the longer one names the shorter one only if it stands there by itself too. */
function namedThings(text: string, things: readonly string[]): string[] {
  return things.filter(thing => namesItself(text, thing)).filter((thing, _at, own) => own.filter(other => other !== thing && gamingNamesThing(other, thing)).every(longer => {
    let rest = nameTokens(text);
    for (let place = placeOf(rest, longer); place; place = placeOf(rest, longer)) rest = [...rest.slice(0, place.at), ',', ...rest.slice(place.end)];
    return placeOf(rest, thing) !== undefined;
  }));
}

// ---------------------------------------------------------------- whose a sentence is

const isRow = (text: string) => /^[^:;]+: [^;]+;/u.test(text);
/** "It recharges" and "cannot be summoned from inside it" speak of the thing before them. */
const PRONOUN = /^(?:it|its|this|that|these|those|they|their|he|she|his|her|both|such)\b|\b(?:of|in|inside|on|with|from|for|to|by|into|through|during|after|before|under|against|without) (?:it|them|this|that)\b/iu;
/** "The dash covers 8 metres" can do so too. */
const refersBack = (text: string) => /^the\b/iu.test(text) || PRONOUN.test(text);

/** The lead of the list in which a sentence stands. */
function leadOf({ sentences, items }: GamingPageText, at: number): number | undefined {
  for (let from = at - 1; from >= 0 && (items?.[from + 1] ?? true); from--) if (/[:：]$/u.test(sentences[from])) return from;
  return undefined;
}

/**
 * Which of some things one sentence is about: those that it names, else the one that a
 * sentence before it names where it refers back, else the one in the headings. `from` is
 * the sentence with which the page begins to speak of it, and `under` the heading that
 * names it. Where another thing stands in between, it is about none of them.
 */
function subjectOf(page: GamingPageText, at: number, things: readonly string[]): { things: readonly string[]; from: number; under?: string } {
  const { sentences, above, titles = [] } = page;
  const named = (text: string) => namedThings(text, things);
  const none = { things: [], from: at };
  const own = named(sentences[at]);
  if (own.length) return { things: own, from: at };
  if (gamingBeginsWithName(sentences[at]) || things.some(thing => gamingNamesThing(sentences[at], thing))) return none;
  const refers = !isRow(sentences[at]) && refersBack(sentences[at]);
  const lead = leadOf(page, at);
  for (let from = at - 1; from >= 0; from--) {
    if (from !== lead && (!refers || isRow(sentences[from]))) continue;
    const found = named(sentences[from]);
    if (found.length) return found.length === 1 ? { things: found, from } : none;
    if (gamingBeginsWithName(sentences[from])) return none;
  }
  for (const [index, under] of [...above, ...titles].entries()) {
    const tokens = nameTokens(under);
    const [found, other] = things.flatMap(thing => { const place = placeOf(tokens, thing); return place ? [{ thing, ...place }] : []; });
    // "Heron, Kestrel and Petrel" is a heading for all of them, and "Greater Tower Ward" for another thing. The title of a whole page counts for a section only where the page is about the thing alone.
    if (found) return other || JOINS_NAMES.test(tokens[found.at - 1] ?? '') || JOINS_NAMES.test(tokens[found.end] ?? '') || index > 0 && tokens.slice(0, found.at).some(word => word !== 'the')
      || namesWith(under, found.thing).some(name => placeOf(nameTokens(name), found.thing)!.at > 0) ? none : { things: [found.thing], from: at, under };
    if (gamingBeginsWithName(under)) return none;
  }
  return none;
}

/** A piece of a page: whole sentences in their order, and the things that they are about. */
export interface GamingQuotedText { from: number; to: number; text: string; under?: string; about: readonly string[] }

/** The whole sentences from one place to another, beginning with the one that names their subject. */
export function readGamingSentences(page: GamingPageText, from: number, to: number, things: readonly string[]): GamingQuotedText {
  const read = page.sentences.slice(from, to + 1).map((_sentence, index) => subjectOf(page, from + index, things));
  const first = Math.min(...read.map(item => item.from));
  const under = read.find(item => item.under)?.under;
  return { from: first, to, ...(under ? { under } : {}), about: [...new Set(read.flatMap(item => item.things))],
    text: page.sentences.slice(first, to + 1).map((sentence, index, all) => index < all.length - 1 && !/[.!?:…]["”’)]*$/u.test(sentence) ? sentence + ';' : sentence).join(' ') };
}

const NEGATION = /\b(?:not|never|no|none|neither|nor|without|cannot)\b|n['’]t\b/giu;
const denials = (text: string) => (text.match(NEGATION) ?? []).length;
/** "These beliefs are wrong:" above a list. */
const DOUBTED = /\b(?:wrong|false|myths?|mistakes?|rumou?rs?|untrue|incorrect|misconceptions?|outdated|no longer|former|removed)\b/iu;
const MAX_QUOTED_SENTENCES = 3;
/** The whole sentences that a quotation touches, or nothing where the passage does not hold its words. */
export function findGamingQuotation(page: GamingPageText, quotation: string, things: readonly string[]): GamingQuotedText | undefined {
  // The same words stand first. A copy can also lose a mark or a small word, but no "not".
  const places = gamingReadingSentences(quotation).map(piece => {
    const equal = page.sentences.findIndex(text => gamingStatementsEqual(text, piece));
    return equal < 0 ? page.sentences.findIndex(text => gamingHoldsQuotation({ text, heading: '', title: '', page: '' }, piece) && denials(text) === denials(piece)) : equal;
  });
  const [from, to] = [Math.min(...places), Math.max(...places)];
  // "People say that it reloads faster. That is a myth."
  const next = page.sentences[to + 1];
  const isTakenBack = next !== undefined && DOUBTED.test(next) && gamingBlockDependsOn(page.sentences[to] ?? '', next);
  return places.length && from >= 0 && to - from < MAX_QUOTED_SENTENCES && !isTakenBack ? readGamingSentences(page, from, to, things) : undefined;
}

// ---------------------------------------------------------------- the same statement

/** With one of these on one side only, two statements can mean two cases. */
const CASE = /\b(?:if|when|whenever|while|unless|until|till|once|only|except|during|after|before|against|always|sometimes|usually|can|may|might|first|then|last)\b/giu;
/** "The numbers below hold without upgrades." and "All values on this page are for ranked matches." */
export const gamingLimitsPage = (text: string): boolean => /\b(?:numbers|values|stats|figures|everything)\b.{0,30}\b(?:hold|apply|count|are (?:for|from|taken)|were (?:taken|tested)|assume)\b|\b(?:below|on this page|in this guide)\b.{0,40}\b(?:only|without|unless|assum\p{L}*)\b/iu.test(text);
const PERSON = /^(?:i|me|my|mine|we|us|our|you|your|yours|player|players|it|its|they|them|their|he|him|his|she|her)$/u;
const CLAUSE_END = /[,;:()]\s*|\s+(?=(?:and|but|because|so|while|whereas|which|then)\b)/u;

interface Clause { text: string; words: string[]; denied: boolean; amounts: readonly GamingAmount[]; names: string[] }
/** The clauses of a sentence, each with what it says apart from names, numbers and small words. */
const clausesOf = (text: string): Clause[] => text.replace(/[.!]+$/u, '').split(CLAUSE_END).filter(clause => /[\p{L}\p{N}]/u.test(clause)).map(clause => {
  const { amounts, rest } = readGamingAmounts(clause);
  const names = gamingNamesIn(clause);
  const known = names.flatMap(gamingLexicalTokens);
  return { text: clause, names, amounts, denied: denials(clause) % 2 === 1,
    words: gamingLexicalTokens(rest).filter(word => !gamingFunctionWord(word) && !PERSON.test(word) && !known.some(name => sameForm(name, word))) };
});
const sameAmounts = ({ amounts: left }: Clause, { amounts: right }: Clause) => left.length === right.length && left.every((amount, at) => amount.value === right[at].value && gamingSameMeasure(amount, right[at]) !== false);
/** A page says 248, and a player remembers 250. */
const isRounded = (left: number, right: number) => Math.abs(left - right) <= 0.05 * Math.max(left, right);

/** The things of a statement that a sentence is about under exactly their names. */
function sharedThings(statement: string, page: GamingPageText, at: number): readonly string[] {
  const { things, from, under } = subjectOf(page, at, gamingNamesIn(statement));
  const names = gamingNamesIn(under ?? page.sentences[from]);
  return things.filter(thing => names.some(name => isSame(name, thing)));
}
/** Whether a sentence is about a thing of a statement and shares more with it than the unit. "I have 40 gold for the ward" states no price. */
export function gamingSpeaksOfStatement(statement: string, page: GamingPageText, at: number): boolean {
  const { amounts, rest } = readGamingAmounts(statement);
  const known = [...gamingNamesIn(statement).flatMap(gamingLexicalTokens), ...amounts.flatMap(({ of }) => of ?? [])];
  const own = gamingSourceTopicTerms(rest).filter(word => !known.some(name => sameForm(name, word)));
  return sharedThings(statement, page, at).length > 0 && gamingSourceTopicTerms(page.sentences[at]).some(word => own.some(other => sameForm(other, word)));
}
/** "However, plate armor stops it." and "Except at night." take a sentence back. "It burns no fuel" does not. */
const TAKES_BACK = /\b(?:only|unless|except|however|but|though|although|instead|otherwise|not always)\b/iu;
/** "Unless you upgrade it." */
const OPENS_EXCEPTION = /^\W*(?:unless|except|however|but|though|although|only (?:if|when|while|with|without|after|for|in|on|at))\b/iu;
/** "Cannot" and "doesn't" in full. */
const inFull = (text: string) => text.replace(/\b(?:cannot|can['’]t)\b/giu, 'can not').replace(/n['’]t\b/giu, ' not');
/** Whether a clause holds all words of a statement of one clause, in whatever case, and says the same of them or the contrary. Another number is the contrary too. */
export function gamingTakesSide(statement: string, sentence: string): 'same' | 'other' | undefined {
  const [said, more] = clausesOf(inFull(statement));
  if (!said || more) return;
  const all = ({ words, names }: Clause) => [...words, ...names.flatMap(gamingLexicalTokens)];
  const like = [...clausesOf(inFull(sentence)), ...clausesOf(inFull(sentence).replace(/[,;:()]/gu, ' '))].find(clause => all(said).length > 1 && all(said).every(word => all(clause).some(other => sameForm(word, other))));
  if (!like) return;
  if (said.amounts.length !== 1) return said.amounts.length || like.denied === said.denied ? 'same' : 'other';
  const alike = like.amounts.filter(amount => amount.role !== 'was' && gamingSameMeasure(said.amounts[0], amount) !== false);
  return !alike.length ? undefined : alike.some(({ value }) => value === said.amounts[0].value) ? 'same' : 'other';
}

/** "This only holds against other players." limits the sentence before it. "Only one is left of them in duels" tells of another case. */
const LIMITS_LAST = /^\W*(?:this|that|these|those|both|it|they|the (?:same|numbers?|values?|effect|bonus))\b[^.!?]{0,30}\b(?:holds?|appl(?:y|ies)|counts?|works?|true|valid|only)\b/iu;

/**
 * Whether a sentence of a page holds in the case that a statement and its player speak of. `more` holds further words that both share.
 * A limit that only the statement has leaves it unknown, because the page can speak of all cases or of another one.
 */
export function gamingStatementFit(statement: string, page: GamingPageText, at: number, player: GamingPlayerCase, more: readonly string[] = []): GamingScopeFit {
  const names = gamingNamesIn(statement);
  const [{ from }, lead, next] = [subjectOf(page, at, names), leadOf(page, at), page.sentences[at + 1]];
  // "In the Arena, it behaves differently. It deals 60 damage." and "It deals 60 damage. That holds in the Arena only."
  const text = [...page.sentences.slice(from, at + 1), ...(next !== undefined && LIMITS_LAST.test(next) ? [next] : []), ...page.limits ?? []].join(' ');
  const above = [...page.above, ...(lead === undefined ? [] : [page.sentences[lead]]), gamingSceneBefore(page.sentences.slice(0, from), page.sentences[from]) ?? []].flat();
  const fit = gamingScopeFit({ text, above, titles: page.titles, names, page: page.whole }, player, [...gamingSourceTopicTerms(statement), ...more]);
  const there = gamingSourceTopicTerms([text, ...above, ...page.titles ?? []].join(' '));
  return fit === 'same' && (page.limits?.some(limit => !readGamingLimits(limit).length) || readGamingLimits(statement, names.flatMap(gamingLexicalTokens)).some(limit => !gamingLimitFits(limit, there))) ? 'unknown' : fit;
}

/**
 * What a sentence says about a statement: the same, or the same apart from one number or a
 * denial. An estimate, another name or a word more on either side can mean another case, and
 * any other wording can mean anything. Both stay open, and so does what the page asks, calls
 * wrong or limits in the next sentence. Whether both speak of one case is another question.
 */
export function compareGamingStatement(plan: string, page: GamingPageText, at: number): 'same' | 'opposite' | undefined {
  const [statement, sentence] = [plan, page.sentences[at]].map(inFull);
  const next = page.sentences[at + 1];
  const lead = leadOf(page, at);
  // The values of a row can belong to a level or a mode that another field names.
  if (/\?/u.test(statement + sentence) || isRow(sentence) || [...page.titles ?? [], ...page.above, ...(lead === undefined ? [] : [page.sentences[lead]])].some(place => DOUBTED.test(place) || denials(place))) return;
  const isLimited = next !== undefined && gamingBlockDependsOn(sentence, next) && (!readGamingLimits(next).length || LIMITS_LAST.test(next) || OPENS_EXCEPTION.test(next)) && !/\b(?:in|for) (?:all|every|any)\b/iu.test(next);
  // "It" can be another thing in the plan and on the page.
  if (gamingStatementsEqual(gamingStatedSince(sentence), statement)) return isLimited || PRONOUN.test(statement) ? undefined : 'same';
  const things = sharedThings(statement, page, at);
  const { from, under } = subjectOf(page, at, things);
  const cases = (text: string) => [...new Set(text.toLowerCase().match(CASE) ?? [])].sort().join();
  if (!things.length || cases(statement) !== cases(sentence)) return;
  const [said, stated] = [clausesOf(statement), clausesOf(sentence)];
  const isAbout = (clause: Clause) => clause.names.some(name => things.some(thing => isSame(name, thing)));
  const isCarried = from < at || under !== undefined;
  if (!isAbout(said[0]) || !isCarried && !isAbout(stated[0]) || [...said, ...stated].some(({ amounts }) => amounts.some(({ loose, role }) => loose || role === 'was'))) return;
  // A clause without a name goes on about the thing of the one before it.
  let speaks = isCarried;
  const own = stated.filter(clause => { if (clause.names.length) speaks = isAbout(clause); return speaks; });
  const others = ({ names }: Clause) => names.filter(name => !things.some(thing => isSame(name, thing)));
  const like = (clause: Clause) => own.filter(other => clause.words.length === other.words.length && clause.words.every((word, index) => sameForm(word, other.words[index]))
    // "I have 200 gold" shares only the gold with "Price: 120 gold".
    && clause.words.some(word => !clause.amounts.some(({ of }) => of && sameForm(of, word)))
    && [[clause, other], [other, clause]].every(([one, two]) => others(one).every(name => others(two).some(item => isSame(name, item)))));
  const agrees = (clause: Clause) => like(clause).some(other => clause.denied === other.denied && sameAmounts(clause, other));
  if (said.every(agrees)) return isLimited ? undefined : 'same';
  const differs = (clause: Clause) => !agrees(clause) && like(clause).some(other => clause.denied !== other.denied ? sameAmounts(clause, other)
    : clause.amounts.length === 1 && other.amounts.length === 1 && gamingSameMeasure(clause.amounts[0], other.amounts[0]) !== false && !isRounded(clause.amounts[0].value, other.amounts[0].value));
  // "Unless you upgrade it" takes a sentence back. "It weighs 3 stones" does not.
  return said.some(differs) && !(isLimited && (TAKES_BACK.test(next) || gamingReportsChange(next) || next.match(CASE))) ? 'opposite' : undefined;
}
