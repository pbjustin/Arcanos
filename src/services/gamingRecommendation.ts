import { gamingLexicalTokens, gamingSourceTopicTerms } from '@shared/gaming/gamingRetrievalPolicy.js';
import { gamingGoverns, gamingNeedsSentenceBefore, gamingRestricts, gamingSameWord } from '@shared/gaming/gamingReadingPassages.js';
import { findGamingQuotation, gamingNamesThing, readGamingSentences, type GamingPageText, type GamingQuotedText } from '@shared/gaming/gamingStatementSupport.js';
import type { GamingPassageStanding } from '@shared/gaming/gamingEvidenceStanding.js';
import type { GamingPlayerContext } from '@shared/gaming/gamingPlayerContext.js';

/** What a judgement can put first, as the answer says it. None of them states a fact about the game. */
const AIMS = { survival: 'staying alive', simplicity: 'simple play', damage: 'damage', speed: 'speed', cost: 'a low price', flexibility: 'flexibility', progress: 'getting ahead', none: '' } as const;
const STANCES = { for: 'ARCANOS recommends: ', against: 'ARCANOS advises against: ' } as const;
/** Why the server gives no recommendation, as the answer says it. */
const REFUSALS = {
  one_sided: 'the passages that it would rest on do not describe every option',
  unsupported: 'none could be tied to what the accepted passages say',
  player: 'it would rest on something that you did not say',
  superseded: 'a later change overrides what it would rest on',
  opposed: 'two judgements on it did not agree'
} as const;
export type GamingAdviceRefusal = keyof typeof REFUSALS;

/** Which advice belongs to the review of a plan and to no part of the question. */
export const GAMING_REVIEW_PART = 'review';
const MAX_ADVICE = 3;
const MAX_READ = 8;
const MAX_DECIDING = 4;
const MAX_AGAINST = 4;
const MAX_LIMITS = 2;
const MAX_NAME_CHARS = 80;

/**
 * A judgement that the final stage proposes. It is a proposal only. The model decides
 * what to recommend and which sentences of the pages decide it. The server finds these
 * sentences, checks whose they are and whether they still hold, and prints them as the
 * page has them. No word of the model stands in the answer except the two names.
 */
export interface GamingAdvice {
  part: string;
  /** The player's own words that it answers, or nothing. */
  player: string;
  aim: keyof typeof AIMS;
  /** The sentences that decide it, each copied from an accepted passage. */
  deciding: Array<{ evidenceId: string; sentence: string }>;
  stance: keyof typeof STANCES;
  choice: string;
  /** What the choice is preferred to, or nothing. */
  over: string;
  /** Passages with something to weigh against it. */
  drawbacks: string[];
}
const TEXTS = ['part', 'player', 'aim', 'stance', 'choice', 'over'] as const;

const strict = (properties: Record<string, unknown>) => ({ type: 'object', additionalProperties: false, required: Object.keys(properties), properties });
/** Sentences that a model copies from passages. */
export const gamingQuotationListSchema = (idList: { items: Record<string, unknown> }) => ({ type: 'array', items: strict({ evidenceId: idList.items, sentence: { type: 'string' } }) });

/** The wire shape. A model writes the fields in this order, so its grounds stand before its judgement. */
export function gamingAdviceSchema(parts: readonly string[], idList: { items: Record<string, unknown> }): Record<string, unknown> {
  return { type: 'array', items: strict({ part: { type: 'string', enum: [...parts] }, player: { type: 'string' }, aim: { type: 'string', enum: Object.keys(AIMS) },
    deciding: gamingQuotationListSchema(idList),
    stance: { type: 'string', enum: Object.keys(STANCES) }, choice: { type: 'string' }, over: { type: 'string' }, drawbacks: idList }) };
}

export const GAMING_ADVICE_INSTRUCTIONS = ' Where the player asks what to take, do or change, add your own judgement under advice, if the passages give grounds for one, and only one for each part. Otherwise leave advice empty. '
  + 'Review the judgement of the analysis, where it holds one, and keep what the passages support. No passage has to recommend the same. player holds the sentence of the request that it answers, copied exactly, or nothing. aim is what counts most for this player. '
  + 'deciding holds the one to three sentences that decide it, each copied exactly from the passage with that id: what speaks for the choice, and for a comparison also what the other one does, costs or lacks. '
  + 'choice is what you advise for or against, and over is what you prefer it to, or nothing. Write both names as a passage writes them. drawbacks lists the passages with something to weigh against the choice. '
  + 'Give no advice for a part whose facts the passages do not state, and none that a condition or a requirement in the passages rules out for this player.';

const isRecord = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value);
const hasKeys = (value: Record<string, unknown>, keys: readonly string[]) => Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));

export const isGamingQuotationList = (value: unknown): value is Array<{ evidenceId: string; sentence: string }> => Array.isArray(value)
  && value.every(item => isRecord(item) && hasKeys(item, ['evidenceId', 'sentence']) && typeof item.evidenceId === 'string' && typeof item.sentence === 'string');

/** Accept only the exact shape. The meaning of the fields is checked later, one proposal at a time. */
export function readGamingAdvice(value: unknown, parts: readonly string[]): GamingAdvice[] | undefined {
  return Array.isArray(value) && value.every(item => isRecord(item) && hasKeys(item, [...TEXTS, 'deciding', 'drawbacks']) && TEXTS.every(key => typeof item[key] === 'string')
    && isGamingQuotationList(item.deciding) && Array.isArray(item.drawbacks) && item.drawbacks.every(id => typeof id === 'string')
    && parts.includes(item.part as string) && Object.hasOwn(AIMS, item.aim as string) && Object.hasOwn(STANCES, item.stance as string)) ? value as GamingAdvice[] : undefined;
}

/** An accepted passage with what a judgement can rest on. */
export interface GamingPremise<Passage> extends GamingPageText {
  passage: Passage;
  /** Why one of its sentences cannot carry anything: a later change replaced it, or the answer hides it. */
  lost: (at: number) => 'superseded' | 'hidden' | undefined;
}
/** Sentences of one passage that a judgement rests on. */
export interface GamingGround<Passage> extends GamingQuotedText { passage: Passage }

export interface GamingAdviceContext<Passage> {
  premise: (id: string) => GamingPremise<Passage>;
  /** Every accepted passage, because one that was not named can hold a limit. */
  accepted: readonly GamingPremise<Passage>[];
  /** How the sentences of a ground stand on the thing that the judgement is about. */
  standing: (ground: GamingGround<Passage>, choice: string, over: string) => GamingPassageStanding;
  /** The player's sentence that holds this quote and does not deny it. It is empty where the answer does not have to repeat it. */
  playerSaid: (quote: string) => string | undefined;
  /** Whether text can stand in an answer: no link, citation, instruction or claim of this service. */
  quotable: (text: string) => boolean;
  /** Parts whose asked fact is reported as not stated. An opinion does not replace it. */
  unstated: ReadonlySet<string>;
  /** Things that a part of the question names side by side. */
  named: (part: string) => readonly string[];
  request: string;
  /** The player allowed no spoilers. */
  guardsStory: boolean;
}

export interface GamingRecommendation<Passage> extends Pick<GamingAdvice, 'part' | 'player' | 'aim' | 'stance' | 'choice' | 'over'> {
  deciding: Array<GamingGround<Passage>>;
  /** Passages of the deciding sentences that hold a limit, a change, an amount or an instruction beside them. */
  whole: Passage[];
  /** What the accepted pages demand for the choice or rule out for it, beside the grounds. */
  limits: Array<GamingGround<Passage>>;
  against: Passage[];
  dated: boolean;
  contested: boolean;
}

const plain = (text: string) => text.normalize('NFKC').replace(/\s+/gu, ' ').trim();
const isName = (name: string) => name.length <= MAX_NAME_CHARS && /\p{L}/u.test(name) && !/[*_`#[\]<>|{}\\"“”;?!]/u.test(name);
const sameThing = (left: string, right: string) => gamingNamesThing(left, right) || gamingNamesThing(right, left);
/** "Never sell the Iron Key." is no ground for "sell the Iron Key", and "Do not take the Tower Ward." is none for the ward. */
const forbids = (text: string, name: string) => gamingNamesThing((/(?:\b(?:never|not|avoid)|n['’]t)\s+(?:to\s+)?(.*)$/isu.exec(text)?.[1] ?? '').split(' ').slice(0, gamingLexicalTokens(name).length + 2).join(' '), name);
/** "You need the Iron Key to buy the Tower Ward" limits the player. "Mira never forgave the king who carried the Tower Ward" tells the story. */
const limitsPlayer = (text: string, name: string) => /\b(?:you|yours?|players?)\b|^(?:never|always|avoid|do not|don['’]t)\b/iu.test(text) || gamingNamesThing(text.split(' ').slice(0, gamingLexicalTokens(name).length + 1).join(' '), name);

/**
 * Check the proposals of the final stage. A recommendation needs sentences that stand on
 * the accepted pages, still hold, and speak of its choice and of what it is compared with.
 * Whether they are good reasons is the judgement of the model. The answer says so, and shows
 * the sentences and what the pages demand for the choice, so that the player can weigh them.
 */
export function judgeGamingAdvice<Passage>(advice: readonly GamingAdvice[], context: GamingAdviceContext<Passage>): {
  accepted: GamingRecommendation<Passage>[]; refused: Array<{ part: string; why: GamingAdviceRefusal }> } {
  const refused: Array<{ part: string; why: GamingAdviceRefusal }> = [];
  const judged = advice.slice(0, MAX_READ).flatMap(item => {
    const result = judge(item, context);
    if (typeof result !== 'string') return [result];
    refused.push({ part: item.part, why: result });
    return [];
  });
  const [favoured, passed] = [0, 1].map(side => ({ stance, choice, over }: GamingRecommendation<Passage>) => (stance === 'for') === (side === 0) ? choice : over);
  const meets = (left: string, right: string) => left !== '' && right !== '' && sameThing(left, right);
  const opposes = (one: GamingRecommendation<Passage>, other: GamingRecommendation<Passage>): boolean => {
    const sides = one.part === other.part ? context.named(one.part) : [];
    // "A" and "B" are two answers to "A or B?". "A over B" and "B over C" agree, and "A over B" and "B" do not.
    return favoured(one) !== '' && favoured(other) !== '' && !meets(favoured(one), favoured(other)) && [favoured(one), favoured(other)].every(name => sides.some(side => sameThing(side, name))) && !meets(passed(one), favoured(other)) && !meets(passed(other), favoured(one))
      || meets(favoured(one), passed(other)) && (!passed(one) || meets(passed(one), favoured(other)) || !favoured(other));
  };
  const accepted = judged.filter((item, at) => {
    if (judged.some((other, index) => index !== at && (opposes(item, other) || opposes(other, item)))) { refused.push({ part: item.part, why: 'opposed' }); return false; }
    // One judgement answers a part of the question. A plan can need several.
    return judged.findIndex(other => other.part === item.part && (item.part !== GAMING_REVIEW_PART || other.stance === item.stance && sameThing(other.choice, item.choice) && (other.over === item.over || sameThing(other.over, item.over)))) === at;
  }).slice(0, MAX_ADVICE);
  return { accepted, refused };
}

function judge<Passage>(item: GamingAdvice, context: GamingAdviceContext<Passage>): GamingRecommendation<Passage> | GamingAdviceRefusal {
  const { part, stance, aim } = item;
  const [choice, over] = [plain(item.choice), plain(item.over)];
  // "Oak Staff" and "Charred Oak Staff" are two things.
  if (!isName(choice) || over && (!isName(over) || gamingNamesThing(choice, over) && gamingNamesThing(over, choice)) || !context.quotable(choice) || over && !context.quotable(over) || !item.deciding.length || item.deciding.length > MAX_DECIDING) return 'unsupported';
  if (context.unstated.has(part)) return 'unsupported';
  const options = [choice, over].filter(Boolean);
  const found = item.deciding.map(({ evidenceId, sentence }) => {
    const premise = context.premise(evidenceId);
    const quoted = findGamingQuotation(premise, sentence, options);
    return quoted && { ...quoted, passage: premise.passage, lost: Array.from({ length: quoted.to - quoted.from + 1 }, (_value, index) => premise.lost(quoted.from + index)) };
  });
  if (found.some(ground => ground?.lost.includes('superseded'))) return 'superseded';
  // One sentence that no page holds is enough to doubt the whole judgement.
  const grounds = found.flatMap(ground => ground && !ground.lost.includes('hidden') ? [ground] : []);
  if (grounds.length < found.length || stance === 'for' && grounds.some(({ text }) => forbids(text, choice))) return 'unsupported';
  // Two sentences of one passage that lie in each other are quoted once.
  const holds = (outer: GamingQuotedText, inner: GamingQuotedText) => outer.from <= inner.from && outer.to >= inner.to;
  const deciding = grounds.filter((ground, at) => !grounds.some((other, index) => other.passage === ground.passage && index !== at && holds(other, ground) && (!holds(ground, other) || index < at))).map(({ lost: _lost, ...ground }) => ground);
  const speaksOf = (name: string) => deciding.some(({ about }) => about.includes(name));
  // Of several things that the question names, the accepted pages have to describe each one. Only its own words tell it apart.
  const sides = context.named(part);
  const isDescribed = (side: string) => {
    const own = gamingLexicalTokens(side).filter(word => sides.every(other => other === side || !gamingLexicalTokens(other).includes(word)));
    return !own.length || context.accepted.some(({ sentences, above }) => [...sentences, ...above].some(text => own.some(word => gamingNamesThing(text, word))));
  };
  if (!speaksOf(choice)) return over && speaksOf(over) ? 'one_sided' : 'unsupported';
  if (over && !speaksOf(over) || sides.some(side => sameThing(side, choice)) && !sides.every(isDescribed)) return 'one_sided';
  const player = item.player.trim() ? context.playerSaid(item.player) : '';
  if (player === undefined) return 'player';
  const standings = deciding.map(ground => context.standing(ground, choice, over));
  if (standings.includes('superseded')) return 'superseded';
  const holdsMore = (passage: Passage) => context.accepted.filter(premise => premise.passage === passage).some(({ sentences, lost }) => sentences.some((sentence, at) => gamingGoverns(sentence) && !lost(at)
    && !deciding.some(ground => ground.passage === passage && ground.from <= at && ground.to >= at)));
  return { part, player, aim, stance, choice, over, deciding, whole: [...new Set(deciding.map(({ passage }) => passage))].filter(holdsMore), limits: stance === 'for' ? limitsOf(choice, deciding, context) : [],
    against: [...new Set(item.drawbacks)].slice(0, MAX_AGAINST).map(id => context.premise(id).passage), dated: standings.includes('dated'), contested: standings.includes('contested') };
}

/** Sentences of the accepted pages that demand something for a choice, or rule something out for it. Those that share a word with the request stand first. */
function limitsOf<Passage>(choice: string, deciding: ReadonlyArray<GamingGround<Passage>>, { accepted, request, quotable, guardsStory }: GamingAdviceContext<Passage>): Array<GamingGround<Passage>> {
  const asked = gamingSourceTopicTerms(request);
  const own = gamingSourceTopicTerms(choice);
  const shares = ({ text }: GamingQuotedText) => gamingSourceTopicTerms(text).some(word => !own.includes(word) && asked.some(other => gamingSameWord(word, other)));
  const found = accepted.flatMap(({ passage, lost, ...page }) => page.sentences.flatMap((sentence, at) => {
    if (!gamingRestricts(sentence) || deciding.some(ground => ground.passage === passage)) return [];
    const limit = readGamingSentences(page, at, at, [choice]);
    if (!limit.about.length || guardsStory && !limitsPlayer(limit.text, choice)) return [];
    // "Leave it to use them again" is the way out, and stands with the limit.
    const next = page.sentences[at + 1];
    const ground = next !== undefined && gamingNeedsSentenceBefore(next) ? readGamingSentences(page, limit.from, at + 1, [choice]) : limit;
    return !Array.from({ length: ground.to - ground.from + 1 }, (_value, index) => lost(ground.from + index)).some(Boolean) && quotable(ground.text) ? [{ ...ground, passage }] : [];
  }));
  return [...found].sort((left, right) => Number(shares(right)) - Number(shares(left))).slice(0, MAX_LIMITS);
}

/**
 * Print a recommendation. The judgement and every sentence around the quotations are the
 * server's own. `show` prints those of the passages that do not stand in the answer yet, and
 * `settle` keeps one that would only repeat the quotations out of the rest of the answer.
 */
export function printGamingRecommendation<Passage>({ stance, choice, over, player, aim, deciding, whole, limits, against, dated, contested }: GamingRecommendation<Passage>,
  { show, settle, cite, isShown, isReveal }: { show: (passages: readonly Passage[]) => string[]; settle: (passages: readonly Passage[]) => void; cite: (passage: Passage) => string; isShown: (passage: Passage) => boolean;
    /** Whether a heading gives the story away. */
    isReveal: (heading: string) => boolean }): string[] {
  const [favoured, passed] = stance === 'for' ? [choice, over] : [over, choice];
  // Whose sentence it is can be checked. What it speaks for is the judgement of the model.
  const side = ({ about }: GamingGround<Passage>) => { const name = [favoured, passed].find(option => option && about.includes(option)); return name ? name + ': ' : ''; };
  // Each citation ends its line, because the final answer numbers its sources by that. A heading is named where it says more than the label.
  const quote = (ground: GamingGround<Passage>, label = '') => '- ' + label + '“' + ground.text + '”' + (ground.under && !isReveal(ground.under) && !ground.about.some(name => plain(name).toLowerCase() === plain(ground.under!).toLowerCase()) ? ' (under “' + ground.under + '”)' : '') + ' ' + cite(ground.passage);
  const rests = show(whole);
  settle(deciding.map(({ passage }) => passage));
  const weighed = [...show(against), ...limits.filter(({ passage }) => !isShown(passage)).map(ground => quote(ground))];
  return [STANCES[stance] + choice + (over ? ' over ' + over : ''),
    [player ? 'You said “' + player + '”.' : '', aim === 'none' ? '' : 'ARCANOS puts ' + AIMS[aim] + ' first here.', "This is ARCANOS's own judgement, not a statement of a source.",
      contested ? 'Accepted passages disagree about a part of what it rests on.' : '', dated ? 'A part of what it rests on is old, and ARCANOS could not establish that it still applies.' : '',
      'What decides it:'].filter(Boolean).join(' ') + '\n' + deciding.map(ground => quote(ground, side(ground))).join('\n'),
    ...(weighed.length ? [['Consider this too:', ...weighed].join('\n')] : []),
    ...rests];
}

/** The server's sentence where it gives no recommendation. It never repeats what was proposed. */
export function refusedGamingAdvice(why: GamingAdviceRefusal, on: string): string {
  return 'ARCANOS gives no recommendation on ' + on + ', because ' + REFUSALS[why] + '.';
}

const ASKS_CHOICE = new RegExp(String.raw`\b(?:should|shall|better|best|worth|recommend\p{L}*|suggest\p{L}*|advice|advise|prefer\p{L}*|versus|vs|choose|pick)\b`
  + String.raw`|\b(?:good|easy|solid|strong|simple)\s+(?:[\p{L}'’-]+\s+){0,4}(?:build|setup|team|deck|loadout|class|character|weapon|start|option|choice)s?\b`, 'iu');
/** Whether a question asks for a judgement, so that a recommendation leads its answer. An error changes only the order. */
export const asksForGamingChoice = (part: string, named: readonly string[]): boolean => named.length > 1 || ASKS_CHOICE.test(part);

const PLAYER_FIELDS = ['class', 'role', 'difficulty', 'currentArea', 'progressPoint', 'lastCompletedObjective'] as const;
/** What the explicit context fields say about the player. What the frontend only reads into the request is not among them. */
export function explicitGamingContext(input: GamingPlayerContext): string[] {
  return [...PLAYER_FIELDS.flatMap(field => input.contextOrigins?.[field] === 'explicit' ? input[field] ?? [] : []), ...(input.contextOrigins?.constraints === 'explicit' ? input.constraints ?? [] : [])];
}

const MAX_PLAYER_CHARS = 240;
/**
 * The whole sentence of the player that holds a quote, or a context field that equals it. A part of
 * a sentence alone can turn it round. A question or a long sentence counts, and is not said back.
 */
export function findGamingPlayerWords(quote: string, request: string, fields: readonly string[]): string | undefined {
  const view = (text: string) => ' ' + gamingLexicalTokens(text.replace(/['’]/gu, '')).join(' ') + ' ';
  const wanted = view(quote);
  if (!wanted.trim()) return;
  const field = fields.find(item => view(item) === wanted);
  if (field) return plain(field);
  if (gamingLexicalTokens(quote).length < 2) return;
  const said = request.split(/(?<=[.!?])\s+|\n+/u).map(plain).find(sentence => view(sentence).includes(wanted));
  return said && (said.length > MAX_PLAYER_CHARS || /\?["”’)]*$/u.test(said) ? '' : said.replace(/[.\s]+$/u, ''));
}
