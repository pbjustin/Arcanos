import { resolveGamingRequestEdition, gamingEditionEvidenceMatchesRequest, type GamingEditionRequestContext } from './gamingGameIdentity.js';
import { createHash } from 'node:crypto';
import type { GamingEvidenceUnit } from './gamingEvidenceUnits.js';
import { GAMING_EVIDENCE_UNIT_POLICY_VERSION } from './gamingEvidenceUnits.js';
import { resolveGamingAnswerPolicy } from './gamingAnswerPolicy.js';
import { buildGamingRetrievalTerms, gamingObjectiveRowProcedure, gamingLexicalTokens, gamingSubjectNamePattern, gamingTermCoverage, isGamingQualifiedRecord } from './gamingRetrievalPolicy.js';
import { GAMING_HYBRID_V2_LIMITS } from './gamingHybridContract.js';
import { normalizeGamingEditionIdentity } from './gamingGameIdentity.js';
import { isGamingAcquiredGameSurface, gamingLabelNamesGameFirst, gamingNamePlaces, GAMING_ACQUIRED_SCOPE_BOUNDARY } from './gamingAcquiredIdentity.js';
import { detectGamingRegistryAlias, normalizeGamingRegistryEdition, gamingRegistryEditionKind, gamingRegistryExpansionNames, gamingRegistryLiteralPattern, gamingRegistryRelatedScopeNames,
  gamingRegistrySourceGameMatchesRequest, normalizeGamingComparableIdentity, resolveGamingRegistryGame, gamingRegistryRecognizesEdition } from './gamingGameRegistry.js';

export const GAMING_STRUCTURAL_SUFFICIENCY_VERSION = 'gaming-structural-sufficiency/v1';
export const GAMING_STRUCTURAL_EVIDENCE_LIMITS = Object.freeze({ units: 2_048, unitChars: 4_096, usableUnitChars: 2_000, fields: 32, valueChars: 1_024 });
export type GamingStructuralClaimShape = 'location' | 'statistic' | 'patch_change' | 'build' | 'none';
export interface GamingStructuralUsability {
  hasIntactUsableUnit: boolean;
  hasRelevantClaimUnit: boolean;
  hasIndependentProseAnchors: boolean;
  claimShape: GamingStructuralClaimShape;
  claimSupported: boolean;
  usableUnitIds: string[];
  supportingUnitIds: string[];
  missingFields: string[];
  reasonCodes: string[];
  /** Optional v2 aggregate conflict result; local/v1 tuple policy remains unchanged. */
  materialConflict?: boolean;
}

const aliases: Readonly<Record<string, string>> = Object.freeze({
  system: 'system', 'star system': 'system', body: 'body', planet: 'body', moon: 'body',
  site: 'site', 'site number': 'site', 'site identifier': 'site', 'pml/site': 'site', pml: 'site',
  siteid: 'site', 'site id': 'site', site_id: 'site', 'site-id': 'site',
  resource: 'resource', material: 'resource', mineral: 'resource',
  item: 'item', equipment: 'item', weapon: 'item', armor: 'item', armour: 'item',
  stat: 'stat', statistic: 'stat', attribute: 'stat', value: 'value', unit: 'unit', units: 'unit',
  scope: 'scope', applicability: 'scope', patch: 'patch', version: 'patch', edition: 'scope',
  mechanic: 'mechanic', change: 'change', before: 'before', after: 'after', skill: 'skill', build: 'build'
});
const normal = (value: string) => value.normalize('NFKC').toLowerCase().replace(/\s+/gu, ' ').trim();
const documentMetadataLabel = /^(?:Game|Edition|Platforms?|Regions?|Published at|Source updated at|Effective from|Effective until|Patch|Season|Current patch|Current build|Current season|Baseline valid for patches|Baseline valid for builds|Supersedes patches|Supersedes builds)$/iu;

/** Closed metadata-only records remain page assertions, rather than scoped gameplay facts. */
export function isGamingDocumentMetadataUnit(unit: GamingEvidenceUnit): boolean {
  return unit.fields.length > 0 && unit.fields.every(field => documentMetadataLabel.test(normal(field.label.split(/\s+\/\s+/u).at(-1)!)));
}

/** A whole gameplay record, whatever its labels are. The parser bound each value to its label, so a reading can be shown it. */
export const isGamingReadableUnit = (unit: GamingEvidenceUnit): boolean => unit.integrity.status === 'complete' && !unit.integrity.reasons.length
  && unit.text.length <= GAMING_STRUCTURAL_EVIDENCE_LIMITS.usableUnitChars && !isGamingDocumentMetadataUnit(unit);

export const GAMING_GAME_SCOPE_POLICY_VERSION = 'gaming-game-source-scope/v1';
export interface GamingGameScopedDocument<T> {
  document: T;
  status: 'unchanged' | 'projected' | 'unverified' | 'conflict';
  excludedUnitIds: string[];
  /** References to another registered game that are no evidence for this one. */
  leftOut: string[];
  excludedReferenceCount: number;
  reasonCodes: string[];
}

/** One closed source-global declaration grammar is shared by scope protection
 * and primary-identity inspection; record placement cannot narrow its meaning. */
export function gamingPrimarySourceDeclarationPattern(): RegExp {
  return /\bthis\s+(?:guide|build|walkthrough|article|source|page|document)\s+(?:covers|is\s+(?:for|about))\s+/giu;
}

/** A complete quoted passage is a reference. Quoting only the subject name
 * leaves the affirmative declaration outside that quotation and still binding.
 * Source-wide applicability requirements also prevent local projection, without
 * interpreting their edition values as declared game names. */
function hasUnquotedPrimarySourceDeclaration(text: string): boolean {
  const passages = [...text.matchAll(/"[^"]*"|“[^”]*”|`[^`]*`|(?:^|\s)'(?:[^']|(?<=\w)'(?=\w))*'|‘[^’]*’/gu)];
  const declarations = [...text.matchAll(gamingPrimarySourceDeclarationPattern()),
    ...text.matchAll(/\bthis\s+(?:guide|build|walkthrough|article|source|page|document)\s+(?:requires?|needs?|only\s+works\s+(?:in|on))\s+/giu)];
  return declarations.some(declaration => !passages.some(passage =>
    declaration.index >= passage.index && declaration.index + declaration[0].length <= passage.index + passage[0].length));
}

/** Identify an independently named game scope after a comparison's first scope.
 * Bare gameplay locations do not assert another game; explicit named-game
 * clauses, recognized titles and guide-framed unfamiliar names remain binding.
 * @param reference A complete sentence already bounded by the reference matcher.
 * @returns Whether projecting the sentence could hide another acquired game scope.
 */
function hasAdditionalGamingReferenceScope(reference: string): boolean {
  const scopes = [...reference.matchAll(/\bin(?:\s+the\s+game)?\s+/giu)];
  const quotations = [...reference.matchAll(/"[^"]*"|“[^”]*”|`[^`]*`|(?:^|\s)'(?:[^']|(?<=\w)'(?=\w))*'|‘[^’]*’/gu)];
  return scopes.slice(1).some(scope => {
    // A whole quoted clause is local reference content; quoting only a title
    // does not move its surrounding acquired scope inside that quotation.
    if (quotations.some(quote => scope.index >= quote.index
      && scope.index + scope[0].length <= quote.index + quote[0].length)) return false;
    const rawSubject = reference.slice(scope.index + scope[0].length).split(GAMING_ACQUIRED_SCOPE_BOUNDARY, 1)[0].trim();
    const subject = rawSubject.replace(/^["“`'‘]+|["”`'’]+$/gu, '');
    if (/^in\s+the\s+game\s+/iu.test(scope[0])) {
      if (/^["“`'‘]/u.test(rawSubject)) return true;
      // Only a positively recognized ordinary game surface can be dropped.
      // Unknown or ambiguous named subjects stay available for contradiction checks.
      return !isGamingAcquiredGameSurface(subject);
    }
    return Boolean(detectGamingRegistryAlias(subject, true))
      || /^[^,;.!?\n]{1,120}\s+(?:guide|build|loadout|meta|walkthrough|wiki|tips?)\b/iu.test(subject);
  });
}

/** Explicit sentence-local references cannot become primary identity or selected
 * gameplay evidence. Incomplete references and global scope claims stay intact.
 * `keeps`: a reference that stays in the text. It counts all the same. */
function withoutBoundedGamingReferences(text: string, units: readonly GamingEvidenceUnit[] = [], keeps: (reference: string) => boolean = () => false): {
  text: string; excludedReferenceCount: number;
} {
  let excludedReferenceCount = 0;
  // An appearance elsewhere names a reference, never the current guide's
  // owner. Only a complete nominal sentence is local. Do not consume an
  // instruction, a subsequent clause, a global requirement or a partial name.
  const appearance = /(?:^|(?<=[.!?])\s+)(?:(?:This|The) (?:character|location|item|mission|quest)|\p{Lu}[\p{L}'’-]{0,39}(?: \p{Lu}[\p{L}'’-]{0,39}){0,3}) (?:also appears|also appeared|first appeared) in [\p{Lu}\d][\p{L}\d'’-]{0,39}(?: (?:of|the|and|[\p{Lu}\d][\p{L}\d'’-]{0,39})){0,7}\.(?=\s|$)/gu;
  const withoutAppearances = text.replace(appearance, reference => {
    if (reference.length > 512 || /\b(?:game|guide|build|walkthrough|requires?|edition|expansion|dlc|remake|remaster(?:ed)?)\b/iu.test(reference)
      || /\bin\b.+\bin\b/iu.test(reference)
      || units.some(unit => unit.text.includes(reference.trim()))) return reference;
    excludedReferenceCount++;
    return keeps(reference) ? reference : ' ';
  });
  // Removing an opening appearance leaves whitespace before the next sentence.
  const projected = withoutAppearances.replace(/(?:^\s*|(?<=[.!?])\s+)(?:(?:historically|previously)[,:]?\s+in(?:\s+the\s+game)?\s+|(?:for|by)\s+comparison\s*[,:]\s+in(?:\s+the\s+game)?\s+|(?:historical references?|related (?:articles?|guides?)|recommended(?:\s+(?:articles?|guides?|reading))?|read next|references?|see also)\s*:\s*)(?:(?![.!?](?=\s|$))[^\n]){1,512}[.!?](?=\s|$)/giu,
    reference => {
      if (hasUnquotedPrimarySourceDeclaration(reference) || /\b(?:game|edition)\s*:/iu.test(reference)
        || /^\s*see also\s*:/iu.test(reference) && /\b(?:in|requires?|needs?|only|expansion|edition|dlc|remake|remaster(?:ed)?)\b/iu.test(reference)
        // The comparison frame owns only its first scope. A subsequent acquired
        // game clause may be an independent contradiction, not a reference.
        || /^\s*(?:for|by)\s+comparison\b/iu.test(reference) && hasAdditionalGamingReferenceScope(reference)
        || units.some(unit => unit.text.includes(reference.trim()))) return reference;
      excludedReferenceCount++;
      return keeps(reference) ? reference : ' ';
    });
  return { text: projected, excludedReferenceCount };
}

/**
 * An explicit Game field belongs to its complete gameplay record. Metadata-only
 * declarations and source-wide guide claims remain global assertions. Preserve
 * the acquired document for hashes/attestations; this is an evidence projection.
 * `reading`: the evidence is read. The identity check then still sees none of the
 * sentences that refer to something else, and the evidence keeps them for the
 * reading, except one that names another registered game. `leftOut` holds those.
 */
export function selectGamingGameScopedDocument<T extends {
  text: string; publicUrl: string; evidenceUnits?: readonly GamingEvidenceUnit[];
  metadata?: { title?: string; headings?: string;
    localTopicReferences?: readonly { start: number; length: number; contentHash: string; gameHash: string }[] };
}>(document: T, game: string, reading?: 'identity' | 'evidence'): GamingGameScopedDocument<T> {
  const suppliedReferences = document.metadata?.localTopicReferences ?? [];
  const boundedReferences = suppliedReferences.length <= 64 ? suppliedReferences : [];
  const registry = boundedReferences.length ? resolveGamingRegistryGame(game) : undefined;
  const gameHashes = new Set((boundedReferences.length ? [game, ...(registry ? [registry.name, ...registry.aliases] : [])] : [])
    .map(name => createHash('sha256').update(normalizeGamingComparableIdentity(name)).digest('hex')));
  const validReferences = boundedReferences.filter(reference =>
    Number.isSafeInteger(reference.start) && reference.start >= 0 && Number.isSafeInteger(reference.length)
    && reference.length > 0 && reference.length <= 512 && reference.start + reference.length <= document.text.length
    && gameHashes.has(reference.gameHash) && /^[a-f0-9]{64}$/u.test(reference.contentHash)
    && createHash('sha256').update(document.text.slice(reference.start, reference.start + reference.length)).digest('hex') === reference.contentHash);
  const uniqueReferences = [...new Map(validReferences.map(reference =>
    [`${reference.start}:${reference.length}:${reference.contentHash}`, reference])).values()];
  // Alias-equivalent duplicates must never remove following text twice. Reject
  // all partially overlapping spans rather than selecting a favorable order.
  const localReferences = uniqueReferences.filter((reference, index) => !uniqueReferences.some((other, otherIndex) =>
    index !== otherIndex && reference.start < other.start + other.length && other.start < reference.start + reference.length));
  const localText = [...localReferences].sort((left, right) => right.start - left.start)
    .reduce((value, reference) => `${value.slice(0, reference.start)} ${value.slice(reference.start + reference.length)}`, document.text);
  const namesOtherGame = (reference: string) => {
    const named = detectGamingRegistryAlias(gamingNamePlaces(reference, game).reduceRight((rest, { start, name }) =>
      rest.slice(0, start) + ' '.repeat(name.length) + rest.slice(start + name.length), reference));
    return named !== undefined && !gamingRegistrySourceGameMatchesRequest(named.name, game);
  };
  const leftOut: string[] = [];
  const references = reading === 'evidence' ? withoutBoundedGamingReferences(document.text, document.evidenceUnits, reference => {
    if (!namesOtherGame(reference)) return true;
    leftOut.push(reference.trim());
    return false;
  })
    : withoutBoundedGamingReferences(localText, document.evidenceUnits);
  references.excludedReferenceCount += localReferences.length;
  const result = (status: GamingGameScopedDocument<T>['status'], reasonCodes: string[] = [],
    excluded: GamingEvidenceUnit[] = []): GamingGameScopedDocument<T> => ({
    document: status !== 'conflict' && status !== 'unverified' && (excluded.length || references.excludedReferenceCount) ? { ...document,
      text: excluded.reduce((text, unit) => text.split(unit.text).join(' '), references.text),
      evidenceUnits: document.evidenceUnits?.filter(unit => !excluded.includes(unit)) } : document,
    status, excludedUnitIds: excluded.map(unit => unit.id), leftOut,
    excludedReferenceCount: status === 'conflict' || status === 'unverified' ? 0 : references.excludedReferenceCount, reasonCodes
  });
  const referenceReasons = references.excludedReferenceCount ? ['BOUNDED_REFERENCE_CONTENT_EXCLUDED'] : [];
  if (!document.evidenceUnits?.length) return result(references.excludedReferenceCount ? 'projected' : 'unchanged', referenceReasons);
  const units = readGamingEvidenceUnits(document.evidenceUnits, document.publicUrl, document.text);
  if (units.length !== document.evidenceUnits.length) return result('unverified', ['LOCAL_GAME_SCOPE_NOT_INTACT']);
  const foreign: GamingEvidenceUnit[] = [];
  const otherGame = (value: string) => !gamingRegistrySourceGameMatchesRequest(value, game) && !(reading && gamingLabelNamesGameFirst(value, game));
  for (const unit of units) {
    const games = unit.fields.filter(field => normal(field.label.split(/\s+\/\s+/u).at(-1)!) === 'game');
    if (!games.some(field => otherGame(field.value))) continue;
    if (isGamingDocumentMetadataUnit(unit)) return result('conflict', ['GAME_MISMATCH']);
    // Where the evidence is read, a row of another game is left out whatever else it holds, and every model is told of it. It speaks for itself
    // among the rows of its table. A record that stands alone, such as an info box, can speak for the text around it.
    if (reading && !hasUnquotedPrimarySourceDeclaration(unit.text) && units.some(other => sameGamingTable(unit, other))) { foreign.push(unit); continue; }
    // A foreign game paired with the requested game's specifically registered
    // edition is internally contradictory, rather than an unrelated record.
    const foreignGame = games.find(field => otherGame(field.value))!.value;
    if (unit.fields.some(field => /^(?:edition|scope|applicability)$/iu.test(field.label.split(/\s+\/\s+/u).at(-1)!)
      && gamingRegistryEditionKind(game, field.value) !== undefined
      && gamingRegistryEditionKind(game, field.value) !== 'base'
      && gamingRegistryEditionKind(foreignGame, field.value) === undefined)) return result('conflict', ['GAME_MISMATCH']);
    // A malformed/contradictory record cannot be discarded to make another fact
    // appear trustworthy. Scope must come from the exact parser-owned record.
    if (games.length !== 1 || !intact(unit) || hasUnquotedPrimarySourceDeclaration(unit.text))
      return result('unverified', ['LOCAL_GAME_SCOPE_NOT_INTACT']);
    foreign.push(unit);
  }
  return foreign.length || references.excludedReferenceCount ? result('projected',
    [...(foreign.length ? ['UNRELATED_LOCAL_GAME_RECORDS_EXCLUDED'] : []), ...referenceReasons], foreign) : result('unchanged');
}

/**
 * Only a closed declarative negative requirement can neutralize a DLC mention.
 * This text is for contradiction detection only; it never becomes answer evidence
 * or overrides independently asserted scope fields. Conditions, double negatives,
 * extra clauses and incomplete prose retain the original conservative checks.
 */
export function gamingEditionConflictText(text: string, completeRecord = false): string {
  const expansion = gamingExpansionScopePattern();
  const requirements = text.replace(new RegExp(`(?:^|(?<=[.!?\\n|]))\\s*(?:(?:Notes?|Requirements?|Compatibility|Description)\\s*:\\s*)?([\\p{L}\\p{N}'’() \\t-]{1,120}?)\\s+(?:(?:do(?:es)?\\s+not|do(?:es)?n['’]t)\\s+(?:require|need)|(?:requires?|needs?)\\s+no)\\s+(?:(?:the|an?)\\s+)?(?:${expansion})\\s*([.!](?=\\s|$)|(?=[\\n|]|$))`, 'giu'),
    (statement: string, subject: string, ending: string) => {
      const uncertainSubject = new RegExp(`\\b(?:not|no|never|false|untrue|incorrect|deny|denies|denied|claim|claims|claimed|say|says|said|if|unless|whether|when|until|except|although|despite|that|is|are|was|were|may|might|can|could|must|should|would|${expansion})\\b`, 'iu');
      return (!ending && !completeRecord) || uncertainSubject.test(subject) ? statement : ' ';
    });
  // Expansion-first declarations have no arbitrary subject or trailing clause.
  return requirements.replace(new RegExp(`(?:^|(?<=[.!?\\n|]))\\s*(?:(?:Notes?|Requirements?|Compatibility|Description)\\s*:\\s*)?(?:(?:(?:the|an?)\\s+)?(?:${expansion})\\s+(?:is\\s+not|are\\s+not|isn['’]t|aren['’]t)|no\\s+(?:${expansion})\\s+(?:is|are))\\s+(?:required|needed|necessary)\\s*([.!](?=\\s|$)|(?=[\\n|]|$))`, 'giu'),
    (statement: string, ending: string) => (!ending && !completeRecord) ? statement : ' ');
}

/** Literal registry data supplies names; requirement grammar remains game-independent. */
function gamingExpansionScopePattern(): string {
  return [...new Set([...gamingRegistryExpansionNames(), 'dlc', 'expansion'])]
    .sort((left, right) => right.length - left.length).map(gamingRegistryLiteralPattern).join('|');
}

/** Parser-owned direct scope corrections bind their record. Relationship names
 * come from reviewed registry data; comparison/reference prose is not scope. */
function hasGamingRelatedRecordScopeConflict(unit: GamingEvidenceUnit, game: string): boolean {
  const names = gamingRegistryRelatedScopeNames(game);
  if (!names.length) return false;
  const subject = new RegExp(`^(?:(?:correction|notes?|scope|edition|applicability|requirements?|compatibility|description)\\s*:\\s*){0,2}(?:(?:this|the)\\s+)?(?:${names.map(gamingRegistryLiteralPattern).join('|')})(?=$|[^\\p{L}\\p{N}])`, 'iu');
  const context = [unit.context.heading, unit.context.caption, ...(unit.context.qualifiers ?? []),
    ...unit.fields.filter(field => /^(?:notes?|scope|edition|applicability|requirements?|compatibility|description)$/iu
      .test(field.label.split(/\s+\/\s+/u).at(-1)!)).map(field => field.value)];
  return context.some(value => value !== undefined && subject.test(value.trim()));
}

/** The clauses of a text that say what needs an expansion. `page` marks one in which the page speaks of itself: "This guide requires the expansion". */
export function gamingEditionRequirements(text: string, completeRecord = false, unverifiedMentions = false):
  Array<{ verdict: 'unverified' | 'conflict'; page: boolean }> {
  const expansion = gamingExpansionScopePattern();
  const requirements: Array<{ verdict: 'unverified' | 'conflict'; page: boolean }> = [];
  if (!new RegExp(`\\b(?:${expansion})\\b`, 'iu').test(text)) return requirements;
  const inspected = gamingEditionConflictText(text, completeRecord);
  for (const match of inspected.matchAll(/[^.!?\n|;]+[.!?\n|;]?/gu)) {
    const clause = match[0];
    const add = (verdict: 'unverified' | 'conflict') => requirements.push({ verdict, page: hasUnquotedPrimarySourceDeclaration(clause) });
    if (!new RegExp(`\\b(?:${expansion})\\b`, 'iu').test(clause)) continue;
    const requirement = new RegExp(`\\b(?:dlc|expansion)[ -]only\\b|\\b(?:requires?|needs?|exclusive to|(?:only\\s+available|available\\s+only)\\s+in)\\b[^.!?\\n]{0,60}\\b(?:${expansion})\\b|\\b(?:${expansion})\\s+(?:is|are|isn['’]t|aren['’]t|may|might|can|could|would|should|must)\\s+(?:not\\s+)?(?:be\\s+)?(?:required|needed|necessary)\\b`, 'iu');
    if (!requirement.test(clause)) { if (unverifiedMentions) add('unverified'); continue; }
    const uncertain = /\?|\b(?:if|unless|except|when|until|whether|not|no|never|false|untrue|incorrect|deny|denies|denied|claim|claims|claimed|may|might|can|could|would|should|must)\b|\b(?:isn|aren|doesn|don)['’]t\b/iu;
    add(uncertain.test(clause) ? 'unverified' : 'conflict');
  }
  return requirements;
}

/** Unknown signed requirements never become positive scope contradictions. */
export function classifyGamingEditionRequirements(text: string, completeRecord = false, unverifiedMentions = false): 'clear' | 'unverified' | 'conflict' {
  const requirements = gamingEditionRequirements(text, completeRecord, unverifiedMentions);
  return requirements.some(({ verdict }) => verdict === 'conflict') ? 'conflict' : requirements.length ? 'unverified' : 'clear';
}

/**
 * Positive edition assertions belong to their intact records, not the whole page.
 * Reuse the structural scope grammar; names, dates, titles and DLC silence are
 * never provenance. A mixed page contributes only its independently scoped facts.
 */
export function selectGamingEditionScopedEvidence(document: {
  text: string; publicUrl: string; evidenceUnits?: readonly GamingEvidenceUnit[];
}, input: { game: string; edition?: string; semanticEvidence?: boolean }): {
  status: 'verified' | 'unverified' | 'conflict'; text: string; units: GamingEvidenceUnit[]; reasonCodes: string[];
} {
  input = { ...input, edition: resolveGamingRequestEdition(input) };
  const result = (status: 'verified' | 'unverified' | 'conflict', units: GamingEvidenceUnit[] = [], reasonCodes: string[] = []) =>
    ({ status, units, text: units.map(unit => unit.text).join('\n\n'), reasonCodes });
  const gameScoped = selectGamingGameScopedDocument(document, input.game, input.semanticEvidence ? 'evidence' : undefined);
  if (gameScoped.status === 'conflict') return result('conflict', [], gameScoped.reasonCodes);
  // Keep the existing edition selector's public reason contract. The independent
  // game-scope stage retains its more specific LOCAL_GAME_SCOPE_NOT_INTACT trace.
  if (gameScoped.status === 'unverified') return result('unverified', [], ['EDITION_SCOPE_NOT_INTACT']);
  document = gameScoped.document;
  // "Game: Minecraft (Bedrock)" names an edition of the game as well.
  const labelled = !input.semanticEvidence || !input.edition ? [] : (document.evidenceUnits ?? []).flatMap(unit => unit.fields)
    .filter(field => normal(field.label.split(/\s+\/\s+/u).at(-1)!) === 'game').flatMap(field => field.value.split(/[,()[\]/|]/u).slice(1))
    .map(part => normalizeGamingRegistryEdition(input.game, part.trim())).filter(Boolean);
  if (labelled.length && !labelled.includes(normalizeGamingRegistryEdition(input.game, input.edition))) return result('conflict', [], ['CONFLICTING_EDITION_SCOPE']);
  if (!input.edition || normalizeGamingEditionIdentity(input.edition) !== 'base-game') return result('unverified');
  const units = readGamingEvidenceUnits(document.evidenceUnits, document.publicUrl, document.text);
  if (!document.evidenceUnits?.length) return result('unverified');
  if (units.length !== document.evidenceUnits.length) return result('unverified', [], ['EDITION_SCOPE_NOT_INTACT']);
  const selected: GamingEvidenceUnit[] = [];
  const others = new Set<GamingEvidenceUnit>();
  let scopedRecords = false;
  let uncertainBaseRecord = false;
  let uncertainBaseScope = false;
  let explicitOtherEdition = false;
  for (const unit of units) {
    const leaf = (label: string) => normal(label.split(/\s+\/\s+/u).at(-1)!);
    // Even an excluded record cannot hide an explicit different game.
    if (unit.fields.some(field => leaf(field.label) === 'game' && !gamingRegistrySourceGameMatchesRequest(field.value, input.game)
      && !(input.semanticEvidence && gamingLabelNamesGameFirst(field.value, input.game)))) {
      return result('conflict', [], ['GAME_MISMATCH']);
    }
    const metadataOnly = isGamingDocumentMetadataUnit(unit);
    const scopes = unit.fields.filter(field => ['edition', 'scope', 'applicability'].includes(leaf(field.label))
      && (!input.semanticEvidence || leaf(field.label) === 'edition' || namesEdition(field.value, input.game)))
      .map(field => normalizeGamingEditionIdentity(field.value));
    // A named acquired heading/caption is independent edition context, not an
    // uncertain requirement sentence. Negative notes cannot erase that label.
    const contextEditionConflict = [unit.context.heading, unit.context.caption].some(value => value
      && new RegExp(`^(?:${gamingExpansionScopePattern()})$`, 'iu').test(value.trim()));
    // Where the evidence is read, a row is shown with its own labels and notes. One that belongs to another edition is left out and decides nothing else.
    if (input.semanticEvidence && !metadataOnly) {
      if (scopes.some(scope => scope !== 'base-game') || scopes.length && (contextEditionConflict || hasGamingRelatedRecordScopeConflict(unit, input.game))) {
        // A record that stands alone can speak for the text around it.
        if (!units.some(other => sameGamingTable(unit, other))) return result('conflict', [], ['CONFLICTING_EDITION_SCOPE']);
        others.add(unit);
      }
      continue;
    }
    scopedRecords ||= !metadataOnly && scopes.length > 0;
    if (!scopes.includes('base-game')) {
      explicitOtherEdition ||= !metadataOnly && scopes.some(scope => new RegExp(`^(?:${gamingExpansionScopePattern()})$`, 'iu').test(scope));
      continue;
    }
    // A parser-owned field boundary closes a declaration even when serialization
    // adds semicolons around it. Inspect the rest of the record and its context.
    const scopeText = unit.fields.reduce((text, field) => text.split(field.value)
      .join(gamingEditionConflictText(field.value, unit.integrity.status === 'complete')), unit.text);
    const scopeContext = [scopeText, unit.context.heading, unit.context.caption, ...(unit.context.qualifiers ?? [])]
      .filter(Boolean).join('\n');
    // The note behind a label of a page that is read is a sentence like any other. The identity check leaves it to the reading.
    const requirements = input.semanticEvidence ? 'clear' : classifyGamingEditionRequirements(scopeContext, unit.integrity.status === 'complete', true);
    if (scopes.some(scope => scope !== 'base-game')
      || contextEditionConflict || hasGamingRelatedRecordScopeConflict(unit, input.game) || requirements === 'conflict') {
      return result('conflict', [], ['CONFLICTING_EDITION_SCOPE']);
    }
    uncertainBaseScope ||= requirements === 'unverified';
    // Do not hide a disputed base-game fact by dropping its ambiguous record.
    if (unit.integrity.status !== 'complete') uncertainBaseRecord = true;
    else if (!metadataOnly) selected.push(unit);
  }
  if (others.size) return { status: 'verified', units: units.filter(unit => !others.has(unit)), reasonCodes: ['OTHER_EDITION_RECORDS_EXCLUDED'],
    text: [...others].reduce((text, unit) => text.split(unit.text).join(' '), document.text) };
  if (uncertainBaseRecord) return result('unverified', [], ['EDITION_SCOPE_NOT_INTACT']);
  if (uncertainBaseScope) return result('unverified', [], ['EDITION_SCOPE_UNVERIFIED']);
  return selected.length ? result('verified', selected, ['INTACT_BASE_GAME_SCOPE'])
    : explicitOtherEdition ? result('conflict', [], ['CONFLICTING_EDITION_SCOPE']) : result('unverified', [], scopedRecords ? ['EDITION_SCOPE_UNVERIFIED'] : []);
}
/** Two rows of one table. */
const sameGamingTable = (left: GamingEvidenceUnit, right: GamingEvidenceUnit): boolean => {
  const table = (unit: GamingEvidenceUnit) => unit.kind === 'table_row' ? /^(table:\d+)\/row:/u.exec(unit.context.scope)?.[1] : undefined;
  return left !== right && table(left) !== undefined && table(left) === table(right);
};
/** Whether the value of a "Scope" column is an edition or an expansion, not a mode such as "PvE". */
const namesEdition = (value: string, game: string): boolean => normalizeGamingEditionIdentity(value) === 'base-game'
  || gamingRegistryRecognizesEdition(game, value) || new RegExp(`^(?:${gamingExpansionScopePattern()})$`, 'iu').test(value.trim());

/** Source-scope inspection never fills a missing player edition. */
export function selectGamingSourceEditionScopedEvidence(document: Parameters<typeof selectGamingEditionScopedEvidence>[0],
  input: GamingEditionRequestContext & { game: string }, sourceEdition?: string) {
  const requestEdition = resolveGamingRequestEdition(input);
  const inspectionEdition = requestEdition ?? (sourceEdition && gamingEditionEvidenceMatchesRequest(sourceEdition, undefined, input)
    ? sourceEdition : undefined);
  return selectGamingEditionScopedEvidence(document, { game: input.game, edition: inspectionEdition, semanticEvidence: input.semanticEvidence });
}

function mentionsValue(request: string, value: string): boolean {
  let index = request.indexOf(value);
  while (index >= 0) {
    if (!/[\p{L}\p{N}]/u.test(request[index - 1] ?? '') && !/[\p{L}\p{N}]/u.test(request[index + value.length] ?? '')) return true;
    index = request.indexOf(value, index + 1);
  }
  return false;
}
function fieldKey(label: string): string {
  const normalized = normal(label);
  return aliases[normalized] ?? aliases[normalized.split(/\s+\/\s+/u).at(-1)!] ?? normalized;
}
/** Corroboration uses the same field identity as structural claim assessment. */
export { fieldKey as normalizeGamingStructuralFieldLabel };
const boundedString = (value: unknown, limit: number): value is string => typeof value === 'string' && value.length > 0 && value.length <= limit;

/** Validate backend persisted metadata without inventing structural provenance for legacy records. */
export function readGamingEvidenceUnits(value: unknown, sourceUrl?: string, text?: string): GamingEvidenceUnit[] {
  if (!Array.isArray(value) || value.length > GAMING_STRUCTURAL_EVIDENCE_LIMITS.units) return [];
  return value.filter((entry): entry is GamingEvidenceUnit => {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return false;
    const unit = entry as GamingEvidenceUnit;
    if (!boundedString(unit.id, 160) || !['paragraph', 'table_row', 'list_item', 'definition', 'structured_record'].includes(unit.kind)
      || !boundedString(unit.text, GAMING_STRUCTURAL_EVIDENCE_LIMITS.unitChars) || !Array.isArray(unit.fields)
      || unit.fields.length > GAMING_STRUCTURAL_EVIDENCE_LIMITS.fields || !unit.fields.every(field => field
        && boundedString(field.label, 160) && typeof field.value === 'string' && field.value.length <= GAMING_STRUCTURAL_EVIDENCE_LIMITS.valueChars
        && normal(unit.text).includes(normal(field.value)))
      || !unit.context || !boundedString(unit.context.scope, 200)
      || [unit.context.heading, unit.context.caption, unit.context.attribution].some(item => item !== undefined && !boundedString(item, 512))
      || unit.context.qualifiers !== undefined && (!Array.isArray(unit.context.qualifiers) || unit.context.qualifiers.length > 16
        || !unit.context.qualifiers.every(item => boundedString(item, 512) && normal(unit.text).includes(normal(item))))
      || !unit.integrity || !['complete', 'partial', 'ambiguous'].includes(unit.integrity.status)
      || !Array.isArray(unit.integrity.reasons) || unit.integrity.reasons.length > 16 || !unit.integrity.reasons.every(item => boundedString(item, 80))
      || !unit.provenance || unit.provenance.policyVersion !== GAMING_EVIDENCE_UNIT_POLICY_VERSION
      || !boundedString(unit.provenance.sourceUrl, 2_048) || !boundedString(unit.provenance.locator, 300)
      || !['html_table', 'html_list', 'html_definition', 'json_ld', 'application_json', 'prose'].includes(unit.provenance.strategy)
      || !['html_dom', 'json_pointer', 'normalized_text'].includes(unit.provenance.representation)
      || sourceUrl !== undefined && unit.provenance.sourceUrl !== sourceUrl
      || text !== undefined && !text.includes(unit.text)) return false;
    return true;
  });
}

function intact(unit: GamingEvidenceUnit): boolean {
  return unit.kind !== 'paragraph' && unit.text.length <= GAMING_STRUCTURAL_EVIDENCE_LIMITS.usableUnitChars
    && unit.integrity.status === 'complete' && unit.integrity.reasons.length === 0
    && unit.fields.length >= 2 && (unit.fields.filter(field => Object.values(aliases).includes(fieldKey(field.label))).length >= 2
      || unit.fields.some(field => /^(?:mission|quest|chapter|level)$/iu.test(field.label) && gamingObjectiveRowProcedure(unit, field.value)))
    && new Set(unit.fields.map(field => fieldKey(field.label))).size === unit.fields.length
    && unit.fields.every(field => field.value.trim().length > 0 && !/^(?:unknown|n\/?a|not specified|[-?—]+)$/iu.test(field.value.trim()));
}

/** Keep a simple mechanic/value pair together through selection and answer
 * review. Never detach another column or a qualification from the value. */
export function gamingSubjectRowValue(unit: GamingEvidenceUnit, terms: string[]): string | undefined {
  if (!intact(unit) || unit.fields.length !== 2 || unit.context.qualifiers?.length
    || isGamingQualifiedRecord(unit.text, unit.context)) return;
  const fields = new Map(unit.fields.map(field => [fieldKey(field.label), field.value]));
  const mechanic = fields.get('mechanic');
  if (mechanic && new RegExp('^' + gamingSubjectNamePattern(terms) + '$', 'iu').test(normal(mechanic))) return fields.get('value');
}

function shape(input: { prompt?: string; mode?: string }, units: readonly GamingEvidenceUnit[]): GamingStructuralClaimShape {
  if (!input.prompt) return 'none';
  const prompt = input.prompt;
  const keys = new Set(units.flatMap(unit => unit.fields.map(field => fieldKey(field.label))));
  const locationFields = new Set((prompt.toLowerCase().match(/\b(?:system|body|site|resource)\b/gu) ?? []));
  if (['system', 'body', 'site', 'resource'].some(key => keys.has(key)) && (locationFields.size >= 2
    || resolveGamingAnswerPolicy({ prompt }).task === 'lookup' || /\b(?:where|location|locate)\b/iu.test(prompt))) return 'location';
  if (/\b(?:patch|hotfix|change|changed|before|after|nerf|buff)\b/iu.test(prompt) && ['mechanic', 'change', 'before', 'after'].some(key => keys.has(key))) return 'patch_change';
  if (/\b(?:stat|statistic|damage|weight|value|units?|scaling)\b/iu.test(prompt) && ['item', 'stat', 'value'].some(key => keys.has(key))) return 'statistic';
  if (input.mode === 'build' && ['build', 'item', 'skill'].some(key => keys.has(key))) return 'build';
  return 'none';
}

function requiredFields(claimShape: GamingStructuralClaimShape, fields: Map<string, string>): string[] {
  if (claimShape === 'location') return ['system', 'body', 'site', 'resource'];
  if (claimShape === 'statistic') return ['item', 'stat', 'value', 'unit', fields.has('patch') ? 'patch' : 'scope'];
  if (claimShape === 'patch_change') return ['mechanic', ...(fields.has('change') ? ['change'] : ['before', 'after']), fields.has('patch') ? 'patch' : 'scope'];
  if (claimShape === 'build') return ['build', 'item', 'skill', fields.has('patch') ? 'patch' : 'scope'];
  return [];
}

// Field names and request verbs are not requested entity values. This is a
// closed claim adapter; lexical retrieval retains its existing general policy.
const REQUEST_FORMAT_TERMS = new Set('give show list find exact location locations located report reports reporting source sources record records table rows system star body planet moon site number identifier pml resource material mineral stat statistic statistics value values unit units item equipment weapon armor armour scope edition patch version mechanic change changed changes before after build skill state says according contains includes information detail details'.split(' '));

/** Request verbs add no fact only after this intact unit proves the whole requested tuple. */
export function gamingStructuralCoverageTerms(input: { prompt: string; mode?: 'guide' | 'build' | 'meta' }, unit: GamingEvidenceUnit,
  terms: readonly string[]): readonly string[] {
  const assessment = assessGamingStructuralUsability({ ...input, units: [unit] });
  if (assessment.claimShape === 'none' || !assessment.claimSupported) return terms;
  return terms.filter(term => !(REQUEST_FORMAT_TERMS.has(term) && /^(?:give|show|list|find|report|reports|reporting)$/u.test(term)));
}

/** Explicit request labels bind whole values to fields, including identifiers absent from the source. */
function requestedFieldBindings(prompt: string, claimShape: GamingStructuralClaimShape): Map<string, Set<string>> {
  const labelPattern = 'star system|system|body|planet|moon|site number|site identifier|site|resource|material|mineral|item|equipment|weapon|statistic|stat|mechanic|patch|edition|build|skill';
  const prefix = new RegExp(`\\b(${labelPattern})(?:\\s*[:=]\\s*|\\s+)`, 'giu');
  const nextField = new RegExp(`^(?:and\\s+)?(?:${labelPattern})\\b|\\s+(?:(?:and|in|on|for|at|with)\\s+)?(?:${labelPattern})\\b`, 'iu');
  const bindings = new Map<string, Set<string>>();
  const allowed = new Set(claimShape === 'location' ? ['system', 'body', 'site', 'resource']
    : claimShape === 'statistic' ? ['item', 'stat', 'unit', 'scope', 'patch']
    : claimShape === 'patch_change' ? ['mechanic', 'patch', 'scope']
    : claimShape === 'build' ? ['build', 'item', 'skill', 'scope', 'patch'] : []);
  for (const match of prompt.slice(0, 8_000).matchAll(prefix)) {
    const tail = prompt.slice(match.index + match[0].length, match.index + match[0].length + 161);
    const boundary = /[,;?!\n]|\.(?=\s|$)|\s+(?:in|with|for|at|on|from)\s+/u.exec(tail);
    const next = nextField.exec(tail);
    const end = Math.min(boundary?.index ?? tail.length, next?.index ?? tail.length);
    const value = normal(tail.slice(0, end).replace(/^(?:named|called)\s+/iu, '').replace(/^["']|["']$/gu, ''));
    if (!value || value.length > 160 || REQUEST_FORMAT_TERMS.has(value)
      || /^(?:and|or|is|are|reports?|reporting|contains?|includes?|of|do|does|should|would|can)\b/iu.test(value)) continue;
    const key = fieldKey(match[1]);
    if (!allowed.has(key)) continue;
    const values = bindings.get(key) ?? new Set<string>(); values.add(value); bindings.set(key, values);
  }
  return bindings;
}

/** The most rows about one thing that are compared pair by pair. More of them are judged by the narrower comparison. */
const MAX_COMPARED_RECORDS = 256;

/** Of rows that give different values for one thing, those that another one contradicts although it agrees with them in every other column that both
 * have. Within one page the heading above a row counts as such a column. "Upgrade: +0" and "Upgrade: +10" tell two values apart. Rows of one table
 * that list several resources of a site, or several changes of a mechanic, contradict nothing. */
function contradictingRecords(units: readonly GamingEvidenceUnit[], valueKeys: readonly string[]): readonly GamingEvidenceUnit[] {
  if (units.length > MAX_COMPARED_RECORDS) return units;
  const rows = units.map(unit => {
    const { sourceUrl, strategy } = unit.provenance;
    const { heading, caption, qualifiers, scope } = unit.context;
    const columns = new Map<string, string>();
    for (const [key, value] of [...unit.fields.map(field => [fieldKey(field.label), field.value]), ['qualifiers', qualifiers?.join(' ')],
      ['heading of ' + sourceUrl, heading], ['caption of ' + sourceUrl, caption]] as const)
      if (key && value) columns.set(key, [columns.get(key), normal(value)].filter(Boolean).join(' | '));
    const value = (keys: readonly string[]) => JSON.stringify(keys.map(key => columns.get(key) ?? null));
    return { unit, value: value(valueKeys), measured: value(valueKeys.filter(key => !['resource', 'change'].includes(key))),
      table: JSON.stringify([sourceUrl, strategy, scope.split('/')[0]]), others: [...columns].filter(([key]) => !valueKeys.includes(key)), columns };
  });
  return rows.filter(row => rows.some(other => row.value !== other.value && !(row.table === other.table && row.measured === other.measured)
    && row.others.every(([key, value]) => !other.columns.has(key) || other.columns.get(key) === value))).map(row => row.unit);
}

/** Records that give different values for one thing. Without a reading, whatever else they say. `whole`: a reading sees each record with all its columns. */
function conflictingUnits(units: readonly GamingEvidenceUnit[], claimShape: GamingStructuralClaimShape, compareAcrossSources = false, whole = false): Set<GamingEvidenceUnit> {
  const assertions = new Map<string, { units: GamingEvidenceUnit[]; values: Set<string> }>();
  const valueKeys = claimShape === 'location' ? ['resource'] : claimShape === 'statistic' ? ['value', 'unit'] : ['change', 'before', 'after'];
  for (const unit of units) {
    const fields = new Map(unit.fields.map(field => [fieldKey(field.label), normal(field.value)]));
    const identityKeys = claimShape === 'location' ? ['system', 'body', 'site']
      : claimShape === 'statistic' ? ['item', 'stat', fields.has('patch') ? 'patch' : 'scope']
      : claimShape === 'patch_change' ? ['mechanic', fields.has('patch') ? 'patch' : 'scope'] : [];
    if (!identityKeys.length || identityKeys.some(key => !fields.get(key))) continue;
    const identity = JSON.stringify([...(compareAcrossSources ? [] : [unit.provenance.sourceUrl]), ...identityKeys.map(key => fields.get(key))]);
    if (!valueKeys.some(key => fields.get(key))) continue;
    const assertion = JSON.stringify([...valueKeys.map(key => fields.get(key) ?? null), ...(unit.context.qualifiers ?? []).map(normal)]);
    const entry = assertions.get(identity) ?? { units: [], values: new Set<string>() };
    entry.values.add(assertion); entry.units.push(unit); assertions.set(identity, entry);
  }
  return new Set([...assertions.values()].filter(entry => entry.values.size > 1)
    .flatMap(entry => whole ? contradictingRecords(entry.units, valueKeys) : entry.units));
}

/** Internal normalized tuple projection for optional corroboration. The caller must
 * independently establish source identity/applicability and request claim support.
 * Values never become diagnostics; they are compared and hashed by the consumer. */
export function readGamingStructuralClaimAssertion(unit: GamingEvidenceUnit): {
  kind: Exclude<GamingStructuralClaimShape, 'none'>;
  identity: string[];
  value: string[];
  game?: string;
  edition?: string;
  patch?: string;
} | undefined {
  if (readGamingEvidenceUnits([unit]).length !== 1 || !intact(unit)) return undefined;
  const fields = new Map(unit.fields.map(field => [fieldKey(field.label), normal(field.value)]));
  const kind = ['system', 'body', 'site', 'resource'].every(key => fields.has(key)) ? 'location'
    : ['item', 'stat', 'value', 'unit'].every(key => fields.has(key)) ? 'statistic'
      : fields.has('mechanic') && (fields.has('change') || fields.has('before') && fields.has('after')) ? 'patch_change'
        : ['build', 'item', 'skill'].every(key => fields.has(key)) ? 'build' : undefined;
  if (!kind || requiredFields(kind, fields).some(key => !fields.get(key))) return undefined;
  const identityKeys = kind === 'location' ? ['system', 'body', 'site']
    : kind === 'statistic' ? ['item', 'stat'] : kind === 'patch_change' ? ['mechanic'] : ['build'];
  const valueKeys = kind === 'location' ? ['resource'] : kind === 'statistic' ? ['value', 'unit']
    : kind === 'patch_change' ? ['change', 'before', 'after'] : ['item', 'skill'];
  return { kind, identity: identityKeys.map(key => fields.get(key)!),
    value: [...valueKeys.map(key => fields.get(key) ?? ''), ...(unit.context.qualifiers ?? []).map(normal).sort()],
    ...(fields.get('game') ? { game: fields.get('game') } : {}),
    ...(fields.get('scope') ? { edition: fields.get('scope') } : {}),
    ...(fields.get('patch') ? { patch: fields.get('patch') } : {}) };
}

/** Compare full source batches while preserving each document's validation cap. */
export function gamingCrossSourceStructuralConflict(input: {
  sources: readonly { sourceUrl: string; units: readonly GamingEvidenceUnit[] }[];
  prompt?: string; mode?: 'guide' | 'build' | 'meta'; semanticEvidence?: boolean;
}): boolean | undefined {
  // Inspection covers the existing six gameplay + three official artifacts and
  // eight stored sources. Selected generation context keeps its smaller caps.
  const maxSources = GAMING_HYBRID_V2_LIMITS.totalCandidateUrls
    + GAMING_HYBRID_V2_LIMITS.currentnessRounds * GAMING_HYBRID_V2_LIMITS.candidates + 8;
  if (input.sources.length > maxSources) return undefined;
  const bySource = new Map<string, Map<string, GamingEvidenceUnit>>();
  for (const source of input.sources) {
    const batch = readGamingEvidenceUnits(source.units, source.sourceUrl);
    if (batch.length !== source.units.length) return undefined;
    const unique = bySource.get(source.sourceUrl) ?? new Map<string, GamingEvidenceUnit>();
    for (const unit of batch) {
      const previous = unique.get(unit.id);
      if (previous && JSON.stringify(previous) !== JSON.stringify(unit)) return undefined;
      unique.set(unit.id, unit);
    }
    // Never inspect a prefix or split one oversized source into smaller batches.
    if (unique.size > GAMING_STRUCTURAL_EVIDENCE_LIMITS.units) return undefined;
    bySource.set(source.sourceUrl, unique);
  }
  const units = [...bySource.values()].flatMap(source => [...source.values()]);
  return conflictingUnits(units, shape(input, units), true, input.semanticEvidence).size > 0;
}

const CONTRADICTED = 'contradictory_structural_records';
const DISPUTED_CLAIMS = ['location', 'statistic', 'patch_change'] as const;
/** Records that were compared with all their columns. A second pass over the page leaves them as they are. */
const comparedWhole = new WeakSet<GamingEvidenceUnit>();

/** A page with its records as a reading is shown them. Extraction does not know which lane follows and marks two rows as soon as they give different
 * values for one thing. Where every row is read with all its columns, only rows that agree in each of the others contradict each other. */
export function withWholeGamingRecords<T extends { evidenceUnits?: readonly GamingEvidenceUnit[] }>(document: T): T {
  const units = document.evidenceUnits ?? [];
  const marked = (unit: GamingEvidenceUnit) => unit.integrity.status === 'ambiguous' && unit.integrity.reasons.length === 1 && unit.integrity.reasons[0] === CONTRADICTED;
  if (!units.some(marked)) return document;
  const conflicts = new Set(DISPUTED_CLAIMS.flatMap(claim => [...conflictingUnits(units, claim, false, true)]));
  return { ...document, evidenceUnits: units.map(unit => {
    if (!marked(unit) || conflicts.has(unit)) return unit;
    const whole: GamingEvidenceUnit = { ...unit, integrity: { status: 'complete', reasons: [] } };
    comparedWhole.add(whole);
    return whole;
  }) };
}

/** Document-wide source disagreements are retained, never resolved toward a user's requested value. */
export function markGamingEvidenceUnitConflicts(input: readonly GamingEvidenceUnit[]): GamingEvidenceUnit[] {
  // Two independently bounded strategies may exceed the final document cap.
  // Compare their full bounded union before selecting a prefix so an omitted
  // trailing assertion cannot hide a conflict with an accepted record.
  const limit = GAMING_STRUCTURAL_EVIDENCE_LIMITS.units;
  if (input.length > limit * 2) return [];
  const units = [...readGamingEvidenceUnits(input.slice(0, limit)), ...readGamingEvidenceUnits(input.slice(limit))];
  const open = units.filter(unit => !comparedWhole.has(unit));
  const conflicts = new Set(DISPUTED_CLAIMS.flatMap(claim => [...conflictingUnits(open, claim)]));
  return units.map(unit => conflicts.has(unit) ? { ...unit, integrity: { status: 'ambiguous' as const,
    reasons: [...new Set([...unit.integrity.reasons, CONTRADICTED])].slice(0, 16) } } : unit);
}

/** One record must support a tuple. Extraction, authority, applicability and consent stay separate decisions. */
export function assessGamingStructuralUsability(input: {
  units?: readonly GamingEvidenceUnit[]; prompt?: string; game?: string; mode?: 'guide' | 'build' | 'meta'; proseText?: string; compareAcrossSources?: boolean;
  /** Set where a reading sees each record with all its columns. */
  semanticEvidence?: boolean;
}): GamingStructuralUsability {
  // Required-source identities are handled separately. Apply the existing
  // retrieval URL boundary before binding in-game labels and opaque identifiers.
  // The caller retains the original question and source URLs for provenance.
  input = { ...input, prompt: input.prompt?.replace(/https?:\/\/[^\s)]+/giu, '') };
  const units = readGamingEvidenceUnits(input.units);
  // Complete applicability metadata can verify identity or patch scope, but it
  // does not become gameplay evidence by having two recognized field labels.
  const usable = units.filter(unit => !isGamingDocumentMetadataUnit(unit) && intact(unit));
  const claimShape = shape(input, units);
  const terms = input.prompt ? buildGamingRetrievalTerms({ prompt: input.prompt, game: input.game }).focusTerms : [];
  const requestedValues = terms.filter(term => !REQUEST_FORMAT_TERMS.has(term));
  // Only positively unrelated records permit independent prose to answer a
  // structural question. Partial and contradictory records still carry vetoes;
  // field labels alone never establish either a target match or prose support.
  const hasRelevantClaimUnit = units.length !== (input.units?.length ?? 0) || !requestedValues.length
    || units.some(unit => {
      const values = new Set(gamingLexicalTokens([ ...unit.fields.map(field => field.value), unit.context.heading ?? '',
        unit.context.caption ?? '', unit.context.attribution ?? '', ...(unit.context.qualifiers ?? []) ].join(' ')));
      return requestedValues.some(term => values.has(term));
    });
  const proseTokens = new Set(gamingLexicalTokens(input.proseText ?? ''));
  const hasIndependentProseAnchors = requestedValues.length > 0 && requestedValues.every(term => proseTokens.has(term));
  const request = normal(input.prompt ?? '');
  // Known value anchors identify requested entities, not just a row with the same body/resource elsewhere.
  const anchored = requestedFieldBindings(input.prompt ?? '', claimShape);
  // Punctuation inside identifiers is substantive. Tokens from different fields
  // must not manufacture T-1 from T-2 plus a body's unrelated numeric suffix.
  const requestedIdentifiers = [...request.matchAll(/[\p{L}\p{N}]+(?:[-.][\p{L}\p{N}]+)+/gu)].map(match => match[0]).slice(0, 32);
  for (const unit of units) for (const field of unit.fields) {
    const key = fieldKey(field.label);
    const value = normal(field.value);
    if (['system', 'body', 'site', 'resource', 'item', 'stat', 'mechanic', 'build'].includes(key)
      && value.length >= 2 && mentionsValue(request, value)) {
      const values = anchored.get(key) ?? new Set<string>(); values.add(value); anchored.set(key, values);
    }
  }
  const candidates = usable.map(unit => {
    const fields = new Map(unit.fields.map(field => [fieldKey(field.label), field.value]));
    const missing = requiredFields(claimShape, fields).filter(key => !fields.has(key));
    const sourceValues = unit.fields.map(field => field.value).join(' ');
    const sourceTokens = new Set(gamingLexicalTokens(sourceValues));
    const hasValueAnchor = claimShape === 'none' ? terms.some(term => sourceTokens.has(term))
      : requestedValues.length > 0 && requestedValues.every(term => sourceTokens.has(term))
        && requestedIdentifiers.every(value => unit.fields.some(field => mentionsValue(normal(field.value), value)));
    const sameScope = [...anchored].every(([key, values]) => values.size === 1 && values.has(normal(fields.get(key) ?? '')));
    const qualifierText = [sourceValues, ...unit.fields.map(field => field.label), ...(unit.context.qualifiers ?? []),
      unit.context.heading ?? '', unit.context.caption ?? '', unit.context.attribution ?? ''].join(' ');
    const qualified = isGamingQualifiedRecord(qualifierText, unit.context)
      || claimShape === 'location' && /\b(?:not\s+\S+|depleted|old patch|no longer available|correction)\b/iu.test(qualifierText);
    const relevant = terms.length > 0 && hasValueAnchor && gamingTermCoverage(unit.text, terms) >= 0.25;
    return { unit, missing, relevant, sameScope, qualified };
  });
  const conflicts = conflictingUnits(units, claimShape, input.compareAcrossSources, input.semanticEvidence);
  const contradictory = (unit: GamingEvidenceUnit) => conflicts.has(unit);
  const supporting = candidates.filter(item => !item.missing.length && item.relevant && item.sameScope && !item.qualified && !contradictory(item.unit));
  const nearest = candidates.filter(item => item.relevant && item.sameScope).sort((a, b) => a.missing.length - b.missing.length)[0];
  const missingFields = supporting.length || claimShape === 'none' ? []
    : nearest?.missing.length ? nearest.missing : requiredFields(claimShape, new Map()).filter(key => !units.some(unit => unit.fields.some(field => fieldKey(field.label) === key)));
  return { hasIntactUsableUnit: usable.length > 0, hasRelevantClaimUnit, hasIndependentProseAnchors, claimShape,
    claimSupported: supporting.length > 0,
    ...(input.compareAcrossSources ? { materialConflict: conflicts.size > 0 } : {}),
    usableUnitIds: usable.map(unit => unit.id), supportingUnitIds: supporting.map(item => item.unit.id), missingFields,
    reasonCodes: !usable.length ? ['NO_INTACT_STRUCTURAL_UNIT'] : supporting.length ? ['INTACT_RECORD_CLAIM_SUPPORTED']
      : [candidates.some(item => item.relevant && contradictory(item.unit)) ? 'CONTRADICTORY_STRUCTURAL_RECORDS'
        : candidates.some(item => item.qualified) ? 'QUALIFIED_RECORD_NOT_AFFIRMATIVE' : missingFields.length ? 'STRUCTURAL_CLAIM_FIELDS_MISSING' : 'QUESTION_COVERAGE_INSUFFICIENT'] };
}

/** Match a source-attributed location tuple without constructing one from separate rows. */
export function matchingGamingLocationReportRows(statement: string, input: {
  prompt: string; game?: string; mode?: 'guide' | 'build' | 'meta'; units: readonly GamingEvidenceUnit[];
}): GamingEvidenceUnit[] {
  const report = /^this source reports ([^\r\n]+?)\.?$/iu.exec(statement);
  const values = report?.[1].split('→').map(normal);
  if (!values || values.length !== 4 || values.some(value => !value)) return [];

  // Coverage identifies supporting rows by ID. A different row sharing the ID
  // cannot borrow that decision, even when it appears in another source.
  const fingerprints = new Map<string, string>();
  for (const unit of input.units) {
    const fingerprint = JSON.stringify(unit);
    const previous = fingerprints.get(unit.id);
    if (previous !== undefined && previous !== fingerprint) return [];
    fingerprints.set(unit.id, fingerprint);
  }

  const { claimShape, claimSupported, materialConflict, supportingUnitIds } =
    assessGamingStructuralUsability({ ...input, compareAcrossSources: true });
  if (claimShape !== 'location' || !claimSupported || materialConflict) return [];

  return input.units.filter(unit => {
    if (!supportingUnitIds.includes(unit.id) || unit.fields.length !== values.length) return false;
    const claim = readGamingStructuralClaimAssertion(unit);
    if (claim?.kind !== 'location') return false;
    const acquired = [...claim.identity, ...claim.value];
    return acquired.length === values.length && acquired.every((value, index) => value === values[index]);
  });
}
