import { resolveGamingRequestEdition, gamingEditionEvidenceMatchesRequest, gamingRequestTargetsExtraContent } from './gamingGameIdentity.js';
import { detectGamingRegistryAlias, gamingRegistryAmbiguousScopeQualifier, gamingRegistryDistinctScopeQualifier, gamingRegistryEditionNames, gamingRegistryExpansionNames, gamingRegistrySourceGameMatchesRequest,
  normalizeGamingRegistryEdition, readGamingRegistryEditionScope, resolveGamingRegistryGame, gamingApplicabilityAssertionContext,
  gamingRegistryLiteralPattern, type GamingRegistryGame } from './gamingGameRegistry.js';
import { resolveGamingFreshnessDisposition } from './gamingFreshnessDisposition.js';
import { GAMING_QUESTION_READ } from './gamingPlayerContext.js';
import { classifyGamingDocumentQuality, detectGamingDocumentGame } from './gamingDocumentIngestionCore.js';
import { normalizeGamingGameIdentity, normalizeGamingEditionIdentity, resolveGamingGuideIdentity } from './gamingGameIdentity.js';
import { buildGamingRetrievalTerms, buildGamingRequestRequirements, hasGamingRelevantGuideContribution, gamingTermCoverage, gamingAttributableClaimText } from './gamingRetrievalPolicy.js';
import { allowsGamingSourceScopedDelivery } from './gamingQuestionFreshnessPolicy.js';
import { assessGamingSourcePolicy, classifyGamingQuestionFreshness, extractGamingFreshnessMetadata, evaluateGamingFreshness, type GamingFreshnessEvidence, type GamingSourcePolicyAssessment } from './gamingFreshnessCore.js';
import type { GamingStoredKnowledgeInput } from './gamingStoredEvidenceCore.js';
import type { ResolvedGamingDocument } from '@services/gamingDocumentResolution.js';
import { assessGamingStructuralUsability, gamingEditionRequirements, readGamingEvidenceUnits, selectGamingEditionScopedEvidence, selectGamingSourceEditionScopedEvidence, selectGamingGameScopedDocument, isGamingDocumentMetadataUnit, isGamingReadableUnit, gamingPrimarySourceDeclarationPattern, withWholeGamingRecords } from './gamingStructuralEvidence.js';
import { createGamingClearAssessment, classifyGamingClearQuestion, gamingClearContextFingerprint,
  type GamingClearSourceRole } from './gamingClearPolicy.js';
import { detectGamingLeadingGameAlias, isGamingAcquiredTopicTitle } from '@services/gamingGameDetection.js';
import { gamingPlatformEvidenceMatchesRequest } from './gamingPlatformIdentity.js';
import { gamingAcquiredGameDeclarationPattern, withoutGamingAcquiredGameDeclarations } from './gamingGameDeclaration.js';
import { gamingIdentityNeedsExplicitContext, gamingClearScopeNames, gamingNamePlaces, gamingNameThenSpeaks, gamingLabelNamesGameFirst, readGamingAcquiredAliasDeclarations, readGamingAcquiredRelease,
  resolveGamingAcquiredIdentity, hasGamingAffirmativeIdentityProse, readGamingGameplayOwnership,
  readGamingPrimaryGameDefinition, readGamingAuthoredReleasePreview, gamingAcquiredNominalScope, gamingTitledGameBeforeAdjunct, gamingTitledEdition, withoutLooseQuoteMarks, withoutOpenEditionClaims,
  GAMING_ACQUIRED_SCOPE_BOUNDARY } from './gamingAcquiredIdentity.js';
import { normalizeGamingComparableIdentity } from './gamingGameRegistry.js';
import { gamingArticleContinuationIsRetained, gamingDocumentFlatProse } from './gamingDocumentTextNormalization.js';

export { gamingClearScopeNames, gamingShortNames } from './gamingAcquiredIdentity.js';

const containsIdentity = (text: string, expected: string): boolean => (`-${normalizeGamingGameIdentity(text)}-`)
  .includes(`-${normalizeGamingGameIdentity(expected)}-`);
const DOCUMENT_LABEL = /^(?:(?:beginner|boss|build|class|combat|current|endgame|loadout|mechanics|patch|progression|pve|pvp|quest|raid|route|season|strategy|survival|synthetic)-){0,4}(?:guide|build|loadout|walkthrough|wiki|tips|patch-notes|release-notes|update-notes)$/u;
const PUBLISHER_DATE_PREFACE = /\b(?:last\s+)?(?:updated|published)(?:\s+on)?\s+(?:(?:January|February|March|April|May|June|July|August|September|October|November|December)\s+\d{1,2}(?:,\s*|\s+)\d{4}|\d{4}-\d{2}-\d{2})(?=\s|[.|•–—]|$)/iu;
const PUBLISHER_BYLINE_PREFACE = /^(?:written\s+)?by\s+[\p{L}][\p{L}'’.-]*(?:\s+[\p{L}][\p{L}'’.-]*){0,5}$/iu;
const PRIMARY_IDENTITY_SCOPE_CHARS = 32_000;
const NON_AFFIRMING_GUIDE_CLAIM = /\b(?:unlike|like|compared|comparison|contrast|similar|if|would|could|may|might|maybe|perhaps|possibly|probably|likely|plan|plans|planned|planning|proposed|expected|expect|intended|supposed|scheduled|speculative|uncertain|unconfirmed|reported|reportedly|alleged|allegedly|not|no|never|instead|versus|poster|captions?|screenshots?|glossary|index|examples?|hypothetical|references?|mentions?)\b|n['\u2019]t\b/iu;
// The resolver already bounds acquired documents. Independent limits make
// incomplete contradiction inspection explicit rather than accepting a suffix.
const IDENTITY_SCOPE_SCAN_LIMITS = Object.freeze({ documentChars: 1_000_000, assertions: 1_024, prefixChars: 512, subjectChars: 160 });

/** Only bounded publisher metadata may precede the independently acquired first heading. */
function acquiredHeadingStart(acquiredStart: string, firstHeading: string | undefined): string {
  if (!firstHeading || acquiredStart.startsWith(firstHeading)) return acquiredStart;
  const offset = acquiredStart.indexOf(firstHeading);
  if (offset < 1 || offset > 160 || !/[\s.!|•–—]$/u.test(acquiredStart.slice(0, offset))) return acquiredStart;
  const preface = acquiredStart.slice(0, offset).trim();
  // A byline-shaped reference or recommendation remains prose, not a subject boundary.
  if (/\b(?:unlike|compared|comparison|contrast|rather|instead|like|not|recommended|related|read|next|in|game|guide|build|covers|for|only)\b/iu.test(preface)) return acquiredStart;
  const date = PUBLISHER_DATE_PREFACE.exec(preface);
  const beforeDate = date ? preface.slice(0, date.index).replace(/^[.!|•–—\s]+|[.!|•–—\s]+$/gu, '') : '';
  const afterDate = date ? preface.slice(date.index + date[0].length).replace(/^[.!|•–—\s]+|[.!|•–—\s]+$/gu, '') : '';
  // Date and author are separate metadata clauses; do not splice a date out of prose.
  if (date && beforeDate && afterDate) return acquiredStart;
  const byline = (date ? beforeDate || afterDate : preface).replace(/^[.!|•–—\s]+|[.!|•–—\s]+$/gu, '');
  return (date || byline) && (!byline || PUBLISHER_BYLINE_PREFACE.test(byline))
    ? acquiredStart.slice(offset) : acquiredStart;
}

export interface GamingSourceIdentityDiagnostic {
  ruleId: string;
  evidenceCategory: 'structured_field' | 'prose_metadata' | 'document_title' | 'body_heading' | 'body_scope' | 'edition_scope' | 'acquired_anchors';
  subjectKind?: 'article_topic' | 'game_identity' | 'unknown';
  scope?: 'source_global' | 'local_reference' | 'unknown';
  determination?: 'corroborated' | 'explicit_contradiction' | 'insufficient_corroboration';
}
export interface GamingSourceIdentityAssessment {
  status: 'verified' | 'unknown' | 'conflict';
  /** Independent acquired game proof; an edition-only reason never supplies it. */
  gameIdentityVerified?: boolean;
  /** The page names the requested game, and only rules that infer a subject from the wording of its prose doubt it.
   * A reading of the evidence may settle that for one transient request. Nothing is proven here. */
  pending?: true;
  /** Sentences of the page say what needs an expansion or an edition. Each may restrict any fact of the page, so nothing of it is read without them. */
  restricted?: true;
  reasonCodes: string[];
  /** Closed server rule/category only; publisher content and request text stay private. */
  diagnostic: GamingSourceIdentityDiagnostic;
}

type AcquiredBodySubject = {
  text: string;
  index: number;
  explicitGameScope: boolean;
  namedGameScope: boolean;
  embeddedPredicate?: boolean;
  /** The scope opens its sentence: "In Name, ...". It then sets the whole sentence in that game. */
  opensSentence?: boolean;
};

/** A complete registered name can end an embedded in-phrase before the
 * sentence's own predicate. Require a grammatical complement so lowercase
 * alone cannot turn an unfamiliar family title into its registered parent. */
function hasEmbeddedGamePredicate(subject: string): boolean {
  const predicate = /\s+(?=(?:is|are)\s+(?:(?:\p{Ll}{2,24}ly\s+){0,2}(?:similar\s+to|different\s+from)\s+\S|(?:[\p{Ll}-]{1,40}\s+){1,5}(?:which|that)\s+\p{Ll})|(?:has|have)\s+(?:\d+|one|two|three|four|five|six|seven|eight|nine|ten)\s+[\p{Ll}-]{1,40}\s+per\s+\p{Ll})/u.exec(subject);
  return Boolean(predicate && detectGamingRegistryAlias(subject.slice(0, predicate.index), true, true));
}

/** Inspect bounded acquired scope clauses, preserving visibly quoted/reference context. */
function acquiredBodySubjects(prose: string, titledNames: readonly string[] = []): { subjects: AcquiredBodySubject[]; unquotedText: string; complete: boolean } {
  let complete = true;
  let quotedPassages = 0;
  const quotedNames: Array<{ start: number; end: number }> = [];
  const scopeIntroducer = `(?:${gamingPrimarySourceDeclarationPattern().source}|\\bin(?: the game)?\\s+)`;
  const quotedScope = new RegExp(`${scopeIntroducer}\\s*$`, 'iu');
  const unquoted = prose.replace(/"[^"]*"|“[^”]*”|`[^`]*`|(?:^|\s)'(?:[^']|(?<=\w)'(?=\w))*'|‘[^’]*’/gu,
    (quote, offset: number) => {
      if (++quotedPassages > IDENTITY_SCOPE_SCAN_LIMITS.assertions) {
        complete = false;
        return ' '.repeat(quote.length);
      }
      const name = quote.replace(/^[\s"“`'‘]+|[\s"”`'’]+$/gu, '');
      // Quoting a game name does not turn an affirmative scope into a quoted passage.
      // The apostrophe-safe single-quote matcher consumes leading whitespace;
      // retain that whitespace when reading the acquired scope introducer.
      const quoteStart = offset + (quote.match(/^\s*/u)?.[0].length ?? 0);
      const scopePrefix = prose.slice(Math.max(0, quoteStart - IDENTITY_SCOPE_SCAN_LIMITS.prefixChars), quoteStart);
      if (quoteStart > IDENTITY_SCOPE_SCAN_LIMITS.prefixChars && /^\s*$/u.test(scopePrefix)) complete = false;
      const scopeName = quotedScope.test(scopePrefix);
      const declarationName = /\bgame\s*:\s*$/iu.test(scopePrefix);
      const namedGameScope = /\bin the game\s*$/iu.test(scopePrefix);
      const titleSuffix = prose.slice(offset + quote.length, offset + quote.length + IDENTITY_SCOPE_SCAN_LIMITS.prefixChars)
        .match(/^\s+(?:guide|build|loadout|meta|walkthrough|wiki|tips?)\b/iu)?.[0] ?? '';
      if ((scopeName || declarationName || titleSuffix) && name.length > IDENTITY_SCOPE_SCAN_LIMITS.prefixChars) {
        complete = false;
        return ' '.repeat(quote.length);
      }
      if (namedGameScope && name.length > 120) complete = false;
      const explicitQuotedName = namedGameScope && name.length <= 120 && !/[.!?;\n]/u.test(name);
      let preserveName = explicitQuotedName || Boolean(detectGamingLeadingGameAlias(name, true).game);
      // Metadata interpretation is only allowed to corroborate a quoted name
      // in one of the acquired scope frames. Skip it for ordinary quotations.
      if (!preserveName && (scopeName || declarationName || titleSuffix)) {
        const namedSubject = detectGamingDocumentGame({ canonicalUrl: '', pageTitle: `${name}${titleSuffix || ' guide'}`,
          allowAcquiredTopicIdentity: namedGameScope });
        preserveName = Boolean(detectGamingLeadingGameAlias(name).game)
          || namedSubject.source === 'page_metadata' && namedSubject.confidence >= 0.8;
      }
      if (preserveName) quotedNames.push({ start: offset + (quote.match(/^[\s"“`'‘]+/u)?.[0].length ?? 0), end: offset + quote.length });
      return preserveName ? quote.replace(/^[\s"“`'‘]+|[\s"”`'’]+$/gu, boundary => ' '.repeat(boundary.length)) : ' '.repeat(quote.length);
    });
  const subjects: AcquiredBodySubject[] = [];
  let acquiredScopes = 0;
  for (const match of unquoted.matchAll(new RegExp(scopeIntroducer, 'giu'))) {
    if (++acquiredScopes > IDENTITY_SCOPE_SCAN_LIMITS.assertions) { complete = false; break; }
    // The edition and acquired-body scanners share the same completeness rule.
    // Retaining an unfinished comparison cannot establish verified authority.
    if (!gamingApplicabilityAssertionContext(unquoted, match.index).complete) complete = false;
    const before = unquoted.slice(Math.max(0, match.index - IDENTITY_SCOPE_SCAN_LIMITS.prefixChars), match.index);
    const prefixStart = Math.max(...['.', '!', '?', ';', ',', '\n'].map(boundary => before.lastIndexOf(boundary))) + 1;
    const prefix = before.slice(prefixStart);
    const prefixComplete = match.index <= IDENTITY_SCOPE_SCAN_LIMITS.prefixChars || prefixStart > 0;
    const subjectStart = match.index + match[0].length;
    const subjectWindow = unquoted.slice(subjectStart, subjectStart + IDENTITY_SCOPE_SCAN_LIMITS.subjectChars);
    const explicitGameScope = /^(?:this|in the game)\b/iu.test(match[0]);
    // One lookahead character prevents the scan edge from manufacturing a
    // boundary after a period; the acquired subject bound remains unchanged.
    const boundary = GAMING_ACQUIRED_SCOPE_BOUNDARY.exec(unquoted.slice(subjectStart,
      subjectStart + IDENTITY_SCOPE_SCAN_LIMITS.subjectChars + 1));
    if (explicitGameScope && subjectStart + subjectWindow.length < unquoted.length
      && (!boundary || boundary.index >= subjectWindow.length)) complete = false;
    const subjectClause = subjectWindow.slice(0, boundary?.index ?? subjectWindow.length).trim();
    let ambiguousNominalScope = false;
    const nominalScope = (value: string, commaDelimited = false): string => {
      const subject = gamingTitledGameBeforeAdjunct(value, titledNames)
        ?? gamingAcquiredNominalScope(value, commaDelimited, /^in the game\b/iu.test(match[0]), prefix);
      if (subject === undefined) ambiguousNominalScope = true;
      return subject ?? '';
    };
    // An explicitly quoted title is nominal even when its words form a sentence.
    // Keep the quote's own bounds; a later gameplay predicate cannot rename it.
    const quotedName = quotedNames.find(name => name.start >= subjectStart && name.end <= subjectStart + subjectWindow.length
      && /^\s*$/u.test(unquoted.slice(subjectStart, name.start)));
    // An explicit spoiler warning may list character events rather than name a
    // game. Inspect its complete bounded sentence; retain its text and every
    // other declaration for applicability, spoiler and contradiction checks.
    if (!quotedName && /^this\s+guide\s+covers\s+$/iu.test(match[0])
      && prefixComplete && /^(?:chapter\s+\d{1,3}\s+)?spoiler\s+warning\s*:\s*$/iu.test(prefix.trim())) {
      const warningEnd = /[.!?;\n]/u.exec(subjectWindow)?.index;
      const warning = warningEnd === undefined ? '' : subjectWindow.slice(0, warningEnd).trim();
      const event = "\\p{Lu}[\\p{L}-]{0,39}['’]s\\s+\\p{Ll}[\\p{L}-]{0,39}";
      const encounters = '\\p{Lu}[\\p{L}-]{0,39}(?:\\s+and\\s+\\p{Lu}[\\p{L}-]{0,39})?\\s+encounters';
      if (new RegExp(`^${event}(?:(?:,\\s*(?:and\\s+)?|\\s+and\\s+)${event})*(?:,\\s+and\\s+the\\s+full\\s+${encounters})?$`, 'u').test(warning)
        && !detectGamingRegistryAlias(warning)
        && !/\b(?:game|edition|platform|patch|build|version|season|region|remaster(?:ed)?|remake|classic|dlc|expansion)\b/iu.test(warning)) continue;
    }
    // Only a prepositional scope can continue with a gameplay predicate. A
    // source-global declaration owns its entire nominal subject, including
    // sentence-like titles regardless of capitalization.
    const subject = /^this\b/iu.test(match[0]) ? subjectClause : quotedName ? [unquoted.slice(subjectStart, quotedName.end).trim(),
      nominalScope(unquoted.slice(quotedName.end, subjectStart + subjectWindow.length).split(GAMING_ACQUIRED_SCOPE_BOUNDARY, 1)[0].trim())].filter(Boolean).join(' ')
      : nominalScope(subjectClause, subjectWindow.trimStart().slice(subjectClause.length).startsWith(','));
    // Reference qualifiers apply locally, so a later affirmative clause after
    // a comma or sentence boundary is still independently inspected.
    // Multiword "like" references must lead the clause; a preference verb
    // such as "players like fighting" still asserts the following game scope.
    if (/\b(?:unlike|compared(?:\s+to)?|comparison(?:\s+with)?|contrast(?:\s+to)?|similar(?:ly)?|rather\s+than|instead\s+of|as(?:\s+is\s+the\s+case)?|like)\s*$/iu.test(prefix)
      || /^in\b/iu.test(match[0]) && (/\b(?:unlike|compared\s+to|comparison\s+with|contrast\s+to|similar\s+to)\b(?:\s+(?!but\b|however\b|yet\b|this\b|that\b)[\p{L}'’-]+){1,8}\s*$/iu.test(prefix)
        || prefixComplete && /^\s*(?:(?:just|much)\s+)?like\b(?:\s+(?!but\b|however\b|yet\b|this\b|that\b)[\p{L}'’-]+){1,8}\s*$/iu.test(prefix))
      || /\b(?:not(?:\s+(?:apply|applicable|valid|available|supported|used|found|present|exist|included|be|for)){0,4}|(?:doesn|isn|aren|don|didn)['’]?t(?:\s+(?:apply|exist|work))?|without|except|excluding|unavailable|unsupported)\s*$/iu.test(prefix)
      || /^(?:contrast|comparison|case|addition|particular)\b/iu.test(subject)) continue;
    if (ambiguousNominalScope) complete = false;
    if (subject) subjects.push({ text: subject, index: match.index, explicitGameScope,
      namedGameScope: /^in the game\b/iu.test(match[0]),
      opensSentence: /(?:^|[.!?\n])["'\u201C\u2018(\s]*$/u.test(before),
      embeddedPredicate: !explicitGameScope && !quotedName && prefixComplete && /[\p{L}\p{N}]\s+$/u.test(prefix)
        && hasEmbeddedGamePredicate(subject) });
  }
  return { subjects, unquotedText: unquoted, complete };
}

/** Structural serialization never becomes fallback prose, even when repeated. */
export function gamingClearIntactProseText(document: Pick<ResolvedGamingDocument, 'text' | 'evidenceUnits'> & {
  metrics: Pick<ResolvedGamingDocument['metrics'], 'truncated'>;
}): string {
  const units = readGamingEvidenceUnits(document.evidenceUnits, undefined, document.text);
  let prose = document.text;
  // A metadata serialization can be a prefix of a complete gameplay record.
  // Remove whole records first so a shorter label cannot turn the remainder
  // of an excluded or incomplete record into fallback prose.
  for (const unit of [...units].sort((left, right) => right.text.length - left.text.length)) prose = prose.split(unit.text).join('');
  if (!document.metrics.truncated) return prose.trim();
  let proseEnd = 0;
  for (const match of prose.matchAll(/[.!?](?=\s|$)/gu)) proseEnd = match.index + 1;
  return prose.slice(0, proseEnd).trim();
}

/** A truncated final sentence cannot be evidence for a claim whose qualification may be missing.
 * Where the evidence is read, every whole record is part of it. Otherwise a record needs two of the known labels. */
export function gamingClearIntactSourceText(document: Pick<ResolvedGamingDocument, 'text' | 'metrics' | 'evidenceUnits'>, evidenceReading = false): string {
  if (evidenceReading) document = withWholeGamingRecords(document);
  const units = readGamingEvidenceUnits(document.evidenceUnits, undefined, document.text);
  const prose = gamingClearIntactProseText(document);
  if (units.length) {
    // Parser-verified unit boundaries survive truncation elsewhere. Prose still
    // requires its own final sentence; parser repair never establishes integrity.
    return [prose, ...units.filter(unit => evidenceReading && isGamingReadableUnit(unit)
      || assessGamingStructuralUsability({ units: [unit] }).hasIntactUsableUnit).map(unit => unit.text)].filter(Boolean).join('\n\n');
  }
  return document.metrics.truncated ? prose : document.text;
}

/** Historical expiry exemptions require acquired patch evidence, never a requested label alone. */
export function gamingClearHistoricalSourceVerified(input: Pick<GamingStoredKnowledgeInput, 'prompt' | 'game' | 'mode' | 'requestedVersion' | 'edition' | 'platform'> & { region?: string; [GAMING_QUESTION_READ]?: true },
  freshness: GamingFreshnessEvidence, now: Date): boolean {
  if (!input.requestedVersion || !input[GAMING_QUESTION_READ] && !/\b(?:historical|as of|old patch|previous patch)\b/iu.test(input.prompt)) return false;
  const evaluated = evaluateGamingFreshness({ question: input.prompt, game: input.game, mode: input.mode,
    requestedVersion: input.requestedVersion, edition: input.edition, platform: input.platform, region: input.region,
    evidence: [freshness], now, ...(input[GAMING_QUESTION_READ] ? { [GAMING_QUESTION_READ]: true as const } : {}) });
  return evaluated.usable && evaluated.reasons.includes('HISTORICAL_PATCH_APPLICABILITY_VERIFIED')
    && evaluated.selectedEvidenceIds.includes(freshness.id);
}

/** Corroborate the article subject with an acquired gameplay relationship, including its action and object. */
function hasCorroboratingGuideLead(lead: string, topic: NonNullable<GamingRegistryGame['guideTopics']>[number], game: string,
  candidateOnly = false, requireEntities = true): boolean {
  const prose = acquiredBodySubjects(lead);
  if (!prose.complete || /["“”`]|(?<![\p{L}\p{N}])['‘’]/u.test(prose.unquotedText)) return false;
  const literals = (values: readonly string[]) =>
    `(?<![\\p{L}\\p{N}])(?:${values.map(gamingRegistryLiteralPattern).join('|')})(?![\\p{L}\\p{N}])`;
  const entities = topic.entities.map(entity => new RegExp(literals([entity]), 'iu'));
  // An object in a separate phrase (such as "near the table") cannot complete the action.
  const objectModifiers = String.raw`(?:\s+(?!(?:at|in|on|from|to|near|by|of|off|with|into|onto|beside|around|under|over|through|for|and|or|but|then|where|while|when|after|before|without|overlooking|facing|above|below|behind|across|past|towards?|along)\b)[\p{L}\p{N}][\p{L}\p{N}'\u2019-]{0,31}){0,5}\s+`;
  const actions = topic.actions.map(action => new RegExp(
    `${literals(action.verbs)}${objectModifiers}${literals(action.objects)}`, 'iu'));
  const subjectGroupTail = '(?:\\s+(?:and|with)\\s+(?:(?:his|her|their)\\s+)?(?:(?:fellow|other|the|a|an)\\s+)?[\\p{L}][\\p{L}\\u2019\\x27-]*){0,4}';
  const actors = topic.actions.map(action => action.actors?.map(actor =>
    new RegExp('^' + literals([actor]) + subjectGroupTail + '$', 'iu')));
  if (candidateOnly) {
    const claims = gamingAttributableClaimText(lead, game).split('\n');
    return claims.some(claim => actions.some(action => action.test(claim)));
  }
  for (const [, sentence] of prose.unquotedText.matchAll(/(?:^|(?<=[.!?])\s+)([^.!?\r\n]{1,400})\.(?=\s|$)/gu)) {
    if (NON_AFFIRMING_GUIDE_CLAIM.test(sentence)) continue;
    const claims = gamingAttributableClaimText(sentence, game).split('\n');
    if (claims.some(claim => (!requireEntities || entities.every(entity => entity.test(claim))) && actions.some((action, index) => {
      const match = action.exec(claim);
      if (!match) return false;
      const actionActors = actors[index];
      if (!actionActors?.length) return true;
      const prefix = claim.slice(0, match.index);
      const subject = prefix.split(/(?:\b(?:while|where|whereas|although|because|since|when|if|unless|after|before|as|but)\b|[,;:])/iu).at(-1)?.trim() ?? '';
      return subject.length <= IDENTITY_SCOPE_SCAN_LIMITS.subjectChars && actionActors.some(actor => actor.test(subject));
    }))) return true;
  }
  return false;
}

/** Do not let a planned or wrong-actor registered action supply checkpoint topic terms. */
export function gamingClearGuideTopicCoverageText(text: string, game?: string): string {
  if (!game) return text;
  const topics = resolveGamingRegistryGame(game)?.guideTopics ?? [];
  if (!topics.length) return text;
  const claims = text.split('\n').map(claim => claim.trim()).filter(Boolean);
  return claims.filter(claim => {
    const completeClaim = /[.!?]$/u.test(claim) ? claim : claim + '.';
    const candidateTopics = topics.filter(topic => hasCorroboratingGuideLead(completeClaim, topic, game, true));
    return !candidateTopics.length || candidateTopics.some(topic => hasCorroboratingGuideLead(completeClaim, topic, game, false, false));
  }).join('\n');
}

/** Acquired labels are assertions, never independent proof. Complete names preserve edition distinctions. */
export function assessGamingClearSourceIdentity(document: Pick<ResolvedGamingDocument, 'text' | 'metadata' | 'publicUrl'> & Partial<Pick<ResolvedGamingDocument, 'evidenceUnits'>>,
  input: Pick<GamingStoredKnowledgeInput, 'game' | 'edition' | 'prompt' | 'mode' | 'requestedVersion' | 'semanticEvidence'>,
  policy: GamingSourcePolicyAssessment, allowScopedArticle = false, evidenceReading = false): GamingSourceIdentityAssessment {
  let gameIdentityVerified = false;
  const result = (status: GamingSourceIdentityAssessment['status'], reason: string, ruleId: string,
    evidenceCategory: GamingSourceIdentityDiagnostic['evidenceCategory'],
    classification: Pick<GamingSourceIdentityDiagnostic, 'subjectKind' | 'scope'> = {}): GamingSourceIdentityAssessment =>
    ({ status, gameIdentityVerified: gameIdentityVerified && reason !== 'GAME_MISMATCH',
      reasonCodes: [reason], diagnostic: { ruleId, evidenceCategory,
        subjectKind: status === 'unknown' ? 'unknown' : 'game_identity',
        scope: status === 'unknown' || evidenceCategory === 'structured_field' ? 'unknown' : 'source_global',
        determination: status === 'verified' ? 'corroborated' : status === 'conflict' ? 'explicit_contradiction' : 'insufficient_corroboration',
        ...classification } });
  const acquiredText = document.text;
  // Identity rules read acquired prose as one run of text, as they did before
  // its block line breaks were kept. Offsets and structured records are unchanged.
  document = { ...evidenceReading ? withWholeGamingRecords(document) : document, text: gamingDocumentFlatProse(document.text, document.evidenceUnits) };
  if (document.text.length > IDENTITY_SCOPE_SCAN_LIMITS.documentChars)
    return result('unknown', 'GAME_IDENTITY_UNVERIFIED', 'gaming.identity.source_scope_scan_incomplete', 'body_scope');
  // A publisher's index is read by its adapter and by no model. Its labels are scanned like those of a page that is read.
  input = { ...input, edition: resolveGamingRequestEdition(input), semanticEvidence: evidenceReading || input.semanticEvidence };
  const gameScoped = selectGamingGameScopedDocument(document, input.game, evidenceReading ? 'identity' : undefined);
  if (gameScoped.status === 'conflict') return result('conflict', 'GAME_MISMATCH', 'gaming.identity.structured_game_conflict', 'structured_field');
  if (gameScoped.status === 'unverified') {
    const unsafeForeignScope = readGamingEvidenceUnits(document.evidenceUnits, document.publicUrl, document.text)
      .some(unit => unit.fields.some(field => /^game$/iu.test(field.label.split(/\s+\/\s+/u).at(-1)!)
        && !gamingRegistrySourceGameMatchesRequest(field.value, input.game)));
    return unsafeForeignScope ? result('conflict', 'GAME_MISMATCH', 'gaming.identity.structured_game_conflict', 'structured_field')
      : result('unknown', 'GAME_IDENTITY_UNVERIFIED', 'gaming.identity.local_game_scope_not_intact', 'structured_field');
  }
  document = gameScoped.document;
  // Where the evidence is read, a rule that infers a game from how prose is worded decides nothing. The first doubt is
  // kept as an open question and the rules go on: what the page states outright, and every edition rule, still binds.
  const readable = evidenceReading && gamingPageNamesGame(document, input.game);
  let open: GamingSourceIdentityAssessment | undefined;
  const doubt = (outcome: GamingSourceIdentityAssessment): GamingSourceIdentityAssessment | undefined => {
    const { ruleId, evidenceCategory } = outcome.diagnostic;
    // A sentence can leave the edition open on a page whose game is settled. No name on the page answers that.
    if (evidenceReading && evidenceCategory === 'edition_scope') {
      open ??= { ...result('unknown', 'EDITION_UNVERIFIED', ruleId, evidenceCategory), pending: true };
      return undefined;
    }
    if (!readable) return outcome;
    open ??= { ...result('unknown', 'GAME_IDENTITY_UNVERIFIED', ruleId, evidenceCategory), gameIdentityVerified: false, pending: true };
    return undefined;
  };
  // A "Game" label with another name refuses the page. One that begins with the requested name and then lists something else leaves it open.
  const otherLabel = (value: string, ruleId: string, evidenceCategory: GamingSourceIdentityDiagnostic['evidenceCategory']) => {
    const other = result('conflict', 'GAME_MISMATCH', ruleId, evidenceCategory);
    return gamingLabelNamesGameFirst(value, input.game) ? doubt(other) : other;
  };
  const registryGame = resolveGamingRegistryGame(input.game);
  const expected = new Set([input.game, ...(registryGame ? [registryGame.name, ...registryGame.aliases] : []),
    resolveGamingGuideIdentity(input.game, input.edition)].map(normalizeGamingGameIdentity));
  let scoped = selectGamingEditionScopedEvidence(document, input);
  const editionText = withoutLooseQuoteMarks(acquiredText);
  const statedEdition = evidenceReading ? withoutOpenEditionClaims(editionText, input.game) : editionText;
  const titledEdition = evidenceReading && !input.edition ? gamingTitledEdition({ ...document, text: acquiredText }, input.game) : undefined;
  const editionScope = titledEdition ? { status: 'verified' as const, edition: titledEdition, exclusive: false }
    : readGamingRegistryEditionScope(evidenceReading ? { ...document, text: gamingDocumentFlatProse(statedEdition, document.evidenceUnits) } : document, input.game);
  const distinctScope = (qualifier: string) => gamingRegistryDistinctScopeQualifier(input.game, qualifier);
  // Each distinct qualifier that follows a requested-game name, unless a
  // longer requested name covers the same subject.
  const distinctQualifiers = (identity: string) => [...expected].filter(game => identity.startsWith(`${game}-`)
    && distinctScope(identity.slice(game.length + 1))
    && ![...expected].some(full => full !== game && (identity === full || identity.startsWith(`${full}-`))))
    .map(game => identity.slice(game.length + 1));
  const ambiguousScope = (qualifiers: string[]) => qualifiers.every(qualifier => gamingRegistryAmbiguousScopeQualifier(input.game, qualifier));
  const sourceAliases = new Set<string>();
  const literalSourceGameMatches = (value: string) => expected.has(normalizeGamingGameIdentity(value))
    || gamingRegistrySourceGameMatchesRequest(value, input.game);
  const sourceGameMatches = (value: string) => literalSourceGameMatches(value) || sourceAliases.has(normalizeGamingComparableIdentity(value));
  const editionQualifier = (value: string) => registryGame?.editions.filter(edition => edition.kind === 'edition')
    .some(edition => [edition.name, ...edition.aliases].some(alias => {
      const identity = normalizeGamingGameIdentity(alias);
      return value === identity || value.startsWith(`${identity}-`) && !distinctScope(value.slice(identity.length + 1));
    })) ?? false;
  const expansionQualifier = (value: string) => /^(?:dlc|expansion)(?:-|$)/u.test(value)
    || gamingRegistryExpansionNames(input.game).some(name => {
      const identity = normalizeGamingGameIdentity(name);
      return value === identity || value.startsWith(`${identity}-`);
    });
  if (scoped.reasonCodes.includes('GAME_MISMATCH')) return result('conflict', 'GAME_MISMATCH', 'gaming.identity.structured_game_conflict', 'structured_field');
  const units = readGamingEvidenceUnits(document.evidenceUnits, document.publicUrl, document.text);
  for (const field of units.flatMap(unit => unit.fields)) {
    if (!/^game$/iu.test(field.label.split(/\s+\/\s+/u).at(-1)!) || sourceGameMatches(field.value)) continue;
    const conflict = otherLabel(field.value, 'gaming.identity.structured_game_conflict', 'structured_field');
    if (conflict) return conflict;
  }
  // The acquired title is a signal separate from the body. Only a name it
  // supplies can end before a following adjunct in an acquired body scope.
  const titledNames = [input.game, ...(registryGame ? [registryGame.name, ...registryGame.aliases] : [])]
    .filter(name => !gamingIdentityNeedsExplicitContext(name) && containsIdentity(document.metadata.title ?? '', name));
  const bodyScopes = acquiredBodySubjects(document.text, titledNames);
  const rawArticleScopeAssertions = document.metadata.articleScopeAssertions;
  const articleScopeAssertionsValid = rawArticleScopeAssertions === undefined
    || Array.isArray(rawArticleScopeAssertions) && rawArticleScopeAssertions.length <= 128
      && rawArticleScopeAssertions.every(assertion => typeof assertion === 'string' && assertion.length > 0
        && assertion.length <= 512 && assertion === assertion.trim());
  const articleScopeAssertionScopes = acquiredBodySubjects(articleScopeAssertionsValid
    ? (rawArticleScopeAssertions ?? []).join('\n') : '');
  // The extractor repeats the first heading in the body without punctuation.
  // It is metadata, not a prefix that can hide the first acquired declaration.
  const aliasHeading = document.metadata.headings?.split(/\s+\|\s+/u, 1)[0]?.trim();
  const aliasStart = acquiredHeadingStart(bodyScopes.unquotedText.trimStart(), aliasHeading);
  const aliasProse = aliasHeading && aliasStart.startsWith(aliasHeading)
    && /^(?:\s|[.!?:;]|$)/u.test(aliasStart.slice(aliasHeading.length)) ? aliasStart.slice(aliasHeading.length) : bodyScopes.unquotedText;
  const acquiredAliases = readGamingAcquiredAliasDeclarations(aliasProse);
  const aliasOffset = bodyScopes.unquotedText.length - aliasProse.length;
  const definitionProse = aliasProse.replace(/^[\s.!|•–—]+/u, '');
  const primaryDefinition = readGamingPrimaryGameDefinition(definitionProse);
  const primaryDefinitionScope = primaryDefinition ? { text: primaryDefinition,
    index: aliasOffset + aliasProse.length - definitionProse.length, explicitGameScope: true, namedGameScope: true } : undefined;
  if (primaryDefinitionScope) bodyScopes.subjects.push(primaryDefinitionScope);
  const aliasOwners = new Map<string, Set<string>>();
  for (const declaration of acquiredAliases.declarations) {
    const alias = normalizeGamingComparableIdentity(declaration.alias);
    const owners = aliasOwners.get(alias) ?? new Set<string>();
    owners.add(normalizeGamingComparableIdentity(declaration.canonical)); aliasOwners.set(alias, owners);
  }
  for (const declaration of acquiredAliases.declarations) {
    if (!literalSourceGameMatches(declaration.canonical) && !literalSourceGameMatches(declaration.alias)) continue;
    if (resolveGamingRegistryGame(declaration.alias) && !gamingRegistrySourceGameMatchesRequest(declaration.alias, declaration.canonical)) {
      const conflict = doubt(result('conflict', 'GAME_MISMATCH', 'gaming.identity.acquired_alias_conflict', 'body_scope'));
      if (conflict) return conflict;
      continue;
    }
    if (aliasOwners.get(normalizeGamingComparableIdentity(declaration.alias))!.size !== 1) {
      const ambiguous = doubt(result('unknown', 'GAME_IDENTITY_UNVERIFIED', 'gaming.identity.acquired_alias_ambiguous', 'body_scope'));
      if (ambiguous) return ambiguous;
      continue;
    }
    // Source-local aliases cannot establish compatibility across editions, DLC,
    // remakes or sequels. Those relationships need the reviewed registry policy.
    const canonicalIdentity = normalizeGamingComparableIdentity(declaration.canonical).replace(/^the-/u, '');
    const aliasIdentity = normalizeGamingComparableIdentity(declaration.alias).replace(/^the-/u, '');
    const distinctAlias = canonicalIdentity !== aliasIdentity && (
      /(?:^|-)(?:edition|dlc|expansion|remastered|remaster|remake|classic)(?:-|$)/u.test(`${canonicalIdentity}-${aliasIdentity}`)
      || (canonicalIdentity.match(/(?:^|-)\d+(?=-|$)/gu) ?? []).join('|') !== (aliasIdentity.match(/(?:^|-)\d+(?=-|$)/gu) ?? []).join('|')
      || [canonicalIdentity, aliasIdentity].some((identity, index, identities) =>
        identity.startsWith(`${identities[1 - index]}-`) && gamingRegistryDistinctScopeQualifier(input.game, identity.slice(identities[1 - index].length + 1))));
    if (distinctAlias && !gamingRegistrySourceGameMatchesRequest(declaration.alias, declaration.canonical)) continue;
    if (declaration.index + aliasOffset < PRIMARY_IDENTITY_SCOPE_CHARS && bodyScopes.subjects.some(subject => subject.index < PRIMARY_IDENTITY_SCOPE_CHARS
      && resolveGamingAcquiredIdentity({ sourceGame: subject.text, requestedGame: declaration.canonical,
        explicitGameContext: subject.namedGameScope }) === 'IDENTITY_VERIFIED'))
      {
        sourceAliases.add(normalizeGamingComparableIdentity(declaration.alias));
        sourceAliases.add(normalizeGamingComparableIdentity(declaration.canonical));
        expected.add(normalizeGamingGameIdentity(declaration.alias));
        expected.add(normalizeGamingGameIdentity(declaration.canonical));
      }
  }
  const labels: RegExpExecArray[] = [];
  let scopeScanComplete = bodyScopes.complete && acquiredAliases.complete
    && articleScopeAssertionsValid && articleScopeAssertionScopes.complete;
  let acquiredLabels = 0;
  // A spanning table header can serialize two cells as "Header: Game:;
  // Header: Title". Bind the label to its exact parser-owned position only.
  // The ambiguous row can veto a contradiction but cannot supply an anchor.
  const gameCells = new Map<number, string>();
  for (const unit of units) {
    const [key, value] = unit.fields;
    if (unit.kind !== 'table_row' || unit.provenance.strategy !== 'html_table' || unit.provenance.representation !== 'html_dom'
      || unit.integrity.status !== 'ambiguous' || unit.integrity.reasons.length !== 1
      || unit.integrity.reasons[0] !== 'ambiguous_field_mapping' || unit.fields.length !== 2
      || key.label !== value.label || !/^game\s*:$/iu.test(key.value)) continue;
    const pair = key.label + ': ' + key.value + '; ' + value.label + ': ' + value.value;
    const tail = [pair, ...(unit.context.qualifiers ?? [])].join('; ');
    const local = unit.text.length - tail.length;
    if (!unit.text.endsWith(tail) || local > 0 && unit.text.slice(local - 2, local) !== '; ') continue;
    const start = document.text.indexOf(unit.text);
    if (start < 0 || start !== document.text.lastIndexOf(unit.text)) continue;
    gameCells.set(start + local + key.label.length, value.value);
  }
  // A nested field after an editorial label can still contradict the article.
  // Preserve offsets and never give such a field positive authority.
  const labelProse = bodyScopes.unquotedText.replace(/:(?=\s*game\s*:)/giu, ';');
  for (const label of labelProse.matchAll(gamingAcquiredGameDeclarationPattern())) {
    if (++acquiredLabels > IDENTITY_SCOPE_SCAN_LIMITS.assertions) { scopeScanComplete = false; break; }
    if (!label[1].trim()) {
      const cell = gameCells.get(label.index);
      if (!cell || !/[\p{L}\p{N}]/u.test(cell) || /^(?:unknown|n\/?a|not specified)$/iu.test(cell)) scopeScanComplete = false;
      else if (!literalSourceGameMatches(cell)) {
        const conflict = otherLabel(cell, 'gaming.identity.structured_game_conflict', 'structured_field');
        if (conflict) return conflict;
      }
      continue;
    }
    if (!sourceGameMatches(label[1])) {
      const conflict = otherLabel(label[1], 'gaming.identity.acquired_game_label_conflict', 'prose_metadata');
      if (conflict) return conflict;
      continue;
    }
    // Full-source contradiction checks never widen the existing positive anchor.
    if (label.index < PRIMARY_IDENTITY_SCOPE_CHARS && bodyScopes.unquotedText[label.index] !== ':') labels.push(label);
  }
  let editionScopeConflict = false;
  let familyScopeAmbiguous = false;
  let ambiguousSubjectScope: GamingSourceIdentityDiagnostic['evidenceCategory'] | undefined;
  // Pooled section headings can include related links or comparisons. Only the
  // acquired title or a first heading independently repeated at the bounded start
  // of acquired prose, after an optional publisher preface, asserts the article's
  // subject. Later pooled headings do not.
  const firstHeading = document.metadata.headings?.split(/\s+\|\s+/u, 1)[0]?.trim();
  const acquiredStart = acquiredHeadingStart(document.text.slice(0, 512).normalize('NFKC').trimStart(), firstHeading);
  const clippedPrimaryHeading = firstHeading && firstHeading.length >= 240 && acquiredStart.startsWith(firstHeading);
  // HTML block boundaries become whitespace in the common instruction filter.
  // Parser-derived headings still need an exact acquired heading prefix and a lexical
  // boundary; a metadata cap cannot manufacture the end of a longer heading.
  const leadingHeading = firstHeading && firstHeading.length < 240 && acquiredStart.startsWith(firstHeading)
    && /^(?:\s|[.!?:;]|$)/u.test(acquiredStart.slice(firstHeading.length))
    && !/^(?:unlike|compared|comparison|contrast|rather\s+than|instead\s+of|like|not|recommended|related|read\s+next)\b/iu.test(firstHeading)
    ? firstHeading : undefined;
  const articleScope = document.metadata.articleScope;
  const articleGameLabel = articleScope && leadingHeading === articleScope.heading
    ? /^([^\r\n]{2,110}?)\s+[\u2013\u2014-]\s+(?:(?:(?:story|main|side|campaign)\s+)?(?:mission|quest)\s+|(?:gameplay|combat|equipment|location|mechanics?)\s+)?(?:guide|walkthrough)$/iu
      .exec(articleScope.label)?.[1] : undefined;
  const articleGame = articleGameLabel && detectGamingRegistryAlias(articleGameLabel, true, true);
  const guideTopic = leadingHeading && registryGame?.guideTopics?.find(topic =>
    normalizeGamingGameIdentity(leadingHeading) === normalizeGamingGameIdentity(topic.heading));
  const articleGameFamily = articleGameLabel && detectGamingRegistryAlias(articleGameLabel, true);
  const uncertainArticleGame = articleGameLabel && (articleGameFamily || guideTopic) && !sourceGameMatches(articleGameLabel);
  if (articleGameFamily && !sourceGameMatches(articleGameFamily.name))
    return result('conflict', 'GAME_MISMATCH', 'gaming.identity.acquired_article_scope_conflict', 'body_heading');
  const subjects = [
    ...(document.metadata.title ? [{ value: document.metadata.title, category: 'document_title' as const }] : []),
    ...(leadingHeading ? [{ value: leadingHeading, category: 'body_heading' as const }] : [])
  ];
  // A named location or mechanic can own a guide without being a game title.
  // Require an independent, affirmative acquired definition of that exact topic
  // in the requested game. URL labels, loose game mentions and quoted references
  // cannot supply this relationship; known game aliases remain binding below.
  const topicProse = acquiredHeadingStart(bodyScopes.unquotedText.trimStart(), leadingHeading);
  const topicDefinitions = leadingHeading && topicProse.startsWith(leadingHeading) ? topicProse.slice(leadingHeading.length) : topicProse;
  const topicOffset = bodyScopes.unquotedText.length - topicDefinitions.length;
  const acquiredTitle = document.metadata.title;
  const acquiredArticle = bodyScopes.unquotedText.trimStart();
  const previewProse = acquiredTitle && acquiredArticle.startsWith(acquiredTitle)
    && /\s/u.test(acquiredArticle[acquiredTitle.length] ?? '')
    ? acquiredArticle.slice(acquiredTitle.length) : topicDefinitions;
  const authoredPreview = readGamingAuthoredReleasePreview(previewProse);
  if (authoredPreview && (!sourceGameMatches(authoredPreview[1]) || authoredPreview[2] && !sourceGameMatches(authoredPreview[2]))) {
    const conflict = doubt(result('conflict', 'GAME_MISMATCH', 'gaming.identity.authored_preview_owner_conflict', 'body_scope'));
    if (conflict) return conflict;
  }

  const acquiredTopicScopes = new Map<string, Array<{ game: string; index: number }>>();
  const coordinatedOwners = new Set<string>();
  const acquiredHeadingNames = document.metadata.headings?.split(/\s+\|\s+/u)
    .filter(heading => heading.length < 240).map(normalizeGamingGameIdentity) ?? [];
  let topicScopeCount = 0;
  // A definite role can establish the same ownership as an indefinite one.
  // Keep the complete game name for both positive and contradictory owners.
  for (const definition of topicDefinitions.matchAll(/(?:^|[.!?,;\n])\s*([^.!?,;\n]{1,120}?)\s+is\s+(?:an?|the)\s+(?:(?:first|opening|introductory|optional|starting|early|late|main|story|side|playable|non-player|named|central|remote)\s+){0,3}(?:location|area|region|town|city|village|settlement|dungeon|planet|world|quest|mission|objective|character|companion|boss|weapon|item|spell|skill|ability|mechanic)\s+(?:in|of)\s+([^.!?,;\n]{1,120})(?=[.!?,;\n]|$)/giu)) {
    if (++topicScopeCount > IDENTITY_SCOPE_SCAN_LIMITS.assertions) { scopeScanComplete = false; break; }
    const subject = normalizeGamingGameIdentity(definition[1]);
    // HTML can flatten a section heading directly into its own definition.
    // An exact repeated heading still requires the author's typed game relation.
    const topic = acquiredHeadingNames.find(heading => subject === `${heading}-${heading}`) ?? subject;
    // The relation already consumed "in" or "of". Treat "the game" as
    // framing only here, preserving a literal title and all owner qualifiers.
    const label = definition[2].trim();
    const owner = sourceGameMatches(label) || resolveGamingRegistryGame(label)
      ? label : gamingTitledGameBeforeAdjunct(label, titledNames) ?? label.replace(/^the game\s+/iu, '');
    // A coordinated predicate can describe the same topic after its owner.
    // Never shorten an unknown title or strip an edition or second owner.
    const predicate = /\s+and\s+(?:introduces|features|begins|starts|ends|opens|takes place)\s+/iu.exec(owner);
    const prefix = predicate && owner.slice(0, predicate.index);
    const game = prefix && !sourceGameMatches(owner) && !resolveGamingRegistryGame(owner)
      && (sourceGameMatches(prefix) || resolveGamingRegistryGame(prefix)) ? prefix : owner;
    if (game !== owner && sourceGameMatches(game)) coordinatedOwners.add(normalizeGamingGameIdentity(owner));
    acquiredTopicScopes.set(topic, [...(acquiredTopicScopes.get(topic) ?? []),
      { game, index: topicOffset + definition.index }]);
  }
  // A game-qualified title cannot overrule contradictory acquired ownership
  // of its exact topic. Unrelated comparison topics do not assert this subject.
  let unresolvedOwner = false;
  for (const [topic, scopes] of acquiredTopicScopes) {
    if (!subjects.some(subject => containsIdentity(subject.value, topic))) continue;
    const otherOwners = scopes.filter(scope => !sourceGameMatches(scope.game));
    if (!otherOwners.length) continue;
    if (scopes.some(scope => sourceGameMatches(scope.game)) || otherOwners.some(scope => resolveGamingRegistryGame(scope.game))) {
      const other = result('conflict', 'GAME_MISMATCH', 'gaming.identity.acquired_topic_ownership_conflict', 'body_scope');
      // "Name is a location in X" states another game only where X is known as one. Otherwise X may be a region of this game.
      const conflict = otherOwners.some(scope => resolveGamingRegistryGame(scope.game)) ? other : doubt(other);
      if (conflict) return conflict;
    }
    // A novel owner might be a location or an incomplete name. An unrelated
    // mention of the requested game cannot supply the missing relationship.
    unresolvedOwner = true;
  }
  const acquiredTopicSubject = (value: string): boolean => {
    const detected = detectGamingDocumentGame({ canonicalUrl: '', pageTitle: value });
    const topicTitle = value.replace(/\s+(?:guide|walkthrough|wiki|tips?)\s*$/iu, '');
    // Alias detection returns only the game. Keep the acquired suffix so a
    // registered game can still corroborate the exact topic its guide names.
    const identity = normalizeGamingGameIdentity(detected.source === 'alias' ? topicTitle : detected.game ?? topicTitle);
    const matchingPrefixes = [...expected].filter(game => identity.startsWith(`${game}-`));
    if (detected.source === 'alias' && (!detected.game || !sourceGameMatches(detected.game)
      || !matchingPrefixes.length)) return false;
    // Some families have independently released editions and no default.
    // Exact topic ownership still cannot resolve that family-only ambiguity.
    if (detected.source === 'alias' && !input.edition && !registryGame?.defaultEdition
      && registryGame?.editions.some(edition => edition.kind === 'edition')
      && !registryGame.guideTopics?.some(topic =>
        matchingPrefixes.some(game => identity === `${game}-${normalizeGamingGameIdentity(topic.heading)}`))) return false;
    // A game-qualified mechanic still needs exact, independently acquired
    // ownership of its suffix. A matching family prefix alone proves nothing.
    const scopes = acquiredTopicScopes.get(identity)
      ?? matchingPrefixes.flatMap(game => acquiredTopicScopes.get(identity.slice(game.length + 1)) ?? []);
    return Boolean(scopes?.some(scope => scope.index < PRIMARY_IDENTITY_SCOPE_CHARS)
      && scopes.every(scope => sourceGameMatches(scope.game)));
  };
  // Pooled related headings can establish neither positive game identity nor
  // requested edition applicability. The same acquired subject boundary applies
  // to both admission and contradiction checks.
  const metadata = subjects.map(subject => subject.value);
  // Novel topic headings are not registry identities. An independently named
  // acquired game may own such a heading without a closed mechanic vocabulary.
  const independentNamedGameScope = bodyScopes.subjects.some(subject => subject.index < PRIMARY_IDENTITY_SCOPE_CHARS
    && subject.namedGameScope && sourceGameMatches(subject.text));
  const acquiredUnknownTopicTitle = (value: string): boolean => {
    const detected = detectGamingDocumentGame({ canonicalUrl: '', pageTitle: value });
    return independentNamedGameScope && detected.source !== 'alias' && Boolean(detected.game)
      && !bodyScopes.subjects.some(subject => subject.namedGameScope
        && gamingRegistrySourceGameMatchesRequest(subject.text, detected.game!));
  };
  const uncorroboratedArticleSubjects = new Set<string>();
  for (const { value, category } of subjects) {
    // Closed editorial framing does not erase a sequel/edition subject. This
    // normalization is only for contradiction checks; full acquired names still
    // supply the independent positive anchors below.
    const identity = normalizeGamingGameIdentity(value).replace(/^(?:the-)?best-/u, '');
    const releaseLabel = /^([^|\r\n]{1,120}?)\s+(\d{1,4}(?:\.\d{1,4}){1,3})(?=[:\s]|$)/u.exec(value);
    // Normalizing punctuation makes a release label look like an integer sequel.
    // Require a matching literal release reference in intact acquired prose.
    const acquiredReleaseLabel = releaseLabel && literalSourceGameMatches(releaseLabel[1])
      && !/\b(?:sequel|remaster(?:ed)?|remake|edition|dlc|expansion)\b/iu.test(value.slice(releaseLabel[0].length).split('|', 1)[0])
      && topicDefinitions.slice(0, 2_000).split(/[!?;\n]|\.(?=\s|$)/u).some(sentence => !NON_AFFIRMING_GUIDE_CLAIM.test(sentence)
        && [...sentence.matchAll(/\b(?:game update|update|patch|version)\s+(\d{1,4}(?:\.\d{1,4}){1,3})(?=[:\s,]|$)/giu)]
          .some(([, version]) => version === releaseLabel[2]));
    // Explicit sequel/edition qualifiers cannot be erased by a broad franchise alias.
    const subjectQualifiers = acquiredReleaseLabel ? [] : distinctQualifiers(identity);
    if (subjectQualifiers.length) {
      if (expansionQualifier(identity.slice(normalizeGamingGameIdentity(input.game).length + 1)))
        editionScopeConflict = true;
      else if (!(editionQualifier(identity.slice(normalizeGamingGameIdentity(input.game).length + 1)))) {
        // Ambiguous terminology is neither an explicit other game nor proof
        // of this one. Every explicit contradiction below still binds first.
        if (!ambiguousScope(subjectQualifiers)) {
          const other = result('conflict', 'GAME_MISMATCH', category === 'document_title'
            ? 'gaming.identity.distinct_title_scope' : 'gaming.identity.distinct_primary_heading_scope', category);
          const conflict = titleLeavesRelease(value, input.game) ? doubt(other) : other;
          if (conflict) return conflict;
        } else ambiguousSubjectScope ??= category;
      }
    }
    // Acquired title and body can establish an explicit different subject even
    // outside the alias catalog. A URL label must not hide that contradiction.
    const detected = detectGamingDocumentGame({ canonicalUrl: '', pageTitle: value });
    const acquiredBody = withoutGamingAcquiredGameDeclarations(document.text);
    const hasSeparateGameOwnership = bodyScopes.subjects.some(subject => sourceGameMatches(subject.text)
      || detected.game && (gamingRegistrySourceGameMatchesRequest(subject.text, detected.game)
        || containsIdentity(detected.game, subject.text)))
      || [input.game, detected.game].some(game => game && hasGamingAffirmativeIdentityProse(acquiredBody, game));
    const unresolvedArticleSubject = detected.subjectKind === 'article_subject' && !hasSeparateGameOwnership
      && !acquiredTopicSubject(value);
    if (unresolvedArticleSubject) uncorroboratedArticleSubjects.add(identity);
    if (detected.game && !unresolvedArticleSubject && (detected.source === 'alias' || !isGamingAcquiredTopicTitle(value) && !acquiredTopicSubject(value)
      && !acquiredUnknownTopicTitle(value) && containsIdentity(acquiredBody, detected.game)) && detected.confidence >= 0.8 && !sourceGameMatches(detected.game)
      && ![...expected].some(game => containsIdentity(value, game))) {
      const other = result('conflict', 'GAME_MISMATCH', category === 'document_title'
        ? 'gaming.identity.acquired_title_conflict' : 'gaming.identity.acquired_primary_heading_conflict', category);
      // A registered game in the title states what the page is about. Any other name there is a guess.
      const conflict = detected.source === 'alias' ? other : doubt(other);
      if (conflict) return conflict;
    }
  }
  let acquiredHeadings = 0;
  for (const heading of withoutGamingAcquiredGameDeclarations(bodyScopes.unquotedText).split(/\n+|(?<=[.!?])\s+/u)) {
    const label = /^([^.!?\n]{2,160}?\b(?:guide|build|walkthrough))\s*:/iu.exec(heading)?.[1];
    if (!label) continue;
    if (++acquiredHeadings > IDENTITY_SCOPE_SCAN_LIMITS.assertions) { scopeScanComplete = false; break; }
    if (/^(?:unlike|compared(?:\s+(?:to|with))?|comparison(?:\s+(?:to|with))?|contrast(?:\s+(?:to|with))?|rather\s+than|instead\s+of|like|not)\b/iu.test(heading)) continue;
    // Repeating an ambiguous article title before a colon supplies no new
    // game proof. Keep checking the instruction for known foreign aliases.
    const detected = detectGamingDocumentGame({ canonicalUrl: '', pageTitle: heading.slice(0, 240) });
    const labelIdentity = normalizeGamingGameIdentity(label);
    if (detected.subjectKind === 'article_subject' && metadata.some(value => normalizeGamingGameIdentity(value) === labelIdentity)
      && (uncorroboratedArticleSubjects.has(labelIdentity) || acquiredUnknownTopicTitle(label))) continue;
    if (detected.game && (detected.source === 'alias' || !isGamingAcquiredTopicTitle(label) && !acquiredTopicSubject(label))
      && detected.confidence >= 0.8 && !sourceGameMatches(detected.game)
      && ![...expected].some(game => containsIdentity(label, game))) {
      const conflict = doubt(result('conflict', 'GAME_MISMATCH', 'gaming.identity.instruction_heading_conflict', 'body_heading'));
      if (conflict) return conflict;
    }
  }
  // Every affirmative acquired subject binds; matching titles and earlier
  // requested-game subjects cannot hide a later different gameplay scope.
  for (const { text: bodySubject, explicitGameScope, namedGameScope, embeddedPredicate } of bodyScopes.subjects) {
    // A primary declaration can name content applicability rather than a new
    // game. Registry-owned expansion names and closed generic edition nouns
    // retain their own conflict category; they never prove the source's game.
    const editionSubject = normalizeGamingGameIdentity(bodySubject).replace(/^(?:(?:only|the)-){1,2}/u, '');
    const expansionPrefix = explicitGameScope && gamingRegistryExpansionNames(input.game)
      .find(name => editionSubject === normalizeGamingGameIdentity(name)
        || editionSubject.startsWith(`${normalizeGamingGameIdentity(name)}-`));
    const expansionSuffix = expansionPrefix ? editionSubject.slice(normalizeGamingGameIdentity(expansionPrefix).length) : '';
    const declaredExpansion = expansionPrefix && (!expansionSuffix
      || /^(?:-(?:dlc|expansion|content|guide|build|walkthrough)){1,3}$/u.test(expansionSuffix)) ? expansionPrefix : undefined;
    if (expansionPrefix && !declaredExpansion)
      return result('conflict', 'EDITION_CONFLICT', 'gaming.identity.edition_declaration_boundary_conflict', 'edition_scope');
    const genericExpansionSubject = explicitGameScope && /^(?:dlc|expansion)(?:-(?:content|guide|build|walkthrough)){0,2}$/u.test(editionSubject);
    if (declaredExpansion || genericExpansionSubject) {
      const sameRequestedExpansion = input.edition && declaredExpansion
        && normalizeGamingRegistryEdition(input.game, input.edition) === normalizeGamingRegistryEdition(input.game, declaredExpansion);
      editionScopeConflict ||= Boolean(input.edition && !sameRequestedExpansion
        && (declaredExpansion || normalizeGamingEditionIdentity(input.edition) === 'base-game'));
      continue;
    }
    // An explicitly named acquired game owns its complete title. Unknown
    // subtitles cannot collapse to a catalogued parent through alias scanning.
    if (namedGameScope && !sourceGameMatches(bodySubject)) {
      const conflict = doubt(result('conflict', 'GAME_MISMATCH', 'gaming.identity.affirmative_body_scope_conflict', 'body_scope'));
      if (conflict) return conflict;
      continue;
    }
    const leading = detectGamingLeadingGameAlias(bodySubject);
    const firstInstructionMarker = /\b(?:guide|build|loadout|meta|walkthrough|wiki|tips?|tier(?:\s+list)?|patch\s+notes)\b/iu.exec(bodySubject);
    const metadataSubject = detectGamingDocumentGame({ canonicalUrl: '',
      pageTitle: explicitGameScope && !firstInstructionMarker ? `${bodySubject} guide` : bodySubject,
      allowAcquiredTopicIdentity: namedGameScope });
    // Bare location clauses can use guide/build as imperative verbs. Their
    // objects do not declare a new game; explicit game scopes and aliases do.
    const instructionalClause = !explicitGameScope && Boolean(firstInstructionMarker
      && /^(?:guide|build)$/iu.test(firstInstructionMarker[0])
      && /^\s+(?:a|an|the|your|our|their|my|his|her|its|them|him|us|me)\b/iu.test(
        bodySubject.slice(firstInstructionMarker.index + firstInstructionMarker[0].length)));
    const subjectIdentity = normalizeGamingGameIdentity(bodySubject);
    const metadataIdentity = metadataSubject.game ? normalizeGamingGameIdentity(metadataSubject.game) : '';
    // Metadata discovery can find a title after "for/in/on" anywhere in text.
    // A bare acquired location scope must own its leading subject: a price in
    // "in Amber Woods for 25 tokens" cannot become the game "25 tokens".
    // Explicit game declarations and guide-framed unknown names remain binding.
    // An implicit in-clause can introduce a location or a page link. A later
    // guide marker in concatenated navigation does not name its leading game.
    // Require a complete nominal guide frame; explicit game declarations and
    // recognized leading game aliases retain their separate contradiction rules.
    const guideTail = firstInstructionMarker
      ? bodySubject.slice(firstInstructionMarker.index + firstInstructionMarker[0].length) : '';
    const scopedGuideInstruction = /^\s+[\p{L}][\p{L}'’-]*\s+(?:the|a|an|your|our|their|its|this|that)\s+\p{L}/iu.test(guideTail)
      && Boolean(gamingAttributableClaimText(guideTail));
    const nominalGuideFrame = firstInstructionMarker && (/^(?:\s+(?:guide|build|loadout|meta|walkthrough|wiki|tips?))*\s*$/iu.test(guideTail)
      || scopedGuideInstruction);
    const ownsMetadataSubject = explicitGameScope || Boolean(firstInstructionMarker ? nominalGuideFrame
      : metadataIdentity && (subjectIdentity === metadataIdentity || subjectIdentity.startsWith(`${metadataIdentity}-`)));
    const detected = leading.game ? leading : metadataSubject.source !== 'alias' && !instructionalClause && ownsMetadataSubject
      ? metadataSubject : leading;
    const expectedSubject = [...expected].some(game => subjectIdentity === game || subjectIdentity.startsWith(`${game}-`));
    for (const game of expected) {
      if (!subjectIdentity.startsWith(`${game}-`) || sourceGameMatches(bodySubject) || coordinatedOwners.has(subjectIdentity)) continue;
      // A same-game nominal guide followed by its own instruction is not an
      // unrecognized edition suffix. Foreign/qualified names remain binding.
      if (scopedGuideInstruction && firstInstructionMarker
        && sourceGameMatches(bodySubject.slice(0, firstInstructionMarker.index).trim())) continue;
      const qualifier = subjectIdentity.slice(game.length + 1);
      // An otherwise unrecognized complete family name is neither a reviewed
      // alias nor evidence for its parent. Narrative clauses and independently
      // typed topic ownership remain separate from that name ambiguity.
      if (!distinctScope(qualifier) && !editionQualifier(qualifier) && !expansionQualifier(qualifier)
        && !isGamingAcquiredTopicTitle(`${qualifier.replace(/-/gu, ' ')} guide`)
        && !acquiredTopicSubject(bodySubject)
        && !embeddedPredicate
        && !/^and-(?:gives|provides|explains|describes)(?:-|$)/u.test(qualifier))
        familyScopeAmbiguous = true;
    }
    if (detected.game && detected.confidence >= 0.8 && !sourceGameMatches(detected.game)
      && !(detected.source !== 'alias' && !namedGameScope && acquiredTopicSubject(bodySubject))
      && !(leading.game ? expectedSubject : [...expected].some(game => containsIdentity(bodySubject, game)))) {
      const conflict = doubt(result('conflict', 'GAME_MISMATCH', 'gaming.identity.affirmative_body_scope_conflict', 'body_scope'));
      if (conflict) return conflict;
    }
    const bodyQualifiers = distinctQualifiers(normalizeGamingGameIdentity(bodySubject));
    if (bodyQualifiers.length) {
      const qualifier = normalizeGamingGameIdentity(bodySubject).slice(normalizeGamingGameIdentity(input.game).length + 1);
      if (expansionQualifier(qualifier)) editionScopeConflict = true;
      else if (!(editionQualifier(qualifier))) {
        if (!ambiguousScope(bodyQualifiers)) {
          const conflict = doubt(result('conflict', 'GAME_MISMATCH', 'gaming.identity.distinct_body_scope', 'body_scope'));
          if (conflict) return conflict;
        } else ambiguousSubjectScope ??= 'body_scope';
      }
    }
  }
  // Bound article assertions retain their acquired context, even when the
  // selected prose contains the same words in a comparison or quotation.
  for (const label of articleScopeAssertionScopes.unquotedText.matchAll(gamingAcquiredGameDeclarationPattern())) {
    if (sourceGameMatches(label[1])) continue;
    const conflict = otherLabel(label[1], 'gaming.identity.article_scope_assertion_conflict', 'body_scope');
    if (conflict) return conflict;
  }
  for (const { text: articleSubject, explicitGameScope, namedGameScope } of articleScopeAssertionScopes.subjects) {
    // An explicit declaration can name a known game followed by an edition qualifier.
    const recognizedGame = detectGamingRegistryAlias(articleSubject, true, !explicitGameScope);
    if (namedGameScope && !sourceGameMatches(articleSubject)
      || recognizedGame && !sourceGameMatches(recognizedGame.name)) {
      const conflict = doubt(result('conflict', 'GAME_MISMATCH', 'gaming.identity.article_scope_assertion_conflict', 'body_scope'));
      if (conflict) return conflict;
    }
  }
  const ordinaryTitle = metadata.some(value => [...expected].some(game => {
    const identity = normalizeGamingGameIdentity(value);
    return identity === game || identity.startsWith(`${game}-`) && DOCUMENT_LABEL.test(identity.slice(game.length + 1));
  }));
  const metadataAnchor = metadata.some(value => [...expected].some(game => {
    if (containsIdentity(value, game)) return true;
    const subject = normalizeGamingGameIdentity(value);
    const wanted = normalizeGamingComparableIdentity(game);
    if (normalizeGamingComparableIdentity(subject) === wanted) return true;
    // Full nominal subjects may use equivalent trailing sequel numerals. Strip
    // only an existing closed document label, never a subtitle or alias prefix.
    return [...subject.matchAll(/-/gu)].some(boundary => DOCUMENT_LABEL.test(subject.slice(boundary.index + 1))
      && normalizeGamingComparableIdentity(subject.slice(0, boundary.index)) === wanted);
  }) || [input.game, ...(registryGame ? [registryGame.name, ...registryGame.aliases] : [])].some(game => {
    const wanted = normalizeGamingComparableIdentity(game);
    if (normalizeGamingComparableIdentity(value) === wanted) return true;
    // Preserve explicit subtitle separators until numeral comparison completes.
    return [...value.matchAll(/[\s-]/gu)].some(boundary => DOCUMENT_LABEL.test(normalizeGamingGameIdentity(value.slice(boundary.index + 1)))
      && normalizeGamingComparableIdentity(value.slice(0, boundary.index)) === wanted);
  }));
  // The primary heading is acquired article metadata even when the extractor
  // repeats it in prose. It cannot corroborate itself or become a second anchor
  // through an inherited structural record heading.
  let identityProse = gamingClearIntactProseText({ ...document, metrics: { truncated: false } });
  const release = readGamingAcquiredRelease(document.metadata, identityProse, PRIMARY_IDENTITY_SCOPE_CHARS);
  if (release && (release.gameConflict || !sourceGameMatches(release.game))) {
    const conflict = doubt(result('conflict', 'GAME_MISMATCH', 'gaming.identity.release_owner_conflict', 'body_scope'));
    if (conflict) return conflict;
  }
  if (leadingHeading) {
    const headingOffset = identityProse.indexOf(leadingHeading);
    const remainder = headingOffset >= 0 ? identityProse.slice(headingOffset + leadingHeading.length) : '';
    // Legacy normalized documents may expose a bare game heading while prose
    // starts with the longer guide label. That prefix is not the whole heading.
    const continuation = remainder.match(/^\s+([^.!?\n:;]{1,80})(?=[.!?\n:;]|$)/u)?.[1];
    if (headingOffset >= 0 && !(continuation && DOCUMENT_LABEL.test(normalizeGamingGameIdentity(continuation))))
      identityProse = identityProse.slice(0, headingOffset) + remainder;
  }
  const sectionHeadings = document.metadata.headings?.split(/\s+\|\s+/u).slice(1)
    .filter(heading => heading.length < 240) ?? [];
  const ownershipProse = acquiredBodySubjects(identityProse);
  const gameplayOwnership = readGamingGameplayOwnership(ownershipProse.unquotedText, sectionHeadings,
    IDENTITY_SCOPE_SCAN_LIMITS.assertions);
  scopeScanComplete &&= ownershipProse.complete && gameplayOwnership.complete;
  if (gameplayOwnership.assertions.some(assertion => !sourceGameMatches(assertion.game))) {
    const conflict = doubt(result('conflict', 'GAME_MISMATCH', 'gaming.identity.affirmative_body_scope_conflict', 'body_scope'));
    if (conflict) return conflict;
  }
  const corroboratingGameplayOwnership = gameplayOwnership.assertions.some(assertion => assertion.index < PRIMARY_IDENTITY_SCOPE_CHARS);
  const acquiredGlobalGame = labels.some(label => sourceGameMatches(label[1]));
  const contextGameMatches = (value: string) => sourceGameMatches(value) || [...expected].some(game => {
    const identity = normalizeGamingGameIdentity(value);
    const suffix = identity.startsWith(`${game}-`) ? identity.slice(game.length + 1) : '';
    return DOCUMENT_LABEL.test(suffix) || /^(?:resources?|records?|resource-records|equipment|statistics)$/u.test(suffix);
  });
  const localRecordAnchor = units.some(unit => {
    if (isGamingDocumentMetadataUnit(unit)) return false;
    const usable = assessGamingStructuralUsability({ units: [unit], prompt: input.prompt, game: input.game, mode: input.mode });
    if (!usable.hasIntactUsableUnit || !usable.hasRelevantClaimUnit) return false;
    const declaredGame = unit.fields.some(field => /^game$/iu.test(field.label.split(/\s+\/\s+/u).at(-1)!) && sourceGameMatches(field.value));
    const acquiredCaption = unit.context.caption && contextGameMatches(unit.context.caption) && unit.text.includes(unit.context.caption);
    // An exact game-valued section heading binds its complete gameplay tuple.
    // Generic article titles such as GAME guide remain primary metadata and
    // cannot provide this ownership merely through inherited row context.
    const acquiredRecordHeading = unit.context.heading && sourceGameMatches(unit.context.heading)
      && unit.text.includes(unit.context.heading);
    return declaredGame || acquiredGlobalGame || acquiredCaption || acquiredRecordHeading;
  });
  const primaryProse = withoutGamingAcquiredGameDeclarations(document.text.slice(0, PRIMARY_IDENTITY_SCOPE_CHARS));
  const primarySubjects = [...acquiredBodySubjects(primaryProse, titledNames).subjects,
    ...(primaryDefinitionScope && primaryDefinitionScope.index < PRIMARY_IDENTITY_SCOPE_CHARS ? [primaryDefinitionScope] : [])];
  const independentBodyScope = primarySubjects.some(subject => sourceGameMatches(subject.text)
    && (resolveGamingAcquiredIdentity({ sourceGame: subject.text, requestedGame: expected.has(normalizeGamingGameIdentity(subject.text))
      ? subject.text : input.game,
      explicitGameContext: subject.namedGameScope }) === 'IDENTITY_VERIFIED'
      || sourceAliases.has(normalizeGamingComparableIdentity(subject.text))
        && (subject.namedGameScope || !gamingIdentityNeedsExplicitContext(subject.text))));
  const intactAssertionProse = acquiredBodySubjects(identityProse.slice(0, PRIMARY_IDENTITY_SCOPE_CHARS)).unquotedText;
  const supportingCaptionAnchor = units.some(unit => unit.integrity.status === 'complete' && unit.context.caption
    && unit.text.includes(unit.context.caption) && unit.fields.some(field => /^(?:patch|build)$/iu.test(field.label))
    && sourceGameMatches(unit.context.caption.replace(/\s+(?:update|patch notes|release notes)$/iu, '')));
  const proseAnchor = localRecordAnchor || independentBodyScope || supportingCaptionAnchor || Boolean(release?.patch)
    || corroboratingGameplayOwnership || Boolean(authoredPreview)
    || [input.game, ...(registryGame ? [registryGame.name, ...registryGame.aliases] : [])]
      .some(game => hasGamingAffirmativeIdentityProse(withoutGamingAcquiredGameDeclarations(intactAssertionProse), game, acquiredGlobalGame))
    || [...acquiredTopicScopes.values()].some(scopes => scopes.some(scope => scope.index < PRIMARY_IDENTITY_SCOPE_CHARS)
      && scopes.every(scope => sourceGameMatches(scope.game)));
  // A generic acquired topic title still needs an affirmative acquired game
  // declaration. Neither matching player/topic terms nor a reference mention
  // can supply that proof, and all acquired contradictions above still bind.
  const plainNamedBodyScope = !metadata.length && independentBodyScope
    && primarySubjects.some(subject => subject.namedGameScope && sourceGameMatches(subject.text));
  const acquiredBodyScope = plainNamedBodyScope || !metadataAnchor && (metadata.some(acquiredTopicSubject) || metadata.some(acquiredUnknownTopicTitle)
    || metadata.some(value => isGamingAcquiredTopicTitle(value) || !detectGamingDocumentGame({ canonicalUrl: '', pageTitle: value }).game)
      && independentBodyScope);
  const ordinaryWordProof = !gamingIdentityNeedsExplicitContext(input.game)
    || primarySubjects.some(subject => subject.namedGameScope && sourceGameMatches(subject.text)) || localRecordAnchor
    || sourceAliases.has(normalizeGamingComparableIdentity(input.game));
  const applicability = extractGamingFreshnessMetadata(document, input, undefined, undefined, evidenceReading);
  applicability.edition ??= titledEdition;
  const currentness = applicability.currentnessMetadata;
  // Reviewed adapters parse independent release/version/platform records from
  // acquired content. An index awaiting its exact companion and a release article
  // can establish ownership without establishing the latest patch or build.
  // A reviewed URL and matching title alone never provide this second anchor.
  const reviewedReleaseOwnership = policy.authority === 'official' && Boolean(policy.ruleId)
    && currentness !== undefined && currentness.ruleId === policy.ruleId && sourceGameMatches(currentness.game)
    && !applicability.metadataConflict && !applicability.metadataUnverified
    && (currentness.status === 'verified'
      || currentness.status === 'incomplete' && currentness.reasons.length > 0
        && (currentness.adapterId === 'article-index-v1' && Boolean(currentness.requiredArticlePatch && currentness.requiredArticleUrl)
          && currentness.reasons.every(reason => ['OFFICIAL_PATCH_ARTICLE_REQUIRED', 'HOTFIX_BUILD_CHECK_REQUIRED'].includes(reason))
        || currentness.adapterId === 'patch-article-v1' && Boolean(currentness.patch && currentness.build && currentness.platforms?.length)
          && currentness.releaseActive === true && currentness.reasons.every(reason => reason === 'ARTICLE_IS_NOT_CURRENT_INDEX')));
  const reviewedDeclaredAssociation = reviewedReleaseOwnership || Boolean(policy.ruleId)
    && ['official', 'specialist', 'community'].includes(policy.authority) && acquiredGlobalGame;
  const articleLead = articleScope?.lead;
  const articleScopeAnchor = allowScopedArticle && input.mode === 'guide'
    && articleGame && articleGame.id === registryGame?.id && guideTopic && articleLead
    && identityProse.slice(0, 2_000).includes(articleLead)
    && hasCorroboratingGuideLead(articleLead, guideTopic, input.game);
  const existingAnchors = metadataAnchor && (proseAnchor || reviewedDeclaredAssociation) || acquiredBodyScope;
  const anchorsVerified = Boolean((existingAnchors || articleScopeAnchor) && ordinaryWordProof);
  gameIdentityVerified = Boolean(scopeScanComplete && anchorsVerified && !unresolvedOwner
    && !clippedPrimaryHeading && !uncertainArticleGame);
  // A definitive acquired applicability contradiction remains terminal without
  // turning absent independent game proof into a verified identity outcome.
  if (editionScopeConflict)
    return result('conflict', 'EDITION_CONFLICT', 'gaming.identity.edition_scope_conflict', 'edition_scope');
  const unresolved = (ruleId: string, category: GamingSourceIdentityDiagnostic['evidenceCategory'],
    classification?: Pick<GamingSourceIdentityDiagnostic, 'subjectKind' | 'scope'>) => result('unknown', 'GAME_IDENTITY_UNVERIFIED', ruleId, category, classification);
  if (familyScopeAmbiguous || ambiguousSubjectScope) gameIdentityVerified = false;
  const unproven = !scopeScanComplete ? unresolved('gaming.identity.source_scope_scan_incomplete', 'body_scope')
    : familyScopeAmbiguous ? unresolved('gaming.identity.family_scope_unverified', 'body_scope')
    : ambiguousSubjectScope ? unresolved(GAMING_AMBIGUOUS_SCOPE_RULE, ambiguousSubjectScope)
    : uncertainArticleGame ? unresolved('gaming.identity.acquired_article_scope_unverified', 'body_heading')
    : unresolvedOwner ? unresolved('gaming.identity.acquired_topic_ownership_unverified', 'body_scope', { subjectKind: 'article_topic' })
    : !anchorsVerified ? unresolved('gaming.identity.independent_anchor_required', 'acquired_anchors',
      uncorroboratedArticleSubjects.size ? { subjectKind: 'article_topic', scope: 'unknown' } : {})
    : clippedPrimaryHeading ? unresolved('gaming.identity.primary_heading_boundary_unverified', 'body_heading') : undefined;
  if (unproven) {
    const outcome = doubt(unproven);
    if (outcome) return outcome;
  }
  // Registry edition scope is acquired independently from a requested edition choice.
  if (editionScope.status === 'conflict') return result('conflict', 'EDITION_CONFLICT', 'gaming.identity.edition_scope_conflict', 'edition_scope');
  if (editionScope.status === 'unverified') return open ?? result('unknown', 'EDITION_UNVERIFIED', 'gaming.identity.edition_scope_unverified', 'edition_scope');
  if (editionScope.status === 'verified') {
    if (input.edition && normalizeGamingRegistryEdition(input.game, input.edition) !== editionScope.edition)
      return result('conflict', 'EDITION_CONFLICT', 'gaming.identity.edition_scope_conflict', 'edition_scope');
    if (!input.edition && (editionScope.exclusive || resolveGamingFreshnessDisposition(input) === 'REQUIRED'))
      return open ?? result('unknown', 'EDITION_REQUIRED', 'gaming.identity.edition_choice_required', 'edition_scope');
  }
  const qualifiedSourceEdition = !input.edition && applicability.edition
    && gamingEditionEvidenceMatchesRequest(applicability.edition, undefined, input);
  if (!input.edition && (applicability.edition || gamingRequestTargetsExtraContent(input)) && !qualifiedSourceEdition)
    return open ?? result('unknown', 'EDITION_UNVERIFIED', 'gaming.identity.edition_scope_unverified', 'edition_scope');
  if (qualifiedSourceEdition) scoped = selectGamingSourceEditionScopedEvidence(document, input, applicability.edition);
  if (scoped.reasonCodes.includes('GAME_MISMATCH')) return result('conflict', 'GAME_MISMATCH', 'gaming.identity.structured_game_conflict', 'structured_field');
  // Evaluate game contradictions before reporting narrower edition scope.
  const baseRequest = input.edition && normalizeGamingEditionIdentity(input.edition) === 'base-game';
  const requirements = qualifiedSourceEdition ? gamingEditionRequirements(scoped.status === 'verified' || scoped.reasonCodes.length > 0
    ? gamingClearIntactProseText({ ...document, metrics: { truncated: false } }) : document.text, false, true)
    : baseRequest && evidenceReading ? gamingEditionRequirements(scoped.status === 'verified' ? scoped.text : document.text)
      : baseRequest && scoped.status !== 'verified' ? gamingEditionRequirements(document.text) : [];
  // Where the evidence is read, a sentence about an expansion restricts what it speaks of, and the reading lists it. Only what the page says of itself decides.
  const deciding = evidenceReading ? requirements.filter(({ page }) => page) : requirements;
  if (editionScopeConflict || scoped.status === 'conflict' || deciding.some(({ verdict }) => verdict === 'conflict')
    || baseRequest && gamingRegistryExpansionNames(input.game).some(name => containsIdentity(document.metadata.title ?? '', name)))
    return result('conflict', 'EDITION_CONFLICT', 'gaming.identity.edition_scope_conflict', 'edition_scope');
  if (deciding.length || scoped.status === 'unverified' && scoped.reasonCodes.length)
    return open ?? result('unknown', 'EDITION_UNVERIFIED', 'gaming.identity.edition_scope_unverified', 'edition_scope');
  if (requirements.length || statedEdition !== editionText && (!input.edition || baseRequest)) {
    doubt(result('unknown', 'EDITION_UNVERIFIED', 'gaming.identity.edition_scope_unverified', 'edition_scope'));
    open = { ...open!, restricted: true };
  }
  if (input.edition) {
    // Game identity is independently verified. An ordinary base-game request
    // allows absent edition metadata; positive scope claims and conflicts still bind.
    if (normalizeGamingEditionIdentity(input.edition) === 'base-game') {
      if (!gamingEditionEvidenceMatchesRequest(applicability.edition, input.edition))
        return applicability.edition ? result('conflict', 'EDITION_CONFLICT', 'gaming.identity.edition_applicability', 'edition_scope')
          : open ?? result('unknown', 'EDITION_UNVERIFIED', 'gaming.identity.edition_applicability', 'edition_scope');
    } else if (editionScope.status !== 'verified' && !containsIdentity([...metadata, primaryProse].join(' '), input.edition)) {
      return open ?? result('unknown', 'EDITION_UNVERIFIED', 'gaming.identity.edition_scope_unverified', 'edition_scope');
    }
  }
  return open ?? result('verified', !existingAnchors && articleScopeAnchor ? 'ACQUIRED_ARTICLE_SCOPE_IDENTITY'
    : acquiredBodyScope ? 'ACQUIRED_BODY_SCOPE_IDENTITY' : ordinaryTitle ? 'ACQUIRED_TITLE_AND_PASSAGE_IDENTITY'
      : 'ACQUIRED_METADATA_AND_BODY_IDENTITY', 'gaming.identity.acquired_anchors_verified', 'acquired_anchors');
}

/** A subject such as "Classic and Expert Ventures": a mode of the game or a separate release. The page is not
 * evidence by itself, and no path stores it: its name may be that of another release. */
export const GAMING_AMBIGUOUS_SCOPE_RULE = 'gaming.identity.ambiguous_scope_qualifier';

/**
 * Whether a page names the requested edition without the label the edition
 * rules read. A page that states another edition only, or none, does not. Like
 * an unresolved game, this admits nothing by itself.
 */
export function gamingClearEditionReadable(document: Pick<ResolvedGamingDocument, 'text' | 'metadata'>, input: { game: string; edition?: string },
  statedEdition: string | undefined): boolean {
  if (!input.edition || statedEdition || normalizeGamingEditionIdentity(input.edition) === 'base-game') return false;
  const text = [document.metadata.title ?? '', document.text].join('\n');
  return gamingClearScopeNames(input.game, input.edition).some(name => containsIdentity(text, name));
}

/** How far into a page its own sentences still say what it is about. */
const OPENING_CHARS = 4_000;
/** A sequel number behind a game's name: "Name 2", "Name IV", and neither "Name 100%" nor "Name 1.12". */
const SEQUEL_FOLLOWS = /^[\s-]+(?:\d{1,2}|[IVX]{1,4})(?![\p{L}\p{N}%]|\.\d|\s*%)/u;
/** A colon, a dash or a sequel number after a game's name can make it the beginning of a longer name: "Name: Subtitle", "Name 2". */
const NAME_CONTINUES = new RegExp('^\\s*[:\\u2013\\u2014-]\\s*\\p{L}|' + SEQUEL_FOLLOWS.source, 'u');
/** What the text behind a game's name makes of it. The name of another release: a sequel number, or a release the registry knows. An open question: a
 * word for a release that no registered name holds, before another capitalized word that it may belong to ("Name Classic Ventures"). An edition or an
 * expansion of the same game changes nothing. */
function releaseBehind({ name, rest }: { name: string; rest: string }, game: string): 'other' | 'open' | 'none' {
  if (SEQUEL_FOLLOWS.test(rest)) return 'other';
  const qualifier = normalizeGamingGameIdentity(rest);
  if (/^\d/u.test(qualifier) || !gamingRegistryDistinctScopeQualifier(game, qualifier)
    || [...gamingRegistryEditionNames(game), ...gamingRegistryExpansionNames(game), 'dlc', 'expansion'].map(normalizeGamingGameIdentity)
      .some(edition => qualifier === edition || qualifier.startsWith(edition + '-'))) return 'none';
  const registered = detectGamingRegistryAlias(name + rest, true);
  if (registered && !gamingRegistrySourceGameMatchesRequest(registered.name, game)) return 'other';
  return gamingRegistryAmbiguousScopeQualifier(game, qualifier) || /^\s*[:\u2013\u2014-]?\s*\p{L}+\s+\p{Lu}/u.test(rest) ? 'open' : 'other';
}

/** Whether the page's sentences use a longer name for its game. Either they repeat the one that the title or first heading gives
 * ("Name: Subtitle"), or they write "Name 2" or a known other release and never the requested name alone. That is another release. A topic behind
 * the same colon ("Name: How to open the gate") stands in the headings only. Whether words there are a topic or a name nobody repeats is left open. */
function usesLongerName(subjects: readonly string[], text: string, headings: string, game: string): boolean {
  const count = (value: string, pattern: RegExp) => [...value.matchAll(pattern)].length;
  // The headings stand in the text as well. What is left over stands in sentences.
  const written = (value: string, release: 'other' | 'none') => gamingNamePlaces(value, game).filter(place => releaseBehind(place, game) === release).length;
  if (written(text, 'other') > written(headings, 'other') && written(text, 'none') <= written(headings, 'none')) return true;
  return subjects.some(subject => gamingNamePlaces(subject, game).some(({ name, rest }) => {
    const subtitle = /^\s*[:\u2013\u2014]\s*[\p{L}\p{N}'\u2019]+/u.exec(rest)?.[0];
    if (!subtitle) return false;
    const longer = new RegExp(gamingRegistryLiteralPattern(name + subtitle) + '(?![\\p{L}\\p{N}])', 'giu');
    return count(text, longer) > count(headings, longer);
  }));
}

/** Whether the clause that leads to a mention compares: "Unlike the ones in Name". The words are those of the scope scan above. */
const onlyCompares = (text: string, start: number) => gamingApplicabilityAssertionContext(text, start).reference
  || /(?:\b(?:unlike|compared (?:to|with)|comparison with|contrast to|similar to|rather than|instead of)\b|^\s*(?:(?:just|much)\s+)?like\b)(?:\s+[\p{L}'\u2019-]+){0,8}\s*$/iu
    .test(text.slice(Math.max(0, start - 160), start).split(/[.!?;,\n]/u).at(-1)!);

/** Whether a title leaves open which release it names. The number after the name counts something ("Name: 10 tips", "Name 100% guide",
 * "Name 1.12 changes"), or a release word belongs to the words behind it ("Name Classic Ventures"). */
const titleLeavesRelease = (title: string, game: string) => {
  const places = gamingNamePlaces(title, game);
  return places.length > 0 && places.every(place => /^\s*(?:[:\u2013\u2014-]\s*\d|v?\d+(?:\s*%|\.\d))/u.test(place.rest) || releaseBehind(place, game) === 'open');
};

/** Whether the page's own sentences are set in another game: it says "This guide is for Name", or its sentences open "In Name, ..." and
 * never in the requested game. A place, a menu or a game named in passing ("Players who blocked in Name will ...") sets none of them. */
function statesAnotherGame(subjects: readonly AcquiredBodySubject[], game: string): boolean {
  const requested = ({ text }: AcquiredBodySubject) => gamingRegistrySourceGameMatchesRequest(text, game)
    || gamingClearScopeNames(game).some(name => normalizeGamingGameIdentity(name) === normalizeGamingGameIdentity(text));
  const other = (subject: AcquiredBodySubject) => {
    const registered = detectGamingRegistryAlias(subject.text, true);
    return !requested(subject) && (registered ? !gamingRegistrySourceGameMatchesRequest(registered.name, game)
      : subject.namedGameScope && /^[\p{Lu}\p{N}]/u.test(subject.text) && !gamingNameThenSpeaks(subject.text, game));
  };
  return subjects.some(subject => subject.explicitGameScope && !subject.namedGameScope && other(subject))
    || subjects.some(subject => subject.opensSentence && other(subject)) && !subjects.some(subject => subject.opensSentence && requested(subject));
}

/**
 * Whether a page names the requested game where a page says what it is about:
 * in its title, its first heading, the label of its header or its opening. Many pages are titled by their
 * topic alone. A first mention further down, or one that only compares, is not
 * enough. A sequel number behind every mention is another game, and the page's sentences must neither use the longer name
 * of its title nor be set in another game. This admits nothing by itself. It only lets a transient request
 * show the page to a reading, which must cite a line that holds the name.
 * Durable ingestion never asks.
 */
function gamingPageNamesGame(document: Pick<ResolvedGamingDocument, 'text' | 'metadata'>, game: string): boolean {
  const title = document.metadata.title ?? '';
  const headings = document.metadata.headings ?? '';
  // The line that stands above the heading of an article: "Name - Story Mission Guide".
  const headerLabel = document.metadata.articleScope?.label ?? '';
  const subjects = [title, headings.split(/\s+\|\s+/u, 1)[0], headerLabel];
  const text = document.text.slice(0, PRIMARY_IDENTITY_SCOPE_CHARS);
  // Flat prose runs a heading into the sentence below it. That sentence still opens there.
  const parted = [...new Set([title, ...headings.split(/\s+\|\s+/u)])].filter(Boolean).reduce((value, heading) => value.replace(heading + ' ', () => heading + '\n'), text);
  // A statement about the whole article can stand beside the part that is shown. No reading sees it there.
  // A quest or place can be called "In the Eternal Fire's Shadow". A page with that heading speaks of its topic and not of another game.
  const ownTopic = (name: string) => !detectGamingRegistryAlias(name) && subjects.some(subject => /^In\s/u.test(subject) && containsIdentity(subject.slice(3, 3 + name.length + 5), name));
  const scopes = [parted, (document.metadata.articleScopeAssertions ?? []).join('\n')].flatMap(value => acquiredBodySubjects(value).subjects).filter(subject => !ownTopic(subject.text));
  if (usesLongerName(subjects, text, headings, game) || statesAnotherGame(scopes, game)) return false;
  // "This Name guide covers ..." under a title with the same name. A mention of the requested game does not outweigh that.
  const own = /\b[Tt]his\s+((?:\p{Lu}[\p{L}\p{N}'\u2019:-]*\s+){1,6})(?:guide|walkthrough|article|page|wiki)\b/u.exec(parted.slice(0, OPENING_CHARS))?.[1].trim();
  const ownGame = own && /^\p{Lu}/u.test(own) && subjects.some(subject => containsIdentity(subject, own))
    && !scopes.some(subject => subject.opensSentence && gamingRegistrySourceGameMatchesRequest(subject.text, game));
  const named = subjects.some(subject => gamingNamePlaces(subject, game).length > 0)
    || !ownGame && gamingNamePlaces(text.slice(0, OPENING_CHARS), game)
      // Another capitalized word right behind it ("Name Silksong") may belong to a longer name.
      .some(({ start, rest }) => !/^\s+\p{Lu}/u.test(rest) && !NAME_CONTINUES.test(rest) && !onlyCompares(text, start));
  return named && [title, headerLabel, headings, text].some(value => gamingNamePlaces(value, game).some(({ rest }) => !SEQUEL_FOLLOWS.test(rest)));
}

/** Keep the owned introduction and separately attributed, complete gameplay claims from the applicable prose. */
export function gamingClearScopedArticleText(document: Pick<ResolvedGamingDocument, 'metadata'>, scopedText: string,
  game: string): string {
  const scope = document.metadata.articleScope;
  if (!scope?.lead) return '';
  const leadStart = scopedText.indexOf(scope.lead);
  if (leadStart === -1) return '';
  const leadEnd = leadStart + scope.lead.length;
  const continuation = scope.continuation;
  const excerpt = continuation && gamingArticleContinuationIsRetained(scope, scopedText)
    ? [scope.lead, continuation.heading, continuation.text].join('\n') : scope.lead;
  const selected = [scope.heading, excerpt];
  if (!/\bin the game\s/iu.test(scopedText.slice(leadEnd))) return selected.join('\n\n');
  const { subjects, unquotedText, complete } = acquiredBodySubjects(scopedText);
  if (!complete) return selected.join('\n\n');
  for (const subject of subjects) {
    if (subject.index < leadEnd || !subject.namedGameScope || !gamingRegistrySourceGameMatchesRequest(subject.text, game)) continue;
    let before = unquotedText.slice(Math.max(leadEnd, subject.index - scope.heading.length - 16), subject.index).trimEnd();
    // Normalization may concatenate the repeated article heading and its paragraph.
    if (before.endsWith(scope.heading)) before = before.slice(0, -scope.heading.length).trimEnd();
    if (before && !/[.!?]$/u.test(before)) continue;
    const window = unquotedText.slice(subject.index, subject.index + 421);
    const end = /[.!?](?=\s|$)/u.exec(window);
    if (!end || end.index >= 420 || end[0] !== '.') continue;
    const unquotedStatement = window.slice(0, end.index + 1);
    // A period after an honorific, common abbreviation or initial is not a
    // trustworthy endpoint for an independently selected instruction.
    if (/\b(?:mr|mrs|ms|dr|prof|sr|jr|st|mt|vs|etc|no|[a-z])\.$/iu.test(unquotedStatement)) continue;
    const statement = scopedText.slice(subject.index, subject.index + unquotedStatement.length);
    if (statement !== unquotedStatement || /["“”`]|(?<![\p{L}\p{N}])['‘’]/u.test(statement)) continue;
    const claim = gamingAttributableClaimText(statement, game);
    if (!claim || NON_AFFIRMING_GUIDE_CLAIM.test(claim) || /\bwhether\b/iu.test(claim)) continue;
    if (!selected.includes(statement)) selected.push(statement);
    if (selected.length === 4) break;
  }
  return selected.join('\n\n');
}

export function gamingClearSourceRole(input: Pick<GamingStoredKnowledgeInput, 'mode'>,
  policy: GamingSourcePolicyAssessment): GamingClearSourceRole {
  return policy.currentness === 'current_index' ? 'currentness_index' : policy.currentness === 'live_status' ? 'live_status'
    : policy.category === 'official_updates' ? 'patch_authority' : policy.category === 'community' ? 'community_observation'
      : input.mode === 'build' ? 'build_analysis' : 'gameplay_guide';
}

/** The leverage reason of a page that shares too few words with the question. A reading decides whether it answers it. */
export const GAMING_RELEVANCE_DEFERRED = 'RELEVANCE_LEFT_TO_READING';

/** All values are backend features after hard acquisition checks. No source-selected policy or model call. */
export function assessGamingClearSource(input: GamingStoredKnowledgeInput & { region?: string }, document: ResolvedGamingDocument,
  options: { subjectId: string; subjectHash: string; actorScopeHash: string; sourcePolicy: GamingSourcePolicyAssessment;
    freshness: GamingFreshnessEvidence; now: Date; allowPartialCoverage?: boolean; allowSourceScopedDelivery?: boolean; onIdentityAssessment?: (identity: GamingSourceIdentityAssessment) => void;
    /** Transient semantic requests only: a reading of the evidence decides whether the source answers the question
     * and what it is about. Word overlap then orders evidence and refuses none. Such a source is never stored. */
    evidenceReading?: boolean;
    /** The page's own labels contradict each other or cannot be told apart. Which release it describes is left to the reading. */
    labelsPending?: boolean }) {
  // The source assessment reads the same flat prose view as identity.
  document = { ...options.evidenceReading ? withWholeGamingRecords(document) : document, text: gamingDocumentFlatProse(document.text, document.evidenceUnits) };
  input = { ...input, edition: resolveGamingRequestEdition(input), semanticEvidence: options.evidenceReading || input.semanticEvidence };
  const role = gamingClearSourceRole(input, options.sourcePolicy);
  const identity = assessGamingClearSourceIdentity(document, input, options.sourcePolicy, options.allowPartialCoverage, options.evidenceReading);
  options.onIdentityAssessment?.(identity);
  const editionIssue = identity.reasonCodes.every(code => code.startsWith('EDITION_'));
  const gameIdentity = editionIssue ? identity.gameIdentityVerified === true ? 'verified' as const : 'unknown' as const : identity.status;
  const gameScoped = selectGamingGameScopedDocument(document, input.game, options.evidenceReading ? 'evidence' : undefined);
  const selectedDocument = gameScoped.status === 'projected' ? gameScoped.document : document;
  const scoped = selectGamingSourceEditionScopedEvidence(selectedDocument, input, options.freshness.edition);
  const qualifiedSourceEdition = !input.edition && options.freshness.edition
    && gamingEditionEvidenceMatchesRequest(options.freshness.edition, undefined, input);
  const applicableDocument = scoped.status === 'verified' ? { ...selectedDocument, text: scoped.text, evidenceUnits: scoped.units } : selectedDocument;
  // The label above its heading proves the opening of an article. Without a reading only that opening counts. A reading is shown the whole page.
  const openingOnly = identity.reasonCodes.includes('ACQUIRED_ARTICLE_SCOPE_IDENTITY');
  const evidenceDocument = openingOnly && !options.evidenceReading
    ? { ...applicableDocument, text: gamingClearScopedArticleText(document, gamingClearIntactProseText(applicableDocument), input.game), evidenceUnits: [] }
    : applicableDocument;
  const supporting = ['patch_authority', 'currentness_index', 'live_status'].includes(role);
  const intactText = gamingClearIntactSourceText(evidenceDocument);
  // Source screening and passage verification must see the same action
  // vocabulary for a requested procedure. Only the intact owner-bound
  // procedure can subsequently satisfy the requirement.
  const requirements = options.allowPartialCoverage ? buildGamingRequestRequirements(input) : [];
  const proseText = gamingAttributableClaimText(gamingClearIntactProseText(evidenceDocument), input.game,
    { ...evidenceDocument.metadata, completion: requirements.some(item => item.completionTitle) });
  const structural = assessGamingStructuralUsability({ units: evidenceDocument.evidenceUnits, ...input, proseText });
  const supportText = structural.hasIntactUsableUnit ? intactText : proseText;
  const coverage = gamingTermCoverage(supportText, buildGamingRetrievalTerms(input).focusTerms);
  const structuredClaim = Boolean(evidenceDocument.evidenceUnits?.length) && structural.claimShape !== 'none';
  // A complete short player action can be intelligible without padding. This
  // does not establish identity, applicability, or support for other claims.
  const documentQuality = classifyGamingDocumentQuality({ cleanedText: intactText, metadata: evidenceDocument.metadata,
    game: input.game, evidenceUnits: evidenceDocument.evidenceUnits, truncated: document.metrics.truncated, minUsefulTextChars: 120 });
  const completeShortProse = !document.metrics.truncated && documentQuality === 'complete';
  const independentProse = !structural.hasRelevantClaimUnit && structural.hasIndependentProseAnchors
    && (proseText.length >= 120 || completeShortProse) && gamingTermCoverage(proseText, buildGamingRetrievalTerms(input).focusTerms) >= 0.25;
  const referenceOnly = !supporting && (documentQuality === 'metadata-only' || documentQuality === 'unusable');
  const recognized = !referenceOnly && (structural.hasIntactUsableUnit || intactText.trim().length >= 120 || completeShortProse);
  // The rules know neither every language nor every label. A reading can use what they do not recognize as gameplay.
  const usable = recognized || options.evidenceReading === true && ['partial', 'complete'].includes(classifyGamingDocumentQuality({
    cleanedText: gamingClearIntactSourceText(evidenceDocument, true), metadata: evidenceDocument.metadata, game: input.game,
    evidenceUnits: evidenceDocument.evidenceUnits, navigationDensity: document.extraction.navigationDensity,
    truncated: document.metrics.truncated, minUsefulTextChars: 120, evidenceReading: true }));
  const partialTopic = requirements.some(requirement => gamingTermCoverage(supportText, requirement.terms) === 1);
  const contribution = options.allowPartialCoverage === true && hasGamingRelevantGuideContribution(supportText, input);
  const partial = options.allowPartialCoverage === true && usable && (coverage >= 0.25 || partialTopic || contribution)
    && !structural.reasonCodes.includes('CONTRADICTORY_STRUCTURAL_RECORDS');
  const matched = supporting || (structuredClaim ? structural.claimSupported || independentProse || partial : coverage >= 0.25 || partialTopic || contribution);
  const relevant = matched || options.evidenceReading === true && !structural.reasonCodes.includes('CONTRADICTORY_STRUCTURAL_RECORDS');
  const editionReadable = options.evidenceReading === true && identity.status !== 'conflict'
    && gamingClearEditionReadable(document, input, options.freshness.edition);
  const pendingGates = [...(options.labelsPending ? ['compatibility' as const] : []), ...(identity.pending ? ['identity' as const, ...(editionIssue ? ['compatibility' as const] : [])] : []), ...(editionReadable ? ['identity' as const, 'compatibility' as const] : [])];
  const refs = [options.subjectId];
  const evaluated = (score: number, reasonCode: string) => ({ status: 'evaluated' as const, score,
    reasonCodes: [reasonCode], evidenceRefs: refs, unresolvedFacts: [] as string[] });
  const stable = classifyGamingQuestionFreshness(input) === 'stable';
  const historical = gamingClearHistoricalSourceVerified(input, options.freshness, options.now);
  const verification = (options.freshness as GamingFreshnessEvidence & { currentVerification?: {
    artifactHash?: string; indexHash?: string; evidence?: GamingFreshnessEvidence; snippet?: string } }).currentVerification;
  const verifiedIndex = verification?.evidence;
  const combinedCurrent = verifiedIndex && verification.artifactHash === options.subjectHash
    && /^[a-f0-9]{64}$/u.test(verification.indexHash ?? '') && (verification.snippet?.length ?? Infinity) <= 600
    && verifiedIndex.currentness === 'current_index' && Boolean(verifiedIndex.ruleId)
    && assessGamingSourcePolicy(verifiedIndex.url, input.game).ruleId === verifiedIndex.ruleId
    && evaluateGamingFreshness({ question: input.prompt, game: input.game, mode: input.mode,
      requestedVersion: input.requestedVersion, edition: input.edition, platform: input.platform, region: input.region,
      evidence: [options.freshness, verifiedIndex], now: options.now }).usable;
  const future = [options.freshness.effectiveFrom, options.freshness.publishedAt].some(value => value && Date.parse(value) > options.now.getTime());
  const invalidInterval = [options.freshness.effectiveFrom, options.freshness.effectiveUntil, options.freshness.publishedAt]
    .some(value => value !== undefined && !Number.isFinite(Date.parse(value)));
  const expired = !historical && Boolean(options.freshness.effectiveUntil && Date.parse(options.freshness.effectiveUntil) <= options.now.getTime());
  const wrongPatch = Boolean(input.requestedVersion && options.freshness.patch
    && normalizeGamingGameIdentity(input.requestedVersion) !== normalizeGamingGameIdentity(options.freshness.patch)
    && !options.freshness.baselineForPatches?.some(patch => patch.normalize('NFKC').trim().toLowerCase()
      === input.requestedVersion!.normalize('NFKC').trim().toLowerCase()));
  const wrongPlatform = Boolean(input.platform && options.freshness.platforms?.length
    && !gamingPlatformEvidenceMatchesRequest(options.freshness.platforms, input.platform));
  const wrongRegion = Boolean(input.region && options.freshness.regions?.length
    && !options.freshness.regions.some(region => [input.region!.normalize('NFKC').trim().toLowerCase(), 'all']
      .includes(region.normalize('NFKC').trim().toLowerCase())));
  const allowSourceScopedDelivery = options.allowSourceScopedDelivery === true && allowsGamingSourceScopedDelivery(input)
    && (role === 'gameplay_guide' || role === 'community_observation' || role === 'patch_authority')
    && (options.freshness.sourcePreview || options.freshness.metadataUnverified)
    && !editionIssue && !invalidInterval
    && !(options.freshness.metadataUnverified && (input.edition || input.platform || input.region));
  const compatibility = options.freshness.metadataConflict || future || expired || wrongPatch || wrongPlatform || wrongRegion || editionIssue && identity.status === 'conflict' ? 'conflict' as const
    : options.freshness.sourcePreview || options.freshness.metadataUnverified || options.labelsPending || invalidInterval || editionIssue && identity.status === 'unknown' ? 'unknown' as const : 'verified' as const;
  const substantiveFreshness = options.freshness.sourcePreview ? 'unknown' as const : stable || historical || combinedCurrent ? 'verified' as const : role === 'live_status'
    ? evaluateGamingFreshness({ question: input.prompt, game: input.game, evidence: [options.freshness], now: options.now }).usable
      ? 'verified' as const : 'unknown' as const : supporting ? 'not_applicable' as const : 'unknown' as const;
  const assessment = createGamingClearAssessment({ profile: 'source', allowSourceScopedDelivery, evidenceReading: options.evidenceReading, ...(pendingGates.length ? { pendingGates } : {}),
    questionProfile: classifyGamingClearQuestion(input), sourceRole: role,
    subjectId: options.subjectId, subjectHash: options.subjectHash,
    contextFingerprint: gamingClearContextFingerprint({ actorScopeHash: options.actorScopeHash, game: input.game, edition: input.edition,
      prompt: input.prompt, mode: input.mode, platform: input.platform, region: input.region, requestedVersion: input.requestedVersion,
      currentArea: input.currentArea, lastCompletedObjective: input.lastCompletedObjective, progressPoint: input.progressPoint,
      constraints: input.constraints, spoilerMode: input.spoilerMode, answerDepth: input.answerDepth, freshness: options.freshness,
      ...(allowSourceScopedDelivery ? { sourceScopedDelivery: true } : {}) }),
    evidenceRefs: refs,
    gates: { identity: gameIdentity, compatibility, claimSupport: usable && relevant ? 'verified' : 'unknown',
      freshness: substantiveFreshness, provenance: 'verified', security: document.metrics.instructionFiltered ? 'conflict' : 'verified' },
    dimensions: {
      clarity: evaluated(usable ? structural.hasIntactUsableUnit ? 4 : /[.!?](?:\s|$)/u.test(document.text) ? 4.5 : 4 : 0,
        usable ? structural.hasIntactUsableUnit ? 'INTELLIGIBLE_HEADER_VALUE_RELATIONSHIPS' : 'INTELLIGIBLE_RELEVANT_EXTRACTION' : 'INSUFFICIENT_EXTRACTION'),
      leverage: evaluated(relevant ? coverage >= 0.5 ? 4.5 : 4 : 1, supporting ? 'SUPPORTING_SOURCE_ROLE' : matched ? 'QUESTION_ANCHORS_PRESENT'
        : relevant ? GAMING_RELEVANCE_DEFERRED : 'QUESTION_COVERAGE_INSUFFICIENT'),
      efficiency: evaluated(!structural.hasIntactUsableUnit && (document.extraction.navigationDensity ?? 0) >= 0.4 ? 3 : 4.5,
        structural.hasIntactUsableUnit ? 'ISOLATED_ATTRIBUTABLE_STRUCTURAL_UNITS' : 'BOUNDED_CHUNK_RETRIEVAL_AVAILABLE'),
      alignment: identity.status === 'verified' ? evaluated(4, identity.reasonCodes[0]) : { status: 'unknown', score: null,
        reasonCodes: identity.reasonCodes, evidenceRefs: refs, unresolvedFacts: [editionIssue ? 'EDITION_APPLICABILITY' : 'GAME_IDENTITY'] },
      resilience: { ...evaluated(document.metrics.truncated ? 3 : 3.5, document.metrics.truncated ? 'EXTRACTION_PARTIAL' : 'TRACEABLE_ACQUIRED_DOCUMENT'),
        unresolvedFacts: ['INDEPENDENT_CORROBORATION_NOT_ESTABLISHED', ...(!stable && !historical && !combinedCurrent ? ['COMBINED_APPLICABILITY_REQUIRED'] : [])] }
    }, findings: [...(qualifiedSourceEdition ? [{ code: 'SOURCE_EDITION_QUALIFIED', severity: 'warning' as const, evidenceRefs: refs }] : []), ...(options.freshness.metadataWarnings ?? []).map(code => ({ code, severity: 'warning' as const, evidenceRefs: refs })), ...(!supporting && !relevant && structuredClaim && !structural.claimSupported && !independentProse && !partial ? structural.reasonCodes.map(code => ({ code, severity: 'blocking' as const, evidenceRefs: refs })) : []),
      ...(future || expired || wrongPatch ? [{ code: future ? 'NOT_YET_EFFECTIVE' : expired ? 'NO_LONGER_EFFECTIVE' : 'PATCH_MISMATCH', severity: 'blocking' as const, evidenceRefs: refs }] : []),
      ...(wrongPlatform ? [{ code: 'PLATFORM_MISMATCH', severity: 'blocking' as const, evidenceRefs: refs }] : []),
      ...(wrongRegion ? [{ code: 'REGION_MISMATCH', severity: 'blocking' as const, evidenceRefs: refs }] : []),
      ...identity.reasonCodes.filter(() => identity.status !== 'verified').map(code => ({ code, severity: identity.status === 'conflict'
      ? 'blocking' as const : 'warning' as const, evidenceRefs: refs })), ...(document.metrics.truncated
      ? [{ code: 'EXTRACTION_PARTIAL', severity: 'warning' as const, evidenceRefs: refs }] : [])], evaluatedAt: options.now.toISOString()
  });
  // Applicability established for individual records cannot authorize storing the
  // original whole page as base-game content. The existing storage gate enforces this.
  // Neither does a source whose subject or relevance only a reading can settle.
  return openingOnly || gameScoped.status === 'projected' || scoped.status === 'verified' || qualifiedSourceEdition
    || pendingGates.length || relevant && !matched || usable && !recognized ? { ...assessment, qualityEligible: false } : assessment;
}
