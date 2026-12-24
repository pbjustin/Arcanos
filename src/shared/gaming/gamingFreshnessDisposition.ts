import { GAMING_SOURCE_POLICY_VERSION,
  type GamingFreshnessEvidence, type GamingFreshnessEvaluation } from './gamingFreshnessCore.js';
import { gamingApplicabilityScopeRequired, isGamingGameplayFreshnessEvidence } from './gamingGuideApplicability.js';
import { gamingPlatformEvidenceMatchesRequest } from './gamingPlatformIdentity.js';
import { namedVersions } from '@shared/evidence/semanticFigures.js';
import { normalizeGamingGameIdentity } from './gamingGameIdentity.js';

export { resolveGamingFreshnessDisposition, type GamingFreshnessDisposition } from './gamingQuestionFreshnessPolicy.js';


export const GAMING_UNVERIFIED_GUIDE_WARNING = 'Current patch compatibility could not be verified. These recommendations are based on the available grounded guides and may be outdated if recent balance changes affected these items or mechanics.';
export const GAMING_STALE_GUIDE_WARNING = 'The available grounded guide evidence appears out of date. These recommendations may be outdated, and compatibility with the current patch has not been established.';

export const GAMING_SUPPLIED_GUIDE_WARNING = 'This answer uses your supplied guide. Compatibility with the latest patch has not been independently verified.';
export const GAMING_VERSION_WARNING = 'Later patches and hotfixes have not been independently verified. Mechanics may have changed.';

/** Display only the scope the backend checked. Never infer publisher authority. */
export function gamingGuideScopeNotice(input: { supplied: boolean; historical: boolean; version?: string; expired: boolean }): string {
  const basis = input.supplied ? 'your supplied guide' : 'the cited documentation';
  if (!input.version) return GAMING_SUPPLIED_GUIDE_WARNING;
  const version = /^\d{1,3}\.\d{1,3}(?:\.\d{1,3})?$/u.test(input.version) ? 'version ' + input.version : 'the requested version';
  return 'This answer uses ' + basis + ' for ' + (input.historical ? 'historical ' : '') + version
    + ' only. ' + (input.expired ? 'The documented period of applicability has ended. ' : '') + GAMING_VERSION_WARNING;
}

/** Source-scoped delivery relaxes only unknown freshness or requested-patch compatibility. */
export function gamingSourceScopedEvidenceEligible(item: GamingFreshnessEvidence, input: {
  prompt: string; platform?: string; region?: string; edition?: string; requestedVersion?: string;
}, now: Date): boolean {
  // Where a reading sees the labels of a page, one that names no platform or region is no mismatch, unless the question is about something that depends on it.
  const unnamed = (values: readonly string[] | undefined, field: 'platform' | 'region') =>
    item.labelsRead === true && !values?.length && !gamingApplicabilityScopeRequired(input, field);
  const time = now.getTime();
  const from = Date.parse(item.effectiveFrom ?? '');
  const until = Date.parse(item.effectiveUntil ?? '');
  return Number.isFinite(time) && item.policyVersion === GAMING_SOURCE_POLICY_VERSION
    && !['current_index', 'live_status'].includes(item.currentness) && item.category !== 'official_status'
    && !item.metadataConflict && item.currentnessMetadata?.status !== 'conflicting'
    && ![item.effectiveFrom, item.effectiveUntil, item.publishedAt].some(value => value && !Number.isFinite(Date.parse(value)))
    && !(from > time) && !(until <= time) && !(Date.parse(item.publishedAt ?? '') > time)
    && (!input.requestedVersion || !item.patch || item.patch === input.requestedVersion
      || item.baselineForPatches?.includes(input.requestedVersion) === true)
    && (!input.platform || unnamed(item.platforms, 'platform') || gamingPlatformEvidenceMatchesRequest(item.platforms, input.platform))
    && (!input.region || unnamed(item.regions, 'region') || item.regions?.some(region => ['all', input.region!.toLowerCase()].includes(region.toLowerCase())) === true)
    && (!gamingApplicabilityScopeRequired(input, 'platform') || !!input.platform)
    && (!gamingApplicabilityScopeRequired(input, 'region') || !!input.region)
    && !(item.metadataUnverified && (input.edition || input.platform || input.region));
}

/** A day that a page or the service recorded, or nothing for one that is no day or still to come. */
export function gamingSourceDate(value: string | undefined, now: Date): string | undefined {
  if (!value || !/^\d{4}-\d{2}-\d{2}(?:T|$)/u.test(value)) return;
  const parsed = Date.parse(value);
  if (Number.isFinite(parsed) && parsed <= now.getTime()
    && new Date(parsed).toISOString().slice(0, 10) === value.slice(0, 10)) return value.slice(0, 10);
}

/** A version as a notice prints it. A notice never repeats other text of a page. */
const printedVersion = (value: unknown): string | undefined => typeof value === 'string' && /^\d{1,4}(?:\.\d{1,4}){0,3}$/u.test(value.trim())
  ? 'version ' + value.trim() : undefined;

/**
 * An older guide that says itself that it also holds for the current release
 * is delivered as current. The reader is told which version it was written for.
 */
export function gamingContinuityNotice(sources: ReadonlyArray<{ freshnessMetadata?: Record<string, unknown> }>): string {
  const labels = sources.map(source => (source.freshnessMetadata ?? {}) as Partial<GamingFreshnessEvidence>);
  const current = labels.find(item => item.currentness === 'current_index' && printedVersion(item.currentPatch))?.currentPatch;
  return labels.flatMap(({ patch, baselineForPatches }, index) => current && patch !== current && printedVersion(patch) && baselineForPatches?.includes(current)
    ? ['Source ' + (index + 1) + ' is written for ' + printedVersion(patch) + ' and states that it also applies to ' + printedVersion(current) + ', the current release.'] : []).join(' ');
}

/** What was compared, and that this is no more than that. `releases` are those whose notes the reviews were shown whole. */
export function gamingComparedNotesNotice(releases: readonly string[]): string {
  const named = [...new Set(releases)].slice(0, 3);
  return named.length ? 'This answer was compared with the official notes for ' + named.join(' and ') + ', and no change to it was found in them. '
    + 'Other updates were not checked.' : '';
}

/** The release that official notes are about, as a notice names it: a version, or else the day of publication. */
export function gamingReleaseName(item: Pick<GamingFreshnessEvidence, 'patch' | 'publishedAt' | 'sourceDates'>, now: Date): string | undefined {
  const date = gamingSourceDate(item.sourceDates?.publishedAt ?? item.publishedAt, now);
  return printedVersion(item.patch) ?? (date ? 'the update of ' + date : undefined);
}

/** Where only the current release will do, an older guide answers nothing. The reader learns that there is one, and why it was not used. */
export function gamingHistoricalGuideNotice(guides: readonly GamingFreshnessEvidence[], now: Date): string {
  const known = [...new Set(guides.map(item => {
    const date = gamingSourceDate(item.sourceDates?.sourceUpdatedAt ?? item.sourceDates?.publishedAt ?? item.publishedAt, now);
    return [printedVersion(item.patch) ? 'for ' + printedVersion(item.patch) : '', date ? 'dated ' + date : ''].filter(Boolean).join(', ');
  }).filter(Boolean))].slice(0, 3);
  return 'The request asks for the current release, and no guide that was checked is verified for it. '
    + (known.length ? 'Older guidance was found (' + known.join('; ') + ') and was not used. ' : 'Guidance without a verified version was found and was not used. ')
    + 'It can be used as historical information if the request allows that.';
}

/** Render one server-owned notice per selected source set, with explicit date provenance. `versions` holds the
 * versions that a page names itself. Where they do not include the requested one the notice prints them, so that
 * the reader sees which version the page is written against whatever a review of the answer found. */
export function gamingSourceScopedGuideNotice(sources: readonly (GamingFreshnessEvidence & { versions?: readonly string[] })[], requestedVersion: string | undefined,
  now: Date, suppliedStableGuide = false): string {
  const byNotice = new Map<string, number[]>();
  sources.forEach((source, index) => {
    const updated = gamingSourceDate(source.sourceDates?.sourceUpdatedAt, now);
    const published = gamingSourceDate(source.sourceDates?.publishedAt, now);
    const accessed = gamingSourceDate(source.fetchedAt, now);
    const dateNotice = updated && published && updated === published ? 'published and last updated on ' + updated + '.'
      : updated ? 'last updated on ' + updated + '.'
        : published ? 'published on ' + published + '.'
          : accessed ? 'accessed on ' + accessed + '. Its publication date could not be verified.'
            : 'publication date could not be verified.';
    const requested = requestedVersion ? namedVersions('version ' + requestedVersion) : [];
    const other = requested.length && !source.versions?.includes(requested[0]) ? source.versions?.slice(0, 3) ?? [] : [];
    const notice = dateNotice + (other.length ? ' It mentions version ' + other.join(', ') + '.' : '') + (source.sourcePreview
      ? ' This information comes from pre-release documentation. Features, requirements, and rewards may differ in the released version.' : '');
    byNotice.set(notice, [...(byNotice.get(notice) ?? []), index + 1]);
  });
  const dates = [...byNotice].map(([notice, indices]) => {
    const label = sources.length === 1 ? 'Source' : indices.length === 1 ? 'Source ' + indices[0] : 'Sources ' + indices.join(', ');
    return label + ' ' + notice;
  });
  if (suppliedStableGuide) return [GAMING_SUPPLIED_GUIDE_WARNING, ...dates].join(' ');
  const compatibility = requestedVersion && /^\d{1,3}\.\d{1,3}(?:\.\d{1,3})?$/u.test(requestedVersion)
    ? 'Compatibility with game version ' + requestedVersion + ' has not been independently verified.'
    : 'Current gameplay compatibility has not been independently verified.';
  return [...dates, compatibility,
    'The details below reflect what the cited sources document. Some gameplay details may have changed.'].join(' ');
}

// A denial governs only its immediate version predicate. Check every sibling.
const NUMBERED_CURRENTNESS = /\b\d+(?:\.\d+){1,3}\s+(?:is|remains)\s+(?:still\s+)?(?:the\s+)?(?:current|latest|newest|active|live)\b/giu;
const UNCERTAIN_VERSION = /\b(?:(?:cannot|can['’]t|could not|couldn['’]t)\s+(?:independently\s+)?(?:confirm|verify|establish|tell)|unsure|uncertain|unclear|not sure)\s+(?:whether|if)\s+(?:the\s+)?(?:(?:patch|update|release|version|build)\s+)?$/iu;

/** Obvious affirmative freshness claims are forbidden on qualified recommendations. */
export function gamingAnswerClaimsVerifiedCurrentness(answer: string): boolean {
  const text = answer.replaceAll(GAMING_UNVERIFIED_GUIDE_WARNING, '').replaceAll(GAMING_STALE_GUIDE_WARNING, '')
    .replace(/\b(?:not|never)\s+(?:(?:yet|been|be)\s+){0,2}(?:(?:verified|confirmed|proven|guaranteed)(?:\s+(?:(?:to\s+be|as)\s+)?compatible)?|compatible|tested|updated|optimized)\b/giu, 'unverified');
  // A date or preview disclaimer cannot establish a present rollout.
  // Exclude a player's future/conditional action and explicit denials.
  return /\b(?:is|are|remains?)\s+(?:(?:now|currently|already|still)\s+)?(?:live|available|enabled|active|released|deployed)\s+(?:on|across|for)\s+(?:(?:the|all|every|most|live|public|production|official|game)\s+){0,3}(?:servers?|realms?|regions?|platforms?)\b/iu.test(text)
    || /\b(?:is|are|has|have)\s+(?:now|currently|already)\s+(?:live|gone live|launched|rolled out|been released)\b/iu.test(text)
    || /\b(?:verified|confirmed|proven|guaranteed)(?:\s+(?:to\s+be|as))?\s+(?:current|up[- ]to[- ]date|compatible\s+with\s+(?:the\s+)?(?:latest|current)\s+patch)\b/iu.test(text)
    || /\b(?:this|the|these|my|our)\s+(?:[\p{L}\p{N}'’-]+\s+){0,6}(?:build|guide|recommendations?|advice|loadout|strategy)\s+(?:is|are|remains?)\s+(?:(?:verified|still|now|currently)\s+){0,2}(?:current|up[- ]to[- ]date|(?:latest|current)[- ]patch\s+compatible)\b/iu.test(text)
    || /\b(?:this|the|these|my|our)\s+(?:build|guide|recommendations?|advice|loadout|strategy)\s+(?:(?:is|are|remains?)\s+)?(?:(?:verified|still|now|currently)\s+){0,2}(?:current|up[- ]to[- ]date)\b/iu.test(text)
    || /\b(?:here\s+is|this\s+is|these\s+are|use|choose|equip|try|this|these|our|my)\s+(?:an?\s+|the\s+)?(?:current|latest|newest|up[- ]to[- ]date)\s+(?:[\p{L}\p{N}'’-]+\s+){0,6}(?:build|guide|recommendations?|loadout|strategy|meta)\b/iu.test(text)
    || /\b(?:compatible\s+with|works?\s+on|applies\s+to|valid\s+(?:for|on)|tested\s+(?:on|for)|updated\s+for|optimized\s+for|verified\s+for)\s+(?:the\s+)?(?:latest|current|newest|live)\s+(?:patch|build|release|version|update|servers?)\b/iu.test(text)
    || /\b(?:latest|current|newest)\s+patch\s+(?:compatible|compatibility\s+(?:is\s+)?(?:verified|confirmed|established|proven))\b/iu.test(text)
    || /\b(?:current|latest|newest|active)\s+(?:patch|hotfix|update|release|version|build(?:\s+(?:number|version))?)\s*(?:is|are|:|=)\s*(?:v(?:ersion)?\.?\s*)?\d/iu.test(text)
    || [...text.matchAll(NUMBERED_CURRENTNESS)].some(match =>
      !UNCERTAIN_VERSION.test(text.slice(Math.max(0, match.index - 160), match.index)))
    || /\b(?:on|for|in)\s+(?:the\s+)?(?:current|latest|newest)\s+patch\s+(?:v(?:ersion)?\.?\s*)?\d/iu.test(text)
    || /\b(?:is|are|remains?)\s+(?:still\s+)?(?:the\s+)?(?:current|latest)\s+(?:best|meta|optimal|strongest|build|guide|recommendation)\b/iu.test(text);
}

/** Only these non-security source availability outcomes permit a qualified recommendation. */
export function isGamingAdvisoryCurrentnessOperation(input: {
  decisions: readonly { decision: string; reasonCodes: readonly string[] }[];
}): boolean {
  const unavailable = new Set(['INSUFFICIENT_EXTRACTION', 'INSUFFICIENT_GAMEPLAY_EVIDENCE', 'SOURCE_FETCH_FAILED', 'SOURCE_TIMEOUT', 'FETCH_BUDGET_EXHAUSTED']);
  return input.decisions.length > 0 && input.decisions.every(item => item.decision !== 'rejected'
    || item.reasonCodes.length > 0 && item.reasonCodes.every(reason => unavailable.has(reason)));
}

/** This selects gameplay only; callers must still pass the independent bounded CLEAR assessment. */
export function selectGamingAdvisoryGameplayEvidence(input: {
  game: string;
  freshness: GamingFreshnessEvaluation;
  evidence: readonly GamingFreshnessEvidence[];
  now: Date;
}): { selectedEvidenceIds: string[]; status: 'unverified' | 'stale'; qualification: string; conflict: boolean } {
  const gameplay = input.evidence.filter(item => !item.sourcePreview && isGamingGameplayFreshnessEvidence(item)
    && item.policyVersion === GAMING_SOURCE_POLICY_VERSION
    && normalizeGamingGameIdentity(item.game) === normalizeGamingGameIdentity(input.game));
  const claims = new Map<string, string>();
  let conflict = input.freshness.status === 'conflicting'
    || gameplay.some(item => item.metadataConflict || item.currentnessMetadata?.status === 'conflicting')
    || input.freshness.guideApplicability?.some(item => item.status === 'conflicting'
      || item.reasons.includes('CURRENT_UPDATE_CHANGES_GUIDE_MECHANIC')) === true;
  for (const item of gameplay) for (const [key, value] of Object.entries(item.mechanicValues ?? {}).slice(0, 16)) {
    if (claims.has(key) && claims.get(key) !== value) conflict = true;
    claims.set(key, value);
  }
  const stale = input.freshness.status === 'stale'
    || input.freshness.guideApplicability?.some(item => item.status === 'stale') === true
    || gameplay.some(item => item.effectiveUntil && Number.isFinite(Date.parse(item.effectiveUntil))
      && Date.parse(item.effectiveUntil) <= input.now.getTime());
  return { selectedEvidenceIds: conflict ? [] : gameplay.map(item => item.id), status: stale ? 'stale' : 'unverified',
    qualification: stale ? GAMING_STALE_GUIDE_WARNING : GAMING_UNVERIFIED_GUIDE_WARNING, conflict };
}
