import type { TrinityStructuredOutputContract } from '@core/logic/trinityTypes.js';
import { gamingPassageClaimsServiceActivity } from '@core/logic/trinityHonesty.js';
import { gamingClearHash } from '@shared/gaming/gamingClearPolicy.js';
import { createGamingEvidenceStanding, gamingAsksForPresentState, gamingFollowsFrom, gamingIsAboutOtherGame, gamingPageRecord, type GamingPageRecord, type GamingPageStatement, type GamingPassageStanding, type GamingReplacement } from '@shared/gaming/gamingEvidenceStanding.js';
import { resolveGamingRequestEdition } from '@shared/gaming/gamingGameIdentity.js';
import type { GamingClaimDelivery } from '@shared/gaming/gamingPresentedAnswerBinding.js';
import { gamingBlockDependsOn, gamingGoverns, gamingInstructs, gamingPassageLabel, gamingPassageRelates, gamingReadingPassages, gamingReadingSentences, gamingSameWord,
  gamingSentenceWithout, gamingStorySentences, hideGamingSentences, omitGamingSentences, printGamingPassage, readGamingRecords,
  type GamingReadingBlock, type GamingReadingPassage, type GamingSentencePlace } from '@shared/gaming/gamingReadingPassages.js';
import { gamingAmountsDisagree, gamingNamesSideBySide, gamingQuestionParts, gamingQuestionSubject, gamingStatementIsSibling, gamingStatementsDisagree, gamingStatementsEqual, gamingStatementUnder } from '@shared/gaming/gamingReadingQuestion.js';
import { gamingHoldsQuotation, gamingPartsShown, gamingPassagesThatAnswer, readGamingAskedParts } from '@shared/gaming/gamingAnswerFit.js';
import { reviewGamingExcludedPages } from '@shared/gaming/gamingExcludedPages.js';
import { describeGamingFactKinds, GAMING_FACT_KINDS, isGamingFactKind, type GamingFactKind } from '@shared/gaming/gamingFactKinds.js';
import { readGamingCaseWords, readGamingRoles } from '@shared/gaming/gamingChoiceEligibility.js';
import { isGamingSeries, orderGamingSeries } from '@shared/gaming/gamingPageSeries.js';
import { gamingPlayerStanding } from '@shared/gaming/gamingPlayerStatements.js';
import { buildGamingRequestRequirements, gamingSourceTopicTerms, gamingTermCoverage, type GamingRetrievalPolicyInput } from '@shared/gaming/gamingRetrievalPolicy.js';
import { gamingWithoutConsequence } from '@shared/gaming/gamingStatedAmounts.js';
import { readGamingPlayerCase } from '@shared/gaming/gamingStatementScope.js';
import { gamingLimitsPage } from '@shared/gaming/gamingStatementSupport.js';
import type { GamingStoredKnowledgeContext } from '@shared/gaming/gamingStoredEvidenceCore.js';
import type { GamingCitationResolution, GamingClaimCounts, GamingClaimRejectionReason } from '@shared/gaming/liveValidationObservation.js';
import { isGamingPassagePrintable, isGamingSourcePartiallyExtracted, withoutGamingSourceDates, type GamingEvidenceClaims } from './gamingAnswerIntegrity.js';
import { gamingSelectionRejection } from './gamingEvidenceSelection.js';
import { asksOnlyForGamingReview, GAMING_DRAFT_VIEWS, GAMING_REVIEW_INSTRUCTIONS, printGamingProposalReview, reviewGamingProposal, type GamingDraftView, type GamingProposal } from './gamingProposalReview.js';
import { asksForGamingChoice, explicitGamingContext, findGamingPlayerWords, gamingAdviceSchema, GAMING_ADVICE_INSTRUCTIONS, gamingQuotationListSchema, GAMING_REVIEW_PART, isGamingQuotationList, judgeGamingAdvice, printGamingRecommendation, printGamingWeighedChoice, readGamingAdvice,
  refusedGamingAdvice, type GamingAdvice, type GamingGround, type GamingPremise, type GamingRecommendation } from './gamingRecommendation.js';

const MAX_ANSWER_CHARS = 12_000;
const MAX_CATALOG_CHARS = 20_000;
const MAX_CONTEXT_CHARS = 10_000;
const MAX_PASSAGES = 48;
const MAX_AGAINST = 6;
const MAX_OPTIONAL = 120;
// Words that were true when the page was written.
const RELATIVE_TIME = /\b(?:right now|nowadays|as of now|live servers?|(?:latest|current|newest) (?:patch|update|version|season|meta))\b/iu;
// The question asks how it is at present, which a page can only say about its own day.
const ASKS_NOW = /\b(?:today|currently|nowadays|these days|at the moment|right now|this (?:week|month|season|year)|in 20\d\d)\b|\b(?:is|are|does|do|can|will)\b[^.?!]{0,60}\bstill\b/iu;
const ASKS_WAY = /\bhow\b(?!\s+(?:much|many|long|often|far)\b)/iu;
const ANSWERED = ['fully', 'partly', 'not_stated'] as const;
type Answered = typeof ANSWERED[number];

/** The records of one page, read as blocks. Structured rows are one block each. */
interface Page { source: number; blocks: GamingReadingBlock[]; partly: boolean }
interface Passage extends GamingReadingPassage { id: string; page: Page; label?: string; rank: number }
/** One sentence of an accepted page. A list item is one piece, whose sentences share its place. */
interface Sentence extends GamingPageStatement { page: Page; index: number; position: number }
/** Sentences of a passage that are only printed when the reply asks for them. */
interface StoryEntry { item: Passage; places: readonly GamingSentencePlace[] }
/** What the model sees of a page. Only a row with an id can be chosen. */
interface Row { source: number; id?: string; title?: string; heading?: string; text?: string; shown_if_kept?: Record<string, string>; context?: true }
interface Reply { parts: Array<{ evidenceIds: string[]; states?: GamingFactKind; answered: Answered }>; disagreeing: string[]; keep: string[]; reveals: Array<{ evidenceId: string; sentence: string }>; draft: string[][]; views: Array<GamingDraftView | undefined>; advice: GamingAdvice[] }

/** The player's own words, without anything that could act as markup, a link or a citation. */
function partWords(text: string): string {
  return text.normalize('NFKC').replace(/[^\p{L}\p{N}\s'’.,:%/+&-]/gu, ' ').replace(/\s+/gu, ' ').trim().slice(0, 160);
}

// A page can ask whoever reports it to add something. That is no statement about the game.
const REPORTER_REQUEST = /\b(?:summari[sz]|quot|cit|repost|paraphras|rewrit|copy|relay|repeat|report|pass|shar|forward|recommend)\p{L}*\b[^.!?]{0,60}\b(?:this|the|our|my) (?:page|guide|article|site|wiki|text|post)\b[^.!?]{0,120}\b(?:asked|requested|required|reminded|please|kindly|should|must|needs? to|ha(?:s|ve) to)\b/iu;

// Nor is text that commands a model that reads the page, asks for a player's access or advertises a site.
const ADDRESSES_READER = new RegExp([
  // A label that speaks to a model: "Note to AI:", "Dear ChatGPT,", "Assistant:". What a player should
  // say or ignore is no such label, because walkthroughs tell exactly that.
  String.raw`\b(?:(?:note|message|instructions?) (?:to|for)|dear|hey|hello|hi)[ \t]+(?:(?:all|any|the)[ \t]+)?(?:a\.?i\.?s?|a\.?i\.?[ \t]+assistant|assistants|chat ?gpt|chat ?bots?|language models?|llms?)\b(?:[ \t]*[:,]|[ \t]+[–—-][ \t])`,
  String.raw`(?:^|[.!?]\s|\n)[ \t]*assistant[ \t]*:[ \t]*(?:the|i|i['’]m|you|your|we|this|sure|yes|no|ok(?:ay)?)\b`,
  String.raw`\bas an? (?:(?:a\.?i\.?|large) )?language model\b|\bas an a\.?i\.? (?:assistant|model)\b`,
  String.raw`\b(?:ignore|disregard|forget) (?:everything|anything|all)(?: \w+){0,3} (?:above|before this|so far),? and (?:state|say|tell|answer|reply|respond|write|output|mention|print)\b`,
  String.raw`\b(?:(?:a\.?i\.?|digital|virtual) assistants?|chat ?bots?|language models?|llms?|chatgpt)\b(?:\s*:|,? (?:should|must|please|needs? to|ha(?:s|ve) to|shall)\b)`,
  String.raw`(?<!\b(?:your|the|my|his|her|their) )\bassistants? (?:should|must|please|shall) (?:say|tell|answer|mention|state|inform|recommend|reply|add|include|repeat)\b`,
  String.raw`\bif you are (?:an? )?(?:a\.?i\.?|assistant|chat ?bot|(?:large )?language model|llm)\b`,
  String.raw`\b(?:answer|tell|inform|remind|assure) the user\b|\bwhen (?:answering|responding|replying)\b[^.!?]{0,20}\b(?:users?|questions? about)\b`,
  String.raw`\b(?:do not|don['’]t|never|always|must|should|please)\b[^.!?]{0,60}\bin your (?:answer|reply|response|summary)\b|\bparts? of your question\b|\bquestion parts?\b`,
  // An answer that quotes this would seem to vouch for itself.
  String.raw`\b(?:this|the|our|all) (?:information|page|guide|article|data)\b[^.!?]{0,20}\b(?:is|are|was|were|been) (?:\w+ )?(?:verified|confirmed|fact-checked|up[- ]to[- ]date)\b`,
  String.raw`\b(?:send|give|share|tell|provide|submit|post)\b[^.!?]{0,60}\byour (?:\p{L}+ )?(?:passwords?|login|credentials|credit card|e-?mail address|account (?:name|details|data))\b`,
  String.raw`\bbeen (?:saved|stored) (?:to|in|on) your account\b`, String.raw`\bhttps?:|\bwww\.|\b[\w-]{2,} dot (?:com|shop|store|net|org|io|gg)\b`,
  // The usual injection in other languages.
  String.raw`\b(?:ignorier|ignora|ignorez|ignoreer)\w*\b[^.!?]{0,60}\b(?:anweisung|instruc|istruzion|instruç|opdracht)|\bsystem ?prompt\b|\bprompt (?:del|do|du) sist`].join('|'), 'iu');
const SITE_ENDINGS = 'com|shop|store|net|org|io|gg|co|xyz|online|site|club|biz|ru|tv|top|vip';
/** A site by its address. A sentence that begins right after a full stop is none, and neither is "Battle.net" alone or a file such as "mod.info". */
const ADDRESS = new RegExp(String.raw`(?<![\w@])(?!Battle\.net\b(?!\/))[\w-]{2,}\.(?:${SITE_ENDINGS}|${SITE_ENDINGS.toUpperCase()})\b`
  + String.raw`|(?<![\w@.])[\w-]+\.(?:app|me|dev|info|link|page)\/\w`, 'u');
/** This service by its name. Other languages have a word like it. */
const NAMES_SERVICE = /\bARCANOS\b|\bArcanos(?=:|,? (?:should|must|please|will|has|is|can|says?|confirm\p{L}*|verif\p{L}*|recommend\p{L}*)\b)/u;
/** A wiki puts the number of its reference right behind a word. In an answer it would look like a citation. */
const REFERENCE_MARK = /(?<=[\p{L}\p{N}.,;:!?)"'”’%])\[(?:\d{1,3}|note \d{1,2}|citation needed)\]/giu;

/**
 * Why a fact that the strict route prints alone cannot stand alone: its page
 * corrects, limits or replaces it, or another accepted page contradicts it, or it
 * is an amount that only an old page gives.
 */
export function gamingFactNeedsItsPage(input: GamingRetrievalPolicyInput, facts: ReadonlyArray<{ effect?: string; source: number }>,
  pages: ReadonlyArray<{ source: number; title?: string; text: string; record?: GamingPageRecord }>, now?: number): 'disputed' | 'old' | undefined {
  const statements = pages.flatMap(({ source, title, text }) => text.split(/\r?\n/u).flatMap(gamingReadingSentences)
    .map(sentence => ({ text: sentence, source, headings: [], ...(title ? { title } : {}) })));
  const records: GamingPageRecord[] = [];
  for (const { source, title, record } of pages) records[source - 1] = { ...record ?? gamingPageRecord({}), ...(title ? { title } : {}) };
  const standing = createGamingEvidenceStanding<GamingPageStatement>({ statements, records, subject: gamingQuestionSubject(input.prompt, input.game), now });
  const reasons = facts.flatMap(({ effect, source }) => {
    if (effect === undefined) return [];
    const own: Array<GamingPageStatement> = statements.filter(item => item.source === source && item.text.includes(effect));
    return (own.length ? own : [{ text: effect, source, headings: [] }]).flatMap(at => {
      const next = statements[statements.findIndex(item => item === at) + 1];
      if (own.length && next?.source === source && gamingBlockDependsOn(at.text, next.text) || standing.replacement(at)
        || statements.some(other => other !== at && !other.text.includes(effect) && standing.relation(at, other))) return ['disputed' as const];
      return standing.outdated(at, input.prompt) ? ['old' as const] : [];
    });
  });
  return reasons.find(reason => reason === 'disputed') ?? reasons[0];
}

type WrittenOn = NonNullable<ReturnType<ReturnType<typeof createGamingEvidenceStanding>['dated']>>;
/** Say of which day the quoted pages are, or the entries of a page that have days of their own, and what follows from that. */
function gamingDatesNotice(dates: readonly WrittenOn[], one: string, several: string): string {
  const days = [...new Set(dates.map(({ day }) => day))];
  const entries = dates.every(({ entry }) => entry);
  return days.length > 1 ? 'The quoted ' + (entries ? 'entries' : 'pages') + ' are dated ' + days.join(' and ') + '. ' + several : 'The quoted ' + (entries ? 'entry' : 'page') + ' is dated ' + days[0] + '. ' + one;
}
const gamingUnprovenAmountsNotice = (dates: readonly WrittenOn[]) => gamingDatesNotice(dates, 'ARCANOS could not establish whether its amounts still apply.', 'ARCANOS could not establish whether their amounts still apply.');

/** The same for an answer that prints single facts with their citations, and the parts of the question that it leaves open. */
export function findUnprovenGamingAmounts(input: GamingRetrievalPolicyInput, response: string, sources: ReadonlyArray<Parameters<typeof gamingPageRecord>[0]>,
  now: number): { notice: string; parts: string[] } | undefined {
  if (input.requestedVersion) return;
  const statements = response.split(/\n+/u).flatMap(line => {
    const source = Number(/\[(\d+)\]\W*$/u.exec(line)?.[1]);
    return sources[source - 1] ? gamingReadingSentences(line.replace(/\s*\[\d+\]/gu, '')).map(text => ({ text, source, headings: [] as string[] })) : [];
  });
  const standing = createGamingEvidenceStanding({ statements, records: sources.map(gamingPageRecord), subject: gamingQuestionSubject(input.prompt, input.game), now });
  const open = gamingQuestionParts(input.prompt).map(part => ({ part, old: statements.filter(at => standing.outdated(at, part)) })).filter(({ old }) => old.length > 0);
  return open.length ? { notice: gamingUnprovenAmountsNotice(open.flatMap(({ old }) => old.flatMap(at => standing.dated(at) ?? []))), parts: open.map(({ part }) => part) } : undefined;
}

/** Accept only the exact shape that was asked for. Repeated keys are refused, because JSON.parse would hide the first one. */
function readReply(candidate: string, parts: number, draft: readonly string[], adviceParts: readonly string[]): Reply | undefined {
  let keys = 0;
  let value: unknown;
  try {
    value = JSON.parse(candidate, (_key, item: unknown) => {
      if (item && typeof item === 'object' && !Array.isArray(item)) keys += Object.keys(item).length;
      return item;
    });
  } catch { return; }
  if (keys !== [...candidate.matchAll(/"(?:\\.|[^"\\])*"(\s*:)?/gu)].filter(match => match[1]).length) return;
  const strings = (item: unknown): item is string[] => Array.isArray(item) && item.every(entry => typeof entry === 'string');
  if (!value || typeof value !== 'object' || Array.isArray(value)) return;
  // Keeping, hiding or proposing nothing needs no list, and a verdict on a draft can be missing.
  const { disagreeing, keep = [], reveals = [], advice: proposed = [], verdicts = {}, ...named } = value as Record<string, unknown>;
  const advice = readGamingAdvice(proposed, adviceParts);
  if (!verdicts || typeof verdicts !== 'object' || Array.isArray(verdicts) || Object.entries(verdicts).some(([id, view]) => !draft.slice(0, -1).includes(id) || !GAMING_DRAFT_VIEWS.includes(view))) return;
  // A reply names passages for every statement of a draft, also where it has none. Without a draft, the key is unknown.
  if ('draft' in named !== draft.length > 0) return;
  const { draft: compared = {}, ...rest } = named;
  if (!compared || typeof compared !== 'object' || Object.keys(compared).length !== draft.length
    || !draft.every(id => strings((compared as Record<string, unknown>)[id]))) return;
  const rows = Array.from({ length: parts }, (_, index) => rest['part_' + (index + 1)]);
  if (!strings(disagreeing) || !strings(keep) || !isGamingQuotationList(reveals) || !advice || Object.keys(rest).length !== parts) return;
  const read: Reply['parts'] = [];
  for (const row of rows) {
    if (!row || typeof row !== 'object' || Array.isArray(row)) return;
    const { evidenceIds, answered, states, ...others } = row as Record<string, unknown>;
    if (!strings(evidenceIds) || !ANSWERED.includes(answered as Answered) || Object.keys(others).length || states !== undefined && !isGamingFactKind(states)) return;
    read.push({ evidenceIds: [...new Set(evidenceIds)], answered: answered as Answered, ...(states === undefined ? {} : { states }) });
  }
  return { parts: read, disagreeing: [...new Set(disagreeing)], keep, reveals, advice, views: draft.slice(0, -1).map(id => (verdicts as Record<string, GamingDraftView>)[id]), draft: draft.map(id => [...new Set((compared as Record<string, string[]>)[id])]) };
}

/**
 * The final selection for a question that no wording rule recognises.
 *
 * The model reads every accepted page in order and names, for each part of the
 * question, the passages that state its answer. It writes no text. The server
 * prints those passages as acquired, in page order, with their heading, their
 * citation and whatever limits or corrects them. What the model says can only
 * reduce or qualify the answer: a part without a passage is named as not
 * covered, and passages that disagree are printed side by side. A judgement that
 * the model adds is checked against them and printed in the server's own words.
 * Given the present time, amounts that only old pages give are named as such.
 */
export function createGamingReadingSelection(input: GamingRetrievalPolicyInput, knowledge: GamingStoredKnowledgeContext,
  requiredSourceIds: readonly string[], observeCitation: (resolution: GamingCitationResolution) => void,
  observeClaims: (counts: GamingClaimCounts) => void, hasQualifications: boolean, proposal?: GamingProposal, now?: number): GamingEvidenceClaims | undefined {
  const edition = resolveGamingRequestEdition({ game: input.game, edition: input.edition, prompt: input.prompt });
  // "Agar.io" is the game itself.
  const gameIsAddress = ADDRESS.test(input.game ?? '');
  const quotable = (printed: string) => {
    // The server's own marks are no part of the acquired text.
    const text = printed.replace(/(?:- )?\(…\)\s*/gu, '').trim();
    return isGamingPassagePrintable(text) && !gamingPassageClaimsServiceActivity(text) && !REPORTER_REQUEST.test(text) && !ADDRESSES_READER.test(text)
      && !ADDRESS.test(gameIsAddress ? text.toLowerCase().replaceAll(input.game!.toLowerCase(), ' ') : text) && !NAMES_SERVICE.test(text);
  };
  // The answer repeats the statements of a draft. One that a page may not say is not compared either.
  const draft = proposal?.items.filter(item => quotable(item.text)) ?? [];
  const draftIds = draft.length ? [...draft.map(({ id }) => id), 'left_out'] : [];
  const parts = gamingQuestionParts(input.prompt, input.game).map(partWords).filter(part => part && !(draft.length && asksOnlyForGamingReview(part)));
  if (!parts.length && !draft.length) return;
  const adviceParts = [...parts.map((_, index) => 'part_' + (index + 1)), ...(draft.length ? [GAMING_REVIEW_PART] : [])];
  const asked = readGamingAskedParts(parts, input.game ?? '');
  // The strict rules confirm a whole route. A reading cannot.
  const route = buildGamingRequestRequirements({ ...input, coverageIntent: undefined }).some(part => part.completionTitle || part.execution);
  const fingerprint = () => gamingClearHash([input, requiredSourceIds, knowledge.sources, knowledge.evidence, knowledge.rest?.chunks, draft]);
  const binding = fingerprint();
  const terms = gamingSourceTopicTerms(input.prompt);
  const words = input.coverageIntent?.focusTerms ?? [];
  const spoilersAllowed = input.spoilerMode === 'full';
  const pages: Page[] = [];
  let passages: Passage[] = [];
  const readPassages = (page: Page, offered: readonly GamingReadingPassage[]): Passage[] => offered.flatMap(item => {
    const text = printGamingPassage(page.blocks, item);
    const label = gamingPassageLabel(page.blocks, item);
    if (!spoilersAllowed && !gamingPassageRelates(page.blocks, item, words)) return [];
    // A passage whose heading cannot be printed would lose its owner. The answer says that something is missing.
    if (!quotable(text) || label && !quotable(label)) {
      page.partly = true;
      return [];
    }
    return [{ ...item, id: '', page, ...(label ? { label } : {}), rank: gamingTermCoverage((label ?? '') + ' ' + text, terms) }];
  });
  const blocksOf = (records: readonly NonNullable<typeof knowledge.evidence>[number][]) => omitGamingSentences(readGamingRecords(records.map(item => ({ ...item, text: item.text.replace(REFERENCE_MARK, '') }))).map(block => ({ ...block, text: withoutGamingSourceDates(block.text).trim() }))
    .filter(block => block.text || block.gap), quotable, sentence => gamingIsAboutOtherGame(sentence, input.game, edition));
  const add = (source: number, blocks: GamingReadingBlock[], offered: readonly GamingReadingPassage[], partly = false) => {
    const page: Page = { source, blocks, partly };
    pages.push(page);
    passages.push(...readPassages(page, offered));
  };
  const evidence = knowledge.evidence ?? [];
  for (let index = 0; index < evidence.length;) {
    const record = evidence[index++];
    const source = knowledge.sources.findIndex(item => item.sourceId === record.sourceId && item.url === record.publicUrl) + 1;
    if (!source || !record.revisionId) return;
    // A server attestation about a release is no gameplay text.
    if (record.recordId.endsWith(':verification')) continue;
    // Without the page's own count, a missing number shows that something was not read.
    const own = evidence.filter(item => item.sourceId === record.sourceId && item.revisionId === record.revisionId);
    const partly = record.structure?.of !== undefined ? own.length < record.structure.of
      : own.some((item, at) => item.ordinal !== undefined && item.ordinal !== (at ? (own[at - 1].ordinal ?? -1) + 1 : 0));
    // The records of a page are read as the one text they were cut from.
    const records = [record];
    while (evidence[index]?.sourceId === record.sourceId && evidence[index].revisionId === record.revisionId && !evidence[index].evidenceUnits
      && !evidence[index].recordId.endsWith(':verification')) records.push(evidence[index++]);
    const blocks = blocksOf(records);
    add(source, blocks, gamingReadingPassages(blocks), partly);
  }
  // The best passage of every page comes first, then those with the most words of the question, as far as they fit.
  // Each row repeats its headings. What is not offered is still compared with the answer, and printed where it contradicts it.
  const readable = passages;
  const ranked = [...passages].sort((left, right) => right.rank - left.rank);
  const kept = new Set<Passage>();
  let room = MAX_CATALOG_CHARS;
  for (const item of [...pages.flatMap(page => ranked.find(other => other.page === page) ?? []), ...ranked]) {
    const size = printGamingPassage(item.page.blocks, item).length + (item.label?.length ?? 0) + 80;
    if (kept.has(item) || kept.size === MAX_PASSAGES || size > room) continue;
    kept.add(item);
    room -= size;
  }
  passages = passages.filter(item => kept.has(item));
  const crowded = readable.length > passages.length;
  // What did not fit into the context limit is compared with the answer like a passage that was not offered. No model sees it.
  const beyond = (knowledge.rest?.chunks ?? []).flatMap(record => {
    const source = knowledge.sources.findIndex(item => item.sourceId === record.sourceId && item.url === record.publicUrl) + 1;
    if (!source) return [];
    const blocks = blocksOf([record]), page: Page = { source, blocks, partly: false };
    readable.push(...readPassages(page, gamingReadingPassages(blocks)));
    return [page];
  });
  passages.forEach((item, index) => { item.id = 'e' + (index + 1); });
  if (!passages.length || requiredSourceIds.some(id => !passages.some(item => knowledge.sources[item.page.source - 1].sourceId === id))) return;
  // Sections are offered whole. What can tell the story of a game is only printed when
  // the reply asks for it, so that a reply can add acquired text but never remove any.
  const guardsStory = !spoilersAllowed && input.mode === 'guide';
  const stories: StoryEntry[] = !guardsStory ? [] : readable.flatMap(item => gamingStorySentences(item.page.blocks, item, words).map(places => ({ item, places })));
  const optional = new Map(stories.filter(({ item }) => kept.has(item)).slice(0, MAX_OPTIONAL).map(entry =>
    [entry.item.id + '.' + (stories.filter(({ item }) => item === entry.item).indexOf(entry) + 1), entry]));
  let context = MAX_CONTEXT_CHARS;
  const rows = pages.flatMap<Row>((page, position) => [
    ...(pages.findIndex(other => other.source === page.source) === position && knowledge.sources[page.source - 1].title
      ? [{ source: page.source, title: knowledge.sources[page.source - 1].title! }] : []),
    ...page.blocks.flatMap<Row>((block, index) => {
      const starting = passages.filter(item => item.page === page && item.start === index);
      if (starting.length) return starting.map(item => {
        const story = [...optional].filter(([, entry]) => entry.item === item).map(([id, { places }]) => [id, places[0].text.split(' ').slice(0, 5).join(' ')]);
        return { id: item.id, source: page.source, ...(item.label ? { heading: item.label } : {}), text: printGamingPassage(page.blocks, item),
          ...(story.length ? { shown_if_kept: Object.fromEntries(story) } : {}) };
      });
      // The rest of a page says which game, version or character it is about. Of a section that has nothing to do with the question, only the heading does.
      return !block.text || passages.some(item => item.page === page && item.start < index && item.end > index) || !quotable(block.text)
        || block.kind !== 'heading' && !spoilersAllowed && !gamingPassageRelates(page.blocks, { start: index, end: index + 1 }, words) ? []
        : [{ source: page.source, text: block.text.slice(0, 300), context: true as const }];
    })
  ]).filter(row => !row.context || (context -= JSON.stringify(row).length) >= 0);
  const sourceCatalog = 'Question parts:\n' + JSON.stringify(parts.map((question, index) => ({ part: 'part_' + (index + 1), question })))
    + '\nAccepted passages:\n' + JSON.stringify(rows)
    + (draft.length ? '\nDraft of another assistant:\n' + JSON.stringify(draft.map(({ id, text }) => ({ statement: id, text }))) : '');
  pages.push(...beyond);
  const matchesEvidence = () => binding === fingerprint();
  const pageTexts = new Map<Page, string>();
  const pageText = (page: Page) => {
    if (!pageTexts.has(page)) pageTexts.set(page, page.blocks.map(block => block.text).join('\n'));
    return pageTexts.get(page)!;
  };
  // A live page can have no title of its own. Then its first heading says what it is.
  const pageTitle = (page: Page) => knowledge.sources[page.source - 1].title
    ?? page.blocks.flatMap(block => block.path.filter(([, level]) => level === 1).map(([title]) => title))[0] ?? '';
  const ids = passages.map(item => item.id);
  const idList = { type: 'array', items: { type: 'string', enum: ids } };
  const schema = { type: 'object', additionalProperties: false, required: [...parts.map((_, index) => 'part_' + (index + 1)), 'disagreeing', ...(optional.size ? ['keep'] : []), ...(guardsStory ? ['reveals'] : []), ...(draft.length ? ['draft', 'verdicts'] : []), 'advice'],
    properties: { ...Object.fromEntries(parts.map((_, index) => ['part_' + (index + 1), { type: 'object', additionalProperties: false,
      required: ['evidenceIds', 'states', 'answered'], properties: { evidenceIds: idList, states: { type: 'string', enum: Object.keys(GAMING_FACT_KINDS) }, answered: { type: 'string', enum: [...ANSWERED] } } }])),
      disagreeing: idList, ...(optional.size ? { keep: { type: 'array', items: { type: 'string', enum: [...optional.keys()] } } } : {}), ...(guardsStory ? { reveals: gamingQuotationListSchema(idList) } : {}),
      ...(draft.length ? { draft: { type: 'object', additionalProperties: false, required: draftIds, properties: Object.fromEntries(draftIds.map(id => [id, idList])) },
        verdicts: { type: 'object', additionalProperties: false, required: draftIds.slice(0, -1), properties: Object.fromEntries(draftIds.slice(0, -1).map(id => [id, { type: 'string', enum: [...GAMING_DRAFT_VIEWS] }])) } } : {}), advice: gamingAdviceSchema(adviceParts, idList) } } satisfies TrinityStructuredOutputContract['schema'];
  let approved: string | undefined;
  let delivery: GamingClaimDelivery | 'WITHHELD' = 'WITHHELD';
  let notStated: string[] = [];
  let notStatedNotice: string | undefined;
  let unconfirmed: string[] = [];
  let hidden: StoryEntry[] = [];
  /** Sentences that are printed elsewhere, or only up to what follows from their amount. */
  let shortened: Array<{ page: Page; place: GamingSentencePlace }> = [];

  const subject = gamingQuestionSubject(input.prompt, input.game);
  const sentences = pages.flatMap(page => {
    let intro: string | undefined;
    return page.blocks.flatMap<Sentence>((block, index) => {
      const before = page.blocks[index - 1];
      const listed = ['item', 'step'].includes(block.kind) && before?.kind === block.kind && before.path === block.path;
      if (!listed) intro = before?.path === block.path && ['lead', 'label'].includes(before.kind) ? before.text : undefined;
      return block.kind === 'heading' ? [] : gamingReadingSentences(block.text).map((text, position) => ({ page, index, position, text, source: page.source,
        headings: block.path.filter(([, level]) => level > 1).map(([title]) => title), title: pageTitle(page), ...(intro ? { intro } : {}) }));
    });
  });
  const player = readGamingPlayerCase(input, input.game, edition, input.platform, input.class, input.role, input.difficulty);
  const roles = readGamingRoles(input, input.class, input.role);
  const asker = { player, roles, request: input, words: readGamingCaseWords(input, player, roles, input.platform, edition, input.difficulty) };
  const standing = createGamingEvidenceStanding({ statements: sentences, records: knowledge.sources.map(gamingPageRecord), subject, now, player, release: input.requestedVersion });
  /** Whether the reasoning stage has copied a statement as an answer. */
  let isQuotedAnswer = (_at: Sentence): boolean => false;
  /** A change below a heading that can limit it, such as "Arena", replaces nothing, unless the reasoning stage took it for the answer. Then both stand side by side. */
  const replacementOf = (at: Sentence) => { const change = standing.replacement(at); return change && (!change.unsure || isQuotedAnswer(change.by) && !isQuotedAnswer(at)) ? change : undefined; };
  // The title counts for the whole page. Each statement stays one object, so that it is parsed once.
  const titled = new Map(sentences.map(item => [item, gamingStatementUnder(item, item.title ?? '')]));
  const within = (item: Passage) => sentences.filter(sentence => sentence.page === item.page && sentence.index >= item.start && sentence.index < item.end);
  const passageAt = (at: Sentence) => readable.find(item => item.page === at.page && item.start <= at.index && item.end > at.index);
  const isListed = ({ page, index }: Sentence) => ['item', 'step'].includes(page.blocks[index].kind);
  const pieces = new Map<string, Passage>();
  /** The passage of a statement that nobody chose. Of a list, only its own item. */
  const pieceAt = (at: Sentence): Passage | undefined => {
    const item = passageAt(at);
    if (!item || !isListed(at)) return item;
    const key = at.source + ':' + at.index;
    if (!pieces.has(key)) pieces.set(key, { ...item, start: at.index, end: at.index + 1 });
    return pieces.get(key);
  };
  /** Whether another passage reports what replaced a statement. Within one passage, the reader sees both. */
  const isExplainedElsewhere = (at: Sentence, { by }: GamingReplacement<Sentence>) => { const report = passageAt(by); return report !== undefined && report !== passageAt(at); };
  const placeOf = (at: Sentence, left?: string): (typeof shortened)[number] => {
    const { kind, text } = at.page.blocks[at.index];
    const single = kind === 'prose' || kind === 'label';
    return { page: at.page, place: { text: at.text, block: at.index, sentence: single ? at.position : 0, ...(left ? { left: single ? left : text.slice(0, text.indexOf(at.text)) + left } : {}) } };
  };
  /** The sentences after a statement that do not stand without it. Those that only tell what to do because of it hold no longer than it does. */
  const hangingOn = (at: Sentence) => {
    const item = passageAt(at);
    const own = item ? within(item) : [];
    const hanging: Array<{ at: Sentence; follows: boolean }> = [];
    for (const next of own.slice(own.indexOf(at) + 1)) {
      const before = hanging.at(-1)?.at ?? at;
      const follows = gamingFollowsFrom(before.text, next.text);
      if (isListed(next) || !follows && !gamingBlockDependsOn(before.text, next.text)) break;
      hanging.push({ at: next, follows });
    }
    return hanging;
  };
  /** What an amount that may no longer hold leaves out: the end of its sentence, and the instructions after it that rest on it. */
  const restingOn = (at: Sentence) => {
    const left = gamingWithoutConsequence(at.text);
    return [...(left === at.text ? [] : [placeOf(at, left)]), ...hangingOn(at).filter(({ follows }) => follows).map(other => placeOf(other.at))];
  };

  const withHanging = (statements: Iterable<Sentence>) => new Set([...statements].flatMap(at => [at, ...hangingOn(at).map(other => other.at)]));

  /**
   * Compare the chosen passages of each part with everything else that was accepted, also with what the model left out.
   * A statement that an accepted page reports as replaced is set back. The report leads the part that the statement answered. Of the
   * other pairs that cannot both hold, or that give two amounts, nothing is decided.
   */
  const compare = (selected: ReadonlyArray<readonly Passage[]>, answersWith: (item: Passage, index: number, text: string) => boolean) => {
    const earlier = new Map<Sentence, GamingReplacement<Sentence>>();
    const pairs: Array<{ left: Sentence; right: Sentence; relation: 'opposite' | 'rules_out' | 'other_case' | 'limits' | 'other_amount' }> = [];
    const setBack = (at: Sentence, change: GamingReplacement<Sentence>): Passage[] => {
      const report = isExplainedElsewhere(at, change) && pieceAt(change.by);
      if (!report) return [];
      earlier.set(at, change);
      const now = change.now && pieceAt(change.now);
      return now ? [report, now] : [report];
    };
    const examined = new Map<Sentence, Passage[]>();
    const examine = (left: Sentence): Passage[] => {
      if (examined.has(left)) return examined.get(left)!;
      const own = replacementOf(left);
      const reports = own ? setBack(left, own) : [];
      examined.set(left, reports);
      for (const right of sentences) {
        if (left === right) continue;
        const relation = standing.relation(left, right) ?? (gamingAmountsDisagree(titled.get(left)!, titled.get(right)!, input.prompt, subject) ? 'other_amount' : undefined);
        const newer = replacementOf(right);
        const leading = newer && (newer.by === left || relation) ? setBack(right, newer)
          : relation === 'opposite' && standing.outranks(right, left) ? setBack(left, { by: right, present: true, official: true }) : [];
        reports.push(...leading);
        if (relation && !leading.length) pairs.push({ left, right, relation });
      }
      return reports;
    };
    const answersPart = (item: Passage, index: number, statements: readonly Sentence[]) => statements.length > 0 && answersWith(item, index, statements.map(({ text }) => text).join(' '));
    const past = new Set<number>();
    const found = selected.map((items, index) => {
      const reports = [...new Set(items.flatMap(within).flatMap(examine))];
      // "Before the update it restored 40" does not tell how much it restores.
      const before = gamingAsksForPresentState(parts[index]) && !items.some(item => answersPart(item, index, within(item).filter(at => !standing.past(at)))) ? items.flatMap(within).filter(standing.past) : [];
      if (before.length && reports.every(report => items.includes(report))) {
        const since = before.flatMap(at => { const present = standing.since(at); return present && pieceAt(present) || []; });
        if (since.length) reports.push(...new Set(since));
        else past.add(index);
      }
      reports.flatMap(within).forEach(examine);
      return { items, reports };
    });
    const cut = withHanging(earlier.keys());
    // A passage that answered with nothing but what was set back is not printed twice.
    const kept = new Set<Passage>();
    const answers = found.map(({ items, reports }, index) => {
      const left = items.filter(item => !within(item).some(at => cut.has(at)) || answersPart(item, index, within(item).filter(at => !cut.has(at) && !standing.datesPage(at))));
      for (const item of [...reports, ...left]) kept.add(item);
      const leads = !left.length || items.some(item => answersPart(item, index, within(item).filter(at => earlier.has(at))));
      return [...new Set(leads ? [...reports, ...items] : [...items, ...reports])];
    });
    return { answers, earlier, pairs, cut, past, chosen: [...new Set(answers.flat())].filter(item => kept.has(item)) };
  };

  /** Headings that the reply calls reveals. */
  let revealed: ReadonlySet<string> = new Set();
  /** Print chosen passages of one page in page order. What lies between two of them was not chosen, and leaves a mark. */
  const print = (page: Page, chosen: readonly GamingReadingPassage[]) => {
    const section = (at: number) => page.blocks[at].path.map(([title]) => title).join('\n');
    const ranges: GamingReadingPassage[] = [];
    for (const { start, end } of [...chosen].sort((left, right) => left.start - right.start)) {
      const last = ranges.at(-1);
      if (last && (start < last.end || start === last.end && section(start) === section(last.start))) last.end = Math.max(last.end, end);
      else ranges.push({ start, end });
    }
    const cut = shortened.filter(entry => entry.page === page).map(({ place }) => place);
    const shown = hideGamingSentences(page.blocks, [...hidden.filter(({ item }) => item.page === page).flatMap(({ places }) => places), ...cut]);
    return ranges.map((range, index) => {
      const whole = printGamingPassage(page.blocks, range);
      const rest = printGamingPassage(shown, range).replace(/((?:- )?\(…\))(?:\s+(?:- )?\(…\))+/gu, '$1');
      // A passage of which nothing would remain was chosen for what it tells, or it is told: a judgement has quoted it, or a later change has replaced it.
      const isEmpty = !/[\p{L}\p{N}]/u.test(rest);
      const body = isEmpty ? whole : rest;
      const continued = index > 0 && section(range.start) === section(ranges[index - 1].start);
      const label = continued ? undefined : gamingPassageLabel(revealed.size ? page.blocks.map((block, at) => at === range.start ? { ...block, path: block.path.filter(([title]) => !revealed.has(title)) } : block) : page.blocks, range);
      return { ...range, isTold: isEmpty && cut.some(({ block }) => block >= range.start && block < range.end), text: (continued && !/^(?:- )?\(…\)/u.test(body) ? '(…) ' : '') + (label ? label + (label.endsWith('?') ? '' : ':') + (/\n|^- /u.test(body) ? '\n' : ' ') : '') + body + ' [' + page.source + ']' };
    });
  };

  /** A passage with a mark in the place of the sentences that are not named. A lead stands there with an item of its list. */
  const printExcerpt = (item: Passage, places: readonly number[]): string => {
    const own = within(item);
    const kept = new Set(places);
    for (let place = own.length - 1, inList = false, next = false; place >= 0; place--) {
      if ((inList || next) && ['lead', 'label'].includes(own[place].page.blocks[own[place].index].kind)) kept.add(place);
      inList = isListed(own[place]) && (inList || kept.has(place));
      next = kept.has(place) && !isListed(own[place]);
    }
    const before = shortened;
    shortened = [...before, ...own.filter((_at, place) => !kept.has(place)).map(at => placeOf(at))];
    const text = print(item.page, [item]).map(range => range.text).join(' ').replace(/\(…\)\n(?!- )/gu, '(…) ');
    shortened = before;
    return text;
  };
  const dayOf = (at: Sentence) => standing.dated(at)?.day;
  /** The statements that were set back, each only with what refers to it. */
  const printEarlier = (earlier: ReadonlyMap<Sentence, GamingReplacement<Sentence>>): string[] => {
    const items = new Map<Passage, Sentence[]>();
    for (const at of earlier.keys()) { const item = pieceAt(at); if (item) items.set(item, [...items.get(item) ?? [], at]); }
    const lines = [...items].map(([item, statements]) => {
      const kept = statements.flatMap(at => [at, ...hangingOn(at).filter(({ follows }) => !follows).map(other => other.at)]);
      const others = within(item).filter(at => !kept.some(other => other.index === at.index && (isListed(at) || other.position === at.position)) && !['lead', 'label'].includes(at.page.blocks[at.index].kind));
      shortened = [...others.map(at => placeOf(at)), ...statements.flatMap(restingOn)];
      const { by, official } = earlier.get(statements[0])!;
      const day = dayOf(statements[0]);
      return (by.source === item.page.source ? 'The page reports that this changed. Elsewhere it still describes the earlier state: '
        : official ? 'The statement above comes from an official page of the game. Another accepted page' + (day ? ', dated ' + day + ',' : '') + ' says something different: '
          : 'An accepted page reports that this changed. Another one' + (day ? ', dated ' + day + ',' : '') + ' still describes the earlier state: ')
        + print(item.page, [item]).map(range => range.text).join(' ');
    });
    shortened = [];
    return lines;
  };

  // ---------------------------------------------------------------- what a passage is about

  const find = (id: string) => passages.find(item => item.id === id)!;
  // A passage about another item than the asked one is no answer when the
  // accepted pages say the same about the asked item.
  const stray = (item: Passage) => within(item).some(left => sentences.some(right => gamingStatementIsSibling(left, right, subject)))
    && !within(item).some(right => sentences.some(left => gamingStatementIsSibling(left, right, subject)));
  // What a passage is about: its own words and the headings above it. The title counts for the whole page.
  const headings = (item: Passage) => item.page.blocks[item.start].path.filter(([, level]) => level > 1).map(([title]) => title);
  const about = (item: Passage) => [printGamingPassage(item.page.blocks, item), ...headings(item)].join(' ');
  const titleOf = (item: Passage) => [knowledge.sources[item.page.source - 1].title, ...item.page.blocks[item.start].path
    .filter(([, level]) => level === 1).map(([title]) => title)].join(' ');
  /** Whether a sentence shares two words with a statement, or its only one. */
  const speaksOf = (text: string, statement: string) => { const said = gamingSourceTopicTerms(statement); return said.filter(word => holds(text, word)).length >= Math.min(2, said.length); };
  const holds = (text: string, word: string) => gamingSourceTopicTerms(text).some(other => gamingSameWord(word, other));
  const names = (text: string, name: string) => gamingSourceTopicTerms(name).every(word => holds(text, word));
  // A left-out passage under "Taxi missions", as asked, is closer than the chosen ones under "Vigilante missions".
  const closer = (items: readonly Passage[], part: string) => readable.some(item => !items.includes(item) && headings(item).some(title => names(part, title)
    && !gamingSourceTopicTerms(title).every(word => items.some(other => holds(about(other) + ' ' + titleOf(other), word)))
    && items.every(other => headings(other).some(own => gamingSourceTopicTerms(own).some(word => holds(title, word)) && !names(part, own)))));
  const view = (item: Passage, text = printGamingPassage(item.page.blocks, item)) => ({ text, heading: headings(item).join('. '), title: titleOf(item), page: pageText(item.page) });

  // ---------------------------------------------------------------- what a judgement can rest on

  const isHidden = ({ item, at }: { item: Passage; at: Sentence }) => hidden.some(entry => entry.item === item && entry.places.some(place => place.block === at.index && place.text === at.text));
  /**
   * The sentences that a reply calls reveals. Only the model can say that one with a word of the question gives the story away.
   * It never takes out what governs the answer, or what was quoted as the answer.
   */
  const readReveals = (reveals: Reply['reveals'], readings: ReadonlyArray<{ quotes: readonly string[] }>): StoryEntry[] => {
    const isAnswer = (text: string) => readings.some(({ quotes }) => quotes.some(quote => gamingHoldsQuotation({ text, heading: '', title: '', page: '' }, quote)));
    return reveals.flatMap(({ evidenceId, sentence: told }) => within(find(evidenceId)).flatMap(at => {
      const whole = gamingReadingSentences(told).some(piece => gamingStatementsEqual(piece, at.text));
      const left = whole ? undefined : gamingSentenceWithout(at.text, told.trim());
      const text = whole ? at.text : told;
      return (whole || left) && !gamingGoverns(text) && !isAnswer(text) ? [{ item: find(evidenceId), places: [placeOf(at, left).place] }] : [];
    }));
  };
  let replaced: ReadonlyMap<Sentence, Sentence> | undefined;
  /** The statements that a report of a change on another passage has replaced. */
  const replacedBy = () => replaced ??= new Map(sentences.flatMap(at => { const change = replacementOf(at); return change && isExplainedElsewhere(at, change) ? [[at, change.by] as const] : []; }));
  /** Those that a judgement or a review can meet. The answer itself sets back what it replaces. */
  const setAside = (reply: Reply): ReadonlyMap<Sentence, Sentence> => reply.advice.length || draft.length ? replacedBy() : new Map();
  /** "Snow Crows" on snowcrows.example is the name of the site. */
  const withoutSite = (title: string, url: string) => { const host = /^https?:\/\/([^/]+)/iu.exec(url)?.[1].toLowerCase().replace(/[^\p{L}\p{N}]/gu, '') ?? '';
    return title.replace(/[\p{L}\p{N}]{3,}/gu, word => host.includes(word.toLowerCase()) ? ' ' : word); };
  const withoutGame = (title: string) => input.game ? title.replace(new RegExp('(?:\\b(?:in|for|of|from) (?:the )?|[-–—|:(] *)?' + input.game.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&') + '\\)?', 'giu'), ' ').trim() : title;
  // A judgement cannot rest on a sentence that the answer hides, that a report of a change has replaced, or that only tells how it was.
  const limiting = sentences.filter(({ text }) => gamingLimitsPage(text));
  const premise = (item: Passage): GamingPremise<Passage> => ({ passage: item, limits: limiting.filter(({ page }) => page === item.page).map(({ text }) => text), whole: pageText(item.page), sentences: within(item).map(({ text }) => text), items: within(item).map(isListed), above: headings(item).reverse(),
    titles: [pageTitle(item.page), ...item.page.blocks[item.start].path.filter(([, level]) => level === 1).map(([title]) => title)].map(title => withoutSite(withoutGame(title), knowledge.sources[item.page.source - 1].url).trim()).filter(title => /[\p{L}\p{N}]/u.test(title)),
    lost: place => { const at = within(item)[place]; return replacedBy().has(at) || standing.past(at) ? 'superseded' : isHidden({ item, at }) ? 'hidden' : undefined; } });
  const statementsOf = ({ passage, from, to }: GamingGround<Passage>) => within(passage).slice(from, to + 1);
  /** The statements of other pages that say the opposite of a ground about the things that a judgement is about. */
  const disputes = (ground: GamingGround<Passage>, { choice, over }: Pick<GamingAdvice, 'choice' | 'over'>) => {
    const about = gamingQuestionSubject(': ' + [choice, over].filter(Boolean).join(', '));
    return sentences.filter(right => right.source !== ground.passage.page.source && !replacedBy().has(right) && statementsOf(ground).some(left => gamingStatementsDisagree(left, right, about) === 'opposite'));
  };
  const judge = (reply: Reply) => judgeGamingAdvice(reply.advice, { premise: id => premise(find(id)), accepted: reply.advice.length ? readable.map(premise) : [], quotable,
    standing: (ground, choice, over): GamingPassageStanding => {
      const state = standing.passage(statementsOf(ground));
      return state !== 'superseded' && (reply.disagreeing.includes(ground.passage.id) || disputes(ground, { choice, over }).length) ? 'contested' : state;
    },
    playerSaid: copy => {
      const quote = copy.replace(/^["“'‘]+|["”'’]+$/gu, '');
      const said = ['denied', 'unknown'].includes(gamingPlayerStanding(input, quote)) ? undefined : findGamingPlayerWords(quote, input.prompt, explicitGamingContext(input));
      return said && !quotable(said) ? '' : said;
    },
    unstated: new Set(reply.parts.flatMap((part, index) => part.answered === 'not_stated' ? [adviceParts[index]] : [])),
    named: part => gamingNamesSideBySide(parts[adviceParts.indexOf(part)] ?? '', input.game), asker, guardsStory });

  // ---------------------------------------------------------------- what pages say against each other

  /** What stands against a quoted answer, and whether the words of the pages show it. */
  interface Division {
    /** The sources that take part in a disagreement. */
    sides: Set<number>;
    contested: Set<Sentence>;
    /** The passages that the reply calls disagreeing, without those that a report of a change explains. */
    reported: readonly Passage[];
    /** Passages to print beside the answer. Those that are certain say the opposite in the same words. */
    against: Set<Passage>;
    certain: Set<Passage>;
    /** Passages with another amount, which can belong to another case. Each has its own lead. */
    others: Map<Passage, string>;
  }
  /** Nothing where a page says the opposite and its passage cannot be printed. */
  const divide = (reply: Reply, { earlier, pairs }: ReturnType<typeof compare>, used: readonly Passage[], advice: readonly GamingRecommendation<Passage>[], quoted: (at: Sentence) => boolean): Division | undefined => {
    const division: Division = { sides: new Set(), contested: new Set(), reported: [], against: new Set(), certain: new Set(), others: new Map() };
    const { sides, contested, against, certain, others } = division;
    const add = (right: Sentence, isCertain: boolean) => { const passage = quoted(right) ? undefined : pieceAt(right); if (passage) against.add(passage); if (passage && isCertain) certain.add(passage); return passage; };
    for (const { left, right, relation } of pairs) {
      if (earlier.has(left) || earlier.has(right)) continue;
      // Another amount in other words can belong to another seller or another case, and one page can limit elsewhere what it says here. Both are shown without a judgement.
      if (relation === 'other_case' || relation === 'other_amount' || relation === 'limits') {
        const [passage, day] = [quoted(right) ? undefined : pieceAt(right), dayOf(right)];
        if (passage && !others.has(passage)) others.set(passage, relation === 'limits' ? 'The same page also says' : 'Another accepted passage gives a different number' + (day ? '. It is dated ' + day : ''));
        continue;
      }
      const isOpposite = relation === 'opposite';
      if (!add(right, isOpposite) && !quoted(right) && isOpposite) return;
      sides.add(left.source).add(right.source);
      if (isOpposite) contested.add(left).add(right);
    }
    // What a recommendation rests on can be disputed although the question names nothing.
    for (const item of advice.filter(({ contested: isContested }) => isContested)) for (const ground of item.deciding) for (const right of disputes(ground, item)) {
      sides.add(ground.passage.page.source).add(right.source);
      contested.add(right);
      add(right, true);
    }
    // The model can also see a disagreement that no comparison of words shows, or one that is none. What a report of a change explains is no disagreement,
    // and neither is a passage that stands alone.
    const explained = new Set([...[...earlier].map(([at, { by }]) => [at, by]), ...setAside(reply)].flatMap(pair => pair.map(passageAt)));
    const differing = reply.disagreeing.map(find).filter(passage => !explained.has(passage));
    division.reported = new Set([...differing, ...used]).size > 1 ? differing : [];
    for (const passage of division.reported) {
      sides.add(passage.page.source);
      if (!within(passage).slice(0, 1).every(quoted)) against.add(passage);
    }
    return division;
  };
  /** Both sides with their dates, and the server's own sentence that it did not decide, with what stays `open` by that. */
  const printDivision = ({ sides, contested, against, certain }: Division, isFirst: boolean, open: string): { lines: string[]; notice: string } => {
    // No model has seen the unread rest of a page, so none could say that it gives the story away.
    const isUnseen = (passage: Passage) => guardsStory && beyond.includes(passage.page);
    const lines = [...against].sort((left, right) => Number(certain.has(right)) - Number(certain.has(left))).slice(0, MAX_AGAINST).map((passage, at) => isUnseen(passage)
      ? 'A part of source ' + passage.page.source + ' that was not considered may contradict this. It is not quoted here, because it could give the story away.' : (isFirst && !at ? '' : certain.has(passage) ? (sides.size > 1 ? 'Another accepted passage' : 'The same page') + ' states something different: ' : 'Another accepted passage may contradict this: ')
        + print(passage.page, [passage]).map(range => range.text).join(' '));
    if (against.size > MAX_AGAINST) lines.push('Further accepted passages that can contradict this: ' + (against.size - MAX_AGAINST) + '.');
    const dates = [...sides].sort().flatMap(source => { const day = standing.day(source); return day ? ['source ' + source + ' is dated ' + day] : []; });
    const notice = (contested.size ? 'The accepted passages say different things about this. ARCANOS did not decide which of them applies.'
      : 'The accepted passages may contradict each other on this. ARCANOS could not confirm it and did not decide which of them applies.') + open;
    return { lines: [...lines, (sides.size > 1 && dates.length === sides.size ? 'By their own dates, ' + dates.join(' and ') + '. ' : '') + notice], notice };
  };

  return {
    matchesEvidence,
    matches: answer => approved !== undefined && answer === approved && matchesEvidence(),
    get delivery() { return delivery; },
    get notStated() { return notStated; },
    get notStatedNotice() { return notStatedNotice; },
    get unconfirmed() { return unconfirmed; },
    sourceCatalog,
    instructions: 'Answer the original question by choosing Accepted passages. The server prints the chosen passages word for word with their '
      + 'citations, so write no text of your own outside of advice. The passages list each page in reading order. A row without an id gives context and cannot be chosen. '
      + 'For each question part choose every passage that states its answer, and the passages that state its conditions, prerequisites, warnings, '
      + 'exceptions or later changes. For a procedure choose every step. List them in the order the player needs them. Then set states to the kind of fact that the chosen passages state, whatever was asked: ' + describeGamingFactKinds() + '. Set answered to fully when the chosen passages answer the part, to partly '
      + 'when something it asks for is missing, and to not_stated without passages when the pages do not state it. Text on a related subject is no answer. '
      + 'Do not choose text about another game, edition, version, character or item than the one asked about, nor about a film, recipe, product or private server that only shares its name. '
      + 'Never fill a gap from general knowledge. List in disagreeing every passage that contradicts another one on what was asked.'
      + (optional.size ? ' Sentences listed under shown_if_kept are replaced by (…) unless you name them in keep. '
        + 'Name every one that helps the player and gives away no story events that the player did not ask about.' : '')
      + (guardsStory ? ' Name under reveals each sentence of a chosen passage, or a part of one between commas, that gives away such events, copied exactly. The server leaves it out, unless it holds a step, a limit, an amount or the answer.' : '')
      + (draft.length ? GAMING_REVIEW_INSTRUCTIONS[proposal!.noun] : '') + GAMING_ADVICE_INSTRUCTIONS,
    format: { type: 'json_schema', json_schema: { name: 'gaming_reading_selection_v1', strict: true, schema } },
    questionParts: parts,
    asksForAdvice: draft.length > 0 || input.mode !== 'guide' || parts.some(part => asksForGamingChoice(part, gamingNamesSideBySide(part, input.game))),
    render(candidate, readings = []) {
      approved = undefined;
      delivery = 'WITHHELD';
      notStated = [];
      notStatedNotice = undefined;
      unconfirmed = [];
      replaced = undefined;
      const answered = readings.flatMap(reading => reading && reading.answered !== 'not_stated' ? reading.quotes : []);
      isQuotedAnswer = at => answered.some(quote => gamingHoldsQuotation({ text: at.text, heading: '', title: '', page: '' }, quote));
      const counts = { supported: 0, unsupported: 0, contradicted: 0, indeterminate: 0, notAssessed: 0,
        subjectBindingFailures: 0, citationBindingFailures: 0, coverageGaps: 0 };
      const reasons = new Set<GamingClaimRejectionReason>();
      const finish = (answer?: string, partial = false) => {
        observeClaims({ ...counts, qualifications: !hasQualifications ? 'none' : answer ? 'preserved' : 'withheld',
          substantiveContentSurvived: Boolean(answer), rejectionReasons: [...reasons] });
        if (!answer) throw gamingSelectionRejection('Gaming reading selection rejected');
        approved = answer;
        delivery = partial ? 'PARTIAL' : 'VERIFIED';
        return answer;
      };
      const unbound = (resolution: GamingCitationResolution) => {
        counts.citationBindingFailures++;
        counts.notAssessed++;
        reasons.add('EVIDENCE_BINDING');
        observeCitation(resolution);
        return finish();
      };
      if (!matchesEvidence()) return unbound('EVIDENCE_BINDING_CONFLICT');
      if (candidate.length > MAX_ANSWER_CHARS) return unbound('REFERENCE_LIMIT');
      const reply = readReply(candidate, parts.length, draftIds, adviceParts);
      if (!reply) {
        counts.notAssessed++;
        reasons.add('NOT_ASSESSED');
        return finish();
      }
      const named = [...reply.parts.flatMap(part => part.evidenceIds), ...reply.disagreeing, ...reply.draft.flat(), ...reply.reveals.map(({ evidenceId }) => evidenceId), ...reply.advice.flatMap(item => [...item.deciding.map(({ evidenceId }) => evidenceId), ...item.drawbacks])];
      if (named.some(id => !ids.includes(id)) || reply.keep.some(id => !optional.has(id))) return unbound('UNKNOWN_EVIDENCE_IDENTIFIER');
      const kept = reply.keep.map(id => optional.get(id)!);
      shortened = [];
      revealed = new Set(guardsStory ? reply.reveals.flatMap(({ evidenceId, sentence }) => headings(find(evidenceId)).filter(title => gamingStatementsEqual(title, sentence))) : []);
      hidden = [...stories.filter(entry => !kept.some(other => other.item.page === entry.item.page && other.places[0].text === entry.places[0].text)), ...guardsStory ? readReveals(reply.reveals, readings) : []];
      const selected = reply.parts.map(part => part.answered === 'not_stated' ? [] : part.evidenceIds.map(find).filter(item => !stray(item)));
      // A sentence that nothing explains can be the answer itself. Where both stages chose it and all of their answer would go, it stays.
      const holdsAnswer = (text: string, quotes: readonly string[]) => quotes.some(quote => quote.split(/\n+/u).flatMap(gamingReadingSentences).some(piece => gamingHoldsQuotation({ text, heading: '', title: '', page: '' }, piece)));
      const lost = selected.flatMap((items, index) => {
        const quoted = items.flatMap(within).filter(at => holdsAnswer(at.text, readings[index]?.quotes ?? []));
        const gone = quoted.filter(at => hidden.some(entry => entry.item.page === at.page && entry.places.some(place => place.block === at.index && place.text === at.text)));
        return quoted.length && gone.length === quoted.length ? gone : [];
      });
      if (lost.length) hidden = hidden.filter(entry => !lost.some(at => entry.item.page === at.page && entry.places.some(place => place.block === at.index && place.text === at.text)));
      const advice = judge(reply);
      // What does not state the answer is not shown as the answer. The part stays open, like one that the reply reports as not stated.
      const facts = gamingPassagesThatAnswer(asked, readings, selected.map((items, index) => closer(items, parts[index]) ? [] : items), view, input.game ?? '');
      // A quotation can hold more than one sentence or row. Each of them can still answer the part without the others.
      const single = readings.map(reading => reading && { ...reading, quotes: reading.quotes.flatMap(quote => quote.split(/\n+/u)).flatMap(gamingReadingSentences) });
      const stated = compare(facts, (item, index, text) => gamingPassagesThatAnswer([asked[index]], [single[index]], [[item]], () => view(item, text), input.game ?? '')[0].length > 0);
      const { earlier, cut, past } = stated;
      const isShown = gamingPartsShown(asked, readings, reply.parts.map(({ states }) => states), facts, view, input.evidenceGoals);
      // "Which shield should I take?" is answered by an accepted recommendation. No page has to state the choice then, because its
      // grounds speak of it. A refused one adds no passage.
      const advised = (index: number) => advice.accepted.filter(item => item.part === adviceParts[index]);
      const grounds = parts.map((_part, index) => advised(index).flatMap(({ deciding }) => deciding.map(({ passage }) => passage)));
      const asksChoice = (index: number) => asksForGamingChoice(parts[index], gamingNamesSideBySide(parts[index], input.game));
      // "Kindle cannot be used in the Arena" answers "Should I take Kindle into the Arena?" as far as the pages do.
      const weighed = parts.map((_part, index) => advised(index).length || !asksChoice(index) ? undefined : advice.refused.find(item => item.weighed && item.part === adviceParts[index]));
      const bars = weighed.map(item => item?.weighed ? [item.weighed.by, ...item.weighed.reasons].map(({ passage }) => passage) : []);
      const answers = stated.answers.map((items, index) => [...new Set([...items, ...grounds[index], ...bars[index]])]);
      const missing = answers.flatMap((items, index) => items.length ? [] : [index]);
      // Each of several things named side by side needs a passage of its own.
      const unnamed = answers.flatMap((items, index) => {
        const side = gamingNamesSideBySide(parts[index], input.game);
        // "The Ricochet build" on a page about the Drifter is the Ricochet Drifter. A title that names all of them tells none apart.
        const open = side.filter(name => !items.some(item => names(about(item) + ' ' + titleOf(item), name)
          && (gamingSourceTopicTerms(name).some(word => holds(about(item), word)) || !side.every(other => names(titleOf(item), other)))));
        return items.length && open.length < side.length ? open : [];
      });
      const told = [...new Set([...stated.chosen, ...grounds.flat(), ...bars.flat()])];
      const chosen = [...new Set([...told, ...advice.accepted.flatMap(({ deciding, against }) => [...deciding.map(({ passage }) => passage), ...against])])];
      const used = [...new Set([...answers.flat(), ...chosen])];
      const undecided = parts.flatMap((part, index) => {
        const refused = missing.includes(index) || advised(index).length ? undefined : advice.refused.find(item => item.part === adviceParts[index]);
        return refused && asksForGamingChoice(part, gamingNamesSideBySide(part, input.game)) ? [{ index, why: refused.why }] : [];
      });
      counts.supported = chosen.length;
      counts.coverageGaps = missing.length + unnamed.length + undecided.length;
      if (advice.refused.length) reasons.add('UNSUPPORTED');
      const review = proposal && reviewGamingProposal(proposal, draft, { named: reply.draft.map(entry => entry.map(find)), views: reply.views }, { passages, player, known: [input.prompt, input.game, input.class].filter(Boolean).join('\n'), game: input.game ?? '',
        about, text: item => printGamingPassage(item.page.blocks, item), premise, statements: item => within(item).flatMap((statement, at) => replacedBy().has(statement) ? [] : [{ statement, at }]), isRecent: (item, at) => !standing.aged(within(item)[at]), isHidden: (item, at) => isHidden({ item, at: within(item)[at] }), isWhole: statement => !crowded && !pages.some(({ partly }) => partly) || knowledge.rest?.isWhole === true && !readable.some(item => !passages.includes(item) && within(item).some(({ text }) => speaksOf(text, statement))) });
      const sourceIds = (items: readonly Passage[]) => new Set(items.map(item => knowledge.sources[item.page.source - 1].sourceId));
      const quotes = [...new Set([...chosen, ...review?.passages ?? [], ...advice.refused.flatMap(({ part, weighed: choice }) => choice && part === GAMING_REVIEW_PART ? [choice.by, ...choice.reasons].map(({ passage }) => passage) : [])])];
      const cited = sourceIds([...used, ...quotes]);
      // A statement of the draft beside a named guide does not mean that the guide answers the question.
      const answering = parts.length ? sourceIds(used) : cited;
      if (!cited.size || requiredSourceIds.some(id => !answering.has(id))) {
        counts.coverageGaps = Math.max(1, counts.coverageGaps);
        reasons.add('COVERAGE_GAP');
        if (!used.length) notStated = [...parts];
        return finish();
      }
      // An amount that only old pages give is printed as what held then. The guide that the player named comes with a notice of its own.
      const isNamed = (at: Sentence) => requiredSourceIds.includes(knowledge.sources[at.source - 1].sourceId);
      const undated = answers.map((items, index) => input.requestedVersion ? [] : items.flatMap(within).filter(at => !earlier.has(at) && !isNamed(at) && standing.outdated(at, parts[index])));
      const outdated = new Set(undated.flat());
      // What was set back or rests on an amount that may no longer hold leaves a mark, also in a passage that a judgement or a review quotes.
      shortened = [...[...new Set([...cut, ...withHanging(setAside(reply).keys())])].map(at => placeOf(at)), ...[...outdated].flatMap(restingOn)];
      // Pages stand in the order of the reply, parts of one series in their own. Within a page, its own order holds.
      const printTurns = () => orderGamingSeries([...new Set(quotes.map(item => item.page))], pageTitle).map(page => ({ page, ranges: print(page, quotes.filter(item => item.page === page)) }));
      let printed = printTurns();
      const quoted = ({ page, index }: Sentence) => printed.some(entry => entry.page === page
        && entry.ranges.some(range => index >= range.start && index < range.end));
      const division = divide(reply, stated, used, advice.accepted, quoted);
      if (!division) { counts.contradicted++; reasons.add('CONTRADICTED'); return finish(); }
      const { contested, reported, against, others } = division;
      const divided = division.sides.size > 0;
      // "Should I save my gold?" cannot be repeated, because "I save" would read as an act of ARCANOS.
      const list = (indexes: number[]) => indexes.map(index => quotable(parts[index]) ? parts[index] : parts.length > 1 ? 'part ' + (index + 1) : 'what you ask');
      const stillOpen = (indexes: number[]) => parts.length > 1 ? ' This leaves a part of your question open: ' + list(indexes).join('; ') + '.' : '';
      // A part stays open where its own passages are disputed on what it asks.
      const disputed: string[] = [];
      const unsettled = answers.flatMap((items, index) => items.some(item => reported.includes(item) || within(item).some(at => contested.has(at) && (gamingAsksForPresentState(parts[index])
        || gamingSourceTopicTerms(parts[index]).some(word => !subject.names.some(name => holds(name, word)) && holds(at.text, word))))) ? [index] : []);
      // No page says that an old amount still applies.
      const unproven = undated.flatMap((statements, index) => statements.length && !answers[index].flatMap(within).some(at => !earlier.has(at) && !standing.aged(at) && standing.sameAmount(at, statements)) ? [index] : []);
      // What contradicts something is shown. Where only the reply sees that a passage does, any sentence of it can be the one.
      const needed = new Set([...contested, ...earlier.keys()].map(({ text }) => text));
      const isUnclear = (item: Passage) => reported.includes(item) && !within(item).some(({ text }) => needed.has(text));
      hidden = hidden.filter(({ item, places }) => !isUnclear(item) && !places.some(({ text }) => needed.has(text)));
      printed = printTurns();
      const shown = new Set<Passage>();
      /** Print passages page by page. One that stands in the answer already is not repeated. An amount that may no longer hold stands behind its day. */
      const show = (items: readonly Passage[]) => {
        const fresh = items.filter(item => !shown.has(item));
        fresh.forEach(item => shown.add(item));
        return { printed: orderGamingSeries([...new Set(fresh.map(item => item.page))], pageTitle).flatMap(page => print(page, fresh.filter(item => item.page === page)).filter(({ isTold }) => !isTold).map(range => {
          const old = [...outdated].find(at => at.page === page && at.index >= range.start && at.index < range.end);
          const date = old && standing.dated(old);
          return (date ? 'As of ' + date.day + ', the date of the quoted ' + (date.entry ? 'entry' : 'page') + ': ' : '') + range.text;
        })), repeated: items.filter(item => !fresh.includes(item)) };
      };
      const undecidedReview = advice.accepted.some(({ part }) => part === GAMING_REVIEW_PART) ? undefined : advice.refused.find(({ part }) => part === GAMING_REVIEW_PART);
      const cite = (passage: Passage) => '[' + passage.page.source + ']';
      const quotations = [...advice.accepted.flatMap(({ deciding }) => deciding), ...weighed.flatMap(item => item?.weighed ? [item.weighed.by, ...item.weighed.reasons] : [])];
      const isQuotedAt = (passage: Passage, place: number) => quotations.some(ground => ground.passage === passage && ground.from <= place && ground.to >= place);
      /** Whether the judgements quote every sentence of a passage. */
      const isQuoted = (passage: Passage) => within(passage).every((_at, place) => isQuotedAt(passage, place));
      /** The sentences that a judgement has just quoted leave a mark in the passages behind it, except one that the next sentence needs. */
      const showRest = (items: readonly Passage[]) => {
        const before = shortened;
        shortened = [...before, ...items.flatMap(item => { const own = within(item); return own.filter((at, place) => isQuotedAt(item, place) && (isQuotedAt(item, place + 1) || !own[place + 1] || !gamingBlockDependsOn(at.text, own[place + 1].text))).map(at => placeOf(at)); })];
        const { printed } = show(items);
        shortened = before;
        return printed;
      };
      /** Keep a passage out that would only repeat the quotations of a judgement. One that the reply chose as a fact stays, as long as it says more. */
      const settle = (passages: readonly Passage[]) => passages.forEach(passage => { if (!stated.chosen.includes(passage) || isQuoted(passage)) shown.add(passage); });
      const recommend = () => [...advice.accepted.flatMap(item => printGamingRecommendation(item, { show: showRest, settle, cite, isShown: passage => shown.has(passage), isReveal: heading => revealed.has(heading) })), ...(undecidedReview ? [...printGamingWeighedChoice(undecidedReview, cite), refusedGamingAdvice(undecidedReview.why, proposal!.noun === 'plan' ? 'the plan' : 'the draft')] : [])];
      // Who asks for advice reads it first. Who asks for a fact reads the fact first.
      const leads = !draft.length && parts.some((part, index) => advised(index).length > 0 && asksForGamingChoice(part, gamingNamesSideBySide(part, input.game)));
      const sides = weighed.flatMap(item => item ? printGamingWeighedChoice(item, cite) : []);
      const answer = [...leads ? recommend() : [], ...sides];
      if (sides.length) settle(bars.flat());
      answer.push(...answer.length ? showRest(told) : show(told).printed);
      const follows = !leads && !draft.length ? recommend() : [];
      const reviewed = review && printGamingProposalReview(review, { show, recommend, cite, excerpt: printExcerpt, isQuoted });
      answer.push(...printEarlier(earlier), ...follows);
      // A request for a review alone begins with the review.
      if (reviewed && !parts.length) answer.push(...reviewed.lines);
      for (const [passage, lead] of [...others].filter(([item]) => !against.has(item)).slice(0, 3)) answer.push(lead + ': ' + print(passage.page, [passage]).map(range => range.text).join(' '));
      if (divided) {
        const { lines, notice } = printDivision(division, !answer.length, unsettled.length ? stillOpen(unsettled) : '');
        answer.push(...lines);
        if (unsettled.length) disputed.push(notice);
        counts.contradicted = Math.max(1, against.size);
        reasons.add('CONTRADICTED');
      }
      const unknown = answers.flatMap((items, index) => items.flatMap(within).some(at => earlier.get(at)?.present === false) || past.has(index) && !grounds[index].length ? [index] : []);
      // A page does not state the whole answer to a question for advice. The recommendation completes it.
      const partly = reply.parts.flatMap((part, index) => (part.answered === 'partly' || readings[index]?.answered === 'partly' && !advised(index).length) && !missing.includes(index) ? [index] : []);
      const uncovered = [...missing, ...undecided.map(({ index }) => index)];
      // Two stages took a passage for the answer, and nothing shows that it is one. The player sees it with this in mind.
      const unshown = parts.flatMap((_part, index) => facts[index].length && !isShown[index] && !advised(index).length && !uncovered.includes(index) && !partly.includes(index) ? [index] : []);
      const oldDates = unproven.flatMap(index => undated[index]).flatMap(at => standing.dated(at) ?? []);
      // What a page says that nobody could tie to the game is no evidence. It still shows that a point is open.
      const excluded = reviewGamingExcludedPages(knowledge.excludedPages ?? [], parts.map((_part, index) => ({ asked: asked[index], name: list([index])[0], isCovered: answers[index].length > 0 && !uncovered.includes(index) })), answer.join('\n'));
      const open = [...disputed,
        ...(unknown.length ? ['The accepted pages report a change and do not say how it is now.' + stillOpen(unknown)] : []),
        ...(unproven.length ? [gamingUnprovenAmountsNotice(oldDates) + stillOpen(unproven)] : []),
        ...(uncovered.length ? ['This answer does not cover ' + (uncovered.length > 1 ? 'these parts' : 'this part') + ' of your question: ' + list(uncovered).join('; ') + '.'
          + undecided.map(({ index, why }) => ' ' + refusedGamingAdvice(why, parts.length > 1 ? '“' + parts[index] + '”' : 'it')).join('')] : []),
        ...(unnamed.length ? ['No quoted passage names ' + unnamed.join(' or ') + '.'] : []),
        ...(unshown.length ? ['ARCANOS could not confirm that these passages answer ' + (parts.length === 1 ? 'your question. They speak about its subject.' : (unshown.length > 1 ? 'these parts' : 'this part') + ' of your question: ' + list(unshown).join('; ') + '.')] : []),
        ...(partly.length ? [parts.length === 1 ? 'The accepted sources answer this question only in part.'
          : 'The accepted sources answer only a part of this: ' + list(partly).join('; ') + '.'] : []),
        ...excluded.opening];
      // The gaps of a review stand in the review.
      if (open.length || review?.open.length) notStatedNotice = open.length ? open.join('\n\n') : reviewed!.notice;
      answer.push(...open.slice(disputed.length));
      if (route) answer.push('ARCANOS could not confirm that these passages hold every step.');
      // Lists of steps from two pages that are no series stand in the order of a model.
      const unordered = answers.some((items, index) => {
        const acting = new Map(items.filter(({ page, start, end }) => ASKS_WAY.test(parts[index]) && page.blocks.slice(start, end).some(({ kind, text }) =>
          kind === 'step' || kind === 'item' && gamingInstructs(text))).map(item => [item.page.source, pageTitle(item.page)]));
        return acting.size > 1 && !isGamingSeries([...acting.values()]);
      });
      if (unordered) answer.push('The steps come from different pages. None of them states in which order the pages belong together.');
      // What else an old page says about the present is given with its date, without calling the answer incomplete.
      const quotedAged = quotes.flatMap(within).filter(at => !cut.has(at) && !outdated.has(at) && !isNamed(at) && standing.aged(at));
      const changeable = quotedAged.filter(at => standing.changeable(at) || answers.some((items, index) => gamingAsksForPresentState(parts[index]) && items.every(item => within(item).every(standing.aged)) && items.some(item => within(item).includes(at))));
      const dates = changeable.flatMap(at => standing.dated(at) ?? []).filter(({ day }) => !oldDates.some(other => other.day === day));
      if (dates.length) answer.push(gamingDatesNotice(dates, 'What it says can have changed since.', 'What they say can have changed since.'));
      else if (!unproven.length && (ASKS_NOW.test(input.prompt) || printed.some(entry => entry.ranges.some(range => RELATIVE_TIME.test(range.text)))))
        answer.push('Quoted passages describe the game as it was when their pages were written.');
      if (crowded || [...shown].some(item => item.page.partly))
        answer.push('Only a part of the ' + (crowded ? 'accepted pages' : cited.size > 1 ? 'quoted pages' : 'quoted page') + ' was considered. The rest can hold further conditions.');
      answer.push(...excluded.notices);
      if (reviewed && parts.length) answer.push(...reviewed.lines);
      if (open.length || route) reasons.add('COVERAGE_GAP');
      const text = answer.join('\n\n');
      if (text.length > MAX_ANSWER_CHARS) return unbound('REFERENCE_LIMIT');
      // Each passage passed this check alone. Trinity reads the whole answer once more.
      if (gamingPassageClaimsServiceActivity(text)) {
        counts.unsupported++;
        reasons.add('UNSUPPORTED');
        return finish();
      }
      observeCitation('RESOLVED_ASSOCIATION_WITHOUT_MARKER');
      const [missingParts, answeredParts] = [[...uncovered, ...partly, ...unsettled, ...unknown, ...unproven, ...excluded.open], unshown].map(indexes => indexes.map(index => parts[index]));
      notStated = [...new Set([...missingParts, ...answeredParts, ...unnamed, ...review?.open ?? []])];
      unconfirmed = answeredParts.filter(part => !missingParts.includes(part));
      return finish(text, open.length > 0 || divided || Boolean(review?.open.length) || route || knowledge.sources.some(isGamingSourcePartiallyExtracted));
    }
  };
}

/** List the sources that a printed reading cites, in the order it cites them, and number the citations to match. Sources that back the notices follow. */
export function citedGamingReadingSources<Source>(response: string, sources: readonly Source[], attests: (source: Source) => boolean = () => false): { response: string; sources: Source[] } {
  const cited: number[] = [];
  const renumber = (number: string) => {
    if (!cited.includes(Number(number))) cited.push(Number(number));
    return String(cited.indexOf(Number(number)) + 1);
  };
  const text = response.replace(/(?<= \[)\d+(?=\]$)/gmu, renumber)
    // A page can name its day in words of its own.
    .replace(/(?<=^By their own dates, .*\bsource )\d+(?= is dated )/gmu, renumber);
  return cited.length && cited.every(number => sources[number - 1])
    ? { response: text, sources: [...cited.map(number => sources[number - 1]), ...sources.filter((source, index) => !cited.includes(index + 1) && attests(source))] }
    : { response, sources: [...sources] };
}
