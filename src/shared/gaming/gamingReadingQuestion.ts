import { gamingLexicalTokens, gamingSourceTopicTerms } from './gamingRetrievalPolicy.js';
import { gamingReportsChange, gamingSameWord } from './gamingReadingPassages.js';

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

/** Every sentence of a page is compared with every other one, so each is parsed once. */
const parsed = new WeakMap<GamingReadingStatement, { statement: ReturnType<typeof readStatement>; main: ReturnType<typeof readStatement>; words: ReadonlySet<string>; topics: readonly string[]; about: readonly string[] }>();
// "It takes 100% of its health, so you have to summon a new one." What follows from a statement is not part of it.
// "It costs 40 shells, but only at the mill" goes on with a limit, which is.
const CONSEQUENCE = /,\s+(?:so(?!\s+(?:long|far)\b)|because|meaning|which means)\b/iu;
function parse(item: GamingReadingStatement) {
  let known = parsed.get(item);
  if (!known) parsed.set(item, known = { statement: readStatement(item.text), main: readStatement(item.text.split(CONSEQUENCE)[0]), words: new Set(readStatement([...item.headings, item.text].join(' '))?.words.split(' ')),
    topics: gamingSourceTopicTerms(item.headings.join(' ')), about: gamingLexicalTokens([item.text, ...item.headings].join(' ')) });
  return known;
}
const statementOf = (item: GamingReadingStatement) => parse(item).statement;

const NAME = /(?<=[\p{L}\p{N},:;'’"“] )\p{Lu}[\p{L}\p{N}'’-]+(?: (?:(?:of|the|and|in|to) ){0,2}\p{Lu}[\p{L}\p{N}'’-]+)*/gu;

/** The names in a question, apart from the game, and all its topic words. */
export function gamingQuestionSubject(question: string, game = ''): { names: string[]; words: ReadonlySet<string> } {
  const gameWords = new Set(gamingLexicalTokens(game));
  // "The Lantern Gate in Lantern Hollow" is the gate.
  const asked = game ? question.replaceAll(game, '.') : question;
  return { names: [...new Set([...asked.matchAll(NAME)].map(match => match[0].toLowerCase()))]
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
  const names = (text: string) => subject.names.filter(name => text.toLowerCase().includes(name)).join('|');
  if (names(left.text) && names(left.text) === names(right.text)) return true;
  // One page repeats a sentence for each of its topics. Only the name tells them apart.
  if (left.source === right.source) return false;
  const about = (item: GamingReadingStatement) => subject.names.length ? names(item.headings.join(' '))
    : parse(item).topics.filter(word => subject.words.has(word)).sort().join('|');
  if (about(left) !== about(right)) return false;
  // Without any name, the words of the question in the sentences themselves say what they are about.
  return about(left) !== '' || !subject.names.length && [left, right].every(item => gamingSourceTopicTerms(item.text)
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

/**
 * Whether a sentence that reports a change overrides another one, in whatever
 * words: it repeats the old amount beside a new one, or it says everything the
 * other one says with another amount or the opposite.
 */
export function gamingChangeOverrides(change: GamingReadingStatement, other: GamingReadingStatement): boolean {
  if (!gamingReportsChange(change.text)) return false;
  const now = statementOf(change);
  return now !== undefined && [parse(other).statement, parse(other).main].some(before => {
    if (!before) return false;
    const [words, said] = [now.words.split(' '), before.words.split(' ')];
    const [amount] = before.numbers;
    const replaces = before.numbers.length === 1 && now.numbers.includes(amount) && now.numbers.some(value => value !== amount)
      && /\b(?:from|to|instead of|rather than|was|were|previously|formerly|used to|no longer)\b|→/iu.test(change.text);
    const differs = said.length > 2 && (now.negative !== before.negative
      || before.numbers.length === 1 && now.numbers.length === 1 && now.numbers[0] !== amount);
    // Comparing the words takes longest and comes last.
    const shared = replaces || differs ? said.filter(word => words.some(one => gamingSameWord(word, one))).length : 0;
    return replaces && shared > 0 || differs && shared === said.length;
  });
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
  // "2 wood and 3 stone" says the same as "3 stone and 2 wood", and not the same as "2 stone and 3 wood".
  const [here, there] = [left, right].map(item => amountsOf(item.text));
  const counted = (amounts: Map<string, Set<number>>, word: string) => [...(amounts.get(word) ?? [])].filter(amount => one.numbers.some(value => parseFloat(value) === amount)).sort().join();
  const differs = [...one.numbers].sort().join() !== [...other.numbers].sort().join()
    || one.words.split(' ').some(word => counted(here, word) !== counted(there, word));
  return differs !== (one.negative !== other.negative) ? 'opposite' : ruledOut;
}

const ASKS_AMOUNT = /\bhow (?:much|many|long|often|far|deep|big|high|fast|strong)\b|\bwhat (?:percentage|amount|number|level|price|cost)\b/iu;
const SECONDS: Readonly<Record<string, number>> = { s: 1, sec: 1, second: 1, min: 60, minute: 60, hour: 3_600, day: 86_400, week: 604_800 };

/** The amounts in a sentence, by the word they count. Times are counted in seconds. */
function amountsOf(text: string): Map<string, Set<number>> {
  const amounts = new Map<string, Set<number>>();
  for (const [, digits, unit, next] of text.toLowerCase().replace(/\b(?:one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)\b/gu, word => NUMBER_WORDS[word])
    .replace(/(\d),(?=\d{3}\b)/gu, '$1').matchAll(/(\d+(?:\.\d+)?)\s*(%|[\p{L}]+)(?:\s+(?:of\s+)?(?:the\s+|its\s+)?([\p{L}]+))?/gu)) {
    const seconds = SECONDS[unit.length > 1 ? unit.replace(/s$/u, '') : unit];
    for (const [counted, amount] of seconds ? [['time', Number(digits) * seconds] as const] : [unit, next].filter(Boolean).map(word => [singular(word), Number(digits)] as const))
      amounts.set(counted, (amounts.get(counted) ?? new Set()).add(amount));
  }
  return amounts;
}

/**
 * Whether two sentences give different amounts of the same thing where the
 * player asks for an amount, however else they are worded. They come from
 * different pages, or one of them reports a change.
 */
export function gamingAmountsDisagree(left: GamingReadingStatement, right: GamingReadingStatement, question: string,
  subject: ReturnType<typeof gamingQuestionSubject>): boolean {
  if (!ASKS_AMOUNT.test(question) || left.source === right.source && !gamingReportsChange(left.text) && !gamingReportsChange(right.text)) return false;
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
  const [one, other] = [amountsOf(left.text), amountsOf(right.text)];
  return [...one].some(([counted, amounts]) => amounts.size === 1 && other.get(counted)?.size === 1 && [...amounts][0] !== [...other.get(counted)!][0]);
}
