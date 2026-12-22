import { GAMING_QUESTION_READ, type GamingPlayerContext } from './gamingPlayerContext.js';

export interface GamingProgressionInput extends GamingPlayerContext {
  prompt: string;
  game?: string;
}

const PROGRESS_FIELDS = ['currentArea', 'lastCompletedObjective', 'progressPoint'] as const;
// Where in the game something is. The older lanes count it as generic. A question that is read word for word keeps it.
const PLACE_TERMS = new Set('last early later first second third beginning start starting end ending middle'.split(' '));
const GENERIC_TERMS = new Set([...PLACE_TERMS, ...'a an and are as at be been by can could did do does doing for from go going had has have help how i im in is it ive just me my next now of on or please point progress progression quest objective checkpoint current currently area world location level game guide walkthrough request question should supposed step steps stuck tell that the then there this to was were what when where which with you your am after before completed completing defeated defeating finished finishing beat beating boss get getting find found need want would like appreciate use explain not yet unknown unsure sure some somewhere something anywhere nothing none dont know remember major chapter part section totally completely really lost confused answer make give short brief concise detailed spoiler spoilers difficulty platform story campaign guidance near mission missions advice ideas direction directions advise tips assist assistance'.split(' ')]);
const NON_STATE = /\b(?:if|would|could|might|suppose|imagine|hypothetical|hypothetically|not|never|haven['’]?t|hadn['’]?t|didn['’]?t|don['’]?t)\b/iu;
const PROGRESS_STATE_CLAUSE = /^\s*(?:(?:actually|well),?\s+)?(?:(?:if|since|because|suppose|imagine|hypothetically),?\s+)?(?:i|we|(?:the\s+)?user)\s+(?:(?:am|are|was|were|have|has|had|be|been|do|does|did|would|could|might|not|never|haven['’]?t|hadn['’]?t|didn['’]?t|don['’]?t|currently|just|already|yet)\s+)*(?:at|in|near|to|got\s+past|complete[ds]?|finish(?:ed)?|defeat(?:ed)?|beat(?:en)?|reach(?:ed)?)\b/iu;
const PROGRESSION_QUERY = /\bwhat\s+(?:(?:should|do|can)\s+i\s+)?(?:do\s+)?(?:next|now)\b|\bwhat\s+(?:am\s+i\s+supposed\s+to|should\s+i|do\s+i)\s+do\b|\bwhere\s+(?:(?:should|do|can)\s+i\s+)?go\b|\b(?:i['’]?m|i\s+am)\s+(?:(?:completely|totally|really)\s+)?(?:stuck|lost|confused)\b|\b(?:next\s+(?:step|objective)|how\s+(?:do|can)\s+i\s+(?:proceed|continue)|what\s+to\s+do)\b/iu;

function tokens(text: string): string[] {
  return text.normalize('NFKC').toLowerCase().replace(/['’]/gu, '').match(/[\p{L}\p{N}]+/gu) ?? [];
}

function expandGamingPlayerPronoun(clause: string): string {
  return clause.replace(/\b(i|we)['’](m|re|ve)\b/giu, (_match, subject: string, auxiliary: string) =>
    subject + ' ' + (auxiliary.toLowerCase() === 've' ? 'have' : auxiliary.toLowerCase() === 're' ? 'are' : 'am'));
}

/** A declared checkpoint can accompany a separate question without verifying player state. */
export function isGamingReportedProgressStatement(clause: string): boolean {
  const expanded = expandGamingPlayerPronoun(clause);
  return /^\s*(?:i|we)\s+/iu.test(expanded) && PROGRESS_STATE_CLAUSE.test(expanded)
    && hasUsefulGamingProgressValue(expanded);
}

/** A denied/conditional state and an explicit question can share a sentence.
 * Give them clauses of their own so either one's modal cannot erase the other. */
function progressionClauses(prompt: string): string[] {
  return prompt.split(/(?<!\d)\.|\.(?!\d)|[!?;\n]/u)
    .flatMap(sentence => sentence.split(/(?:,\s*|\s+(?:and|but)\s+)(?=(?:what|where|how|why|which|(?:can|could|would)\s+(?:i|we|you)|please)\b)/iu));
}

/** Exclude unasserted location/completion claims without discarding named tasks. */
export function filterGamingNonAffirmativeStateClauses(prompt: string): string {
  return progressionClauses(prompt)
    .filter(clause => {
      const expanded = expandGamingPlayerPronoun(clause);
      return !NON_STATE.test(clause) || !PROGRESS_STATE_CLAUSE.test(expanded);
    }).join(' ');
}

/** Presentation constraints cannot establish a gameplay point. */
function withoutPresentation(question: string): string {
  return question
    .replace(/\b(?:no|without|avoid|light|full)\s+spoilers?\b/giu, '')
    .replace(/\bspoilers?\s+(?:are\s+)?(?:allowed|ok|okay|fine|permitted)\b/giu, '')
    .replace(/\b(?:keep|make)\s+it\s+(?:short|brief|concise|detailed)\b/giu, '')
    .replace(/\b(?:be\s+brief|briefly|in\s+detail|detailed|concise)\b/giu, '')
    .replace(/\b(?:on\s+)?(?:pc|playstation(?:\s*\d)?|ps[345]|xbox(?:\s+series\s+[xs])?|switch|console)\b/giu, '')
    .replace(/\b(?:on\s+)?(?:easy|normal|standard|hard|nightmare)\s+(?:difficulty|mode)\b/giu, '');
}

/**
 * The words that a question has of its own. A reading sees the question word for word, so the backend need not know
 * what they mean: it asks the player only where there are none. Words that only ask, the name of the game and wishes
 * about the presentation do not count. A place in the game does ("after the first boss"), and so does what a denied or
 * supposed step is about ("I haven't beaten Margit yet"). A word of the title and one of the `weak` ones count where an
 * article makes them a thing ("the ring").
 */
export function gamingQuestionWords(input: GamingProgressionInput, weak: ReadonlySet<string> = new Set()): string[] {
  const stated = progressionClauses(input.prompt).map(clause => NON_STATE.test(clause)
    ? expandGamingPlayerPronoun(clause).replace(PROGRESS_STATE_CLAUSE, ' ') : clause).join(' . ');
  const title = tokens(input.game ?? '');
  let text = withoutPresentation(stated).normalize('NFKC').toLowerCase().replace(/['’]/gu, '');
  if (title.length) text = text.replace(new RegExp(`(?<![\\p{L}\\p{N}])${title.join('[^\\p{L}\\p{N}]+')}(?![\\p{L}\\p{N}])`, 'gu'), ' ');
  const things = new Set([...text.matchAll(/\b(?:the|an?|my|this|that)\s+([\p{L}\p{N}]+)/gu)].map(match => match[1]));
  const presentation = tokens([input.platform, input.difficulty, input.edition, input.version].filter(Boolean).join(' '));
  return tokens(text).filter(term => PLACE_TERMS.has(term) || !GENERIC_TERMS.has(term) && !presentation.includes(term)
    && (things.has(term) || !title.includes(term) && !weak.has(term)));
}

export function hasUsefulGamingProgressValue(value: string | undefined): boolean {
  if (!value || NON_STATE.test(value)) return false;
  return tokens(value).some(term => !GENERIC_TERMS.has(term));
}

/** Bounded lexical sufficiency, not inferred chronology or verified player state. */
export function assessGamingProgressionRequest(input: GamingProgressionInput): {
  progressionDependent: boolean;
  clarificationNeeded: boolean;
  hasProgressAnchor: boolean;
  hasRequestAnchor: boolean;
} {
  const progressionDependent = PROGRESSION_QUERY.test(input.prompt.replace(/\bwhat\s+i\s+should\s+do\b/giu, 'what should I do'));
  if (input[GAMING_QUESTION_READ]) {
    // Two statements of the question itself are no conflict, and neither is a field whose words stand in the question.
    // The reading sees both. A field that says something else than the question leaves the point open.
    const words = ` ${tokens(input.prompt).join(' ')} `;
    const open = PROGRESS_FIELDS.filter(field => input.contextConflicts?.includes(field) && input.contextOrigins?.[field] === 'explicit'
      && !words.includes(` ${tokens(input[field]?.replace(/^(?:the|an?)\s+/iu, '') ?? '').join(' ')} `));
    const hasProgressAnchor = PROGRESS_FIELDS.some(field => input.contextOrigins?.[field] !== 'tentative' && !open.includes(field)
      && gamingQuestionWords({ prompt: input[field]?.replace(new RegExp(NON_STATE.source, 'giu'), ' ') ?? '' }).length > 0);
    const hasRequestAnchor = gamingQuestionWords(input).length > 0;
    return { progressionDependent, hasProgressAnchor, hasRequestAnchor,
      clarificationNeeded: progressionDependent && !hasProgressAnchor && (open.length > 0 || !hasRequestAnchor) };
  }
  const conflictingProgress = PROGRESS_FIELDS.some(field => input.contextConflicts?.includes(field));
  const hasProgressAnchor = PROGRESS_FIELDS.some(field =>
    input.contextOrigins?.[field] !== 'tentative'
    && !input.contextConflicts?.includes(field)
    && hasUsefulGamingProgressValue(input[field]));
  const gameTerms = new Set(tokens(input.game ?? ''));
  const presentationTerms = new Set(tokens([input.platform, input.difficulty, input.edition, input.version].filter(Boolean).join(' ')));
  const hasRequestAnchor = tokens(withoutPresentation(filterGamingNonAffirmativeStateClauses(input.prompt))).some(term => !GENERIC_TERMS.has(term) && !gameTerms.has(term) && !presentationTerms.has(term));
  return {
    progressionDependent,
    clarificationNeeded: progressionDependent && (conflictingProgress || (!hasProgressAnchor && !hasRequestAnchor)),
    hasProgressAnchor,
    hasRequestAnchor
  };
}
