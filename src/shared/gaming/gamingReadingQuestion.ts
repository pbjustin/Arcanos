import { gamingLexicalTokens, gamingSourceTopicTerms } from './gamingRetrievalPolicy.js';
import { gamingReportsChange, gamingSameWord } from './gamingReadingPassages.js';
import { gamingSameMeasure, gamingStatementTense, gamingWithoutConsequence, readGamingAmounts, type GamingAmount } from './gamingStatedAmounts.js';

const QUESTION_WORD = '(?:how|what|which|who|whom|whose|where|when|why)';
const AUXILIARY = '(?:do|does|did|am|is|are|was|were|can|could|will|would|should|must|may|has|have)';
const SUBJECT = '(?:i|we|you|he|she|it|they|the|an?|this|that|these|those|there|my|our|any|one)';
const MEASURE = '(?:many|much|long|often|far|deep|high|big|large|fast|hard|soon|late|early|strong|well)';
const DIRECT = `(?:(?:how|when|where|why)\\s+(?:${MEASURE}\\b[^,;?]{0,60}?\\s+)?${AUXILIARY}\\b|(?:what|who|whose)\\b`
  + `|which\\s+(?:[\\p{L}'’-]+\\s+){0,4}?${AUXILIARY}\\b|${AUXILIARY}\\s+${SUBJECT}\\b)`;
const REQUEST = /^(?:please\s+)?(?:(?:can|could|would|will) you\s+)?(?:please\s+)?(?:tell|explain|show|describe|list|give|walk|help|teach|advise|recommend|suggest|compare|identify|name|pick|choose|outline|summari[sz]e)\b/iu;

/**
 * The separate questions in a request, each in the player's own words.
 *
 * Only a new question word divides a sentence. A statement about the player is
 * context, not a question. Where no question is recognised the request is one part.
 */
export function gamingQuestionParts(prompt: string): string[] {
  const text = prompt.replace(/https?:\/\/\S+/giu, ' ').replace(/[ \t]+/gu, ' ').trim();
  const sentences = text.split(/(?<=[.!?])\s+|\s*\n+\s*/u).map(line => line.trim()).filter(Boolean);
  const asks = sentences.filter(line => /\?["'”’)]*$/u.test(line) || REQUEST.test(line)
    || new RegExp('^' + DIRECT, 'iu').test(line));
  const parts = (asks.length ? asks : [text]).flatMap(sentence => {
    // An indirect request lists its questions without inversion: "Tell me what it costs and where it is."
    // After "and", a question word cannot open a relative clause.
    const indirect = REQUEST.test(sentence);
    const pieces = sentence.split(new RegExp(`\\s*[,;]\\s*(?=${indirect ? QUESTION_WORD : DIRECT}\\b)`
      + `|\\s*[,;]\\s*(?:and|or|but|plus|also|then)\\s+(?:then\\s+)?(?=(?:${QUESTION_WORD}|${AUXILIARY})\\b)`
      + `|\\s+(?:and|but|plus|also)\\s+(?:then\\s+)?(?=(?:${QUESTION_WORD}|${AUXILIARY}\\s+${SUBJECT})\\b)`, 'iu'));
    // "In this game, how ...": the opening phrase asks nothing.
    return pieces.length > 1 && !indirect && !new RegExp(`\\b(?:${QUESTION_WORD}|${AUXILIARY})\\b`, 'iu').test(pieces[0]) ? pieces.slice(1) : pieces;
  }).map(part => part.replace(/^(?:please\s+)?(?:(?:can|could|would|will) you\s+)?(?:please\s+)?(?:tell|show|give|explain to)\s+(?:me|us)\s+(?:about\s+)?/iu, '')
    .replace(/[\s.?!,;:]+$/u, '').trim())
    .filter(part => gamingLexicalTokens(part).length > 1);
  const distinct = parts.filter((part, index) => parts.findIndex(other => other.toLowerCase() === part.toLowerCase()) === index);
  return distinct.length && distinct.length <= 8 ? distinct : [text.replace(/[\s.?!,;:]+$/u, '')];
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
    .filter(name => !gamingLexicalTokens(name).every(word => gameWords.has(word))), words: new Set(gamingSourceTopicTerms(question)) };
}

const PLAIN_NAME = String.raw`\p{Lu}[\p{L}\p{N}'’-]+(?: (?:(?:of|in|to|the) ){0,2}\p{Lu}[\p{L}\p{N}'’-]+)*`;
// The first word of a question is no name, unless another name stands beside it: "Bulwark or Drifter?"
const NAMES_SIDE_BY_SIDE = new RegExp(String.raw`(?<=^|[\p{L}\p{N},:;'’"“] )(?!(?:How|What|Which|Who|Whose|Where|When|Why|Do|Does|Did|Is|Are|Was|Were|Can|Could|Should|Would|Will|Has|Have|Tell|Show|Compare|Explain|In|On|For|With|Between)\b)${PLAIN_NAME}(?:(?:, (?:and |or )?| (?:and|or|versus|vs\.?) )(?:the )?${PLAIN_NAME})+`, 'gu');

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
export const gamingChangeOverrides = (change: GamingReadingStatement, other: GamingReadingStatement): boolean => gamingReportedChange(change, other) !== undefined;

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
