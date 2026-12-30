import { claimsGamingPlayerState, readGamingPlayerTold, type GamingToldClause } from './gamingPlayerStatements.js';
import type { GamingProgressionInput } from './gamingProgressionPolicy.js';
import { gamingSameWord } from './gamingReadingPassages.js';
import { gamingSourceTopicTerms } from './gamingRetrievalPolicy.js';

// Past forms without "-ed", a closed part of the grammar. Those that are present tense as well, such as "put", need "have" before them.
const PAST = 'became|began|broke|brought|built|bought|caught|chose|came|dealt|dug|did|drew|drove|ate|fell|fed|felt|fought|found|flew|froze|got|gave|went|grew|held|kept|knew|laid|led|left|lent|lost|made|met|paid|ran|rode|rose|sold|sent|shot|sat|slept|spent|stood|stole|swam|took|taught|threw|woke|wore|won';
const DONE = PAST + '|proven|shown|known|dealt|torn|learnt|beaten|become|begun|broken|chosen|come|cut|done|drawn|driven|eaten|fallen|flown|frozen|gotten|given|gone|grown|hit|put|set|run|ridden|risen|seen|stolen|taken|thrown|woken|worn|been';
const REGULAR = String.raw`(?!(?:n|f|sp|br|bl|s|exc|proc|succ|ind)eed\b|(?:emb|sh|w|b|r)ed\b)\p{L}{2,}ed`;
const SOON = '(?:already|just|now|also|finally|recently|still|only|even|yet|all|both|clearly|obviously|probably) ';
/** What the player said, wanted or felt is no progress. */
const SPEAKS = /^(?:said|mentioned|told|asked|wanted|needed|described|meant|noticed|looked|seemed|liked|expected|hoped|planned|wrote|sounded|used|felt)\b/u;
/** Words for nothing that can be had or done: "you made a good choice", "you've done the hard part". */
const EMPTY = /^(?:thing|things|part|choice|call|way|job|point|question|idea|work|start|time|times|luck|lot|bit|kind|reason|problem|right|wrong|best|hang|feel|basics|rest|trick|hard|easy|good|great|well|fun|game|weapon|gear|item|items|class|character|build|chance|enough|money|health|stamina|level|turn|try|tries|first|last|next|again|far|here|there|today|tonight|yet|already|now|ever|since|also|back|away)$/u;
const OPEN = /\b(?:if|unless|once|when|whenever|until|till|before|after|as soon as|as long as|by the time|every time|each time|whether|suppose|assuming|imagine|in case|which|what|where|how|would|could|might|may|will|should|can|never|not|no)\b/iu;
/** What makes a statement a rule: "the first phase is over when he roars". */
const RULES = /\b(?:if|unless|once|when|whenever|until|till|before|after|as soon as|would|could|might|may|will|should|can|never|not|no)\b/iu;
const OPENS = /^\W*(?:(?:and|but|or|so|then|even|only) )*(?:if|unless|once|when|whenever|until|till|before|after|as soon as|as long as|by the time|suppose|assuming|imagine|in case|should)\b/iu;
const THING = String.raw`[\p{L}\p{N}'’ -]{2,48}?`;
const START = String.raw`(?:^|[,;:.!?] |\b(?:and|but|so|because|since|now that|that|as|with) )`;
const WON = String.raw`(?:cleared|finished|beaten|defeated|completed|conquered|won|done|dead|down|over|history|behind (?:you|us)|out of the way|taken care of|no longer an? (?:threat|problem))`;

/** What happens to somebody who is beaten. "Lost his ship long ago" is the story of the game. */
const GONE = '(?:fell|fallen|died|dropped|collapsed|surrendered|yielded|perished|crumbled|went down|gone down|gave (?:up|way|in)|given (?:up|way|in)|left behind|let go|(?:is|was|been) (?:the (?:last|first|final|hardest|worst|toughest)|beaten|defeated|slain|killed|finished))';

const contentOf = (text: string) => gamingSourceTopicTerms(text).filter(word => !EMPTY.test(word) && (word.length > 2 || /\d/u.test(word)));
const holds = (words: readonly string[], word: string) => words.some(other => gamingSameWord(word, other));

/**
 * Whether an answer tells the player a past that the player never told.
 *
 * "You got him on the thirtieth try", "nice work on Sister Halloran" and "the goggles in your pack" can be said in countless ways, and no
 * list of victories holds them all. What they share is their grammar: a verb in the past beside "you", a win that is "yours", a thing in
 * "your" hands, or a thing of the player's message that is over. Such a sentence needs words that the player has used for something that
 * is so. Words that the player only denies, plans, supposes or asks about are none. A condition, a question and a rule claim nothing.
 * `answer` and `clauses` are in plain words. `isSo` tells whether the player affirms that a named thing is over, or in the own hands.
 */
function tellsGamingHistory(answer: string, clauses: readonly GamingToldClause[], isSo: (name: string, over: boolean) => boolean): boolean {
  // "Since Oren is dead": the first word of a sentence is large whatever it is.
  const namesIn = (text: string) => [...new Set((text.match(/\p{Lu}[\p{L}'’-]+(?: \p{Lu}[\p{L}'’-]+)*/gu) ?? []).map(name => name.replace(/^(?:(?:Since|Because|Now|That|With|And|But|So|As|The|Your|You|After|Once|When|If|For|In|At|On|To|From|Good|Nice|Great) ?)+(?=\p{Lu}|$)/u, '')).filter(Boolean))];
  const isOver = (name: string) => isSo(name, true);
  const own = [...clauses.filter(({ standing }) => standing === 'affirmed').flatMap(({ words }) => contentOf(words)), ...namesIn(answer).filter(name => isOver(name) || isSo(name, false)).flatMap(contentOf)];
  const said = (kinds: readonly GamingToldClause['standing'][]) => clauses.filter(({ standing }) => kinds.includes(standing)).flatMap(({ words }) => contentOf(words)).filter(word => !holds(own, word));
  /** What the player has not reached, and what the player only asks about as well. */
  const refuted = said(['denied', 'planned', 'hypothetical', 'unknown']);
  const others = [...refuted, ...said(['asked'])];
  const spoken = clauses.flatMap(({ words }) => contentOf(words));
  /** "Who is he?" and "why is he so angry?" ask for the story, which is told in the past. */
  const asksStory = clauses.some(({ words }) => /\b(?:who|whose|why|story|lore|happened)\b/iu.test(words));
  const hasWon = clauses.some(({ words, standing }) => standing === 'affirmed' && new RegExp(String.raw`\b(?:${WON}|beat|killed|win|got|found|reached|made it|did it)\b`, 'u').test(words));
  const sentences = answer.split(/(?<=[.!?…]["')\]]*)\s+|\s*\n\s*/u);
  return sentences.some((sentence, at) => {
    if (/\?["')\]]*$/u.test(sentence) || OPENS.test(sentence)) return false;
    // What the answer has told the player to do before can be done here.
    const steps = sentences.slice(0, at).flatMap(contentOf);
    /** Whether the player has said it: with one of its words for something that is so, and with none for something that is not. */
    let hasGround = false;
    const isSaid = (text: string, known: readonly string[] = steps) => { const words = contentOf(text); return !words.length || words.some(word => holds([...own, ...known], word)) && !words.some(word => holds(others, word) && !holds(known, word)); };
    const leadOf = (index: number) => /(?:^|[,;:()] ?|\b(?:because|since|now that|that|and|but|so) )([^,;:()]*)$/iu.exec(sentence.slice(0, index))?.[1] ?? '';
    const find = (pattern: string) => [...sentence.matchAll(new RegExp(pattern, 'giu'))];
    // "You sided with them at the Breakwater", "the salt monopoly you won", "you've been down to the Sluice"
    for (const match of find(String.raw`\byou (?:${SOON})*(?:(?:have|had) (?:${SOON})*(${DONE}|${REGULAR})|(${PAST}|${REGULAR}))\b([^,.;:!?]*)`)) {
      const [, perfect, simple, rest] = match, verb = (perfect ?? simple).toLowerCase(), lead = leadOf(match.index);
      // What is so "now" can come from any step before it, and what follows from something that the player has said is a fact of the game.
      // "It killed you because you rolled too early" explains what the player asks about.
      if (hasGround || /\b(?:you|that|this|it|is|was|happens?|fails?|failed|lost|died?) because $/iu.test(sentence.slice(0, match.index)) || SPEAKS.test(verb) || OPEN.test(lead) || OPEN.test(rest) && !/^ (?:it|him|her|them)\b/iu.test(rest) || at > 0 && /\bnow\b/iu.test(sentence.slice(0, match.index) + match[0].slice(0, match[0].length - rest.length)) || /^got (?:to|this|it|the (?:wrong|right))\b/iu.test(verb + rest)) continue;
      const told = (/\b(?:the|that|those|these|both|your|an?) /iu.test(lead) ? lead : '') + ' ' + rest;
      if (!contentOf(told).length ? /^ (?:it|him|her|them)\b/iu.test(rest) && !hasWon && !steps.length : !isSaid(told)) return true;
      hasGround ||= /\b(?:since|because|now that) (?:you )?$/iu.test(sentence.slice(0, match.index));
    }
    // "The Loaded Dice you are holding", "the cloaks you all wear", "the goggles in your pack"
    for (const [, thing] of [...find(String.raw`\b(?:the|that|those|these|both) (${THING}) you (?:${SOON})*(?:are (?:carrying|holding|wearing|using|riding)|carry|wear|own|hold)\b`), ...find(String.raw`${START}(?:the|that|those|these|both|all) (${THING}) in your (?:\p{L}+ )?(?:pack|bag|pocket|hands?|inventory|backpack|belt|hold|stash)\b`)])
      if (contentOf(thing).length && !OPEN.test(thing) && !isSaid(thing, [])) return true;
    // "You are playing a Warpblade now", "you are at the Halden Ring", "welcome to floor 13"
    for (const match of [...find(String.raw`\byou (?:are|were) (?:${SOON})*(?:at|in|inside|past|through|playing|wearing|carrying|holding|using|docked|standing) ([^,.;:!?]*)`), ...find(String.raw`\bwelcome to ([^,.;:!?]*)`)])
      if (!OPEN.test(leadOf(match.index)) && contentOf(match[1]).some(word => holds(refuted, word) && !holds(steps, word))) return true;
    // "Your jump drive" after the player sold it, "the stag is yours", "being a Threadmage"
    for (const [, thing] of [...find(String.raw`\byour (${THING})(?=[,.;:!?]| (?:is|are|was|has|have|gets?|will|can|at|in|on|to|and|for|from|with)\b|$)`), ...find(String.raw`${START}((?:the|both|all|this|that) ${THING}) (?:is|are) (?:${SOON})*yours\b`), ...find(String.raw`${START}((?:the|both|all|this|that) ${THING}) belongs? to you\b`), ...find(String.raw`\b(?:being|as) an? (${THING})(?=[,.;:!?]|$| you\b)`),
      ...find(String.raw`\byou (?:${SOON})*(?:have|own|hold|carry|wear) (?:the|your|her|his|their|both|all|that|an?) (?!(?:wrong|right) )(${THING})(?=[,.;:!?]| (?:in|on|at|now|already|so|and|with|for|from)\b|$)`)
        // "Steal it! Now that you have the key" is what comes of the step before it.
        .filter(({ index }) => !(at > 0 && /\bnow\b/iu.test(sentence.slice(0, index))) && !OPEN.test(leadOf(index)))]) {
      const words = contentOf(thing);
      if (words.length && words.every(word => !/ings?$/u.test(word) && holds(refuted, word) && !holds(steps, word))) return true;
    }
    // "Your win in the Zephyr Cup", "nice work on Sister Halloran", "congratulations"
    const praise = find(String.raw`\b(?:(?:your|the|that) (?:\p{L}+ )?(?:win|victory|triumph)s? (?:over|against|in|at|on)|congrat\p{L}*|well (?:done|played)|(?:nice|good|great) (?:work|job|win|one)|(?:that|your|this) (?:first |last |big )?(?:win|victory|triumph|kill))\b([^.!?;:]*)`);
    if (praise.some(([, on]) => { const names = namesIn(on); return names.length ? !names.every(isOver) : !hasWon && !/^ \p{L}+ing (?:with|at|to|on) (?:it|that|this)\b/iu.test(on); })) return true;
    // "The Wick is cleared", "now that the battle is won". With "when" or "once" beside it, it is a rule.
    for (const match of find(String.raw`${START}(?:the |both |all )?(${THING}) (?:is|are|has been|have been) (?:${SOON})*${WON}(?=[,.;:!?]|$| (?:and|so|now)\b)`)) {
      const clause = leadOf(match.index + match[0].length), names = namesIn(match[1]);
      if (!RULES.test(clause) && !(at > 0 && /\bnow\b/iu.test(clause)) && contentOf(match[1]).length && (names.length ? !names.some(isOver) : !isSaid(match[1]))) return true;
    }
    // Somebody whom the player has not beaten does things, and has done none: "since Mother Tallow fell", "Maud was the last of them", "the ring that she dropped".
    const open = namesIn(answer).filter(name => !isOver(name) && contentOf(name).slice(-1).some(word => holds(refuted, word)));
    if (open.length && [...open.map(name => String.raw`\b${name}`), String.raw`\b(?:he|she)`].some(who => find(String.raw`${who} (?:${SOON})*(?:(?:has|had) (?:${SOON})*(?:${DONE}|${REGULAR})|${asksStory ? GONE : String.raw`${PAST}|${REGULAR}|was the`})\b(?! (?:for|in love|you|your|me)\b)`).some(match => !OPEN.test(leadOf(match.index))))) return true;
    // "With the bridge repaired", "the bridge stands again": what the player has not done yet is done. That the stairs are blocked is what the player has said.
    if (find(String.raw`(?:\bwith (?:the|your|both|all) (${THING})|${START}(?:the|your|both|all) (${THING}) (?:is|are|has been|have been)) (?:${SOON})*(${DONE}|${REGULAR}|open|free|complete|ready|safe|whole)(?=[,.;:!?]|$| (?:and|so|now|again)\b)`).some(match => { const words = contentOf(match[1] ?? match[2]);
      return words.length > 0 && words.every(word => holds(refuted, word) && !holds(steps, word)) && !holds(spoken, match[3].toLowerCase()) && !OPEN.test(leadOf(match.index)); })) return true;
    // "The credits rolled", "three wins took you to gold"
    if (find(String.raw`\b(?:since|now that|because) the (${THING}) (?:${PAST}|${REGULAR})\b(?! (?:you|your)\b)`).some(([, thing]) => contentOf(thing).length > 0 && contentOf(thing).every(word => holds(refuted, word)))) return true;
    return find(String.raw`((?:^|[,;:.!?] )[^,;:.!?]{3,60}?) (?:${PAST}|${REGULAR}) you (?:all |straight |right )?(?:to|into|past|through|out of)\b([^,.;:!?]*)`).some(([, lead, rest]) => !OPEN.test(lead) && !isSaid(lead + ' ' + rest));
  });
}

/** Whether a text for the player states something about the player that the player has not said. */
export function inventsGamingPlayerState(answer: string, player: GamingProgressionInput): boolean {
  const told = readGamingPlayerTold(answer, player);
  return tellsGamingHistory(told.answer, told.clauses, told.affirms) || claimsGamingPlayerState(answer, player);
}
