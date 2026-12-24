import { gamingPassageAddressesRequest, hasGamingProseConflict } from '@shared/gaming/gamingMaterialClaims.js';
import citationSyntax from '../shared/gaming/gamingCitationSyntax.json' with { type: 'json' };
import { gamingHybridCitationLinks, gamingHybridCitationTargets, readGamingMarkdownCitationDestination } from '@shared/gaming/gamingHybridPolicyCore.js';
import { GAMING_STALE_GUIDE_WARNING, GAMING_UNVERIFIED_GUIDE_WARNING, gamingAnswerClaimsVerifiedCurrentness, gamingContinuityNotice } from '@shared/gaming/gamingFreshnessDisposition.js';
import type { GamingStoredKnowledgeContext } from '@shared/gaming/gamingStoredEvidenceCore.js';
import { buildGamingRequestRequirements, buildGamingClaimCoverageTerms, gamingBoundedWords, gamingHintedRequestParts, GAMING_BALANCE_ABSENCE, gamingMechanicClaims, gamingMechanicSentences, gamingPatchClaims,
  gamingAttributableClaimText, gamingReleaseContradictsBalanceAbsence, hasGamingReleaseWideBalanceAbsence,
  gamingEligibleCompletionProcedures, gamingCompletionAnswerDecision, gamingObjectiveRowProcedure, gamingSubjectPassages, gamingClaimWords,
  gamingGuideOverviewFacts, gamingGuideOverviewTerms, gamingSubjectFacetMatches, gamingRequirementSupported, gamingTermCoverage,
  gamingBlockRestriction, gamingDetachedQualification, gamingLexicalTokens, gamingOverviewDependentLimit, gamingSourceTopicTerms, GAMING_SUBJECT_LIMIT,
  gamingSubjectFacts, gamingSubjectCountMatches, gamingSubjectDetailSupportsRequirement, gamingSubjectConversionResult,
  gamingActionInstruction, gamingCheckedLocationRequirement, gamingEarlyEquipmentUpgradePassages, gamingRecipeIdentity, gamingRequestedConditionalOutcomeMatches,
  gamingStartingActionMatches, gamingStartingActionText, selectGamingStartingExcerpt,
  requestsGamingGuideOverview,
  gamingSubjectAmount as subjectAmount, gamingSubjectLabel as subjectLabel, gamingSubjectClauses as subjectClauses,
  gamingSubjectFact as subjectFact, GAMING_SUBJECT_CONDITION as CONDITION, type GamingSubjectFact as SubjectFact,
  type GamingRetrievalPolicyInput } from '@shared/gaming/gamingRetrievalPolicy.js';
import { assessGamingRequestCoverage, type GamingRequestCoverageAssessment } from '@shared/gaming/gamingClearEvidence.js';
import type { GamingFreshnessEvidence } from '@shared/gaming/gamingFreshnessCore.js';
import type { GamingHybridAcceptedCandidate } from './gamingHybridCandidates.js';
import { gamingPlatformEvidenceMatchesRequest } from '@shared/gaming/gamingPlatformIdentity.js';
import { gamingApplicabilityAssertionContext, gamingRegistryLiteralPattern, normalizeGamingRegistryIdentity, resolveGamingRegistryGame } from '@shared/gaming/gamingGameRegistry.js';
import { gamingSubjectRowValue, matchingGamingLocationReportRows, readGamingEvidenceUnits } from '@shared/gaming/gamingStructuralEvidence.js';
import { buildGamingSourceEditionQualification } from '@shared/gaming/gamingGameIdentity.js';
import { namedVersions } from '@shared/evidence/semanticFigures.js';
import { segmentSemanticText } from '@shared/evidence/semanticText.js';
import { gamingClearHash } from '@shared/gaming/gamingClearPolicy.js';
import { buildGamingJudgeEvidence, gamingPagesReadInPart } from '@shared/gaming/gamingJudgeEvidence.js';
import type { GamingClaimDelivery } from '@shared/gaming/gamingPresentedAnswerBinding.js';
import { filterGamingDocumentInstructions } from './gamingDocumentExtraction.js';
import { gamingArticleRouteContinuation, normalizeGamingDocumentTextBlocks } from '@shared/gaming/gamingDocumentTextNormalization.js';
import type { GamingEvidenceSelection } from '@core/logic/trinityTypes.js';
import { gamingSelectionRejection } from './gamingEvidenceSelection.js';
import type { GamingCitationResolution, GamingClaimCounts, GamingClaimRejectionReason } from '@shared/gaming/liveValidationObservation.js';

export const GAMING_COVERAGE_DISCLAIMER = /\b(?:does not|doesn['’]t|do not|don['’]t|cannot|can['’]t|fails? to)\s+(?:explain|cover|describe|establish|verify|confirm|say|tell|specify)\s+(?:how (?:it|they) work|what (?:it|they) (?:does|do|is used|are used)|the (?:requested|function|purpose|mechanic)|their uses|its use)\b/iu;
const MAX_GAMING_ANSWER_CHARS = 12_000;
const MAX_GAMING_CITATION_REFERENCES = 128;
/** Beside an answer that leaves out what could not be verified. */
export const GAMING_OMITTED_DETAILS_NOTICE = 'Some details could not be verified from the selected evidence.';
/** Names what an answer leaves open, in words of the player's own. */
export const gamingUncoveredPartsNotice = (parts: readonly string[]): string => 'This answer does not cover ' + (parts.length > 1 ? 'these parts' : 'this part')
  + ' of your question: ' + parts.join('; ') + '.';
/** What a writer does with the conditions and disagreements that the reading of the evidence found. */
export const GAMING_WRITER_READING_RULES = 'Where the evidence lists conditions stated by the sources, state each one beside the fact it limits. '
  + 'Where it lists statements that do not agree, report what each source states and do not choose between them.';
export const PATCH_EXCERPT_HEADING = '### Official patch notes (selected excerpts only)';
/** The same for an answer that a model writes from these excerpts. */
export const PATCH_EXCERPT_QUALIFICATION = 'This answer covers selected excerpts of the official patch notes only. The notes may list further changes.';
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
const QUALIFIED_COMPATIBILITY_ASSERTION = /\b(?:works?|compatible|valid|verified|confirmed|applicable|supported|tested|updated|available|usable|runs?|appl(?:y|ies))\s+(?:in|on|for|to|with|by)\s+(?:(?:the\s+)?(?:released|live|current|latest|retail|production)\s+(?:patch|build|release|version|update|servers?)\b|(?:(?:game\s+)?(?:patch|version|update|release)\s+)?v?\d+(?:\.\d+){1,3}\b)/iu;
const QUALIFIED_SOURCE_DATE_ASSERTION = /\b(?:published|posted|updated|accessed|fetched|retrieved)(?:\s+(?:on|in|at))?[: \t]+(?:\d{4}\b|\d{1,2}[-/.]\d{1,2}|(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\.?\s+\d|\d{1,2}\s+(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)\p{L}*\b)/iu;
const ACQUIRED_SOURCE_DATE_LABEL = /(?:^|[ \t])(?:published at|source updated at):[ \t]*\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2}))?(?:\.(?=\s|$)|$)/gimu;
const GUIDE_PATCH_UNCERTAINTY = /(?:^|[.!?](?:\s*\[(?:sources?\s+)?\d+(?:\s*,\s*\d+)*\])?\s+|\r?\n)\s*(?:the|this)\s+guide\s+does\s+not\s+(?:establish|confirm)\s+(?:whether\s+(?:these\s+steps\s+work|(?:the|this)\s+(?:route|strategy|build)\s+works)\s+on|compatibility\s+(?:for|with|on))\s+patch\s+\d+(?:\.\d+){1,2}\.(?=\s|$)/giu;

type GamingSource = GamingStoredKnowledgeContext['sources'][number];

function selectedCitationIndices(knowledge: GamingStoredKnowledgeContext): Set<number> {
  return new Set((knowledge.evidence ?? []).map(chunk => knowledge.sources.findIndex(source =>
    source.sourceId === chunk.sourceId && source.url === chunk.publicUrl) + 1));
}

type CitationObserver = (resolution: GamingCitationResolution) => void;

function citationView(answer: string): string {
  // Keep offsets identical so display edits can use the exact original spans.
  const blank = (value: string) => value.replace(/[^\r\n]/g, ' ');
  return answer.replace(MARKDOWN_QUOTED_BLOCK, blank).replace(HTML_MARKUP, blank).replace(QUOTED_EXCERPT, blank);
}

function activeCitationReferences(view: string): RegExpExecArray[] {
  return [...view.matchAll(NUMERIC_CITATION)].filter(match =>
    (match[1] !== undefined || match[2] !== undefined) && !/[!\\]/u.test(view[match.index - 1] ?? ''));
}

function activeCitationLinks(view: string) {
  return gamingHybridCitationLinks(view).filter(link => !/[!\\]/u.test(view[link.start - 1] ?? ''));
}

function hasCitedNumber(answer: string, matches: RegExpExecArray[]): boolean {
  return matches.some(match => match[1] !== undefined
    || match[2] !== undefined && /^\s*(?:[.,;:!?\])]|$)/u.test(answer.slice(match.index + match[0].length)));
}

function citationLinkLabel(markup: string) {
  const text = markup.slice(1, -2).trim();
  const numbered = NUMBERED_CITATION_LABEL.exec(markup)?.[1];
  // The outer Markdown match consumes nested numeric references.
  const references = numbered ? [numbered] : [...text.matchAll(NUMERIC_CITATION)].flatMap(ref => {
    const reference = ref[1] ?? ref[2];
    return reference === undefined ? [] : [reference];
  });
  const url = /^<?(https?:\/\/[^\s<>]+)>?$/iu.exec(text)?.[1];
  return { text: numbered ? '' : markup.slice(1, -2), references: references.flatMap(list => list.split(',').map(Number)), url };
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
export function resolveGamingGuideCitations(answer: string, knowledge: GamingStoredKnowledgeContext, observe?: CitationObserver): string | undefined {
  const attribution = citationView(answer);
  const references = activeCitationReferences(attribution);
  const finish = (value: string) => {
    const valid = withinCitationLimit(value);
    observe?.(valid ? 'RESOLVED_VISIBLE_REFERENCE' : 'REFERENCE_LIMIT');
    return valid ? value : undefined;
  };
  if (hasCitedNumber(attribution, references)) return finish(answer);
  const selected = [...selectedCitationIndices(knowledge)];
  let resolved = '';
  let offset = 0;
  const links = activeCitationLinks(attribution);
  for (const link of links) {
    const indices = selected.filter(index => knowledge.sources[index - 1]?.url === link.url);
    if (indices.length !== 1) continue;
    resolved += `${answer.slice(offset, link.end)} [${indices[0]}]`;
    offset = link.end;
  }
  if (!offset) {
    observe?.(links.length ? 'EVIDENCE_BINDING_CONFLICT' : 'MISSING_VISIBLE_CITATION');
    return undefined;
  }
  return finish(resolved + answer.slice(offset));
}

/** One line that is a Markdown heading, only bold text, or a lead-in that ends in a colon. */
const HEADING_PARAGRAPH = /^[ \t]*(?:#{1,6}[ \t][^\n]+|\*\*[^*\n]+\*\*:?|[^\n]+:)[ \t]*$/u;

// Markup that hides text or shows something else in its place: a comment, a tag with a slash or attributes, an image, and a
// line that only defines a link.
const REPLACED_TEXT = /(?<!\\)(?:<!|<\/[a-z]|<[a-z][a-z\d-]*(?:\s[^<>]*|\/)>|!\[)/iu;

/**
 * Model prose as a player sees it, for the reviews and for delivery alike.
 * Control and format characters show nothing or reorder their neighbours, so
 * they are removed. The two joiners stay: they belong to the words of some
 * scripts. A bare name in angle brackets, such as a key, would vanish as a tag
 * and is escaped. Nothing is returned for text that carries markup whose
 * content a player does not see as the reviews read it.
 */
export function gamingVisibleProse(answer: string): string | undefined {
  const text = answer.replace(/(?![\u200C\u200D])\p{Cf}|(?![\t\n\r])\p{Cc}/gu, '')
    .replace(/(?<!\\)<([a-z][\p{L}\d +-]{0,23})>/giu, '\\<$1\\>');
  return REPLACED_TEXT.test(text) || MARKDOWN_REFERENCE_DEFINITION.test(text) ? undefined : text;
}

/** The paragraphs of an answer between the server notices that lead and end it. There is no result where one of the notices is missing. */
export function gamingAnswerParagraphs(answer: string, qualifications: readonly string[], closingNotices: readonly string[] = []): string[] | undefined {
  const paragraphs = answer.split(/\r?\n(?:[ \t]*\r?\n)+/u);
  const pending = new Set(qualifications);
  while (paragraphs.length && pending.delete(paragraphs[0])) paragraphs.shift();
  const closing = new Set(closingNotices);
  while (paragraphs.length && closing.delete(paragraphs[paragraphs.length - 1])) paragraphs.pop();
  return pending.size || closing.size ? undefined : paragraphs;
}

/** An item of a list. What stands before and after it may not be read without it. */
const LISTED_PARAGRAPH = /^[ \t>*_]*(?:[-+\u2022]\s|\*\s|\||\(?\p{N}{1,3}[.):]|step\s+#?\d)/iu;
/**
 * An answer without the paragraphs of running text that cite nothing. Nobody
 * can check them, so they are not delivered, and what is left is reviewed as
 * if it were all of the answer: a limit that stood in one of them is then
 * missing from it. There is no result where every paragraph cites something,
 * where none does, or where one of them is an item of a list.
 */
export function gamingAnswerWithoutUncitedText(answer: string, qualifications: readonly string[], closingNotices: readonly string[] = []): { answer: string; uncited: number } | undefined {
  const kept: string[] = [];
  let headings: string[] = [];
  let uncited = 0;
  for (const text of gamingAnswerParagraphs(answer, qualifications, closingNotices) ?? []) {
    if (activeCitationReferences(citationView(text)).length) {
      kept.push(...headings, text);
      headings = [];
    } else if (HEADING_PARAGRAPH.test(text)) headings.push(text);
    else if (LISTED_PARAGRAPH.test(text)) return undefined;
    else {
      // A heading belongs to the paragraph below it.
      headings = [];
      uncited++;
    }
  }
  if (headings.length) uncited++;
  return uncited && kept.length ? { uncited, answer: [...qualifications, ...kept, ...closingNotices].join('\n\n') } : undefined;
}

/** Partition every visible paragraph at its own citation boundaries. Only exact
 * server notices are outside the judgment: `qualifications` lead the answer
 * and `closingNotices` end it. Preserve the original text for semantic review,
 * including headings, examples and quoted assertions.
 * `sourceUrls` holds the address of each numbered source, in order. */
export function gamingCitedAnswerBlocks(answer: string, qualifications: readonly string[], sourceUrls: readonly string[] = [],
  closingNotices: readonly string[] = []) {
  const paragraphs = gamingAnswerParagraphs(answer, qualifications, closingNotices);
  if (!paragraphs || !withinCitationLimit(answer)) return;
  const blocks: Array<{ block: number; text: string; citations: number[] }> = [];
  let heading = '';
  for (const written of paragraphs) {
    // A heading of its own introduces the paragraph below it. It is reviewed as part of that one and has the same citation.
    const paragraph = heading + written;
    const view = citationView(paragraph);
    const refs = activeCitationReferences(view);
    if (!refs.length && HEADING_PARAGRAPH.test(written)) { heading = paragraph + '\n'; continue; }
    heading = '';
    if (!refs.length) return;
    let start = 0;
    for (let i = 0; i < refs.length; i++) {
      const text = paragraph.slice(start, refs[i].index).trim();
      if (!text || !/[\p{L}\p{N}]/u.test(text)) return;
      const citations = new Set<number>();
      do {
        const ref = refs[i];
        const numbers = (ref[1] ?? ref[2]).split(',').map(Number);
        for (const value of numbers) citations.add(value);
        start = ref.index + ref[0].length;
        // A reference written as a link to its own source, [1](address), is one
        // citation. A link to any other address claims an association the
        // reference does not have, so that answer is not put to review.
        const destination = paragraph[start] === '(' ? readGamingMarkdownCitationDestination(paragraph.slice(start + 1)) : undefined;
        if (destination) {
          if (numbers.some(value => sourceUrls[value - 1] !== destination.url)) return;
          start += 1 + destination.end;
        }
        if (!refs[i + 1] || paragraph.slice(start, refs[i + 1].index).trim()) break;
        i++;
      } while (i < refs.length);
      blocks.push({ block: blocks.length + 1, text, citations: [...citations] });
      if (blocks.length > 24) return;
    }
    // No uncited material after the last reference may escape review.
    if (!/^[\s.,!?]*$/u.test(paragraph.slice(start))) return;
  }
  return blocks.length && !heading ? blocks : undefined;
}

/** An answer cut at its references, whether or not it is fit for review. Text that no reference follows cites nothing. */
function citedAnswerParts(answer: string): Array<{ text: string; citations: number[] }> {
  const parts: Array<{ text: string; citations: number[] }> = [];
  let heading = '';
  for (const written of answer.split(/\r?\n(?:[ \t]*\r?\n)+/u)) {
    const paragraph = heading + written;
    const references = activeCitationReferences(citationView(paragraph));
    heading = !references.length && HEADING_PARAGRAPH.test(written) ? paragraph + '\n' : '';
    if (heading) continue;
    let start = 0;
    let part: (typeof parts)[number] | undefined;
    for (const reference of references) {
      const text = paragraph.slice(start, reference.index);
      // References in a row belong to the same text.
      if (!part || /[\p{L}\p{N}]/u.test(text)) parts.push(part = { text, citations: [] });
      part.citations.push(...(reference[1] ?? reference[2]).split(',').map(Number));
      start = reference.index + reference[0].length;
    }
    parts.push({ text: paragraph.slice(start), citations: [] });
  }
  return heading ? [...parts, { text: heading, citations: [] }] : parts;
}

const CLAIM_TOKEN = /"[^"\n]*"|\u201C[^\u201D\n]*\u201D|\S+/gu;
const CLAUSE_END = /[,;:\u2013\u2014]["'\u201D\u2019)\]]*$/u;
const DETERMINER = /\b(?:an?|your|their|its)\b/giu;
const ADDRESSES_PLAYER = /\byou(?:rs?)?\b/iu;
const FIRST_PERSON = /^(?:i|we)$/u;
/** Who acts in a claim, by the names that Trinity's rule knows. */
const ACTOR = /^(?:i|we|assistant|chat|chatbot|bot)$/u;
const MAX_CLAIM_TOKENS = 120;
/** How much text a rule is asked about for one answer. Three sentences from a page of 20,000 characters in the first person take a quarter. */
const MAX_RULE_CHARS = 1_000_000;
/** One spelling for the forms of a word: "saves", "saved" and "saving" name one action. */
const wordForm = (word: string) => word.length > 3 ? word.replace(/(?:ing|ed|es|(?<!s)s|e)$/u, '') : word;
/** The words of a text without its articles and possessives, and without what a contraction adds to a pronoun. Each is read by itself:
 * behind a number a word would lose its last "s", and "Gate 3 is" would not print the "is" of its own claim. */
const claimWords = (text: string) => text.split(/\s+/u).flatMap(word => gamingLexicalTokens(gamingClaimWords(word.replace(/['\u2019](?:ve|ll|d|m|re)\b/giu, ''))));

/** A short everyday word stands in almost any line and names nothing. */
const namesSomething = (word: string) => word.length > 4 || gamingSourceTopicTerms(word).length > 0;

type Rule = (text: string) => boolean;
/** A stretch of a statement and the places of the words that make it a claim. For a later action of the same actor, `after` holds the
 * words between the two actions. */
interface RuleClaim { tokens: readonly string[]; places: readonly number[]; after?: readonly string[] }
/** A line of a source, with its words in one spelling. */
interface EvidenceLine { source: number; text: string; words: ReadonlySet<string> }

/**
 * The claims that a rule finds in a statement, and what is left without them. A claim is the shortest run of words that the rule objects
 * to, less the words that the rule can spare: who is said to do what, or what is called current. It has the words up to its neighbours
 * for context. What the same actor does next is a claim of its own: "I saved the key and checked the chest" also says "I checked the
 * chest".
 */
function claimsIn(statement: string, objects: Rule): { claims: RuleClaim[]; rest: string } | undefined {
  const tokens: string[] = statement.match(CLAIM_TOKEN) ?? [];
  if (tokens.length > MAX_CLAIM_TOKENS) return;
  const says = (words: readonly string[]) => objects(words.join(' '));
  const firstClaim = (words: readonly string[], start = 0): number[] | undefined => {
    let end = start + 1;
    while (end <= words.length && !says(words.slice(start, end))) end++;
    if (end > words.length) return;
    let from = end - 1;
    while (from > start && !says(words.slice(from, end))) from--;
    let places = words.slice(from, end).map((_, at) => from + at);
    for (const at of [...places].reverse()) {
      const rest = places.filter(other => other !== at);
      if (says(rest.map(other => words[other]))) places = rest;
    }
    return places;
  };
  const found: number[][] = [];
  for (let places = firstClaim(tokens); places; places = firstClaim(tokens, places[0] + 1)) found.push(places);
  const claims = found.flatMap((places, index): RuleClaim[] => {
    const end = places[places.length - 1] + 1;
    const since = Math.min(places[0], (found[index - 1]?.at(-1) ?? -1) + 1);
    const until = found.find(next => next[0] >= end)?.[0] ?? tokens.length;
    // The actor stands before his action or, as in "since the update the assistant", behind the word that makes the claim.
    const actor = places.filter(at => claimWords(tokens[at]).every(word => ACTOR.test(word)));
    const leads = [...places.slice(0, -1).map((_place, count) => places.slice(0, count + 1)), ...(actor.length && actor.length < places.length ? [actor] : [])];
    const later = tokens.slice(end, until).flatMap((_, at): RuleClaim[] => {
      const action = tokens.slice(end + at, until);
      const shared = leads.map(lead => [...lead.map(place => tokens[place]), ...action]).find(says);
      return shared ? [{ tokens: shared, places: firstClaim(shared)!, after: tokens.slice(end, end + at).flatMap(claimWords) }] : [];
    });
    return [{ tokens: tokens.slice(since, until), places: places.map(at => at - since) }, ...later];
  });
  return { claims, rest: tokens.filter((_, at) => !found.some(places => places.includes(at))).join(' ') };
}

/** Whether a claim calls a numbered release the current one ("the latest patch is 1.4") or says that something works on it ("works on patch
 * 1.4"). The first is known from the publisher's index, and the second was checked by nobody. A guide can attest to neither. */
function namesRelease({ tokens, places }: RuleClaim): boolean {
  const claim = places.map(at => tokens[at]).join(' ');
  const stretch = tokens.slice(places[0], places[places.length - 1] + 1).join(' ');
  return /\d/u.test(claim) && gamingAnswerClaimsVerifiedCurrentness(claim)
    || QUALIFIED_COMPATIBILITY_ASSERTION.test(stretch) && namedVersions(stretch).length > 0;
}

/**
 * Whether a line prints a claim that a rule finds in a statement.
 * - The rule finds a claim with the same words in the line, in any form of the words. They belong together there: "I saved the villagers
 *   while the merchant checked the gate" prints neither "I checked the gate" nor "I saved the villagers and checked the gate".
 * - The line names what the claim is about: "I saved the red key for the last door" does not print "I saved your settings for the last
 *   door", and "The gate is now live" does not print "This guide is now live".
 */
function printsClaim(claim: RuleClaim, statement: string, line: EvidenceLine, claimsOf: (text: string) => readonly RuleClaim[]): boolean {
  const { tokens, places, after } = claim;
  const claimed = places.flatMap(at => claimWords(tokens[at]));
  if (namesRelease(claim) || !claimed.every(word => line.words.has(wordForm(word))) || !namesTopic(claim, claimed, statement, line)) return false;
  const forms = new Map(places.flatMap(at => (tokens[at].match(/[\p{L}\p{N}]+/gu) ?? []).map(word => [wordForm(word.toLowerCase()), word])));
  const plain = line.text.replace(/["\u201C\u201D]/gu, ' ');
  const same = (other: RuleClaim) => {
    const words = new Set(other.places.flatMap(at => claimWords(other.tokens[at])).map(wordForm));
    // Which of the small words belongs to a claim depends on the order of the sentence. It is enough that the line has them.
    return claimed.every(word => words.has(wordForm(word)) || word.length < 4 && !FIRST_PERSON.test(word))
      && (!other.after || after?.every(word => other.after!.includes(word)));
  };
  return [plain, plain.replace(/[\p{L}\p{N}]+/gu, word => forms.get(wordForm(word.toLowerCase())) ?? word)].flatMap(text => [text, text.replace(DETERMINER, 'the')])
    .some(text => claimsOf(text).some(same));
}

/** Whether a line names what a claim is about. `claimed` holds the words of the claim itself. */
function namesTopic({ tokens, places }: RuleClaim, claimed: readonly string[], statement: string, line: EvidenceLine): boolean {
  const isPrinted = (word: string) => line.words.has(wordForm(word));
  let clause = 0;
  const clauses = tokens.map(token => CLAUSE_END.test(token) ? clause++ : clause);
  const beside = tokens.map((token, at) => ({ token, at })).filter(({ at }) => !places.includes(at) && places.some(place => clauses[place] === clauses[at]));
  // What an "I" did with the things of the player, as in "I saved your loadout", no page can know. A quotation mark makes it somebody's line.
  if (/^i\b/iu.test(tokens[places[0]]) && beside.some(({ token, at }) => at > places[places.length - 1] && /^\W*yours?\b/iu.test(token))) return false;
  // A narrator tells of his own play. A first person that turns to the player is this service, unless the line turns to its reader too.
  if (claimed.some(word => FIRST_PERSON.test(word)) && beside.some(({ token }) => ADDRESSES_PLAYER.test(token)) && !ADDRESSES_PLAYER.test(line.text)) return false;
  const naming = (within: (at: number) => boolean) => beside.filter(({ at }) => within(at)).flatMap(({ token }) => claimWords(token)).filter(namesSomething);
  const [before, behind] = [naming(at => at < places[0]), naming(at => at > places[places.length - 1])];
  // What is called current stands before the word for it.
  if (before.length && !claimed.some(word => ACTOR.test(word))) return isPrinted(before[before.length - 1]);
  // What somebody acts on stands first behind the action, or before it where he is named last: "is saved by the assistant".
  if (behind.length && ACTOR.test(claimed[0])) return isPrinted(behind[0]);
  if (before.length && ACTOR.test(claimed[claimed.length - 1])) return before.some(isPrinted);
  // A claim that names nothing else, such as "This guide is current", speaks of the answer itself.
  return ([behind, before, naming(() => true)].find(words => words.length)
    ?? claimWords(statement).filter(word => word.length > 3 && !claimed.includes(word))).some(isPrinted);
}

/**
 * Whether an answer makes a claim that a wording rule recognizes and that no line it cites prints. A guide has a narrator, a game can
 * have an assistant, and a gate can be "live". Such a sentence reports its page and belongs to the reviews. A claim that no cited line
 * prints is the answer's own, and the rule decides about it as before.
 */
export function gamingClaimsBeyondEvidence(answer: string, knowledge: GamingStoredKnowledgeContext, objects: Rule): boolean {
  if (!objects(answer)) return false;
  // A page can speak in the first person on every line. Each line is taken apart once, and an answer that takes too much work is refused.
  let read = 0;
  const rule: Rule = text => (read += text.length) <= MAX_RULE_CHARS && objects(text);
  const known = new Map<string, readonly RuleClaim[]>();
  const claimsOf = (text: string) => {
    const claims = known.get(text) ?? claimsIn(text, rule)?.claims ?? [];
    known.set(text, claims);
    return claims;
  };
  // A heading is a statement of its own.
  const statements = (text: string) => segmentSemanticText(text).flatMap(segment => segment.text.split('\n'));
  const lines = (buildGamingJudgeEvidence(knowledge) ?? []).flatMap(({ sourceNumber, text }) => statements(text)
    .map((line): EvidenceLine => ({ source: sourceNumber, text: line, words: new Set(claimWords(line).map(wordForm)) })));
  const rest = citedAnswerParts(answer).flatMap(({ text, citations }) => {
    const cited = lines.filter(line => citations.includes(line.source));
    return !cited.length ? [text] : statements(text).map(statement => {
      const found = rule(statement) ? claimsIn(statement, rule) : undefined;
      return found?.claims.every(claim => cited.some(line => printsClaim(claim, statement, line, claimsOf))) ? found.rest : statement;
    });
  });
  // The rule is asked again about the whole answer without what its lines print. Nothing else that it recognizes escapes it.
  return read > MAX_RULE_CHARS || objects(rest.join('\n'));
}

/** Whether a text that a wording rule recognizes is about something that a line it cites names, beside the words of the rule. */
export function gamingCitedLinesName(answer: string, knowledge: GamingStoredKnowledgeContext, recognizes: Rule): boolean {
  const evidence = buildGamingJudgeEvidence(knowledge) ?? [];
  return citedAnswerParts(answer).some(({ text, citations }) => {
    const named = new Set(evidence.filter(passage => citations.includes(passage.sourceNumber)).flatMap(passage => claimWords(passage.text)).map(wordForm));
    return Boolean(claimsIn(text, recognizes)?.claims.some(({ tokens, places }) => tokens.some((token, at) => !places.includes(at)
      && claimWords(token).some(word => namesSomething(word) && named.has(wordForm(word))))));
  });
}

/** Source aliases bind the exact selected identity and revision set. The model
 * supplies associations; the existing claim checks establish factual support.
 * `excluded` holds the sources that the evidence reading left out. */
export function createGamingProseCitations(input: GamingRetrievalPolicyInput, knowledge: GamingStoredKnowledgeContext,
  observe: CitationObserver, allowBroadOverview = false, semanticReview = false, excluded: ReadonlySet<number> = new Set()):
  (GamingEvidenceSelection & { matchesEvidence: () => boolean; answeredNothing: () => boolean }) | undefined {
  const coverage = assessGamingRequestCoverage(input, knowledge);
  // A reviewed answer is assessed against the request by its meaning. Word
  // overlap between the question and the evidence does not refuse it here.
  if (!coverage.coverageSatisfied && !semanticReview) return;
  const requirements = semanticReview ? [] : gamingAnswerRequirements(input, knowledge, coverage);
  const broadOverview = !semanticReview && allowBroadOverview && !requirements.length && isGamingBroadOverview(input, coverage);
  if (!semanticReview && (!broadOverview && !requirements.length || requirements.some(requirement => requirement.relation === 'patch'))) return;
  // Only a source the reviewer is shown can be cited in a reviewed answer.
  const selected = semanticReview ? new Set(buildGamingJudgeEvidence(knowledge)?.map(passage => passage.sourceNumber).filter(number => !excluded.has(number)))
    : selectedCitationIndices(knowledge);
  if (!selected.size || selected.has(0)) return;
  const bindingHash = () => gamingClearHash([
    knowledge.sources.map(source => [source.sourceId, source.url]),
    knowledge.evidence?.map(record => [record.sourceId, record.publicUrl, record.recordId, record.revisionId])
  ]);
  const orderedBinding = bindingHash();
  const matchesEvidence = () => bindingHash() === orderedBinding;
  const catalog = [...selected].sort((a, b) => a - b).map(sourceNumber => {
    const source = knowledge.sources[sourceNumber - 1];
    const records = knowledge.evidence!.filter(record => record.sourceId === source.sourceId && record.publicUrl === source.url)
      .map(record => [record.recordId, record.revisionId]);
    return { id: 'source_' + gamingClearHash([source.sourceId, source.url, records]).slice(0, 24), sourceNumber };
  });
  const numbersById = new Map(catalog.map(item => [item.id, item.sourceNumber]));
  if (numbersById.size !== catalog.length) return;
  const reject = (resolution: GamingCitationResolution): never => {
    observe(resolution);
    throw new Error('Gaming citation association rejected');
  };
  let answeredNothing = false;
  const renderBlock = (prose: string, numbers: number[]) => {
    const view = citationView(prose);
    const links = activeCitationLinks(view);
    const references = activeCitationReferences(view);
    if (numbers.some(number => !selected.has(number))) return reject('UNKNOWN_SOURCE_IDENTIFIER');
    for (const reference of references) {
      const values = (reference[1] ?? reference[2]).split(',').map(Number);
      if ((broadOverview || semanticReview) && values.some(value => !selected.has(value))) return reject('UNKNOWN_SOURCE_IDENTIFIER');
      if (values.some(value => selected.has(value) && !numbers.includes(value))) return reject('EVIDENCE_BINDING_CONFLICT');
    }
    for (const link of links.reverse()) {
      if (!numbers.some(number => knowledge.sources[number - 1].url === link.url)) return reject('SOURCE_IDENTITY_MISMATCH');
      const markup = view.slice(link.start, link.end).match(MARKDOWN_LINK)?.[0];
      const label = markup ? citationLinkLabel(prose.slice(link.start, link.start + markup.length)) : undefined;
      if (label && (label.url && label.url !== link.url || label.references.some(number =>
        selected.has(number) && (!numbers.includes(number) || knowledge.sources[number - 1].url !== link.url)))) {
        return reject('SOURCE_IDENTITY_MISMATCH');
      }
      const trailing = /^[\s.!?,;:]*$/u.test(prose.slice(link.end));
      const displayLabel = label?.text.trim();
      const referenceLabel = trailing && displayLabel && (/^(?:source|reference|citation|guide)$/iu.test(displayLabel)
        || numbers.some(number => knowledge.sources[number - 1].url === link.url
          && knowledge.sources[number - 1].title === displayLabel));
      prose = prose.slice(0, link.start) + (label && !label.url && !referenceLabel ? label.text : '') + prose.slice(link.end);
    }
    for (const reference of activeCitationReferences(citationView(prose)).reverse()) {
      const before = prose.slice(0, reference.index);
      const after = prose.slice(reference.index + reference[0].length);
      // A marker removed from inside a sentence leaves one space there, not two.
      prose = before + (/[ \t]$/u.test(before) ? after.replace(/^[ \t]+/u, '') : after);
    }
    const body = prose.trim().replace(/[ \t]+([.!?,;:])/gu, '$1');
    if (!body || /\bsource_[a-f\d]{24}\b/iu.test(body)) return reject('MISSING_EVIDENCE_ASSOCIATION');
    return { body: body + ' [' + numbers.join(', ') + ']', visible: references.length > 0 || links.length > 0 };
  };
  return {
    matchesEvidence,
    answeredNothing: () => answeredNothing,
    sourceCatalog: 'Verified citation bindings:\n' + JSON.stringify(catalog),
    instructions: 'Return the guide only as the required JSON. In each block, write one independently attributable paragraph or Markdown list, '
      + 'with sourceIds from Verified citation bindings that support every gameplay assertion in that block. Keep qualifications beside the facts they constrain. '
      + 'Different supporting sources need separate blocks. The catalog links identifiers to the Source numbers in the evidence. '
      + 'Use sourceIds instead of printing numbers, URLs, source names or the IDs in the text. '
      + (semanticReview
        ? 'Answer in your own words, from what the cited sources state. Wording, order and layout are yours to choose. The facts are not: '
          + 'keep each subject, prerequisite, condition, limit, version, count, order and exception as its source gives it, in each self-contained block. '
          + 'Write a number only when a source states that number. Answer every part of the question the sources answer. '
          + 'Leave out a part they do not answer: do not guess, generalise or fill it in. Add no greeting, closing remark or advice of your own. ' + GAMING_WRITER_READING_RULES + ' '
        : broadOverview
        ? 'Use one independent gameplay claim per block. Name the requested gameplay subject in each claim. Omit headings and introductory prose. '
          + 'For mechanics the source describes in prose, use its full gameplay sentence with any conditions intact. '
        : 'Put any heading inside its relevant block. ')
      + 'Omit unsupported claims. These binding instructions govern citations in place of the earlier visible citation instructions.',
    format: { type: 'json_schema', json_schema: { name: 'gaming_prose_citations_v1', strict: true, schema: {
      type: 'object', additionalProperties: false, required: ['blocks'], properties: { blocks: { type: 'array', items: {
        type: 'object', additionalProperties: false, required: ['text', 'sourceIds'], properties: {
          text: { type: 'string' }, sourceIds: { type: 'array', items: { type: 'string', enum: [...numbersById.keys()] } }
        }
      } } }
    } } },
    render(candidate) {
      if (!matchesEvidence()) return reject('EVIDENCE_BINDING_CONFLICT');
      // Conventional prose remains subject to the same legacy citation and
      // claim checks. It earns no structured association.
      if (!candidate.trimStart().startsWith('{')) {
        if (semanticReview) return reject('MISSING_EVIDENCE_ASSOCIATION');
        if (/\bsource_[a-f\d]{24}\b/iu.test(candidate)) return reject('MISSING_EVIDENCE_ASSOCIATION');
        return candidate.trim();
      }
      if (candidate.length > MAX_GAMING_ANSWER_CHARS * 2) return reject('REFERENCE_LIMIT');
      let carrier: { blocks?: unknown };
      try { carrier = JSON.parse(candidate); } catch { return reject('MISSING_EVIDENCE_ASSOCIATION'); }
      if (!carrier || Object.keys(carrier).length !== 1 || !Array.isArray(carrier.blocks) || !carrier.blocks.length) {
        // The reviewed writer leaves out what its sources do not answer. An
        // empty list reports that they answer no part of the question.
        answeredNothing = semanticReview && Boolean(carrier) && Object.keys(carrier).length === 1 && Array.isArray(carrier.blocks);
        return reject('MISSING_EVIDENCE_ASSOCIATION');
      }
      if (carrier.blocks.length > MAX_GAMING_CITATION_REFERENCES) return reject('REFERENCE_LIMIT');
      let referenceCount = 0;
      let missingMarker = false;
      const bodies = carrier.blocks.map(block => {
        if (!block || typeof block !== 'object' || Object.keys(block).length !== 2 || typeof block.text !== 'string' || !block.text.trim()
          || !Array.isArray(block.sourceIds) || !block.sourceIds.length) return reject('MISSING_EVIDENCE_ASSOCIATION');
        referenceCount += block.sourceIds.length;
        if (referenceCount > MAX_GAMING_CITATION_REFERENCES) return reject('REFERENCE_LIMIT');
        const numbers: Array<number | undefined> = block.sourceIds.map((id: unknown) => typeof id === 'string' ? numbersById.get(id) : undefined);
        if (numbers.some(number => number === undefined)) return reject('UNKNOWN_SOURCE_IDENTIFIER');
        const bound = Array.from(new Set(numbers as number[])).sort((a, b) => a - b);
        // A binding scopes to each paragraph in the block. Keeping them
        // independent prevents a citation from drifting through later edits.
        return block.text.trim().split(/\r?\n(?:[ \t]*\r?\n)+/u).map((paragraph: string) => {
          const rendered = renderBlock(paragraph, bound);
          missingMarker ||= !rendered.visible;
          return rendered.body;
        }).join('\n\n');
      });
      const answer = bodies.join('\n\n');
      if (answer.length > MAX_GAMING_ANSWER_CHARS || !withinCitationLimit(answer)) return reject('REFERENCE_LIMIT');
      observe(missingMarker ? 'RESOLVED_ASSOCIATION_WITHOUT_MARKER' : 'RESOLVED_ASSOCIATION');
      return answer;
    }
  };
}

/** Partial coverage is server-owned acquisition metadata. */
export function isGamingSourcePartiallyExtracted(source: GamingSource): boolean {
  const assessment = source.clearSourceAssessment;
  return source.freshnessMetadata?.partialExtraction === true
    || assessment?.findings.some(finding => finding.code === 'EXTRACTION_PARTIAL') === true
    || Object.values(assessment?.dimensionScores ?? {}).some(dimension => dimension.reasonCodes.includes('EXTRACTION_PARTIAL'));
}

export const PARTIAL_EXTRACTION_QUALIFICATION = 'Some selected source material was only partially extracted. This answer is limited to the intact passages available for review.';
/** For a page that holds more than the reading and the reviews were shown. */
export const PARTIAL_PAGE_QUALIFICATION = 'A page that this answer rests on is longer than the part that was read. It can state conditions that this answer does not mention.';

/** Use the same selected source metadata for delivery and coverage. */
export function gamingAnswerQualifications(input: GamingRetrievalPolicyInput, knowledge: GamingStoredKnowledgeContext,
  advisory?: string, scopedNotice?: string): string[] {
  const edition = [...new Set(knowledge.sources.map(source =>
    buildGamingSourceEditionQualification(typeof source.freshnessMetadata?.edition === 'string'
      ? source.freshnessMetadata.edition : undefined, input)).filter(Boolean))].join(' ');
  return [scopedNotice ?? '', advisory ?? edition, gamingContinuityNotice(knowledge.sources),
    knowledge.sources.some(isGamingSourcePartiallyExtracted) ? PARTIAL_EXTRACTION_QUALIFICATION : '',
    gamingPagesReadInPart(knowledge) ? PARTIAL_PAGE_QUALIFICATION : ''].filter(Boolean);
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

function isSelectedCitationLabel(label: string, source: GamingSource): boolean {
  const locator = /^(?:chapter|section|part) \d{1,4} (?:guide|walkthrough|source|reference)$/iu.test(label);
  return locator && new RegExp('\\b' + gamingRegistryLiteralPattern(label) + '\\b', 'iu').test(source.snippet);
}

/** Keep links beside their claims, including a citation just after a full stop.
 * A sole citation may cover a paragraph or list. Never pool distinct citations. */
function citedStatements(answer: string, knowledge: GamingStoredKnowledgeContext, keepLabels = false, inheritTrailingGroup = false) {
  let text = keepLabels ? answer : gamingUnquotedText(answer);
  const view = citationView(text);
  const selected = selectedCitationIndices(knowledge);
  for (const link of activeCitationLinks(view).reverse()) {
    const markup = text[link.start] === '[' ? text.slice(link.start, link.end).match(MARKDOWN_LINK)?.[0] : undefined;
    // Keep linked subject names. A citation number is metadata, never a claim amount.
    const numberedLabel = markup && NUMBERED_CITATION_LABEL.exec(markup)?.[1];
    let label = markup && !numberedLabel ? markup.slice(1, -2) : '';
    const sources = knowledge.sources.flatMap((source, index) => source.url === link.url ? [index + 1] : []);
    // URL-only references cannot choose between two distinct source identities.
    const explicit = text.slice(link.end).match(/^\s*\[(\d+)\]/u)?.[1];
    const number = sources.length === 1 ? sources[0] : explicit && sources.includes(Number(explicit)) ? Number(explicit) : 0;
    // Preserve inline linked prose. Only detach a trailing, evidenced source locator.
    if (number && selected.has(number) && label
      && /[.!?](?:[ \t]*\[\d+\])*[ \t]+$/u.test(text.slice(0, link.start))
      && /^[\s.!?,;:]*(?:\[\d+\][\s.!?,;:]*)*$/u.test(text.slice(link.end).split(/\r?\n[ \t]*\r?\n/u, 1)[0])
      && isSelectedCitationLabel(label, knowledge.sources[number - 1])) label = '';
    text = text.slice(0, link.start) + label + ' [' + (numberedLabel || number) + ']' + text.slice(link.end);
  }
  const active = new Set(activeCitationReferences(citationView(text)).map(match => match.index));
  for (const match of [...text.matchAll(NUMERIC_CITATION)].reverse()) {
    if ((match[1] !== undefined || match[2] !== undefined) && !active.has(match.index)) {
      text = text.slice(0, match.index) + text.slice(match.index + match[0].length);
    }
  }
  // The structured renderer appends one association to the end of each
  // paragraph. Count markers, not the number of sources inside that marker.
  const groups = inheritTrailingGroup ? activeCitationReferences(citationView(text)) : [];
  const [group] = groups;
  const paragraphNumbers = groups.length === 1 && !text.slice(group.index + group[0].length).trim()
    ? new Set((group[1] ?? group[2]).split(',').map(Number)) : undefined;
  text = text.replace(NUMERIC_CITATION, (_, first, second) => '[' + (first ?? second ?? '') + ']')
    .replace(/\bver\.(?=\s+\d)/giu, 'ver')
    .replace(/([.!?])((?:[ \t]*\[\d+(?:\s*,\s*\d+)*\])+)\.?/gu, ' $2$1')
    .replace(/^[ \t]*(?:[-*+•]|\d+[.)])\s+(?:\[[ xX]\]\s+)?/gmu, '');
  const numbers = (value: string) => new Set([...value.matchAll(NUMERIC_CITATION)].flatMap(match =>
    match[1].split(',').map(Number)));
  const urls = (indices: Set<number>) => new Set([...indices].map(index => knowledge.sources[index - 1]?.url));
  const allNumbers = numbers(text);
  const all = urls(allNumbers);
  return text.split(/\n+|(?<=[.!?;])\s+|(?<=\])\s+(?:and|but|then)\s+/iu).map(line => {
    const directNumbers = numbers(line);
    const cited = urls(directNumbers);
    const prose = line.replace(NUMERIC_CITATION, ' ').replace(/[*_]/gu, '').replace(/[ \t]+/gu, ' ').replace(/ +([.!?])/gu, '$1').trim();
    const citedNumbers = paragraphNumbers ?? (directNumbers.size || allNumbers.size !== 1 ? directNumbers : allNumbers);
    return { prose, cited: cited.size || all.size !== 1 ? cited : all, direct: cited, directNumbers, citedNumbers };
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

/** The adapter's verified platform field follows its label on the same line,
 * or on the next line when the label is its own paragraph. */
function replacePatchPlatformField(text: string, platformText: string, replacement: string): string {
  const field = new RegExp('Targeted Platforms[ \\n]' + platformText.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&'), 'u');
  return text.replace(field, () => replacement);
}

/** A cited fix cannot certify a release-wide negative from a selected excerpt.
 * Only the live, content-bound companion can supply this additional check. */
function permitsPatchAbsence(prose: string, article: GamingHybridAcceptedCandidate | undefined, hasFix: boolean): boolean {
  const doc = article?.document;
  if (!doc || doc.metrics.truncated || doc.metrics.instructionFiltered || doc.currentnessDocument?.status !== 'complete'
    || doc.currentnessDocument.adapterId !== 'patch-article-v1'
    || doc.evidenceUnits?.some(unit => unit.integrity.status !== 'complete')) return false;
  const header = doc.currentnessDocument.platformText;
  const text = header ? replacePatchPlatformField(doc.text, header, '') : doc.text;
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
  // The adapter verified the full platform field. Keep it as a boundary
  // even when the HTML title immediately precedes it without punctuation.
  return replacePatchPlatformField(text, metadata.platformText, '\n').replace(/(^|[.!?\n])\s*(?:main update additions\s+)?bug fixes\s+/giu, '$1\n').trim();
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
  coverage: GamingRequestCoverageAssessment, requirement: ReturnType<typeof buildGamingRequestRequirements>[number],
  topicRecords = false) {
  const ids = coverage.requirementSupport.find(row => row.requirement === requirement.requirement)?.evidenceIds ?? [];
  const unitIds = coverage.requirementUnitSupport?.find(row => row.requirement === requirement.requirement)?.evidenceUnitIds;
  return (knowledge.evidence ?? []).filter(chunk => ids.includes(chunk.recordId)).flatMap(chunk => {
    // A topic names no field, so coverage lists no rows for it. A passage
    // selection is offered each whole row of the supported record instead.
    const fields = chunk.evidenceUnits?.length ? chunk.evidenceUnits.filter(unit => unitIds ? unitIds.includes(unit.id) : topicRecords)
      .flatMap<{ text: string; unitId: string; procedure: ReturnType<typeof gamingObjectiveRowProcedure>; subjectValue?: string }>(unit => {
        if (!unitIds) return [{ text: unit.text, unitId: unit.id, procedure: undefined }];
        const procedure = requirement.completionTitle ? gamingObjectiveRowProcedure(unit, requirement.completionTitle) : undefined;
        const subjectValue = requirement.relation === 'subject' && gamingSubjectRowValue(unit, requirement.terms);
        if (subjectValue) return [{ text: unit.text, unitId: unit.id, procedure, subjectValue }];
        return procedure ? [{ text: unit.text, unitId: unit.id, procedure }]
          : unit.fields.map(field => ({ text: field.value, unitId: unit.id, procedure }));
      })
      : [{ text: requirement.relation === 'patch' || requirement.relation === 'subject' ? chunk.text
        : gamingAttributableClaimText(chunk.text, input.game, { completion: Boolean(requirement.completionTitle) }), unitId: undefined, procedure: undefined }];
    return fields.map(field => ({ ...field, publicUrl: chunk.publicUrl, sourceId: chunk.sourceId, headingPath: chunk.headingPath,
      revisionId: chunk.revisionId, recordId: chunk.recordId }));
  });
}

export interface GamingAnswerRequirementDecision {
  requirement: string;
  evidenceIds: string[];
  accepted: boolean;
  reason: 'COVERED' | 'NOT_ASSESSED' | 'DISCLAIMER' | 'UNSUPPORTED_PATCH' | 'NO_SUPPORT' | 'CITATION_MISMATCH'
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

type ClaimDisposition = 'unsupported' | 'supported' | 'contradicted' | 'indeterminate' | 'not_assessed';
type SubjectEvidence = { fact: SubjectFact; source: number; recordId: string; unitId: string | undefined; labels?: string[] };

const MAX_SUBJECT_CLAIMS = 64;
const INVERTED_COUNT = /^([\p{L}\p{N}.]+ (?:progression )?\p{L}+) (?:make up|constitute|comprise) (?:the )?(.+?)\.?$/iu;
const EXISTENTIAL_COUNT = /^there are ([\p{L}\p{N}.]+ (?:progression )?\p{L}+) in (?:the )?(.+?)\.?$/iu;
const FRONTED_CONDITION = /^((?:only if|if|when|unless) [^,;.!?]{1,100}),\s+([^,;.!?]+)[.!]?$/iu;

/** Only use boundaries supplied by the selected evidence. For an inline
 * source list without labeled rows, preserve the intact enumeration. */
function matchesSubjectList(claim: string, evidence: SubjectEvidence): boolean {
  if (evidence.fact.relation !== 'classification') return false;
  if (!evidence.labels) return claim.replace(/, +and /gu, ' and ') === evidence.fact.values.replace(/, +and /gu, ' and ');
  const remaining = new Set(evidence.labels);
  if (remaining.size !== evidence.labels.length) return false;
  let text = claim;
  while (remaining.size) {
    const label = [...remaining].find(value => text === value || text.startsWith(value + ',') || text.startsWith(value + ' and '));
    if (!label) return false;
    remaining.delete(label);
    text = text.slice(label.length);
    if (remaining.size) {
      const separator = /^(?:, *(?:and )?| and )/u.exec(text);
      if (!separator) return false;
      text = text.slice(separator[0].length);
    }
  }
  return !text;
}

/** Reordering an ambiguous enumeration proves no conflict. Distinct terms
 * in two closed classifications establish a competing value. */
function subjectListTerms(values: string): string {
  return (values.match(/[\p{L}\p{N}]+/gu) ?? []).filter(word => word !== 'and').sort().join(' ');
}

function negatesSubjectCount(statement: SubjectFact, count: SubjectFact): boolean {
  return count.relation === 'count' && statement.relation === 'statement' && statement.negative
    && statement.condition === count.condition && statement.predicate === 'has ' + count.value + ' ' + count.unit;
}

function compareSubjectFact(claim: SubjectFact, evidence: SubjectEvidence): ClaimDisposition {
  const fact = evidence.fact;
  if (negatesSubjectCount(claim, fact) || negatesSubjectCount(fact, claim)) return 'contradicted';
  if (claim.relation === 'count' && fact.relation === 'count' && claim.unit === fact.unit && claim.condition === fact.condition) {
    return claim.value === fact.value ? 'supported' : 'contradicted';
  }
  if (claim.relation === 'classification' && fact.relation === 'classification'
    && claim.attribute === fact.attribute && claim.classification === fact.classification) {
    // Inline conjunctions do not establish how many entries the source
    // denotes. Only a declared count or independently labeled rows can.
    const size = evidence.labels?.length ?? fact.count;
    if (fact.inclusive && !claim.inclusive && fact.count === undefined) return 'indeterminate';
    if (fact.count !== undefined && fact.count !== size) return 'indeterminate';
    if (claim.count !== undefined && size !== undefined && size !== claim.count) return 'contradicted';
    if (claim.count !== undefined && size === undefined) return 'indeterminate';
    if (matchesSubjectList(claim.values, evidence)) return 'supported';
    return evidence.labels || !claim.inclusive && !fact.inclusive && subjectListTerms(claim.values) !== subjectListTerms(fact.values)
      ? 'contradicted' : 'indeterminate';
  }
  if (claim.relation === 'change' && fact.relation === 'change' && claim.attribute === fact.attribute && claim.scope === fact.scope
    && (claim.possible || !fact.possible)) return 'supported';
  if ((claim.relation === 'statement' || claim.relation === 'requirement')
    && (fact.relation === 'statement' || fact.relation === 'requirement') && claim.predicate && claim.predicate === fact.predicate
    && claim.condition === fact.condition) return claim.negative === fact.negative ? 'supported' : 'contradicted';
  return 'indeterminate';
}

function projectSubjectEvidence(input: GamingRetrievalPolicyInput, knowledge: GamingStoredKnowledgeContext,
  requirement: ReturnType<typeof buildGamingRequestRequirements>[number], passages: ReturnType<typeof gamingRequirementPassages>): SubjectEvidence[] {
  const owner = requirement.terms.map(gamingRegistryLiteralPattern).join('[\\s-]+');
  // A source can place the owner in the material relationship rather than
  // at the start of the sentence. Preserve the entire value and its limits.
  const materialScope = new RegExp('(^|\\n|(?<=[.!?;])\\s+)(?:for (?:the )?' + owner
    + ',\\s*(?:the )?required materials are|(?:the )?materials required for (?:the )?' + owner + ' are)\\s+', 'giu');
  return passages.flatMap(passage => {
    const source = knowledge.sources.findIndex(item => item.sourceId === passage.sourceId && item.url === passage.publicUrl) + 1;
    if (!source) return [];
    const text = passage.text.replace(materialScope, (_, boundary: string) => boundary + requirement.terms.join(' ') + ' requires ');
    const details = 'subjectValue' in passage && passage.subjectValue ? [passage.subjectValue]
      : gamingSubjectPassages(text, requirement.terms, input.game, input.requestedVersion, passage.headingPath).map(item => item.detail);
    return details.flatMap(detail => {
      return gamingSubjectFacts(detail).map(entry => ({ ...entry, source,
        recordId: passage.recordId, unitId: passage.unitId }));
    });
  });
}

/** A shared citation must close its own paragraph or labeled list. */
/** An uncited capability notice does not assert a gameplay fact or establish its source. */
function isGamingCapabilityNotice(row: { prose: string; directNumbers: ReadonlySet<number> }): boolean {
  return row.directNumbers.size === 0
    && /^(?:i|we) can(?:not|['’]t) (?:browse (?:the web|for additional sources)(?: here)?|verify live game state(?: or platform availability)? here|answer this question in full|execute actions here|save information here)\.$/iu.test(row.prose);
}

function subjectCitationRows(answer: string, knowledge: GamingStoredKnowledgeContext) {
  return answer.split(/\r?\n(?:[ \t]*\r?\n)+/u).flatMap((paragraph, paragraphIndex) => {
    const lists = paragraph.replace(/(:[*_]*)[ \t]*((?:\r?\n[ \t]*[-*+•] [^\r\n]+)+)/gu,
      (_, label: string, items: string) => label + ' ' + items.trim().replace(/^[-*+•] /u, '')
        .replace(/\r?\n[ \t]*[-*+•] /gu, ', '));
    // A capability denial can introduce a cited recommendation on the same
    // line. Keep every word of the recommendation in the factual review.
    const rows = citedStatements(lists.replace(/^(?:i|we) can(?:not|['’]t) browse the web, but (?:using the retrieved guide, )?/iu, ''), knowledge, true);
    const bindings = rows.filter(row => row.directNumbers.size);
    const shared = bindings.length === 1 && bindings[0] === rows.at(-1)
      && !/^(?:#{1,6}\s+|(?:sources?|references?)\s*[:.]?$)/iu.test(bindings[0].prose) ? bindings[0].directNumbers : undefined;
    return rows.filter(row => !isGamingCapabilityNotice(row))
      .map(({ prose, directNumbers }) => ({ prose, cited: directNumbers.size ? directNumbers : shared, paragraphIndex }));
  });
}

/** Separate a matching game context from the claim. An explicit version
 * must match the request and every cited source's documented release.
 * Undefined means the claim's explicit release could not be verified. */
function subjectStatementInGame(statement: string, input: GamingRetrievalPolicyInput, sources: readonly GamingSource[],
  cited?: ReadonlySet<number>): string | undefined {
  const scope = /^in (?:the game )?([^,\r\n]{1,160}),\s+/iu.exec(statement);
  if (!scope || !input.game) return statement;
  const identity = (title: string) => resolveGamingRegistryGame(title)?.id ?? normalizeGamingRegistryIdentity(title);
  const game = identity(input.game);
  if (!game) return statement;
  const label = scope[1].trim();
  if (identity(label) === game) return statement.slice(scope[0].length);
  const release = /^(.+?)\s+v?(\d+\.\d+\w*(?:[.+-]\w+)*)$/iu.exec(label);
  if (!release || identity(release[1]) !== game) return statement;
  const version = release[2];
  if (version !== input.requestedVersion || !cited?.size) return;
  return [...cited].every(number => {
    const source = sources[number - 1];
    return source?.verifiedPatchVersion === version || source?.freshnessMetadata?.patch === version;
  }) ? statement.slice(scope[0].length) : undefined;
}

function subjectAnswerSupported(rows: readonly { prose: string; cited?: ReadonlySet<number> }[], input: GamingRetrievalPolicyInput, knowledge: GamingStoredKnowledgeContext,
  requirement: ReturnType<typeof buildGamingRequestRequirements>[number], passages: ReturnType<typeof gamingRequirementPassages>,
  counts?: GamingClaimCounts): boolean {
  const { terms, facet, countUnit } = requirement;
  const evidence = projectSubjectEvidence(input, knowledge, requirement, passages);
  const owner = terms.map(gamingRegistryLiteralPattern).join('[\\s-]+');
  const name = new RegExp('^(?:the )?' + owner + '\\b(?: mode)?(?:[’\\x27]s)?[: ,]*', 'iu');
  const version = input.requestedVersion && gamingRegistryLiteralPattern(input.requestedVersion);
  const release = version && new RegExp('^in (?:the )?(?:(?:game update|patch|update|version) ' + version
    + '|' + version + ' (?:update|patch|version))[,:] +', 'iu');
  let active = false;
  let covered = false;
  let valid = true;
  let total = 0;
  const observe = (disposition: ClaimDisposition, reason?: GamingClaimRejectionReason) => {
    if (!counts) return;
    if (disposition === 'supported') counts.supported = Math.min(counts.supported + 1, MAX_SUBJECT_CLAIMS);
    else if (disposition === 'contradicted') {
      counts.unsupported = Math.min(counts.unsupported + 1, MAX_SUBJECT_CLAIMS);
      counts.contradicted = Math.min((counts.contradicted ?? 0) + 1, MAX_SUBJECT_CLAIMS);
    } else if (disposition === 'indeterminate') counts.indeterminate = Math.min(counts.indeterminate + 1, MAX_SUBJECT_CLAIMS);
    else counts.notAssessed = Math.min((counts.notAssessed ?? 0) + 1, MAX_SUBJECT_CLAIMS);
    if (reason) counts.rejectionReasons = [...new Set([...(counts.rejectionReasons ?? []), reason])];
  };
  for (const { prose, cited } of rows) {
    if (/^#{1,6}\s+(?:overview|summary|key points|details)$/iu.test(prose)) continue;
    const normalized = prose.normalize('NFKC');
    const heading = /^#{1,6}\s+(.+)$/u.exec(normalized);
    let statement = heading?.[1] ?? normalized;
    if (heading) {
      const topic = /^how (.+) works\??$/iu.exec(statement)?.[1];
      if (topic) {
        // A topic heading binds only the whole requested owner.
        active = name.test(topic) && !topic.replace(name, '').trim();
        if (active) continue;
      }
    }
    const scoped = subjectStatementInGame(statement, input, knowledge.sources, cited);
    if (scoped === undefined) {
      if (++total > MAX_SUBJECT_CLAIMS) break;
      active = false;
      valid = false;
      observe('indeterminate', 'INDETERMINATE');
      continue;
    }
    statement = scoped;
    if (release) statement = statement.replace(release, '');
    statement = statement.replace(FRONTED_CONDITION, '$2 $1');
    if (/^I cannot (?:confirm|verify) whether (?:patch|version) \d+(?:\.\d+)+ is (?:still )?current\.?$/iu.test(statement)) continue;
    const inversion = INVERTED_COUNT.exec(statement) ?? EXISTENTIAL_COUNT.exec(statement);
    const inverted = inversion && subjectFact('has ' + inversion[1])?.relation === 'count'
      && name.test(inversion[2]) && !inversion[2].replace(name, '').trim();
    const explicit = inverted || name.test(statement);
    if (explicit) {
      active = true;
      statement = inverted ? 'has ' + inversion[1] : statement.replace(name, '');
      if (!statement.replace(/[:.!]/gu, '').trim()) continue;
    } else if (active) statement = statement.replace(/^(?:it|its|this mode) (?:also )?/iu, '');
    else {
      if (++total > MAX_SUBJECT_CLAIMS) break;
      if (counts) counts.subjectBindingFailures++;
      observe('not_assessed', 'SUBJECT_BINDING');
      valid = false;
      continue;
    }
    for (const detail of subjectClauses(statement)) {
      if (++total > MAX_SUBJECT_CLAIMS) break;
      const claim = subjectFact(detail);
      const matches = claim ? evidence.map(item => ({ item, disposition: compareSubjectFact(claim, item) })) : [];
      const supporting = matches.filter(item => item.disposition === 'supported');
      if (matches.some(item => item.disposition === 'contradicted')) {
        observe('contradicted', 'CONTRADICTED');
        valid = false;
      } else if (!cited?.size || supporting.length && [...cited].some(source => !supporting.some(({ item }) => item.source === source))) {
        if (counts) counts.citationBindingFailures = Math.min(counts.citationBindingFailures + 1, MAX_SUBJECT_CLAIMS);
        observe('indeterminate', 'EVIDENCE_BINDING');
        valid = false;
      } else if (!supporting.length) {
        observe('indeterminate', 'INDETERMINATE');
        valid = false;
      } else {
        observe('supported');
        if (gamingSubjectFacetMatches(detail, facet) && (!facet?.endsWith('categories') || claim?.relation === 'classification')
          && (!countUnit || gamingSubjectCountMatches(claim, countUnit))) covered = true;
      }
    }
    if (total > MAX_SUBJECT_CLAIMS) break;
  }
  if (!covered || total > MAX_SUBJECT_CLAIMS) {
    if (counts) {
      counts.coverageGaps = 1;
      counts.rejectionReasons = [...new Set([...(counts.rejectionReasons ?? []), 'COVERAGE_GAP' as const])];
    }
    return false;
  }
  return valid;
}

function generalClaimSubject(prose: string, singleTopic?: string): string[] | undefined {
  const text = prose.replace(/^(?:#{1,6} +)?(?:the )?/iu, '').replace(FRONTED_CONDITION, '$2 $1');
  if (/^(?:it|this|that|these|those|they|you|we)\b/iu.test(text)) return;
  const inversion = INVERTED_COUNT.exec(text) ?? EXISTENTIAL_COUNT.exec(text);
  const name = inversion?.[2] ?? text;
  const words = name.split(/ +/u);
  const valid = (subject: string[]) => subject.every(term => /^[\p{L}\p{N}'’-]{1,40}$/u.test(term));
  const minimumWords = subjectLabel(words[0].replace(/[’']s$/iu, '')) === singleTopic ? 1 : 2;
  if (inversion && subjectFact('has ' + inversion[1])?.relation === 'count') {
    return words.length >= minimumWords && words.length <= 5 && valid(words) ? words : undefined;
  }
  for (let length = minimumWords; length <= Math.min(5, words.length - 1); length++) {
    const subject = words.slice(0, length);
    const detail = words.slice(length).join(' ');
    if (!valid(subject) || !subjectClauses(detail).some(part => {
      const fact = subjectFact(part);
      // A purpose-qualified explanation can depend on several other facts.
      // The broad path can compare a discrete prerequisite without inferring
      // that an independently described mechanic is necessary for an action.
      return fact?.relation === 'count' || fact?.relation === 'classification'
        || fact?.relation === 'requirement' && !/\bto\b/u.test(fact.predicate);
    })) continue;
    subject[length - 1] = subject[length - 1].replace(/[’']s$/iu, '');
    return subject;
  }
}

const NECESSARY_CONDITION = 'only if|only when|unless|provided that';
const ACTION_CONDITION = String.raw`(?:${NECESSARY_CONDITION}|even if|even when|if|when|regardless of whether)\s+`;
const ACTION_LIMIT_BEFORE = new RegExp(`^(${ACTION_CONDITION}[^,.!?;]{1,180}),\\s+(.+)$`, 'iu');
const ACTION_LIMIT_AFTER = new RegExp(`(?:,\\s*(?:but\\s+)?|\\s+)(${ACTION_CONDITION}[^.!?;]{1,180})$`, 'iu');
const REQUIRED_ACTION_LIMIT = new RegExp(`\\b(?:${NECESSARY_CONDITION})\\s`, 'iu');
const OVERRIDDEN_ACTION_LIMIT = /\b(?:even if|even when|regardless of whether)\s/iu;
const ACTION_WITH_PURPOSE = /^(\p{L}{2,24}\s+[^,;:!?]{1,120}?)\s+to\s+(\p{L}{2,24}(?:\s+[^,;:!?]{1,120})?)$/iu;

function limitedAction(prose: string, input: GamingRetrievalPolicyInput) {
  const statement = prose.trim().replace(/\.$/u, '');
  const first = ACTION_LIMIT_BEFORE.exec(statement);
  const rest = first?.[2] ?? statement;
  const last = ACTION_LIMIT_AFTER.exec(rest);
  const conditions = [first?.[1], last?.[1]].filter((value): value is string => Boolean(value));
  const command = rest.slice(0, last?.index ?? rest.length)
    .replace(/^(?:you|players)\s+(?:can|may|should|must)\s+/iu, '');
  const purpose = ACTION_WITH_PURPOSE.exec(command);
  if (!purpose && (!conditions.length || !gamingRequestedConditionalOutcomeMatches(input, command))) return;
  return { action: gamingClaimWords(purpose?.[1] ?? command), goal: gamingClaimWords(purpose?.[2] ?? ''),
    condition: [...new Set(conditions.map(condition => gamingClaimWords(condition.replace(/\bcan['’]t\b/giu, 'cannot'))))].join('\n'),
    required: conditions.some(condition => condition.search(REQUIRED_ACTION_LIMIT) === 0) };
}

/** Keep a documented necessary condition attached to its action and purpose. */
function selectedActionLimits(input: GamingRetrievalPolicyInput, knowledge: GamingStoredKnowledgeContext, evidenceIds: readonly string[],
  includeConflicts = false) {
  return (knowledge.evidence ?? []).flatMap(chunk => {
    if (!evidenceIds.includes(chunk.recordId) || chunk.evidenceUnits?.length || chunk.recordId.endsWith(':verification')) return [];
    const source = knowledge.sources.findIndex(item => item.sourceId === chunk.sourceId && item.url === chunk.publicUrl) + 1;
    if (!source) return [];
    const original = chunk.text.replace(MARKDOWN_QUOTED_BLOCK, ' ');
    const text = gamingAttributableClaimText(original, input.game, {
      title: knowledge.sources[source - 1].title, headings: chunk.headingPath?.at(-1), completion: true
    });
    const boundary = /\r?\n+|(?<=[.!?;])\s+/u;
    const originalRows = original.split(boundary).map(row => row.trim()).filter(Boolean);
    // Labels alone do not constrain a command. A limit in a list or
    // section still binds even when it has no sentence punctuation.
    const lines = original.split(/\r?\n/u).map(line => line.trim()).filter(Boolean);
    const headings = new Set(lines.length > 1 ? lines.filter(line => !/[.!?;:]$/u.test(line) && !gamingBlockRestriction(line)) : []);
    const qualifies = (row: string | undefined) => !!row && !headings.has(row)
      && (gamingBlockRestriction(row) || gamingDetachedQualification(row));
    return text.split(boundary).flatMap(line => {
      const statement = line.trim();
      const scoped = subjectStatementInGame(statement, input, knowledge.sources, new Set([source]));
      const claim = scoped && limitedAction(scoped, input);
      if (!claim) return [];
      const positions = originalRows.flatMap((row, index) => row.endsWith(statement) ? [index] : []);
      // A detached restriction must remain beside the acquired action. Require
      // an unambiguous original location before sending wording to the model.
      let passage: string | undefined;
      let detached = '';
      if (positions.length === 1 && /[.!]$/u.test(statement)) {
        const [position] = positions;
        const following = [];
        for (const neighbor of originalRows.slice(position + 1)) {
          if (!qualifies(neighbor)) break;
          following.push(neighbor);
        }
        const previous = originalRows[position - 1];
        const precedingLimit = qualifies(previous);
        detached = [precedingLimit ? previous : '', ...following].filter(Boolean).map(gamingClaimWords).join('\n');
        if (!precedingLimit && !following.some(neighbor => OVERRIDDEN_ACTION_LIMIT.test(neighbor))) {
          passage = [statement, ...following].join(' ');
        }
      }
      const override = OVERRIDDEN_ACTION_LIMIT.test(claim.condition) || OVERRIDDEN_ACTION_LIMIT.test(detached);
      const required = claim.required || Boolean(detached) && !override;
      if (!required && !(includeConflicts && override)) return [];
      return [{ ...claim, required, override, source, recordId: chunk.recordId, statement, passage,
        condition: [claim.condition, detached].filter(Boolean).join('\n') }];
    });
  });
}

/** A condition in acquired evidence selects the closed output contract. The
 * choice cannot depend on whether the eventual answer resembles the source. */
function conditionedActionScope(input: GamingRetrievalPolicyInput, knowledge: GamingStoredKnowledgeContext,
  coverage: GamingRequestCoverageAssessment, named: ReturnType<typeof gamingAnswerRequirements>) {
  if (named.length || !coverage.coverageSatisfied || coverage.requirementSupport.length !== 1 || requestsGamingGuideOverview(input)
    || buildGamingRequestRequirements(input).length) return;
  const [{ requirement, evidenceIds }] = coverage.requirementSupport;
  const terms = buildGamingClaimCoverageTerms(input);
  const asserted = selectedActionLimits(input, knowledge, evidenceIds, true)
    .filter(limit => gamingTermCoverage(limit.statement, terms) >= 0.5);
  const limits = asserted.filter(limit => limit.required);
  if (limits.length) return { requirement, terms, limits, conflicting: asserted.some(other => other.override)
    || new Set(limits.map(limit => limit.condition)).size > 1 };
}

function overviewTopicWord(term: string): string {
  return subjectLabel(term).replace(/(?<=[a-z]{4})s$/u, '');
}

function hasDifferentOverviewPatch(chunk: NonNullable<GamingStoredKnowledgeContext['evidence']>[number], release: unknown): boolean {
  const acquired = [...(chunk.headingPath ?? []), chunk.text].join('\n');
  return [...acquired.matchAll(ANSWER_PATCH_REFERENCE)].some(([, version]) => version !== release);
}

/** Compare the two orders of an unconditional tool-bound recipe. */
function craftingToolRecipe(text: string) {
  if (CONDITION.test(text)) return;
  const fields = /^use (?<station>[\p{L}\p{M}\p{N} '’-]{1,80}?) to (?:craft|make) (?<item>[\p{L}\p{M}\p{N} '’-]{1,120}?) with (?<ingredients>.{1,240})$/iu.exec(text)?.groups
    ?? /^use (?<station>[\p{L}\p{M}\p{N} '’-]{1,80}?) with (?<ingredients>.{1,240}?) to (?:craft|make) (?<item>[\p{L}\p{M}\p{N} '’-]{1,120})$/iu.exec(text)?.groups;
  if (!fields) return;
  const { station, item, ingredients } = fields;
  if (/[;:!?]|\.(?!\d)|(?<!\d)\./u.test(ingredients)) return;
  const owner = (name: string) => name.replace(/^(?:the|an?)\s+/iu, '').trim().toLowerCase();
  const requirement = { requirement: 'recipe', ingredientQuantities: true, terms: gamingLexicalTokens(owner(item)) };
  const identity = gamingRecipeIdentity(`Use ${station} to craft ${item} with ${ingredients}.`, requirement);
  if (identity) return { station: owner(station), item: owner(item), identity, requirement };
}

function mentionsCraftingObject(text: string, name: string): boolean {
  return (' ' + gamingLexicalTokens(text).join(' ') + ' ').includes(' ' + gamingLexicalTokens(name).join(' ') + ' ');
}

/** Literal prose support stays on the selected record and its cited source.
 * Leave typed relationships to the existing value and contradiction checks. */
function checkSelectedProse(statement: string, topic: string | undefined, cited: ReadonlySet<number> | undefined,
  input: GamingRetrievalPolicyInput, knowledge: GamingStoredKnowledgeContext,
  evidenceIds: readonly string[], paragraph?: readonly string[]): GamingAnswerRequirementDecision['reason'] {
  const normalize = (line: string) => line.normalize('NFKC').trim().replace(/\s+/gu, ' ').replace(/\.$/u, '').toLowerCase();
  const topicWord = topic && overviewTopicWord(topic);
  const terms = topic && topicWord ? [topic, topicWord] : [];
  const dependsOnPrevious = /^(?:it|its|they|their|this|that|these|those|then|otherwise|also)\b/iu;
  const proposed = paragraph ?? [statement];
  // A role attributed to the guide can pass only as a complete acquired sentence.
  const guideAttribution = /^this (?:(?:chapter|section|part) \d{1,4} )?(?:guide|article|walkthrough)\b/iu.test(proposed[0]);
  // So can a line that no claim pattern reads. The acquired sentence supports it, whatever its wording.
  let unread = false;
  if ((dependsOnPrevious.test(proposed[0]) && !guideAttribution) || proposed.some((line, index) => {
    if (!safeClaimPassage(line) || qualifiedClaimExceedsScope(line)) return true;
    const qualification = index > 0 && gamingDetachedQualification(line);
    if (!qualification && !(index === 0 && guideAttribution) && !gamingAttributableClaimText(line, input.game)) unread = true;
    return topicWord && !gamingLexicalTokens(line).some(word => overviewTopicWord(word) === topicWord)
      && !qualification && (index === 0 || !gamingOverviewDependentLimit(line, terms));
  })) return 'NOT_ASSESSED';
  const wanted = proposed.map(normalize);
  // Citation parsing splits at semicolons. Reassemble the cited clauses for
  // literal comparison with a complete acquired sentence and its qualifiers.
  const literal: string[] = [];
  for (const row of wanted) {
    const previous = literal.at(-1);
    if (previous?.endsWith(';')) literal[literal.length - 1] = previous + ' ' + row;
    else literal.push(row);
  }
  const recipe = wanted.length === 1 ? craftingToolRecipe(wanted[0]) : undefined;
  const requestedRecipe = recipe && mentionsCraftingObject(input.prompt, recipe.item) ? recipe : undefined;
  const recipeIdentities = new Set<string>();
  const recipeCitations = new Set<number>();
  let recipeRestriction = false;
  const actionSequence = wanted.length > 1 && wanted.length <= 8 && proposed.every(line => !CONDITION.test(line)
    && !gamingDetachedQualification(line) && gamingActionInstruction(line, false))
    ? [wanted.join(' and '), wanted.join(', and ')] : undefined;
  const endPurpose = wanted.length === 1 && /^([^.!?;]{1,180}?)\s+(to\s+(?:begin|start)\s+[^.!?;,]{1,180})$/iu.exec(proposed[0].replace(/\.$/u, ''));
  const requestedStart = (actionSequence || endPurpose) && buildGamingRequestRequirements(input).find(requirement => requirement.procedure === 'start'
    && proposed.length >= (requirement.minimumActions ?? 1));
  const startAction = endPurpose && requestedStart && !CONDITION.test(endPurpose[1]) && gamingActionInstruction(endPurpose[1], false)
    ? gamingStartingActionText(endPurpose[2] + ': ' + endPurpose[1], requestedStart.terms) : undefined;
  const guideLabel = input.game && new RegExp('^' + gamingRegistryLiteralPattern(input.game) + '\\s+guide\\s*:\\s+', 'iu');
  const covered = new Set<number>();
  for (const chunk of knowledge.evidence ?? []) {
    if (!evidenceIds.includes(chunk.recordId) || chunk.evidenceUnits?.length || chunk.recordId.endsWith(':verification')) continue;
    const index = knowledge.sources.findIndex(source => source.sourceId === chunk.sourceId && source.url === chunk.publicUrl);
    if (index < 0) continue;
    const source = knowledge.sources[index];
    if (source.freshnessMetadata?.sourcePreview || source.freshnessMetadata?.metadataUnverified) continue;
    const release = input.requestedVersion ?? source.verifiedPatchVersion ?? source.freshnessMetadata?.patch;
    if (hasDifferentOverviewPatch(chunk, release)) continue;

    const sentences = chunk.text.split(/\r?\n+|(?<=[.!?])\s+/u).map(line => line.trim()).filter(Boolean);
    const bound = new Set([index + 1]);
    const acquiredClaims = sentences.map(raw => {
      const acquired = guideLabel ? raw.replace(guideLabel, '') : raw;
      let scoped = subjectStatementInGame(acquired, input, knowledge.sources, bound);
      if (scoped === undefined || !/[.!]$/u.test(acquired)) return;
      if (scoped === acquired) {
        // Extraction can put a nominal heading on the same line as an
        // explicitly scoped claim. A factual or qualifying prefix stays.
        const inlineScope = /\s(in (?:the game )?[^,\r\n]{1,160},\s+)/iu.exec(acquired);
        if (inlineScope) {
          const prefix = acquired.slice(0, inlineScope.index).trim();
          // A prerequisite heading can name the subject without stating a
          // prerequisite. Keep every predicate and polarity cue in scope.
          const heading = prefix.replace(/\bprerequisites?$/iu, '').trimEnd();
          if (!/\bno\b/iu.test(heading) && !gamingDetachedQualification(heading)
            && !gamingAttributableClaimText(prefix, input.game)) {
            const attributed = acquired.slice(inlineScope.index + 1);
            const statement = subjectStatementInGame(attributed, input, knowledge.sources, bound);
            if (statement !== attributed) scoped = statement;
          }
        }
      }
      if (scoped === undefined) return;
      const scope = /^in (the game )?([^,\r\n]{1,160}),/iu.exec(scoped);
      if (!scope || !scope[1] && !resolveGamingRegistryGame(scope[2].replace(/\s+v?\d+(?:\.\d+)+$/iu, ''))) return scoped;
    });
    for (const [position, sentence] of sentences.entries()) {
      const acquired = acquiredClaims[position];
      const acquiredRecipe = acquired && requestedRecipe ? craftingToolRecipe(normalize(acquired)) : undefined;
      const sameItemRecipe = requestedRecipe && acquiredRecipe?.item === requestedRecipe.item ? acquiredRecipe : undefined;
      if (acquired && requestedRecipe) {
        const identity = sameItemRecipe?.identity ?? gamingRecipeIdentity(acquired, requestedRecipe.requirement);
        if (identity) recipeIdentities.add(identity);
        recipeRestriction ||= (CONDITION.test(acquired) || /\b(?:not|never|cannot|no longer)\b/iu.test(acquired))
          && mentionsCraftingObject(acquired, requestedRecipe.item) && mentionsCraftingObject(acquired, requestedRecipe.station);
      }
      const recipeMatch = Boolean(sameItemRecipe && requestedRecipe && sameItemRecipe.station === requestedRecipe.station
        && sameItemRecipe.identity === requestedRecipe.identity);
      let end = position + literal.length;
      if (!literal.every((line, offset) => {
        const acquired = acquiredClaims[position + offset];
        return acquired !== undefined && normalize(acquired) === line;
      })) {
        if (guideAttribution || unread) continue;
        const route = acquired && requestedStart ? gamingStartingActionText(acquired, requestedStart.terms) : undefined;
        const sameStartAction = startAction && route && normalize(startAction) === normalize(route);
        if (!recipeMatch && !sameStartAction && (!actionSequence || !acquired || !actionSequence.includes(normalize(route ?? acquired)))) continue;
        end = position + 1;
      }
      const next = sentences[end] ?? '';
      const scope = recipeMatch && requestedRecipe ? requestedRecipe.requirement.terms : terms;
      // A pronoun may introduce another fact about the same subject. Only a
      // continuation of the instruction or a qualifying fact must accompany it.
      if (/^(?:then|otherwise)\b/iu.test(next) || dependsOnPrevious.test(next) && CONDITION.test(next)
        || [sentences[position - 1] ?? '', next].some(neighbor => gamingOverviewDependentLimit(neighbor, scope)
        || gamingDetachedQualification(neighbor, [], { requirement: { requirement: 'factual integrity', terms: scope }, text: sentence }))) continue;
      (recipeMatch ? recipeCitations : covered).add(index + 1);
    }
  }
  if (!recipeRestriction && recipeIdentities.size === 1) {
    for (const source of recipeCitations) covered.add(source);
  }
  if (!covered.size) return 'NOT_ASSESSED';
  if (cited?.size && [...cited].every(index => covered.has(index))) return 'COVERED';
  // An unread line gains support only from the source it cites. Otherwise it stays unassessed.
  return unread ? 'NOT_ASSESSED' : 'CITATION_MISMATCH';
}

/** A numbered opening must preserve a single acquired route and the citations on its actions. */
function assessNumberedGamingStart(answer: string, input: GamingRetrievalPolicyInput, knowledge: GamingStoredKnowledgeContext,
  coverage: GamingRequestCoverageAssessment): GamingAnswerRequirementDecision | undefined {
  if (!/^\d+[.)][ \t]+/u.test(answer)) return;
  const [request, other] = buildGamingRequestRequirements(input);
  if (other || request?.procedure !== 'start' || !request.minimumActions || request.minimumActions < 2) return;
  const supported = coverage.requirementSupport.find(row => row.requirement === request.requirement)?.evidenceIds ?? [];
  const result = (reason: GamingAnswerRequirementDecision['reason'], evidenceIds: string[] = []) =>
    ({ requirement: request.requirement, evidenceIds, accepted: reason === 'COVERED', reason });
  if (!coverage.coverageSatisfied || coverage.materialConflict || !supported.length) return result('NO_SUPPORT');

  const ordinals = [...answer.matchAll(/(?:^|(?<=[.!?\]])[ \t]+|\r?\n[ \t]*)([1-8])[.)][ \t]+/gu)];
  if (ordinals.length !== request.minimumActions || ordinals.some((marker, index) => Number(marker[1]) !== index + 1)) {
    return result('ACTION_MISMATCH');
  }
  const rows = subjectCitationRows(answer.replace(/(?<=[.!?\]])[ \t]+(?=[1-8][.)][ \t]+)/gu, '\n'), knowledge);
  if (rows.length !== ordinals.length || rows.some(row => !safeClaimPassage(row.prose) || qualifiedClaimExceedsScope(row.prose))) {
    return result('ACTION_MISMATCH');
  }

  const matched = new Set<string>();
  let matchingActions = false;
  for (const chunk of knowledge.evidence ?? []) {
    if (!supported.includes(chunk.recordId) || chunk.evidenceUnits?.length || chunk.recordId.endsWith(':verification')) continue;
    const index = knowledge.sources.findIndex(source => source.sourceId === chunk.sourceId && source.url === chunk.publicUrl);
    if (index < 0) continue;
    const source = knowledge.sources[index];
    if (source.freshnessMetadata?.sourcePreview || source.freshnessMetadata?.metadataUnverified
      || hasDifferentOverviewPatch(chunk, input.requestedVersion ?? source.verifiedPatchVersion ?? source.freshnessMetadata?.patch)) continue;
    const passage = chunk.text.replace(/\s+/gu, ' ').trim();
    const excerpt = selectGamingStartingExcerpt(chunk.text, request, 4_000).replace(/\s+/gu, ' ');
    if (!excerpt) continue;
    const offset = passage.indexOf(excerpt);
    if (offset < 0) continue;
    const outside = [passage.slice(0, offset), passage.slice(offset + excerpt.length)].join(' ').trim();
    const original = excerpt.split(/(?<=[.!?])\s+/u);
    const opening = gamingStartingActionText(original[0], request.terms);
    if (!opening || original.length !== rows.length
      || outside.split(/(?<=[.!?;])\s+/u).some(line => CONDITION.test(line)
        || gamingStartingActionText(line, request.terms)
        || gamingDetachedQualification(line, [], { requirement: request, text: excerpt }))) {
      return result('MISSING_RESTRICTION');
    }
    const route = [opening, ...original.slice(1)];
    if (!rows.every((row, step) => gamingStartingActionMatches(row.prose, route[step], request.terms))) {
      return result('ACTION_MISMATCH');
    }
    matchingActions = true;
    if (rows.every(row => row.cited?.size === 1 && row.cited.has(index + 1))) matched.add(chunk.recordId);
  }
  return matched.size ? result('COVERED', [...matched]) : result(matchingActions ? 'CITATION_MISMATCH' : 'NO_SUPPORT');
}

/** Check discrete relationships and independently supported gameplay prose. */
function assessGeneralGamingAnswer(answer: string, input: GamingRetrievalPolicyInput, knowledge: GamingStoredKnowledgeContext,
  coverage: GamingRequestCoverageAssessment, counts?: GamingClaimCounts, requireExactCitationBinding = false): GamingAnswerRequirementDecision[] {
  const requirement = 'factual integrity';
  const notAssessed: GamingAnswerRequirementDecision = { requirement, evidenceIds: [], accepted: false, reason: 'NOT_ASSESSED' };
  const support = coverage.requirementSupport;
  const evidenceIds = [...new Set(support.flatMap(row => row.evidenceIds))];
  const evidenceUnitIds = [...new Set((coverage.requirementUnitSupport ?? []).flatMap(row => row.evidenceUnitIds))];
  const candidateIds = [...new Set(support.flatMap(row => row.candidateIds))];
  const selected: GamingRequestCoverageAssessment = { ...coverage, requirementSupport: [{ requirement, evidenceIds, candidateIds }],
    requirementUnitSupport: [{ requirement, evidenceUnitIds }] };
  const strictConditions = conditionedActionScope(input, knowledge, coverage, []);
  const actionLimits = strictConditions?.limits ?? selectedActionLimits(input, knowledge, evidenceIds);
  const decisions: GamingAnswerRequirementDecision[] = [];
  let conditionMatched = false;
  const rows = subjectCitationRows(answer, knowledge);
  if (rows.length > MAX_SUBJECT_CLAIMS) return [{ ...notAssessed, reason: 'UNSUPPORTED_CLAIM' }];
  const [topic, otherTopic] = buildGamingClaimCoverageTerms(input);
  const singleTopicOverview = requireExactCitationBinding && topic && !otherTopic
    && support.length === 1 && requestsGamingGuideOverview(input);
  const scopeStatement = (prose: string, cited: ReadonlySet<number> | undefined) => subjectStatementInGame(prose, input, knowledge.sources, cited);
  for (const current of rows) {
    const { prose, cited, paragraphIndex } = current;
    const scoped = scopeStatement(prose, cited);
    if (scoped === undefined) return [{ requirement, evidenceIds: [], accepted: false, reason: 'UNSUPPORTED_PATCH' }];
    const paragraph = rows.filter(row => row.paragraphIndex === paragraphIndex);
    const sharedRows = (group: typeof rows) => {
      const lines = group.length > 1 && cited?.size && group.every(row => row.cited?.size === cited.size
        && [...cited].every(source => row.cited?.has(source))) ? group.map(row => scopeStatement(row.prose, row.cited)) : [];
      return lines.length && lines.every((line): line is string => line !== undefined) ? lines : undefined;
    };
    const complete = sharedRows(paragraph);
    // Citation parsing splits a sentence at semicolons. Its clauses are still
    // one acquired sentence, wherever the paragraph around it came from.
    let first = paragraph.indexOf(current);
    let last = first;
    while (first > 0 && paragraph[first - 1].prose.endsWith(';')) first--;
    while (last < paragraph.length - 1 && paragraph[last].prose.endsWith(';')) last++;
    const sentence = last - first + 1 < paragraph.length ? sharedRows(paragraph.slice(first, last + 1)) : undefined;
    const action = actionLimits.length ? limitedAction(scoped, input) : undefined;
    const matching = action ? actionLimits.filter(limit => action.action === limit.action
      && (action.goal === limit.goal || action.goal.startsWith(limit.goal + ' '))) : [];
    if (action && matching.length) {
      const sources = new Set(matching.map(limit => limit.source));
      // A restriction in another clause of the action's own sentence is beside it.
      const verbatim = (lines: readonly string[] | undefined) => lines && checkSelectedProse(lines[0], undefined, cited, input, knowledge,
        matching.map(limit => limit.recordId), lines) === 'COVERED';
      const supported = !strictConditions?.conflicting && (matching.every(limit => limit.condition === action.condition && limit.goal === action.goal
        && (!strictConditions || limit.passage === limit.statement)) || verbatim(complete) || verbatim(sentence));
      const reason = !supported ? action.condition ? 'RESTRICTION_MISMATCH' : 'MISSING_RESTRICTION'
        : cited?.size && [...cited].every(source => sources.has(source)) ? 'COVERED' : 'CITATION_MISMATCH';
      conditionMatched ||= reason === 'COVERED';
      if (counts) {
        if (reason === 'COVERED') counts.supported++;
        else if (reason === 'CITATION_MISMATCH') counts.citationBindingFailures++;
        else counts.unsupported++;
      }
      decisions.push({ requirement, evidenceIds: [...new Set(matching.map(limit => limit.recordId))], accepted: reason === 'COVERED', reason });
      continue;
    }
    const named = generalClaimSubject(scoped, otherTopic ? undefined : topic);
    if (!named) {
      const overviewTopic = singleTopicOverview ? topic : undefined;
      // Compare the whole paragraph, then the row's own sentence, then the row.
      let reason: GamingAnswerRequirementDecision['reason'] = 'NOT_ASSESSED';
      for (const lines of [complete, sentence, [scoped]]) {
        if (lines && reason === 'NOT_ASSESSED') reason = checkSelectedProse(scoped, overviewTopic, cited, input, knowledge, evidenceIds,
          lines.length > 1 ? lines : undefined);
      }
      if (reason === 'NOT_ASSESSED') continue;
      const accepted = reason === 'COVERED';
      if (counts) {
        if (accepted) counts.supported = Math.min(counts.supported + 1, MAX_SUBJECT_CLAIMS);
        else {
          counts.citationBindingFailures = Math.min(counts.citationBindingFailures + 1, MAX_SUBJECT_CLAIMS);
          counts.rejectionReasons = [...new Set([...(counts.rejectionReasons ?? []), 'EVIDENCE_BINDING' as const])];
        }
      }
      decisions.push({ requirement, evidenceIds, accepted, reason });
      continue;
    }
    // A verified source can cover several topics. A bound claim must still
    // answer the single topic that made this broad overview eligible.
    if (singleTopicOverview && overviewTopicWord(named.at(-1)!) !== overviewTopicWord(topic)) {
      return [{ requirement, evidenceIds: [], accepted: false, reason: 'UNSUPPORTED_CLAIM' }];
    }
    const subject = { requirement, relation: 'subject' as const, terms: named.map(term => term.toLowerCase()) };
    const passages = gamingRequirementPassages(input, knowledge, selected, subject);
    const accepted = subjectAnswerSupported([{ prose, cited }], input, knowledge, subject, passages, counts);
    decisions.push({ requirement, evidenceIds, accepted, reason: accepted ? 'COVERED' : 'UNSUPPORTED_CLAIM' });
  }
  if (rows.length > decisions.length || !decisions.length) {
    if (counts) counts.notAssessed = Math.min(MAX_SUBJECT_CLAIMS, (counts.notAssessed ?? 0) + (rows.length - decisions.length || 1));
    decisions.push(strictConditions ? { ...notAssessed, reason: 'UNSUPPORTED_CLAIM' } : notAssessed);
  }
  if (strictConditions && !conditionMatched && decisions.every(row => row.accepted)) {
    decisions.push({ ...notAssessed, reason: 'MISSING_CLAIM' });
  }
  return decisions;
}

/** Resolve answer obligations from the request and its existing CLEAR coverage. */
function gamingAnswerRequirements(input: GamingRetrievalPolicyInput, knowledge: GamingStoredKnowledgeContext,
  coverage: GamingRequestCoverageAssessment) {
  const requirements = buildGamingRequestRequirements(input).filter(item => item.completionTitle || item.earlyEquipmentUpgrade || item.ingredientQuantities !== undefined
    || item.relation && !['materials', 'acquisition'].includes(item.relation));
  if (!requirements.length && coverage.requirementSupport.length === 1) {
    const [{ requirement }] = coverage.requirementSupport;
    const bareTopic = /^(?:[\p{L}\p{N}'’-]+ ){1,4}[\p{L}\p{N}'’-]+\??$/u.test(input.prompt.trim());
    const named = bareTopic ? buildGamingRequestRequirements({ ...input, prompt: 'Explain ' + input.prompt.trim() })[0] : undefined;
    if (named?.relation === 'subject') requirements.push({ ...named, requirement });
    else if (/^where (?:is|are) [^,;?!.\n]{1,120}\??$/iu.test(input.prompt.trim())
      && !knowledge.evidence?.some(chunk => chunk.evidenceUnits?.length)) {
      requirements.push({ requirement, relation: 'location', terms: buildGamingClaimCoverageTerms(input) });
    }
  }
  return requirements;
}


export function isGamingBroadOverview(input: GamingRetrievalPolicyInput, coverage: GamingRequestCoverageAssessment): boolean {
  return requestsGamingGuideOverview(input) && !buildGamingRequestRequirements(input).length
    && buildGamingClaimCoverageTerms(input).length === 1 && coverage.requirementSupport.length === 1
    && coverage.requirementSupport[0].evidenceIds.length > 0;
}

/** Select the factual contract from the request and CLEAR, before answer generation. */
export function requiresGamingClosedPassages(input: GamingRetrievalPolicyInput, knowledge: GamingStoredKnowledgeContext,
  coverage: GamingRequestCoverageAssessment): boolean {
  if (input.mode !== 'guide') return false;
  const requirements = gamingAnswerRequirements(input, knowledge, coverage);
  return requirements.some(item => item.ingredientQuantities !== undefined) || !!conditionedActionScope(input, knowledge, coverage, requirements);
}

export function requiresGamingEvidenceClaims(input: GamingRetrievalPolicyInput, knowledge: GamingStoredKnowledgeContext,
  coverage: GamingRequestCoverageAssessment): boolean {
  if (input.mode !== 'guide') return false;
  const named = gamingAnswerRequirements(input, knowledge, coverage);
  return Boolean(gamingCheckedLocationRequirement(input))
    || named.some(item => item.relation === 'subject' || item.earlyEquipmentUpgrade || item.ingredientQuantities !== undefined)
    || !!conditionedActionScope(input, knowledge, coverage, named);
}

const CLAIM_RELATIONS = ['passage', 'count', 'classification', 'change', 'requirement'] as const;
const CLAIM_KEYS = ['evidenceId', 'subjectId', 'relation', 'attribute', 'value', 'unit', 'condition'] as const;
type ClaimFields = { relation: typeof CLAIM_RELATIONS[number]; attribute: string; value: string; unit: string; condition: string };
type BoundClaim = ClaimFields & { evidenceId: string; subjectId: string };
type ClaimEvidence = { id: string; subjectId: string; sourceNumber: number; requirement: string; text: string; facts: SubjectEvidence[];
  version?: string; conversionResult?: string;
  /** Further request parts answered by the same general passage. */
  alsoCovers?: string[] };
const claimEvidenceCovers = (entry: ClaimEvidence, requirement: string) =>
  entry.requirement === requirement || entry.alsoCovers?.includes(requirement) === true;

function claimFields({ fact, labels }: SubjectEvidence): ClaimFields | undefined {
  switch (fact.relation) {
    case 'count':
      return { relation: 'count', attribute: '', value: fact.value, unit: fact.unit, condition: fact.condition };
    case 'classification':
      return { relation: 'classification', attribute: [fact.classification, fact.attribute].filter(Boolean).join(' '),
        value: labels?.join(', ') ?? fact.values, unit: fact.inclusive ? 'includes' : '', condition: '' };
    case 'change':
      return { relation: 'change', attribute: fact.attribute, value: fact.scope, unit: fact.possible ? 'possible' : '', condition: '' };
    case 'requirement':
      return { relation: 'requirement', attribute: fact.negative ? 'does not require' : 'requires',
        value: fact.predicate.slice('require '.length), unit: '', condition: fact.condition };
    case 'statement':
      return;
  }
}

function compareBoundClaim(claim: ClaimFields, evidence: SubjectEvidence): ClaimDisposition {
  const fields = claimFields(evidence);
  const attribute = subjectLabel(claim.attribute).replace(/^main /u, 'primary ');
  if (!fields || fields.relation !== claim.relation) return 'unsupported';
  if (claim.relation !== 'requirement' && attribute !== fields.attribute) return 'unsupported';
  if (gamingClaimWords(claim.condition) !== fields.condition) return 'indeterminate';
  const value = subjectLabel(claim.value);
  const unit = gamingClaimWords(claim.relation === 'count' ? '1 ' + claim.unit : claim.unit).replace(/^1 /u, '');
  const { fact } = evidence;
  if (fact.relation === 'count') {
    const quantity = gamingClaimWords(value);
    if (unit !== gamingClaimWords(fact.unit) || !/^\d+(?:\.\d+)?$/u.test(quantity)) return 'unsupported';
    return subjectAmount(quantity) === fact.value ? 'supported' : 'contradicted';
  }
  if (fact.relation === 'classification') {
    if (unit !== fields.unit) return 'indeterminate';
    return compareSubjectFact({ ...fact, count: undefined, values: value }, evidence);
  }
  if (fact.relation === 'requirement') {
    if (unit !== fields.unit || gamingClaimWords(value) !== fields.value || !['requires', 'does not require'].includes(attribute)) return 'unsupported';
    return attribute === fields.attribute ? 'supported' : 'contradicted';
  }
  return unit === fields.unit && value === fields.value ? 'supported' : 'unsupported';
}

function contradictsAcquiredClaim(left: SubjectEvidence, right: SubjectEvidence): boolean {
  if (left.fact.relation === 'classification' && right.fact.relation === 'classification'
    && left.fact.inclusive && right.fact.inclusive) {
    // Independent examples can differ. Explicit totals for the same
    // classification can still contradict each other.
    return left.fact.attribute === right.fact.attribute && left.fact.classification === right.fact.classification
      && left.fact.count !== undefined && right.fact.count !== undefined && left.fact.count !== right.fact.count;
  }
  const claim = claimFields(left);
  // The bound representation supplies the complete list of acquired labels.
  // The parser's raw list text may contain only the first row description.
  return (claim && claimFields(right) ? compareBoundClaim(claim, right) : compareSubjectFact(left.fact, right)) === 'contradicted';
}

function isBoundClaim(value: unknown): value is BoundClaim {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const fields = value as Record<string, unknown>;
  return Object.keys(fields).length === CLAIM_KEYS.length && CLAIM_KEYS.every(key =>
    Object.hasOwn(fields, key) && typeof fields[key] === 'string' && fields[key].length <= 2_000)
    && CLAIM_RELATIONS.some(relation => relation === fields.relation);
}

function safeClaimPassage(text: string): boolean {
  return Boolean(text) && text.length <= 4_000 && !GAMING_COVERAGE_DISCLAIMER.test(text)
    && filterGamingDocumentInstructions(text) === normalizeGamingDocumentTextBlocks(text) && !gamingHybridCitationTargets(text).length
    && !activeCitationReferences(citationView(text)).length;
}

/** `notice` is given for prose that a review decides. Only the version whose compatibility it leaves open can then be claimed
 * by a number: "It applies for 2.5 seconds" names no release. */
function qualifiedClaimExceedsScope(text: string, notice?: string): boolean {
  const open = notice === undefined ? undefined : namedVersions(notice);
  const claimsCompatibility = [...text.matchAll(new RegExp(QUALIFIED_COMPATIBILITY_ASSERTION, 'giu'))].some(([claim]) => {
    const version = /\d+(?:\.\d+){1,3}$/u.exec(claim)?.[0];
    return !open || version === undefined || open.includes(namedVersions('version ' + version)[0]);
  });
  return gamingAnswerClaimsVerifiedCurrentness(text) || claimsCompatibility || QUALIFIED_SOURCE_DATE_ASSERTION.test(text);
}

/**
 * Whether an answer says when a source was published, updated or read, and no
 * line that it cites prints that. The server states what is known about its
 * sources. An answer that invents some of it is not one to take a sentence out
 * of: it is wrong about where it comes from.
 */
export function gamingAnswerDatesItsSources(answer: string, notices: readonly string[], knowledge: GamingStoredKnowledgeContext): boolean {
  const written = answer.split(/\r?\n(?:[ \t]*\r?\n)+/u).filter(paragraph => !notices.includes(paragraph)).join('\n\n');
  return gamingClaimsBeyondEvidence(written, knowledge, text => QUALIFIED_SOURCE_DATE_ASSERTION.test(text.normalize('NFKC').replace(/[*_`]/gu, '')));
}

function guideOverviewLines(input: GamingRetrievalPolicyInput, knowledge: GamingStoredKnowledgeContext,
  selected: readonly ClaimEvidence[], requiredSourceIds: readonly string[]): string[] | undefined {
  const terms = gamingGuideOverviewTerms(input);
  if (!terms) return;
  const label = (text: string) => /^[\p{L}\p{N}][\p{L}\p{N} '’().&+/–—-]{0,95}$/u.test(text);
  const kinds = ['difficulty', 'entry', 'tracking', 'rewards'] as const;
  const sections = new Map<typeof kinds[number], { line: string; source: number }>();
  const difficultyEffects = new Map<string, number>();
  let difficulty: string | undefined;
  const list = new Intl.ListFormat('en', { type: 'conjunction' });
  for (const record of knowledge.evidence ?? []) {
    const source = knowledge.sources.findIndex(item => item.sourceId === record.sourceId && item.url === record.publicUrl) + 1;
    if (!source) return;
    const metadata = knowledge.sources[source - 1];
    if (record.recordId.endsWith(':verification') || metadata.clearSourceAssessment?.sourceRole === 'currentness_index'
      || input.requestedVersion && (metadata.verifiedPatchVersion ?? metadata.freshnessMetadata?.patch) !== input.requestedVersion) continue;
    for (const fact of gamingGuideOverviewFacts(record.text, terms, input.requestedVersion, record.headingPath)) {
      if (!record.text.replace(/\s+/gu, ' ').includes(fact.text.replace(/\s+/gu, ' ')) || !safeClaimPassage(fact.text)) continue;
      let line: string;
      switch (fact.kind) {
        case 'difficulty-effects': {
          const mode = fact.difficulty.toLowerCase();
          if (!difficultyEffects.has(mode) || requiredSourceIds.includes(metadata.sourceId)) difficultyEffects.set(mode, source);
          continue;
        }
        case 'difficulty':
          if (!label(fact.difficulty)) continue;
          difficulty = fact.difficulty.toLowerCase();
          line = `**Difficulty:** This mode is played on ${fact.difficulty} difficulty.`;
          break;
        case 'entry':
          line = fact.chooseAtCreation
            ? '**Getting started:** With an active subscription, choose this mode when you create a new character.'
            : '**Getting started:** With an active subscription, create a new character for this mode.';
          break;
        case 'tracking':
          if (!label(fact.menu) || fact.key && !/^[\w+-]{1,12}$/u.test(fact.key)) continue;
          line = CONDITION.test(fact.text)
            ? `**Tracking progress:** ${fact.text}`
            : `**Tracking progress:** Open the ${fact.menu}${fact.key ? ' (' + fact.key + (fact.defaultKey ? ' by default' : '') + ')' : ''}`
              + (fact.details ? ' to see your current stage and the objectives you still need to complete.' : ' to follow your progress.');
          break;
        case 'rewards':
          if (!fact.items.length || !fact.items.every(label) || fact.theme && !label(fact.theme)) continue;
          line = '**Completion rewards:** Finishing the mode earns rewards'
            + (fact.theme ? ` tied to your ${fact.theme},` : '') + ` such as ${list.format(fact.items)}.`;
          break;
      }
      const previous = sections.get(fact.kind);
      if (previous && previous.line !== line) return;
      if (!previous || requiredSourceIds.includes(metadata.sourceId)) sections.set(fact.kind, { line, source });
    }
  }
  if (sections.size !== kinds.length) return;
  const cited = new Set<string>();
  const cite = (line: string, source: number) => {
    cited.add(knowledge.sources[source - 1].sourceId);
    return line + ' [' + source + ']';
  };
  const section = (kind: typeof kinds[number]) => {
    const { line, source } = sections.get(kind)!;
    return cite(line, source);
  };
  const effectSource = difficulty ? difficultyEffects.get(difficulty) : undefined;
  const effects = effectSource
    ? [cite('In the overworld, higher difficulty means you take more damage, receive less healing, and earn less XP.', effectSource)] : [];
  // A projected relationship only describes part of a selected passage.
  // Keep the intact excerpts, including details the overview does not summarize.
  const passages = new Set(selected.map(entry => cite(entry.text, entry.sourceNumber)));
  const lines = [section('difficulty'), ...effects, section('entry'), section('tracking'), ...passages, section('rewards')];
  return requiredSourceIds.every(id => cited.has(id)) ? lines : undefined;
}

const GAMING_SUBJECT_JOINER = "[\\s'’-]+(?:(?:of|the|a)\\s+){0,2}";

function gamingRequirementSubject(terms: readonly string[]): string {
  return terms.map(gamingRegistryLiteralPattern).join(GAMING_SUBJECT_JOINER);
}

/** Keep the exact location and any necessary contiguous qualification. */
function acquiredLocationSpans(input: GamingRetrievalPolicyInput, knowledge: GamingStoredKnowledgeContext,
  statements: readonly string[],
  passage: ReturnType<typeof gamingRequirementPassages>[number], sourceNumber: number, original: string): Array<{ text: string }> {
  const sentences = original.split(/\r?\n+|(?<=[.!?])\s+/u).map(line => line.trim()).filter(Boolean);
  const cited = new Set([sourceNumber]);
  return statements.flatMap(statement => {
    const positions = sentences.flatMap((sentence, i) => sentence.endsWith(statement) ? [i] : []);
    if (positions.length !== 1) return [];
    const rows = [statement];
    for (let next = positions[0] + 1; rows.length <= 8; next++) {
      if (checkSelectedProse(statement, undefined, cited, input, knowledge, [passage.recordId], rows) === 'COVERED') {
        return [{ text: rows.join(' ') }];
      }
      const neighbor = sentences[next];
      if (!neighbor || !gamingDetachedQualification(neighbor)) break;
      rows.push(neighbor);
    }
    return [];
  });
}

/** How the catalog reads the blocks of one acquired record for one request part. */
interface GamingBlockReading {
  /** The text answers the request part being offered. */
  supports: (text: string) => boolean;
  /** An explicit limit or dependent continuation of the block. A following
   * neighbor is also read beside the block just before it. */
  attaches: (neighbor: string, block: string, following: boolean, previous: string) => boolean;
  /** Read with the passage, the next block answers a part of the request that neither answers alone. */
  completes: (passage: string, block: string) => boolean;
  /** The block after a heading is the route section that continues the block before the heading. */
  continues: (before: string, heading: string, block: string) => boolean;
  /** The passage can be printed as acquired text. */
  printable: (passage: string) => boolean;
}

/**
 * Offer acquired prose by its blocks. Each heading, paragraph and list item of
 * acquired text is its own line. A passage is one paragraph or list item that
 * ends a complete sentence and supports the request, with the blocks that
 * depend on it beside it: its explicit limits and dependent continuations, a
 * limitation that follows it and answers nothing alone, the next block when
 * only the two together answer a part of the request, and the route section
 * that the article scope keeps as the continuation of its last sentence. A
 * label or fragment cannot begin a passage. An attached restriction or
 * prerequisite list is part of the instruction it governs. When a
 * passage of a paragraph group cannot be printed, the group offers none, so
 * its remaining blocks never stand in for the answer that the source gives.
 */
function gamingBlockPassages(text: string, reading: GamingBlockReading): Array<{ text: string }> {
  // A sentence mark left without words, such as the end of a removed label,
  // does not begin a printed passage.
  const blocks = text.split(/\r?\n\s*\n/u).flatMap((group, index) => group.split(/\r?\n/u)
    .map(block => block.trim().replace(/^[^\p{L}\p{N}]*[.!?]\s+/u, '')).filter(Boolean).map(body => ({ body, group: index })));
  const sentence = (index: number) => index >= 0 && index < blocks.length && /[.!]$/u.test(blocks[index].body)
    && !/^#{1,6}\s/u.test(blocks[index].body);
  const restriction = (index: number) => index >= 0 && index < blocks.length && gamingBlockRestriction(blocks[index].body);
  const offered = blocks.flatMap(({ body, group }, index) => {
    if (!sentence(index)) return [];
    const supported = reading.supports(body);
    if (!supported && !(sentence(index + 1) && reading.completes(body, blocks[index + 1].body))) return [];
    let start = index;
    let end = index + 1;
    let completed = false;
    const passage = () => blocks.slice(start, end).flatMap((block, offset) =>
      start + offset < index || sentence(start + offset) || restriction(start + offset) ? [block.body] : []).join(' ');
    while (restriction(start - 1) || sentence(start - 1) && reading.attaches(blocks[start - 1].body, body, false, '')) start--;
    // A label followed by a list of materials can be the only indication
    // that the items are required. Keep their source order and the label.
    for (let item = start - 1; item >= 0 && blocks[item].group === group && !sentence(item); item--) {
      if (/^(?:prerequisites?|requirements?|required (?:items|materials|equipment))[:]?$/iu.test(blocks[item].body)) {
        if (item < start - 1) start = item;
        break;
      }
    }
    for (;;) {
      if (restriction(end) || sentence(end) && reading.attaches(blocks[end].body, body, true, blocks[end - 1].body)) end++;
      else if (sentence(end) && reading.completes(passage(), blocks[end].body)) { end++; completed = true; }
      else if (!sentence(end) && sentence(end + 1)
        && reading.continues(blocks[end - 1].body, blocks[end].body, blocks[end + 1].body)) end += 2;
      else break;
    }
    const printed = passage();
    return supported || completed && reading.supports(printed) ? [{ text: printed, group }] : [];
  });
  const unprintable = new Set(offered.filter(item => !reading.printable(item.text)).map(item => item.group));
  return offered.filter(item => !unprintable.has(item.group)).map(({ text }) => ({ text }));
}

/** A documented overview quotes a passage only when all of it is attributable
 * gameplay about the topic, apart from the dependent limits of a topical
 * sentence. A topical sentence cannot vouch for unrelated text in the same record. */
function documentedOverviewQuotes(rendered: string, topic: string, game: string | undefined,
  metadata: { title?: string; headings?: string }): boolean {
  const attributed = gamingAttributableClaimText(rendered, game, metadata);
  // Keep dependent limits and tracking details with their antecedent.
  return attributed.replace(/\s+/gu, ' ').trim() === rendered.replace(/\s+/gu, ' ').trim()
    && rendered.split(/\r?\n+|(?<=[.!?])\s+/u).every((sentence, index) =>
      gamingLexicalTokens(sentence).some(word => overviewTopicWord(word) === topic)
      || index > 0 && (gamingOverviewDependentLimit(sentence, [topic])
        || /^(?:it (?:is|was) (?:also )?(?:here|there) (?:that|where)|they can do so)\b/iu.test(sentence)));
}

/** Trinity selects owned passages or relationships projected from them. Only
 * those passages and bounded, evidence-bound summaries reach delivery. */
export function createGamingEvidenceClaims(input: GamingRetrievalPolicyInput, knowledge: GamingStoredKnowledgeContext,
  coverage: GamingRequestCoverageAssessment, requiredSourceIds: readonly string[], observeCitation: CitationObserver,
  observeClaims: (counts: GamingClaimCounts) => void, hasQualifications: boolean, sourceScoped = false,
  documentedVersion?: string): (GamingEvidenceSelection & {
    matchesEvidence: () => boolean; matches: (answer: string) => boolean; readonly delivery: GamingClaimDelivery | 'WITHHELD';
    /** Parts of the request that the last selection reported as not stated by the offered evidence. */
    readonly notStated: readonly string[];
    /** The server's notice naming those parts, present when the remaining parts were delivered. */
    readonly notStatedNotice: string | undefined;
  }) | undefined {
  const named = gamingAnswerRequirements(input, knowledge, coverage);
  const checkedLocation = gamingCheckedLocationRequirement(input);
  const documentedOverview = !sourceScoped && Boolean(documentedVersion) && !named.length && isGamingBroadOverview(input, coverage);
  const conditioned = conditionedActionScope(input, knowledge, coverage, named);
  if (!coverage.coverageSatisfied) return;
  if (conditioned && (conditioned.conflicting || conditioned.limits.some(limit => !limit.passage))) return;
  const requirements = buildGamingRequestRequirements(input);
  // Any other guide question selects among the approved passages for its
  // topic. The model chooses passages and the answer is their acquired text,
  // so no wording comparison decides delivery.
  const general = !sourceScoped && !documentedOverview && !conditioned && !checkedLocation
    && !named.some(item => item.relation === 'subject' || item.earlyEquipmentUpgrade || item.ingredientQuantities !== undefined);
  const passageScoped = sourceScoped || documentedOverview || general;
  const broadTopic = passageScoped && !requirements.length && !named.length;
  const obligations: ReturnType<typeof buildGamingRequestRequirements> = conditioned ? [{ requirement: conditioned.requirement, terms: conditioned.terms }] : broadTopic
    ? coverage.requirementSupport.map(({ requirement }) => ({ requirement, terms: buildGamingClaimCoverageTerms(input) }))
    : requirements.length ? requirements : named;
  if (!obligations.length) return;
  // Include text and applicability, as well as exact revisions and ordered citation metadata.
  const fingerprint = () => gamingClearHash([input, requiredSourceIds, knowledge.sources, knowledge.evidence, sourceScoped]);
  const binding = fingerprint();
  const catalog = new Map<string, ClaimEvidence>();
  // Whether acquired text answers a part of the request, as a block is
  // admitted for that part. Each block is read once per part.
  const answered = new Map<string, boolean>();
  const answersPart = (body: string, part: (typeof obligations)[number], sourceNumber: number, headingPath?: readonly string[]) => {
    const key = JSON.stringify([obligations.indexOf(part), sourceNumber, headingPath ?? null, body]);
    const known = answered.get(key);
    if (known !== undefined) return known;
    const claims = gamingAttributableClaimText(body, input.game, { title: knowledge.sources[sourceNumber - 1].title,
      headings: headingPath?.at(-1), completion: Boolean(part.completionTitle) });
    const answers = Boolean(claims) && (broadTopic ? gamingTermCoverage(claims, part.terms) >= 0.5
      : gamingRequirementSupported(claims, part, body, input.game, input.requestedVersion, headingPath));
    answered.set(key, answers);
    return answers;
  };
  for (const requirement of obligations) {
    const recipe = requirement.ingredientQuantities !== undefined;
    const recipeIdentities = new Set<string>();
    const location = checkedLocation?.requirement === requirement.requirement ? checkedLocation : undefined;
    const locationOwner = location && new RegExp('^(?:(?:the|an?)\\s+)?' + gamingRequirementSubject(location.terms) + '\\b', 'iu');
    const locationIdentities = new Set<string>();
    const subjectId = 'subject_' + gamingClearHash([input.game, requirement.terms, requirement.completionTitle]).slice(0, 16);
    for (const passage of gamingRequirementPassages(input, knowledge, coverage, requirement, broadTopic)) {
      const sourceNumber = knowledge.sources.findIndex(source => source.sourceId === passage.sourceId && source.url === passage.publicUrl) + 1;
      if (!sourceNumber || !passage.revisionId) return;
      const record = knowledge.evidence?.find(item => item.sourceId === passage.sourceId && item.publicUrl === passage.publicUrl
        && item.recordId === passage.recordId && item.revisionId === passage.revisionId);
      if (!record) return;
      const source = knowledge.sources[sourceNumber - 1];
      const patch = source.verifiedPatchVersion ?? source.freshnessMetadata?.patch;
      // This route quotes documented gameplay within the existing patch notice.
      // Do not use it to bind unverified, preview, or mixed-version passages.
      if (documentedOverview && (record.evidenceUnits?.length || patch !== documentedVersion
        || source.clearSourceAssessment?.gates.compatibility !== 'verified'
        || source.freshnessMetadata?.sourcePreview || source.freshnessMetadata?.metadataUnverified
        || hasDifferentOverviewPatch(record, documentedVersion))) continue;
      const unit = passage.unitId ? record.evidenceUnits?.find(item => item.id === passage.unitId) : undefined;
      if (passage.unitId && (!unit || unit.integrity.status !== 'complete')) continue;
      // A row offered for a topic must be about it, as a paragraph must.
      if (unit && broadTopic && gamingTermCoverage(unit.text, requirement.terms) < 0.5) continue;
      const acquiredText = unit?.text ?? record.text;
      // An authored metadata field belongs in the backend notice. Remove
      // only a complete date label, preserving the acquired gameplay around it.
      const text = sourceScoped && !unit
        ? acquiredText.replace(ACQUIRED_SOURCE_DATE_LABEL, (label: string, index: number) => {
          const local = gamingApplicabilityAssertionContext(acquiredText, index);
          return local.complete && !local.reference ? ' ' : label;
        }).trim() : acquiredText;
      const locationStatements: string[] = [];
      if (location && locationOwner) {
        if (unit) continue;
        for (const line of gamingMechanicSentences(passage.text, location)) {
          const statement = line.trim();
          if (!locationOwner.test(statement)) continue;
          const claims = gamingMechanicClaims(statement, location, true);
          for (const claim of claims) locationIdentities.add(claim);
          if (claims.length === 1) locationStatements.push(statement);
        }
        if (locationIdentities.size > 1) return;
      }
      const answers = (body: string, part: (typeof obligations)[number]) => answersPart(body, part, sourceNumber, record.headingPath);
      const printable = (body: string) => safeClaimPassage(body) && !qualifiedClaimExceedsScope(body)
        && (!documentedOverview || documentedOverviewQuotes(body, overviewTopicWord(requirement.terms[0]), input.game,
          { title: source.title, headings: record.headingPath?.at(-1) }));
      const owned = location ? acquiredLocationSpans(input, knowledge, locationStatements, passage, sourceNumber, text)
        : conditioned
        ? conditioned.limits.filter(limit => limit.recordId === record.recordId && limit.source === sourceNumber)
          .map(limit => ({ text: limit.passage! }))
        : requirement.earlyEquipmentUpgrade
        ? gamingEarlyEquipmentUpgradePassages(gamingAttributableClaimText(text, input.game, {
          title: source.title, headings: record.headingPath?.at(-1) }), requirement).map(text => ({ text }))
        : requirement.relation === 'subject' && !('subjectValue' in passage && passage.subjectValue)
        ? gamingSubjectPassages(text, requirement.terms, input.game, input.requestedVersion, record.headingPath)
          .filter(item => gamingSubjectDetailSupportsRequirement(item.detail, requirement))
        : (passageScoped || recipe) && !unit
          ? gamingBlockPassages(text, {
            supports: body => answers(body, requirement),
            attaches: (neighbor, body, following, previous) => following
              ? GAMING_SUBJECT_LIMIT.test(neighbor) || /^(?:it|they|this|that)\s+/iu.test(neighbor)
                || gamingDetachedQualification(neighbor, [], { requirement, text: body })
                // A limitation that answers no part of the request alone and
                // continues the topic of the block before it stays with it.
                || gamingDetachedQualification(neighbor) && !obligations.some(other => answers(neighbor, other))
                  && gamingTermCoverage(neighbor, gamingSourceTopicTerms(previous)) > 0
              : gamingDetachedQualification(neighbor, [], { requirement, text: body }),
            completes: (body, neighbor) => obligations.some(other => !answers(body, other) && !answers(neighbor, other)
              && answers(body + ' ' + neighbor, other)),
            continues: (before, heading, neighbor) => gamingArticleRouteContinuation(before, heading, neighbor) === neighbor,
            printable
          })
        : [{ text }];
      for (const item of owned) {
        const body = item.text.trim();
        const rendered = [body, ...(unit?.context.qualifiers?.filter(qualifier => !body.includes(qualifier)) ?? [])].join(' ');
        if (!safeClaimPassage(rendered) || (passageScoped || recipe) && qualifiedClaimExceedsScope(rendered)
          || !gamingPassageAddressesRequest(input, rendered, false)) continue;
        if (recipe) {
          const recipeText = gamingAttributableClaimText(rendered, input.game, { title: source.title, headings: record.headingPath?.at(-1) });
          const recipeIdentity = gamingRecipeIdentity(recipeText, requirement, input.game);
          if (!recipeIdentity) continue;
          recipeIdentities.add(recipeIdentity);
          if (recipeIdentities.size > 1) return;
        }
        if (documentedOverview && !documentedOverviewQuotes(rendered, overviewTopicWord(requirement.terms[0]), input.game,
          { title: source.title, headings: record.headingPath?.at(-1) })) continue;
        // A general passage is offered once, however many parts of the
        // question it answers. Selecting it covers each of those parts.
        const id = 'evidence_' + gamingClearHash([binding, general ? 'passage' : requirement.requirement, record.sourceId, record.publicUrl,
          record.revisionId, record.recordId, passage.unitId, rendered]).slice(0, 24);
        const facts = !conditioned && (requirement.relation === 'subject' || passageScoped)
          ? projectSubjectEvidence(input, knowledge, requirement, [{ ...passage, text: body }]) : [];
        const offered = general ? catalog.get(id) : undefined;
        if (offered) {
          if (!claimEvidenceCovers(offered, requirement.requirement)) (offered.alsoCovers ??= []).push(requirement.requirement);
          const known = new Set(offered.facts.map(fact => JSON.stringify(fact)));
          offered.facts.push(...facts.filter(fact => !known.has(JSON.stringify(fact))));
          continue;
        }
        const version = typeof patch === 'string' ? patch : undefined;
        const conversionResult = requirement.conversionInput && 'detail' in item && typeof item.detail === 'string'
          ? gamingSubjectConversionResult(item.detail, requirement.conversionInput) : undefined;
        catalog.set(id, { id, subjectId, sourceNumber, requirement: requirement.requirement, text: rendered, facts, version, conversionResult });
      }
    }
  }
  const evidence = [...catalog.values()];
  if (!evidence.length || evidence.length > MAX_SUBJECT_CLAIMS
    || obligations.some(item => !evidence.some(entry => claimEvidenceCovers(entry, item.requirement)))) return;
  // A required guide without an offered passage could never be selected.
  if (general && requiredSourceIds.some(id => !evidence.some(entry => knowledge.sources[entry.sourceNumber - 1].sourceId === id))) return;
  // A general selection is complete only when every part of the request has
  // a passage, so each general entry names the parts it was admitted for.
  // The model may report a part of the request as not stated by the offered
  // passages. That can only reduce what is delivered. The parts are always
  // the server's reading of the player's words. For a subject the frontend
  // named, no word comparison ties them to a passage. Otherwise they are the
  // requirements the passages were found for.
  const reportsParts = general || Boolean(conditioned);
  const hinted = reportsParts ? gamingHintedRequestParts(input) : [];
  // Each part is named by bounded plain words.
  const requestParts = (!reportsParts ? [] : hinted.length ? hinted : obligations)
    .map(({ requirement, terms }) => ({ label: requirement, words: gamingBoundedWords(terms) }));
  const parts = requestParts.every(part => part.words) && new Set(requestParts.map(part => part.label)).size === requestParts.length
    ? requestParts : [];
  const sourceCatalog = 'Verified claim evidence:\n' + JSON.stringify(evidence.map(({ id, subjectId, sourceNumber, text, facts, requirement, alsoCovers }) =>
    ({ id, subjectId, sourceNumber, ...(general ? { covers: [requirement, ...(alsoCovers ?? [])] } : {}), text,
      facts: facts.flatMap(fact => claimFields(fact) ?? []) })))
    + (parts.length ? '\nRequest parts:\n' + JSON.stringify(parts.map(({ label, words }) =>
      ({ part: label, ...(words === label ? {} : { words }) }))) : '');
  if (sourceCatalog.length > 20_000) return;
  const matchesEvidence = () => binding === fingerprint();
  let approved: string | undefined;
  let delivery: GamingClaimDelivery | 'WITHHELD' = 'WITHHELD';
  let notStated: string[] = [];
  let notStatedNotice: string | undefined;
  const properties = Object.fromEntries(CLAIM_KEYS.map(key => [key,
    key === 'relation' ? { type: 'string', enum: CLAIM_RELATIONS }
      : key === 'evidenceId' ? { type: 'string', enum: [...catalog.keys()] } : { type: 'string' }]));
  return {
    matchesEvidence,
    matches: answer => approved !== undefined && answer === approved && matchesEvidence(),
    get delivery() { return delivery; },
    get notStated() { return notStated; },
    get notStatedNotice() { return notStatedNotice; },
    sourceCatalog,
    instructions: 'Answer the original question using only Verified claim evidence. Match each evidenceId and subjectId. '
      + 'The reasoning draft may use equivalent wording. Check the selected passage for action order, quantities, prerequisites, and exceptions. '
      + 'For a typed relationship give its relation, attribute, value, unit and condition, preserving qualifiers and classification. '
      + 'For a complete natural-language passage use relation passage and empty strings for attribute, value, unit and condition. '
      + 'The backend presents selected passages in your order and resolves citations. Select relevant passages for each part of the request, '
      + 'including any explicitly required guide. Use no free prose, URLs, or citation markers.'
      + (general ? ' Each entry lists in covers the parts of the request it answers. Select at least one entry for every listed part.' : '')
      + (parts.length ? ' Request parts lists what the player asked. When the listed evidence does not state the answer to one of them,'
        + ' name it in notStated and select entries only for the others. Leave notStated empty when the evidence answers every one.' : ''),
    format: { type: 'json_schema', json_schema: { name: 'gaming_evidence_claims_v1', strict: true, schema: {
      type: 'object', additionalProperties: false, required: parts.length ? ['claims', 'notStated'] : ['claims'],
      properties: { claims: { type: 'array', items: {
        type: 'object', additionalProperties: false, required: [...CLAIM_KEYS], properties
      } }, ...(parts.length ? { notStated: { type: 'array', items: { type: 'string', enum: parts.map(part => part.label) } } } : {}) }
    } } },
    render(candidate) {
      approved = undefined;
      delivery = 'WITHHELD';
      notStated = [];
      notStatedNotice = undefined;
      const counts = { supported: 0, unsupported: 0, contradicted: 0, indeterminate: 0, notAssessed: 0,
        subjectBindingFailures: 0, citationBindingFailures: 0, coverageGaps: 0 };
      const reasons = new Set<GamingClaimRejectionReason>();
      const finish = (answer?: string, partial = false) => {
        observeClaims({ ...counts, qualifications: !hasQualifications ? 'none' : answer ? 'preserved' : 'withheld',
          substantiveContentSurvived: Boolean(answer), rejectionReasons: [...reasons] });
        if (!answer) throw gamingSelectionRejection('Gaming evidence claims rejected');
        approved = answer;
        delivery = partial ? 'PARTIAL' : 'VERIFIED';
        return answer;
      };
      const bindingFailure = (resolution: GamingCitationResolution) => {
        counts.citationBindingFailures++;
        counts.notAssessed++;
        reasons.add('EVIDENCE_BINDING');
        observeCitation(resolution);
      };
      if (!matchesEvidence() || candidate.length > MAX_GAMING_ANSWER_CHARS * 2) {
        bindingFailure(matchesEvidence() ? 'REFERENCE_LIMIT' : 'EVIDENCE_BINDING_CONFLICT');
        return finish();
      }
      let parsed: unknown;
      let parsedKeyCount = 0;
      try {
        parsed = JSON.parse(candidate, (_key, value: unknown) => {
          if (value && typeof value === 'object' && !Array.isArray(value)) parsedKeyCount += Object.keys(value).length;
          return value;
        });
      } catch { /* Count unassessed output below. */ }
      const reply = parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed as { claims?: unknown; notStated?: unknown } : undefined;
      const keys = reply ? Object.keys(reply) : [];
      const reported = keys.includes('notStated') ? reply!.notStated : [];
      // An offered part may be reported once. Anything else is not a selection.
      const declared = parts.length > 0 || !keys.includes('notStated') ? Array.isArray(reported)
        && reported.every(label => typeof label === 'string' && parts.some(part => part.label === label))
        && new Set(reported).size === reported.length ? new Set(reported as string[]) : undefined : undefined;
      const claims = reply && keys.includes('claims') && keys.length === (keys.includes('notStated') ? 2 : 1) ? reply.claims : undefined;
      const nothingStated = declared !== undefined && parts.length > 0 && declared.size === parts.length;
      if (!Array.isArray(claims) || !declared || !claims.length && !nothingStated || claims.length > MAX_SUBJECT_CLAIMS) {
        bindingFailure('MISSING_EVIDENCE_ASSOCIATION');
        return finish();
      }
      if (nothingStated) {
        // The model read the offered passages and found no part of the request
        // in them. Nothing is delivered and the gap is reported by part.
        notStated = [...declared];
        counts.coverageGaps = parts.length;
        reasons.add('COVERAGE_GAP');
        return finish();
      }
      // Consume complete JSON string tokens, including values, before checking
      // for member separators. Any extra key was collapsed by JSON.parse.
      const keyCount = [...candidate.matchAll(/"(?:\\.|[^"\\])*"(\s*:)?/gu)].filter(match => match[1]).length;
      if (keyCount !== parsedKeyCount) {
        counts.notAssessed++;
        reasons.add('NOT_ASSESSED');
        return finish();
      }
      // Confirmed conflicts in the acquired catalog cannot be hidden by
      // choosing a different relationship about the same game subject.
      const materialConflict = hasGamingProseConflict(input,
        knowledge.evidence?.filter(row => !row.evidenceUnits?.length).map(row => row.text) ?? [])
        || evidence.some((entry, index) => evidence.slice(index).some(other =>
        other.subjectId === entry.subjectId && other.version === entry.version
        && ((entry.conversionResult && other.conversionResult && entry.conversionResult !== other.conversionResult)
          || entry.facts.some(left => other.facts.some(right => left !== right
            && (contradictsAcquiredClaim(left, right) || contradictsAcquiredClaim(right, left)))))));
      if (materialConflict) {
        counts.contradicted++;
        reasons.add('CONTRADICTED');
        return finish();
      }
      let malformedClaim = false;
      const chosen = new Set<ClaimEvidence>();
      for (const claim of claims) {
        if (!isBoundClaim(claim)) {
          // An empty JSON object asserts nothing and contains no attempted
          // binding. Any nonempty or non-object malformed row remains fatal.
          if (!claim || typeof claim !== 'object' || Array.isArray(claim) || Object.keys(claim).length !== 0) malformedClaim = true;
          counts.notAssessed++;
          reasons.add('NOT_ASSESSED');
          continue;
        }
        const entry = catalog.get(claim.evidenceId);
        if (!entry) {
          bindingFailure(claim.evidenceId ? 'UNKNOWN_EVIDENCE_IDENTIFIER' : 'MISSING_EVIDENCE_ASSOCIATION');
          continue;
        }
        if (claim.subjectId !== entry.subjectId) {
          counts.subjectBindingFailures++;
          counts.notAssessed++;
          reasons.add('SUBJECT_BINDING');
          continue;
        }
        const typed = entry.facts.filter(fact => fact.fact.relation !== 'statement');
        const comparisons = claim.relation === 'passage'
          ? [claim.attribute || claim.value || claim.unit || claim.condition ? 'unsupported' : 'supported']
          : typed.map(fact => compareBoundClaim(claim, fact));
        if (comparisons.includes('contradicted')) {
          counts.contradicted++;
          reasons.add('CONTRADICTED');
        } else if (comparisons.includes('supported')) {
          counts.supported++;
          chosen.add(entry);
        } else if (comparisons.includes('indeterminate') || !comparisons.length) {
          counts.indeterminate++;
          reasons.add('INDETERMINATE');
        } else {
          counts.unsupported++;
          reasons.add('UNSUPPORTED');
        }
      }
      // An invalid shape or fabricated binding invalidates the entire output.
      if (malformedClaim || counts.citationBindingFailures || counts.subjectBindingFailures) return finish();
      const selected = [...chosen];
      // A part reported as not stated needs no passage. Every other part does.
      // The parts of a hinted subject excuse none of its passages.
      const owed = hinted.length ? obligations : obligations.filter(({ requirement }) => !declared.has(requirement));
      // Only a visible passage can satisfy a source obligation. Do not credit a
      // chosen row the model also disclaims, even if its evidence ID is valid.
      const printed = selected.filter(entry => owed.some(({ requirement }) => claimEvidenceCovers(entry, requirement)));
      const cited = new Set(printed.map(item => knowledge.sources[item.sourceNumber - 1].sourceId));
      counts.coverageGaps = owed.filter(({ requirement, countUnit }) => !printed.some(entry => claimEvidenceCovers(entry, requirement)
        && (!countUnit || entry.facts.some(({ fact }) => gamingSubjectCountMatches(fact, countUnit))))).length
        + requiredSourceIds.filter(id => !cited.has(id)).length;
      if (!declared.size && !gamingPassageAddressesRequest(input, printed.map(entry => entry.text).join('\n'))) counts.coverageGaps++;
      if (!printed.length || counts.coverageGaps || !hinted.length && selected.some(entry =>
        [...declared].some(part => claimEvidenceCovers(entry, part)))) {
        reasons.add('COVERAGE_GAP');
        return finish();
      }
      const projectedOverview = passageScoped || conditioned ? undefined : guideOverviewLines(input, knowledge, printed, requiredSourceIds);
      const passages = projectedOverview ?? [...new Set(printed.map(item => item.text + ' [' + item.sourceNumber + ']'))];
      const incompleteExtraction = knowledge.sources.some(isGamingSourcePartiallyExtracted);
      const omittedDetails = counts.unsupported > 0 || counts.contradicted > 0 || counts.indeterminate > 0 || counts.notAssessed > 0;
      if (omittedDetails && !incompleteExtraction)
        passages.push(GAMING_OMITTED_DETAILS_NOTICE);
      // Name each reported part with the player's own words for it.
      const missing = parts.filter(part => declared.has(part.label));
      const notice = missing.length ? gamingUncoveredPartsNotice(missing.map(part => part.words)) : undefined;
      if (notice) passages.push(notice);
      const answer = passages.join('\n\n');
      if (answer.length > MAX_GAMING_ANSWER_CHARS) {
        observeCitation('REFERENCE_LIMIT');
        return finish();
      }
      observeCitation('RESOLVED_ASSOCIATION_WITHOUT_MARKER');
      notStated = missing.map(part => part.label);
      notStatedNotice = notice;
      return finish(answer, incompleteExtraction || omittedDetails || missing.length > 0);
    }
  };
}

/** Keep original, independently attributable clauses. Never move a citation
 * off a rejected clause or manufacture a new assertion from its words. */
export function retainGamingSubjectClaims(answer: string, input: GamingRetrievalPolicyInput,
  knowledge: GamingStoredKnowledgeContext, qualifications: string[], observe?: (counts: GamingClaimCounts) => void,
  requireVerifiedCoverage = false, onDeferredVerification?: () => void): string | undefined {
  const coverage = assessGamingRequestCoverage(input, knowledge);
  const requirements = gamingAnswerRequirements(input, knowledge, coverage);
  const counts: GamingClaimCounts = { supported: 0, unsupported: 0, indeterminate: 0,
    subjectBindingFailures: 0, citationBindingFailures: 0, qualifications: 'none' };
  const supported = (text: string, trace?: GamingClaimCounts) => hasGamingAnswerClaimCoverage(assessGamingAnswerCoverage(text, input, knowledge,
    coverage, undefined, undefined, qualifications, trace));
  const finish = (text?: string) => {
    counts.qualifications = !qualifications.length ? 'none' : text ? 'preserved' : 'withheld';
    counts.substantiveContentSurvived = Boolean(text);
    observe?.(counts);
    return text;
  };
  if (!requirements.length) {
    const decisions = assessGamingAnswerCoverage(answer, input, knowledge, coverage, undefined, undefined,
      qualifications, counts, requireVerifiedCoverage);
    // Prose is checked here only when no passage selection could be offered.
    // Both routes then need affirmative support for every statement.
    return finish(hasGamingAnswerClaimCoverage(decisions) ? answer : undefined);
  }
  if (requirements[0].relation !== 'subject') {
    if (onDeferredVerification) {
      onDeferredVerification();
      return answer;
    }
    const decisions = assessGamingAnswerCoverage(answer, input, knowledge, coverage, undefined, undefined, qualifications, undefined, true);
    const gaps = new Set(['MISSING_CLAIM', 'NO_SUPPORT', 'DISCLAIMER']);
    counts.supported = decisions.filter(row => row.accepted).length;
    counts.indeterminate = decisions.filter(row => gaps.has(row.reason)).length;
    counts.notAssessed = decisions.filter(row => row.reason === 'NOT_ASSESSED').length;
    counts.unsupported = decisions.length - counts.supported - counts.indeterminate - counts.notAssessed;
    counts.citationBindingFailures = decisions.filter(row => row.reason === 'CITATION_MISMATCH').length;
    counts.coverageGaps = counts.indeterminate + counts.notAssessed;
    counts.rejectionReasons = [
      ...(counts.coverageGaps ? ['COVERAGE_GAP' as const] : []),
      ...(counts.citationBindingFailures ? ['EVIDENCE_BINDING' as const] : [])
    ];
    return finish(hasGamingAnswerClaimCoverage(decisions) ? answer : undefined);
  }
  if (supported(answer, counts)) return finish(answer);
  const paragraphs = answer.split(/\r?\n(?:[ \t]*\r?\n)+/u);
  while (qualifications.includes(paragraphs[0])) paragraphs.shift();
  const parts = paragraphs.join('\n\n').split(/(?<=[.!?;](?: \[\d+\])?)\s+(?!\[)|(?<=\])\s+(?:and|but|then)\s+/iu);
  const visible = parts.map(part => part.replace(/^[\s>*_#-]+/u, '').replace(/[*_]/gu, ''));
  if (parts.length > 32 || parts.length < 2 || visible.some((part, i) => GAMING_SUBJECT_LIMIT.test(part) && !supported(parts[i]))) return finish();
  for (let index = parts.length - 1; index >= 0; index--) {
    // A clause after the removed fragment must stand on its own. Require
    // existing citation attachment so closing the gap cannot lend a citation.
    if (parts[index + 1] && !supported(parts[index + 1])) continue;
    const remaining = parts.filter((_, i) => i !== index);
    if (remaining.some(part => !subjectCitationRows(part, knowledge).some(row => row.cited?.size))) continue;
    const candidate = remaining.join(' ');
    if (supported(candidate)) return finish(candidate);
  }
  const retained = parts.filter(part => supported(part)).join(' ');
  return finish(retained && supported(retained) ? retained : undefined);
}

/** Keep the answer's location tuple and any unverified-applicability notice attached to its cited record. */
function assessReportedGamingLocation(answer: string, input: GamingRetrievalPolicyInput, knowledge: GamingStoredKnowledgeContext,
  coverage: GamingRequestCoverageAssessment): GamingAnswerRequirementDecision | undefined {
  if (!coverage.coverageSatisfied || coverage.materialConflict) return;
  const [report, qualification, extra] = subjectCitationRows(answer, knowledge);
  if (!report?.cited?.size || extra || qualification && !/^current applicability is unverified\.?$/iu.test(qualification.prose)) return;
  if (qualification && (!qualification.cited || qualification.cited.size !== report.cited.size
    || [...report.cited].some(number => !qualification.cited?.has(number)))) return;
  const selected = new Set(coverage.requirementSupport.flatMap(requirement => requirement.evidenceIds));
  const records = (knowledge.evidence ?? []).filter(record => selected.has(record.recordId)
    && !record.recordId.endsWith(':verification') && record.evidenceUnits?.length);
  if (!records.length) return;
  const units = records.flatMap(record => readGamingEvidenceUnits(record.evidenceUnits, record.publicUrl, record.text));
  const matching = new Set(matchingGamingLocationReportRows(report.prose, { ...input, units }));
  if (!matching.size) return;

  const citedRecords = [...report.cited].map(number => {
    const source = knowledge.sources[number - 1];
    if (!source || qualification && (input.requestedVersion || source.verifiedPatchVersion || source.freshnessMetadata?.patch)) return undefined;
    return records.find(record => record.sourceId === source.sourceId && record.publicUrl === source.url
      && record.evidenceUnits?.some(unit => matching.has(unit)));
  });
  return citedRecords.every(record => record !== undefined) ? {
    requirement: 'factual integrity', evidenceIds: [...new Set(citedRecords.map(record => record.recordId))],
    accepted: true, reason: 'COVERED'
  } : undefined;
}

/** The serving gate and private checkpoint replays use the same comparison.
 * Evidence IDs refer to selected support, never to model-supplied identifiers. */
export function assessGamingAnswerCoverage(answer: string, input: GamingRetrievalPolicyInput,
  knowledge: GamingStoredKnowledgeContext, coverage: GamingRequestCoverageAssessment,
  index?: GamingFreshnessEvidence, article?: GamingHybridAcceptedCandidate, qualifications?: string[],
  claimCounts?: GamingClaimCounts, requireExactCitationBinding = false): GamingAnswerRequirementDecision[] {
  const requirements = gamingAnswerRequirements(input, knowledge, coverage);
  const objectives = requirements.flatMap(item => item.completionTitle ? [item.completionTitle] : []);
  // Exclude only whole, leading, independently reconstructed notices.
  // Keep the delivered answer and its presentation binding unchanged.
  const expected = new Set(qualifications ?? gamingAnswerQualifications(input, knowledge));
  const paragraphs = answer.split(/\r?\n(?:[ \t]*\r?\n)+/u);
  while (expected.delete(paragraphs[0])) paragraphs.shift();
  answer = paragraphs.join('\n\n');
  if (!requirements.length) {
    const start = assessNumberedGamingStart(answer, input, knowledge, coverage);
    if (start) {
      if (claimCounts) {
        if (start.accepted) claimCounts.supported++;
        else if (start.reason === 'CITATION_MISMATCH') claimCounts.citationBindingFailures++;
        else claimCounts.unsupported++;
      }
      return [start];
    }
    const location = assessReportedGamingLocation(answer, input, knowledge, coverage);
    if (location) {
      if (claimCounts) claimCounts.supported++;
      return [location];
    }
    return assessGeneralGamingAnswer(answer, input, knowledge, coverage, claimCounts, requireExactCitationBinding);
  }
  // A server-rendered route numbers and cites every step. Compare complete
  // blocks to their own records. Never fall back to just the terminal key
  // for a shortened block or ignore text outside the requested objectives.
  const blocks = !requireExactCitationBinding && objectives.length && /^### [^\n]+\n1\. [^\n]+ \[\d+\]$/mu.test(answer)
    ? answer.split('\n\n') : undefined;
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
  const rows = (requireExactCitationBinding
    ? attributed.split(/\r?\n(?:[ \t]*\r?\n)+/u).flatMap(paragraph => citedStatements(paragraph, knowledge, true, true))
    : citedStatements(attributed, knowledge)).filter(row => !isGamingCapabilityNotice(row));
  const disclaimer = rows.some(({ prose }) => GAMING_COVERAGE_DISCLAIMER.test(prose));
  const topics = requirements.filter(item => item.relation === 'patch');
  const patchCovered = !topics.length || supportedPatchAnswer(rows, topics, input, knowledge, coverage, index, article, 'answer');
  const game = input.game && gamingRegistryLiteralPattern(input.game);
  const gamePrefix = game && new RegExp('^in (?:the game )?' + game + ',\\s+', 'iu');
  const subjectPattern = (item: typeof requirements[number]) => gamingRequirementSubject(item.terms);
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
  const sourceNumber = (passage: { sourceId: string; publicUrl: string }) =>
    knowledge.sources.findIndex(source => source.sourceId === passage.sourceId && source.url === passage.publicUrl) + 1;
  const citesSupport = (cited: Set<number>, supported: number[]) => cited.size > 0 && (requireExactCitationBinding
    ? [...cited].every(number => supported.includes(number))
    : supported.some(number => cited.has(number)));
  const assessedRows = new Set<number>();
  const coveredRouteRows = new Map<number, Set<number>>();
  const decisions = requirements.map(requirement => {
    const evidenceIds = coverage.requirementSupport.find(row => row.requirement === requirement.requirement)?.evidenceIds ?? [];
    const decision = (reason: GamingAnswerRequirementDecision['reason']) =>
      ({ requirement: requirement.requirement, evidenceIds: [...evidenceIds], accepted: reason === 'COVERED', reason });
    if (disclaimer) return decision('DISCLAIMER');
    if (requirement.relation === 'patch') return decision(patchCovered ? 'COVERED' : 'UNSUPPORTED_PATCH');
    const passages = gamingRequirementPassages(input, knowledge, coverage, requirement);
    if (!passages.length) return decision('NO_SUPPORT');
    if (requirement.relation === 'subject') return decision(subjectAnswerSupported(subjectCitationRows(answer, knowledge), input, knowledge, requirement, passages, claimCounts)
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
        const source = sourceNumber(passage);
        if (blocks) {
          if (source && eligible.some(route => route.steps.length && route.steps.every(step => step && passage.text.includes(step))
            && remaining.delete(renderGamingProcedure(title, route.steps, source)))) return decision('COVERED');
          reason = 'ACTION_MISMATCH';
          continue;
        }
        if (!procedure.some(row => row.prose && row.citedNumbers.has(source))) {
          if (reason === 'NO_SUPPORT') reason = 'CITATION_MISMATCH';
          continue;
        }
        const steps = procedure.map(row => ({ prose: row.prose, cited: !!row.prose && row.citedNumbers.has(source) }));
        // A terminal event may span two sentences. Credit only the complete,
        // cited ending of one unambiguous procedure. The remaining steps
        // still have to establish the objective, action and restrictions.
        const outcome = objectives.length === 1 && eligible.length === 1 && eligible[0].outcome;
        if (outcome) {
          // The completed state and its adjectival form assert the same
          // terminal result. Compare the whole event, including its timing.
          const terminal = (text: string) => text.replace(/\.$/u, '')
            .replace(/^((?:the|this) (?:mission|quest|chapter|level) is complete)d\b/iu, '$1');
          const ending = outcome.split(/(?<=[.!?])\s+/u);
          const tail = steps.slice(-ending.length);
          if (steps.length > ending.length && tail.every((step, i) => step.cited
            && terminal(step.prose) === terminal(ending[i]))) steps.length -= ending.length;
        }
        const coveredIndices: number[] | undefined = requireExactCitationBinding ? [] : undefined;
        const outcomeDecision = gamingCompletionAnswerDecision(steps, eligible.map(item => item.command), title, passage.text,
          objectives.length > 1, coveredIndices);
        if (outcomeDecision === 'COVERED' && coveredIndices) {
          // The exact recognized ending was already matched before removing it from the procedure comparison.
          for (let index = steps.length; index < procedure.length; index++) coveredIndices.push(index);
          for (const index of coveredIndices) {
            const supported = coveredRouteRows.get(index) ?? new Set<number>();
            supported.add(source);
            coveredRouteRows.set(index, supported);
          }
        }
        if (outcomeDecision === 'COVERED' || reason !== 'COVERED') reason = outcomeDecision;
        if (reason === 'COVERED' && !requireExactCitationBinding) break;
      }
      return decision(reason);
    }
    const mechanic = requirement.relation === 'function';
    const effectKey = (claim: string) => mechanic ? claim.replace(/^act as:/u, 'serve as:') : claim;
    const supports = passages.map(chunk => ({ number: sourceNumber(chunk),
      claims: gamingMechanicClaims(chunk.text, requirement, mechanic).map(effectKey) }));
    if (mechanic && requirement.condition && evidenceIds.length === 1 && !supports.some(source => source.claims.length)) {
      // The player's situation can be worded differently from the acquired
      // rule. Verify an intact, cited source span when the predicate parser
      // cannot compare those conditions. A missing or changed clause fails.
      const literalRows = subjectCitationRows(answer, knowledge);
      const cited = literalRows[0]?.cited;
      const [source] = cited ?? [];
      const scoped = literalRows.map(row => subjectStatementInGame(row.prose, input, knowledge.sources, row.cited));
      if (cited?.size === 1 && literalRows.length === rows.length
        && literalRows.every((row, i) => row.paragraphIndex === literalRows[0].paragraphIndex && row.cited?.size === 1
          && source !== undefined && row.cited.has(source) && row.prose === rows[i].prose)
        && scoped.every((line): line is string => line !== undefined)
        && scoped.some(line => CONDITION.test(line) && gamingTermCoverage(line, requirement.terms) === 1)
        && gamingRequirementSupported(scoped.join(' '), requirement)
        && checkSelectedProse(scoped[0], undefined, cited, input, knowledge, evidenceIds, scoped) === 'COVERED') {
        rows.forEach((_, index) => assessedRows.add(index));
        return decision('COVERED');
      }
    }
    const subject = subjectPattern(requirement);
    // A singular reference may identify an unsupported follow-up. It never
    // establishes a positive claim or changes which records are eligible.
    const singular = new RegExp('^(?:each|every|an?|the) ' + requirement.terms.map(term =>
      gamingRegistryLiteralPattern(term.replace(/(?<!s)s$/iu, ''))).join(GAMING_SUBJECT_JOINER) + '\\b', 'iu');
    const named = new RegExp('\\b' + subject + '\\b', 'iu');
    const label = new RegExp('^(?:#{1,6} )?(?:the )?' + subject + '[:.]?$', 'iu');
    const explanation = new RegExp('^(?:these|this|those) ' + subject + ' ', 'iu');
    const otherMechanics = mechanic ? requirements.filter(item => item !== requirement && item.relation === 'function') : [];
    let covered = false;
    let active = false;
    for (const [index, { prose: raw, citedNumbers }] of (mechanic ? functionRows : rows).entries()) {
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
      if (claims.length || label.test(statement)) assessedRows.add(index);
      for (const claim of claims) {
        const matching = supports.filter(source => source.claims.includes(claim));
        if (!matching.length) return decision('UNSUPPORTED_CLAIM');
        if (!citesSupport(citedNumbers, matching.map(source => source.number))) return decision('CITATION_MISMATCH');
      }
      if (mechanic) {
        const location = { ...requirement, relation: 'location' as const };
        const places = gamingMechanicClaims(statement, location);
        const locationRequested = requirements.some(item => item.relation === 'location'
          && (!requireExactCitationBinding || item.terms.join(' ') === requirement.terms.join(' ')));
        if (!locationRequested && places.some(place => !citesSupport(citedNumbers,
          passages.filter(passage => gamingMechanicClaims(passage.text, location).includes(place)).map(sourceNumber)))) {
          return decision('UNSUPPORTED_LOCATION');
        }
        if (places.length && !locationRequested) assessedRows.add(index);
        // Check unparsed continuations, including denials, even after a
        // supported claim. A negative condition can have exact source support.
        if (!claims.length && !places.length && !label.test(statement) && (named.test(statement)
          || covered && singular.test(prose) || active && /^(?:this|that)\s+|\b(?:they|them|it)\b/iu.test(prose))) {
          // A demonstrative explanation can be outside the extracted action
          // predicate. Require the complete sentence on the same selected
          // record. It cannot establish a function or negate an earlier one.
          const explained = covered && explanation.test(prose) && !/\b(?:not|never|cannot|no longer)\b|n['’]t\b/iu.test(prose)
            && citesSupport(citedNumbers, passages.filter(passage => !passage.unitId && knowledge.evidence?.some(chunk =>
              chunk.recordId === passage.recordId && chunk.sourceId === passage.sourceId && chunk.revisionId === passage.revisionId
              && chunk.text.split(/\n+|(?<=[.!?])\s+/u).includes(prose))).map(sourceNumber));
          if (!explained) return decision('UNSUPPORTED_CLAIM');
          assessedRows.add(index);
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
        const source = sourceNumber(passage);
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
  if (requireExactCitationBinding && decisions.every(row => row.accepted)) {
    const unassessed = rows.some((_, index) => !assessedRows.has(index) && !coveredRouteRows.has(index));
    const mismatched = [...coveredRouteRows].some(([index, supported]) =>
      [...rows[index].citedNumbers].some(number => !supported.has(number)));
    if (unassessed || mismatched) return [...decisions, { requirement: 'factual integrity', evidenceIds: [],
      accepted: false, reason: mismatched ? 'CITATION_MISMATCH' : 'NOT_ASSESSED' }];
  }
  return decisions;
}

export function hasGamingAnswerClaimCoverage(decisions: readonly GamingAnswerRequirementDecision[]): boolean {
  return decisions.length > 0 && decisions.every(row => row.accepted);
}

export function gamingAnswerCoversRequest(answer: string, input: GamingRetrievalPolicyInput,
  knowledge: GamingStoredKnowledgeContext, coverage: GamingRequestCoverageAssessment,
  index?: GamingFreshnessEvidence, article?: GamingHybridAcceptedCandidate): boolean {
  return hasGamingAnswerClaimCoverage(assessGamingAnswerCoverage(answer, input, knowledge, coverage, index, article));
}

/** Structural citation and applicability checks for the exact candidate. */
export function checkGamingAnswerIntegrity(input: {
  answer: string; prompt: string; knowledge: GamingStoredKnowledgeContext; advisory: boolean;
  leadingQualifications?: readonly string[];
  sourceScopedNotice?: string;
  requireCitation?: boolean;
  /** The review of the answer decides what its statements rest on, by their meaning. */
  reviewed?: boolean;
  /** What a wording rule recognizes is refused only where no line that the answer cites prints it. The reviews decide the rest. */
  citedLinesDecide?: boolean;
  observeCitationResolution?: CitationObserver;
}): string | undefined {
  const { answer, prompt, knowledge, advisory } = input;
  if (!answer.trim() || answer.length > MAX_GAMING_ANSWER_CHARS) return 'INVALID_ANSWER_LENGTH';
  if (!input.reviewed && contradictsActionLimit(answer, knowledge.evidence)) return 'CONTRADICTORY_ACTION';
  const selected = selectedCitationIndices(knowledge);
  if (!selected.size || selected.has(0)) {
    input.observeCitationResolution?.('MISSING_EVIDENCE_ASSOCIATION');
    return 'CITATION_PROVENANCE_MISSING';
  }
  const view = citationView(answer);
  const numeric = activeCitationReferences(view);
  if (numeric.some(match => (match[1] ?? match[2])?.split(',').some(index => !selected.has(Number(index.trim()))))) {
    input.observeCitationResolution?.('UNKNOWN_SOURCE_IDENTIFIER');
    return 'CITATION_NOT_FOUND';
  }
  const rejectDestination = () => {
    input.observeCitationResolution?.('SOURCE_IDENTITY_MISMATCH');
    return 'CITATION_SOURCE_MISMATCH';
  };
  const selectedUrls = new Set([...selected].map(index => knowledge.sources[index - 1].url));
  if (MARKDOWN_REFERENCE_DEFINITION.test(answer)) return rejectDestination();
  for (const match of answer.matchAll(MARKDOWN_LINK)) {
    const destination = readGamingMarkdownCitationDestination(answer.slice(match.index + match[0].length));
    if (!destination || !selectedUrls.has(destination.url)) return rejectDestination();
    const label = citationLinkLabel(match[0]);
    if (label.references.some(index => !selected.has(index) || knowledge.sources[index - 1]?.url !== destination.url)
      || label.url && label.url !== destination.url) return rejectDestination();
  }
  const urls = gamingHybridCitationTargets(answer);
  if (urls.some(url => !selectedUrls.has(url))) return rejectDestination();
  if (!hasCitedNumber(view, numeric) && !activeCitationLinks(view).length
    && (input.requireCitation || gamingQuestionRequestsCitations(prompt))) {
    input.observeCitationResolution?.('MISSING_VISIBLE_CITATION');
    return 'CITATION_NOT_FOUND';
  }
  if (advisory && !(answer.includes(GAMING_UNVERIFIED_GUIDE_WARNING) || answer.includes(GAMING_STALE_GUIDE_WARNING))) {
    return 'FRESHNESS_WARNING_REQUIRED';
  }
  // A page can call a gate "live" or a character's build "current". Where the reviews decide the answer, a cited line that says so is
  // enough here. Both reviews are shown the notice as a limit, for a page that calls itself current.
  const claims = (text: string, objects: (text: string) => boolean) => input.citedLinesDecide ? gamingClaimsBeyondEvidence(text, knowledge, objects) : objects(text);
  if (advisory && claims(answer, gamingAnswerClaimsVerifiedCurrentness)) return 'UNSUPPORTED_CURRENTNESS_CLAIM';
  const patches = new Set(knowledge.sources.flatMap(source => [
    source.verifiedPatchVersion, source.freshnessMetadata?.patch, source.freshnessMetadata?.currentPatch
  ]).filter((value): value is string => typeof value === 'string'));
  if (patches.size || input.sourceScopedNotice) {
    // A backend warning can compare different releases. Only its exact leading
    // paragraphs describe the evidence gap. Check every subsequent claim.
    const paragraphs = answer.split(/\r?\n(?:[ \t]*\r?\n)+/u);
    const start = paragraphs.findIndex(paragraph => !input.leadingQualifications?.includes(paragraph));
    if (start < 0) return 'INVALID_ANSWER_LENGTH';
    const plain = (text: string) => text.normalize('NFKC').replace(/[*_`]/gu, '');
    const prose = plain(paragraphs.slice(start).join('\n'));
    if (input.sourceScopedNotice) {
      if (!paragraphs.slice(0, start).includes(input.sourceScopedNotice)) return 'FRESHNESS_WARNING_REQUIRED';
      const notice = input.reviewed ? input.sourceScopedNotice : undefined;
      if (claims(paragraphs.slice(start).join('\n\n'), text => qualifiedClaimExceedsScope(plain(text), notice))) return 'UNSUPPORTED_CURRENTNESS_CLAIM';
    }
    if (patches.size) {
      // A page can say in which earlier version something was added. The review then holds the number to the lines it cites.
      const written = input.reviewed ? new Set((input.knowledge?.evidence ?? []).flatMap(chunk => namedVersions(chunk.judgeSpan?.text ?? chunk.text))) : undefined;
      for (const [, version] of prose.replace(GUIDE_PATCH_UNCERTAINTY, '.').matchAll(ANSWER_PATCH_REFERENCE)) {
        if (!patches.has(version) && !written?.has(namedVersions('version ' + version)[0])) return 'UNSUPPORTED_CURRENTNESS_CLAIM';
      }
    }
  }
}
