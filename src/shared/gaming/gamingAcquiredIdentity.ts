import { detectGamingRegistryAlias, gamingRegistrySourceGameMatchesRequest, gamingRegistryDistinctScopeQualifier, gamingApplicabilityAssertionText,
  gamingRegistryLiteralPattern, normalizeGamingComparableIdentity, resolveGamingRegistryGame } from './gamingGameRegistry.js';
import { isGamingAcquiredTopicTitle } from '@services/gamingGameDetection.js';

export type GamingIdentityResolutionState = 'IDENTITY_VERIFIED' | 'IDENTITY_UNVERIFIED'
  | 'IDENTITY_CONFLICT' | 'INSUFFICIENT_EVIDENCE';

/** Internal decimal/title punctuation is not a completed scope boundary. */
export const GAMING_ACQUIRED_SCOPE_BOUNDARY = /[,;!?\n]|\.(?=\s|$)/u;

/** Closed lowercase game surfaces are locations; title-like continuations remain inspectable. */
export function isGamingAcquiredGameSurface(value: string): boolean {
  return /^(?:shop|world|menu)(?:$|\s+(?:in|on|at|near|inside|outside|to|for)\b)/u.test(value);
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
  const match = /^\s*(?:the\s+game\s+)?((?:[^.!?;,\n]|(?<=\d)\.(?=\d)){1,120}?)\s+is\s+an?\s+(?:[\p{L}][\p{L}'’-]{0,31}\s+){1,8}game(?=\s|[.!?;,]|$)/iu.exec(unquotedProse);
  const subject = match?.[1].trim();
  const sentence = unquotedProse.slice(0, 513).split(/[!?;\n]|\.(?=\s|$)/u, 1)[0];
  if (sentence.length > 512 || /\b(?:not|never|no|only|merely|solely|just|request(?:s|ed)?|asked|reader|quot(?:ed|ation)|comparison|reference)\b/iu.test(sentence)) return undefined;
  return subject && !/^(?:this|that|it|they|these|those)(?:\s+game)?$/iu.test(subject)
    && !/^(?:unlike|compared|comparison|contrast|rather\s+than|instead\s+of|like|not|recommended|related|read\s+next)\b/iu.test(subject)
    ? subject : undefined;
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
