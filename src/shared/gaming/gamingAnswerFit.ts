import { gamingFactKindsAgree, isGamingFactKind, type GamingFactKind } from './gamingFactKinds.js';
import { gamingRegistryLiteralPattern, resolveGamingRegistryGame } from './gamingGameRegistry.js';
import { gamingInstructs, gamingRestricts, gamingSameWord } from './gamingReadingPassages.js';
import { gamingFunctionWord, gamingNamesSideBySide, gamingQuestionSubject } from './gamingReadingQuestion.js';
import { gamingLexicalTokens, gamingSourceTopicTerms } from './gamingRetrievalPolicy.js';
import { gamingSameMeasure, gamingStatementTense, readGamingAmounts } from './gamingStatedAmounts.js';

/**
 * Whether chosen passages state what a part of a question asks.
 *
 * A right citation and the right game are not enough: a page can speak about the
 * asked thing and say nothing about what was asked of it. No rule about words can
 * settle that. So two stages have to agree on it: the reasoning stage copies the
 * words of the pages that answer the part, and the final stage, which sees only
 * passages, has to choose one that holds them. The server checks what it can
 * show: that the words stand there, that the passage is about the asked thing and
 * not about a sibling of it, and that it has an asked amount or duration, or tells
 * the player something where the question is how to do it.
 *
 * That two stages agree is still no proof: both can take the defence of a shield for the answer to where it is sold. So the
 * reasoning stage names the kind of fact that a part asks for, the final stage names the kind that its passages state, and
 * {@link gamingPartsShown} says for which parts the kinds agree or the words themselves show the answer. The others stay open.
 */
export interface GamingPartReading { quotes: readonly string[]; answered: 'fully' | 'partly' | 'not_stated'; /** The kind of fact that the part asks for. */ asks?: string }


export interface GamingAskedPart {
  /** The words of the player for it. */
  text: string;
  /** The named things that the part is about. A part that only says "it" takes them from an earlier one. */
  names: readonly string[];
  /** The part does not name them itself. */
  carried?: true;
  /** Described things without a name of their own, such as "the taxi missions". The words before the last one tell a thing from its siblings. */
  things: ReadonlyArray<readonly string[]>;
  /** Its other words. */
  asked: readonly string[];
  form?: 'amount' | 'span';
  /** What the player wants to know how to do: "perform" in "How do I perform a guard counter?" */
  action?: string;
  /** What a sentence shows that answers "where", "when", "why" or "how fast". */
  answer?: RegExp;
  materials?: boolean;
  /** The kinds of facts that its question word asks for. */
  kinds?: readonly GamingFactKind[];
}

/** A passage with everything that says what it is about. */
export interface GamingPassageView { text: string; heading: string; title: string; /** All text of its page. */ page: string }

// "Can't" leaves a "t" behind. A single digit is a number.
const words = (text: string) => gamingSourceTopicTerms(text).filter(word => !gamingFunctionWord(word) && (word.length > 1 || /\d/u.test(word)));
/** "Carries" is a form of "carry". */
const singular = (word: string) => word.replace(/ies$/u, 'y');
// "Mk.1" and "mk1" are the same. The second press has nothing to do with eight seconds.
const holds = (text: readonly string[], word: string) => text.some((other, at) => (word === 'second' || other === 'second' ? word === other : gamingSameWord(word, other) || singular(word) === singular(other)) || /\d/u.test(word) && other + (text[at + 1] ?? '') === word);
const holdsAll = (text: readonly string[], all: readonly string[]) => all.length > 0 && all.every(word => holds(text, word));

/** The request without the name of its game, and with "I" as an ordinary word. Both would read as names. */
function withoutGameName(text: string, game: string): string {
  const known = [game, ...(resolveGamingRegistryGame(game)?.aliases ?? [])].filter(Boolean);
  return known.sort((left, right) => right.length - left.length).reduce((rest, name) =>
    rest.replace(new RegExp(`(?<![\\p{L}\\p{N}])${gamingRegistryLiteralPattern(name)}(?![\\p{L}\\p{N}])`, 'giu'), '.'), text)
    .replace(/\bI(?=['’](?:m|ve|d|ll)\b|\b)/gu, 'i');
}

const DETERMINER = /^(?:the|an?|my|your|our|this|that|these|those)$/u;
// "How many endings are there?" refers to nothing.
const REFERS_BACK = /\b(?:its?|they|them|theirs?)\b|\bthere\b(?!\s+(?:is|are|was|were)\b)(?<!\b(?:is|are|was|were)\s+there)/iu;
const FORMS = {
  amount: /\bhow\s+(?:much|many|far)\b|\bwhat(?:['’]s|\s+(?:is|are|was|were))?\s+(?:the\s+)?(?:percentage|amount|number|price)s?\b|\bwhat\b[^,;?]*\bcosts?\b/iu,
  span: /\bhow\s+(?:long|often)\b/iu
} as const;
const NUMBER = String.raw`\d|\b(?:zero|half|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|(?:thir|four|fif|six|seven|eigh|nine)teen|(?:twen|thir|for|fif|six|seven|eigh|nine)ty|dozens?|hundreds?|thousands?|millions?|once|twice|double|triple|quarter|third|both|all|every|each|single|none|no|nothing|never|always|free|unlimited|infinite)\b`;
const SHOWS = {
  amount: new RegExp(NUMBER, 'iu'),
  span: new RegExp(String.raw`\d:\d\d|\b\p{L}+days?\b|(?:${NUMBER})[^.!?;]{0,24}?(?:\b|(?<=\d))(?:s|secs?|seconds?|m|mins?|minutes?|h|hrs?|hours?|d|days?|nights?|weeks?|months?|seasons?|years?|turns?|rounds?|times)\b|\b(?:once|twice|every|each|always|never|until|while|whenever|per|daily|weekly|permanent(?:ly)?|forever|instant(?:ly)?)\b`, 'iu')
} as const;

/** What a sentence shows that answers a question word. "The third seal opens the door." is about the seal and does not say where it is. */
const QUESTION_WORDS: ReadonlyArray<readonly [asks: RegExp, shows: RegExp]> = [
  [/\bwhere\b/iu, /\b(?:in|inside|into|at|on|under|below|beneath|above|over|near|by|beside|behind|between|from|through|around|across|along|outside|north|south|east|west|left|right)\b/iu],
  [/\bwhen\b|\bhours\b|\bwhat\s+(?:time|day)\b/iu, /\d|\b(?:when|after|before|until|during|once|while|if|then|as soon as|every|daily|always|never|at|morning|noon|evening|night|midnight|dawn|dusk|tide|spring|summer|autumn|winter)\b/iu],
  [/\bwhy\b/iu, /\b(?:because|since|so|due|as|cause\p{L}*|reason|thanks)\b/iu],
  [/\bhow\s+(?!(?:to|do|does|did|can|could|should|would|must|much|many|long|often|far|is|are|about|come)\b)\p{L}+\s+(?:is|are|was|were|do|does|can|will)\b/iu, new RegExp(NUMBER, 'iu')]];
/** "Which materials do I need?" can be answered without the word: "The raft is built from reeds and ropes." */
const ASKS_MATERIALS = /\b(?:ingredient|material|component)s?\b|\bwhat\b[^,;?]*\bto\s+(?:build|make|craft|cook|brew|forge)\b/iu;
const NAMES_MATERIALS = /\b(?:needs?|requires?|takes?|uses?|costs?|consists?|(?:made|built|crafted|cooked|brewed|forged)\s+(?:of|from|with|out))\b/iu;
/** Verbs that say nothing of what is asked: "What goes into the stew?", "What do I need for the raft?" */
const LIGHT = /^(?:go|goes|going|take|takes|need|needs|use|uses|happen|happens|make|makes|come|comes|work|works|good)$/u;
/** "Before I make another trip, what goes into the gauge?" does not ask about the trip. */
const LEADING_CLAUSE = /^\s*(?:before|after|when|while|if|once|since|because|as soon as)\b[^,?]*,\s*/iu;

/** "How do I perform a guard counter?" asks what to do. "How do I get the shield?" can also be answered by "The shield is sold at the harbor." */
const ASKS_WAY = /\bhow\s+(?:to|(?:do|does|did|can|could|should|would|must)\s+(?:i|you|we|one))\s+(?!(?:get|obtain|find|acquire|earn|unlock|buy|reach)\b)(\p{L}+)/iu;

/** Whether a text speaks to the player, begins a sentence or a clause as an instruction can, or holds the asked action. "A monk talks about the guard counter." does none of it. */
function tellsHow(text: string, action: string, names: readonly string[]): boolean {
  return holds(words(text), action) || /\byou\b/iu.test(text) || text.split(/\n+|(?<=[.!?,:;])\s+/u).some(clause => {
    const [first = ''] = gamingLexicalTokens(clause.replace(/^(?:so|and|but|then)\s+/iu, ''));
    return first !== '' && !gamingFunctionWord(first) && !/^(?:i|we|he|she|it|they)$/u.test(first) && !holds(names, first);
  });
}

const BEFORE_SUBJECT = /^(?:do|does|did|can|could|will|would|should|has|have|had)$/u;
/** The described things of a text: what follows "the", "a" or "my" up to the next small word. "Does the tin lantern burn" asks about the lantern, and "the warden's whistle" about the whistle of the warden. */
function describedThings(text: string): string[][] {
  return text.replace(/(?<=\p{L})['’]s\b/gu, '').split(/[^\p{L}\p{N}\s'’-]+/u).flatMap(piece => {
    const tokens = gamingLexicalTokens(piece);
    return tokens.flatMap((token, at) => {
      if (!DETERMINER.test(token)) return [];
      const rest = tokens.slice(at + 1, at + 5);
      const end = rest.findIndex(word => gamingFunctionWord(word) || DETERMINER.test(word));
      if (end >= 0) return [rest.slice(0, end)];
      return [rest.length > 1 && BEFORE_SUBJECT.test(tokens[at - 1] ?? '') && at + 1 + rest.length === tokens.length ? rest.slice(0, -1) : rest];
    });
  });
}

const LEADING_NAME = /^((?!(?:How|What|Which|Who|Where|When|Why|Do|Does|Did|Is|Are|Was|Were|Can|Could|Should|Would|Will|Tell|Show|Give|Explain)\b)\p{Lu}[\p{L}\p{N}'’-]+(?: (?:(?:of|the|and) ){0,2}\p{Lu}[\p{L}\p{N}'’-]+)+)/u;

/** "FFXIV", "BotW" and "Civ" stand for the game itself, also where no register knows it. */
function isShortForGame(name: string, game: string): boolean {
  const title = gamingLexicalTokens(game);
  const initials = title.map(word => /^(?:\d+|[ivx]+)$/u.test(word) ? word : word[0]);
  const short = gamingLexicalTokens(name).join('');
  return title.some((word, from) => short.length > 2 && word.startsWith(short) || title.some((_word, to) => to > from && initials.slice(from, to + 1).join('') === short));
}

/** "Recommend a layout" asks for the layout. */
const REQUEST = /^(?:recommend|suggest|explain|describe|list|compare|include|tell|show|give|name)$/u;
/** Small words that can be all that is asked: "what is behind it", "what is the last thing to do". "Before I go, what do I need?" asks for something else. */
const POSITION = /^(?:behind|beneath|beyond|under|below|above|inside|outside|beside|between|near|last|next|before|after)$/u;

/** What a question word asks for at the beginning of a part. "What happens when a friend faints" asks for no time. */
const OPENING_KINDS: ReadonlyArray<readonly [RegExp, readonly GamingFactKind[]]> = [[/^where\b/iu, ['place', 'name', 'way']], [/^(?:when|what time)\b/iu, ['time', 'need', 'way']], [/^why\b/iu, ['reason', 'effect', 'need']], [/^who\b/iu, ['name', 'place']],
  [/^how (?:long|often)\b/iu, ['time', 'amount']], [/^how (?:much|many|far)\b/iu, ['amount', 'price', 'need']]];

/** What each part of a question asks for, read from the player's words. */
export function readGamingAskedParts(parts: readonly string[], game: string): GamingAskedPart[] {
  const read: GamingAskedPart[] = [];
  for (const part of parts) {
    const text = withoutGameName(part, game);
    // The first word of a question is only a name where another one stands beside it: "Bulwark or Drifter?", "Spectral Walk: what does it do?"
    const [, leading] = LEADING_NAME.exec(text) ?? [];
    const own = [...new Set([...leading ? [leading, ...gamingQuestionSubject(text.slice(leading.length), game).names] : gamingQuestionSubject(text, game).names,
      ...gamingNamesSideBySide(text, game)].map(name => name.toLowerCase()))].filter(name => !isShortForGame(name, game));
    const carried = own.length || !REFERS_BACK.test(text) ? [] : read.map(earlier => earlier.names).filter(earlier => earlier.length > 0).at(-1) ?? [];
    const names = own.length ? own : carried;
    const rest = (list: readonly string[]) => list.filter(word => !holds(names.flatMap(words), word));
    const things = describedThings(text).map(rest).filter(phrase => phrase.length > 0);
    const form = (Object.keys(FORMS) as Array<keyof typeof FORMS>).find(key => FORMS[key].test(text));
    const action = form ? undefined : ASKS_WAY.exec(text)?.[1].toLowerCase();
    const question = text.replace(LEADING_CLAUSE, '');
    const answer = form ? undefined : QUESTION_WORDS.find(([asks]) => asks.test(question))?.[1];
    read.push({ text: part, names, ...(carried.length ? { carried: true } : {}), things, asked: rest([...words(question).filter(word => !REQUEST.test(word) && !LIGHT.test(word)), ...gamingLexicalTokens(question).filter(word => POSITION.test(word))]), ...(form ? { form } : {}), ...(action ? { action } : {}), ...(answer ? { answer } : {}), ...(ASKS_MATERIALS.test(question) ? { materials: true } : {}), ...(() => { const kinds = OPENING_KINDS.find(([opens]) => opens.test(question.trim()))?.[1]; return kinds ? { kinds } : {}; })() });
  }
  return read;
}

const plain = (text: string) => ' ' + text.normalize('NFKC').toLowerCase().replace(/\[\d+(?:,\s*\d+)*\]/gu, ' ').replace(/['’]/gu, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim() + ' ';

/** Whether a passage holds the words that a quotation names. A copy can lose a mark or a small word, but no name and no number. */
export function gamingHoldsQuotation(passage: GamingPassageView, quotation: string): boolean {
  const own = plain(passage.heading + ' ' + passage.text);
  const pieces = quotation.split(/…|\.{3}/u).filter(piece => /[\p{L}\p{N}]/u.test(piece));
  if (!pieces.length) return false;
  const said = words(quotation);
  if (said.length > 1 && pieces.every(piece => own.includes(plain(piece)))) return true;
  // One word is enough where it is all that a line or a cell says.
  if (said.length < 2) return passage.text.split(/[\n;:]|(?<=[.!?])\s+/u).some(line => plain(line) === plain(quotation));
  const known = words(own);
  const lost = said.filter(word => !holds(known, word));
  return lost.length * 8 <= said.length && !lost.some(word => /\d/u.test(word) || new RegExp('(?<![.!?]\\s|^)\\p{Lu}' + word.slice(1), 'u').test(quotation));
}

const CAPITALISED = String.raw`\p{Lu}[\p{L}\p{N}'’-]+`;
/** "The Twin Sabers strike twice." speaks about what it begins with. A single capitalised word at the beginning can be any word. */
const BEGINS_WITH_NAME = new RegExp(String.raw`^\W*(?:(?:The|An?|Each|Every|This|That|Both) (?:\p{Ll}[\p{L}'’-]* (?:to|of|for|from|in|at|on) (?:the )?)?${CAPITALISED}|(${CAPITALISED}) (?:(?:of|the) )*${CAPITALISED})`, 'u');
/** "Otter Door" as a heading names a thing. "Fight routine" does not. */
const NAMED_HEADING = /\p{Lu}[\p{L}\p{N}'’-]+ (?:(?:of|the|and|in|to) )*\p{Lu}[\p{L}\p{N}'’-]+/u;

export function gamingBeginsWithName(text: string): boolean {
  const match = BEGINS_WITH_NAME.exec(text);
  // "In Act Two" and "Use Frost Ward" begin with no name.
  return match !== null && (match[1] === undefined || !gamingFunctionWord(match[1].toLowerCase()));
}

/** "The best start" is no kind of start that another one could be mistaken for. */
const PRAISE = /^(?:best|better|worst|good|right)$/u;

/** Whether a text only speaks about another kind of a described thing: "vigilante missions" for "the taxi missions". "The missions" can be the asked ones. */
function namesAnotherKind(text: string, thing: readonly string[]): boolean {
  const tokens = gamingLexicalTokens(text);
  const kinds = tokens.flatMap((token, at) => token === thing.at(-1) ? [tokens[at - 1] ?? ''] : []);
  return kinds.length > 0 && kinds.every(kind => words(kind).length > 0 && !holds(thing, kind));
}

/** Whether a passage speaks about another thing than the asked one: about its sibling, or about something else on a page that is not about the asked thing. */
function isAboutAnother(part: GamingAskedPart, { text, heading, title, page }: GamingPassageView, game: string): boolean {
  const own = words(heading + ' ' + text);
  const names = part.names.map(words).filter(name => name.length > 0);
  if (names.some(name => holdsAll(own, name))) return false;
  const ownText = withoutGameName(text, game);
  const others = gamingQuestionSubject(ownText + (NAMED_HEADING.test(heading) ? ': ' + heading : ''), game).names.map(words).filter(name => name.length > 1);
  // The Reed Boat is a sibling of the Stone Boat, and vigilante missions are none of the taxi missions. The Ember Ring can be one of the fire rings.
  const things = part.things.map(thing => thing.filter(word => !PRAISE.test(word)));
  const titled = words(title);
  if ([...names, ...things].some(kind => kind.length > 1 && !holdsAll(own, kind) && others.some(other => other.at(-1) === kind.at(-1)))
    || things.some(thing => thing.length > 1 && !thing.slice(0, -1).some(word => holds([...own, ...titled], word)) && namesAnotherKind(heading + '. ' + text, thing))) return true;
  // "The Glaive does 62 damage." gives no amount of the halberd, whatever page it stands on.
  if (!names.length || names.some(name => holdsAll([...own, ...titled], name))) return names.length > 0 && part.form !== undefined && gamingBeginsWithName(ownText) && !REFERS_BACK.test(text);
  // The page has to speak about the asked thing, and this passage about nothing else.
  return gamingBeginsWithName(ownText) || !names.some(name => holdsAll([...own, ...titled, ...words(page)], name));
}

/** "Did that change?" and "What should I do?" ask for something that a sentence shows without a word of the question. */
const ASKS_CHANGE = /\b(?:chang|nerf|buff|differ|patch|updat)\p{L}*\b|\bstill\b|\bused to\b/iu;
const ASKS_ADVICE = /\b(?:should|must|do|can) i\b[^?]*\b(?:do|change|take|pack|bring|pick|start|avoid|watch)\b|\bwhat (?:should|must) i\b|\b(?:tips?|advice|order|steps?|sequence)\b/iu;
const ASKS_HOW = /\bhow (?:to|do|does|did|can|could|should|would|must)\b/iu;
/** "What types of activities are involved?" and "Which bosses are there?" ask for several things. A list names them, and so does "potions, arrows and salt". */
const ASKS_SEVERAL = /\bwhat are (?:the |some |good )*[\p{L}'’ -]+s\b|\b(?:what|which) (?:(?:other |different |new )?(?:types?|kinds?|sorts?|categories) of )?[\p{L}'’-]+s (?:are|do|can|does|will)\b/iu;
const NAMES_SEVERAL = /[^,.;:]+, [^,.;:]+,? (?:and|or) [^,.;:]+/u;
/** "You get it by defeating the queen" tells a way too, and so does "You choose it while you create the character". */
const TELLS_WAY = /\bby \p{L}+ing\b|\byou (?:can |have to |need to |must )?(?!are\b|have\b|will\b)\p{L}+\b/iu;
/** The line that introduces the list in which a quotation stands: "Take these things:". */
const LISTED = /^\s*(?:-|\d{1,2}[.)])\s/u;
const leadOf = ({ text }: GamingPassageView, quote: string) => { const lines = text.split('\n'); const at = lines.findIndex(line => LISTED.test(line) && plain(line).includes(plain(quote))); return at < 0 ? '' : lines.slice(0, at).filter(line => !LISTED.test(line)).at(-1) ?? ''; };
/** Whether a quotation is an item of a list. The line above it says what the list is. */
const isListed = ({ text }: GamingPassageView, quote: string) => text.split('\n').some(line => LISTED.test(line) && plain(line).includes(plain(quote)));

/** Whether a sentence is about a thing and not only mentions it: "The Tide Flask restores 40 health", "It restores", and "Restores" below its heading. "The hooded merchant sells it" is about the merchant. */
function hasSubject(quote: string, names: readonly string[], heading: string): boolean {
  const text = quote.replace(/^\s*[-•*]\s+/u, '');
  const opening = words(text.split(/\s+/u).slice(0, 8).join(' '));
  return names.some(name => holdsAll(opening, words(name))) || names.some(name => holdsAll(words(heading), words(name))) && (/^(?:it|its|this|they|these|both)\b/iu.test(text) || /^\p{Lu}\p{Ll}+s\b(?! (?:is|are|can|have|of)\b)/u.test(text));
}

/** Forms of one word: "blocks" and "blocked", "weigh" and "weighs", "sells" and "selling". */
const stem = (word: string) => word.replace(/(?:ies|y)$/u, 'i').replace(/(?:ing|ed|es|s|e)$/u, '');
/** Words of one family: "weakness" and "weak", "subscription" and "subscribers". */
const isRelated = (left: string, right: string) => { const length = Math.min(5, left.length, right.length); return left === right || length > 3 && left.slice(0, length) === right.slice(0, length); };
const PRICE = /\b(?:costs?|prices?d?|pays?|paid|sells?|sold|worth|fees?|charges?|free)\b/iu;
/** "How much is it?" asks for a price, and so does "What does it cost?" */
const ASKS_PRICE = /\bhow much (?:is|are|for)\b(?! the (?:damage|chance|cooldown))|\b(?:costs?|prices?)\b/iu;
const DEMANDS = /\b(?:asks?|takes?|needs?|wants?|requires?|demands?|bring|give|hand|trade)\b/iu;
/** What "how many" and "how much" count: the keys in "how many keys are there". */
const COUNTED = /\bhow (?:many|much)\s+(?!(?:is|are|was|were|do|does|did|can|could|will|would|should|must|has|have|more|of|for)\b)((?:[\p{L}'’-]+\s+){0,1}?[\p{L}'’-]+)/iu;
/** "Six nights", "10s", "every three hours", "0:30". "Eats 2 hay per day" gives no duration. */
const DURATION = new RegExp(String.raw`\d:\d\d|\b\p{L}+days?\b|(?:${NUMBER})\s*(?:[\p{L}-]+\s+)?(?:s|secs?|seconds?|m|mins?|minutes?|h|hrs?|hours?|days?|nights?|weeks?|months?|seasons?|years?|turns?|rounds?)\b|\b(?:once|twice|daily|weekly|permanent(?:ly)?|forever|instant(?:ly)?|always|never)\b`, 'iu');
/** Whether a sentence says where a thing is or who has it: "lies on the altar", "is sewn into the coat", "is sold by", "the merchant has it". A place alone is not enough: "blocks 30% of the damage from the front". */
const LIES = /\b(?:[Ii]s|[Aa]re|be|[Ll]ies?|[Ss]tands?|[Ss]its?|[Hh]angs?|[Ww]aits?|[Ll]ives?|[Gg]rows?|[Aa]ppears?|[Ss]pawns?|[Rr]ests?)\s+(?:\p{L}+\s+)?(?:in|inside|into|at|on|under|below|beneath|above|over|near|by|beside|behind|between|outside|through)\s+(?:(?:the|an?|every|each|any|all|both|one|two|three|its|his|her|their|this|that)\s|["'“‘(]?\p{Lu}|\d)/u;
const TRADES = /\b(?:sells?|sold|buy|bought|drops?|dropped|trades?)\b/iu;
const PLACE_FIELD = /(?:^|[;-]\s*)(?:location|site|place|area|region|zone|where|found (?:in|at)|sold (?:by|at))\s*:/iu;
const statesPlace = (quote: string, names: readonly string[]): boolean => LIES.test(quote) || PLACE_FIELD.test(quote) || TRADES.test(quote)
  // "Open the red chest in the vault for the shield."
  || names.some(name => new RegExp(String.raw`\b(?:for|to (?:get|find|obtain|claim)) (?:the |an? )?` + gamingRegistryLiteralPattern(name) + String.raw`(?![\p{L}\p{N}])`, 'iu').test(quote)) && gamingInstructs(quote)
  // "The merchant has it", and not "Hold it in your right hand".
  || quote.split(/(?<=\S\s+)\b(?:has|have|had|keeps?|carries|carry|stocks?|gives?|offers?|holds?)\b/iu).slice(1).some(behind => names.some(name => holdsAll(words(behind), words(name))));

/** Whether a quotation has the asked number: one that counts the asked thing, a price, or a duration. "It costs 275 wood" gives no hit points. */
function showsNumber({ form, text }: GamingAskedPart, quote: string, heading: string, kind: GamingFactKind | undefined): boolean {
  const { amounts } = readGamingAmounts(quote);
  if (form === 'span') return DURATION.test(quote);
  if (!SHOWS.amount.test(quote)) return false;
  // "It asks for 3 brass seals" is a price, where both stages call it one. "It calls 2 wolves" is none, whatever they call it.
  if (ASKS_PRICE.test(text)) return PRICE.test(heading + ' ' + quote) || (kind === 'price' || kind === 'need') && DEMANDS.test(quote) && amounts.some(({ of }) => of !== undefined);
  const counted = COUNTED.exec(text)?.[1].split(/\s+/u).map(word => stem(word.toLowerCase())) ?? [];
  const named = amounts.flatMap(({ of, field }) => [of, field].flatMap(name => name ? [stem(name)] : []));
  return !counted.length || !named.length || named.some(name => counted.some(word => isRelated(name, word) || name.length > 2 && word.startsWith(name)));
}

/**
 * For which parts it is shown that the accepted passages answer them, and do not only speak of the asked thing. The agreement of the
 * two stages is no proof. The server needs one of its own. A question word asks for a place, a time, a number, a reason or a name:
 * the quotation has to hold one. And it has to speak of what is asked: with a word of the question beside the name of the thing, or with
 * one that the frontend read into it ("Rewards" for "what can I earn"). That both stages call it the asked kind of fact counts only
 * for a part that names nothing itself, beside a number, a duration or a reason, and for a place where the quotation says that the
 * thing is there or who has it. Without a question word the quotation tells the player what to do, reports the asked change, or is about the thing where nothing more is
 * asked. Where the two stages name different kinds of facts, nothing is shown.
 */
export function gamingPartsShown<Passage>(parts: readonly GamingAskedPart[], readings: ReadonlyArray<GamingPartReading | undefined>, stated: ReadonlyArray<GamingFactKind | undefined>, accepted: ReadonlyArray<readonly Passage[]>,
  view: (passage: Passage) => GamingPassageView, goals: readonly string[] = []): boolean[] {
  const stems = (text: string) => words(text).map(stem);
  const isIn = (list: readonly string[], word: string) => list.some(other => isRelated(word, other));
  /** A goal of the frontend belongs to the part in its place, or to the only one that asks with its words. One that no part claims can belong to each. */
  const claims = goals.map((goal, at) => { const asking = parts.flatMap(({ asked }, index) => asked.some(word => isIn(stems(goal), stem(word))) ? [index] : []);
    return goals.length === parts.length ? [...new Set([at, ...asking.length === 1 ? asking : []])] : asking.length ? asking : parts.map((_part, index) => index); });
  const allNames = parts.flatMap(({ names }) => names.flatMap(stems));
  return parts.map((part, index) => {
    const [reading, kind] = [readings[index], stated[index]];
    const asks = isGamingFactKind(reading?.asks) ? reading.asks : undefined;
    const isNamedAlike = asks !== undefined && kind !== undefined;
    // The two stages see different kinds of facts, or one that the question word does not ask for.
    if (isNamedAlike && (!gamingFactKindsAgree(asks, kind) || part.kinds && !part.kinds.includes(kind))) return false;
    /** "How often can I count on it?" and "why bother" name nothing themselves. No word of theirs can be missing in the answer. */
    const isFollowUp = part.carried === true || !part.names.length && !part.things.length;
    const goal = goals.filter((_goal, at) => claims[at].includes(index)).flatMap(stems);
    return accepted[index].map(passage => view(passage)).some(seen => (reading?.quotes ?? []).filter(quote => gamingHoldsQuotation(seen, quote)).some(quote => {
      // The names of the asked thing and the words of the title only say what the page is about.
      const subject = [...part.names.flatMap(stems), ...part.things.flat().map(stem), ...stems(seen.title), ...allNames];
      const said = [leadOf(seen, quote), quote].filter(Boolean).join('\n');
      const near = stems([seen.heading, said].join(' '));
      const speaks = [...part.asked.map(stem), ...goal].some(word => !subject.includes(word) && isIn(near, word));
      // A passage about another thing was dropped before. This one belongs to the asked thing where its page names it.
      const there = words([seen.title, seen.page].join(' '));
      const isNamed = part.names.length ? part.names.some(name => holdsAll(there, words(name))) : !part.things.length || part.things.some(thing => holdsAll(gamingLexicalTokens([seen.title, seen.page].join(' ')), thing));
      const isPlaced = part.kinds?.includes('place') === true && (kind === undefined || kind === 'place') && statesPlace(quote, part.names.length ? part.names : part.things.map(thing => thing.join(' ')));
      // "Where do I go now?" asks for the next step.
      if (WHERE_NEXT.test(part.text) && gamingInstructs(said)) return true;
      // "Captain Ferro has two phases" and "The cup runs for 20 minutes" leave no word of the question open. "It shines when you swing it" does not say when it unlocks.
      const isAbout = isNamed && isNamedAlike && !gamingInstructs(said) && (part.form === 'amount' && COUNTED.test(part.text) || !part.asked.some(word => !subject.includes(stem(word)) && !(part.form === 'span' && /^(?:long|often)$/u.test(word)))) && hasSubject(quote, part.names.length ? part.names : part.things.map(thing => thing.join(' ')), seen.heading + ' ' + seen.title);
      if (part.form || part.kinds) return (part.form ? showsNumber(part, quote, seen.heading, isNamedAlike ? kind : undefined) : isPlaced || (part.answer?.test(said) ?? true))
        && (speaks || isAbout && (part.kinds?.includes('place') !== true || isPlaced) || isNamed && part.form !== undefined && ASKS_PRICE.test(part.text) 
          || isNamed && (isPlaced || isNamedAlike && isFollowUp && (part.form !== undefined || part.kinds?.includes('reason') === true)));
      // "More about flasks" and "recommend a safe route" ask for the subject of a page. Its title or this heading names all of it.
      const asksMore = part.asked.filter(word => !BROAD.test(word) && !/^\d+$/u.test(word)), wanted = !asksMore.length && ASKS_ABOUT.test(part.text) ? part.names.flatMap(words) : asksMore, topic = words(seen.title + ' ' + seen.heading);
      // A comparison takes one side from each page.
      const shown = COMPARES.test(part.text) ? accepted[index].map(passage => view(passage)).flatMap(other => [...words(other.title + ' ' + other.heading), ...words(other.text)]) : [...topic, ...(reading?.quotes ?? []).filter(other => accepted[index].some(passage => gamingHoldsQuotation(view(passage), other))).flatMap(words)];
      if (wanted.length > 0 && wanted.every(word => holds(shown, word) || isIn(shown.map(stem), stem(word))) && (wanted.some(word => holds(topic, word)) || ASKS_FOR_ANY.test(part.text) && part.things.every(thing => thing.every(word => BROAD.test(word) || holds(gamingLexicalTokens(quote), word))))) return true;
      const isOrder = gamingInstructs(said.replace(/^\s*[-•*]\s+/gmu, ''));
      return speaks || isNamed && (ASKS_TO_GET.test(part.text) && TRADES.test(quote) || ASKS_CHANGE.test(part.text) && gamingStatementTense(quote) !== undefined || isOrder && (ASKS_HOW.test(part.text) || ASKS_ADVICE.test(part.text)) || isNamedAlike && kind === 'way' && ASKS_HOW.test(part.text) && (TELLS_WAY.test(said) || part.action !== undefined && tellsHow(said, part.action, part.names.flatMap(words)))
        || ASKS_SEVERAL.test(part.text) && (isListed(seen, quote) || NAMES_SEVERAL.test(quote))
        // "Does Wailing Grasp kill my Bone Hound?" asks what one of two named things does to the other, and the sentence speaks of both.
        || part.names.length > 1 && part.names.every(name => holdsAll(words(quote), words(name)))
        // "What does the Tide Flask do?" asks for nothing but what the thing is and does.
        || (!ASKS_HOW.test(part.text) || HOW_IT_WORKS.test(part.text)) && !part.asked.some(word => !subject.includes(stem(word))) && (isListed(seen, quote) || hasSubject(quote, part.names.length ? part.names : part.things.map(thing => thing.join(' ')), seen.heading + ' ' + seen.title)));
    }));
  });
}

const DENIES = /\b(?:not|never|no|none|nobody|nothing|neither|nor|without|cannot)\b|n['’]t\b/iu;
/** "I gave my owl an acorn": what the teller did is no fact of its own. */
const TOLD = /^\W*(?:i|we)\s+(?:always\s+|usually\s+|never\s+)?\p{L}+/iu;
/** "It weighs 3 stones" goes on about the thing of the sentence before it. "I add to them whenever I like" does not. */
const GOES_ON = /^\W*(?:it|its|they|their|this|these|both)\b/iu;
/** Words of a broad request that name nothing in the game. */
const BROAD = /^(?:more|guide|guides|good|best|basic|detailed|explaining|explained|started|start|find|want|now|beginner|beginners|tips|info|overview|work|works|build|builds)$/u;
/** "How do I get the shield?" "It is sold at the harbor." */
const ASKS_TO_GET = /\bhow (?:do|can|could|would) (?:i|we|you) (?:get|obtain|buy|find|acquire|earn)\b/iu;
const WHERE_NEXT = /\bwhere (?:do|should|must|can) (?:i|we) go\b/iu;
const ASKS_ABOUT = /^\W*(?:more|tell me|something|info(?:rmation)?|everything) about\b/iu;
const COMPARES = /^\W*(?:please\s+)?compare\b|\b(?:versus|vs)\b/iu;
/** "Recommend a safe route", "what is a good mage build": any page with one answers it. */
const ASKS_FOR_ANY = /^\W*(?:please\s+)?(?:recommend|suggest|find|show|give)\b|\bwhat(?:['’]s| is) an? (?:good|solid|strong|simple|easy|decent)\b/iu;
/** "How does the ring work?" asks what it does, and "how do I use it?" for a way. */
const HOW_IT_WORKS = /^\W*how (?:do|does|did) (?!i\b|we\b|you\b).*\bwork\W*$/iu;
/** "At once" and "again" add nothing. */
const FILLS = /^(?:once|now|then|just|really|still|also|even|again|today)$/u;

/**
 * Whether sentences say something on a part of the question that the answer does not say. They come from a page that was not accepted,
 * or from the rest of one that was. A sentence counts where it is about the asked thing and has what the question word asks for. One
 * that has the same numbers as the answer, denies the same and adds no word says nothing more. Where that cannot be shown, it does.
 */
export function gamingSaysMore(part: GamingAskedPart, { title, sentences }: { title: string; sentences: readonly string[] }, printed: string): boolean {
  // "How much ore does the deep drill bring up?" describes "the deep drill bring".
  const things = (part.names.length ? part.names.map(words) : part.things.flatMap(thing => thing.length > 2 ? [thing, thing.slice(0, -1)] : [thing])).filter(thing => thing.length > 0);
  const names = (text: string) => things.length ? things.some(thing => holdsAll(words(text), thing)) : part.asked.some(word => holds(words(text), word));
  const [isTitled, amounts, known] = [names(title), readGamingAmounts(printed).amounts, [...words(printed), ...words(part.text), ...words(title)]];
  const isPlace = part.kinds?.includes('place') === true && part.answer !== undefined;
  const lines = printed.split(/\n+|(?<=[.!?])\s+/u).map(text => ({ text, own: new Set(words(text)) }));
  return sentences.some((sentence, at) => {
    const refers = REFERS_BACK.test(sentence) || !gamingBeginsWithName(sentence);
    if (!names(sentence) && !(refers && (isTitled || at > 0 && GOES_ON.test(sentence) && names(sentences[at - 1])))) return false;
    if (!(part.form ? SHOWS[part.form].test(sentence) : part.answer ? part.answer.test(sentence) : !part.action || tellsHow(sentence, part.action, part.names.flatMap(words)) || gamingRestricts(sentence))) return false;
    // The weight of a thing leaves its price as it is.
    if (part.form && !showsNumber(part, sentence, '', undefined)) return false;
    const stated = readGamingAmounts(sentence);
    if (stated.amounts.some(amount => !amounts.some(other => other.value === amount.value && gamingSameMeasure(other, amount) !== false))) return true;
    const said = [...new Set(words(sentence))], shared = lines.map(({ own }) => said.filter(word => own.has(word)).length);
    const closest = lines[shared.indexOf(Math.max(...shared))]?.text ?? '';
    if (DENIES.test(sentence) !== DENIES.test(closest)) return true;
    // For a number, nothing but the number counts, unless a condition stands beside it. For a place, what stands behind "in" or "from" does.
    const place = isPlace ? sentence.slice(part.answer!.exec(sentence)?.index ?? 0) : undefined;
    return !(part.form && stated.amounts.length > 0 && !gamingRestricts(sentence)) && words(place ?? stated.rest.replace(TOLD, ' ')).some(word => !holds(known, word) && !/^\d/u.test(word) && !FILLS.test(word));
  });
}

/**
 * The chosen passages of each part that are about it, or none where no passage
 * holds what the reasoning stage quoted as its answer. Where it quotes the same
 * for several parts, one sentence can answer them all, or it did not look. So the
 * quotation has to hold the asked amount, or its passage the name that only this
 * part has or a word of what is asked of the thing.
 */
export function gamingPassagesThatAnswer<Passage>(parts: readonly GamingAskedPart[], readings: ReadonlyArray<GamingPartReading | undefined>, chosen: ReadonlyArray<readonly Passage[]>,
  view: (passage: Passage) => GamingPassageView, game: string): Passage[][] {
  /** Whether a sentence speaks of the asked thing, by itself or with "it". "How much is it?" names none. */
  const speaksOf = ({ names, things, answer }: GamingAskedPart, quote: string, { heading, title, text }: GamingPassageView) => {
    const all = (names.length ? names.map(words) : things).filter(name => name.length > 0);
    const refers = REFERS_BACK.test(quote);
    // "The door opens at low tide." below its heading, or on a page of its own, says when, and so does "Captain Orla opens the door at dawn." An instruction there can be for anything, and "Captain Orla rests at night." is about her.
    const place = refers || answer && (!gamingBeginsWithName(quote) || all.flat().some(word => holds(words(quote), word))) ? heading || title : '';
    return !all.length || all.some(name => holdsAll(words(place + ' ' + (refers ? text : quote)), name));
  };
  /** Whether another part got the same quotation. */
  const repeated = (quotation: string, index: number) => readings.some((other, at) => at !== index && other?.quotes.some(quote => plain(quote) === plain(quotation)));
  return parts.map((part, index) => {
    const reading = readings[index];
    if (!reading || reading.answered === 'not_stated') return [];
    const shows = (text: string) => part.form ? SHOWS[part.form].test(text) : !part.action || tellsHow(text, part.action, part.names.flatMap(words));
    const own = chosen[index].map(passage => ({ passage, seen: view(passage) })).filter(({ seen }) => !isAboutAnother(part, seen, game));
    const [place, ofThing] = [part.asked.filter(word => POSITION.test(word)), part.asked.filter(word => !part.things.flat().includes(word))];
    const asked = place.length ? place : ofThing.length ? ofThing : part.asked;
    const alone = place.length || part.carried ? [] : part.names.filter(name => !parts.some((other, at) => at !== index && !other.carried && other.names.includes(name))).map(words);
    const isMeant = (text: readonly string[]) => !asked.length || alone.some(name => holdsAll(text, name)) || asked.some(word => holds(text, word));
    const fits = (seen: GamingPassageView, quote: string) => gamingHoldsQuotation(seen, quote)
      && (!repeated(quote, index) || (part.form ? shows(quote) : part.answer ? part.answer.test(quote) && speaksOf(part, quote, seen)
        : (part.action !== undefined && gamingInstructs(quote) || part.materials && NAMES_MATERIALS.test(quote)) && speaksOf(part, quote, seen)
          // "Close both gates." on the page of the crypt tells how to drain it, whatever else the message asks.
          || part.action !== undefined && gamingInstructs(quote) && part.things.length + part.names.length > 0 && [...part.names.map(words), ...part.things].every(thing => holdsAll(words(seen.title + ' ' + seen.heading), thing)) || isMeant(gamingLexicalTokens(seen.heading + ' ' + seen.text))));
    return own.some(({ seen }) => shows(seen.text) && reading.quotes.some(quote => fits(seen, quote))) ? own.map(({ passage }) => passage) : [];
  });
}
