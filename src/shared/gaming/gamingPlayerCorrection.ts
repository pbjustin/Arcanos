import { GAMING_CHANGE_CAUSE, gamingReadingSentences, gamingSameWord } from './gamingReadingPassages.js';
import { gamingFunctionWord } from './gamingReadingQuestion.js';
import { gamingLexicalTokens } from './gamingRetrievalPolicy.js';
import { gamingSameMeasure, gamingStatementTense, readGamingAmounts, type GamingAmount } from './gamingStatedAmounts.js';

/**
 * Whether an answer from general knowledge corrects what the player said about the game.
 *
 * Such an answer has no source. A tip, an opinion or a new fact is marked as unchecked, and the player can judge it. A
 * correction makes the player give up something that can be right, because a patch can have changed what a model learned.
 * The relation of the two statements decides, not how the answer opens: another amount for the same thing, the denial of
 * what the player stated, or a change that would overtake it. Advice, conditions and other things correct nothing.
 */
interface Clause { text: string; words: readonly string[]; amounts: readonly GamingAmount[]; /** "At night", also where it stands before a comma. */ conditions: readonly string[];
  /** A question, and one that can be answered with yes or no. */ asks: boolean; offers: boolean; opens: boolean }

const ASKS = /^(?:(?:and|but|so) )?(?:(is|are|do|does|did|can|could|will|has|have)|should|how|what|which|who|whose|where|when(?! (?:i|you|we|they|he|she|it|the|an?|my|your)\b)|why)\b/iu;
const CLAUSE_BREAK = /\s*[;:()“”"]\s*|,\s+|\s[–—-]\s|\s+(?=(?:so|because|since|but|which|that|and (?:then|i|I|we))\b)/u;
/** The words that say something. A unit of time says nothing about what lasts. */
const content = (text: string) => gamingLexicalTokens(text).filter(word => !gamingFunctionWord(word) && !/^(?:\d.*|seconds?|minutes?|hours?|percent)$/u.test(word));

function clausesOf(text: string): Clause[] {
  return text.split(/\n+/u).flatMap(line => gamingReadingSentences(line).flatMap((sentence, at) => {
    let before: Pick<Clause, 'asks' | 'offers'> = { asks: false, offers: false };
    let conditions: string[] = [];
    return sentence.split(CLAUSE_BREAK).filter(piece => /[\p{L}\p{N}]/u.test(piece)).map((piece, index) => {
      const asked = ASKS.exec(piece);
      // "Is it true that the smith sells it?" states nothing about the smith.
      before = asked ? { asks: true, offers: asked[1] !== undefined } : /^that\b/iu.test(piece) ? before : { asks: false, offers: false };
      conditions = [...conditions, ...piece.match(CONDITION) ?? []];
      return { text: piece, words: content(piece), amounts: readGamingAmounts(piece).amounts, conditions, ...before, opens: at === 0 && index === 0 };
    });
  }));
}

/** The player's own state and plans. What something costs, needs or gives is a statement about the game, also with an "I". */
const OWN = /\b(?:i|we|for me)\b|\bmy plan\b/iu;
const ABOUT_GAME = /\b(?:need|pay|buy|sell|get|upgrade|craft)\b|\buse\b[^.!?]* to\b|\b(?:i|we) (?:think|thought|heard|read|know|believe)\b/iu;
const DENIAL = /\b(?:not|no|never|cannot|none|immune|disabled)\b|n['’]t\b/iu;
/** "Does not make you immune" denies nothing any more. */
const isDenied = (text: string) => (text.match(new RegExp(DENIAL.source, 'giu')) ?? []).length % 2 === 1;
const ADVICE = new RegExp([String.raw`^(?:(?:and|but|so|then) )?(?:do not|don['’]t|never|always|please|try|let|make sure|be)\b`, String.raw`\b(?:should|would|might|may|want|have to)\b`,
  // A judgement names no fact that a patch changes.
  String.raw`\b(?:better|best|worth|enough|good|fine|easy|hard)\b`].join('|'), 'iu');
const CONDITION = /\b(?:if|when|while|whenever|unless|until|once|after|before|with|without|during|against|below|above|at (?:level|night)|on (?:hard|easy|normal|nightmare))\b/giu;
const DIFFERENCE = /\b(?:more|left|short|missing)\b/iu;
const CONNECTS = /^(?:(?:and|but|so|then|because|since|that|which) )+/iu;
const PRONOUN = /^(?:it|its|they|their|he|she|this|these|those)\b/iu;
/** "Fish stew is solid" states something. "Keep in mind", "nice plan" and "not overdrive" do not. */
const STATES = /\s(?:is|are|was|were|has|have|got|can|will|\p{L}{2,}s)\b/iu;
const REJECTS = /\b(?:that|this|it)(?:['’]s| is) (?:not (?:right|true|correct)|wrong|outdated)\b/iu;
const OPENS_WITH_NO = /^no\b(?! (?:problem|worries|need))/iu;
/** A level or a rank is no amount, but a player can still have the wrong one. */
const RANK = /\b(level|tier|rank) (\d+)\b/giu;
const PLACE = new RegExp(String.raw`\b(?:at|in|on|from|near) (?:the|an?) (?!(?:\p{L}+ ){0,2}${GAMING_CHANGE_CAUSE}\b)([\p{L}'’-]+)`, 'iu');

/** Whether an answer without sources corrects a statement about the game that the player made. */
export function gamingCorrectsPlayer(said: string, answer: string): boolean {
  const player = clausesOf(said).filter(({ text }) => !OWN.test(text) || ABOUT_GAME.test(text));
  const stated = player.filter(({ asks }) => !asks);
  const known = gamingLexicalTokens(said);
  const knows = (word: string) => known.some(other => gamingSameWord(word.toLowerCase(), other));
  const shared = (words: readonly string[], clause: Clause) => words.filter(word => clause.words.some(other => gamingSameWord(word, other)));

  // "The bow costs 75" says nothing about the price of the flask, and "it" is the bow after that. "At the mill" says nothing about the harbor.
  let same = true;
  const facts = clausesOf(answer).filter(clause => {
    const text = clause.text.replace(CONNECTS, '');
    const first = gamingLexicalTokens(text).find(word => !/^(?:the|an?|each|every|my|your|whole|entire|full|\d.*)$/u.test(word));
    if (!PRONOUN.test(text)) {
      const named = (text.match(/(?<=\p{Ll} )\p{Lu}[\p{L}'’-]+/gu) ?? []).every(knows) && (first === undefined || /^(?:you|players?)$/u.test(first) || gamingFunctionWord(first) || knows(first));
      if (named || STATES.test(text)) same = named;
    }
    const place = PLACE.exec(text)?.[1];
    return same && STATES.test(clause.text) && !ADVICE.test(text) && (!place || knows(place));
  });
  const unconditional = ({ conditions }: Clause, clause: Clause) => conditions.every(word => new RegExp('\\b' + word.replace(/^at (?=level)/iu, '') + '\\b', 'iu').test(clause.text));

  const otherAmount = (fact: Clause, clause: Clause) => !DIFFERENCE.test(fact.text) && clause.amounts.some(amount => {
    const alike = fact.amounts.filter(item => gamingSameMeasure(amount, item) ?? shared(fact.words, clause).length > 0);
    return alike.length > 0 && alike.every(item => item.value !== amount.value);
  }) || shared(fact.words, clause).length > 2 && [...fact.text.matchAll(RANK)].some(([, rank, number]) => [...clause.text.matchAll(RANK)].some(([, other, stated]) => rank.toLowerCase() === other.toLowerCase() && number !== stated));
  const denies = (fact: Clause, clause: Clause) => {
    const [one, other] = [fact, clause].map(({ text }) => isDenied(text) ? DENIAL.exec(text) : null);
    if (Boolean(one) === Boolean(other)) return false;
    // What the negation governs begins right after it. "It does not stun" denies no slowing.
    const [denial, denying, denied] = one ? [one, fact, clause] : [other!, clause, fact];
    const governed = content(denying.text.slice(denial.index + denial[0].length));
    return shared(governed.slice(0, 1), denied).length > 0 || shared(governed, denied).length > 1;
  };
  if (facts.some(fact => player.some(clause => (!clause.asks || clause.offers) && unconditional(fact, clause) && otherAmount(fact, clause)))) return true;
  if (facts.some(fact => stated.some(clause => unconditional(fact, clause) && denies(fact, clause)))) return true;
  if (!stated.some(({ words }) => words.length > 1)) return false;
  const answers = clausesOf(answer);
  return answers.some(({ text }) => REJECTS.test(text)) || facts.some(({ text }) => gamingStatementTense(text) === 'since')
    // "No" answers a question where there is one.
    || !clausesOf(said).some(({ asks }) => asks) && answers.some(({ text, opens }) => opens && OPENS_WITH_NO.test(text));
}
