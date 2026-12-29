import { hasUsefulGamingProgressValue, type GamingProgressionInput } from './gamingProgressionPolicy.js';

/**
 * What the player's own words say about the player, and what an answer claims.
 *
 * A word alone establishes nothing: "I have not beaten the warden", "if I beat the
 * warden" and "do I need to beat the warden?" hold the same ones. Each clause is read
 * for who it is about, for what it says of a thing, and for what stands before that: a
 * denial, a wish, a question or a condition. An answer is read in the same way, and what
 * it states about the player has to stand in the player's words.
 */
export type GamingPlayerStanding = 'affirmed' | 'denied' | 'planned' | 'asked' | 'hypothetical' | 'unknown';

// ---------------------------------------------------------------- closed word classes

const ADVERB = 'already|just|now|also|still|only|even|finally|recently|then|once|twice|ever|really|actually|currently|basically|both|all|long|since|pretty|much|easily|quickly|literally|technically|previously|earlier|successfully|definitely|certainly|safely|personally';
const AUXILIARY = 'have|has|had|am|are|is|was|were|be|been|do|did|does|will|would|can|could|may|might|must|should|shall';
const DENIES = String.raw`not(?! (?:only|just)\b)|never|no|almost|nearly|barely|hardly|unable|fail|failed|yet`;
const PLANS = 'want|wanted|wants|need|needed|needs|hope|hoping|plan|planning|planned|try|trying|tried|going|will|shall|must|should|wish|aim|aiming|intend|intending|ready|about|like|love|supposed|to';
const DOUBTS = 'would|could|might|may|can|maybe|perhaps|probably|possibly|presumably';
const PRONOUN = 'I|we|you|he|she|it|they';
const QUESTION = 'how|what|which|who|whom|whose|where|when|why';
/** What follows is taken for granted: "since I have the key", "now that you are here", "good that you kept it". */
const GRANTED = String.raw`now that|because|since|given that|seeing (?:that|as)|considering(?: that)?|although|though|even though|(?:good|great|glad|nice|happy|lucky) (?:thing |to (?:see|hear) )?(?:that )?(?=(?:I|we|you|my|our|your)\b)|(?<!\b(?:as \p{L}+|such|same) )as(?= (?:I|we|you|my|our|your)\b)`;
const SITUATION = 'when|whenever|once|after(?! (?:that|this)\\b)|as soon as|by the time|while';
const CONDITION = `if|unless|until|till|before|whether|suppose|supposing|assuming|assume|imagine|say|provided|as long as|in case|${SITUATION}`;
const CONNECT = String.raw`(?:(?:and|but|or|so|then|yet|also|plus|well|ok|okay|yes|no|great|nice|hey|hi|hello|anyway|btw|even|only|just|right|shortly|immediately|please)\b[ ,]*)*`;
/** A verb that reports: "ended", but not "need", and the irregular verbs whose form is not also the present one. */
const REPORTS = String.raw`\p{L}*[^\P{L}e]ed|been|beaten|became|began|begun|blew|blown|bound|broke|broken|brought|built|burnt|bought|caught|chose|chosen|came|dealt|did|done|dug|drew|drawn|drank|drunk|drove|driven|ate|eaten|fell|fallen|felt|fought|found|fled|flew|flown|forgot|forgotten|froze|frozen|gave|given|went|gone|got|gotten|grew|grown|had|heard|held|hid|hidden|kept|knew|known|laid|led|left|lent|lit|lost|made|meant|met|overcame|paid|ran|rode|ridden|rang|rung|rose|risen|said|saw|seen|sold|sent|shot|shown|sank|sunk|sat|slept|slew|slain|spoke|spoken|spent|stood|stole|stolen|stuck|struck|swam|swept|took|taken|taught|told|thought|threw|thrown|understood|woke|woken|wore|worn|won|wrote|written`;

type Relation = 'done' | 'has' | 'raised' | 'at';
/** The few kinds of progress that many words name. `verb` says it of a person, `state` of the thing itself. */
const WORDINGS: Record<Relation, { verb: string; state?: string }> = {
  done: { verb: String.raw`beat(?:en|ing|s)?|(?:defeat|kill|clear|finish|conquer|destroy|solo|fell|best)(?:s|ed|ing)?|down(?:ed|ing)|complet(?:es?|ed|ing)|slay(?:ing)?|slew|slain|overcome|overcame|dealt with|(?:tak(?:e|en|ing)|took)(?= (?:down|out)\b| [^,]{1,40} (?:down|out)\b)|(?:get(?:ting)?|got|gotten|(?:made|mak(?:e|ing)) it) (?:past|through|out of|rid of)|(?:done|through) with|past`,
    state: 'dead|down|done|gone|over|beaten|defeated|killed|slain|cleared|completed|finished|destroyed|behind (?:me|us|you)|out of (?:the|my|our|your) way' },
  // "I have beaten", "I have not yet seen" and "I have to" own nothing.
  has: { verb: String.raw`(?:have|has|had)(?! (?:(?:${ADVERB}|${DENIES}) )*(?:to|${REPORTS})\b)|own(?:s|ed)?|get(?:s|ting)?|got|gotten|find(?:s|ing)?|found|buy(?:s|ing)?|bought|(?:obtain|collect|earn|unlock|open|loot|craft|equip+|grab+)(?:s|ed|ing)?|(?:acquir|receiv)(?:es?|ed|ing)|pick(?:s|ed|ing)? up|tak(?:es?|ing)(?! (?:down|out|care)\b)|carr(?:y|ies|ied|ying)|us(?:es?|ing)|wield(?:s|ing)?|wear(?:s|ing)?|running`,
    state: 'unlocked|opened|mine|ours|yours|in (?:my|our|your) (?:inventory|pocket|bag|pack|possession)' },
  raised: { verb: 'upgrad(?:es?|ed|ing)|max(?:ed|ing)?(?:[ -]out)?|level(?:l?ed|l?ing)? up|levell?ed|(?:reinforc|enhanc)(?:es?|ed|ing)', state: '(?:fully )?upgraded|maxed(?:[ -]out)?' },
  at: { verb: 'reach(?:ed|ing)?|enter(?:ed|ing)?|arriv(?:ed?|ing) (?:at|in)|(?:get|got|gotten|(?:made|make) it|go|went|gone|come|came|head(?:ed|ing)?|travel(?:l?ed)?|been) (?:in|into|to)|(?:am|are|be|was|were)(?: (?:stuck|lost|standing|still|now|currently|already|back))* (?:at|in|inside|near|on|by)' }
};
const RELATIONS = Object.keys(WORDINGS) as Relation[];
const COPULA = String.raw`(?:(?:will|should|must|would|could|might|may|can|has|have|had)(?: (?:${ADVERB}|not))* )?(?:is|are|was|were|be|been|got|gets) (?:(?:${ADVERB}|${DENIES}|${DOUBTS}) )*`;

const pattern = (source: string) => new RegExp(source, 'iu');
const perRelation = (source: (wording: { verb: string; state: string }) => string) =>
  Object.fromEntries(RELATIONS.map(relation => [relation, pattern(source({ state: '(?!)', ...WORDINGS[relation] }))])) as Record<Relation, RegExp>;
const VERB = perRelation(({ verb }) => `^(.*?)\\b(${verb})\\b(.*)$`);
const THING = perRelation(({ state }) => `^(?:.*\\b(?:that|because|since|as|if|when|once|after|while|with)\\b )?(.+?) (${COPULA})(?:${state})\\b(?! (?:to|at|there|on|by)\\b)`);
const ASKS = pattern(`^${CONNECT}(?:(?:${QUESTION})\\b|(?:${AUXILIARY}) (?:${PRONOUN}|my|our|your|the|there|this|that|an?)\\b)`);
const MARKER = pattern(`^${CONNECT}(?:(${GRANTED})|(${SITUATION})|(${CONDITION}))\\b`);
const holdsAny = (list: string) => pattern(`\\b(?:${list})\\b`);
const [DENIAL, PLAN, DOUBT, REPORT] = [holdsAny(DENIES), holdsAny(PLANS), holdsAny(DOUBTS), pattern(`^(?:${REPORTS}|past)\\b`)];
/** What can stand between "I" and the verb. Any other word means that the verb belongs to something else. */
const BETWEEN = new Set(`${ADVERB}|${AUXILIARY}|${PLANS}|${DOUBTS}|not|never|no|almost|nearly|barely|hardly|unable|fail|failed|yet|manage|managed|able|start|started|got`.split('|'));
const EXCEPT = pattern(String.raw`\b(?:but not|except(?: for)?|besides|other than|apart from|aside from|without|instead of|rather than|not)\b`);

// ---------------------------------------------------------------- clauses

const SENTENCE = /(?<=(?<!\b(?:St|Mr|Mrs|Dr|vs|No|Lv|approx))[.!?…]["')\]]*)\s+|\s*\n+\s*/u;
/** A clause begins after a stop, at a marker, or where "and" is followed by a subject of its own. */
const CLAUSE = pattern(String.raw`[,;:]\s+|\s+[-–—]{1,2}\s+|\s*[()]\s*`
  + String.raw`|\s+(?=(?:and|but|so|or|yet|then|plus) (?:(?:${ADVERB}) )*(?:${PRONOUN}|my|our|your|there|${QUESTION}|do|does|did|is|are|can|could|should|would|will)\b)`
  + String.raw`|\s+(?=(?:even |only |just |right |shortly |immediately )?(?:${CONDITION}|${GRANTED})\b)`);
/** "When I beat the warden he dropped a key." */
const SECOND_SUBJECT = pattern(`(?<=^${CONNECT}(?:${SITUATION}|if|because|since|now that) (?:(?:${PRONOUN}) )?[^]{4,200}?)(?<!\\b(?:said|me|mentioned|wrote|that|think)) (?=(?:${PRONOUN}) )`);
/** "The hound, the lamp and Oren": an entry of a list, which belongs to the clause before it. */
const ENTRY = /^(?:and |or )?(?:(?:the|an?|my|your|our|some|\d+) [\p{L}\p{N}' -]{1,40}|\p{Lu}[\p{L}\p{N}'-]+(?: (?:of |the )*\p{Lu}[\p{L}\p{N}'-]+)*|[\p{L}'-]+)(?: (?:and|or) (?:(?:the|an?|my|your|our) )?[\p{L}\p{N}'-]+(?: [\p{L}'-]+){0,2})?[.!?]*$/u;
const NO_ENTRY = holdsAny(`${QUESTION}|${PRONOUN}|${AUXILIARY}|now|next`);
const MAX_CLAUSE_CHARS = 400;

/** Contractions in full, also where a player leaves out the apostrophe. */
function plain(text: string): string {
  return text.normalize('NFKC').replace(/[’‘]/gu, "'").replace(/[*_#>|\\[\]]+/gu, ' ')
    .replace(/\bcan(?:'t|t|not)\b/giu, 'can not').replace(/\bwon'?t\b/giu, 'will not')
    .replace(/\b(have|has|had|is|are|was|were|do|does|did|would|could|should)n'?t\b/giu, '$1 not')
    .replace(/\bI'?m\b/giu, 'I am').replace(/\bI'?ve\b/giu, 'I have').replace(/\byou'?re\b/giu, 'you are').replace(/\byou'?ve\b/giu, 'you have')
    .replace(/'re\b/giu, ' are').replace(/'ve\b/giu, ' have').replace(/'ll\b/giu, ' will').replace(/'d\b/giu, ' would')
    .replace(/\b(he|she|it)'s\b/giu, '$1 is').replace(/\b(?:has|have) (?:finally |already |now |just )?(?:fallen|died)\b/giu, 'is dead')
    .replace(BE_AFTER_NAME, ' is ').replace(/[ \t]+/gu, ' ');
}
const BE_AFTER_NAME = new RegExp(`'s (?=(?:(?:${ADVERB}|not) )*(?:${WORDINGS.done.state})\\b)`, 'giu');

/** The words of a text without articles, plurals and possessives. */
function wordsOf(text: string): string[] {
  return (plain(text).toLowerCase().replace(/'s\b/gu, '').replace(/(\d),(?=\d{3}\b)/gu, '$1').match(/[\p{L}\p{N}]+/gu) ?? [])
    .filter(word => !/^(?:the|an?|s)$/u.test(word)).map(word => word.length > 3 ? word.replace(/ies$/u, 'y').replace(/(?<![su])s$/u, '') : word);
}

type Speaker = 'player' | 'answer';
interface Clause { text: string; sentence: number; mood: 'stated' | 'asked' | 'supposed'; opener?: 'granted' | 'now' | 'situation' }

function readClauses(text: string, speaker: Speaker): Clause[] {
  return plain(text).split(SENTENCE).flatMap((sentence, at) => {
    const pieces: string[] = [];
    const parts = sentence.split(CLAUSE).map(item => item.trim().slice(0, MAX_CLAUSE_CHARS)).filter(Boolean);
    parts.forEach((piece, index) => {
      // What ends "because you are slow, the heavy frame" is the main clause and no entry.
      if (pieces.length && ENTRY.test(piece) && !NO_ENTRY.test(piece) && !(index === parts.length - 1 && MARKER.test(parts[0]))) pieces[pieces.length - 1] += ', ' + piece;
      else pieces.push(...piece.split(SECOND_SUBJECT));
    });
    let supposed = false;
    const clauses = pieces.map<Clause>((piece, index) => {
      const [, granted, situation, condition] = MARKER.exec(piece) ?? [];
      // "If I beat the warden and I get the key": the condition holds for both.
      supposed = granted ? false : Boolean(situation ?? condition) || supposed && /^(?:and|or)\b/iu.test(piece);
      const asked = ASKS.test(piece) || /\?["')\s]*$/u.test(sentence) && index === pieces.length - 1 && !granted;
      const opener = granted ? /^now that$/iu.test(granted) ? 'now' : 'granted' : situation ? 'situation' : undefined;
      return { text: piece, sentence: at, mood: supposed ? 'supposed' : asked ? 'asked' : 'stated', ...(opener ? { opener } : {}) };
    });
    if (speaker === 'player') {
      // "After I beat the warden, I got lost" reports both.
      const told = clauses.some(({ text: said, mood, opener }) => mood === 'stated' && !opener && !PLAN.test(said) && !DOUBT.test(said));
      return clauses.map(clause => told && clause.opener === 'situation' ? { ...clause, mood: 'stated', opener: undefined } : clause);
    }
    // "If you have the key, you have unlocked the gate" and "you have the key once the bell rings" suppose both.
    return clauses.map((clause, index) => !clause.opener && (clauses.slice(0, index).some(({ mood }) => mood === 'supposed')
      || /^(?:even |only |just )?(?:if|when|whenever|once|unless|after|as soon as|by the time)\b/iu.test(clauses[index + 1]?.text ?? '')) ? { ...clause, mood: 'supposed' } : clause);
  });
}

function standingOf(clause: Clause, before: string): GamingPlayerStanding {
  // "I died and beat the warden" denies nothing of the second. "I want to rest and beat the warden" wishes both.
  const own = before.split(/\b(?:and|but|then|or)\b/iu).at(-1)!;
  const all = before.replace(/\b(?:managed|able) to\b/giu, ' ');
  return clause.mood === 'asked' ? 'asked' : clause.mood === 'supposed' ? 'hypothetical'
    : DENIAL.test(own) ? 'denied' : PLAN.test(all) ? 'planned' : DOUBT.test(all) ? 'hypothetical' : 'affirmed';
}
const flipped = (standing: GamingPlayerStanding): GamingPlayerStanding => standing === 'affirmed' ? 'denied' : standing === 'denied' ? 'affirmed' : standing;

// ---------------------------------------------------------------- things

/** A name, but no short form such as PvP or DLC, and no "The" at the beginning of a sentence. */
const NAME = /(?<![\p{L}\p{N}'])(?!\p{Lu}+\p{Ll}?\p{Lu}+\b|I\b|(?:The|An?|Your|My|Our|That|This|Those|These|Its|His|Her|Their)\b)\p{Lu}[\p{L}\p{N}'-]+(?: (?:(?:of|the|in|to) ){0,2}\p{Lu}[\p{L}\p{N}'-]+)*/u;
const NUMBER = /(?<![\p{L}\p{N}])\+?\d[\d.,]*/u;
const PERSON = /^\s*(?:him|her|them|it|he|she|they)\b/iu;
const every = (what: RegExp, text: string): string[] => [...text.matchAll(new RegExp(what, 'gu'))].map(([match]) => match);
const BEGINS_TO_ASK = pattern(`^(?:${AUXILIARY}|${QUESTION})\\b`);
/** The names a clause speaks of. Its first word is only one where another name follows: "Captain Rusk", but not "Yes". */
const namesOf = (text: string): string[] => [...text.replace(BEGINS_TO_ASK, '').matchAll(new RegExp(NAME, 'gu'))]
  .filter(({ 0: name, index }) => index > 0 || name.includes(' ')).map(([name]) => name);
/** Things of every game and every player. Speaking of them states nothing in particular. */
const GENERIC = /^(?:gear|loot|gold|money|weapon|armou?r|item|equipment|experience|xp|progress|build|setup|class|character|skill|fight|enemy|boss|run|way|path|route|road|side|one|half|rest|most|hang|idea|basic|job|work|right|time|turn|game|level|area|world|quest|mission|story|map|point|step|start|beginning|end|part|thing|choice|option|decision|mistake|question|answer|problem|place|spot|rhythm|pattern|trick|ability|advantage|chance|stat|resource|material|currency|save|hand|ground|room|space|lead|edge|luxury|evening|day|night|morning|week|hour|minute|moment)$/u;

/** The noun of "the old charm in the vault", where the words can only mean one thing. */
function definiteNoun(object: string, plurals = false): string | undefined {
  const phrase = /^\s*(?:the|your|my|that|this|those|these) ((?:[\p{L}'-]+ ?){1,4})/iu.exec(object)?.[1].split(/ (?:in|at|on|of|from|with|for|to|and|or|by|near|behind|under|so|as|is|are|was|you|I|we|here|there|now|then|too|already|anyway|yet|again|today|instead|alone|well)(?: |$)/iu)[0].trim();
  const noun = phrase?.split(' ').at(-1)?.toLowerCase();
  if (!noun || !plurals && /(?<!s)s$/u.test(noun) || /\b(?:wrong|right|same|other|next|last|best|first)\b/iu.test(phrase!)) return;
  const [word] = wordsOf(noun);
  return word === undefined || GENERIC.test(word) || !hasUsefulGamingProgressValue(word) ? undefined : word;
}

/** Whether words hold a thing as it is named, in full or by the part that tells it from others: "Glass" is the Glass Mill, "the frost ring" is not the Ember Ring. */
function holds(object: string, said: readonly string[]): boolean {
  const names = every(NAME, object);
  const numbers = every(NUMBER, object).flatMap(wordsOf);
  if (names.length || numbers.length) return numbers.every(number => said.includes(number)) && names.every(name => {
    const parts = wordsOf(name);
    const own = name.includes(' of ') ? wordsOf(name.split(' of ').at(-1)!) : parts.length > 1 ? parts.slice(0, -1) : parts;
    return own.some(part => said.includes(part)) || parts.every(part => said.includes(part));
  });
  const noun = definiteNoun(object, true);
  return noun !== undefined && said.includes(noun);
}

/** What a clause says of a thing. `lead` stands before the subject, `between` before the verb, and neither where the thing itself is the subject. */
interface Fact { relation: Relation; object: string; standing: GamingPlayerStanding; clause: Clause; lead: string; between: string; verb?: string }

/** Things that are done, owned, raised or reached: by the player, or in themselves, as "the warden is dead". */
function readFacts(clauses: readonly Clause[], speaker: Speaker): Fact[] {
  const subjects = speaker === 'player' ? /\b(?:I|we)\b/giu : /\byou\b/giu;
  return clauses.flatMap((clause, at) => RELATIONS.flatMap(relation => {
    const facts: Fact[] = [];
    // "The warden was hard. I beat him": the pronoun stands for what was named last.
    const named = (thing: string) => PERSON.test(thing) ? [thing, (clauses.slice(0, at).filter(({ text }) => namesOf(text).length).at(-1) ?? clauses[at - 1])?.text ?? ''].join(' ') : thing;
    const add = (object: string, between: string, lead = '', verb?: string) => {
      const [main, ...others] = object.split(EXCEPT);
      const standing = standingOf(clause, between);
      facts.push({ relation, object: named(main), standing: /^\s*(?:no|none|zero|nothing|neither)\b/iu.test(main) ? flipped(standing) : standing, clause, lead, between, verb });
      // "Everyone except the warden", "the hound but not the warden".
      if (others.length) facts.push({ relation, object: others.join(' '), standing: flipped(standing), clause, lead, between, verb });
    };
    const subject = [...clause.text.matchAll(subjects)].at(-1);
    // Without a subject, a player speaks of the own person: "Just finished the mill."
    const predicate = subject ? clause.text.slice(subject.index + subject[0].length) : speaker === 'player' ? ' ' + clause.text.replace(MARKER, '') : '';
    const [, before = '', verb, rest = ''] = VERB[relation].exec(predicate) ?? [];
    // "I was beaten by the warden" and "the warden beat me" are defeats.
    const defeat = relation === 'done' && (/^\s*(?:me|us|by)\b/iu.test(rest)
      || /\b(?:am|are|is|was|were|be|been|got|get|being)(?: \p{L}+ly| just| already)*\s*$/iu.test(before) && /^(?:beaten|defeated|killed|slain|downed|bested|destroyed)$/iu.test(verb ?? ''));
    const direct = before.split(/\b(?:and|but|then|or)\b/iu).at(-1)!.split(/[ ,]+/u).every(word => !word || BETWEEN.has(word.toLowerCase()));
    if (verb && !defeat && (direct || speaker === 'player' && clause.mood === 'asked'))
      // "I am beating the warden" is no victory yet.
      add(rest, /ing\b/iu.test(verb) && relation !== 'has' ? before + ' about ' : before, subject ? clause.text.slice(0, subject.index) : '', verb);
    const [, thing, copula] = THING[relation].exec(clause.text) ?? [];
    if (thing && !/^(?:\p{L}+ )?(?:I|we|you|this|that|there|what|who|which)$/iu.test(thing)) add(thing.replace(pattern('^' + CONNECT), ''), copula);
    return facts;
  }));
}

// ---------------------------------------------------------------- the player

/** The request as sentences of the player. An explicit field stands for a sentence, a hint of the frontend for none. */
function playerSentences(player: GamingProgressionInput): string {
  const field = (name: 'lastCompletedObjective' | 'currentArea' | 'progressPoint' | 'class' | 'role' | 'constraints') =>
    (player.contextOrigins?.[name] ?? 'explicit') === 'explicit' ? [player[name] ?? []].flat() : [];
  // Another person's words stand in quotation marks. A name in them is the player's own.
  return [player.prompt.replace(/"[^"\n]*"|“[^”\n]*”/gu, quoted => holdsAny(PRONOUN).test(quoted) ? ' ' : quoted),
    ...field('lastCompletedObjective').map(value => 'I have finished ' + value), ...field('currentArea').map(value => 'I am at ' + value),
    ...field('progressPoint').flatMap(value => [value.replace(/^(?:(?:right|just|shortly|immediately) )?(?:after|past) /iu, 'I have finished '), 'I am at ' + value]),
    ...[...field('class'), ...field('role')].map(value => 'I play ' + value), ...field('constraints')].join('\n');
}

const OTHER_PERSON = /\b(?:(?:my|our) (?:\p{L}+ )?(?:friend|brother|sister|wife|husband|partner|son|daughter|kid|child|mate|guildmate|teammate|buddy|roommate|dad|mom|father|mother|cousin|colleague|leader)s?|he|she|they|says?|said|claims?|thinks?|told)\b/iu;
const FULL_CLAUSE = holdsAny(`${PRONOUN}|${AUXILIARY}|${PLANS}|${DOUBTS}`);
const OVER = pattern(`^${CONNECT}(.{1,60}?) (?:(?:${ADVERB}) )*(?:${WORDINGS.done.state})[.! ]*$`);

function playerFacts(clauses: readonly Clause[]): Fact[] {
  const asks = clauses.some(({ mood }) => mood === 'asked');
  return [...clauses.flatMap<Fact>(clause => {
    if (OTHER_PERSON.test(clause.text)) return [];
    const fact = (relation: Relation, object: string, standing: GamingPlayerStanding = 'affirmed'): Fact => ({ relation, object, standing, clause, lead: '', between: '' });
    const terse = clause.mood === 'stated' && !FULL_CLAUSE.test(clause.text);
    const over = terse ? OVER.exec(clause.text)?.[1] : undefined;
    const described = clause.mood === 'stated' && /^(?:my|our) (?:\p{L}+ )?(?:is|are|has|have)\b/iu.test(clause.text) && !PLAN.test(clause.text) && !DENIAL.test(clause.text);
    return [
      // "How do I sharpen my lantern hook?" The hook is the player's, whatever is asked about it.
      ...[...clause.text.matchAll(/\b(?:my|our) ((?:[\p{L}\p{N}'+-]+ ?){1,4})/giu)].map(([, object]) => fact('has', object)),
      // "How do I use the Ember Ring?" asks about a thing in the player's hands. "Can I use it on hard mode?" does not.
      ...[...clause.text.matchAll(/\bhow (?:do|can|should) (?:I|we) (?:use|wield|wear|operate|upgrade) (.+)$/giu)].map(([, object]) => fact('has', object)),
      // "I sold the lens" ends the ownership.
      ...[...clause.text.matchAll(/\bI (?:have |just |accidentally )*(?:lost|sold|dropped|broke|traded)(.+)$/giu)].map(([, object]) => fact('has', object, 'denied')),
      // "Warden down, what next?" And beside a question: "My build: ...", "Level 40, Ember Ring, no lamp yet."
      ...over ? [fact('done', over)] : terse && asks || described ? [fact('has', clause.text, /^(?:no|not|without)\b/iu.test(clause.text) ? 'denied' : 'affirmed')] : []];
  }), ...readFacts(clauses, 'player').filter(({ lead, clause, verb }) => !OTHER_PERSON.test(verb ? lead : clause.text.replace(/\b(?:he|she|they)\b/giu, ' ')))];
}

/** What the player's statements establish about one thing. A later report replaces an earlier one, and any report counts more than a wish or a question. */
function established(known: readonly Fact[], relation: Relation, object: string): Fact | undefined {
  const about = known.filter(fact => holds(object, wordsOf(fact.object)) && (fact.relation === relation
    // "I finally got the warden."
    || relation === 'done' && fact.verb?.toLowerCase() === 'got' && NAME.test(object) && wordsOf(object).includes(wordsOf(fact.object)[0]) && !/\b(?:down|to)\b/iu.test(fact.object)));
  return about.filter(({ standing }) => standing === 'affirmed' || standing === 'denied').at(-1)
    ?? (['planned', 'asked', 'hypothetical'] as const).flatMap(standing => about.filter(fact => fact.standing === standing)).at(0);
}

const WISHES = /\b(?:want|need|hope|plan|wish|aim|intend|would like|would love|going to|will)\b/iu;

/**
 * The standing of a phrase in the player's own words: the question and the
 * explicit context fields. Quoted words are taken from their clause: what stands
 * before them there decides, and a denial inside the quotation is part of it.
 * Other words for the same progress count too, so "beat the warden" is affirmed by
 * "the warden is dead". `planned` is every wish, need or intention.
 */
export function gamingPlayerStanding(player: GamingProgressionInput, phrase: string): GamingPlayerStanding {
  const clauses = readClauses(playerSentences(player), 'player');
  const said = clauses.flatMap((clause, at) => wordsOf(clause.text).map(word => ({ word, at })));
  const quoted = wordsOf(phrase);
  const found: GamingPlayerStanding[] = [];
  for (let start = 0; quoted.length && start + quoted.length <= said.length; start += 1) {
    if (!quoted.every((word, offset) => said[start + offset].word === word)) continue;
    const before = said.slice(0, start).filter(({ at }) => at === said[start].at).map(({ word }) => word).join(' ');
    if (OTHER_PERSON.test(before)) continue;
    const standing = standingOf(clauses[said[start].at], before);
    found.push(standing === 'affirmed' && WISHES.test(plain(phrase)) ? 'planned' : standing);
  }
  const known = playerFacts(clauses);
  for (const fact of readFacts(readClauses(phrase, 'player'), 'player')) {
    const standing = established(known, fact.relation, fact.object)?.standing;
    if (standing) found.push(fact.standing === 'denied' ? flipped(standing) : standing);
  }
  return found.filter(standing => standing === 'affirmed' || standing === 'denied').at(-1)
    ?? (['planned', 'asked', 'hypothetical'] as const).find(standing => found.includes(standing)) ?? 'unknown';
}

const BEGINS_LIKE_STATEMENT = pattern(`^${CONNECT}(?:(?:${ADVERB}) )*(?:${PRONOUN}|my|our|there|this|that|these|those|everyone|everything|nobody|nothing)\\b (?!too\\b|as well\\b|also\\b)\\S`);
const BEGINS_WITH_REPORT = pattern(`^(?:(?:${ADVERB}) )*(?:am|was|were|have|${REPORTS}|(?!during)\\p{L}+ing)\\b \\S`);
const HOLDS_VERB = pattern(`^(?:the |an? )?(?:[\\p{L}\\p{N}'-]+ ){1,4}?(?:is|are|was|were|has|have|does|do|did|will|would|can|could|should|keeps?|says?|${REPORTS})\\b \\S`);
/** "The map shows the way": a word before "the" that is no small one is a verb. */
const HOLDS_OBJECT = pattern(String.raw`^(?:the |an? )?(?:[\p{L}\p{N}'-]+ ){1,3}(?!(?:in|at|on|of|from|with|for|to|and|or|by|near|behind|under|after|before|than|as|about|into|per|out|up|down|off|over|back|away|also|just|only|all|both)\b)[\p{L}'-]+ (?:the|an?|me|us|you|my|your|it|him|her|them)\b`);
const BEGINS_WITH_ORDER = /^\p{L}+ (?:the|an?|its|it|them|their|this|that|these|those|my|me|both|all|each|every|any|some)\b/iu;

/** Whether a sentence of a request only tells of the player or the situation: "I keep dying", "my flask is empty", "finished the mill", "level 40 archer here". */
export function isGamingPlayerStatement(sentence: string): boolean {
  const text = plain(sentence).trim();
  return BEGINS_LIKE_STATEMENT.test(text) || BEGINS_WITH_REPORT.test(text) || HOLDS_OBJECT.test(text) || HOLDS_VERB.test(text) && !BEGINS_WITH_ORDER.test(text)
    || /\b(?:player|beginner|newbie|noob|newcomer|veteran|level \d+|lvl \d+|playthrough)\b/iu.test(text) && !text.includes('?') && text.split(' ').length <= 5;
}

// ---------------------------------------------------------------- an answer

/**
 * What an answer says that the player has done, owns or is. `strong` puts it as a fact.
 * `after` can also name the result of the steps before it, as "with the warden down" does,
 * and so does `now` where the player asked for the way there. `plain` can be a rule of the
 * game and counts only against the player's own words. `noun`: a thing without a name counts.
 */
interface Claim { relation?: Relation; object: string; standing: GamingPlayerStanding; clause: Clause; cue: 'strong' | 'now' | 'after' | 'plain'; noun?: boolean; quotes?: boolean }

const OPENING = pattern(`^${CONNECT}(?:(?:${GRANTED})[ ,]*)?(?:(?:${ADVERB})\\b[ ,]*)*you$`);
/** "Make sure you have the key", "the moment you beat the warden" and "by then you have the key" claim nothing. */
const UNCLAIMED = pattern(String.raw`^${CONNECT}(?:at|by|in|during|around|from|on|throughout)\b|\b(?:make sure|check|confirm|ensure|verify|see|assume|tell me|let me know|sounds? like|looks? like|seems?|as if|like|moment|minute|time|way|more|less|point|every|any|each|all|anything|everything|whatever|how|what|who|which|where)\b[^,]*$`);
const SAID = /\byou (?:said|told me|mentioned|wrote)(?: that)? $/iu;
/** What an answer can only know from the player: "since you are", "as you have", "because you play". */
const STATE = pattern(`^ (?:(?:${ADVERB}) )*(?:(?:are|were|own|play)\\b|have\\b(?! to\\b))`);
const DID = pattern(`^ (?:(?:${ADVERB}|have|had) )*?((?:have |had )(?:(?:${ADVERB}) )*(?:been \\p{L}+ing|put|set|cut|hit|let|read|shut|${REPORTS})|${REPORTS})\\b(.*)$`);
/** "You asked about the ring" speaks of the conversation, "you missed the lever" guesses at a cause. */
const NO_REPORT = /^(?:said|told|asked|mentioned|described|wrote|wanted|needed|meant|thought|knew|known|listed|named|gave|given|shared|liked|loved|enjoyed|noticed|learned|learnt|heard|saw|seen|decided|tried|considered|planned|hoped|started|began|begun|missed|forgot|forgotten|overlooked|died|been|had|did|done|used|looked|seemed|felt|got|gotten)$/iu;
/** "Go back to the door you came through." */
const MOVES = /^(?:came|went|entered|rested|walked|passed|arrived|left|stood|climbed|jumped|fell|rode|ran|spawned|landed)$/iu;
const FROM_THE_START = /\b(?:from|at|in) the (?:start|beginning)\b|\bby default\b/iu;
const WITH_STATE = perRelation(({ state }) => `(?:\\bwith|^${CONNECT}you have) ((?:(?!\\b(?:you|that)\\b)[^,]){1,60}?) (?:(?:${ADVERB}) )*(${state})\\b(?! (?:to|at|in|there|on|by|for|from|the|an?|your|its)\\b)`);
const HAVING = perRelation(({ verb }) => `^${CONNECT}having (?:(?:${ADVERB}) )*(?:${verb})\\b(.*)$`);
const PRAISE = perRelation(({ verb }) => `\\b(?:congrat\\p{L}*|well done|\\p{L}+ (?:job|work)) (?:on |for |with )?(?:(?:${ADVERB}) )*(?=\\p{L}+ing\\b)(?:${verb})\\b(.*)$`);

/** "The charm that" and "Grave Hound" before "you found" or "you are running". */
const thingBefore = (lead: string) => /\b(?:the|your|that|those|this|these) (?:(?:\d[\d.,]*|[\p{L}\p{N}'+-]+) ){1,4}?(?=(?:that |which )?$)/iu.exec(lead)?.[0]
  ?? namesOf(lead).filter(name => lead.replace(/(?:that |which )?$/iu, '').endsWith(name + ' ')).at(-1);

/** Claims with the player as the subject: "you beat the warden", "since you have the key", "the charm you found". */
function claimsOfSubject(clause: Clause, facts: readonly Fact[]): Claim[] {
  const subject = [...clause.text.matchAll(/\byou\b/giu)].at(-1);
  if (!subject) return [];
  const [lead, rest] = [clause.text.slice(0, subject.index), clause.text.slice(subject.index + 3)];
  const quotes = SAID.test(lead);
  const opens = OPENING.test(lead + 'you') || quotes;
  const granted = clause.opener !== undefined || quotes;
  const settled = /^(?: \p{L}+){0,2} already\b/iu.test(rest) && !UNCLAIMED.test(lead);
  const cue = clause.opener === 'now' || /^(?: \p{L}+)? now\b/iu.test(rest) ? 'now' : 'strong';
  const thing = opens || UNCLAIMED.test(lead) ? undefined : thingBefore(lead);
  if (facts.length) return facts.flatMap<Claim>(({ relation, object, standing, between, verb = '' }) => {
    const base = { relation, object, standing, clause, quotes };
    // "You beat the hound by staying close" is a rule. "Since you beat the hound" is a report.
    const report = REPORT.test(verb) || /\bbeen\b/iu.test(between) || /^beat$/iu.test(verb) && (granted || /^(?: \p{L}+)*? (?:just|finally|recently|have)\b/iu.test(rest));
    if (thing) return report ? [{ ...base, object: thing, cue: 'after', noun: relation !== 'at' }] : [];
    if (!opens && !settled || FROM_THE_START.test(object)) return [];
    const here = relation === 'at' && /\b(?:right now|now|currently|anyway)\b/iu.test(rest);
    return settled || here || cue === 'now' || report && !/^ *to\b/iu.test(object) || granted && STATE.test(rest) ? [{ ...base, cue, noun: report && relation !== 'at' }]
      : /^(?:have|own|are)\b/iu.test(verb) ? [{ ...base, cue: 'plain' }] : [];
  });
  if (clause.mood !== 'stated') return [];
  const [, verb = '', object = ''] = DID.exec(rest) ?? [];
  const did = verb.split(' ').at(-1)!;
  if (verb && (opens || thing && !MOVES.test(did) && !PERSON.test(object)) && !NO_REPORT.test(did) && !FROM_THE_START.test(object))
    return [{ object: thing ?? object, standing: standingOf(clause, ''), clause, cue: thing ? 'after' : cue, noun: true }];
  // "The Heron you are flying."
  if (thing && /^ (?:are|have been) (?:\p{L}+ly |still |already |now )?\p{L}+ing\b/iu.test(rest)) return [{ object: thing, standing: 'affirmed', clause, cue: 'after' }];
  // Any other state, such as a class or a level, is known by its names and numbers alone.
  return quotes || settled || granted && opens && STATE.test(rest) ? [{ object: rest, standing: standingOf(clause, ''), clause, cue, quotes }] : [];
}

/** Claims in other words: "the warden is dead", "with the warden down", "congrats on beating him", "your maxed-out flask", "your level 80 mage". */
function claimsOfThings(clause: Clause, facts: readonly Fact[]): Claim[] {
  const granted = clause.opener !== undefined || /\b(?:already|now)\b/iu.test(clause.text);
  const claims = facts.map<Claim>(({ relation, object, standing }) => ({ relation, object, standing, clause, cue: granted ? clause.opener === 'now' || /\bnow\b/iu.test(clause.text) ? 'now' : 'strong' : 'plain', noun: true }));
  if (clause.mood !== 'stated') return claims;
  const claim = (relation: Relation, object: string | undefined, state = '') => {
    // "With the wall behind you" is a place, "with your shield down" a stance and "with his combo done" a moment.
    if (object === undefined || /^(?:down|over|gone|done|behind|out)\b/iu.test(state) && every(NAME, object)[0] !== object.replace(/^the /iu, '')) return;
    claims.push({ relation, object, standing: 'affirmed', clause, cue: 'after', noun: true });
  };
  for (const relation of ['done', 'has', 'raised'] as const) {
    const [, held, state] = WITH_STATE[relation].exec(clause.text) ?? [];
    claim(relation, held, state);
    claim(relation, (HAVING[relation].exec(clause.text) ?? PRAISE[relation].exec(clause.text))?.[1]);
  }
  claim('done', /\byour (?:win|victory|triumph) (?:over|against) (.+)$/iu.exec(clause.text)?.[1]);
  claim('raised', /\b([Yy]our (?:(?:fully |newly |already )?(?:upgraded|maxed(?:[ -]out)?|reinforced|enhanced))(?: \p{Lu}[\p{L}'-]+)*(?: \p{Ll}[\p{L}'-]+)?)/u.exec(clause.text)?.[1]);
  // "The brooch that Renna gave you."
  const gift = /^(.*?)(?:(?:the|your) )?\p{L}+ (?:gave|handed|lent|granted) you\b(.*)$/iu.exec(clause.text);
  if (gift) claims.push({ object: thingBefore(gift[1]) ?? gift[2], standing: 'affirmed', clause, cue: 'after', noun: true });
  const level = /\b(?:yours (?:is|are) (?:at |past |already |now )*|your (?:(?:[\p{L}'-]+ ){1,3}(?:is|are) (?:at |past |already |now )*)?|as an? )((?:\+|level )\d+)\b/iu.exec(clause.text)?.[1];
  if (level) claims.push({ object: level, standing: 'affirmed', clause, cue: 'after' });
  // "Your tide key" where the player has none.
  for (const [, object] of clause.text.matchAll(/\b[Yy]our (?:own |new )?((?:[\p{L}\p{N}'-]+ ?){1,4})/gu)) claims.push({ relation: 'has', object: 'the ' + object, standing: 'affirmed', clause, cue: 'plain' });
  return claims;
}

/** Whether a text for the player states something about the player that the player has not said. */
export function inventsGamingPlayerState(answer: string, player: GamingProgressionInput): boolean {
  const own = playerSentences(player);
  const read = readClauses(own, 'player');
  const known = playerFacts(read);
  const join = (list: readonly Clause[]) => wordsOf(list.map(({ text }) => text).join(' '));
  const setting = wordsOf([player.game, player.platform, player.edition, player.version, player.difficulty].filter(Boolean).join(' '));
  const spoken = [...wordsOf(own), ...setting];
  const stated = [...join(read.filter(({ mood }) => mood === 'stated')), ...setting, ...known.filter(({ relation, standing }) => relation === 'has' && standing === 'affirmed').flatMap(({ object }) => wordsOf(object))];
  // What the player told in words that no rule reads can still be what a claim repeats.
  const unread = join(read.filter(clause => clause.mood === 'stated' && !known.some(fact => fact.clause === clause && fact.verb)));

  const clauses = readClauses(answer, 'answer');
  const facts = readFacts(clauses, 'answer');
  const claims = clauses.flatMap(clause => {
    const here = facts.filter(fact => fact.clause === clause);
    return [...claimsOfSubject(clause, here.filter(({ verb }) => verb)), ...claimsOfThings(clause, here.filter(({ verb }) => !verb))];
  }).flatMap(claim => {
    // "You skipped him": the pronoun stands for the last name, in the answer or in the question.
    if (!claim.relation && /^\s*(?:him|her|them)\b/iu.test(claim.object)) {
      const name = [...read, ...clauses.slice(0, clauses.indexOf(claim.clause))].flatMap(({ text }) => namesOf(text)).at(-1);
      return name ? [{ ...claim, object: name }] : [];
    }
    // "The Ember Ring and the Tide Flask" are two things. The player may have named them apart.
    const things = claim.object.split(/,\s+|\s+(?:&|and|or|plus)\s+/u).filter(thing => NAME.test(thing) || NUMBER.test(thing));
    return things.length > 1 ? things.map(object => ({ ...claim, object })) : [claim];
  });

  /** The claimed thing is the result of an earlier step of the same answer. */
  const reached = ({ relation, object, clause, cue }: Claim, fact?: Fact) => {
    const earlier = clauses.slice(0, clauses.indexOf(clause)).filter(item => !claims.some(claim => claim.clause === item && claim.cue !== 'plain'));
    const names = (item: Clause) => holds(object, wordsOf(item.text));
    const meant = (item: Clause) => /\b(?:him|his|her|it|its|them|their)\b/iu.test(item.text) && holds(object, [...spoken, ...join(earlier)]);
    // "I can not beat the warden" asks for a way.
    const wanted = fact?.standing === 'asked' || fact?.standing === 'planned' || /\b(?:can|could) not\b|\b(?:unable|fail)/iu.test(fact?.between ?? '');
    const acts = (item: Clause) => !relation || cue !== 'strong' && wanted || VERB[relation].test(item.text) || relation === 'done' && /\b(?:fight|face)\b/iu.test(item.text);
    return earlier.some(item => (names(item) || meant(item)) && acts(item)) || cue === 'now' && fact?.clause.opener === 'situation'
      || cue === 'after' && (earlier.some(names) || fact?.standing === 'hypothetical' || wanted && clause.sentence > 0);
  };
  return claims.some(claim => {
    const { relation, object, standing, cue, noun, quotes } = claim;
    if (quotes && wordsOf(object).some(word => hasUsefulGamingProgressValue(word) && !spoken.includes(word))) return true;
    if (!relation && every(NAME, object)[0] !== object.trim() && gamingPlayerStanding(player, object) === 'denied') return standing !== 'denied';
    const fact = relation && (relation === 'done' && PERSON.test(object) && !NAME.test(object) ? known.filter(item => item.relation === relation).at(-1) : established(known, relation, object));
    if (standing === 'denied') return fact?.standing === 'affirmed';
    if (cue === 'plain') return standing === 'affirmed' && fact?.standing === 'denied' && !reached(claim, fact);
    if (standing !== 'affirmed' || fact?.standing === 'affirmed' || reached(claim, fact)) return false;
    const thing = definiteNoun(object, !relation && cue !== 'after');
    if (NAME.test(object) || NUMBER.test(object)) return fact !== undefined || (relation === undefined ? !holds(object, noun ? stated : spoken) : relation !== 'at' || !holds(object, spoken));
    return fact ? PERSON.test(object) || thing !== undefined : noun === true && thing !== undefined && !holds(object, cue === 'after' || !relation ? spoken : unread);
  });
}
