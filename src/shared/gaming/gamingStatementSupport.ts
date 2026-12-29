import { gamingBlockDependsOn, gamingReportsChange, gamingSameWord } from './gamingReadingPassages.js';

/** A sentence of accepted text. */
export interface GamingPremiseSentence {
  text: string;
  /** The sentences that it refers back to, nearest first. */
  before: readonly string[];
  /** The headings above it, innermost first, or the title of a page without any. */
  above: readonly string[];
  /** The sentence after it corrects or limits it. */
  limited?: boolean;
}

// The next sentence takes something back. "It comes back later." only goes on.
const TAKES_BACK = /^(?:however|but|yet|though|although|instead|otherwise|unless|until|except|only|not)\b/iu;
// "It recharges", "The dash covers 8 metres" and "cannot be summoned from inside it" speak of the thing before them.
const REFERS_BACK = /^(?:it|its|this|that|these|those|they|their|he|she|his|her|both|the|such)\b|\b(?:of|in|inside|on|with|from|for|to|by|into|through|during|after|before|under|against|without) (?:it|them|this|that)\b/iu;
/** A row of a table with its fields. */
const isRow = (text: string) => /^[^:;]+: [^;]+;/u.test(text);
/**
 * Sentences in page order with what tells whose they are. A line that introduces
 * others counts for all of them. The sentence before counts only where the next
 * one refers back, and one row of a table never speaks of the row before it. The
 * title can name several things, so it counts only on a page without sections.
 */
export function gamingPremiseSentences(sentences: readonly string[], headings: readonly string[], titles: readonly string[] = []): GamingPremiseSentence[] {
  return sentences.map((text, at) => {
    const next = sentences[at + 1];
    const refers = !isRow(text) && REFERS_BACK.test(text);
    return { text, before: sentences.slice(0, at).reverse().filter(other => /[:：]$/u.test(other) || refers && !isRow(other)), above: headings.length ? headings : titles,
      ...(next !== undefined && (TAKES_BACK.test(next) || gamingReportsChange(next) && gamingBlockDependsOn(text, next)) ? { limited: true } : {}) };
  });
}

/** The thing that a judgement is about, and what it is compared with. The second one can be empty. */
export type GamingOptions = readonly [choice: string, over: string];

const list = (words: string) => new Set(words.split(' '));
// Closed classes of English. None of them names a thing or an effect of a game.
const SKIPPED = list('a an the is are be been being do does has have get gets');
const NEGATORS = list('not no never without nor neither none nothing');
const POINTERS = list('it this that these those they he she');
const PERSONS = list('i you we me my your our us');
const PREPOSITIONS = list('of to in on at by for from with into as than about over instead rather against under between out up down off away back');
const JOINTS = list('because since so while whereas and but although though yet then also plus which that who or');
const MODALS = list('can will would should could');
const PRAISE = list('better best good right fit fits fitting suit suits suitable safe safer safest simple simpler simplest easy easier easiest useful helpful worth sensible');
const JUDGEMENT = new Set([...PRAISE, ...list('well fine more most less least enough here too still just first take choose pick use start begin stay go keep play drop leave skip avoid swap prefer '
  + 'recommend suggest advise treat choice option answer reason judgement advice one both either why how what where')]);
const WEIGHING = list('matter matters count counts weigh weighs');
const MORE = list('more higher greater larger bigger longer');
const LESS = list('less fewer lower smaller shorter');
const MOST = list('most highest greatest largest biggest longest');
const LEAST = list('least fewest lowest smallest shortest');
const AUXILIARIES = list('is are was were be has have had do does did can will would should could must may might');
/** What a sentence says with one of these holds only sometimes, held once, or is what somebody says. */
const HEDGES = list('can may might could would should must sometimes often usually probably maybe perhaps seems seem reportedly allegedly claim claims say says said believe believes '
  + 'rumor rumour was were had used formerly almost nearly');
const CONDITIONS = list('if when whenever while unless until once only except during after before');
/** "While the shield is active" says no more than that the shield is used. */
const IN_USE = list('active on up running use used using activate activated cast casting wear wearing worn equip equipped hold holding inside in you with');
const QUANTITIES = list('twice double doubles doubled triple triples tripled quarter dozen dozens hundred hundreds thousand thousands');
const NUMBERS: Readonly<Record<string, string>> = { half: '#50%', two: '#2', three: '#3', four: '#4', five: '#5', six: '#6', seven: '#7', eight: '#8', nine: '#9', ten: '#10', eleven: '#11', twelve: '#12' };
const isMark = (word: string | undefined) => word !== undefined && /^[.,;:!?()…–—]$/u.test(word);
const isStop = (word: string | undefined) => word !== ',' && isMark(word);
const isNumber = (word: string | undefined) => word?.startsWith('#') === true;
const isOption = (word: string | undefined) => word === '§0' || word === '§1';
const isWord = (word: string | undefined): word is string => word !== undefined && /^\p{L}/u.test(word);

const parsed = new Map<string, readonly string[]>();
/** The words, numbers and marks of a text. A number begins with "#", and "half" is 50%. "~" stands behind the owner of a thing: "the fiend ~ health". */
function parse(text: string): readonly string[] {
  let words = parsed.get(text);
  if (words) return words;
  words = (text.normalize('NFKC').toLowerCase().replace(/[’‘]/gu, "'").replace(/\bcan(?:'t|not)\b/gu, 'can not').replace(/\bwon't\b/gu, 'will not').replace(/n't\b/gu, ' not')
    .replace(/\b(it|that|this|he|she|what|there|here)'s\b/gu, '$1 is').replace(/(?<=\p{L})'s\b|(?<=\p{L}s)'(?= \p{L})/gu, ' ~ ').replace(/'/gu, ' ')
    .replace(/(\d),(?=\d{3}\b)/gu, '$1').replace(/\s*(?:%|\bper ?cent\b)/gu, '% ').replace(/(?<=\p{L})-(?=\p{L})/gu, ' ')
    .match(/\d+(?:\.\d+)?%?|\p{L}+|[.,;:!?()…–—~]/gu) ?? []).map(word => NUMBERS[word] ?? (/^\d/u.test(word) ? '#' + word : word));
  if (parsed.size > 4_000) parsed.clear();
  parsed.set(text, words);
  return words;
}
const wordsOf = (text: string) => parse(text).filter(word => word !== '~');
const stem = (word: string) => { const short = word.length > 4 ? word.replace(/(?:ing|ed|es|s)$/u, '') : word.replace(/(?<=^\p{L}{3})s$/u, ''); return short.length < 3 ? word : short; };
/** The same word in any of its forms. */
const same = (left: string | undefined, right: string | undefined) => left === right || isWord(left) && isWord(right) && (stem(left) === stem(right) || gamingSameWord(left, right));
/** A word that says something: none of the closed classes above. */
const speaks = (word: string | undefined): word is string => isWord(word) && ![SKIPPED, NEGATORS, POINTERS, PERSONS, PREPOSITIONS, JOINTS, MODALS].some(words => words.has(word));
const shares = (left: readonly string[], right: readonly string[]) => left.some(word => right.some(other => same(word, other)));

const nameWords = (name: string) => wordsOf(name).filter((word, at) => !isMark(word) && !(at === 0 && ['a', 'an', 'the'].includes(word)));
const standsAt = (text: readonly string[], at: number, name: readonly string[]) => name.length > 0 && name.every((word, index) => text[at + index] !== undefined && same(text[at + index], word));

/** Whether a text holds a name as it is written, in any form of its words. "The power of blood" does not name "Blood Is Power". */
export function gamingNamesThing(text: string, name: string): boolean {
  const [words, wanted] = [wordsOf(text), nameWords(name)];
  return words.some((_word, at) => standsAt(words, at, wanted));
}

/** The words of a text with its options as single words, "§0" and "§1". Of "Lance build" and "Mender build", "Lance" alone names the first. */
function markOptions(text: string, options: GamingOptions): string[] {
  const names = options.map(nameWords);
  const [choice, over] = names;
  const kind = choice.length > 1 && over.length > 1 && same(choice.at(-1), over.at(-1));
  const forms = names.flatMap((name, index) => [{ name, index }, ...(kind ? [{ name: name.slice(0, -1), index }] : [])]).filter(({ name }) => name.length)
    .sort((left, right) => right.name.length - left.name.length);
  const words = wordsOf(text);
  const marked: string[] = [];
  for (let at = 0; at < words.length;) {
    // "Gate Shield II" is another shield.
    const found = forms.find(({ name }) => standsAt(words, at, name) && !/^(?:i{2,3}|iv|vi{1,3}|ix)$/u.test(words[at + name.length] ?? ''));
    marked.push(found ? '§' + found.index : words[at]);
    at += found ? found.name.length : 1;
  }
  return marked;
}

/** Whose things a text speaks of: "your health", "the fiend's health", "the health of the fiend". */
function possessionsOf(text: string): Array<{ thing: string; owner: string }> {
  const words = parse(text);
  return words.flatMap((word, at) => word === '~' && speaks(words[at + 1]) && isWord(words[at - 1]) ? [{ thing: words[at + 1], owner: words[at - 1] }]
    : (word === 'your' || word === 'my') && speaks(words[at + 1]) && words[at + 2] !== '~' ? [{ thing: words[at + 1], owner: 'you' }]
      : word === 'of' && speaks(words[at - 1]) && ['the', 'a', 'an', 'your'].includes(words[at + 1]) && speaks(words[at + 2]) ? [{ thing: words[at - 1], owner: words[at + 2] }] : []);
}

const NAME = /\p{Lu}[\p{L}\p{N}'’-]+(?: (?:(?:of|the|in|to) ){0,2}\p{Lu}[\p{L}\p{N}'’-]+)*/gu;
const OTHER = 'other';
/** The name that a sentence begins with: "The Mirror Shield blocks it." A single capitalised word at the beginning can be any word. */
function leadingName(text: string): string | undefined {
  const [, article, rest] = /^((?:the|an?|each|every|your|my|another)\s+)?(.*)$/isu.exec(text)!;
  const name = [...rest.matchAll(NAME)].find(({ index }) => index === 0)?.[0];
  const first = name?.split(' ')[0].toLowerCase();
  return first && (article || name!.includes(' ')) && speaks(first) && !JUDGEMENT.has(first) ? name : undefined;
}
/** Whether a name is none of the options. "The Ward" can be the Frost Ward, and the Mirror Shield is not the Reed Shield. */
const isAnother = (name: string | undefined, options: GamingOptions) => name !== undefined
  && !options.some(option => { const words = nameWords(option); return words.length > 0 && nameWords(name).every(word => words.some(other => same(word, other))); });
// "Bulwark, Drifter and Mender" is a heading for all of them.
const LISTS_NAMES = /\p{Lu}[\p{L}\p{N}'’-]*(?:,| and| or| vs\.?| versus| &| \/)+ (?:the )?\p{Lu}/u;

/**
 * Whose a sentence is: an option, another thing that it names, or unknown. A row
 * is about what stands in its first field. Where that is no option, the row holds
 * for this field only, such as one level of the shield above the table.
 */
function ownerOf({ text, before, above }: GamingPremiseSentence, options: GamingOptions): { owner?: string; partly?: boolean } {
  const named = (place: string) => [...new Set(markOptions(place, options).filter(isOption))];
  const only = (found: readonly string[]) => found.length === 1 ? found[0] : undefined;
  const row = isRow(text);
  const key = row ? /^[^:;]+: ([^;]+);/u.exec(text)![1] : undefined;
  const own = named(text);
  const another = isAnother(key === undefined ? leadingName(text) : /^\p{Lu}/u.test(key) ? key : undefined, options);
  if (own.length) return key === undefined ? { owner: another ? undefined : only(own) } : { owner: only(own), partly: markOptions(key, options).some(word => isWord(word) || isNumber(word)) || !named(key).length };
  if (another) return { owner: OTHER };
  for (const place of before) {
    const found = named(place);
    if (found.length) return { owner: only(found), partly: row };
    if (isAnother(leadingName(place), options)) return { owner: OTHER };
  }
  for (const place of above) {
    const found = named(place);
    if (found.length) return { owner: LISTS_NAMES.test(place) ? undefined : only(found), partly: row };
    if (isAnother(leadingName(place), options)) return {};
  }
  return {};
}

interface Premise {
  words: readonly string[];
  /** The option that the sentence is about, or `other` for a thing that is none of them. */
  owner?: string;
  limited: boolean;
  /** "The Frost Ward is a defensive module" says what kind of thing it is, and nothing that could decide for or against it. */
  classifies: boolean;
  possessions: ReturnType<typeof possessionsOf>;
}
function readPremise(sentence: GamingPremiseSentence, options: GamingOptions): Premise {
  const { text, limited } = sentence;
  const { owner, partly } = ownerOf(sentence, options);
  const all = markOptions(text, options).filter((word, at, words) => at > 0 || !['the', 'a', 'an'].includes(word) || !isOption(words[1]));
  let subject = isAnother(leadingName(text), options) ? OTHER : owner;
  const words = all.filter((word, at) => !SKIPPED.has(word) && !(word === 'can' && NEGATORS.has(all[at + 1]))).map((word, at, read) => {
    if (isOption(word)) subject = word;
    // "It does not break stuns." and ", so it clears groups": the pronoun is the thing that the sentence is about.
    return subject && ['it', 'this', 'they'].includes(word) && (at === 0 || JOINTS.has(read[at - 1]) || isMark(read[at - 1])) ? subject : word;
  });
  return { words, owner, limited: limited === true || partly === true || all.includes('?'), possessions: possessionsOf(text),
    classifies: isOption(all[0]) && ['is', 'are'].includes(all[1]) && ['a', 'an', 'the', 'one'].includes(all[2]) && !all.includes('only') };
}

type Verdict = 'stated' | 'contradicted' | 'open' | 'neutral';

/** The words of a clause without its denials, and before which of them a denial stands. "Breaks stuns and does not slow you" is another claim than "does not break stuns and slows you". */
interface Claim { words: readonly string[]; denied: ReadonlySet<number> }
const toggle = (places: Set<number>, at: number) => { if (!places.delete(at)) places.add(at); };
function claimOf(clause: readonly string[]): Claim {
  const denied = new Set<number>();
  const words: string[] = [];
  for (const word of clause) if (NEGATORS.has(word)) toggle(denied, words.length); else words.push(word);
  return { words, denied };
}
const sameDenials = (left: ReadonlySet<number>, right: ReadonlySet<number>) => left.size === right.size && [...left].every(at => right.has(at));

/** Where the words of a clause stand together in a sentence, with the denials between them. "Gives you health" holds "gives health". */
function runAt(sentence: readonly string[], from: number, clause: readonly string[]): { end: number; denied: Set<number> } | undefined {
  let at = from;
  const denied = new Set<number>();
  for (const [index, word] of clause.entries()) {
    while (index > 0 && (NEGATORS.has(sentence[at]) || sentence[at] === 'you' && word !== 'you')) {
      if (NEGATORS.has(sentence[at])) toggle(denied, index);
      at++;
    }
    if (sentence[at] === undefined || !same(sentence[at], word)) return;
    at++;
  }
  return { end: at, denied };
}

/** Who does it. The run has to begin a clause: any other word before it would be its real subject. */
function subjectAt({ words, owner }: Premise, from: number): { subject?: string; denied: boolean; whole: boolean } {
  let at = from - 1;
  let denied = false;
  for (; at >= 0 && NEGATORS.has(words[at]); at--) denied = !denied;
  if (at < 0) return { subject: owner, denied, whole: true };
  if (isOption(words[at])) return { subject: words[at], denied, whole: true };
  if (!JOINTS.has(words[at]) && !isMark(words[at])) return { denied, whole: false };
  // "It breaks stuns and gives you swiftness": one subject for both, as long as no other clause stands between them.
  const before = words.slice(0, at);
  const named = Math.max(before.lastIndexOf('§0'), before.lastIndexOf('§1'));
  return named < 0 ? { subject: owner, denied, whole: !before.some(speaks) } : { subject: before[named], denied, whole: !before.slice(named).some(isMark) };
}

/** Whether a condition begins at this word. "Only the Bulwark blocks it" and "while the shield is active" set none for the thing itself. */
function setsCondition(words: readonly string[], at: number, subject: string | undefined): boolean {
  if (!CONDITIONS.has(words[at]) || words[at] === 'only' && (isOption(words[at + 1]) || isOption(words[at - 1]))) return false;
  const rest = words.slice(at + 1);
  const stop = rest.findIndex(isMark);
  const condition = stop < 0 ? rest : rest.slice(0, stop);
  return !(subject && condition.includes(subject) && condition.every(other => other === subject || IN_USE.has(other)));
}

/** Whether a sentence limits what one of its clauses says, in words that the clause does not hold. */
function limits({ words, limited }: Premise, from: number, end: number, subject: string | undefined): boolean {
  if (limited) return true;
  if (words[end] !== undefined && !isMark(words[end]) && !['and', 'but', 'so', 'because', 'instead', 'rather', 'which', 'then'].includes(words[end])) return true;
  return words.some((word, at) => {
    if (at >= from && at < end) return false;
    // "10 stacks of might" is no guess.
    if (HEDGES.has(word)) return !(word === 'might' && words[at - 1] === 'of') && Math.abs(at - (at < from ? from : end - 1)) <= 3;
    return setsCondition(words, at, subject);
  });
}

/** The amounts in a text with the words they count, or the label of their field. "One" is soft, because it can be a pronoun. */
function countsOf(words: readonly string[]): Array<{ value: string; near: string[]; soft: boolean }> {
  return words.flatMap((word, at) => {
    if (!isNumber(word) && word !== 'one') return [];
    const next = words.slice(at + 1, at + 6);
    const stop = next.findIndex(other => isMark(other) || isNumber(other) || JOINTS.has(other));
    const after = (stop < 0 ? next : next.slice(0, stop)).filter(speaks).slice(0, 2);
    const field = words.slice(Math.max(words.lastIndexOf(';', at), words.lastIndexOf('.', at)) + 1, at);
    const label = field.includes(':') ? field.slice(0, field.lastIndexOf(':')).filter(speaks) : [];
    const before = after.length || label.length ? [] : words.slice(Math.max(0, at - 6), at).filter(speaks).slice(-3);
    return [{ value: word === 'one' ? '#1' : word, near: [...after, ...label, ...before], soft: word === 'one' }];
  });
}

/** What a sentence denies, and of what. */
function denialsOf(premise: Premise): Array<{ subject?: string; words: string[] }> {
  return premise.words.flatMap((word, at) => {
    if (!NEGATORS.has(word)) return [];
    const rest = premise.words.slice(at + 1);
    const stop = rest.findIndex(other => isMark(other) || JOINTS.has(other));
    const words = (stop < 0 ? rest : rest.slice(0, stop)).filter(other => !NEGATORS.has(other));
    return words.some(speaks) ? [{ subject: subjectAt(premise, at).subject, words }] : [];
  });
}

/** Whether one clause of a sentence holds these words in their order and denies none of them. */
function holdsInOrder(sentence: readonly string[], claims: readonly string[]): boolean {
  let found = 0;
  for (const word of sentence) {
    if (found === claims.length || isMark(word) || NEGATORS.has(word)) break;
    if (same(word, claims[found])) found++; else if (!found) return false;
  }
  return found === claims.length;
}

interface Reading { premises: readonly Premise[]; accepted: readonly Premise[]; player: readonly string[] }

/** A clause that only weighs or values the options. It states nothing about the game. */
const isJudgement = (clause: readonly string[]) => clause.every(word => !isNumber(word) && (!speaks(word) || JUDGEMENT.has(word)));

/** "Armor matters more for you than the dash": a judgement on two things that the premises or the player speak of. */
function isWeighing(clause: readonly string[], { premises, player }: Reading): boolean {
  const verb = clause.findIndex(word => WEIGHING.has(word));
  const known = (side: readonly string[]) => {
    const thing = side.filter(word => speaks(word) && !JUDGEMENT.has(word));
    return !side.some(word => isNumber(word) || NEGATORS.has(word)) && (!thing.length
      || [...premises.map(({ words }) => words), player].some(words => words.some((_word, at) => runAt(words, at, thing))));
  };
  return verb >= 0 && known(clause.slice(0, verb)) && known(clause.slice(verb + 1));
}

/**
 * What the amounts of the premises say about a comparison: "The Bulwark has more
 * armor", "its block is higher", "the most block". It is stated only where each
 * option has one amount of it and the clause says nothing else. Without a second
 * option, it is wrong if no other amount makes it true.
 */
function compareAmounts(clause: readonly string[], subject: string, { premises }: Reading): Verdict {
  const kinds = [MORE, LESS, MOST, LEAST];
  const at = clause.findIndex(word => kinds.some(words => words.has(word)));
  if (at < 0 || clause.some(word => NEGATORS.has(word) || CONDITIONS.has(word) || HEDGES.has(word) || MODALS.has(word) || WEIGHING.has(word))) return 'open';
  const than = clause.indexOf('than');
  const says = (word: string) => speaks(word) && !JUDGEMENT.has(word) && !kinds.some(words => words.has(word));
  const side = clause.slice(0, than < 0 ? undefined : than);
  // "A shorter turn time", "more block keeps you alive", "blocks more": the thing that is counted stands behind the comparison, else before it.
  const behind = side.slice(at + 1);
  const stop = behind.findIndex(word => !says(word));
  const run = stop < 0 ? behind : behind.slice(0, stop);
  const measures = run.length ? run.map((_word, index) => run.slice(0, run.length - index)) : side.slice(0, at).filter(says).slice(-1).map(word => [word]);
  const counted = (measure: readonly string[]) => premises.filter(({ limited }) => !limited).flatMap(({ words, owner }) => countsOf(words).filter(({ near }) => measure.every(word => near.some(other => same(word, other))))
    .map(({ value }) => ({ owner, value: value.endsWith('%') ? NaN : Number(value.slice(1)) })));
  const measure = measures.find(words => counted(words).length);
  if (!measure) return 'open';
  const amounts = counted(measure);
  const amount = (option: string) => { const values = [...new Set(amounts.filter(({ owner }) => owner === option).map(({ value }) => value))]; return values.length === 1 ? values[0] : NaN; };
  const own = amount(subject);
  const rises = MORE.has(clause[at]) || MOST.has(clause[at]);
  const holds = (other: number) => rises ? own > other : own < other;
  if (Number.isNaN(own)) return 'open';
  if (MOST.has(clause[at]) || LEAST.has(clause[at])) return amounts.some(({ owner, value }) => owner !== subject && !Number.isNaN(value) && !holds(value) && value !== own) ? 'contradicted' : 'open';
  const other = amount(subject === '§0' ? '§1' : '§0');
  if (Number.isNaN(other)) {
    const others = amounts.filter(({ owner, value }) => owner !== subject && !Number.isNaN(value));
    return than < 0 && others.length > 0 && !others.some(({ value }) => holds(value)) ? 'contradicted' : 'open';
  }
  return !holds(other) ? 'contradicted' : side.filter(says).length === measure.length ? 'stated' : 'open';
}

/**
 * Whether a clause gives the verb of a sentence another object: "heals the
 * fiend" where the page says "sacrifices the fiend's health to heal you", or
 * "puts bleeding on enemies" where it says "on you".
 */
function changesObject(claims: readonly string[], subject: string, accepted: readonly Premise[]): boolean {
  const isRole = (word: string | undefined) => word !== undefined && (PERSONS.has(word) || speaks(word));
  return speaks(claims[0]) && accepted.some(premise => (premise.owner === subject || premise.words.includes(subject)) && premise.words.some((_word, from) => {
    let shared = 0;
    while (shared < claims.length && runAt(premise.words, from, claims.slice(0, shared + 1))) shared++;
    if (!shared || shared === claims.length) return false;
    let at = runAt(premise.words, from, claims.slice(0, shared))!.end;
    // "Sacrifices 50% of your health" is about the health.
    while (isNumber(premise.words[at]) || premise.words[at] === 'of') at++;
    const there = premise.words[at];
    const here = claims[shared] === 'your' ? claims[shared + 1] : claims[shared];
    // "One hit" beside "one heavy hit" and the passive "skills are locked" beside "locks skills" name the same object.
    if (!isRole(there) || !isRole(here) || premise.words.slice(at, at + 3).some(word => same(word, here)) || same(premise.words[from - 1], here)) return false;
    return PERSONS.has(there) || PERSONS.has(claims[shared]) || shared === 1 && premise.words.some(word => same(word, here));
  }));
}

/** Whether a clause names who does it: "you cannot sprint", "heavy hits are common". "Blocks one hit" leaves it out. */
function hasSubject(clause: readonly string[]): boolean {
  const at = clause.findIndex(word => AUXILIARIES.has(word));
  return ['you', 'we', 'i'].includes(clause[0]) || at > 0 && at < 4 && clause.slice(0, at).every(word => speaks(word) || ['your', 'my'].includes(word));
}

/** Whether the premises state one clause. If it speaks of an option, that one stands first. `implied` is the one that a clause without a subject belongs to. */
function readClause(clause: readonly string[], reading: Reading, implied = '§0'): Verdict {
  const { premises, accepted, player } = reading;
  const subject = isOption(clause[0]) ? clause[0] : undefined;
  const left = !subject && !hasSubject(clause);
  const rest = clause.slice(subject ? 1 : 0);
  const denied = rest.filter(word => NEGATORS.has(word)).length % 2 === 1;
  const claims = rest.filter(word => !NEGATORS.has(word) && !SKIPPED.has(word) && !(MODALS.has(word) && word !== 'can'));
  if (!claims.length) return 'neutral';
  // The player's own words, said back: "you panic a lot".
  const own = claims.map(word => ({ you: 'i', your: 'my' })[word] ?? word);
  if (!subject && !denied && own.some(speaks) && player.some((_word, at) => runAt(player, at, own))) return 'neutral';
  // "The Bulwark has 140 armor" beside the field "Armor: 140".
  const things = claims.filter(word => !PREPOSITIONS.has(word));
  if ((subject || left) && !denied && things.some(isNumber) && premises.some(({ words, owner, limited }) => !limited && owner === (subject ?? implied) && words.includes(':')
    && words.join(' ').split(' ; ').some(field => things.every(word => field.split(' ').some(other => same(word, other)))))) return 'stated';
  const spoken = rest.filter(word => !SKIPPED.has(word) && !(MODALS.has(word) && word !== 'can'));
  const variants = [spoken, ...(claims.includes('can') ? [spoken.filter(word => word !== 'can')] : [])].map(claimOf);
  const find = (among: readonly Premise[]) => among.flatMap(premise => variants.flatMap(said => premise.words.flatMap((_word, from) => {
    const run = runAt(premise.words, from, said.words);
    const place = run && subjectAt(premise, from);
    if (!place?.whole) return [];
    if (place.denied) toggle(run!.denied, 0);
    return [{ premise, from, end: run!.end, subject: place.subject, agrees: sameDenials(run!.denied, said.denied) }];
  })));
  const ofSubject = (run: { subject?: string }) => subject ? run.subject === subject : !left || run.subject === implied;
  const everywhere = find(accepted);
  // What denies the general denies the special: "does not block hits" leaves no two hits, and "needs the iron key" leaves no "needs no key".
  const deniesMore = (among: readonly Premise[]) => subject !== undefined && among.some(premise => !premise.limited && !premise.words.some(word => CONDITIONS.has(word))
    && denialsOf(premise).some(item => item.subject === subject && claims.some((_word, from) => holdsInOrder(claims.slice(from), item.words))));
  // A denial proves one clause of its own: "does not block two hits". Whatever is joined to it needs a proof too.
  const onlyDenies = denied && NEGATORS.has(spoken[0]) && !spoken.some(word => JOINTS.has(word) || isMark(word) || isOption(word));
  const refuted = everywhere.some(run => ofSubject(run) && !run.agrees) || (denied ? claims.some(speaks) && accepted.some(premise => premise.words.some((_word, from) => {
    const place = subjectAt(premise, from);
    return place.whole && !place.denied && ofSubject(place) && holdsInOrder(premise.words.slice(from), claims);
  })) : deniesMore(accepted));
  if (find(premises).some(run => ofSubject(run) && run.agrees && !limits(run.premise, run.from, run.end, run.subject)) || onlyDenies && deniesMore(premises)) return refuted ? 'open' : 'stated';
  // The page denies it, or says it of the other option.
  if (refuted || (subject || left && implied === '§0') && everywhere.some(run => isOption(run.subject) && run.subject !== (subject ?? implied) && run.agrees)) return 'contradicted';
  if (!subject) {
    // "More block keeps you alive" speaks for the choice, or against what it is preferred to.
    const about = [...new Set(clause.filter(isOption))];
    return about.length < 2 && compareAmounts(clause, about[0] ?? implied, reading) === 'contradicted' ? 'contradicted' : 'open';
  }
  const compared = compareAmounts(rest, subject, reading);
  return compared !== 'open' ? compared : changesObject(claims, subject, accepted) ? 'contradicted' : 'open';
}

export interface GamingReasonInput {
  options: GamingOptions;
  stance: 'for' | 'against';
  /** The player's own words that the judgement rests on. */
  player: string;
  /** Everything in which a name can stand: the premises with their headings, the player's request and the game. */
  known: string;
}

/**
 * What accepted sentences say about a reason in a model's words.
 *
 * - `stated`: every clause stands in one premise sentence, with its subject, its
 *   numbers, its denial and its conditions, or it only weighs and values.
 * - `contradicted`: a number, a name, a denial, an object or an owner is another
 *   one than the pages give.
 * - `open`: neither. No comparison of words can prove a free paraphrase.
 *
 * `usesFact` says whether the reason touches a premise at all, beyond the names
 * of its options and the kind of thing they are.
 */
export function checkGamingReason(reason: string, { options, stance, player, known }: GamingReasonInput, premises: readonly GamingPremiseSentence[],
  accepted: readonly GamingPremiseSentence[] = premises): { verdict: 'stated' | 'contradicted' | 'open'; usesFact: boolean } {
  const reading: Reading = { premises: premises.map(item => readPremise(item, options)), accepted: accepted.map(item => readPremise(item, options)),
    player: wordsOf(player).filter(word => !SKIPPED.has(word) && word !== 'am') };
  const marked = markOptions(reason, options);
  const facts = reading.premises.filter(({ classifies }) => !classifies).flatMap(({ words }) => words.filter(speaks));
  const usesFact = marked.some(word => speaks(word) && !['better', 'best', 'good', 'player', 'players', 'one'].includes(word) && facts.some(fact => same(word, fact)));
  const wrong = { verdict: 'contradicted' as const, usesFact };
  // A name in the middle of a sentence that nobody wrote, or an amount in words.
  const written = wordsOf([known, ...options].join(' '));
  if ([...reason.matchAll(/(?<=[\p{L}\p{N},;'’”")] )\p{Lu}[\p{L}\p{N}'’-]+/gu)].some(([name]) => wordsOf(name).some(word => speaks(word) && !written.some(other => same(word, other))))
    || marked.some(word => QUANTITIES.has(word) && !facts.some(fact => same(word, fact)))) return wrong;
  // "Your health" where the page speaks of the health of another one.
  if (possessionsOf(reason).some(({ thing, owner }) => {
    const others = reading.accepted.filter(({ words }) => marked.some(word => speaks(word) && !same(word, thing) && words.some(other => same(word, other))))
      .flatMap(({ possessions }) => possessions).filter(item => same(item.thing, thing));
    return others.length > 0 && others.every(item => !same(item.owner, owner));
  })) return wrong;

  // A part begins at every full mark, and at a comma or a joining word before a new subject.
  const begins = (at: number) => isOption(marked[at]) || marked[at] === 'which' || [POINTERS, PERSONS].some(words => words.has(marked[at])) || ['a', 'an', 'the'].includes(marked[at]);
  const cuts = [0, ...marked.flatMap((word, at) => isStop(word) || at > 0 && (word === ',' || JOINTS.has(word)) && (begins(at + 1) || JOINTS.has(marked[at + 1]) && begins(at + 2)) ? [at] : []), marked.length];
  const partOf = (from: number, end: number) => {
    const words = marked.slice(from, end);
    while (words.length && (isMark(words[0]) || JOINTS.has(words[0]) && !(POINTERS.has(words[0]) && words.length > 1 && !isOption(words[1]) && !POINTERS.has(words[1]) && !PERSONS.has(words[1])))) words.shift();
    while (isMark(words.at(-1))) words.pop();
    while (['a', 'an', 'the'].includes(words[0])) words.shift();
    // "It" is the option that was named last.
    return POINTERS.has(words[0]) ? [marked.slice(0, from + 1).filter(isOption).at(-1) ?? '§0', ...words.slice(1)] : words;
  };
  const compares = marked.includes('§0') && marked.includes('§1');
  let said: string[] = [];
  const read = (from: number, end: number): Verdict => {
    const part = partOf(from, end);
    if (!part.length) return 'neutral';
    const option = isOption(part[0]);
    // "..., and the Drifter does not" denies what was said before.
    if (option && said.length && part.some(word => NEGATORS.has(word)) && part.slice(1).every(word => [SKIPPED, NEGATORS, MODALS].some(words => words.has(word)))) return readClause([part[0], 'not', ...said], reading);
    if (isJudgement(part)) {
      // Praise of the option that the judgement speaks against would turn it round. Where both are named, "it" can be either.
      const praises = option && (!compares || isOption(marked[from]) || isOption(marked[from + 1]) || isOption(marked[from + 2])) && !part.includes('than') && part.filter(isOption).length === 1 && part.some(word => PRAISE.has(word));
      return praises && (part.some(word => NEGATORS.has(word)) === (part[0] === '§0')) === (stance === 'for') ? 'contradicted' : 'neutral';
    }
    if (isWeighing(part, reading)) return 'neutral';
    if (option) said = part.slice(1).filter(word => !NEGATORS.has(word) && !SKIPPED.has(word));
    return readClause(part, reading, marked.slice(0, from).filter(isOption).at(-1));
  };
  // Read as much as possible as one clause, because a condition belongs to what it limits.
  const reached: Array<'stated' | 'neutral' | undefined> = ['neutral'];
  for (let end = 1; end < cuts.length; end++) for (let from = end - 1; from >= 0 && !marked.slice(cuts[from] + 1, cuts[end]).some(isStop); from--) {
    const verdict = reached[from] && read(cuts[from], cuts[end]);
    if ((verdict === 'stated' || verdict === 'neutral') && reached[end] !== 'stated') reached[end] = verdict === 'stated' ? verdict : reached[from];
  }
  const whole = reached[cuts.length - 1];
  const parts = cuts.slice(1).map((end, at) => [cuts[at], end] as const);
  // Every amount needs a sentence that counts the same thing for the same option.
  if (parts.some(([from, end]) => {
    const part = partOf(from, end);
    return countsOf(part).some(({ value, near, soft }) => {
      if (reading.player.includes(value)) return false;
      const counts = reading.accepted.flatMap(({ words, owner }) => countsOf(words).filter(count => !near.length || shares(count.near, near)).map(count => ({ value: count.value, owner })));
      const right = counts.filter(count => count.value === value);
      return !(soft && !counts.length) && (!right.length || isOption(part[0]) && right.every(({ owner }) => owner !== undefined && owner !== part[0]));
    });
  })) return wrong;
  // Where a part cannot be proven, the others can still show an error.
  if (!whole) return parts.some(([from, end]) => read(from, end) === 'contradicted') ? wrong : { verdict: 'open', usesFact };
  return { verdict: 'stated', usesFact: usesFact || whole === 'stated' };
}

/** Two premises that say opposite things about two options: one breaks stuns, and the other does not. */
function oppositePremises(premises: readonly Premise[]): Premise[] {
  const read = premises.filter(({ owner, limited, classifies }) => isOption(owner) && !limited && !classifies);
  for (const denial of read) for (const { words: denied } of denialsOf(denial)) {
    const other = read.find(premise => premise.owner !== denial.owner && premise.words.some((_word, from) => holdsInOrder(premise.words.slice(from), denied) && !subjectAt(premise, from).denied));
    if (other) return [other, denial];
  }
  return [];
}

/**
 * Whether premises bear on a choice although the reason names none of their
 * facts: one of them speaks of what the player asks for, or they say opposite
 * things about the two options. What a premise denies does not speak for a choice.
 */
export function gamingPremisesBearOn(player: string, stance: 'for' | 'against', options: GamingOptions, premises: readonly GamingPremiseSentence[]): boolean {
  const wanted = markOptions(player, options).filter(word => speaks(word) && !JUDGEMENT.has(word));
  const read = premises.map(item => readPremise(item, options));
  return oppositePremises(read).length > 0 || read.some(({ words, owner, classifies }) => !classifies && isOption(owner)
    && !(stance === 'for' && owner === '§0' && words.some(word => NEGATORS.has(word))) && shares(words.filter(speaks), wanted));
}

// "From inside it" and "from there" say where, and not what.
const PLACES = list('inside outside there here within');
const INSIDE = list('in inside within');
const ORDER = list('first then next later last');

/** The things that a text names. The first word of a sentence is capitalised whatever it is: "For the Tower Ward" names the ward. */
export function gamingNamesIn(text: string): string[] {
  return [...new Set([...text.matchAll(NAME)].flatMap(({ 0: name, index }) => {
    if (!/(?:^|[.!?:]\s*|\n(?:- )?)$/u.test(text.slice(0, index))) return [name];
    const [first] = name.split(' ');
    if (first === name) return [];
    return speaks(first.toLowerCase()) ? [name] : [name.slice(first.length + 1).replace(/^(?:(?:of|the|in|to) )+/u, '')];
  }))];
}

/**
 * Whether a sentence of a page shows by its words that a statement is wrong. It
 * speaks of a thing that the statement names, and either denies in one clause
 * what the statement says of it, with the same verb and object, or gives another
 * amount of the same, which no accepted sentence gives as the statement does.
 * A statement with a condition or an order of steps can mean another case. No
 * verdict is given on it.
 */
export function gamingSentenceRefutes(statement: string, sentence: GamingPremiseSentence, accepted: readonly GamingPremiseSentence[]): boolean {
  return gamingNamesIn(statement).some(name => {
    const options: GamingOptions = [name, ''];
    const premise = readPremise(sentence, options);
    if (premise.owner !== '§0' || premise.limited || premise.words.some((_word, at) => setsCondition(premise.words, at, '§0'))) return false;
    const said = markOptions(statement, options).filter(word => !SKIPPED.has(word));
    if (said.some(word => NEGATORS.has(word) || CONDITIONS.has(word) || ORDER.has(word))) return false;
    const begins = said.indexOf('§0');
    const later = said.slice(begins + 1);
    const denies = premise.words.some((word, at) => {
      if (!NEGATORS.has(word)) return false;
      const bound = (other: string) => isMark(other) || JOINTS.has(other);
      const from = premise.words.slice(0, at).reduce((last, other, index) => bound(other) ? index + 1 : last, 0);
      const stop = premise.words.findIndex((other, index) => index > at && bound(other));
      const clause = premise.words.slice(from, stop < 0 ? undefined : stop);
      const denied = clause.filter(other => speaks(other) && !PLACES.has(other));
      const verb = premise.words.slice(at + 1).find(speaks);
      const inside = clause.some((other, index) => INSIDE.has(other) && ['§0', 'it'].includes(clause[index + 1]));
      // "Keep summoning minions" claims what "minions cannot be summoned" denies. "The minion summons are locked" does not.
      const claims = (words: readonly string[], ends: (rest: readonly string[]) => boolean) => denied.every(other => words.some(own => same(other, own))) && words.some((own, index) => same(own, verb)
        && words.slice(index + 1, index + 4).some((next, step) => denied.some(other => !same(other, verb) && same(other, next)) && ends(words.slice(index + step + 2))));
      return denied.length > 1 && clause.filter(other => NEGATORS.has(other)).length === 1 && (claims(later, () => true)
        // "I summon minions from inside it": the place stands right behind, because "I summon minions for the fight in it" can mean before.
        || inside && claims(said.slice(0, begins + 1), rest => { const place = rest[0] === 'from' ? rest.slice(1) : rest; return INSIDE.has(place[0]) && place[1] === '§0'; }));
    });
    if (denies) return true;
    // "At the harbour" and "at the mill" can both have a price.
    const elsewhere = said.some((word, at) => ['at', 'in', 'on', 'during', 'against', 'near', 'from', 'with'].includes(word) && speaks(said[at + 1]) && !premise.words.some(other => same(other, said[at + 1])));
    const counts = countsOf(said).filter(({ soft }) => !soft);
    // A sentence that names nothing can give the amount for the same thing.
    const readAll = () => accepted.map(item => ({ ...readPremise(item, options), names: gamingNamesIn(item.text).length })).filter(({ owner, names }) => owner === '§0' || owner === undefined && !names);
    return !elsewhere && counts.length === 1 && counts.some(({ value, near }) => {
      const other = countsOf(premise.words).filter(count => !count.soft && shares(count.near, near));
      const more = said.filter(word => speaks(word) && !near.some(own => same(word, own)) && premise.words.some(own => same(word, own)));
      return other.length === 1 && other[0].value !== value && more.length > 0
        && !readAll().some(({ words }) => countsOf(words).some(count => count.value === value && shares(count.near, near)));
    });
  });
}

/**
 * The words of the premises that a judgement turns on, one sentence for each
 * option: what they say opposite things about, else what shares most words with
 * the reason and with what the player asks for. Of a table row, only its fields.
 */
export function gamingDecidingWords(said: string, options: GamingOptions, premises: readonly GamingPremiseSentence[]): Array<{ option: string; text: string }> {
  const wanted = markOptions(said, options).filter(word => isNumber(word) || speaks(word) && !['better', 'best', 'good', 'player', 'players'].includes(word));
  const read = premises.map(item => ({ item, premise: readPremise(item, options) }));
  const opposite = oppositePremises(read.map(({ premise }) => premise));
  const score = (words: readonly string[]) => wanted.filter((word, at) => wanted.indexOf(word) === at && words.some(other => word === other || speaks(other) && same(word, other))).length;
  return options.flatMap((option, index) => {
    const own = option ? read.filter(({ premise }) => premise.owner === '§' + index && !premise.classifies) : [];
    const [best] = opposite.length ? own.filter(({ premise }) => opposite.includes(premise)) : own.filter(({ premise }) => score(premise.words) > 0)
      // Of two that share as much, the shorter one says it more directly.
      .sort((left, right) => score(right.premise.words) - score(left.premise.words) || left.premise.words.length - right.premise.words.length);
    if (!best) return [];
    // A row that is about something else than the option keeps its first field.
    const fields = isRow(best.item.text) ? best.item.text.split(/;\s*/u).filter((field, at) => score(wordsOf(field)) > 0 || at === 0 && best.premise.limited) : [];
    return [{ option, text: (fields.length ? fields.join('; ') : best.item.text).replace(/[.\s]+$/u, '') }];
  });
}
