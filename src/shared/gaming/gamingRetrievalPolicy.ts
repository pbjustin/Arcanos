import { filterGamingDocumentInstructions } from '@services/gamingDocumentExtraction.js';
import type { GamingEvidenceUnit } from './gamingEvidenceUnits.js';
import { normalizeGamingVersionContext, type GamingPlayerContext } from './gamingPlayerContext.js';
import { assessGamingProgressionRequest, filterGamingNonAffirmativeStateClauses, hasUsefulGamingProgressValue, isGamingReportedProgressStatement } from './gamingProgressionPolicy.js';
import { gamingPatchChangeRequest, isGamingPatchChangeQuestion } from './gamingQuestionFreshnessPolicy.js';
import { GAMING_CURRENTNESS_SOURCE_DATA } from './gamingCurrentnessSourceData.js';
import { gamingApplicabilityAssertionText, gamingRegistryLiteralPattern, resolveGamingRegistryGame } from './gamingGameRegistry.js';

export const GAMING_RETRIEVAL_POLICY_VERSION = 'gaming-player-retrieval/v2';
const STOP_WORDS = new Set('a an and are as at be by can do does for from how i in is it me my of on or should that the this to was what when where which who why with you about after before finishing completing completed finished defeated get go help please tell use using want would guide next now then need proceed continue current objective checkpoint step steps walkthrough explain detailed detail concise briefly spoiler spoilers spoilerfree beat defeat boss strategy game look up newly released beginner route supplied source opening simple summary summarize overview linked guides direct answer both am im m supposed stuck has have user major first'.split(' '));
const GENERIC_RELATIONSHIP_HEADS = String.raw`effects?|mechanics?|benefits?|locations?|stats?|attributes?|strengths?|weakness(?:es)?|resistances?|requirements?|costs?|propert(?:y|ies)`;
const GAMEPLAY_ACTIONS = new Set('activate access align allocate attack avoid block bring buy choose collect compare complete confirm craft cross defeat deploy dodge enter equip exit explore find finish focus follow gather heal improve inspect insert jump keep leave move open place plan plant practice prepare preserve press prioritize purchase raise reach read reduce register remove repair restore return rotate save select spend take trade travel turn unlock upgrade use visit wait'.split(' '));
const SOURCE_RELATION = /\b(?:is|are|was|were|has|have|uses?|costs?|requires?|needs?|opens?|unlocks?|grants?|blocks?|protects?|deflects?|reflects?|absorbs?|inflicts?|deals?|reduces?|restores?|increases?|changes?|stuns?|sells?|spawns?|drops?|equals?|provides?|supports?|contains?|includes?|prevents?|allows?|follows?|begins?|starts?|ends?|waits?|leaves?|progress(?:es)?|prioritizes?|retains?|favors?|combines?|improves?|determines?|depends?|gives?|causes?|offers?|halves?|staggers?|weighs?)\s+\S/iu;
// Productive finite verbs bind an object without relying on game vocabulary.
// An arbitrary plural noun ending in "s" is not by itself a predicate.
const FINITE_RELATION = /\b[\p{L}][\p{L}'’-]*(?:ates|ifies|izes|ises|ects|uces|ores|ows|cks|ches|shes|rms|rns|nks|lds|nts)\s+(?!(?:and|or|plus|as|is|are|was|were|has|have|can|could|must|should|may|will|would)\b)\S/iu;
const ATTRIBUTABLE_IMPERATIVE = /(?:^|[,:])\s*(?:(?:first|next|then)[,:]?\s+)?(?!(?:about|above|below|under|over|at|in|on|of|with|without|for|from|as|through|during|after|before|unless|because|while|where|when|if|that|this|the|an?|and|or|plus|but|its|their|these|those|your|our|my|we|you|they|he|she|is|are|was|were|has|does)\b)[\p{L}][\p{L}'’-]*\s+(?:the|a|an|your|our|their|its|this|that)\s+\p{L}/iu;
const CLAIM_CONTINUATION = /,\s*(?:(?:and|while|but|whereas)\s+)?|\s+(?:while|but|whereas)\s+/iu;
const NEGATED_SELECTION = /\b(?:no|not|never|except|unless|unlike|without)\b/iu;
const ACTION_COUNTS: Readonly<Record<string, number>> = { zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10 };

/** Compare digit and word counts without separating a number from its unit. */
export function gamingClaimWords(text: string): string {
  return claimDetail(text)
    .replace(/\b(?:zero|one|two|three|four|five|six|seven|eight|nine|ten)\b/gu, word => String(ACTION_COUNTS[word]))
    .replace(/(\d)[ -]+(\p{L}+?)s?\b/gu, '$1 $2').replace(/\brequires\b/gu, 'require');
}
const FIRST_ACTIONS = /\bfirst\s+(zero|one|two|three|four|five|six|seven|eight|nine|ten|\d+)\s+(?:(?:concrete|ordered)\s+)?actions?\b/iu;
const ACTION_COUNT_ACQUISITION_TITLE = /\bfirst\s+(?:zero|one|two|three|four|five|six|seven|eight|nine|ten|\d+)\s+actions?\s+(?:book|manual|handbook|tome)\b/iu;
const FIRST_STEPS = /\bfirst\s+(?:concrete\s+|ordered\s+)?steps(?=\s*[.!?,;]|\s*$|\s+(?:and|for|to|with)\b)/iu;
const ORDERED_ACTION_CONTINUATION = /^(?:(?:next|then)\b|[2-8][.)]\s+)/iu;
const SELECTION_HANDOFF = /^you\s+will\s+then\s+be\s+presented\s+with\s+[^.!?;,]{1,100}\b(?:map|menu|interface|panel|screen)\s+to\s+(select\s+[^.!?;,]{1,120}?)\s+and\s+register\s+(?:it|your\s+desire\s+to\s+claim\s+it)\.?$/iu;
const AFTER_SELECTION = /^after\s+selecting\s+the\s+([^,.!?;]{1,80}?)(?:\s+you\s+wish\s+to\s+claim)?,\s+you\s+(?:must|should|will)\s+then\s+(select\s+[^,.!?;]{1,120}?)\s+you\s+would\s+like\s+to\s+\p{L}+\s+in\s+the\s+([^,.!?;]{1,60})\.?$/iu;
const NUMBERED_ACTION_PREFIX = /^([1-8])[.)]\s+/u;
const PERIOD_ORDINAL = /^(?:to\s+(?:begin|start)\s+[^.!?;\n,:]{1,180}[,:]\s*)?[1-8]\.$/iu;
const CONTINUITY_FILLER = new Set('your our their its his her these those them player players commander commanders'.split(' '));
const AVOIDING_ACTION = /^avoid(?:ing)?\s+/iu;
const EQUIPMENT_UPGRADE_VERB = '(?:upgrade|reinforce|strengthen|improve)';
const EQUIPMENT_UPGRADE_WORD = new RegExp(`\\b${EQUIPMENT_UPGRADE_VERB}\\b`, 'iu');
const EQUIPMENT_UPGRADE_OBJECT = '(?:equipment|gear|armaments?|weapons?|tools?|armou?r)';
const EARLY_EQUIPMENT_TIMING = '(?:near the start|early in the game|at the start of the game|early on)';
const EQUIPMENT_UPGRADE_PREDICATE = `${EQUIPMENT_UPGRADE_VERB}\\s+(?:(?:your|the|an?)\\s+)?(?<object>${EQUIPMENT_UPGRADE_OBJECT})`;
const EQUIPMENT_UPGRADE_METHOD = '(?:use|visit|choose|select|spend|pay|bring|take|interact with)\\s+(?<method>[^.!?;\\n]{1,120})';
const EQUIPMENT_UPGRADE_MEANS_PREFIX = '\\s+(?:at|with|using|via|by)\\s+';
const EQUIPMENT_UPGRADE_MEANS = '[\\p{L}\\p{N}][^.!?;\\n]{1,120}';
const EQUIPMENT_UPGRADE_DETAIL = `${EQUIPMENT_UPGRADE_MEANS_PREFIX}(?<method>${EQUIPMENT_UPGRADE_MEANS})`;
const EQUIPMENT_UPGRADE_WITHHELD_METHOD = /\b(?:at|with|using|via|by)\s+(?:some\s+(?:point|time)|a\s+later\s+(?:point|time)|no\s+(?:(?:clear|known|documented)\s+)?(?:method|instructions?|steps?))\b/iu;
const GAMEPLAY_FUTURE_RELEASE = /\b(?:coming\s+soon|(?:in|with|after|once)\s+(?:(?:the\s+)?next|a\s+future)\s+(?:update|patch|release|season))\b/iu;
const GUIDE_REFERENCE_DESTINATION = String.raw`(?:(?:this|that|the|an?|another|my|our|your)\s+)?(?:(?:separate|other|linked|full|online)\s+){0,2}(?:guide|walkthrough|wiki|article|page)(?=\s*(?:$|[.,]|(?:for|on|about|above|below|here|linked|elsewhere)\b))`;
const EQUIPMENT_UPGRADE_REFERENCE_ONLY = new RegExp(String.raw`^(?:(?:using|following|visiting|consulting|reading)\s+)?${GUIDE_REFERENCE_DESTINATION}`, 'iu');
const EQUIPMENT_UPGRADE_UNAVAILABLE_MEANS = /(?:^(?:(?:an?|some|the)\s+)?|\b(?:that|which)\s+(?:is|are|remains?)\s+)(?:(?:still|currently)\s+)?(?:unknown|unavailable|inaccessible|unspecified|undisclosed)\b/iu;
const EQUIPMENT_UPGRADE_STATEMENTS = [
  new RegExp(`^(?:you\\s+(?:can|must|should)\\s+)?${EQUIPMENT_UPGRADE_PREDICATE}${EQUIPMENT_UPGRADE_DETAIL}`, 'iu'),
  new RegExp(`^${EQUIPMENT_UPGRADE_METHOD}\\s+to\\s+${EQUIPMENT_UPGRADE_PREDICATE}(?=\\s*(?:[.!?]|$)|${EQUIPMENT_UPGRADE_MEANS_PREFIX}${EQUIPMENT_UPGRADE_MEANS})`, 'iu'),
  new RegExp(`^to\\s+${EQUIPMENT_UPGRADE_PREDICATE},\\s*${EQUIPMENT_UPGRADE_METHOD}`, 'iu'),
  new RegExp(`^[^,.!?;\\n]{1,120}?\\s+(?:lets?\\s+you|allows?\\s+you\\s+to)\\s+${EQUIPMENT_UPGRADE_PREDICATE}${EQUIPMENT_UPGRADE_DETAIL}`, 'iu')
];

const WATERCRAFT = '(?:boat|ship|ferry)';
const WATERCRAFT_EXIT = '(?:(?:get|gets|got|getting|step|steps|stepped|stepping|climb|climbs|climbed|climbing|walk|walks|walked|walking)\\s+off|disembark(?:s|ed|ing)?\\s+from)';
const OPENING_CHECKPOINT = 'at\\s+the\\s+beginning';
const PLAYER_DISEMBARKATION = new RegExp(`^(?:(?:i\\s+(?:have\\s+)?|i['’]ve\\s+))?(?:just\\s+)?${WATERCRAFT_EXIT}\\s+the\\s+${WATERCRAFT}(?:\\s+(?<opening>${OPENING_CHECKPOINT}))?\\s*[.!]?$`, 'iu');
const DISEMBARKATION_NEXT_QUERY = /^(?:what\s+(?:(?:should|can|do)\s+i\s+do\s+)?(?:next|now)|where\s+(?:should|can|do)\s+i\s+go\s+(?:next|now)|how\s+(?:do|can|should)\s+i\s+(?:continue|proceed))\s*(?=[.!?,;]|$|\band\s+(?:what|where|how|why|which)\b)/iu;
const DISEMBARKATION_HANDOFF = new RegExp(`^(?:after|once)\\s+(?:(?:you\\s+(?:have\\s+)?)?${WATERCRAFT_EXIT}\\s+the\\s+${WATERCRAFT}|(?<docking>the\\s+${WATERCRAFT}\\s+docks))\\s*(?:(?<opening>${OPENING_CHECKPOINT})|(?:at|in|near|outside)\\s+(?![^,.!?;\\n]{0,120}\\b(?:and|or|while|where|when|after|before|during|until|then)\\b)(?<location>[^,.!?;\\n]{1,120}))?,\\s*(?<action>.+)$`, 'iu');
const HANDOFF_COMMAND_PREFIX = String.raw`(?:(?:you\s+(?:should|must)|next|then)\s+)?`;
const HANDOFF_DESTINATION_MOVEMENT = String.raw`(?:walk|run|head)\s+(?:to|towards?|through|past)`;
const HANDOFF_REFERENCE_ONLY = new RegExp(String.raw`^${HANDOFF_COMMAND_PREFIX}(?:read|consult|visit|see|follow|open|check|${HANDOFF_DESTINATION_MOVEMENT})\s+${GUIDE_REFERENCE_DESTINATION}`, 'iu');
const WATERCRAFT_HANDOFF_ACTION = new RegExp(String.raw`^${HANDOFF_COMMAND_PREFIX}(?:drive\s+|(?:get|climb|step)\s+(?:in|into|onto)\s+|${HANDOFF_DESTINATION_MOVEMENT}\s+)\p{L}`, 'iu');

type GamingEquipmentUpgrade = 'equipment' | 'weapons' | 'tools' | 'armor';
interface GamingDisembarkationCheckpoint { game: string; opening: boolean }

function equipmentUpgradeKind(object: string): GamingEquipmentUpgrade {
  if (/^(?:armaments?|weapons?)$/iu.test(object)) return 'weapons';
  if (/^tools?$/iu.test(object)) return 'tools';
  return /^armou?r$/iu.test(object) ? 'armor' : 'equipment';
}

/** Keep modifiers and named items on the existing exact-topic path. */
function requestedEquipmentUpgrade(clause: string): Pick<GamingRequestRequirement, 'equipmentUpgrade' | 'earlyEquipmentUpgrade'> | undefined {
  const match = new RegExp(`^\\s*(?:please\\s+)?(?:how\\s+(?:(?:do|can|should)\\s+(?:i|we)|to)\\s+)${EQUIPMENT_UPGRADE_VERB}\\s+(?:(?:my|our|the|an?)\\s+)?(${EQUIPMENT_UPGRADE_OBJECT})(?:\\s+(${EARLY_EQUIPMENT_TIMING}))?\\s*[.!?]?$`, 'iu').exec(clause);
  return match ? { equipmentUpgrade: equipmentUpgradeKind(match[1]), ...(match[2] ? { earlyEquipmentUpgrade: true } : {}) } : undefined;
}

function equipmentUpgradeMethod(statement: string, target: GamingEquipmentUpgrade): string | undefined {
  if (/[?"“”‘`]|\b(?:not|never|unless|if|might|could|would|will|planned|planning|expects?|expected|rumou?rs?|supposedly|reportedly)\b|n['’]t\b/iu.test(statement)
    || EQUIPMENT_UPGRADE_WITHHELD_METHOD.test(statement) || GAMEPLAY_FUTURE_RELEASE.test(statement)) return;
  const clause = statement.trim().replace(/^(?:(?:first|then|next)[,:]?\s+|[1-8][.)]\s+)/iu, '')
    .replace(/^(?:at|in|near|inside)\s+[^,.!?;]{1,120},\s*/iu, '');
  for (const pattern of EQUIPMENT_UPGRADE_STATEMENTS) {
    const claim = pattern.exec(clause)?.groups;
    if (claim && equipmentUpgradeKind(claim.object) === target
      && !EQUIPMENT_UPGRADE_REFERENCE_ONLY.test(claim.method.trim())
      && !EQUIPMENT_UPGRADE_UNAVAILABLE_MEANS.test(claim.method.trim())) return claim.method.trim();
  }
}

/** A source needs an affirmative action, its object and a method in one statement. */
function supportsEquipmentUpgrade(text: string, target: GamingEquipmentUpgrade): boolean {
  if (text.length > 8_000) return false;
  const owned = gamingApplicabilityAssertionText(text);
  return owned.complete && owned.text.split(/\n+|(?<=[.!?])\s+|;\s*/u)
    .some(statement => equipmentUpgradeMethod(statement, target) !== undefined);
}

/** Bind early availability to the acquired method. A neighboring method
 * may refer to its object directly, but it cannot inherit unrelated timing. */
export function gamingEarlyEquipmentUpgradePassages(text: string, requirement: GamingRequestRequirement): string[] {
  const target = requirement.equipmentUpgrade;
  if (!target || text.length > 8_000) return [];
  const owned = gamingApplicabilityAssertionText(text);
  if (!owned.complete) return [];
  const sentences = owned.text.split(/\n+|(?<=[.!?])\s+/u).map(line => line.trim()).filter(Boolean);
  const early = new RegExp(`\\b${EARLY_EQUIPMENT_TIMING}\\b`, 'iu');
  const trailing = new RegExp(`\\s+${EARLY_EQUIPMENT_TIMING}([.!]?)$`, 'iu');
  return sentences.flatMap((statement, index) => {
    const method = equipmentUpgradeMethod(statement.replace(trailing, '$1'), target);
    if (!method || gamingDetachedQualification(sentences[index - 1] ?? '', [], { requirement, text: statement })) return [];
    if (early.test(statement) && !gamingDetachedQualification(sentences[index + 1] ?? '')) return [statement];
    const object = /^(?:(?:the|an?)\s+)?([\p{L}\p{N}'’-]+(?:\s+[\p{L}\p{N}'’-]+){0,5})(?=\s+(?:at|in|on|near|and)\s+|$)/iu.exec(method)?.[1];
    const access = /^new players can use this ([\p{L}'’-]+) before [^.!?;]{1,100}[.!]?$/iu.exec(sentences[index + 1] ?? '');
    return object && access && gamingLexicalTokens(object).at(-1) === access[1].toLowerCase()
      && !gamingDetachedQualification(sentences[index + 2] ?? '')
      ? [statement + ' ' + sentences[index + 1]] : [];
  });
}

/** Recognize a specific player checkpoint without mapping general arrival to disembarkation. */
function requestedDisembarkation(input: GamingRetrievalPolicyInput): GamingDisembarkationCheckpoint | undefined {
  if (!input.game || input.mode !== 'guide' || input.contextOrigins?.progressPoint === 'tentative'
    || input.contextConflicts?.includes('progressPoint')
    || !DISEMBARKATION_NEXT_QUERY.test(gamingTopicalRequest(input.prompt).trim())) return;
  const checkpoint = PLAYER_DISEMBARKATION.exec(input.progressPoint?.trim() ?? '')?.groups;
  if (checkpoint) return { game: input.game, opening: Boolean(checkpoint.opening) };
}

/** Bind a third-person checkpoint to an earned player instruction in one walkthrough paragraph. */
function gamingNarratedDisembarkation(text: string, game: string, openingOnly = false): string[] {
  if (!/\bafter\s/iu.test(text) || !/\bdrive\s/iu.test(text)) return [];
  const vessel = new RegExp(String.raw`^${WATERCRAFT}$`, 'iu');
  const actors = [...new Set(resolveGamingRegistryGame(game)?.guideTopics?.flatMap(topic =>
    topic.actions.flatMap(action => action.objects.some(object => vessel.test(object)) ? action.actors ?? [] : [])) ?? [])];
  if (!actors.length) return [];
  const actor = actors.map(gamingRegistryLiteralPattern).join('|');
  const opening = new RegExp(String.raw`^after\s+(?<introduction>(?:watching|seeing)\s+the\s+introduction(?:\s+to\s+the\s+game)?\s+where\s+)?(?:${actor})(?:\s+and\s+(?:his|her|their)\s+(?:(?:fellow|other)\s+)?[\p{L}-]{1,32})?\s+${WATERCRAFT_EXIT}\s+(?:(?:the|a|an)\s+)?(?:(?!overlooking\b|facing\b|near\b|past\b|by\b|before\b|beside\b|platform\b)[\p{L}'’-]{1,32}\s+){0,2}${WATERCRAFT}(?:\s+(?:(?:that\s+brought\s+(?:them|you)\s+into)|at|in)\s+(?<location>[\p{L}][\p{L} -]{0,79}))?,\s*(?<companion>[\p{L}'’-]{1,32}(?:\s+(?!has\b)[\p{L}'’-]{1,32})?)\s+(?:(?:has\s+)?arrived|came|comes)\s+to\s+(?:collect|meet|pick\s+up)\s+you\.$`, 'iu');
  const onward = /^(?:once|when)\s+you(?:\s+are|['’]re)\s+in\s+(?<possessor>his|her)\s+(?:car|vehicle),\s*you(?:['’]ll|\s+will)\s+(?:need|have)\s+to\s+(?<action>drive\s+(?<passenger>him|her)\s+(?:back\s+)?to\s+(?:(?:his|her|their|the)\s+)?(?:[\p{L}][\p{L} -]{1,80}|['‘][\p{L} -]{2,40}['’]))\.$/iu;
  const handoffs: string[] = [];
  for (const paragraph of text.split(/\n\s*\n/u)) {
    // A heading or explanatory lead-in cannot license an illustrative sequence.
    if (paragraph.length > 1_600 || !/^\s*after\b/iu.test(paragraph)) continue;
    const acquired = gamingApplicabilityAssertionText(paragraph);
    if (!acquired.complete) continue;
    const [sentence, ...following] = paragraph.matchAll(/[^.!?\r\n]+[.!?](?=\s|$)/gu);
    if (!sentence) continue;
    const lead = sentence[0].trim();
    const checkpoint = opening.exec(lead)?.groups;
    if (!checkpoint || openingOnly && !checkpoint.introduction
      || !acquired.text.slice(sentence.index, sentence.index + sentence[0].length).includes(lead)) continue;
    const person = new RegExp(String.raw`^(?:he|she|${gamingRegistryLiteralPattern(checkpoint.companion)})(?=\s|['’])`, 'iu');
    for (const next of following.slice(0, 3)) {
      const statement = next[0].trim();
      const direction = onward.exec(statement)?.groups;
      if (direction) {
        // Allow a quoted destination name, while the driving predicate itself must be acquired prose.
        const prefix = statement.replace(/\s+['‘][\p{L} -]{2,40}['’]\.$/u, '');
        if (acquired.text.slice(next.index, next.index + next[0].length).includes(prefix)
          && (direction.possessor.toLowerCase() === 'his' ? 'him' : 'her') === direction.passenger.toLowerCase())
          handoffs.push(gamingLexicalTokens(checkpoint.location ?? '').join(' ') + '\u0000' + gamingLexicalTokens(direction.action).join(' '));
        break;
      }
      const continuesPickup = /\b(?:happy|glad|pleased)\s+to\s+see\s+you\b/iu.test(statement)
        || /,\s*so\s+it['’]s\s+over\s+to\s+you\.$/iu.test(statement) && /\bto\s+drive\b/iu.test(statement);
      if (!person.test(statement) || !continuesPickup
        || /\b(?:next\s+(?:mission|chapter|quest)|later|afterwards|meanwhile|unless|no\s+(?:car|vehicle))\b/iu.test(statement)) break;
    }
  }
  return handoffs;
}

/** Keep each affirmative player handoff intact so a bare request cannot pick between distinct routes. */
export function gamingDisembarkationHandoffs(text: string, checkpoint?: GamingDisembarkationCheckpoint, intactText = text): string[] {
  if (text.length > 8_000) return [];
  const owned = gamingApplicabilityAssertionText(text);
  if (!owned.complete) return [];
  const direct = owned.text.split(/\n+|(?<=[.!?])\s+|;\s*/u).flatMap(statement => {
    if (/[?"“”‘`]|\b(?:not|never|unless|if|might|could|would|will|plans?|planned|planning|expects?|expected|suppose|imagine|rumou?rs?|supposedly|reportedly)\b|n['’]t\b/iu.test(statement)
      || GAMEPLAY_FUTURE_RELEASE.test(statement)) return [];
    const handoff = DISEMBARKATION_HANDOFF.exec(statement.trim())?.groups;
    if (!handoff || HANDOFF_REFERENCE_ONLY.test(handoff.action)) return [];
    // Docking can support the opening handoff when the passage anchors both.
    if (checkpoint?.opening ? !handoff.opening : handoff.docking) return [];
    if (!gamingActionInstruction(handoff.action, false) && !WATERCRAFT_HANDOFF_ACTION.test(handoff.action)) return [];
    return [gamingLexicalTokens(handoff.location ?? '').join(' ') + '\u0000' + gamingLexicalTokens(handoff.action).join(' ')];
  });
  return checkpoint && intactText.length <= 8_000
    ? [...direct, ...gamingNarratedDisembarkation(intactText, checkpoint.game, checkpoint.opening)] : direct;
}

/** Acquisition titles preserve their literal topic terms. */
function gamingLiteralAcquisitionTitle(prompt: string): boolean {
  return gamingAcquisitionObjectRequest(prompt) && (/["“][^"”\n]{1,160}["”]|\b\p{Lu}[\p{L}'’-]+\s+(?:for|of)\s+\p{Lu}[\p{L}'’-]+/u.test(prompt)
    || ACTION_COUNT_ACQUISITION_TITLE.test(prompt));
}

/** Keep action counts outside bounded quoted titles while preserving invalid counts for clarification. */
function gamingRequestedActionCount(prompt: string): number | undefined {
  const unquoted = prompt.replace(/"[^"\n]{1,160}"|“[^”\n]{1,160}”/gu, ' ');
  const scoped = gamingAcquisitionObjectRequest(prompt)
    ? unquoted.replace(ACTION_COUNT_ACQUISITION_TITLE, ' ') : unquoted;
  const match = FIRST_ACTIONS.exec(scoped);
  return match ? ACTION_COUNTS[match[1].toLowerCase()] ?? Number(match[1]) : undefined;
}

/** Resolve only closed, single-sentence coordinated references in the request. */
function gamingScopedRequest(prompt: string): string {
  return prompt.slice(0, 8_000)
    .replace(/\b(where\s+(?:is|are)\s+)([^.!?;\n]{1,120}?)\s+and\s+(what\s+(?:is|are|do|does)\s+)(?:they|it)\s+(used for|do)\b/giu,
      '$1$2 and $3$2 $4')
    .replace(/\b(what\s+materials\s+do\s+(?:i|we)\s+need\s+for\s+)([^.!?\n]{1,160}?)\s+and\s+(where\s+(?:can|do)\s+(?:i|we)\s+(?:find|obtain|buy|collect))\s+them\b/giu,
      (_match, prefix: string, subject: string, follow: string) => `${prefix}${subject} and ${follow} materials for ${subject}`)
    .replace(/(^|[.!?]\s+)((?:explain|list|describe)\s+)?([^.!?\n]{1,160}?)\s+prerequisites\s+and\s+its\s+(first\s+(?:one|two|three|four|five|six|seven|eight|nine|ten|\d+)\s+(?:(?:concrete|ordered)\s+)?actions?)\b/giu,
      (_match, boundary: string, frame: string = '', subject: string, actions: string) => `${boundary}${frame}${subject} prerequisites and ${actions} for ${subject}`)
    .replace(/\b(how\s+to\s+(?:start|begin|get\s+started\s+with)\s+)([^.!?\n]{1,160}?)\s+and\s+((?:identify|list|describe)\s+(?:the\s+)?required\s+materials)\b/giu,
      (_match, frame: string, subject: string, materials: string) => `${frame}${subject} and ${materials} for ${subject}`);
}

export interface GamingRetrievalPolicyInput extends GamingPlayerContext {
  requestedVersion?: string;
  game?: string;
  prompt: string;
  mode?: 'guide' | 'build' | 'meta';
  /** Request-local ranking hints. Never part of the claim or identity terms. */
  semanticTerms?: readonly string[];
  /** A proposed name must independently bind to this player's request. */
  procedureFocus?: string;
  /** Checked frontend coverage intent, bound to the request at hybrid intake. */
  coverageIntent?: GamingCoverageIntent;
}

export interface GamingRetrievalTerms {
  requestTerms: string[];
  contextTerms: string[];
  /** Only these terms drive candidate acquisition and the existing relevance floor. */
  focusTerms: string[];
}

/** Bind a choice to the player's own labels. Do not infer an affirmative
 * selection from negation, indecision or an interpretation supplied by the host. */
export function gamingSelectedPreference(options: string[], replies: string[]): boolean {
  const normalize = (value: string) => gamingLexicalTokens(value.replace(/^(?:the|an?)\s+/iu, '')).join(' ');
  const labels = options.map(normalize);
  const selected = new Set<number>();
  for (const reply of replies) {
    const [answer, excluded] = reply.trim().replace(/^(?:I\s+)?(?:prefer|choose|want|use)\s+/iu, '')
      .split(/,?\s+(?:not|rather than|instead of)\s+/iu);
    const key = normalize(answer);
    if (!key || /\?|\b(?:no|not|never|or|undecided|unsure|maybe)\b/iu.test(answer)) continue;
    labels.forEach((label, index) => {
      const initials = label.split(' ').map(word => word[0]).join('');
      if (excluded && normalize(excluded) === label) return;
      if (key === label || (/^[A-Z]{2,}$/u.test(answer) && key === initials)) selected.add(index);
    });
  }
  return selected.size === 1;
}

/** Only a whole statement of explicit indecision supplies alternatives.
 * Comparisons, recommendations and factual questions stay in the request. */
export function resolveGamingUserDecisionGap(input: GamingRetrievalPolicyInput): { prompt: string; clarification?: string } {
  if (!/\bbetween\b/iu.test(input.prompt)
    || /\b(?:compare|comparison|differences?|pros and cons|(?:do not|don['’]t|never) ask|you (?:choose|pick|decide)|(?:pick|choose|decide) (?:one|for me)|make the (?:choice|decision) for me)\b/iu.test(input.prompt))
    return { prompt: input.prompt };
  const preferences = [input.role, ...(input.constraints ?? [])].filter((value): value is string => Boolean(value));
  const marker = /(?:^|(?<=[.!?;\n]))[ \t]*I(?:['’]m| am)?\s+(?:undecided|unsure|not sure|torn|haven['’]t decided|can(?:['’]t|not) decide)\s+between\s+([^.!?;,\n]{3,133})(?=[.!?;\n]|$)/giu;
  let clarification: string | undefined;
  const prompt = input.prompt.replace(marker, (statement, alternatives: string) => {
    const options = alternatives.trim().split(/\s+(?:or|and|versus|vs)\s+/iu);
    if (options.length !== 2 || options.some(label => !/^\p{L}[\p{L}\p{N} ’'+/-]{0,63}$/u.test(label)
      || /\b(?:what|where|when|whether|how|which|why|please|include|explain|describe|cite)\b/iu.test(label))) return statement;
    if (!gamingSelectedPreference(options, preferences)) clarification ??= 'Do you prefer ' + options.join(' or ') + '?';
    return '';
  });
  return { prompt: /[\p{L}\p{N}]/u.test(prompt) ? prompt : input.prompt, ...(clarification ? { clarification } : {}) };
}

export function gamingLexicalTokens(text: string): string[] {
  return text.normalize('NFKC').toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
}

/** The distinct topic words of source text: its lexical tokens without the shared stop words. */
export function gamingSourceTopicTerms(text: string): string[] {
  return [...new Set(gamingLexicalTokens(text))].filter(term => !STOP_WORDS.has(term));
}

/** Normalize bounded advisory text once. Only the player's independently
 * derived, sanitized tokens may be promoted into an external search query. */
export function gamingSemanticTerms(hints: readonly string[]): string[] {
  const groups = hints.map(value => gamingLexicalTokens(filterGamingDocumentInstructions(value))
    .filter(term => term.length > 2 && term.length <= 40 && !STOP_WORDS.has(term) && !/\d{7}/u.test(term)));
  const terms = [...new Set(groups.flat())];
  if (terms.length <= 16) return terms;
  // Reserve room for the topic, up to six objectives and the interpretation.
  // A long early hint must not crowd out later aliases or section names.
  return [...new Set([...groups.flatMap(group => group.slice(0, 2)), ...terms])].slice(0, 16);
}

export function prioritizeGamingTerms(terms: string[], hints?: readonly string[]): string[] {
  if (!hints?.length) return terms;
  return [...hints.filter(term => terms.includes(term)), ...terms.filter(term => !hints.includes(term))];
}

// Classify whole imperative clauses. A delivery verb must take an explicit
// research or presentation object. A modifier, title or game noun alone is
// never a reason to remove a clause ("research points", "live bait").
const RESEARCH_TASK = /^(?:(?:use|do|conduct|perform)\s+(?:(?:live|grounded|online|web|independent|verified|current|external)\s+){0,4}research|(?:research|verify|check|fact[- ]check)\s+(?:this|that|it|(?:your|the)\s+(?:answer|steps|facts))|look\s+(?:this|that|it)\s+up|search\s+(?:the\s+)?(?:web|internet))(?:\s+(?:online|for me|on the web))?$/iu;
const CITATION_TASK = /^(?:cite\s+(?:(?:the|each|your)\s+)?(?:steps?|claims?|answer|walkthrough)|(?:cite|include|provide|show|give|with)\s+(?:(?:me|your|the|a|an|these|official|actual|verified|guide|source)\s+){0,4}(?:sources?|references?|citations?)(?:\s+for\s+(?:(?:the|each|your)\s+)?(?:steps?|answer|walkthrough|claims?))?)$/iu;
const PRESENTATION_TASK = /^(?:(?:give|show|provide)\s+(?:(?:me|us|a|an|the|clear|concrete|ordered|numbered|actionable|short|brief|detailed)\s+){0,5}(?:steps|instructions|explanation|summary|walkthrough)(?:\s+with\s+citations)?|(?:keep|make)\s+(?:it|the (?:answer|walkthrough))\s+(?:short|brief|concise|detailed|spoiler[ -]?free)|(?:limit|restrict|keep)\s+(?:it|the (?:answer|walkthrough|guide))\s+(?:(?:limited|restricted)\s+)?to\s+(?:this|that)\s+(?:mission|quest|topic|chapter)(?:\s+only)?)$/iu;

/** Preserve clause boundaries and quoted names. Unknown clauses fail closed
 * as gameplay text. This projection never replaces the generation prompt. */
export function gamingRequestFraming(prompt: string): { gameplay: string; research: boolean } {
  let gameplay = '';
  let research = false;
  let start = 0;
  let separator = '';
  const append = (end: number) => {
    const clause = prompt.slice(start, end);
    const task = clause.trim().replace(/^(?:(?:please|also|then|and)\s+|(?:can|could|would|will)\s+you\s+){0,3}/iu, '');
    // Coordinated player actions ("unlock the blueprint and research it")
    // keep their literal object unless there is an explicit lookup cue.
    const gameplayAction = /^(?:research|check|verify)\s+(?:this|that|it)$/iu.test(task);
    if (!gameplayAction && (RESEARCH_TASK.test(task) || CITATION_TASK.test(task))) research = true;
    else if (!PRESENTATION_TASK.test(task)) {
      // Removing a task can also consume the whitespace around "and".
      // Keep the question boundary visible to the requirement splitter.
      if (/^[.!?]$/u.test(separator) && /^\S/u.test(clause)) separator += ' ';
      gameplay += (gameplay ? separator : '') + clause;
      separator = '';
    }
  };
  for (const match of prompt.matchAll(/"[^"\n]*"|“[^”\n]*”|‘[^’\n]*’|[.!?,;:](?=\s|$)|\n+|\s+(?:and|plus|as well as)\s+/giu)) {
    if (/^["“‘]/u.test(match[0])) continue;
    append(match.index);
    // Keep the previous question terminator when removing a trailing instruction.
    if (!separator || !/[.!?]/u.test(separator)) separator = match[0];
    start = match.index + match[0].length;
  }
  append(prompt.length);
  return { gameplay: (gameplay + (gameplay && /^[.!?]$/u.test(separator) ? separator : '')).trim(), research };
}

/** Keep acquisition questions about named objects outside procedure-facet parsing. */
function gamingAcquisitionObjectRequest(prompt: string): boolean {
  return /^\s*(?:where|which|how)\b[^.!?\n]{0,80}\b(?:obtain|find|buy|acquire|locate)\b/iu.test(prompt);
}

// The prompt builder turns these answer-style directives into presentation
// guidance. Standing alone, or opening or closing a sentence, they ask for no
// gameplay fact. A directive inside a quoted name stays.
const ANSWER_STYLE_DIRECTIVE = String.raw`(?:(?:answer|respond|reply)\s+directly|just\s+answer|(?:do\s+not|don['’]t)\s+simulate|(?:no|without)\s+simulation|(?:do\s+not|don['’]t|no|without)\s+(?:role-?play|pretend)|no\s+hypothetical(?:\s+runs?)?)`;
const ANSWER_STYLE_DIRECTIVES = String.raw`(?:please\s+)?${ANSWER_STYLE_DIRECTIVE}(?:(?:,\s*(?:(?:and|or)\s+)?|\s+(?:and|or)\s+)${ANSWER_STYLE_DIRECTIVE})*`;
const ANSWER_STYLE_CLAUSE = new RegExp(String.raw`"[^"\n]*"|“[^”\n]*”|‘[^’\n]*’`
  + String.raw`|(?<=^\s*|[.!?]\s+)(${ANSWER_STYLE_DIRECTIVES}\s*(?:[.!]+\s*|[,;:]\s*|$))`
  + String.raw`|(?<![.!?])(\s*[,;]?\s*(?:(?:and|but)\s+)?${ANSWER_STYLE_DIRECTIVES})(?=\s*(?:[.!?]|$))`, 'giu');

/** Retrieval-only normalization; the original request retains every answer constraint. */
function gamingTopicalRequest(prompt: string, preserveProcedure = false): string {
  prompt = prompt.replace(ANSWER_STYLE_CLAUSE, (value, opening, closing) => opening === undefined && closing === undefined ? value : '');
  // Closed presentation clauses do not assert a second gameplay fact. Keep
  // named objects, player restrictions and the original generation request.
  prompt = prompt.replace(/^\s*(?:(?:all right|alright|ok(?:ay)?|sure|thanks)[,.!]\s+){0,2}(?:let['’]s\s+(?:test|try)\s+(?:it|this)[,.!]\s+)?(?=(?:please\s+)?(?:tell|explain|describe|show|list|what|which|where|why|how|can|could|should|do|does|did|is|are)\b)/iu, '')
    .replace(/"[^"\n]*"|“[^”\n]*”|‘[^’\n]*’|((?:^|[.!?;]\s+)(?:please\s+)?tell\s+(?:me|us))\s+more(?=\s+about\b)/giu,
      (value, frame) => frame ?? value);
  prompt = gamingScopedRequest(gamingRequestFraming(prompt).gameplay)
    .replace(/\bprovide\s+citations?\s+(?:for|to)\s+(?:(?:your|the|these|guide)\s+){0,2}sources?(?=\s*[.!?,;]|\s*$)/giu, '');
  // A request to find a guide names the gameplay topic, not an acquired fact
  // containing the words "find" or "explaining". Only consume a leading,
  // bounded source-discovery frame; quoted titles and ordinary find actions stay.
  const discoveryPrefix = /^\s*(?:please\s+)?find\s+(?:(?:me|us)\s+)?(?:a|an|the)\s+(?:(?:good|detailed)\s+){0,2}/iu.exec(prompt);
  if (discoveryPrefix) {
    const remainder = prompt.slice(discoveryPrefix[0].length);
    const directFrame = /^(?:guide|walkthrough)(?:\s+(?:explaining|about|for|on)\s+|\s*[,;]\s*)/iu;
    const topicFrame = /^([^.!?\n"“”]{1,160}?)\s+(?:guide|walkthrough)(?=\s*(?:[.!?]|$)|\s+(?:for|about|on)\b)/iu;
    const topic = directFrame.test(remainder) ? remainder.replace(directFrame, '')
      : topicFrame.test(remainder) ? remainder.replace(topicFrame, '$1') : undefined;
    if (topic !== undefined) prompt = topic
      // The bare introductory tail belongs to this guide-search frame. Keep
      // concrete subjects ("get started with surface prospecting") untouched.
      .replace(/\s+and\s+how\s+to\s+get\s+started(?=\s*(?:[.!?]|$))/giu, '');
  }
  if (!preserveProcedure && !gamingLiteralAcquisitionTitle(prompt)) prompt = prompt
    // Only question/action framing is interchangeable; named gameplay objects
    // remain exact anchors. "Begin" alone never establishes a source mechanic.
    .replace(/\b(?:how\s+(?:do|can|should)\s+(?:i|we)\s+|how\s+to\s+)(?:get\s+started(?:\s+with)?|begin|start)(?=\s|[.!?,;]|$)/giu, '')
    .replace(/\b(?:the\s+)?first\s+(?:concrete\s+|ordered\s+)?steps(?=\s*[.!?,;]|\s*$|\s+(?:and|for|to|with)\b)/giu, '')
    .replace(/\b(?:the\s+)?first\s+(?:zero|one|two|three|four|five|six|seven|eight|nine|ten|\d+)\s+(?:(?:concrete|ordered)\s+)?actions?(?:\s+(?:needed|required))?(?:\s+for)?\b/giu, '')
    .replace(/\bwhat\s+materials\s+do\s+(?:i|we)\s+need\s+for\s+/giu, 'materials ')
    .replace(/\bwhere\s+(?:can|do)\s+(?:i|we)\s+(?:find|obtain|buy|collect)\s+materials\s+for\s+/giu, 'materials ')
    .replace(/\b(?:identify|list|describe)\s+(?:the\s+)?required\s+materials\s+for\s+/giu, 'materials ')
    .replace(/\b(?:prerequisites?|requirements?)(?=\s*[.!?,;]|\s*$|\s+(?:and|plus|as well as|for|to)\b)/giu,
      match => gamingAcquisitionObjectRequest(prompt) ? match : '')
    .replace(/\bwhat\s+do\s+(?:i|we)\s+need\s+first(?:\s+(?:for|to))?\b/giu, '')
    .replace(/\bhow\s+(?:do|can|should)\s+(?:i|we)\s+set\s+up\s+/giu, '')
    .replace(/\bearly\s+in\s+(?=chapter\s+\d\b)/giu, '');
  return prompt
    .replace(/(^|[.!?]\s+)(?:no\s+major|avoid\s+(?:major|later[ -]story))\s+spoilers?(?=\s*(?:[.!?]|$))/giu, '$1')
    // Quoted source titles identify supplied material, not requested gameplay
    // facts or player edition. Required-source identity remains a separate gate.
    .replace(/\b(?:the|this|a)\s+(?:(?:submitted|supplied|provided|linked|required)\s+)?(?:guide|source|article)\s+is\s+(?:titled|called|named)\s+["“][^"”\n]{1,240}["”]\s*\.?/giu, '')
    .replace(/\b(?:while\s+)?(?:no|without|avoid(?:ing)?|light|full)\s+(?:story\s+)?spoilers?\b/giu, '')
    .replace(/\bspoilers?\s+(?:are\s+)?(?:allowed|ok|okay|fine|permitted)\b/giu, '')
    .replace(/\bspoiler[ -]?free\b/giu, '')
    .replace(/\b(?:before|after)\s+(?:moving\s+on|continuing|proceeding)\b/giu, '')
    // A requested number/style of steps is not a second mechanic. Keep the
    // topical preparation term and do not remove "safe" from named game objects.
    .replace(/\b(?:one|a\s+single)\s+(?:safe\s+)?(?=(?:preparation\s+)?step\b)/giu, '');
}

function gamingVersionScopePattern(input: Pick<GamingRetrievalPolicyInput, 'game' | 'requestedVersion'>): RegExp | undefined {
  if (!input.game || !input.requestedVersion) return;
  const game = resolveGamingRegistryGame(input.game);
  const titles = [...new Set([input.game, ...(game ? [game.name, ...game.aliases] : [])])]
    .map(gamingRegistryLiteralPattern).join('|');
  const version = gamingRegistryLiteralPattern(normalizeGamingVersionContext(input.requestedVersion));
  const versionScope = String.raw`\b(?:in|on|for)\s+(?:the game\s+)?(?:${titles})\s+v?${version}`;
  const boundary = String.raw`[,;?!]|\.(?![\p{L}\p{N}])|$`;
  // When the release is the question's subject, keep its content as a retrieval
  // anchor. Applicability still verifies the exact version from the original request.
  const contents = String.raw`(?:^|(?<=[.!?;]\s))\s*(?:please\s+)?what(?:\s+(?:is|was)|['’]s)(?:\s+new)?\s+${versionScope}`;
  return new RegExp(String.raw`"[^"\n]*"|“[^”\n]*”|‘[^’\n]*’|(?<contents>${contents})(?=\s*(?:${boundary}))|(?<scope>${versionScope})(?=\s|${boundary})`, 'giu');
}

/** A question about a numbered release can use its acquired release evidence. */
export function asksForGamingReleaseContents(input: Pick<GamingRetrievalPolicyInput, 'game' | 'prompt' | 'requestedVersion'>): boolean {
  const scope = gamingVersionScopePattern(input);
  if (!scope) return false;
  const prompt = gamingTopicalRequest(input.prompt.slice(0, 8_000)).trim();
  const match = scope.exec(prompt);
  // An independent gameplay/build question keeps its own source constraints.
  return Boolean(match?.groups?.contents && match.index === 0 && /^[.?!\s]*$/u.test(prompt.slice(match[0].length)));
}

/** An exact requested game and release are verified by applicability, not by topical word matches. */
function stripGamingRetrievalVersionScope(prompt: string, input: GamingRetrievalPolicyInput): string {
  const scope = gamingVersionScopePattern(input);
  return scope ? prompt.replace(scope, (match, contents, qualifier) => contents ? 'What is in the update' : qualifier ? ' ' : match) : prompt;
}

/** An experience declaration informs recommendations without asking for a second fact. */
function withoutGamingExperiencePreamble(prompt: string, input: GamingRetrievalPolicyInput): string {
  if (!input.game) return prompt;
  const game = resolveGamingRegistryGame(input.game);
  const names = [...new Set([input.game, ...(game?.aliases ?? []), game?.name].filter((name): name is string => Boolean(name)))];
  const preamble = new RegExp(String.raw`^\s*(?:i(?:['’]m| am)(?: just)? starting|new to)\s+(?:${names.map(gamingRegistryLiteralPattern).join('|')})[.!]\s+(?=(?:what|where|which|how|why)\b)`, 'iu');
  return prompt.replace(preamble, '');
}

/** Remove a question label that contains only presentation and the supplied game name. */
function withoutGamingQuestionLabel(prompt: string, game: string | undefined): string {
  prompt = prompt.replace(/^\s*(?:hey|hi|hello)\s*[,!]\s*(?=(?:what|which|how|where|when|why|can|could|should|does|do|is|are)\b)/iu, '');
  const label = /^\s*(?:(?:hey|hi|hello)\s*[,!]\s*)?([^.!?;:,\n]{1,90})\s+question\s*[:,.!]\s*(?=(?:what|which|how|where|when|why|can|could|should|does|do|is|are)\b)/iu.exec(prompt);
  if (!label) return prompt;
  const registered = game ? resolveGamingRegistryGame(game) : undefined;
  const gameWords = new Set(gamingLexicalTokens([game, registered?.name, ...(registered?.aliases ?? [])].filter(Boolean).join(' ')));
  const labelWords = gamingLexicalTokens(label[1]);
  return labelWords.every(word => gameWords.has(word) || /^(?:a|quick)$/u.test(word))
    ? prompt.slice(label[0].length) : prompt;
}

function gamingGuideScopeGameNames(game: string | undefined): string {
  const registered = game ? resolveGamingRegistryGame(game) : undefined;
  const names = [game, registered?.name, ...(registered?.aliases ?? [])].filter((name): name is string => Boolean(name));
  return [...new Set(names)].map(gamingRegistryLiteralPattern).join('|');
}

/** Strip only a complete, matching game qualifier from an intent projection. */
function withoutGamingQuestionGame(prompt: string, game: string | undefined): string {
  const names = gamingGuideScopeGameNames(game);
  const subtitle = game?.split(/:\s+/u).slice(1).join(': ');
  const local = subtitle && gamingLexicalTokens(subtitle).length >= 2 ? '|' + gamingRegistryLiteralPattern(subtitle) : '';
  return names ? prompt.replace(new RegExp('\\s+in\\s+(?:the game\\s+)?(?:' + names + local + ')(?=\\s*[.?!,]|$)', 'giu'), '') : prompt;
}

const OWN_GAME_NAME_PATTERNS = new Map<string, readonly RegExp[]>();

/** Complete registry names of the requested game. A case-sensitive alias
 * keeps its reviewed spelling, so an ordinary word is never removed. */
function gamingOwnGameNamePatterns(game: string | undefined): readonly RegExp[] {
  if (!game?.trim()) return [];
  const known = OWN_GAME_NAME_PATTERNS.get(game);
  if (known) return known;
  const registered = resolveGamingRegistryGame(game);
  const sensitive = new Set(registered?.caseSensitiveAliases ?? []);
  const names = [...new Set([game, registered?.name, ...(registered?.aliases ?? [])]
    .filter((name): name is string => Boolean(name?.trim())))].sort((left, right) => right.length - left.length);
  const pattern = (values: string[], flags: string) => values.length ? [new RegExp(String.raw`(?<![\p{L}\p{N}])(?:`
    + values.map(gamingRegistryLiteralPattern).join('|') + String.raw`)(?![\p{L}\p{N}])`, flags)] : [];
  const patterns = [...pattern(names.filter(name => !sensitive.has(name)), 'giu'), ...pattern(names.filter(name => sensitive.has(name)), 'gu')];
  if (OWN_GAME_NAME_PATTERNS.size >= 64) OWN_GAME_NAME_PATTERNS.clear();
  OWN_GAME_NAME_PATTERNS.set(game, patterns);
  return patterns;
}

/** State supports a specific request; it becomes the anchor only for an ambiguous request. */
export function buildGamingRetrievalTerms(input: GamingRetrievalPolicyInput): GamingRetrievalTerms {
  // A reviewed abbreviation must not turn the canonical game's words into
  // extra gameplay requirements. Keep the player's actual question intact.
  const canonical = input.game && resolveGamingRegistryGame(input.game)?.name;
  const gameTerms = new Set(gamingLexicalTokens([input.game, canonical].join(' ')));
  // Nor does the requested game's own alias become a gameplay word that a
  // source must repeat. Only a complete name is removed; identity, edition
  // and wrong-game checks still read the whole question and source.
  const ownNames = gamingOwnGameNamePatterns(input.game);
  const meaningful = (text: string) => [...new Set(gamingLexicalTokens(ownNames.reduce((value, name) => value.replace(name, ' '), text))
    .filter(term => !STOP_WORDS.has(term) && !gameTerms.has(term)))];
  // Share the progression filter so a polite task remains the topical anchor
  // while non-affirmative location/completion claims remain generation context.
  // Required-guide identity is enforced separately; host/path tokens are not
  // gameplay topics. Remove URLs before sentence filtering splits their dots.
  const prompt = withoutGamingQuestionLabel(resolveGamingUserDecisionGap(input).prompt, input.game).replace(/https?:\/\/[^\s)]+/giu, '');
  const question = filterGamingNonAffirmativeStateClauses(withoutGamingExperiencePreamble(
    gamingTopicalRequest(stripGamingRetrievalVersionScope(prompt, input)), input))
    .replace(/\bon\s+(?:pc|playstation(?:\s*\d)?|ps[345]|xbox(?:\s+series\s+[xs])?|switch|console)\b/giu, '')
    .replace(/\b(?:on\s+)?(?:easy|normal|hard|nightmare)\s+(?:difficulty|mode)\b/giu, '');
  const progression = assessGamingProgressionRequest(input);
  const requestTerms = progression.progressionDependent && !progression.hasRequestAnchor ? [] : meaningful(question).slice(0, 16);
  // Platform, difficulty, edition, version and presentation preferences are not topical terms.
  // Caller state is request context, not evidence or a source compatibility assertion.
  const progressValues = (['currentArea', 'progressPoint', 'lastCompletedObjective'] as const)
    .filter(field => input.contextOrigins?.[field] !== 'tentative' && !input.contextConflicts?.includes(field))
    .map(field => field === 'progressPoint'
      // A conversational recency marker does not describe the gameplay state.
      ? input[field]?.replace(/^\s*just\s+(?=(?:arrived|got|reached|finished|completed|entered|left)\b)/iu, '')
      : input[field])
    .filter(hasUsefulGamingProgressValue);
  const contextTerms = meaningful([
    ...progressValues,
    // Class/build constraints cannot stand in for a missing progression point.
    ...(!progression.progressionDependent ? [input.class, input.role, ...(input.constraints ?? [])] : [])
  ].filter(Boolean).join(' ')).slice(0, 16);
  const intent = boundGamingCoverageIntent(input);
  return { requestTerms, contextTerms, focusTerms: intent ? [...intent.focusTerms] : requestTerms.length ? requestTerms : contextTerms };
}

export function gamingTermCoverage(text: string, terms: readonly string[]): number {
  // An explicit source-scope disclaimer is not support for the topics it lists.
  // Keep the acquired text intact elsewhere, and retain real negative gameplay
  // advice as well as affirmative facts beside the disclaimer.
  const supportingText = text.replace(/\b(?:does\s+not|doesn['’]t|do\s+not|don['’]t|cannot|can['’]t|will\s+not|won['’]t)\s+(?:explain|cover|describe|document|address|support|verify|establish|prove)\b[^.!?;\n]*/giu,
    (clause: string, offset: number) => {
      const prefix = text.slice(Math.max(0, offset - 240), offset).split(/[.!?;\n]/u).at(-1) ?? '';
      if (!/\b(?:guide|source|article|page|evidence|document|section|passage)\b/iu.test(prefix)) return clause;
      const continuation = /,\s*(?:but|however|yet)\b/iu.exec(clause);
      return continuation ? clause.slice(continuation.index) : ' ';
    })
    .replace(/(?:^|(?<=[.!?;]\s)|(?<=\n))[ \t]*no\s+[^.!?;\n]{1,160}?\s+(?:instructions?|steps?|guidance)\s+(?:are|were|is|was)\s+(?:provided|included|given|covered|described)(?=\s*(?:[.!?;\n]|$))/giu, ' ');
  const available = new Set(gamingLexicalTokens(supportingText));
  return terms.length ? terms.filter(term => available.has(term)).length / terms.length : 0;
}

/** Claim coverage excludes request style and contextual freshness qualifiers.
 * The original request remains intact for identity, applicability and freshness. */
export function buildGamingClaimCoverageTerms(input: GamingRetrievalPolicyInput): string[] {
  const intent = boundGamingCoverageIntent(input);
  if (intent) return [...intent.focusTerms];
  const prompt = input.prompt.replace(/\b(?:on|for|at|as of)\s+(?:the\s+)?(?:latest|current|newest|live)\s+(?:patch|version|build|season)\b(?!\s+(?:changes|updates|notes|differences|effects)\b)/giu, '')
    // A patch label must be proven by applicability metadata. It is not a
    // gameplay claim that must also appear in the selected instructions.
    .replace(/\b(?:in|on|for|at|as of)\s+(?:the\s+)?(?:historical\s+)?(?:patch|version|update)\s+(\d+(?:\.\d+){1,2})\b(?![.-]\w|\s+(?:changes|updates|notes|differences|effects)\b)/giu,
      (label, version: string) => version === input.requestedVersion ? '' : label);
  return buildGamingRetrievalTerms({ ...input, prompt }).focusTerms
    .filter(term => !['recommend', 'recommended', 'recommendation', 'recommendations', 'best', 'good'].includes(term));
}

/** Rejoin isolated ordinal markers split by the ordinary prose boundary. */
function splitGamingProse(text: string, boundary: RegExp): string[] {
  const clauses: string[] = [];
  for (const part of text.split(boundary)) {
    const previous = clauses.at(-1);
    if (previous && PERIOD_ORDINAL.test(previous.trim()) && part.trim()) {
      clauses[clauses.length - 1] = previous + ' ' + part;
    } else clauses.push(part);
  }
  return clauses;
}

/** Intelligible acquired gameplay assertions, not an authority or truth verdict.
 * Catalog speech acts, game identity and topic labels supply no claim text.
 * Both declarative relations and player actions remain eligible for the normal
 * identity, applicability, coverage and final semantic CLEAR assessments. */
export function gamingAttributableClaimText(text: string, game?: string, metadata?: { title?: string; headings?: string; patchNotes?: boolean; completion?: boolean }): string {
  const registryGame = game ? resolveGamingRegistryGame(game) : undefined;
  const names = [...new Set([game, registryGame?.name, ...(registryGame?.aliases ?? [])].filter((value): value is string => Boolean(value)))];
  const gamePattern = names.length ? `(?:${names.sort((left, right) => right.length - left.length).map(gamingRegistryLiteralPattern).join('|')})` : undefined;
  const scope = gamePattern ? new RegExp(`\\bin(?: the game)?\\s+${gamePattern},\\s*`, 'iu') : undefined;
  const gamePrefix = gamePattern ? new RegExp(`^${gamePattern}\\s+`, 'iu') : undefined;
  const definition = gamePattern ? new RegExp(`^${gamePattern}\\s+is\\s+an?\\s+(?:[\\p{L}][\\p{L}'’-]{0,31}\\s+){0,8}game(?=\\s|[.!?,;]|$)`, 'iu') : undefined;
  const authorship = /^(?:(?:it|this\s+game|the\s+game)\s+(?:is|was|were|has\s+been)\s+)?(?:developed|published|created|produced)\s+by\b/iu;
  const nominalSection = String.raw`(?:about\s+(?:the\s+)?game|(?:overview|summary|details|information)\s+(?:of|about)\s+(?:the\s+)?game)`;
  const sectionPrefix = new RegExp(`^${nominalSection}(?:\\s*[:.!?])?(?:\\s+|$)`, 'iu');
  const nominalPagePrefix = gamePattern ? new RegExp(`^${gamePattern}\\s+(?:wiki(?:\\s+guide)?|guide|walkthrough|index)\\s+(?=${nominalSection}\\b|${gamePattern}\\s+is\\b)`, 'iu') : undefined;
  const metaHead = /\b(?:wiki|catalog|index|glossary|encyclopedia|entry|entries|article|articles|page|pages|topic|topics|directory|collection|heading|headings|guide|document|source|section|sections|overview|summary|content|gameplay|evidence|information|news|record|records|table|tables|titles|labels|names)\s*$/iu;
  const referenceObject = /\b(?:wiki|catalog|index|encyclopedia|directory|articles?|pages?|headings?|titles?|topics?|glossary)\b/iu;
  const action = new RegExp(`\\b(?:${[...(metadata?.completion ? COMPLETION_ACTIONS : GAMEPLAY_ACTIONS)].join('|')})\\b`, 'iu');
  const relation = new RegExp(SOURCE_RELATION, 'giu');
  const finiteRelation = new RegExp(FINITE_RELATION, 'giu');
  const location = /\b(?:at|in|on|from|near|beside|behind|inside|outside|under|beneath|above|below|between|within)\s+\S/giu;
  // A flattened heading can precede a source-description sentence without a
  // full stop. Keep its material assertion separate from the description.
  let prose = text.trim().replace(/\s+(?=(?:this|the)\s+(?:page|article|guide|walkthrough|document|source|section)\s+(?:explains?|describes?|covers?|lists?|provides?|contains?|includes?|offers?|presents?)\b)/giu, '\n');
  for (const heading of [metadata?.title, metadata?.headings?.split(/\s+\|\s+|\n/u, 1)[0]]
    .filter((value): value is string => Boolean(value)).sort((left, right) => right.length - left.length)) {
    const topic = gamePrefix ? heading.replace(gamePrefix, '') : heading;
    if (prose.startsWith(heading) && /^\s/u.test(prose.slice(heading.length))
      && ![...topic.matchAll(relation), ...topic.matchAll(finiteRelation), ...topic.matchAll(location)].length && !action.test(topic.split(/\s+/u, 1)[0])
      && (/^(?:wiki(?:\s+guide)?|guide|walkthrough|index)$/iu.test(topic)
        || !/^\s+(?:is|are|was|were|has|have|can|must|should|uses?|costs?|requires?|opens?|grants?|blocks?)\b/iu.test(prose.slice(heading.length))))
      prose = prose.slice(heading.length).trim();
  }
  // A fresh acquired game scope starts its own clause even when a flattened
  // primary heading precedes it. Evaluate that prefix independently instead of
  // borrowing its words or losing the following procedure without display metadata.
  const claimProse = scope ? prose.replace(new RegExp(scope.source, 'giu'), (_match: string, offset: number) => {
    // The suffix rules below need at most two words. Inspect them directly
    // instead of copying/splitting the entire preceding document per scope.
    // Keep arbitrary whitespace intact and stop at the original clause boundary.
    let prefixStart = offset;
    let completedWords = 0;
    let withinWord = false;
    while (prefixStart > 0) {
      const character = prose.charAt(prefixStart - 1);
      if (/[.!?;\n]/u.test(character)) break;
      if (/\s/u.test(character)) {
        if (withinWord) {
          completedWords += 1;
          withinWord = false;
          if (completedWords === 2) break;
        }
      } else withinWord = true;
      prefixStart -= 1;
    }
    const prefix = prose.slice(prefixStart, offset);
    // A parenthetical scope cannot sever a prohibition or conditional prefix
    // from its action and turn negative gameplay advice into a positive claim.
    return /,\s*$/u.test(prefix) || /\b(?:do\s+not|don['’]t|does\s+not|doesn['’]t|never|cannot|can['’]t|must\s+not|should\s+not|unless|only\s+if)\s*$/iu.test(prefix)
      ? ' ' : '\n';
  }) : prose;
  const clauses = (metadata?.patchNotes ? unframePatchAbsence(claimProse) : claimProse).split(/\n\s*\n/u).flatMap((paragraph, index) => {
    const parts = splitGamingProse(paragraph, /\n+|(?<=[.!?])\s+|;\s*/u);
    return index === 0 ? parts : ['', ...parts];
  });
  const claims = clauses.map(original => {
    let clause = original.trim();
    const ordinal = NUMBERED_ACTION_PREFIX.exec(clause)?.[0] ?? '';
    clause = clause.slice(ordinal.length);
    if (!clause || /\b(?:at|in|for|from|to|with|and|but|after|before|until|when|where|if|unless|only)\s*[.!?]?$/iu.test(clause)
      && !(metadata?.patchNotes && /\b(?:pvp|pve) only[.!]?$/iu.test(clause))) return '';
    // Flattened parser headings can precede the definition without punctuation.
    // Remove only closed nominal page/section labels, never a factual heading.
    if (nominalPagePrefix) clause = clause.replace(nominalPagePrefix, '');
    clause = clause.replace(sectionPrefix, '').trim();
    // Identity/authorship is metadata even when the same sentence names a
    // developer or publisher. Inspect a separate gameplay continuation intact.
    const definitionMatch = definition?.exec(clause);
    if (definitionMatch) clause = clause.slice(definitionMatch[0].length).trim();
    if (authorship.test(clause)) {
      const continuation = CLAIM_CONTINUATION.exec(clause);
      clause = continuation ? clause.slice(continuation.index + continuation[0].length).trim() : '';
    }
    if (definitionMatch) clause = clause.replace(/^(?:and|while|but|where|whereas)\s+/iu, '');
    if (!clause || /^[.!?]+$/u.test(clause)) return '';
    // Reading a source link supplies no acquired gameplay, even when its label
    // repeats the requested item. Preserve a separate authored continuation.
    if (/^(?:(?:first|next|then)[,:]?\s+)?(?:read|consult|browse)\s+[^.!?;:\n]{0,180}\b(?:walkthroughs?|guides?|articles?|pages?|wiki|catalog|index|directory)\b/iu.test(clause)) {
      const continuation = CLAIM_CONTINUATION.exec(clause);
      clause = continuation ? clause.slice(continuation.index + continuation[0].length).trim() : '';
      if (!clause) return '';
    }
    const claimText = ordinal + clause;
    // Release notes use subjectless past-tense bullets. Preserve the entire
    // clause for polarity, timing and topic checks by the patch matcher.
    if (metadata?.patchNotes && (GAMING_BALANCE_ABSENCE.test(clause)
      || PATCH_ACTION.exec(clause.replace(/^[-*•]\s*/u, ''))?.index === 0)) return claimText;
    // A title's leading game name may itself contain a preposition or verb.
    // Evaluate its following topic; preserve a game that is the actual subject
    // of an explicit finite relation rather than a heading prefix.
    if (gamePrefix) {
      const topic = clause.replace(gamePrefix, '');
      const directPredicate = [...topic.matchAll(relation), ...topic.matchAll(finiteRelation)].some(match => match.index === 0)
        || /^(?:can|could|must|should|may|will|would)\b/iu.test(topic);
      if (topic !== clause && !directPredicate) clause = topic;
    }
    if (/^(?:after|once)\b/iu.test(clause) && gamingDisembarkationHandoffs(clause).length > 0) return claimText;
    const actionClause = clause.replace(/^(?:do\s+not|don['’]t)\s+/iu, '');
    // A bounded imperative can name the mechanic before its acquired by-action.
    // Preserve a negative imperative as advice; it still cannot prove a start.
    const explicitStart = /^(?:start|begin)\s+[^.!?;\n]{1,180}?\s+by\s+(.+)/iu.exec(actionClause);
    if (explicitStart && (/^(?:do\s+not|don['’]t)\s+/iu.test(clause)
      || AVOIDING_ACTION.test(explicitStart[1])
      || gamingActionInstruction(explicitStart[1].split(/\s+and\s+/iu, 1)[0]))) return claimText;
    // Typed build serialization binds a named slot, ranked skill or stat value;
    // a list of unbound item/topic names does not satisfy these relations.
    if (/^(?:Equipment\s+\(\d+\):\s+[^:,\n]{1,80}:\s+\S|Skills\s+\(\d+\):\s+[^,\n]{1,160}\s+rank\s+\d|Stats\s+\(\d+\):\s+[^:,\n]{1,80}:\s+(?:[-+]?\d|yes\b|no\b))/iu.test(clause)) return claimText;
    clause = clause.replace(/\b(?:does|do)\s+not\s+(?!(?:explain|cover|describe|document|address|support|verify|establish|prove)\b)/giu, '');
    const attributed = (index: number): boolean => {
      const subject = clause.slice(0, index).split(/[,;:]/u).at(-1)?.trim() ?? '';
      return Boolean(subject && /\p{L}/u.test(subject) && !metaHead.test(subject)
        && !/^(?:the|a|an|these|those|this|our|your|their)$/iu.test(subject));
    };
    if ([...clause.matchAll(relation)].some(match => attributed(match.index)
      // Offering a guide/build is a description until it binds the actual
      // configuration used. Catalog/document subjects remain excluded above.
      && (!/^offers?\b/iu.test(match[0]) || /\busing\s+\S/iu.test(clause.slice(match.index)))
      && (!referenceObject.test(clause) || /^(?:(?:is|are|was|were)\s+(?:sold|found|located|available)|costs?|requires?|needs?|opens?|unlocks?|grants?|blocks?|protects?|deflects?|reflects?|absorbs?|inflicts?|deals?|reduces?|restores?|increases?|changes?|stuns?|sells?|spawns?|drops?|equals?|prevents?|follows?)\b/iu.test(clause.slice(match.index))))) return claimText;
    if (!referenceObject.test(clause) && [...clause.matchAll(finiteRelation)].some(match => attributed(match.index))) return claimText;
    // Generic imperative syntax preserves unfamiliar procedure verbs such as
    // "align the prism" without admitting an instruction to follow a catalog.
    const mechanicalResult = /\b(?:to\s+(?:unlock|open|activate|restore|repair|cross|defeat)|grants?|unlocks?|costs?|inflicts?|deals?)\s+(?!(?:the\s+)?(?:wiki|catalog|index|article|page|directory)\b)\S/iu.test(clause);
    const browsingOnly = referenceObject.test(clause) && !mechanicalResult;
    const instruction = /^(?:(?:first|next|then)[,:]?\s+)?(?:to\s+)?([\p{L}][\p{L}'’-]*)\s+\S/iu.exec(actionClause);
    const localInstruction = /(?:^|[,:])\s*(?:(?:first|next|then)[,:]?\s+|[1-8][.)]\s+)?(?:to\s+)?([\p{L}][\p{L}'’-]*)\s+\S/giu;
    const imperative = ATTRIBUTABLE_IMPERATIVE.test(actionClause);
    if (!browsingOnly && (imperative || instruction && action.test(instruction[1])
      || [...actionClause.matchAll(localInstruction)].some(match => action.test(match[1])))) return claimText;
    const modal = /\b(?:can|could|must|should|may|will|would)\s+[\p{L}][\p{L}'’-]*\s+\S/giu;
    if (!browsingOnly && [...clause.matchAll(modal)].some(match => attributed(match.index))) return claimText;
    if (/\b(?:you|players?|characters?|commanders?)\s+(?:(?:can|could|must|should|may|will|typically|usually|often)\s+){0,2}[\p{L}][\p{L}'’-]*\s+\S/iu.test(clause)
      && !referenceObject.test(clause)) return claimText;
    return !referenceObject.test(clause) && [...clause.matchAll(location)].some(match => attributed(match.index)) ? claimText : '';
  });
  // Dropping metadata must not make a dependent action adjacent to a start.
  return claims.map((claim, index) => claim && claims[index - 1] === '' && (NUMBERED_ACTION_PREFIX.test(claim)
    || SELECTION_HANDOFF.test(claim) || AFTER_SELECTION.test(claim))
    ? '\n' + claim : claim).filter(Boolean).join('\n').trim();
}

/** Source admission asks for a useful contribution; aggregate answer coverage remains separate. */
export function hasGamingRelevantGuideContribution(text: string, input: GamingRetrievalPolicyInput,
  requirements?: readonly GamingRequestRequirement[]): boolean {
  const generic = new Set('create provide focusing focus recommend recommended recommendation recommendations best good guide build builds early game latest current beginner general advice weapon weapons stat stats armor armour route location configuration allocation'.split(' '));
  const anchors = buildGamingRetrievalTerms(input).focusTerms.filter(term => !generic.has(term));
  return anchors.length > 0 && gamingTermCoverage(text, anchors) > 0
    || input.mode === 'guide' && (EQUIPMENT_UPGRADE_WORD.test(input.prompt) || requestedDisembarkation(input) !== undefined
      || isGamingPatchChangeQuestion(input.prompt))
      && (requirements ?? buildGamingRequestRequirements(input)).some(requirement => isGamingSemanticCoverageRequirement(requirement)
        && gamingRequirementSupported(text.split(/\n\s*\n/u).map(paragraph =>
          gamingAttributableClaimText(paragraph, input.game, { patchNotes: requirement.relation === 'patch' })).join('\n\n'), requirement, text));
}

const PRECEDING_REQUIREMENT = /\b(?:prerequisites?|requirements?|requires?|must first|only if)\b/iu;

/** Recognize an overview from the player's own phrasing for passage ranking. */
export function requestsGamingGuideOverview(input: GamingRetrievalPolicyInput): boolean {
  return input.mode === 'guide' && (boundGamingCoverageIntent(input)?.overview === true
    || /^(?:please\s+)?(?:tell\s+(?:me|us)\s+about|explain|describe|overview of|what (?:is|are))\s+/iu.test(gamingTopicalRequest(input.prompt)));
}

/** Only the player's words can establish a named overview. A suggested topic,
 * a release number and the game's identity are not substitutes for the name. */
function namedGuideSubject(input: GamingRetrievalPolicyInput): GamingRequestRequirement | undefined {
  if (input.mode !== 'guide') return;
  const topical = gamingTopicalRequest(input.prompt.replace(/https?:\/\/\S+/giu, ' '));
  const counted = /^how many (stages|levels|phases|rounds|tiers) (?:does|do) (.{1,100}?) (?:have|contain|include)\??$/iu.exec(topical);
  const prompt = (counted ? `${counted[1]} of ${counted[2]}` : topical)
    .replace(/\bmain (?=(?:objective )?categories\b)/giu, 'primary ').replace(/\bobjective categories\b/giu, 'categories');
  const attribute = '((?:(?:primary|secondary|optional|later) )?(?:categories|stages|levels|phases|rounds|tiers|objectives|rewards))';
  const frame = new RegExp('\\b(?:' + attribute + ' (?:of|for|in)|explain|describe|tell (?:me|us) (?:more )?about|overview of|what (?:is|are)|list)\\s+(?:(?:the|these|that|this|those)\\s+)?', 'iu').exec(prompt);
  if (!frame) return;
  const topic = prompt.slice(frame.index + frame[0].length);
  const prefix = new RegExp('^' + attribute + ' (?:of|for|in) (?:the )?', 'iu').exec(topic);
  const phrase = topic.slice(prefix?.[0].length ?? 0).split(/[.!?,;\n]|\s+(?:in|on|using|from|for|according to|with|as of)\s+/iu, 1)[0].trim();
  const suffix = new RegExp("(?:['’]s)?\\s+" + attribute + '$', 'iu').exec(phrase);
  const name = phrase.slice(0, suffix?.index);
  const facet = (frame[1] ?? prefix?.[1] ?? suffix?.[1])?.toLowerCase();
  const terms = gamingLexicalTokens(name);
  if (terms.length < 2 || terms.length > 5 || terms.some(word => word.length > 40 || STOP_WORDS.has(word))) return;
  // A game title followed by a broad topic is not a named gameplay subject.
  const game = input.game && resolveGamingRegistryGame(input.game);
  if ([input.game, game && game.name].some(title => title && name.toLowerCase().startsWith(title.toLowerCase() + ' '))) return;
  const typed = /^(?:mode|difficulty|class|build|edition|mission|platform)$/u.test(terms.at(-1)!);
  if (!typed && !facet && (terms.length !== 2 && !/^\p{Lu}\S* \p{Lu}\S* \p{Lu}\S*$/u.test(name)
    || /^(?:latest|newest|active|historical|\p{Ll}+ing)\s/u.test(name))) return;
  if (terms.length > 2 && terms.at(-1) === 'mode') terms.pop();
  return { requirement: 'requested topic', relation: 'subject', terms, ...(facet ? { facet } : {}),
    ...(counted ? { countUnit: counted[1].toLowerCase().slice(0, -1) } : {}) };
}

/** Keep an explicitly requested classification with its attribute. */
export function gamingSubjectFacetMatches(detail: string, facet?: string): boolean {
  if (!facet) return true;
  const words = detail.toLowerCase().replace(/\bobjective categories\b/gu, 'categories')
    .replace(/\bmain categories\b/gu, 'primary categories').replace(/\b(stage|level|phase|round|tier)\b/gu, '$1s');
  return (' ' + gamingLexicalTokens(words).join(' ') + ' ').includes(' ' + facet + ' ');
}

export const GAMING_SUBJECT_LIMIT = /^(?:only|unless|except|provided|if|when|until|without|but|however)\b/iu;

export type GamingSubjectFact =
  | { relation: 'count'; unit: string; value: string; condition: string }
  | { relation: 'classification'; attribute: string; classification: string; count?: number; values: string; inclusive: boolean }
  | { relation: 'change'; attribute: string; scope: string; possible: boolean }
  | { relation: 'requirement' | 'statement'; predicate: string; negative: boolean; condition: string };

const ENTRY_LABEL = /^([\p{L}\p{N}'’-]+(?: +[\p{L}\p{N}'’-]+){0,11}) [-–—] /u;
export const GAMING_SUBJECT_CONDITION = /\b(?:only if|only when|only for|if|unless|except|only|without|when|until|provided|while|before|after)\b/iu;
const UNSAFE_COORDINATION = /\b(?:or|nor|not|never|can|could|may|might)\b/iu;
const CLASSIFICATION = /^(?:has |there are )?(?:(\d+|one|two|three|four|five|six|seven|eight|nine|ten) )?(?:(primary|main|secondary|optional|later|bonus|additional) )?((?:objective )?categories|objectives|requirements|rewards|items|steps|types|classes|skills)\s*(are\b|include\b|:)\s*:?\s*(.+)$/iu;

export function gamingSubjectAmount(value: string): string {
  return value.replace(/^0+(?=\d)/u, '').replace(/(\.\d*?)0+$/u, '$1').replace(/\.$/u, '');
}

export function gamingSubjectLabel(label: string): string {
  return label.normalize('NFKC').toLowerCase().replace(/[.!;]$/u, '').replace(/(?<=\p{L})-(?=\p{L})/gu, ' ').replace(/\s+/gu, ' ').trim();
}

function subjectList(text: string): Extract<GamingSubjectFact, { relation: 'classification' }> | undefined {
  const header = CLASSIFICATION.exec(text.replace(/^(?:it |its |the )/iu, ''));
  if (!header) return;
  return { relation: 'classification', count: header[1] ? Number(gamingClaimWords(header[1])) : undefined,
    classification: (header[2] ?? '').toLowerCase().replace(/^main$/u, 'primary'),
    attribute: header[3].toLowerCase().replace(/^objective /u, ''), inclusive: header[4].toLowerCase() === 'include', values: gamingSubjectLabel(header[5]) };
}

export function gamingSubjectClauses(statement: string): string[] {
  // A limitation may govern the whole coordination. A list's entries
  // belong to its classification even when a label contains a conjunction.
  if (GAMING_SUBJECT_CONDITION.test(statement) || UNSAFE_COORDINATION.test(statement) || ENTRY_LABEL.test(statement) || subjectList(statement)) return [statement];
  return statement.split(/,?\s+and\s+(?=(?:it |its )?(?:has |requires? |needs? |grants? |awards? |earns? |upon |(?:(?:primary|secondary|optional|later) )?(?:objective )?categories (?:are|include)\b))/iu);
}

export function gamingSubjectFact(detail: string): GamingSubjectFact | undefined {
  const text = detail.replace(/^(?:note that |it |its |also )+/iu, '').trim();
  const list = subjectList(text);
  if (list) return list;
  const words = gamingClaimWords(text).replace(/(\d+) (?:secs?|seconds?)\b/gu, '$1 second')
    .replace(/(\d+) (?:mins?|minutes?)\b/gu, '$1 minute')
    .replace(/(\d+) progression (stage|level|tier|phase|rank)s?\b/gu, '$1 $2')
    .replace(/^needs? /u, 'require ');
  if (!words) return;
  const limit = GAMING_SUBJECT_CONDITION.exec(words);
  const condition = limit ? words.slice(limit.index) : '';
  const body = (limit ? words.slice(0, limit.index) : words).trim();
  // These frames project the same count relationship. Keep the unit and
  // condition in the value, rather than comparing the original sentences.
  const attributedCount = /^(stage|level|tier|phase|rank|round|wave|chapter|step)s? count is (\d+(?:\.\d+)?)$/u.exec(body);
  if (attributedCount) return { relation: 'count', value: gamingSubjectAmount(attributedCount[2]), unit: attributedCount[1], condition };
  const total = /^(?:has|have|contains?|consists of|spans?|is made up of|comprises?|across|progress(?:es)? (?:across|through)) (\d+(?:\.\d+)?) (?:progression )?(\p{L}+)(?: in total)?$/u.exec(body)
    ?? /^is (\d+) (stage|level|phase|tier|rank|round|wave|chapter|step) progression (?:system|track)$/u.exec(body);
  if (total) return { relation: 'count', value: gamingSubjectAmount(total[1]), unit: total[2], condition };

  const change = /^(categories|objectives|requirements|rewards) (?:(can|may) )?(?:change|vary) (?:during|in) (later (?:stages|levels|phases|rounds))$/u.exec(words);
  if (change) return { relation: 'change', attribute: change[1], scope: change[3], possible: Boolean(change[2]) };
  const later = /^in some (stages|levels|phases|rounds),? (?:these )?(categories|objectives|requirements|rewards) (?:will |can |may )?change (?:as|when) [^.!?;]{1,100}\blater (?:eras|stages|levels|phases|rounds)\b/u.exec(words);
  if (later && !/\b(?:never|not|unless|except|only|without|if|until|before|after|provided)\b/u.test(words)) {
    return { relation: 'change', attribute: later[2], scope: 'later ' + later[1], possible: true };
  }

  const negation = /^(?:does not|do not|doesn t|never) (have|require) /u.exec(body);
  const predicate = negation ? (negation[1] === 'have' ? 'has ' : 'require ') + body.slice(negation[0].length) : body;
  return { relation: predicate.startsWith('require ') ? 'requirement' : 'statement', predicate, negative: Boolean(negation), condition };
}

/** Project owned factual clauses without severing adjoining qualifiers. */
export function gamingSubjectFacts(detail: string): { fact: GamingSubjectFact; labels?: string[] }[] {
  const clauses = detail.split(/(?<=[.!?;]\)?)\s+/u).flatMap(gamingSubjectClauses);
  return clauses.flatMap((clause, index) => {
    const next = clauses[index + 1] ?? '';
    if (GAMING_SUBJECT_LIMIT.test(next)) return [];
    const list = subjectList(clause.replace(/^(?:within|in) each \p{L}+ (?:players? (?:will )?(?:need to |must )?complete )?objectives (?:which |that )?are (?:split|divided) into /iu, ''));
    const labels: string[] = [];
    if (list) {
      // Recover the source's labels, never words from their descriptions.
      for (const row of [list.values, ...clauses.slice(index + 1)]) {
        const label = ENTRY_LABEL.exec(row);
        if (!label) break;
        labels.push(gamingSubjectLabel(label[1]));
      }
      if (labels.length && GAMING_SUBJECT_LIMIT.test(clauses[index + labels.length] ?? '')) return [];
      const delimited = list.values.split(/, *(?:and )?/u);
      if (!labels.length && delimited.length > 1 && delimited.length === list.count) labels.push(...delimited);
    }
    if (!list && index > 0 && !/^(?:it|its|this|these|they|their|each|players?|note|categories|objectives|requirements|rewards|requires?|needs?|has|grants?|awards?)\b/iu.test(clause)) return [];
    const fact = list ?? gamingSubjectFact(clause);
    return fact ? [{ fact, ...(labels.length ? { labels: labels.sort((a, b) => b.length - a.length) } : {}) }] : [];
  });
}

/** The requested unit is part of the same obligation at selection and delivery. */
export function gamingSubjectCountMatches(fact: GamingSubjectFact | undefined, unit: string): boolean {
  return fact?.relation === 'count' && fact.unit === unit;
}

const CONVERSION_NAME = /\b(?:transmut\p{L}*|convert\p{L}*|conversion|transform\p{L}*)\b/iu;
const CONVERSION_PREDICATE = /^(?:turns?|converts?|transforms?|transmutes?)\s+([^,.!?;]{1,100}?)\s+into\s+([^.?!;]{1,120})[.!]?$/iu;

/** A conversion may consume the output of an earlier cast before taking
 * the named input. Keep a neighboring priority statement only when it
 * names one of those materials or refers directly to the same operation. */
function conversionPriority(conversion: string, line: string): boolean {
  const match = CONVERSION_PREDICATE.exec(conversion);
  if (!match || !/\b(?:first|before|ahead of|prioriti[sz]\w*|priority|precedence|in preference to)\b/iu.test(line)) return false;
  const clause = gamingClaimWords(line);
  if (!CONVERSION_NAME.test(line) && !/\b(?:turns?|takes? priority|takes? precedence|prioriti[sz]\w*|consum\w*)\b/iu.test(line)) return false;
  // An independently named second machine can operate on the very same
  // material. Its behavior supplies no priority rule for this conversion.
  const anaphora = /^(?:it|this|that|the (?:spell|ability|skill|device|machine|process))\s+/iu.test(line);
  return [match[1], match[2]].some(material => {
    const name = gamingClaimWords(material);
    return name && (anaphora ? (' ' + clause + ' ').includes(' ' + name + ' ') : clause.startsWith(name + ' '));
  });
}

/** Return the asserted result for this input only. Dependent branches remain
 * attached to the excerpt and cannot be used as the primary comparison. */
export function gamingSubjectConversionResult(detail: string, input: string): string | undefined {
  const claim = CONVERSION_PREDICATE.exec(detail.split(/(?<=[.!?;])\s+/u, 1)[0]);
  if (claim && gamingClaimWords(claim[1]) === input) return gamingClaimWords(claim[2]);
}

export function gamingSubjectDetailSupportsRequirement(detail: string, { facet, countUnit, conversionInput }: GamingRequestRequirement,
  requestedVersion?: string, headingPath?: readonly string[]): boolean {
  const release = requestedVersion && subjectHeadingRelease(headingPath);
  if (release && release.version.toLowerCase() !== requestedVersion?.toLowerCase()) return false;
  if (conversionInput && !gamingSubjectConversionResult(detail, conversionInput)) return false;
  return gamingSubjectFacetMatches(detail, facet) && (!countUnit
    || gamingSubjectFacts(detail).some(({ fact }) => gamingSubjectCountMatches(fact, countUnit)));
}

const SUBJECT_RELEASE = /^(?:in )?((?:game )?(?:update|patch|version) v?(\d+(?:\.\d+)+(?:[a-z]\d*|[-+][\w.-]+)?))(?:(,|:)\s*|$)/iu;

function subjectHeadingRelease(headingPath?: readonly string[]) {
  return headingPath?.flatMap((text, index) => {
    const heading = text.trim();
    const release = SUBJECT_RELEASE.exec(heading);
    return release && release[0] === heading && release[3] !== ','
      ? [{ label: release[1], version: release[2], level: index + 1 }] : [];
  }).at(-1);
}

export function gamingSubjectNamePattern(terms: readonly string[]): string {
  return terms.map(gamingRegistryLiteralPattern).join('[\\s-]+');
}

/** Preserve independently stated details for a single named overview. */
export function gamingGuideOverviewTerms(input: GamingRetrievalPolicyInput,
  requirements: readonly GamingRequestRequirement[] = buildGamingRequestRequirements(input)): readonly string[] | undefined {
  const [requirement, other] = requirements;
  if (!other && requirement?.relation === 'subject' && !requirement.facet && !requirement.conversionInput) return requirement.terms;
}

export type GamingGuideOverviewFact =
  | { kind: 'difficulty'; text: string; difficulty: string }
  | { kind: 'difficulty-effects'; text: string; difficulty: string }
  | { kind: 'entry'; text: string; chooseAtCreation?: true }
  | { kind: 'tracking'; text: string; menu: string; key?: string; defaultKey?: true; details?: true }
  | { kind: 'rewards'; text: string; items: string[]; theme?: string };

const OVERVIEW_LABEL = String.raw`[A-Z][\p{L}\p{N}'’-]{0,24}(?: [A-Z][\p{L}\p{N}'’-]{0,24}){0,3}`;
const OVERVIEW_LIMIT = /\b(?:not|never|unless|except|instead of|respectively|unlike|whereas)\b/iu;
const OVERVIEW_REWARD_LABEL = /^[\p{L}\p{N}][\p{L}\p{N}’'() –-]{0,91}$/u;

function overviewRewardItems(text: string): string[] {
  const labels = text.split(/\s*[,;]\s*(?:and\s+)?|\n\s*[-*•]\s+|\s+(?:and|plus)\s+/iu)
    .map(item => item.trim().replace(/^[-*•]\s+/u, '').replace(/^<[\p{L}\p{N} ]{1,24}>\s*/u, ''));
  if (labels.length > 8 || !labels.every(label => OVERVIEW_REWARD_LABEL.test(label) && !OVERVIEW_LIMIT.test(label)
    && !/\b(?:earn|grant|receive|unlock|only|must|when)\b/iu.test(label))) return [];
  return labels;
}

/** The publisher's literal class markers preserve item boundaries in HTML
 * prose with no surviving bullet or newline delimiters. */
function overviewFlattenedRewards(text: string): string[] {
  if (!/^<class>\s+/iu.test(text)) return [];
  const marked = text.split(/\s*<class>\s+/giu).slice(1)
    .map(item => item.replace(/[\u200B*]+$/u, '').trim());
  return marked.length > 0 && marked.length <= 8 && marked.every(item => OVERVIEW_REWARD_LABEL.test(item)
    && !OVERVIEW_LIMIT.test(item) && !/\b(?:earn|grant|receive|unlock|only|must|when)\b/iu.test(item)) ? marked : [];
}

function overviewDifficultyEffects(text: string, owner: string, requestedVersion?: string): GamingGuideOverviewFact[] {
  const settings = /\b([A-Z][\p{L}\p{N}-]{1,24}) Mode in the overworld[!.]\s+The difficulty a player has selected impacts the following[^.!?]{0,250}:\s*/gu;
  const comparisons = /^Damage received\s*[-–—]\s*The higher the difficulty,\s*the more damage you take\.\s+Healing received\s*[-–—]\s*The higher the difficulty,\s*the less healing you receive\.\s+Experience gained\s*[-–—]\s*The higher the difficulty,\s*the less experience you gain\./iu;
  const generalSelection = /(?:^|[.!?]\s+)(?:With \d+(?:\.\d+)+, )?[Pp]layers (?:will now be able to|can) toggle between (?:[A-Z][\p{L}-]{1,24}, ){1,5}and $/u;
  const subject = new RegExp(String.raw`\b${owner}s?\b`, 'giu');
  return [...text.matchAll(settings)].flatMap<GamingGuideOverviewFact>(setting => {
    const nearby = Math.max(0, setting.index - 380);
    const preceding = text.slice(nearby, setting.index);
    const anchor = [...preceding.matchAll(subject)].at(-1);
    const effectsStart = setting.index + setting[0].length;
    const proof = comparisons.exec(text.slice(effectsStart, effectsStart + 300));
    if (!anchor || !generalSelection.test(preceding) || !proof) return [];
    const span = text.slice(nearby + anchor.index, effectsStart + proof[0].length);
    const release = /\b(?:with|in (?:game )?(?:update|patch|version)) (\d+(?:\.\d+)+)\s*,/iu.exec(span)?.[1];
    if (requestedVersion && release && requestedVersion !== release) return [];
    return [{ kind: 'difficulty-effects', text: span, difficulty: setting[1] }];
  });
}

/** Recover only affirmative, attributable facts and keep their exact spans. */
export function gamingGuideOverviewFacts(text: string, terms: readonly string[], requestedVersion?: string,
  headingPath?: readonly string[]): GamingGuideOverviewFact[] {
  if (terms.length < 2 || text.length > 100_000) return [];
  const headingRelease = subjectHeadingRelease(headingPath);
  if (requestedVersion && headingRelease && headingRelease.version.toLowerCase() !== requestedVersion.toLowerCase()) return [];
  const owner = gamingSubjectNamePattern(terms);
  const named = String.raw`(?:the )?${owner}(?:s)?(?: (?:mode|characters?))?\b`;
  const counterpart = String.raw`(?:[\p{L}\p{N}'’-]{1,32} ){1,5}`;
  const start = new RegExp(String.raw`^(?:(?:just like [^,]{1,112},\s+)?(?:the )?(?:both )?${counterpart}(?:and|&) ${named}|(?:both )?${named} (?:and|&) ${counterpart}|${named})\s*`, 'iu');
  const forCharacters = new RegExp(String.raw`^for ${named}\s*`, 'iu');
  const choice = new RegExp(String.raw`\b(?:choose|select|create)\b[^.!?]{0,190}\b${named}`, 'iu');
  const activity = gamingRegistryLiteralPattern(terms.at(-1)!);
  const character = new RegExp(String.raw`\bnew(?:ly created)? ${activity} character\b`, 'iu');
  const subscribers = new RegExp(String.raw`^subscribers\b[^.!?]{0,80}\bcreate ${activity}(?:-specific)? characters?\b`, 'iu');
  const completing = new RegExp(String.raw`\bfor (?:players|anyone) who complete(?:s)? (?:an? )?(?:entire )?${named}`, 'iu');
  const directRewards = new RegExp(String.raw`^rewards include (.{2,350}?) when (?:the |this )?entire (?:${owner}|${activity}|mode|activity) is complete[.!]?$`, 'iu');
  const menuIn = new RegExp(String.raw`\b(?:in|from|via|use|open) (?:the )?(${OVERVIEW_LABEL})(?:\s*(?:\(([Dd]efault\s+)?([A-Z0-9]{1,4})\))|(?=\s+(?:to|for)\b)|(?=[.!?]|$))`, 'u');
  const rows = [...text.matchAll(/[^\r\n]+?(?:[.!?]+(?=\s|$)|(?=\r?\n|$))/gu)].map(match => ({
    value: match[0].trim(), low: match.index, high: match.index + match[0].length
  }));
  const facts: GamingGuideOverviewFact[] = [];
  const effectsSections: string[] = [];
  let effectsStart = 0;
  let releaseScope: string | undefined;
  for (let index = 0; index < rows.length && facts.length < 24; index++) {
    const row = rows[index];
    const line = row.value.replace(/^(?:#{1,6}|[-*•])\s+/u, '');
    const release = SUBJECT_RELEASE.exec(line);
    if (release && release[3] !== ',') releaseScope = release[2];
    const version = release?.[2] ?? releaseScope;
    if (requestedVersion && version && version.toLowerCase() !== requestedVersion.toLowerCase()) {
      // Preserve contiguous wording for effects without letting an opener or
      // comparison on either side of an excluded release bind across it.
      if (effectsStart < row.low) effectsSections.push(text.slice(effectsStart, row.low));
      effectsStart = row.high;
      continue;
    }
    if (OVERVIEW_LIMIT.test(line)) continue;
    const prefix = start.exec(line);
    // HTML extraction can flatten an exact topic heading in front of a
    // second, independently named subject. Neither can supply the predicate.
    const predicate = prefix ? line.slice(prefix[0].length).replace(start, '') : '';
    const forOwner = forCharacters.exec(line);
    const difficultyOwner = forOwner ?? prefix;
    if (difficultyOwner && !/\b(?:only|when|if|can|could|may|might|sometimes|or|depending|during)\b/iu.test(line)) {
      const detail = forOwner ? line.slice(forOwner[0].length) : predicate;
      const gameplay = forOwner ? /\ball while being on\b/iu.exec(detail)
        : /^(?:is (?:played|locked)|runs|takes place)\s+(?:on|at|into|to)\b/iu.exec(detail);
      const difficulty = gameplay
        ? /^\s+([\p{L}][\p{L}\p{N}-]{1,24}(?: [A-Z][\p{L}\p{N}-]{1,24}){0,2})\s+difficulty[.!]?$/iu.exec(detail.slice(gameplay.index + gameplay[0].length))?.[1]
        : /^uses (?:the )?[Dd]ifficulty(?: setting)? called ([A-Z][\p{L}\p{N}-]{1,24}(?: [A-Z][\p{L}\p{N}-]{1,24}){0,2})(?: for the whole journey)?[.!]?$/u.exec(detail)?.[1];
      if (difficulty) facts.push({ kind: 'difficulty', text: row.value, difficulty });
    }
    if (prefix && /^(?:requires?|needs?) (?:an? )?active subscription and a new(?:ly created)? /iu.test(predicate)
      && !/\b(?:when|if|could|may|might|sometimes|or|without|during|while)\b/iu.test(line)
      && character.test(line) && /character[.!]?$/iu.test(line)) {
      facts.push({ kind: 'entry', text: row.value });
    } else if (index >= 2 && choice.test(line) && /\b(?:must|need to|require[ds]?)\b/iu.test(rows[index - 1].value)
      && character.test(rows[index - 1].value) && subscribers.test(rows[index - 2].value)
      && !rows.slice(index - 2, index).some(part => OVERVIEW_LIMIT.test(part.value)
        || /\b(?:when|if|could|may|might|sometimes|or|without|during|while)\b/iu.test(part.value))) {
      const chooseAtCreation = /^during character creation,?\s+players may (?:choose|select)\b/iu.test(line);
      facts.push({ kind: 'entry', text: text.slice(rows[index - 2].low, row.high).trim(),
        ...(chooseAtCreation ? { chooseAtCreation: true } : {}) });
    }
    if (prefix && /\b(?:track|see|check|view|monitor)\b[^.!?]{0,45}\b(?:progress|stages?|objectives)\b/iu.test(line)) {
      const found = menuIn.exec(predicate);
      if (found) {
        const next = rows[index + 1];
        const shortcut = !found[3] && next && /^(?:[Pp]layers|[Yy]ou) can press ([A-Z0-9]{1,4}) to open it\.?$/u.exec(next.value);
        const explained = next && /^It is also here where players can see what stage they are in and what objectives need to be completed in order to make progress\.?$/iu.test(next.value);
        const key = found[3] ?? (shortcut ? shortcut[1] : undefined);
        facts.push({ kind: 'tracking', text: shortcut || explained ? text.slice(row.low, next.high).trim() : row.value,
          menu: found[1], ...(key ? { key } : {}), ...(found[2] ? { defaultKey: true } : {}),
          ...(explained ? { details: true } : {}) });
      }
    }
    if (prefix) {
      const rewards = directRewards.exec(predicate);
      const items = rewards ? overviewRewardItems(rewards[1]) : [];
      if (items.length) facts.push({ kind: 'rewards', text: row.value, items });
    }
    const completion = completing.exec(line);
    if (completion) {
      const lead = /^[,\s]+(?:they )?will receive the following rewards[^.!?:]{0,100}:/iu.exec(line.slice(completion.index + completion[0].length));
      if (!lead || /\b(?:only|when|unless|except|if|during)\b/iu.test(lead[0])) continue;
      const start = row.low + (text.slice(row.low, row.high).search(/\S/u) || 0) + row.value.length - line.length + completion.index;
      const tail = text.slice(start, Math.min(start + 1_100, text.length));
      const offset = completion[0].length + lead[0].length + (tail.slice(completion[0].length + lead[0].length).match(/^\s*/u)?.[0].length ?? 0);
      const bullets = /^(?:[-*•]\s+[^\r\n]+\r?\n?){1,8}/u.exec(tail.slice(offset));
      const list = bullets?.[0].trim() ?? tail.slice(offset).split(/\s+(?=for any player\b|for players\b|if\b|these rewards\b|#{1,6}\s)|[.!?](?=\s|$)/iu, 1)[0].trim();
      const items = bullets ? overviewRewardItems(list) : overviewFlattenedRewards(list);
      const theme = /\b(?:themed to|for) that (Origin Story)\s*:/iu.exec(lead[0])?.[1];
      if (items.length) facts.push({ kind: 'rewards', text: tail.slice(0, offset + list.length).trim(), items,
        ...(theme ? { theme } : {}) });
    }
  }
  effectsSections.push(text.slice(effectsStart));
  return [...facts, ...effectsSections.flatMap(section => overviewDifficultyEffects(section, owner, requestedVersion))].slice(0, 24);
}

/** Start inside the record, never at an orphan list carried over by chunk
 * overlap. Retain the owner's dependent sentences, list and adjacent limits.
 * A heading or a passing reference alone cannot establish a fact. */
export function gamingSubjectPassages(text: string, terms: string[], game?: string, requestedVersion?: string,
  headingPath?: readonly string[]) {
  const name = gamingSubjectNamePattern(terms);
  const gamePrefix = game && new RegExp('^(?:[^.!?;,]{0,100} )?in (?:the game )?' + gamingRegistryLiteralPattern(game) + ',\\s+', 'iu');
  const owner = new RegExp('^(?:the )?' + name + '\\b(?: mode)?(?:[’\\x27]s)?[: ,]*', 'iu');
  const sibling = new RegExp('\\b(\\p{L}[\\p{L}\\p{N}-]*)\\s+' + gamingRegistryLiteralPattern(terms.at(-1)!) + 's?\\b', 'giu');
  const passages: Array<{ text: string; detail: string }> = [];
  let current: string[] = [];
  let predicate = '';
  // A stored heading path can recover a section opener outside this record.
  // Its position only gives a lower bound on heading level, so a deeper
  // boundary with unknown ownership cannot erase a conflicting release.
  let sectionRelease = subjectHeadingRelease(headingPath);
  const finish = () => {
    const detail = [predicate, ...current.slice(1)].join(' ').trim();
    if (detail) passages.push({ text: current.join(' '), detail });
    current = [];
    predicate = '';
  };
  for (const part of text.split(/\n+|(?<=[.!?;])\s+/u)) {
    const line = part.trim();
    if (!line) continue;
    // Captions and repeated flattened headings may precede an independently
    // named statement. Never treat the caption itself as the assertion.
    const heading = /^(#{1,6})\s+/u.exec(line);
    const level = heading?.[1].length ?? 6;
    const content = line.slice(heading?.[0].length ?? 0);
    const body = (gamePrefix ? content.replace(gamePrefix, '') : content).replace(/^\([^()]{1,120}\)\s*/u, '');
    const release = SUBJECT_RELEASE.exec(body);
    const inline = release?.[3] === ',';
    if (heading || release && !inline) {
      finish();
      if (release && !inline) sectionRelease = { label: release[1], version: release[2], level };
      else if (sectionRelease && level <= sectionRelease.level) sectionRelease = undefined;
    }
    const version = (inline ? release?.[2] : sectionRelease?.version)?.toLowerCase();
    if (version && requestedVersion && version !== requestedVersion.toLowerCase()) {
      finish();
      continue;
    }
    const unscoped = body.slice(release?.[0].length ?? 0);
    if (!unscoped) continue;
    const clause = unscoped.replace(/^players (?:will )?progress (?:through )?/iu, '');
    const conversion = owner.test(clause) && CONVERSION_PREDICATE.test(clause.replace(owner, ''));
    const alternative = current.length && CONVERSION_PREDICATE.test(predicate)
      && /^(?:if|when|only if|only when|unless) [^,.!?;]{1,120},\s*(.+)$/iu.exec(clause)?.[1];
    if (alternative && owner.test(alternative) && CONVERSION_PREDICATE.test(alternative.replace(owner, ''))
      || current.length && !owner.test(clause) && conversionPriority(predicate, clause)) {
      // An alternative may use the input or output as its grammatical
      // subject, instead of naming the spell or machine for a second time.
      current.push(line);
      continue;
    }
    const group = /^(?:both )?((?:[\p{L}\p{N}-]+ ){1,5})(?:and|&) ((?:[\p{L}\p{N}-]+ ){1,5})(?=(?:require|share|have|use|include|grant|earn|allow|are|can|must)\b)/iu.exec(clause);
    const shared = group && [group[1], group[2]].some(label => !label.replace(owner, '').trim());
    const other = !conversion && [...line.matchAll(sibling)].some(hit => hit[1].toLowerCase() !== terms.at(-2)
      && !/^(?:the|a|an|each|both|either|this|that|these|their|your|every)$/iu.test(hit[1]));
    const caption = /^this is (?:a|an|the) [^.!?]{0,120}\b(?:illustration|screenshot|image|caption)[.!?]?$/iu.test(clause);
    if (caption || other && !shared || /\b(?:not covered|does not cover|not documented|instead of|unlike|whereas|respectively)\b|,\s*(?:while|but|which)\b/iu.test(line)) {
      finish();
    } else if (shared || owner.test(clause)) {
      finish();
      if (line.endsWith('?')) continue;
      let fact = shared ? clause.slice(group[0].length) : clause.replace(owner, '');
      // Extraction may flatten a heading before a sentence naming the same
      // owner. Never drop a progression prefix for a different subject.
      const repeated = fact.replace(/^players (?:will )?progress (?:through )?/iu, '');
      if (!shared && owner.test(repeated)) fact = repeated.replace(owner, '');
      if (!fact || SOURCE_RELATION.test(fact) || FINITE_RELATION.test(fact)
        || /\b(?:across|must|can|will|earn|share|require|include)\b|:\s+\S/iu.test(fact)) {
        // Keep inherited scope attached when selection flattens or excerpts
        // the record and the chosen claim no longer follows its heading.
        current.push(!inline && sectionRelease ? `In ${sectionRelease.label}, ${unscoped}` : line);
        predicate = fact;
      }
    } else if (current.length && !heading && (
      GAMING_SUBJECT_LIMIT.test(line)
      || /^(?:it|its|this|these|they|their|there|within|each|both|note|players?|requires?|has|grants?|includes?)\b/iu.test(line)
      || /^(?:(?:primary|main|secondary|optional|later) )?(?:objective )?categories (?:are|include|change|can|may|will)\b/iu.test(line)
      || /^(?:[-*•]\s+|(?:[\p{L}\p{N}'’-]+\s+){1,6}[-–—]\s+)/u.test(line))) {
      current.push(line);
    } else finish();
  }
  finish();
  return passages;
}

/** A named subject in its singular and plural forms. Only the regular plural
 * of its last word changes; every word the player named is still required. */
export function gamingSubjectNumberForms(terms: readonly string[]): string[][] {
  const head = terms.at(-1);
  if (!head || terms.length < 2 || head.length < 4 || /\p{N}/u.test(head)) return [[...terms]];
  const singular = /[^aeiou]ies$/u.test(head) ? head.slice(0, -3) + 'y'
    : /(?:ss|sh|ch|x|z)es$/u.test(head) ? head.slice(0, -2)
    : /[^su]s$/u.test(head) ? head.slice(0, -1) : head;
  const plural = singular !== head ? head : /[^aeiou]y$/u.test(head) ? head.slice(0, -1) + 'ies'
    : /(?:s|sh|ch|x|z)$/u.test(head) ? head + 'es' : head + 's';
  return [...new Set([head, singular, plural])].map(form => [...terms.slice(0, -1), form]);
}

/** Lines of acquired text outside a release other than the requested one. */
function gamingRequestedReleaseLines(text: string, requestedVersion?: string, headingPath?: readonly string[]): string[] {
  const heading = subjectHeadingRelease(headingPath);
  if (requestedVersion && heading && heading.version.toLowerCase() !== requestedVersion.toLowerCase()) return [];
  let scope: string | undefined;
  return text.split(/\n+|(?<=[.!?])\s+/u).flatMap(part => {
    const line = part.trim();
    const release = SUBJECT_RELEASE.exec(line.replace(/^(?:#{1,6}|[-*•])\s+/u, ''));
    if (release && release[3] !== ',') scope = release[2];
    const version = release?.[2] ?? scope;
    return line && !(requestedVersion && version && version.toLowerCase() !== requestedVersion.toLowerCase()) ? [line] : [];
  });
}

const SUBJECT_STATEMENT_LIMIT = /\?|\b(?:not|never|no longer|cannot|unless|except|until|perhaps|possibly|probably|unclear|unknown|unconfirmed|rumou?red|reportedly)\b|n['’]t\b/iu;
const CHARACTER_CREATION = /\b(?:during|at|in)\s+(?:the\s+)?character\s+creation\b|\bwhen\s+(?:you\s+)?(?:creat(?:e|ing)|mak(?:e|ing))\s+(?:a\s+|your\s+)?(?:new\s+)?character\b|\bon\s+the\s+character\s+creation\s+(?:screen|menu)\b/iu;
// A choice that the sentence reports, disputes or hedges, or places in
// another time or condition, is not how the mode is entered now.
const SUBJECT_ENTRY_HEDGE = /\b(?:myths?|misconceptions?|claims?|claimed|false|wrong|incorrect|untrue|inaccurate|believed?|believes|thought|supposedly|allegedly|apparently|rumou?rs?|used\s+to|might|could|would|should|if|whether|before|after|was|were|had|previously|formerly|originally|once)\b/iu;
const SUBJECT_RELEASE_NAME = String.raw`(?:game\s+)?(?:update|patch|version)\s+v?(\d+(?:\.\d+)+)`;
const SUBJECT_ENTRY_CREATION = String.raw`(?:(?:during|at|in)\s+(?:the\s+)?character\s+creation|when\s+(?:you\s+)?(?:creat(?:e|ing)|mak(?:e|ing))\s+(?:a\s+|your\s+)?(?:new\s+)?character|on\s+the\s+character\s+creation\s+(?:screen|menu))`;
// Words that report a status or point to other text rather than name an entry.
const SUBJECT_STATUS = /\b(?:not|never|no|none|unknown|unclear|unannounced|announced|revealed|determined|confirmed|disclosed|decided|listed|shown|detailed|described|explained|covered|below|above|following|follows|here|tbd|tba|tbc|pending|yet|soon|guides?|articles?|pages?|tables?|sections?|links?|websites?|varies|vary|various|depends?|depending|same|similar|identical|equivalent|than)\b/iu;
const SUBJECT_COUNT = String.raw`(\d{1,2}|two|three|four|five|six|seven|eight|nine|ten)`;
const SUBJECT_ACTIVITY = String.raw`(?:objectives?|activit(?:y|ies)|missions?|tasks?|challenges?)`;
const SUBJECT_FRESHNESS_LIMIT = /\b(?:subject to change|(?:may|can|could|will) change|temporar(?:y|ily)|limited[- ]time|removed|retired|discontinued|expires?|expired|replaced|no longer)\b/iu;

/** Overview facts read each line whole, at a cost that grows with a line's
 * length and its longest run of sentence marks. A line longer than any
 * acquired paragraph, or such a run, is not read for them. */
function gamingSubjectOverviewReadable(text: string): boolean {
  return !/[.!?]{50}/u.test(text) && text.split('\n').every(line => line.length <= 4_000);
}

/** A release that a line states for itself, or that heads the lines after it. */
function gamingLineRelease(line: string): { version: string; heading: boolean } | undefined {
  const release = SUBJECT_RELEASE.exec(line.trim().replace(/^(?:#{1,6}|[-*•])\s+/u, ''));
  return release ? { version: release[2], heading: release[3] !== ',' } : undefined;
}

/** Where a reader's span lies in the acquired text, whatever whitespace joins
 * its parts. A release label that a reader put before a span is not acquired
 * text, so the span is found without it. */
function gamingLocateSubjectSpan(text: string, span: string): { start: number; end: number } | undefined {
  const value = span.trim();
  for (const form of new Set([value, value.replace(/^In (?:game )?(?:update|patch|version) v?\d+(?:\.\d+)+(?:[a-z]\d*|[-+][\w.-]+)?, /iu, '')])) {
    if (!form || form.length > 2_000) continue;
    const exact = text.indexOf(form);
    if (exact >= 0) return { start: exact, end: exact + form.length };
    const words = form.split(/\s+/u);
    const found = words.length <= 400 ? new RegExp(words.map(word => word.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&'))
      .join('\\s+'), 'u').exec(text) : null;
    if (found) return { start: found.index, end: found.index + found[0].length };
  }
}

/** The acquired text of each span, bound to its release. A requested release
 * admits only spans in that release. With none requested, a span that a
 * release heading governs carries the heading when the heading directly
 * precedes it, and is withheld otherwise, as it is in a stored section of one
 * release. A span on a line that states its release keeps that line's label.
 * A list that runs to the end of the text may continue past it, as one that
 * chunking cut does, so it is withheld. */
function gamingSubjectSourceSpans(text: string, spans: readonly string[], requestedVersion?: string,
  headingPath?: readonly string[]): string[] {
  const wanted = requestedVersion?.toLowerCase();
  const section = subjectHeadingRelease(headingPath);
  if (wanted && section && section.version.toLowerCase() !== wanted) return [];
  const lines = text.split('\n');
  const starts: number[] = [];
  for (let index = 0, offset = 0; index < lines.length; offset += lines[index].length + 1, index++) starts.push(offset);
  const lineAt = (offset: number) => {
    let low = 0;
    let high = starts.length - 1;
    while (low < high) {
      const middle = (low + high + 1) >> 1;
      if (starts[middle] <= offset) low = middle;
      else high = middle - 1;
    }
    return low;
  };
  return [...new Set(spans.flatMap(span => {
    const found = gamingLocateSubjectSpan(text, span);
    if (!found) return [];
    const first = lineAt(found.start);
    const last = lineAt(Math.max(found.start, found.end - 1));
    const located = text.slice(found.start, found.end);
    if (!/[.!?:]$/u.test(located) && !text.slice(found.end).trim()) return [];
    if (lines.slice(first + 1, last + 1).some(line => gamingLineRelease(line)?.heading)) return [];
    let governing: { version: string; line: number } | undefined;
    for (let index = 0; index < first; index++) {
      const release = gamingLineRelease(lines[index]);
      if (release?.heading) governing = { version: release.version, line: index };
    }
    const own = gamingLineRelease(lines[first]);
    const version = own?.version ?? governing?.version ?? section?.version;
    if (wanted) return !version || version.toLowerCase() === wanted ? [located] : [];
    if (own || !governing && !section) return [located];
    return governing?.line === first - 1 ? [text.slice(starts[governing.line], found.end).trim()] : [];
  }))];
}

/** A line that limits or continues the span before it. */
function gamingSubjectDependentLine(line: string): boolean {
  const value = line.trim();
  return Boolean(value) && value.length <= 320 && !value.endsWith('?') && (GAMING_SUBJECT_LIMIT.test(value)
    || /^(?:it|its|they|their|them|this|that|these|those|such)\b/iu.test(value) || gamingBlockRestriction(value)
    || gamingDetachedQualification(value) || SUBJECT_STATEMENT_LIMIT.test(value) || SUBJECT_FRESHNESS_LIMIT.test(value)
    || GAMEPLAY_FUTURE_RELEASE.test(value));
}

/** The whole lines of a span, with the dependent lines beside it: restriction
 * labels before it, and the limits and continuations after it. */
function gamingSubjectSpanWithLimits(text: string, span: string): string | undefined {
  const at = text.indexOf(span);
  if (at < 0) return;
  let start = at ? text.lastIndexOf('\n', at - 1) + 1 : 0;
  let end = text.indexOf('\n', at + span.length);
  if (end < 0) end = text.length;
  for (let count = 0; count < 3 && start > 0; count++) {
    const before = start > 1 ? text.lastIndexOf('\n', start - 2) + 1 : 0;
    if (!gamingBlockRestriction(text.slice(before, start - 1).trim())) break;
    start = before;
  }
  for (let count = 0; count < 3 && end < text.length; count++) {
    let after = text.indexOf('\n', end + 1);
    if (after < 0) after = text.length;
    if (!gamingSubjectDependentLine(text.slice(end + 1, after))) break;
    end = after;
  }
  return text.slice(start, end).trim();
}

/** How a named mode is entered: its reviewed entry facts, or one sentence in
 * which players choose the whole named subject when a character is created.
 * Each states the subject as gameplay of the requested game. */
export function gamingSubjectEntryPassages(text: string, terms: readonly string[], requestedVersion?: string,
  headingPath?: readonly string[], game?: string): string[] {
  if (text.length > 100_000) return [];
  const overview = gamingSubjectOverviewReadable(text);
  const forms = gamingSubjectNumberForms(terms);
  return gamingSubjectSourceSpans(text, forms.flatMap(form => {
    const named = String.raw`(?<![\p{L}\p{N}])(?:the )?${gamingSubjectNamePattern(form)}(?: (?:mode|characters?|option))?(?![\p{L}\p{N}])`;
    // The player chooses in the main clause: the subject is a player, any
    // modal is plain ability, and the choice names the subject.
    const choice = new RegExp(String.raw`^(?:in\s+${SUBJECT_RELEASE_NAME},?\s+)?(?:${SUBJECT_ENTRY_CREATION}(?:\s+in\s+${SUBJECT_RELEASE_NAME})?,?\s+)?(?:all\s+)?(?:players?|you|subscribers?|everyone|anyone)\s+(?:(?:can|may|must|will|get\s+to|are\s+able\s+to)\s+)?(?:choose|select|pick|create|make|opt\s+for)\b[^.!?;]{0,190}?${named}`, 'iu');
    const facts = overview ? gamingGuideOverviewFacts(text, form, requestedVersion, headingPath).flatMap(fact => fact.kind === 'entry' ? [fact.text] : []) : [];
    const choices = gamingRequestedReleaseLines(text, requestedVersion, headingPath).filter(line => line.length <= 400
      && /[.!]$/u.test(line) && CHARACTER_CREATION.test(line) && choice.test(line) && !SUBJECT_ENTRY_HEDGE.test(line)
      && !SUBJECT_STATEMENT_LIMIT.test(line) && !OVERVIEW_LIMIT.test(line) && !GAMEPLAY_FUTURE_RELEASE.test(line)
      && [...line.matchAll(new RegExp(SUBJECT_RELEASE_NAME, 'giu'))].every(release => !requestedVersion
        || release[1].toLowerCase() === requestedVersion.toLowerCase()));
    return [...facts, ...choices];
  }).filter(span => forms.some(form => gamingTermCoverage(gamingAttributableClaimText(span, game), form) === 1)),
  requestedVersion, headingPath);
}

const SUBJECT_ACTIVITY_ATTRIBUTES = new Set(['categories', 'objectives', 'types']);
// The lead names activities as what is split or counted, so a list of rewards
// or gear is never read as the activities of the subject.
const SUBJECT_ACTIVITY_LIST_LEAD = new RegExp(String.raw`(?:\b${SUBJECT_ACTIVITY}\s+(?:(?:which|that)\s+)?(?:are|is)\s+(?:split|divided|grouped|organi[sz]ed|sorted|broken\s+(?:down|up))\s+into\s+${SUBJECT_COUNT}\s+(?:(?:primary|main|different|distinct)\s+)?(?:categories|types|groups|kinds)|\b(?:has|have|includes?|features?|contains?|consists?\s+of|offers?|there\s+are)\s+${SUBJECT_COUNT}\s+(?:(?:primary|main|different|distinct)\s+)?(?:(?:objective|activity|mission)\s+(?:categories|types)|(?:(?:categories|types|kinds)\s+of\s+)?(?:objectives|activities|missions|tasks|challenges)))\s*:$`, 'iu');
const SUBJECT_SPLIT_VALUES = new RegExp(String.raw`^(?:split|divided|grouped|organi[sz]ed|sorted|broken\s+(?:down|up))\s+into\s+${SUBJECT_COUNT}\s+(?:(?:primary|main|different|distinct)\s+)?(?:categories|types|groups|kinds)\s*:\s*(.+)$`, 'iu');
const SUBJECT_LIST_LABEL = /^[\p{L}\p{N}][\p{L}\p{N}’'() &/–-]{0,60}$/u;

/** The labels of a classification that names its entries, never a status or
 * a pointer to other text. A count that the source states must match. */
function gamingSubjectClassLabels(values: string, count?: number): string[] | undefined {
  const split = SUBJECT_SPLIT_VALUES.exec(values);
  const stated = split ? Number(gamingClaimWords(split[1])) : count;
  const labels = (split ? split[2] : values).split(/\s*,\s*(?:and\s+)?|\s+and\s+/iu).map(label => label.trim()).filter(Boolean);
  if (labels.length < 2 || labels.length > 8 || stated !== undefined && labels.length !== stated) return;
  return labels.every(label => SUBJECT_LIST_LABEL.test(label) && !SUBJECT_STATUS.test(label) && !OVERVIEW_LIMIT.test(label)
    && !GAMING_SUBJECT_LIMIT.test(label) && !/\bor\b/iu.test(label)) ? labels : undefined;
}

/** A classification states the subject's activities when it names objectives
 * or the source says that its categories or types are of activities. */
function gamingSubjectActivityClassification(fact: GamingSubjectFact, passage: string): boolean {
  if (fact.relation !== 'classification' || !SUBJECT_ACTIVITY_ATTRIBUTES.has(fact.attribute)) return false;
  const labels = gamingSubjectClassLabels(fact.values, fact.count);
  if (!labels) return false;
  const at = passage.toLowerCase().indexOf(labels[0]);
  return fact.attribute === 'objectives' || new RegExp(String.raw`\b${SUBJECT_ACTIVITY}\b`, 'iu').test(at > 0 ? passage.slice(0, at) : passage);
}

/** A subject's passage can end in a lead line that introduces a counted
 * list, which extraction leaves as plain lines. Only the stated number of
 * label lines that directly follow belong to it, and a line must follow the
 * last of them; an uncounted list does not. */
function gamingSubjectCountedList(text: string, passage: string): string | undefined {
  const value = passage.trim();
  const lead = value.length <= 2_000 ? SUBJECT_ACTIVITY_LIST_LEAD.exec(value) : null;
  const span = lead ? gamingLocateSubjectSpan(text, value) : undefined;
  if (!lead || !span) return;
  const count = Number(gamingClaimWords(lead[1] ?? lead[2]));
  if (!Number.isInteger(count) || count < 2 || count > 8) return;
  const following = text.slice(span.end).split('\n');
  // The lead ends its line, and each item is a label on a line of its own.
  if (following[0].trim()) return;
  const items = following.slice(1, count + 1);
  // A restricted item makes the list conditional, so none of it is support.
  if (items.length !== count || !following.slice(count + 1).some(line => line.trim())
    || items.some(item => !SUBJECT_LIST_LABEL.test(item.trim()) || OVERVIEW_LIMIT.test(item) || SUBJECT_STATUS.test(item)
      || GAMING_SUBJECT_LIMIT.test(item.trim()) || gamingBlockRestriction(item.trim()))) return;
  return text.slice(span.start, span.end + following.slice(0, count + 1).join('\n').length);
}
const GENERIC_REWARD = /^(?:(?:a|an|the|some|any|more|extra|additional|special|exclusive|unique|various|several|many|great|new|its|their)\s+)*(?:rewards?|prizes?|items?|loot|things?|stuff|something|bonus(?:es)?)$/iu;
const REWARD_LIMIT = /\b(?:may|might|could|chance|sometimes|occasionally|randomly|only|if|when|while|during|before|after)\b/iu;

/** A reward entry names something, never a status or a pointer to other text. */
function gamingSubjectRewardItem(item: string): boolean {
  return /\p{L}{3}/u.test(item) && !GENERIC_REWARD.test(item) && !SUBJECT_STATUS.test(item);
}

/** One sentence naming the rewards for completing the whole named subject. */
function gamingSubjectRewardSentences(text: string, terms: readonly string[], requestedVersion?: string,
  headingPath?: readonly string[]): string[] {
  const named = String.raw`(?:the )?${gamingSubjectNamePattern(terms)}(?![\p{L}\p{N}])`;
  const scope = String.raw`(?:(?:an?|the|each|every|any|one)\s+|all\s+(?:\d{1,2}|two|three|four|five|six|seven|eight|nine|ten|twelve)\s+)?(?:(?:entire|whole|full)\s+)?`;
  const rewards = String.raw`(?:(?:the\s+)?rewards?\s+for\s+(?:completing\s+)?${scope}${named}|${named}\s+(?:completion\s+)?rewards?)`;
  const frames: Array<{ frame: RegExp; copula?: true }> = [
    { frame: new RegExp(String.raw`^(?:for\s+)?(?:players?|you|anyone|everyone|those)\s+(?:who|that)\s+(?:completes?|finish(?:es)?|clears?)\s+${scope}${named}(?:,\s*(?:they|you))?\s+(?:will\s+)?(?:receives?|earns?|gets?|unlocks?|obtains?|(?:is|are|be)\s+(?:awarded|granted|rewarded\s+with))\s+(.+)$`, 'iu') },
    { frame: new RegExp(String.raw`^(?:completing\s+${scope}|(?:each|every)\s+completed\s+)${named}\s+(?:will\s+)?(?:grants?|awards?|rewards?|gives?|unlocks?|earns?)(?:\s+(?:players?|you)(?:\s+with)?)?\s+(.+)$`, 'iu') },
    { frame: new RegExp(String.raw`^${rewards}\s+(?:include|includes|consist\s+of)\s+(.+)$`, 'iu') },
    // A copula can state a property of the rewards; only named entries list them.
    { frame: new RegExp(String.raw`^${rewards}\s+are\s+(.+)$`, 'iu'), copula: true }
  ];
  return gamingRequestedReleaseLines(text, requestedVersion, headingPath).filter(line => {
    if (line.length > 400 || !/[.!]$/u.test(line) || SUBJECT_STATEMENT_LIMIT.test(line) || REWARD_LIMIT.test(line)
      || OVERVIEW_LIMIT.test(line) || GAMEPLAY_FUTURE_RELEASE.test(line)) return false;
    return frames.some(({ frame, copula }) => {
      const reward = frame.exec(line.slice(0, -1).trim())?.[1];
      const items = reward ? overviewRewardItems(reward) : [];
      return items.length > 0 && items.every(item => gamingSubjectRewardItem(item)
        && (!copula || /^(?:(?:an?|the)\s+)?(?:\p{N}|\p{Lu})/u.test(item)));
    });
  });
}

const REWARD_LIST_ITEM = /^<([\p{L}\p{N} ]{1,24})>\s+(\S.*)$/u;

/** A lead line for the rewards of completing the whole named subject, then
 * item lines that each carry the same leading placeholder marker, as
 * extraction leaves a publisher's list. The shared marker bounds the list
 * and another line must follow it; an unmarked list, or one that runs to the
 * end of the text, has no proven end and supplies nothing. */
function gamingSubjectRewardList(text: string, terms: readonly string[], requestedVersion?: string,
  headingPath?: readonly string[]): string[] {
  const heading = subjectHeadingRelease(headingPath);
  if (requestedVersion && heading && heading.version.toLowerCase() !== requestedVersion.toLowerCase()) return [];
  const named = String.raw`(?:the )?${gamingSubjectNamePattern(terms)}(?![\p{L}\p{N}])`;
  const lead = new RegExp(String.raw`^(?:for\s+)?(?:players?|anyone|everyone|those)\s+who\s+(?:completes?|finish(?:es)?|clears?)\s+(?:(?:an?|the|each|every|one)\s+)?(?:(?:entire|whole|full)\s+)?${named},?\s+(?:they\s+)?(?:will\s+)?(?:receives?|earns?|gets?|unlocks?|obtains?)\s+(?:the\s+following|these)(?:\s+rewards?)?[^.!?:]{0,100}:$`, 'iu');
  const lines = text.split('\n');
  const spans: string[] = [];
  let offset = 0;
  let scope: string | undefined;
  const outside = (line: string) => {
    const release = SUBJECT_RELEASE.exec(line.replace(/^(?:#{1,6}|[-*•])\s+/u, ''));
    if (release && release[3] !== ',') scope = release[2];
    const version = release?.[2] ?? scope;
    return Boolean(requestedVersion && version && version.toLowerCase() !== requestedVersion.toLowerCase());
  };
  for (let index = 0; index < lines.length; offset += lines[index].length + 1, index++) {
    const line = lines[index].trim();
    if (outside(line) || line.length > 400 || !lead.test(line) || SUBJECT_STATEMENT_LIMIT.test(line) || REWARD_LIMIT.test(line)
      || OVERVIEW_LIMIT.test(line) || GAMEPLAY_FUTURE_RELEASE.test(line)) continue;
    const marker = REWARD_LIST_ITEM.exec(lines[index + 1]?.trim() ?? '')?.[1].toLowerCase();
    const items: string[] = [];
    let next = index + 1;
    for (; marker && next < lines.length && items.length <= 8; next++) {
      const item = REWARD_LIST_ITEM.exec(lines[next].trim());
      if (!item || item[1].toLowerCase() !== marker) break;
      items.push(item[2]);
    }
    // A marked line that is not a whole item, such as one that chunking cut,
    // leaves the end of the list unproven.
    if (!items.length || items.length > 8 || next >= lines.length || lines[next].trim().startsWith('<')
      || items.some(label => !OVERVIEW_REWARD_LABEL.test(label) || OVERVIEW_LIMIT.test(label) || REWARD_LIMIT.test(label)
        || !gamingSubjectRewardItem(label) || /\b(?:earn|grant|receive|unlock|must)\b/iu.test(label))) continue;
    const start = offset + lines[index].indexOf(line);
    const end = offset + lines.slice(index, index + items.length + 1).join('\n').trimEnd().length;
    spans.push(text.slice(start, end));
  }
  return spans;
}

/** Acquired spans that state a facet of the named subject. Activities need
 * the source's own classification list for that subject; rewards need named
 * items for completing it. A heading or passing mention supplies neither. */
export function gamingSubjectFacetPassages(text: string, requirement: GamingRequestRequirement, game?: string,
  requestedVersion?: string, headingPath?: readonly string[]): string[] {
  if (requirement.relation !== 'facet' || text.length > 100_000) return [];
  const overview = gamingSubjectOverviewReadable(text);
  const spans = gamingSubjectNumberForms(requirement.terms).flatMap(terms => requirement.facet === 'rewards'
    ? [...(overview ? gamingGuideOverviewFacts(text, terms, requestedVersion, headingPath) : [])
      .flatMap(fact => fact.kind === 'rewards' && fact.items.every(gamingSubjectRewardItem) ? [fact.text] : []),
      ...gamingSubjectRewardList(text, terms, requestedVersion, headingPath),
      ...gamingSubjectRewardSentences(text, terms, requestedVersion, headingPath)]
    : requirement.facet === 'activities' ? gamingSubjectPassages(text, terms, game, requestedVersion, headingPath)
      .filter(passage => !SUBJECT_STATEMENT_LIMIT.test(passage.text) && !GAMEPLAY_FUTURE_RELEASE.test(passage.text)
        && gamingSubjectDetailSupportsRequirement(passage.detail, { requirement: requirement.requirement, terms },
          requestedVersion, headingPath))
      .flatMap(passage => gamingSubjectFacts(passage.detail).some(({ fact }) => gamingSubjectActivityClassification(fact, passage.text))
        ? [passage.text] : [gamingSubjectCountedList(text, passage.text) ?? []].flat()) : []);
  // The span must remain attributable to the requested game, and it states
  // the facet of this subject alone, never of a named sibling. A span that
  // another span contains adds nothing.
  return gamingSubjectSourceSpans(text, spans, requestedVersion, headingPath)
    .filter((span, _, all) => !all.some(other => other !== span && other.includes(span))
      && !gamingNamesSiblingSubject(span, requirement.terms) && gamingSubjectNumberForms(requirement.terms)
      .some(terms => gamingTermCoverage(gamingAttributableClaimText(span, game), terms) === 1));
}

/** Whether acquired subject spans can support the requirement: a subject
 * facet, or how to start a named subject with no stated action count. */
export function gamingRequirementHasSubjectSpans(requirement: GamingRequestRequirement): boolean {
  return requirement.relation === 'facet'
    || requirement.procedure === 'start' && !requirement.relation && (requirement.minimumActions ?? 1) < 2;
}

/** The acquired spans that support a subject facet or a mode's entry, for
 * excerpting a long record or offering its passages. Each span is whole
 * lines of the text with the lines that depend on it, so no limit that the
 * source states beside it is left out. Any other requirement has none. */
export function gamingSubjectRequirementSpans(text: string, requirement: GamingRequestRequirement, game?: string,
  requestedVersion?: string, headingPath?: readonly string[]): string[] {
  const spans = requirement.relation === 'facet' ? gamingSubjectFacetPassages(text, requirement, game, requestedVersion, headingPath)
    : gamingRequirementHasSubjectSpans(requirement)
      ? gamingSubjectEntryPassages(text, requirement.terms, requestedVersion, headingPath, game) : [];
  const extended = [...new Set(spans.flatMap(span => [gamingSubjectSpanWithLimits(text, span) ?? []].flat()))];
  return extended.filter(span => !extended.some(other => other !== span && other.includes(span)));
}

const SUBJECT_SIBLING_DETERMINER = /^(?:the|a|an|each|every|both|either|this|that|these|those|their|your|its|any|all|one|per|entire|whole|full|completed|new|\p{N}+)$/iu;

/** Whether the span names a different subject with the same final word,
 * such as another kind of the same mode. */
function gamingNamesSiblingSubject(span: string, terms: readonly string[]): boolean {
  const [singular] = gamingSubjectNumberForms(terms).map(form => form.at(-1)!).sort((left, right) => left.length - right.length);
  const modifier = terms.at(-2);
  if (!singular || !modifier) return false;
  const sibling = new RegExp(String.raw`(?<![\p{L}\p{N}])(\p{L}[\p{L}\p{N}'’-]*)\s+${gamingRegistryLiteralPattern(singular)}(?:s|es)?(?![\p{L}\p{N}])`, 'giu');
  return [...span.matchAll(sibling)].some(hit => hit[1].toLowerCase() !== modifier && !SUBJECT_SIBLING_DETERMINER.test(hit[1]));
}

/** A line can delimit scope without being an independently printable sentence.
 * In particular, HTML list items often have no sentence terminator. */
export function gamingBlockRestriction(line: string): boolean {
  return !/[.!?]$/u.test(line) && (/^(?:only|unless|until|except|without|provided|if|when)\s+\S/iu.test(line)
    || /\b(?:must|cannot|requires?|required|needs?|only)\b/iu.test(line));
}

/** Preserve the source's section boundaries before passage ranking flattens
 * them. A correction or a non-applicable section cannot provide affirmative
 * evidence, even if the disavowing words would score below the topic floor.
 * If a section has no proven endpoint, do not resume on an arbitrary line. */
export function scopeGamingGuideBlocks(text: string, input: GamingRetrievalPolicyInput, headingPath?: readonly string[]): string {
  const section = (raw: string): boolean | undefined => {
    const label = raw.trim().replace(/^#{1,6}\s+/u, '').replace(/[.!?:]+$/u, '');
    if (!label || label.length > 160) return;
    if (/^(?:(?:common|frequent|typical|popular|known|old|previous)\s+)?(?:mistakes?|myths?|misconceptions?|pitfalls?|errors?)\b|^(?:incorrect|invalid|obsolete|outdated|deprecated|wrong|removed)\b|^(?:what|things? that) (?:not to do|do(?:es)? not work|won['’]t work)\b/iu.test(label)) return false;
    if (/^(?:before|prior to|after|since|until|from)\s+(?:game\s+)?(?:version|update|patch|release|build)\s+\d/iu.test(label)
      || /^(?:game\s+)?(?:version|update|patch|release|build)\s+\d[\w.]*\s+(?:and|or)\s+(?:earlier|later|newer|older|above|below)$/iu.test(label)) return false;
    const mode = /^([\p{L}\d-]+(?: [\p{L}\d-]+){0,2}) (?:mode|difficulty)(?: only)?$/iu.exec(label);
    if (mode) {
      const wanted = gamingClaimWords(input.difficulty ?? '');
      const name = gamingClaimWords(mode[1]);
      if (wanted) return wanted === name || wanted === name + ' mode';
      const question = gamingClaimWords(input.prompt);
      return !/\b(?:not|never|without|except)\b/iu.test(question)
        && (' ' + question + ' ').includes(' ' + name + ' mode ');
    }
    if (/^(?:the )?(?:right|correct|recommended|working) (?:way|method|procedure|instructions?|recipe)$/iu.test(label)) return true;
  };
  if (headingPath?.some(heading => section(heading) === false)) return '';
  const kept: string[] = [];
  let eligible = true;
  for (const line of text.split(/\r?\n/u)) {
    const value = line.trim();
    const heading = /^#{1,6}\s/u.test(value);
    const scope = heading || !/[.!?]$/u.test(value) ? section(value) : undefined;
    if (scope !== undefined) eligible = scope;
    if (!eligible) continue;
    if (/\b(?:the (?:above|previous|preceding)|that|this)(?: (?:method|recipe|step|advice|instruction|claim|information))? (?:is|was) (?:false|wrong|incorrect|obsolete|invalid|outdated)\b/iu.test(value)) return '';
    // Never turn a label or an imperative title into a step. Some pages put
    // a complete paragraph in a heading. Keep that prose only when each
    // sentence independently attributes a predicate to a subject. It still
    // goes through the ordinary coverage, contradiction and delivery checks.
    if (heading && /[.!]$/u.test(value)) {
      const content = value.replace(/^#{1,6}\s+/u, '');
      const sentences = splitGamingProse(content, /(?<=[.!?])\s+/u);
      if (sentences.length > 1 && sentences.every(sentence => {
        const predicate = SOURCE_RELATION.exec(sentence) ?? FINITE_RELATION.exec(sentence);
        return sentence.endsWith('.') && predicate && predicate.index > 0
          && !GAMEPLAY_ACTIONS.has(sentence.split(/\s+/u, 1)[0].toLowerCase())
          && gamingAttributableClaimText(sentence, input.game) === sentence;
      })) kept.push(content);
      else if (gamingBlockRestriction(content.slice(0, -1))) return '';
      continue;
    }
    kept.push(line);
  }
  return kept.join('\n').trim();
}

/** Prefer explicit paragraphs; flattened documents reuse the existing sentence boundary convention. */
export function scopeGamingEvidenceParagraphs(text: string, input: GamingRetrievalPolicyInput, headingPath?: readonly string[],
  requestRequirements?: readonly GamingRequestRequirement[]): string {
  if (input.mode !== 'guide') return text;
  const paragraphs = text.split(/\n\s*\n/u).map(part => part.trim()).filter(Boolean);
  const requirements = requestRequirements ?? buildGamingRequestRequirements(input);
  if (requirements.length === 1 && requirements[0].earlyEquipmentUpgrade) {
    return gamingEarlyEquipmentUpgradePassages(gamingAttributableClaimText(text, input.game), requirements[0]).join('\n\n');
  }
  if (requirements[0]?.relation === 'subject') {
    const [subject] = requirements;
    const owned = gamingSubjectPassages(text, subject.terms, input.game, input.requestedVersion, headingPath).map(item => item.text);
    const details = requirements.length === 1 && !subject.facet && !subject.conversionInput
      ? gamingGuideOverviewFacts(text, subject.terms, input.requestedVersion, headingPath).map(item => item.text) : [];
    return [...new Set([...owned, ...details])].filter((passage, index, passages) =>
      !passages.some((other, otherIndex) => index !== otherIndex && other.includes(passage))).join('\n\n');
  }
  // Inspect the original record before topical filtering can erase a
  // dependent condition. A neighboring assertion about another requested
  // subject keeps its own scope. Never append unselected source material.
  const effects = requirements.filter(item => item.relation === 'function');
  const lines = effects.length ? splitGamingProse(text, /\n+|(?<=[.!?;])\s+/u) : [];
  for (const effect of effects) {
    const others = requirements.filter(item => item !== effect);
    if (lines.some((line, i) => gamingMechanicClaims(line, effect).length
      && (gamingDetachedQualification(lines[i - 1] ?? '', others, { requirement: effect, text: line })
        || gamingDetachedQualification(lines[i + 1] ?? '', others)))) return '';
  }
  if (input.spoilerMode === 'full') return text;
  const { focusTerms } = buildGamingRetrievalTerms(input);
  if (!focusTerms.length) return text;
  const units = paragraphs.length > 1 ? paragraphs : splitGamingProse(text, /(?<=[.!?])\s+/u).filter(Boolean);
  if (units.length < 2) return text;
  const countedStarts = requirements.filter(requirement => (requirement.minimumActions ?? 0) > 1);
  const semanticRequirements = requirements.filter(isGamingSemanticCoverageRequirement);
  const broadOverview = !requirements.length && requestsGamingGuideOverview(input);
  const overviewTerms = broadOverview ? buildGamingClaimCoverageTerms(input) : [];
  const buildOverview = overviewTerms.length > 1 && overviewTerms.includes('build');
  const maxRouteUnits = Math.max(5, ...countedStarts.map(requirement => requirement.minimumActions ?? 1));
  const included = new Set<number>();
  for (const [index, unit] of units.entries()) {
    // An orphan continuation cannot start an excerpt. A discourse-prefixed
    // sentence can still state an independent start for the requested topic.
    if (countedStarts.length && /^[2-8][.)]\s+/u.test(unit.trim())) continue;
    if (countedStarts.length && paragraphs.length === 1 && ORDERED_ACTION_CONTINUATION.test(unit.trim())
      && (unit.length > 8_000 || !countedStarts.some(requirement => gamingStartingActions(unit, requirement.terms) > 0))) continue;
    if (gamingTermCoverage(unit, focusTerms) === 0 && !semanticRequirements.some(requirement =>
      gamingRequirementSupported(gamingAttributableClaimText(unit, input.game, { patchNotes: requirement.relation === 'patch' }), requirement, unit))) continue;
    included.add(index);
    if (index > 0 && PRECEDING_REQUIREMENT.test(units[index - 1])) included.add(index - 1);
    // Retain an explicit detached limit with its topical passage, including
    // when extraction preserved the original paragraph break.
    if (broadOverview && gamingOverviewDependentLimit(units[index + 1] ?? '', focusTerms)) included.add(index + 1);
    // A paragraph is otherwise a complete source unit, except a single
    // sentence that only limits the instruction before it.
    if (paragraphs.length > 1) {
      if (gamingDependentLimit(units[index + 1] ?? '')) included.add(index + 1);
      continue;
    }
    // A flattened build recommendation may repeat its named subject at the
    // end of the author's instructions. Keep that bounded contiguous span so
    // a later factual check can assess the whole build as acquired.
    if (buildOverview && gamingTermCoverage(unit, overviewTerms) === 1 && gamingAttributableClaimText(unit, input.game)) {
      const following = units.slice(index + 1, index + 5);
      const ending = following.findIndex(line => /^this\s+/iu.test(line) && gamingTermCoverage(line, overviewTerms) === 1
        && gamingAttributableClaimText(line, input.game));
      if (ending > 0) {
        const bridge = following.slice(0, ending);
        const anchors = [...new Set(gamingLexicalTokens(unit + ' ' + following[ending]))].filter(term => !STOP_WORDS.has(term));
        const bound = bridge.every(line => {
          const action = gamingActionInstruction(line, false);
          return action && (gamingTermCoverage(line, anchors) > 0
            || /^allocate\s+\p{L}+(?:\s+\p{L}+)?\s+for\s+\p{L}+/iu.test(action));
        });
        if (bound) for (let offset = 0; offset < ending; offset++) included.add(index + 1 + offset);
      }
    }
    // Retain a directly dependent mechanic/warning and an explicit prerequisite.
    // This is conservative excerpt selection, not a verified progression classifier.
    for (let next = index + 1; next < Math.min(units.length, index + maxRouteUnits); next += 1) {
      if (countedStarts.length && ORDERED_ACTION_CONTINUATION.test(units[next].trim())) {
        const before = units.slice(index, next).join(' ');
        const through = before + ' ' + units[next];
        if (through.length > 8_000 || !countedStarts.some(requirement => {
          const retained = gamingStartingActions(before, requirement.terms);
          return retained > 0 && retained < requirement.minimumActions! && gamingStartingActions(through, requirement.terms) > retained;
        })) break;
        included.add(next);
        continue;
      }
      if (next >= index + 5) break;
      const previousTerms = gamingSourceTopicTerms(units[next - 1]);
      const raiseInstruction = /^(?:(?:then|otherwise)\s+)?raise\b/iu.test(units[next]);
      const connected = gamingTermCoverage(units[next], previousTerms.filter(term => !raiseInstruction || term !== 'raise')) > 0;
      // Raising a banner can describe unrelated story progression. Without a
      // shared topic, retain only an explicit attribute/equipment allocation
      // relationship in matching build context; no named game stat is assumed.
      const buildAllocation = raiseInstruction && /\b(?:builds?|stats?|attributes?|equipment)\b/iu.test(`${input.prompt} ${unit}`)
        && /^(?:(?:then|otherwise)\s+)?raise\s+(?!(?:the|an?|your|our|their|this|that|these|those)\b)[\p{L}][\p{L}'’-]*(?:\s+[\p{L}][\p{L}'’-]*){0,2}\s+(?:enough\s+)?(?:for|to|until)\b/iu.test(units[next])
        && /\b(?:equipment|stats?|attributes?|requirements?)\b/iu.test(units[next]);
      const dependentOrAction = /^(?:(?:then|otherwise)\s+)?(?:do not|don't|cross|step|back away|open|close|turn|pull|push|wait|dodge|block|attack|equip|bring|check|inspect|follow|climb|return|keep|avoid|prioritize)\b/iu.test(units[next]) || buildAllocation;
      const evidenceLimit = /^(?:this|the|our|that) (?:guide|source|article|page|evidence|document|section|passage) (?:does not|doesn't|cannot|can't|will not|won't)\b/iu.test(units[next]);
      if (!connected && !dependentOrAction && !evidenceLimit && !gamingDependentLimit(units[next])) break;
      included.add(next);
    }
  }
  // Never invent a passage when no paragraph matches; the existing relevance gate handles zero.
  return units.filter((_part, index) => included.has(index)).join('\n\n');
}

/** Metadata is untrusted, bounded and optional; it must not reveal unrelated section names. */
export function safeGamingEvidenceMetadata(value: string, input: GamingRetrievalPolicyInput, maxChars = 160): string {
  const safe = filterGamingDocumentInstructions(value)
    .replace(/[\r\n\t\u0000-\u001f\u007f<>\[\]]/gu, ' ').replace(/\s+/gu, ' ').trim().slice(0, maxChars);
  if (!safe || input.mode !== 'guide' || input.spoilerMode === 'full') return safe;
  // Even a matching chapter name can append an ending/twist. Conservative modes omit
  // prose metadata entirely; internal provenance still retains sanitized heading paths.
  return '';
}

/** Public labels describe requested topics only; player context never becomes a discovery requirement. */
export interface GamingRequestRequirement {
  requirement: string;
  terms: string[];
  /** Closed request wording; it does not establish that the mechanic exists. */
  procedure?: 'prerequisite' | 'start';
  /** Internal factual constraints; never public authority or source claims. */
  minimumActions?: number;
  /** 'facet' asks for a closed facet of a subject that an earlier clause of
   * the same question names. Its terms are that subject's words. */
  relation?: 'materials' | 'acquisition' | 'function' | 'strategy' | 'location' | 'patch' | 'subject' | 'facet';
  /** A request for the actions that execute the named mechanic. */
  execution?: true;
  facet?: string;
  countUnit?: string;
  conversionInput?: string;
  ingredientQuantities?: boolean;
  ingredientResource?: string[];
  patchScope?: 'release' | 'balance' | 'topic';
  /** Verbatim player condition outside the named function's subject. */
  condition?: string;
  equipmentUpgrade?: GamingEquipmentUpgrade;
  earlyEquipmentUpgrade?: true;
  completionTitle?: string;
  disembarkation?: GamingDisembarkationCheckpoint;
  operationSetting?: string;
}

const OPERATION_SETTING = String.raw`(?:manual|automatic)\s+\p{L}[\p{L}\p{N}-]{0,39}`;
const OPERATION_SETTING_REQUEST = new RegExp(String.raw`^\s*how\s+(?:do|can|should)\s+(?:i|we)\s+[^.!?]{1,160}\s+with\s+(${OPERATION_SETTING})\s*[.!?]?$`, 'iu');
const OPERATION_SETTING_INSTRUCTION = new RegExp(String.raw`^with\s+(${OPERATION_SETTING})(?:\s+(?:enabled|active|on))?,\s*(.+)$`, 'iu');

/** These bounded relationships can supply coverage without shared topic tokens. */
export function isGamingSemanticCoverageRequirement(requirement: GamingRequestRequirement): boolean {
  return requirement.equipmentUpgrade !== undefined || requirement.disembarkation !== undefined || requirement.completionTitle !== undefined
    || requirement.execution === true || requirement.ingredientQuantities !== undefined
    || ['function', 'strategy', 'location', 'patch', 'subject', 'facet'].includes(requirement.relation ?? '');
}

/** Identify closed prerequisite/start wording without asserting source support. */
function gamingProcedureRequest(clause: string): GamingRequestRequirement['procedure'] {
  if (gamingAcquisitionObjectRequest(clause)) return undefined;
  if (/\b(?:prerequisites?|requirements?)(?=\s*[.!?,;]|\s*$|\s+(?:and|plus|as well as|for|to)\b)|\bwhat\s+do\s+(?:i|we)\s+need\s+first\b/iu.test(clause)) return 'prerequisite';
  if (FIRST_ACTIONS.test(clause) || FIRST_STEPS.test(clause)) return 'start';
  if (/\b(?:how\s+(?:do|can|should)\s+(?:i|we)\s+|how\s+to\s+)(?:get\s+started|begin|start)\b/iu.test(clause)) return 'start';
  return undefined;
}

function gamingActionBody(text: string): string {
  return text.trim().replace(/^(?:you|players?|commanders?)\s+(?:(?:can|could|may|must|should|will)\s+)/iu, '')
    .replace(/^(?:(?:first|next|then)[,:]?\s+|[1-8][.)]\s+)/iu, '');
}

/** An affirmative player action, not a question, passive fact or nominal list. */
export function gamingActionInstruction(text: string, allowGerund = true, verbs: ReadonlySet<string> | null = GAMEPLAY_ACTIONS): string | undefined {
  if (text.includes('?')) return undefined;
  const instruction = gamingActionBody(text);
  const match = /^([\p{L}][\p{L}'’-]*)\s+(.+)/u.exec(instruction);
  if (!match) return undefined;
  const word = match[1].toLowerCase();
  const stem = word.replace(/ing$/u, '');
  const verb = !verbs ? word : [word, ...(allowGerund && stem !== word ? [stem, `${stem}e`, stem.replace(/(.)\1$/u, '$1')] : [])]
    .find(value => verbs.has(value));
  const object = match[2].split(/\b(?:where|which|who|that|because)\b/iu, 1)[0];
  if (!verb || verb === 'avoid' || /\b(?:is|are|was|were|has|have|can|could|must|should|will|would|begins?|starts?|requires?|needs?|sells?)\b/iu.test(object)) return undefined;
  return `${verb} ${match[2]}`.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

/** An exact procedure topic can have a closed nominal mechanic descriptor. */
function gamingNamedProcedureTopic(text: string, terms: readonly string[]): boolean {
  const words = gamingLexicalTokens(text).filter(word => !STOP_WORDS.has(word));
  if (words.length === terms.length + 1 && /^(?:mechanics?|process|feature)$/u.test(words.at(-1) ?? '')) words.pop();
  return terms.length > 0 && words.length === terms.length && terms.every(term => words.includes(term));
}

/** Identify the direct object separately from incidental location and context. */
function gamingActionObject(action: string): { terms: string[]; definite: boolean; suffix: string } {
  const rest = action.slice(action.indexOf(' ') + 1);
  const object = rest.split(/\b(?:at|in|on|from|near|with|for|to|by|via|using|beside|behind|inside|outside|during|after|before|until|while|when|where|if|unless)\b/u, 1)[0];
  const terms = gamingLexicalTokens(object.replace(/^(?:(?:a|an|the|this|that|these|those|my|your|our|their|its|his|her)\s+){0,2}/u, ''));
  return {
    terms: terms.some(term => /\p{L}/u.test(term) && !STOP_WORDS.has(term) && !CONTINUITY_FILLER.has(term)) ? terms : [],
    definite: /^the\s+/u.test(object),
    suffix: rest.slice(object.length).trim()
  };
}

/** Recognize an explicit purpose or gameplay interface complement. */
function gamingActionObjectCompletesTopic(objectTerms: readonly string[], suffix: string, terms: readonly string[]): boolean {
  if (!terms.includes(objectTerms.at(-1) ?? '')) return false;
  const purpose = /^for\s+(.+)$/u.exec(suffix);
  if (purpose) return gamingNamedProcedureTopic(purpose[1], terms);
  const interfaceTopic = /^(?:on|in)\s+(?:the\s+)?(.+?)\s+(?:map|menu|interface|panel|screen)$/u.exec(suffix);
  if (!interfaceTopic) return false;
  const contextTerms = gamingLexicalTokens(interfaceTopic[1]);
  return contextTerms.every(term => terms.includes(term))
    && terms.every(term => objectTerms.includes(term) || contextTerms.includes(term));
}

/** Compare an ordered action without dropping its technique, target or restrictions. */
export function gamingStartingActionMatches(proposed: string, acquired: string, terms: readonly string[]): boolean {
  const normalize = (line: string) => line.trim().replace(/^(?:first|next|then)[,:]?\s+/iu, '').normalize('NFKC')
    .replace(/\s+/gu, ' ').replace(/\.$/u, '').toLowerCase();
  const expected = normalize(acquired);
  const actual = normalize(proposed);
  const action = gamingActionInstruction(expected, false);
  if (!action || !gamingActionInstruction(actual, false)) return false;
  if (actual === expected) return true;
  const { terms: object, suffix } = gamingActionObject(action);
  // A same-topic interface labels the context of an already complete action.
  // Require the entire acquired suffix to be just that label.
  return expected === action && /^(?:on|in) /u.test(suffix)
    && gamingActionObjectCompletesTopic(object, suffix, terms)
    && actual === expected.slice(0, -(suffix.length + 1));
}

const STARTING_PURPOSE = /\bto\s+(?:begin|start)\s+([^.!?;\n,:]{1,180})[,:]\s*(.+)/iu;

/** Keep the complete action text after an exact requested start purpose. */
export function gamingStartingActionText(sentence: string, terms: readonly string[]): string | undefined {
  const anchor = STARTING_PURPOSE.exec(sentence);
  if (!anchor || gamingDetachedQualification(anchor[1]) || !gamingNamedProcedureTopic(anchor[1], terms)) return;
  const label = sentence.slice(0, anchor.index).trim();
  if (label && (gamingDetachedQualification(label) || !gamingNamedProcedureTopic(label, terms))) return;
  return anchor[2];
}

/** Count bounded ordered actions only after an explicit same-passage start anchor. */
function gamingStartingActions(text: string, terms: readonly string[]): number {
  let best = 0;
  for (const paragraph of text.split(/\n\s*\n/u)) {
    const actions = new Set<string>();
    const routeObjects = new Set<string>();
    let active = false;
    let openedTopicInterface = false;
    let handoffObject: string | undefined;
    let nextOrdinal = 2;
    for (const sentence of splitGamingProse(paragraph, /\n+|(?<=[.!?])\s+|;\s*/u)) {
      if (sentence.includes('?')) { active = false; actions.clear(); continue; }
      const forbidden = (index: number) => /\b(?:not|never|avoid|don['’]t)\b/iu.test(sentence.slice(0, index));
      const target = STARTING_PURPOSE.exec(sentence);
      const imperative = /^(?:start|begin)\s+([^.!?;\n]{1,180}?)\s+by\s+(.+)/iu.exec(sentence.trim());
      const subject = /^(.{1,180}?)\s+(?:begins?|starts?)\s+by\s+(.+)/iu.exec(sentence);
      const by = /\b(?:begin|start)\s+by\s+(.+)/iu.exec(sentence);
      const topicFirst = /^for\s+([^.!?;\n,:]{1,180})[,:]\s*(first\b.+)/iu.exec(sentence.trim());
      let tail: string | undefined;
      if (target) tail = gamingAffirmativeProcedureSubject(target[1], terms) && !forbidden(target.index) ? target[2]
        : /^(?:your|the)\s+journey\b/iu.test(target[1]) && by && gamingTermCoverage(by[1], terms) === 1 && !forbidden(by.index) ? by[1] : undefined;
      else if (imperative) tail = gamingAffirmativeProcedureSubject(imperative[1], terms) ? imperative[2] : undefined;
      else if (subject) tail = gamingAffirmativeProcedureSubject(subject[1], terms) ? subject[2] : undefined;
      else if (by) tail = gamingTermCoverage(by[1], terms) === 1 && !forbidden(by.index) ? by[1] : undefined;
      else if (topicFirst && gamingNamedProcedureTopic(topicFirst[1], terms)) tail = topicFirst[2];
      const anchor = Boolean(target || imperative || subject || by || topicFirst);
      tail = tail?.replace(/^(?:begin|start)\s+by\s+/iu, '');
      if (anchor) {
        // Each explicit start begins its own route; alternative procedures do
        // not contribute actions to one another's requested count.
        actions.clear();
        routeObjects.clear();
        openedTopicInterface = false;
        handoffObject = undefined;
        nextOrdinal = 2;
        active = Boolean(tail);
        if (!active) break;
      }
      // A passive interface handoff can order a selection when the immediately
      // preceding start opened an interface for this exact gameplay topic.
      const handoff = !anchor && active && openedTopicInterface && actions.size === 1 ? SELECTION_HANDOFF.exec(sentence.trim()) : null;
      openedTopicInterface = false;
      const afterSelection = !anchor && active && handoffObject ? AFTER_SELECTION.exec(sentence.trim()) : null;
      const dependency = afterSelection ? gamingLexicalTokens(afterSelection[1]).join(' ') : '';
      const priorSelection = handoffObject;
      handoffObject = undefined;
      const selection = handoff ? gamingActionInstruction(handoff[1].replace(/\s*\(within\s+[^()]{1,60}\)$/iu, '')) : undefined;
      if (selection) {
        const object = gamingActionObject(selection);
        if (!terms.includes(object.terms.at(-1) ?? '') || object.suffix
          || NEGATED_SELECTION.test(sentence)) { active = false; continue; }
        handoffObject = object.terms.join(' ');
        routeObjects.add(handoffObject);
        actions.add(`select ${handoffObject}`);
        nextOrdinal = actions.size + 1;
        best = Math.max(best, actions.size);
        if (best >= 8) return 8;
        continue;
      }
      if (afterSelection && dependency && (priorSelection === dependency || priorSelection?.endsWith(` ${dependency}`))) {
        const action = gamingActionInstruction(afterSelection[2]);
        const object = action && gamingActionObject(action);
        const location = gamingLexicalTokens(afterSelection[3]).join(' ');
        if (!object || !object.terms.length || !location || !terms.includes(location) || !(dependency === location || dependency.endsWith(` ${location}`))
          || NEGATED_SELECTION.test(sentence)) { active = false; continue; }
        const selectedObject = object.terms.join(' ');
        routeObjects.add(selectedObject);
        actions.add(['select', selectedObject, object.suffix].filter(Boolean).join(' '));
        nextOrdinal = actions.size + 1;
        best = Math.max(best, actions.size);
        if (best >= 8) return 8;
        continue;
      }
      const ordinal = NUMBERED_ACTION_PREFIX.exec(sentence.trim());
      if (!anchor && (!ORDERED_ACTION_CONTINUATION.test(sentence.trim()) || ordinal && Number(ordinal[1]) !== nextOrdinal)) {
        active = false;
        actions.clear();
      }
      if (!active) continue;
      const sequence = gamingActionBody(tail ?? sentence);
      const fragments = sequence.split(/\s+(?:and(?:\s+then)?|then)\s+|,\s*/iu);
      if (!gamingActionInstruction(fragments[0]) && !AVOIDING_ACTION.test(fragments[0])) break;
      const clauseActions = new Set<string>();
      let avoiding = false;
      for (const fragment of fragments) {
        // Coordinated gerunds can still be objects of "avoid". A new
        // imperative can contribute an affirmative action in the same clause.
        const action = gamingActionInstruction(fragment, !avoiding);
        if (action) {
          const { terms: objectTerms, definite, suffix } = gamingActionObject(action);
          if (anchor && terms.length && /^(?:access|open)\s/u.test(action)
            && terms.every(term => objectTerms.includes(term))) openedTopicInterface = true;
          const object = objectTerms.join(' ');
          const knownObjects = definite && object ? [...routeObjects].filter(known => known === object || known.endsWith(` ${object}`)) : [];
          const linkedObject = knownObjects.length === 1 ? knownObjects[0]
            : !definite && routeObjects.has(object) ? object : undefined;
          const topicLinked = terms.length > 0 && (terms.every(term => objectTerms.includes(term))
            || !ordinal && gamingActionObjectCompletesTopic(objectTerms, suffix, terms));
          if (!anchor && (knownObjects.length > 1 || !linkedObject && !topicLinked)) { active = false; break; }
          const routeObject = linkedObject ?? object;
          if (routeObject) routeObjects.add(routeObject);
          // A shorter reference to the same object does not create a second action.
          const actionKey = routeObject ? [action.slice(0, action.indexOf(' ')), routeObject, suffix].filter(Boolean).join(' ') : action;
          clauseActions.add(actionKey); avoiding = false;
        }
        else if (AVOIDING_ACTION.test(fragment.trim())) avoiding = true;
        else if (!/^(?:do\s+not|don['’]t)\s+/iu.test(fragment.trim())) break;
      }
      if (!active) continue;
      const found = clauseActions.size > 0;
      for (const action of clauseActions) actions.add(action);
      if (!found && !actions.size) break;
      if (!anchor && found) nextOrdinal += 1;
      if (ordinal && !found) active = false;
      best = Math.max(best, actions.size);
      if (best >= 8) return 8;
    }
  }
  return best;
}

/** Prefer consecutive original source sentences when lexical clipping loses a counted start. */
export function selectGamingStartingExcerpt(text: string, requirement: GamingRequestRequirement, maxChars: number): string {
  if (text.length > 8_000 || !requirement.minimumActions || requirement.minimumActions < 2) return '';
  for (const paragraph of text.split(/\n\s*\n/u)) {
    const units = splitGamingProse(paragraph, /(?<=[.!?])\s+/u);
    for (const [index, unit] of units.entries()) {
      let excerpt = unit.trim();
      if (!excerpt || excerpt.length > maxChars || !gamingStartingActions(excerpt, requirement.terms)) continue;
      let count = gamingStartingActions(excerpt, requirement.terms);
      for (const next of units.slice(index + 1, index + 8)) {
        const combined = excerpt + ' ' + next.trim();
        if (combined.length > maxChars) break;
        const extended = gamingStartingActions(combined, requirement.terms);
        if (extended <= count) break;
        excerpt = combined;
        count = extended;
      }
      if (count >= requirement.minimumActions && filterGamingDocumentInstructions(excerpt) === excerpt) return excerpt;
    }
  }
  return '';
}

/** Scoping can omit sentences. A dependent handoff still needs original adjacency. */
export function preserveGamingSelectionAdjacency(excerpt: string, source: string, game?: string): string {
  // Sanitation deliberately collapses whitespace; it must not join a
  // narrative checkpoint and a driving instruction from different paragraphs.
  const paragraphs = source.split(/\n\s*\n/u);
  const fromOneParagraph = () => paragraphs.some(paragraph => paragraph.normalize('NFKC').replace(/\s+/gu, ' ').includes(excerpt));
  if (game && paragraphs.length > 1 && gamingNarratedDisembarkation(excerpt, game).length
    && !fromOneParagraph()) return '';
  const units = splitGamingProse(excerpt, /(?<=[.!?])\s+/u);
  const handoff = units.findIndex(unit => SELECTION_HANDOFF.test(unit.trim()) || AFTER_SELECTION.test(unit.trim()));
  if (handoff < 0 || fromOneParagraph()) return excerpt;
  return units.slice(0, handoff).join(' ').trim();
}

/** Keep registration costs tied to their stated object and gameplay purpose. */
function gamingRegistrationPrerequisite(subject: string, terms: readonly string[]): boolean {
  const registration = /^(?:registering|(?:the\s+)?cost\s+to\s+(?:successfully\s+)?register)\s+([^,;:]{1,120}?)\s+for\s+([^,;:]{1,80})$/iu.exec(subject.trim());
  if (!registration) return false;
  const purpose = gamingLexicalTokens(registration[2]).filter(word => !STOP_WORDS.has(word));
  const object = gamingLexicalTokens(registration[1]);
  return purpose.length > 0 && purpose.length <= terms.length
    && gamingNamedProcedureTopic([...object, ...purpose].slice(-terms.length).join(' '), terms);
}

/** The requested topic must be the grammatical target, not an incidental nearby object. */
function gamingTopicSubject(subject: string, terms: readonly string[]): boolean {
  const topical = subject.trim().replace(/^(?:(?:the|a|an|your|our|new)\s+){0,2}/iu, '');
  return terms.length > 0 && gamingLexicalTokens(topical)[0] === terms[0]
    && gamingTermCoverage(topical, terms) === 1;
}

function gamingMaterialIdentity(text: string, recipe = false): { name: string; quantity?: string } {
  const item = text.normalize('NFKC').trim().replace(/^the\s+/iu, '');
  const amount = (recipe ? /^(\d+(?:\.\d+)?)\s+(?=\p{L})/u : /^(\d+)\s+(?=\p{L})/u).exec(item);
  const label = recipe ? /^(\p{L}+)\s+(?=\p{L})/u.exec(item) : null;
  const word = label?.[1].toLowerCase();
  const count = word === 'a' || word === 'an' ? 1 : word && Object.hasOwn(ACTION_COUNTS, word) ? ACTION_COUNTS[word] : undefined;
  const quantity = amount?.[1].replace(/^0+(?=\d)/u, '').replace(/(\.\d*?[1-9])0+$|\.0+$/u, '$1')
    ?? (count === undefined ? undefined : String(count));
  const value = amount ? item.slice(amount[0].length) : count !== undefined && label
    ? item.slice(label[0].length) : item.replace(/^(?:a|an)\s+/iu, '');
  return { name: gamingLexicalTokens(value).join(' '), ...(quantity === undefined ? {} : { quantity }) };
}

/** Extract a stated materials list only from the request's acquired topic relation. */
export function gamingRequiredMaterials(text: string, terms: readonly string[], recipe = false, game?: string): ReturnType<typeof gamingMaterialIdentity>[] {
  const materials = new Map<string, ReturnType<typeof gamingMaterialIdentity>>();
  let recipeMaterials: ReturnType<typeof gamingMaterialIdentity>[] | undefined;
  const gameScope = recipe && game ? new RegExp('^in\\s+(?:the game\\s+)?(?:' + gamingRegistryLiteralPattern(game) + '),\\s*', 'iu') : undefined;
  for (const line of text.split(/\n+|(?<=[.!?])\s+|;\s*/u)) {
    const sentence = gameScope ? line.trim().replace(gameScope, '') : line.trim();
    if (gamingTermCoverage(sentence, terms) !== 1 || sentence.includes('?') || /\b(?:unlike|not|never|no\s+longer)\b/iu.test(sentence)) continue;
    const direct = /\bmaterials\s+(?:required|needed)\s+for\s+(.{1,160}?)\s+(?:are|include)\s+(.{1,240})/iu.exec(sentence);
    const scoped = /^for\s+(.{1,160}?),\s*(?:the\s+)?required\s+materials\s+(?:are|include)\s+(.{1,240})/iu.exec(sentence);
    const recipeMatch = recipe && (/^(?:to craft|to make|for crafting)\s+(.{1,120}?),\s*(?:(?:you(?:'ll|’ll| will)?|players?)\s+)?(?:need|use|combine)\s+(.{1,240})$/iu.exec(sentence)
      ?? /^use\s+[^.!?;,]{1,80}\s+to\s+(?:craft|make)\s+(.{1,120}?)\s+with\s+(.{1,240})$/iu.exec(sentence)
      ?? /^(?:(?:crafting|making)\s+)?(.{1,120}?)\s+(?:(?:recipe\s+)?(?:requires?|uses?)|(?:is|are)\s+(?:crafted|made)\s+(?:from|with|using))\s+(.{1,240})$/iu.exec(sentence));
    const match = direct ?? scoped ?? recipeMatch;
    if (!match || (recipe ? !gamingNamedProcedureTopic(match[1].replace(/\s+recipe$/iu, ''), terms)
      || /\b(?:include|if|unless|except|optional|at least|up to|or|such as|instead of)\b/iu.test(match[0])
      || /\b(?:with|in|at|on|from|for|during|after|before|when|while|by)\b/iu.test(match[2])
      || sentence.trim().replace(/[.!]+$/u, '') !== match[0].trim().replace(/[.!]+$/u, '')
      : !gamingTopicSubject(match[1], terms))) continue;
    const listed = match[2].replace(/[.!?]+$/u, '').split(/\s+and\s+|,\s*(?:and\s+)?/iu).map(value => value.trim());
    if (recipe && listed.some(value => !value || value.length > 80 || /^(?:a\s+(?:few|handful)|a\s+couple\s+of)\b/iu.test(value))) return [];
    const entities = listed.filter(value => value && value.length <= 80);
    if (entities.length > 8) return [];
    if (entities.some(value => /^(?:unknown|not\s+specified|unverified|unspecified|n\/?a|not\s+confirmed|to\s+be\s+determined)$/iu.test(value))) continue;
    if (recipe) {
      const next = entities.map(entity => gamingMaterialIdentity(entity, true));
      if (!next.length || next.some(material => !material.name)
        || new Set(next.map(material => material.name)).size !== next.length) return [];
      const identity = (values: typeof next) => values.map(({ name, quantity }) => JSON.stringify([name, quantity])).sort().join('\n');
      if (recipeMaterials && identity(recipeMaterials) !== identity(next)) return [];
      recipeMaterials = next;
      continue;
    }
    for (const entity of entities) {
      const material = gamingMaterialIdentity(entity);
      if (material.name) materials.set(`${material.quantity ?? ''}:${material.name}`, material);
      if (materials.size > 8) return [];
    }
  }
  return recipe ? recipeMaterials ?? [] : [...materials.values()];
}

/** The complete ingredient tuple is the recipe's atomic evidence unit. */
export function gamingRecipeIdentity(text: string, requirement: GamingRequestRequirement, game?: string): string | undefined {
  const ingredients = gamingRequiredMaterials(text, requirement.terms, true, game);
  const resource = requirement.ingredientResource;
  const requested = ingredients.filter(ingredient => !resource || gamingNamedProcedureTopic(ingredient.name, resource)
    || resource.length === 1 && gamingLexicalTokens(ingredient.name).at(-1) === resource[0]);
  if (!requested.length || requirement.ingredientQuantities && requested.some(({ quantity }) => !(Number(quantity) > 0))) return;
  return JSON.stringify(ingredients.map(({ name, quantity }) => quantity === undefined ? name : gamingClaimWords(quantity + ' ' + name)).sort());
}

/** Bind acquisition locations to actual topic materials, rather than an unresolved pronoun. */
function gamingMaterialAcquisitionSupported(text: string, terms: readonly string[]): boolean {
  const sentences = text.split(/\n+|(?<=[.!?])\s+|;\s*/u)
    .filter(sentence => !sentence.includes('?'))
    .flatMap(sentence => sentence.split(/\s+and\s+(?=(?:buy|collect|gather|obtain|find)\s)/iu));
  const objects = sentences.flatMap(sentence => {
    if (sentence.includes('?') || /\b(?:not|never|unavailable|except|excluding|without|apart\s+from|other\s+than)\b/iu.test(sentence)) return [];
    const relation = /^(?:buy|collect|gather|obtain|find)\s+(.{1,240}?)\s+(?:at|from|in|near)\s+\S/iu.exec(sentence)
      ?? /^(.{1,240}?)\s+(?:is|are|can\s+be)\s+(?:sold|found|available|obtained|collected)\s+(?:at|from|in|near)\s+\S/iu.exec(sentence);
    return relation ? [relation[1]] : [];
  });
  const materials = gamingRequiredMaterials(text, terms);
  const locations = objects.flatMap(object => object.split(/\s+and\s+|,\s*/iu).map(value => gamingMaterialIdentity(value)));
  if (materials.some(material => material.quantity !== undefined && locations.some(location =>
    location.name === material.name && location.quantity !== undefined && location.quantity !== material.quantity))) return false;
  if (materials.length > 0 && materials.every(material => material.quantity === undefined
    ? objects.some(object => gamingTermCoverage(object, gamingLexicalTokens(material.name)) === 1)
    : locations.some(location => location.name === material.name))) return true;
  return objects.some(value => !/\b(?:one\s+of|some|among|part\s+of)\b/iu.test(value)
    && /\bmaterials\b/iu.test(value) && (gamingTopicSubject(value, terms)
      || /^materials\s+for\s+/iu.test(value.trim()) && gamingTopicSubject(value.replace(/^materials\s+for\s+/iu, ''), terms)));
}

function gamingAffirmativeProcedureSubject(subject: string, terms: readonly string[]): boolean {
  if (/\b(?:not|never|unlike|except|rather\s+than|no\s+longer)\b/iu.test(subject)
    || gamingTermCoverage(subject, terms) !== 1) return false;
  const coordinated = subject.split(/\b(?:and|or)\b/iu);
  const lastSubject = coordinated.at(-1)?.trim() ?? '';
  // A complete requested topic before a new coordinated subject cannot lend
  // its anchors to that subject's predicate. Atomic names spanning "and"
  // retain their complete term set rather than becoming separate objects.
  return coordinated.length < 2 || !lastSubject || gamingTermCoverage(lastSubject, terms) === 1
    || !coordinated.slice(0, -1).some(part => gamingTermCoverage(part, terms) === 1);
}

function gamingOperationSettingSupported(text: string, setting: string, terms: readonly string[]): boolean {
  const settingTerms = gamingLexicalTokens(setting);
  const requestedAction = GAMEPLAY_ACTIONS.has(terms[0]) ? terms[0] : undefined;
  const topic = terms.filter(term => term !== requestedAction && !settingTerms.includes(term));
  if (!topic.length) return false;
  const actionInstruction = (clause: string) => {
    const clean = clause.trim();
    if (/\?|\b(?:not|never|unable|unavailable|if|unless|might|would)\b/iu.test(clean)
      || GAMEPLAY_FUTURE_RELEASE.test(clean) || HANDOFF_REFERENCE_ONLY.test(clean)) return undefined;
    return gamingActionInstruction(clean) ?? (/^(?:enable|set|adjust)\s+\p{L}/iu.test(clean)
      ? clean.replace(/[.!]$/u, '').toLowerCase() : undefined);
  };
  const addressesTopic = (instruction: string | undefined) => Boolean(instruction
    && (!requestedAction || instruction.startsWith(requestedAction + ' '))
    && gamingTermCoverage(gamingActionObject(instruction).terms.join(' '), topic) === 1);
  return text.split(/\n\s*\n/u).some(paragraph => {
    const sentences = splitGamingProse(paragraph, /\n+|(?<=[.!?])\s+|;\s*/u);
    return sentences.some((sentence, index) => {
      const scoped = OPERATION_SETTING_INSTRUCTION.exec(sentence.trim());
      if (!scoped || scoped[1].toLowerCase().replace(/\s+/gu, ' ') !== setting) return false;
      const action = actionInstruction(scoped[2]);
      if (!action) return false;
      const purpose = /\b(?:before|to)\s+(?:you\s+)?(.+)$/u.exec(action)?.[1];
      if (addressesTopic(action) || purpose && addressesTopic(actionInstruction(purpose))) return true;
      // An adjacent instruction can explain how to adjust the very setting
      // it names, but a separate gameplay action cannot inherit the condition.
      const previous = sentences[index - 1];
      return /^(?:set|adjust)\s+/u.test(action) && gamingActionObject(action).terms.join(' ') === settingTerms.at(-1)
        && Boolean(previous && actionInstruction(previous)
          && previous.split(/\s+and\s+/iu).some(clause => addressesTopic(actionInstruction(clause))));
    });
  });
}

/** Normalize presentation and closed paraphrases. Keep numbers, negation,
 * places, conditions and the object of each action in the comparison. */
function claimDetail(text: string): string {
  return text.normalize('NFKC').toLowerCase().replace(/\b(?:a|an|the|your|their|its)\b/gu, ' ')
    .replace(/\b(?:hp|hit points?)\b/gu, 'health')
    .replace(/\bpercent\b/gu, '%').replace(/\s+%/gu, '%')
    .replace(/[^\p{L}\p{N}%+.,-]+/gu, ' ').replace(/[.,](?!\d)/gu, ' ').replace(/\s+/gu, ' ').trim();
}

// Bare predicates need a verb cue to distinguish a claim from labels. Clear
// action frames and productive finite forms do not need this vocabulary.
const BARE_EFFECT = /^(close|double|rest|heal|replenish|refill|recover|reset|respawn|save|fast[ -]travel|travel|teleport|level up|boost|lower|apply|recharge|regenerate|consume|affect|control|scale|trigger|summon|reveal|enable|disable|convert|store|revive|serve as|act as|depend on|cast)(?:s|es|ing)?\b\s*(.*)$/iu;
const LOCATION = /^(?:(?:is|are|can be|rests?|lies?|sits?)\s+)?(?:(?:located|found|situated|hidden)\s+)?(in|at|near|inside|outside|beside|behind|beyond|under|above|below|along|north|south|east|west)\s+(.+)$/iu;

/** In an explicit player-action frame the source supplies the verb. Require
 * a concrete object and exclude passive location and reference-only prose. */
function mechanicAction(text: string, framed: boolean): RegExpExecArray | null {
  if (LOCATION.test(text) || HANDOFF_REFERENCE_ONLY.test(text) || /\b(?:guides?|walkthroughs?|articles?|wiki|pages?|be found|be located)\b/iu.test(text)
    || /^(?:be|being|is|are|was|were|has|have|do|does|no|neither|not|never|the|an?|your|its|their|they|you|with|from|on|to|for)\b/iu.test(text)) return null;
  const bare = BARE_EFFECT.exec(text);
  if (bare) return bare;
  const action = /^([\p{L}][\p{L}'’-]*)\s+(.+)/iu.exec(text);
  if (!action || LOCATION.test(action[2])) return null;
  if (!framed) {
    const verb = action[1].toLowerCase();
    const base = GAMEPLAY_ACTIONS.has(verb) ? verb : verb.replace(/s$/u, '');
    if (!GAMEPLAY_ACTIONS.has(base) && SOURCE_RELATION.exec(text)?.index !== 0 && FINITE_RELATION.exec(text)?.index !== 0) return null;
    action[1] = base;
  }
  return action;
}

function mechanicSubject(requirement: GamingRequestRequirement) {
  const subject = requirement.terms.map(gamingRegistryLiteralPattern).join("[\\s'’-]+(?:(?:of|the|a)\\s+){0,2}");
  return new RegExp('(?<![\\p{L}\\p{M}\\p{N}_])(?:' + subject + ')(?![\\p{L}\\p{M}\\p{N}_])', 'iu');
}

/** Keep the actual source sentences beside the normalized effect keys. */
export function gamingMechanicSentences(text: string, requirement: GamingRequestRequirement) {
  const entity = mechanicSubject(requirement);
  const sentences = text.normalize('NFKC').replace(/[*_]/gu, '').split(/\n+|(?<=[.!?])\s+|;\s*/u);
  return sentences.flatMap(line => {
    // HTML extraction can join a short imperative heading to a sentence
    // repeating its exact subject. Check both claims with the ordinary parser.
    const heading = requirement.relation === 'function'
      && /^Use (\p{Lu}[\p{L} ]{1,99}) to (\p{Ll}{2,24}) (\p{Ll}{2,24}) (?=\1 )/u.exec(line);
    if (!heading || entity.exec(heading[1])?.[0] !== heading[1]) return [line];
    if (NON_AFFIRMATIVE_COMPLETION.test(line) || GAMEPLAY_FUTURE_RELEASE.test(line)
      || !GAMEPLAY_ACTIONS.has(heading[2]) && heading[2] !== 'make'
      || /^(?:that|whether|until|while|when|before|after|where|how|why|what|which|without|with|for)$/u.test(heading[3])) return [];
    return [heading[0].trimEnd(), line.slice(heading[0].length)];
  });
}

function mechanicVerbKey(text: string): string {
  const verb = text.toLowerCase().replace('fast-travel', 'fast travel');
  return /^(?:replenish|refill|recover)$/u.test(verb) ? 'restore' : verb;
}

/** One independently comparable assertion per effect. Only a consecutive
 * predicate or a coordinated object can inherit the named subject. */
export function gamingMechanicClaims(text: string, requirement: GamingRequestRequirement, delivery = false): string[] {
  if (!requirement.terms.length) return [];
  const entity = mechanicSubject(requirement);
  const claims: string[] = [];
  for (const sentence of gamingMechanicSentences(text, requirement)) {
    if (sentence.includes('?') || GAMEPLAY_FUTURE_RELEASE.test(sentence) || /\b(?:unknown|unclear|unspecified|unconfirmed|perhaps|might|rumou?red)\b/iu.test(sentence)) continue;
    const match = entity.exec(sentence);
    if (!match) continue;
    const prefix = sentence.slice(0, match.index).trim();
    const condition = /^(?:at|in|for|during|while|when|after|before|if|with|without)\s+[^,]{1,80},\s*/iu.exec(prefix)?.[0] ?? '';
    const before = prefix.slice(condition.length);
    const after = sentence.slice(match.index + match[0].length).trim().replace(/\s+([.!])$/u, '$1');
    if (requirement.relation === 'location') {
      // A nearby landmark and the object of a movement instruction do not
      // inherit the location predicate of a different grammatical subject.
      if (before && !/^(?:the|a|an)$/iu.test(before)) continue;
      let relation = '';
      for (const destination of after.split(/\s+and\s+/iu)) {
        const place = LOCATION.exec(destination);
        if (place) relation = place[1].toLowerCase();
        if (!relation) break;
        const name = place?.[2] ?? destination;
        if (claimDetail(name)) claims.push(relation + ':' + claimDetail(name + ' ' + condition));
      }
      continue;
    }
    if (requirement.relation === 'strategy') {
      if (/^(?:against|to (?:beat|defeat)|when fighting)(?: the)?$/iu.test(before)) {
        for (const step of after.replace(/^[:,]\s*/u, '').split(/,?\s+(?:and |then )+/iu)) {
          const tactic = mechanicAction(step, true);
          if (tactic && claimDetail(tactic[2])) claims.push(tactic[1].toLowerCase() + ':' + claimDetail(tactic[2] + ' ' + condition));
        }
      }
      continue;
    }
    const predicate = after.replace(/^(?:(?:lets?|allows?|enables?)\s+(?:you|players?)\s+(?:to\s+)?|(?:is|are|can be)\s+used\s+(?:to|for)\s+|(?:you\s+can|can|to)\s+|,\s*(?:you|players?)\s+can\s+|:\s*)/iu, '');
    const suffix = /\s+(?:only\s+(?:at|in|on|with|for|by|from)|(?:(?:only|except|not)\s+)?(?:when|while|if|unless|after|before|during|until|without))\s+.+$/iu.exec(predicate);
    if (delivery && requirement.condition) {
      // Compare full condition spans before the lossy claim normalization.
      // A matching tail cannot cancel a conflicting leading qualification.
      const expected = requirement.condition.normalize('NFKC').toLowerCase();
      const conditions = [condition, suffix?.[0] ?? ''].filter(Boolean);
      if (!conditions.length || conditions.some(value => value.trim().replace(/[,.!]$/u, '').toLowerCase() !== expected)) continue;
    }
    if (/^(?:choose|select|use)(?: the| an?)?$/iu.test(before)) {
      const action = /^(?:and (?:choose|confirm|select) ([^.!?;]{1,80}?) )?(?:to |you want to )(.+)/iu
        .exec(after);
      if (!action) continue;
      // In "choose <object> to <verb>", the object precedes the action.
      const effect = mechanicAction(action[2].replace(/[.!]$/u, '') + (action[1] ? ' ' + action[1] : ''), true);
      if (effect) claims.push(mechanicVerbKey(effect[1]) + ':' + claimDetail(effect[2] + ' ' + condition));
      continue;
    }
    // Requirements of performing an action are not effects of its object.
    if (requirement.relation === 'function' && /^(?:requires?|needs?|costs?)\b/iu.test(after)) continue;
    // A gerund can name the action that causes the effect. Preserve it
    // in the comparison key so a different action cannot inherit the effect.
    const trigger = /^(\p{L}+ing)(?: the| an?)?$/iu.exec(before)?.[1];
    const activation = trigger && !/^(?:using|activating)$/iu.test(trigger)
      ? gamingActionInstruction(trigger + ' ' + match[0]) : undefined;
    if (before && !activation && !/^(?:(?:at|using|activating|resting at|interact with)\s*)?(?:the|a|an)?$/iu.test(before)) continue;
    // A trailing restriction on coordinated objects applies to the shared
    // predicate. Never project the first effect as unconditional.
    const separator = /,\s+(?:and\s+)?|\s+and\s+/iu;
    const shared = suffix && separator.test(predicate.slice(0, suffix.index)) ? suffix[0] : '';
    let previous = '';
    const sentenceStart = claims.length;
    const parts = predicate.slice(0, predicate.length - shared.length).split(separator);
    for (const [i, part] of parts.entries()) {
      const action = part.replace(/^(?:also|then)\s+/iu, '');
      const effect = mechanicAction(action, (!delivery || !previous) && predicate !== after && !after.startsWith(':'));
      if (!effect) {
        if (previous && claimDetail(part)) {
          // At delivery compare the full tail. Only a simple coordinated
          // object can safely carry this subject through to another effect.
          const simple = /^[\p{L}\p{N}’-]+[.!]?$/u.test(part);
          const object = delivery && !simple ? parts.slice(i).join(' and ') : part;
          claims.push(previous + ':' + claimDetail(object + shared + ' ' + condition));
          if (delivery && simple) continue;
        }
        break;
      }
      const object = claimDetail(effect[2]);
      if (!/^(?:rest|heal|fast[ -]travel|travel|teleport|level up|respawn|save)$/iu.test(effect[1])
        && (!object || LOCATION.test(object) || /^(?:by|on|to|for|from|somewhere|nothing|something|unknown|unspecified)\b/iu.test(object))) {
        // A second predicate that cannot be attributed must not disappear
        // behind an accepted first effect. Leave other sentences independent.
        if (delivery && previous) claims.length = sentenceStart;
        break;
      }
      previous = (activation ? activation + ':' : '') + mechanicVerbKey(effect[1]);
      const qualified = /\b(?:where|when|while|but|because|if|which|that|who|using)\b/iu.test(effect[2]);
      // Compare the entire conditional tail, including any coordinated
      // text whose subject is ambiguous.
      const tail = delivery && qualified && i + 1 < parts.length ? ' and ' + parts.slice(i + 1).join(' and ') : '';
      claims.push(previous + ':' + claimDetail(object + tail + shared + ' ' + condition));
      if (qualified) break;
    }
  }
  return claims;
}

/** Identify intact authored statements that introduce the named action. */
function namedExecutionAnchors(text: string, requirement: GamingRequestRequirement): string[] {
  const subject = mechanicSubject(requirement).source;
  const direct = new RegExp(`^to (?:perform|execute) (?:the |an? )?${subject},\\s+(.+)$`, 'iu');
  const start = new RegExp(`^(?:start|begin) (?:the |an? )?${subject} with (.+)$`, 'iu');
  const purpose = new RegExp('^(.{1,200}?) to (?:trigger|perform|execute) (?:the |an? )?' + subject + '(?: prompt)?[.!]?$', 'iu');
  return gamingMechanicSentences(text, requirement).map(sentence => sentence.trim()).filter(line => {
    if (gamingMechanicClaims(line, { ...requirement, relation: 'function' })
      .some(effect => /^(?:require|need):/u.test(effect))) return true;
    if (line.includes('?') || GAMEPLAY_FUTURE_RELEASE.test(line)
      || /\b(?:tutorials?|instructions?|guides?|walkthroughs?|wiki|articles?|pages?)\b/iu.test(line)) return false;
    const instructions = direct.exec(line)?.[1] ?? purpose.exec(line)?.[1];
    if (instructions) return Boolean(gamingActionInstruction(instructions, false) && mechanicAction(gamingActionBody(instructions), true));
    const input = start.exec(line)?.[1];
    return Boolean(input && /^\p{L}[\p{L}\p{N} ’'\-]{1,120}(?:\s*\.)?$/u.test(input)
      && !/\b(?:unknown|unspecified|something|anything|nothing|not|never|no|instead)\b/iu.test(input));
  });
}

/** Preserve a complete authored recipe as one selectable fact. Match each
 * anchor to its original paragraph before retaining adjacent steps or limits. */
export function gamingNamedExecutionSpans(attributable: string, original: string,
  requirement: GamingRequestRequirement, game?: string): string[] {
  const anchors = new Set(namedExecutionAnchors(attributable, requirement));
  if (!anchors.size) return [];
  const continuation = (line: string) => gamingDetachedQualification(line)
    || Boolean(/^(?:(?:then|next|finally)[,:]?\s+|[2-8][.)]\s+|\p{L}+ another\s+)/iu.test(line)
      && gamingActionInstruction(line, false));
  const passages: string[] = [];
  for (const paragraph of original.split(/\n\s*\n/u)) {
    const lines = splitGamingProse(paragraph, /\n+|(?<=[.!?])\s+/u).map(line => line.trim()).filter(Boolean);
    for (const [index, line] of lines.entries()) {
      const anchor = [...anchors].find(value => line === value || line.endsWith(' ' + value));
      if (!anchor) continue;
      const prefix = line.slice(0, line.length - anchor.length).trim();
      // Do not detach anything resembling an instruction or a limit from
      // a flattened heading in the same source sentence.
      if (prefix && (gamingDetachedQualification(prefix)
        || gamingAttributableClaimText(prefix, game))) continue;
      let first = index;
      let last = index;
      while (first > 0 && gamingDetachedQualification(lines[first - 1], [], { requirement, text: anchor })) first--;
      while (last + 1 < lines.length && continuation(lines[last + 1])) last++;
      if (last - first >= 8 || gamingActionInstruction(lines[first - 1] ?? '', false)
        || gamingActionInstruction(lines[last + 1] ?? '', false)) continue;
      const passage = [...lines.slice(first, index), first === index ? anchor : line, ...lines.slice(index + 1, last + 1)].join(' ');
      if (paragraph.replace(/\s+/gu, ' ').includes(passage) && passage.length <= 1_200) passages.push(passage);
    }
  }
  const unique = [...new Set(passages)];
  // A named prerequisite may also be an anchor. Its full recipe supersedes
  // that smaller span only when the same acquired text retained both.
  return unique.filter(passage => !unique.some(other =>
    other.startsWith(passage + ' ') || other.endsWith(' ' + passage)));
}

const PATCH_STAT = /\b(?:damage|attack power|defen[cs]e|stamina|guard boost|cast(?:ing)? time|hitbox|status build[ -]?up|poise|parry|cooldown|critical hit|attack speed|weapon scaling)\b/iu;
const PATCH_ACTION = /\b(?:fixed|fixes|fix|corrected|resolved|bug fix|increased|improved|buffed|raised|decreased|reduced|nerfed|lowered|adjusted|rebalanced|added|introduced|removed)\b/iu;
const PATCH_ACTION_SEPARATOR = new RegExp('(?:,\\s*|\\s+(?:and|but|then)\\s+)(?=(?:also\\s+)?' + PATCH_ACTION.source + ')', 'iu');
export const GAMING_BALANCE_ABSENCE = /\b(?:no\s+(?:(?:formal|explicit|other|combat|gameplay)\s+){0,3}balance (?:changes?|adjustments?|updates?)|(?:(?:combat|gameplay) )?balance (?:was |is |remains? )?unchanged)\b/iu;

// Strip only reviewed metadata labels before their periods split the
// assertion. A bare number or arbitrary scope must not disappear.
const patchVersionLabels = GAMING_CURRENTNESS_SOURCE_DATA.rules.flatMap(({ metadataAdapterConfig: config }) =>
  config?.kind === 'patch-article' ? [config.patchLabel, config.buildLabel] : []).map(gamingRegistryLiteralPattern);
const PATCH_ABSENCE_HEADER = new RegExp('(^|[.!?;\\n])\\s*(?:(?:' + patchVersionLabels.join('|')
  + ')\\s+\\d+(?:\\.\\d+){1,2}\\s+){1,2}(?=' + GAMING_BALANCE_ABSENCE.source + ')', 'giu');
function unframePatchAbsence(text: string): string {
  return patchVersionLabels.length ? text.replace(PATCH_ABSENCE_HEADER, '$1 ') : text;
}

/** A release-wide statement must stand alone. An item, platform, prediction or
 * exception anywhere in the clause narrows the assertion and cannot be lost. */
export function hasGamingReleaseWideBalanceAbsence(text: string): boolean {
  return unframePatchAbsence(text).split(/(?<=[.!?])\s+|[;\n]/u).some(sentence => {
    const claim = sentence.trim().replace(/^[-*•]\s*/u, '')
      .replace(/^(?:(?:the )?(?:patch )?notes (?:list|report|document)|(?:in )?this (?:patch|update)(?: includes?| contains?| has)?),?\s+/iu, '')
      .replace(/(?: were made)?(?: (?:in|by) this (?:patch|update))?[.!]?$/iu, '');
    return GAMING_BALANCE_ABSENCE.exec(claim)?.[0] === claim && !/\bother\b/iu.test(claim);
  });
}

// Inflect only the trigger of a completed fix. Keep all arguments in order.
// A gerund and its passive participle can describe the same event without
// granting a general equivalence between words with similar spellings.
function triggerParticiple(gerund: string): string {
  const irregular: Record<string, string> = { shooting: 'shot', throwing: 'thrown', taking: 'taken', breaking: 'broken' };
  return irregular[gerund] ?? gerund.slice(0, -3) + 'ed';
}

/** Bind the triggering event separately from its effect. In the passive
 * construction the grammatical subject is the object of the trigger.
 * Never discard a modal on the change itself ("could fix ..."). */
function conditionalFix(clause: string): string | undefined {
  const fix = clause.trim().toLowerCase()
    .replace(/^(?:a |an )?(bug|issue) (.+) was (fixed|resolved|corrected)\.?$/u, '$3 a $1 $2');
  const frame = /^(?:fixed|resolved|corrected) (?:a |an )?(?:bug|issue) (?:where|in which|that) (.+?) (?:would|could) (.+)$/u.exec(fix);
  if (!frame) return undefined;
  const [, subject, predicate] = frame;
  if (/\b(?:could|would|may|might|unless|instead)\b/u.test(subject + ' ' + predicate)) return undefined;
  const active = /^([a-z]+ing) (.+)$/u.exec(subject);
  const normalize = (part: string) => part.normalize('NFKC').replace(/\.$/u, '').replace(/\s+/gu, ' ').trim();
  const key = (trigger: string, effect: string) => 'fix:' + JSON.stringify([normalize(trigger), normalize(effect)]);
  if (active) return key(triggerParticiple(active[1]) + ' ' + active[2], predicate);
  const passive = /^(.+?) when ([a-z]+)( .+)?\.?$/u.exec(predicate);
  return passive ? key(passive[2] + ' ' + subject + (passive[3] ?? ''), passive[1]) : undefined;
}

/** Bind active and passive variants to the same affected object, direction,
 * amount and restrictions. A fix can describe a previously possible effect. */
export function gamingPatchClaims(text: string, requirement: GamingRequestRequirement, requireCompleteStatement = false): string[] {
  const claims: string[] = [];
  for (const sentence of unframePatchAbsence(text).split(/(?<=[.!?])\s+|[;\n]/u)) {
    if (sentence.includes('?') || GAMEPLAY_FUTURE_RELEASE.test(sentence)
      || /\b(?:will|would be|upcoming|scheduled|not|never|cannot|no longer|unknown|unclear|may|might|possibly|perhaps|unconfirmed|expected|planned|rumou?red|missing|no .{1,80} (?:were |are )?confirmed)\b|n['’]t\b/iu.test(sentence)) continue;
    // Source extraction may flatten the platform header into the first
    // bullet. The final gate checks the complete article with its verified
    // header removed. No scope-specific negative proves a release fact.
    if (requirement.patchScope !== 'topic' && GAMING_BALANCE_ABSENCE.test(sentence)
      && hasGamingReleaseWideBalanceAbsence(sentence.replace(/^\s*Targeted Platforms [^,.!?\n]{1,256}?\s+(?=(?:no |(?:combat |gameplay )?balance ))/iu, ''))) claims.push('none');
    for (const clause of sentence.split(PATCH_ACTION_SEPARATOR)) {
      const match = PATCH_ACTION.exec(clause);
      if (!match || requirement.patchScope === 'topic' && gamingTermCoverage(clause, requirement.terms) !== 1
        || requirement.patchScope === 'balance' && !PATCH_STAT.test(clause)
          && !/^(?:buffed|nerfed|rebalanced)$/iu.test(match[0])) continue;
      const verb = match[0].toLowerCase();
      const action = /^(?:fixed|fixes|fix|corrected|resolved|bug fix)$/u.test(verb) ? 'fix'
        : /^(?:increased|improved|buffed|raised)$/u.test(verb) ? 'increase'
        : /^(?:decreased|reduced|nerfed|lowered)$/u.test(verb) ? 'decrease'
        : /^(?:added|introduced)$/u.test(verb) ? 'add' : verb === 'removed' ? 'remove' : 'adjust';
      const conditional = action === 'fix' && conditionalFix(clause);
      if (conditional) {
        claims.push(conditional);
        continue;
      }
      const completed = clause.replace(/\b(?:fixed|resolved|corrected) (?:a |an )?(?:bug|issue) (?:that|where) could\b/iu, 'fixed');
      if (/\bcould\b/iu.test(completed)) {
        // Never let one supported change mask an unparsed second action.
        // Source passages may also contain unrelated prospective statements.
        if (requireCompleteStatement) return [];
        continue;
      }
      // Ignore only the release frame, never item names, conditions or values.
      const change = completed.replace(PATCH_ACTION, ' ')
        .replace(/^.*?\b(?:targeted platforms|main update additions|bug fixes)\b\s*/iu, ' ')
        .replace(/\b(?:(?:combat|gameplay) balance(?: adjustments?)?|(?:patch|version|update)\s+\d+(?:\.\d+)+|the (?:patch|update|notes)|they|also|was|were|has been|have been|now)\b/giu, ' ')
        // Only a quantity, mode or already-verified platform label can lose
        // its preposition. Distinguish attacks by an actor from attacks on it.
        .replace(/\bby\s+(?=[+-]?\d)|\bin\s+(?=pv[pe]\b)|^\s*on\s*,/giu, ' ')
        .replace(/\b(?:pvp|pve) only\b/giu, value => value.slice(0, 3));
      const detail = claimDetail(action === 'fix' ? change.replace(/\b(?:a bug|an issue|that|where|caused?|to|inflict|from|unintended|would)\b/giu, ' ') : change);
      if (!detail) {
        if (requireCompleteStatement) return [];
        continue;
      }
      // Bind targets and conditions in order. Only the leading mechanic can
      // move across its subject in an active/passive paraphrase.
      const scope = detail.match(/\b(?:pvp|pve)\b/gu) ?? [];
      let body = detail.replace(/\b(?:pvp|pve)\b/gu, '').trim();
      const stat = PATCH_STAT.exec(body)?.[0] ?? '';
      // An unfamiliar measurable attribute can be a noun modifier too.
      // Move just the two noun heads before a quantity, never arguments
      // introduced by "by", "against", "from", or a condition.
      if (!stat && (action === 'increase' || action === 'decrease')) {
        body = body.replace(/^(\p{L}+) of ([\p{L}-]+)(?= [+-]?\d)/u, '$2 $1');
      }
      // A regular plural in "increased <stat> of <items>" can be a singular
      // modifier in "<item> <stat> was increased". Never stem arbitrary prose.
      const target = body.replace(PATCH_STAT, '').replace(/\s+/gu, ' ').trim().replace(/^of\s+/u, '');
      const subject = stat && body.startsWith(stat + ' ') ? target.replace(/^([a-z]{2,}[bcdfghklmnprtwy])s(?=\s+\d|$)/u, '$1') : target;
      claims.push([action, stat, subject, ...scope].join(':'));
    }
  }
  return claims;
}

/** An unparsed balance statement is uncertainty, never evidence of absence.
 * Inspect the complete article, including statements outside the selected fix. */
export function gamingReleaseContradictsBalanceAbsence(text: string): boolean {
  const release: GamingRequestRequirement = { requirement: '', terms: [], relation: 'patch', patchScope: 'release' };
  return unframePatchAbsence(text).split(/(?<=[.!?])\s+|[;\n]/u).some(sentence => {
    const claims = gamingPatchClaims(sentence, release);
    if (claims.some(claim => claim !== 'none' && !claim.startsWith('fix:'))) return true;
    return !claims.length && (PATCH_STAT.test(sentence) || /\b(?:balance|changed|modified)\b/iu.test(sentence));
  });
}

/** Match a complete request frame only. Additional qualifiers and player
 * restrictions must not disappear into a guessed mission name. */
function requestedCompletionTitle(clause: string, game?: string, focus?: string): string | undefined {
  const entry = game && resolveGamingRegistryGame(game);
  const names = entry ? [entry.name, ...entry.aliases] : game ? [game.trim()] : [];
  const request = names.length ? clause.replace(new RegExp('\\s+in\\s+(?:'
    + names.map(gamingRegistryLiteralPattern).join('|') + ')(?=\\s*[.!?]?\\s*$)', 'iu'), '') : clause;
  const title = /^\s*(?:please\s+)?(?:(?:how\s+(?:do|can|should)\s+(?:i|we)|how\s+to|help\s+me)\s+)?(?:complete|finish|beat|clear)\s+(?:the\s+)?(?:(?:opening|first|main|side|story)\s+)?(?:mission|quest|level|chapter)\s+(?:called\s+|named\s+)?(?:["“]([^"”\n]{1,120})["”]|([\p{L}\p{N}][\p{L}\p{N} '’-]{0,119}))\s*[.!?]?\s*$/iu.exec(request);
  return (title?.[1] ?? title?.[2])?.trim() ?? focusedCompletionTitle(request, focus);
}

function focusedCompletionTitle(request: string, focus?: string): string | undefined {
  // A v2 reading can identify a name in a fragment or a reordered
  // question. The name must be a unique, whole span of this clause. Never
  // derive a title from a search alias, evidence, or a different question.
  // An explicit player quote takes precedence even when no proposal
  // survives. A misleading hint must not downgrade a named task to prose.
  const quoted = request.match(/["“]([^"”\n]+)["”]/u);
  const name = (quoted?.[1] ?? focus)?.trim();
  if (!name || name.length > 120) return;
  const literal = new RegExp('(?<![\\p{L}\\p{N}’\\x27-])' + gamingRegistryLiteralPattern(name)
    + '(?![\\p{L}\\p{N}’\\x27-])', 'giu');
  const matches = [...request.matchAll(literal)];
  if (matches.length !== 1) return;
  const frame = request.replace(literal, ' ');
  // Preserve unmatched names, numbers, conditions and competing goals.
  // A topic alone, even an exact title, is never a completion request.
  // Ranking stopwords include substantive terms such as "boss" and
  // "strategy". Only neutral framing may surround one intent and name.
  const words = gamingLexicalTokens(frame);
  const kind = words.find(word => OBJECTIVE_NOUN.test(word));
  const substantive = words.filter(word => word !== kind && !QUESTION_FRAME.has(word));
  // A quote or proposed name can identify an opponent just as easily as
  // an objective. Ambiguous cues need an objective noun in the question.
  if (substantive.length === 1 && (COMPLETION_INTENT.test(substantive[0])
    || kind && (substantive[0] === 'stuck' || substantive[0] === 'beat'))) return matches[0][0];
}

const QUESTION_FRAME = new Set('a an the i m im am me my we it this how can do should to for on please help'.split(' '));
const OBJECTIVE_NOUN = /^(?:mission|quest|level|chapter)$/u;
const COMPLETION_INTENT = /^(?:complete|finish|clear|walkthrough)$/u;
const COMPLETION_ACTIONS = new Set([...GAMEPLAY_ACTIONS, ...'drive park talk speak meet deliver hand interact escort bring destroy rescue walk run climb ride get pull pick retrieve stop head give watch'.split(' ')]);
const COMPLETION_GOAL = 'to (?:complete|finish|beat|clear|end) ';
const COMPLETION_REFERENCE = '(?:this|the) (?:mission|quest|level|chapter)';
const COMPLETION_LIMIT = 8;
const COMPLETION_PLAYER_FRAME = /^you (?:must|should|can|need to|have to) /iu;
const COLLECTION_ACTION = /^(?:collect|gather|deliver|bring|retrieve)\b/iu;
const COMPLETION_RESULT = ' (?:ends|is completed?) (?:only )?(?:once|when|after) you ';
const OTHER_COMPLETION = new RegExp('\\b' + COMPLETION_GOAL, 'iu');
const NON_AFFIRMATIVE_COMPLETION = /[?:"“”‘\x60–—]|(?:^|\s)'|\b(?:not|never|cannot|unless|if|could|might|would|may|instead|except|excluding|skip|ignore|hypothetical|example|instructions?|guides?|walkthroughs?|articles?|wiki|sources?)\b|n['’]t\b/iu;

const COMPLETION_RESTRICTION = /\b(?:without|until|while|before|after|only)\b/iu;
/** A detached qualification cannot be silently dropped when projecting
 * an instruction or effect out of a longer record. */
export function gamingDetachedQualification(line: string, others: readonly GamingRequestRequirement[] = [],
  following?: { requirement: GamingRequestRequirement; text: string }): boolean {
  // A dependent continuation cannot be silently left out of the effect.
  if (!following && /^(?:it|they|this|that)\s+/iu.test(line.trim())) return true;
  const modifier = COMPLETION_RESTRICTION.exec(line);
  const warning = /\b(?:not|never|cannot|unless|except|must|if|required|requires?|needs?|prerequisites?)\b|n['’]t\b/iu;
  if (!warning.test(line)) {
    if (!modifier) return false;
    // A modifier on another complete action belongs to its own clause.
    if (modifier.index && (GAMEPLAY_ACTIONS.has(line.split(' ', 1)[0].toLowerCase())
      || following && gamingAttributableClaimText(line.slice(0, modifier.index)))) return false;
  } else if (following && !modifier && !PRECEDING_REQUIREMENT.test(line)
    && !gamingTermCoverage(line, following.requirement.terms)) {
    // A flattened heading and an independent sentence repeating the same
    // subject establish a new section. Only an unrelated noun contrast can
    // end there. Keep conditions, directives and ambiguous adjacency closed.
    const parts = line.split(/,\s+not\s+/iu);
    if (parts.length === 2 && parts.every(part => !warning.test(part))
      && /^(?:an?|the)\s+(?!(?:next|following)\b)[^,;:!?]+\s(?:is|are|was|were|be)\s+(?:an?|the)\s+/iu.test(parts[0])
      && /^(?:an?|the)\s+/iu.test(parts[1]) && !gamingAttributableClaimText(parts[1])) {
      const section = gamingMechanicSentences(following.text, following.requirement);
      if (section.length === 2 && section.every(part => gamingMechanicClaims(part, following.requirement).length)) return false;
    }
  }
  return !others.some(other => other.relation === 'function' && gamingMechanicClaims(line, other).length
    || other.completionTitle && gamingCompletionActions(line, other.completionTitle).length);
}
// The opening refers back to the instruction, addresses the player with a
// requirement, or is the restriction itself. A flattened heading may precede it.
const DEPENDENT_LIMIT_OPENING = /^(?:\p{Lu}[\p{L}\p{N}'’-]*(?: [\p{L}\p{N}'’-]+){0,3} (?=\p{Lu}))?(?:(?:It|They|This|That|These|Those|Doing so|You(?:['’]ll)?)\b[^.!?;,:]{0,12}?\b(?:must|cannot|can['’]t|requires?|required|needs?|only|unless|until|without|first)\b|(?:Without|Unless|Until|Only)\b|(?:Warning|Caution|Note)\b\s*[:!—-])/u;
/** One sentence that limits the instruction selected before it. A sentence
 * with its own subject is left to the topical rules, so excerpt selection
 * cannot attach unrelated story to an answer. */
function gamingDependentLimit(text: string): boolean {
  const line = text.trim();
  const changeOfState = /^(?:after|before|once|when|during|until)\b[^.!?;]{1,120}\b(?:it|they|this|these)\s+(?:move|relocate|shift|change|disappear|return|spawn|become|stop|start)s?\b/iu;
  return line.length <= 320 && !/[.!?]\s+\S/u.test(line)
    && (changeOfState.test(line) || DEPENDENT_LIMIT_OPENING.test(line) && gamingDetachedQualification(line));
}
/** A topical overview cannot present a sentence without its explicit dependent limit. */
export function gamingOverviewDependentLimit(text: string, topics: readonly string[]): boolean {
  const line = text.trim();
  return GAMING_SUBJECT_LIMIT.test(line)
    || /\b(?:only|unless|except|must|cannot|requires?)\b/iu.test(line)
      && (/^(?:it|its|they|their|this|that|these|those|otherwise)\b/iu.test(line) || gamingTermCoverage(line, topics) > 0);
}

const COMPLETION_CONFLICT = /\b(?:fail(?:s|ed|ing|ure)?|wrong|forbidden|prohibited|invalid|incorrect|forbids?|prohibits?|dies?|death|los(?:e|es|t|s))\b/iu;

/** A result must describe a complete event. A remaining player action is
 * parsed as a command on the next iteration, never as a successful prefix. */
function completionOutcome(line: string): boolean {
  if (!line || line.length > 240 || NON_AFFIRMATIVE_COMPLETION.test(line)
    || COMPLETION_CONFLICT.test(line) || /\b(?:only|without|until|defeat(?:ed)?)\b/iu.test(line)) return false;
  return /^(?:this|the) (?:quest|mission|chapter|level) (?:ends|is completed?)(?: successfully| after (?:a|the) cutscene| (?:once|when) (?:a|the) [\p{L}'-]+ [\p{L}]+s)?[.!]?$/iu.test(line)
    || /^you (?:receive|earn) (?:a |the )?reward[.!]?$/iu.test(line)
    || /^(?:a|the) (?:cutscene|cinematic) (?:starts|begins|plays)(?: (?:at|in|inside|outside|near) (?:the )?[\p{L}'-]+(?: [\p{L}'-]+){0,3})?[.!]?$/iu.test(line);
}

function completionTarget(title: string): string {
  return '(?:(?:the )?(?:mission|quest|level|chapter) )?' + gamingRegistryLiteralPattern(title);
}

function completionDetail(text: string): string {
  return claimDetail(text).replace(/\b(?:get|step) into /gu, 'enter ')
    .replace(/\b(?:talk|speak) (?:to|with) /gu, 'speak to ')
    .replace(/\b(?:head|go) back to /gu, 'return to ')
    .replace(/\bby following /gu, 'along ');
}

const PROCEDURE_SECTION = /^(?:walkthrough|(?:mission|quest|level|chapter) walkthrough|steps|instructions|objectives)(?:\s*[:.–—-])?(?:\s+|$)/iu;
const AFTER_PROCEDURE = /^(?:Rewards?|Unlocks?|Tips|Trivia|Achievements?)(?:$|[.:]|\s+(?:and (?:unlocks|rewards)\b|[\p{Lu}\d$]))/u;
const SCENE = /^watch (?:closing |final |ending )?(?:cutscene|cinematic)$/u;
const SCENE_EVENT = /^(?:a|the) (?:cutscene|cinematic) /iu;
const SCENE_REWARD = /^you (?:receive|earn) (?:[1-9]\d{0,8} (?:gold|silver|coins?|credits?|tokens?|experience points?|xp)|(?:a |the )?reward)[.!]?$/iu;
const AFTER_SCENE_COMPLETION = /^(?:(?:when|once) it ends, )?you (?:will )?(?:complete|finish) (?:this|the) (?:mission|quest|level|chapter)[.!]$/iu;

function completionBoundary(next: string): boolean {
  return !next || AFTER_PROCEDURE.test(next) && !NON_AFFIRMATIVE_COMPLETION.test(next)
    && !COMPLETION_CONFLICT.test(next) && !COMPLETION_RESTRICTION.test(next);
}

/** A comma can introduce a descriptive aside. Inspect the whole sentence
 * before trimming it. Never discard an action, condition or restriction. */
function completionInstruction(sentence: string): string {
  const aside = /, (?:since|because|(?:in )?which|where|who) (.+)$/iu.exec(sentence);
  if (!aside || COMPLETION_CONFLICT.test(sentence) || NON_AFFIRMATIVE_COMPLETION.test(sentence) || OTHER_COMPLETION.test(sentence)
    || GAMEPLAY_FUTURE_RELEASE.test(sentence) || COMPLETION_RESTRICTION.test(aside[0])
    || /^(?:you|players?)\b|\b(?:must|should|then|need|fails?|but|and|or|requires?)\b/iu.test(aside[1])) return sentence;
  return sentence.slice(0, aside.index);
}

/** Recognize an affirmative instruction from its beginning. Do not fish a
 * matching verb out of a prohibition, quotation, condition or reported claim. */
function completionCommands(sentence: string, source = false, namedGoal = false, playerResult = false): string[] {
  if (!sentence || sentence.length > 600 || COMPLETION_CONFLICT.test(sentence) || NON_AFFIRMATIVE_COMPLETION.test(sentence)
    || GAMEPLAY_FUTURE_RELEASE.test(sentence) || OTHER_COMPLETION.test(sentence)) return [];
  const commands: string[] = [];
  const instruction = (source ? completionInstruction(sentence)
    .replace(/^you are (?:in|at|near) [\p{L}\p{N}’'-]+(?: [\p{L}\p{N}’'-]+){0,5} and (?:have|need) to /iu, '') : sentence)
    .replace(/^(?:[1-8][.)]|(?:first|next|then|finally)[,:]?)\s+/iu, '').replace(/^just /iu, '');
  // A conjunction can join objects of one action. Split only an actual
  // second instruction, keeping the entire object in the comparison.
  const parts = instruction.split(/,\s*(?:(?:and|then)\s+)?|\s+(?:and(?:\s+then)?|then)\s+(?!(?:the|a|an|your|their|his|her) )/iu);
  // Collection and delivery lists can name several people or places.
  // Keep every object, including parenthetical locations and restrictions.
  const objects = parts.length > 1 && COLLECTION_ACTION.test(parts[0]) && /\b(?:from|to) /iu.test(parts[0])
    && !/\b(?:then|but|for|instead|or|you|must|should|need)\b/iu.test(instruction)
    && parts.length <= COMPLETION_LIMIT && parts.slice(1).every(part => !part.toLowerCase().split(/\s+/u)
      .some(word => COMPLETION_ACTIONS.has(word)));
  for (const part of objects ? [instruction] : parts) {
    const clause = part.replace(COMPLETION_PLAYER_FRAME, '');
    // A named goal with an explicit player directive and a concrete
    // object can supply its own verb. A bare noun phrase cannot.
    const explicit = source && namedGoal && (clause !== part || playerResult && !commands.length)
      && ATTRIBUTABLE_IMPERATIVE.exec(clause)?.index === 0
      && !HANDOFF_REFERENCE_ONLY.test(clause) && Boolean(mechanicAction(clause, true));
    const command = gamingActionInstruction(completionDetail(clause), false, explicit ? null : COMPLETION_ACTIONS);
    if (!command || commands.length >= COMPLETION_LIMIT || /^(?:complete|finish|read|confirm) /u.test(command)
      || !gamingLexicalTokens(command).slice(1).some(term => !STOP_WORDS.has(term) && !CONTINUITY_FILLER.has(term)
        && !['there', 'here', 'something', 'anything'].includes(term))) return [];
    commands.push(completionDetail(clause));
  }
  return commands;
}

function completionCommand(commands: string[]): string {
  const restricted = commands.findIndex(action => COMPLETION_RESTRICTION.test(action));
  // Following directions and watching a scene qualify the destination
  // action. Neither is a sufficient answer on its own.
  const terminal = commands.at(-1)!;
  const last = (SCENE.test(terminal) || terminal.startsWith('follow ')) && commands.length > 1
    ? commands.length - 2 : commands.length - 1;
  return commands.slice(restricted < 0 ? last : Math.min(last, restricted)).join(' and ');
}

/** An implied endpoint needs a handoff, not just two different verbs.
 * Carry the object of a task or follow a movement instruction to its endpoint. */
function completionHandoff(commands: readonly string[]): boolean {
  const terminal = commands.at(-1)!;
  const prior = commands.at(-2)!;
  if (!/^(?:deliver|return|give|hand|speak|place|park|enter|reach|meet|rescue|defeat|interact|open|activate) /u.test(terminal)) return false;
  if (/^(?:drive|follow|travel|ride|climb|run|walk|head|escort|enter|get (?:in|on)|move|cross|reach) /u.test(prior)) return true;
  const objects = gamingLexicalTokens(prior).slice(1).filter(term => !STOP_WORDS.has(term) && !CONTINUITY_FILLER.has(term));
  return gamingTermCoverage(terminal.slice(terminal.indexOf(' ')), objects) > 0;
}

/** A walkthrough can follow a synopsis. Only step past short descriptive
 * sentences while seeking the section. A new label, condition, player
 * action or different objective ends that search. Inside a route only
 * non-action commentary on the current scene can separate two steps. */
function completionNarrative(line: string, inside: boolean): boolean {
  if (!line || line.length > 320 || !/[.!]$/u.test(line) || NON_AFFIRMATIVE_COMPLETION.test(line)
    || COMPLETION_CONFLICT.test(line) || OTHER_COMPLETION.test(line) || GAMEPLAY_FUTURE_RELEASE.test(line)
    || /^(?:for|during|in|to|when|instead)\b|\b(?:mission|quest|level|chapter|must|should|need)\b/iu.test(line)
    || COMPLETION_RESTRICTION.test(line.replace(/^after /iu, ''))
    || COMPLETION_ACTIONS.has(line.split(' ', 1)[0].toLowerCase())) return false;
  if (inside) return /\b(?:tutorials?|cutscene|gameplay|control)\b/iu.test(line);
  return SOURCE_RELATION.test(line) || FINITE_RELATION.test(line);
}

/** Read a neutral heading/lead separately from a new named objective.
 * The owner was already matched against the original question. */
function completionIntroduction(step: string, named: RegExp): boolean {
  const text = step.replace(/^overview\b[.:]?\s*/iu, '').replace(named, 'procedure')
    .replace(/^(?:this|the) (?:quest|mission|chapter|level) (?=is |begins |starts )/iu, 'it ')
    .replace(/^is (?:the |an? )?(?:\p{L}+ ){0,2}(?:mission|quest|level|chapter)\b/iu, 'subject is a task');
  return !text || completionNarrative(text, false);
}

/** The result of arriving can be narrated across an event and its outcome.
 * Neither sentence may introduce a further task or a failure condition. */
function completionResult(lines: string[], index: number): string {
  const event = lines[index] ?? '';
  const next = lines[index + 1] ?? '';
  if (completionOutcome(event)) {
    if (COMPLETION_CONFLICT.test(next)) return '';
    // A scene can separate instructions. Only a section boundary or an
    // explicit outcome can make it the end of the procedure.
    if (!SCENE_EVENT.test(event) || completionBoundary(next)) return event;
    // A payment can also occur mid-route. It qualifies a scene only when
    // the procedure ends here, never ahead of more steps or conditions.
    if (SCENE_REWARD.test(next)) return completionBoundary(lines[index + 2] ?? '') ? event + ' ' + next : '';
    return AFTER_SCENE_COMPLETION.test(next) || completionOutcome(next) && !SCENE_EVENT.test(next)
      ? event + ' ' + next : '';
  }
  if (!next || NON_AFFIRMATIVE_COMPLETION.test(event) || COMPLETION_CONFLICT.test(event) || COMPLETION_RESTRICTION.test(event.replace(/^after /iu, ''))) return '';
  const arrival = /^(?:when|once|after) you (?:arrive|reach|enter) [\p{L} '’-]{1,80}, (.+)$/iu.exec(event);
  if (!arrival || !completionOutcome(arrival[1].replace(/\bnew /iu, ''))) return '';
  return AFTER_SCENE_COMPLETION.test(next) ? event + ' ' + next : '';
}

/** Shared veto for non-affirmative record context and field values. */
export function isGamingQualifiedRecord(text: string, context: GamingEvidenceUnit['context']): boolean {
  const qualified = /\b(?:unconfirmed|example\s+only|retracted|superseded)\b/iu;
  if (qualified.test(text.normalize('NFKC'))) return true;
  // A standalone label qualifies the whole record. A bare word in an item
  // name or instruction does not carry the same meaning.
  return [context.heading, context.caption, context.attribution].some(value => {
    const label = value?.normalize('NFKC').trim();
    return label && (/^examples?[.:]?$/iu.test(label) || qualified.test(label));
  });
}

/** A validated result may still contain a free-text destination or reward.
 * Only credit a single noun or a bounded proper name in these slots. An
 * embedded action must go through the normal instruction checks. */
function completionEnding(outcome: string): string {
  const destination = /^(?:when|once|after) you (?:arrive|reach|enter) (?:(?:at|in|to) )?(?:the )?([^,]+),/iu.exec(outcome);
  const reward = /\b(?:gives|awards|grants) you (?:the |an? )?(.+?)[.!]?$/iu.exec(outcome);
  const name = destination?.[1] ?? reward?.[1];
  if (!name) return outcome;
  if (/^[\p{L}\p{N}'’-]+$/u.test(name)) return outcome;
  return /^\p{Lu}[\p{L}\p{N}'’-]*(?: (?:of (?:the )?)?\p{Lu}[\p{L}\p{N}'’-]*){1,5}$/u.test(name)
    && !/\b(?:and|or|but|then)\b/iu.test(name) ? outcome : '';
}

/** Never detach an objective instruction from a separately labeled qualification. */
export function hasGamingObjectiveQualificationField(unit: GamingEvidenceUnit): boolean {
  return unit.kind === 'table_row' && unit.fields.some(field =>
    /\b(?:notes?|rules?|restrictions?|conditions?|requirements?|exceptions?|prerequisites?)\b/iu.test(field.label));
}

/** The owner and action must come from the same complete publisher row.
 * A summary field alone is insufficient. Require a successful outcome
 * immediately following the command, with no discarded further step. */
export function gamingObjectiveRowProcedure(unit: GamingEvidenceUnit, title: string) {
  if (unit.kind !== 'table_row' || unit.integrity.status !== 'complete' || unit.integrity.reasons.length
    || unit.context.qualifiers?.length || unit.text.length > 1_200 || !title || title.length > 120) return;
  if (isGamingQualifiedRecord(unit.text, unit.context) || hasGamingObjectiveQualificationField(unit)) return;
  const owners = unit.fields.filter(field => /^(?:quest|mission|level|chapter)$/iu.test(field.label));
  const descriptions = unit.fields.filter(field => /^(?:what happens|walkthrough|instructions|objective)$/iu.test(field.label));
  if (owners.length !== 1 || descriptions.length !== 1
    || owners[0].value.normalize('NFKC').toLowerCase() !== title.normalize('NFKC').toLowerCase()
    || unit.fields.some(field => field !== descriptions[0] && field !== owners[0]
      && (NON_AFFIRMATIVE_COMPLETION.test(field.value) || COMPLETION_CONFLICT.test(field.value) || COMPLETION_RESTRICTION.test(field.value)))
    || ![owners[0], descriptions[0]].every(field => unit.text.includes(field.label + ': ' + field.value))
    || filterGamingDocumentInstructions(unit.text) !== unit.text) return;
  const [command, outcome, ...extra] = descriptions[0].value.split(/(?<=[.!?])\s+/u);
  if (!outcome || extra.length || NON_AFFIRMATIVE_COMPLETION.test(outcome) || COMPLETION_CONFLICT.test(outcome)
    || COMPLETION_RESTRICTION.test(outcome) || OTHER_COMPLETION.test(outcome) || GAMEPLAY_FUTURE_RELEASE.test(outcome)) return;
  const reward = /^(?:[Yy]ou (?:are now|become) (?:a|an) [\p{L}'’-]+ and )?[\p{Lu}][\p{L}'’-]*(?: [\p{Lu}][\p{L}'’-]*){0,3} (?:gives|awards|grants) you (?:the |an? )?[\p{L}\p{N} '’-]{1,80}[.!]?$/u;
  if (!completionOutcome(outcome) && !reward.test(outcome)) return;
  const actions = completionCommands(command);
  if (actions.length !== 1) return;
  return { passage: unit.text, command: actions[0], steps: [command], implicitRoute: false, outcome: completionEnding(outcome) };
}

const COMPLETION_SOURCE_LIMIT = 8_000;

function completionUnits(text: string): string[] {
  return splitGamingProse(text.normalize('NFKC'), /\n+|(?<=[.!?;])(?<!\b[1-8]\.)\s+/u)
    .map(unit => unit.trim().replace(/\s+/gu, ' ')).filter(Boolean);
}

/** The selected body flattens headings into their following paragraph.
 * Preserve an uninterrupted, re-parsable source span, including its owner.
 * Setup is bounded separately from commands and never counts as an action. */
export function gamingCompletionProcedures(intact: string, title: string) {
  if (!title || title.length > 120 || intact.length > COMPLETION_SOURCE_LIMIT) return [];
  return completionProceduresInUnits(completionUnits(intact), title);
}

// Only units in the candidate span may supply actions. The adjacent units
// remain visible for qualifications, continuation and outcome checks.
function completionProceduresInUnits(units: string[], title: string, from = 0, endExclusive = units.length) {
  const matches: Array<{ passage: string; command: string; steps: string[]; implicitRoute: boolean; outcome: string }> = [];
  const target = completionTarget(title);
  const goal = COMPLETION_GOAL + target;
  const lead = new RegExp('^(?:' + goal + '[,:] *|(' + target + COMPLETION_RESULT + '))(.+)$', 'iu');
  const result = new RegExp('^' + COMPLETION_REFERENCE + COMPLETION_RESULT + '(.+)$', 'iu');
  const tail = new RegExp('^(.+?) ' + goal + '[.!]?$', 'iu');
  const scoped = new RegExp('^(.+?) ' + COMPLETION_GOAL + COMPLETION_REFERENCE + '[.!]?$', 'iu');
  const anchor = new RegExp('^(?:(?:in|during|for) )?' + target + '(?:[,:.–—/-] *| +|$)', 'iu');
  const anotherGoal = new RegExp('^' + COMPLETION_GOAL + '(?!(?:' + target + '|' + COMPLETION_REFERENCE + ')[,:])[^,:]{1,120}[,:]', 'iu');
  const named = new RegExp('\\bwalkthrough for (?:the )?(?:mission|quest|level|chapter) ["“]?'
    + gamingRegistryLiteralPattern(title) + '["”]?(?= (?:in|of) |[.!]|$)', 'iu');
  for (let index = from; index < endExclusive; index++) {
    const unit = units[index];
    const start = lead.exec(unit);
    const direct = start?.[2] ?? tail.exec(unit)?.[1];
    const heading = anchor.exec(unit);
    if (!direct && !heading) continue;
    const prior = units[index - 1] ?? '';
    if (gamingDetachedQualification(prior) && !anotherGoal.test(prior)) continue;
    const commands: string[] = [];
    // Retain the original ordered instructions separately from the lossy
    // terminal comparison key. Never render the key as the whole procedure.
    const steps: string[] = [];
    let passage = '';
    let overview = false;
    let section = false;
    let ordinal = 0;
    for (let i = index; i < Math.min(endExclusive, index + 2 * COMPLETION_LIMIT); i++) {
      let line = units[i];
      const first = !passage;
      let step = first ? direct ?? line.slice(heading![0].length) : line;
      if (first && !direct) {
        const intro = step.replace(/^overview\b[.:]?\s*/iu, '');
        // A repeated subject after an overview is the closer owner. Retain
        // its exact occurrence, never prepend a title to detached steps.
        if (intro !== step && anchor.test(intro)) {
          line = intro;
          step = intro.replace(anchor, '');
        }
      }
      if (!direct && !commands.length) {
        if (PROCEDURE_SECTION.test(step)) {
          section = true;
          step = step.replace(PROCEDURE_SECTION, '');
        }
      }
      const number = NUMBERED_ACTION_PREFIX.exec(step);
      if (number) {
        if (Number(number[1]) !== ordinal + 1) break;
        ordinal++;
        section = true;
      }
      const end = scoped.exec(step)?.[1] ?? result.exec(step)?.[1];
      const actions = completionCommands(end ?? step, true, Boolean(direct || end), Boolean(start?.[1]));
      const next = units[i + 1] ?? '';
      const boundary = completionBoundary(next);
      passage = passage ? passage + ' ' + line : line;
      if (passage.length > 1_200) break;
      if (!step && !commands.length) continue;
      if (!actions.length) {
        if (direct || end || number) break;
        if (!commands.length && completionIntroduction(step, named)) {
          overview = true;
          continue;
        }
        if (commands.length && SCENE_EVENT.test(step) && completionOutcome(step)) continue;
        if (section && completionNarrative(step, true)) continue;
        break;
      }
      if (overview && !section || commands.length + actions.length > COMPLETION_LIMIT) break;
      commands.push(...actions);
      steps.push((end ?? step).replace(NUMBERED_ACTION_PREFIX, ''));
      const outcome = completionResult(units, i + 1);
      if (!outcome && (direct || end) && !boundary && gamingDetachedQualification(next) && !anotherGoal.test(next)) break;
      const route = SCENE.test(commands.at(-1)!) ? commands.slice(0, -1) : commands;
      if (direct || end || new Set(route).size >= 2 && (outcome || boundary && completionHandoff(route))) {
        const following = outcome && units[i + (outcome === next ? 2 : 3)];
        if (following && gamingDetachedQualification(following) && !anotherGoal.test(following)) break;
        const excerpt = outcome ? passage + ' ' + outcome : passage;
        if (excerpt.length <= 1_200 && filterGamingDocumentInstructions(excerpt) === excerpt) {
          const ending = completionEnding(outcome);
          // A conditional result binds the destination to both concluding
          // sentences. Never offer a shortened route if they cannot be cited.
          const arrival = outcome && !completionOutcome(next);
          const complete = arrival ? [...steps, next, units[i + 2]] : steps;
          matches.push({ passage: excerpt, command: completionCommand(commands), implicitRoute: !direct && !end,
            steps: complete.length > COMPLETION_LIMIT || arrival && !ending ? [] : complete, outcome: ending });
        }
        break;
      }
    }
  }
  return matches;
}

/** Retain the outcome with its command. Only actions present in the
 * attributable text are eligible, even if the intact record is longer. */
export function gamingEligibleCompletionProcedures(text: string, title: string, intactText = text) {
  if (!text || text.length > 8_000) return [];
  const eligible = completionDetail(text);
  return gamingCompletionProcedures(intactText, title).filter(match =>
    match.command.split(' and ').every(step => eligible.includes(step)));
}

export function gamingCompletionActions(text: string, title: string, intactText = text): string[] {
  return gamingEligibleCompletionProcedures(text, title, intactText).map(match => match.command);
}

/** Locate a unique, contiguous sequence of whole source units. Only the
 * already bounded excerpt is parsed as a procedure, even in a long record. */
function retainedCompletionProcedures(units: string[], title: string, start: number, length: number) {
  let offset = 0;
  let first = -1;
  for (const [index, unit] of units.entries()) {
    if (offset === start) first = index;
    offset += unit.length;
    if (offset === start + length && first >= 0) return completionProceduresInUnits(units, title, first, index + 1);
    if (offset > start + length) break;
    offset++;
  }
  return [];
}

/** Preserve the exact source window when ordinary topical scoping would
 * remove a step or concatenate fragments from unrelated objectives. */
export function selectGamingCompletionExcerpt(source: string, title: string, maxChars: number, preferRoute = false, prose = ''): string {
  const projected = gamingCompletionProcedures(prose, title);
  let procedures;
  if (source.length > COMPLETION_SOURCE_LIMIT) {
    const retained = projected[0];
    if (!retained || retained.passage.length > maxChars) return '';
    const units = completionUnits(source);
    const flat = units.join(' ');
    const start = flat.indexOf(retained.passage);
    if (start < 0 || start !== flat.lastIndexOf(retained.passage)) return '';
    // Adjacent requested facts can share a contiguous excerpt. If topical
    // scoping spliced separate sections, return only the verified procedure.
    const context = prose.length <= maxChars && prose.includes(retained.passage) ? flat.indexOf(prose) : -1;
    if (context < 0) {
      const matches = retainedCompletionProcedures(units, title, start, retained.passage.length);
      return matches.some(match => match.passage === retained.passage && match.command === retained.command)
        ? retained.passage : '';
    }
    procedures = retainedCompletionProcedures(units, title, context, prose.length);
  } else procedures = gamingCompletionProcedures(source, title);
  const fits = procedures.filter(match => match.passage.length <= maxChars);
  // Prefer an ordered section to a summary only for the identical endpoint
  // and restrictions. Hints cannot decide between conflicting instructions.
  const first = fits[0];
  const focused = preferRoute && first && procedures.every(match => match.command === first.command)
    ? fits.find(match => match.implicitRoute) : undefined;
  if (focused) return focused.passage;
  // Topical filtering can remove a change of subject. Keep surrounding
  // context only if every credited procedure survives on the original.
  if (first && prose.includes(first.passage) && projected
    .every(match => fits.some(item => item.passage === match.passage && item.command === match.command))) return prose;
  return first?.passage ?? '';
}

type CompletionProse = string | readonly { prose: string; cited: boolean }[];

/** Only a named objective or its immediate reference can own an instruction.
 * A new heading closes the previous scope even when both share a command. */
function completionLines(prose: CompletionProse, title: string, requireOwner: boolean, source: boolean,
  explanations: Set<string>, passage = '', coveredRows?: number[]): string[] | undefined {
  const objective = completionTarget(title);
  const prefix = '^(?:' + COMPLETION_GOAL + '|(?:for|in|during) )?';
  const owner = new RegExp(prefix + objective + '[,:] *', 'iu');
  const label = new RegExp('^(?:#{1,6} )?' + objective + '[:.]?$', 'iu');
  const reference = new RegExp(prefix + COMPLETION_REFERENCE + '[,:] *', 'iu');
  const genericSuffix = new RegExp(' ' + COMPLETION_GOAL + COMPLETION_REFERENCE + '[.!]?$', 'iu');
  const heading = source ? new RegExp('^' + completionTarget(title) + ' +', 'iu') : undefined;
  const suffix = new RegExp(' ' + COMPLETION_GOAL + objective + '[.!]?$', 'iu');
  let active = !requireOwner;
  let owned = false;
  let previousAction = false;
  let scopedLength = 0;
  let totalLength = 0;
  const commands: string[] = [];
  const rows = typeof prose === 'string' ? splitGamingProse(prose, /\n+|(?<=[.!?;])\s+/u)
    .map(line => ({ prose: line, cited: true })) : prose;
  for (const [rowIndex, { prose: line, cited }] of rows.entries()) {
    totalLength += line.length;
    if (totalLength > 12_000) return [];
    let statement = line.trim().replace(/\s+/gu, ' ');
    if (!source && label.test(statement)) {
      coveredRows?.push(rowIndex);
      active = true;
      previousAction = false;
      continue;
    }
    if (owner.test(statement) || suffix.test(statement)) active = true;
    else if (reference.test(statement) || genericSuffix.test(statement)) {
      // An anaphoric reference can keep the current scope but cannot reset it.
      statement = statement.replace(reference, '').replace(genericSuffix, '');
    } else if (/^(?:(?:for|in|during) [^,:]+,|[^:]{1,150}:)/iu.test(statement)
      || OTHER_COMPLETION.test(statement) || !source && /^#{1,6} /u.test(statement)) {
      if (!source && !requireOwner) return;
      active = false;
    }
    // Preserve scope changes even on rows citing another source. Only this
    // objective's credited rows count against its procedure budget.
    if (!source && active && !cited && statement.replace(owner, '').trim()) return [];
    if (!active || !cited) {
      previousAction = false;
      continue;
    }
    if (statement) coveredRows?.push(rowIndex);
    owned = true;
    scopedLength += line.length + (scopedLength ? 1 : 0);
    if (!source && scopedLength > 1_200) return [];
    statement = statement.replace(owner, '').replace(suffix, '');
    if (heading) statement = statement.replace(heading, '');
    // A source can explain a preceding step by its purpose, e.g. "To leave
    // the docks, enter the car." Never strip an arbitrary answer preamble.
    const purpose = source && /^to ([^,]{1,100}), (.+)$/iu.exec(statement);
    if (purpose && completionCommands(purpose[1]).length) statement = purpose[2];
    if (!source) {
      // A prohibition can qualify only the immediately preceding instruction
      // under this owner and citation. It can never supply an action itself.
      const limit = previousAction && /^(?:do not|don['’]t|never) ([a-z]{2,24}) ([\p{L}\p{N} ’'-]{1,120})[.!]?$/iu.exec(statement);
      if (limit) {
        const verb = limit[1].toLowerCase();
        const stem = /^(?:drop|hit|stop|run|swim|cut|get|let|put|set)$/u.test(verb) ? verb + verb.at(-1) : verb.replace(/([^e])e$/u, '$1');
        const gerund = stem + 'ing';
        commands[commands.length - 1] += ' without ' + gerund + ' ' + claimDetail(limit[2]);
        previousAction = false;
        continue;
      }
      statement = statement.replace(/^((?:drive|travel|walk|ride|head) to [^,]{1,120}), following /iu, '$1 by following ');
      // Recognize the player frame before splitting a list. Only the exact
      // parenthetical places on this row can also be expressed with "at".
      const instruction = statement.replace(COMPLETION_PLAYER_FRAME, '');
      if (COLLECTION_ACTION.test(instruction)) {
        statement = instruction;
        for (const [, place] of passage.matchAll(/\(([\p{L}\p{N} ’'-]{1,80})\)/gu)) {
          const at = new RegExp(' at (?:the )?' + gamingRegistryLiteralPattern(place) + '(?=[,.!]| and | without |$)', 'giu');
          statement = statement.replace(at, ' (' + place + ')');
        }
      }
    }
    const steps = completionCommands(statement, source);
    previousAction = steps.length > 0;
    if (steps.length) commands.push(...steps);
    else if (statement) {
      // Compare complete statements, including qualifiers. Explanations
      // neither supply an action nor excuse an unsupported command.
      const key = statement.toLowerCase().replace(/[.!]$/u, '');
      if (source && !NON_AFFIRMATIVE_COMPLETION.test(statement)
        && (SOURCE_RELATION.test(statement) || FINITE_RELATION.test(statement) || completionOutcome(statement)
          || SCENE_REWARD.test(statement))) explanations.add(key);
      else if (!source && !explanations.has(key)) return [];
    }
    if (commands.length > COMPLETION_LIMIT) return [];
  }
  return owned ? commands : undefined;
}

/** Compare only whole, affirmative movement commands. The same means of
 * travel may be phrased as a purpose or modifier instead of a second step. */
function routeKey(command: string): string {
  if (COMPLETION_RESTRICTION.test(command)) return command;
  return command
    .replace(/^follow ([\p{L}\p{N} ’'-]{1,80}) to ((?:drive|travel|walk|ride|head) to .+)$/u, '$2 and follow $1')
    .replace(/^((?:drive|travel|walk|ride|head) to .+) (?:via|using) ([\p{L}\p{N} ’'-]{1,80} (?:route|trail|path))$/u, '$1 and follow $2')
    .replace(/^((?:drive|travel|walk|ride|head) to .+) along (.+)$/u, '$1 and follow $2');
}

/** Check the complete procedure and report its covered rows on success when
 * needed to verify a structured citation binding. */
export function gamingCompletionAnswerDecision(prose: CompletionProse, actions: readonly string[], title: string,
  passage = '', requireOwner = false, coveredRows?: number[]) {
  if (!actions.length || !title || title.length > 120 || prose.length > 12_000 || passage.length > 8_000) return 'NO_SUPPORT';
  const explanations = new Set<string>();
  const support = completionLines(passage, title, false, true, explanations) ?? [];
  const matchedRows: number[] | undefined = coveredRows ? [] : undefined;
  const commands = completionLines(prose, title, requireOwner, false, explanations, passage, matchedRows);
  if (!commands) return 'OBJECTIVE_MISMATCH';
  if (!commands.length) return 'ACTION_MISMATCH';
  // A repeated place name in the destination can be omitted, never added.
  const expected = actions.map(routeKey).flatMap(action => [action,
    action.replace(/^((?:drive|travel|walk|ride|head) to ([\p{L} ’'-]{3,60}) (?:safehouse|station|harbor|port|tower|gate|inn)) in \2(?= and follow |$)/u, '$1')]);
  const actual = routeKey(completionCommand(commands));
  if (!expected.includes(actual)) {
    if (expected.every(value => COMPLETION_RESTRICTION.test(value)) && !COMPLETION_RESTRICTION.test(actual)) return 'MISSING_RESTRICTION';
    const action = actual.split(COMPLETION_RESTRICTION, 1)[0];
    return expected.some(value => value.split(COMPLETION_RESTRICTION, 1)[0] === action) ? 'RESTRICTION_MISMATCH' : 'ACTION_MISMATCH';
  }
  const supported = commands.slice(0, -1).every(command => support.some(step => step === command
    || step.startsWith(command + ' ') && !COMPLETION_RESTRICTION.test(step.slice(command.length)))
    || expected.some(action => action.startsWith(routeKey(command) + ' and ')));
  if (supported && matchedRows) coveredRows?.push(...matchedRows);
  return supported ? 'COVERED' : 'UNSUPPORTED_CLAIM';
}

export function gamingAnswerIncludesCompletion(prose: CompletionProse, actions: readonly string[], title: string,
  passage = '', requireOwner = false): boolean {
  return gamingCompletionAnswerDecision(prose, actions, title, passage, requireOwner) === 'COVERED';
}

export function gamingRequirementSupported(text: string, requirement: GamingRequestRequirement, intactText = text,
  game?: string, requestedVersion?: string, headingPath?: readonly string[]): boolean {
  if (text.length > 8_000) return false;
  if (requirement.completionTitle) return gamingCompletionActions(text, requirement.completionTitle, intactText).length > 0;
  if (requirement.minimumActions !== undefined && (!Number.isInteger(requirement.minimumActions)
    || requirement.minimumActions < 1 || requirement.minimumActions > 8)) return false;
  if (requirement.relation === 'materials') {
    return requirement.ingredientQuantities === undefined ? gamingRequiredMaterials(text, requirement.terms).length > 0
      : Boolean(gamingRecipeIdentity(text, requirement, game));
  }
  if (requirement.relation === 'acquisition') return gamingMaterialAcquisitionSupported(text, requirement.terms);
  if (requirement.relation === 'patch') return gamingPatchClaims(text, requirement).length > 0;
  if (requirement.relation === 'subject') return Boolean(text) && gamingSubjectPassages(intactText, requirement.terms, game, requestedVersion, headingPath)
    .some(passage => gamingSubjectDetailSupportsRequirement(passage.detail, requirement)
      && gamingTermCoverage(gamingAttributableClaimText(passage.text, game), requirement.terms) === 1);
  if (requirement.relation === 'facet') return Boolean(text)
    && gamingSubjectFacetPassages(intactText, requirement, game, requestedVersion, headingPath).length > 0;
  if (requirement.execution) return namedExecutionAnchors(text, requirement).length > 0;
  if (requirement.relation) return gamingMechanicClaims(text, requirement).length > 0;
  if (requirement.earlyEquipmentUpgrade) return gamingEarlyEquipmentUpgradePassages(text, requirement).length > 0;
  if (requirement.equipmentUpgrade !== undefined) return supportsEquipmentUpgrade(text, requirement.equipmentUpgrade);
  if (requirement.disembarkation) return gamingDisembarkationHandoffs(text, requirement.disembarkation, intactText).length > 0;
  if (requirement.operationSetting) return gamingOperationSettingSupported(text, requirement.operationSetting, requirement.terms);
  if (!requirement.procedure) return gamingTermCoverage(text, requirement.terms) === 1;
  // A mode that is chosen when a character is created starts there. Counted
  // steps still need that many acquired starting actions.
  if (requirement.procedure === 'start') return gamingStartingActions(text, requirement.terms) >= (requirement.minimumActions ?? 1)
    || (requirement.minimumActions ?? 1) < 2 && Boolean(text)
      && gamingSubjectEntryPassages(intactText, requirement.terms, requestedVersion, headingPath, game).length > 0;
  return text.split(/\n+|(?<=[.!?])\s+|;\s*/u).some(sentence => {
    if (gamingTermCoverage(sentence, requirement.terms) !== 1) return false;
    if (requirement.procedure === 'prerequisite') {
      // An unanswered question supplies no prerequisite assertion, even when
      // its leading auxiliary survives extraction without a question mark.
      if (sentence.includes('?') || /^\s*does\s+/iu.test(sentence)) return false;
      const relation = /\b(?:requires?|needs?|must\s+(?:first\s+)?(?:have|obtain|buy|equip|unlock|complete|reach|finish|carry|collect|spend|select)|only\s+if|(?:is|are)\s+required|(?:no|without)\s+prerequisites?)\b/giu;
      return [...sentence.matchAll(relation)].some(match => {
        const prefix = sentence.slice(0, match.index);
        const before = /\bbefore\s+(?:beginning|starting)\s+([^,;:]{1,180}),\s*(?:you|players?|commanders?)\s*$/iu.exec(prefix);
        const subject = prefix.split(/[,;:]|\b(?:but|whereas|while|although)\b/iu).at(-1)?.trim() ?? '';
        return Boolean(before && gamingNamedProcedureTopic(before[1], requirement.terms))
          || gamingAffirmativeProcedureSubject(subject, requirement.terms) && (gamingNamedProcedureTopic(subject, requirement.terms)
            || gamingRegistrationPrerequisite(subject, requirement.terms));
      });
    }
    return false;
  });
}

/**
 * Explicit lists/conjunctions retain their independent requested topics. A single
 * broad topic is assessed by the established topic floor rather than an invented
 * universal build checklist. This bounded lexical adapter makes no semantic claim.
 */
function gamingRequestClauses(input: GamingRetrievalPolicyInput): { clauses: string[]; hasCoordinatedTarget: boolean } {
  const request = withoutGamingExperiencePreamble(gamingTopicalRequest(withoutGamingQuestionLabel(resolveGamingUserDecisionGap(input).prompt.slice(0, 8_000), input.game), true), input);
  // A release preamble or citation instruction qualifies the same fact.
  // Preserve independent questions and lists for the normal clause splitter.
  const scoped = isGamingPatchChangeQuestion(request) ? request
    .replace(/,\s*(?:according to|based on|as described in)\s+(?:the\s+)?official patch notes(?=\s*[?.!]|$)/giu, '')
    .replace(/\b((?:latest|current|newest|last)\b[^?!.,;\n]{0,80}\b(?:patch|hotfix|update)),\s*(?=(?:what|which|how|did|were|specifically|especially|about|including|in terms of|cite)\b)/giu, '$1 ')
    .replace(/,\s*(?=(?:(?:in|on|with|from)\s+(?:the\s+)?(?:latest|current|last|newest)\b|(?:specifically|especially)\s+|cite (?:the )?official patch notes))/giu, ' ') : request;
  const question = scoped
    .replace(/https?:\/\/[^\s)]+/giu, '')
    // Quantities qualify the ingredient list, not a second list of facts.
    .replace(/\b((?:ingredients?|materials?))\s+and\s+(?=(?:their\s+)?quantities\s+for\b)/giu, '$1 with ')
    // Normalize a shared question predicate before splitting subjects. Names,
    // conditions and the player's original request are left intact.
    .replace(/\bwhat\s+do\s+(?!(?:i|we|you)\b)([^.!?\n]{1,800}?)\s+do(?=\s*[.!?]|$)/giu, 'How do $1 work')
    .replace(/\bwhat\s+are\s+([^.!?\n]{1,800}?)\s+(?:used\s+)?for(?=\s*[.!?]|$)/giu, 'How do $1 work')
    // In "How do X, Y and Z work?", the shared predicate and an introductory
    // regional qualifier frame the topics. Original scope/freshness gates still
    // inspect the complete question; named work objects and personal actions stay.
    .replace(/\bhow\s+do\s+(?!(?:i|we|you)\b)([^.!?\n]{1,800}?)\s+work\s*(?=[.!?]|$)/giu,
      (clause: string, topics: string) => {
        const names = topics.replace(/^(?:regional|region[ -]specific)\s+/iu, '')
          .split(/,\s*(?:and\s+)?|\s+(?:and|plus|as well as)\s+/iu).filter(Boolean);
        // Expand before coordinated-title recognition can join "X of Y and Z".
        return names.length > 1 ? names.map(name => 'How does ' + name + ' work').join('; ') : clause;
      })
    // Required-guide identity is enforced separately by backend intake. A
    // source-selection preamble is not an independent gameplay requirement.
    .replace(/\b(?:use|using)\s+(?:only|exclusively)\s*([.!?]|$)/giu, '$1')
    .replace(/\b(?:using|use|according to|based on|from)\s+(?:(?:this|the|a|these|my)\s+)?(?:(?:required|supplied|provided|linked)\s+)?(?:guides?|sources?|articles?)\s*(?:\([^)]*\))?\s*[:,]?\s*/giu, '')
    .replace(/\b(?:account|user|player|character)\s*(?:id|identifier|name)\s*[:=]\s*\S+/giu, '')
    .replace(/\b(?:password|token|secret|api[ _-]?key|credential)\s*[:=]\s*\S+/giu, '')
    .replace(/^\s*(?:[-*]|\d+[.)])\s+/gmu, ';')
    // A leading location/build context belongs to the following question. A
    // comma here does not request both a location fact and a separate mechanic.
    .replace(/(^|[.!?;]\s*)(\s*(?:at|in|on|as|for|with)\b[^.!?;\n]+?),\s*(?=(?:what|where|how|which|why|can|could|should|please|explain|describe|recommend)\b)/giu,
      (_match, boundary: string, context: string) => `${boundary}${context.replace(/\s+(?:and|plus|as well as)\s+|,/giu, ' ')} `);
  // A coordinated noun phrase such as "blade of wind and rain" requests one
  // relationship. Keep its terms together without assuming that any bare pair
  // ("Wind and Rain") names a single object. The marker also
  // requires full same-passage support; the broad-topic floor cannot admit half.
  let hasCoordinatedTarget = false;
  const requestBoundaries = [...STOP_WORDS, 'also', 'find', 'locate', 'obtain', 'acquire', 'equip', 'craft', 'buy',
    'upgrade', 'repair', 'activate', 'unlock', 'open', 'allocate', 'improve', 'describe', 'recommend', 'show', 'list'];
  const targetWord = String.raw`(?!(?:${requestBoundaries.join('|')})\b)\p{L}[\p{L}\p{N}'’\-]*`;
  // Generic relationship heads describe separate subjects, not a named object:
  // "effects of poison and bleeding" can be supported by two intact passages.
  const targetHeadWord = String.raw`(?!(?:${GENERIC_RELATIONSHIP_HEADS})\b)${targetWord}`;
  const coordinatedTitle = new RegExp(`(?<![\\p{L}\\p{N}'’\\-])(?:${targetWord}\\s+){0,3}${targetHeadWord}\\s+of\\s+(?:${targetWord}\\s+){1,4}and\\s+${targetWord}(?:\\s+${targetWord}){0,3}`, 'giu');
  // Preserve literal targets through list and detail decomposition. Reserve
  // a delimiter in this projection so input cannot forge a placeholder.
  const marker = '\u0000';
  const names: string[] = [];
  const protectedQuestion = question.replaceAll(marker, ' ').replace(/"[^"\n]{1,160}"|“[^”\n]{1,160}”/gu, title => {
    hasCoordinatedTarget ||= /\s+(?:and|plus|as well as)\s+|[,;]/iu.test(title);
    return marker + names.push(title) + marker;
  });
  const restore = (text: string) => names.length ? text.replace(new RegExp(marker + '(\\d+)' + marker, 'gu'),
    (_match, index) => names[Number(index) - 1]) : text;
  const topicalQuestion = protectedQuestion.replace(coordinatedTitle, target => {
    hasCoordinatedTarget = true;
    return target.replace(/\s+and\s+/giu, ' ');
  });
  const detailStart = /\b(?:including|covering|include|covers?)\s+|\bwith\s+(?=[^.!?]*(?:\band\b|;))/iu.exec(topicalQuestion);
  const subject = detailStart && topicalQuestion.slice(0, detailStart.index).replace(/[,\s]+$/u, '');
  const namedGoal = subject && requestedCompletionTitle(restore(subject), input.game, input.procedureFocus);
  const details = detailStart ? topicalQuestion.slice(detailStart.index + detailStart[0].length) : topicalQuestion;
  // A request to carry through whatever restrictions the guide supplies
  // qualifies the named procedure. Its actual restrictions remain bound
  // to the acquired actions. An explicit additional topic stays independent.
  const carryRestrictions = namedGoal && /^any (?:restrictions|conditions|limitations) (?:the |your )?(?:sources?|guides?) (?:gives?|lists?|mentions?|specif(?:y|ies))(?: for (?:completing|finishing) (?:the |this )?(?:job|mission|quest|task))?[.?!]?$/iu.test(details.trim());
  const requested = namedGoal ? subject + (carryRestrictions ? '' : '; ' + details) : details;
  const clauses = requested.split(/\s+(?:and|plus|as well as)\s+|[;,]|[.!?]\s+(?=(?:(?:also|then)\s+)?(?:what|where|how|which|why|can|could|should|please|explain|describe|recommend|show|list|tell)\b)/iu)
    .map(clause => restore(clause).replace(/^\s*(?:also|then)\s+(?=(?:what|where|how|which|why|can|could|should|please|explain|describe|recommend|show|list|tell)\b)/iu, ''))
    .filter(clause => gamingProcedureRequest(clause) || buildGamingRetrievalTerms({ game: input.game, prompt: clause }).requestTerms.length > 0);
  return { clauses, hasCoordinatedTarget };
}

const INGREDIENT_QUANTITY_FOLLOWUP = /^\s*how\s+(?:many|much)\s+of\s+each(?:\s+(?:ingredient|material))?(?:\s+do\s+(?:i|we)\s+need)?\s*[.!?]?\s*$/iu;

/** Ingredient identity and amounts are the same relation for one crafted item. */
function gamingRecipeTopic(clause: string): { topic: string; quantities: boolean } | undefined {
  const target = /^what\s+(?:goes\s+into\s+crafting|(?:ingredients?|materials?)\s+(?:do\s+(?:i|we)\s+need|(?:is|are)\s+(?:required|needed))\s+to\s+craft)\s+([^.!?;]{1,120})[.!?]?$/iu.exec(clause.trim());
  if (target) return { topic: target[1], quantities: false };
  const counts = /^how\s+(?:many|much)\s+of\s+each(?:\s+(?:part|ingredient|material))?\s+(?:do|should|must)\s+(?:i|we)\s+(?:need|use|bring)\s+to\s+(?:craft|make)\s+([^.!?;,]{1,120})[.!?]?$/iu.exec(clause.trim());
  if (counts && !/\b(?:or|and|without|instead|unless|except|only|before|after|with|if|when)\b/iu.test(counts[1]))
    return { topic: counts[1], quantities: true };
  const recipe = /^(?:(?:what\s+(?:is|are)|list|name)\s+(?:(?:the\s+)?(?:required\s+)?(?:crafting\s+)?(?:recipe|ingredients?(?:\s+with\s+(?:their\s+)?quantities)?))|(?:give|show)\s+me\s+the\s+recipe)\s+for\s+(?:crafting\s+)?([^.!?;]{1,120})[.!?]?$/iu.exec(clause.trim());
  if (!recipe) return;
  return { topic: recipe[1], quantities: /\b(?:recipe|quantities)\b/iu.test(recipe[0]) };
}

const OVERVIEW_PRESENTATION = /^I\s+(?:(?:just|mainly|mostly)\s+)?(?:want|would like)\s+(?:(?:an?|the)\s+)?(?:overview|summary|big picture)[.!]?$/iu;
const OVERVIEW_MATERIAL_CUE = new RegExp('\\b(?:' + GENERIC_RELATIONSHIP_HEADS + '|quantity|quantities|amounts?|ingredients?|prerequisites?|conditions?)\\b', 'iu');

/** Keep a single interrogative separate from declarative player framing. */
function singleGamingQuestion(input: GamingRetrievalPolicyInput, allowReportedProgress = false): { question: string; overview: boolean } | undefined {
  const prompt = withoutGamingQuestionLabel(input.prompt.replace(/https?:\/\/[^\s)]+/giu, ' '), input.game);
  const sentences = prompt.trim().split(/(?<=[.!?])\s+|\n+/u).map(sentence => sentence.trim());
  const questions = sentences.filter(sentence => sentence.endsWith('?'));
  if (questions.length !== 1 || sentences.length > 5) return;
  const framing = sentences.filter(sentence => sentence !== questions[0]);
  // Context can explain why the player asks. Retain independent requests and
  // any condition, restriction, order, or other material requirement.
  const recipe = gamingRecipeTopic(withoutGamingQuestionGame(questions[0], input.game));
  if (framing.some(sentence => !OVERVIEW_PRESENTATION.test(sentence)
    && ((!/^(?:I(?:\s+am|['’]m)\s+\p{L}+ing|I\s+(?:(?:have|am|feel)\b|need\s+(?:somewhere|something)\b))/iu.test(sentence)
      && !(recipe && /^my\s+[^.!?;,:]{1,150}\.$/iu.test(sentence) && !OVERVIEW_MATERIAL_CUE.test(sentence))
      && !(allowReportedProgress && isGamingReportedProgressStatement(sentence)))
      || /\b(?:also|and|or|you|not|never|without|only|if|unless|after|before|until|while|which|where|when|how|what|why)\b/iu.test(sentence)))) return;
  return { question: questions[0], overview: framing.some(sentence => OVERVIEW_PRESENTATION.test(sentence)) };
}

/** A static location question is distinct from a route or a progress-dependent next action. */
function checkedGamingLocation(input: GamingRetrievalPolicyInput, question: string | undefined, topic: string[],
  goals: readonly string[]): GamingRequestRequirement | undefined {
  if (!question || topic.length === 0 || topic.length > 8 || goals.length !== 1) return;
  const raw = withoutGamingQuestionGame(question, input.game);
  const target = /^(?:(?:where(?:abouts)?\s+(?:is|are)|where['’]s)|where\s+(?:can|do|should)\s+(?:I|we)\s+(?:find|locate|(?:search|look)\s+for))\s+([^,.!?;]{1,120})[?]?$/iu.exec(raw);
  const goal = /^(?:(?:find\s+)?(?:the\s+)?location\s+of\s+([^,.!?;]{1,120})|where\s+([^,.!?;]{1,120}?)\s+(?:is|are)\s+located)[.!?]?$/iu.exec(goals[0].trim());
  const subject = target?.[1];
  if (!subject || !goal || /\b(?:and|or|after|before|when|while|if|unless|except|only|without|closest|nearest|accessible)\b/iu.test(subject)) return;
  const terms = (name: string) => buildGamingClaimCoverageTerms({ game: input.game, prompt: name });
  const requested = terms(subject);
  if (requested.join(' ') !== topic.join(' ') || terms(goal[1] ?? goal[2]).join(' ') !== topic.join(' ')) return;
  return { requirement: 'requested location', relation: 'location', terms: topic };
}

/** Project the amount of a named resource required to craft a named item. */
function gamingMaterialAmountRequest(prompt: string, input: GamingRetrievalPolicyInput): GamingRequestRequirement | undefined {
  const value = withoutGamingQuestionGame(prompt.trim(), input.game).replace(/^what(?:['’]s|\s+is)\s+(?:the\s+)?/iu, '');
  const explicit = /^(?:the\s+)?(?:exact\s+)?(?:amount|number)\s+of\s+([^,;.!?]{1,80}?)\s+(?:(?:(?:needed|required)\s+)?to\s+(?:craft|make)|for\s+(?:crafting|making))\s+([^,;.!?]{1,120})[.!?]?$/iu.exec(value)
    ?? /^how\s+(?:much|many)\s+([^,;.!?]{1,80}?)\s+(?:(?:do\s+(?:I|we)\s+need|(?:is|are)\s+(?:needed|required))\s+to\s+(?:craft|make)|goes\s+into\s+(?:(?:a|the)\s+)?craftable)\s+([^,;.!?]{1,120})[.!?]?$/iu.exec(value);
  const scoped = /^if\s+(?:I|we)\s+want\s+to\s+(?:craft|make)\s+([^,;.!?]{1,120}),\s*how\s+(?:much|many)\s+([^,;.!?]{1,80}?)\s+(?:will\s+it\s+take|do\s+(?:I|we)\s+need)[.!?]?$/iu.exec(value);
  const item = explicit?.[2] ?? scoped?.[1];
  const resource = explicit?.[1] ?? scoped?.[2];
  if (!item || !resource || /\b(?:or|and|without|instead|unless|except|only|before|after|with|if|when)\b/iu.test(item + ' ' + resource)) return;
  const scope = { game: input.game, requestedVersion: input.requestedVersion };
  const terms = buildGamingClaimCoverageTerms({ ...scope, prompt: item });
  const ingredientResource = buildGamingClaimCoverageTerms({ ...scope, prompt: resource });
  if (terms.length && ingredientResource.length) return { requirement: 'required ingredient quantity',
    terms, relation: 'materials', ingredientQuantities: true, ingredientResource };
}

const EXECUTION_REQUEST_DETAIL = /\b(?:actions?|inputs?|steps?|buttons?|timing|order|trigger|perform|execute|press)\b/iu;
const EXECUTION_FOLLOWUP = /^(?:(?:what(?:['’]s|\s+are|\s+is)\s+(?:the\s+)?)?(?:timing|(?:ordered\s+)?inputs?|in order)|what\s+(?:comes\s+first|do\s+(?:I|we)\s+press\s+next))[.?!]?$/iu;

/** One named mechanic can own requested inputs, order, and timing together. */
function checkedGamingExecutionRequest(input: GamingRetrievalPolicyInput, topic: string[], goals: readonly string[],
  interpretation?: string): GamingRequestRequirement | undefined {
  if (topic.length === 0 || topic.length > 6 || !goals.some(goal => EXECUTION_REQUEST_DETAIL.test(goal))
    || !interpretation || gamingTermCoverage(interpretation, topic) !== 1 || !EXECUTION_REQUEST_DETAIL.test(interpretation)) return;
  const raw = withoutGamingQuestionGame(input.prompt.replace(/https?:\/\/[^\s)]+/giu, ' '), input.game);
  const event = /^(?:I(?:['’]ve|\s+have)\s+(?:had|seen))\s+([^.!?;,]{1,150})[.!]\s+/iu.exec(raw);
  const question = event && gamingTermCoverage(event[1], topic) === 1
    && !/\b(?:not|never|unless|before|after|only|while|and|or)\b/iu.test(event[1]) ? raw.slice(event[0].length) : raw;
  const attempt = /\s+if\s+I(?:['’]m|\s+am)\s+trying\s+to\s+([^?,;.!]{1,110})(?=\?)/iu.exec(question);
  const parts = (attempt && gamingTermCoverage(attempt[1], topic) === 1 ? question.replace(attempt[0], '') : question)
    .trim().split(/[.?!]\s+|,\s*|\s+and\s+/iu);
  if (parts.length > 4 || !EXECUTION_REQUEST_DETAIL.test(question) && !attempt
    || gamingTermCoverage(raw, topic) !== 1
    || parts.some(part => {
      const text = part.trim();
      if (OVERVIEW_MATERIAL_CUE.test(text)
        || /\b(?:if|unless|only|never|not|without|except|during|until|while|after|before|using|with|or|where|how much|how many)\b|\d/iu.test(text)) return true;
      const owned = gamingTermCoverage(text, topic) === 1
        && (EXECUTION_REQUEST_DETAIL.test(text) || /^to\s+(?:get|perform|trigger|execute)\s+/iu.test(text));
      return !owned && !EXECUTION_FOLLOWUP.test(text)
        && !/^how\s+do\s+(?:I|we)\s+trigger\s+it[.?!]?$/iu.test(text)
        && !(attempt && /^which\s+move\s+follows\s+[^.!?;]{1,80}[?]?$/iu.test(text));
    })) return;
  return { requirement: 'requested mechanic instructions', terms: topic, execution: true };
}

/** A validated supplied guide can answer an open "how does it work" topic. */
function checkedGamingSuppliedGuideOverview(input: GamingRetrievalPolicyInput, topic: string[],
  goals: readonly string[]): GamingRequestRequirement | undefined {
  const names = gamingGuideScopeGameNames(input.game);
  if (!names || !topic.length || !goals.length) return;
  const frame = new RegExp('^(?:using|according to|from) (?:the |that |this )?(?:guide|article|source)'
    + '(?: I (?:linked|shared|provided))?(?: for (?:' + names + '))?,\\s*', 'iu');
  const match = /^how (?:do|does)\s+(?:(?:the|this|these)\s+)?([^.!?,;]{1,100})\s+work[?]?$/iu.exec(input.prompt.trim().replace(frame, ''));
  if (!match || /\b(?:and|or|when|if|only|without|before|after|instead)\b/iu.test(match[1])) return;
  const raw = buildGamingClaimCoverageTerms({ game: input.game, prompt: match[1] });
  if (raw.length < 2 || raw.length > 5 || topic.length < raw.length) return;
  const terms = raw.map((term, i) => i === raw.length - 1 && term.endsWith('s') && !term.endsWith('ss')
    && topic[i] === term.slice(0, -1) ? topic[i] : term);
  if (terms.some((term, i) => topic[i] !== term)) return;
  return { requirement: 'requested topic', relation: 'subject', terms };
}

/** Resolve a descriptive place label only when it shares the named mechanic's
 * distinguishing word and the player's requested outcome remains explicit. */
function checkedGamingConditionalOutcome(input: GamingRetrievalPolicyInput, topic: string[],
  goals: readonly string[]): string[] | undefined {
  if (topic.length < 2 || topic.length > 6 || goals.length !== 1) return;
  const goal = /^necessary condition for\s+\p{L}+ing\s+([^.!?,;]{1,100})[.!?]?$/iu.exec(goals[0].trim());
  if (!goal) return;
  const raw = withoutGamingQuestionGame(input.prompt.trim(), input.game)
    .replace(/^if\s+(?:I(?:['’]m| am)|we are)\s+being\s+\p{L}+\s*,\s*/iu, '');
  const request = /^when\s+(?:can|do|will)\s+(?:I|we)\s+([^.!?,;]{1,120})\s+at\s+(?:the\s+)?(\p{L}{3,35})\s+(?:shop|garage|station|panel|menu)[?]?$/iu.exec(raw);
  if (!request || request[2].toLowerCase() !== topic.at(-1)
    || /\b(?:and|or|not|never|without|unless|except|while|after|before|only|if)\b/iu.test(request[1])) return;
  const result = buildGamingClaimCoverageTerms({ game: input.game, prompt: goal[1] });
  if (result.length >= 2 && result.length <= 6 && gamingTermCoverage(request[1], result) === 1) return result;
}

/** Condition requests need an acquired claim binding the named mechanic to
 * both the requested outcome and a necessary condition in one statement. */
export function gamingCoverageContainsRequiredCondition(input: GamingRetrievalPolicyInput, text: string): boolean {
  const intent = boundGamingCoverageIntent(input);
  if (!intent?.conditionalOutcome) return true;
  return text.split(/\n+|(?<=[.!?;])\s+/u).some(sentence => {
    const condition = /\s+(?:only\s+(?:if|when)|unless)\s+\S/iu.exec(sentence);
    return Boolean(condition && gamingRequestedConditionalOutcomeMatches(input, sentence.slice(0, condition.index)));
  });
}

/** Bind the outcome's owner before comparing its accompanying condition. */
export function gamingRequestedConditionalOutcomeMatches(input: GamingRetrievalPolicyInput, action: string): boolean {
  const requested = boundGamingCoverageIntent(input)?.conditionalOutcome;
  if (!requested) return false;
  const entity = mechanicSubject({ requirement: 'requested topic', terms: requested.owner });
  return entity.test(action) && gamingTermCoverage(action, requested.outcome) === 1
    && !/\b(?:not|never|unknown|perhaps|could|might|guide|tutorial)\b|\?/iu.test(action);
}

/** Overflow asks for a narrower scope; it never silently omits requested facts. */
export function gamingRequestRequirementLimitExceeded(input: GamingRetrievalPolicyInput): boolean {
  const { clauses } = gamingRequestClauses(input);
  return clauses.length + Number(Boolean(requestedDisembarkation(input))) > 8 || clauses.some(clause => {
    const count = gamingRequestedActionCount(clause);
    return count !== undefined && (count < 1 || count > 8);
  });
}

/** Missing gameplay scope or unresolved references cannot be supplied by retrieved text. */
export function gamingRequestScopeUnresolved(input: GamingRetrievalPolicyInput): boolean {
  const scoped = gamingScopedRequest(input.prompt);
  if (/\bwhere\s+(?:can|do)\s+(?:i|we)\s+(?:find|obtain|buy|collect)\s+them\b|\bits\s+first\s+(?:zero|one|two|three|four|five|six|seven|eight|nine|ten|\d+)\s+(?:(?:concrete|ordered)\s+)?actions?\b/iu.test(scoped)) return true;
  const generic = new Set('list find identify required materials prerequisites requirements mechanics actions needed its them three one two four five six seven eight nine ten'.split(' '));
  const terms = buildGamingClaimCoverageTerms(input);
  return terms.length === 0 || terms.every(term => generic.has(term) || /^\d+$/u.test(term));
}

/** Resolve a single player's named conversion and its explicit input. */
function requestedGamingConversion(input: GamingRetrievalPolicyInput): GamingRequestRequirement | undefined {
  if (input.mode !== 'guide') return;
  const game = input.game && resolveGamingRegistryGame(input.game);
  const names = [...new Set([input.game, game && game.name, ...(game ? game.aliases : [])].filter((name): name is string => Boolean(name)))];
  const qualifier = names.length && new RegExp(String.raw`\s+in\s+(?:the game\s+)?(?:${names.map(gamingRegistryLiteralPattern).join('|')})(?=\s*[.!?]|\s*$)`, 'giu');
  const prompt = (qualifier ? input.prompt.replace(qualifier, '') : input.prompt).trim()
    .replace(/^(?:(?:all right|alright|ok(?:ay)?|sure)[,.!]\s+|quick (?:one|question)[.!]\s+){0,2}/iu, '');
  const direct = /^what does ([^,.!?;\n]{2,100}?) do to ([^,.!?;\n]{2,100})[.!?]?$/iu.exec(prompt);
  const followup = /^(?:i(?:['’]ve)?\s+)?(?:got|have)\s+(?:(?:a |an )?(?:pile|stack|lot) of )?([^,.!?;\n]{2,100})\.\s+what can i (?:turn|convert|transform|transmute) it into with ([^,.!?;\n]{2,100})[.!?]?$/iu.exec(prompt);
  const mechanic = direct?.[1] ?? followup?.[2];
  const material = direct?.[2] ?? followup?.[1];
  if (!mechanic || !material || direct && !CONVERSION_NAME.test(mechanic)
    || /\b(?:and|or|but|not|with|without|from|in|only|if|when)\b/iu.test(mechanic + ' ' + material)) return;
  const terms = gamingLexicalTokens(mechanic);
  const conversionInput = gamingClaimWords(material);
  if (terms.length >= 2 && terms.length <= 5 && conversionInput) return {
    requirement: 'requested conversion', relation: 'subject', terms, conversionInput
  };
}

/** Facets that a later clause can ask about a subject named before it. */
export type GamingSubjectContinuationFacet = 'rewards' | 'activities';

/** A later clause can ask for a closed facet of the subject that the first
 * clause names, by a pronoun or by ellipsis. Only these closed frames carry
 * that subject forward. Any other wording keeps its own words. What content
 * an edition or pass includes is its contents, not its activities. */
const SUBJECT_CONTINUATION_FACETS: ReadonlyArray<{ facet: GamingSubjectContinuationFacet; frame: RegExp }> = [
  { facet: 'rewards', frame: /^what\s+(?:can|do|does|will|would|could)\s+(?:i|we|you|players?)\s+(?:earn|get|receive|gain|win|unlock|obtain)\s+(?:by|for|from|after|upon)\s+(?:completing|finishing|clearing|beating)\s+(?:them|it|one|each(?:\s+one)?)$/iu },
  { facet: 'rewards', frame: /^what\s+(?:are\s+|is\s+)?(?:the\s+)?rewards?\s+(?:(?:are|is)\s+(?:there|given|granted|awarded)\s+)?(?:for|from)\s+(?:completing|finishing|clearing|beating)\s+(?:them|it|one|each(?:\s+one)?)$/iu },
  { facet: 'rewards', frame: /^what\s+(?:are|is)\s+(?:their|its)\s+rewards?$/iu },
  { facet: 'activities', frame: /^what\s+(?:(?:types?|kinds?|sorts?)\s+of\s+)?(?:activities|objectives|missions|tasks|challenges)\s+(?:are|is)\s+(?:involved|included|required)(?:\s+in\s+(?:them|it|each(?:\s+one)?))?$/iu },
  { facet: 'activities', frame: /^what\s+(?:(?:types?|kinds?|sorts?)\s+of\s+)?(?:activities|objectives|missions|tasks|challenges)\s+(?:do|does)\s+(?:they|it)\s+(?:involve|include|require)$/iu }
];

function gamingSubjectContinuationFacet(clause: string): GamingSubjectContinuationFacet | undefined {
  const words = clause.trim().replace(/^(?:and|also|then)\s+/iu, '').replace(/[.?!]+$/u, '').replace(/\s+/gu, ' ');
  return SUBJECT_CONTINUATION_FACETS.find(({ frame }) => frame.test(words))?.facet;
}

/** The subject that a closed continuation frame refers to: the target of
 * the first clause's own requirement. That requirement must already have
 * read the clause's predicate, as a procedure, location or function does,
 * or the clause must ask what the subject is. Any other first clause keeps
 * its words, so a verb never becomes part of the subject. The target is
 * two to five words that the player wrote together. */
function gamingContinuationAntecedent(read: GamingRequestRequirement | readonly GamingRequestRequirement[],
  clause: string): string[] | undefined {
  const found = [read].flat();
  const requirement = found.length === 1 ? found[0] : undefined;
  if (!requirement || requirement.terms.length < 2 || requirement.terms.length > 5) return;
  const typed = requirement.procedure !== undefined || requirement.relation === 'location' || requirement.relation === 'function';
  const definition = Object.keys(requirement).every(key => key === 'requirement' || key === 'terms')
    && /^what(?:['’]s|\s+(?:is|are))\s/iu.test(clause.trim());
  if (!typed && !definition) return;
  return new RegExp(String.raw`(?<![\p{L}\p{N}])` + requirement.terms.map(gamingRegistryLiteralPattern).join(String.raw`[\s-]+`)
    + String.raw`(?![\p{L}\p{N}])`, 'iu').test(clause) ? [...requirement.terms] : undefined;
}

/** Build bounded factual clauses and procedure intents while retaining named topic anchors.
 * Without subject facets, a later clause keeps the words that the player wrote. */
export function buildGamingRequestRequirements(input: GamingRetrievalPolicyInput,
  options: { subjectFacets?: boolean } = {}): GamingRequestRequirement[] {
  const intent = boundGamingCoverageIntent(input);
  if (intent) return [...intent.requirements];
  const conversion = requestedGamingConversion(input);
  if (conversion) return [conversion];
  if (input.mode === 'guide') {
    const question = singleGamingQuestion(input)?.question ?? input.prompt;
    const amount = gamingMaterialAmountRequest(question, input);
    if (amount) return [amount];
  }
  const { clauses, hasCoordinatedTarget } = gamingRequestClauses(input);
  const disembarkation = requestedDisembarkation(input);
  if (clauses.length + Number(Boolean(disembarkation)) > 8) return [];
  const subject = gamingScopedRequest(input.prompt).split(/\b(?:including|covering|include|covers?)\s+/iu, 1)[0];
  const genericTerms = new Set('identify list required materials prerequisites requirements actions needed its them concrete ordered'.split(' '));
  const coverageTerms = (prompt: string) => buildGamingClaimCoverageTerms({
    game: input.game, requestedVersion: input.requestedVersion, prompt
  });
  const topicTerms = coverageTerms(subject).filter(term => !genericTerms.has(term));
  let hasAtomicTarget = false;
  let completing = false;
  const readClause = (clause: string, index: number): GamingRequestRequirement | GamingRequestRequirement[] => {
    const recipe = gamingRecipeTopic(clause);
    const quantitiesFollow = INGREDIENT_QUANTITY_FOLLOWUP.test(clauses[index + 1] ?? '');
    if (recipe) {
      const terms = coverageTerms(recipe.topic);
      if (terms.length) {
        const ingredientQuantities = recipe.quantities || quantitiesFollow;
        return { requirement: ingredientQuantities ? 'required ingredients and quantities' : 'required ingredients',
          terms, relation: 'materials', ingredientQuantities };
      }
    }
    if (index > 0 && INGREDIENT_QUANTITY_FOLLOWUP.test(clause) && gamingRecipeTopic(clauses[index - 1])) return [];
    // A list can share its predicate. Only a complete, explicitly named
    // sibling passes the same owner parser. Never spread a frontend guess.
    const direct = requestedCompletionTitle(clause, input.game, input.procedureFocus);
    const sibling = completing && (clause.includes('"') || clause.includes('“'))
      ? requestedCompletionTitle('complete ' + clause.trim(), input.game) : undefined;
    const completionTitle = direct ?? sibling;
    completing = Boolean(completionTitle && clause.includes(completionTitle)
      && (clause.includes('"') || clause.includes('“')));
    if (completionTitle) {
      const terms = gamingLexicalTokens(completionTitle).filter(term => !STOP_WORDS.has(term));
      if (terms.length) return { requirement: 'mission or quest completion', terms, completionTitle };
    }
    const patch = gamingPatchChangeRequest(clause);
    if (patch) {
      const { balance, topic } = patch;
      const scopedTopic = input.platform?.trim() ? topic.replace(new RegExp(
        '\\b(?:on|for)\\s+(?:the\\s+)?' + gamingRegistryLiteralPattern(input.platform.trim()) + '(?=\\s|[?.!,]|$)', 'giu'), ' ') : topic;
      const focus = coverageTerms(scopedTopic)
        .filter(term => !/^(?:pc|steam)$/u.test(term));
      if (!focus.length) return { requirement: balance ? 'combat balance changes' : 'release changes',
        terms: balance ? ['balance'] : coverageTerms(clause),
        relation: 'patch', patchScope: balance ? 'balance' : 'release' };
      return { requirement: 'requested patch topic', terms: focus, relation: 'patch', patchScope: 'topic' };
    }
    const execution = /^(?:please\s+)?(?:explain\s+)?how\s+(?:(?:do|can|should)\s+(?:i|we|you)|to)\s+(?:perform|execute)\s+([^.!?]{1,120})[.!?]?$/iu.exec(clause.trim());
    if (execution) {
      const terms = coverageTerms(execution[1]);
      if (terms.length) return { requirement: 'requested mechanic instructions', terms, execution: true };
    }
    const mechanic = /\b(?:what\s+(?:are|is)\s+(.{1,120}?)\s+(?:used for\b|for(?=\s*[.!?]|$))|what\s+(?:do|does)\s+(.{1,120}?)\s+(?:actually\s+)?do\b|how\s+(?:do|does)\s+(?!(?:i|we|you)\b)(.{1,120}?)\s+work\b|why\s+(?:would|should)\s+(?:i|we)\s+use\s+([^.!?]{1,120})|(?:the\s+)?(?:purpose|function)\s+of\s+([^.!?]{1,120}))/iu.exec(clause);
    const strategy = /\bstrategy\s+(?:for|against|to (?:defeat|beat))\s+([^.!?]{1,120})/iu.exec(clause);
    // A subject match alone cannot answer a request for its whereabouts.
    // Keep material sourcing on its existing per-material acquisition path.
    const location = /^where\s+(?:can|do)\s+(?:i|we)\s+(?:find|locate)\s+(?!materials\s+for\b)([^.!?]{1,120})[.?!]?$/iu.exec(clause.trim())
      ?? (/\band\s+what\s+(?:is|are|do|does)\b/iu.test(input.prompt)
        && /^where\s+(?:is|are)\s+([^.!?]{1,120})/iu.exec(clause.trim()));
    const target = mechanic?.slice(1).find(Boolean) ?? strategy?.[1] ?? (location ? location[1] : undefined);
    if (target) {
      const terms = coverageTerms(target);
      const suffix = mechanic && clause.slice(mechanic.index + mechanic[0].length).split(/[?!.\n]/u, 1)[0].trim();
      const condition = suffix && (gamingDetachedQualification(suffix) || /^when\b/iu.test(suffix)) ? suffix : undefined;
      if (terms.length) return { requirement: mechanic && clauses.length > 1 && /^how\s+does\b/iu.test(clause.trim())
        ? 'requested topic ' + (index + 1) : mechanic ? 'requested function' : strategy ? 'requested strategy' : 'requested location',
        terms, ...(condition ? { condition } : {}), relation: mechanic ? 'function' : strategy ? 'strategy' : 'location' };
    }
    // Relational question framing describes the requested facts; it is not a
    // word that an independently acquired passage must repeat verbatim.
    const topicalClause = clause.replace(new RegExp(`\\b(?:${GENERIC_RELATIONSHIP_HEADS})\\s+of\\s+`, 'giu'), '');
    const explicitActions = gamingRequestedActionCount(clause);
    const procedure = explicitActions !== undefined ? 'start' as const : gamingProcedureRequest(clause);
    const equipmentUpgrade = input.mode === 'guide' ? requestedEquipmentUpgrade(topicalClause) : undefined;
    const operationSetting = input.mode === 'guide' && !procedure
      ? OPERATION_SETTING_REQUEST.exec(topicalClause)?.[1].toLowerCase().replace(/\s+/gu, ' ') : undefined;
    const minimumActions = explicitActions ?? (procedure === 'start' && FIRST_STEPS.test(clause) ? 2 : undefined);
    const relation = /^where\s+(?:can|do)\s+(?:i|we)\s+(?:find|obtain|buy|collect)\s+materials\s+for\b/iu.test(topicalClause.trim()) ? 'acquisition' as const
      : /\bwhat\s+materials\s+do\s+(?:i|we)\s+need\s+for\b|\b(?:identify|list|describe)\s+(?:the\s+)?required\s+materials\b/iu.test(topicalClause) ? 'materials' as const : undefined;
    const atomic = gamingLiteralAcquisitionTitle(clause);
    hasAtomicTarget ||= atomic;
    let terms = coverageTerms(topicalClause)
      .filter(term => !['recommend', 'recommended', 'recommendation', 'recommendations', 'provide', 'describe', 'including', 'include', 'cover', 'covering'].includes(term))
      .filter(term => !/[0-9]{6,}/u.test(term));
    if (relation) terms = terms.filter(term => !genericTerms.has(term));
    if (atomic) terms = terms.filter(term => !['find', 'obtain', 'buy', 'acquire', 'locate'].includes(term));
    if (atomic && FIRST_ACTIONS.test(clause) && !terms.includes('first')) terms.push('first');
    if (procedure && !terms.length) terms = topicTerms;
    if (relation && !terms.length) terms = topicTerms;
    // This finite diagnostic vocabulary supplies labels only when explicitly
    // requested. It adds no mandatory facets and contains no player/source text.
    const clauseWords = new Set(terms);
    const canonical = [
      { label: 'weapon configuration', words: ['weapon', 'configuration'] },
      { label: 'stat allocation', words: ['stat', 'allocation'] },
      { label: 'stat allocation', words: ['stats', 'allocation'] },
      { label: 'team composition', words: ['team', 'composition'] },
      { label: 'upgrade route', words: ['upgrade', 'route'] },
      { label: 'equipment selection', words: ['equipment', 'selection'] },
      { label: 'skill selection', words: ['skill', 'selection'] }
    ].find(facet => facet.words.every(word => clauseWords.has(word)));
    return { requirement: canonical?.label ?? `requested topic ${index + 1}`, terms, ...(procedure ? { procedure } : {}),
      ...(minimumActions !== undefined ? { minimumActions } : {}), ...(relation ? { relation } : {}),
      ...equipmentUpgrade, ...(operationSetting ? { operationSetting } : {}) };
  };
  // The first clause's own requirement names the subject that a closed
  // continuation frame refers to. A list of subjects is never one antecedent.
  let antecedent: string[] | undefined;
  const requirements = clauses.flatMap<GamingRequestRequirement>((clause, index) => {
    // Every clause between the antecedent and this one must itself be a
    // continuation, so a pronoun can never reach past another subject.
    const facet = antecedent && index > 0 && clauses.slice(1, index + 1).every(gamingSubjectContinuationFacet)
      ? gamingSubjectContinuationFacet(clause) : undefined;
    if (antecedent && facet) return { requirement: `requested topic ${index + 1}`, terms: [...antecedent], relation: 'facet', facet };
    const read = readClause(clause, index);
    if (index === 0 && options.subjectFacets !== false && clauses.length > 1 && !hasCoordinatedTarget) {
      antecedent = gamingContinuationAntecedent(read, clause);
    }
    return read;
  }).filter(requirement => requirement.terms.length > 0 && requirement.requirement.length > 0);
  if (disembarkation) requirements.push({
    requirement: 'next action after disembarkation', terms: ['boat'], disembarkation
  });
  if (requirements.length === 1 && !hasAtomicTarget && !hasCoordinatedTarget && !requirements[0].procedure
    && !requirements[0].operationSetting && !requirements[0].relation && !isGamingSemanticCoverageRequirement(requirements[0])) {
    const named = namedGuideSubject(input);
    if (named) return [named];
  }
  // A coordinated target is one atomic request, not two independently supported facts.
  return (requirements.length > 1 || hasAtomicTarget || hasCoordinatedTarget && requirements.length === 1
    || requirements.some(requirement => requirement.procedure || requirement.relation || requirement.operationSetting
      || isGamingSemanticCoverageRequirement(requirement)))
    && requirements.every(requirement => requirement.terms.length >= 1)
    ? requirements.map((requirement, index) => ({ ...requirement,
      requirement: requirements.filter(entry => entry.requirement === requirement.requirement).length > 1
        ? `${requirement.requirement} (requested topic ${index + 1})` : requirement.requirement })) : [];
}

export interface GamingCoverageIntent {
  question: string;
  game?: string;
  requestedVersion?: string;
  mode?: GamingRetrievalPolicyInput['mode'];
  focusTerms: readonly string[];
  requirements: readonly GamingRequestRequirement[];
  overview?: boolean;
  conditionalOutcome?: { owner: string[]; outcome: string[] };
  /** The frontend named the subject of a question whose wording was not recognised. */
  hintedSubject?: boolean;
}

/** Plain words of bounded length. They can carry no markup, link or citation. */
export function gamingBoundedWords(terms: readonly string[]): string {
  return terms.slice(0, 8).reduce((words, term) => words.length + term.length < 80 ? (words + ' ' + term).trim() : words, '');
}

/** The parts of a question whose subject the frontend named, as the server
 * reads them from the player's own words. The hint decides only whether the
 * sources are about the question. No word comparison ties these parts to a
 * passage and they admit no evidence. The final selection reports which of
 * them the selected sources do not state. */
export function gamingHintedRequestParts(input: GamingRetrievalPolicyInput): GamingRequestRequirement[] {
  return boundGamingCoverageIntent(input)?.hintedSubject
    ? buildGamingRequestRequirements({ ...input, coverageIntent: undefined }, { subjectFacets: false }) : [];
}

/** A subject the frontend named must appear in full. Other topics keep the half-match rule. */
export function gamingCoverageTermThreshold(input: GamingRetrievalPolicyInput): number {
  return boundGamingCoverageIntent(input)?.hintedSubject ? 1 : 0.5;
}

function boundGamingCoverageIntent(input: GamingRetrievalPolicyInput): GamingCoverageIntent | undefined {
  const intent = input.coverageIntent;
  return intent?.question === input.prompt && intent.game === input.game && intent.requestedVersion === input.requestedVersion
    && intent.mode === input.mode ? intent : undefined;
}

/** A location attributed to matching frontend scope and the original question. */
export function gamingCheckedLocationRequirement(input: GamingRetrievalPolicyInput): GamingRequestRequirement | undefined {
  const requirements = boundGamingCoverageIntent(input)?.requirements;
  return requirements?.length === 1 && requirements[0].relation === 'location' ? requirements[0] : undefined;
}

/** Project frontend goals once when the original bounds the same subject and
 * material requirements. Leave other wording to compatibility parsing. */
export function resolveGamingCoverageIntent(input: GamingRetrievalPolicyInput, topic: string | undefined,
  goals: readonly string[] | undefined, context?: { interpretation?: string; suppliedGuide?: boolean }): GamingCoverageIntent | undefined {
  if (!goals?.length) return;
  const proposed = { ...input, prompt: goals.join('; '), coverageIntent: undefined };
  if (gamingRequestRequirementLimitExceeded(proposed)) return;
  const requirements = buildGamingRequestRequirements(proposed);
  const bound = { question: input.prompt, game: input.game, requestedVersion: input.requestedVersion, mode: input.mode };
  const terms = (prompt: string) => buildGamingClaimCoverageTerms({ ...input, prompt, coverageIntent: undefined });
  const topicTerms = topic ? terms(topic) : [];
  const execution = input.mode === 'guide' && checkedGamingExecutionRequest(input, topicTerms, goals, context?.interpretation);
  if (execution) return { ...bound, requirements: [execution], focusTerms: execution.terms };
  const guide = input.mode === 'guide' && context?.suppliedGuide && checkedGamingSuppliedGuideOverview(input, topicTerms, goals);
  if (guide) return { ...bound, requirements: [guide], focusTerms: guide.terms };
  const outcome = input.mode === 'guide' && context?.interpretation && checkedGamingConditionalOutcome(input, topicTerms, goals);
  if (outcome) {
    return { ...bound, requirements: [], focusTerms: [...new Set([...topicTerms, ...outcome])],
      conditionalOutcome: { owner: topicTerms, outcome } };
  }
  const question = singleGamingQuestion(input);
  const location = input.mode === 'guide' && checkedGamingLocation(input,
    (question ?? singleGamingQuestion(input, true))?.question, topicTerms, goals);
  if (location) return { ...bound, requirements: [location], focusTerms: location.terms };
  const { clauses } = gamingRequestClauses(input);
  const singleRecipe = requirements.length === 1 && requirements[0].ingredientQuantities !== undefined ? requirements[0] : undefined;
  const contextualRecipe = question && gamingRecipeTopic(withoutGamingQuestionGame(question.question, input.game));
  if (contextualRecipe?.quantities && topic && goals.length === 1 && /\b(?:quantity|quantities|number|amount)\b/iu.test(goals[0])) {
    const item = terms(contextualRecipe.topic);
    const named = terms(topic.replace(/\s+recipe$/iu, ''));
    if (item.length && item.join(' ') === named.join(' ') && gamingTermCoverage(goals[0], item) === 1) {
      const requirement: GamingRequestRequirement = {
        requirement: 'required ingredients and quantities', terms: item, relation: 'materials', ingredientQuantities: true
      };
      return { ...bound, requirements: [requirement], focusTerms: item };
    }
  }
  if (singleRecipe && (clauses.length === 1 || clauses.length === 2 && INGREDIENT_QUANTITY_FOLLOWUP.test(clauses[1]))) {
    const rawRecipe = gamingRecipeTopic(clauses[0]);
    if (rawRecipe) {
      // Only item and cardinality can pass this projection. The full question
      // still owns access, version, conditions and independently requested goals.
      const item = terms(rawRecipe.topic);
      if (item.join(' ') !== singleRecipe.terms.join(' ')
        || (rawRecipe.quantities || clauses.length === 2) !== singleRecipe.ingredientQuantities
        || topic && (!topicTerms.length || !topicTerms.every(term => item.includes(term)))) return;
      return { ...bound, requirements, focusTerms: singleRecipe.terms };
    }
  }
  const requestedAmount = question && gamingMaterialAmountRequest(question.question, input);
  if (singleRecipe?.ingredientResource && requestedAmount?.ingredientResource
    && singleRecipe.terms.join(' ') === requestedAmount.terms.join(' ')
    && (singleRecipe.ingredientResource.join(' ') === requestedAmount.ingredientResource.join(' ')
      || requestedAmount.ingredientResource.length === 1 && singleRecipe.ingredientResource.at(-1) === requestedAmount.ingredientResource[0])
    && (!topic || singleRecipe.terms.every(term => topicTerms.includes(term)))) {
    return { ...bound, requirements: [requestedAmount], focusTerms: [...requestedAmount.terms, ...requestedAmount.ingredientResource] };
  }
  // An explicit overview preference and the same named subject in a single
  // unqualified question can resolve conversational phrasing. The goal can
  // name topics to discuss, while source support decides what can be delivered.
  if (question?.overview && input.mode === 'guide' && topicTerms.length > 0 && gamingTermCoverage(question.question, topicTerms) === 1
    && /^what(?:['’]s|\s+(?:is|are))\s+/iu.test(question.question)
    && !/\b(?:and|or|not|without|only|if|unless|except|before|after|where|when|how|which)\b|[",:;\d]/iu.test(question.question)
    && !OVERVIEW_MATERIAL_CUE.test(question.question)
    && !buildGamingRequestRequirements({ ...input, prompt: question.question }).length
    && goals.some(goal => requestsGamingGuideOverview({ ...input, prompt: goal }))) {
    return { ...bound, requirements: [], focusTerms: topicTerms, overview: true };
  }
  if (gamingRequestRequirementLimitExceeded(input) || gamingRequestScopeUnresolved(input)) return;
  const requested = buildGamingRequestRequirements(input);
  const requestedTerms = terms(input.prompt);
  const proposedTerms = terms(proposed.prompt);
  // Unfamiliar wording: no part of the question parsed as a recognised
  // request, so each part would need its every word in a source. The frontend
  // names the subject instead, in at least two words the player wrote, and
  // that subject must appear in full. What the player writes after naming it
  // must mention it too: a later sentence about something else may be another
  // request, and a hint cannot set that aside. The hint decides only whether
  // the sources are about the question. Its parts stay the server's reading
  // of the player's words, and the final selection reports which of them the
  // passages do not state.
  const subject = topicTerms.filter(term => requestedTerms.includes(term));
  // One subject is named whole inside one part of the question. A topic whose
  // words are spread over several parts labels several subjects, and each of
  // those parts stays a request the sources must answer on its own. A named
  // subject's parts keep the player's own words, as its hinted parts do, so
  // a later part about the same subject is reported as not stated rather
  // than withholding the parts that the sources do state.
  const lexical = buildGamingRequestRequirements(input, { subjectFacets: false });
  if (input.mode === 'guide' && subject.length >= 2 && lexical.length > 0
    && lexical.every(requirement => Object.keys(requirement).every(key => key === 'requirement' || key === 'terms'))
    && lexical.some(requirement => subject.every(term => requirement.terms.includes(term)))) {
    const sentences = input.prompt.split(/(?<=[.?!])\s+/u).map(sentence => gamingLexicalTokens(sentence));
    const named = sentences.findIndex(words => subject.every(term => words.includes(term)));
    if (named >= 0 && sentences.slice(named + 1).every(words => !words.length || subject.some(term => words.includes(term)))) {
      return { ...bound, requirements: [], focusTerms: subject, hintedSubject: true };
    }
  }
  if (topic && (!topicTerms.length || topicTerms.some(term => !requestedTerms.includes(term) || !proposedTerms.includes(term)))) return;
  const typed = requested.length > 0 && requested.every(requirement => requirement.relation || requirement.procedure
    || isGamingSemanticCoverageRequirement(requirement) || requirement.operationSetting);
  if (typed) {
    const signature = ({ requirement: _label, ...shape }: GamingRequestRequirement) => JSON.stringify(shape);
    const expected = requested.map(signature).sort();
    if (requirements.length !== expected.length || requirements.map(signature).sort().some((value, index) => value !== expected[index])) return;
    return { ...bound, requirements, focusTerms: [...new Set(requirements.flatMap(requirement => requirement.terms))] };
  }
  // An open-ended overview has one subject and no independently requested
  // facets. Its frontend goals can describe useful aspects without creating
  // new coverage obligations for the acquired guide.
  if (!requested.length && clauses.length === 1 && requestsGamingGuideOverview(input)
    && topicTerms.length > 0 && topicTerms.length === requestedTerms.length
    && !requirements.some(requirement => requirement.procedure || isGamingSemanticCoverageRequirement(requirement))) {
    return { ...bound, requirements: [], focusTerms: topicTerms };
  }
}
