import { gamingPlayerStanding } from './gamingPlayerStatements.js';
import type { GamingProgressionInput } from './gamingProgressionPolicy.js';
import { GAMING_CHANGE_CAUSE, GAMING_CHANGE_VERB } from './gamingReadingPassages.js';
import { gamingFunctionWord } from './gamingReadingQuestion.js';
import { gamingLexicalTokens, gamingSourceTopicTerms } from './gamingRetrievalPolicy.js';
import { GAMING_MONTH, gamingStatementTense, readGamingAmounts } from './gamingStatedAmounts.js';

/**
 * For whom and when a statement of a page holds.
 *
 * "In the Arena", "for Wardens", "against bosses" and "while you swim" limit a sentence, and so can the heading above it. No list of
 * modes, classes or places says what such a limit is. The small word before it shows that there is one, and the words after it are
 * compared with those of the player. A heading has no such word: "Arena" limits what stands below it, and "Weapons" does not. Nothing
 * here can tell the two apart, so a heading with a word of its own leaves the scope unknown.
 */
export type GamingScopeFit = 'same' | 'unknown' | 'other';

const PLACES = 'in|into|on|at|inside|outside|within|during|throughout|against|versus|vs|under';
const OPENS = new RegExp(`^(?:${PLACES}|for|with|without|below|above|after|before)$`, 'u');
/** In a title "for beginners" and "with a friend" name the readers of a page as well as a case. */
const OPENS_TITLE = new RegExp(`^(?:${PLACES})$`, 'u');
const OPENS_CLAUSE = /^(?:if|when|whenever|while|unless|once|until|till|except|as)$/u;
const SKIPPED = /^(?:the|an?|this|that|these|those|its|his|her|their|your|my|our|only|just|other|another|some|certain|several|few)$/u;
/** "In all modes" and "for everyone" limit nothing. */
const UNIVERSAL = /^(?:all|every|any|each|both|most|many|every\p{L}+|any\p{L}+)$/u;
const PERSON = /^(?:i|me|we|us|you|he|him|she|it|they|them|yourself)$/u;
/** "In addition", "for example", "at once" and "in front of it" name no case. */
const IDLE = /^(?:addition|average|contrast|example|exchange|fact|first|free|front|full|general|instance|last|least|most|once|order|particular|present|return|short|total|turn|well|page|guide|article|section)$/u;
/** Words for the kind of a case. "Ranked" tells ranked matches apart, and "matches" does not. */
const KIND = /^(?:modes?|match(?:es)?|games?|difficult(?:y|ies)|editions?|versions?|fights?|battles?|content|play|players?|characters?|class(?:es)?|levels?|ranks?|tiers?|platforms?|servers?|builds?|runs?|worlds?|maps?|areas?|zones?)$/u;
export const isGamingCaseKind = (word: string): boolean => KIND.test(word);
const TIME = new RegExp(`^(?:spring|summer|autumn|fall|winter|${GAMING_CHANGE_CAUSE}|${GAMING_CHANGE_VERB}|${GAMING_MONTH}|patch(?:es)?|balance|launch|(?:19|20)\\d\\d|changes?|changelog|news|notes?|log|history|new|latest|current|recent)$`, 'iu');
/** Words that only say when something was. */
const MOMENT = new RegExp(`^(?:patch(?:es)?|updates?|hotfix|rework|balance|launch|release|season|${GAMING_MONTH}|(?:19|20)\\d\\d)$`, 'iu');
/** A page of changes. */
const CHANGES = new RegExp(`^(?:${GAMING_CHANGE_CAUSE}|${GAMING_CHANGE_VERB}|patch(?:es)?|balance|changes?|changelog|news)$`, 'iu');
/** Words that name a part of a document. "Overview" and "Details" speak about the same case. */
export const GAMING_DOCUMENT_WORDS: ReadonlySet<string> = new Set(('overview summary introduction intro description detail details information info note notes tip tips stat stats statistics attribute attributes property properties effect effects usage use '
  + 'gameplay weapon weapons armor armour item items gear equipment skill skills ability abilities spell spells enemy enemies boss bosses '
  + 'uses basics fact facts value values price prices cost costs general about table guide guides wiki build builds character characters class classes').split(' '));

/** "Bosses" and "boss" are one word, "swimming" and "swim" too. "Wardens" are no form of "ward". */
const form = (word: string) => word.replace(/ies$/u, 'y').replace(/(?<=ss|x|ch|sh)es$/u, '').replace(/(?<=\p{L}{2}[^s])s$/u, '').replace(/(?:(\p{L})\1)?(?:ing|ed)$/u, '$1');
const holds = (words: readonly string[], word: string) => words.some(other => other === word || form(other) === form(word));
/** What a sentence says beside its reason: "because it was too strong" limits nothing. */
const withoutReason = (text: string) => text.replace(/,?\s+(?:because|so that|which means)\b[^.!?;]*/giu, ' ');
/** "In ranked and everywhere else", "the same in every mode". */
const HOLDS_EVERYWHERE = /\beverywhere\b|\b(?:all|every|any)(?: other)? (?:modes?|versions?|platforms?|editions?|matches|classes|servers?|cases?)\b/iu;

/**
 * The limits of a sentence, each as its own words. Amounts, days and releases are none. `known` holds the words of the names that the
 * sentence is about: "in Death Shroud" limits a sentence about minions, and none about the shroud.
 */
export function readGamingLimits(text: string, known: readonly string[] = [], opens = OPENS, clauses = true): string[][] {
  if (HOLDS_EVERYWHERE.test(text)) return [];
  const { rest } = readGamingAmounts(withoutReason(text));
  // "The Vesper weighs 900 kilos (time trial)."
  const aside = [...rest.matchAll(/\(([^)]+)\)/gu)].map(([, inner]) => gamingLexicalTokens(inner)).filter(words => !words.some(word => opens.test(word) || OPENS_CLAUSE.test(word) || TIME.test(word)))
    .map(words => words.filter(word => !gamingFunctionWord(word) && !PERSON.test(word) && !holds(known, word))).filter(words => words.length > 0 && !IDLE.test(words[0]));
  return [...aside, ...rest.split(/[.,;:!?()[\]"“”]|\s[–—-]\s/u).flatMap(piece => {
    const tokens = gamingLexicalTokens(piece);
    const reports = /^\W*after\b/iu.test(rest) && gamingStatementTense(text) === 'now';
    return tokens.flatMap((token, at) => {
      // "After feedback from the community, the bow now deals 80 damage" tells the reason of a change.
      if (reports && token === 'after' && !at) return [];
      const isClause = token === 'as' ? /^an?$/u.test(tokens[at + 1] ?? '') : OPENS_CLAUSE.test(token);
      if (isClause ? !clauses : !opens.test(token)) return [];
      let from = at + 1;
      while (SKIPPED.test(tokens[from] ?? '')) from++;
      if (UNIVERSAL.test(tokens[from] ?? '')) return [];
      let end = from;
      if (isClause && token !== 'as') end = tokens.length;
      else while (end < tokens.length && end < from + 4 && !gamingFunctionWord(tokens[end]) && !PERSON.test(tokens[end]) && !OPENS.test(tokens[end]) && !OPENS_CLAUSE.test(tokens[end])) end++;
      const named = tokens.slice(from, end);
      // "Before the game update of July" says when. "In the Switch version" does not, and the clause of an "if" can hold a day too.
      if (!isClause && named.some(word => MOMENT.test(word))) return [];
      const words = named.filter(word => !gamingFunctionWord(word) && !PERSON.test(word) && !TIME.test(word) && !holds(known, word));
      return words.length && !IDLE.test(words[0]) ? [words] : [];
    });
  })];
}

/** Whether a heading has a word of its own, which could be the name of a case. */
export const gamingHeadingIsOpen = (heading: string, known: readonly string[], context: readonly string[]): boolean => gamingSourceTopicTerms(readGamingAmounts(heading).rest).some(word =>
  !gamingFunctionWord(word) && !TIME.test(word) && !GAMING_DOCUMENT_WORDS.has(word) && !/^\d/u.test(word) && !holds(known, word) && !holds(context, word));

/** Whether somebody who uses these words speaks of the same case. Of "ranked matches" the ranked ones count. */
export function gamingLimitFits(limit: readonly string[], context: readonly string[]): boolean {
  const own = limit.filter(word => !KIND.test(word));
  return (own.length ? own : limit).every(word => holds(context, word));
}

const SETS_SCENE = /^\W*(?:in|on|at|during|against|for|with|without|inside|outside|under|while|when|if|as an?)\b[^,.!?]{2,60},/iu;
/** "In ranked duels, the numbers are different." sets the scene for the sentences after it, up to the next one that does. `before` holds those of the same passage. */
export function gamingSceneBefore(before: readonly string[], sentence: string): string | undefined {
  return SETS_SCENE.test(sentence) ? undefined : before.slice(-3).map(text => SETS_SCENE.exec(text)?.[0]).filter(Boolean).at(-1);
}

const DEFINES = /^\W*(?:the |an? )?(.{2,60}?) (?:is|are|was|were) (?:an?|the|one of the) (.+)$/iu;
/** The words that pages use for what some things are. After "Death Shroud is the mechanic of the Necromancer", "mechanics" in a title is no case. */
export function gamingKindWords(sentences: readonly string[], names: readonly string[]): string[] {
  const own = names.map(name => gamingLexicalTokens(name).join(' '));
  return sentences.flatMap(sentence => { const [, subject, kind] = DEFINES.exec(sentence) ?? []; return subject !== undefined && own.includes(gamingLexicalTokens(subject).join(' ')) ? gamingSourceTopicTerms(kind) : []; });
}

/** Everything of a page that can say when one of its sentences holds. */
export interface GamingScopedText {
  /** The sentence, with those before and behind it that it hangs on. */
  text: string;
  /** What only stands above it: headings and the line that introduces a list. */
  above: readonly string[];
  /** The titles of its page. They hold the names of sites and subjects too. */
  titles?: readonly string[];
  /** The names that it is about. */
  names: readonly string[];
  /** The whole page. */
  page?: string;
}
/** What the player says about the own case: its words, the places, modes and enemies among them, such as "for the open world" or "I play ranked", and what the player rules out. */
export interface GamingPlayerCase { words: readonly string[]; limits: ReadonlyArray<readonly string[]>; denied: readonly string[] }

/**
 * Whether a sentence of a page speaks of the case of the player. `more` holds further words that both share. A heading with a word of
 * its own leaves it unknown, and so does a title that does not name the thing, such as "Daily Draft prices". Where the player names a
 * case that this page never mentions, or rules the one in the heading out, it is another one. Where the sentence or the heading uses
 * the words of the player for the own case, it is the same.
 */
export function gamingScopeFit({ text, above, titles = [], names, page }: GamingScopedText, player: GamingPlayerCase, more: readonly string[] = []): GamingScopeFit {
  const context = [...player.words, ...more];
  const known = names.flatMap(gamingLexicalTokens);
  if ([...above, ...titles].some(heading => gamingStatementTense(heading) === 'before')
    || [...readGamingLimits(text, known), ...above.flatMap(heading => readGamingLimits(heading, known)), ...titles.flatMap(heading => readGamingLimits(heading, known, OPENS_TITLE))].some(limit => !gamingLimitFits(limit, context))) return 'other';
  const mine = player.limits.flat().filter(word => !KIND.test(word));
  if (readGamingLimits(text, known).some(limit => limit.some(word => holds(mine, word)))) return 'same';
  // "Arena balance" and "Shields (beta)" can limit a whole page. "Hunter guide - Lantern Wiki" says what it is about.
  const isTitled = (title: string) => names.length > 0 && names.some(name => gamingLexicalTokens(name).every(word => holds(gamingLexicalTokens(title), word)));
  const isOpen = (heading: string) => gamingHeadingIsOpen(heading, known, context) && !gamingLexicalTokens(heading).some(word => holds(mine, word));
  const ofChanges = (title: string) => gamingLexicalTokens(title).some(word => CHANGES.test(word));
  const open = [...above, ...titles.flatMap(title => ofChanges(title) ? [title] : [...title.matchAll(/\(([^)]+)\)/gu)].map(([, inner]) => inner))].filter(isOpen);
  // "Necromancer skills" and "Daily Draft prices" name a subject and a case. That the player names another case tells them apart no better.
  if (!open.length) return titles.some(title => names.length > 0 && !isTitled(title) && isOpen(title)) ? 'unknown' : 'same';
  if (open.some(heading => gamingLexicalTokens(heading).some(word => holds(player.denied, word)))) return 'other';
  const there = page === undefined ? undefined : gamingLexicalTokens([page, text, ...above, ...titles].join(' '));
  return there && player.limits.some(limit => !gamingLimitFits(limit, there)) ? 'other' : 'unknown';
}

/** "I only play ranked", "I drive career mode", "I fly alone". "I play a Ranger" and "I play with friends" name no mode. */
const PLAYS = /\b(?:i|we)(?:['’]m| am|['’]re| are)? (?:only |mostly |just |mainly |always )?(?:play|playing|drive|driving|run|running|queue|main|do|doing|fly|sail|race) (?!(?:an?|the|my|our|with|on|in|at|as|for|it|this|that|to|not)\b)([\p{L}\p{N}-]+(?: (?!(?:and|but|or|with|on|in|at|as|for|every|now)\b)[\p{L}\p{N}-]+)?)/giu;
const withoutGame = (text: string, game?: string) => game?.trim() ? text.replace(new RegExp('(?:\\b(?:in|for|on|of|from|with) (?:the )?)?(?<![\\p{L}\\p{N}])' + game.trim().replace(/[.*+?^${}()|[\]\\]/gu, '\\$&') + '(?![\\p{L}\\p{N}])', 'giu'), ',') : text;
/** Read the own case of the player. "I never play in the Arena" does not say that it is about the Arena. */
export function readGamingPlayerCase(player: GamingProgressionInput, ...fields: ReadonlyArray<string | undefined>): GamingPlayerCase {
  // "In Guild Wars 2" says of which game it is, and names no case.
  const prompt = withoutGame(player.prompt ?? '', fields[0]);
  const [words, denied] = [false, true].map(isDenied => gamingSourceTopicTerms(prompt).filter(word => (gamingPlayerStanding(player, word) === 'denied') === isDenied));
  const played = [...prompt.matchAll(PLAYS)].map(([, mode]) => gamingLexicalTokens(mode).filter(word => !gamingFunctionWord(word)));
  return { words: [...new Set([...words, ...fields.flatMap(field => gamingSourceTopicTerms(field ?? ''))])], denied,
    limits: [...readGamingLimits(prompt, [], OPENS, false), ...played].filter(limit => limit.length > 0 && limit.every(word => words.includes(word))) };
}
