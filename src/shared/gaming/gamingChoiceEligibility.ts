import { gamingPlayerStanding } from './gamingPlayerStatements.js';
import type { GamingProgressionInput } from './gamingProgressionPolicy.js';
import { gamingRestricts } from './gamingReadingPassages.js';
import { gamingFunctionWord } from './gamingReadingQuestion.js';
import { gamingLexicalTokens, gamingSourceTopicTerms } from './gamingRetrievalPolicy.js';
import { gamingHeadingIsOpen, gamingLimitFits, isGamingCaseKind, readGamingLimits, type GamingPlayerCase } from './gamingStatementScope.js';

/**
 * What a sentence means for somebody who wants to take a thing.
 *
 * A true sentence about a thing is not a reason for it. "Kindle cannot be used in the Arena" rules it out there, "Only Wardens can wield
 * Kindle" depends on who asks, and "Kindle cannot be blocked" speaks for it. The rules below read plain permission alone: whether the
 * thing can be had and used, in which case and by whom. Pages say the same in countless other ways, such as "struck from the ranked
 * pool". No rule finds these. {@link gamingSpeaksOfCase} tells whether a sentence concerns what the player describes, so that a
 * judgement which never weighed it is not published.
 */
export type GamingEligibility =
  /** It cannot be had or used, in every case or in the one that the player describes. */
  | 'barred'
  /** That depends on something that the player has not said. */
  | 'depends'
  /** It cannot, below a heading that could be the name of a case, such as "Arena" or "Lanterns". */
  | 'unclear'
  /** The player meets the condition that it names: level 44 where 30 is needed. */
  | 'met';

const NOBODY = String.raw`(?:nobody|no one|no player|none of (?:you|them)|neither)`;
const DENIAL = String.raw`(?:not|never|no longer|cannot|${NOBODY}|(?:ca|wo|do|does|did|is|are|was|were|may|must|should)n['’]?t)`;
/** To have a thing at hand. "Cannot be upgraded" and "cannot be blocked" deny none of it. */
const USE = '(?:us(?:e|ed|es|ing)|equip(?:ped|s)?|wear|wears|worn|wield(?:ed|s)?|tak(?:e|en|es)|bring|brings|brought|carr(?:y|ied|ies)|hold|held|cho(?:ose|oses|sen)|pick(?:ed|s)?|select(?:ed|s)?|slot(?:ted|s)?|play(?:ed|s)?|enter(?:ed|s)?|access(?:ed)?|activat(?:e|ed|es)|cast|summon(?:ed|s)?|have|own)';
const USABLE = '(?:usable|available|allowed|permitted|legal|accessible|playable|selectable|equippable|obtainable|compatible|supported|included|work(?:s|ing)?|function(?:s|ing)?|exist(?:s)?|appear(?:s)?|part of)';
const OBTAIN = '(?:obtain(?:ed)?|get|got|gotten|buy|bought|find|found|earn(?:ed)?|acquir(?:e|ed)|unlock(?:ed)?|craft(?:ed)?|sold|drops?|dropped)';
/** Words that deny by themselves. */
const BARS = '(?:bann?(?:ed|s)?|barred|disabl(?:ed|es)|forbid(?:s|den)?|prohibit(?:ed|s)?|outlaw(?:ed|s)?|exclud(?:ed|es)|unavailable|unusable|inaccessible|illegal|off[- ]limits|deactivated|removed|locked|taken out|(?:cut|gone|struck|missing|absent|pulled|withdrawn|left out) (?:from|of))';
const AUXILIARY = "(?:(?:is|are|was|were|has|have|had|been|be|being|gets?|got|remains?|stays?|currently|now|still|also|completely|entirely|temporarily|permanently|always|simply) )*";
/** "You", "players" and "anybody" are everybody. */
const EVERYBODY = /^(?:you|we|players?|people|one|anybody|anyone|somebody|someone|nobody|no|none|characters?|heroes)$/u;

const RULES: readonly RegExp[] = [
  // "§ cannot be used", "§ is not available", "§ does not work", "§ is not in the Switch version"
  new RegExp(String.raw`§ (?:\S+ ){0,3}?${DENIAL} (?:\S+ ){0,2}?(?:${USE}|${USABLE})\b`, 'u'),
  // "§ is not in the Switch version"
  new RegExp(String.raw`§ (?:is|are|was|were) (?:not|never|no longer) (?:in|on|a part of)\b`, 'u'),
  // "§ can no longer be obtained"
  new RegExp(String.raw`§ (?:\S+ ){0,2}?(?:no longer|never) (?:be )?${OBTAIN}\b|§ (?:can|could) (?:no longer|not) be (?:obtained|acquired|found)\b`, 'u'),
  // "§ is banned", "§: disabled". "§ forbids it" is something that the thing does.
  new RegExp(String.raw`§(?: ?[:(–—-]+ ?| (?=(?:is|are|was|were|has|have|had|gets?|got|remains?|stays?)\b))${AUXILIARY}${BARS}\b(?! by\b)`, 'u'),
  // "Temporarily disabled: §", "Mother Quill is excluded from §"
  new RegExp(String.raw`^\W*(?:\S+ ){0,3}?${BARS}(?: [^:]{0,40})?: (?:[^;]*, )?§|\b(?:is|are|was|were) ${BARS} from (?:the )?§`, 'u'),
  // "You cannot take §", "nobody may bring §", "never use §"
  new RegExp(String.raw`\b${DENIAL} (?:\S+ ){0,2}?${USE} (?:\S+ ){0,3}?§`, 'u'),
  // "The Arena bans §", "the update removed §"
  new RegExp(String.raw`\b(?:bans?|banned|disables?|disabled|forbids?|forbade|prohibits?|prohibited|removes?|removed|excludes?|excluded|outlaws?|took out) (?:the )?§`, 'u'),
  // "Arena: no", "Allowed in ranked: not allowed"
  /(?:^|; )[^:;]+: (?:no|not \S+|never|banned|disabled|forbidden|unavailable|✗|✘|x)(?=;|$)/u
];
/** "Only Wardens can wield §", "§ is reserved for Wardens", "§ works only at night". "It hides you, but only while you stand still" limits an effect. */
const ONLY = new RegExp(String.raw`\bonly (?:the )?(?:\S+ ){1,4}?(?:can|may|are able|is able|are allowed|is allowed)\b|\b(?:${USE}|${USABLE}) (?:\S+ ){0,2}?only\b|\bonly (?:be )?(?:${USE}|${USABLE})\b`
  + String.raw`|§ (?:is|are) (?:\S+ )?only (?:for|in|on|at|by)\b|\breserved for\b|\bexclusive(?:ly)?\b|\b(?:restricted|limited) to\b`, 'u');
/** "§ needs level 40", "unlocks after the harbor quest", "usable from level 40 on". That it needs 30 seconds to charge is no condition. */
const REQUIRES = new RegExp(String.raw`\b(?:requires?|required|needs?|needed|must|have to|has to|unlocks?|unlocked|prerequisites?)\b(?! (?:about |only )?[\p{L}\d.]+ (?:seconds?|minutes?|hours?|turns?|rounds?)\b)|§ (?:\S+ ){0,3}?(?:${USE}|${USABLE}|${OBTAIN}) (?:\S+ ){0,2}?(?:after|once|until|before)\b|\b(?:${USE}|${USABLE}|${OBTAIN}) (?:\S+ ){0,3}?§ (?:\S+ ){0,2}?(?:once|when|after|from|at|if)\b[^.;]{0,24}?\b(?:level|rank|tier|chapter|act) \d|\b(?:from|at|until|before|below|under|at least|minimum) (?:level|rank|tier|chapter|act) \d`, 'u');
/** "Not only Wardens can use §" and "there is no reason not to use §" deny nothing. */
const DENIES_NOTHING = /\bnot (?:only|just|exclusive)|\bno (?:\S+ ){1,3}?not to\b/u;
/** "It is no longer banned", "the ban has been lifted". */
const IS_LIFTED = new RegExp(String.raw`\b(?:no longer|not) ${BARS}\b|\b(?:bans?|restrictions?|limits?)\b[^.!?;]{0,40}\b(?:lifted|gone|ended|over)\b`, 'iu');
const LEVEL = /\b(?:level|lvl|rank|tier|mastery|chapter|act)s?(?: is)? ?(\d+)\b/gu;

/** Lower case, with the name of the thing as one sign, and "it" at the beginning where the sentence goes on about the thing. */
function withSign(sentence: string, name: string, isAbout: boolean): string {
  const words = gamingLexicalTokens(name);
  const last = words.at(-1) ?? '';
  const pattern = words.slice(0, -1).map(word => word + '\\W+').join('') + last + '(?:e?s)?(?![\\p{L}\\p{N}])';
  const text = sentence.normalize('NFKC').toLowerCase().replace(/[“”"]/gu, '').replace(/\bcan['’]?t\b/gu, 'can not').replace(/\bcannot\b/gu, 'can not').replace(/\s+/gu, ' ').trim().replace(/[.!]+$/u, '');
  const signed = words.length ? text.replace(new RegExp('(?<![\\p{L}\\p{N}])' + pattern, 'gu'), '§') : text;
  return signed.includes('§') || !isAbout ? signed : signed.replace(/\b(?:it|they|them|this|these)\b/u, '§');
}

/** The persons that a sentence allows or denies something: "rangers" in "Rangers can not equip §" and in "§ can not be equipped by rangers". */
function groupsIn(text: string): string[][] {
  const agent = new RegExp(String.raw`^(?:only |the )*((?:\S+ ){1,3}?)(?:(?:who|that|with|above|below|of|from) [^,]*? )?(?:can|may|are|is|will|must)\b`, 'u').exec(text)?.[1].trim().split(' ') ?? [];
  const behind = [...text.matchAll(/\b(?:by|reserved for|exclusive to|exclusively for|restricted to|limited to|only for) (?:the )?([\p{L}'’-]+s)\b/gu)].map(([, group]) => [group]);
  const own = agent.filter(word => !gamingFunctionWord(word));
  return [...own.length && !own.includes('§') && !own.some(word => EVERYBODY.test(word)) ? [own] : [], ...behind.filter(([group]) => !EVERYBODY.test(group))];
}

/** A mode, a map or a run is named by the word before its kind: "a Nightmare run", "our desert map", "a free account". */
const NAMED_KIND = /([\p{L}\p{N}'’-]+) (?:run|world|campaign|account|map|mode|server|league|season|cup|tournament|playthrough|difficulty|edition|version|save|character|class|house|clan)s?\b/giu;
/** "Which weapon", "what lantern": the kind of what is asked for stands in every sentence about it. */
const ASKED_KIND = /\b(?:which|what) ((?:[\p{L}'’-]+ ){0,2}?[\p{L}'’-]+) (?:should|do|does|can|could|would|is|are|to|for)\b/giu;
/** "Should I build": the deed itself says nothing about the case. */
const ASKED_DEED = /\b(?:should|shall|could|can|do|must|would) (?:i|we|my \p{L}+) ([\p{L}'’-]+)/giu;

/** The words of the player for the own case, such as a mode, a map or a platform, those for the own character, and all others of the request that tell something apart. The game itself is no case. */
export interface GamingCaseWords { own: readonly string[]; role: readonly string[]; asked: readonly string[] }
export function readGamingCaseWords(request: GamingProgressionInput, player: GamingPlayerCase, roles: readonly string[], ...fields: ReadonlyArray<string | undefined>): GamingCaseWords {
  const prompt = request.prompt ?? '';
  const names = (prompt.match(/(?<=[\p{L}\p{N},;'’] )\p{Lu}[\p{L}\p{N}'’-]+/gu) ?? []).filter(name => name.length > 1 && !gamingFunctionWord(name.toLowerCase()));
  const kinds = [...prompt.matchAll(ASKED_KIND), ...prompt.matchAll(ASKED_DEED)].flatMap(([, words]) => gamingSourceTopicTerms(words));
  const game = gamingLexicalTokens(request.game ?? '');
  const own = [...player.limits.flat(), ...names.flatMap(gamingLexicalTokens), ...[...prompt.matchAll(NAMED_KIND)].flatMap(([, word]) => gamingLexicalTokens(word)), ...fields.flatMap(field => gamingSourceTopicTerms(field ?? ''))];
  // "Our river map" and "desert maps" share only the kind of the thing.
  const usable = (words: readonly string[]) => [...new Set(words)].filter(word => !gamingFunctionWord(word) && !isGamingCaseKind(word) && !game.includes(word) && !gamingLimitFits([word], kinds) && gamingSourceTopicTerms(word).length > 0);
  return { own: usable(own).filter(word => !roles.includes(word)), role: usable(roles), asked: usable(player.words) };
}

/** Whether a sentence, with what stands above it, uses a word of the player for the own case. The words of the options themselves do not count. */
export const gamingSpeaksOfCase = (texts: readonly string[], options: readonly string[], words: readonly string[]): boolean => { const known = options.flatMap(gamingLexicalTokens);
  return gamingSourceTopicTerms(texts.join(' ')).some(word => !gamingLimitFits([word], known) && gamingLimitFits([word], words)); };
/** Words that deny, limit or forbid. A sentence with one of them needs a second look where it concerns the player. */
export const gamingSoundsLimiting = (text: string): boolean => !IS_LIFTED.test(text) && (gamingRestricts(text) || new RegExp(String.raw`\b${BARS}\b`, 'iu').test(text));

export interface GamingEligibilitySubject { player: GamingPlayerCase;
  words: GamingCaseWords;
  /** Who the player says to be, such as a class or a role. */
  roles: readonly string[];
  request: GamingProgressionInput }

/** Read what the player says to be: "my Ranger", "as a Ranger", "I play a Ranger". */
export function readGamingRoles(request: GamingProgressionInput, ...fields: ReadonlyArray<string | undefined>): string[] {
  const said = [...(request.prompt ?? '').matchAll(/\b(?:as an?|i (?:play|main|chose|picked|rolled|am playing) (?:an?|the)|i['’]?m playing an?|i(?:['’]m| am) an?) ([\p{L}'’-]+(?: \p{Lu}[\p{L}'’-]+)?)|\bmy (\p{Lu}[\p{L}'’-]+)/giu)]
    // "My build" is no role, and "my Ranger" is one.
    .flatMap(([, one, mine]) => one ?? (mine && /^\p{Lu}/u.test(mine) ? mine : []));
  return [...said, ...fields.filter(field => field !== undefined)].flatMap(gamingLexicalTokens).filter(word => !gamingFunctionWord(word) && !/^(?:new|total|complete|beginner|newbie|noob|player|bit|big|huge|casual|solo|returning|fan)$/u.test(word));
}

/**
 * What a sentence of an accepted page says about having and using a thing. `sentence` is about the thing, and `above` holds what
 * introduces it, such as "Banned in ranked:" or the heading "Arena rules".
 */
export function gamingEligibility({ sentence, above }: { sentence: string; above: readonly string[] }, choice: string, { player, roles, request }: Omit<GamingEligibilitySubject, 'words'>): GamingEligibility | undefined {
  const name = withSign(sentence, choice, true);
  // "Banned in ranked:" speaks for every item below it.
  const lead = above.find(text => new RegExp(String.raw`\b${BARS}\b|\bnot (?:${USE}|${USABLE})\b`, 'iu').test(text));
  const text = lead && /^(?:- )?§/u.test(name) ? lead.toLowerCase().replace(/[:：]\s*$/u, '') + ' : § ' + name : name;
  if (DENIES_NOTHING.test(text)) return undefined;
  const known = gamingLexicalTokens(choice);
  // "Taken out of the Daily Draft" and "missing from the Switch version" name the case behind the ban. The game itself is none.
  const banned = [...text.matchAll(new RegExp(String.raw`\b${BARS} (?:from|of|out of) (?:the )?((?:\S+ ){0,2}?\S+?)(?=[,.;:]| and\b| but\b| (?:in|since|with)\b|$)`, 'gu'))].map(([, words]) => gamingSourceTopicTerms(words).filter(word => !/^(?:games?|§)$/u.test(word)));
  const scopes = [...readGamingLimits(text.replace(/§/gu, ' '), known), ...banned.filter(words => words.length > 0), ...above.flatMap(heading => readGamingLimits(heading, known))];
  // A denial in a row belongs to its own field: "Arena: no".
  const fields = [...text.matchAll(/(?:^|; )([^:;]+): (?:no|not \S+|never|banned|disabled|forbidden|unavailable|✗|✘|x)(?=;|$)/gu)].map(([, label]) => gamingSourceTopicTerms(label).filter(word => !/^(?:allowed|usable|available|legal)$/u.test(word)));
  const own = [...player.words, ...roles];
  const groups = groupsIn(text);
  const isRole = (group: readonly string[]) => gamingLimitFits(group, own);
  const levels = [...text.matchAll(LEVEL)].map(([, level]) => Number(level));
  const mine = [...(request.prompt ?? '').toLowerCase().matchAll(LEVEL)].map(([, level]) => Number(level)).at(-1);
  const isBelow = mine !== undefined && levels.length > 0 && mine < Math.min(...levels);
  // "You need the Iron Key to buy it", and the player has said not to have it.
  const lacks = (words: string) => (sentence.match(/(?<=\p{L} )\p{Lu}[\p{L}\p{N}'’-]+(?: \p{Lu}[\p{L}\p{N}'’-]+)*/gu) ?? []).some(thing => !words.includes(thing.toLowerCase()) && gamingPlayerStanding(request, 'the ' + thing) === 'denied');

  if (RULES.some(rule => rule.test(text)) || lead !== undefined && text !== name) {
    if (levels.length && mine !== undefined) return isBelow ? 'barred' : 'met';
    // "Rangers cannot equip it" is of no concern to a Warden.
    if (groups.length) return groups.some(isRole) ? 'barred' : roles.length ? 'met' : 'depends';
    const cases = [...scopes, ...fields].filter(words => words.length > 0);
    return !cases.every(words => gamingLimitFits(words, own)) ? 'depends' : !cases.length && above.some(heading => heading !== lead && gamingHeadingIsOpen(heading, known, own)
      // "Arena rules" is the case of somebody who asks about the Arena.
      && !gamingSourceTopicTerms(heading).some(word => gamingLimitFits([word], own))) ? 'unclear' : 'barred';
  }
  if (ONLY.test(text)) {
    if (levels.length && mine !== undefined) return isBelow ? 'barred' : 'met';
    if (groups.length) return groups.some(isRole) ? 'met' : roles.length ? 'barred' : 'depends';
    if (scopes.length) return scopes.some(words => gamingLimitFits(words, own)) ? 'met' : player.limits.length ? 'barred' : 'depends';
  }
  if (REQUIRES.test(text) && !new RegExp(String.raw`${DENIAL} (?:need|require)`, 'u').test(text)) return isBelow || lacks(gamingLexicalTokens(choice).join(' ')) ? 'barred' : levels.length && mine !== undefined ? 'met' : 'depends';
  return undefined;
}
