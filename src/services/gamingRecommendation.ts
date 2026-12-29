import { gamingChangeOverrides, gamingQuestionSubject, gamingStatementsDisagree, type GamingReadingStatement } from '@shared/gaming/gamingReadingQuestion.js';
import { checkGamingReason, gamingDecidingWords, gamingNamesThing, gamingPremisesBearOn, type GamingOptions, type GamingPremiseSentence } from '@shared/gaming/gamingStatementSupport.js';
import type { GamingPlayerContext } from '@shared/gaming/gamingPlayerContext.js';
import { gamingLexicalTokens } from '@shared/gaming/gamingRetrievalPolicy.js';

/** What a judgement can put first, as the answer says it. None of them states a fact about the game. */
const AIMS = { survival: 'staying alive', simplicity: 'simple play', damage: 'damage', speed: 'speed', cost: 'a low price', flexibility: 'flexibility', progress: 'getting ahead', none: '' } as const;
const STANCES = { for: 'ARCANOS recommends: ', against: 'ARCANOS advises against: ' } as const;
/** Why the server gives no recommendation, as the answer says it. */
const REFUSALS = {
  unstated: 'the fact that it depends on was not found in the accepted passages',
  one_sided: 'the passages that it would rest on describe only one of the options',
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
const MAX_PREMISES = 6;
const MAX_NAME_CHARS = 80;
const MAX_PLAYER_CHARS = 160;
const MAX_REASON_CHARS = 400;

/**
 * A judgement that the final stage proposes. It is a proposal only: the server
 * checks every field against the accepted passages and the player's request, and
 * writes the sentences that the player reads.
 */
export interface GamingAdvice {
  part: string;
  /** The player's own words that it rests on, or nothing. */
  player: string;
  aim: keyof typeof AIMS;
  premises: string[];
  stance: keyof typeof STANCES;
  choice: string;
  /** What the choice is preferred to, or nothing. */
  over: string;
  reason: string;
  speaks_against: string[];
}
const TEXTS = ['part', 'player', 'aim', 'stance', 'choice', 'over', 'reason'] as const;
const LISTS = ['premises', 'speaks_against'] as const;

/** The wire shape. A model writes the fields in this order, so its grounds stand before its judgement. */
export function gamingAdviceSchema(parts: readonly string[], idList: Record<string, unknown>): Record<string, unknown> {
  const properties = { part: { type: 'string', enum: [...parts] }, player: { type: 'string' }, aim: { type: 'string', enum: Object.keys(AIMS) }, premises: idList,
    stance: { type: 'string', enum: Object.keys(STANCES) }, choice: { type: 'string' }, over: { type: 'string' }, reason: { type: 'string' }, speaks_against: idList };
  return { type: 'array', items: { type: 'object', additionalProperties: false, required: Object.keys(properties), properties } };
}

export const GAMING_ADVICE_INSTRUCTIONS = ' Where the player asks what to take, do or change, add your own judgement under advice, if the passages support one, and only one for each part. Otherwise leave advice empty. '
  + 'Review the judgement of the analysis, where it holds one, and keep what the passages support. It needs no passage that recommends the same, but every fact in it does. player holds the words of the request that it answers, copied exactly, or nothing. aim is what counts most for this player. '
  + 'premises are the passages that it rests on, for both sides of a comparison. choice is what you advise for or against, and over is what you prefer it to, or nothing. Write both names as a passage writes them. '
  + 'reason is one or two short sentences in the language of the passages. Name each thing, and give each fact with its own number, condition and denial in the words of one premise. Beside that use only general words such as better, safer, simpler or matters more. '
  + 'Never state an effect, number, requirement or outcome that no premise states. speaks_against lists the passages with drawbacks of the choice. Give no advice for a part whose facts the passages do not state.';

/** Accept only the exact shape. The meaning of the fields is checked later, one proposal at a time. */
export function readGamingAdvice(value: unknown, parts: readonly string[]): GamingAdvice[] | undefined {
  if (!Array.isArray(value)) return;
  return value.every(item => item !== null && typeof item === 'object' && !Array.isArray(item) && Object.keys(item).length === TEXTS.length + LISTS.length
    && TEXTS.every(key => typeof item[key] === 'string') && LISTS.every(key => Array.isArray(item[key]) && item[key].every((id: unknown) => typeof id === 'string'))
    && parts.includes(item.part) && Object.hasOwn(AIMS, item.aim) && Object.hasOwn(STANCES, item.stance)) ? value as GamingAdvice[] : undefined;
}

/** How a passage stands for the question as it is now. */
export type GamingStanding = 'usable' | 'dated' | 'contested' | 'superseded';
/** An accepted passage as it would be printed. `above` holds its headings, innermost first, and the title of its page. */
export interface GamingPremise<Passage> { passage: Passage; sentences: readonly GamingPremiseSentence[]; above: readonly string[] }
export interface GamingAdviceContext<Passage> {
  premise: (id: string) => GamingPremise<Passage>;
  /** Every accepted passage, because one that was not named can show an error. */
  accepted: readonly GamingPremise<Passage>[];
  /** How a passage stands on the thing that the judgement is about. */
  standing: (passage: Passage, choice: string, over: string) => GamingStanding;
  /** Whether the player says exactly this, and neither denies nor supposes it. */
  playerSaid: (quote: string) => boolean;
  /** Whether text can stand in an answer: no link, citation, instruction or claim of this service. */
  quotable: (text: string) => boolean;
  /** Parts whose asked fact is reported as not stated. An opinion does not replace it. */
  unstated: ReadonlySet<string>;
  /** Things that a part of the question names side by side. */
  named: (part: string) => readonly string[];
  /** The player's request and the game. A name in them is not invented. */
  request: string;
}
/**
 * How a passage stands beside everything else that was accepted: a later change
 * overrides it, another page or the reply contradicts it, or nothing speaks
 * against it. `disputes` are the statements of other pages that say the opposite
 * about the things that a judgement is about.
 */
export function gamingStandings<Passage, Statement extends GamingReadingStatement>({ statements, of, reported }: { statements: readonly Statement[]; of: (passage: Passage) => readonly Statement[]; reported: (passage: Passage) => boolean }) {
  const disputes = (passage: Passage, choice: string, over: string): Statement[] => {
    const own = of(passage);
    const subject = gamingQuestionSubject(': ' + [choice, over].filter(Boolean).join(', '));
    return statements.filter(right => right.source !== own[0]?.source && own.some(left => gamingStatementsDisagree(left, right, subject) === 'opposite'));
  };
  const standing = (passage: Passage, choice: string, over: string): GamingStanding => {
    const own = of(passage);
    return statements.some(right => !own.includes(right) && own.some(left => gamingChangeOverrides(right, left))) ? 'superseded' : reported(passage) || disputes(passage, choice, over).length ? 'contested' : 'usable';
  };
  return { disputes, standing };
}

export interface GamingRecommendation<Passage> extends Pick<GamingAdvice, 'part' | 'player' | 'aim' | 'stance' | 'choice' | 'over'> {
  /** The model's own wording, only where every clause of it is stated by a premise. */
  reason?: string;
  /** Else the words of the premises that it turns on. */
  deciding: Array<{ option: string; text: string }>;
  premises: Passage[];
  against: Passage[];
  dated: boolean;
  contested: boolean;
}

const plain = (text: string) => text.normalize('NFKC').replace(/\s+/gu, ' ').trim();
const isName = (name: string) => name.length <= MAX_NAME_CHARS && /\p{L}/u.test(name) && !/[*_`#[\]<>|{}\\"“”;?!]/u.test(name);
const sameThing = (left: string, right: string) => gamingNamesThing(left, right) || gamingNamesThing(right, left);

/**
 * Check the proposals of the final stage. A recommendation needs premises that
 * name its choice and what it is compared with, that still apply, and that
 * touch what decides it: its reason uses one of their facts, the player asks for
 * something they speak of, or they say opposite things about the two options.
 * A reason that is contradicted refuses it. A reason that is not proven is left out,
 * and the deciding words of the pages stand in its place.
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
  const opposes = (one: GamingRecommendation<Passage>, other: GamingRecommendation<Passage>) => {
    const favoured = ({ stance, choice, over }: GamingRecommendation<Passage>) => stance === 'for' ? choice : over;
    const passed = ({ stance, choice, over }: GamingRecommendation<Passage>) => stance === 'for' ? over : choice;
    const meets = (left: string, right: string) => left !== '' && right !== '' && sameThing(left, right);
    // "A over B" and "B over C" agree. "A over B" and "B" do not.
    return meets(favoured(one), passed(other)) && (!passed(one) || meets(passed(one), favoured(other)) || !favoured(other));
  };
  const accepted = judged.filter((item, at) => {
    if (judged.some((other, index) => index !== at && (opposes(item, other) || opposes(other, item)))) { refused.push({ part: item.part, why: 'opposed' }); return false; }
    return judged.findIndex(other => other.stance === item.stance && sameThing(other.choice, item.choice) && (other.over === item.over || sameThing(other.over, item.over))) === at;
  }).slice(0, MAX_ADVICE);
  return { accepted, refused };
}

function judge<Passage>(item: GamingAdvice, context: GamingAdviceContext<Passage>): GamingRecommendation<Passage> | GamingAdviceRefusal {
  const { part, stance, aim } = item;
  const [choice, over, player, reason] = [plain(item.choice), plain(item.over), plain(item.player), plain(item.reason).replace(/\s*\[\d+(?:\s*,\s*\d+)*\]/gu, '')];
  const ids = [...new Set(item.premises)];
  if (!isName(choice) || over && (!isName(over) || sameThing(choice, over)) || player.length > MAX_PLAYER_CHARS || !reason || reason.length > MAX_REASON_CHARS
    || !ids.length || ids.length > MAX_PREMISES || [choice, over, reason].some(text => text && !context.quotable(text))) return 'unsupported';
  if (context.unstated.has(part)) return 'unstated';
  const premises = ids.map(context.premise);
  const standings = premises.map(({ passage }) => context.standing(passage, choice, over));
  if (standings.includes('superseded')) return 'superseded';
  const texts = premises.flatMap(({ sentences, above }) => [...sentences.map(({ text }) => text), ...above]);
  const names = (name: string) => texts.some(text => gamingNamesThing(text, name));
  if (!names(choice)) return 'unsupported';
  if (over && !names(over)) return 'one_sided';
  // Of several things that the question names, each one needs a premise. Only its own words tell it apart.
  const sides = context.named(part);
  if (sides.some(side => sameThing(side, choice)) && sides.some(side => {
    const own = gamingLexicalTokens(side).filter(word => sides.every(other => other === side || !gamingLexicalTokens(other).includes(word)));
    return own.length > 0 && !own.some(names);
  })) return 'one_sided';
  if (player && !context.playerSaid(player)) return 'player';
  const options: GamingOptions = [choice, over];
  const sentences = premises.flatMap(premise => premise.sentences);
  const others = context.accepted.filter(premise => [...premise.sentences.map(({ text }) => text), ...premise.above].some(text => gamingNamesThing(text, choice) || over && gamingNamesThing(text, over)));
  const { verdict, usesFact } = checkGamingReason(reason, { options, stance, player, known: [...texts, context.request].join(' ') }, sentences, [...sentences, ...others.flatMap(premise => premise.sentences)]);
  if (verdict === 'contradicted' || !usesFact && !gamingPremisesBearOn(player, stance, options, sentences)) return 'unsupported';
  return { part, player, aim, stance, choice, over, ...(verdict === 'stated' ? { reason, deciding: [] } : { deciding: gamingDecidingWords(player + ' ' + reason, options, sentences).filter(({ text }) => text.length <= MAX_REASON_CHARS) }), premises: premises.map(({ passage }) => passage),
    against: [...new Set(item.speaks_against)].slice(0, MAX_PREMISES).map(id => context.premise(id).passage), dated: standings.includes('dated'), contested: standings.includes('contested') };
}

/**
 * Print a recommendation. The first line, the judgement and its label are the
 * server's own. `show` prints those of the passages that do not stand in the
 * answer yet.
 */
export function printGamingRecommendation<Passage>({ stance, choice, over, player, aim, reason, deciding, premises, against, dated, contested }: GamingRecommendation<Passage>,
  show: (passages: readonly Passage[]) => { printed: string[]; repeated: readonly Passage[] }): string[] {
  const rests = show(premises);
  const drawbacks = against.length ? show(against) : undefined;
  return [STANCES[stance] + choice + (over ? ' over ' + over : ''),
    [player && aim !== 'none' ? 'You said “' + player + '”, so ' + AIMS[aim] + ' counts most here.' : player ? 'It is meant for what you said: “' + player + '”.' : aim !== 'none' ? 'ARCANOS puts ' + AIMS[aim] + ' first here.' : '',
      reason && (/[.!?]$/u.test(reason) ? reason : reason + '.'), deciding.length ? 'What decides it: ' + deciding.map(({ option, text }) => '“' + text + '”' + (gamingNamesThing(text, option) ? '' : ' (' + option + ')')).join(' and ') + '.' : '', "This is ARCANOS's own judgement, not a statement of a source.",
      contested ? 'Accepted passages disagree about a part of what it rests on.' : '', dated ? 'A part of what it rests on is old, and ARCANOS could not establish that it still applies.' : '',
      !rests.printed.length ? 'It rests on the passages above.' : rests.repeated.length ? 'It rests on the passages above and on this:' : 'It rests on this:'].filter(Boolean).join(' '),
    ...rests.printed,
    ...(!drawbacks ? [] : drawbacks.printed.length ? [['What speaks against this advice:', ...drawbacks.printed].join('\n')] : ['What speaks against this advice also stands in the passages above.'])];
}

/** The server's sentence where it gives no recommendation. It never repeats what was proposed. */
export function refusedGamingAdvice(why: GamingAdviceRefusal, on: 'your question' | 'the plan' | 'the draft', part?: string): string {
  return 'ARCANOS gives no recommendation ' + (part ? 'for this part of ' : 'on ') + on + ', because ' + REFUSALS[why] + (part ? ': ' + part : '') + '.';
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

/**
 * Whether a quote stands in the player's own words, in a clause that neither
 * denies nor supposes it. Context fields count only as a whole.
 */
export function quotesGamingPlayer(quote: string, request: string, fields: readonly string[]): boolean {
  const view = (text: string) => plain(text).toLowerCase().replace(/[’‘]/gu, "'").replace(/[“”]/gu, '"');
  const wanted = view(quote).replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '');
  if (!wanted) return false;
  if (fields.some(field => view(field) === wanted)) return true;
  if (gamingLexicalTokens(wanted).length < 2) return false;
  return request.split(/(?<=[.!?])\s+|\n+/u).map(view).some(sentence => {
    for (let at = sentence.indexOf(wanted); at >= 0; at = sentence.indexOf(wanted, at + 1)) {
      if (/[\p{L}\p{N}]$/u.test(sentence.slice(0, at)) || /^[\p{L}\p{N}]/u.test(sentence.slice(at + wanted.length))) continue;
      const before = sentence.slice(0, at).split(/[,;:]|\bbut\b|\band\b/u).at(-1)!;
      const after = sentence.slice(at + wanted.length).split(/[,;:.!?]|\bbut\b|\band\b/u)[0];
      if (!/\b(?:not|never|no|without|hardly|cannot|if|unless|whether|suppose|imagine|than|instead of)\b|n't\b|\bwould\b(?!\s+(?:like|love|prefer|rather)\b)/u.test(before)
        && !/^\s*(?:is|are|was|were|does|do|did)(?:\s+not|n't)\b/u.test(after)) return true;
    }
    return false;
  });
}
