import citationSyntax from '../shared/gaming/gamingCitationSyntax.json' with { type: 'json' };
import { gamingHybridCitationLinks, gamingHybridCitationTargets, readGamingMarkdownCitationDestination } from '@shared/gaming/gamingHybridPolicyCore.js';
import { GAMING_STALE_GUIDE_WARNING, GAMING_UNVERIFIED_GUIDE_WARNING, gamingAnswerClaimsVerifiedCurrentness } from '@shared/gaming/gamingFreshnessDisposition.js';
import type { GamingStoredKnowledgeContext } from '@shared/gaming/gamingStoredEvidenceCore.js';
import { buildGamingRequestRequirements, buildGamingClaimCoverageTerms, GAMING_BALANCE_ABSENCE, gamingMechanicClaims, gamingMechanicSentences, gamingPatchClaims,
  gamingAttributableClaimText, gamingReleaseContradictsBalanceAbsence, hasGamingReleaseWideBalanceAbsence,
  gamingEligibleCompletionProcedures, gamingCompletionAnswerDecision, gamingObjectiveRowProcedure, gamingSubjectPassages, gamingClaimWords,
  gamingSubjectFacetMatches, GAMING_SUBJECT_LIMIT,
  type GamingRetrievalPolicyInput } from '@shared/gaming/gamingRetrievalPolicy.js';
import { assessGamingRequestCoverage, type GamingRequestCoverageAssessment } from '@shared/gaming/gamingClearEvidence.js';
import type { GamingFreshnessEvidence } from '@shared/gaming/gamingFreshnessCore.js';
import type { GamingHybridAcceptedCandidate } from './gamingHybridCandidates.js';
import { gamingPlatformEvidenceMatchesRequest } from '@shared/gaming/gamingPlatformIdentity.js';
import { gamingRegistryLiteralPattern } from '@shared/gaming/gamingGameRegistry.js';
import { gamingSubjectRowValue } from '@shared/gaming/gamingStructuralEvidence.js';
import { buildGamingSourceEditionQualification } from '@shared/gaming/gamingGameIdentity.js';
import type { GamingClaimCounts } from '@shared/gaming/liveValidationObservation.js';

export const GAMING_COVERAGE_DISCLAIMER = /\b(?:does not|doesn['’]t|do not|don['’]t|cannot|can['’]t|fails? to)\s+(?:explain|cover|describe|establish|verify|confirm|say|tell|specify)\s+(?:how (?:it|they) work|what (?:it|they) (?:does|do|is used|are used)|the (?:requested|function|purpose|mechanic)|their uses|its use)\b/iu;
const MAX_GAMING_ANSWER_CHARS = 12_000;
const MAX_GAMING_CITATION_REFERENCES = 128;
export const PATCH_EXCERPT_HEADING = '### Official patch notes (selected excerpts only)';
const NUMERIC_CITATION = new RegExp(citationSyntax.numericReferencePattern, 'giu');
const MARKDOWN_LINK = /\[(?:[^\[\]\r\n]|\[[^\[\]\r\n]*\])+\]\(/gu;
const NUMBERED_CITATION_LABEL = /^\[\s*(?:sources?\s+)?(\d+(?:\s*,\s*\d+)*)\s*\]\($/iu;
const MARKDOWN_REFERENCE_DEFINITION = /^ {0,3}\[[^\[\]\r\n]+\]:/mu;
const MARKDOWN_QUOTED_BLOCK = /^ {0,3}((`|~)\2{2,})[^\r\n]*\r?\n[\s\S]*?(?:^ {0,3}\1\2*[ \t]*(?=\r?$)|(?![\s\S]))|^ {0,3}>[^\r\n]*(?:\r?\n(?![ \t]*\r?$)[^\r\n]+)*/gmu;
const QUOTED_EXCERPT = /`+[^`\r\n]+`+|"[^"]*"|“[^”]*(?:”|(?![\s\S]))|(?:^|[\s(])'(?:[^'\r\n]|(?<=\p{L})'(?=\p{L}))*'|‘[^’]*’/gmu;
const HTML_MARKUP = /<!--[\s\S]*?(?:-->|(?![\s\S]))|<\/?[a-z][a-z\d-]*(?:\s[^<>]*|\/?)>/giu;
const EXPLICIT_CITATION_REQUEST = /\b(?:cite\s+(?:(?:your|a|an|the|these|actual|official|guide)\s+){0,3}(?:sources?|references?|guides?)|(?:include|provide|give\s+me|show\s+me|with)\s+(?:(?:a|an|the|your|some|verified|actual|official|source)\s+){0,3}(?:citations?|sources?|references?)\b(?!\s+of\b))|(?:^|[.!?,;\n])\s*(?:sources?|citations?)\s*\?/iu;
const CLAUSE_ANSWER_ATTRIBUTION = /(?:^|[.!?,;:]\s+)[ \t>*_#-]*according\s+to\s+["“'‘_*`]*([\p{L}\p{N}][^,;:!?\r\n.]{0,119})/gimu;
const PLAYER_ANSWER_ATTRIBUTION = /^(?:you\b|your\b|what\s+you\b|(?:the|those)\s+(?:details?|context|information)\s+you\b)/iu;
// Bind explicit release labels, including headings, to the entire version.
// Bare decimals and other objects' versions (e.g. a driver version) have no game scope.
const ANSWER_PATCH_REFERENCE = /(?:\b(?:patch|update)|(?:^[ \t]*|[.!?;:\]#>•+-]\s+|\b(?:for|on|in|to|since|from|with|game|current|latest)\s+)(?:version|release))(?:\s+|:\s*)v?(\d+\.\d+\w*(?:[.+-]\w+)*)/gimu;
const GUIDE_PATCH_UNCERTAINTY = /(?:^|[.!?](?:\s*\[(?:sources?\s+)?\d+(?:\s*,\s*\d+)*\])?\s+|\r?\n)\s*(?:the|this)\s+guide\s+does\s+not\s+(?:establish|confirm)\s+(?:whether\s+(?:these\s+steps\s+work|(?:the|this)\s+(?:route|strategy|build)\s+works)\s+on|compatibility\s+(?:for|with|on))\s+patch\s+\d+(?:\.\d+){1,2}\.(?=\s|$)/giu;

type GamingSource = GamingStoredKnowledgeContext['sources'][number];

function selectedCitationIndices(knowledge: GamingStoredKnowledgeContext): Set<number> {
  return new Set((knowledge.evidence ?? []).map(chunk => knowledge.sources.findIndex(source =>
    source.sourceId === chunk.sourceId && source.url === chunk.publicUrl) + 1));
}

function hasCitedNumber(answer: string, matches: Iterable<RegExpExecArray>): boolean {
  return [...matches].some(match => match[1] !== undefined
    || match[2] !== undefined && /^\s*(?:[.,;:!?\])]|$)/u.test(answer.slice(match.index + match[0].length)));
}

function withinCitationLimit(answer: string): boolean {
  let references = 0;
  for (const match of answer.matchAll(NUMERIC_CITATION)) {
    references += (match[1] ?? match[2])?.split(',').length ?? 0;
    if (references > MAX_GAMING_CITATION_REFERENCES) return false;
  }
  return true;
}

/** Use the ordered evidence index for an already cited URL. Keep the cited prose and link intact. */
export function resolveGamingGuideCitations(answer: string, knowledge: GamingStoredKnowledgeContext): string | undefined {
  // Blank quotations without moving the citation offsets in the delivered answer.
  const blankExcerpt = (excerpt: string) => excerpt.replace(/[^\r\n]/g, ' ');
  const attribution = answer.replace(MARKDOWN_QUOTED_BLOCK, blankExcerpt).replace(HTML_MARKUP, blankExcerpt)
    .replace(QUOTED_EXCERPT, blankExcerpt);
  const references = [...attribution.matchAll(NUMERIC_CITATION)]
    .filter(match => !/[!\\]/u.test(attribution[match.index - 1] ?? ''));
  if (hasCitedNumber(attribution, references)) return withinCitationLimit(answer) ? answer : undefined;
  const selected = [...selectedCitationIndices(knowledge)];
  let resolved = '';
  let offset = 0;
  for (const link of gamingHybridCitationLinks(attribution)) {
    if (/[!\\]/u.test(attribution[link.start - 1] ?? '')) continue;
    const indices = selected.filter(index => knowledge.sources[index - 1]?.url === link.url);
    if (indices.length !== 1) continue;
    resolved += `${answer.slice(offset, link.end)} [${indices[0]}]`;
    offset = link.end;
  }
  if (!offset) return undefined;
  const citedAnswer = resolved + answer.slice(offset);
  return withinCitationLimit(citedAnswer) ? citedAnswer : undefined;
}

/** Partial coverage is server-owned acquisition metadata. */
export function isGamingSourcePartiallyExtracted(source: GamingSource): boolean {
  const assessment = source.clearSourceAssessment;
  return source.freshnessMetadata?.partialExtraction === true
    || assessment?.findings.some(finding => finding.code === 'EXTRACTION_PARTIAL') === true
    || Object.values(assessment?.dimensionScores ?? {}).some(dimension => dimension.reasonCodes.includes('EXTRACTION_PARTIAL'));
}

export const PARTIAL_EXTRACTION_QUALIFICATION = 'Some selected source material was only partially extracted. This answer is limited to the intact passages available for review.';

/** Use the same selected source metadata for delivery and coverage. */
export function gamingAnswerQualifications(input: GamingRetrievalPolicyInput, knowledge: GamingStoredKnowledgeContext,
  advisory?: string, scopedNotice?: string): string[] {
  const edition = [...new Set(knowledge.sources.map(source =>
    buildGamingSourceEditionQualification(typeof source.freshnessMetadata?.edition === 'string'
      ? source.freshnessMetadata.edition : undefined, input)).filter(Boolean))].join(' ');
  return [scopedNotice ?? '', advisory ?? edition, knowledge.sources.some(isGamingSourcePartiallyExtracted) ? PARTIAL_EXTRACTION_QUALIFICATION : ''].filter(Boolean);
}

export function gamingQuestionRequestsCitations(question: string): boolean {
  const scope = question.replace(/"[^"\r\n]{0,160}"|“[^”\r\n]{0,160}”/gu, ' ')
    .replace(/\bwith\s+reference\s+to\b/giu, ' ')
    .replace(/\b(?:do\s+not|don['’]t|no\s+need\s+to)\s+(?:cite|include|provide)\s+(?:(?:any|your|the|a|source)\s+){0,3}(?:sources?|citations?|references?|guides?)\b/giu, ' ');
  return EXPLICIT_CITATION_REQUEST.test(scope);
}

/** Detect a direct conflict with an explicit, unconditional limitation. Match the
 * same object and action only. Eligibility itself is never inferred from a name. */
function contradictsActionLimit(answer: string, evidence: GamingStoredKnowledgeContext['evidence'] = []): boolean {
  const restriction = /\b(?:cannot|can['’]t) be\b/iu;
  if (!restriction.test(answer) && !evidence.some(chunk => restriction.test(chunk.text))) return false;
  const statements = (text: string) => gamingUnquotedText(text).normalize('NFKC').toLowerCase()
    .replace(NUMERIC_CITATION, '').replace(/[*_]/gu, '').replace(/^[ \t]*\d{1,9}[.)][ \t]+/gmu, '').split(/[.!?;\n]+/u)
    .map(line => line.replace(/^\s*(?:[-+•]\s+)?(?:the |your )?/u, '').trim()).filter(Boolean);
  const lines = statements(answer);
  const limits = new Set<string>();
  const limitation = /^([\p{L}\p{N}’' -]{1,80}) (?:cannot|can['’]t) be (\p{L}+ed)$/u;
  for (const line of [...lines, ...evidence.flatMap(chunk => statements(chunk.text))]) {
    const match = limitation.exec(line);
    if (match) limits.add(match[1] + ':' + match[2]);
  }
  if (!limits.size) return false;
  return lines.some((line, index) => {
    const passive = /^(.{1,80}) can be (\p{L}+ed)$/u.exec(line);
    if (passive) return limits.has(passive[1] + ':' + passive[2]);
    const command = /^(?:you (?:can|should|must) )?(\p{L}+) (?:the |your )?(.{1,80}?)(?: (?:at|with|by|using) .+)?$/u.exec(line);
    if (!command) return false;
    const target = command[2] === 'it' ? limitation.exec(lines[index - 1] ?? '')?.[1] : command[2];
    if (!target) return false;
    const verb = command[1];
    // A final consonant can double before -ed. Require the full passive
    // spelling in the restriction, keeping both the target and verb bound.
    return limits.has(target + ':' + verb.replace(/e$/u, '') + 'ed')
      || /[aeiou][bcdfgklmnprstz]$/u.test(verb) && limits.has(target + ':' + verb + verb.at(-1) + 'ed');
  });
}

/** In conversation there are no selected sources to cite or claim to have verified. */
export function checkGamingConversationalAnswerIntegrity(answer: string): string | undefined {
  if (!answer.trim() || answer.length > MAX_GAMING_ANSWER_CHARS) return 'INVALID_ANSWER_LENGTH';
  if ([...answer.matchAll(NUMERIC_CITATION)].length || MARKDOWN_REFERENCE_DEFINITION.test(answer)
    || /\b(?:https?:\/\/|www\.)|<\s*a\b[^>]*\bhref\s*=/iu.test(answer)) return 'CITATION_PROVENANCE_MISSING';
  // Clause-leading "according to" introduces an attribution even without a link.
  const sourceAttribution = [...answer.matchAll(CLAUSE_ANSWER_ATTRIBUTION)].some(([, target]) =>
    !PLAYER_ANSWER_ATTRIBUTION.test(target));
  if (sourceAttribution || gamingAnswerClaimsVerifiedCurrentness(answer)
    || /^ {0,3}(?:[*#]+\s*)?sources?\s*:/imu.test(answer)
    || /\b(?:according\s+to\s+(?:the\s+)?(?:official|wiki|guide|source|patch\s+notes)|(?:I|we)\s+(?:personally\s+)?(?:verified|confirmed|checked|looked\s+up|consulted|tested|searched))\b/iu.test(answer)) {
    return 'UNSUPPORTED_VERIFICATION_CLAIM';
  }
  if (contradictsActionLimit(answer)) return 'CONTRADICTORY_ACTION';
}

/** A quoted example is not a player instruction or an authored claim. */
export function gamingUnquotedText(text: string): string {
  return text.replace(MARKDOWN_QUOTED_BLOCK, ' ').replace(HTML_MARKUP, ' ').replace(QUOTED_EXCERPT, ' ')
    .replace(/"[^"]*"|“[^”]*”|‘[^’]*’/gu, ' ');
}

/** Keep links beside their claims, including a citation just after a full stop.
 * A sole citation may cover a paragraph or list. Never pool distinct citations. */
function citedStatements(answer: string, knowledge: GamingStoredKnowledgeContext, keepLabels = false) {
  let text = keepLabels ? answer : gamingUnquotedText(answer);
  for (const link of gamingHybridCitationLinks(text).reverse()) {
    const markup = text[link.start] === '[' ? text.slice(link.start, link.end).match(MARKDOWN_LINK)?.[0] : undefined;
    // Keep linked subject names. A citation number is metadata, never a claim amount.
    const label = markup && !NUMBERED_CITATION_LABEL.test(markup) ? markup.slice(1, -2) : '';
    const number = knowledge.sources.findIndex(source => source.url === link.url) + 1;
    text = text.slice(0, link.start) + label + ' [' + number + ']' + text.slice(link.end);
  }
  text = text.replace(NUMERIC_CITATION, (_, first, second) => '[' + (first ?? second ?? '') + ']')
    .replace(/\bver\.(?=\s+\d)/giu, 'ver')
    .replace(/([.!?])((?:[ \t]*\[\d+(?:\s*,\s*\d+)*\])+)\.?/gu, ' $2$1')
    .replace(/^[ \t]*(?:[-*+•]|\d+[.)])\s+(?:\[[ xX]\]\s+)?/gmu, '');
  const citations = (value: string) => new Set([...value.matchAll(NUMERIC_CITATION)].flatMap(match =>
    match[1].split(',').map(index => knowledge.sources[Number(index) - 1]?.url)));
  const all = citations(text);
  return text.split(/\n+|(?<=[.!?;])\s+|(?<=\])\s+(?:and|but|then)\s+/iu).map(line => {
    const cited = citations(line);
    const prose = line.replace(NUMERIC_CITATION, ' ').replace(/[*_]/gu, '').replace(/[ \t]+/gu, ' ').replace(/ +([.!?])/gu, '$1').trim();
    return { prose, cited: cited.size || all.size !== 1 ? cited : all, direct: cited };
  }).filter(row => row.prose);
}

const PLATFORM = /\b(?:Nintendo Switch(?:\s*\d+)?|Switch(?:\s*\d+)?|PlayStation(?:\s*\d+)?|PS\d+|Xbox(?: One| 360| Series [XS](?:\|S)?)?|Steam|PC|MacOS|Linux|Windows|Android|iOS|all platforms|every platform|all consoles)\b/giu;

/** Remove only a complete, matching release attribution. In particular the
 * build is not another spelling of the patch. Keep the entire change, including
 * conditions and amounts, for the existing article claim comparison. */
function patchReportBody(prose: string, index: GamingFreshnessEvidence, requestedPlatform?: string): string | undefined {
  for (const [label] of prose.matchAll(PLATFORM)) {
    if (!gamingPlatformEvidenceMatchesRequest(index.platforms, label)
      || (requestedPlatform && !gamingPlatformEvidenceMatchesRequest([label], requestedPlatform))) return undefined;
  }
  const report = prose.replace(/^(?:according to (?:the )?(?:official )?patch notes, |(?:the )?(?:official )?patch notes (?:report|list|say)(?: that)? )/iu, '');
  const game = gamingRegistryLiteralPattern(index.game);
  const frame = new RegExp('^(?:(?:the )?(?:latest|current) (?:documented )?(?:' + game
    + ' )?(?:patch|release|update)\\b(?: is\\b)?[: ,]*|(?:patch|update) (?=\\d))', 'iu').exec(report);
  let body = report.slice(frame?.[0].length ?? 0);
  const versionPattern = /^(?:(app(?: ver(?:sion)?)?|version) )?(\d+(?:\.\d+){1,2})(?:\s*(?:,|\/|and)?\s*(regulation(?: ver(?:sion)?)?|build) (\d+(?:\.\d+){1,2}))?(?=[:,\s]|\.$|$)/iu;
  if (frame && body.startsWith('(')) {
    const enclosed = /^\(([^()]{1,100})\)(?=\s|[.,:]|$)/u.exec(body);
    if (!enclosed || versionPattern.exec(enclosed[1])?.[0] !== enclosed[1]) return undefined;
    body = enclosed[1] + body.slice(enclosed[0].length);
  }
  const versions = versionPattern.exec(body);
  if (versions && (frame || versions[1])) {
    if (versions[2] !== index.currentPatch || versions[4] && versions[4] !== index.currentBuild
      || /\b(?:app|regulation)\b/iu.test(versions[0]) && index.currentnessMetadata?.versionSemantics !== 'app-regulation') return undefined;
    body = body.slice(versions[0].length).replace(/^[:,]?\s*/u, '');
    if (/^\.?$/u.test(body)) return '';
  } else if (frame && /^\d/u.test(body)) return undefined;
  const build = /^(regulation(?: ver(?:sion)?)?|build) (\d+(?:\.\d+){1,2})\.?$/iu.exec(body);
  if (build) return build[2] === index.currentBuild && (build[1].toLowerCase() === 'build'
    || index.currentnessMetadata?.versionSemantics === 'app-regulation') ? '' : undefined;
  // The source matcher can ignore version labels and flattened HTML headings.
  // They must never erase an unverified assertion in the answer.
  if (/\b(?:targeted platforms|main update additions|bug fixes|(?:patch|update|version|build|app|regulation)\s+(?:(?:is|ver|version)\s+)?\d)/iu.test(body)) return undefined;
  // Only a complete platform attribution is detachable. A platform word
  // inside the affected object or condition is part of that claim.
  const scope = /^on ([^,]+),\s+/iu.exec(body);
  if (scope && scope[1].match(PLATFORM)?.[0] === scope[1]) {
    body = body.slice(scope[0].length);
  }
  return body || undefined;
}

// A description of the immediately preceding change does not assert the
// absence of other changes in the release. Consume the entire classification.
const FIX_CLASSIFICATION = /^(?:(?:this|that) (?:change|correction)|it) (?:is|was) (?:(?:presented|listed|described|documented) as )?a bug fix(?:(?: rather than|, not) (?:a )?(?:broader |general )?(?:combat[ -])?balance (?:adjustment|change))?\.?$/iu;

/** An evidence gap and a denial of independent verification can coexist.
 * Neither is evidence about a patch. Reject any unaccounted-for clause. */
function isPatchScopeLimitation(statement: string): boolean {
  const clauses = statement.replace(/\.$/u, '').split(/,? (?:and|but) /iu);
  const gap = /^(?:the )?(?:provided |selected )?(?:excerpt|passage) does not (?:establish|specify|say) whether (?:any )?(?:other|additional) changes were made$/iu;
  const denial = /^(?:I|we) (?:cannot|can['’]t) (?:independently )?(?:verify|confirm) (?:that|whether) (?:this|it) is (?:still )?the (?:latest|current) (?:update|patch|release)$/iu;
  return clauses.length <= 2 && clauses.every(clause => gap.test(clause) || denial.test(clause));
}

/** An in-process reviewer bound to the same selected article and request as
 * delivery. A linked explanation must classify the same single verified fix. */
export function createGamingPatchClaimReview(input: GamingRetrievalPolicyInput, knowledge: GamingStoredKnowledgeContext,
  coverage: GamingRequestCoverageAssessment, index: GamingFreshnessEvidence, article: GamingHybridAcceptedCandidate,
  expiresAt: number, now: () => number) {
  const topics = buildGamingRequestRequirements(input).filter(item => item.relation === 'patch');
  const [requirement] = topics;
  const proof = index.currentnessMetadata;
  if (!requirement || !coverage.coverageSatisfied || proof?.status !== 'verified'
    || proof.requiredArticleUrl !== article.publicUrl || !index.currentPatch
    || !knowledge.evidence?.some(chunk => chunk.sourceId === index.id && chunk.publicUrl === index.url)
    || !article.freshness.currentnessMetadata?.evidenceRefs.some(ref => ref.url === article.publicUrl
      && proof.evidenceRefs.some(bound => bound.url === ref.url && bound.contentHash === ref.contentHash))) return undefined;
  const review = (statement: string): boolean | 'linked' | 'heading' | 'limitation' | undefined => {
    if (!(now() < expiresAt) || statement.length > MAX_GAMING_ANSWER_CHARS) return false;
    // Match the entire original label before links and citation text are removed.
    if (statement === PATCH_EXCERPT_HEADING || /^#{1,6}[ \t]+(?:release|patch) details:?$/iu.test(statement)) return 'heading';
    if (isPatchScopeLimitation(statement)) return 'limitation';
    const rows = citedStatements(statement, knowledge);
    const linked = rows.length === 2 && FIX_CLASSIFICATION.test(rows[1].prose) && rows[1].direct.has(article.publicUrl)
      && rows.every(row => !row.direct.size || row.direct.has(article.publicUrl)
        && [...row.direct].every(url => url === index.url || url === article.publicUrl));
    if ((!linked && rows.length !== 1) || gamingUnquotedText(statement) !== statement || /[!\\]\[/u.test(statement)) return false;
    const [{ prose }] = rows;
    const cited = linked && !rows[0].direct.size ? rows[1].direct : rows[0].cited;
    const body = patchReportBody(prose, index, input.platform);
    if (body === undefined) return false;
    const changes = gamingPatchClaims(body, { ...requirement, patchScope: 'release' }, true);
    if (linked && (changes.length !== 1 || !changes[0].startsWith('fix:'))) return false;
    if (body && !changes.length) {
      // Never let an unrecognized assertion borrow the proof of a sibling.
      // Structural labels and explicit scope limitations confer no authority.
      if (/^(?:#{1,6} )?(?:combat balance|patch notes|changes|limitations|sources):?$/iu.test(prose)
        || /^(?:I (?:cannot|can['’]t) (?:verify|confirm)|(?:the )?(?:notes|article) (?:do|does) not (?:establish|specify)) [^,;.!?]+\.?$/iu.test(prose)
          && !/\b(?:and|but|though|however|verified|confirmed|tested|checked)\b/iu.test(prose)) return undefined;
      return false;
    }
    if (!cited.size || [...cited].some(url => url !== index.url && url !== article.publicUrl)
      || checkGamingAnswerIntegrity({ answer: statement, prompt: input.prompt, knowledge, advisory: false })) return false;
    if (!body) return !/\b(?:regulation|build)\b/iu.test(prose) || cited.has(article.publicUrl);
    // A negative finding may also depend on a sibling fix. Only the complete
    // answer gate can decide that case, never grant a current-state exception.
    if (changes.includes('none')) return undefined;
    if (!supportedPatchAnswer(rows, topics, input, knowledge, coverage, index, article, 'statement')) return false;
    return linked ? 'linked' : true;
  };
  return Object.assign(review, {
    bindCitations(line: string) {
      if (line.length > MAX_GAMING_ANSWER_CHARS || !line.includes('[')) return line;
      // Numbered bibliographies duplicate the server-owned source list. Never
      // lend their URLs to surrounding text or echo model-authored labels.
      if (/^sources?:\s/iu.test(line)) {
        const links = gamingHybridCitationLinks(line);
        let remainder = line;
        for (const link of links.reverse()) {
          const prefix = line.slice(0, link.start);
          const marker = /\[(\d+)\]\s*$/u.exec(prefix);
          if (!marker || knowledge.sources[Number(marker[1]) - 1]?.url !== link.url) return line;
          remainder = prefix.slice(0, marker.index) + remainder.slice(link.end);
        }
        return links.length && /^sources?:[\s,·|]*$/iu.test(remainder) ? '' : line;
      }
      // A single trailing reference group may cover earlier sentences in the
      // same paragraph. Carry it only onto independently proven facts. Never
      // replace a direct citation, cross a list item or detach a linked pair.
      const offset = line.indexOf('[');
      const prefix = line.slice(0, offset).trimEnd();
      const suffix = /^((?:\[\d+(?:,\s*\d+)*\][ \t]*)+)[.!?]?$/u.exec(line.slice(offset));
      if (!suffix || /[\]\\;!]|\bver\.\s+\d/iu.test(prefix) || !/[.!?]\s+\S/u.test(prefix)
        || review(line) === 'linked') return line;
      const parts = prefix.split(/(?<=[.!?])([ \t]+)/u);
      // A single article citation on an unproven sibling is ambiguous.
      // Require either a proven last fact or the complete index/article pair.
      const refs = new Set([...suffix[1].matchAll(/\d+/gu)].map(([n]) => knowledge.sources[Number(n) - 1]?.url));
      if (!(refs.size === 2 && refs.has(index.url) && refs.has(article.publicUrl))
        && review(parts.at(-1) + ' ' + suffix[1].trim()) !== true) return line;
      for (let i = 0; i < parts.length - 1; i += 2) {
        const cited = parts[i] + ' ' + suffix[1].trim();
        if (review(cited) === true) parts[i] = cited;
      }
      return parts.join('') + line.slice(prefix.length);
    }
  });
}

/** A cited fix cannot certify a release-wide negative from a selected excerpt.
 * Only the live, content-bound companion can supply this additional check. */
function permitsPatchAbsence(prose: string, article: GamingHybridAcceptedCandidate | undefined, hasFix: boolean): boolean {
  const doc = article?.document;
  if (!doc || doc.metrics.truncated || doc.metrics.instructionFiltered || doc.currentnessDocument?.status !== 'complete'
    || doc.currentnessDocument.adapterId !== 'patch-article-v1'
    || doc.evidenceUnits?.some(unit => unit.integrity.status !== 'complete')) return false;
  const header = doc.currentnessDocument.platformText;
  const text = header ? doc.text.replace('Targeted Platforms ' + header, '') : doc.text;
  // An unfamiliar adjustment must not be treated as silence just because its
  // subject isn't one of the recognized balance attributes.
  if (gamingReleaseContradictsBalanceAbsence(text)) return false;
  return hasGamingReleaseWideBalanceAbsence(text)
    || hasFix && /\b(?:notes (?:list|report|document)|listed|documented)\b/iu.test(prose);
}

/** Remove only known document structure. Never slice a change at its verb. */
export function gamingPatchPassage(text: string, article?: GamingHybridAcceptedCandidate) {
  const metadata = article?.document.currentnessDocument;
  if (metadata?.adapterId !== 'patch-article-v1' || !metadata.platformText) return text;
  const header = 'Targeted Platforms ' + metadata.platformText;
  // The adapter verified the full platform field. Keep it as a boundary
  // even when the HTML title immediately precedes it without punctuation.
  return text.replace(header, '\n').replace(/(^|[.!?\n])\s*(?:main update additions\s+)?bug fixes\s+/giu, '$1\n').trim();
}

/** Compare every reported change against the exact article referenced by the
 * verified index. Its role is corroboration, never support for a change. */
function supportedPatchAnswer(rows: ReturnType<typeof citedStatements>, topics: ReturnType<typeof buildGamingRequestRequirements>,
  input: GamingRetrievalPolicyInput, knowledge: GamingStoredKnowledgeContext, coverage: GamingRequestCoverageAssessment,
  index: GamingFreshnessEvidence | undefined, article: GamingHybridAcceptedCandidate | undefined, scope: 'statement' | 'answer'): boolean {
  const proof = index?.currentnessMetadata;
  const url = proof?.requiredArticleUrl;
  if (!index || !url || proof.status !== 'verified' || !proof.evidenceRefs.some(ref => ref.url === url)) return false;
  const allChanges = { ...topics[0], patchScope: 'release' as const };
  const support = topics.map(requirement => {
    const cited = gamingRequirementPassages(input, knowledge, coverage, requirement)
      .filter(chunk => chunk.publicUrl === url && (!article || chunk.sourceId === article.candidateId));
    const claims = new Set(cited.flatMap(passage => gamingPatchClaims(gamingPatchPassage(passage.text, article), allChanges)));
    return { requirement, claims, covered: false };
  });
  // A detached platform/mode restriction can govern subsequent bullets even
  // when a selected chunk starts after it. Do not treat the release's platform
  // list as proof of broader applicability. Stop at an ambiguous scope change.
  if (article) {
    const scoped = new Set<string>();
    for (const sentence of gamingPatchPassage(article.document.text, article).split(/(?<=[.!?])\s+|\n/u)) {
      const claims = gamingPatchClaims(sentence, allChanges);
      for (const claim of claims) scoped.add(claim);
      // A scoped lead-in may contain its first change after a colon.
      // Even that change cannot extend the scope to subsequent bullets.
      if (sentence.match(PLATFORM) || !claims.length && /\bpv[pe]\b/iu.test(sentence)) break;
    }
    for (const { claims } of support) for (const claim of claims) if (!scoped.has(claim)) claims.delete(claim);
  }
  let hasFix = false;
  let previousWasFix = false;
  const negatives: string[] = [];
  for (const [position, { prose: statement, cited, direct }] of rows.entries()) {
    if (statement === PATCH_EXCERPT_HEADING) continue;
    const next = rows[position + 1];
    // Use the same local association as the reviewer even when another
    // paragraph independently cites the index. Never replace a direct cite.
    const sources = !direct.size && next && FIX_CLASSIFICATION.test(next.prose) ? next.direct : cited;
    if (FIX_CLASSIFICATION.test(statement)) {
      if (!previousWasFix || !direct.has(url) || [...direct].some(ref => ref !== index.url && ref !== url)) return false;
      previousWasFix = false;
      continue;
    }
    previousWasFix = false;
    const prose = patchReportBody(statement, index, input.platform);
    if (prose === undefined) return false;
    if (!prose && (!sources.has(index.url) && !sources.has(url)
      || /\b(?:regulation|build)\b/iu.test(statement) && !sources.has(url))) return false;
    const claims = gamingPatchClaims(prose, allChanges, true);
    if (GAMING_BALANCE_ABSENCE.test(prose) && !hasGamingReleaseWideBalanceAbsence(prose)) return false;
    if (!claims.length) continue;
    if (!sources.has(url)) return false;
    for (const claim of claims) {
      if (claim === 'none') negatives.push(statement);
      else if (!support.some(topic => topic.claims.has(claim))) return false;
      if (claim.startsWith('fix:')) hasFix = true;
    }
    previousWasFix = claims.length === 1 && claims[0].startsWith('fix:');
    for (const topic of support) {
      topic.covered ||= gamingPatchClaims(prose, topic.requirement).some(claim => topic.claims.has(claim)
        || claim === 'none' && topic.claims.size > 0);
    }
  }
  // Every change needs its own evidence. A sentence can address just one
  // topic, while the final response must cover every requested topic.
  const complete = scope === 'statement' ? support.some(topic => topic.covered) : support.every(topic => topic.covered);
  return complete && negatives.every(prose => permitsPatchAbsence(prose, article, hasFix));
}

/** Reuse the exact records and structured fields admitted for this requirement. */
export function gamingRequirementPassages(input: GamingRetrievalPolicyInput, knowledge: GamingStoredKnowledgeContext,
  coverage: GamingRequestCoverageAssessment, requirement: ReturnType<typeof buildGamingRequestRequirements>[number]) {
  const ids = coverage.requirementSupport.find(row => row.requirement === requirement.requirement)?.evidenceIds ?? [];
  const unitIds = coverage.requirementUnitSupport?.find(row => row.requirement === requirement.requirement)?.evidenceUnitIds ?? [];
  return (knowledge.evidence ?? []).filter(chunk => ids.includes(chunk.recordId)).flatMap(chunk => {
    const fields = chunk.evidenceUnits?.length ? chunk.evidenceUnits.filter(unit => unitIds.includes(unit.id))
      .flatMap<{ text: string; unitId: string; procedure: ReturnType<typeof gamingObjectiveRowProcedure>; subjectValue?: string }>(unit => {
        const procedure = requirement.completionTitle ? gamingObjectiveRowProcedure(unit, requirement.completionTitle) : undefined;
        const subjectValue = requirement.relation === 'subject' && gamingSubjectRowValue(unit, requirement.terms);
        if (subjectValue) return [{ text: unit.text, unitId: unit.id, procedure, subjectValue }];
        return procedure ? [{ text: unit.text, unitId: unit.id, procedure }]
          : unit.fields.map(field => ({ text: field.value, unitId: unit.id, procedure }));
      })
      : [{ text: requirement.relation === 'patch' || requirement.relation === 'subject' ? chunk.text
        : gamingAttributableClaimText(chunk.text, input.game, { completion: Boolean(requirement.completionTitle) }), unitId: undefined, procedure: undefined }];
    return fields.map(field => ({ ...field, publicUrl: chunk.publicUrl, sourceId: chunk.sourceId,
      revisionId: chunk.revisionId, recordId: chunk.recordId }));
  });
}

export interface GamingAnswerRequirementDecision {
  requirement: string;
  evidenceIds: string[];
  accepted: boolean;
  reason: 'COVERED' | 'DISCLAIMER' | 'UNSUPPORTED_PATCH' | 'NO_SUPPORT' | 'CITATION_MISMATCH'
    | 'OBJECTIVE_MISMATCH' | 'ACTION_MISMATCH' | 'MISSING_RESTRICTION' | 'RESTRICTION_MISMATCH'
    | 'UNSUPPORTED_CLAIM' | 'UNSUPPORTED_LOCATION' | 'MISSING_CLAIM';
}

/** Reconstruct the only permitted whole-route presentation from source
 * spans. The terminal comparison key can omit earlier steps and asides. */
export function renderGamingProcedure(title: string, steps: string[], source: number): string {
  return '### ' + title + '\n' + steps.map((step, i) => (i + 1) + '. ' + step[0].toUpperCase() + step.slice(1)
    + (/[.!]$/u.test(step) ? '' : '.') + ' [' + source + ']').join('\n');
}

export function renderGamingEffect(effect: string, source: number): string {
  return effect + (/[.!]$/u.test(effect) ? '' : '.') + ' [' + source + ']';
}

/** Compare the same attribute on both sides. Keep all modifiers and
 * conditions unless the whole construction has a bounded equivalent. */
function subjectWords(detail: string): string {
  return gamingClaimWords(detail.replace(/^(?:note that |it |its )/iu, ''))
    .replace(/(\d+) progression (stage|level|tier|phase|rank)s?\b/gu, '$1 $2')
    .replace(/(\d+) sec\b/gu, '$1 second').replace(/(\d+) min\b/gu, '$1 minute')
    .replace(/^(?:needs?|must have) /u, 'require ')
    .replace(/^(categories|objectives|requirements|rewards) (can |may )?(?:change|vary) (?:during|in) later (stages|levels|phases|rounds)$/u,
      (_, attribute, modal, unit) => attribute + (modal ? ' can' : '') + ' change in later ' + unit);
}

const SUBJECT_LIMIT = /\b(?:if|unless|except|only|without|when|until|provided|while|before|after|or|nor|not|never|can|could|may|might)\b/iu;
const ENTRY_LABEL = /^((?:[\p{L}\p{N}'’-]+\s+){1,6})[-–—]\s+/u;

function subjectClauses(statement: string): string[] {
  // A restriction or list may govern the entire coordination.
  if (SUBJECT_LIMIT.test(statement) || ENTRY_LABEL.test(statement) || subjectList(statement)) return [statement];
  return statement.split(/,?\s+and\s+(?=(?:it |its )?(?:has |requires? |needs? |grants? |(?:(?:primary|secondary|optional|later) )?(?:objective )?categories (?:are|include)\b))/iu);
}

/** Only project an affirmative quantity governed by this subject. A range,
 * requirement, per-player amount or conditional is not an unconditional count. */
function subjectQuantity(words: string, evidence: boolean) {
  const value = evidence && !SUBJECT_LIMIT.test(words) ? words.replace(/ and (?:upon|awards?|earns?|grants?)\b.*$/u, '') : words;
  const count = /^(?:has|have|contains?|consists of|spans?) (\d+) (\p{L}+)(?: in total)?$/u.exec(value)
    ?? /^(?:across|progress(?:es)? (?:across|through)) (\d+) (stage|level|phase|tier|rank|round|wave|chapter|step)(?: in total)?$/u.exec(value)
    ?? /^is (\d+) (stage|level|phase|tier|rank|round|wave|chapter|step) progression (?:system|track)$/u.exec(value);
  return count && { number: count[1], unit: count[2] };
}

/** Match whole list heads. An earlier secondary list cannot establish or
 * override a primary list, even within the same selected passage. */
function subjectList(text: string) {
  const header = /^(?:it |its |the )?(?:has |there are )?(?:(\d+|one|two|three|four|five|six|seven|eight|nine|ten) )?(?:(primary|main|secondary|optional|later|bonus|additional) )?((?:objective )?categories|objectives|requirements|rewards|items|steps|types|classes|skills)\s*(?:are\b|include\b|:)\s*(.+)$/iu.exec(text);
  if (!header) return;
  return { count: header[1] ? Number(gamingClaimWords(header[1])) : undefined,
    classification: (header[2] ?? '').toLowerCase().replace(/^main$/u, 'primary'),
    kind: header[3].toLowerCase().replace(/^objective /u, ''), entries: header[4] };
}

function subjectListLabel(label: string): string {
  return label.normalize('NFKC').toLowerCase().replace(/[.!;]$/u, '').replace(/(?<=\p{L})-(?=\p{L})/gu, ' ').replace(/\s+/gu, ' ').trim();
}

function subjectListNames(entries: string): string[] {
  return entries.split(/,\s*(?:and\s+)?|\s+and\s+/iu).map(subjectListLabel);
}

function positivePredicate(value: string): string {
  return value.replace(/^(?:does not|do not|doesn t|never) have /u, 'has ')
    .replace(/^(?:does not|do not|doesn t|never) require /u, 'require ');
}

/** A mismatch on a known relationship is unsupported. Unrecognized
 * paraphrases remain indeterminate and cannot authorize delivery. */
type SubjectMatch = 'supported' | 'unsupported' | 'indeterminate' | 'conflict';
function supportsSubjectDetail(detail: string, passage: string): SubjectMatch {
  const list = subjectList(detail);
  const words = subjectWords(detail);
  const quantity = subjectQuantity(words, false);
  const sentences = passage.split(/(?<=[.!?;]\)?)\s+/u).flatMap(subjectClauses);
  let result: SubjectMatch = 'indeterminate';
  for (const [index, sentence] of sentences.entries()) {
    if (GAMING_SUBJECT_LIMIT.test(sentences[index + 1] ?? '')) continue;
    if (list) {
      // A publisher can introduce labeled entries with a distribution
      // sentence. A conditional or negative frame cannot be dropped.
      const introduction = sentence.replace(/^(?:within|in) each \p{L}+ (?:players? (?:will )?(?:need to |must )?complete )?objectives (?:which |that )?are (?:split|divided) into /iu, '');
      const head = subjectList(introduction);
      if (!head || head.kind !== list.kind) continue;
      if (head.classification !== list.classification) {
        if (result === 'indeterminate') result = 'unsupported';
        continue;
      }
      const labels: string[] = [];
      for (const entry of [head.entries, ...sentences.slice(index + 1)]) {
        const label = ENTRY_LABEL.exec(entry);
        if (!label) break;
        labels.push(subjectListLabel(label[1]));
      }
      if (labels.length && GAMING_SUBJECT_LIMIT.test(sentences[index + labels.length] ?? '')) continue;
      const available = labels.length ? labels : subjectListNames(head.entries);
      const claimed = subjectListNames(list.entries);
      if ((head.count !== undefined && head.count !== available.length) || (list.count !== undefined && list.count !== available.length)
        || claimed.length !== available.length || new Set(claimed).size !== claimed.length
        || !claimed.every(name => name && available.includes(name))) return 'conflict';
      result = 'supported';
      continue;
    }
    if (index && !/^(?:it|its|this|these|they|their|each|players?|note|categories|objectives|requirements|rewards|requires?|needs?|has|grants?)\b/iu.test(sentence)) continue;
    const source = subjectWords(sentence);
    if (words !== source && positivePredicate(words) === positivePredicate(source)) return 'conflict';
    const amount = quantity && subjectQuantity(source, true);
    if (quantity && amount && amount.unit === quantity.unit) {
      if (amount.number !== quantity.number) return 'conflict';
      result = 'supported';
    } else if (words && words === source) result = 'supported';
    // A documented change supports a possibility, never the converse.
    else if (/^(?:categories|objectives|requirements|rewards) can change in later (?:stages|levels|phases|rounds)$/u.test(words)
      && (words.replace(' can ', ' ') === source || laterChange(source) === words)) result = 'supported';
    else if (result === 'indeterminate' && (quantity || /^(?:require|must|cannot|needs?|grants?)\b/u.test(words))) result = 'unsupported';
  }
  return result;
}

function laterChange(source: string): string | undefined {
  const scope = /^in some (stages|levels|phases|rounds),? (?:these )?(categories|objectives|requirements|rewards) (?:will |can |may )?change (?:as|when) [^.!?;]{1,100}\blater (?:eras|stages|levels|phases|rounds)\b/u.exec(source);
  if (scope && !/\b(?:never|not|unless|except|only|without|if|until|before|after|provided)\b/u.test(source)) {
    return scope[2] + ' can change in later ' + scope[1];
  }
}

function subjectAnswerSupported(answer: string, input: GamingRetrievalPolicyInput, knowledge: GamingStoredKnowledgeContext,
  requirement: ReturnType<typeof buildGamingRequestRequirements>[number], passages: ReturnType<typeof gamingRequirementPassages>,
  counts?: GamingClaimCounts): boolean {
  const { terms, facet } = requirement;
  const support = passages.flatMap(passage => 'subjectValue' in passage && passage.subjectValue
    ? [{ text: passage.subjectValue, url: passage.publicUrl }]
    : gamingSubjectPassages(passage.text, terms, input.game, input.requestedVersion)
      .map(item => ({ text: item.detail, url: passage.publicUrl })));
  const name = new RegExp('^(?:the )?' + terms.map(gamingRegistryLiteralPattern).join('[\\s-]+') + '\\b(?: mode)?(?:[’\\x27]s)?[: ,]*', 'iu');
  const version = input.requestedVersion && gamingRegistryLiteralPattern(input.requestedVersion);
  const release = version && new RegExp('^in (?:the )?(?:(?:game update|patch|update|version) ' + version
    + '|' + version + ' (?:update|patch|version))[,:] +', 'iu');
  let active = false;
  let covered = false;
  let valid = true;
  let total = 0;
  // Keep an enumeration attached to the owning label. A bullet echoed
  // in another entry's description is not a member of the list.
  const lists = answer.replace(/(:[*_]*)[ \t]*((?:\r?\n[ \t]*[-*+•] [^\r\n]+)+)/gu,
    (_, label: string, items: string) => label + ' ' + items.trim().replace(/^[-*+•] /u, '')
      .replace(/\r?\n[ \t]*[-*+•] /gu, ', '));
  for (const { prose, cited } of citedStatements(lists, knowledge, true)) {
    if (/^#{1,6}\s+(?:overview|summary|key points|details)$/iu.test(prose)) continue;
    let statement = prose.normalize('NFKC').replace(/^#{1,6}\s+/u, '');
    if (release) statement = statement.replace(release, '');
    statement = statement.replace(/^((?:only if|if|when|unless) [^,;.!?]{1,100}),\s+([^,;.!?]+)[.!]?$/iu, '$2 $1');
    if (/^I cannot (?:confirm|verify) whether (?:patch|version) \d+(?:\.\d+)+ is (?:still )?current\.?$/iu.test(statement)) continue;
    if (name.test(statement)) {
      active = true;
      statement = statement.replace(name, '');
      if (!statement) continue;
    } else if (active) statement = statement.replace(/^(?:it|its|this mode) (?:also )?/iu, '');
    else {
      if (counts) { counts.subjectBindingFailures++; counts.unsupported++; }
      return false;
    }
    for (const part of subjectClauses(statement)) {
      if (++total > 64) return false;
      const detail = part.replace(/^(?:it|its) (?:also )?/iu, '');
      const matches = support.map(item => ({ url: item.url, verdict: supportsSubjectDetail(detail, item.text) }));
      const supporting = matches.filter(item => item.verdict === 'supported');
      const wrongCitation = !cited.size || (supporting.length > 0 && [...cited].some(url => !supporting.some(item => item.url === url)));
      const rejected = wrongCitation || matches.some(item => item.verdict === 'conflict');
      if (rejected || !supporting.length) {
        valid = false;
        if (counts) {
          if (wrongCitation) counts.citationBindingFailures++;
          if (rejected || matches.some(item => item.verdict === 'unsupported')) counts.unsupported++;
          else counts.indeterminate++;
        }
      } else {
        if (counts) counts.supported++;
        if (!facet || (gamingSubjectFacetMatches(detail, facet)
          && (!facet.endsWith('categories') || subjectList(detail))
          && (!/^how many\b/iu.test(input.prompt.trim()) || subjectQuantity(subjectWords(detail), false)))) covered = true;
      }
    }
  }
  return valid && covered;
}

/** Keep original, independently attributable clauses. Never move a citation
 * off a rejected clause or manufacture a new assertion from its words. */
export function retainGamingSubjectClaims(answer: string, input: GamingRetrievalPolicyInput,
  knowledge: GamingStoredKnowledgeContext, qualifications: string[], observe?: (counts: GamingClaimCounts) => void): string | undefined {
  if (buildGamingRequestRequirements(input)[0]?.relation !== 'subject') return answer;
  const coverage = assessGamingRequestCoverage(input, knowledge);
  const counts: GamingClaimCounts = { supported: 0, unsupported: 0, indeterminate: 0,
    subjectBindingFailures: 0, citationBindingFailures: 0, qualifications: 'none' };
  const supported = (text: string, trace?: GamingClaimCounts) => assessGamingAnswerCoverage(text, input, knowledge,
    coverage, undefined, undefined, qualifications, trace).every(row => row.accepted);
  const finish = (text?: string) => {
    counts.qualifications = !qualifications.length ? 'none' : text ? 'preserved' : 'withheld';
    observe?.(counts);
    return text;
  };
  if (supported(answer, counts)) return finish(answer);
  const paragraphs = answer.split(/\r?\n(?:[ \t]*\r?\n)+/u);
  while (qualifications.includes(paragraphs[0])) paragraphs.shift();
  const parts = paragraphs.join('\n\n').split(/(?<=[.!?;](?: \[\d+\])?)\s+(?!\[)|(?<=\])\s+(?:and|but|then)\s+/iu);
  const visible = parts.map(part => part.replace(/^[\s>*_#-]+/u, '').replace(/[*_]/gu, ''));
  if (parts.length > 32 || parts.length < 2 || visible.some(part => GAMING_SUBJECT_LIMIT.test(part))) return finish();
  for (let index = parts.length - 1; index >= 0; index--) {
    // Do not rebind a pronoun across a removed owner.
    if (/^(?:it|its|this|these|they|their)\b/iu.test(visible[index + 1] ?? '')) continue;
    const candidate = parts.filter((_, i) => i !== index).join(' ');
    if (supported(candidate)) return finish(candidate);
  }
  const retained = parts.filter(part => supported(part)).join(' ');
  return finish(retained && supported(retained) ? retained : undefined);
}

/** The serving gate and private checkpoint replays use the same comparison.
 * Evidence IDs refer to selected support, never to model-supplied identifiers. */
export function assessGamingAnswerCoverage(answer: string, input: GamingRetrievalPolicyInput,
  knowledge: GamingStoredKnowledgeContext, coverage: GamingRequestCoverageAssessment,
  index?: GamingFreshnessEvidence, article?: GamingHybridAcceptedCandidate, qualifications?: string[],
  claimCounts?: GamingClaimCounts): GamingAnswerRequirementDecision[] {
  const requirements = buildGamingRequestRequirements(input).filter(item => item.completionTitle
    || item.relation && !['materials', 'acquisition'].includes(item.relation));
  if (!requirements.length && /^where (?:is|are) [^,;?!.\n]{1,120}\??$/iu.test(input.prompt.trim())
    && coverage.requirementSupport.length === 1 && !knowledge.evidence?.some(chunk => chunk.evidenceUnits?.length)) {
    requirements.push({ requirement: coverage.requirementSupport[0].requirement,
      relation: 'location', terms: buildGamingClaimCoverageTerms(input) });
  }
  if (!requirements.length) return [];
  const objectives = requirements.flatMap(item => item.completionTitle ? [item.completionTitle] : []);
  if (objectives.length || requirements[0].relation === 'subject') {
    // Exclude only whole, leading, independently reconstructed notices.
    // Keep the delivered answer and its presentation binding unchanged.
    const expected = new Set(qualifications ?? gamingAnswerQualifications(input, knowledge));
    const paragraphs = answer.split(/\r?\n(?:[ \t]*\r?\n)+/u);
    while (expected.delete(paragraphs[0])) paragraphs.shift();
    answer = paragraphs.join('\n\n');
  }
  // A server-rendered route numbers and cites every step. Compare complete
  // blocks to their own records. Never fall back to just the terminal key
  // for a shortened block or ignore text outside the requested objectives.
  const blocks = objectives.length && /^### [^\n]+\n1\. [^\n]+ \[\d+\]$/mu.test(answer) ? answer.split('\n\n') : undefined;
  const remaining = new Set(blocks);
  // Preserve only an exact requested title in an ownership frame. Never turn
  // a quoted command into an instruction or erase a competing heading.
  const attributed = objectives.length ? answer.replace(
    /(^[ \t]*(?:#{1,6} )?(?:(?:for|in|during) )?|\bto (?:complete|finish|beat|clear|end) )["“]([^"”\r\n]{1,120})["”](?=[,:.!]|[ \t]*(?:\[|$))/gimu,
    (match, prefix: string, title: string) => objectives.some(value => value.toLowerCase() === title.toLowerCase())
      ? prefix + title : match)
    // Preserve an invalid instruction boundary where quoted qualifiers were
    // removed. Deleting “Do not” could otherwise reverse the command.
    .replace(QUOTED_EXCERPT, ' ? ') : answer;
  const rows = citedStatements(attributed, knowledge);
  const disclaimer = rows.some(({ prose }) => GAMING_COVERAGE_DISCLAIMER.test(prose));
  const topics = requirements.filter(item => item.relation === 'patch');
  const patchCovered = !topics.length || supportedPatchAnswer(rows, topics, input, knowledge, coverage, index, article, 'answer');
  const game = input.game && gamingRegistryLiteralPattern(input.game);
  const gamePrefix = game && new RegExp('^in (?:the game )?' + game + ',\\s+', 'iu');
  const joiner = "[\\s'’-]+(?:(?:of|the|a)\\s+){0,2}";
  const subjectPattern = (item: typeof requirements[number]) => item.terms.map(gamingRegistryLiteralPattern).join(joiner);
  // A game title between a requested subject and its predicate can be
  // attribution. Keep actual locations, conditions and other games intact.
  const scopes = game ? requirements.filter(item => item.relation === 'function').map(item => ({
    item, pattern: new RegExp('^((?:the )?' + subjectPattern(item) + ') in ' + game + ' ', 'iu')
  })) : [];
  const functionRows = scopes.length ? rows.map(row => {
    for (const { item, pattern } of scopes) {
      const prose = row.prose.replace(pattern, '$1 ');
      if (prose !== row.prose && gamingMechanicClaims(prose, item, true).length) return { ...row, prose };
    }
    return row;
  }) : rows;
  const decisions = requirements.map(requirement => {
    const evidenceIds = coverage.requirementSupport.find(row => row.requirement === requirement.requirement)?.evidenceIds ?? [];
    const decision = (reason: GamingAnswerRequirementDecision['reason']) =>
      ({ requirement: requirement.requirement, evidenceIds: [...evidenceIds], accepted: reason === 'COVERED', reason });
    if (disclaimer) return decision('DISCLAIMER');
    if (requirement.relation === 'patch') return decision(patchCovered ? 'COVERED' : 'UNSUPPORTED_PATCH');
    const passages = gamingRequirementPassages(input, knowledge, coverage, requirement);
    if (!passages.length) return decision('NO_SUPPORT');
    if (requirement.relation === 'subject') return decision(subjectAnswerSupported(answer, input, knowledge, requirement, passages, claimCounts)
      ? 'COVERED' : 'UNSUPPORTED_CLAIM');
    if (requirement.completionTitle) {
      const title = requirement.completionTitle;
      // An independently requested effect is checked against its own
      // citations below. Unrelated steps still belong to this procedure.
      const procedure = functionRows.map(row => {
        const prose = gamePrefix ? row.prose.replace(gamePrefix, '') : row.prose;
        const separate = requirements.some(other => other.relation && other.relation !== 'patch'
          && gamingMechanicClaims(prose, other, true).length > 0);
        return { ...row, prose: separate ? '' : prose };
      });
      let reason: GamingAnswerRequirementDecision['reason'] = 'NO_SUPPORT';
      for (const passage of passages) {
        const eligible = passage.procedure ? [passage.procedure] : gamingEligibleCompletionProcedures(passage.text, title, passage.unitId
          ? passage.text : knowledge.evidence?.find(chunk => chunk.recordId === passage.recordId && chunk.sourceId === passage.sourceId)?.text);
        if (!eligible.length) continue;
        const source = knowledge.sources.findIndex(item => item.sourceId === passage.sourceId && item.url === passage.publicUrl) + 1;
        if (blocks) {
          if (source && eligible.some(route => route.steps.length && route.steps.every(step => step && passage.text.includes(step))
            && remaining.delete(renderGamingProcedure(title, route.steps, source)))) return decision('COVERED');
          reason = 'ACTION_MISMATCH';
          continue;
        }
        if (!procedure.some(row => row.prose && row.cited.has(passage.publicUrl))) {
          if (reason === 'NO_SUPPORT') reason = 'CITATION_MISMATCH';
          continue;
        }
        const steps = procedure.map(row => ({ prose: row.prose, cited: !!row.prose && row.cited.has(passage.publicUrl) }));
        // A terminal event may span two sentences. Credit only the complete,
        // cited ending of one unambiguous procedure. The remaining steps
        // still have to establish the objective, action and restrictions.
        const outcome = objectives.length === 1 && eligible.length === 1 && eligible[0].outcome;
        if (outcome) {
          const ending = outcome.split(/(?<=[.!?])\s+/u);
          const tail = steps.slice(-ending.length);
          if (steps.length > ending.length && tail.every((step, i) => step.cited
            && step.prose.replace(/\.$/u, '') === ending[i].replace(/\.$/u, ''))) steps.length -= ending.length;
        }
        reason = gamingCompletionAnswerDecision(steps, eligible.map(item => item.command), title, passage.text, objectives.length > 1);
        if (reason === 'COVERED') break;
      }
      return decision(reason);
    }
    const mechanic = requirement.relation === 'function';
    const effectKey = (claim: string) => mechanic ? claim.replace(/^act as:/u, 'serve as:') : claim;
    const supports = passages.map(chunk => ({ url: chunk.publicUrl, claims: gamingMechanicClaims(chunk.text, requirement, mechanic).map(effectKey) }));
    const subject = subjectPattern(requirement);
    // A singular reference may identify an unsupported follow-up. It never
    // establishes a positive claim or changes which records are eligible.
    const singular = new RegExp('^(?:each|every|an?|the) ' + requirement.terms.map(term =>
      gamingRegistryLiteralPattern(term.replace(/(?<!s)s$/iu, ''))).join(joiner) + '\\b', 'iu');
    const named = new RegExp('\\b' + subject + '\\b', 'iu');
    const label = new RegExp('^(?:#{1,6} )?(?:the )?' + subject + '[:.]?$', 'iu');
    const explanation = new RegExp('^(?:these|this|those) ' + subject + ' ', 'iu');
    const otherMechanics = mechanic ? requirements.filter(item => item !== requirement && item.relation === 'function') : [];
    let covered = false;
    let active = false;
    for (const { prose: raw, cited } of mechanic ? functionRows : rows) {
      const prose = /^in\s+/iu.test(raw) ? gamingAttributableClaimText(raw, input.game) || raw : raw;
      // Strip only the affirmative player frame. A denial following an
      // affirmative assertion cannot disappear as an unrecognized predicate.
      const framed = mechanic ? prose.replace(/^(?:you|players) can (?=use )/iu, '') : prose;
      const name = requirement.terms.join(' ');
      // An explicit claim about a different requested mechanic ends this
      // subject's scope. Its earlier evidence remains credited independently.
      if (active && otherMechanics.some(item => gamingMechanicClaims(framed, item, true).length)) active = false;
      const statement: string = active ? framed.replace(/^(?:it|they|you can)\s+(?:also\s+)?/iu, name + ' ')
        .replace(/^use (?:them|it) to /iu, 'Use ' + name + ' to ') : framed;
      const claims = gamingMechanicClaims(statement, requirement, mechanic).map(effectKey);
      for (const claim of claims) {
        const matching = supports.filter(source => source.claims.includes(claim));
        if (!matching.length) return decision('UNSUPPORTED_CLAIM');
        if (!matching.some(source => cited.has(source.url))) return decision('CITATION_MISMATCH');
      }
      if (mechanic) {
        const location = { ...requirement, relation: 'location' as const };
        const places = gamingMechanicClaims(statement, location);
        if (!requirements.some(item => item.relation === 'location') && places.some(place => !passages.some(passage =>
          cited.has(passage.publicUrl) && gamingMechanicClaims(passage.text, location).includes(place)))) return decision('UNSUPPORTED_LOCATION');
        // Check unparsed continuations, including denials, even after a
        // supported claim. A negative condition can have exact source support.
        if (!claims.length && !places.length && !label.test(statement) && (named.test(statement)
          || covered && singular.test(prose) || active && /^(?:this|that)\s+|\b(?:they|them|it)\b/iu.test(prose))) {
          // A demonstrative explanation can be outside the extracted action
          // predicate. Require the complete sentence on the same selected
          // record. It cannot establish a function or negate an earlier one.
          const explained = covered && explanation.test(prose) && !/\b(?:not|never|cannot|no longer)\b|n['’]t\b/iu.test(prose)
            && passages.some(passage => !passage.unitId && cited.has(passage.publicUrl) && knowledge.evidence?.some(chunk =>
              chunk.recordId === passage.recordId && chunk.sourceId === passage.sourceId && chunk.revisionId === passage.revisionId
              && chunk.text.split(/\n+|(?<=[.!?])\s+/u).includes(prose)));
          if (!explained) return decision('UNSUPPORTED_CLAIM');
        }
      }
      if (claims.length) {
        covered = true;
        active = true;
      }
    }
    if (!covered) return decision('MISSING_CLAIM');
    if (blocks && (mechanic || requirement.relation === 'location')) {
      for (const passage of passages) {
        const source = knowledge.sources.findIndex(item => item.sourceId === passage.sourceId && item.url === passage.publicUrl) + 1;
        for (const sentence of gamingMechanicSentences(passage.text, requirement)) {
          if (source && gamingMechanicClaims(sentence, requirement, true).length)
            remaining.delete(renderGamingEffect(sentence.trim(), source));
        }
      }
    }
    return decision('COVERED');
  });
  if (blocks && (remaining.size || new Set(blocks).size !== blocks.length)) {
    return decisions.map(row => row.accepted ? { ...row, accepted: false, reason: 'UNSUPPORTED_CLAIM' } : row);
  }
  return decisions;
}

export function gamingAnswerCoversRequest(answer: string, input: GamingRetrievalPolicyInput,
  knowledge: GamingStoredKnowledgeContext, coverage: GamingRequestCoverageAssessment,
  index?: GamingFreshnessEvidence, article?: GamingHybridAcceptedCandidate): boolean {
  return assessGamingAnswerCoverage(answer, input, knowledge, coverage, index, article).every(row => row.accepted);
}

/** Structural citation and applicability checks for the exact candidate. */
export function checkGamingAnswerIntegrity(input: {
  answer: string; prompt: string; knowledge: GamingStoredKnowledgeContext; advisory: boolean;
  leadingQualifications?: readonly string[];
}): string | undefined {
  const { answer, prompt, knowledge, advisory } = input;
  if (!answer.trim() || answer.length > MAX_GAMING_ANSWER_CHARS) return 'INVALID_ANSWER_LENGTH';
  if (contradictsActionLimit(answer, knowledge.evidence)) return 'CONTRADICTORY_ACTION';
  const selected = selectedCitationIndices(knowledge);
  if (!selected.size || selected.has(0)) return 'CITATION_PROVENANCE_MISSING';
  const numeric = [...answer.matchAll(NUMERIC_CITATION)];
  if (numeric.some(match => (match[1] ?? match[2])?.split(',').some(index => !selected.has(Number(index.trim()))))) {
    return 'CITATION_NOT_FOUND';
  }
  const selectedUrls = new Set([...selected].map(index => knowledge.sources[index - 1].url));
  if (MARKDOWN_REFERENCE_DEFINITION.test(answer)) return 'CITATION_SOURCE_MISMATCH';
  for (const match of answer.matchAll(MARKDOWN_LINK)) {
    const destination = readGamingMarkdownCitationDestination(answer.slice(match.index + match[0].length));
    if (!destination || !selectedUrls.has(destination.url)) return 'CITATION_SOURCE_MISMATCH';
    const label = match[0].slice(1, -2).trim();
    // The outer Markdown match consumes nested references. Check every
    // number that citedStatements can credit against this same destination.
    const numbers = NUMBERED_CITATION_LABEL.exec(match[0])?.[1];
    const references = numbers ? [numbers] : [...label.matchAll(NUMERIC_CITATION)].map(ref => ref[1] ?? ref[2]);
    if (references.some(list => list?.split(',').some(index => !selected.has(Number(index))
      || knowledge.sources[Number(index) - 1]?.url !== destination.url))) return 'CITATION_SOURCE_MISMATCH';
    const literalUrlLabel = /^<?(https?:\/\/[^\s<>]+)>?$/iu.exec(label)?.[1];
    if (literalUrlLabel && literalUrlLabel !== destination.url) return 'CITATION_SOURCE_MISMATCH';
  }
  const urls = gamingHybridCitationTargets(answer);
  if (urls.some(url => !selectedUrls.has(url))) return 'CITATION_SOURCE_MISMATCH';
  if (!hasCitedNumber(answer, numeric) && !urls.length && gamingQuestionRequestsCitations(prompt)) {
    return 'CITATION_NOT_FOUND';
  }
  if (advisory && !(answer.includes(GAMING_UNVERIFIED_GUIDE_WARNING) || answer.includes(GAMING_STALE_GUIDE_WARNING))) {
    return 'FRESHNESS_WARNING_REQUIRED';
  }
  if (advisory && gamingAnswerClaimsVerifiedCurrentness(answer)) return 'UNSUPPORTED_CURRENTNESS_CLAIM';
  const patches = new Set(knowledge.sources.flatMap(source => [
    source.verifiedPatchVersion, source.freshnessMetadata?.patch, source.freshnessMetadata?.currentPatch
  ]).filter((value): value is string => typeof value === 'string'));
  if (patches.size) {
    // A backend warning can compare different releases. Only its exact leading
    // paragraphs describe the evidence gap. Check every subsequent claim.
    const paragraphs = answer.split(/\r?\n(?:[ \t]*\r?\n)+/u);
    const start = paragraphs.findIndex(paragraph => !input.leadingQualifications?.includes(paragraph));
    if (start < 0) return 'INVALID_ANSWER_LENGTH';
    const prose = paragraphs.slice(start).join('\n').normalize('NFKC').replace(/[*_`]/gu, '').replace(GUIDE_PATCH_UNCERTAINTY, '.');
    for (const [, version] of prose.matchAll(ANSWER_PATCH_REFERENCE)) {
      if (!patches.has(version)) return 'UNSUPPORTED_CURRENTNESS_CLAIM';
    }
  }
}
