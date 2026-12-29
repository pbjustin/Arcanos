import { gamingRegistryLiteralPattern, resolveGamingRegistryGame } from './gamingGameRegistry.js';
import { gamingInstructs, gamingReadingSentences, gamingSameWord } from './gamingReadingPassages.js';
import { gamingFunctionWord, gamingNamesSideBySide, gamingQuestionSubject } from './gamingReadingQuestion.js';
import { gamingLexicalTokens, gamingSourceTopicTerms } from './gamingRetrievalPolicy.js';

/**
 * Whether an accepted passage states what a part of a question asks.
 *
 * A right citation and the right game are not enough: a page can speak about the
 * asked thing and say nothing about what was asked of it. Words alone cannot
 * settle that, because a page often answers in other words. So a passage counts
 * when it is about the asked thing, has the form of an answer, and either holds
 * the words that were asked for, or the analysis of the reasoning stage, which
 * read the same evidence before the final selection, restates it for this part.
 * Two models that make the same mistake are not noticed.
 */
export interface GamingAskedPart {
  /** The named things that the part is about. A part that only says "it" takes them from the part before. */
  names: readonly string[];
  /** Described things without a name of their own, such as "the dash" or "the taxi missions". The words before the last one tell a thing from its siblings. */
  things: ReadonlyArray<readonly string[]>;
  /** The kind of thing that is asked for: "which chest", "what bonus". */
  noun: readonly string[];
  /** The other words of the part, which say what is asked of these things. */
  asked: readonly string[];
  /** What the frontend says has to be known for this part, in its own words. It recognises a wording and supports nothing. */
  goals: ReadonlyArray<readonly string[]>;
  form?: 'amount' | 'span' | 'method' | 'place' | 'moment';
  /** Every name of the whole question. What is said about a sibling of one of them answers no part. */
  question: readonly string[];
}

/** A passage with everything that says what it is about. */
export interface GamingPassageView { text: string; heading: string; title: string; /** All text of its page. */ page: string }

/** What the reasoning stage wrote for one part. */
export interface GamingPartAnalysis { stated: boolean; text: string }

// "What is behind it?" and "What is the last thing to do?" ask for just that.
const ASKED_PLACE = /^(?:behind|beneath|beyond|under|below|above|inside|beside|between|near|first|last)$/u;
// "Can't" leaves a "t" behind. A single digit is a number.
const words = (text: string) => gamingSourceTopicTerms(text).filter(word => (ASKED_PLACE.test(word) || !gamingFunctionWord(word)) && (word.length > 1 || /\d/u.test(word)));
// The second press has nothing to do with eight seconds.
const holds = (text: readonly string[], word: string) => text.some(other => word === 'second' || other === 'second' ? word === other : gamingSameWord(word, other));
const holdsAll = (text: readonly string[], all: readonly string[]) => all.length > 0 && all.every(word => holds(text, word));
const shares = (text: readonly string[], wanted: readonly string[]) => wanted.filter(word => holds(text, word)).length;

/** The request without the name of its game, and with "I" as an ordinary word. Both would read as names. */
function withoutGameName(text: string, game: string): string {
  const known = [game, ...(resolveGamingRegistryGame(game)?.aliases ?? [])].filter(Boolean);
  return known.sort((left, right) => right.length - left.length).reduce((rest, name) =>
    rest.replace(new RegExp(`(?<![\\p{L}\\p{N}])${gamingRegistryLiteralPattern(name)}(?![\\p{L}\\p{N}])`, 'giu'), '.'), text)
    .replace(/\bI(?=['’](?:m|ve|d|ll)\b|\b)/gu, 'i');
}

const AUXILIARY = '(?:do|does|did|am|is|are|was|were|can|could|will|would|should|must|may|might|has|have|had)';
const KIND = new RegExp(`\\b(?:which|what)\\s+(?:(?:kinds?|types?|sorts?)\\s+of\\s+)?(?!${AUXILIARY}\\b)((?:[\\p{L}'’-]+\\s+){1,3}?)${AUXILIARY}\\b`, 'iu');
const KIND_OF_OWN = /\b(?:which|what)\s+of\s+(?:my|the|these|those|your|our)\s+([\p{L}'’-]+)/iu;
const DETERMINER = /^(?:the|an?|my|your|our|this|that|these|those)$/u;
const REFERS_BACK = /\b(?:it|its|them|they|their|there|that|this|those|these|one|ones|same)\b/iu;

const FORMS: ReadonlyArray<readonly [NonNullable<GamingAskedPart['form']>, RegExp]> = [
  ['amount', /\bhow\s+(?:much|many|far)\b|\bwhat\s+(?:percentage|amount|number|price)\b|\bwhat\b[^,;?]*\bcosts?\b/iu], ['span', /\bhow\s+(?:long|often)\b/iu],
  ['method', /\bhow\s+(?:to|(?:do|does|did|can|could|should|would|must)\s+(?:i|you|we|one)|exactly\s+(?:do|can)\s+i)\b/iu],
  ['place', /\bwhere\b/iu], ['moment', /\bwhen\b(?!\s+(?:i|you|we|they|he|she|it|the|an?|my|your)\b)|^when\b/iu]
];
// Only small words show these forms. A passage without any of them cannot be such an answer, and one with them still has to be about the asked thing.
const NUMBER = String.raw`\d|\b(?:zero|half|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|dozen|hundred|thousand|twice|double|triple|quarter`;
// "Leave Old Harbour to rest." has a name as its object. In "Old Harbour lies in the north." the name is the subject.
const NAMED_OBJECT = /(?:^|[.!?]\s+|\n)(\p{Lu}\p{Ll}+)(?: \p{Lu}[\p{L}\p{N}'’-]+)+(?= (?:to|for|as|before|after|and|or|with|in|at|on|from|when|until|once|first|then|again)\b|[.,;!]|$)/gu;
const ordersNamedThing = (text: string) => [...text.matchAll(NAMED_OBJECT)].some(([, first]) => !gamingFunctionWord(first.toLowerCase()));
const SHOWS = {
  amount: new RegExp(NUMBER + String.raw`|none|no|nothing|free|unlimited)\b`, 'iu'),
  span: new RegExp(`(?:${NUMBER})\\b)[^.!?;]{0,24}\\b(?:seconds?|minutes?|hours?|days?|nights?|weeks?|months?|years?|turns?|rounds?|times|uses?|rests?|waves?|charges?)\\b`
    + String.raw`|\b(?:once|twice|every|each|always|never|until|while|whenever|per|unlimited)\b`, 'iu'),
  place: /\b(?:in|at|on|near|behind|under|below|above|beside|inside|outside|between|through|from|to|into|past|across|north|south|east|west|left|right|top|bottom)\b/iu,
  moment: /\d|\b(?:when|after|before|while|until|at|during|once|if|as|every|daily|then|now|first|last|immediately|always|never)\b/iu,
  method: /\byou\s+(?!are\b|were\b)\p{L}+|\b(?:if|when|once|after|until|unless)\s+you\b|\bby\s+\p{L}+ing\b|(?:[,;]|\b(?:and|then))\s+\p{Ll}+\s+(?:the|an?|your|it|them|this|that|both|all|each|every|some|\d+|two|three|four|five|to|on|off|into|through)\b/iu
} as const;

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

/** What a part of a question asks for, read from the player's words and the frontend's goals. */
export function readGamingAskedPart(part: string, before: GamingAskedPart | undefined, game: string, goals: readonly string[]): GamingAskedPart {
  const text = withoutGameName(part, game);
  // The first word of a question is only a name where another one stands beside it: "Bulwark or Drifter?", "Spectral Walk: what does it do?"
  const [, leading] = LEADING_NAME.exec(text) ?? [];
  const own = [...new Set([...leading ? [leading, ...gamingQuestionSubject(text.slice(leading.length), game).names] : gamingQuestionSubject(text, game).names,
    ...gamingNamesSideBySide(text, game)].map(name => name.toLowerCase()))];
  const names = own.length || !REFERS_BACK.test(text) ? own : before?.names ?? [];
  const named = names.flatMap(words);
  const own_ = (list: readonly string[]) => list.filter(word => !holds(named, word));
  const things = describedThings(text).map(own_).filter(phrase => phrase.length > 0);
  const form = FORMS.find(([, pattern]) => pattern.test(text));
  const kind = KIND_OF_OWN.exec(text)?.[1] ?? KIND.exec(text)?.[1] ?? '';
  const noun = own_(words(kind)).slice(-1);
  return { question: [], names, things, noun, asked: own_(words(text)).filter(word => !holds([...things.flat(), ...noun], word)),
    goals: goals.map(goal => own_(words(withoutGameName(goal, game)))).filter(goal => goal.length > 0),
    ...(form ? { form: form[0] } : {}) };
}

/** Give each part the goals that share a word with it, or the one at its place where there are as many goals as parts. */
export function readGamingAskedParts(parts: readonly string[], game: string, goals: readonly string[]): GamingAskedPart[] {
  const read: GamingAskedPart[] = [];
  parts.forEach((part, index) => {
    const own = readGamingAskedPart(part, read.at(-1), game, []);
    const goalWords = goals.map(goal => words(withoutGameName(goal, game)));
    const related = goals.filter((_goal, at) => parts.length === 1 || goals.length === parts.length && at === index || shares(goalWords[at], own.asked) > 0);
    read.push(readGamingAskedPart(part, read.at(-1), game, related));
  });
  const question = [...new Set(read.flatMap(({ names }) => names))];
  // "Rewards of the Expert Trial": a passage that only names the trial says nothing about a reward.
  return read.map(part => ({ ...part, question, goals: part.goals.map(goal => goal.filter(word => !holds([...question.flatMap(words), ...part.things.flat()], word))).filter(goal => goal.length > 0) }));
}

const sentencesOf = (text: string) => text.split(/(?<=[.!?\]])\s+|\n+/u).map(sentence => sentence.trim()).filter(sentence => /[\p{L}\p{N}]/u.test(sentence));

/**
 * The analysis of each part, where the reasoning stage kept to "Part 1: ...". Otherwise it stands for all of them.
 * A sentence that it repeats for several parts counts only for the one whose words it shares most, else for the first:
 * the opening time of a door says nothing about its price.
 */
export function readGamingPartAnalyses(analysis: string | undefined, asked: readonly GamingAskedPart[]): Array<GamingPartAnalysis | undefined> {
  const parts = asked.length;
  const text = analysis?.trim();
  if (!text) return Array.from({ length: parts }, () => undefined);
  const marks = [...text.matchAll(/^[\s>*#-]*part[ _]?(\d{1,2})\b[*_\s]*[:.)–-]+[*_]*/gimu)];
  const read = Array.from({ length: parts }, (_, index): GamingPartAnalysis | undefined => {
    const own = marks.flatMap((mark, at) => Number(mark[1]) === index + 1 ? [text.slice(mark.index + mark[0].length, marks[at + 1]?.index ?? text.length).trim()] : []).join('\n');
    return own ? { stated: !/^\W*(?:not stated|the (?:passages|pages|sources) do not state)\b/iu.test(own), text: own } : undefined;
  });
  if (!marks.length) return read.map(() => ({ stated: true, text }));
  const owner = (sentence: string) => {
    const own = words(sentence);
    const shared = asked.map((part, index) => read[index] && sentencesOf(read[index].text).includes(sentence) ? shares(own, [...part.asked, ...part.noun, ...part.things.flat()]) : -1);
    return shared.indexOf(Math.max(...shared));
  };
  return read.map((part, index) => part && { ...part, text: sentencesOf(part.text).filter(sentence => owner(sentence) === index).join('\n') });
}

const UNIT = '(part|chapter|section|volume|act|episode|page|phase|stage|half)';
const PLACE_IN_SERIES = new RegExp(`\\b(?:${UNIT}\\s+(\\d{1,3}|[ivx]{1,5}|one|two|three|four|five|six|seven|eight|nine|ten)|(first|second|third|fourth|fifth)\\s+${UNIT})\\b`, 'iu');
const PLACES = ['one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'];
const ORDINALS = ['first', 'second', 'third', 'fourth', 'fifth'];
const ROMAN = ['i', 'ii', 'iii', 'iv', 'v', 'vi', 'vii', 'viii', 'ix', 'x', 'xi', 'xii', 'xiii', 'xiv', 'xv', 'xvi', 'xvii', 'xviii', 'xix', 'xx'];

/** The place that a title gives its page among others, such as part 2 of a walkthrough. The rest of the title names the series. */
function placeInSeries(title: string): { series: string; place: number } | undefined {
  const match = PLACE_IN_SERIES.exec(title);
  if (!match) return;
  const value = (match[2] ?? match[3]).toLowerCase();
  const place = /^\d/u.test(value) ? Number(value) : [PLACES, ORDINALS, ROMAN].find(list => list.includes(value))!.indexOf(value) + 1;
  return { series: gamingLexicalTokens(title.replace(match[0], match[1] ?? match[4])).join(' '), place };
}

/** Order pages as they were named, but pages of one series by their own place in it. A model can name the second part first. */
export function orderGamingSeries<Page>(pages: readonly Page[], titleOf: (page: Page) => string): Page[] {
  const places = new Map(pages.map(page => [page, placeInSeries(titleOf(page))]));
  const ordered = [...pages];
  for (const series of new Set([...places.values()].flatMap(place => place ? [place.series] : []))) {
    const slots = ordered.flatMap((page, index) => places.get(page)?.series === series ? [index] : []);
    const own = slots.map(index => ordered[index]).sort((left, right) => places.get(left)!.place - places.get(right)!.place);
    slots.forEach((slot, index) => { ordered[slot] = own[index]; });
  }
  return ordered;
}

/** Whether pages follow each other by their own titles. */
export function isGamingSeries(titles: readonly string[]): boolean {
  const places = titles.map(placeInSeries);
  return places.every((place, index) => place !== undefined && (index === 0 || place.series === places[0]?.series));
}

/** Forms of one word, also where the end changes: "create" and "creating", "subscribers" and "subscription". */
function sameStem(left: string, right: string): boolean {
  let common = 0;
  while (common < left.length && left[common] === right[common]) common++;
  return left === right || common > 6 || common > 3 && common >= Math.min(left.length, right.length) - 1;
}

// "The Twin Sabers strike twice." and "A crossing to Saint Orla costs 65 shells." speak about what they begin with. A single
// capitalised word at the beginning can be any word.
const CAPITALISED = String.raw`\p{Lu}[\p{L}\p{N}'’-]+`;
const BEGINS_WITH_NAME = new RegExp(String.raw`^\W*(?:(?:(?:The|An?|Each|Every|This|That|Both) )(?:\p{Ll}[\p{L}'’-]* (?:to|of|for|from|in|at|on) (?:the )?)?${CAPITALISED}|${CAPITALISED} (?:(?:of|the) )*${CAPITALISED})`, 'u');
/** "Otter Door" as a heading names a thing. "Fight routine" does not. */
const NAMED_HEADING = /\p{Lu}[\p{L}\p{N}'’-]+ (?:(?:of|the|and|in|to) )*\p{Lu}[\p{L}\p{N}'’-]+/u;

/** Whether a text tells the player what to do. "Carry lamp oil to the beacon." can do so by its first word, which "The hall is guarded." cannot. */
function instructs(text: string, byFirstWord: boolean): boolean {
  const lines = text.replace(/^- /gmu, '');
  return SHOWS.method.test(lines) || gamingInstructs(lines) || ordersNamedThing(lines) || byFirstWord && lines.split(/\n+/u).flatMap(gamingReadingSentences).some(sentence => {
    const [first = ''] = gamingLexicalTokens(sentence);
    return !gamingFunctionWord(first) && !/^(?:i|we|you|he|she|it|they)$/u.test(first) && !BEGINS_WITH_NAME.test(sentence);
  });
}

/** Whether the chosen passages of a part state what it asks. One of them has to, and the others can add to it. */
export function gamingPassagesAnswer(part: GamingAskedPart, passages: readonly GamingPassageView[], game: string, analysis?: GamingPartAnalysis): boolean {
  if (analysis && !analysis.stated) return false;
  const names = part.names.map(words).filter(name => name.length > 0);
  const read = passages.flatMap(({ text, heading, title, page }) => {
    const own = words(heading + ' ' + text);
    const around = [...own, ...words(title)];
    const named = !names.length || names.some(name => holdsAll(around, name) && name.some(word => holds(own, word)));
    // What a page says about another thing does not hold for the asked one, whoever says so. A passage that
    // names nothing itself belongs to the thing that its page is about.
    const ownText = withoutGameName(text, game);
    if (!named && (BEGINS_WITH_NAME.test(ownText) && !ordersNamedThing(ownText) || !names.some(name => holdsAll([...around, ...words(page)], name)))) return [];
    const others = gamingQuestionSubject(ownText + (NAMED_HEADING.test(heading) ? ': ' + heading : ''), game).names;
    // The Classic Trial is a sibling of the Expert Trial. A part without a name of its own still belongs to the question.
    const asks = part.question.map(words);
    if (!asks.some(name => holdsAll(around, name)) && asks.some(name => name.length > 1 && others.map(words).some(other => other.length > 1 && gamingSameWord(name.at(-1)!, other.at(-1)!)))) return [];
    return [{ text, own, around, named, titled: names.some(name => holdsAll(words(title), name)), others: others.length > 0 }];
  });
  const given = [...names.flat(), ...part.things.flat(), ...part.asked, ...part.noun];
  // What each sentence of the analysis adds to the question.
  const said = sentencesOf(analysis?.text ?? '').map(sentence => ({ sentence, added: words(sentence.replace(/\[[\d,\s]+\]/gu, ' ')).filter(word => !holds(given, word)) }))
    .filter(({ added }) => added.length > 0);
  const found = (text: readonly string[], added: readonly string[]) => added.filter(word => text.some(other => sameStem(word, other))).length;
  return read.some(({ text, own, around, named, titled, others }) => {
    // The analysis restates this passage where at least half of what a sentence adds to the question stands in it, or in it and in other
    // passages that each hold two words of it: "40 shells, and double in a storm." A short sentence such as "You need a subscription."
    // adds one word that counts, and only for a passage that names the thing.
    const restating = said.filter(({ added }) => {
      const here = found(own, added);
      return (here > 1 || here === 1 && added.length < 3 && named)
        && (here * 2 >= added.length || found(read.flatMap(item => found(item.own, added) > 1 ? item.own : []), added) * 2 >= added.length);
    });
    // A page can state the way in other words: "The shield is sold at the harbor." The analysis then has to turn it into one, and not only repeat it.
    if (part.form === 'method' ? !instructs(text, restating.length > 0) && !restating.some(({ sentence }) => instructs(sentence, true)) : part.form && !SHOWS[part.form].test(text)) return false;
    if (restating.length) return true;
    if (!named && others) return false;
    // "Vigilante missions" are no taxi missions.
    if (part.things.some(thing => thing.length > 1 && holds(own, thing.at(-1)!) && !thing.slice(0, -1).some(word => holds(around, word)))) return false;
    if (part.noun.length && !holdsAll(around, part.noun)) return false;
    if (part.asked.length) return shares(own, part.asked) > 0 || part.goals.some(goal => shares(words(text), goal) * 2 >= goal.length);
    // Where only a name is asked about, such as "What does the Ember Charm do?", the passage or the title of its page has to hold it.
    return part.things.length ? part.things.some(thing => holdsAll(around, thing)) : part.noun.length > 0 || named || titled;
  });
}
