import { detectGamingRegistryAlias, gamingRegistrySourceGameMatchesRequest, gamingRegistryDistinctScopeQualifier, gamingApplicabilityAssertionText, gamingRegistryEditionNames, gamingRegistryRecognizesEdition,
  gamingRegistryLiteralPattern, normalizeGamingComparableIdentity, normalizeGamingRegistryEdition, readGamingRegistryEditionScope, resolveGamingRegistryGame } from './gamingGameRegistry.js';
import { isGamingAcquiredTopicTitle } from '@services/gamingGameDetection.js';

export type GamingIdentityResolutionState = 'IDENTITY_VERIFIED' | 'IDENTITY_UNVERIFIED'
  | 'IDENTITY_CONFLICT' | 'INSUFFICIENT_EVIDENCE';

/** The mark of a measure (6" thick) and the apostrophe of a possessive (the giants’ land) open and close no quotation. Marks that no rule takes for a
 * quotation stand in their place, so that every offset stays the same. Whole quotations are left as they are. */
export function withoutLooseQuoteMarks(text: string): string {
  return text.replace(/(?<=\d)["”]|(?<=\p{L})['’](?![\p{L}\p{N}])|"[^"]*"|“[^”]*”|`[^`]*`|(?:^|\s)'(?:[^']|(?<=\w)'(?=\w))*'|‘[^’]*’/gu,
    mark => mark.length > 1 ? mark : /["”]/u.test(mark) ? '\u2033' : '\u02BC');
}

/** Internal decimal/title punctuation is not a completed scope boundary. */
export const GAMING_ACQUIRED_SCOPE_BOUNDARY = /[,;!?\n]|\.(?=\s|$)/u;

/** Closed lowercase game surfaces are locations; title-like continuations remain inspectable. */
export function isGamingAcquiredGameSurface(value: string): boolean {
  return /^(?:shop|world|menu)(?:$|\s+(?:in|on|at|near|inside|outside|to|for)\b)/u.test(value);
}

/** The acquired title already names this game. A relative or prepositional
 * adjunct after the same name in the body is then the rest of its sentence
 * ("in Stardew Valley at the Fish Shop"), not a longer unfamiliar title. A
 * capitalised or finite continuation keeps its ambiguity. */
export function gamingTitledGameBeforeAdjunct(value: string, titledNames: readonly string[]): string | undefined {
  for (const name of titledNames) {
    const named = new RegExp(`^${gamingRegistryLiteralPattern(name)}(?=\\s)`, 'iu').exec(value)?.[0];
    if (named && /^\s+(?:at|by|for|from|near|on|with|that|which|where|when)\s+[\p{Ll}\d]/u.test(value.slice(named.length))) return named;
  }
}

/** A prepositional scope ends before its independent gameplay subject/predicate.
 * Without a nominal prefix, "in the game" refers to the established article game;
 * the following player instructions are not a newly named title. Keep case and
 * complete nominal suffixes so titles such as "Minecraft Has Fallen" stay intact. */
export function gamingAcquiredNominalScope(value: string, commaDelimited = false, namedGameScope = false,
  precedingClause = ''): string | undefined {
  // Lowercase game surfaces are ordinary locations, not independently named
  // titles. Keep capitalized names and unfamiliar nominal continuations binding.
  if (namedGameScope && isGamingAcquiredGameSurface(value)) return '';
  // Registry recognition protects a complete leading name regardless of case;
  // lowercasing a wrong game must not turn it into an ordinary sentence subject.
  const known = detectGamingRegistryAlias(value, true);
  const nameEnd = known ? Math.max(0, ...[known.name, ...known.aliases].map(name =>
    new RegExp(`^${gamingRegistryLiteralPattern(name)}(?=$|[^\\p{L}\\p{N}])`, 'iu').exec(value)?.[0].length ?? 0)) : 0;
  const continuationText = value.slice(nameEnd);
  // An unregistered multiword possessor can own an ordinary location too.
  // This is only a scope boundary; the source still needs independent game proof.
  const nominalPossessor = !known && !namedGameScope
    ? /^((?:\p{Lu}[\p{L}\p{N}-]*\s+){1,5}\p{Lu}[\p{L}\p{N}-]*)(?:['’]s|(?<=s)['’])\s+(?=\p{Ll})/u.exec(value) : null;
  if (nominalPossessor) {
    const owned = value.slice(nominalPossessor[0].length);
    return gamingRegistryDistinctScopeQualifier(nominalPossessor[1], normalizeGamingComparableIdentity(owned))
      ? `${nominalPossessor[1]} ${owned}` : nominalPossessor[1];
  }
  if (known && !namedGameScope) {
    const name = value.slice(0, nameEnd);
    const possessive = /^['’]s\s+/iu.exec(continuationText)
      ?? (/s$/iu.test(name) ? /^['’]\s+/u.exec(continuationText) : null);
    if (possessive) {
      const owned = continuationText.slice(possessive[0].length);
      // Possession describes the named game's world. Keep explicit edition or
      // related-game qualifiers inspectable rather than reducing them to a parent.
      return gamingRegistryDistinctScopeQualifier(known.name, normalizeGamingComparableIdentity(owned)) || /^\p{Lu}/u.test(owned)
        ? `${name} ${owned}` : name;
    }
    // A dash before an independent lowercase clause is punctuation. An explicit
    // game declaration or a title-shaped subtitle retains its complete name.
    const aside = /^(?:--|[–—])\s*/u.exec(continuationText);
    if (aside && !gamingRegistryDistinctScopeQualifier(known.name, normalizeGamingComparableIdentity(continuationText.slice(aside[0].length)))
      && /^(?:\p{Ll}[\p{L}'’-]*\s+){1,3}(?:is|are|has|have|can|will|must|should)\b/u.test(continuationText.slice(aside[0].length))) return name;
  }
  // A degree complement describes timing in the established game, not a title.
  if (!known && namedGameScope && !commaDelimited && /\b(?:enough|so)\s*$/u.test(precedingClause)
    && /^that there (?:is|are)\b/u.test(value) && !detectGamingRegistryAlias(value)) return '';
  // A pronoun-shaped title can also be a complete sentence. A comma closes
  // the acquired nominal scope regardless of capitalization; without that
  // boundary, keep its title/predicate ambiguity explicit rather than dropping it.
  if (!known && namedGameScope && /^(?:it|we|they|he|she)\s+/iu.test(value)
    && (commaDelimited || !/^\S+\s+(?:must|should)\b/iu.test(value)))
    return commaDelimited ? value : undefined;
  const personClause = /(?:^|\s)(?:(?:you|we|they|he|she|it|(?:new\s+|experienced\s+)?players|characters|your\s+character|the\s+player)(?:['’](?:re|ve|ll|d|s))?\s+\p{Ll}[\p{L}'’]*\b|there\s+(?:are|is)\b)/iu.exec(continuationText);
  // An independent player clause ends the preceding name, even if its words
  // could also match the broad lowercase gameplay-subject heuristic below.
  if (personClause && personClause.index > 0)
    return value.slice(0, nameEnd + personClause.index).trim();
  if (personClause?.index === 0) return value.slice(0, nameEnd).trim();
  // Embedded "in the game" can end before a purpose or means adjunct.
  // Keep independent player clauses, comma-delimited names, recognized games,
  // sentence-initial names and capitalized introductory prepositions under normal inspection.
  // These grammatical frames supply no positive identity or applicability proof.
  if (!known && namedGameScope && !commaDelimited && precedingClause.trim() && !detectGamingRegistryAlias(value)) {
    const purpose = /^for both (?:[\p{L}\p{N}][\p{L}\p{N}'’-]* ){0,7}[\p{L}\p{N}][\p{L}\p{N}'’-]* and (?:[\p{L}\p{N}][\p{L}\p{N}'’-]* ){0,7}[\p{L}\p{N}][\p{L}\p{N}'’-]*$/u;
    const means = /^by \p{Ll}[\p{L}'’-]{0,30}ing (?:(?:the|an?|your|our|their|his|her|its|this|that|these|those|one|two|three|four|five|six|seven|eight|nine|ten|some|several|many|more|enough|all|any)\b|\d+\b|\p{L}[\p{L}'’-]{0,50}['’]s\s+\p{L})/u;
    if (purpose.test(value) || means.test(value)) return '';
  }
  // Multiword unfamiliar names followed directly by a finite predicate have
  // no independent subject boundary. Do not infer a different scope from case.
  if (!known && namedGameScope && /^(?!(?:the|your|our|their)\b)(?:\p{L}[\p{L}'’]*\s+){2,}(?:is|are|has|have|can|could|may|might|must|should|will|would|starts?|begins?|rewards?|requires?|offers?|contains?)\b/iu.test(value))
    return commaDelimited ? value : undefined;
  // An unfamiliar noun after a recognized family name may be its subtitle.
  // Only an independent person/existential clause can terminate that name.
  // A lowercase interface noun followed by a player-purpose clause belongs to
  // the game ("game console to inspect your party"), rather than naming it.
  const nominalClause = !known ? /(?:^|\s)(?:(?:\p{Lu}[\p{L}'’]*\s+){1,3}(?:can|could|may|might|must|should|will|would)\s+\p{Ll}[\p{L}'’]*\b|(?:(?:the|your|our|their)\s+)?(?:\p{Ll}[\p{L}'’]*\s+){1,3}(?:is|are|has|have|can|will|starts?|begins?|rewards?|requires?|offers?|contains?)\b|(?:console|menu|chat|interface)\s+to\s+\p{Ll}[\p{L}'’]*\s+(?:your|our|their)\b)/u.exec(continuationText) : null;
  const continuation = personClause && nominalClause ? (personClause.index < nominalClause.index ? personClause : nominalClause) : personClause ?? nominalClause;
  return continuation ? value.slice(0, nameEnd + continuation.index).trim() : value;
}

/** Recognition never proves identity. Ordinary words and undeclared acronyms
 * need explicit acquired game context, even when they equal the request. */
export function gamingIdentityNeedsExplicitContext(value: string): boolean {
  if (detectGamingRegistryAlias(value, true, true)) return false;
  const entry = resolveGamingRegistryGame(value);
  if (entry && normalizeGamingComparableIdentity(value) === normalizeGamingComparableIdentity(entry.name)) return false;
  return isGamingAcquiredTopicTitle(value) || !/[\s:–—-]/u.test(value.trim()) || /^[\p{Lu}\d]{2,8}$/u.test(value.trim());
}

/** Compare an already acquired declarative subject, never a URL or player label. */
export function resolveGamingAcquiredIdentity(input: {
  sourceGame: string; requestedGame: string; explicitGameContext?: boolean;
}): GamingIdentityResolutionState {
  if (!input.sourceGame.trim() || !input.requestedGame.trim()) return 'INSUFFICIENT_EVIDENCE';
  if (input.sourceGame.length > 160 || input.requestedGame.length > 120) return 'IDENTITY_UNVERIFIED';
  if (!gamingRegistrySourceGameMatchesRequest(input.sourceGame, input.requestedGame)) return 'IDENTITY_CONFLICT';
  if (!input.explicitGameContext && (gamingIdentityNeedsExplicitContext(input.sourceGame)
    || gamingIdentityNeedsExplicitContext(input.requestedGame))) return 'IDENTITY_UNVERIFIED';
  return 'IDENTITY_VERIFIED';
}

/** A first acquired prose sentence can identify a wiki's game without supplying
 * gameplay facts. The caller must remove only its parser-owned primary heading
 * and mask quotations first; later descriptions and comparison frames are not
 * promoted to document-wide identity. Complete names retain edition qualifiers. */
export function readGamingPrimaryGameDefinition(unquotedProse: string): string | undefined {
  const match = /^\s*(?:the\s+game\s+)?((?:[^.!?;,\n]|(?<=\d)\.(?=\d)){1,120}?)\s+is\s+an?\s+(?:[\p{L}][\p{L}'’-]{0,31}\s+){1,8}game(?!\s+(?:update|patch|version)\b)(?=\s|[.!?;,]|$)/iu.exec(unquotedProse);
  const subject = match?.[1].trim();
  const sentence = unquotedProse.slice(0, 513).split(/[!?;\n]|\.(?=\s|$)/u, 1)[0];
  if (sentence.length > 512 || /\b(?:not|never|no|only|merely|solely|just|request(?:s|ed)?|asked|reader|quot(?:ed|ation)|comparison|reference)\b/iu.test(sentence)) return undefined;
  return subject && !/^(?:this|that|it|they|these|those)(?:\s+game)?$/iu.test(subject)
    && !/^(?:unlike|compared|comparison|contrast|rather\s+than|instead\s+of|like|not|recommended|related|read\s+next)\b/iu.test(subject)
    ? subject : undefined;
}

export function readGamingAuthoredReleasePreview(text: string): RegExpExecArray | null {
  return /^\s*this\s+([^()\r\n]{1,120}?)\s+(?:\(([^()\r\n]{1,40})\)\s+)?(?:guide|article|walkthrough)\s+is a preview (?:of|for)\s+(?:game update|update|patch|version)\s+\d{1,4}(?:\.\d{1,4}){1,3}(?=\.(?:\s|$)|[!;,\s]|$)/iu.exec(text);
}

/** A full game name owning an affirmative sentence is separate acquired prose.
 * Negated, requested, compared and whole-quoted mentions never match this form. */
export function hasGamingAffirmativeIdentityProse(unquotedText: string, game: string, explicitGameDeclared = false): boolean {
  if (gamingIdentityNeedsExplicitContext(game)) return false;
  const entry = resolveGamingRegistryGame(game);
  const names = [game, ...(entry ? [entry.name, ...entry.aliases] : [])];
  return names.some(name => {
    const title = gamingRegistryLiteralPattern(name);
    const affirmativePredicate = '(?!(?:not|never|no|nothing|neither)\\b)(?!(?:only|merely|solely|just)\\s+(?:(?:as|in)\\s+)?(?:a\\s+)?(?:comparison|reference|quote|quotation|request)\\b)';
    return new RegExp(`(?:^|[.!?;\\n])\\s*${title}\\s+(?:has|uses|offers|features|releases|starts|begins|requires|supports|includes)\\s+${affirmativePredicate}[^.!?;\\n\\s]`, 'iu').test(unquotedText)
      || new RegExp(`(?:^|[.!?;\\n])\\s*${title}\\s+is\\s+(?:played\\s+(?:with|by|on|in)|set\\s+in|built\\s+around|focused\\s+on)\\s+${affirmativePredicate}[^.!?;\\n\\s]`, 'iu').test(unquotedText)
      || new RegExp(`(?:^|[.!?;\\n])\\s*this\\s+${title}\\s+(?:guide|article|build|walkthrough|source|page|document)\\s+(?:is\\s+(?:for|about)|covers|explains|describes|shows|documents|provides)\\b`, 'iu').test(unquotedText)
      || new RegExp(`(?:^|[.!?;\\n])\\s*this\\s+(?:guide|article|walkthrough)\\s+(?:explains|describes|documents|provides)\\s+(?![^.!?;\\n]{0,120}\\b(?:not|never|without|unlike|compared?)\\b)[^.!?;\\n]{0,120}?\\bin\\s+${title}(?=\\s+and\\s+(?:gives|provides|explains|describes)\\b|[,;.!?]|$)`, 'iu').test(unquotedText)
      || explicitGameDeclared && (new RegExp(`(?:^|[.!?;\\n])\\s*the\\s+${title}\\s+[\\p{L}\\p{N}'’ -]{1,64}\\s+(?:use|provide|require|support|offer|feature|include)\\b`, 'iu').test(unquotedText)
        || new RegExp(`(?:^|[.!?;\\n])\\s*in\\s+(?:early|late|mid(?:[\\s-]+game)?)\\s+${title}\\s*,`, 'iu').test(unquotedText));
  });
}

const GAMEPLAY_OWNERSHIP_START = /^(?:creating|starting|building|playing|completing|choosing|equipping|unlocking|using)\s+(?:an?|the|your)\s+/iu;
const GAMEPLAY_OWNERSHIP = /^([^,;.!?|]{1,160}?)\s+(?:character|campaign|quest|mission|challenge|build|loadout|weapon|skill|class|mode|route|encounter)\s+(?:starts|sends|grants|gives|unlocks|opens|awards|provides|requires|triggers|lets|is for)\s+(\S.*)$/iu;
const GAMEPLAY_OUTCOME = /\b(?:boss(?:es)?|campaigns?|checkpoints?|classes?|combat|damage|difficult(?:y|ies)|encounters?|enemies|equipment|gear|levels?|missions?|modes?|objectives?|quests?|rewards?|routes?|skills?|stamina|subscriptions?|weapons?)\b/iu;
const QUALIFIED_GAMEPLAY_OWNERSHIP = /\b(?:unlike|compared|comparison|contrast|if|would|could|may|might|supposed|hypothetical|examples?|references?|reported|allegedly|not|never|nothing|neither|cannot|no longer|unrelated|unofficial|fan[- ]made|cosplay)\b|n['’]t\b/iu;
const OTHER_GAME_FRAME = /\b(?:in|for)\s+(?:another|a different|a new)\s+(?:[\p{L}\p{N}-]+\s+){0,6}(?:game|mod)\b/iu;

function matchGameplayOwnership(clause: string): RegExpExecArray | undefined {
  const introducer = GAMEPLAY_OWNERSHIP_START.exec(clause);
  if (!introducer) return;
  const ownership = GAMEPLAY_OWNERSHIP.exec(clause.slice(introducer[0].length));
  return ownership && GAMEPLAY_OUTCOME.test(ownership[2]) && !OTHER_GAME_FRAME.test(ownership[2])
    && !/^(?:no|none|without)\b/iu.test(ownership[2]) ? ownership : undefined;
}

/** Read a game's literal ownership of a described gameplay action and outcome.
 * An acquired heading may mark the paragraph boundary after HTML flattening.
 * The heading and name alone cannot supply the action, outcome or applicability. */
export function readGamingGameplayOwnership(unquotedProse: string, acquiredHeadings: readonly string[], assertionLimit: number):
  { assertions: Array<{ game: string; index: number }>; complete: boolean } {
  const assertions: Array<{ game: string; index: number }> = [];
  const prose = unquotedProse.normalize('NFKC');
  // The caller masks balanced quotations. A remaining opener has no known
  // scope, while a possessive or contraction is not a quotation boundary.
  const unresolvedQuote = /["“”`‘]|(?<![\p{L}\p{N}])['’](?=\s*\S)/u.exec(prose)?.index;
  let complete = true;
  let inspected = 0;
  // Locate overlong sentences to detect an ownership start anywhere in their
  // clauses. Never use a clipped or overlong sentence as proof.
  for (const match of prose.matchAll(/(?:^|(?<=[.!?])\s+|\n)(?:([^.!?\n]{1,512})[.!](?=\s|$)|([^.!?\n]{513,}))/gu)) {
    const sentence = (match[1] ?? match[2]).trim();
    const heading = acquiredHeadings.find(value => sentence.startsWith(value + ' '));
    const clause = heading ? sentence.slice(heading.length).trimStart() : sentence;
    if (match[2]) {
      if (clause.split(';').some(part => GAMEPLAY_OWNERSHIP_START.test(part.trimStart()))) complete = false;
      continue;
    }
    if (!GAMEPLAY_OWNERSHIP_START.test(clause)) continue;
    if (unresolvedQuote !== undefined && unresolvedQuote < match.index + match[0].length)
      return { assertions, complete: false };
    if (QUALIFIED_GAMEPLAY_OWNERSHIP.test(sentence)) continue;

    // A semicolon starts a separate ownership scope only when the next clause
    // has its own action and outcome. Otherwise keep the suffix with its owner.
    const ranges: Array<{ start: number; end: number }> = [];
    let start = 0;
    for (const delimiter of clause.matchAll(/;\s*([^;]+)/gu)) {
      if (!matchGameplayOwnership(delimiter[1])) continue;
      ranges.push({ start, end: delimiter.index });
      start = delimiter.index + delimiter[0].length - delimiter[1].length;
    }
    ranges.push({ start, end: clause.length });
    const clauseIndex = match.index + match[0].indexOf(clause);
    for (const range of ranges) {
      const ownership = matchGameplayOwnership(clause.slice(range.start, range.end));
      if (!ownership) continue;
      if (++inspected > assertionLimit) return { assertions, complete: false };
      const owner = detectGamingRegistryAlias(ownership[1], true);
      if (!owner) continue;
      const name = [owner.name, ...owner.aliases].sort((left, right) => right.length - left.length).find(value =>
        new RegExp('^' + gamingRegistryLiteralPattern(value) + '(?:\\s|$)', owner.caseSensitiveAliases?.includes(value) ? 'u' : 'iu').test(ownership[1]));
      if (!name) continue;
      const modifier = ownership[1].replace(new RegExp('^' + gamingRegistryLiteralPattern(name), 'iu'), '').trim();
      const qualifier = normalizeGamingComparableIdentity(modifier);
      // "Classic" can also modify a named mechanic. Require that complete
      // mechanic name in its own section heading. Other qualifiers stay binding.
      const headingQualifier = heading && normalizeGamingComparableIdentity(heading).replace(/s$/u, '');
      const classicMechanic = /^classic-[\p{L}]+(?:-[\p{L}]+){0,3}$/u.test(qualifier)
        && !gamingRegistryDistinctScopeQualifier(owner.name, qualifier.slice('classic-'.length))
        && !/(?:^|-)(?:remaster(?:ed)?|remake|expansion|dlc|edition|sequel|version)(?:-|$)/u.test(qualifier)
        && headingQualifier === qualifier.replace(/s$/u, '');
      if (gamingRegistryDistinctScopeQualifier(owner.name, qualifier) && !classicMechanic) continue;
      if (detectGamingRegistryAlias(modifier) || detectGamingRegistryAlias(ownership[2])) continue;
      assertions.push({ game: owner.name, index: clauseIndex + range.start });
    }
  }
  return { assertions, complete };
}

/** A release title and an independent statement about the same game's
 * release can establish applicability. Neither establishes currentness. */
export function readGamingAcquiredRelease(metadata: { title?: string; headings?: string } | undefined,
  prose: string, proofLimit: number) {
  const title = /^([^|]{1,200})\s+\|\s+([^|]{1,120})$/u.exec(metadata?.title ?? '');
  if (!title) return undefined;
  const game = title[2].trim();
  // A generic notes page needs a versioned first heading at the start of
  // the acquired article. Pooled headings and navigation cannot supply it.
  const notes = /^(?:patch|release) notes$/iu.test(title[1].trim());
  const heading = metadata?.headings?.split(/\s+\|\s+/u, 1)[0];
  const releaseVersion = /^(?:game update|update|patch|version)\s+(\d{1,4}(?:\.\d{1,4}){1,3})(?=[:\s]|$)/iu;
  const version = releaseVersion.exec(notes ? heading ?? '' : title[1]);
  if (!version || gamingIdentityNeedsExplicitContext(game)) return undefined;
  const start = prose.trimStart().replace(/^(?:patch|release) notes\s+/iu, '');
  const boundHeading = heading && heading.length < 240 && start.startsWith(heading)
    && /^(?:\s|$)/u.test(start.slice(heading.length)) ? heading : '';
  if (notes && !boundHeading) return undefined;
  const headingVersion = releaseVersion.exec(boundHeading);
  const otherGame = detectGamingRegistryAlias(title[1] + ' ' + boundHeading);
  let gameConflict = Boolean(otherGame && !gamingRegistrySourceGameMatchesRequest(otherGame.name, game));
  let patchConflict = Boolean(headingVersion && headingVersion[1] !== version[1]);
  // Mask before bounding positive proof so a long quotation cannot turn
  // into an assertion and later contradictory statements remain visible.
  const scope = gamingApplicabilityAssertionText(prose, game);
  if (!scope.complete || /["“‘\x60]|(?<![\p{L}\p{N}])'(?=\S)/u.test(scope.text)) return undefined;
  const lead = headingVersion ? prose.length - start.length + boundHeading.length : 0;

  // Keep the complete owner and version. Do not consume a question, comparison,
  // conditional, quoted passage or a prefix of a longer release identifier.
  const addition = /^(?:in this (?:article|post|update), we(?:['’]ll| will) (?:share|cover|discuss|explain) (?:the details of )?)?(?:(?:one|two|three|several|many|\d+) )?(?:new )?(?:features?|maps?|skills?|changes?|content|updates?|improvements?|events?|modes?) (?:is |are )?coming to ([^.!?;,\n]{1,120}?) (?:in|with) (?:game update|update|patch|version) /iu;
  const launch = /^(?:(?:anniversary|launch|release) event )?(?:begin celebrating|celebrate) ([^.!?;,\n]{1,120}?)['’]s (?:\d+(?:st|nd|rd|th) )?(?:anniversary|birthday|milestone) with the (?:launch|release) of (?:version )?/iu;
  let corroborated = false;
  for (const boundary of scope.text.slice(lead).matchAll(/(?:^|[!;\n]|\.(?=\s))\s*/gu)) {
    const offset = lead + boundary.index + boundary[0].length;
    const sentence = scope.text.slice(offset, offset + 512);
    const assertion = addition.exec(sentence) ?? launch.exec(sentence);
    if (!assertion) continue;
    const patch = /^(\d{1,4}(?:\.\d{1,4}){1,3})(?=[:!;]|\.(?=\s|$))/u.exec(sentence.slice(assertion[0].length));
    if (!patch) continue;
    const owner = assertion[1];
    if (!gamingRegistrySourceGameMatchesRequest(owner, game) || !gamingRegistrySourceGameMatchesRequest(game, owner)) gameConflict = true;
    else if (patch[1] !== version[1]) patchConflict = true;
    else if (offset + assertion[0].length + patch[0].length < proofLimit && !gamingIdentityNeedsExplicitContext(owner)) corroborated = true;
  }
  if (!corroborated && !gameConflict && !patchConflict) return undefined;
  return { game, gameConflict, patchConflict, patch: corroborated && !gameConflict && !patchConflict ? version[1] : undefined };
}

/** Source-local aliases are assertions. Callers must separately corroborate the
 * full canonical title before using any alias; collisions never pick a winner. */
export function readGamingAcquiredAliasDeclarations(unquotedText: string): {
  declarations: Array<{ canonical: string; alias: string; index: number }>; complete: boolean;
} {
  const declarations: Array<{ canonical: string; alias: string; index: number }> = [];
  for (const match of unquotedText.matchAll(/(?:^|[.!?;\n])\s*(?:the\s+)?game\s+([^.!?;\n]{1,120}?)\s+is\s+also\s+known\s+as\s+([\p{L}\p{N}][\p{L}\p{N}'’:–— -]{0,119})(?=[.;,\n]|$)/giu)) {
    if (declarations.length >= 128) return { declarations, complete: false };
    declarations.push({ canonical: match[1].trim(), alias: match[2].trim(), index: match.index });
  }
  return { declarations, complete: true };
}

const NUMERALS = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X', 'XI', 'XII', 'XIII', 'XIV', 'XV', 'XVI', 'XVII', 'XVIII', 'XIX', 'XX'];
/** The short forms that players build from a full name: its number in the other spelling, its initials ("FFXIV", "FF14", "MHW"), and
 * the beginning of a single word before its number ("Civ 6"). A title with a subtitle is also called by what stands before it, where that
 * has a number ("The Witcher 3", "Witcher 3"), and by a subtitle of three words or more ("Ocarina of Time"). They show a page to a
 * reading. They prove no identity. */
export function gamingShortNames(game: string): string[] {
  const words = game.normalize('NFKC').match(/[\p{L}\p{N}'\u2019]+/gu) ?? [];
  const last = words.at(-1) ?? '';
  const place = words.length > 1 ? /^\d{1,2}$/u.test(last) ? Number(last) : NUMERALS.indexOf(last) + 1 : 0;
  const numbers = place > 0 ? [...new Set([last, String(place), ...(NUMERALS[place - 1] ? [NUMERALS[place - 1]] : [])])] : [];
  const title = numbers.length ? words.slice(0, -1) : words;
  const initials = title.map(word => word[0].toUpperCase()).join('');
  const starts = title.length === 1 ? Array.from({ length: Math.max(0, title[0].length - 3) }, (_, index) => title[0].slice(0, index + 3)) : [];
  return [...new Set([...numbers.flatMap(number => [title.join(' ') + ' ' + number, ...(initials.length > 1 ? [initials + number, initials + ' ' + number] : []),
    ...starts.map(start => start + ' ' + number)]), ...(!numbers.length && initials.length > 2 ? [initials] : []), ...namesAroundSubtitle(game)])].filter(name => name !== game);
}

function namesAroundSubtitle(game: string): string[] {
  const [, head, subtitle] = /^([^:]+?)\s*(?::|\s[\u2013\u2014-]\s)\s*([^:]+)$/u.exec(game.normalize('NFKC').trim()) ?? [];
  if (!head || !subtitle) return [];
  // "Final Fantasy VII" is another game than "Final Fantasy VII: Rebirth" where the registry knows both.
  const other = resolveGamingRegistryGame(head);
  const numbered = /\s(?:\d{1,2}|[IVX]+)$/u.test(head) && (!other || other === resolveGamingRegistryGame(game));
  return [...(numbered ? [head, head.replace(/^The\s+/u, ''), ...gamingShortNames(head)] : []), ...(subtitle.trim().split(/\s+/u).length > 2 ? [subtitle.trim()] : [])];
}

/** The names a page may use for a game, or for one edition of it. */
export function gamingClearScopeNames(game: string, edition?: string): string[] {
  const registered = resolveGamingRegistryGame(game);
  if (edition === undefined) return [...new Set([game, registered?.name ?? '', ...(registered?.aliases ?? []), ...gamingShortNames(game)])].filter(Boolean);
  const wanted = normalizeGamingRegistryEdition(game, edition);
  const known = registered?.editions.find(item => wanted !== undefined && normalizeGamingRegistryEdition(game, item.name) === wanted);
  return [...new Set([edition, known?.name ?? '', ...(known?.aliases ?? [])])].filter(Boolean);
}

/** A requirement that goes on behind the name of an edition ("requires Java 17 on your computer"), or that writes it as an ordinary word ("requires bedrock
 * above it"), does not say which edition a page is for. The name is masked for that check. The sentence stays a restriction for the reading to list. */
export function withoutOpenEditionClaims(text: string, game: string): string {
  const names = gamingRegistryEditionNames(game);
  if (!names.length) return text;
  const pattern = (values: readonly string[]) => [...values].sort((left, right) => right.length - left.length).map(gamingRegistryLiteralPattern).join('|');
  const claims = new RegExp(`(\\b(?:requires?|only (?:works|is available) (?:in|on))\\s+(?:(?:${pattern(gamingClearScopeNames(game))})[\\s:\\u2013\\u2014-]+)?)(${pattern(names)})(?![\\p{L}\\p{N}])`
    + `|(?<![\\p{L}\\p{N}])(${pattern(names)})(?=[ -]only(?![\\p{L}\\p{N}]))`, 'giu');
  return text.replace(claims, (claim: string, lead: string | undefined, required: string | undefined, limited: string | undefined, index: number) => {
    const ends = limited !== undefined || /^(?:\s+edition)?\s*(?:$|[.!?;,:)\]|\n])/iu.test(text.slice(index + claim.length, index + claim.length + 40));
    return ends && names.includes(required ?? limited!) ? claim : (lead ?? '') + '_'.repeat((required ?? limited!).length);
  });
}

/** The edition that the title alone puts behind the name of the game, where nothing on the page contradicts it: a label with it would agree with everything
 * the page says. For a question that names no edition, it is the edition of the page. */
export function gamingTitledEdition(document: { text: string; metadata?: { title?: string; headings?: string } }, game: string): string | undefined {
  const written = gamingRegistryEditionNames(game).filter(name => new RegExp('(?<![\\p{L}\\p{N}])' + gamingRegistryLiteralPattern(name) + '(?![\\p{L}\\p{N}])', 'u').test(document.metadata?.title ?? ''));
  const editions = [...new Set(written.map(name => normalizeGamingRegistryEdition(game, name)))];
  if (editions.length !== 1 || !editions[0]) return undefined;
  const text = withoutOpenEditionClaims(withoutLooseQuoteMarks(document.text), game);
  return readGamingRegistryEditionScope({ ...document, text }, game).status === 'unverified'
    && readGamingRegistryEditionScope({ ...document, text: 'Edition: ' + editions[0] + '.\n' + text }, game).status === 'verified' ? editions[0] : undefined;
}

/** A name that is also an ordinary word names the game only as it is written. */
const namedAsWritten = (game: string, name: string) => gamingIdentityNeedsExplicitContext(name) || gamingShortNames(game).includes(name)
  || resolveGamingRegistryGame(game)?.caseSensitiveAliases?.includes(name) === true;

/** The places where a text names the game, by its longest name there, with the text that follows. */
export function gamingNamePlaces(text: string, game: string): Array<{ start: number; name: string; rest: string }> {
  const ends = new Map<number, number>();
  for (const name of gamingClearScopeNames(game)) {
    const pattern = new RegExp('(?<![\\p{L}\\p{N}])' + gamingRegistryLiteralPattern(name) + '(?![\\p{L}\\p{N}])', namedAsWritten(game, name) ? 'gu' : 'giu');
    for (const match of text.matchAll(pattern)) ends.set(match.index, Math.max(ends.get(match.index) ?? 0, match.index + match[0].length));
  }
  // "Witcher 3" inside of "The Witcher 3: Wild Hunt" is no name of its own.
  let covered = -1;
  const places = [...ends].sort(([left], [right]) => left - right).filter(([, end]) => end > covered && (covered = end) > 0);
  return places.map(([start, end]) => ({ start, name: text.slice(start, end), rest: text.slice(end, end + 80) }));
}

/** Whether a text begins with the requested name and goes on in lower case ("Name after the flood"). No longer name begins that way. */
export const gamingNameThenSpeaks = (text: string, game: string) => gamingNamePlaces(text, game).some(({ start, rest }) => start === 0 && /^\s+\p{Ll}/u.test(rest));

/** Whether the value of a "Game" label is a short form of the requested name, or begins with that name and goes on with something else than a name:
 * "Name (PC, PS5)", "Name, Boss: Giant". Such a value names no other game. Whether the page is about the requested one is left open. One that
 * repeats the name ("Name, Name 2") or lists an edition ("Name (Bedrock)") can name another release. */
export function gamingLabelNamesGameFirst(value: string, game: string): boolean {
  const label = value.trim();
  const place = gamingNamePlaces(label, game).find(({ start }) => start === 0);
  return place !== undefined && (/^\s*(?:$|[,(\[/|])/u.test(place.rest) || gamingNameThenSpeaks(label, game)) && !detectGamingRegistryAlias(label.slice(place.name.length))
    && gamingNamePlaces(label.slice(place.name.length), game).length === 0
    && !label.slice(place.name.length).split(/[,()[\]/|]/u).some(part => part.trim() && gamingRegistryRecognizesEdition(game, part.trim()));
}
