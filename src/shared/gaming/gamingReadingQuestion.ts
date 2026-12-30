import { detectGamingRegistryAlias, gamingRegistryLiteralPattern, resolveGamingRegistryGame } from './gamingGameRegistry.js';
import { gamingLexicalTokens, gamingRequestFraming, gamingSourceTopicTerms } from './gamingRetrievalPolicy.js';
import { gamingReportsChange, gamingSameWord } from './gamingReadingPassages.js';
import { isGamingPlayerStatement } from './gamingPlayerStatements.js';
import { GAMING_REQUEST_GRAMMAR, gamingAsksByForm, gamingNamingWords, holdGamingQuotes, readGamingRequest, releaseGamingQuotes, withoutGamingManner } from './gamingRequestSentences.js';
import { gamingSameMeasure, gamingStatementTense, gamingWithoutConsequence, readGamingAmounts, type GamingAmount } from './gamingStatedAmounts.js';

const { QUESTION_WORD, AUXILIARY, SUBJECT, MEASURE, DIRECT, DIRECT_START, REQUEST, INDIRECT, ASKED_AFTER, FULL_QUESTION } = GAMING_REQUEST_GRAMMAR;
/** "There are three endings" and "is it true that you can swim" refer to nothing. */
const EXPLETIVE = /\b(?:is|are|was|were|be)\s+there\b|\bthere(?:['’]\p{L}+|\s+(?:is|are|was|were)\b)|\b(?:is|was)\s+it\s+(?:\p{L}+\s+){1,2}?(?:to|that|if|when)\b/giu;
/** Words that stand for something said before. "That" and "this" do so after an auxiliary or at the end, and "one" does not in "chapter one". */
const REFERENCE = new RegExp(String.raw`\b(?:it|its|they|them|their|these|those|he|she|him|her|his|there|which one|same|both)\b|\b(?:this|that)$|\b${AUXILIARY}\s+(?:this|that)\b`
  + String.raw`|(?<!\b(?:level|tier|phase|stage|act|chapter|part|step|rank|floor|wave|patch|season|room|area|world|round|than|only|or|and)\s+)\bone$`, 'iu');
const ABOUT = /^(?:what|how) about\s+/iu;
const refersToEarlier = (part: string) => REFERENCE.test(part.replace(EXPLETIVE, ' '));
/** "On hard mode", "the same for hard mode", "why": the question before it stands. "Is that possible" is about all of it. */
const SAME_QUESTION = /^(?:(?:on|in|at|for|with|without|as|from|against|during|the same|same)\b|(?:why|how|how come|(?:what|where) (?:now|next|else)|now what|and then|then what)$)/iu;
const ABOUT_ALL = new RegExp(`^${AUXILIARY} (?:that|this)\\b`, 'iu');
const repeatsQuestion = (part: string) => FULL_QUESTION.test(part) ? ABOUT_ALL.test(part) : SAME_QUESTION.test(part) || ABOUT.test(part);
/** "How do I" of "how do I unlock this" and "compare": what follows says what was asked about, without being a question of its own. */
const ASKING = new RegExp(String.raw`^(?:(?:${QUESTION_WORD}\s+(?:${MEASURE}\s+)?)?${AUXILIARY}\s+(?:(?:i|we|you)\s+)?|(?:please\s+)?(?:explain|describe|compare|list|name|identify|outline|recommend|suggest|show|give|tell)\s+(?:(?:me|us)\s+)?(?:about\s+)?)`, 'iu');
/** The first word of a sentence, as it is written inside one. */
const inside = (text: string) => text.replace(new RegExp(`^(?=(?:${QUESTION_WORD}|${AUXILIARY}|the|an?|my|our|your|since|if|when)\\b)\\p{L}`, 'iu'), letter => letter.toLowerCase());
/** The thing after these words is the subject, and what is said of it follows: "does the ring cost", "is the ring good". */
const BEFORE_SUBJECT = /\b(?:do|does|did|can|could|will|would|should|has|have|had)\s+$|^(?:is|are|was|were)\s+$/iu;
/** An opening that limits the question after it: "If I have the key, ...", "On hard mode, ...". */
const LIMIT = /^(?:if|when|once|after|before|unless|until|with|without|for|on|in|at|as|while|during|instead)\b/iu;
/** "Tell me about flasks" stays whole. */
const TELL_ME = /^(?:please\s+)?(?:(?:can|could|would|will) you\s+)?(?:please\s+)?(?:tell|show|give|explain to)\s+(?:me|us)\s+(?:about\s+|(?!about\b))(?=\S+\s+\S)/iu;
const MAX_PARTS = 8;
/** The selection shows this many characters of a part. */
const PART_CHARS = 160;

/** What a sentence is about: its names, else what follows "the" or "my". */
function thingsOf(text: string, game: string): string[] {
  const asked = game ? text.replaceAll(game, '.') : text;
  const names = [...asked.matchAll(SPOKEN_NAME)].filter(({ 0: name, index }) => index > 0 || name.includes(' ')).map(([name]) => name);
  return [...new Set(names.length ? names : [...asked.matchAll(/\b(the|an?|my|our|your)\s+(?=((?:[\p{L}\p{N}\s'’-]|\.(?=\d))+))/giu)].flatMap(({ 1: determiner, 2: rest, index }) => {
    const words = rest.trim().split(/\s+/u);
    // A small word ends the thing, but not in "the watering can".
    const end = words.findIndex((word, at) => (gamingFunctionWord(word.toLowerCase()) || /^(?:about|like)$/iu.test(word)) && !(at > 0 && at === words.length - 1 && /^(?:can|will|might)$/iu.test(word)));
    const thing = words.slice(0, end < 0 ? 4 : Math.min(end, 4));
    if (end < 0 && thing.length > 1 && words.length === thing.length && BEFORE_SUBJECT.test(asked.slice(0, index))) thing.pop();
    return thing.length ? [determiner + ' ' + thing.join(' ')] : [];
  }))];
}

/** Whether words make sense only together with something said before: "Rewards", "Include its cost", "Where is it", "And on hard mode". */
function refersBack(part: string, things: readonly string[]): boolean {
  if (FULL_QUESTION.test(part)) return refersToEarlier(part) && !things.length;
  // "Rewards of the Frost Gate" and "explain the Ember Ring" stand alone. "The Ember Ring" alone does not.
  return !things.length || refersToEarlier(part) || !REQUEST.test(part) && (repeatsQuestion(part) || isBare(part, things));
}
const isBare = (part: string, things: readonly string[]) => things.length === 1 && part.replace(ABOUT, '').replace(/^the\s+/iu, '').toLowerCase() === things[0].replace(/^the\s+/iu, '').toLowerCase();

/**
 * A follow-up in words that can stand alone, all of them the player's. It names what
 * was asked about, "Rewards: Frost Gate" or "Prerequisites: unlock this", or repeats the
 * question, "on hard mode: how do I beat the Marsh Hound". "And the Frost Ring?" asks the
 * same of another thing.
 */
function standAlone(part: string, things: readonly string[], before: string, game: string): string {
  const [thing, ...others] = thingsOf(before, game);
  // Of "bleed or pure Dexterity" the one with a capital is not what "pick one" is about.
  // "They" in "planning to plant melons in the north field. How long do they take" is not the field.
  const single = thing !== undefined && !others.length && !/\b(?:or|versus|vs|between)\b/iu.test(before) && !(/\b(?:they|them|their|these|those)\b/iu.test(part) && !/s$/iu.test(thing));
  // "Rewards of the Frost Gate" is no other gate.
  const alike = thing !== undefined && !others.length && isBare(part, things) && !things[0].includes(thing) && (/\p{Lu}/u.test(thing) && /\p{Lu}/u.test(things[0])
    || gamingLexicalTokens(thing).some(word => !gamingFunctionWord(word) && gamingLexicalTokens(things[0]).includes(word)));
  if (alike) return before.replace(thing, () => things[0]);
  const context = inside(repeatsQuestion(part) ? before : single ? thing : before.replace(ASKING, ''));
  return part.toLowerCase().includes(context.toLowerCase()) ? part : (isBare(part, things) ? part.replace(/^(?:the|an?)\s+/iu, '') : part) + ': ' + context;
}

/** Whether an opening says nothing beyond the game itself, which is known: "In this game", "While playing ...". */
function namesOnlyTheGame(opening: string, game: string): boolean {
  const known = game ? resolveGamingRegistryGame(game) : detectGamingRegistryAlias(opening);
  const rest = [game, known?.name ?? '', ...known?.aliases ?? []].filter(Boolean).sort((left, right) => right.length - left.length)
    .reduce((text, name) => text.replace(new RegExp(`(?<![\\p{L}\\p{N}])${gamingRegistryLiteralPattern(name)}(?![\\p{L}\\p{N}])`, 'giu'), ' '), opening);
  return gamingLexicalTokens(rest).every(word => /^(?:in|on|for|the|this|a|game|about|with|while|when|playing|play|i|am|m)$/u.test(word));
}

/** A sentence, divided where another question begins. `joined`: a word such as "and" stands before the next piece. */
function dividedQuestions(sentence: string): Array<{ text: string; joined: boolean }> {
  // An indirect request lists its questions without inversion: "Tell me what it costs and where it is."
  const listed = REQUEST.test(sentence) || INDIRECT.test(sentence) ? QUESTION_WORD : DIRECT;
  // "Does that help, or is it a myth?" is one question.
  const joins = new RegExp(`^${AUXILIARY}\\b`, 'iu').test(sentence) ? 'and|but|plus|also|then|so' : 'and|or|but|plus|also|then|so';
  // After "and", a question word cannot open a relative clause. With an auxiliary before its subject it never does, also where a comma is missing.
  // "Find a guide on the raid and how to start it" asks for one guide.
  const pieces = holdGamingQuotes(sentence).split(/^(?:(?:can|could|would|will) you\s+)?find\b/iu.test(sentence) ? new RegExp(String.raw`(\s*[,;]\s*(?=${ASKED_AFTER}))`, 'iu')
    : new RegExp(String.raw`(\s*[,;]\s*(?=(?:${listed}|where (?:now|next)|now what)\b|${ASKED_AFTER})`
    + String.raw`|\s*[,;]\s*(?:${joins})\s+(?:then\s+)?(?=(?:${QUESTION_WORD}(?:['’]?s)?|${AUXILIARY})\b)`
    + String.raw`|\s+(?:and|but|plus|also|so)\s+(?:then\s+)?(?=(?:${QUESTION_WORD}(?:['’]?s)?|${AUXILIARY}\s+${SUBJECT})\b)`
    + String.raw`|(?<=[\p{L}\p{N}])\s+(?=${QUESTION_WORD}\s+(?:${MEASURE}\s+)?${AUXILIARY}\s+${SUBJECT}\b))`, 'iu'));
  return pieces.flatMap((text, at) => at % 2 ? [] : [{ text: releaseGamingQuotes(text), joined: /\p{L}/u.test(pieces[at + 1] ?? '') }]);
}

/**
 * The separate requests of a player, each in the player's own words.
 *
 * A new question word divides a sentence, and so does every sentence that asks for
 * something, also "Rewards?" and "Include its cost." Words that make sense only with
 * something said before say what they are about. What tells of the player, courtesy and
 * wishes about the answer are no part. Where no request is recognised the whole text is
 * one part. More than eight requests share parts, so that none is lost.
 */
export function gamingQuestionParts(prompt: string, game = ''): string[] {
  const trim = (part: string) => part.replace(/^(?:(?:and|adn|also|but|so|plus|or|please|oh|btw|anyway|well|ok(?:ay)?|then(?=\s+\p{L}+\s+\p{L}))\b[ ,]*)+(?=\S)/iu, '').replace(/[\s.?!,;:]+$/u, '').trim();
  // What a follow-up refers to: the last request or statement with something in it that can be named.
  const latest = (old: string, text: string) => old && thingsOf(old, game).length && !thingsOf(text, game).length ? old : text;
  const read = readGamingRequest(prompt);
  // "Any tips?" is the request where the message holds no other one.
  const sentences = read.some(({ kind }) => kind === 'asks') ? read : read.map(item => item.kind === 'manner' && /\?\W*$/u.test(item.text) ? { ...item, kind: 'asks' as const } : item);
  const parts: string[] = [];
  let asked = '';
  let told = '';
  for (const { text, kind } of sentences) {
    // A heading such as "I need:" names nothing.
    if (kind === 'tells' && (!text.endsWith(':') || thingsOf(text, game).length)) told = latest(told, trim(text));
    // "Cite the guide." is a wish about the answer.
    if (kind === 'tells' || kind === 'manner' || !gamingRequestFraming(text).gameplay) continue;
    const pieces = dividedQuestions(withoutGamingManner(trim(text)));
    // "I have the lamp, where do I go?": what tells of the player is no part. "On hard mode, how ..." keeps its limit.
    let limit = '';
    const opens = ({ text: piece, joined }: { text: string; joined: boolean }) => !joined && LIMIT.test(piece) ? !DIRECT_START.test(piece)
      : !gamingAsksByForm(piece) && (!joined || isGamingPlayerStatement(piece));
    while (pieces.length > 1 && opens(pieces[0])) {
      const opening = trim(pieces.shift()!.text);
      if (!LIMIT.test(opening) && isGamingPlayerStatement(opening)) told = latest(told, opening);
      else if (LIMIT.test(opening) ? !namesOnlyTheGame(opening, game) : gamingNamingWords(opening).some(word => !gamingFunctionWord(word))) limit += opening + ', ';
    }
    const own = pieces.map((piece, index) => {
      const text = (index ? '' : limit) + trim(trim(piece.text).replace(TELL_ME, '').replace(INDIRECT, ''));
      const things = thingsOf(text, game);
      // "On hard mode, how much health does it have?" and "show me a build" stand alone as far as they name their thing.
      return { text, things, open: limit && !index || REQUEST.test(trim(piece.text)) ? refersToEarlier(text) && !things.length : refersBack(text, things) };
    }).filter(({ text }) => gamingLexicalTokens(text).length && (pieces.length === 1 || gamingNamingWords(text).length || DIRECT_START.test(text) && !/^\p{L}+ you\b/iu.test(text)));
    if (!own.length) continue;
    // The first piece names the thing for the others, which stand beside it: "What does the ring do, and where is it?"
    const before = own[0].open ? thingsOf(asked, game).length || !told ? asked : told : '';
    const full = own.map(({ text, things, open }) => before && open ? standAlone(text, things, before, game) : text);
    parts.push(...full);
    // The next follow-up refers to what was named last. "Location" alone names nothing.
    const about = before ? full[0].startsWith(own[0].text) ? before : full[0] : own.find(({ things }) => things.length)?.text ?? full[0];
    if (thingsOf(about, game).length || FULL_QUESTION.test(about) || REQUEST.test(pieces[0].text)) asked = latest(asked, about);
  }
  const distinct = parts.filter((part, index) => parts.findIndex(other => other.toLowerCase() === part.toLowerCase()) === index);
  if (!distinct.length) return [trim(sentences.filter(({ kind }) => kind !== 'manner').map(({ text }) => text).join(' ')) || prompt.trim()];
  if (distinct.length <= MAX_PARTS) return distinct;
  // No request is dropped. Neighbours share a part, each short enough to stay readable in it.
  return Array.from({ length: MAX_PARTS }, (_, index) => {
    const group = distinct.slice(Math.floor(index * distinct.length / MAX_PARTS), Math.floor((index + 1) * distinct.length / MAX_PARTS));
    const room = Math.floor(PART_CHARS / group.length) - 2;
    return group.map(part => part.length > room ? part.slice(0, room - 3).replace(/\s\S*$/u, '') + '...' : part).join(', ');
  });
}

const NUMBER_WORDS: Readonly<Record<string, string>> = { zero: '0', half: '0.5', one: '1', two: '2', three: '3', four: '4', five: '5', six: '6', seven: '7',
  eight: '8', nine: '9', ten: '10', eleven: '11', twelve: '12' };
const NEGATIVE = /^(?:not|never|cannot|no|without)$/u;
// The number names the thing itself, as in "level 3" or "patch 1.2".
const IDENTIFIER = /^(?:level|tier|phase|stage|act|chapter|part|step|rank|floor|wave|version|patch|update|season|room|area|world|round|game|mode)$/u;
const FILLER = new Set(('a an the now currently usually also just still exactly approximately about around roughly up to of in at for and '
  + 'will do does did is are was were be been').split(' '));

const WHEN = new RegExp(String.raw`\b(?:(?:in|on|since|as of|with|from)\s+(?:the\s+)?)?(?:(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\.? (?:\d{1,2}(?:st|nd|rd|th)?,? )?\d{4}`
  + String.raw`|\d{4}-\d{2}-\d{2}|(?:patch|update|version|season) \d[\d.]*)\b(?: (?:update|patch))?`, 'giu');

const singular = (word: string) => word.length > 4 ? word.replace(/(?:es|s)$/u, '') : word;

function readStatement(text: string): { words: string; names: string; numbers: string[]; negative: boolean } | undefined {
  // "Note 2: ..." names the note. The number states nothing. A date or a version says when, not what.
  const tokens = text.normalize('NFKC').toLowerCase().replace(WHEN, ' ').replace(/(\p{L})\s+(\d+)(?=\s*:)/gu, '$1 part $2').replace(/\bcan['’]t\b/gu, 'can not').replace(/\bwon['’]t\b/gu, 'will not')
    .replace(/n['’]t\b/gu, ' not').replace(/(\d),(?=\d{3}\b)/gu, '$1').match(/\d+(?:\.\d+)?%?|[\p{L}'’-]+/gu) ?? [];
  const words: string[] = [];
  const names: string[] = [];
  const numbers: string[] = [];
  let negative = false;
  tokens.forEach((token, index) => {
    const value = NUMBER_WORDS[token] ?? (/^\d/u.test(token) ? token : undefined);
    // "Requires level 40" states an amount.
    if (value !== undefined) (IDENTIFIER.test(tokens[index - 1] ?? '') && !/^(?:requires?|needs?|reach|minimum)$/u.test(tokens[index - 2] ?? '') ? names : numbers).push(value);
    else if (NEGATIVE.test(token)) negative = !negative;
    else if (!FILLER.has(token)) words.push(singular(token));
  });
  return words.length >= 2 && words.length <= 40 ? { words: [...new Set(words)].sort().join(' '), names: names.join(' '), numbers, negative } : undefined;
}

/** A sentence with what its page says it is about. */
export interface GamingReadingStatement { text: string; source: number; headings: readonly string[] }

interface ParsedText { statement: ReturnType<typeof readStatement>; main: ReturnType<typeof readStatement>; tense: ReturnType<typeof gamingStatementTense>; amounts: readonly GamingAmount[] }
interface ParsedStatement extends ParsedText { words: ReadonlySet<string>; topics: readonly string[]; about: readonly string[]; subject?: { of: object; text: string; headings: string } }
/** Every sentence of a page is compared with every other one, so each is parsed once. */
const parsed = new WeakMap<GamingReadingStatement, ParsedStatement>();
/** "Item: Tide Flask; Health: 40" is about the flask. The name of a column says nothing about it, and "not 40 but 60" denies nothing. */
const plainWording = (text: string) => text.replace(/(^|[;|] )\p{L}[\p{L} '’-]{0,40}: (?=\D*(?:[;|]|$))/gu, '$1').replace(/\b(?:not|no longer) (?=\d)/giu, '');
function parseText(text: string): ParsedText {
  const tense = gamingStatementTense(text);
  // Neither what follows from a statement nor its reason is part of it.
  const main = gamingWithoutConsequence(text).split(/,\s+because\b/iu)[0];
  return { statement: readStatement(plainWording(text)), main: readStatement(plainWording(main)), tense, amounts: readGamingAmounts(main, tense).amounts };
}
function parse(item: GamingReadingStatement, read = parsed.get(item) ?? parseText(item.text)): ParsedStatement {
  const known = parsed.get(item);
  if (known) return known;
  let words: ReadonlySet<string> | undefined;
  let topics: readonly string[] | undefined;
  let about: readonly string[] | undefined;
  const fresh: ParsedStatement = { ...read,
    get words() { return words ??= new Set(readStatement([...item.headings, item.text].join(' '))?.words.split(' ')); },
    get topics() { return topics ??= gamingSourceTopicTerms(item.headings.join(' ')); },
    get about() { return about ??= gamingLexicalTokens([item.text, ...item.headings].join(' ')); } };
  parsed.set(item, fresh);
  return fresh;
}
const statementOf = (item: GamingReadingStatement) => parse(item).statement;

/** The same statement under one more heading, such as the title of its page. Its text is not read again. */
export function gamingStatementUnder<Statement extends GamingReadingStatement>(item: Statement, heading: string): Statement {
  const placed = { ...item, headings: [...item.headings, heading] };
  const { statement, main, tense, amounts } = parse(item);
  parse(placed, { statement, main, tense, amounts });
  return placed;
}

const NAME = /(?<=[\p{L}\p{N},:;'’"“] )\p{Lu}[\p{L}\p{N}'’-]+(?: (?:(?:of|the|and|in|to) ){0,2}\p{Lu}[\p{L}\p{N}'’-]+)*/gu;

/** The names in a question, apart from the game, and all its topic words. */
export function gamingQuestionSubject(question: string, game = ''): { names: string[]; words: ReadonlySet<string> } {
  const gameWords = new Set(gamingLexicalTokens(game));
  // "The Lantern Gate in Lantern Hollow" is the gate.
  const asked = game ? question.replaceAll(game, '.') : question;
  // "The Tide Flask and the Ember Ring" are two things.
  const beside = gamingNamesSideBySide(asked).map(name => name.toLowerCase());
  const read = [...asked.matchAll(NAME)].map(match => match[0].toLowerCase()).flatMap(name => { const own = beside.filter(part => name.includes(part)); return own.length > 1 ? own : [name]; });
  return { names: [...new Set(read)]
    .filter(name => !gamingLexicalTokens(name).every(word => gameWords.has(word))), words: new Set(gamingSourceTopicTerms(asked)) };
}

const PLAIN_NAME = String.raw`\p{Lu}[\p{L}\p{N}'’-]+(?: (?:(?:of|in|to|the) ){0,2}\p{Lu}[\p{L}\p{N}'’-]+)*`;
const NO_NAME = String.raw`(?!(?:How|What|Which|Who|Whose|Where|When|Why|Do|Does|Did|Is|Are|Was|Were|Can|Could|Should|Would|Will|Has|Have|Tell|Show|Compare|Explain|In|On|For|With|Between)\b)`;
/** A name inside a sentence, or at its beginning. There a single word can be any word. */
const SPOKEN_NAME = new RegExp(String.raw`(?<=^|[\p{L}\p{N},:;'’"“] )(?!I['’])${NO_NAME}${PLAIN_NAME}`, 'gu');
// The first word of a question is no name, unless another name stands beside it: "Bulwark or Drifter?"
const NAMES_SIDE_BY_SIDE = new RegExp(String.raw`(?<=^|[\p{L}\p{N},:;'’"“] )${NO_NAME}${PLAIN_NAME}(?:(?:, (?:and |or )?| (?:and|or|versus|vs\.?) )(?:the )?${PLAIN_NAME})+`, 'gu');

/** The things that one question names side by side, such as "Sites of Grace and Golden Seeds". */
export function gamingNamesSideBySide(question: string, game = ''): string[] {
  const gameWords = new Set(gamingLexicalTokens(game));
  return [...question.matchAll(NAMES_SIDE_BY_SIDE)].flatMap(([names]) => names.split(/, (?:and |or )?(?:the )?| (?:and|or|versus|vs\.?) (?:the )?/u))
    .filter(name => !gamingLexicalTokens(name).every(word => gameWords.has(word)));
}

/** Whether two sentences speak of the same thing as far as names and headings show. */
function sameSubject(left: GamingReadingStatement, right: GamingReadingStatement, subject: ReturnType<typeof gamingQuestionSubject>): boolean {
  const names = (text: string) => { const lower = text.toLowerCase(); return subject.names.filter(name => lower.includes(name)).join('|'); };
  const about = (item: GamingReadingStatement) => {
    const known = parse(item);
    if (known.subject?.of !== subject) known.subject = { of: subject, text: names(item.text), headings: subject.names.length ? names(item.headings.join(' ')) : known.topics.filter(word => subject.words.has(word)).sort().join('|') };
    return known.subject;
  };
  const [one, other] = [about(left), about(right)];
  if (one.text && one.text === other.text) return true;
  // One page repeats a sentence for each of its topics. Only the name tells them apart.
  if (left.source === right.source || one.headings !== other.headings) return false;
  // Without any name, the words of the question in the sentences themselves say what they are about.
  return one.headings !== '' || !subject.names.length && [left, right].every(item => gamingSourceTopicTerms(item.text)
    .filter(word => [...subject.words].some(asked => gamingSameWord(asked, word))).length >= 2);
}

/**
 * Whether `left` says about something else what `right` says about the thing
 * that was asked for, such as the price of the iron lantern beside the price
 * of the brass one. Only a word that the question holds can tell them apart.
 */
export function gamingStatementIsSibling(left: GamingReadingStatement, right: GamingReadingStatement,
  subject: ReturnType<typeof gamingQuestionSubject>): boolean {
  const { words: one } = parse(left);
  const { words: other } = parse(right);
  const own = [...one].filter(word => !other.has(word));
  const theirs = [...other].filter(word => !one.has(word));
  if (one.size - own.length < 2 || !own.length || own.length > 2 || !theirs.length || theirs.length > 2) return false;
  const asked = new Set([...subject.words].map(singular));
  return theirs.some(word => asked.has(word)) && !own.some(word => asked.has(word));
}

/** Whether two sentences use the same words in the same order. Another order can turn a statement round. */
export function gamingStatementsEqual(left: string, right: string): boolean {
  const [one, other] = [left, right].map(text => gamingLexicalTokens(text.replace(/(\d),(?=\d{3}\b)/gu, '$1').replace(/%/gu, ' percent')).map(word => NUMBER_WORDS[word] ?? word).join(' '));
  return one !== '' && one === other;
}

/** Whether two sentences share a word that the names do not hold. "Healing" and "health" have one stem. */
function sharesStem(left: string, right: string, names: readonly string[]): boolean {
  const known = new Set(names.flatMap(gamingLexicalTokens));
  const words = (text: string) => gamingSourceTopicTerms(text).filter(word => !known.has(word) && !/\d/u.test(word));
  return words(left).some(word => words(right).some(other => word === other || word.length > 3 && other.length > 3 && word.slice(0, 4) === other.slice(0, 4)));
}

/**
 * Whether a sentence that reports a change overrides another one, in whatever
 * words. It has `named` the old state as such ("from 100% to 50%", "it used to
 * break stuns"), or it has `covered` the other sentence: it says everything that
 * the other one says with another amount or the opposite. The present state and
 * a sentence about the past are never overridden. Given the names that both are
 * about, sharing only these is not enough.
 */
export function gamingReportedChange(change: GamingReadingStatement, other: GamingReadingStatement, names: readonly string[] = []): 'named' | 'covered' | undefined {
  const [news, said] = [parse(change), parse(other)];
  if (!news.tense || said.tense === 'before') return;
  const [was, is] = (['was', 'is'] as const).map(role => news.amounts.filter(amount => amount.role === role));
  const firm = said.amounts.filter(amount => amount.role !== 'was');
  // "It went from 25 to 18 seconds" tells the change itself.
  if (firm.some(amount => was.some(old => old.value === amount.value)) && firm.some(amount => is.some(present => present.value === amount.value))) return;
  if (firm.some(amount => was.some(old => old.value === amount.value && (gamingSameMeasure(old, amount) ?? sharesStem(change.text, other.text, names)))
    && !is.some(present => present.value === amount.value && gamingSameMeasure(present, amount) !== false))) return 'named';
  const now = news.statement;
  if (!now) return;
  const words = now.words.split(' ');
  const covers = [said.statement, said.main].some(before => {
    if (!before) return false;
    const own = before.words.split(' ');
    const differs = news.tense === 'before' ? !was.length && !firm.length && now.negative === before.negative
      : now.negative !== before.negative || firm.length === 1 && is.length === 1 && gamingSameMeasure(firm[0], is[0]) !== false && firm[0].value !== is[0].value;
    // Comparing the words takes longest and comes last.
    return own.length > 2 && differs && own.every(word => words.some(one => gamingSameWord(word, one)));
  });
  return !covers ? undefined : news.tense === 'before' ? 'named' : 'covered';
}

// "Not only the key" and "not before the third week" rule out no key and no week.
const DENIED = /\b(?:not(?!\s+(?:only|just|before|until|after|yet)\b)|never|no longer|instead of|rather than)\s+([\p{L}\p{N}'’-]+(?: [\p{L}\p{N}'’-]+){1,6})/giu;
const SILENT = new Set('a an the is are was were be been do does did will would can could should must may might have has had then than even also'.split(' '));
const DETERMINERS = new Set('this that these those my your his her its their our'.split(' '));
const LINKS = new Set(('on in at of to for by with from into onto over under beside near behind before after until through during as off and or but because so if when while '
  + 'first last now again later early soon too instead once twice here there').split(' '));

const QUANTIFIERS = new Set(('there any some each every much many more most less few all both one ones other another same such no not yes only just still really actually exactly very too '
  + 'thing things everything anything something nothing without inside outside out up down between across along around through than am has having being').split(' '));

/** A word that only holds a sentence together. It cannot show what a question or a passage is about. */
export const gamingFunctionWord = (word: string): boolean => SILENT.has(word) || DETERMINERS.has(word) || LINKS.has(word) || QUANTIFIERS.has(word);

/** The words that say something. "This chest" is the chest, but in "upgrade this first" and "do not kill her" the pronoun is the thing. */
function sayingWords(text: string): string[] {
  const tokens = gamingLexicalTokens(text).filter(word => !SILENT.has(word));
  return tokens.filter((word, at) => !DETERMINERS.has(word) || tokens[at + 1] === undefined || LINKS.has(tokens[at + 1]));
}

/** What a sentence rules out, by its first two words: "iron key", "open crate", "sell it", "in cellar". */
function deniedPairs(text: string): Array<{ pair: string; index: number }> {
  return [...text.matchAll(DENIED)].flatMap(match => {
    const pair = sayingWords(match[1].split(/ (?:and|or|but|because|so|unless|if|when|while|which|who) /iu)[0]).slice(0, 2);
    return pair.length < 2 ? [] : [{ pair: pair.join(' '), index: match.index }];
  });
}

/**
 * Whether two sentences about the same thing cannot both hold as they stand.
 * They are `opposite` where they say the same with another number or the
 * contrary. One `rules_out` what the other names in other words, which can also
 * be a condition: "Enter the vault." and "Do not enter the vault without a torch."
 * The comparison reads words, numbers and headings. It adds a warning and never
 * decides which sentence is right.
 */
export function gamingStatementsDisagree(left: GamingReadingStatement, right: GamingReadingStatement,
  subject: ReturnType<typeof gamingQuestionSubject>): false | 'opposite' | 'rules_out' {
  if (!sameSubject(left, right, subject)) return false;
  const denies = (one: string, other: string) => deniedPairs(one).some(({ pair, index }) => {
    const names = (text: string) => (' ' + sayingWords(text).join(' ') + ' ').includes(' ' + pair + ' ');
    return names(other) && !names(one.slice(0, index)) && !deniedPairs(other).some(item => item.pair === pair);
  });
  const ruledOut = denies(left.text, right.text) || denies(right.text, left.text) ? 'rules_out' : false;
  const one = statementOf(left);
  const other = statementOf(right);
  if (!one || !other || one.words !== other.words || one.names !== other.names || one.numbers.length !== other.numbers.length) return ruledOut;
  // "2 wood and 3 stone" says the same as "3 stone and 2 wood", and not the same as "2 stone and 3 wood". "Half of it" is 50%.
  const [here, there] = [left, right].map(item => parse(item).amounts.map(amount => [amount.kind, amount.of || amount.field, amount.value].join()).sort());
  const equal = here.join('|') === there.join('|');
  const differs = [...one.numbers].sort().join() === [...other.numbers].sort().join() ? !equal : !equal || here.length !== one.numbers.length;
  return differs !== (one.negative !== other.negative) ? 'opposite' : ruledOut;
}

const ASKS_AMOUNT = /\bhow (?:much|many|long|often|far|deep|big|high|fast|strong)\b|\bwhat (?:percentage|amount|number|level|price|cost)\b/iu;
export const gamingAsksForAmount = (question: string): boolean => ASKS_AMOUNT.test(question);

/**
 * Whether two sentences give different amounts of the same thing where the
 * player asks for an amount, however else they are worded. They come from
 * different pages, or one of them reports a change.
 */
export function gamingAmountsDisagree(left: GamingReadingStatement, right: GamingReadingStatement, question: string,
  subject: ReturnType<typeof gamingQuestionSubject>): boolean {
  const [one, other] = [parse(left).amounts, parse(right).amounts];
  // Most sentences state no amount, and reading the question takes longer.
  if (!one.length || !other.length || !gamingAsksForAmount(question) || left.source === right.source && !gamingReportsChange(left.text) && !gamingReportsChange(right.text)) return false;
  // "At level 5 it deals 90 damage" belongs beside an answer, unless the question names a level itself.
  if (readStatement(question)?.names && (statementOf(left)?.names ?? '') !== (statementOf(right)?.names ?? '')) return false;
  const about = (item: GamingReadingStatement) => [item.text, ...item.headings].join(' ');
  // Pages can use another verb: "restores 40 health" and "gives you 25 health".
  const verb = /\b(?:does|do|did|can|could|will|would)\b.*?([\p{L}'’-]+)\W*$/iu.exec(question)?.[1].toLowerCase();
  const words = [...subject.words].filter(word => !verb || !gamingSameWord(word, verb));
  const asked = (item: GamingReadingStatement) => words.filter(word => parse(item).about.some(other => gamingSameWord(word, other)));
  // The frost ring shares "ring" and "cost" with a question about the ember ring, but not "ember".
  if (subject.names.length ? !subject.names.some(name => about(left).toLowerCase().includes(name) && about(right).toLowerCase().includes(name))
    : asked(left).length < 2 || asked(left).length * 2 < words.length || asked(left).join() !== asked(right).join()) return false;
  // What a page says about the time before a change is no other answer.
  const alike = (amount: GamingAmount, list: readonly GamingAmount[]) => list.filter(item => item.role !== 'was' && (gamingSameMeasure(amount, item) ?? ['time', 'percent'].includes(item.kind)));
  return one.some(amount => alike(amount, one).length === 1 && alike(amount, other).length === 1 && alike(amount, other)[0].value !== amount.value);
}
