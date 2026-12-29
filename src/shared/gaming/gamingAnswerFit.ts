import { gamingRegistryLiteralPattern, resolveGamingRegistryGame } from './gamingGameRegistry.js';
import { gamingInstructs, gamingSameWord } from './gamingReadingPassages.js';
import { gamingFunctionWord, gamingNamesSideBySide, gamingQuestionSubject } from './gamingReadingQuestion.js';
import { gamingLexicalTokens, gamingSourceTopicTerms } from './gamingRetrievalPolicy.js';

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
 * Where both stages take the same wrong sentence for the answer, nothing here notices it.
 */
export interface GamingPartReading { quotes: readonly string[]; answered: 'fully' | 'partly' | 'not_stated' }

export interface GamingAskedPart {
  /** The named things that the part is about. A part that only says "it" takes them from the part before. */
  names: readonly string[];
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
  [/\bwhen\b|\bhours\b|\bwhat\s+(?:time|day)\b/iu, /\d|\b(?:when|after|before|until|during|once|while|if|every|daily|always|never|at|morning|noon|evening|night|midnight|dawn|dusk|tide|spring|summer|autumn|winter)\b/iu],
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

/** The described things of a text: what follows "the", "a" or "my" up to the next small word. */
function describedThings(text: string): string[][] {
  return text.split(/[^\p{L}\p{N}\s'’-]+/u).flatMap(piece => {
    const tokens = gamingLexicalTokens(piece);
    return tokens.flatMap((token, at) => {
      if (!DETERMINER.test(token)) return [];
      const rest = tokens.slice(at + 1, at + 5);
      const end = rest.findIndex(word => gamingFunctionWord(word) || DETERMINER.test(word));
      return [end < 0 ? rest : rest.slice(0, end)];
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

/** What each part of a question asks for, read from the player's words. */
export function readGamingAskedParts(parts: readonly string[], game: string): GamingAskedPart[] {
  const read: GamingAskedPart[] = [];
  for (const part of parts) {
    const text = withoutGameName(part, game);
    // The first word of a question is only a name where another one stands beside it: "Bulwark or Drifter?", "Spectral Walk: what does it do?"
    const [, leading] = LEADING_NAME.exec(text) ?? [];
    const own = [...new Set([...leading ? [leading, ...gamingQuestionSubject(text.slice(leading.length), game).names] : gamingQuestionSubject(text, game).names,
      ...gamingNamesSideBySide(text, game)].map(name => name.toLowerCase()))].filter(name => !isShortForGame(name, game));
    const names = own.length || !REFERS_BACK.test(text) ? own : read.at(-1)?.names ?? [];
    const rest = (list: readonly string[]) => list.filter(word => !holds(names.flatMap(words), word));
    const things = describedThings(text).map(rest).filter(phrase => phrase.length > 0);
    const form = (Object.keys(FORMS) as Array<keyof typeof FORMS>).find(key => FORMS[key].test(text));
    const action = form ? undefined : ASKS_WAY.exec(text)?.[1].toLowerCase();
    const question = text.replace(LEADING_CLAUSE, '');
    const answer = form ? undefined : QUESTION_WORDS.find(([asks]) => asks.test(question))?.[1];
    read.push({ names, things, asked: rest([...words(question).filter(word => !REQUEST.test(word) && !LIGHT.test(word)), ...gamingLexicalTokens(question).filter(word => POSITION.test(word))]), ...(form ? { form } : {}), ...(action ? { action } : {}), ...(answer ? { answer } : {}), ...(ASKS_MATERIALS.test(question) ? { materials: true } : {}) });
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
    const alone = place.length ? [] : part.names.filter(name => !parts.some((other, at) => at !== index && other.names.includes(name))).map(words);
    const isMeant = (text: readonly string[]) => !asked.length || alone.some(name => holdsAll(text, name)) || asked.some(word => holds(text, word));
    const fits = (seen: GamingPassageView, quote: string) => gamingHoldsQuotation(seen, quote)
      && (!repeated(quote, index) || (part.form ? shows(quote) : part.answer ? part.answer.test(quote) && speaksOf(part, quote, seen)
        : (part.action !== undefined && gamingInstructs(quote) || part.materials && NAMES_MATERIALS.test(quote)) && speaksOf(part, quote, seen) || isMeant(gamingLexicalTokens(seen.heading + ' ' + seen.text))));
    return own.some(({ seen }) => shows(seen.text) && reading.quotes.some(quote => fits(seen, quote))) ? own.map(({ passage }) => passage) : [];
  });
}
