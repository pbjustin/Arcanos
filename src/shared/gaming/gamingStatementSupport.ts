import { gamingBeginsWithName, gamingHoldsQuotation } from './gamingAnswerFit.js';
import { gamingBlockDependsOn, gamingReadingSentences, gamingSameWord } from './gamingReadingPassages.js';
import { gamingFunctionWord, gamingStatementsEqual } from './gamingReadingQuestion.js';
import { gamingLexicalTokens } from './gamingRetrievalPolicy.js';
import { gamingSameMeasure, gamingStatedSince, readGamingAmounts, type GamingAmount } from './gamingStatedAmounts.js';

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
  /** The headings above it, innermost first, and the title of its page. */
  above: readonly string[];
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

// ---------------------------------------------------------------- whose a sentence is

const isRow = (text: string) => /^[^:;]+: [^;]+;/u.test(text);
/** "It recharges", "The dash covers 8 metres" and "cannot be summoned from inside it" speak of the thing before them. */
const REFERS_BACK = /^(?:it|its|this|that|these|those|they|their|he|she|his|her|both|the|such)\b|\b(?:of|in|inside|on|with|from|for|to|by|into|through|during|after|before|under|against|without) (?:it|them|this|that)\b/iu;

/**
 * Which of some things one sentence is about: those that it names, else the one that a
 * sentence before it names where it refers back, else the one in the headings. `from` is
 * the sentence with which the page begins to speak of it, and `under` the heading that
 * names it. Where another thing stands in between, it is about none of them.
 */
function subjectOf({ sentences, above }: GamingPageText, at: number, things: readonly string[]): { things: readonly string[]; from: number; under?: string } {
  const named = (text: string) => things.filter(thing => gamingNamesThing(text, thing));
  const none = { things: [], from: at };
  const own = named(sentences[at]);
  if (own.length) return { things: own, from: at };
  if (gamingBeginsWithName(sentences[at])) return none;
  const refers = !isRow(sentences[at]) && REFERS_BACK.test(sentences[at]);
  for (let from = at - 1; from >= 0; from--) {
    if (!/[:：]$/u.test(sentences[from]) && (!refers || isRow(sentences[from]))) continue;
    const found = named(sentences[from]);
    if (found.length) return found.length === 1 ? { things: found, from } : none;
    if (gamingBeginsWithName(sentences[from])) return none;
  }
  for (const [index, under] of above.entries()) {
    const tokens = nameTokens(under);
    const [found, other] = things.flatMap(thing => { const place = placeOf(tokens, thing); return place ? [{ thing, ...place }] : []; });
    // "Heron, Kestrel and Petrel" is a heading for all of them. The title of a whole page counts for a section only where the page is about the thing alone.
    if (found) return other || JOINS_NAMES.test(tokens[found.at - 1] ?? '') || JOINS_NAMES.test(tokens[found.end] ?? '') || index > 0 && tokens.slice(0, found.at).some(word => word !== 'the') ? none
      : { things: [found.thing], from: at, under };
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

const MAX_QUOTED_SENTENCES = 3;
/** The whole sentences that a quotation touches, or nothing where the passage does not hold its words. */
export function findGamingQuotation(page: GamingPageText, quotation: string, things: readonly string[]): GamingQuotedText | undefined {
  const places = gamingReadingSentences(quotation).map(piece => page.sentences.findIndex(text => gamingHoldsQuotation({ text, heading: '', title: '', page: '' }, piece)));
  const [from, to] = [Math.min(...places), Math.max(...places)];
  return places.length && from >= 0 && to - from < MAX_QUOTED_SENTENCES ? readGamingSentences(page, from, to, things) : undefined;
}

// ---------------------------------------------------------------- the same statement

const NEGATION = /\b(?:not|never|no|none|neither|nor|without|cannot)\b|n['’]t\b/giu;
/** With one of these on one side only, two statements can mean two cases. */
const CASE = /\b(?:if|when|whenever|while|unless|until|till|once|only|except|during|after|before|against|always|sometimes|usually|can|may|might|first|then|last)\b/giu;
/** "In co-op, it heals allies", "Together with a second one, it lasts 8 seconds" and "(at rank 5)" speak of one case. */
const OPENS_CASE = /^(?:in|at|on|with|without|for|from|under|inside|outside|as|by|since|together|alone|despite)\b/iu;
/** "These beliefs are wrong:" above a list. */
const DOUBTED = /\b(?:wrong|false|myths?|mistakes?|rumou?rs?|untrue|incorrect|misconceptions?|outdated|no longer)\b/iu;
const PERSON = /^(?:i|me|my|mine|we|us|our|you|your|yours|player|players|it|its|they|them|their|he|him|his|she|her)$/u;
const CLAUSE_END = /[,;:()]\s*|\s+(?=(?:and|but|because|so|while|whereas|which|then)\b)/u;

interface Clause { text: string; words: string[]; denied: boolean; amounts: readonly GamingAmount[]; names: string[] }
/** The clauses of a sentence or the fields of a row, each with what it says apart from names, numbers and small words. */
const clausesOf = (text: string): Clause[] => (isRow(text) ? text.split(/;\s*/u) : text.replace(/[.!]+$/u, '').split(CLAUSE_END)).filter(clause => /[\p{L}\p{N}]/u.test(clause)).map(clause => {
  const { amounts, rest } = readGamingAmounts(clause);
  const names = gamingNamesIn(clause);
  const known = names.flatMap(gamingLexicalTokens);
  return { text: clause, names, amounts, denied: (clause.match(NEGATION) ?? []).length % 2 === 1,
    words: gamingLexicalTokens(rest).filter(word => !gamingFunctionWord(word) && !PERSON.test(word) && !known.some(name => sameForm(name, word))) };
});
const sameThing = (left: string, right: string) => gamingNamesThing(left, right) || gamingNamesThing(right, left);
const sameAmounts = ({ amounts: left }: Clause, { amounts: right }: Clause) => left.length === right.length && left.every((amount, at) => amount.value === right[at].value && gamingSameMeasure(amount, right[at]) !== false);
/** A page says 248, and a player remembers 250. */
const isRounded = (left: number, right: number) => Math.abs(left - right) <= 0.05 * Math.max(left, right);

/**
 * What a sentence says about a statement: the same, or the same apart from one number or a
 * denial. A condition, an estimate, another name or a word more on either side can mean
 * another case, and any other wording can mean anything. Both stay open, and so does what the
 * page asks, calls wrong or limits in the next sentence.
 */
export function compareGamingStatement(statement: string, page: GamingPageText, at: number): 'same' | 'opposite' | undefined {
  const sentence = page.sentences[at];
  const next = page.sentences[at + 1];
  if (/\?/u.test(statement + sentence) || page.above.some(place => DOUBTED.test(place)) || page.sentences.slice(0, at).some(line => /[:：]$/u.test(line) && DOUBTED.test(line))) return;
  const isLimited = next !== undefined && gamingBlockDependsOn(sentence, next);
  // "It" can be another thing in the plan and on the page.
  if (gamingStatementsEqual(gamingStatedSince(sentence), statement)) return isLimited || gamingBlockDependsOn('', statement) ? undefined : 'same';
  const { things, from, under } = subjectOf(page, at, gamingNamesIn(statement));
  const cases = (text: string) => [...new Set(text.toLowerCase().match(CASE) ?? [])].sort().join();
  if (!things.length || cases(statement) !== cases(sentence)) return;
  const [said, stated] = [clausesOf(statement), clausesOf(sentence)];
  const isAbout = (clause: Clause) => clause.names.some(name => things.some(thing => sameThing(name, thing)));
  const openings = (clauses: readonly Clause[]) => clauses.filter(({ text }) => OPENS_CASE.test(text)).map(({ words }) => words.join(' ')).join('|');
  const isCarried = from < at || under !== undefined;
  if (openings(said) !== openings(stated) || !isAbout(said[0]) || !isCarried && !isAbout(stated[0]) || [...said, ...stated].some(({ amounts }) => amounts.some(({ loose, role }) => loose || role === 'was'))) return;
  // A clause without a name goes on about the thing of the one before it.
  let speaks = isCarried;
  const own = stated.filter(clause => { if (clause.names.length) speaks = isAbout(clause); return speaks; });
  const others = ({ names }: Clause) => names.filter(name => !things.some(thing => sameThing(name, thing)));
  const like = (clause: Clause) => own.filter(other => clause.words.length === other.words.length && clause.words.every((word, index) => sameForm(word, other.words[index]))
    // "I have 200 gold" shares only the gold with "Price: 120 gold".
    && clause.words.some(word => !clause.amounts.some(({ of }) => of && sameForm(of, word)))
    && [[clause, other], [other, clause]].every(([one, two]) => others(one).every(name => others(two).some(item => sameThing(name, item)))));
  const agrees = (clause: Clause) => like(clause).some(other => clause.denied === other.denied && sameAmounts(clause, other));
  if (said.every(agrees)) return isLimited ? undefined : 'same';
  const differs = (clause: Clause) => !agrees(clause) && like(clause).some(other => clause.denied !== other.denied ? sameAmounts(clause, other)
    : clause.amounts.length === 1 && other.amounts.length === 1 && gamingSameMeasure(clause.amounts[0], other.amounts[0]) !== false && !isRounded(clause.amounts[0].value, other.amounts[0].value));
  return said.some(differs) ? 'opposite' : undefined;
}
