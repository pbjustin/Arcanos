import { GAMING_QUESTION_READ } from './gamingPlayerContext.js';

export type GamingQuestionFreshness = 'stable' | 'patch_sensitive' | 'seasonal' | 'live_status';
export type GamingFreshnessDisposition = 'NOT_REQUIRED' | 'ADVISORY' | 'REQUIRED';
export type GamingFreshnessRequirement = 'current_patch' | 'live_status';
type GamingFreshnessRequest = { prompt: string; game?: string; mode?: string; requestedVersion?: string;
  freshnessRequirement?: GamingFreshnessRequirement; constraints?: readonly string[]; [GAMING_QUESTION_READ]?: true };

const RECENT_CHANGES = /\bwhat\s+(?:changed|changes)\b[^?!.\n]{0,60}\b(?:today|now|currently)\b/iu;
const RELEASE_NOUN = '(?:patch(?:es)?|hotfix(?:es)?|updates?|releases?|versions?)\\b';
const TIME_WORD = '(?:current|latest|newest|last|recent|new|old|previous|next)';
const MONTH = '(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\\b';
/** A counted part of the game, such as "chapter 3" or "the first year". A numbered release and a date are none. */
const GAME_POINT = `(?:the\\s+)?(?!(?:\\p{L}+\\s+)?(?:${RELEASE_NOUN}|${MONTH}|(?:build|season|week|day|episode)\\b))(?:(?:first|second|third|fourth|fifth)\\s+\\p{L}+|\\p{L}+\\s+\\d{1,3}(?![\\d.]))`;
const PLAYER_OWN = new RegExp(`\\b(my|our)\\s+${TIME_WORD}\\s+(?!(?:game\\s+)?${RELEASE_NOUN}|(?:[\\p{L}\\p{N}'’-]+\\s+){0,3}(?:(?:season|meta|servers?|client|best|strongest|optimal|top|picks?|tiers?|recommend\\p{L}*)\\b))`, 'giu');
const RELEASE_OF = new RegExp(`\\b(?:(${TIME_WORD})\\s+)?${RELEASE_NOUN}\\s+of\\s+(?!(?:(?:the|this|that|your|our|my)\\s+)?(?:\\p{L}+\\s+)?(?:game|guide|client|servers?)\\b)`
  + '((?:the|an?|this|that|my|our|your|his|her|their)\\s+)?([\\p{L}\\p{N}]+)', 'giu');
/** The seasons of a calendar. Any other one may be a season of the live game. */
const CALENDAR_SEASON = /\b(the|an?|each|every|in|during)\s+(spring|summer|autumn|fall|winter|rainy|wet|dry|cold|warm|snowy|growing|planting|harvest|breeding|mating|fishing|hunting|monsoon)\s+seasons?\b/gu;
const STATE_AT_GAME_POINT = new RegExp(`(?<!\\b(?:still|now|currently|event|servers?|maintenance|banner|mode|playlist|raids?)\\b[^?!.\\n]{0,80}(?=[^?!.\\n]*\\b(?:week|day|episode|act|chapter)\\b))\\b(?:active|running|available|live|over|ongoing)\\s+(?:in|at|during|before|after|until|from)\\s+${GAME_POINT}`, 'giu');

/** What a live game releases or changes as a whole. */
const LIVE_THING = /^(?:mmo|title|dlc|expansion|season|meta|tier|balance|ladder|event|mode|app|beta|playlist|roster|store|shop)s?$/iu;

/**
 * A word speaks about a release of the game only by what it is attached to. The rules below read a question without the
 * release words that belong to something else. Where that is not certain, the word stays and the release is asked for.
 */
function releaseWording({ prompt, game }: Pick<GamingFreshnessRequest, 'prompt' | 'game'>): string {
  const title = game?.toLowerCase();
  return prompt.slice(0, 8_000).replace(/https?:\/\/\S+/giu, ' ')
    // The player: "my current two-handed weapon", "the axe that I currently carry".
    .replace(PLAYER_OWN, '$1 ').replace(/(?<!\b(?:should|could|can|would|do|did)\s+)\b(i|we)\s+currently\b/giu,
      (words: string, player: string) => /\b(?:best|strongest|optimal|top|meta|viable|recommend\p{L}*)\b/iu.test(prompt) ? words : player)
    // A thing: "a new patch of pumpkins", "the latest version of the grappling hook". A capital letter or a word of the
    // title may be the game, and so may a bare name in small letters after "latest".
    .replace(RELEASE_OF, (words: string, time: string | undefined, determiner: string | undefined, thing: string) => /^\p{Lu}/u.test(determiner ?? thing)
      || title?.includes(thing.toLowerCase()) || /^(?:current|latest|newest|last)$/iu.test(time ?? '') && (!title || !determiner || /^th(?:is|at)\s/iu.test(determiner) || LIVE_THING.test(thing)) ? words : (determiner ?? '') + thing)
    // The calendar of the game: "the spring season", "which season does it grow in". A live season has a number, a name or a place in time.
    .replace(CALENDAR_SEASON, '$1 $2')
    .replace(/\b(which|what)\s+seasons?(?=\s+(?:do|does|did|can|could|should|will)\b(?![^?!.\n]*\b(?:game|servers?|start|begin|end|now|moment|currently|today)\b))/giu, '$1')
    // A counted point of the game: "available in the first year" is one of its rules and no live state.
    .replace(STATE_AT_GAME_POINT, ' ');
}

const EARLIER_RELEASE = new RegExp(`\\bas\\s+of\\b(?!\\s+${GAME_POINT})|\\bhistorical\\b(?=[^?!.\\n]{0,80}(?:\\b(?:${RELEASE_NOUN}|(?:builds?|meta|seasons?|prices?|costs?|values?|stats?|rates?)\\b)|\\d\\.\\d))|\\b(?:previous|old)\\s+patch\\b`, 'iu');
/** An earlier release or a date. "As of chapter 3", "the historical museum" and "the old patch of weeds" name none. */
export const GAMING_HISTORICAL_SCOPE = { test: (question: string, read = false): boolean => read ? EARLIER_RELEASE.test(releaseWording({ prompt: question }))
  : /\b(?:as\s+of|historical|previous\s+patch|old\s+patch)\b/iu.test(question) };

/** Only where a reading of the evidence sees the question can words that belong to a thing in the game be left to it. Every other
 * route takes each release word as one about the live game. */
const questionWording = (input: GamingFreshnessRequest): string => input[GAMING_QUESTION_READ] ? releaseWording(input)
  : input.prompt.slice(0, 8_000).replace(/https?:\/\/\S+/giu, ' ');

/** Whether advice still holds. "Still works after the flood" names a moment of play and asks about a thing in the game. */
const IN_PLAY = `\\s+(?:after|before|during|if|when|while|once|until|without|against|under)\\b(?![^?!.\\n]*\\b(?:${RELEASE_NOUN}|(?:${TIME_WORD}|now|today|season|meta|dlc|expansion)\\b|(?:nerf|buff|balanc|rework|chang|buy|bought|purchas|refund|download|install|log)|\\b(?:online|play(?:ing|ed)?|start(?:ing|ed)?)\\b))`;
const STILL_HOLDS = new RegExp(`\\b(?:guide|patch|update|version|build|mechanics?|it|this|that)\\b.{0,60}\\b(?:still (?:valid|accurate|compatible|applicable|appl(?:y|ies))|up[ -]to[ -]date|is (?:still )?current|current today)\\b`
  + `|\\b(?:guide|patch|update|version|build|mechanics?)\\b.{0,60}\\bstill works?\\b|\\b(?:it|this|that)\\b.{0,60}\\bstill works?\\b(?!${IN_PLAY})`, 'iu');

function asksCurrentCompatibility(prompt: string, read = false): boolean {
  return /\bas of (?:today|now)\b/iu.test(prompt)
    || (read ? STILL_HOLDS : /\b(?:guide|patch|update|version|build|mechanics?|it|this|that)\b.{0,60}\bstill works?\b/iu).test(prompt) || STILL_HOLDS.test(prompt)
    || !read && /\b(?:is|are|does|do)\b.{0,80}\blive\s*[?!.]*$/iu.test(prompt)
    || !read && /\b(?:patch|version|update)\s+v?\d+(?:\.\d+){1,3}\b.{0,40}\b(?:active|live|current|latest|newest|today|now)\b/iu.test(prompt)
    || /\b(?:is|are|does|do)\b.{0,80}\b(?:still (?:work|apply)|current|latest|newest|compatible (?:today|now))\s*[?!.]*$/iu.test(prompt)
    || /(?:(?:^|[.!?,;\n]\s*|\b(?:and|but|or|if|whether)\s+)(?:is|are)\b[^?!.\n]{0,80}|\b(?:is|are)\s+(?:(?:already|still|now|currently|finally|right\s+now)\s+)?)\blive(?:\s+(?:right\s+now|now|today|yet|already))?\s*[?!.]*$/iu.test(prompt)
    || /\b(?:current|latest|live)\s+(?:game\s+)?(?:meta|compatibility|mechanics?|rules?|patch|version|update|release|client|servers?)\b/iu.test(prompt)
    || /\b(?:patch|version|update)\s+v?\d+(?:\.\d+){1,3}\b[^?!.\n]{0,40}\b(?:active|live|current|latest|newest|today|now)\b/iu.test(prompt)
    || /\b(?:does|do|is|are)\b.{0,80}\b(?:work|apply|valid|accurate|compatible|viable)\s+(?:right\s+)?(?:now|today)\b/iu.test(prompt);
}

/** Keep discovery and each evidence requirement on the same release intent.
 * Preserve any named topic instead of assuming a fixed list of patch subjects. */
export function gamingPatchChangeRequest(prompt: string, read = false): { balance: boolean; topic: string } | undefined {
  const request = prompt.slice(0, 8_000);
  const wording = read ? releaseWording({ prompt }) : request;
  const change = /\b(?:(?:changes?|adjustments?)(?:\s+(?:were|was|have been|has been)\s+made)?|changed|(?:patch|update|release) notes|(?:buff|nerf)(?:s|ed)?)\b/giu;
  if (!/\b(?:latest|current|newest|last)\b[^?!.\n]{0,80}\b(?:patch|hotfix|update)\b/iu.test(wording)
    || !change.test(wording)
    || /\b(?:builds?|strateg(?:y|ies)|best|guides?|loadouts?|should|recommend\w*|meta|tips?|advice)\b/iu.test(wording)) return;
  return {
    balance: /\b(?:balance|(?:buff|nerf)(?:s|ed)?)\b/iu.test(request),
    topic: request.replace(change, ' ').replace(/\b(?:did|were|got|been|latest|last|newest|patch|update|hotfix|cite|official|notes|combat|balance|specifically|especially|terms)\b/giu, ' ')
  };
}

export function isGamingPatchChangeQuestion(prompt: string, read = false): boolean {
  return Boolean(gamingPatchChangeRequest(prompt, read));
}

/** An outage of the service. Only one of the electricity ("the power outage in the lab"), or a quest with that name, is part of the game. */
function asksAboutServiceOutage(prompt: string, read = false): boolean {
  const service = read ? prompt.replace(/\b(?:power|electric(?:al|ity)?|energy|generator|light)\s+outages?\b|\boutage\s+(?:quest|mission|level|map)\b/giu, ' ') : prompt;
  return /\boutages?\b/iu.test(service)
    || /\b(?:is|are)\s+there\b[^?!.\n]{0,60}\boutages?\b|\boutages?\b[^?!.\n]{0,60}\b(?:now|today|tonight|currently|still|over)\b/iu.test(prompt);
}

/** Question policy is conservative even when an explicit client mode says "guide". */
export function classifyGamingQuestionFreshness(input: GamingFreshnessRequest): GamingQuestionFreshness {
  const prompt = questionWording(input);
  const read = input[GAMING_QUESTION_READ] === true;
  if (input.freshnessRequirement === 'live_status'
    || asksAboutServiceOutage(prompt, read)
    || /\b(?:is|are)\s+(?:the\s+)?servers?\s+(?:up|back)(?=\s*(?:[?!.;,]|$))/iu.test(prompt)
    || /\b(?:are\s+)?servers?\s+(?:back\s+up|up\s+yet|up\s+right\s+now)\b/iu.test(prompt)
    || /\b(?:server\s+(?:status|outage|maintenance|down)|servers?\s+(?:are\s+)?(?:down|offline)|login\s+(?:issues?|problems?)|maintenance\s+(?:now|today)|live\s+status|current\s+event\s+status)\b/iu.test(prompt)
    || /\bmaintenance\b[^?!.\n]{0,40}\b(?:end(?:s|ed)?|start(?:s|ed)?|begin(?:s)?|finish(?:es|ed)?|scheduled)\b[^?!.\n]{0,30}\b(?:now|today|currently|tonight|tomorrow)\b/iu.test(prompt)
    || /\b(?:is|are)\b.{0,100}\b(?:event|maintenance|servers?)\b.{0,60}\b(?:active|running|available|online|offline|down|live|over|ongoing|today|now)\b/iu.test(prompt)
    || /\b(?:event|maintenance|servers?)\b.{0,40}\b(?:is|are|still)\s+(?:still\s+)?(?:active|running|available|online|offline|down|live|over|ongoing)\b/iu.test(prompt)
    || /\b(?:event|maintenance)\b.{0,40}\b(?:has|have|is)\s+(?:already\s+|now\s+)?(?:end(?:ed)?|finish(?:ed)?|begun|started|cancelled|canceled|postponed)\b/iu.test(prompt)
    || /\b(?:has|have|did)\b.{0,60}\b(?:event|maintenance)\b.{0,30}\b(?:end(?:ed)?|finish(?:ed)?|begun|started|cancelled|canceled|postponed)\b/iu.test(prompt)
    || /\b(?:what|which)\b.{0,60}\bevent\b.{0,30}\b(?:current|active|running|live)\b/iu.test(prompt)) return 'live_status';
  if (/\b(?:season|seasonal|battle\s+pass|current\s+league)\b/iu.test(prompt)) return 'seasonal';
  if (input.freshnessRequirement === 'current_patch' || asksAboutBalanceChanges(prompt) || asksCurrentCompatibility(prompt, read)
    || requiresIndependentGuideCompatibility(input) || isGamingPatchChangeQuestion(prompt, read)) return 'patch_sensitive';
  // A build label alone does not turn a basic mechanic or initial attribute
  // decision into a claim about current balance. This only narrows the mode
  // fallback; explicit optimization, version and live-state signals still win.
  const basicClauses = prompt.replace(/\b(?:please\s+)?(?:keep|make)\s+it\s+(?:short|brief|concise|detailed|spoiler[ -]?free)\b/giu, '')
    .replace(/\b(?:please\s+)?(?:no|without|avoid)[ -]+(?:story\s+)?spoilers?\b|\bspoiler[ -]?free\b/giu, '')
    .split(/[?!.;\n]|\b(?:and|but|then|also)\b/iu).map(clause => clause.trim()).filter(Boolean);
  const basicBuildQuestion = basicClauses.length > 0 && basicClauses.every(clause => {
    // A comma or colon may join a mechanic question to a separate build request.
    // Keep contextual build mentions basic, but do not waive a requested build.
    const buildRequest = /(?:^|[,:—]|\bplease\b)\s*(?:(?:can|could|would)\s+you\s+)?(?:create|design|make|give|show|provide|assemble|plan)\b\s+(?!(?:(?:me|us)\s+)?(?:how|what|why|(?:(?:an?|the)\s+)?(?:explanation|description|details?|information|help|context))\b)(?:(?:me|us)\s+)?(?:[\p{L}\p{N}'’-]+\s+){0,6}(?:builds?|loadouts?|rotations?)\b/iu.test(clause)
      || /\b(?:builds?|loadouts?|rotations?)\b.{0,80}\byou\s+(?:should|can|could|would)\s+(?:create|design|make|give|show|provide|assemble|plan)\b/iu.test(clause)
      || /(?:^|[,:—])\s*(?:i|we)\s+(?:want|need|would\s+like)\s+(?!(?:to|(?:(?:an?|the)\s+)?(?:explanation|description|details?|information|help|context))\b)(?:[\p{L}\p{N}'’-]+\s+){0,6}(?:builds?|loadouts?|rotations?)\b/iu.test(clause);
    const attribute = /\b(?:stats?|attributes?|(?:stat|attribute)\s+points?)\b/iu.test(clause);
    const initialAllocation = attribute && /\b(?:level|raise|increase|allocate|spend|invest)\b/iu.test(clause)
      && /\b(?:first|initial|early[ -]game|starting|beginner)\b/iu.test(clause);
    // A question about how a named mechanic works needs no catalogue of
    // mechanics. Keep a question about the build itself on the advisory path.
    const subject = /\b(?:how|what)\s+(?:does|do)\s+(?!(?:i|we|you)\b)(.{1,160}?)\s+(?:work|affect|mean|do)\b/iu.exec(clause)?.[1];
    const explanation = subject && !/\b(?:builds?|loadouts?|rotations?)\b/iu.test(subject);
    const basicAction = /\bhow\s+(?:do|can|should)\s+i\s+(?:avoid|reduce|lower|manage)\b/iu.test(clause)
      && !/\b(?:builds?|loadouts?|rotations?)\b/iu.test(clause);
    return !buildRequest && (initialAllocation || explanation || basicAction);
  });
  // Strength questions occur in either order ("best build" / "which build is best").
  // Keep ordinary routes and puzzles stable unless their own question needs freshness.
  const combatSubject = /\b(?:weapons?|builds?|class(?:es)?|loadouts?|talents?|equipment|skills?|abilit(?:y|ies)|gear|armou?r|rotations?|stats?|attributes?)\b/iu.test(prompt);
  const effectivenessOrTime = /\b(?:best|better|strong(?:est|er)?|weak(?:est|er)?|effective(?:ness)?|powerful|optimal|viab(?:le|ility)|top|good|today|currently|now)\b/iu.test(prompt);
  const recommendationIntent = /\b(?:recommend(?:ed|ation|ations)?|suggest(?:ed|ion|ions)?)\b|\bshould\b.{0,80}\b(?:choose|pick|select|use|equip|play)\b/iu.test(prompt);
  if (input.requestedVersion || input.mode === 'meta' || input.mode === 'build' && !basicBuildQuestion || (combatSubject && (effectivenessOrTime || recommendationIntent))
    || RECENT_CHANGES.test(prompt)
    || GAMING_HISTORICAL_SCOPE.test(prompt, read)
    || /\b(?:patch|hotfix|balance|nerf|buff|meta|viable|latest|current(?!\s+(?:area|checkpoint|location|objective|progress|quest)\b)|right\s+now|dps|damage\s+(?:value|number)|weapon\s+effectiveness|(?:best|strongest)\s+(?:weapon|build|class|loadout|talent|equipment))\b/iu.test(prompt)) return 'patch_sensitive';
  return 'stable';
}

function asksAboutBalanceChanges(prompt: string): boolean {
  return /\b(?:last|recent|new)\s+(?:patch|hotfix|balance\s+update)\b/iu.test(prompt)
    || /\bdid\s+(?:they|the\s+devs?)\s+(?:nerf|buff|rebalance)\b/iu.test(prompt)
    || /(?:^|[?!.;,\n])\s*(?:(?:and|or|but)\s+)?(?:was|were)\s+(?:(?!\b(?:when|while|if|because|before|after)\b)[^?!.;,\n]){1,74}?\s+(?:nerfed|buffed|rebalanced)\b/iu.test(prompt)
    || /\b(?:what\s+(?:got|was|has\s+been)|(?:has|have)\b[^?!.\n]{1,74}\bbeen)\s+(?:nerfed|buffed|rebalanced)\b/iu.test(prompt);
}

/** A version is an applicability constraint. Only a request about live state
 * needs independent evidence of which release is active. */
export function requiresGamingLiveCurrentness(input: GamingFreshnessRequest): boolean {
  const read = input[GAMING_QUESTION_READ] === true;
  const wording = questionWording(input).replace(/\bcurrent\s*\/\s*latest\b/giu, 'latest')
    .replace(/\bcurrent\s+(area|checkpoint|location|objective|progress|quest)\b/giu, '$1');
  const prompt = read ? wording : wording.replace(/\bmy\s+current\s+(build|loadout|class|weapon|gear)\b/giu, 'my existing $1');
  const classification = classifyGamingQuestionFreshness({ ...input, prompt });
  const identityQuestion = /\b(?:what|which)(?:\s+(?:is|are)|['’]s)?\s+(?:the\s+)?(?:current|latest|newest|active)\s+([^?!.\n]{0,80}?)\b(?:patch|hotfix|update|release|version|build|season|league|event)\b/iu.exec(prompt);
  const asksIdentity = Boolean(identityQuestion && !/\b(?:best|build|loadout|strategy|guide|weapon|class|meta)\b/iu.test(identityQuestion[1]));
  const identityBeforeState = /\b(?:what|which)\s+([^?!.\n]{0,80}?)\b(?:patch|hotfix|update|release|version|build)\s+((?:is|are)\b[^?!.\n]{0,80})/iu.exec(prompt);
  const identityStatePredicate = identityBeforeState?.[2].split(/\b(?:and|but|then)\b/iu)[0] ?? '';
  const asksActiveIdentity = Boolean(identityBeforeState
    && /\b(?:current|latest|active|live|running|now|today)\b/iu.test(identityStatePredicate)
    && !/\b(?:best|better|good|viable|effective|optimal|works?|recommended|should)\b/iu.test(identityBeforeState[1] + identityStatePredicate));
  const currentRelease = /\b(?:current|latest|newest|active)\b[^?!.\n]{0,80}\b(?:patch|hotfix|update|release|version)\b/iu.test(prompt);
  const explicitCurrentRecommendation = /\b(?:current|latest|newest)\b[^?!.\n]{0,80}\b(?:meta|builds?|loadouts?|strateg(?:y|ies)|weapons?|class(?:es)?|recommendations?)\b/iu.test(prompt)
    || /\b(?:meta|builds?|loadouts?|strateg(?:y|ies)|weapons?|class(?:es)?)\b[^?!.\n]{0,80}\b(?:currently|right\s+now|current\s+meta)\b/iu.test(prompt)
    || /\b(?:today|now|currently)\b/iu.test(prompt) && /\b(?:best|strongest|optimal|meta)\b/iu.test(prompt)
      && /\b(?:weapons?|builds?|class(?:es)?|loadouts?|strateg(?:y|ies))\b/iu.test(prompt);
  const currentStateRequest = prompt.split(/[?!.;\n]|\b(?:and|but|then)\b/iu).some(clause => {
    const object = /\b(?:tell\s+me|show\s+me|identify|list|summarize|describe|explain|report)\s+(?:the\s+)?((?:current|latest|newest|active)\b.{0,120})/iu.exec(clause)?.[1] ?? '';
    return /\b(?:patch|hotfix|update|release)\s+(?:notes|changes|details|number|version|identity)\b/iu.test(object)
      || /\b(?:patch|hotfix|update|release|version|season|league|event)\b/iu.test(object)
      && !/\b(?:build|loadout|strategy|guide|weapons?|class|meta|recommend(?:ation|ations)?|tactics?)\b/iu.test(object);
  });
  return Boolean(input.freshnessRequirement
    || !input.requestedVersion && requiresIndependentGuideCompatibility(input)
    || classification === 'live_status'
    || isGamingPatchChangeQuestion(prompt, read)
    || asksAboutBalanceChanges(prompt)
    || currentRelease
    || explicitCurrentRecommendation
    || RECENT_CHANGES.test(prompt)
    || asksCurrentCompatibility(prompt, read)
    || asksIdentity
    || asksActiveIdentity
    || currentStateRequest
    || /\b(?:current|latest)\b[^?!.\n]{0,80}\bbuild\s+(?:number|version)\b/iu.test(prompt)
    || /\b(?:what|which)\b.{0,60}\b(?:season|event)\b.{0,30}\b(?:current|active|running|live)\b/iu.test(prompt));
}

/** Where the evidence is read: whether the question itself holds the number of the release that is asked for. */
export function gamingQuestionNamesItsRelease(input: { prompt: string; requestedVersion?: string; [GAMING_QUESTION_READ]?: true }): boolean {
  return Boolean(input[GAMING_QUESTION_READ] && input.requestedVersion && input.prompt.includes(input.requestedVersion));
}

/** Both historical and numbered requests still require verified version scope. */
export function resolveGamingFreshnessDisposition(input: GamingFreshnessRequest): GamingFreshnessDisposition {
  if (input.requestedVersion || GAMING_HISTORICAL_SCOPE.test(input.prompt, input[GAMING_QUESTION_READ]) || requiresGamingLiveCurrentness(input)) return 'REQUIRED';
  const classification = classifyGamingQuestionFreshness(input);
  return classification === 'stable' ? 'NOT_REQUIRED' : 'ADVISORY';
}

// The words that name a release also describe ordinary play: "release the
// captive", "update my map", "live bait". A demand for verified compatibility
// must name the release itself: a numbered release, or a release noun that ends
// its own phrase ("the released version", "this patch", "the live game"). What
// somebody must do "to trigger the release" is a step in the game.
const RELEASE_STATE = '(?:current|latest|newest|live|released)';
const RELEASE_PHRASE_END = "(?![\\p{L}\\p{N}'’-])(?!\\s+(?!(?:for|in|on|at|is|are|was|and|or|only|too|before|after|when|please|notes|of\\s+(?:the|this)\\s+(?:game|guide))\\b)\\p{L})";
const verifiedReleaseDemand = (read: boolean) => new RegExp('\\b(?:only|must|require[sd]?|verify|verifiably|confirmed|verified|confirm|prove|check|validate)\\b[^?!.;\\n]{0,80}'
  + '(?:\\b(?:compatib\\w*|currentness)\\b'
  + '|\\b(?:patch|version|update|release)\\s+v?\\d'
  + `|\\b(?:${read ? '(?<!\\bto\\s+(?!(?:verify|confirm|prove|check|validate|match)\\b)\\p{L}+\\s+)' : ''}(?:the|this|that)\\s+(?:${RELEASE_STATE}\\s+)?|${RELEASE_STATE}\\s+)(?:game\\s+)?(?:patch|version|update|release)${RELEASE_PHRASE_END}`
  + `|\\b(?:live|released)\\s+(?:game|build|client|servers?)${RELEASE_PHRASE_END})`, 'iu');
const READ_RELEASE_DEMAND = verifiedReleaseDemand(true);
const VERIFIED_RELEASE_DEMAND = verifiedReleaseDemand(false);

function requiresIndependentGuideCompatibility(input: GamingFreshnessRequest): boolean {
  if (input.mode !== 'guide') return false;
  const prompt = questionWording({ ...input, prompt: [input.prompt, ...(input.constraints ?? [])].join('\n') });
  return (input[GAMING_QUESTION_READ] ? READ_RELEASE_DEMAND : VERIFIED_RELEASE_DEMAND).test(prompt)
    || /\b(?:works?|applies?|compatible|valid|accurate|supported)\s+(?:with|in|on|for|to)\s+(?:(?:game\s+)?(?:patch|update|version|release)\s+)?v?\d+(?:\.\d+){1,3}\b/iu.test(prompt);
}

/** A numbered guide topic is distinct from a request for verified compatibility. */
export function allowsGamingSourceScopedDelivery(input: GamingFreshnessRequest): boolean {
  if (input.mode !== 'guide') return false;
  const prompt = [input.prompt, ...(input.constraints ?? [])].join('\n').replace(/https?:\/\/\S+/giu, ' ');
  const request = { ...input, prompt };
  const classification = classifyGamingQuestionFreshness(request);
  // "As of patch 1.2" asks no more than "in patch 1.2". Where the evidence is read, the reading finds whether a page speaks
  // about that release, and the notice says that nobody checked it. A date alone names no release to compare.
  const namedRelease = input[GAMING_QUESTION_READ] && input.requestedVersion && !/\bas\s+of\s+\d{4}-\d{2}-\d{2}\b/iu.test(prompt);
  return !requiresGamingLiveCurrentness(request) && !requiresIndependentGuideCompatibility(request)
    && (namedRelease || !GAMING_HISTORICAL_SCOPE.test(prompt, input[GAMING_QUESTION_READ]))
    && classification !== 'seasonal' && classification !== 'live_status'
    && !/\b(?:no|exclude|without|reject|omit)\s+(?:(?:any|all)\s+)?(?:unverified|outdated|historical|pre[ -]?release|preview|planned)\b/iu.test(prompt);
}
