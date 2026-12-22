import { GAMING_QUESTION_READ } from './gamingPlayerContext.js';
import { classifyGamingQuestionFreshness, GAMING_HISTORICAL_SCOPE, isGamingPatchChangeQuestion, requiresGamingLiveCurrentness, type GamingFreshnessRequirement, type GamingQuestionFreshness } from './gamingQuestionFreshnessPolicy.js';
import { gamingPlatformEvidenceMatchesRequest, gamingProsePlatformDeclarationPattern, normalizeGamingPlatformIdentity } from './gamingPlatformIdentity.js';
import { gamingAcquiredGameDeclarationPattern } from './gamingGameDeclaration.js';
import { readGamingAcquiredRelease, withoutLooseQuoteMarks, withoutOpenEditionClaims } from './gamingAcquiredIdentity.js';
import { resolveGamingRequestEdition, gamingEditionEvidenceMatchesRequest, gamingRequestTargetsExtraContent, canQualifyGamingUnrequestedEdition, normalizeGamingEditionIdentity, normalizeGamingGameIdentity, type GamingEditionRequestContext } from './gamingGameIdentity.js';
import { readGamingRegistryEditionScope, normalizeGamingRegistryEdition, gamingRegistryEditionKind, gamingRegistrySourceGameMatchesRequest, detectGamingRegistryAlias,
  gamingApplicabilityAssertionText, gamingApplicabilityAssertionContext, gamingRegistryEditionNames, gamingRegistryLiteralPattern } from './gamingGameRegistry.js';
import type { GamingEvidenceUnit } from './gamingEvidenceUnits.js';
import { isGamingDocumentMetadataUnit, readGamingEvidenceUnits, selectGamingEditionScopedEvidence, selectGamingGameScopedDocument } from './gamingStructuralEvidence.js';
import { runGamingCurrentnessAdapter, combineGamingCurrentnessEvidence, GAMING_CURRENTNESS_ADAPTER_VERSION,
  type GamingCurrentnessAdapterResult, type GamingCurrentnessDocumentMetadata } from './gamingCurrentnessAdapters.js';
import { gamingApplicabilityScopeRequired, evaluateGamingGuideApplicability, isGamingGameplayFreshnessEvidence, type GamingGuideApplicability } from './gamingGuideApplicability.js';
import { sanitizeGamingSourceUrl } from './gamingSourceAcquisitionCore.js';
import { REVIEWED_GAMING_SOURCE_RULES, gamingRuleAuthority,
  type GamingReviewedSourceRule, type GamingSourceCategory, type GamingSourceAuthority, type GamingSourceCurrentness } from './gamingCurrentnessRegistry.js';
export { REVIEWED_GAMING_SOURCE_RULES } from './gamingCurrentnessRegistry.js';
export type { GamingReviewedSourceRule, GamingSourceCategory, GamingSourceAuthority, GamingSourceCurrentness } from './gamingCurrentnessRegistry.js';

export const GAMING_FRESHNESS_POLICY_VERSION = 'gaming-hybrid-freshness-v1';
export const GAMING_SOURCE_POLICY_VERSION = 'gaming-hybrid-source-policy-v2';
/** These are revalidation deadlines, never evidence that a claim is correct. */
export const GAMING_FRESHNESS_DEFAULTS = Object.freeze({
  stable: 30 * 24 * 60 * 60 * 1_000,
  patch_sensitive: 6 * 60 * 60 * 1_000,
  seasonal: 6 * 60 * 60 * 1_000,
  live_status: 60 * 1_000,
  maxEvidence: 20,
  maxMetadataChars: 32_000
});

export type { GamingQuestionFreshness } from './gamingQuestionFreshnessPolicy.js';
export { classifyGamingQuestionFreshness } from './gamingQuestionFreshnessPolicy.js';
export type GamingFreshnessStatus = 'current' | 'stale' | 'unverified' | 'not_applicable' | 'conflicting';
export interface GamingSourcePolicyAssessment {
  policyVersion: typeof GAMING_SOURCE_POLICY_VERSION;
  ruleId?: string;
  category: GamingSourceCategory;
  authority: GamingSourceAuthority;
  currentness: GamingSourceCurrentness;
  durableAllowed: boolean;
  autoStoreAllowed: boolean;
}

// Only a whole reviewed alias selects the same rule set. Preserve the submitted
// game on requests and receipts, including the exact scope of unknown titles.
const reviewedGame = (game: string) => detectGamingRegistryAlias(game, true, true)?.name ?? game;

/** Does not replace the resolver's DNS, redirect, credential, query, and transport checks. */
export function assessGamingSourcePolicy(url: string, game: string,
  rules: readonly GamingReviewedSourceRule[] = REVIEWED_GAMING_SOURCE_RULES): GamingSourcePolicyAssessment {
  const fallback: GamingSourcePolicyAssessment = { policyVersion: GAMING_SOURCE_POLICY_VERSION,
    category: 'unreviewed', authority: 'unreviewed', currentness: 'none', durableAllowed: true, autoStoreAllowed: false };
  let parsed: URL;
  try { parsed = new URL(url); } catch { return { ...fallback, durableAllowed: false }; }
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password || (parsed.port && parsed.port !== '443')
    || /%(?:2f|5c|2e)/iu.test(parsed.pathname) || parsed.pathname.includes('\\')) return { ...fallback, durableAllowed: false };
  const identity = normalizeGamingGameIdentity(reviewedGame(game));
  const rule = rules.slice(0, 100).find(candidate => normalizeGamingGameIdentity(candidate.game) === identity
    && candidate.hosts.includes(parsed.hostname.toLowerCase())
    && (candidate.currentness !== 'current_index' || !parsed.search)
    && (candidate.pathMatch === 'exact' ? parsed.pathname === candidate.path
      : candidate.path.endsWith('/') && parsed.pathname.startsWith(candidate.path)));
  if (!rule) return fallback;
  const authority = gamingRuleAuthority(rule);
  const durableAllowed = rule.durableAllowed && rule.category !== 'official_status' && rule.currentness !== 'live_status';
  return { policyVersion: GAMING_SOURCE_POLICY_VERSION, ruleId: rule.id, category: rule.category, authority,
    currentness: rule.currentness, durableAllowed,
    autoStoreAllowed: durableAllowed && rule.autoStoreAllowed && authority === 'official' };
}

/** Reviewed starting points for discovery only. Acquisition and adapter verification remain mandatory. */
export function getGamingCurrentnessDiscoverySources(game: string,
  rules: readonly GamingReviewedSourceRule[] = REVIEWED_GAMING_SOURCE_RULES,
  role?: 'current_index' | 'live_status'
): Array<{ url: string; ruleId: string; role: 'current_index' | 'live_status' }> {
  const sources: Array<{ url: string; ruleId: string; role: 'current_index' | 'live_status' }> = [];
  const identity = normalizeGamingGameIdentity(reviewedGame(game));
  for (const rule of rules.slice(0, 100)) {
    if (sources.length >= 3) break;
    if (normalizeGamingGameIdentity(rule.game) !== identity || rule.pathMatch !== 'exact'
      || role !== undefined && rule.currentness !== role
      || !['current_index', 'live_status'].includes(rule.currentness) || !rule.hosts.length
      || !rule.path.startsWith('/') || rule.path.startsWith('//') || /[?#]/u.test(rule.path)) continue;
    const url = `https://${rule.hosts[0]}${rule.path}`;
    const admission = sanitizeGamingSourceUrl(url, 2_048);
    if (admission.rejected || admission.url !== url) continue;
    const policy = assessGamingSourcePolicy(url, game, rules);
    if (policy.ruleId !== rule.id || policy.authority !== 'official'
      || !(policy.category === 'official_updates' && policy.currentness === 'current_index'
        || policy.category === 'official_status' && policy.currentness === 'live_status')
      || sources.some(source => source.url === url)) continue;
    sources.push({ url, ruleId: rule.id, role: policy.currentness as 'current_index' | 'live_status' });
  }
  return sources;
}

export interface GamingAcquiredSourceDates {
  publishedAt?: string;
  sourceUpdatedAt?: string;
}

export interface GamingFreshnessEvidence extends GamingSourcePolicyAssessment {
  id: string;
  url: string;
  game: string;
  edition?: string;
  platforms?: string[];
  regions?: string[];
  publishedAt?: string;
  sourceUpdatedAt?: string;
  /** Acquired dates for source attribution, separate from release proof. */
  sourceDates?: GamingAcquiredSourceDates;
  /** The acquired article explicitly describes preview or planned content. */
  sourcePreview?: true;
  fetchedAt: string;
  /** Time at which the backend examined this resource, not its publication date. */
  verifiedAt?: string;
  effectiveFrom?: string;
  effectiveUntil?: string;
  patch?: string;
  /** Patch identity and an independently named hotfix/build are separate. */
  build?: string;
  season?: string;
  currentPatch?: string;
  currentBuild?: string;
  currentSeason?: string;
  metadataConfidence: 'unknown' | 'content_extracted';
  /** Explicit source assertions only; absence from a hotfix is not baseline proof. */
  baselineForPatches?: string[];
  baselineForBuilds?: string[];
  supersedesPatches?: string[];
  supersedesBuilds?: string[];
  /** Closed source assertions, e.g. "Mechanic: beam damage = 20"; not arbitrary prose inference. */
  mechanicValues?: Record<string, string>;
  metadataConflict?: boolean;
  metadataUnverified?: boolean;
  /** A reading sees the page with its own labels. A platform or region that they do not name is then no reason to doubt the guide. */
  labelsRead?: true;
  /** Records of the page that say what needs an expansion or an edition. The page is used only together with all of them. */
  restrictedBy?: string[];
  /** Acquired nonmaterial uncertainty; never a compatibility assertion. */
  metadataWarnings?: string[];
  /** Deterministic reviewed adapter output. Cached proof still expires at the normal freshness deadline. */
  currentnessMetadata?: GamingCurrentnessAdapterResult;
}

const normalized = (value: string): string => value.normalize('NFKC').trim().toLowerCase();
const same = (left: string | undefined, right: string | undefined): boolean => Boolean(left && right && normalized(left) === normalized(right));
const timestamp = (value: string | undefined): number | undefined => {
  if (!value || !/^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z)?$/u.test(value)) return undefined;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) && new Date(parsed).toISOString().slice(0, 10) === value.slice(0, 10) ? parsed : undefined;
};
const dateValue = (value: string | undefined): string | undefined => {
  const parsed = timestamp(value);
  return parsed === undefined ? undefined : new Date(parsed).toISOString();
};

/** What the label scan reads of a page whose evidence is read as well. An inch mark, a possessive or a sentence that begins with "Mechanic:" and gives no
 * "name = value" belongs to no label. Such a sentence still ends the label before it. An open quotation, an empty label or an overlong one stays uncertain. */
const labelText = (text: string): string => withoutLooseQuoteMarks(text)
  .replace(/(?:^|\s)Mechanic:(?!\s*\p{L}[\p{L}\p{N} _/-]{0,63}=)/giu, label => '\n'.padEnd(label.length, ' '));

/**
 * Reads only fetched text. Dates from footers, HTTP Last-Modified, and frontend hints
 * cannot establish current applicability. Unsupported page layouts stay unverified.
 */
export function extractGamingFreshnessMetadata(document: { publicUrl: string; canonicalUrl?: string; text: string; metadata?: {
    title?: string; headings?: string; applicabilityUnverified?: true; articleDates?: GamingAcquiredSourceDates; articlePreview?: true;
  }; evidenceUnits?: readonly GamingEvidenceUnit[]; metrics?: { truncated?: boolean; instructionFiltered?: boolean }; currentnessDocument?: GamingCurrentnessDocumentMetadata },
  context: GamingEditionRequestContext & { game: string; platform?: string; region?: string }, now = new Date(),
  rules: readonly GamingReviewedSourceRule[] = REVIEWED_GAMING_SOURCE_RULES,
  /** Set where the evidence is read with its labels. A field of one gameplay record then speaks for that record only:
   * "Season: Spring" in a table of crops is no statement about the page. */
  recordLabelsStayLocal = false): GamingFreshnessEvidence {
  context = { ...context, edition: resolveGamingRequestEdition(context) };
  const acquiredDocument = document;
  const gameScoped = selectGamingGameScopedDocument(document, context.game, context.semanticEvidence ? 'identity' : undefined);
  document = gameScoped.document;
  // Citation redaction may shorten a path; only the acquired identity grants publisher policy.
  const policy = assessGamingSourcePolicy(document.canonicalUrl ?? document.publicUrl, context.game, rules);
  const evidenceUnits = readGamingEvidenceUnits(document.evidenceUnits, undefined, document.text);
  // Global restrictions belong to the acquired page, even when its comparison
  // gameplay is excluded from claim support. Local record fields remain scoped.
  const acquiredUnits = acquiredDocument === document ? evidenceUnits
    : readGamingEvidenceUnits(acquiredDocument.evidenceUnits, undefined, acquiredDocument.text);
  let proseText = acquiredDocument.text;
  const read = (text: string) => context.semanticEvidence ? labelText(text) : text;
  let incompletePlatformScope = false;
  // Shared label prefixes must not leave gameplay record fragments in prose.
  for (const unit of [...acquiredUnits].sort((left, right) => right.text.length - left.text.length)) {
    // Preserve complete source-wide qualifiers attached to paragraph metadata.
    // Gameplay record cells and their qualifiers remain local to those rows.
    const metadataParagraph = unit.kind === 'paragraph' && isGamingDocumentMetadataUnit(unit);
    const qualifiers = metadataParagraph
      ? (unit.context.qualifiers ?? []).filter(value => gamingProsePlatformDeclarationPattern().test(value)) : [];
    const intact = unit.integrity.status === 'complete' && unit.integrity.reasons.length === 0;
    const retained = intact && qualifiers.length ? '\n' + qualifiers.join('\n') + '\n' : '';
    if (metadataParagraph) {
      const retainedPlatforms = new Set(Array.from(retained.matchAll(gamingProsePlatformDeclarationPattern()),
        match => normalizeGamingPlatformIdentity(match[1])));
      incompletePlatformScope ||= Array.from(unit.text.matchAll(gamingProsePlatformDeclarationPattern()))
        .some(match => !retainedPlatforms.has(normalizeGamingPlatformIdentity(match[1])));
    }
    proseText = proseText.replace(unit.text, () => retained);
  }
  const applicabilityScope = gamingApplicabilityAssertionText(read(proseText), context.game);
  // Balanced quotations were masked above. A remaining opener before a
  // prose restriction leaves its attribution uncertain.
  let firstUnpairedQuote: number | undefined;
  applicabilityScope.text = applicabilityScope.text.replace(gamingProsePlatformDeclarationPattern(),
    (sentence: string, platform: string, index: number, source: string) => {
      firstUnpairedQuote ??= source.search(/["“‘`]|(?<![\p{L}\p{N}])'(?=\S)/u);
      if (firstUnpairedQuote >= 0 && firstUnpairedQuote < index) {
        applicabilityScope.complete = false;
        return sentence;
      }
      return `Platforms: ${platform}\n`.padStart(sentence.length, ' ');
    });
  // "Bedrock Edition: Trial Chambers" names a registered edition and then its topic. That colon opens no Edition field.
  // One whose value is itself a registered edition stays a field, so that a contradiction in it is still found.
  const editionNames = gamingRegistryEditionNames(context.game).map(gamingRegistryLiteralPattern).join('|');
  if (editionNames) applicabilityScope.text = applicabilityScope.text.replace(
    new RegExp(`(?<=(?:^|[^\\p{L}\\p{N}])(?:${editionNames})\\s+Edition):(?!\\s*(?:${editionNames})(?![\\p{L}\\p{N}]))`, 'giu'), ' ');
  const metadataText = applicabilityScope.text.slice(0, GAMING_FRESHNESS_DEFAULTS.maxMetadataChars);
  // The shared document instruction filter normalizes whitespace. Recover only
  // this closed label grammar; do not infer metadata from arbitrary date mentions.
  const labels = 'Edition|Platforms?|Regions?|Published at|Source updated at|Effective from|Effective until|Patch|Build|Season|Current patch|Current build|Current season|Baseline valid for patches|Baseline valid for builds|Supersedes patches|Supersedes builds|Mechanic';
  const metadataLines = metadataText.replace(gamingAcquiredGameDeclarationPattern(), '\nGame: $1\n')
    .replace(new RegExp(`(?:^|\\s)(${labels}):\\s*`, 'giu'), (assertion: string, name: string, index: number, source: string) => {
      const local = gamingApplicabilityAssertionContext(source, index);
      if (!local.complete) applicabilityScope.complete = false;
      return local.reference || !local.complete ? ' '.repeat(assertion.length) : `\n${name}: `;
    }).split(/\r?\n/u);
  const lines = metadataLines.slice(0, 500).map(line => line.split(/\.(?=\s+[A-Z])/u)[0].trim().replace(/\.$/u, ''));
  // An acquired global base label can narrow inspected source records without
  // creating a player edition. Local record labels cannot establish global scope.
  const globalEditions = [...lines.flatMap(line => /^Edition:\s*(.*)$/iu.exec(line)?.slice(1) ?? []),
    ...evidenceUnits.filter(isGamingDocumentMetadataUnit).flatMap(unit => unit.fields
      .filter(field => /^Edition$/iu.test(field.label.split(/\s+\/\s+/u).at(-1)!)).map(field => field.value))];
  const inspectionEdition = context.edition ?? (canQualifyGamingUnrequestedEdition(context)
    && globalEditions.length > 0 && globalEditions.every(value => normalizeGamingEditionIdentity(value) === 'base-game') ? 'base-game' : undefined);
  const editionScoped = inspectionEdition && normalizeGamingEditionIdentity(inspectionEdition) === 'base-game'
    ? selectGamingEditionScopedEvidence(document, { game: context.game, edition: inspectionEdition }) : undefined;
  // Local edition proof must not hide global restrictions outside the metadata
  // parser's bounds. Such labels remain uncertainty, never additional proof.
  let invalidMetadata = !applicabilityScope.complete || incompletePlatformScope || acquiredDocument.metadata?.applicabilityUnverified === true;
  if (editionScoped?.status === 'verified') {
    // Inspect bounded local values rather than repeatedly slicing the remaining
    // document. The full negative field scan below retains actual conflicts.
    let assertions = 0;
    for (const pattern of [new RegExp(`(?:^|\\s)(?:${labels}):\\s*`, 'giu'), gamingAcquiredGameDeclarationPattern()]) {
      for (const assertion of applicabilityScope.text.matchAll(pattern)) {
        if (++assertions > 1_024) { invalidMetadata = true; break; }
        const local = gamingApplicabilityAssertionContext(applicabilityScope.text, assertion.index);
        if (!local.complete) { invalidMetadata = true; continue; }
        if (local.reference) continue;
        const valueStart = assertion.index + assertion[0].length;
        const window = applicabilityScope.text.slice(valueStart, valueStart + 513);
        const boundary = /\r?\n|\.(?=\s+[A-Z])/u.exec(window)?.index;
        if (valueStart + (boundary ?? window.length) > GAMING_FRESHNESS_DEFAULTS.maxMetadataChars) invalidMetadata = true;
      }
      if (assertions > 1_024) break;
    }
    invalidMetadata ||= metadataLines.slice(500).some(line => new RegExp(`^\\s*(?:Game|${labels}):`, 'iu').test(line))
      || evidenceUnits.some(unit => isGamingDocumentMetadataUnit(unit) && unit.integrity.status !== 'complete');
  }
  // Read explicit fields as individual source assertions. Record labels such as
  // Mechanic and Build do not become the separate prose metadata grammar.
  const structuralLabel = /^(?:Game|Edition|Platforms?|Regions?|Published at|Source updated at|Effective from|Effective until|Patch|Season|Current patch|Current build|Current season|Baseline valid for patches|Baseline valid for builds|Supersedes patches|Supersedes builds)$/iu;
  const scopedUnits = new Set(editionScoped?.units);
  for (const unit of evidenceUnits) if (unit.integrity.status === 'complete'
    && (!recordLabelsStayLocal || isGamingDocumentMetadataUnit(unit)) && (editionScoped?.status !== 'verified' || scopedUnits.has(unit) || isGamingDocumentMetadataUnit(unit))) for (const field of unit.fields) {
    const leaf = field.label.split(/\s+\/\s+/u).at(-1)!;
    // Excluded gameplay records cannot supply selected facts' applicability.
    // Metadata-only records retain the same global assertion semantics as prose.
    if (structuralLabel.test(leaf)) {
      if (lines.length < 500) lines.push(gamingApplicabilityAssertionText(`${leaf}: ${field.value}`, context.game).text);
      else if (editionScoped?.status === 'verified') invalidMetadata = true;
    }
  }
  let conflict = gameScoped.status === 'conflict';
  invalidMetadata ||= gameScoped.status === 'unverified';
  const label = (name: string, max = 80): string | undefined => {
    const pattern = new RegExp(`^\\s*(?:${name}):\\s*([^\\r\\n]*)$`, 'iu');
    const claims = lines.flatMap(line => { const match = pattern.exec(line); return match ? [match[1].trim()] : []; });
    // A recognized but empty/overlong assertion is uncertainty, not an absent restriction.
    if (claims.some(value => value.length === 0 || value.length > max)) invalidMetadata = true;
    const values = [...new Set(claims.filter(value => value.length > 0 && value.length <= max)
      .map(value => name === 'Edition' && normalizeGamingEditionIdentity(value) === 'base-game' ? 'base-game' : value))];
    const identities = name === 'Platforms?' ? new Set(values.map(value => fieldValue('platform', value)))
      : name === 'Game' ? new Set(values.map(value => fieldValue('game', value))) : new Set(values);
    if (identities.size > 1) conflict = true;
    return identities.size === 1 ? values[0] : undefined;
  };
  // Inspect every supported global field for contradictions without acquiring
  // late positive proof. Complete local gameplay records were removed above;
  // source-global parser metadata remains an assertion even after line limits.
  const fieldName = (name: string) => name.toLowerCase().replace(/^platforms?$/u, 'platform').replace(/^regions?$/u, 'region');
  const fieldValue = (name: string, value: string) => name === 'edition'
    ? normalizeGamingRegistryEdition(context.game, value) ?? normalizeGamingEditionIdentity(value)
    : name === 'platform' ? [...new Set(value.split(',').map(normalizeGamingPlatformIdentity))].sort().join(',')
      : name === 'game' && gamingRegistrySourceGameMatchesRequest(value, context.game) ? normalizeGamingGameIdentity(context.game)
      : value.normalize('NFKC').trim().toLowerCase().replace(/\s+/gu, ' ');
  const boundedFields = new Map<string, Set<string>>();
  for (const line of lines) {
    const match = new RegExp(`^(Game|${labels}):\\s*(.*)$`, 'iu').exec(line);
    if (!match) continue;
    const name = fieldName(match[1]);
    const key = name === 'mechanic' ? `${name}:${match[2].split('=', 1)[0].trim().toLowerCase()}` : name;
    const values = boundedFields.get(key) ?? new Set<string>();
    values.add(fieldValue(name, match[2])); boundedFields.set(key, values);
  }
  let inspectedApplicabilityFields = 0;
  const inspectField = (name: string, value: string) => {
    if (++inspectedApplicabilityFields > 1_024) { invalidMetadata = true; return false; }
    name = fieldName(name);
    const key = name === 'mechanic' ? `${name}:${value.split('=', 1)[0].trim().toLowerCase()}` : name;
    const bounded = boundedFields.get(key);
    const maximum = ['platform', 'region', 'baseline valid for patches', 'baseline valid for builds', 'supersedes patches', 'supersedes builds'].includes(name) ? 256
      : name === 'edition' ? 120 : name === 'game' ? 160 : name === 'mechanic' ? 120 : 80;
    if (!value || value.length > maximum || !bounded?.size) invalidMetadata = true;
    else if (!bounded.has(fieldValue(name, value))) conflict = true;
    return true;
  };
  const fullFields = new RegExp(`(?:^|\\s)(${labels}):\\s*`, 'giu');
  const fieldBoundary = new RegExp(`\\r?\\n|\\.(?=\\s+[A-Z]|$)|;|\\||\\s+(?:Game|${labels}):\\s*`, 'iu');
  for (const match of applicabilityScope.text.matchAll(fullFields)) {
    const local = gamingApplicabilityAssertionContext(applicabilityScope.text, match.index);
    if (!local.complete) { invalidMetadata = true; continue; }
    if (local.reference) continue;
    const start = match.index + match[0].length;
    const window = applicabilityScope.text.slice(start, start + 513);
    const boundary = fieldBoundary.exec(window)?.index;
    if (boundary === undefined && start + window.length < applicabilityScope.text.length) { invalidMetadata = true; break; }
    if (!inspectField(match[1], window.slice(0, boundary).trim().replace(/\.$/u, ''))) break;
  }
  // Keep the closed Game-label grammar: phrases such as "early game:" are not fields.
  for (const match of applicabilityScope.text.matchAll(gamingAcquiredGameDeclarationPattern())) {
    const local = gamingApplicabilityAssertionContext(applicabilityScope.text, match.index);
    if (!local.complete) { invalidMetadata = true; continue; }
    if (!local.reference && !inspectField('Game', match[1])) break;
  }
  for (const unit of evidenceUnits.filter(isGamingDocumentMetadataUnit)) for (const field of unit.fields) {
    const leaf = field.label.split(/\s+\/\s+/u).at(-1)!;
    if (new RegExp(`^(?:Game|${labels})$`, 'iu').test(leaf)
      && !inspectField(leaf, gamingApplicabilityAssertionText(`${leaf}: ${field.value}`, context.game).text.slice(leaf.length + 1).trim())) break;
  }
  const boundedList = (value: string | undefined): string[] | undefined => {
    if (value === undefined) return undefined;
    const values = value.split(',').map(item => item.trim());
    // A malformed or incomplete restriction cannot become unspecified/global scope.
    if (values.length > 8 || values.some(item => item.length === 0 || item.length > 80)) {
      invalidMetadata = true;
      return undefined;
    }
    return values;
  };
  let game = label('Game', 160) ?? context.game;
  let edition = label('Edition', 120);
  const acquiredEditionScope = readGamingRegistryEditionScope({ ...document, text: context.semanticEvidence ? withoutOpenEditionClaims(read(document.text), context.game) : document.text }, context.game);
  if (acquiredEditionScope.status === 'conflict') conflict = true;
  if (acquiredEditionScope.status === 'verified') {
    if (edition && normalizeGamingRegistryEdition(context.game, edition) !== acquiredEditionScope.edition) conflict = true;
    else if (!edition || gamingRegistryEditionKind(context.game, acquiredEditionScope.edition) === 'edition')
      edition = acquiredEditionScope.edition;
  }
  if (gamingRegistrySourceGameMatchesRequest(game, context.game)) game = context.game;
  let platforms = boundedList(label('Platforms?', 256));
  let regions = boundedList(label('Regions?', 256));
  const rawPublishedAt = label('Published at');
  const rawSourceUpdatedAt = label('Source updated at');
  const rawEffectiveFrom = label('Effective from');
  const rawEffectiveUntil = label('Effective until');
  let publishedAt = dateValue(rawPublishedAt);
  const sourceUpdatedAt = dateValue(rawSourceUpdatedAt);
  let effectiveFrom = dateValue(rawEffectiveFrom);
  const effectiveUntil = dateValue(rawEffectiveUntil);
  let invalidDate = [[rawPublishedAt, publishedAt], [rawSourceUpdatedAt, sourceUpdatedAt],
    [rawEffectiveFrom, effectiveFrom], [rawEffectiveUntil, effectiveUntil]].some(([raw, parsed]) => Boolean(raw && !parsed));
  let patch = label('Patch');
  const release = readGamingAcquiredRelease(acquiredDocument.metadata, proseText, GAMING_FRESHNESS_DEFAULTS.maxMetadataChars);
  if (release && gamingRegistrySourceGameMatchesRequest(release.game, context.game)) {
    conflict ||= release.gameConflict || release.patchConflict || Boolean(patch && release.patch && patch !== release.patch);
  }
  let build = label('Build');
  const season = label('Season');
  // Only a reviewed index adapter may attest that an opaque patch ID is current.
  let currentPatch = policy.currentness === 'current_index' ? label('Current patch') : undefined;
  let currentBuild = policy.currentness === 'current_index' ? label('Current build') : undefined;
  let currentSeason = policy.currentness === 'current_index' ? label('Current season') : undefined;
  const baselineForPatches = boundedList(label('Baseline valid for patches', 256));
  const baselineForBuilds = boundedList(label('Baseline valid for builds', 256));
  const supersedesPatches = policy.authority === 'official' ? boundedList(label('Supersedes patches', 256)) : undefined;
  const supersedesBuilds = policy.authority === 'official' ? boundedList(label('Supersedes builds', 256)) : undefined;
  const mechanicValues: Record<string, string> = Object.create(null) as Record<string, string>;
  for (const line of lines) {
    if (!/^Mechanic:/iu.test(line)) continue;
    const match = /^Mechanic:\s*([\p{L}][\p{L}\p{N} _/-]{1,63})\s*=\s*(-?\d{1,9}(?:\.\d{1,4})?)\s*(%|ms|s|seconds?|minutes?|damage|points?)?$/iu.exec(line);
    if (!match || Object.keys(mechanicValues).length >= 16) { invalidMetadata = true; continue; }
    const key = normalized(match[1]).replace(/\s+/gu, ' ');
    const unit = normalized(match[3] ?? '').replace(/^seconds?$/u, 's').replace(/^minutes?$/u, 'min').replace(/^points?$/u, 'points');
    const value = `${Number(match[2])}${unit}`;
    if (mechanicValues[key] !== undefined && mechanicValues[key] !== value) conflict = true;
    mechanicValues[key] = value;
  }
  if (!edition && !conflict && !invalidMetadata && editionScoped) {
    if (editionScoped.status === 'verified') edition = 'base-game';
    else if (editionScoped.status === 'conflict') conflict = true;
  }
  const rule = rules.find(item => item.id === policy.ruleId);
  const currentnessMetadata = rule && policy.authority === 'official' && (rule.metadataAdapter || rule.currentness === 'current_index')
    ? runGamingCurrentnessAdapter({ document, rule, game: reviewedGame(context.game), now, metadataConflict: conflict,
      metadataUnverified: invalidDate || invalidMetadata, fields: { patch, build, season, currentPatch, currentBuild,
        currentSeason, effectiveFrom, effectiveUntil, publishedAt, platforms, regions } }) : undefined;
  if (currentnessMetadata) {
    const contradictoryAdapterFields = [[patch, currentnessMetadata.patch], [build, currentnessMetadata.build],
      [currentPatch, currentnessMetadata.currentPatch], [currentBuild, currentnessMetadata.currentBuild]]
      .some(([claim, extracted]) => claim && extracted && !same(claim, extracted));
    if (contradictoryAdapterFields) {
      currentnessMetadata.status = 'conflicting';
      currentnessMetadata.reasons = ['CONTRADICTORY_ADAPTER_METADATA'];
    }
    patch = currentnessMetadata.patch ?? patch;
    build = currentnessMetadata.build ?? build;
    currentPatch = currentnessMetadata.currentPatch;
    currentBuild = currentnessMetadata.currentBuild;
    currentSeason = currentnessMetadata.currentSeason;
    effectiveFrom = currentnessMetadata.effectiveFrom ?? effectiveFrom;
    publishedAt = currentnessMetadata.publishedAt ?? publishedAt;
    platforms = currentnessMetadata.platforms ?? platforms ?? (rule?.platforms ? [...rule.platforms] : undefined);
    regions = currentnessMetadata.regions ?? regions ?? (rule?.regions ? [...rule.regions] : undefined);
    conflict ||= currentnessMetadata.status === 'conflicting';
    const pendingArticle = currentnessMetadata.status === 'incomplete' && Boolean(currentnessMetadata.requiredArticlePatch)
      && currentnessMetadata.reasons.every(reason => ['OFFICIAL_PATCH_ARTICLE_REQUIRED', 'HOTFIX_BUILD_CHECK_REQUIRED'].includes(reason));
    // A valid index waiting for its companion article is a usable source in that role.
    // Its separate adapter status still prevents any currentness success until corroborated.
    invalidMetadata ||= policy.currentness === 'current_index' && currentnessMetadata.status !== 'verified' && !pendingArticle;
  }
  const invalidEffectiveDate = [[rawEffectiveFrom, effectiveFrom], [rawEffectiveUntil, dateValue(rawEffectiveUntil)]]
    .some(([raw, parsed]) => Boolean(raw && !parsed));
  const nonmaterialDateOnly = invalidDate && !invalidEffectiveDate && !invalidMetadata && policy.currentness === 'none'
    && !['official_updates', 'official_status'].includes(policy.category);
  // Date/version claims remain source claims; currentness additionally needs an official index.
  const patchArticle = /\b(?:patch\s+notes?|hotfix|game\s+update|update\s+\d)\b/iu.test(document.metadata?.title ?? '');
  const autoStoreAllowed = policy.autoStoreAllowed && policy.category === 'official_updates'
    && patchArticle && Boolean(patch || build) && Boolean(publishedAt || effectiveFrom) && !conflict && !invalidDate && !invalidMetadata;
  // Prose corroborates applicability only, never index authority or automatic storage.
  if (release && !conflict && !invalidMetadata && !acquiredDocument.metrics?.truncated && !acquiredDocument.metrics?.instructionFiltered
    && gamingRegistrySourceGameMatchesRequest(release.game, context.game)) patch ??= release.patch;
  const acquiredDate = (assertion: string | undefined, article: string | undefined): string | undefined => {
    const dates = [assertion, article].filter((value): value is string => value !== undefined);
    const normalizedDates = dates.map(dateValue);
    // Display calendar dates only when all acquired assertions agree and are
    // parseable. The acquisition timestamp supplies a separate access date.
    if (!normalizedDates.length || normalizedDates.some(value => !value || Date.parse(value) > now.getTime()
      || value.slice(0, 10) !== normalizedDates[0]?.slice(0, 10))) return;
    return normalizedDates[0];
  };
  const attributionPublishedAt = acquiredDate(rawPublishedAt ?? publishedAt, acquiredDocument.metadata?.articleDates?.publishedAt);
  const attributionUpdatedAt = acquiredDate(rawSourceUpdatedAt, acquiredDocument.metadata?.articleDates?.sourceUpdatedAt);
  const sourceDates = !conflict && (attributionPublishedAt || attributionUpdatedAt)
    && (!attributionPublishedAt || !attributionUpdatedAt || attributionPublishedAt.slice(0, 10) <= attributionUpdatedAt.slice(0, 10))
    ? { ...(attributionPublishedAt ? { publishedAt: attributionPublishedAt } : {}),
        ...(attributionUpdatedAt ? { sourceUpdatedAt: attributionUpdatedAt } : {}) } : undefined;
  return { ...policy, autoStoreAllowed, id: document.publicUrl, url: document.publicUrl, game, ...(edition ? { edition } : {}),
    ...(platforms?.length ? { platforms } : {}), ...(regions?.length ? { regions } : {}),
    fetchedAt: now.toISOString(), verifiedAt: now.toISOString(),
    ...(publishedAt ? { publishedAt } : {}), ...(sourceUpdatedAt ? { sourceUpdatedAt } : {}),
    ...(sourceDates ? { sourceDates } : {}),
    ...(acquiredDocument.metadata?.articlePreview ? { sourcePreview: true as const } : {}),
    ...(effectiveFrom ? { effectiveFrom } : {}), ...(effectiveUntil ? { effectiveUntil } : {}),
    ...(patch ? { patch } : {}), ...(season ? { season } : {}),
    ...(build ? { build } : {}), ...(currentBuild ? { currentBuild } : {}),
    ...(currentPatch ? { currentPatch } : {}), ...(currentSeason ? { currentSeason } : {}),
    ...(baselineForPatches?.length ? { baselineForPatches } : {}), ...(supersedesPatches?.length ? { supersedesPatches } : {}),
    ...(baselineForBuilds?.length ? { baselineForBuilds } : {}),
    ...(supersedesBuilds?.length ? { supersedesBuilds } : {}),
    ...(Object.keys(mechanicValues).length ? { mechanicValues } : {}),
    ...(conflict ? { metadataConflict: true } : {}),
    ...(invalidDate && !nonmaterialDateOnly || invalidMetadata ? { metadataUnverified: true } : {}),
    ...(nonmaterialDateOnly ? { metadataWarnings: ['PUBLICATION_DATE_UNVERIFIED'] } : {}),
    ...(currentnessMetadata ? { currentnessMetadata } : {}),
    metadataConfidence: patch || build || season || effectiveFrom ? 'content_extracted' : 'unknown' };
}

/** Whether a page carries a platform or region label at all, whatever it says and however well it can be read. */
export function statesGamingScopeLabel(document: { text: string; evidenceUnits?: readonly GamingEvidenceUnit[] }, field: 'platform' | 'region'): boolean {
  const label = new RegExp(`(?:^|\\s)${field}s?:\\s*`, 'iu');
  return label.test(document.text) || field === 'platform' && gamingProsePlatformDeclarationPattern().test(document.text)
    || document.evidenceUnits?.some(unit => unit.fields.some(item => label.test(item.label.split(/\s+\/\s+/u).at(-1)! + ':'))) === true;
}

export interface GamingFreshnessEvaluationInput {
  [GAMING_QUESTION_READ]?: true;
  question: string;
  game: string;
  edition?: string;
  platform?: string;
  region?: string;
  mode?: string;
  requestedVersion?: string;
  freshnessRequirement?: GamingFreshnessRequirement;
  /** Hybrid v2 can explain a documented release without asserting it is active. */
  allowVersionScope?: boolean;
  evidence: readonly GamingFreshnessEvidence[];
  now?: Date;
}

export interface GamingFreshnessEvaluation {
  policyVersion: typeof GAMING_FRESHNESS_POLICY_VERSION;
  classification: GamingQuestionFreshness;
  status: GamingFreshnessStatus;
  usable: boolean;
  selectedEvidenceIds: string[];
  reasons: string[];
  verifiedAsOf?: string;
  effectivePatch?: string;
  effectiveBuild?: string;
  season?: string;
  qualification: string;
  /** Source quality stays separate from explicit guide/update compatibility. */
  guideApplicability?: GamingGuideApplicability[];
}

/** A release can be described for its complete reviewed list without asserting applicability to every platform. */
export function gamingReviewedPatchPlatforms(item: GamingFreshnessEvidence, prompt: string): string[] | undefined {
  const proof = item.currentnessMetadata;
  if (!proof || !item.ruleId || proof.adapterVersion !== GAMING_CURRENTNESS_ADAPTER_VERSION || proof.ruleId !== item.ruleId
    || item.authority !== 'official' || item.category !== 'official_updates' || !item.platforms?.length
    || item.metadataConflict || item.metadataUnverified || proof.status === 'conflicting'
    || assessGamingSourcePolicy(item.url, item.game).ruleId !== item.ruleId) return undefined;
  // An unresolved player platform (including one outside the release) cannot be inferred from the notes.
  if (!isGamingPatchChangeQuestion(prompt) || gamingApplicabilityScopeRequired({ prompt }, 'platform')
    || /\b(?:platforms?|consoles?|ps[1-5]|playstation|xbox|nintendo|switch|steam|pc|linux|windows|mac(?:os)?|mobile)\b/iu.test(prompt)) return undefined;
  const articleUrl = item.currentness === 'current_index' && proof.adapterId === 'article-index-v1' && proof.status === 'verified'
    ? proof.requiredArticleUrl : item.currentness === 'article' && proof.adapterId === 'patch-article-v1' && proof.releaseActive
      ? item.url : undefined;
  if (!articleUrl || !proof.evidenceRefs?.some(ref => ref.url === articleUrl)) return undefined;
  const article = assessGamingSourcePolicy(articleUrl, item.game);
  const config = REVIEWED_GAMING_SOURCE_RULES.find(rule => rule.id === article.ruleId)?.metadataAdapterConfig;
  if (config?.kind !== 'patch-article' || article.authority !== 'official') return undefined;
  const labels = config.platforms.map(platform => platform.label);
  const identities = new Set(item.platforms.map(normalizeGamingPlatformIdentity));
  return identities.size === labels.length && labels.every(label => identities.has(normalizeGamingPlatformIdentity(label)))
    ? labels : undefined;
}

/** A season identity alone cannot verify balance/build claims within that season. */
export function gamingSeasonalPatchRequired(input: Pick<GamingFreshnessEvaluationInput, 'question' | 'mode' | 'requestedVersion' | 'freshnessRequirement'>): boolean {
  return classifyGamingQuestionFreshness({ ...input, prompt: input.question }) === 'seasonal'
    && classifyGamingQuestionFreshness({
    ...input, prompt: input.question.replace(/\b(?:(?:current|latest)\s+)?(?:season(?:al)?|battle\s+pass|league)\b/giu, ' '),
  }) === 'patch_sensitive';
}

/** Freshness never substitutes for the caller's independent relevance/sufficiency selection. */
export function evaluateGamingFreshness(input: GamingFreshnessEvaluationInput): GamingFreshnessEvaluation {
  input = { ...input, edition: resolveGamingRequestEdition(input) };
  const classification = classifyGamingQuestionFreshness({ ...input, prompt: input.question });
  const seasonalPatchRequired = gamingSeasonalPatchRequired(input);
  const now = (input.now ?? new Date()).getTime();
  const live = requiresGamingLiveCurrentness({ ...input, prompt: input.question });
  // Where the evidence is read, a page whose own label ends the patch that the question names is evidence for that patch,
  // in whatever words it is asked for.
  const endedPatchNamed = Boolean(input[GAMING_QUESTION_READ] && input.requestedVersion) && input.evidence.some(item => same(item.patch, input.requestedVersion)
    && timestamp(item.effectiveUntil) !== undefined && timestamp(item.effectiveUntil)! <= now);
  const historical = (GAMING_HISTORICAL_SCOPE.test(input.question.replace(/https?:\/\/\S+/giu, ' '), input[GAMING_QUESTION_READ]) || endedPatchNamed) && !live;
  const documented = input.allowVersionScope && input.mode === 'guide' && input.requestedVersion
    && /^\d{1,3}\.\d{1,3}(?:\.\d{1,3})?$/u.test(input.requestedVersion)
    && classification === 'patch_sensitive' && !live && !historical;
  let guideApplicability: GamingGuideApplicability[] | undefined;
  const gameplayEvidence = input.evidence.slice(0, GAMING_FRESHNESS_DEFAULTS.maxEvidence).filter(isGamingGameplayFreshnessEvidence);
  const result = (status: GamingFreshnessStatus, reasons: string[], selected: readonly GamingFreshnessEvidence[] = [], extra: Partial<GamingFreshnessEvaluation> = {}): GamingFreshnessEvaluation => ({
    policyVersion: GAMING_FRESHNESS_POLICY_VERSION, classification, status, usable: status === 'current',
    selectedEvidenceIds: selected.map(item => item.id), reasons,
    qualification: status === 'current' ? classification === 'stable' ? 'Source applicability was checked; gameplay coverage is evaluated separately.' : 'Applies only to the verified update, time, platform, and region.'
      : 'Current applicability has not been established; do not present these claims as current.',
    ...(classification !== 'stable' && !historical && gameplayEvidence.length ? { guideApplicability: guideApplicability ?? gameplayEvidence.map(item => ({
      evidenceId: item.id, status: 'unverified' as const, reasons: reasons.slice(0, 8)
    })) } : {}), ...extra
  });
  if (!Number.isFinite(now)) return result('unverified', ['INVALID_VERIFICATION_TIME']);
  if (input.evidence.length > GAMING_FRESHNESS_DEFAULTS.maxEvidence) return result('unverified', ['EVIDENCE_LIMIT_EXCEEDED']);
  if (!input.evidence.length) return result('unverified', ['NO_EVIDENCE']);
  // An explicit historical patch is a different applicability target from today's
  // release. A date-only request still needs a reviewed version/date mapping.
  if (historical && (!input.requestedVersion || /\bas\s+of\s+\d{4}-\d{2}-\d{2}\b/iu.test(input.question)))
    return result('unverified', ['HISTORICAL_AS_OF_UNSUPPORTED']);
  const reasons = new Set<string>();
  const extraContentRequested = gamingRequestTargetsExtraContent(input);
  let conflictingOfficialCurrentness = false;
  const scoped = combineGamingCurrentnessEvidence(input.evidence, new Date(now)).filter(item => {
    if (normalizeGamingGameIdentity(item.game) !== normalizeGamingGameIdentity(input.game)) { reasons.add('GAME_MISMATCH'); return false; }
    if (input.edition && !gamingEditionEvidenceMatchesRequest(item.edition, input.edition, input)) { reasons.add(item.edition ? 'EDITION_CONFLICT' : 'EDITION_UNVERIFIED'); return false; }
    if (!input.edition && (item.edition || extraContentRequested)
      && !gamingEditionEvidenceMatchesRequest(item.edition, undefined, input)) { reasons.add('EDITION_UNVERIFIED'); return false; }
    if (input.platform && item.platforms?.length && !gamingPlatformEvidenceMatchesRequest(item.platforms, input.platform)) { reasons.add('PLATFORM_MISMATCH'); return false; }
    if (!input.platform && (gamingApplicabilityScopeRequired(input, 'platform') || !isGamingGameplayFreshnessEvidence(item))
      && item.platforms?.length && !gamingPlatformEvidenceMatchesRequest(item.platforms)
      && (historical || classification !== 'patch_sensitive' || !gamingReviewedPatchPlatforms(item, input.question))) {
      reasons.add('PLATFORM_REQUIRED'); return false;
    }
    if (input.region && item.regions?.length && !item.regions.some(region => same(region, input.region) || same(region, 'all'))) { reasons.add('REGION_MISMATCH'); return false; }
    if (!input.region && (gamingApplicabilityScopeRequired(input, 'region') || !isGamingGameplayFreshnessEvidence(item)) && item.regions?.length && !item.regions.some(region => same(region, 'all'))) { reasons.add('REGION_REQUIRED'); return false; }
    const from = timestamp(item.effectiveFrom);
    const until = timestamp(item.effectiveUntil);
    const published = timestamp(item.publishedAt);
    if ((from !== undefined && from > now) || (published !== undefined && published > now)) { reasons.add('NOT_YET_EFFECTIVE'); return false; }
    if (!historical && until !== undefined && until <= now) { reasons.add('NO_LONGER_EFFECTIVE'); return false; }
    if (item.metadataConflict || item.currentnessMetadata?.status === 'conflicting') {
      reasons.add('CONTRADICTORY_SOURCE_METADATA');
      if (item.authority === 'official' && (item.category === 'official_updates' && classification !== 'live_status'
        || item.category === 'official_status' && item.currentness === 'live_status' && classification === 'live_status'))
        conflictingOfficialCurrentness = true;
      return false;
    }
    if (item.sourcePreview) { reasons.add('PRE_RELEASE_SOURCE'); return false; }
    if (item.metadataUnverified) { reasons.add('APPLICABILITY_METADATA_UNVERIFIED'); return false; }
    if (!historical && input.requestedVersion && item.currentness !== 'current_index' && item.patch && !same(item.patch, input.requestedVersion)
      && !item.baselineForPatches?.some(patch => same(patch, input.requestedVersion))) { reasons.add('PATCH_MISMATCH'); return false; }
    if (item.policyVersion !== GAMING_SOURCE_POLICY_VERSION) { reasons.add('SOURCE_POLICY_REVALIDATION_REQUIRED'); return false; }
    return true;
  });
  // An applicable official contradiction cannot disappear merely because another
  // index agrees with a guide. Historical and static evidence retain their own scope.
  if (conflictingOfficialCurrentness && !historical && ['patch_sensitive', 'seasonal', 'live_status'].includes(classification))
    return result('conflicting', ['CONFLICTING_CURRENTNESS', ...reasons]);
  if (!scoped.length) return result(reasons.has('CONTRADICTORY_SOURCE_METADATA') ? 'conflicting' : 'not_applicable', [...reasons]);
  const recent = (item: GamingFreshnessEvidence, age: number): boolean => {
    const checked = timestamp(item.verifiedAt);
    const fetched = timestamp(item.fetchedAt);
    return checked !== undefined && fetched !== undefined && checked <= now && fetched <= checked && now - checked <= age;
  };
  const oldestVerification = (items: readonly GamingFreshnessEvidence[]): string => new Date(Math.min(...items.map(item => timestamp(item.verifiedAt)!))).toISOString();
  const indexes = scoped.filter(item => item.authority === 'official' && item.currentness === 'current_index'
    && (!item.currentnessMetadata || item.currentnessMetadata.status === 'verified'
      && item.currentnessMetadata.adapterVersion === GAMING_CURRENTNESS_ADAPTER_VERSION)
    && item.metadataConfidence === 'content_extracted' && recent(item, GAMING_FRESHNESS_DEFAULTS[classification])
    && (!input.platform || gamingPlatformEvidenceMatchesRequest(item.platforms, input.platform))
    && (!input.region || item.regions?.some(region => same(region, input.region) || same(region, 'all')))
    && timestamp(item.effectiveFrom) !== undefined && (classification === 'seasonal' ? item.currentSeason : item.currentPatch)
    && (!seasonalPatchRequired || item.currentPatch));
  const versions = new Set(indexes.map(item => [classification === 'seasonal' ? item.currentSeason : '', item.currentPatch,
    item.currentBuild ?? ''].map(value => normalized(value ?? '')).join('|')));
  // A current index for another release neither supplies nor invalidates a
  // documented guide. Conflicting indexes still take the conservative path.
  if (historical || documented && versions.size <= 1 && !same(indexes[0]?.currentPatch, input.requestedVersion)) {
    const matching = scoped.filter(item => item.currentness !== 'current_index' && item.currentness !== 'live_status'
      && item.metadataConfidence === 'content_extracted' && same(item.patch, input.requestedVersion)
      && timestamp(item.verifiedAt) !== undefined && timestamp(item.verifiedAt)! <= now
      && timestamp(item.fetchedAt) !== undefined && timestamp(item.fetchedAt)! <= timestamp(item.verifiedAt)!
      && (!input.platform || gamingPlatformEvidenceMatchesRequest(item.platforms, input.platform))
      && (!input.region || item.regions?.some(region => same(region, input.region) || same(region, 'all'))));
    if (!matching.length) return result('unverified', [...reasons, historical ? 'HISTORICAL_PATCH_COVERAGE_MISSING' : 'REQUESTED_PATCH_COVERAGE_MISSING']);
    if (new Set(matching.flatMap(item => item.build ? [normalized(item.build)] : [])).size > 1)
      return result('conflicting', [...reasons, historical ? 'HISTORICAL_BUILD_APPLICABILITY_CONFLICT' : 'REQUESTED_BUILD_APPLICABILITY_CONFLICT']);
    const claims = new Map<string, string>();
    for (const item of matching) for (const [key, value] of Object.entries(item.mechanicValues ?? {}).slice(0, 16)) {
      if (claims.has(key) && claims.get(key) !== value) return result('conflicting', [...reasons, 'EXPLICIT_MECHANIC_VALUE_CONFLICT']);
      claims.set(key, value);
    }
    if (documented) return result('unverified', [...reasons, 'DOCUMENTED_PATCH_APPLICABILITY_VERIFIED'], matching, {
      usable: true, effectivePatch: input.requestedVersion,
      qualification: 'Only the documented version is verified. Do not claim that it is the active release.'
    });
    return result('current', [...reasons, 'HISTORICAL_PATCH_APPLICABILITY_VERIFIED'], matching, {
      effectivePatch: input.requestedVersion, verifiedAsOf: oldestVerification(matching),
      qualification: 'Applies only to the explicitly requested historical patch; this is not a claim that the patch is currently active.'
    });
  }
  if (classification === 'stable') {
    const usable = scoped.filter(item => recent(item, GAMING_FRESHNESS_DEFAULTS.stable));
    return usable.length ? result('current', [...reasons, 'STABLE_EVIDENCE_CHECKED'], usable, { verifiedAsOf: oldestVerification(usable) })
      : result('stale', [...reasons, 'REVALIDATION_DUE']);
  }
  // Operational status always comes from a recent live official status document and is transient.
  if (classification === 'live_status') {
    const statuses = scoped.filter(item => item.authority === 'official' && item.currentness === 'live_status'
      && item.category === 'official_status' && recent(item, GAMING_FRESHNESS_DEFAULTS.live_status)
      && timestamp(item.sourceUpdatedAt) !== undefined && now - timestamp(item.sourceUpdatedAt)! >= 0
      && now - timestamp(item.sourceUpdatedAt)! <= GAMING_FRESHNESS_DEFAULTS.live_status);
    return statuses.length ? result('current', [...reasons, 'LIVE_STATUS_VERIFIED'], statuses, { verifiedAsOf: oldestVerification(statuses) })
      : result('unverified', [...reasons, 'LIVE_OFFICIAL_STATUS_REQUIRED']);
  }
  if (!indexes.length) {
    const outdatedIndex = scoped.some(item => item.authority === 'official' && item.currentness === 'current_index'
      && !recent(item, GAMING_FRESHNESS_DEFAULTS[classification]));
    return result(outdatedIndex ? 'stale' : 'unverified', [...reasons, outdatedIndex ? 'REVALIDATION_DUE' : 'CURRENT_OFFICIAL_INDEX_REQUIRED']);
  }
  if (versions.size !== 1) return result('conflicting', [...reasons, 'OFFICIAL_CURRENT_APPLICABILITY_CONFLICT']);
  const index = indexes[0];
  const patch = index.currentPatch;
  const build = index.currentBuild;
  const season = classification === 'seasonal' ? index.currentSeason : undefined;
  if (input.requestedVersion && !same(input.requestedVersion, patch)) return result('not_applicable', [...reasons, 'REQUESTED_PATCH_NOT_CURRENT', 'HISTORICAL_AS_OF_UNSUPPORTED']);
  const currentOfficialEvidence = scoped.filter(item => item.authority === 'official'
    && (item.currentness === 'current_index' || (!patch || same(item.patch, patch))
      && (!build || same(item.build, build) || item.baselineForBuilds?.some(value => same(value, build)))));
  guideApplicability = gameplayEvidence.map(guide => {
    const applicability = evaluateGamingGuideApplicability({ guide, game: input.game, question: input.question, mode: input.mode, requestedVersion: input.requestedVersion,
      edition: input.edition, platform: input.platform, region: input.region, currentness: index,
      officialEvidence: currentOfficialEvidence, now: new Date(now) });
    // A matching version cannot restore an artifact excluded by source policy or scope.
    return applicability.status === 'verified_current' && !scoped.some(item => item.id === guide.id)
      ? { ...applicability, status: 'unverified' as const, reasons: [...reasons].slice(0, 8) } : applicability;
  });
  if (guideApplicability.some(guide => guide.reasons.includes('CURRENT_UPDATE_CHANGES_GUIDE_MECHANIC'))) reasons.add('LOWER_AUTHORITY_CONFLICT_EXCLUDED');
  // A source describing another patch is not mixed into a current recommendation.
  // Explicit baseline applicability can preserve selected unchanged facts, never an entire old corpus.
  const matching = scoped.filter(item => {
    if (item.currentness === 'current_index') return false;
    if (isGamingGameplayFreshnessEvidence(item)) return guideApplicability!.some(guide => guide.evidenceId === item.id && guide.status === 'verified_current');
    if (input.platform && !gamingPlatformEvidenceMatchesRequest(item.platforms, input.platform)) return false;
    if (input.region && !item.regions?.some(region => same(region, input.region) || same(region, 'all'))) return false;
    if (build && !same(item.build, build) && !item.baselineForBuilds?.some(value => same(value, build))) return false;
    return item.metadataConfidence === 'content_extracted' && (!season || same(item.season, season))
      && (!patch || same(item.patch, patch) || Boolean(item.baselineForPatches?.some(value => same(value, patch))));
  });
  // Same-patch contradictory official metadata is rejected; numeric IDs never determine precedence.
  const currentOfficial = matching.filter(item => item.authority === 'official');
  const superseded = new Set(currentOfficial.flatMap(item => item.supersedesPatches?.map(normalized) ?? []));
  const supersededBuilds = new Set(currentOfficial.flatMap(item => item.supersedesBuilds?.map(normalized) ?? []));
  let selected = matching.filter(item => (!item.build || !supersededBuilds.has(normalized(item.build)))
    && (!item.patch || !superseded.has(normalized(item.patch))
      || Boolean(patch && item.baselineForPatches?.some(value => same(value, patch)))));
  const remainingBuilds = new Set(selected.flatMap(item => item.build ? [normalized(item.build)] : []));
  if (!build && remainingBuilds.size > 1) return result('conflicting', [...reasons, 'CURRENT_BUILD_APPLICABILITY_CONFLICT']);
  // A single observed build, even an official superseding article, does not prove
  // that no later hotfix is active. Latest-build identity must come from the index.
  if (!build && (remainingBuilds.size === 1 || selected.some(item => item.baselineForBuilds?.length)))
    return result('unverified', [...reasons, 'CURRENT_BUILD_UNVERIFIED']);
  // Explicit same-mechanic numeric claims are comparable; arbitrary prose still
  // requires source-specific interpretation and is not silently asserted conflict-free.
  const authorityRank = { official: 3, specialist: 2, community: 1, unreviewed: 0 } as const;
  const claims = new Map<string, { rank: number; value: string }>();
  const lowerAuthorityConflicts = new Set<string>();
  for (const item of [...selected].sort((a, b) => authorityRank[b.authority] - authorityRank[a.authority])) {
    const mechanics = Object.entries(item.mechanicValues ?? {}).slice(0, 16);
    const rank = authorityRank[item.authority];
    // Reject the whole weaker source before any of its other claims enter comparison.
    if (mechanics.some(([key, value]) => {
      const prior = claims.get(key);
      return prior && prior.rank > rank && prior.value !== value;
    })) {
      lowerAuthorityConflicts.add(item.id);
      continue;
    }
    for (const [key, value] of mechanics) {
      const prior = claims.get(key);
      if (prior && prior.value !== value) {
        return result('conflicting', [...reasons, 'EXPLICIT_MECHANIC_VALUE_CONFLICT']);
      } else if (!prior) claims.set(key, { rank, value });
    }
  }
  if (lowerAuthorityConflicts.size) {
    selected = selected.filter(item => !lowerAuthorityConflicts.has(item.id));
    reasons.add('LOWER_AUTHORITY_CONFLICT_EXCLUDED');
  }
  if (gameplayEvidence.length && !guideApplicability.some(guide => guide.status === 'verified_current')) {
    const applicabilityStatus = guideApplicability.some(guide => guide.status === 'conflicting') ? 'conflicting'
      : guideApplicability.every(guide => guide.status === 'stale') ? 'stale' : 'unverified';
    return result(applicabilityStatus, [...reasons, 'CURRENT_PATCH_COVERAGE_MISSING',
      ...new Set(guideApplicability.flatMap(guide => guide.reasons))].slice(0, 16), [], {
      ...(patch ? { effectivePatch: patch } : {}), ...(build ? { effectiveBuild: build } : {}), ...(season ? { season } : {})
    });
  }
  if (!selected.length) return result('unverified', [...reasons, 'CURRENT_PATCH_COVERAGE_MISSING'], [], { ...(patch ? { effectivePatch: patch } : {}), ...(season ? { season } : {}) });
  return result('current', [...reasons, 'OFFICIAL_CURRENT_APPLICABILITY_VERIFIED', ...(scoped.length > selected.length + indexes.length ? ['INAPPLICABLE_PATCH_EVIDENCE_EXCLUDED'] : [])], [...selected, ...indexes],
    { verifiedAsOf: oldestVerification(indexes), ...(patch ? { effectivePatch: patch } : {}), ...(build ? { effectiveBuild: build } : {}), ...(season ? { season } : {}) });
}
