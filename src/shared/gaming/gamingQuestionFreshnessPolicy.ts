export type GamingQuestionFreshness = 'stable' | 'patch_sensitive' | 'seasonal' | 'live_status';
export type GamingFreshnessDisposition = 'NOT_REQUIRED' | 'ADVISORY' | 'REQUIRED';
export type GamingFreshnessRequirement = 'current_patch' | 'live_status';
type GamingFreshnessRequest = { prompt: string; mode?: string; requestedVersion?: string;
  freshnessRequirement?: GamingFreshnessRequirement; constraints?: readonly string[] };

const RECENT_CHANGES = /\bwhat\s+(?:changed|changes)\b[^?!.\n]{0,60}\b(?:today|now|currently)\b/iu;
export const GAMING_HISTORICAL_SCOPE = /\b(?:as\s+of|historical|previous\s+patch|old\s+patch)\b/iu;

function asksCurrentCompatibility(prompt: string): boolean {
  return /\bas of (?:today|now)\b/iu.test(prompt)
    || /\b(?:guide|patch|update|version|build|mechanics?|it|this|that)\b.{0,60}\b(?:still (?:works?|valid|accurate|compatible|applicable|appl(?:y|ies))|up[ -]to[ -]date|is (?:still )?current|current today)\b/iu.test(prompt)
    || /\b(?:is|are|does|do)\b.{0,80}\b(?:still (?:work|apply)|current|latest|newest|live|compatible (?:today|now))\s*[?!.]*$/iu.test(prompt)
    || /\b(?:current|latest|live)\s+(?:game\s+)?(?:meta|compatibility|mechanics?|rules?|patch|version|update|release|client|servers?)\b/iu.test(prompt)
    || /\b(?:patch|version|update)\s+v?\d+(?:\.\d+){1,3}\b.{0,40}\b(?:active|live|current|latest|newest|today|now)\b/iu.test(prompt)
    || /\b(?:does|do|is|are)\b.{0,80}\b(?:work|apply|valid|accurate|compatible|viable)\s+(?:right\s+)?(?:now|today)\b/iu.test(prompt);
}

/** Keep discovery and each evidence requirement on the same release intent.
 * Preserve any named topic instead of assuming a fixed list of patch subjects. */
export function gamingPatchChangeRequest(prompt: string): { balance: boolean; topic: string } | undefined {
  const request = prompt.slice(0, 8_000);
  const change = /\b(?:(?:changes?|adjustments?)(?:\s+(?:were|was|have been|has been)\s+made)?|changed|(?:patch|update|release) notes|(?:buff|nerf)(?:s|ed)?)\b/giu;
  if (!/\b(?:latest|current|newest|last)\b[^?!.\n]{0,80}\b(?:patch|hotfix|update)\b/iu.test(request)
    || !change.test(request)
    || /\b(?:builds?|strateg(?:y|ies)|best|guides?|loadouts?|should|recommend\w*|meta|tips?|advice)\b/iu.test(request)) return;
  return {
    balance: /\b(?:balance|(?:buff|nerf)(?:s|ed)?)\b/iu.test(request),
    topic: request.replace(change, ' ').replace(/\b(?:did|were|got|been|latest|last|newest|patch|update|hotfix|cite|official|notes|combat|balance|specifically|especially|terms)\b/giu, ' ')
  };
}

export function isGamingPatchChangeQuestion(prompt: string): boolean {
  return Boolean(gamingPatchChangeRequest(prompt));
}

/** Question policy is conservative even when an explicit client mode says "guide". */
export function classifyGamingQuestionFreshness(input: GamingFreshnessRequest): GamingQuestionFreshness {
  const prompt = input.prompt.slice(0, 8_000).replace(/https?:\/\/\S+/giu, ' ');
  if (input.freshnessRequirement === 'live_status'
    || /\b(?:is|are)\s+(?:the\s+)?servers?\s+(?:up|back)(?=\s*(?:[?!.;,]|$))/iu.test(prompt)
    || /\b(?:are\s+)?servers?\s+(?:back\s+up|up\s+yet|up\s+right\s+now)\b/iu.test(prompt)
    || /\b(?:server\s+(?:status|outage|maintenance|down)|servers?\s+(?:are\s+)?(?:down|offline)|outage|login\s+(?:issues?|problems?)|maintenance\s+(?:now|today)|live\s+status|current\s+event\s+status)\b/iu.test(prompt)
    || /\bmaintenance\b[^?!.\n]{0,40}\b(?:end(?:s|ed)?|start(?:s|ed)?|begin(?:s)?|finish(?:es|ed)?|scheduled)\b[^?!.\n]{0,30}\b(?:now|today|currently|tonight|tomorrow)\b/iu.test(prompt)
    || /\b(?:is|are)\b.{0,100}\b(?:event|maintenance|servers?)\b.{0,60}\b(?:active|running|available|online|offline|down|live|over|ongoing|today|now)\b/iu.test(prompt)
    || /\b(?:event|maintenance|servers?)\b.{0,40}\b(?:is|are|still)\s+(?:still\s+)?(?:active|running|available|online|offline|down|live|over|ongoing)\b/iu.test(prompt)
    || /\b(?:event|maintenance)\b.{0,40}\b(?:has|have|is)\s+(?:already\s+|now\s+)?(?:end(?:ed)?|finish(?:ed)?|begun|started|cancelled|canceled|postponed)\b/iu.test(prompt)
    || /\b(?:has|have|did)\b.{0,60}\b(?:event|maintenance)\b.{0,30}\b(?:end(?:ed)?|finish(?:ed)?|begun|started|cancelled|canceled|postponed)\b/iu.test(prompt)
    || /\b(?:what|which)\b.{0,60}\bevent\b.{0,30}\b(?:current|active|running|live)\b/iu.test(prompt)) return 'live_status';
  if (/\b(?:season|seasonal|battle\s+pass|current\s+league)\b/iu.test(prompt)) return 'seasonal';
  if (input.freshnessRequirement === 'current_patch' || asksAboutBalanceChanges(prompt) || asksCurrentCompatibility(prompt)
    || requiresIndependentGuideCompatibility(input) || isGamingPatchChangeQuestion(prompt)) return 'patch_sensitive';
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
    || /\b(?:as\s+of|historical)\b/iu.test(prompt)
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
  const prompt = input.prompt.slice(0, 8_000).replace(/https?:\/\/\S+/giu, ' ').replace(/\bcurrent\s*\/\s*latest\b/giu, 'latest')
    .replace(/\bcurrent\s+(area|checkpoint|location|objective|progress|quest)\b/giu, '$1')
    .replace(/\bmy\s+current\s+(build|loadout|class|weapon|gear)\b/giu, 'my existing $1');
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
    || isGamingPatchChangeQuestion(prompt)
    || asksAboutBalanceChanges(prompt)
    || currentRelease
    || explicitCurrentRecommendation
    || RECENT_CHANGES.test(prompt)
    || asksCurrentCompatibility(prompt)
    || asksIdentity
    || asksActiveIdentity
    || currentStateRequest
    || /\b(?:current|latest)\b[^?!.\n]{0,80}\bbuild\s+(?:number|version)\b/iu.test(prompt)
    || /\b(?:what|which)\b.{0,60}\b(?:season|event)\b.{0,30}\b(?:current|active|running|live)\b/iu.test(prompt));
}

/** Both historical and numbered requests still require verified version scope. */
export function resolveGamingFreshnessDisposition(input: GamingFreshnessRequest): GamingFreshnessDisposition {
  if (input.requestedVersion || GAMING_HISTORICAL_SCOPE.test(input.prompt) || requiresGamingLiveCurrentness(input)) return 'REQUIRED';
  const classification = classifyGamingQuestionFreshness(input);
  return classification === 'stable' ? 'NOT_REQUIRED' : 'ADVISORY';
}

// The words that name a release also describe ordinary play: "release the
// captive", "update my map", "live bait". A demand for verified compatibility
// must name the release itself: a numbered release, or a release noun that ends
// its own phrase ("the released version", "this patch", "the live game").
const RELEASE_STATE = '(?:current|latest|newest|live|released)';
const RELEASE_PHRASE_END = "(?![\\p{L}\\p{N}'’-])(?!\\s+(?!(?:for|in|on|at|is|are|was|and|or|only|too|before|after|when|please|notes|of\\s+(?:the|this)\\s+(?:game|guide))\\b)\\p{L})";
const VERIFIED_RELEASE_DEMAND = new RegExp('\\b(?:only|must|require[sd]?|verify|verifiably|confirmed|verified|confirm|prove|check|validate)\\b[^?!.;\\n]{0,80}'
  + '(?:\\b(?:compatib\\w*|currentness)\\b'
  + '|\\b(?:patch|version|update|release)\\s+v?\\d'
  + `|\\b(?:(?:the|this|that)\\s+(?:${RELEASE_STATE}\\s+)?|${RELEASE_STATE}\\s+)(?:game\\s+)?(?:patch|version|update|release)${RELEASE_PHRASE_END}`
  + `|\\b(?:live|released)\\s+(?:game|build|client|servers?)${RELEASE_PHRASE_END})`, 'iu');

function requiresIndependentGuideCompatibility(input: GamingFreshnessRequest): boolean {
  if (input.mode !== 'guide') return false;
  const prompt = [input.prompt, ...(input.constraints ?? [])].join('\n').replace(/https?:\/\/\S+/giu, ' ');
  return VERIFIED_RELEASE_DEMAND.test(prompt)
    || /\b(?:works?|applies?|compatible|valid|accurate|supported)\s+(?:with|in|on|for|to)\s+(?:(?:game\s+)?(?:patch|update|version|release)\s+)?v?\d+(?:\.\d+){1,3}\b/iu.test(prompt);
}

/** A numbered guide topic is distinct from a request for verified compatibility. */
export function allowsGamingSourceScopedDelivery(input: GamingFreshnessRequest): boolean {
  if (input.mode !== 'guide') return false;
  const prompt = [input.prompt, ...(input.constraints ?? [])].join('\n').replace(/https?:\/\/\S+/giu, ' ');
  const request = { ...input, prompt };
  const classification = classifyGamingQuestionFreshness(request);
  return !requiresGamingLiveCurrentness(request) && !requiresIndependentGuideCompatibility(request)
    && !GAMING_HISTORICAL_SCOPE.test(prompt)
    && classification !== 'seasonal' && classification !== 'live_status'
    && !/\b(?:no|exclude|without|reject|omit)\s+(?:(?:any|all)\s+)?(?:unverified|outdated|historical|pre[ -]?release|preview|planned)\b/iu.test(prompt);
}
