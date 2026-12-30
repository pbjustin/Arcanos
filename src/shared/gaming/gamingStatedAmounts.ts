import { GAMING_CHANGE_CAUSE, GAMING_CHANGE_VERB, gamingInstructs, gamingSameWord } from './gamingReadingPassages.js';

export const GAMING_MONTH = '(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)';
/** A day, a month of a year, a year or a numbered release. It says when, not how much. */
export const GAMING_MOMENT = String.raw`(?:(?:\d{1,2}(?:st|nd|rd|th)? )?${GAMING_MONTH}\.? (?:\d{1,2}(?:st|nd|rd|th)?,? )?\d{4}|\d{4}-\d{2}-\d{2}`
  + String.raw`|(?<=\b(?:in|since|until|before|after|as of) |\()(?:19|20)\d{2}(?![\d%]|\.\d)|(?:patch|update|version|season|hotfix) \d[\d.]*)`;
const MOMENTS = new RegExp(String.raw`(?<![\p{L}\p{N}])${GAMING_MOMENT}(?![\p{L}\p{N}])`, 'giu');

const UPDATE = String.raw`(?:${GAMING_CHANGE_CAUSE}\b|${GAMING_MOMENT})`;
const between = String.raw`(?:the )?(?:[\p{L}\d.,'’]+ ){0,4}?`;
// "With the small version" and "after the season" name no change. "Since release" says that nothing changed.
const SINCE = new RegExp(String.raw`\b(?:since|as of) (?!(?:the )?(?:release|launch)\b(?! of\b))${between}${UPDATE}|\b(?:after|with|from) ${between}(?:(?:patch|updates?|hotfix|rework|balance (?:pass|change|patch))\b|${GAMING_MOMENT})`
  + String.raw`|\b${GAMING_CHANGE_CAUSE}\b[^.!?]{0,80}\b${GAMING_CHANGE_VERB}|\b(?:was|were|has been|have been|got)\s+(?:\p{L}+\s+)?${GAMING_CHANGE_VERB}|\bwent (?:up|down) (?:from|to)\b`
  // An entry of a change log begins with its day or release.
  + String.raw`|^\W*${GAMING_MOMENT}\)?\s*(?:[:–—]|- )`
  // "Reduced from 60 to 40" reports a change. "Varies from 40 to 60" and "armor reduces the damage from 100 to 60" do not.
  + String.raw`|\b(?:\p{L}+ed|cut|down|up)\b[^.!?]{0,60}\b(?:from \d[\d.,]*\D{0,30}? to \d|to \d[\d.,]*\D{0,30}? from \d)|\b(?:down|up) from \d`, 'iu');
const BEFORE = new RegExp(String.raw`\b(?:before|until|till|prior to) ${between}${UPDATE}|\b(?:previously|formerly|originally|used to|in the past|back then|at (?:launch|release))\b`, 'iu');
// "You can now enter" also tells how far a player has come.
const NOW = /(?<=[\p{L}\p{N},;:)] )(?<!\bfrom )now\b(?! that\b)|\bno longer\b|n['’]t\b[^.!?]{0,60}\bany ?more\b|\d[^.!?;]{0,40}\b(?:instead of|and not|not) \d/iu;

// "Fixed an error where the ring did not break stuns" tells how it was.
const MENDED = /\bfix(?:ed|es)\b[^.!?]{0,40}\b(?:where|that|which|when|causing|preventing)\b/iu;

/** Whether a sentence speaks about the state before a change, about the one since, or only says "now". */
export function gamingStatementTense(text: string): 'before' | 'since' | 'now' | undefined {
  return MENDED.test(text) && !NOW.test(text) ? 'before' : SINCE.test(text) ? 'since' : BEFORE.test(text) ? NOW.test(text) ? 'since' : 'before' : NOW.test(text) ? 'now' : undefined;
}

const SINCE_WHEN = new RegExp(String.raw`^\W*(?:since|as of|after|with|from) ${between}${UPDATE}(?:(?: (?:of|from))? ${UPDATE})*,?\s+(?=\p{L})`, 'iu');

/** What a statement says about the time since a change: "Since the June update, the flask heals 25" without its first words. */
export function gamingStatedSince(text: string): string {
  return gamingStatementTense(text) === 'since' ? text.replace(SINCE_WHEN, '') : text;
}

export interface GamingAmount {
  /** Times in seconds, "half of its health" as 50 percent, "all of its health" as 100 percent. */
  value: number;
  /** percent, time and factor are rates and spans. A sum measures something as a whole, as in "40 health". A count has single things, as in "3 levers". */
  kind: 'percent' | 'time' | 'factor' | 'sum' | 'count';
  /** The thing that is counted, in the singular. Empty where the sentence does not say it. */
  of: string;
  /** The name of the field that holds the number, as in "Cooldown: 20 seconds". */
  field?: string;
  /** A bound, a range or an estimate: "up to 40", "40 to 60", "about 40". */
  loose?: true;
  /** "All of its health" names no number. */
  whole?: true;
  /** In a sentence about a change: the state before it, or the one since. */
  role?: 'was' | 'is';
}

const NUMBER_WORDS: Readonly<Record<string, number>> = { zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12,
  twice: 2, double: 2, triple: 3 };
const SECONDS: Readonly<Record<string, number>> = { s: 1, sec: 1, second: 1, min: 60, minute: 60, h: 3_600, hour: 3_600, day: 86_400, week: 604_800 };
const OWNER = '(?:the|its|his|her|their|your|my|our)';
const NUMBER = new RegExp(String.raw`(?<![\p{L}\p{N}.]|\d ?[-–/] ?)(?:(?<digits>\d+(?:\.\d+)?)|(?<word>zero|(?<!\b(?:an?|the|this|that|another|every|each|which|no|any|some) (?:\p{L}+ )?)one(?= \p{L})(?! of\b)|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)(?![\p{L}'’-])`
  + String.raw`|(?<half>half)(?= (?:of )?(?:all )?${OWNER} | (?!an? |of |past |way )\p{L})|(?<whole>all(?: of)?(?= ${OWNER} )|${OWNER} (?:whole|entire|full)\b)|(?<factor>twice|double|triple)(?= \p{L}))`, 'giu');
/** A number after one of these names the thing itself, as in "level 3". A requirement such as "needs level 40" states an amount. */
const IDENTIFIER = /(?<!\b(?:requires?|needs?|reach|minimum) )\b(?:level|tier|phase|stage|act|chapter|part|step|rank|floor|wave|version|patch|update|season|room|area|world|round|game|mode|number)s?:?\s*$/iu;
/** Small words that end the name of what is counted: "40 health at once", "60 shells there". */
const ENDS_NAME = new Set(('a an the this that these those its his her their your my our it they you we he she i and or but nor so as than if when while where which who whose whenever of in on at to for by with without '
  + 'from into onto over under per each every any some no not is are was were be been has have had do does did will would can could may might must should then there here now again once before after until unless '
  + 'because during about against within between through near beside behind up down off out back only instead too also away left right ago').split(' '));
const MORE = /^(?:more|less|extra|additional|further|fewer|increased|reduced|bonus)$/u;
const LOOSE_BEFORE = /\b(?:up to|at (?:most|least)|about|around|roughly|approximately|nearly|almost|over|more than|less than|under|fewer than|between|minimum|maximum|max|min)\W*$/iu;
const LOOSE_AFTER = /^\s*(?:(?:[-–/]|to)\s*\d|\+|or (?:more|less|so)\b)/iu;
const RANGE_BEFORE = /\d%? ?(?:to|→|->|=>) $/u;
const CUE = /\b(?:(?<was>used to|from|was|were|previously|formerly|originally|earlier|old|former|before|until|till|instead of|rather than|no longer|not)|(?<is>to|now|is|are|since|as of|after|currently|new)|(?<by>by))\b/giu;

const singular = (word: string) => word.length < 3 || /(?:ss|us|is)$/u.test(word) ? word : word.replace(/ies$/u, 'y').replace(/(?<=s|x|z|ch|sh)es$/u, '').replace(/s$/u, '');

// "…, so you have to summon a new one", "… and you must bring a second one", "…, leaving you without a hound".
const CONSEQUENCE = new RegExp([String.raw`(?:[,;]|\s[–—-])?\s+(?:and\s+)?so\s+(?:that\s+)?(?:you|your|the|it|its|he|she|they|we|i|always|never|do|don['’]t|make|keep|bring|only)\b`,
  String.raw`(?:[,;]\s+|\s[–—-]\s+|\s\()(?:and\s+)?so(?!\s+(?:long|far|much|many)\b)\b`,
  String.raw`(?:[,;]|\s[–—-])?\s+(?:and\s+)?(?:thus|therefore|hence|consequently|meaning|forcing|leaving|making|requiring|which (?:means|forces|leaves|makes|requires)|that is why)\b`,
  String.raw`(?:[,;]|\s[–—-])?\s+(?:and|then)\s+(?:then\s+)?you\s+(?:(?:will|['’]ll)\s+)?(?:have to|must|need|should|cannot|can['’]t)\b`].join('|'), 'giu');

/**
 * A statement without what follows from its amount. "It takes 100% of its health,
 * so you have to summon a new one." ends after its health. "It costs 40 shells, but
 * only at the mill" goes on with a limit, which is part of the statement.
 */
export function gamingWithoutConsequence(text: string): string {
  const amount = [...text.toLowerCase().matchAll(NUMBER)][0]?.index ?? 0;
  const ends = [...[...text.matchAll(CONSEQUENCE)].map(match => match.index),
    ...[...text.matchAll(/\s*[;(]\s*|\s[–—-]\s/gu)].filter(match => gamingInstructs(text.slice(match.index + match[0].length))).map(match => match.index)];
  return text.slice(0, Math.min(text.length, ...ends.filter(end => end > amount)));
}

/** The name of what a number counts: "health" in "health at once" and in "points of health". */
function countedThing(text: string): { name: string; word: string; plural: boolean } {
  let rest = text;
  let words: string[] = [];
  for (;;) {
    const [found, word] = /^[ -]*([\p{L}][\p{L}'’]*)/u.exec(rest) ?? [];
    if (!word || ENDS_NAME.has(word)) {
      // "100% of the hound's health" and "20 points of health" name the thing after "of".
      const of = /^ of (?:all )?(?:(?:the|its|his|her|their|your|my|our|an?) )?/u.exec(rest)?.[0];
      if (!of || words.length && !/^(?:points?|units?|amounts?|stacks?|pieces?)$/u.test(words.at(-1)!)) break;
      words = [];
      rest = rest.slice(of.length);
      continue;
    }
    if (words.length === 5) break;
    if (words.length || !MORE.test(word)) words.push(word);
    rest = rest.slice(found!.length);
  }
  while (words.length > 1 && /(?:ly|ed|ing)$/u.test(words.at(-1)!)) words.pop();
  const last = words.at(-1) ?? '';
  return { name: singular(last), word: last, plural: singular(last) !== last };
}

/** The amounts that a sentence or a row states, with what they count, and the words around them. Dates, releases, levels and other names are no amounts. */
export function readGamingAmounts(text: string, tense = gamingStatementTense(text)): { amounts: GamingAmount[]; rest: string } {
  const blank = (value: string) => ' '.repeat(value.length);
  const line = text.normalize('NFKC').replace(/(\d),(?=\d{3}(?!\d))/gu, '$1').replace(MOMENTS, blank).replace(/^\s*\d{1,2}[.)](?: |$)/u, blank).replace(/\d{1,2}:\d{2}/gu, blank)
    // "Practice note 12: ..." names the note.
    .replace(/(?<=\p{L} )\d+(?=\s*:(?!\d))/gu, blank)
    // The number of "Guild Wars 2" belongs to the name. "Tide Flask 40 pearls" states a price.
    .replace(/(?<=\p{Lu}[\p{L}'’-]+ (?:\p{Lu}[\p{L}'’-]+ )?)\d{1,2}(?=[.,;:!?)]|$| (?:is|are|was|has|and|or|the|you|in|on|with|for)\b)/gu, blank).toLowerCase();
  const amounts: GamingAmount[] = [];
  let rest = '';
  let copied = 0;
  let end = 0;
  for (const match of line.matchAll(NUMBER)) {
    const { digits, word, half, whole, factor } = match.groups!;
    const before = line.slice(0, match.index);
    const cue = [...before.slice(end).matchAll(CUE)].at(-1)?.groups;
    end = match.index + match[0].length;
    if ((digits || word) && IDENTIFIER.test(before) || tense && cue?.by) continue;
    const percent = /^ ?(?:%|percent\b)/u.exec(line.slice(end))?.[0] ?? '';
    const after = line.slice(end + percent.length);
    const attached = digits && !percent ? /^\p{L}+/u.exec(after)?.[0] : undefined;
    const thing = attached ? { name: attached, word: attached, plural: true }
      : countedThing(half ? after.replace(/^ (?!of )/u, ' of ') : whole ? ' of the ' + after.trim().replace(new RegExp('^' + OWNER + ' ', 'u'), '') : after);
    const seconds = percent || half || whole || factor ? undefined : SECONDS[thing.name];
    const times = attached === 'x' || thing.name === 'time' && thing.plural;
    const value = half ? 50 : whole ? 100 : digits ? Number(digits) : NUMBER_WORDS[word ?? factor];
    const field = /(?:^|[;|]\s*|\. )([\p{L}][\p{L} '’-]{0,40}):\s*$/u.exec(before)?.[1].trim().split(' ').at(-1);
    rest += line.slice(copied, match.index) + ' ';
    copied = seconds ? line.indexOf(attached ?? thing.word, end) + (attached ?? thing.word).length : end + percent.length;
    const of = seconds || times ? '' : thing.name;
    const kind = percent || half || whole ? 'percent' : factor || times ? 'factor' : seconds ? 'time' : value !== 1 && !thing.plural && thing.name ? 'sum' : 'count';
    // "From 2 to 3 seconds" names the unit once.
    const first = RANGE_BEFORE.test(before) ? amounts.at(-1) : undefined;
    if (first?.kind === 'count' && !first.of || first?.kind === kind && !first.of) Object.assign(first!, { of, kind, value: first!.value * (first!.kind === 'time' ? 1 : seconds ?? 1) });
    amounts.push({ value: seconds ? value * seconds : value, of, kind,
      ...(field ? { field: singular(field) } : {}), ...(LOOSE_BEFORE.test(before) || !tense && (LOOSE_AFTER.test(after) || RANGE_BEFORE.test(before)) ? { loose: true as const } : {}), ...(whole ? { whole: true as const } : {}),
      // The closest small word before a number says which state it belongs to: "from 100% to 50%".
      ...(tense ? { role: /^[^.;]{0,12}?(?:→|->|=>)/u.test(after) || cue?.was || !cue?.is && tense === 'before' ? 'was' as const : 'is' as const } : {}) });
  }
  return { amounts, rest: rest + line.slice(copied) };
}

/** Whether two amounts count the same thing. Undefined where one of them does not say what it counts. */
export function gamingSameMeasure(left: GamingAmount, right: GamingAmount): boolean | undefined {
  const scale = ({ kind }: GamingAmount) => kind === 'sum' ? 'count' : kind;
  if (scale(left) !== scale(right)) return false;
  const [one, other] = [left, right].map(amount => amount.of || amount.field);
  return one && other ? gamingSameWord(one, other) : undefined;
}
