import type { GamingProgressionInput } from './gamingProgressionPolicy.js';

/**
 * What the player's own words say about the player, and what an answer claims.
 * One principle holds for both: a statement about the player names a thing, and the clause of the player that holds this
 * thing has to affirm it. The word alone establishes nothing, because "do I need to beat the warden?" holds it as well.
 * Only direct wordings count as a claim, and doubt lets an answer pass. The fixed notice of an answer speaks of the rest.
 */
export type GamingPlayerStanding = 'affirmed' | 'denied' | 'planned' | 'asked' | 'hypothetical' | 'unknown';

const ADVERB = 'already|just|now|also|finally|recently|still|only|even|yet';
const PRONOUN = 'i|we|you|he|she|it|they';
const CONDITION = 'if|unless|once(?= )|as soon as|as long as|suppose|assuming|imagine|in case';
const JOINS = 'and|but|or|so|then';
const NEWCOMER = 'player|beginner|newbie|noob|newcomer';
/** Progress in a form of the verb that no rule in the present tense has. */
const DONE = 'beaten|(?:defeat|kill|clear|finish|pass|open|unlock)ed|completed|won';
const GAINED = 'reached|found|bought|got|joined|met|earned|picked|took|been';
/** What is over, or behind the player. */
const STATE = 'dead|down(?! to)|gone|done|over|behind (?:me|us|you)|out of the way';
const OVER = `beat|${DONE}|${STATE}|open|past|through`;
/** Verbs that tell of the past, also without "I": "found the key, cleared the mill". */
const PAST = String.raw`\p{L}+[^e]ed|got|took|found|lost|sold|bought|spent|went|came|had|made|left|fell|won|met|kept|stuck|been`;
const holds = (list: string) => new RegExp(`\\b(?:${list})\\b`, 'iu');
const begins = (list: string) => new RegExp(`^ ?(?:(?:${JOINS}|${ADVERB}|yes|no|well|ok|hi|hey)[ ,]+)*(?:${list})\\b`, 'iu');
const DENIES = /\b(?:not|never|no|zero|neither|nor|without|except|almost|nearly|unable|failed|lacks?|lacking|fell through|locked|blocked|gr[ae]yed out)\b|\b(?:lost|sold|traded|missed|missing) (?:(?:the|an?|my|our) )?(?:\S+ )?$/u;
/** "The warden is not dead", "the gate won't open". */
const DENIED_AFTER = new RegExp(`^(?: \\S+){0,2} (?:not|never) (?:\\S+ )?(?:${OVER}) `, 'u');
const SUPPOSES = holds(`${CONDITION}|would|could|might|may|maybe|perhaps|probably|thought`);
const WISHES = holds('want|wanna|need|hope|hoping|plans?|planning|going to|gonna|will|shall|should|must|have to|try to|trying|about to|looking for|saving (?:up )?for|help (?:me|us)|thinking (?:of|about)|off to|on my way|head(?:ing)? (?:to|for)|one day|someday|tomorrow|next (?:on|up|week|time)|soon');
/** "My friend beat the warden" says nothing about the player. "He gave me the key" does. */
const OTHERS = /^(?!.* (?:i|we|me|us|gave|dropped) ).* (?:(?:my|our|a) (?:\S+ )?(?:friend|brother|sister|wife|husband|partner|son|daughter|kid|cousin|buddy|\S*mate|dad|mom|leader)s?|he|she|says?|said) /u;
/** "My hook", "how do I use the hook?", "I want to sell the hook": the thing is in the player's hands. */
const HELD = /^(?!.* (?:anyone|anybody|someone|who|they|he|she|shops?|merchants?|vendors?) ).*(?:(?<! (?:lost|sold|traded)) (?:my|our)| (?:with|us(?:e|ed|ing)|tried|wear|equip|upgrade|sell|keep)(?: (?:the|an?|my|our))?) $/u;
/** "Where is the hook?" and "how do I get it?" ask for what the player does not have. "What does it do?" can come from somebody who has it. */
const LACKS = / (?:where (?:is|are)|get|find|buy|need|sells?) (?:(?:the|an?) )?$/u;
/** Tells of something that is over: "I took care of the warden", but not "I was killed by the warden" or "a way to beat the warden". */
const REPORT = new RegExp(`\\btook\\b|\\bmanaged to (?:beat|kill|defeat|clear|finish|win|take|get (?:past|through|rid))\\b|(?<! to )\\b(?:${OVER}|after|did|dealt|fell|fallen|(?:got|was|were)(?! (?:to|at|(?:so )?close|beaten|\\S+ed)\\b)|(?<! (?:i|we) (?:\\S+ )?)died(?! to))\\b(?! (?:me|us|by)\\b)`, 'u');
/** Other words for a victory. They count right before the thing, "I cheesed the warden", or of it, "the warden got destroyed". A verb such as "faced" or "reached" tells of none. */
const WON = 'annihilated|bodied|cheesed|conquered|crushed|demolished|destroyed|dispatched|downed|eliminated|ended|executed|looted|melted|murdered|nailed|obliterated|outlasted|owned|polished|slain|slaughtered|slew|smashed|soloed|stomped|toppled|trashed|vanquished|whooped|wrecked';
const FINISHED = new RegExp(`\\b(?:${WON})(?: (?:off|down))? (?:(?:the|that|this|my|our) )?$`, 'u');
const ENDED = new RegExp(`^ (?:(?:got|was|were|has been) (?:\\S+ )?(?:${WON})|(?:\\S+ )?dropped (?!(?:me|us|my|our|to|in|by|below|from) )\\S+) `, 'u');
/** "The warden killed my party" reports what the thing did. */
const ACTS = /^ (?:\S+ )?\S+ed (?:me|us|my|our|the|every\S+) /u;
const ASKS = begins(`how|what|where|why|which|who|whose|(?:is|are|does|can|could|should|would|will)(?! not)|(?:am|do|did|was|were|must|may|might) (?:${PRONOUN})`);
const SENTENCE = /(?<=[.!?…]["')\]]*)\s+|\s*\n\s*/u;
/** A clause begins after a stop, at a word that subordinates it, and where a comma or "and" is followed by a subject. A list stays whole. */
const CLAUSE = new RegExp(String.raw`\s*[;:()]\s*|\s+[-–—]+\s+|,?\s+(?=(?:${CONDITION}|until|before|since|because|after|now that|that(?= i | we )|how|what|where|why)\b)`
  + String.raw`|(?:,\s+|\s+(?=(?:${JOINS}) ))(?=(?:(?:${JOINS}|${ADVERB}) )*(?:${PRONOUN}|my|our|there)\b)|,\s+(?=(?:(?:${JOINS}|${ADVERB}) )*(?:beat|${PAST})\b)`, 'iu');
/** "I did not rest and beat the warden" denies nothing of what stands after "and". The same goes for any "but". */
const OWN_VERB = new RegExp(`^.* (?:but|and(?= (?:(?:${ADVERB}) )*(?:beat|${PAST}) )) `, 'u');
const SHORT: Record<string, string> = { m: ' am', s: ' is', re: ' are', ve: ' have', ll: ' will', d: ' would' };
/** Contractions in full, also where a player leaves out the apostrophe. Speech in quotation marks is another person's. */
const plain = (text: string): string => text.normalize('NFKC').replace(/[’‘]/gu, "'").replace(/[*_#>|\\[\]]+/gu, ' ')
  .replace(/"[^"\n]*"|“[^”\n]*”/gu, quote => holds(PRONOUN).test(quote) ? ' ' : quote)
  .replace(/\bcan(?:not|'?t)\b/giu, 'can not').replace(/\bwon'?t\b/giu, 'will not').replace(/\b(do|does|did|have|has|had|is|are|was|were|would|could|should)n'?t\b/giu, '$1 not')
  .replace(/\b(i(?=m\b|ve\b)|you(?=[rv]e\b))/giu, "$1'").replace(/'(m|re|ve|ll|d|(?<=\b(?:he|she|it)')s)\b/giu, (_match, short: string) => SHORT[short.toLowerCase()]).replace(/[ \t]+/gu, ' ');
/** Lower case, with a space around every word. */
const spaced = (text: string) => ' ' + (plain(text).toLowerCase().replace(/'s\b/gu, '').replace(/(\p{L})(\d)/gu, '$1 $2').match(/[\p{L}\p{N}]+/gu) ?? []).join(' ') + ' ';

const FIELDS = { lastCompletedObjective: 'I have finished ', currentArea: 'I am at ', progressPoint: 'I am at ', class: 'I play ', role: 'I play ', difficulty: 'I play ',
  platform: 'I play ', edition: 'I play ', version: 'I play ', constraints: '' } as const;
interface Clause { words: string; asked: boolean }
/** The request as clauses of the player. An explicit field stands for a sentence, a hint of the frontend for none. */
function playerClauses(player: GamingProgressionInput): Clause[] {
  const fields = (Object.keys(FIELDS) as Array<keyof typeof FIELDS>).filter(name => (player.contextOrigins?.[name] ?? 'explicit') === 'explicit')
    .flatMap(name => [player[name] ?? []].flat().map(value => FIELDS[name] + value));
  return plain([player.prompt, ...fields, 'I play ' + (player.game ?? '')].join('\n')).split(SENTENCE).flatMap(sentence => {
    const question = /\?[!?"')\s]*$/u.test(sentence);
    const pieces = sentence.split(CLAUSE).map(spaced).filter(words => words.trim());
    // "When I beat the warden, what do I get?" asks for both. "Where do I go after the warden?" takes the warden for granted.
    return pieces.map((words, index) => ({ words, asked: ASKS.test(words) || question && (words.startsWith(' when ')
      || index === pieces.length - 1 && !REPORT.test(words) && !/ (?:i|we|my|our) /u.test(words)) }));
  });
}

/** What a clause says of a thing or a quotation, by the words that stand before it. */
const standingAfter = (before: string, { asked }: Clause, quote = ''): GamingPlayerStanding => OTHERS.test(before) ? 'unknown' : asked ? 'asked'
  : DENIES.test(before.replace(OWN_VERB, ' ')) ? 'denied' : SUPPOSES.test(before + quote) ? 'hypothetical' : WISHES.test(before + quote) ? 'planned' : 'affirmed';
/** A report counts more than a wish or a question, and a later one more than an earlier one. */
const strongest = (found: readonly GamingPlayerStanding[]): GamingPlayerStanding => found.filter(item => item === 'affirmed' || item === 'denied').at(-1)
  ?? (['planned', 'asked', 'hypothetical'] as const).find(item => found.includes(item)) ?? 'unknown';

/** "Then I beat him", "finally killed it". */
const BEAT_IT = new RegExp(`\\b(?:beat|${DONE}|${WON}) (?:it|him|her|them) `, 'u');
/** A name, but no short form such as PvP or DLC, or a level. */
const NAME = String.raw`[Ll]evel \d+|(?!\p{Lu}+\p{Ll}?\p{Lu}+\b|I\b)\p{Lu}[\p{L}\p{N}'-]+(?: (?:(?:of|the|in|to) ){0,2}\p{Lu}[\p{L}\p{N}'-]+)*`;
const NOUN = String.raw`\p{Ll}[\p{L}'-]+(?: \p{Ll}[\p{L}'-]+)?`;
const isNamed = (thing: string): boolean => new RegExp(`^(?:${NAME})$`, 'u').test(thing);

/** The words before a thing, where a clause speaks of it: "storm" is the Stormcaller, "Glass" the Glass Mill, and "the frost ring" is not the Ember Ring. */
function beforeThing(thing: string, words: string): string | undefined {
  const said = words.split(' ');
  const parts = spaced(thing).trim().split(' ').filter(word => !/^(?:of|the|in|to|level)$/u.test(word));
  const places = parts.map(word => said.findIndex(other => other === word || other === word + 's' || other.length > 4 && word.startsWith(other)));
  const found = places.filter(at => at > 0);
  // The last word of a name tells the kind of thing. It is not enough where the player gives it another attribute.
  const another = places.slice(0, -1).every(at => at < 1) && new RegExp(` (?:the|an?|my|our) \\S+ ${parts.at(-1)} `, 'u').test(words);
  if (!found.length || found.length < parts.length && (another || !isNamed(thing))) return;
  return said.slice(0, Math.min(...found)).join(' ') + ' ';
}

/** What the clauses that speak of a thing say of it. That a named thing is over needs a report, not the mere word. */
function standingOf(clauses: readonly Clause[], thing: string, over: boolean, isDeed = false): GamingPlayerStanding {
  let named = false;
  /** The player denies it in so many words. "Last night it was over in forty seconds" takes nothing of that back, and "then I beat him" does. */
  let denied = false;
  return strongest(clauses.flatMap<GamingPlayerStanding>(clause => {
    const before = beforeThing(thing, clause.words);
    if (before === undefined) {
      // "The warden was hard. I beat him." And "I looked for the key. I found it."
      const again = new RegExp(`^(.*? )(?:it|them${over ? '|he|him|she|her' : ''}) `, 'u').exec(clause.words)?.[1];
      return named && again && (over ? denied ? BEAT_IT : REPORT : holds('have|' + GAINED)).test(clause.words) && standingAfter(again, clause) === 'affirmed' ? ['affirmed'] : [];
    }
    named = true;
    const standing = standingAfter(before, clause);
    denied ||= standing === 'denied';
    // Who plans to sell the hull has it, and has not sold it.
    if (!over) return [!isDeed && HELD.test(before) ? 'affirmed' : standing === 'asked' && LACKS.test(before) ? 'planned' : standing];
    const after = clause.words.slice(before.length + spaced(thing).length - 2);
    if (isNamed(thing) && !ENDED.test(after) && (ACTS.test(after) || !REPORT.test(clause.words) && !FINISHED.test(before))) return [];
    return [DENIED_AFTER.test(after) ? 'denied' : standing];
  }));
}

/** The standing of a phrase in the player's own words. A denial inside a quotation is part of it, and "the warden is dead" affirms "beat the warden" too. */
export function gamingPlayerStanding(player: GamingProgressionInput, phrase: string): GamingPlayerStanding {
  const clauses = playerClauses(player);
  const quote = spaced(phrase);
  const found = clauses.flatMap((clause, index) => {
    const at = (' ' + clauses.slice(index).map(({ words }) => words.slice(1)).join('')).indexOf(quote);
    return quote.trim() && at >= 0 && at < clause.words.length - 1 ? [standingAfter(clause.words.slice(0, at + 1), clause, quote)] : [];
  });
  if (found.length) return strongest(found);
  const thing = new RegExp(`(?<=\\p{Ll} )(?:${NAME})`, 'u').exec(phrase)?.[0] ?? new RegExp(`(?<=\\b(?:the|my) )${NOUN}`, 'u').exec(phrase)?.[0];
  return thing ? standingOf(clauses, thing, holds(OVER).test(phrase), new RegExp(`^(?:${PAST})\\b`, 'iu').test(phrase) && !holds('have|had|' + GAINED).test(phrase)) : 'unknown';
}

/** What a whole clause does with what it says. "Sold my jump drive" and "I had the lamp" tell of what is gone. */
const GONE = holds('lost|sold|traded|missed|missing|wiped|had');
const clauseStanding = (clause: Clause): GamingPlayerStanding => { const standing = standingAfter(clause.words, clause); return standing === 'affirmed' && GONE.test(clause.words) ? 'denied' : standing; };

/** What an answer takes for granted: "since you beat the warden". */
const TAKEN = /(?:\b(?:now that|since|because)|\byou (?:said|mentioned|told me)(?: that)?) $/iu;
const BEGINS = new RegExp(`(?:^[\\W\\d]*|[,;:!?] )(?:(?:${JOINS}|${ADVERB}) )*$`, 'iu');
/** Between "you" and the thing. After "have" any other verb in the past can stand. */
const LINK = `(?:${ADVERB}|the|an?|your|both|all|at|in|on|to(?! (?:beat|own|play))|of|with|up|down|out|past|through|not(?! only)|never|do|did|own|owned|are|were|play|playing|using|wearing|beat|${DONE}|${GAINED}) `;
const CLAIM = new RegExp(`^(?:${LINK})*(?:(?:have|had) (?:${LINK})*(?:\\S+ed )?(?:${LINK})*)?$`, 'u');
/** "You beat the warden by staying close" is a rule. The present tense tells of the player only as a reason: "you beat the warden, so rest". */
const REPORTED = holds(`already|still|finally|recently|(?:just|now|also) (?!beat\\b)|${DONE}|${GAINED}`);
const REASON = /^[^,.;:!?]*,? so\b/u;
const RULE = holds(`${CONDITION}|until|before(?= (?:you|he|she|it|they|the) )|when|while|after|since|because|now that|by|as an?|start|beginning`);
/** "With the warden down", "now that the warden is dead". */
const OVER_NOW = new RegExp(`(?<=^|[ ,])([Ww]ith|[Nn]ow that|[Ss]ince|that) (?:the )?(${NAME})(?: (?:is|are))?(?: (?:already|finally|now))? (?:${DONE}|${STATE})(?=[,.!;]|$| and )`, 'gmu');

/** What an answer says about "you" as a fact, where it names the thing directly after the verb. */
function claimsOf(answer: string) {
  const text = plain(answer).replace(/\bhave got\b/gu, 'have').replace(/\bas an? (level \d+)/giu, 'since you are $1,')
    .replace(OVER_NOW, (_match, opener: string, thing: string) => (/^with$/iu.test(opener) ? 'now that' : opener) + ' you have beaten ' + thing);
  return [...text.matchAll(/\b[Yy]ou /gu)].flatMap(({ index }) => {
    const [earlier, rest] = [text.slice(0, index), text.slice(index + 4)];
    const lead = earlier.split(SENTENCE).at(-1)!;
    const taken = TAKEN.test(lead);
    if (!taken && !BEGINS.test(lead) || RULE.test(lead.replace(TAKEN, ''))) return [];
    const quotes = /\b(?:said|mentioned|told me)(?: that)? $/u.test(lead);
    // A thing without a name counts where it ends the clause. "The part that you like" can be anything.
    const noun = `(?:the|your|this|that${quotes ? '|an?' : ''}) )(?!(?:new )?(?:${NEWCOMER})\\b)(${NOUN}?)(?=(?: (?:${ADVERB}))?(?:[,.;:!?]|$| (?:in|on|at|from|with) ))`;
    const [all, between, thing] = [`^((?:\\p{Ll}+ ){1,7}?)(${NAME})`, `^((?:\\p{Ll}+ ){1,6}?${noun}`].map(shape => new RegExp(shape, 'u').exec(rest)).find((match, at) => match && (CLAIM.test(match[1]) || quotes && !at)) ?? ['', ''];
    const [after, ending] = /^([^,;:.!?\n]*)[^.!?\n]*[.!?]?/u.exec(rest.slice(all.length))!;
    if (!thing || RULE.test(ending) || !taken && (after.endsWith('?') || !REPORTED.test(between) && (!REASON.test(after) || /\bhave $/u.test(between)))) return [];
    const kind = !CLAIM.test(between) || /\b(?:are|were|play|playing)\b/u.test(between) ? 'is' : holds(OVER).test(between) ? 'over' : holds(GAINED).test(between) ? 'got' : 'has';
    const since = /\bnow\b/iu.test(lead + between) ? 'now' : /\b(?:already|also)\b/u.test(between + ending) ? 'already' : 'before';
    return [{ thing, kind, since, quotes, denied: /\b(?:not|never)\b/u.test(between), earlier }];
  });
}

/** An answer can know the name of what the player only describes: "I beat the first boss". */
function hasBeatenNameless(player: GamingProgressionInput): boolean {
  const [described = ''] = new RegExp(`\\b(?i:beat|${DONE}|past) (?:the|that|this|my|an?) \\p{Ll}+(?: \\p{Ll}+)?(?! \\p{Lu})`, 'u').exec(plain(player.prompt)) ?? [];
  return gamingPlayerStanding(player, described) === 'affirmed';
}

/** A part of what the player wrote, in plain words and without contractions. */
export interface GamingToldClause {
  words: string;
  /** What the clause does with what it says. */
  standing: GamingPlayerStanding;
}
/** What the player has told, an answer in the same plain words, and whether the player affirms that a named thing is over or in the own hands. */
export function readGamingPlayerTold(answer: string, player: GamingProgressionInput): { answer: string; clauses: GamingToldClause[]; affirms: (name: string, over: boolean) => boolean } {
  const clauses = playerClauses(player);
  const nameless = hasBeatenNameless(player);
  return { answer: plain(answer).replace(/\bhave got\b/gu, 'have'), clauses: clauses.map(clause => ({ words: clause.words, standing: clauseStanding(clause) })),
    affirms: (name, over) => standingOf(clauses, name, over) === 'affirmed' || over && nameless && !clauses.some(({ words }) => beforeThing(name, words) !== undefined) };
}

/** Whether a text for the player names a thing that the player has, is or has beaten, and that the player has not said. */
export function claimsGamingPlayerState(answer: string, player: GamingProgressionInput): boolean {
  const clauses = playerClauses(player), nameless = hasBeatenNameless(player);
  return claimsOf(answer).some(({ thing, kind, since, quotes, denied, earlier }) => {
    const speaks = (words: string) => beforeThing(thing, words) !== undefined;
    const spoken = clauses.some(({ words }) => speaks(words));
    const standing = standingOf(clauses, thing, kind === 'over');
    if (denied || standing === 'affirmed') return denied && standing === 'affirmed';
    // A place or a class only has to be the player's own word.
    if (kind === 'is' ? spoken : standing === 'asked' && kind !== 'over' && (!isNamed(thing) || kind === 'has' && since !== 'already' && !quotes)) return false;
    if (since === 'now' && standing === 'hypothetical' || standing === 'unknown' && !quotes && !spoken && !isNamed(thing) || nameless && !spoken && kind === 'over' && since !== 'already') return false;
    // What is so "now" can be the result of any step of the answer before it, and what is so "already" of none.
    return since === 'already' || !earlier.split(/[.!?,;:\n]+/u).map(spaced).some(step => speaks(step) || since === 'now' && (step.split(' ').length > 4 || / (?:him|her|it|them) /u.test(step)));
  });
}

const OPENS_STATEMENT = begins(String.raw`(?:${PRONOUN}|my|our|there|this|that|these|those|every\p{L}+|no(?:body|thing)|am|was|were|have|(?!during)\p{L}+ing|${PAST})(?= (?!too\b|as well\b|also\b)\S)`);
const WITH_VERB = new RegExp(String.raw`^(?:(?:the|an?) )?(?:[\p{L}\p{N}'-]+ ){1,4}?(?:is|are|was|were|has|have|does|do|did|will|would|can|could|should|keeps?|says?|said|${PAST})\b \S`, 'iu');
/** "The map shows the way": a word before "the" that is no small one is a verb. */
const WITH_OBJECT = /^(?:(?:the|an?) )?(?:[\p{L}\p{N}'-]+ ){1,3}(?!(?:in|at|on|of|from|with|for|to|and|or|by|near|behind|under|after|before|than|as|about|into|per|out|up|down|off|over|back|away|also|just|only|all|both)\b)[\p{L}'-]+ (?:the|an?|me|us|you|my|your|it|him|her|them)\b/iu;
const ORDER = /^\p{L}+ (?:the|an?|its|it|them|their|this|that|these|those|my|me|both|all|each|every|any|some)\b/iu;
const PLAYER = new RegExp(String.raw`^(?=.*\b(?:${NEWCOMER}|veteran|playthrough|(?:level|lvl) \d+)\b)(?:[^ ?]+(?: |$)){1,5}$`, 'iu');

/** Whether a sentence of a request only tells of the player or the situation: "I keep dying", "my flask is empty", "finished the mill", "level 40 archer here". */
export function isGamingPlayerStatement(sentence: string): boolean {
  const text = plain(sentence).trim();
  return OPENS_STATEMENT.test(text) || WITH_OBJECT.test(text) || WITH_VERB.test(text) && !ORDER.test(text) || PLAYER.test(text);
}
