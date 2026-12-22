import { GAMING_GAME_REGISTRY_DATA } from './gamingGameRegistryData.js';
import type { GamingGameRegistry, GamingRegistryGame, GamingRegistryEditionKind } from './gamingGameRegistryTypes.js';
export type * from './gamingGameRegistryTypes.js';

/** Formatting only, shared with the existing stored-key API. */
export function normalizeGamingRegistryIdentity(value: string): string {
  return value.replace(/[™®©'’‘]/gu, '').normalize('NFKC').toLowerCase()
    .replace(/[^\p{L}\p{N}+]+/gu, '-').replace(/^-+|-+$/gu, '');
}
/** Formatting and standalone title-ending sequel numerals only; every subtitle stays identity. */
export function normalizeGamingComparableIdentity(value: string): string {
  const parts = normalizeGamingRegistryIdentity(value).split('-');
  const numerals: Record<string, string> = { ii: '2', iii: '3', iv: '4', v: '5', vi: '6', vii: '7', viii: '8', ix: '9', x: '10' };
  // An explicit subtitle separator preserves the main title's numeral boundary.
  // Leading words such as V in V Rising are never treated as sequel numerals.
  const formatted = value.normalize('NFKC');
  const subtitle = /[:–—]/u.exec(formatted);
  if (subtitle) {
    const titleParts = normalizeGamingRegistryIdentity(formatted.slice(0, subtitle.index)).split('-');
    if (titleParts.length > 1) parts[titleParts.length - 1] = numerals[titleParts.at(-1)!] ?? titleParts.at(-1)!;
  }
  if (parts.length > 1) parts[parts.length - 1] = numerals[parts.at(-1)!] ?? parts.at(-1)!;
  return parts.join('-');
}
const record = (value: unknown): value is Record<string, unknown> => Boolean(value && typeof value === 'object' && !Array.isArray(value));
const literal = (value: unknown, limit = 120): value is string => typeof value === 'string' && value.length > 0
  && value.length <= limit && value === value.trim() && !/[\u0000-\u001f\u007f]/u.test(value);
function fail(): never { throw new Error('Invalid Gaming game registry configuration'); }
const allowedKeys = (value: Record<string, unknown>, keys: readonly string[]) => {
  if (Object.keys(value).some(key => !keys.includes(key))) fail();
};
const literals = (value: unknown, limit = 16): value is string[] => Array.isArray(value) && value.length <= limit
  && value.every(item => literal(item)) && new Set(value).size === value.length;
function freeze<T>(value: T): T {
  if (value && typeof value === 'object') { for (const child of Object.values(value)) freeze(child); Object.freeze(value); }
  return value;
}
/** Closed bounded literals only: no configuration can name code, regexes, authority or storage policy. */
export function validateGamingGameRegistry(value: unknown): GamingGameRegistry {
  if (!record(value)) fail();
  allowedKeys(value, ['version', 'revision', 'games', 'topicVocabulary']);
  if (value.version !== 'gaming-game-registry/v1' || !literal(value.revision, 80)
    || !Array.isArray(value.games) || !value.games.length || value.games.length > 256
    || value.topicVocabulary !== undefined && !literals(value.topicVocabulary, 64)) fail();
  const ids = new Set<string>();
  const aliases = new Map<string, string>();
  for (const entry of value.games) {
    if (!record(entry)) fail();
    allowedKeys(entry, ['id', 'name', 'aliases', 'caseSensitiveAliases', 'related', 'editions', 'platforms', 'defaultEdition', 'provenance', 'guideTopics']);
    if (!literal(entry.id, 80) || !/^[a-z][a-z0-9-]*$/u.test(entry.id) || ids.has(entry.id)
      || !literal(entry.name) || !literals(entry.aliases) || !literals(entry.platforms, 8)
      || entry.caseSensitiveAliases !== undefined && (!literals(entry.caseSensitiveAliases)
        || !entry.caseSensitiveAliases.every(alias => (entry.aliases as string[]).includes(alias)))) fail();
    if (entry.guideTopics !== undefined) {
      if (!Array.isArray(entry.guideTopics) || entry.guideTopics.length > 8) fail();
      const headings = new Set<string>();
      for (const topic of entry.guideTopics) {
        if (!record(topic)) fail();
        allowedKeys(topic, ['heading', 'entities', 'actions']);
        if (!Array.isArray(topic.actions) || !topic.actions.length || topic.actions.length > 4) fail();
        for (const action of topic.actions) {
          if (!record(action)) fail();
          allowedKeys(action, ['verbs', 'objects', 'actors']);
          for (const alternatives of [action.verbs, action.objects]) {
            if (!literals(alternatives, 16) || !alternatives.length) fail();
            const identities = alternatives.map(normalizeGamingRegistryIdentity);
            if (identities.some(identity => !identity) || new Set(identities).size !== identities.length) fail();
          }
          if (action.actors !== undefined) {
            if (!literals(action.actors, 8) || !action.actors.length) fail();
            const identities = action.actors.map(normalizeGamingRegistryIdentity);
            if (identities.some(identity => !identity) || new Set(identities).size !== identities.length) fail();
          }
        }
        if (!literal(topic.heading, 80) || !literals(topic.entities, 4) || topic.entities.length < 2) fail();
        const heading = normalizeGamingRegistryIdentity(topic.heading);
        const entities = topic.entities.map(normalizeGamingRegistryIdentity);
        if (!heading || headings.has(heading) || entities.some(entity => !entity)
          || new Set(entities).size !== entities.length) fail();
        headings.add(heading);
      }
    }
    ids.add(entry.id);
    for (const name of [entry.id, entry.name, ...entry.aliases]) {
      const normalized = normalizeGamingRegistryIdentity(name);
      if (!normalized || aliases.has(normalized) && aliases.get(normalized) !== entry.id) fail();
      aliases.set(normalized, entry.id);
    }
    if (!Array.isArray(entry.related) || entry.related.length > 16 || !Array.isArray(entry.editions) || entry.editions.length > 16) fail();
    const editionIds = new Set<string>();
    const editionAliases = new Map<string, string>();
    for (const edition of entry.editions) {
      if (!record(edition)) fail();
      allowedKeys(edition, ['id', 'name', 'kind', 'aliases', 'platforms']);
      if (!literal(edition.id, 80) || !/^[a-z][a-z0-9-]*$/u.test(edition.id) || editionIds.has(edition.id)
        || !literal(edition.name) || !['base', 'edition', 'expansion', 'dlc', 'remaster'].includes(String(edition.kind))
        || !literals(edition.aliases) || !literals(edition.platforms, 8)) fail();
      editionIds.add(edition.id);
      for (const name of [edition.name, ...edition.aliases]) {
        const normalized = normalizeGamingRegistryIdentity(name);
        if (!normalized || editionAliases.has(normalized) && editionAliases.get(normalized) !== edition.id) fail();
        editionAliases.set(normalized, edition.id);
      }
    }
    if (entry.defaultEdition !== undefined && (!literal(entry.defaultEdition, 80) || !editionIds.has(entry.defaultEdition))) fail();
    if (!record(entry.provenance)) fail();
    allowedKeys(entry.provenance, ['reviewedAt', 'references']);
    if (!literal(entry.provenance.reviewedAt, 10) || !/^\d{4}-\d{2}-\d{2}$/u.test(entry.provenance.reviewedAt)
      || !Number.isFinite(Date.parse(entry.provenance.reviewedAt))
      || new Date(entry.provenance.reviewedAt).toISOString().slice(0, 10) !== entry.provenance.reviewedAt
      || !literals(entry.provenance.references, 8)
      || !entry.provenance.references.length) fail();
  }
  for (const entry of value.games) for (const relation of entry.related) {
    if (!record(relation)) fail();
    allowedKeys(relation, ['id', 'kind']);
    if (!literal(relation.id, 80) || !ids.has(relation.id) || relation.id === entry.id
      || !['sequel', 'related', 'remaster'].includes(String(relation.kind))) fail();
  }
  return freeze(structuredClone(value) as unknown as GamingGameRegistry);
}
export const GAMING_GAME_REGISTRY = validateGamingGameRegistry(GAMING_GAME_REGISTRY_DATA);

export function resolveGamingRegistryGame(value: string, registry = GAMING_GAME_REGISTRY): GamingRegistryGame | undefined {
  const normalized = normalizeGamingRegistryIdentity(value);
  return registry.games.find(entry => entry.id === normalized
    || [entry.name, ...entry.aliases].some(alias => normalizeGamingRegistryIdentity(alias) === normalized));
}
export function gamingRegistryLiteralPattern(value: string): string {
  return value.normalize('NFKC').split(/\s+/u).map(part => part.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')).join('[\\s-]+');
}
/** Longest titles win, including configured relatives; matching is recognition only. */
export function detectGamingRegistryAlias(value: string, leading = false, wholeNameOnly = false,
  registry = GAMING_GAME_REGISTRY): GamingRegistryGame | undefined {
  const subject = value.normalize('NFKC').trim();
  const matches = registry.games.flatMap(entry => [entry.name, ...entry.aliases].flatMap(alias => {
    const sensitive = entry.caseSensitiveAliases?.includes(alias);
    const pattern = new RegExp(`${leading ? '^' : '(?:^|[^\\p{L}\\p{N}])'}(${gamingRegistryLiteralPattern(alias)})${wholeNameOnly ? '$' : '(?=$|[^\\p{L}\\p{N}])'}`, sensitive ? 'u' : 'iu');
    const match = pattern.exec(subject);
    return match ? [{ entry, length: match[1].length, index: match.index }] : [];
  }));
  return matches.sort((left, right) => right.length - left.length || left.index - right.index)[0]?.entry;
}
export function normalizeGamingRegistryEdition(game: string, value?: string, registry = GAMING_GAME_REGISTRY): string | undefined {
  if (!value) return undefined;
  const identity = value.normalize('NFKC').trim().toLowerCase().replace(/\s+/gu, ' ');
  return resolveGamingRegistryGame(game, registry)?.editions.find(edition => [edition.name, ...edition.aliases]
    .some(alias => alias.normalize('NFKC').toLowerCase().replace(/\s+/gu, ' ') === identity))?.name;
}
export function gamingRegistryRecognizesEdition(game: string, value?: string, registry = GAMING_GAME_REGISTRY): boolean {
  return normalizeGamingRegistryEdition(game, value, registry) !== undefined;
}
export function gamingRegistryEditionKind(game: string, value?: string, registry = GAMING_GAME_REGISTRY): GamingRegistryEditionKind | undefined {
  const name = normalizeGamingRegistryEdition(game, value, registry);
  return name ? resolveGamingRegistryGame(game, registry)?.editions.find(edition => edition.name === name)?.kind : undefined;
}
export function gamingRegistryEditionChoices(game: string, registry = GAMING_GAME_REGISTRY): readonly string[] {
  return resolveGamingRegistryGame(game, registry)?.editions.filter(edition => edition.kind === 'edition').map(edition => edition.name) ?? [];
}
/** Every registered name of the game's editions, without the word "Edition" itself. */
export function gamingRegistryEditionNames(game: string, registry = GAMING_GAME_REGISTRY): readonly string[] {
  return [...new Set(resolveGamingRegistryGame(game, registry)?.editions.filter(edition => edition.kind === 'edition')
    .flatMap(edition => [edition.name, ...edition.aliases]).map(name => name.replace(/\s+edition$/iu, '')) ?? [])];
}
export function gamingRegistryExpansionNames(game?: string, registry = GAMING_GAME_REGISTRY): readonly string[] {
  return [...new Set((game ? [resolveGamingRegistryGame(game, registry)].filter((entry): entry is GamingRegistryGame => Boolean(entry))
    : registry.games).flatMap(entry => entry.editions.filter(edition => ['expansion', 'dlc'].includes(edition.kind))
      .flatMap(edition => [edition.name, ...edition.aliases])))];
}
/** Reviewed related titles and parent-relative names are recognition data only.
 * Callers must independently establish whether a mention owns a gameplay record. */
export function gamingRegistryRelatedScopeNames(game: string, registry = GAMING_GAME_REGISTRY): readonly string[] {
  const entry = resolveGamingRegistryGame(game, registry)
    ?? registry.games.find(candidate => gamingRegistrySourceGameMatchesRequest(game, candidate.name, registry));
  if (!entry) return [];
  const names = new Set<string>();
  for (const relation of entry.related) {
    const related = registry.games.find(candidate => candidate.id === relation.id);
    if (!related) continue;
    for (const title of [related.name, ...related.aliases]) {
      names.add(title);
      for (const parent of [entry.name, ...entry.aliases]) {
        const relative = new RegExp(`^${gamingRegistryLiteralPattern(parent)}[\\s:–—-]+(.+)$`, 'iu').exec(title)?.[1];
        if (relative) names.add(relative.trim());
      }
    }
  }
  return [...names];
}
export function gamingRegistrySourceGameMatchesRequest(sourceGame: string, requestGame: string,
  registry = GAMING_GAME_REGISTRY): boolean {
  const wanted = resolveGamingRegistryGame(requestGame, registry);
  const acquired = resolveGamingRegistryGame(sourceGame, registry);
  if (acquired && wanted) return acquired.id === wanted.id;
  if (normalizeGamingComparableIdentity(sourceGame) === normalizeGamingComparableIdentity(requestGame)) return true;
  if (!wanted) return false;
  const identity = normalizeGamingRegistryIdentity(sourceGame);
  return [wanted.name, ...wanted.aliases].some(name => wanted.editions.filter(edition => edition.kind === 'edition')
    .some(edition => [edition.name, ...edition.aliases].some(alias => identity === `${normalizeGamingRegistryIdentity(name)}-${normalizeGamingRegistryIdentity(alias)}`)));
}
const GENERIC_SCOPE_QUALIFIER = '(?:ii|iii|iv|\\d+|classic|remastered|remake|dlc|expansion)(?:-|$)';
const DISTINCT_SCOPE_QUALIFIER = new RegExp(`^${GENERIC_SCOPE_QUALIFIER}`, 'u');
const AMBIGUOUS_SCOPE_QUALIFIER = new RegExp(`^classic-(?:and|or)-(?!${GENERIC_SCOPE_QUALIFIER})\\p{L}`, 'u');
export function gamingRegistryDistinctScopeQualifier(game: string, suffix: string, registry = GAMING_GAME_REGISTRY): boolean {
  return DISTINCT_SCOPE_QUALIFIER.test(suffix) || registryOwnsScopeQualifier(game, suffix, registry);
}
/** "Classic" joined to a sibling modifier ("Classic and Expert Ventures") can name
 * a mode of the same game or a separate release, and the words prove neither.
 * Registry-owned names, sequel numerals and other release words stay explicit. */
export function gamingRegistryAmbiguousScopeQualifier(game: string, suffix: string, registry = GAMING_GAME_REGISTRY): boolean {
  return AMBIGUOUS_SCOPE_QUALIFIER.test(suffix) && !registryOwnsScopeQualifier(game, suffix, registry);
}
function registryOwnsScopeQualifier(game: string, suffix: string, registry: typeof GAMING_GAME_REGISTRY): boolean {
  const entry = resolveGamingRegistryGame(game, registry) ?? registry.games.find(candidate => gamingRegistrySourceGameMatchesRequest(game, candidate.name, registry));
  if (!entry) return false;
  const names = entry.editions.flatMap(edition => [edition.name, ...edition.aliases]);
  for (const relation of entry.related) {
    const related = registry.games.find(candidate => candidate.id === relation.id)!;
    for (const title of [related.name, ...related.aliases]) for (const parent of [entry.name, ...entry.aliases]) {
      const identity = normalizeGamingRegistryIdentity(title), prefix = `${normalizeGamingRegistryIdentity(parent)}-`;
      if (identity.startsWith(prefix)) names.push(identity.slice(prefix.length));
    }
  }
  return names.some(name => suffix === normalizeGamingRegistryIdentity(name) || suffix.startsWith(`${normalizeGamingRegistryIdentity(name)}-`));
}

export interface GamingRegistryEditionScope {
  status: 'none' | 'verified' | 'unverified' | 'conflict'; edition?: string; exclusive: boolean;
}
interface GamingRegistryEditionDocument {
  text: string;
  metadata?: { title?: string; headings?: string; applicabilityUnverified?: true };
  metrics?: { truncated?: boolean };
}
const APPLICABILITY_SCOPE_LIMITS = Object.freeze({ documentChars: 1_000_000, assertions: 1_024, contextChars: 512 });

/** Preserve assertion offsets. Whole quoted passages are references; quoted field
 * values and declared names retain their binding outside the quotation. */
export function gamingApplicabilityAssertionText(value: string, game?: string, registry = GAMING_GAME_REGISTRY): { text: string; complete: boolean } {
  let complete = value.length <= APPLICABILITY_SCOPE_LIMITS.documentChars;
  let quotes = 0;
  const entry = game ? resolveGamingRegistryGame(game, registry) : undefined;
  const parents = entry ? [entry.name, ...entry.aliases] : [];
  const parentPattern = parents.map(gamingRegistryLiteralPattern).join('|');
  const introducer = 'in(?: the game)?|this (?:guide|build|walkthrough|article|source|page|document) (?:covers|is (?:for|about))|requires?|only (?:works|is available) (?:in|on)';
  const declaredNamePrefix = new RegExp(`\\b(?:${introducer})\\s+(?:${parentPattern ? `(?:${parentPattern})[\\s:–—-]+` : '(?!)'})?$`, 'iu');
  const gameEditionPrefix = parentPattern ? new RegExp(`\\bgame\\s*:\\s*(?:${parentPattern})[\\s:–—-]+$`, 'iu') : undefined;
  const editions = entry?.editions.flatMap(edition => [edition.name, ...edition.aliases]) ?? [];
  const declaredNames = new Set([...parents, ...editions, ...parents.flatMap(parent => editions.map(edition => `${parent} ${edition}`))]
    .map(normalizeGamingRegistryIdentity));
  const bounded = value.slice(0, APPLICABILITY_SCOPE_LIMITS.documentChars);
  const text = bounded.replace(/"[^"]*"|“[^”]*”|`[^`]*`|(?:^|\s)'(?:[^']|(?<=\w)'(?=\w))*'|‘[^’]*’/gu, (quote, offset: number) => {
    if (++quotes > APPLICABILITY_SCOPE_LIMITS.assertions) { complete = false; return ' '.repeat(quote.length); }
    const name = quote.replace(/^[\s"“`'‘]+|[\s"”`'’]+$/gu, '');
    const start = offset + (quote.match(/^\s*/u)?.[0].length ?? 0);
    const prefix = bounded.slice(Math.max(0, start - APPLICABILITY_SCOPE_LIMITS.contextChars), start);
    const fieldValue = /\b(?:game|edition|platforms?|regions?|patch|build|season|current (?:patch|build|season)|published at|source updated at|effective (?:from|until)|baseline valid for (?:patches|builds)|supersedes (?:patches|builds)|mechanic)\s*:\s*$/iu.test(prefix);
    const declaredName = declaredNamePrefix.test(prefix) || Boolean(gameEditionPrefix?.test(prefix))
      || /^[ -]only\b/iu.test(bounded.slice(offset + quote.length, offset + quote.length + APPLICABILITY_SCOPE_LIMITS.contextChars));
    if (start > APPLICABILITY_SCOPE_LIMITS.contextChars && /^\s*$/u.test(prefix)
      || (fieldValue || declaredName) && name.length > APPLICABILITY_SCOPE_LIMITS.contextChars) complete = false;
    return (fieldValue || declaredName && declaredNames.has(normalizeGamingRegistryIdentity(name)))
      && name.length <= APPLICABILITY_SCOPE_LIMITS.contextChars && !/[\r\n;|!?]/u.test(name)
      ? quote.replace(/^[\s"“`'‘]+|[\s"”`'’]+$/gu, boundary => ' '.repeat(boundary.length)) : ' '.repeat(quote.length);
  });
  // Complete quotations were masked or had their exact declared-name boundary
  // removed above. A remaining standalone quote in explicit scope leaves its
  // edition boundary uninspectable; it cannot preserve earlier proof.
  const scopeStart = new RegExp(`\\b(?:${introducer})\\s+|\\b(?:game|edition|platforms?|regions?|patch|build|season)\\s*:\\s*${parentPattern ? `|(?:^|[^\\p{L}\\p{N}])(?:${parentPattern})[\\s:–—-]+` : ''}`, 'giu');
  let inspected = 0;
  for (const match of text.matchAll(scopeStart)) {
    if (++inspected > APPLICABILITY_SCOPE_LIMITS.assertions) { complete = false; break; }
    const context = gamingApplicabilityAssertionContext(text, match.index);
    if (!context.complete) { complete = false; continue; }
    if (context.reference) continue;
    const start = match.index + match[0].length;
    const window = text.slice(start, start + APPLICABILITY_SCOPE_LIMITS.contextChars);
    const boundary = /[.!?;,\r\n]/u.exec(window)?.index;
    // A plural proper owner in ordinary prose can precede a lowercase object.
    // Inspect quotations without changing source text or explicit declarations.
    const quotationScope = `${match[0]}${window.slice(0, boundary)}`.replace(
      /(\b[Ii]n\s+(?:\p{Lu}[\p{L}\p{N}-]*\s+){1,5}\p{Lu}[\p{L}\p{N}-]*[sS])['’](?=\s+\p{Ll})/gu, '$1 ');
    if (/["“”`]|(?<![\p{L}\p{N}])['‘’]|['‘’](?![\p{L}\p{N}])/u.test(quotationScope)) complete = false;
  }
  return { text, complete };
}

/** Closed local qualifiers prevent references from becoming applicability assertions.
 * Explicit comparison frames require a complete sentence inside the existing scan
 * bound; an unfinished comparison cannot hide conflicting edition evidence. */
export function gamingApplicabilityAssertionContext(text: string, index: number): { reference: boolean; complete: boolean } {
  const before = text.slice(Math.max(0, index - APPLICABILITY_SCOPE_LIMITS.contextChars), index);
  const prefix = before.slice(Math.max(...['.', '!', '?', ';', ',', '\n'].map(boundary => before.lastIndexOf(boundary))) + 1);
  const following = text.slice(index, index + APPLICABILITY_SCOPE_LIMITS.contextChars + 1);
  const comparison = /^in(?:\s+the\s+game)?\s+/iu.test(following)
    && /(?:^|[.!?;\n])\s*(?:for|by)\s+comparison\s*[,:]\s*$/iu.test(before);
  // Retain one lookahead character so the scan edge cannot manufacture the
  // boundary after punctuation in a longer, unfinished comparison.
  const comparisonEnd = /[.!?](?=\s|$)/u.exec(following);
  const completeComparison = !comparison || Boolean(comparisonEnd && comparisonEnd.index < APPLICABILITY_SCOPE_LIMITS.contextChars);
  return { complete: (index <= APPLICABILITY_SCOPE_LIMITS.contextChars || !/^\s*$/u.test(before)) && completeComparison,
    reference: comparison && completeComparison
      || /\b(?:unlike|compared(?:\s+(?:to|with))?|comparison(?:\s+(?:to|with))?|contrast(?:\s+(?:to|with))?|similar(?:ly)?|rather\s+than|instead\s+of|as(?:\s+is\s+the\s+case)?|like)\s*$/iu.test(prefix)
      || /\b(?:not(?:\s+(?:apply|applicable|valid|available|supported|used|found|present|exist|included|be|for|require|requires)){0,4}|(?:doesn|isn|aren|don|didn)['’]?t(?:\s+(?:apply|exist|work|require))?|without|except|excluding|unavailable|unsupported)\s*$/iu.test(prefix) };
}

/** A leading article subject can attest its own expansion membership in acquired prose. */
function readGamingRegistryExpansionScope(document: GamingRegistryEditionDocument,
  entry: GamingRegistryGame, registry: GamingGameRegistry): GamingRegistryEditionScope {
  const names = gamingRegistryExpansionNames(entry.name, registry);
  const heading = document.metadata?.headings?.split(/\s+\|\s+/u, 1)[0]?.trim();
  if (!names.length || !literal(heading)) return { status: 'none', exclusive: false };
  const editionFor = (value: string): string | undefined => {
    const identity = normalizeGamingRegistryIdentity(value);
    return entry.editions.find(edition => [edition.name, ...edition.aliases]
      .some(name => normalizeGamingRegistryIdentity(name) === identity))?.name;
  };
  const subject = gamingRegistryLiteralPattern(heading);
  const parent = [entry.name, ...entry.aliases].map(gamingRegistryLiteralPattern).join('|');
  const expansions = names.map(gamingRegistryLiteralPattern).join('|');
  const scope = gamingApplicabilityAssertionText(document.text, entry.name, registry);
  // Bind “it” to the repeated acquired heading and the independently named parent.
  // Bound both sentences, including the end of the claim, before granting scope.
  const subjectInGame = String.raw`^${subject}\s+(?:the\s+)?${subject}\s+is\s+(?:a|an|the)\s+[^.!?;,|]{1,100}?\s+in\s+(?:${parent})\.`;
  const closeStatement = String.raw`(?:,\s+(?:found|obtained|acquired)\s+in\s+[^.!?;,|]{1,100})?\.(?=\s|$)`;
  const membership = String.raw`\s+it\s+is\s+part\s+of\s+(${expansions})${closeStatement}`;
  const limit = APPLICABILITY_SCOPE_LIMITS.contextChars;
  const lead = scope.text.slice(0, limit + 1);
  const body = lead.trimStart();
  const match = new RegExp(subjectInGame + membership, 'iu').exec(body);
  const end = lead.length - body.length + (match?.[0].length ?? 0);
  if (!match || end > limit)
    return { status: 'none', exclusive: false };
  const edition = editionFor(match[1]);
  if (!scope.complete || !edition || document.metrics?.truncated || document.metadata?.applicabilityUnverified)
    return { status: 'unverified', exclusive: false };
  const scopes = entry.editions.flatMap(item => [item.name, ...item.aliases]).map(gamingRegistryLiteralPattern).join('|');
  const correctivePrefix = String.raw`(?:(?:however\s*,|(?:correction|note)\s*:)\s*)?`;
  // Recognize an unfinished membership assertion without inferring its edition.
  const sentenceEnd = String.raw`(?=\s*(?:[.!?](?=\s|$)|$))`;
  const partOf = String.raw`part(?:\s+of\b|${sentenceEnd})`;
  const negativeBe = String.raw`(?:(?:is|was)\s+(?:not|never)|is\s+no\s+longer|(?:isn|wasn)['’]t|has\s+(?:not|never)\s+been|hasn['’]t\s+been)`;
  const negativeBelong = String.raw`(?:(?:does|did)\s+not|(?:doesn|didn)['’]t)\s+belong`;
  const negativeBelonged = String.raw`(?:(?:has\s+)?never|has\s+not|hasn['’]t)\s+belonged`;
  const exclusion = String.raw`${negativeBe}\s+(?:(?:a\s+)?${partOf}|included(?:\s+in\b|${sentenceEnd}))|(?:${negativeBelong}|${negativeBelonged})(?:\s+to\b|${sentenceEnd})`;
  const assertions = new RegExp(String.raw`(?:^|[.!?]\s+)${correctivePrefix}(it|(?:the\s+)?${subject})\s+(?:(?<negative>${exclusion})|is\s+${partOf})`, 'giu');
  const assertedEdition = new RegExp(String.raw`^\s+(?:the\s+)?(${scopes})${closeStatement}`, 'iu');
  const localSubject = new RegExp(String.raw`(?:^|[.!?]\s+)(?:the\s+)?([^.!?;,|]{1,120}?)\s+is\s+(?:a|an|the)\s+([^.!?;,|]{1,100}?)\s+in\s+(?:${parent})\s*$`, 'iu');
  // Only the lead can establish scope. Later acquired statements can invalidate it.
  const trailing = scope.text.slice(end - 1);
  const acquiredTrailing = document.text.slice(end - 1);
  const articleSubject = normalizeGamingRegistryIdentity(heading);
  let inspected = 0;
  let uncertain = false;
  for (const assertion of trailing.matchAll(assertions)) {
    if (++inspected > APPLICABILITY_SCOPE_LIMITS.assertions) return { status: 'unverified', exclusive: false };
    const valueStart = assertion.index + assertion[0].length;
    const value = assertedEdition.exec(trailing.slice(valueStart, valueStart + limit + 1));
    const asserted = value && value[0].length <= limit ? editionFor(value[1]) : undefined;
    const affirmative = assertion.groups?.negative === undefined;
    if (asserted && (asserted === edition) === affirmative) continue;

    // Masked references and the scan boundary cannot establish pronoun ownership.
    if (assertion[1].toLowerCase() === 'it') {
      if (assertion[0].length > limit || acquiredTrailing.slice(assertion.index, valueStart) !== assertion[0]) {
        uncertain = true;
        continue;
      }
      if (assertion.index > 0) {
        const start = Math.max(0, assertion.index - limit);
        const owner = localSubject.exec(trailing.slice(start, assertion.index));
        const name = owner?.[1].trim();
        if (!owner || !name || start > 0 && owner.index === 0
          || owner[0] !== acquiredTrailing.slice(start + owner.index, assertion.index)
          || !/^\p{Lu}/u.test(name) || /^(?:a|an|it|this|that|one|another|other|either|neither|both|some|former|latter)\b|\b(?:and|or)\b/iu.test(name)
          || /\b(?:and|or|of|with|like|unlike|than|from|compared)\b/iu.test(owner[2])) {
          uncertain = true;
          continue;
        }
        if (normalizeGamingRegistryIdentity(name) !== articleSubject) continue;
      }
    }
    if (asserted) return { status: 'conflict', exclusive: false };
    uncertain = true;
  }
  return uncertain ? { status: 'unverified', exclusive: false } : { status: 'verified', edition, exclusive: false };
}

/** Acquired source assertions only. References, titles and requests cannot choose the player's edition. */
export function readGamingRegistryEditionScope(document: GamingRegistryEditionDocument,
  game: string, registry = GAMING_GAME_REGISTRY): GamingRegistryEditionScope {
  const entry = resolveGamingRegistryGame(game, registry);
  if (!entry) return { status: 'none', exclusive: false };
  const editions = entry.editions.filter(edition => edition.kind === 'edition');
  if (!editions.length) return readGamingRegistryExpansionScope(document, entry, registry);
  const gamePattern = [entry.name, ...entry.aliases].map(gamingRegistryLiteralPattern).join('|');
  const editionPattern = editions.flatMap(edition => [edition.name, ...edition.aliases]).sort((a, b) => b.length - a.length)
    .map(gamingRegistryLiteralPattern).join('|');
  const normalize = (value: string) => (normalizeGamingRegistryEdition(game, value, registry)
    ?? normalizeGamingRegistryEdition(game, value.replace(/-/gu, ' '), registry))!;
  const metadata = [document.metadata?.title, document.metadata?.headings].flatMap(value => {
    const match = new RegExp(`^(?:${gamePattern})[\\s:–—-]+(${editionPattern})(?=$|[\\s:.,;!?-])`, 'iu').exec(value?.trim() ?? '');
    return match ? [normalize(match[1])] : [];
  });
  const scope = gamingApplicabilityAssertionText(document.text, game, registry);
  const text = scope.text.slice(0, 32_000), assertions: string[] = [], declared: string[] = [];
  const unquoted = text;
  for (const match of unquoted.matchAll(new RegExp(`\\b(?:in(?: the game)?|this (?:guide|build|walkthrough) (?:covers|is for))\\s+(?:${gamePattern})[\\s:–—-]+(${editionPattern})(?=$|[^\\p{L}\\p{N}])`, 'giu'))) {
    const local = gamingApplicabilityAssertionContext(unquoted, match.index);
    if (!local.complete) { scope.complete = false; continue; }
    if (local.reference) continue;
    const before = unquoted.slice(0, match.index).split(/[.!?;,\n]/u).at(-1) ?? '';
    if (/\b(?:unlike|compared(?:\s+to)?|comparison(?:\s+with)?|contrast(?:\s+to)?|similar(?:ly)?|rather\s+than|instead\s+of|as(?:\s+is\s+the\s+case)?|like)\s*$/iu.test(before)
      || /\b(?:not(?:\s+(?:apply|applicable|valid|available|supported|used|found|present|exist|included|be|for)){0,4}|(?:doesn|isn|aren|don|didn)['’]?t(?:\s+(?:apply|exist|work))?|without|except|excluding|unavailable|unsupported)\s*$/iu.test(before)) continue;
    assertions.push(normalize(match[1]));
  }
  for (const match of text.matchAll(new RegExp(`\\b(?:edition\\s*:\\s*|game\\s*:\\s*(?:${gamePattern})[\\s:–—-]+)(${editionPattern})(?=\\s*[.;|\\n]|$)`, 'giu'))) {
    const local = gamingApplicabilityAssertionContext(text, match.index);
    if (!local.complete) { scope.complete = false; continue; }
    if (local.reference) continue;
    declared.push(normalize(match[1])); assertions.push(normalize(match[1]));
  }
  let exclusive = false;
  const scopeText = [document.metadata?.title, document.metadata?.headings, text].filter(Boolean).join('\n');
  for (const match of scopeText.matchAll(new RegExp(`\\b(${editionPattern})[ -]only\\b|\\b(?:requires?|only (?:works|is available) (?:in|on))\\s+(?:(?:${gamePattern})[\\s:–—-]+)?(${editionPattern})(?=$|[^\\p{L}\\p{N}])`, 'giu'))) {
    const local = gamingApplicabilityAssertionContext(scopeText, match.index);
    if (!local.complete) { scope.complete = false; continue; }
    if (local.reference) continue;
    if (/\b(?:not|never|without|isn['’]?t|doesn['’]?t|aren['’]?t|don['’]?t)\s*$/iu.test(scopeText.slice(Math.max(0, match.index - 32), match.index))) continue;
    assertions.push(normalize(match[1] ?? match[2])); exclusive = true;
  }
  const unspecifiedEdition = [...text.matchAll(/\bedition\s*:\s*([^.;|\n]{1,120})(?=\s*[.;|\n]|$)/giu)]
    .some(match => !gamingApplicabilityAssertionContext(text, match.index).reference && !normalizeGamingRegistryEdition(game, match[1], registry));
  const choices = [...new Set(assertions)], titleEditions = [...new Set(metadata)];
  if (new Set(declared).size > 1 || declared.length && choices.some(value => value !== declared[0])
    || choices.length === 1 && titleEditions.some(value => value !== choices[0])) return { status: 'conflict', exclusive };
  // Full-source assertions can contradict bounded proof, but cannot supply new
  // positive edition proof beyond the existing acquired metadata window.
  const fullAssertions: string[] = [], fullDeclared: string[] = [];
  let inspected = 0, complete = scope.complete;
  const collect = (pattern: RegExp, declarations = false, exclusivity = false) => {
    for (const match of scope.text.matchAll(pattern)) {
      if (++inspected > APPLICABILITY_SCOPE_LIMITS.assertions) { complete = false; break; }
      const context = gamingApplicabilityAssertionContext(scope.text, match.index);
      if (!context.complete) { complete = false; continue; }
      if (context.reference) continue;
      const edition = normalize(match[1] ?? match[2]);
      fullAssertions.push(edition);
      if (declarations) fullDeclared.push(edition);
      if (exclusivity) exclusive = true;
    }
  };
  collect(new RegExp(`\\b(?:in(?: the game)?|this (?:guide|build|walkthrough|article|source|page|document) (?:covers|is (?:for|about)))\\s+(?:${gamePattern})[\\s:–—-]+(${editionPattern})(?=$|[^\\p{L}\\p{N}])`, 'giu'));
  collect(new RegExp(`\\b(?:edition\\s*:\\s*|game\\s*:\\s*(?:${gamePattern})[\\s:–—-]+)(${editionPattern})(?=\\s*[.;|\\n]|$)`, 'giu'), true);
  collect(new RegExp(`\\b(${editionPattern})[ -]only\\b|\\b(?:requires?|only (?:works|is available) (?:in|on))\\s+(?:(?:${gamePattern})[\\s:–—-]+)?(${editionPattern})(?=$|[^\\p{L}\\p{N}])`, 'giu'), false, true);
  const fullChoices = [...new Set(fullAssertions)];
  if (new Set(fullDeclared).size > 1 || declared.length && fullChoices.some(value => value !== declared[0])
    || fullDeclared.length && fullChoices.some(value => value !== fullDeclared[0])
    || fullChoices.length === 1 && titleEditions.some(value => value !== fullChoices[0])) return { status: 'conflict', exclusive };
  let fullUnspecifiedEdition = false, inspectedLabels = 0;
  for (const match of scope.text.matchAll(/\bedition\s*:\s*/giu)) {
    if (++inspectedLabels > APPLICABILITY_SCOPE_LIMITS.assertions) { complete = false; break; }
    const context = gamingApplicabilityAssertionContext(scope.text, match.index);
    if (!context.complete) { complete = false; continue; }
    if (context.reference) continue;
    const start = match.index + match[0].length;
    const window = scope.text.slice(start, start + 121);
    const boundary = /[.;|\n]/u.exec(window)?.index;
    if (boundary === undefined && start + window.length < scope.text.length) { complete = false; continue; }
    if (!normalizeGamingRegistryEdition(game, window.slice(0, boundary).trim(), registry)) fullUnspecifiedEdition = true;
  }
  if (!complete || unspecifiedEdition || fullUnspecifiedEdition || choices.length > 1 || fullChoices.length > 1
    || titleEditions.length > 1 || !choices.length && fullChoices.length) return { status: 'unverified', exclusive };
  exclusive ||= new RegExp(`\\b(?:unlike|differs? from|different from)\\b[^.!?\\n]{0,80}\\b(?:${editionPattern})(?=$|[^\\p{L}\\p{N}])`, 'iu').test(text);
  return choices.length === 1 ? { status: 'verified', edition: choices[0], exclusive }
    : { status: titleEditions.length ? 'unverified' : 'none', exclusive };
}
